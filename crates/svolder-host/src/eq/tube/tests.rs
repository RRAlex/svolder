// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The tube stage's settings: the state file's table, the repair of values a hand edited, the
//! ranges, the delivery of the plugin.

use super::*;
use crate::eq::live::{TubeGraph, tube_params};

#[allow(clippy::field_reassign_with_default)]
fn tuned() -> TubeSettings {
    let mut settings = TubeSettings::default();
    settings.voicing = Voicing::PushPull;
    settings.per_voicing[3].amount_db = 12.5;
    settings.per_voicing[3].number = 4242;
    settings.per_voicing[3].tuning.sag_att_ms = 33.3;
    settings.load.rating_ohm = 32.0;
    settings.imperfections.noise = 40.0;
    settings.drive_follows_volume = true;
    settings
}

fn table(settings: &TubeSettings) -> String {
    #[derive(Serialize)]
    struct File<'a> {
        tube: &'a TubeSettings,
    }
    toml::to_string_pretty(&File { tube: settings }).unwrap()
}

fn read(text: &str) -> TubeSettings {
    #[derive(Deserialize)]
    struct File {
        tube: TubeSettings,
    }
    toml::from_str::<File>(text).unwrap().tube
}

#[test]
fn settings_round_trip_through_the_state_file_with_their_numbers_as_written() {
    for settings in [TubeSettings::default(), tuned()] {
        let text = table(&settings);
        assert_eq!(read(&text), settings, "{text}");
    }
    let text = table(&tuned());
    assert!(text.contains("amount = 12.5"), "no f32 noise: {text}");
    assert!(text.contains("[tube.push_pull]"));
}

#[test]
fn the_file_keys_are_the_names_the_fronts_use() {
    let text = table(&tuned());
    for name in ["amount = 12.5", "t_sag_att = 33.3", "zload = 32.0"] {
        assert!(text.contains(name), "{name} in {text}");
    }
    for old in [
        "amount_db",
        "rating_ohm",
        "sag_att_ms",
        "sag_rel_ms",
        "grid_ms",
        "heat_s",
        "bias_offset",
    ] {
        assert!(!text.contains(old), "{old} in {text}");
    }
    // Every key the writer emits is one the table lists, and every knob a front names is a key.
    let parsed: toml::Value = text.parse::<toml::Table>().unwrap().remove("tube").unwrap();
    assert_eq!(unknown_keys(&parsed), Vec::<String>::new(), "{text}");
    let knobs = parsed
        .get("push_pull")
        .and_then(toml::Value::as_table)
        .unwrap();
    for key in KNOB_KEYS {
        assert!(knobs.contains_key(key), "{key} in {text}");
    }
    for name in [
        LOAD_KEYS.as_slice(),
        IMPERFECTION_KEYS.as_slice(),
        KNOB_KEYS.as_slice(),
    ]
    .concat()
    {
        assert!(tuned().value(name).is_some(), "{name} is not a port name");
    }
}

#[test]
fn a_key_under_an_old_name_is_not_used_and_is_listed() {
    let text = "[tube]\nvoicing = 2\n[tube.set]\namount_db = 9.0\namount = 3.0\n\
        [tube.load]\nrating_ohm = 8.0\n";
    let settings = read(text);
    let stock = TubeSettings::default();
    assert_eq!(settings.per_voicing[2].amount_db, 3.0, "the new name reads");
    assert_eq!(
        settings.load.rating_ohm, stock.load.rating_ohm,
        "the old one does not"
    );
    let value: toml::Value = text.parse::<toml::Table>().unwrap().remove("tube").unwrap();
    assert_eq!(unknown_keys(&value), ["load.rating_ohm", "set.amount_db"]);
    assert_eq!(unknown_keys(&toml::Value::Integer(3)), Vec::<String>::new());
}

#[test]
fn a_table_that_names_less_is_the_stock_for_the_rest() {
    let settings = read("[tube]\nvoicing = 2\n[tube.set]\namount = 3.0\n");
    let stock = TubeSettings::default();
    assert_eq!(settings.voicing, Voicing::Set);
    assert_eq!(settings.per_voicing[2].amount_db, 3.0);
    assert_eq!(settings.per_voicing[2].zout, stock.per_voicing[2].zout);
    assert_eq!(settings.per_voicing[0], stock.per_voicing[0]);
    assert_eq!(settings.load, stock.load);
    assert!(settings.problem().is_none());
}

#[test]
fn the_default_settings_are_usable_and_zout_is_held_to_each_voicings_range() {
    let stock = TubeSettings::default();
    assert_eq!(stock.problem(), None);
    for voicing in VOICINGS {
        let (low, high) = zout_range(voicing);
        let zout = stock.per_voicing[voicing.index() as usize].zout;
        assert!((low..=high).contains(&zout), "{voicing:?} {zout}");
    }
    assert_eq!(zout_range(Voicing::Otl), (25.0, 120.0));
    assert_eq!(zout_range(Voicing::Hybrid), (0.1, 1.0));
    assert_eq!(zout_range(Voicing::Set), (16.0, 38.0));
    assert_eq!(zout_range(Voicing::PushPull), (2.0, 16.0));
}

#[test]
fn values_a_hand_edit_can_make_are_repaired_per_voicing_with_a_warning() {
    let text = "[tube]\nvoicing = 7\n\
        [tube.otl]\ntube = 9\n\
        [tube.hybrid]\nzout = 30.0\n\
        [tube.set]\nnumber = -1\n\
        [tube.push_pull]\namount = nan\n\
        [tube.load]\nres_hz = 1.0e12\n\
        [tube.imperfections]\nnoise = -5.0\n";
    let read = read(text);
    assert_eq!(
        read.voicing,
        Voicing::Otl,
        "a voicing that is not 0 to 3 is stock"
    );
    let (repaired, warnings) = read.repaired();
    let stock = TubeSettings::default();
    assert_eq!(
        repaired.per_voicing, stock.per_voicing,
        "every voicing: stock"
    );
    assert_eq!(repaired.load, stock.load);
    assert_eq!(repaired.imperfections, stock.imperfections);
    assert_eq!(warnings.len(), 7, "{warnings:?}");
    for word in [
        "voicing",
        "otl",
        "hybrid",
        "set",
        "push_pull",
        "load",
        "imperfections",
    ] {
        assert!(
            warnings.iter().any(|w| w.contains(word)),
            "{word}: {warnings:?}"
        );
    }
    assert!(repaired.problem().is_none(), "nothing unusable is left");
    // Good values are not touched.
    let (same, none) = tuned().repaired();
    assert_eq!(same, tuned());
    assert!(none.is_empty());
}

/// The settings a hand-edited `[tube]` table reads as, with the warnings of the repair: the
/// table is never unreadable.
fn read_and_repair(table: &str) -> (TubeSettings, Vec<String>) {
    read(&format!("[tube]\n{table}")).repaired()
}

#[test]
fn a_whole_number_may_be_written_as_a_float_and_a_float_as_an_integer() {
    let (settings, warnings) =
        read_and_repair("voicing = 1.0\n[tube.hybrid]\ntube = 1.0\nnumber = 7.0\namount = 3\n");
    assert!(warnings.is_empty(), "{warnings:?}");
    assert_eq!(settings.voicing, Voicing::Hybrid);
    let knobs = &settings.per_voicing[1];
    assert_eq!((knobs.tube, knobs.number, knobs.amount_db), (1, 7, 3.0));
}

#[test]
fn values_of_the_wrong_kind_or_range_never_make_the_file_unreadable() {
    let stock = TubeSettings::default();
    // number = 1e12 (a float no integer holds).
    let (s, w) = read_and_repair("[tube.otl]\nnumber = 1e12\n");
    assert_eq!(s.per_voicing[0], stock.per_voicing[0]);
    assert!(w.len() == 1 && w[0].contains("otl"), "{w:?}");
    // a word where a number goes
    let (s, w) = read_and_repair("[tube.set]\namount = \"loud\"\n");
    assert_eq!(s.per_voicing[2], stock.per_voicing[2]);
    assert!(w.len() == 1 && w[0].contains("set"), "{w:?}");
    // a fraction where a whole number goes, and a voicing that is none
    let (s, w) = read_and_repair("voicing = 1.5\n[tube.hybrid]\ntube = 1.5\n");
    assert_eq!(s.voicing, stock.voicing);
    assert_eq!(s.per_voicing[1], stock.per_voicing[1]);
    assert_eq!(w.len(), 2, "{w:?}");
    for bad in [
        "voicing = -1",
        "voicing = 7",
        "voicing = \"otl\"",
        "voicing = [1]",
    ] {
        let (s, w) = read_and_repair(bad);
        assert_eq!(s.voicing, stock.voicing, "{bad}");
        assert_eq!(w.len(), 1, "{bad}: {w:?}");
        assert!(w[0].contains("voicing"), "{w:?}");
    }
    // a switch that is not one is the stock one
    let (s, w) = read_and_repair("drive_follows_volume = \"yes\"\n");
    assert!(!s.drive_follows_volume && w.is_empty());
    // a table of the wrong kind inside a value
    let (s, w) = read_and_repair("[tube.load]\nzload = { a = 1 }\n");
    assert_eq!(s.load, stock.load);
    assert!(w.len() == 1 && w[0].contains("load"), "{w:?}");
}

#[test]
fn a_hand_edited_tube_table_leaves_the_rest_of_the_state_file_readable() {
    let text = "on = true\nname = \"x\"\ntarget = \"t\"\nroute = \"smart\"\nmanager = \"child\"\npreamp_db = 0.0\n\
        [tube]\nvoicing = 1.0\n[tube.otl]\nnumber = 1e12\ntube = 1.0\n[tube.hybrid]\namount = \"loud\"\n";
    let state: crate::eq::HostEqState = toml::from_str(text).expect("the file reads");
    assert!(state.on, "the rest of the file is kept");
    let tube = state.tube.expect("the table is there");
    let (settings, warnings) = tube.repaired();
    assert_eq!(settings.voicing, Voicing::Hybrid);
    assert_eq!(warnings.len(), 2, "{warnings:?}");
}

#[test]
fn problems_name_the_value_and_its_range() {
    let mut s = TubeSettings::default();
    s.load.rating_ohm = 0.0;
    assert_eq!(s.problem().unwrap(), "zload 0 is not in 4 to 1000");
    let mut s = TubeSettings::default();
    s.per_voicing[1].zout = 5.0;
    assert_eq!(s.problem().unwrap(), "hybrid: zout 5 is not in 0.1 to 1");
    let mut s = TubeSettings::default();
    s.per_voicing[0].number = 1_000_000;
    assert!(s.problem().unwrap().contains("number"));
}

#[test]
fn the_ports_are_the_plugins_own_and_the_lines_carry_only_what_moved() {
    let settings = tuned();
    let on = settings.ports(true);
    let off = settings.ports(false);
    assert_eq!(on[0], 1.0);
    assert_eq!(off[0], 0.0);
    assert_eq!(on[1..], off[1..]);
    assert_eq!(on[1], 3.0, "the voicing is the second control port");
    assert_eq!(tube_params(&on, None).len(), 23);
    let diff = tube_params(&on, Some(&off));
    assert_eq!(diff, vec![("tube:on".to_string(), 1.0)]);
    assert!(tube_params(&on, Some(&on)).is_empty());
    let names: Vec<String> = tube_params(&on, None).into_iter().map(|(n, _)| n).collect();
    assert_eq!(names[0], "tube:on");
    assert_eq!(names[22], "tube:t_bias");
}

#[test]
fn the_node_names_only_a_path_the_config_can_hold() {
    let controls = TubeSettings::default().ports(true);
    assert!(
        TubeGraph::new(
            Path::new("/state/svolder/plugins/svolder-tube-a.so"),
            &controls
        )
        .is_ok()
    );
    for bad in ["relative.so", "/a\"b.so", "/a\\b.so", "/a\nb.so"] {
        assert!(
            TubeGraph::new(Path::new(bad), &controls).is_err(),
            "{bad:?}"
        );
    }
}

#[test]
fn a_plugin_is_written_under_its_hash_and_a_file_that_is_there_is_left() {
    let dir = std::env::temp_dir().join(format!("svhe-tube-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let path = deliver(&dir, None).unwrap();
    assert_eq!(
        path,
        dir.join(format!("svolder-tube-{}.so", svolder_tube_so::PLUGIN_HASH))
    );
    assert_eq!(std::fs::read(&path).unwrap(), svolder_tube_so::PLUGIN);
    let before = std::fs::metadata(&path).unwrap().modified().unwrap();
    assert_eq!(deliver(&dir, None).unwrap(), path);
    assert_eq!(
        std::fs::metadata(&path).unwrap().modified().unwrap(),
        before
    );

    // A file named in its place has its own hash.
    let other = dir.join("other.bin");
    std::fs::write(&other, b"bytes").unwrap();
    let named = deliver(&dir, Some(&other)).unwrap();
    assert_ne!(named, path);
    assert_eq!(std::fs::read(&named).unwrap(), b"bytes");
    assert!(deliver(&dir, Some(&dir.join("missing"))).is_err());
    sweep(&dir, Some(&named));
    assert!(!path.exists() && named.exists() && other.exists());
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn the_latency_is_the_stages_at_the_graph_rate() {
    use svolder_tube::stage::latency_for;
    // The figures the plugin reports: 117 samples at 44.1 kHz and 71 at 48 kHz.
    assert_eq!(latency_for(44_100), 117);
    assert_eq!(latency_for(48_000), 71);
    assert_eq!(latency_for(768_000), 0, "a rate the stage does not run at");
    assert_eq!(latency_for(0), 0);
}

#[test]
fn the_state_with_a_tube_table_round_trips_and_one_from_before_loads_without() {
    let dir = std::env::temp_dir().join(format!("svhe-tubestate-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("host-eq.toml");
    let mut state = crate::eq::HostEqState::load(&path).unwrap_or(None).unwrap_or_else(|| {
        toml::from_str(
            "on = true\nname = \"x\"\ntarget = \"t\"\nroute = \"smart\"\nmanager = \"child\"\npreamp_db = 0.0\n",
        )
        .unwrap()
    });
    assert_eq!(state.tube, None, "a state from before loads with none");
    let text = toml::to_string_pretty(&state).unwrap();
    assert!(!text.contains("tube"), "and saves without its keys: {text}");
    state.tube = Some(tuned());
    state.tube_on = true;
    state.tube_loaded = true;
    state.save(&path).unwrap();
    let back = crate::eq::HostEqState::load(&path).unwrap().unwrap();
    assert_eq!(back, state);
    let text = std::fs::read_to_string(&path).unwrap();
    assert!(text.contains("tube_on = true") && text.contains("tube_loaded = true"));
    let _ = std::fs::remove_dir_all(&dir);
}

/// The worst case of the sweep: SET, tube 0, even 0, warmth 100, sag 100, a 4 ohm load at a peak
/// of 3, at an Amount of `amount`.
#[allow(clippy::field_reassign_with_default)]
fn worst_set(amount: f32) -> TubeSettings {
    let mut settings = TubeSettings::default();
    settings.voicing = Voicing::Set;
    let knobs = settings.knobs_mut();
    knobs.tube = 0;
    knobs.even = 0.0;
    knobs.warmth = 100.0;
    knobs.sag = 100.0;
    knobs.amount_db = amount;
    settings.load.rating_ohm = 4.0;
    settings.load.peak = 3.0;
    settings
}

#[test]
#[allow(clippy::field_reassign_with_default)]
fn the_low_level_rise_reads_the_stages_figures_at_two_known_points() {
    let started = std::time::Instant::now();
    let high = low_level_rise_db(&worst_set(3.0), 48_000).unwrap();
    println!("COST {:?}", started.elapsed());
    assert!(
        (high - 6.55).abs() < 0.2,
        "SET worst case at +3 dB: {high} dB"
    );
    for voicing in VOICINGS {
        let mut stock = TubeSettings::default();
        stock.voicing = voicing;
        stock.knobs_mut().amount_db = 0.0;
        let flat = low_level_rise_db(&stock, 48_000).unwrap();
        assert!(flat.abs() < 0.2, "{voicing:?} stock at Amount 0: {flat} dB");
    }
}

#[test]
fn the_low_level_rise_follows_the_amount_and_the_rate_makes_little_difference() {
    let low = low_level_rise_db(&worst_set(0.0), 48_000).unwrap();
    let high = low_level_rise_db(&worst_set(3.0), 48_000).unwrap();
    assert!(high > low + 1.0, "{low} dB then {high} dB");
    let at_44k = low_level_rise_db(&worst_set(3.0), 44_100).unwrap();
    assert!(
        (at_44k - high).abs() < 0.5,
        "{high} dB at 48 kHz, {at_44k} dB at 44.1 kHz"
    );
}

/// The table of the worst low-level rise per voicing for a few Amounts, over every tube, even,
/// warmth and sag at both ends and four loads. Run in release:
/// `cargo test --release -p svolder-host --lib low_level_rise_sweep -- --ignored --nocapture`.
#[test]
#[ignore = "prints a table (minutes), not a check"]
#[allow(clippy::field_reassign_with_default)]
fn low_level_rise_sweep() {
    let amounts = [0.0f32, 3.0, 12.0, 30.0];
    for voicing in VOICINGS {
        let mut corners = Vec::new();
        for tube in 0..3u8 {
            for even in [0.0f32, 100.0] {
                for warmth in [0.0f32, 100.0] {
                    for sag in [0.0f32, 100.0] {
                        for (rating, peak) in
                            [(4.0f32, 1.0f32), (4.0, 3.0), (1000.0, 1.0), (1000.0, 3.0)]
                        {
                            corners.push((tube, even, warmth, sag, rating, peak));
                        }
                    }
                }
            }
        }
        for amount in amounts {
            let size = corners.len().div_ceil(4);
            let worst = std::thread::scope(|scope| {
                let handles: Vec<_> = corners
                    .chunks(size)
                    .map(|chunk| {
                        scope.spawn(move || {
                            let mut worst = (f32::MIN, String::new());
                            for &(tube, even, warmth, sag, rating, peak) in chunk {
                                let mut s = TubeSettings::default();
                                s.voicing = voicing;
                                let k = s.knobs_mut();
                                k.tube = tube;
                                k.even = even;
                                k.warmth = warmth;
                                k.sag = sag;
                                k.amount_db = amount;
                                s.load.rating_ohm = rating;
                                s.load.peak = peak;
                                let rise = low_level_rise_db(&s, 48_000).unwrap();
                                if rise > worst.0 {
                                    worst = (rise, format!(
                                        "tube {tube} even {even} warmth {warmth} sag {sag} load {rating} ohm peak {peak}"
                                    ));
                                }
                            }
                            worst
                        })
                    })
                    .collect();
                handles.into_iter().map(|h| h.join().unwrap()).fold(
                    (f32::MIN, String::new()),
                    |a, b| if b.0 > a.0 { b } else { a },
                )
            });
            println!(
                "RISE {voicing:?} amount {amount}: {:.2} dB ({})",
                worst.0, worst.1
            );
        }
    }
}

#[test]
fn a_roll_keeps_the_named_preset_and_a_moved_knob_is_custom() {
    let modern = TubeSettings::default()
        .with_preset(TubePreset::ModernOtl)
        .unwrap();
    assert_eq!(
        modern.voicing_preset(),
        Some(VoicingPreset::Named(TubePreset::ModernOtl))
    );
    let mut rolled = modern;
    rolled.knobs_mut().number += 7;
    assert_eq!(
        rolled.voicing_preset(),
        Some(VoicingPreset::Named(TubePreset::ModernOtl)),
        "a rolled tube is still the preset"
    );
    assert!(modern.same_but_number(&rolled));
    let classic = modern.with_preset(TubePreset::ClassicOtl).unwrap();
    assert_eq!(
        classic.voicing_preset(),
        Some(VoicingPreset::Named(TubePreset::ClassicOtl))
    );
    let mut edited = classic;
    edited.knobs_mut().amount_db += 1.0;
    assert_eq!(edited.voicing_preset(), None, "an edit is Custom");
    assert!(!modern.same_but_number(&edited));
}

#[test]
fn a_voicing_with_no_named_preset_reads_stock_until_a_knob_moves() {
    for voicing in [Voicing::Hybrid, Voicing::Set, Voicing::PushPull] {
        let mut settings = TubeSettings {
            voicing,
            ..TubeSettings::default()
        };
        assert_eq!(settings.voicing_preset(), Some(VoicingPreset::Stock));
        settings.knobs_mut().number += 1;
        assert_eq!(settings.voicing_preset(), Some(VoicingPreset::Stock));
        settings.knobs_mut().amount_db += 1.0;
        assert_eq!(settings.voicing_preset(), None, "{voicing:?}");
    }
}

#[test]
fn a_preset_is_what_the_settings_are_by_its_kind() {
    let stock = TubeSettings::default();
    for preset in TUBE_PRESETS {
        let with = stock.with_preset(preset).unwrap();
        assert!(with.is_preset(preset), "{preset:?}");
    }
    let planar = stock.with_preset(TubePreset::LoadPlanar).unwrap();
    assert!(!planar.is_preset(TubePreset::Load300Dynamic));
    assert!(
        planar.is_preset(TubePreset::ModernOtl),
        "a load leaves the knobs"
    );
    assert_eq!(
        TUBE_PRESETS
            .into_iter()
            .filter(|preset| sets_voicing_knobs(*preset))
            .count(),
        2
    );
}

#[test]
fn every_knob_of_the_port_table_has_a_value_and_the_others_have_none() {
    let settings = tuned();
    for i in 0..CONTROL_INS {
        let name = ports::control(i).name;
        let known = !matches!(name, "on" | "voicing" | "offset");
        assert_eq!(settings.value(name).is_some(), known, "{name}");
    }
    assert_eq!(settings.value("amount"), Some(12.5));
    assert_eq!(settings.value("number"), Some(4242.0));
    assert_eq!(settings.value("zload"), Some(32.0));
    assert_eq!(settings.value("noise"), Some(40.0));
    assert_eq!(settings.value("t_sag_att"), Some(33.3));
    assert_eq!(settings.value("nothing"), None);
}
