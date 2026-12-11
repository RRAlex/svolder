// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The supply's sag, grid memory and heat, the numbered tube's imperfections, the drift and the
//! generator behind them.

use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;

use svolder_tube::envelopes::{
    EnvKnobs, GRID_BIAS, HEAT_BIAS, HEAT_GAIN_DB, SAG_BIAS, SAG_DEPTH, Supply,
};
use svolder_tube::imperfect::{DRIFT_DB, Drift, Perturb, Unit};
use svolder_tube::params::{Params, Tuning};
use svolder_tube::prng::Rng;

// This binary's own counting allocator (per thread).
struct Counting;

thread_local! {
    static ALLOCS: Cell<usize> = const { Cell::new(0) };
}

fn allocs() -> usize {
    ALLOCS.with(Cell::get)
}

unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let _ = ALLOCS.try_with(|c| c.set(c.get() + 1));
        unsafe { System.alloc(layout) }
    }

    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        unsafe { System.dealloc(ptr, layout) }
    }

    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        let _ = ALLOCS.try_with(|c| c.set(c.get() + 1));
        unsafe { System.realloc(ptr, layout, new_size) }
    }
}

#[global_allocator]
static ALLOC: Counting = Counting;

const RATE: u32 = 48_000;
const BLOCK: usize = 16;

fn knobs(
    sag: f32,
    grid: f32,
    heat: f32,
    att: f32,
    rel: f32,
    grid_ms: f32,
    heat_s: f32,
) -> EnvKnobs {
    EnvKnobs {
        sag,
        grid,
        heat,
        tuning: Tuning {
            sag_att_ms: att,
            sag_rel_ms: rel,
            grid_ms,
            heat_s,
            bias_offset: 0.0,
        },
    }
}

fn sag_only() -> EnvKnobs {
    knobs(100.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0)
}

/// Feed `n` blocks of the constant `(l, r)`; the `Mod` of each block's end.
fn feed(
    s: &mut Supply,
    k: &EnvKnobs,
    l: f32,
    r: f32,
    blocks: usize,
) -> Vec<svolder_tube::envelopes::Mod> {
    let (bl, br) = ([l; BLOCK], [r; BLOCK]);
    (0..blocks).map(|_| s.block(&bl, &br, k)).collect()
}

fn sag_level(m: &svolder_tube::envelopes::Mod) -> f64 {
    f64::from(1.0 - m.headroom) / f64::from(SAG_DEPTH)
}

/// The time in ms at which a series crosses `target` (rising or falling), interpolated between
/// the blocks' ends.
fn crossing_ms(series: &[f64], target: f64) -> f64 {
    let block_ms = BLOCK as f64 / f64::from(RATE) * 1000.0;
    for i in 1..series.len() {
        let (a, b) = (series[i - 1], series[i]);
        if (a - target) * (b - target) <= 0.0 && a != b {
            return ((i - 1) as f64 + (target - a) / (b - a)) * block_ms + block_ms;
        }
    }
    panic!("never crossed {target}");
}

#[test]
fn pcg32_matches_the_published_vector_and_is_fixed_integer_maths() {
    // The reference demo: pcg32_srandom(42, 54).
    let mut r = Rng::with_stream(42, 54);
    let want = [
        0xa15c02b7u32,
        0x7b47f409,
        0xba1d3330,
        0x83d2f293,
        0xbfa4784b,
        0xcbed606e,
    ];
    for w in want {
        assert_eq!(r.next_u32(), w);
    }
    // The seeded constructor is a fixed rule: the same seed, the same bits; a pinned value.
    let mut a = Rng::new(7);
    let mut b = Rng::new(7);
    for _ in 0..100 {
        assert_eq!(a.next_u32(), b.next_u32());
    }
    assert_ne!(Rng::new(7).next_u32(), Rng::new(8).next_u32());
    let mut p = Rng::new(0x0123_4567_89AB_CDEF);
    assert_eq!(p.next_u32(), PINNED_FIRST);
    let mut f = Rng::new(1);
    for _ in 0..10_000 {
        let x = f.next_f32();
        assert!((0.0..1.0).contains(&x));
    }
}

const PINNED_FIRST: u32 = 1_424_008_550;

#[test]
fn a_left_only_burst_sags_the_right_too() {
    let k = sag_only();
    let mut s = Supply::new(RATE);
    let left = feed(&mut s, &k, 0.9, 0.0, 200);
    let mut s2 = Supply::new(RATE);
    let right = feed(&mut s2, &k, 0.0, 0.9, 200);
    let m = left.last().unwrap();
    assert!(m.headroom < 0.9, "headroom {}", m.headroom);
    // One supply: the same Mod whichever channel carries the signal, and for both.
    assert_eq!(m, right.last().unwrap());
    let mut s3 = Supply::new(RATE);
    let silent = feed(&mut s3, &k, 0.0, 0.0, 200);
    assert_eq!(silent.last().unwrap().headroom, 1.0);
}

fn attack_release_ms(att: f32, rel: f32) -> (f64, f64) {
    let k = knobs(100.0, 0.0, 0.0, att, rel, 0.0, 0.0);
    let level = 0.6;
    let mut s = Supply::new(RATE);
    let blocks_for = |ms: f32| (ms * 10.0 * RATE as f32 / 1000.0 / BLOCK as f32) as usize;
    let up: Vec<f64> = feed(
        &mut s,
        &k,
        level,
        level,
        blocks_for(if att > 0.0 { att } else { 20.0 }),
    )
    .iter()
    .map(sag_level)
    .collect();
    let target = 0.632_120_6 * f64::from(level);
    let a = crossing_ms(&up, target);
    let down: Vec<f64> = feed(
        &mut s,
        &k,
        0.0,
        0.0,
        blocks_for(if rel > 0.0 { rel } else { 500.0 }),
    )
    .iter()
    .map(sag_level)
    .collect();
    let r = crossing_ms(&down, 0.367_879_4 * *up.last().unwrap());
    (a, r)
}

#[test]
fn sag_attack_and_release_hit_their_constants_within_ten_percent() {
    for (att, rel) in [(0.0, 0.0), (5.0, 100.0), (50.0, 2000.0), (20.0, 500.0)] {
        let (a, r) = attack_release_ms(att, rel);
        let (wa, wr) = (
            if att > 0.0 { att } else { 20.0 },
            if rel > 0.0 { rel } else { 500.0 },
        );
        eprintln!("sag attack {a:.2} ms (set {wa}), release {r:.1} ms (set {wr})");
        assert!((a / f64::from(wa) - 1.0).abs() < 0.10, "attack {a} vs {wa}");
        assert!(
            (r / f64::from(wr) - 1.0).abs() < 0.10,
            "release {r} vs {wr}"
        );
    }
}

#[test]
fn a_peak_over_grid_conduction_shifts_the_bias_and_it_recovers_in_t_grid() {
    let grid_ms = 100.0;
    let k = knobs(0.0, 100.0, 0.0, 0.0, 0.0, grid_ms, 0.0);
    // Below the knee: nothing.
    let mut s = Supply::new(RATE);
    for m in feed(&mut s, &k, 0.6, 0.6, 100) {
        assert_eq!(m.bias_shift, 0.0);
    }
    // One full-scale sample in the right channel, then silence.
    let mut s = Supply::new(RATE);
    let mut peak = [0.0f32; BLOCK];
    peak[0] = 1.0;
    let first = s.block(&[0.0; BLOCK], &peak, &k).bias_shift;
    assert!(first < -0.9 * GRID_BIAS, "shift {first}");
    let rest = feed(&mut s, &k, 0.0, 0.0, 6000 / BLOCK * 10);
    let n = (f64::from(grid_ms) / 1000.0 * f64::from(RATE) / BLOCK as f64).round() as usize;
    let ratio = f64::from(rest[n - 1].bias_shift) / f64::from(first);
    let t_ms = (n as f64 * BLOCK as f64 / f64::from(RATE)) * 1000.0;
    let tau = -t_ms / ratio.ln();
    eprintln!(
        "grid recovery: tau {tau:.1} ms (set {grid_ms}), left after 10 tau {:.2e}",
        rest.last().unwrap().bias_shift
    );
    assert!((tau / f64::from(grid_ms) - 1.0).abs() < 0.10, "tau {tau}");
    assert!(rest.last().unwrap().bias_shift.abs() < 1e-4 * GRID_BIAS.abs());
    // The memory at 0 % shifts nothing.
    let k0 = knobs(0.0, 0.0, 0.0, 0.0, 0.0, grid_ms, 0.0);
    let m = Supply::new(RATE).block(&[0.0; BLOCK], &peak, &k0);
    assert_eq!(m.bias_shift, 0.0);
}

/// The gain in dB after `secs` seconds of full scale at heat time `t_heat` (full heat).
fn heat_after(t_heat: f32, secs: f64) -> f64 {
    let k = knobs(0.0, 0.0, 100.0, 0.0, 0.0, 0.0, t_heat);
    let mut s = Supply::new(RATE);
    let bl = [1.0f32; 64];
    let blocks = (secs * f64::from(RATE) / 64.0).round() as usize;
    let mut m = s.block(&bl, &bl, &k);
    for _ in 1..blocks {
        m = s.block(&bl, &bl, &k);
    }
    f64::from(m.gain_db)
}

#[test]
fn heat_moves_the_gain_at_most_half_a_db_and_reaches_its_constant_at_t_heat() {
    // After one time constant the gain has taken 1 - 1/e of its range.
    let want = -f64::from(HEAT_GAIN_DB) * 0.632_120_6;
    for t_heat in [10.0f32, 60.0, 120.0] {
        let g = heat_after(t_heat, f64::from(t_heat));
        eprintln!("heat after {t_heat} s at full scale: {g:.3} dB (want {want:.3})");
        assert!((g / want - 1.0).abs() < 0.10, "t_heat {t_heat}: {g}");
        assert!(g <= 0.0 && g >= -f64::from(HEAT_GAIN_DB));
    }
    let bl = [1.0f32; 64];
    let k0 = knobs(0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 60.0);
    assert_eq!(Supply::new(RATE).block(&bl, &bl, &k0).gain_db, 0.0);
}

#[test]
fn the_static_bias_offset_is_not_part_of_the_mod() {
    let (l, r) = ([0.9f32; 64], [0.2f32; 64]);
    let run = |off: f32| {
        let mut k = knobs(100.0, 100.0, 100.0, 0.0, 0.0, 0.0, 0.0);
        k.tuning.bias_offset = off;
        let mut s = Supply::new(RATE);
        (0..300).map(|_| s.block(&l, &r, &k)).collect::<Vec<_>>()
    };
    let base = run(0.0);
    assert!(base.last().unwrap().bias_shift < -0.01, "not exercised");
    assert_eq!(base, run(1.0));
    assert_eq!(base, run(-1.0));
    // At rest with the offset set, the shift is exactly 0.
    let mut k = sag_only();
    k.tuning.bias_offset = 1.0;
    assert_eq!(
        Supply::new(RATE)
            .block(&[0.0; 64], &[0.0; 64], &k)
            .bias_shift,
        0.0
    );
}

/// The bounds every `Mod` field stays within.
fn check_mod(m: &svolder_tube::envelopes::Mod) {
    let bias_max = SAG_BIAS + GRID_BIAS + HEAT_BIAS;
    assert!(m.headroom.is_finite() && m.bias_shift.is_finite() && m.gain_db.is_finite());
    assert!(
        (1.0 - SAG_DEPTH..=1.0).contains(&m.headroom),
        "headroom {}",
        m.headroom
    );
    assert!(
        (-HEAT_GAIN_DB..=0.0).contains(&m.gain_db),
        "gain {}",
        m.gain_db
    );
    assert!(m.bias_shift.abs() <= bias_max, "bias {}", m.bias_shift);
}

#[derive(Clone, Copy)]
struct Range {
    lo: f32,
    hi: f32,
}

impl Range {
    fn new() -> Range {
        Range {
            lo: f32::MAX,
            hi: f32::MIN,
        }
    }
    fn add(&mut self, v: f32) {
        self.lo = self.lo.min(v);
        self.hi = self.hi.max(v);
    }
}

/// One hour, one step of `HOUR_RATE` per sample (a coarse 1 kHz clock: every envelope's constants
/// are still many steps long), in blocks of 64 samples.
const HOUR_RATE: u32 = 1000;
const HOUR_BLOCKS: usize = 3600 * HOUR_RATE as usize / 64;

#[test]
fn a_simulated_hour_at_full_scale_and_an_hour_of_silence_stay_finite_and_in_range() {
    let k = knobs(100.0, 100.0, 100.0, 0.0, 0.0, 0.0, 0.0);
    let (mut head, mut bias, mut gain) = (Range::new(), Range::new(), Range::new());
    let mut note = |m: svolder_tube::envelopes::Mod| {
        check_mod(&m);
        head.add(m.headroom);
        bias.add(m.bias_shift);
        gain.add(m.gain_db);
    };
    // Hour 1: music-like bursts, full-scale square waves of either sign, rests, and the odd
    // non-finite or oversized sample.
    let mut rng = Rng::new(99);
    let mut s = Supply::new(HOUR_RATE);
    let (mut l, mut r) = ([0.0f32; 64], [0.0f32; 64]);
    let mut state = (0u32, 0.0f32);
    for _ in 0..HOUR_BLOCKS {
        if state.0 == 0 {
            state = (
                1 + rng.next_u32() % 400,
                [0.0, 0.05, 0.4, 1.0, 1.0][(rng.next_u32() % 5) as usize],
            );
        }
        state.0 -= 1;
        let sign = if rng.next_u32() & 1 == 0 { 1.0 } else { -1.0 };
        l.fill(state.1 * sign);
        r.fill(
            state.1
                * if rng.next_u32().is_multiple_of(3) {
                    0.0
                } else {
                    -sign
                },
        );
        if rng.next_u32().is_multiple_of(5000) {
            l[3] = f32::NAN;
            r[9] = f32::INFINITY;
            l[10] = 7.0;
        }
        note(s.block(&l, &r, &k));
    }
    eprintln!(
        "hour of bursts: headroom {:.4}..{:.4}, bias {:.4}..{:.4}, gain {:.4}..{:.4} dB",
        head.lo, head.hi, bias.lo, bias.hi, gain.lo, gain.hi
    );
    assert!(
        head.lo < 0.95 && bias.lo < -0.05 && gain.lo < -0.1,
        "envelopes were not exercised"
    );
    // Hour 2: constant full scale, held; then an hour of silence ends at exact zeros.
    let mut full = Range::new();
    let loud = [1.0f32; 64];
    let mut last = s.block(&loud, &loud, &k);
    for _ in 0..HOUR_BLOCKS {
        last = s.block(&loud, &loud, &k);
        check_mod(&last);
        full.add(last.gain_db);
    }
    eprintln!(
        "hour at full scale: headroom {:.4}, bias {:.4}, gain {:.4} dB",
        last.headroom, last.bias_shift, last.gain_db
    );
    assert!(last.headroom < 1.0 - 0.99 * SAG_DEPTH && last.gain_db < -0.99 * HEAT_GAIN_DB);
    let zero = [0.0f32; 64];
    assert!(!s.at_rest());
    for _ in 0..HOUR_BLOCKS {
        last = s.block(&zero, &zero, &k);
        check_mod(&last);
    }
    // The state itself is exactly 0: a denormal tail would cast to 0.0 in the Mod unseen.
    assert!(s.at_rest(), "state left over after an hour of silence");
    assert_eq!(
        (last.headroom, last.bias_shift, last.gain_db),
        (1.0, 0.0, 0.0)
    );
    // A fresh supply on an hour of silence: exact zeros throughout.
    let mut f = Supply::new(HOUR_RATE);
    for _ in 0..HOUR_BLOCKS {
        let m = f.block(&zero, &zero, &k);
        assert_eq!((m.headroom, m.bias_shift, m.gain_db), (1.0, 0.0, 0.0));
        assert!(f.at_rest());
    }
    // The drift over the same hour.
    let mut d = Drift::new(5, 0);
    let mut dr = Range::new();
    for _ in 0..HOUR_BLOCKS {
        let v = d.step(0.064);
        assert!(v.is_finite() && v.abs() <= DRIFT_DB);
        dr.add(v);
    }
    eprintln!("hour of drift: {:.3}..{:.3} dB", dr.lo, dr.hi);
    assert!(dr.hi - dr.lo > 0.05);
}

#[test]
fn the_tube_number_gives_the_same_perturbation_and_drift_bits() {
    for number in [0u32, 1, 42, 4_000_000_000] {
        for ch in [0u8, 1] {
            let (a, b) = (Unit::new(number, ch), Unit::new(number, ch));
            assert_eq!(a.gain.to_bits(), b.gain.to_bits());
            assert_eq!(a.bias.to_bits(), b.bias.to_bits());
        }
        let (mut a, mut b) = (Drift::new(number, 0), Drift::new(number, 0));
        for _ in 0..5000 {
            assert_eq!(a.step(0.5).to_bits(), b.step(0.5).to_bits());
        }
    }
    assert_ne!(Unit::new(1, 0), Unit::new(2, 0));
    assert_ne!(Unit::new(1, 0), Unit::new(1, 1));
    let (mut a, mut b) = (Drift::new(1, 0), Drift::new(2, 0));
    assert_ne!(a.step(100.0).to_bits(), b.step(100.0).to_bits());
}

#[test]
fn the_numbered_tube_is_pinned_bit_for_bit() {
    let bits = |n: u32, ch: u8| {
        let p = Unit::new(n, ch);
        [p.gain.to_bits(), p.bias.to_bits()]
    };
    let got = [bits(42, 0), bits(42, 1)];
    let mut d = Drift::new(42, 0);
    let steps: Vec<u32> = (0..4).map(|_| d.step(60.0).to_bits()).collect();
    assert_eq!(got, PIN_UNIT);
    assert_eq!(steps, PIN_DRIFT);
}

const PIN_UNIT: [[u32; 2]; 2] = [
    [3_154_466_523, 3_157_032_018],
    [1_005_618_735, 3_144_590_213],
];
const PIN_DRIFT: [u32; 4] = [1_020_034_481, 1_030_687_708, 1_031_320_238, 1_031_291_863];

#[test]
fn a_fresh_drift_starts_at_zero_and_a_per_sample_clock_does_not_stall() {
    for n in 0..1000u32 {
        for ch in [0u8, 1] {
            assert_eq!(Drift::new(n, ch).step(0.0), 0.0, "number {n}");
        }
    }
    // Past 128 s, steps of one sample at 192 kHz still advance the clock: they land where one
    // big step does.
    let dt = 1.0 / 192_000.0;
    for n in [1u32, 7, 42] {
        let (mut a, mut b) = (Drift::new(n, 0), Drift::new(n, 0));
        a.step(200.0);
        b.step(200.0);
        let mut last = 0.0;
        for _ in 0..192_000 * 5 {
            last = a.step(dt);
        }
        let want = b.step(5.0);
        assert!((last - want).abs() < 1e-4, "number {n}: {last} vs {want}");
        assert_ne!(last, 0.0);
    }
}

#[test]
fn mismatch_at_full_strength_differs_the_channels_by_one_to_three_percent() {
    let (mut lo, mut hi, mut sum) = (f32::MAX, f32::MIN, 0.0f64);
    let (mut left_hot, mut dev_lo, mut dev_hi) = (0, f32::MAX, 0.0f32);
    for n in 0..1000u32 {
        let (l, r) = (Unit::new(n, 0), Unit::new(n, 1));
        let d = (l.gain - r.gain).abs();
        lo = lo.min(d);
        hi = hi.max(d);
        sum += f64::from(d);
        left_hot += usize::from(l.gain > 0.0);
        for p in [l, r] {
            dev_lo = dev_lo.min(p.gain.abs());
            dev_hi = dev_hi.max(p.gain.abs());
            assert!(p.bias.abs() <= 0.02);
        }
        assert!((0.0099..=0.0301).contains(&d), "number {n}: {d}");
    }
    eprintln!(
        "mismatch over 1000 numbers: |dL-dR| {:.4}..{:.4} (mean {:.4}); per channel {:.4}..{:.4}; left hot in {left_hot}",
        lo,
        hi,
        sum / 1000.0,
        dev_lo,
        dev_hi
    );
    assert!(hi - lo > 0.01, "no spread");
    assert!((300..700).contains(&left_hot));
    // At 0 % none, exactly; in between, in proportion.
    let p = Unit::new(9, 0);
    assert_eq!(p.scaled(0.0), Perturb::NONE);
    assert_eq!(p.scaled(f32::NAN), Perturb::NONE);
    assert_eq!(p.scaled(100.0), p);
    assert_eq!(p.scaled(500.0), p);
    assert!((p.scaled(50.0).gain - p.gain * 0.5).abs() < 1e-9);
}

#[test]
fn bad_input_and_a_zero_knob_never_give_nan() {
    let k = knobs(f32::NAN, 1e9, -5.0, f32::NAN, -1.0, f32::INFINITY, 0.0);
    let mut s = Supply::new(RATE);
    let bad = [
        f32::NAN,
        f32::INFINITY,
        f32::NEG_INFINITY,
        1e30,
        -1e30,
        0.0,
        0.5,
        1.0,
    ];
    for _ in 0..1000 {
        let m = s.block(&bad, &bad, &k);
        assert!(m.headroom.is_finite() && m.bias_shift.is_finite() && m.gain_db.is_finite());
    }
    let m = s.block(&[], &[], &sag_only());
    assert!(m.headroom.is_finite());
    let mut d = Drift::new(3, 1);
    for dt in [f32::NAN, -5.0, f32::INFINITY, 1e20, 0.0] {
        assert!(d.step(dt).abs() <= DRIFT_DB);
    }
}

#[test]
fn the_knobs_come_from_the_params() {
    let mut p = Params::default();
    p.knobs.sag = 33.0;
    p.imperfections.grid = 44.0;
    p.imperfections.heat = 55.0;
    p.knobs.tuning.grid_ms = 77.0;
    let k = EnvKnobs::from(&p);
    assert_eq!((k.sag, k.grid, k.heat), (33.0, 44.0, 55.0));
    assert_eq!(k.tuning, p.knobs.tuning);
}

#[test]
fn nothing_allocates_per_block() {
    let k = sag_only();
    let mut s = Supply::new(RATE);
    let mut d = Drift::new(8, 1);
    let bl = [0.8f32; 64];
    let before = allocs();
    let mut acc = 0.0f32;
    for i in 0..2000u32 {
        acc += s.block(&bl, &bl, &k).headroom;
        acc += d.step(0.001);
        acc += Unit::new(i, 0).gain;
        acc += Rng::new(u64::from(i)).next_f32();
    }
    assert_eq!(allocs(), before, "allocated ({acc})");
}
