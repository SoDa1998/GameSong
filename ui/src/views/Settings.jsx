import Icon from '../components/Icon.jsx';
import { Btn, Seg } from '../components/common.jsx';
import { api, SITE } from '../lib/api.js';
import {
  S, useChannel, savePrefs, autosaveOn, settingsDirty, saveSettingsNow, discardSettings, setMainSetting, shownSettings,
  toast, clearHistory, clearSearches, emit,
} from '../lib/store.js';
import { setAppearance, applyTheme, ACCENTS, THEME_COLORS } from '../lib/theme.js';
import { setExclusive, P } from '../lib/player.js';
import { clearLyricChoices, lyricChoiceCount } from '../lib/lyrics.js';
import { plural, isHex } from '../lib/util.js';

function Row({ title, desc, children, sub }) {
  return (
    <div className={'setting' + (sub ? ' sub' : '')}>
      <div className="s-text"><div className="s-title">{title}</div>{desc && <div className="s-desc">{desc}</div>}</div>
      <div className="s-control">{children}</div>
    </div>
  );
}
function Swatches({ k, list, cur, withDefault, defaultLabel }) {
  const custom = isHex(cur) && !list.includes(cur.toLowerCase());
  return (
    <div className="swatches">
      {withDefault && <button className={'swatch default' + (!isHex(cur) ? ' on' : '')} title={defaultLabel} onClick={() => setAppearance({ [k]: '' })}><span /></button>}
      {list.map((c) => <button key={c} className={'swatch' + (cur?.toLowerCase() === c ? ' on' : '')} style={{ '--sw': c }} title={c} onClick={() => setAppearance({ [k]: c })} />)}
      <label className={'swatch picker' + (custom ? ' on' : '')} title="Pick any colour" style={custom ? { '--sw': cur } : undefined}>
        <input type="color" value={isHex(cur) ? cur : list[0]} onChange={(e) => setAppearance({ [k]: e.target.value }, { fade: false })} />
      </label>
    </div>
  );
}

export default function Settings() {
  useChannel();
  const s = shownSettings();
  const p = S.prefs;
  const theme = p.theme || 'dark';
  const auto = autosaveOn();
  const flash = Date.now() - S.savedAt < 1600;
  const transparency = p.glassTransparency ?? 40;
  const dirty = !auto && settingsDirty();
  return (
    <div className="page settings">
      <div className="settings-head">
        <h1 className="page-title serif">Settings</h1>
        {auto && <span className={'save-state' + (flash ? ' flash' : '')}><Icon n="check" size={14} />{flash ? 'Saved' : 'All changes saved'}</span>}
      </div>
      <Row title="Autosave" desc={auto ? 'Every change is saved as soon as you make it.' : 'Changes apply right away so you can try them, but are kept only when you press Save.'}>
        <Seg value={auto ? '1' : '0'} options={[['0', 'Off'], ['1', 'On']]} onChange={async (v) => {
          const on = v === '1';
          S.prefs.autosave = on;
          if (on && settingsDirty()) await saveSettingsNow(); else savePrefs();
          if (on) toast('Autosave on: changes save automatically');
          emit();
        }} />
      </Row>

      <h2 className="settings-group">Appearance</h2>
      <Row title="Display mode" desc="System follows Windows’ light or dark mode. Custom builds the whole theme from one colour.">
        <Seg value={theme} options={[['dark', 'Dark'], ['light', 'Light'], ['system', 'System'], ['custom', 'Custom']]}
          onChange={(v) => setAppearance({ theme: v, ...(v === 'custom' && !isHex(p.themeColor) ? { themeColor: THEME_COLORS[0] } : {}) })} />
      </Row>
      {theme === 'custom' && <Row sub title="Theme colour" desc="The background colour. Dark colours make a dark theme, light colours a light one."><Swatches k="themeColor" list={THEME_COLORS} cur={p.themeColor} /></Row>}
      <Row title="Accent colour" desc="The indicator lamp, play buttons, progress bars and selections. Default is amber.">
        <Swatches k="accent" list={ACCENTS.slice(1)} cur={p.accent} withDefault defaultLabel="Default (amber)" />
      </Row>
      <Row title="Frosted glass" desc={S.info.glassSupported ? 'Makes the window translucent and blurs your desktop behind it.' : 'Needs Windows 11 (version 22H2 or newer).'}>
        <Seg value={p.glass && S.info.glassSupported ? '1' : '0'} options={[['0', 'Off'], ['1', 'On']]} disabled={!S.info.glassSupported} onChange={(v) => setAppearance({ glass: v === '1' })} />
      </Row>
      {S.info.glassSupported && p.glass && (
        <Row sub title="Transparency" desc="How much of the desktop shows through.">
          <div className="range-row">
            <input type="range" className="range" min="0" max="90" step="5" value={transparency} style={{ '--v': transparency / 90 }} onChange={(e) => setAppearance({ glassTransparency: +e.target.value }, { fade: false })} />
            <span className="range-val mono">{transparency}%</span>
          </div>
        </Row>
      )}

      <Row title="Liquid glass" desc="Turns the sidebar, player, menus and controls into floating glass that bends and tints what scrolls behind it, over a soft wash of the album you're playing. Works with every display mode.">
        <Seg value={p.liquid ? '1' : '0'} options={[['0', 'Off'], ['1', 'On']]} onChange={(v) => setAppearance({ liquid: v === '1' })} />
      </Row>

      <h2 className="settings-group">Playback and downloads</h2>
      <Row title="Streaming quality" desc="Lossless uses FLAC when an album offers it, and falls back to MP3.">
        <Seg value={p.stream} options={[['MP3', 'MP3'], ['FLAC', 'Lossless FLAC']]} onChange={(v) => { S.prefs.stream = v; savePrefs(); toast(v === 'FLAC' ? 'Lossless streaming on: applies from the next song' : 'Streaming MP3'); }} />
      </Row>
      {S.info.exclusiveAvailable && (
        <Row title="Exclusive mode (bit-perfect)" desc="Streams the FLAC version straight to your audio device in WASAPI exclusive mode, skipping the Windows mixer: no resampling, mixing or volume processing. While it’s on, other apps can’t play sound on that device, and the volume slider controls the device itself. Albums without FLAC play normally.">
          <Seg value={p.exclusive ? '1' : '0'} options={[['0', 'Off'], ['1', 'On']]} onChange={(v) => setExclusive(v === '1')} />
        </Row>
      )}
      <Row title="Hide Now Playing controls when idle" desc="After this long without moving the mouse or pressing a key, Now Playing fades out its controls and the pointer, leaving the record player. Any movement brings them back. You can also hide them yourself with the button at the top right, or H.">
        <Seg value={String(p.npIdle ?? 10)} options={[['0', 'Never'], ['5', '5 s'], ['10', '10 s'], ['30', '30 s'], ['60', '1 min']]} onChange={(v) => { S.prefs.npIdle = +v; savePrefs(); }} />
      </Row>
      <Row title="Download location" desc={<span className="mono break">{s.downloadDir}</span>}>
        <Btn icon="folder" onClick={() => api.reveal()}>Open</Btn>
        <Btn kind="primary" onClick={async () => { const d = await api.chooseDir(s.downloadDir); if (d) setMainSetting({ downloadDir: d }); }}>Change</Btn>
      </Row>
      <Row title="Simultaneous downloads" desc="How many files download at the same time.">
        <select className="select" value={s.concurrency} onChange={(e) => setMainSetting({ concurrency: +e.target.value })}>{[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}</select>
      </Row>

      <h2 className="settings-group">History and data</h2>
      <Row title="Listening history" desc={`${plural(S.history.length, 'song')} in your listen history, ${plural(S.recent.length, 'recently played album')}.`}>
        <Btn onClick={() => { clearHistory({ albums: true }); toast('Listening history cleared'); }}>Clear</Btn>
      </Row>
      <Row title="Search history" desc={`${plural(S.searches.length, 'recent search', 'recent searches')}.`}><Btn onClick={clearSearches}>Clear</Btn></Row>
      <Row title="Saved lyric choices" desc={`Lyrics you picked by hand for ${plural(lyricChoiceCount(), 'song')}.`}><Btn onClick={() => { clearLyricChoices(); toast('Lyric choices cleared'); }}>Clear</Btn></Row>

      <h2 className="settings-group">About</h2>
      <Row title={`GameSong ${S.info.version}`} desc="An unofficial desktop player for the KHInsider video game soundtrack archive. Music streams from downloads.khinsider.com; lyrics come from LRCLIB. Built with Tauri and React; icons by Lucide; type in Instrument Sans, Instrument Serif and JetBrains Mono.">
        <Btn icon="external" onClick={() => api.openExternal(SITE + '/')}>KHInsider</Btn>
      </Row>
      <div className="shortcuts">
        {[['Space', 'Play or pause'], ['Ctrl ←  →', 'Previous, next'], ['Ctrl ↑  ↓', 'Volume'], ['Ctrl K', 'Search'], ['Ctrl B', 'Sidebar'], ['N', 'Now playing'], ['L', 'Lyrics'], ['H', 'Now playing controls'], ['F11', 'Full screen'], ['Alt ←', 'Back']].map(([k, l]) => (
          <div key={k} className="shortcut"><kbd className="keycap mono">{k}</kbd><span>{l}</span></div>
        ))}
      </div>

      <div className={'save-bar' + (dirty ? ' show' : '')}>
        <Icon n="warning" size={16} /><span>You have unsaved changes</span><span className="grow" />
        <Btn onClick={() => {
          const wasExclusive = !!S.prefs.exclusive;
          const c = discardSettings();
          applyTheme();
          if (!!c.exclusive !== wasExclusive) setExclusive(!!c.exclusive, { quiet: true });
          toast('Changes discarded');
        }}>Discard</Btn>
        <Btn kind="primary" onClick={async () => { await saveSettingsNow(); toast('Settings saved'); }}>Save changes</Btn>
      </div>
    </div>
  );
}
export { P };
