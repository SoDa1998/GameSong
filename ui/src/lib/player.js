// The player: queue, shuffle / repeat, exclusive mode, volume and the saved session.
import { api } from './api.js';
import { PlaybackEngine } from './engine.js';
import { S, emit, store, savePrefs, toast, pushHistory, pushRecent, cachedAlbum, getAlbum } from './store.js';
import { slimTrack, shuffleArr, fullCover, art } from './util.js';
import { applyTheme } from './theme.js';

export const audio = new PlaybackEngine();
export const P = { queue: [], idx: -1, unshuffled: null, context: null, current: null, format: '', tok: 0, loading: false, resumeAt: 0 };

export const isPlaying = () => !!P.current && !!audio.src && !audio.paused;
export const exclusiveWanted = () => S.info.exclusiveAvailable && !!S.prefs.exclusive;

// ------------------------------------------------------------------ song links (cached in Rust too)
const linkCache = new Map();
export async function songLinks(songPath) {
  if (linkCache.has(songPath)) return linkCache.get(songPath);
  const links = await api.songLinks(songPath);
  if (!links.length) throw new Error('No download links found for this song');
  linkCache.set(songPath, links);
  return links;
}
function pickStream(links) {
  const want = S.prefs.stream;
  return links.find((l) => l.format === want) || links.find((l) => l.format === 'MP3') || links[0];
}

// ------------------------------------------------------------------ queue
export function playList(tracks, start = 0, context = null, { forceShuffle = false } = {}) {
  if (!tracks.length) return;
  if (forceShuffle && !S.prefs.shuffle) { S.prefs.shuffle = true; savePrefs(); }
  P.queue = tracks.map(slimTrack); P.context = context; P.unshuffled = null;
  if (S.prefs.shuffle) {
    P.unshuffled = P.queue.slice();
    const first = forceShuffle ? P.queue.splice(Math.floor(Math.random() * P.queue.length), 1)[0] : P.queue.splice(start, 1)[0];
    P.queue = [first, ...shuffleArr(P.queue)];
    start = 0;
  }
  P.idx = start;
  loadAndPlay();
}
export async function playAlbum(path, { shuffle = false } = {}) {
  if (P.current?.albumPath === path && P.context === 'album:' + path && !shuffle) { togglePlay(); return; }
  try {
    const a = await getAlbum(path);
    playList(a.tracks, 0, 'album:' + path, { forceShuffle: shuffle });
  } catch { toast("Couldn't load this album", 'err'); }
}
export function addToQueue(tracks, nextUp = false) {
  const items = tracks.map(slimTrack);
  if (!P.current) { playList(items, 0, null); return; }
  if (nextUp) P.queue.splice(P.idx + 1, 0, ...items); else P.queue.push(...items);
  if (P.unshuffled) P.unshuffled.push(...items);
  P.queue = [...P.queue];
  persistSession(true); emit();
  toast(nextUp ? 'Playing next' : 'Added to queue');
}
export function removeFromQueue(i) { P.queue = P.queue.filter((_, k) => k !== i); if (i < P.idx) P.idx--; persistSession(true); emit(); }
export function clearUpNext() { P.queue = P.queue.slice(0, P.idx + 1); P.unshuffled = null; persistSession(true); emit(); }
export function playAt(i) { P.idx = i; loadAndPlay(); }

async function loadAndPlay(autoplay = true, startAt = 0) {
  const t = P.queue[P.idx];
  if (!t) return;
  const tok = ++P.tok;
  P.current = t;
  setLoading(true);
  nowPlayingChanged();
  try {
    const links = await songLinks(t.songPath);
    if (tok !== P.tok) return;
    const flac = links.find((l) => l.format === 'FLAC');
    let exclusive = false;
    if (exclusiveWanted() && flac) {
      try {
        await audio.loadExclusive(flac.url, startAt, autoplay);
        if (tok !== P.tok) return;
        exclusive = true;
        P.format = 'FLAC';
      } catch (e) {
        if (tok !== P.tok || e.code === 'superseded') return;
        explainExclusiveFailure(e);
      }
    } else if (exclusiveWanted() && !flac) {
      noteOnce(`noflac:${t.albumPath}`, 'No FLAC for this album, so it plays normally instead of in Exclusive mode');
    }
    if (!exclusive) {
      const link = pickStream(links);
      P.format = link.format;
      audio.loadHtml(link.url, startAt);
    }
    applyVolume();
    nowPlayingChanged();
    if (autoplay && !exclusive) await audio.play();
    pushRecent({ path: t.albumPath, title: t.albumTitle, thumb: t.cover }, cachedAlbum(t.albumPath));
    persistSession(true);
    const nxt = P.queue[P.idx + 1];
    if (nxt) songLinks(nxt.songPath).catch(() => {});
  } catch (e) {
    if (tok !== P.tok || e?.name === 'AbortError') return;
    console.error(e);
    toast(`Couldn't play “${t.name}”`, 'err');
    if (autoplay && P.idx < P.queue.length - 1) setTimeout(() => { if (tok === P.tok) next(); }, 900);
  } finally {
    if (tok === P.tok) setLoading(false);
  }
}

export function togglePlay(fallback) {
  if (!P.current) { if (fallback?.tracks?.length) playList(fallback.tracks, 0, fallback.context); return; }
  if (!audio.src) { loadAndPlay(true, P.resumeAt || 0); P.resumeAt = 0; return; }
  if (audio.paused) audio.play().catch(() => {}); else audio.pause();
}
export function next(auto = false) {
  if (!P.queue.length) return;
  if (auto && S.prefs.repeat === 'one') { audio.currentTime = 0; audio.play(); return; }
  if (P.idx < P.queue.length - 1) P.idx++;
  else if (S.prefs.repeat === 'all') P.idx = 0;
  else { if (auto) { audio.pause(); audio.currentTime = 0; } return; }
  loadAndPlay();
}
export function prev() {
  if (audio.currentTime > 3 || P.idx <= 0) { audio.currentTime = 0; return; }
  P.idx--; loadAndPlay();
}
export function seek(sec) { if (audio.src) audio.currentTime = sec; else { P.resumeAt = sec; emit('time'); } }
export function toggleShuffle() {
  S.prefs.shuffle = !S.prefs.shuffle; savePrefs();
  if (P.current) {
    if (S.prefs.shuffle) {
      P.unshuffled = P.queue.slice();
      P.queue = [...P.queue.slice(0, P.idx + 1), ...shuffleArr(P.queue.slice(P.idx + 1))];
    } else if (P.unshuffled) {
      const i = P.unshuffled.findIndex((t) => t.id === P.current.id);
      P.queue = P.unshuffled; P.idx = Math.max(0, i); P.unshuffled = null;
    }
  }
  persistSession(true); emit();
}
export function cycleRepeat() {
  const order = ['off', 'all', 'one'];
  S.prefs.repeat = order[(order.indexOf(S.prefs.repeat) + 1) % 3]; savePrefs();
}

function setLoading(on) { P.loading = on; emit(); }
function nowPlayingChanged() {
  const t = P.current;
  document.title = t ? `${t.name} · GameSong` : 'GameSong';
  if ('mediaSession' in navigator && t) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: t.name, artist: t.albumTitle, album: t.albumTitle, artwork: t.cover ? [{ src: art(t.cover, 512), sizes: '512x512' }, { src: fullCover(t.cover), sizes: '1000x1000' }] : [] });
  }
  emit();
}

// ------------------------------------------------------------------ exclusive mode
const noted = new Set();
function noteOnce(key, msg) { if (!noted.has(key)) { noted.add(key); toast(msg); } }
function explainExclusiveFailure(e) {
  const why = {
    notallowed: 'Windows has exclusive access turned off for this device (Sound settings › device › Properties › Advanced).',
    busy: 'another app is using the device exclusively.',
    unsupported: "the device can't play this file's format bit-perfectly.",
    network: "the FLAC couldn't be downloaded.",
    decode: "the FLAC couldn't be decoded.",
  }[e.code] || e.message;
  toast(`Exclusive mode unavailable: ${why} Playing normally instead`, 'err');
}
/** Turns Exclusive mode on or off; the current track switches over at the same position. */
export function setExclusive(on, { quiet = false } = {}) {
  S.prefs.exclusive = !!on;
  savePrefs();
  if (!P.current || !audio.src) { if (!on) audio.releaseExclusive(); return; }
  const at = audio.currentTime || 0;
  const wasPlaying = !audio.paused;
  if (!on) audio.releaseExclusive();
  loadAndPlay(wasPlaying, at);
  if (!quiet) toast(on ? 'Exclusive mode on: FLAC plays bit-perfect, straight to your device' : 'Exclusive mode off: the device is shared again');
}
// Mid-playback failure (device unplugged, driver reset...): carry on in normal mode.
audio.on('exclusiveerror', async (e) => {
  if (!P.current) return;
  toast(`Exclusive playback stopped: ${e.detail.message}. Playing normally instead`, 'err');
  const at = audio.currentTime || 0;
  audio.releaseExclusive();
  const t = P.current;
  try {
    const link = pickStream(await songLinks(t.songPath));
    P.format = link.format;
    audio.loadHtml(link.url, at);
    applyVolume(); emit();
    await audio.play();
  } catch { toast(`Couldn't play “${t.name}”`, 'err'); }
});

// ------------------------------------------------------------------ playback events
audio.on('play', () => onPlayState());
audio.on('pause', () => onPlayState());
audio.on('ended', () => next(true));
audio.on('waiting', () => setLoading(true));
audio.on('playing', () => { setLoading(false); pushHistory(P.current); });
audio.on('error', () => {
  if (!audio.src || !P.current) return;
  setLoading(false);
  toast(`Playback error on “${P.current.name}”`, 'err');
});
audio.on('timeupdate', () => { emit('time'); persistSession(); });
audio.on('progress', () => emit('time'));
audio.on('loadedmetadata', () => emit('time'));
function onPlayState() {
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = audio.paused ? 'paused' : 'playing';
  emit(); emit('time');
}
if ('mediaSession' in navigator) {
  navigator.mediaSession.setActionHandler('play', () => togglePlay());
  navigator.mediaSession.setActionHandler('pause', () => audio.pause());
  navigator.mediaSession.setActionHandler('previoustrack', prev);
  navigator.mediaSession.setActionHandler('nexttrack', () => next());
}

// ------------------------------------------------------------------ volume
// On Windows the slider *is* the system volume of the default playback device (read at start-up, kept
// in sync when Windows changes it); the in-app player stays at 100%. Exclusive streams get no software
// volume anyway, so the same slider works in both modes (on a DAC with hardware volume, Exclusive
// playback stays bit-perfect). Without the mirror it falls back to an in-app volume saved in prefs.
export const VOL = { system: false, level: 1, muted: false, dragging: false };
export const currentVolume = () => (VOL.system ? VOL.level : S.prefs.volume);
export const isMuted = () => (VOL.system ? VOL.muted : S.prefs.muted);
export const volumeUsable = () => audio.mode !== 'exclusive' || audio.info?.hardwareVolume !== false;
export function setVolume(v, persist = true) {
  v = Math.min(1, Math.max(0, v));
  if (VOL.system) {
    VOL.level = v;
    if (v > 0) VOL.muted = false;
    audio.send({ cmd: 'volume', value: v });
  } else {
    if (v > 0) S.prefs.muted = false;
    S.prefs.volume = v;
    if (persist) savePrefs();
  }
  applyVolume();
}
export function toggleMute() {
  if (VOL.system) {
    VOL.muted = !VOL.muted;
    audio.send({ cmd: 'mute', value: VOL.muted });
    if (!VOL.muted && VOL.level === 0) setVolume(0.5);
  } else {
    S.prefs.muted = !S.prefs.muted;
    if (!S.prefs.muted && S.prefs.volume === 0) S.prefs.volume = 0.5;
    savePrefs();
  }
  applyVolume();
}
export function applyVolume() {
  audio.setVolume(VOL.system ? 1 : isMuted() ? 0 : currentVolume());
  emit();
}
export function startVolumeMirror() {
  if (!S.info.exclusiveAvailable) { applyVolume(); return; }
  VOL.system = true;
  audio.onNative((ev) => {
    if (ev.event !== 'volume' || VOL.dragging) return; // while the slider is held, the user's value wins
    VOL.level = Math.min(1, Math.max(0, ev.level));
    VOL.muted = !!ev.muted;
    applyVolume();
  });
  audio.send({ cmd: 'getvolume' });
  applyVolume();
}

// ------------------------------------------------------------------ session
let lastPersist = 0;
export function persistSession(force = false) {
  const now = Date.now();
  if (!force && now - lastPersist < 3000) return;
  lastPersist = now;
  store.set('session', { queue: P.queue.slice(0, 500), idx: P.idx, context: P.context, at: audio.currentTime || P.resumeAt || 0 });
}
export function restoreSession() {
  const s = store.get('session', null);
  if (!s?.queue?.length) return;
  P.queue = s.queue; P.idx = Math.min(Math.max(0, s.idx), s.queue.length - 1); P.context = s.context; P.current = P.queue[P.idx]; P.resumeAt = s.at || 0;
  nowPlayingChanged();
}
export const playbackTime = () => (audio.src ? audio.currentTime : P.resumeAt || 0);
export const playbackDuration = () => (audio.src && isFinite(audio.duration) && audio.duration ? audio.duration : P.current?.durSec || 0);

// ------------------------------------------------------------------ Now Playing
export function openNP({ lyrics } = {}) {
  if (!P.current) { toast('Play something first'); return; }
  if (typeof lyrics === 'boolean') { S.prefs.npLyrics = lyrics; savePrefs(); }
  S.menu = null;
  S.npOpen = true;
  applyTheme();
  emit();
}
export function closeNP() {
  if (!S.npOpen) return;
  S.npOpen = false;
  applyTheme();
  emit();
}
export function setLyricsMode(on) { S.prefs.npLyrics = on; savePrefs(); }
