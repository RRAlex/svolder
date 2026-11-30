// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Frames from the daemon's own analyser, fed synthetic samples.

use std::f32::consts::TAU;

use svolder_host::{Analyser, Frame};

/// The sample rate the synthetic music is played at.
const RATE: u32 = 48_000;

/// One sine: frequency in Hz and amplitude (1.0 = full scale).
pub type Tone = (f32, f32);

/// An [`Analyser`] and the sample count so far, so the tones stay in phase between calls.
pub struct Synth {
    analyser: Analyser,
    at: usize,
}

impl Synth {
    pub fn new() -> Self {
        Self {
            analyser: Analyser::new(RATE),
            at: 0,
        }
    }

    /// The frames of `seconds` of the `left` tones and the `right` tones; silence for none.
    pub fn play(&mut self, seconds: f32, left: &[Tone], right: &[Tone]) -> Vec<Frame> {
        let samples = (seconds * RATE as f32).round() as usize;
        let value = |tones: &[Tone], n: usize| -> f32 {
            tones
                .iter()
                .map(|&(hz, amp)| {
                    amp * (TAU * ((hz as f64 * n as f64 / RATE as f64) % 1.0) as f32).sin()
                })
                .sum()
        };
        let mut interleaved = Vec::with_capacity(samples * 2);
        for n in self.at..self.at + samples {
            interleaved.push(value(left, n));
            interleaved.push(value(right, n));
        }
        self.at += samples;
        self.analyser.push(&interleaved)
    }

    /// The same tones on both channels.
    pub fn mono(&mut self, seconds: f32, tones: &[Tone]) -> Vec<Frame> {
        self.play(seconds, tones, tones)
    }

    /// Silence.
    pub fn silence(&mut self, seconds: f32) -> Vec<Frame> {
        self.play(seconds, &[], &[])
    }
}

/// Give every frame a 120 BPM tempo with a beat each 15 frames, as a tracker of a steady
/// track would.
pub fn with_tempo(frames: &mut [Frame]) {
    with_beats(frames, 15, 0);
}

/// Give every frame a tempo and a beat each `period` frames, the first at frame `offset`.
pub fn with_beats(frames: &mut [Frame], period: usize, offset: usize) {
    let bpm = (1800 / period) as u16;
    for (n, frame) in frames.iter_mut().enumerate() {
        frame.bpm = Some(bpm);
        frame.beat = n % period == offset % period;
    }
}
