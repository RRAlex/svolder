// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What a front says when it changes the tube stage: the words (voicings, presets, tube types),
//! the knobs by the plugin's port table, and the checks that refuse a value in the same words on
//! every front.
//!
//! A change names one thing, so two fronts that change different things do not undo each other:
//! [`tube_op`] reads the controller's own settings, applies the change to them and hands the
//! controller the result, all under the controller's `&mut`.

use svolder_host::eq::EqFailure;
use svolder_host::eq::tube::{
    TubeOp, TubePreset, TubeSettings, TubeVoicing, tube_ports, tube_types, zout_range,
};

use crate::TubeChange;

/// The voicings' words, in port order, as the wire and the command line spell them.
pub const TUBE_VOICING_WORDS: [&str; 4] = ["otl", "hybrid", "set", "push-pull"];

/// The presets' words, as the wire and the command line spell them: two voicings, then three
/// headphone loads.
pub const TUBE_PRESET_WORDS: [(&str, TubePreset); 5] = [
    ("modern-otl", TubePreset::ModernOtl),
    ("classic-otl", TubePreset::ClassicOtl),
    ("300-dynamic", TubePreset::Load300Dynamic),
    ("32-dynamic", TubePreset::Load32Dynamic),
    ("planar", TubePreset::LoadPlanar),
];

/// The word of a voicing, as the wire and the command line spell it.
pub fn tube_voicing_word(voicing: TubeVoicing) -> &'static str {
    TUBE_VOICING_WORDS[voicing.index() as usize]
}

/// What a screen calls a voicing ("OTL", "Hybrid", "SET", "Push-pull"): the one source the fronts
/// read their display labels from.
pub fn tube_voicing_label(voicing: TubeVoicing) -> &'static str {
    svolder_host::eq::tube::voicing_label(voicing)
}

/// The voicing a word names, in any case, with `push_pull` and `pushpull` also read as
/// `push-pull`; a word that names none is refused with the list.
pub fn tube_voicing(word: &str) -> Result<TubeVoicing, EqFailure> {
    let wanted = word.trim().to_ascii_lowercase().replace(['_', ' '], "-");
    let wanted = if wanted == "pushpull" {
        "push-pull"
    } else {
        &wanted
    };
    TUBE_VOICING_WORDS
        .iter()
        .position(|known| *known == wanted)
        .map(|at| TubeVoicing::from_index(at as u32))
        .ok_or_else(|| EqFailure {
            what: format!("no tube voicing {word:?}"),
            next: format!("The voicings are {}", TUBE_VOICING_WORDS.join(", ")),
        })
}

/// The preset a word names, in any case; a word that names none is refused with the list.
pub fn tube_preset(word: &str) -> Result<TubePreset, EqFailure> {
    let wanted = word.trim().to_ascii_lowercase().replace(['_', ' '], "-");
    TUBE_PRESET_WORDS
        .iter()
        .find(|(known, _)| *known == wanted)
        .map(|(_, preset)| *preset)
        .ok_or_else(|| EqFailure {
            what: format!("no tube preset {word:?}"),
            next: format!(
                "The presets are {}",
                TUBE_PRESET_WORDS.map(|(word, _)| word).join(", ")
            ),
        })
}

/// The name of a tube type as its sheet writes it.
pub fn tube_type_name(tube: tube_types::TubeType) -> &'static str {
    use tube_types::TubeType as T;
    match tube {
        T::T6N1P => "6N1P",
        T::T6N6P => "6N6P",
        T::T6922 => "6922",
        T::T12AU7 => "12AU7",
        T::T6080 => "6080",
        T::T6SN7 => "6SN7",
        T::T300B => "300B",
        T::T2A3 => "2A3",
        T::EL34T => "EL34",
        T::KT88T => "KT88",
        T::T6AS7 => "6AS7",
    }
}

/// The three tube types a voicing offers, in the order of the tube knob (0 is the stock one): the
/// driver tube's name, which is what a front says to choose it.
pub fn tube_type_words(voicing: TubeVoicing) -> [&'static str; 3] {
    tube_types::CHOICES[voicing.index() as usize].map(|choice| tube_type_name(choice.driver))
}

/// What a voicing's tube number `index` is called on a screen: the driver tube, and for a voicing
/// with an output tube of its own, `6N1P into 6N6P`.
pub fn tube_type_label(voicing: TubeVoicing, index: u8) -> String {
    match tube_types::CHOICES[voicing.index() as usize].get(index as usize) {
        Some(choice) => match choice.output {
            Some(output) => format!(
                "{} into {}",
                tube_type_name(choice.driver),
                tube_type_name(output)
            ),
            None => tube_type_name(choice.driver).to_string(),
        },
        None => format!("tube {index}"),
    }
}

/// The index of the tube a word names for `voicing`: one of its types' names (in any case), the
/// label with its output tube, or the index 0 to 2. Anything else is refused with that voicing's
/// list.
pub fn tube_type_index(voicing: TubeVoicing, word: &str) -> Result<u8, EqFailure> {
    let wanted = word.trim();
    let words = tube_type_words(voicing);
    let found = words
        .iter()
        .position(|known| known.eq_ignore_ascii_case(wanted))
        .or_else(|| {
            (0..3).find(|at| tube_type_label(voicing, *at as u8).eq_ignore_ascii_case(wanted))
        })
        .or_else(|| wanted.parse::<usize>().ok().filter(|at| *at < 3));
    found.map(|at| at as u8).ok_or_else(|| EqFailure {
        what: format!(
            "no tube type {word:?} for the {} voicing",
            tube_voicing_word(voicing)
        ),
        next: format!(
            "The {} voicing plays {}, or 0 to 2",
            tube_voicing_word(voicing),
            words.join(", ")
        ),
    })
}

/// The names `Knobs` takes: every control input of the plugin's port table but the switch, the
/// voicing and the input offset (the front knobs, the load, the imperfections and the raw
/// constants).
pub fn tube_knob_names() -> Vec<&'static str> {
    (0..tube_ports::CONTROL_INS)
        .map(tube_ports::control)
        .map(|spec| spec.name)
        .filter(|name| !matches!(*name, "on" | "voicing" | "offset"))
        .collect()
}

/// The knobs a front shows: [`tube_knob_names`] without the raw constants (`t_...`), in the port
/// table's order.
pub fn tube_front_knob_names() -> Vec<&'static str> {
    tube_knob_names()
        .into_iter()
        .filter(|name| !name.starts_with("t_"))
        .collect()
}

/// The port the knob `name` is (in any case); a name that is none is refused with the list.
pub fn tube_knob(name: &str) -> Result<&'static tube_ports::PortSpec, EqFailure> {
    let wanted = name.trim().to_ascii_lowercase();
    tube_knob_names()
        .into_iter()
        .find(|known| *known == wanted)
        .and_then(|known| {
            (0..tube_ports::CONTROL_INS)
                .map(tube_ports::control)
                .find(|spec| spec.name == known)
        })
        .ok_or_else(|| EqFailure {
            what: format!("no tube knob {name:?}"),
            next: format!("The knobs are {}", tube_knob_names().join(", ")),
        })
}

/// Check that `value` is a number inside the knob `name`'s range, a whole number for the
/// whole-number knobs, and for `zout` inside the range of `voicing`.
pub fn check_tube_knob(voicing: TubeVoicing, name: &str, value: f64) -> Result<(), EqFailure> {
    let port = tube_knob(name)?;
    let name = port.name;
    let (low, high, what) = match name {
        "zout" => {
            let (low, high) = zout_range(voicing);
            (
                low,
                high,
                format!(" ohm for the {} voicing", tube_voicing_word(voicing)),
            )
        }
        _ => (port.min, port.max, String::new()),
    };
    let whole = if port.integer { ", a whole number" } else { "" };
    // Judged in single precision, as the knob keeps it and the range is given: a range's 0.1 in
    // double precision is a little more than the 0.1 it is printed as.
    let kept = value as f32;
    if !value.is_finite() || kept < low || kept > high || (port.integer && value.fract() != 0.0) {
        return Err(EqFailure {
            what: format!("{name}={value} is not in {low} to {high}{what}{whole}"),
            next: format!("Give {name} from {low} to {high}{what}{whole}"),
        });
    }
    Ok(())
}

/// `settings` with the knob `name` set to `value`, once [`check_tube_knob`] passes it: the
/// current voicing's own knob, the load's, the imperfections' or a raw constant.
fn set_knob(settings: &mut TubeSettings, name: &str, value: f64) -> Result<(), EqFailure> {
    check_tube_knob(settings.voicing, name, value)?;
    let v = value as f32;
    let name = tube_knob(name)?.name;
    let k = settings.knobs_mut();
    match name {
        "amount" => k.amount_db = v,
        "even" => k.even = v,
        "warmth" => k.warmth = v,
        "sag" => k.sag = v,
        "zout" => k.zout = v,
        "tube" => k.tube = v as u8,
        "number" => k.number = v as u32,
        "t_sag_att" => k.tuning.sag_att_ms = v,
        "t_sag_rel" => k.tuning.sag_rel_ms = v,
        "t_grid" => k.tuning.grid_ms = v,
        "t_heat" => k.tuning.heat_s = v,
        "t_bias" => k.tuning.bias_offset = v,
        "zload" => settings.load.rating_ohm = v,
        "res_hz" => settings.load.res_hz = v,
        "peak" => settings.load.peak = v,
        "grid" => settings.imperfections.grid = v,
        "heat" => settings.imperfections.heat = v,
        "mismatch" => settings.imperfections.mismatch = v,
        "drift" => settings.imperfections.drift = v,
        "noise" => settings.imperfections.noise = v,
        _ => unreachable!("every knob of the table is handled"),
    }
    Ok(())
}

/// The controller's change a wire change stands for, with `current` the controller's settings as
/// they stand now: a change of one thing is applied to them, so what it does not name stays.
pub fn tube_op(change: TubeChange, current: &TubeSettings) -> Result<TubeOp, EqFailure> {
    let mut settings = *current;
    Ok(match change {
        TubeChange::On => TubeOp::On,
        TubeChange::Off => TubeOp::Off,
        TubeChange::Voicing { word } => TubeOp::Voicing(tube_voicing(&word)?),
        TubeChange::Preset { word } => TubeOp::Preset(tube_preset(&word)?),
        TubeChange::Roll => TubeOp::Roll,
        TubeChange::Reset => TubeOp::Reset,
        TubeChange::Knobs { values } => {
            if values.is_empty() {
                return Err(EqFailure {
                    what: "no tube knob is named".to_string(),
                    next: format!("The knobs are {}", tube_knob_names().join(", ")),
                });
            }
            // Every value is checked before any is applied.
            for (name, value) in &values {
                check_tube_knob(settings.voicing, name, *value)?;
            }
            for (name, value) in &values {
                set_knob(&mut settings, name, *value)?;
            }
            TubeOp::Set(settings)
        }
        TubeChange::TubeType { word } => {
            settings.knobs_mut().tube = tube_type_index(settings.voicing, &word)?;
            TubeOp::Set(settings)
        }
        TubeChange::Number { n } => {
            set_knob(&mut settings, "number", f64::from(n))?;
            TubeOp::Set(settings)
        }
        TubeChange::DriveFollowsVolume { on } => {
            settings.drive_follows_volume = on;
            TubeOp::Set(settings)
        }
    })
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::*;

    fn values(pairs: &[(&str, f64)]) -> TubeChange {
        TubeChange::Knobs {
            values: pairs
                .iter()
                .map(|(name, value)| ((*name).to_string(), *value))
                .collect::<BTreeMap<_, _>>(),
        }
    }

    /// The settings a change makes, from `current`.
    fn made(change: TubeChange, current: &TubeSettings) -> TubeSettings {
        match tube_op(change, current).expect("accepted") {
            TubeOp::Set(settings) => settings,
            other => panic!("not a set: {other:?}"),
        }
    }

    /// Each change is the controller's change it names, and the words are read in any case with
    /// `push_pull` as the file spells it.
    #[test]
    fn every_wire_change_maps_to_the_controllers() {
        let now = TubeSettings::default();
        let op = |change| tube_op(change, &now).unwrap();
        assert_eq!(op(TubeChange::On), TubeOp::On);
        assert_eq!(op(TubeChange::Off), TubeOp::Off);
        assert_eq!(op(TubeChange::Roll), TubeOp::Roll);
        assert_eq!(op(TubeChange::Reset), TubeOp::Reset);
        for (word, voicing) in [
            ("otl", TubeVoicing::Otl),
            ("Hybrid", TubeVoicing::Hybrid),
            (" SET ", TubeVoicing::Set),
            ("push-pull", TubeVoicing::PushPull),
            ("push_pull", TubeVoicing::PushPull),
            ("pushpull", TubeVoicing::PushPull),
        ] {
            assert_eq!(
                op(TubeChange::Voicing { word: word.into() }),
                TubeOp::Voicing(voicing),
                "{word}"
            );
        }
        for (word, preset) in TUBE_PRESET_WORDS {
            assert_eq!(
                op(TubeChange::Preset { word: word.into() }),
                TubeOp::Preset(preset)
            );
        }
        let mut expected = now;
        expected.knobs_mut().amount_db = 6.0;
        assert_eq!(made(values(&[("amount", 6.0)]), &now), expected);
        let mut expected = now;
        expected.knobs_mut().number = 4242;
        assert_eq!(made(TubeChange::Number { n: 4242 }, &now), expected);
        let mut expected = now;
        expected.knobs_mut().tube = 1;
        assert_eq!(
            made(
                TubeChange::TubeType {
                    word: "6922".into()
                },
                &now
            ),
            expected
        );
        let mut expected = now;
        expected.drive_follows_volume = true;
        assert_eq!(
            made(TubeChange::DriveFollowsVolume { on: true }, &now),
            expected
        );
    }

    /// A word that names nothing is refused with the list of the words that do.
    #[test]
    fn an_unknown_word_is_refused_with_the_list() {
        let now = TubeSettings::default();
        let why = |change| tube_op(change, &now).unwrap_err();
        let w = why(TubeChange::Voicing {
            word: "warm".into(),
        });
        assert!(w.what.contains("warm"), "{w:?}");
        assert!(w.next.contains("otl, hybrid, set, push-pull"), "{w:?}");
        let w = why(TubeChange::Preset {
            word: "tweed".into(),
        });
        assert!(w.next.contains("modern-otl"), "{w:?}");
        assert!(w.next.contains("planar"), "{w:?}");
        let w = why(TubeChange::TubeType {
            word: "EL34".into(),
        });
        assert!(w.what.contains("otl voicing"), "{w:?}");
        assert!(w.next.contains("6N1P, 6922, 12AU7"), "{w:?}");
    }

    /// A change that names one thing leaves the other voicings, the load, the imperfections and
    /// the drive as they are.
    #[test]
    fn a_partial_change_leaves_everything_else_alone() {
        let mut now = TubeSettings::default();
        now.per_voicing[2].amount_db = 9.0;
        now.per_voicing[3].zout = 5.0;
        now.load.rating_ohm = 32.0;
        now.imperfections.noise = 40.0;
        now.drive_follows_volume = true;
        now.voicing = TubeVoicing::Hybrid;
        let next = made(values(&[("amount", -3.0), ("zout", 0.5)]), &now);
        let mut expected = now;
        expected.knobs_mut().amount_db = -3.0;
        expected.knobs_mut().zout = 0.5;
        assert_eq!(next, expected);
        assert_eq!(next.per_voicing[0], now.per_voicing[0]);
        assert_eq!(next.per_voicing[2].amount_db, 9.0);
        assert_eq!(next.per_voicing[3].zout, 5.0);
        let next = made(values(&[("zload", 64.0), ("noise", 10.0)]), &now);
        assert_eq!(next.per_voicing, now.per_voicing);
        assert_eq!(next.voicing, TubeVoicing::Hybrid);
        assert_eq!(next.load.rating_ohm, 64.0);
        assert_eq!(next.imperfections.noise, 10.0);
        assert_eq!(next.imperfections.grid, now.imperfections.grid);
        assert!(next.drive_follows_volume);
    }

    /// Two fronts change different knobs, each from what the controller holds when its change
    /// lands: both changes are in the result, whichever lands first.
    #[test]
    fn changes_to_different_knobs_from_two_fronts_both_survive() {
        let start = TubeSettings::default();
        let amount = || values(&[("amount", 6.0)]);
        let zload = || values(&[("zload", 32.0)]);
        let one = made(zload(), &made(amount(), &start));
        let other = made(amount(), &made(zload(), &start));
        assert_eq!(one, other);
        assert_eq!(one.knobs().amount_db, 6.0);
        assert_eq!(one.load.rating_ohm, 32.0);
        // A change of the voicing between the two does not put the voicing back.
        let moved = made(
            TubeChange::DriveFollowsVolume { on: true },
            &made(amount(), &start),
        );
        assert!(moved.drive_follows_volume);
        assert_eq!(moved.knobs().amount_db, 6.0);
    }

    /// A refused change names the value and its range, and `zout` the range of the voicing that
    /// plays; a refused set leaves none of its values applied.
    #[test]
    fn a_value_out_of_range_is_refused_in_words() {
        let now = TubeSettings::default();
        for (pairs, range) in [
            (("amount", 45.0), "-20 to 30"),
            (("even", 101.0), "0 to 100"),
            (("number", 70_000.0), "0 to 65535"),
            (("number", 1.5), "whole number"),
            (("tube", 3.0), "0 to 2"),
            (("zout", 10.0), "25 to 120 ohm for the otl voicing"),
            (("t_bias", 2.0), "-1 to 1"),
        ] {
            let why = tube_op(values(&[pairs]), &now).unwrap_err();
            assert!(why.what.contains(range), "{pairs:?}: {why:?}");
            assert!(why.what.contains(pairs.0), "{why:?}");
        }
        let why = tube_op(values(&[("amount", 3.0), ("even", 500.0)]), &now).unwrap_err();
        assert!(why.what.contains("0 to 100"), "{why:?}");
        let why = tube_op(values(&[("loudness", 3.0)]), &now).unwrap_err();
        assert!(why.what.contains("no tube knob"), "{why:?}");
        assert!(why.next.contains("t_sag_att"), "{why:?}");
        let why = tube_op(values(&[]), &now).unwrap_err();
        assert!(why.what.contains("no tube knob is named"), "{why:?}");
        let why = tube_op(values(&[("amount", f64::NAN)]), &now).unwrap_err();
        assert!(why.what.contains("amount"), "{why:?}");
        let why = tube_op(TubeChange::Number { n: 70_000 }, &now).unwrap_err();
        assert!(why.what.contains("0 to 65535"), "{why:?}");
        let mut push_pull = now;
        push_pull.voicing = TubeVoicing::PushPull;
        let why = tube_op(values(&[("zout", 500.0)]), &push_pull).unwrap_err();
        assert!(
            why.what.contains("2 to 16 ohm for the push-pull voicing"),
            "{why:?}"
        );
    }

    /// The names `Knobs` takes are the port table's control inputs but the switch, the voicing and
    /// the offset, and every one of them is accepted at its default with a value in its range.
    #[test]
    fn every_knob_of_the_table_is_accepted() {
        let table: Vec<&str> = (0..tube_ports::CONTROL_INS)
            .map(|at| tube_ports::control(at).name)
            .filter(|name| !["on", "voicing", "offset"].contains(name))
            .collect();
        assert_eq!(tube_knob_names(), table);
        assert_eq!(table.len(), 20);
        let now = TubeSettings::default();
        for name in &table {
            let port = tube_knob(name).expect(name);
            let (low, high) = match *name {
                "zout" => zout_range(now.voicing),
                _ => (port.min, port.max),
            };
            // An end of the range that is not the stock value, so the change shows.
            let at = f64::from(if low == port.default { high } else { low });
            let next = made(values(&[(name, at)]), &now);
            assert_ne!(next, now, "{name} at {at} changes the settings");
            // The getter reads the field the setter wrote.
            assert_eq!(next.value(name), Some(at as f32), "{name}");
            // Upper-case names are read too.
            let upper = name.to_ascii_uppercase();
            assert!(check_tube_knob(now.voicing, &upper, at).is_ok(), "{upper}");
        }
    }

    /// Both ends of every knob's range, typed as the refusal prints them, are taken for every
    /// voicing, and a step past either end is not.
    #[test]
    fn both_ends_of_a_range_are_taken_as_they_are_printed() {
        for at in 0..4 {
            let voicing = TubeVoicing::from_index(at);
            for name in tube_knob_names() {
                let port = tube_knob(name).expect(name);
                let (low, high) = match name {
                    "zout" => zout_range(voicing),
                    _ => (port.min, port.max),
                };
                for end in [low, high] {
                    let typed: f64 = end.to_string().parse().expect("a number");
                    let taken = check_tube_knob(voicing, name, typed);
                    assert!(taken.is_ok(), "{voicing:?} {name}={typed}: {taken:?}");
                }
                for past in [f64::from(low) - 0.01, f64::from(high) + 0.01] {
                    let taken = check_tube_knob(voicing, name, past);
                    assert!(taken.is_err(), "{voicing:?} {name}={past} is out of range");
                }
            }
        }
    }

    /// Each voicing's three types are named by the tubes the plugin offers; a word of another
    /// voicing, or an index out of 0 to 2, is refused with this voicing's list.
    #[test]
    fn the_tube_type_words_come_from_the_plugin_and_are_per_voicing() {
        let words: Vec<[&str; 3]> = (0..4)
            .map(|at| tube_type_words(TubeVoicing::from_index(at)))
            .collect();
        assert_eq!(words[0], ["6N1P", "6922", "12AU7"]);
        assert_eq!(words[1], ["6SN7", "6N1P", "12AU7"]);
        assert_eq!(words[2], ["300B", "2A3", "EL34"]);
        assert_eq!(words[3], ["EL34", "KT88", "6AS7"]);
        assert_eq!(tube_type_label(TubeVoicing::Otl, 0), "6N1P into 6N6P");
        assert_eq!(tube_type_label(TubeVoicing::Hybrid, 0), "6SN7");
        assert_eq!(tube_type_label(TubeVoicing::Otl, 2), "12AU7 into 6080");
        assert_eq!(tube_type_index(TubeVoicing::Otl, "6922").unwrap(), 1);
        assert_eq!(tube_type_index(TubeVoicing::Set, "el34").unwrap(), 2);
        assert_eq!(
            tube_type_index(TubeVoicing::Otl, "12au7 into 6080").unwrap(),
            2
        );
        assert_eq!(tube_type_index(TubeVoicing::Hybrid, "2").unwrap(), 2);
        assert!(tube_type_index(TubeVoicing::Hybrid, "3").is_err());
        let why = tube_type_index(TubeVoicing::Set, "6922").unwrap_err();
        assert!(why.next.contains("300B, 2A3, EL34"), "{why:?}");
    }
}
