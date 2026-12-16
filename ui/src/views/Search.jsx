import { useEffect, useState } from 'react';
import Icon from '../components/Icon.jsx';
import { useAsync, Art, Btn, SectionHead, Grid, RankRow, SkCards, Empty, ErrorView, openAlbum, Card } from '../components/common.jsx';
import { api } from '../lib/api.js';
import { S, go, useChannel, pushSearch, searchKey, forgetSearch, clearSearches } from '../lib/store.js';
import { playAlbum } from '../lib/player.js';
import { CHARTS, TYPES, PLATFORMS, LETTERS, ATYPES, SORTS } from '../lib/catalog.js';
import { metaLine } from '../lib/util.js';

export default function Search({ r }) {
  const q = (r.q || '').trim();
  if (!q) return <SearchHome />;
  return <Results r={r} q={q} />;
}

function Results({ r, q }) {
  const { data, error, loading, reload } = useAsync(`search:${q}:${r.atype || ''}:${r.sort || ''}`, () => api.search(q, r.sort || 'relevance', r.atype || ''));
  const [all, setAll] = useState(false);
  useEffect(() => { if (data) pushSearch(q); }, [data, q]);
  useEffect(() => setAll(false), [q, r.atype, r.sort]);
  const filters = (
    <div className="filter-bar">
      <div className="chips">{ATYPES.map(([v, l]) => <button key={v} className={'chip' + (String(r.atype || '') === v ? ' on' : '')} onClick={() => go({ ...r, atype: v }, { replace: true })}>{l}</button>)}</div>
      <label className="select-wrap"><span>Sort</span>
        <select className="select" value={r.sort || 'relevance'} onChange={(e) => go({ ...r, sort: e.target.value }, { replace: true })}>
          {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </label>
    </div>
  );
  if (error) return <div className="page">{filters}<ErrorView error={error} onRetry={reload} /></div>;
  if (loading) return <div className="page">{filters}<SkCards n={12} /></div>;
  const albums = data.albums;
  if (!albums.length) return <div className="page">{filters}<Empty icon="search" title={`No results for “${q}”`}>Check the spelling, or try fewer or different keywords.</Empty></div>;
  const [first, ...rest] = albums;
  return (
    <div className="page">
      {filters}
      <div className="top-result">
        <section>
          <SectionHead title="Top result" />
          <div className="top-card" onClick={() => openAlbum(first)}>
            <Art src={first.thumb} px={512} />
            <div className="top-text">
              <div className="top-title serif">{first.title}</div>
              <div className="top-meta mono">{metaLine(first.type || 'Album', first.year, first.platforms)}</div>
            </div>
            <button className="play-btn" title="Play" onClick={(e) => { e.stopPropagation(); go(r, { replace: true }); playAlbum(first.path); }}><Icon n="play" size={20} fill="currentColor" /></button>
          </div>
        </section>
        <section>
          <SectionHead title="Albums" />
          <div className="rank-list">{rest.slice(0, 4).map((a) => <RankRow key={a.path} a={a} />)}</div>
        </section>
      </div>
      <section className="section">
        <SectionHead title="All results"><span className="count mono">{data.count || albums.length}</span></SectionHead>
        <Grid albums={all ? albums : albums.slice(0, 60)} />
        {albums.length > 60 && !all && <div className="pager"><Btn onClick={() => setAll(true)}>Show all {albums.length}</Btn></div>}
      </section>
    </div>
  );
}

function SearchHome() {
  useChannel();
  return (
    <div className="page">
      {S.searches.length > 0 && (
        <section className="section">
          <SectionHead title="Recent searches"><Btn icon="trash" kind="quiet" onClick={clearSearches}>Clear recent searches</Btn></SectionHead>
          <div className="rs-grid">
            {S.searches.map((s) => {
              const key = searchKey(s);
              const x = <button className="rs-x" title="Remove from recent searches" onClick={(e) => { e.stopPropagation(); forgetSearch(key); }}><Icon n="close" size={14} /></button>;
              if (s.kind === 'album') {
                return (
                  <div className="rs-item" key={key} onClick={() => openAlbum(s)} title={s.title}>
                    <Art src={s.thumb} px={256} />
                    <div className="rs-text"><div className="rs-name">{s.title}</div><div className="rs-sub mono">{metaLine('Album', s.type, s.year)}</div></div>{x}
                  </div>
                );
              }
              return (
                <div className="rs-item" key={key} onClick={() => go({ name: 'search', q: s.q }, { replace: true })} title={`Search “${s.q}”`}>
                  <div className="rs-icon"><Icon n="search" size={18} /></div>
                  <div className="rs-text"><div className="rs-name">{s.q}</div><div className="rs-sub">Search</div></div>{x}
                </div>
              );
            })}
          </div>
        </section>
      )}
      <h1 className="page-title serif">Browse the archive</h1>
      <BrowseAll />
    </div>
  );
}

export function BrowseAll() {
  return (
    <>
      <section className="section">
        <SectionHead title="Album types" />
        <div className="type-grid">
          {TYPES.map((t) => (
            <button key={t.path} className="type-tile" onClick={() => go({ name: 'list', path: t.path, title: t.name })}>
              <span className="type-name">{t.name}</span><span className="type-note">{t.note}</span>
            </button>
          ))}
        </div>
      </section>
      <section className="section">
        <SectionHead title="Platforms" />
        <div className="platform-grid">{PLATFORMS.map((p) => <button key={p.path} className="platform" onClick={() => go({ name: 'list', path: p.path, title: p.name })}>{p.name}</button>)}</div>
      </section>
      <section className="section">
        <SectionHead title="A to Z" />
        <Letters />
      </section>
      <section className="section">
        <SectionHead title="Charts" />
        <div className="chips">
          {CHARTS.map((c) => <button key={c.id} className="chip" onClick={() => go({ name: 'charts', which: c.id })}>{c.label}</button>)}
          <button className="chip" onClick={() => window.dispatchEvent(new Event('gs:random'))}><Icon n="dice" size={16} />Surprise me</button>
        </div>
      </section>
    </>
  );
}
export function Letters({ active }) {
  return (
    <div className="letters">
      {LETTERS.map((l) => (
        <button key={l} className={'keycap mono' + (active === l ? ' on' : '')} onClick={() => go({ name: 'list', path: '/game-soundtracks/browse/' + l, title: l === '0-9' ? '#' : l })}>{l === '0-9' ? '#' : l}</button>
      ))}
    </div>
  );
}
