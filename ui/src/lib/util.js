import { COVER_BASE } from './api.js';

export const LOSSLESS = new Set(['FLAC', 'WAV', 'ALAC', 'APE', 'WV']);
export const plural = (n, w, ws = w + 's') => `${n} ${n === 1 ? w : ws}`;
export const uid = () => Math.random().toString(36).slice(2) + Date.now().toString(36);
export const isHex = (s) => /^#[0-9a-f]{6}$/i.test(s || '');
export const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export const fmtTime = (s) => {
  if (!isFinite(s) || s < 0) s = 0;
  s = Math.floor(s);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
export const fmtBytes = (b) => (!b ? '' : b > 1e9 ? (b / 1e9).toFixed(2) + ' GB' : b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : (b / 1e3).toFixed(0) + ' KB');

export function timeAgo(ts) {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'Just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return plural(Math.floor(s / 3600), 'hour') + ' ago';
  if (s < 7 * 86400) return plural(Math.floor(s / 86400), 'day') + ' ago';
  return new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}
export function dayLabel(ts) {
  const d = new Date(ts); d.setHours(0, 0, 0, 0);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const days = Math.round((today - d) / 86400000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) });
}

// Album art. The CDN only has 60px / 117px thumbnails or the ~1000px original, so the app's cover
// cache serves the original resized to the size asked for. px: 256 small rows, 512 cards, 800 page
// headers; 1000+ means the untouched original.
export const fullCover = (src) => (src || '').replace(/\/thumbs(_small)?\//, '/');
export function art(src, px = 512) {
  if (!src || src.startsWith('data:')) return src || '';
  const full = fullCover(src);
  if (!/^https:\/\/([\w-]+\.)*vgmtreasurechest\.com\//.test(full)) return src;
  if (px >= 1000) return full;
  return COVER_BASE + px + '/' + encodeURIComponent(full);
}
// Broken artwork falls back: resized cover -> CDN thumbnail -> small thumbnail -> nothing (the frame shows).
export function onArtError(e) {
  const img = e.currentTarget;
  const src = img.src;
  if (!img.dataset.fb0 && (src.includes('gscover') || (/vgmtreasurechest\.com\//.test(src) && !/\/thumbs(_small)?\//.test(src)))) {
    img.dataset.fb0 = '1';
    const m = src.match(/\/\d+\/(https?%3A.+)$/i);
    const full = m ? decodeURIComponent(m[1]) : src;
    img.src = full.replace(/\/([^/]+)$/, '/thumbs/$1');
  } else if (src.includes('/thumbs/') && !img.dataset.fb) {
    img.dataset.fb = '1';
    img.src = src.replace('/thumbs/', '/thumbs_small/');
  } else {
    img.removeAttribute('src');
    img.classList.add('is-missing');
  }
}

export const slimTrack = (t) => ({ id: t.id, songPath: t.songPath, name: t.name, duration: t.duration, durSec: t.durSec, num: t.num, cd: t.cd, sizes: t.sizes, albumPath: t.albumPath, albumTitle: t.albumTitle, cover: t.cover });
export const slimAlbum = (a) => ({ path: a.path, title: a.title, thumb: a.thumb || a.cover || '', year: a.year || a.meta?.Year || '', type: a.type || a.meta?.['Album type'] || '' });
export const shuffleArr = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
// Album meta in the catalogue style used across the app: "Gamerip · 2024 · Switch"
export const metaLine = (...bits) => bits.filter(Boolean).join(' · ');
