// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! A verb whose reader has gone (`svolder watch --json | head -1`) ends as it would have, with
//! no panic, and `watch` stops.

mod common;

use std::io::Read;
use std::process::Stdio;
use std::time::{Duration, Instant};

use common::TempDir;

/// Run the binary over the fake device in a home of its own, its standard output (and, with
/// `both`, its standard error) a pipe nobody reads any more. Gives the exit code and what it
/// said on standard error.
fn unread(args: &[&str], both: bool) -> (Option<i32>, String) {
    let home = TempDir::new("closed-pipe");
    let (reader, writer) = std::io::pipe().expect("a pipe");
    drop(reader);
    let mut command = common::sealed(home.path());
    command
        .env("SVOLDER_TRANSPORT", "fake")
        .env("SVOLDER_SOCKET", home.join("no-daemon.sock"))
        .args(args)
        .stdin(Stdio::null())
        .stderr(match both {
            true => Stdio::from(writer.try_clone().expect("the same pipe")),
            false => Stdio::piped(),
        })
        .stdout(writer);
    let mut child = command.spawn().expect("binary runs");
    // The command still holds the pipe's write end.
    drop(command);
    let deadline = Instant::now() + Duration::from_secs(30);
    let status = loop {
        if let Some(status) = child.try_wait().expect("the child is ours") {
            break status;
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            panic!("{args:?} did not end with its reader gone");
        }
        std::thread::sleep(Duration::from_millis(20));
    };
    let mut said = String::new();
    if let Some(mut stderr) = child.stderr.take() {
        stderr.read_to_string(&mut said).expect("its words");
    }
    (status.code(), said)
}

#[test]
fn a_listing_verb_ends_quietly_when_its_reader_is_gone() {
    for args in [&["scan"][..], &["inspect"], &["help", "env"]] {
        let (code, said) = unread(args, false);
        assert!(!said.contains("panicked"), "{args:?}: {said}");
        assert_eq!(code, Some(0), "{args:?}: {said}");
    }
}

#[test]
fn a_failure_keeps_its_code_when_nobody_reads_the_words() {
    let (code, _) = unread(&["get", "no-such-key"], true);
    assert_eq!(code, Some(1));
}

#[test]
fn watch_stops_when_its_reader_is_gone() {
    for args in [&["watch"][..], &["watch", "--json"]] {
        let (code, said) = unread(args, false);
        assert!(!said.contains("panicked"), "{args:?}: {said}");
        assert_eq!(code, Some(0), "{args:?}: {said}");
    }
}
