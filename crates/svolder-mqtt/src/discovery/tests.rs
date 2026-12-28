// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use super::*;
use crate::test_support::{device, profile};

#[test]
fn an_empty_discovery_prefix_publishes_nothing() {
    let entries = configs(
        "svolder",
        "",
        &profile("gungnir2-v2"),
        &device("0102030405060708"),
        false,
        &[],
    );
    assert!(entries.is_empty());
}

#[test]
fn every_topic_sits_under_the_discovery_prefix_and_names_its_component() {
    let entries = entries_for(true);
    let volume = entry_of(&entries, "volume");
    assert_eq!(
        volume.topic,
        "homeassistant/number/svolder_0102030405060708/volume/config"
    );
    let mute = entry_of(&entries, "mute");
    assert_eq!(
        mute.topic,
        "homeassistant/switch/svolder_0102030405060708/mute/config"
    );
    let input = entry_of(&entries, "input");
    assert_eq!(
        input.topic,
        "homeassistant/select/svolder_0102030405060708/input/config"
    );
}

#[test]
fn a_level_becomes_a_number_with_commands_and_a_sensor_without() {
    let with_commands = entries_for(true);
    let volume = entry_of(&with_commands, "volume");
    assert!(volume.topic.starts_with("homeassistant/number/"));
    assert_eq!(
        volume.payload["command_topic"],
        "svolder/0102030405060708/volume/set"
    );
    assert_eq!(volume.payload["mode"], "slider");
    assert_eq!(volume.payload["unit_of_measurement"], "dB");
    assert_eq!(volume.payload["min"], -96.33);
    assert_eq!(volume.payload["max"], 0.0);
    assert_eq!(volume.payload["step"], 0.334);

    let read_only = entries_for(false);
    let volume = entry_of(&read_only, "volume");
    assert!(volume.topic.starts_with("homeassistant/sensor/"));
    assert!(volume.payload.get("command_topic").is_none());
}

#[test]
fn a_level_with_no_conversion_uses_its_raw_range() {
    let entries = entries_for(true);
    let balance = entry_of(&entries, "balance");
    assert_eq!(balance.payload["min"], -63.0);
    assert_eq!(balance.payload["max"], 63.0);
    assert_eq!(balance.payload["step"], 1.0);
    assert!(balance.payload.get("unit_of_measurement").is_none());
}

#[test]
fn a_toggle_carries_on_off_payloads_both_ways() {
    let entries = entries_for(false);
    let mute = entry_of(&entries, "mute");
    assert!(mute.topic.starts_with("homeassistant/binary_sensor/"));
    assert_eq!(mute.payload["payload_on"], "ON");
    assert_eq!(mute.payload["payload_off"], "OFF");
    assert!(mute.payload.get("command_topic").is_none());
}

#[test]
fn a_select_lists_its_options_only_with_commands() {
    let with_commands = entries_for(true);
    let input = entry_of(&with_commands, "input");
    assert_eq!(
        input.payload["options"],
        json!(["USB 1", "USB 2", "Optical", "Coaxial", "AES"])
    );
    let read_only = entries_for(false);
    let input = entry_of(&read_only, "input");
    assert!(input.payload.get("options").is_none());
}

#[test]
fn the_tone_control_mode_is_exposed_as_a_select_with_its_three_names() {
    let entries = entries_for(true);
    let mode = entry_of(&entries, "eq_mode");
    assert!(mode.topic.starts_with("homeassistant/select/"));
    assert_eq!(mode.payload["options"], json!(["flat", "eq", "loudness"]));
    assert_eq!(
        mode.payload["command_topic"],
        "svolder/0102030405060708/eq_mode/set"
    );
}

#[test]
fn a_profile_with_no_eq_exposes_no_mode() {
    let entries = entries_on("fake-amp", true);
    assert!(!entries.iter().any(|e| e.topic.contains("/eq_mode/")));
}

#[test]
fn a_meter_with_a_scale_is_always_a_measurement_sensor_on_the_meters_topic() {
    for commands in [false, true] {
        let entries = entries_on("fake-amp", commands);
        let meter = entry_of(&entries, "meter_1");
        assert!(meter.topic.starts_with("homeassistant/sensor/"));
        assert_eq!(meter.payload["state_class"], "measurement");
        assert_eq!(
            meter.payload["state_topic"],
            "svolder/0102030405060708/meters"
        );
        assert!(meter.payload.get("command_topic").is_none());
    }
}

#[test]
fn a_numeric_readout_is_a_sensor() {
    let entries = entries_for(true);
    let sample_rate = entry_of(&entries, "sample_rate");
    assert!(sample_rate.topic.starts_with("homeassistant/sensor/"));
    assert!(sample_rate.payload.get("command_topic").is_none());
}

#[test]
fn a_boolean_readout_is_a_binary_sensor_with_on_off_payloads() {
    let entries = entries_for(true);
    let locked = entry_of(&entries, "spdif_locked");
    assert!(locked.topic.starts_with("homeassistant/binary_sensor/"));
    assert_eq!(locked.payload["payload_on"], "ON");
    assert_eq!(locked.payload["payload_off"], "OFF");
    assert!(locked.payload.get("device_class").is_none());
    assert!(locked.payload.get("command_topic").is_none());
}

#[test]
fn a_fault_is_a_problem_binary_sensor() {
    let entries = entries_on("aegir2", true);
    let fault = entry_of(&entries, "fault_overcurrent");
    assert!(fault.topic.starts_with("homeassistant/binary_sensor/"));
    assert_eq!(fault.payload["device_class"], "problem");
}

#[test]
fn nothing_in_the_firmware_family_is_ever_exposed() {
    let mut control = eq_mode_control(&sample_eq());
    control.id = svolder_proto::FunctionId::two(210, 5);
    let mut profile = profile("gungnir2-v2");
    profile.controls.push(control);
    let exposed = exposed_controls(&profile);
    assert!(
        !exposed
            .iter()
            .any(|c| c.id.class() == FunctionClass::Restricted)
    );
}

#[test]
fn the_passphrase_function_is_never_exposed_either() {
    let mut control = eq_mode_control(&sample_eq());
    control.id = svolder_proto::function::PASSPHRASE;
    control.key = "not_a_real_control".to_string();
    let mut profile = profile("gungnir2-v2");
    assert_eq!(control.id.class(), FunctionClass::Sensitive);
    profile.controls.push(control);
    let exposed = exposed_controls(&profile);
    assert!(!exposed.iter().any(|c| c.key == "not_a_real_control"));
    assert!(
        !exposed
            .iter()
            .any(|c| c.id.class() == FunctionClass::Sensitive)
    );
}

fn sample_eq() -> EqSpec {
    profile("gungnir2-v2")
        .eq
        .expect("gungnir2-v2 has a tone control")
}

#[test]
fn the_link_entity_depends_only_on_the_bridge_availability() {
    let entries = entries_for(false);
    let link = entry_of(&entries, "link");
    assert!(link.topic.starts_with("homeassistant/binary_sensor/"));
    assert_eq!(
        link.payload["state_topic"],
        "svolder/0102030405060708/availability"
    );
    assert_eq!(link.payload["payload_on"], "online");
    assert_eq!(link.payload["payload_off"], "offline");
    assert_eq!(link.payload["device_class"], "connectivity");
    assert_eq!(
        link.payload["availability"],
        json!([{"topic": "svolder/bridge/reframe/availability"}])
    );
}

#[test]
fn every_entity_carries_the_device_and_origin_blocks() {
    let entries = entries_for(true);
    let volume = entry_of(&entries, "volume");
    assert_eq!(
        volume.payload["device"],
        json!({
            "identifiers": ["svolder_0102030405060708"],
            "name": "Living room DAC",
            "manufacturer": "Schiit Audio",
            "model": "Gungnir 2",
            "sw_version": "3",
            "via_device": "svolder_computer_reframe",
        })
    );
    assert_eq!(volume.payload["origin"]["name"], "svolder");
    assert_eq!(
        volume.payload["availability"],
        json!([
            {"topic": "svolder/bridge/reframe/availability"},
            {"topic": "svolder/0102030405060708/availability"},
        ])
    );
    assert_eq!(volume.payload["availability_mode"], "all");
}

#[test]
fn the_clearing_payload_is_empty() {
    assert_eq!(CLEARING_PAYLOAD, "");
}

/// The discovery entry whose topic ends `/<key>/config`.
fn entry_of<'a>(entries: &'a [DiscoveryEntry], key: &str) -> &'a DiscoveryEntry {
    entries
        .iter()
        .find(|e| e.topic.ends_with(&format!("/{key}/config")))
        .unwrap_or_else(|| panic!("no {key} entry"))
}

fn entries_for(commands: bool) -> Vec<DiscoveryEntry> {
    entries_on("gungnir2-v2", commands)
}

/// The entries of a device of the built-in profile `name`.
fn entries_on(name: &str, commands: bool) -> Vec<DiscoveryEntry> {
    configs(
        "svolder",
        "homeassistant",
        &profile(name),
        &device("0102030405060708"),
        commands,
        &[],
    )
}

#[test]
fn discovery_has_a_diagnostic_signal_sensor() {
    for commands in [false, true] {
        let entries = entries_for(commands);
        let signal = entry_of(&entries, "signal");
        assert_eq!(
            signal.topic,
            "homeassistant/sensor/svolder_0102030405060708/signal/config"
        );
        let p = &signal.payload;
        assert_eq!(p["name"], "Signal");
        assert_eq!(p["unique_id"], "svolder_0102030405060708_signal");
        assert_eq!(p["device_class"], "signal_strength");
        assert_eq!(p["unit_of_measurement"], "dBm");
        assert_eq!(p["entity_category"], "diagnostic");
        assert_eq!(p["state_class"], "measurement");
        assert_eq!(p["state_topic"], "svolder/0102030405060708/signal/state");
        assert_eq!(
            p["json_attributes_topic"],
            "svolder/0102030405060708/signal/attributes"
        );
        assert!(p.get("command_topic").is_none(), "{p}");
        // The device availability every entity carries: unavailable while the link is down.
        assert_eq!(
            p["availability"],
            json!([
                {"topic": "svolder/bridge/reframe/availability"},
                {"topic": "svolder/0102030405060708/availability"},
            ])
        );
    }
}

#[test]
fn discovery_has_firmware_and_dsp_diagnostic_sensors() {
    for commands in [false, true] {
        let entries = entries_for(commands);
        for (key, name) in [("firmware", "Firmware"), ("dsp_firmware", "DSP firmware")] {
            let sensor = entry_of(&entries, key);
            assert_eq!(
                sensor.topic,
                format!("homeassistant/sensor/svolder_0102030405060708/{key}/config")
            );
            let p = &sensor.payload;
            assert_eq!(p["name"], name);
            assert_eq!(p["unique_id"], format!("svolder_0102030405060708_{key}"));
            assert_eq!(p["entity_category"], "diagnostic");
            assert_eq!(
                p["state_topic"],
                format!("svolder/0102030405060708/{key}/state")
            );
            assert!(p.get("device_class").is_none(), "{p}");
            assert!(p.get("unit_of_measurement").is_none(), "{p}");
        }
    }
    // The device block still carries the advertised build, not either reading.
    let entries = entries_for(false);
    assert_eq!(
        entry_of(&entries, "firmware").payload["device"]["sw_version"],
        "3"
    );
}

#[test]
fn discovery_has_an_identify_button_only_with_commands() {
    let without = entries_for(false);
    assert!(
        !without.iter().any(|e| e.topic.contains("/identify/")),
        "read-only offers no button"
    );
    assert!(
        !without.iter().any(|e| e.topic.contains("/button/")),
        "read-only offers no button"
    );

    let with = entries_for(true);
    let button = entry_of(&with, "identify");
    assert_eq!(
        button.topic,
        "homeassistant/button/svolder_0102030405060708/identify/config"
    );
    let p = &button.payload;
    assert_eq!(p["name"], "Identify");
    assert_eq!(p["unique_id"], "svolder_0102030405060708_identify");
    assert_eq!(p["entity_category"], "config");
    assert_eq!(p["command_topic"], "svolder/0102030405060708/identify/set");
    assert_eq!(p["payload_press"], "PRESS");
    assert!(p.get("state_topic").is_none(), "a button has no state: {p}");
    assert_eq!(
        p["availability"],
        json!([
            {"topic": "svolder/bridge/reframe/availability"},
            {"topic": "svolder/0102030405060708/availability"},
        ])
    );
    assert_eq!(p["availability_mode"], "all");
}

/// Home Assistant is offered no Identify button for a device whose profile offers no identify (a
/// Mesh Card), with commands on or off.
#[test]
fn discovery_has_no_identify_button_for_a_profile_that_offers_none() {
    let card = profile("meshcard");
    assert!(!card.identify);
    for commands in [false, true] {
        let entries = configs(
            "svolder",
            "homeassistant",
            &card,
            &device("0102030405060708"),
            commands,
            &[],
        );
        assert!(
            !entries.iter().any(|e| e.topic.contains("/identify/")),
            "commands {commands}"
        );
        assert!(!entries.is_empty());
    }
}

/// A firmware sensor is offered only for a build the session asks for: `firmware` where the
/// profile's `firmware_subsystems` holds 1, `dsp_firmware` where it holds 2.
#[test]
fn the_firmware_sensors_follow_the_subsystems_a_profile_asks() {
    for (name, firmware, dsp) in [
        ("gungnir2-v2", true, true),
        ("mimir", true, false),
        ("meshcard", true, false),
        ("freya", false, false),
    ] {
        let entries = configs(
            "svolder",
            "homeassistant",
            &profile(name),
            &device("0102030405060708"),
            false,
            &[],
        );
        let has = |key: &str| {
            entries
                .iter()
                .any(|e| e.topic.ends_with(&format!("/{key}/config")))
        };
        assert_eq!(
            (has("firmware"), has("dsp_firmware")),
            (firmware, dsp),
            "{name}"
        );
        assert!(has("signal"), "{name}");
    }
}

/// The keys the bridge's own entities use are exactly the ones a profile may not give a control.
#[test]
fn the_bridges_own_keys_are_the_ones_profiles_may_not_take() {
    let mut own = vec![
        LINK_KEY,
        SIGNAL_KEY,
        FIRMWARE_KEY,
        DSP_FIRMWARE_KEY,
        IDENTIFY_KEY,
        crate::volume_buttons::UP_KEY,
        crate::volume_buttons::DOWN_KEY,
        EQ_MODE_KEY,
        crate::eq::PRESET_KEY,
        crate::eq::LOUDNESS_KEY,
    ];
    let mut reserved = svolder_profiles::RESERVED_KEYS.to_vec();
    own.sort_unstable();
    reserved.sort_unstable();
    assert_eq!(own, reserved);
    // And no built-in profile's control takes one (the registry refuses it on load).
    for control in profile("gungnir2-v2").controls {
        assert!(!reserved.contains(&control.key.as_str()), "{}", control.key);
    }
}

/// Discovery off still offers nothing, the new entities included.
#[test]
fn an_empty_prefix_offers_no_diagnostic_entity_either() {
    let entries = configs(
        "svolder",
        "",
        &profile("gungnir2-v2"),
        &device("0102030405060708"),
        true,
        &[],
    );
    assert!(entries.is_empty());
}

#[test]
fn every_entity_is_via_the_computer_and_depends_on_its_bridge() {
    let p = profile("gungnir2-v2");
    let entries = configs(
        "svolder",
        "homeassistant",
        &p,
        &device("0102030405060708"),
        true,
        &[],
    );
    assert!(!entries.is_empty());
    for entry in &entries {
        assert_eq!(
            entry.payload["device"]["via_device"],
            "svolder_computer_reframe"
        );
        assert_eq!(
            entry.payload["availability"][0]["topic"],
            "svolder/bridge/reframe/availability"
        );
    }
}
