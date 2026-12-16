//! Loads KHInsider pages.
//!
//! downloads.khinsider.com sits behind Cloudflare, which answers plain HTTP clients (curl, ureq…) with a
//! "Just a moment…" challenge but lets real browsers through. So pages are fetched by a hidden WebView2 window
//! that stays on downloads.khinsider.com: Rust asks it to `fetch()` a path (same origin, so cookies and the
//! browser's own network stack are used) and the page hands the HTML back through the `khi_result` command.
//! If Cloudflare still challenges, the hidden window navigates to the page, lets the challenge run, and the
//! fetch is retried. Album art, audio and downloads come from a CDN without that protection (plain HTTP).

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Manager, Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tokio::sync::{oneshot, Notify, Semaphore};

pub const BASE: &str = "https://downloads.khinsider.com";
pub const LABEL: &str = "khi";
const PAGE_TTL: Duration = Duration::from_secs(10 * 60);
const TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Clone)]
pub struct Page {
    /// Final URL after redirects (e.g. /random-album lands on a real album).
    pub url: String,
    pub html: String,
}

struct Raw {
    status: u16,
    url: String,
    html: String,
}

pub struct Fetcher {
    pending: Mutex<HashMap<u64, oneshot::Sender<Raw>>>,
    next: AtomicU64,
    ready: Mutex<bool>,
    ready_changed: Notify,
    cache: Mutex<HashMap<String, (Instant, Page)>>,
    gate: Semaphore,
}

impl Default for Fetcher {
    fn default() -> Self {
        Self {
            pending: Mutex::new(HashMap::new()),
            next: AtomicU64::new(1),
            ready: Mutex::new(false),
            ready_changed: Notify::new(),
            cache: Mutex::new(HashMap::new()),
            gate: Semaphore::new(4),
        }
    }
}

/// Reports the hidden window's page title back, so we know whether it sits on a real page or a challenge.
const STATE_JS: &str = "window.__TAURI_INTERNALS__&&window.__TAURI_INTERNALS__.invoke('khi_state',{title:document.title,url:location.href})";

pub fn is_challenge(status: u16, html: &str) -> bool {
    if status == 403 || status == 503 {
        return true;
    }
    let head = &html[..html.len().min(4096)];
    head.contains("<title>Just a moment") || head.contains("<title>Attention Required")
}

/// Resolves a path or URL against the site and refuses anything that isn't downloads.khinsider.com.
pub fn khi_url(path: &str) -> Result<String, String> {
    let base = url::Url::parse(BASE).unwrap();
    let mut u = base.join(path).map_err(|e| e.to_string())?;
    if u.host_str() != Some("downloads.khinsider.com") {
        return Err(format!("Blocked host: {}", u.host_str().unwrap_or("")));
    }
    let _ = u.set_scheme("https");
    Ok(u.to_string())
}

pub fn create_window<R: Runtime>(app: &AppHandle<R>, data_dir: std::path::PathBuf) -> tauri::Result<WebviewWindow<R>> {
    WebviewWindowBuilder::new(app, LABEL, WebviewUrl::External(BASE.parse().unwrap()))
        .title("GameSong page loader")
        .visible(false)
        .skip_taskbar(true)
        .focused(false)
        .inner_size(800.0, 600.0)
        .data_directory(data_dir)
        .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
        // It may only ever show KHInsider (Cloudflare's checks run inside the page as iframes).
        .on_navigation(|u| u.scheme() == "about" || (u.scheme() == "https" && u.host_str() == Some("downloads.khinsider.com")))
        .on_page_load(|w, p| {
            if p.event() == PageLoadEvent::Finished {
                let _ = w.eval(STATE_JS);
            }
        })
        .build()
}

impl Fetcher {
    /// Called by the hidden page after each load.
    pub fn on_state(&self, title: &str) {
        let ok = !title.starts_with("Just a moment") && !title.contains("Attention Required");
        *self.ready.lock().unwrap() = ok;
        if ok {
            self.ready_changed.notify_waiters();
        }
    }

    pub fn on_result(&self, id: u64, status: u16, url: String, html: String) {
        if let Some(tx) = self.pending.lock().unwrap().remove(&id) {
            let _ = tx.send(Raw { status, url, html });
        }
    }

    async fn wait_ready(&self) -> Result<(), String> {
        let deadline = Instant::now() + TIMEOUT;
        loop {
            let notified = self.ready_changed.notified();
            if *self.ready.lock().unwrap() {
                return Ok(());
            }
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Err("Couldn't reach KHInsider. Check your internet connection.".into());
            }
            let _ = tokio::time::timeout(left.min(Duration::from_millis(500)), notified).await;
        }
    }

    async fn fetch_once<R: Runtime>(&self, w: &WebviewWindow<R>, url: &str) -> Result<Raw, String> {
        self.wait_ready().await?;
        let _permit = self.gate.acquire().await.map_err(|e| e.to_string())?;
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        self.pending.lock().unwrap().insert(id, tx);
        let js = format!(
            "(function(){{var I=window.__TAURI_INTERNALS__;fetch({u},{{credentials:'include',headers:{{'Accept':'text/html,application/xhtml+xml'}}}})\
             .then(function(r){{return r.text().then(function(t){{return I.invoke('khi_result',{{id:{id},status:r.status,url:r.url,html:t}})}})}})\
             .catch(function(e){{I.invoke('khi_result',{{id:{id},status:0,url:'',html:String(e)}})}})}})()",
            u = serde_json::to_string(url).unwrap()
        );
        if let Err(e) = w.eval(&js) {
            self.pending.lock().unwrap().remove(&id);
            return Err(e.to_string());
        }
        match tokio::time::timeout(TIMEOUT, rx).await {
            Ok(Ok(raw)) => Ok(raw),
            _ => {
                self.pending.lock().unwrap().remove(&id);
                Err("KHInsider took too long to answer".into())
            }
        }
    }

    pub async fn get<R: Runtime>(&self, app: &AppHandle<R>, path: &str, fresh: bool) -> Result<Page, String> {
        let url = khi_url(path)?;
        if !fresh {
            if let Some((at, page)) = self.cache.lock().unwrap().get(&url) {
                if at.elapsed() < PAGE_TTL {
                    return Ok(page.clone());
                }
            }
        }
        let w = app.get_webview_window(LABEL).ok_or("The page loader isn't running")?;
        let mut raw = self.fetch_once(&w, &url).await?;
        if raw.status == 0 || is_challenge(raw.status, &raw.html) {
            // Let the hidden browser solve the challenge on the page itself, then try again.
            *self.ready.lock().unwrap() = false;
            let _ = w.navigate(url.parse().map_err(|e: url::ParseError| e.to_string())?);
            raw = self.fetch_once(&w, &url).await?;
            if raw.status == 0 {
                return Err(format!("Couldn't load {url}: {}", raw.html));
            }
            if is_challenge(raw.status, &raw.html) {
                return Err("KHInsider is asking for a browser check. Try again in a moment.".into());
            }
        }
        if raw.status >= 400 && raw.status != 404 {
            return Err(format!("HTTP {} for {url}", raw.status));
        }
        let page = Page { url: if raw.url.is_empty() { url.clone() } else { raw.url }, html: raw.html };
        let is_random = url::Url::parse(&url).map(|u| u.path().starts_with("/random-")).unwrap_or(false);
        if !is_random {
            let mut c = self.cache.lock().unwrap();
            if c.len() > 300 {
                let oldest = c.iter().min_by_key(|(_, (at, _))| *at).map(|(k, _)| k.clone());
                if let Some(k) = oldest {
                    c.remove(&k);
                }
            }
            c.insert(url, (Instant::now(), page.clone()));
        }
        Ok(page)
    }
}
