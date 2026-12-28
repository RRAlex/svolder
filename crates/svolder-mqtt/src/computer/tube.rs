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

use svolder_host::eq::crossfeed::Range;
use svolder_host::eq::live::port_value;
use svolder_host::eq::tube::{TubeView, TubeVoicing, VOICINGS, tube_ports, voicing_label};

use super::{Entity, Kind, Place, number, on_word, parse_number};
use crate::discovery::DiscoveryEntry;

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

pub(super) static ENTITIES: [Entity; 3] = [
    Entity::new(SWITCH_KEY, "Tube", Kind::Switch),
    Entity::new(VOICING_KEY, "Tube voicing", Kind::Select),
    Entity::new(AMOUNT_KEY, "Tube amount", Kind::Number),
];

/// The three entries.
pub(super) fn entries(at: &Place) -> [DiscoveryEntry; 3] {
    let [switch, voicing, amount] = &ENTITIES;
    let (min, max) = amount_range();
    let step = AMOUNT_STEP;
    [
        switch.entry(at),
        voicing.select(at, options()),
        amount.number(at, "dB", Range { min, max, step }),
    ]
}

/// What the three state topics carry: the switch's `ON` or `OFF`, the voicing's label and the
/// drive in dB. The voicing and the drive are told while the stage is off too, as the settings
/// it will play when turned on.
pub fn state(view: &TubeView) -> (&'static str, String, String) {
    (
        on_word(view.on),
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
    parse_number(body)
}

#[cfg(test)]
mod tests;
