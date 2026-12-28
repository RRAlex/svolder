// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use std::sync::LazyLock;

use Button::{Down, Up};
use serde_json::json;
use svolder_profiles::Registry;

use super::*;
use crate::discovery::configs;
use crate::test_support::{device, profile};

/// A Gungnir 2's volume, 0 to 127.
static GUNGNIR: LazyLock<Control> =
    LazyLock::new(|| volume(&profile("gungnir2-v2")).expect("a volume"));

/// The value of [`GUNGNIR`]'s raw step `raw`, in dB.
fn db(raw: i64) -> f64 {
    roles::step_value(&GUNGNIR, raw).expect("a value")
}

/// The buttons are there for every built-in profile whose volume can move, and for no other: the
/// entry and the press ask the same question.
#[test]
fn a_profile_has_the_buttons_exactly_where_its_volume_can_move() {
    let registry = Registry::builtin().expect("the built-in profiles load");
    let mut with = 0;
    for name in registry.names() {
        let profile = registry.get(name).expect("a built-in");
        let moves = roles::volume(profile)
            .and_then(|control| control.range)
            .is_some_and(|(lo, hi)| lo < hi);
        with += usize::from(moves);
        assert_eq!(volume(profile).is_some(), moves, "{}", profile.name);
        for (key, button) in [("volume_up", Up), ("Volume_Down", Down)] {
            let target = target(profile, key);
            assert_eq!(target, moves.then_some(button), "{}", profile.name);
        }
        assert_eq!(target(profile, "volume"), None, "{}", profile.name);
        for commands in [false, true] {
            let device = device("0102030405060708");
            let entries = configs("svolder", "homeassistant", profile, &device, commands, &[]);
            let buttons = entries
                .iter()
                .filter(|entry| entry.topic.contains("/volume_"))
                .count();
            let offered = if moves && commands { 2 } else { 0 };
            assert_eq!(buttons, offered, "{}, commands {commands}", profile.name);
        }
    }
    assert!(with > 0, "some built-in profile has a volume");
}

/// A volume of one step has nowhere to go.
#[test]
fn a_volume_of_one_step_has_no_buttons() {
    let mut still = profile("gungnir2-v2");
    for control in &mut still.controls {
        if roles::is_volume(control) {
            control.range = Some((5, 5));
        }
    }
    assert_eq!(volume(&still), None);
    assert_eq!(target(&still, UP_KEY), None);
    assert!(entries("svolder", "homeassistant", &still, &device("01"), true).is_empty());
}

/// Each button is a stateless entity of its own command topic, with the payload a press sends.
#[test]
fn the_entries_are_two_buttons_with_their_own_command_topics() {
    let gungnir = profile("gungnir2-v2");
    let unit = "0102030405060708";
    let entries = entries("svolder", "homeassistant", &gungnir, &device(unit), true);
    let wanted = [
        ("volume_up", "Volume up", "mdi:volume-plus"),
        ("volume_down", "Volume down", "mdi:volume-minus"),
    ];
    assert_eq!(entries.len(), wanted.len());
    for (entry, (key, name, icon)) in entries.iter().zip(wanted) {
        assert_eq!(
            entry.topic,
            format!("homeassistant/button/svolder_{unit}/{key}/config")
        );
        let payload = &entry.payload;
        assert_eq!(payload["name"], name);
        assert_eq!(payload["icon"], icon);
        assert_eq!(payload["unique_id"], format!("svolder_{unit}_{key}"));
        assert_eq!(
            payload["command_topic"],
            format!("svolder/{unit}/{key}/set")
        );
        assert_eq!(payload["payload_press"], "PRESS");
        assert_eq!(payload["availability_mode"], json!("all"));
        assert!(payload.get("state_topic").is_none(), "{payload}");
        assert!(payload.get("entity_category").is_none(), "{payload}");
    }
}

/// A press up goes to the highest step at or under the cap, to the top of the range without one,
/// and nowhere where every step is above the cap.
#[test]
fn a_press_up_goes_to_the_highest_step_under_the_cap() {
    for (cap, step) in [
        (None, 127),
        (Some(0.0), 127),
        (Some(db(62)), 62),
        (Some(db(62) + 0.1), 62),
        (Some(db(62) - 0.1), 61),
    ] {
        assert_eq!(top(&GUNGNIR, cap), step, "{cap:?}");
    }
    let freya = volume(&profile("freya2")).expect("a volume");
    assert_eq!(top(&freya, Some(-90.0)), 0);
}
