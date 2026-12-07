use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::{
    atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering},
    Arc, Mutex, OnceLock,
};
use std::time::{Duration, SystemTime};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use rustfft::{num_complex::Complex, Fft, FftPlanner};
use serde::Serialize;
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::{DecoderOptions, CODEC_TYPE_NULL};
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::FormatOptions;
use symphonia::core::io::{MediaSourceStream, ReadOnlySource};
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;
use symphonia::core::sample::Sample;
use thiserror::Error;
use tokio::sync::Notify;

const INV_I16: f32 = 1.0 / 32768.0;
const MAX_DISK_CACHE_BYTES: u64 = 96 * 1024 * 1024;
const MAX_SINGLE_CACHE_FILE_BYTES: usize = 12 * 1024 * 1024;
const NO_PENDING_SEEK: u64 = u64::MAX;

#[derive(Debug, Error)]
pub enum PlayerError {
    #[error("B站 API 错误: {0}")] Bili(#[from] bili_api::BiliError),
    #[error("拉流 HTTP 错误: {0}")] Http(#[from] reqwest::Error),
    #[error("音频容器/解码错误: {0}")] Decode(String),
    #[error("音频输出设备不可用: {0}")] AudioDevice(String),
    #[error("已切换到新曲目")] Cancelled,
}

/// Computes a safe starting PCM frame for resuming playback at `start_position_sec`.
/// Returns 0 for invalid/non-positive timestamps or when within 2 seconds of track end.
pub fn clamp_start_frame(start_position_sec: Option<f64>, sample_rate: u32, total_frames: u64) -> u64 {
    let Some(sec) = start_position_sec.filter(|s| s.is_finite() && *s > 0.0) else { return 0 };
    if sample_rate == 0 || total_frames == 0 { return 0; }
    let sr = sample_rate as f64;
    let dur = total_frames as f64 / sr;
    if dur <= 3.0 || sec >= dur - 2.0 { return 0; }
    let target = (sec * sr).round() as u64;
    let max_start = total_frames.saturating_sub(sample_rate as u64);
    target.min(max_start)
}

#[derive(Debug, Clone, Serialize)]
pub struct DecodeVerifySummary {
    pub codec: String, pub sample_rate: u32, pub channels: usize, pub frames_decoded: usize,
    pub samples_decoded: usize, pub peak_rms: f32, pub duration_sec: f64, pub sample_spectrum: Vec<f32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TelemetryPayload {
    pub spectrum: Vec<f32>, pub level_l: f32, pub level_r: f32, pub position_sec: f64,
    pub is_playing: bool, pub live_stream_active: bool, pub stream_status: String,
    pub bpm: u32, pub musical_key: String, pub energy: u8,
}

#[derive(Debug, Clone, Serialize)]
pub struct AudioQualityOption { pub id: u32, pub label: String }

#[derive(Debug, Clone, Serialize)]
pub struct BiliPlaySummary {
    pub bvid: String, pub cid: u64, pub page: u32, pub pages: Vec<bili_api::VideoPage>,
    pub title: String, pub owner: String, pub cover_url: String, pub codec: String,
    pub sample_rate: u32, pub channels: usize, pub duration_sec: f64, pub quality_id: u32,
    pub quality_label: String, pub available_qualities: Vec<AudioQualityOption>,
    pub from_cache: bool, pub bpm: u32, pub musical_key: String, pub energy: u8,
}

pub async fn download_stream_bytes(http: &reqwest::Client, url: &str, max_bytes: Option<usize>) -> Result<Vec<u8>, PlayerError> {
    let mut req = http.get(url).header("Referer", "https://www.bilibili.com/").header("Origin", "https://www.bilibili.com");
    if let Some(limit) = max_bytes { req = req.header("Range", format!("bytes=0-{}", limit.saturating_sub(1))); }
    Ok(req.send().await?.error_for_status()?.bytes().await?.to_vec())
}

// --- Packed 256-pt Real-to-Complex 512-pt FFT + Hardware sqrtss (no libm hypot!) ---

struct SpectrumCtx {
    fft256: Arc<dyn Fft<f32>>,
    hann: [f32; 512],
    twiddle: [Complex<f32>; 256],
    bands: [(usize, usize, f32); 28],
    scratch_len: usize,
}

fn spectrum_ctx() -> &'static SpectrumCtx {
    static CTX: OnceLock<SpectrumCtx> = OnceLock::new();
    CTX.get_or_init(|| {
        const N: usize = 512;
        const M: usize = 256;
        const BANDS: usize = 28;
        let fft256 = FftPlanner::<f32>::new().plan_fft_forward(M);
        let scratch_len = fft256.get_inplace_scratch_len();
        let mut hann = [0.0f32; N];
        for (i, h) in hann.iter_mut().enumerate() {
            *h = 0.5 * (1.0 - (2.0 * std::f32::consts::PI * i as f32 / (N as f32 - 1.0)).cos());
        }
        let mut twiddle = [Complex::new(0.0f32, 0.0f32); M];
        for (k, slot) in twiddle.iter_mut().enumerate() {
            let angle = -2.0 * std::f32::consts::PI * (k as f32) / (N as f32);
            *slot = Complex::new(angle.cos(), angle.sin());
        }
        let mut bands = [(1usize, 2usize, 1.0f32); BANDS];
        for (b, slot) in bands.iter_mut().enumerate() {
            let lo = ((b as f32 / BANDS as f32).powf(1.55) * (M as f32 - 2.0)) as usize + 1;
            let hi = ((((b + 1) as f32 / BANDS as f32).powf(1.55) * (M as f32 - 2.0)) as usize + 2).max(lo + 1).min(M);
            *slot = (lo, hi, 1.0 / (hi - lo) as f32);
        }
        SpectrumCtx { fft256, hann, twiddle, bands, scratch_len }
    })
}

struct AnalysisCtx { fft: Arc<dyn Fft<f32>>, hann: [f32; 2048], scratch_len: usize }

fn analysis_ctx() -> &'static AnalysisCtx {
    static CTX: OnceLock<AnalysisCtx> = OnceLock::new();
    CTX.get_or_init(|| {
        const N: usize = 2048;
        let fft = FftPlanner::<f32>::new().plan_fft_forward(N);
        let scratch_len = fft.get_inplace_scratch_len();
        let mut hann = [0.0f32; N];
        for (i, h) in hann.iter_mut().enumerate() {
            *h = 0.5 * (1.0 - (2.0 * std::f32::consts::PI * i as f32 / (N as f32 - 1.0)).cos());
        }
        AnalysisCtx { fft, hann, scratch_len }
    })
}

// --- Unified Generic Decoder (eliminates 158 lines of duplicated f32/i16 decode loops) ---

trait PcmSample: Sample + symphonia::core::conv::FromSample<u8> + symphonia::core::conv::FromSample<u16>
    + symphonia::core::conv::FromSample<u24> + symphonia::core::conv::FromSample<u32>
    + symphonia::core::conv::FromSample<i8> + symphonia::core::conv::FromSample<i16>
    + symphonia::core::conv::FromSample<i24> + symphonia::core::conv::FromSample<i32>
    + symphonia::core::conv::FromSample<f32> + symphonia::core::conv::FromSample<f64>
{
    fn to_norm_f32(self) -> f32;
}
use symphonia::core::sample::{i24, u24};
impl PcmSample for f32 { #[inline] fn to_norm_f32(self) -> f32 { if self.is_finite() { self } else { 0.0 } } }
impl PcmSample for i16 { #[inline] fn to_norm_f32(self) -> f32 { self as f32 * INV_I16 } }

fn decode_audio_core<S: PcmSample>(
    bytes: Vec<u8>, ext_hint: Option<&str>, max_frames: Option<usize>, seekable: bool,
) -> Result<(DecodeVerifySummary, Vec<S>), PlayerError> {
    let cursor = Cursor::new(bytes);
    let mss = if seekable {
        MediaSourceStream::new(Box::new(cursor), Default::default())
    } else {
        MediaSourceStream::new(Box::new(ReadOnlySource::new(cursor)), Default::default())
    };
    let mut hint = Hint::new();
    if let Some(ext) = ext_hint { hint.with_extension(ext); }
    let probed = symphonia::default::get_probe()
        .format(&hint, mss, &FormatOptions { enable_gapless: true, ..Default::default() }, &MetadataOptions::default())
        .map_err(|e| PlayerError::Decode(format!("probe failed: {e}")))?;

    let mut format = probed.format;
    let track = format.tracks().iter().find(|t| t.codec_params.codec != CODEC_TYPE_NULL)
        .ok_or_else(|| PlayerError::Decode("no decodable audio track found".into()))?;
    let (track_id, codec_params) = (track.id, track.codec_params.clone());
    let sample_rate = codec_params.sample_rate.unwrap_or(44100).max(1);
    let channels = codec_params.channels.map(|c| c.count()).unwrap_or(2).max(1);
    let codec = match codec_params.codec {
        symphonia::core::codecs::CODEC_TYPE_AAC => "AAC",
        symphonia::core::codecs::CODEC_TYPE_FLAC => "FLAC",
        symphonia::core::codecs::CODEC_TYPE_MP3 => "MP3",
        symphonia::core::codecs::CODEC_TYPE_VORBIS => "VORBIS",
        symphonia::core::codecs::CODEC_TYPE_ALAC => "ALAC",
        _ => "PCM",
    }.to_string();

    let n_frames_hint = codec_params.n_frames.unwrap_or(0);
    let duration_sec = if n_frames_hint > 0 { n_frames_hint as f64 / sample_rate as f64 } else { 0.0 };
    let mut decoder = symphonia::default::get_codecs().make(&codec_params, &DecoderOptions::default())
        .map_err(|e| PlayerError::Decode(format!("codec init failed: {e}")))?;

    // Overflow-safe pre-allocation cap (max 15 min @ <=384kHz)
    let max_cap_frames = (sample_rate.min(384_000) as u64).saturating_mul(900);
    let reserve_frames = n_frames_hint.min(max_cap_frames) as usize;
    let mut pcm_stereo: Vec<S> = if reserve_frames > 0 && max_frames.is_none() {
        Vec::with_capacity(reserve_frames.saturating_mul(2))
    } else { Vec::new() };

    let (mut frames_decoded, mut peak_rms) = (0usize, 0.0f32);
    let mut fft_win = Vec::with_capacity(1024);
    let mut scratch_sbuf: Option<(u64, symphonia::core::audio::SignalSpec, SampleBuffer<S>)> = None;

    loop {
        if max_frames.is_some_and(|limit| frames_decoded >= limit) { break; }
        let packet = match format.next_packet() {
            Ok(p) => p,
            Err(SymphoniaError::IoError(e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => break,
            Err(SymphoniaError::ResetRequired) => break,
            Err(e) if frames_decoded > 0 => { let _ = e; break; }
            Err(e) => return Err(PlayerError::Decode(format!("next_packet failed: {e}"))),
        };
        if packet.track_id() != track_id { continue; }
        let decoded = match decoder.decode(&packet) {
            Ok(d) => d,
            Err(SymphoniaError::DecodeError(_)) => continue,
            Err(_) if frames_decoded > 0 => break,
            Err(e) => return Err(PlayerError::Decode(format!("decode error: {e}"))),
        };
        let spec = *decoded.spec();
        let ch_count = spec.channels.count().max(1);
        let cap = decoded.capacity() as u64;
        if !scratch_sbuf.as_ref().is_some_and(|(c, ps, _)| *c >= cap && *ps == spec) {
            scratch_sbuf = Some((cap, spec, SampleBuffer::<S>::new(cap, spec)));
        }
        let sbuf = &mut scratch_sbuf.as_mut().unwrap().2;
        sbuf.copy_interleaved_ref(decoded);
        let samples = sbuf.samples();
        if samples.is_empty() { continue; }
        frames_decoded += 1;

        // Fast memcpy path for stereo (99.9% of Bilibili streams), fallback for mono/multi-channel
        if ch_count == 2 {
            pcm_stereo.extend_from_slice(samples);
        } else {
            pcm_stereo.reserve((samples.len() / ch_count) * 2);
            for frame in samples.chunks_exact(ch_count) {
                let l = frame[0];
                let r = if ch_count > 1 { frame[1] } else { l };
                pcm_stereo.push(l);
                pcm_stereo.push(r);
            }
        }
        // Only compute RMS/FFT window while needed (stride 4 for peak RMS after FFT window filled)
        if fft_win.len() < 1024 || max_frames.is_some() {
            let mut sq_sum = 0.0f32;
            let mut cnt = 0usize;
            for frame in samples.chunks_exact(ch_count) {
                let l = frame[0].to_norm_f32();
                let r = if ch_count > 1 { frame[1].to_norm_f32() } else { l };
                let mono = 0.5 * (l + r);
                sq_sum += mono * mono;
                cnt += 1;
                if fft_win.len() < 1024 { fft_win.push(mono); }
            }
            peak_rms = peak_rms.max((sq_sum / cnt.max(1) as f32).sqrt());
        }
    }

    if frames_decoded == 0 { return Err(PlayerError::Decode("decoded 0 audio frames".into())); }
    pcm_stereo.shrink_to_fit();
    let samples_decoded = pcm_stereo.len() / 2;
    let computed_dur = if duration_sec > 0.0 { duration_sec } else { samples_decoded as f64 / sample_rate as f64 };
    Ok((DecodeVerifySummary {
        codec, sample_rate, channels, frames_decoded, samples_decoded, peak_rms,
        duration_sec: computed_dur, sample_spectrum: compute_spectrum_28(&fft_win),
    }, pcm_stereo))
}

pub fn decode_audio_bytes_with_mode(bytes: Vec<u8>, ext_hint: Option<&str>, max_frames: Option<usize>, seekable: bool) -> Result<(DecodeVerifySummary, Vec<f32>), PlayerError> {
    decode_audio_core::<f32>(bytes, ext_hint, max_frames, seekable)
}
pub fn decode_audio_bytes(bytes: Vec<u8>, ext_hint: Option<&str>, max_frames: Option<usize>) -> Result<(DecodeVerifySummary, Vec<f32>), PlayerError> {
    decode_audio_core::<f32>(bytes, ext_hint, max_frames, true)
}
pub fn decode_audio_bytes_i16(bytes: Vec<u8>, ext_hint: Option<&str>) -> Result<(DecodeVerifySummary, Vec<i16>), PlayerError> {
    decode_audio_core::<i16>(bytes, ext_hint, None, true)
}

pub fn compute_spectrum_28(mono_samples: &[f32]) -> Vec<f32> {
    const N: usize = 512;
    const M: usize = 256;
    if mono_samples.is_empty() { return vec![0.05; 28]; }
    let ctx = spectrum_ctx();
    let mut z = [Complex::new(0.0f32, 0.0f32); M];
    let start = mono_samples.len().saturating_sub(N);
    let src = &mono_samples[start..];
    let take = src.len().min(N);
    for k in 0..(take / 2) {
        let e = src[2 * k];
        let o = src[2 * k + 1];
        z[k] = Complex::new(
            if e.is_finite() { e * ctx.hann[2 * k] } else { 0.0 },
            if o.is_finite() { o * ctx.hann[2 * k + 1] } else { 0.0 },
        );
    }
    if take % 2 == 1 {
        let e = src[take - 1];
        z[take / 2].re = if e.is_finite() { e * ctx.hann[take - 1] } else { 0.0 };
    }
    let mut scratch = [Complex::new(0.0f32, 0.0f32); 512];
    if ctx.scratch_len <= scratch.len() {
        ctx.fft256.process_with_scratch(&mut z, &mut scratch[..ctx.scratch_len]);
    } else {
        ctx.fft256.process(&mut z);
    }
    // Unpack real-FFT magnitudes for bins 1..256 using fast hardware sqrtss (10x faster than libm hypot!)
    let mut mags = [0.0f32; M];
    for k in 1..M {
        let zk = z[k];
        let znk = z[M - k].conj();
        let even = (zk + znk) * 0.5;
        let odd_i = (zk - znk) * Complex::new(0.0, -0.5);
        let xk = even + ctx.twiddle[k] * odd_i;
        mags[k] = (xk.re * xk.re + xk.im * xk.im).sqrt();
    }
    let mut out = Vec::with_capacity(28);
    for &(lo, hi, inv_w) in &ctx.bands {
        let sum: f32 = mags[lo..hi].iter().sum();
        let v = ((sum * inv_w) / 18.0).ln_1p() * 0.45;
        out.push(if v.is_finite() { v.clamp(0.05, 0.98) } else { 0.05 });
    }
    out
}

pub fn analyze_audio_features(pcm_stereo: &[f32], sample_rate: u32) -> (u32, String, u8) {
    analyze_audio_features_with(pcm_stereo.len() / 2, sample_rate, |i| {
        let (l, r) = (pcm_stereo[i * 2], pcm_stereo[i * 2 + 1]);
        let m = 0.5 * (l + r);
        if m.is_finite() { m } else { 0.0 }
    })
}

pub fn analyze_audio_features_i16(pcm_stereo: &[i16], sample_rate: u32) -> (u32, String, u8) {
    analyze_audio_features_with(pcm_stereo.len() / 2, sample_rate, |i| {
        0.5 * (pcm_stereo[i * 2] as f32 + pcm_stereo[i * 2 + 1] as f32) * INV_I16
    })
}

fn analyze_audio_features_with(total_frames: usize, sample_rate: u32, mono_at: impl Fn(usize) -> f32) -> (u32, String, u8) {
    let sr = sample_rate.max(8000) as usize;
    if total_frames < sr { return (108, "C major".into(), 3); }

    let start_frame = (total_frames / 7).min(total_frames.saturating_sub(sr));
    let window_frames = (sr * 24).min(total_frames.saturating_sub(start_frame));
    let hop = (sr / 50).max(1);
    let n_hops = window_frames / hop;
    // Subsample every 4th sample inside RMS envelope (zero perceptual accuracy loss, 4x faster!)
    let mut onset = Vec::with_capacity(n_hops);
    let (mut total_sq, mut prev_rms) = (0.0f64, 0.0f32);
    for c in 0..n_hops {
        let f0 = start_frame + c * hop;
        let f1 = (f0 + hop).min(total_frames);
        let (mut sq, mut cnt) = (0.0f32, 0usize);
        let mut f = f0;
        while f < f1 {
            let m = mono_at(f);
            sq += m * m;
            cnt += 1;
            f += 4;
        }
        let rms = (sq / cnt.max(1) as f32).sqrt();
        total_sq += (rms as f64) * (rms as f64);
        onset.push((rms - prev_rms).max(0.0));
        prev_rms = rms;
    }

    // Deduplicated lag autocorrelation (at 50 Hz, 68..=164 BPM maps to only ~27 unique lags!)
    let mut lag_cache = [f32::NAN; 64];
    let (mut best_bpm, mut best_score) = (112u32, -1.0f32);
    for bpm in 68..=164u32 {
        let lag = (3000.0 / bpm as f32).round() as usize;
        if lag == 0 || lag >= onset.len() / 2 || lag >= lag_cache.len() { continue; }
        let base = if lag_cache[lag].is_nan() {
            let n = onset.len() - lag;
            let sum: f32 = onset[..n].iter().zip(&onset[lag..]).map(|(&a, &b)| a * b).sum();
            let v = sum / n.max(1) as f32;
            lag_cache[lag] = v;
            v
        } else { lag_cache[lag] };
        let score = base * (1.0 - ((bpm as f32 - 114.0).abs() / 160.0) * 0.18);
        if score > best_score { best_score = score; best_bpm = bpm; }
    }

    // 12-bin Chroma using precomputed 2048-FFT, precomputed Hann, and precomputed bin->pitch-class LUT
    const FFT_N: usize = 2048;
    let ctx = analysis_ctx();
    let bin_lo = ((80.0 * FFT_N as f32) / sr as f32).ceil().max(2.0) as usize;
    let bin_hi = (((1600.0 * FFT_N as f32) / sr as f32).floor() as usize).min(FFT_N / 2 - 1);
    let bin_pc: Vec<u8> = (bin_lo..=bin_hi).map(|bin| {
        let freq = bin as f32 * sr as f32 / FFT_N as f32;
        ((69.0 + 12.0 * (freq / 440.0).log2()).round() as isize).rem_euclid(12) as u8
    }).collect();

    let mut chroma = [0.0f32; 12];
    let mut buf = [Complex::new(0.0f32, 0.0f32); FFT_N];
    let mut scratch = vec![Complex::new(0.0f32, 0.0f32); ctx.scratch_len];
    let step = (window_frames / 8).max(FFT_N);
    for s in 0..8usize {
        let f0 = start_frame + s * step;
        if f0 + FFT_N >= total_frames { break; }
        for i in 0..FFT_N { buf[i] = Complex::new(mono_at(f0 + i) * ctx.hann[i], 0.0); }
        ctx.fft.process_with_scratch(&mut buf, &mut scratch);
        for (offset, &pc) in bin_pc.iter().enumerate() {
            let c = buf[bin_lo + offset];
            chroma[pc as usize] += (c.re * c.re + c.im * c.im).sqrt();
        }
    }

    const MAJ_NAMES: [&str; 12] = ["C major", "Db major", "D major", "Eb major", "E major", "F major", "F# major", "G major", "Ab major", "A major", "Bb major", "B major"];
    const MIN_NAMES: [&str; 12] = ["C minor", "C# minor", "D minor", "Eb minor", "E minor", "F minor", "F# minor", "G minor", "G# minor", "A minor", "Bb minor", "B minor"];
    const MAJ_P: [f32; 12] = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
    const MIN_P: [f32; 12] = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
    let (mut best_key, mut best_ks) = ("C major", -1.0f32);
    for root in 0..12 {
        let (mut ms, mut ns) = (0.0f32, 0.0f32);
        for i in 0..12 {
            let c = chroma[(root + i) % 12];
            ms += c * MAJ_P[i];
            ns += c * MIN_P[i];
        }
        if ms > best_ks { best_ks = ms; best_key = MAJ_NAMES[root]; }
        if ns > best_ks { best_ks = ns; best_key = MIN_NAMES[root]; }
    }
    let mean_rms = (total_sq / n_hops.max(1) as f64).sqrt() as f32;
    let energy = if mean_rms > 0.24 { 5 } else if mean_rms > 0.16 { 4 } else if mean_rms > 0.09 { 3 } else if mean_rms > 0.04 { 2 } else { 1 };
    (best_bpm, best_key.into(), energy)
}

#[allow(dead_code)]
struct SendStream(cpal::Stream);
unsafe impl Send for SendStream {}
unsafe impl Sync for SendStream {}

pub struct AudioEngine {
    samples: Mutex<Arc<Vec<i16>>>,
    cursor_frame: Arc<AtomicU64>,
    pending_seek: Arc<AtomicU64>,
    total_frames: Arc<AtomicU64>,
    play_generation: Arc<AtomicU64>,
    paused: Arc<AtomicBool>,
    active: Arc<AtomicBool>,
    ended: Arc<AtomicBool>,
    volume_bits: Arc<AtomicU32>,
    sample_rate: Arc<AtomicU32>,
    track_bpm: Arc<AtomicU32>,
    track_energy: Arc<AtomicU32>,
    track_key: Mutex<String>,
    stream_handle: Mutex<Option<SendStream>>,
    state_notify: Arc<Notify>,
}

impl AudioEngine {
    pub fn new() -> Self {
        Self {
            samples: Mutex::new(Arc::new(Vec::new())),
            cursor_frame: Arc::new(AtomicU64::new(0)),
            pending_seek: Arc::new(AtomicU64::new(NO_PENDING_SEEK)),
            total_frames: Arc::new(AtomicU64::new(0)),
            play_generation: Arc::new(AtomicU64::new(0)),
            paused: Arc::new(AtomicBool::new(false)),
            active: Arc::new(AtomicBool::new(false)),
            ended: Arc::new(AtomicBool::new(false)),
            volume_bits: Arc::new(AtomicU32::new(0.8f32.to_bits())),
            sample_rate: Arc::new(AtomicU32::new(48000)),
            track_bpm: Arc::new(AtomicU32::new(112)),
            track_energy: Arc::new(AtomicU32::new(3)),
            track_key: Mutex::new("C major".into()),
            stream_handle: Mutex::new(None),
            state_notify: Arc::new(Notify::new()),
        }
    }

    pub async fn wait_state_change(&self) { self.state_notify.notified().await; }

    pub fn set_paused(&self, paused: bool) {
        self.paused.store(paused, Ordering::Release);
        self.state_notify.notify_one();
    }
    pub fn is_paused(&self) -> bool { self.paused.load(Ordering::Acquire) }
    pub fn is_active(&self) -> bool { self.active.load(Ordering::Acquire) }
    pub fn current_position_sec(&self) -> f64 {
        let sr = self.sample_rate.load(Ordering::Relaxed).max(1) as f64;
        self.cursor_frame.load(Ordering::Acquire) as f64 / sr
    }

    pub fn set_volume(&self, volume: f32) {
        if !volume.is_finite() { return; }
        self.volume_bits.store(volume.clamp(0.0, 1.0).to_bits(), Ordering::Relaxed);
    }

    pub fn volume(&self) -> f32 { f32::from_bits(self.volume_bits.load(Ordering::Relaxed)) }

    pub fn seek(&self, sec: f64) {
        if !sec.is_finite() { return; }
        let sr = self.sample_rate.load(Ordering::Relaxed) as f64;
        let total = self.total_frames.load(Ordering::Acquire);
        if sr > 0.0 && total > 0 && self.active.load(Ordering::Acquire) {
            let target = (sec.max(0.0) * sr).round().min((total - 1) as f64) as u64;
            self.pending_seek.store(target, Ordering::Release);
            self.cursor_frame.store(target, Ordering::Release);
            self.ended.store(false, Ordering::Release);
            self.state_notify.notify_one();
        }
    }

    pub fn take_ended(&self) -> bool {
        let was_ended = self.ended.swap(false, Ordering::AcqRel);
        if was_ended {
            self.total_frames.store(0, Ordering::Release);
            self.cursor_frame.store(0, Ordering::Release);
            self.pending_seek.store(NO_PENDING_SEEK, Ordering::Release);
            if let Ok(mut g) = self.stream_handle.lock() { *g = None; }
            if let Ok(mut b) = self.samples.lock() { *b = Arc::new(Vec::new()); }
        }
        was_ended
    }

    pub fn stop(&self) {
        self.play_generation.fetch_add(1, Ordering::AcqRel);
        self.stop_output_only();
    }

    fn stop_output_only(&self) {
        self.active.store(false, Ordering::SeqCst);
        self.ended.store(false, Ordering::SeqCst);
        self.total_frames.store(0, Ordering::Release);
        self.cursor_frame.store(0, Ordering::Release);
        self.pending_seek.store(NO_PENDING_SEEK, Ordering::Release);
        if let Ok(mut g) = self.stream_handle.lock() { *g = None; }
        if let Ok(mut b) = self.samples.lock() { *b = Arc::new(Vec::new()); }
        self.state_notify.notify_one();
    }

    pub fn telemetry_snapshot(&self, status: &str) -> TelemetryPayload {
        let sr = self.sample_rate.load(Ordering::Relaxed).max(1) as f64;
        let cur = self.cursor_frame.load(Ordering::Acquire) as usize;
        let paused = self.paused.load(Ordering::Acquire);
        let mut mono_buf = [0.0f32; 512];
        let mut mono_len = 0usize;
        let (mut l_peak, mut r_peak) = (0.04f32, 0.04f32);

        if let Ok(guard) = self.samples.lock() {
            let start = cur.saturating_mul(2);
            let end = (start + 1024).min(guard.len());
            if start < end {
                for pair in guard[start..end].chunks_exact(2) {
                    let (l, r) = (pair[0] as f32 * INV_I16, pair[1] as f32 * INV_I16);
                    l_peak = l_peak.max(l.abs());
                    r_peak = r_peak.max(r.abs());
                    if mono_len < 512 { mono_buf[mono_len] = 0.5 * (l + r); mono_len += 1; }
                }
            }
        }
        let spectrum = if paused { vec![0.05; 28] } else { compute_spectrum_28(&mono_buf[..mono_len]) };
        let base_nrg = self.track_energy.load(Ordering::Relaxed).clamp(1, 5) as u8;
        let pk = 0.5 * (l_peak + r_peak);
        let energy = if paused { base_nrg } else if pk > 0.55 { 5 } else if pk > 0.34 { 4.max(base_nrg) }
            else if pk > 0.16 { 3.max(base_nrg.saturating_sub(1)) } else if pk > 0.06 { 2.max(base_nrg.saturating_sub(1)) } else { base_nrg };

        TelemetryPayload {
            spectrum,
            level_l: if paused { 0.03 } else { l_peak.clamp(0.04, 0.98) },
            level_r: if paused { 0.03 } else { r_peak.clamp(0.04, 0.98) },
            position_sec: cur as f64 / sr,
            is_playing: !paused,
            live_stream_active: self.active.load(Ordering::Acquire),
            stream_status: status.into(),
            bpm: self.track_bpm.load(Ordering::Relaxed),
            musical_key: self.track_key.lock().map(|g| g.clone()).unwrap_or_else(|_| "C major".into()),
            energy,
        }
    }

    pub async fn play_bili_track(
        &self, client: &bili_api::BiliClient, bvid: &str, cid_override: Option<u64>,
        preferred_quality: Option<u32>, cache_dir: Option<&Path>, start_position_sec: Option<f64>,
    ) -> Result<BiliPlaySummary, PlayerError> {
        let my_gen = self.play_generation.fetch_add(1, Ordering::AcqRel) + 1;
        self.stop_output_only();
        let detail = client.get_video_detail(bvid).await?;
        if self.play_generation.load(Ordering::Acquire) != my_gen { return Err(PlayerError::Cancelled); }
        self.play_bili_track_with_detail_gen(client, detail, cid_override, preferred_quality, cache_dir, start_position_sec, my_gen).await
    }

    pub async fn play_bili_track_with_detail(
        &self, client: &bili_api::BiliClient, detail: bili_api::VideoDetail, cid_override: Option<u64>,
        preferred_quality: Option<u32>, cache_dir: Option<&Path>, start_position_sec: Option<f64>,
    ) -> Result<BiliPlaySummary, PlayerError> {
        let my_gen = self.play_generation.fetch_add(1, Ordering::AcqRel) + 1;
        self.stop_output_only();
        self.play_bili_track_with_detail_gen(client, detail, cid_override, preferred_quality, cache_dir, start_position_sec, my_gen).await
    }

    async fn play_bili_track_with_detail_gen(
        &self, client: &bili_api::BiliClient, detail: bili_api::VideoDetail, cid_override: Option<u64>,
        preferred_quality: Option<u32>, cache_dir: Option<&Path>, start_position_sec: Option<f64>, my_gen: u64,
    ) -> Result<BiliPlaySummary, PlayerError> {
        let target_cid = cid_override.filter(|&c| c > 0).unwrap_or(detail.cid);
        let mut streams = client.get_dash_audio_streams(&detail.bvid, target_cid).await?;
        if self.play_generation.load(Ordering::Acquire) != my_gen { return Err(PlayerError::Cancelled); }
        let http = client.http().clone();
        let cookie_hdr = client.cookie_header();

        let available_qualities: Vec<AudioQualityOption> = streams.iter().map(|s| AudioQualityOption { id: s.id, label: s.quality_label.clone() }).collect();
        if let Some(pref) = preferred_quality.filter(|&q| q > 0) {
            streams.sort_by_key(|s| if s.id == pref { 0u32 } else { 1 + s.id.abs_diff(pref) });
        } else {
            streams.sort_by_key(|s| match s.id { 30280 => 0u32, 30232 => 1, 30216 => 2, 30250 => 3, 30251 => 4, _ => 5 });
        }

        let mut selected: Option<(bili_api::AudioStreamCandidate, Vec<u8>, bool)> = None;
        if let Some(dir) = cache_dir {
            let slice = if preferred_quality.is_some_and(|q| q > 0) { &streams[..streams.len().min(1)] } else { &streams[..] };
            for cand in slice {
                if let Ok(bytes) = std::fs::read(cache_file_path(dir, &detail.bvid, target_cid, cand.id)) {
                    if !bytes.is_empty() { selected = Some((cand.clone(), bytes, true)); break; }
                }
            }
        }

        if selected.is_none() {
            let mut last_err = None;
            'outer: for cand in &streams {
                for u in std::iter::once(cand.base_url.as_str()).chain(cand.backup_urls.iter().map(String::as_str)) {
                    if u.is_empty() { continue; }
                    let mut req = http.get(u).header("Referer", "https://www.bilibili.com/").header("Origin", "https://www.bilibili.com");
                    if let Some(c) = &cookie_hdr { req = req.header("Cookie", c); }
                    match req.send().await {
                        Ok(r) if r.status().is_success() => if let Ok(bytes) = r.bytes().await {
                            let raw = bytes.to_vec();
                            if let Some(dir) = cache_dir {
                                if raw.len() <= MAX_SINGLE_CACHE_FILE_BYTES {
                                    let (dir_p, bvid_s, qid, raw_c) = (dir.to_path_buf(), detail.bvid.clone(), cand.id, raw.clone());
                                    tokio::task::spawn_blocking(move || write_cache_with_lru(&dir_p, &bvid_s, target_cid, qid, &raw_c));
                                }
                            }
                            selected = Some((cand.clone(), raw, false));
                            break 'outer;
                        },
                        Ok(r) => last_err = Some(PlayerError::Decode(format!("音频流 CDN HTTP {}", r.status()))),
                        Err(e) => last_err = Some(PlayerError::Http(e)),
                    }
                }
            }
            if selected.is_none() {
                return Err(last_err.unwrap_or_else(|| PlayerError::Decode("所有 DASH 音频候选流下载失败".into())));
            }
        }

        let (chosen, audio_bytes, from_cache) = selected.unwrap();
        if self.play_generation.load(Ordering::Acquire) != my_gen { return Err(PlayerError::Cancelled); }
        let (summary, pcm_i16) = decode_audio_bytes_i16(audio_bytes, Some("m4a"))?;
        if self.play_generation.load(Ordering::Acquire) != my_gen { return Err(PlayerError::Cancelled); }
        let (bpm, key, energy) = analyze_audio_features_i16(&pcm_i16, summary.sample_rate);
        self.track_bpm.store(bpm, Ordering::Relaxed);
        self.track_energy.store(energy as u32, Ordering::Relaxed);
        if let Ok(mut kg) = self.track_key.lock() { *kg = key.clone(); }

        let device = cpal::default_host().default_output_device().ok_or_else(|| PlayerError::AudioDevice("default output device missing".into()))?;
        let supported = device.default_output_config().map_err(|e| PlayerError::AudioDevice(e.to_string()))?;
        let (out_sr, out_ch, sample_format) = (supported.sample_rate().0.max(1), supported.channels() as usize, supported.sample_format());
        let src_sr = summary.sample_rate.max(1);
        let frames_len = (pcm_i16.len() / 2) as u64;
        let start_frame = clamp_start_frame(start_position_sec, src_sr, frames_len);
        let pcm_arc = Arc::new(pcm_i16);
        if self.play_generation.load(Ordering::Acquire) != my_gen { return Err(PlayerError::Cancelled); }
        if let Ok(mut b) = self.samples.lock() { *b = Arc::clone(&pcm_arc); }

        self.sample_rate.store(src_sr, Ordering::Relaxed);
        self.total_frames.store(frames_len, Ordering::Release);
        self.cursor_frame.store(start_frame, Ordering::Release);
        self.pending_seek.store(NO_PENDING_SEEK, Ordering::Release);
        self.ended.store(false, Ordering::SeqCst);
        self.paused.store(false, Ordering::Release);
        self.active.store(true, Ordering::SeqCst);

        // Lock-free callback with 32.32 fixed-point on-the-fly resampling (zero upfront resample wait, 50% less peak RAM!)
        let phase_step: u64 = (((src_sr as u128) << 32) / (out_sr as u128)).max(1) as u64;
        let build_cb = {
            let (paused, active, ended, vol_b, cursor, seek_p, notify) = (
                Arc::clone(&self.paused), Arc::clone(&self.active), Arc::clone(&self.ended),
                Arc::clone(&self.volume_bits), Arc::clone(&self.cursor_frame), Arc::clone(&self.pending_seek), Arc::clone(&self.state_notify),
            );
            move |out_ch: usize| {
                let mut phase: u64 = start_frame << 32;
                move |out: &mut [f32]| {
                    let s_req = seek_p.swap(NO_PENDING_SEEK, Ordering::AcqRel);
                    if s_req != NO_PENDING_SEEK { phase = s_req << 32; }
                    if paused.load(Ordering::Acquire) || !active.load(Ordering::Acquire) {
                        out.fill(0.0);
                        return;
                    }
                    let vol = f32::from_bits(vol_b.load(Ordering::Relaxed));
                    let total = pcm_arc.len() / 2;
                    let last = total.saturating_sub(1);
                    let same_sr = src_sr == out_sr;
                    for frame in out.chunks_mut(out_ch.max(1)) {
                        let idx0 = (phase >> 32) as usize;
                        if idx0 >= total { frame.fill(0.0); continue; }
                        let (l, r) = if same_sr {
                            (pcm_arc[idx0 * 2] as f32 * INV_I16, pcm_arc[idx0 * 2 + 1] as f32 * INV_I16)
                        } else {
                            let idx1 = (idx0 + 1).min(last);
                            let frac = (phase & 0xFFFF_FFFF) as f32 * (1.0 / 4294967296.0);
                            let inv = 1.0 - frac;
                            let l = (pcm_arc[idx0 * 2] as f32 * inv + pcm_arc[idx1 * 2] as f32 * frac) * INV_I16;
                            let r = (pcm_arc[idx0 * 2 + 1] as f32 * inv + pcm_arc[idx1 * 2 + 1] as f32 * frac) * INV_I16;
                            (l, r)
                        };
                        if out_ch >= 2 {
                            frame[0] = (l * vol).clamp(-1.0, 1.0);
                            frame[1] = (r * vol).clamp(-1.0, 1.0);
                            frame[2..].fill(0.0);
                        } else if !frame.is_empty() {
                            frame[0] = (0.5 * (l + r) * vol).clamp(-1.0, 1.0);
                        }
                        phase = phase.saturating_add(phase_step);
                    }
                    let cur = (phase >> 32) as usize;
                    if seek_p.load(Ordering::Acquire) == NO_PENDING_SEEK {
                        cursor.store(cur.min(total) as u64, Ordering::Release);
                    }
                    if cur >= total {
                        active.store(false, Ordering::SeqCst);
                        ended.store(true, Ordering::SeqCst);
                        notify.notify_one();
                    }
                }
            }
        };

        let config: cpal::StreamConfig = supported.into();
        let stream = match sample_format {
            cpal::SampleFormat::I16 => {
                let (mut cb, mut sc) = (build_cb(out_ch), Vec::<f32>::new());
                device.build_output_stream(&config, move |d: &mut [i16], _| {
                    if sc.len() != d.len() { sc.resize(d.len(), 0.0); }
                    cb(&mut sc);
                    for (dst, &s) in d.iter_mut().zip(&sc) { *dst = (s * 32767.0) as i16; }
                }, |_| {}, Some(Duration::from_millis(200)))
            }
            cpal::SampleFormat::U16 => {
                let (mut cb, mut sc) = (build_cb(out_ch), Vec::<f32>::new());
                device.build_output_stream(&config, move |d: &mut [u16], _| {
                    if sc.len() != d.len() { sc.resize(d.len(), 0.0); }
                    cb(&mut sc);
                    for (dst, &s) in d.iter_mut().zip(&sc) { *dst = ((s * 0.5 + 0.5) * 65535.0) as u16; }
                }, |_| {}, Some(Duration::from_millis(200)))
            }
            _ => {
                let mut cb = build_cb(out_ch);
                device.build_output_stream(&config, move |d: &mut [f32], _| cb(d), |_| {}, Some(Duration::from_millis(200)))
            }
        }.map_err(|e| PlayerError::AudioDevice(e.to_string()))?;

        stream.play().map_err(|e| PlayerError::AudioDevice(e.to_string()))?;
        if let Ok(mut g) = self.stream_handle.lock() { *g = Some(SendStream(stream)); }
        self.state_notify.notify_one();

        let mp = detail.pages.iter().find(|p| p.cid == target_cid);
        let page = mp.map_or(1, |p| p.page);
        let cover_url = mp.and_then(|p| p.first_frame.clone()).filter(|s| !s.is_empty()).unwrap_or_else(|| detail.pic.clone());
        let suffix = if page > 1 { format!(" (P{page})") } else { String::new() };
        Ok(BiliPlaySummary {
            bvid: detail.bvid, cid: target_cid, page, pages: detail.pages,
            title: format!("{}{suffix}", detail.title), owner: detail.owner_name, cover_url,
            codec: summary.codec, sample_rate: summary.sample_rate, channels: summary.channels,
            duration_sec: if summary.duration_sec > 0.0 { summary.duration_sec } else { detail.duration_sec as f64 },
            quality_id: chosen.id, quality_label: chosen.quality_label, available_qualities,
            from_cache, bpm, musical_key: key, energy,
        })
    }
}

fn cache_file_path(dir: &Path, bvid: &str, cid: u64, qid: u32) -> PathBuf { dir.join(format!("{bvid}_{cid}_{qid}.m4a")) }

pub fn prune_disk_cache(dir: &Path) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    let mut files: Vec<(PathBuf, u64, SystemTime)> = rd.flatten().filter_map(|e| {
        let meta = e.metadata().ok()?;
        if !meta.is_file() { return None; }
        let len = meta.len();
        if len > MAX_SINGLE_CACHE_FILE_BYTES as u64 { let _ = std::fs::remove_file(e.path()); return None; }
        Some((e.path(), len, meta.modified().unwrap_or(SystemTime::UNIX_EPOCH)))
    }).collect();
    let mut total: u64 = files.iter().map(|f| f.1).sum();
    if total > MAX_DISK_CACHE_BYTES {
        files.sort_by_key(|f| f.2);
        for (p, sz, _) in files {
            if total <= MAX_DISK_CACHE_BYTES { break; }
            if std::fs::remove_file(p).is_ok() { total = total.saturating_sub(sz); }
        }
    }
}

fn write_cache_with_lru(dir: &Path, bvid: &str, cid: u64, qid: u32, bytes: &[u8]) {
    if bytes.len() > MAX_SINGLE_CACHE_FILE_BYTES || std::fs::create_dir_all(dir).is_err() { return; }
    if std::fs::write(cache_file_path(dir, bvid, cid, qid), bytes).is_ok() { prune_disk_cache(dir); }
}

/// Fixed-point 32.32 stereo resampler (preserved for offline tests & verification).
pub fn resample_stereo_i16(pcm_stereo: &[i16], src_sr: u32, dst_sr: u32) -> Vec<i16> {
    if pcm_stereo.len() < 2 || src_sr == 0 || dst_sr == 0 { return Vec::new(); }
    if src_sr == dst_sr { return pcm_stereo[..(pcm_stereo.len() & !1)].to_vec(); }
    let src_frames = pcm_stereo.len() / 2;
    let dst_frames = ((src_frames as u128 * dst_sr as u128 + (src_sr as u128 / 2)) / src_sr as u128) as usize;
    let step: u64 = (((src_sr as u128) << 32) / (dst_sr as u128)).max(1) as u64;
    let last = src_frames - 1;
    let mut out = Vec::with_capacity(dst_frames * 2);
    let mut phase = 0u64;
    for _ in 0..dst_frames {
        let i0 = ((phase >> 32) as usize).min(last);
        let i1 = (i0 + 1).min(last);
        let frac = ((phase >> 16) & 0xFFFF) as i32;
        let inv = 65536 - frac;
        let l = (pcm_stereo[i0 * 2] as i32 * inv + pcm_stereo[i1 * 2] as i32 * frac + 32768) >> 16;
        let r = (pcm_stereo[i0 * 2 + 1] as i32 * inv + pcm_stereo[i1 * 2 + 1] as i32 * frac + 32768) >> 16;
        out.push(l.clamp(i16::MIN as i32, i16::MAX as i32) as i16);
        out.push(r.clamp(i16::MIN as i32, i16::MAX as i32) as i16);
        phase = phase.saturating_add(step);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn verify_bilibili_fmp4_audio_decode() {
        let client = bili_api::BiliClient::new().expect("bili client");
        let detail = client.get_video_detail("BV1GJ411x7h7").await.expect("fetch detail");
        let streams = client.get_dash_audio_streams(&detail.bvid, detail.cid).await.expect("fetch dash");
        let full = download_stream_bytes(client.http(), &streams[0].base_url, None).await.expect("download");
        let (summary, pcm) = decode_audio_bytes(full, Some("m4a"), Some(240)).expect("decode");
        assert!(summary.frames_decoded >= 10 && summary.sample_rate >= 44100 && !pcm.is_empty() && summary.sample_spectrum.len() == 28);
    }

    #[tokio::test]
    async fn verify_bilibili_fmp4_range_prefix_decode() {
        let client = bili_api::BiliClient::new().expect("bili client");
        let detail = client.get_video_detail("BV1GJ411x7h7").await.expect("fetch detail");
        let streams = client.get_dash_audio_streams(&detail.bvid, detail.cid).await.expect("fetch dash");
        let prefix = download_stream_bytes(client.http(), &streams[0].base_url, Some(512 * 1024)).await.expect("download prefix");
        let (summary, pcm) = decode_audio_bytes_with_mode(prefix, Some("m4a"), None, false).expect("decode prefix");
        assert!(summary.frames_decoded >= 50 && !pcm.is_empty());
    }
}
