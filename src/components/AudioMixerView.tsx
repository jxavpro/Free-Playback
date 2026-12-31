import React, { useEffect, useState } from "react";
import { Volume2, VolumeX, RefreshCw, Speaker, Sliders } from "lucide-react";
import { useShowStore } from "../store/useShowStore";
import { audioEngine, type AudioChannelMode } from "../engine/AudioEngine";

export const AudioMixerView: React.FC = () => {
  const layers = useShowStore((s) => s.layers);
  const masterVolume = useShowStore((s) => s.masterVolume);
  const masterMuted = useShowStore((s) => s.masterMuted);
  const audioDevices = useShowStore((s) => s.audioDevices);
  const selectedAudioDeviceId = useShowStore((s) => s.selectedAudioDeviceId);
  const audioDeviceStatus = useShowStore((s) => s.audioDeviceStatus);
  const layerAudio = useShowStore((s) => s.layerAudio);

  const setMasterVolume = useShowStore((s) => s.setMasterVolume);
  const toggleMasterMute = useShowStore((s) => s.toggleMasterMute);
  const refreshAudioDevices = useShowStore((s) => s.refreshAudioDevices);
  const selectAudioDevice = useShowStore((s) => s.selectAudioDevice);
  const updateLayerAudio = useShowStore((s) => s.updateLayerAudio);

  const [masterMeters, setMasterMeters] = useState<[number, number]>([0, 0]);
  const [layerMeters, setLayerMeters] = useState<Record<string, number>>({});

  useEffect(() => {
    refreshAudioDevices();
    // Live 20Hz VU meter polling (lightweight, isolated to AudioMixerView)
    const timer = window.setInterval(() => {
      setMasterMeters(audioEngine.getMasterLevels());
      const next: Record<string, number> = {};
      for (const l of useShowStore.getState().layers) {
        next[l.id] = audioEngine.getLayerLevel(l.id);
      }
      setLayerMeters(next);
    }, 50);
    return () => window.clearInterval(timer);
  }, [refreshAudioDevices]);

  const meterColor = (lvl: number) => {
    if (lvl > 0.85) return "bg-rose-500";
    if (lvl > 0.65) return "bg-amber-400";
    return "bg-emerald-400";
  };

  return (
    <div className="flex-1 overflow-auto bg-[#0d1017] p-4 space-y-4">
      {/* Top Card: Audio Output Device Routing (Windows 11 / macOS) */}
      <section className="bg-[#121621] border border-[#222a3c] rounded-lg p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div>
            <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
              <Speaker className="w-4 h-4 text-cyan-400" />
              Audio Output Device Routing & Mapping
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Route Master Program audio to any physical interface (HDMI, Dante Virtual Soundcard, USB DAC, Headphones). Fullscreen video outputs are muted automatically to prevent echo.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => audioEngine.playTestTone()}
              className="px-2.5 py-1.5 rounded bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-300 text-xs font-semibold flex items-center gap-1.5 transition"
              title="Play a 1kHz test beep through the currently selected output device"
            >
              <Volume2 className="w-3.5 h-3.5" />
              Test Tone
            </button>
            <button
              onClick={async () => {
                const devs = await audioEngine.enumerateOutputDevices(true);
                useShowStore.setState({ audioDevices: devs });
              }}
              className="px-2.5 py-1.5 rounded bg-[#1b2234] hover:bg-[#242e45] text-slate-200 text-xs font-medium flex items-center gap-1.5 transition"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh Audio Devices
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
              Program Audio Output Interface
            </span>
            <select
              value={selectedAudioDeviceId}
              onChange={(e) => selectAudioDevice(e.target.value)}
              className="w-full bg-[#0b0e14] border border-[#28324a] rounded px-2.5 py-2 text-xs text-slate-100 outline-none focus:border-cyan-400"
            >
              {audioDevices.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label}
                </option>
              ))}
            </select>
            {audioDeviceStatus && (
              <div
                className={`text-[10px] font-mono ${
                  audioDeviceStatus.startsWith("Routing failed")
                    ? "text-rose-400"
                    : "text-emerald-400"
                }`}
              >
                {audioDeviceStatus}
              </div>
            )}
          </label>

          <div className="bg-[#0b0e14] border border-[#202738] rounded p-2.5 flex items-center justify-between">
            <div className="space-y-0.5">
              <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                Audio Engine Status
              </div>
              <div className="text-xs font-mono text-emerald-400">
                Web Audio API • 48kHz Stereo Bus • Zero-Echo Output Isolation
              </div>
            </div>
            <button
              onClick={() => audioEngine.resume()}
              className="px-2.5 py-1 rounded bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-300 text-[11px] font-semibold"
            >
              Wake Audio
            </button>
          </div>
        </div>
      </section>

      {/* Mixer Console Strips */}
      <section className="bg-[#121621] border border-[#222a3c] rounded-lg p-4">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
            <Sliders className="w-4 h-4 text-emerald-400" />
            Live Multi-Layer Audio Mixer & Channel Matrix
          </h2>
          <span className="text-[11px] text-slate-400">
            Map any layer to Stereo (1+2), Mono Sum, Left Only (Ch 1), Right Only (Ch 2), or Swapped L/R
          </span>
        </div>

        <div className="flex gap-3 overflow-x-auto pb-2">
          {/* Per-Layer Channel Strips */}
          {layers.map((layer) => {
            const cfg = layerAudio[layer.id] || {
              gain: 1,
              pan: 0,
              muted: false,
              solo: false,
              channelMode: "stereo" as AudioChannelMode,
            };
            const level = layerMeters[layer.id] || 0;

            return (
              <div
                key={layer.id}
                className="w-52 shrink-0 bg-[#0c1018] border border-[#222b3e] rounded-lg p-3 flex flex-col gap-3"
              >
                <div className="flex items-center gap-2 border-b border-[#1d2536] pb-2">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: layer.color }}
                  />
                  <span className="text-xs font-bold text-slate-100 truncate">
                    {layer.name}
                  </span>
                </div>

                {/* Channel Mapping Matrix */}
                <label className="space-y-1">
                  <span className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                    Channel Map
                  </span>
                  <select
                    value={cfg.channelMode}
                    onChange={(e) =>
                      updateLayerAudio(layer.id, {
                        channelMode: e.target.value as AudioChannelMode,
                      })
                    }
                    className="w-full bg-[#141a26] border border-[#273147] rounded px-2 py-1 text-[11px] text-slate-200 outline-none"
                  >
                    <option value="stereo">Stereo (Ch 1 + 2)</option>
                    <option value="mono">Mono Sum (L+R → 1&2)</option>
                    <option value="leftOnly">Left Only (Ch 1 → 1&2)</option>
                    <option value="rightOnly">Right Only (Ch 2 → 1&2)</option>
                    <option value="swapLR">Swap L / R</option>
                  </select>
                </label>

                {/* Pan */}
                <label className="space-y-1">
                  <div className="flex justify-between text-[10px] text-slate-400">
                    <span>Pan</span>
                    <span className="font-mono text-slate-200">
                      {cfg.pan === 0
                        ? "C"
                        : cfg.pan < 0
                        ? `L${Math.round(Math.abs(cfg.pan) * 100)}`
                        : `R${Math.round(cfg.pan * 100)}`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-1}
                    max={1}
                    step={0.05}
                    value={cfg.pan}
                    onChange={(e) =>
                      updateLayerAudio(layer.id, { pan: parseFloat(e.target.value) })
                    }
                    className="pro-fader w-full"
                  />
                </label>

                {/* Gain + Live Meter */}
                <div className="space-y-1">
                  <div className="flex justify-between text-[10px] text-slate-400">
                    <span>Gain</span>
                    <span className="font-mono text-cyan-300 font-bold">
                      {Math.round(cfg.gain * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1.5}
                    step={0.01}
                    value={cfg.gain}
                    onChange={(e) =>
                      updateLayerAudio(layer.id, { gain: parseFloat(e.target.value) })
                    }
                    className="pro-fader w-full"
                  />
                  <div className="h-2 w-full bg-[#151c2a] rounded overflow-hidden mt-1">
                    <div
                      className={`h-full transition-all duration-75 ${meterColor(level)}`}
                      style={{ width: `${Math.round(level * 100)}%` }}
                    />
                  </div>
                </div>

                {/* Mute / Solo */}
                <div className="grid grid-cols-2 gap-1.5 pt-1">
                  <button
                    onClick={() => updateLayerAudio(layer.id, { muted: !cfg.muted })}
                    className={`py-1.5 rounded text-xs font-bold border transition ${
                      cfg.muted
                        ? "bg-rose-600 border-rose-400 text-white"
                        : "bg-[#171e2d] border-[#263148] text-slate-300 hover:bg-[#20293d]"
                    }`}
                  >
                    MUTE
                  </button>
                  <button
                    onClick={() => updateLayerAudio(layer.id, { solo: !cfg.solo })}
                    className={`py-1.5 rounded text-xs font-bold border transition ${
                      cfg.solo
                        ? "bg-amber-500 border-amber-300 text-black"
                        : "bg-[#171e2d] border-[#263148] text-slate-300 hover:bg-[#20293d]"
                    }`}
                  >
                    SOLO
                  </button>
                </div>
              </div>
            );
          })}

          {/* Master Program Audio Bus Strip */}
          <div className="w-60 shrink-0 bg-[#111827] border-2 border-cyan-500/50 rounded-lg p-3 flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between border-b border-[#1f2b40] pb-2">
              <span className="text-xs font-bold text-cyan-300 uppercase tracking-wider">
                Master Program Bus
              </span>
              <span className="text-[10px] font-mono text-slate-400">L / R</span>
            </div>

            {/* Stereo L/R Peak Meters */}
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-mono text-slate-400 w-3">L</span>
                <div className="flex-1 h-2.5 bg-[#0a0e16] rounded overflow-hidden">
                  <div
                    className={`h-full transition-all duration-75 ${meterColor(masterMeters[0])}`}
                    style={{ width: `${Math.round(masterMeters[0] * 100)}%` }}
                  />
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-mono text-slate-400 w-3">R</span>
                <div className="flex-1 h-2.5 bg-[#0a0e16] rounded overflow-hidden">
                  <div
                    className={`h-full transition-all duration-75 ${meterColor(masterMeters[1])}`}
                    style={{ width: `${Math.round(masterMeters[1] * 100)}%` }}
                  />
                </div>
              </div>
            </div>

            {/* Master Volume Fader */}
            <div className="space-y-1">
              <div className="flex justify-between text-[11px]">
                <span className="text-slate-300 font-semibold">Master Volume</span>
                <span className="font-mono text-cyan-300 font-bold">
                  {Math.round(masterVolume * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={1.5}
                step={0.01}
                value={masterVolume}
                onChange={(e) => setMasterVolume(parseFloat(e.target.value))}
                className="pro-fader w-full"
              />
            </div>

            <button
              onClick={toggleMasterMute}
              className={`w-full py-2 rounded text-xs font-bold flex items-center justify-center gap-1.5 border transition ${
                masterMuted
                  ? "bg-rose-600 border-rose-400 text-white"
                  : "bg-[#1a2335] border-[#29364f] text-slate-200 hover:bg-[#232f47]"
              }`}
            >
              {masterMuted ? (
                <>
                  <VolumeX className="w-4 h-4" />
                  MASTER MUTED
                </>
              ) : (
                <>
                  <Volume2 className="w-4 h-4 text-emerald-400" />
                  AUDIO ACTIVE
                </>
              )}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
};
