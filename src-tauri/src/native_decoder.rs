use std::collections::HashMap;
use std::io::Read;
use std::path::Path;
use std::process::{Child, Command, Stdio};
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
    latest: Arc<Mutex<Option<DecodedFrame>>>,
    _version_counter: Arc<AtomicU64>,
    _handle: JoinHandle<()>,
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

    pub fn get_video_frame(&mut self, path: &str, is_playing: bool) -> Option<DecodedFrame> {
        if !self.videos.contains_key(path) {
            if !Path::new(path).exists() {
                return None;
            }
            self.spawn_video_decoder(path.to_string(), 0.0);
        }

        if let Some(stream) = self.videos.get(path) {
            let guard = stream.latest.lock().ok()?;
            if let Some(ref f) = *guard {
                let _ = is_playing;
                return Some(DecodedFrame {
                    width: f.width,
                    height: f.height,
                    rgba: f.rgba.clone(),
                    version: f.version,
                });
            }
        }
        None
    }

    pub fn seek_video(&mut self, path: &str, time_sec: f64) {
        if let Some(old) = self.videos.remove(path) {
            old.stop_flag.store(true, Ordering::SeqCst);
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
            if let Some(old) = self.videos.remove(&k) {
                old.stop_flag.store(true, Ordering::SeqCst);
            }
        }
    }

    fn spawn_video_decoder(&mut self, path: String, start_sec: f64) {
        let stop_flag = Arc::new(AtomicBool::new(false));
        let latest: Arc<Mutex<Option<DecodedFrame>>> = Arc::new(Mutex::new(None));
        let version_counter = Arc::new(AtomicU64::new(0));

        let stop_clone = Arc::clone(&stop_flag);
        let latest_clone = Arc::clone(&latest);
        let ver_clone = Arc::clone(&version_counter);
        let path_clone = path.clone();

        let handle = thread::spawn(move || {
            // Standardize decode output to 1280x720 RGBA for fast low-latency multi-display GPU upload
            // (supports ProRes, HAP, H.264, H.265, VP9, MKV, MOV via hardware decode)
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

            let mut child: Child = match Command::new("ffmpeg")
                .args(&args)
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
            {
                Ok(c) => c,
                Err(_) => return,
            };

            let mut stdout = match child.stdout.take() {
                Some(s) => s,
                None => {
                    let _ = child.kill();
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

            let _ = child.kill();
            let _ = child.wait();
        });

        self.videos.insert(
            path,
            ActiveVideoStream {
                stop_flag,
                latest,
                _version_counter: version_counter,
                _handle: handle,
            },
        );
    }
}
