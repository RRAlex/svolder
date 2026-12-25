// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

#![allow(clippy::field_reassign_with_default, clippy::needless_range_loop)]

//! No click: a knob moved from its minimum to its maximum in the middle of a sine, a dragged
//! slider, a voicing change and a switch on and off never make a sample-to-sample step larger than
//! 1.2 times the largest step of the steady signal at either end. No burst: a jump of Amount plays
//! no louder on its way than the louder of its two ends.

mod common;

use common::*;
use svolder_tube::params::{Params, Voicing};
use svolder_tube::presets::RESERVE_DB;
use svolder_tube::stage::{FADE_MS, Stage, latency_for};

const RATE: u32 = 48_000;

fn max_step(sig: &[f32]) -> f32 {
    sig.windows(2)
        .map(|w| (w[1] - w[0]).abs())
        .fold(0.0, f32::max)
}

/// Runs `a` until settled on `hz`, then at a block boundary switches to `b`, and returns the
/// output of both channels from just before the change until `after` samples later, with the
/// stage's state of settling at the end.
fn transition(rate: u32, hz: f32, a: &Params, b: &Params, after: usize) -> (Vec<f32>, Vec<f32>) {
    transition_at(rate, hz, -12.0, a, b, after)
}

/// [`transition`] of a sine at `dbfs`.
fn transition_at(
    rate: u32,
    hz: f32,
    dbfs: f32,
    a: &Params,
    b: &Params,
    after: usize,
) -> (Vec<f32>, Vec<f32>) {
    let mut st = boxed_stage(rate);
    apply(&mut st, a, rate);
    let lead = rate as usize / 4;
    let all = sine(rate, hz, dbfs, lead + after);
    let (mut l, mut r) = (all.clone(), all);
    run_blocks(&mut st, &mut l[..lead], &mut r[..lead], 64);
    st.set(b);
    run_blocks(&mut st, &mut l[lead..], &mut r[lead..], 64);
    (l[lead - 64..].to_vec(), r[lead - 64..].to_vec())
}

/// The steady step of `p`: the last `n` samples after a long enough run.
fn steady_step(rate: u32, hz: f32, p: &Params) -> f32 {
    let n = rate as usize / 10;
    let t = tone(rate, p, hz, -12.0, rate as usize / 2, n);
    max_step(&t.l).max(max_step(&t.r))
}

type Knob = (&'static str, fn(&mut Params, bool));

fn knobs() -> Vec<Knob> {
    fn lo_hi<T: Copy>(lo: T, hi: T, high: bool) -> T {
        if high { hi } else { lo }
    }
    vec![
        ("amount", |p, h| p.knobs.amount_db = lo_hi(-20.0, 30.0, h)),
        ("even", |p, h| p.knobs.even = lo_hi(0.0, 100.0, h)),
        ("warmth", |p, h| p.knobs.warmth = lo_hi(0.0, 100.0, h)),
        ("sag", |p, h| p.knobs.sag = lo_hi(0.0, 100.0, h)),
        ("zout", |p, h| p.knobs.zout = lo_hi(0.1, 200.0, h)),
        ("zload", |p, h| p.load.rating_ohm = lo_hi(4.0, 1000.0, h)),
        ("res_hz", |p, h| p.load.res_hz = lo_hi(20.0, 200.0, h)),
        ("peak", |p, h| p.load.peak = lo_hi(1.0, 3.0, h)),
        ("grid", |p, h| p.imperfections.grid = lo_hi(0.0, 100.0, h)),
        ("heat", |p, h| p.imperfections.heat = lo_hi(0.0, 100.0, h)),
        ("mismatch", |p, h| {
            p.imperfections.mismatch = lo_hi(0.0, 100.0, h)
        }),
        ("drift", |p, h| p.imperfections.drift = lo_hi(0.0, 100.0, h)),
        ("noise", |p, h| p.imperfections.noise = lo_hi(0.0, 100.0, h)),
        // The stage reads the offset at 0 or more (the drive never sits under the chain's own
        // level), so the port's whole range (-60 to +40) is run.
        ("offset", |p, h| p.offset_db = lo_hi(-60.0, 40.0, h)),
        ("number", |p, h| p.knobs.number = lo_hi(1, 65_535, h)),
        ("tube", |p, h| p.knobs.tube = lo_hi(0, 2, h)),
        ("bias", |p, h| {
            p.knobs.tuning.bias_offset = lo_hi(-1.0, 1.0, h)
        }),
    ]
}

fn check_transition(name: &str, rate: u32, hz: f32, a: &Params, b: &Params) {
    let after = (rate as usize * 6) / 10;
    let (l, r) = transition(rate, hz, a, b, after);
    let bound = 1.2 * steady_step(rate, hz, a).max(steady_step(rate, hz, b));
    let got = max_step(&l).max(max_step(&r));
    println!(
        "GLIDE {name} {hz} Hz at {rate}: step {got:.5} bound {bound:.5} ({:.2}x)",
        got / bound * 1.2
    );
    assert!(
        got <= bound,
        "{name} at {hz} Hz, {rate} Hz: step {got} over {bound}"
    );
}

fn tones() -> &'static [f32] {
    if cfg!(debug_assertions) {
        &[100.0]
    } else {
        &[100.0, 997.0]
    }
}

#[test]
fn each_knob_from_minimum_to_maximum_makes_no_click() {
    for (name, set) in knobs() {
        for v in [
            Voicing::Otl,
            Voicing::Hybrid,
            Voicing::Set,
            Voicing::PushPull,
        ] {
            for &hz in tones() {
                let mut a = params(v, 0, 0.0);
                let mut b = a;
                set(&mut a, false);
                set(&mut b, true);
                check_transition(&format!("{name} {v:?}"), RATE, hz, &a, &b);
            }
        }
    }
}

#[test]
fn each_knob_and_back_makes_no_click() {
    for (name, set) in knobs() {
        let mut a = params(Voicing::Otl, 0, 10.0);
        let mut b = a;
        set(&mut a, true);
        set(&mut b, false);
        check_transition(&format!("{name} down"), RATE, 100.0, &a, &b);
    }
}

#[test]
fn a_voicing_change_makes_no_click() {
    let from = [
        Voicing::Otl,
        Voicing::Hybrid,
        Voicing::Set,
        Voicing::PushPull,
    ];
    for a in from {
        for b in from {
            if a == b {
                continue;
            }
            for &hz in tones() {
                check_transition(
                    &format!("{a:?}->{b:?}"),
                    RATE,
                    hz,
                    &params(a, 0, 0.0),
                    &params(b, 0, 0.0),
                );
            }
        }
    }
}

#[test]
fn a_dragged_amount_slider_stays_within_the_step_bound() {
    // The host sets Amount at the top of every 64-sample run: a triangle between -20 and +30 dB
    // that takes one second a way, and 20 dB steps in a random walk.
    for (name, f) in [
        (
            "triangle",
            (|i: usize| {
                let t = (i % 96) as f32 / 48.0;
                -20.0 + 50.0 * if t < 1.0 { t } else { 2.0 - t }
            }) as fn(usize) -> f32,
        ),
        ("walk", |i| {
            let mut x = (i as u32).wrapping_mul(2_654_435_761) ^ 0x9E37_79B9;
            x ^= x >> 15;
            -20.0 + 50.0 * (x % 1000) as f32 / 1000.0
        }),
    ] {
        for &hz in tones() {
            let rate = RATE;
            let mut st = boxed_stage(rate);
            let mut p = params(Voicing::Otl, 0, -20.0);
            apply(&mut st, &p, rate);
            let n = rate as usize;
            let mut l = sine(rate, hz, -12.0, n);
            let mut r = l.clone();
            for (k, at) in (0..n).step_by(64).enumerate() {
                p.knobs.amount_db = f(k);
                st.set(&p);
                let end = (at + 64).min(n);
                st.process(&mut l[at..end], &mut r[at..end]);
            }
            let (mut lo, mut hi) = (
                params(Voicing::Otl, 0, -20.0),
                params(Voicing::Otl, 0, 30.0),
            );
            lo.knobs.amount_db = -20.0;
            hi.knobs.amount_db = 30.0;
            let bound = 1.2 * steady_step(rate, hz, &lo).max(steady_step(rate, hz, &hi));
            let got = max_step(&l[rate as usize / 8..]).max(max_step(&r[rate as usize / 8..]));
            println!("DRAG {name} {hz} Hz: step {got:.5} bound {bound:.5}");
            assert!(got <= bound, "{name} {hz} Hz: step {got} over {bound}");
        }
    }
}

fn peak_db(sig: &[f32]) -> f32 {
    20.0 * sig.iter().fold(0.0f32, |m, x| m.max(x.abs())).log10()
}

#[test]
fn a_jump_of_amount_plays_no_louder_than_the_louder_end() {
    // The loudest input the reserve allows, at the rates with the longest latencies: the drive is
    // ahead of the oversampler and the makeup after it, so the two are apart by that much while
    // Amount glides.
    let mut over = Vec::new();
    for rate in [44_100, 48_000] {
        for v in [
            Voicing::Otl,
            Voicing::Hybrid,
            Voicing::Set,
            Voicing::PushPull,
        ] {
            let steady = |amount: f32| {
                let n = rate as usize / 10;
                let p = params(v, 0, amount);
                let t = tone(rate, &p, 997.0, -RESERVE_DB, rate as usize / 4, n);
                peak_db(&t.l).max(peak_db(&t.r))
            };
            for (from, to) in [(30.0, -20.0), (30.0, 0.0), (0.0, 30.0)] {
                let (a, b) = (params(v, 0, from), params(v, 0, to));
                let after = rate as usize / 5;
                let (l, r) = transition_at(rate, 997.0, -RESERVE_DB, &a, &b, after);
                let got = peak_db(&l).max(peak_db(&r));
                let end = steady(from).max(steady(to));
                println!("JUMP {v:?} {from} to {to} at {rate}: {got:.2} dBFS, ends {end:.2}");
                if got >= 0.0 || got > end + 0.5 {
                    over.push(format!(
                        "{v:?} {from} to {to} at {rate}: {got:.2} over {end:.2} dBFS"
                    ));
                }
            }
        }
    }
    assert!(over.is_empty(), "{over:#?}");
}

/// A structural knob (the even-harmonic share, the tube, the voicing) set to the next of `values`
/// at the top of every 64-sample block of a running stage for a second, then left at the last: the
/// output keeps to the step bound the other glide tests use, taken over every setting the run
/// visits. A change that comes while the fill of the last one runs restarts it, so nothing lands
/// during the drag; the new curve lands, crossfaded, after the last change, and the half second
/// held after it is where a click would show: its second difference stays within 1.5 times the
/// steady signals' (a hard landing bends the output at the 100 Hz tone, where the tone's own bend
/// is tiny), and settings sent again every block must not restart the fill. It runs in the release
/// profile, where the seconds of audio are cheap.
#[test]
#[cfg_attr(
    debug_assertions,
    ignore = "needs the release profile: make tube-release-check"
)]
fn a_structural_knob_changed_every_64_samples_stays_within_the_step_bound() {
    let base = params(Voicing::Otl, 0, 20.0);
    let with = |set: &dyn Fn(&mut Params)| {
        let mut p = base;
        set(&mut p);
        p
    };
    let cases: Vec<(&str, Vec<Params>)> = vec![
        (
            "even",
            [0.0, 100.0, 20.0, 80.0]
                .map(|e| with(&|p| p.knobs.even = e))
                .to_vec(),
        ),
        (
            "tube",
            [0u8, 1, 2, 1].map(|t| with(&|p| p.knobs.tube = t)).to_vec(),
        ),
        (
            "voicing",
            [
                Voicing::Otl,
                Voicing::Set,
                Voicing::Hybrid,
                Voicing::PushPull,
            ]
            .map(|v| params(v, 0, 20.0))
            .to_vec(),
        ),
    ];
    for (name, settings) in cases {
        for &hz in tones() {
            let rate = RATE;
            let mut st = boxed_stage(rate);
            apply(&mut st, &settings[0], rate);
            let drag = rate as usize;
            let n = drag + rate as usize / 2;
            let mut l = sine(rate, hz, -6.0, n);
            let mut r = l.clone();
            let last = settings[1];
            for (k, at) in (0..n).step_by(64).enumerate() {
                st.set(if at < drag {
                    &settings[k % settings.len()]
                } else {
                    &last
                });
                let end = (at + 64).min(n);
                st.process(&mut l[at..end], &mut r[at..end]);
            }
            assert!(
                !st.settling(),
                "{name} {hz} Hz: the last setting never landed"
            );
            let bound = 1.2
                * settings
                    .iter()
                    .map(|p| {
                        let t = tone(rate, p, hz, -6.0, rate as usize / 2, rate as usize / 10);
                        max_step(&t.l).max(max_step(&t.r))
                    })
                    .fold(0.0, f32::max);
            let got = max_step(&l[rate as usize / 8..]).max(max_step(&r[rate as usize / 8..]));
            // The second difference sees a hard landing at a low tone, where the tone's own is
            // tiny: the held half second, which holds the landing, stays within 1.5 times the
            // largest of the steady signals at the settings the run visits.
            let second = |x: &[f32]| {
                x.windows(3)
                    .map(|w| (w[2] - 2.0 * w[1] + w[0]).abs())
                    .fold(0.0, f32::max)
            };
            let steady2 = settings
                .iter()
                .map(|p| {
                    let t = tone(rate, p, hz, -6.0, rate as usize / 2, rate as usize / 10);
                    second(&t.l).max(second(&t.r))
                })
                .fold(0.0, f32::max);
            let held2 = second(&l[drag..]).max(second(&r[drag..]));
            assert!(
                held2 <= 1.5 * steady2,
                "{name} {hz} Hz: the landing bends the output by {held2} over {steady2}"
            );
            println!("STRUCT {name} {hz} Hz: step {got:.5} bound {bound:.5}");
            assert!(got <= bound, "{name} {hz} Hz: step {got} over {bound}");
        }
    }
}

fn rms_of(x: &[f32]) -> f32 {
    rms_db(x)
}

#[test]
fn on_off_on_fades_in_20_ms_with_the_level_of_both_ends() {
    let rate = RATE;
    let lat = latency_for(rate) as usize;
    let mut st: Box<Stage> = boxed_stage(rate);
    let on = params(Voicing::Set, 0, 10.0);
    let mut off = on;
    off.on = false;
    apply(&mut st, &on, rate);
    let lead = rate as usize / 2;
    let seg = rate as usize / 4;
    let all = sine(rate, 997.0, -12.0, lead + 3 * seg);
    let (mut l, mut r) = (all.clone(), all.clone());
    run_blocks(&mut st, &mut l[..lead], &mut r[..lead], 64);
    st.set(&off);
    run_blocks(
        &mut st,
        &mut l[lead..lead + seg],
        &mut r[lead..lead + seg],
        64,
    );
    st.set(&on);
    run_blocks(&mut st, &mut l[lead + seg..], &mut r[lead + seg..], 64);
    // After the fade, off is the input, `lat` samples late, bit for bit.
    let fade = (FADE_MS * 1e-3 * rate as f32) as usize + 64;
    for i in lead + fade..lead + seg {
        assert_eq!(l[i].to_bits(), all[i - lat].to_bits(), "left sample {i}");
        assert_eq!(r[i].to_bits(), all[i - lat].to_bits(), "right sample {i}");
    }
    // The RMS in 1 ms windows through both fades stays within 0.5 dB of the ends.
    let win = rate as usize / 1000;
    let end_db = rms_of(&all[lead - 2000..lead]);
    for (name, from) in [("off", lead), ("on", lead + seg)] {
        let mut worst = 0.0f32;
        let mut i = from;
        while i + win <= from + fade {
            let d = (rms_of(&l[i..i + win]) - end_db).abs();
            worst = worst.max(d);
            i += win;
        }
        println!("FADE {name}: worst 1 ms RMS departure {worst:.2} dB");
        assert!(worst <= 0.5, "fade {name}: {worst} dB");
    }
    // The steps of the on and off fades stay within the steady bound.
    let bound = 1.2 * max_step(&all).max(steady_step(rate, 997.0, &on));
    let got = max_step(&l[lead - 64..]).max(max_step(&r[lead - 64..]));
    assert!(got <= bound, "step {got} over {bound}");
}

#[test]
fn the_fills_cost_per_block_stays_bounded() {
    // A structural change must not spend more than its share in one block: state the cost as
    // points per block and check the stage settles in the time the constants promise.
    let rate = RATE;
    let mut st = boxed_stage(rate);
    let on = params(Voicing::Otl, 0, 0.0);
    apply(&mut st, &on, rate);
    let mut b = on;
    b.knobs.even = 80.0;
    st.set(&b);
    let mut blocks = 0;
    let mut z = vec![0.0f32; 64];
    let mut w = vec![0.0f32; 64];
    while st.settling() {
        st.process(&mut z, &mut w);
        blocks += 1;
        assert!(blocks < 200);
    }
    let ms = blocks as f32 * 64.0 / rate as f32 * 1000.0;
    println!("FILL settled after {blocks} blocks of 64 ({ms:.0} ms)");
    // 4096 points at 36 per ms of audio, then the search and the 20 ms fade: about 149 ms.
    assert!(ms < 170.0, "settling took {ms} ms");
}
