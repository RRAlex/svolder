// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The oversampler, the antialiased curve table and the DC blocker, measured with `tanh` as the
//! stand-in curve.

mod common;

use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;

use common::{FLOOR_DB, coherent_len, rms_db, sine};
use realfft::RealFftPlanner;
use svolder_tube::curve::Table;
use svolder_tube::dc::DcBlocker;
use svolder_tube::oversample::{Oversampler, factor_for, latency, supported_factor};

// This binary's own counting allocator (per thread): `common`'s self tests count allocations
// themselves and must not see this one.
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

const WARMUP: usize = 4000;
const RATES: [u32; 7] = [44_100, 48_000, 88_200, 96_000, 176_400, 192_000, 384_000];
const LEVEL_DB: f32 = -12.0;

fn tanh_table() -> Box<Table> {
    let mut t = Box::new(Table::new());
    t.fill(f32::tanh);
    t
}

/// A sine at `LEVEL_DB` plus `drive_db`, through tanh at `factor` times the host rate, with or
/// without first-order antialiasing; the host-rate output after the warm-up.
fn through_tanh(rate: u32, hz: f32, drive_db: f32, factor: u8, adaa: bool) -> Vec<f32> {
    let n = coherent_len(rate, hz, 32_768);
    let gain = 10f32.powf(drive_db / 20.0);
    let input = sine(rate, hz, LEVEL_DB, WARMUP + n);
    let table = tanh_table();
    let mut os = (factor > 1).then(|| Oversampler::new(factor, rate));
    let mut prev = 0.0f32;
    let mut buf = [0.0f32; 8];
    let mut out = Vec::with_capacity(input.len());
    for &x in &input {
        let x = x * gain;
        let y = match os.as_mut() {
            Some(os) => {
                let k = usize::from(factor);
                os.up(x, &mut buf[..k]);
                for v in &mut buf[..k] {
                    let s = *v;
                    *v = if adaa { table.adaa1(s, prev) } else { s.tanh() };
                    prev = s;
                }
                os.down(&buf[..k])
            }
            None if adaa => {
                let y = table.adaa1(x, prev);
                prev = x;
                y
            }
            None => x.tanh(),
        };
        out.push(y);
    }
    out.split_off(WARMUP)
}

/// The loudest bin below `max_hz` that is neither DC nor one of the first `upto` harmonics of
/// `hz`: the loudest folded component that can be heard. `hz` times the length must be a whole
/// number of cycles at `rate`, and `rate / hz` must not be a whole number.
fn folded_below(sig: &[f32], rate: u32, hz: f32, upto: usize, max_hz: f32) -> f32 {
    let n = sig.len();
    let ratio = f64::from(rate) / f64::from(hz);
    assert!(
        (ratio - ratio.round()).abs() > 1e-6,
        "{rate} / {hz} is whole"
    );
    let b0 = (f64::from(hz) * n as f64 / f64::from(rate)).round() as usize;
    let fft = RealFftPlanner::<f32>::new().plan_fft_forward(n);
    let mut input = sig.to_vec();
    let mut spectrum = fft.make_output_vec();
    fft.process(&mut input, &mut spectrum).expect("fft length");
    let max_bin = (f64::from(max_hz) * n as f64 / f64::from(rate)) as usize;
    spectrum
        .iter()
        .enumerate()
        .skip(1)
        .take_while(|(k, _)| *k <= max_bin)
        .filter(|(k, _)| !(k % b0 == 0 && k / b0 <= upto))
        .map(|(k, c)| {
            let scale = if 2 * k == n { 1.0 } else { 2.0 };
            let mag = scale * c.norm() / n as f32;
            if mag > 0.0 {
                (20.0 * mag.log10()).max(FLOOR_DB)
            } else {
                FLOOR_DB
            }
        })
        .fold(FLOOR_DB, f32::max)
}

/// The folding that counts at `rate`: every component up to 48 kHz, only those under 20 kHz above.
fn heard_limit(rate: u32) -> f32 {
    if rate <= 48_000 {
        rate as f32 / 2.0
    } else {
        20_000.0
    }
}

fn folded(rate: u32, hz: f32, drive_db: f32, factor: u8, adaa: bool) -> f32 {
    let out = through_tanh(rate, hz, drive_db, factor, adaa);
    folded_below(
        &out,
        rate,
        hz,
        (rate as f32 / 2.0 / hz) as usize + 1,
        heard_limit(rate),
    )
}

#[test]
fn the_factor_never_rises_with_the_rate() {
    let mut last = u8::MAX;
    for rate in [44_100, 48_000, 88_200, 96_000, 176_400, 192_000, 384_000] {
        let f = factor_for(rate);
        assert!(matches!(f, 1 | 2 | 4 | 8), "{rate}: {f}");
        assert!(f <= last, "{rate}: {f} after {last}");
        last = f;
    }
    assert!(factor_for(44_100) >= 2 && factor_for(48_000) >= 2);
}

#[test]
fn without_either_tool_the_folding_is_above_minus_70() {
    for rate in [44_100, 48_000] {
        for hz in [997.0, 10_000.0] {
            let l = folded(rate, hz, 30.0, 1, false);
            assert!(l > -70.0, "{rate} Hz, {hz} Hz: {l}");
        }
    }
}

/// The two targets, in dBFS: at +30 dB of drive and at +10 dB.
const TARGETS: [(f32, f32); 2] = [(30.0, -90.0), (10.0, -100.0)];

/// Whether `factor` meets both targets at `rate` for both tones; the worst margin in dB.
fn margin(rate: u32, factor: u8) -> f32 {
    let mut worst = f32::MAX;
    for hz in [997.0, 10_000.0] {
        for (drive, target) in TARGETS {
            let l = folded(rate, hz, drive, factor, true);
            eprintln!(
                "{rate} Hz {hz} Hz +{drive} dB factor {factor}: folded {l:.1} dBFS (target {target})"
            );
            worst = worst.min(target - l);
        }
    }
    worst
}

#[test]
fn the_picked_factor_meets_both_targets_at_every_rate() {
    for rate in RATES {
        let f = factor_for(rate);
        let m = margin(rate, f);
        assert!(m > 0.0, "{rate} Hz factor {f}: short by {} dB", -m);
    }
}

#[test]
fn no_lower_factor_meets_both_targets_so_the_pick_is_the_cheapest() {
    for rate in RATES {
        let f = factor_for(rate);
        if f > 1 {
            let m = margin(rate, f / 2);
            assert!(
                m <= 0.0,
                "{rate} Hz: factor {} also passes (by {m} dB)",
                f / 2
            );
        }
    }
}

/// Prints every factor against every rate for the report.
#[test]
#[ignore = "a survey for the report, not a check"]
fn survey_of_factors_and_rates() {
    for rate in RATES {
        for hz in [997.0, 10_000.0] {
            for drive in [10.0, 30.0] {
                let cells: Vec<String> = [1u8, 2, 4, 8]
                    .iter()
                    .map(|&f| format!("x{f}: {:.1}", folded(rate, hz, drive, f, true)))
                    .collect();
                eprintln!("{rate} {hz} +{drive}: {}", cells.join("  "));
            }
        }
    }
}

/// Prints the folding against the drive for the report.
#[test]
#[ignore = "a survey for the report, not a check"]
fn survey_of_drives() {
    for rate in [44_100, 48_000] {
        for hz in [997.0, 10_000.0] {
            for drive in [5.0, 10.0, 15.0, 20.0, 25.0, 30.0] {
                let cells: Vec<String> = [1u8, 2, 4, 8]
                    .iter()
                    .map(|&f| format!("x{f}: {:.1}", folded(rate, hz, drive, f, true)))
                    .collect();
                eprintln!("{rate} {hz} +{drive}: {}", cells.join("  "));
            }
        }
    }
}

/// Prints the cost of up, antialiased tanh and down per host sample, for the report.
#[test]
#[ignore = "a timing for the report, not a check"]
fn cost_per_host_sample() {
    let table = tanh_table();
    for factor in [1u8, 2, 4, 8] {
        let mut os = Oversampler::new(factor, 48_000);
        let k = usize::from(factor);
        let mut buf = [0.0f32; 8];
        let mut prev = 0.0f32;
        let n = 2_000_000;
        let t0 = std::time::Instant::now();
        let mut acc = 0.0f32;
        for i in 0..n {
            let x = 4.0 * (i as f32 * 0.37).sin();
            os.up(x, &mut buf[..k]);
            for v in &mut buf[..k] {
                let s = *v;
                *v = table.adaa1(s, prev);
                prev = s;
            }
            acc += os.down(&buf[..k]);
        }
        let ns = t0.elapsed().as_nanos() as f64 / n as f64;
        eprintln!("factor {factor}: {ns:.0} ns per host sample per channel ({acc})");
    }
}

/// Gain in dB of a sine at `hz` through up and down with the identity as the curve.
fn passband_gain_db(rate: u32, hz: f32, factor: u8) -> f32 {
    let n = coherent_len(rate, hz, 16_384);
    let input = sine(rate, hz, -6.0, WARMUP + n);
    let mut os = Oversampler::new(factor, rate);
    let k = usize::from(factor);
    let mut buf = [0.0f32; 8];
    let out: Vec<f32> = input
        .iter()
        .map(|&x| {
            os.up(x, &mut buf[..k]);
            os.down(&buf[..k])
        })
        .collect();
    rms_db(&out[WARMUP..]) - rms_db(&input[WARMUP..])
}

#[test]
fn the_filters_are_flat_within_0_05_db_to_20_khz_at_every_rate() {
    for rate in RATES {
        let mut worst = 0.0f32;
        for factor in [2u8, 4, 8] {
            for hz in (1..=10)
                .map(|i| i as f32 * 1_900.0 + 100.0)
                .chain([20_000.0])
            {
                let g = passband_gain_db(rate, hz, factor);
                worst = worst.max(g.abs());
                assert!(
                    g.abs() < 0.05,
                    "{rate} Hz factor {factor} at {hz} Hz: {g} dB"
                );
            }
        }
        eprintln!("{rate} Hz: worst passband error {worst:.4} dB (factors 2, 4, 8)");
    }
}

/// The index of the largest sample of the impulse response of up and down at `factor`.
fn impulse(rate: u32, factor: u8) -> Vec<f32> {
    let mut os = Oversampler::new(factor, rate);
    assert_eq!(os.factor(), supported_factor(factor));
    let k = usize::from(os.factor());
    let mut buf = [0.0f32; 8];
    (0..768)
        .map(|i| {
            os.up(if i == 0 { 1.0 } else { 0.0 }, &mut buf[..k]);
            os.down(&buf[..k])
        })
        .collect()
}

#[test]
fn latency_equals_the_impulse_peak_for_every_supported_factor_at_every_rate() {
    for rate in RATES {
        for factor in 1..=8u8 {
            let out = impulse(rate, factor);
            let peak = out
                .iter()
                .enumerate()
                .max_by(|a, b| a.1.abs().total_cmp(&b.1.abs()))
                .unwrap()
                .0;
            let l = latency(factor, rate);
            assert_eq!(peak as u32, l, "{rate} Hz factor {factor}");
            // The impulse is band-limited to the filters' cut-off, so its peak is a fraction of
            // one.
            assert!(out[peak] > 0.5, "peak {}", out[peak]);
            // A whole-sample delay makes the response symmetric about the peak.
            for d in 1..8.min(peak + 1) {
                let (a, b) = (out[peak - d], out[peak + d]);
                assert!(
                    (a - b).abs() < 1e-5,
                    "{rate} Hz factor {factor} d {d}: {a} vs {b}"
                );
            }
            if matches!(factor, 1 | 2 | 4 | 8) {
                let ms = 1000.0 * f64::from(l) / f64::from(rate);
                eprintln!("{rate} Hz factor {factor}: latency {l} host samples ({ms:.2} ms)");
            }
        }
        assert_eq!(latency(1, rate), 0);
    }
}

#[test]
fn an_unsupported_factor_runs_as_the_one_it_is_mapped_to_and_says_so() {
    for (asked, runs) in [
        (0u8, 1u8),
        (1, 1),
        (2, 2),
        (3, 4),
        (4, 4),
        (5, 4),
        (6, 8),
        (8, 8),
        (200, 8),
    ] {
        assert_eq!(Oversampler::new(asked, 48_000).factor(), runs);
        assert_eq!(supported_factor(asked), runs);
    }
}

#[test]
fn down_and_up_take_any_slice_length_without_panicking() {
    if cfg!(debug_assertions) {
        // A short slice trips the debug assertion by design; the release run checks the safe path.
        return;
    }
    let mut os = Oversampler::new(8, 48_000);
    let mut small = [0.0f32; 3];
    os.up(1.0, &mut small);
    let mut buf = [0.0f32; 8];
    os.up(1.0, &mut buf);
    assert!(os.down(&[]).is_finite());
    assert!(os.down(&buf[..5]).is_finite());
    assert!(os.down(&[0.5; 20]).is_finite());
}

#[test]
fn tiny_inputs_are_flushed() {
    let mut os = Oversampler::new(8, 48_000);
    let mut buf = [0.0f32; 8];
    for _ in 0..2000 {
        os.up(1e-30, &mut buf);
        assert!(
            buf.iter()
                .all(|v| *v == 0.0 || v.abs() >= f32::MIN_POSITIVE)
        );
        let y = os.down(&[1e-30; 8]);
        assert!(y == 0.0 || y.abs() >= f32::MIN_POSITIVE);
    }
}

#[test]
fn the_dc_blocker_settles_a_step_within_a_second() {
    for rate in [44_100u32, 48_000, 96_000, 384_000] {
        let mut dc = DcBlocker::new(rate, 5.0);
        let mut y = 0.0;
        for _ in 0..rate {
            y = dc.process(0.5);
        }
        assert!(y.abs() < 1e-3, "{rate}: {y}");
    }
}

#[test]
fn the_dc_blocker_passes_20_hz_within_half_a_db() {
    for rate in [44_100u32, 48_000, 192_000] {
        let n = coherent_len(rate, 20.0, rate as usize * 2);
        let input = sine(rate, 20.0, -6.0, n);
        let mut dc = DcBlocker::new(rate, 5.0);
        let out: Vec<f32> = input.iter().map(|&x| dc.process(x)).collect();
        let g = rms_db(&out[n / 2..]) - rms_db(&input[n / 2..]);
        assert!(g.abs() < 0.5, "{rate}: {g} dB");
        eprintln!("{rate}: 20 Hz gain {g:.3} dB");
    }
}

#[test]
fn the_table_follows_tanh_and_its_antiderivative() {
    let t = tanh_table();
    let mut worst_f = 0.0f64;
    let mut worst_big_f = 0.0f64;
    let mut x = -15.9f32;
    while x < 15.9 {
        worst_f = worst_f.max(f64::from((t.eval(x) - x.tanh()).abs()));
        x += 0.0137;
    }
    // The antiderivative through a pair of points: ln cosh(b) - ln cosh(a) = (b - a) * adaa1.
    let ln_cosh = |x: f64| x.abs() + (-2.0 * x.abs()).exp().ln_1p() - std::f64::consts::LN_2;
    let mut a = -15.0f32;
    while a < 14.0 {
        let b = a + 0.9;
        let want = (ln_cosh(f64::from(b)) - ln_cosh(f64::from(a))) / f64::from(b - a);
        let got = f64::from(t.adaa1(b, a));
        worst_big_f = worst_big_f.max((got - want).abs());
        a += 0.113;
    }
    eprintln!("table error: curve {worst_f:.2e}, antiderivative (as a slope) {worst_big_f:.2e}");
    assert!(worst_f < 2e-5, "curve {worst_f}");
    assert!(worst_big_f < 2e-5, "antiderivative {worst_big_f}");
}

#[test]
fn adaa_falls_back_to_the_midpoint_when_the_inputs_are_nearly_equal() {
    let t = tanh_table();
    for x in [-3.0f32, -0.5, 0.0, 0.25, 2.0, 7.9] {
        for d in [0.0f32, 1e-9, 1e-7, 1e-6] {
            let v = t.adaa1(x + d, x);
            assert!(v.is_finite());
            assert!((v - (x + d / 2.0).tanh()).abs() < 1e-4, "x {x} d {d}: {v}");
        }
        // Just above the fallback it is the quotient, and the two agree.
        let q = t.adaa1(x + 1e-3, x);
        assert!((q - (x + 5e-4).tanh()).abs() < 1e-4, "x {x}: {q}");
    }
}

#[test]
fn outside_the_table_the_curve_holds_its_end_value() {
    let t = tanh_table();
    assert!((t.eval(100.0) - 1.0).abs() < 1e-5);
    assert!((t.eval(-100.0) + 1.0).abs() < 1e-5);
    let v = t.adaa1(200.0, 50.0);
    assert!((v - 1.0).abs() < 1e-4, "{v}");
    assert!(t.adaa1(f32::MAX, -f32::MAX).is_finite());
}

#[test]
fn up_down_and_adaa_allocate_nothing() {
    let t = tanh_table();
    let mut os2 = Oversampler::new(2, 96_000);
    let mut os4 = Oversampler::new(4, 96_000);
    let mut os8 = Oversampler::new(8, 48_000);
    let mut dc = DcBlocker::new(48_000, 5.0);
    let mut buf = [0.0f32; 8];
    let before = allocs();
    let mut acc = 0.0f32;
    for i in 0..4096 {
        let x = (i as f32 * 0.01).sin();
        os2.up(x, &mut buf[..2]);
        acc += os2.down(&buf[..2]);
        os4.up(x, &mut buf[..4]);
        acc += os4.down(&buf[..4]);
        os8.up(x, &mut buf[..8]);
        acc += os8.down(&buf[..8]);
        acc += t.adaa1(x, acc.fract());
        acc += t.eval(x);
        acc += dc.process(x);
    }
    assert_eq!(allocs(), before);
    assert!(acc.is_finite());
}
