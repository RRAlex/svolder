// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The configured devices from the page: list them as an editor needs them, add one, edit one
//! (name, profile, passphrase, each optional), remove one and make one the default. Each is the
//! daemon's `device_config` request ([`DeviceConfigOp`]), sent through the fleet as the socket
//! would send it, and answers `{"devices": [...], "profiles": [...], "config_changed": ...}`: the
//! configured devices after it; the profiles a device can be pinned to, each `{"name"}` with its
//! `display` where the profile names a product and `"base": true` where it describes none of its
//! own; and the daemon's words saying `config.toml` changed since its last reload (a hand edit it
//! has not taken), or `null`. A write also tells every open page the fleet changed.
//!
//! Only a signed-in writer reaches any of them, the list included: a guest is refused 401, a
//! page with `[web] writes` off 403. A passphrase travels in a request's body only, and no
//! answer carries one. A device is named in the path by its configured name or its unit id.
//!
//! A refusal is `{"error": words, "reason": word}` with the daemon's words and its reason, under
//! the status `router::status_of` gives it. A body that is not what a route takes is a 400 with no
//! reason. A body over [`BODY_MAX`] is the framework's own 413, plain text and not `{"error"}`: the
//! page cannot send one.

use axum::Router;
use axum::extract::{Path, State};
use axum::response::IntoResponse;
use axum::routing::{get, post};
use hyper::HeaderMap;
use svolder_ipc::{DeviceConfigOp, Request, Response as Answer};

use super::{op_of, writer};
use crate::web::Web;
use crate::web::router::{Answered, refusal};

/// The longest body a device route reads, in bytes: a unit, a name, a profile and a passphrase
/// are a few hundred at most, and the body is read before the write gate is judged.
const BODY_MAX: usize = 4096;

/// The configured devices' routes.
pub(super) fn routes() -> Router<Web> {
    Router::new()
        .route("/api/v1/devices", get(list).post(add))
        .route("/api/v1/devices/{device}/edit", post(edit))
        .route("/api/v1/devices/{device}/remove", post(remove))
        .route("/api/v1/devices/{device}/default", post(make_default))
        .layer(axum::extract::DefaultBodyLimit::max(BODY_MAX))
}

/// The daemon's answer to `op` as the page's: the devices, or the refusal with its reason
/// ([`refusal`]).
async fn answer(web: &Web, op: DeviceConfigOp) -> Answered {
    let wrote = !matches!(op, DeviceConfigOp::List);
    match web.fleet.request(Request::DeviceConfig { op }).await {
        Answer::DeviceConfig { devices, profiles } => {
            if wrote {
                web.fleet_changed.send_modify(|turn| *turn += 1);
            }
            let config_changed = web.fleet.config_changed_words().await;
            Ok(axum::Json(serde_json::json!({
                "devices": devices,
                "profiles": profiles,
                "config_changed": config_changed,
            }))
            .into_response())
        }
        other => Err(refusal(other)),
    }
}

/// Answer the op of `kind` the request asks for, for a viewer who may write.
async fn run(
    web: &Web,
    headers: &HeaderMap,
    kind: &str,
    device: Option<String>,
    body: &[u8],
) -> Answered {
    writer(web, headers)?;
    answer(web, op_of(kind, device, body)?).await
}

/// The configured devices, for an editor.
async fn list(State(web): State<Web>, headers: HeaderMap) -> Answered {
    run(&web, &headers, "list", None, &[]).await
}

/// Configure a new device: `unit`, `name`, and `profile` and `passphrase` where they say
/// something.
async fn add(State(web): State<Web>, headers: HeaderMap, body: axum::body::Bytes) -> Answered {
    run(&web, &headers, "add", None, &body).await
}

/// Change a device: `name`, `profile` (`null` takes the pin off) and `passphrase`, each only
/// when the body carries it.
async fn edit(
    State(web): State<Web>,
    headers: HeaderMap,
    Path(device): Path<String>,
    body: axum::body::Bytes,
) -> Answered {
    run(&web, &headers, "update", Some(device), &body).await
}

/// Take a device out of the configuration.
async fn remove(
    State(web): State<Web>,
    headers: HeaderMap,
    Path(device): Path<String>,
) -> Answered {
    run(&web, &headers, "remove", Some(device), &[]).await
}

/// Make a device the default.
async fn make_default(
    State(web): State<Web>,
    headers: HeaderMap,
    Path(device): Path<String>,
) -> Answered {
    run(&web, &headers, "set_default", Some(device), &[]).await
}

#[cfg(test)]
mod tests;
