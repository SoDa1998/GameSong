import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import { Art, IconBtn, Lamp } from './common.jsx';
import { api, appWindow, SITE, SUPPORT_URL } from '../lib/api.js';
import { S, go, back, forward, route, useChannel, closeMenu, closeLightbox, savePrefs, openMenu, isLiked, toggleLike, emit } from '../lib/store.js';
import {
  P, audio, togglePlay, next, prev, toggleShuffle, cycleRepeat, setVolume, toggleMute, currentVolume, isMuted, VOL, volumeUsable,
  playbackTime, playbackDuration, seek, playAt, removeFromQueue, clearUpNext, openNP, closeNP, isPlaying, exclusiveWanted, setExclusive,
} from '../lib/player.js';
import { setAppearance, THEME_NAMES } from '../lib/theme.js';
import { activeCount, doneCount } from '../lib/downloads.js';
import { fmtTime, plural, isHex, LOSSLESS, metaLine } from '../lib/util.js';

// ------------------------------------------------------------------ title bar
export function WindowControls() {
  const [max, setMax] = useState(false);
  useEffect(() => {
    let un;
    const upd = () => appWindow.isMaximized().then(setMax).catch(() => {});
    upd();
    appWindow.onResized(upd).then((f) => (un = f));
    return () => un?.();
  }, []);
  if (S.fullscreen) return null;
  return (
    <div className="win-controls">
      <button title="Minimize" onClick={() => appWindow.minimize()}><Icon n="winMin" size={16} stroke={1} /></button>
      <button title={max ? 'Restore' : 'Maximize'} onClick={() => appWindow.toggleMaximize()}><Icon n={max ? 'winRestore' : 'winMax'} size={max ? 14 : 13} stroke={1} /></button>
      <button className="close" title="Close" onClick={() => appWindow.close()}><Icon n="close" size={17} stroke={1} /></button>
    </div>
  );
}

export function TitleBar() {
  useChannel();
  return (
    <header className="titlebar" data-tauri-drag-region>
      <div className="brand" data-tauri-drag-region>
        <Logo />
        <span className="brand-name">GameSong</span>
      </div>
      <div className="nav-arrows">
        <IconBtn icon="chevronLeft" title="Back (Alt+←)" disabled={S.nav.idx <= 0} onClick={back} />
        <IconBtn icon="chevronRight" title="Forward (Alt+→)" disabled={S.nav.idx >= S.nav.stack.length - 1} onClick={forward} />
      </div>
      <SearchBox />
      <div className="grow" data-tauri-drag-region />
      <WindowControls />
    </header>
  );
}
export function Logo({ size = 22 }) {
  // A record seen from above with the amber lamp: the app's mark.
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="11" fill="currentColor" opacity=".92" />
      <circle cx="12" cy="12" r="7.5" fill="none" stroke="var(--bg)" strokeOpacity=".35" strokeWidth=".8" />
      <circle cx="12" cy="12" r="4.2" fill="var(--accent)" />
      <circle cx="12" cy="12" r="1.1" fill="var(--bg)" />
    </svg>
  );
}

let searchTimer = 0;
export const searchInputRef = { current: null };
function SearchBox() {
  const r = route();
  const [val, setVal] = useState(r.name === 'search' ? r.q || '' : '');
  const ref = useRef(null);
  searchInputRef.current = ref.current;
  useEffect(() => {
    if (document.activeElement === ref.current) return;
    setVal(r.name === 'search' ? r.q || '' : '');
  }, [r.name, r.q]);
  const run = (q, immediate) => {
    clearTimeout(searchTimer);
    const doIt = () => {
      const cur = route();
      if (cur.name === 'search' && (cur.q || '') === q.trim()) return;
      go({ name: 'search', q: q.trim(), sort: cur.name === 'search' ? cur.sort : undefined, atype: cur.name === 'search' ? cur.atype : undefined }, { replace: cur.name === 'search' });
    };
    if (immediate) doIt(); else searchTimer = setTimeout(doIt, 450);
  };
  return (
    <label className="search-box">
      <Icon n="search" size={16} />
      <input ref={(el) => { ref.current = el; searchInputRef.current = el; }} value={val} placeholder="Search" spellCheck={false}
        onChange={(e) => { setVal(e.target.value); run(e.target.value, false); }}
        onKeyDown={(e) => { if (e.key === 'Enter') run(val, true); if (e.key === 'Escape') e.currentTarget.blur(); }}
        onFocus={() => { if (route().name !== 'search') go({ name: 'search', q: val }); }} />
      {val ? <button className="search-clear" title="Clear" onClick={(e) => { e.preventDefault(); setVal(''); run('', true); ref.current?.focus(); }}><Icon n="close" size={14} /></button> : <kbd className="keycap mono">Ctrl K</kbd>}
    </label>
  );
}

// ------------------------------------------------------------------ sidebar
export function Sidebar({ onRandom }) {
  useChannel();
  const r = route();
  const collapsed = !!S.prefs.sidebarCollapsed;
  const item = (name, icon, label, onClick, active = r.name === name) => (
    <button className={'nav-item' + (active ? ' active' : '')} onClick={onClick || (() => go(name === 'search' ? { name, q: '' } : name === 'charts' ? { name, which: 'top40' } : { name }))} title={collapsed ? label : undefined}>
      <Icon n={icon} size={18} /><span>{label}</span>
    </button>
  );
  const dlActive = activeCount();
  const playingAlbum = P.current?.albumPath;
  return (
    <aside className={'sidebar' + (collapsed ? ' collapsed' : '')}>
      <nav className="nav-group">
        {item('home', 'home', 'Home')}
        {item('search', 'search', 'Search')}
        {item('charts', 'charts', 'Charts')}
        {item('library', 'library', 'Library')}
      </nav>
      <div className="side-label">Your music</div>
      <div className="side-list">
        <SideRow active={r.name === 'liked'} onClick={() => go({ name: 'liked' })} icon="heart" title="Liked songs" sub={plural(S.liked.length, 'song')} collapsed={collapsed} />
        <SideRow active={r.name === 'history'} onClick={() => go({ name: 'history' })} icon="clock" title="Listen history" sub={plural(S.history.length, 'song')} collapsed={collapsed} />
        <SideRow active={r.name === 'downloads'} onClick={() => go({ name: 'downloads' })} icon="download" title="Downloads" sub={dlActive ? `${dlActive} in progress` : plural(doneCount(), 'file')} lamp={dlActive > 0} collapsed={collapsed} />
        {S.saved.map((a) => (
          <SideRow key={a.path} active={r.name === 'album' && r.path === a.path} onClick={() => go({ name: 'album', path: a.path })} thumb={a.thumb} title={a.title} sub={metaLine('Album', a.year)} lamp={playingAlbum === a.path && isPlaying()} collapsed={collapsed} />
        ))}
        {!S.saved.length && !collapsed && <div className="side-empty">Albums you save with the + button show up here.</div>}
      </div>
      <div className="side-foot">
        <button className="nav-item" onClick={() => api.openExternal(SUPPORT_URL)} title={collapsed ? 'Support KHInsider: the archive runs on donations' : 'The archive runs on donations'}>
          <Icon n="support" size={18} /><span>Support KHInsider</span>
        </button>
        <OptionsButton collapsed={collapsed} onRandom={onRandom} />
      </div>
    </aside>
  );
}
function SideRow({ active, onClick, icon, thumb, title, sub, lamp, collapsed }) {
  return (
    <button className={'side-row' + (active ? ' active' : '')} onClick={onClick} title={collapsed ? title : undefined}>
      {thumb ? <Art src={thumb} px={256} className="side-art" /> : <span className="side-art icon"><Icon n={icon} size={18} /></span>}
      <span className="side-text"><span className="side-name">{title}</span><span className="side-sub">{lamp && <Lamp on />}{sub}</span></span>
    </button>
  );
}
export function toggleSidebar() { S.prefs.sidebarCollapsed = !S.prefs.sidebarCollapsed; savePrefs(); }
function OptionsButton({ collapsed, onRandom }) {
  const onOff = (v) => (v ? 'On' : 'Off');
  const open = (e) => {
    if (S.menu?.kind === 'options') { closeMenu(); return; }
    const items = [{ header: 'Playback' }];
    if (S.info.exclusiveAvailable) items.push({ label: 'Exclusive mode', icon: 'exclusive', right: onOff(S.prefs.exclusive), onClick: () => setExclusive(!S.prefs.exclusive) });
    items.push(
      { label: 'Streaming quality', icon: 'music', right: S.prefs.stream === 'FLAC' ? 'Lossless' : 'MP3', onClick: () => { S.prefs.stream = S.prefs.stream === 'FLAC' ? 'MP3' : 'FLAC'; savePrefs(); } },
      { header: 'Appearance' },
      { label: 'Display mode', icon: 'theme', right: THEME_NAMES[S.prefs.theme || 'dark'], onClick: () => {
        const order = ['dark', 'light', 'system', ...(isHex(S.prefs.themeColor) ? ['custom'] : [])];
        setAppearance({ theme: order[(order.indexOf(S.prefs.theme || 'dark') + 1) % order.length] });
      } },
      ...(S.info.glassSupported ? [{ label: 'Frosted glass', icon: 'glass', right: onOff(S.prefs.glass), onClick: () => setAppearance({ glass: !S.prefs.glass }) }] : []),
      { label: 'Liquid glass', icon: 'droplet', right: onOff(S.prefs.liquid), onClick: () => setAppearance({ liquid: !S.prefs.liquid }) },
      { label: 'Customize appearance', icon: 'palette', onClick: () => go({ name: 'settings' }) },
      'hr',
      { label: 'Downloads', icon: 'download', onClick: () => go({ name: 'downloads' }) },
      { label: 'Open download folder', icon: 'folder', onClick: () => api.reveal() },
      { label: 'Random album', icon: 'dice', onClick: onRandom },
      { label: S.prefs.sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar', icon: S.prefs.sidebarCollapsed ? 'sidebarOpen' : 'sidebarClose', right: 'Ctrl B', onClick: toggleSidebar },
      'hr',
      { label: 'Settings', icon: 'settings', onClick: () => go({ name: 'settings' }) },
      { label: 'Visit KHInsider', icon: 'external', onClick: () => api.openExternal(SITE + '/') },
    );
    openMenu(e.currentTarget, items, 'options');
  };
  return (
    <div className="options-row">
      <button className={'nav-item' + (S.menu?.kind === 'options' ? ' active' : '')} onMouseDown={(e) => S.menu?.kind === 'options' && e.stopPropagation()} onClick={open} title={collapsed ? 'Options' : undefined}>
        <Icon n="settings" size={18} /><span>Options</span>
      </button>
      <IconBtn icon={collapsed ? 'sidebarOpen' : 'sidebarClose'} className="collapse-btn" title={collapsed ? 'Expand sidebar (Ctrl+B)' : 'Collapse sidebar (Ctrl+B)'} onClick={toggleSidebar} />
    </div>
  );
}

// ------------------------------------------------------------------ sliders
export function Slider({ value, buffer, onInput, onCommit, disabled, title, className = '', onDragChange }) {
  const ref = useRef(null);
  const frac = (e) => { const r = ref.current.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); };
  const down = (e) => {
    if (disabled || e.button !== 0) return;
    const el = ref.current;
    el.setPointerCapture(e.pointerId);
    el.classList.add('dragging');
    onDragChange?.(true);
    onInput(frac(e));
    const move = (ev) => onInput(frac(ev));
    const up = (ev) => { el.classList.remove('dragging'); el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); onDragChange?.(false); onCommit?.(frac(ev)); };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };
  const pct = Math.min(100, Math.max(0, value * 100)) + '%';
  return (
    <div className={'slider ' + className + (disabled ? ' disabled' : '')} ref={ref} onPointerDown={down} title={title} role="slider" aria-valuenow={Math.round(value * 100)}>
      <div className="slider-track">{buffer != null && <div className="slider-buffer" style={{ width: Math.min(100, buffer * 100) + '%' }} />}<div className="slider-fill" style={{ width: pct }} /></div>
      <div className="slider-thumb" style={{ left: pct }} />
    </div>
  );
}
export function SeekBar({ big = false }) {
  useChannel('time');
  const [drag, setDrag] = useState(null);
  const d = playbackDuration();
  const t = drag != null ? drag * d : playbackTime();
  const buf = audio.src && d ? audio.bufferedEnd / d : 0;
  return (
    <div className={'seek' + (big ? ' big' : '')}>
      <span className="time mono">{fmtTime(t)}</span>
      <Slider className="seek-slider" value={d ? t / d : 0} buffer={buf} onInput={(f) => setDrag(f)} onCommit={(f) => { setDrag(null); if (d) seek(f * d); }} disabled={!P.current} />
      <span className="time mono">{fmtTime(d)}</span>
    </div>
  );
}
export function VolumeControl() {
  useChannel();
  const v = isMuted() ? 0 : currentVolume();
  const usable = volumeUsable();
  return (
    <div className="volume">
      <IconBtn icon={v === 0 ? 'volumeOff' : v < 0.5 ? 'volumeLow' : 'volume'} title={isMuted() ? 'Unmute' : 'Mute'} onClick={toggleMute} />
      <Slider className="vol-slider" value={v} disabled={!usable}
        title={!usable ? 'This device has no hardware volume: use its own volume control (Exclusive mode keeps the signal untouched)' : VOL.system ? `System volume: ${Math.round(v * 100)}%` : `Volume: ${Math.round(v * 100)}%`}
        onDragChange={(on) => { VOL.dragging = on; }} onInput={(f) => setVolume(f, false)} onCommit={(f) => setVolume(f)} />
    </div>
  );
}

// ------------------------------------------------------------------ player bar
export function QualityBadge() {
  useChannel();
  if (!P.current || !audio.src) return <span className="quality" />;
  const ex = audio.mode === 'exclusive' ? audio.info : null;
  const lossless = LOSSLESS.has(P.format);
  return (
    <span className={'quality mono' + (ex ? ' exclusive' : '')} title={ex ? `Bit-perfect: ${ex.source} → ${ex.device} (${ex.format}, WASAPI exclusive mode)` : `Streaming ${P.format} through the Windows mixer`}>
      <Lamp on={lossless || !!ex} />{ex ? 'Exclusive' : P.format}
    </span>
  );
}
export function PlayButton({ big = false }) {
  useChannel();
  const playing = isPlaying();
  return (
    <button className={'play-btn' + (big ? ' big' : '') + (P.loading ? ' loading' : '')} title={playing ? 'Pause' : 'Play'} onClick={() => togglePlay()} disabled={!P.current}>
      <Icon n={playing ? 'pause' : 'play'} size={big ? 26 : 18} fill="currentColor" />
    </button>
  );
}
export function Transport({ big = false }) {
  useChannel();
  const rep = S.prefs.repeat;
  return (
    <div className={'transport' + (big ? ' big' : '')}>
      <IconBtn icon="shuffle" on={S.prefs.shuffle} title={S.prefs.shuffle ? 'Turn shuffle off' : 'Shuffle'} onClick={toggleShuffle} />
      <IconBtn icon="prev" title="Previous (Ctrl+←)" size={big ? 22 : 18} onClick={prev} disabled={!P.current} />
      <PlayButton big={big} />
      <IconBtn icon="next" title="Next (Ctrl+→)" size={big ? 22 : 18} onClick={() => next()} disabled={!P.current} />
      <IconBtn icon={rep === 'one' ? 'repeatOne' : 'repeat'} on={rep !== 'off'} title={{ off: 'Repeat', all: 'Repeat one', one: 'Turn repeat off' }[rep]} onClick={cycleRepeat} />
    </div>
  );
}
export function PlayerBar() {
  useChannel();
  useChannel('np');
  const t = P.current;
  const liked = t && isLiked(t.id);
  return (
    <footer className="player">
      <div className="mini">
        {t ? <>
          <button className="mini-art" title="Now playing (N)" onClick={() => openNP()}><Art src={t.cover} px={256} /><Icon n="chevronUp" size={16} /></button>
          <div className="mini-text">
            <a className="mini-title" onClick={() => go({ name: 'album', path: t.albumPath })}>{t.name}</a>
            <a className="mini-sub" onClick={() => go({ name: 'album', path: t.albumPath })}>{t.albumTitle}</a>
          </div>
          <IconBtn icon="heart" className={liked ? 'liked' : ''} title={liked ? 'Remove from Liked songs' : 'Save to Liked songs'} onClick={() => toggleLike(t)} />
        </> : <div className="mini-idle">Pick an album to start listening</div>}
      </div>
      <div className="center">
        <Transport />
        <SeekBar />
      </div>
      <div className="right">
        <QualityBadge />
        {S.info.exclusiveAvailable && <IconBtn icon="exclusive" on={exclusiveWanted()} title={exclusiveWanted() ? 'Exclusive mode on (bit-perfect FLAC): click to turn off' : 'Exclusive mode: play FLAC bit-perfect, straight to your device'} onClick={() => setExclusive(!S.prefs.exclusive)} />}
        <IconBtn icon="lyrics" on={S.npOpen && S.prefs.npLyrics} title="Lyrics (L)" onClick={() => (S.npOpen && S.prefs.npLyrics ? closeNP() : openNP({ lyrics: true }))} />
        <IconBtn icon="queue" on={S.prefs.queueOpen} title="Queue" onClick={() => { S.prefs.queueOpen = !S.prefs.queueOpen; savePrefs(); }} />
        <IconBtn icon="maximize" on={S.npOpen} title="Now playing (N)" onClick={() => (S.npOpen ? closeNP() : openNP())} />
        <VolumeControl />
      </div>
    </footer>
  );
}

// ------------------------------------------------------------------ queue
export function QueueItem({ x, i, current, played, removable = true }) {
  return (
    <div className={'q-item' + (current ? ' current' : '') + (played ? ' played' : '')} onClick={(e) => !e.target.closest('.q-remove') && playAt(i)}>
      <Art src={x.cover} px={256} />
      <div className="q-text"><div className="q-name">{current && <Lamp on={isPlaying()} />}{x.name}</div><div className="q-sub">{x.albumTitle}</div></div>
      {removable && !current && <IconBtn icon="close" className="q-remove" title="Remove from queue" onClick={() => removeFromQueue(i)} />}
    </div>
  );
}
export function QueuePanel() {
  useChannel();
  const open = !!S.prefs.queueOpen;
  const t = P.current;
  const upcoming = P.queue.slice(P.idx + 1, P.idx + 101);
  return (
    <aside className={'queue' + (open ? ' open' : '')} aria-hidden={!open}>
      <div className="q-head"><h2>Queue</h2><IconBtn icon="close" title="Close" onClick={() => { S.prefs.queueOpen = false; savePrefs(); }} /></div>
      {open && <div className="q-body">
        {t ? <><div className="q-label">Now playing</div><QueueItem x={t} i={P.idx} current /></> : <p className="q-empty">Nothing playing yet.</p>}
        {upcoming.length > 0 && <>
          <div className="q-label"><span>Next up</span><button className="link-btn" onClick={clearUpNext}>Clear</button></div>
          {upcoming.map((x, k) => <QueueItem key={x.id + ':' + (P.idx + 1 + k)} x={x} i={P.idx + 1 + k} />)}
        </>}
        {P.queue.length > P.idx + 101 && <p className="q-empty mono">+ {P.queue.length - P.idx - 101} more</p>}
      </div>}
    </aside>
  );
}

// ------------------------------------------------------------------ overlays: menu, toasts, lightbox
export function MenuLayer() {
  useChannel();
  const m = S.menu;
  const ref = useRef(null);
  const [pos, setPos] = useState(null);
  useLayoutEffect(() => {
    if (!m || !ref.current) { setPos(null); return; }
    const el = ref.current;
    const w = el.offsetWidth, h = el.offsetHeight;
    let x, y;
    if (m.at instanceof Element) {
      const r = m.at.getBoundingClientRect();
      if (m.kind === 'options') { x = r.left; y = r.top - 8 - h; }
      else { x = r.right - w; y = r.bottom + 6; if (x < 8) x = r.left; if (y + h > innerHeight - 8) y = r.top - 6 - h; }
    } else { x = m.at.x; y = m.at.y; if (y + h > innerHeight - 8) y -= h; }
    setPos({ left: Math.max(8, Math.min(x, innerWidth - w - 8)), top: Math.max(8, y) });
  }, [m?.key]);
  useEffect(() => {
    if (!m) return;
    const down = (e) => { if (ref.current && !ref.current.contains(e.target)) closeMenu(); };
    const close = () => closeMenu();
    window.addEventListener('mousedown', down, true);
    window.addEventListener('resize', close);
    window.addEventListener('wheel', close, { passive: true });
    return () => { window.removeEventListener('mousedown', down, true); window.removeEventListener('resize', close); window.removeEventListener('wheel', close); };
  }, [m?.key]);
  if (!m) return null;
  return (
    <div className={'menu' + (m.kind ? ' menu-' + m.kind : '')} ref={ref} style={pos || { left: -9999, top: -9999 }} role="menu" key={m.key}>
      {m.items.map((it, i) => {
        if (it === 'hr') return <hr key={i} />;
        if (it.header) return <div className="menu-label" key={i}>{it.header}</div>;
        return (
          <button key={i} role="menuitem" onClick={() => { closeMenu(); it.onClick?.(); }}>
            {it.icon && <Icon n={it.icon} size={16} />}<span className="menu-text">{it.label}</span>{it.right && <span className="menu-right mono">{it.right}</span>}
          </button>
        );
      })}
    </div>
  );
}
export function Toasts() {
  useChannel();
  return <div className="toasts" aria-live="polite">{S.toasts.map((t) => <div key={t.id} className={'toast ' + t.kind}>{t.msg}</div>)}</div>;
}
export function Lightbox() {
  useChannel();
  if (!S.lightbox) return null;
  return <div className="lightbox" onClick={closeLightbox}><img src={S.lightbox} alt="" /></div>;
}
export { emit };
