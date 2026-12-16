import { useEffect, useRef, useState, Fragment } from 'react';
import Icon from './Icon.jsx';
import { api, SITE } from '../lib/api.js';
import { S, go, openMenu, toast, isLiked, toggleLike, toggleSave, isSaved, getAlbum, route, pushSearchAlbum, useChannel } from '../lib/store.js';
import { P, audio, playList, playAlbum, addToQueue, openNP, isPlaying } from '../lib/player.js';
import { downloadTracks, trackDownloadMenu, albumDownloadMenu } from '../lib/downloads.js';
import { art, onArtError, metaLine, LOSSLESS, plural } from '../lib/util.js';

// ------------------------------------------------------------------ data loading
const cache = new Map();
/** Loads data for a view; results are kept for a few minutes so Back is instant. */
export function useAsync(key, loader) {
  const hit = cache.get(key);
  const fresh = hit && Date.now() - hit.at < 5 * 60e3;
  const [st, setSt] = useState(() => (fresh ? { data: hit.data, key } : { loading: true, key }));
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    const h = cache.get(key);
    if (h && Date.now() - h.at < 5 * 60e3 && n === 0) { setSt({ data: h.data, key }); return; }
    setSt({ loading: true, key });
    loader().then(
      (data) => { if (!live) return; cache.set(key, { data, at: Date.now() }); if (cache.size > 60) cache.delete(cache.keys().next().value); setSt({ data, key }); },
      (error) => { if (live) setSt({ error, key }); },
    );
    return () => { live = false; };
  }, [key, n]);
  const cur = st.key === key ? st : { loading: true };
  return { ...cur, reload: () => { cache.delete(key); setN((x) => x + 1); } };
}

// ------------------------------------------------------------------ small pieces
export function Art({ src, px = 512, className = '', alt = '', ...rest }) {
  // Track which URL finished loading (not a boolean), so a cached image that loads before effects run still shows.
  const [loadedUrl, setLoadedUrl] = useState(null);
  const url = art(src, px);
  if (!url) return <div className={'art art-empty ' + className}><Icon n="disc" size={22} /></div>;
  const ref = (el) => { if (el && el.complete && el.naturalWidth && loadedUrl !== url) setLoadedUrl(url); };
  return <img ref={ref} className={'art ' + className + (loadedUrl === url ? ' is-loaded' : '')} src={url} alt={alt} loading="lazy" draggable={false} onLoad={() => setLoadedUrl(url)} onError={onArtError} {...rest} />;
}
/** The signature indicator lamp: lit for playing, lossless and exclusive. */
export const Lamp = ({ on, title }) => <span className={'lamp' + (on ? ' on' : '')} title={title} />;
export function Btn({ icon, children, kind = '', className = '', ...rest }) {
  return <button className={`btn ${kind} ${className}`} {...rest}>{icon && <Icon n={icon} size={16} />}{children}</button>;
}
export function IconBtn({ icon, title, on, className = '', size = 18, ...rest }) {
  return <button className={`icon-btn ${on ? 'on' : ''} ${className}`} title={title} aria-label={title} {...rest}><Icon n={icon} size={size} /></button>;
}
export function Seg({ value, options, onChange, disabled }) {
  return (
    <div className={'seg' + (disabled ? ' disabled' : '')} role="radiogroup">
      {options.map(([v, l]) => <button key={v} role="radio" aria-checked={value === v} className={value === v ? 'on' : ''} disabled={disabled} onClick={() => value !== v && onChange(v)}>{l}</button>)}
    </div>
  );
}
export function SectionHead({ title, onMore, moreLabel = 'See all', children }) {
  return (
    <div className="section-head">
      <h2>{title}</h2>
      {children}
      {onMore && <button className="link-btn" onClick={onMore}>{moreLabel}<Icon n="chevronRight" size={16} /></button>}
    </div>
  );
}
export function Empty({ icon = 'disc', title, children, action }) {
  return <div className="empty"><Icon n={icon} size={28} /><h3>{title}</h3>{children && <p>{children}</p>}{action}</div>;
}
export function ErrorView({ error, onRetry }) {
  return <Empty icon="warning" title="Couldn't load this page" action={<Btn kind="primary" onClick={onRetry}>Try again</Btn>}>{String(error?.message || error || '')}</Empty>;
}
export const SkCards = ({ n = 12, row = false }) => (
  <div className={row ? 'card-row' : 'grid'}>{Array.from({ length: n }, (_, i) => <div className="card sk-card" key={i}><div className="sk sk-art" /><div className="sk sk-line" /><div className="sk sk-line short" /></div>)}</div>
);
export function Pager({ page, pages, onPage }) {
  return (
    <div className="pager">
      <IconBtn icon="chevronLeft" title="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)} />
      <span className="mono">{page} / {pages}</span>
      <IconBtn icon="chevronRight" title="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)} />
    </div>
  );
}

// ------------------------------------------------------------------ albums
function rememberFromSearch(a) {
  const r = route();
  if (r.name === 'search') pushSearchAlbum(a);
}
export const openAlbum = (a) => { rememberFromSearch(a); go({ name: 'album', path: a.path }); };
const playingAlbum = (path) => P.current?.albumPath === path;

/** Album card: sleeve with a record that slides out while that album is playing. */
export function Card({ a, sub }) {
  useChannel();
  const cur = playingAlbum(a.path);
  const playing = cur && isPlaying();
  const s = sub ?? (metaLine(a.type, a.year) || a.platforms || 'Album');
  return (
    <div className={'card' + (cur ? ' is-current' : '')} onClick={() => openAlbum(a)} onContextMenu={(e) => { e.preventDefault(); albumMenu({ x: e.clientX, y: e.clientY }, a.path); }} title={a.title}>
      <div className="sleeve">
        <span className={'peek-disc' + (playing ? ' spin' : '')} aria-hidden="true" />
        <Art src={a.thumb} px={512} />
        <button className={'card-play' + (playing ? ' on' : '')} title={playing ? 'Pause' : 'Play'} onClick={(e) => { e.stopPropagation(); rememberFromSearch(a); playAlbum(a.path); }}>
          <Icon n={playing ? 'pause' : 'play'} size={18} fill="currentColor" />
        </button>
      </div>
      <div className="card-title">{a.title}</div>
      <div className="card-sub">{s}</div>
    </div>
  );
}
export const CardRow = ({ albums }) => <div className="card-row">{albums.map((a) => <Card key={a.path} a={a} />)}</div>;
export const Grid = ({ albums }) => <div className="grid">{albums.map((a) => <Card key={a.path} a={a} />)}</div>;

export function RankRow({ a, n }) {
  useChannel();
  const playing = playingAlbum(a.path) && isPlaying();
  return (
    <div className={'rank' + (n == null ? ' compact' : '')} onClick={() => openAlbum(a)} onContextMenu={(e) => { e.preventDefault(); albumMenu({ x: e.clientX, y: e.clientY }, a.path); }}>
      {n != null && <span className="rank-n mono">{String(n).padStart(2, '0')}</span>}
      <Art src={a.thumb} px={256} />
      <div className="rank-text"><div className="rank-title">{a.title}</div><div className="rank-sub">{metaLine(a.type, a.platforms) || 'Album'}</div></div>
      {n != null && <span className="rank-year mono">{a.year}</span>}
      <button className={'row-play' + (playing ? ' on' : '')} title={playing ? 'Pause' : 'Play'} onClick={(e) => { e.stopPropagation(); rememberFromSearch(a); playAlbum(a.path); }}>
        <Icon n={playing ? 'pause' : 'play'} size={16} fill="currentColor" />
      </button>
    </div>
  );
}

// ------------------------------------------------------------------ menus
export function trackMenu(at, t, { inAlbum = false, list = null, context = null } = {}) {
  const liked = isLiked(t.id);
  const fmts = Object.entries(t.sizes || {});
  openMenu(at, [
    { label: 'Play', icon: 'play', onClick: () => { const i = list ? list.findIndex((x) => x.id === t.id) : -1; i >= 0 ? playList(list, i, context) : playList([t]); } },
    { label: 'Play next', icon: 'playNext', onClick: () => addToQueue([t], true) },
    { label: 'Add to queue', icon: 'addQueue', onClick: () => addToQueue([t]) },
    { label: liked ? 'Remove from Liked songs' : 'Save to Liked songs', icon: 'heart', onClick: () => toggleLike(t) },
    { label: 'Show lyrics', icon: 'lyrics', onClick: () => { if (P.current?.id !== t.id) { const i = list ? list.findIndex((x) => x.id === t.id) : -1; i >= 0 ? playList(list, i, context) : playList([t]); } setTimeout(() => openNP({ lyrics: true }), 0); } },
    'hr',
    ...(fmts.length ? fmts.map(([f, s]) => ({ label: `Download ${f}`, right: s, icon: 'download', onClick: () => downloadTracks([t], f) })) : [{ label: 'Download', icon: 'download', onClick: () => trackDownloadMenu(at, t) }]),
    'hr',
    ...(inAlbum ? [] : [{ label: 'Go to album', icon: 'disc', onClick: () => go({ name: 'album', path: t.albumPath }) }]),
    { label: 'Copy song link', icon: 'copy', onClick: () => { navigator.clipboard.writeText(SITE + t.songPath); toast('Link copied'); } },
    { label: 'Open on KHInsider', icon: 'external', onClick: () => api.openExternal(SITE + t.songPath) },
  ]);
}
export function albumMenu(at, path) {
  const saved = isSaved(path);
  openMenu(at, [
    { label: 'Play', icon: 'play', onClick: () => playAlbum(path) },
    { label: 'Shuffle play', icon: 'shuffle', onClick: () => playAlbum(path, { shuffle: true }) },
    { label: 'Add to queue', icon: 'addQueue', onClick: async () => addToQueue((await getAlbum(path)).tracks) },
    { label: saved ? 'Remove from Library' : 'Save to Library', icon: saved ? 'checkCircle' : 'plusCircle', onClick: async () => toggleSave(await getAlbum(path)) },
    { label: 'Download', icon: 'download', onClick: async () => albumDownloadMenu(at instanceof Element && document.contains(at) ? at : { x: at.x, y: at.y }, await getAlbum(path)) },
    'hr',
    { label: 'Copy album link', icon: 'copy', onClick: () => { navigator.clipboard.writeText(SITE + path); toast('Link copied'); } },
    { label: 'Open on KHInsider', icon: 'external', onClick: () => api.openExternal(SITE + path) },
  ]);
}

// ------------------------------------------------------------------ track table
/**
 * tracks: the list shown; context: playback context id ('album:/path', 'liked', 'history').
 * showAlbum adds art + album link per row; discs adds disc headers; group(t) adds group headers.
 */
export function TrackTable({ tracks, context, formats = [], showAlbum = false, discs = false, group = null, inAlbum = false }) {
  useChannel();
  const [sel, setSel] = useState(-1);
  const ref = useRef(null);
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Enter' || sel < 0 || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
      playList(tracks, sel, context);
    };
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setSel(-1); };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('mousedown', onDown); };
  }, [sel, tracks, context]);
  const fmtW = Math.max(112, formats.length * 104);
  const curId = P.current?.id;
  const paused = !isPlaying();
  let lastCd = null, lastGroup = null;
  return (
    <div className={'tracks' + (showAlbum ? ' with-album' : '')} style={{ '--fmt-cols': fmtW + 'px' }} ref={ref}>
      <div className="track-head"><span className="num">#</span><span>Title</span><span className="fmts">Download</span><span className="dur"><Icon n="clock" size={14} /></span><span /></div>
      {tracks.map((t, i) => {
        let head = null;
        if (discs && t.cd !== lastCd) { lastCd = t.cd; head = <div className="group-head mono" key={'d' + i}>Disc {t.cd}</div>; }
        if (group) { const g = group(t); if (g !== lastGroup) { lastGroup = g; head = <div className="group-head" key={'g' + i}>{g}</div>; } }
        const playing = t.id === curId;
        const liked = isLiked(t.id);
        return (
          <Fragment key={t.id + ':' + i}>
            {head}
            <div className={'track' + (playing ? ' playing' : '') + (sel === i ? ' selected' : '')}
              onMouseDown={(e) => e.button === 0 && setSel(i)}
              onDoubleClick={(e) => { if (!e.target.closest('button, .fmt, a')) playList(tracks, i, context); }}
              onContextMenu={(e) => { e.preventDefault(); setSel(i); trackMenu({ x: e.clientX, y: e.clientY }, t, { inAlbum, list: tracks, context }); }}>
              <div className="num">
                {playing ? <Lamp on={!paused} title={paused ? 'Paused' : 'Playing'} /> : <span className="n mono">{showAlbum ? i + 1 : t.num}</span>}
                <button className="num-play" title="Play" onClick={() => (playing ? audio.paused ? audio.play() : audio.pause() : playList(tracks, i, context))}><Icon n={playing && !paused ? 'pause' : 'play'} size={15} fill="currentColor" /></button>
              </div>
              <div className="t-main">
                {showAlbum && <Art src={t.cover} px={256} />}
                <div className="t-text">
                  <div className="t-name">{t.name}</div>
                  {showAlbum && <div className="t-sub"><a onClick={() => go({ name: 'album', path: t.albumPath })}>{t.albumTitle}</a></div>}
                </div>
              </div>
              <div className="fmts">
                {Object.entries(t.sizes || {}).map(([f, s]) => (
                  <button key={f} className={'fmt' + (LOSSLESS.has(f) ? ' lossless' : '')} title={`Download ${f} (${s})`} onClick={() => downloadTracks([t], f)}>{f}<span>{s}</span></button>
                ))}
              </div>
              <div className="dur mono">{t.duration}</div>
              <div className="t-actions">
                <IconBtn icon="heart" title={liked ? 'Remove from Liked songs' : 'Save to Liked songs'} className={liked ? 'liked' : ''} onClick={() => toggleLike(t)} />
                <IconBtn icon="download" title="Download" onClick={(e) => trackDownloadMenu(e.currentTarget, t)} />
                <IconBtn icon="more" title="More options" onClick={(e) => trackMenu(e.currentTarget, t, { inAlbum, list: tracks, context })} />
              </div>
            </div>
          </Fragment>
        );
      })}
    </div>
  );
}

/** Play / pause for a list of tracks in this view (album page, Liked, History). */
export function ListPlayButton({ tracks, context, big = true }) {
  useChannel();
  const cur = !!P.current && P.context === context;
  const playing = cur && isPlaying();
  return (
    <button className={'play-btn' + (big ? ' big' : '')} title={playing ? 'Pause' : 'Play'} disabled={!tracks.length}
      onClick={() => (cur ? (audio.src ? (audio.paused ? audio.play() : audio.pause()) : playList(tracks, P.idx, context)) : playList(tracks, 0, context))}>
      <Icon n={playing ? 'pause' : 'play'} size={big ? 22 : 18} fill="currentColor" />
    </button>
  );
}
export const songCount = (tracks, time) => plural(tracks.length, 'song') + (time ? ' · ' + time : '');
export { S };
