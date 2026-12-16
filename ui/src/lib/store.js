// App state. One plain object (S) plus change channels React subscribes to: 'app' for anything that
// redraws views, 'time' for the playback clock (several times a second, so only the progress bits
// listen to it). Everything the old app kept in localStorage under gs:* keys stays there, so history,
// likes and settings carry over from GameSong 1.x.
import { useSyncExternalStore } from 'react';
import { api } from './api.js';
import { slimAlbum, slimTrack, isHex, uid } from './util.js';

const subs = { app: new Set(), time: new Set(), np: new Set() };
const ver = { app: 0, time: 0, np: 0 };
const queued = new Set();
export function emit(ch = 'app') {
  if (queued.has(ch)) return;
  queued.add(ch);
  queueMicrotask(() => { queued.delete(ch); ver[ch]++; subs[ch].forEach((f) => f()); });
}
export function useChannel(ch = 'app') {
  return useSyncExternalStore((cb) => { subs[ch].add(cb); return () => subs[ch].delete(cb); }, () => ver[ch]);
}

export const store = {
  get(k, d) { try { const v = localStorage.getItem('gs:' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('gs:' + k, JSON.stringify(v)); } catch { /* storage full */ } },
};

export const PREF_DEFAULTS = {
  stream: 'MP3', volume: 0.8, muted: false, shuffle: false, repeat: 'off', queueOpen: false, npLyrics: false,
  autosave: true, sidebarCollapsed: false, theme: 'dark', themeColor: '', accent: '', glass: false, glassTransparency: 40, liquid: false, npControlsHidden: false, npIdle: 10, exclusive: false,
};

export const S = {
  info: { version: '', glassSupported: false, exclusiveAvailable: false, portable: false },
  liked: store.get('liked', []),
  saved: store.get('saved', []),
  recent: store.get('recent', []),
  history: store.get('history', []),
  // Recent searches, newest first: { kind: 'query', q, at } or { kind: 'album', path, title, thumb, year, type, at }
  searches: store.get('searches', []).map((s) => (s.kind ? s : { kind: 'query', q: s.q, at: s.at })),
  prefs: { ...PREF_DEFAULTS, ...store.get('prefs', {}) },
  settings: { downloadDir: '', concurrency: 3 },
  nav: { stack: [], idx: -1 },
  toasts: [],
  menu: null,         // { at: Element | {x, y}, items, kind }
  lightbox: null,     // image URL
  npOpen: false,
  fullscreen: false,
  savedAt: 0,
};
export const likedSet = () => new Set(S.liked.map((t) => t.id));
let liked = likedSet();
export const isLiked = (id) => liked.has(id);

// ------------------------------------------------------------------ toasts, menus, lightbox
export function toast(msg, kind = '') {
  const t = { id: uid(), msg, kind };
  S.toasts = [...S.toasts, t].slice(-4);
  emit();
  setTimeout(() => { S.toasts = S.toasts.filter((x) => x !== t); emit(); }, 3200);
}
/** items: { label, icon, right, onClick, on } | 'hr' | { header } */
export function openMenu(at, items, kind = '') { S.menu = { at, items, kind, key: uid() }; emit(); }
export function closeMenu() { if (S.menu) { S.menu = null; emit(); } }
export function openLightbox(src) { S.lightbox = src; emit(); }
export function closeLightbox() { S.lightbox = null; emit(); }

// ------------------------------------------------------------------ navigation
// Routes: { name: 'home' | 'search' | 'album' | 'list' | 'charts' | 'library' | 'collection' | 'liked' | 'history' | 'downloads' | 'settings', ... }
export const route = () => S.nav.stack[S.nav.idx] || { name: 'home' };
let scrollEl = null;
export const setScrollEl = (el) => { scrollEl = el; };
const saveScroll = () => { const r = S.nav.stack[S.nav.idx]; if (r && scrollEl) r.scroll = scrollEl.scrollTop; };
export function go(r, { replace = false } = {}) {
  S.menu = null;
  if (S.npOpen) { S.npOpen = false; emit('np'); }
  const prev = route();
  if (prev.name === 'settings' && r.name !== 'settings' && !autosaveOn() && settingsDirty()) {
    toast('Your settings changes aren’t saved yet. Open Settings to save or discard them');
  }
  saveScroll();
  if (replace && S.nav.idx >= 0) S.nav.stack[S.nav.idx] = r;
  else { S.nav.stack = S.nav.stack.slice(0, S.nav.idx + 1); S.nav.stack.push(r); S.nav.idx++; }
  S.nav.restore = false;
  emit();
}
export function back() { if (S.nav.idx > 0) { saveScroll(); S.nav.idx--; S.nav.restore = true; if (S.npOpen) { S.npOpen = false; emit('np'); } emit(); } }
export function forward() { if (S.nav.idx < S.nav.stack.length - 1) { saveScroll(); S.nav.idx++; S.nav.restore = true; if (S.npOpen) { S.npOpen = false; emit('np'); } emit(); } }
export const refresh = () => { S.nav.stack[S.nav.idx] = { ...route(), nonce: uid() }; emit(); };

// ------------------------------------------------------------------ settings (autosave or Save / Discard)
// App settings (what the Settings page controls) vs. UI state (volume, shuffle, open panels...).
// UI state always saves. Settings save on every change while Autosave is on; with it off they still
// apply live (so you can preview them) but are only written when you press Save.
export const SETTING_KEYS = ['stream', 'exclusive', 'theme', 'themeColor', 'accent', 'glass', 'glassTransparency'];
const pickSettings = (o) => Object.fromEntries(SETTING_KEYS.map((k) => [k, o[k]]));
let committed = pickSettings(S.prefs);
let pendingMain = {};               // unsaved download folder / simultaneous downloads (they live in settings.json)
let dirtyNoticeShown = false;
export const autosaveOn = () => S.prefs.autosave !== false;
const sameSettings = (a, b) => SETTING_KEYS.every((k) => (a[k] ?? null) === (b[k] ?? null));
export const settingsDirty = () => !sameSettings(S.prefs, committed) || Object.keys(pendingMain).length > 0;
export const shownSettings = () => ({ ...S.settings, ...pendingMain });
export const committedSettings = () => committed;
function flashSaved() { S.savedAt = Date.now(); emit(); setTimeout(() => emit(), 1700); }

export function savePrefs() {
  if (autosaveOn()) {
    const changed = !sameSettings(S.prefs, committed);
    committed = pickSettings(S.prefs);
    store.set('prefs', S.prefs);
    if (changed) flashSaved();
  } else {
    store.set('prefs', { ...S.prefs, ...committed });
    if (settingsDirty() && !dirtyNoticeShown && route().name !== 'settings') {
      dirtyNoticeShown = true;
      toast('Autosave is off: save this change in Settings to keep it');
    }
  }
  if (!settingsDirty()) dirtyNoticeShown = false;
  emit();
}
export async function setMainSetting(patch) {
  if (autosaveOn()) { S.settings = await api.setSettings(patch); flashSaved(); }
  else { Object.assign(pendingMain, patch); }
  emit();
}
export async function saveSettingsNow() {
  committed = pickSettings(S.prefs);
  store.set('prefs', S.prefs);
  if (Object.keys(pendingMain).length) { S.settings = await api.setSettings(pendingMain); pendingMain = {}; }
  flashSaved();
}
/** Returns the saved settings so the caller can re-apply theme / exclusive mode. */
export function discardSettings() {
  Object.assign(S.prefs, committed);
  pendingMain = {};
  emit();
  return committed;
}

// ------------------------------------------------------------------ library: likes, saves, history, searches
export function toggleLike(t) {
  const i = S.liked.findIndex((x) => x.id === t.id);
  if (i >= 0) { S.liked.splice(i, 1); toast('Removed from Liked songs'); }
  else { S.liked.unshift(slimTrack(t)); toast('Added to Liked songs'); }
  S.liked = [...S.liked];
  store.set('liked', S.liked); liked = likedSet();
  emit();
}
export const isSaved = (path) => S.saved.some((s) => s.path === path);
export function toggleSave(album) {
  const i = S.saved.findIndex((s) => s.path === album.path);
  if (i >= 0) { S.saved = S.saved.filter((_, k) => k !== i); toast('Removed from Library'); }
  else { S.saved = [slimAlbum(album), ...S.saved]; toast('Saved to Library'); }
  store.set('saved', S.saved);
  emit();
}
// Listen history: every song that actually starts playing, newest first. Resuming after a pause, or
// repeat-one, doesn't add a duplicate.
export function pushHistory(t) {
  if (!t?.id || S.history[0]?.id === t.id) return;
  S.history = [{ ...slimTrack(t), playedAt: Date.now() }, ...S.history].slice(0, 200);
  store.set('history', S.history);
  emit();
}
export function pushRecent(a, known) {
  if (!a.path) return;
  const entry = known ? slimAlbum(known) : a;
  S.recent = [entry, ...S.recent.filter((r) => r.path !== a.path)].slice(0, 30);
  store.set('recent', S.recent);
  emit();
}
// Searches run as you type, so a query that extends (or trims) the one saved a few seconds ago
// replaces it: typing "zelda" saves "zelda", not "z", "ze", "zel"...
export function pushSearch(q) {
  const k = q.toLowerCase();
  const isQ = (s) => s.kind === 'query';
  const last = S.searches.find(isQ);
  const lk = last?.q.toLowerCase();
  const typing = last && Date.now() - last.at < 15000 && (k.startsWith(lk) || lk.startsWith(k));
  const older = S.searches.filter((s) => !(isQ(s) && (s === (typing ? last : null) || s.q.toLowerCase() === k)));
  S.searches = [{ kind: 'query', q, at: Date.now() }, ...older].slice(0, 24);
  store.set('searches', S.searches);
}
// An album opened or played from search results joins the recent searches.
export function pushSearchAlbum(a) {
  if (!a?.path) return;
  const entry = { kind: 'album', ...slimAlbum(a), platforms: a.platforms || '', at: Date.now() };
  S.searches = [entry, ...S.searches.filter((s) => !(s.kind === 'album' && s.path === a.path))].slice(0, 24);
  store.set('searches', S.searches);
}
export const searchKey = (s) => (s.kind === 'album' ? 'a:' + s.path : 'q:' + s.q.toLowerCase());
export function forgetSearch(key) { S.searches = S.searches.filter((s) => searchKey(s) !== key); store.set('searches', S.searches); emit(); }
export function clearSearches() { S.searches = []; store.set('searches', []); emit(); toast('Recent searches cleared'); }
export function clearHistory({ albums = false } = {}) {
  S.history = []; store.set('history', []);
  if (albums) { S.recent = []; store.set('recent', []); }
  emit();
}

// ------------------------------------------------------------------ data caches
const albumCache = new Map();
const albumLoads = new Map();
export const cachedAlbum = (path) => albumCache.get(path);
export function getAlbum(path) {
  if (albumCache.has(path)) return Promise.resolve(albumCache.get(path));
  if (!albumLoads.has(path)) {
    albumLoads.set(path, api.album(path).then((a) => { albumCache.set(path, a); albumLoads.delete(path); return a; }, (e) => { albumLoads.delete(path); throw e; }));
  }
  return albumLoads.get(path);
}
export const rememberAlbum = (a) => albumCache.set(a.path, a);
export const accentOk = (c) => isHex(c);
