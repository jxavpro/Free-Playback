import React, { useRef, useState } from "react";
import { LayoutGrid, Move } from "lucide-react";
import { useShowStore } from "../store/useShowStore";
import type { CanvasSlice } from "../types/show";

const OUTPUT_COLORS = [
  "#06b6d4", // Cyan
  "#a855f7", // Purple
  "#10b981", // Emerald
  "#f59e0b", // Amber
  "#ec4899", // Pink
  "#3b82f6", // Blue
];

type DragMode =
  | {
      type: "move" | "resize";
      outputId: string;
      startX: number;
      startY: number;
      orig: CanvasSlice;
    }
  | null;

/**
 * Interactive 2D Master Canvas Output Mapper (Millumin / Resolume / Disguise style).
 * Drag or resize each output's slice directly on the master canvas, or enter exact pixel coords.
 */
export const CanvasMapper: React.FC = () => {
  const canvasWidth = useShowStore((s) => s.canvasWidth);
  const canvasHeight = useShowStore((s) => s.canvasHeight);
  const outputs = useShowStore((s) => s.outputs);
  const layers = useShowStore((s) => s.layers);
  const columns = useShowStore((s) => s.columns);
  const activeColumnId = useShowStore((s) => s.activeColumnId);
  const selection = useShowStore((s) => s.selection);
  const setSelection = useShowStore((s) => s.setSelection);
  const updateOutput = useShowStore((s) => s.updateOutput);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragMode>(null);
  const [activeDragId, setActiveDragId] = useState<string | null>(null);
  const [showLayers, setShowLayers] = useState(true);

  const activeColumn = columns.find((c) => c.id === activeColumnId);

  const selectedOutput =
    (selection?.type === "output"
      ? outputs.find((o) => o.id === selection.outputId)
      : undefined) || outputs[0];

  const applySlice = (outputId: string, slice: CanvasSlice) => {
    const w = Math.max(0.05, Math.min(1, slice.w));
    const h = Math.max(0.05, Math.min(1, slice.h));
    const x = Math.max(0, Math.min(1 - w, slice.x));
    const y = Math.max(0, Math.min(1 - h, slice.y));
    updateOutput(outputId, {
      slice: {
        x: Number(x.toFixed(4)),
        y: Number(y.toFixed(4)),
        w: Number(w.toFixed(4)),
        h: Number(h.toFixed(4)),
      },
    });
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || !stageRef.current) return;
    const rect = stageRef.current.getBoundingClientRect();
    const dx = (e.clientX - d.startX) / Math.max(1, rect.width);
    const dy = (e.clientY - d.startY) / Math.max(1, rect.height);

    if (d.type === "move") {
      applySlice(d.outputId, {
        x: d.orig.x + dx,
        y: d.orig.y + dy,
        w: d.orig.w,
        h: d.orig.h,
      });
    } else {
      applySlice(d.outputId, {
        x: d.orig.x,
        y: d.orig.y,
        w: Math.max(0.05, Math.min(1 - d.orig.x, d.orig.w + dx)),
        h: Math.max(0.05, Math.min(1 - d.orig.y, d.orig.h + dy)),
      });
    }
  };

  const endDrag = () => {
    dragRef.current = null;
    setActiveDragId(null);
  };

  const safeW = Math.max(1, canvasWidth);
  const safeH = Math.max(1, canvasHeight);

  return (
    <section className="bg-[#121621] border border-[#222a3c] rounded-lg p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
            <LayoutGrid className="w-4 h-4 text-cyan-400" />
            Canvas Mapping (Output Slices & Active Layers on {canvasWidth}×{canvasHeight})
          </h2>
          <p className="text-[11px] text-slate-400 mt-0.5">
            Drag any output box to position its canvas slice, or drag its bottom-right handle to resize. Active cue layers are shown underneath for alignment.
          </p>
        </div>

        {/* Output Selector Pills + Show Layers toggle */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            onClick={() => setShowLayers((v) => !v)}
            className={`px-2 py-1 rounded text-[11px] font-medium border transition ${
              showLayers
                ? "bg-purple-500/20 text-purple-200 border-purple-400/60"
                : "bg-[#0d111a] text-slate-400 border-[#232c40] hover:text-slate-200"
            }`}
          >
            {showLayers ? "Layers Visible" : "Show Layers"}
          </button>
          {outputs.map((out, idx) => {
            const col = OUTPUT_COLORS[idx % OUTPUT_COLORS.length];
            const isSel = selectedOutput?.id === out.id;
            return (
              <button
                key={out.id}
                onClick={() => setSelection({ type: "output", outputId: out.id })}
                className={`px-2 py-1 rounded text-[11px] font-medium border flex items-center gap-1.5 transition ${
                  isSel
                    ? "bg-[#1b2438] text-white border-cyan-400"
                    : "bg-[#0d111a] text-slate-300 border-[#232c40] hover:border-slate-500"
                }`}
              >
                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: col }} />
                <span className="truncate max-w-[140px]">{out.name}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Visual Interactive 2D Master Canvas */}
      <div className="bg-[#070a10] border border-[#1f283b] rounded-lg p-3 flex items-center justify-center">
        <div
          ref={stageRef}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          style={{
            aspectRatio: `${safeW} / ${safeH}`,
            maxHeight: "260px",
          }}
          className="relative w-full max-w-[780px] bg-[#0b101a] border border-slate-600/60 rounded overflow-hidden select-none touch-none"
        >
          {/* Background 10% Grid */}
          <div
            className="absolute inset-0 opacity-25 pointer-events-none"
            style={{
              backgroundImage:
                "linear-gradient(to right, #334155 1px, transparent 1px), linear-gradient(to bottom, #334155 1px, transparent 1px)",
              backgroundSize: "10% 10%",
            }}
          />

          {/* Center Crosshair */}
          <div className="absolute left-1/2 top-0 bottom-0 w-px bg-white/10 pointer-events-none" />
          <div className="absolute top-1/2 left-0 right-0 h-px bg-white/10 pointer-events-none" />

          {/* Active Cue Layer Footprints (Reference Underlay) */}
          {showLayers &&
            activeColumn &&
            layers.map((layer) => {
              const clip = activeColumn.clips[layer.id];
              if (!clip || clip.kind === "empty" || layer.muted) return null;
              const boxW = Math.max(5, Math.min(200, clip.scaleX * 100));
              const boxH = Math.max(5, Math.min(200, clip.scaleY * 100));
              const leftPct = (0.5 + clip.offsetX) * 100 - boxW / 2;
              const topPct = (0.5 + clip.offsetY) * 100 - boxH / 2;
              return (
                <div
                  key={`layer-ref-${layer.id}`}
                  style={{
                    left: `${leftPct}%`,
                    top: `${topPct}%`,
                    width: `${boxW}%`,
                    height: `${boxH}%`,
                    borderColor: `${layer.color}99`,
                    backgroundColor: `${layer.color}14`,
                  }}
                  className="pointer-events-none absolute border border-dashed rounded-sm flex items-start justify-end p-1 z-[5]"
                >
                  <span
                    className="px-1 py-0.5 rounded bg-black/60 text-[8px] font-mono"
                    style={{ color: layer.color }}
                  >
                    {layer.name}
                  </span>
                </div>
              );
            })}

          {/* Output Slice Rectangles */}
          {outputs.map((out, idx) => {
            const color = OUTPUT_COLORS[idx % OUTPUT_COLORS.length];
            const isSel = selectedOutput?.id === out.id;
            const pxX = Math.round(out.slice.x * safeW);
            const pxY = Math.round(out.slice.y * safeH);
            const pxW = Math.round(out.slice.w * safeW);
            const pxH = Math.round(out.slice.h * safeH);

            return (
              <div
                key={out.id}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  setSelection({ type: "output", outputId: out.id });
                  stageRef.current?.setPointerCapture(e.pointerId);
                  setActiveDragId(out.id);
                  dragRef.current = {
                    type: "move",
                    outputId: out.id,
                    startX: e.clientX,
                    startY: e.clientY,
                    orig: { ...out.slice },
                  };
                }}
                style={{
                  left: `${out.slice.x * 100}%`,
                  top: `${out.slice.y * 100}%`,
                  width: `${out.slice.w * 100}%`,
                  height: `${out.slice.h * 100}%`,
                  borderColor: color,
                  backgroundColor: isSel ? `${color}30` : `${color}18`,
                  zIndex: isSel ? 20 : 10 + idx,
                }}
                className={`absolute border-2 rounded-sm cursor-move flex flex-col justify-between p-1.5 transition-shadow ${
                  isSel ? "shadow-[0_0_16px_rgba(34,211,238,0.35)]" : ""
                } ${activeDragId === out.id ? "ring-2 ring-white/70" : ""}`}
              >
                <div className="flex items-center justify-between gap-1 text-[10px] font-bold text-white drop-shadow">
                  <span className="flex items-center gap-1 truncate">
                    <Move className="w-3 h-3 shrink-0 opacity-80" />
                    <span className="truncate">{out.name}</span>
                  </span>
                  <span className="px-1 py-0.5 rounded bg-black/65 font-mono text-[9px] uppercase shrink-0">
                    {out.outputMode}
                  </span>
                </div>

                <div className="flex items-end justify-between text-[9px] font-mono text-slate-100">
                  <span className="px-1 py-0.5 rounded bg-black/65">
                    {pxX},{pxY} • {pxW}×{pxH}
                  </span>
                </div>

                {/* Bottom-Right Resize Handle */}
                <div
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setSelection({ type: "output", outputId: out.id });
                    stageRef.current?.setPointerCapture(e.pointerId);
                    setActiveDragId(out.id);
                    dragRef.current = {
                      type: "resize",
                      outputId: out.id,
                      startX: e.clientX,
                      startY: e.clientY,
                      orig: { ...out.slice },
                    };
                  }}
                  style={{ backgroundColor: color }}
                  className="absolute -right-1.5 -bottom-1.5 w-3.5 h-3.5 rounded-sm border border-white cursor-nwse-resize shadow"
                  title="Drag to resize output canvas slice"
                />
              </div>
            );
          })}
        </div>
      </div>

      {/* Selected Output Exact Pixel Slice Controls & Quick Presets */}
      {selectedOutput && (
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold text-cyan-300">
              {selectedOutput.name}:
            </span>
            {(
              [
                ["X", "x", Math.round(selectedOutput.slice.x * safeW), safeW],
                ["Y", "y", Math.round(selectedOutput.slice.y * safeH), safeH],
                ["W", "w", Math.round(selectedOutput.slice.w * safeW), safeW],
                ["H", "h", Math.round(selectedOutput.slice.h * safeH), safeH],
              ] as const
            ).map(([label, key, pxVal, dim]) => (
              <label key={key} className="flex items-center gap-1 text-[11px] text-slate-400">
                {label}:
                <input
                  type="number"
                  min={key === "w" || key === "h" ? 32 : 0}
                  max={dim}
                  step={1}
                  value={pxVal}
                  onChange={(e) => {
                    const v = parseInt(e.target.value, 10) || 0;
                    applySlice(selectedOutput.id, {
                      ...selectedOutput.slice,
                      [key]: v / dim,
                    });
                  }}
                  className="w-16 bg-[#0b0e14] border border-[#28324a] rounded px-1.5 py-0.5 font-mono text-slate-100 outline-none focus:border-cyan-400"
                />
              </label>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1 text-[10px]">
            {(
              [
                ["Full", { x: 0, y: 0, w: 1, h: 1 }],
                ["Left 1/2", { x: 0, y: 0, w: 0.5, h: 1 }],
                ["Right 1/2", { x: 0.5, y: 0, w: 0.5, h: 1 }],
                ["Left 1/3", { x: 0, y: 0, w: 1 / 3, h: 1 }],
                ["Mid 1/3", { x: 1 / 3, y: 0, w: 1 / 3, h: 1 }],
                ["Right 1/3", { x: 2 / 3, y: 0, w: 1 / 3, h: 1 }],
                ["Top-L 2×2", { x: 0, y: 0, w: 0.5, h: 0.5 }],
                ["Top-R 2×2", { x: 0.5, y: 0, w: 0.5, h: 0.5 }],
                ["Bot-L 2×2", { x: 0, y: 0.5, w: 0.5, h: 0.5 }],
                ["Bot-R 2×2", { x: 0.5, y: 0.5, w: 0.5, h: 0.5 }],
              ] as [string, CanvasSlice][]
            ).map(([label, preset]) => (
              <button
                key={label}
                onClick={() => applySlice(selectedOutput.id, preset)}
                className="px-2 py-1 rounded bg-[#0d111a] hover:bg-cyan-500/20 border border-[#232c40] hover:border-cyan-400/60 text-slate-300 hover:text-cyan-200 font-mono transition"
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
};
