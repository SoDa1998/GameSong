import { useEffect, useRef, useState } from 'react';
import Icon from '../components/Icon.jsx';
import { useAsync, Art, Btn, IconBtn, SectionHead, CardRow, SkCards, ErrorView, openAlbum } from '../components/common.jsx';
import { api } from '../lib/api.js';
import { S, go, useChannel } from '../lib/store.js';
import { P, playAlbum, playList, isPlaying } from '../lib/player.js';
import { metaLine, timeAgo } from '../lib/util.js';

export default function Home() {
  useChannel();
  const { data, error, loading, reload } = useAsync('home', () => api.home());
  if (error) return <div className="page"><ErrorView error={error} onRetry={reload} /></div>;
  const home = data?.home, top = data?.top;
  const fresh = home?.sections[0]?.albums || [];
  const trending = top?.albums || [];
  const slides = [
    ...fresh.slice(0, 3).map((a) => ({ ...a, label: 'New this week' })),
    ...trending.slice(0, 2).map((a) => ({ ...a, label: 'In the Top 40' })),
  ];
  return (
    <div className="page home">
      {loading ? <div className="spotlight sk" /> : slides.length > 0 && <Spotlight slides={slides} />}
      {S.history.length > 0 && (
        <section className="section">
          <SectionHead title="Listen history" onMore={() => go({ name: 'history' })} />
          <HistoryGrid items={S.history.slice(0, 8)} />
        </section>
      )}
      {S.recent.length > 0 && (
        <section className="section">
          <SectionHead title="Recently played" onMore={() => go({ name: 'collection', key: 'recent', title: 'Recently played' })} />
          <CardRow albums={S.recent.slice(0, 12)} />
        </section>
      )}
      {loading && <section className="section"><SkCards n={6} row /></section>}
      {fresh.length > 0 && (
        <section className="section">
          <SectionHead title="Fresh additions" onMore={() => go({ name: 'collection', title: 'Fresh additions', albums: fresh })} />
          <CardRow albums={fresh} />
        </section>
      )}
      {trending.length > 0 && (
        <section className="section">
          <SectionHead title="Top 40" onMore={() => go({ name: 'charts', which: 'top40' })} />
          <CardRow albums={trending.map((a) => ({ ...a, type: '' }))} />
        </section>
      )}
      {home?.sections.slice(1, 4).map((s) => (
        <section className="section" key={s.title}>
          <SectionHead title={`Added ${s.title}`} onMore={() => go({ name: 'collection', title: `Added ${s.title}`, albums: s.albums })} />
          <CardRow albums={s.albums} />
        </section>
      ))}
      {home?.series.length > 0 && (
        <section className="section">
          <SectionHead title="Popular series" />
          <div className="chips">{home.series.map((s) => <button key={s.path} className="chip" onClick={() => go({ name: 'list', path: s.path, title: s.name })}>{s.name}</button>)}</div>
        </section>
      )}
      {home?.stats.length > 0 && <p className="footnote mono">{home.stats[0]} albums · {home.stats[1] || ''} songs in the archive · music courtesy of KHInsider</p>}
    </div>
  );
}

// A quiet spotlight: one album at a time, its sleeve with the record peeking out, a mono pager.
function Spotlight({ slides }) {
  useChannel();
  const [i, setI] = useState(0);
  const hover = useRef(false);
  useEffect(() => {
    const t = setInterval(() => { if (!hover.current) setI((x) => (x + 1) % slides.length); }, 8000);
    return () => clearInterval(t);
  }, [slides.length]);
  const s = slides[Math.min(i, slides.length - 1)];
  const cur = P.current?.albumPath === s.path;
  const playing = cur && isPlaying();
  return (
    <section className="spotlight" onMouseEnter={() => (hover.current = true)} onMouseLeave={() => (hover.current = false)}>
      <div className="spot-text" key={s.path}>
        <div className="spot-label">{s.label}</div>
        <h1 className="spot-title serif" onClick={() => openAlbum(s)}>{s.title}</h1>
        <div className="spot-meta mono">{metaLine(s.type, s.year, s.platforms) || 'Video game soundtrack'}</div>
        <div className="spot-actions">
          <Btn kind="primary" icon={playing ? 'pause' : 'play'} onClick={() => playAlbum(s.path)}>{playing ? 'Pause' : 'Play'}</Btn>
          <Btn onClick={() => openAlbum(s)}>View album</Btn>
        </div>
      </div>
      <div className={'spot-deck' + (playing ? ' is-playing' : '')} onClick={() => openAlbum(s)} key={'d' + s.path}>
        <span className="spot-disc" aria-hidden="true"><Art src={s.thumb} px={256} className="spot-label-art" /></span>
        <Art src={s.thumb} px={512} className="spot-sleeve" />
      </div>
      <div className="spot-pager">
        <IconBtn icon="chevronLeft" title="Previous" onClick={() => setI((i - 1 + slides.length) % slides.length)} />
        <span className="mono">{i + 1} / {slides.length}</span>
        <IconBtn icon="chevronRight" title="Next" onClick={() => setI((i + 1) % slides.length)} />
      </div>
    </section>
  );
}

function HistoryGrid({ items }) {
  return (
    <div className="hist-grid">
      {items.map((t, i) => {
        const cur = P.current?.id === t.id;
        return (
          <div className={'hist-item' + (cur ? ' current' : '')} key={t.id + i} onClick={(e) => { if (!e.target.closest('a')) playList(S.history, i, 'history'); }} title={t.name}>
            <Art src={t.cover} px={256} />
            <div className="hist-text">
              <div className="hist-name">{t.name}</div>
              <div className="hist-sub"><a onClick={() => go({ name: 'album', path: t.albumPath })}>{t.albumTitle}</a></div>
            </div>
            <span className="hist-when mono">{timeAgo(t.playedAt)}</span>
            <span className="hist-play"><Icon n="play" size={16} fill="currentColor" /></span>
          </div>
        );
      })}
    </div>
  );
}
