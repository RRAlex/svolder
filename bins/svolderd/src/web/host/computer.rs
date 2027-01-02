// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The computer's volume, mute, EQ and sound stages from the page. Every route is a `POST` and a
//! write like any other (`writer`: a guest is refused 401, a page with `[web] writes` off 403);
//! the daemon takes it from there and the model carries the result (`HostModel.computer`).
//! docs/usage/web-ui.md has what each stage's route takes, and docs/design/host-control.md the
//! volume's, the mute's and the EQ's.
//!
//! - The daemon holds a stage's values to their ranges and says what it refuses in its words.
//! - `done` is false while a drag goes on and, when absent, true.
//! - A point is counted from 1. With `slot` (1 to 16, the point's slot in the model) it is the one
//!   in that slot, and the number in the path is not looked at.
//!
//! A write answers `{"ok": true}`; 400 for a body that is not what the route takes (422 for the
//! bypass); 409 with the daemon's words when it refused, a crossfeed, speakers or loudness body
//! that names nothing among them; 422 for a value out of its range; 503 `computer controls
//! unavailable: <why>` while the controls cannot be used. A recall of a preset that a connected
//! device plays too answers 409 with a question (`ask`), see [`question`]; the page asks it and
//! sends the recall again with `confirm: true`.

use axum::Router;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use hyper::{HeaderMap, StatusCode};
use serde::Deserialize;
use svolder_host::eq::{HAND, HandRanges, kind_word, parse_kind};
use svolder_ipc::{CODE_COMPUTER_UNAVAILABLE, HostEqOp, Request, Response as Answer, TubeChange};

use super::super::Web;
use super::super::router::{Answered, ask, error, error_with, parse};
use super::super::writes::writer;

/// The most the computer's volume is written to.
const MAX_PCT: i64 = 100;
/// The most slots there are.
const MAX_SLOT: i64 = 16;

/// The computer's routes.
pub(super) fn routes() -> Router<Web> {
    Router::new()
        .route("/api/v1/host/volume", post(volume))
        .route("/api/v1/host/mute", post(mute))
        .route("/api/v1/host/eq", post(mode))
        .route("/api/v1/host/crossfeed", post(crossfeed))
        .route("/api/v1/host/tube", post(tube))
        .route("/api/v1/host/speakers", post(speakers))
        .route("/api/v1/host/loudness", post(loudness))
        .route("/api/v1/host/bypass", post(bypass))
        .route("/api/v1/host/eq/preset", post(preset))
        .route("/api/v1/host/eq/points", post(add))
        .route("/api/v1/host/eq/points/{n}", post(set))
        .route("/api/v1/host/eq/points/{n}/remove", post(remove))
}

/// The question ([`ask`]) of a preset that `devices` play too, under the daemon's words `message`.
fn question(message: String, name: &str, devices: &[String]) -> Response {
    let held = devices.join(" and the ");
    let question =
        format!("{name} is on the {held} too: flatten the {held} and apply on the computer?");
    ask(&message, name, devices, &question)
}

/// What the daemon said of a request: `{"ok": true}`, or its refusal or question.
fn answer(said: Answer) -> Answered {
    Err(match said {
        Answer::Ack => return Ok(axum::Json(serde_json::json!({ "ok": true })).into_response()),
        Answer::Error { code, message, .. } if code == CODE_COMPUTER_UNAVAILABLE => {
            error(StatusCode::SERVICE_UNAVAILABLE, message)
        }
        Answer::Error {
            message, reason, ..
        } => error_with(StatusCode::CONFLICT, message, reason),
        Answer::Ask {
            message,
            name,
            devices,
        } => question(message, &name, &devices),
        _ => error(StatusCode::BAD_GATEWAY, "the daemon gave no answer"),
    })
}

/// A 422 saying what is out of range.
fn out_of_range(why: impl Into<String>) -> Response {
    error(StatusCode::UNPROCESSABLE_ENTITY, why)
}

/// `kind` as the core spells it (`PK`, `LSC` or `HSC`), read as every front end reads it
/// ([`parse_kind`]), or a 422.
fn kind_of(kind: &str) -> Result<String, Response> {
    parse_kind(kind)
        .map(|kind| kind_word(kind).to_string())
        .map_err(|why| out_of_range(why.to_string()))
}

/// The point `n` of the path, counted from 1, or a 422.
fn index_of(n: &str) -> Result<u8, Response> {
    match n.parse::<u8>() {
        Ok(index) if index >= 1 => Ok(index),
        _ => Err(out_of_range("points count from 1")),
    }
}

/// The slot of a request body, which counts from 1 to the most points there are, or a 422.
fn slot_of(slot: Option<i64>) -> Result<Option<u8>, Response> {
    match slot {
        None => Ok(None),
        Some(slot) if (1..=MAX_SLOT).contains(&slot) => Ok(u8::try_from(slot).ok()),
        Some(_) => Err(out_of_range(format!("slots count from 1 to {MAX_SLOT}"))),
    }
}

/// Send `op` to the daemon as an EQ operation.
async fn eq(web: &Web, op: HostEqOp) -> Answered {
    answer(web.fleet.request(Request::HostEq { op }).await)
}

/// What `volume` takes: a level, or, with the reading `from` it was counted from, a step.
#[derive(Deserialize)]
struct Volume {
    pct: i64,
    #[serde(default)]
    from: Option<i64>,
}

/// Set the computer's volume.
async fn volume(State(web): State<Web>, headers: HeaderMap, body: axum::body::Bytes) -> Answered {
    writer(&web, &headers)?;
    let asked = parse::<Volume>(&body)?;
    if !(0..=MAX_PCT).contains(&asked.pct) {
        return Err(out_of_range("the computer's volume goes from 0 to 100 %"));
    }
    let pct = u8::try_from(asked.pct).unwrap_or(100);
    // A lowering is never refused: a step down may name more than any volume read.
    if asked.from.is_some_and(|from| from < 0) {
        return Err(out_of_range("a step counts from a volume that was read"));
    }
    let from = asked.from.map(|from| u8::try_from(from).unwrap_or(u8::MAX));
    answer(web.fleet.request(Request::HostVolume { pct, from }).await)
}

/// What `mute` takes.
#[derive(Deserialize)]
struct Mute {
    muted: bool,
}

/// Mute or unmute the computer.
async fn mute(State(web): State<Web>, headers: HeaderMap, body: axum::body::Bytes) -> Answered {
    writer(&web, &headers)?;
    let Mute { muted } = parse(&body)?;
    answer(web.fleet.request(Request::HostMute { muted }).await)
}

/// What `eq` takes.
#[derive(Deserialize)]
struct Mode {
    on: bool,
}

/// Turn the computer EQ on or off; off keeps the points.
async fn mode(State(web): State<Web>, headers: HeaderMap, body: axum::body::Bytes) -> Answered {
    writer(&web, &headers)?;
    let Mode { on } = parse(&body)?;
    eq(&web, HostEqOp::Mode { on }).await
}

/// What `crossfeed` takes: the fields of `HostEqOp::Crossfeed`.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Crossfeed {
    on: Option<bool>,
    model: Option<String>,
    preset: Option<String>,
    amount_pct: Option<f64>,
    crossover_hz: Option<f64>,
    delay_ms: Option<f64>,
    #[serde(default = "done_by_default")]
    done: bool,
}

/// A change that does not say it goes on is the last of its drag.
fn done_by_default() -> bool {
    true
}

/// Change the computer's crossfeed.
async fn crossfeed(
    State(web): State<Web>,
    headers: HeaderMap,
    body: axum::body::Bytes,
) -> Answered {
    writer(&web, &headers)?;
    let asked = parse::<Crossfeed>(&body)?;
    let op = HostEqOp::Crossfeed {
        on: asked.on,
        model: asked.model,
        preset: asked.preset,
        amount_pct: asked.amount_pct,
        crossover_hz: asked.crossover_hz,
        delay_ms: asked.delay_ms,
        done: asked.done,
    };
    eq(&web, op).await
}

/// Change the computer's tube stage: the body is one `TubeChange`.
async fn tube(State(web): State<Web>, headers: HeaderMap, body: axum::body::Bytes) -> Answered {
    writer(&web, &headers)?;
    let change = parse::<TubeChange>(&body)?;
    eq(&web, HostEqOp::Tube { change }).await
}

/// What `speakers` takes: the fields of `HostEqOp::Speakers`.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Speakers {
    on: Option<bool>,
    set: Option<String>,
    #[serde(default = "done_by_default")]
    done: bool,
}

/// Change the computer's virtual speakers.
async fn speakers(State(web): State<Web>, headers: HeaderMap, body: axum::body::Bytes) -> Answered {
    writer(&web, &headers)?;
    let asked = parse::<Speakers>(&body)?;
    let op = HostEqOp::Speakers {
        on: asked.on,
        set: asked.set,
        done: asked.done,
    };
    eq(&web, op).await
}

/// What `loudness` takes: the fields of `HostEqOp::Loudness`.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Loudness {
    on: Option<bool>,
    strength_pct: Option<f64>,
    reference_pct: Option<f64>,
    reference_now: Option<bool>,
    #[serde(default = "done_by_default")]
    done: bool,
}

/// Change the computer's loudness.
async fn loudness(State(web): State<Web>, headers: HeaderMap, body: axum::body::Bytes) -> Answered {
    writer(&web, &headers)?;
    let asked = parse::<Loudness>(&body)?;
    let op = HostEqOp::Loudness {
        on: asked.on,
        strength_pct: asked.strength_pct,
        reference_pct: asked.reference_pct,
        reference_now: asked.reference_now,
        done: asked.done,
    };
    eq(&web, op).await
}

/// What `bypass` takes: the field of `HostEqOp::Bypass`.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Bypass {
    on: bool,
}

/// Turn the computer's bypass on or off.
async fn bypass(State(web): State<Web>, headers: HeaderMap, body: axum::body::Bytes) -> Answered {
    writer(&web, &headers)?;
    let Bypass { on } = serde_json::from_slice(&body).map_err(|why| {
        error(
            StatusCode::UNPROCESSABLE_ENTITY,
            format!("the body is not what this takes: {why}"),
        )
    })?;
    eq(&web, HostEqOp::Bypass { on }).await
}

/// What `eq/preset` takes.
#[derive(Deserialize)]
struct Preset {
    name: String,
    /// The device name (the URL segment, decoded), whose own built-ins the name is looked up in.
    device: Option<String>,
    #[serde(default)]
    confirm: bool,
}

/// Recall a preset on the computer.
async fn preset(State(web): State<Web>, headers: HeaderMap, body: axum::body::Bytes) -> Answered {
    writer(&web, &headers)?;
    let asked = parse::<Preset>(&body)?;
    let op = HostEqOp::Preset {
        name: asked.name,
        device: asked.device,
        confirm: asked.confirm,
    };
    eq(&web, op).await
}

/// What `eq/points` takes.
#[derive(Deserialize)]
struct Add {
    #[serde(rename = "type")]
    kind: String,
    f: f64,
    g: f64,
    q: f64,
}

/// Add a point.
async fn add(State(web): State<Web>, headers: HeaderMap, body: axum::body::Bytes) -> Answered {
    writer(&web, &headers)?;
    let asked = parse::<Add>(&body)?;
    let kind = kind_of(&asked.kind)?;
    let HandRanges { f, g, q } = HAND;
    for (name, value, (low, high)) in [("f", asked.f, f), ("g", asked.g, g), ("q", asked.q, q)] {
        if !(low..=high).contains(&value) {
            return Err(out_of_range(format!("{name} goes from {low} to {high}")));
        }
    }
    let op = HostEqOp::Add {
        kind,
        f: asked.f,
        g: asked.g,
        q: asked.q,
    };
    eq(&web, op).await
}

/// What `eq/points/{n}` takes: only the fields that changed.
#[derive(Deserialize)]
struct Set {
    #[serde(rename = "type")]
    kind: Option<String>,
    f: Option<f64>,
    g: Option<f64>,
    q: Option<f64>,
    #[serde(default = "done_by_default")]
    done: bool,
    /// The point's slot, which names it whatever place the table lists it in.
    slot: Option<i64>,
}

/// Change a point; `done` false while a drag goes on.
async fn set(
    State(web): State<Web>,
    headers: HeaderMap,
    Path(n): Path<String>,
    body: axum::body::Bytes,
) -> Answered {
    writer(&web, &headers)?;
    let index = index_of(&n)?;
    let asked = parse::<Set>(&body)?;
    let kind = asked.kind.as_deref().map(kind_of).transpose()?;
    let slot = slot_of(asked.slot)?;
    let op = HostEqOp::Set {
        index,
        slot,
        kind,
        f: asked.f,
        g: asked.g,
        q: asked.q,
        done: asked.done,
    };
    eq(&web, op).await
}

/// What `eq/points/{n}/remove` takes: nothing, or the slot.
#[derive(Deserialize)]
struct Remove {
    slot: Option<i64>,
}

/// Remove a point.
async fn remove(
    State(web): State<Web>,
    headers: HeaderMap,
    Path(n): Path<String>,
    body: axum::body::Bytes,
) -> Answered {
    writer(&web, &headers)?;
    let index = index_of(&n)?;
    let slot = match body.is_empty() {
        true => None,
        false => slot_of(parse::<Remove>(&body)?.slot)?,
    };
    eq(&web, HostEqOp::Remove { index, slot }).await
}

#[cfg(test)]
mod tests;
