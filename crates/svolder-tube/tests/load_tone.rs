// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The headphone load filter, the warmth low-pass, the SET transformer and the noise floor.

mod common;

use common::{FLOOR_DB, coherent_len, harmonics, sine};
use realfft::RealFftPlanner;
use svolder_tube::load::{LoadFilter, RES_Q, bloom_db, response_db};
use svolder_tube::noise::Floor;
use svolder_tube::params::Load;
use svolder_tube::tone::{Transformer, Warmth};

const RATES: [u32; 3] = [44_100, 48_000, 192_000];

/// The magnitude spectrum in dB of an impulse response of `n` samples, with the frequency of
/// each bin.
fn spectrum_db(h: &[f32], rate: u32) -> Vec<(f32, f32)> {
    let n = h.len();
    let fft = RealFftPlanner::<f32>::new().plan_fft_forward(n);
    let mut input = h.to_vec();
    let mut out = fft.make_output_vec();
    fft.process(&mut input, &mut out).unwrap();
    out.iter()
        .enumerate()
        .map(|(k, c)| {
            (
                k as f32 * rate as f32 / n as f32,
                20.0 * c.norm().max(1e-12).log10(),
            )
        })
        .collect()
}

fn impulse_response(mut f: impl FnMut(f32) -> f32, n: usize) -> Vec<f32> {
    (0..n).map(|i| f(if i == 0 { 1.0 } else { 0.0 })).collect()
}

fn load(rating: f32, res: f32, peak: f32) -> Load {
    Load {
        rating_ohm: rating,
        res_hz: res,
        peak,
    }
}

/// `|Z/(Z+Zout)|` in dB at `f`, with `Z(s) = R (1 + (P - 1) BP(s))` and `BP` the second-order
/// band-pass of centre `res_hz` and quality `RES_Q` (complex arithmetic done by hand).
fn formula_db(f: f64, zout: f64, l: &Load) -> f64 {
    let (r, p) = (f64::from(l.rating_ohm), f64::from(l.peak));
    let w0 = std::f64::consts::TAU * f64::from(l.res_hz);
    let w = std::f64::consts::TAU * f;
    let a = w0 / f64::from(RES_Q);
    // BP = j a w / (w0^2 - w^2 + j a w)
    let (dr, di) = (w0 * w0 - w * w, a * w);
    let den = dr * dr + di * di;
    let (bre, bim) = (di * di / den, a * w * dr / den);
    let (zre, zim) = (r * (1.0 + (p - 1.0) * bre), r * (p - 1.0) * bim);
    let num = (zre * zre + zim * zim).sqrt();
    let dsum = ((zre + zout).powi(2) + zim * zim).sqrt();
    20.0 * (num / dsum).log10()
}

/// The same with only the magnitude of the peak: `|Z| = R (1 + (P - 1) |BP|)`.
fn magnitude_formula_db(f: f64, zout: f64, l: &Load) -> f64 {
    let (r, p) = (f64::from(l.rating_ohm), f64::from(l.peak));
    let x = f / f64::from(l.res_hz);
    let bp = 1.0 / (1.0 + f64::from(RES_Q).powi(2) * (x - 1.0 / x).powi(2)).sqrt();
    let z = r * (1.0 + (p - 1.0) * bp);
    20.0 * (z / (z + zout)).log10()
}

fn filter_spectrum(rate: u32, zout: f32, l: &Load) -> Vec<(f32, f32)> {
    let mut f = LoadFilter::new(rate);
    f.set(zout, l);
    spectrum_db(&impulse_response(|x| f.process(x), 1 << 16), rate)
}

/// The worst deviation in dB between the filter and `formula`, both normalised at 1 kHz, from
/// 20 Hz to 20 kHz.
fn worst_error(rate: u32, zout: f32, l: &Load, formula: fn(f64, f64, &Load) -> f64) -> f32 {
    let spec = filter_spectrum(rate, zout, l);
    let at = |f: f64| formula(f, f64::from(zout), l);
    let k1 = spec.iter().position(|(f, _)| *f >= 1000.0).unwrap();
    let (f1, m1) = spec[k1];
    let mut worst = 0.0f32;
    for (f, m) in spec.iter().filter(|(f, _)| (20.0..=20_000.0).contains(f)) {
        let want = at(f64::from(*f)) - at(f64::from(f1));
        let got = f64::from(*m - m1);
        worst = worst.max((got - want).abs() as f32);
    }
    worst
}

#[test]
fn the_load_filter_matches_the_formula_within_a_tenth_of_a_db() {
    let l = load(300.0, 70.0, 3.0);
    for rate in RATES {
        for zout in [120.0, 30.0] {
            let e = worst_error(rate, zout, &l, formula_db);
            let m = worst_error(rate, zout, &l, magnitude_formula_db);
            eprintln!(
                "rate {rate} zout {zout}: worst error {e:.4} dB, magnitude-only formula {m:.3} dB"
            );
            assert!(e < 0.1, "rate {rate} zout {zout}: {e} dB");
        }
    }
}

#[test]
fn the_load_filter_is_normalised_to_zero_db_at_one_kilohertz() {
    let l = load(300.0, 70.0, 3.0);
    for rate in RATES {
        let spec = filter_spectrum(rate, 120.0, &l);
        let (_, m) = spec.iter().find(|(f, _)| *f >= 1000.0).unwrap();
        assert!(m.abs() < 0.02, "rate {rate}: {m} dB at 1 kHz");
    }
}

#[test]
fn a_peak_of_one_or_a_tiny_zout_is_flat() {
    for (zout, peak) in [(120.0, 1.0), (30.0, 1.0), (0.5, 3.0)] {
        let spec = filter_spectrum(48_000, zout, &load(300.0, 70.0, peak));
        let (lo, hi) = spec
            .iter()
            .filter(|(f, _)| (20.0..=20_000.0).contains(f))
            .fold((f32::MAX, f32::MIN), |(lo, hi), (_, m)| {
                (lo.min(*m), hi.max(*m))
            });
        assert!(
            hi - lo < 0.05,
            "zout {zout} peak {peak}: ripple {} dB",
            hi - lo
        );
    }
}

#[test]
fn the_measured_peak_equals_the_bloom() {
    // 300 ohm dynamic at the stock OTL output, a 32 ohm dynamic and a planar-like flat load.
    let cases = [
        (load(300.0, 70.0, 3.0), 120.0),
        (load(300.0, 70.0, 3.0), 30.0),
        (load(32.0, 100.0, 1.5), 30.0),
        (load(32.0, 100.0, 1.0), 30.0),
        (load(600.0, 40.0, 2.0), 120.0),
        // A resonance high in the port range, where the peak's skirt lifts Z above the rating
        // at 1 kHz.
        (load(300.0, 200.0, 3.0), 120.0),
        (load(32.0, 200.0, 3.0), 120.0),
        (load(16.0, 200.0, 3.0), 120.0),
    ];
    for rate in RATES {
        for (l, zout) in cases {
            let spec = filter_spectrum(rate, zout, &l);
            let peak = spec
                .iter()
                .filter(|(f, _)| (20.0..=20_000.0).contains(f))
                .fold(f32::MIN, |a, (_, m)| a.max(*m));
            let (_, m1) = spec.iter().find(|(f, _)| *f >= 1000.0).unwrap();
            let measured = peak - m1;
            let want = bloom_db(zout, &l);
            eprintln!(
                "rate {rate} {l:?} zout {zout}: measured {measured:.3} dB, bloom {want:.3} dB"
            );
            assert!((measured - want).abs() <= 0.2, "{measured} vs {want}");
        }
    }
}

#[test]
fn bloom_follows_the_filters_peak_over_the_port_range() {
    let mut worst = 0.0f32;
    for rate in RATES {
        for rating in [16.0, 32.0, 300.0, 600.0] {
            for res in [20.0, 70.0, 100.0, 120.0, 150.0, 200.0] {
                for zout in [30.0, 120.0] {
                    let l = load(rating, res, 3.0);
                    let spec = filter_spectrum(rate, zout, &l);
                    let peak = spec
                        .iter()
                        .filter(|(f, _)| (20.0..=20_000.0).contains(f))
                        .fold(f32::MIN, |a, (_, m)| a.max(*m));
                    let (_, m1) = spec.iter().find(|(f, _)| *f >= 1000.0).unwrap();
                    let err = (peak - m1 - bloom_db(zout, &l)).abs();
                    worst = worst.max(err);
                    assert!(err <= 0.2, "{rate} {l:?} zout {zout}: {err} dB");
                }
            }
        }
    }
    eprintln!("worst filter-vs-bloom error {worst:.3} dB");
}

/// The largest sample-to-sample step of `y`.
fn max_step(y: &[f32]) -> f32 {
    y.windows(2)
        .map(|w| (w[1] - w[0]).abs())
        .fold(0.0, f32::max)
}

#[test]
fn a_load_glide_through_peak_one_does_not_click() {
    // The load reads 0 dB at 1 kHz, so the check runs at 100 Hz, where it acts.
    let rate = 44_100;
    let hold = 4410;
    let x = sine(rate, 100.0, -6.0, 3 * hold + 882);
    let mut f = LoadFilter::new(rate);
    let at = |peak: f32| load(300.0, 70.0, peak);
    f.set(120.0, &at(3.0));
    let mut y = Vec::new();
    for (i, v) in x.iter().enumerate() {
        if i >= hold && i < hold + 882 && (i - hold) % 64 == 0 {
            f.set(120.0, &at(3.0 - 2.0 * (i - hold) as f32 / 882.0));
        }
        if i == hold + 882 {
            f.set(120.0, &at(1.0));
        }
        y.push(f.process(*v));
    }
    let steady = max_step(&y[hold / 2..hold]);
    let glide = max_step(&y[hold - 1..hold + 882 + hold / 2]);
    assert!(glide <= 1.2 * steady, "down: {glide} vs steady {steady}");
    // And back up: 1x to 3x.
    let mut g = LoadFilter::new(rate);
    g.set(120.0, &at(1.0));
    let mut y = Vec::new();
    for (i, v) in x.iter().enumerate() {
        if i >= hold && i < hold + 882 && (i - hold) % 64 == 0 {
            g.set(120.0, &at(1.0 + 2.0 * (i - hold) as f32 / 882.0));
        }
        if i == hold + 882 {
            g.set(120.0, &at(3.0));
        }
        y.push(g.process(*v));
    }
    let steady = max_step(&y[hold + 882 + hold / 2..]);
    let glide = max_step(&y[hold - 1..hold + 882 + hold / 2]);
    assert!(glide <= 1.2 * steady, "up: {glide} vs steady {steady}");
}

#[test]
fn set_recomputes_the_response() {
    let mut f = LoadFilter::new(48_000);
    f.set(120.0, &load(300.0, 70.0, 3.0));
    let a = impulse_response(|x| f.process(x), 1 << 14);
    f.set(30.0, &load(300.0, 120.0, 2.0));
    let b = impulse_response(|x| f.process(x), 1 << 14);
    let mut g = LoadFilter::new(48_000);
    g.set(30.0, &load(300.0, 120.0, 2.0));
    let c = impulse_response(|x| g.process(x), 1 << 14);
    assert_ne!(a, b);
    for (x, y) in b.iter().zip(&c) {
        assert!((x - y).abs() < 1e-4, "{x} {y}");
    }
}

#[test]
fn bad_load_values_never_give_a_non_finite_output() {
    let mut f = LoadFilter::new(48_000);
    for l in [
        load(0.0, 0.0, 0.0),
        load(f32::NAN, f32::NAN, f32::NAN),
        load(1e9, 1e9, 1e9),
        load(-5.0, -5.0, -5.0),
    ] {
        for zout in [0.0, -3.0, f32::NAN, f32::INFINITY, 1e9] {
            f.set(zout, &l);
            for i in 0..2000 {
                let y = f.process(if i == 0 { 1.0 } else { 0.0 });
                assert!(y.is_finite(), "{l:?} {zout}: {y}");
            }
        }
    }
}

fn warmth_db(pct: f32, rate: u32, hz: f32) -> f32 {
    let mut w = Warmth::new();
    w.set(pct, rate);
    let n = coherent_len(rate, hz, 48_000);
    let x = sine(rate, hz, -6.0, n);
    let y: Vec<f32> = x.iter().map(|v| w.process(*v)).collect();
    // The second half, after the start-up.
    let h = n / 2;
    let rms =
        |s: &[f32]| (s.iter().map(|v| f64::from(*v).powi(2)).sum::<f64>() / s.len() as f64).sqrt();
    (20.0 * (rms(&y[h..]) / rms(&x[h..])).log10()) as f32
}

#[test]
fn warmth_zero_is_exactly_flat() {
    for rate in RATES {
        let mut w = Warmth::new();
        w.set(0.0, rate);
        let x = sine(rate, 997.0, -6.0, 4800);
        for v in &x {
            assert_eq!(w.process(*v), *v);
        }
        for hz in [100.0, 997.0, 10_000.0, 18_000.0] {
            assert!(warmth_db(0.0, rate, hz).abs() < 0.01, "{rate} {hz}");
        }
    }
}

#[test]
fn warmth_full_is_two_db_down_at_ten_kilohertz() {
    for rate in RATES {
        let top = warmth_db(100.0, rate, 10_000.0);
        assert!((top + 2.0).abs() < 0.15, "rate {rate}: {top} dB at 10 kHz");
        let mid = warmth_db(100.0, rate, 997.0);
        assert!(mid.abs() < 0.1, "rate {rate}: {mid} dB at 997 Hz");
    }
}

#[test]
fn warmth_grows_with_the_amount() {
    let a = warmth_db(25.0, 48_000, 10_000.0);
    let b = warmth_db(50.0, 48_000, 10_000.0);
    let c = warmth_db(100.0, 48_000, 10_000.0);
    assert!(a > b + 0.2 && b > c + 0.4 && a < -0.1, "{a} {b} {c}");
}

#[test]
fn warmth_at_the_top_octave_is_alike_at_every_rate() {
    // The analog one-pole with 2 dB at 10 kHz is 4.6 dB down at 18 kHz.
    for rate in [44_100, 48_000, 96_000, 192_000] {
        let top = warmth_db(100.0, rate, 18_000.0);
        eprintln!(
            "warmth 100 % at {rate}: 18 kHz {top:.2} dB, 10 kHz {:.2} dB",
            warmth_db(100.0, rate, 10_000.0)
        );
        assert!((top + 4.6).abs() <= 1.5, "rate {rate}: {top} dB at 18 kHz");
    }
}

#[test]
fn a_tiny_warmth_gives_a_finite_output() {
    let x = sine(48_000, 1000.0, -6.0, 2000);
    for pct in [
        f32::NAN,
        f32::INFINITY,
        f32::NEG_INFINITY,
        f32::MIN_POSITIVE,
        1e-30,
        1e-14,
        1e-3,
        1e9,
    ] {
        let mut w = Warmth::new();
        w.set(pct, 48_000);
        for v in &x {
            let y = w.process(*v);
            assert!(y.is_finite(), "pct {pct}: {y}");
        }
        // A glide down through the tiny values to zero stays finite too.
        w.set(pct, 44_100);
        w.set(0.0, 44_100);
        assert!(w.process(0.5).is_finite(), "pct {pct}");
    }
}

#[test]
fn leaving_the_warmth_bypass_does_not_click() {
    // 0 -> 100 % over 20 ms in 64-sample steps, at 100 Hz where a click shows.
    let rate = 44_100;
    let hold = 4410;
    let x = sine(rate, 100.0, -6.0, 2 * hold + 882);
    let mut w = Warmth::new();
    w.set(0.0, rate);
    let mut y = Vec::new();
    for (i, v) in x.iter().enumerate() {
        if i >= hold && i < hold + 882 && (i - hold) % 64 == 0 {
            w.set(100.0 * (i - hold) as f32 / 882.0, rate);
        }
        if i == hold + 882 {
            w.set(100.0, rate);
        }
        y.push(w.process(*v));
    }
    let steady = max_step(&y[hold / 2..hold]);
    let glide = max_step(&y[hold - 1..]);
    assert!(glide <= 1.2 * steady, "{glide} vs steady {steady}");
}

fn transformer_run(rate: u32, dbfs: f32) -> (Vec<f32>, Vec<f32>) {
    let n = coherent_len(rate, 50.0, 48_000);
    let x = sine(rate, 50.0, dbfs, n);
    let mut t = Transformer::new(rate);
    // One pass to settle the state, the second one is measured.
    for v in &x {
        t.process(*v);
    }
    let y = x.iter().map(|v| t.process(*v)).collect();
    (x, y)
}

#[test]
fn the_transformer_is_inert_at_minus_forty_dbfs() {
    // The knees sit above a 50 Hz tone at -14 dBFS, so it and everything below passes bit for
    // bit.
    for rate in RATES {
        for dbfs in [-40.0, -20.0] {
            let (x, y) = transformer_run(rate, dbfs);
            assert_eq!(x, y, "rate {rate} at {dbfs}: the signal changed");
            let h = harmonics(&y, rate, 50.0, 4);
            assert!(h[2] < -120.0 && h[3] < -120.0, "{h:?}");
        }
    }
}

#[test]
fn the_transformer_adds_h2_and_h3_at_full_scale() {
    for rate in RATES {
        let (_, y) = transformer_run(rate, 0.0);
        let h = harmonics(&y, rate, 50.0, 4);
        eprintln!(
            "rate {rate}: H1 {:.1} H2 {:.1} H3 {:.1} (dBFS)",
            h[1], h[2], h[3]
        );
        assert!(h[2] - h[1] > -45.0 && h[2] - h[1] < -15.0, "H2 {:?}", h);
        assert!(h[3] - h[1] > -45.0 && h[3] - h[1] < -15.0, "H3 {:?}", h);
    }
}

#[test]
fn the_transformer_grows_with_level_and_leaves_the_treble_alone() {
    let rate = 48_000;
    let mut last = FLOOR_DB;
    for dbfs in [-12.0, -6.0, -3.0, 0.0] {
        let (_, y) = transformer_run(rate, dbfs);
        let h = harmonics(&y, rate, 50.0, 3);
        let rel = h[2].max(h[3]) - h[1];
        assert!(rel > last, "{dbfs}: {rel} after {last}");
        last = rel;
    }
    // A 4 kHz tone at full scale passes unchanged: the saturation only acts below 80 Hz.
    let n = coherent_len(rate, 4000.0, 48_000);
    let x = sine(rate, 4000.0, 0.0, n);
    let mut t = Transformer::new(rate);
    let y: Vec<f32> = x.iter().map(|v| t.process(*v)).collect();
    let worst = x[2000..]
        .iter()
        .zip(&y[2000..])
        .map(|(a, b)| (a - b).abs())
        .fold(0.0f32, f32::max);
    assert!(worst < 0.01, "treble changed by {worst}");
}

#[test]
fn a_reset_block_gives_the_bits_of_a_fresh_one() {
    let x = sine(48_000, 100.0, -3.0, 3000);
    let l = load(300.0, 70.0, 3.0);

    let (mut a, mut b) = (LoadFilter::new(48_000), LoadFilter::new(48_000));
    a.set(120.0, &l);
    b.set(120.0, &l);
    a.process(f32::NAN);
    a.reset();
    for v in &x {
        assert_eq!(a.process(*v).to_bits(), b.process(*v).to_bits());
    }

    let (mut a, mut b) = (Warmth::new(), Warmth::new());
    a.set(80.0, 48_000);
    b.set(80.0, 48_000);
    a.process(f32::NAN);
    a.reset();
    for v in &x {
        assert_eq!(a.process(*v).to_bits(), b.process(*v).to_bits());
    }

    let (mut a, mut b) = (Transformer::new(48_000), Transformer::new(48_000));
    a.process(f32::NAN);
    a.reset();
    let loud = sine(48_000, 50.0, 0.0, 3000);
    for v in &loud {
        assert_eq!(a.process(*v).to_bits(), b.process(*v).to_bits());
    }

    let (mut a, mut b) = (Floor::new(4, 48_000), Floor::new(4, 48_000));
    let (mut s, mut t) = (0.0f32, 0.0f32);
    for _ in 0..777 {
        a.add(100.0, &mut s, &mut t);
    }
    a.reset();
    for _ in 0..3000 {
        let (mut l1, mut r1, mut l2, mut r2) = (0.0f32, 0.0f32, 0.0f32, 0.0f32);
        a.add(100.0, &mut l1, &mut r1);
        b.add(100.0, &mut l2, &mut r2);
        assert_eq!((l1.to_bits(), r1.to_bits()), (l2.to_bits(), r2.to_bits()));
    }
}

/// `n` samples of the floor at `pct` percent.
fn floor_run(seed: u32, rate: u32, pct: f32, n: usize) -> (Vec<f32>, Vec<f32>) {
    let mut fl = Floor::new(seed, rate);
    let (mut l, mut r) = (vec![0.0f32; n], vec![0.0f32; n]);
    for i in 0..n {
        fl.add(pct, &mut l[i], &mut r[i]);
    }
    (l, r)
}

/// The levels in dB (RMS) of the hum bins together and of everything else.
fn hum_and_hiss_db(sig: &[f32]) -> (f32, f32, [f32; 3]) {
    let n = sig.len();
    let fft = RealFftPlanner::<f32>::new().plan_fft_forward(n);
    let mut input = sig.to_vec();
    let mut out = fft.make_output_vec();
    fft.process(&mut input, &mut out).unwrap();
    let hum_bins = [60 * n / 48_000, 120 * n / 48_000, 180 * n / 48_000];
    // The mean-square contribution of bin k.
    let power = |k: usize| f64::from(out[k].norm_sqr()) * 2.0 / (n as f64 * n as f64);
    let hiss: f64 = (1..out.len() - 1)
        .filter(|k| !hum_bins.contains(k))
        .map(power)
        .sum();
    let hum: Vec<f64> = hum_bins.iter().map(|k| power(*k)).collect();
    let db = |p: f64| (10.0 * p.log10()) as f32;
    (
        db(hum.iter().sum()),
        db(hiss),
        [db(hum[0] * 2.0), db(hum[1] * 2.0), db(hum[2] * 2.0)],
    )
}

#[test]
fn the_noise_floor_at_full_has_the_stated_hiss_and_hum() {
    let rate = 48_000;
    // Eight seconds: a whole number of 60 Hz cycles and enough for the 1/f part to settle.
    let n = 8 * rate as usize;
    let (l, r) = floor_run(7, rate, 100.0, n);
    for (name, ch) in [("left", &l), ("right", &r)] {
        let (hum, hiss, peaks) = hum_and_hiss_db(ch);
        eprintln!("{name}: hum {hum:.2} dBFS rms, hiss {hiss:.2} dBFS rms, hum peaks {peaks:?}");
        assert!((hum + 84.0).abs() <= 1.0, "{name} hum {hum}");
        assert!((hiss + 90.0).abs() <= 1.0, "{name} hiss {hiss}");
        // The three hum lines fall off with the harmonic number.
        let h = harmonics(ch, rate, 60.0, 3);
        assert!(h[1] > h[2] && h[2] > h[3], "{h:?}");
        for (k, level) in h.iter().enumerate().skip(1) {
            assert!(*level > -120.0 && *level < -80.0, "H{k} {level}");
        }
    }
    // The two channels carry different hiss.
    assert_ne!(l, r);
}

/// The RMS level in dB of everything from 20 Hz to 20 kHz except the hum bins.
fn band_hiss_db(sig: &[f32], rate: u32) -> f32 {
    let n = sig.len();
    let fft = RealFftPlanner::<f32>::new().plan_fft_forward(n);
    let mut input = sig.to_vec();
    let mut out = fft.make_output_vec();
    fft.process(&mut input, &mut out).unwrap();
    let bin = |hz: f64| (hz * n as f64 / f64::from(rate)).round() as usize;
    let hum = [bin(60.0), bin(120.0), bin(180.0)];
    let power: f64 = (bin(20.0)..=bin(20_000.0))
        .filter(|k| !hum.contains(k))
        .map(|k| f64::from(out[k].norm_sqr()) * 2.0 / (n as f64 * n as f64))
        .sum();
    (10.0 * power.log10()) as f32
}

#[test]
fn the_hiss_is_minus_ninety_in_the_audio_band_at_every_rate() {
    for rate in [44_100, 48_000, 192_000, 384_000] {
        // Eight seconds: a whole number of 60 Hz cycles.
        let (l, r) = floor_run(7, rate, 100.0, 8 * rate as usize);
        for (name, ch) in [("left", &l), ("right", &r)] {
            let hiss = band_hiss_db(ch, rate);
            eprintln!("rate {rate} {name}: in-band hiss {hiss:.2} dBFS");
            assert!((hiss + 90.0).abs() <= 1.0, "rate {rate} {name}: {hiss}");
        }
    }
}

#[test]
fn the_hiss_has_a_one_over_f_part() {
    let rate = 48_000;
    let (l, _) = floor_run(3, rate, 100.0, 1 << 20);
    let fft = RealFftPlanner::<f32>::new().plan_fft_forward(l.len());
    let mut input = l.clone();
    let mut out = fft.make_output_vec();
    fft.process(&mut input, &mut out).unwrap();
    let band = |lo: f32, hi: f32| {
        let k = |f: f32| (f * l.len() as f32 / rate as f32) as usize;
        let (a, b) = (k(lo), k(hi));
        out[a..b]
            .iter()
            .map(|c| f64::from(c.norm_sqr()))
            .sum::<f64>()
            / (b - a) as f64
    };
    // Mean power per bin, avoiding the hum lines: 1/f noise is much stronger low than high.
    let low = band(2.0, 50.0);
    let high = band(10_000.0, 20_000.0);
    assert!(low > 4.0 * high, "low {low} high {high}");
}

#[test]
fn the_noise_floor_at_zero_adds_exactly_nothing() {
    let mut fl = Floor::new(9, 48_000);
    let (mut l, mut r) = (0.25f32, -0.5f32);
    for _ in 0..1000 {
        fl.add(0.0, &mut l, &mut r);
    }
    assert_eq!((l, r), (0.25, -0.5));
    let mut z = (0.0f32, 0.0f32);
    fl.add(0.0, &mut z.0, &mut z.1);
    assert_eq!(z, (0.0, 0.0));
}

#[test]
fn a_noise_floor_at_zero_leaves_the_generator_untouched() {
    // Calling at 0 percent in between must not change what the next 100 percent calls produce.
    let a = floor_run(5, 48_000, 100.0, 4000).0;
    let mut fl = Floor::new(5, 48_000);
    let mut out = vec![0.0f32; 4000];
    for o in &mut out {
        let (mut dl, mut dr) = (0.0, 0.0);
        fl.add(0.0, &mut dl, &mut dr);
        fl.add(100.0, o, &mut dr);
    }
    assert_eq!(a, out);
}

#[test]
fn the_noise_is_deterministic_from_its_seed() {
    let (a, _) = floor_run(11, 48_000, 100.0, 5000);
    let (b, _) = floor_run(11, 48_000, 100.0, 5000);
    let (c, _) = floor_run(12, 48_000, 100.0, 5000);
    assert_eq!(a, b);
    assert_ne!(a, c);
}

#[test]
fn the_noise_scales_with_the_amount() {
    let rms =
        |s: &[f32]| (s.iter().map(|v| f64::from(*v).powi(2)).sum::<f64>() / s.len() as f64).sqrt();
    let full = rms(&floor_run(1, 48_000, 100.0, 96_000).0);
    let half = rms(&floor_run(1, 48_000, 50.0, 96_000).0);
    assert!((full / half - 2.0).abs() < 0.05, "{full} {half}");
}

#[test]
fn bad_amounts_never_give_a_non_finite_output() {
    let mut fl = Floor::new(2, 48_000);
    for pct in [f32::NAN, f32::INFINITY, -50.0, 1e9] {
        for _ in 0..100 {
            let (mut l, mut r) = (0.0f32, 0.0f32);
            fl.add(pct, &mut l, &mut r);
            assert!(l.is_finite() && r.is_finite() && l.abs() < 1e-3 && r.abs() < 1e-3);
        }
    }
}

/// The response a front draws is the filter's own: 0 dB at 1 kHz, the bloom at the resonance
/// (the capped figure for a load that would pass the cap), and flat well away from the resonance.
#[test]
fn the_response_a_front_draws_matches_the_bloom() {
    for (rating, res, peak, zout) in [
        (300.0, 70.0, 1.5, 30.0),
        (300.0, 70.0, 3.0, 120.0),
        (32.0, 100.0, 3.0, 120.0),
        (32.0, 70.0, 1.0, 8.0),
    ] {
        let l = load(rating, res, peak);
        assert!(response_db(zout, &l, 1000.0).abs() < 1e-9);
        let at = response_db(zout, &l, f64::from(res));
        let want = f64::from(bloom_db(zout, &l));
        assert!(
            (at - want).abs() < 1e-4,
            "{l:?} zout {zout}: {at} vs {want}"
        );
        assert!(
            response_db(zout, &l, 10_000.0).abs() < 0.2,
            "{l:?}: flat at 10 kHz"
        );
    }
}
