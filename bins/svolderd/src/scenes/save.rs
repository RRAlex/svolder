// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Saving the sound settings as a scene: the computer's part and one part for every device that
//! is connected, written as a `[[scene]]` block through the daemon's config writer.

use std::sync::Arc;

use svolder_ipc::scenes::Scene;
use svolder_ipc::socket::protocol::{PartOutcome, PartStatus, Reason};
use svolder_ipc::{CODE_USAGE, Config, ConfigError, Response};
use svolder_profiles::Profile;
use svolder_profiles::scene::{self, DevicePart};
use svolder_profiles::tone::preset::Preset;

use super::view::raw_of;
use super::{Turn, words};
use crate::device::{DeviceHandle, Feed};
use crate::handler::{ConfigEdit, ConfigWriteError, Daemon};

/// A refusal in `words` with `reason`.
pub(super) fn refuse(words: impl Into<String>, reason: Reason) -> Response {
    Response::error(CODE_USAGE, words).with_reason(reason)
}

/// Save the settings under `name` as the recalls asked before it leave them; with `force`, over the
/// scene of that name. `turn`, its place in the line ([`Scenes::take_turn`](super::Scenes::take_turn)),
/// is held until every part of them is read or in line to be, so no later recall is in them, and no
/// longer: a recall does not wait for the fits a device's tone is named by.
///
/// Refused `busy`, in words, when an earlier recall does not end or a later one comes before it
/// does, and while a connected device's settings are unread or its writer runs or holds a recall or
/// a setting. A device that is not connected is not in the scene.
pub(crate) async fn save(daemon: &Daemon, name: String, force: bool, turn: Turn) -> Response {
    let held = match daemon.config_for_write("scenes").await {
        Ok(held) => held,
        Err(why) => return why.answer(),
    };
    let own = held.scene(&name).map(|existing| existing.name.clone());
    if let (Some(own), false) = (&own, force) {
        return ConfigWriteError::Refused(ConfigError::Taken {
            kind: "scene",
            name: own.clone(),
        })
        .answer();
    }
    let turn = match daemon.scenes().after_recalls(turn).await {
        Ok(turn) => turn,
        Err(why) => return refuse(why, Reason::Busy),
    };
    let found = match find_devices(daemon) {
        Ok(found) => found,
        Err(refused) => return *refused,
    };
    // The computer's part takes its place in the controller's line, and the save its place among the
    // saves, before the next recall or save can take one. No recall waits for either, nor for the
    // devices' parts, which are made from what was read during the turn.
    let mut places = std::pin::pin!(futures::future::join(
        daemon.scenes().saving.lock(),
        async {
            match daemon.host().scene_eq() {
                Some(_) => daemon.host().scene_part().await.ok(),
                None => None,
            }
        }
    ));
    let first = futures::poll!(places.as_mut());
    drop(turn);
    let (_saving, computer) = match first {
        std::task::Poll::Ready(taken) => taken,
        std::task::Poll::Pending => places.await,
    };
    let devices = match capture_devices(&held, &found).await {
        Ok(parts) => parts,
        Err(refused) => return *refused,
    };
    if computer.is_none() && devices.is_empty() {
        return refuse(words::NOTHING_TO_SAVE, Reason::NothingToSave);
    }
    let written = own.unwrap_or_else(|| name.trim().to_string());
    let scene_devices: Vec<String> = devices.iter().map(|part| part.udid.clone()).collect();
    let scene = Scene {
        name: written.clone(),
        computer,
        devices,
    };
    // With `force` the file as it is at the write decides between the two: a scene of this name may
    // have come or gone since it was asked.
    let edit: ConfigEdit = match force {
        true => Box::new(move |path| Config::put_scene(path, &scene)),
        false => Box::new(move |path| Config::add_scene(path, &scene)),
    };
    if let Err(why) = daemon.edit_then_reload(edit).await {
        return why.answer();
    }
    daemon.scenes().changed(daemon);
    // Each configured device that is not connected is named: it is not in the scene.
    let kept: Vec<&str> = scene_devices.iter().map(String::as_str).collect();
    let outcome = held
        .devices
        .iter()
        .filter(|device| {
            !kept
                .iter()
                .any(|udid| udid.eq_ignore_ascii_case(&device.udid))
        })
        .map(|device| PartOutcome {
            who: device.name.clone(),
            status: PartStatus::Left,
            notes: vec![words::not_in_scene(&device.name)],
        })
        .collect();
    Response::Scene {
        name: written,
        outcome,
    }
}

/// A connected device as a save found it in its turn.
struct Found {
    device: Arc<DeviceHandle>,
    profile: Arc<Profile>,
    feed: Feed,
    /// The preset last recalled on it.
    recalled: Option<String>,
}

/// Every connected device that has been seen, as it is this moment, in the daemon's device order; a
/// refusal when the writer of one is busy.
fn find_devices(daemon: &Daemon) -> Result<Vec<Found>, Box<Response>> {
    let mut found = Vec::new();
    for device in daemon.devices() {
        let feed = device.feed.borrow().clone();
        let (true, Some(profile)) = (feed.connected, feed.profile.clone()) else {
            continue;
        };
        if *device.writer.busy().borrow() {
            let why = words::still_applying(&device.name);
            return Err(Box::new(refuse(why, Reason::Busy)));
        }
        let recalled = device.writer.recalled().borrow().clone();
        found.push(Found {
            device,
            profile,
            feed,
            recalled,
        });
    }
    Ok(found)
}

/// The part of every device of `found`, in that order; a refusal when one was unread. A tone is
/// named by the presets that fit the device, and the fits not made yet are made first, a second or
/// so each.
async fn capture_devices(
    config: &Config,
    found: &[Found],
) -> Result<Vec<DevicePart>, Box<Response>> {
    let mut parts = Vec::new();
    for Found {
        device,
        profile,
        feed,
        recalled,
    } in found
    {
        let fitting = fitting_of(config, profile);
        if let Some(eq) = profile.eq.as_ref() {
            crate::recall::warm(eq, &fitting).await;
        }
        let part = scene::capture(
            profile,
            &device.udid,
            &device.name,
            &fitting,
            recalled.as_deref(),
            |id| raw_of(&feed.readings, id),
        );
        match part {
            Ok(part) => parts.push(part),
            Err(unread) => {
                let why = words::still_reading(&device.name, profile, &unread.what);
                return Err(Box::new(refuse(why, Reason::Busy)));
            }
        }
    }
    Ok(parts)
}

/// The presets that fit `profile`'s tone control: its built-ins and the saved ones that fit.
pub(super) fn fitting_of(config: &Config, profile: &svolder_profiles::Profile) -> Vec<Preset> {
    config
        .fitting_presets(profile)
        .into_iter()
        .map(|(preset, _)| preset)
        .collect()
}

/// Whether `device` is connected and has been seen: the only kind whose part a scene saves or
/// recalls.
pub(super) fn usable(device: &Arc<DeviceHandle>) -> bool {
    let feed = device.feed.borrow();
    feed.connected && feed.profile.is_some()
}
