// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The tube types and their fitted triode equation.
//!
//! Each type carries the five constants of the Koren form of the triode equation, fitted to
//! datasheet operating points (`data/tubes.toml`) by `examples/fit_tubes.rs`, which writes
//! [`crate::tubes_fitted`]. Pentodes that are triode-wired (EL34, KT88) are fitted from their
//! triode-connection data only.

use crate::tubes_fitted as fitted;

/// One tube type.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TubeType {
    /// 6N1P, a medium-mu dual triode.
    T6N1P,
    /// 6N6P, a low-mu dual triode.
    T6N6P,
    /// 6922, a medium-mu dual triode.
    T6922,
    /// 12AU7, a medium-mu dual triode.
    T12AU7,
    /// 6080, a low-mu power dual triode.
    T6080,
    /// 6SN7, a medium-mu dual triode.
    T6SN7,
    /// 300B, a low-mu power triode.
    T300B,
    /// 2A3, a low-mu power triode.
    T2A3,
    /// EL34, triode-wired.
    EL34T,
    /// KT88, triode-wired.
    KT88T,
    /// 6AS7, a low-mu power dual triode.
    T6AS7,
}

/// The constants of the Koren-form triode equation for one tube type, plus the type's nominal
/// operating point and the fit's error.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Fit {
    /// The equation's amplification constant. It is not the sheet's mu: the sheet's is matched by
    /// the amplification at the nominal point, the slope ratio gm times rp of this fit.
    pub mu: f32,
    /// The exponent of the three-halves law.
    pub ex: f32,
    /// The current scale: larger means less plate current.
    pub kg1: f32,
    /// The knee softness.
    pub kp: f32,
    /// The knee's dependence on the plate voltage.
    pub kvb: f32,
    /// The nominal plate voltage, in volts.
    pub va_nom: f32,
    /// The nominal grid voltage, in volts (negative).
    pub vg_nom: f32,
    /// The root mean square error of the fit at its datasheet rows, in percent.
    pub rms_err_pct: f32,
}

impl TubeType {
    /// The fitted constants of this type.
    pub fn fit(self) -> &'static Fit {
        match self {
            TubeType::T6N1P => &fitted::T6N1P,
            TubeType::T6N6P => &fitted::T6N6P,
            TubeType::T6922 => &fitted::T6922,
            TubeType::T12AU7 => &fitted::T12AU7,
            TubeType::T6080 => &fitted::T6080,
            TubeType::T6SN7 => &fitted::T6SN7,
            TubeType::T300B => &fitted::T300B,
            TubeType::T2A3 => &fitted::T2A3,
            TubeType::EL34T => &fitted::EL34T,
            TubeType::KT88T => &fitted::KT88T,
            TubeType::T6AS7 => &fitted::T6AS7,
        }
    }
}

/// The plate current in amperes at plate voltage `va` and grid voltage `vg` (both in volts,
/// relative to the cathode): the Koren form
/// `E1 = Va/kp * ln(1 + exp(kp * (1/mu + Vg / sqrt(kvb + Va^2))))`, `Ia = 2 * E1^ex / kg1`.
///
/// The result is finite and never negative for any finite input; a negative plate voltage gives 0.
pub fn plate_current(fit: &Fit, va: f32, vg: f32) -> f32 {
    if va.is_nan() || vg.is_nan() || va <= 0.0 {
        return 0.0;
    }
    let x = fit.kp * (1.0 / fit.mu + vg / libm::sqrtf(fit.kvb + va * va));
    // ln(1 + e^x), without overflowing for a large x or losing a small e^x.
    let soft = if x > 20.0 {
        x
    } else {
        libm::log1pf(libm::expf(x))
    };
    let e1 = va / fit.kp * soft;
    let ia = 2.0 * libm::powf(e1, fit.ex) / fit.kg1;
    if ia.is_finite() { ia } else { 0.0 }
}

/// A tube choice for a voicing: the driver stage's tube and, for the voicings that have a second
/// stage of another type, the output stage's.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct TubeChoice {
    /// The driver stage's tube.
    pub driver: TubeType,
    /// The output stage's tube, where the voicing has one of its own.
    pub output: Option<TubeType>,
}

const fn choice(driver: TubeType, output: Option<TubeType>) -> TubeChoice {
    TubeChoice { driver, output }
}

/// The tubes of each voicing: indexed by voicing (OTL, Hybrid, SET, Push-pull), then by the
/// stock tube and the two alternatives.
pub const CHOICES: [[TubeChoice; 3]; 4] = [
    [
        choice(TubeType::T6N1P, Some(TubeType::T6N6P)),
        choice(TubeType::T6922, Some(TubeType::T6N6P)),
        choice(TubeType::T12AU7, Some(TubeType::T6080)),
    ],
    [
        choice(TubeType::T6SN7, None),
        choice(TubeType::T6N1P, None),
        choice(TubeType::T12AU7, None),
    ],
    [
        choice(TubeType::T300B, None),
        choice(TubeType::T2A3, None),
        choice(TubeType::EL34T, None),
    ],
    [
        choice(TubeType::EL34T, None),
        choice(TubeType::KT88T, None),
        choice(TubeType::T6AS7, None),
    ],
];
