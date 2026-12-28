// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The host the tests of `capture` and of its hand-over start a stopped daemon on.

use std::cell::Cell;
use std::ffi::OsString;
use std::path::{Path, PathBuf};

use svolder_ipc::checks::{self, SystemdFacts};

use super::Host;

/// A host that finds no daemon to start and counts the times it was asked for one.
pub(super) struct CountingHost {
    pub(super) asked: Cell<usize>,
    dir: PathBuf,
}

impl CountingHost {
    pub(super) fn new(dir: &Path) -> CountingHost {
        CountingHost {
            asked: Cell::new(0),
            dir: dir.to_path_buf(),
        }
    }
}

impl Host for CountingHost {
    fn units(&self) -> SystemdFacts {
        checks::live::absent()
    }

    fn start_socket(&self) -> Result<(), String> {
        Err("no systemd".to_string())
    }

    fn daemon_binary(&self) -> Option<PathBuf> {
        self.asked.set(self.asked.get() + 1);
        None
    }

    fn log(&self) -> PathBuf {
        self.dir.join("svolderd.log")
    }

    fn daemon_env(&self) -> Vec<(OsString, OsString)> {
        Vec::new()
    }
}
