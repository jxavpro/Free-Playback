use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::Path;
use std::process::{Child, Stdio};
use std::sync::Mutex;
use tauri::State;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeckLinkDeviceInfo {
    pub id: String,
    pub index: usize,
    pub name: String,
    pub supports_key_and_fill: bool,
    pub supports_4k: bool,
    pub detected_via: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeckLinkConfig {
    pub device_name: String,
    pub format: String,       // "1080p59.94" | "1080p60" | "1080p30" | "1080i59.94" | "2160p30" | "2160p60"
    pub pixel_format: String, // "uyvy422" | "yuv422p10" | "bgra"
    pub key_mode: String,     // "off" | "external" | "internal"
    pub audio_channels: u8,   // 2 | 8 | 16
}

impl Default for DeckLinkConfig {
    fn default() -> Self {
        Self {
            device_name: "DeckLink Duo (1)".to_string(),
            format: "1080p59.94".to_string(),
            pixel_format: "uyvy422".to_string(),
            key_mode: "external".to_string(),
            audio_channels: 2,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeckLinkStatus {
    pub runtime_detected: bool,
    pub runtime_path: Option<String>,
    pub ffmpeg_decklink_compiled: bool,
    pub devices: Vec<DeckLinkDeviceInfo>,
    pub active: bool,
    pub active_config: DeckLinkConfig,
    pub status_message: String,
}

pub struct DeckLinkState {
    config: Mutex<DeckLinkConfig>,
    process: Mutex<Option<Child>>,
    active: Mutex<bool>,
    status_message: Mutex<String>,
}

impl Default for DeckLinkState {
    fn default() -> Self {
        Self {
            config: Mutex::new(DeckLinkConfig::default()),
            process: Mutex::new(None),
            active: Mutex::new(false),
            status_message: Mutex::new("Standby — Ready for Blackmagic Desktop Video".to_string()),
        }
    }
}

fn detect_decklink_runtime() -> Option<String> {
    let candidates: &[&str] = if cfg!(target_os = "windows") {
        &[
            r"C:\Windows\System32\DeckLinkAPI64.dll",
            r"C:\Program Files\Blackmagic Design\Blackmagic Desktop Video\DeckLinkAPI64.dll",
            r"C:\Program Files (x86)\Blackmagic Design\Blackmagic Desktop Video",
        ]
    } else if cfg!(target_os = "macos") {
        &[
            "/Library/Frameworks/DeckLinkAPI.framework",
            "/Library/Application Support/Blackmagic Design/Blackmagic Desktop Video",
        ]
    } else {
        &[
            "/usr/lib/libDeckLinkAPI.so",
            "/usr/lib/x86_64-linux-gnu/libDeckLinkAPI.so",
        ]
    };

    for p in candidates {
        if Path::new(p).exists() {
            return Some((*p).to_string());
        }
    }
    None
}

fn check_ffmpeg_decklink_support() -> bool {
    let output = crate::hidden_command("ffmpeg")
        .args(["-hide_banner", "-devices"])
        .output();
    match output {
        Ok(out) => {
            let stdout = String::from_utf8_lossy(&out.stdout);
            let stderr = String::from_utf8_lossy(&out.stderr);
            stdout.contains("decklink") || stderr.contains("decklink")
        }
        Err(_) => false,
    }
}

fn enumerate_decklink_devices(ffmpeg_has_decklink: bool) -> Vec<DeckLinkDeviceInfo> {
    let mut devices = Vec::new();

    // 1. Try FFmpeg DeckLink device enumeration (returns exact DeckLink API names on Win/Mac/Linux)
    if ffmpeg_has_decklink {
        if let Ok(out) = crate::hidden_command("ffmpeg")
            .args(["-hide_banner", "-f", "decklink", "-list_devices", "1", "-i", "dummy"])
            .output()
        {
            let text = String::from_utf8_lossy(&out.stderr);
            for line in text.lines() {
                if let Some(start) = line.find('\'') {
                    if let Some(end) = line[start + 1..].find('\'') {
                        let name = line[start + 1..start + 1 + end].trim().to_string();
                        if !name.is_empty() {
                            let idx = devices.len();
                            let lower = name.to_lowercase();
                            devices.push(DeckLinkDeviceInfo {
                                id: format!("decklink-{idx}"),
                                index: idx,
                                name,
                                supports_key_and_fill: lower.contains("duo")
                                    || lower.contains("quad")
                                    || lower.contains("extreme")
                                    || lower.contains("8k")
                                    || lower.contains("ultrastudio"),
                                supports_4k: lower.contains("4k")
                                    || lower.contains("8k")
                                    || lower.contains("extreme"),
                                detected_via: "DeckLink SDK / FFmpeg".to_string(),
                            });
                        }
                    }
                }
            }
        }
    }

    // 2. On Windows, also query Plug-and-Play Blackmagic hardware via PowerShell if FFmpeg didn't list any
    #[cfg(target_os = "windows")]
    if devices.is_empty() {
        if let Ok(out) = crate::hidden_command("powershell")
            .args([
                "-NoProfile",
                "-Command",
                "Get-PnpDevice -PresentOnly | Where-Object { $_.FriendlyName -match 'Blackmagic|DeckLink|UltraStudio' } | Select-Object -ExpandProperty FriendlyName",
            ])
            .output()
        {
            let text = String::from_utf8_lossy(&out.stdout);
            for line in text.lines() {
                let name = line.trim().to_string();
                if !name.is_empty() {
                    let idx = devices.len();
                    devices.push(DeckLinkDeviceInfo {
                        id: format!("decklink-pnp-{idx}"),
                        index: idx,
                        name,
                        supports_key_and_fill: true,
                        supports_4k: true,
                        detected_via: "Windows PnP Driver".to_string(),
                    });
                }
            }
        }
    }

    devices
}

fn parse_format_dims(format: &str) -> (&'static str, &'static str) {
    match format {
        "1080p60" => ("1920x1080", "60"),
        "1080p30" => ("1920x1080", "30"),
        "1080i59.94" => ("1920x1080", "30000/1001"),
        "2160p30" => ("3840x2160", "30"),
        "2160p60" => ("3840x2160", "60"),
        _ => ("1920x1080", "60000/1001"), // 1080p59.94 broadcast default
    }
}

#[tauri::command]
pub fn get_decklink_status(state: State<'_, DeckLinkState>) -> DeckLinkStatus {
    let runtime_path = detect_decklink_runtime();
    let ffmpeg_decklink_compiled = check_ffmpeg_decklink_support();
    let devices = enumerate_decklink_devices(ffmpeg_decklink_compiled);
    let active = state.active.lock().map(|a| *a).unwrap_or(false);
    let active_config = state.config.lock().map(|c| c.clone()).unwrap_or_default();
    let status_message = state
        .status_message
        .lock()
        .map(|m| m.clone())
        .unwrap_or_default();

    DeckLinkStatus {
        runtime_detected: runtime_path.is_some(),
        runtime_path,
        ffmpeg_decklink_compiled,
        devices,
        active,
        active_config,
        status_message,
    }
}

fn stop_decklink_internal(state: &DeckLinkState) {
    if let Ok(mut proc_guard) = state.process.lock() {
        if let Some(mut child) = proc_guard.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
    if let Ok(mut act) = state.active.lock() {
        *act = false;
    }
    if let Ok(mut msg) = state.status_message.lock() {
        *msg = "SDI Output Stopped".to_string();
    }
}

/// Start Blackmagic DeckLink SDI output (supports Single Fill, External Dual-Link Key+Fill, or Internal Key).
#[tauri::command]
pub fn start_decklink_output(
    state: State<'_, DeckLinkState>,
    config: DeckLinkConfig,
) -> Result<DeckLinkStatus, String> {
    stop_decklink_internal(&state);

    if let Ok(mut cfg) = state.config.lock() {
        *cfg = config.clone();
    }

    let runtime_detected = detect_decklink_runtime().is_some();
    let ffmpeg_dl = check_ffmpeg_decklink_support();

    if !runtime_detected {
        if let Ok(mut msg) = state.status_message.lock() {
            *msg = "Blackmagic Desktop Video driver not installed on this machine".to_string();
        }
        return Err(
            "Blackmagic Desktop Video driver was not detected. Install Blackmagic Desktop Video for Windows 11 / macOS to enable SDI hardware output."
                .to_string(),
        );
    }

    if !ffmpeg_dl {
        if let Ok(mut msg) = state.status_message.lock() {
            *msg = "Desktop Video detected, but FFmpeg on PATH was built without --enable-decklink".to_string();
        }
        return Err(
            "Blackmagic Desktop Video is installed, but the FFmpeg binary on PATH was not compiled with DeckLink support (--enable-decklink)."
                .to_string(),
        );
    }

    let (size, fps) = parse_format_dims(&config.format);
    let mut args = vec![
        "-y".to_string(),
        "-f".to_string(),
        "rawvideo".to_string(),
        "-pix_fmt".to_string(),
        "bgra".to_string(),
        "-s".to_string(),
        size.to_string(),
        "-r".to_string(),
        fps.to_string(),
        "-i".to_string(),
        "pipe:0".to_string(),
        "-f".to_string(),
        "decklink".to_string(),
        "-pix_fmt".to_string(),
        config.pixel_format.clone(),
    ];

    if config.key_mode == "external" || config.key_mode == "internal" {
        args.push("-preroll".to_string());
        args.push("0.1".to_string());
    }

    args.push(config.device_name.clone());

    let child = crate::hidden_command("ffmpeg")
        .args(&args)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Failed to start DeckLink SDI output pipeline: {e}"))?;

    if let Ok(mut proc_guard) = state.process.lock() {
        *proc_guard = Some(child);
    }
    if let Ok(mut act) = state.active.lock() {
        *act = true;
    }
    if let Ok(mut msg) = state.status_message.lock() {
        *msg = format!(
            "LIVE SDI → {} ({} • {} • Key: {})",
            config.device_name, config.format, config.pixel_format, config.key_mode
        );
    }

    Ok(get_decklink_status(state))
}

#[tauri::command]
pub fn stop_decklink_output(state: State<'_, DeckLinkState>) -> DeckLinkStatus {
    stop_decklink_internal(&state);
    get_decklink_status(state)
}

/// Push a raw BGRA frame buffer into the active DeckLink SDI pipe.
#[tauri::command]
pub fn push_decklink_frame(state: State<'_, DeckLinkState>, frame_bgra: Vec<u8>) -> Result<(), String> {
    if let Ok(mut proc_guard) = state.process.lock() {
        if let Some(child) = proc_guard.as_mut() {
            if let Some(stdin) = child.stdin.as_mut() {
                stdin
                    .write_all(&frame_bgra)
                    .map_err(|e| format!("DeckLink frame pipe error: {e}"))?;
            }
        }
    }
    Ok(())
}
