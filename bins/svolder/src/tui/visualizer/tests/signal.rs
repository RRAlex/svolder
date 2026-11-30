// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use std::time::{Duration, Instant};

use svolder_host::analysis::{BANDS, WAVE_HALF, WAVE_LEN};
use svolder_host::{Analyser, Frame};

use crate::tui::visualizer::signal::{BARS, SCOPE_LEN, STALE, Signal, bar_centre_hz};

fn frame(band: u8, capture_ms: u64) -> Frame {
    Frame {
        capture_ms,
        left: [band; BANDS],
        right: [band; BANDS],
        levels: [0; 4],
        beat: false,
        bpm: None,
        phase: 0,
        wave: [0; WAVE_LEN],
    }
}

/// A frame whose only lit band is `band`.
fn one_band(band: usize, byte: u8, capture_ms: u64) -> Frame {
    let mut f = frame(0, capture_ms);
    f.left[band] = byte;
    f.right[band] = byte;
    f
}

fn with_wave(wave: impl Fn(usize) -> i8) -> Frame {
    let mut f = frame(0, 0);
    for ch in 0..2 {
        for i in 0..WAVE_HALF {
            f.wave[ch * WAVE_HALF + i] = wave(i);
        }
    }
    f
}

fn sine_frame(phase: f32) -> Frame {
    tone_frame(1000.0, 0.5, phase)
}

fn tone_frame(hz: f32, amplitude: f32, phase: f32) -> Frame {
    let mut analyser = Analyser::new(48_000);
    let samples: Vec<f32> = (0..24_000)
        .flat_map(|n| {
            let v = amplitude * (std::f32::consts::TAU * hz * n as f32 / 48_000.0 + phase).sin();
            [v, v]
        })
        .collect();
    analyser
        .push(&samples)
        .into_iter()
        .last()
        .expect("the capture holds frames")
}

#[test]
fn trigger_locks_a_sine_still() {
    let now = Instant::now();
    let mut a = Signal::new();
    a.fold(&sine_frame(0.0), true, now);
    let mut b = Signal::new();
    b.fold(&sine_frame(1.3), true, now);
    assert_eq!(a.scope(0).len(), SCOPE_LEN);
    assert!(
        a.scope(0).iter().any(|v| v.abs() > 0.3),
        "the trace is not flat"
    );
    for ch in 0..2 {
        for (x, y) in a.scope(ch).iter().zip(b.scope(ch)) {
            assert!((x - y).abs() < 0.05, "{x} vs {y}");
        }
    }
}

#[test]
fn trigger_locks_a_slow_rise_still() {
    let now = Instant::now();
    for (hz, amplitude) in [(60.0, 0.5), (100.0, 0.3), (200.0, 0.1)] {
        let mut a = Signal::new();
        a.fold(&tone_frame(hz, amplitude, 0.0), true, now);
        let mut b = Signal::new();
        b.fold(&tone_frame(hz, amplitude, 1.3), true, now);
        for ch in 0..2 {
            for (x, y) in a.scope(ch).iter().zip(b.scope(ch)) {
                assert!((x - y).abs() < 0.05, "{hz} Hz: {x} vs {y}");
            }
        }
    }
}

#[test]
fn a_rise_only_in_the_second_half_is_not_a_trigger() {
    let mut s = Signal::new();
    s.fold(
        &with_wave(|i| if i < 300 { -100 } else { 100 }),
        true,
        Instant::now(),
    );
    assert!((s.scope(0)[0] - (-100.0 / 127.0)).abs() < 1e-6);
}

#[test]
fn no_crossing_starts_at_zero() {
    let mut s = Signal::new();
    s.fold(&with_wave(|i| -100 + (i / 8) as i8), true, Instant::now());
    let scope = s.scope(0);
    assert_eq!(scope.len(), SCOPE_LEN);
    assert!((scope[0] - (-100.0 / 127.0)).abs() < 1e-6);
    assert!((scope[255] - ((-100 + 31) as f32 / 127.0)).abs() < 1e-6);
}

#[test]
fn stale_after_500_ms() {
    let now = Instant::now();
    let mut s = Signal::new();
    assert!(!s.fresh(now));
    s.fold(&frame(0, 0), false, now);
    assert!(s.fresh(now));
    assert!(s.fresh(now + STALE - Duration::from_millis(1)));
    assert!(!s.fresh(now + STALE));
    s.clear();
    assert!(!s.fresh(now));
}

#[test]
fn no_wave_means_has_wave_false() {
    let now = Instant::now();
    let mut s = Signal::new();
    assert!(!s.has_wave());
    s.fold(&with_wave(|_| 60), true, now);
    assert!(s.has_wave());
    s.fold(&with_wave(|_| 60), false, now);
    assert!(!s.has_wave());
    assert!(s.scope(0).iter().all(|v| *v == 0.0));
    assert_eq!(s.scope_history(0).count(), 0);
}

#[test]
fn scope_history_keeps_six_newest_first() {
    let now = Instant::now();
    let mut s = Signal::new();
    for level in 1..=8i8 {
        s.fold(&with_wave(|_| level * 10), true, now);
    }
    let first: Vec<f32> = s.scope_history(0).map(|trace| trace[0]).collect();
    assert_eq!(first.len(), 6);
    assert!((first[0] - 80.0 / 127.0).abs() < 1e-6);
    assert!((first[5] - 30.0 / 127.0).abs() < 1e-6);
}

#[test]
fn bars_hold_then_fall() {
    let now = Instant::now();
    let mut s = Signal::new();
    s.fold(&frame(255, 0), false, now);
    assert_eq!(s.bars()[3].peak, 1.0);
    // Silence from 100 ms on: the peak holds through 600 ms.
    for ms in (100..=600).step_by(100) {
        s.fold(&frame(0, ms), false, now);
        assert_eq!(s.bars()[3].peak, 1.0, "at {ms} ms");
        assert_eq!(s.bars()[3].level, 0.0);
    }
    s.fold(&frame(0, 700), false, now);
    assert!((s.bars()[3].peak - (1.0 - 0.035)).abs() < 1e-4);
    s.fold(&frame(0, 1600), false, now);
    assert!((s.bars()[3].peak - (1.0 - 0.35)).abs() < 1e-3);
    // A louder frame takes the peak at once.
    s.fold(&frame(255, 1700), false, now);
    assert_eq!(s.bars()[3].peak, 1.0);
}

#[test]
fn bars_cover_25hz_to_20khz() {
    let now = Instant::now();
    let centre = |band: usize| 20.0 * ((band as f32 + 0.5) / 24.0).exp2();
    assert!(centre(8) > 25.0 && centre(8) < 32.0);
    assert!(bar_centre_hz(0) > 25.0 && bar_centre_hz(0) < 32.0);
    assert!(bar_centre_hz(BARS - 1) > 15_000.0 && bar_centre_hz(BARS - 1) < 20_000.0);
    assert!((1..BARS).all(|i| bar_centre_hz(i) > bar_centre_hz(i - 1)));

    let mut s = Signal::new();
    s.fold(&one_band(8, 255, 0), false, now);
    let lit: Vec<usize> = (0..BARS).filter(|&i| s.bars()[i].level > 0.0).collect();
    assert_eq!(lit, vec![0]);
    s.fold(&one_band(BANDS - 3, 255, 33), false, now);
    assert!(s.bars()[BARS - 1].level > 0.0);
    // Under 25 Hz no bar listens.
    s.fold(&one_band(2, 255, 66), false, now);
    assert!(s.bars().iter().all(|b| b.level == 0.0));
}

#[test]
fn spectrum_is_the_power_mean_of_the_channels_by_column() {
    let now = Instant::now();
    let mut s = Signal::new();
    let mut f = frame(0, 0);
    f.left = [255; BANDS];
    f.right = [0; BANDS];
    s.fold(&f, false, now);
    let cols = s.spectrum(40);
    assert_eq!(cols.len(), 40);
    // Half the power is -3 dB, which the 72 dB scale puts at (72 - 3.01) / 72.
    let expected = (72.0 + 10.0 * 0.5f32.log10()) / 72.0;
    assert!((expected - 0.958).abs() < 1e-3);
    assert!(cols.iter().all(|v| (v - expected).abs() < 1e-4), "{cols:?}");
    // More columns than bands still fills every column.
    assert_eq!(s.spectrum(400).len(), 400);
    assert!(s.spectrum(400).iter().all(|v| *v > 0.0));
}

#[test]
fn equal_channels_read_their_own_byte() {
    let mut s = Signal::new();
    for byte in [1u8, 100, 200, 254, 255] {
        s.fold(&frame(byte, 0), false, Instant::now());
        let v = s.spectrum(8)[0];
        assert!((v - f32::from(byte) / 255.0).abs() < 1e-4, "{byte}: {v}");
    }
    s.fold(&frame(0, 0), false, Instant::now());
    assert_eq!(s.spectrum(8)[0], 0.0);
}

#[test]
fn unequal_channels_mix_by_power() {
    let mut s = Signal::new();
    let mut f = frame(0, 0);
    f.left = [200; BANDS];
    f.right = [100; BANDS];
    s.fold(&f, false, Instant::now());
    // 200 and 100 are -15.5 and -43.8 dB: the power mean is -18.5 dB, byte 189.
    let v = s.spectrum(8)[0];
    assert!((v - 189.0 / 255.0).abs() < 0.01, "{v}");
}

#[test]
fn waterfall_steps_one_per_frame_newest_first() {
    let now = Instant::now();
    let mut s = Signal::new();
    assert!(s.waterfall(4, 10).is_empty());
    for (i, byte) in [10u8, 200, 100].into_iter().enumerate() {
        s.fold(&frame(byte, i as u64 * 33), false, now);
    }
    let rows = s.waterfall(3, 10);
    assert_eq!(rows.len(), 3);
    assert_eq!(rows[0].len(), 3);
    assert!((rows[0][0] - 100.0 / 255.0).abs() < 1e-6);
    assert!((rows[1][0] - 200.0 / 255.0).abs() < 1e-6);
    assert!((rows[2][0] - 10.0 / 255.0).abs() < 1e-6);
    assert_eq!(s.waterfall(3, 1).len(), 1);
    assert_eq!(s.steps_seen(), 3);
}

#[test]
fn two_consecutive_frames_give_two_steps() {
    let now = Instant::now();
    let mut s = Signal::new();
    s.fold(&frame(40, 0), false, now);
    assert_eq!(s.steps_seen(), 1);
    s.fold(&frame(60, 33), false, now);
    assert_eq!(s.steps_seen(), 2);
    assert_eq!(s.waterfall(2, 10).len(), 2);
}

#[test]
fn waterfall_keeps_256_steps() {
    let now = Instant::now();
    let mut s = Signal::new();
    for i in 0..1200u64 {
        s.fold(&frame(40, i * 33), false, now);
    }
    assert_eq!(s.waterfall(2, 1000).len(), 256);
}
