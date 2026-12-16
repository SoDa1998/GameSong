//! The download queue: songs (in any format the album offers) and cover art, saved into
//! <download folder>/<album>/. Progress goes to the UI as "dl" events.

use std::collections::{HashSet, VecDeque};
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use crate::net::{agent, is_media_url};
use crate::AppState;

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub id: String,
    #[serde(default)]
    pub song_path: Option<String>,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub format: Option<String>,
    #[serde(default)]
    pub folder: Option<String>,
    #[serde(default)]
    pub filename: Option<String>,
}

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Update {
    pub id: String,
    pub state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub received: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub format: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Default)]
pub struct Queue {
    waiting: Mutex<VecDeque<Item>>,
    active: Mutex<Vec<(String, Arc<AtomicBool>)>>,
    cancelled: Mutex<HashSet<String>>,
}

/// Same rules as Windows Explorer: no reserved characters, no trailing dots or spaces.
pub fn sanitize(s: &str) -> String {
    let mut out: String = s.chars().map(|c| if "<>:\"/\\|?*".contains(c) || (c as u32) < 0x20 { '_' } else { c }).collect();
    while out.ends_with('.') || out.ends_with(' ') {
        out.pop();
    }
    let out: String = out.trim().chars().take(150).collect();
    if out.is_empty() {
        "Untitled".into()
    } else {
        out
    }
}

fn send(app: &AppHandle, u: Update) {
    let _ = app.emit("dl", u);
}

pub fn enqueue(app: &AppHandle, items: Vec<Item>) {
    let st = app.state::<AppState>();
    for it in items {
        send(app, Update { id: it.id.clone(), state: "queued", ..Default::default() });
        st.downloads.waiting.lock().unwrap().push_back(it);
    }
    pump(app);
}

pub fn cancel(app: &AppHandle, id: &str) {
    let st = app.state::<AppState>();
    st.downloads.cancelled.lock().unwrap().insert(id.to_string());
    let removed = {
        let mut w = st.downloads.waiting.lock().unwrap();
        let before = w.len();
        w.retain(|i| i.id != id);
        before != w.len()
    };
    if removed {
        send(app, Update { id: id.to_string(), state: "cancelled", ..Default::default() });
    }
    let active = st.downloads.active.lock().unwrap();
    if let Some((_, flag)) = active.iter().find(|(i, _)| i == id) {
        flag.store(true, Ordering::Relaxed);
    }
}

fn pump(app: &AppHandle) {
    let st = app.state::<AppState>();
    let limit = st.settings.get().concurrency.max(1) as usize;
    loop {
        let item = {
            let active = st.downloads.active.lock().unwrap();
            if active.len() >= limit {
                return;
            }
            drop(active);
            match st.downloads.waiting.lock().unwrap().pop_front() {
                Some(i) => i,
                None => return,
            }
        };
        if st.downloads.cancelled.lock().unwrap().contains(&item.id) {
            continue;
        }
        let flag = Arc::new(AtomicBool::new(false));
        st.downloads.active.lock().unwrap().push((item.id.clone(), flag.clone()));
        let app2 = app.clone();
        std::thread::spawn(move || {
            let id = item.id.clone();
            let mut tmp: Option<PathBuf> = None;
            let result = run(&app2, &item, &flag, &mut tmp);
            if let Err(e) = result {
                if let Some(t) = tmp {
                    let _ = std::fs::remove_file(t);
                }
                let st = app2.state::<AppState>();
                let cancelled = flag.load(Ordering::Relaxed) || st.downloads.cancelled.lock().unwrap().contains(&id);
                send(
                    &app2,
                    Update { id: id.clone(), state: if cancelled { "cancelled" } else { "error" }, error: (!cancelled).then_some(e), ..Default::default() },
                );
            }
            app2.state::<AppState>().downloads.active.lock().unwrap().retain(|(i, _)| *i != id);
            pump(&app2);
        });
    }
}

fn run(app: &AppHandle, item: &Item, cancel: &AtomicBool, tmp: &mut Option<PathBuf>) -> Result<(), String> {
    let st = app.state::<AppState>();
    send(app, Update { id: item.id.clone(), state: "resolving", ..Default::default() });
    let (url, format) = match (&item.url, &item.song_path) {
        (Some(u), _) => (u.clone(), item.format.clone().unwrap_or_default()),
        (None, Some(sp)) => {
            let links = tauri::async_runtime::block_on(crate::song_links_for(app, sp))?;
            let want = item.format.clone().unwrap_or_default().to_uppercase();
            let pick = links.iter().find(|l| l.format == want).or(links.first()).ok_or("No download links found")?;
            (pick.url.clone(), pick.format.clone())
        }
        _ => return Err("Nothing to download".into()),
    };
    if !is_media_url(&url) {
        return Err(format!("Unexpected media host for {url}"));
    }
    let dir = PathBuf::from(st.settings.get().download_dir).join(sanitize(item.folder.as_deref().unwrap_or("GameSong")));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let name = item.filename.clone().unwrap_or_else(|| {
        let last = url::Url::parse(&url).ok().and_then(|u| u.path_segments().and_then(|mut s| s.next_back().map(str::to_string))).unwrap_or_default();
        percent_encoding::percent_decode_str(&last).decode_utf8_lossy().into_owned()
    });
    let file = dir.join(sanitize(&name));
    let part = PathBuf::from(format!("{}.part", file.display()));
    *tmp = Some(part.clone());

    let mut res = agent().get(&url).call().map_err(|e| e.to_string())?;
    let total: u64 = res.headers().get("content-length").and_then(|v| v.to_str().ok()?.parse().ok()).unwrap_or(0);
    let mut out = std::io::BufWriter::new(std::fs::File::create(&part).map_err(|e| e.to_string())?);
    let mut reader = res.body_mut().as_reader();
    let mut buf = vec![0u8; 64 * 1024];
    let mut received = 0u64;
    let mut last = Instant::now();
    send(app, Update { id: item.id.clone(), state: "downloading", received: Some(0), total: Some(total), format: Some(format.clone()), ..Default::default() });
    loop {
        if cancel.load(Ordering::Relaxed) {
            return Err("cancelled".into());
        }
        let n = reader.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        out.write_all(&buf[..n]).map_err(|e| e.to_string())?;
        received += n as u64;
        if last.elapsed().as_millis() > 200 {
            last = Instant::now();
            send(app, Update { id: item.id.clone(), state: "downloading", received: Some(received), total: Some(total), ..Default::default() });
        }
    }
    out.flush().map_err(|e| e.to_string())?;
    drop(out);
    let _ = std::fs::remove_file(&file);
    std::fs::rename(&part, &file).map_err(|e| e.to_string())?;
    *tmp = None;
    send(
        app,
        Update {
            id: item.id.clone(),
            state: "done",
            received: Some(received),
            total: Some(if total > 0 { total } else { received }),
            file: Some(file.to_string_lossy().into_owned()),
            format: Some(format),
            ..Default::default()
        },
    );
    Ok(())
}
