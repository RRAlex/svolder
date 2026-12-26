// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Building the transport the daemon talks through: a real BlueZ adapter, the stand-in for one
//! where Bluetooth cannot be reached, or the in-process fake the tests drive.

use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use futures::future::BoxFuture;
use svolder_ble::{AbsentTransport, BleError, BluezPresence, FakeTransport, Transport};
use svolder_profiles::Registry;

/// The longest the daemon's start waits for Bluetooth. The transport opens before the socket is
/// bound, and a front end that started the daemon gives it two seconds to answer, so a Bluetooth
/// that takes longer is taken up afterwards.
const FIRST_LOOK: Duration = Duration::from_secs(1);

/// What opening an adapter does about a Bluetooth service that is not running.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IfOff {
    /// The system bus starts it, and says in the system's journal when it does not come up.
    Start,
    /// It is left off, and the opening fails.
    Leave,
}

/// Opens the adapter a configuration names, `None` for the first one there is.
pub type Opener = Box<
    dyn for<'a> Fn(
            Option<&'a str>,
            &'a Registry,
            IfOff,
        ) -> BoxFuture<'a, Result<Arc<dyn Transport>, String>>
        + Send
        + Sync,
>;

/// [`make`] for the transport named `name`, asked again each time the daemon looks for its
/// adapter.
pub fn opener(name: String) -> Opener {
    let bluez = Arc::new(BluezPresence::default());
    Box::new(move |adapter, registry, if_off| {
        let (name, bluez) = (name.clone(), Arc::clone(&bluez));
        Box::pin(async move {
            if name == "ble" && if_off == IfOff::Leave {
                running(&bluez).await?;
            }
            make(&name, adapter, registry).await
        })
    })
}

/// Nothing when the Bluetooth service is running, else why it cannot be, in words.
async fn running(bluez: &BluezPresence) -> Result<(), String> {
    if kernel_has_none(Path::new("/sys")) {
        return Err(NO_ADAPTER.to_string());
    }
    match bluez.is_running().await {
        Ok(true) => Ok(()),
        Ok(false) => Err("the Bluetooth service is not running".to_string()),
        Err(e) => Err(words(e)),
    }
}

/// What a computer whose kernel knows no Bluetooth is said to lack.
const NO_ADAPTER: &str = "this computer has no Bluetooth adapter";

/// A Bluetooth that could not be opened, in the words that follow "Bluetooth cannot be reached".
fn words(e: BleError) -> String {
    match e {
        BleError::Adapter(why) | BleError::Connection(why) => why,
        other => other.to_string(),
    }
}

/// Build the transport named by `--transport`. `fake` is the in-process device the CLI's
/// `--transport fake` also builds, from the same `SVOLDER_FAKE_*` environment
/// ([`FakeTransport::transport_from_env`]), and with `SVOLDER_FAKE_MORE` several; `ble` is a
/// real adapter via BlueZ, with `adapter` naming the controller.
pub async fn make(
    name: &str,
    adapter: Option<&str>,
    registry: &Registry,
) -> Result<Arc<dyn Transport>, String> {
    match name {
        "fake" => FakeTransport::transport_from_env(registry),
        "ble" if kernel_has_none(Path::new("/sys")) => Err(NO_ADAPTER.to_string()),
        "ble" => svolder_ble::BluezTransport::new(adapter)
            .await
            .map(|t| Arc::new(t) as Arc<dyn Transport>)
            .map_err(words),
        other => Err(format!("unknown transport {other:?}; use `fake` or `ble`")),
    }
}

/// Whether the kernel, whose files are under `sys`, knows no Bluetooth at all. That is the
/// condition BlueZ's own service starts on: without it the system bus would try to start BlueZ,
/// wait for it, and log that it did not come.
fn kernel_has_none(sys: &Path) -> bool {
    sys.is_dir() && !sys.join("class/bluetooth").is_dir()
}

/// What `opening` ends with, or a failure in words when that takes longer than `bound`.
pub async fn within(
    bound: Duration,
    opening: impl Future<Output = Result<Arc<dyn Transport>, String>>,
) -> Result<Arc<dyn Transport>, String> {
    tokio::time::timeout(bound, opening)
        .await
        .unwrap_or_else(|_| Err("it did not answer in time".to_string()))
}

/// The transport a daemon starts on.
pub struct Made {
    /// The transport named, or the stand-in for it.
    pub transport: Arc<dyn Transport>,
    /// Why Bluetooth could not be reached, when `transport` is the stand-in.
    pub missing: Option<String>,
}

/// [`make`] for a daemon that starts without Bluetooth rather than not at all: where `ble`
/// cannot be opened, or not within [`FIRST_LOOK`], the transport is the stand-in that answers
/// with the reason. An unknown name and a fake that cannot be set up are errors still.
pub async fn make_or_absent(
    name: &str,
    adapter: Option<&str>,
    registry: &Registry,
) -> Result<Made, String> {
    let made = |transport| Made {
        transport,
        missing: None,
    };
    if name != "ble" {
        return make(name, adapter, registry).await.map(made);
    }
    match within(FIRST_LOOK, make(name, adapter, registry)).await {
        Ok(transport) => Ok(made(transport)),
        Err(why) => Ok(Made {
            transport: Arc::new(AbsentTransport::new(why.clone())),
            missing: Some(why),
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn an_unknown_transport_name_is_refused() {
        let registry = Registry::builtin().unwrap();
        let err = make("carrier-pigeon", None, &registry)
            .await
            .err()
            .expect("an unknown transport name is refused");
        assert!(err.contains("carrier-pigeon"), "got {err}");
        let still = make_or_absent("carrier-pigeon", None, &registry).await;
        assert_eq!(still.err(), Some(err), "a start on it is refused too");
    }

    /// A kernel with no Bluetooth is told by its files, and one whose files are not there to read
    /// is not judged.
    #[test]
    fn a_kernel_without_bluetooth_is_told_by_its_files() {
        let sys = std::env::temp_dir().join(format!("svolderd-sys-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&sys);
        assert!(!kernel_has_none(&sys));
        std::fs::create_dir_all(sys.join("class")).unwrap();
        assert!(kernel_has_none(&sys));
        std::fs::create_dir_all(sys.join("class/bluetooth")).unwrap();
        assert!(!kernel_has_none(&sys));
        let _ = std::fs::remove_dir_all(&sys);
    }
}
