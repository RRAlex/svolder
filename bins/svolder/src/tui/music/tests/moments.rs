// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use svolder_host::Frame;

use super::support::{Synth, with_beats, with_tempo};
use crate::tui::music::moments::{Moment, Moments};

/// Every moment the frames raise, with the index of the frame it landed on.
fn run(moments: &mut Moments, frames: &[Frame]) -> Vec<(usize, Moment)> {
    frames
        .iter()
        .enumerate()
        .filter_map(|(n, frame)| moments.fold(frame).map(|moment| (n, moment)))
        .collect()
}

/// 0.1 amplitude, the steady music of most tests.
const STEADY: &[(f32, f32)] = &[(440.0, 0.1)];

/// Quiet music, then `step_db` louder, played with a beat each 30 frames (60 BPM) from `offset`.
fn stepped(step_db: f32, offset: usize) -> (Vec<Frame>, usize) {
    let mut synth = Synth::new();
    let mut frames = synth.mono(10.0, &[(440.0, 0.0316)]);
    let step = frames.len();
    let loud = 0.0316 * 10f32.powf(step_db / 20.0);
    frames.extend(synth.mono(10.0, &[(440.0, loud)]));
    with_beats(&mut frames, 30, offset);
    (frames, step)
}

// Band bytes quantise at 72/255 dB, so an exact 6.0 dB step reads 5.93 and never fires: the
// steps used are 6.5 (fires) and 5.5 (does not).
#[test]
fn drop_after_quiet_8s() {
    // The step's condition holds for about 13 frames, fewer than a beat's 30: the Drop waits
    // for the next beat whatever the beat's phase.
    for offset in 0..30 {
        let (frames, step) = stepped(6.5, offset);
        let raised = run(&mut Moments::new(), &frames);
        assert_eq!(raised.len(), 1, "offset {offset}: {raised:?}");
        let (at, moment) = raised[0];
        assert_eq!(moment, Moment::Drop, "offset {offset}");
        assert!(
            at > step && at <= step + 70,
            "offset {offset}: landed at +{}",
            at - step
        );
        assert!(frames[at].beat, "offset {offset}: lands on a beat");
    }
}

#[test]
fn a_5_5_db_step_is_no_drop() {
    let (frames, _) = stepped(5.5, 0);
    let raised = run(&mut Moments::new(), &frames);
    assert!(raised.is_empty(), "{raised:?}");
}

#[test]
fn breakdown_fires() {
    let mut synth = Synth::new();
    let mut frames = synth.mono(10.0, &[(440.0, 0.3)]);
    let step = frames.len();
    // 12 dB under.
    frames.extend(synth.mono(10.0, &[(440.0, 0.075)]));
    with_tempo(&mut frames);
    let raised = run(&mut Moments::new(), &frames);
    assert_eq!(raised.len(), 1, "{raised:?}");
    let (at, moment) = raised[0];
    assert_eq!(moment, Moment::Breakdown);
    assert!(at > step && at <= step + 45, "landed at +{}", at - step);
}

#[test]
fn section_on_spectral_shift() {
    let mut synth = Synth::new();
    // Bass-heavy, then treble-heavy, at the same level.
    let mut frames = synth.mono(13.0, &[(100.0, 0.2)]);
    let step = frames.len();
    frames.extend(synth.mono(10.0, &[(4000.0, 0.2)]));
    with_tempo(&mut frames);
    let raised = run(&mut Moments::new(), &frames);
    assert_eq!(raised.len(), 1, "{raised:?}");
    let (at, moment) = raised[0];
    assert_eq!(moment, Moment::Section);
    assert!(at > step, "after the shift");
}

#[test]
fn hold_off_16_beats() {
    let mut synth = Synth::new();
    let mut frames = synth.silence(3.0);
    frames.extend(synth.mono(20.0, STEADY));
    // A beat each 10 frames (180 BPM): 16 beats are 160 frames, not the 240 of no tempo.
    with_beats(&mut frames, 10, 0);
    // The Start lands on a beat just after the music begins.
    let first = run(&mut Moments::new(), &frames);
    assert_eq!(first.len(), 1, "{first:?}");
    assert_eq!(first[0].1, Moment::Start);
    let started = first[0].0;
    assert!(frames[started].beat);
    // A new track straight after the Start is held for 16 beats, then lands on that beat.
    let mut moments = Moments::new();
    run_from(&mut moments, &frames, 0, started + 1);
    moments.track_changed();
    let again = run_from(&mut moments, &frames, started + 1, frames.len());
    assert_eq!(again, vec![(started + 160, Moment::NewTrack)]);
}

#[test]
fn hold_off_without_a_tempo_is_240_frames() {
    let mut synth = Synth::new();
    let mut frames = synth.silence(3.0);
    frames.extend(synth.mono(20.0, STEADY));
    let first = run(&mut Moments::new(), &frames);
    assert_eq!(first.len(), 1, "{first:?}");
    let started = first[0].0;
    let mut moments = Moments::new();
    run_from(&mut moments, &frames, 0, started + 1);
    moments.track_changed();
    let again = run_from(&mut moments, &frames, started + 1, frames.len());
    assert_eq!(again, vec![(started + 240, Moment::NewTrack)]);
}

#[test]
fn a_track_change_across_a_short_gap_still_raises_new_track() {
    let mut synth = Synth::new();
    let mut frames = synth.mono(10.0, STEADY);
    let changed = frames.len();
    frames.extend(synth.silence(2.0));
    frames.extend(synth.mono(10.0, STEADY));
    with_tempo(&mut frames);
    // The tracker raises no beat in the silence, so none comes before the 1 s mean goes silent.
    frames[changed..changed + 60]
        .iter_mut()
        .for_each(|frame| frame.beat = false);
    let mut moments = Moments::new();
    run_from(&mut moments, &frames, 0, changed);
    moments.track_changed();
    let raised = run_from(&mut moments, &frames, changed, frames.len());
    assert_eq!(raised.len(), 1, "{raised:?}");
    assert_eq!(raised[0].1, Moment::NewTrack);
    assert!(frames[raised[0].0].beat);
}

/// The moments of `frames[from..to]`, with their indices in `frames`.
fn run_from(
    moments: &mut Moments,
    frames: &[Frame],
    from: usize,
    to: usize,
) -> Vec<(usize, Moment)> {
    frames[from..to]
        .iter()
        .enumerate()
        .filter_map(|(n, frame)| moments.fold(frame).map(|moment| (from + n, moment)))
        .collect()
}

#[test]
fn silence_raises_nothing() {
    let mut synth = Synth::new();
    let mut frames = synth.silence(30.0);
    with_tempo(&mut frames);
    let mut moments = Moments::new();
    assert!(run(&mut moments, &frames).is_empty());
    // A track change over silence (a paused player) raises nothing either.
    moments.track_changed();
    let mut more = synth.silence(20.0);
    with_tempo(&mut more);
    assert!(run(&mut moments, &more).is_empty());
}

#[test]
fn start_after_silence() {
    let mut synth = Synth::new();
    let mut frames = synth.silence(3.0);
    let silent = frames.len();
    frames.extend(synth.mono(3.0, STEADY));
    // No tempo yet: the moment lands at once.
    let raised = run(&mut Moments::new(), &frames);
    assert_eq!(raised.len(), 1, "{raised:?}");
    assert_eq!(raised[0].1, Moment::Start);
    assert!(
        raised[0].0 >= silent && raised[0].0 < silent + 3,
        "{raised:?}"
    );
    // Under 2 s of silence is a gap in the music, not a start.
    let mut gap = synth.mono(3.0, STEADY);
    gap.extend(synth.silence(1.5));
    gap.extend(synth.mono(3.0, STEADY));
    assert!(run(&mut Moments::new(), &gap).is_empty());
}

#[test]
fn track_change_fires_new_track() {
    let mut synth = Synth::new();
    let frames = synth.mono(5.0, STEADY);
    let mut moments = Moments::new();
    assert!(run(&mut moments, &frames).is_empty());
    moments.track_changed();
    let more = synth.mono(1.0, STEADY);
    let raised = run(&mut moments, &more);
    assert_eq!(raised, vec![(0, Moment::NewTrack)]);
}

/// A Breakdown that the hold-off kept back does not outlive the silence after it: the music
/// that returns raises its own Start, not the old Breakdown.
#[test]
fn silence_drops_a_held_back_breakdown() {
    let mut synth = Synth::new();
    let mut frames = synth.silence(3.0);
    frames.extend(synth.mono(10.0, &[(440.0, 0.3)]));
    // 12 dB under, while the Start's 16 beats still hold moments back.
    frames.extend(synth.mono(3.0, &[(440.0, 0.075)]));
    frames.extend(synth.silence(3.0));
    let back = frames.len();
    frames.extend(synth.mono(6.0, &[(440.0, 0.3)]));
    with_beats(&mut frames, 30, 0);
    let raised = run(&mut Moments::new(), &frames);
    let moments: Vec<Moment> = raised.iter().map(|&(_, moment)| moment).collect();
    assert_eq!(moments, [Moment::Start, Moment::Start], "{raised:?}");
    assert!(raised[1].0 >= back, "{raised:?}");
}

/// A track change while a Drop waits for its beat raises the NewTrack instead.
#[test]
fn a_track_change_replaces_a_waiting_moment() {
    let (frames, step) = stepped(6.5, 0);
    let mut moments = Moments::new();
    let mut raised = run(&mut moments, &frames[..=step + 25]);
    moments.track_changed();
    raised.extend(
        frames[step + 26..]
            .iter()
            .enumerate()
            .filter_map(|(n, frame)| moments.fold(frame).map(|m| (step + 26 + n, m))),
    );
    let moments: Vec<Moment> = raised.iter().map(|&(_, moment)| moment).collect();
    assert_eq!(moments, [Moment::NewTrack], "{raised:?}");
}
