// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

#![allow(clippy::field_reassign_with_default, clippy::needless_range_loop)]

//! No folding: through the real stage, every voicing and tube keeps the folded components of a
//! 997 Hz and a 10 kHz sine at the reference level under -100 dBFS at Amount +10 dB and under
//! -90 dBFS at +30 dB. At 44.1 and 48 kHz every folded component counts; above 48 kHz only those
//! that land under 20 kHz do (the band a listener hears). The lead-in is long enough for the SET
//! sag and the DC blocker to settle, which would otherwise show as skirts around the fundamental.

mod common;

use common::*;
use svolder_tube::params::{Params, Voicing};

const ALL: [Voicing; 4] = [
    Voicing::Otl,
    Voicing::Hybrid,
    Voicing::Set,
    Voicing::PushPull,
];

fn rates() -> &'static [u32] {
    if cfg!(debug_assertions) {
        &[48_000]
    } else {
        &[44_100, 48_000, 96_000, 192_000, 384_000]
    }
}

/// The settings with the two slow wanderers (heat, drift) off: they move the level over a second
/// and smear the fundamental over its neighbouring bins, which the measure would count as folding.
fn still(v: Voicing, tube: u8, amount: f32) -> Params {
    let mut p = params(v, tube, amount);
    p.imperfections.heat = 0.0;
    p.imperfections.drift = 0.0;
    p
}

/// The loudest folded component of `hz` through `p`, in dBFS; at and above 96 kHz only those under
/// 20 kHz count.
fn folded(rate: u32, p: &Params, hz: f32) -> f32 {
    let min_n = if hz < 2000.0 {
        rate as usize / 2
    } else {
        32_768
    };
    let n = coherent_len(rate, hz, min_n);
    // A lead long enough for the SET sag (600 ms release) and the 5 Hz DC blocker to settle.
    let t = tone(rate, p, hz, -12.0, 2 * rate as usize, n);
    let upto = (rate as f32 / 2.0 / hz) as usize;
    let limit = if rate > 48_000 {
        20_000.0
    } else {
        f32::INFINITY
    };
    folded_below(&t.l, rate, hz, upto, limit).max(folded_below(&t.r, rate, hz, upto, limit))
}

fn check(amount: f32, bound: f32) {
    let tones: [f32; 2] = [997.0, 10_000.0];
    let mut failed = Vec::new();
    for &rate in rates() {
        let mut worst = (-300.0f32, String::new());
        for v in ALL {
            for tube in 0..3u8 {
                for hz in tones {
                    // 997 Hz folds only where the oversampler works hardest: 44.1 and 48 kHz.
                    if hz < 2000.0 && rate > 48_000 {
                        continue;
                    }
                    let f = folded(rate, &still(v, tube, amount), hz);
                    if f > worst.0 {
                        worst = (f, format!("{v:?} t{tube} {hz} Hz"));
                    }
                    if f >= bound {
                        failed.push(format!("{v:?} tube {tube} {hz} Hz at {rate}: {f:.1} dBFS"));
                    }
                }
            }
        }
        println!(
            "ALIAS {rate} Amount {amount:+}: worst folded {:.1} dBFS ({})",
            worst.0, worst.1
        );
    }
    assert!(
        failed.is_empty(),
        "Amount {amount}, bound {bound} dBFS: {failed:#?}"
    );
}

#[test]
fn nothing_folds_above_minus_100_dbfs_at_amount_plus_10() {
    check(10.0, -100.0);
}

#[test]
fn nothing_folds_above_minus_90_dbfs_at_amount_plus_30() {
    check(30.0, -90.0);
}

#[test]
fn the_default_settings_fold_nothing_either() {
    for &rate in rates() {
        for v in ALL {
            let mut p = params(v, 0, 0.0);
            p.imperfections.heat = 0.0;
            p.imperfections.drift = 0.0;
            let f = folded(rate, &p, 10_000.0);
            assert!(f < -100.0, "{v:?} at {rate}: {f:.1} dBFS");
        }
    }
}
