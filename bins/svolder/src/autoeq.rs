// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What a front end asks of the daemon's AutoEq service: search the index, import a measurement
//! as a preset.
//!
//! The daemon is the one process that reaches AutoEq's repository (see `docs/design/autoeq.md`);
//! this binary links no HTTP client. Each call here opens a connection of its own and ends in the
//! daemon's answer or its refusal in words. `search` is a plain request, `import` a job
//! ([`crate::daemon_job`]).

use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use svolder_ipc::{
    AutoEqOp, AutoEqSaved, AutoEqSearch, AutoEqTarget, AutoEqVariant, Event, IpcError, Request,
    Response,
};

use crate::commands::interrupts::Presses;
pub(crate) use crate::daemon_job::Refused;
use crate::daemon_job::{Family, ask};

/// The longest a search waits: the daemon may be loading the index, which takes up to 60 s.
pub(crate) const SEARCH_WAIT: Duration = Duration::from_secs(90);

/// The daemon's AutoEq service.
static AUTOEQ: Family = Family {
    name: "auto_eq",
    purpose: "use AutoEq",
    cancel: |job| Request::AutoEq {
        op: AutoEqOp::Cancel { job },
    },
    follow: Request::AutoEq {
        op: AutoEqOp::Follow,
    },
    event: |event| match event {
        Event::AutoEq(event) => Some(event),
        _ => None,
    },
    // The index, two downloads of 20 s and the fit, with room.
    job_wait: Duration::from_secs(150),
    not_opened: "the daemon did not open the AutoEq stream",
    ended: "the daemon's AutoEq stream ended",
    interrupted: "interrupted; the import is cancelled",
    too_long: "the AutoEq job took too long and was cancelled",
};

/// What is said where there is no daemon to ask: the one process that reaches AutoEq.
pub(crate) const NEEDS_DAEMON: &str = "AutoEq needs svolderd, which fetches it";

/// Search the index on the daemon at `socket` for `query`; `refresh` fetches the index again
/// whatever the age of its copy.
pub(crate) async fn search(
    socket: &Path,
    query: &str,
    refresh: bool,
) -> Result<AutoEqSearch, Refused> {
    search_answer(ask(socket, search_op(query, refresh), SEARCH_WAIT).await)
}

/// The op that searches for `query`.
pub(crate) fn search_op(query: &str, refresh: bool) -> Request {
    Request::AutoEq {
        op: AutoEqOp::Search {
            query: query.to_string(),
            refresh,
        },
    }
}

/// The search answer in a reply to [`search_op`], or the daemon's refusal.
pub(crate) fn search_answer(reply: Result<Response, IpcError>) -> Result<AutoEqSearch, Refused> {
    match reply {
        Ok(Response::AutoEqSearch(found)) => Ok(*found),
        other => Err(AUTOEQ.refused(other)),
    }
}

/// Download `variant`'s correction and save it as an imported preset for `target`; `name` is the
/// preset's name (the headphone's own, shortened, when `None`), and `force` writes over the
/// user's preset of that name. Waits for the daemon's job to end.
///
/// `interrupt` is the presses of a signal the caller counts (the CLI's Ctrl-C): one cancels the
/// job on the daemon, once, and the call ends as refused, so nothing is saved after the user left.
pub(crate) async fn import(
    socket: &Path,
    variant: AutoEqVariant,
    name: Option<String>,
    force: bool,
    target: AutoEqTarget,
    interrupt: Option<Arc<Presses>>,
) -> Result<AutoEqSaved, Refused> {
    let op = AutoEqOp::Import {
        variant: Box::new(variant),
        name,
        force,
        target,
    };
    let payload = AUTOEQ
        .job(socket, Request::AutoEq { op }, interrupt, &mut |_| {})
        .await?;
    serde_json::from_value(payload)
        .map_err(|e| Refused::broken(format!("the daemon's answer is not a saved preset: {e}")))
}

#[cfg(test)]
mod tests;
