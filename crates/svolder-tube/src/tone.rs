// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The warmth tone control.

use crate::dc::DcBlocker;
use crate::load::Biquad;

/// The frequency the warmth's attenuation is stated at, in Hz.
const WARMTH_HZ: f64 = 10_000.0;

/// The attenuation in dB at [`WARMTH_HZ`] with warmth at 100 percent.
const WARMTH_DB: f64 = 2.0;

/// Values below this magnitude are flushed to zero so a filter state never goes denormal.
const TINY: f64 = 1e-30;

/// The band the transformer saturates lies below this frequency, in Hz.
const BAND_HZ: f64 = 80.0;

/// The positive side of the low band passes unchanged up to this level (full scale is 1).
const KNEE_POS: f32 = 0.2;

/// The negative side passes unchanged up to this level: the core saturates earlier on one side,
/// which is where the even harmonics come from.
const KNEE_NEG: f32 = 0.35;

/// How far above its knee a side keeps rising: the width of the soft shoulder.
const SHOULDER: f32 = 0.5;

/// The corner of the filter that takes the saturation's offset out, in Hz.
const DC_HZ: f32 = 5.0;

/// The smallest amount, in percent, that is not bypassed: below it the filter would sit within
/// 0.0002 dB of flat at 10 kHz, and its pole would be too close to 1 to compute.
const WARMTH_MIN_PCT: f64 = 0.01;

/// The warmth: a one-pole low-pass `y += a (x - y)` that is 2 dB down at 10 kHz at 100 percent
/// and at that same fraction of the way (in dB) for less. The pole is real and positive, so the
/// response keeps falling to Nyquist and the same setting sounds alike at every rate. At 0
/// percent (and below 0.01 percent) it is bypassed, not a filter at 0 dB; the bypass keeps
/// the filter's state on the input, so leaving it starts from the signal and does not click.
#[derive(Default)]
pub struct Warmth {
    on: bool,
    a: f64,
    y: f64,
}

impl Warmth {
    /// A bypassed warmth.
    pub fn new() -> Warmth {
        Warmth::default()
    }

    /// Set the amount, 0 to 100 percent (anything else is clamped, a non-finite value is 0),
    /// for `rate_hz`. The state is kept.
    pub fn set(&mut self, pct: f32, rate_hz: u32) {
        let pct = if pct.is_finite() {
            f64::from(pct).clamp(0.0, 100.0)
        } else {
            0.0
        };
        if pct < WARMTH_MIN_PCT {
            self.on = false;
            return;
        }
        let rate = f64::from(rate_hz.clamp(8_000, 1_000_000));
        let f_ref = WARMTH_HZ.min(0.45 * rate);
        // |H|² = a² / (a² + c (1 - a)) with c = 2 (1 - cos w) is 1 / (1 + t) at f_ref, where
        // t = 10^(dB/10) - 1: that is t a² + c a - c = 0, solved in the form that stays exact
        // for a small t.
        let t = libm::pow(10.0, WARMTH_DB * pct / 100.0 / 10.0) - 1.0;
        let c = 2.0 * (1.0 - libm::cos(core::f64::consts::TAU * f_ref / rate));
        self.a = 2.0 * c / (c + libm::sqrt(c * c + 4.0 * t * c));
        self.on = true;
    }

    /// Clear the state; the amount set last is kept.
    pub fn reset(&mut self) {
        self.y = 0.0;
    }

    /// One sample through the low-pass.
    #[inline]
    pub fn process(&mut self, x: f32) -> f32 {
        let xd = f64::from(x);
        if !self.on {
            self.y = xd;
            return x;
        }
        self.y += self.a * (xd - self.y);
        if libm::fabs(self.y) < TINY {
            self.y = 0.0;
        }
        self.y as f32
    }
}

/// The soft saturation of a low-band sample: unchanged between the two knees, a smooth
/// shoulder beyond each.
fn saturate(u: f32) -> f32 {
    if u > KNEE_POS {
        KNEE_POS + SHOULDER * libm::tanhf((u - KNEE_POS) / SHOULDER)
    } else if u < -KNEE_NEG {
        -KNEE_NEG - SHOULDER * libm::tanhf((-u - KNEE_NEG) / SHOULDER)
    } else {
        u
    }
}

/// The gain the saturation gives a low-band sample: `saturate(u) / u`, which is 1 between the
/// knees and under 1 beyond them (a saturated core passes less, never more).
fn core_gain(u: f32) -> f32 {
    if (-KNEE_NEG..=KNEE_POS).contains(&u) {
        1.0
    } else {
        saturate(u) / u
    }
}

/// The output transformer of a single-ended stage: its core saturates on the low band, below
/// about 80 Hz, as the level rises. A second-order low-pass finds that band; the whole signal
/// is scaled by the band's saturation gain (never above 1), and the offset the one-sided
/// saturation makes is taken out. The added part is `x (g - 1)`, so it never exceeds the input.
///
/// Both knees sit above the band's level for a signal 14 dB under full scale, so below that
/// level (and at -40 dBFS by a wide margin) the output is the input to the last bit (the offset
/// filter only ever sees zeros then).
pub struct Transformer {
    rate: u32,
    low: Biquad,
    dc: DcBlocker,
}

impl Transformer {
    /// A transformer for `rate_hz`.
    pub fn new(rate_hz: u32) -> Transformer {
        let rate = f64::from(rate_hz.clamp(8_000, 1_000_000));
        let w0 = core::f64::consts::TAU * BAND_HZ;
        let k = w0 / libm::tan(w0 / (2.0 * rate));
        let mut low = Biquad::identity();
        low.set_bilinear(
            [0.0, 0.0, w0 * w0],
            [1.0, core::f64::consts::SQRT_2 * w0, w0 * w0],
            k,
        );
        let rate = rate_hz.clamp(8_000, 1_000_000);
        Transformer {
            rate,
            low,
            dc: DcBlocker::new(rate, DC_HZ),
        }
    }

    /// Clear the states.
    pub fn reset(&mut self) {
        self.low.reset();
        self.dc = DcBlocker::new(self.rate, DC_HZ);
    }

    /// One sample through the transformer.
    #[inline]
    pub fn process(&mut self, x: f32) -> f32 {
        let low = self.low.process(f64::from(x)) as f32;
        // x + x (g - 1): a saturated core passes less, never more; the offset the one-sided
        // saturation makes is taken out of the difference.
        x + self.dc.process(x * (core_gain(low) - 1.0))
    }
}
