// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The analysed frames folded into what the renderers read: scope traces, spectrum columns,
//! bars with held peaks and a waterfall history.

use std::collections::VecDeque;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use svolder_host::Frame;
use svolder_host::analysis::{BANDS, BYTE_FLOOR_DB, LOW_HZ, WAVE_HALF};

/// The samples of one scope trace.
pub const SCOPE_LEN: usize = 256;

/// How long without a frame before the signal is stale.
pub const STALE: Duration = Duration::from_millis(500);

/// How many bars the bar display has.
pub const BARS: usize = 26;

/// How long a bar's peak holds before it falls.
pub const HOLD: Duration = Duration::from_millis(600);

/// How fast a bar's peak falls once held, in full scales per second.
const FALL_PER_SECOND: f32 = 0.35;

/// How many earlier scope traces are kept.
const HISTORY: usize = 6;

/// How many waterfall steps are kept.
const STEPS_KEPT: usize = 256;

/// The lowest frequency a spectrum column or a bar covers, in Hz.
const BAR_LOW_HZ: f32 = 25.0;

/// The highest frequency a spectrum column or a bar covers, in Hz.
const HIGH_HZ: f32 = 20_000.0;

/// How far below zero a trace must go to arm the scope's trigger for the next rise through zero.
const TRIGGER_BELOW: f32 = -0.02;

/// One bar: the level now and the held peak, 0..1.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Bar {
    /// The bar's level.
    pub level: f32,
    /// The highest level lately, held and then falling.
    pub peak: f32,
}

type Trace = [f32; SCOPE_LEN];

/// What the Visualizer tab reads from the stream of frames.
pub struct Signal {
    last: Option<Instant>,
    last_capture_ms: Option<u64>,
    wave: bool,
    wave_offered: bool,
    scope: [Trace; 2],
    history: VecDeque<[Trace; 2]>,
    bands: [f32; BANDS],
    bars: [Bar; BARS],
    held_ms: [u64; BARS],
    pending: Option<[f32; BANDS]>,
    steps: VecDeque<[f32; BANDS]>,
}

impl Default for Signal {
    fn default() -> Signal {
        Signal::new()
    }
}

impl Signal {
    /// A signal that has seen no frame.
    pub fn new() -> Signal {
        Signal {
            last: None,
            last_capture_ms: None,
            wave: false,
            wave_offered: false,
            scope: [[0.0; SCOPE_LEN]; 2],
            history: VecDeque::new(),
            bands: [0.0; BANDS],
            bars: [Bar::default(); BARS],
            held_ms: [0; BARS],
            pending: None,
            steps: VecDeque::new(),
        }
    }

    /// Forget everything: no frame, flat traces, empty bars and waterfall.
    #[cfg(test)]
    pub fn clear(&mut self) {
        *self = Signal::new();
    }

    /// Take in `frame`, seen at `now`; `with_wave` says whether its wave is real (a daemon
    /// that does not send one leaves it zero).
    pub fn fold(&mut self, frame: &Frame, with_wave: bool, now: Instant) {
        self.last = Some(now);
        let dt_ms = self
            .last_capture_ms
            .map_or(0, |last| frame.capture_ms.saturating_sub(last));
        self.last_capture_ms = Some(frame.capture_ms);

        let powers = byte_powers();
        for (band, out) in self.bands.iter_mut().enumerate() {
            let power = (powers[usize::from(frame.left[band])]
                + powers[usize::from(frame.right[band])])
                / 2.0;
            *out = match power > 0.0 {
                true => ((10.0 * power.log10() - BYTE_FLOOR_DB) / -BYTE_FLOOR_DB).clamp(0.0, 1.0),
                false => 0.0,
            };
        }
        self.fold_bars(dt_ms);
        self.fold_step();

        self.wave = with_wave;
        if with_wave {
            let traces =
                [0, 1].map(|ch| trigger(&frame.wave[ch * WAVE_HALF..(ch + 1) * WAVE_HALF]));
            self.scope = traces;
            self.history.push_front(traces);
            self.history.truncate(HISTORY);
        } else {
            self.scope = [[0.0; SCOPE_LEN]; 2];
            self.history.clear();
        }
    }

    fn fold_bars(&mut self, dt_ms: u64) {
        for (i, bar) in self.bars.iter_mut().enumerate() {
            let (start, end) = band_span(bar_edge(i), bar_edge(i + 1));
            bar.level = self.bands[start..end]
                .iter()
                .fold(0.0, |m: f32, v| m.max(*v));
            if bar.level >= bar.peak {
                bar.peak = bar.level;
                self.held_ms[i] = 0;
                continue;
            }
            let before = self.held_ms[i];
            self.held_ms[i] = before + dt_ms;
            let hold_ms = HOLD.as_millis() as u64;
            let falling_ms = self.held_ms[i].saturating_sub(hold_ms.max(before));
            bar.peak = (bar.peak - FALL_PER_SECOND * falling_ms as f32 / 1000.0).max(bar.level);
        }
    }

    /// Fold every second frame into a waterfall step: the larger of the pair, band by band.
    fn fold_step(&mut self) {
        match self.pending.take() {
            Some(first) => {
                let mut step = self.bands;
                for (s, f) in step.iter_mut().zip(first) {
                    *s = s.max(f);
                }
                self.steps.push_front(step);
                self.steps.truncate(STEPS_KEPT);
            }
            None => self.pending = Some(self.bands),
        }
    }

    /// Whether a frame came in under [`STALE`] before `now`.
    pub fn fresh(&self, now: Instant) -> bool {
        self.last
            .is_some_and(|last| now.saturating_duration_since(last) < STALE)
    }

    /// Whether the traces are drawn: the last frame carried a real wave, or the daemon offers
    /// one (a frame without it draws flat traces, not the old-daemon message).
    pub fn has_wave(&self) -> bool {
        self.wave || self.wave_offered
    }

    /// Say whether the source offers the sample window, whichever frame came last.
    pub fn set_wave_offered(&mut self, offered: bool) {
        self.wave_offered = offered;
    }

    /// Channel `ch`'s trace (0 left, 1 right): [`SCOPE_LEN`] samples in -1..1, starting at the
    /// first rise through zero in the first half of the wave, or at its start without one.
    pub fn scope(&self, ch: usize) -> &[f32] {
        &self.scope[ch.min(1)]
    }

    /// Channel `ch`'s traces, the current one first, then up to five earlier ones.
    pub fn scope_history(&self, ch: usize) -> impl Iterator<Item = &[f32]> {
        let ch = ch.min(1);
        self.history.iter().map(move |traces| &traces[ch][..])
    }

    /// The spectrum in `cols` columns spaced evenly in log frequency over 20 Hz to 20 kHz, each
    /// the loudest band whose centre falls in it, 0..1.
    pub fn spectrum(&self, cols: usize) -> Vec<f32> {
        columns(&self.bands, cols)
    }

    /// The [`BARS`] bars.
    pub fn bars(&self) -> [Bar; BARS] {
        self.bars
    }

    /// The waterfall, newest step first, at most `steps` rows of `cols` columns each (as
    /// [`Signal::spectrum`]).
    pub fn waterfall(&self, cols: usize, steps: usize) -> Vec<Vec<f32>> {
        self.steps
            .iter()
            .take(steps)
            .map(|step| columns(step, cols))
            .collect()
    }
}

/// The frequency of bar edge `i`: the bars are spaced evenly in log frequency from 25 Hz to
/// 20 kHz.
fn bar_edge(i: usize) -> f32 {
    BAR_LOW_HZ * (HIGH_HZ / BAR_LOW_HZ).powf(i as f32 / BARS as f32)
}

/// The centre frequency of bar `i`, in Hz.
pub fn bar_centre_hz(i: usize) -> f32 {
    BAR_LOW_HZ * (HIGH_HZ / BAR_LOW_HZ).powf((i as f32 + 0.5) / BARS as f32)
}

/// The index of the first band whose centre is at or above `hz`.
fn first_band_from(hz: f32) -> usize {
    let at = (hz / LOW_HZ).log2() * 24.0 - 0.5;
    (at.ceil().max(0.0) as usize).min(BANDS)
}

/// The bands whose centres fall in `lo..hi` Hz as a range, or the one band nearest their
/// middle when none does, so a narrow slice still reads something.
fn band_span(lo: f32, hi: f32) -> (usize, usize) {
    let (start, end) = (first_band_from(lo), first_band_from(hi));
    if end > start {
        return (start, end);
    }
    let middle = ((lo * hi).sqrt() / LOW_HZ).log2() * 24.0 - 0.5;
    let nearest = (middle.round().max(0.0) as usize).min(BANDS - 1);
    (nearest, nearest + 1)
}

/// `bands` in `cols` log-spaced columns over 20 Hz to 20 kHz, each the loudest band in it.
fn columns(bands: &[f32; BANDS], cols: usize) -> Vec<f32> {
    let edge = |c: usize| LOW_HZ * (HIGH_HZ / LOW_HZ).powf(c as f32 / cols as f32);
    (0..cols)
        .map(|c| {
            let (start, end) = band_span(edge(c), edge(c + 1));
            bands[start..end].iter().fold(0.0, |m: f32, v| m.max(*v))
        })
        .collect()
}

/// The power (amplitude squared, 1.0 at full scale) each band byte stands for: the byte maps
/// [`BYTE_FLOOR_DB`] to 0 dB linearly, and 0 is silence.
fn byte_powers() -> &'static [f32; 256] {
    static POWERS: OnceLock<[f32; 256]> = OnceLock::new();
    POWERS.get_or_init(|| {
        std::array::from_fn(|byte| match byte {
            0 => 0.0,
            _ => 10f32.powf((byte as f32 / 255.0 * -BYTE_FLOOR_DB + BYTE_FLOOR_DB) / 10.0),
        })
    })
}

/// One channel's wave as a [`SCOPE_LEN`] trace in -1..1, starting where the wave first rises
/// through zero in its first half, once it has been below [`TRIGGER_BELOW`] (placed between
/// the two samples either side), else at its start.
fn trigger(wave: &[i8]) -> Trace {
    let sample = |i: usize| (f32::from(wave[i]) / 127.0).clamp(-1.0, 1.0);
    let mut armed = false;
    let crossing = (1..SCOPE_LEN)
        .find(|&i| {
            armed |= sample(i - 1) < TRIGGER_BELOW;
            armed && sample(i - 1) < 0.0 && sample(i) >= 0.0
        })
        .map(|i| {
            let (a, b) = (sample(i - 1), sample(i));
            (i - 1) as f32 + -a / (b - a)
        });
    let start = crossing.unwrap_or(0.0);
    let base = start.floor() as usize;
    let frac = start - base as f32;
    std::array::from_fn(|k| {
        let at = base + k;
        match at + 1 < wave.len() && frac > 0.0 {
            true => sample(at) + (sample(at + 1) - sample(at)) * frac,
            false => sample(at),
        }
    })
}
