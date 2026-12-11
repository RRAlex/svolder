// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

#![allow(clippy::field_reassign_with_default, clippy::needless_range_loop)]

//! What the stage costs in time: a structural change takes a bounded slice of each block, a long
//! quiet tail costs no more than music, and a non-finite sample never costs a rebuild. These tests
//! read the clock, so they live in a binary of their own and take a lock, one at a time: a test
//! running beside them would be counted in their numbers.

mod common;

use std::sync::Mutex;
use std::time::Instant;

use common::*;
use svolder_tube::params::Voicing;
use svolder_tube::stage::Stage;

static CLOCK: Mutex<()> = Mutex::new(());

/// Takes the lock for one timing test (a test that panicked does not lock the others out).
fn alone() -> std::sync::MutexGuard<'static, ()> {
    CLOCK.lock().unwrap_or_else(|e| e.into_inner())
}

fn noise(n: usize, seed: u32, amp: f32) -> Vec<f32> {
    let mut x = seed | 1;
    (0..n)
        .map(|_| {
            x ^= x << 13;
            x ^= x >> 17;
            x ^= x << 5;
            (x as f32 / u32::MAX as f32 * 2.0 - 1.0) * amp
        })
        .collect()
}

fn time_blocks(st: &mut Stage, input: &[f32], block: usize) -> f64 {
    let mut l = input.to_vec();
    let mut r = input.to_vec();
    let t = Instant::now();
    run_blocks(st, &mut l, &mut r, block);
    t.elapsed().as_secs_f64() / (input.len() / block) as f64
}

#[test]
fn a_ten_second_decaying_tail_costs_no_more_per_block_than_music() {
    if cfg!(debug_assertions) {
        return;
    }
    let _lock = alone();
    let rate = 48_000u32;
    let mut st = boxed_stage(rate);
    let mut p = params(Voicing::Set, 0, 10.0);
    p.imperfections.noise = 0.0;
    apply(&mut st, &p, rate);
    let music = noise(rate as usize * 2, 3, 0.4);
    let _ = time_blocks(&mut st, &music, 64);
    let music_cost = time_blocks(&mut st, &music, 64);
    // A loud burst, then ten seconds of silence: every envelope and filter decays through its
    // subnormal range.
    let _ = time_blocks(&mut st, &noise(rate as usize / 2, 4, 1.0), 64);
    let silence = vec![0.0f32; rate as usize * 10];
    let tail_cost = time_blocks(&mut st, &silence, 64);
    println!(
        "TAIL music {:.0} ns/block, tail {:.0} ns/block",
        music_cost * 1e9,
        tail_cost * 1e9
    );
    assert!(
        tail_cost <= music_cost * 1.5,
        "tail {tail_cost} s/block against music {music_cost}"
    );
}

/// Music, thirty seconds of silence and then a hit on one stage with the noise knob at 0: the
/// silence comes out as exact zeros (every state decays to nothing and stays there, the slowest,
/// the OTL at Amount +10, after about 13 s), and the hit that follows costs no more per block than
/// music and stays finite and under full scale.
#[test]
#[cfg_attr(
    debug_assertions,
    ignore = "needs the release profile: make tube-release-check"
)]
fn a_long_silence_gives_exact_zeros_and_the_hit_after_it_has_no_stall_or_burst() {
    let _lock = alone();
    let rate = 48_000u32;
    for v in [
        Voicing::Otl,
        Voicing::Hybrid,
        Voicing::Set,
        Voicing::PushPull,
    ] {
        let hit = noise(rate as usize / 2, 5, 0.5);
        // The reference: the same hit on a fresh stage, which has no state to carry over.
        let (_, reference_peak) = {
            let mut st = boxed_stage(rate);
            let mut p = params(v, 0, 10.0);
            p.imperfections.noise = 0.0;
            apply(&mut st, &p, rate);
            time_hit(&mut st, &hit, v)
        };
        // The best of three runs' worst blocks for the stall bound: a spike from the machine does
        // not repeat in step.
        let (mut best_worst, mut peak, mut music_s) = (f64::MAX, 0.0f32, 0.0f64);
        for _ in 0..3 {
            let mut st = boxed_stage(rate);
            let mut p = params(v, 0, 10.0);
            p.imperfections.noise = 0.0;
            apply(&mut st, &p, rate);
            let music = noise(rate as usize * 2, 3, 0.4);
            let _ = time_blocks(&mut st, &music, 64);
            let music_cost = time_blocks(&mut st, &music, 64);
            let (mut l, mut r) = (
                vec![0.0f32; rate as usize * 30],
                vec![0.0f32; rate as usize * 30],
            );
            run_blocks(&mut st, &mut l, &mut r, 64);
            let last = rate as usize;
            let zero_at = (0..l.len()).rev().find(|&i| l[i] != 0.0 || r[i] != 0.0);
            println!(
                "SILENCE {v:?}: the last non-zero sample at {zero_at:?} of {}",
                l.len()
            );
            let tail = (l.len() - last..l.len()).all(|i| l[i] == 0.0 && r[i] == 0.0);
            assert!(
                tail,
                "{v:?}: the last second of thirty seconds of silence is not exact zeros"
            );
            // The hit: a loud burst, timed block by block.
            let (worst, run_peak) = time_hit(&mut st, &hit, v);
            if worst < best_worst {
                best_worst = worst;
                music_s = music_cost;
            }
            peak = peak.max(run_peak);
        }
        println!(
            "HIT {v:?}: music {:.0} ns/block, best worst hit block {:.0} ns, peak {peak:.3} \
             (fresh stage {reference_peak:.3})",
            music_s * 1e9,
            best_worst * 1e9
        );
        assert!(
            peak <= reference_peak * 1.05,
            "{v:?}: the hit after silence peaks at {peak}, a fresh stage at {reference_peak}"
        );
        assert!(
            best_worst <= music_s * 8.0 + 50e-6,
            "{v:?}: a hit block took {best_worst} s against music {music_s}"
        );
    }
}

/// Runs a hit through the stage in blocks of 64: the worst block's time and the peak.
/// Panics on a non-finite sample.
fn time_hit(st: &mut Stage, hit: &[f32], v: Voicing) -> (f64, f32) {
    let (mut l, mut r) = (hit.to_vec(), hit.to_vec());
    let mut worst = 0.0f64;
    let mut peak = 0.0f32;
    for at in (0..l.len()).step_by(64) {
        let end = (at + 64).min(l.len());
        let t = Instant::now();
        st.process(&mut l[at..end], &mut r[at..end]);
        worst = worst.max(t.elapsed().as_secs_f64());
        for i in at..end {
            assert!(
                l[i].is_finite() && r[i].is_finite(),
                "{v:?}: a non-finite sample"
            );
            peak = peak.max(l[i].abs()).max(r[i].abs());
        }
    }
    (worst, peak)
}

/// The structural changes the slice test makes, by what they change.
#[derive(Clone, Copy, Debug)]
enum Change {
    Even,
    Voicing,
    Tube,
    Bias,
    OnOff,
}

fn apply_change(p: &mut svolder_tube::params::Params, c: Change, k: usize) {
    let up = k.is_multiple_of(2);
    match c {
        Change::Even => p.knobs.even = if up { 20.0 } else { 80.0 },
        Change::Voicing => {
            p.voicing = if up { Voicing::Set } else { Voicing::Hybrid };
            p.knobs = svolder_tube::presets::stock(p.voicing);
        }
        Change::Tube => p.knobs.tube = if up { 1 } else { 2 },
        Change::Bias => p.knobs.tuning.bias_offset = if up { 0.4 } else { -0.4 },
        Change::OnOff => p.on = !p.on,
    }
}

/// The cost of every block of a structural change at 64 samples and 48 kHz, the call that sets
/// it included: the worst, and the number of blocks until the stage is quiet again.
fn change_cost(rate: u32, c: Change) -> (f64, usize) {
    let mut st = boxed_stage(rate);
    let mut p = params(Voicing::Otl, 0, 0.0);
    apply(&mut st, &p, rate);
    let input = noise(64, 9, 0.5);
    let mut worst = 0.0f64;
    let mut settle = 0;
    for round in 0..6 {
        // Quiet blocks first, then the change.
        for _ in 0..20 {
            let (mut l, mut r) = (input.clone(), input.clone());
            st.process(&mut l, &mut r);
        }
        apply_change(&mut p, c, round);
        let mut first = true;
        let mut blocks = 0;
        while first || st.settling() {
            let (mut l, mut r) = (input.clone(), input.clone());
            let t = Instant::now();
            if first {
                st.set(&p);
                first = false;
            }
            st.process(&mut l, &mut r);
            worst = worst.max(t.elapsed().as_secs_f64());
            blocks += 1;
            assert!(blocks < 400, "never settled");
        }
        settle = settle.max(blocks);
    }
    (worst, settle)
}

#[test]
fn a_structural_change_costs_a_bounded_slice_of_each_block() {
    if cfg!(debug_assertions) {
        return;
    }
    let _lock = alone();
    let rate = 48_000u32;
    // The block lasts 1333 us. The target on a quiet machine is 133 us (10 %) for every block,
    // the DSP of the live path (and of the crossfade's second path) included; the bound is 300 us
    // to tolerate a loaded one.
    let mut all_worst = 0.0f64;
    for c in [
        Change::Even,
        Change::Voicing,
        Change::Tube,
        Change::Bias,
        Change::OnOff,
    ] {
        // The worst of three runs: a spike from the machine does not repeat in step.
        let (mut best, mut settle) = (f64::MAX, 0);
        for _ in 0..3 {
            let (w, s) = change_cost(rate, c);
            if w < best {
                best = w;
                settle = s;
            }
        }
        println!(
            "CHANGE {c:?}: worst block {:.0} us, settled in {settle} blocks of 64 ({:.0} ms)",
            best * 1e6,
            settle as f64 * 64.0 / f64::from(rate) * 1e3
        );
        all_worst = all_worst.max(best);
    }
    assert!(
        all_worst < 300e-6,
        "a block took {:.0} us during a structural change",
        all_worst * 1e6
    );
}

#[test]
fn a_nan_every_seventh_sample_costs_under_twice_a_clean_run() {
    if cfg!(debug_assertions) {
        return;
    }
    let _lock = alone();
    let rate = 48_000u32;
    for v in [
        Voicing::Otl,
        Voicing::Hybrid,
        Voicing::Set,
        Voicing::PushPull,
    ] {
        let mut st = boxed_stage(rate);
        apply(&mut st, &params(v, 0, 10.0), rate);
        let clean = noise(1024, 11, 0.4);
        let mut dirty = clean.clone();
        for i in (0..1024).step_by(7) {
            dirty[i] = f32::NAN;
        }
        let run = |st: &mut Stage, x: &[f32]| {
            let (mut l, mut r) = (x.to_vec(), x.to_vec());
            let t = Instant::now();
            st.process(&mut l, &mut r);
            t.elapsed().as_secs_f64()
        };
        let mut clean_cost = f64::MAX;
        let mut dirty_cost = f64::MAX;
        for _ in 0..20 {
            clean_cost = clean_cost.min(run(&mut st, &clean));
            dirty_cost = dirty_cost.min(run(&mut st, &dirty));
        }
        println!(
            "NAN {v:?}: clean {:.0} us, dirty {:.0} us",
            clean_cost * 1e6,
            dirty_cost * 1e6
        );
        assert!(
            dirty_cost < 2.0 * clean_cost,
            "{v:?}: a NaN run costs {dirty_cost} s against {clean_cost} s clean"
        );
    }
}
