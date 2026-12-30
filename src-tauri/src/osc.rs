use rosc::{OscPacket, OscType};
use serde::Serialize;
use std::net::UdpSocket;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::thread::{self, JoinHandle};
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OscStatus {
    pub running: bool,
    pub port: u16,
    pub last_message: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OscCommandEvent {
    pub address: String,
    pub args: Vec<serde_json::Value>,
}

pub struct OscServerState {
    running: Arc<AtomicBool>,
    port: Mutex<u16>,
    last_message: Arc<Mutex<Option<String>>>,
    handle: Mutex<Option<JoinHandle<()>>>,
}

impl Default for OscServerState {
    fn default() -> Self {
        Self {
            running: Arc::new(AtomicBool::new(false)),
            port: Mutex::new(8000),
            last_message: Arc::new(Mutex::new(None)),
            handle: Mutex::new(None),
        }
    }
}

fn osc_type_to_json(arg: &OscType) -> serde_json::Value {
    match arg {
        OscType::Int(v) => serde_json::json!(v),
        OscType::Float(v) => serde_json::json!(v),
        OscType::String(v) => serde_json::json!(v),
        OscType::Bool(v) => serde_json::json!(v),
        OscType::Double(v) => serde_json::json!(v),
        OscType::Long(v) => serde_json::json!(v),
        _ => serde_json::Value::Null,
    }
}

fn handle_packet(packet: OscPacket, app: &AppHandle, last_message: &Arc<Mutex<Option<String>>>) {
    match packet {
        OscPacket::Message(msg) => {
            let args: Vec<serde_json::Value> = msg.args.iter().map(osc_type_to_json).collect();
            let summary = format!("{} {:?}", msg.addr, args);
            if let Ok(mut guard) = last_message.lock() {
                *guard = Some(summary);
            }
            let _ = app.emit(
                "osc-command",
                OscCommandEvent {
                    address: msg.addr,
                    args,
                },
            );
        }
        OscPacket::Bundle(bundle) => {
            for p in bundle.content {
                handle_packet(p, app, last_message);
            }
        }
    }
}

#[tauri::command]
pub fn start_osc_server(
    app: AppHandle,
    state: State<'_, OscServerState>,
    port: u16,
) -> Result<OscStatus, String> {
    // Stop any previously running server cleanly
    stop_osc_internal(&state);

    let socket = UdpSocket::bind(("0.0.0.0", port))
        .map_err(|e| format!("Could not bind UDP port {port} for OSC: {e}"))?;
    socket
        .set_read_timeout(Some(Duration::from_millis(200)))
        .map_err(|e| format!("Failed to configure OSC socket timeout: {e}"))?;

    state.running.store(true, Ordering::SeqCst);
    if let Ok(mut p) = state.port.lock() {
        *p = port;
    }

    let running = Arc::clone(&state.running);
    let last_message = Arc::clone(&state.last_message);
    let app_clone = app.clone();

    let join_handle = thread::spawn(move || {
        let mut buf = [0u8; 4096];
        while running.load(Ordering::SeqCst) {
            match socket.recv_from(&mut buf) {
                Ok((size, _addr)) => {
                    if let Ok((_, packet)) = rosc::decoder::decode_udp(&buf[..size]) {
                        handle_packet(packet, &app_clone, &last_message);
                    }
                }
                Err(_) => {
                    // Timeout or transient error; loop checks running flag
                }
            }
        }
    });

    if let Ok(mut h) = state.handle.lock() {
        *h = Some(join_handle);
    }

    Ok(get_osc_status(state))
}

fn stop_osc_internal(state: &OscServerState) {
    state.running.store(false, Ordering::SeqCst);
    if let Ok(mut h) = state.handle.lock() {
        if let Some(handle) = h.take() {
            let _ = handle.join();
        }
    }
}

#[tauri::command]
pub fn stop_osc_server(state: State<'_, OscServerState>) -> OscStatus {
    stop_osc_internal(&state);
    get_osc_status(state)
}

#[tauri::command]
pub fn get_osc_status(state: State<'_, OscServerState>) -> OscStatus {
    let running = state.running.load(Ordering::SeqCst);
    let port = state.port.lock().map(|p| *p).unwrap_or(8000);
    let last_message = state
        .last_message
        .lock()
        .ok()
        .and_then(|m| m.clone());
    OscStatus {
        running,
        port,
        last_message,
    }
}
