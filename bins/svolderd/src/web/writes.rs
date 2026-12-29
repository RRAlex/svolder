// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What the page writes: a control, the volume, the end of a climb, Try now and Identify. Every
//! write goes through the device's writer as the web's (`Origin::Web`): the volume judged first
//! by the shared rule with the web's cap ([`Rules::web`]) and sent as a glide, so a raise above
//! three quarters of the range climbs a tenth of the range a second, as Home Assistant's does;
//! every other control newest-wins. A write answers once the writer has, so the part it returns
//! shows the device's echo; one a newer write took the place of answers 204. Only a signed-in
//! viewer writes: a guest is refused 401, a page with `[web] writes` off 403.
//!
//! A write answers a component's JSON with the parts it changed (`parts`, as the model's parts
//! are) and, where the page says something about it, the words of its toast (`toast`).
//!
//! - `autoeq`: AutoEq from the page: search, preview, import and upload, through the daemon.
//! - `config_edit`: what the configuration writes share, the file and the edit then reload.
//! - `device_presets`: a device's own presets from the page: recall a slot, save to one, apply a
//!   built-in setting.
//! - `devices`: the configured devices from the page: list, add, edit, remove, make default.
//! - `hops`: the hops after the DAC from the page: add, edit, remove and move.
//! - `jobs`: a route that starts a job in the daemon and waits for its end.
//! - `presets`: the user's presets from the page: save, rename and delete.
//! - `scenes`: the scenes from the page: the list, save, recall, rename and delete.
//! - `speakers`: virtual speakers' sets from the page: list, fetch, import and forget, through the
//!   daemon.
//! - `tone`: the tone control from the page: the mode, a band, the loudness and a preset's recall.
//! - `walk`: the device walk from the page: start it, answer it, step back, cancel it.

mod autoeq;
mod config_edit;
mod device_presets;
mod devices;
mod hops;
mod jobs;
mod presets;
mod scenes;
mod speakers;
mod tone;
mod walk;

use axum::Router;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use hyper::{HeaderMap, StatusCode};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use svolder_ipc::{
    Reason, Request, Response as Answer, ValueObject, VolumeGesture, VolumeGestures,
};
use svolder_profiles::safety::{self, Rules, Situation};
use svolder_profiles::units::{self, Outside, Refusal};
use svolder_profiles::{Control, ControlKind, roles};

use super::api::{Loaded, access, load_live, load_off_thread};
use super::model::{self, Part};
use super::router::{Answered, bad_body, bare, error, parse, refusal};
use super::view::{self, minus};
use super::{Viewer, Web, viewer};
use crate::device::Command;
use crate::writer::{Glided, Hand, Mode, Options, Outcome};

pub(crate) use autoeq::{UPLOAD_BODY_MAX, UPLOAD_PATH};
pub(crate) use speakers::{
    IMPORT_BODY_MAX, IMPORT_BODY_TIMEOUT, IMPORT_BUSY, IMPORT_PATH, import_permit,
};

/// The writes' routes.
pub(crate) fn routes() -> Router<Web> {
    Router::new()
        .route("/api/v1/devices/{device}/controls/{key}", post(control))
        .route("/api/v1/devices/{device}/volume", post(volume))
        .route("/api/v1/devices/{device}/volume/stop", post(stop))
        .route("/api/v1/devices/{device}/volume/gestures", post(gestures))
        .route("/api/v1/devices/{device}/connect", post(connect))
        .route("/api/v1/devices/{device}/identify", post(identify))
        .merge(tone::routes())
        .merge(autoeq::routes())
        .merge(speakers::routes())
        .merge(device_presets::routes())
        .merge(presets::routes())
        .merge(scenes::routes())
        .merge(hops::routes())
        .merge(devices::routes())
        .merge(walk::routes())
}

/// What a page is told that asks for a press or a touch before the device has reported its volume on
/// the link that is up.
const UNREPORTED: &str =
    "the device has not reported its volume since it connected; try again in a moment";

/// What a page with `[web] writes` off says to a viewer who may read but not write.
pub(crate) const READ_ONLY: &str = "Read-only: [web] writes is off";

/// Whether the request may write: signed in, with `[web] writes` on. A guest is told to sign in
/// (401), a page with writes off that it is read-only (403); no sign-in at all is a 401 with
/// nothing said. Only [`Viewer::Signed`] passes: a guest is inside the `Option` too.
pub(crate) fn writer(web: &Web, headers: &HeaderMap) -> Result<(), Response> {
    match viewer(web, headers) {
        Some(Viewer::Signed) if web.config.writes => Ok(()),
        Some(Viewer::Signed) => Err(error(StatusCode::FORBIDDEN, READ_ONLY)),
        Some(Viewer::Guest) => Err(error(StatusCode::UNAUTHORIZED, "Sign in to change this")),
        None => Err(bare(StatusCode::UNAUTHORIZED)),
    }
}

/// The device `name`, for a request that may write: its row, feed and climb, with no presets
/// and the configuration file not read (a drag streams writes).
pub(crate) fn writable(web: &Web, headers: &HeaderMap, name: &str) -> Result<Loaded, Response> {
    writer(web, headers)?;
    load_live(web, name)
}

/// A 413 for a body of more than `most` bytes.
fn at_most(body: &[u8], most: usize) -> Result<(), Response> {
    match body.len() > most {
        true => Err(error(
            StatusCode::PAYLOAD_TOO_LARGE,
            format!("this request's body is at most {} KiB", most / 1024),
        )),
        false => Ok(()),
    }
}

/// The keys of a body, which is empty or a JSON object, or what the body is not.
fn keys_of(body: &[u8]) -> Result<serde_json::Map<String, serde_json::Value>, &'static str> {
    if body.is_empty() {
        return Ok(serde_json::Map::new());
    }
    match serde_json::from_slice(body) {
        Ok(serde_json::Value::Object(keys)) => Ok(keys),
        Ok(_) => Err("must be a JSON object"),
        Err(_) => Err("is not JSON"),
    }
}

/// The op of `kind` a body asks for: the body's keys as the op's own, under `op` and, for an op on
/// one device, the device the path names. An empty body is an op with no keys. A body that is not
/// what the op takes is a 400 in the words of [`keys_of`] or of the op's own parser, which name the
/// key at fault; the parser of an op that may hold a passphrase quotes no value.
fn op_of<T: DeserializeOwned>(
    kind: &str,
    device: Option<String>,
    body: &[u8],
) -> Result<T, Response> {
    let mut keys = keys_of(body).map_err(|why| bad_body(format!("it {why}")))?;
    keys.insert("op".into(), kind.into());
    if let Some(device) = device {
        keys.insert("device".into(), device.into());
    }
    serde_json::from_value(keys.into()).map_err(bad_body)
}

/// What `controls` takes: a select's value by name, a toggle as a bool, a level as a number in
/// its units (a centred level from its centre) — or a level's raw step.
#[derive(Deserialize)]
struct ControlWrite {
    value: Option<serde_json::Value>,
    raw: Option<i64>,
}

/// Write one control.
async fn control(
    State(web): State<Web>,
    headers: HeaderMap,
    Path((name, key)): Path<(String, String)>,
    body: axum::body::Bytes,
) -> Answered {
    let device = writable(&web, &headers, &name)?;
    let asked = parse::<ControlWrite>(&body)?;
    let Some(control) = device.profile()?.control_by_key(&key).cloned() else {
        return Err(error(
            StatusCode::NOT_FOUND,
            format!("{} has no control named {key}", device.info.name),
        ));
    };
    if roles::is_volume(&control) {
        let raw = level_raw(&control, &asked)?;
        return Ok(glide(&web, &device, &control, raw, Hand::Value).await);
    }
    let value = text_of(&control, &asked)?;
    let command = Command::Set {
        key: control.key.clone(),
        value,
        step: 1,
        no_wait: false,
    };
    let ended = web
        .fleet
        .submit(&device.info, command, Options::from(Mode::Latest))
        .await;
    let parts = [Part::Controls, Part::Power];
    Ok(outcome(&web, &name, ended, &parts, |value| echo(&control, value)).await)
}

/// The value a `set` carries for `asked` on `control`, or a 422 saying why there is none.
fn text_of(control: &Control, asked: &ControlWrite) -> Result<String, Response> {
    let wrong = |why: String| error(StatusCode::UNPROCESSABLE_ENTITY, why);
    match control.kind {
        ControlKind::Select => match &asked.value {
            Some(serde_json::Value::String(name))
                if control.values.iter().any(|(_, v)| v == name) =>
            {
                Ok(name.clone())
            }
            _ => Err(wrong(format!(
                "{} takes one of: {}",
                control.label,
                control
                    .values
                    .iter()
                    .map(|(_, v)| v.as_str())
                    .collect::<Vec<_>>()
                    .join(", ")
            ))),
        },
        ControlKind::Toggle => match asked.value {
            Some(serde_json::Value::Bool(on)) => Ok(if on { "on" } else { "off" }.to_string()),
            _ => Err(wrong(format!("{} takes true or false", control.label))),
        },
        ControlKind::Level => level_raw(control, asked).map(|raw| raw.to_string()),
        _ => Err(error(
            StatusCode::BAD_REQUEST,
            format!("{} is not something the page can change", control.label),
        )),
    }
}

/// A level's raw step from `asked`: its raw step as given, or its value in its own units through
/// the core's codec ([`units::raw_for`]), refused past its ends.
fn level_raw(control: &Control, asked: &ControlWrite) -> Result<i64, Response> {
    if let Some(raw) = asked.raw {
        return in_range(control, raw);
    }
    let Some(number) = asked.value.as_ref().and_then(serde_json::Value::as_f64) else {
        return Err(error(
            StatusCode::UNPROCESSABLE_ENTITY,
            format!("{} takes a number", control.label),
        ));
    };
    units::raw_for(control, number, Outside::Refuse).map_err(|why| {
        let words = match why {
            Refusal::Outside { min, max } => minus(&format!(
                "{} takes {} to {}",
                control.label,
                units::amount_text(units::Amount::Value(min), control.unit.as_deref()),
                units::amount_text(units::Amount::Value(max), control.unit.as_deref())
            )),
            Refusal::NotFinite | Refusal::NoRange => format!("{} takes a number", control.label),
        };
        error(StatusCode::UNPROCESSABLE_ENTITY, words)
    })
}

/// `raw`, when `control` has a step there.
fn in_range(control: &Control, raw: i64) -> Result<i64, Response> {
    let (lo, hi) = control.range.unwrap_or((0, 0));
    match (lo..=hi).contains(&raw) {
        true => Ok(raw),
        false => Err(error(
            StatusCode::UNPROCESSABLE_ENTITY,
            format!("{} takes a step from {lo} to {hi}", control.label),
        )),
    }
}

/// What `volume` takes: the raw step asked for and, for a press, the step it was counted from: the
/// one the page showed, a climb's target or the step it had asked for last. `raw - from` is the size
/// of the press.
#[derive(Deserialize)]
struct VolumeWrite {
    raw: i64,
    from: Option<i64>,
    drag: Option<u64>,
    /// Whether the pointer of the `drag` only took hold where the volume is shown, or came down to
    /// it: nothing is asked.
    #[serde(default)]
    hold: bool,
}

/// Set the volume, by the shared rule: to the level asked for, or a press on from where the device
/// is or climbs to ([`safety::pressed`]). A level with a `drag` number is a step of that drag
/// ([`Fleet::drag`](crate::fleet::Fleet::drag)); one that is a `hold` writes nothing
/// ([`Fleet::hold`](crate::fleet::Fleet::hold)).
async fn volume(
    State(web): State<Web>,
    headers: HeaderMap,
    Path(name): Path<String>,
    body: axum::body::Bytes,
) -> Answered {
    let device = writable(&web, &headers, &name)?;
    let asked = parse::<VolumeWrite>(&body)?;
    let control = volume_of(&device)?;
    let raw = in_range(control, asked.raw)?;
    if asked.hold {
        if let Some(drag) = asked.drag {
            web.fleet.hold(&device.info, &control.key, raw, drag);
        }
        return Ok(bare(StatusCode::NO_CONTENT));
    }
    let Some(from) = asked.from else {
        let hand = asked.drag.map_or(Hand::Value, Hand::Drag);
        return Ok(glide(&web, &device, control, raw, hand).await);
    };
    let by = raw.saturating_sub(from);
    Ok(match device.feed.level(control.id) {
        Some(now) => {
            let lowest = control.range.map_or(raw, |(lo, _)| lo);
            let climb = device.climb.as_ref();
            let climb = climb.filter(|climb| climb.key == control.key);
            let level = safety::pressed_from(by, climb.map(|climb| climb.target), now);
            let raw = safety::pressed(raw, by, level).max(lowest);
            glide(&web, &device, control, raw, Hand::Press(by)).await
        }
        None => ask_reading(&web, &device, control, by).await,
    })
}

/// A press of `delta` steps on a volume the device has not reported on this link: handed to the
/// device's actor as the relative step it is, which refuses it for want of a reading and asks the
/// device for one: the page is told so ([`UNREPORTED`]). Should the reading have come by then, a
/// lowering goes from it; a raise is sent as no step at all, since the cap and the glide have not
/// judged it.
async fn ask_reading(web: &Web, device: &Loaded, control: &Control, delta: i64) -> Response {
    let command = Command::Set {
        key: control.key.clone(),
        value: "down".to_string(),
        step: delta.saturating_neg().max(0),
        no_wait: false,
    };
    let options = Options::from(Mode::Latest);
    match web.fleet.submit(&device.info, command, options).await {
        Outcome::Superseded => bare(StatusCode::NO_CONTENT),
        Outcome::Cancelled(why) => error(StatusCode::CONFLICT, why),
        Outcome::Done(Answer::Value(value)) => landed(control, &value, 0),
        Outcome::Done(other) => match load_live(web, &device.info.name) {
            Ok(now) if now.feed.connected && now.feed.current(control.id).is_none() => {
                error(StatusCode::CONFLICT, UNREPORTED)
            }
            _ => refused(other),
        },
    }
}

/// The answer to a volume write the device confirmed with `value`, or at step `asked` where that has
/// none. From a device that takes its time the write has landed as soon as it is on its way: `raw` is
/// the step it ends at, and `reads` the one it is at by now.
fn landed(control: &Control, value: &ValueObject, asked: i64) -> Response {
    let raw = value.ends_at().unwrap_or(asked);
    let text = minus(&units::text(control, raw).unwrap_or_else(|| raw.to_string()));
    let mut landed = serde_json::json!({ "raw": raw, "text": text });
    if value.on_way.is_some() {
        landed["reads"] = value.raw.clone();
    }
    axum::Json(serde_json::json!({ "landed": landed })).into_response()
}

/// The device's volume control: 409 while the device has not been found, 404 for a profile
/// without one.
fn volume_of(device: &Loaded) -> Result<&Control, Response> {
    roles::volume(device.profile()?).ok_or_else(|| {
        error(
            StatusCode::NOT_FOUND,
            format!("{} has no volume", device.info.name),
        )
    })
}

/// Judge setting the volume to `raw` by the web's rules (the cap clamps) and glide the capped step
/// through the writer: `{"landed": {"raw","text"}}` ([`landed`]), `{"climbing": {"target", "text"}}`,
/// `{"waiting": {"raw","text"}}` for a step of a drag that is written once the device has said
/// where the volume stands, 204 when a newer write took its place, 409 with the words of a refusal.
/// A press the writer holds to where the volume is heading
/// ([`Fleet::press`](crate::fleet::Fleet::press)): a page reads no write on its way.
async fn glide(web: &Web, device: &Loaded, control: &Control, raw: i64, hand: Hand) -> Response {
    let reading = device.feed.level(control.id);
    let situation = Situation {
        reading,
        kept: device.feed.kept_reading(control.id),
        base: reading,
        floor_db: None,
        asked_db: None,
    };
    let judged = safety::judge(
        control,
        &situation,
        raw,
        &Rules::web(web.config.max_volume_db),
    );
    if let Some(capped) = judged.capped.filter(|c| c.refused) {
        return below_every_step(capped.cap_db);
    }
    let words = |raw: i64| minus(&units::text(control, raw).unwrap_or_else(|| raw.to_string()));
    let (key, target) = (&control.key, judged.target);
    let glided = match hand {
        Hand::Press(by) => web.fleet.press(&device.info, key, target, by).await,
        Hand::Drag(drag) => web.fleet.drag(&device.info, key, target, drag).await,
        Hand::Value => web.fleet.glide(&device.info, key, target).await,
    };
    match glided {
        Glided::Landed(Answer::Value(value)) => landed(control, &value, judged.target),
        Glided::Climbing { target, .. } => axum::Json(serde_json::json!({
            "climbing": { "target": target, "text": words(target) }
        }))
        .into_response(),
        Glided::Waiting { target } => axum::Json(serde_json::json!({
            "waiting": { "raw": target, "text": words(target) }
        }))
        .into_response(),
        Glided::Superseded => bare(StatusCode::NO_CONTENT),
        Glided::Landed(other) | Glided::Refused(other) => refused(other),
    }
}

/// The refusal of a cap that no step of the volume is as quiet as.
fn below_every_step(cap_db: f64) -> Response {
    error(
        StatusCode::CONFLICT,
        minus(&format!(
            "Capped at {cap_db:.1} dB by [web] max_volume_db: no step is that quiet"
        )),
    )
}

/// What hands did to the volume, each gesture with its number ([`VolumeGestures`]): answered as soon
/// as they are taken, with how far they are and where the volume goes with them ([`VolumeTaken`]), so
/// a page that hears nothing sends them again. The cap clamps a press or a level. Of an answer that is
/// a refusal (4xx) none was taken; where nobody can say, it is a failure's ([`refusal`]).
///
/// [`VolumeTaken`]: svolder_ipc::VolumeTaken
async fn gestures(
    State(web): State<Web>,
    headers: HeaderMap,
    Path(name): Path<String>,
    body: axum::body::Bytes,
) -> Answered {
    let device = writable(&web, &headers, &name)?;
    let sent = parse::<VolumeGestures>(&body)?.named();
    let sent = sent.map_err(|why| error(StatusCode::UNPROCESSABLE_ENTITY, why))?;
    let control = volume_of(&device)?;
    let (sent, top) = capped(control, sent, web.config.max_volume_db)?;
    match web.fleet.gestures(&device.info, sent, top).await {
        Ok(taken) => Ok(axum::Json(taken).into_response()),
        Err(why) => Err(refusal(why)),
    }
}

/// `sent`, and the highest step the cap `max_db` lets them take the volume `control` to. A cap that no
/// step is as quiet as lets none raise it, and a lowering lands on the quietest step.
fn capped(
    control: &Control,
    mut sent: VolumeGestures,
    max_db: Option<f64>,
) -> Result<(VolumeGestures, i64), Response> {
    let (lo, hi) = control.range.unwrap_or_default();
    let Some(cap) = roles::volume_cap(control, max_db) else {
        return Ok((sent, hi));
    };
    if let Some(top) = roles::capped_step(control, cap) {
        return Ok((sent, top));
    }
    let asks = !sent.gestures.is_empty();
    sent.gestures = sent
        .gestures
        .into_iter()
        .filter_map(|on| on.does.twice().map(|does| VolumeGesture { does, ..on }))
        .collect();
    if asks && sent.gestures.is_empty() {
        return Err(below_every_step(cap));
    }
    Ok((sent, roles::quietest_step(control).unwrap_or(lo)))
}

/// A touch on the dial: glide to the live reading, which ends the climb on, whoever owns it, and is
/// held to a lowering on its way as a press of no steps is. 409 while the device has not reported
/// its volume on this link: nothing is written, since the one kept from before may be a raise.
async fn stop(State(web): State<Web>, headers: HeaderMap, Path(name): Path<String>) -> Answered {
    let device = writable(&web, &headers, &name)?;
    let control = volume_of(&device)?;
    let Some(reading) = device.feed.current(control.id) else {
        let why = match device.feed.connected {
            true => UNREPORTED,
            false => svolder_ipc::NOT_CONNECTED,
        };
        return Err(error(StatusCode::CONFLICT, why));
    };
    Ok(glide(&web, &device, control, reading, Hand::Press(0)).await)
}

/// Try now: end the device's wait between connect attempts.
async fn connect(State(web): State<Web>, headers: HeaderMap, Path(name): Path<String>) -> Answered {
    let device = writable(&web, &headers, &name)?;
    match web.fleet.wake(&device.info).await {
        Answer::Error { message, .. } => Err(error(StatusCode::CONFLICT, message)),
        _ => Ok(axum::Json(serde_json::json!({})).into_response()),
    }
}

/// Identify: ask the device to show itself, through the session's one send per gap. Answers
/// `{"sent": bool}` (`false` inside the gap: nothing went out); a device that is down answers 409
/// in the daemon's words with the wait to the next attempt where there is one.
async fn identify(
    State(web): State<Web>,
    headers: HeaderMap,
    Path(name): Path<String>,
) -> Answered {
    let device = writable(&web, &headers, &name)?;
    let asked = Request::Identify {
        device: Some(device.info.name.clone()),
    };
    match web.fleet.request(asked).await {
        Answer::Identify { sent, .. } => {
            Ok(axum::Json(serde_json::json!({ "sent": sent })).into_response())
        }
        Answer::Error {
            message,
            reason: Some(Reason::NotConnected),
            ..
        } => {
            let wait = device
                .info
                .retry_in_secs
                .map(|secs| format!(", next attempt in {secs} s"))
                .unwrap_or_default();
            Err(error(StatusCode::CONFLICT, format!("{message}{wait}")))
        }
        other => Err(refused(other)),
    }
}

/// A daemon's refusal as a 409 in its own words.
pub(super) fn refused(answer: Answer) -> Response {
    match answer {
        Answer::Error { message, .. } => error(StatusCode::CONFLICT, message),
        other => error(
            StatusCode::CONFLICT,
            format!("the device answered {other:?}"),
        ),
    }
}

/// How a write ended, as the page is answered: what `json` makes of the device's echo for a
/// component, with the parts `parts` as they stand now; 204 for a write a newer one replaced; 409
/// with the words of a refusal.
pub(crate) async fn outcome(
    web: &Web,
    name: &str,
    ended: Outcome,
    parts: &[Part],
    json: impl FnOnce(&ValueObject) -> serde_json::Value,
) -> Response {
    let answer = match ended {
        Outcome::Superseded => return bare(StatusCode::NO_CONTENT),
        Outcome::Cancelled(why) => return error(StatusCode::CONFLICT, why),
        Outcome::Done(answer) => answer,
    };
    let Answer::Value(value) = answer else {
        return refused(answer);
    };
    with_parts(web, name, json(&value), parts).await
}

/// `json` with the parts `parts` of device `name` as they stand now under `parts`, for the
/// signed-in viewer a write's gate let through; a part the device does not have is left out, and
/// so are all of them where the device cannot be read again (the write was made, and the stream
/// carries what it changed). The presets part reads the configuration once, any other part not
/// at all.
pub(super) async fn with_parts(
    web: &Web,
    name: &str,
    mut json: serde_json::Value,
    parts: &[Part],
) -> Response {
    let loaded = match parts.contains(&Part::Presets) {
        true => load_off_thread(web, name).await,
        false => load_live(web, name),
    };
    if let (Ok(device), Some(object)) = (loaded, json.as_object_mut()) {
        let screen = view::screen(&device.snapshot(web, access(web, Viewer::Signed)));
        let model = model::device_model(&screen);
        let shown: serde_json::Map<String, serde_json::Value> = parts
            .iter()
            .map(|part| (part.name().to_string(), model::part_value(&model, *part)))
            .filter(|(_, value)| !value.is_null())
            .collect();
        object.insert("parts".into(), shown.into());
    }
    axum::Json(json).into_response()
}

/// A control's echo as a component reads it: `{"raw","text"}` in the core's words, a switch's
/// raw as 1 or 0. A level on its way is said as the step it ends at.
fn echo(control: &Control, value: &ValueObject) -> serde_json::Value {
    let raw = value
        .ends_at()
        .or_else(|| value.raw.as_bool().map(i64::from));
    let text = raw
        .and_then(|raw| units::text(control, raw))
        .map_or_else(|| value.display.clone(), |t| minus(&t));
    serde_json::json!({ "raw": raw, "text": text })
}

#[cfg(test)]
mod tests;
