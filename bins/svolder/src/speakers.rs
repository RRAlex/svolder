// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What a front end asks of the daemon's virtual-speakers sets service: list the catalogue, fetch
//! a set, import a file as one, forget one.
//!
//! The daemon is the one process that reaches the sets' sources (this binary links no HTTP
//! client). Each call opens a connection of its own and ends in the daemon's answer or its refusal in
//! words. `catalogue` and `forget` are plain requests, `fetch` and `import` jobs
//! ([`crate::daemon_job`]).

use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use svolder_ipc::{
    Event, Request, Response, SpeakersCatalogue, SpeakersOp, SpeakersProgress, SpeakersRoom,
    SpeakersSaved,
};

use crate::commands::interrupts::Presses;
pub(crate) use crate::daemon_job::Refused;
use crate::daemon_job::{Family, START_WAIT, ask};

/// The daemon's virtual-speakers sets service.
static SETS: Family = Family {
    name: "speakers",
    purpose: "list or fetch virtual speakers' sets",
    cancel: |job| Request::Speakers {
        op: SpeakersOp::Cancel { job },
    },
    follow: Request::Speakers {
        op: SpeakersOp::Follow,
    },
    event: |event| match event {
        Event::Speakers(event) => Some(event),
        _ => None,
    },
    // The download's own limit is 120 s, then the conversion.
    job_wait: Duration::from_secs(180),
    not_opened: "the daemon did not open the sets' job stream",
    ended: "the daemon's sets stream ended",
    interrupted: "interrupted; the job is cancelled",
    too_long: "the job took too long and was cancelled",
};

/// What is said where there is no daemon to ask: the one process that reaches the sets' sources.
pub(crate) const NEEDS_DAEMON: &str = "the sets are fetched and kept by svolderd";

/// A download's size in words: `35 MB`, `1.1 MB`, `640 kB`.
pub(crate) fn size_text(bytes: u64) -> String {
    let mb = bytes as f64 / 1_000_000.0;
    match bytes {
        0 => String::new(),
        b if b < 1_000_000 => format!("{} kB", (b as f64 / 1000.0).round()),
        _ if mb < 10.0 => format!("{mb:.1} MB"),
        _ => format!("{mb:.0} MB"),
    }
}

/// The catalogue's sets, and the ones the person imported, as the daemon at `socket` lists them.
pub(crate) async fn catalogue(socket: &Path) -> Result<SpeakersCatalogue, Refused> {
    let list = Request::Speakers {
        op: SpeakersOp::Catalogue,
    };
    match ask(socket, list, START_WAIT).await {
        Ok(Response::SpeakersCatalogue(found)) => Ok(*found),
        other => Err(SETS.refused(other)),
    }
}

/// Remove the fetched or imported set `id`.
pub(crate) async fn forget(socket: &Path, id: &str) -> Result<(), Refused> {
    let forget = Request::Speakers {
        op: SpeakersOp::Forget { id: id.to_string() },
    };
    match ask(socket, forget, START_WAIT).await {
        Ok(Response::Ack) => Ok(()),
        other => Err(SETS.refused(other)),
    }
}

/// Download the catalogue set `id`, check, convert and keep it. `progress` hears each report of
/// the download. `interrupt` is the presses of a signal the caller counts (the CLI's Ctrl-C):
/// one cancels the job on the daemon and the call ends as refused, so nothing is kept after the
/// person left.
pub(crate) async fn fetch(
    socket: &Path,
    id: &str,
    interrupt: Option<Arc<Presses>>,
    progress: &mut (dyn FnMut(&SpeakersProgress) + Send),
) -> Result<SpeakersSaved, Refused> {
    let op = SpeakersOp::Fetch { id: id.to_string() };
    let mut report = |payload| {
        if let Ok(report) = serde_json::from_value(payload) {
            progress(&report);
        }
    };
    saved(job(socket, op, interrupt, &mut report).await?)
}

/// Convert the file at `path` (on the daemon's machine) and keep it as the person's own set.
pub(crate) async fn import(
    socket: &Path,
    path: &Path,
    label: Option<String>,
    room: Option<SpeakersRoom>,
    interrupt: Option<Arc<Presses>>,
) -> Result<SpeakersSaved, Refused> {
    let op = SpeakersOp::Import {
        path: path.display().to_string(),
        label,
        room,
    };
    saved(job(socket, op, interrupt, &mut |_| {}).await?)
}

/// Run the job `op` is.
async fn job(
    socket: &Path,
    op: SpeakersOp,
    interrupt: Option<Arc<Presses>>,
    progress: &mut (dyn FnMut(serde_json::Value) + Send),
) -> Result<serde_json::Value, Refused> {
    SETS.job(socket, Request::Speakers { op }, interrupt, progress)
        .await
}

fn saved(payload: serde_json::Value) -> Result<SpeakersSaved, Refused> {
    serde_json::from_value(payload)
        .map_err(|e| Refused::broken(format!("the daemon's answer is not a saved set: {e}")))
}

#[cfg(test)]
mod tests;
