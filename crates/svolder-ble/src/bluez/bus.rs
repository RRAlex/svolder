// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! One connection to the system bus, on which BlueZ is reached, that closes once nobody uses it.
//!
//! btleplug leaves the task that drives a connection running on the runtime that opened it, for as
//! long as that runtime lasts, and the task keeps the connection open: dropping a [`Manager`] and
//! every adapter of it closes nothing. The bus allows one user a few hundred connections, so a
//! daemon that opens one each time it looks at the adapters would use them all up. A [`Bus`]
//! therefore opens its connection on a small runtime of its own, on a thread of its own, and ends
//! that runtime when the last holder of the [`Bus`] lets go.
//!
//! A connection each, rather than one for the whole process, is on purpose: BlueZ keeps one
//! discovery per connection and adapter, so a look at every adapter beside the daemon's own scan
//! needs one of its own.

use std::sync::Arc;
use std::time::Duration;

use btleplug::api::Manager as _;
use btleplug::platform::{Adapter, Manager};
use tokio::sync::oneshot;

use super::map_btleplug_error;
use crate::error::BleError;

/// How long a connection stays open after its last holder let go: what that holder left running (a
/// scan's stop, a link's release, a signal match taken back) still needs it, and each of those has
/// a bound of its own well inside this.
const LEFTOVERS: Duration = match cfg!(test) {
    true => Duration::from_millis(300),
    false => Duration::from_secs(30),
};

/// A connection to the system bus. Whoever uses an adapter or a peripheral got through it for
/// longer than [`LEFTOVERS`] holds it too.
pub(crate) struct Bus {
    manager: Manager,
    /// Dropped with the last holder, which is what ends the connection's thread.
    _open: oneshot::Sender<()>,
}

impl Bus {
    /// Open a connection.
    pub(crate) async fn open() -> Result<Arc<Bus>, BleError> {
        let failed = |why: String| BleError::Adapter(format!("no Bluetooth connection: {why}"));
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(|e| failed(e.to_string()))?;
        let (opened, manager) = oneshot::channel();
        let (open, closed) = oneshot::channel::<()>();
        std::thread::Builder::new()
            .name("svolder-bluez".into())
            .spawn(move || {
                runtime.block_on(async move {
                    let up = match Manager::new().await {
                        Ok(manager) => opened.send(Ok(manager)).is_ok(),
                        Err(e) => {
                            let _ = opened.send(Err(map_btleplug_error(&e)));
                            false
                        }
                    };
                    if up {
                        let _ = closed.await;
                        tokio::time::sleep(LEFTOVERS).await;
                    }
                });
            })
            .map_err(|e| failed(e.to_string()))?;
        let manager = manager
            .await
            .map_err(|_| failed("its thread ended".into()))??;
        Ok(Arc::new(Bus {
            manager,
            _open: open,
        }))
    }

    /// The adapters BlueZ has.
    pub(crate) async fn adapters(&self) -> Result<Vec<Adapter>, BleError> {
        self.manager
            .adapters()
            .await
            .map_err(|e| map_btleplug_error(&e))
    }
}
