#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod audio;
mod covers;
mod downloads;
mod fetch;
mod khi;
mod legacy;
mod lyrics;
mod net;
mod settings;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;

use serde::Serialize;
use serde_json::Value;
use tauri::window::{Effect, EffectsBuilder};
use tauri::{AppHandle, Manager, State, Theme, WebviewUrl, WebviewWindowBuilder};

pub struct AppState {
    pub data_dir: PathBuf,
    pub fetcher: fetch::Fetcher,
    pub settings: settings::SettingsStore,
    pub downloads: downloads::Queue,
    pub albums: Mutex<HashMap<String, khi::Album>>,
    pub links: Mutex<HashMap<String, Vec<khi::Link>>>,
}

// ------------------------------------------------------------------ the hidden page loader
#[tauri::command]
fn khi_result(window: tauri::WebviewWindow, st: State<AppState>, id: u64, status: u16, url: String, html: String) {
    if window.label() == fetch::LABEL {
        st.fetcher.on_result(id, status, url, html);
    }
}

#[tauri::command]
fn khi_state(window: tauri::WebviewWindow, st: State<AppState>, title: String) {
    if window.label() == fetch::LABEL {
        st.fetcher.on_state(&title);
    }
}

// ------------------------------------------------------------------ app
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    version: &'static str,
    platform: &'static str,
    glass_supported: bool,
    exclusive_available: bool,
    portable: bool,
}

#[tauri::command]
fn app_info() -> AppInfo {
    AppInfo {
        version: env!("CARGO_PKG_VERSION"),
        platform: if cfg!(windows) { "win32" } else if cfg!(target_os = "macos") { "darwin" } else { "linux" },
        glass_supported: settings::glass_supported(),
        exclusive_available: audio::available(),
        portable: settings::portable_dir().is_some(),
    }
}

/// The UI calls this once its first frame is painted, so the window never shows up blank.
#[tauri::command]
fn app_ready(window: tauri::WebviewWindow) {
    let _ = window.show();
    let _ = window.set_focus();
}

#[tauri::command]
fn legacy_storage(st: State<AppState>) -> Option<std::collections::BTreeMap<String, String>> {
    legacy::read(&st.data_dir)
}

// ------------------------------------------------------------------ KHInsider
#[tauri::command]
async fn khi_home(app: AppHandle) -> Result<Value, String> {
    let st = app.state::<AppState>();
    let (home, top) = tokio::join!(st.fetcher.get(&app, "/", false), st.fetcher.get(&app, "/top40", false));
    let home = khi::parse_home(&home?.html);
    let top = top.ok().map(|p| khi::parse_list(&p.html));
    Ok(serde_json::json!({ "home": home, "top": top }))
}

#[tauri::command]
async fn khi_list(app: AppHandle, path: String, page: Option<u32>) -> Result<khi::List, String> {
    let st = app.state::<AppState>();
    let p = match page {
        Some(n) if n > 1 => format!("{path}?page={n}"),
        _ => path,
    };
    Ok(khi::parse_list(&st.fetcher.get(&app, &p, false).await?.html))
}

#[tauri::command]
async fn khi_search(app: AppHandle, q: String, sort: Option<String>, atype: Option<String>) -> Result<khi::List, String> {
    let st = app.state::<AppState>();
    let query = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("search", q.trim())
        .append_pair("type", "album")
        .append_pair("sort", sort.as_deref().unwrap_or("relevance"))
        .append_pair("album_type", atype.as_deref().unwrap_or(""))
        .finish();
    Ok(khi::parse_list(&st.fetcher.get(&app, &format!("/search?{query}"), false).await?.html))
}

#[tauri::command]
async fn khi_album(app: AppHandle, path: String) -> Result<khi::Album, String> {
    let st = app.state::<AppState>();
    if let Some(a) = st.albums.lock().unwrap().get(&path) {
        return Ok(a.clone());
    }
    let album = khi::parse_album(&st.fetcher.get(&app, &path, false).await?.html, &path);
    st.albums.lock().unwrap().insert(path, album.clone());
    Ok(album)
}

#[tauri::command]
async fn khi_random(app: AppHandle) -> Result<khi::Album, String> {
    let st = app.state::<AppState>();
    let page = st.fetcher.get(&app, "/random-album", true).await?;
    let path = khi::random_album_path(&page.url, &page.html).ok_or("No album")?;
    let album = khi::parse_album(&page.html, &path);
    st.albums.lock().unwrap().insert(path, album.clone());
    Ok(album)
}

pub async fn song_links_for(app: &AppHandle, song_path: &str) -> Result<Vec<khi::Link>, String> {
    let st = app.state::<AppState>();
    if let Some(l) = st.links.lock().unwrap().get(song_path) {
        return Ok(l.clone());
    }
    let links = khi::parse_song_links(&st.fetcher.get(app, song_path, false).await?.html);
    if links.is_empty() {
        return Err("No download links found on the song page".into());
    }
    st.links.lock().unwrap().insert(song_path.to_string(), links.clone());
    Ok(links)
}

#[tauri::command]
async fn song_links(app: AppHandle, song_path: String) -> Result<Vec<khi::Link>, String> {
    song_links_for(&app, &song_path).await
}

// ------------------------------------------------------------------ downloads & settings
#[tauri::command]
fn dl_enqueue(app: AppHandle, items: Vec<downloads::Item>) {
    downloads::enqueue(&app, items);
}

#[tauri::command]
fn dl_cancel(app: AppHandle, id: String) {
    downloads::cancel(&app, &id);
}

#[tauri::command]
fn reveal(app: AppHandle, st: State<AppState>, file: Option<String>) {
    use tauri_plugin_opener::OpenerExt;
    match file.filter(|f| std::path::Path::new(f).exists()) {
        Some(f) => {
            let _ = app.opener().reveal_item_in_dir(f);
        }
        None => {
            let dir = st.settings.get().download_dir;
            let _ = std::fs::create_dir_all(&dir);
            let _ = app.opener().open_path(dir, None::<&str>);
        }
    }
}

#[tauri::command]
fn settings_get(st: State<AppState>) -> settings::Settings {
    st.settings.get()
}

#[tauri::command]
fn settings_set(st: State<AppState>, patch: Value) -> settings::Settings {
    st.settings.patch(&patch)
}

/// Only picks a folder; the UI saves it with settings_set (now, or on Save when Autosave is off).
#[tauri::command]
async fn choose_dir(app: AppHandle, current: Option<String>) -> Option<String> {
    use tauri_plugin_dialog::DialogExt;
    let st = app.state::<AppState>();
    let start = current.filter(|c| !c.is_empty()).unwrap_or_else(|| st.settings.get().download_dir);
    let mut dlg = app.dialog().file().set_directory(start);
    if let Some(w) = app.get_webview_window("main") {
        dlg = dlg.set_parent(&w);
    }
    let (tx, rx) = tokio::sync::oneshot::channel();
    dlg.pick_folder(move |p| {
        let _ = tx.send(p);
    });
    rx.await.ok().flatten().and_then(|p| p.into_path().ok()).map(|p| p.to_string_lossy().into_owned())
}

#[tauri::command]
fn open_external(app: AppHandle, url: String) {
    use tauri_plugin_opener::OpenerExt;
    if let Ok(u) = url::Url::parse(&url) {
        let host = u.host_str().unwrap_or("");
        if u.scheme() == "https" && (host == "khinsider.com" || host.ends_with(".khinsider.com")) {
            let _ = app.opener().open_url(u.as_str(), None::<&str>);
        }
    }
}

#[tauri::command]
async fn lyrics_search(params: Value) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || lyrics::search(&params).map(|l| serde_json::to_value(l).unwrap()))
        .await
        .map_err(|e| e.to_string())?
}

// ------------------------------------------------------------------ appearance
/// Frosted glass = Windows blurs the desktop behind the window (acrylic) and the UI paints its panels
/// translucent. The backdrop is tinted by the window's light/dark mode, so that is pinned to the app theme
/// ("System" leaves it following Windows).
fn apply_appearance(w: &tauri::WebviewWindow, a: &settings::Appearance) {
    let glass = a.glass && settings::glass_supported();
    let theme_dark = a.theme_dark.unwrap_or(a.dark);
    let _ = w.set_theme(if a.follow_system { None } else if theme_dark { Some(Theme::Dark) } else { Some(Theme::Light) });
    if glass {
        let _ = w.set_effects(EffectsBuilder::new().effect(Effect::Acrylic).build());
    } else {
        let _ = w.set_effects(None);
    }
}

#[tauri::command]
fn appearance_set(window: tauri::WebviewWindow, st: State<AppState>, appearance: settings::Appearance) {
    apply_appearance(&window, &appearance);
    st.settings.set_appearance(appearance);
}

// ------------------------------------------------------------------ exclusive mode
#[tauri::command]
fn excl_cmd(app: AppHandle, cmd: Value) {
    audio::command(&app, cmd);
}

fn main() {
    #[cfg(windows)]
    {
        let args: Vec<String> = std::env::args().collect();
        if args.len() >= 4 && args[1] == "--decode" {
            let start = args.get(4).and_then(|s| s.parse().ok()).unwrap_or(0);
            match audio::decode_to_file(&args[2], &args[3], start) {
                Ok(m) => { eprintln!("{m}"); std::process::exit(0) }
                Err(e) => { eprintln!("{e}"); std::process::exit(1) }
            }
        }
    }
    let data_dir = settings::data_dir();
    let _ = std::fs::create_dir_all(&data_dir);
    let webview_dir = data_dir.join("WebView");
    let cover_dir = data_dir.join("covers");
    let settings = settings::SettingsStore::load(&data_dir);

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .register_asynchronous_uri_scheme_protocol("gscover", {
            let dir = cover_dir.clone();
            move |_ctx, req, responder| {
                let dir = dir.clone();
                std::thread::spawn(move || responder.respond(covers::handle(&dir, &req)));
            }
        })
        .manage(AppState {
            data_dir: data_dir.clone(),
            fetcher: fetch::Fetcher::default(),
            settings,
            downloads: downloads::Queue::default(),
            albums: Mutex::new(HashMap::new()),
            links: Mutex::new(HashMap::new()),
        })
        .invoke_handler(tauri::generate_handler![
            khi_result, khi_state, app_info, app_ready, legacy_storage,
            khi_home, khi_list, khi_search, khi_album, khi_random, song_links,
            dl_enqueue, dl_cancel, reveal, settings_get, settings_set, choose_dir, open_external,
            lyrics_search, appearance_set, excl_cmd
        ])
        .setup(move |app| {
            let handle = app.handle().clone();
            let st = app.state::<AppState>();
            let appearance = st.settings.get().appearance;
            let bg = appearance.as_ref().map(|a| a.bg.clone()).unwrap_or_default();
            let win = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("GameSong")
                .inner_size(1360.0, 860.0)
                .min_inner_size(960.0, 620.0)
                .center()
                .decorations(false)
                .transparent(true)
                .visible(false)
                .data_directory(webview_dir.clone())
                // The window colour the UI starts from (no white flash before it paints).
                .initialization_script(&format!("window.__GS_BG={};", serde_json::to_string(&bg).unwrap()))
                .build()?;
            if let Some(a) = &appearance {
                apply_appearance(&win, a);
            }
            fetch::create_window(&handle, webview_dir.clone())?;
            covers::prune(cover_dir.clone());
            audio::start(&handle);
            Ok(())
        })
        .on_window_event(|w, e| {
            if let tauri::WindowEvent::Destroyed = e {
                if w.label() == "main" {
                    audio::shutdown(w.app_handle());
                    w.app_handle().exit(0);
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running GameSong");
}
