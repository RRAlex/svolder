// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

#![allow(clippy::field_reassign_with_default, clippy::needless_range_loop)]

//! The voicings' calibration rows, the level match and the load's effect, measured through the
//! real stage at its sample rates. The rows are dBc: a harmonic's level against the fundamental,
//! measured at the reference, a 997 Hz sine at -12 dBFS (the amps' own figures are relative to the
//! tone). Other levels are dBFS of a sine's peak.

mod common;

use common::*;
use svolder_tube::params::{Load, Params, Voicing};
use svolder_tube::presets::{self, Preset};

const ALL: [Voicing; 4] = [
    Voicing::Otl,
    Voicing::Hybrid,
    Voicing::Set,
    Voicing::PushPull,
];

fn rates() -> &'static [u32] {
    if cfg!(debug_assertions) {
        &[48_000, 192_000]
    } else {
        &[44_100, 48_000, 96_000, 192_000, 384_000]
    }
}

/// DC and harmonics 1 to 10 of one channel's tail in dBc: element `h` is harmonic `h` against the
/// fundamental (element 1 reads 0, element 0 is DC against the fundamental).
fn spectrum(rate: u32, ch: &[f32]) -> Vec<f32> {
    let h = harmonics(ch, rate, 997.0, 10);
    let f = h[1];
    h.iter().map(|d| d - f).collect()
}

/// The total level of H2 to H10 in dBc.
fn thd_db(h: &[f32]) -> f32 {
    let power: f32 = h[2..].iter().map(|d| 10f32.powf(d / 10.0)).sum();
    10.0 * power.log10()
}

fn window(rate: u32) -> usize {
    coherent_len(rate, 997.0, rate as usize / 2)
}

#[test]
fn every_voicing_and_tube_meets_its_design_row_at_amount_zero() {
    for &rate in rates() {
        let n = window(rate);
        for v in ALL {
            for tube in 0..3u8 {
                let t = tone(
                    rate,
                    &params(v, tube, 0.0),
                    997.0,
                    -12.0,
                    rate as usize / 4,
                    n,
                );
                for (name, ch) in [("L", &t.l), ("R", &t.r)] {
                    let h = spectrum(rate, ch);
                    let (h2, h3) = (h[2], h[3]);
                    println!(
                        "CAL {rate} {v:?} t{tube} {name}: H2 {h2:.1} H3 {h3:.1} dBc, THD {:.1}",
                        thd_db(&h)
                    );
                    let at =
                        format!("{v:?} tube {tube} {name} at {rate}: H2 {h2:.1} H3 {h3:.1} dBc");
                    match v {
                        Voicing::Otl => {
                            let row = if tube == 2 { -40.0 } else { -56.0 };
                            assert!((h2 - row).abs() <= 2.0, "OTL H2 off its row: {at}");
                            if tube < 2 {
                                // An OTL's output pair is push-pull, so half the mirror
                                // is in its curve: the third harmonic sits on its own row.
                                assert!((h3 + 82.0).abs() <= 2.0, "OTL H3 off -82 dBc: {at}");
                            }
                        }
                        Voicing::Hybrid => {
                            assert!((h2 + 90.0).abs() <= 2.0, "Hybrid H2 off -90 dBc: {at}");
                            assert!(thd_db(&h) < -88.0, "Hybrid THD over -88 dBc: {at}");
                            assert!(h2 > h3 + 10.0, "Hybrid is not H2-led: {at}");
                        }
                        Voicing::Set => {
                            assert!(
                                (-45.0..=-35.0).contains(&h2),
                                "SET H2 outside -45..-35 dBc: {at}"
                            );
                            assert!(h2 > h3 + 8.0, "SET is not H2-dominant: {at}");
                        }
                        Voicing::PushPull => {
                            assert!(h3 > h2 + 20.0, "push-pull H2 within 20 dB of H3: {at}");
                            assert!(h3 > -70.0, "push-pull has no third harmonic: {at}");
                        }
                    }
                }
            }
        }
    }
}

/// The output's RMS against the input's, in dB, both channels together, after the stage settled.
fn level_error(rate: u32, p: &Params) -> f32 {
    let n = window(rate);
    let t = tone(rate, p, 997.0, -12.0, rate as usize / 2, n);
    stereo_rms_db(&t.l, &t.r) - rms_db(&t.x)
}

fn load_presets() -> [Load; 3] {
    [
        presets::load_preset(Preset::Load300Dynamic).unwrap(),
        presets::load_preset(Preset::Load32Dynamic).unwrap(),
        presets::load_preset(Preset::LoadPlanar).unwrap(),
    ]
}

#[test]
fn on_and_off_play_at_the_same_level_for_every_voicing_tube_amount_and_load() {
    let mut worst = (0.0f32, String::new());
    let amounts: &[f32] = if cfg!(debug_assertions) {
        &[0.0, 30.0]
    } else {
        &[-20.0, 0.0, 30.0]
    };
    for v in ALL {
        for tube in 0..3u8 {
            for &amount in amounts {
                for (i, load) in load_presets().into_iter().enumerate() {
                    let mut p = params(v, tube, amount);
                    p.load = load;
                    let e = level_error(48_000, &p);
                    if e.abs() > worst.0.abs() {
                        worst = (e, format!("{v:?} tube {tube} amount {amount} load {i}"));
                    }
                    assert!(
                        e.abs() <= 0.1,
                        "{v:?} tube {tube} amount {amount} load {i}: {e:+.3} dB"
                    );
                }
            }
        }
    }
    println!("LEVEL worst error {:+.3} dB at {}", worst.0, worst.1);
}

#[test]
fn the_level_match_holds_at_every_rate() {
    for &rate in rates() {
        for v in ALL {
            for amount in [0.0, 30.0] {
                let e = level_error(rate, &params(v, 0, amount));
                println!("LEVEL {rate} {v:?} {amount:+}: {e:+.3} dB");
                assert!(
                    e.abs() <= 0.1,
                    "{v:?} amount {amount} at {rate}: {e:+.3} dB"
                );
            }
        }
    }
}

#[test]
fn the_level_match_holds_with_warmth_and_the_whole_load_range_of_the_ports() {
    for warmth in [0.0, 50.0, 100.0] {
        for (rating, zout) in [(16.0, 120.0), (600.0, 30.0), (32.0, 0.5)] {
            let mut p = params(Voicing::Set, 0, 10.0);
            p.knobs.warmth = warmth;
            p.knobs.zout = zout;
            p.load.rating_ohm = rating;
            let e = level_error(48_000, &p);
            assert!(
                e.abs() <= 0.1,
                "warmth {warmth} {rating} ohm zout {zout}: {e:+.3} dB"
            );
        }
    }
}

#[test]
fn the_load_drives_an_otl_harder_and_hardly_moves_a_hybrid() {
    let rate = 48_000;
    let n = window(rate);
    let h2_at = |v: Voicing, rating: f32| {
        let mut p = params(v, 0, 0.0);
        p.load.rating_ohm = rating;
        p.imperfections.mismatch = 0.0;
        let t = tone(rate, &p, 997.0, -12.0, rate as usize / 2, n);
        let level = stereo_rms_db(&t.l, &t.r) - rms_db(&t.x);
        (spectrum(rate, &t.l)[2], level)
    };
    let (otl_300, l300) = h2_at(Voicing::Otl, 300.0);
    let (otl_32, l32) = h2_at(Voicing::Otl, 32.0);
    println!("LOAD OTL H2 {otl_300:.1} at 300 ohm, {otl_32:.1} at 32 ohm");
    assert!(
        otl_32 >= otl_300 + 3.0,
        "OTL H2 {otl_300:.1} at 300 ohm, {otl_32:.1} at 32 ohm"
    );
    assert!(
        l300.abs() <= 0.1 && l32.abs() <= 0.1,
        "level {l300:+.3} / {l32:+.3}"
    );
    let (hy_300, _) = h2_at(Voicing::Hybrid, 300.0);
    let (hy_32, _) = h2_at(Voicing::Hybrid, 32.0);
    println!("LOAD Hybrid H2 {hy_300:.1} at 300 ohm, {hy_32:.1} at 32 ohm");
    assert!(
        (hy_32 - hy_300).abs() < 0.5,
        "Hybrid H2 {hy_300:.1} / {hy_32:.1}"
    );
}

#[test]
fn the_even_knob_is_centred_on_each_choices_own_balance() {
    // Even 0 to 100 moves the second harmonic against the third on every choice of the voicings
    // that have both, and 50 is the calibrated row.
    let rate = 48_000;
    let n = window(rate);
    for (v, tube) in [
        (Voicing::Otl, 0u8),
        (Voicing::Otl, 1),
        (Voicing::Set, 0),
        (Voicing::Set, 1),
    ] {
        let balance = |even: f32| {
            let mut p = params(v, tube, 0.0);
            p.knobs.even = even;
            p.imperfections.mismatch = 0.0;
            let t = tone(rate, &p, 997.0, -12.0, rate as usize / 2, n);
            let h = spectrum(rate, &t.l);
            (h[2], h[3])
        };
        let (lo2, lo3) = balance(0.0);
        let (mid2, mid3) = balance(50.0);
        let (hi2, hi3) = balance(100.0);
        println!(
            "EVEN {v:?} t{tube}: 0 {:.1} 50 {:.1} 100 {:.1} dB of H2 over H3",
            lo2 - lo3,
            mid2 - mid3,
            hi2 - hi3
        );
        assert!(
            lo2 - lo3 < mid2 - mid3 && mid2 - mid3 < hi2 - hi3,
            "{v:?} t{tube} even does not rise"
        );
    }
}

#[test]
fn the_resonance_bloom_never_passes_the_cap_over_the_whole_port_range() {
    use svolder_tube::load::{BLOOM_MAX_DB, LoadFilter, bloom_db};
    use svolder_tube::params::Load;
    let mut worst = f32::MIN;
    for rating in [4.0f32, 8.0, 16.0, 32.0, 100.0, 300.0, 1000.0] {
        for zout in [0.1f32, 8.0, 30.0, 120.0, 200.0] {
            for peak in [1.0f32, 1.5, 2.0, 3.0] {
                for res in [20.0f32, 70.0, 200.0] {
                    let load = Load {
                        rating_ohm: rating,
                        res_hz: res,
                        peak,
                    };
                    let b = bloom_db(zout, &load);
                    worst = worst.max(b);
                    assert!(
                        b <= BLOOM_MAX_DB + 0.01,
                        "{rating} ohm {zout} {peak}x {res} Hz: {b} dB"
                    );
                    // The filter itself lifts the resonance by that much.
                    let mut f = LoadFilter::new(192_000);
                    f.set(zout, &load);
                    let mut level = |hz: f32| {
                        let x = sine(192_000, hz, 0.0, 192_000);
                        let y: Vec<f32> = x.iter().map(|s| f.process(*s)).collect();
                        y[96_000..].iter().fold(0.0f32, |m, s| m.max(s.abs()))
                    };
                    let g = 20.0 * (level(res) / level(1000.0)).log10();
                    assert!(
                        g <= BLOOM_MAX_DB + 0.3,
                        "filter {g} dB for {rating} {zout} {peak} {res}"
                    );
                }
            }
        }
    }
    println!("BLOOM worst {worst:.2} dB (cap {BLOOM_MAX_DB})");
}

/// Hybrid's second and third harmonic together, in dBc, at `amount` (no noise floor).
fn hybrid_h23_dbc(amount: f32) -> f32 {
    let rate = 48_000;
    let mut p = params(Voicing::Hybrid, 0, amount);
    p.imperfections.noise = 0.0;
    let n = window(rate);
    let t = tone(rate, &p, 997.0, -12.0, rate as usize / 2, n);
    let h = spectrum(rate, &t.l);
    10.0 * (10f32.powf(h[2] / 10.0) + 10f32.powf(h[3] / 10.0)).log10()
}

#[test]
fn the_hybrids_colour_rises_with_the_amount() {
    let amounts = [-20.0f32, -10.0, 0.0, 10.0, 20.0, 30.0];
    let levels: Vec<f32> = amounts.iter().map(|a| hybrid_h23_dbc(*a)).collect();
    println!("HYBRID H2+H3 dBc at -20/-10/0/+10/+20/+30: {levels:.1?}");
    for w in levels.windows(2) {
        assert!(w[1] > w[0] + 1.0, "Hybrid colour does not rise: {levels:?}");
    }
    // Clearly audible at the top: over -45 dBc (0.6 %), against -90 at Amount 0.
    assert!(
        levels[5] > -45.0,
        "Hybrid at +30 is still clean: {levels:?}"
    );
    assert!(levels[2] < -88.0, "Hybrid at Amount 0: {levels:?}");
}

#[test]
fn the_hybrid_at_plus_30_has_no_brickwall() {
    // The output peak keeps rising as the input goes from -12 to 0 dBFS: the curve ends in a
    // smooth limit, not a corner.
    let rate = 48_000;
    let mut p = params(Voicing::Hybrid, 0, 30.0);
    p.imperfections.noise = 0.0;
    let n = window(rate);
    let peaks: Vec<f32> = [-12.0f32, -9.0, -6.0, -3.0, 0.0]
        .iter()
        .map(|lv| {
            let t = tone(rate, &p, 997.0, *lv, rate as usize / 2, n);
            20.0 * t.l.iter().fold(0.0f32, |m, s| m.max(s.abs())).log10()
        })
        .collect();
    println!("HYBRID +30 peak at -12/-9/-6/-3/0 dBFS in: {peaks:.2?}");
    for w in peaks.windows(2) {
        assert!(w[1] > w[0] + 0.3, "the output peak stalls: {peaks:?}");
    }
    assert!(peaks[4] > peaks[0] + 3.0, "{peaks:?}");
}

#[test]
fn the_set_transformers_colour_follows_the_recording_and_not_the_offset() {
    // The same recording level reaches the transformer whatever the offset: -3 dBFS at offset 0
    // and -23 dBFS at +20 are one recording. The transformer's knee sits near -14 dBFS, so a
    // transformer that saw the chain's level at +20 would stay clean. The tube is held nearly
    // linear (Amount -20) so that the third harmonic is the transformer's.
    let rate = 48_000;
    let hz = 50.0;
    let n = coherent_len(rate, hz, rate as usize / 2);
    let h3 = |offset: f32| {
        let mut p = params(Voicing::Set, 0, -20.0);
        p.knobs.warmth = 100.0;
        p.imperfections.noise = 0.0;
        p.imperfections.mismatch = 0.0;
        p.offset_db = offset;
        let t = tone(rate, &p, hz, -3.0 - offset, rate as usize, n);
        let h = harmonics(&t.l, rate, hz, 4);
        h[3] - h[1]
    };
    let (a, b) = (h3(0.0), h3(20.0));
    println!("SET transformer H3 {a:.1} dBc at offset 0, {b:.1} at +20");
    assert!(
        a > -50.0,
        "the transformer is not working at this level: {a}"
    );
    assert!((a - b).abs() < 1.0, "H3 {a} at offset 0, {b} at +20");
}

#[test]
fn otl_tube_1_at_the_lowest_even_plays_at_the_matched_level() {
    // The 6922 pair at `even` 0, its corner of the range, reaches its row (every corner does, in
    // dBc) and plays at the matched level.
    let rate = 48_000;
    let mut p = params(Voicing::Otl, 1, 0.0);
    p.knobs.even = 0.0;
    p.imperfections.noise = 0.0;
    let n = window(rate);
    let t = tone(rate, &p, 997.0, -12.0, rate as usize / 2, n);
    let level = stereo_rms_db(&t.l, &t.r) - rms_db(&t.x);
    let h = spectrum(rate, &t.l);
    println!(
        "FALLBACK level {level:+.3} dB, H2 {:.1} H3 {:.1} dBc",
        h[2], h[3]
    );
    assert!(level.abs() <= 0.1, "level {level}");
    assert!(h[2] > -150.0 && h[3] > -150.0, "it does not play: {h:?}");
}

#[test]
fn on_and_off_agree_across_the_bass_at_the_lowest_amount() {
    // At Amount -20 the stage is nearly linear: its level against the bypass (as at 997 Hz, where
    // the level is matched), on a flat load, must not dip or step in the bass (the DC blocker
    // passes the curve's odd part untouched).
    let rate = 48_000;
    let mut worst = (0.0f32, String::new());
    for v in ALL {
        let mut p = params(v, 0, -20.0);
        p.imperfections.noise = 0.0;
        p.load.rating_ohm = 300.0;
        p.load.peak = 1.0;
        p.knobs.zout = 1.0;
        let level = |hz: f32| {
            let n = coherent_len(rate, hz, rate as usize);
            let t = tone(rate, &p, hz, -12.0, 2 * rate as usize, n);
            stereo_rms_db(&t.l, &t.r) - rms_db(&t.x)
        };
        // The level match is made at 997 Hz: the bass is read against it.
        let matched = level(997.0);
        for hz in [10.0f32, 20.0, 30.0, 50.0, 100.0, 200.0, 300.0] {
            let err = level(hz) - matched;
            println!("BASS {v:?} {hz} Hz: on against off {err:+.3} dB (997 Hz {matched:+.3})");
            if err.abs() > worst.0.abs() {
                worst = (err, format!("{v:?} {hz} Hz"));
            }
        }
    }
    assert!(worst.0.abs() <= 0.02, "{:+.3} dB at {}", worst.0, worst.1);
}
