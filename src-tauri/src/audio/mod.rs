//! Exclusive mode (bit-perfect FLAC) and the Windows system volume.
//!
//! WebView2's audio always goes through the Windows mixer. Exclusive mode instead streams the FLAC itself:
//! it downloads and decodes it here and opens the default device in WASAPI exclusive mode at the file's own
//! format. The UI talks to it with the same JSON messages the old helper process used:
//!   commands (excl_cmd): {"cmd":"load","id":7,"url":"https://…flac","start":0,"autoplay":true}
//!                        {"cmd":"play"} {"cmd":"pause"} {"cmd":"seek","position":12.5} {"cmd":"stop"}
//!                        {"cmd":"getvolume"} {"cmd":"volume","value":0.6} {"cmd":"mute","value":true}
//!   events ("excl"):     ready, state, position, seeked, ended, error, volume
//! The app's volume slider mirrors the Windows system volume in both modes, so that runs from start-up.

#[cfg(windows)]
mod decode;
#[cfg(windows)]
mod source;
#[cfg(windows)]
mod wasapi;

pub fn available() -> bool {
    cfg!(windows)
}

#[cfg(not(windows))]
use {serde_json::Value, tauri::AppHandle};
#[cfg(not(windows))]
pub fn start(_app: &AppHandle) {}
#[cfg(not(windows))]
pub fn shutdown(_app: &AppHandle) {}
#[cfg(not(windows))]
pub fn command(_app: &AppHandle, _cmd: Value) {}

#[cfg(windows)]
pub use imp::{command, shutdown, start};

/// Self-test: `gamesong --decode <url> <out.raw> [startSample]` writes interleaved s32le PCM.
#[cfg(windows)]
pub fn decode_to_file(url: &str, out: &str, start: u64) -> Result<String, String> {
    let src = source::HttpSource::open(url.to_string());
    let (info, pcm) = decode::decode_all(&src, start)?;
    let bytes: Vec<u8> = pcm.iter().flat_map(|v| v.to_le_bytes()).collect();
    std::fs::write(out, bytes).map_err(|e| e.to_string())?;
    Ok(format!("{} Hz, {} ch, {}-bit, {} samples, {} frames written", info.sample_rate, info.channels, info.bits, info.total_samples, pcm.len() / info.channels as usize))
}

#[cfg(windows)]
mod imp {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
    use std::sync::{Arc, Mutex, OnceLock};
    use std::time::{Duration, Instant};

    use serde_json::{json, Value};
    use tauri::{AppHandle, Emitter};
    use windows::Win32::Foundation::WAIT_OBJECT_0;
    use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
    use windows::Win32::System::Threading::{AvRevertMmThreadCharacteristics, AvSetMmThreadCharacteristicsW, WaitForSingleObject};

    use super::decode::Decoder;
    use super::source::{HttpSource, StreamInfo};
    use super::wasapi::{self, EndpointVolume, PcmFormat, Session};

    enum Msg {
        Load { id: Value, url: String, start: f64, autoplay: bool },
        Loaded { gen: u64, id: Value, src: Arc<HttpSource>, info: StreamInfo, start: f64, autoplay: bool },
        Play,
        Pause,
        Seek(f64),
        Stop,
        Quit,
    }
    enum VolMsg {
        Get,
        Set(f32),
        Mute(bool),
    }

    static PLAYER: OnceLock<Mutex<Sender<Msg>>> = OnceLock::new();
    static VOLUME: OnceLock<Mutex<Sender<VolMsg>>> = OnceLock::new();

    fn emit(app: &AppHandle, v: Value) {
        let _ = app.emit("excl", v);
    }

    pub fn start(app: &AppHandle) {
        let (tx, rx) = channel();
        let _ = PLAYER.set(Mutex::new(tx.clone()));
        let a = app.clone();
        let _ = std::thread::Builder::new().name("exclusive".into()).spawn(move || player_thread(a, rx, tx));
        let (vtx, vrx) = channel();
        let _ = VOLUME.set(Mutex::new(vtx));
        let a = app.clone();
        let _ = std::thread::Builder::new().name("system-volume".into()).spawn(move || volume_thread(a, vrx));
    }

    pub fn shutdown(_app: &AppHandle) {
        if let Some(p) = PLAYER.get() {
            let _ = p.lock().unwrap().send(Msg::Quit);
            // Give the device a moment to be released before the process goes away.
            std::thread::sleep(Duration::from_millis(150));
        }
    }

    fn num(v: &Value, k: &str, def: f64) -> f64 {
        v.get(k).and_then(Value::as_f64).unwrap_or(def)
    }

    pub fn command(_app: &AppHandle, cmd: Value) {
        let send = |m: Msg| {
            if let Some(p) = PLAYER.get() {
                let _ = p.lock().unwrap().send(m);
            }
        };
        let vol = |m: VolMsg| {
            if let Some(p) = VOLUME.get() {
                let _ = p.lock().unwrap().send(m);
            }
        };
        match cmd.get("cmd").and_then(Value::as_str).unwrap_or("") {
            "load" => {
                let url = cmd.get("url").and_then(Value::as_str).unwrap_or("").to_string();
                if !crate::net::is_media_url(&url) {
                    return;
                }
                send(Msg::Load {
                    id: cmd.get("id").cloned().unwrap_or(Value::Null),
                    url,
                    start: num(&cmd, "start", 0.0),
                    autoplay: cmd.get("autoplay").and_then(Value::as_bool).unwrap_or(true),
                });
            }
            "play" => send(Msg::Play),
            "pause" => send(Msg::Pause),
            "seek" => send(Msg::Seek(num(&cmd, "position", 0.0))),
            "stop" => send(Msg::Stop),
            "getvolume" => vol(VolMsg::Get),
            "volume" => vol(VolMsg::Set(num(&cmd, "value", 1.0) as f32)),
            "mute" => vol(VolMsg::Mute(cmd.get("value").and_then(Value::as_bool).unwrap_or(false))),
            _ => {}
        }
    }

    // ------------------------------------------------------------------ system volume
    /// Polled so changes from the Windows volume flyout, keyboard keys or a device switch reach the app.
    fn volume_thread(app: AppHandle, rx: Receiver<VolMsg>) {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }
        let mut dev_id = String::new();
        let mut vol: Option<EndpointVolume> = None;
        let mut last: Option<(f32, bool)> = None;
        loop {
            let msg = match rx.recv_timeout(Duration::from_millis(400)) {
                Ok(m) => Some(m),
                Err(RecvTimeoutError::Timeout) => None,
                Err(RecvTimeoutError::Disconnected) => return,
            };
            // Follow the default device.
            if let Ok(dev) = wasapi::default_device() {
                let id = wasapi::device_id(&dev);
                if id != dev_id || vol.is_none() {
                    dev_id = id;
                    vol = EndpointVolume::new(&dev);
                    last = None;
                }
            }
            let Some(v) = &vol else { continue };
            let mut force = false;
            match msg {
                Some(VolMsg::Get) => force = true,
                Some(VolMsg::Set(level)) => {
                    v.set_level(level);
                    if level > 0.0 && v.muted() {
                        v.set_muted(false);
                    }
                    last = Some((v.level(), v.muted())); // our own change: don't echo it back
                    continue;
                }
                Some(VolMsg::Mute(m)) => {
                    v.set_muted(m);
                    last = Some((v.level(), m));
                    continue;
                }
                None => {}
            }
            let now = (v.level(), v.muted());
            let changed = match last {
                Some((l, m)) => (l - now.0).abs() >= 0.0005 || m != now.1,
                None => true,
            };
            if changed || force {
                last = Some(now);
                emit(&app, json!({ "event": "volume", "level": now.0, "muted": now.1 }));
            }
        }
    }

    // ------------------------------------------------------------------ player
    struct Track {
        src: Arc<HttpSource>,
        info: StreamInfo,
        dec: Decoder,
        start_frame: u64,
        played: u64,
        ended_sent: bool,
        drain_periods: u32,
        error: Arc<AtomicBool>,
    }

    impl Track {
        fn new(app: &AppHandle, src: Arc<HttpSource>, info: StreamInfo, frame: u64) -> Track {
            let error = Arc::new(AtomicBool::new(false));
            let dec = start_decoder(app, &src, info, frame, &error);
            Track { src, info, dec, start_frame: frame, played: 0, ended_sent: false, drain_periods: 0, error }
        }
        fn seek(&mut self, app: &AppHandle, frame: u64) {
            self.dec.stop();
            self.dec = start_decoder(app, &self.src, self.info, frame, &self.error);
            self.start_frame = frame;
            self.played = 0;
            self.ended_sent = false;
            self.drain_periods = 0;
        }
    }

    fn start_decoder(app: &AppHandle, src: &Arc<HttpSource>, info: StreamInfo, frame: u64, error: &Arc<AtomicBool>) -> Decoder {
        let (a, e) = (app.clone(), error.clone());
        Decoder::start(src.clone(), info, frame, move |msg| {
            e.store(true, Ordering::Relaxed);
            emit(&a, json!({ "event": "error", "code": "decode", "message": msg }));
        })
    }

    struct Player {
        app: AppHandle,
        tx: Sender<Msg>,
        session: Option<Session>,
        track: Option<Track>,
        paused: bool,
        gen: u64,
        pcm: Vec<i32>,
        bytes: Vec<u8>,
        last_report: Instant,
    }

    fn player_thread(app: AppHandle, rx: Receiver<Msg>, tx: Sender<Msg>) {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }
        let mut p = Player { app, tx, session: None, track: None, paused: true, gen: 0, pcm: Vec::new(), bytes: Vec::new(), last_report: Instant::now() };
        let mut task = 0u32;
        let mmcss = unsafe { AvSetMmThreadCharacteristicsW(windows::core::w!("Pro Audio"), &mut task).ok() };
        loop {
            // With a stream open, commands are picked up between device periods; otherwise wait for one.
            let msgs: Vec<Msg> = if p.session.is_some() {
                rx.try_iter().collect()
            } else {
                match rx.recv() {
                    Ok(m) => std::iter::once(m).chain(rx.try_iter()).collect(),
                    Err(_) => break,
                }
            };
            let mut quit = false;
            for m in msgs {
                if p.handle(m) {
                    quit = true;
                }
            }
            if quit {
                break;
            }
            if p.session.is_some() {
                if let Err(e) = p.period() {
                    let failed = p.session.take();
                    drop(failed);
                    p.track = None;
                    emit(&p.app, json!({ "event": "error", "code": wasapi::code(e.hr), "message": e.message }));
                }
            }
        }
        p.track = None;
        p.session = None;
        if let Some(h) = mmcss {
            unsafe {
                let _ = AvRevertMmThreadCharacteristics(h);
            }
        }
    }

    impl Player {
        /// Returns true to quit.
        fn handle(&mut self, m: Msg) -> bool {
            match m {
                Msg::Load { id, url, start, autoplay } => {
                    self.gen += 1;
                    self.track = None;
                    let gen = self.gen;
                    let tx = self.tx.clone();
                    let app = self.app.clone();
                    // Waiting on the network happens off the audio thread.
                    std::thread::spawn(move || {
                        let src = HttpSource::open(url);
                        let cancel = Arc::new(AtomicBool::new(false));
                        match StreamInfo::read(&src, &cancel) {
                            Ok(info) => {
                                let _ = tx.send(Msg::Loaded { gen, id, src, info, start, autoplay });
                            }
                            Err(e) => {
                                let code = if e.contains("FLAC") { "decode" } else { "network" };
                                emit(&app, json!({ "event": "error", "id": id, "code": code, "message": e }));
                            }
                        }
                    });
                }
                Msg::Loaded { gen, id, src, info, start, autoplay } => {
                    if gen != self.gen {
                        return false; // superseded by a newer load
                    }
                    let candidates = PcmFormat::candidates(info.sample_rate, info.channels, info.bits);
                    // Keep the open stream when the format matches (no relock or click between tracks).
                    let reuse = self.session.as_ref().map(|s| candidates.contains(&s.format)).unwrap_or(false);
                    if !reuse {
                        self.session = None;
                        match Session::open(&candidates) {
                            Ok(s) => self.session = Some(s),
                            Err(e) => {
                                emit(&self.app, json!({ "event": "error", "id": id, "code": wasapi::code(e.hr), "message": e.message }));
                                return false;
                            }
                        }
                    }
                    self.paused = !autoplay;
                    let frame = (start.max(0.0) * info.sample_rate as f64).round() as u64;
                    self.track = Some(Track::new(&self.app, src, info, frame));
                    let s = self.session.as_ref().unwrap();
                    if !reuse {
                        let frames = s.buffer_frames as usize;
                        self.bytes = vec![0; frames * s.format.block_align()];
                        // Event-driven mode wants the buffer filled once before Start.
                        if let Err(e) = s.write(&self.bytes).and_then(|_| s.start()) {
                            self.session = None;
                            self.track = None;
                            emit(&self.app, json!({ "event": "error", "id": id, "code": wasapi::code(e.hr), "message": e.message }));
                            return false;
                        }
                    }
                    let s = self.session.as_ref().unwrap();
                    let khz = format!("{:.3}", info.sample_rate as f64 / 1000.0).trim_end_matches('0').trim_end_matches('.').to_string();
                    emit(
                        &self.app,
                        json!({
                            "event": "ready", "id": id, "duration": info.duration(),
                            "source": format!("{}-bit / {} kHz FLAC", info.bits, khz),
                            "format": s.format.describe(), "device": s.device_name,
                            "volume": s.volume.as_ref().map(|v| v.level()),
                            "hardwareVolume": s.volume.as_ref().map(|v| v.hardware).unwrap_or(false),
                        }),
                    );
                    emit(&self.app, json!({ "event": "state", "state": if self.paused { "paused" } else { "playing" } }));
                }
                Msg::Play => {
                    self.paused = false;
                    emit(&self.app, json!({ "event": "state", "state": "playing" }));
                }
                Msg::Pause => {
                    self.paused = true;
                    emit(&self.app, json!({ "event": "state", "state": "paused" }));
                }
                Msg::Seek(sec) => {
                    if let Some(t) = &mut self.track {
                        let frame = (sec.max(0.0) * t.info.sample_rate as f64).round() as u64;
                        t.seek(&self.app, frame);
                        emit(&self.app, json!({ "event": "seeked", "position": sec }));
                    }
                }
                Msg::Stop => {
                    // Stops playback and releases the device so other apps can use it again.
                    self.gen += 1;
                    self.track = None;
                    self.session = None;
                    emit(&self.app, json!({ "event": "state", "state": "stopped" }));
                }
                Msg::Quit => return true,
            }
            false
        }

        /// Waits for the device to ask for data and writes one period: decoded audio when playing, silence otherwise.
        fn period(&mut self) -> Result<(), wasapi::AudioError> {
            let s = self.session.as_ref().unwrap();
            let r = unsafe { WaitForSingleObject(s.event, 2000) };
            if r != WAIT_OBJECT_0 {
                return Err(wasapi::AudioError {
                    hr: windows::Win32::Media::Audio::AUDCLNT_E_DEVICE_INVALIDATED,
                    message: "the audio device stopped requesting data".into(),
                });
            }
            let frames = s.buffer_frames as usize;
            let fmt = s.format;
            let ba = fmt.block_align();
            if self.bytes.len() != frames * ba {
                self.bytes = vec![0; frames * ba];
            }
            let mut got = 0;
            if let (Some(t), false) = (&mut self.track, self.paused) {
                let ch = t.info.channels as usize;
                got = t.dec.ring.read(&mut self.pcm, frames);
                wasapi::convert(&self.pcm, got, ch, &mut self.bytes, &fmt);
                t.played += got as u64;
            }
            self.bytes[got * ba..].fill(0);
            s.write(&self.bytes)?;

            if let (Some(t), false) = (&mut self.track, self.paused) {
                // End of track: everything decoded and played out (two silent periods for the device to drain).
                if got == 0 && t.dec.drained.load(Ordering::Relaxed) && !t.ended_sent && t.dec.ring.frames() == 0 {
                    t.drain_periods += 1;
                    if t.drain_periods >= 2 {
                        t.ended_sent = true;
                        if !t.error.load(Ordering::Relaxed) {
                            emit(&self.app, json!({ "event": "ended" }));
                        }
                    }
                }
            }
            if self.last_report.elapsed() >= Duration::from_millis(250) {
                self.last_report = Instant::now();
                if let Some(t) = &self.track {
                    let pos = (t.start_frame + t.played) as f64 / t.info.sample_rate as f64;
                    let len = t.src.length();
                    let buffered = if len > 0 { t.info.duration() * (t.src.downloaded() as f64 / len as f64).min(1.0) } else { 0.0 };
                    emit(&self.app, json!({ "event": "position", "position": pos, "duration": t.info.duration(), "buffered": buffered }));
                }
            }
            Ok(())
        }
    }
}
