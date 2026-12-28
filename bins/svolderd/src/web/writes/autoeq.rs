// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! AutoEq from the page: search the index, preview a measurement for a side, import it as a
//! preset and upload a file as one. Each is the daemon's `auto_eq` request ([`AutoEqOp`]), sent
//! through the fleet as the socket would send it, and the route answers once: `search` with
//! the groups, `upload` and `import` with the saved preset (`{"name", "filters", "skipped"}`),
//! `preview` with the preview ([`svolder_ipc::AutoEqPreview`]). `preview` and `import` are jobs in
//! the daemon, each followed to its end ([`super::jobs`]).
//!
//! Every route is a signed-in writer's, search included: a guest never makes the daemon reach the
//! internet. A guest is refused 401, a page with `[web] writes` off 403. The body is the op's own
//! keys; the side of the EQ is `"target": {"side": "device", "device": NAME}` or
//! `{"side": "computer"}`, and the measurements are the `variant` objects a search answered.
//!
//! A refusal is `{"error": words, "reason": word}` under the status `router::status_of` gives it. A
//! body that is not what a route takes is a 400. A body over [`BODY_MAX`] is a 413 (the upload's
//! own cap is [`UPLOAD_BODY_MAX`], applied by the router).

use std::time::Duration;

use axum::Router;
use axum::extract::State;
use axum::response::IntoResponse;
use axum::routing::post;
use hyper::HeaderMap;
use svolder_ipc::{AutoEqOp, Event, Request, Response as Answer};

use super::jobs::Jobs;
use super::{at_most, op_of, writer};
use crate::web::Web;
use crate::web::router::{Answered, refusal};

/// The longest body a route but the upload reads: a query, two measurements and a name.
const BODY_MAX: usize = 8 * 1024;

/// The longest body the upload route reads, in bytes: the file's 64 KiB of text with its JSON
/// escapes. The daemon refuses the text itself past 64 KiB.
pub(crate) const UPLOAD_BODY_MAX: usize = 128 * 1024;

/// The path whose body may be [`UPLOAD_BODY_MAX`].
pub(crate) const UPLOAD_PATH: &str = "/api/v1/autoeq/upload";

/// AutoEq's jobs. The longest wait is the index (60 s, when the job must load it), two downloads
/// of 20 s and the fits, with room.
const JOBS: Jobs = Jobs {
    follow: Request::AutoEq {
        op: AutoEqOp::Follow,
    },
    cancel: |job| Request::AutoEq {
        op: AutoEqOp::Cancel { job },
    },
    event: |event| match event {
        Event::AutoEq(event) => Some(event),
        _ => None,
    },
    wait: Duration::from_secs(150),
    too_long: "the AutoEq job took too long and was cancelled",
};

/// The AutoEq routes.
pub(super) fn routes() -> Router<Web> {
    Router::new()
        .route("/api/v1/autoeq/search", post(search))
        .route("/api/v1/autoeq/preview", post(preview))
        .route("/api/v1/autoeq/import", post(import))
        .route(UPLOAD_PATH, post(upload))
        .layer(axum::extract::DefaultBodyLimit::max(UPLOAD_BODY_MAX))
}

/// Search the index.
async fn search(State(web): State<Web>, headers: HeaderMap, body: axum::body::Bytes) -> Answered {
    writer(&web, &headers)?;
    at_most(&body, BODY_MAX)?;
    let op = op_of("search", None, &body)?;
    match web.fleet.request(Request::AutoEq { op }).await {
        Answer::AutoEqSearch(found) => Ok(axum::Json(*found).into_response()),
        other => Err(refusal(other)),
    }
}

/// Preview a measurement for a side.
async fn preview(State(web): State<Web>, headers: HeaderMap, body: axum::body::Bytes) -> Answered {
    writer(&web, &headers)?;
    at_most(&body, BODY_MAX)?;
    let op = op_of("preview", None, &body)?;
    let shown = JOBS.run(&web, Request::AutoEq { op }).await?;
    Ok(axum::Json(shown).into_response())
}

/// Import a measurement as a preset.
async fn import(State(web): State<Web>, headers: HeaderMap, body: axum::body::Bytes) -> Answered {
    writer(&web, &headers)?;
    at_most(&body, BODY_MAX)?;
    let op = op_of("import", None, &body)?;
    let saved = JOBS.run(&web, Request::AutoEq { op }).await?;
    web.fleet_changed.send_modify(|turn| *turn += 1);
    Ok(axum::Json(saved).into_response())
}

/// Save uploaded text as a preset.
async fn upload(State(web): State<Web>, headers: HeaderMap, body: axum::body::Bytes) -> Answered {
    writer(&web, &headers)?;
    at_most(&body, UPLOAD_BODY_MAX)?;
    let op = op_of("upload", None, &body)?;
    match web.fleet.request(Request::AutoEq { op }).await {
        Answer::AutoEqSaved(saved) => {
            web.fleet_changed.send_modify(|turn| *turn += 1);
            Ok(axum::Json(saved).into_response())
        }
        other => Err(refusal(other)),
    }
}

#[cfg(test)]
mod tests;
