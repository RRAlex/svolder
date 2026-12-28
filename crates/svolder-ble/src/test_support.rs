// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Shared fixtures for the crate's own unit tests.

use std::sync::Arc;
use std::time::Duration;

use svolder_profiles::{Profile, Registry};
use svolder_proto::{Passphrase, UnitId};

use crate::fake::FakeTransport;

/// A hex string of pairs of digits into the bytes it spells.
pub(crate) fn hex(s: &str) -> Vec<u8> {
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap())
        .collect()
}

/// A unit id out of its sixteen hex digits.
pub(crate) fn unit(text: &str) -> UnitId {
    text.parse().expect("a valid unit id")
}

/// The built-in profile `name`.
pub(crate) fn builtin(name: &str) -> Profile {
    Registry::builtin().unwrap().get(name).unwrap().clone()
}

/// The fake device of `profile`, on firmware 3, which takes `code`.
pub(crate) fn fake_of(profile: &Profile, code: Passphrase) -> Arc<FakeTransport> {
    let unit = unit("0102030405060708");
    Arc::new(FakeTransport::from_profile(profile, unit, 3, code))
}

/// A private `dbus-daemon` with nothing on it, ended with the test.
struct PrivateBus {
    daemon: std::process::Child,
    socket: std::path::PathBuf,
}

impl Drop for PrivateBus {
    fn drop(&mut self) {
        let _ = self.daemon.kill();
        let _ = self.daemon.wait();
        let _ = std::fs::remove_file(&self.socket);
    }
}

/// Whether this process is the one a test runs in with a private bus for its system bus. In the
/// test's own process it is not: the test `name` is run again in a process that has one, and its
/// verdict is this one's. The machine's system bus, and the Bluetooth behind it, are never
/// reached. A host without `dbus-daemon` skips the test, saying so.
pub(crate) fn on_a_private_bus(name: &str) -> bool {
    const SOCKET: &str = "svolder-ble-bus-";
    const SYSTEM_BUS: &str = "DBUS_SYSTEM_BUS_ADDRESS";
    if std::env::var(SYSTEM_BUS).is_ok_and(|address| address.contains(SOCKET)) {
        return true;
    }
    // One socket a test: two tests of one process run side by side, each on its own bus.
    static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let nth = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let socket = std::env::temp_dir().join(format!("{SOCKET}{}-{nth}", std::process::id()));
    let address = format!("unix:path={}", socket.display());
    let daemon = std::process::Command::new("dbus-daemon")
        .args(["--session", "--nofork", "--nopidfile", "--address"])
        .arg(&address)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn();
    let daemon = match daemon {
        Ok(daemon) => daemon,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            eprintln!("skipped: dbus-daemon is not installed, so there is no private bus");
            return false;
        }
        Err(e) => panic!("dbus-daemon did not start: {e}"),
    };
    let bus = PrivateBus { daemon, socket };
    let deadline = std::time::Instant::now() + Duration::from_secs(10);
    while std::os::unix::net::UnixStream::connect(&bus.socket).is_err() {
        assert!(std::time::Instant::now() < deadline, "no private bus");
        std::thread::sleep(Duration::from_millis(10));
    }
    let ran = std::process::Command::new(std::env::current_exe().expect("this test binary"))
        .args(["--exact", name, "--nocapture"])
        .env(SYSTEM_BUS, &address)
        .status()
        .expect("the test binary runs again");
    assert!(ran.success(), "the test failed on its private bus");
    false
}
