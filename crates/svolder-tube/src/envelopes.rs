// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Sag, grid memory and heat envelopes.
//!
//! One [`Supply`] serves both channels: its envelopes follow the level of the summed left and
//! right signal, and each sub-block it reports one [`Mod`] that the stage ramps towards. The
//! state is fixed-size and updated in O(samples); nothing allocates.

use crate::params::{Params, Tuning};

/// Sag attack in ms when the tuning's value is 0.
pub const SAG_ATT_MS: f32 = 20.0;
/// Sag release in ms when the tuning's value is 0.
pub const SAG_REL_MS: f32 = 500.0;
/// Grid recovery in ms when the tuning's value is 0.
pub const GRID_MS: f32 = 100.0;
/// Heat time in seconds when the tuning's value is 0.
pub const HEAT_S: f32 = 60.0;

/// The headroom lost at full sag knob and a full-scale sustained level.
pub const SAG_DEPTH: f32 = 0.3;
/// The bias shift of full sag.
pub const SAG_BIAS: f32 = 0.05;
/// The level above which the grid conducts (fraction of full scale).
pub const GRID_KNEE: f32 = 0.7;
/// The bias shift of a full-scale peak with the grid memory at 100 %.
pub const GRID_BIAS: f32 = 0.15;
/// The gain heat takes at most, in dB, at 100 % heat.
pub const HEAT_GAIN_DB: f32 = 0.5;
/// The bias shift of full heat.
pub const HEAT_BIAS: f32 = 0.03;

/// Envelope state below this magnitude is set to 0, so it never reaches the denormals.
const FLUSH: f64 = 1e-20;

/// The envelopes' settings.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct EnvKnobs {
    /// The sag knob, 0 to 100.
    pub sag: f32,
    /// Grid memory, 0 to 100 percent.
    pub grid: f32,
    /// Heat, 0 to 100 percent.
    pub heat: f32,
    /// The raw constants; a time of 0 takes this module's own value.
    pub tuning: Tuning,
}

impl From<&Params> for EnvKnobs {
    fn from(p: &Params) -> EnvKnobs {
        EnvKnobs {
            sag: p.knobs.sag,
            grid: p.imperfections.grid,
            heat: p.imperfections.heat,
            tuning: p.knobs.tuning,
        }
    }
}

/// What the envelopes ask of the stage for one sub-block.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Mod {
    /// The share of the full headroom left, 0 to 1 (1 is no sag).
    pub headroom: f32,
    /// The operating point's shift in the curve's input unit (the nominal grid voltage), summed
    /// from sag, grid memory and heat; negative is towards cut-off. The static bias offset is not
    /// part of it: it lives in the curve.
    pub bias_shift: f32,
    /// The gain's change in dB (heat only lowers it).
    pub gain_db: f32,
}

/// The shared supply of both channels.
#[derive(Clone, Debug)]
pub struct Supply {
    rate: f64,
    sag: f64,
    grid: f64,
    heat: f64,
}

fn flush(x: f64) -> f64 {
    if x < FLUSH { 0.0 } else { x }
}

/// A time in seconds (a non-positive or non-finite `value` takes `default`) as a per-sample
/// smoothing coefficient `1 / (1 + tau * rate)`.
fn coef(value: f32, default: f32, scale: f32, rate: f64) -> f64 {
    let v = if value.is_finite() && value > 0.0 {
        value
    } else {
        default
    };
    1.0 / (1.0 + f64::from(v * scale) * rate)
}

/// The level of a sample: finite, and at most full scale.
fn level(x: f32) -> f64 {
    if x.is_finite() {
        f64::from(x.abs().min(1.0))
    } else {
        0.0
    }
}

/// A knob in percent as a fraction, 0 to 1.
fn pct(v: f32) -> f64 {
    if v.is_finite() {
        f64::from(v.clamp(0.0, 100.0)) * 0.01
    } else {
        0.0
    }
}

impl Supply {
    /// A supply at rest for host rate `rate_hz` (at least 1).
    pub fn new(rate_hz: u32) -> Supply {
        Supply {
            rate: f64::from(rate_hz.max(1)),
            sag: 0.0,
            grid: 0.0,
            heat: 0.0,
        }
    }

    /// True when every envelope is exactly 0 (the supply is at rest).
    pub fn at_rest(&self) -> bool {
        self.sag == 0.0 && self.grid == 0.0 && self.heat == 0.0
    }

    /// Run one sub-block (at most 64 samples; the shorter of the two slices counts) and report the
    /// state at its end. The slices are the stage's input at the recording's level (full scale is
    /// 1.0), before any gain; the grid knee and the clamp at 1.0 refer to that level. Sag follows
    /// the mean of the two channels' levels with the attack when it rises and the release when it
    /// falls; the grid memory takes the larger channel's peak above the conduction point at once
    /// and decays with the grid recovery time; heat follows the block's mean level with the heat
    /// time.
    pub fn block(&mut self, l: &[f32], r: &[f32], k: &EnvKnobs) -> Mod {
        let t = &k.tuning;
        let a_att = coef(t.sag_att_ms, SAG_ATT_MS, 1e-3, self.rate);
        let a_rel = coef(t.sag_rel_ms, SAG_REL_MS, 1e-3, self.rate);
        let g_dec = 1.0 - coef(t.grid_ms, GRID_MS, 1e-3, self.rate);
        let n = l.len().min(r.len());
        let mut sum = 0.0;
        for (&xl, &xr) in l.iter().zip(r) {
            let (a, b) = (level(xl), level(xr));
            let x = 0.5 * (a + b);
            let c = if x > self.sag { a_att } else { a_rel };
            self.sag += c * (x - self.sag);
            let over = (a.max(b) - f64::from(GRID_KNEE)) / f64::from(1.0 - GRID_KNEE);
            self.grid = (self.grid * g_dec).max(over);
            sum += x;
        }
        if n > 0 {
            let nn = n as f64;
            let tau = if t.heat_s.is_finite() && t.heat_s > 0.0 {
                t.heat_s
            } else {
                HEAT_S
            };
            let c = nn / (f64::from(tau) * self.rate + nn);
            self.heat += c * (sum / nn - self.heat);
        }
        self.sag = flush(self.sag);
        self.grid = flush(self.grid);
        self.heat = flush(self.heat);

        let (s, g, h) = (pct(k.sag), pct(k.grid), pct(k.heat));
        let sag = self.sag * s;
        let bias = -f64::from(SAG_BIAS) * sag
            - f64::from(GRID_BIAS) * self.grid * g
            - f64::from(HEAT_BIAS) * self.heat * h;
        Mod {
            headroom: (1.0 - f64::from(SAG_DEPTH) * sag) as f32,
            bias_shift: bias as f32,
            gain_db: (-f64::from(HEAT_GAIN_DB) * self.heat * h) as f32,
        }
    }
}
