// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What the commands of the computer's sound stages share: finding the daemon that serves the
//! computer EQ, the refusals where none does, what `show` says without one, and the printing.
//!
//! Each command gives its own sentences as a [`Stage`]; the requests, the values and their lines
//! stay with it.

use std::path::{Path, PathBuf};
use std::process::ExitCode;

use svolder_host::eq::{EqView, HostEqSettings, HostEqState};
use svolder_ipc::{CODE_COMPUTER_UNAVAILABLE, Config, HostEqOp, Request, Response};

use super::host_eq::{eq_op, eq_view};
use crate::backend::{ASK_WAIT, Globals, asks_a_daemon, launch};
use crate::reach::ask_once;
use crate::recovery::{Failure, Kind};

/// What a verb prints: the lines for standard output, then the lines for standard error (which
/// the command prefixes with `svolder: `).
#[derive(Debug, Default, PartialEq)]
pub(super) struct Answer {
    pub(super) out: Vec<String>,
    pub(super) err: Vec<String>,
}

impl Answer {
    /// `view` for `show`: its `lines`, or with `--json` the view as the daemon sends it.
    pub(super) fn shown<V: serde::Serialize>(
        view: &V,
        json: bool,
        lines: impl FnOnce(&V) -> Vec<String>,
    ) -> Answer {
        Answer {
            out: match json {
                true => vec![serde_json::to_string(view).unwrap_or_default()],
                false => lines(view),
            },
            err: Vec::new(),
        }
    }

    /// What a verb says after the daemon took it: its lines, then the note the daemon left.
    pub(super) fn said(mut err: Vec<String>, note: Option<&String>) -> Answer {
        err.extend(note.map(|note| format!("note: {note}")));
        Answer {
            out: Vec::new(),
            err,
        }
    }

    /// Print it, for a verb that worked.
    pub(super) fn print(&self) -> ExitCode {
        self.out.iter().for_each(|line| println!("{line}"));
        self.err
            .iter()
            .for_each(|line| eprintln!("svolder: {line}"));
        ExitCode::SUCCESS
    }
}

/// One stage's own sentences.
pub(super) struct Stage {
    /// What its lines call it: `crossfeed`.
    pub(super) name: &'static str,
    /// What a sentence calls it: `the crossfeed`.
    pub(super) called: &'static str,
    /// The start of the refusal of a verb with no daemon: `crossfeed needs svolderd`.
    pub(super) needs: &'static str,
    /// Why `show` has only the saved settings when the daemon did not answer in time.
    pub(super) silent: &'static str,
    /// Why `show` has only the saved settings when no daemon runs.
    pub(super) no_daemon: &'static str,
}

impl Stage {
    /// The refusal of a verb that has no daemon to go to.
    pub(super) fn refused(&self, absent: Absent) -> Failure {
        absent.refusal(format!("{}, and none serves the computer EQ", self.needs))
    }

    /// The refusal of a daemon that is too old to serve the stage.
    pub(super) fn too_old(&self) -> Failure {
        Failure::of(
            Kind::DaemonTooOld,
            format!("the daemon does not serve {}", self.called),
        )
    }

    /// Send the daemon on `socket` the change `op`, and what `pick` finds in the computer EQ it
    /// shows after it.
    pub(super) async fn change<T>(
        &self,
        socket: &Path,
        op: HostEqOp,
        pick: impl FnOnce(EqView) -> Option<T>,
    ) -> Result<T, Failure> {
        eq_op(socket, op).await?;
        eq_view(socket).await.and_then(pick).ok_or_else(|| {
            Failure::of(
                Kind::DaemonError,
                format!("the daemon did not show {} after the change", self.called),
            )
        })
    }

    /// `show` with no daemon to ask: what `shown` makes of the saved settings, given the switch
    /// and why only they can be shown. A daemon with no computer EQ plays none of it, so the
    /// switch is off; with none that answers whether the stage plays is unknown, and the first
    /// line says so beside what the state file holds (`saved_on`).
    pub(super) fn saved(
        &self,
        absent: Absent,
        saved_on: bool,
        json: bool,
        shown: impl FnOnce(bool, &str) -> Answer,
    ) -> Answer {
        let why = match absent {
            Absent::NoComputer => return shown(false, HOST_IS_OFF),
            Absent::Silent => self.silent,
            Absent::NoDaemon => self.no_daemon,
        };
        let mut answer = shown(saved_on, why);
        if !json {
            answer.out[0] = format!(
                "{}: unknown: {why} (the saved state says {})",
                self.name,
                on_word(saved_on)
            );
        }
        answer
    }

    /// The first line `show` prints: whether the stage is on, and why that is only the saved
    /// settings' word when it is.
    pub(super) fn state_line(&self, on: bool, why: Option<&String>) -> String {
        let state = format!("{}: {}", self.name, on_word(on));
        match why {
            Some(why) => format!("{state}: {why}"),
            None => state,
        }
    }
}

/// Why `show` has only the saved settings when a daemon answers with no computer EQ.
pub(super) const HOST_IS_OFF: &str = "the daemon's host audio is off";

/// Why there is no daemon serving the computer EQ.
#[derive(Clone, Copy)]
pub(super) enum Absent {
    /// A daemon answers on the socket but shows no computer EQ (its host is off).
    NoComputer,
    /// A daemon is on the socket but did not answer the question in time.
    Silent,
    /// No daemon answers, or none was asked.
    NoDaemon,
}

impl Absent {
    /// The refusal of a verb that goes through the daemon; `needs` is said when none runs.
    pub(super) fn refusal(self, needs: impl Into<String>) -> Failure {
        match self {
            Absent::NoComputer => Failure::new(
                CODE_COMPUTER_UNAVAILABLE,
                "the daemon serves no computer EQ (host audio is off for it)",
                "Restart it without SVOLDER_HOST=off, then try again",
            ),
            Absent::Silent => Failure::of(Kind::DaemonError, "the daemon did not answer in time"),
            Absent::NoDaemon => Failure::needs_a_daemon(needs),
        }
    }
}

/// The socket of the daemon that serves the computer EQ and the EQ it shows, or why there is
/// none. Nothing is started to find it.
pub(super) async fn reach(
    g: &Globals<'_>,
    config: Option<&Config>,
) -> Result<(PathBuf, Box<EqView>), Absent> {
    let config = config
        .filter(|_| asks_a_daemon(g.transport))
        .ok_or(Absent::NoDaemon)?;
    let socket = launch::probe(g, config).await.ok_or(Absent::NoDaemon)?;
    match host_eq(&socket).await {
        Some(Some(eq)) => Ok((socket, Box::new(eq))),
        Some(None) => Err(Absent::NoComputer),
        None => Err(Absent::Silent),
    }
}

/// The computer EQ the daemon on `socket` shows: `Some(None)` when it answers and shows none,
/// `None` when it does not answer in time.
pub(super) async fn host_eq(socket: &Path) -> Option<Option<EqView>> {
    match ask_once(socket, Request::Host, ASK_WAIT).await? {
        Response::Host(view) => Some(view.eq),
        _ => Some(None),
    }
}

/// The configuration a command goes by: one that cannot be read ends a verb, while `show` goes
/// on without it to the saved settings.
pub(super) fn config_for<'a>(
    config: Result<&'a Config, &str>,
    show: bool,
) -> Result<Option<&'a Config>, Failure> {
    match config {
        Ok(config) => Ok(Some(config)),
        Err(_) if show => Ok(None),
        Err(why) => Err(Failure::of(Kind::ConfigUnreadable, why)),
    }
}

/// The settings in effect at the state file `path` (the state's, else the ones kept before any
/// state existed, see [`HostEqSettings::effective`]) and the state itself. Settings that cannot
/// be read are said on standard error.
pub(super) fn saved_at(path: &Path) -> (HostEqSettings, Option<HostEqState>) {
    let state = HostEqState::load(path).ok().flatten();
    if let Some(why) = HostEqSettings::unreadable(path) {
        eprintln!("svolder: ignoring the kept computer EQ settings: {why}");
    }
    (HostEqSettings::effective(path), state)
}

/// A refusal of a value the command line got wrong.
pub(super) fn usage(what: impl Into<String>, next: impl Into<String>) -> Failure {
    Failure::new(Kind::Usage.code(), what, next)
}

/// The number in `value`, which may end in its `unit` (`37%`, `700Hz`), when it is a finite one
/// that is not negative; else the refusal in svolder's words.
pub(super) fn number(value: &str, unit: &str, what: &str, hint: &str) -> Result<f64, Failure> {
    let trimmed = value.trim();
    let digits = match trimmed.len().checked_sub(unit.len()) {
        Some(at) if trimmed.is_char_boundary(at) && trimmed[at..].eq_ignore_ascii_case(unit) => {
            &trimmed[..at]
        }
        _ => trimmed,
    };
    match digits.trim().parse::<f64>() {
        Ok(number) if number.is_finite() && number >= 0.0 => Ok(number),
        _ => Err(usage(
            format!("{value} is not {what}"),
            format!("Give {hint}"),
        )),
    }
}

/// `on` or `off`.
pub(super) fn on_word(on: bool) -> &'static str {
    match on {
        true => "on",
        false => "off",
    }
}

#[cfg(test)]
pub(super) mod test_support;
