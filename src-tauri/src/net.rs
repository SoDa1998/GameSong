//! Plain HTTP for the parts of KHInsider that aren't behind Cloudflare's browser check (the vgmtreasurechest
//! CDN that serves audio, album art and downloads) and for the LRCLIB lyrics service.

use std::sync::OnceLock;
use std::time::Duration;

pub const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

pub fn agent() -> &'static ureq::Agent {
    static A: OnceLock<ureq::Agent> = OnceLock::new();
    A.get_or_init(|| {
        ureq::Agent::config_builder()
            .timeout_connect(Some(Duration::from_secs(15)))
            .timeout_recv_response(Some(Duration::from_secs(30)))
            .user_agent(UA)
            // Windows' own TLS (Schannel): no C crypto library to build, and it uses the system certificate store.
            .tls_config(ureq::tls::TlsConfig::builder().provider(ureq::tls::TlsProvider::NativeTls).root_certs(ureq::tls::RootCerts::PlatformVerifier).build())
            .build()
            .into()
    })
}

/// Media and downloads may only come from KHInsider's CDN.
pub fn is_media_url(u: &str) -> bool {
    match url::Url::parse(u) {
        Ok(u) => u.scheme() == "https" && u.host_str().map(|h| h == "vgmtreasurechest.com" || h.ends_with(".vgmtreasurechest.com")).unwrap_or(false),
        Err(_) => false,
    }
}

/// A tiny counting semaphore for worker threads.
pub struct Gate {
    count: std::sync::Mutex<usize>,
    cv: std::sync::Condvar,
}
impl Gate {
    pub const fn new(n: usize) -> Self {
        Self { count: std::sync::Mutex::new(n), cv: std::sync::Condvar::new() }
    }
    pub fn enter(&self) -> GateGuard<'_> {
        let mut c = self.count.lock().unwrap();
        while *c == 0 {
            c = self.cv.wait(c).unwrap();
        }
        *c -= 1;
        GateGuard(self)
    }
}
pub struct GateGuard<'a>(&'a Gate);
impl Drop for GateGuard<'_> {
    fn drop(&mut self) {
        *self.0.count.lock().unwrap() += 1;
        self.0.cv.notify_one();
    }
}
