import React from "react";
import {
  Play,
  Pause,
  Square,
  SkipBack,
  SkipForward,
  Monitor,
  Snowflake,
  EyeOff,
  Save,
  FolderOpen,
  FilePlus2,
  LayoutGrid,
  ListVideo,
  Tv2,
  Radio,
  Volume2,
  VolumeX,
  Undo2,
  Redo2,
  Eye,
} from "lucide-react";
import { useShowStore } from "../store/useShowStore";
import { formatTimecode } from "../engine/MediaPool";
import { loadShowFromDisk, saveShowToDisk } from "../lib/tauriBridge";

export const TopBar: React.FC = () => {
  const showName = useShowStore((s) => s.showName);
  const setShowName = useShowStore((s) => s.setShowName);
  const activeTab = useShowStore((s) => s.activeTab);
  const setActiveTab = useShowStore((s) => s.setActiveTab);

  const isPlaying = useShowStore((s) => s.isPlaying);
  const playbackKilled = useShowStore((s) => s.playbackKilled);
  const previewMode = useShowStore((s) => s.previewMode);
  const previewColumnId = useShowStore((s) => s.previewColumnId);
  const canUndo = useShowStore((s) => s.canUndo);
  const canRedo = useShowStore((s) => s.canRedo);
  const cueElapsedSec = useShowStore((s) => s.cueElapsedSec);
  const activeVideoTime = useShowStore((s) => s.activeVideoTime);
  const timecodeMode = useShowStore((s) => s.timecodeMode);
  const timecodeFps = useShowStore((s) => s.timecodeFps);
  const freerunRunning = useShowStore((s) => s.freerunRunning);
  const freerunStartMs = useShowStore((s) => s.freerunStartMs);
  const setTimecodeMode = useShowStore((s) => s.setTimecodeMode);
  const setTimecodeFps = useShowStore((s) => s.setTimecodeFps);
  const toggleFreerun = useShowStore((s) => s.toggleFreerun);
  const resetFreerun = useShowStore((s) => s.resetFreerun);
  const masterOpacity = useShowStore((s) => s.masterOpacity);
  const masterMuted = useShowStore((s) => s.masterMuted);
  const blackout = useShowStore((s) => s.blackout);
  const freeze = useShowStore((s) => s.freeze);
  const outputActiveCount = useShowStore((s) => s.outputActiveCount);
  const oscRunning = useShowStore((s) => s.oscStatus.running);

  const [tcMenuOpen, setTcMenuOpen] = React.useState(false);
  const [clockNowMs, setClockNowMs] = React.useState(() => Date.now());

  React.useEffect(() => {
    if (timecodeMode !== "tod" && !(timecodeMode === "freerun" && freerunRunning)) return;
    const id = window.setInterval(() => setClockNowMs(Date.now()), 80);
    return () => window.clearInterval(id);
  }, [timecodeMode, freerunRunning]);

  const formattedTc = (() => {
    if (timecodeMode === "tod") {
      const d = new Date(clockNowMs);
      const pad = (n: number) => String(n).padStart(2, "0");
      const frames = Math.floor((d.getMilliseconds() / 1000) * timecodeFps);
      return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}:${pad(frames)}`;
    }
    if (timecodeMode === "freerun") {
      const sec = freerunRunning ? Math.max(0, (clockNowMs - freerunStartMs) / 1000) : 0;
      return formatTimecode(sec, timecodeFps);
    }
    if (timecodeMode === "clip") {
      return formatTimecode(activeVideoTime, timecodeFps);
    }
    return formatTimecode(cueElapsedSec, timecodeFps);
  })();

  const tcModeLabel =
    timecodeMode === "tod"
      ? "TOD"
      : timecodeMode === "clip"
      ? "CLIP TC"
      : timecodeMode === "freerun"
      ? "FREE RUN"
      : "CUE TC";

  const togglePlay = useShowStore((s) => s.togglePlay);
  const killPlayback = useShowStore((s) => s.killPlayback);
  const togglePreviewMode = useShowStore((s) => s.togglePreviewMode);
  const takePreviewLive = useShowStore((s) => s.takePreviewLive);
  const undo = useShowStore((s) => s.undo);
  const redo = useShowStore((s) => s.redo);
  const goPrev = useShowStore((s) => s.goPrev);
  const goNext = useShowStore((s) => s.goNext);
  const setMasterOpacity = useShowStore((s) => s.setMasterOpacity);
  const toggleMasterMute = useShowStore((s) => s.toggleMasterMute);
  const toggleBlackout = useShowStore((s) => s.toggleBlackout);
  const toggleFreeze = useShowStore((s) => s.toggleFreeze);
  const toggleAllOutputs = useShowStore((s) => s.toggleAllOutputs);
  const exportShowData = useShowStore((s) => s.exportShowData);
  const importShowData = useShowStore((s) => s.importShowData);
  const newProject = useShowStore((s) => s.newProject);

  const [saveNotice, setSaveNotice] = React.useState<string | null>(null);

  const handleNew = () => {
    if (window.confirm("Start a new blank project? Any unsaved cues will be cleared.")) {
      newProject();
    }
  };

  const handleSave = async () => {
    const data = exportShowData();
    const res = await saveShowToDisk(JSON.stringify(data, null, 2), showName.replace(/\s+/g, "_"));
    if (res.saved) {
      setSaveNotice("Saved!");
      window.setTimeout(() => setSaveNotice(null), 2200);
    } else if (res.error) {
      alert(`Could not save show file:\n${res.error}`);
    }
  };

  const handleLoad = async () => {
    try {
      const raw = await loadShowFromDisk();
      if (!raw) return;
      const parsed = JSON.parse(raw);
      await importShowData(parsed);
    } catch (err) {
      alert(`Invalid or unreadable Free-Playback show file.\n${String(err)}`);
    }
  };

  return (
    <header className="h-14 shrink-0 bg-[#12161f] border-b border-[#232a3b] px-3 flex items-center justify-between gap-2 select-none overflow-x-auto">
      {/* Left: Brand & Show File */}
      <div className="flex items-center gap-2 shrink-0">
        <div className="flex items-center gap-2 shrink-0">
          <div className="w-7 h-7 rounded bg-gradient-to-br from-cyan-400 to-blue-600 flex items-center justify-center shadow shadow-cyan-500/30">
            <Play className="w-3.5 h-3.5 text-[#06131a] fill-[#06131a] ml-0.5" />
          </div>
          <div className="leading-none hidden sm:block">
            <div className="text-[11px] font-bold tracking-[0.12em] text-cyan-400 whitespace-nowrap">
              FREE-PLAYBACK
            </div>
            <div className="text-[9px] text-slate-400 tracking-wider uppercase whitespace-nowrap">
              Media Server v0.1
            </div>
          </div>
        </div>

        <div className="h-6 w-px bg-[#232a3b] shrink-0" />

        <input
          type="text"
          value={showName}
          onChange={(e) => setShowName(e.target.value)}
          className="bg-[#0d1017] border border-[#232a3b] focus:border-cyan-500/60 rounded px-2 py-1 text-xs font-medium text-slate-200 w-28 xl:w-40 outline-none shrink-0"
          title="Show Name"
        />

        <div className="flex items-center gap-1 shrink-0">
          <button
            onClick={handleNew}
            className="p-1.5 rounded bg-[#1a2030] hover:bg-cyan-500/20 hover:text-cyan-300 text-slate-300 transition shrink-0"
            title="New Project"
          >
            <FilePlus2 className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={handleLoad}
            className="p-1.5 rounded bg-[#1a2030] hover:bg-[#232b40] text-slate-300 transition shrink-0"
            title="Open Show File (.fpb.json)"
          >
            <FolderOpen className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={handleSave}
            className="p-1.5 rounded bg-[#1a2030] hover:bg-[#232b40] text-slate-300 transition shrink-0"
            title="Save Show File (.fpb.json)"
          >
            <Save className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={undo}
            disabled={!canUndo}
            className={`p-1.5 rounded transition shrink-0 ${
              canUndo
                ? "bg-[#1a2030] hover:bg-[#232b40] text-slate-200"
                : "bg-[#121621] text-slate-600 cursor-not-allowed"
            }`}
            title="Undo (Ctrl+Z)"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={redo}
            disabled={!canRedo}
            className={`p-1.5 rounded transition shrink-0 ${
              canRedo
                ? "bg-[#1a2030] hover:bg-[#232b40] text-slate-200"
                : "bg-[#121621] text-slate-600 cursor-not-allowed"
            }`}
            title="Redo (Ctrl+Y / Ctrl+Shift+Z)"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
          {saveNotice && (
            <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-[10px] font-semibold">
              {saveNotice}
            </span>
          )}
        </div>
      </div>

      {/* Center: Workspace Mode Tabs */}
      <nav className="flex items-center bg-[#0b0e14] p-0.5 rounded-md border border-[#232a3b] shrink-0">
        <button
          onClick={() => setActiveTab("dashboard")}
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap transition ${
            activeTab === "dashboard"
              ? "bg-[#1e2638] text-cyan-300 shadow-sm"
              : "text-slate-400 hover:text-slate-200"
          }`}
        >
          <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
          Dashboard
        </button>
        <button
          onClick={() => setActiveTab("cuelist")}
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap transition ${
            activeTab === "cuelist"
              ? "bg-[#1e2638] text-cyan-300 shadow-sm"
              : "text-slate-400 hover:text-slate-200"
          }`}
        >
          <ListVideo className="w-3.5 h-3.5 shrink-0" />
          Cue List
        </button>
        <button
          onClick={() => setActiveTab("audio")}
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap transition ${
            activeTab === "audio"
              ? "bg-[#1e2638] text-cyan-300 shadow-sm"
              : "text-slate-400 hover:text-slate-200"
          }`}
        >
          {masterMuted ? (
            <VolumeX className="w-3.5 h-3.5 shrink-0 text-rose-400" />
          ) : (
            <Volume2 className="w-3.5 h-3.5 shrink-0" />
          )}
          Audio
        </button>
        <button
          onClick={() => setActiveTab("outputs")}
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap transition ${
            activeTab === "outputs"
              ? "bg-[#1e2638] text-cyan-300 shadow-sm"
              : "text-slate-400 hover:text-slate-200"
          }`}
        >
          <Tv2 className="w-3.5 h-3.5 shrink-0" />
          Outputs & I/O
          {oscRunning && (
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
          )}
        </button>
      </nav>

      {/* Right: Transport, Preview Mode, Timecode, Master & Output Live */}
      <div className="flex items-center gap-2 shrink-0">
        {/* Preview Mode Toggle (Preview a column on Stage before Taking Live) */}
        <button
          onClick={togglePreviewMode}
          className={`px-2 py-1.5 rounded text-[11px] font-bold flex items-center gap-1 border transition ${
            previewMode
              ? "bg-amber-500/20 border-amber-400 text-amber-200"
              : "bg-[#0b0e14] border-[#232a3b] text-slate-400 hover:text-slate-200"
          }`}
          title="Preview Mode: click a column to preview on Stage without sending Live, then click TAKE (or press Enter/Space)"
        >
          <Eye className="w-3.5 h-3.5" />
          PVW
        </button>

        {/* Transport Cluster */}
        <div className="flex items-center gap-1 bg-[#0b0e14] p-1 rounded border border-[#232a3b]">
          <button
            onClick={goPrev}
            className="p-1.5 rounded hover:bg-[#1e2638] text-slate-300 transition"
            title="Previous Cue (Left Arrow)"
          >
            <SkipBack className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={togglePlay}
            className={`p-1.5 rounded transition ${
              isPlaying
                ? "bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30"
                : "hover:bg-[#1e2638] text-slate-300"
            }`}
            title="Play / Pause (P)"
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
          </button>
          <button
            onClick={killPlayback}
            className={`p-1.5 rounded transition ${
              playbackKilled
                ? "bg-rose-600 text-white shadow shadow-rose-500/40"
                : "hover:bg-rose-500/20 text-slate-300 hover:text-rose-300"
            }`}
            title="Kill Playback & Clear Output (Esc)"
          >
            <Square className="w-3.5 h-3.5" />
          </button>
          {previewColumnId ? (
            <button
              onClick={takePreviewLive}
              className="px-2.5 py-1 rounded bg-amber-500 hover:bg-amber-400 text-[#1a0f00] font-bold text-xs flex items-center gap-1 shadow shadow-amber-500/30 transition active:scale-95 animate-pulse"
              title="Take Previewed Column Live (Enter / Space)"
            >
              TAKE
              <Play className="w-3 h-3 fill-current" />
            </button>
          ) : (
            <button
              onClick={goNext}
              className="px-2.5 py-1 rounded bg-emerald-500 hover:bg-emerald-400 text-[#04150e] font-bold text-xs flex items-center gap-1 shadow shadow-emerald-500/25 transition active:scale-95"
              title="Trigger Next Cue (Spacebar)"
            >
              GO
              <SkipForward className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Timecode Display + Options Popover (Cue / Clip / Time of Day / Free Run + FPS) */}
        <div className="relative hidden lg:block">
          <button
            onClick={() => setTcMenuOpen((v) => !v)}
            className="flex flex-col items-end bg-[#080a0f] hover:bg-[#0e131e] border border-[#232a3b] hover:border-cyan-500/50 rounded px-2.5 py-0.5 font-mono transition"
            title="Click to configure Timecode Mode (Cue / Clip / Time of Day / Free Run) & Frame Rate"
          >
            <span className="text-[9px] text-slate-400 leading-none uppercase tracking-wider">
              {tcModeLabel} • {timecodeFps}fps
            </span>
            <span className="text-sm font-bold text-cyan-300 tracking-wider leading-tight">
              {formattedTc}
            </span>
          </button>

          {tcMenuOpen && (
            <div className="fixed right-24 top-14 z-50 w-60 bg-[#131825] border border-[#2d3852] rounded-lg shadow-2xl p-3 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-cyan-300">
                  Timecode Options
                </span>
                <button
                  onClick={() => setTcMenuOpen(false)}
                  className="text-[10px] text-slate-400 hover:text-white"
                >
                  ✕
                </button>
              </div>

              <div className="space-y-1">
                <div className="text-[10px] text-slate-400">Source Mode</div>
                <div className="grid grid-cols-2 gap-1">
                  {(
                    [
                      ["cue", "Cue Elapsed"],
                      ["clip", "Clip Time"],
                      ["tod", "Time of Day"],
                      ["freerun", "Free Run"],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      onClick={() => setTimecodeMode(id)}
                      className={`py-1 px-2 rounded text-[10px] font-semibold border transition ${
                        timecodeMode === id
                          ? "bg-cyan-500/20 border-cyan-400 text-cyan-200"
                          : "bg-[#0c1018] border-[#253048] text-slate-300 hover:text-white"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {timecodeMode === "freerun" && (
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={toggleFreerun}
                    className={`flex-1 py-1 rounded text-[10px] font-bold border transition ${
                      freerunRunning
                        ? "bg-amber-500/20 border-amber-400 text-amber-200"
                        : "bg-emerald-500/20 border-emerald-400 text-emerald-200"
                    }`}
                  >
                    {freerunRunning ? "Pause Free Run" : "Start Free Run"}
                  </button>
                  <button
                    onClick={resetFreerun}
                    className="px-2 py-1 rounded bg-[#182032] hover:bg-[#222d44] text-[10px] text-slate-200"
                  >
                    Reset
                  </button>
                </div>
              )}

              <div className="space-y-1">
                <div className="text-[10px] text-slate-400">Frame Rate (FPS)</div>
                <div className="grid grid-cols-5 gap-1">
                  {[24, 25, 29.97, 30, 60].map((fpsVal) => (
                    <button
                      key={fpsVal}
                      onClick={() => setTimecodeFps(fpsVal)}
                      className={`py-1 rounded font-mono text-[10px] border transition ${
                        timecodeFps === fpsVal
                          ? "bg-cyan-500/20 border-cyan-400 text-cyan-200 font-bold"
                          : "bg-[#0c1018] border-[#253048] text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      {fpsVal}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Master Opacity */}
        <div className="hidden xl:flex items-center gap-1.5 bg-[#0b0e14] border border-[#232a3b] rounded px-2 py-1">
          <span className="text-[10px] font-semibold text-slate-400 uppercase">MST</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={masterOpacity}
            onChange={(e) => setMasterOpacity(parseFloat(e.target.value))}
            className="pro-fader w-16"
            title={`Master Opacity: ${Math.round(masterOpacity * 100)}%`}
          />
          <span className="text-[10px] font-mono text-slate-300 w-7 text-right">
            {Math.round(masterOpacity * 100)}%
          </span>
        </div>

        {/* Master Audio Mute */}
        <button
          onClick={toggleMasterMute}
          className={`p-1.5 rounded border transition flex items-center justify-center ${
            masterMuted
              ? "bg-rose-600 border-rose-400 text-white"
              : "bg-[#1a2030] border-[#263044] text-slate-300 hover:bg-[#232b40]"
          }`}
          title={masterMuted ? "Unmute Master Audio" : "Mute Master Audio"}
        >
          {masterMuted ? (
            <VolumeX className="w-3.5 h-3.5" />
          ) : (
            <Volume2 className="w-3.5 h-3.5 text-emerald-400" />
          )}
        </button>

        {/* Freeze & Blackout */}
        <button
          onClick={toggleFreeze}
          className={`px-2 py-1.5 rounded text-[11px] font-bold border transition flex items-center gap-1 ${
            freeze
              ? "bg-sky-500/25 border-sky-400 text-sky-200"
              : "bg-[#1a2030] border-[#263044] text-slate-300 hover:bg-[#232b40]"
          }`}
          title="Freeze Output Frame (F)"
        >
          <Snowflake className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">FREEZE</span>
        </button>

        <button
          onClick={toggleBlackout}
          className={`px-2.5 py-1.5 rounded text-[11px] font-bold border transition flex items-center gap-1 ${
            blackout
              ? "bg-rose-600 border-rose-400 text-white shadow shadow-rose-600/40 animate-pulse"
              : "bg-[#1a2030] border-[#263044] text-slate-300 hover:bg-[#232b40]"
          }`}
          title="Fade To Black / Blackout (B)"
        >
          <EyeOff className="w-3.5 h-3.5" />
          <span>FTB</span>
        </button>

        {/* Master Output Fullscreen Button */}
        <button
          onClick={toggleAllOutputs}
          className={`px-3 py-1.5 rounded text-xs font-bold border transition flex items-center gap-1.5 ${
            outputActiveCount > 0
              ? "bg-red-600 hover:bg-red-500 border-red-400 text-white shadow shadow-red-600/40"
              : "bg-cyan-500/15 hover:bg-cyan-500/25 border-cyan-500/50 text-cyan-300"
          }`}
          title="Toggle Fullscreen Multi-Display Output"
        >
          {outputActiveCount > 0 ? (
            <Radio className="w-3.5 h-3.5 animate-pulse" />
          ) : (
            <Monitor className="w-3.5 h-3.5" />
          )}
          <span>{outputActiveCount > 0 ? `LIVE (${outputActiveCount})` : "OUTPUT"}</span>
        </button>
      </div>
    </header>
  );
};
