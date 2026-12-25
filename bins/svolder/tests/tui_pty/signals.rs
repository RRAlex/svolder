// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The signals that end the real binary (`kill`, and the hangup of a closed window or a dropped
//! ssh session): each front end that has the terminal listens for them, gives the terminal back
//! and leaves as Ctrl-C does ([`Tui::finish`]).

use std::time::Duration;

use crate::harness::*;
use crate::tap::*;

/// The terminal of the cases.
const SMALL: (u16, u16) = (80, 24);

/// `svolder tui`, with no daemon: a signal ends its loop.
#[test]
#[ignore = "runs the real binary in a pty: make tui-harness"]
fn a_signal_ends_the_tui_and_gives_the_terminal_back() {
    for signal in [libc::SIGTERM, libc::SIGHUP] {
        let tui = Tui::start_plain(SMALL.0, SMALL.1, Responder::None, "");
        tui.wait_ready();
        tui.signal(signal);
        tui.finish();
    }
}

/// `svolder setup`, at its first step.
#[test]
#[ignore = "runs the real binary in a pty: make tui-harness"]
fn a_signal_ends_setup_and_gives_the_terminal_back() {
    for signal in [libc::SIGTERM, libc::SIGHUP] {
        let tui = Tui::run_program(
            SMALL.0,
            SMALL.1,
            &crate::common::svolder_with_daemon(),
            &["setup"],
        );
        tui.wait_for("the key line", WAIT, |s| {
            s.alternate_screen() && s.contents().contains("q quit")
        });
        tui.signal(signal);
        tui.finish();
    }
}

/// The demo, which has its daemon and its directory to put away after the TUI. A closed window hangs
/// it up twice, the kernel's signal and then the shell's: every signal that follows the first,
/// whenever it comes, leaves the end as it is.
#[test]
#[ignore = "runs the real binary in a pty: make tui-harness"]
fn signals_end_the_demo_and_leave_nothing_behind() {
    for signal in [libc::SIGTERM, libc::SIGHUP, libc::SIGHUP] {
        let mut tui = Tui::start(SMALL.0, SMALL.1, Responder::None);
        tui.wait_ready();
        tui.signal(signal);
        while tui.wait_exit_for(Duration::from_millis(1)).is_none() {
            tui.signal(signal);
        }
        tui.finish();
    }
}
