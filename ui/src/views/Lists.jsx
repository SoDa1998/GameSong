// Album lists: a category / platform / series / letter (List), the charts, and simple collections.
import { useAsync, SectionHead, Grid, CardRow, RankRow, SkCards, Pager, Empty, ErrorView, Btn, Art } from '../components/common.jsx';
import { Letters } from './Search.jsx';
import { api } from '../lib/api.js';
import { S, go, useChannel } from '../lib/store.js';
import { CHARTS } from '../lib/catalog.js';
import { plural } from '../lib/util.js';

export function List({ r }) {
  const page = r.page || 1;
  const { data, error, loading, reload } = useAsync(`list:${r.path}:${page}`, () => api.list(r.path, page));
  const isLetter = r.path.startsWith('/game-soundtracks/browse/');
  const letter = isLetter ? r.path.split('/').pop() : null;
  if (error) return <div className="page"><ErrorView error={error} onRetry={reload} /></div>;
  const heading = r.title || data?.title.replace(/^Top \d+\s*/i, '').replace(/\s*Albums$/i, '') || 'Albums';
  return (
    <div className="page">
      <header className="list-head">
        <div className="list-kind">{isLetter ? 'Browse A to Z' : 'Collection'}</div>
        <h1 className="page-title serif">{isLetter ? (letter === '0-9' ? 'Numbers and symbols' : `Starting with ${letter}`) : heading}</h1>
        {data && <div className="liner-meta mono">Page {data.page} of {data.pages} · {plural(data.albums.length, 'album')} on this page</div>}
      </header>
      {isLetter && <div className="section"><Letters active={letter} /></div>}
      {loading ? <SkCards n={12} /> : (
        <>
          {page === 1 && data.featured.length > 0 && <section className="section"><SectionHead title="Most popular" /><CardRow albums={data.featured} /></section>}
          <section className="section"><SectionHead title={isLetter ? 'All albums' : 'Albums'} />
            {data.albums.length ? <Grid albums={data.albums} /> : <Empty title="No albums here">This list is empty on the site right now.</Empty>}
          </section>
          {data.pages > 1 && <Pager page={data.page} pages={data.pages} onPage={(p) => go({ ...r, page: p })} />}
        </>
      )}
    </div>
  );
}

export function Charts({ r }) {
  const which = CHARTS.find((c) => c.id === r.which) || CHARTS[0];
  const { data, error, loading, reload } = useAsync('chart:' + which.id, () => api.list(which.path));
  const shown = data?.albums.slice(0, 200) || [];
  return (
    <div className="page">
      <h1 className="page-title serif">Charts</h1>
      <div className="chips section-tight">{CHARTS.map((c) => <button key={c.id} className={'chip' + (c === which ? ' on' : '')} onClick={() => go({ name: 'charts', which: c.id }, { replace: true })}>{c.label}</button>)}</div>
      {error ? <ErrorView error={error} onRetry={reload} /> : loading
        ? <div className="rank-list">{Array.from({ length: 10 }, (_, i) => <div className="rank sk-rank" key={i}><span /><div className="sk" style={{ width: 48, height: 48 }} /><div className="sk sk-line" style={{ width: '50%' }} /></div>)}</div>
        : <>
          <div className="rank-list">{shown.map((a, i) => <RankRow key={a.path} a={a} n={i + 1} />)}</div>
          {data.albums.length > shown.length && <p className="footnote mono">Showing the top {shown.length} of {data.albums.length}</p>}
        </>}
    </div>
  );
}

export function Collection({ r }) {
  useChannel();
  const albums = r.key === 'recent' ? S.recent : r.albums || [];
  return (
    <div className="page">
      <h1 className="page-title serif">{r.title}</h1>
      {albums.length ? <Grid albums={albums} /> : <Empty title="Nothing here yet" />}
    </div>
  );
}

export function Library({ r }) {
  useChannel();
  const tab = r.tab || 'albums';
  const albums = tab === 'recent' ? S.recent : S.saved;
  return (
    <div className="page">
      <h1 className="page-title serif">Library</h1>
      <div className="chips section-tight">
        <button className={'chip' + (tab === 'albums' ? ' on' : '')} onClick={() => go({ name: 'library', tab: 'albums' }, { replace: true })}>Saved albums</button>
        <button className={'chip' + (tab === 'recent' ? ' on' : '')} onClick={() => go({ name: 'library', tab: 'recent' }, { replace: true })}>Recently played</button>
        <button className="chip" onClick={() => go({ name: 'liked' })}>Liked songs</button>
        <button className="chip" onClick={() => go({ name: 'downloads' })}>Downloads</button>
      </div>
      {albums.length ? <Grid albums={albums} /> : (
        <Empty icon={tab === 'recent' ? 'clock' : 'library'} title={tab === 'recent' ? 'Nothing played yet' : 'No saved albums yet'}
          action={<Btn kind="primary" onClick={() => go({ name: 'search', q: '' })}>Browse music</Btn>}>
          {tab === 'recent' ? 'Albums you play show up here.' : 'Save an album with the + button on its page and it shows up here.'}
        </Empty>
      )}
    </div>
  );
}
export { Art };
