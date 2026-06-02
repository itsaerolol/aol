use std::process::{Child, Command};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tauri::AppHandle;
use tauri_plugin_notification::NotificationExt;
use tokio::time::sleep;

use crate::events::{emit, AOLEvent};

pub struct ProcessManager {
    pub child: Mutex<Option<Child>>,
    pub aol_root: String,
    pub python_exe: String,
}

impl ProcessManager {
    pub fn new(aol_root: String, python_exe: String) -> Self {
        Self {
            child: Mutex::new(None),
            aol_root,
            python_exe,
        }
    }

    /// Spawn aol_c2.py as a child process. No-op if already running.
    pub fn spawn_aol(&self) -> Result<(), String> {
        let mut guard = self.child.lock().unwrap();
        if guard.is_some() {
            return Ok(());
        }
        let child = Command::new(&self.python_exe)
            .arg("aol_c2.py")
            .current_dir(&self.aol_root)
            .spawn()
            .map_err(|e| format!("Failed to spawn aol_c2.py: {e}"))?;
        *guard = Some(child);
        Ok(())
    }

    /// Kill the managed child process cleanly.
    pub fn kill_aol(&self) {
        let mut guard = self.child.lock().unwrap();
        if let Some(mut c) = guard.take() {
            let _ = c.kill();
            let _ = c.wait();
        }
    }

    /// Check if the child process has already exited on its own and clear the handle.
    /// Returns the exit code if it exited, None if still running or no child.
    pub fn poll_exit(&self) -> Option<Option<i32>> {
        let mut guard = self.child.lock().unwrap();
        match guard.as_mut() {
            Some(c) => match c.try_wait() {
                Ok(Some(status)) => {
                    let code = status.code();
                    *guard = None;
                    Some(code)
                }
                _ => None,
            },
            None => None,
        }
    }
}

/// Shared restart logic — used by both the tray menu handler and the IPC command.
/// Posts /shutdown to Python, waits for child exit, re-spawns under Rust ownership.
pub async fn restart_backend_inner(
    app: &AppHandle,
    pm: &Arc<ProcessManager>,
) -> Result<(), String> {
    emit(app, AOLEvent::BackendRestarting);

    // Ask Python to shut down cleanly (existing /shutdown endpoint)
    let _ = reqwest::Client::new()
        .post("http://localhost:45139/shutdown")
        .send()
        .await;

    // Wait for the child to exit, max 10 seconds then force kill
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        if let Some(_code) = pm.poll_exit() {
            break;
        }
        if Instant::now() > deadline {
            pm.kill_aol();
            break;
        }
        sleep(Duration::from_millis(200)).await;
    }

    // Brief pause for the port to free
    sleep(Duration::from_millis(500)).await;

    // Fresh spawn — Rust holds the new child handle
    pm.spawn_aol()?;

    // Poll until backend responds, max 10 seconds
    for _ in 0..20 {
        sleep(Duration::from_millis(500)).await;
        let ok = reqwest::get("http://localhost:45139/status")
            .await
            .map(|r| r.status().is_success())
            .unwrap_or(false);
        if ok {
            emit(app, AOLEvent::BackendOnline);
            return Ok(());
        }
    }

    Err("Backend did not come online within 10s after restart".into())
}

/// Health-check loop. Runs once per 30 seconds, detects crashes, fires native notifications,
/// and detects Filter Agent completion (running → stopped transition).
pub async fn health_loop(app: AppHandle, pm: Arc<ProcessManager>) {
    let mut prev_fa_running = false;

    loop {
        sleep(Duration::from_secs(30)).await;

        match reqwest::get("http://localhost:45139/status").await {
            Ok(resp) if resp.status().is_success() => {
                if let Ok(json) = resp.json::<serde_json::Value>().await {
                    let fa_running = json["filter_agent"].as_str() == Some("running");
                    let sp_state = json["screenpipe"].as_str().unwrap_or("unknown");
                    let fa_state = if fa_running { "running" } else { "idle" };

                    // FA completion: running → stopped
                    if prev_fa_running && !fa_running {
                        emit(&app, AOLEvent::FilterAgentComplete);
                        let _ = app
                            .notification()
                            .builder()
                            .title("Filter Agent Complete")
                            .body("Memory extraction finished.")
                            .show();
                    }
                    prev_fa_running = fa_running;

                    // Update tray tooltip with live status
                    if let Some(tray) = app.tray_by_id("main") {
                        let label = format!("AOL C2 — SP: {sp_state}  FA: {fa_state}");
                        let _ = tray.set_tooltip(Some(label));
                    }
                }
            }
            _ => {
                // Backend not responding — capture exit code, fire crash event
                let exit_code = pm.poll_exit().flatten();
                pm.kill_aol();
                emit(&app, AOLEvent::BackendCrashed { exit_code });

                let _ = app
                    .notification()
                    .builder()
                    .title("AOL C2 — Backend Crashed")
                    .body(format!(
                        "aol_c2.py exited (code {exit_code:?}). Restarting…"
                    ))
                    .show();

                sleep(Duration::from_secs(2)).await;
                let _ = pm.spawn_aol();
            }
        }
    }
}
