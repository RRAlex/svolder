// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Unit tests of the daemon's entry point.

use std::path::Path;

use super::{AlreadyRunning, take_lock};

/// A unit test never resolves the user's own homes, with or without `make test`: every home is
/// under the temporary directory.
#[test]
fn unit_tests_resolve_scratch_homes() {
    let scratch = std::env::temp_dir();
    let homes = [
        svolder_ipc::config::config_home(),
        svolder_ipc::config::state_home(),
        std::path::PathBuf::from(std::env::var_os("XDG_DATA_HOME").expect("a data home")),
        svolder_ipc::config::cache_home(),
        std::path::PathBuf::from(std::env::var_os("XDG_RUNTIME_DIR").expect("a runtime dir")),
    ];
    for home in homes {
        assert!(
            home.starts_with(&scratch),
            "{home:?} is not under {scratch:?}"
        );
    }
    assert!(std::env::var_os("SVOLDER_MCP_TOKEN").is_none());
    assert!(std::env::var_os("SVOLDER_WEB_TOKEN").is_none());
}

/// A fake daemon's AutoEq base is the address nothing listens on whether the transport came as
/// the flag or from the environment variable clap reads, and a configured URL still wins.
#[test]
fn a_fake_daemon_never_defaults_to_the_real_autoeq() {
    use clap::Parser;
    let fake = "http://127.0.0.1:9/results/";
    let by_flag = crate::Args::parse_from(["svolderd", "--transport", "fake"]);
    assert_eq!(by_flag.transport, "fake");
    assert_eq!(
        crate::autoeq_client(&by_flag, None).base(),
        fake,
        "the flag"
    );
    let ble = crate::Args::parse_from(["svolderd", "--transport", "ble"]);
    let real = crate::autoeq_client(&ble, None);
    assert!(
        real.base().starts_with("https://"),
        "a real transport keeps AutoEq's own"
    );
    let url = Some("http://127.0.0.1:1/x/".to_string());
    assert_eq!(
        crate::autoeq_client(&by_flag, url).base(),
        "http://127.0.0.1:1/x/"
    );
    assert_eq!(
        crate::autoeq_client(&by_flag, Some("  ".into())).base(),
        fake,
        "blank"
    );
}

/// A start without Bluetooth is a warning that points to what to do about it; where svolder is used
/// with this computer only there is nothing to do, so it is a plain line.
#[test]
fn a_start_without_bluetooth_is_no_warning_for_this_computer_only() {
    let (warns, line) = crate::without_bluetooth("no adapter", false);
    assert!(
        warns && line.contains("`svolder doctor` says what to do"),
        "{line}"
    );
    let (warns, line) = crate::without_bluetooth("no adapter", true);
    assert!(!warns, "{line}");
    assert!(
        line.contains("no adapter") && !line.contains("doctor"),
        "{line}"
    );
}

/// A directory of one test's own, removed with the value.
struct Scratch(std::path::PathBuf);

impl Scratch {
    fn new(tag: &str) -> Scratch {
        let dir = std::env::temp_dir().join(format!("svolderd-lock-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Scratch(dir)
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// What [`take_lock`] answers for `socket` within a second, or `None` when it has not by then.
fn locked_within_a_second(socket: &Path) -> Option<Result<Option<std::fs::File>, AlreadyRunning>> {
    let (tx, rx) = std::sync::mpsc::channel();
    let socket = socket.to_path_buf();
    std::thread::spawn(move || tx.send(take_lock(&socket)));
    rx.recv_timeout(std::time::Duration::from_secs(1)).ok()
}

/// A lock file of the daemon's own is made for its owner only and holds a second daemon off.
#[test]
fn the_lock_file_is_the_daemons_own_and_taken_once() {
    use std::os::unix::fs::PermissionsExt;
    let dir = Scratch::new("once");
    let socket = dir.0.join("svolder.sock");
    let held = take_lock(&socket)
        .ok()
        .flatten()
        .expect("the lock is taken");
    let lock = dir.0.join("svolder.sock.lock");
    let mode = std::fs::metadata(&lock).unwrap().permissions().mode() & 0o777;
    assert_eq!(mode, 0o600);
    assert!(matches!(take_lock(&socket), Err(AlreadyRunning)));
    drop(held);
    assert!(matches!(take_lock(&socket), Ok(Some(_))));
}

/// A link where the lock file goes is not followed: nothing is made or locked where it leads,
/// and the daemon starts without the lock.
#[test]
fn a_link_in_the_place_of_the_lock_file_is_not_followed() {
    let dir = Scratch::new("link");
    let socket = dir.0.join("svolder.sock");
    let elsewhere = dir.0.join("elsewhere");
    std::os::unix::fs::symlink(&elsewhere, dir.0.join("svolder.sock.lock")).unwrap();
    assert!(matches!(take_lock(&socket), Ok(None)));
    assert!(!elsewhere.exists(), "a file was made where the link leads");
}

/// A pipe where the lock file goes does not hold the start up, and is no lock.
#[test]
fn a_pipe_in_the_place_of_the_lock_file_does_not_hold_the_start_up() {
    let dir = Scratch::new("pipe");
    let socket = dir.0.join("svolder.sock");
    let pipe = dir.0.join("svolder.sock.lock");
    let name = std::ffi::CString::new(pipe.to_str().unwrap()).unwrap();
    // SAFETY: `name` is a C string that outlives the call.
    assert_eq!(unsafe { libc::mkfifo(name.as_ptr(), 0o600) }, 0);
    let answer = locked_within_a_second(&socket).expect("the start goes on");
    assert!(matches!(answer, Ok(None)));
    // With a reader at its other end the pipe opens, and still is no lock.
    let _reader = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(&pipe)
        .unwrap();
    assert!(matches!(take_lock(&socket), Ok(None)));
}
