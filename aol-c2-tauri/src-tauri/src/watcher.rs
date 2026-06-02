use std::path::Path;
use std::sync::mpsc;

use notify::{Config, RecommendedWatcher, RecursiveMode, Watcher};
use tauri::AppHandle;

use crate::events::{emit, AOLEvent};

/// Watches the memory directory for new or modified files and emits MemoryUpdated events.
/// Returns the watcher — caller must keep it alive (store in app state).
pub fn start(app: AppHandle, memory_dir: String) -> notify::Result<RecommendedWatcher> {
    let (tx, rx) = mpsc::channel();
    let mut watcher = RecommendedWatcher::new(tx, Config::default())?;
    watcher.watch(Path::new(&memory_dir), RecursiveMode::Recursive)?;

    std::thread::spawn(move || {
        for res in rx {
            if let Ok(event) = res {
                let is_write = matches!(
                    event.kind,
                    notify::EventKind::Create(_) | notify::EventKind::Modify(_)
                );
                if is_write {
                    let path = event
                        .paths
                        .first()
                        .and_then(|p| p.to_str())
                        .unwrap_or("")
                        .to_string();
                    emit(&app, AOLEvent::MemoryUpdated { path });
                }
            }
        }
    });

    Ok(watcher)
}
