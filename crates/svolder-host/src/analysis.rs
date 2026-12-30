// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What the sink plays, analysed for the visualizer: per channel [`BANDS`] bands at 1/24 octave
//! from [`LOW_HZ`] up, one byte each, the channels' RMS and peak levels, a beat flag, the tempo
//! and where the beat is, in a [`Frame`] [`FRAME_RATE`] times a second.
//!
//! An [`Analyser`] takes the interleaved stereo samples as they come and gives back the frames
//! they complete. Every frame reads the latest [`WINDOW`] samples of each channel through a Hann
//! window and one transform ([`fft::fft`]), so a band's value does not depend on how the
//! samples were cut up on their way in. It holds the window, where each band reads the
//! spectrum and its working buffers, so a frame costs two transforms and a few thousand
//! multiplications.
//!
//! A band's byte is its amplitude in dB, mapped linearly from [`BYTE_FLOOR_DB`] to 0 and
//! 255 to 0 dBFS ([`to_byte`]); the range is tuned for how music looks and no front end may take
//! it as fixed. A band is the power of the bins whose centre falls inside it, summed, as a
//! sine of amplitude A reads A in the band that holds it. Below about 200 Hz a band is
//! narrower than a bin: it reads the power at its centre, interpolated between the two bins
//! around it, so neighbouring low bands read the spectrum apart rather than the same bin.
//!
//! The beat is found in the 20–150 Hz range alone, in the time domain: each channel through a 20 Hz
//! high-pass and a 150 Hz low-pass of four poles (their energies add, so bass out of phase between
//! the channels does not cancel), the RMS of what comes through for every frame, and the rise of
//! that RMS from frame to frame as the onset curve. A transform of [`WINDOW`] samples smears an
//! onset over about 170 ms, so its flux would put every beat late; this one lands within a frame. A
//! frame is a beat when the rise stands out from the last second's (`Onsets::detect`).
//!
//! The tempo and the phase are the beat grid's (`grid.rs`): from what rises in the bottom, the middle and the top it holds a
//! tempo from 60 to 180 BPM and where the beat is, so a kick between two beats or a bar without one moves neither. The phase
//! counts from the hit itself, not from the frame that flags it, and is 0 before a first beat. After a second of silence in
//! the low range neither is given; the grid goes on counting for what plays next.
//!
//! A [`Frame`] can be turned back into the TUI's [`Block`] ([`Frame::block`]) so a TUI joined to
//! a daemon draws daemon frames with the code that draws its own captures.

use std::collections::VecDeque;
use std::f64::consts::PI;
use std::sync::OnceLock;

use crate::capture::{Block, Levels};
use crate::fft::{self, fft};
use crate::grid::{Grid, SLICE_RATE, TOP_HZ};

/// How many bands a channel has.
pub const BANDS: usize = 240;

/// The lowest band's lower edge, in Hz. Band `i` runs from `LOW_HZ · 2^(i/24)` to the next
/// edge, so the last one ends at 20 480 Hz; at a rate whose Nyquist is lower, the bands above it
/// read 0.
pub const LOW_HZ: f32 = 20.0;

/// Frames per second.
pub const FRAME_RATE: u32 = 30;

/// The samples, per channel, each frame's spectrum is taken over.
pub const WINDOW: usize = 8192;

/// The level, in dB below full scale, that [`to_byte`] puts at 0: a band at or below it is 0.
/// A tuning constant, not a promise to any front end.
pub const BYTE_FLOOR_DB: f32 = -72.0;

/// The amplitude (1.0 = full scale) from which a sample peak counts as an over: positive full
/// scale of 16-bit samples, 32767/32768. Every deeper format's full scale is above it. A peak
/// is an over when it is `>= OVER`. The tap's resampling (44.1 to 48 kHz) can overshoot square
/// content by up to 1.9 dB, so a hard-limited master may light an over its source never had.
pub const OVER: f32 = 32767.0 / 32768.0;

/// The slowest tempo [`Frame::bpm`] gives.
pub const MIN_BPM: f32 = 60.0;

/// The fastest tempo [`Frame::bpm`] gives.
pub const MAX_BPM: f32 = 180.0;

/// The frames the beat threshold looks back over: one second.
const THRESHOLD_FRAMES: usize = FRAME_RATE as usize;

/// The fewest frames between two beats: 8, about 0.27 s, which keeps one kick that takes two
/// frames to rise from counting twice and is faster than [`MAX_BPM`].
const REFRACTORY_FRAMES: u32 = 8;

/// The most a sample counts for, full scale being 1: an over is heard as one, and a broken driver's wild number does not
/// drown the seconds after it.
const WILD: f32 = 8.0;

/// The RMS of the 20–150 Hz range (amplitude, 1.0 = full scale) below which the range counts as
/// silent: about 66 dB under full scale.
const SILENT_RMS: f32 = 0.0005;

/// How many silent frames in a row, one second, end the tempo: the front ends schedule beats from
/// it, and nothing should pulse over silence.
const SILENCE_FRAMES: u32 = FRAME_RATE;

/// The rise in the low band's RMS (amplitude, 1.0 = full scale) below which nothing is a beat
/// however quiet the last second was: about 54 dB under full scale.
const MIN_RISE: f32 = 0.002;

/// The frames, from the first, whose rise is not counted: the filters start from rest, and
/// whatever the capture begins in the middle of looks like a step to them.
const SETTLING_FRAMES: u32 = 3;

/// How many standard deviations above the last second's mean a rise has to stand.
const RISE_DEVIATIONS: f32 = 1.2;

/// The power of a Hann window's bins that a sine spreads over, in units of the one at its peak:
/// its equivalent noise bandwidth of 1.5 bins.
const HANN_NOISE_BINS: f32 = 1.5;

/// How many samples of each channel the last of a frame's [`Frame::wave`] is taken from: about
/// 42.7 ms at 48 kHz: room for a scope to find a crossing in the first half and draw a period
/// after it for a tone down to about 48 Hz.
const WAVE_SPAN: usize = 2048;

/// How many samples of the capture are averaged into one byte of a [`Frame::wave`].
const WAVE_STEP: usize = 4;

/// How many bytes a [`Frame::wave`] holds per channel: 2048 samples, four to a byte.
pub const WAVE_HALF: usize = WAVE_SPAN / WAVE_STEP;

/// How many bytes a [`Frame::wave`] holds: the left channel's [`WAVE_HALF`], then the right's.
pub const WAVE_LEN: usize = 2 * WAVE_HALF;

/// One analysed [`FRAME_RATE`]th of a second of what the sink plays.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Frame {
    /// When the frame was captured, in milliseconds on the Unix clock
    /// ([`unix_ms`](crate::unix_ms)). An [`Analyser`] leaves it 0; whoever reads the capture
    /// stamps it.
    pub capture_ms: u64,
    /// The left channel's bands, each a byte on the scale [`to_byte`] describes.
    pub left: [u8; BANDS],
    /// The right channel's bands.
    pub right: [u8; BANDS],
    /// The levels over the frame's own [`FRAME_RATE`]th of a second, as bytes: left RMS, right
    /// RMS, left peak, right peak. The RMS bytes are [`to_byte`]; a peak byte is [`peak_byte`],
    /// whose 255 means an over.
    pub levels: [u8; 4],
    /// Whether a beat starts in this frame.
    pub beat: bool,
    /// The tempo, once the last few seconds hold one.
    pub bpm: Option<u16>,
    /// How far along the beat period this frame is, 0 at the beat to 255 just before the next;
    /// 0 without a tempo.
    pub phase: u8,
    /// A picture of the last 2048 samples of the frame (about 42.7 ms at 48 kHz) for a live
    /// oscilloscope: [`WAVE_HALF`] bytes of the left channel, then [`WAVE_HALF`] of the right,
    /// each a signed byte (`i8`) of the samples taken in fours (their mean, a box low-pass) at
    /// a fixed gain of 127 for full scale, clamped, with no automatic gain: quiet music is a
    /// small trace. A frame's window is longer than the step between two frames, so successive
    /// windows join into the sound itself at a quarter of the capture's rate and 8 bits, enough to
    /// follow speech: it goes only to those who may hear what the computer plays.
    pub wave: [i8; WAVE_LEN],
}

impl Frame {
    /// The TUI's [`Block`] for this frame: the [`BANDS`] re-binned to the sixteen of
    /// [`fft::BANDS`], and the RMS levels on the drawing scale ([`fft::scale`]), plus the levels as amplitudes
    /// (a peak byte of 255 is exactly [`OVER`]).
    ///
    /// A TUI band takes the loudest of the bands whose centre falls inside it, each the mean
    /// power of the two channels: that equals a mix of a mono signal and sits 3 dB under a
    /// hard-panned one. The bytes were rounded to a 0.28 dB step on the way here, which the
    /// drawing never shows.
    pub fn block(&self) -> Block {
        let mut loudest = [0.0f32; fft::BANDS];
        for (band, target) in tui_bands().iter().enumerate() {
            if let Some(target) = *target {
                let (l, r) = (
                    byte_amplitude(self.left[band]),
                    byte_amplitude(self.right[band]),
                );
                let mean = ((l * l + r * r) / 2.0).sqrt();
                loudest[target] = loudest[target].max(mean);
            }
        }
        Block {
            bands: loudest.map(fft::scale),
            left: fft::scale(byte_amplitude(self.levels[0])),
            right: fft::scale(byte_amplitude(self.levels[1])),
            levels: Levels {
                rms: [
                    byte_amplitude(self.levels[0]),
                    byte_amplitude(self.levels[1]),
                ],
                peak: [
                    peak_amplitude(self.levels[2]),
                    peak_amplitude(self.levels[3]),
                ],
            },
        }
    }
}

/// The byte an amplitude (1.0 = full scale) is sent as: its level in dB mapped linearly from
/// [`BYTE_FLOOR_DB`] → 0 to 0 dB → 255 and clamped. Zero, a negative amplitude or NaN is 0.
pub fn to_byte(amplitude: f32) -> u8 {
    if amplitude.is_nan() || amplitude <= 0.0 {
        return 0;
    }
    let db = 20.0 * amplitude.log10();
    ((db - BYTE_FLOOR_DB) / -BYTE_FLOOR_DB * 255.0)
        .round()
        .clamp(0.0, 255.0) as u8
}

/// The byte a sample peak (amplitude, 1.0 = full scale) is sent as: [`to_byte`] capped at 254,
/// and 255 only for a peak of [`OVER`] or more, so the top byte means an over and a master that
/// peaks at -0.1 dBFS does not read as one.
pub fn peak_byte(amplitude: f32) -> u8 {
    if amplitude >= OVER {
        255
    } else {
        to_byte(amplitude).min(254)
    }
}

/// The amplitude a byte stands for; 0 is silence, not the floor.
pub fn byte_amplitude(byte: u8) -> f32 {
    if byte == 0 {
        return 0.0;
    }
    let db = f32::from(byte) / 255.0 * -BYTE_FLOOR_DB + BYTE_FLOOR_DB;
    10f32.powf(db / 20.0)
}

/// The amplitude a peak byte stands for: 255, an over, is exactly [`OVER`].
pub fn peak_amplitude(byte: u8) -> f32 {
    if byte == 255 {
        OVER
    } else {
        byte_amplitude(byte)
    }
}

/// The [`BANDS`] + 1 band edges in Hz, a 1/24 octave apart from [`LOW_HZ`]; band `i` runs from
/// edge `i` up to edge `i + 1`.
pub fn band_edges() -> [f32; BANDS + 1] {
    std::array::from_fn(|i| (f64::from(LOW_HZ) * (i as f64 / 24.0).exp2()) as f32)
}

/// For each of the [`BANDS`], the band of the TUI's sixteen its centre falls in, if any.
fn tui_bands() -> &'static [Option<usize>; BANDS] {
    static MAP: OnceLock<[Option<usize>; BANDS]> = OnceLock::new();
    MAP.get_or_init(|| {
        let tui = fft::band_edges();
        std::array::from_fn(|band| {
            let centre = f64::from(LOW_HZ) * ((band as f64 + 0.5) / 24.0).exp2();
            (0..fft::BANDS).find(|&t| f64::from(tui[t]) <= centre && centre < f64::from(tui[t + 1]))
        })
    })
}

/// Where one band reads the power spectrum.
#[derive(Debug, Clone, Copy)]
enum Reading {
    /// The sum of the bins from a start to an end (exclusive).
    Sum(usize, usize),
    /// Between bin `.0` and the next, `.1` of the way.
    Between(usize, f32),
    /// Above the highest frequency there is.
    Beyond,
}

/// Turns interleaved stereo samples into [`Frame`]s.
#[derive(Debug)]
pub struct Analyser {
    /// The sample rate, in Hz.
    rate: u32,
    /// The periodic Hann window, [`WINDOW`] weights.
    window: Vec<f32>,
    /// Where each band reads the spectrum.
    readings: Vec<Reading>,
    /// The latest [`WINDOW`] samples of each channel, a ring that `at` is the oldest of.
    ring: [Vec<f32>; 2],
    at: usize,
    /// The working halves of the transform.
    re: Vec<f32>,
    im: Vec<f32>,
    /// The power of each bin of the channel being read, on the amplitude scale of the band
    /// bytes.
    power: Vec<f32>,
    /// What came in since the last frame: the sum of squares, the peak and the count, per
    /// channel.
    squares: [f64; 2],
    peaks: [f32; 2],
    count: u32,
    /// 30 per sample; a frame is due each time it passes the rate, which spreads the frames
    /// evenly over rates that 30 does not divide.
    due: u32,
    onsets: Onsets,
}

impl Analyser {
    /// An analyser of samples taken at `rate_hz`.
    pub fn new(rate_hz: u32) -> Self {
        let rate = rate_hz.max(1);
        let width = f64::from(rate) / WINDOW as f64;
        let last = WINDOW / 2;
        let edges = band_edges();
        let readings = (0..BANDS)
            .map(|band| {
                let (low, high) = (f64::from(edges[band]), f64::from(edges[band + 1]));
                let start = ((low / width).ceil() as usize).min(last + 1);
                let end = ((high / width).ceil() as usize).min(last + 1);
                if start < end {
                    return Reading::Sum(start, end);
                }
                let centre = (low * high).sqrt() / width;
                if centre >= last as f64 {
                    return Reading::Beyond;
                }
                Reading::Between(centre.floor() as usize, centre.fract() as f32)
            })
            .collect();
        let window = (0..WINDOW)
            .map(|n| (0.5 - 0.5 * (2.0 * PI * n as f64 / WINDOW as f64).cos()) as f32)
            .collect();
        Self {
            rate,
            window,
            readings,
            ring: [vec![0.0; WINDOW], vec![0.0; WINDOW]],
            at: 0,
            re: vec![0.0; WINDOW],
            im: vec![0.0; WINDOW],
            power: vec![0.0; WINDOW / 2 + 1],
            squares: [0.0; 2],
            peaks: [0.0; 2],
            count: 0,
            due: 0,
            onsets: Onsets::new(rate),
        }
    }

    /// Take `interleaved` samples (left, right, left, …) and give the frames they complete,
    /// [`FRAME_RATE`] a second whatever the size of the pieces they come in. A sample that is
    /// not a number counts as silence, one far over full scale as an over; a trailing half frame is dropped.
    pub fn push(&mut self, interleaved: &[f32]) -> Vec<Frame> {
        let mut frames = Vec::new();
        let (pairs, _) = interleaved.as_chunks::<2>();
        for pair in pairs {
            let sample = |s: f32| {
                if s.is_finite() {
                    s.clamp(-WILD, WILD)
                } else {
                    0.0
                }
            };
            let (l, r) = (sample(pair[0]), sample(pair[1]));
            self.ring[0][self.at] = l;
            self.ring[1][self.at] = r;
            self.at = (self.at + 1) % WINDOW;
            for (channel, s) in [l, r].into_iter().enumerate() {
                self.squares[channel] += f64::from(s) * f64::from(s);
                self.peaks[channel] = self.peaks[channel].max(s.abs());
            }
            self.count += 1;
            self.onsets.sample(l, r);
            self.due += FRAME_RATE;
            if self.due >= self.rate {
                self.due -= self.rate;
                frames.push(self.frame());
            }
        }
        frames
    }

    /// The frame of what has come in so far.
    fn frame(&mut self) -> Frame {
        let left = self.bands(0);
        let right = self.bands(1);
        let count = f64::from(self.count.max(1));
        let rms = |channel: usize| to_byte((self.squares[channel] / count).sqrt() as f32);
        let levels = [
            rms(0),
            rms(1),
            peak_byte(self.peaks[0]),
            peak_byte(self.peaks[1]),
        ];
        self.squares = [0.0; 2];
        self.peaks = [0.0; 2];
        self.count = 0;
        let (beat, bpm, phase) = self.onsets.frame();
        Frame {
            capture_ms: 0,
            left,
            right,
            levels,
            beat,
            bpm,
            phase,
            wave: self.wave(),
        }
    }

    /// The [`Frame::wave`] of the latest [`WAVE_SPAN`] samples of each channel, read from the
    /// ring in place: nothing is allocated.
    fn wave(&self) -> [i8; WAVE_LEN] {
        let mut wave = [0i8; WAVE_LEN];
        for (channel, half) in wave.as_chunks_mut::<WAVE_HALF>().0.iter_mut().enumerate() {
            let ring = &self.ring[channel];
            // The oldest of the span is WAVE_SPAN samples behind the next to be written.
            let first = self.at + WINDOW - WAVE_SPAN;
            for (n, slot) in half.iter_mut().enumerate() {
                let sum: f32 = (0..WAVE_STEP)
                    .map(|k| ring[(first + WAVE_STEP * n + k) % WINDOW])
                    .sum();
                let mean = sum / WAVE_STEP as f32;
                *slot = (mean * 127.0).round().clamp(-127.0, 127.0) as i8;
            }
        }
        wave
    }

    /// The band bytes of one channel's latest [`WINDOW`] samples.
    fn bands(&mut self, channel: usize) -> [u8; BANDS] {
        let ring = &self.ring[channel];
        for (n, slot) in self.re.iter_mut().enumerate() {
            *slot = ring[(self.at + n) % WINDOW] * self.window[n];
        }
        self.im.fill(0.0);
        fft(&mut self.re, &mut self.im);
        // A sine of amplitude A lands in its bin as A·N/2, times the Hann window's coherent gain
        // of 1/2; the power it spreads over the bins around it is 1.5 times its peak bin's.
        let gain = 4.0 / WINDOW as f32;
        let norm = gain * gain / HANN_NOISE_BINS;
        for (k, power) in self.power.iter_mut().enumerate() {
            *power = (self.re[k] * self.re[k] + self.im[k] * self.im[k]) * norm;
        }
        let mut bands = [0u8; BANDS];
        for (band, reading) in self.readings.iter().enumerate() {
            let power = match *reading {
                Reading::Sum(start, end) => self.power[start..end].iter().sum(),
                Reading::Between(k, t) => self.power[k] * (1.0 - t) + self.power[k + 1] * t,
                Reading::Beyond => 0.0,
            };
            bands[band] = to_byte(power.sqrt());
        }
        bands
    }
}

/// A second-order filter, in `f64` since its poles sit close to the unit circle at 20 Hz.
#[derive(Debug, Clone, Copy)]
struct Biquad {
    b: [f64; 3],
    a: [f64; 2],
    x: [f64; 2],
    y: [f64; 2],
}

impl Biquad {
    /// A Butterworth low-pass (`high` false) or high-pass at `hz`, for samples at `rate`.
    fn new(rate: u32, hz: f64, high: bool) -> Self {
        let w = 2.0 * PI * hz / f64::from(rate);
        let alpha = w.sin() / (2.0 * std::f64::consts::FRAC_1_SQRT_2);
        let c = w.cos();
        let a0 = 1.0 + alpha;
        let b = if high {
            let edge = 1.0 + c;
            [edge / 2.0, -edge, edge / 2.0]
        } else {
            let edge = 1.0 - c;
            [edge / 2.0, edge, edge / 2.0]
        };
        Self {
            b: b.map(|v| v / a0),
            a: [-2.0 * c / a0, (1.0 - alpha) / a0],
            x: [0.0; 2],
            y: [0.0; 2],
        }
    }

    fn run(&mut self, input: f64) -> f64 {
        let y = self.b[0] * input + self.b[1] * self.x[0] + self.b[2] * self.x[1]
            - self.a[0] * self.y[0]
            - self.a[1] * self.y[1];
        self.x = [input, self.x[0]];
        self.y = [y, self.y[0]];
        y
    }
}

/// The 20–150 Hz range of one channel: a 20 Hz high-pass, then a 150 Hz low-pass in two stages.
#[derive(Debug, Clone, Copy)]
struct Range {
    high_pass: Biquad,
    low_pass: [Biquad; 2],
}

impl Range {
    fn new(rate: u32) -> Self {
        Self {
            high_pass: Biquad::new(rate, 20.0, true),
            low_pass: [Biquad::new(rate, 150.0, false); 2],
        }
    }

    fn run(&mut self, input: f64) -> f64 {
        let [first, second] = &mut self.low_pass;
        second.run(first.run(self.high_pass.run(input)))
    }
}

/// Finds the beats and the tempo from the 20–150 Hz range of what comes in.
#[derive(Debug)]
struct Onsets {
    /// The filters of the left and the right channel.
    range: [Range; 2],
    /// The high-pass of the top of each, for the grid.
    top: [Biquad; 2],
    /// The energy of the bottom, of all and of the top since the last slice, how many samples, and [`SLICE_RATE`] a sample.
    slice: [f64; 3],
    slice_count: u32,
    slice_due: u32,
    rate: u32,
    /// The tempo and where the beat is.
    grid: Grid,
    /// The sum of squares of what came through both since the last frame, and how many samples.
    sum: f64,
    count: u32,
    /// The RMS of the last frame.
    previous: f32,
    /// The rise of the RMS, one per frame, the newest last: the onset curve.
    curve: VecDeque<f32>,
    /// Frames since the last beat; `None` before the first one, and again after silence.
    since_beat: Option<u32>,
    /// How many frames in a row the range has been silent.
    quiet: u32,
    /// Frames still to go before the filters have settled and a rise means something.
    settling: u32,
}

impl Onsets {
    fn new(rate: u32) -> Self {
        Self {
            range: [Range::new(rate); 2],
            top: [Biquad::new(rate, TOP_HZ, true); 2],
            slice: [0.0; 3],
            slice_count: 0,
            slice_due: 0,
            rate,
            grid: Grid::new(),
            sum: 0.0,
            count: 0,
            previous: 0.0,
            curve: VecDeque::with_capacity(THRESHOLD_FRAMES + 1),
            since_beat: None,
            quiet: 0,
            settling: SETTLING_FRAMES,
        }
    }

    /// Take one sample of each channel. Each is filtered on its own and their energies add, so
    /// bass that is out of phase between the channels does not cancel.
    fn sample(&mut self, left: f32, right: f32) {
        let [l, r] = &mut self.range;
        let (l, r) = (l.run(f64::from(left)), r.run(f64::from(right)));
        let low = (l * l + r * r) / 2.0;
        self.sum += low;
        self.count += 1;
        let [l, r] = &mut self.top;
        let (l, r) = (l.run(f64::from(left)), r.run(f64::from(right)));
        self.slice[0] += low;
        self.slice[1] += f64::from(left * left + right * right) / 2.0;
        self.slice[2] += (l * l + r * r) / 2.0;
        self.slice_count += 1;
        self.slice_due += SLICE_RATE;
        if self.slice_due >= self.rate {
            self.slice_due -= self.rate;
            let count = f64::from(self.slice_count);
            let [low, all, top] = self.slice;
            let levels = [low, (all - low - top).max(0.0), top];
            self.grid.slice(
                levels.map(|sum| (sum / count).sqrt() as f32),
                self.settling == 0,
            );
            self.slice = [0.0; 3];
            self.slice_count = 0;
        }
    }

    /// End a frame: whether it holds a beat, the tempo and the phase.
    fn frame(&mut self) -> (bool, Option<u16>, u8) {
        let rms = (self.sum / f64::from(self.count.max(1))).sqrt() as f32;
        self.sum = 0.0;
        self.count = 0;
        let rise = if self.settling > 0 {
            self.settling -= 1;
            0.0
        } else {
            (rms - self.previous).max(0.0)
        };
        self.previous = rms;
        let beat = self.detect(rise);
        self.quiet = if rms < SILENT_RMS {
            self.quiet.saturating_add(1)
        } else {
            0
        };
        if self.quiet >= SILENCE_FRAMES {
            // Nothing to follow: no tempo is given. The grid keeps the count for what plays next.
            self.curve.clear();
            self.since_beat = None;
            self.grid.rest();
            return (false, None, 0);
        }
        self.curve.push_back(rise);
        if self.curve.len() > THRESHOLD_FRAMES {
            self.curve.pop_front();
        }
        self.since_beat = if beat {
            Some(0)
        } else {
            self.since_beat.map(|frames| frames.saturating_add(1))
        };
        let Some((bpm, place)) = self.grid.frame() else {
            return (beat, None, 0);
        };
        (beat, Some(bpm), (place * 255.0) as u8)
    }

    /// Whether `rise` is a beat: more than [`MIN_RISE`], more than the last second's mean by
    /// [`RISE_DEVIATIONS`] of its deviations, the first of its kind for [`REFRACTORY_FRAMES`].
    fn detect(&self, rise: f32) -> bool {
        if rise < MIN_RISE
            || self
                .since_beat
                .is_some_and(|frames| frames < REFRACTORY_FRAMES)
        {
            return false;
        }
        let recent = self.curve.iter().rev().take(THRESHOLD_FRAMES);
        let n = recent.len().max(1) as f32;
        let mean = recent.clone().sum::<f32>() / n;
        let variance = recent.map(|v| (v - mean) * (v - mean)).sum::<f32>() / n;
        rise > mean + RISE_DEVIATIONS * variance.sqrt()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fft::{self, scale};
    use std::f32::consts::PI;
    use std::f64::consts::PI as PI64;

    const RATE: u32 = 48_000;

    /// Interleaved stereo: a sine at `frequency`, `left` and `right` its amplitude per channel.
    fn stereo(frequency: f32, left: f32, right: f32, seconds: f32) -> Vec<f32> {
        (0..(RATE as f32 * seconds) as usize)
            .flat_map(|n| {
                let s = (2.0 * PI * frequency * n as f32 / RATE as f32).sin();
                [left * s, right * s]
            })
            .collect()
    }

    /// A mono kick drum every `60 / bpm` seconds: a 60 Hz sine that dies away in about 100 ms,
    /// over a steady 1 kHz tone the beat detector has to ignore.
    fn kicks(bpm: f32, seconds: f32) -> Vec<f32> {
        let period = (RATE as f32 * 60.0 / bpm) as usize;
        (0..(RATE as f32 * seconds) as usize)
            .flat_map(|n| {
                let t = (n % period) as f32 / RATE as f32;
                let kick = 0.8 * (2.0 * PI * 60.0 * t).sin() * (-t / 0.05).exp();
                let hiss = 0.05 * (2.0 * PI * 1_000.0 * n as f32 / RATE as f32).sin();
                [kick + hiss, kick + hiss]
            })
            .collect()
    }

    fn band_of(frequency: f32) -> usize {
        let edges = band_edges();
        (0..BANDS)
            .find(|&band| edges[band] <= frequency && frequency < edges[band + 1])
            .expect("the frequency is inside the bands")
    }

    fn loudest(bands: &[u8; BANDS]) -> usize {
        (0..BANDS).max_by_key(|&band| bands[band]).unwrap()
    }

    /// The frames of `samples`, pushed in one go.
    fn frames(samples: &[f32]) -> Vec<Frame> {
        Analyser::new(RATE).push(samples)
    }

    #[test]
    fn a_sine_lands_in_its_band() {
        let all = frames(&stereo(1_000.0, 0.5, 0.0, 0.5));
        let frame = all.last().expect("frames");
        let band = band_of(1_000.0);
        assert_eq!(loudest(&frame.left), band, "{:?}", frame.left);
        // Half scale is 6 dB down: 66 of the 72 dB of the range.
        let expected = 255.0 * (72.0 - 6.02) / 72.0;
        assert!(
            (f32::from(frame.left[band]) - expected).abs() < 8.0,
            "{} against {expected}",
            frame.left[band]
        );
        // The far side of the spectrum is quiet, and the right channel holds nothing at all.
        assert!(frame.left[band - 40] < 20 && frame.left[band + 40] < 20);
        assert!(frame.right.iter().all(|&b| b == 0), "{:?}", frame.right);
        let swapped = frames(&stereo(1_000.0, 0.0, 0.5, 0.5));
        let frame = swapped.last().unwrap();
        assert_eq!(loudest(&frame.right), band);
        assert!(frame.left.iter().all(|&b| b == 0));
    }

    #[test]
    fn a_sine_lands_in_its_band_across_the_range() {
        for frequency in [60.0, 100.0, 440.0, 3_000.0, 10_000.0, 18_000.0] {
            let all = frames(&stereo(frequency, 0.5, 0.5, 0.5));
            let frame = all.last().unwrap();
            let found = loudest(&frame.left);
            assert!(
                found.abs_diff(band_of(frequency)) <= 1,
                "{frequency} Hz: band {found} against {}",
                band_of(frequency)
            );
        }
    }

    #[test]
    fn the_levels_are_rms_and_peak_per_channel() {
        let all = frames(&stereo(1_000.0, 0.5, 0.25, 0.5));
        let [rms_l, rms_r, peak_l, peak_r] = all.last().unwrap().levels;
        let byte = |db: f32| 255.0 * (72.0 + db) / 72.0;
        let near = |got: u8, db: f32| (f32::from(got) - byte(db)).abs() < 4.0;
        assert!(near(rms_l, -9.03), "{rms_l}");
        assert!(near(rms_r, -15.05), "{rms_r}");
        assert!(near(peak_l, -6.02), "{peak_l}");
        assert!(near(peak_r, -12.04), "{peak_r}");
    }

    #[test]
    fn the_top_peak_byte_means_an_over() {
        assert_eq!(peak_byte(OVER), 255);
        assert_eq!(peak_byte(1.0), 255);
        assert_eq!(peak_byte(0.9999), 254);
        assert_eq!(peak_byte(10f32.powf(-0.1 / 20.0)), 254);
        assert_eq!(peak_byte(0.0), 0);
        assert_eq!(peak_byte(f32::NAN), 0);
        assert_eq!(to_byte(10f32.powf(-0.1 / 20.0)), 255);
    }

    #[test]
    fn a_full_scale_square_peaks_at_255_and_a_near_one_at_254() {
        let square = |level: f32| -> Vec<f32> {
            (0..RATE as usize)
                .flat_map(|n| {
                    let s = if (n / 24) % 2 == 0 { level } else { -level };
                    [s, s]
                })
                .collect()
        };
        let full = frames(&square(32767.0 / 32768.0));
        assert_eq!(full.last().unwrap().levels[2..], [255, 255]);
        let near = frames(&square(10f32.powf(-0.1 / 20.0)));
        assert_eq!(near.last().unwrap().levels[2..], [254, 254]);
        assert_eq!(near.last().unwrap().levels[..2], [255, 255]);
    }

    #[test]
    fn a_frame_gives_its_block_the_level_amplitudes() {
        let mut frame = frames(&vec![0.0; RATE as usize / 10])[0];
        frame.levels = [200, 100, 255, 100];
        let levels = frame.block().levels;
        assert_eq!(levels.peak[0], OVER);
        assert_eq!(levels.rms[0], byte_amplitude(200));
        assert_eq!(levels.rms[1], byte_amplitude(100));
        assert_eq!(levels.peak[1], byte_amplitude(100));
        frame.levels = [0; 4];
        assert_eq!(frame.block().levels, Default::default());
    }

    #[test]
    fn silence_is_all_zero_and_no_beat() {
        let all = frames(&vec![0.0; RATE as usize * 2 * 2]);
        assert_eq!(all.len(), 60);
        for frame in &all {
            assert_eq!(frame.left, [0; BANDS]);
            assert_eq!(frame.right, [0; BANDS]);
            assert_eq!(frame.levels, [0; 4]);
            assert!(!frame.beat);
            assert_eq!(frame.bpm, None);
            assert_eq!(frame.phase, 0);
        }
    }

    #[test]
    fn a_sample_that_is_not_a_number_counts_as_silence() {
        let mut samples = vec![0.0; RATE as usize / 2];
        samples[10] = f32::NAN;
        samples[1_001] = f32::INFINITY;
        let all = frames(&samples);
        assert!(
            all.iter()
                .all(|f| f.levels == [0; 4] && f.left == [0; BANDS])
        );
    }

    #[test]
    fn a_120_bpm_kick_gives_beats_and_tempo() {
        let all = frames(&kicks(120.0, 4.0));
        let beats = all.iter().filter(|f| f.beat).count();
        // Eight kicks in four seconds: the detector sees all of them, once each.
        assert!((7..=8).contains(&beats), "{beats} beats");
        let bpm = all.last().unwrap().bpm.expect("a tempo after four seconds");
        assert!(bpm.abs_diff(120) <= 2, "{bpm} bpm");
        // The beat frames are the kicks, half a second (15 frames) apart.
        let at: Vec<usize> = (0..all.len()).filter(|&i| all[i].beat).collect();
        for pair in at.windows(2) {
            assert!((14..=16).contains(&(pair[1] - pair[0])), "{at:?}");
        }
        // The phase is 0 where the kick is (the frame that flags it ends up to a frame and a half later) and grows towards
        // the next.
        let last = *at.last().unwrap();
        assert!(all[last].phase < 26, "{}", all[last].phase);
        assert!(all[last + 7].phase > 100 && all[last + 7].phase < 150);
    }

    /// Mono drums as they are played: from beat `from` to beat `to`, a kick at each of `kicks` (beats of a bar of four), a
    /// snare on the second and the fourth beat, a hat on every eighth, all over a soft bass note. No `kicks`: the note alone.
    fn drums(bpm: f64, from: f64, to: f64, kicks: &[f64]) -> Vec<f32> {
        let rate = f64::from(RATE);
        let mut noise = 1u32;
        ((from * 60.0 / bpm * rate) as usize..(to * 60.0 / bpm * rate) as usize)
            .flat_map(|n| {
                let (t, second) = (n as f64 / rate, 60.0 / bpm);
                let beat = (t / second) % 4.0;
                let since = |at: f64| (beat - at).rem_euclid(4.0) * second;
                noise = noise.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                let hiss = f64::from(noise) / f64::from(u32::MAX) * 2.0 - 1.0;
                let mut s = 0.04 * (2.0 * PI64 * 55.0 * t).sin();
                if !kicks.is_empty() {
                    for &at in kicks {
                        s +=
                            0.6 * (2.0 * PI64 * 55.0 * since(at)).sin() * (-since(at) / 0.06).exp();
                    }
                    for at in [1.0, 3.0] {
                        let t = since(at);
                        s += (0.25 * hiss + 0.2 * (2.0 * PI64 * 190.0 * t).sin())
                            * (-t / 0.05).exp();
                    }
                    s += 0.05 * hiss * (-((beat * 2.0).fract() / 2.0 * second) / 0.015).exp();
                }
                [s as f32; 2]
            })
            .collect()
    }

    /// How far, in beats, the phase of frame `i` is from a beat that lies at `beat` when the frame ends.
    fn off(frame: &Frame, beat: f64) -> f64 {
        let off = f64::from(frame.phase) / 256.0 - beat;
        off - off.round()
    }

    /// Kicks between the beats, and none on the third: the tempo is the one that is counted (neither half of it nor two
    /// thirds), to one BPM, and the phase is the beat's and stays there.
    #[test]
    fn a_broken_beat_keeps_its_tempo_and_its_phase() {
        for (bpm, kicks) in [
            (172.0, &[0.0, 2.5][..]),
            (131.5, &[0.0, 1.5, 2.75]),
            (124.0, &[0.0, 1.0, 2.0, 3.0]),
            (91.4, &[0.0, 0.75, 2.5]),
        ] {
            let all = frames(&drums(bpm, 0.0, bpm / 3.0, kicks));
            for (i, frame) in all.iter().enumerate().skip(8 * 30) {
                let found = frame
                    .bpm
                    .unwrap_or_else(|| panic!("{bpm}: no tempo in frame {i}"));
                assert!(
                    (f64::from(found) - bpm).abs() <= 1.0,
                    "{bpm}: {found} in frame {i}"
                );
                let beat = (i + 1) as f64 / 30.0 * bpm / 60.0;
                assert!(
                    off(frame, beat).abs() < 0.125,
                    "{bpm}: {} off in frame {i}",
                    off(frame, beat)
                );
            }
        }
    }

    /// Eight bars with no drums at all: the beat that comes back is where it was, and is so from its first hit on.
    #[test]
    fn the_beat_after_a_break_is_where_it_was() {
        let bpm = 124.0;
        let mut samples = drums(bpm, 0.0, 32.0, &[0.0, 1.0, 2.0, 3.0]);
        samples.extend(drums(bpm, 32.0, 64.0, &[]));
        samples.extend(drums(bpm, 64.0, 80.0, &[0.0, 1.0, 2.0, 3.0]));
        let all = frames(&samples);
        let back = (64.0 * 60.0 / bpm * 30.0) as usize;
        for (i, frame) in all.iter().enumerate().skip(back + 15) {
            assert!(
                frame.bpm.is_none_or(|found| found.abs_diff(124) <= 1),
                "{:?} in frame {i}",
                frame.bpm
            );
            if frame.bpm.is_some() {
                let beat = (i + 1) as f64 / 30.0 * bpm / 60.0;
                assert!(
                    off(frame, beat).abs() < 0.125,
                    "{} off in frame {i}",
                    off(frame, beat)
                );
            }
        }
        assert!(all.last().unwrap().bpm.is_some());
    }

    /// Another song, or another place in the same one: the tempo and the place of the beat are the new ones within eight
    /// bars, for a tempo close by too.
    #[test]
    fn another_song_is_followed_within_eight_bars() {
        for (before, bpm) in [
            (127.0, 174.0),
            (174.0, 92.0),
            (127.0, 124.0),
            (124.0, 124.0),
        ] {
            let mut samples = drums(before, 0.0, 48.0, &[0.0, 1.0, 2.0, 3.0]);
            let start = samples.len() / 2;
            samples.extend(drums(bpm, 1.6, 1.6 + 60.0, &[0.0, 1.0, 2.0, 3.0]));
            let all = frames(&samples);
            let at =
                |i: usize| ((i + 1) as f64 * 1600.0 - start as f64) / f64::from(RATE) * bpm / 60.0;
            for (i, frame) in all.iter().enumerate().filter(|&(i, _)| at(i) > 32.0) {
                let found = frame
                    .bpm
                    .unwrap_or_else(|| panic!("{before} to {bpm}: no tempo in frame {i}"));
                assert!(
                    (f64::from(found) - bpm).abs() <= 1.0,
                    "{before} to {bpm}: {found}"
                );
                let off = off(frame, at(i) + 1.6);
                assert!(off.abs() < 0.125, "{before} to {bpm}: {off} off");
            }
        }
    }

    /// Kicks that come when they like are hits, and flagged as such, but hardly ever a tempo.
    #[test]
    fn hits_at_random_are_no_tempo() {
        let mut random = 7u32;
        let mut samples = Vec::new();
        while samples.len() < RATE as usize * 2 * 60 {
            random = random.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            let gap = 0.15 + 0.9 * (random >> 8) as f32 / (1 << 24) as f32;
            samples.extend((0..(gap * RATE as f32) as usize).flat_map(|n| {
                let t = n as f32 / RATE as f32;
                [0.8 * (2.0 * PI * 60.0 * t).sin() * (-t / 0.05).exp(); 2]
            }));
        }
        let all = frames(&samples);
        let given = all.iter().filter(|f| f.bpm.is_some()).count();
        assert!(all.iter().filter(|f| f.beat).count() > 60);
        assert!(
            given * 10 < all.len(),
            "a tempo in {given} of {} frames",
            all.len()
        );
    }

    /// A steady tone or chord ripples from one slice to the next, a little: that is no beat. (One below about 300 Hz reaches
    /// the bottom band, and is still taken for one.)
    #[test]
    fn a_steady_sound_has_no_tempo() {
        let mut with_one = Vec::new();
        for tones in [
            &[330.0][..],
            &[440.0],
            &[1_700.0],
            &[440.0, 554.4, 659.3, 2_093.0],
        ] {
            // from the start, and after a silence
            let samples: Vec<f32> = (0..RATE * 14)
                .flat_map(|n| {
                    let t = f64::from(n) / f64::from(RATE);
                    if (4.0..6.0).contains(&t) {
                        return [0.0; 2];
                    }
                    let sum: f64 = tones
                        .iter()
                        .map(|hz| (std::f64::consts::TAU * hz * t).sin())
                        .sum();
                    [(0.1 * sum) as f32; 2]
                })
                .collect();
            let all = frames(&samples);
            if let Some(first) = all.iter().position(|f| f.bpm.is_some()) {
                with_one.push((tones, first, all[first].bpm));
            }
        }
        assert!(with_one.is_empty(), "a tempo in some frames: {with_one:?}");
    }

    #[test]
    fn other_tempos_come_out_within_two_bpm() {
        for bpm in [64.0, 87.0, 90.0, 128.0, 160.0, 174.0] {
            let all = frames(&kicks(bpm, 8.0));
            let found = all
                .last()
                .unwrap()
                .bpm
                .expect("a tempo after eight seconds");
            assert!(
                f32::from(found.abs_diff(bpm as u16)) <= 2.0,
                "{bpm}: {found}"
            );
        }
    }

    /// Music, then digital silence: the tempo and the phase end within about a second of the
    /// low band falling silent, and nothing pulses over the silence.
    #[test]
    fn the_tempo_ends_within_a_second_of_the_music_stopping() {
        let mut samples = kicks(120.0, 4.0);
        let music = samples.len() / 2;
        samples.extend(vec![0.0; RATE as usize * 2 * 3]);
        let all = frames(&samples);
        assert_eq!(all.len(), 7 * 30);
        assert!(all[119].bpm.is_some(), "no tempo while the music plays");
        // The last kick, at 3.5 s, has died away by 4.0 s; a second later nothing is reported.
        let silent_from = music / 1600 + 30;
        for (i, frame) in all.iter().enumerate().skip(silent_from + 5) {
            assert_eq!(
                (frame.beat, frame.bpm, frame.phase),
                (false, None, 0),
                "frame {i}"
            );
        }
        // And a new tempo is found from what plays next.
        samples.extend(kicks(90.0, 6.0));
        let all = frames(&samples);
        let bpm = all.last().unwrap().bpm.expect("a tempo again");
        assert!(bpm.abs_diff(90) <= 2, "{bpm}");
    }

    /// Drums too quiet for a beat to be flagged still have their tempo, and the phase is theirs: a page that counts from it
    /// pulses on the beat, not in every frame.
    #[test]
    fn a_quiet_song_has_its_phase_without_a_flagged_beat() {
        let quiet: Vec<f32> = drums(124.0, 0.0, 32.0, &[0.0, 1.0, 2.0, 3.0])
            .iter()
            .map(|s| s * 0.006)
            .collect();
        let all = frames(&quiet);
        assert!(all.iter().all(|f| !f.beat), "a beat under the floor");
        let told: Vec<usize> = (0..all.len()).filter(|&i| all[i].bpm.is_some()).collect();
        assert!(told.len() > all.len() / 2, "{} frames", told.len());
        for i in told {
            let beat = f64::from(i as u32 + 1) / f64::from(FRAME_RATE) * 124.0 / 60.0;
            let off = off(&all[i], beat);
            assert!(off.abs() < 0.12, "frame {i}: {off:.2} of a beat");
        }
    }

    /// A sample far over full scale (a broken driver's) is an over like any other: the tempo stays.
    #[test]
    fn one_wild_sample_costs_no_tempo() {
        for wild in [4.0, 1e6, 1e20, f32::MAX, f32::MIN] {
            let mut samples = drums(124.0, 0.0, 48.0, &[0.0, 1.0, 2.0, 3.0]);
            let at = samples.len() / 2;
            samples[at] = wild;
            let all = frames(&samples);
            let missing = all[all.len() / 2..].iter().filter(|f| f.bpm.is_none());
            assert_eq!(missing.count(), 0, "after {wild:e}");
        }
    }

    /// Wide bass, the two channels in opposite phase, still beats: it is the energy of each
    /// channel that counts, not their mix, which is silent.
    #[test]
    fn out_of_phase_kicks_are_still_beats() {
        let kicks = kicks(120.0, 4.0);
        let flipped: Vec<f32> = kicks
            .as_chunks::<2>()
            .0
            .iter()
            .flat_map(|pair| [pair[0], -pair[1]])
            .collect();
        let all = frames(&flipped);
        let beats = all.iter().filter(|f| f.beat).count();
        assert!((7..=8).contains(&beats), "{beats} beats");
        let bpm = all.last().unwrap().bpm.expect("a tempo");
        assert!(bpm.abs_diff(120) <= 2, "{bpm}");
    }

    #[test]
    fn a_steady_tone_is_not_a_beat() {
        let all = frames(&stereo(1_000.0, 0.5, 0.5, 3.0));
        assert!(all.iter().all(|f| !f.beat));
        assert!(all.iter().all(|f| f.bpm.is_none()));
    }

    #[test]
    fn frames_come_at_30_per_second() {
        let samples = stereo(440.0, 0.3, 0.3, 2.0);
        assert_eq!(frames(&samples).len(), 60);
        // However the samples are cut up before they are pushed.
        let mut analyser = Analyser::new(RATE);
        let pushed: usize = samples
            .chunks(2 * 1_000)
            .map(|chunk| analyser.push(chunk).len())
            .sum();
        assert_eq!(pushed, 60);
        // At a rate that 30 does not divide, the count still comes out.
        let mut odd = Analyser::new(44_100);
        let one_second = vec![0.0; 44_100 * 2];
        assert_eq!(odd.push(&one_second).len(), 30);
    }

    #[test]
    fn mono_gives_equal_channels() {
        let all = frames(&stereo(1_000.0, 0.4, 0.4, 0.5));
        for frame in &all {
            assert_eq!(frame.left, frame.right);
            assert_eq!(frame.levels[0], frame.levels[1]);
            assert_eq!(frame.levels[2], frame.levels[3]);
        }
        assert!(all.last().unwrap().left.iter().any(|&b| b > 100));
    }

    #[test]
    fn a_frame_rebins_to_the_tuis_sixteen_bands() {
        let all = frames(&stereo(1_000.0, 0.5, 0.5, 0.5));
        let block = all.last().unwrap().block();
        let edges = fft::band_edges();
        let loudest = (0..fft::BANDS)
            .max_by(|&a, &b| block.bands[a].total_cmp(&block.bands[b]))
            .unwrap();
        assert!(edges[loudest] <= 1_000.0 && 1_000.0 < edges[loudest + 1]);
        assert!((block.bands[loudest] - scale(0.5)).abs() < 0.1, "{block:?}");
        assert!(
            (block.left - scale(0.5 / 2f32.sqrt())).abs() < 0.02,
            "{block:?}"
        );
        assert!(
            (block.right - scale(0.5 / 2f32.sqrt())).abs() < 0.02,
            "{block:?}"
        );
        // Panned hard left, it still lands in that band, and only the left level reads.
        let all = frames(&stereo(1_000.0, 0.5, 0.0, 0.5));
        let block = all.last().unwrap().block();
        let loudest = (0..fft::BANDS)
            .max_by(|&a, &b| block.bands[a].total_cmp(&block.bands[b]))
            .unwrap();
        assert!(edges[loudest] <= 1_000.0 && 1_000.0 < edges[loudest + 1]);
        assert!(block.left > 0.5 && block.right == 0.0, "{block:?}");

        let silent = frames(&vec![0.0; RATE as usize]);
        let block = silent.last().unwrap().block();
        assert_eq!(block.bands, [0.0; fft::BANDS]);
        assert_eq!((block.left, block.right), (0.0, 0.0));
    }

    /// A full-scale sine reaches the signed byte's top and bottom (127 and -127) at its peaks;
    /// a 1 kHz sine is 48 samples to the period, so the fours the decimation averages lose
    /// a few steps (a mean of four does not reach the very peak).
    #[test]
    fn a_full_scale_sine_peaks_at_127_in_the_wave() {
        let all = frames(&stereo(1_000.0, 1.0, 1.0, 0.2));
        let wave = all.last().unwrap().wave;
        let (left, right) = wave.split_at(WAVE_HALF);
        assert_eq!(left, right);
        let (max, min) = (left.iter().max().unwrap(), left.iter().min().unwrap());
        assert!((120..=127).contains(max), "{max}");
        assert!((-127..=-120).contains(min), "{min}");
        // And a sine that overdrives the scale clamps there rather than wrapping.
        let loud = frames(&stereo(1_000.0, 3.0, 3.0, 0.2));
        let wave = loud.last().unwrap().wave;
        assert!(wave.iter().all(|&b| b >= -127), "{wave:?}");
        assert!(wave.contains(&127) && wave.contains(&-127));
    }

    /// The wave takes its samples in fours (their mean): a signal that alternates +0.5 / -0.5
    /// sample by sample is a flat zero, where taking every fourth sample would show ±64; so is
    /// a 4-sample period +, +, -, - (a whole period in every four).
    #[test]
    fn the_wave_takes_the_mean_of_each_four() {
        let n = RATE as usize / 5;
        for pattern in [[0.5, -0.5, 0.5, -0.5], [0.5, 0.5, -0.5, -0.5]] {
            let mut samples = Vec::with_capacity(n * 2);
            for i in 0..n {
                let v = pattern[i % 4];
                samples.extend([v, v]);
            }
            let wave = frames(&samples).last().unwrap().wave;
            assert!(wave.iter().all(|&b| b == 0), "{pattern:?}: {wave:?}");
        }
    }

    /// Silence is zeros, a quiet signal a small trace (no automatic gain), and the channels
    /// stay where they were: left first, then right.
    #[test]
    fn the_wave_is_silent_quiet_and_not_swapped() {
        let silent = frames(&vec![0.0; RATE as usize / 5 * 2]);
        assert!(silent.last().unwrap().wave.iter().all(|&b| b == 0));
        let quiet = frames(&stereo(1_000.0, 0.1, 0.0, 0.2));
        let wave = quiet.last().unwrap().wave;
        let peak = wave[..WAVE_HALF].iter().map(|b| b.abs()).max().unwrap();
        assert!((11..=13).contains(&peak), "{peak}");
        assert!(wave[WAVE_HALF..].iter().all(|&b| b == 0));
        let other = frames(&stereo(1_000.0, 0.0, 0.5, 0.2));
        let wave = other.last().unwrap().wave;
        assert!(wave[..WAVE_HALF].iter().all(|&b| b == 0));
        assert!(wave[WAVE_HALF..].iter().any(|&b| b > 60));
    }

    /// The window is the frame's last samples: a signal that is silent until the last 100 samples
    /// of a frame (and is a level from them on) leaves the wave's head at zero and its tail on
    /// the ramp, in order.
    #[test]
    fn the_wave_is_the_last_samples_of_the_frame() {
        let hop = RATE as usize / FRAME_RATE as usize;
        let mut samples = vec![0.0f32; hop * 4];
        for n in 0..100 {
            samples[(hop - 100 + n) * 2] = 0.5;
            samples[(hop - 100 + n) * 2 + 1] = -0.5;
        }
        let mut analyser = Analyser::new(RATE);
        let all = analyser.push(&samples);
        assert_eq!(all.len(), 2);
        let wave = all[0].wave;
        // The last 100 samples are the last 25 bytes of each half.
        assert!(wave[..WAVE_HALF - 25].iter().all(|&b| b == 0));
        assert!(wave[WAVE_HALF - 25..WAVE_HALF].iter().all(|&b| b == 64));
        assert!(wave[WAVE_HALF..2 * WAVE_HALF - 25].iter().all(|&b| b == 0));
        assert!(wave[2 * WAVE_HALF - 25..].iter().all(|&b| b == -64));
        // The next frame's window (2048 samples, longer than the 1600 a frame advances) still holds
        // the pulse, now 1600 samples further back: the bytes 87 to 112 of each half, and nothing
        // else.
        for (half, want) in [(0, 64), (WAVE_HALF, -64)] {
            let next = &all[1].wave[half..half + WAVE_HALF];
            for (n, &b) in next.iter().enumerate() {
                assert_eq!(b, if (87..112).contains(&n) { want } else { 0 }, "byte {n}");
            }
        }
    }
}
