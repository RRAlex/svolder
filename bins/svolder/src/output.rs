// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! `print!`, `println!`, `eprint!` and `eprintln!` for this binary, which a reader that has gone
//! does not end.
//!
//! `svolder eq list | head -1` closes the pipe while the verb is still printing. The standard
//! macros panic then; these drop what nobody will read, so the verb ends as it would have and
//! releases what it holds. A verb that prints until told otherwise asks [`stdout_gone`]. Any
//! other failure to write panics, as the standard macros do.
//!
//! The module is declared first, so every module after it gets these in place of the standard
//! ones. A test build prints through the standard ones, which the test harness captures.

use std::fmt::Arguments;
use std::io::{ErrorKind, Write};
use std::sync::atomic::{AtomicBool, Ordering};

static STDOUT_GONE: AtomicBool = AtomicBool::new(false);

/// Whether a write to standard output has found its reader gone.
pub(crate) fn stdout_gone() -> bool {
    STDOUT_GONE.load(Ordering::Relaxed)
}

/// Write to standard output, noting a reader that has gone.
#[cfg_attr(test, allow(dead_code))]
pub(crate) fn out(args: Arguments<'_>) {
    if let Err(e) = std::io::stdout().write_fmt(args) {
        if e.kind() != ErrorKind::BrokenPipe {
            panic!("failed printing to stdout: {e}");
        }
        STDOUT_GONE.store(true, Ordering::Relaxed);
    }
}

/// Write to standard error.
#[cfg_attr(test, allow(dead_code))]
pub(crate) fn err(args: Arguments<'_>) {
    if let Err(e) = std::io::stderr().write_fmt(args)
        && e.kind() != ErrorKind::BrokenPipe
    {
        panic!("failed printing to stderr: {e}");
    }
}

/// `text`, which somebody else may have written, as it may go to a terminal: on one line, with a
/// space where a line ends or a tab stands, and without its other control characters, which a
/// terminal acts on rather than shows.
pub(crate) fn printable(text: &str) -> String {
    let mut shown = String::with_capacity(text.len());
    for c in text.chars() {
        match c.is_control() {
            false => shown.push(c),
            true if c.is_whitespace() && !shown.ends_with(' ') => shown.push(' '),
            true => {}
        }
    }
    shown
}

#[cfg(not(test))]
macro_rules! print {
    ($($arg:tt)*) => {
        $crate::output::out(format_args!($($arg)*))
    };
}

#[cfg(not(test))]
macro_rules! println {
    () => {
        $crate::output::out(format_args!("\n"))
    };
    ($($arg:tt)*) => {
        $crate::output::out(format_args!("{}\n", format_args!($($arg)*)))
    };
}

#[cfg(not(test))]
macro_rules! eprint {
    ($($arg:tt)*) => {
        $crate::output::err(format_args!($($arg)*))
    };
}

#[cfg(not(test))]
macro_rules! eprintln {
    () => {
        $crate::output::err(format_args!("\n"))
    };
    ($($arg:tt)*) => {
        $crate::output::err(format_args!("{}\n", format_args!($($arg)*)))
    };
}
