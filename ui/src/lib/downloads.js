// Downloads run in Rust (downloads.rs); the UI keeps the list and shows progress.
import { api } from './api.js';
import { S, emit, store, toast, openMenu } from './store.js';
import { songLinks } from './player.js';
import { uid, plural, LOSSLESS } from './util.js';

const FINISHED = ['done', 'error', 'cancelled'];
export const ACTIVE = ['queued', 'resolving', 'downloading'];
export const DL = new Map(store.get('downloads', []).map((d) => [d.id, FINISHED.includes(d.state) ? d : { ...d, state: 'error', error: 'Interrupted' }]));
export const dlList = () => [...DL.values()].sort((a, b) => b.at - a.at);
export const activeCount = () => [...DL.values()].filter((d) => ACTIVE.includes(d.state)).length;
export const doneCount = () => [...DL.values()].filter((d) => d.state === 'done').length;

function persist() {
  store.set('downloads', [...DL.values()].filter((d) => FINISHED.includes(d.state)).slice(-400)
    .map(({ id, title, album, format, state, file, total, error, at, songPath, url, folder, filename }) => ({ id, title, album, format, state, file, total, error, at, songPath, url, folder, filename })));
}

function enqueue(items, label) {
  for (const it of items) DL.set(it.id, { ...it, state: 'queued', at: Date.now(), received: 0, total: 0 });
  api.enqueueDownloads(items.map(({ id, songPath, url, format, folder, filename }) => ({ id, songPath, url, format, folder, filename })));
  toast(label || `Downloading ${plural(items.length, 'file')}`);
  emit();
}
export function downloadTracks(tracks, fmt, { cover } = {}) {
  const items = tracks.map((t) => ({ id: uid(), songPath: t.songPath, format: fmt, folder: t.albumTitle, title: t.name, album: t.albumTitle }));
  if (cover && tracks[0]) {
    const ext = (cover.split('.').pop() || 'jpg').split(/[?#]/)[0].slice(0, 4);
    items.push({ id: uid(), url: cover, folder: tracks[0].albumTitle, filename: 'cover.' + ext, title: 'Cover art', album: tracks[0].albumTitle, format: ext.toUpperCase() });
  }
  enqueue(items, tracks.length === 1 ? `Downloading “${tracks[0].name}” as ${fmt}` : `Downloading ${tracks.length} songs as ${fmt}`);
}
export function retryDownload(id) {
  const d = DL.get(id);
  if (!d) return;
  DL.delete(id);
  enqueue([{ ...d, id: uid() }], `Retrying “${d.title}”`);
}
export const cancelDownload = (id) => api.cancelDownload(id);
export function clearFinished() {
  for (const [id, d] of DL) if (!ACTIVE.includes(d.state)) DL.delete(id);
  persist(); emit();
}

export async function trackDownloadMenu(at, t) {
  let fmts = Object.entries(t.sizes || {});
  if (!fmts.length) {
    try { fmts = (await songLinks(t.songPath)).map((l) => [l.format, l.size]); } catch { fmts = [['MP3', '']]; }
  }
  openMenu(at, [{ header: 'Download as' }, ...fmts.map(([f, s]) => ({ label: f + (LOSSLESS.has(f) ? ' · lossless' : ''), right: s, icon: 'download', onClick: () => downloadTracks([t], f) }))]);
}
export function albumDownloadMenu(at, a) {
  const fmts = a.formats.length ? a.formats : ['MP3'];
  openMenu(at, [
    { header: `Download ${plural(a.tracks.length, 'song')} as` },
    ...fmts.map((f) => ({ label: f + (LOSSLESS.has(f) ? ' · lossless' : ''), right: a.totalSizes[f] || '', icon: 'download', onClick: () => downloadTracks(a.tracks, f, { cover: a.images[0]?.full }) })),
    'hr',
    { label: 'Open download folder', icon: 'folder', onClick: () => api.reveal() },
  ]);
}

api.onDownload((u) => {
  const d = DL.get(u.id);
  if (!d) return;
  const prev = d.state;
  Object.assign(d, u);
  if (FINISHED.includes(u.state) && prev !== u.state) {
    persist();
    if (u.state === 'error') toast(`Download failed: ${d.title}`, 'err');
    if (u.state === 'done' && activeCount() === 0) toast('All downloads finished');
  }
  emit();
});
