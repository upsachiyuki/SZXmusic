#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::{Path, PathBuf};
use std::sync::{atomic::{AtomicBool, Ordering}, Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use bili_api::{extract_bvid, BiliClient, BiliCredentials, BiliUserInfo, QrLoginStart, QrPollStatus, SearchVideoItem, TrackLyricsBundle};
use library::{CustomRuleDto, LibrarySnapshot, LibraryStore, LibraryTrack, ParsedSeedMedia, SyncResult};
use player::{AudioEngine, BiliPlaySummary};
use serde::Serialize;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, TrayIconBuilder, TrayIconEvent},
    Emitter, LogicalPosition, LogicalSize, Manager, Position, Size, State, WindowEvent,
};
use title_parser::ParsedTrack;
use win_integration::{
    apply_window_glass, dpapi_protect, dpapi_unprotect, get_windows_registry_status, hwnd_from_window,
    is_alt_pressed, is_other_app_fullscreen, register_windows_app, set_widget_wallpaper_layer,
    set_window_corner_rounded, set_windows_autostart, trim_process_working_set, unregister_windows_app, WinRegistryStatus,
};

struct AppRuntimeState {
    bili: Arc<BiliClient>,
    library: Arc<LibraryStore>,
    engine: Arc<AudioEngine>,
    data_dir: PathBuf,
    cache_dir: PathBuf,
    stream_status: Arc<Mutex<String>>,
    user_wants_widget: Arc<AtomicBool>,
    click_through: Arc<AtomicBool>,
    always_on_top: Arc<AtomicBool>,
    widget_size: Arc<Mutex<String>>,
    widget_anchor: Arc<Mutex<String>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SearchParsedItem { video: SearchVideoItem, parsed: ParsedTrack }

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct OnlinePlayResponse { track: LibraryTrack, snapshot: LibrarySnapshot, summary: BiliPlaySummary }

fn widget_dimensions_for_size(size: &str) -> (f64, f64) {
    match size { "S" => (340.0, 92.0), "L" => (368.0, 468.0), _ => (356.0, 336.0) }
}

fn apply_widget_geometry(win: &tauri::WebviewWindow, size: &str, anchor: &str) {
    let (w, h) = widget_dimensions_for_size(size);
    let _ = win.set_size(Size::Logical(LogicalSize::new(w, h)));
    let monitor = win.current_monitor().ok().flatten().or_else(|| win.primary_monitor().ok().flatten());
    if let Some(mon) = monitor {
        let scale = mon.scale_factor().max(1.0);
        let (ox, oy) = (mon.position().x as f64 / scale, mon.position().y as f64 / scale);
        let (lw, lh) = (mon.size().width as f64 / scale, mon.size().height as f64 / scale);
        let (rx, lx, ty, by) = (ox + (lw - w - 24.0).max(16.0), ox + 24.0, oy + 26.0, oy + (lh - h - 64.0).max(16.0));
        let (x, y) = match anchor { "bottom-right" => (rx, by), "top-left" => (lx, ty), "bottom-left" => (lx, by), _ => (rx, ty) };
        let _ = win.set_position(Position::Logical(LogicalPosition::new(x, y)));
    }
}

fn session_path(dir: &Path) -> PathBuf { dir.join("session.dpapi") }

fn load_saved_credentials(dir: &Path) -> Option<BiliCredentials> {
    let plain = dpapi_unprotect(&std::fs::read(session_path(dir)).ok()?).ok()?;
    serde_json::from_slice(&plain).ok()
}

fn save_credentials(dir: &Path, creds: &BiliCredentials) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let cipher = dpapi_protect(&serde_json::to_vec(creds).map_err(|e| e.to_string())?)?;
    std::fs::write(session_path(dir), cipher).map_err(|e| e.to_string())
}

fn format_live_status(s: &BiliPlaySummary) -> String {
    s.quality_label.clone()
}

fn persist_live_position_into_memory(library: &LibraryStore, engine: &AudioEngine) {
    if !engine.is_active() { return; }
    let pos = engine.current_position_sec();
    if !pos.is_finite() || pos < 0.0 { return; }
    let Some(raw) = library.get_setting("playback_memory_v1") else { return };
    let Ok(mut val) = serde_json::from_str::<serde_json::Value>(&raw) else { return };
    let now_ms = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
    if let Some(obj) = val.as_object_mut() {
        obj.insert("positionSec".into(), serde_json::json!(pos));
        obj.insert("updatedAt".into(), serde_json::json!(now_ms));
        if let Some(active_id) = obj.get("activeCrateId").and_then(|v| v.as_str()).map(String::from) {
            if let Some(mem) = obj.get_mut("crateMemories").and_then(|v| v.as_object_mut()).and_then(|m| m.get_mut(&active_id)).and_then(|v| v.as_object_mut()) {
                mem.insert("positionSec".into(), serde_json::json!(pos));
                mem.insert("updatedAt".into(), serde_json::json!(now_ms));
            }
        }
        if let Ok(serialized) = serde_json::to_string(&val) {
            let _ = library.set_setting("playback_memory_v1", &serialized);
        }
    }
}

fn current_exe_str() -> Result<String, String> {
    Ok(std::env::current_exe().map_err(|e| e.to_string())?.to_string_lossy().to_string())
}

// --- Bili API commands (lock-free concurrent BiliClient!) ---

#[tauri::command]
async fn bili_get_account_status(state: State<'_, AppRuntimeState>) -> Result<BiliUserInfo, String> {
    state.bili.get_nav_user().await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn bili_auth_qr_start(state: State<'_, AppRuntimeState>) -> Result<QrLoginStart, String> {
    state.bili.qr_generate().await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn bili_auth_qr_poll(qrcode_key: String, state: State<'_, AppRuntimeState>) -> Result<(QrPollStatus, Option<BiliUserInfo>), String> {
    let poll = state.bili.qr_poll(&qrcode_key).await.map_err(|e| e.to_string())?;
    if poll.status == "confirmed" {
        if let Some(creds) = &poll.credentials { save_credentials(&state.data_dir, creds)?; }
        return Ok((poll, Some(state.bili.get_nav_user().await.map_err(|e| e.to_string())?)));
    }
    Ok((poll, None))
}

#[tauri::command]
async fn bili_auth_logout(state: State<'_, AppRuntimeState>) -> Result<BiliUserInfo, String> {
    let _ = std::fs::remove_file(session_path(&state.data_dir));
    state.bili.clear_credentials();
    state.bili.get_nav_user().await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn bili_sync_favorites(force_full: bool, app: tauri::AppHandle, state: State<'_, AppRuntimeState>) -> Result<SyncResult, String> {
    let user = state.bili.get_nav_user().await.map_err(|e| e.to_string())?;
    if !user.is_login || user.mid == 0 { return Err("请先扫码登录 B 站账号后再同步收藏夹".into()); }
    let res = state.library.sync_favorites(&state.bili, user.mid, force_full, |ev| { let _ = app.emit("import://progress", ev); }).await?;
    let _ = app.emit("szx://library-synced", &res);
    Ok(res)
}

#[tauri::command]
async fn bili_search_and_parse(keyword: String, page: Option<u32>, state: State<'_, AppRuntimeState>) -> Result<Vec<SearchParsedItem>, String> {
    let items = state.bili.search_videos(keyword.trim(), page.unwrap_or(1)).await.map_err(|e| e.to_string())?;
    items.into_iter().map(|video| {
        let parsed = state.library.parse_preview(&video.title, &video.author, video.mid, &video.tag, "", None)?;
        Ok(SearchParsedItem { video, parsed })
    }).collect()
}

#[tauri::command]
async fn bili_play_online(input: String, cid: Option<u64>, preferred_quality: Option<u32>, start_position_sec: Option<f64>, state: State<'_, AppRuntimeState>) -> Result<OnlinePlayResponse, String> {
    let bvid = extract_bvid(&input).ok_or_else(|| format!("未识别到有效 BV 号: {input}"))?;
    let detail = state.bili.get_video_detail(&bvid).await.map_err(|e| e.to_string())?;
    let target_cid = cid.filter(|&c| c > 0).unwrap_or(detail.cid);
    let p_info = detail.pages.iter().find(|p| p.cid == target_cid);
    let (track, snapshot) = state.library.upsert_online_track(&detail, target_cid, p_info.map_or("", |p| p.part.as_str()), p_info.map_or(1, |p| p.page))?;
    // Reuse already-fetched `detail` (eliminates duplicate get_video_detail HTTP RTT!)
    let summary = state.engine.play_bili_track_with_detail(&state.bili, detail, Some(target_cid), preferred_quality, Some(&state.cache_dir), start_position_sec).await.map_err(|e| e.to_string())?;
    if let Ok(mut g) = state.stream_status.lock() { *g = format_live_status(&summary); }
    trim_process_working_set();
    Ok(OnlinePlayResponse { track, snapshot, summary })
}

#[tauri::command]
async fn bili_fetch_related_crate(bvid: String, seed_title: String, state: State<'_, AppRuntimeState>) -> Result<LibrarySnapshot, String> {
    let seeds: Vec<ParsedSeedMedia> = state.bili.get_related_videos(bvid.trim()).await.map_err(|e| e.to_string())?.into_iter().take(16).map(|r| ParsedSeedMedia {
        aid: r.aid, bvid: r.bvid, cid: r.cid, raw_title: r.title, owner_mid: r.owner_mid,
        owner_name: r.owner_name, cover_url: r.pic, duration_sec: r.duration_sec, tname: r.tname,
    }).collect();
    state.library.upsert_related_crate(&format!("similar-{bvid}"), &format!("相似 · {seed_title}"), &seeds)
}

#[tauri::command]
async fn bili_get_track_lyrics(bvid: String, cid: Option<u64>, title: Option<String>, artist: Option<String>, state: State<'_, AppRuntimeState>) -> Result<TrackLyricsBundle, String> {
    state.bili.get_track_lyrics_bundle(bvid.trim(), cid, title.as_deref().unwrap_or(""), artist.as_deref().unwrap_or("")).await.map_err(|e| e.to_string())
}

// --- Library commands ---

#[tauri::command] fn lib_get_snapshot(s: State<'_, AppRuntimeState>) -> Result<Arc<LibrarySnapshot>, String> { s.library.load_snapshot_arc() }
#[tauri::command] fn lib_confirm_pending(track_id: String, title: String, artist: String, version: String, s: State<'_, AppRuntimeState>) -> Result<LibrarySnapshot, String> { s.library.confirm_pending(&track_id, &title, &artist, &version) }
#[tauri::command] fn lib_dismiss_pending(track_id: String, s: State<'_, AppRuntimeState>) -> Result<LibrarySnapshot, String> { s.library.dismiss_pending(&track_id) }
#[tauri::command] fn lib_dismiss_all_pending(s: State<'_, AppRuntimeState>) -> Result<LibrarySnapshot, String> { s.library.dismiss_all_pending() }
#[tauri::command] fn lib_confirm_all_pending(s: State<'_, AppRuntimeState>) -> Result<LibrarySnapshot, String> { s.library.confirm_all_pending() }
#[tauri::command] fn lib_toggle_like(track_id: String, s: State<'_, AppRuntimeState>) -> Result<Vec<String>, String> { s.library.toggle_like(&track_id) }
#[tauri::command] fn lib_create_crate(title: String, subtitle: String, s: State<'_, AppRuntimeState>) -> Result<LibrarySnapshot, String> { s.library.create_crate(&title, &subtitle) }
#[tauri::command] fn lib_rename_crate(crate_id: String, title: String, subtitle: Option<String>, s: State<'_, AppRuntimeState>) -> Result<LibrarySnapshot, String> { s.library.rename_crate(&crate_id, &title, subtitle.as_deref()) }
#[tauri::command] fn lib_delete_crate(crate_id: String, s: State<'_, AppRuntimeState>) -> Result<LibrarySnapshot, String> { s.library.delete_crate(&crate_id) }
#[tauri::command] fn lib_add_track_to_crate(crate_id: String, track: LibraryTrack, s: State<'_, AppRuntimeState>) -> Result<LibrarySnapshot, String> { s.library.add_track_to_crate(&crate_id, &track) }
#[tauri::command] fn lib_remove_track_from_crate(crate_id: String, track_id: String, s: State<'_, AppRuntimeState>) -> Result<LibrarySnapshot, String> { s.library.remove_track_from_crate(&crate_id, &track_id) }
#[tauri::command] fn lib_transfer_tracks(from_crate_id: String, to_crate_id: String, bvid_filter: Option<String>, move_tracks: bool, s: State<'_, AppRuntimeState>) -> Result<LibrarySnapshot, String> { s.library.transfer_tracks(&from_crate_id, &to_crate_id, bvid_filter.as_deref(), move_tracks) }
#[tauri::command] fn lib_create_crate_and_transfer(title: String, subtitle: String, from_crate_id: String, bvid_filter: Option<String>, move_tracks: bool, s: State<'_, AppRuntimeState>) -> Result<(String, LibrarySnapshot), String> { s.library.create_crate_and_transfer(&title, &subtitle, &from_crate_id, bvid_filter.as_deref(), move_tracks) }
#[tauri::command] fn lib_list_rules(s: State<'_, AppRuntimeState>) -> Result<Vec<CustomRuleDto>, String> { s.library.list_custom_rules() }
#[tauri::command] fn lib_add_rule(uploader_mid: u64, pattern: String, priority: i32, description: String, s: State<'_, AppRuntimeState>) -> Result<Vec<CustomRuleDto>, String> { s.library.add_custom_rule(uploader_mid, &pattern, priority, &description) }
#[tauri::command] fn lib_delete_rule(id: String, s: State<'_, AppRuntimeState>) -> Result<Vec<CustomRuleDto>, String> { s.library.delete_custom_rule(&id) }
#[tauri::command] fn lib_test_parser(raw_title: String, owner_name: String, owner_mid: u64, tname: String, part_name: String, custom_pattern: Option<String>, s: State<'_, AppRuntimeState>) -> Result<ParsedTrack, String> { s.library.parse_preview(&raw_title, &owner_name, owner_mid, &tname, &part_name, custom_pattern.as_deref()) }
#[tauri::command] fn lib_get_sync_interval(s: State<'_, AppRuntimeState>) -> u32 { s.library.get_setting("sync_interval_min").and_then(|v| v.parse().ok()).unwrap_or(15) }
#[tauri::command] fn lib_set_sync_interval(minutes: u32, s: State<'_, AppRuntimeState>) -> Result<(), String> { s.library.set_setting("sync_interval_min", &minutes.to_string()) }
#[tauri::command] fn lib_get_playback_memory(s: State<'_, AppRuntimeState>) -> Option<String> { s.library.get_setting("playback_memory_v1") }
#[tauri::command] fn lib_save_playback_memory(payload: String, s: State<'_, AppRuntimeState>) -> Result<(), String> { s.library.set_setting("playback_memory_v1", &payload) }

// --- Player commands ---

#[tauri::command]
async fn player_play_bili_stream(bvid: String, cid: Option<u64>, preferred_quality: Option<u32>, start_position_sec: Option<f64>, state: State<'_, AppRuntimeState>) -> Result<BiliPlaySummary, String> {
    let summary = state.engine.play_bili_track(&state.bili, bvid.trim(), cid, preferred_quality, Some(&state.cache_dir), start_position_sec).await.map_err(|e| e.to_string())?;
    if let Ok(mut g) = state.stream_status.lock() { *g = format_live_status(&summary); }
    trim_process_working_set();
    Ok(summary)
}
#[tauri::command] fn player_seek(position_sec: f64, s: State<'_, AppRuntimeState>) { s.engine.seek(position_sec); }
#[tauri::command] fn player_stop_stream(s: State<'_, AppRuntimeState>) { s.engine.stop(); trim_process_working_set(); }
#[tauri::command] fn player_set_paused(paused: bool, s: State<'_, AppRuntimeState>) { s.engine.set_paused(paused); }
#[tauri::command] fn player_set_volume(volume: f32, s: State<'_, AppRuntimeState>) { s.engine.set_volume(volume); }

// --- Window & OS integration commands ---

#[tauri::command]
fn win_show_main(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        if w.is_minimized().unwrap_or(false) {
            let _ = w.unminimize();
        }
        let _ = w.set_focus();
    }
    Ok(())
}

#[tauri::command]
fn win_toggle_widget(app: tauri::AppHandle, s: State<'_, AppRuntimeState>) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("widget") {
        let vis = w.is_visible().unwrap_or(false);
        s.user_wants_widget.store(!vis, Ordering::Relaxed);
        let _ = if vis { w.hide() } else { w.show() };
    }
    Ok(())
}

#[tauri::command]
fn win_resize_widget(app: tauri::AppHandle, size: String, s: State<'_, AppRuntimeState>) -> Result<(), String> {
    let norm = match size.as_str() { "S" => "S", "L" => "L", _ => "M" };
    if let Ok(mut g) = s.widget_size.lock() { *g = norm.into(); }
    let _ = s.library.set_setting("widget_size", norm);
    let anchor = s.widget_anchor.lock().map(|g| g.clone()).unwrap_or_else(|_| "top-right".into());
    if let Some(w) = app.get_webview_window("widget") { apply_widget_geometry(&w, norm, &anchor); }
    Ok(())
}

#[tauri::command]
fn win_set_click_through(app: tauri::AppHandle, enabled: bool, s: State<'_, AppRuntimeState>) -> Result<(), String> {
    s.click_through.store(enabled, Ordering::Relaxed);
    if let Some(w) = app.get_webview_window("widget") { let _ = w.set_ignore_cursor_events(enabled); }
    Ok(())
}

#[tauri::command]
fn win_set_always_on_top(app: tauri::AppHandle, enabled: bool, s: State<'_, AppRuntimeState>) -> Result<(), String> {
    s.always_on_top.store(enabled, Ordering::Relaxed);
    if let Some(w) = app.get_webview_window("widget") {
        let _ = w.set_always_on_top(enabled);
        set_widget_wallpaper_layer(&w, !enabled);
    }
    Ok(())
}

#[tauri::command]
fn win_set_widget_anchor(app: tauri::AppHandle, anchor: String, s: State<'_, AppRuntimeState>) -> Result<(), String> {
    let norm = match anchor.as_str() { "bottom-right" | "top-left" | "bottom-left" => anchor.as_str(), _ => "top-right" };
    if let Ok(mut g) = s.widget_anchor.lock() { *g = norm.into(); }
    let _ = s.library.set_setting("widget_anchor", norm);
    let size = s.widget_size.lock().map(|g| g.clone()).unwrap_or_else(|_| "M".into());
    if let Some(w) = app.get_webview_window("widget") { apply_widget_geometry(&w, &size, norm); }
    Ok(())
}

#[tauri::command]
fn win_set_autostart(enabled: bool, s: State<'_, AppRuntimeState>) -> Result<WinRegistryStatus, String> {
    let exe = current_exe_str()?;
    set_windows_autostart(enabled, "SZXmusic", &exe)?;
    let _ = s.library.set_setting("autostart", if enabled { "1" } else { "0" });
    Ok(get_windows_registry_status("SZXmusic", "szxmusic", &exe))
}

#[tauri::command]
fn win_get_registry_status() -> Result<WinRegistryStatus, String> {
    Ok(get_windows_registry_status("SZXmusic", "szxmusic", &current_exe_str()?))
}

#[tauri::command]
fn win_register_app(s: State<'_, AppRuntimeState>) -> Result<WinRegistryStatus, String> {
    let _ = s.library.set_setting("registry_auto", "1");
    register_windows_app("SZXmusic", "szxmusic", "com.szxmusic.app", env!("CARGO_PKG_VERSION"), &current_exe_str()?)
}

#[tauri::command]
fn win_unregister_app(s: State<'_, AppRuntimeState>) -> Result<WinRegistryStatus, String> {
    let _ = s.library.set_setting("registry_auto", "0");
    let _ = s.library.set_setting("autostart", "0");
    unregister_windows_app("SZXmusic", "szxmusic", &current_exe_str()?)
}

#[tauri::command]
fn win_minimize_main(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("main") { w.minimize().map_err(|e| e.to_string())?; }
    Ok(())
}

#[tauri::command]
fn win_toggle_maximize_main(app: tauri::AppHandle) -> Result<bool, String> {
    let Some(w) = app.get_webview_window("main") else { return Ok(false) };
    let was_max = w.is_maximized().unwrap_or(false);
    if was_max { w.unmaximize().map_err(|e| e.to_string())?; } else { w.maximize().map_err(|e| e.to_string())?; }
    let now_max = w.is_maximized().unwrap_or(!was_max);
    set_window_corner_rounded(&w, !now_max);
    let _ = app.emit("szx://window-maximized", now_max);
    Ok(now_max)
}

#[tauri::command]
fn win_set_theme(app: tauri::AppHandle, dark: bool) {
    for label in ["main", "widget"] {
        if let Some(w) = app.get_webview_window(label) { apply_window_glass(&w, dark); }
    }
}

fn default_app_data_dir() -> PathBuf {
    std::env::var_os("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(std::env::temp_dir).join("SZXmusic")
}

fn main() {
    let widget_only = std::env::args().any(|a| a == "--widget-only");
    let data_dir = default_app_data_dir();
    let cache_dir = data_dir.join("audio_cache");
    let bili = Arc::new(BiliClient::new().expect("failed to init bili client"));
    if let Some(creds) = load_saved_credentials(&data_dir).filter(BiliCredentials::is_logged_in) {
        bili.set_credentials(creds);
    }

    let library = Arc::new(LibraryStore::open(data_dir.join("library.db")).expect("failed to init SQLite library"));
    let engine = Arc::new(AudioEngine::new());
    let stream_status = Arc::new(Mutex::new(String::new()));
    let (user_wants_widget, click_through, always_on_top) = (Arc::new(AtomicBool::new(true)), Arc::new(AtomicBool::new(false)), Arc::new(AtomicBool::new(false)));

    let init_size = library.get_setting("widget_size").filter(|s| matches!(s.as_str(), "S" | "M" | "L")).unwrap_or_else(|| "M".into());
    let init_anchor = library.get_setting("widget_anchor").filter(|s| matches!(s.as_str(), "top-right" | "bottom-right" | "top-left" | "bottom-left")).unwrap_or_else(|| "top-right".into());
    let widget_size = Arc::new(Mutex::new(init_size.clone()));
    let widget_anchor = Arc::new(Mutex::new(init_anchor.clone()));

    let cache_dir_bg = cache_dir.clone();
    let runtime_state = AppRuntimeState {
        bili: Arc::clone(&bili), library: Arc::clone(&library), engine: Arc::clone(&engine),
        data_dir, cache_dir, stream_status: Arc::clone(&stream_status),
        user_wants_widget: Arc::clone(&user_wants_widget), click_through: Arc::clone(&click_through),
        always_on_top: Arc::clone(&always_on_top), widget_size, widget_anchor,
    };

    tauri::Builder::default()
        .manage(runtime_state)
        .invoke_handler(tauri::generate_handler![
            bili_get_account_status, bili_auth_qr_start, bili_auth_qr_poll, bili_auth_logout,
            bili_sync_favorites, bili_search_and_parse, bili_play_online, bili_fetch_related_crate, bili_get_track_lyrics,
            lib_get_snapshot, lib_confirm_pending, lib_dismiss_pending, lib_dismiss_all_pending, lib_confirm_all_pending,
            lib_toggle_like, lib_create_crate, lib_rename_crate, lib_delete_crate, lib_add_track_to_crate,
            lib_remove_track_from_crate, lib_transfer_tracks, lib_create_crate_and_transfer,
            lib_list_rules, lib_add_rule, lib_delete_rule, lib_test_parser, lib_get_sync_interval, lib_set_sync_interval,
            lib_get_playback_memory, lib_save_playback_memory,
            player_play_bili_stream, player_seek, player_stop_stream, player_set_paused, player_set_volume,
            win_show_main, win_toggle_widget, win_resize_widget, win_set_click_through, win_set_always_on_top,
            win_set_widget_anchor, win_set_autostart, win_get_registry_status, win_register_app, win_unregister_app,
            win_minimize_main, win_toggle_maximize_main, win_set_theme,
        ])
        .setup(move |app| {
            // Defer disk-cache prune & registry refresh off the UI startup thread!
            let lib_reg = Arc::clone(&library);
            tauri::async_runtime::spawn_blocking(move || {
                player::prune_disk_cache(&cache_dir_bg);
                if lib_reg.get_setting("registry_auto").as_deref() != Some("0") {
                    if let Ok(exe) = current_exe_str() {
                        let _ = register_windows_app("SZXmusic", "szxmusic", "com.szxmusic.app", env!("CARGO_PKG_VERSION"), &exe);
                    }
                }
            });

            if let Some(main_win) = app.get_webview_window("main") {
                apply_window_glass(&main_win, true);
                if widget_only { let _ = main_win.hide(); }
                let (mc, ah, prev_max, lib_close, eng_close) = (main_win.clone(), app.handle().clone(), Arc::new(AtomicBool::new(false)), Arc::clone(&library), Arc::clone(&engine));
                main_win.on_window_event(move |event| match event {
                    WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        persist_live_position_into_memory(&lib_close, &eng_close);
                        let _ = mc.hide();
                        trim_process_working_set();
                    }
                    WindowEvent::Resized(_) => {
                        let is_max = mc.is_maximized().unwrap_or(false);
                        if prev_max.swap(is_max, Ordering::Relaxed) != is_max {
                            set_window_corner_rounded(&mc, !is_max);
                            let _ = ah.emit("szx://window-maximized", is_max);
                        }
                    }
                    _ => {}
                });
            }

            if let Some(w) = app.get_webview_window("widget") {
                apply_window_glass(&w, true);
                let _ = w.set_always_on_top(false);
                apply_widget_geometry(&w, &init_size, &init_anchor);
                set_widget_wallpaper_layer(&w, true);
            }

            let show_main = MenuItem::with_id(app, "show_main", "打开主界面", true, None::<&str>)?;
            let toggle_widget = MenuItem::with_id(app, "toggle_widget", "显示 / 隐藏挂件", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "退出 SZXmusic", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_main, &toggle_widget, &quit])?;
            let mut tray = TrayIconBuilder::new()
                .menu(&menu)
                .show_menu_on_left_click(false)
                .tooltip("SZXmusic（双击打开主界面）");
            if let Some(icon) = app.default_window_icon() { tray = tray.icon(icon.clone()); }
            tray.on_tray_icon_event(|tray, event| {
                if let TrayIconEvent::DoubleClick { button: MouseButton::Left, .. } = event {
                    let _ = win_show_main(tray.app_handle().clone());
                }
            })
            .on_menu_event(|app, ev| match ev.id.as_ref() {
                "show_main" => { let _ = win_show_main(app.clone()); }
                "toggle_widget" => { let _ = win_toggle_widget(app.clone(), app.state::<AppRuntimeState>()); }
                "quit" => {
                    let st = app.state::<AppRuntimeState>();
                    persist_live_position_into_memory(&st.library, &st.engine);
                    app.exit(0);
                }
                _ => {}
            }).build(app)?;

            // Low-overhead background watcher: fullscreen auto-hide, wallpaper re-pin, Alt click-through override
            let (app_w, wants_w, ct_f, aot_f) = (app.handle().clone(), Arc::clone(&user_wants_widget), Arc::clone(&click_through), Arc::clone(&always_on_top));
            tauri::async_runtime::spawn(async move {
                let (mut hidden_by_fs, mut prev_ignore, mut ticks) = (false, false, 0u32);
                loop {
                    let wants = wants_w.load(Ordering::Relaxed);
                    let want_ct = ct_f.load(Ordering::Relaxed);
                    tokio::time::sleep(Duration::from_millis(if wants || want_ct { 250 } else { 750 })).await;
                    let Some(w) = app_w.get_webview_window("widget") else { continue };
                    let aot = aot_f.load(Ordering::Relaxed);
                    if wants && aot {
                        let mut own = [0isize; 2];
                        let mut n = 0;
                        if let Some(h) = hwnd_from_window(&w) { own[n] = h; n += 1; }
                        if let Some(m) = app_w.get_webview_window("main").and_then(|mw| hwnd_from_window(&mw)) { own[n] = m; n += 1; }
                        let fs = is_other_app_fullscreen(&own[..n]);
                        if fs && !hidden_by_fs { let _ = w.hide(); hidden_by_fs = true; }
                        else if !fs && hidden_by_fs { let _ = w.show(); hidden_by_fs = false; }
                    } else {
                        if hidden_by_fs && wants { let _ = w.show(); hidden_by_fs = false; }
                        // Only re-assert wallpaper z-order every ~1.5s instead of spamming 4.5x/sec!
                        if wants && ticks % 6 == 0 { set_widget_wallpaper_layer(&w, true); }
                    }
                    let eff_ignore = want_ct && !is_alt_pressed();
                    if eff_ignore != prev_ignore { let _ = w.set_ignore_cursor_events(eff_ignore); prev_ignore = eff_ignore; }
                    ticks = ticks.wrapping_add(1);
                }
            });

            // Background incremental favorite sync watcher (Option<Instant> fixes Windows <1h boot uptime panic!)
            let (app_s, bili_s, lib_s) = (app.handle().clone(), Arc::clone(&bili), Arc::clone(&library));
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(3)).await;
                let mut last_sync: Option<Instant> = None;
                loop {
                    let interval_min = lib_s.get_setting("sync_interval_min").and_then(|s| s.parse::<u64>().ok()).unwrap_or(15);
                    let due = interval_min > 0 && last_sync.is_none_or(|t| t.elapsed() >= Duration::from_secs(interval_min * 60));
                    if due && bili_s.credentials().is_logged_in() {
                        if let Ok(u) = bili_s.get_nav_user().await {
                            if u.is_login && u.mid > 0 {
                                if let Ok(res) = lib_s.sync_favorites(&bili_s, u.mid, false, |ev| { let _ = app_s.emit("import://progress", ev); }).await {
                                    let _ = app_s.emit("szx://library-synced", &res);
                                }
                            }
                        }
                        last_sync = Some(Instant::now());
                    }
                    tokio::time::sleep(Duration::from_secs(30)).await;
                }
            });

            // Zero-idle-CPU event-driven telemetry & track-end emitter (emits only to visible windows!)
            let (app_t, eng_t, st_t) = (app.handle().clone(), Arc::clone(&engine), Arc::clone(&stream_status));
            tauri::async_runtime::spawn(async move {
                loop {
                    if eng_t.is_active() && !eng_t.is_paused() {
                        tokio::time::sleep(Duration::from_millis(85)).await;
                        let main_vis = app_t.get_webview_window("main").is_some_and(|w| w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false));
                        let wid_vis = app_t.get_webview_window("widget").is_some_and(|w| w.is_visible().unwrap_or(false));
                        if main_vis || wid_vis {
                            let status = st_t.lock().map(|g| g.clone()).unwrap_or_else(|_| "LIVE".into());
                            let payload = eng_t.telemetry_snapshot(&status);
                            if main_vis { let _ = app_t.emit_to("main", "player://telemetry", payload.clone()); }
                            if wid_vis { let _ = app_t.emit_to("widget", "player://telemetry", payload); }
                        }
                    } else if eng_t.take_ended() {
                        trim_process_working_set();
                        let _ = app_t.emit("player://track-ended", ());
                    } else {
                        eng_t.wait_state_change().await;
                    }
                }
            });

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running SZXmusic");
}
