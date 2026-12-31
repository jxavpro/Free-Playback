import React, { useEffect, useState } from "react";
import type { ClipItem } from "../types/show";

// Global in-memory cache: src -> dataURL (or "failed") so thumbnails are extracted once per video
const thumbCache = new Map<string, string>();
const inflight = new Map<string, Promise<string | null>>();

function shouldSetCrossOrigin(url: string): boolean {
  if (url.startsWith("blob:") || url.startsWith("data:")) return false;
  return url.startsWith("asset:") || url.startsWith("http://") || url.startsWith("https://");
}

function extractVideoThumbnail(src: string): Promise<string | null> {
  const cached = thumbCache.get(src);
  if (cached) return Promise.resolve(cached === "failed" ? null : cached);

  const existing = inflight.get(src);
  if (existing) return existing;

  const promise = new Promise<string | null>((resolve) => {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "metadata";
    if (shouldSetCrossOrigin(src)) {
      video.crossOrigin = "anonymous";
    }

    let settled = false;
    let retriedNoCors = false;
    const finish = (result: string | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      video.pause();
      video.removeAttribute("src");
      video.load();
      thumbCache.set(src, result ?? "failed");
      inflight.delete(src);
      resolve(result);
    };

    const timeout = window.setTimeout(() => finish(null), 6000);

    const captureFrame = () => {
      try {
        const vw = video.videoWidth || 320;
        const vh = video.videoHeight || 180;
        const targetW = 240;
        const targetH = Math.max(40, Math.round((targetW * vh) / vw));
        const canvas = document.createElement("canvas");
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext("2d");
        if (!ctx) return finish(null);
        ctx.drawImage(video, 0, 0, targetW, targetH);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.72);
        finish(dataUrl);
      } catch {
        finish(null);
      }
    };

    video.addEventListener("loadeddata", () => {
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
      const targetTime = dur > 1.5 ? Math.min(1.0, dur * 0.1) : 0;
      if (targetTime > 0.05) {
        video.currentTime = targetTime;
      } else {
        captureFrame();
      }
    });

    video.addEventListener("seeked", captureFrame);
    video.addEventListener("error", () => {
      if (!retriedNoCors && video.crossOrigin) {
        retriedNoCors = true;
        video.crossOrigin = null;
        video.src = src;
        video.load();
      } else {
        finish(null);
      }
    });

    video.src = src;
    video.load();
  });

  inflight.set(src, promise);
  return promise;
}

/**
 * Renders a crisp visual thumbnail background inside a DashboardGrid clip cell
 * for videos, images, solid colors, and procedural GPU test patterns.
 */
export const ClipThumbnail: React.FC<{ clip: ClipItem }> = ({ clip }) => {
  const [thumbUrl, setThumbUrl] = useState<string | null>(() => {
    if (clip.kind === "image" && clip.src) return clip.src;
    if (clip.kind === "video" && clip.src) {
      const c = thumbCache.get(clip.src);
      return c && c !== "failed" ? c : null;
    }
    return null;
  });

  useEffect(() => {
    let active = true;
    if (clip.kind === "image" && clip.src) {
      setThumbUrl(clip.src);
      return;
    }
    if (clip.kind === "video" && clip.src) {
      const c = thumbCache.get(clip.src);
      if (c && c !== "failed") {
        setThumbUrl(c);
        return;
      }
      extractVideoThumbnail(clip.src).then((url) => {
        if (active && url) setThumbUrl(url);
      });
    } else {
      setThumbUrl(null);
    }
    return () => {
      active = false;
    };
  }, [clip.kind, clip.src]);

  if (thumbUrl) {
    return (
      <img
        src={thumbUrl}
        alt=""
        draggable={false}
        className="absolute inset-0 w-full h-full object-cover opacity-55 pointer-events-none select-none"
      />
    );
  }

  if (clip.kind === "solid") {
    return (
      <div
        className="absolute inset-0 opacity-65 pointer-events-none"
        style={{ backgroundColor: clip.solidColor || "#000000" }}
      />
    );
  }

  if (clip.kind === "pattern") {
    if (clip.pattern === "smpte") {
      return (
        <div
          className="absolute inset-0 opacity-45 pointer-events-none"
          style={{
            background:
              "linear-gradient(to right, #c0c0c0 0% 14%, #c0c000 14% 28%, #00c0c0 28% 42%, #00c000 42% 57%, #c000c0 57% 71%, #c00000 71% 85%, #0000c0 85% 100%)",
          }}
        />
      );
    }
    if (clip.pattern === "gradient") {
      return (
        <div
          className="absolute inset-0 opacity-55 pointer-events-none"
          style={{
            background:
              "radial-gradient(circle at 25% 30%, rgba(34,211,238,0.6), transparent 60%), radial-gradient(circle at 75% 70%, rgba(168,85,247,0.6), transparent 60%), #0a1020",
          }}
        />
      );
    }
    if (clip.pattern === "pulse") {
      return (
        <div
          className="absolute inset-0 opacity-50 pointer-events-none"
          style={{
            background:
              "radial-gradient(circle, rgba(236,72,153,0.7) 0%, rgba(34,211,238,0.3) 45%, #080c14 80%)",
          }}
        />
      );
    }
    if (clip.pattern === "alignment" || clip.pattern === "grid") {
      return (
        <div
          className="absolute inset-0 opacity-40 pointer-events-none"
          style={{
            backgroundImage:
              "linear-gradient(to right, rgba(34,211,238,0.4) 1px, transparent 1px), linear-gradient(to bottom, rgba(34,211,238,0.4) 1px, transparent 1px)",
            backgroundSize: "16px 16px",
          }}
        />
      );
    }
  }

  return null;
};
