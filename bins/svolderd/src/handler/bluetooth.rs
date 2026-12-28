// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Taking Bluetooth up in a daemon that started without it.
//!
//! Such a daemon runs on a stand-in that answers whatever needs the radio with the reason
//! ([`AbsentTransport`]). It is swapped for a real transport by whoever finds one first: the look
//! `main` repeats, a changed `adapter`, or a walk. Every swap is made under the lock on the adapter
//! asked for, so Bluetooth is taken up once, and on the adapter asked for last.

use std::sync::Arc;
use std::time::Duration;

use svolder_ble::{AbsentTransport, Transport};
use svolder_ipc::no_bluetooth;
use svolder_profiles::Registry;
use tokio::time::Instant;

use super::Daemon;
use super::adapter::{AdapterSwitch, LOOK_BOUND};
use crate::device::DeviceHandle;
use crate::locks::read;
use crate::log;
use crate::transport::{IfOff, within};

/// One look for the adapter `wanted` names, given up on after [`LOOK_BOUND`]. It starts no Bluetooth
/// service that is off: the daemon's start has had the system bus try that, and each try that fails
/// is said in the system's journal.
async fn look(
    switch: &AdapterSwitch,
    wanted: Option<&str>,
    registry: &Registry,
) -> Result<Arc<dyn Transport>, String> {
    within(LOOK_BOUND, (switch.open)(wanted, registry, IfOff::Leave)).await
}

/// How long after a look that found nothing the next one is made, `since` being the time from the
/// first of them. An adapter still coming up as the daemon starts is taken up soon: in the first
/// minute no wait is longer than the 5 s after which the unit starts a daemon that ended again. A
/// computer that has none after that is asked rarely.
const fn until_next_look(since: Duration) -> Duration {
    Duration::from_secs(match since.as_secs() {
        0 => 1,
        1..5 => 2,
        5..60 => 5,
        _ => 10,
    })
}

impl Daemon {
    /// Take Bluetooth up once it is there, in a daemon that started without it: looked for at once,
    /// since a slow one may have come meanwhile, and then again and again
    /// ([`until_next_look`]). A daemon that has it is done at once.
    pub(crate) async fn wait_for_bluetooth(&self) {
        let started = Instant::now();
        while !self.take_up_bluetooth().await {
            tokio::time::sleep(until_next_look(started.elapsed())).await;
        }
    }

    /// Look for Bluetooth once when the daemon runs without it, and take it up when it is there:
    /// every device connects through it, with no restart. True once real Bluetooth is in place,
    /// and then this does nothing.
    ///
    /// The look holds no lock, so a reload never waits for it. When `adapter` changed meanwhile,
    /// what the look found is let go and the next one asks for the new adapter.
    pub(crate) async fn take_up_bluetooth(&self) -> bool {
        let Some(switch) = self.adapter_switch.get() else {
            return true;
        };
        let wanted = {
            let current = switch.current.lock().await;
            if self.transport.missing().is_none() {
                return true;
            }
            current.clone()
        };
        let registry = Arc::clone(&read(&self.registry));
        let found = look(switch, wanted.as_deref(), &registry).await;
        let current = switch.current.lock().await;
        if self.transport.missing().is_none() {
            return true;
        }
        if *current != wanted {
            return false;
        }
        match found {
            Ok(next) => {
                self.start_on(switch, next).await;
                true
            }
            Err(why) => {
                log::debug(&format!("{}; looking again", no_bluetooth(&why)));
                self.stay_without(switch, why);
                false
            }
        }
    }

    /// [`Daemon::adapter_to`] while there is no Bluetooth: `wanted` is the adapter looked for from
    /// now on, `current` being the one looked for until now, and one that changed is looked for at
    /// once. A reload that left it as it was asks nothing: the look `main` repeats does.
    pub(super) async fn look_for_adapter(
        &self,
        switch: &AdapterSwitch,
        current: &mut Option<String>,
        wanted: Option<&str>,
        registry: &Registry,
    ) {
        if current.as_deref() == wanted {
            return;
        }
        *current = wanted.map(str::to_string);
        match look(switch, wanted, registry).await {
            Ok(next) => self.start_on(switch, next).await,
            Err(why) => {
                log::warn(&format!(
                    "adapter {}: {why}; svolderd keeps looking for it",
                    wanted.unwrap_or("(the first)")
                ));
                self.stay_without(switch, why);
            }
        }
    }

    /// Run on `next`, the Bluetooth just found.
    async fn start_on(&self, switch: &AdapterSwitch, next: Arc<dyn Transport>) {
        log::info(&match next.adapter() {
            Some(name) => {
                format!("Bluetooth is there, on {name}: every device connects through it")
            }
            None => "Bluetooth is there: every device connects through it".to_string(),
        });
        self.move_to(switch, next).await;
    }

    /// Go on without Bluetooth, for the reason `why`, which the devices are listed with.
    fn stay_without(&self, switch: &AdapterSwitch, why: String) {
        if self.transport.missing().as_ref() != Some(&why) {
            switch.switch.swap(Arc::new(AbsentTransport::new(why)));
        }
    }

    /// `device`'s row for the front ends: what its actor last left, and why it is out of reach
    /// while the daemon runs without Bluetooth.
    pub(crate) fn row_of(&self, device: &DeviceHandle) -> svolder_ipc::DeviceInfo {
        svolder_ipc::DeviceInfo {
            unreachable: self.transport.missing(),
            ..device.describe()
        }
    }
}

#[cfg(test)]
mod tests;
