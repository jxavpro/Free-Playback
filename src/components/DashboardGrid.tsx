import React, { useEffect, useRef, useState } from "react";
import {
  Plus,
  Trash2,
  Copy,
  ClipboardPaste,
  FastForward,
  Film,
  Image as ImageIcon,
  Camera,
  Sparkles,
  Square,
  Play,
  VolumeX,
  Layers,
  GripVertical,
  Palette,
} from "lucide-react";
import { useShowStore } from "../store/useShowStore";
import { openMediaFileDialog } from "../lib/tauriBridge";
import { ClipThumbnail } from "./ClipThumbnail";
import type { BlendMode, ClipItem, TestPatternType } from "../types/show";

const BLEND_MODES: BlendMode[] = ["normal", "add", "screen", "multiply", "overlay"];

const COL_SIZE_PRESETS: { label: string; width: number }[] = [
  { label: "S", width: 140 },
  { label: "M", width: 184 },
  { label: "L", width: 248 },
  { label: "XL", width: 320 },
];

const COLOR_SWATCHES = [
  "#0ea5e9", // Sky
  "#06b6d4", // Cyan
  "#10b981", // Emerald
  "#22c55e", // Green
  "#84cc16", // Lime
  "#eab308", // Yellow
  "#f59e0b", // Amber
  "#f97316", // Orange
  "#ef4444", // Red
  "#ec4899", // Pink
  "#a855f7", // Purple
  "#6366f1", // Indigo
  "#64748b", // Slate
];

const PATTERN_PRESETS: { pattern: TestPatternType; label: string }[] = [
  { pattern: "lowerThird", label: "Lower Third (Alpha Key+Fill)" },
  { pattern: "gradient", label: "Aurora Stage Wash" },
  { pattern: "pulse", label: "Stinger Pulse" },
  { pattern: "smpte", label: "SMPTE Color Bars" },
  { pattern: "alignment", label: "Alignment Grid" },
  { pattern: "timecode", label: "Timecode Burn-In" },
];

type ContextMenuState =
  | { kind: "column"; columnId: string; layerId?: string; x: number; y: number }
  | { kind: "layer"; layerId: string; x: number; y: number }
  | null;

export const DashboardGrid: React.FC = () => {
  const layers = useShowStore((s) => s.layers);
  const columns = useShowStore((s) => s.columns);
  const outputs = useShowStore((s) => s.outputs);
  const activeColumnId = useShowStore((s) => s.activeColumnId);
  const previewMode = useShowStore((s) => s.previewMode);
  const previewColumnId = useShowStore((s) => s.previewColumnId);
  const playbackKilled = useShowStore((s) => s.playbackKilled);
  const selection = useShowStore((s) => s.selection);
  const copiedClip = useShowStore((s) => s.copiedClip);

  const triggerColumn = useShowStore((s) => s.triggerColumn);
  const setPreviewColumn = useShowStore((s) => s.setPreviewColumn);
  const setSelection = useShowStore((s) => s.setSelection);
  const addLayer = useShowStore((s) => s.addLayer);
  const removeLayer = useShowStore((s) => s.removeLayer);
  const updateLayer = useShowStore((s) => s.updateLayer);
  const addColumn = useShowStore((s) => s.addColumn);
  const duplicateColumn = useShowStore((s) => s.duplicateColumn);
  const removeColumn = useShowStore((s) => s.removeColumn);
  const updateColumn = useShowStore((s) => s.updateColumn);
  const reorderColumns = useShowStore((s) => s.reorderColumns);
  const setClip = useShowStore((s) => s.setClip);
  const copyClip = useShowStore((s) => s.copyClip);
  const pasteClip = useShowStore((s) => s.pasteClip);
  const moveClip = useShowStore((s) => s.moveClip);
  const assignMediaClip = useShowStore((s) => s.assignMediaClip);
  const assignPatternClip = useShowStore((s) => s.assignPatternClip);
  const assignCameraClip = useShowStore((s) => s.assignCameraClip);
  const assignSolidClip = useShowStore((s) => s.assignSolidClip);

  const [pickerCell, setPickerCell] = useState<{ columnId: string; layerId: string } | null>(null);
  const [draggingColId, setDraggingColId] = useState<string | null>(null);
  const [dragOverColId, setDragOverColId] = useState<string | null>(null);
  const [draggingClipCell, setDraggingClipCell] = useState<{
    columnId: string;
    layerId: string;
  } | null>(null);
  const [dragOverClipCell, setDragOverClipCell] = useState<{
    columnId: string;
    layerId: string;
  } | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState>(null);

  // Pointer-based column reorder & clip drag-and-drop (works reliably in Tauri v2 WebView2 where HTML5 drag is intercepted)
  const reorderDragRef = useRef<{
    colId: string;
    startX: number;
    started: boolean;
    overId: string | null;
  } | null>(null);
  const clipDragRef = useRef<{
    fromColId: string;
    fromLayerId: string;
    startX: number;
    startY: number;
    started: boolean;
    overColId: string | null;
    overLayerId: string | null;
  } | null>(null);
  const suppressNextClickRef = useRef(false);

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      // 1. Column header drag-to-reorder
      const drag = reorderDragRef.current;
      if (drag) {
        if (!drag.started && Math.abs(e.clientX - drag.startX) >= 6) {
          drag.started = true;
          setDraggingColId(drag.colId);
          document.body.style.cursor = "grabbing";
        }
        if (!drag.started) return;
        const els = document.elementsFromPoint(e.clientX, e.clientY);
        let hitColId: string | null = null;
        for (const el of els) {
          const cid = el.getAttribute("data-col-header-id") || el.getAttribute("data-drop-col");
          if (cid) {
            hitColId = cid;
            break;
          }
        }
        if (hitColId !== drag.overId) {
          drag.overId = hitColId;
          setDragOverColId(hitColId);
        }
        return;
      }

      // 2. Clip content drag-and-drop between cells/columns
      const cdrag = clipDragRef.current;
      if (cdrag) {
        if (
          !cdrag.started &&
          Math.hypot(e.clientX - cdrag.startX, e.clientY - cdrag.startY) >= 6
        ) {
          cdrag.started = true;
          setDraggingClipCell({ columnId: cdrag.fromColId, layerId: cdrag.fromLayerId });
          document.body.style.cursor = e.altKey ? "copy" : "grabbing";
        }
        if (!cdrag.started) return;
        document.body.style.cursor = e.altKey ? "copy" : "grabbing";
        const els = document.elementsFromPoint(e.clientX, e.clientY);
        let hitCol: string | null = null;
        let hitLayer: string | null = null;
        for (const el of els) {
          const cid = el.getAttribute("data-drop-col");
          const lid = el.getAttribute("data-drop-layer");
          if (cid && lid) {
            hitCol = cid;
            hitLayer = lid;
            break;
          }
        }
        if (hitCol !== cdrag.overColId || hitLayer !== cdrag.overLayerId) {
          cdrag.overColId = hitCol;
          cdrag.overLayerId = hitLayer;
          setDragOverClipCell(hitCol && hitLayer ? { columnId: hitCol, layerId: hitLayer } : null);
        }
      }
    };

    const finishDrag = (e: PointerEvent) => {
      const drag = reorderDragRef.current;
      if (drag) {
        reorderDragRef.current = null;
        document.body.style.cursor = "";
        if (drag.started) {
          suppressNextClickRef.current = true;
          window.setTimeout(() => {
            suppressNextClickRef.current = false;
          }, 60);
          if (drag.overId && drag.overId !== drag.colId) {
            reorderColumns(drag.colId, drag.overId);
          }
        }
        setDraggingColId(null);
        setDragOverColId(null);
      }

      const cdrag = clipDragRef.current;
      if (cdrag) {
        clipDragRef.current = null;
        document.body.style.cursor = "";
        if (cdrag.started) {
          suppressNextClickRef.current = true;
          window.setTimeout(() => {
            suppressNextClickRef.current = false;
          }, 60);
          if (
            cdrag.overColId &&
            cdrag.overLayerId &&
            (cdrag.overColId !== cdrag.fromColId || cdrag.overLayerId !== cdrag.fromLayerId)
          ) {
            moveClip(
              cdrag.fromColId,
              cdrag.fromLayerId,
              cdrag.overColId,
              cdrag.overLayerId,
              e.altKey
            );
          }
        }
        setDraggingClipCell(null);
        setDragOverClipCell(null);
      }
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", finishDrag);
    window.addEventListener("pointercancel", finishDrag);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", finishDrag);
      window.removeEventListener("pointercancel", finishDrag);
    };
  }, [reorderColumns, moveClip]);

  // Dismiss context menu on outside click or Escape
  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setContextMenu(null);
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [contextMenu]);

  // Drag-resizable column width (persisted); clip cell height scales with it
  const [colWidth, setColWidthRaw] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem("fpb.dashboard.colWidth"));
      if (Number.isFinite(v) && v >= 120 && v <= 520) return v;
    } catch {
      /* ignore */
    }
    return 184;
  });
  const setColWidth = (v: number) => {
    const c = Math.round(Math.max(120, Math.min(520, v)));
    setColWidthRaw(c);
    try {
      localStorage.setItem("fpb.dashboard.colWidth", String(c));
    } catch {
      /* ignore */
    }
  };
  const colDragRef = useRef<{ startX: number; startW: number } | null>(null);
  const cellHeight = Math.round(Math.max(72, Math.min(200, colWidth * 0.52)));

  const handleLoadLocalFile = async (columnId: string, layerId: string) => {
    setPickerCell(null);
    const media = await openMediaFileDialog();
    if (media) {
      assignMediaClip(columnId, layerId, media);
    }
  };

  const handleDropFile = (e: React.DragEvent, columnId: string, layerId: string) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    const isImage = file.type.startsWith("image/");
    const isVideo = file.type.startsWith("video/");
    if (!isImage && !isVideo) return;
    const url = URL.createObjectURL(file);
    assignMediaClip(columnId, layerId, {
      name: file.name,
      src: url,
      kind: isImage ? "image" : "video",
    });
  };

  const renderClipBadge = (clip: ClipItem) => {
    if (clip.kind === "video") return <Film className="w-3 h-3 text-cyan-400 shrink-0" />;
    if (clip.kind === "image") return <ImageIcon className="w-3 h-3 text-purple-400 shrink-0" />;
    if (clip.kind === "camera") return <Camera className="w-3 h-3 text-rose-400 shrink-0" />;
    if (clip.kind === "solid") return <Square className="w-3 h-3 text-slate-400 shrink-0" />;
    return <Sparkles className="w-3 h-3 text-emerald-400 shrink-0" />;
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#0d1017] overflow-hidden">
      {/* Toolbar */}
      <div className="h-9 px-3 bg-[#121620] border-b border-[#212838] flex items-center justify-between shrink-0 gap-2">
        <div className="flex items-center gap-2 text-xs text-slate-300 font-medium min-w-0">
          <Layers className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
          <span className="shrink-0">Column Dashboard</span>
          <span className="text-[11px] text-slate-500 truncate hidden lg:inline">
            • Drag clips between cells (Alt+drag to copy) • Ctrl+C / Ctrl+V • Right-click for options
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {/* Column Sizing Presets (S / M / L / XL) */}
          <div
            className="flex items-center bg-[#0d111a] border border-[#232b3e] rounded p-0.5"
            title="Column size presets (or drag column border)"
          >
            <span className="px-1.5 text-[9px] uppercase tracking-wider text-slate-500 font-bold">
              Size
            </span>
            {COL_SIZE_PRESETS.map((preset) => {
              const active = Math.abs(colWidth - preset.width) <= 16;
              return (
                <button
                  key={preset.label}
                  onClick={() => setColWidth(preset.width)}
                  className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold transition ${
                    active
                      ? "bg-cyan-500/25 text-cyan-200 border border-cyan-500/40"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
          <button
            onClick={addLayer}
            className="px-2.5 py-1 rounded bg-[#1b2233] hover:bg-[#252f47] text-[11px] font-medium text-slate-200 flex items-center gap-1 transition"
          >
            <Plus className="w-3 h-3 text-cyan-400" />
            Add Layer
          </button>
          <button
            onClick={() => addColumn()}
            className="px-2.5 py-1 rounded bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-[11px] font-semibold text-cyan-300 flex items-center gap-1 transition"
          >
            <Plus className="w-3 h-3" />
            Add Cue Column
          </button>
        </div>
      </div>

      {/* Scrollable Matrix */}
      <div className="flex-1 overflow-auto relative">
        <table
          className="border-collapse table-fixed w-max"
          style={{ ["--fpb-cell-h" as string]: `${cellHeight}px` } as React.CSSProperties}
        >
          <colgroup>
            <col style={{ width: 240 }} />
            {columns.map((col) => (
              <col key={col.id} style={{ width: colWidth }} />
            ))}
          </colgroup>
          <thead>
            <tr className="bg-[#11151f] sticky top-0 z-20">
              {/* Top-Left Layer Header */}
              <th className="sticky left-0 z-30 w-60 bg-[#11151f] border-b border-r border-[#232a3b] px-3 py-2 text-left text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Layers ({layers.length})
              </th>

              {/* Column Headers (Pointer-Draggable to Reorder • Right-Click for Color) */}
              {columns.map((col) => {
                const isActive = col.id === activeColumnId;
                const isPreviewed = col.id === previewColumnId;
                const isSelected =
                  selection?.type === "column" && selection.columnId === col.id;
                const isDragging = draggingColId === col.id;
                const isDragOver = dragOverColId === col.id && draggingColId !== col.id;
                return (
                  <th
                    key={col.id}
                    data-col-header-id={col.id}
                    onPointerDown={(e) => {
                      if (e.button !== 0 || colDragRef.current) return;
                      // Ignore clicks on action buttons (duplicate / auto)
                      if ((e.target as HTMLElement).closest("[data-col-action]")) return;
                      reorderDragRef.current = {
                        colId: col.id,
                        startX: e.clientX,
                        started: false,
                        overId: null,
                      };
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setSelection({ type: "column", columnId: col.id });
                      setContextMenu({
                        kind: "column",
                        columnId: col.id,
                        x: Math.min(e.clientX, window.innerWidth - 230),
                        y: Math.min(e.clientY, window.innerHeight - 260),
                      });
                    }}
                    className={`relative border-b border-r border-[#232a3b] p-0 align-top select-none transition ${
                      isDragging ? "opacity-40" : ""
                    } ${
                      isDragOver ? "ring-2 ring-inset ring-cyan-400 bg-cyan-500/20" : ""
                    } ${
                      isPreviewed
                        ? "bg-amber-500/15 ring-1 ring-inset ring-amber-400/70"
                        : isActive && !playbackKilled
                        ? "bg-emerald-500/15"
                        : isSelected
                        ? "bg-[#1a2233]"
                        : "bg-[#11151f] hover:bg-[#171c29]"
                    }`}
                  >
                    <div
                      className="h-1.5 w-full"
                      style={{
                        backgroundColor: isPreviewed
                          ? "#f59e0b"
                          : isActive && !playbackKilled
                          ? "#10b981"
                          : col.color,
                      }}
                    />
                    <div className="p-2 flex flex-col gap-1">
                      <div className="flex items-center justify-between gap-1">
                        <span
                          className="cursor-grab active:cursor-grabbing text-slate-500 hover:text-cyan-300 shrink-0 -ml-0.5"
                          title="Drag left/right to reorder column • Right-click to change color"
                        >
                          <GripVertical className="w-3.5 h-3.5" />
                        </span>
                        <button
                          onClick={() => {
                            if (suppressNextClickRef.current) return;
                            if (previewMode) {
                              setPreviewColumn(col.id);
                            } else {
                              triggerColumn(col.id);
                              setSelection({ type: "column", columnId: col.id });
                            }
                          }}
                          onDoubleClick={() => {
                            triggerColumn(col.id);
                            setSelection({ type: "column", columnId: col.id });
                          }}
                          className="flex items-center gap-1.5 text-left min-w-0 group flex-1"
                          title={
                            previewMode
                              ? "Click to Preview on Stage • Double-click to Take Live"
                              : "Click to Trigger Live (restarts videos from beginning) • Drag left/right to reorder"
                          }
                        >
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold shrink-0 ${
                              isPreviewed
                                ? "bg-amber-400 text-black"
                                : isActive && !playbackKilled
                                ? "bg-emerald-500 text-[#03140c]"
                                : "bg-[#1f2738] text-slate-300 group-hover:bg-cyan-500 group-hover:text-black"
                            }`}
                          >
                            {col.number}
                          </span>
                          <span className="text-xs font-semibold text-slate-100 truncate">
                            {col.name}
                          </span>
                        </button>

                        <div data-col-action className="flex items-center gap-0.5 shrink-0">
                          <button
                            onClick={() =>
                              updateColumn(col.id, { autoFollow: !col.autoFollow })
                            }
                            className={`px-1 py-0.5 rounded text-[9px] font-mono font-bold flex items-center gap-0.5 transition ${
                              col.autoFollow
                                ? "bg-amber-500/25 text-amber-300 border border-amber-500/50"
                                : "text-slate-500 hover:text-slate-300 hover:bg-[#252e42]"
                            }`}
                            title={
                              col.autoFollow
                                ? "Auto-Advance ON (click to disable)"
                                : "Enable Auto-Advance when clip finishes"
                            }
                          >
                            <FastForward className="w-2.5 h-2.5" />
                            {col.autoFollow ? "AUTO" : ""}
                          </button>
                          <button
                            onClick={() => duplicateColumn(col.id)}
                            className="p-1 rounded hover:bg-[#252e42] text-slate-400 hover:text-slate-200"
                            title="Duplicate Column"
                          >
                            <Copy className="w-3 h-3" />
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono">
                        <span className="uppercase truncate">
                          {col.transition} {col.transitionDuration.toFixed(1)}s
                        </span>
                        {isPreviewed ? (
                          <span className="text-amber-300 font-bold shrink-0">PVW</span>
                        ) : isActive && !playbackKilled ? (
                          <span className="text-emerald-400 font-bold flex items-center gap-0.5 shrink-0">
                            <Play className="w-2.5 h-2.5 fill-emerald-400" />
                            LIVE
                          </span>
                        ) : null}
                      </div>
                    </div>

                    {/* Drag handle: resize all cue columns */}
                    <div
                      data-col-action
                      title="Drag to resize all columns • Double-click to reset"
                      onPointerDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                        colDragRef.current = { startX: e.clientX, startW: colWidth };
                        document.body.style.cursor = "col-resize";
                      }}
                      onPointerMove={(e) => {
                        const d = colDragRef.current;
                        if (d) setColWidth(d.startW + (e.clientX - d.startX));
                      }}
                      onPointerUp={() => {
                        colDragRef.current = null;
                        document.body.style.cursor = "";
                      }}
                      onPointerCancel={() => {
                        colDragRef.current = null;
                        document.body.style.cursor = "";
                      }}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        setColWidth(184);
                      }}
                      onClick={(e) => e.stopPropagation()}
                      className="absolute top-0 -right-1 w-2 h-full z-10 cursor-col-resize touch-none hover:bg-cyan-400/50 active:bg-cyan-400/80"
                    />
                  </th>
                );
              })}
            </tr>
          </thead>

          <tbody>
            {layers.map((layer) => {
              const isLayerSelected =
                selection?.type === "layer" && selection.layerId === layer.id;

              return (
                <tr key={layer.id} className="group">
                  {/* Sticky Layer Controls (Right-click to change layer color) */}
                  <td
                    onClick={() => setSelection({ type: "layer", layerId: layer.id })}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setSelection({ type: "layer", layerId: layer.id });
                      setContextMenu({
                        kind: "layer",
                        layerId: layer.id,
                        x: Math.min(e.clientX, window.innerWidth - 230),
                        y: Math.min(e.clientY, window.innerHeight - 200),
                      });
                    }}
                    className={`sticky left-0 z-10 border-b border-r border-[#232a3b] p-2.5 cursor-pointer transition ${
                      isLayerSelected
                        ? "bg-[#192133]"
                        : "bg-[#10141d] hover:bg-[#151a26]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 mb-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: layer.color }}
                        />
                        <span className="text-xs font-semibold text-slate-200 truncate">
                          {layer.name}
                        </span>
                      </div>
                      {layers.length > 1 && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            removeLayer(layer.id);
                          }}
                          className="p-0.5 rounded opacity-0 group-hover:opacity-100 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 transition"
                          title="Remove Layer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 mb-2">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          updateLayer(layer.id, { muted: !layer.muted });
                        }}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold transition ${
                          layer.muted
                            ? "bg-rose-500/30 text-rose-200 border border-rose-500/50"
                            : "bg-[#1c2333] text-slate-400 hover:text-slate-200"
                        }`}
                        title="Mute Layer"
                      >
                        M
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          updateLayer(layer.id, { solo: !layer.solo });
                        }}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold transition ${
                          layer.solo
                            ? "bg-amber-500/30 text-amber-200 border border-amber-500/50"
                            : "bg-[#1c2333] text-slate-400 hover:text-slate-200"
                        }`}
                        title="Solo Layer"
                      >
                        S
                      </button>
                      <select
                        value={layer.blendMode}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) =>
                          updateLayer(layer.id, {
                            blendMode: e.target.value as BlendMode,
                          })
                        }
                        className="flex-1 bg-[#181f2e] border border-[#273147] rounded px-1.5 py-0.5 text-[10px] text-slate-200 uppercase outline-none"
                      >
                        {BLEND_MODES.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.01}
                        value={layer.opacity}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) =>
                          updateLayer(layer.id, {
                            opacity: parseFloat(e.target.value),
                          })
                        }
                        className="pro-fader flex-1"
                      />
                      <span className="text-[10px] font-mono text-slate-400 w-7 text-right">
                        {Math.round(layer.opacity * 100)}%
                      </span>
                    </div>

                    {/* Layer-to-Output Routing (auto-maps every clip on this layer to a screen slice) */}
                    <div className="flex items-center gap-1.5 mt-1.5">
                      <span className="text-[9px] uppercase tracking-wider text-slate-500 font-bold shrink-0">
                        Out
                      </span>
                      <select
                        value={layer.targetOutputId ?? ""}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) =>
                          updateLayer(layer.id, {
                            targetOutputId: e.target.value || null,
                          })
                        }
                        title="Route all clips on this layer to a specific Output Canvas Slice"
                        className={`flex-1 min-w-0 rounded px-1.5 py-0.5 text-[10px] outline-none border transition ${
                          layer.targetOutputId
                            ? "bg-cyan-500/15 border-cyan-500/50 text-cyan-200 font-semibold"
                            : "bg-[#151b28] border-[#252f45] text-slate-400"
                        }`}
                      >
                        <option value="">Full Canvas</option>
                        {outputs.map((out) => (
                          <option key={out.id} value={out.id}>
                            → {out.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </td>

                  {/* Clip Cells */}
                  {columns.map((col) => {
                    const clip = col.clips[layer.id];
                    const isColActive = col.id === activeColumnId;
                    const isCellSelected =
                      selection?.type === "clip" &&
                      selection.columnId === col.id &&
                      selection.layerId === layer.id;
                    const isDraggingThisClip =
                      draggingClipCell?.columnId === col.id &&
                      draggingClipCell?.layerId === layer.id;
                    const isDragOverThisClip =
                      dragOverClipCell?.columnId === col.id &&
                      dragOverClipCell?.layerId === layer.id &&
                      !isDraggingThisClip;

                    return (
                      <td
                        key={`${col.id}-${layer.id}`}
                        data-drop-col={col.id}
                        data-drop-layer={layer.id}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => handleDropFile(e, col.id, layer.id)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setSelection({
                            type: "clip",
                            columnId: col.id,
                            layerId: layer.id,
                          });
                          setContextMenu({
                            kind: "column",
                            columnId: col.id,
                            layerId: layer.id,
                            x: Math.min(e.clientX, window.innerWidth - 236),
                            y: Math.min(e.clientY, window.innerHeight - 320),
                          });
                        }}
                        className={`border-b border-r border-[#232a3b] p-1.5 align-top relative transition ${
                          isDragOverThisClip
                            ? "ring-2 ring-inset ring-cyan-400 bg-cyan-500/20"
                            : isColActive
                            ? "bg-emerald-500/[0.04]"
                            : ""
                        }`}
                      >
                        {clip ? (
                          <div
                            onPointerDown={(e) => {
                              if (e.button !== 0) return;
                              if ((e.target as HTMLElement).closest("[data-clip-action]")) return;
                              clipDragRef.current = {
                                fromColId: col.id,
                                fromLayerId: layer.id,
                                startX: e.clientX,
                                startY: e.clientY,
                                started: false,
                                overColId: null,
                                overLayerId: null,
                              };
                            }}
                            onClick={() => {
                              if (suppressNextClickRef.current) return;
                              setSelection({
                                type: "clip",
                                columnId: col.id,
                                layerId: layer.id,
                              });
                            }}
                            onDoubleClick={() => triggerColumn(col.id)}
                            title="Drag to move clip to another cell (Alt+drag to copy) • Ctrl+C / Ctrl+V • Double-click to GO"
                            className={`relative overflow-hidden h-[var(--fpb-cell-h)] rounded-md p-2 flex flex-col justify-between cursor-grab active:cursor-grabbing select-none border transition ${
                              isDraggingThisClip ? "opacity-40" : ""
                            } ${
                              isCellSelected
                                ? "bg-[#1c263b] border-cyan-400 shadow shadow-cyan-500/20"
                                : isColActive
                                ? "bg-[#142321] border-emerald-500/50 hover:border-emerald-400"
                                : "bg-[#151a26] border-[#252e42] hover:border-slate-500"
                            }`}
                          >
                            {/* Live Video / Image / Pattern Thumbnail */}
                            <ClipThumbnail clip={clip} />
                            {/* Subtle dark scrim so clip title & badges stay readable over bright frames */}
                            <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/70 via-black/25 to-black/80" />

                            <div className="relative z-10 flex items-start justify-between gap-1">
                              <div className="flex items-center gap-1.5 min-w-0">
                                {renderClipBadge(clip)}
                                <span className="text-[11px] font-semibold text-white drop-shadow truncate">
                                  {clip.name}
                                </span>
                              </div>
                              <button
                                data-clip-action
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setClip(col.id, layer.id, null);
                                }}
                                className="p-0.5 rounded bg-black/40 hover:bg-rose-500/40 text-slate-300 hover:text-rose-200 shrink-0"
                                title="Clear Cell"
                              >
                                <Trash2 className="w-2.5 h-2.5" />
                              </button>
                            </div>

                            <div className="relative z-10 flex items-center justify-between text-[10px] text-slate-200 font-mono">
                              <span className="px-1 rounded bg-black/55 uppercase">
                                {clip.kind}
                              </span>
                              <div className="flex items-center gap-1 px-1 rounded bg-black/55">
                                {clip.volume === 0 && (
                                  <VolumeX className="w-2.5 h-2.5 text-slate-400" />
                                )}
                                <span>{clip.loopMode === "loop" ? "LOOP" : "ONCE"}</span>
                              </div>
                            </div>
                          </div>
                        ) : (
                          <button
                            onClick={() => {
                              setSelection({
                                type: "clip",
                                columnId: col.id,
                                layerId: layer.id,
                              });
                              setPickerCell(
                                pickerCell?.columnId === col.id &&
                                  pickerCell?.layerId === layer.id
                                  ? null
                                  : { columnId: col.id, layerId: layer.id }
                              );
                            }}
                            className={`w-full h-[var(--fpb-cell-h)] rounded-md border border-dashed flex flex-col items-center justify-center gap-1 transition ${
                              isCellSelected
                                ? "border-cyan-400 bg-[#141d2d] text-cyan-300"
                                : "border-[#242c3e] hover:border-cyan-500/50 hover:bg-[#141a27] text-slate-500 hover:text-cyan-300"
                            }`}
                          >
                            <Plus className="w-4 h-4" />
                            <span className="text-[10px]">
                              {copiedClip && isCellSelected ? "Ctrl+V or Add" : "Add Media"}
                            </span>
                          </button>
                        )}

                        {/* Quick Media Source Picker Popover */}
                        {pickerCell?.columnId === col.id &&
                          pickerCell?.layerId === layer.id && (
                            <div className="absolute left-2 top-20 z-40 w-52 bg-[#161c2a] border border-[#303c56] rounded-md shadow-2xl p-1.5 text-xs">
                              <button
                                onClick={() => handleLoadLocalFile(col.id, layer.id)}
                                className="w-full px-2 py-1.5 rounded hover:bg-cyan-500/20 text-left text-cyan-200 font-medium flex items-center gap-2"
                              >
                                <Film className="w-3.5 h-3.5" />
                                Local Video / Image...
                              </button>
                              <button
                                onClick={() => {
                                  assignCameraClip(col.id, layer.id);
                                  setPickerCell(null);
                                }}
                                className="w-full px-2 py-1.5 rounded hover:bg-[#222b40] text-left text-slate-200 flex items-center gap-2"
                              >
                                <Camera className="w-3.5 h-3.5 text-rose-400" />
                                Live Camera / Capture
                              </button>
                              <div className="my-1 border-t border-[#263046]" />
                              <div className="px-2 py-0.5 text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                                Generators & Patterns
                              </div>
                              {PATTERN_PRESETS.map((p) => (
                                <button
                                  key={p.pattern}
                                  onClick={() => {
                                    assignPatternClip(col.id, layer.id, p.pattern, p.label);
                                    setPickerCell(null);
                                  }}
                                  className="w-full px-2 py-1 rounded hover:bg-[#222b40] text-left text-slate-300 flex items-center gap-2"
                                >
                                  <Sparkles className="w-3 h-3 text-emerald-400" />
                                  {p.label}
                                </button>
                              ))}
                              <button
                                onClick={() => {
                                  assignSolidClip(col.id, layer.id, "#000000");
                                  setPickerCell(null);
                                }}
                                className="w-full px-2 py-1 rounded hover:bg-[#222b40] text-left text-slate-300 flex items-center gap-2"
                              >
                                <Square className="w-3 h-3 text-slate-400" />
                                Solid Black
                              </button>
                            </div>
                          )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Right-Click Context Menu: Clip Copy/Paste, Column / Layer Color & Actions */}
      {contextMenu && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          style={{ left: contextMenu.x, top: contextMenu.y }}
          className="fixed z-50 w-56 bg-[#141a28] border border-[#2d3852] rounded-lg shadow-2xl p-2.5 text-xs select-none"
        >
          {contextMenu.kind === "column" ? (() => {
            const col = columns.find((c) => c.id === contextMenu.columnId);
            if (!col) return null;
            const ctxLayerId = contextMenu.layerId;
            const ctxClip = ctxLayerId ? col.clips[ctxLayerId] : null;
            return (
              <div className="space-y-2">
                {ctxLayerId && (
                  <div className="pb-1.5 border-b border-[#232c42] flex flex-col gap-0.5">
                    <div className="text-[9px] font-bold uppercase tracking-wider text-slate-500 px-1 mb-0.5">
                      Clip Content
                    </div>
                    {ctxClip && (
                      <button
                        onClick={() => {
                          copyClip(col.id, ctxLayerId);
                          setContextMenu(null);
                        }}
                        className="w-full px-2 py-1.5 rounded hover:bg-[#222c42] text-left text-slate-200 flex items-center justify-between"
                      >
                        <span className="flex items-center gap-2">
                          <Copy className="w-3 h-3 text-cyan-400" />
                          Copy Clip
                        </span>
                        <span className="text-[9px] font-mono text-slate-500">Ctrl+C</span>
                      </button>
                    )}
                    <button
                      disabled={!copiedClip}
                      onClick={() => {
                        pasteClip(col.id, ctxLayerId);
                        setContextMenu(null);
                      }}
                      className={`w-full px-2 py-1.5 rounded text-left flex items-center justify-between ${
                        copiedClip
                          ? "hover:bg-cyan-500/20 text-cyan-200"
                          : "text-slate-600 cursor-not-allowed"
                      }`}
                    >
                      <span className="flex items-center gap-2 truncate">
                        <ClipboardPaste className="w-3 h-3 shrink-0" />
                        <span className="truncate">
                          {copiedClip ? `Paste "${copiedClip.name}"` : "Paste Clip"}
                        </span>
                      </span>
                      <span className="text-[9px] font-mono text-slate-500 shrink-0">Ctrl+V</span>
                    </button>
                    {ctxClip && (
                      <button
                        onClick={() => {
                          setClip(col.id, ctxLayerId, null);
                          setContextMenu(null);
                        }}
                        className="w-full px-2 py-1.5 rounded hover:bg-rose-500/20 text-left text-rose-300 flex items-center gap-2"
                      >
                        <Trash2 className="w-3 h-3" />
                        Clear Clip
                      </button>
                    )}
                  </div>
                )}

                <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  <Palette className="w-3 h-3 text-cyan-400" />
                  <span className="truncate">
                    {col.number} • {col.name}
                  </span>
                </div>
                <div className="grid grid-cols-7 gap-1.5">
                  {COLOR_SWATCHES.map((swatch) => (
                    <button
                      key={swatch}
                      onClick={() => {
                        updateColumn(col.id, { color: swatch });
                        setContextMenu(null);
                      }}
                      style={{ backgroundColor: swatch }}
                      className={`w-6 h-6 rounded-full border-2 transition hover:scale-110 ${
                        col.color === swatch ? "border-white scale-110" : "border-black/40"
                      }`}
                      title={`Set color ${swatch}`}
                    />
                  ))}
                </div>
                <div className="pt-1.5 border-t border-[#232c42] flex flex-col gap-0.5">
                  <button
                    onClick={() => {
                      triggerColumn(col.id);
                      setContextMenu(null);
                    }}
                    className="w-full px-2 py-1.5 rounded hover:bg-emerald-500/20 text-left text-emerald-300 flex items-center gap-2"
                  >
                    <Play className="w-3 h-3" />
                    Trigger Column Live
                  </button>
                  <button
                    onClick={() => {
                      updateColumn(col.id, { autoFollow: !col.autoFollow });
                      setContextMenu(null);
                    }}
                    className={`w-full px-2 py-1.5 rounded text-left flex items-center justify-between ${
                      col.autoFollow
                        ? "bg-amber-500/15 hover:bg-amber-500/25 text-amber-300"
                        : "hover:bg-[#222c42] text-slate-200"
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <FastForward className="w-3 h-3" />
                      Auto-Advance Next
                    </span>
                    <span className="text-[9px] font-mono font-bold">
                      {col.autoFollow ? "ON" : "OFF"}
                    </span>
                  </button>
                  <button
                    onClick={() => {
                      duplicateColumn(col.id);
                      setContextMenu(null);
                    }}
                    className="w-full px-2 py-1.5 rounded hover:bg-[#222c42] text-left text-slate-200 flex items-center gap-2"
                  >
                    <Copy className="w-3 h-3" />
                    Duplicate Column
                  </button>
                  {columns.length > 1 && (
                    <button
                      onClick={() => {
                        removeColumn(col.id);
                        setContextMenu(null);
                      }}
                      className="w-full px-2 py-1.5 rounded hover:bg-rose-500/20 text-left text-rose-300 flex items-center gap-2"
                    >
                      <Trash2 className="w-3 h-3" />
                      Delete Column
                    </button>
                  )}
                </div>
              </div>
            );
          })() : (() => {
            const layer = layers.find((l) => l.id === contextMenu.layerId);
            if (!layer) return null;
            return (
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  <Palette className="w-3 h-3 text-cyan-400" />
                  <span className="truncate">{layer.name}</span>
                </div>
                <div className="grid grid-cols-7 gap-1.5">
                  {COLOR_SWATCHES.map((swatch) => (
                    <button
                      key={swatch}
                      onClick={() => {
                        updateLayer(layer.id, { color: swatch });
                        setContextMenu(null);
                      }}
                      style={{ backgroundColor: swatch }}
                      className={`w-6 h-6 rounded-full border-2 transition hover:scale-110 ${
                        layer.color === swatch ? "border-white scale-110" : "border-black/40"
                      }`}
                      title={`Set layer color ${swatch}`}
                    />
                  ))}
                </div>
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
};
