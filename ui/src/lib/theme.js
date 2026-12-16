// Display mode (dark / light / follow Windows / custom colour), accent colour and frosted glass.
// Every theme colour is a CSS custom property on <html>; this computes and sets them all from one
// base colour, with text contrast checked so it stays readable on any base and over glass.
import { api } from './api.js';
import { S, savePrefs, emit } from './store.js';
import { isHex, reduceMotion } from './util.js';

const hexRgb = (h) => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
const rgbHex = (c) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const luminance = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// The listening-room palette: warm graphite and paper, amber for the lamp.
export const BASE_DARK = '#131312';
export const BASE_LIGHT = '#f7f5f1';
export const AMBER = '#e0a347';
export const ACCENTS = ['#e0a347', '#d4744a', '#c9b458', '#7ba883', '#5f95c4', '#8f80c2', '#c96f86', '#5fb0a5'];
export const THEME_COLORS = ['#17202b', '#1f1a26', '#18211c', '#261a1b', '#24201a', '#ece6db', '#e1e7ec', '#e9e3ea'];
export const THEME_NAMES = { dark: 'Dark', light: 'Light', system: 'System', custom: 'Custom' };

// Smallest step from the background toward the ink colour that reaches `ratio` against `against`, on the
// ink's side of it (light text must stay lighter than what is behind it, dark text darker).
function readable(b, ink, from, ratio, against) {
  const up = luminance(ink) > luminance(against);
  for (let t = from; t < 1; t += 0.02) {
    const c = mix(b, ink, t);
    if (luminance(c) > luminance(against) === up && contrast(c, against) >= ratio) return rgbHex(c);
  }
  return rgbHex(ink);
}

// glassA: 1 = opaque; lower = more of the (blurred) desktop shows through. Text contrast is then checked
// against the worst case: the base pulled toward the opposite of the ink colour, as far as a bright (or,
// in light mode, dark) wallpaper really pulls it. When even full ink can't reach the target there, the
// secondary roles go to (near) full ink and a halo under the text (styles.css) does the rest.
export function paletteFrom(base, { glassA = 1 } = {}) {
  const b = hexRgb(base);
  const dark = luminance(b) < 0.4;
  const ink = dark ? [246, 243, 237] : [20, 19, 17];
  const anti = dark ? [170, 170, 170] : [0, 0, 0];
  const m = (t) => rgbHex(mix(b, ink, t));
  const glass = glassA < 1;
  const behind = glass ? mix(b, anti, Math.min(0.85, 1 - glassA)) : b;
  return {
    dark,
    bg: base,
    side: m(dark ? 0.02 : 0.025),
    surface: m(dark ? 0.04 : 0.035),
    'surface-2': m(dark ? 0.07 : 0.065),
    'surface-3': m(dark ? 0.11 : 0.1),
    line: m(dark ? 0.08 : 0.1),
    'line-strong': m(dark ? 0.16 : 0.2),
    text: glass ? rgbHex(dark ? [255, 253, 249] : [10, 10, 9]) : rgbHex(ink),
    sub: readable(b, ink, dark ? 0.55 : 0.58, glass ? 6 : 4.6, behind),
    // keep a step between secondary and muted text even when both had to go to full ink
    muted: (glass ? (c) => (c === rgbHex(ink) ? m(0.86) : c) : (c) => c)(readable(b, ink, dark ? 0.36 : 0.4, glass ? 5 : 3.4, behind)),
    'menu-bg': m(dark ? 0.06 : 0.0),
    'toast-bg': dark ? '#efece6' : '#1b1a18', 'toast-fg': dark ? '#151412' : '#f5f2ec',
    danger: dark ? '#ec7a6f' : '#b8382c',
    'bg-rgb': b.join(', '), 'fg-rgb': ink.join(', '),
    // Primary buttons: off-white on dark, near-black on light.
    primary: dark ? '#efece6' : '#1b1a18', 'on-primary': dark ? '#151412' : '#f7f5f1',
  };
}

const darkQuery = matchMedia('(prefers-color-scheme: dark)');
export function themeBase() {
  const { theme = 'dark', themeColor } = S.prefs;
  if (theme === 'custom' && isHex(themeColor)) return themeColor;
  const light = theme === 'light' || (theme === 'system' && !darkQuery.matches);
  return light ? BASE_LIGHT : BASE_DARK;
}
export const glassOn = () => !!S.prefs.glass && S.info.glassSupported;

let lastAppearance = '';
let ready = false;
export function applyTheme() {
  const p = S.prefs;
  const root = document.documentElement;
  const glass = !!p.glass && (S.info.glassSupported || !ready);
  const glassA = 1 - Math.min(90, Math.max(0, p.glassTransparency ?? 40)) / 100;
  const pal = paletteFrom(themeBase(), { glassA: glass ? glassA : 1 });
  const vars = { ...pal };
  delete vars.dark;
  // Accent: the amber lamp by default, otherwise the chosen colour. On light themes it is darkened
  // until it reads as text on the page.
  let acc = isHex(p.accent) ? p.accent : AMBER;
  if (!pal.dark) acc = readable(hexRgb(acc), [0, 0, 0], 0, 3.2, hexRgb(pal.bg));
  vars.accent = acc;
  vars['on-accent'] = luminance(hexRgb(acc)) > 0.4 ? '#151412' : '#ffffff';
  vars['accent-np'] = isHex(p.accent) ? p.accent : AMBER;
  if (glass) {
    const ink = pal['fg-rgb'];
    Object.assign(vars, { surface: `rgba(${ink}, .05)`, 'surface-2': `rgba(${ink}, .09)`, 'surface-3': `rgba(${ink}, .13)`, line: `rgba(${ink}, .1)`, side: 'transparent' });
  }
  vars['glass-a'] = String(glassA);
  for (const [k, v] of Object.entries(vars)) root.style.setProperty('--' + k, v);
  root.style.colorScheme = pal.dark ? 'dark' : 'light';
  root.style.background = glass ? 'transparent' : pal.bg;
  root.dataset.theme = pal.dark ? 'dark' : 'light';
  root.classList.toggle('glass', glass);
  root.classList.toggle('liquid', !!p.liquid);
  // Tell the window: backdrop material, background colour, and title-bar button colour (Now Playing
  // is always dark).
  const a = { glass, dark: pal.dark, themeDark: pal.dark, followSystem: (p.theme || 'dark') === 'system', bg: pal.bg };
  const key = JSON.stringify(a);
  if (ready && key !== lastAppearance) { lastAppearance = key; api.setAppearance(a).catch(() => {}); }
}
export function themeReady() { ready = true; applyTheme(); }
darkQuery.addEventListener('change', () => { if ((S.prefs.theme || 'dark') === 'system') applyTheme(); });

export function setAppearance(patch, { fade = true } = {}) {
  Object.assign(S.prefs, patch);
  savePrefs();
  if (fade && !reduceMotion()) {
    const root = document.documentElement;
    root.classList.add('theme-fade');
    clearTimeout(setAppearance.t);
    setAppearance.t = setTimeout(() => root.classList.remove('theme-fade'), 350);
  }
  applyTheme();
  emit();
}
