//! Decodes a streamed FLAC (claxon) into a ring of interleaved, MSB-aligned 32-bit samples, starting at any
//! sample position.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

use claxon::frame::FrameReader;
use claxon::input::BufferedReader;

use super::source::{HttpSource, Reader, StreamInfo};

/// Samples between the decode thread and the audio thread.
pub struct Ring {
    q: Mutex<VecDeque<i32>>,
    cv: Condvar,
    cap: usize,
    pub channels: usize,
}

impl Ring {
    pub fn new(frames: usize, channels: usize) -> Self {
        Self { q: Mutex::new(VecDeque::with_capacity(frames * channels)), cv: Condvar::new(), cap: frames * channels, channels }
    }

    fn write(&self, src: &[i32], cancel: &AtomicBool) -> bool {
        let mut off = 0;
        let mut q = self.q.lock().unwrap();
        while off < src.len() {
            while q.len() >= self.cap {
                if cancel.load(Ordering::Relaxed) {
                    return false;
                }
                q = self.cv.wait_timeout(q, Duration::from_millis(100)).unwrap().0;
            }
            if cancel.load(Ordering::Relaxed) {
                return false;
            }
            let n = (self.cap - q.len()).min(src.len() - off);
            q.extend(&src[off..off + n]);
            off += n;
        }
        true
    }

    /// Takes up to `max_frames` whole frames.
    pub fn read(&self, dst: &mut Vec<i32>, max_frames: usize) -> usize {
        let mut q = self.q.lock().unwrap();
        let frames = (q.len() / self.channels).min(max_frames);
        dst.clear();
        dst.extend(q.drain(..frames * self.channels));
        self.cv.notify_all();
        frames
    }

    pub fn frames(&self) -> usize {
        self.q.lock().unwrap().len() / self.channels
    }

    pub fn wake(&self) {
        self.cv.notify_all();
    }
}

pub struct Decoder {
    pub ring: Arc<Ring>,
    pub drained: Arc<AtomicBool>,
    cancel: Arc<AtomicBool>,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl Decoder {
    /// Starts decoding from sample `target` on its own thread. `on_error` reports a broken stream.
    pub fn start(src: Arc<HttpSource>, info: StreamInfo, target: u64, on_error: impl Fn(String) + Send + 'static) -> Self {
        let ring = Arc::new(Ring::new(info.sample_rate as usize * 4, info.channels as usize));
        let drained = Arc::new(AtomicBool::new(false));
        let cancel = Arc::new(AtomicBool::new(false));
        let (r, d, c) = (ring.clone(), drained.clone(), cancel.clone());
        let thread = std::thread::Builder::new()
            .name("flac-decode".into())
            .spawn(move || {
                match run(&src, &info, target, &r, &c) {
                    Ok(()) => {}
                    Err(e) if !c.load(Ordering::Relaxed) => on_error(e),
                    Err(_) => {}
                }
                if !c.load(Ordering::Relaxed) {
                    d.store(true, Ordering::Relaxed);
                }
            })
            .ok();
        Self { ring, drained, cancel, thread }
    }

    pub fn stop(&mut self) {
        self.cancel.store(true, Ordering::Relaxed);
        self.ring.wake();
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

impl Drop for Decoder {
    fn drop(&mut self) {
        self.stop();
    }
}

fn reader_at(src: &Arc<HttpSource>, pos: u64, cancel: &Arc<AtomicBool>) -> FrameReader<BufferedReader<Reader>> {
    FrameReader::new(BufferedReader::new(Reader { src: src.clone(), pos, cancel: cancel.clone() }))
}

/// First sample of the frame starting exactly at `pos`, if a valid frame (CRCs checked) starts there.
fn frame_at(src: &Arc<HttpSource>, pos: u64, cancel: &Arc<AtomicBool>) -> Option<u64> {
    match reader_at(src, pos, cancel).read_next_or_eof(Vec::new()) {
        Ok(Some(b)) => Some(b.time()),
        _ => None,
    }
}

/// Next frame sync code at or after `from`, within `window` bytes.
fn find_sync(src: &Arc<HttpSource>, from: u64, window: u64, cancel: &Arc<AtomicBool>) -> Option<u64> {
    let mut buf = vec![0u8; 64 * 1024];
    let mut pos = from;
    while pos < from + window {
        let n = src.read_at(pos, &mut buf, cancel).ok()?;
        if n < 2 {
            return None;
        }
        for i in 0..n - 1 {
            if buf[i] == 0xff && (buf[i + 1] & 0xfe) == 0xf8 && frame_at(src, pos + i as u64, cancel).is_some() {
                return Some(pos + i as u64);
            }
        }
        pos += (n - 1) as u64;
    }
    None
}

/// Byte offset of a frame that starts at or before `target`, and that frame's first sample.
fn seek(src: &Arc<HttpSource>, info: &StreamInfo, target: u64, cancel: &Arc<AtomicBool>) -> (u64, u64) {
    if target == 0 || info.total_samples == 0 {
        return (info.first_frame, 0);
    }
    let len = src.length();
    let audio = len.saturating_sub(info.first_frame) as f64;
    let mut off = (info.first_frame as f64 + audio * (target as f64 / info.total_samples as f64)) as u64;
    off = off.saturating_sub(64 * 1024).max(info.first_frame);
    for _ in 0..64 {
        if cancel.load(Ordering::Relaxed) {
            break;
        }
        if let Some(frame) = find_sync(src, off, 512 * 1024, cancel) {
            if let Some(first) = frame_at(src, frame, cancel) {
                if first <= target {
                    return (frame, first);
                }
            }
        }
        if off <= info.first_frame {
            break;
        }
        off = off.saturating_sub(256 * 1024).max(info.first_frame);
    }
    (info.first_frame, 0)
}

fn run(src: &Arc<HttpSource>, info: &StreamInfo, target: u64, ring: &Ring, cancel: &Arc<AtomicBool>) -> Result<(), String> {
    let (offset, mut sample) = seek(src, info, target, cancel);
    let mut frames = reader_at(src, offset, cancel);
    let ch = info.channels as usize;
    let mut buffer = Vec::new();
    let mut out: Vec<i32> = Vec::new();
    loop {
        if cancel.load(Ordering::Relaxed) {
            return Ok(());
        }
        let block = match frames.read_next_or_eof(buffer) {
            Ok(Some(b)) => b,
            Ok(None) => return Ok(()),
            Err(claxon::Error::IoError(e)) if e.kind() == std::io::ErrorKind::Interrupted => return Ok(()),
            Err(claxon::Error::IoError(e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => return Ok(()),
            Err(e) => return Err(format!("Couldn't decode the FLAC stream: {e}")),
        };
        let n = block.duration() as usize;
        let bits = info.bits;
        // Skip what lies before the target (the frame we seeked to can start a little earlier).
        let skip = target.saturating_sub(sample).min(n as u64) as usize;
        out.clear();
        out.reserve((n - skip) * ch);
        let shift = 32 - bits;
        for i in skip..n {
            for c in 0..ch {
                out.push(block.channel(c as u32)[i] << shift);
            }
        }
        sample += n as u64;
        buffer = block.into_buffer();
        if !out.is_empty() && !ring.write(&out, cancel) {
            return Ok(());
        }
    }
}

/// Decodes a whole file to interleaved MSB-aligned samples (self-test against the old C# decoder).
pub fn decode_all(src: &Arc<HttpSource>, start: u64) -> Result<(StreamInfo, Vec<i32>), String> {
    let cancel = Arc::new(AtomicBool::new(false));
    let info = StreamInfo::read(src, &cancel)?;
    let ring = Ring::new(1 << 22, info.channels as usize);
    let mut all = Vec::new();
    let src2 = src.clone();
    let ring = Arc::new(ring);
    let r2 = ring.clone();
    let c2 = cancel.clone();
    let t = std::thread::spawn(move || run(&src2, &info, start, &r2, &c2));
    let mut tmp = Vec::new();
    loop {
        let n = ring.read(&mut tmp, 1 << 16);
        all.extend_from_slice(&tmp);
        if n == 0 {
            if t.is_finished() && ring.frames() == 0 {
                break;
            }
            std::thread::sleep(Duration::from_millis(2));
        }
    }
    t.join().map_err(|_| "decoder panicked".to_string())??;
    Ok((info, all))
}
