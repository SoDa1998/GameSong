// Song lists that live in the app: Liked songs and Listen history, plus Downloads.
import Icon from '../components/Icon.jsx';
import { Btn, IconBtn, Empty, TrackTable, ListPlayButton, SectionHead, Lamp } from '../components/common.jsx';
import { api } from '../lib/api.js';
import { S, go, useChannel, openMenu, clearHistory, toast, setMainSetting, shownSettings } from '../lib/store.js';
import { playList } from '../lib/player.js';
import { downloadTracks, dlList, ACTIVE, cancelDownload, retryDownload, clearFinished } from '../lib/downloads.js';
import { plural, dayLabel, fmtBytes, LOSSLESS } from '../lib/util.js';

function SongsHead({ kind, title, count, icon }) {
  return (
    <header className="list-head">
      <div className="list-kind">{kind}</div>
      <h1 className="page-title serif"><Icon n={icon} size={28} />{title}</h1>
      <div className="liner-meta mono">{count}</div>
    </header>
  );
}

export function Liked() {
  useChannel();
  const tracks = S.liked;
  const formats = [...new Set(tracks.flatMap((t) => Object.keys(t.sizes || {})))];
  return (
    <div className="page">
      <SongsHead kind="Your songs" title="Liked songs" icon="heart" count={plural(tracks.length, 'song')} />
      {!tracks.length ? (
        <Empty icon="heart" title="Songs you like show up here" action={<Btn kind="primary" onClick={() => go({ name: 'search', q: '' })}>Find songs</Btn>}>Save songs with the heart button.</Empty>
      ) : (
        <>
          <div className="action-bar">
            <ListPlayButton tracks={tracks} context="liked" />
            <IconBtn icon="shuffle" title="Shuffle play" size={20} onClick={() => playList(tracks, 0, 'liked', { forceShuffle: true })} />
            <span className="grow" />
            <Btn icon="download" onClick={(e) => openMenu(e.currentTarget, [{ header: `Download ${plural(tracks.length, 'liked song')} as` }, ...(formats.length ? formats : ['MP3']).map((f) => ({ label: f, icon: 'download', onClick: () => downloadTracks(tracks, f) }))])}>Download all<Icon n="chevronDown" size={16} /></Btn>
          </div>
          <TrackTable tracks={tracks} context="liked" formats={formats} showAlbum />
        </>
      )}
    </div>
  );
}

export function History() {
  useChannel();
  const tracks = S.history;
  const formats = [...new Set(tracks.flatMap((t) => Object.keys(t.sizes || {})))];
  return (
    <div className="page">
      <SongsHead kind="Your activity" title="Listen history" icon="clock" count={plural(tracks.length, 'song')} />
      {!tracks.length ? (
        <Empty icon="clock" title="Nothing played yet" action={<Btn kind="primary" onClick={() => go({ name: 'search', q: '' })}>Browse music</Btn>}>Songs you listen to show up here.</Empty>
      ) : (
        <>
          <div className="action-bar">
            <ListPlayButton tracks={tracks} context="history" />
            <IconBtn icon="shuffle" title="Shuffle play" size={20} onClick={() => playList(tracks, 0, 'history', { forceShuffle: true })} />
            <span className="grow" />
            <Btn icon="trash" onClick={() => { clearHistory(); toast('Listen history cleared'); }}>Clear history</Btn>
          </div>
          <TrackTable tracks={tracks} context="history" formats={formats} showAlbum group={(t) => dayLabel(t.playedAt)} />
        </>
      )}
    </div>
  );
}

function DlRow({ d }) {
  const pct = d.total ? Math.round((d.received / d.total) * 100) : 0;
  const st = { queued: 'Queued', resolving: 'Preparing', downloading: d.total ? `${pct}% · ${fmtBytes(d.received)}` : fmtBytes(d.received), done: fmtBytes(d.total) || 'Done', error: d.error || 'Failed', cancelled: 'Cancelled' }[d.state] || d.state;
  const active = ACTIVE.includes(d.state);
  return (
    <div className={'dl-item ' + d.state}>
      <div className="dl-text">
        <div className="dl-name"><span>{d.title}</span><span className={'fmt static' + (LOSSLESS.has(d.format) ? ' lossless' : '')}>{d.format}</span></div>
        <div className="dl-sub">{d.album}</div>
      </div>
      <div className={'bar' + (d.state === 'resolving' || (d.state === 'downloading' && !d.total) ? ' indet' : '')}><i style={{ width: (d.state === 'done' ? 100 : pct) + '%' }} /></div>
      <div className="dl-state mono">{st}</div>
      <div>
        {active ? <IconBtn icon="close" title="Cancel" onClick={() => cancelDownload(d.id)} />
          : d.state === 'done' ? <IconBtn icon="folder" title="Show in folder" onClick={() => api.reveal(d.file)} />
            : <IconBtn icon="retry" title="Retry" onClick={() => retryDownload(d.id)} />}
      </div>
    </div>
  );
}

export function Downloads() {
  useChannel();
  const all = dlList();
  const active = all.filter((d) => ACTIVE.includes(d.state));
  const done = all.filter((d) => d.state === 'done');
  const other = all.filter((d) => d.state === 'error' || d.state === 'cancelled');
  const dir = shownSettings().downloadDir;
  const list = (title, arr) => arr.length > 0 && <section className="section"><SectionHead title={title}><span className="count mono">{arr.length}</span></SectionHead><div className="dl-list">{arr.map((d) => <DlRow key={d.id} d={d} />)}</div></section>;
  return (
    <div className="page">
      <h1 className="page-title serif">Downloads</h1>
      <div className="dl-toolbar">
        <div className="dl-path"><Icon n="folder" size={16} /><code className="mono">{dir}</code></div>
        <Btn onClick={async () => { const d = await api.chooseDir(dir); if (d) setMainSetting({ downloadDir: d }); }}>Change folder</Btn>
        <Btn onClick={() => api.reveal()}>Open folder</Btn>
        {(done.length > 0 || other.length > 0) && <Btn kind="quiet" onClick={clearFinished}>Clear finished</Btn>}
      </div>
      <p className="footnote mono left">{plural(done.length, 'file')} saved · {fmtBytes(done.reduce((s, d) => s + (d.total || 0), 0)) || '0 MB'}{active.length > 0 && <> · <Lamp on /> {active.length} in progress</>}</p>
      {list('In progress', active)}
      {list('Failed or cancelled', other)}
      {list('Completed', done.slice(0, 200))}
      {!all.length && <Empty icon="download" title="No downloads yet">Open any album and pick a format (MP3, FLAC or whatever the album offers) to save songs to your computer.</Empty>}
    </div>
  );
}
