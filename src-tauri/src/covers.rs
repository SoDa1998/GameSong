//! Album art at the size the UI asks for.
//!
//! KHInsider's CDN only has 60px / 117px thumbnails or the full ~1000px original (often a 0.5-1 MB PNG). The
//! `gscover` scheme downloads the original once, scales it to the requested size and keeps a JPEG in
//! <data>/covers, so covers stay sharp without re-downloading megabytes. URL shape:
//! gscover://localhost/<px>/<percent-encoded original URL> (http://gscover.localhost/... on Windows).

use std::collections::HashSet;
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex};

use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use tauri::http::{Request, Response};

use crate::net::{agent, is_media_url, Gate};

static WORKERS: Gate = Gate::new(6);
static BUSY: Mutex<Option<HashSet<PathBuf>>> = Mutex::new(None);
static BUSY_CV: Condvar = Condvar::new();

fn reply(status: u16, kind: &str, body: Vec<u8>) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header("Content-Type", kind)
        .header("Cache-Control", "max-age=31536000")
        .header("Access-Control-Allow-Origin", "*")
        .body(body)
        .unwrap()
}

pub fn handle(dir: &Path, req: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let path = req.uri().path().trim_start_matches('/');
    let (px, rest) = path.split_once('/').unwrap_or(("512", ""));
    let px: u32 = px.parse::<u32>().unwrap_or(512).clamp(64, 1600);
    let src = percent_encoding::percent_decode_str(rest).decode_utf8_lossy().into_owned();
    if !is_media_url(&src) {
        return reply(403, "text/plain", Vec::new());
    }
    let file = dir.join(format!("{}-{px}.jpg", sha1_smol::Sha1::from(src.as_bytes()).digest()));
    if let Ok(bytes) = std::fs::read(&file) {
        return reply(200, "image/jpeg", bytes);
    }

    // One download per file at a time; a second request for it waits and then reads the result.
    {
        let mut busy = BUSY.lock().unwrap();
        while busy.get_or_insert_with(HashSet::new).contains(&file) {
            busy = BUSY_CV.wait(busy).unwrap();
        }
        if let Ok(bytes) = std::fs::read(&file) {
            return reply(200, "image/jpeg", bytes);
        }
        busy.get_or_insert_with(HashSet::new).insert(file.clone());
    }
    let result = {
        let _slot = WORKERS.enter();
        make(&src, px, &file)
    };
    BUSY.lock().unwrap().get_or_insert_with(HashSet::new).remove(&file);
    BUSY_CV.notify_all();
    match result {
        Ok((kind, body)) => reply(200, &kind, body),
        Err(status) => reply(status, "text/plain", Vec::new()),
    }
}

fn make(src: &str, px: u32, file: &Path) -> Result<(String, Vec<u8>), u16> {
    let mut res = agent().get(src).call().map_err(|e| match e {
        ureq::Error::StatusCode(c) => c,
        _ => 502,
    })?;
    let kind = res.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("image/jpeg").to_string();
    let original = res.body_mut().with_config().limit(40 << 20).read_to_vec().map_err(|_| 502u16)?;
    // Formats the decoder doesn't know are passed through untouched.
    let Ok(img) = image::load_from_memory(&original) else { return Ok((kind, original)) };
    let img = if img.width().max(img.height()) > px { img.resize(px, px, FilterType::Lanczos3) } else { img };
    let mut out = Vec::new();
    JpegEncoder::new_with_quality(Cursor::new(&mut out), 88).encode_image(&img.to_rgb8()).map_err(|_| 500u16)?;
    if let Some(d) = file.parent() {
        let _ = std::fs::create_dir_all(d);
    }
    let tmp = file.with_extension("part");
    if std::fs::write(&tmp, &out).is_ok() {
        let _ = std::fs::rename(&tmp, file);
    }
    Ok(("image/jpeg".into(), out))
}

/// Keep the cache bounded: beyond ~4000 files, drop the oldest down to 3000.
pub fn prune(dir: PathBuf) {
    std::thread::spawn(move || {
        let Ok(rd) = std::fs::read_dir(&dir) else { return };
        let mut files: Vec<(std::time::SystemTime, PathBuf)> =
            rd.flatten().filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path()))).collect();
        if files.len() <= 4000 {
            return;
        }
        files.sort();
        let drop = files.len() - 3000;
        for (_, p) in files.into_iter().take(drop) {
            let _ = std::fs::remove_file(p);
        }
    });
}
