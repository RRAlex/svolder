// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Which Bluetooth adapter the daemon runs on: a reload, a hand edit of the file or a walk moves
//! every device to another one while the daemon runs.

use std::sync::Arc;
use std::time::Duration;

use svolder_ble::Transport;
use svolder_ipc::Config;
use svolder_profiles::Registry;

use super::{Daemon, config_write};
use crate::device::Command;
use crate::locks::read;
use crate::log;

/// What a reload needs to move the daemon to another adapter.
pub(super) struct AdapterSwitch {
    /// What the actors and the scanner hold, pointed at the adapter in use.
    pub(super) switch: Arc<svolder_ble::SwitchableTransport>,
    /// Opens the next one.
    pub(super) open: crate::transport::Opener,
    /// Whether the command line named the adapter, which the file then cannot change.
    pub(super) pinned: bool,
    /// The adapter as it was last asked for: `None` for the first one.
    pub(super) current: tokio::sync::Mutex<Option<String>>,
}

/// The longest a reload waits for Bluetooth to say where the address of the adapter in use is
/// now: shorter than a configuration write waits for its reload, so that a Bluetooth that answers
/// nothing holds back neither that answer nor the rest of the file.
pub(super) const LOOK_BOUND: Duration = Duration::from_secs(3);

impl Daemon {
    /// Let a reload move the daemon to another adapter: `switch` is what every actor and the
    /// scanner hold, `open` what opens the next one, `pinned` whether the
    /// command line named the adapter (so the file's `adapter` is not the daemon's to follow),
    /// and `adapter` the one it runs on now.
    pub fn with_adapter_switch(
        self,
        switch: Arc<svolder_ble::SwitchableTransport>,
        open: crate::transport::Opener,
        pinned: bool,
        adapter: Option<String>,
    ) -> Self {
        let _ = self.adapter_switch.set(AdapterSwitch {
            switch,
            open,
            pinned,
            current: tokio::sync::Mutex::new(adapter),
        });
        self
    }

    /// Follow a changed `adapter` of the configuration: build the transport it names, point
    /// everything at it, and have every device connect again through it. A daemon whose command
    /// line names the adapter goes by that name and not by the file's. An address is looked up
    /// each time, so a dongle that came back under another `hciN` is followed there; one that did
    /// not change is waited for no longer than [`LOOK_BOUND`]. Nothing happens when the adapter
    /// did not change, or when the one named cannot be opened (said in the log; the daemon stays
    /// on the adapter it has and tries again at the next reload). A daemon that runs without
    /// Bluetooth looks for the adapter named instead ([`Daemon::look_for_adapter`]).
    pub(crate) async fn adapter_to(&self, wanted: Option<&str>, registry: &Registry) {
        let Some(switch) = self.adapter_switch.get() else {
            return;
        };
        let mut current = switch.current.lock().await;
        let pinned = switch.pinned.then(|| current.clone());
        let wanted = pinned.as_ref().map_or(wanted, |named| named.as_deref());
        if self.transport.missing().is_some() {
            return self
                .look_for_adapter(switch, &mut current, wanted, registry)
                .await;
        }
        let unchanged = current.as_deref() == wanted;
        if unchanged && !wanted.is_some_and(|a| svolder_ble::adapters::is_address(a.trim())) {
            return;
        }
        let opening = (switch.open)(wanted, registry, crate::transport::IfOff::Start);
        let opened = match unchanged {
            true => tokio::time::timeout(LOOK_BOUND, opening)
                .await
                .unwrap_or_else(|_| {
                    Err(format!(
                        "Bluetooth did not say within {} s which adapter has the address",
                        LOOK_BOUND.as_secs()
                    ))
                }),
            false => opening.await,
        };
        let next = match opened {
            Ok(next) => next,
            Err(why) => {
                log::warn(&format!(
                    "adapter {}: {why}; staying on the one in use",
                    wanted.unwrap_or("(the first)")
                ));
                return;
            }
        };
        *current = wanted.map(str::to_string);
        // The same adapter under another spelling (its name, then its address) moves nothing. One
        // that does not name itself is told by what was asked for alone.
        let same = match (self.transport.adapter(), next.adapter()) {
            (Some(had), Some(now)) => had == now,
            _ => unchanged,
        };
        if same {
            return;
        }
        log::info(&format!(
            "adapter changed to {}: every device connects again through it",
            next.adapter().or(wanted).unwrap_or("(the first)")
        ));
        self.move_to(switch, next).await;
    }

    /// Point everything at `next` and have every device connect again through it. Called with the
    /// lock on the adapter asked for held, as every swap is.
    pub(super) async fn move_to(&self, switch: &AdapterSwitch, next: Arc<dyn Transport>) {
        switch.switch.swap(next);
        let devices = self.devices();
        futures::future::join_all(
            devices
                .iter()
                .map(|device| self.ask(device, Command::Reconnect)),
        )
        .await;
    }

    /// The kernel name of the adapter the daemon holds, when its transport has one.
    pub(crate) fn adapter_in_use(&self) -> Option<String> {
        self.transport.adapter().map(str::to_string)
    }

    /// Make `address` the adapter every device connects through: written into the configuration
    /// file as `adapter`, then followed as a reload follows it. A daemon its command line pins
    /// refuses in words, and so does one that is still on another adapter afterwards, or still
    /// without Bluetooth (it could not open the one named), so a walk never goes on over an adapter
    /// it did not reach.
    pub(crate) async fn switch_adapter_to(&self, address: &str, name: &str) -> Result<(), String> {
        if let Some(switch) = self.adapter_switch.get()
            && switch.pinned
        {
            return Err(format!(
                "this daemon is pinned to {} by --adapter or SVOLDER_ADAPTER",
                self.adapter_in_use()
                    .unwrap_or_else(|| "its adapter".into())
            ));
        }
        let wanted = address.to_string();
        self.edit_file(Box::new(move |path| {
            Config::set_adapter(path, Some(&wanted))
        }))
        .await
        .map_err(|e| e.to_string())?;
        // Waited for to its end, unlike after other writes: what the daemon is on is read next.
        self.reload_all().await?;
        // A file that named the adapter already gave the reload nothing to look for.
        if !self.take_up_bluetooth().await {
            let why = self.transport.missing().unwrap_or_default();
            return Err(svolder_ipc::no_bluetooth(&why));
        }
        match self.adapter_in_use() {
            Some(now) if now != name => Err(format!(
                "the daemon stays on {now}: it could not use {name} (see its log)"
            )),
            _ => Ok(()),
        }
    }

    /// Move to the adapter the configuration file names now, when a hand edit changed it: the
    /// file is read once, and only its `adapter` is applied, through [`Daemon::adapter_to`] (the
    /// reload's own step). A file that is gone (after one was read), empty or unreadable leaves the
    /// daemon where it is, as a reload leaves its devices: no defaults load and no adapter moves.
    /// One that does not parse leaves it too, with a warning naming the file and the error. An edit
    /// that left `adapter` as it was asks Bluetooth nothing, and neither does any edit when the
    /// command line names the adapter. Taken one at a time with the reloads, and nothing once the
    /// stop began.
    pub(crate) async fn follow_adapter_edit(&self) {
        let _reloading = self.reloading.lock().await;
        if self.is_stopping() {
            return;
        }
        let path = self.config_path.clone();
        let held = config_write::held_stamp(self);
        let loaded = tokio::task::spawn_blocking(move || {
            if held.is_some() && config_write::gone(&path) {
                return None;
            }
            // An absent or empty file reads as the defaults, which is no edit of `adapter`.
            match std::fs::read_to_string(&path) {
                Ok(text) if !text.trim().is_empty() => {
                    Some(Config::load_from(&path).map_err(|e| format!("{}: {e}", path.display())))
                }
                _ => None,
            }
        })
        .await;
        let config = match loaded {
            Ok(Some(Ok(config))) => config,
            Ok(Some(Err(why))) => {
                log::warn(&format!(
                    "{why}; the adapter is left as it is until the file reads"
                ));
                return;
            }
            _ => return,
        };
        if let Some(switch) = self.adapter_switch.get()
            && (switch.pinned || *switch.current.lock().await == config.adapter)
        {
            return;
        }
        let registry = Arc::clone(&read(&self.registry));
        self.adapter_to(config.adapter.as_deref(), &registry).await;
    }
}
