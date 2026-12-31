import type { ClipItem, TestPatternType } from "../types/show";
import { audioEngine } from "./AudioEngine";

export function formatTimecode(seconds: number, fps = 30): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const frames = Math.floor((safe - Math.floor(safe)) * fps);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(hrs)}:${pad(mins)}:${pad(secs)}:${pad(frames)}`;
}

export function formatClockShort(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${tenths}`;
}

interface PatternCanvasEntry {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  lastRenderMs: number;
  lastSolidColor?: string;
}

function shouldSetCrossOrigin(url: string): boolean {
  // blob: and data: URLs are same-origin already.
  // Tauri v2's http://asset.localhost / https://asset.localhost IS cross-origin
  // from http://tauri.localhost! Without crossOrigin="anonymous", WebView2 taints
  // the <video>, causing BOTH gl.texImage2D (BLACK SCREEN) AND Web Audio
  // createMediaElementSource (COMPLETE SILENCE) to fail silently.
  if (url.startsWith("blob:") || url.startsWith("data:")) {
    return false;
  }
  return (
    url.startsWith("asset:") ||
    url.startsWith("http://") ||
    url.startsWith("https://")
  );
}

/**
 * MediaPool owns decoded HTMLVideoElements, HTMLImageElements, live camera streams,
 * and throttled procedural test pattern canvases for smooth 60fps GPU upload.
 */
export class MediaPool {
  private videos = new Map<string, HTMLVideoElement>();
  private videoFrameCounters = new WeakMap<HTMLVideoElement, number>();
  private images = new Map<string, HTMLImageElement>();
  private patterns = new Map<string, PatternCanvasEntry>();
  private cameraVideo: HTMLVideoElement | null = null;
  private cameraStream: MediaStream | null = null;
  private cameraInitializing = false;
  private isOutputWindow: boolean;
  /** Latest requested seek target per video while a seek is already in flight */
  private pendingSeeks = new WeakMap<HTMLVideoElement, number>();
  /** True while the operator drags the timeline: hold playback + mute to avoid A/V drift */
  private scrubbing = false;

  constructor(opts?: { isOutputWindow?: boolean }) {
    this.isOutputWindow = !!opts?.isOutputWindow;
  }

  setScrubbing(scrubbing: boolean) {
    if (this.scrubbing === scrubbing) return;
    this.scrubbing = scrubbing;
    if (scrubbing) {
      for (const v of this.videos.values()) {
        if (!v.paused) v.pause();
      }
    }
  }

  /**
   * Coalesced seek: never stack multiple in-flight seeks on one element.
   * Chromium/WebView2 drifts the audio renderer from video when currentTime is
   * hammered while a previous seek is pending; we keep only the latest target
   * and apply it on the next "seeked" event.
   */
  private requestSeek(video: HTMLVideoElement, timeSec: number) {
    const dur = Number.isFinite(video.duration) ? video.duration : Infinity;
    const target = Math.max(0, Math.min(dur, timeSec));
    if (video.seeking) {
      this.pendingSeeks.set(video, target);
      return;
    }
    this.pendingSeeks.delete(video);
    if (Math.abs(video.currentTime - target) > 0.001) {
      video.currentTime = target;
    }
  }

  private flushPendingSeek(video: HTMLVideoElement) {
    const pending = this.pendingSeeks.get(video);
    if (pending === undefined) return;
    this.pendingSeeks.delete(video);
    video.currentTime = pending;
  }

  /** Gently correct a playing video toward an expected master time (output windows). */
  syncClipToClock(clip: ClipItem, expectedTime: number, masterRate: number) {
    const video = this.getVideoForClip(clip);
    if (!video || video.paused || video.seeking || !Number.isFinite(video.duration)) return;
    const base = Math.max(0.25, Math.min(2, masterRate || 1));
    const drift = expectedTime - video.currentTime;
    if (Math.abs(drift) > 0.25) {
      this.requestSeek(video, expectedTime);
      video.playbackRate = base;
    } else if (Math.abs(drift) > 0.03) {
      // Nudge playback rate up to ±5% to converge smoothly without a visible jump
      video.playbackRate = base * (1 + Math.max(-0.05, Math.min(0.05, drift * 0.5)));
    } else if (video.playbackRate !== base) {
      video.playbackRate = base;
    }
  }

  private hookVideoFrameCallback(video: HTMLVideoElement) {
    const v = video as HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: () => void) => number;
    };
    if (typeof v.requestVideoFrameCallback !== "function") return;
    const onFrame = () => {
      const next = (this.videoFrameCounters.get(video) ?? 0) + 1;
      this.videoFrameCounters.set(video, next);
      v.requestVideoFrameCallback?.(onFrame);
    };
    v.requestVideoFrameCallback(onFrame);
  }

  getVideoFrameId(source: TexImageSource | null): number | undefined {
    if (source instanceof HTMLVideoElement) {
      return this.videoFrameCounters.get(source);
    }
    return undefined;
  }

  getSourceElement(
    clip: ClipItem,
    timeSec: number,
    isPlaying: boolean,
    masterTimecode: string,
    layerId = "layer-bg"
  ): TexImageSource | null {
    if (clip.kind === "empty") return null;

    if (clip.kind === "video" && clip.src) {
      return this.getOrCreateVideo(clip, isPlaying, layerId);
    }

    if (clip.kind === "image" && clip.src) {
      return this.getOrCreateImage(clip);
    }

    if (clip.kind === "camera") {
      return this.getOrCreateCamera();
    }

    if (clip.kind === "solid") {
      return this.renderSolid(clip.id, clip.solidColor || "#000000");
    }

    if (clip.kind === "pattern") {
      return this.renderPattern(
        clip.id,
        clip.pattern || "smpte",
        timeSec,
        masterTimecode,
        clip.name
      );
    }

    return null;
  }

  private getOrCreateVideo(
    clip: ClipItem,
    isPlaying: boolean,
    layerId: string
  ): HTMLVideoElement | null {
    const key = `${clip.id}::${clip.src}`;
    let video = this.videos.get(key);
    if (!video) {
      video = document.createElement("video");
      if (shouldSetCrossOrigin(clip.src!)) {
        video.crossOrigin = "anonymous";
      }
      // If a host rejects CORS headers, fall back gracefully without crossOrigin once
      let retriedWithoutCors = false;
      video.addEventListener("error", () => {
        if (!retriedWithoutCors && video && video.crossOrigin) {
          retriedWithoutCors = true;
          video.crossOrigin = null;
          video.src = clip.src!;
          video.load();
        }
      });
      video.src = clip.src!;
      video.playsInline = true;
      video.preload = "auto";
      video.loop = clip.loopMode === "loop";
      video.playbackRate = clip.playbackRate || 1;
      // Mute output windows so audio is routed cleanly once from the AudioEngine (zero echo)
      video.muted = this.isOutputWindow ? true : clip.volume <= 0.001;
      video.volume = this.isOutputWindow ? 0 : 1;
      this.videos.set(key, video);
      this.hookVideoFrameCallback(video);
      const vRef = video;
      vRef.addEventListener("seeked", () => this.flushPendingSeek(vRef));

      if (!this.isOutputWindow) {
        audioEngine.attachMediaElement(video, layerId, clip.volume);
      }
    }

    video.loop = clip.loopMode === "loop";
    const rate = Math.max(0.25, Math.min(2, clip.playbackRate || 1));
    // Allow small drift-correction nudges (±6%) applied by syncClipToClock
    if (Math.abs(video.playbackRate - rate) > rate * 0.06) video.playbackRate = rate;

    if (this.isOutputWindow) {
      if (!video.muted) video.muted = true;
    } else {
      // Mute while scrubbing so no garbled/desynced audio bursts escape
      const wantMuted = this.scrubbing || clip.volume <= 0.001;
      if (video.muted !== wantMuted) video.muted = wantMuted;
      audioEngine.attachMediaElement(video, layerId, clip.volume);
    }

    const seekBusy = video.seeking || this.pendingSeeks.has(video);

    // Enforce In/Out trim points & Loop Modes (skip while scrubbing so the operator can preview freely)
    const inPt = Math.max(0, clip.inPoint || 0);
    const hasDur = Number.isFinite(video.duration) && video.duration > 0;
    const outPt = hasDur
      ? clip.outPoint > inPt
        ? Math.min(video.duration, clip.outPoint)
        : video.duration
      : 0;

    let finishedOnce = false;
    if (!this.scrubbing && !seekBusy && hasDur) {
      if (video.currentTime < inPt - 0.05) {
        this.requestSeek(video, inPt);
      } else if (outPt > inPt && (video.ended || video.currentTime >= outPt - 0.04)) {
        if (clip.loopMode === "loop") {
          this.requestSeek(video, inPt);
        } else {
          // playOncePause, playOnceClear, or autoFollow: stop at end and do NOT restart
          finishedOnce = true;
          if (!video.paused) {
            video.pause();
          }
          if (clip.loopMode === "playOncePause" && video.ended && outPt > inPt + 0.05) {
            // Keep the last visible frame parked cleanly (avoid black ended frame in some codecs)
            this.requestSeek(video, Math.max(inPt, outPt - 0.04));
          }
        }
      }
    }

    const wantPlay = isPlaying && !this.scrubbing && !finishedOnce;
    if (wantPlay && video.paused && !seekBusy && video.readyState >= 2) {
      video.play().catch(() => {
        if (video) {
          video.muted = true;
          video.play().catch(() => {});
        }
      });
    } else if ((!wantPlay || seekBusy) && !video.paused && this.scrubbing) {
      video.pause();
    } else if (!wantPlay && !video.paused) {
      video.pause();
    }

    // Play Once & Clear: hide layer cleanly once clip reaches its out point
    if (finishedOnce && clip.loopMode === "playOnceClear") {
      return null;
    }

    return video.readyState >= 2 ? video : null;
  }

  getVideoForClip(clip: ClipItem): HTMLVideoElement | null {
    if (clip.kind !== "video" || !clip.src) return null;
    return this.videos.get(`${clip.id}::${clip.src}`) ?? null;
  }

  seekClip(clip: ClipItem, timeSec: number) {
    const video = this.getVideoForClip(clip);
    if (video && Number.isFinite(video.duration)) {
      // Pause during the seek; getOrCreateVideo resumes playback only after
      // "seeked" fires so audio and video restart from the same decoded frame.
      if (!video.paused) video.pause();
      this.requestSeek(video, timeSec);
    }
  }

  pauseAllExcept(activeKeys: Set<string>) {
    for (const [key, video] of this.videos.entries()) {
      if (!activeKeys.has(key) && !video.paused) {
        video.pause();
      }
    }
  }

  private getOrCreateImage(clip: ClipItem): HTMLImageElement | null {
    const key = `${clip.id}::${clip.src}`;
    let img = this.images.get(key);
    if (!img) {
      img = new Image();
      if (shouldSetCrossOrigin(clip.src!)) {
        img.crossOrigin = "anonymous";
      }
      img.src = clip.src!;
      this.images.set(key, img);
    }
    return img.complete && img.naturalWidth > 0 ? img : null;
  }

  private getOrCreateCamera(): HTMLVideoElement | null {
    if (this.cameraVideo && this.cameraVideo.readyState >= 2) {
      return this.cameraVideo;
    }
    if (!this.cameraInitializing && navigator.mediaDevices?.getUserMedia) {
      this.cameraInitializing = true;
      navigator.mediaDevices
        .getUserMedia({ video: { width: 1920, height: 1080 }, audio: false })
        .then((stream) => {
          this.cameraStream = stream;
          const v = document.createElement("video");
          v.srcObject = stream;
          v.muted = true;
          v.playsInline = true;
          v.play().catch(() => {});
          this.cameraVideo = v;
        })
        .catch(() => {
          this.cameraInitializing = false;
        });
    }
    return null;
  }

  private getPatternCanvas(key: string, width = 960, height = 540): PatternCanvasEntry {
    let entry = this.patterns.get(key);
    if (!entry) {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d")!;
      entry = { canvas, ctx, lastRenderMs: 0 };
      this.patterns.set(key, entry);
    }
    return entry;
  }

  private renderSolid(id: string, color: string): HTMLCanvasElement {
    const entry = this.getPatternCanvas(`solid-${id}`, 64, 64);
    if (entry.lastSolidColor !== color) {
      entry.ctx.fillStyle = color;
      entry.ctx.fillRect(0, 0, entry.canvas.width, entry.canvas.height);
      entry.lastSolidColor = color;
    }
    return entry.canvas;
  }

  private renderPattern(
    id: string,
    pattern: TestPatternType,
    t: number,
    timecode: string,
    label: string
  ): HTMLCanvasElement {
    const entry = this.getPatternCanvas(`pat-${id}-${pattern}`, 960, 540);
    const now = performance.now();
    // Throttle CPU Canvas2D procedural pattern redraws to ~30fps so GPU compositing stays silky smooth
    if (entry.lastRenderMs > 0 && now - entry.lastRenderMs < 33) {
      return entry.canvas;
    }
    entry.lastRenderMs = now;
    const { canvas, ctx } = entry;
    const w = canvas.width;
    const h = canvas.height;

    if (pattern === "smpte") {
      const bars = ["#c0c0c0", "#c0c000", "#00c0c0", "#00c000", "#c000c0", "#c00000", "#0000c0"];
      const bw = w / bars.length;
      bars.forEach((c, i) => {
        ctx.fillStyle = c;
        ctx.fillRect(i * bw, 0, bw + 1, h * 0.67);
      });
      const subBars = ["#0000c0", "#131313", "#c000c0", "#131313", "#00c0c0", "#131313", "#c0c0c0"];
      subBars.forEach((c, i) => {
        ctx.fillStyle = c;
        ctx.fillRect(i * bw, h * 0.67, bw + 1, h * 0.08);
      });
      ctx.fillStyle = "#090b10";
      ctx.fillRect(0, h * 0.75, w, h * 0.25);
      // Moving sync pulse bar
      const px = ((t * 280) % w);
      ctx.fillStyle = "#22d3ee";
      ctx.fillRect(px, h * 0.75, 16, h * 0.25);

      ctx.fillStyle = "rgba(10,12,18,0.82)";
      ctx.fillRect(w * 0.3, h * 0.38, w * 0.4, h * 0.2);
      ctx.strokeStyle = "#22d3ee";
      ctx.lineWidth = 2;
      ctx.strokeRect(w * 0.3, h * 0.38, w * 0.4, h * 0.2);
      ctx.fillStyle = "#f8fafc";
      ctx.font = "bold 36px monospace";
      ctx.textAlign = "center";
      ctx.fillText("FREE-PLAYBACK SMPTE", w / 2, h * 0.46);
      ctx.fillStyle = "#22d3ee";
      ctx.font = "bold 32px monospace";
      ctx.fillText(timecode, w / 2, h * 0.54);
    } else if (pattern === "grid" || pattern === "alignment") {
      ctx.fillStyle = "#0a0d14";
      ctx.fillRect(0, 0, w, h);
      // Fine grid
      ctx.strokeStyle = "rgba(56, 189, 248, 0.22)";
      ctx.lineWidth = 1;
      for (let x = 0; x <= w; x += 40) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      for (let y = 0; y <= h; y += 40) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }
      // Major diagonals + center circle
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 2;
      ctx.strokeRect(4, 4, w - 8, h - 8);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(w, h);
      ctx.moveTo(w, 0);
      ctx.lineTo(0, h);
      ctx.stroke();

      ctx.strokeStyle = "#f43f5e";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, Math.min(w, h) * 0.35, 0, Math.PI * 2);
      ctx.stroke();

      // Corner markers
      const corners = [
        [36, 44, "TL"],
        [w - 36, 44, "TR"],
        [36, h - 24, "BL"],
        [w - 36, h - 24, "BR"],
      ] as const;
      ctx.fillStyle = "#22d3ee";
      ctx.font = "bold 24px monospace";
      ctx.textAlign = "center";
      corners.forEach(([x, y, txt]) => ctx.fillText(txt, x, y));

      ctx.fillStyle = "#ffffff";
      ctx.font = "bold 32px monospace";
      ctx.fillText(`ALIGNMENT GRID • ${w}x${h}`, w / 2, h / 2 - 12);
      ctx.fillStyle = "#94a3b8";
      ctx.font = "24px monospace";
      ctx.fillText(timecode, w / 2, h / 2 + 28);
    } else if (pattern === "gradient") {
      // Animated stage backdrop shader-like sweep
      const g = ctx.createLinearGradient(
        w * (0.5 + 0.5 * Math.cos(t * 0.5)),
        0,
        w * (0.5 + 0.5 * Math.sin(t * 0.4)),
        h
      );
      g.addColorStop(0, "#0f172a");
      g.addColorStop(0.35, "#1e1b4b");
      g.addColorStop(0.7, "#0e7490");
      g.addColorStop(1, "#020617");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);

      // Soft floating light orbs for rich live stage look
      for (let i = 0; i < 4; i++) {
        const cx = w * (0.2 + 0.6 * (0.5 + 0.5 * Math.sin(t * (0.35 + i * 0.12) + i * 1.7)));
        const cy = h * (0.2 + 0.6 * (0.5 + 0.5 * Math.cos(t * (0.28 + i * 0.15) + i * 2.1)));
        const rad = 180 + i * 45;
        const rg = ctx.createRadialGradient(cx, cy, 10, cx, cy, rad);
        const colors = [
          "rgba(34, 211, 238, 0.32)",
          "rgba(168, 85, 247, 0.28)",
          "rgba(16, 185, 129, 0.25)",
          "rgba(59, 130, 246, 0.28)",
        ];
        rg.addColorStop(0, colors[i]);
        rg.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = rg;
        ctx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
      }

      // Subtle horizon grid
      ctx.strokeStyle = "rgba(255,255,255,0.06)";
      ctx.lineWidth = 1;
      for (let y = h * 0.55; y < h; y += 28) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }
    } else if (pattern === "pulse") {
      // Energetic stinger / motion graphics canvas
      ctx.fillStyle = "#05070d";
      ctx.fillRect(0, 0, w, h);
      const rings = 9;
      for (let i = 0; i < rings; i++) {
        const phase = ((t * 0.7 + i / rings) % 1);
        const r = phase * w * 0.65;
        ctx.strokeStyle = `hsla(${(190 + phase * 110) % 360}, 92%, 60%, ${(1 - phase) * 0.85})`;
        ctx.lineWidth = 4 + (1 - phase) * 10;
        ctx.beginPath();
        ctx.arc(w / 2, h / 2, r, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = "rgba(255,255,255,0.9)";
      ctx.font = "bold 46px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(label.toUpperCase(), w / 2, h / 2 + 16);
    } else if (pattern === "lowerThird") {
      // Transparent-background broadcast Lower Third for testing Key & Fill output!
      ctx.clearRect(0, 0, w, h);
      const slide = Math.min(1, (t % 12) * 2.5);
      const ease = 1 - Math.pow(1 - slide, 3);
      const boxX = 72 - (1 - ease) * 140;
      const boxY = h - 188;
      const boxW = 680;
      const boxH = 112;

      // Soft translucent backing bar (creates smooth linear gray in Key matte)
      const grad = ctx.createLinearGradient(boxX, boxY, boxX + boxW, boxY);
      grad.addColorStop(0, "rgba(10, 16, 28, 0.96)");
      grad.addColorStop(0.75, "rgba(14, 24, 42, 0.88)");
      grad.addColorStop(1, "rgba(14, 24, 42, 0.0)");
      ctx.fillStyle = grad;
      ctx.fillRect(boxX, boxY, boxW, boxH);

      // Solid cyan accent pillar (100% white in Key matte)
      ctx.fillStyle = "#22d3ee";
      ctx.fillRect(boxX, boxY, 10, boxH);

      // Top live badge
      ctx.fillStyle = "#f43f5e";
      ctx.fillRect(boxX + 28, boxY + 14, 62, 22);
      ctx.fillStyle = "#ffffff";
      ctx.font = "bold 14px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("LIVE", boxX + 59, boxY + 30);

      // Speaker Name & Title
      ctx.textAlign = "left";
      ctx.fillStyle = "#ffffff";
      ctx.font = "bold 34px system-ui, sans-serif";
      ctx.fillText(label || "ALEX RIVERA", boxX + 28, boxY + 72);

      ctx.fillStyle = "#38bdf8";
      ctx.font = "600 18px monospace";
      ctx.fillText(`TECHNICAL DIRECTOR • ${timecode}`, boxX + 28, boxY + 98);
    } else {
      // Live Timecode Burn-In
      ctx.fillStyle = "#07090f";
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = "#1e293b";
      ctx.lineWidth = 4;
      ctx.strokeRect(24, 24, w - 48, h - 48);

      ctx.fillStyle = "#64748b";
      ctx.font = "bold 28px monospace";
      ctx.textAlign = "center";
      ctx.fillText("LIVE MASTER TIMECODE • 30 FPS", w / 2, h * 0.36);

      ctx.fillStyle = "#22d3ee";
      ctx.font = "bold 124px monospace";
      ctx.fillText(timecode, w / 2, h * 0.56);

      // Sweeping frame progress bar
      const frac = t - Math.floor(t);
      ctx.fillStyle = "#1e293b";
      ctx.fillRect(w * 0.15, h * 0.68, w * 0.7, 14);
      ctx.fillStyle = "#10b981";
      ctx.fillRect(w * 0.15, h * 0.68, w * 0.7 * frac, 14);
    }

    return canvas;
  }

  dispose() {
    for (const v of this.videos.values()) {
      v.pause();
      v.src = "";
    }
    this.videos.clear();
    this.images.clear();
    this.patterns.clear();
    if (this.cameraStream) {
      this.cameraStream.getTracks().forEach((t) => t.stop());
      this.cameraStream = null;
    }
  }
}
