use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaEngineStatus {
    pub ffmpeg_available: bool,
    pub ffprobe_available: bool,
    pub ffmpeg_version: Option<String>,
    pub hw_accel_encoders: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaProbeResult {
    pub file_path: String,
    pub format_name: String,
    pub duration_sec: f64,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub video_codec: String,
    pub audio_codec: Option<String>,
    pub bitrate_kbps: u64,
}

fn run_version_check(bin: &str) -> Option<String> {
    let output = crate::hidden_command(bin).arg("-version").output().ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout);
    text.lines().next().map(|s| s.to_string())
}

#[tauri::command]
pub fn get_media_engine_status() -> MediaEngineStatus {
    let ffmpeg_version = run_version_check("ffmpeg");
    let ffprobe_available = run_version_check("ffprobe").is_some();

    let mut hw_accel_encoders = Vec::new();
    if ffmpeg_version.is_some() {
        if let Ok(out) = crate::hidden_command("ffmpeg").args(["-hide_banner", "-encoders"]).output() {
            let text = String::from_utf8_lossy(&out.stdout);
            for enc in [
                "h264_nvenc",
                "hevc_nvenc",
                "h264_qsv",
                "h264_amf",
                "h264_videotoolbox",
                "hap",
                "prores_ks",
            ] {
                if text.contains(enc) {
                    hw_accel_encoders.push(enc.to_string());
                }
            }
        }
    }

    MediaEngineStatus {
        ffmpeg_available: ffmpeg_version.is_some(),
        ffprobe_available,
        ffmpeg_version,
        hw_accel_encoders,
    }
}

/// Probe a local media file using ffprobe to extract exact codec, resolution, fps, and duration.
#[tauri::command]
pub fn probe_media_file(file_path: String) -> Result<MediaProbeResult, String> {
    let output = crate::hidden_command("ffprobe")
        .args([
            "-v",
            "quiet",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            &file_path,
        ])
        .output()
        .map_err(|e| format!("ffprobe not found or failed to execute: {e}"))?;

    if !output.status.success() {
        return Err(format!(
            "ffprobe failed: {}",
            String::from_utf8_lossy(&output.stderr)
        ));
    }

    let json: serde_json::Value = serde_json::from_slice(&output.stdout)
        .map_err(|e| format!("Failed to parse ffprobe JSON: {e}"))?;

    let streams = json["streams"].as_array().cloned().unwrap_or_default();
    let vstream = streams
        .iter()
        .find(|s| s["codec_type"].as_str() == Some("video"));
    let astream = streams
        .iter()
        .find(|s| s["codec_type"].as_str() == Some("audio"));

    let duration_sec = json["format"]["duration"]
        .as_str()
        .and_then(|s| s.parse::<f64>().ok())
        .unwrap_or(0.0);

    let bitrate_kbps = json["format"]["bit_rate"]
        .as_str()
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(0)
        / 1000;

    let fps = vstream
        .and_then(|s| s["r_frame_rate"].as_str())
        .and_then(|rate| {
            let mut parts = rate.split('/');
            let num = parts.next()?.parse::<f64>().ok()?;
            let den = parts.next()?.parse::<f64>().ok()?;
            if den > 0.0 { Some(num / den) } else { None }
        })
        .unwrap_or(30.0);

    Ok(MediaProbeResult {
        file_path,
        format_name: json["format"]["format_name"]
            .as_str()
            .unwrap_or("unknown")
            .to_string(),
        duration_sec,
        width: vstream.and_then(|s| s["width"].as_u64()).unwrap_or(0) as u32,
        height: vstream.and_then(|s| s["height"].as_u64()).unwrap_or(0) as u32,
        fps,
        video_codec: vstream
            .and_then(|s| s["codec_name"].as_str())
            .unwrap_or("none")
            .to_string(),
        audio_codec: astream
            .and_then(|s| s["codec_name"].as_str())
            .map(|s| s.to_string()),
        bitrate_kbps,
    })
}

/// Transcode a pro codec (ProRes/HAP/MXF/MKV) into a low-latency GPU-friendly MP4 proxy using
/// hardware GPU encoding (NVENC / AMF / QSV / VideoToolbox) when available, with libx264 fallback.
#[tauri::command]
pub fn transcode_to_proxy(input_path: String) -> Result<String, String> {
    let src = PathBuf::from(&input_path);
    let stem = src
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("media");
    let parent = src.parent().unwrap_or_else(|| std::path::Path::new("."));
    let out_path = parent.join(format!("{stem}_fpb_proxy.mp4"));
    let out_str = out_path.to_string_lossy().to_string();

    let caps = get_media_engine_status();
    let hw_codec = if cfg!(target_os = "macos")
        && caps.hw_accel_encoders.iter().any(|e| e == "h264_videotoolbox")
    {
        Some("h264_videotoolbox")
    } else if caps.hw_accel_encoders.iter().any(|e| e == "h264_nvenc") {
        Some("h264_nvenc")
    } else if caps.hw_accel_encoders.iter().any(|e| e == "h264_amf") {
        Some("h264_amf")
    } else if caps.hw_accel_encoders.iter().any(|e| e == "h264_qsv") {
        Some("h264_qsv")
    } else {
        None
    };

    let run_encode = |encoder: &str| -> Result<bool, String> {
        let mut args = vec!["-y", "-hwaccel", "auto", "-i", &input_path, "-c:v", encoder];
        if encoder == "h264_nvenc" {
            args.extend_from_slice(&["-preset", "p1", "-tune", "ll"]);
        } else if encoder == "libx264" {
            args.extend_from_slice(&["-preset", "veryfast", "-tune", "zerolatency"]);
        }
        args.extend_from_slice(&[
            "-pix_fmt",
            "yuv420p",
            "-g",
            "15",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-movflags",
            "+faststart",
            &out_str,
        ]);
        let status = crate::hidden_command("ffmpeg")
            .args(&args)
            .status()
            .map_err(|e| format!("Failed to invoke ffmpeg: {e}"))?;
        Ok(status.success())
    };

    if let Some(enc) = hw_codec {
        if run_encode(enc).unwrap_or(false) {
            return Ok(out_str);
        }
    }

    if !run_encode("libx264")? {
        return Err("FFmpeg proxy transcode exited with an error".to_string());
    }

    Ok(out_str)
}
