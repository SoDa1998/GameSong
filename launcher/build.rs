//! Embeds the GameSong app exe and WebView2Loader.dll (paths from GS_APP / GS_LOADER) plus the icon and version
//! resource. The resource script is copied into OUT_DIR first: WinLibs' windres cannot handle spaces in paths.
use std::path::PathBuf;

fn fnv(h: &mut u64, data: &[u8]) {
    for b in data {
        *h ^= *b as u64;
        *h = h.wrapping_mul(0x100_0000_01b3);
    }
}

fn main() {
    for v in ["GS_APP", "GS_LOADER", "GS_VERSION"] {
        println!("cargo:rerun-if-env-changed={v}");
    }
    println!("cargo:rerun-if-changed=launcher.rc");
    let app = std::env::var("GS_APP").expect("set GS_APP to the built app exe");
    let loader = std::env::var("GS_LOADER").expect("set GS_LOADER to WebView2Loader.dll");
    let version = std::env::var("GS_VERSION").unwrap_or_else(|_| "0.0.0".into());
    println!("cargo:rerun-if-changed={app}");
    println!("cargo:rerun-if-changed={loader}");
    let mut h = 0xcbf2_9ce4_8422_2325u64;
    fnv(&mut h, &std::fs::read(&app).unwrap());
    fnv(&mut h, &std::fs::read(&loader).unwrap());
    println!("cargo:rustc-env=GS_HASH={h:016x}");

    let out = PathBuf::from(std::env::var("OUT_DIR").unwrap());
    let manifest = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
    std::fs::copy(manifest.join("../src-tauri/icons/icon.ico"), out.join("icon.ico")).unwrap();
    let nums: Vec<&str> = version.split('.').collect();
    let comma = format!("{},{},{},0", nums.first().unwrap_or(&"0"), nums.get(1).unwrap_or(&"0"), nums.get(2).unwrap_or(&"0"));
    let rc = std::fs::read_to_string(manifest.join("launcher.rc")).unwrap().replace("@COMMA@", &comma).replace("@VERSION@", &version);
    std::fs::write(out.join("launcher.rc"), rc).unwrap();
    embed_resource::compile(out.join("launcher.rc"), embed_resource::NONE).manifest_optional().unwrap();
}
