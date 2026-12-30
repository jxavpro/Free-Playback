use serde::{Deserialize, Serialize};
use std::net::UdpSocket;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, State};

const ARTNET_HEADER: &[u8; 8] = b"Art-Net\0";
const OPCODE_DMX: u16 = 0x5000;
const OPCODE_POLL: u16 = 0x2000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtNetConfig {
    pub port: u16,
    pub universe: u16,
    pub start_address: u16, // 1-based DMX address (1..505)
}

impl Default for ArtNetConfig {
    fn default() -> Self {
        Self {
            port: 6454,
            universe: 0,
            start_address: 1,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtNetStatus {
    pub running: bool,
    pub port: u16,
    pub universe: u16,
    pub start_address: u16,
    pub packets_received: u64,
    pub last_sender: Option<String>,
    pub dmx_preview: Vec<u8>, // First 32 channels starting at start_address
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtNetDmxEvent {
    pub universe: u16,
    pub start_address: u16,
    pub channels: Vec<u8>, // Slice starting at start_address (up to 32 channels)
    pub sender: String,
}

pub struct ArtNetState {
    running: Arc<AtomicBool>,
    config: Arc<Mutex<ArtNetConfig>>,
    packets_received: Arc<Mutex<u64>>,
    last_sender: Arc<Mutex<Option<String>>>,
    dmx_buffer: Arc<Mutex<Vec<u8>>>,
    handle: Mutex<Option<JoinHandle<()>>>,
}

impl Default for ArtNetState {
    fn default() -> Self {
        Self {
            running: Arc::new(AtomicBool::new(false)),
            config: Arc::new(Mutex::new(ArtNetConfig::default())),
            packets_received: Arc::new(Mutex::new(0)),
            last_sender: Arc::new(Mutex::new(None)),
            dmx_buffer: Arc::new(Mutex::new(vec![0u8; 512])),
            handle: Mutex::new(None),
        }
    }
}

fn stop_artnet_internal(state: &ArtNetState) {
    state.running.store(false, Ordering::SeqCst);
    if let Ok(mut h) = state.handle.lock() {
        if let Some(handle) = h.take() {
            let _ = handle.join();
        }
    }
}

#[tauri::command]
pub fn start_artnet_server(
    app: AppHandle,
    state: State<'_, ArtNetState>,
    config: ArtNetConfig,
) -> Result<ArtNetStatus, String> {
    stop_artnet_internal(&state);

    let safe_cfg = ArtNetConfig {
        port: if config.port == 0 { 6454 } else { config.port },
        universe: config.universe,
        start_address: config.start_address.clamp(1, 505),
    };

    let socket = UdpSocket::bind(("0.0.0.0", safe_cfg.port))
        .map_err(|e| format!("Failed to bind Art-Net UDP port {}: {e}", safe_cfg.port))?;
    socket
        .set_read_timeout(Some(Duration::from_millis(150)))
        .map_err(|e| format!("Failed to configure Art-Net socket timeout: {e}"))?;

    if let Ok(mut cfg_guard) = state.config.lock() {
        *cfg_guard = safe_cfg.clone();
    }
    state.running.store(true, Ordering::SeqCst);

    let running = Arc::clone(&state.running);
    let cfg_arc = Arc::clone(&state.config);
    let pkt_count = Arc::clone(&state.packets_received);
    let last_sender = Arc::clone(&state.last_sender);
    let dmx_buf = Arc::clone(&state.dmx_buffer);
    let app_clone = app.clone();

    let join_handle = thread::spawn(move || {
        let mut buf = [0u8; 1024];
        let mut last_emit = Instant::now() - Duration::from_secs(1);

        while running.load(Ordering::SeqCst) {
            match socket.recv_from(&mut buf) {
                Ok((len, src_addr)) => {
                    if len < 12 || &buf[0..8] != ARTNET_HEADER {
                        continue;
                    }
                    let opcode = u16::from_le_bytes([buf[8], buf[9]]);

                    if opcode == OPCODE_DMX && len >= 18 {
                        let universe = u16::from_le_bytes([buf[14], buf[15]]);
                        let dmx_len = u16::from_be_bytes([buf[16], buf[17]]) as usize;
                        let target_cfg = cfg_arc.lock().map(|c| c.clone()).unwrap_or_default();

                        if universe == target_cfg.universe && len >= 18 + dmx_len.min(512) {
                            let payload = &buf[18..18 + dmx_len.min(512)];
                            if let Ok(mut g) = dmx_buf.lock() {
                                for (i, b) in payload.iter().enumerate() {
                                    g[i] = *b;
                                }
                            }
                            if let Ok(mut c) = pkt_count.lock() {
                                *c += 1;
                            }
                            let sender_str = src_addr.ip().to_string();
                            if let Ok(mut s) = last_sender.lock() {
                                *s = Some(sender_str.clone());
                            }

                            // Emit at most ~30Hz to keep UI responsive
                            if last_emit.elapsed() >= Duration::from_millis(33) {
                                last_emit = Instant::now();
                                let start_idx = (target_cfg.start_address.saturating_sub(1)) as usize;
                                let end_idx = (start_idx + 32).min(512);
                                let slice = dmx_buf
                                    .lock()
                                    .map(|g| g[start_idx..end_idx].to_vec())
                                    .unwrap_or_default();
                                let _ = app_clone.emit(
                                    "artnet-dmx-frame",
                                    ArtNetDmxEvent {
                                        universe,
                                        start_address: target_cfg.start_address,
                                        channels: slice,
                                        sender: sender_str,
                                    },
                                );
                            }
                        }
                    } else if opcode == OPCODE_POLL {
                        // Minimal ArtPoll acknowledgment logging
                        if let Ok(mut s) = last_sender.lock() {
                            *s = Some(format!("{} (ArtPoll)", src_addr.ip()));
                        }
                    }
                }
                Err(_) => {
                    // Timeout; re-check running flag
                }
            }
        }
    });

    if let Ok(mut h) = state.handle.lock() {
        *h = Some(join_handle);
    }

    Ok(get_artnet_status(state))
}

#[tauri::command]
pub fn stop_artnet_server(state: State<'_, ArtNetState>) -> ArtNetStatus {
    stop_artnet_internal(&state);
    get_artnet_status(state)
}

#[tauri::command]
pub fn get_artnet_status(state: State<'_, ArtNetState>) -> ArtNetStatus {
    let running = state.running.load(Ordering::SeqCst);
    let cfg = state.config.lock().map(|c| c.clone()).unwrap_or_default();
    let packets_received = state.packets_received.lock().map(|c| *c).unwrap_or(0);
    let last_sender = state.last_sender.lock().ok().and_then(|s| s.clone());
    let start_idx = (cfg.start_address.saturating_sub(1)) as usize;
    let end_idx = (start_idx + 32).min(512);
    let dmx_preview = state
        .dmx_buffer
        .lock()
        .map(|g| g[start_idx..end_idx].to_vec())
        .unwrap_or_else(|_| vec![0u8; 32]);

    ArtNetStatus {
        running,
        port: cfg.port,
        universe: cfg.universe,
        start_address: cfg.start_address,
        packets_received,
        last_sender,
        dmx_preview,
    }
}

/// Send an Art-Net v4 DMX512 packet to a target IP (or broadcast address) on UDP 6454.
#[tauri::command]
pub fn send_artnet_dmx(
    target_ip: String,
    universe: u16,
    channels: Vec<u8>,
) -> Result<(), String> {
    let socket = UdpSocket::bind("0.0.0.0:0")
        .map_err(|e| format!("Failed to bind UDP socket for Art-Net transmit: {e}"))?;
    let _ = socket.set_broadcast(true);

    let dmx_len = channels.len().clamp(2, 512);
    // Art-Net spec requires even DMX length
    let padded_len = if dmx_len % 2 == 1 { dmx_len + 1 } else { dmx_len };

    let mut packet = Vec::with_capacity(18 + padded_len);
    packet.extend_from_slice(ARTNET_HEADER);
    packet.extend_from_slice(&OPCODE_DMX.to_le_bytes());
    packet.extend_from_slice(&14u16.to_be_bytes()); // ProtVer 14
    packet.push(0); // Sequence
    packet.push(0); // Physical
    packet.extend_from_slice(&universe.to_le_bytes());
    packet.extend_from_slice(&(padded_len as u16).to_be_bytes());
    packet.extend_from_slice(&channels[..channels.len().min(512)]);
    while packet.len() < 18 + padded_len {
        packet.push(0);
    }

    let addr = if target_ip.contains(':') {
        target_ip
    } else {
        format!("{target_ip}:6454")
    };

    socket
        .send_to(&packet, &addr)
        .map_err(|e| format!("Failed to send Art-Net packet to {addr}: {e}"))?;

    Ok(())
}
