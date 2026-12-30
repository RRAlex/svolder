// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The beat grid: the tempo and where the beat is, held from one frame to the next.
//!
//! The [`Analyser`](crate::Analyser) hands a [`Grid`] the level of the bottom (20–150 Hz: kick, bass), of the middle and of
//! the top (from [`TOP_HZ`] up: snare, hats) in every slice of a frame, [`SLICE_RATE`] a second. How much each rose is held
//! against itself one, two, three and four beats later for every tempo there may be: a kick alone repeats at one and a half
//! beats as well as at one, a whole kit over four beats only at its own tempo.
//!
//! The tempo and the place are then **held**. The period is refined from the repeat eight (or four) beats later, so it is
//! right to a few tenths of a BPM, and the place is moved gently to where the rises lie, all beats laid over each other.
//! Another tempo, or another place, takes over only when it has been clearly better for a while; a stretch with no beat to
//! hear leaves both as they are, so the beat after a break is where it was before it.

use std::collections::VecDeque;

use crate::analysis::{FRAME_RATE, MAX_BPM, MIN_BPM};

/// The slices a frame is cut into, and how many there are a second.
pub(crate) const SLICES: u32 = 4;
pub(crate) const SLICE_RATE: u32 = FRAME_RATE * SLICES;

/// The lower edge of the top, in Hz.
pub(crate) const TOP_HZ: f64 = 1500.0;

/// The time a band's level falls to a third in once a hit is over, seconds: slower than a wave of the bottom, so that a
/// tone's own waves are no rises.
const FALL_S: f32 = 0.07;

/// How long the rises are kept (longer, and another song's tempo is found later), and how many of them a tempo needs, in
/// seconds.
const SECONDS: usize = 6;
const FIRST_SECONDS: usize = 3;

/// The time a rise counts to a third in for the period and the place, seconds.
const MEMORY_S: f32 = 4.0;

/// The time the largest rise of a band is forgotten in, seconds: every rise is a share of it.
const LARGEST_S: f32 = 6.0;

/// The rise (amplitude, 1.0 = full scale) that counts as a whole one however quiet the band is.
const LEAST: f32 = 0.0004;

/// A rise is clear from this share of the level on (a steady tone or chord ripples by less from one slice to the next), and
/// a beat takes so many of them among the rises kept, this many slices apart: one is only where a sound came in.
const CLEAR: f32 = 0.05;
const HITS: usize = 3;
const APART: usize = 12;

/// The time a band's largest rise is forgotten to a third in, seconds: once it is less than a [`CLEAR`] one the small ones
/// count no longer, as noise has nothing else.
const LIVELY_S: f32 = 1.5;

/// The share of the middle's level under which the bottom is only what its filter leaves of the middle.
const REMAINS: f32 = 0.03;

/// What the top weighs beside the bottom for the tempo; and for the place of the beat, where a hit that is in the middle
/// and in the top at once (a snare, a clap) weighs half as much as a kick, and a hat little.
const TOP_TEMPO: f32 = 0.8;
const WIDE_PLACE: f32 = 0.5;
const TOP_PLACE: f32 = 0.1;

/// The frames between two looks at the tempo.
const EVERY: u32 = 4;

/// The tempos looked at: one every this many per cent.
const STEP: f32 = 0.007;

/// The likeliest tempo, and how many octaves away one is less likely by a third.
const LIKELY_BPM: f32 = 125.0;
const LIKELY_OCTAVES: f32 = 1.1;

/// How close to the best score a tempo's double has to come to be the one: half a tempo always repeats as well. And how
/// well the curve has to repeat after one of its beats: a kick on every second one alone is the slower tempo.
const DOUBLE: f32 = 0.64;
const BETWEEN: f32 = 0.05;

/// What the repeat three beats later weighs: a bar's repeat is that of a third of it as well.
const THIRD: f32 = 0.5;

/// The score below which there is no tempo, and the one a tempo that is held is kept to.
const ENTER: f32 = 0.22;
const KEEP: f32 = 0.12;

/// The share of the period within which a tempo is the half, the double and the like of another.
const SAME: f32 = 0.04;

/// How much better another tempo has to be, and for how long (seconds): for a tempo held for a short while, for one held
/// longer than [`SETTLED_S`], and for its half, its double and the like.
const BETTER: f32 = 1.15;
const WAIT_S: [f32; 3] = [0.7, 2.5, 7.0];
const SETTLED_S: f32 = 10.0;

/// The part of a beat the place may be off to be followed gently; and how long it must be further off to be taken anew, for
/// a tempo held for a short while and for a settled one.
const NEAR: f32 = 0.2;
const JUMP_S: [f32; 2] = [1.0, 4.0];

/// How much more has to lie at another place of the beat than at the one held, for a tempo held for a short while and for
/// a settled one.
const CLEARLY: [f32; 2] = [1.1, 2.0];

/// The places a beat is cut into when the rises are laid over each other.
const PLACES: usize = 48;

/// The power a hit's share of the largest is taken to for the place: a quiet hit on every beat tells more than a loud one
/// now and then.
const EVEN: f32 = 0.7;

/// How far off a period may be to be refined: one further off is another tempo.
const REFINE: f32 = 0.015;

/// The slices a hit is measured over: 33 ms, as long as a slow kick takes to swell.
const HIT: u32 = 4;

/// How long ago a hit began when its middle is heard, in slices: half a slice, what the bottom's filters take (about 3 ms),
/// half of what it is measured over, and what a kick swells before it rises most (10 ms).
const BEHIND: f32 = 0.5 + 0.36 + (HIT - 1) as f32 / 2.0 + 1.2;

/// How far the whole number of BPM given may be from the tempo before it moves.
const GIVEN: f32 = 0.6;

/// One band's level: up at once, down slowly.
#[derive(Debug, Clone, Copy, Default)]
struct Level {
    now: f32,
    /// The energy of the last slices, the newest first.
    before: [f32; HIT as usize],
    /// The largest rise, and the largest hit, lately.
    largest: [f32; 2],
    /// The largest rise lately as a share of the level it rose to.
    lively: f32,
}

impl Level {
    /// How much of a rise and of a hit this slice is, each by the largest lately, 0 to 1: a rise is how much more there is
    /// than a slice ago, a hit how much more energy than [`HIT`] slices ago. 0 when it is not to be `heard`. And whether the
    /// rise is a [`CLEAR`] one.
    fn begins(&mut self, level: f32, heard: bool) -> ([f32; 2], bool) {
        let was = self.now;
        self.now = level.max(was * (-1.0 / (FALL_S * SLICE_RATE as f32)).exp());
        let energy = self.now * self.now;
        let [.., first] = self.before;
        self.before.rotate_right(1);
        self.before[0] = energy;
        if !heard {
            return ([0.0; 2], false);
        }
        let more = [self.now - was, energy - first].map(|more| more.max(0.0));
        let share = more[0] / self.now.max(f32::MIN_POSITIVE);
        self.lively = (self.lively * (-1.0 / (LIVELY_S * SLICE_RATE as f32)).exp()).max(share);
        let fade = (-1.0 / (LARGEST_S * SLICE_RATE as f32)).exp();
        for (largest, (more, least)) in self
            .largest
            .iter_mut()
            .zip(more.into_iter().zip([LEAST, LEAST * LEAST]))
        {
            *largest = (*largest * fade).max(more).max(least);
        }
        if self.lively < CLEAR {
            return ([0.0; 2], false);
        }
        (
            [
                more[0] / self.largest[0],
                (more[1] / self.largest[1]).powf(EVEN),
            ],
            share > CLEAR,
        )
    }
}

/// How much began in a slice.
#[derive(Debug, Clone, Copy)]
struct Rise {
    tempo: f32,
    place: f32,
    /// Whether it is a [`CLEAR`] one, in the bottom or in the top.
    clear: bool,
}

/// The tempo and the place of the beat.
#[derive(Debug, Clone, Copy)]
struct Held {
    /// The slices from one beat to the next.
    period: f32,
    /// How far along the beat the newest slice is, 0 to 1.
    place: f32,
    /// How long it has been held with a beat to hear, seconds.
    heard: f32,
    /// How long another tempo, and another place, has been better, seconds.
    other: f32,
    off: f32,
    /// Whether there is a beat to hear now.
    playing: bool,
}

/// See the [module](self).
#[derive(Debug)]
pub(crate) struct Grid {
    bands: [Level; 3],
    /// The rises, the newest last: as the tempo hears them, and as the place does.
    rises: VecDeque<Rise>,
    held: Option<Held>,
    /// The whole BPM given last.
    given: Option<u16>,
    frames: u32,
    /// The working copy the tempo is looked for in, two slices to a value.
    curve: Vec<f32>,
}

impl Grid {
    pub(crate) fn new() -> Self {
        let kept = SECONDS * SLICE_RATE as usize;
        Self {
            bands: [Level::default(); 3],
            rises: VecDeque::with_capacity(kept + 1),
            held: None,
            given: None,
            frames: 0,
            curve: Vec::with_capacity(kept / 2),
        }
    }

    /// Take one slice: the level (amplitude) of the bottom, of the middle and of the top; one that is not `heard` (the
    /// filters settle) is no rise.
    pub(crate) fn slice(&mut self, levels: [f32; 3], heard: bool) {
        let [mut low, (middle, _), top] =
            std::array::from_fn(|band| self.bands[band].begins(levels[band], heard));
        if self.bands[0].now < REMAINS * self.bands[1].now {
            low = ([0.0; 2], false);
        }
        let clear = low.1 || top.1;
        let (low, top) = (low.0, top.0);
        if self.rises.len() == SECONDS * SLICE_RATE as usize {
            self.rises.pop_front();
        }
        self.rises.push_back(Rise {
            tempo: low[0] + TOP_TEMPO * top[0],
            place: low[1] + WIDE_PLACE * (middle[1] * top[1]).sqrt() + TOP_PLACE * top[1],
            clear,
        });
    }

    /// The bottom is silent: nothing is given until a beat is heard again, and one that begins where it likes is
    /// followed soon.
    pub(crate) fn rest(&mut self) {
        self.frames = self.frames.wrapping_add(1);
        self.given = None;
        if let Some(held) = &mut self.held {
            held.on(1);
            held.heard = 0.0;
            held.other = 0.0;
            held.off = 0.0;
            held.playing = false;
        }
    }

    /// End a frame: the tempo in whole BPM and how far along the beat it is, 0 to 1; `None` with no beat to hear.
    pub(crate) fn frame(&mut self) -> Option<(u16, f32)> {
        self.frames = self.frames.wrapping_add(1);
        if let Some(held) = &mut self.held {
            held.on(1);
        }
        if self.frames.is_multiple_of(EVERY) {
            self.look();
        }
        let held = self.held.filter(|held| held.playing);
        let Some(held) = held else {
            self.given = None;
            return None;
        };
        let bpm = bpm_of(held.period);
        let given = match self.given {
            Some(given) if (f32::from(given) - bpm).abs() <= GIVEN => given,
            _ => bpm.round() as u16,
        };
        self.given = Some(given);
        Some((given, (held.place + BEHIND / held.period).fract()))
    }

    /// Look for the tempo, and move what is held towards what is heard.
    fn look(&mut self) {
        if self.rises.len() < FIRST_SECONDS * SLICE_RATE as usize {
            return;
        }
        if !self.hits() {
            if let Some(held) = &mut self.held {
                held.playing = false;
            }
            return;
        }
        let mut curve = std::mem::take(&mut self.curve);
        self.draw(&mut curve);
        self.weigh(&Scores::new(&curve));
        self.curve = curve;
    }

    /// Whether the rises kept have the clear ones a beat takes.
    fn hits(&self) -> bool {
        let mut hits = 0;
        let mut since = APART;
        for rise in &self.rises {
            since += 1;
            if rise.clear && since > APART {
                hits += 1;
                since = 0;
            }
        }
        hits >= HITS
    }

    /// Keep or change what is held, by the `scores` of the tempos.
    fn weigh(&mut self, scores: &Scores) {
        let seconds = EVERY as f32 / FRAME_RATE as f32;
        let found = scores.best();
        let Some(held) = self.held else {
            if let Some((period, score)) = found
                && score >= ENTER
            {
                self.take(period, scores);
            }
            return;
        };
        let own = scores.at(held.period);
        let settled = held.heard >= SETTLED_S;
        let mut now = held;
        now.playing = own >= if held.playing { KEEP } else { ENTER };
        if now.playing {
            now.heard += seconds;
        }
        // another tempo
        match found {
            Some((period, score))
                if (period / held.period - 1.0).abs() > REFINE
                    && score >= ENTER
                    && scores.likely(period) > BETTER * scores.likely(held.period) =>
            {
                now.other += seconds;
                let wait = if !settled {
                    WAIT_S[0]
                } else if related(period / held.period) {
                    WAIT_S[2]
                } else {
                    WAIT_S[1]
                };
                if now.other >= wait {
                    self.take(period, scores);
                    return;
                }
            }
            _ => now.other = (now.other - seconds).max(0.0),
        }
        if now.playing {
            // the period, from the repeat a bar or two later
            if let Some(period) = scores.refined(now.period) {
                now.period += (period - now.period) * if settled { 0.1 } else { 0.3 };
            }
            // the place
            let beat = self.folded(now.period);
            let here = beat.peak(now.place, NEAR);
            let best = beat.peak(now.place, 0.5);
            if here.1 > 0.0 && best.1 <= CLEARLY[usize::from(settled)] * here.1 {
                now.place = (now.place + 0.25 * wrapped(here.0 - now.place)).rem_euclid(1.0);
                now.off = (now.off - seconds).max(0.0);
            } else if best.1 > 0.0 {
                now.off += seconds;
                if now.off >= JUMP_S[usize::from(settled)] {
                    now.place = best.0;
                    now.off = 0.0;
                }
            }
        }
        self.held = Some(now);
    }

    /// Hold `period`, from where the rises lie now.
    fn take(&mut self, period: f32, scores: &Scores) {
        let period = scores.refined(period).unwrap_or(period);
        self.held = Some(Held {
            period,
            place: self.folded(period).peak(0.0, 0.5).0,
            heard: 0.0,
            other: 0.0,
            off: 0.0,
            playing: true,
        });
    }

    /// The rises laid over each other beat by beat, counted back from the newest slice.
    fn folded(&self, period: f32) -> Folded {
        let mut beat = [0.0; PLACES];
        let fade = (-1.0 / (MEMORY_S * SLICE_RATE as f32)).exp();
        let (mut weight, step) = (1.0, PLACES as f32 / period);
        let mut at = 0.0;
        for rise in self.rises.iter().rev() {
            let (whole, part) = (at as usize, at - (at as usize) as f32);
            let rise = rise.place * weight;
            beat[whole % PLACES] += rise * (1.0 - part);
            beat[(whole + 1) % PLACES] += rise * part;
            weight *= fade;
            at += step;
            if at >= PLACES as f32 {
                at -= PLACES as f32;
            }
        }
        Folded(beat)
    }

    /// The rises the tempo hears as one curve about its mean, two slices to a value; a hit between two values counts for both.
    fn draw(&self, curve: &mut Vec<f32>) {
        curve.clear();
        let mut half = None;
        for rise in &self.rises {
            match half.take() {
                None => half = Some(rise.tempo),
                Some(before) => curve.push(before + rise.tempo),
            }
        }
        let mut before = 0.0;
        for i in 0..curve.len() {
            let now = curve[i];
            let after = curve.get(i + 1).copied().unwrap_or(0.0);
            curve[i] = 0.25 * before + 0.5 * now + 0.25 * after;
            before = now;
        }
        let mean = curve.iter().sum::<f32>() / curve.len().max(1) as f32;
        for value in curve {
            *value -= mean;
        }
    }
}

impl Held {
    /// `frames` pass.
    fn on(&mut self, frames: u32) {
        self.place = (self.place + (frames * SLICES) as f32 / self.period).fract();
    }
}

/// A beat of rises, by how far back from the newest slice they lie.
struct Folded([f32; PLACES]);

impl Folded {
    /// The place within `reach` of `near` where the most lies, 0 to 1, and how much; 0 where nothing does.
    fn peak(&self, near: f32, reach: f32) -> (f32, f32) {
        let places = PLACES as f32;
        let at = |i: i32| self.0[i.rem_euclid(PLACES as i32) as usize];
        // what lies about a place, less the further from it
        let about = |i: i32| {
            at(i)
                + 0.8 * (at(i - 1) + at(i + 1))
                + 0.5 * (at(i - 2) + at(i + 2))
                + 0.25 * (at(i - 3) + at(i + 3))
        };
        let (from, to) = ((near - reach) * places, (near + reach) * places);
        let Some((i, most)) = (from.ceil() as i32..=to.floor() as i32)
            .map(|i| (i, about(i)))
            .max_by(|a, b| a.1.total_cmp(&b.1))
        else {
            return (near, 0.0);
        };
        let around: [f32; 7] = std::array::from_fn(|n| at(i + n as i32 - 3));
        let sum: f32 = around.iter().sum();
        if sum <= f32::EPSILON {
            return (near, 0.0);
        }
        let lean = around
            .iter()
            .zip(-3i8..)
            .map(|(v, n)| v * f32::from(n))
            .sum::<f32>()
            / sum;
        (((i as f32 + lean) / places).rem_euclid(1.0), most)
    }
}

/// How well the curve repeats after each time, from which a tempo's score is read.
struct Scores<'a> {
    curve: &'a [f32],
    energy: f32,
    /// By the time in values of the curve: filled as it is asked for.
    repeats: std::cell::RefCell<Vec<f32>>,
}

impl<'a> Scores<'a> {
    fn new(curve: &'a [f32]) -> Self {
        let longest = (2.0 * period_of(MIN_BPM)) as usize + 2;
        Self {
            curve,
            energy: curve.iter().map(|v| v * v).sum(),
            repeats: std::cell::RefCell::new(vec![f32::NAN; longest.min(curve.len())]),
        }
    }

    /// How well the curve repeats after `lag` values, -1 to 1.
    fn repeat(&self, lag: usize) -> Option<f32> {
        // (less than a third of the curve left to hold against itself says nothing)
        let n = self.curve.len();
        if lag * 3 > n * 2 || self.energy <= f32::EPSILON {
            return None;
        }
        let mut repeats = self.repeats.borrow_mut();
        let known = repeats.get_mut(lag)?;
        if known.is_nan() {
            let sum: f32 = self.curve[lag..]
                .iter()
                .zip(self.curve)
                .map(|(a, b)| a * b)
                .sum();
            *known = sum / self.energy * n as f32 / (n - lag) as f32;
        }
        Some(*known)
    }

    /// The score of the beat that is `period` slices long: how well the curve repeats one to four beats later.
    fn at(&self, period: f32) -> f32 {
        let (mut sum, mut n) = (0.0, 0.0);
        for (beats, weight) in [(1.0, 1.0), (2.0, 1.0), (3.0, THIRD), (4.0, 1.0)] {
            let lag = beats * period / 2.0;
            let (whole, part) = (lag as usize, lag.fract());
            let (Some(a), Some(b)) = (self.repeat(whole), self.repeat(whole + 1)) else {
                break;
            };
            sum += (a + (b - a) * part) * weight;
            n += weight;
        }
        if n == 0.0 { 0.0 } else { sum / n }
    }

    /// `period` as the repeat eight or four beats later has it, within a small part of it.
    fn refined(&self, period: f32) -> Option<f32> {
        let half = self.curve.len() as f32 / 2.0;
        let beats = [8.0, 4.0]
            .into_iter()
            .find(|beats| beats * period / 2.0 <= half)?;
        let middle = beats * period / 2.0;
        let reach = (middle * REFINE).max(2.0);
        let (lag, most) = ((middle - reach).ceil() as usize..=(middle + reach) as usize)
            .filter_map(|lag| Some((lag, self.repeat(lag)?)))
            .max_by(|a, b| a.1.total_cmp(&b.1))?;
        let (before, after) = (self.repeat(lag - 1)?, self.repeat(lag + 1)?);
        let bend = before - 2.0 * most + after;
        if most < ENTER || bend >= 0.0 || before > most || after > most {
            return None;
        }
        let lag = lag as f32 + 0.5 * (before - after) / bend;
        Some((2.0 * lag / beats).clamp(period_of(MAX_BPM), period_of(MIN_BPM)))
    }

    /// The score, less for a tempo far from the likeliest.
    fn likely(&self, period: f32) -> f32 {
        let octaves = (bpm_of(period) / LIKELY_BPM).log2() / LIKELY_OCTAVES;
        self.at(period) * (-0.4 * octaves * octaves).exp()
    }

    /// The period with the best score, and that score.
    fn best(&self) -> Option<(f32, f32)> {
        let mut best: Option<(f32, f32)> = None;
        let mut period = period_of(MAX_BPM);
        while period <= period_of(MIN_BPM) {
            let score = self.likely(period);
            if best.is_none_or(|(_, top)| score > top) {
                best = Some((period, score));
            }
            period *= 1.0 + STEP;
        }
        let (period, top) = best?;
        let double = period / 2.0;
        if double >= period_of(MAX_BPM)
            && self.likely(double) >= DOUBLE * top
            && self
                .repeat((double / 2.0).round() as usize)
                .is_some_and(|one| one >= BETWEEN)
        {
            return Some((double, self.at(double)));
        }
        Some((period, self.at(period)))
    }
}

/// Whether two tempos in this ratio are readings of the same music.
fn related(ratio: f32) -> bool {
    [0.5, 2.0, 1.5, 2.0 / 3.0, 0.75, 4.0 / 3.0]
        .iter()
        .any(|of| (ratio / of - 1.0).abs() < SAME)
}

fn bpm_of(period: f32) -> f32 {
    60.0 * SLICE_RATE as f32 / period
}

fn period_of(bpm: f32) -> f32 {
    60.0 * SLICE_RATE as f32 / bpm
}

/// `turns` as the nearest way round, -0.5 to 0.5.
fn wrapped(turns: f32) -> f32 {
    turns - turns.round()
}
