//! One-time import of the Electron versions' library: liked songs, saved albums, history, playlists of
//! preferences… lived in Chromium local storage (<data>/Local Storage/leveldb, origin file://). The folder is
//! copied to a temporary place and read there, so the original is never opened or changed.

use std::collections::BTreeMap;
use std::path::Path;

use rusty_leveldb::{LdbIterator, Options, DB};

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for e in std::fs::read_dir(from)? {
        let e = e?;
        if e.file_type()?.is_file() && e.file_name() != "LOCK" {
            std::fs::copy(e.path(), to.join(e.file_name()))?;
        }
    }
    Ok(())
}

/// Chromium stores the string type in the first byte: 0 = UTF-16LE, 1 = Latin-1.
fn decode(b: &[u8]) -> Option<String> {
    match b.first()? {
        0 => {
            let u: Vec<u16> = b[1..].chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
            String::from_utf16(&u).ok()
        }
        1 => Some(b[1..].iter().map(|&c| c as char).collect()),
        _ => None,
    }
}

/// Returns the `gs:*` keys of the old app, or nothing if there is no old library.
pub fn read(data_dir: &Path) -> Option<BTreeMap<String, String>> {
    let src = data_dir.join("Local Storage").join("leveldb");
    if !src.is_dir() {
        return None;
    }
    let tmp = std::env::temp_dir().join(format!("gamesong-import-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&tmp);
    copy_dir(&src, &tmp).ok()?;
    let mut out = BTreeMap::new();
    {
        let mut opts = Options::default();
        opts.create_if_missing = false;
        let mut db = DB::open(&tmp, opts).ok()?;
        let mut it = db.new_iter().ok()?;
        let prefix = b"_file://\x00";
        while let Some((k, v)) = it.next() {
            if !k.starts_with(prefix) {
                continue;
            }
            let (Some(key), Some(val)) = (decode(&k[prefix.len()..]), decode(&v)) else { continue };
            if key.starts_with("gs:") {
                out.insert(key, val);
            }
        }
    }
    let _ = std::fs::remove_dir_all(&tmp);
    (!out.is_empty()).then_some(out)
}
