// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

#![allow(clippy::field_reassign_with_default, clippy::needless_range_loop)]

//! What a real-time thread needs from the stage: no allocation, no cost spikes from a long tail,
//! finite output whatever comes in, a bounded peak gain, and a reset that is a fresh start.

mod common;

use common::*;
use svolder_tube::params::{Params, Voicing};
use svolder_tube::ports::{self, CONTROL_INS, PORTS};
use svolder_tube::presets::RESERVE_DB;
use svolder_tube::stage::Stage;

#[global_allocator]
static ALLOC: CountingAlloc = CountingAlloc::new();

const ALL: [Voicing; 4] = [
    Voicing::Otl,
    Voicing::Hybrid,
    Voicing::Set,
    Voicing::PushPull,
];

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

#[test]
fn process_and_set_allocate_nothing_even_through_structural_changes() {
    let rate = 48_000;
    let mut st = boxed_stage(rate);
    let mut l = noise(64, 1, 0.5);
    let mut r = noise(64, 2, 0.5);
    let before = ALLOC.count();
    for (i, v) in ALL.iter().cycle().take(40).enumerate() {
        let mut p = params(*v, (i % 3) as u8, (i as f32 * 3.0) % 30.0);
        p.imperfections.noise = 50.0;
        p.knobs.number = i as u32;
        st.set(&p);
        for _ in 0..40 {
            st.process(&mut l, &mut r);
            l.iter_mut().for_each(|s| *s = s.clamp(-1.0, 1.0));
            r.iter_mut().for_each(|s| *s = s.clamp(-1.0, 1.0));
        }
    }
    let mut off = params(Voicing::Otl, 0, 0.0);
    off.on = false;
    st.set(&off);
    st.process(&mut l, &mut r);
    assert_eq!(ALLOC.count(), before, "the stage allocated");
}

#[test]
fn non_finite_input_gives_finite_output_and_silence_follows_within_1024_samples() {
    for rate in [44_100u32, 48_000, 192_000] {
        for v in ALL {
            let mut st = boxed_stage(rate);
            let p = params(v, 0, 20.0);
            apply(&mut st, &p, rate);
            let mut l = noise(512, 5, 0.5);
            let mut r = l.clone();
            for i in (0..512).step_by(7) {
                l[i] = [f32::NAN, f32::INFINITY, f32::NEG_INFINITY][i % 3];
                r[i] = [f32::INFINITY, f32::NAN, f32::NEG_INFINITY][i % 3];
            }
            run_blocks(&mut st, &mut l, &mut r, 64);
            assert!(l.iter().chain(&r).all(|s| s.is_finite()), "{v:?} at {rate}");
            let (mut zl, mut zr) = (vec![0.0f32; 4096], vec![0.0f32; 4096]);
            run_blocks(&mut st, &mut zl, &mut zr, 64);
            assert!(zl.iter().chain(&zr).all(|s| s.is_finite()));
            // The burst leaves nothing behind: silence in gives exact zeros out within 1024
            // samples.
            let (mut yl, mut yr) = (vec![0.0f32; 2048], vec![0.0f32; 2048]);
            run_blocks(&mut st, &mut yl, &mut yr, 64);
            assert!(
                yl[1024..].iter().chain(&yr[1024..]).all(|s| *s == 0.0),
                "{v:?} at {rate}"
            );
        }
    }
}

#[test]
fn a_dc_step_passes_as_a_steady_level_and_the_curves_own_offset_dies() {
    // The DC blocker acts on the curve's departure from its odd part only, so a level at the input
    // is the input's own: the output of a step is a constant within one second, and finite.
    for v in ALL {
        let rate = 48_000u32;
        let mut st = boxed_stage(rate);
        let mut p = params(v, 0, 0.0);
        p.imperfections.noise = 0.0;
        p.imperfections.drift = 0.0;
        p.imperfections.heat = 0.0;
        apply(&mut st, &p, rate);
        let mut l = vec![0.5f32; rate as usize * 2];
        let mut r = l.clone();
        run_blocks(&mut st, &mut l, &mut r, 64);
        let tail = &l[rate as usize..];
        let (lo, hi) = tail
            .iter()
            .fold((f32::MAX, f32::MIN), |(lo, hi), s| (lo.min(*s), hi.max(*s)));
        assert!(hi - lo < 1e-3, "{v:?}: the level still moves, {lo}..{hi}");
        assert!(hi.abs() < 1.0 && l.iter().all(|s| s.is_finite()), "{v:?}");
    }
}

#[test]
fn the_offset_an_asymmetric_curve_adds_is_taken_out() {
    // A loud tone through a single-ended voicing rectifies: the curve's mean moves. The mean of
    // the output over whole periods is back at zero once the blocker has settled.
    for (v, amount) in [(Voicing::Set, 20.0f32), (Voicing::Otl, 30.0)] {
        let rate = 48_000u32;
        let mut p = params(v, 0, amount);
        p.imperfections.noise = 0.0;
        p.imperfections.drift = 0.0;
        p.imperfections.heat = 0.0;
        let n = coherent_len(rate, 997.0, rate as usize / 2);
        let t = tone(rate, &p, 997.0, -6.0, 3 * rate as usize, n);
        let mean = t.l.iter().map(|s| f64::from(*s)).sum::<f64>() / n as f64;
        assert!(mean.abs() < 1e-3, "{v:?}: mean {mean}");
    }
}

#[test]
fn silence_in_gives_exact_zeros_out_with_the_noise_off() {
    for rate in [44_100u32, 48_000, 96_000, 192_000, 384_000] {
        for v in ALL {
            let mut st = boxed_stage(rate);
            let mut p = params(v, 1, 20.0);
            p.imperfections.noise = 0.0;
            apply(&mut st, &p, rate);
            let (l, r) = run_stereo(&mut st, &vec![0.0; 4096], 64);
            assert!(l.iter().chain(&r).all(|s| *s == 0.0), "{v:?} at {rate}");
        }
    }
}

#[test]
fn every_port_at_its_edges_and_beyond_gives_finite_output() {
    let rate = 48_000u32;
    let input = noise(2048, 6, 1.0);
    for i in 0..CONTROL_INS {
        let spec = ports::control(i);
        for value in [
            spec.min - 1.0,
            spec.min,
            spec.max,
            spec.max + 1.0,
            f32::NAN,
            f32::INFINITY,
            f32::NEG_INFINITY,
        ] {
            let mut st = boxed_stage(rate);
            let mut v = Params::default().to_ports();
            v[ports::ON - ports::ON] = 1.0;
            v[i] = value;
            st.set(&Params::from_ports(&v));
            let mut l = input.clone();
            let mut r = input.clone();
            run_blocks(&mut st, &mut l, &mut r, 64);
            assert!(
                l.iter().chain(&r).all(|s| s.is_finite()),
                "port {} at {value}",
                PORTS[ports::ON + i].name
            );
        }
    }
}

#[test]
fn clearing_the_signal_keeps_the_curve_and_its_calibration() {
    let rate = 48_000u32;
    let mut p = params(Voicing::Set, 1, 12.0);
    p.imperfections.noise = 0.0;
    p.imperfections.drift = 0.0;
    p.imperfections.heat = 0.0;
    let n = coherent_len(rate, 997.0, rate as usize / 2);
    let level = |st: &mut Stage| {
        let all = sine(rate, 997.0, -12.0, 2 * rate as usize + n);
        let (l, _) = run_stereo(st, &all, 64);
        let h = harmonics(&l[2 * rate as usize..], rate, 997.0, 3);
        (h[2] - h[1], h[3] - h[1], rms_db(&l[2 * rate as usize..]))
    };
    let mut st = boxed_stage(rate);
    apply(&mut st, &p, rate);
    let before = level(&mut st);
    let _ = run_stereo(&mut st, &noise(5000, 21, 0.9), 64);
    st.clear_signal();
    // Silence follows at once, and the stage plays the same row again.
    let (z, _) = run_stereo(&mut st, &vec![0.0; 256], 64);
    assert!(z.iter().all(|s| *s == 0.0));
    let after = level(&mut st);
    assert!(
        (before.0 - after.0).abs() < 0.1 && (before.1 - after.1).abs() < 0.1,
        "{before:?} {after:?}"
    );
    assert!((before.2 - after.2).abs() < 0.05, "{before:?} {after:?}");
    assert!(!st.settling(), "a clear leaves nothing under way");
}

#[test]
fn reset_gives_the_bits_of_a_fresh_stage() {
    let rate = 48_000u32;
    let input = noise(8192, 7, 0.5);
    let mut p = params(Voicing::Set, 1, 12.0);
    p.imperfections.noise = 40.0;
    let mut fresh = boxed_stage(rate);
    apply(&mut fresh, &p, rate);
    let want = run_stereo(&mut fresh, &input, 64);

    let mut used = boxed_stage(rate);
    apply(&mut used, &params(Voicing::Otl, 2, 25.0), rate);
    let _ = run_stereo(&mut used, &noise(20_000, 8, 0.9), 64);
    used.reset();
    apply(&mut used, &p, rate);
    let got = run_stereo(&mut used, &input, 64);
    assert!(
        want.0
            .iter()
            .zip(&got.0)
            .all(|(a, b)| a.to_bits() == b.to_bits())
            && want
                .1
                .iter()
                .zip(&got.1)
                .all(|(a, b)| a.to_bits() == b.to_bits()),
        "reset did not reproduce the fresh stage"
    );
}

/// The input levels swept, in dBFS of the signal's peak: from -60 up in steps of 6 dB, then the
/// ceiling itself (the reserve under full scale).
fn levels(reserve_db: f32) -> Vec<f32> {
    let ceiling = -reserve_db;
    let mut v: Vec<f32> = (0..)
        .map(|k| -60.0 + 6.0 * k as f32)
        .take_while(|l| *l < ceiling - 0.01)
        .collect();
    v.push(ceiling);
    v
}

/// The low squares the bound test sweeps, in Hz: the DC blocker's corner, then up through the
/// bass; 23.3 and 40 are the cases that went over full scale with the blocker on the whole signal.
const LOW_SQUARES_HZ: [f32; 6] = [5.0, 10.0, 20.0, 23.3, 40.0, 60.0];

/// The output peak (linear) of a square of `hz` whose peak is `level_db` dBFS, over two and a half
/// periods starting at full amplitude, then silence flushed.
fn low_square_peak(st: &mut Stage, rate: u32, level_db: f32, hz: f32) -> f32 {
    let scale = 10f32.powf(level_db / 20.0);
    let n = (2.5 * rate as f32 / hz) as usize;
    let half = rate as f32 / hz / 2.0;
    let sig: Vec<f32> = (0..n)
        .map(|i| {
            if ((i as f32 / half) as usize).is_multiple_of(2) {
                scale
            } else {
                -scale
            }
        })
        .collect();
    let (l, r) = run_stereo(st, &sig, 64);
    let _ = run_stereo(st, &vec![0.0; rate as usize / 10], 64);
    l.iter().chain(&r).fold(0.0f32, |m, s| m.max(s.abs()))
}

/// The reserve the test holds the stage to.
fn reserve_under_test() -> f32 {
    RESERVE_DB
}

/// The settings of one voicing and tube at one corner of the port ranges (0 every knob at its
/// minimum, 1 at its maximum, 2 at its default), with the amount, the load and full noise set.
fn corner(
    v: Voicing,
    tube: u8,
    pattern: u32,
    amount: f32,
    load: (f32, f32, f32),
    offset: f32,
) -> Params {
    let mut vals = Params::default().to_ports();
    for i in 0..CONTROL_INS {
        let spec = ports::control(i);
        vals[i] = match pattern {
            0 => spec.min,
            1 => spec.max,
            _ => spec.default,
        };
    }
    vals[ports::VOICING - ports::ON] = v.index() as f32;
    vals[ports::TUBE - ports::ON] = f32::from(tube);
    vals[0] = 1.0;
    let mut p = Params::from_ports(&vals);
    p.knobs.amount_db = amount;
    p.load.rating_ohm = load.0;
    p.load.peak = load.1;
    p.knobs.zout = load.2;
    p.imperfections.noise = 100.0;
    p.offset_db = offset;
    p
}

/// The settings a bound run covers.
struct Grid {
    tubes: Vec<u8>,
    patterns: Vec<u32>,
    amounts: Vec<f32>,
    loads: Vec<(f32, f32, f32)>,
    offsets: Vec<f32>,
    resonances: Vec<f32>,
}

/// The bloom cap's worst load (a low rating at a high peak behind a high output impedance), a
/// flat one and a high rating.
const LOADS: [(f32, f32, f32); 3] = [(300.0, 1.0, 1.0), (4.0, 3.0, 200.0), (600.0, 3.0, 200.0)];

/// Every voicing's tubes, corners, amounts, loads, resonances and offsets 0 to +40 in 2.5 dB steps.
fn full_grid() -> Grid {
    Grid {
        tubes: vec![0, 1, 2],
        patterns: vec![0, 1, 2],
        amounts: vec![-20.0, 0.0, 30.0],
        loads: LOADS.to_vec(),
        offsets: (0..=16).map(|k| 2.5 * k as f32).collect(),
        resonances: vec![20.0, 70.0, 200.0],
    }
}

/// The corners that set the margin on the full grid, kept in the suite.
fn subset_grid() -> Grid {
    Grid {
        tubes: vec![0, 1, 2],
        patterns: vec![0, 1, 2],
        amounts: vec![-20.0, 0.0, 30.0],
        loads: LOADS.to_vec(),
        offsets: vec![0.0, 10.0, 22.5, 27.5, 40.0],
        resonances: vec![20.0, 70.0, 200.0],
    }
}

/// A bit copy of a settled stage: the stage holds no pointer and no heap, so the copy is a stage
/// with the same history, and every case starts from the same fresh state.
fn copy_of(st: &Stage) -> Box<Stage> {
    let mut b = Box::<Stage>::new_uninit();
    // SAFETY: `Stage` is plain data (fixed arrays, no pointer, no `Drop`), so a bit copy is a
    // valid, independent stage.
    unsafe {
        std::ptr::copy_nonoverlapping(st as *const Stage, b.as_mut_ptr(), 1);
        b.assume_init()
    }
}

/// The signals the bound run feeds, at peak 1: squares, a sweep, an impulse and a burst.
fn shape_signals(rate: u32) -> Vec<(String, Vec<f32>)> {
    let n = rate as usize / 16;
    let mut square: Vec<f32> = (0..n)
        .map(|i| if (i / 50) % 2 == 0 { 1.0 } else { -1.0 })
        .collect();
    square.extend((0..n).map(|i| if (i / 8) % 2 == 0 { 1.0 } else { -1.0 }));
    let mut sweep: Vec<f32> = Vec::with_capacity(n);
    let mut ph = 0.0f64;
    for i in 0..n {
        let f = 20.0 * (10_000.0f64 / 20.0).powf(i as f64 / n as f64);
        ph += 2.0 * std::f64::consts::PI * f / f64::from(rate);
        sweep.push(ph.sin() as f32);
    }
    let mut impulse = vec![0.0f32; n];
    impulse[100] = 1.0;
    let mut burst: Vec<f32> = (0..n).map(|i| if i < 20 { 1.0 } else { 0.0 }).collect();
    burst[0] = -1.0;
    vec![
        ("square".into(), square),
        ("sweep".into(), sweep),
        ("impulse".into(), impulse),
        ("burst".into(), burst),
    ]
}

/// A square of `hz` over two and a half periods from full amplitude, at peak 1.
fn low_square(rate: u32, hz: f32) -> Vec<f32> {
    let n = (2.5 * rate as f32 / hz) as usize;
    let half = rate as f32 / hz / 2.0;
    (0..n)
        .map(|i| {
            if ((i as f32 / half) as usize).is_multiple_of(2) {
                1.0
            } else {
                -1.0
            }
        })
        .collect()
}

/// The output peak (linear) of a bit copy of `base` fed `sig` scaled to `scale`.
fn peak_from(base: &Stage, sig: &[f32], scale: f32) -> f32 {
    let mut st = copy_of(base);
    let x: Vec<f32> = sig.iter().map(|v| v * scale).collect();
    let (l, r) = run_stereo(&mut st, &x, 64);
    l.iter().chain(&r).fold(0.0f32, |m, s| m.max(s.abs()))
}

/// Every setting of the grid for one voicing against the ceiling: the worst output peak in dBFS,
/// with its case. Every signal runs on its own fresh stage (settled on the case's settings, then
/// 4096 samples of silence), so no case carries the history of another.
fn worst_over_grid(v: Voicing, rate: u32, g: &Grid) -> (f32, String) {
    let lv = levels(reserve_under_test());
    let shapes = shape_signals(rate);
    let squares: Vec<(f32, Vec<f32>)> = LOW_SQUARES_HZ
        .iter()
        .map(|hz| (*hz, low_square(rate, *hz)))
        .collect();
    let mut worst = (-300.0f32, String::new());
    for &tube in &g.tubes {
        for &pattern in &g.patterns {
            for &amount in &g.amounts {
                for &load in &g.loads {
                    for &res in &g.resonances {
                        for &offset in &g.offsets {
                            let mut p = corner(v, tube, pattern, amount, load, offset);
                            p.load.res_hz = res;
                            let mut st = boxed_stage(rate);
                            apply(&mut st, &p, rate);
                            let _ = run_stereo(&mut st, &vec![0.0; 4096], 64);
                            let tone = sine(rate, res, 0.0, rate as usize * 2 / 5);
                            let mut note = |pk: f32, what: String| {
                                let db = 20.0 * pk.log10();
                                if db > worst.0 {
                                    worst = (
                                        db,
                                        format!(
                                            "{v:?} tube {tube} corner {pattern} amount {amount} \
                                             load {load:?} res {res} offset {offset} {what}"
                                        ),
                                    );
                                }
                            };
                            for l in &lv {
                                let scale = 10f32.powf(*l / 20.0);
                                for (name, sig) in &shapes {
                                    note(peak_from(&st, sig, scale), format!("{name} at {l} dBFS"));
                                }
                            }
                            // The low squares and the load's own resonance, at the two highest
                            // levels.
                            for l in lv.iter().rev().take(2) {
                                let scale = 10f32.powf(*l / 20.0);
                                for (hz, sig) in &squares {
                                    note(
                                        peak_from(&st, sig, scale),
                                        format!("{hz} Hz square at {l} dBFS"),
                                    );
                                }
                                note(
                                    peak_from(&st, &tone, scale),
                                    format!("{res} Hz tone at {l} dBFS"),
                                );
                            }
                        }
                    }
                }
            }
        }
    }
    worst
}

/// How far under full scale the output must stay on the grid, in dB.
const MARGIN_DB: f32 = 0.25;

/// The output stays `MARGIN_DB` under 0 dBFS when the input peaks anywhere from -60 dBFS up to the
/// chain's ceiling (-RESERVE_DB dBFS), on a fresh stage per signal, whatever the setting: every
/// voicing and tube, the knobs at their minima, maxima and defaults, the amount's two ends and 0,
/// three loads (the bloom cap's worst among them), resonances 20, 70 and 200 Hz, full noise, over
/// squares, sweeps, impulses, bursts, low squares and the resonance tone. The suite runs the grid's
/// corners that set the margin; the `#[ignore]`d full grid (offsets 0 to +40 in 2.5 dB steps, at
/// 44.1 and 48 kHz) is run by hand: `cargo test --release -p svolder-tube --test rt_safety --
/// --ignored`.
///
/// Offsets below 0 are out of scope: the stage reads the offset at 0 or more, so the drive never
/// sits under the chain's own level.
fn the_output_stays_under_full_scale(v: Voicing, rates: &[u32], g: &Grid) {
    if cfg!(debug_assertions) {
        return;
    }
    for &rate in rates {
        let (db, case) = worst_over_grid(v, rate, g);
        println!(
            "PEAK {v:?} at {rate}: worst output {db:.2} dBFS, margin {:.2} dB, at {case} (reserve {})",
            -db,
            reserve_under_test()
        );
        assert!(
            db <= -MARGIN_DB,
            "output {db} dBFS over -{MARGIN_DB}: {case}"
        );
    }
}

#[test]
fn the_output_stays_under_full_scale_otl() {
    the_output_stays_under_full_scale(Voicing::Otl, &[48_000], &subset_grid());
}

#[test]
#[ignore = "the full grid: about 20 minutes a voicing"]
fn the_full_grid_stays_under_full_scale_otl() {
    the_output_stays_under_full_scale(Voicing::Otl, &[44_100, 48_000], &full_grid());
}

#[test]
fn the_output_stays_under_full_scale_hybrid() {
    the_output_stays_under_full_scale(Voicing::Hybrid, &[48_000], &subset_grid());
}

#[test]
#[ignore = "the full grid: about 20 minutes a voicing"]
fn the_full_grid_stays_under_full_scale_hybrid() {
    the_output_stays_under_full_scale(Voicing::Hybrid, &[44_100, 48_000], &full_grid());
}

#[test]
fn the_output_stays_under_full_scale_set() {
    the_output_stays_under_full_scale(Voicing::Set, &[48_000], &subset_grid());
}

#[test]
#[ignore = "the full grid: about 20 minutes a voicing"]
fn the_full_grid_stays_under_full_scale_set() {
    the_output_stays_under_full_scale(Voicing::Set, &[44_100, 48_000], &full_grid());
}

#[test]
fn the_output_stays_under_full_scale_push_pull() {
    the_output_stays_under_full_scale(Voicing::PushPull, &[48_000], &subset_grid());
}

#[test]
#[ignore = "the full grid: about 20 minutes a voicing"]
fn the_full_grid_stays_under_full_scale_push_pull() {
    the_output_stays_under_full_scale(Voicing::PushPull, &[44_100, 48_000], &full_grid());
}

/// The cases that go over full scale when the DC blocker works on the whole signal, each at the
/// chain's ceiling: the offset 0 and +20, and every corner of the knobs.
#[test]
fn the_low_square_cases_that_once_clipped_stay_under_full_scale() {
    if cfg!(debug_assertions) {
        return;
    }
    let rate = 48_000u32;
    let ceiling = -RESERVE_DB;
    let mut worst = (-300.0f32, String::new());
    let mut cases: Vec<(String, Params, f32)> = Vec::new();
    for v in [Voicing::Otl, Voicing::Hybrid] {
        for tube in 0..3u8 {
            for pattern in 0..3u32 {
                for offset in [0.0f32, 20.0] {
                    // OTL Amount -20 and 0 at 5 Hz on a flat load.
                    for amount in [-20.0f32, 0.0] {
                        let p = corner(v, tube, pattern, amount, (300.0, 1.0, 1.0), offset);
                        cases.push((
                            format!("{v:?} t{tube} c{pattern} a{amount} flat 5 Hz"),
                            p,
                            5.0,
                        ));
                    }
                    // A classic OTL pairing: 32 ohm, 70 Hz, Peak 3, Zout 120, a 23.3 Hz square.
                    let mut p = corner(v, tube, pattern, -20.0, (32.0, 3.0, 120.0), offset);
                    p.load.res_hz = 70.0;
                    cases.push((format!("{v:?} t{tube} c{pattern} 32 ohm 23.3 Hz"), p, 23.3));
                    // 8 ohm, 50 Hz, Peak 3, Zout 40, a 40 Hz square.
                    let mut p = corner(v, tube, pattern, -20.0, (8.0, 3.0, 40.0), offset);
                    p.load.res_hz = 50.0;
                    cases.push((format!("{v:?} t{tube} c{pattern} 8 ohm 40 Hz"), p, 40.0));
                }
            }
        }
    }
    for (name, p, hz) in cases {
        let mut st = boxed_stage(rate);
        apply(&mut st, &p, rate);
        let _ = run_stereo(&mut st, &vec![0.0; 4096], 64);
        let db = 20.0 * low_square_peak(&mut st, rate, ceiling, hz).log10();
        if db > worst.0 {
            worst = (db, name);
        }
    }
    println!("LOWSQ worst {:.2} dBFS at {}", worst.0, worst.1);
    assert!(worst.0 <= 0.0, "{} dBFS: {}", worst.0, worst.1);
}

/// The case that once reached +0.17 dBFS with the transformer clipping its low band and adding
/// the difference back: SET tube 2, knobs at their maxima, Amount -20, 4 ohm / Peak 3 / Zout 200,
/// offset +20, a 60 Hz square at -6 dBFS on a fresh stage. A saturating core passes less, never
/// more, so the square stays well under the input's level plus the load's bloom.
#[test]
fn the_transformer_never_adds_gain_to_a_low_square() {
    if cfg!(debug_assertions) {
        return;
    }
    let rate = 48_000u32;
    let p = corner(Voicing::Set, 2, 1, -20.0, (4.0, 3.0, 200.0), 20.0);
    let mut st = boxed_stage(rate);
    apply(&mut st, &p, rate);
    let _ = run_stereo(&mut st, &vec![0.0; 4096], 64);
    let db = 20.0 * low_square_peak(&mut st, rate, -6.0, 60.0).log10();
    println!("TRANSFORMER 60 Hz square at -6 dBFS: output {db:.2} dBFS");
    assert!(db <= -3.0, "{db} dBFS");
}

/// How much louder (dB) a 997 Hz tone at -60 dBFS comes out, relative to its input, than one at
/// -12 dBFS (the level the makeup is set for), at the stock tube and a flat load.
fn low_level_rise_db(v: Voicing, amount: f32) -> f32 {
    let rate = 48_000u32;
    let mut p = params(v, 0, amount);
    p.imperfections.noise = 0.0;
    p.load.rating_ohm = 300.0;
    p.load.peak = 1.0;
    let n = coherent_len(rate, 997.0, 16_384);
    let gain = |dbfs: f32| {
        let t = tone(rate, &p, 997.0, dbfs, 2 * rate as usize, n);
        stereo_rms_db(&t.l, &t.r) - rms_db(&t.x)
    };
    gain(-60.0) - gain(-12.0)
}

#[test]
fn the_low_level_gain_rise_grows_with_the_amount() {
    if cfg!(debug_assertions) {
        return;
    }
    for v in ALL {
        let rises: Vec<f32> = [0.0f32, 12.0, 30.0]
            .iter()
            .map(|a| low_level_rise_db(v, *a))
            .collect();
        println!(
            "RISE {v:?}: amount 0 {:.1} dB, +12 {:.1} dB, +30 {:.1} dB",
            rises[0], rises[1], rises[2]
        );
        assert!(
            rises[0] <= rises[1] && rises[1] <= rises[2],
            "{v:?}: {rises:?}"
        );
        assert!(rises[2] < 35.0, "{v:?}: {rises:?}");
        if v != Voicing::Hybrid {
            // The tube carries the whole signal: its compression is the rise.
            assert!(rises[2] > 3.0, "{v:?}: {rises:?}");
        }
    }
}
