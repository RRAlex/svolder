// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The port table, the settings' mapping to ports, the load's bloom and the stub stage.

mod common;

use std::mem::MaybeUninit;

use svolder_tube::load::bloom_db;
use svolder_tube::params::{Load, Params, Voicing};
use svolder_tube::ports::{self, CONTROL_INS, PORTS, PortKind};
use svolder_tube::presets::{self, Preset};
use svolder_tube::stage::Stage;

#[test]
fn the_table_has_28_ports_with_unique_names() {
    assert_eq!(PORTS.len(), 28);
    for (i, p) in PORTS.iter().enumerate() {
        for q in &PORTS[i + 1..] {
            assert_ne!(p.name, q.name);
        }
    }
}

#[test]
fn each_index_const_points_at_its_name() {
    let named = [
        (ports::IN_L, "in_l"),
        (ports::IN_R, "in_r"),
        (ports::OUT_L, "out_l"),
        (ports::OUT_R, "out_r"),
        (ports::ON, "on"),
        (ports::VOICING, "voicing"),
        (ports::TUBE, "tube"),
        (ports::NUMBER, "number"),
        (ports::AMOUNT, "amount"),
        (ports::EVEN, "even"),
        (ports::WARMTH, "warmth"),
        (ports::SAG, "sag"),
        (ports::ZOUT, "zout"),
        (ports::ZLOAD, "zload"),
        (ports::RES_HZ, "res_hz"),
        (ports::PEAK, "peak"),
        (ports::GRID, "grid"),
        (ports::HEAT, "heat"),
        (ports::MISMATCH, "mismatch"),
        (ports::DRIFT, "drift"),
        (ports::NOISE, "noise"),
        (ports::OFFSET, "offset"),
        (ports::T_SAG_ATT, "t_sag_att"),
        (ports::T_SAG_REL, "t_sag_rel"),
        (ports::T_GRID, "t_grid"),
        (ports::T_HEAT, "t_heat"),
        (ports::T_BIAS, "t_bias"),
        (ports::LATENCY, "latency"),
    ];
    assert_eq!(named.len(), PORTS.len());
    for (i, (idx, name)) in named.iter().enumerate() {
        assert_eq!(*idx, i);
        assert_eq!(PORTS[*idx].name, *name);
    }
}

#[test]
fn kinds_and_control_count_match_the_layout() {
    assert_eq!(CONTROL_INS, 23);
    assert_eq!(PORTS[0].kind, PortKind::AudioIn);
    assert_eq!(PORTS[1].kind, PortKind::AudioIn);
    assert_eq!(PORTS[2].kind, PortKind::AudioOut);
    assert_eq!(PORTS[3].kind, PortKind::AudioOut);
    for p in &PORTS[ports::ON..=ports::T_BIAS] {
        assert_eq!(p.kind, PortKind::ControlIn, "{}", p.name);
    }
    assert_eq!(ports::T_BIAS - ports::ON + 1, CONTROL_INS);
    assert_eq!(PORTS[ports::LATENCY].kind, PortKind::ControlOut);
    assert!(PORTS[ports::ON].toggled);
    assert_eq!(PORTS.iter().filter(|p| p.toggled).count(), 1);
    // LADSPA allows TOGGLED with no other hint, so `on` is not integer.
    let integers: Vec<&str> = PORTS.iter().filter(|p| p.integer).map(|p| p.name).collect();
    assert_eq!(integers, ["voicing", "tube", "number"]);
}

#[test]
fn a_toggled_port_reads_on_above_zero() {
    for (given, on) in [
        (0.3, true),
        (1.0, true),
        (5.0, true),
        (0.0, false),
        (-2.0, false),
    ] {
        let mut v = defaults();
        v[0] = given;
        assert_eq!(Params::from_ports(&v).on, on, "on given {given}");
        assert_eq!(
            Params::from_ports(&v).to_ports()[0],
            if on { 1.0 } else { 0.0 }
        );
    }
    let mut v = defaults();
    v[0] = f32::NAN;
    assert!(!Params::from_ports(&v).on);
}

#[test]
fn ranges_and_defaults_are_the_layout() {
    let want: [(&str, f32, f32, f32); CONTROL_INS] = [
        ("on", 0.0, 1.0, 0.0),
        ("voicing", 0.0, 3.0, 0.0),
        ("tube", 0.0, 2.0, 0.0),
        ("number", 0.0, 65535.0, 1.0),
        ("amount", -20.0, 30.0, 0.0),
        ("even", 0.0, 100.0, 50.0),
        ("warmth", 0.0, 100.0, 0.0),
        ("sag", 0.0, 100.0, 20.0),
        ("zout", 0.1, 200.0, 30.0),
        ("zload", 4.0, 1000.0, 300.0),
        ("res_hz", 20.0, 200.0, 70.0),
        ("peak", 1.0, 3.0, 1.5),
        ("grid", 0.0, 100.0, 100.0),
        ("heat", 0.0, 100.0, 100.0),
        ("mismatch", 0.0, 100.0, 100.0),
        ("drift", 0.0, 100.0, 100.0),
        ("noise", 0.0, 100.0, 0.0),
        ("offset", -60.0, 40.0, 0.0),
        ("t_sag_att", 0.0, 1000.0, 0.0),
        ("t_sag_rel", 0.0, 10000.0, 0.0),
        ("t_grid", 0.0, 10000.0, 0.0),
        ("t_heat", 0.0, 600.0, 0.0),
        ("t_bias", -1.0, 1.0, 0.0),
    ];
    for (i, (name, min, max, default)) in want.iter().enumerate() {
        let p = ports::control(i);
        assert_eq!(p.name, *name);
        assert_eq!((p.min, p.max, p.default), (*min, *max, *default), "{name}");
        assert!(
            p.min <= p.default && p.default <= p.max,
            "{name} default outside its range"
        );
        assert!(p.min < p.max);
    }
}

fn defaults() -> [f32; CONTROL_INS] {
    std::array::from_fn(|i| ports::control(i).default)
}

#[test]
fn from_ports_makes_every_bad_value_usable() {
    for i in 0..CONTROL_INS {
        let spec = ports::control(i);
        for (bad, want) in [
            (f32::NAN, spec.default),
            (f32::INFINITY, spec.default),
            (f32::NEG_INFINITY, spec.default),
            (spec.min - 1.0, spec.min),
            (spec.max + 1.0, spec.max),
        ] {
            let mut v = defaults();
            v[i] = bad;
            let back = Params::from_ports(&v).to_ports();
            assert_eq!(back[i], want, "port {} given {bad}", spec.name);
            for j in (0..CONTROL_INS).filter(|j| *j != i) {
                assert_eq!(
                    back[j],
                    defaults()[j],
                    "port {} moved by {}",
                    ports::control(j).name,
                    spec.name
                );
            }
        }
    }
}

#[test]
fn integer_ports_round() {
    let mut v = defaults();
    v[ports::VOICING - ports::ON] = 1.6;
    v[ports::NUMBER - ports::ON] = 41.4;
    let p = Params::from_ports(&v);
    assert_eq!(p.voicing, Voicing::Set);
    assert_eq!(p.knobs.number, 41);
    v[ports::TUBE - ports::ON] = 1.6;
    assert_eq!(Params::from_ports(&v).knobs.tube, 2);
}

fn one(port: usize, value: f32) -> Params {
    let mut v = defaults();
    v[port - ports::ON] = value;
    Params::from_ports(&v)
}

#[test]
fn zload_zero_is_the_lowest_rating() {
    assert_eq!(one(ports::ZLOAD, 0.0).load.rating_ohm, 4.0);
}

#[test]
fn res_hz_nan_is_the_default() {
    assert_eq!(one(ports::RES_HZ, f32::NAN).load.res_hz, 70.0);
}

#[test]
fn number_1e12_is_the_largest_number() {
    assert_eq!(one(ports::NUMBER, 1e12).knobs.number, 65535);
}

#[test]
fn voicing_7_is_push_pull_and_from_index_agrees() {
    assert_eq!(one(ports::VOICING, 7.0).voicing, Voicing::PushPull);
    assert_eq!(Voicing::from_index(7), Voicing::PushPull);
    assert_eq!(Voicing::from_index(u32::MAX), Voicing::PushPull);
    for i in 0..4 {
        assert_eq!(Voicing::from_index(i).index(), i);
    }
}

#[test]
fn to_ports_inverts_from_ports_for_in_range_values() {
    let mut v: [f32; CONTROL_INS] = std::array::from_fn(|i| {
        let s = ports::control(i);
        s.min + 0.37 * (s.max - s.min)
    });
    for (i, x) in v.iter_mut().enumerate() {
        let s = ports::control(i);
        if s.integer {
            *x = (s.min + 0.5 * (s.max - s.min)).floor();
        }
    }
    v[0] = 1.0;
    assert_eq!(Params::from_ports(&v).to_ports(), v);
    assert_eq!(Params::from_ports(&defaults()).to_ports(), defaults());
    assert_eq!(Params::default().to_ports(), defaults());
}

#[test]
fn each_control_port_reaches_its_own_field() {
    let spec = |name: &str| PORTS.iter().position(|p| p.name == name).unwrap() - ports::ON;
    let mut v = defaults();
    v[spec("on")] = 1.0;
    v[spec("voicing")] = 3.0;
    v[spec("tube")] = 2.0;
    v[spec("number")] = 777.0;
    v[spec("amount")] = 12.5;
    v[spec("even")] = 11.0;
    v[spec("warmth")] = 22.0;
    v[spec("sag")] = 33.0;
    v[spec("zout")] = 44.0;
    v[spec("zload")] = 55.0;
    v[spec("res_hz")] = 66.0;
    v[spec("peak")] = 2.5;
    v[spec("grid")] = 1.0;
    v[spec("heat")] = 2.0;
    v[spec("mismatch")] = 3.0;
    v[spec("drift")] = 4.0;
    v[spec("noise")] = 5.0;
    v[spec("offset")] = -7.0;
    v[spec("t_sag_att")] = 8.0;
    v[spec("t_sag_rel")] = 9.0;
    v[spec("t_grid")] = 10.0;
    v[spec("t_heat")] = 11.5;
    v[spec("t_bias")] = -0.5;
    let p = Params::from_ports(&v);
    assert!(p.on);
    assert_eq!(p.voicing, Voicing::PushPull);
    assert_eq!(p.knobs.tube, 2);
    assert_eq!(p.knobs.number, 777);
    assert_eq!(p.knobs.amount_db, 12.5);
    assert_eq!(
        (p.knobs.even, p.knobs.warmth, p.knobs.sag, p.knobs.zout),
        (11.0, 22.0, 33.0, 44.0)
    );
    assert_eq!(
        (p.load.rating_ohm, p.load.res_hz, p.load.peak),
        (55.0, 66.0, 2.5)
    );
    let i = p.imperfections;
    assert_eq!(
        (i.grid, i.heat, i.mismatch, i.drift, i.noise),
        (1.0, 2.0, 3.0, 4.0, 5.0)
    );
    assert_eq!(p.offset_db, -7.0);
    let t = p.knobs.tuning;
    assert_eq!(
        (
            t.sag_att_ms,
            t.sag_rel_ms,
            t.grid_ms,
            t.heat_s,
            t.bias_offset
        ),
        (8.0, 9.0, 10.0, 11.5, -0.5)
    );
}

#[test]
fn params_new_keeps_what_it_is_given() {
    let d = Params::default();
    let p = Params::new(
        true,
        Voicing::Hybrid,
        &d.knobs,
        &d.load,
        &d.imperfections,
        3.0,
    );
    assert!(p.on);
    assert_eq!(p.voicing, Voicing::Hybrid);
    assert_eq!(p.offset_db, 3.0);
}

#[test]
fn the_stage_refuses_rates_outside_its_range_and_off_is_the_input_late_by_the_latency() {
    let mut slot = MaybeUninit::<Stage>::uninit();
    assert!(!Stage::init(&mut slot, 0));
    assert!(!Stage::init(&mut slot, 384_001));
    assert!(Stage::init(&mut slot, 384_000));
    assert!(Stage::init(&mut slot, 48_000));
    let mut st = unsafe { slot.assume_init() };
    let lat = st.latency() as usize;
    assert_eq!(lat, svolder_tube::stage::latency_for(48_000) as usize);
    let src = common::sine(48_000, 1000.0, -12.0, 480);
    let (mut l, mut r) = (src.clone(), src.clone());
    st.process(&mut l, &mut r);
    assert!(l[..lat].iter().all(|x| *x == 0.0));
    assert_eq!(
        l[lat..].iter().map(|x| x.to_bits()).collect::<Vec<_>>(),
        src[..480 - lat]
            .iter()
            .map(|x| x.to_bits())
            .collect::<Vec<_>>()
    );
    assert_eq!(r, l);
}

fn load(rating: f32, peak: f32) -> Load {
    Load {
        rating_ohm: rating,
        res_hz: 70.0,
        peak,
    }
}

#[test]
fn bloom_is_zero_at_peak_one_and_at_a_tiny_source_impedance() {
    // Exactly the same impedance at the peak and at the rating: no bloom.
    assert!(bloom_db(120.0, &load(300.0, 1.0)).abs() < 1e-5);
    // zout 0.1 ohm: under 0.01 dB (it is about 0.001 dB).
    assert!(bloom_db(0.1, &load(300.0, 3.0)).abs() < 0.01);
}

#[test]
fn bloom_matches_the_formula() {
    // 300 ohm, peak 3x (900 ohm), 120 ohm source: 20 log10((900/1020)/(300/420)) = 1.8355 dB at the
    // resonance, less the skirt's lift at 1 kHz: 1.81 dB (tested as 1.81 +- 0.01).
    let b = bloom_db(120.0, &load(300.0, 3.0));
    assert!((b - 1.81).abs() < 0.01, "{b}");
    // A higher source impedance blooms more.
    assert!(bloom_db(300.0, &load(300.0, 3.0)) > b);
}

#[test]
fn presets_answer_by_kind() {
    assert!(presets::voicing_preset(Preset::ModernOtl).is_some());
    assert!(presets::voicing_preset(Preset::ClassicOtl).is_some());
    assert!(presets::voicing_preset(Preset::LoadPlanar).is_none());
    assert!(presets::load_preset(Preset::Load300Dynamic).is_some());
    assert!(presets::load_preset(Preset::Load32Dynamic).is_some());
    assert!(presets::load_preset(Preset::ModernOtl).is_none());
    assert_eq!(presets::stock(Voicing::Otl).zout, 30.0);
    assert_eq!(presets::stock(Voicing::Set).warmth, 40.0);
    assert_eq!(presets::RESERVE_DB, 4.5);
}
