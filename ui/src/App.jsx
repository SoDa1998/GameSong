import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { TitleBar, Sidebar, PlayerBar, QueuePanel, MenuLayer, Toasts, Lightbox, toggleSidebar, searchInputRef } from './components/Shell.jsx';
import NowPlaying, { toggleNPControls } from './components/NowPlaying.jsx';
import LiquidDefs from './components/LiquidDefs.jsx';
import Home from './views/Home.jsx';
import Search from './views/Search.jsx';
import Album from './views/Album.jsx';
import { List, Charts, Collection, Library } from './views/Lists.jsx';
import { Liked, History, Downloads } from './views/Songs.jsx';
import Settings from './views/Settings.jsx';
import { api, appWindow } from './lib/api.js';
import { S, route, go, back, forward, useChannel, closeMenu, closeLightbox, setScrollEl, toast, rememberAlbum, emit } from './lib/store.js';
import { P, togglePlay, next, prev, setVolume, currentVolume, openNP, closeNP, setLyricsMode } from './lib/player.js';
import { art } from './lib/util.js';
import { applyTheme } from './lib/theme.js';

const VIEWS = { home: Home, search: Search, album: Album, list: List, charts: Charts, collection: Collection, library: Library, liked: Liked, history: History, downloads: Downloads, settings: Settings };

export async function randomAlbum() {
  toast('Finding something good');
  try {
    const a = await api.random();
    rememberAlbum(a);
    go({ name: 'album', path: a.path });
  } catch { toast("Couldn't fetch a random album", 'err'); }
}

export default function App() {
  useChannel();
  const r = route();
  const View = VIEWS[r.name] || Home;
  const scroller = useRef(null);
  const key = S.nav.idx + ':' + r.name + ':' + (r.path || r.q || r.which || r.key || r.title || '') + ':' + (r.page || '') + ':' + (r.tab || '') + ':' + (r.nonce || '');

  useLayoutEffect(() => { setScrollEl(scroller.current); }, []);
  // New page: start at the top. Back / Forward: return to where you were once the content is there.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (!S.nav.restore || !r.scroll) { el.scrollTop = 0; return; }
    const want = r.scroll;
    let tries = 0;
    const tick = () => { el.scrollTop = want; if (el.scrollTop < want - 2 && tries++ < 30) requestAnimationFrame(tick); };
    tick();
  }, [key]);

  useEffect(() => {
    const onRandom = () => randomAlbum();
    window.addEventListener('gs:random', onRandom);
    const onMouse = (e) => { if (e.button === 3) back(); if (e.button === 4) forward(); };
    window.addEventListener('mouseup', onMouse);
    let un;
    const fs = () => appWindow.isFullscreen().then((v) => { if (v !== S.fullscreen) { S.fullscreen = v; document.body.classList.toggle('fs', v); emit(); } });
    appWindow.onResized(fs).then((f) => (un = f));
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('gs:random', onRandom); window.removeEventListener('mouseup', onMouse); window.removeEventListener('keydown', onKey); un?.(); };
  }, []);

  return (
    <div className={'app' + (S.prefs.sidebarCollapsed ? ' side-collapsed' : '') + (S.prefs.queueOpen ? ' queue-open' : '')}>
      {S.prefs.liquid && <><LiquidDefs /><Ambient /></>}
      <TitleBar />
      <Sidebar onRandom={randomAlbum} />
      <main className="main" ref={scroller} onScroll={closeMenuOnScroll}>
        <div className="view" key={key}><View r={r} /></div>
      </main>
      <QueuePanel />
      <PlayerBar />
      <NowPlaying />
      <MenuLayer />
      <Lightbox />
      <Toasts />
    </div>
  );
}
// Liquid glass backdrop: the playing (or last played) album's cover, washed out behind everything.
function Ambient() {
  const cover = P.current?.cover || S.history[0]?.cover || S.recent[0]?.thumb || '';
  const url = cover ? art(cover, 256) : '';
  const [loaded, setLoaded] = useState('');
  return <div className="ambient" aria-hidden="true">{url && <img key={url} src={url} alt="" className={loaded === url ? 'is-loaded' : ''} onLoad={() => setLoaded(url)} />}</div>;
}
const closeMenuOnScroll = () => { if (S.menu) closeMenu(); };

function onKey(e) {
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName);
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if ((mod && k === 'k') || (e.key === '/' && !typing)) { e.preventDefault(); closeNP(); const i = searchInputRef.current; i?.focus(); i?.select(); return; }
  if (e.key === 'F11') { e.preventDefault(); appWindow.setFullscreen(!S.fullscreen); return; }
  if (mod && k === 'b') { e.preventDefault(); toggleSidebar(); return; }
  if (e.key === 'Escape') {
    if (S.menu) { closeMenu(); return; }
    if (S.lightbox) { closeLightbox(); return; }
    if (S.fullscreen) { appWindow.setFullscreen(false); return; }
    if (S.npOpen) { closeNP(); return; }
  }
  if (e.altKey && e.key === 'ArrowLeft') { back(); return; }
  if (e.altKey && e.key === 'ArrowRight') { forward(); return; }
  if (typing) return;
  if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
  else if (mod && e.key === 'ArrowRight') next();
  else if (mod && e.key === 'ArrowLeft') prev();
  else if (mod && e.key === 'ArrowUp') { e.preventDefault(); setVolume(currentVolume() + 0.1); }
  else if (mod && e.key === 'ArrowDown') { e.preventDefault(); setVolume(currentVolume() - 0.1); }
  else if (!mod && !e.altKey && k === 'n') { S.npOpen ? closeNP() : openNP(); }
  else if (!mod && !e.altKey && k === 'h' && S.npOpen) toggleNPControls();
  else if (!mod && !e.altKey && k === 'l') { if (S.npOpen) setLyricsMode(!S.prefs.npLyrics); else openNP({ lyrics: true }); }
}
export { applyTheme };
