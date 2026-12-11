// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The computer's tube stage over MQTT: an ON/OFF switch, a voicing select and a drive number
//! (a binary sensor and two read-only sensors when commands are off), on the computer's Home
//! Assistant device beside the crossfeed's entities.
//!
//! The select's options are the plugin's voicings, one label each; the number's bounds come from
//! the plugin's port table for the drive (`amount`, in dB), its step is one dB. Nothing else of
//! the stage is an entity: the other knobs, the load and the imperfections belong to the other
//! fronts. A command that is not a voicing's label or not a finite number is dropped; a number
//! outside the drive's range reaches the controller, which refuses it in words.

use serde_json::{Value as Json, json};
use svolder_host::eq::live::port_value;
use svolder_host::eq::tube::{TubeView, TubeVoicing, VOICINGS, tube_ports, voicing_label};

use super::{Computer, OFF, ON, envelope};
use crate::discovery::DiscoveryEntry;
use crate::topics;

/// The tube switch's key.
pub const SWITCH_KEY: &str = "computer_tube";

/// The voicing select's key.
pub const VOICING_KEY: &str = "computer_tube_voicing";

/// The drive number's key.
pub const AMOUNT_KEY: &str = "computer_tube_amount";

/// The step of the drive number in dB.
const AMOUNT_STEP: f64 = 1.0;

/// The label of a voicing as the select shows it: the one every front shows.
pub fn label(voicing: TubeVoicing) -> &'static str {
    voicing_label(voicing)
}

/// The select's options: every voicing's label, in the plugin's order.
pub fn options() -> Vec<String> {
    VOICINGS.iter().map(|v| label(*v).to_string()).collect()
}

/// The range of the drive in dB, from the plugin's port table.
pub fn amount_range() -> (f64, f64) {
    let spec = (0..tube_ports::CONTROL_INS)
        .map(tube_ports::control)
        .find(|spec| spec.name == "amount")
        .expect("the port table has a drive");
    (f64::from(spec.min), f64::from(spec.max))
}

/// The discovery topics of the three entities, for `commands`, whatever the view holds.
pub(super) fn topics_of(
    computer: &Computer,
    discovery_prefix: &str,
    commands: bool,
) -> Vec<String> {
    if discovery_prefix.is_empty() {
        return Vec::new();
    }
    [
        (
            if commands { "switch" } else { "binary_sensor" },
            SWITCH_KEY,
        ),
        (if commands { "select" } else { "sensor" }, VOICING_KEY),
        (if commands { "number" } else { "sensor" }, AMOUNT_KEY),
    ]
    .into_iter()
    .map(|(component, key)| {
        topics::discovery_config(discovery_prefix, component, computer.unit(), key)
    })
    .collect()
}

/// The three entries.
pub(super) fn entries(
    computer: &Computer,
    base_topic: &str,
    discovery_prefix: &str,
    commands: bool,
) -> Vec<DiscoveryEntry> {
    let mut switch = envelope(computer, base_topic, "Tube", SWITCH_KEY);
    switch.insert(
        "state_topic".into(),
        topics::diagnostic(base_topic, computer.unit(), SWITCH_KEY).into(),
    );
    switch.insert("payload_on".into(), ON.into());
    switch.insert("payload_off".into(), OFF.into());
    let mut voicing = envelope(computer, base_topic, "Tube voicing", VOICING_KEY);
    voicing.insert(
        "state_topic".into(),
        topics::diagnostic(base_topic, computer.unit(), VOICING_KEY).into(),
    );
    let mut amount = envelope(computer, base_topic, "Tube amount", AMOUNT_KEY);
    amount.insert(
        "state_topic".into(),
        topics::diagnostic(base_topic, computer.unit(), AMOUNT_KEY).into(),
    );
    amount.insert("unit_of_measurement".into(), "dB".into());
    if commands {
        switch.insert(
            "command_topic".into(),
            topics::command(base_topic, computer.unit(), SWITCH_KEY).into(),
        );
        voicing.insert(
            "command_topic".into(),
            topics::command(base_topic, computer.unit(), VOICING_KEY).into(),
        );
        voicing.insert(
            "options".into(),
            Json::Array(options().into_iter().map(Json::from).collect()),
        );
        amount.insert(
            "command_topic".into(),
            topics::command(base_topic, computer.unit(), AMOUNT_KEY).into(),
        );
        let (low, high) = amount_range();
        amount.insert("min".into(), number(low));
        amount.insert("max".into(), number(high));
        amount.insert("step".into(), number(AMOUNT_STEP));
        amount.insert("mode".into(), "slider".into());
    }
    let topics = topics_of(computer, discovery_prefix, commands);
    [switch, voicing, amount]
        .into_iter()
        .zip(topics)
        .map(|(payload, topic)| DiscoveryEntry {
            topic,
            payload: Json::Object(payload),
        })
        .collect()
}

/// A whole number as an integer, else a float, as Home Assistant reads bounds.
fn number(value: f64) -> Json {
    if value.fract() == 0.0 && value.abs() < 1e9 {
        json!(value as i64)
    } else {
        json!(value)
    }
}

/// What the three state topics carry: the switch's `ON` or `OFF`, the voicing's label and the
/// drive in dB. The voicing and the drive are told while the stage is off too, as the settings
/// it will play when turned on.
pub fn state(view: &TubeView) -> (&'static str, String, String) {
    let on = if view.on { ON } else { OFF };
    (
        on,
        label(view.settings.voicing).to_string(),
        number(port_value(view.settings.knobs().amount_db)).to_string(),
    )
}

/// Parse a command on the voicing select against the options, in any case, blanks aside.
pub fn parse_voicing(body: &str) -> Option<TubeVoicing> {
    let body = body.trim();
    VOICINGS
        .iter()
        .copied()
        .find(|voicing| label(*voicing).eq_ignore_ascii_case(body))
}

/// Parse a command on the drive number: a finite number in dB, blanks aside.
pub fn parse_amount(body: &str) -> Option<f64> {
    body.trim().parse::<f64>().ok().filter(|v| v.is_finite())
}

#[cfg(test)]
mod tests;
