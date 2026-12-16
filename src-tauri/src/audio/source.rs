//! A FLAC file being downloaded into memory while it plays, and its STREAMINFO.

use std::io;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

#[derive(Default)]
struct Buf {
    data: Vec<u8>,
    length: Option<u64>,
    done: bool,
    error: Option<String>,
}

pub struct HttpSource {
    buf: Mutex<Buf>,
    cv: Condvar,
    cancelled: AtomicBool,
}

impl HttpSource {
    pub fn open(url: String) -> Arc<Self> {
        let src = Arc::new(Self { buf: Mutex::new(Buf::default()), cv: Condvar::new(), cancelled: AtomicBool::new(false) });
        let s = src.clone();
        std::thread::Builder::new()
            .name("flac-download".into())
            .spawn(move || {
                let r = s.run(&url);
                let mut b = s.buf.lock().unwrap();
                if let Err(e) = r {
                    if !s.cancelled.load(Ordering::Relaxed) {
                        b.error = Some(e);
                    }
                }
                b.done = true;
                if b.length.is_none() {
                    b.length = Some(b.data.len() as u64);
                }
                s.cv.notify_all();
            })
            .ok();
        src
    }

    fn run(&self, url: &str) -> Result<(), String> {
        use std::io::Read;
        let mut res = crate::net::agent().get(url).call().map_err(|e| e.to_string())?;
        let len: Option<u64> = res.headers().get("content-length").and_then(|v| v.to_str().ok()?.parse().ok());
        {
            let mut b = self.buf.lock().unwrap();
            b.length = len;
            b.data.reserve(len.unwrap_or(8 << 20) as usize);
            self.cv.notify_all();
        }
        let mut reader = res.body_mut().as_reader();
        let mut chunk = vec![0u8; 64 * 1024];
        while !self.cancelled.load(Ordering::Relaxed) {
            let n = reader.read(&mut chunk).map_err(|e| e.to_string())?;
            if n == 0 {
                break;
            }
            let mut b = self.buf.lock().unwrap();
            b.data.extend_from_slice(&chunk[..n]);
            self.cv.notify_all();
        }
        Ok(())
    }

    /// Copies bytes at `pos`, waiting for the download if needed. Ok(0) at the end of the file.
    pub fn read_at(&self, pos: u64, dst: &mut [u8], cancel: &AtomicBool) -> io::Result<usize> {
        let mut b = self.buf.lock().unwrap();
        loop {
            if self.cancelled.load(Ordering::Relaxed) || cancel.load(Ordering::Relaxed) {
                return Err(io::Error::new(io::ErrorKind::Interrupted, "cancelled"));
            }
            if (b.data.len() as u64) > pos {
                let start = pos as usize;
                let n = dst.len().min(b.data.len() - start);
                dst[..n].copy_from_slice(&b.data[start..start + n]);
                return Ok(n);
            }
            if b.done {
                return match &b.error {
                    Some(e) => Err(io::Error::other(format!("Download failed: {e}"))),
                    None => Ok(0),
                };
            }
            b = self.cv.wait_timeout(b, Duration::from_millis(200)).unwrap().0;
        }
    }

    /// Total size once known (waits for the response headers).
    pub fn length(&self) -> u64 {
        let mut b = self.buf.lock().unwrap();
        while b.length.is_none() && !b.done && !self.cancelled.load(Ordering::Relaxed) {
            b = self.cv.wait_timeout(b, Duration::from_millis(200)).unwrap().0;
        }
        b.length.unwrap_or(0)
    }

    pub fn downloaded(&self) -> u64 {
        self.buf.lock().unwrap().data.len() as u64
    }

    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::Relaxed);
        self.cv.notify_all();
    }
}

impl Drop for HttpSource {
    fn drop(&mut self) {
        self.cancel();
    }
}

/// `io::Read` over the source from a byte offset, for claxon.
pub struct Reader {
    pub src: Arc<HttpSource>,
    pub pos: u64,
    pub cancel: Arc<AtomicBool>,
}
impl io::Read for Reader {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let n = self.src.read_at(self.pos, buf, &self.cancel)?;
        self.pos += n as u64;
        Ok(n)
    }
}

#[derive(Clone, Copy, Debug)]
pub struct StreamInfo {
    pub sample_rate: u32,
    pub channels: u32,
    pub bits: u32,
    pub total_samples: u64,
    pub min_block: u32,
    pub max_block: u32,
    /// Byte offset of the first audio frame.
    pub first_frame: u64,
}

impl StreamInfo {
    pub fn duration(&self) -> f64 {
        if self.sample_rate > 0 {
            self.total_samples as f64 / self.sample_rate as f64
        } else {
            0.0
        }
    }

    /// Reads the "fLaC" marker and metadata blocks (skipping an ID3v2 tag in front).
    pub fn read(src: &Arc<HttpSource>, cancel: &Arc<AtomicBool>) -> Result<Self, String> {
        let mut pos = 0u64;
        let take = |n: usize, pos: &mut u64| -> Result<Vec<u8>, String> {
            let mut out = vec![0u8; n];
            let mut got = 0;
            while got < n {
                let k = src.read_at(*pos + got as u64, &mut out[got..], cancel).map_err(|e| e.to_string())?;
                if k == 0 {
                    return Err("The FLAC file ended early".into());
                }
                got += k;
            }
            *pos += n as u64;
            Ok(out)
        };
        let mut magic = take(4, &mut pos)?;
        if &magic[..3] == b"ID3" {
            let h = take(6, &mut pos)?; // version (1 more byte), flags, 4-byte syncsafe size
            let size = h[2..6].iter().fold(0u64, |acc, b| (acc << 7) | (*b as u64 & 0x7f));
            pos += size;
            magic = take(4, &mut pos)?;
        }
        if &magic != b"fLaC" {
            return Err("Not a FLAC file".into());
        }
        let mut info = StreamInfo { sample_rate: 0, channels: 0, bits: 0, total_samples: 0, min_block: 0, max_block: 0, first_frame: 0 };
        loop {
            let h = take(4, &mut pos)?;
            let last = h[0] & 0x80 != 0;
            let kind = h[0] & 0x7f;
            let len = ((h[1] as u64) << 16) | ((h[2] as u64) << 8) | h[3] as u64;
            if kind == 0 {
                let b = take(len as usize, &mut pos)?;
                info.min_block = u16::from_be_bytes([b[0], b[1]]) as u32;
                info.max_block = u16::from_be_bytes([b[2], b[3]]) as u32;
                info.sample_rate = ((b[10] as u32) << 12) | ((b[11] as u32) << 4) | (b[12] as u32 >> 4);
                info.channels = ((b[12] as u32 >> 1) & 7) + 1;
                info.bits = (((b[12] as u32 & 1) << 4) | (b[13] as u32 >> 4)) + 1;
                info.total_samples = ((b[13] as u64 & 0x0f) << 32) | u32::from_be_bytes([b[14], b[15], b[16], b[17]]) as u64;
            } else {
                pos += len;
            }
            if last {
                break;
            }
        }
        if info.sample_rate == 0 || !(4..=32).contains(&info.bits) {
            return Err("Unsupported FLAC stream".into());
        }
        info.first_frame = pos;
        Ok(info)
    }
}
