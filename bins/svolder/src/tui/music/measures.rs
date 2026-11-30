// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Studio's readout: the levels, the loudness, the stereo image, the shape of the spectrum and
//! the tempo, each over the last few seconds of frames.
//!
//! Every figure comes from a [`Frame`]: the level bytes give the peaks and the RMS, the band
//! bytes give the loudness (BS.1770's K-weighting applied to the band levels, as the bands
//! carry the spectrum the filter would shape), the centroid and the flatness, and the wave gives
//! the correlation and the width of the stereo image.

use std::f64::consts::PI;
use std::sync::OnceLock;

use svolder_host::analysis::{BANDS, band_edges, byte_amplitude, peak_amplitude};
use svolder_host::{Frame, WAVE_HALF};

use super::{SILENCE_DB, Tail, amplitude_db, power_db};

/// The frames the peaks are held over: one second.
const PEAK_FRAMES: usize = 30;

/// The frames the RMS, the stereo image and the spectrum shape are read over: 300 ms.
const SHORT_FRAMES: usize = 9;

/// The frames of the true-peak figure: three seconds.
const TP_FRAMES: usize = 90;

/// The frames of the momentary loudness: 400 ms.
const MOMENTARY_FRAMES: usize = 12;

/// The frames of the short-term loudness: three seconds.
const SHORT_TERM_FRAMES: usize = 90;

/// The frames of silence, two seconds, after which the bar count starts again.
const BAR_RESET_FRAMES: u32 = 60;

/// The beats in a bar.
const BEATS_PER_BAR: u32 = 4;

/// BS.1770's offset, so that a full-scale 1 kHz sine on both channels reads 0 LUFS once the
/// K-weighting's gain at 1 kHz is in.
const LUFS_OFFSET: f32 = -0.691;

/// The sample rate the K-weighting is worked out at; the bands go up to 20 kHz, under its Nyquist.
const K_RATE: f64 = 48_000.0;

/// The power of a band that reads 0, so a quiet band is a floor and not a hole in the mean.
const BAND_FLOOR: f32 = 6.3e-8;

/// Every figure Studio's readout shows. Silence is [`f32::NEG_INFINITY`] dB; a figure that needs
/// something that is not there (a wave, sound, a tempo) is `None`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Readout {
    /// The highest sample peak of each channel over the last second, dBFS.
    pub peak_db: [f32; 2],
    /// Whether each channel peaked at the level of an over in the last second.
    pub over: [bool; 2],
    /// Each channel's RMS over the last 300 ms, dBFS.
    pub rms_db: [f32; 2],
    /// The louder channel's peak less its RMS, dB.
    pub crest_db: f32,
    /// The highest sample peak of the last 3 s, dBFS (not oversampled).
    pub tp_db: f32,
    /// The momentary loudness (400 ms) once there are that many frames, LUFS.
    pub lufs_m: Option<f32>,
    /// The short-term loudness (3 s) once there are that many frames, LUFS.
    pub lufs_s: Option<f32>,
    /// The correlation of the channels, -1 to 1, from the wave over 300 ms.
    pub corr: Option<f32>,
    /// The share of the energy that is side (L - R) rather than mid plus side, in percent.
    pub width_pct: Option<f32>,
    /// The right channel's RMS over the left's, dB.
    pub balance_db: f32,
    /// The centre of mass of the spectrum over 300 ms, Hz.
    pub centroid_hz: Option<f32>,
    /// The geometric over the arithmetic mean of the band powers, 0 to 1.
    pub flatness: Option<f32>,
    /// The tempo the frames give.
    pub bpm: Option<u16>,
    /// The beat in the bar, 1 to 4, counted from the first beat since the bar count started.
    pub beat_in_bar: Option<u8>,
    /// The bar, from 1.
    pub bar: Option<u32>,
}

/// What one frame contributes to the readings.
#[derive(Debug, Clone)]
struct Stats {
    /// Each channel's peak amplitude.
    peak: [f32; 2],
    /// Whether each channel's peak byte was an over.
    over: [bool; 2],
    /// Each channel's mean square over the frame.
    square: [f32; 2],
    /// The K-weighted mean square of both channels together.
    k_square: f32,
    /// The mean power of the two channels in each band.
    bands: [f32; BANDS],
    /// The sums of left², right² and left × right over the wave, when there was one.
    wave: Option<[i64; 3]>,
}

/// Folds frames into a [`Readout`].
#[derive(Debug, Clone)]
pub struct Measures {
    frames: Tail<Stats>,
    bpm: Option<u16>,
    /// The beats counted since the bar count started; `None` before the first.
    beats: Option<u32>,
    /// How many frames in a row were silent.
    silent: u32,
}

impl Default for Measures {
    fn default() -> Self {
        Self::new()
    }
}

impl Measures {
    /// An empty set of measures.
    pub fn new() -> Self {
        Self {
            frames: Tail::new(TP_FRAMES.max(SHORT_TERM_FRAMES)),
            bpm: None,
            beats: None,
            silent: 0,
        }
    }

    /// Take the next frame. `with_wave` says whether its [`Frame::wave`] is real; without it
    /// there are no correlation and width.
    pub fn fold(&mut self, frame: &Frame, with_wave: bool) {
        let rms = [0, 1].map(|c| byte_amplitude(frame.levels[c]));
        let peak = [0, 1].map(|c| peak_amplitude(frame.levels[2 + c]));
        let gains = k_power();
        let mut bands = [0.0f32; BANDS];
        let mut k_square = 0.0f32;
        for (band, slot) in bands.iter_mut().enumerate() {
            let (l, r) = (
                byte_amplitude(frame.left[band]),
                byte_amplitude(frame.right[band]),
            );
            let power = (l * l + r * r) / 2.0;
            *slot = power;
            k_square += power * gains[band];
        }
        let wave = with_wave.then(|| wave_sums(frame));
        let square = rms.map(|a| a * a);
        let silent = power_db((square[0] + square[1]) / 2.0) < SILENCE_DB;
        self.silent = if silent { self.silent + 1 } else { 0 };
        if self.silent == BAR_RESET_FRAMES {
            self.beats = None;
        }
        if frame.beat && !silent {
            self.beats = Some(self.beats.map_or(0, |b| b + 1));
        }
        self.bpm = frame.bpm;
        self.frames.push(Stats {
            peak,
            over: [0, 1].map(|c| frame.levels[2 + c] == 255),
            square,
            k_square,
            bands,
            wave,
        });
    }

    /// A new track starts: the bar count starts again at the next beat.
    pub fn track_changed(&mut self) {
        self.beats = None;
    }

    /// The figures over the frames folded so far.
    pub fn readout(&self) -> Readout {
        let peak_amp = |channel: usize, n: usize| {
            self.frames
                .last(n)
                .map(|s| s.peak[channel])
                .fold(0.0f32, f32::max)
        };
        let peak_db = [0, 1].map(|c| amplitude_db(peak_amp(c, PEAK_FRAMES)));
        let over = [0, 1].map(|c| self.frames.last(PEAK_FRAMES).any(|s| s.over[c]));
        let rms_db = [0, 1].map(|c| {
            let n = self.frames.len().min(SHORT_FRAMES);
            let sum: f32 = self.frames.last(SHORT_FRAMES).map(|s| s.square[c]).sum();
            power_db(sum / n.max(1) as f32)
        });
        let louder = usize::from(rms_db[1] > rms_db[0]);
        let crest_db = if rms_db[louder].is_finite() {
            peak_db[louder] - rms_db[louder]
        } else {
            0.0
        };
        let tp_db = amplitude_db(peak_amp(0, TP_FRAMES).max(peak_amp(1, TP_FRAMES)));
        let lufs = |n: usize| {
            (self.frames.len() >= n).then(|| {
                let sum: f32 = self.frames.last(n).map(|s| s.k_square).sum();
                LUFS_OFFSET + power_db(sum / n as f32)
            })
        };
        let floor = |db: f32| db.max(svolder_host::analysis::BYTE_FLOOR_DB);
        let (corr, width_pct) = self.stereo();
        let (centroid_hz, flatness) = self.spectrum();
        Readout {
            peak_db,
            over,
            rms_db,
            crest_db,
            tp_db,
            lufs_m: lufs(MOMENTARY_FRAMES),
            lufs_s: lufs(SHORT_TERM_FRAMES),
            corr,
            width_pct,
            balance_db: floor(rms_db[1]) - floor(rms_db[0]),
            centroid_hz,
            flatness,
            bpm: self.bpm,
            beat_in_bar: self
                .bpm
                .and(self.beats)
                .map(|b| (b % BEATS_PER_BAR) as u8 + 1),
            bar: self.bpm.and(self.beats).map(|b| b / BEATS_PER_BAR + 1),
        }
    }

    /// The correlation and the width over the last 300 ms of wave.
    fn stereo(&self) -> (Option<f32>, Option<f32>) {
        if self.frames.newest().is_none_or(|s| s.wave.is_none()) {
            return (None, None);
        }
        let mut sums = [0i64; 3];
        for sums_of in self.frames.last(SHORT_FRAMES).filter_map(|s| s.wave) {
            for (total, one) in sums.iter_mut().zip(sums_of) {
                *total += one;
            }
        }
        let [ll, rr, lr] = sums.map(|v| v as f64);
        if ll + rr <= 0.0 {
            return (None, None);
        }
        let corr = if ll > 0.0 && rr > 0.0 {
            Some((lr / (ll * rr).sqrt()).clamp(-1.0, 1.0) as f32)
        } else {
            Some(0.0)
        };
        let width = (ll + rr - 2.0 * lr) / (2.0 * (ll + rr)) * 100.0;
        (corr, Some(width.clamp(0.0, 100.0) as f32))
    }

    /// The centroid and the flatness of the band powers over the last 300 ms.
    fn spectrum(&self) -> (Option<f32>, Option<f32>) {
        let n = self.frames.len().min(SHORT_FRAMES);
        if n == 0 {
            return (None, None);
        }
        let mut power = [0.0f32; BANDS];
        for stats in self.frames.last(SHORT_FRAMES) {
            for (total, one) in power.iter_mut().zip(stats.bands) {
                *total += one / n as f32;
            }
        }
        let sum: f32 = power.iter().sum();
        if sum <= 0.0 {
            return (None, None);
        }
        let centres = centres();
        let centroid = power
            .iter()
            .zip(centres)
            .map(|(p, hz)| f64::from(*p) * f64::from(*hz))
            .sum::<f64>()
            / f64::from(sum);
        let mean_log = power
            .iter()
            .map(|p| f64::from(p.max(BAND_FLOOR)).ln())
            .sum::<f64>()
            / BANDS as f64;
        let mean = power
            .iter()
            .map(|p| f64::from(p.max(BAND_FLOOR)))
            .sum::<f64>()
            / BANDS as f64;
        (
            Some(centroid as f32),
            Some((mean_log.exp() / mean).clamp(0.0, 1.0) as f32),
        )
    }
}

/// The sums of left², right² and left × right over a frame's wave.
fn wave_sums(frame: &Frame) -> [i64; 3] {
    let (left, right) = frame.wave.split_at(WAVE_HALF);
    let mut sums = [0i64; 3];
    for (&l, &r) in left.iter().zip(right) {
        let (l, r) = (i64::from(l), i64::from(r));
        sums[0] += l * l;
        sums[1] += r * r;
        sums[2] += l * r;
    }
    sums
}

/// Each band's centre in Hz, the geometric mean of its edges.
fn centres() -> &'static [f32; BANDS] {
    static CENTRES: OnceLock<[f32; BANDS]> = OnceLock::new();
    CENTRES.get_or_init(|| {
        let edges = band_edges();
        std::array::from_fn(|i| (edges[i] * edges[i + 1]).sqrt())
    })
}

/// The power gain of BS.1770's K-weighting (the high shelf, then the high-pass) at each band's
/// centre.
fn k_power() -> &'static [f32; BANDS] {
    static GAINS: OnceLock<[f32; BANDS]> = OnceLock::new();
    GAINS.get_or_init(|| {
        let shelf = shelf_coefficients();
        let high_pass = high_pass_coefficients();
        std::array::from_fn(|band| {
            let w = 2.0 * PI * f64::from(centres()[band]) / K_RATE;
            (response_power(shelf, w) * response_power(high_pass, w)) as f32
        })
    })
}

/// A biquad's coefficients: numerator `b0 b1 b2`, denominator `1 a1 a2`.
type Biquad = ([f64; 3], [f64; 2]);

/// BS.1770's stage 1, the high shelf of about +4 dB from 1.7 kHz up, at [`K_RATE`].
fn shelf_coefficients() -> Biquad {
    let (f0, gain_db, q) = (1681.974450955533, 3.999843853973347, 0.7071752369554196);
    let k = (PI * f0 / K_RATE).tan();
    let vh = 10f64.powf(gain_db / 20.0);
    let vb = vh.powf(0.4996667741545416);
    let a0 = 1.0 + k / q + k * k;
    (
        [
            (vh + vb * k / q + k * k) / a0,
            2.0 * (k * k - vh) / a0,
            (vh - vb * k / q + k * k) / a0,
        ],
        [2.0 * (k * k - 1.0) / a0, (1.0 - k / q + k * k) / a0],
    )
}

/// BS.1770's stage 2, the high-pass at 38 Hz, at [`K_RATE`].
fn high_pass_coefficients() -> Biquad {
    let (f0, q) = (38.13547087602444, 0.5003270373238773);
    let k = (PI * f0 / K_RATE).tan();
    let a0 = 1.0 + k / q + k * k;
    (
        [1.0, -2.0, 1.0],
        [2.0 * (k * k - 1.0) / a0, (1.0 - k / q + k * k) / a0],
    )
}

/// The squared magnitude of a biquad's response at the angular frequency `w` (radians a sample).
fn response_power((b, a): Biquad, w: f64) -> f64 {
    let polynomial = |c0: f64, c1: f64, c2: f64| {
        let re = c0 + c1 * w.cos() + c2 * (2.0 * w).cos();
        let im = -(c1 * w.sin() + c2 * (2.0 * w).sin());
        re * re + im * im
    };
    polynomial(b[0], b[1], b[2]) / polynomial(1.0, a[0], a[1])
}
