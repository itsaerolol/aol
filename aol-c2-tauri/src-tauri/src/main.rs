#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod events;
mod monitor;
mod process;
mod watcher;

use std::sync::Arc;

use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager};
use tauri_plugin_autostart::ManagerExt;

use commands::{load_settings, restart_backend, save_settings};
use monitor::get_process_stats;
use process::{health_loop, restart_backend_inner, ProcessManager};

fn build_tray_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let show = MenuItem::with_id(app, "show", "Show Window", true, None::<&str>)?;
    let restart = MenuItem::with_id(app, "restart", "Restart C2", true, None::<&str>)?;
    let sep = tauri::menu::PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    Menu::with_items(app, &[&show, &restart, &sep, &quit])
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .invoke_handler(tauri::generate_handler![
            restart_backend,
            get_settings,
            save_settings,
            get_process_stats,
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            let settings = load_settings(&handle);

            // Expose autolaunch manager to commands
            let autolaunch = app.autolaunch();
            app.manage(Arc::new(autolaunch));

            // Build and manage process manager
            let pm = Arc::new(ProcessManager::new(
                settings.aol_root.clone(),
                settings.python_exe.clone(),
            ));
            app.manage(pm.clone());

            // Spawn Python backend on startup
            if let Err(e) = pm.spawn_aol() {
                eprintln!("Warning: failed to spawn aol_c2.py: {e}");
            }

            // Health-check loop (30s interval)
            tauri::async_runtime::spawn(health_loop(handle.clone(), pm.clone()));

            // Memory file watcher — keep the watcher alive in app state
            match watcher::start(handle.clone(), settings.memory_dir.clone()) {
                Ok(w) => { app.manage(std::sync::Mutex::new(w)); }
                Err(e) => eprintln!("Warning: file watcher failed to start: {e}"),
            }

            // Global hotkey: Win+Shift+A → show and focus window
            use tauri_plugin_global_shortcut::GlobalShortcutExt;
            let shortcut = settings.global_shortcut.as_str();
            let _ = app.global_shortcut().on_shortcut(shortcut, |app, _shortcut, _event| {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.show();
                    let _ = w.set_focus();
                }
            });

            // System tray
            let menu = build_tray_menu(app.handle())?;
            let _tray = TrayIconBuilder::with_id("main")
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("AOL C2")
                .menu(&menu)
                .on_menu_event({
                    let pm_tray = pm.clone();
                    move |app, event| match event.id.as_ref() {
                        "show" => {
                            if let Some(w) = app.get_webview_window("main") {
                                let _ = w.show();
                                let _ = w.set_focus();
                            }
                        }
                        "restart" => {
                            let app2 = app.clone();
                            let pm2 = pm_tray.clone();
                            tauri::async_runtime::spawn(async move {
                                let _ = restart_backend_inner(&app2, &pm2).await;
                            });
                        }
                        "quit" => {
                            pm_tray.kill_aol();
                            app.exit(0);
                        }
                        _ => {}
                    }
                })
                .build(app)?;

            // Hide to tray on window close (don't kill the backend)
            let window = app.get_webview_window("main").unwrap();
            let win_clone = window.clone();
            window.on_window_event(move |event| {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    let _ = win_clone.hide();
                    api.prevent_close();
                }
            });

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running AOL C2");
}
