// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The configured devices as requests: the `device_config` family ([`DeviceConfigOp`]).
//!
//! Placement rule: everything of this family lives here. [`Daemon`] routes
//! `Request::DeviceConfig` to it in one line of `handle_from`; the web and MCP reach it through
//! `Fleet::request` only.
//!
//! While the daemon runs it is the one writer of the `[[device]]` blocks and of
//! `default_device`. Each write goes through [`Daemon::edit_then_reload`]: the core's writer
//! edits the file the daemon reads, under the file's lock, and the daemon reloads it, so the
//! actors follow the file. A changed passphrase or profile reaches the running actor on its
//! link; a removed device has its actor stopped; a renamed one is stopped and started under its
//! new name. The answer is the configured devices as the daemon holds them after the write. A
//! reload that outlasts the write's wait goes on after the answer, so a device just added may
//! not be among `devices` yet.
//!
//! Every answer also lists the profiles a device can be pinned to ([`offered_profiles`]). A
//! write is judged against that same list, read the same way, so an editor never offers a
//! profile a write refuses, and no write takes one the list leaves out.
//!
//! An op names its device by configured name or by whole unit id, neither case-sensitive. The
//! core's writer finds the device and writes it under the file's one lock
//! ([`Config::patch_device`] and its siblings), against the file as it is then and not against
//! the daemon's snapshot: a hand edit made since the last reload is neither lost nor needed to
//! be reloaded first, and two writers at once, the CLI's among them, take turns. Every refusal
//! reaches the socket through [`ConfigWriteError::answer`].
//!
//! A device's profile is also the scale its volume is read on, so the volume cap and the climb are
//! judged by it. The socket (the CLI and the TUI) pins a device to any listed profile. Every other
//! way in ([`Daemon::device_config_from`]) pins no device not heard since the daemon started, and
//! one that has advertised a product with a profile of its own only to a profile for that product,
//! or to a base profile that reads the volume as the device's own does ([`judge_pin`]). The
//! judgement is part of the edit, under the file's lock, and goes by the unit id of the block that
//! is written, never by the name the op gives; the refusal is [`ConfigError::OtherProduct`], or
//! [`ConfigError::Unheard`] for a device not heard since then.

use std::collections::BTreeMap;
use std::path::Path;
use std::sync::Mutex;

use futures::StreamExt;
use svolder_ipc::config::DeviceConfig;
use svolder_ipc::{
    Config, ConfigError, ConfiguredDevice, DeviceConfigOp, PassphraseKind, ProfileChoice, Response,
};
use svolder_profiles::{Registry, roles};
use svolder_proto::UnitId;

use super::{ConfigEdit, ConfigWriteError, Daemon, note_narrowed};
use crate::locks::locked;
use crate::writer::Origin;

/// What a refused write calls itself: `Saving devices is off: …`.
const WHAT: &str = "devices";

/// The product id and firmware build units have advertised.
type Products = BTreeMap<UnitId, (u16, u16)>;

/// What each unit last advertised to an actor of this daemon, kept when a write stops the actor: a
/// device removed and added again is still the product it was. Only configured units that were
/// heard are in it.
#[derive(Default)]
pub(super) struct Advertised(Mutex<Products>);

impl Daemon {
    /// Answer one `device_config` op of `origin`'s: [`Daemon::device_config`], with the pin of any
    /// front end but the socket's judged against the device it is written to ([`judge_pin`]).
    pub(super) async fn device_config_from(&self, origin: Origin, op: DeviceConfigOp) -> Response {
        self.keep_advertised();
        let pins = matches!(
            op,
            DeviceConfigOp::Add {
                profile: Some(_),
                ..
            } | DeviceConfigOp::Update {
                profile: Some(Some(_)),
                ..
            }
        );
        let products = match pins && origin != Origin::Socket {
            true => Some(self.products().await),
            false => None,
        };
        self.answer_op(op, products).await
    }

    /// Keep what every running actor has heard its device advertise.
    fn keep_advertised(&self) {
        for handle in self.devices() {
            let firmware = handle.feed.borrow().firmware;
            if let (Ok(unit), Some(firmware)) = (handle.udid.parse(), firmware) {
                let product = locked(&handle.info).product_id;
                locked(&self.advertised.0).insert(unit, (product, firmware));
            }
        }
    }

    /// The product every unit is known by: what it advertised to this daemon, else what the adapter
    /// holds of it, which starts no scan. A unit in neither has not been heard since the daemon
    /// started.
    async fn products(&self) -> Products {
        let mut products = locked(&self.advertised.0).clone();
        if let Ok(mut held) = self.transport.held().await {
            while let Some(advert) = held.next().await {
                products
                    .entry(advert.unit_id())
                    .or_insert((advert.manufacturer.product_id, advert.firmware_build()));
            }
        }
        products
    }

    /// Answer one `device_config` op, with no judgement of whether a pin is one for the device.
    pub(super) async fn device_config(&self, op: DeviceConfigOp) -> Response {
        self.answer_op(op, None).await
    }

    /// Answer one `device_config` op, a pin judged against `products` where they are given.
    async fn answer_op(&self, op: DeviceConfigOp, products: Option<Products>) -> Response {
        let profiles = self.profiles_dir.clone();
        let edit: ConfigEdit = match op {
            DeviceConfigOp::List => return self.configured_devices().await,
            DeviceConfigOp::Add {
                unit,
                name,
                profile,
                passphrase,
            } => Box::new(move |path| {
                if let Some(profile) = &profile {
                    let registry = known_profile(&profiles, profile)?;
                    if let Some(products) = &products {
                        judge_pin(&registry, products, &unit, profile)?;
                    }
                }
                let device = DeviceConfig {
                    name,
                    udid: unit,
                    profile,
                    // Left empty, the writer leaves the key out, which reads `auto`.
                    passphrase: passphrase.unwrap_or_default(),
                    inputs: Default::default(),
                };
                Config::add_device(path, &device).map(|narrowed| {
                    note_narrowed(path, narrowed, "a passphrase");
                })
            }),
            DeviceConfigOp::Update {
                device,
                name,
                profile,
                passphrase,
            } => Box::new(move |path| {
                let pinned = profile.as_ref().and_then(Option::as_deref);
                let registry = pinned
                    .map(|profile| known_profile(&profiles, profile))
                    .transpose()?;
                Config::patch_device(path, &device, |current| {
                    // The pin the device has already is no change.
                    if let (Some(registry), Some(products), Some(pinned)) =
                        (&registry, &products, pinned)
                        && current.profile.as_deref() != Some(pinned)
                    {
                        judge_pin(registry, products, &current.udid, pinned)?;
                    }
                    let mut next = current.clone();
                    if let Some(name) = name {
                        next.name = name;
                    }
                    if let Some(profile) = &profile {
                        next.profile.clone_from(profile);
                    }
                    if let Some(passphrase) = passphrase {
                        next.passphrase = passphrase;
                    }
                    Ok(next)
                })
                .map(|narrowed| note_narrowed(path, narrowed, "a passphrase"))
            }),
            DeviceConfigOp::Remove { device } => {
                Box::new(move |path| Config::remove_selected_device(path, &device))
            }
            DeviceConfigOp::SetDefault { device } => {
                Box::new(move |path| Config::default_to_device(path, &device))
            }
            DeviceConfigOp::ClearDefault => {
                Box::new(move |path| Config::set_default_device(path, None))
            }
        };
        match self.write_devices(edit).await {
            Ok(()) => self.configured_devices().await,
            Err(why) => why.answer(),
        }
    }

    /// Make `edit` and reload, once the file is known to be writable; a daemon that is stopping
    /// refuses in `edit_then_reload`, as it does every configuration write.
    async fn write_devices(&self, edit: ConfigEdit) -> Result<(), ConfigWriteError> {
        self.config_for_write(WHAT).await?;
        self.edit_then_reload(edit).await
    }

    /// The configured devices as the snapshot names them, each with where its link stands, and
    /// the profiles a write takes now. Profiles that cannot be read are an empty list, as every
    /// pin is refused then.
    async fn configured_devices(&self) -> Response {
        let dir = self.profiles_dir.clone();
        let profiles = tokio::task::spawn_blocking(move || offered_profiles(&dir))
            .await
            .ok()
            .and_then(Result::ok)
            .unwrap_or_default();
        let config = self.config_snapshot();
        let running = self.devices();
        let devices = config
            .devices
            .iter()
            .map(|device| {
                let actor = running
                    .iter()
                    .find(|handle| handle.name.eq_ignore_ascii_case(&device.name));
                let connected =
                    actor.is_some_and(|handle| crate::locks::locked(&handle.info).connected);
                ConfiguredDevice {
                    unit: device.udid.clone(),
                    name: device.name.clone(),
                    profile: device.profile.clone(),
                    passphrase: PassphraseKind::of(&device.passphrase),
                    default: config
                        .default_device
                        .as_deref()
                        .is_some_and(|name| name.eq_ignore_ascii_case(&device.name)),
                    connected,
                    not_connected_since_ms: actor
                        .filter(|_| !connected)
                        .and_then(|handle| handle.lost_at_ms()),
                }
            })
            .collect();
        Response::DeviceConfig { devices, profiles }
    }
}

/// Every profile a device can be pinned to: those the registry would know after a reload now, the
/// built-in ones and the user's in `dir`, read now, so a profile file added since the last reload
/// counts.
fn registry_now(dir: &Path) -> Result<Registry, ConfigError> {
    Registry::with_user_dir(dir)
        .map_err(|why| ConfigError::Parse(format!("{}: {why}", dir.display())))
}

/// The profiles of [`registry_now`] by ascending name, as an answer's `profiles` lists them. A
/// profile's `display` is given where it says more than the name.
fn offered_profiles(dir: &Path) -> Result<Vec<ProfileChoice>, ConfigError> {
    let registry = registry_now(dir)?;
    Ok(registry
        .names()
        .into_iter()
        .filter_map(|name| Some((name, registry.get(name)?)))
        .map(|(name, profile)| ProfileChoice {
            name: name.to_string(),
            display: Some(profile.display.clone()).filter(|display| display != name),
            base: profile.product_id.is_none(),
        })
        .collect())
}

/// The profiles as [`offered_profiles`] lists them, or the refusal of a `profile` that is not among
/// them.
fn known_profile(dir: &Path, profile: &str) -> Result<Registry, ConfigError> {
    let registry = registry_now(dir)?;
    match registry.get(profile).is_some() {
        true => Ok(registry),
        false => Err(ConfigError::Parse(format!(
            "no profile is named {profile:?}"
        ))),
    }
}

/// Refuse `profile` when it is not one for the device whose unit id is `unit`, the unit of the very
/// block that is written.
///
/// The device is the product `products` knows its unit by. A profile fits when it names that
/// product, or names none and has the volume of the product's own profile
/// ([`roles::same_volume`]). A device not heard since the daemon started takes none, since nothing
/// says what it is; a product with no profile of its own takes any.
fn judge_pin(
    registry: &Registry,
    products: &Products,
    unit: &str,
    profile: &str,
) -> Result<(), ConfigError> {
    let heard = unit.parse().ok().and_then(|unit| products.get(&unit));
    let Some(&(product, firmware)) = heard else {
        return Err(ConfigError::Unheard(format!(
            "svolder has not heard this device since it started, so it cannot tell whether the \
             profile {profile:?} is one for it. Switch the device on near this computer, wait until \
             svolder finds it, then pick the profile again"
        )));
    };
    let (Some(own), Some(asked)) = (registry.select(product, firmware), registry.get(profile))
    else {
        return Ok(());
    };
    let fits = match asked.product_id {
        Some(named) => named == product,
        None => roles::same_volume(own, asked),
    };
    match fits {
        true => Ok(()),
        false => Err(ConfigError::OtherProduct(format!(
            "this device is a {}, and the profile {:?} is not one for it: its volume could be read \
             on the wrong scale. Only svolder in a terminal can pin a device to such a profile",
            registry.product_name(product).unwrap_or(&own.display),
            asked.name,
        ))),
    }
}

#[cfg(test)]
mod tests;
