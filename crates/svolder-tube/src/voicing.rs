// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The four voicings built from the blocks: what differs between them (the tube choice, the
//! balance of even and odd, the calibration row, the supply's own times) and the level match.
//!
//! A voicing is a tube choice from [`crate::tubes::CHOICES`], a [`Shape`] for its curve, one drive
//! that puts the curve's harmonics on the voicing's design row at Amount 0, and a handful of raw
//! constants. Everything here is a pure function of the settings: the stage calls it when a
//! setting changes, never per sample.

use crate::curve::Table;
use crate::params::Voicing;
use crate::triode::{self, DriveSearch, H2Phases, Shape};
use crate::tubes::{CHOICES, TubeChoice};

/// The reference level, a sine at -12 dBFS, in full-scale units.
pub const REF_LEVEL: f32 = 0.251_188_64;

/// The reference frequency in Hz; a prime-ish figure, so that harmonics fall between a test's bins.
pub const REF_HZ: f32 = 997.0;

/// The mean of a full-wave rectified reference sine, in full-scale units: the level the supply's
/// sag envelope settles at when the music is the reference tone.
pub const REF_MEAN_ABS: f32 = REF_LEVEL * 2.0 / core::f32::consts::PI;

/// The points of the level-match sum over one period of the reference sine.
pub const SIN_POINTS: usize = 256;

/// The drive a push-pull stage runs at Amount 0: a pair has no second harmonic to calibrate on,
/// so its row is a stated drive that leaves the third harmonic well above the floor.
pub const PUSH_PULL_DRIVE: f32 = 2.0;

/// The headphone rating at which the load does not change a voicing's drive.
pub const REF_RATING_OHM: f32 = 300.0;

/// The warmth (percent) at which the knob's top softening and the SET transformer's added part are
/// both at their full figure.
pub const WARMTH_FULL: f32 = 100.0;

/// What a voicing owns beyond its tube choice.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Consts {
    /// Sag attack in ms (a `t_sag_att` of 0 takes it).
    pub sag_att_ms: f32,
    /// Sag release in ms.
    pub sag_rel_ms: f32,
    /// Grid recovery in ms.
    pub grid_ms: f32,
    /// Heat time in seconds.
    pub heat_s: f32,
    /// How strongly the headphone's rating drives the tube: the drive is multiplied by
    /// `(300 / rating) ^ load_exponent`.
    pub load_exponent: f32,
    /// Whether the voicing has an output transformer whose bass saturation Warmth scales.
    pub transformer: bool,
    /// Whether the voicing is a balanced pair: its bias moves cancel, so only the supply's
    /// headroom and the gain act on it.
    pub balanced: bool,
    /// The share of the tube's own curve in the output at Amount 0, 0 to 1; the rest is the signal
    /// itself, held by a smooth limiter well inside the table ([`LIMIT_UNITS`]). A stage whose
    /// solid-state output stage feeds back around the tube (the hybrid) keeps only a small share
    /// of the tube's distortion; the others have all of it.
    pub tube_share: f32,
}

/// The constants of `v`.
pub const fn consts(v: Voicing) -> Consts {
    match v {
        Voicing::Otl => Consts {
            sag_att_ms: 15.0,
            sag_rel_ms: 400.0,
            grid_ms: 80.0,
            heat_s: 45.0,
            load_exponent: 0.18,
            transformer: false,
            balanced: false,
            tube_share: 1.0,
        },
        Voicing::Hybrid => Consts {
            sag_att_ms: 10.0,
            sag_rel_ms: 250.0,
            grid_ms: 120.0,
            heat_s: 90.0,
            load_exponent: 0.008,
            transformer: false,
            balanced: false,
            tube_share: 0.0125,
        },
        Voicing::Set => Consts {
            sag_att_ms: 25.0,
            sag_rel_ms: 600.0,
            grid_ms: 150.0,
            heat_s: 60.0,
            load_exponent: 0.05,
            transformer: true,
            balanced: false,
            tube_share: 1.0,
        },
        Voicing::PushPull => Consts {
            sag_att_ms: 20.0,
            sag_rel_ms: 350.0,
            grid_ms: 100.0,
            heat_s: 60.0,
            load_exponent: 0.04,
            transformer: false,
            balanced: true,
            tube_share: 1.0,
        },
    }
}

/// The tube share of a hybrid at Amount +30 dB: the share grows from [`Consts::tube_share`] at
/// Amount 0 by a constant factor per dB, so that the top of the knob is clearly audible.
pub const HYBRID_SHARE_MAX: f32 = 0.1;

/// The Amount, in dB, at which a hybrid's share reaches [`HYBRID_SHARE_MAX`].
pub const SHARE_FULL_DB: f32 = 30.0;

/// Where the linear share of a partial-share voicing is held: its limiter reaches ~8 units, well
/// inside the table's range (16), so the blended curve never ends in a corner.
pub const LIMIT_UNITS: f32 = 8.0;

/// The tube share of `v` at `amount_db`: 1 for the voicings that carry the whole tube; for the
/// hybrid its Amount-0 share below Amount 0 and a geometric rise to [`HYBRID_SHARE_MAX`] at +30.
pub fn share_at(v: Voicing, amount_db: f32) -> f32 {
    let s0 = consts(v).tube_share;
    if s0 >= 1.0 {
        return 1.0;
    }
    let t = (amount_db / SHARE_FULL_DB).clamp(0.0, 1.0);
    s0 * libm::powf(HYBRID_SHARE_MAX / s0, t)
}

/// Fills `table` with the smooth limiter the linear share of a partial-share voicing passes
/// through: slope 1 at the origin, held at [`LIMIT_UNITS`].
pub fn fill_limit(table: &mut Table) {
    let l = f64::from(LIMIT_UNITS);
    table.fill(|x| (l * triode::limit(f64::from(x) / l)) as f32);
}

/// The curve a voicing plays: the tube's table, mixed with the limited signal when the voicing
/// keeps only part of the tube (`share` < 1): `lin + share * (tube - lin)`.
#[derive(Clone, Copy)]
pub struct Curve<'a> {
    /// The tube's own curve.
    pub tube: &'a Table,
    /// The smooth limiter ([`fill_limit`]).
    pub lin: &'a Table,
    /// The tube's share, 0 to 1.
    pub share: f32,
}

/// `lin + share * (tube - lin)`: one expression, so the two places that use it agree to the bit.
#[inline]
pub fn mix(lin: f32, tube: f32, share: f32) -> f32 {
    lin + share * (tube - lin)
}

impl Curve<'_> {
    /// The curve at `x`.
    #[inline]
    pub fn eval(&self, x: f32) -> f32 {
        if self.share >= 1.0 {
            self.tube.eval(x)
        } else {
            mix(self.lin.eval(x), self.tube.eval(x), self.share)
        }
    }
}

/// The tubes of voicing `v` at tube choice `tube` (0 stock, 1 and 2 the alternatives).
pub fn choice(v: Voicing, tube: u8) -> TubeChoice {
    CHOICES[v.index() as usize][usize::from(tube.min(2))]
}

/// The level of the reference tone's full-scale peak in dBFS (-12 dBFS).
pub const REF_DBFS: f32 = -12.0;

/// The second harmonic that Amount 0 gives at the reference level, in dB against the fundamental
/// (dBc: the rows are relative to the tone, as the amps' own figures are); `None` for
/// push-pull, which has none and runs at [`PUSH_PULL_DRIVE`]. The reference tone peaks at
/// [`REF_DBFS`], so the same row as an absolute peak level is this plus [`REF_DBFS`].
pub fn target_h2_dbc(v: Voicing, tube: u8) -> Option<f32> {
    match v {
        Voicing::Otl if tube >= 2 => Some(-40.0),
        Voicing::Otl => Some(-56.0),
        Voicing::Hybrid => Some(-90.0),
        Voicing::Set => Some(-40.0),
        Voicing::PushPull => None,
    }
}

/// The drive Amount 0 falls back to where no drive reaches the row (a corner of the even range).
pub fn fallback_drive(v: Voicing) -> f32 {
    match v {
        Voicing::Otl => 1.5,
        Voicing::Hybrid => 0.15,
        Voicing::Set => 2.5,
        Voicing::PushPull => PUSH_PULL_DRIVE,
    }
}

/// The even knob (0 to 1) at which the choice has its own calibrated balance: the knob's middle
/// maps to it, and 0 and 1 to the ends of the choice's range. The 12AU7 into 6080 pair sits at 0.60
/// and not at 1.0, the end of its range: its second-harmonic row is reached at any centre (the
/// drive follows), and a centre at the end would leave the knob's upper half nothing to add. Its
/// third harmonic is about -69 dBc there, which this pair's row does not constrain.
pub fn even_centre(v: Voicing, tube: u8) -> f32 {
    match (v, tube.min(2)) {
        (Voicing::Otl, 0) => 0.10,
        (Voicing::Otl, 1) => 0.72,
        (Voicing::Otl, _) => 0.60,
        (Voicing::Set, 0) => 0.85,
        (Voicing::Set, _) => 0.80,
        _ => 0.5,
    }
}

/// How much of its mirror image a voicing's curve takes: an OTL's output pair is push-pull, so
/// half of it; a push-pull stage all of it; the single-ended and hybrid voicings none.
pub fn mirror_for(v: Voicing) -> f32 {
    match v {
        Voicing::Otl => 0.5,
        Voicing::PushPull => 1.0,
        _ => 0.0,
    }
}

/// The curve's shape for the knob `even_pct` (0 to 100) and the raw `bias_offset`.
pub fn shape(v: Voicing, tube: u8, even_pct: f32, bias_offset: f32) -> Shape {
    let u = (even_pct * 0.01).clamp(0.0, 1.0);
    let c = even_centre(v, tube);
    let even = if u <= 0.5 {
        2.0 * u * c
    } else {
        c + (2.0 * u - 1.0) * (1.0 - c)
    };
    Shape {
        even,
        mirror: mirror_for(v),
        bias_offset,
    }
}

/// A calibration search for a voicing's base drive that runs in steps (see
/// [`triode::DriveSearch`]): the same walk and halvings as [`base_drive`], a bounded number of
/// evaluations per call, so a block of audio can carry a slice of it.
pub struct BaseSearch {
    search: Option<DriveSearch>,
    voicing: Voicing,
}

impl BaseSearch {
    /// A search for voicing `v` at tube choice `tube`.
    pub fn new(v: Voicing, tube: u8) -> BaseSearch {
        BaseSearch {
            search: target_h2_dbc(v, tube).map(|dbc| DriveSearch::new(dbc + REF_DBFS)),
            voicing: v,
        }
    }

    /// Up to `evals` evaluations on `curve` (the finished curve at the voicing's Amount-0 share);
    /// `Some(drive)` once done (and on every later call), `None` while running.
    pub fn step(
        &mut self,
        evals: usize,
        curve: &Curve,
        sine: &[f32; SIN_POINTS],
        phases: &H2Phases,
    ) -> Option<f32> {
        let Some(search) = self.search.as_mut() else {
            return Some(PUSH_PULL_DRIVE);
        };
        // The row is read at the stage's output, after the makeup that levels it.
        let eval = |x: f32| curve.eval(x);
        let out = search.step(evals, |d| {
            let makeup = level_match(curve, sine, d, 1.0, 0.0, 0.0);
            phases.h2_db(&eval, d, makeup)
        })?;
        Some(out.unwrap_or_else(|| fallback_drive(self.voicing)))
    }
}

/// The drive, as a linear gain on the signal ahead of the curve, that puts the finished curve's
/// harmonics on the voicing's row at the reference level (Amount 0).
pub fn base_drive(curve: &Curve, v: Voicing, tube: u8) -> f32 {
    let sine = sine_table();
    let phases = H2Phases::new();
    let mut search = BaseSearch::new(v, tube);
    search
        .step(usize::MAX, curve, &sine, &phases)
        .unwrap_or(PUSH_PULL_DRIVE)
}

/// The factor the headphone's rating puts on the drive: a lower rating makes the tubes work harder.
pub fn load_drive(v: Voicing, rating_ohm: f32) -> f32 {
    let r = rating_ohm.clamp(4.0, 1000.0);
    libm::powf(REF_RATING_OHM / r, consts(v).load_exponent)
}

/// The gain of the warmth low-pass at `hz`: the analog one-pole that is 2 dB down at 10 kHz with
/// the knob at 100 percent and a share of that for less.
pub fn warmth_gain_at(pct: f32, hz: f32) -> f64 {
    let p = f64::from(pct.clamp(0.0, 100.0));
    let t = libm::pow(10.0, 2.0 * p / 100.0 / 10.0) - 1.0;
    let x = f64::from(hz) / 10_000.0;
    1.0 / libm::sqrt(1.0 + t * x * x)
}

/// The unit sine over one period, for [`level_match`].
pub fn sine_table() -> [f32; SIN_POINTS] {
    let mut s = [0.0; SIN_POINTS];
    for (k, v) in s.iter_mut().enumerate() {
        *v = libm::sin(core::f64::consts::TAU * k as f64 / SIN_POINTS as f64) as f32;
    }
    s
}

/// The harmonics of the reference tone whose weighting by the warmth [`level_match`] takes into
/// account; the power above them is counted unweighted.
const WEIGHTED_HARMONICS: usize = 24;

/// The makeup gain that gives the reference sine, driven by `drive` through `curve`, the same RMS
/// (the part above its mean: the DC blocker takes the rest) as it has going in. The curve is read
/// at the supply's operating point, `headroom` and `bias` as [`crate::envelopes::Mod`] gives them,
/// and the warmth's loss (at `warmth_pct`) is taken harmonic by harmonic, so a saturated,
/// harmonic-rich output is levelled as it is heard. Pure and cheap (about 6000 multiply-adds), so a
/// glide can redo it every block.
pub fn level_match(
    curve: &Curve,
    sine: &[f32; SIN_POINTS],
    drive: f32,
    headroom: f32,
    bias: f32,
    warmth_pct: f32,
) -> f32 {
    let inv_h = 1.0 / headroom;
    let bh = bias * inv_h;
    let fb = f64::from(curve.eval(bh));
    let mut y = [0.0f32; SIN_POINTS];
    let (mut sum, mut sq) = (0.0f64, 0.0f64);
    for (out, &s) in y.iter_mut().zip(sine) {
        let v = (drive * REF_LEVEL * s) * inv_h + bh;
        let d = f64::from(headroom) * (f64::from(curve.eval(v)) - fb);
        *out = d as f32;
        sum += d;
        sq += d * d;
    }
    let n = SIN_POINTS as f64;
    let mut power = (sq / n - (sum / n) * (sum / n)).max(0.0);
    if warmth_pct > 0.0 {
        for k in 1..=WEIGHTED_HARMONICS {
            let (mut c, mut s) = (0.0f32, 0.0f32);
            for (j, &v) in y.iter().enumerate() {
                let at = (k * j) % SIN_POINTS;
                s += v * sine[at];
                c += v * sine[(at + SIN_POINTS / 4) % SIN_POINTS];
            }
            let amp2 = (4.0 / (n * n)) * f64::from(c * c + s * s);
            let w = warmth_gain_at(warmth_pct, REF_HZ * k as f32);
            power -= 0.5 * amp2 * (1.0 - w * w);
        }
    }
    let rms = libm::sqrt(power.max(0.0));
    let want = f64::from(REF_LEVEL) / core::f64::consts::SQRT_2;
    if rms < 1e-12 {
        return 1.0;
    }
    (want / rms) as f32
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::triode;

    /// The search as it was written whole, for the stepped one to be held against: a geometric
    /// walk up to the first drive at or above the target, then 32 bisections.
    fn reference(curve: &Curve, v: Voicing, tube: u8) -> f32 {
        let Some(dbc) = target_h2_dbc(v, tube) else {
            return PUSH_PULL_DRIVE;
        };
        let target = f64::from(dbc + REF_DBFS);
        let sine = sine_table();
        let phases = H2Phases::new();
        let eval = |x: f32| curve.eval(x);
        let h2 = |d: f32| {
            let makeup = level_match(curve, &sine, d, 1.0, 0.0, 0.0);
            phases.h2_db(&eval, d, makeup)
        };
        let mut lo = 1e-3f32;
        let mut hi = lo;
        while h2(hi) < target {
            lo = hi;
            hi *= 1.1;
            if hi > triode::MAX_DRIVE {
                return fallback_drive(v);
            }
        }
        for _ in 0..32 {
            let mid = 0.5 * (lo + hi);
            if h2(mid) < target {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        0.5 * (lo + hi)
    }

    #[test]
    fn a_stepped_search_gives_the_bits_of_base_drive_and_of_the_whole_walk() {
        let mut lim = Box::new(Table::new());
        fill_limit(&mut lim);
        // OTL (a row), hybrid (the limiter mixed in), SET, push-pull (no search), and the lowest
        // even of a 6922 pair.
        for (v, tube, even) in [
            (Voicing::Otl, 0u8, 50.0f32),
            (Voicing::Otl, 2, 50.0),
            (Voicing::Hybrid, 0, 50.0),
            (Voicing::Set, 1, 50.0),
            (Voicing::PushPull, 0, 50.0),
            (Voicing::Otl, 1, 0.0),
        ] {
            let mut table = Box::new(Table::new());
            triode::fill(&mut table, choice(v, tube), &shape(v, tube, even, 0.0));
            let curve = Curve {
                tube: &table,
                lin: &lim,
                share: share_at(v, 0.0),
            };
            let whole = base_drive(&curve, v, tube);
            assert_eq!(
                whole.to_bits(),
                reference(&curve, v, tube).to_bits(),
                "{v:?}"
            );
            let sine = sine_table();
            let phases = H2Phases::new();
            for per_call in [1usize, 3, 12, 40] {
                let mut s = BaseSearch::new(v, tube);
                let mut calls = 0;
                let got = loop {
                    calls += 1;
                    if let Some(d) = s.step(per_call, &curve, &sine, &phases) {
                        break d;
                    }
                    assert!(calls < 1000);
                };
                assert_eq!(got.to_bits(), whole.to_bits(), "{v:?} at {per_call} a call");
                if v != Voicing::PushPull && per_call == 12 {
                    assert!(calls > 5, "{v:?}: finished in {calls} calls of 12");
                }
            }
        }
    }

    #[test]
    fn a_curve_no_drive_reaches_the_row_on_runs_the_stated_fallback_drive() {
        // A flat table has no harmonics at any drive (every corner of the real tubes reaches its
        // row, so the fallback is the guard for a curve that does not).
        let table = Box::new(Table::new());
        let mut lim = Box::new(Table::new());
        fill_limit(&mut lim);
        let curve = Curve {
            tube: &table,
            lin: &lim,
            share: 1.0,
        };
        for v in [Voicing::Otl, Voicing::Hybrid, Voicing::Set] {
            let d = base_drive(&curve, v, 0);
            assert_eq!(d.to_bits(), fallback_drive(v).to_bits(), "{v:?}");
            assert!((0.1..=4.0).contains(&d), "{v:?}: {d}");
        }
        assert_eq!(base_drive(&curve, Voicing::PushPull, 0), PUSH_PULL_DRIVE);
    }

    #[test]
    fn the_hybrids_share_grows_with_amount_and_the_others_keep_all_of_the_tube() {
        let s0 = consts(Voicing::Hybrid).tube_share;
        assert_eq!(share_at(Voicing::Hybrid, -20.0), s0);
        assert_eq!(share_at(Voicing::Hybrid, 0.0), s0);
        assert!((share_at(Voicing::Hybrid, 30.0) - HYBRID_SHARE_MAX).abs() < 1e-6);
        let mut last = 0.0;
        for a in (-20..=30).step_by(5) {
            let s = share_at(Voicing::Hybrid, a as f32);
            assert!(s >= last);
            last = s;
        }
        for v in [Voicing::Otl, Voicing::Set, Voicing::PushPull] {
            assert_eq!(share_at(v, 30.0), 1.0);
        }
    }
}
