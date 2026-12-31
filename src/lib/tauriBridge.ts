import type {
  ArtNetStatus,
  DeckLinkConfig,
  DeckLinkStatus,
  MediaEngineStatus,
  MediaProbeResult,
  MonitorInfo,
  OscStatus,
  VideoIoCapabilities,
} from "../types/show";

/**
 * Detects if running inside the Tauri desktop runtime vs. browser preview.
 */
export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

export async function listMonitors(): Promise<MonitorInfo[]> {
  if (isTauriRuntime()) {
    return tauriInvoke<MonitorInfo[]>("list_monitors");
  }
  // Browser preview fallback: simulate a realistic dual-display pro-AV setup
  const w = typeof window !== "undefined" ? window.screen.width : 1920;
  const h = typeof window !== "undefined" ? window.screen.height : 1080;
  return [
    {
      id: "monitor-0",
      index: 0,
      name: "Display 1 — Operator Console (Primary)",
      width: w,
      height: h,
      x: 0,
      y: 0,
      scaleFactor: 1,
      isPrimary: true,
    },
    {
      id: "monitor-1",
      index: 1,
      name: "Display 2 — HDMI Stage LED / Projector",
      width: 1920,
      height: 1080,
      x: w,
      y: 0,
      scaleFactor: 1,
      isPrimary: false,
    },
    {
      id: "monitor-2",
      index: 2,
      name: "Display 3 — DisplayPort Stage Right",
      width: 3840,
      height: 2160,
      x: w + 1920,
      y: 0,
      scaleFactor: 1,
      isPrimary: false,
    },
  ];
}

export interface NativeGpuInfo {
  available: boolean;
  adapterName: string;
  backend: string;
  deviceType: string;
  driver: string;
  activeOutputs: number;
}

export async function getNativeGpuInfo(): Promise<NativeGpuInfo> {
  if (isTauriRuntime()) {
    return tauriInvoke<NativeGpuInfo>("get_native_gpu_info");
  }
  return {
    available: false,
    adapterName: "Browser Preview (Native Rust wgpu DX12/Metal active in desktop app)",
    backend: "WebGL2",
    deviceType: "Browser",
    driver: "",
    activeOutputs: 0,
  };
}

export async function openOutputWindow(req: {
  outputId: string;
  monitorIndex: number;
  fullscreen: boolean;
  alwaysOnTop: boolean;
  title?: string;
  useCustomRect?: boolean;
  customX?: number;
  customY?: number;
  customWidth?: number;
  customHeight?: number;
}): Promise<string> {
  if (isTauriRuntime()) {
    // Prefer Native Rust wgpu DirectX 12 / Metal / Vulkan window (ZERO WebView2 overhead!)
    try {
      return await tauriInvoke<string>("open_native_output", { req });
    } catch {
      // Fallback to WebView2 output window only if no hardware wgpu adapter exists
      return tauriInvoke<string>("open_output_window", { req });
    }
  }
  // Browser preview fallback: open a popup window pointing to output mode
  const url = `${window.location.origin}${window.location.pathname}?mode=output&outputId=${encodeURIComponent(req.outputId)}`;
  window.open(url, `output-${req.outputId}`, "width=1280,height=720,menubar=no,toolbar=no,location=no,status=no");
  return `output-${req.outputId}`;
}

export async function closeOutputWindow(outputId: string): Promise<void> {
  if (isTauriRuntime()) {
    await tauriInvoke<void>("close_native_output", { outputId }).catch(() => {});
    await tauriInvoke<void>("close_output_window", { outputId }).catch(() => {});
  }
}

export async function closeAllOutputs(): Promise<number> {
  if (isTauriRuntime()) {
    const a = await tauriInvoke<number>("close_all_native_outputs").catch(() => 0);
    const b = await tauriInvoke<number>("close_all_outputs").catch(() => 0);
    return a + b;
  }
  return 0;
}

export async function broadcastOutputState(payload: unknown): Promise<void> {
  if (isTauriRuntime()) {
    // Feed native Rust wgpu 60fps render thread directly
    tauriInvoke<void>("update_native_gpu_state", { payload }).catch(() => {});
    await tauriInvoke<void>("broadcast_output_state", { payload }).catch(() => {});
  }
}

export function syncNativeClock(
  videoTime: number,
  rate: number,
  isPlaying: boolean,
  isScrubbing: boolean
): void {
  if (isTauriRuntime()) {
    tauriInvoke<void>("sync_native_clock", {
      videoTime,
      rate,
      isPlaying,
      isScrubbing,
    }).catch(() => {});
  }
}

export async function requestOutputSync(outputId: string): Promise<void> {
  if (isTauriRuntime()) {
    await tauriInvoke<void>("request_output_sync", { outputId });
  }
}

export async function getLatestOutputState<T = unknown>(): Promise<T | null> {
  if (isTauriRuntime()) {
    return tauriInvoke<T | null>("get_latest_output_state");
  }
  return null;
}

export async function resolveMediaSrcForWindow(
  src?: string,
  filePath?: string
): Promise<string | undefined> {
  if (filePath && isTauriRuntime()) {
    const { convertFileSrc } = await import("@tauri-apps/api/core");
    return convertFileSrc(filePath);
  }
  return src;
}

export async function startOscServer(port: number): Promise<OscStatus> {
  if (isTauriRuntime()) {
    return tauriInvoke<OscStatus>("start_osc_server", { port });
  }
  return {
    running: true,
    port,
    lastMessage: "Browser preview mode (native UDP OSC active in desktop app)",
  };
}

export async function stopOscServer(): Promise<OscStatus> {
  if (isTauriRuntime()) {
    return tauriInvoke<OscStatus>("stop_osc_server");
  }
  return { running: false, port: 8000, lastMessage: null };
}

export async function getOscStatus(): Promise<OscStatus> {
  if (isTauriRuntime()) {
    return tauriInvoke<OscStatus>("get_osc_status");
  }
  return { running: false, port: 8000, lastMessage: null };
}

export async function openMediaFileDialog(): Promise<{ name: string; src: string; filePath?: string; kind: "video" | "image" } | null> {
  if (isTauriRuntime()) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const { convertFileSrc } = await import("@tauri-apps/api/core");
    const selected = await open({
      multiple: false,
      filters: [
        {
          name: "Media Files",
          extensions: ["mp4", "mov", "webm", "mkv", "m4v", "png", "jpg", "jpeg", "webp", "gif"],
        },
      ],
    });
    if (!selected || Array.isArray(selected)) return null;
    const filePath = selected;
    const name = filePath.split(/[\\/]/).pop() || "Media";
    const ext = name.split(".").pop()?.toLowerCase() || "";
    const isImage = ["png", "jpg", "jpeg", "webp", "gif"].includes(ext);
    return {
      name,
      src: convertFileSrc(filePath),
      filePath,
      kind: isImage ? "image" : "video",
    };
  }

  // Browser fallback file picker
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "video/*,image/*";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      const url = URL.createObjectURL(file);
      const isImage = file.type.startsWith("image/");
      resolve({
        name: file.name,
        src: url,
        kind: isImage ? "image" : "video",
      });
    };
    input.click();
  });
}

export async function saveShowToDisk(
  jsonString: string,
  defaultName = "show"
): Promise<{ saved: boolean; path?: string; error?: string }> {
  const safeName = (defaultName || "show").replace(/[<>:"/\\|?*]+/g, "_").trim() || "show";
  if (isTauriRuntime()) {
    try {
      const { save } = await import("@tauri-apps/plugin-dialog");
      const filePath = await save({
        defaultPath: `${safeName}.fpb.json`,
        filters: [{ name: "Free-Playback Show", extensions: ["json", "fpb"] }],
      });
      if (!filePath) return { saved: false };
      await tauriInvoke<void>("save_show_file", { path: filePath, contents: jsonString });
      return { saved: true, path: filePath };
    } catch (err) {
      console.error("[saveShowToDisk] Failed:", err);
      return { saved: false, error: String(err) };
    }
  }

  const blob = new Blob([jsonString], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${safeName}.fpb.json`;
  a.click();
  URL.revokeObjectURL(url);
  return { saved: true, path: `${safeName}.fpb.json` };
}

export async function loadShowFromDisk(): Promise<string | null> {
  if (isTauriRuntime()) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const selected = await open({
      multiple: false,
      filters: [{ name: "Free-Playback Show", extensions: ["json", "fpb"] }],
    });
    if (!selected || Array.isArray(selected)) return null;
    return tauriInvoke<string>("read_show_file", { path: selected });
  }

  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,.fpb";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      resolve(await file.text());
    };
    input.click();
  });
}

// --- Art-Net 4 DMX512 ---
export async function startArtNetServer(config: {
  port: number;
  universe: number;
  startAddress: number;
}): Promise<ArtNetStatus> {
  if (isTauriRuntime()) {
    return tauriInvoke<ArtNetStatus>("start_artnet_server", { config });
  }
  return {
    running: true,
    port: config.port,
    universe: config.universe,
    startAddress: config.startAddress,
    packetsReceived: 0,
    lastSender: "Browser preview (native UDP 6454 active in desktop app)",
    dmxPreview: new Array(32).fill(0),
  };
}

export async function stopArtNetServer(): Promise<ArtNetStatus> {
  if (isTauriRuntime()) {
    return tauriInvoke<ArtNetStatus>("stop_artnet_server");
  }
  return {
    running: false,
    port: 6454,
    universe: 0,
    startAddress: 1,
    packetsReceived: 0,
    lastSender: null,
    dmxPreview: new Array(32).fill(0),
  };
}

export async function sendArtNetDmx(
  targetIp: string,
  universe: number,
  channels: number[]
): Promise<void> {
  if (isTauriRuntime()) {
    await tauriInvoke<void>("send_artnet_dmx", { targetIp, universe, channels });
  }
}

// --- NDI / Spout / Syphon Video I/O ---
export async function getVideoIoCapabilities(): Promise<VideoIoCapabilities> {
  if (isTauriRuntime()) {
    return tauriInvoke<VideoIoCapabilities>("get_video_io_capabilities");
  }
  return {
    platform: "Windows 11 / macOS Desktop Ready (WebGL2 Preview)",
    ndiRuntimeDetected: false,
    ndiRuntimePath: null,
    spoutSupported: true,
    syphonSupported: true,
    virtualStreams: [
      {
        id: "ndi-local-1",
        name: "NDI Studio Camera 1 (LAN)",
        protocol: "NDI",
        url: "ndi://STUDIO-PC/Camera-1",
        status: "Standby",
      },
      {
        id: "spout-local-1",
        name: "Spout2 / Syphon • TouchDesigner / OBS",
        protocol: "Spout",
        url: "spout://TouchDesigner/Out1",
        status: "Standby",
      },
    ],
  };
}

// --- Native FFmpeg / FFprobe Media Engine ---
export async function getMediaEngineStatus(): Promise<MediaEngineStatus> {
  if (isTauriRuntime()) {
    return tauriInvoke<MediaEngineStatus>("get_media_engine_status");
  }
  return {
    ffmpegAvailable: false,
    ffprobeAvailable: false,
    ffmpegVersion: null,
    hwAccelEncoders: ["h264_nvenc", "h264_videotoolbox", "hap"],
  };
}

export async function probeMediaFile(filePath: string): Promise<MediaProbeResult | null> {
  if (isTauriRuntime()) {
    return tauriInvoke<MediaProbeResult>("probe_media_file", { filePath });
  }
  return null;
}

export async function transcodeToProxy(inputPath: string): Promise<string | null> {
  if (isTauriRuntime()) {
    return tauriInvoke<string>("transcode_to_proxy", { inputPath });
  }
  return null;
}

// --- Blackmagic DeckLink SDI / HDMI Card Support ---
export async function getDeckLinkStatus(): Promise<DeckLinkStatus> {
  if (isTauriRuntime()) {
    return tauriInvoke<DeckLinkStatus>("get_decklink_status");
  }
  return {
    runtimeDetected: false,
    runtimePath: null,
    ffmpegDecklinkCompiled: false,
    devices: [
      {
        id: "decklink-sim-0",
        index: 0,
        name: "DeckLink Duo 2 (1) — SDI Fill + Key Pair",
        supportsKeyAndFill: true,
        supports4k: false,
        detectedVia: "Preview Mode (Install Desktop Video on Win 11 / macOS)",
      },
      {
        id: "decklink-sim-1",
        index: 1,
        name: "DeckLink 8K Pro (1) — 12G-SDI",
        supportsKeyAndFill: true,
        supports4k: true,
        detectedVia: "Preview Mode (Install Desktop Video on Win 11 / macOS)",
      },
    ],
    active: false,
    activeConfig: {
      deviceName: "DeckLink Duo 2 (1) — SDI Fill + Key Pair",
      format: "1080p59.94",
      pixelFormat: "uyvy422",
      keyMode: "external",
      audioChannels: 2,
    },
    statusMessage: "Standby — Install Blackmagic Desktop Video on Windows 11 / macOS for live SDI",
  };
}

export async function startDeckLinkOutput(config: DeckLinkConfig): Promise<DeckLinkStatus> {
  if (isTauriRuntime()) {
    return tauriInvoke<DeckLinkStatus>("start_decklink_output", { config });
  }
  const current = await getDeckLinkStatus();
  return {
    ...current,
    active: true,
    activeConfig: config,
    statusMessage: `PREVIEW SDI → ${config.deviceName} (${config.format} • Key: ${config.keyMode})`,
  };
}

export async function stopDeckLinkOutput(): Promise<DeckLinkStatus> {
  if (isTauriRuntime()) {
    return tauriInvoke<DeckLinkStatus>("stop_decklink_output");
  }
  const current = await getDeckLinkStatus();
  return {
    ...current,
    active: false,
    statusMessage: "SDI Output Stopped",
  };
}


