import React from "react";
import { Play, FilePlus2, FolderOpen, Clock, Layers } from "lucide-react";
import type { ShowFileData } from "../types/show";

export const AUTOSAVE_STORAGE_KEY = "fpb.autosave.v1";

export interface AutoSaveSnapshot {
  savedAt: number;
  data: ShowFileData;
}

export function readAutoSaveSnapshot(): AutoSaveSnapshot | null {
  try {
    const raw = localStorage.getItem(AUTOSAVE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AutoSaveSnapshot;
    if (!parsed || !parsed.data || !Array.isArray(parsed.data.columns)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeAutoSaveSnapshot(data: ShowFileData): number {
  const savedAt = Date.now();
  try {
    const payload: AutoSaveSnapshot = { savedAt, data };
    localStorage.setItem(AUTOSAVE_STORAGE_KEY, JSON.stringify(payload));
  } catch (err) {
    console.warn("[AutoSave] Failed to persist snapshot:", err);
  }
  return savedAt;
}

interface StartupModalProps {
  snapshot: AutoSaveSnapshot | null;
  onResumeLast: (data: ShowFileData) => Promise<void>;
  onNewProject: () => void;
  onOpenFile: () => Promise<void>;
}

export const StartupModal: React.FC<StartupModalProps> = ({
  snapshot,
  onResumeLast,
  onNewProject,
  onOpenFile,
}) => {
  const [busy, setBusy] = React.useState(false);

  const clipCount = snapshot
    ? snapshot.data.columns.reduce(
        (acc, c) => acc + Object.values(c.clips || {}).filter((cl) => cl && cl.kind !== "empty").length,
        0
      )
    : 0;

  const savedLabel = snapshot
    ? new Date(snapshot.savedAt).toLocaleString([], {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 select-none">
      <div className="w-full max-w-md bg-[#111622] border border-[#28334d] rounded-xl shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-[#141c2e] to-[#0f1420] border-b border-[#232d45] flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-cyan-400 to-blue-600 flex items-center justify-center shadow shadow-cyan-500/30">
            <Play className="w-4 h-4 text-[#041016] fill-[#041016] ml-0.5" />
          </div>
          <div>
            <div className="text-sm font-bold tracking-wider text-cyan-300">
              FREE-PLAYBACK MEDIA SERVER
            </div>
            <div className="text-[11px] text-slate-400">
              Choose how you want to start this session
            </div>
          </div>
        </div>

        {/* Actions */}
        <div className="p-5 space-y-3">
          {snapshot && (
            <button
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await onResumeLast(snapshot.data);
                } finally {
                  setBusy(false);
                }
              }}
              className="w-full text-left p-3.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/50 transition group disabled:opacity-50"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-cyan-200 flex items-center gap-2">
                  <Clock className="w-4 h-4 text-cyan-300" />
                  Resume Last Show
                </span>
                <span className="text-[10px] font-mono text-cyan-300/80">
                  {savedLabel}
                </span>
              </div>
              <div className="mt-1.5 text-sm font-semibold text-white truncate">
                {snapshot.data.name || "Untitled Live Show"}
              </div>
              <div className="mt-1 flex items-center gap-3 text-[11px] font-mono text-slate-300/90">
                <span>
                  {snapshot.data.canvasWidth || 1920}×{snapshot.data.canvasHeight || 1080}
                </span>
                <span className="flex items-center gap-1">
                  <Layers className="w-3 h-3 text-slate-400" />
                  {snapshot.data.columns.length} cues • {clipCount} clips
                </span>
              </div>
            </button>
          )}

          <button
            disabled={busy}
            onClick={onNewProject}
            className="w-full text-left p-3.5 rounded-lg bg-[#171e2e] hover:bg-[#1f2940] border border-[#2a354e] hover:border-slate-500 transition flex items-center gap-3 disabled:opacity-50"
          >
            <FilePlus2 className="w-5 h-5 text-emerald-400 shrink-0" />
            <div>
              <div className="text-xs font-bold text-slate-100">Start New Project</div>
              <div className="text-[11px] text-slate-400">
                Clean empty 1920×1080 canvas ready for fresh cues
              </div>
            </div>
          </button>

          <button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onOpenFile();
              } finally {
                setBusy(false);
              }
            }}
            className="w-full text-left p-3.5 rounded-lg bg-[#171e2e] hover:bg-[#1f2940] border border-[#2a354e] hover:border-slate-500 transition flex items-center gap-3 disabled:opacity-50"
          >
            <FolderOpen className="w-5 h-5 text-amber-400 shrink-0" />
            <div>
              <div className="text-xs font-bold text-slate-100">Open Show File (.fpb.json)...</div>
              <div className="text-[11px] text-slate-400">
                Browse disk for a saved Free-Playback show
              </div>
            </div>
          </button>
        </div>
      </div>
    </div>
  );
};
