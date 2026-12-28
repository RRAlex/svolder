// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use serde_json::json;
use svolder_host::eq::EqView;
use svolder_host::eq::tube::TubeSettings;

use super::*;
use crate::computer::{Computer, entries_of, topics_of as every_topic};

fn desk() -> Computer {
    Computer::new("Reframe")
}

fn announced(commands: bool) -> [DiscoveryEntry; 3] {
    entries(&Place {
        computer: &desk(),
        base_topic: "svolder",
        discovery_prefix: "homeassistant",
        commands,
    })
}

fn view(on: bool, voicing: TubeVoicing, amount: f32) -> TubeView {
    let mut settings = TubeSettings {
        voicing,
        ..Default::default()
    };
    settings.knobs_mut().amount_db = amount;
    TubeView {
        on,
        settings,
        ..Default::default()
    }
}

#[test]
fn commands_on_give_a_switch_a_voicing_select_and_a_drive_number() {
    let all = announced(true);
    let topics: Vec<&str> = all.iter().map(|e| e.topic.as_str()).collect();
    assert_eq!(
        topics,
        [
            "homeassistant/switch/svolder_computer_reframe/computer_tube/config",
            "homeassistant/select/svolder_computer_reframe/computer_tube_voicing/config",
            "homeassistant/number/svolder_computer_reframe/computer_tube_amount/config",
        ]
    );
    assert_eq!(all[0].payload["name"], "Tube");
    assert_eq!(
        all[0].payload["command_topic"],
        "svolder/computer_reframe/computer_tube/set"
    );
    assert_eq!(
        all[1].payload["options"],
        json!(["OTL", "Hybrid", "SET", "Push-pull"])
    );
    // The bounds are the drive port's, never a copy.
    assert_eq!(all[2].payload["min"], -20);
    assert_eq!(all[2].payload["max"], 30);
    assert_eq!(all[2].payload["step"], 1);
    assert_eq!(all[2].payload["unit_of_measurement"], "dB");
    assert_eq!(
        all[2].payload["state_topic"],
        "svolder/computer_reframe/computer_tube_amount/state"
    );
}

#[test]
fn read_only_gives_a_binary_sensor_and_two_sensors() {
    let all = announced(false);
    let topics: Vec<&str> = all.iter().map(|e| e.topic.as_str()).collect();
    assert_eq!(
        topics,
        [
            "homeassistant/binary_sensor/svolder_computer_reframe/computer_tube/config",
            "homeassistant/sensor/svolder_computer_reframe/computer_tube_voicing/config",
            "homeassistant/sensor/svolder_computer_reframe/computer_tube_amount/config",
        ]
    );
    for entry in &all {
        for key in ["command_topic", "options", "min", "max", "step"] {
            assert!(entry.payload.get(key).is_none(), "{key}");
        }
    }
}

#[test]
fn a_controller_announces_the_tube_and_an_empty_prefix_nothing() {
    let eq = EqView::default();
    let all = entries_of(&desk(), "svolder", "homeassistant", true, &eq);
    assert!(
        all.iter()
            .any(|e| e.topic.ends_with("computer_tube_voicing/config"))
    );
    assert!(
        entries_of(&desk(), "svolder", "", true, &eq)
            .iter()
            .all(|e| !e.topic.contains("tube"))
    );
    // A controller that could not start serves no tube stage, as it serves no crossfeed.
    let down = EqView {
        unavailable: Some("computer controls unavailable".into()),
        ..EqView::default()
    };
    assert!(
        entries_of(&desk(), "svolder", "homeassistant", true, &down)
            .iter()
            .all(|e| !e.topic.contains("tube"))
    );
    // The sweep knows the tube's topics for either mode.
    for commands in [true, false] {
        let every = every_topic(&desk(), "homeassistant", commands);
        for entry in announced(commands) {
            assert!(every.contains(&entry.topic), "{}", entry.topic);
        }
    }
}

#[test]
fn the_states_are_the_switch_the_voicing_label_and_the_drive() {
    assert_eq!(
        state(&view(true, TubeVoicing::PushPull, 6.0)),
        ("ON", "Push-pull".to_string(), "6".to_string())
    );
    assert_eq!(
        state(&view(false, TubeVoicing::Otl, -2.5)),
        ("OFF", "OTL".to_string(), "-2.5".to_string())
    );
    // An f32 reads as its shortest text, not as the double it widens to.
    assert_eq!(state(&view(true, TubeVoicing::Set, 2.3)).2, "2.3");
}

#[test]
fn a_voicing_command_reads_a_label_in_any_case_and_nothing_else() {
    assert_eq!(parse_voicing(" push-pull "), Some(TubeVoicing::PushPull));
    assert_eq!(parse_voicing("set"), Some(TubeVoicing::Set));
    assert_eq!(parse_voicing("HYBRID"), Some(TubeVoicing::Hybrid));
    assert_eq!(parse_voicing("push_pull"), None);
    assert_eq!(parse_voicing("warm"), None);
    for voicing in VOICINGS {
        assert_eq!(parse_voicing(label(voicing)), Some(voicing));
    }
}

#[test]
fn a_drive_command_is_a_finite_number() {
    assert_eq!(parse_amount(" 6 "), Some(6.0));
    assert_eq!(parse_amount("-20.5"), Some(-20.5));
    for bad in ["", "loud", "NaN", "inf"] {
        assert_eq!(parse_amount(bad), None, "{bad}");
    }
}
