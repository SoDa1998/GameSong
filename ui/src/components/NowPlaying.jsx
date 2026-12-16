import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import { Art, IconBtn, Btn } from './common.jsx';
import { trackMenu } from './common.jsx';
import { SeekBar, Transport, QualityBadge, VolumeControl, QueueItem, WindowControls } from './Shell.jsx';
import { appWindow } from '../lib/api.js';
import { S, go, useChannel, isLiked, toggleLike, savePrefs } from '../lib/store.js';
import { P, audio, closeNP, setLyricsMode, isPlaying, playbackTime } from '../lib/player.js';
import { trackDownloadMenu } from '../lib/downloads.js';
import { LYR, ensureLyrics, parseLrc, openLyricsSearch, cancelLyricsSearch, retryLyrics, runLyricsSearch, pickLyrics } from '../lib/lyrics.js';
import { art, fmtTime, metaLine } from '../lib/util.js';

// Now Playing: the cover is the record sleeve, the record sits half out of it and spins at 33⅓ rpm
// while playing; the tonearm swings onto the record on play and lifts on pause.
export default function NowPlaying() {
  useChannel();
  useChannel('np');
  const open = S.npOpen;
  const t = P.current;
  // Built once there is a track and kept mounted, so opening only runs a GPU transition (no mount, no
  // layout of the whole screen). Once fully open, the page underneath is hidden so it isn't composited.
  useEffect(() => {
    if (!open) { document.body.classList.remove('np-full'); return; }
    const id = setTimeout(() => document.body.classList.add('np-full'), 360);
    return () => clearTimeout(id);
  }, [open]);
  // Lyrics are fetched and built in the background once Now Playing has settled, and stay built, so
  // switching between the cover and the lyrics is only a crossfade (no fetch or mount mid-transition).
  const [lyrWarm, setLyrWarm] = useState(false);
  useEffect(() => {
    if (!open || !t) return;
    if (S.prefs.npLyrics) { ensureLyrics(t); return; }
    let idle = 0;
    const timer = setTimeout(() => { idle = requestIdleCallback(() => { ensureLyrics(t); setLyrWarm(true); }, { timeout: 2000 }); }, 700);
    return () => { clearTimeout(timer); if (idle) cancelIdleCallback(idle); };
  }, [open, t?.id, S.prefs.npLyrics]);
  // Draw it once, invisibly, while the app is idle, so the first open doesn't pay for building its layers.
  const ref = useRef(null);
  const warmed = useRef(false);
  useEffect(() => {
    if (!t || warmed.current || open) return;
    const id = requestIdleCallback(() => {
      const el = ref.current;
      if (!el || S.npOpen) return;
      warmed.current = true;
      el.classList.add('warm');
      setTimeout(() => el.classList.remove('warm'), 250);
    }, { timeout: 3000 });
    return () => cancelIdleCallback(id);
  }, [t?.id]);
  // Controls: hidden by hand (button or H) and/or after a stretch with no mouse or keyboard activity.
  // Idle also fades the top bar and the pointer, leaving only the record player; any movement brings
  // everything back.
  const idle = useIdle(open, ref);
  if (!t) return null;
  const hidden = !!S.prefs.npControlsHidden || idle;
  const playing = isPlaying();
  const lyricsOn = !!S.prefs.npLyrics;
  const liked = isLiked(t.id);
  return (
    <section ref={ref} className={'np' + (open ? ' open' : '') + (playing ? ' is-playing' : '') + (lyricsOn ? ' lyrics-on' : '') + (hidden ? ' controls-hidden' : '') + (idle ? ' idle' : '')} aria-label="Now playing" aria-hidden={!open} inert={open ? undefined : ''}>
      <div className="np-bg"><Art src={t.cover} px={256} /></div>
      <header className="np-top" data-tauri-drag-region>
        <IconBtn icon="chevronDown" title="Close (Esc)" size={22} onClick={closeNP} />
        <div className="np-context" data-tauri-drag-region>
          <span className="np-from">Playing from</span>
          <a className="np-ctx-title" onClick={() => go({ name: 'album', path: t.albumPath })}>{t.albumTitle}</a>
        </div>
        <div className="np-top-right">
          <IconBtn icon={S.prefs.npControlsHidden ? 'panelShow' : 'panelHide'} title={S.prefs.npControlsHidden ? 'Show controls (H)' : 'Hide controls (H)'} onClick={toggleNPControls} />
          <IconBtn icon={S.fullscreen ? 'minimize' : 'maximize'} title={S.fullscreen ? 'Exit full screen' : 'Full screen (F11)'} onClick={() => appWindow.setFullscreen(!S.fullscreen)} />
          <WindowControls />
        </div>
      </header>
      <div className="np-body">
        <div className="np-stage" onClick={(e) => { if (!lyricsOn && e.target.classList.contains('np-art')) setLyricsMode(true); }}>
          <Deck cover={t.cover} albumPath={t.albumPath} />
          <SleeveArt cover={t.cover} />
          <div className="np-lyrics" aria-hidden={!lyricsOn}>{open && (lyricsOn || lyrWarm) && <Lyrics t={t} active={lyricsOn} />}</div>
        </div>
        <div className="np-side">
          <div className="np-meta">
            <h1 className="np-title serif">{t.name}</h1>
            <a className="np-album" onClick={() => go({ name: 'album', path: t.albumPath })}>{metaLine(t.albumTitle, t.num ? `Track ${t.num}` : '')}</a>
          </div>
          <div className="np-actions">
            <IconBtn icon="heart" className={liked ? 'liked' : ''} title={liked ? 'Remove from Liked songs' : 'Save to Liked songs'} onClick={() => toggleLike(t)} />
            <IconBtn icon="download" title="Download" onClick={(e) => trackDownloadMenu(e.currentTarget, t)} />
            <IconBtn icon="more" title="More options" onClick={(e) => trackMenu(e.currentTarget, t)} />
            <QualityBadge />
            <span className="grow" />
            <IconBtn icon="lyrics" on={lyricsOn} title={lyricsOn ? 'Hide lyrics (L)' : 'Show lyrics (L)'} onClick={() => setLyricsMode(!lyricsOn)} />
          </div>
          <SeekBar big />
          <Transport big />
          <div className="np-vol"><VolumeControl /></div>
          <NPQueue />
        </div>
      </div>
    </section>
  );
}

export function toggleNPControls() { S.prefs.npControlsHidden = !S.prefs.npControlsHidden; savePrefs(); }

/** True after `npIdle` seconds without pointer or keyboard activity while Now Playing is open. Not while the
 *  pointer rests on the controls, a menu is open, or you're typing (the lyrics search). */
function useIdle(open, ref) {
  const [idle, setIdle] = useState(false);
  const secs = +S.prefs.npIdle || 0;
  useEffect(() => {
    setIdle(false);
    if (!open || !secs) return;
    let timer = 0;
    let overControls = false;
    const busy = () => overControls || !!S.menu || /INPUT|TEXTAREA/.test(document.activeElement?.tagName);
    const arm = () => { clearTimeout(timer); timer = setTimeout(() => (busy() ? arm() : setIdle(true)), secs * 1000); };
    const wake = () => { setIdle(false); arm(); };
    const over = (e) => { overControls = !!e.target.closest?.('.np-side, .np-top'); };
    const el = ref.current;
    el?.addEventListener('pointermove', wake);
    el?.addEventListener('pointerdown', wake);
    el?.addEventListener('wheel', wake, { passive: true });
    el?.addEventListener('pointerover', over);
    window.addEventListener('keydown', wake);
    arm();
    return () => {
      clearTimeout(timer);
      el?.removeEventListener('pointermove', wake);
      el?.removeEventListener('pointerdown', wake);
      el?.removeEventListener('wheel', wake);
      el?.removeEventListener('pointerover', over);
      window.removeEventListener('keydown', wake);
    };
  }, [open, secs]);
  return idle;
}

function Deck({ cover }) {
  return (
    <div className="np-deck" aria-hidden="true">
      <div className="vinyl">
        <div className="vinyl-disc"><Art src={cover} px={512} className="vinyl-label" /><span className="vinyl-hole" /></div>
        <div className="vinyl-sheen" />
      </div>
      <svg className="tonearm" viewBox="0 0 100 400">
        <defs>
          <linearGradient id="armMetal" x1="0" x2="1"><stop offset="0" stopColor="#8d8a84" /><stop offset=".45" stopColor="#f1eee8" /><stop offset="1" stopColor="#7a7771" /></linearGradient>
          <radialGradient id="armBase" cx=".4" cy=".35" r=".7"><stop offset="0" stopColor="#5a5853" /><stop offset="1" stopColor="#1c1b19" /></radialGradient>
        </defs>
        <circle cx="50" cy="40" r="34" fill="url(#armBase)" stroke="#000" strokeOpacity=".5" strokeWidth="2" />
        <circle cx="50" cy="40" r="13" fill="url(#armMetal)" />
        <rect x="38" y="2" width="24" height="22" rx="5" fill="#2a2926" />
        <path d="M50 40 L50 300 L32 352" fill="none" stroke="url(#armMetal)" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />
        <g transform="rotate(20 32 352)">
          <rect x="18" y="340" width="28" height="44" rx="5" fill="#262522" stroke="#000" strokeOpacity=".4" strokeWidth="2" />
          <rect x="22" y="348" width="20" height="5" rx="2" fill="var(--accent-np)" />
          <rect x="30" y="382" width="4" height="10" rx="1.5" fill="#cfccc6" />
        </g>
      </svg>
    </div>
  );
}
// Show the cached 512px cover at once, then swap in the full-size original once it has loaded.
function SleeveArt({ cover }) {
  const [src, setSrc] = useState(art(cover, 512));
  useEffect(() => {
    setSrc(art(cover, 512));
    if (!cover) return;
    const full = art(cover, 1600);
    const img = new Image();
    let live = true;
    img.src = full;
    img.decode().then(() => live && setSrc(full)).catch(() => {});
    return () => { live = false; };
  }, [cover]);
  return src ? <img className="np-art" src={src} alt="" draggable={false} decoding="async" /> : <div className="np-art art-empty"><Icon n="disc" size={48} /></div>;
}

// The whole queue in a short list: played tracks above, the current one at the top, upcoming below.
function NPQueue() {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const cur = ref.current?.querySelector('.q-item.current');
    if (cur) ref.current.scrollTop = cur.offsetTop;
  }, [P.idx, P.queue.length]);
  if (!P.queue.length) return null;
  return (
    <div className="np-queue-wrap">
      <div className="q-label"><span>Queue</span><span className="mono">{P.idx + 1} / {P.queue.length}</span></div>
      <div className="np-queue" ref={ref}>{P.queue.map((x, i) => <QueueItem key={x.id + ':' + i} x={x} i={i} current={i === P.idx} played={i < P.idx} removable={false} />)}</div>
    </div>
  );
}

// ------------------------------------------------------------------ lyrics
function Lyrics({ t, active }) {
  const e = LYR.cache.get(t.id) || { status: 'loading' };
  const foot = (extra) => <div className="lyr-foot"><span>Lyrics from LRCLIB</span>{extra}</div>;
  const wrong = <a onClick={() => openLyricsSearch(t)}>Wrong lyrics?</a>;
  if (e.searching) {
    return (
      <div className="lyr-msg">
        <Icon n="search" size={36} /><h3>Search lyrics</h3><p>Search the LRCLIB lyrics library and pick the right match.</p>
        <LyrSearch t={t} initial={e.query} />
        {e.busy ? <div className="spinner" /> : <LyrResults t={t} list={e.results} />}
        {e.results && !e.results.length && !e.busy && <p>No matches. Try a shorter title.</p>}
        <a className="link-btn" onClick={() => cancelLyricsSearch(t)}>Cancel</a>
      </div>
    );
  }
  if (e.status === 'loading') return <div className="lyr-msg"><div className="spinner" /><p>Looking for lyrics</p></div>;
  if (e.status === 'found' && e.result.instrumental) return <div className="lyr-msg"><Icon n="music" size={36} /><h3>Instrumental</h3><p>This track has no lyrics.</p><a className="link-btn" onClick={() => openLyricsSearch(t)}>Wrong? Search lyrics</a></div>;
  if (e.status === 'found' && e.result.synced) return <><SyncedLyrics lrc={e.result.synced} active={active} />{foot(wrong)}</>;
  if (e.status === 'found' && e.result.plain) return <><div className="lyr-scroll lyr-plain">{e.result.plain.split(/\r?\n/).map((l, i) => <p className="lyr-line" key={i}>{l || ' '}</p>)}</div>{foot(wrong)}</>;
  if (e.status === 'error') return <div className="lyr-msg"><Icon n="warning" size={36} /><h3>Couldn't reach the lyrics service</h3><p>{e.error}</p><Btn icon="retry" onClick={() => retryLyrics(t)}>Try again</Btn></div>;
  return (
    <div className="lyr-msg">
      <Icon n="lyrics" size={36} /><h3>No lyrics found</h3><p>Most game music is instrumental. If this one has vocals, search for it below.</p>
      <LyrSearch t={t} initial={e.query || t.name} />
      <LyrResults t={t} list={e.candidates?.slice(0, 5)} />
    </div>
  );
}
function LyrSearch({ t, initial }) {
  const [q, setQ] = useState(initial || '');
  return (
    <form className="lyr-search" onSubmit={(ev) => { ev.preventDefault(); if (q.trim()) runLyricsSearch(t, q.trim()); }}>
      <input value={q} onChange={(ev) => setQ(ev.target.value)} placeholder="Song title, game" spellCheck={false} />
      <Btn kind="primary" icon="search" type="submit">Search</Btn>
    </form>
  );
}
function LyrResults({ t, list }) {
  if (!list?.length) return null;
  return (
    <div className="lyr-results">
      {list.map((r) => (
        <button className="lyr-result" key={r.id} onClick={() => pickLyrics(t, r)}>
          <Icon n={r.instrumental ? 'music' : 'lyrics'} size={16} />
          <span className="lr-text"><span className="lr-name">{r.track}</span><span className="lr-sub mono">{metaLine(r.artist, r.album, r.duration ? fmtTime(r.duration) : '', r.synced ? 'Synced' : r.instrumental ? 'Instrumental' : 'Plain')}</span></span>
        </button>
      ))}
    </div>
  );
}
function SyncedLyrics({ lrc, active }) {
  // Follows the playback clock only while shown; hidden, it stays built but idle.
  useChannel(active ? 'time' : 'np');
  const lines = useMemoLines(lrc);
  const ref = useRef(null);
  const ct = playbackTime() + 0.25;
  let i = -1;
  for (let k = 0; k < lines.length; k++) { if (lines[k].t <= ct) i = k; else break; }
  const last = useRef(-2);
  useEffect(() => {
    if (!active) { last.current = -2; return; } // next time it shows, jump straight to the current line
    if (i === last.current) return;
    const first = last.current === -2;
    last.current = i;
    const box = ref.current;
    const el = box?.children[Math.max(0, i)];
    if (box && el) box.scrollTo({ top: el.offsetTop - box.clientHeight / 2 + el.offsetHeight / 2, behavior: first ? 'auto' : 'smooth' });
  }, [i, active]);
  return (
    <div className="lyr-scroll" ref={ref}>
      {lines.map((l, k) => (
        <p key={k} className={'lyr-line' + (k === i ? ' active' : k < i ? ' past' : '')} onClick={() => { if (audio.src) { audio.currentTime = l.t; if (audio.paused) audio.play(); } }}>{l.text || '♪'}</p>
      ))}
    </div>
  );
}
const lrcCache = new Map();
function useMemoLines(lrc) {
  if (!lrcCache.has(lrc)) { lrcCache.set(lrc, parseLrc(lrc)); if (lrcCache.size > 20) lrcCache.delete(lrcCache.keys().next().value); }
  return lrcCache.get(lrc);
}
