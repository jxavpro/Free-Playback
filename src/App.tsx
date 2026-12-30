import React, { useEffect } from "react";
import { TopBar } from "./components/TopBar";
import { StageMonitor } from "./components/StageMonitor";
import { DashboardGrid } from "./components/DashboardGrid";
import { CueListView } from "./components/CueListView";
import { AudioMixerView } from "./components/AudioMixerView";
import { OutputManagerView } from "./components/OutputManagerView";
import { InspectorPanel } from "./components/InspectorPanel";
import { OutputWindow } from "./components/OutputWindow";
import { useShowStore } from "./store/useShowStore";
import { isTauriRuntime } from "./lib/tauriBridge";

export const App: React.FC = () => {
  // Detect dedicated fullscreen Output Display via Rust initialization_script OR URL query param
  const winGlobals = window as unknown as {
    __FPB_OUTPUT_MODE__?: boolean;
    __FPB_OUTPUT_ID__?: string;
  };
  const params = new URLSearchParams(window.location.search);
  const isOutputMode = winGlobals.__FPB_OUTPUT_MODE__ === true || params.get("mode") === "output";
  const outputId = winGlobals.__FPB_OUTPUT_ID__ || params.get("outputId") || "main-stage";

  const activeTab = useShowStore((s) => s.activeTab);
  const refreshMonitors = useShowStore((s) => s.refreshMonitors);
  const refreshSystemCapabilities = useShowStore((s) => s.refreshSystemCapabilities);
  const handleOscCommand = useShowStore((s) => s.handleOscCommand);
  const handleArtNetDmx = useShowStore((s) => s.handleArtNetDmx);

  useEffect(() => {
    if (isOutputMode) return;

    refreshMonitors();
    refreshSystemCapabilities();
    // Seed Rust's OutputSyncState immediately so any newly opened Output Window gets state on frame 1
    useShowStore.getState().syncOutputsNow();

    // Global pro-AV keyboard shortcuts (disabled while typing in inputs)
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT")
      ) {
        return;
      }

      const store = useShowStore.getState();
      if (e.code === "Space") {
        e.preventDefault();
        store.goNext();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        store.goNext();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        store.goPrev();
      } else if (e.key === "b" || e.key === "B") {
        store.toggleBlackout();
      } else if (e.key === "f" || e.key === "F") {
        store.toggleFreeze();
      } else if (e.key === "p" || e.key === "P") {
        store.togglePlay();
      }
    };

    window.addEventListener("keydown", onKeyDown);

    // Subscribe to native Rust UDP OSC, Art-Net DMX512, and Output Window ready handshakes
    let unlistenOsc: (() => void) | null = null;
    let unlistenArtNet: (() => void) | null = null;
    let unlistenOutputReady: (() => void) | null = null;

    const bc =
      typeof BroadcastChannel !== "undefined"
        ? new BroadcastChannel("free-playback-sync")
        : null;
    if (bc) {
      bc.onmessage = (ev) => {
        if (ev.data?.type === "ready") {
          useShowStore.getState().syncOutputsNow();
        }
      };
    }

    if (isTauriRuntime()) {
      import("@tauri-apps/api/event").then(({ listen }) => {
        listen<{ address: string; args: unknown[] }>("osc-command", (ev) => {
          handleOscCommand(ev.payload.address, ev.payload.args);
        }).then((fn) => {
          unlistenOsc = fn;
        });

        listen<{ universe: number; startAddress: number; channels: number[]; sender: string }>(
          "artnet-dmx-frame",
          (ev) => {
            handleArtNetDmx(ev.payload.channels, ev.payload.sender);
          }
        ).then((fn) => {
          unlistenArtNet = fn;
        });

        listen<string>("output-window-ready", () => {
          useShowStore.getState().syncOutputsNow();
        }).then((fn) => {
          unlistenOutputReady = fn;
        });
      });
    }

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      bc?.close();
      unlistenOsc?.();
      unlistenArtNet?.();
      unlistenOutputReady?.();
    };
  }, [isOutputMode, refreshMonitors, refreshSystemCapabilities, handleOscCommand, handleArtNetDmx]);

  if (isOutputMode) {
    return <OutputWindow outputId={outputId} />;
  }

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0d0f14] text-[#e6e9f0] overflow-hidden">
      <TopBar />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Main Workspace: Stage Monitor + Active Mode Panel */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          <StageMonitor />

          {activeTab === "dashboard" && <DashboardGrid />}
          {activeTab === "cuelist" && <CueListView />}
          {activeTab === "audio" && <AudioMixerView />}
          {activeTab === "outputs" && <OutputManagerView />}
        </main>

        {/* Right Context Inspector */}
        <InspectorPanel />
      </div>

      {/* Bottom Status Bar */}
      <footer className="h-6 px-3 bg-[#0b0e14] border-t border-[#1e2536] flex items-center justify-between text-[10px] text-slate-500 select-none shrink-0">
        <div className="flex items-center gap-3">
          <span>
            Shortcuts: <strong className="text-slate-300">SPACE</strong> GO Next •{" "}
            <strong className="text-slate-300">←/→</strong> Prev/Next •{" "}
            <strong className="text-slate-300">P</strong> Play/Pause •{" "}
            <strong className="text-slate-300">B</strong> Blackout •{" "}
            <strong className="text-slate-300">F</strong> Freeze
          </span>
        </div>
        <div className="font-mono">
          {isTauriRuntime()
            ? "NATIVE TAURI ENGINE (WINDOWS / MACOS READY)"
            : "WEBGL2 PREVIEW MODE"}
        </div>
      </footer>
    </div>
  );
};

export default App;
