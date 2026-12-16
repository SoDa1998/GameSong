import '@fontsource/instrument-sans/400.css';
import '@fontsource/instrument-sans/500.css';
import '@fontsource/instrument-sans/600.css';
import '@fontsource/instrument-serif/400.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import './styles.css';
import { api } from './lib/api.js';

// GameSong 1.x (Electron) kept likes, history, searches and settings in its own browser storage.
// On the first run of 2.x, copy those gs:* entries over once.
async function importLegacy() {
  if (localStorage.getItem('gs:migrated')) return;
  try {
    const old = await api.legacyStorage();
    if (old) for (const [k, v] of Object.entries(old)) if (k.startsWith('gs:') && localStorage.getItem(k) == null) localStorage.setItem(k, v);
  } catch (e) { console.warn('Legacy import skipped', e); }
  localStorage.setItem('gs:migrated', String(Date.now()));
}

(async function boot() {
  await importLegacy();
  // The store reads localStorage when it loads, so it is imported only after the import above.
  const [{ createRoot }, React, { default: App }, store, theme, player] = await Promise.all([
    import('react-dom/client'), import('react'), import('./App.jsx'), import('./lib/store.js'), import('./lib/theme.js'), import('./lib/player.js'),
  ]);
  const { S, go, emit } = store;
  theme.applyTheme();
  const [info, settings] = await Promise.all([api.info().catch(() => S.info), api.getSettings().catch(() => S.settings)]);
  S.info = info;
  S.settings = settings;
  theme.themeReady();
  player.startVolumeMirror();
  player.restoreSession();
  go({ name: 'home' });
  createRoot(document.getElementById('root')).render(React.createElement(App));
  // Show the window once the first frame is painted (it starts hidden to avoid a blank flash).
  requestAnimationFrame(() => requestAnimationFrame(() => api.ready().catch(() => {})));
  emit();
})();
