// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The polyphase oversampler around the nonlinear core.
//!
//! Every stage is a linear-phase Kaiser-window FIR sized for about 100 dB of stopband. The
//! doublings up are half-bands (zeros at every other tap, so a doubling costs one multiply per
//! nonzero tap plus a delay for the centre tap). The last halving down to the host rate is a
//! steeper low-pass: flat to 20 kHz (0.4535 of the host rate when that is lower) and fully
//! stopped from the host Nyquist, so nothing the curve makes above the host band folds back into
//! it. Factors 4 and 8 add short half-bands between the host-rate stages and the curve. The tap
//! counts follow the host rate: the higher it is, the wider the transition and the shorter the
//! filters.
//!
//! The linear path (up, down, nothing between) delays the signal by [`latency`] host samples, a
//! whole number: a few samples of padding delay at the highest rate make it so. A second-order
//! antialiased curve between them adds one oversampled sample on top (an eighth of a host sample
//! at factor 8, a half at 2, a whole one at 1).

/// The largest factor.
pub const MAX_FACTOR: usize = 8;

/// The edge of the band that must pass flat, in Hz.
const PASS_HZ: f64 = 20_000.0;
/// At low host rates the pass edge is this fraction of the rate instead (20 kHz at 44.1 kHz).
const PASS_FRACTION: f64 = 20_000.0 / 44_100.0;
/// The stopband the filters are sized for, in dB, and the Kaiser shape that gives it.
const STOP_DB: f64 = 100.0;
const BETA: f64 = 10.0;

/// The most nonzero taps of the host-to-twice half-band (reached at 44.1 kHz and below).
const MAX_NZ1: usize = 72;
/// The most nonzero taps of the twice-to-four-times and four-times-to-eight-times half-bands.
const MAX_NZ2: usize = 16;
const MAX_NZ3: usize = 16;
/// The most taps of the final low-pass at twice the host rate.
const MAX_TAPS_LP: usize = 280;

const LANES: usize = 8;

const _: () = {
    assert!(
        MAX_NZ1.is_multiple_of(LANES)
            && MAX_NZ2.is_multiple_of(LANES)
            && MAX_NZ3.is_multiple_of(LANES)
    );
    assert!(MAX_TAPS_LP.is_multiple_of(LANES));
    assert!(MAX_FACTOR == 8);
};

/// Values below this magnitude are flushed to zero between stages so no stage ever works on
/// denormal numbers.
const TINY: f32 = 1e-20;

#[inline]
fn flush(v: f32) -> f32 {
    if v.abs() < TINY { 0.0 } else { v }
}

/// The filter sizes for one host rate.
#[derive(Clone, Copy)]
struct Design {
    /// Pass edge in Hz.
    pass_hz: f64,
    /// Nonzero taps of the three half-bands.
    nz1: usize,
    nz2: usize,
    nz3: usize,
    /// Taps of the final low-pass (a multiple of 8, the last tap zero); the centre sits
    /// `delay_lp` samples in, at twice the host rate.
    taps_lp: usize,
}

/// A Kaiser transition `delta` wide (a fraction of the stage's sample rate) needs about this many
/// taps for `STOP_DB`.
fn kaiser_taps(delta: f64) -> f64 {
    (STOP_DB - 7.95) / (14.36 * delta)
}

/// Round up to a multiple of `LANES`, within `lo..=hi`.
fn lanes_up(n: f64, hi: usize) -> usize {
    let k = libm::ceil(n / LANES as f64) as usize * LANES;
    k.clamp(LANES, hi)
}

fn design(rate_hz: u32) -> Design {
    let fs = f64::from(rate_hz.max(1));
    let pass_hz = PASS_HZ.min(PASS_FRACTION * fs);
    // A half-band of `nz` nonzero taps has `2 nz - 1` taps; it needs `kaiser_taps` of them across
    // a transition centred on half its input rate and `2 (fs/2 - pass)` wide.
    let half_band = |stage_rate: f64, centre: f64, hi: usize| {
        let delta = 2.0 * (centre - pass_hz) / stage_rate;
        lanes_up((kaiser_taps(delta) + 2.0) / 2.0, hi)
    };
    let delta_lp = (0.5 * fs - pass_hz) / (2.0 * fs);
    Design {
        pass_hz,
        nz1: half_band(2.0 * fs, 0.5 * fs, MAX_NZ1),
        nz2: half_band(4.0 * fs, fs, MAX_NZ2),
        nz3: half_band(8.0 * fs, 2.0 * fs, MAX_NZ3),
        taps_lp: lanes_up(kaiser_taps(delta_lp) + 1.0, MAX_TAPS_LP),
    }
}

impl Design {
    fn delay_lp(&self) -> usize {
        (self.taps_lp - 2) / 2
    }

    /// The delay of the whole chain at `factor` (a supported one), in samples of the highest
    /// rate, before the padding that makes it a whole number of host samples.
    fn raw_delay(&self, factor: u8) -> usize {
        let (n1, n2, n3, lp) = (self.nz1 - 1, self.nz2 - 1, self.nz3 - 1, self.delay_lp());
        match factor {
            2 => n1 + lp,
            4 => 2 * n1 + 2 * n2 + 2 * lp,
            8 => 4 * n1 + 4 * n2 + 2 * n3 + 4 * lp,
            _ => 0,
        }
    }

    /// The padding delay, in highest-rate samples, that makes the delay a whole number of host
    /// samples.
    fn pad(&self, factor: u8) -> usize {
        let f = usize::from(factor);
        if f < 2 {
            0
        } else {
            (f - self.raw_delay(factor) % f) % f
        }
    }
}

/// The factor an [`Oversampler`] built for `factor` really runs: 1 (no oversampling), 2, 4 or 8.
/// Other values map to the nearest of those above (0 to 1; 3 to 4; 5 to 4; 6 and more to 8).
pub const fn supported_factor(factor: u8) -> u8 {
    match factor {
        0..=1 => 1,
        2 => 2,
        3..=5 => 4,
        _ => 8,
    }
}

/// The host-sample delay of the whole up and down path at `factor` (as [`supported_factor`]
/// maps it) and host rate `rate_hz` (0 at factor 1, which passes samples through).
pub fn latency(factor: u8, rate_hz: u32) -> u32 {
    let factor = supported_factor(factor);
    if factor < 2 {
        return 0;
    }
    let d = design(rate_hz);
    ((d.raw_delay(factor) + d.pad(factor)) / usize::from(factor)) as u32
}

/// The oversampling factor for a host rate, picked by measurement with a first-order antialiased
/// `tanh` at +10 dB and +30 dB of drive (997 Hz and 10 kHz): the cheapest factor that keeps the
/// folded components that land under 20 kHz below -100 dBFS at +10 dB and -90 dBFS at +30 dB
/// (up to 48 kHz every folded component counts).
pub const fn factor_for(rate_hz: u32) -> u8 {
    if rate_hz <= 48_000 {
        8
    } else if rate_hz <= 96_000 {
        4
    } else if rate_hz <= 192_000 {
        2
    } else {
        1
    }
}

fn bessel_i0(x: f64) -> f64 {
    let q = x * x / 4.0;
    let mut term = 1.0;
    let mut sum = 1.0;
    let mut k = 1.0;
    while term > 1e-17 * sum {
        term *= q / (k * k);
        sum += term;
        k += 1.0;
    }
    sum
}

/// The even-offset taps `g[2i]` of a Kaiser half-band with `nz` nonzero taps (the first `nz` of
/// the result), scaled so the odd-offset taps sum to one half (unity gain at DC with the centre
/// tap 0.5).
fn half_band_taps<const MAX: usize>(nz: usize) -> [f32; MAX] {
    let m = (nz - 1) as f64;
    let norm = bessel_i0(BETA);
    let mut h = [0.0f64; MAX];
    let mut sum = 0.0;
    for (i, slot) in h.iter_mut().enumerate().take(nz) {
        let k = 2.0 * i as f64 - m;
        let r = k / m;
        let w = bessel_i0(BETA * libm::sqrt((1.0 - r * r).max(0.0))) / norm;
        let v = libm::sin(core::f64::consts::FRAC_PI_2 * k) / (core::f64::consts::PI * k) * w;
        *slot = v;
        sum += v;
    }
    let mut out = [0.0f32; MAX];
    for (o, v) in out.iter_mut().zip(h).take(nz) {
        *o = (v * 0.5 / sum) as f32;
    }
    out
}

/// The dot product of two equal-length slices whose length is a multiple of `LANES`.
#[inline(always)]
fn dot(a: &[f32], b: &[f32]) -> f32 {
    debug_assert!(a.len() == b.len() && a.len().is_multiple_of(LANES));
    let mut acc = [0.0f32; LANES];
    let (ca, _) = a.as_chunks::<LANES>();
    let (cb, _) = b.as_chunks::<LANES>();
    for (ca, cb) in ca.iter().zip(cb) {
        for l in 0..LANES {
            acc[l] += ca[l] * cb[l];
        }
    }
    let mut s = 0.0;
    for v in acc {
        s += v;
    }
    s
}

/// One half-band stage, used for either direction, with `nz` of at most `MAX` nonzero taps. The
/// history is a doubled ring buffer, newest sample first, so the last `nz` samples are always one
/// contiguous slice.
struct HalfBand<const MAX: usize, const RING: usize> {
    nz: usize,
    taps: [f32; MAX],
    even: [f32; RING],
    odd: [f32; RING],
    pos: usize,
}

impl<const MAX: usize, const RING: usize> HalfBand<MAX, RING> {
    const OK: () = assert!(RING == 2 * MAX && MAX.is_multiple_of(LANES));

    fn new(nz: usize) -> Self {
        let () = Self::OK;
        let nz = nz.clamp(LANES, MAX);
        HalfBand {
            nz,
            taps: half_band_taps::<MAX>(nz),
            even: [0.0; RING],
            odd: [0.0; RING],
            pos: 0,
        }
    }

    fn step_back(&mut self) {
        self.pos = if self.pos == 0 {
            self.nz - 1
        } else {
            self.pos - 1
        };
    }

    /// One input sample, two output samples (the second is the centre-tap path).
    fn up(&mut self, x: f32) -> [f32; 2] {
        let nz = self.nz;
        self.step_back();
        self.even[self.pos] = x;
        self.even[self.pos + nz] = x;
        let hist = &self.even[self.pos..self.pos + nz];
        let a = 2.0 * dot(&self.taps[..nz], hist);
        // The centre tap sits (nz - 2) / 2 samples back.
        let b = hist[(nz - 2) / 2];
        [flush(a), flush(b)]
    }

    /// Two input samples, one output sample.
    fn down(&mut self, v0: f32, v1: f32) -> f32 {
        let nz = self.nz;
        self.step_back();
        self.even[self.pos] = v0;
        self.even[self.pos + nz] = v0;
        self.odd[self.pos] = v1;
        self.odd[self.pos + nz] = v1;
        let e = &self.even[self.pos..self.pos + nz];
        flush(dot(&self.taps[..nz], e) + 0.5 * self.odd[self.pos + nz / 2])
    }
}

/// The final halving: a symmetric low-pass FIR, evaluated once per output sample. The history is
/// a doubled ring buffer, newest first.
struct Decimator {
    len: usize,
    taps: [f32; MAX_TAPS_LP],
    hist: [f32; 2 * MAX_TAPS_LP],
    pos: usize,
}

impl Decimator {
    fn new(d: &Design, rate_hz: u32) -> Decimator {
        let len = d.taps_lp;
        let m = d.delay_lp() as f64;
        let norm = bessel_i0(BETA);
        // Cut-off midway between the pass edge and half the host rate, in cycles per 2x sample.
        let fs = f64::from(rate_hz.max(1));
        let fc = 0.5 * (d.pass_hz / fs + 0.5) / 2.0;
        let mut h = [0.0f64; MAX_TAPS_LP];
        let mut sum = 0.0;
        for (i, slot) in h.iter_mut().enumerate().take(len - 1) {
            let k = i as f64 - m;
            let r = k / m;
            let w = bessel_i0(BETA * libm::sqrt((1.0 - r * r).max(0.0))) / norm;
            let sinc = if k == 0.0 {
                2.0 * fc
            } else {
                libm::sin(2.0 * core::f64::consts::PI * fc * k) / (core::f64::consts::PI * k)
            };
            *slot = sinc * w;
            sum += *slot;
        }
        let mut taps = [0.0f32; MAX_TAPS_LP];
        for (t, v) in taps.iter_mut().zip(h).take(len) {
            *t = (v / sum) as f32;
        }
        Decimator {
            len,
            taps,
            hist: [0.0; 2 * MAX_TAPS_LP],
            pos: 0,
        }
    }

    fn push(&mut self, v: f32) {
        self.pos = if self.pos == 0 {
            self.len - 1
        } else {
            self.pos - 1
        };
        self.hist[self.pos] = v;
        self.hist[self.pos + self.len] = v;
    }

    fn down(&mut self, v0: f32, v1: f32) -> f32 {
        self.push(v0);
        let y = dot(
            &self.taps[..self.len],
            &self.hist[self.pos..self.pos + self.len],
        );
        self.push(v1);
        flush(y)
    }
}

/// An oversampler for factor 1 (a pass-through), 2, 4 or 8. Fixed size; it never allocates.
pub struct Oversampler {
    factor: u8,
    pad: usize,
    up1: HalfBand<MAX_NZ1, { 2 * MAX_NZ1 }>,
    up2: HalfBand<MAX_NZ2, { 2 * MAX_NZ2 }>,
    up3: HalfBand<MAX_NZ3, { 2 * MAX_NZ3 }>,
    down3: HalfBand<MAX_NZ3, { 2 * MAX_NZ3 }>,
    down2: HalfBand<MAX_NZ2, { 2 * MAX_NZ2 }>,
    down1: Decimator,
    ring: [f32; MAX_FACTOR],
    ring_pos: usize,
}

impl Oversampler {
    /// An oversampler for `factor` at host rate `rate_hz`. A factor other than 1, 2, 4 or 8 runs
    /// as [`supported_factor`] maps it; [`Oversampler::factor`] says which.
    pub fn new(factor: u8, rate_hz: u32) -> Oversampler {
        let factor = supported_factor(factor);
        let d = design(rate_hz);
        Oversampler {
            factor,
            pad: d.pad(factor),
            up1: HalfBand::new(d.nz1),
            up2: HalfBand::new(d.nz2),
            up3: HalfBand::new(d.nz3),
            down3: HalfBand::new(d.nz3),
            down2: HalfBand::new(d.nz2),
            down1: Decimator::new(&d, rate_hz),
            ring: [0.0; MAX_FACTOR],
            ring_pos: 0,
        }
    }

    /// The factor this oversampler runs (1, 2, 4 or 8).
    pub fn factor(&self) -> u8 {
        self.factor
    }

    /// One host sample in, `factor` samples out. `out` must hold at least `factor` samples (a
    /// shorter one gets as many as fit).
    pub fn up(&mut self, x: f32, out: &mut [f32]) {
        debug_assert!(out.len() >= usize::from(self.factor));
        let x = flush(x);
        if self.factor == 1 {
            if let Some(o) = out.first_mut() {
                *o = x;
            }
            return;
        }
        let mut a = [0.0f32; MAX_FACTOR];
        let [p, q] = self.up1.up(x);
        a[0] = p;
        a[1] = q;
        let mut n = 2;
        if self.factor >= 4 {
            let mut b = [0.0f32; MAX_FACTOR];
            for i in 0..n {
                let [p, q] = self.up2.up(a[i]);
                b[2 * i] = p;
                b[2 * i + 1] = q;
            }
            a = b;
            n *= 2;
        }
        if self.factor >= 8 {
            let mut b = [0.0f32; MAX_FACTOR];
            for i in 0..n {
                let [p, q] = self.up3.up(a[i]);
                b[2 * i] = p;
                b[2 * i + 1] = q;
            }
            a = b;
            n *= 2;
        }
        for (o, v) in out.iter_mut().zip(a).take(n) {
            self.ring[self.ring_pos] = v;
            *o = self.ring[(self.ring_pos + MAX_FACTOR - self.pad) % MAX_FACTOR];
            self.ring_pos = (self.ring_pos + 1) % MAX_FACTOR;
        }
    }

    /// `factor` samples in, one host sample out. `xs` should hold at least `factor` samples; a
    /// shorter slice reads as zeros after its end.
    pub fn down(&mut self, xs: &[f32]) -> f32 {
        debug_assert!(xs.len() >= usize::from(self.factor));
        let mut n = usize::from(self.factor);
        let mut a = [0.0f32; MAX_FACTOR];
        for (d, s) in a.iter_mut().zip(xs).take(n) {
            *d = flush(*s);
        }
        if n == 1 {
            return a[0];
        }
        if n >= 8 {
            let mut b = [0.0f32; MAX_FACTOR];
            for i in 0..n / 2 {
                b[i] = self.down3.down(a[2 * i], a[2 * i + 1]);
            }
            a = b;
            n /= 2;
        }
        if n >= 4 {
            let mut b = [0.0f32; MAX_FACTOR];
            for i in 0..n / 2 {
                b[i] = self.down2.down(a[2 * i], a[2 * i + 1]);
            }
            a = b;
        }
        self.down1.down(a[0], a[1])
    }
}
