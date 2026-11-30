// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The moments Auto changes mode on, found from the frames and the track changes alone.
//!
//! - Start: music after at least 2 s of silence (a second's RMS under -55 dBFS).
//! - NewTrack: [`Moments::track_changed`].
//! - Drop: the last second's mean level at least 6 dB above the mean of the 8 s before it.
//! - Breakdown: the last second's mean at least 8 dB under that mean, and above -55 dBFS.
//! - Section: the 12-band spectrum of the last 4 s differs from the 8 s before it by a mean
//!   absolute 5 dB or more, held for a second.
//!
//! A level is the power mean of both channels' RMS. No moment follows another within 16 beats
//! (8 s with no tempo), and with a tempo a moment lands on the next frame that has a beat.
//! Silence raises none. Drop, Breakdown and Section need the music to have played the whole of
//! what they compare, and each fires once until its condition has passed.

use svolder_host::Frame;
use svolder_host::analysis::{BANDS, BYTE_FLOOR_DB, FRAME_RATE, byte_amplitude};

use super::{SILENCE_DB, Tail, power_db};

/// The frames of a second.
const SECOND: usize = FRAME_RATE as usize;

/// The frames of silence, 2 s, a Start follows.
const START_SILENCE: u32 = 2 * FRAME_RATE;

/// The frames of the level a drop or breakdown is judged against: 8 s.
const BASELINE: usize = 8 * SECOND;

/// The dB a second's mean has to stand over the baseline for a Drop.
const DROP_DB: f32 = 6.0;

/// The dB a second's mean has to stand under the baseline for a Breakdown.
const BREAKDOWN_DB: f32 = 8.0;

/// The coarse bands of a Section's spectrum, each [`COARSE_WIDTH`] of the [`BANDS`].
const COARSE: usize = 12;

/// How many of the [`BANDS`] a coarse band spans.
const COARSE_WIDTH: usize = BANDS / COARSE;

/// The frames of a Section's recent spectrum: 4 s.
const RECENT: usize = 4 * SECOND;

/// The frames of a Section's earlier spectrum: the 8 s before the recent 4.
const EARLIER: usize = 8 * SECOND;

/// The mean absolute dB difference between the coarse spectra a Section needs.
const SECTION_DB: f32 = 5.0;

/// The frames a Section's difference has to hold: 1 s.
const SECTION_HOLD: u32 = FRAME_RATE;

/// The beats between two moments.
const HOLD_OFF_BEATS: u32 = 16;

/// The frames between two moments when there is no tempo: 8 s.
const HOLD_OFF_FRAMES: u32 = 8 * FRAME_RATE;

/// A point in the music Auto changes mode at.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Moment {
    /// Music begins after silence.
    Start,
    /// The track changed.
    NewTrack,
    /// The level jumps up.
    Drop,
    /// The level falls away.
    Breakdown,
    /// The spectrum shifts.
    Section,
}

/// Finds [`Moment`]s in a stream of frames.
#[derive(Debug, Clone)]
pub struct Moments {
    /// Each frame's mean power of both channels' RMS.
    levels: Tail<f32>,
    /// Each frame's power per coarse band (both channels' mean).
    spectra: Tail<[f32; COARSE]>,
    /// How many frames in a row the second's mean has been silent.
    silent: u32,
    /// How many frames in a row have not been silent.
    playing: u32,
    /// A moment waiting for the hold-off and the beat; silence drops a Start but keeps the rest.
    pending: Option<Moment>,
    /// How many frames in a row the spectra have differed enough.
    section_run: u32,
    /// Whether each of Drop, Breakdown and Section may fire: false from firing until the
    /// condition has passed.
    armed: [bool; 3],
    /// Whether any moment has fired, and the beats and frames since the last one.
    fired: bool,
    beats_since: u32,
    frames_since: u32,
}

impl Default for Moments {
    fn default() -> Self {
        Self::new()
    }
}

impl Moments {
    /// A finder that has seen no frame.
    pub fn new() -> Self {
        Self {
            levels: Tail::new(BASELINE + SECOND),
            spectra: Tail::new(RECENT + EARLIER),
            silent: 0,
            playing: 0,
            pending: None,
            section_run: 0,
            armed: [true; 3],
            fired: false,
            beats_since: 0,
            frames_since: 0,
        }
    }

    /// The track changed: a NewTrack follows once the hold-off allows, if there is music. It
    /// takes the place of a moment still waiting for its beat.
    pub fn track_changed(&mut self) {
        self.pending = Some(Moment::NewTrack);
    }

    /// Take the next frame; the moment it lands, if any.
    pub fn fold(&mut self, frame: &Frame) -> Option<Moment> {
        let rms = [0, 1].map(|c| byte_amplitude(frame.levels[c]));
        self.levels.push((rms[0] * rms[0] + rms[1] * rms[1]) / 2.0);
        self.spectra.push(coarse(frame));
        self.frames_since = self.frames_since.saturating_add(1);
        if frame.beat {
            self.beats_since = self.beats_since.saturating_add(1);
        }

        let silent = power_db(self.mean(0, SECOND)) < SILENCE_DB;
        let was_silent = self.silent;
        self.silent = if silent { self.silent + 1 } else { 0 };
        self.playing = if silent { 0 } else { self.playing + 1 };
        if silent {
            // Silence keeps only a waiting NewTrack: the music that returns raises its own.
            if self.pending != Some(Moment::NewTrack) {
                self.pending = None;
            }
            self.section_run = 0;
            return None;
        }
        if was_silent >= START_SILENCE {
            self.pending.get_or_insert(Moment::Start);
        }
        let shown = self.level_or_section();
        if let (None, Some((n, moment))) = (self.pending, shown) {
            self.armed[n] = false;
            self.pending = Some(moment);
        }

        let moment = self.pending.filter(|_| self.may_land(frame))?;
        self.pending = None;
        self.fired = true;
        self.beats_since = 0;
        self.frames_since = 0;
        Some(moment)
    }

    /// The mean power of the levels over `n` frames, ending `skip` frames before the newest.
    fn mean(&self, skip: usize, n: usize) -> f32 {
        let end = self.levels.len().saturating_sub(skip);
        let start = end.saturating_sub(n);
        if end == start {
            return 0.0;
        }
        let sum: f32 = self.levels.items.range(start..end).sum();
        sum / (end - start) as f32
    }

    /// The Drop, Breakdown or Section (with its index in `armed`) the frames show now and that
    /// may fire, if any. A condition that has passed arms its moment again.
    fn level_or_section(&mut self) -> Option<(usize, Moment)> {
        let (drop, breakdown) = if self.playing as usize >= BASELINE + SECOND {
            let now_db = power_db(self.mean(0, SECOND));
            let baseline_db = power_db(self.mean(SECOND, BASELINE));
            (
                now_db - baseline_db >= DROP_DB,
                baseline_db - now_db >= BREAKDOWN_DB,
            )
        } else {
            (false, false)
        };
        let section = self.section_holds();
        let conditions = [
            (drop, Moment::Drop),
            (breakdown, Moment::Breakdown),
            (section, Moment::Section),
        ];
        for (armed, (condition, _)) in self.armed.iter_mut().zip(conditions) {
            if !condition {
                *armed = true;
            }
        }
        conditions
            .into_iter()
            .enumerate()
            .find(|&(n, (condition, _))| condition && self.armed[n])
            .map(|(n, (_, moment))| (n, moment))
    }

    /// Whether the spectrum of the last 4 s has differed from the 8 s before for a second.
    fn section_holds(&mut self) -> bool {
        let differs =
            self.playing as usize >= RECENT + EARLIER && self.spectral_difference() >= SECTION_DB;
        self.section_run = if differs { self.section_run + 1 } else { 0 };
        self.section_run >= SECTION_HOLD
    }

    /// The mean absolute dB difference between the coarse spectrum of the newest 4 s and that of
    /// the 8 s before.
    fn spectral_difference(&self) -> f32 {
        let (mut recent, mut earlier) = ([0.0f32; COARSE], [0.0f32; COARSE]);
        let held = self.spectra.len();
        for (n, spectrum) in self.spectra.items.iter().enumerate() {
            let (sums, count) = if n + RECENT >= held {
                (&mut recent, RECENT)
            } else {
                (&mut earlier, held - RECENT)
            };
            for (sum, power) in sums.iter_mut().zip(spectrum) {
                *sum += power / count as f32;
            }
        }
        let floor = 10f32.powf(BYTE_FLOOR_DB / 10.0);
        recent
            .iter()
            .zip(earlier)
            .map(|(r, e)| (power_db(r.max(floor)) - power_db(e.max(floor))).abs())
            .sum::<f32>()
            / COARSE as f32
    }

    /// Whether a moment may land on this frame: the hold-off is over and, with a tempo, the
    /// frame has a beat.
    fn may_land(&self, frame: &Frame) -> bool {
        let held_off = self.fired
            && if frame.bpm.is_some() {
                self.beats_since < HOLD_OFF_BEATS
            } else {
                self.frames_since < HOLD_OFF_FRAMES
            };
        !held_off && (frame.bpm.is_none() || frame.beat)
    }
}

/// A frame's power in each coarse band: the mean power of its bands, both channels.
fn coarse(frame: &Frame) -> [f32; COARSE] {
    std::array::from_fn(|c| {
        let sum: f32 = (c * COARSE_WIDTH..(c + 1) * COARSE_WIDTH)
            .map(|b| {
                let (l, r) = (
                    byte_amplitude(frame.left[b]),
                    byte_amplitude(frame.right[b]),
                );
                (l * l + r * r) / 2.0
            })
            .sum();
        sum / COARSE_WIDTH as f32
    })
}
