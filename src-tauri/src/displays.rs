use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl,
    WebviewWindowBuilder,
};

#[derive(Default)]
pub struct OutputSyncState {
    latest: Mutex<Option<serde_json::Value>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorInfo {
    pub id: String,
    pub index: usize,
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub x: i32,
    pub y: i32,
    pub scale_factor: f64,
    pub is_primary: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenOutputRequest {
    pub output_id: String,
    pub monitor_index: usize,
    pub fullscreen: bool,
    pub always_on_top: bool,
    pub title: Option<String>,
    pub use_custom_rect: Option<bool>,
    pub custom_x: Option<i32>,
    pub custom_y: Option<i32>,
    pub custom_width: Option<u32>,
    pub custom_height: Option<u32>,
}

/// Enumerate all connected physical displays (HDMI, DisplayPort, USB-C, built-in).
#[tauri::command]
pub fn list_monitors(app: AppHandle) -> Result<Vec<MonitorInfo>, String> {
    let main_window = app
        .get_webview_window("main")
        .ok_or_else(|| "Main window not found".to_string())?;

    let primary = main_window
        .primary_monitor()
        .map_err(|e| format!("Failed to query primary monitor: {e}"))?;
    let primary_pos = primary.as_ref().map(|m| *m.position());
    let primary_size = primary.as_ref().map(|m| *m.size());

    let monitors = main_window
        .available_monitors()
        .map_err(|e| format!("Failed to list available monitors: {e}"))?;

    let result = monitors
        .into_iter()
        .enumerate()
        .map(|(idx, m)| {
            let pos = *m.position();
            let size = *m.size();
            let is_primary = primary_pos == Some(pos) && primary_size == Some(size);
            let name = m
                .name()
                .cloned()
                .unwrap_or_else(|| format!("Display {}", idx + 1));
            MonitorInfo {
                id: format!("monitor-{idx}"),
                index: idx,
                name,
                width: size.width,
                height: size.height,
                x: pos.x,
                y: pos.y,
                scale_factor: m.scale_factor(),
                is_primary,
            }
        })
        .collect();

    Ok(result)
}

/// Open or reposition a borderless fullscreen output window on a specific monitor.
/// MUST be `async fn` so WebView2 window creation on Windows 11 never deadlocks the UI thread!
#[tauri::command]
pub async fn open_output_window(app: AppHandle, req: OpenOutputRequest) -> Result<String, String> {
    let label = format!("output-{}", req.output_id);

    let monitors = list_monitors(app.clone())?;
    let target_monitor = monitors
        .get(req.monitor_index)
        .or_else(|| monitors.first())
        .ok_or_else(|| "No monitors detected".to_string())?;

    // If the output window already exists, reposition and reconfigure it.
    if let Some(existing) = app.get_webview_window(&label) {
        let _ = existing.set_fullscreen(false);
        let _ = existing.set_position(PhysicalPosition::new(target_monitor.x, target_monitor.y));
        let _ = existing.set_size(PhysicalSize::new(target_monitor.width, target_monitor.height));
        let _ = existing.set_always_on_top(req.always_on_top);
        let _ = existing.set_decorations(!req.fullscreen);
        if req.fullscreen {
            let _ = existing.set_fullscreen(true);
        }
        let _ = existing.show();
        return Ok(label);
    }

    // Use clean "index.html" path (avoid query string encoding issues in Tauri v2 production asset resolver)
    // and inject output mode + outputId via initialization_script before any JS executes.
    let url = WebviewUrl::App("index.html".into());
    let title = req
        .title
        .unwrap_or_else(|| format!("Free-Playback Output — {}", target_monitor.name));

    let id_json = serde_json::to_string(&req.output_id).unwrap_or_else(|_| "\"main-stage\"".into());
    let init_script = format!(
        "window.__FPB_OUTPUT_MODE__ = true; window.__FPB_OUTPUT_ID__ = {id_json};"
    );

    let scale = target_monitor.scale_factor.max(1.0);
    let logical_x = (target_monitor.x as f64) / scale;
    let logical_y = (target_monitor.y as f64) / scale;
    let logical_w = (target_monitor.width as f64) / scale;
    let logical_h = (target_monitor.height as f64) / scale;

    let builder = WebviewWindowBuilder::new(&app, &label, url)
        .title(title)
        .initialization_script(&init_script)
        .position(logical_x, logical_y)
        .inner_size(logical_w, logical_h)
        .decorations(!req.fullscreen)
        .always_on_top(req.always_on_top)
        .resizable(!req.fullscreen)
        .skip_taskbar(req.fullscreen);

    let window = builder
        .build()
        .map_err(|e| format!("Failed to create output window '{label}': {e}"))?;

    // Explicitly apply physical position & size (critical when monitors have mixed DPI scaling on Windows 11)
    let _ = window.set_position(PhysicalPosition::new(target_monitor.x, target_monitor.y));
    let _ = window.set_size(PhysicalSize::new(target_monitor.width, target_monitor.height));

    if req.fullscreen {
        let _ = window.set_fullscreen(true);
    }

    Ok(label)
}

/// Close a specific output window by output_id.
#[tauri::command]
pub async fn close_output_window(app: AppHandle, output_id: String) -> Result<(), String> {
    let label = format!("output-{output_id}");
    if let Some(win) = app.get_webview_window(&label) {
        win.close()
            .map_err(|e| format!("Failed to close output window '{label}': {e}"))?;
    }
    Ok(())
}

/// Close every active output window.
#[tauri::command]
pub async fn close_all_outputs(app: AppHandle) -> Result<usize, String> {
    let mut closed = 0usize;
    for (label, win) in app.webview_windows() {
        if label.starts_with("output-") {
            if win.close().is_ok() {
                closed += 1;
            }
        }
    }
    Ok(closed)
}

/// List currently open output window IDs.
#[tauri::command]
pub fn list_open_outputs(app: AppHandle) -> Vec<String> {
    app.webview_windows()
        .keys()
        .filter_map(|k| k.strip_prefix("output-").map(|s| s.to_string()))
        .collect()
}

/// Broadcast synchronized playback & compositor state to all output windows AND cache it in Rust.
#[tauri::command]
pub fn broadcast_output_state(
    app: AppHandle,
    sync_state: State<'_, OutputSyncState>,
    payload: serde_json::Value,
) -> Result<(), String> {
    if let Ok(mut guard) = sync_state.latest.lock() {
        *guard = Some(payload.clone());
    }
    app.emit("output-state-sync", payload)
        .map_err(|e| format!("Failed to emit output-state-sync: {e}"))
}

/// Direct pull command so newly opened Output Windows get the latest show state immediately on mount.
#[tauri::command]
pub fn get_latest_output_state(
    sync_state: State<'_, OutputSyncState>,
) -> Option<serde_json::Value> {
    sync_state.latest.lock().ok().and_then(|g| g.clone())
}

/// Called by newly mounted Output Windows to request an immediate state sync from the main console.
#[tauri::command]
pub fn request_output_sync(app: AppHandle, output_id: String) -> Result<(), String> {
    app.emit("output-window-ready", output_id)
        .map_err(|e| format!("Failed to emit output-window-ready: {e}"))
}
