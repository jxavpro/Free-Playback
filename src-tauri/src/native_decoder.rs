use std::collections::{HashMap, VecDeque};
use std::io::Read;
use std::path::Path;
use std::process::{Child, Stdio};
use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    Arc, Mutex,
};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

const DECODE_FPS: f64 = 30.0;
const MAX_BUFFERED_FRAMES: usize = 16;

pub struct DecodedFrame {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
    pub version: u64,
    pub pts_sec: f64,
}

struct ActiveVideoStream {
    stop_flag: Arc<AtomicBool>,
    child_pid: Arc<Mutex<Option<u32>>>,
    queue: Arc<Mutex<VecDeque<DecodedFrame>>>,
    latest_served: Option<DecodedFrame>,
    last_served_pts: f64,
    start_sec: f64,
    spawned_at: Instant,
    _handle: Option<JoinHandle<()>>,
}

impl ActiveVideoStream {
    fn terminate(&mut self) {
        self.stop_flag.store(true, Ordering::SeqCst);
        // Immediately kill the ffmpeg subprocess so timeline scrubbing never leaks zombie processes
        if let Ok(mut pid_guard) = self.child_pid.lock() {
            if let Some(pid) = pid_guard.take() {
                #[cfg(target_os = "windows")]
                {
                    let _ = crate::hidden_command("taskkill")
                        .args(["/PID", &pid.to_string(), "/F", "/T"])
                        .status();
                }
                #[cfg(not(target_os = "windows"))]
                {
                    let _ = std::process::Command::new("kill")
                        .args(["-9", &pid.to_string()])
                        .status();
                }
            }
        }
        // Detach handle instead of blocking the render thread
        self._handle.take();
    }
}

impl Drop for ActiveVideoStream {
    fn drop(&mut self) {
        self.terminate();
    }
}

/// Probe natural video dimensions once via ffprobe and clamp within 1920x1080
/// while preserving the exact natural aspect ratio (rounded to even pixels).
fn probe_natural_dimensions(path: &str) -> (u32, u32) {
    let out = crate::hidden_command("ffprobe")
        .args([
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=width,height",
            "-of",
            "csv=p=0:s=x",
            path,
        ])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output();

    if let Ok(o) = out {
        if o.status.success() {
            let s = String::from_utf8_lossy(&o.stdout);
            if let Some((ws, hs)) = s.trim().split_once('x') {
                if let (Ok(w), Ok(h)) = (ws.trim().parse::<u32>(), hs.trim().parse::<u32>()) {
                    if w >= 16 && h >= 16 {
                        // Cap within 1920x1080 budget while keeping exact aspect ratio
                        let scale = (1920.0_f64 / w as f64)
                            .min(1080.0_f64 / h as f64)
                            .min(1.0);
                        let tw = (((w as f64 * scale).round() as u32) & !1).max(16);
                        let th = (((h as f64 * scale).round() as u32) & !1).max(16);
                        return (tw, th);
                    }
                }
            }
        }
    }
    (1280, 720)
}

/// OBS-inspired Native Rust single-decode media manager with PTS-stamped frame ring buffer.
/// Decodes ahead without `-re` so startup latency is absorbed instantly and frames are
/// presented in exact lockstep with the console's master audio/video clock.
#[derive(Default)]
pub struct NativeDecoderPool {
    images: HashMap<String, Arc<DecodedFrame>>,
    dimensions_cache: HashMap<String, (u32, u32)>,
    videos: HashMap<String, ActiveVideoStream>,
    global_version: AtomicU64,
}

impl NativeDecoderPool {
    pub fn get_image(&mut self, path: &str) -> Option<Arc<DecodedFrame>> {
        if let Some(cached) = self.images.get(path) {
            return Some(Arc::clone(cached));
        }
        if !Path::new(path).exists() {
            return None;
        }
        let img = image::open(path).ok()?.to_rgba8();
        let (w, h) = img.dimensions();
        let frame = Arc::new(DecodedFrame {
            width: w,
            height: h,
            rgba: img.into_raw(),
            version: 1,
            pts_sec: 0.0,
        });
        self.images.insert(path.to_string(), Arc::clone(&frame));
        Some(frame)
    }

    /// Selects the frame matching `target_pts` from the PTS-stamped ring buffer,
    /// returning a cloned frame ONLY when its version differs from `last_known_version`.
    /// - Absorbs FFmpeg startup latency automatically (drops early frames until PTS catches up).
    /// - Freezes immediately on pause or scrub (`!is_playing || is_scrubbing`).
    /// - Auto-reseeks if `target_pts` jumps outside the buffered window.
    pub fn get_video_frame_for_pts(
        &mut self,
        path: &str,
        target_pts: Option<f64>,
        is_playing: bool,
        is_scrubbing: bool,
        last_known_version: u64,
    ) -> Option<DecodedFrame> {
        let initial_pts = target_pts.unwrap_or(0.0).max(0.0);

        if !self.videos.contains_key(path) {
            if !Path::new(path).exists() {
                return None;
            }
            self.spawn_video_decoder(path.to_string(), initial_pts);
        }

        // Check if we need to auto-reseek to re-lock with the console's master audio clock
        let need_reseek = if let (Some(pts), Some(stream)) = (target_pts, self.videos.get(path)) {
            if is_scrubbing || stream.spawned_at.elapsed() < Duration::from_millis(350) {
                false
            } else {
                let (front_pts, back_pts, has_frames) = stream
                    .queue
                    .lock()
                    .ok()
                    .map(|q| {
                        let f = q.front().map(|fr| fr.pts_sec).unwrap_or(stream.last_served_pts);
                        let b = q.back().map(|fr| fr.pts_sec).unwrap_or(stream.last_served_pts);
                        (f, b, !q.is_empty())
                    })
                    .unwrap_or((stream.last_served_pts, stream.last_served_pts, false));

                let ref_low = if has_frames { front_pts.min(stream.last_served_pts) } else { stream.start_sec };
                let ref_high = if has_frames { back_pts.max(stream.last_served_pts) } else { stream.start_sec };

                // Re-seek if audio clock jumped backward (loop/seek) or far ahead of decoder buffer
                pts + 0.30 < ref_low || pts > ref_high + 0.85
            }
        } else {
            false
        };

        if need_reseek {
            self.seek_video(path, initial_pts);
        }

        let stream = self.videos.get_mut(path)?;

        // Advance through ring buffer to find the frame closest to `target_pts`
        if let Ok(mut q) = stream.queue.lock() {
            if let Some(pts) = target_pts {
                if is_playing && !is_scrubbing {
                    // Drop frames that are behind the master audio clock (absorbs startup latency!)
                    while let Some(front) = q.front() {
                        if front.pts_sec <= pts + 0.015 {
                            if let Some(fr) = q.pop_front() {
                                stream.last_served_pts = fr.pts_sec;
                                stream.latest_served = Some(fr);
                            }
                        } else {
                            // Front frame is still in the future — hold current frame until clock reaches it
                            break;
                        }
                    }
                    // If we haven't served ANY frame yet after a fresh spawn/seek, show the first decoded frame immediately
                    if stream.latest_served.is_none() {
                        if let Some(fr) = q.pop_front() {
                            stream.last_served_pts = fr.pts_sec;
                            stream.latest_served = Some(fr);
                        }
                    }
                } else {
                    // Paused or scrubbing: show first decoded frame at the seek point, then hold still
                    if stream.latest_served.is_none() {
                        if let Some(fr) = q.pop_front() {
                            stream.last_served_pts = fr.pts_sec;
                            stream.latest_served = Some(fr);
                        }
                    }
                }
            } else if is_playing && !is_scrubbing {
                // Fallback when no master clock has arrived yet: pop 1 frame per call
                if let Some(fr) = q.pop_front() {
                    stream.last_served_pts = fr.pts_sec;
                    stream.latest_served = Some(fr);
                }
            } else if stream.latest_served.is_none() {
                if let Some(fr) = q.pop_front() {
                    stream.last_served_pts = fr.pts_sec;
                    stream.latest_served = Some(fr);
                }
            }
        }

        let served = stream.latest_served.as_ref()?;
        if served.version == last_known_version {
            return None;
        }
        Some(DecodedFrame {
            width: served.width,
            height: served.height,
            rgba: served.rgba.clone(),
            version: served.version,
            pts_sec: served.pts_sec,
        })
    }

    pub fn seek_video(&mut self, path: &str, time_sec: f64) {
        if let Some(mut old) = self.videos.remove(path) {
            old.terminate();
        }
        if Path::new(path).exists() {
            self.spawn_video_decoder(path.to_string(), time_sec.max(0.0));
        }
    }

    pub fn prune_unused_videos(&mut self, active_paths: &[String]) {
        let to_remove: Vec<String> = self
            .videos
            .keys()
            .filter(|k| !active_paths.contains(k))
            .cloned()
            .collect();
        for k in to_remove {
            if let Some(mut old) = self.videos.remove(&k) {
                old.terminate();
            }
        }
    }

    pub fn stop_all(&mut self) {
        let drained: Vec<_> = self.videos.drain().collect();
        for (_, mut stream) in drained {
            stream.terminate();
        }
    }

    fn spawn_video_decoder(&mut self, path: String, start_sec: f64) {
        let (target_w, target_h) = *self
            .dimensions_cache
            .entry(path.clone())
            .or_insert_with(|| probe_natural_dimensions(&path));

        let stop_flag = Arc::new(AtomicBool::new(false));
        let child_pid: Arc<Mutex<Option<u32>>> = Arc::new(Mutex::new(None));
        let queue: Arc<Mutex<VecDeque<DecodedFrame>>> = Arc::new(Mutex::new(VecDeque::with_capacity(MAX_BUFFERED_FRAMES)));
        let base_ver = self.global_version.fetch_add(100_000, Ordering::Relaxed) + 1;

        let stop_clone = Arc::clone(&stop_flag);
        let pid_clone = Arc::clone(&child_pid);
        let queue_clone = Arc::clone(&queue);
        let path_clone = path.clone();

        let handle = thread::spawn(move || {
            let frame_bytes = (target_w * target_h * 4) as usize;

            // NO `-re`! Decode ahead into the bounded PTS ring buffer so the GPU render loop
            // can present frames in exact lockstep with the console's master audio clock.
            let mut args = vec![
                "-hide_banner".to_string(),
                "-loglevel".to_string(),
                "error".to_string(),
                "-hwaccel".to_string(),
                "auto".to_string(),
            ];
            if start_sec > 0.02 {
                args.push("-ss".to_string());
                args.push(format!("{start_sec:.3}"));
            }
            args.extend([
                "-i".to_string(),
                path_clone,
                "-vf".to_string(),
                format!("fps={DECODE_FPS},scale={target_w}:{target_h}"),
                "-pix_fmt".to_string(),
                "rgba".to_string(),
                "-f".to_string(),
                "rawvideo".to_string(),
                "pipe:1".to_string(),
            ]);

            let mut child: Child = match crate::hidden_command("ffmpeg")
                .args(&args)
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
            {
                Ok(c) => c,
                Err(_) => return,
            };

            if let Ok(mut pid_g) = pid_clone.lock() {
                *pid_g = Some(child.id());
            }

            let mut stdout = match child.stdout.take() {
                Some(s) => s,
                None => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return;
                }
            };

            let mut buf = vec![0u8; frame_bytes];
            let mut frame_idx: u64 = 0;

            while !stop_clone.load(Ordering::Relaxed) {
                // Backpressure: keep at most MAX_BUFFERED_FRAMES decoded ahead in RAM
                loop {
                    if stop_clone.load(Ordering::Relaxed) {
                        break;
                    }
                    let len = queue_clone.lock().map(|q| q.len()).unwrap_or(0);
                    if len < MAX_BUFFERED_FRAMES {
                        break;
                    }
                    thread::sleep(Duration::from_millis(5));
                }
                if stop_clone.load(Ordering::Relaxed) {
                    break;
                }

                if stdout.read_exact(&mut buf).is_err() {
                    break;
                }

                let pts_sec = start_sec + (frame_idx as f64) / DECODE_FPS;
                let ver = base_ver + frame_idx + 1;
                frame_idx += 1;

                if let Ok(mut q) = queue_clone.lock() {
                    q.push_back(DecodedFrame {
                        width: target_w,
                        height: target_h,
                        rgba: buf.clone(),
                        version: ver,
                        pts_sec,
                    });
                }
            }

            if let Ok(mut pid_g) = pid_clone.lock() {
                *pid_g = None;
            }
            let _ = child.kill();
            let _ = child.wait();
        });

        self.videos.insert(
            path,
            ActiveVideoStream {
                stop_flag,
                child_pid,
                queue,
                latest_served: None,
                last_served_pts: start_sec,
                start_sec,
                spawned_at: Instant::now(),
                _handle: Some(handle),
            },
        );
    }
}
