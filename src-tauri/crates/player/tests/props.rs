use std::time::{Duration, SystemTime};
use player::{
    analyze_audio_features, analyze_audio_features_i16, clamp_start_frame, compute_spectrum_28,
    prune_disk_cache, resample_stereo_i16, AudioEngine,
};
use proptest::prelude::*;

fn arb_f32_weird() -> impl Strategy<Value = f32> {
    prop_oneof![
        -2.0f32..2.0,
        Just(0.0f32),
        Just(f32::NAN),
        Just(f32::INFINITY),
        Just(f32::NEG_INFINITY),
        Just(f32::MIN_POSITIVE * 0.5),
    ]
}

const VALID_KEYS: &[&str] = &[
    "C major", "Db major", "D major", "Eb major", "E major", "F major", "F# major", "G major", "Ab major", "A major", "Bb major", "B major",
    "C minor", "C# minor", "D minor", "Eb minor", "E minor", "F minor", "F# minor", "G minor", "G# minor", "A minor", "Bb minor", "B minor",
];

proptest! {
    #![proptest_config(ProptestConfig::with_cases(128))]

    /// Bug PL-1: compute_spectrum_28 ALWAYS returns 28 finite values in [0.05, 0.98], even on NaN/Inf/empty inputs.
    #[test]
    fn prop_pl1_spectrum_28_bounded(samples in prop::collection::vec(arb_f32_weird(), 0..768)) {
        let spec = compute_spectrum_28(&samples);
        prop_assert_eq!(spec.len(), 28);
        for &v in &spec {
            prop_assert!(v.is_finite() && (0.05..=0.98).contains(&v), "out-of-bounds spectrum bin: {v}");
        }
    }

    /// Bug PL-1: analyze_audio_features & analyze_audio_features_i16 always produce valid BPM, key, and energy.
    #[test]
    fn prop_pl1_audio_features_f32_valid(
        pcm in prop::collection::vec(arb_f32_weird(), 0..512),
        sr in prop_oneof![Just(0u32), Just(8000u32), Just(44100u32), Just(48000u32)],
    ) {
        let (bpm, key, energy) = analyze_audio_features(&pcm, sr);
        prop_assert!((68..=164).contains(&bpm), "invalid bpm: {bpm}");
        prop_assert!(VALID_KEYS.contains(&key.as_str()), "invalid key: {key}");
        prop_assert!((1..=5).contains(&energy), "invalid energy: {energy}");
    }

    #[test]
    fn prop_pl1_audio_features_i16_valid(
        pcm in prop::collection::vec(any::<i16>(), 0..512),
        sr in prop_oneof![Just(0u32), Just(22050u32), Just(48000u32)],
    ) {
        let (bpm, key, energy) = analyze_audio_features_i16(&pcm, sr);
        prop_assert!((68..=164).contains(&bpm));
        prop_assert!(VALID_KEYS.contains(&key.as_str()));
        prop_assert!((1..=5).contains(&energy));
    }

    /// Bugs PL-2 & PL-3: AudioEngine volume/seek/stop/take_ended remain finite and panic-free on arbitrary floats.
    #[test]
    fn prop_pl2_pl3_engine_volume_and_seek(vol in arb_f32_weird(), sec in prop_oneof![Just(f64::NAN), Just(f64::INFINITY), Just(f64::NEG_INFINITY), -100.0f64..1e7]) {
        let eng = AudioEngine::new();
        eng.set_volume(vol);
        let v = eng.volume();
        prop_assert!(v.is_finite() && (0.0..=1.0).contains(&v), "corrupted engine volume: {v}");
        eng.seek(sec);
        let snap = eng.telemetry_snapshot("ok");
        prop_assert_eq!(snap.spectrum.len(), 28);
        prop_assert!(snap.position_sec.is_finite() && snap.position_sec >= 0.0);
        prop_assert!(!eng.take_ended());
        eng.stop();
    }

    /// Fixed-point 32.32 stereo resampler: even length, exact identity at src_sr == dst_sr, zero-panic on edge cases.
    #[test]
    fn prop_resampler_invariants(
        pcm in prop::collection::vec(any::<i16>(), 0..256),
        src_sr in prop_oneof![Just(0u32), 8000u32..=96000],
        dst_sr in prop_oneof![Just(0u32), 8000u32..=96000],
    ) {
        let out = resample_stereo_i16(&pcm, src_sr, dst_sr);
        prop_assert_eq!(out.len() % 2, 0);
        if src_sr > 0 && src_sr == dst_sr && pcm.len() >= 2 {
            prop_assert_eq!(out.as_slice(), &pcm[..(pcm.len() & !1)]);
        }
    }

    /// Resume start_frame clamping: never overflows total_frames, resets near EOF or on NaN/negative inputs.
    #[test]
    fn prop_clamp_start_frame_bounds(
        sec in prop_oneof![Just(None), Just(Some(f64::NAN)), Just(Some(f64::INFINITY)), Just(Some(-10.0)), (0.0f64..600.0).prop_map(Some)],
        sr in prop_oneof![Just(0u32), Just(44100u32), Just(48000u32)],
        dur_sec in 0u64..=400,
    ) {
        let total = dur_sec.saturating_mul(sr as u64);
        let f = clamp_start_frame(sec, sr, total);
        prop_assert!(f <= total);
        if sr == 0 || dur_sec <= 3 {
            prop_assert_eq!(f, 0);
        } else if let Some(s) = sec {
            if !s.is_finite() || s <= 0.0 || s >= (dur_sec as f64) - 2.0 {
                prop_assert_eq!(f, 0);
            } else {
                prop_assert!(f <= total.saturating_sub(sr as u64));
            }
        } else {
            prop_assert_eq!(f, 0);
        }
    }
}

/// Bug PL-1: full FFT + autocorrelation + chroma pipeline on >1s buffer with injected NaN/Inf.
#[test]
fn prop_pl1_long_buffer_nan_inf_full_pipeline() {
    let mut pcm = vec![0.25f32; 18_000];
    pcm[100] = f32::NAN;
    pcm[500] = f32::INFINITY;
    pcm[1000] = f32::NEG_INFINITY;
    let (bpm, key, energy) = analyze_audio_features(&pcm, 8000);
    assert!((68..=164).contains(&bpm));
    assert!(VALID_KEYS.contains(&key.as_str()));
    assert!((1..=5).contains(&energy));

    let pcm_i16: Vec<i16> = (0..18_000).map(|i| ((i as f32 * 0.1).sin() * 16000.0) as i16).collect();
    let (bpm2, key2, energy2) = analyze_audio_features_i16(&pcm_i16, 8000);
    assert!((68..=164).contains(&bpm2));
    assert!(VALID_KEYS.contains(&key2.as_str()));
    assert!((1..=5).contains(&energy2));
}

/// LRU disk cache invariant: single files > 12 MB evicted immediately; total dir size <= 96 MB.
#[test]
fn prop_lru_disk_cache_budget() {
    let dir = std::env::temp_dir().join(format!("szx_cache_prop_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();

    // Oversized single file (12.5 MB) must be evicted while small file survives
    let oversized = dir.join("too_big.m4a");
    let small = dir.join("keep_me.m4a");
    std::fs::write(&oversized, vec![0u8; 13 * 1024 * 1024]).unwrap();
    std::fs::write(&small, vec![1u8; 4096]).unwrap();
    prune_disk_cache(&dir);
    assert!(!oversized.exists(), "oversized cache file was not pruned");
    assert!(small.exists(), "valid small cache file was wrongly deleted");

    // Populate > 96 MB with valid <12 MB files (9 x 11 MB = 99 MB) -> must prune down to <= 96 MB
    let chunk = vec![7u8; 11 * 1024 * 1024];
    for i in 0..9 {
        let f = dir.join(format!("lru_{i}.m4a"));
        std::fs::write(&f, &chunk).unwrap();
        let _ = filetime_touch(&f, i as u64);
    }
    prune_disk_cache(&dir);
    let total: u64 = std::fs::read_dir(&dir).unwrap().flatten().filter_map(|e| e.metadata().ok()).map(|m| m.len()).sum();
    assert!(total <= 96 * 1024 * 1024, "disk cache exceeded 96 MB budget: {total}");
    let _ = std::fs::remove_dir_all(&dir);
}

fn filetime_touch(p: &std::path::Path, secs_offset: u64) -> std::io::Result<()> {
    let f = std::fs::OpenOptions::new().write(true).open(p)?;
    f.set_modified(SystemTime::UNIX_EPOCH + Duration::from_secs(1_700_000_000 + secs_offset * 10))
}
