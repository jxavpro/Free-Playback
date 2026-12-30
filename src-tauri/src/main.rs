// Prevents additional console window on Windows in release builds
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

// Force Windows 11 dual-GPU systems (Optimus / Switchable Graphics) to run
// Free-Playback on the discrete high-performance NVIDIA or AMD GPU.
#[cfg(target_os = "windows")]
#[no_mangle]
pub static NvOptimusEnablement: u32 = 1;

#[cfg(target_os = "windows")]
#[no_mangle]
pub static AmdPowerXpressRequestHighPerformance: u32 = 1;

fn main() {
    free_playback_lib::run()
}
