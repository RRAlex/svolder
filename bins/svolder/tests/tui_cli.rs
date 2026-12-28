// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! `svolder tui` outside a terminal: the only `tui` invocation an integration test can make,
//! since a piped stdout is never a TTY.

mod common;

use common::TempDir;

#[test]
fn tui_without_a_terminal_exits_one() {
    let home = TempDir::new("tui-cli-test");
    let scratch = home.path();
    let out = common::sealed(scratch)
        .env("SVOLDER_TRANSPORT", "fake")
        .env("SVOLDER_SOCKET", scratch.join("no-daemon.sock"))
        .arg("tui")
        .output()
        .expect("binary runs");
    assert_eq!(out.status.code(), Some(1));
    let err = String::from_utf8_lossy(&out.stderr);
    assert!(err.contains("the TUI needs a terminal"), "{err}");
    // Every user-facing failure carries the step that follows it, this one included.
    assert!(err.contains("svolder --help"), "{err}");
}

/// `svolder tui --join <dead socket>` outside a terminal leaves with the terminal's failure and
/// makes neither the socket nor its `.lock`.
#[test]
fn joining_a_dead_socket_outside_a_terminal_creates_no_socket_or_lock() {
    let home = TempDir::new("tui-join-test");
    let scratch = home.path();
    let dead = scratch.join("none.sock");
    let out = common::sealed(scratch)
        .env("SVOLDER_TRANSPORT", "fake")
        .envs(common::NOWHERE)
        .env("SVOLDER_SOCKET", scratch.join("no-daemon.sock"))
        .args(["tui", "--join"])
        .arg(&dead)
        .output()
        .expect("binary runs");
    assert_eq!(out.status.code(), Some(1));
    assert!(!dead.exists(), "the socket was made");
    assert!(
        !scratch.join("none.sock.lock").exists(),
        "the lock was made"
    );
}

/// `--host` and `--web` belong to the demo: without `--demo` they are refused before anything
/// starts, naming the flag that is missing.
#[test]
fn host_and_web_without_demo_are_refused() {
    let home = TempDir::new("tui-demo-flags-test");
    let scratch = home.path();
    for flag in ["--host", "--web"] {
        let out = common::sealed(scratch)
            .env("SVOLDER_TRANSPORT", "fake")
            .env("SVOLDER_SOCKET", scratch.join("no-daemon.sock"))
            .args(["tui", flag])
            .output()
            .expect("binary runs");
        assert_eq!(out.status.code(), Some(1), "{flag}");
        let err = String::from_utf8_lossy(&out.stderr);
        assert!(err.contains("--demo"), "{flag}: {err}");
        assert!(err.contains(flag), "{flag}: {err}");
    }
}
