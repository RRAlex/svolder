// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

#![allow(clippy::field_reassign_with_default, clippy::needless_range_loop)]

//! The stage's latency in host samples, by rate, and that the audio really is that late.

mod common;

use common::*;
use svolder_tube::params::Voicing;
use svolder_tube::stage::{MAX_RATE_HZ, latency_for};

const RATES: [u32; 6] = [44_100, 48_000, 88_200, 96_000, 192_000, 384_000];

#[test]
fn latency_for_is_the_oversamplers_delay_and_zero_outside_the_rates() {
    assert_eq!(latency_for(44_100), 117);
    assert_eq!(latency_for(48_000), 71);
    assert_eq!(latency_for(0), 0);
    assert_eq!(latency_for(MAX_RATE_HZ + 1), 0);
    assert_eq!(latency_for(384_000), 1);
    assert_eq!(latency_for(768_000), 0);
}

#[test]
fn the_stage_reports_latency_for_at_every_rate_on_and_off() {
    for rate in RATES {
        let mut st = boxed_stage(rate);
        assert_eq!(st.latency(), latency_for(rate), "{rate}");
        let mut p = params(Voicing::Otl, 0, 0.0);
        apply(&mut st, &p, rate);
        assert_eq!(st.latency(), latency_for(rate));
        p.on = false;
        apply(&mut st, &p, rate);
        assert_eq!(st.latency(), latency_for(rate));
    }
}

#[test]
fn an_impulse_peaks_where_the_latency_says_on_and_off() {
    for rate in RATES {
        for on in [false, true] {
            let mut st = boxed_stage(rate);
            let mut p = params(Voicing::PushPull, 0, 0.0);
            p.on = on;
            p.imperfections.noise = 0.0;
            apply(&mut st, &p, rate);
            let mut x = vec![0.0f32; 1024];
            x[200] = 0.1;
            let (l, _) = run_stereo(&mut st, &x, 64);
            let at = l
                .iter()
                .enumerate()
                .fold(0, |b, (i, v)| if v.abs() > l[b].abs() { i } else { b });
            let want = 200 + latency_for(rate) as usize;
            // At 384 kHz the antialiased curve's delay is a whole host sample, counted in the
            // latency; below it, a fraction that is not counted can move the peak by one sample.
            let tol = usize::from(rate == 384_000 || on);
            assert!(
                at.abs_diff(want) <= tol,
                "{rate} on {on}: peak at {at}, latency says {want}"
            );
        }
    }
}
