// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The volume's two buttons over MQTT, `volume_up` and `volume_down`: a press moves the volume by
//! one step of its range from where it is, so a remote or an automation needs no level to send.
//!
//! [`volume`] says which profiles have the buttons, for the discovery entries and for a press
//! alike, so no button is announced that a press could do nothing for, and [`top`] how far up a
//! press may go.

use svolder_profiles::safety::{self, Rules, Situation};
use svolder_profiles::{Control, Profile, roles};

use crate::discovery::{BUTTON_PRESS, Device, DiscoveryEntry, entity_envelope, exposed_controls};
use crate::topics;

/// The key the volume up button is exposed under.
pub const UP_KEY: &str = "volume_up";

/// The key the volume down button is exposed under.
pub const DOWN_KEY: &str = "volume_down";

/// One of the two buttons.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Button {
    /// One step louder.
    Up,
    /// One step quieter.
    Down,
}

impl Button {
    /// The key the button is exposed under; its press arrives on this key's command topic.
    pub fn key(self) -> &'static str {
        match self {
            Button::Up => UP_KEY,
            Button::Down => DOWN_KEY,
        }
    }
}

/// The volume the buttons step: the one the profile exposes, where its range has more than one
/// step. `None` for a profile without one, which has no buttons.
pub fn volume(profile: &Profile) -> Option<Control> {
    exposed_controls(profile)
        .into_iter()
        .find(|control| roles::is_volume(control) && control.range.is_some_and(|(lo, hi)| lo < hi))
}

/// The button `key` names on a device of `profile`, matched without regard to case.
pub fn target(profile: &Profile, key: &str) -> Option<Button> {
    [Button::Up, Button::Down]
        .into_iter()
        .find(|button| button.key().eq_ignore_ascii_case(key))
        .filter(|_| volume(profile).is_some())
}

/// The highest raw step a press up may take `volume` to under the cap `cap_db`, by [`Rules::mqtt`]:
/// the bottom of its range where every step is above the cap.
pub fn top(volume: &Control, cap_db: Option<f64>) -> i64 {
    let (lo, hi) = volume.range.unwrap_or_default();
    let situation = Situation {
        reading: Some(lo),
        kept: None,
        base: Some(lo),
        floor_db: None,
        asked_db: None,
    };
    let judged = safety::judge(volume, &situation, hi, &Rules::mqtt(cap_db));
    match judged.capped.is_some_and(|capped| capped.refused) {
        true => lo,
        false => judged.target,
    }
}

/// The discovery entries of the two buttons, only with `commands`: nothing for a profile without
/// them.
pub(crate) fn entries(
    base_topic: &str,
    discovery_prefix: &str,
    profile: &Profile,
    device: &Device<'_>,
    commands: bool,
) -> Vec<DiscoveryEntry> {
    let Some(volume) = volume(profile).filter(|_| commands) else {
        return Vec::new();
    };
    let entry = |button: Button, way: &str, icon: &str| {
        let key = button.key();
        let name = format!("{} {way}", volume.label);
        let mut payload = entity_envelope(base_topic, profile, device, &name, key);
        payload["command_topic"] = topics::command(base_topic, device.unit_id, key).into();
        payload["payload_press"] = BUTTON_PRESS.into();
        payload["icon"] = icon.into();
        DiscoveryEntry {
            topic: topics::discovery_config(discovery_prefix, "button", device.unit_id, key),
            payload,
        }
    };
    vec![
        entry(Button::Up, "up", "mdi:volume-plus"),
        entry(Button::Down, "down", "mdi:volume-minus"),
    ]
}

#[cfg(test)]
mod tests;
