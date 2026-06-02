use serde::Serialize;
use tauri::{AppHandle, Emitter};

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
pub enum AOLEvent {
    BackendReady,
    BackendCrashed { exit_code: Option<i32> },
    BackendRestarting,
    BackendOnline,
    MemoryUpdated { path: String },
    ProcessStats { pid: u32, cpu: f32, memory_mb: u64 },
    FilterAgentComplete,
}

/// Single emit point — all Rust→React events go through here.
/// Adding a new event: add a variant above, add a matching type in src/events.ts.
pub fn emit(app: &AppHandle, event: AOLEvent) {
    let _ = app.emit("aol-event", event);
}
