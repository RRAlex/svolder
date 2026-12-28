// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The computer over MQTT, as a Home Assistant device of its own named by the computer's host
//! name: the EQ's switch and read-only preset sensor here, and in the modules below the
//! crossfeed ([`crossfeed`]), the virtual speakers ([`speakers`]), the loudness ([`loudness`]),
//! the tube stage ([`tube`]), the bypass and the levels ([`bypass`]), the path to the DAC
//! ([`path`]) and the scenes ([`scenes`]). No volume, mute or EQ point is an entity.
//!
//! The entities live under the computer's unit ([`Computer::unit`], `computer_<host>`), so their
//! topics read `<base>/computer_<host>/computer_eq/state` and `.../set`, and
//! `<base>/computer_<host>/computer_eq_preset/state`; two computers on one broker share none.
//! The switch is a `switch` while commands are on and a `binary_sensor` when they are off, as
//! every toggle is. ON turns the EQ on with the points the daemon keeps; OFF removes it and keeps
//! them.
//!
//! Each module lists its entities in a table of [`Entity`], from which their topics and their
//! discovery entries are built.

use serde_json::{Value as Json, json};
use svolder_host::eq::crossfeed::Range;
use svolder_host::eq::{CrossfeedView, EqView, SpeakersView};

use crate::discovery::{self, DiscoveryEntry, on_off};
use crate::topics;

pub mod bypass;
pub mod crossfeed;
pub mod loudness;
pub mod path;
pub mod scenes;
pub mod speakers;
pub mod tube;

/// The unit [`Computer::legacy`]'s topics sit under.
const LEGACY_UNIT: &str = "computer";

/// One computer as Home Assistant sees it: the host name shown as its device name, the id-safe
/// form every topic and id carries, and the unit those are built from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Computer {
    name: String,
    id: String,
    unit: String,
}

impl Computer {
    /// The computer of `host`, a host name as read (shown as is; ids use its
    /// [`topics::host_id`]).
    pub fn new(host: &str) -> Self {
        let id = topics::host_id(host);
        Self {
            name: host.to_string(),
            unit: topics::computer_unit(&id),
            id,
        }
    }

    /// The computer under the unit `computer`, which names no host: only for clearing the topics
    /// a broker may still hold there.
    pub fn legacy() -> Self {
        Self {
            name: String::new(),
            id: String::new(),
            unit: LEGACY_UNIT.to_string(),
        }
    }

    /// The host name as read, the Home Assistant device's name.
    pub fn name(&self) -> &str {
        &self.name
    }

    /// The id-safe host name ([`topics::host_id`]).
    pub fn id(&self) -> &str {
        &self.id
    }

    /// `computer_<host_id>`, the unit the computer's topics and ids sit under.
    pub fn unit(&self) -> &str {
        &self.unit
    }
}

/// The switch's key.
pub const EQ_KEY: &str = "computer_eq";

/// The preset sensor's key.
pub const PRESET_KEY: &str = "computer_eq_preset";

/// The manufacturer the computer's device block names.
const MANUFACTURER: &str = "svolder";

/// The model the computer's device block names.
const MODEL: &str = "Computer";

/// What the switch publishes while the EQ is on.
const ON: &str = "ON";

/// What the switch publishes while the EQ is off.
const OFF: &str = "OFF";

/// What the preset sensor says for a curve no preset stands for.
pub const CUSTOM: &str = svolder_profiles::tone::preset::CUSTOM;

/// What an entity is to Home Assistant. The first three take commands, and are announced as
/// read-only ones while commands are off.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// On or off.
    Switch,
    /// One of a list.
    Select,
    /// A number in a range.
    Number,
    /// A reading.
    Sensor,
    /// On while something is wrong.
    Problem,
}

/// One entity of the computer: what its topics and its discovery entry are built from.
#[derive(Debug, Clone, Copy)]
pub struct Entity {
    /// The key its topics and ids carry.
    pub key: &'static str,
    /// What it is.
    pub kind: Kind,
    /// The name Home Assistant shows.
    name: &'static str,
    /// Whether it has an attributes topic.
    attributes: bool,
}

/// Where a computer's entities are announced, and whether commands are on.
struct Place<'a> {
    computer: &'a Computer,
    base_topic: &'a str,
    discovery_prefix: &'a str,
    commands: bool,
}

impl Entity {
    const fn new(key: &'static str, name: &'static str, kind: Kind) -> Self {
        Self {
            key,
            kind,
            name,
            attributes: false,
        }
    }

    const fn with_attributes(self) -> Self {
        Self {
            attributes: true,
            ..self
        }
    }

    fn takes_commands(&self) -> bool {
        matches!(self.kind, Kind::Switch | Kind::Select | Kind::Number)
    }

    /// Its discovery topic.
    fn topic(&self, computer: &Computer, discovery_prefix: &str, commands: bool) -> String {
        let component = match (self.kind, commands) {
            (Kind::Switch, true) => "switch",
            (Kind::Select, true) => "select",
            (Kind::Number, true) => "number",
            (Kind::Switch, false) | (Kind::Problem, _) => "binary_sensor",
            (Kind::Select | Kind::Number, false) | (Kind::Sensor, _) => "sensor",
        };
        topics::discovery_config(discovery_prefix, component, computer.unit(), self.key)
    }

    /// Its discovery entry, with what every entity of its kind says.
    fn entry(&self, at: &Place) -> DiscoveryEntry {
        let unit = at.computer.unit();
        let mut payload = envelope(at.computer, at.base_topic, self.name, self.key);
        payload["state_topic"] = topics::diagnostic(at.base_topic, unit, self.key).into();
        if self.attributes {
            payload["json_attributes_topic"] =
                topics::attributes(at.base_topic, unit, self.key).into();
        }
        if matches!(self.kind, Kind::Switch | Kind::Problem) {
            on_off(&mut payload);
        }
        if self.kind == Kind::Problem {
            payload["device_class"] = "problem".into();
        }
        if at.commands && self.takes_commands() {
            payload["command_topic"] = topics::command(at.base_topic, unit, self.key).into();
        }
        DiscoveryEntry {
            topic: self.topic(at.computer, at.discovery_prefix, at.commands),
            payload,
        }
    }

    /// The entry of a select, which offers `options` while it takes commands.
    fn select(&self, at: &Place, options: Vec<String>) -> DiscoveryEntry {
        let mut entry = self.entry(at);
        if at.commands {
            entry.payload["options"] = options.into();
        }
        entry
    }

    /// The entry of a number in `unit`, held to `range` while it takes commands.
    fn number(&self, at: &Place, unit: &str, range: Range) -> DiscoveryEntry {
        let mut entry = self.entry(at);
        entry.payload["unit_of_measurement"] = unit.into();
        if at.commands {
            entry.payload["min"] = number(range.min);
            entry.payload["max"] = number(range.max);
            entry.payload["step"] = number(range.step);
            entry.payload["mode"] = "slider".into();
        }
        entry
    }
}

/// The EQ's entities.
static ENTITIES: [Entity; 2] = [
    Entity::new(EQ_KEY, "EQ", Kind::Switch),
    Entity::new(PRESET_KEY, "EQ preset", Kind::Sensor),
];

/// Every entity of the computer but the scenes'.
static TABLES: [&[Entity]; 7] = [
    &ENTITIES,
    &crossfeed::ENTITIES,
    &speakers::ENTITIES,
    &loudness::ENTITIES,
    &path::ENTITIES,
    &bypass::ENTITIES,
    &tube::ENTITIES,
];

/// How many of [`TABLES`] the unit `computer` has entities of.
const LEGACY_TABLES: usize = 5;

/// The entity a command on `key`, in any case, is for: `None` for a key that takes none. The
/// scenes' keys are [`scenes`]' own.
pub fn commanded(key: &str) -> Option<&'static Entity> {
    TABLES
        .into_iter()
        .flatten()
        .find(|entity| entity.takes_commands() && entity.key.eq_ignore_ascii_case(key))
}

/// Every discovery topic the computer's entities can have for `commands`, whatever the view
/// holds, for clearing what an earlier run announced.
pub fn topics_of(computer: &Computer, discovery_prefix: &str, commands: bool) -> Vec<String> {
    discovery_topics(&TABLES, computer, discovery_prefix, commands)
}

fn discovery_topics(
    tables: &[&[Entity]],
    computer: &Computer,
    discovery_prefix: &str,
    commands: bool,
) -> Vec<String> {
    if discovery_prefix.is_empty() {
        return Vec::new();
    }
    let entities = tables.iter().copied().flatten();
    entities
        .map(|entity| entity.topic(computer, discovery_prefix, commands))
        .collect()
}

/// The discovery topics a broker may still hold under the unit `computer`, for `commands`:
/// cleared once when a bridge starts, so Home Assistant keeps no second computer beside the named
/// one.
pub fn legacy_topics_of(discovery_prefix: &str, commands: bool) -> Vec<String> {
    let tables = &TABLES[..LEGACY_TABLES];
    discovery_topics(tables, &Computer::legacy(), discovery_prefix, commands)
}

/// The retained availability, state and attributes topics of the computer, in the order they are
/// published.
pub fn state_topics(computer: &Computer, base_topic: &str) -> Vec<String> {
    let (path, config) = path::ENTITIES.split_at(1);
    let tables: [&[Entity]; 8] = [
        &ENTITIES,
        &crossfeed::ENTITIES,
        &tube::ENTITIES,
        &loudness::ENTITIES,
        &bypass::ENTITIES,
        &speakers::ENTITIES,
        path,
        config,
    ];
    let availability = topics::device_availability(base_topic, computer.unit());
    let retained = tables
        .into_iter()
        .flat_map(|table| retained_topics(table, computer, base_topic));
    std::iter::once(availability).chain(retained).collect()
}

/// The state topics of `table`, then its attributes topics.
fn retained_topics(
    table: &[Entity],
    computer: &Computer,
    base_topic: &str,
) -> impl Iterator<Item = String> {
    let unit = computer.unit();
    let states = table.iter();
    let attributes = table.iter().filter(|entity| entity.attributes);
    states
        .map(move |entity| topics::diagnostic(base_topic, unit, entity.key))
        .chain(attributes.map(move |entity| topics::attributes(base_topic, unit, entity.key)))
}

/// The retained availability, state and attributes topics a broker may still hold under the unit
/// `computer`, for clearing them next to [`legacy_topics_of`].
pub fn legacy_state_topics(base_topic: &str) -> Vec<String> {
    let old = Computer::legacy();
    let table = [
        &ENTITIES[..],
        &crossfeed::ENTITIES,
        &loudness::ENTITIES,
        &speakers::ENTITIES,
        &path::ENTITIES,
    ]
    .concat();
    let mut all = vec![topics::device_availability(base_topic, old.unit())];
    all.extend(retained_topics(&table, &old, base_topic));
    all
}

/// The computer's discovery entries: the EQ switch (a `binary_sensor` unless `commands`) and
/// preset sensor, and, when the controller serves crossfeed (`crossfeed` is its view), the
/// crossfeed switch and preset select, and, when it serves the virtual speakers (`speakers` is
/// their view), their switch and set select ([`speakers`]). An empty `discovery_prefix` turns
/// discovery off and returns nothing.
pub fn entries(
    computer: &Computer,
    base_topic: &str,
    discovery_prefix: &str,
    commands: bool,
    crossfeed: Option<&CrossfeedView>,
    speakers: Option<&SpeakersView>,
) -> Vec<DiscoveryEntry> {
    if discovery_prefix.is_empty() {
        return Vec::new();
    }
    let at = Place {
        computer,
        base_topic,
        discovery_prefix,
        commands,
    };
    let mut all = ENTITIES.map(|entity| entity.entry(&at)).to_vec();
    if let Some(view) = crossfeed {
        all.extend(crossfeed::entries(&at, view));
    }
    if let Some(view) = speakers {
        all.extend(speakers::entries(&at, view));
    }
    all
}

/// Every entry the computer announces for `eq`: [`entries`] with the crossfeed's and the
/// speakers' views the controller serves, then, when it serves loudness, the loudness switch and
/// strength number ([`loudness`]), then, when the controller has started, the tube stage's
/// switch, voicing select and drive number ([`tube`]), then the path sensor and the config
/// problem sensor ([`path`]), which are read-only whatever `commands` says, then, while the view
/// carries them, the bypass switch and the level sensors ([`bypass`]).
pub fn entries_of(
    computer: &Computer,
    base_topic: &str,
    discovery_prefix: &str,
    commands: bool,
    eq: &EqView,
) -> Vec<DiscoveryEntry> {
    let mut all = entries(
        computer,
        base_topic,
        discovery_prefix,
        commands,
        eq.crossfeed.as_ref(),
        eq.speakers.as_ref(),
    );
    if discovery_prefix.is_empty() {
        return all;
    }
    let at = Place {
        computer,
        base_topic,
        discovery_prefix,
        commands,
    };
    if let Some(view) = &eq.loudness {
        all.extend(loudness::entries(&at, view));
    }
    if eq.unavailable.is_none() {
        all.extend(tube::entries(&at));
    }
    all.extend(path::entries(&at));
    all.extend(bypass::entries(&at, eq));
    all
}

/// The fields every entity of the computer shares.
fn envelope(computer: &Computer, base_topic: &str, name: &str, key: &str) -> Json {
    let unit = computer.unit();
    let device = json!({
        "identifiers": [topics::device_id(unit)],
        "name": computer.name(),
        "manufacturer": MANUFACTURER,
        "model": MODEL,
    });
    discovery::envelope(base_topic, computer.id(), unit, name, key, device)
}

/// A whole number as an integer, else a float, as Home Assistant reads bounds.
fn number(value: f64) -> Json {
    if value.fract() == 0.0 && value.abs() < 1e9 {
        json!(value as i64)
    } else {
        json!(value)
    }
}

/// Parse a command on a number: a finite one, blanks aside.
fn parse_number(body: &str) -> Option<f64> {
    body.trim().parse::<f64>().ok().filter(|v| v.is_finite())
}

/// What a switch's state topic carries.
fn on_word(on: bool) -> &'static str {
    if on { ON } else { OFF }
}

/// What the two state topics carry for `view`: the switch's `ON` or `OFF`, and the preset's
/// name, [`CUSTOM`] for points no preset stands for, and empty while the EQ is off or there is
/// no view. A view whose chain could not be verified reads as the saved state says.
pub fn state(view: Option<&EqView>) -> (&'static str, String) {
    match view {
        Some(eq) if eq.on => (ON, eq.preset.clone().unwrap_or_else(|| CUSTOM.to_string())),
        _ => (OFF, String::new()),
    }
}

/// Whether the daemon keeps nothing to turn on: no point has a gain and no preset was applied or
/// edited, so the points are the lone flat one a fresh state starts with.
pub fn nothing_kept(view: &EqView) -> bool {
    view.preset.is_none() && view.points.iter().all(|point| point.g == 0.0)
}

/// Parse a command payload: `ON` is `true`, `OFF` is `false`, in any case, blanks aside.
pub fn parse(body: &str) -> Option<bool> {
    let body = body.trim();
    if body.eq_ignore_ascii_case(ON) {
        Some(true)
    } else if body.eq_ignore_ascii_case(OFF) {
        Some(false)
    } else {
        None
    }
}

#[cfg(test)]
mod tests;
