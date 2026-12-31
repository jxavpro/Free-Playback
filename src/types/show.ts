export type MediaSourceKind =
  | "video"
  | "image"
  | "pattern"
  | "camera"
  | "solid"
  | "empty";

export type TestPatternType =
  | "smpte"
  | "grid"
  | "alignment"
  | "gradient"
  | "pulse"
  | "timecode"
  | "lowerThird";

export type OutputSignalMode = "standard" | "fill" | "key" | "keyInverted";

export type BlendMode = "normal" | "add" | "multiply" | "screen" | "overlay";

export type TransitionType = "cut" | "fade" | "dipBlack" | "wipeLeft" | "wipeRight";

export type LoopMode = "loop" | "playOncePause" | "playOnceClear" | "autoFollow";

export type ClipScaleMode = "fit" | "fill" | "stretch";

export interface CornerPin {
  tl: [number, number]; // normalized [0..1, 0..1]
  tr: [number, number];
  br: [number, number];
  bl: [number, number];
}

export interface ClipColorGrade {
  brightness: number; // -1 to 1, default 0
  contrast: number;   // 0 to 2, default 1
  saturation: number; // 0 to 2, default 1
  hue?: number;       // -180 to 180 degrees, default 0
  gamma?: number;     // 0.2 to 3.0, default 1
  gain?: number;      // 0 to 2.0 (White Level), default 1
  lift?: number;      // -0.5 to 0.5 (Black Level / Pedestal), default 0
  redGain?: number;   // 0 to 2.0, default 1
  greenGain?: number; // 0 to 2.0, default 1
  blueGain?: number;  // 0 to 2.0, default 1
}

export interface ClipCrop {
  left: number;   // 0 .. 0.49
  right: number;  // 0 .. 0.49
  top: number;    // 0 .. 0.49
  bottom: number; // 0 .. 0.49
}

export interface ClipItem {
  id: string;
  name: string;
  kind: MediaSourceKind;
  src?: string; // URL, blob URL, or Tauri asset URL
  filePath?: string; // Native filesystem path for show persistence
  pattern?: TestPatternType;
  solidColor?: string;
  startTime?: number; // NLE timeline start offset in seconds (default 0)
  inPoint: number; // seconds
  outPoint: number; // seconds (0 = full duration)
  duration: number; // seconds (detected or nominal)
  playbackRate: number; // 0.25 .. 2.0
  volume: number; // 0 .. 1
  loopMode: LoopMode;
  scaleMode?: ClipScaleMode; // "fit" keeps natural aspect ratio (default)
  scaleX: number;
  scaleY: number;
  offsetX: number;
  offsetY: number;
  rotation: number; // degrees
  crop?: ClipCrop;
  colorGrade: ClipColorGrade;
}

export interface Layer {
  id: string;
  name: string;
  opacity: number; // 0 .. 1
  muted: boolean;
  solo: boolean;
  blendMode: BlendMode;
  cornerPin: CornerPin;
  locked: boolean;
  color: string;
  /** Optional OutputConfig.id — automatically routes all clips on this layer into that output's canvas slice */
  targetOutputId?: string | null;
}

export interface CueColumn {
  id: string;
  number: string; // e.g., "01", "02"
  name: string;
  color: string;
  transition: TransitionType;
  transitionDuration: number; // seconds
  autoFollow: boolean;
  autoFollowDelay: number; // seconds
  /** Optional target column ID to jump to when auto-advancing (null/undefined = next column) */
  autoFollowTargetId?: string | null;
  notes: string;
  // Map of layerId -> ClipItem
  clips: Record<string, ClipItem>;
}

export interface MonitorInfo {
  id: string;
  index: number;
  name: string;
  width: number;
  height: number;
  x: number;
  y: number;
  scaleFactor: number;
  isPrimary: boolean;
}

export interface CanvasSlice {
  x: number; // normalized 0..1 start X in master canvas
  y: number; // normalized 0..1 start Y in master canvas
  w: number; // normalized 0..1 width
  h: number; // normalized 0..1 height
}

export interface EdgeBlend {
  left: number;   // 0..0.5 soft-edge feather width
  right: number;  // 0..0.5
  top: number;    // 0..0.5
  bottom: number; // 0..0.5
  gamma: number;  // 1.0..3.0 blend curve gamma (default 2.2)
}

export interface OutputConfig {
  id: string;
  name: string;
  monitorIndex: number;
  enabled: boolean;
  fullscreen: boolean;
  alwaysOnTop: boolean;
  useCustomRect: boolean;
  customX: number;
  customY: number;
  customWidth: number;
  customHeight: number;
  outputMode: OutputSignalMode;
  lumaKeyThreshold: number; // 0 = true alpha channel, >0 = derive key from luminance
  cornerPin: CornerPin;
  slice: CanvasSlice;
  edgeBlend: EdgeBlend;
  showTestGrid: boolean;
  identifyOverlay: boolean;
  brightness: number;
}

export interface DeckLinkDeviceInfo {
  id: string;
  index: number;
  name: string;
  supportsKeyAndFill: boolean;
  supports4k: boolean;
  detectedVia: string;
}

export interface DeckLinkConfig {
  deviceName: string;
  format: string;
  pixelFormat: string;
  keyMode: "off" | "external" | "internal";
  audioChannels: number;
  /** Optional OutputConfig.id whose canvas slice DeckLink mirrors (null = Full Canvas) */
  sourceOutputId?: string | null;
  /** Custom canvas slice for DeckLink SDI output */
  slice?: CanvasSlice;
  /** Optional path to a custom FFmpeg binary compiled with --enable-decklink */
  customFfmpegPath?: string;
}

export interface DeckLinkStatus {
  runtimeDetected: boolean;
  runtimePath: string | null;
  ffmpegDecklinkCompiled: boolean;
  devices: DeckLinkDeviceInfo[];
  active: boolean;
  activeConfig: DeckLinkConfig;
  statusMessage: string;
}

export interface OscStatus {
  running: boolean;
  port: number;
  lastMessage: string | null;
}

export interface ArtNetStatus {
  running: boolean;
  port: number;
  universe: number;
  startAddress: number;
  packetsReceived: number;
  lastSender: string | null;
  dmxPreview: number[];
}

export interface NetworkVideoSource {
  id: string;
  name: string;
  protocol: string;
  url: string;
  status: string;
}

export interface VideoIoCapabilities {
  platform: string;
  ndiRuntimeDetected: boolean;
  ndiRuntimePath: string | null;
  spoutSupported: boolean;
  syphonSupported: boolean;
  virtualStreams: NetworkVideoSource[];
}

export interface MediaEngineStatus {
  ffmpegAvailable: boolean;
  ffprobeAvailable: boolean;
  ffmpegVersion: string | null;
  hwAccelEncoders: string[];
}

export interface MediaProbeResult {
  filePath: string;
  formatName: string;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  videoCodec: string;
  audioCodec: string | null;
  bitrateKbps: number;
}

export interface TransportState {
  isPlaying: boolean;
  currentTime: number; // seconds of active cue
  duration: number; // seconds of active cue
  fps: number;
  masterOpacity: number; // 0 .. 1
  blackout: boolean;
  freeze: boolean;
  transitionProgress: number; // 0..1 when transitioning
}

export type WorkspaceTab = "dashboard" | "cuelist" | "audio" | "outputs";

export interface ShowFileData {
  version: string;
  name: string;
  canvasWidth?: number;
  canvasHeight?: number;
  layers: Layer[];
  columns: CueColumn[];
  outputs: OutputConfig[];
}

export const DEFAULT_CORNER_PIN: CornerPin = {
  tl: [0, 0],
  tr: [1, 0],
  br: [1, 1],
  bl: [0, 1],
};

export const DEFAULT_SLICE: CanvasSlice = {
  x: 0,
  y: 0,
  w: 1,
  h: 1,
};

export const DEFAULT_EDGE_BLEND: EdgeBlend = {
  left: 0,
  right: 0,
  top: 0,
  bottom: 0,
  gamma: 2.2,
};

export const DEFAULT_COLOR_GRADE: ClipColorGrade = {
  brightness: 0,
  contrast: 1,
  saturation: 1,
};
