import React, { useEffect, useRef, useState } from "react";
import { Crosshair, Grid3x3, RotateCcw, Rewind, FastForward, Scissors, Move } from "lucide-react";
import {
  CompositorEngine,
  hexToRgbNorm,
  type GpuShaderGenerator,
  type RenderLayerInput,
} from "../engine/CompositorEngine";
import { MediaPool, formatClockShort, formatTimecode } from "../engine/MediaPool";
import { syncNativeClock } from "../lib/tauriBridge";
import { useShowStore } from "../store/useShowStore";
import type { ClipItem, CornerPin, Layer } from "../types/show";

type CornerKey = "tl" | "tr" | "br" | "bl";

type LayerMapDrag =
  | {
      mode: "move" | "scale";
      columnId: string;
      layerId: string;
      startX: number;
      startY: number;
      origOffsetX: number;
      origOffsetY: number;
      origScaleX: number;
      origScaleY: number;
    }
  | null;

type NleClipDrag =
  | {
      mode: "move" | "trimIn" | "trimOut";
      columnId: string;
      layerId: string;
      startClientX: number;
      laneWidth: number;
      totalDur: number;
      origStart: number;
      origIn: number;
      origOut: number;
      clipDur: number;
    }
  | null;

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

export const StageMonitor: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const timelineRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<CompositorEngine | null>(null);
  const poolRef = useRef<MediaPool | null>(null);
  const [gpuLabel, setGpuLabel] = useState<string>("WebGL2 GPU");
  const [draggingCorner, setDraggingCorner] = useState<CornerKey | null>(null);
  const [showLayerMap, setShowLayerMap] = useState(false);
  const layerMapDragRef = useRef<LayerMapDrag>(null);
  const [activeLayerDragId, setActiveLayerDragId] = useState<string | null>(null);
  const [snapGuides, setSnapGuides] = useState<{ x: number | null; y: number | null }>({
    x: null,
    y: null,
  });
  const [trimDragMode, setTrimDragMode] = useState<"scrub" | "in" | "out" | null>(null);
  const nleDragRef = useRef<NleClipDrag>(null);
  const [activeNleDrag, setActiveNleDrag] = useState<string | null>(null);
  const [timelineZoom, setTimelineZoom] = useState<number>(1);
  const [compactTimeline, setCompactTimelineRaw] = useState<boolean>(() => {
    try {
      return localStorage.getItem("fpb.timeline.compact") === "1";
    } catch {
      return false;
    }
  });
  const toggleCompactTimeline = () => {
    setCompactTimelineRaw((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("fpb.timeline.compact", next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  const activeColumnId = useShowStore((s) => s.activeColumnId);
  const previewColumnId = useShowStore((s) => s.previewColumnId);
  const playbackKilled = useShowStore((s) => s.playbackKilled);
  const takePreviewLive = useShowStore((s) => s.takePreviewLive);
  const setPreviewColumn = useShowStore((s) => s.setPreviewColumn);
  const canvasWidth = useShowStore((s) => s.canvasWidth);
  const canvasHeight = useShowStore((s) => s.canvasHeight);
  const columns = useShowStore((s) => s.columns);
  const layers = useShowStore((s) => s.layers);
  const selection = useShowStore((s) => s.selection);
  const outputs = useShowStore((s) => s.outputs);
  const fps = useShowStore((s) => s.fps);
  const blackout = useShowStore((s) => s.blackout);
  const freeze = useShowStore((s) => s.freeze);
  const activeVideoTime = useShowStore((s) => s.activeVideoTime);
  const activeVideoDuration = useShowStore((s) => s.activeVideoDuration);
  const showSafeGuides = useShowStore((s) => s.showSafeGuides);
  const showCornerPinHandles = useShowStore((s) => s.showCornerPinHandles);
  const stagePreviewMode = useShowStore((s) => s.stagePreviewMode);
  const setStagePreviewMode = useShowStore((s) => s.setStagePreviewMode);
  const toggleSafeGuides = useShowStore((s) => s.toggleSafeGuides);
  const toggleCornerPinHandles = useShowStore((s) => s.toggleCornerPinHandles);
  const updateLayer = useShowStore((s) => s.updateLayer);
  const resetLayerCornerPin = useShowStore((s) => s.resetLayerCornerPin);
  const updateOutput = useShowStore((s) => s.updateOutput);
  const resetOutputCornerPin = useShowStore((s) => s.resetOutputCornerPin);
  const updateClip = useShowStore((s) => s.updateClip);
  const setSelection = useShowStore((s) => s.setSelection);
  const seekActiveVideo = useShowStore((s) => s.seekActiveVideo);
  const setScrubbing = useShowStore((s) => s.setScrubbing);

  // ---- Fit-to-area canvas scaling (letterbox at exact master canvas aspect) ----
  const stageAreaRef = useRef<HTMLDivElement | null>(null);
  const [areaSize, setAreaSize] = useState<{ w: number; h: number }>({ w: 780, h: 340 });
  useEffect(() => {
    const el = stageAreaRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (!r) return;
      setAreaSize((prev) =>
        Math.abs(prev.w - r.width) < 1 && Math.abs(prev.h - r.height) < 1
          ? prev
          : { w: Math.max(0, r.width), h: Math.max(0, r.height) }
      );
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Global pointer handlers for NLE per-layer clip timing drags (move startTime / trim left / trim right)
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = nleDragRef.current;
      if (!d) return;
      const dt = ((e.clientX - d.startClientX) / Math.max(1, d.laneWidth)) * d.totalDur;
      if (d.mode === "move") {
        const nextStart = Number(Math.max(0, Math.min(d.totalDur - 0.5, d.origStart + dt)).toFixed(2));
        updateClip(d.columnId, d.layerId, { startTime: nextStart });
      } else if (d.mode === "trimIn") {
        const maxDelta = d.origOut - d.origIn - 0.5;
        const clampedDt = Math.max(-d.origIn, Math.min(maxDelta, dt));
        const nextIn = Number(Math.max(0, d.origIn + clampedDt).toFixed(2));
        const nextStart = Number(Math.max(0, d.origStart + clampedDt).toFixed(2));
        updateClip(d.columnId, d.layerId, { inPoint: nextIn, startTime: nextStart });
      } else if (d.mode === "trimOut") {
        const nextOut = Number(
          Math.max(d.origIn + 0.5, Math.min(d.clipDur, d.origOut + dt)).toFixed(2)
        );
        updateClip(d.columnId, d.layerId, { outPoint: nextOut });
      }
    };
    const onUp = () => {
      if (!nleDragRef.current) return;
      nleDragRef.current = null;
      setActiveNleDrag(null);
      document.body.style.cursor = "";
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [updateClip]);

  const safeCw = Math.max(1, canvasWidth || 1920);
  const safeCh = Math.max(1, canvasHeight || 1080);
  const aspect = safeCw / safeCh;
  const fitSize = (() => {
    const availW = Math.max(64, areaSize.w);
    const availH = Math.max(36, areaSize.h);
    let w = availW;
    let h = w / aspect;
    if (h > availH) {
      h = availH;
      w = h * aspect;
    }
    return { w: Math.floor(w), h: Math.floor(h) };
  })();
  const internalRes = (() => {
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    // Cap internal render buffer to ~1080p pixel budget while preserving exact aspect
    const budgetScale = Math.min(1, Math.sqrt((1920 * 1080) / (safeCw * safeCh)));
    const maxW = safeCw * budgetScale;
    const wantW = Math.max(320, fitSize.w * dpr);
    const w = Math.max(16, Math.round(Math.min(maxW, wantW) / 8) * 8);
    const h = Math.max(16, Math.round(w / aspect));
    return { w, h };
  })();

  const activeColumn = columns.find((c) => c.id === activeColumnId);

  // Find primary active clip (first video clip in active column, or first non-empty clip)
  const primaryEntry = (() => {
    if (!activeColumn) return null;
    for (const l of layers) {
      const c = activeColumn.clips[l.id];
      if (c && c.kind === "video") return { layerId: l.id, clip: c };
    }
    for (const l of layers) {
      const c = activeColumn.clips[l.id];
      if (c && c.kind !== "empty") return { layerId: l.id, clip: c };
    }
    return null;
  })();

  // Determine which corner pin is currently editable on stage (selected output or selected layer)
  const editingOutput =
    selection?.type === "output"
      ? outputs.find((o) => o.id === selection.outputId)
      : undefined;
  const editingLayer: Layer | undefined =
    editingOutput
      ? undefined
      : layers.find((l) => l.id === selection?.layerId) || layers[0];

  const activePin: CornerPin | undefined = editingOutput
    ? editingOutput.cornerPin
    : editingLayer?.cornerPin;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = new CompositorEngine(canvas);
    const pool = new MediaPool();
    engineRef.current = engine;
    poolRef.current = pool;
    const info = engine.getGpuInfo();
    setGpuLabel(`${info.renderer} • ${info.backend}`);

    let rafId = 0;
    let lastFrameTime = performance.now();
    let frameCount = 0;
    let fpsAccumulator = 0;
    let tcAccumulator = 0;
    let clockSec = 0;
    let lastSeekSeq = 0;
    let lastTriggerSeq = 0;
    let clockPublishAccumulator = 0;
    let lastAutoAdvancedKey = "";

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      try {
      const dt = Math.min(0.1, (now - lastFrameTime) / 1000);
      lastFrameTime = now;

      frameCount++;
      fpsAccumulator += dt;
      if (fpsAccumulator >= 0.5) {
        useShowStore.getState().setFps(Math.round(frameCount / fpsAccumulator));
        frameCount = 0;
        fpsAccumulator = 0;
      }

      const state = useShowStore.getState();
      if (state.freeze) return;

      const killed = state.playbackKilled;
      const previewCol = state.previewColumnId
        ? state.columns.find((c) => c.id === state.previewColumnId)
        : undefined;
      const currCol = state.columns.find((c) => c.id === state.activeColumnId);
      const prevCol = state.previousColumnId
        ? state.columns.find((c) => c.id === state.previousColumnId)
        : undefined;
      const displayCol = previewCol || currCol;
      const effectivePlaying = state.isPlaying && !killed && !previewCol;

      pool.setScrubbing(state.isScrubbing);

      // Rewind ALL videos in column to their inPoint whenever a column is triggered or restarted
      if (state.columnTriggerSeq !== lastTriggerSeq && currCol) {
        lastTriggerSeq = state.columnTriggerSeq;
        for (const layer of state.layers) {
          const clip = currCol.clips[layer.id];
          if (clip && clip.kind === "video") {
            pool.seekClip(clip, Math.max(0, clip.inPoint || 0));
          }
        }
      }

      // Apply timeline scrub seek requests immediately to active video elements
      if (state.seekRequest && state.seekRequest.seq !== lastSeekSeq && displayCol) {
        lastSeekSeq = state.seekRequest.seq;
        for (const layer of state.layers) {
          const clip = displayCol.clips[layer.id];
          if (clip && clip.kind === "video") {
            pool.seekClip(clip, state.seekRequest.timeSec);
          }
        }
      }

      if (effectivePlaying) {
        clockSec += dt;
      }

      tcAccumulator += dt;
      // Throttle React/Zustand timecode & timeline readout updates to 10Hz to keep UI buttery smooth
      if (tcAccumulator >= 0.1) {
        tcAccumulator = 0;
        const elapsed = (Date.now() - state.cueStartTimeMs) / 1000;
        if (effectivePlaying) {
          state.setCueElapsed(elapsed);
        }
        // Extract real HTMLVideoElement currentTime/duration for the primary video clip
        let vTime = elapsed;
        let vDur = 60;
        let masterVid: HTMLVideoElement | null = null;
        let primaryVideoClip: ClipItem | null = null;
        if (displayCol) {
          for (const layer of state.layers) {
            const clip = displayCol.clips[layer.id];
            if (clip && clip.kind === "video") {
              const vid = pool.getVideoForClip(clip);
              if (vid && Number.isFinite(vid.duration) && vid.duration > 0) {
                vTime = vid.currentTime;
                vDur = vid.duration;
                masterVid = vid;
                primaryVideoClip = clip;
                break;
              }
            } else if (clip && clip.duration > 0) {
              vDur = clip.duration;
              vTime = elapsed % vDur;
            }
          }
        }
        if (!state.isScrubbing && !killed) {
          state.setActiveVideoTiming(vTime, vDur);
        }

        // Auto-Advance to Next / Specific Cue # when armed (column autoFollow or primary clip autoFollow)
        if (currCol && effectivePlaying && !state.isScrubbing) {
          const wantAuto =
            currCol.autoFollow || primaryVideoClip?.loopMode === "autoFollow";
          if (wantAuto) {
            const targetId = currCol.autoFollowTargetId;
            const targetExists = targetId
              ? state.columns.some((c) => c.id === targetId)
              : false;
            const curIdx = state.columns.findIndex((c) => c.id === currCol.id);
            const hasNext = curIdx >= 0 && curIdx < state.columns.length - 1;
            const advKey = `${currCol.id}@${state.cueStartTimeMs}`;
            if ((targetExists || hasNext) && lastAutoAdvancedKey !== advKey) {
              let shouldAdvance = false;
              if (masterVid && primaryVideoClip) {
                const effOut =
                  primaryVideoClip.outPoint > 0
                    ? Math.min(vDur, primaryVideoClip.outPoint)
                    : vDur;
                if (effOut > 0.25 && (masterVid.ended || vTime >= effOut - 0.15)) {
                  shouldAdvance = true;
                }
              } else if (currCol.autoFollow) {
                const targetDur = Math.max(0.5, vDur) + Math.max(0, currCol.autoFollowDelay || 0);
                if (elapsed >= targetDur) {
                  shouldAdvance = true;
                }
              }
              if (shouldAdvance) {
                lastAutoAdvancedKey = advKey;
                if (targetExists && targetId) {
                  state.triggerColumn(targetId);
                } else {
                  state.goNext();
                }
              }
            }
          }
        }

        // Feed monotonic console audio/video clock to native Rust wgpu projector at 10Hz (zero JSON overhead)
        const hasLiveOutputs = state.outputs.some((o) => o.enabled);
        if (hasLiveOutputs && masterVid && !masterVid.seeking && !previewCol) {
          syncNativeClock(
            state.isScrubbing ? state.activeVideoTime : masterVid.currentTime,
            masterVid.playbackRate || 1,
            effectivePlaying && !masterVid.paused,
            state.isScrubbing
          );
        }

        // Broadcast console master clock ~2Hz for WebView2 fallback output windows
        clockPublishAccumulator += 0.1;
        if (
          clockPublishAccumulator >= 0.5 &&
          masterVid &&
          !masterVid.paused &&
          !masterVid.seeking &&
          !state.isScrubbing &&
          !previewCol &&
          hasLiveOutputs
        ) {
          clockPublishAccumulator = 0;
          state.publishMasterClock(masterVid.currentTime, masterVid.playbackRate || 1);
        }
      }

      const transDur = Math.max(0.001, currCol?.transitionDuration ?? 0.5);
      const transElapsed = (now - state.transitionStartedAt) / 1000;
      const rawProgress =
        previewCol || currCol?.transition === "cut" || !prevCol
          ? 1
          : Math.max(0, Math.min(1, transElapsed / transDur));

      const hasSolo = state.layers.some((l) => l.solo);
      const tc = formatTimecode((Date.now() - state.cueStartTimeMs) / 1000, 30);
      const activeVideoKeys = new Set<string>();
      const renderLayers: RenderLayerInput[] = [];

      const collectColumnLayers = (
        col: typeof currCol,
        opacityMult: number,
        allowPlay: boolean
      ) => {
        if (!col || opacityMult <= 0.001) return;
        const cueTime = Math.max(0, state.activeVideoTime);
        for (const layer of state.layers) {
          if (layer.muted) continue;
          if (hasSolo && !layer.solo) continue;
          const clip = col.clips[layer.id];
          if (!clip || clip.kind === "empty") continue;

          // Respect NLE timeline startTime offset (and playOnceClear end for non-video clips)
          const clipStart = Math.max(0, clip.startTime ?? 0);
          if (!previewCol && clipStart > 0.02 && cueTime < clipStart) {
            continue;
          }
          if (!previewCol && clip.loopMode === "playOnceClear" && clip.kind !== "video" && clip.outPoint > clip.inPoint) {
            const clipEnd = clipStart + (clip.outPoint - clip.inPoint);
            if (cueTime > clipEnd + 0.05) {
              continue;
            }
          }

          const gpuGen = engine.backendName === "WebGL2" ? resolveGpuGenerator(clip) : "none";
          let src: TexImageSource | null = null;
          if (gpuGen === "none") {
            if (clip.kind === "video" && clip.src) {
              activeVideoKeys.add(`${clip.id}::${clip.src}`);
            }
            src = pool.getSourceElement(clip, clockSec, allowPlay, tc, layer.id);
            if (!src) continue;
          }

          const routedOut = layer.targetOutputId
            ? state.outputs.find((o) => o.id === layer.targetOutputId)
            : undefined;

          renderLayers.push({
            id: `${col.id}-${layer.id}-${clip.id}`,
            source: src,
            gpuGenerator: gpuGen,
            solidColor: gpuGen === "solid" ? hexToRgbNorm(clip.solidColor) : undefined,
            videoFrameId: pool.getVideoFrameId(src),
            opacity: layer.opacity * opacityMult,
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
      if (previewCol) {
        // Preview Mode: show the previewed column paused on Stage without affecting Live outputs
        collectColumnLayers(previewCol, 1, false);
      } else if (!killed) {
        if (rawProgress < 1 && prevCol) {
          if (transType === "dipBlack") {
            if (rawProgress < 0.5) {
              collectColumnLayers(prevCol, 1 - rawProgress * 2, effectivePlaying);
            } else {
              collectColumnLayers(currCol, (rawProgress - 0.5) * 2, effectivePlaying);
            }
          } else if (transType === "wipeLeft" || transType === "wipeRight") {
            collectColumnLayers(prevCol, 1, effectivePlaying);
            collectColumnLayers(currCol, 1, effectivePlaying);
          } else {
            collectColumnLayers(prevCol, 1 - rawProgress, effectivePlaying);
            collectColumnLayers(currCol, rawProgress, effectivePlaying);
          }
        } else {
          collectColumnLayers(currCol, 1, effectivePlaying);
        }
      }

      pool.pauseAllExcept(activeVideoKeys);

      engine.render({
        layers: renderLayers,
        timeSec: clockSec,
        masterOpacity: state.masterOpacity,
        blackout: !previewCol && (state.blackout || killed),
        outputMode: state.stagePreviewMode,
        transitionType: rawProgress < 1 ? transType : undefined,
        transitionProgress: rawProgress,
      });
      } catch (err) {
        console.error("[StageMonitor] Render tick error:", err);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      engine.dispose();
      pool.dispose();
    };
  }, []);

  // Dragging corner-pin handles OR interactive Layer Map boxes on the stage monitor
  const handlePointerMove = (e: React.PointerEvent) => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();

    // 1. Interactive Layer Mapping (drag to move X/Y or corner-drag to scale, with magnetic snap to Output Slices)
    const ldrag = layerMapDragRef.current;
    if (ldrag) {
      const dx = (e.clientX - ldrag.startX) / Math.max(1, rect.width);
      const dy = (e.clientY - ldrag.startY) / Math.max(1, rect.height);
      const SNAP_THRESH = 0.018;

      // Collect snap target X and Y lines from master canvas + every output canvas slice
      const snapXs: number[] = [0, 0.5, 1];
      const snapYs: number[] = [0, 0.5, 1];
      for (const out of outputs) {
        const sl = out.slice;
        snapXs.push(sl.x, sl.x + sl.w / 2, sl.x + sl.w);
        snapYs.push(sl.y, sl.y + sl.h / 2, sl.y + sl.h);
      }

      if (ldrag.mode === "move") {
        let nextOx = Math.max(-1, Math.min(1, ldrag.origOffsetX + dx));
        let nextOy = Math.max(-1, Math.min(1, ldrag.origOffsetY + dy));
        const halfW = ldrag.origScaleX / 2;
        const halfH = ldrag.origScaleY / 2;

        let snappedX: number | null = null;
        let snappedY: number | null = null;

        if (!e.altKey) {
          // Snap left edge, center, or right edge to any snapX
          const cx = 0.5 + nextOx;
          const candidatesX = [cx - halfW, cx, cx + halfW];
          let bestDx = SNAP_THRESH;
          for (const edge of candidatesX) {
            for (const target of snapXs) {
              const diff = target - edge;
              if (Math.abs(diff) < Math.abs(bestDx)) {
                bestDx = diff;
                snappedX = target;
              }
            }
          }
          if (snappedX !== null) nextOx += bestDx;

          // Snap top edge, center, or bottom edge to any snapY
          const cy = 0.5 + nextOy;
          const candidatesY = [cy - halfH, cy, cy + halfH];
          let bestDy = SNAP_THRESH;
          for (const edge of candidatesY) {
            for (const target of snapYs) {
              const diff = target - edge;
              if (Math.abs(diff) < Math.abs(bestDy)) {
                bestDy = diff;
                snappedY = target;
              }
            }
          }
          if (snappedY !== null) nextOy += bestDy;
        }

        setSnapGuides({ x: snappedX, y: snappedY });
        updateClip(ldrag.columnId, ldrag.layerId, {
          offsetX: Number(nextOx.toFixed(4)),
          offsetY: Number(nextOy.toFixed(4)),
        });
      } else {
        // Corner scale with magnetic snapping of right/bottom edge to output slice edges
        let nextScaleX = Math.max(0.05, Math.min(2.5, ldrag.origScaleX + dx * 2));
        let nextScaleY = Math.max(0.05, Math.min(2.5, ldrag.origScaleY + dy * 2));
        if (!e.shiftKey) {
          // Uniform scale by default; hold Shift for independent X/Y stretch-to-slice
          const u = Math.max(0.05, Math.min(2.5, ldrag.origScaleX + Math.max(dx, dy) * 2));
          nextScaleX = u;
          nextScaleY = u;
        }

        let snappedX: number | null = null;
        let snappedY: number | null = null;
        if (!e.altKey) {
          const rightEdge = 0.5 + ldrag.origOffsetX + nextScaleX / 2;
          let bestDx = SNAP_THRESH;
          for (const target of snapXs) {
            const diff = target - rightEdge;
            if (Math.abs(diff) < Math.abs(bestDx)) {
              bestDx = diff;
              snappedX = target;
            }
          }
          if (snappedX !== null) {
            nextScaleX = Math.max(0.05, nextScaleX + bestDx * 2);
            if (!e.shiftKey) nextScaleY = nextScaleX;
          }

          const bottomEdge = 0.5 + ldrag.origOffsetY + nextScaleY / 2;
          let bestDy = SNAP_THRESH;
          for (const target of snapYs) {
            const diff = target - bottomEdge;
            if (Math.abs(diff) < Math.abs(bestDy)) {
              bestDy = diff;
              snappedY = target;
            }
          }
          if (snappedY !== null && e.shiftKey) {
            nextScaleY = Math.max(0.05, nextScaleY + bestDy * 2);
          }
        }

        setSnapGuides({ x: snappedX, y: snappedY });
        updateClip(ldrag.columnId, ldrag.layerId, {
          scaleX: Number(nextScaleX.toFixed(4)),
          scaleY: Number(nextScaleY.toFixed(4)),
        });
      }
      return;
    }

    // 2. Corner-Pin Warping
    if (!draggingCorner || !activePin) return;
    const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    const nextPin: CornerPin = { ...activePin, [draggingCorner]: [nx, ny] };
    if (editingOutput) {
      updateOutput(editingOutput.id, { cornerPin: nextPin });
    } else if (editingLayer) {
      updateLayer(editingLayer.id, { cornerPin: nextPin });
    }
  };

  return (
    <div className="flex-1 h-full min-h-0 flex flex-col bg-[#0a0c11] border-b border-[#232a3b] overflow-hidden">
      {/* Stage Monitor Header Strip */}
      <div className="h-8 px-3 bg-[#11151e] border-b border-[#1e2536] flex items-center justify-between text-[11px]">
        <div className="flex items-center gap-2">
          <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 font-bold tracking-wider text-[10px]">
            {stagePreviewMode === "key" ? "KEY" : stagePreviewMode === "fill" ? "FILL" : "PGM"}
          </span>
          <span className="font-semibold text-slate-200 truncate max-w-[240px]">
            {activeColumn ? `${activeColumn.number} — ${activeColumn.name}` : "No Active Cue"}
          </span>
          {blackout && (
            <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white font-bold text-[10px]">
              BLACKOUT
            </span>
          )}
          {freeze && (
            <span className="px-1.5 py-0.5 rounded bg-sky-500/30 text-sky-200 font-bold text-[10px]">
              FROZEN
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {/* PGM / FILL / KEY Preview Switcher */}
          <div className="flex items-center bg-[#0a0d14] border border-[#232a3b] rounded p-0.5 text-[10px] font-bold">
            {(
              [
                ["standard", "PGM"],
                ["fill", "FILL"],
                ["key", "KEY"],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                onClick={() => setStagePreviewMode(m)}
                className={`px-1.5 py-0.5 rounded transition ${
                  stagePreviewMode === m
                    ? m === "key"
                      ? "bg-slate-200 text-black"
                      : "bg-cyan-500/25 text-cyan-200"
                    : "text-slate-400 hover:text-slate-200"
                }`}
                title={`Preview ${label} Signal`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            onClick={toggleSafeGuides}
            className={`px-2 py-0.5 rounded text-[10px] font-medium flex items-center gap-1 transition ${
              showSafeGuides
                ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40"
                : "text-slate-400 hover:text-slate-200 bg-[#181e2c]"
            }`}
            title="Toggle Broadcast Safe Area Guides"
          >
            <Grid3x3 className="w-3 h-3" />
            Guides
          </button>
          <button
            onClick={() => setShowLayerMap((v) => !v)}
            className={`px-2 py-0.5 rounded text-[10px] font-medium flex items-center gap-1 transition ${
              showLayerMap
                ? "bg-purple-500/25 text-purple-200 border border-purple-400/60"
                : "text-slate-400 hover:text-slate-200 bg-[#181e2c]"
            }`}
            title="Toggle Interactive Layer Mapping on Canvas (Drag to move X/Y & corner to scale)"
          >
            <Move className="w-3 h-3" />
            Layer Map
          </button>
          <button
            onClick={toggleCornerPinHandles}
            className={`px-2 py-0.5 rounded text-[10px] font-medium flex items-center gap-1 transition ${
              showCornerPinHandles
                ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                : "text-slate-400 hover:text-slate-200 bg-[#181e2c]"
            }`}
            title="Toggle Interactive Corner-Pin Warping Handles"
          >
            <Crosshair className="w-3 h-3" />
            Warp Handles
          </button>
          {showCornerPinHandles && (
            <button
              onClick={() => {
                if (editingOutput) resetOutputCornerPin(editingOutput.id);
                else if (editingLayer) resetLayerCornerPin(editingLayer.id);
              }}
              className="px-1.5 py-0.5 rounded text-[10px] text-slate-300 hover:text-white bg-[#1a2030] flex items-center gap-1"
              title="Reset Corner-Pin Warp"
            >
              <RotateCcw className="w-3 h-3" />
              Reset
            </button>
          )}
          <span className="text-[10px] font-mono text-emerald-300/90 pl-2 border-l border-[#232a3b] truncate max-w-[260px]" title={gpuLabel}>
            {canvasWidth}×{canvasHeight} • {gpuLabel} • {fps} FPS
          </span>
        </div>
      </div>

      {/* Live Compositor Canvas (fits available area at exact Master Canvas aspect ratio) */}
      <div
        ref={stageAreaRef}
        className="flex-1 min-h-0 p-2 flex items-center justify-center bg-[#07090d] overflow-hidden"
      >
        <div
          ref={containerRef}
          onPointerDown={(e) => {
            if (e.button !== 0 || showCornerPinHandles || showLayerMap) return;
            const stageCol = previewColumnId
              ? columns.find((c) => c.id === previewColumnId)
              : activeColumn;
            if (!stageCol || !containerRef.current) return;
            const rect = containerRef.current.getBoundingClientRect();
            const nx = (e.clientX - rect.left) / Math.max(1, rect.width);
            const ny = (e.clientY - rect.top) / Math.max(1, rect.height);

            // Hit-test active layers from topmost to bottommost
            let hit: { layerId: string; clip: ClipItem } | null = null;
            for (let i = layers.length - 1; i >= 0; i--) {
              const l = layers[i];
              if (l.muted || l.locked) continue;
              const c = stageCol.clips[l.id];
              if (!c || c.kind === "empty") continue;
              const routedOut = l.targetOutputId
                ? outputs.find((o) => o.id === l.targetOutputId)
                : undefined;
              const reg = routedOut?.slice ?? { x: 0, y: 0, w: 1, h: 1 };
              const cx = reg.x + reg.w * 0.5 + c.offsetX * reg.w;
              const cy = reg.y + reg.h * 0.5 + c.offsetY * reg.h;
              const hw = (c.scaleX * reg.w) / 2;
              const hh = (c.scaleY * reg.h) / 2;
              if (nx >= cx - hw && nx <= cx + hw && ny >= cy - hh && ny <= cy + hh) {
                hit = { layerId: l.id, clip: c };
                break;
              }
            }
            if (!hit) return;
            containerRef.current.setPointerCapture(e.pointerId);
            setSelection({ type: "clip", columnId: stageCol.id, layerId: hit.layerId });
            setActiveLayerDragId(hit.layerId);
            layerMapDragRef.current = {
              mode: "move",
              columnId: stageCol.id,
              layerId: hit.layerId,
              startX: e.clientX,
              startY: e.clientY,
              origOffsetX: hit.clip.offsetX,
              origOffsetY: hit.clip.offsetY,
              origScaleX: hit.clip.scaleX,
              origScaleY: hit.clip.scaleY,
            };
          }}
          onPointerMove={handlePointerMove}
          onPointerUp={() => {
            setDraggingCorner(null);
            layerMapDragRef.current = null;
            setActiveLayerDragId(null);
            setSnapGuides({ x: null, y: null });
          }}
          onPointerCancel={() => {
            setDraggingCorner(null);
            layerMapDragRef.current = null;
            setActiveLayerDragId(null);
            setSnapGuides({ x: null, y: null });
          }}
          style={{
            width: fitSize.w,
            height: fitSize.h,
          }}
          className={`relative shrink-0 bg-black rounded overflow-hidden border shadow-2xl shadow-black/70 select-none ${
            previewColumnId
              ? "border-amber-400 ring-2 ring-amber-500/40"
              : playbackKilled
              ? "border-rose-500/70"
              : "border-[#232a3b]"
          } ${!showCornerPinHandles ? "cursor-move" : ""}`}
        >
          <canvas
            ref={canvasRef}
            width={internalRes.w}
            height={internalRes.h}
            className="w-full h-full block"
          />

          {/* Preview Mode Banner (Previewing a column on Stage without touching Live Outputs) */}
          {previewColumnId && (() => {
            const pCol = columns.find((c) => c.id === previewColumnId);
            return (
              <div
                onPointerDown={(e) => e.stopPropagation()}
                className="absolute top-2 left-2 right-2 z-30 flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-amber-950/90 border border-amber-400/70 backdrop-blur-sm text-xs shadow-lg"
              >
                <div className="flex items-center gap-2 text-amber-200 font-semibold truncate">
                  <span className="px-1.5 py-0.5 rounded bg-amber-400 text-black font-mono text-[10px] font-bold">
                    PREVIEW
                  </span>
                  <span className="truncate">
                    Cue {pCol?.number} • {pCol?.name} (Live outputs unchanged)
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={takePreviewLive}
                    className="px-2.5 py-1 rounded bg-emerald-500 hover:bg-emerald-400 text-[#04150e] font-bold text-[11px] transition"
                  >
                    TAKE LIVE
                  </button>
                  <button
                    onClick={() => setPreviewColumn(null)}
                    className="px-2 py-1 rounded bg-black/50 hover:bg-black/80 text-amber-200 text-[11px] transition"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            );
          })()}

          {/* Playback Killed Banner (after Esc) */}
          {playbackKilled && !previewColumnId && (
            <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
              <div className="px-3.5 py-2 rounded-md bg-black/80 border border-rose-500/60 text-center">
                <div className="text-xs font-bold tracking-wider uppercase text-rose-400">
                  Playback Killed (ESC)
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5">
                  Outputs cleared • Click a column or press Play to resume
                </div>
              </div>
            </div>
          )}

          {/* Canvas Mapping Output Slices Overlay (shown whenever Guides, Layer Map, or active drag is enabled) */}
          {(showSafeGuides || showLayerMap || activeLayerDragId !== null) && (
            <div className="pointer-events-none absolute inset-0 z-[8]">
              {outputs.map((out, idx) => {
                const sliceColors = ["#06b6d4", "#a855f7", "#10b981", "#f59e0b", "#ec4899", "#3b82f6"];
                const col = sliceColors[idx % sliceColors.length];
                const pxX = Math.round(out.slice.x * safeCw);
                const pxY = Math.round(out.slice.y * safeCh);
                const pxW = Math.round(out.slice.w * safeCw);
                const pxH = Math.round(out.slice.h * safeCh);
                return (
                  <div
                    key={`guide-slice-${out.id}`}
                    style={{
                      left: `${out.slice.x * 100}%`,
                      top: `${out.slice.y * 100}%`,
                      width: `${out.slice.w * 100}%`,
                      height: `${out.slice.h * 100}%`,
                      borderColor: `${col}cc`,
                    }}
                    className="absolute border border-dashed flex items-end justify-start p-1"
                  >
                    <span
                      style={{ color: col, borderColor: `${col}66` }}
                      className="px-1.5 py-0.5 rounded bg-black/75 border font-mono text-[9px] font-semibold"
                    >
                      {out.name} • {pxX},{pxY} ({pxW}×{pxH}px)
                    </span>
                  </div>
                );
              })}

              {/* Active Magnetic Snap Guide Lines */}
              {snapGuides.x !== null && (
                <div
                  style={{ left: `${snapGuides.x * 100}%` }}
                  className="absolute top-0 bottom-0 w-0.5 bg-yellow-300 shadow-[0_0_8px_#fde047] z-30"
                />
              )}
              {snapGuides.y !== null && (
                <div
                  style={{ top: `${snapGuides.y * 100}%` }}
                  className="absolute left-0 right-0 h-0.5 bg-yellow-300 shadow-[0_0_8px_#fde047] z-30"
                />
              )}
            </div>
          )}

          {/* Interactive Layer Mapping Overlay (drag layers directly on canvas for X/Y & Scale, snaps to Output Slices) */}
          {showLayerMap && activeColumn && (
            <div className="absolute inset-0 z-10">
              {layers.map((layer, idx) => {
                const clip = activeColumn.clips[layer.id];
                if (!clip || clip.kind === "empty" || layer.muted) return null;
                const isSel =
                  selection?.type === "clip" &&
                  selection.columnId === activeColumn.id &&
                  selection.layerId === layer.id;
                const routedOut = layer.targetOutputId
                  ? outputs.find((o) => o.id === layer.targetOutputId)
                  : undefined;
                const reg = routedOut?.slice ?? { x: 0, y: 0, w: 1, h: 1 };
                const boxW = Math.max(4, Math.min(200, clip.scaleX * reg.w * 100));
                const boxH = Math.max(4, Math.min(200, clip.scaleY * reg.h * 100));
                const centerX = reg.x + reg.w * 0.5 + clip.offsetX * reg.w;
                const centerY = reg.y + reg.h * 0.5 + clip.offsetY * reg.h;
                const leftPct = centerX * 100 - boxW / 2;
                const topPct = centerY * 100 - boxH / 2;
                const pxX = Math.round(clip.offsetX * reg.w * safeCw);
                const pxY = Math.round(clip.offsetY * reg.h * safeCh);
                const pxW = Math.round(clip.scaleX * reg.w * safeCw);
                const pxH = Math.round(clip.scaleY * reg.h * safeCh);

                return (
                  <div
                    key={layer.id}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setSelection({
                        type: "clip",
                        columnId: activeColumn.id,
                        layerId: layer.id,
                      });
                      containerRef.current?.setPointerCapture(e.pointerId);
                      setActiveLayerDragId(layer.id);
                      layerMapDragRef.current = {
                        mode: "move",
                        columnId: activeColumn.id,
                        layerId: layer.id,
                        startX: e.clientX,
                        startY: e.clientY,
                        origOffsetX: clip.offsetX,
                        origOffsetY: clip.offsetY,
                        origScaleX: clip.scaleX,
                        origScaleY: clip.scaleY,
                      };
                    }}
                    style={{
                      left: `${leftPct}%`,
                      top: `${topPct}%`,
                      width: `${boxW}%`,
                      height: `${boxH}%`,
                      borderColor: layer.color,
                      backgroundColor: isSel ? `${layer.color}22` : `${layer.color}10`,
                      zIndex: isSel ? 30 : 15 + idx,
                    }}
                    className={`absolute border-2 rounded-sm cursor-move flex flex-col justify-between p-1 ${
                      activeLayerDragId === layer.id ? "ring-2 ring-white/80" : ""
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 text-[9px] font-mono text-white pointer-events-none">
                      <span
                        className="px-1 py-0.5 rounded bg-black/75 font-sans font-bold truncate"
                        style={{ color: layer.color }}
                      >
                        {layer.name}
                      </span>
                      <span className="px-1 py-0.5 rounded bg-black/75 shrink-0">
                        X:{pxX}px Y:{pxY}px • {pxW}×{pxH}px
                      </span>
                    </div>

                    {/* 1-Click Snap Layer to Any Output Canvas Slice */}
                    {isSel && outputs.length > 0 && (
                      <div
                        onPointerDown={(e) => e.stopPropagation()}
                        className="flex flex-wrap items-center gap-1 self-end pr-4"
                      >
                        {outputs.map((out) => (
                          <button
                            key={out.id}
                            onClick={(e) => {
                              e.stopPropagation();
                              const sl = out.slice;
                              updateClip(activeColumn.id, layer.id, {
                                offsetX: Number((sl.x + sl.w / 2 - 0.5).toFixed(4)),
                                offsetY: Number((sl.y + sl.h / 2 - 0.5).toFixed(4)),
                                scaleX: Number(sl.w.toFixed(4)),
                                scaleY: Number(sl.h.toFixed(4)),
                              });
                            }}
                            className="px-1.5 py-0.5 rounded bg-black/80 hover:bg-cyan-500/30 border border-cyan-400/60 text-cyan-200 text-[9px] font-mono transition"
                            title={`Snap ${layer.name} to exact ${out.name} canvas slice`}
                          >
                            Snap → {out.name.split("•")[0].trim()}
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Bottom-Right Scale Handle (Hold Shift for free X/Y stretch) */}
                    <div
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        setSelection({
                          type: "clip",
                          columnId: activeColumn.id,
                          layerId: layer.id,
                        });
                        containerRef.current?.setPointerCapture(e.pointerId);
                        setActiveLayerDragId(layer.id);
                        layerMapDragRef.current = {
                          mode: "scale",
                          columnId: activeColumn.id,
                          layerId: layer.id,
                          startX: e.clientX,
                          startY: e.clientY,
                          origOffsetX: clip.offsetX,
                          origOffsetY: clip.offsetY,
                          origScaleX: clip.scaleX,
                          origScaleY: clip.scaleY,
                        };
                      }}
                      style={{ backgroundColor: layer.color }}
                      className="absolute -right-1.5 -bottom-1.5 w-3.5 h-3.5 rounded-sm border border-white cursor-nwse-resize shadow"
                      title="Drag corner to scale layer (Hold Shift for free X/Y, Alt to disable snap)"
                    />
                  </div>
                );
              })}
            </div>
          )}

          {/* Broadcast Action/Title Safe Guides */}
          {showSafeGuides && (
            <div className="pointer-events-none absolute inset-0">
              <div className="absolute inset-[5%] border border-dashed border-cyan-400/40" />
              <div className="absolute inset-[10%] border border-dashed border-amber-400/40" />
              <div className="absolute left-1/2 top-0 bottom-0 w-px bg-white/15" />
              <div className="absolute top-1/2 left-0 right-0 h-px bg-white/15" />
            </div>
          )}

          {/* Interactive 4-Corner Perspective Warp Handles */}
          {showCornerPinHandles && activePin && (
            <div className="absolute inset-0">
              <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox="0 0 100 100" preserveAspectRatio="none">
                <polygon
                  points={`${activePin.tl[0] * 100},${activePin.tl[1] * 100} ${activePin.tr[0] * 100},${activePin.tr[1] * 100} ${activePin.br[0] * 100},${activePin.br[1] * 100} ${activePin.bl[0] * 100},${activePin.bl[1] * 100}`}
                  fill="rgba(245, 158, 11, 0.08)"
                  stroke="#f59e0b"
                  strokeWidth="0.6"
                  strokeDasharray="2 1"
                />
              </svg>
              {(["tl", "tr", "br", "bl"] as CornerKey[]).map((key) => {
                const [nx, ny] = activePin[key];
                return (
                  <button
                    key={key}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      (e.target as HTMLElement).setPointerCapture(e.pointerId);
                      setDraggingCorner(key);
                    }}
                    style={{ left: `${nx * 100}%`, top: `${ny * 100}%` }}
                    className="absolute -translate-x-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-amber-400 border-2 border-[#0a0d14] shadow-lg flex items-center justify-center text-[8px] font-bold text-black cursor-grab active:cursor-grabbing hover:scale-110 transition-transform"
                    title={`Drag ${key.toUpperCase()} corner`}
                  >
                    {key.toUpperCase()}
                  </button>
                );
              })}
              <div className="absolute bottom-2 left-2 px-2 py-0.5 rounded bg-black/75 border border-amber-500/40 text-[10px] text-amber-300 font-medium pointer-events-none">
                Warping: {editingOutput ? editingOutput.name : editingLayer?.name}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Interactive Video Timeline & Scrub Bar (Mitti / Millumin Style) */}
      {(() => {
        const dur = Math.max(0.1, activeVideoDuration || 60);
        const cur = Math.max(0, Math.min(dur, activeVideoTime || 0));
        const inPt = primaryEntry?.clip.inPoint ? Math.min(dur, primaryEntry.clip.inPoint) : 0;
        const outPt =
          primaryEntry?.clip.outPoint && primaryEntry.clip.outPoint > inPt
            ? Math.min(dur, primaryEntry.clip.outPoint)
            : dur;
        const rem = Math.max(0, outPt - cur);
        const pct = Math.max(0, Math.min(100, (cur / dur) * 100));
        const inPct = Math.max(0, Math.min(100, (inPt / dur) * 100));
        const outPct = Math.max(0, Math.min(100, (outPt / dur) * 100));

        const ratioFromEvent = (e: React.PointerEvent) => {
          if (!timelineRef.current) return 0;
          const rect = timelineRef.current.getBoundingClientRect();
          return Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        };

        const handleTimelineDrag = (e: React.PointerEvent, mode: "scrub" | "in" | "out") => {
          const t = Number((ratioFromEvent(e) * dur).toFixed(2));
          if (mode === "in" && primaryEntry && activeColumn) {
            const clampedIn = Math.max(0, Math.min(outPt - 0.5, t));
            updateClip(activeColumn.id, primaryEntry.layerId, { inPoint: clampedIn });
            seekActiveVideo(clampedIn);
          } else if (mode === "out" && primaryEntry && activeColumn) {
            const clampedOut = Math.min(dur, Math.max(inPt + 0.5, t));
            updateClip(activeColumn.id, primaryEntry.layerId, { outPoint: clampedOut });
            seekActiveVideo(clampedOut);
          } else {
            seekActiveVideo(t);
          }
        };

        return (
          <div
            className={`px-3 ${
              compactTimeline ? "py-1.5 gap-1" : "py-2 gap-1.5"
            } bg-[#0e121b] border-t border-[#1e2536] flex flex-col select-none`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              {/* Left: Active clip name + Elapsed / Duration + Compact/NLE Toggle */}
              <div className="flex items-center gap-2 min-w-0">
                <button
                  onClick={toggleCompactTimeline}
                  className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-bold uppercase border transition ${
                    compactTimeline
                      ? "bg-amber-500/20 border-amber-500/50 text-amber-300"
                      : "bg-[#182032] border-cyan-500/30 text-cyan-300 hover:bg-[#1f2940]"
                  }`}
                  title={
                    compactTimeline
                      ? "Compact Timeline active — click to expand NLE multi-layer tracks"
                      : "NLE Timeline active — click to switch to Compact Timeline view"
                  }
                >
                  {compactTimeline ? "COMPACT" : "NLE"}
                </button>
                <span className="text-slate-200 font-medium truncate max-w-[200px]">
                  {primaryEntry ? primaryEntry.clip.name : "No Active Media"}
                </span>
                <span className="font-mono text-cyan-300 font-bold">
                  {formatClockShort(cur)}
                </span>
                <span className="text-slate-500">/</span>
                <span className="font-mono text-slate-400">
                  {formatClockShort(dur)}
                </span>
              </div>

              {/* Center: Quick Seek & In/Out Trim Buttons */}
              <div className="flex items-center gap-1">
                <button
                  onClick={() => seekActiveVideo(Math.max(inPt, cur - 5))}
                  className="px-1.5 py-0.5 rounded bg-[#171e2d] hover:bg-[#232d44] text-slate-300 text-[10px] font-mono flex items-center gap-0.5"
                  title="Jump Back 5s"
                >
                  <Rewind className="w-3 h-3" /> -5s
                </button>
                <button
                  onClick={() => seekActiveVideo(Math.min(outPt, cur + 5))}
                  className="px-1.5 py-0.5 rounded bg-[#171e2d] hover:bg-[#232d44] text-slate-300 text-[10px] font-mono flex items-center gap-0.5"
                  title="Jump Forward 5s"
                >
                  +5s <FastForward className="w-3 h-3" />
                </button>

                <div className="w-px h-3.5 bg-[#252f44] mx-1" />

                {/* Classic Broadcast Go To 30 / 20 / 10 Seconds Remaining */}
                {([30, 20, 10] as const).map((sec) => (
                  <button
                    key={sec}
                    onClick={() => seekActiveVideo(Math.max(inPt, outPt - sec))}
                    className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold border transition ${
                      sec === 10
                        ? "bg-rose-500/15 hover:bg-rose-500/30 border-rose-500/40 text-rose-300"
                        : sec === 20
                        ? "bg-amber-500/15 hover:bg-amber-500/30 border-amber-500/40 text-amber-300"
                        : "bg-cyan-500/15 hover:bg-cyan-500/30 border-cyan-500/40 text-cyan-300"
                    }`}
                    title={`Go to ${sec}s remaining (Alt+${sec / 10})`}
                  >
                    Go {sec}
                  </button>
                ))}

                {primaryEntry && activeColumn && (
                  <>
                    <div className="w-px h-3.5 bg-[#252f44] mx-1" />
                    <button
                      onClick={() =>
                        updateClip(activeColumn.id, primaryEntry.layerId, {
                          inPoint: Number(cur.toFixed(2)),
                        })
                      }
                      className="px-1.5 py-0.5 rounded bg-[#171e2d] hover:bg-emerald-500/20 text-emerald-300 text-[10px] font-mono flex items-center gap-0.5"
                      title="Set Clip In Point to current playhead"
                    >
                      <Scissors className="w-2.5 h-2.5" /> Set In
                    </button>
                    <button
                      onClick={() =>
                        updateClip(activeColumn.id, primaryEntry.layerId, {
                          outPoint: Number(cur.toFixed(2)),
                        })
                      }
                      className="px-1.5 py-0.5 rounded bg-[#171e2d] hover:bg-amber-500/20 text-amber-300 text-[10px] font-mono flex items-center gap-0.5"
                      title="Set Clip Out Point to current playhead"
                    >
                      Set Out
                    </button>
                    {(inPt > 0 || (primaryEntry.clip.outPoint > 0 && outPt < dur)) && (
                      <button
                        onClick={() =>
                          updateClip(activeColumn.id, primaryEntry.layerId, {
                            inPoint: 0,
                            outPoint: 0,
                          })
                        }
                        className="px-1.5 py-0.5 rounded bg-[#171e2d] hover:bg-rose-500/20 text-rose-300 text-[10px] font-mono"
                        title="Clear In/Out Trim"
                      >
                        Clear
                      </button>
                    )}
                  </>
                )}
              </div>

              {/* Right: Mitti-style Color-Coded Remaining Countdown */}
              <div
                className={`font-mono text-xs font-bold px-2 py-0.5 rounded border ${
                  rem <= 5
                    ? "bg-rose-600/25 border-rose-500/60 text-rose-300 animate-pulse"
                    : rem <= 10
                    ? "bg-amber-500/20 border-amber-500/50 text-amber-300"
                    : "bg-[#090c12] border-[#222b3e] text-slate-300"
                }`}
                title="Remaining Time"
              >
                -{formatClockShort(rem)}
              </div>
            </div>

            {/* Interactive Scrubbing Track with Draggable IN / OUT Trim Handles */}
            <div
              ref={timelineRef}
              onPointerDown={(e) => {
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                setTrimDragMode("scrub");
                setScrubbing(true);
                handleTimelineDrag(e, "scrub");
              }}
              onPointerMove={(e) => {
                if (trimDragMode) handleTimelineDrag(e, trimDragMode);
              }}
              onPointerUp={(e) => {
                if (trimDragMode) handleTimelineDrag(e, trimDragMode);
                setTrimDragMode(null);
                setScrubbing(false);
              }}
              onPointerCancel={() => {
                setTrimDragMode(null);
                setScrubbing(false);
              }}
              className="relative h-7 bg-[#080b11] border border-[#232c40] rounded cursor-pointer overflow-visible group"
            >
              {/* Subtle tick ruler */}
              <div
                className="absolute inset-0 opacity-20 pointer-events-none rounded overflow-hidden"
                style={{
                  backgroundImage:
                    "repeating-linear-gradient(to right, #64748b 0px, #64748b 1px, transparent 1px, transparent 40px)",
                }}
              />

              {/* Dimmed trimmed-out region (Before IN) */}
              {inPct > 0 && (
                <div
                  className="absolute top-0 bottom-0 left-0 bg-black/65 pointer-events-none rounded-l"
                  style={{ width: `${inPct}%` }}
                />
              )}

              {/* Dimmed trimmed-out region (After OUT) */}
              {outPct < 100 && (
                <div
                  className="absolute top-0 bottom-0 right-0 bg-black/65 pointer-events-none rounded-r"
                  style={{ width: `${100 - outPct}%` }}
                />
              )}

              {/* Active In..Out Trim Range */}
              <div
                className="absolute top-0 bottom-0 bg-cyan-500/15 border-y border-cyan-400/40 pointer-events-none"
                style={{
                  left: `${inPct}%`,
                  width: `${Math.max(0, outPct - inPct)}%`,
                }}
              />

              {/* Played Progress Fill */}
              <div
                className="absolute top-0 bottom-0 left-0 bg-gradient-to-r from-cyan-500/30 to-emerald-400/40 pointer-events-none"
                style={{ width: `${pct}%` }}
              />

              {/* Draggable IN Trim Handle */}
              {primaryEntry && activeColumn && (
                <div
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    timelineRef.current?.setPointerCapture(e.pointerId);
                    setScrubbing(true);
                    setTrimDragMode("in");
                  }}
                  style={{ left: `${inPct}%` }}
                  className="absolute -top-0.5 -bottom-0.5 w-3 -ml-1 bg-emerald-500 hover:bg-emerald-400 border border-emerald-200 rounded-l cursor-ew-resize z-20 flex items-center justify-center shadow"
                  title={`Drag IN trim point (${formatClockShort(inPt)})`}
                >
                  <div className="w-0.5 h-3 bg-emerald-950 rounded-full" />
                </div>
              )}

              {/* Draggable OUT Trim Handle */}
              {primaryEntry && activeColumn && (
                <div
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    timelineRef.current?.setPointerCapture(e.pointerId);
                    setScrubbing(true);
                    setTrimDragMode("out");
                  }}
                  style={{ left: `${outPct}%` }}
                  className="absolute -top-0.5 -bottom-0.5 w-3 -ml-2 bg-amber-500 hover:bg-amber-400 border border-amber-200 rounded-r cursor-ew-resize z-20 flex items-center justify-center shadow"
                  title={`Drag OUT trim point (${formatClockShort(outPt)})`}
                >
                  <div className="w-0.5 h-3 bg-amber-950 rounded-full" />
                </div>
              )}

              {/* Playhead Needle */}
              <div
                className="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_8px_#22d3ee] pointer-events-none z-10"
                style={{ left: `${pct}%` }}
              >
                <div className="w-2.5 h-2.5 -ml-[4px] -mt-[1px] bg-cyan-300 rotate-45 rounded-[1px]" />
              </div>
            </div>

            {/* NLE Multi-Layer Timeline (Time Ruler + Draggable Clip Timing & Trim Handles per Layer) */}
            {!compactTimeline && layers.length > 0 && (() => {
              const nleTotalDur = Math.max(dur, 10) / timelineZoom;
              const tickCount = 6;
              return (
                <div className="flex flex-col gap-1 pt-0.5">
                  {/* NLE Ruler Header + Zoom Controls */}
                  <div className="flex items-center gap-1.5 h-4 text-[9px] font-mono text-slate-500">
                    <div className="w-36 shrink-0 flex items-center justify-between px-1">
                      <span className="uppercase tracking-wider font-bold text-slate-400">
                        NLE Tracks
                      </span>
                      <div className="flex items-center gap-0.5">
                        {([1, 2, 4] as const).map((z) => (
                          <button
                            key={z}
                            onClick={() => setTimelineZoom(z)}
                            className={`px-1 rounded text-[9px] transition ${
                              timelineZoom === z
                                ? "bg-cyan-500/25 text-cyan-200 font-bold"
                                : "hover:bg-[#1a2233] text-slate-500"
                            }`}
                            title={`Timeline Zoom ${z}x`}
                          >
                            {z}x
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="relative flex-1 h-full border-b border-[#1f283b] overflow-hidden">
                      {Array.from({ length: tickCount + 1 }).map((_, idx) => {
                        const frac = idx / tickCount;
                        const sec = frac * nleTotalDur;
                        return (
                          <span
                            key={idx}
                            style={{ left: `${frac * 100}%` }}
                            className="absolute top-0 -translate-x-1/2 text-[8px] text-slate-500"
                          >
                            {formatClockShort(sec)}
                          </span>
                        );
                      })}
                    </div>
                  </div>

                  {/* Per-Layer NLE Lanes */}
                  <div className="flex flex-col gap-1 max-h-28 overflow-y-auto">
                    {layers.map((layer) => {
                      const lClip = activeColumn?.clips[layer.id];
                      const isSel =
                        selection?.type === "clip" &&
                        selection.columnId === activeColumn?.id &&
                        selection.layerId === layer.id;

                      const lClipFullDur = Math.max(
                        1,
                        lClip?.kind === "video"
                          ? dur
                          : lClip?.duration && lClip.duration > 0
                          ? lClip.duration
                          : dur
                      );
                      const lStart = lClip ? Math.max(0, lClip.startTime ?? 0) : 0;
                      const lIn = lClip ? Math.max(0, lClip.inPoint || 0) : 0;
                      const lOut =
                        lClip && lClip.outPoint > lIn
                          ? Math.min(lClipFullDur, lClip.outPoint)
                          : lClipFullDur;
                      const lLen = Math.max(0.5, lOut - lIn);

                      const leftPct = Math.max(0, Math.min(98, (lStart / nleTotalDur) * 100));
                      const widthPct = Math.max(
                        3,
                        Math.min(100 - leftPct, (lLen / nleTotalDur) * 100)
                      );
                      const nlePlayheadPct = Math.max(
                        0,
                        Math.min(100, (cur / nleTotalDur) * 100)
                      );

                      return (
                        <div
                          key={layer.id}
                          className="flex items-center gap-1.5 h-6 text-[10px]"
                        >
                          {/* Layer Label */}
                          <button
                            onClick={() =>
                              lClip && activeColumn
                                ? setSelection({
                                    type: "clip",
                                    columnId: activeColumn.id,
                                    layerId: layer.id,
                                  })
                                : setSelection({ type: "layer", layerId: layer.id })
                            }
                            className={`w-36 shrink-0 flex items-center gap-1.5 px-1.5 h-full rounded border truncate text-left transition ${
                              isSel
                                ? "bg-[#1a2438] border-cyan-500/50 text-cyan-200"
                                : "bg-[#0b0f18] border-[#1e2638] text-slate-300 hover:border-slate-500"
                            } ${layer.muted ? "opacity-45" : ""}`}
                            title={layer.name}
                          >
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: layer.color }}
                            />
                            <span className="truncate flex-1 font-medium">{layer.name}</span>
                            {layer.muted && (
                              <span className="text-[9px] text-rose-400 font-bold">M</span>
                            )}
                            {layer.solo && (
                              <span className="text-[9px] text-amber-300 font-bold">S</span>
                            )}
                          </button>

                          {/* Interactive NLE Clip Track Lane */}
                          <div
                            onPointerDown={(e) => {
                              const rect = e.currentTarget.getBoundingClientRect();
                              const ratio = Math.max(
                                0,
                                Math.min(1, (e.clientX - rect.left) / rect.width)
                              );
                              seekActiveVideo(Number((ratio * nleTotalDur).toFixed(2)));
                            }}
                            className="relative flex-1 h-full bg-[#080b11] border border-[#1d2536] rounded overflow-hidden cursor-pointer"
                          >
                            {lClip && lClip.kind !== "empty" && activeColumn ? (
                              <div
                                onPointerDown={(e) => {
                                  e.stopPropagation();
                                  setSelection({
                                    type: "clip",
                                    columnId: activeColumn.id,
                                    layerId: layer.id,
                                  });
                                  const laneEl = e.currentTarget.parentElement;
                                  const laneWidth = laneEl?.getBoundingClientRect().width ?? 400;
                                  setActiveNleDrag(`${layer.id}-move`);
                                  document.body.style.cursor = "grabbing";
                                  nleDragRef.current = {
                                    mode: "move",
                                    columnId: activeColumn.id,
                                    layerId: layer.id,
                                    startClientX: e.clientX,
                                    laneWidth,
                                    totalDur: nleTotalDur,
                                    origStart: lStart,
                                    origIn: lIn,
                                    origOut: lOut,
                                    clipDur: lClipFullDur,
                                  };
                                }}
                                style={{
                                  left: `${leftPct}%`,
                                  width: `${widthPct}%`,
                                  backgroundColor: `${layer.color}38`,
                                  borderColor: isSel ? "#22d3ee" : `${layer.color}aa`,
                                }}
                                title={`Drag clip to shift start time (${formatClockShort(lStart)} → ${formatClockShort(lStart + lLen)}) • Drag left/right edges to trim`}
                                className={`absolute top-0.5 bottom-0.5 border rounded-sm px-2 flex items-center justify-between gap-1 overflow-hidden cursor-grab active:cursor-grabbing ${
                                  layer.muted ? "opacity-35" : ""
                                } ${
                                  activeNleDrag?.startsWith(layer.id)
                                    ? "ring-1 ring-white/80"
                                    : ""
                                }`}
                              >
                                {/* Left NLE Trim Handle (In Point) */}
                                <div
                                  onPointerDown={(e) => {
                                    e.stopPropagation();
                                    setSelection({
                                      type: "clip",
                                      columnId: activeColumn.id,
                                      layerId: layer.id,
                                    });
                                    const laneEl = e.currentTarget.parentElement?.parentElement;
                                    const laneWidth = laneEl?.getBoundingClientRect().width ?? 400;
                                    setActiveNleDrag(`${layer.id}-in`);
                                    document.body.style.cursor = "ew-resize";
                                    nleDragRef.current = {
                                      mode: "trimIn",
                                      columnId: activeColumn.id,
                                      layerId: layer.id,
                                      startClientX: e.clientX,
                                      laneWidth,
                                      totalDur: nleTotalDur,
                                      origStart: lStart,
                                      origIn: lIn,
                                      origOut: lOut,
                                      clipDur: lClipFullDur,
                                    };
                                  }}
                                  className="absolute left-0 top-0 bottom-0 w-1.5 bg-emerald-400/80 hover:bg-emerald-300 cursor-ew-resize z-10"
                                  title={`Drag to trim IN (${formatClockShort(lIn)})`}
                                />

                                <span className="truncate text-[9px] font-semibold text-white pl-1 pointer-events-none">
                                  {lClip.name}
                                </span>
                                <span className="text-[8px] font-mono text-slate-200/90 shrink-0 pr-1 pointer-events-none">
                                  {formatClockShort(lStart)}–{formatClockShort(lStart + lLen)}
                                </span>

                                {/* Right NLE Trim Handle (Out Point) */}
                                <div
                                  onPointerDown={(e) => {
                                    e.stopPropagation();
                                    setSelection({
                                      type: "clip",
                                      columnId: activeColumn.id,
                                      layerId: layer.id,
                                    });
                                    const laneEl = e.currentTarget.parentElement?.parentElement;
                                    const laneWidth = laneEl?.getBoundingClientRect().width ?? 400;
                                    setActiveNleDrag(`${layer.id}-out`);
                                    document.body.style.cursor = "ew-resize";
                                    nleDragRef.current = {
                                      mode: "trimOut",
                                      columnId: activeColumn.id,
                                      layerId: layer.id,
                                      startClientX: e.clientX,
                                      laneWidth,
                                      totalDur: nleTotalDur,
                                      origStart: lStart,
                                      origIn: lIn,
                                      origOut: lOut,
                                      clipDur: lClipFullDur,
                                    };
                                  }}
                                  className="absolute right-0 top-0 bottom-0 w-1.5 bg-amber-400/80 hover:bg-amber-300 cursor-ew-resize z-10"
                                  title={`Drag to trim OUT (${formatClockShort(lOut)})`}
                                />
                              </div>
                            ) : (
                              <div className="h-full flex items-center px-2 text-[9px] text-slate-600 italic">
                                Empty
                              </div>
                            )}

                            {/* Synchronized Playhead Line across all layers */}
                            <div
                              className="absolute top-0 bottom-0 w-0.5 bg-cyan-300/85 pointer-events-none z-20"
                              style={{ left: `${nlePlayheadPct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}
          </div>
        );
      })()}
    </div>
  );
};
