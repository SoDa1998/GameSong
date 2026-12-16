// Playback engine: one object the player talks to, backed either by an <audio> element (normal mode)
// or by the Rust WASAPI exclusive-mode player (bit-perfect FLAC, see src-tauri/src/audio). It mirrors
// the parts of HTMLMediaElement the app uses, so the rest of the app doesn't care which is active.
import { api } from './api.js';

export class PlaybackEngine extends EventTarget {
  constructor() {
    super();
    this.mode = 'html';          // 'html' | 'exclusive'
    this.info = null;            // exclusive stream details from the "ready" event
    this.html = new Audio();
    this.html.preload = 'auto';
    for (const type of ['play', 'pause', 'ended', 'waiting', 'playing', 'error', 'timeupdate', 'progress', 'loadedmetadata', 'seeked', 'durationchange']) {
      this.html.addEventListener(type, () => { if (this.mode === 'html') this.emit(type); });
    }
    this.x = { src: '', paused: true, pos: 0, at: 0, duration: 0, buffered: 0 };
    this.loadId = 0;
    this.pending = null;         // { id, resolve, reject } for the newest exclusive load
    this.listeners = new Set();
    api.onExclusive((ev) => { this.listeners.forEach((f) => f(ev)); this.onExclusiveEvent(ev); });
  }

  emit(type, detail) { this.dispatchEvent(detail ? new CustomEvent(type, { detail }) : new Event(type)); }
  on(type, fn) { this.addEventListener(type, fn); }
  /** Raw events from the Rust side (the system-volume mirror listens here too). */
  onNative(fn) { this.listeners.add(fn); }
  send(cmd) { return api.exclusive(cmd).catch(() => {}); }

  get src() { return this.mode === 'exclusive' ? this.x.src : this.html.getAttribute('src') || ''; }
  get paused() { return this.mode === 'exclusive' ? this.x.paused : this.html.paused; }
  get duration() { return this.mode === 'exclusive' ? this.x.duration : this.html.duration; }

  get currentTime() {
    if (this.mode !== 'exclusive') return this.html.currentTime;
    // The Rust player reports 4x a second; interpolate in between so lyrics and the seek bar move smoothly.
    const t = this.x.paused ? this.x.pos : this.x.pos + (performance.now() - this.x.at) / 1000;
    return Math.min(t, this.x.duration || t);
  }
  set currentTime(v) {
    if (this.mode !== 'exclusive') { this.html.currentTime = v; return; }
    this.x.pos = v; this.x.at = performance.now();
    this.send({ cmd: 'seek', position: v });
    this.emit('timeupdate');
  }
  get bufferedEnd() {
    if (this.mode === 'exclusive') return this.x.buffered;
    const b = this.html.buffered;
    return b.length ? b.end(b.length - 1) : 0;
  }

  play() {
    if (this.mode !== 'exclusive') return this.html.play();
    this.send({ cmd: 'play' });
    return Promise.resolve();
  }
  pause() {
    if (this.mode !== 'exclusive') { this.html.pause(); return; }
    this.send({ cmd: 'pause' });
  }
  /** Browser-side gain 0..1 (perceptual curve). With the system-volume mirror this stays at 1. */
  setVolume(v) { this.html.volume = Math.max(0, Math.min(1, v * v)); }

  loadHtml(url, startAt = 0) {
    if (this.mode === 'exclusive') this.releaseExclusive();
    this.cancelPending();
    this.html.src = url;
    if (startAt) this.html.currentTime = startAt;
  }

  /** Starts a FLAC in exclusive mode. Resolves with the stream info, or rejects with {code, message}. */
  loadExclusive(url, startAt = 0, autoplay = true) {
    this.cancelPending();
    // Silence the browser player first so it doesn't hold or compete for the device.
    this.html.pause();
    this.html.removeAttribute('src');
    this.html.load();
    const id = ++this.loadId;
    return new Promise((resolve, reject) => {
      this.pending = { id, resolve, reject, url, startAt, autoplay };
      this.send({ cmd: 'load', id, url, start: startAt, autoplay });
    });
  }
  cancelPending() {
    if (!this.pending) return;
    const p = this.pending;
    this.pending = null;
    p.reject(Object.assign(new Error('superseded'), { code: 'superseded' }));
  }
  /** Stops exclusive playback and frees the device for other apps. */
  releaseExclusive() {
    this.cancelPending();
    this.send({ cmd: 'stop' });
    const was = this.mode === 'exclusive';
    this.mode = 'html';
    this.info = null;
    this.x = { src: '', paused: true, pos: 0, at: 0, duration: 0, buffered: 0 };
    if (was) this.emit('pause');
  }

  onExclusiveEvent(ev) {
    switch (ev.event) {
      case 'ready': {
        if (!this.pending || ev.id !== this.pending.id) return;   // an older, superseded load
        const p = this.pending;
        this.pending = null;
        this.mode = 'exclusive';
        this.info = ev;
        this.x = { src: p.url, paused: !p.autoplay, pos: p.startAt || 0, at: performance.now(), duration: ev.duration || 0, buffered: 0 };
        this.emit('loadedmetadata');
        this.emit('durationchange');
        if (!this.x.paused) { this.emit('play'); this.emit('playing'); }
        p.resolve(ev);
        break;
      }
      case 'state': {
        if (this.mode !== 'exclusive' || ev.state === 'stopped') return;
        const paused = ev.state !== 'playing';
        if (paused === this.x.paused) return;
        this.x.pos = this.currentTime; this.x.at = performance.now();
        this.x.paused = paused;
        this.emit(paused ? 'pause' : 'play');
        if (!paused) this.emit('playing');
        break;
      }
      case 'position':
        if (this.mode !== 'exclusive') return;
        this.x.pos = ev.position; this.x.at = performance.now();
        this.x.duration = ev.duration || this.x.duration;
        this.x.buffered = ev.buffered || 0;
        this.emit('timeupdate');
        this.emit('progress');
        break;
      case 'seeked':
        if (this.mode === 'exclusive') this.emit('seeked');
        break;
      case 'ended':
        if (this.mode !== 'exclusive') return;
        this.x.paused = true;
        this.emit('ended');
        break;
      case 'error': {
        const err = { code: ev.code || 'device', message: ev.message || 'Exclusive playback failed' };
        if (this.pending && (ev.id == null || ev.id === this.pending.id)) {
          const p = this.pending;
          this.pending = null;
          p.reject(Object.assign(new Error(err.message), err));
        } else if (this.mode === 'exclusive') {
          this.emit('exclusiveerror', err);   // mid-playback (e.g. device unplugged): the app falls back
        }
        break;
      }
    }
  }
}
