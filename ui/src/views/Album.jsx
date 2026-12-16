import Icon from '../components/Icon.jsx';
import { useAsync, Art, Btn, IconBtn, SectionHead, ErrorView, TrackTable, ListPlayButton, albumMenu } from '../components/common.jsx';
import { useChannel, getAlbum, isSaved, toggleSave, openLightbox, cachedAlbum } from '../lib/store.js';
import { P, playList, isPlaying } from '../lib/player.js';
import { albumDownloadMenu } from '../lib/downloads.js';
import { metaLine, plural, art } from '../lib/util.js';

// Album page as a record sleeve with liner notes: the cover (record peeking out while it plays), the
// title, a catalogue line, then the tracklist and the album's details.
export default function Album({ r }) {
  useChannel();
  const { data: a, error, loading, reload } = useAsync('album:' + r.path, () => getAlbum(r.path));
  if (error) return <div className="page"><ErrorView error={error} onRetry={reload} /></div>;
  if (loading) return <AlbumSkeleton />;
  const m = a.meta;
  const ctx = 'album:' + a.path;
  const saved = isSaved(a.path);
  const playing = P.current?.albumPath === a.path && isPlaying();
  const detail = Object.entries(m).filter(([k]) => !['Album type', 'Year', 'Platforms', 'Number of Files'].includes(k));
  return (
    <div className="page album">
      <header className="album-head">
        <div className={'album-deck' + (playing ? ' is-playing' : '') + (P.current?.albumPath === a.path ? ' is-current' : '')}>
          <span className="album-disc" aria-hidden="true"><Art src={a.cover} px={256} className="disc-label" /></span>
          {a.cover
            ? <Art src={a.cover} px={800} className="album-sleeve" onClick={() => a.images[0]?.full && openLightbox(a.images[0].full)} title="View artwork" />
            : <div className="album-sleeve art-empty"><Icon n="disc" size={40} /></div>}
        </div>
        <div className="liner">
          <div className="liner-kind">{m['Album type'] || 'Album'}</div>
          <h1 className={'album-title serif' + (a.title.length > 48 ? ' long' : '')}>{a.title}</h1>
          <div className="liner-meta mono">{metaLine(m.Platforms, m.Year)}</div>
          <div className="liner-meta mono">{metaLine(plural(a.tracks.length, 'track'), a.totalTime, a.formats.join(' / '))}</div>
        </div>
      </header>
      <div className="action-bar">
        <ListPlayButton tracks={a.tracks} context={ctx} />
        <IconBtn icon="shuffle" title="Shuffle play" size={20} onClick={() => playList(a.tracks, 0, ctx, { forceShuffle: true })} />
        <IconBtn icon={saved ? 'checkCircle' : 'plusCircle'} on={saved} size={20} title={saved ? 'Remove from Library' : 'Save to Library'} onClick={() => toggleSave(a)} />
        <IconBtn icon="more" title="More options" size={20} onClick={(e) => albumMenu(e.currentTarget, a.path)} />
        <span className="grow" />
        <Btn icon="download" onClick={(e) => albumDownloadMenu(e.currentTarget, a)}>Download album<Icon n="chevronDown" size={16} /></Btn>
      </div>
      <TrackTable tracks={a.tracks} context={ctx} formats={a.formats} discs={a.multiDisc} inAlbum />
      {a.images.length > 1 && (
        <section className="section">
          <SectionHead title="Artwork" />
          <div className="gallery">{a.images.map((im, i) => <Art key={i} src={im.thumb} px={512} onClick={() => openLightbox(im.full)} />)}</div>
        </section>
      )}
      <section className="section">
        <SectionHead title="Liner notes" />
        <dl className="notes">
          {detail.map(([k, v]) => <div key={k}><dt>{k}</dt><dd className="mono">{String(v)}</dd></div>)}
          {Object.entries(a.totalSizes).filter(([, v]) => v).map(([f, v]) => <div key={f}><dt>{f} total</dt><dd className="mono">{String(v)}</dd></div>)}
        </dl>
      </section>
    </div>
  );
}

function AlbumSkeleton() {
  return (
    <div className="page album">
      <header className="album-head"><div className="album-deck"><div className="album-sleeve sk" /></div>
        <div className="liner" style={{ flex: 1 }}><div className="sk sk-line" style={{ width: 90 }} /><div className="sk" style={{ height: 52, width: '60%', margin: '12px 0' }} /><div className="sk sk-line" style={{ width: '40%' }} /></div>
      </header>
    </div>
  );
}
export { cachedAlbum, art };
