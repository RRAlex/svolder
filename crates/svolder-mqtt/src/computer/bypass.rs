// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The computer's bypass and its levels over MQTT, on the computer's Home Assistant device: a
//! `Bypass` switch (ON = bypassed; a `binary_sensor` when commands are off) while the view
//! carries a bypass, and three read-only dB sensors (`Chain level`, `EQ level`, `Space level`)
//! while it carries levels.
//!
//! The levels are the daemon's own numbers (`EqView.levels`), shown to one decimal; nothing here
//! works a level out. A command is a plain `ON` or `OFF`: it goes through the host's `Bypass` op,
//! never through a device writer.

use serde_json::json;
use svolder_host::eq::{BypassView, ChainLevels, EqView};

use super::{Computer, Entity, Kind, Place, on_word, retained_topics};
use crate::discovery::DiscoveryEntry;

/// The bypass switch's key.
pub const BYPASS_KEY: &str = "computer_bypass";

/// The whole chain's level sensor key.
pub const CHAIN_LEVEL_KEY: &str = "computer_level_chain";

/// The EQ's level sensor key.
pub const EQ_LEVEL_KEY: &str = "computer_level_eq";

/// The space stage's level sensor key.
pub const SPACE_LEVEL_KEY: &str = "computer_level_space";

/// The bypass switch, then the level sensors in the order of [`levels_state`].
pub(super) static ENTITIES: [Entity; 4] = [
    Entity::new(BYPASS_KEY, "Bypass", Kind::Switch),
    // The chain's words travel beside its level, so a card says what the daemon says.
    Entity::new(CHAIN_LEVEL_KEY, "Chain level", Kind::Sensor).with_attributes(),
    Entity::new(EQ_LEVEL_KEY, "EQ level", Kind::Sensor),
    Entity::new(SPACE_LEVEL_KEY, "Space level", Kind::Sensor),
];

/// The entries for what `eq` carries: the bypass switch while it has a bypass, the three level
/// sensors while it has levels.
pub(super) fn entries(at: &Place, eq: &EqView) -> Vec<DiscoveryEntry> {
    let [bypass, levels @ ..] = &ENTITIES;
    let mut all = Vec::new();
    if eq.bypass.is_some() {
        all.push(bypass.entry(at));
    }
    if eq.levels.is_some() {
        all.extend(levels.iter().map(|level| {
            let mut entry = level.entry(at);
            entry.payload["unit_of_measurement"] = "dB".into();
            entry.payload["state_class"] = "measurement".into();
            entry.payload["suggested_display_precision"] = 1.into();
            entry
        }));
    }
    all
}

/// The topics the levels are read on: the three states, then the Chain level sensor's attributes.
pub fn levels_topics(computer: &Computer, base_topic: &str) -> Vec<String> {
    retained_topics(&ENTITIES[1..], computer, base_topic).collect()
}

/// What the switch's state topic carries: `ON` while the bypass is on.
pub fn state(view: &BypassView) -> &'static str {
    on_word(view.on)
}

/// A level in dB to one decimal, with a plain minus and never `-0.0`.
pub fn level_text(db: f64) -> String {
    let rounded = (db * 10.0).round() / 10.0;
    if rounded == 0.0 || !rounded.is_finite() {
        return "0.0".to_string();
    }
    format!("{rounded:.1}")
}

/// What the three level topics carry, in this order: the whole chain, the EQ's share, the
/// space stage.
pub fn levels_state(levels: &ChainLevels) -> [String; 3] {
    [
        level_text(levels.total_db),
        level_text(levels.eq_db),
        level_text(levels.space_db),
    ]
}

/// What the Chain level sensor's attributes carry: the daemon's `words` for the levels (empty
/// with no chain) and whether the chain is a `passthrough` and `untouched`.
pub fn levels_attributes(levels: &ChainLevels) -> String {
    json!({
        "words": levels.words,
        "passthrough": levels.passthrough,
        "untouched": levels.untouched,
    })
    .to_string()
}
