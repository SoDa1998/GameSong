//! GameSong portable: one .exe that carries the app and WebView2Loader.dll.
//!
//! GNU-built WebView2 apps load WebView2Loader.dll before main() runs, so the app cannot unpack the DLL itself. This
//! launcher unpacks both once per version to %LOCALAPPDATA%\GameSong\bin\<hash>\ and starts the app from there. It
//! sets GAMESONG_PORTABLE_DIR to its own folder, so settings ("GameSong Data") and downloads ("GameSong Downloads")
//! stay beside the portable exe, as in 1.x.
#![windows_subsystem = "windows"]

use std::path::{Path, PathBuf};
use std::process::Command;

static APP: &[u8] = include_bytes!(env!("GS_APP"));
static LOADER: &[u8] = include_bytes!(env!("GS_LOADER"));
const HASH: &str = env!("GS_HASH");
const APP_NAME: &str = "GameSong.exe";

#[link(name = "user32")]
extern "system" {
    fn MessageBoxW(hwnd: *mut core::ffi::c_void, text: *const u16, caption: *const u16, kind: u32) -> i32;
}

fn error_box(msg: &str) {
    let w = |s: &str| s.encode_utf16().chain(std::iter::once(0)).collect::<Vec<u16>>();
    unsafe { MessageBoxW(std::ptr::null_mut(), w(msg).as_ptr(), w("GameSong").as_ptr(), 0x10) };
}

/// Writes `data` to `path` unless a file of the same size is already there (temp name, then rename).
fn ensure(path: &Path, data: &[u8]) -> std::io::Result<()> {
    if std::fs::metadata(path).map(|m| m.len() == data.len() as u64).unwrap_or(false) {
        return Ok(());
    }
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, data)?;
    let _ = std::fs::remove_file(path);
    std::fs::rename(&tmp, path)
}

fn unpack() -> std::io::Result<PathBuf> {
    let base = std::env::var_os("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(std::env::temp_dir).join("GameSong").join("bin");
    let dir = base.join(HASH);
    std::fs::create_dir_all(&dir)?;
    ensure(&dir.join("WebView2Loader.dll"), LOADER)?;
    ensure(&dir.join(APP_NAME), APP)?;
    // Best effort: drop older versions (a copy that is still running stays locked and is skipped).
    if let Ok(entries) = std::fs::read_dir(&base) {
        for e in entries.flatten() {
            if e.file_name() != HASH && e.path().is_dir() {
                let _ = std::fs::remove_dir_all(e.path());
            }
        }
    }
    Ok(dir.join(APP_NAME))
}

fn main() {
    let exe = match unpack() {
        Ok(p) => p,
        Err(e) => return error_box(&format!("GameSong could not unpack itself:\n{e}")),
    };
    let here = std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf)).unwrap_or_default();
    if let Err(e) = Command::new(&exe).args(std::env::args_os().skip(1)).env("GAMESONG_PORTABLE_DIR", &here).spawn() {
        error_box(&format!("GameSong could not start:\n{e}"));
    }
}
