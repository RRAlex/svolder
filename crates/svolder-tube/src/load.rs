// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The virtual headphone load.

use crate::params::Load;

/// The level, in dB, by which a source of output impedance `zout_ohm` lifts the headphone's
/// resonance peak above its level at 1 kHz: `20·log10(|H(res)| / |H(1 kHz)|)` with
/// `H = Z / (Z + Zout)` and `Z(s) = R (1 + (P - 1) BP(s))`, the same impedance (phase included,
/// quality [`RES_Q`]) that [`LoadFilter`] realises. At the resonance `|H| = P / (P + z)`
/// with `z = Zout / R`; the 1 kHz term is the filter's own normalisation.
///
/// Zero when `peak` is 1 and close to zero for a very low `zout_ohm`. The figure never exceeds
/// [`BLOOM_MAX_DB`]: a load whose bloom would pass it gets a lower effective peak, so this is
/// what the filter really does.
pub fn bloom_db(zout_ohm: f32, load: &Load) -> f32 {
    Params::of(zout_ohm, load, f64::INFINITY).bloom() as f32
}

/// The load's response at `hz` in dB, relative to its level at 1 kHz:
/// `20·log10(|H(hz)| / |H(1 kHz)|)` for the same transfer function and the same bloom cap as
/// [`bloom_db`], so a curve drawn from it is what the filter does (its value at the resonance is
/// [`bloom_db`]).
pub fn response_db(zout_ohm: f32, load: &Load, hz: f64) -> f64 {
    let p = Params::of(zout_ohm, load, f64::INFINITY);
    20.0 * libm::log10(p.analog_gain(hz) / p.analog_gain(REF_HZ))
}

/// The most the resonance may be lifted above the level at 1 kHz, in dB. A load and source whose
/// impedance peak would lift it further are run with a lower effective peak, so the stage's peak
/// gain stays inside the reserve the chain leaves for it.
pub const BLOOM_MAX_DB: f32 = 3.0;

/// The quality factor of the headphone's impedance peak: a dynamic driver's bass resonance sits
/// between about 1 and 2, and the peak's width follows from it.
pub const RES_Q: f32 = 1.5;

/// Values below this magnitude are flushed to zero so a filter state never goes denormal.
const TINY: f64 = 1e-30;

/// The frequency the response is normalised at, in Hz.
const REF_HZ: f64 = 1000.0;

/// A second-order section in transposed direct form II, in double precision so that a resonance
/// at 20 Hz stays exact at 192 kHz. Its states are flushed when they get tiny.
#[derive(Clone, Copy)]
pub(crate) struct Biquad {
    b: [f64; 3],
    a: [f64; 2],
    s1: f64,
    s2: f64,
}

impl Biquad {
    /// A section that passes its input unchanged.
    pub(crate) const fn identity() -> Biquad {
        Biquad {
            b: [1.0, 0.0, 0.0],
            a: [0.0, 0.0],
            s1: 0.0,
            s2: 0.0,
        }
    }

    /// The section for the analog transfer function `(n2 s² + n1 s + n0) / (d2 s² + d1 s + d0)`
    /// through the bilinear transform `s = k (1 - z⁻¹) / (1 + z⁻¹)`. The states are kept.
    pub(crate) fn set_bilinear(&mut self, n: [f64; 3], d: [f64; 3], k: f64) {
        let map = |c: [f64; 3]| {
            let (c2, c1, c0) = (c[0], c[1], c[2]);
            [
                c2 * k * k + c1 * k + c0,
                2.0 * (c0 - c2 * k * k),
                c2 * k * k - c1 * k + c0,
            ]
        };
        let (nn, dd) = (map(n), map(d));
        self.b = [nn[0] / dd[0], nn[1] / dd[0], nn[2] / dd[0]];
        self.a = [dd[1] / dd[0], dd[2] / dd[0]];
    }

    /// Clear the states; the coefficients are kept.
    pub(crate) fn reset(&mut self) {
        self.s1 = 0.0;
        self.s2 = 0.0;
    }

    /// Scale the output by `g`.
    pub(crate) fn scale(&mut self, g: f64) {
        for b in &mut self.b {
            *b *= g;
        }
    }

    /// The gain at `hz` for `rate_hz`.
    pub(crate) fn gain_at(&self, hz: f64, rate_hz: f64) -> f64 {
        let w = core::f64::consts::TAU * hz / rate_hz;
        let (c1, s1, c2, s2) = (
            libm::cos(w),
            libm::sin(w),
            libm::cos(2.0 * w),
            libm::sin(2.0 * w),
        );
        let nr = self.b[0] + self.b[1] * c1 + self.b[2] * c2;
        let ni = -(self.b[1] * s1 + self.b[2] * s2);
        let dr = 1.0 + self.a[0] * c1 + self.a[1] * c2;
        let di = -(self.a[0] * s1 + self.a[1] * s2);
        libm::sqrt((nr * nr + ni * ni) / (dr * dr + di * di))
    }

    /// One sample through the section.
    #[inline]
    pub(crate) fn process(&mut self, x: f64) -> f64 {
        let y = self.b[0] * x + self.s1;
        self.s1 = self.b[1] * x - self.a[0] * y + self.s2;
        self.s2 = self.b[2] * x - self.a[1] * y;
        if libm::fabs(self.s1) < TINY {
            self.s1 = 0.0;
        }
        if libm::fabs(self.s2) < TINY {
            self.s2 = 0.0;
        }
        y
    }
}

/// `v` if it is finite, clamped into `lo..=hi`; `default` otherwise.
fn usable(v: f32, lo: f64, hi: f64, default: f64) -> f64 {
    if v.is_finite() {
        f64::from(v).clamp(lo, hi)
    } else {
        default
    }
}

/// The load's values after the clamping every entry point shares, as the dimensionless numbers
/// the transfer function needs.
struct Params {
    /// The peak impedance as a multiple of the rating.
    peak: f64,
    /// The source impedance as a multiple of the rating.
    z: f64,
    /// The resonance in rad/s.
    w0: f64,
}

impl Params {
    /// The values for `zout_ohm` into `load`; the resonance is held below `0.4 · rate_hz`.
    fn of(zout_ohm: f32, load: &Load, rate_hz: f64) -> Params {
        let r = usable(load.rating_ohm, 1.0, 10_000.0, 300.0);
        let zout = usable(zout_ohm, 0.0, 10_000.0, 0.0);
        let peak = usable(load.peak, 1.0, 10.0, 1.0);
        let f0 = usable(load.res_hz, 5.0, (0.4 * rate_hz).max(5.0), 70.0);
        let mut p = Params {
            peak,
            z: zout / r,
            w0: core::f64::consts::TAU * f0,
        };
        p.cap_bloom();
        p
    }

    /// The bloom in dB at the resonance for the current peak.
    fn bloom(&self) -> f64 {
        20.0 * libm::log10(self.peak / (self.peak + self.z) / self.analog_gain(REF_HZ))
    }

    /// Lowers `peak` until the bloom is at most [`BLOOM_MAX_DB`]: the bloom grows with the peak, so
    /// a bisection between 1 and the asked peak finds the largest one that fits. A design-time
    /// solve; the filter never runs it per sample.
    fn cap_bloom(&mut self) {
        let max = f64::from(BLOOM_MAX_DB);
        if self.bloom() <= max {
            return;
        }
        let (mut lo, mut hi) = (1.0, self.peak);
        for _ in 0..40 {
            self.peak = 0.5 * (lo + hi);
            if self.bloom() <= max {
                lo = self.peak;
            } else {
                hi = self.peak;
            }
        }
        self.peak = lo;
    }

    /// The numerator and denominator of `|Z / (Z + Zout)|` as polynomials in `s`:
    /// `(s² + a P s + w0²) / ((1 + z) s² + a (P + z) s + (1 + z) w0²)` with `a = w0 / Q`.
    fn polynomials(&self) -> ([f64; 3], [f64; 3]) {
        let w0 = self.w0;
        let a = w0 / f64::from(RES_Q);
        let (p, z) = (self.peak, self.z);
        (
            [1.0, a * p, w0 * w0],
            [1.0 + z, a * (p + z), (1.0 + z) * w0 * w0],
        )
    }

    /// The analog gain `|H(j 2π hz)|`.
    fn analog_gain(&self, hz: f64) -> f64 {
        let (n, d) = self.polynomials();
        let w = core::f64::consts::TAU * hz;
        let mag = |c: [f64; 3]| {
            let re = c[2] - c[0] * w * w;
            let im = c[1] * w;
            libm::sqrt(re * re + im * im)
        };
        mag(n) / mag(d)
    }
}

/// The headphone load as a filter: the response `|Z / (Z + Zout)|` of a source with output
/// impedance `Zout` into a headphone whose impedance `Z(s) = R (1 + (P - 1) BP(s))` is its rating
/// `R` everywhere except around the resonance, where the second-order band-pass `BP` (centre
/// `res_hz`, quality [`RES_Q`]) lifts it to `P · R`. With that `Z` the ratio is itself a
/// second-order section, `(s² + a P s + w0²) / ((1 + z) s² + a (P + z) s + (1 + z) w0²)` with
/// `a = w0 / Q` and `z = Zout / R`, so the filter is the exact bilinear image of the formula
/// (prewarped at the resonance), scaled to 0 dB at 1 kHz: it shapes and does not change the level.
pub struct LoadFilter {
    rate: f64,
    section: Biquad,
}

impl LoadFilter {
    /// A flat filter for `rate_hz`.
    pub fn new(rate_hz: u32) -> LoadFilter {
        LoadFilter {
            rate: f64::from(rate_hz.clamp(8_000, 1_000_000)),
            section: Biquad::identity(),
        }
    }

    /// Set the response for a source of `zout_ohm` into `load`; the states are kept. A value
    /// that is not finite takes a harmless default and the rest are held to sane ranges.
    pub fn set(&mut self, zout_ohm: f32, load: &Load) {
        let p = Params::of(zout_ohm, load, self.rate);
        let (num, den) = p.polynomials();
        let k = p.w0 / libm::tan(p.w0 / (2.0 * self.rate));
        let mut next = self.section;
        next.set_bilinear(num, den, k);
        let g = next.gain_at(REF_HZ, self.rate);
        next.scale(1.0 / g);
        self.section = next;
    }

    /// Clear the filter's states; the response set last is kept.
    pub fn reset(&mut self) {
        self.section.reset();
    }

    /// One sample through the filter.
    #[inline]
    pub fn process(&mut self, x: f32) -> f32 {
        self.section.process(f64::from(x)) as f32
    }
}
