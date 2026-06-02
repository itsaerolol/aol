use sysinfo::{Pid, System};

/// Returns CPU usage (%) and memory (MB) for the given PID.
/// Called from React every 30s via invoke('get_process_stats', { pid }).
#[tauri::command]
pub fn get_process_stats(pid: u32) -> Option<serde_json::Value> {
    let mut sys = System::new_all();
    sys.refresh_all();
    sys.process(Pid::from_u32(pid)).map(|p| {
        serde_json::json!({
            "cpu": p.cpu_usage(),
            "memory_mb": p.memory() / 1_024,
        })
    })
}
