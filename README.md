# Free-Playback — Pro-AV Playback & Media Server

**Free-Playback** is a cross-platform show-control playback software and media server built with **Tauri v2 (Rust)** + **React/TypeScript** + **WebGL2**, inspired by **Mitti**, **Millumin**, and **Disguise** — designed for **Windows 11** with native **macOS** support.

## Features (v0.1)

- **Millumin-style Column Dashboard**: Multi-layer matrix with per-layer opacity, Mute/Solo, GPU blend modes (`Normal`, `Add`, `Screen`, `Multiply`, `Overlay`), drag-and-drop media loading (`MP4`, `MOV`, `WebM`, `PNG`, `JPG`, `WebP`), live camera/HDMI capture input, and built-in pro-AV generators (SMPTE Color Bars, Alignment Grid, Aurora Stage Wash, Stinger Pulse, Live Timecode Burn-In).
- **Mitti-style Cue List**: Clean sequential playback view with `ON AIR` / `NEXT` badges, one-click `GO`, transitions (`Cut`, `Crossfade`, `Dip to Black`, `Wipe Left/Right`), and operator notes.
- **Multi-Display Fullscreen Output, Canvas Slicing & Edge Blending**: Native Rust monitor enumeration (`list_monitors`) and borderless fullscreen output windows spawned directly onto secondary HDMI/DisplayPort displays, with per-output UV **Canvas Slicing** (`Full`, `Left Half + Blend`, `Right Half + Blend`, custom `X/Y/W/H`), GPU **Projector Soft-Edge Blending** (gamma-corrected feathering), Display Identify flash, and Calibration Test Grid overlays.
- **4-Point Perspective Corner-Pin Warping**: True 3×3 projective homography computed in WebGL2 (`CompositorEngine`) with draggable corner handles right on the live stage preview for both layers and output surfaces.
- **Art-Net 4 DMX512 Server (UDP 6454)**: Native Rust Art-Net receiver & transmitter with a standard 8-channel media server fixture personality (Master Opacity, Blackout, Cue Column Trigger, Transport, Layer 1–3 Opacity, Freeze) and a live 16-channel DMX monitor.
- **Native Rust UDP OSC Server**: Built-in `rosc` UDP listener (default port `8000`) for Bitfocus Companion, Stream Deck, QLab, and TouchOSC (`/cue/go`, `/cue/prev`, `/cue/column/<n>`, `/transport/play|pause|stop`, `/master/opacity`, `/master/blackout`).
- **NDI / Spout2 / Syphon & FFmpeg Media Engine**: Automatic host detection for NDI 5/6 Runtime, Spout2 (Windows 11) / Syphon (macOS), and native Rust `ffprobe`/`ffmpeg` media inspection and low-latency proxy transcoding.
- **GPU Color Grading & Transform**: Real-time Brightness, Contrast, Saturation, Scale, and Rotation shaders.
- **Show File Persistence**: Save & load `.fpb.json` show files natively.

## Keyboard Shortcuts

| Key | Action |
| --- | --- |
| `Space` / `→` | **GO** — Trigger Next Cue |
| `←` | Trigger Previous Cue |
| `P` | Play / Pause |
| `B` | Blackout / Fade To Black (FTB) |
| `F` | Freeze Output Frame |
| `Esc` *(in Output Window)* | Emergency close output window |

## Building on Windows 11 (or macOS)

### Prerequisites
- [Node.js 22+](https://nodejs.org/)
- [Rust (rustup)](https://rustup.rs/)
- **Windows 11**: Visual Studio C++ Build Tools (WebView2 is preinstalled on Windows 11)
- **macOS**: Xcode Command Line Tools (`xcode-select --install`)

### Run in Development Mode
```bash
npm install
npm run tauri dev
```

### Build Native Installer (`.msi` / `.exe` on Windows 11, `.dmg` on macOS)
```bash
npm run tauri build
```

You can also trigger the **Build Windows 11 & macOS Installers** GitHub Actions workflow in `.github/workflows/build.yml` to produce signed/unsigned `.msi`, `.exe`, and `.dmg` installers automatically.
