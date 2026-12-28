// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What `svolder` with no verb does: choose between the interface and the guided first run, or
//! print the summary when nothing is watching.
//!
//! The choice looks at the daemon before it makes it, so a daemon holding devices the file no
//! longer lists is told first and cannot decide it. `main` calls [`front_door`] when the command
//! line names no verb.

use std::io::IsTerminal;
use std::process::ExitCode;

use crate::backend::{self, Globals};
use crate::recovery::{Failure, Kind};
use crate::{monochrome, summary, tui, wizard};
use svolder_ipc::Config;

#[cfg(test)]
mod tests;

/// What `svolder` with no verb does.
///
/// On a terminal it opens the TUI on the configured devices, or on this computer where the
/// configuration says there is none to have (`computer_only`); else the guided first run. Off
/// one — a script, a shell over SSH — it prints the summary [`summary::print`] draws and exits 0,
/// because a program whose output is being read has no business taking the screen or asking a
/// question.
pub(crate) async fn front_door(g: &Globals<'_>) -> Result<ExitCode, Failure> {
    // A verb refuses a `--transport` naming nowhere to run before doing anything; with no verb
    // the refusal has to come first too, or a mistyped transport gets a summary instead.
    backend::known_transport(g.transport)?;
    let config = Config::load().map_err(|e| Failure::of(Kind::ConfigUnreadable, e.to_string()))?;
    backend::print_warnings(&config);
    if !std::io::stdout().is_terminal() {
        let reached = summary::reached(g, &config).await;
        let health = summary::health(g, &config).await;
        summary::print(&config, reached.as_deref(), &health);
        return Ok(ExitCode::SUCCESS);
    }
    match choose_door(
        &config,
        backend::reload_if_stale(g, &config, &Config::path()),
    )
    .await
    {
        Door::Wizard(note) => wizard::setup(g, note).await,
        Door::Tui(note) => Ok(tui::run(
            g,
            tui::TuiOptions {
                no_color: monochrome(false),
                demo: None,
                join: None,
                reloaded: note,
                checked: true,
            },
        )
        .await),
    }
}

/// Where the front door leads on a terminal, with the note the daemon check left.
#[derive(Debug, PartialEq, Eq)]
enum Door {
    /// The setup wizard: nothing is configured, and svolder was not told this computer only.
    Wizard(Option<String>),
    /// The interface.
    Tui(Option<String>),
}

/// Look at the daemon with `probe` first, and only then choose between the wizard and the
/// interface, so a daemon holding devices the file no longer lists is told before the choice
/// and cannot decide it.
async fn choose_door(
    config: &Config,
    probe: impl std::future::Future<Output = Option<String>>,
) -> Door {
    let note = probe.await;
    match config.devices.is_empty() && !config.uses_computer_only() {
        true => Door::Wizard(note),
        false => Door::Tui(note),
    }
}
