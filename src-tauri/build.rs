// Declaring the app's commands turns on Tauri's access control for them: every window gets only the
// commands its capability grants (capabilities/*.json). The hidden KHInsider page loader is a remote
// page, and Tauri only lets remote pages call commands that are declared and granted like this.
const COMMANDS: &[&str] = &[
    "khi_result", "khi_state",
    "app_ready", "app_info", "legacy_storage",
    "khi_home", "khi_list", "khi_search", "khi_album", "khi_random", "song_links",
    "dl_enqueue", "dl_cancel", "reveal",
    "settings_get", "settings_set", "choose_dir", "open_external",
    "lyrics_search", "appearance_set",
    "excl_cmd",
];

fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)))
        .expect("failed to run tauri-build");
}
