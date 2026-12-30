import React, { useEffect, useRef, useState } from "react";
import { Crosshair, Grid3x3, RotateCcw } from "lucide-react";
import { CompositorEngine, type RenderLayerInput } from "../engine/CompositorEngine";
import { MediaPool, formatTimecode } from "../engine/MediaPool";
import { useShowStore } from "../store/useShowStore";
import type { CornerPin, Layer } from "../types/show";

type CornerKey = "tl" | "tr" | "br" | "bl";

export const StageMonitor: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<CompositorEngine | null>(null);
  const poolRef = useRef<MediaPool | null>(null);
  const [backend, setBackend] = useState<"WebGL2" | "Canvas2D">("WebGL2");
  const [draggingCorner, setDraggingCorner] = useState<CornerKey | null>(null);

  const activeColumnId = useShowStore((s) => s.activeColumnId);
  const columns = useShowStore((s) => s.columns);
  const layers = useShowStore((s) => s.layers);
  const selection = useShowStore((s) => s.selection);
  const outputs = useShowStore((s) => s.outputs);
  const fps = useShowStore((s) => s.fps);
  const blackout = useShowStore((s) => s.blackout);
  const freeze = useShowStore((s) => s.freeze);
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

  const activeColumn = columns.find((c) => c.id === activeColumnId);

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
    setBackend(engine.backendName);

    let rafId = 0;
    let lastFrameTime = performance.now();
    let frameCount = 0;
    let fpsAccumulator = 0;
    let tcAccumulator = 0;
    let clockSec = 0;

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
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

      if (state.isPlaying) {
        clockSec += dt;
        tcAccumulator += dt;
        // Throttle React/Zustand timecode updates to 10Hz instead of 60Hz to prevent UI lag!
        if (tcAccumulator >= 0.1) {
          tcAccumulator = 0;
          state.setCueElapsed((Date.now() - state.cueStartTimeMs) / 1000);
        }
      }

      const currCol = state.columns.find((c) => c.id === state.activeColumnId);
      const prevCol = state.previousColumnId
        ? state.columns.find((c) => c.id === state.previousColumnId)
        : undefined;

      const transDur = Math.max(0.001, currCol?.transitionDuration ?? 0.5);
      const transElapsed = (now - state.transitionStartedAt) / 1000;
      const rawProgress =
        currCol?.transition === "cut" || !prevCol
          ? 1
          : Math.max(0, Math.min(1, transElapsed / transDur));

      const hasSolo = state.layers.some((l) => l.solo);
      const tc = formatTimecode((Date.now() - state.cueStartTimeMs) / 1000, 30);
      const activeVideoKeys = new Set<string>();
      const renderLayers: RenderLayerInput[] = [];

      const collectColumnLayers = (
        col: typeof currCol,
        opacityMult: number
      ) => {
        if (!col || opacityMult <= 0.001) return;
        for (const layer of state.layers) {
          if (layer.muted) continue;
          if (hasSolo && !layer.solo) continue;
          const clip = col.clips[layer.id];
          if (!clip || clip.kind === "empty") continue;
          if (clip.kind === "video" && clip.src) {
            activeVideoKeys.add(`${clip.id}::${clip.src}`);
          }
          const src = pool.getSourceElement(clip, clockSec, state.isPlaying, tc, layer.id);
          if (!src) continue;
          renderLayers.push({
            id: `${col.id}-${layer.id}-${clip.id}`,
            source: src,
            opacity: layer.opacity * opacityMult,
            blendMode: layer.blendMode,
            cornerPin: layer.cornerPin,
            scaleX: clip.scaleX,
            scaleY: clip.scaleY,
            offsetX: clip.offsetX,
            offsetY: clip.offsetY,
            rotation: clip.rotation,
            colorGrade: clip.colorGrade,
          });
        }
      };

      const transType = currCol?.transition ?? "fade";
      if (rawProgress < 1 && prevCol) {
        if (transType === "dipBlack") {
          if (rawProgress < 0.5) {
            collectColumnLayers(prevCol, 1 - rawProgress * 2);
          } else {
            collectColumnLayers(currCol, (rawProgress - 0.5) * 2);
          }
        } else if (transType === "wipeLeft" || transType === "wipeRight") {
          collectColumnLayers(prevCol, 1);
          collectColumnLayers(currCol, 1);
        } else {
          // Crossfade
          collectColumnLayers(prevCol, 1 - rawProgress);
          collectColumnLayers(currCol, rawProgress);
        }
      } else {
        collectColumnLayers(currCol, 1);
      }

      pool.pauseAllExcept(activeVideoKeys);

      engine.render({
        layers: renderLayers,
        masterOpacity: state.masterOpacity,
        blackout: state.blackout,
        outputMode: state.stagePreviewMode,
        transitionType: rawProgress < 1 ? transType : undefined,
        transitionProgress: rawProgress,
      });
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      engine.dispose();
      pool.dispose();
    };
  }, []);

  // Dragging corner-pin handles on the stage monitor
  const handlePointerMove = (e: React.PointerEvent) => {
    if (!draggingCorner || !containerRef.current || !activePin) return;
    const rect = containerRef.current.getBoundingClientRect();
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
    <div className="flex flex-col bg-[#0a0c11] border-b border-[#232a3b] shrink-0">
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
          <span className="text-[10px] font-mono text-slate-400 pl-2 border-l border-[#232a3b]">
            {backend} • {fps} FPS • 1920×1080
          </span>
        </div>
      </div>

      {/* 16:9 Live Compositor Canvas */}
      <div className="p-3 flex items-center justify-center bg-[#07090d]">
        <div
          ref={containerRef}
          onPointerMove={handlePointerMove}
          onPointerUp={() => setDraggingCorner(null)}
          onPointerLeave={() => setDraggingCorner(null)}
          className="relative w-full max-w-[680px] aspect-video bg-black rounded overflow-hidden border border-[#232a3b] shadow-2xl shadow-black/70 select-none"
        >
          <canvas
            ref={canvasRef}
            width={1280}
            height={720}
            className="w-full h-full block"
          />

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
    </div>
  );
};
