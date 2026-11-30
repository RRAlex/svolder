// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use super::support::{Synth, with_tempo};
use crate::tui::music::measures::{Measures, Readout};

/// The readout after folding every frame of 2 s of `left` and `right`.
fn read(left: &[(f32, f32)], right: &[(f32, f32)], with_wave: bool) -> Readout {
    let mut measures = Measures::new();
    for frame in Synth::new().play(2.0, left, right) {
        measures.fold(&frame, with_wave);
    }
    measures.readout()
}

#[test]
fn full_scale_1khz_sine_both_channels_reads_0_lufs() {
    let both = read(&[(1000.0, 1.0)], &[(1000.0, 1.0)], true);
    let m = both.lufs_m.expect("2 s fill the 400 ms window");
    assert!(m.abs() <= 1.0, "both channels: {m}");
    let one = read(&[(1000.0, 1.0)], &[], true);
    let m = one.lufs_m.expect("2 s fill the 400 ms window");
    assert!((m + 3.0).abs() <= 1.0, "one channel: {m}");
}

#[test]
fn crest_of_a_sine_is_3db() {
    let readout = read(&[(1000.0, 0.5)], &[(1000.0, 0.5)], true);
    assert!(
        (readout.crest_db - 3.0).abs() <= 0.5,
        "{}",
        readout.crest_db
    );
}

#[test]
fn tp_holds_3_s() {
    let mut synth = Synth::new();
    let mut measures = Measures::new();
    let mut fold = |frames: Vec<svolder_host::Frame>| {
        for frame in frames {
            measures.fold(&frame, true);
        }
    };
    // One loud frame, then 89 quiet ones: the 90 frames of 3 s still hold it.
    fold(synth.mono(1.0 / 30.0, &[(1000.0, 0.9)]));
    fold(synth.mono(89.0 / 30.0, &[(1000.0, 0.01)]));
    let held = measures.readout().tp_db;
    assert!(held > -1.5, "held: {held}");
    // The 90th quiet frame pushes it out.
    for frame in synth.mono(1.0 / 30.0, &[(1000.0, 0.01)]) {
        measures.fold(&frame, true);
    }
    let gone = measures.readout().tp_db;
    assert!(gone < -35.0, "gone: {gone}");
}

#[test]
fn corr_of_mono_is_1_of_inverted_is_minus_1() {
    let mono = read(&[(440.0, 0.5)], &[(440.0, 0.5)], true);
    let corr = mono.corr.expect("a wave was fed");
    assert!((corr - 1.0).abs() < 0.02, "mono: {corr}");
    let inverted = read(&[(440.0, 0.5)], &[(440.0, -0.5)], true);
    let corr = inverted.corr.expect("a wave was fed");
    assert!((corr + 1.0).abs() < 0.02, "inverted: {corr}");
}

#[test]
fn width_of_mono_is_0() {
    let mono = read(&[(440.0, 0.5)], &[(440.0, 0.5)], true);
    let width = mono.width_pct.expect("a wave was fed");
    assert!(width.abs() < 1.0, "{width}");
    let inverted = read(&[(440.0, 0.5)], &[(440.0, -0.5)], true);
    let width = inverted.width_pct.expect("a wave was fed");
    assert!((width - 100.0).abs() < 1.0, "{width}");
}

#[test]
fn centroid_of_a_1khz_sine_is_near_1khz() {
    let readout = read(&[(1000.0, 0.5)], &[(1000.0, 0.5)], true);
    let centroid = readout.centroid_hz.expect("there is sound");
    assert!((centroid - 1000.0).abs() <= 100.0, "{centroid}");
}

#[test]
fn no_wave_no_stereo_readings() {
    let readout = read(&[(440.0, 0.5)], &[(440.0, 0.5)], false);
    assert_eq!(readout.corr, None);
    assert_eq!(readout.width_pct, None);
    // What the bands and levels give is still there.
    assert!(readout.lufs_m.is_some());
    assert!(readout.rms_db[0] > -20.0);
}

#[test]
fn lufs_follows_the_k_weighting() {
    let lufs = |hz: f32| {
        read(&[(hz, 1.0)], &[(hz, 1.0)], true)
            .lufs_m
            .expect("2 s fill the 400 ms window")
    };
    let reference = lufs(1000.0);
    // The K curve gives +4.04 dB at 10 kHz against +0.70 dB at 1 kHz: 3.3 dB more.
    let high = lufs(10_000.0) - reference;
    assert!((high - 3.3).abs() <= 0.5, "10 kHz: {high}");
}

#[test]
fn balance_is_positive_when_the_right_is_louder() {
    let right = read(&[(440.0, 0.1)], &[(440.0, 0.4)], true);
    assert!(
        (right.balance_db - 12.0).abs() <= 1.0,
        "{}",
        right.balance_db
    );
    let left = read(&[(440.0, 0.4)], &[(440.0, 0.1)], true);
    assert!((left.balance_db + 12.0).abs() <= 1.0, "{}", left.balance_db);
}

/// The (beat in the bar, bar) after each beat frame of `frames`.
fn beats(
    measures: &mut Measures,
    frames: &[svolder_host::Frame],
) -> Vec<(Option<u8>, Option<u32>)> {
    let mut seen = Vec::new();
    for frame in frames {
        measures.fold(frame, false);
        if frame.beat {
            let readout = measures.readout();
            seen.push((readout.beat_in_bar, readout.bar));
        }
    }
    seen
}

#[test]
fn beats_count_in_fours_and_the_bar_resets() {
    let mut synth = Synth::new();
    let mut measures = Measures::new();
    let mut music = synth.mono(3.0, &[(440.0, 0.5)]);
    with_tempo(&mut music);
    let expected = [(1, 1), (2, 1), (3, 1), (4, 1), (1, 2), (2, 2)];
    let want = expected.map(|(b, bar)| (Some(b), Some(bar)));
    assert_eq!(beats(&mut measures, &music), want);
    // A track change starts the count again at the next beat.
    measures.track_changed();
    let mut more = synth.mono(1.0, &[(440.0, 0.5)]);
    with_tempo(&mut more);
    assert_eq!(
        beats(&mut measures, &more),
        [(Some(1), Some(1)), (Some(2), Some(1))]
    );
    // So do 2 s of silence; a shorter gap does not.
    let mut gap = synth.silence(1.0);
    gap.extend(synth.mono(1.0, &[(440.0, 0.5)]));
    with_tempo(&mut gap);
    // The tracker raises no beat in the silence.
    gap[..30].iter_mut().for_each(|frame| frame.beat = false);
    assert_eq!(
        beats(&mut measures, &gap),
        [(Some(3), Some(1)), (Some(4), Some(1))]
    );
    let mut long = synth.silence(2.0);
    long.extend(synth.mono(1.0, &[(440.0, 0.5)]));
    with_tempo(&mut long);
    long[..60].iter_mut().for_each(|frame| frame.beat = false);
    assert_eq!(beats(&mut measures, &long)[0], (Some(1), Some(1)));
}

#[test]
fn no_tempo_no_beat_in_the_bar() {
    let mut measures = Measures::new();
    let mut frames = Synth::new().mono(1.0, &[(440.0, 0.5)]);
    for frame in &mut frames {
        frame.beat = true;
        frame.bpm = None;
    }
    assert_eq!(beats(&mut measures, &frames).last(), Some(&(None, None)));
}
