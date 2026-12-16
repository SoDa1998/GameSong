//! Where GameSong keeps its data, and the settings the Rust side owns (download folder, simultaneous
//! downloads, window appearance). Everything else the UI keeps in its own local storage.
//!
//! The data folder is the one the Electron versions used (%APPDATA%\GameSong), so settings.json and the
//! album-art cache carry over. The portable build keeps it beside the exe; GAMESONG_USER_DATA points it at a
//! scratch folder for testing, so a test run never touches the real one.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

pub fn portable_dir() -> Option<PathBuf> {
    std::env::var_os("GAMESONG_PORTABLE_DIR").map(PathBuf::from).filter(|p| p.is_dir())
}

pub fn data_dir() -> PathBuf {
    if let Some(p) = portable_dir() {
        return p.join("GameSong Data");
    }
    if let Some(p) = std::env::var_os("GAMESONG_USER_DATA") {
        return std::path::absolute(PathBuf::from(p)).unwrap_or_default();
    }
    let appdata = std::env::var_os("APPDATA").map(PathBuf::from).unwrap_or_else(std::env::temp_dir);
    appdata.join("GameSong")
}

fn default_download_dir() -> PathBuf {
    if let Some(p) = portable_dir() {
        return p.join("GameSong Downloads");
    }
    let home = std::env::var_os("USERPROFILE").map(PathBuf::from).unwrap_or_else(std::env::temp_dir);
    home.join("Music").join("GameSong")
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Appearance {
    #[serde(default)]
    pub glass: bool,
    /// Title-bar buttons drawn light (Now Playing is always dark).
    #[serde(default = "yes")]
    pub dark: bool,
    #[serde(default)]
    pub theme_dark: Option<bool>,
    #[serde(default)]
    pub follow_system: bool,
    #[serde(default)]
    pub bg: String,
}
fn yes() -> bool {
    true
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    #[serde(default)]
    pub download_dir: String,
    #[serde(default)]
    pub concurrency: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub appearance: Option<Appearance>,
    /// Keys written by other versions are kept as they are.
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

pub struct SettingsStore {
    file: PathBuf,
    pub data: Mutex<Settings>,
}

impl SettingsStore {
    pub fn load(dir: &Path) -> Self {
        let file = dir.join("settings.json");
        let mut s: Settings = std::fs::read_to_string(&file)
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or(Settings { download_dir: String::new(), concurrency: 0, appearance: None, extra: Map::new() });
        if s.download_dir.is_empty() || !Path::new(&s.download_dir).is_absolute() {
            s.download_dir = default_download_dir().to_string_lossy().into_owned();
        }
        if !(1..=6).contains(&s.concurrency) {
            s.concurrency = 3;
        }
        Self { file, data: Mutex::new(s) }
    }

    pub fn get(&self) -> Settings {
        self.data.lock().unwrap().clone()
    }

    pub fn save(&self) {
        let s = self.get();
        if let Some(dir) = self.file.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let tmp = self.file.with_extension("json.tmp");
        if std::fs::write(&tmp, serde_json::to_vec_pretty(&s).unwrap_or_default()).is_ok() {
            let _ = std::fs::rename(&tmp, &self.file);
        }
    }

    /// Applies `{ concurrency?, downloadDir? }` from the UI (download folders must be absolute paths).
    pub fn patch(&self, patch: &Value) -> Settings {
        {
            let mut s = self.data.lock().unwrap();
            if let Some(n) = patch.get("concurrency").and_then(Value::as_u64) {
                s.concurrency = n.clamp(1, 6) as u32;
            }
            if let Some(d) = patch.get("downloadDir").and_then(Value::as_str) {
                let p = Path::new(d);
                if p.is_absolute() && std::fs::create_dir_all(p).is_ok() {
                    s.download_dir = d.to_string();
                }
            }
        }
        self.save();
        self.get()
    }

    pub fn set_appearance(&self, a: Appearance) {
        self.data.lock().unwrap().appearance = Some(a);
        self.save();
    }
}

/// Frosted glass needs the acrylic backdrop of Windows 11 22H2 (build 22621) or newer.
pub fn glass_supported() -> bool {
    #[cfg(windows)]
    {
        windows_build() >= 22621
    }
    #[cfg(not(windows))]
    {
        false
    }
}

#[cfg(windows)]
fn windows_build() -> u32 {
    // RtlGetVersion isn't subject to the compatibility shims that make GetVersionEx lie.
    #[repr(C)]
    struct OsVersionInfo {
        size: u32,
        major: u32,
        minor: u32,
        build: u32,
        platform: u32,
        csd: [u16; 128],
    }
    #[link(name = "ntdll")]
    extern "system" {
        fn RtlGetVersion(info: *mut OsVersionInfo) -> i32;
    }
    let mut v = OsVersionInfo { size: std::mem::size_of::<OsVersionInfo>() as u32, major: 0, minor: 0, build: 0, platform: 0, csd: [0; 128] };
    unsafe { RtlGetVersion(&mut v) };
    v.build
}
