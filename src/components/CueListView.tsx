import React from "react";
import { Play, Plus, Copy, Trash2, ListVideo, ArrowRight } from "lucide-react";
import { useShowStore } from "../store/useShowStore";
import { formatClockShort } from "../engine/MediaPool";

export const CueListView: React.FC = () => {
  const columns = useShowStore((s) => s.columns);
  const layers = useShowStore((s) => s.layers);
  const activeColumnId = useShowStore((s) => s.activeColumnId);
  const selection = useShowStore((s) => s.selection);
  const cueElapsedSec = useShowStore((s) => s.cueElapsedSec);

  const triggerColumn = useShowStore((s) => s.triggerColumn);
  const setSelection = useShowStore((s) => s.setSelection);
  const addColumn = useShowStore((s) => s.addColumn);
  const duplicateColumn = useShowStore((s) => s.duplicateColumn);
  const removeColumn = useShowStore((s) => s.removeColumn);

  const activeIndex = columns.findIndex((c) => c.id === activeColumnId);

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#0d1017] overflow-hidden">
      {/* Header */}
      <div className="h-9 px-3 bg-[#121620] border-b border-[#212838] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2 text-xs text-slate-300 font-medium">
          <ListVideo className="w-3.5 h-3.5 text-cyan-400" />
          <span>Sequential Cue List (Mitti Mode)</span>
          <span className="text-[11px] text-slate-500">
            • Press Spacebar for GO, or double-click any cue row
          </span>
        </div>
        <button
          onClick={() => addColumn()}
          className="px-2.5 py-1 rounded bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-[11px] font-semibold text-cyan-300 flex items-center gap-1 transition"
        >
          <Plus className="w-3 h-3" />
          Add Cue
        </button>
      </div>

      {/* Cue Rows */}
      <div className="flex-1 overflow-auto p-2 space-y-1">
        {columns.map((col, idx) => {
          const isActive = col.id === activeColumnId;
          const isNext =
            activeIndex >= 0 && idx === (activeIndex + 1) % columns.length && !isActive;
          const isSelected =
            selection?.type === "column" && selection.columnId === col.id;

          const activeClips = layers
            .map((l) => ({ layer: l, clip: col.clips[l.id] }))
            .filter((x) => x.clip && x.clip.kind !== "empty");

          const primaryDuration = activeClips[0]?.clip?.duration || 60;

          return (
            <div
              key={col.id}
              onClick={() => setSelection({ type: "column", columnId: col.id })}
              onDoubleClick={() => triggerColumn(col.id)}
              className={`rounded-md border px-3 py-2.5 flex items-center gap-3 cursor-pointer transition select-none ${
                isActive
                  ? "bg-emerald-500/15 border-emerald-500/60 shadow shadow-emerald-900/20"
                  : isSelected
                  ? "bg-[#182032] border-cyan-500/60"
                  : "bg-[#121621] border-[#22293a] hover:bg-[#161c2a]"
              }`}
            >
              {/* Status & Cue # */}
              <div className="flex items-center gap-2 w-24 shrink-0">
                <span
                  className="w-1.5 h-8 rounded-full shrink-0"
                  style={{ backgroundColor: isActive ? "#10b981" : col.color }}
                />
                <div className="flex flex-col">
                  <span className="font-mono text-sm font-bold text-slate-100 leading-none">
                    Q{col.number}
                  </span>
                  {isActive && (
                    <span className="text-[9px] font-bold text-emerald-400 tracking-wider uppercase mt-0.5">
                      ON AIR
                    </span>
                  )}
                  {isNext && (
                    <span className="text-[9px] font-bold text-amber-400 tracking-wider uppercase mt-0.5 flex items-center gap-0.5">
                      <ArrowRight className="w-2.5 h-2.5" />
                      NEXT
                    </span>
                  )}
                </div>
              </div>

              {/* Cue Name & Notes */}
              <div className="flex-1 min-w-0">
                <div className="text-xs font-semibold text-slate-100 truncate">
                  {col.name}
                </div>
                <div className="text-[11px] text-slate-400 truncate mt-0.5">
                  {activeClips.length > 0
                    ? activeClips.map((a) => `${a.clip!.name}`).join("  +  ")
                    : "Empty cue — assign media in Dashboard"}
                </div>
              </div>

              {/* Transition */}
              <div className="w-28 shrink-0 text-right font-mono text-[11px] text-slate-300">
                <div className="uppercase">{col.transition}</div>
                <div className="text-[10px] text-slate-500">
                  {col.transitionDuration.toFixed(1)}s
                </div>
              </div>

              {/* Clock / Progress */}
              <div className="w-24 shrink-0 text-right font-mono text-xs">
                {isActive ? (
                  <span className="text-emerald-300 font-bold">
                    {formatClockShort(cueElapsedSec)}
                  </span>
                ) : (
                  <span className="text-slate-400">
                    {formatClockShort(primaryDuration)}
                  </span>
                )}
              </div>

              {/* Actions */}
              <div className="flex items-center gap-1 shrink-0">
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    triggerColumn(col.id);
                  }}
                  className={`px-2.5 py-1 rounded text-[11px] font-bold flex items-center gap-1 transition ${
                    isActive
                      ? "bg-emerald-500 text-[#03140c]"
                      : "bg-[#1e2638] hover:bg-emerald-500 hover:text-[#03140c] text-slate-200"
                  }`}
                >
                  <Play className="w-3 h-3 fill-current" />
                  GO
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    duplicateColumn(col.id);
                  }}
                  className="p-1.5 rounded hover:bg-[#232c40] text-slate-400 hover:text-slate-200"
                  title="Duplicate Cue"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
                {columns.length > 1 && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      removeColumn(col.id);
                    }}
                    className="p-1.5 rounded hover:bg-rose-500/20 text-slate-400 hover:text-rose-300"
                    title="Delete Cue"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
