// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! A test song as it is written: its tempo, its parts and its notes, and the samples they make.

use svolder_host::capture::RATE;

use super::voices::{Drum, Kit, Note, STEP, Sound, hz, kit};

/// The sixteenths of a bar.
pub(super) const STEPS: u32 = 16;

/// A stretch of a song, as it was written.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Part {
    /// What it is: `intro`, `groove`, `build`, `gap`, `drop`, `break` or `end`.
    pub(super) what: &'static str,
    /// Its first bar, from 0, and how many bars it has.
    pub(super) bar: u32,
    pub(super) bars: u32,
}

/// A song, ready to play.
pub(super) struct Score {
    /// Its tempo, in beats a minute, four to a bar.
    pub(super) bpm: u32,
    /// Its parts, in order, without a gap between them.
    pub(super) parts: Vec<Part>,
    notes: Vec<Note>,
    /// The notes that sound in each bar, by their place in `notes`.
    sounding: Vec<Vec<u32>>,
    /// The samples the kicks fall on, in order.
    kicks: Vec<u32>,
}

/// How a tone or a noise is played: the times in seconds, the rest as in a [`Note`].
#[derive(Debug, Clone, Copy)]
pub(super) struct Voice {
    pub(super) attack: f32,
    pub(super) release: f32,
    pub(super) decay: f32,
    pub(super) bright: [f32; 2],
    pub(super) wide: f64,
    pub(super) duck: f32,
}

/// Writes a song down, bar by bar.
pub(super) struct Writer {
    bpm: u32,
    parts: Vec<Part>,
    notes: Vec<Note>,
    kicks: Vec<u32>,
    /// What every gain written from now on is multiplied by.
    pub(super) level: f32,
}

/// How many samples a bar has at `bpm`.
fn bar_samples(bpm: u32) -> f64 {
    240.0 / f64::from(bpm) * f64::from(RATE)
}

impl Writer {
    pub(super) fn new(bpm: u32) -> Self {
        Writer {
            bpm,
            parts: Vec::new(),
            notes: Vec::new(),
            kicks: Vec::new(),
            level: 1.0,
        }
    }

    /// Begin a part of `bars` bars after the last one, and name its first bar.
    pub(super) fn part(&mut self, what: &'static str, bars: u32) -> u32 {
        let bar = self.parts.last().map_or(0, |last| last.bar + last.bars);
        self.parts.push(Part { what, bar, bars });
        bar
    }

    /// The sample of the sixteenth `step` of `bar`; a step may lie between two, or past the bar.
    fn at(&self, bar: u32, step: f64) -> u32 {
        ((f64::from(bar) + step / f64::from(STEPS)) * bar_samples(self.bpm)).round() as u32
    }

    /// A drum on `step`. A kick is what the ducked notes give way to.
    pub(super) fn drum(&mut self, bar: u32, step: f64, drum: Drum, gain: f32, pan: f32) {
        let at = self.at(bar, step);
        if drum == Drum::Kick {
            self.kicks.push(at);
        }
        self.notes.push(Note {
            at,
            len: kit().length(drum),
            sound: Sound::Drum(drum),
            gain: gain * self.level,
            pan,
            attack: 0.0,
            release: 0.0,
            decay: 0.0,
            bright: [0.0; 2],
            wide: 0.0,
            duck: 0.0,
        });
    }

    /// `sound` on `step`, held for `steps` sixteenths.
    fn hold(&mut self, at: (u32, f64), steps: f64, sound: Sound, voice: &Voice, mix: (f32, f32)) {
        let begin = self.at(at.0, at.1);
        self.notes.push(Note {
            at: begin,
            len: self.at(at.0, at.1 + steps) - begin,
            sound,
            gain: mix.0 * self.level,
            pan: mix.1,
            attack: voice.attack * RATE as f32,
            release: voice.release * RATE as f32,
            decay: voice.decay,
            bright: voice.bright,
            wide: voice.wide,
            duck: voice.duck,
        });
    }

    /// The key `key` of a piano at `at` (a bar and a sixteenth) for `steps` sixteenths; `mix` is its gain
    /// and its pan.
    pub(super) fn tone(
        &mut self,
        at: (u32, f64),
        steps: f64,
        key: i32,
        voice: &Voice,
        mix: (f32, f32),
    ) {
        self.slide(at, steps, [key, key], voice, mix);
    }

    /// A tone that slides from one key to another.
    pub(super) fn slide(
        &mut self,
        at: (u32, f64),
        steps: f64,
        keys: [i32; 2],
        voice: &Voice,
        mix: (f32, f32),
    ) {
        let [hz, to_hz] = keys.map(|key| hz(f64::from(key)));
        self.hold(at, steps, Sound::Tone { hz, to_hz }, voice, mix);
    }

    /// A low tone from `bar` for `bars` that swells a little on every beat: its pitch is a whole number of
    /// waves a beat, so what is added on the beat adds up.
    pub(super) fn breath(&mut self, bar: u32, bars: u32, gain: f32) {
        let hz = f64::from(self.bpm) / 60.0 * 22.0;
        let sound = Sound::Tone { hz, to_hz: hz };
        let held = Voice {
            attack: 0.4,
            release: 0.4,
            decay: 0.0,
            bright: [0.0; 2],
            wide: 0.0,
            duck: 0.0,
        };
        self.hold(
            (bar, 0.0),
            f64::from(bars * STEPS),
            sound,
            &held,
            (gain, 0.0),
        );
        let swell = Voice {
            attack: 0.05,
            release: 0.1,
            decay: 3.0,
            ..held
        };
        for beat in 0..bars * 4 {
            let at = (bar + beat / 4, f64::from(beat % 4 * 4));
            self.hold(at, 4.0, sound, &swell, (gain * 0.4, 0.0));
        }
    }

    /// Noise at `at` for `steps` sixteenths.
    pub(super) fn noise(&mut self, at: (u32, f64), steps: f64, voice: &Voice, mix: (f32, f32)) {
        self.hold(at, steps, Sound::Noise, voice, mix);
    }

    /// The song as it stands.
    pub(super) fn finish(mut self) -> Score {
        self.notes.sort_by_key(|note| note.at);
        self.kicks.sort_unstable();
        let bar = bar_samples(self.bpm);
        let bars = self.parts.iter().map(|part| part.bars as usize).sum();
        let mut sounding = vec![Vec::new(); bars];
        for (i, note) in self.notes.iter().enumerate() {
            let first = (f64::from(note.at) / bar) as usize;
            let last = (f64::from(note.end()) / bar) as usize;
            for held in sounding.iter_mut().take(last + 1).skip(first) {
                held.push(i as u32);
            }
        }
        Score {
            bpm: self.bpm,
            parts: self.parts,
            notes: self.notes,
            sounding,
            kicks: self.kicks,
        }
    }
}

impl Score {
    /// How many samples the song has.
    pub(super) fn samples(&self) -> u32 {
        let bars = self.parts.last().map_or(0, |last| last.bar + last.bars);
        (f64::from(bars) * bar_samples(self.bpm)).round() as u32
    }

    /// How far the last kick at or before `sample` is behind it, in samples.
    fn kicked(&self, sample: u32) -> f32 {
        match self.kicks.partition_point(|&kick| kick <= sample) {
            0 => f32::MAX,
            n => (sample - self.kicks[n - 1]) as f32,
        }
    }

    /// The [`STEP`] samples from sample `from`, a multiple of it; silence past the song's end.
    fn step(&self, kit: &Kit, from: u32) -> [[f32; 2]; STEP] {
        let mut out = [[0.0f32; 2]; STEP];
        let until = from + STEP as u32;
        let bar = |sample: u32| (f64::from(sample) / bar_samples(self.bpm)) as usize;
        let kicked = [self.kicked(from), self.kicked(until)];
        let here = self.sounding.get(bar(from)).into_iter().flatten();
        for &i in here {
            let note = &self.notes[i as usize];
            if note.at < until && note.end() > from {
                note.add(kit, from, kicked, &mut out);
            }
        }
        // A note of the next bar that begins within this step.
        if bar(until - 1) != bar(from)
            && let Some(next) = self.sounding.get(bar(until - 1))
        {
            for &i in next {
                let note = &self.notes[i as usize];
                if note.at < until && bar(note.at) != bar(from) {
                    note.add(kit, from, kicked, &mut out);
                }
            }
        }
        out
    }

    /// The samples from `from` to `from + frames`, interleaved left then right. Both are multiples of
    /// [`STEP`].
    pub(super) fn block(&self, from: u32, frames: usize) -> Vec<f32> {
        let kit = kit();
        let mut out = Vec::with_capacity(frames * 2);
        for step in 0..frames / STEP {
            for pair in self.step(kit, from + (step * STEP) as u32) {
                out.extend(pair.map(full));
            }
        }
        out
    }
}

/// The master's last stage: straight up to 0.6, then rounder and rounder to full scale, which a sum of 1.4
/// reaches.
fn full(sample: f32) -> f32 {
    let over = sample.abs() - 0.6;
    if over <= 0.0 {
        return sample;
    }
    let over = over.min(0.8);
    (0.6 + over - over * over / 1.6).copysign(sample)
}
