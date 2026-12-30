mod artnet;
mod decklink;
mod displays;
mod media_engine;
mod osc;
mod video_io;

use artnet::ArtNetState;
use decklink::DeckLinkState;
use displays::OutputSyncState;
use osc::OscServerState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(OscServerState::default())
        .manage(ArtNetState::default())
        .manage(DeckLinkState::default())
        .manage(OutputSyncState::default())
        .invoke_handler(tauri::generate_handler![
            displays::list_monitors,
            displays::open_output_window,
            displays::close_output_window,
            displays::close_all_outputs,
            displays::list_open_outputs,
            displays::broadcast_output_state,
            displays::get_latest_output_state,
            displays::request_output_sync,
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
