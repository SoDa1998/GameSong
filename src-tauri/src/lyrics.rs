//! LRCLIB (https://lrclib.net), a free, open lyrics database with time-synced lyrics.

use std::time::Duration;

use serde::Serialize;
use serde_json::Value;

const UA: &str = "GameSong/2.0 (https://downloads.khinsider.com client)";

#[derive(Serialize)]
pub struct Lyrics {
    id: Value,
    track: String,
    artist: String,
    album: String,
    duration: f64,
    instrumental: bool,
    plain: String,
    synced: String,
}

pub fn search(params: &Value) -> Result<Vec<Lyrics>, String> {
    let mut q = url::form_urlencoded::Serializer::new(String::new());
    let mut any = false;
    for k in ["q", "track_name", "artist_name", "album_name"] {
        let v: String = params.get(k).and_then(Value::as_str).unwrap_or("").trim().chars().take(200).collect();
        if !v.is_empty() {
            q.append_pair(k, &v);
            any = true;
        }
    }
    if !any {
        return Ok(Vec::new());
    }
    let url = format!("https://lrclib.net/api/search?{}", q.finish());
    // LRCLIB occasionally answers 5xx under load: retry those (and network errors) with a short back-off.
    let mut last = String::new();
    for attempt in 0..3u64 {
        if attempt > 0 {
            std::thread::sleep(Duration::from_millis(600 * attempt));
        }
        let res = crate::net::agent().get(&url).header("User-Agent", UA).header("Accept", "application/json").call();
        match res {
            Ok(mut r) => {
                let raw = r.body_mut().with_config().limit(20 << 20).read_to_vec().map_err(|e| e.to_string())?;
                let list: Value = serde_json::from_slice(&raw).map_err(|e| e.to_string())?;
                let s = |v: &Value, k: &str| v.get(k).and_then(Value::as_str).unwrap_or("").to_string();
                return Ok(list
                    .as_array()
                    .map(|a| a.as_slice())
                    .unwrap_or(&[])
                    .iter()
                    .take(25)
                    .map(|r| Lyrics {
                        id: r.get("id").cloned().unwrap_or(Value::Null),
                        track: s(r, "trackName"),
                        artist: s(r, "artistName"),
                        album: s(r, "albumName"),
                        duration: r.get("duration").and_then(Value::as_f64).unwrap_or(0.0),
                        instrumental: r.get("instrumental").and_then(Value::as_bool).unwrap_or(false),
                        plain: s(r, "plainLyrics"),
                        synced: s(r, "syncedLyrics"),
                    })
                    .collect());
            }
            Err(ureq::Error::StatusCode(c)) if c < 500 => return Err(format!("Lyrics service returned HTTP {c}")),
            Err(ureq::Error::StatusCode(c)) => last = format!("Lyrics service returned HTTP {c}"),
            Err(e) => last = e.to_string(),
        }
    }
    Err(last)
}
