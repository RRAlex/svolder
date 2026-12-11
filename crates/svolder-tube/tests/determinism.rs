// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

#![allow(clippy::field_reassign_with_default, clippy::needless_range_loop)]

//! The same settings and the same number give the same bits; another number gives other bits.

mod common;

use common::*;
use svolder_tube::params::{Params, Voicing};

const RATE: u32 = 48_000;

fn run(p: &Params, input: &[f32], block: usize) -> Vec<u32> {
    let mut st = boxed_stage(RATE);
    apply(&mut st, p, RATE);
    let (l, r) = run_stereo(&mut st, input, block);
    l.iter().chain(&r).map(|s| s.to_bits()).collect()
}

fn full(v: Voicing, number: u32) -> Params {
    let mut p = params(v, 1, 12.0);
    p.knobs.number = number;
    p.imperfections.noise = 60.0;
    p.imperfections.mismatch = 80.0;
    p.imperfections.drift = 80.0;
    p.imperfections.heat = 50.0;
    p.imperfections.grid = 50.0;
    p
}

#[test]
fn the_same_settings_and_number_give_the_same_bits_whatever_the_block_size() {
    let input = sine(RATE, 440.0, -9.0, 24_000);
    for v in [
        Voicing::Otl,
        Voicing::Hybrid,
        Voicing::Set,
        Voicing::PushPull,
    ] {
        let a = run(&full(v, 7), &input, 64);
        assert_eq!(a, run(&full(v, 7), &input, 64), "{v:?}");
        assert_eq!(a, run(&full(v, 7), &input, 480), "{v:?} in other blocks");
    }
}

#[test]
fn another_number_gives_other_bits_in_both_channels() {
    let input = sine(RATE, 440.0, -9.0, 24_000);
    for v in [Voicing::Otl, Voicing::Set] {
        let a = run(&full(v, 7), &input, 64);
        let b = run(&full(v, 8), &input, 64);
        let n = input.len();
        assert_ne!(a[..n], b[..n], "{v:?} left");
        assert_ne!(a[n..], b[n..], "{v:?} right");
    }
}

/// Runs `blocks` blocks of 64 samples of silence.
fn silence(st: &mut svolder_tube::stage::Stage, blocks: usize) {
    for _ in 0..blocks {
        let (mut l, mut r) = (vec![0.0f32; 64], vec![0.0f32; 64]);
        st.process(&mut l, &mut r);
    }
}

#[test]
fn the_latest_change_wins_over_one_still_in_progress() {
    // Tube 1, then tube 2 five blocks later (the first fill is far from done), then settle: the
    // stage plays tube 2 and is bit for bit a stage that was only ever given tube 2.
    let input = sine(RATE, 440.0, -9.0, 24_000);
    for v in [Voicing::Otl, Voicing::Set] {
        let (one, two) = (params(v, 1, 12.0), params(v, 2, 12.0));
        let mut a = boxed_stage(RATE);
        a.set(&one);
        silence(&mut a, 5);
        a.set(&two);
        silence(&mut a, 595);
        assert!(!a.settling(), "{v:?} never settled");
        let mut b = boxed_stage(RATE);
        b.set(&two);
        silence(&mut b, 600);
        assert_eq!(
            a.live_choice(),
            svolder_tube::voicing::choice(v, 2),
            "{v:?}"
        );
        let bits = |st: &mut svolder_tube::stage::Stage| -> Vec<u32> {
            let (l, r) = run_stereo(st, &input, 64);
            l.iter().chain(&r).map(|s| s.to_bits()).collect()
        };
        let (ba, bb) = (bits(&mut a), bits(&mut b));
        // The two histories leave different rounding in the filters' memory (an ulp or so), so
        // the samples agree to 1e-5; a stage left on the other tube differs by far more.
        let worst = ba
            .iter()
            .zip(&bb)
            .map(|(x, y)| (f32::from_bits(*x) - f32::from_bits(*y)).abs())
            .fold(0.0f32, f32::max);
        assert!(worst < 1e-5, "{v:?}: the two stages differ by {worst}");
    }
}
