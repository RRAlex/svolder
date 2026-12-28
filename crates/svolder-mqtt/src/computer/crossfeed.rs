// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The computer's crossfeed over MQTT: an ON/OFF switch and a preset select (a read-only sensor
//! when commands are off), on the computer's Home Assistant device beside the EQ's entities.
//!
//! The select's options come from the view's model table, never from a copy: every preset of
//! every model as `<Model> · <preset>` (a model with one preset shows the model alone), then
//! [`CUSTOM`]. `Custom` is a state only. Choosing it in Home Assistant sends it to the command
//! topic, where it is dropped and changes nothing; the select goes on showing what the state
//! topic last said, which is an option the select holds, so it never reads as unknown. A
//! crossfeed that turned itself off (a reset) is no entity of its own: the switch goes `OFF`.

use svolder_host::eq::CrossfeedView;
use svolder_host::eq::crossfeed::ModelView;

use super::{Entity, Kind, Place, on_word};
use crate::discovery::DiscoveryEntry;

/// The crossfeed switch's key.
pub const SWITCH_KEY: &str = "computer_crossfeed";

/// The crossfeed preset entity's key.
pub const PRESET_KEY: &str = "computer_crossfeed_preset";

/// The option for settings no preset stands for; a state, never a command.
pub const CUSTOM: &str = "Custom";

/// Between a model's name and a preset's in an option.
const SEPARATOR: &str = " · ";

/// What a command on the preset select asks for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Choice {
    /// `Custom`: no command, the settings stay as they are.
    Custom,
    /// A preset of a model: the model's wire word and the preset's name.
    Preset {
        /// The model's wire word.
        model: String,
        /// The preset's name within the model.
        preset: String,
    },
}

pub(super) static ENTITIES: [Entity; 2] = [
    Entity::new(SWITCH_KEY, "Crossfeed", Kind::Switch),
    Entity::new(PRESET_KEY, "Crossfeed preset", Kind::Select),
];

/// The two entries, for a computer whose controller serves crossfeed (`view` is its view).
pub(super) fn entries(at: &Place, view: &CrossfeedView) -> [DiscoveryEntry; 2] {
    let [switch, preset] = &ENTITIES;
    [switch.entry(at), preset.select(at, options(&view.models))]
}

/// The label of `preset` of `model`: the model alone when it has the one preset.
fn label(model: &ModelView, preset: &str) -> String {
    match model.presets.len() {
        1 => model.name.clone(),
        _ => format!("{}{SEPARATOR}{preset}", model.name),
    }
}

/// The select's options: every preset of every model, then [`CUSTOM`].
pub fn options(models: &[ModelView]) -> Vec<String> {
    let mut options: Vec<String> = models
        .iter()
        .flat_map(|model| {
            model
                .presets
                .iter()
                .map(|preset| label(model, &preset.name))
        })
        .collect();
    options.push(CUSTOM.to_string());
    options
}

/// What the two state topics carry: the switch's `ON` or `OFF`, and the preset's option, which
/// is [`CUSTOM`] for settings no preset stands for. The preset is told while the crossfeed is
/// off too, as the settings it will play when turned on.
pub fn state(view: &CrossfeedView) -> (&'static str, String) {
    let preset = view
        .preset
        .as_deref()
        .map(|name| {
            view.models
                .iter()
                .find(|model| model.word == view.model)
                .map_or_else(|| name.to_string(), |model| label(model, name))
        })
        .unwrap_or_else(|| CUSTOM.to_string());
    (on_word(view.on), preset)
}

/// Parse a command on the preset select against the view's options, in any case, blanks aside.
pub fn parse_preset(view: &CrossfeedView, body: &str) -> Option<Choice> {
    let body = body.trim();
    if body.eq_ignore_ascii_case(CUSTOM) {
        return Some(Choice::Custom);
    }
    view.models.iter().find_map(|model| {
        model.presets.iter().find_map(|preset| {
            label(model, &preset.name)
                .eq_ignore_ascii_case(body)
                .then(|| Choice::Preset {
                    model: model.word.clone(),
                    preset: preset.name.clone(),
                })
        })
    })
}
