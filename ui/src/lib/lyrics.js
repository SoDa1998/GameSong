// Lyrics from LRCLIB: matched automatically by title, game and length; the user can search and pick
// the right one by hand (remembered per song).
import { api } from './api.js';
import { S, emit, store, toast } from './store.js';

export const LYR = {
  cache: new Map(),                         // trackId -> { status: 'loading'|'found'|'none'|'error', result, candidates, query, searching, busy, results }
  choices: store.get('lyricsChoice', {}),   // trackId -> chosen LRCLIB result
};
const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/\(.*?\)|\[.*?\]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
export function gameName(albumTitle) {
  return String(albumTitle || '')
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/\b(original|official|video game|game|complete|deluxe|extended|edition|soundtrack|ost|gamerip|music|sound ?track|collection|vol(ume)?\.? ?\d*)\b/gi, ' ')
    .replace(/[-–:~]+\s*$/, '').replace(/\s+/g, ' ').trim();
}
export function parseLrc(s) {
  const out = [];
  for (const line of String(s).split(/\r?\n/)) {
    const tags = [...line.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    if (!tags.length) continue;
    const text = line.replace(/\[[^\]]*\]/g, '').trim();
    for (const m of tags) out.push({ t: +m[1] * 60 + +m[2], text });
  }
  return out.sort((a, b) => a.t - b.t);
}
function score(r, t) {
  let sc = 0;
  if (norm(r.track) === norm(t.name)) sc += 4; else if (norm(r.track).includes(norm(t.name))) sc += 1;
  if (t.durSec && r.duration) { const d = Math.abs(r.duration - t.durSec); if (d <= 3) sc += 4; else if (d <= 8) sc += 1; else sc -= 3; }
  const g = norm(gameName(t.albumTitle));
  if (g && (norm(r.album).includes(g) || g.includes(norm(r.album)))) sc += 3;
  if (r.synced) sc += 1;
  return sc;
}
export async function ensureLyrics(t, { force = false } = {}) {
  if (LYR.cache.get(t.id) && !force) return;
  const chosen = LYR.choices[t.id];
  if (chosen) { LYR.cache.set(t.id, { status: 'found', result: chosen, query: t.name }); emit(); return; }
  const entry = { status: 'loading', query: `${t.name} ${gameName(t.albumTitle)}`.trim() };
  LYR.cache.set(t.id, entry);
  emit();
  // Generic names ("Track 01", "BGM 3") can't be matched reliably.
  if (/^(track|bgm|song|music|sound|theme|untitled)?\s*\d+$/i.test(t.name.trim())) { entry.status = 'none'; emit(); return; }
  try {
    const game = gameName(t.albumTitle);
    const queries = [{ track_name: t.name, album_name: game }, { q: `${t.name} ${game}` }, { track_name: t.name }];
    let best = null, candidates = [], failures = 0, lastErr = null;
    for (const q of queries) {
      let res;
      try { res = await api.searchLyrics(q); } catch (err) { failures++; lastErr = err; continue; }
      candidates = candidates.concat(res.filter((r) => !candidates.some((c) => c.id === r.id)));
      const scored = res.map((r) => ({ r, s: score(r, t) })).sort((a, b) => b.s - a.s);
      if (scored[0] && scored[0].s >= 7) { best = scored[0].r; break; }
    }
    if (failures === queries.length) throw lastErr || new Error('unreachable');
    entry.candidates = candidates.slice(0, 12);
    if (best) { entry.status = 'found'; entry.result = best; } else entry.status = 'none';
  } catch (e) {
    entry.status = 'error';
    entry.error = /HTTP 5\d\d/.test(String(e)) ? 'LRCLIB is busy right now. Try again in a moment.' : 'Check your internet connection and try again.';
  }
  emit();
}
export function openLyricsSearch(t) { const c = LYR.cache.get(t.id); if (c) { c.searching = true; c.results = c.candidates || []; emit(); } }
export function cancelLyricsSearch(t) { const c = LYR.cache.get(t.id); if (c) { c.searching = false; emit(); } }
export function retryLyrics(t) { LYR.cache.delete(t.id); ensureLyrics(t); }
export async function runLyricsSearch(t, q) {
  const e = LYR.cache.get(t.id) || {};
  Object.assign(e, { searching: true, busy: true, query: q, results: null });
  LYR.cache.set(t.id, e);
  emit();
  try { e.results = await api.searchLyrics({ q }); } catch { e.results = []; toast("Couldn't reach the lyrics service", 'err'); }
  e.busy = false;
  emit();
}
export function pickLyrics(t, r) {
  if (!t || !r) return;
  LYR.choices[t.id] = r;
  store.set('lyricsChoice', LYR.choices);
  LYR.cache.set(t.id, { status: 'found', result: r, query: t.name });
  emit();
  toast('Lyrics saved for this song');
}
export function clearLyricChoices() { LYR.choices = {}; store.set('lyricsChoice', {}); LYR.cache.clear(); emit(); }
export const lyricChoiceCount = () => Object.keys(LYR.choices).length;
