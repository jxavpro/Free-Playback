import React from "react";
import { Sliders, Film, Layers, Tv2, RotateCcw, Crosshair, Copy, ClipboardPaste } from "lucide-react";
import { useShowStore } from "../store/useShowStore";
import { openMediaFileDialog } from "../lib/tauriBridge";
import type { BlendMode, LoopMode, TransitionType } from "../types/show";

export const InspectorPanel: React.FC = () => {
  const selection = useShowStore((s) => s.selection);
  const canvasWidth = useShowStore((s) => s.canvasWidth);
  const canvasHeight = useShowStore((s) => s.canvasHeight);
  const columns = useShowStore((s) => s.columns);
  const layers = useShowStore((s) => s.layers);
  const outputs = useShowStore((s) => s.outputs);
  const showCornerPinHandles = useShowStore((s) => s.showCornerPinHandles);
  const copiedTransform = useShowStore((s) => s.copiedTransform);

  const updateClip = useShowStore((s) => s.updateClip);
  const copyClipTransform = useShowStore((s) => s.copyClipTransform);
  const pasteClipTransform = useShowStore((s) => s.pasteClipTransform);
  const applyTransformToLayer = useShowStore((s) => s.applyTransformToLayer);
  const assignMediaClip = useShowStore((s) => s.assignMediaClip);
  const updateColumn = useShowStore((s) => s.updateColumn);
  const updateLayer = useShowStore((s) => s.updateLayer);
  const resetLayerCornerPin = useShowStore((s) => s.resetLayerCornerPin);
  const updateOutput = useShowStore((s) => s.updateOutput);
  const resetOutputCornerPin = useShowStore((s) => s.resetOutputCornerPin);
  const toggleCornerPinHandles = useShowStore((s) => s.toggleCornerPinHandles);

  const selectedCol = selection?.columnId
    ? columns.find((c) => c.id === selection.columnId)
    : undefined;
  const selectedLayer = selection?.layerId
    ? layers.find((l) => l.id === selection.layerId)
    : undefined;
  const selectedClip =
    selection?.type === "clip" && selectedCol && selectedLayer
      ? selectedCol.clips[selectedLayer.id]
      : undefined;
  const selectedOutput =
    selection?.type === "output" && selection.outputId
      ? outputs.find((o) => o.id === selection.outputId)
      : undefined;

  return (
    <aside className="w-full min-w-0 shrink-0 bg-[#11151e] border-l border-[#232a3b] flex flex-col overflow-hidden select-none">
      <div className="h-9 px-3 bg-[#141925] border-b border-[#232a3b] flex items-center gap-2 text-xs font-bold text-slate-200 shrink-0">
        <Sliders className="w-3.5 h-3.5 text-cyan-400" />
        <span>Inspector</span>
      </div>

      <div className="flex-1 overflow-auto p-3 space-y-4 text-xs">
        {/* CLIP INSPECTOR */}
        {selection?.type === "clip" && selectedClip && selectedCol && selectedLayer && (
          <>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-cyan-400 flex items-center gap-1">
                  <Film className="w-3 h-3" /> Clip Properties
                </span>
                <button
                  onClick={async () => {
                    const media = await openMediaFileDialog();
                    if (media) assignMediaClip(selectedCol.id, selectedLayer.id, media);
                  }}
                  className="text-[10px] px-2 py-0.5 rounded bg-[#1d2538] hover:bg-cyan-500/20 text-cyan-300"
                >
                  Replace Media
                </button>
              </div>

              <input
                type="text"
                value={selectedClip.name}
                onChange={(e) =>
                  updateClip(selectedCol.id, selectedLayer.id, { name: e.target.value })
                }
                className="w-full bg-[#0b0e14] border border-[#263046] rounded px-2 py-1.5 text-xs text-slate-100 outline-none focus:border-cyan-400"
              />

              {selectedClip.kind === "solid" && (
                <label className="flex items-center justify-between pt-1">
                  <span className="text-[10px] text-slate-400">Solid Color</span>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={selectedClip.solidColor || "#000000"}
                      onChange={(e) =>
                        updateClip(selectedCol.id, selectedLayer.id, {
                          solidColor: e.target.value,
                        })
                      }
                      className="w-7 h-6 rounded bg-transparent border border-[#263046] cursor-pointer"
                    />
                    <span className="font-mono text-[10px] text-slate-300 uppercase">
                      {selectedClip.solidColor || "#000000"}
                    </span>
                  </div>
                </label>
              )}
            </div>

            {/* Playback & Trim */}
            <div className="space-y-2.5 pt-2 border-t border-[#1f2636]">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Playback & Trim
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-[10px] text-slate-400">In Point (s)</span>
                  <input
                    type="number"
                    min={0}
                    step={0.1}
                    value={selectedClip.inPoint}
                    onChange={(e) =>
                      updateClip(selectedCol.id, selectedLayer.id, {
                        inPoint: Math.max(0, parseFloat(e.target.value) || 0),
                      })
                    }
                    className="w-full bg-[#0b0e14] border border-[#263046] rounded px-2 py-1 font-mono text-xs text-slate-200"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] text-slate-400">Out Point (0=End)</span>
                  <input
                    type="number"
                    min={0}
                    step={0.1}
                    value={selectedClip.outPoint}
                    onChange={(e) =>
                      updateClip(selectedCol.id, selectedLayer.id, {
                        outPoint: Math.max(0, parseFloat(e.target.value) || 0),
                      })
                    }
                    className="w-full bg-[#0b0e14] border border-[#263046] rounded px-2 py-1 font-mono text-xs text-slate-200"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <div className="flex justify-between text-[10px] text-slate-400">
                  <span>Loop Mode</span>
                </div>
                <select
                  value={selectedClip.loopMode}
                  onChange={(e) =>
                    updateClip(selectedCol.id, selectedLayer.id, {
                      loopMode: e.target.value as LoopMode,
                    })
                  }
                  className="w-full bg-[#0b0e14] border border-[#263046] rounded px-2 py-1 text-xs text-slate-200"
                >
                  <option value="loop">Loop Continuously</option>
                  <option value="playOncePause">Play Once & Pause Last Frame</option>
                  <option value="playOnceClear">Play Once & Clear</option>
                  <option value="autoFollow">Auto-Follow Next Cue</option>
                </select>
              </label>

              <label className="block space-y-1">
                <div className="flex justify-between text-[10px] text-slate-400">
                  <span>Speed</span>
                  <span className="font-mono text-slate-200">
                    {selectedClip.playbackRate.toFixed(2)}x
                  </span>
                </div>
                <input
                  type="range"
                  min={0.25}
                  max={2}
                  step={0.05}
                  value={selectedClip.playbackRate}
                  onChange={(e) =>
                    updateClip(selectedCol.id, selectedLayer.id, {
                      playbackRate: parseFloat(e.target.value),
                    })
                  }
                  className="pro-fader w-full"
                />
              </label>

              <label className="block space-y-1">
                <div className="flex justify-between text-[10px] text-slate-400">
                  <span>Audio Volume</span>
                  <span className="font-mono text-slate-200">
                    {Math.round(selectedClip.volume * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={selectedClip.volume}
                  onChange={(e) =>
                    updateClip(selectedCol.id, selectedLayer.id, {
                      volume: parseFloat(e.target.value),
                    })
                  }
                  className="pro-fader w-full"
                />
              </label>
            </div>

            {/* Geometry Transform */}
            <div className="space-y-2 pt-2 border-t border-[#1f2636]">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Transform
                </span>
                <button
                  onClick={() =>
                    updateClip(selectedCol.id, selectedLayer.id, {
                      scaleMode: "fit",
                      scaleX: 1,
                      scaleY: 1,
                      offsetX: 0,
                      offsetY: 0,
                      rotation: 0,
                      crop: { left: 0, right: 0, top: 0, bottom: 0 },
                    })
                  }
                  className="text-[10px] text-slate-400 hover:text-cyan-300 flex items-center gap-0.5"
                >
                  <RotateCcw className="w-2.5 h-2.5" /> Reset
                </button>
              </div>

              {/* Copy / Paste / Apply Transform to Whole Layer */}
              <div className="grid grid-cols-3 gap-1">
                <button
                  onClick={() => copyClipTransform(selectedCol.id, selectedLayer.id)}
                  className="py-1 px-1.5 rounded text-[10px] font-medium bg-[#161c29] hover:bg-[#222b40] border border-[#263046] text-slate-300 flex items-center justify-center gap-1 transition"
                  title="Copy this clip's Scale, Pos X/Y, Rotation & Crop"
                >
                  <Copy className="w-2.5 h-2.5" /> Copy
                </button>
                <button
                  disabled={!copiedTransform}
                  onClick={() => pasteClipTransform(selectedCol.id, selectedLayer.id)}
                  className="py-1 px-1.5 rounded text-[10px] font-medium bg-[#161c29] hover:bg-cyan-500/20 border border-[#263046] hover:border-cyan-400/50 text-slate-200 disabled:opacity-40 flex items-center justify-center gap-1 transition"
                  title="Paste copied Transform & Crop onto this clip"
                >
                  <ClipboardPaste className="w-2.5 h-2.5" /> Paste
                </button>
                <button
                  onClick={() => applyTransformToLayer(selectedCol.id, selectedLayer.id)}
                  className="py-1 px-1.5 rounded text-[10px] font-medium bg-purple-500/15 hover:bg-purple-500/25 border border-purple-500/40 text-purple-200 flex items-center justify-center gap-1 transition"
                  title={`Apply this Transform & Crop to ALL clips on ${selectedLayer.name}`}
                >
                  Apply Layer
                </button>
              </div>

              {/* Scale Mode (Keep Aspect / Fill / Stretch) */}
              <div className="space-y-1">
                <div className="text-[10px] text-slate-400">Aspect / Fit Mode</div>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: "fit", label: "Keep Scale" },
                      { id: "fill", label: "Fill Crop" },
                      { id: "stretch", label: "Stretch" },
                    ] as const
                  ).map((m) => {
                    const active = (selectedClip.scaleMode ?? "fit") === m.id;
                    return (
                      <button
                        key={m.id}
                        onClick={() =>
                          updateClip(selectedCol.id, selectedLayer.id, { scaleMode: m.id })
                        }
                        className={`py-1 px-1.5 rounded text-[10px] font-semibold border transition ${
                          active
                            ? "bg-cyan-500/20 border-cyan-400 text-cyan-200"
                            : "bg-[#161c29] border-[#263046] text-slate-400 hover:text-slate-200"
                        }`}
                      >
                        {m.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Size W × H (px) + Uniform Scale Slider */}
              <div className="space-y-1.5">
                <div className="grid grid-cols-2 gap-2">
                  <label className="block space-y-0.5">
                    <div className="flex justify-between text-[10px] text-slate-400">
                      <span>Width</span>
                      <span className="font-mono text-slate-500">px</span>
                    </div>
                    <input
                      type="number"
                      min={16}
                      max={canvasWidth * 3}
                      step={1}
                      value={Math.round(selectedClip.scaleX * canvasWidth)}
                      onChange={(e) => {
                        const px = parseFloat(e.target.value);
                        if (!Number.isFinite(px)) return;
                        const sx = Math.max(0.02, Math.min(3, px / Math.max(1, canvasWidth)));
                        updateClip(selectedCol.id, selectedLayer.id, { scaleX: sx });
                      }}
                      className="w-full bg-[#0b0e14] border border-[#28324a] rounded px-2 py-0.5 text-[11px] font-mono text-slate-100 outline-none focus:border-cyan-400"
                    />
                  </label>
                  <label className="block space-y-0.5">
                    <div className="flex justify-between text-[10px] text-slate-400">
                      <span>Height</span>
                      <span className="font-mono text-slate-500">px</span>
                    </div>
                    <input
                      type="number"
                      min={16}
                      max={canvasHeight * 3}
                      step={1}
                      value={Math.round(selectedClip.scaleY * canvasHeight)}
                      onChange={(e) => {
                        const px = parseFloat(e.target.value);
                        if (!Number.isFinite(px)) return;
                        const sy = Math.max(0.02, Math.min(3, px / Math.max(1, canvasHeight)));
                        updateClip(selectedCol.id, selectedLayer.id, { scaleY: sy });
                      }}
                      className="w-full bg-[#0b0e14] border border-[#28324a] rounded px-2 py-0.5 text-[11px] font-mono text-slate-100 outline-none focus:border-cyan-400"
                    />
                  </label>
                </div>
                <input
                  type="range"
                  min={0.05}
                  max={2.5}
                  step={0.005}
                  value={selectedClip.scaleX}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    updateClip(selectedCol.id, selectedLayer.id, { scaleX: v, scaleY: v });
                  }}
                  className="pro-fader w-full"
                  title={`Uniform Scale (${Math.round(selectedClip.scaleX * canvasWidth)}×${Math.round(selectedClip.scaleY * canvasHeight)}px)`}
                />
              </div>

              {/* Position X & Y (px) */}
              <div className="grid grid-cols-2 gap-2">
                <label className="block space-y-1">
                  <div className="flex items-center justify-between text-[10px] text-slate-400">
                    <span>Pos X</span>
                    <div className="flex items-center gap-0.5">
                      <input
                        type="number"
                        step={1}
                        value={Math.round(selectedClip.offsetX * canvasWidth)}
                        onChange={(e) => {
                          const px = parseFloat(e.target.value);
                          if (!Number.isFinite(px)) return;
                          updateClip(selectedCol.id, selectedLayer.id, {
                            offsetX: Math.max(-1, Math.min(1, px / Math.max(1, canvasWidth))),
                          });
                        }}
                        className="w-14 bg-[#0b0e14] border border-[#28324a] rounded px-1 py-0 text-[10px] font-mono text-right text-slate-100 outline-none focus:border-cyan-400"
                      />
                      <span className="font-mono text-[9px] text-slate-500">px</span>
                    </div>
                  </div>
                  <input
                    type="range"
                    min={-1}
                    max={1}
                    step={0.002}
                    value={selectedClip.offsetX}
                    onChange={(e) =>
                      updateClip(selectedCol.id, selectedLayer.id, {
                        offsetX: parseFloat(e.target.value),
                      })
                    }
                    className="pro-fader w-full"
                  />
                </label>

                <label className="block space-y-1">
                  <div className="flex items-center justify-between text-[10px] text-slate-400">
                    <span>Pos Y</span>
                    <div className="flex items-center gap-0.5">
                      <input
                        type="number"
                        step={1}
                        value={Math.round(selectedClip.offsetY * canvasHeight)}
                        onChange={(e) => {
                          const px = parseFloat(e.target.value);
                          if (!Number.isFinite(px)) return;
                          updateClip(selectedCol.id, selectedLayer.id, {
                            offsetY: Math.max(-1, Math.min(1, px / Math.max(1, canvasHeight))),
                          });
                        }}
                        className="w-14 bg-[#0b0e14] border border-[#28324a] rounded px-1 py-0 text-[10px] font-mono text-right text-slate-100 outline-none focus:border-cyan-400"
                      />
                      <span className="font-mono text-[9px] text-slate-500">px</span>
                    </div>
                  </div>
                  <input
                    type="range"
                    min={-1}
                    max={1}
                    step={0.002}
                    value={selectedClip.offsetY}
                    onChange={(e) =>
                      updateClip(selectedCol.id, selectedLayer.id, {
                        offsetY: parseFloat(e.target.value),
                      })
                    }
                    className="pro-fader w-full"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <div className="flex justify-between text-[10px] text-slate-400">
                  <span>Rotation</span>
                  <span className="font-mono text-slate-200">{selectedClip.rotation}°</span>
                </div>
                <input
                  type="range"
                  min={-180}
                  max={180}
                  step={1}
                  value={selectedClip.rotation}
                  onChange={(e) =>
                    updateClip(selectedCol.id, selectedLayer.id, {
                      rotation: parseFloat(e.target.value),
                    })
                  }
                  className="pro-fader w-full"
                />
              </label>

              {/* Crop (Left, Right, Top, Bottom in px) */}
              <div className="space-y-1.5 pt-1.5 border-t border-[#1b2232]">
                <div className="text-[10px] font-semibold text-slate-400">Crop (px)</div>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      ["Left", "left", canvasWidth],
                      ["Right", "right", canvasWidth],
                      ["Top", "top", canvasHeight],
                      ["Bottom", "bottom", canvasHeight],
                    ] as const
                  ).map(([label, key, axisPx]) => {
                    const curCrop = selectedClip.crop ?? {
                      left: 0,
                      right: 0,
                      top: 0,
                      bottom: 0,
                    };
                    const val = curCrop[key] ?? 0;
                    const pxVal = Math.round(val * axisPx);
                    return (
                      <label key={key} className="block space-y-0.5">
                        <div className="flex items-center justify-between text-[10px] text-slate-400">
                          <span>{label}</span>
                          <div className="flex items-center gap-0.5">
                            <input
                              type="number"
                              min={0}
                              max={Math.round(axisPx * 0.48)}
                              step={1}
                              value={pxVal}
                              onChange={(e) => {
                                const px = parseFloat(e.target.value);
                                if (!Number.isFinite(px)) return;
                                const norm = Math.max(0, Math.min(0.48, px / Math.max(1, axisPx)));
                                updateClip(selectedCol.id, selectedLayer.id, {
                                  crop: { ...curCrop, [key]: norm },
                                });
                              }}
                              className="w-12 bg-[#0b0e14] border border-[#28324a] rounded px-1 py-0 text-[10px] font-mono text-right text-slate-100 outline-none focus:border-cyan-400"
                            />
                            <span className="font-mono text-[9px] text-slate-500">px</span>
                          </div>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={0.48}
                          step={0.002}
                          value={val}
                          onChange={(e) =>
                            updateClip(selectedCol.id, selectedLayer.id, {
                              crop: {
                                ...curCrop,
                                [key]: parseFloat(e.target.value),
                              },
                            })
                          }
                          className="pro-fader w-full"
                        />
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Video Proc Amp (GPU Shader) */}
            <div className="space-y-2 pt-2 border-t border-[#1f2636]">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Video Proc Amp
                </span>
                <button
                  onClick={() =>
                    updateClip(selectedCol.id, selectedLayer.id, {
                      colorGrade: {
                        brightness: 0,
                        contrast: 1,
                        saturation: 1,
                        hue: 0,
                        gamma: 1,
                        gain: 1,
                        lift: 0,
                        redGain: 1,
                        greenGain: 1,
                        blueGain: 1,
                      },
                    })
                  }
                  className="text-[9px] text-cyan-400 hover:text-cyan-300"
                  title="Reset all Video Proc Amp parameters to neutral"
                >
                  Reset
                </button>
              </div>

              {(
                [
                  ["Brightness", "brightness", -0.5, 0.5, 0.01, 0, (v: number) => v.toFixed(2)],
                  ["Contrast", "contrast", 0.2, 2.0, 0.02, 1, (v: number) => v.toFixed(2)],
                  ["Saturation", "saturation", 0, 2.0, 0.02, 1, (v: number) => v.toFixed(2)],
                  ["Hue", "hue", -180, 180, 1, 0, (v: number) => `${Math.round(v)}°`],
                  ["Gamma", "gamma", 0.2, 3.0, 0.02, 1, (v: number) => v.toFixed(2)],
                  ["Gain (White)", "gain", 0, 2.0, 0.02, 1, (v: number) => v.toFixed(2)],
                  ["Lift (Black)", "lift", -0.5, 0.5, 0.01, 0, (v: number) => v.toFixed(2)],
                ] as const
              ).map(([label, key, min, max, step, def, fmt]) => {
                const val = selectedClip.colorGrade[key] ?? def;
                return (
                  <label key={key} className="block space-y-0.5">
                    <div className="flex justify-between text-[10px] text-slate-400">
                      <span>{label}</span>
                      <span className="font-mono text-slate-200">{fmt(val)}</span>
                    </div>
                    <input
                      type="range"
                      min={min}
                      max={max}
                      step={step}
                      value={val}
                      onChange={(e) =>
                        updateClip(selectedCol.id, selectedLayer.id, {
                          colorGrade: {
                            ...selectedClip.colorGrade,
                            [key]: parseFloat(e.target.value),
                          },
                        })
                      }
                      className="pro-fader w-full"
                    />
                  </label>
                );
              })}

              {/* RGB Balance Gains */}
              <div className="grid grid-cols-3 gap-1.5 pt-1 border-t border-[#1b2232]">
                {(
                  [
                    ["R", "redGain", "text-rose-400"],
                    ["G", "greenGain", "text-emerald-400"],
                    ["B", "blueGain", "text-sky-400"],
                  ] as const
                ).map(([label, key, cls]) => {
                  const val = selectedClip.colorGrade[key] ?? 1;
                  return (
                    <label key={key} className="block space-y-0.5">
                      <div className="flex justify-between text-[9px]">
                        <span className={`font-bold ${cls}`}>{label}</span>
                        <span className="font-mono text-slate-300">{val.toFixed(2)}</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={2}
                        step={0.02}
                        value={val}
                        onChange={(e) =>
                          updateClip(selectedCol.id, selectedLayer.id, {
                            colorGrade: {
                              ...selectedClip.colorGrade,
                              [key]: parseFloat(e.target.value),
                            },
                          })
                        }
                        className="pro-fader w-full"
                      />
                    </label>
                  );
                })}
              </div>
            </div>
          </>
        )}

        {/* COLUMN INSPECTOR */}
        {selection?.type === "column" && selectedCol && (
          <div className="space-y-3">
            <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">
              Cue Column {selectedCol.number}
            </div>

            <label className="block space-y-1">
              <span className="text-[10px] text-slate-400">Cue Name</span>
              <input
                type="text"
                value={selectedCol.name}
                onChange={(e) => updateColumn(selectedCol.id, { name: e.target.value })}
                className="w-full bg-[#0b0e14] border border-[#263046] rounded px-2 py-1.5 text-xs text-slate-100 outline-none focus:border-cyan-400"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[10px] text-slate-400">Transition Type</span>
              <select
                value={selectedCol.transition}
                onChange={(e) =>
                  updateColumn(selectedCol.id, {
                    transition: e.target.value as TransitionType,
                  })
                }
                className="w-full bg-[#0b0e14] border border-[#263046] rounded px-2 py-1.5 text-xs text-slate-200"
              >
                <option value="cut">Cut (Instant)</option>
                <option value="fade">Crossfade</option>
                <option value="dipBlack">Dip to Black</option>
                <option value="wipeLeft">Wipe Left → Right</option>
                <option value="wipeRight">Wipe Right → Left</option>
              </select>
            </label>

            <label className="block space-y-1">
              <div className="flex justify-between text-[10px] text-slate-400">
                <span>Transition Duration</span>
                <span className="font-mono text-slate-200">
                  {selectedCol.transitionDuration.toFixed(1)}s
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={5}
                step={0.1}
                value={selectedCol.transitionDuration}
                onChange={(e) =>
                  updateColumn(selectedCol.id, {
                    transitionDuration: parseFloat(e.target.value),
                  })
                }
                className="pro-fader w-full"
              />
            </label>

            {/* Auto-Advance to Next / Specific Cue # */}
            <div className="space-y-2 pt-2 border-t border-[#1f2636]">
              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <span className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
                  Auto-Advance When Finished
                </span>
                <input
                  type="checkbox"
                  checked={!!selectedCol.autoFollow}
                  onChange={(e) =>
                    updateColumn(selectedCol.id, { autoFollow: e.target.checked })
                  }
                  className="accent-amber-400 w-3.5 h-3.5 cursor-pointer"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-[10px] text-slate-400">Advance to Cue #</span>
                <select
                  value={selectedCol.autoFollowTargetId ?? ""}
                  onChange={(e) =>
                    updateColumn(selectedCol.id, {
                      autoFollowTargetId: e.target.value || null,
                      autoFollow: e.target.value ? true : selectedCol.autoFollow,
                    })
                  }
                  className="w-full bg-[#0b0e14] border border-[#263046] rounded px-2 py-1.5 text-xs text-slate-200 outline-none focus:border-amber-400"
                >
                  <option value="">Next Column (Sequential)</option>
                  {columns.map((c) => (
                    <option key={c.id} value={c.id}>
                      Cue {c.number} • {c.name}
                      {c.id === selectedCol.id ? " (Loop Self)" : ""}
                    </option>
                  ))}
                </select>
              </label>

              {selectedCol.autoFollow && (
                <label className="block space-y-1">
                  <div className="flex justify-between text-[10px] text-slate-400">
                    <span>Follow Delay</span>
                    <span className="font-mono text-slate-200">
                      {(selectedCol.autoFollowDelay ?? 0).toFixed(1)}s
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={10}
                    step={0.5}
                    value={selectedCol.autoFollowDelay ?? 0}
                    onChange={(e) =>
                      updateColumn(selectedCol.id, {
                        autoFollowDelay: parseFloat(e.target.value),
                      })
                    }
                    className="pro-fader w-full"
                  />
                </label>
              )}
            </div>

            <label className="block space-y-1 pt-2 border-t border-[#1f2636]">
              <span className="text-[10px] text-slate-400">Operator Notes</span>
              <textarea
                rows={3}
                value={selectedCol.notes}
                onChange={(e) => updateColumn(selectedCol.id, { notes: e.target.value })}
                className="w-full bg-[#0b0e14] border border-[#263046] rounded px-2 py-1.5 text-xs text-slate-200 outline-none resize-none"
                placeholder="Stage cues, lighting notes, audio sync..."
              />
            </label>
          </div>
        )}

        {/* LAYER INSPECTOR */}
        {selection?.type === "layer" && selectedLayer && (
          <div className="space-y-3">
            <div className="text-[10px] font-bold uppercase tracking-wider text-purple-400 flex items-center gap-1">
              <Layers className="w-3 h-3" /> Layer Settings
            </div>

            <input
              type="text"
              value={selectedLayer.name}
              onChange={(e) => updateLayer(selectedLayer.id, { name: e.target.value })}
              className="w-full bg-[#0b0e14] border border-[#263046] rounded px-2 py-1.5 text-xs text-slate-100"
            />

            <label className="block space-y-1">
              <span className="text-[10px] text-slate-400">Blend Mode</span>
              <select
                value={selectedLayer.blendMode}
                onChange={(e) =>
                  updateLayer(selectedLayer.id, {
                    blendMode: e.target.value as BlendMode,
                  })
                }
                className="w-full bg-[#0b0e14] border border-[#263046] rounded px-2 py-1.5 text-xs text-slate-200 uppercase"
              >
                <option value="normal">Normal</option>
                <option value="add">Additive (Light)</option>
                <option value="screen">Screen</option>
                <option value="multiply">Multiply</option>
                <option value="overlay">Overlay</option>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-[10px] text-slate-400">
                Target Output Routing (Auto-Map Clips)
              </span>
              <select
                value={selectedLayer.targetOutputId ?? ""}
                onChange={(e) =>
                  updateLayer(selectedLayer.id, {
                    targetOutputId: e.target.value || null,
                  })
                }
                className="w-full bg-[#0b0e14] border border-cyan-500/40 rounded px-2 py-1.5 text-xs text-cyan-200 outline-none"
              >
                <option value="">Full Master Canvas ({canvasWidth}×{canvasHeight})</option>
                {outputs.map((out) => (
                  <option key={out.id} value={out.id}>
                    → {out.name} ({Math.round(out.slice.w * canvasWidth)}×
                    {Math.round(out.slice.h * canvasHeight)}px)
                  </option>
                ))}
              </select>
              <p className="text-[10px] text-slate-500 leading-snug">
                Every clip dropped onto this layer automatically maps inside the selected output&apos;s canvas slice with aspect ratio preserved.
              </p>
            </label>

            <div className="pt-2 border-t border-[#1f2636] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-amber-400">
                  4-Point Corner-Pin Warp
                </span>
                <button
                  onClick={() => resetLayerCornerPin(selectedLayer.id)}
                  className="text-[10px] text-slate-400 hover:text-white flex items-center gap-0.5"
                >
                  <RotateCcw className="w-2.5 h-2.5" /> Reset
                </button>
              </div>
              <button
                onClick={toggleCornerPinHandles}
                className={`w-full py-1.5 rounded text-xs font-semibold flex items-center justify-center gap-1.5 border transition ${
                  showCornerPinHandles
                    ? "bg-amber-500/20 border-amber-400 text-amber-200"
                    : "bg-[#1a2234] border-[#29354d] text-slate-200"
                }`}
              >
                <Crosshair className="w-3.5 h-3.5" />
                {showCornerPinHandles ? "Hide Stage Handles" : "Edit Handles on Stage"}
              </button>
            </div>
          </div>
        )}

        {/* OUTPUT INSPECTOR */}
        {selection?.type === "output" && selectedOutput && (
          <div className="space-y-3">
            <div className="text-[10px] font-bold uppercase tracking-wider text-cyan-400 flex items-center gap-1">
              <Tv2 className="w-3 h-3" /> Output Surface Mapping
            </div>

            <div className="text-xs font-semibold text-slate-100">{selectedOutput.name}</div>

            {/* Key & Fill Signal Mode */}
            <div className="space-y-2 pt-1">
              <label className="block space-y-1">
                <span className="text-[10px] text-slate-400">Output Signal Mode (Key / Fill)</span>
                <select
                  value={selectedOutput.outputMode}
                  onChange={(e) =>
                    updateOutput(selectedOutput.id, {
                      outputMode: e.target.value as "standard" | "fill" | "key" | "keyInverted",
                    })
                  }
                  className="w-full bg-[#0b0e14] border border-[#263046] rounded px-2 py-1.5 text-xs text-slate-200"
                >
                  <option value="standard">Standard (Full Composite)</option>
                  <option value="fill">FILL Output (RGB Video)</option>
                  <option value="key">KEY Output (Alpha Matte)</option>
                  <option value="keyInverted">KEY Output (Inverted Alpha)</option>
                </select>
              </label>

              {(selectedOutput.outputMode === "key" ||
                selectedOutput.outputMode === "keyInverted") && (
                <label className="block space-y-0.5">
                  <div className="flex justify-between text-[10px] text-slate-400">
                    <span>Luma Key Threshold (0 = Alpha)</span>
                    <span className="font-mono text-slate-200">
                      {Math.round(selectedOutput.lumaKeyThreshold * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={0.6}
                    step={0.01}
                    value={selectedOutput.lumaKeyThreshold}
                    onChange={(e) =>
                      updateOutput(selectedOutput.id, {
                        lumaKeyThreshold: parseFloat(e.target.value),
                      })
                    }
                    className="pro-fader w-full"
                  />
                </label>
              )}
            </div>

            <button
              onClick={toggleCornerPinHandles}
              className={`w-full py-1.5 rounded text-xs font-semibold flex items-center justify-center gap-1.5 border transition ${
                showCornerPinHandles
                  ? "bg-amber-500/20 border-amber-400 text-amber-200"
                  : "bg-[#1a2234] border-[#29354d] text-slate-200"
              }`}
            >
              <Crosshair className="w-3.5 h-3.5" />
              {showCornerPinHandles ? "Hide Warp Handles" : "Drag Corners on Stage"}
            </button>

            <button
              onClick={() => resetOutputCornerPin(selectedOutput.id)}
              className="w-full py-1.5 rounded text-xs bg-[#181f2e] hover:bg-[#232d42] text-slate-300 flex items-center justify-center gap-1"
            >
              <RotateCcw className="w-3 h-3" />
              Reset Corner-Pin Homography
            </button>

            {/* Canvas Slice UV Region */}
            <div className="pt-2 border-t border-[#1f2636] space-y-2">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Canvas Slice Region
              </div>
              {(["x", "y", "w", "h"] as const).map((axis) => (
                <label key={axis} className="block space-y-0.5">
                  <div className="flex justify-between text-[10px] text-slate-400">
                    <span className="uppercase">Slice {axis}</span>
                    <span className="font-mono text-slate-200">
                      {Math.round(selectedOutput.slice[axis] * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={axis === "w" || axis === "h" ? 0.1 : 0}
                    max={1}
                    step={0.01}
                    value={selectedOutput.slice[axis]}
                    onChange={(e) =>
                      updateOutput(selectedOutput.id, {
                        slice: {
                          ...selectedOutput.slice,
                          [axis]: parseFloat(e.target.value),
                        },
                      })
                    }
                    className="pro-fader w-full"
                  />
                </label>
              ))}
            </div>

            {/* Projector Soft-Edge Blending */}
            <div className="pt-2 border-t border-[#1f2636] space-y-2">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Projector Soft-Edge Blend
              </div>
              {(["left", "right", "top", "bottom"] as const).map((edge) => (
                <label key={edge} className="block space-y-0.5">
                  <div className="flex justify-between text-[10px] text-slate-400">
                    <span className="capitalize">{edge} Feather</span>
                    <span className="font-mono text-slate-200">
                      {Math.round(selectedOutput.edgeBlend[edge] * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={0.5}
                    step={0.01}
                    value={selectedOutput.edgeBlend[edge]}
                    onChange={(e) =>
                      updateOutput(selectedOutput.id, {
                        edgeBlend: {
                          ...selectedOutput.edgeBlend,
                          [edge]: parseFloat(e.target.value),
                        },
                      })
                    }
                    className="pro-fader w-full"
                  />
                </label>
              ))}
              <label className="block space-y-0.5">
                <div className="flex justify-between text-[10px] text-slate-400">
                  <span>Blend Gamma</span>
                  <span className="font-mono text-slate-200">
                    {selectedOutput.edgeBlend.gamma.toFixed(1)}
                  </span>
                </div>
                <input
                  type="range"
                  min={1.0}
                  max={3.0}
                  step={0.1}
                  value={selectedOutput.edgeBlend.gamma}
                  onChange={(e) =>
                    updateOutput(selectedOutput.id, {
                      edgeBlend: {
                        ...selectedOutput.edgeBlend,
                        gamma: parseFloat(e.target.value),
                      },
                    })
                  }
                  className="pro-fader w-full"
                />
              </label>
            </div>

            <label className="flex items-center justify-between pt-2 border-t border-[#1f2636]">
              <span className="text-slate-300">Calibration Test Grid</span>
              <input
                type="checkbox"
                checked={selectedOutput.showTestGrid}
                onChange={(e) =>
                  updateOutput(selectedOutput.id, { showTestGrid: e.target.checked })
                }
                className="accent-cyan-400"
              />
            </label>
          </div>
        )}

        {!selection && (
          <div className="text-slate-500 text-center py-8">
            Select a clip, cue column, layer, or output surface to inspect its properties.
          </div>
        )}
      </div>
    </aside>
  );
};
