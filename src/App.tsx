import React, { useEffect, useState } from "react";
import { TopBar } from "./components/TopBar";
import { StageMonitor } from "./components/StageMonitor";
import { DashboardGrid } from "./components/DashboardGrid";
import { CueListView } from "./components/CueListView";
import { AudioMixerView } from "./components/AudioMixerView";
import { OutputManagerView } from "./components/OutputManagerView";
import { InspectorPanel } from "./components/InspectorPanel";
import { OutputWindow } from "./components/OutputWindow";
import { useShowStore } from "./store/useShowStore";
import { isTauriRuntime, loadShowFromDisk } from "./lib/tauriBridge";
import { audioEngine } from "./engine/AudioEngine";
import { Splitter, usePersistentSize } from "./components/Splitter";
import {
  StartupModal,
  readAutoSaveSnapshot,
  writeAutoSaveSnapshot,
  type AutoSaveSnapshot,
} from "./components/StartupModal";

const DEFAULT_STAGE_HEIGHT = 470;
const DEFAULT_INSPECTOR_WIDTH = 300;
// Leave room for top bar (~48px), footer (24px), splitter, and a minimum 140px dashboard
const maxStageHeight = () => Math.max(200, window.innerHeight - 230);
const maxInspectorWidth = () => Math.max(220, Math.min(640, window.innerWidth - 480));

const VIDEO_EXTS = new Set(["mp4", "mov", "webm", "mkv", "m4v", "avi", "mpg", "mpeg"]);
const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "webp", "gif", "bmp", "svg"]);

function classifyFilePath(filePath: string): { name: string; kind: "video" | "image" } | null {
  const name = filePath.split(/[\\/]/).pop() || filePath;
  const ext = name.split(".").pop()?.toLowerCase() || "";
  if (VIDEO_EXTS.has(ext)) return { name, kind: "video" };
  if (IMAGE_EXTS.has(ext)) return { name, kind: "image" };
  return null;
}

function findDropCellAtPoint(x: number, y: number): { columnId?: string; layerId?: string } {
  // Tauri drop coordinates are physical pixels on Windows; try both logical and physical
  const dpr = window.devicePixelRatio || 1;
  const candidates = [
    [x / dpr, y / dpr],
    [x, y],
  ];
  for (const [cx, cy] of candidates) {
    const els = document.elementsFromPoint(cx, cy);
    for (const el of els) {
      const col = el.getAttribute("data-drop-col");
      const layer = el.getAttribute("data-drop-layer");
      if (col && layer) {
        return { columnId: col, layerId: layer };
      }
    }
  }
  return {};
}

export const App: React.FC = () => {
  // Detect dedicated fullscreen Output Display via Rust initialization_script OR URL query param
  const winGlobals = window as unknown as {
    __FPB_OUTPUT_MODE__?: boolean;
    __FPB_OUTPUT_ID__?: string;
  };
  const params = new URLSearchParams(window.location.search);
  const isOutputMode = winGlobals.__FPB_OUTPUT_MODE__ === true || params.get("mode") === "output";
  const outputId = winGlobals.__FPB_OUTPUT_ID__ || params.get("outputId") || "main-stage";

  const [startupSnapshot] = useState<AutoSaveSnapshot | null>(() =>
    isOutputMode ? null : readAutoSaveSnapshot()
  );
  const [showStartupModal, setShowStartupModal] = useState<boolean>(() => !isOutputMode);
  const [lastAutoSaveAt, setLastAutoSaveAt] = useState<number | null>(null);
  const [stageHeight, setStageHeight] = usePersistentSize(
    "fpb.layout.stageHeight",
    DEFAULT_STAGE_HEIGHT,
    200,
    maxStageHeight
  );
  const [inspectorWidth, setInspectorWidth] = usePersistentSize(
    "fpb.layout.inspectorWidth",
    DEFAULT_INSPECTOR_WIDTH,
    220,
    maxInspectorWidth
  );

  // Auto-save show to localStorage (debounced 1.5s + beforeunload) once session starts
  useEffect(() => {
    if (isOutputMode || showStartupModal) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const persistNow = () => {
      const savedAt = writeAutoSaveSnapshot(useShowStore.getState().exportShowData());
      setLastAutoSaveAt(savedAt);
    };
    let prevSig = "";
    const unsub = useShowStore.subscribe((s) => {
      // Only trigger auto-save when show structure/settings change (not 10Hz timecode ticks)
      const sig = `${s.showName}|${s.canvasWidth}x${s.canvasHeight}|${s.columns.length}|${s.layers.length}|${s.outputs.length}`;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        persistNow();
      }, sig !== prevSig ? 600 : 2000);
      prevSig = sig;
    });
    const onBeforeUnload = () => persistNow();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      if (timer) clearTimeout(timer);
      unsub();
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [isOutputMode, showStartupModal]);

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
      if (e.key === "Escape") {
        e.preventDefault();
        store.killPlayback();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === "z" || e.key === "Z")) {
        e.preventDefault();
        store.undo();
        return;
      }
      if (
        (e.ctrlKey || e.metaKey) &&
        ((e.shiftKey && (e.key === "z" || e.key === "Z")) || e.key === "y" || e.key === "Y")
      ) {
        e.preventDefault();
        store.redo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === "c" || e.key === "C")) {
        if (
          store.selection?.type === "clip" &&
          store.selection.columnId &&
          store.selection.layerId
        ) {
          e.preventDefault();
          store.copyClip(store.selection.columnId, store.selection.layerId);
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === "v" || e.key === "V")) {
        if (
          store.selection?.type === "clip" &&
          store.selection.columnId &&
          store.selection.layerId &&
          store.copiedClip
        ) {
          e.preventDefault();
          store.pasteClip(store.selection.columnId, store.selection.layerId);
        }
        return;
      }
      if (e.key === "Enter" && store.previewColumnId) {
        e.preventDefault();
        store.takePreviewLive();
        return;
      }
      if (e.code === "Space") {
        e.preventDefault();
        if (store.previewColumnId) {
          store.takePreviewLive();
        } else {
          store.goNext();
        }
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
      } else if (e.altKey && e.key === "3") {
        e.preventDefault();
        store.goToRemaining(30);
      } else if (e.altKey && e.key === "2") {
        e.preventDefault();
        store.goToRemaining(20);
      } else if (e.altKey && e.key === "1") {
        e.preventDefault();
        store.goToRemaining(10);
      }
    };

    const unlockAudio = () => audioEngine.resume();
    window.addEventListener("pointerdown", unlockAudio, { passive: true });
    window.addEventListener("keydown", onKeyDown);

    // Subscribe to native Rust UDP OSC, Art-Net DMX512, Output Window handshakes, and Native OS Drag-and-Drop
    let unlistenOsc: (() => void) | null = null;
    let unlistenArtNet: (() => void) | null = null;
    let unlistenOutputReady: (() => void) | null = null;
    let unlistenDragDrop: (() => void) | null = null;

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

      // Native Tauri v2 OS Drag-and-Drop (Windows Explorer / macOS Finder)
      Promise.all([
        import("@tauri-apps/api/webview"),
        import("@tauri-apps/api/core"),
      ]).then(([{ getCurrentWebview }, { convertFileSrc }]) => {
        getCurrentWebview()
          .onDragDropEvent((event) => {
            const payload = event.payload;
            if (payload.type === "drop") {
              const mediaItems: {
                name: string;
                src: string;
                filePath: string;
                kind: "video" | "image";
              }[] = [];
              for (const fp of payload.paths) {
                const info = classifyFilePath(fp);
                if (info) {
                  mediaItems.push({
                    name: info.name,
                    kind: info.kind,
                    filePath: fp,
                    src: convertFileSrc(fp),
                  });
                }
              }
              if (mediaItems.length > 0) {
                const pos = payload.position;
                const target = pos ? findDropCellAtPoint(pos.x, pos.y) : {};
                useShowStore
                  .getState()
                  .importDroppedFiles(mediaItems, target.columnId, target.layerId);
              }
            }
          })
          .then((fn) => {
            unlistenDragDrop = fn;
          });
      });
    }

    return () => {
      window.removeEventListener("pointerdown", unlockAudio);
      window.removeEventListener("keydown", onKeyDown);
      bc?.close();
      unlistenOsc?.();
      unlistenArtNet?.();
      unlistenOutputReady?.();
      unlistenDragDrop?.();
    };
  }, [isOutputMode, refreshMonitors, refreshSystemCapabilities, handleOscCommand, handleArtNetDmx]);

  if (isOutputMode) {
    return <OutputWindow outputId={outputId} />;
  }

  // Browser preview HTML5 drag-and-drop fallback
  const handleBrowserDrop = (e: React.DragEvent) => {
    e.preventDefault();
    if (isTauriRuntime()) return; // Handled natively by onDragDropEvent with real file paths
    const fileList = Array.from(e.dataTransfer.files || []);
    const mediaItems = fileList
      .filter((f) => f.type.startsWith("video/") || f.type.startsWith("image/"))
      .map((f) => ({
        name: f.name,
        src: URL.createObjectURL(f),
        kind: (f.type.startsWith("image/") ? "image" : "video") as "video" | "image",
      }));
    if (mediaItems.length > 0) {
      const target = findDropCellAtPoint(e.clientX, e.clientY);
      useShowStore.getState().importDroppedFiles(mediaItems, target.columnId, target.layerId);
    }
  };

  return (
    <div
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
        }
      }}
      onDrop={handleBrowserDrop}
      className="relative h-screen w-screen flex flex-col bg-[#0d0f14] text-[#e6e9f0] overflow-hidden"
    >
      <TopBar />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Main Workspace: Stage Monitor + Active Mode Panel */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          <div className="shrink-0 min-h-0 flex flex-col" style={{ height: stageHeight }}>
            <StageMonitor />
          </div>

          <Splitter
            direction="row"
            title="Drag to resize Stage / Column Dashboard • Double-click to reset"
            getStartSize={() => stageHeight}
            onDrag={(d, start) => setStageHeight(start + d)}
            onReset={() => setStageHeight(DEFAULT_STAGE_HEIGHT)}
          />

          <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
            {activeTab === "dashboard" && <DashboardGrid />}
            {activeTab === "cuelist" && <CueListView />}
            {activeTab === "audio" && <AudioMixerView />}
            {activeTab === "outputs" && <OutputManagerView />}
          </div>
        </main>

        <Splitter
          direction="col"
          title="Drag to resize Inspector • Double-click to reset"
          getStartSize={() => inspectorWidth}
          onDrag={(d, start) => setInspectorWidth(start - d)}
          onReset={() => setInspectorWidth(DEFAULT_INSPECTOR_WIDTH)}
        />

        {/* Right Context Inspector */}
        <div className="shrink-0 min-h-0 flex" style={{ width: inspectorWidth }}>
          <InspectorPanel />
        </div>
      </div>

      {/* Startup Session Launcher (Resume Last Show / Start New Project / Open File) */}
      {showStartupModal && (
        <StartupModal
          snapshot={startupSnapshot}
          onResumeLast={async (data) => {
            await useShowStore.getState().importShowData(data);
            setShowStartupModal(false);
          }}
          onNewProject={() => {
            useShowStore.getState().newProject();
            setShowStartupModal(false);
          }}
          onOpenFile={async () => {
            const raw = await loadShowFromDisk();
            if (!raw) return;
            try {
              const parsed = JSON.parse(raw);
              await useShowStore.getState().importShowData(parsed);
              setShowStartupModal(false);
            } catch (err) {
              alert(`Invalid or unreadable Free-Playback show file.\n${String(err)}`);
            }
          }}
        />
      )}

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
        <div className="font-mono flex items-center gap-3">
          {lastAutoSaveAt && (
            <span className="text-emerald-400/85">
              Auto-saved{" "}
              {new Date(lastAutoSaveAt).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit",
              })}
            </span>
          )}
          <span>
            {isTauriRuntime()
              ? "NATIVE TAURI ENGINE (WINDOWS / MACOS READY)"
              : "WEBGL2 PREVIEW MODE"}
          </span>
        </div>
      </footer>
    </div>
  );
};

export default App;
