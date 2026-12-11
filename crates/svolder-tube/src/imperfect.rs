// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Mismatch, drift and the tube number's imperfections.

use crate::prng::Rng;

/// Each channel's gain deviation, at 100 % mismatch, is this much at least (fraction of 1).
pub const GAIN_DEV_MIN: f32 = 0.005;
/// Each channel's gain deviation, at 100 % mismatch, is this much at most. The two channels
/// deviate in opposite directions, so they differ by 1 to 3 %.
pub const GAIN_DEV_MAX: f32 = 0.015;
/// The largest bias deviation of a channel at 100 % mismatch.
pub const BIAS_DEV_MAX: f32 = 0.02;
/// The drift's reach in dB at 100 % drift.
pub const DRIFT_DB: f32 = 0.2;
/// The shortest drift segment in seconds.
pub const DRIFT_SEG_MIN_S: f32 = 90.0;
/// The longest drift segment in seconds.
pub const DRIFT_SEG_MAX_S: f32 = 210.0;

/// How one tube differs from its type's nominal curve, at 100 % mismatch.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Perturb {
    /// The gain's deviation as a fraction: the channel's gain is `1 + gain`.
    pub gain: f32,
    /// The operating point's deviation, in the curve's input unit (the nominal grid voltage);
    /// negative is towards cut-off, as in the bias shift.
    pub bias: f32,
}

impl Perturb {
    /// No deviation.
    pub const NONE: Perturb = Perturb {
        gain: 0.0,
        bias: 0.0,
    };

    /// This deviation at `percent` of the realistic figure (0 to 100; anything else is clamped,
    /// a non-finite value gives none). 0 gives exactly [`Perturb::NONE`].
    pub fn scaled(self, percent: f32) -> Perturb {
        if !percent.is_finite() || percent <= 0.0 {
            return Perturb::NONE;
        }
        let s = percent.min(100.0) * 0.01;
        Perturb {
            gain: self.gain * s,
            bias: self.bias * s,
        }
    }
}

/// The stream of a (number, channel) pair; channel 255 is the pair's shared stream.
fn stream(number: u32, channel: u8) -> Rng {
    Rng::new((u64::from(number) << 8) | u64::from(channel))
}

/// A value in `[-1, 1)` from the generator.
fn signed(r: &mut Rng) -> f32 {
    r.next_f32() * 2.0 - 1.0
}

/// The unit constructor: one numbered tube of a type.
pub struct Unit;

impl Unit {
    /// The deviation of channel `channel` of the tube numbered `number`, at 100 % mismatch. The
    /// same pair always gives the same bits. The number picks which channel runs hot (the other
    /// runs cold), each by 0.5 to 1.5 %, so the two channels differ by 1 to 3 %.
    #[allow(
        clippy::new_ret_no_self,
        reason = "it builds the perturbation, a plain value that is returned whole"
    )]
    pub fn new(number: u32, channel: u8) -> Perturb {
        let channel = channel.min(254);
        let hot_first = stream(number, 255).next_u32() & 1 == 0;
        let sign = if (channel & 1 == 0) == hot_first {
            1.0
        } else {
            -1.0
        };
        let mut r = stream(number, channel);
        let mag = GAIN_DEV_MIN + r.next_f32() * (GAIN_DEV_MAX - GAIN_DEV_MIN);
        Perturb {
            gain: sign * mag,
            bias: signed(&mut r) * BIAS_DEV_MAX,
        }
    }
}

/// A slow wander of a channel's gain over minutes, starting at 0: random targets in `[-1, 1]`
/// joined by smooth ramps of 90 to 210 s.
#[derive(Clone, Debug)]
pub struct Drift {
    rng: Rng,
    from: f32,
    to: f32,
    t: f64,
    dur: f64,
}

impl Drift {
    /// The drift of channel `channel` of the tube numbered `number`.
    pub fn new(number: u32, channel: u8) -> Drift {
        let mut seed = stream(number, channel.min(254));
        // A stream apart from the mismatch's own.
        let mut rng = Rng::new(u64::from(seed.next_u32()) ^ 0xD81F_7000_0000_0000);
        let to = signed(&mut rng);
        let dur = Self::seg(&mut rng);
        Drift {
            rng,
            from: 0.0,
            to,
            t: 0.0,
            dur,
        }
    }

    fn seg(r: &mut Rng) -> f64 {
        f64::from(DRIFT_SEG_MIN_S)
            + f64::from(r.next_f32()) * f64::from(DRIFT_SEG_MAX_S - DRIFT_SEG_MIN_S)
    }

    /// Advance by `dt_s` seconds (clamped to 0 to 3600; a non-finite step counts as 0; any step
    /// size works, down to one sample) and give the drift in dB at 100 % drift, within
    /// +-[`DRIFT_DB`].
    pub fn step(&mut self, dt_s: f32) -> f32 {
        let dt = if dt_s.is_finite() {
            dt_s.clamp(0.0, 3600.0)
        } else {
            0.0
        };
        self.t += f64::from(dt);
        while self.t >= self.dur {
            self.t -= self.dur;
            self.from = self.to;
            self.to = signed(&mut self.rng);
            self.dur = Self::seg(&mut self.rng);
        }
        let u = self.t / self.dur;
        let s = u * u * (3.0 - 2.0 * u);
        ((f64::from(self.from) + f64::from(self.to - self.from) * s) * f64::from(DRIFT_DB)) as f32
    }
}
