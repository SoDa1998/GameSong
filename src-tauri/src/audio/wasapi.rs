//! Windows Core Audio: the default playback device opened in WASAPI exclusive mode at a FLAC's own format
//! (integer samples are only zero-padded into the device's container, never resampled, dithered or scaled),
//! and the device's endpoint volume.

use windows::core::{GUID, HRESULT, PWSTR};
use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
use windows::Win32::Foundation::{CloseHandle, HANDLE};
use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
use windows::Win32::Media::Audio::{
    eMultimedia, eRender, IAudioClient, IAudioRenderClient, IMMDevice, IMMDeviceEnumerator, MMDeviceEnumerator, AUDCLNT_E_BUFFER_SIZE_ERROR,
    AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED, AUDCLNT_E_DEVICE_INVALIDATED, AUDCLNT_E_DEVICE_IN_USE, AUDCLNT_E_EXCLUSIVE_MODE_NOT_ALLOWED,
    AUDCLNT_E_INVALID_DEVICE_PERIOD, AUDCLNT_E_UNSUPPORTED_FORMAT, AUDCLNT_SHAREMODE_EXCLUSIVE, AUDCLNT_STREAMFLAGS_EVENTCALLBACK, WAVEFORMATEX,
    WAVEFORMATEXTENSIBLE, WAVEFORMATEXTENSIBLE_0,
};
use windows::Win32::Media::KernelStreaming::{KSDATAFORMAT_SUBTYPE_PCM, WAVE_FORMAT_EXTENSIBLE};
use windows::Win32::System::Com::{CoCreateInstance, CoTaskMemFree, CLSCTX_ALL, STGM_READ};
use windows::Win32::System::Threading::CreateEventW;
use windows::Win32::System::Com::StructuredStorage::PropVariantToStringAlloc;

pub struct AudioError {
    pub hr: HRESULT,
    pub message: String,
}

pub fn describe(hr: HRESULT) -> String {
    match hr {
        AUDCLNT_E_UNSUPPORTED_FORMAT => "the device doesn't support this format in exclusive mode".into(),
        AUDCLNT_E_DEVICE_INVALIDATED => "the audio device was removed or reconfigured".into(),
        AUDCLNT_E_DEVICE_IN_USE => "another app is already using the device in exclusive mode".into(),
        AUDCLNT_E_EXCLUSIVE_MODE_NOT_ALLOWED => {
            "exclusive mode is turned off for this device (Sound settings > device Properties > Advanced > allow applications to take exclusive control)".into()
        }
        AUDCLNT_E_BUFFER_SIZE_ERROR => "the driver doesn't support the requested buffer size".into(),
        AUDCLNT_E_INVALID_DEVICE_PERIOD => "the driver doesn't support the requested device period".into(),
        _ => format!("HRESULT 0x{:08X}", hr.0 as u32),
    }
}

/// Short machine-readable reason for the UI (it decides how to explain and fall back).
pub fn code(hr: HRESULT) -> &'static str {
    match hr {
        AUDCLNT_E_UNSUPPORTED_FORMAT => "unsupported",
        AUDCLNT_E_DEVICE_IN_USE => "busy",
        AUDCLNT_E_EXCLUSIVE_MODE_NOT_ALLOWED => "notallowed",
        _ => "device",
    }
}

fn err(what: &str, e: windows::core::Error) -> AudioError {
    AudioError { hr: e.code(), message: format!("{what} failed: {}", describe(e.code())) }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct PcmFormat {
    pub rate: u32,
    pub channels: u32,
    pub container: u32,
    pub valid: u32,
}

impl PcmFormat {
    pub fn bytes_per_sample(&self) -> usize {
        self.container as usize / 8
    }
    pub fn block_align(&self) -> usize {
        self.channels as usize * self.bytes_per_sample()
    }

    fn wave_format(&self) -> WAVEFORMATEXTENSIBLE {
        let mask = match self.channels {
            1 => 0x4,
            2 => 0x3,
            4 => 0x33,
            6 => 0x3f,
            8 => 0x63f,
            _ => 0,
        };
        let bps = self.container / 8;
        WAVEFORMATEXTENSIBLE {
            Format: WAVEFORMATEX {
                wFormatTag: WAVE_FORMAT_EXTENSIBLE as u16,
                nChannels: self.channels as u16,
                nSamplesPerSec: self.rate,
                nAvgBytesPerSec: self.rate * self.channels * bps,
                nBlockAlign: (self.channels * bps) as u16,
                wBitsPerSample: self.container as u16,
                cbSize: 22,
            },
            Samples: WAVEFORMATEXTENSIBLE_0 { wValidBitsPerSample: self.valid as u16 },
            dwChannelMask: mask,
            SubFormat: KSDATAFORMAT_SUBTYPE_PCM,
        }
    }

    pub fn describe(&self) -> String {
        let bits = if self.valid == self.container { format!("{}-bit", self.valid) } else { format!("{}-bit in {}", self.valid, self.container) };
        let khz = format!("{:.3}", self.rate as f64 / 1000.0).trim_end_matches('0').trim_end_matches('.').to_string();
        let ch = match self.channels {
            1 => "mono".to_string(),
            2 => "stereo".to_string(),
            n => format!("{n} ch"),
        };
        format!("{bits} / {khz} kHz / {ch}")
    }

    /// Bit-perfect candidates only: the file's own rate, an integer container with at least the file's bit
    /// depth (smaller samples are zero-padded, which is lossless). Mono may be duplicated to stereo.
    pub fn candidates(rate: u32, channels: u32, bits: u32) -> Vec<PcmFormat> {
        let mut containers = Vec::new();
        if bits <= 16 {
            containers.push((16, 16));
        }
        if bits <= 24 {
            containers.push((24, 24));
            containers.push((32, 24));
        }
        containers.push((32, 32));
        let mut chans = vec![channels];
        if channels == 1 {
            chans.push(2);
        }
        let mut out = Vec::new();
        for c in chans {
            for &(container, valid) in &containers {
                out.push(PcmFormat { rate, channels: c, container, valid });
            }
        }
        out
    }
}

pub fn default_device() -> Result<IMMDevice, AudioError> {
    unsafe {
        let en: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(|e| err("MMDeviceEnumerator", e))?;
        en.GetDefaultAudioEndpoint(eRender, eMultimedia).map_err(|e| err("GetDefaultAudioEndpoint", e))
    }
}

pub fn device_id(dev: &IMMDevice) -> String {
    unsafe {
        match dev.GetId() {
            Ok(p) => {
                let s = p.to_string().unwrap_or_default();
                CoTaskMemFree(Some(p.0 as *const _));
                s
            }
            Err(_) => String::new(),
        }
    }
}

pub fn friendly_name(dev: &IMMDevice) -> String {
    unsafe {
        let Ok(store) = dev.OpenPropertyStore(STGM_READ) else { return "Audio device".into() };
        let Ok(pv) = store.GetValue(&PKEY_Device_FriendlyName) else { return "Audio device".into() };
        match PropVariantToStringAlloc(&pv) {
            Ok(p) => {
                let s = PWSTR(p.0).to_string().unwrap_or_else(|_| "Audio device".into());
                CoTaskMemFree(Some(p.0 as *const _));
                s
            }
            Err(_) => "Audio device".into(),
        }
    }
}

/// Endpoint (device) volume. On DACs with a hardware volume control this is applied in the DAC, so an
/// exclusive stream stays bit-perfect.
pub struct EndpointVolume {
    vol: IAudioEndpointVolume,
    pub hardware: bool,
}

impl EndpointVolume {
    pub fn new(dev: &IMMDevice) -> Option<Self> {
        unsafe {
            let vol: IAudioEndpointVolume = dev.Activate(CLSCTX_ALL, None).ok()?;
            let hardware = vol.QueryHardwareSupport().map(|m| m & 1 != 0).unwrap_or(false);
            Some(Self { vol, hardware })
        }
    }
    pub fn level(&self) -> f32 {
        unsafe { self.vol.GetMasterVolumeLevelScalar().unwrap_or(1.0) }
    }
    pub fn set_level(&self, v: f32) {
        unsafe {
            let _ = self.vol.SetMasterVolumeLevelScalar(v.clamp(0.0, 1.0), &GUID::zeroed());
        }
    }
    pub fn muted(&self) -> bool {
        unsafe { self.vol.GetMute().map(|b| b.as_bool()).unwrap_or(false) }
    }
    pub fn set_muted(&self, m: bool) {
        unsafe {
            let _ = self.vol.SetMute(m, &GUID::zeroed());
        }
    }
}

/// An open exclusive-mode stream on the default device.
pub struct Session {
    pub client: IAudioClient,
    pub render: IAudioRenderClient,
    pub event: HANDLE,
    pub format: PcmFormat,
    pub buffer_frames: u32,
    pub device_name: String,
    pub volume: Option<EndpointVolume>,
}

impl Drop for Session {
    fn drop(&mut self) {
        unsafe {
            let _ = self.client.Stop();
            let _ = CloseHandle(self.event);
        }
    }
}

const PERIOD_HNS: i64 = 400_000; // 40 ms: comfortably above scheduling jitter

impl Session {
    pub fn open(candidates: &[PcmFormat]) -> Result<Session, AudioError> {
        let dev = default_device()?;
        unsafe {
            let activate = || -> Result<IAudioClient, AudioError> { dev.Activate::<IAudioClient>(CLSCTX_ALL, None).map_err(|e| err("IMMDevice.Activate(IAudioClient)", e)) };
            let mut client = activate()?;
            let (mut def, mut min) = (0i64, 0i64);
            client.GetDevicePeriod(Some(&mut def), Some(&mut min)).map_err(|e| err("GetDevicePeriod", e))?;
            let period = min.max(PERIOD_HNS);
            let mut last = AUDCLNT_E_UNSUPPORTED_FORMAT;
            for f in candidates {
                let wfx = f.wave_format();
                let pf = &wfx as *const WAVEFORMATEXTENSIBLE as *const WAVEFORMATEX;
                let hr = client.IsFormatSupported(AUDCLNT_SHAREMODE_EXCLUSIVE, pf, None);
                if hr == AUDCLNT_E_DEVICE_IN_USE || hr == AUDCLNT_E_EXCLUSIVE_MODE_NOT_ALLOWED {
                    return Err(AudioError { hr, message: describe(hr) });
                }
                if hr.is_err() || hr.0 != 0 {
                    last = if hr.is_err() { hr } else { AUDCLNT_E_UNSUPPORTED_FORMAT };
                    continue;
                }
                let mut p = period;
                let init = |c: &IAudioClient, p: i64| c.Initialize(AUDCLNT_SHAREMODE_EXCLUSIVE, AUDCLNT_STREAMFLAGS_EVENTCALLBACK, p, p, pf, None);
                let mut r = init(&client, p);
                if let Err(e) = &r {
                    if e.code() == AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED {
                        // Documented dance: ask for the aligned size, then re-create the client with that period.
                        let aligned = client.GetBufferSize().unwrap_or(0);
                        p = (10_000.0 * 1000.0 * aligned as f64 / f.rate as f64 + 0.5) as i64;
                        client = activate()?;
                        r = init(&client, p);
                    }
                }
                if let Err(e) = &r {
                    if (e.code() == AUDCLNT_E_INVALID_DEVICE_PERIOD || e.code() == AUDCLNT_E_BUFFER_SIZE_ERROR) && p != def {
                        client = activate()?;
                        r = init(&client, def);
                    }
                }
                match r {
                    Ok(()) => {
                        let event = CreateEventW(None, false, false, None).map_err(|e| err("CreateEvent", e))?;
                        client.SetEventHandle(event).map_err(|e| err("SetEventHandle", e))?;
                        let buffer_frames = client.GetBufferSize().map_err(|e| err("GetBufferSize", e))?;
                        let render: IAudioRenderClient = client.GetService().map_err(|e| err("GetService(IAudioRenderClient)", e))?;
                        return Ok(Session {
                            client,
                            render,
                            event,
                            format: *f,
                            buffer_frames,
                            device_name: friendly_name(&dev),
                            volume: EndpointVolume::new(&dev),
                        });
                    }
                    Err(e) => {
                        let hr = e.code();
                        if hr == AUDCLNT_E_DEVICE_IN_USE || hr == AUDCLNT_E_EXCLUSIVE_MODE_NOT_ALLOWED {
                            return Err(AudioError { hr, message: describe(hr) });
                        }
                        last = hr;
                        client = activate()?;
                    }
                }
            }
            Err(AudioError { hr: last, message: describe(last) })
        }
    }

    /// Fills one device period with `bytes` (exactly buffer_frames × block_align).
    pub fn write(&self, bytes: &[u8]) -> Result<(), AudioError> {
        unsafe {
            let p = self.render.GetBuffer(self.buffer_frames).map_err(|e| err("IAudioRenderClient.GetBuffer", e))?;
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), p, bytes.len());
            self.render.ReleaseBuffer(self.buffer_frames, 0).map_err(|e| err("IAudioRenderClient.ReleaseBuffer", e))
        }
    }

    pub fn start(&self) -> Result<(), AudioError> {
        unsafe { self.client.Start().map_err(|e| err("IAudioClient.Start", e)) }
    }
}

/// Integer-only conversion: MSB-aligned samples go into the container's top bytes (zero padding = lossless).
pub fn convert(src: &[i32], frames: usize, in_ch: usize, dst: &mut [u8], fmt: &PcmFormat) {
    let out_ch = fmt.channels as usize;
    let bps = fmt.bytes_per_sample();
    let dup = in_ch == 1 && out_ch == 2;
    let mut d = 0;
    for f in 0..frames {
        for c in 0..out_ch {
            let v = src[f * in_ch + if dup { 0 } else { c.min(in_ch - 1) }];
            let b = v.to_le_bytes();
            match bps {
                4 => dst[d..d + 4].copy_from_slice(&b),
                3 => dst[d..d + 3].copy_from_slice(&b[1..4]),
                _ => dst[d..d + 2].copy_from_slice(&b[2..4]),
            }
            d += bps;
        }
    }
}
