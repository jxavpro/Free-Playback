import React, { useState } from "react";
import {
  Monitor,
  Plus,
  RefreshCw,
  Radio,
  Trash2,
  Grid3x3,
  Eye,
  Wifi,
  Crosshair,
  RotateCcw,
  Cpu,
  SlidersHorizontal,
  Send,
  Network,
  Sparkles,
} from "lucide-react";
import { useShowStore } from "../store/useShowStore";
import { CanvasMapper } from "./CanvasMapper";
import type { TestPatternType } from "../types/show";

export const OutputManagerView: React.FC = () => {
  const canvasWidth = useShowStore((s) => s.canvasWidth);
  const canvasHeight = useShowStore((s) => s.canvasHeight);
  const setCanvasResolution = useShowStore((s) => s.setCanvasResolution);
  const sendTestPatternLive = useShowStore((s) => s.sendTestPatternLive);
  const monitors = useShowStore((s) => s.monitors);
  const outputs = useShowStore((s) => s.outputs);
  const selection = useShowStore((s) => s.selection);
  const oscStatus = useShowStore((s) => s.oscStatus);
  const oscPortInput = useShowStore((s) => s.oscPortInput);
  const oscLog = useShowStore((s) => s.oscLog);

  const artNetStatus = useShowStore((s) => s.artNetStatus);
  const artNetUniverseInput = useShowStore((s) => s.artNetUniverseInput);
  const artNetAddressInput = useShowStore((s) => s.artNetAddressInput);
  const videoIo = useShowStore((s) => s.videoIo);
  const mediaEngine = useShowStore((s) => s.mediaEngine);
  const nativeGpuInfo = useShowStore((s) => s.nativeGpuInfo);
  const deckLinkStatus = useShowStore((s) => s.deckLinkStatus);
  const deckLinkConfig = useShowStore((s) => s.deckLinkConfig);
  const deckLinkError = useShowStore((s) => s.deckLinkError);

  const refreshMonitors = useShowStore((s) => s.refreshMonitors);
  const refreshSystemCapabilities = useShowStore((s) => s.refreshSystemCapabilities);
  const addOutput = useShowStore((s) => s.addOutput);
  const createKeyFillPair = useShowStore((s) => s.createKeyFillPair);
  const removeOutput = useShowStore((s) => s.removeOutput);
  const updateOutput = useShowStore((s) => s.updateOutput);
  const resetOutputCornerPin = useShowStore((s) => s.resetOutputCornerPin);
  const applyOutputSlicePreset = useShowStore((s) => s.applyOutputSlicePreset);
  const toggleOutputLive = useShowStore((s) => s.toggleOutputLive);
  const flashIdentifyOutputs = useShowStore((s) => s.flashIdentifyOutputs);
  const setSelection = useShowStore((s) => s.setSelection);
  const toggleCornerPinHandles = useShowStore((s) => s.toggleCornerPinHandles);
  const showCornerPinHandles = useShowStore((s) => s.showCornerPinHandles);
  const setOscPortInput = useShowStore((s) => s.setOscPortInput);
  const toggleOscServer = useShowStore((s) => s.toggleOscServer);

  const setArtNetUniverseInput = useShowStore((s) => s.setArtNetUniverseInput);
  const setArtNetAddressInput = useShowStore((s) => s.setArtNetAddressInput);
  const toggleArtNetServer = useShowStore((s) => s.toggleArtNetServer);
  const sendTestArtNetPacket = useShowStore((s) => s.sendTestArtNetPacket);
  const updateDeckLinkConfig = useShowStore((s) => s.updateDeckLinkConfig);
  const toggleDeckLinkOutput = useShowStore((s) => s.toggleDeckLinkOutput);

  const [artNetTargetIp, setArtNetTargetIp] = useState("127.0.0.1");

  return (
    <div className="flex-1 overflow-auto bg-[#0d1017] p-4 space-y-5">
      {/* Section 0: Master Composition / Custom LED Canvas Resolution */}
      <section className="bg-[#121621] border border-[#222a3c] rounded-lg p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
              <Grid3x3 className="w-4 h-4 text-cyan-400" />
              Master Canvas Resolution (Custom LED Wall / Ultrawide / Portrait)
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Set any custom pixel resolution for your stage composition. The live Stage Monitor and native outputs adapt automatically.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="flex items-center gap-1.5 text-slate-400">
              W:
              <input
                type="number"
                min={256}
                max={8192}
                step={2}
                value={canvasWidth}
                onChange={(e) =>
                  setCanvasResolution(parseInt(e.target.value, 10) || 1920, canvasHeight)
                }
                className="w-20 bg-[#0b0e14] border border-[#28324a] rounded px-2 py-1 font-mono text-slate-100 outline-none focus:border-cyan-400"
              />
            </label>
            <span className="text-slate-500">×</span>
            <label className="flex items-center gap-1.5 text-slate-400">
              H:
              <input
                type="number"
                min={256}
                max={8192}
                step={2}
                value={canvasHeight}
                onChange={(e) =>
                  setCanvasResolution(canvasWidth, parseInt(e.target.value, 10) || 1080)
                }
                className="w-20 bg-[#0b0e14] border border-[#28324a] rounded px-2 py-1 font-mono text-slate-100 outline-none focus:border-cyan-400"
              />
            </label>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
          {(
            [
              ["1920×1080 (HD 16:9)", 1920, 1080],
              ["3840×2160 (4K UHD)", 3840, 2160],
              ["3840×1080 (Dual-Wide LED)", 3840, 1080],
              ["5760×1080 (Triple-Wide LED)", 5760, 1080],
              ["2560×768 (Ultrawide Banner)", 2560, 768],
              ["1080×1920 (Portrait 9:16)", 1080, 1920],
            ] as const
          ).map(([label, w, h]) => (
            <button
              key={label}
              onClick={() => setCanvasResolution(w, h)}
              className={`px-2.5 py-1 rounded font-mono border transition ${
                canvasWidth === w && canvasHeight === h
                  ? "bg-cyan-500/20 border-cyan-400 text-cyan-200 font-bold"
                  : "bg-[#0d111a] border-[#232c40] text-slate-300 hover:border-slate-500"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      {/* Section 0A: Visual Master Canvas Output Mapping */}
      <CanvasMapper />

      {/* Section 0B: Instant Test Pattern Generator (Outputs & I/O) */}
      <section className="bg-[#121621] border border-[#222a3c] rounded-lg p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-2.5">
          <div>
            <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-amber-400" />
              Test Pattern Generator
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Fire a GPU test signal straight to your stage monitor & all active outputs for LED wall lineup, projector convergence, or Key & Fill verification.
            </p>
          </div>
          <button
            onClick={() => {
              const anyGrid = outputs.some((o) => o.showTestGrid);
              outputs.forEach((o) => updateOutput(o.id, { showTestGrid: !anyGrid }));
            }}
            className={`px-2.5 py-1.5 rounded text-xs font-semibold border flex items-center gap-1.5 transition ${
              outputs.some((o) => o.showTestGrid)
                ? "bg-cyan-500/20 border-cyan-400 text-cyan-200"
                : "bg-[#1b2234] border-[#28324a] text-slate-200 hover:bg-[#242e45]"
            }`}
          >
            <Grid3x3 className="w-3.5 h-3.5" />
            {outputs.some((o) => o.showTestGrid) ? "Hide Output Grid Overlay" : "Show Grid Overlay on All"}
          </button>
        </div>

        <div className="flex flex-wrap gap-2 text-xs">
          {(
            [
              ["smpte", "SMPTE Color Bars", "border-amber-500/40 text-amber-200 hover:bg-amber-500/20"],
              ["alignment", "Alignment Grid", "border-cyan-500/40 text-cyan-200 hover:bg-cyan-500/20"],
              ["gradient", "Aurora Stage Wash", "border-purple-500/40 text-purple-200 hover:bg-purple-500/20"],
              ["pulse", "Stinger Pulse (Alpha)", "border-pink-500/40 text-pink-200 hover:bg-pink-500/20"],
              ["lowerThird", "Lower Third (Key+Fill)", "border-indigo-500/40 text-indigo-200 hover:bg-indigo-500/20"],
              ["timecode", "Timecode Burn-In", "border-emerald-500/40 text-emerald-200 hover:bg-emerald-500/20"],
              ["black", "Solid Black / Clear", "border-slate-500/40 text-slate-300 hover:bg-slate-600/20"],
            ] as [TestPatternType | "black", string, string][]
          ).map(([pattern, label, style]) => (
            <button
              key={pattern}
              onClick={() => sendTestPatternLive(pattern, label)}
              className={`px-3 py-1.5 rounded bg-[#0c1018] border font-medium transition ${style}`}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      {/* Section 1: Connected Physical Displays */}
      <section className="bg-[#121621] border border-[#222a3c] rounded-lg p-4">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
              <Monitor className="w-4 h-4 text-cyan-400" />
              Detected Displays (HDMI / DisplayPort / USB-C)
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Assign any secondary monitor below for borderless fullscreen stage playback or dual-display Key + Fill.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={flashIdentifyOutputs}
              className="px-2.5 py-1.5 rounded bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 text-xs font-medium flex items-center gap-1.5 transition"
            >
              <Eye className="w-3.5 h-3.5" />
              Identify Displays
            </button>
            <button
              onClick={() => {
                refreshMonitors();
                refreshSystemCapabilities();
              }}
              className="px-2.5 py-1.5 rounded bg-[#1b2234] hover:bg-[#242e45] text-slate-200 text-xs font-medium flex items-center gap-1.5 transition"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {monitors.map((m) => (
            <div
              key={m.id}
              className={`rounded-md border p-3 flex flex-col justify-between ${
                m.isPrimary
                  ? "bg-[#151c2b] border-slate-600/60"
                  : "bg-[#111927] border-cyan-500/35"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-100 truncate">
                  {m.name}
                </span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase whitespace-nowrap shrink-0 ${
                    m.isPrimary
                      ? "bg-slate-700 text-slate-200"
                      : "bg-cyan-500/20 text-cyan-300"
                  }`}
                >
                  {m.isPrimary ? "Console" : "Stage Ready"}
                </span>
              </div>
              <div className="mt-2 font-mono text-[11px] text-slate-400 flex items-center justify-between">
                <span>
                  {m.width} × {m.height}
                </span>
                <span>
                  Pos ({m.x}, {m.y}) • {m.scaleFactor}x
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Section 2: Active Output Routing, Key & Fill (2 Displays), Canvas Slicing & Edge Blending */}
      <section className="bg-[#121621] border border-[#222a3c] rounded-lg p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
              <Radio className="w-4 h-4 text-emerald-400" />
              Multi-Display Output Surfaces (Key & Fill + Canvas Slicing)
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Route independent Fill (RGB) + Key (Alpha Matte) across 2 displays for ATEM/Carbonite/E2 switchers, or slice a wide canvas.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={createKeyFillPair}
              className="px-3 py-1.5 rounded bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/50 text-indigo-200 text-xs font-semibold flex items-center gap-1.5 transition"
              title="Configure Display 2 as RGB FILL and Display 3 as Alpha KEY Matte"
            >
              <Monitor className="w-3.5 h-3.5" />
              Setup Key + Fill Pair (2 Displays)
            </button>
            <button
              onClick={addOutput}
              className="px-3 py-1.5 rounded bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-300 text-xs font-semibold flex items-center gap-1.5 transition"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Output Surface
            </button>
          </div>
        </div>

        <div className="space-y-3">
          {outputs.map((out) => {
            const isSelected =
              selection?.type === "output" && selection.outputId === out.id;
            return (
              <div
                key={out.id}
                onClick={() => setSelection({ type: "output", outputId: out.id })}
                className={`rounded-md border p-3.5 transition cursor-pointer space-y-2.5 ${
                  out.enabled
                    ? "bg-emerald-500/10 border-emerald-500/50"
                    : isSelected
                    ? "bg-[#171f30] border-cyan-500/50"
                    : "bg-[#0e121b] border-[#232b3e] hover:border-slate-600"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                    <input
                      type="text"
                      value={out.name}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => updateOutput(out.id, { name: e.target.value })}
                      className="bg-[#161c2a] border border-[#2a344b] rounded px-2 py-1 text-xs font-semibold text-slate-100 w-44 outline-none focus:border-cyan-400"
                    />

                    <select
                      value={out.monitorIndex}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) =>
                        updateOutput(out.id, {
                          monitorIndex: parseInt(e.target.value, 10),
                        })
                      }
                      className="bg-[#161c2a] border border-[#2a344b] rounded px-2 py-1 text-xs text-slate-200 outline-none"
                    >
                      {monitors.map((m) => (
                        <option key={m.id} value={m.index}>
                          #{m.index + 1}: {m.name} ({m.width}×{m.height})
                        </option>
                      ))}
                    </select>

                    {/* Signal Mode Selector: Standard / FILL / KEY / KEY Inverted */}
                    <select
                      value={out.outputMode}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) =>
                        updateOutput(out.id, {
                          outputMode: e.target.value as "standard" | "fill" | "key" | "keyInverted",
                        })
                      }
                      className={`rounded px-2 py-1 text-xs font-bold border outline-none ${
                        out.outputMode === "key" || out.outputMode === "keyInverted"
                          ? "bg-slate-200 text-black border-white"
                          : out.outputMode === "fill"
                          ? "bg-indigo-500/25 text-indigo-200 border-indigo-400/60"
                          : "bg-[#161c2a] text-slate-200 border-[#2a344b]"
                      }`}
                      title="Broadcast Output Signal Mode"
                    >
                      <option value="standard">Signal: Standard</option>
                      <option value="fill">Signal: FILL (RGB)</option>
                      <option value="key">Signal: KEY (Alpha Matte)</option>
                      <option value="keyInverted">Signal: KEY (Inverted)</option>
                    </select>
                  </div>

                  <div className="flex items-center gap-2">
                    <label
                      onClick={(e) => e.stopPropagation()}
                      className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={out.fullscreen}
                        onChange={(e) =>
                          updateOutput(out.id, { fullscreen: e.target.checked })
                        }
                        className="accent-cyan-400"
                      />
                      Fullscreen
                    </label>

                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        updateOutput(out.id, { showTestGrid: !out.showTestGrid });
                      }}
                      className={`px-2 py-1 rounded text-[11px] flex items-center gap-1 border transition ${
                        out.showTestGrid
                          ? "bg-cyan-500/20 border-cyan-400 text-cyan-200"
                          : "bg-[#192030] border-[#28324a] text-slate-300"
                      }`}
                    >
                      <Grid3x3 className="w-3 h-3" />
                      Test Grid
                    </button>

                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelection({ type: "output", outputId: out.id });
                        if (!showCornerPinHandles) toggleCornerPinHandles();
                      }}
                      className="px-2 py-1 rounded text-[11px] flex items-center gap-1 bg-amber-500/15 border border-amber-500/40 text-amber-300 hover:bg-amber-500/25"
                    >
                      <Crosshair className="w-3 h-3" />
                      Warp
                    </button>

                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        resetOutputCornerPin(out.id);
                      }}
                      className="p-1.5 rounded bg-[#192030] hover:bg-[#242e45] text-slate-300"
                      title="Reset Output Warp"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>

                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleOutputLive(out.id);
                      }}
                      className={`px-3 py-1 rounded text-xs font-bold transition ${
                        out.enabled
                          ? "bg-rose-600 hover:bg-rose-500 text-white"
                          : "bg-emerald-500 hover:bg-emerald-400 text-[#03140c]"
                      }`}
                    >
                      {out.enabled ? "STOP OUTPUT" : "GO LIVE"}
                    </button>

                    {outputs.length > 1 && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          removeOutput(out.id);
                        }}
                        className="p-1.5 rounded hover:bg-rose-500/20 text-slate-400 hover:text-rose-300"
                        title="Remove Output"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Quick Canvas Slice, Soft-Edge & Custom LED Pixel-Mapping */}
                <div className="pt-2 border-t border-[#1e2638] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-2 text-slate-400 font-mono">
                    <label
                      onClick={(e) => e.stopPropagation()}
                      className="flex items-center gap-1.5 text-cyan-300 font-sans font-semibold cursor-pointer"
                      title="Open borderless pixel-exact window at custom X, Y, W, H on this display (for Novastar/Brompton LED processors)"
                    >
                      <input
                        type="checkbox"
                        checked={!!out.useCustomRect}
                        onChange={(e) =>
                          updateOutput(out.id, { useCustomRect: e.target.checked })
                        }
                        className="accent-cyan-400"
                      />
                      Custom LED Res
                    </label>

                    {out.useCustomRect ? (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="flex items-center gap-1.5"
                      >
                        {(
                          [
                            ["X", "customX"],
                            ["Y", "customY"],
                            ["W", "customWidth"],
                            ["H", "customHeight"],
                          ] as const
                        ).map(([lbl, field]) => (
                          <label key={field} className="flex items-center gap-1 text-[10px]">
                            <span className="text-slate-500">{lbl}</span>
                            <input
                              type="number"
                              value={out[field] ?? 0}
                              onChange={(e) =>
                                updateOutput(out.id, {
                                  [field]: parseInt(e.target.value, 10) || 0,
                                })
                              }
                              className="w-16 bg-[#0b0e14] border border-[#28324a] rounded px-1.5 py-0.5 text-[11px] text-slate-100 outline-none focus:border-cyan-400"
                            />
                          </label>
                        ))}
                      </div>
                    ) : (
                      <>
                        <span>
                          Slice: X {Math.round(out.slice.x * 100)}% • W {Math.round(out.slice.w * 100)}%
                        </span>
                        <span className="text-slate-600">|</span>
                        <span>
                          Edge Blend: L {Math.round(out.edgeBlend.left * 100)}% / R{" "}
                          {Math.round(out.edgeBlend.right * 100)}%
                        </span>
                      </>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        applyOutputSlicePreset(out.id, "full");
                      }}
                      className="px-2 py-0.5 rounded bg-[#182032] hover:bg-[#232f48] text-slate-300"
                    >
                      Full 1:1
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        applyOutputSlicePreset(out.id, "leftHalf");
                      }}
                      className="px-2 py-0.5 rounded bg-[#182032] hover:bg-[#232f48] text-cyan-300"
                    >
                      Left Half + Blend
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        applyOutputSlicePreset(out.id, "rightHalf");
                      }}
                      className="px-2 py-0.5 rounded bg-[#182032] hover:bg-[#232f48] text-cyan-300"
                    >
                      Right Half + Blend
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Section 2B: Blackmagic DeckLink SDI / HDMI Broadcast Card Support */}
      <section className="bg-[#121621] border border-[#222a3c] rounded-lg p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div>
            <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
              <Cpu className="w-4 h-4 text-rose-400" />
              Blackmagic DeckLink / UltraStudio SDI Output (Dual-Link Key & Fill)
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Native Blackmagic Desktop Video detection with 3G/12G-SDI External Key (Dual-Link Fill + Key) and Internal Keying.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span
              className={`px-2 py-1 rounded text-[10px] font-mono font-bold ${
                deckLinkStatus?.runtimeDetected
                  ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                  : "bg-amber-500/15 text-amber-300 border border-amber-500/30"
              }`}
            >
              {deckLinkStatus?.runtimeDetected
                ? "DESKTOP VIDEO DRIVER OK"
                : "DESKTOP VIDEO NOT INSTALLED"}
            </span>
            <button
              onClick={() => toggleDeckLinkOutput()}
              className={`px-3 py-1.5 rounded text-xs font-bold transition ${
                deckLinkStatus?.active
                  ? "bg-rose-600 hover:bg-rose-500 text-white"
                  : "bg-emerald-500 hover:bg-emerald-400 text-[#03140c]"
              }`}
            >
              {deckLinkStatus?.active ? "STOP SDI OUTPUT" : "START SDI OUTPUT"}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
              DeckLink Device
            </span>
            <select
              value={deckLinkConfig.deviceName}
              onChange={(e) => updateDeckLinkConfig({ deviceName: e.target.value })}
              className="w-full bg-[#0b0e14] border border-[#28324a] rounded px-2 py-1.5 text-xs text-slate-100 outline-none"
            >
              {(deckLinkStatus?.devices?.length
                ? deckLinkStatus.devices
                : [
                    {
                      id: "default-0",
                      name: deckLinkConfig.deviceName,
                    },
                  ]
              ).map((d) => (
                <option key={d.id} value={d.name}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
              SDI Video Standard
            </span>
            <select
              value={deckLinkConfig.format}
              onChange={(e) => updateDeckLinkConfig({ format: e.target.value })}
              className="w-full bg-[#0b0e14] border border-[#28324a] rounded px-2 py-1.5 text-xs text-slate-100 outline-none"
            >
              <option value="1080p59.94">1080p 59.94 (Broadcast)</option>
              <option value="1080p60">1080p 60</option>
              <option value="1080p30">1080p 30</option>
              <option value="1080i59.94">1080i 59.94</option>
              <option value="2160p30">2160p 30 (4K UHD)</option>
              <option value="2160p60">2160p 60 (12G-SDI 4K)</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
              SDI Keying Mode
            </span>
            <select
              value={deckLinkConfig.keyMode}
              onChange={(e) =>
                updateDeckLinkConfig({
                  keyMode: e.target.value as "off" | "external" | "internal",
                })
              }
              className="w-full bg-[#0b0e14] border border-[#28324a] rounded px-2 py-1.5 text-xs text-slate-100 outline-none"
            >
              <option value="external">External Key (Dual-Link Fill + Key SDI)</option>
              <option value="internal">Internal Key (Alpha over SDI In)</option>
              <option value="off">Off (Single SDI Fill)</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
              Color Space / Pixel Format
            </span>
            <select
              value={deckLinkConfig.pixelFormat}
              onChange={(e) => updateDeckLinkConfig({ pixelFormat: e.target.value })}
              className="w-full bg-[#0b0e14] border border-[#28324a] rounded px-2 py-1.5 text-xs text-slate-100 outline-none"
            >
              <option value="uyvy422">8-bit YUV 4:2:2 (UYVY)</option>
              <option value="yuv422p10">10-bit YUV 4:2:2 (v210)</option>
              <option value="bgra">8-bit BGRA (Key + Fill Alpha)</option>
            </select>
          </label>
        </div>

        {/* DeckLink Canvas Mapping + Custom DeckLink-Enabled FFmpeg Path */}
        <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
              DeckLink Canvas Mapping (Source Slice)
            </span>
            <select
              value={deckLinkConfig.sourceOutputId ?? ""}
              onChange={(e) => {
                const outId = e.target.value || null;
                const matched = outputs.find((o) => o.id === outId);
                updateDeckLinkConfig({
                  sourceOutputId: outId,
                  slice: matched ? { ...matched.slice } : { x: 0, y: 0, w: 1, h: 1 },
                });
              }}
              className="w-full bg-[#0b0e14] border border-cyan-500/40 rounded px-2 py-1.5 text-xs text-cyan-200 outline-none"
            >
              <option value="">
                Full Master Canvas ({canvasWidth}×{canvasHeight}px)
              </option>
              {outputs.map((out) => (
                <option key={out.id} value={out.id}>
                  Map to {out.name} ({Math.round(out.slice.x * canvasWidth)},
                  {Math.round(out.slice.y * canvasHeight)} •{" "}
                  {Math.round(out.slice.w * canvasWidth)}×
                  {Math.round(out.slice.h * canvasHeight)}px)
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
              Custom DeckLink FFmpeg Path (Optional, --enable-decklink)
            </span>
            <input
              type="text"
              placeholder="e.g. C:\ffmpeg-decklink\ffmpeg.exe (leave blank for PATH)"
              value={deckLinkConfig.customFfmpegPath ?? ""}
              onChange={(e) => updateDeckLinkConfig({ customFfmpegPath: e.target.value })}
              className="w-full bg-[#0b0e14] border border-[#28324a] focus:border-cyan-400 rounded px-2 py-1.5 text-xs font-mono text-slate-200 outline-none"
            />
          </label>
        </div>

        <div className="mt-2.5 flex items-center justify-between text-[11px] font-mono bg-[#0b0e14] border border-[#202738] rounded px-3 py-1.5">
          <span className={deckLinkError ? "text-rose-400" : "text-slate-300"}>
            {deckLinkError || deckLinkStatus?.statusMessage || "Querying DeckLink hardware..."}
          </span>
          <span className="text-slate-500">
            FFmpeg DeckLink:{" "}
            <strong
              className={
                deckLinkStatus?.ffmpegDecklinkCompiled ? "text-emerald-400" : "text-slate-400"
              }
            >
              {deckLinkStatus?.ffmpegDecklinkCompiled ? "ENABLED" : "STANDBY"}
            </strong>
          </span>
        </div>
      </section>

      {/* Section 3: Native Rust Art-Net 4 DMX512 Show Control */}
      <section className="bg-[#121621] border border-[#222a3c] rounded-lg p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div>
            <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-amber-400" />
              Art-Net 4 DMX512 Server (GrandMA3 / ETC Eos / Chamsys)
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Native Rust UDP 6454 listener & transmitter with 8-channel media server fixture personality.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1 text-[11px] text-slate-400">
              Univ:
              <input
                type="number"
                min={0}
                max={32767}
                value={artNetUniverseInput}
                onChange={(e) => setArtNetUniverseInput(parseInt(e.target.value, 10) || 0)}
                className="w-16 bg-[#0d1017] border border-[#28324a] rounded px-2 py-1 text-xs font-mono text-slate-100 outline-none"
              />
            </label>
            <label className="flex items-center gap-1 text-[11px] text-slate-400">
              Addr:
              <input
                type="number"
                min={1}
                max={505}
                value={artNetAddressInput}
                onChange={(e) => setArtNetAddressInput(parseInt(e.target.value, 10) || 1)}
                className="w-16 bg-[#0d1017] border border-[#28324a] rounded px-2 py-1 text-xs font-mono text-slate-100 outline-none"
              />
            </label>
            <button
              onClick={() => toggleArtNetServer()}
              className={`px-3 py-1.5 rounded text-xs font-bold transition ${
                artNetStatus.running
                  ? "bg-rose-600 hover:bg-rose-500 text-white"
                  : "bg-amber-500 hover:bg-amber-400 text-[#181002]"
              }`}
            >
              {artNetStatus.running ? "Stop Art-Net" : "Start Art-Net"}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-[11px]">
          {/* DMX Personality Map & Test Transmit */}
          <div className="bg-[#0b0e14] border border-[#202738] rounded p-3 space-y-2">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              8-Channel Fixture Patch (Start Ch {artNetAddressInput})
            </div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1 font-mono text-slate-300">
              <div><span className="text-amber-400">+{0}</span> Master Opacity</div>
              <div><span className="text-amber-400">+{1}</span> Blackout (&gt;127)</div>
              <div><span className="text-amber-400">+{2}</span> Cue Column #</div>
              <div><span className="text-amber-400">+{3}</span> Transport</div>
              <div><span className="text-amber-400">+{4}</span> Layer 1 Opacity</div>
              <div><span className="text-amber-400">+{5}</span> Layer 2 Opacity</div>
              <div><span className="text-amber-400">+{6}</span> Layer 3 Opacity</div>
              <div><span className="text-amber-400">+{7}</span> Freeze (&gt;127)</div>
            </div>
            <div className="pt-2 border-t border-[#1e2536] flex items-center gap-2">
              <input
                type="text"
                value={artNetTargetIp}
                onChange={(e) => setArtNetTargetIp(e.target.value)}
                placeholder="Target IP (e.g. 2.255.255.255)"
                className="flex-1 bg-[#121621] border border-[#28324a] rounded px-2 py-1 text-[11px] font-mono text-slate-200 outline-none"
              />
              <button
                onClick={() => sendTestArtNetPacket(artNetTargetIp)}
                className="px-2.5 py-1 rounded bg-[#1d2538] hover:bg-amber-500/20 text-amber-300 font-semibold flex items-center gap-1"
              >
                <Send className="w-3 h-3" />
                Tx Test DMX
              </button>
            </div>
          </div>

          {/* Live 16-Channel DMX Universe Monitor */}
          <div className="bg-[#0b0e14] border border-[#202738] rounded p-3 flex flex-col justify-between">
            <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-2">
              <span>Live DMX Channels ({artNetAddressInput}–{artNetAddressInput + 15})</span>
              <span className={artNetStatus.running ? "text-emerald-400" : "text-slate-500"}>
                {artNetStatus.running
                  ? `RX ${artNetStatus.packetsReceived} PKTS • U${artNetStatus.universe}`
                  : "STOPPED"}
              </span>
            </div>
            <div className="grid grid-cols-16 gap-1 h-16 items-end">
              {artNetStatus.dmxPreview.slice(0, 16).map((val, idx) => (
                <div key={idx} className="flex flex-col items-center gap-0.5 h-full justify-end">
                  <div className="w-full bg-[#182030] rounded-sm h-12 flex items-end overflow-hidden">
                    <div
                      className="w-full bg-amber-400 transition-all duration-75"
                      style={{ height: `${Math.round((val / 255) * 100)}%` }}
                    />
                  </div>
                  <span className="text-[8px] font-mono text-slate-500">
                    {artNetAddressInput + idx}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Section 4: NDI / Spout / Syphon & Native FFmpeg Media Engine */}
      <section className="bg-[#121621] border border-[#222a3c] rounded-lg p-4">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* NDI / Spout / Syphon */}
          <div className="space-y-2.5">
            <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
              <Network className="w-4 h-4 text-sky-400" />
              NDI / Spout2 / Syphon Video I/O
            </h2>
            <div className="bg-[#0b0e14] border border-[#202738] rounded p-3 text-[11px] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Host Graphics Stack</span>
                <span className="font-mono text-slate-200">
                  {videoIo?.platform || "Detecting..."}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">NDI 5/6 Runtime</span>
                <span
                  className={`font-mono font-semibold ${
                    videoIo?.ndiRuntimeDetected ? "text-emerald-400" : "text-amber-400"
                  }`}
                >
                  {videoIo?.ndiRuntimeDetected ? "DETECTED" : "NOT INSTALLED (Optional)"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">GPU Texture Share</span>
                <span className="font-mono text-cyan-300">
                  {videoIo?.spoutSupported ? "Spout2 (DirectX)" : ""}{" "}
                  {videoIo?.syphonSupported ? "Syphon (Metal)" : ""}
                  {!videoIo?.spoutSupported && !videoIo?.syphonSupported ? "WebGL2 / PipeWire" : ""}
                </span>
              </div>
              {videoIo?.virtualStreams && videoIo.virtualStreams.length > 0 && (
                <div className="pt-2 border-t border-[#1e2536] space-y-1">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500 font-bold">
                    Registered Network / Texture Feeds
                  </div>
                  {videoIo.virtualStreams.map((s) => (
                    <div key={s.id} className="flex items-center justify-between font-mono text-[10px]">
                      <span className="text-slate-200 truncate">{s.name}</span>
                      <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300">
                        {s.protocol}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Native Rust wgpu GPU & FFmpeg Media Engine */}
          <div className="space-y-2.5">
            <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
              <Cpu className="w-4 h-4 text-emerald-400" />
              Native Rust wgpu Output Engine (Zero WebView2)
            </h2>
            <div className="bg-[#0b0e14] border border-[#202738] rounded p-3 text-[11px] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400 shrink-0">Native GPU Adapter</span>
                <span className="font-mono text-cyan-300 truncate">
                  {nativeGpuInfo
                    ? `${nativeGpuInfo.adapterName} (${nativeGpuInfo.backend})`
                    : "Detecting DX12 / Metal / Vulkan..."}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Output Pipeline</span>
                <span className="font-mono text-emerald-400 font-semibold">
                  Native OS Window + wgpu Swapchain (Single-Decode)
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">FFmpeg / FFprobe Binary</span>
                <span
                  className={`font-mono font-semibold ${
                    mediaEngine?.ffmpegAvailable ? "text-emerald-400" : "text-amber-400"
                  }`}
                >
                  {mediaEngine?.ffmpegAvailable
                    ? "READY (Hardware Video Decode & Proxy)"
                    : "INSTALL FFMPEG ON PATH"}
                </span>
              </div>
              <div className="pt-2 border-t border-[#1e2536]">
                <div className="text-[10px] uppercase tracking-wider text-slate-500 font-bold mb-1.5">
                  Supported Hardware & Pro Codecs
                </div>
                <div className="flex flex-wrap gap-1.5 font-mono text-[10px]">
                  {(mediaEngine?.hwAccelEncoders?.length
                    ? mediaEngine.hwAccelEncoders
                    : ["h264_nvenc", "h264_qsv", "h264_videotoolbox", "hap", "prores_ks"]
                  ).map((enc) => (
                    <span
                      key={enc}
                      className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300"
                    >
                      {enc}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Section 5: Native Rust UDP OSC Show Control */}
      <section className="bg-[#121621] border border-[#222a3c] rounded-lg p-4">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
              <Wifi className="w-4 h-4 text-purple-400" />
              OSC Show Control Server (Bitfocus Companion / Stream Deck / QLab)
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Native Rust UDP listener supporting external show controllers over LAN.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-slate-400">UDP Port:</span>
            <input
              type="number"
              value={oscPortInput}
              onChange={(e) => setOscPortInput(parseInt(e.target.value, 10) || 8000)}
              className="w-20 bg-[#0d1017] border border-[#28324a] rounded px-2 py-1 text-xs font-mono text-slate-100 outline-none"
            />
            <button
              onClick={() => toggleOscServer()}
              className={`px-3 py-1.5 rounded text-xs font-bold transition ${
                oscStatus.running
                  ? "bg-rose-600 hover:bg-rose-500 text-white"
                  : "bg-purple-500 hover:bg-purple-400 text-white"
              }`}
            >
              {oscStatus.running ? "Stop OSC" : "Start OSC"}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px]">
          <div className="bg-[#0b0e14] border border-[#202738] rounded p-3 font-mono space-y-1 text-slate-300">
            <div className="text-[10px] font-sans font-bold uppercase tracking-wider text-slate-500 mb-1.5">
              Supported OSC Addresses
            </div>
            <div><span className="text-cyan-400">/cue/go</span> — Trigger next cue</div>
            <div><span className="text-cyan-400">/cue/prev</span> — Trigger previous cue</div>
            <div><span className="text-cyan-400">/cue/column/1</span> — Jump to cue column #</div>
            <div><span className="text-cyan-400">/transport/play</span> | <span className="text-cyan-400">/transport/pause</span> | <span className="text-cyan-400">/transport/stop</span></div>
            <div><span className="text-cyan-400">/master/opacity</span> <span className="text-slate-500">[0.0 - 1.0]</span></div>
            <div><span className="text-cyan-400">/master/blackout</span> <span className="text-slate-500">[0 | 1]</span></div>
          </div>

          <div className="bg-[#0b0e14] border border-[#202738] rounded p-3 font-mono flex flex-col">
            <div className="text-[10px] font-sans font-bold uppercase tracking-wider text-slate-500 mb-1.5 flex items-center justify-between">
              <span>Incoming OSC Monitor</span>
              <span className={oscStatus.running ? "text-emerald-400" : "text-slate-500"}>
                {oscStatus.running ? `LISTENING :${oscStatus.port}` : "STOPPED"}
              </span>
            </div>
            <div className="flex-1 max-h-28 overflow-auto space-y-0.5 text-[10px] text-slate-400">
              {oscLog.length === 0 ? (
                <div className="text-slate-600 italic">No OSC packets received yet.</div>
              ) : (
                oscLog.map((line, i) => <div key={i}>{line}</div>)
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
