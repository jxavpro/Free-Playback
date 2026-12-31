use std::collections::HashMap;
use std::io::Read;
use std::path::Path;
use std::process::{Child, Stdio};
use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    Arc, Mutex,
};
use std::thread::{self, JoinHandle};

pub struct DecodedFrame {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
    pub version: u64,
}

struct ActiveVideoStream {
    stop_flag: Arc<AtomicBool>,
    child_pid: Arc<Mutex<Option<u32>>>,
    latest: Arc<Mutex<Option<DecodedFrame>>>,
    version_counter: Arc<AtomicU64>,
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

/// Native Rust single-decode media manager.
/// Decodes each image (via `image` crate) or video (via hardware-accelerated `ffmpeg` pipe)
/// ONCE in Rust so multiple fullscreen wgpu outputs share a single GPU texture with zero duplicate decoding.
#[derive(Default)]
pub struct NativeDecoderPool {
    images: HashMap<String, Arc<DecodedFrame>>,
    videos: HashMap<String, ActiveVideoStream>,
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
        });
        self.images.insert(path.to_string(), Arc::clone(&frame));
        Some(frame)
    }

    /// Returns a cloned frame ONLY when its version is newer than `last_known_version`,
    /// eliminating ~216 MB/s of redundant RGBA buffer copies on repeated vsync ticks.
    pub fn get_video_frame_if_newer(
        &mut self,
        path: &str,
        last_known_version: u64,
    ) -> Option<DecodedFrame> {
        if !self.videos.contains_key(path) {
            if !Path::new(path).exists() {
                return None;
            }
            self.spawn_video_decoder(path.to_string(), 0.0);
        }

        let stream = self.videos.get(path)?;
        let cur_ver = stream.version_counter.load(Ordering::Relaxed);
        if cur_ver == 0 || cur_ver == last_known_version {
            return None;
        }

        let guard = stream.latest.lock().ok()?;
        let f = guard.as_ref()?;
        if f.version == last_known_version {
            return None;
        }
        Some(DecodedFrame {
            width: f.width,
            height: f.height,
            rgba: f.rgba.clone(),
            version: f.version,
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
        let stop_flag = Arc::new(AtomicBool::new(false));
        let child_pid: Arc<Mutex<Option<u32>>> = Arc::new(Mutex::new(None));
        let latest: Arc<Mutex<Option<DecodedFrame>>> = Arc::new(Mutex::new(None));
        let version_counter = Arc::new(AtomicU64::new(0));

        let stop_clone = Arc::clone(&stop_flag);
        let pid_clone = Arc::clone(&child_pid);
        let latest_clone = Arc::clone(&latest);
        let ver_clone = Arc::clone(&version_counter);
        let path_clone = path.clone();

        let handle = thread::spawn(move || {
            let target_w: u32 = 1280;
            let target_h: u32 = 720;
            let frame_bytes = (target_w * target_h * 4) as usize;

            let mut args = vec![
                "-hide_banner".to_string(),
                "-loglevel".to_string(),
                "error".to_string(),
                "-hwaccel".to_string(),
                "auto".to_string(),
                "-re".to_string(),
                "-stream_loop".to_string(),
                "-1".to_string(),
            ];
            if start_sec > 0.05 {
                args.push("-ss".to_string());
                args.push(format!("{start_sec:.2}"));
            }
            args.extend([
                "-i".to_string(),
                path_clone,
                "-vf".to_string(),
                format!(
                    "scale={target_w}:{target_h}:force_original_aspect_ratio=decrease,pad={target_w}:{target_h}:(ow-iw)/2:(oh-ih)/2:black"
                ),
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
            while !stop_clone.load(Ordering::Relaxed) {
                if stdout.read_exact(&mut buf).is_err() {
                    break;
                }
                let ver = ver_clone.fetch_add(1, Ordering::Relaxed) + 1;
                if let Ok(mut guard) = latest_clone.lock() {
                    *guard = Some(DecodedFrame {
                        width: target_w,
                        height: target_h,
                        rgba: buf.clone(),
                        version: ver,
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
                latest,
                version_counter,
                _handle: Some(handle),
            },
        );
    }
}
