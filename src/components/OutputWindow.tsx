import React, { useEffect, useRef, useState } from "react";
import {
  CompositorEngine,
  hexToRgbNorm,
  type GpuShaderGenerator,
  type RenderLayerInput,
} from "../engine/CompositorEngine";
import { MediaPool, formatTimecode } from "../engine/MediaPool";
import { getLatestOutputState, isTauriRuntime, requestOutputSync } from "../lib/tauriBridge";
import type { ClipItem, CueColumn, Layer, OutputConfig } from "../types/show";

function resolveGpuGenerator(clip: ClipItem): GpuShaderGenerator {
  if (clip.kind === "solid") return "solid";
  if (clip.kind === "pattern") {
    if (clip.pattern === "gradient") return "gradient";
    if (clip.pattern === "pulse") return "pulse";
    if (clip.pattern === "smpte") return "smpte";
    if (clip.pattern === "grid" || clip.pattern === "alignment") return "grid";
  }
  return "none";
}

interface SyncPayload {
  layers: Layer[];
  columns: CueColumn[];
  activeColumnId: string;
  previousColumnId: string | null;
  columnTriggerSeq?: number;
  isPlaying: boolean;
  playbackKilled?: boolean;
  masterOpacity: number;
  blackout: boolean;
  freeze: boolean;
  outputs: OutputConfig[];
  cueStartTimeMs: number;
  seekRequest?: { seq: number; timeSec: number } | null;
  isScrubbing?: boolean;
  masterClock?: { videoTime: number; wallMs: number; rate: number } | null;
}

/**
 * Fullscreen OutputWindow rendered on secondary HDMI / DisplayPort monitors.
 * Immediately pulls cached state from Rust (getLatestOutputState) on mount,
 * and subscribes to live Tauri events + BroadcastChannel for frame-accurate updates.
 */
export const OutputWindow: React.FC<{ outputId: string }> = ({ outputId }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<SyncPayload | null>(null);
  const transitionStartRef = useRef<number>(0);
  const [synced, setSynced] = useState(false);

  useEffect(() => {
    const applyState = (payload: SyncPayload) => {
      if (!payload || !Array.isArray(payload.columns)) return;
      if (stateRef.current?.activeColumnId !== payload.activeColumnId) {
        transitionStartRef.current = performance.now();
      }
      stateRef.current = payload;
      setSynced(true);
    };

    // Listen via BroadcastChannel (browser preview + same-origin windows)
    const channel =
      typeof BroadcastChannel !== "undefined"
        ? new BroadcastChannel("free-playback-sync")
        : null;
    if (channel) {
      channel.onmessage = (ev) => {
        if (ev.data?.type === "ready") return;
        applyState(ev.data as SyncPayload);
      };
    }

    // Listen via Tauri native event bus (desktop Windows 11 / macOS)
    let unlisten: (() => void) | null = null;
    const pingConsole = () => {
      channel?.postMessage({ type: "ready", outputId });
      getLatestOutputState<SyncPayload>()
        .then((cached) => {
          if (cached) applyState(cached);
        })
        .catch(() => {});
      requestOutputSync(outputId).catch(() => {});
    };

    if (isTauriRuntime()) {
      import("@tauri-apps/api/event").then(({ listen }) => {
        listen<SyncPayload>("output-state-sync", (ev) => {
          applyState(ev.payload);
        }).then((fn) => {
          unlisten = fn;
          pingConsole();
        });
      });
    } else {
      pingConsole();
    }

    // Keep requesting sync every 400ms until first state frame arrives
    const syncRetry = window.setInterval(() => {
      if (!stateRef.current) {
        pingConsole();
      } else {
        window.clearInterval(syncRetry);
      }
    }, 400);

    // Resize canvas to native display pixels (capped at 1920x1080 internal res for smooth 60fps)
    const handleResize = () => {
      if (!canvasRef.current) return;
      const w = Math.min(1920, Math.max(640, window.innerWidth));
      const h = Math.min(1080, Math.max(360, window.innerHeight));
      canvasRef.current.width = w;
      canvasRef.current.height = h;
    };
    handleResize();
    window.addEventListener("resize", handleResize);

    // Allow ESC key to close output window in emergency
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        window.close();
      }
    };
    window.addEventListener("keydown", handleKey);

    const canvas = canvasRef.current;
    if (!canvas) return;

    const engine = new CompositorEngine(canvas);
    const pool = new MediaPool({ isOutputWindow: true });
    let rafId = 0;
    let lastTime = performance.now();
    let clockSec = 0;
    let lastSeekSeq = 0;
    let lastTriggerSeq = 0;

    const renderLoop = (now: number) => {
      rafId = requestAnimationFrame(renderLoop);
      try {
      const dt = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;

      const s = stateRef.current;
      if (!s) return;
      if (s.freeze) return;
      const killed = !!s.playbackKilled;
      const effectivePlaying = s.isPlaying && !killed;
      if (effectivePlaying) clockSec += dt;

      const outputCfg = s.outputs.find((o) => o.id === outputId);
      const currCol = s.columns.find((c) => c.id === s.activeColumnId);
      const prevCol = s.previousColumnId
        ? s.columns.find((c) => c.id === s.previousColumnId)
        : undefined;

      // Rewind all videos in column to their inPoint whenever column is triggered/restarted
      if (s.columnTriggerSeq && s.columnTriggerSeq !== lastTriggerSeq && currCol) {
        lastTriggerSeq = s.columnTriggerSeq;
        for (const layer of s.layers) {
          const clip = currCol.clips[layer.id];
          if (clip && clip.kind === "video") {
            pool.seekClip(clip, Math.max(0, clip.inPoint || 0));
          }
        }
      }

      // Sync video timeline scrub position from console
      pool.setScrubbing(!!s.isScrubbing);
      if (s.seekRequest && s.seekRequest.seq !== lastSeekSeq && currCol) {
        lastSeekSeq = s.seekRequest.seq;
        for (const layer of s.layers) {
          const clip = currCol.clips[layer.id];
          if (clip && clip.kind === "video") {
            pool.seekClip(clip, s.seekRequest.timeSec);
          }
        }
      }

      // Drift-lock output video to the console master clock (console owns audio)
      if (effectivePlaying && !s.isScrubbing && s.masterClock && currCol) {
        const mc = s.masterClock;
        const ageSec = (Date.now() - mc.wallMs) / 1000;
        if (ageSec >= 0 && ageSec < 5) {
          const expected = mc.videoTime + ageSec * (mc.rate || 1);
          for (const layer of s.layers) {
            const clip = currCol.clips[layer.id];
            if (clip && clip.kind === "video") {
              pool.syncClipToClock(clip, expected, clip.playbackRate || 1);
              break;
            }
          }
        }
      }

      const transDur = Math.max(0.001, currCol?.transitionDuration ?? 0.5);
      const rawProgress =
        currCol?.transition === "cut" || !prevCol
          ? 1
          : Math.max(0, Math.min(1, (now - transitionStartRef.current) / 1000 / transDur));

      const hasSolo = s.layers.some((l) => l.solo);
      const tc = formatTimecode((Date.now() - s.cueStartTimeMs) / 1000, 30);
      const activeKeys = new Set<string>();
      const renderLayers: RenderLayerInput[] = [];

      const collect = (col: CueColumn | undefined, mult: number) => {
        if (!col || mult <= 0.001 || killed) return;
        for (const layer of s.layers) {
          if (layer.muted) continue;
          if (hasSolo && !layer.solo) continue;
          const clip = col.clips[layer.id];
          if (!clip || clip.kind === "empty") continue;

          const gpuGen = engine.backendName === "WebGL2" ? resolveGpuGenerator(clip) : "none";
          let src: TexImageSource | null = null;
          if (gpuGen === "none") {
            if (clip.kind === "video" && clip.src) {
              activeKeys.add(`${clip.id}::${clip.src}`);
            }
            src = pool.getSourceElement(clip, clockSec, effectivePlaying, tc, layer.id);
            if (!src) continue;
          }

          const routedOut = layer.targetOutputId
            ? s.outputs.find((o) => o.id === layer.targetOutputId)
            : undefined;

          renderLayers.push({
            id: `${col.id}-${layer.id}-${clip.id}`,
            source: src,
            gpuGenerator: gpuGen,
            solidColor: gpuGen === "solid" ? hexToRgbNorm(clip.solidColor) : undefined,
            videoFrameId: pool.getVideoFrameId(src),
            opacity: layer.opacity * mult,
            blendMode: layer.blendMode,
            cornerPin: layer.cornerPin,
            targetRegion: routedOut?.slice,
            scaleMode: clip.scaleMode ?? "fit",
            scaleX: clip.scaleX,
            scaleY: clip.scaleY,
            offsetX: clip.offsetX,
            offsetY: clip.offsetY,
            rotation: clip.rotation,
            crop: clip.crop,
            colorGrade: clip.colorGrade,
          });
        }
      };

      const transType = currCol?.transition ?? "fade";
      if (rawProgress < 1 && prevCol) {
        if (transType === "dipBlack") {
          if (rawProgress < 0.5) collect(prevCol, 1 - rawProgress * 2);
          else collect(currCol, (rawProgress - 0.5) * 2);
        } else if (transType === "wipeLeft" || transType === "wipeRight") {
          collect(prevCol, 1);
          collect(currCol, 1);
        } else {
          collect(prevCol, 1 - rawProgress);
          collect(currCol, rawProgress);
        }
      } else {
        collect(currCol, 1);
      }

      pool.pauseAllExcept(activeKeys);

      engine.render({
        layers: renderLayers,
        timeSec: clockSec,
        masterOpacity: s.masterOpacity * (outputCfg?.brightness ?? 1),
        blackout: s.blackout || killed,
        outputMode: outputCfg?.outputMode ?? "standard",
        lumaKeyThreshold: outputCfg?.lumaKeyThreshold ?? 0,
        outputCornerPin: outputCfg?.cornerPin,
        outputSlice: outputCfg?.slice,
        outputEdgeBlend: outputCfg?.edgeBlend,
        transitionType: rawProgress < 1 ? transType : undefined,
        transitionProgress: rawProgress,
        showTestGrid: outputCfg?.showTestGrid,
        identifyText: outputCfg?.identifyOverlay
          ? `${outputCfg.name.toUpperCase()} [${(outputCfg.outputMode || "standard").toUpperCase()}] • ${canvas.width}×${canvas.height}`
          : null,
      });
      } catch (err) {
        console.error("[OutputWindow] Render tick error:", err);
      }
    };

    rafId = requestAnimationFrame(renderLoop);

    return () => {
      window.clearInterval(syncRetry);
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("keydown", handleKey);
      channel?.close();
      unlisten?.();
      engine.dispose();
      pool.dispose();
    };
  }, [outputId]);

  return (
    <div className="relative w-screen h-screen bg-black overflow-hidden cursor-none select-none">
      <canvas ref={canvasRef} className="w-full h-full block" />
      {!synced && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="px-4 py-2 rounded bg-black/80 border border-cyan-500/40 text-cyan-300 font-mono text-xs">
            FREE-PLAYBACK OUTPUT ({outputId}) — SYNCING WITH CONSOLE...
          </div>
        </div>
      )}
    </div>
  );
};
