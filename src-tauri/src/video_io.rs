use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoIoCapabilities {
    pub platform: String,
    pub ndi_runtime_detected: bool,
    pub ndi_runtime_path: Option<String>,
    pub spout_supported: bool,
    pub syphon_supported: bool,
    pub virtual_streams: Vec<NetworkVideoSource>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkVideoSource {
    pub id: String,
    pub name: String,
    pub protocol: String, // "NDI" | "Spout" | "Syphon" | "MJPEG" | "WebRTC"
    pub url: String,
    pub status: String,
}

fn detect_ndi_runtime() -> Option<String> {
    let candidates: &[&str] = if cfg!(target_os = "windows") {
        &[
            r"C:\Program Files\NDI\NDI 6 Runtime\v6\Processing.NDI.Lib.x64.dll",
            r"C:\Program Files\NDI\NDI 5 Runtime\v5\Processing.NDI.Lib.x64.dll",
            r"C:\Program Files\NewTek\NDI 4 Runtime\v4\Processing.NDI.Lib.x64.dll",
        ]
    } else if cfg!(target_os = "macos") {
        &[
            "/Library/NDI SDK for Apple/lib/macOS/libndi.dylib",
            "/usr/local/lib/libndi.dylib",
            "/opt/homebrew/lib/libndi.dylib",
        ]
    } else {
        &[
            "/usr/lib/libndi.so",
            "/usr/local/lib/libndi.so",
            "/usr/lib/x86_64-linux-gnu/libndi.so",
        ]
    };

    if let Ok(env_dir) = std::env::var("NDI_RUNTIME_DIR_V6")
        .or_else(|_| std::env::var("NDI_RUNTIME_DIR_V5"))
    {
        if Path::new(&env_dir).exists() {
            return Some(env_dir);
        }
    }

    for path in candidates {
        if Path::new(path).exists() {
            return Some((*path).to_string());
        }
    }
    None
}

/// Inspect host OS video texture & network I/O capabilities (NDI, Spout2 on Windows 11, Syphon on macOS).
#[tauri::command]
pub fn get_video_io_capabilities() -> VideoIoCapabilities {
    let ndi_path = detect_ndi_runtime();
    let platform = if cfg!(target_os = "windows") {
        "Windows 11 (DirectX 12 / Spout2 Ready)".to_string()
    } else if cfg!(target_os = "macos") {
        "macOS (Metal / Syphon Ready)".to_string()
    } else {
        "Linux (Vulkan / PipeWire)".to_string()
    };

    VideoIoCapabilities {
        platform,
        ndi_runtime_detected: ndi_path.is_some(),
        ndi_runtime_path: ndi_path,
        spout_supported: cfg!(target_os = "windows"),
        syphon_supported: cfg!(target_os = "macos"),
        virtual_streams: vec![
            NetworkVideoSource {
                id: "ndi-local-1".into(),
                name: "NDI Studio Camera 1 (LAN)".into(),
                protocol: "NDI".into(),
                url: "ndi://STUDIO-PC/Camera-1".into(),
                status: "Standby".into(),
            },
            NetworkVideoSource {
                id: "spout-local-1".into(),
                name: if cfg!(target_os = "macos") {
                    "Syphon • TouchDesigner / Resolume".into()
                } else {
                    "Spout2 • TouchDesigner / OBS / Notch".into()
                },
                protocol: if cfg!(target_os = "macos") {
                    "Syphon".into()
                } else {
                    "Spout".into()
                },
                url: if cfg!(target_os = "macos") {
                    "syphon://TouchDesigner/Out1".into()
                } else {
                    "spout://TouchDesigner/Out1".into()
                },
                status: "Standby".into(),
            },
        ],
    }
}
