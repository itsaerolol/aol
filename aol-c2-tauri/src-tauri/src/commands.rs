/// All IPC commands exposed to React live here.
/// To add a new command: write the fn, add it to generate_handler! in main.rs.
use std::fs;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
use tauri_plugin_autostart::AutoLaunchManager;

use crate::process::{restart_backend_inner, ProcessManager};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Settings {
    pub aol_root: String,
    pub python_exe: String,
    pub memory_dir: String,
    pub api_url: String,
    pub autostart_enabled: bool,
    pub global_shortcut: String,
}

impl Default for Settings {
    fn default() -> Self {
        let home = dirs::home_dir()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_else(|| "C:\\Users\\user".to_string());
        Self {
            aol_root: format!("{home}\\Developer\\projects\\aol"),
            python_exe: "pythonw".to_string(),
            memory_dir: format!("{home}\\aol-memory"),
            api_url: "http://localhost:45139".to_string(),
            autostart_enabled: false,
            global_shortcut: "Shift+Super+A".to_string(),
        }
    }
}

fn settings_path(app: &AppHandle) -> std::path::PathBuf {
    app.path()
        .app_data_dir()
        .expect("app data dir unavailable")
        .join("settings.json")
}

pub fn load_settings(app: &AppHandle) -> Settings {
    let path = settings_path(app);
    if path.exists() {
        fs::read_to_string(&path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    } else {
        Settings::default()
    }
}

#[tauri::command]
pub fn get_settings(app: AppHandle) -> Settings {
    load_settings(&app)
}

#[tauri::command]
pub fn save_settings(
    app: AppHandle,
    settings: Settings,
    autolaunch: State<'_, Arc<AutoLaunchManager>>,
) -> Result<(), String> {
    let path = settings_path(&app);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| e.to_string())?;

    // Sync autostart with Windows Registry
    if settings.autostart_enabled {
        autolaunch.enable().map_err(|e| e.to_string())?;
    } else {
        autolaunch.disable().map_err(|e| e.to_string())?;
    }

    Ok(())
}

#[tauri::command]
pub async fn restart_backend(
    app: AppHandle,
    pm: State<'_, Arc<ProcessManager>>,
) -> Result<(), String> {
    restart_backend_inner(&app, pm.inner()).await
}
