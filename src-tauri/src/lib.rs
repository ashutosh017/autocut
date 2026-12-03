mod models;
mod silence;
mod export;

use std::path::PathBuf;
use std::process::Command;
use std::sync::{Arc, Mutex};
use export::ExportControl;
use models::{AnalysisResult, ExportOptions, MediaInfo, SilenceConfig};
use tauri::{AppHandle, Manager, State};

#[derive(Default)]
struct ExportManager {
    active: Mutex<Option<Arc<ExportControl>>>,
}

/// Resolves an external media binary (`ffmpeg` or `ffprobe`) from `PATH` or common macOS paths.
pub(crate) fn media_command(bin: &str) -> Command {
    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let candidate = dir.join(bin);
            if candidate.is_file() {
                return Command::new(candidate);
            }
        }
    }

    for prefix in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"] {
        let candidate = PathBuf::from(prefix).join(bin);
        if candidate.is_file() {
            return Command::new(candidate);
        }
    }

    Command::new(bin)
}

fn allow_asset_path(app: &AppHandle, path: &str) {
    let scope = app.asset_protocol_scope();
    let _ = scope.allow_file(path);
    if let Ok(canon) = std::fs::canonicalize(path) {
        let _ = scope.allow_file(canon);
    }
}

#[tauri::command]
fn probe_video(app: AppHandle, path: String) -> Result<MediaInfo, String> {
    allow_asset_path(&app, &path);
    silence::probe_video(&path)
}

#[tauri::command]
async fn analyze_media(
    app: AppHandle,
    path: String,
    config: SilenceConfig,
) -> Result<AnalysisResult, String> {
    allow_asset_path(&app, &path);
    tokio::task::spawn_blocking(move || silence::analyze_media(&path, &config))
        .await
        .map_err(|e| format!("Analysis task panicked: {}", e))?
}

#[tauri::command]
async fn export_video(
    app: AppHandle,
    state: State<'_, ExportManager>,
    options: ExportOptions,
) -> Result<(), String> {
    let control = Arc::new(ExportControl::new());
    {
        let mut guard = state.active.lock().map_err(|_| "Export state lock poisoned".to_string())?;
        if let Some(prev) = guard.replace(Arc::clone(&control)) {
            prev.cancel();
        }
    }

    let control_for_task = Arc::clone(&control);
    let result = tokio::task::spawn_blocking(move || {
        export::run_export(app, options, control_for_task)
    })
    .await
    .map_err(|e| format!("Export task panicked: {}", e))?;

    if let Ok(mut guard) = state.active.lock() {
        if guard.as_ref().is_some_and(|c| Arc::ptr_eq(c, &control)) {
            *guard = None;
        }
    }

    result
}

#[tauri::command]
fn cancel_export(state: State<'_, ExportManager>) -> Result<bool, String> {
    let guard = state.active.lock().map_err(|_| "Export state lock poisoned".to_string())?;
    if let Some(control) = guard.as_ref() {
        control.cancel();
        Ok(true)
    } else {
        Ok(false)
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(ExportManager::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            probe_video,
            analyze_media,
            export_video,
            cancel_export
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
