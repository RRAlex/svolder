// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What the test songs are played on: a small drum kit, wave tables and filtered noise, made once
//! per process ([`kit`]), and the notes that read them.
//!
//! A [`Note`] is a function of the song's sample alone: its phase, its envelope and its place in a
//! table come from how far the sample is from its start. A song can so be begun anywhere and
//! gives the same samples whatever was played before, and a sample costs a few table reads, no sine and
//! no filter, which an unoptimised build keeps up with.

use std::f64::consts::TAU;
use std::sync::OnceLock;

use svolder_host::capture::RATE;

/// The samples between two looks at a note's envelope; in between the gain runs straight.
pub(super) const STEP: usize = 64;

/// The samples of a wave table's one period.
const WAVE: usize = 2048;

/// The harmonics of each wave table, dull to bright: a saw cut off there.
const HARMONICS: [u32; 9] = [1, 2, 3, 5, 8, 13, 21, 34, 55];

/// The highest harmonic a tone may hold, in Hz.
const TOP_HZ: f64 = 18_000.0;

/// The samples of a noise table, which repeats.
const NOISE: usize = 1 << 16;

/// The centres of the noise tables, an octave and a half apart, in Hz.
const NOISE_HZ: [f64; 6] = [300.0, 850.0, 2_400.0, 5_000.0, 9_000.0, 14_000.0];

/// How long the notes that give way to the kick take to come back, in samples.
const DUCK: f32 = 0.26 * RATE as f32;

/// A drum, played from a table of its own.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Drum {
    /// A sine that falls from 170 to 48 Hz behind a click. It swells for a frame or two: a kick that is
    /// there at once falls between two frames at some tempos, and the analyser reads half of them.
    Kick,
    /// 185 Hz and noise.
    Snare,
    /// Noise in three short bursts.
    Clap,
    /// Short bright noise.
    Hat,
    /// The same, half a beat long.
    OpenHat,
    /// Bright noise that rings for two seconds, another on each side.
    Crash,
    /// A low sine that falls for a second and a half.
    Boom,
    /// A drum between the kick and the snare; it swells as the kick does.
    Tom,
}

/// What a note sounds with.
#[derive(Debug, Clone, Copy)]
pub(super) enum Sound {
    /// A drum of the kit; its length is its table's.
    Drum(Drum),
    /// A tone of `hz`, which slides to `to_hz` over its length.
    Tone {
        /// Where it begins, in Hz.
        hz: f64,
        /// Where it ends, in Hz.
        to_hz: f64,
    },
    /// Noise: `bright` is where in the noise tables it reads.
    Noise,
}

/// One note of a song.
#[derive(Debug, Clone, Copy)]
pub(super) struct Note {
    /// The sample it begins on, from the song's first.
    pub(super) at: u32,
    /// How many samples it is held; a tone and a noise let go within them.
    pub(super) len: u32,
    pub(super) sound: Sound,
    pub(super) gain: f32,
    /// -1 is left, 1 is right.
    pub(super) pan: f32,
    /// The samples it takes to rise, and to let go at its end.
    pub(super) attack: f32,
    pub(super) release: f32,
    /// How fast it dies away while held, per second.
    pub(super) decay: f32,
    /// How bright it is at its start and its end: a place in the wave tables (0 to 8) or in the noise
    /// tables (0 to 5), between two of them a mix.
    pub(super) bright: [f32; 2],
    /// How far the two sides are out of tune with each other, as a share of the pitch.
    pub(super) wide: f64,
    /// How far it gives way to the kick, 0 to 1.
    pub(super) duck: f32,
}

/// The tables every note reads.
pub(super) struct Kit {
    drums: [[Vec<f32>; 2]; 8],
    waves: Vec<Vec<f32>>,
    noise: Vec<Vec<f32>>,
}

/// The kit, made at its first use.
pub(super) fn kit() -> &'static Kit {
    static KIT: OnceLock<Kit> = OnceLock::new();
    KIT.get_or_init(Kit::new)
}

/// A noise of its own for each seed, in -1 ..= 1 (xorshift).
fn hiss(seed: u64) -> impl FnMut() -> f64 {
    let mut state = seed;
    move || {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        (state >> 11) as f64 / (1u64 << 52) as f64 - 1.0
    }
}

/// `seconds` of samples from a function of the time in seconds.
fn table(seconds: f64, mut sample: impl FnMut(f64) -> f64) -> Vec<f32> {
    let rate = f64::from(RATE);
    let len = (seconds * rate) as usize;
    (0..len)
        .map(|n| {
            // The last hundredth of a second goes to nothing, so no table ends in a click.
            let end = ((len - n) as f64 / (0.01 * rate)).min(1.0);
            (sample(n as f64 / rate) * end) as f32
        })
        .collect()
}

impl Kit {
    fn new() -> Self {
        let both = |table: Vec<f32>| [table.clone(), table];
        let kick = table(0.42, |t| {
            let body = (TAU * (48.0 * t + 122.0 / 34.0 * (1.0 - (-34.0 * t).exp()))).sin();
            let knock = (TAU * 210.0 * t).sin() * (-45.0 * t).exp();
            let click = (TAU * 1_900.0 * t).sin() * (-420.0 * t).exp();
            1.25 * (1.0 - (-17.0 * t).exp()) * body * (-6.5 * t).exp() + 0.35 * knock + 0.3 * click
        });
        let snare = {
            let (mut noise, mut dull) = (hiss(0x51f1_5eed_0bad_cafe), 0.0);
            table(0.34, move |t| {
                let n = noise();
                dull += 0.45 * (n - dull);
                let skin = (TAU * (185.0 * t + 1.1 * (1.0 - (-60.0 * t).exp()))).sin();
                0.5 * skin * (-17.0 * t).exp()
                    + (0.5 * dull + 0.28 * (n - dull))
                        * (0.75 * (-19.0 * t).exp() + 0.25 * (-9.0 * t).exp())
            })
        };
        let clap = {
            let (mut noise, mut dull, mut low) = (hiss(0x00c1_a9c1_a9c1_a900), 0.0, 0.0);
            table(0.28, move |t| {
                dull += 0.4 * (noise() - dull);
                low += 0.08 * (dull - low);
                let burst = [0.0, 0.011, 0.023]
                    .iter()
                    .filter(|&&from| t >= from)
                    .map(|from| (-(if *from > 0.02 { 24.0 } else { 260.0 }) * (t - from)).exp())
                    .fold(0.0, f64::max);
                1.3 * (dull - low) * burst
            })
        };
        // Twice differenced: nothing much is left under 3 kHz.
        let bright = |seed: u64, seconds: f64, fall: f64| {
            let (mut noise, mut last, mut before) = (hiss(seed), 0.0, 0.0);
            table(seconds, move |t| {
                let n = noise();
                let once = n - last;
                let twice = once - before;
                (last, before) = (n, once);
                0.3 * twice * (-fall * t).exp()
            })
        };
        let boom = table(1.9, |t| {
            (1.0 - (-300.0 * t).exp())
                * (TAU * (34.0 * t + 46.0 / 3.0 * (1.0 - (-3.0 * t).exp()))).sin()
                * (-1.9 * t).exp()
        });
        let tom = table(0.36, |t| {
            1.5 * (1.0 - (-20.0 * t).exp())
                * (TAU * (82.0 * t + 70.0 / 18.0 * (1.0 - (-18.0 * t).exp()))).sin()
                * (-8.0 * t).exp()
        });
        Kit {
            drums: [
                both(kick),
                both(snare),
                both(clap),
                both(bright(0x0a11_ce0f_ba5e_ba11, 0.09, 70.0)),
                both(bright(0x7007_1e55_c0de_0b5e, 0.32, 12.0)),
                [
                    bright(0x1234_5678_9abc_def1, 2.2, 2.3),
                    bright(0x0fed_cba9_8765_4321, 2.2, 2.3),
                ],
                both(boom),
                both(tom),
            ],
            waves: HARMONICS.iter().map(|&top| wave(top)).collect(),
            noise: NOISE_HZ
                .iter()
                .enumerate()
                .map(|(i, &hz)| band(0x9e37_79b9_7f4a_7c15 ^ (i as u64 + 1), hz))
                .collect(),
        }
    }

    fn drum(&self, drum: Drum) -> &[Vec<f32>; 2] {
        &self.drums[drum as usize]
    }

    /// How many samples `drum` sounds.
    pub(super) fn length(&self, drum: Drum) -> u32 {
        self.drum(drum)[0].len() as u32
    }
}

/// One period of a saw of `top` harmonics, each a little less than its share so that the cut does
/// not ring.
fn wave(top: u32) -> Vec<f32> {
    let mut wave = vec![0.0f64; WAVE];
    for k in 1..=top {
        let x = f64::from(k) / f64::from(top + 1);
        let share = (1.0 - x * x) / f64::from(k);
        for (n, slot) in wave.iter_mut().enumerate() {
            *slot += share * (TAU * f64::from(k) * n as f64 / WAVE as f64).sin();
        }
    }
    let loudest = wave.iter().fold(0.0f64, |top, v| top.max(v.abs()));
    wave.iter().map(|v| (v / loudest) as f32).collect()
}

/// Noise round `hz`, about an octave wide, that repeats without a seam: the filter has run a
/// whole table before the one that is kept.
fn band(seed: u64, hz: f64) -> Vec<f32> {
    let white: Vec<f64> = {
        let mut noise = hiss(seed);
        (0..NOISE).map(|_| noise()).collect()
    };
    let w = TAU * hz / f64::from(RATE);
    let alpha = w.sin() / 2.4;
    let (a0, a1, a2) = (1.0 + alpha, -2.0 * w.cos(), 1.0 - alpha);
    let (mut x, mut y) = ([0.0f64; 2], [0.0f64; 2]);
    let mut out = vec![0.0f64; NOISE];
    for _ in 0..2 {
        for (n, slot) in out.iter_mut().enumerate() {
            let v = (alpha * (white[n] - x[1]) - a1 * y[0] - a2 * y[1]) / a0;
            x = [white[n], x[0]];
            y = [v, y[0]];
            *slot = v;
        }
    }
    let power = (out.iter().map(|v| v * v).sum::<f64>() / NOISE as f64).sqrt();
    out.iter().map(|v| (0.25 * v / power) as f32).collect()
}

/// The pitch of a key of the piano (69 is the A of 440 Hz), in Hz.
pub(super) fn hz(key: f64) -> f64 {
    440.0 * ((key - 69.0) / 12.0).exp2()
}

/// Two tables next to each other and how far from the first to the second a brightness is.
fn between(tables: &[Vec<f32>], bright: f32) -> (&[f32], &[f32], f32) {
    let last = tables.len() - 1;
    let place = bright.clamp(0.0, last as f32);
    let low = (place as usize).min(last - 1);
    (&tables[low], &tables[low + 1], place - low as f32)
}

impl Note {
    /// The first sample after the note.
    pub(super) fn end(&self) -> u32 {
        self.at.saturating_add(self.len)
    }

    /// The envelope at `n` samples into the note.
    fn envelope(&self, n: u32) -> f32 {
        let (n, left) = (n as f32, self.len.saturating_sub(n) as f32);
        let rise = if n < self.attack {
            n / self.attack
        } else {
            1.0
        };
        let fall = if left < self.release {
            left / self.release
        } else {
            1.0
        };
        let held = if self.decay > 0.0 {
            (-self.decay * n / RATE as f32).exp()
        } else {
            1.0
        };
        rise * fall * held
    }

    /// Add the note to `out`, the [`STEP`] samples from sample `from` of the song. `kicked` is how far the kick
    /// before is from the start and the end of them, in samples.
    pub(super) fn add(&self, kit: &Kit, from: u32, kicked: [f32; 2], out: &mut [[f32; 2]; STEP]) {
        let side = [(1.0 - self.pan).min(1.0), (1.0 + self.pan).min(1.0)];
        if let Sound::Drum(drum) = self.sound {
            for (channel, table) in kit.drum(drum).iter().enumerate() {
                let gain = self.gain * side[channel];
                let first = self.at.saturating_sub(from) as usize;
                let at = (from + first as u32 - self.at) as usize;
                let held = table.get(at..).unwrap_or_default();
                for (slot, v) in out[first..].iter_mut().zip(held) {
                    slot[channel] += gain * v;
                }
            }
            return;
        }
        let first = self.at.saturating_sub(from).min(STEP as u32);
        let until = (self.end() - from).min(STEP as u32);
        let n = from + first - self.at;
        let count = until - first;
        let gain = |n: u32, kicked: f32| {
            let back = (kicked / DUCK).min(1.0);
            self.gain * self.envelope(n) * (1.0 - self.duck * (1.0 - back * back))
        };
        let (start, end) = (gain(n, kicked[0]), gain(n + count, kicked[1]));
        let slope = (end - start) / count.max(1) as f32;
        let through = n as f32 / self.len.max(1) as f32;
        let mut bright = self.bright[0] + (self.bright[1] - self.bright[0]) * through;
        let slots = out[first as usize..until as usize].iter_mut();
        match self.sound {
            Sound::Drum(_) => {}
            Sound::Tone { hz, to_hz } => {
                // No harmonic above the top: the brightest table whose last one is under it.
                let now = hz + (to_hz - hz) * f64::from(through);
                let room = HARMONICS
                    .iter()
                    .rposition(|&k| f64::from(k) * now <= TOP_HZ)
                    .unwrap_or(0);
                bright = bright.min(room as f32);
                let (dull, sharp, mix) = between(&kit.waves, bright);
                // The phase of a slide is the sum of its pitch so far.
                let t = f64::from(n) / f64::from(RATE);
                let whole = f64::from(self.len) / f64::from(RATE);
                let turns = hz * t + (to_hz - hz) * t * t / (2.0 * whole);
                let scale = WAVE as f64;
                let mut phase = [0u32; 2];
                let mut step = [0u32; 2];
                for (channel, tune) in [1.0 - self.wide, 1.0 + self.wide].into_iter().enumerate() {
                    // 32 bits of a period: they run over by themselves, eleven name the sample.
                    phase[channel] = ((turns * tune).fract() * scale * (1u64 << 21) as f64) as u32;
                    step[channel] =
                        (now * tune / f64::from(RATE) * scale * (1u64 << 21) as f64) as u32;
                }
                let mut level = start;
                for slot in slots {
                    for channel in 0..2 {
                        let at = (phase[channel] >> 21) as usize;
                        slot[channel] +=
                            level * side[channel] * (dull[at] + (sharp[at] - dull[at]) * mix);
                        phase[channel] = phase[channel].wrapping_add(step[channel]);
                    }
                    level += slope;
                }
            }
            Sound::Noise => {
                let (dull, sharp, mix) = between(&kit.noise, bright);
                let mut level = start;
                for (i, slot) in slots.enumerate() {
                    let at = n as usize + i;
                    for channel in 0..2 {
                        // The right side reads half a table on, so the two are not the same noise.
                        let at = (at + channel * NOISE / 2) % NOISE;
                        slot[channel] +=
                            level * side[channel] * (dull[at] + (sharp[at] - dull[at]) * mix);
                    }
                    level += slope;
                }
            }
        }
    }
}
