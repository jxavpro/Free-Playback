mod artnet;
mod decklink;
mod displays;
mod gpu_engine;
mod media_engine;
mod native_decoder;
mod osc;
mod video_io;

use artnet::ArtNetState;
use decklink::DeckLinkState;
use displays::OutputSyncState;
use gpu_engine::NativeGpuState;
use osc::OscServerState;

/// Spawns a subprocess without flashing a CMD console window on Windows 11.
pub fn hidden_command(program: &str) -> std::process::Command {
    #[allow(unused_mut)]
    let mut cmd = std::process::Command::new(program);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

#[tauri::command]
fn save_show_file(path: String, contents: String) -> Result<(), String> {
    std::fs::write(&path, contents).map_err(|e| format!("Failed to save show file '{path}': {e}"))
}

#[tauri::command]
fn read_show_file(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| format!("Failed to read show file '{path}': {e}"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Log any Rust panic to %TEMP%/free-playback-crash.log for easy Windows diagnostics
    std::panic::set_hook(Box::new(|info| {
        let log_path = std::env::temp_dir().join("free-playback-crash.log");
        let _ = std::fs::write(log_path, format!("Free-Playback Panic: {info}\n"));
    }));

    // Keep GPU rasterization enabled without forcing experimental zero-copy / D3D11 flags
    // that can crash Intel Iris Xe WebView2 drivers on Windows 11.
    #[cfg(target_os = "windows")]
    {
        if std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").is_err() {
            std::env::set_var(
                "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
                "--ignore-gpu-blocklist --autoplay-policy=no-user-gesture-required",
            );
        }
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(OscServerState::default())
        .manage(ArtNetState::default())
        .manage(DeckLinkState::default())
        .manage(OutputSyncState::default())
        .manage(NativeGpuState::default())
        .invoke_handler(tauri::generate_handler![
            save_show_file,
            read_show_file,
            displays::list_monitors,
            displays::open_output_window,
            displays::close_output_window,
            displays::close_all_outputs,
            displays::list_open_outputs,
            displays::broadcast_output_state,
            displays::get_latest_output_state,
            displays::request_output_sync,
            gpu_engine::get_native_gpu_info,
            gpu_engine::list_native_audio_devices,
            gpu_engine::update_native_gpu_state,
            gpu_engine::sync_native_clock,
            gpu_engine::open_native_output,
            gpu_engine::close_native_output,
            gpu_engine::close_all_native_outputs,
            osc::start_osc_server,
            osc::stop_osc_server,
            osc::get_osc_status,
            artnet::start_artnet_server,
            artnet::stop_artnet_server,
            artnet::get_artnet_status,
            artnet::send_artnet_dmx,
            decklink::get_decklink_status,
            decklink::start_decklink_output,
            decklink::stop_decklink_output,
            decklink::push_decklink_frame,
            video_io::get_video_io_capabilities,
            media_engine::get_media_engine_status,
            media_engine::probe_media_file,
            media_engine::transcode_to_proxy,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Free-Playback");
}
