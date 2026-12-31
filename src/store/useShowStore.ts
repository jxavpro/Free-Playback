import { create } from "zustand";
import {
  DEFAULT_COLOR_GRADE,
  DEFAULT_CORNER_PIN,
  DEFAULT_EDGE_BLEND,
  DEFAULT_SLICE,
  type ArtNetStatus,
  type BlendMode,
  type ClipItem,
  type CornerPin,
  type CueColumn,
  type DeckLinkConfig,
  type DeckLinkStatus,
  type Layer,
  type MediaEngineStatus,
  type MonitorInfo,
  type OscStatus,
  type OutputConfig,
  type OutputSignalMode,
  type ShowFileData,
  type TestPatternType,
  type TransitionType,
  type VideoIoCapabilities,
  type WorkspaceTab,
} from "../types/show";
import {
  broadcastOutputState,
  closeAllOutputs,
  closeOutputWindow,
  getDeckLinkStatus,
  getMediaEngineStatus,
  getNativeGpuInfo,
  getVideoIoCapabilities,
  listMonitors,
  openOutputWindow,
  resolveMediaSrcForWindow,
  sendArtNetDmx,
  startArtNetServer,
  startDeckLinkOutput,
  startOscServer,
  stopArtNetServer,
  stopDeckLinkOutput,
  stopOscServer,
  type NativeGpuInfo,
} from "../lib/tauriBridge";

import {
  audioEngine,
  type AudioOutputDevice,
  type LayerAudioConfig,
} from "../engine/AudioEngine";

let idCounter = 100;
const uid = (prefix: string) => `${prefix}-${++idCounter}-${Math.random().toString(36).slice(2, 6)}`;

function makeClip(partial: Partial<ClipItem> & Pick<ClipItem, "name" | "kind">): ClipItem {
  return {
    id: uid("clip"),
    startTime: 0,
    inPoint: 0,
    outPoint: 0,
    duration: 30,
    playbackRate: 1,
    volume: 1,
    loopMode: "loop",
    scaleMode: "fit",
    scaleX: 1,
    scaleY: 1,
    offsetX: 0,
    offsetY: 0,
    rotation: 0,
    crop: { left: 0, right: 0, top: 0, bottom: 0 },
    colorGrade: { ...DEFAULT_COLOR_GRADE },
    ...partial,
  };
}

function createInitialShow(): {
  layers: Layer[];
  columns: CueColumn[];
  outputs: OutputConfig[];
} {
  const layers: Layer[] = [
    {
      id: "layer-bg",
      name: "Layer 1",
      opacity: 1,
      muted: false,
      solo: false,
      blendMode: "normal",
      cornerPin: structuredClone(DEFAULT_CORNER_PIN),
      locked: false,
      color: "#06b6d4",
    },
    {
      id: "layer-mid",
      name: "Layer 2",
      opacity: 1,
      muted: false,
      solo: false,
      blendMode: "normal",
      cornerPin: structuredClone(DEFAULT_CORNER_PIN),
      locked: false,
      color: "#a855f7",
    },
    {
      id: "layer-fx",
      name: "Layer 3",
      opacity: 1,
      muted: false,
      solo: false,
      blendMode: "normal",
      cornerPin: structuredClone(DEFAULT_CORNER_PIN),
      locked: false,
      color: "#10b981",
    },
  ];

  const columns: CueColumn[] = [
    {
      id: "col-1",
      number: "01",
      name: "Cue 1",
      color: "#0ea5e9",
      transition: "fade",
      transitionDuration: 0.6,
      autoFollow: false,
      autoFollowDelay: 0,
      autoFollowTargetId: null,
      notes: "",
      clips: {},
    },
  ];

  const outputs: OutputConfig[] = [
    {
      id: "main-stage",
      name: "Output 1",
      monitorIndex: 1,
      enabled: false,
      fullscreen: true,
      alwaysOnTop: true,
      useCustomRect: false,
      customX: 0,
      customY: 0,
      customWidth: 1920,
      customHeight: 1080,
      outputMode: "standard",
      lumaKeyThreshold: 0,
      cornerPin: structuredClone(DEFAULT_CORNER_PIN),
      slice: structuredClone(DEFAULT_SLICE),
      edgeBlend: structuredClone(DEFAULT_EDGE_BLEND),
      showTestGrid: false,
      identifyOverlay: false,
      brightness: 1,
    },
  ];

  return { layers, columns, outputs };
}

export interface SelectionTarget {
  type: "clip" | "column" | "layer" | "output";
  columnId?: string;
  layerId?: string;
  outputId?: string;
}

interface UndoSnapshot {
  showName: string;
  canvasWidth: number;
  canvasHeight: number;
  layers: Layer[];
  columns: CueColumn[];
  outputs: OutputConfig[];
}

interface ShowStore {
  showName: string;
  canvasWidth: number;
  canvasHeight: number;
  activeTab: WorkspaceTab;
  layers: Layer[];
  columns: CueColumn[];
  activeColumnId: string;
  previousColumnId: string | null;
  transitionStartedAt: number;
  /** Incremented every time a column is triggered/restarted so all videos rewind to their inPoint */
  columnTriggerSeq: number;
  selection: SelectionTarget | null;

  // Preview Mode (Preview a column on Stage before sending Live to Outputs)
  previewMode: boolean;
  previewColumnId: string | null;
  togglePreviewMode: () => void;
  setPreviewColumn: (columnId: string | null) => void;
  takePreviewLive: () => void;

  // Undo / Redo History
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;

  // Transport & Master
  isPlaying: boolean;
  /** True after Esc / Kill Playback: blanks outputs and prevents anything from auto-starting */
  playbackKilled: boolean;
  cueStartTimeMs: number;
  cueElapsedSec: number;
  activeVideoTime: number;
  activeVideoDuration: number;
  seekRequest: { seq: number; timeSec: number } | null;
  /** True while the user is dragging the timeline / trim handles */
  isScrubbing: boolean;
  /** Console master video clock, broadcast to output windows for drift correction */
  masterClock: { videoTime: number; wallMs: number; rate: number } | null;
  masterOpacity: number;
  blackout: boolean;
  freeze: boolean;
  showSafeGuides: boolean;
  showCornerPinHandles: boolean;
  stagePreviewMode: OutputSignalMode;
  fps: number;

  // Multi-display Outputs
  monitors: MonitorInfo[];
  outputs: OutputConfig[];
  outputActiveCount: number;

  // OSC Control
  oscStatus: OscStatus;
  oscPortInput: number;
  oscLog: string[];

  // Art-Net 4 DMX512
  artNetStatus: ArtNetStatus;
  artNetUniverseInput: number;
  artNetAddressInput: number;
  lastDmxCueChannel: number;

  // Video I/O (NDI/Spout/Syphon), DeckLink SDI, Native Rust wgpu, & FFmpeg Engine
  videoIo: VideoIoCapabilities | null;
  mediaEngine: MediaEngineStatus | null;
  nativeGpuInfo: NativeGpuInfo | null;
  deckLinkStatus: DeckLinkStatus | null;
  deckLinkConfig: DeckLinkConfig;
  deckLinkError: string | null;
  audioDeviceStatus: string | null;

  // Actions
  setActiveTab: (tab: WorkspaceTab) => void;
  setShowName: (name: string) => void;
  newProject: () => void;
  sendTestPatternLive: (pattern: TestPatternType | "black", label: string) => void;
  setCanvasResolution: (width: number, height: number) => void;
  setSelection: (sel: SelectionTarget | null) => void;

  // Playback
  timecodeMode: "cue" | "clip" | "tod" | "freerun";
  timecodeFps: number;
  freerunRunning: boolean;
  freerunStartMs: number;
  setTimecodeMode: (mode: "cue" | "clip" | "tod" | "freerun") => void;
  setTimecodeFps: (fps: number) => void;
  toggleFreerun: () => void;
  resetFreerun: () => void;
  triggerColumn: (columnId: string) => void;
  goNext: () => void;
  goPrev: () => void;
  togglePlay: () => void;
  stopPlayback: () => void;
  killPlayback: () => void;
  setMasterOpacity: (val: number) => void;
  toggleBlackout: () => void;
  toggleFreeze: () => void;
  toggleSafeGuides: () => void;
  toggleCornerPinHandles: () => void;
  setStagePreviewMode: (mode: OutputSignalMode) => void;
  setCueElapsed: (sec: number) => void;
  setActiveVideoTiming: (timeSec: number, durationSec: number) => void;
  seekActiveVideo: (timeSec: number) => void;
  setScrubbing: (scrubbing: boolean) => void;
  publishMasterClock: (videoTime: number, rate: number) => void;
  goToRemaining: (secondsRemaining: number) => void;
  setFps: (fps: number) => void;

  // Layers
  addLayer: () => void;
  removeLayer: (layerId: string) => void;
  updateLayer: (layerId: string, patch: Partial<Layer>) => void;
  resetLayerCornerPin: (layerId: string) => void;

  // Columns / Cues
  addColumn: (name?: string) => void;
  duplicateColumn: (columnId: string) => void;
  removeColumn: (columnId: string) => void;
  updateColumn: (columnId: string, patch: Partial<CueColumn>) => void;
  reorderColumns: (fromId: string, toId: string) => void;

  // Clips
  copiedTransform: Pick<
    ClipItem,
    "scaleMode" | "scaleX" | "scaleY" | "offsetX" | "offsetY" | "rotation" | "crop"
  > | null;
  copiedClip: ClipItem | null;
  setClip: (columnId: string, layerId: string, clip: ClipItem | null) => void;
  updateClip: (columnId: string, layerId: string, patch: Partial<ClipItem>) => void;
  copyClip: (columnId: string, layerId: string) => void;
  pasteClip: (columnId: string, layerId: string) => void;
  moveClip: (
    fromColId: string,
    fromLayerId: string,
    toColId: string,
    toLayerId: string,
    copyOnly?: boolean
  ) => void;
  copyClipTransform: (columnId: string, layerId: string) => void;
  pasteClipTransform: (columnId: string, layerId: string) => void;
  applyTransformToLayer: (columnId: string, layerId: string) => void;
  assignPatternClip: (columnId: string, layerId: string, pattern: TestPatternType, name: string) => void;
  assignCameraClip: (columnId: string, layerId: string) => void;
  assignSolidClip: (columnId: string, layerId: string, color: string) => void;
  assignMediaClip: (
    columnId: string,
    layerId: string,
    media: { name: string; src: string; filePath?: string; kind: "video" | "image" }
  ) => void;
  importDroppedFiles: (
    files: { name: string; src: string; filePath?: string; kind: "video" | "image" }[],
    targetColumnId?: string,
    targetLayerId?: string
  ) => void;

  // Outputs
  refreshMonitors: () => Promise<void>;
  refreshSystemCapabilities: () => Promise<void>;
  addOutput: () => void;
  createKeyFillPair: () => void;
  removeOutput: (outputId: string) => Promise<void>;
  updateOutput: (outputId: string, patch: Partial<OutputConfig>) => void;
  resetOutputCornerPin: (outputId: string) => void;
  applyOutputSlicePreset: (outputId: string, preset: "full" | "leftHalf" | "rightHalf") => void;
  toggleOutputLive: (outputId: string) => Promise<void>;
  toggleAllOutputs: () => Promise<void>;
  flashIdentifyOutputs: () => void;

  // Audio Mixer & Output Routing
  masterVolume: number;
  masterMuted: boolean;
  audioDevices: AudioOutputDevice[];
  selectedAudioDeviceId: string;
  layerAudio: Record<string, LayerAudioConfig>;

  // Blackmagic DeckLink SDI
  updateDeckLinkConfig: (patch: Partial<DeckLinkConfig>) => void;
  toggleDeckLinkOutput: () => Promise<void>;

  // Audio Mixer Actions
  setMasterVolume: (vol: number) => void;
  toggleMasterMute: () => void;
  refreshAudioDevices: () => Promise<void>;
  selectAudioDevice: (deviceId: string) => Promise<void>;
  updateLayerAudio: (layerId: string, patch: Partial<LayerAudioConfig>) => void;

  // OSC
  setOscPortInput: (port: number) => void;
  toggleOscServer: () => Promise<void>;
  handleOscCommand: (address: string, args: unknown[]) => void;

  // Art-Net DMX512
  setArtNetUniverseInput: (u: number) => void;
  setArtNetAddressInput: (a: number) => void;
  toggleArtNetServer: () => Promise<void>;
  handleArtNetDmx: (channels: number[], sender: string) => void;
  sendTestArtNetPacket: (targetIp: string) => Promise<void>;

  // Persistence & Sync
  exportShowData: () => ShowFileData;
  importShowData: (data: ShowFileData) => Promise<void>;
  syncOutputsNow: () => void;
}

const initial = createInitialShow();

// Shared BroadcastChannel for browser-mode multi-window sync
const outputChannel =
  typeof BroadcastChannel !== "undefined"
    ? new BroadcastChannel("free-playback-sync")
    : null;

// Scrub IPC throttling state
let lastScrubSyncMs = 0;
let scrubSyncTimer: ReturnType<typeof setTimeout> | null = null;

// Undo / Redo snapshot stacks (max 50 entries, coalesces rapid slider drags)
const MAX_UNDO = 50;
let undoPast: UndoSnapshot[] = [];
let undoFuture: UndoSnapshot[] = [];
let lastUndoPushMs = 0;

function takeSnapshot(s: ShowStore): UndoSnapshot {
  return {
    showName: s.showName,
    canvasWidth: s.canvasWidth,
    canvasHeight: s.canvasHeight,
    layers: structuredClone(s.layers),
    columns: structuredClone(s.columns),
    outputs: structuredClone(s.outputs),
  };
}

function recordUndo(s: ShowStore, coalesce = false): { canUndo: boolean; canRedo: boolean } {
  const now = Date.now();
  if (coalesce && undoPast.length > 0 && now - lastUndoPushMs < 450) {
    lastUndoPushMs = now;
    return { canUndo: undoPast.length > 0, canRedo: undoFuture.length > 0 };
  }
  lastUndoPushMs = now;
  undoPast.push(takeSnapshot(s));
  if (undoPast.length > MAX_UNDO) undoPast.shift();
  undoFuture = [];
  return { canUndo: true, canRedo: false };
}

export const useShowStore = create<ShowStore>((set, get) => ({
  showName: "Untitled Live Show",
  canvasWidth: 1920,
  canvasHeight: 1080,
  activeTab: "dashboard",
  layers: initial.layers,
  columns: initial.columns,
  activeColumnId: initial.columns[0].id, // Start with a clean empty canvas
  previousColumnId: null,
  transitionStartedAt: 0,
  columnTriggerSeq: 0,
  selection: {
    type: "column",
    columnId: initial.columns[0].id,
  },

  previewMode: false,
  previewColumnId: null,
  canUndo: false,
  canRedo: false,

  copiedTransform: null,
  copiedClip: null,
  isPlaying: false,
  playbackKilled: false,
  timecodeMode: "cue",
  timecodeFps: 30,
  freerunRunning: false,
  freerunStartMs: Date.now(),
  cueStartTimeMs: Date.now(),
  cueElapsedSec: 0,
  activeVideoTime: 0,
  activeVideoDuration: 60,
  seekRequest: null,
  isScrubbing: false,
  masterClock: null,
  masterOpacity: 1,
  blackout: false,
  freeze: false,
  showSafeGuides: false,
  showCornerPinHandles: false,
  stagePreviewMode: "standard",
  fps: 60,

  monitors: [],
  outputs: initial.outputs,
  outputActiveCount: 0,

  oscStatus: { running: false, port: 8000, lastMessage: null },
  oscPortInput: 8000,
  oscLog: [],

  artNetStatus: {
    running: false,
    port: 6454,
    universe: 0,
    startAddress: 1,
    packetsReceived: 0,
    lastSender: null,
    dmxPreview: new Array(32).fill(0),
  },
  artNetUniverseInput: 0,
  artNetAddressInput: 1,
  lastDmxCueChannel: 0,

  videoIo: null,
  mediaEngine: null,
  nativeGpuInfo: null,
  deckLinkStatus: null,
  deckLinkConfig: {
    deviceName: "DeckLink Duo 2 (1) — SDI Fill + Key Pair",
    format: "1080p59.94",
    pixelFormat: "uyvy422",
    keyMode: "external",
    audioChannels: 2,
  },
  deckLinkError: null,
  audioDeviceStatus: null,

  masterVolume: 1.0,
  masterMuted: false,
  audioDevices: [{ deviceId: "default", label: "System Default Audio Output" }],
  selectedAudioDeviceId: "default",
  layerAudio: {},

  setActiveTab: (activeTab) => set({ activeTab }),
  setShowName: (showName) => set({ showName }),
  newProject: () => {
    const colId = uid("col");
    const layers: Layer[] = [
      {
        id: "layer-bg",
        name: "Layer 1",
        opacity: 1,
        muted: false,
        solo: false,
        blendMode: "normal",
        cornerPin: structuredClone(DEFAULT_CORNER_PIN),
        locked: false,
        color: "#06b6d4",
      },
      {
        id: "layer-mid",
        name: "Layer 2",
        opacity: 1,
        muted: false,
        solo: false,
        blendMode: "normal",
        cornerPin: structuredClone(DEFAULT_CORNER_PIN),
        locked: false,
        color: "#a855f7",
      },
      {
        id: "layer-fx",
        name: "Layer 3",
        opacity: 1,
        muted: false,
        solo: false,
        blendMode: "normal",
        cornerPin: structuredClone(DEFAULT_CORNER_PIN),
        locked: false,
        color: "#10b981",
      },
    ];
    const columns: CueColumn[] = [
      {
        id: colId,
        number: "01",
        name: "Cue 1",
        color: "#0ea5e9",
        transition: "fade",
        transitionDuration: 0.6,
        autoFollow: false,
        autoFollowDelay: 0,
        autoFollowTargetId: null,
        notes: "",
        clips: {},
      },
    ];
    undoPast = [];
    undoFuture = [];
    set({
      showName: "New Live Show",
      canvasWidth: 1920,
      canvasHeight: 1080,
      layers,
      columns,
      activeColumnId: colId,
      previousColumnId: null,
      previewColumnId: null,
      selection: { type: "column", columnId: colId },
      isPlaying: false,
      playbackKilled: false,
      canUndo: false,
      canRedo: false,
      cueStartTimeMs: Date.now(),
      cueElapsedSec: 0,
      activeVideoTime: 0,
      activeVideoDuration: 60,
      blackout: false,
      freeze: false,
    });
    get().syncOutputsNow();
  },
  sendTestPatternLive: (pattern, label) => {
    const s = get();
    const targetLayerId = s.layers[0]?.id || "layer-bg";
    let testCol = s.columns.find((c) => c.id === "col-test-pattern");
    const clip =
      pattern === "black"
        ? makeClip({ name: "Solid Black", kind: "solid", solidColor: "#000000", duration: 60 })
        : makeClip({ name: label, kind: "pattern", pattern, duration: 60 });

    if (testCol) {
      set((state) => ({
        columns: state.columns.map((c) =>
          c.id === "col-test-pattern"
            ? { ...c, name: label, clips: { [targetLayerId]: clip } }
            : c
        ),
        activeColumnId: "col-test-pattern",
        previousColumnId: state.activeColumnId !== "col-test-pattern" ? state.activeColumnId : state.previousColumnId,
        transitionStartedAt: performance.now(),
        columnTriggerSeq: state.columnTriggerSeq + 1,
        isPlaying: true,
        playbackKilled: false,
        previewColumnId: null,
        cueStartTimeMs: Date.now(),
        cueElapsedSec: 0,
        blackout: false,
        freeze: false,
      }));
    } else {
      const newCol: CueColumn = {
        id: "col-test-pattern",
        number: String(s.columns.length + 1).padStart(2, "0"),
        name: label,
        color: "#06b6d4",
        transition: "cut",
        transitionDuration: 0.2,
        autoFollow: false,
        autoFollowDelay: 0,
        autoFollowTargetId: null,
        notes: "Generated from Outputs & I/O Test Pattern tool",
        clips: { [targetLayerId]: clip },
      };
      set((state) => ({
        columns: [...state.columns, newCol],
        activeColumnId: newCol.id,
        previousColumnId: state.activeColumnId,
        transitionStartedAt: performance.now(),
        columnTriggerSeq: state.columnTriggerSeq + 1,
        isPlaying: true,
        playbackKilled: false,
        previewColumnId: null,
        cueStartTimeMs: Date.now(),
        cueElapsedSec: 0,
        blackout: false,
        freeze: false,
      }));
    }
    get().syncOutputsNow();
  },
  setCanvasResolution: (width, height) => {
    const w = Math.max(256, Math.min(8192, Math.round(width)));
    const h = Math.max(256, Math.min(8192, Math.round(height)));
    const hist = recordUndo(get());
    set({ canvasWidth: w, canvasHeight: h, ...hist });
    get().syncOutputsNow();
  },
  setSelection: (selection) => set({ selection }),
  setStagePreviewMode: (stagePreviewMode) => set({ stagePreviewMode }),

  togglePreviewMode: () =>
    set((s) => ({
      previewMode: !s.previewMode,
      previewColumnId: !s.previewMode ? s.previewColumnId : null,
    })),
  setPreviewColumn: (columnId) =>
    set({
      previewColumnId: columnId,
      selection: columnId ? { type: "column", columnId } : get().selection,
    }),
  takePreviewLive: () => {
    const { previewColumnId, triggerColumn } = get();
    if (previewColumnId) {
      triggerColumn(previewColumnId);
    }
  },

  undo: () => {
    if (undoPast.length === 0) return;
    const current = takeSnapshot(get());
    const prev = undoPast.pop()!;
    undoFuture.push(current);
    if (undoFuture.length > MAX_UNDO) undoFuture.shift();
    set((s) => ({
      showName: prev.showName,
      canvasWidth: prev.canvasWidth,
      canvasHeight: prev.canvasHeight,
      layers: prev.layers,
      columns: prev.columns,
      outputs: prev.outputs,
      activeColumnId: prev.columns.some((c) => c.id === s.activeColumnId)
        ? s.activeColumnId
        : prev.columns[0]?.id || "",
      canUndo: undoPast.length > 0,
      canRedo: undoFuture.length > 0,
    }));
    get().syncOutputsNow();
  },

  redo: () => {
    if (undoFuture.length === 0) return;
    const current = takeSnapshot(get());
    const next = undoFuture.pop()!;
    undoPast.push(current);
    if (undoPast.length > MAX_UNDO) undoPast.shift();
    set((s) => ({
      showName: next.showName,
      canvasWidth: next.canvasWidth,
      canvasHeight: next.canvasHeight,
      layers: next.layers,
      columns: next.columns,
      outputs: next.outputs,
      activeColumnId: next.columns.some((c) => c.id === s.activeColumnId)
        ? s.activeColumnId
        : next.columns[0]?.id || "",
      canUndo: undoPast.length > 0,
      canRedo: undoFuture.length > 0,
    }));
    get().syncOutputsNow();
  },

  setTimecodeMode: (timecodeMode) => set({ timecodeMode }),
  setTimecodeFps: (timecodeFps) => set({ timecodeFps }),
  toggleFreerun: () =>
    set((s) => ({
      freerunRunning: !s.freerunRunning,
      freerunStartMs: !s.freerunRunning ? Date.now() : s.freerunStartMs,
    })),
  resetFreerun: () => set({ freerunStartMs: Date.now() }),

  triggerColumn: (columnId) => {
    const state = get();
    const exists = state.columns.some((c) => c.id === columnId);
    if (!exists) return;
    const isRestart = state.activeColumnId === columnId;
    set({
      previousColumnId: isRestart ? null : state.activeColumnId,
      activeColumnId: columnId,
      previewColumnId: null,
      transitionStartedAt: performance.now(),
      columnTriggerSeq: state.columnTriggerSeq + 1,
      isPlaying: true,
      playbackKilled: false,
      cueStartTimeMs: Date.now(),
      cueElapsedSec: 0,
      activeVideoTime: 0,
      seekRequest: { seq: (state.seekRequest?.seq ?? 0) + 1, timeSec: 0 },
      masterClock: null,
    });
    get().syncOutputsNow();
  },

  goNext: () => {
    const { columns, activeColumnId, triggerColumn } = get();
    if (columns.length === 0) return;
    const idx = columns.findIndex((c) => c.id === activeColumnId);
    const next = columns[(idx + 1) % columns.length];
    triggerColumn(next.id);
  },

  goPrev: () => {
    const { columns, activeColumnId, triggerColumn } = get();
    if (columns.length === 0) return;
    const idx = columns.findIndex((c) => c.id === activeColumnId);
    const prev = columns[(idx - 1 + columns.length) % columns.length];
    triggerColumn(prev.id);
  },

  togglePlay: () => {
    set((s) => {
      const nextPlaying = !s.isPlaying;
      return {
        isPlaying: nextPlaying,
        playbackKilled: nextPlaying ? false : s.playbackKilled,
      };
    });
    get().syncOutputsNow();
  },

  stopPlayback: () => {
    set((s) => ({
      isPlaying: false,
      cueElapsedSec: 0,
      activeVideoTime: 0,
      seekRequest: { seq: (s.seekRequest?.seq ?? 0) + 1, timeSec: 0 },
      masterClock: null,
    }));
    get().syncOutputsNow();
  },

  killPlayback: () => {
    set((s) => ({
      isPlaying: false,
      playbackKilled: true,
      cueElapsedSec: 0,
      activeVideoTime: 0,
      seekRequest: { seq: (s.seekRequest?.seq ?? 0) + 1, timeSec: 0 },
      masterClock: null,
      previewColumnId: null,
    }));
    get().syncOutputsNow();
  },

  setMasterOpacity: (val) => {
    set({ masterOpacity: Math.max(0, Math.min(1, val)) });
    get().syncOutputsNow();
  },

  toggleBlackout: () => {
    set((s) => ({ blackout: !s.blackout }));
    get().syncOutputsNow();
  },

  toggleFreeze: () => {
    set((s) => ({ freeze: !s.freeze }));
    get().syncOutputsNow();
  },

  toggleSafeGuides: () => set((s) => ({ showSafeGuides: !s.showSafeGuides })),
  toggleCornerPinHandles: () => set((s) => ({ showCornerPinHandles: !s.showCornerPinHandles })),
  setCueElapsed: (cueElapsedSec) => set({ cueElapsedSec }),
  setActiveVideoTiming: (activeVideoTime, activeVideoDuration) =>
    set({ activeVideoTime, activeVideoDuration }),
  seekActiveVideo: (timeSec) => {
    const clamped = Math.max(0, timeSec);
    set((s) => ({
      activeVideoTime: clamped,
      cueElapsedSec: clamped,
      cueStartTimeMs: Date.now() - clamped * 1000,
      seekRequest: { seq: (s.seekRequest?.seq ?? 0) + 1, timeSec: clamped },
      masterClock: null,
    }));
    if (!get().isScrubbing) {
      get().syncOutputsNow();
      return;
    }
    // While scrubbing, coalesce output IPC to ~15Hz (trailing edge guaranteed)
    const now = performance.now();
    if (now - lastScrubSyncMs >= 66) {
      lastScrubSyncMs = now;
      get().syncOutputsNow();
    } else if (!scrubSyncTimer) {
      scrubSyncTimer = setTimeout(() => {
        scrubSyncTimer = null;
        lastScrubSyncMs = performance.now();
        get().syncOutputsNow();
      }, 66);
    }
  },
  setScrubbing: (scrubbing) => {
    if (get().isScrubbing === scrubbing) return;
    set({ isScrubbing: scrubbing });
    if (!scrubbing) {
      if (scrubSyncTimer) {
        clearTimeout(scrubSyncTimer);
        scrubSyncTimer = null;
      }
      // Issue one final authoritative seek so audio + video + outputs re-lock together
      const t = get().activeVideoTime;
      get().seekActiveVideo(t);
    } else {
      get().syncOutputsNow();
    }
  },
  publishMasterClock: (videoTime, rate) => {
    set({ masterClock: { videoTime, wallMs: Date.now(), rate } });
    get().syncOutputsNow();
  },
  goToRemaining: (secondsRemaining) => {
    const s = get();
    const activeCol = s.columns.find((c) => c.id === s.activeColumnId);
    let inPt = 0;
    let outPt = Math.max(0.1, s.activeVideoDuration || 60);
    if (activeCol) {
      for (const l of s.layers) {
        const clip = activeCol.clips[l.id];
        if (clip && clip.kind !== "empty") {
          inPt = Math.min(outPt, clip.inPoint || 0);
          if (clip.outPoint > inPt) {
            outPt = Math.min(outPt, clip.outPoint);
          }
          if (clip.kind === "video") break;
        }
      }
    }
    const target = Math.max(inPt, outPt - secondsRemaining);
    s.seekActiveVideo(target);
  },
  setFps: (fps) => set({ fps }),

  addLayer: () => {
    const palette = ["#06b6d4", "#a855f7", "#10b981", "#f59e0b", "#f43f5e", "#3b82f6"];
    set((s) => {
      const hist = recordUndo(s);
      const idx = s.layers.length + 1;
      const newLayer: Layer = {
        id: uid("layer"),
        name: `Layer ${idx}`,
        opacity: 1,
        muted: false,
        solo: false,
        blendMode: "normal",
        cornerPin: structuredClone(DEFAULT_CORNER_PIN),
        locked: false,
        color: palette[(idx - 1) % palette.length],
      };
      return { ...hist, layers: [...s.layers, newLayer] };
    });
    get().syncOutputsNow();
  },

  removeLayer: (layerId) => {
    set((s) => {
      if (s.layers.length <= 1) return s;
      const hist = recordUndo(s);
      return {
        ...hist,
        layers: s.layers.filter((l) => l.id !== layerId),
        columns: s.columns.map((c) => {
          const nextClips = { ...c.clips };
          delete nextClips[layerId];
          return { ...c, clips: nextClips };
        }),
      };
    });
    get().syncOutputsNow();
  },

  updateLayer: (layerId, patch) => {
    set((s) => ({
      ...recordUndo(s, true),
      layers: s.layers.map((l) => (l.id === layerId ? { ...l, ...patch } : l)),
    }));
    get().syncOutputsNow();
  },

  resetLayerCornerPin: (layerId) => {
    get().updateLayer(layerId, { cornerPin: structuredClone(DEFAULT_CORNER_PIN) });
  },

  addColumn: (name) => {
    const palette = ["#0ea5e9", "#8b5cf6", "#ec4899", "#10b981", "#f59e0b", "#6366f1"];
    set((s) => {
      const hist = recordUndo(s);
      const num = s.columns.length + 1;
      const newCol: CueColumn = {
        id: uid("col"),
        number: String(num).padStart(2, "0"),
        name: name || `Cue ${num}`,
        color: palette[(num - 1) % palette.length],
        transition: "fade",
        transitionDuration: 0.8,
        autoFollow: false,
        autoFollowDelay: 0,
        autoFollowTargetId: null,
        notes: "",
        clips: {},
      };
      return { ...hist, columns: [...s.columns, newCol] };
    });
    get().syncOutputsNow();
  },

  duplicateColumn: (columnId) => {
    set((s) => {
      const src = s.columns.find((c) => c.id === columnId);
      if (!src) return s;
      const hist = recordUndo(s);
      const copyClips: Record<string, ClipItem> = {};
      for (const [lid, clip] of Object.entries(src.clips)) {
        copyClips[lid] = { ...structuredClone(clip), id: uid("clip") };
      }
      const nextCols = [...s.columns];
      const idx = nextCols.findIndex((c) => c.id === columnId);
      const dup: CueColumn = {
        ...structuredClone(src),
        id: uid("col"),
        name: `${src.name} (Copy)`,
        clips: copyClips,
      };
      nextCols.splice(idx + 1, 0, dup);
      return {
        ...hist,
        columns: nextCols.map((c, i) => ({ ...c, number: String(i + 1).padStart(2, "0") })),
      };
    });
    get().syncOutputsNow();
  },

  removeColumn: (columnId) => {
    set((s) => {
      if (s.columns.length <= 1) return s;
      const hist = recordUndo(s);
      const remaining = s.columns
        .filter((c) => c.id !== columnId)
        .map((c, i) => ({ ...c, number: String(i + 1).padStart(2, "0") }));
      return {
        ...hist,
        columns: remaining,
        activeColumnId:
          s.activeColumnId === columnId ? remaining[0].id : s.activeColumnId,
      };
    });
    get().syncOutputsNow();
  },

  updateColumn: (columnId, patch) => {
    set((s) => ({
      ...recordUndo(s, true),
      columns: s.columns.map((c) => (c.id === columnId ? { ...c, ...patch } : c)),
    }));
    get().syncOutputsNow();
  },

  reorderColumns: (fromId, toId) => {
    if (fromId === toId) return;
    set((s) => {
      const fromIdx = s.columns.findIndex((c) => c.id === fromId);
      const toIdx = s.columns.findIndex((c) => c.id === toId);
      if (fromIdx === -1 || toIdx === -1) return s;
      const hist = recordUndo(s);
      const next = [...s.columns];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return {
        ...hist,
        columns: next.map((c, idx) => ({
          ...c,
          number: String(idx + 1).padStart(2, "0"),
        })),
      };
    });
    get().syncOutputsNow();
  },

  setClip: (columnId, layerId, clip) => {
    set((s) => ({
      ...recordUndo(s),
      columns: s.columns.map((c) => {
        if (c.id !== columnId) return c;
        const nextClips = { ...c.clips };
        if (!clip) {
          delete nextClips[layerId];
        } else {
          nextClips[layerId] = clip;
        }
        return { ...c, clips: nextClips };
      }),
    }));
    get().syncOutputsNow();
  },

  updateClip: (columnId, layerId, patch) => {
    set((s) => ({
      ...recordUndo(s, true),
      columns: s.columns.map((c) => {
        if (c.id !== columnId) return c;
        const existing = c.clips[layerId];
        if (!existing) return c;
        return {
          ...c,
          clips: {
            ...c.clips,
            [layerId]: { ...existing, ...patch },
          },
        };
      }),
    }));
    get().syncOutputsNow();
  },

  copyClip: (columnId, layerId) => {
    const clip = get().columns.find((c) => c.id === columnId)?.clips[layerId];
    if (!clip) return;
    set({ copiedClip: structuredClone(clip) });
  },

  pasteClip: (columnId, layerId) => {
    const clip = get().copiedClip;
    if (!clip) return;
    const cloned: ClipItem = {
      ...structuredClone(clip),
      id: uid("clip"),
    };
    get().setClip(columnId, layerId, cloned);
    set({ selection: { type: "clip", columnId, layerId } });
  },

  moveClip: (fromColId, fromLayerId, toColId, toLayerId, copyOnly = false) => {
    if (fromColId === toColId && fromLayerId === toLayerId) return;
    const srcClip = get().columns.find((c) => c.id === fromColId)?.clips[fromLayerId];
    if (!srcClip) return;
    const cloned: ClipItem = {
      ...structuredClone(srcClip),
      id: copyOnly ? uid("clip") : srcClip.id,
    };
    set((s) => ({
      ...recordUndo(s),
      columns: s.columns.map((c) => {
        let nextClips = c.clips;
        if (!copyOnly && c.id === fromColId) {
          const copy = { ...nextClips };
          delete copy[fromLayerId];
          nextClips = copy;
        }
        if (c.id === toColId) {
          nextClips = { ...nextClips, [toLayerId]: cloned };
        }
        return nextClips === c.clips ? c : { ...c, clips: nextClips };
      }),
      selection: { type: "clip", columnId: toColId, layerId: toLayerId },
    }));
    get().syncOutputsNow();
  },

  copyClipTransform: (columnId, layerId) => {
    const clip = get().columns.find((c) => c.id === columnId)?.clips[layerId];
    if (!clip) return;
    set({
      copiedTransform: {
        scaleMode: clip.scaleMode ?? "fit",
        scaleX: clip.scaleX,
        scaleY: clip.scaleY,
        offsetX: clip.offsetX,
        offsetY: clip.offsetY,
        rotation: clip.rotation,
        crop: clip.crop ? { ...clip.crop } : { left: 0, right: 0, top: 0, bottom: 0 },
      },
    });
  },

  pasteClipTransform: (columnId, layerId) => {
    const t = get().copiedTransform;
    if (!t) return;
    get().updateClip(columnId, layerId, {
      scaleMode: t.scaleMode,
      scaleX: t.scaleX,
      scaleY: t.scaleY,
      offsetX: t.offsetX,
      offsetY: t.offsetY,
      rotation: t.rotation,
      crop: t.crop ? { ...t.crop } : { left: 0, right: 0, top: 0, bottom: 0 },
    });
  },

  applyTransformToLayer: (columnId, layerId) => {
    const source = get().columns.find((c) => c.id === columnId)?.clips[layerId];
    if (!source) return;
    const patch = {
      scaleMode: source.scaleMode ?? "fit",
      scaleX: source.scaleX,
      scaleY: source.scaleY,
      offsetX: source.offsetX,
      offsetY: source.offsetY,
      rotation: source.rotation,
      crop: source.crop ? { ...source.crop } : { left: 0, right: 0, top: 0, bottom: 0 },
    };
    set((s) => ({
      columns: s.columns.map((c) => {
        const existing = c.clips[layerId];
        if (!existing) return c;
        return {
          ...c,
          clips: { ...c.clips, [layerId]: { ...existing, ...patch } },
        };
      }),
    }));
    get().syncOutputsNow();
  },

  assignPatternClip: (columnId, layerId, pattern, name) => {
    get().setClip(
      columnId,
      layerId,
      makeClip({ name, kind: "pattern", pattern, duration: 60 })
    );
    set({ selection: { type: "clip", columnId, layerId } });
  },

  assignCameraClip: (columnId, layerId) => {
    get().setClip(
      columnId,
      layerId,
      makeClip({ name: "Live Camera / Capture", kind: "camera", duration: 0 })
    );
    set({ selection: { type: "clip", columnId, layerId } });
  },

  assignSolidClip: (columnId, layerId, color) => {
    get().setClip(
      columnId,
      layerId,
      makeClip({ name: `Solid ${color}`, kind: "solid", solidColor: color, duration: 30 })
    );
    set({ selection: { type: "clip", columnId, layerId } });
  },

  assignMediaClip: (columnId, layerId, media) => {
    const existing = get().columns.find((c) => c.id === columnId)?.clips[layerId];
    get().setClip(
      columnId,
      layerId,
      makeClip({
        name: media.name,
        kind: media.kind,
        src: media.src,
        filePath: media.filePath,
        duration: media.kind === "image" ? 30 : 0,
        scaleMode: existing?.scaleMode ?? "fit",
        scaleX: existing?.scaleX ?? 1,
        scaleY: existing?.scaleY ?? 1,
        offsetX: existing?.offsetX ?? 0,
        offsetY: existing?.offsetY ?? 0,
        rotation: existing?.rotation ?? 0,
        crop: existing?.crop ? { ...existing.crop } : { left: 0, right: 0, top: 0, bottom: 0 },
      })
    );
    set({ selection: { type: "clip", columnId, layerId } });
  },

  importDroppedFiles: (files, targetColumnId, targetLayerId) => {
    if (!files.length) return;
    const state = get();
    const defaultLayerId = targetLayerId || state.layers[0]?.id;
    if (!defaultLayerId) return;

    // If dropped onto a specific cell, assign first file there; any additional files become new cue columns
    let remaining = files;
    if (targetColumnId && targetLayerId) {
      const [first, ...rest] = files;
      state.assignMediaClip(targetColumnId, targetLayerId, first);
      remaining = rest;
    }

    if (remaining.length > 0) {
      const palette = ["#0ea5e9", "#8b5cf6", "#ec4899", "#10b981", "#f59e0b", "#6366f1"];
      set((s) => {
        const nextCols = [...s.columns];
        let lastColId = s.activeColumnId;
        for (const file of remaining) {
          const num = nextCols.length + 1;
          const colId = uid("col");
          lastColId = colId;
          const cleanName = file.name.replace(/\.[^/.]+$/, "");
          nextCols.push({
            id: colId,
            number: String(num).padStart(2, "0"),
            name: cleanName || `Cue ${num}`,
            color: palette[(num - 1) % palette.length],
            transition: "fade",
            transitionDuration: 0.6,
            autoFollow: false,
            autoFollowDelay: 0,
            notes: file.filePath || "",
            clips: {
              [defaultLayerId]: makeClip({
                name: file.name,
                kind: file.kind,
                src: file.src,
                filePath: file.filePath,
                duration: file.kind === "image" ? 30 : 0,
              }),
            },
          });
        }
        return {
          columns: nextCols,
          selection: { type: "clip", columnId: lastColId, layerId: defaultLayerId },
        };
      });
      get().syncOutputsNow();
    }
  },

  refreshMonitors: async () => {
    try {
      const monitors = await listMonitors();
      set({ monitors });
    } catch {
      // Ignore if monitor enumeration fails
    }
  },

  refreshSystemCapabilities: async () => {
    try {
      const [videoIo, mediaEngine, deckLinkStatus, nativeGpuInfo] = await Promise.all([
        getVideoIoCapabilities(),
        getMediaEngineStatus(),
        getDeckLinkStatus(),
        getNativeGpuInfo(),
      ]);
      set((s) => ({
        videoIo,
        mediaEngine,
        deckLinkStatus,
        nativeGpuInfo,
        deckLinkConfig:
          deckLinkStatus.devices.length > 0 &&
          !deckLinkStatus.devices.some((d) => d.name === s.deckLinkConfig.deviceName)
            ? { ...s.deckLinkConfig, deviceName: deckLinkStatus.devices[0].name }
            : s.deckLinkConfig,
      }));
    } catch {
      // Ignore in headless environments
    }
  },

  addOutput: () => {
    set((s) => {
      const idx = s.outputs.length + 1;
      const defaultMonIdx = Math.min(idx, Math.max(0, s.monitors.length - 1));
      const next: OutputConfig = {
        id: uid("out"),
        name: `Output ${idx} • Display ${defaultMonIdx + 1}`,
        monitorIndex: defaultMonIdx,
        enabled: false,
        fullscreen: true,
        alwaysOnTop: true,
        useCustomRect: false,
        customX: 0,
        customY: 0,
        customWidth: s.canvasWidth,
        customHeight: s.canvasHeight,
        outputMode: "standard",
        lumaKeyThreshold: 0,
        cornerPin: structuredClone(DEFAULT_CORNER_PIN),
        slice: structuredClone(DEFAULT_SLICE),
        edgeBlend: structuredClone(DEFAULT_EDGE_BLEND),
        showTestGrid: false,
        identifyOverlay: false,
        brightness: 1,
      };
      return { outputs: [...s.outputs, next] };
    });
  },

  createKeyFillPair: () => {
    set((s) => {
      const fillMon = Math.min(1, Math.max(0, s.monitors.length - 1));
      const keyMon = Math.min(2, Math.max(0, s.monitors.length - 1));
      const fillOut: OutputConfig = {
        id: uid("fill"),
        name: "FILL Output (RGB)",
        monitorIndex: fillMon,
        enabled: false,
        fullscreen: true,
        alwaysOnTop: true,
        useCustomRect: false,
        customX: 0,
        customY: 0,
        customWidth: s.canvasWidth,
        customHeight: s.canvasHeight,
        outputMode: "fill",
        lumaKeyThreshold: 0,
        cornerPin: structuredClone(DEFAULT_CORNER_PIN),
        slice: structuredClone(DEFAULT_SLICE),
        edgeBlend: structuredClone(DEFAULT_EDGE_BLEND),
        showTestGrid: false,
        identifyOverlay: false,
        brightness: 1,
      };
      const keyOut: OutputConfig = {
        id: uid("key"),
        name: "KEY Output (Alpha Matte)",
        monitorIndex: keyMon,
        enabled: false,
        fullscreen: true,
        alwaysOnTop: true,
        useCustomRect: false,
        customX: 0,
        customY: 0,
        customWidth: s.canvasWidth,
        customHeight: s.canvasHeight,
        outputMode: "key",
        lumaKeyThreshold: 0,
        cornerPin: structuredClone(DEFAULT_CORNER_PIN),
        slice: structuredClone(DEFAULT_SLICE),
        edgeBlend: structuredClone(DEFAULT_EDGE_BLEND),
        showTestGrid: false,
        identifyOverlay: false,
        brightness: 1,
      };
      return {
        outputs: [fillOut, keyOut],
        selection: { type: "output", outputId: keyOut.id },
      };
    });
    get().syncOutputsNow();
  },

  updateDeckLinkConfig: (patch) => {
    set((s) => ({
      deckLinkConfig: { ...s.deckLinkConfig, ...patch },
      deckLinkError: null,
    }));
  },

  toggleDeckLinkOutput: async () => {
    const { deckLinkStatus, deckLinkConfig } = get();
    set({ deckLinkError: null });
    try {
      if (deckLinkStatus?.active) {
        const next = await stopDeckLinkOutput();
        set({ deckLinkStatus: next });
      } else {
        const next = await startDeckLinkOutput(deckLinkConfig);
        set({ deckLinkStatus: next });
      }
    } catch (err) {
      set({
        deckLinkError: err instanceof Error ? err.message : String(err),
      });
    }
  },

  setMasterVolume: (vol) => {
    const safe = Math.max(0, Math.min(1.5, vol));
    set({ masterVolume: safe });
    audioEngine.setMaster(safe, get().masterMuted);
  },

  toggleMasterMute: () => {
    const nextMuted = !get().masterMuted;
    set({ masterMuted: nextMuted });
    audioEngine.setMaster(get().masterVolume, nextMuted);
  },

  refreshAudioDevices: async () => {
    const audioDevices = await audioEngine.enumerateOutputDevices();
    set({ audioDevices });
  },

  selectAudioDevice: async (deviceId) => {
    set({ selectedAudioDeviceId: deviceId, audioDeviceStatus: "Switching output..." });
    const res = await audioEngine.setOutputDevice(deviceId);
    set({
      audioDeviceStatus: res.ok ? `Routed: ${res.detail}` : `Routing failed: ${res.detail}`,
    });
  },

  updateLayerAudio: (layerId, patch) => {
    set((s) => {
      const current = s.layerAudio[layerId] || {
        gain: 1,
        pan: 0,
        muted: false,
        solo: false,
        channelMode: "stereo" as const,
      };
      const updated = { ...current, ...patch };
      const nextMap = { ...s.layerAudio, [layerId]: updated };
      const anySolo = Object.values(nextMap).some((c) => c.solo);
      for (const [lid, cfg] of Object.entries(nextMap)) {
        audioEngine.updateLayerAudio(lid, cfg, anySolo);
      }
      return { layerAudio: nextMap };
    });
  },

  removeOutput: async (outputId) => {
    await closeOutputWindow(outputId);
    set((s) => {
      const next = s.outputs.filter((o) => o.id !== outputId);
      return {
        outputs: next,
        outputActiveCount: next.filter((o) => o.enabled).length,
      };
    });
  },

  updateOutput: (outputId, patch) => {
    set((s) => ({
      outputs: s.outputs.map((o) => (o.id === outputId ? { ...o, ...patch } : o)),
    }));
    get().syncOutputsNow();
  },

  resetOutputCornerPin: (outputId) => {
    get().updateOutput(outputId, { cornerPin: structuredClone(DEFAULT_CORNER_PIN) });
  },

  applyOutputSlicePreset: (outputId, preset) => {
    if (preset === "full") {
      get().updateOutput(outputId, {
        slice: { x: 0, y: 0, w: 1, h: 1 },
        edgeBlend: { left: 0, right: 0, top: 0, bottom: 0, gamma: 2.2 },
      });
    } else if (preset === "leftHalf") {
      get().updateOutput(outputId, {
        slice: { x: 0, y: 0, w: 0.55, h: 1 },
        edgeBlend: { left: 0, right: 0.15, top: 0, bottom: 0, gamma: 2.2 },
      });
    } else if (preset === "rightHalf") {
      get().updateOutput(outputId, {
        slice: { x: 0.45, y: 0, w: 0.55, h: 1 },
        edgeBlend: { left: 0.15, right: 0, top: 0, bottom: 0, gamma: 2.2 },
      });
    }
  },

  toggleOutputLive: async (outputId) => {
    const state = get();
    const out = state.outputs.find((o) => o.id === outputId);
    if (!out) return;

    if (out.enabled) {
      await closeOutputWindow(outputId);
      set((s) => {
        const outputs = s.outputs.map((o) =>
          o.id === outputId ? { ...o, enabled: false } : o
        );
        return {
          outputs,
          outputActiveCount: outputs.filter((o) => o.enabled).length,
        };
      });
    } else {
      // Seed Rust OutputSyncState BEFORE spawning the window so frame 1 renders immediately
      get().syncOutputsNow();
      await openOutputWindow({
        outputId: out.id,
        monitorIndex: out.monitorIndex,
        fullscreen: out.fullscreen,
        alwaysOnTop: out.alwaysOnTop,
        title: `Free-Playback — ${out.name}`,
        useCustomRect: out.useCustomRect,
        customX: out.customX,
        customY: out.customY,
        customWidth: out.customWidth,
        customHeight: out.customHeight,
      });
      set((s) => {
        const outputs = s.outputs.map((o) =>
          o.id === outputId ? { ...o, enabled: true } : o
        );
        return {
          outputs,
          outputActiveCount: outputs.filter((o) => o.enabled).length,
        };
      });
      // Give the new output window a moment to mount, then push full state
      setTimeout(() => get().syncOutputsNow(), 400);
      setTimeout(() => get().syncOutputsNow(), 1100);
    }
  },

  toggleAllOutputs: async () => {
    const state = get();
    const anyLive = state.outputs.some((o) => o.enabled);
    if (anyLive) {
      await closeAllOutputs();
      set((s) => ({
        outputs: s.outputs.map((o) => ({ ...o, enabled: false })),
        outputActiveCount: 0,
      }));
    } else {
      for (const out of state.outputs) {
        await get().toggleOutputLive(out.id);
      }
    }
  },

  flashIdentifyOutputs: () => {
    set((s) => ({
      outputs: s.outputs.map((o) => ({ ...o, identifyOverlay: true })),
    }));
    get().syncOutputsNow();
    setTimeout(() => {
      set((s) => ({
        outputs: s.outputs.map((o) => ({ ...o, identifyOverlay: false })),
      }));
      get().syncOutputsNow();
    }, 3000);
  },

  setOscPortInput: (oscPortInput) => set({ oscPortInput }),

  toggleOscServer: async () => {
    const { oscStatus, oscPortInput } = get();
    if (oscStatus.running) {
      const next = await stopOscServer();
      set({ oscStatus: next });
    } else {
      const next = await startOscServer(oscPortInput);
      set({ oscStatus: next });
    }
  },

  handleOscCommand: (address, args) => {
    const state = get();
    const logLine = `${new Date().toLocaleTimeString()}  ${address} ${JSON.stringify(args)}`;
    set((s) => ({
      oscLog: [logLine, ...s.oscLog].slice(0, 25),
      oscStatus: { ...s.oscStatus, lastMessage: address },
    }));

    const norm = address.toLowerCase();
    if (norm === "/cue/go" || norm === "/cue/next") {
      state.goNext();
    } else if (norm === "/cue/prev" || norm === "/cue/previous") {
      state.goPrev();
    } else if (norm.startsWith("/cue/column/")) {
      const num = parseInt(norm.replace("/cue/column/", ""), 10);
      if (!Number.isNaN(num) && num >= 1 && num <= state.columns.length) {
        state.triggerColumn(state.columns[num - 1].id);
      }
    } else if (norm === "/transport/play") {
      if (!state.isPlaying) state.togglePlay();
    } else if (norm === "/transport/pause") {
      if (state.isPlaying) state.togglePlay();
    } else if (norm === "/transport/stop") {
      state.stopPlayback();
    } else if (norm === "/transport/goto30") {
      state.goToRemaining(30);
    } else if (norm === "/transport/goto20") {
      state.goToRemaining(20);
    } else if (norm === "/transport/goto10") {
      state.goToRemaining(10);
    } else if (norm === "/master/blackout") {
      const val = args[0];
      if (typeof val === "number") {
        set({ blackout: val > 0.5 });
        state.syncOutputsNow();
      } else {
        state.toggleBlackout();
      }
    } else if (norm === "/master/opacity" && typeof args[0] === "number") {
      state.setMasterOpacity(args[0]);
    }
  },

  setArtNetUniverseInput: (artNetUniverseInput) => set({ artNetUniverseInput }),
  setArtNetAddressInput: (artNetAddressInput) =>
    set({ artNetAddressInput: Math.max(1, Math.min(505, artNetAddressInput)) }),

  toggleArtNetServer: async () => {
    const { artNetStatus, artNetUniverseInput, artNetAddressInput } = get();
    if (artNetStatus.running) {
      const next = await stopArtNetServer();
      set({ artNetStatus: next });
    } else {
      const next = await startArtNetServer({
        port: 6454,
        universe: artNetUniverseInput,
        startAddress: artNetAddressInput,
      });
      set({ artNetStatus: next });
    }
  },

  handleArtNetDmx: (channels, sender) => {
    const state = get();
    set((s) => ({
      artNetStatus: {
        ...s.artNetStatus,
        packetsReceived: s.artNetStatus.packetsReceived + 1,
        lastSender: sender,
        dmxPreview: channels,
      },
    }));

    if (channels.length < 8) return;
    // 8-Channel Free-Playback DMX Personality:
    // Ch1: Master Opacity, Ch2: Blackout, Ch3: Cue Column #, Ch4: Transport,
    // Ch5..7: Layer 1..3 Opacity, Ch8: Freeze
    const masterVal = channels[0] / 255;
    const blackoutVal = channels[1] > 127;
    const cueNum = channels[2];
    const freezeVal = channels[7] > 127;

    if (Math.abs(state.masterOpacity - masterVal) > 0.01) {
      set({ masterOpacity: masterVal });
    }
    if (state.blackout !== blackoutVal) {
      set({ blackout: blackoutVal });
    }
    if (state.freeze !== freezeVal) {
      set({ freeze: freezeVal });
    }
    if (cueNum >= 1 && cueNum <= state.columns.length && cueNum !== state.lastDmxCueChannel) {
      set({ lastDmxCueChannel: cueNum });
      state.triggerColumn(state.columns[cueNum - 1].id);
    }

    // Update first 3 layers' opacities if changed
    const nextLayers = state.layers.map((l, idx) => {
      if (idx > 2) return l;
      const targetOp = channels[4 + idx] / 255;
      return Math.abs(l.opacity - targetOp) > 0.01 ? { ...l, opacity: targetOp } : l;
    });
    set({ layers: nextLayers });
    get().syncOutputsNow();
  },

  sendTestArtNetPacket: async (targetIp) => {
    const { artNetUniverseInput, masterOpacity, blackout, freeze, layers } = get();
    const channels = new Array(16).fill(0);
    channels[0] = Math.round(masterOpacity * 255);
    channels[1] = blackout ? 255 : 0;
    channels[4] = Math.round((layers[0]?.opacity ?? 1) * 255);
    channels[5] = Math.round((layers[1]?.opacity ?? 1) * 255);
    channels[6] = Math.round((layers[2]?.opacity ?? 1) * 255);
    channels[7] = freeze ? 255 : 0;
    await sendArtNetDmx(targetIp || "127.0.0.1", artNetUniverseInput, channels);
  },

  exportShowData: () => {
    const s = get();
    return {
      version: "0.1.0",
      name: s.showName,
      canvasWidth: s.canvasWidth,
      canvasHeight: s.canvasHeight,
      layers: s.layers,
      columns: s.columns,
      outputs: s.outputs.map((o) => ({ ...o, enabled: false, identifyOverlay: false })),
    };
  },

  importShowData: async (data) => {
    if (!data || !Array.isArray(data.layers) || !Array.isArray(data.columns)) return;
    // Re-hydrate local file paths to fresh asset:// URLs on desktop runtime
    const hydratedColumns = await Promise.all(
      data.columns.map(async (col) => {
        const nextClips: Record<string, ClipItem> = {};
        for (const [lid, clip] of Object.entries(col.clips || {})) {
          if (clip && clip.filePath) {
            const resolved = await resolveMediaSrcForWindow(clip.src, clip.filePath);
            nextClips[lid] = { ...clip, src: resolved || clip.src };
          } else if (clip) {
            nextClips[lid] = clip;
          }
        }
        return { ...col, clips: nextClips };
      })
    );
    undoPast = [];
    undoFuture = [];
    set({
      showName: data.name || "Imported Show",
      canvasWidth: data.canvasWidth || 1920,
      canvasHeight: data.canvasHeight || 1080,
      layers: data.layers,
      columns: hydratedColumns,
      outputs: Array.isArray(data.outputs) && data.outputs.length > 0 ? data.outputs : initial.outputs,
      activeColumnId: hydratedColumns[0]?.id || "",
      previousColumnId: null,
      previewColumnId: null,
      isPlaying: false,
      playbackKilled: false,
      canUndo: false,
      canRedo: false,
      cueElapsedSec: 0,
      activeVideoTime: 0,
    });
    get().syncOutputsNow();
  },

  syncOutputsNow: () => {
    const s = get();
    const payload = {
      canvasWidth: s.canvasWidth,
      canvasHeight: s.canvasHeight,
      layers: s.layers,
      columns: s.columns,
      activeColumnId: s.activeColumnId,
      previousColumnId: s.previousColumnId,
      columnTriggerSeq: s.columnTriggerSeq,
      isPlaying: s.isPlaying,
      playbackKilled: s.playbackKilled,
      masterOpacity: s.masterOpacity,
      blackout: s.blackout,
      freeze: s.freeze,
      outputs: s.outputs,
      cueStartTimeMs: s.cueStartTimeMs,
      seekRequest: s.seekRequest,
      isScrubbing: s.isScrubbing,
      masterClock: s.masterClock,
    };
    outputChannel?.postMessage(payload);
    broadcastOutputState(payload).catch(() => {});
  },
}));
