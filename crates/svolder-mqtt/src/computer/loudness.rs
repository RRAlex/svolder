// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The computer's loudness over MQTT: an ON/OFF switch and a strength number (0-100 %, a
//! read-only sensor when commands are off), on the computer's Home Assistant device beside the
//! crossfeed's entities.
//!
//! The number's bounds and step come from the view's ranges, never from a copy here. The
//! reference, the volume and the readout are no entities: the strength and the switch are the
//! whole surface. A command that is not a number is dropped; a number reaches the controller, which
//! snaps it to its step and holds it to its range (250 becomes 100) and refuses only a number
//! that is not finite.

use svolder_host::eq::LoudnessView;

use super::{Entity, Kind, Place, number, on_word, parse_number};
use crate::discovery::DiscoveryEntry;

/// The loudness switch's key.
pub const SWITCH_KEY: &str = "computer_loudness";

/// The strength entity's key.
pub const STRENGTH_KEY: &str = "computer_loudness_strength";

pub(super) static ENTITIES: [Entity; 2] = [
    Entity::new(SWITCH_KEY, "Loudness", Kind::Switch),
    Entity::new(STRENGTH_KEY, "Loudness strength", Kind::Number),
];

/// The two entries, for a computer whose controller serves loudness (`view` is its view).
pub(super) fn entries(at: &Place, view: &LoudnessView) -> [DiscoveryEntry; 2] {
    let [switch, strength] = &ENTITIES;
    [
        switch.entry(at),
        strength.number(at, "%", view.ranges.strength_pct),
    ]
}

/// What the two state topics carry: the switch's `ON` or `OFF`, and the strength in percent.
/// The strength is told while loudness is off too, as the setting it will play when turned on.
pub fn state(view: &LoudnessView) -> (&'static str, String) {
    (on_word(view.on), number(view.strength_pct).to_string())
}

/// Parse a command on the strength number: a finite number in percent, blanks aside.
pub fn parse_strength(body: &str) -> Option<f64> {
    parse_number(body)
}
