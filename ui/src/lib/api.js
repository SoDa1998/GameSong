// Bridge to the Rust side (src-tauri/src/main.rs). Every call is a Tauri command; pages from
// downloads.khinsider.com are fetched and parsed in Rust, so the UI only ever sees plain data.
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';

export const appWindow = getCurrentWindow();
export const SITE = 'https://downloads.khinsider.com';
export const SUPPORT_URL = SITE + '/forums/index.php?account/upgrades'; // KHInsider donations / VIP
// Album art goes through the app's cover cache (resized originals, see covers.rs).
export const COVER_BASE = 'http://gscover.localhost/';

export const api = {
  info: () => invoke('app_info'),
  ready: () => invoke('app_ready'),
  legacyStorage: () => invoke('legacy_storage'),

  home: () => invoke('khi_home'),
  list: (path, page = 1) => invoke('khi_list', { path, page }),
  search: (q, sort, atype) => invoke('khi_search', { q, sort: sort || null, atype: atype || null }),
  album: (path) => invoke('khi_album', { path }),
  random: () => invoke('khi_random'),
  songLinks: (songPath) => invoke('song_links', { songPath }),

  enqueueDownloads: (items) => invoke('dl_enqueue', { items }),
  cancelDownload: (id) => invoke('dl_cancel', { id }),
  reveal: (file) => invoke('reveal', { file: file || null }),

  getSettings: () => invoke('settings_get'),
  setSettings: (patch) => invoke('settings_set', { patch }),
  chooseDir: (current) => invoke('choose_dir', { current: current || null }),
  openExternal: (url) => invoke('open_external', { url }),
  searchLyrics: (params) => invoke('lyrics_search', { params }),
  setAppearance: (appearance) => invoke('appearance_set', { appearance }),

  exclusive: (cmd) => invoke('excl_cmd', { cmd }),
  onExclusive: (fn) => listen('excl', (e) => fn(e.payload)),
  onDownload: (fn) => listen('dl', (e) => fn(e.payload)),
};
