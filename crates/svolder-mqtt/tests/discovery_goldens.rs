// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Discovery goldens: the exact JSON Home Assistant would read for a device with a tone
//! control (`gungnir2-v2`), one with meters but no tone control (`fake-amp`), one with presets of
//! its own (`lokimax`), and the first device read-only. A change here is a change to what an
//! entity looks like in Home Assistant, so it must be a deliberate edit to the checked-in file,
//! not a passing test.

use serde_json::json;
use svolder_mqtt::computer::Computer;
use svolder_mqtt::discovery::{Device, configs};
use svolder_profiles::Registry;

fn profile(name: &str) -> svolder_profiles::Profile {
    Registry::builtin()
        .expect("the built-in profiles load")
        .get(name)
        .expect("profile exists")
        .clone()
}

/// The names the preset select offers a profile: its built-ins, then one preset of the
/// user's own.
fn preset_names(profile: &svolder_profiles::Profile) -> Vec<String> {
    let Some(eq) = profile.eq.as_ref() else {
        return Vec::new();
    };
    svolder_profiles::tone::preset::fitting(eq, &[])
        .into_iter()
        .map(|(preset, _)| preset.name)
        .chain(["Evening".to_string()])
        .collect()
}

fn device() -> Device<'static> {
    Device {
        name: "Living room DAC",
        unit_id: "0102030405060708",
        firmware: Some(3),
        computer: "reframe",
    }
}

/// Every entry's topic and payload, sorted by topic so the golden reads in a stable order
/// regardless of a profile's own control order.
fn sorted_json(entries: Vec<svolder_mqtt::DiscoveryEntry>) -> serde_json::Value {
    let mut rows: Vec<serde_json::Value> = entries
        .into_iter()
        .map(|e| json!({"topic": e.topic, "payload": e.payload}))
        .collect();
    rows.sort_by(|a, b| a["topic"].as_str().cmp(&b["topic"].as_str()));
    serde_json::Value::Array(rows)
}

/// The golden files carry `{version}` in place of `origin.sw_version`, substituted here for
/// this build's own `CARGO_PKG_VERSION`, so a version bump alone never breaks one of them.
fn assert_golden(actual: serde_json::Value, path: &str) {
    let golden_path = format!("{}/tests/goldens/{path}", env!("CARGO_MANIFEST_DIR"));
    let text = std::fs::read_to_string(&golden_path)
        .unwrap_or_else(|e| panic!("reading {golden_path}: {e}"))
        .replace("{version}", env!("CARGO_PKG_VERSION"));
    let want: serde_json::Value =
        serde_json::from_str(&text).unwrap_or_else(|e| panic!("parsing {golden_path}: {e}"));
    assert_eq!(
        actual, want,
        "{golden_path} no longer matches (origin.sw_version is filled in from this build's \
         own version at compare time, so a version bump alone cannot be the cause); if this \
         is deliberate, update the golden file"
    );
}

#[test]
fn gungnir2_v2_with_commands() {
    let profile = profile("gungnir2-v2");
    let entries = configs(
        "svolder",
        "homeassistant",
        &profile,
        &device(),
        true,
        &preset_names(&profile),
    );
    assert_golden(sorted_json(entries), "gungnir2-v2-commands.json");
}

#[test]
fn gungnir2_v2_read_only() {
    let profile = profile("gungnir2-v2");
    let entries = configs(
        "svolder",
        "homeassistant",
        &profile,
        &device(),
        false,
        &preset_names(&profile),
    );
    assert_golden(sorted_json(entries), "gungnir2-v2-read-only.json");
}

#[test]
fn fake_amp_with_commands() {
    let entries = configs(
        "svolder",
        "homeassistant",
        &profile("fake-amp"),
        &device(),
        true,
        &[],
    );
    assert_golden(sorted_json(entries), "fake-amp-commands.json");
}

#[test]
fn lokimax_with_commands() {
    let entries = configs(
        "svolder",
        "homeassistant",
        &profile("lokimax"),
        &device(),
        true,
        &[],
    );
    assert_golden(sorted_json(entries), "lokimax-commands.json");
}

/// The view of a controller that serves crossfeed: its model table.
fn crossfeed_view() -> svolder_host::eq::CrossfeedView {
    use svolder_host::eq::crossfeed::{Model, ModelView};
    svolder_host::eq::CrossfeedView {
        models: Model::ALL.into_iter().map(ModelView::of).collect(),
        ..Default::default()
    }
}

/// The view of a controller that serves the virtual speakers: two fetched sets.
fn speakers_view() -> svolder_host::eq::SpeakersView {
    let set = |id: &str, label: &str, room: &str, room_name: &str, term: &str| {
        svolder_host::eq::speakers::SetView {
            id: id.into(),
            room: room.into(),
            room_name: room_name.into(),
            term: term.into(),
            label: label.into(),
            licence: "CC-BY-4.0".into(),
            credit: None,
            source_url: "https://example.org/set".into(),
        }
    };
    svolder_host::eq::SpeakersView {
        sets: vec![
            set("a", "Set A", "no", "No room", "HRTF"),
            set("b", "Set B", "with", "With room", "BRIR"),
        ],
        ..Default::default()
    }
}

#[test]
fn the_computer_has_the_eq_crossfeed_and_speakers_entities() {
    assert_golden(
        sorted_json(svolder_mqtt::computer::entries(
            &Computer::new("Reframe"),
            "svolder",
            "homeassistant",
            true,
            Some(&crossfeed_view()),
            Some(&speakers_view()),
        )),
        "computer-commands.json",
    );
    assert_golden(
        sorted_json(svolder_mqtt::computer::entries(
            &Computer::new("Reframe"),
            "svolder",
            "homeassistant",
            false,
            Some(&crossfeed_view()),
            Some(&speakers_view()),
        )),
        "computer-read-only.json",
    );
}

/// The scenes' select and text (a sensor alone with commands off) on the computer's device.
#[test]
fn the_computer_has_the_scene_select_and_text() {
    let names = ["Late night", "Desk", "Movie"];
    for (commands, golden) in [
        (true, "scenes-commands.json"),
        (false, "scenes-read-only.json"),
    ] {
        assert_golden(
            sorted_json(svolder_mqtt::computer::scenes::entries(
                &Computer::new("Reframe"),
                "svolder",
                "homeassistant",
                commands,
                &names,
            )),
            golden,
        );
    }
}

/// The computer's entities are not part of any device's configs: a device's discovery names its
/// computer only through `via_device` and the bridge availability topic.
#[test]
fn the_device_goldens_are_unchanged() {
    let profile = profile("gungnir2-v2");
    let entries = configs(
        "svolder",
        "homeassistant",
        &profile,
        &device(),
        true,
        &preset_names(&profile),
    );
    assert!(
        entries
            .iter()
            .all(|e| !e.topic.contains("svolder_computer"))
    );
    assert_golden(sorted_json(entries), "gungnir2-v2-commands.json");
}

/// The computer's bypass switch (a binary sensor alone with commands off) and its three level
/// sensors, as a view that carries both announces them.
#[test]
fn the_computer_has_the_bypass_and_level_entities() {
    let eq = svolder_host::eq::EqView {
        bypass: Some(Default::default()),
        levels: Some(Default::default()),
        ..Default::default()
    };
    for (commands, golden) in [
        (true, "computer-bypass-commands.json"),
        (false, "computer-bypass-read-only.json"),
    ] {
        let entries: Vec<_> = svolder_mqtt::computer::entries_of(
            &Computer::new("Reframe"),
            "svolder",
            "homeassistant",
            commands,
            &eq,
        )
        .into_iter()
        .filter(|e| e.topic.contains("computer_bypass") || e.topic.contains("computer_level"))
        .collect();
        assert_golden(sorted_json(entries), golden);
    }
}

/// The computer's tube stage: a switch, a voicing select and a drive number (a binary sensor and
/// two sensors with commands off).
#[test]
fn the_computer_has_the_tube_entities() {
    let eq = svolder_host::eq::EqView::default();
    for (commands, golden) in [
        (true, "computer-tube-commands.json"),
        (false, "computer-tube-read-only.json"),
    ] {
        let entries: Vec<_> = svolder_mqtt::computer::entries_of(
            &Computer::new("Reframe"),
            "svolder",
            "homeassistant",
            commands,
            &eq,
        )
        .into_iter()
        .filter(|e| e.topic.contains("computer_tube"))
        .collect();
        assert_golden(sorted_json(entries), golden);
    }
}

/// The computer's loudness: a switch and a strength number (a binary sensor and a sensor with
/// commands off).
#[test]
fn the_computer_has_the_loudness_entities() {
    let eq = svolder_host::eq::EqView {
        loudness: Some(Default::default()),
        ..Default::default()
    };
    for (commands, golden) in [
        (true, "computer-loudness-commands.json"),
        (false, "computer-loudness-read-only.json"),
    ] {
        let entries: Vec<_> = svolder_mqtt::computer::entries_of(
            &Computer::new("Reframe"),
            "svolder",
            "homeassistant",
            commands,
            &eq,
        )
        .into_iter()
        .filter(|e| e.topic.contains("computer_loudness"))
        .collect();
        assert_golden(sorted_json(entries), golden);
    }
}

/// The computer's path sensor and PipeWire config sensor, the same with commands on and off.
#[test]
fn the_computer_has_the_path_and_config_entities() {
    let eq = svolder_host::eq::EqView::default();
    for commands in [true, false] {
        let entries: Vec<_> = svolder_mqtt::computer::entries_of(
            &Computer::new("Reframe"),
            "svolder",
            "homeassistant",
            commands,
            &eq,
        )
        .into_iter()
        .filter(|e| e.topic.contains("computer_path") || e.topic.contains("computer_config"))
        .collect();
        assert_golden(sorted_json(entries), "computer-path.json");
    }
}
