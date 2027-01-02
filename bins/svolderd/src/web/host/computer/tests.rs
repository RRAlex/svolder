// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use std::sync::Arc;

use svolder_ipc::{HostView, Request, Response};

use super::question;
use crate::web::test_support::{
    Code, FakeDaemon, call, fake_daemon, fake_daemon_playing, guest_page, json, post,
    read_only_page, web_over,
};

/// Every route of the computer, with a body each would accept.
const ROUTES: [(&str, &str); 12] = [
    ("/api/v1/host/volume", r#"{"pct":40}"#),
    ("/api/v1/host/mute", r#"{"muted":true}"#),
    ("/api/v1/host/eq", r#"{"on":true}"#),
    ("/api/v1/host/crossfeed", r#"{"on":true}"#),
    ("/api/v1/host/tube", r#"{"kind":"on"}"#),
    ("/api/v1/host/speakers", r#"{"on":true}"#),
    ("/api/v1/host/loudness", r#"{"on":true}"#),
    ("/api/v1/host/bypass", r#"{"on":true}"#),
    ("/api/v1/host/eq/preset", r#"{"name":"Warm"}"#),
    (
        "/api/v1/host/eq/points",
        r#"{"type":"PK","f":1000,"g":3,"q":1}"#,
    ),
    ("/api/v1/host/eq/points/1", r#"{"g":2,"done":true}"#),
    ("/api/v1/host/eq/points/1/remove", "{}"),
];

/// The view the daemon answers the socket's `host` request with.
async fn view_of(daemon: &FakeDaemon) -> HostView {
    match daemon.fleet.request(Request::Host).await {
        Response::Host(view) => view,
        other => panic!("no host view: {other:?}"),
    }
}

/// A guest is refused 401 and a page with writes off 403 on every route, and nothing is sent to
/// the computer.
#[tokio::test]
async fn every_computer_route_needs_a_signed_writer() {
    let daemon = fake_daemon_playing("gungnir2-v2", "dac").await;
    let guests = guest_page(Arc::clone(&daemon.fleet));
    let read_only = read_only_page(Arc::clone(&daemon.fleet));
    for (path, body) in ROUTES {
        let reply = call(&guests, post(path, body)).await;
        assert_eq!(reply.status, Code::UNAUTHORIZED, "{path}: {}", reply.body);
        let reply = call(&read_only, post(path, body)).await;
        assert_eq!(reply.status, Code::FORBIDDEN, "{path}: {}", reply.body);
    }
    let eq = view_of(&daemon).await.eq.expect("the computer EQ");
    assert!(!eq.on, "nothing was switched on");
    assert!(
        !eq.crossfeed.expect("the crossfeed").on,
        "nor the crossfeed"
    );
    assert!(!eq.tube.on, "nor the tube stage");
    assert_eq!(eq.points.len(), 1, "nor a point added");
    daemon.stop().await;
}

/// The volume goes from 0 to 100 and no further; a value outside it is a 422 and reaches nothing.
#[tokio::test]
async fn a_volume_above_100_is_422() {
    let daemon = fake_daemon_playing("gungnir2-v2", "dac").await;
    let web = web_over(&daemon);
    for body in [
        r#"{"pct":101}"#,
        r#"{"pct":-1}"#,
        r#"{"pct":256}"#,
        r#"{"pct":100000}"#,
    ] {
        let reply = call(&web, post("/api/v1/host/volume", body)).await;
        assert_eq!(reply.status, Code::UNPROCESSABLE_ENTITY, "{body}");
    }
    let reply = call(&web, post("/api/v1/host/volume", r#"{"pct":100}"#)).await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    assert_eq!(json(&reply.body), serde_json::json!({ "ok": true }));
    let volume = view_of(&daemon).await.volume.expect("a volume");
    assert_eq!(volume.pct, 100);
    let reply = call(&web, post("/api/v1/host/volume", r#"{"pct":"loud"}"#)).await;
    assert_eq!(reply.status, Code::BAD_REQUEST);
    daemon.stop().await;
}

/// A step down that names more than any volume read is a lowering still, and is not refused.
#[tokio::test]
async fn a_step_down_counted_from_past_255_is_taken() {
    let daemon = fake_daemon_playing("gungnir2-v2", "dac").await;
    let web = web_over(&daemon);
    let body = r#"{"pct":0,"from":300}"#;
    let reply = call(&web, post("/api/v1/host/volume", body)).await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    let volume = view_of(&daemon).await.volume.expect("a volume");
    assert_eq!(volume.pct, 0);
    daemon.stop().await;
}

/// Mute, the switch, a point added, changed and removed reach the service, which counts from 1.
#[tokio::test]
async fn the_routes_reach_the_service_with_one_based_points() {
    let daemon = fake_daemon_playing("gungnir2-v2", "dac").await;
    let web = web_over(&daemon);
    let send = |path: &'static str, body: &'static str| {
        let web = web.clone();
        async move {
            let reply = call(&web, post(path, body)).await;
            assert_eq!(reply.status, Code::OK, "{path}: {}", reply.body);
        }
    };
    send("/api/v1/host/mute", r#"{"muted":true}"#).await;
    assert!(view_of(&daemon).await.volume.expect("volume").muted);
    send("/api/v1/host/mute", r#"{"muted":false}"#).await;
    assert!(!view_of(&daemon).await.volume.expect("volume").muted);
    send("/api/v1/host/eq", r#"{"on":true}"#).await;
    assert!(view_of(&daemon).await.eq.expect("eq").on);
    send(
        "/api/v1/host/eq/points",
        r#"{"type":"lsc","f":120,"g":4,"q":0.7}"#,
    )
    .await;
    let points = view_of(&daemon).await.eq.expect("eq").points;
    assert_eq!(points.len(), 2);
    // The points are listed by frequency: the new 120 Hz point is point 1.
    assert_eq!(
        (points[0].kind.as_str(), points[0].f, points[0].g),
        ("LSC", 120.0, 4.0)
    );
    send(
        "/api/v1/host/eq/points/1",
        r#"{"type":"HSC","g":-3,"done":false}"#,
    )
    .await;
    let points = view_of(&daemon).await.eq.expect("eq").points;
    assert_eq!(points[0].f, 120.0, "a drag never re-sorts");
    send("/api/v1/host/eq/points/1", r#"{"f":8000}"#).await;
    let points = view_of(&daemon).await.eq.expect("eq").points;
    assert_eq!(
        (points[1].kind.as_str(), points[1].f, points[1].g),
        ("HSC", 8000.0, -3.0)
    );
    assert_eq!(
        points[0].g, 0.0,
        "the 1 kHz point is untouched and now first"
    );
    for path in ["/api/v1/host/eq/points/0", "/api/v1/host/eq/points/x"] {
        let reply = call(&web, post(path, r#"{"g":1}"#)).await;
        assert_eq!(reply.status, Code::UNPROCESSABLE_ENTITY, "{path}");
    }
    let reply = call(
        &web,
        post(
            "/api/v1/host/eq/points",
            r#"{"type":"BP","f":1000,"g":0,"q":1}"#,
        ),
    )
    .await;
    assert_eq!(reply.status, Code::UNPROCESSABLE_ENTITY, "{}", reply.body);
    send("/api/v1/host/eq/points/2/remove", "{}").await;
    assert_eq!(view_of(&daemon).await.eq.expect("eq").points.len(), 1);
    let reply = call(&web, post("/api/v1/host/eq/points/5/remove", "{}")).await;
    assert_eq!(reply.status, Code::CONFLICT, "{}", reply.body);
    assert!(json(&reply.body)["error"].is_string());
    daemon.stop().await;
}

/// A request that names the point's slot lands on that point even when the table has been
/// re-sorted since the sender read it; a slot nobody holds is a 409 that changes nothing, and a
/// slot outside 1 to 16 is a 422.
#[tokio::test]
async fn a_slot_names_the_point_and_a_vanished_one_is_a_409() {
    let daemon = fake_daemon_playing("gungnir2-v2", "dac").await;
    let web = web_over(&daemon);
    let reply = call(&web, post("/api/v1/host/eq", r#"{"on":true}"#)).await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    let reply = call(
        &web,
        post(
            "/api/v1/host/eq/points",
            r#"{"type":"PK","f":120,"g":4,"q":1}"#,
        ),
    )
    .await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    let points = view_of(&daemon).await.eq.expect("eq").points;
    assert_eq!((points[0].f, points[0].slot), (120.0, 2));
    assert_eq!((points[1].f, points[1].slot), (1000.0, 1));
    // The sender holds the 1 kHz point as point 1: the slot wins over the stale index.
    let reply = call(
        &web,
        post(
            "/api/v1/host/eq/points/1",
            r#"{"g":6,"slot":1,"done":true}"#,
        ),
    )
    .await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    let before = view_of(&daemon).await.eq.expect("eq").points;
    assert_eq!((before[0].f, before[0].g), (120.0, 4.0));
    assert_eq!((before[1].f, before[1].g), (1000.0, 6.0));
    for (path, body) in [
        ("/api/v1/host/eq/points/1", r#"{"g":-5,"slot":9}"#),
        ("/api/v1/host/eq/points/2/remove", r#"{"slot":9}"#),
    ] {
        let reply = call(&web, post(path, body)).await;
        assert_eq!(reply.status, Code::CONFLICT, "{path}: {}", reply.body);
        assert!(
            json(&reply.body)["error"]
                .as_str()
                .is_some_and(|words| words.contains("moved or is gone")),
            "{}",
            reply.body
        );
    }
    assert_eq!(view_of(&daemon).await.eq.expect("eq").points, before);
    for body in [r#"{"g":1,"slot":0}"#, r#"{"g":1,"slot":17}"#] {
        let reply = call(&web, post("/api/v1/host/eq/points/1", body)).await;
        assert_eq!(reply.status, Code::UNPROCESSABLE_ENTITY, "{body}");
    }
    let reply = call(
        &web,
        post("/api/v1/host/eq/points/1/remove", r#"{"slot":17}"#),
    )
    .await;
    assert_eq!(reply.status, Code::UNPROCESSABLE_ENTITY);
    assert_eq!(view_of(&daemon).await.eq.expect("eq").points, before);
    // A remove by slot takes that point, and a bare remove still takes the one at the index.
    let reply = call(
        &web,
        post("/api/v1/host/eq/points/1/remove", r#"{"slot":1}"#),
    )
    .await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    let points = view_of(&daemon).await.eq.expect("eq").points;
    assert_eq!(points.len(), 1);
    assert_eq!((points[0].f, points[0].slot), (120.0, 2));
    daemon.stop().await;
}

/// A point added outside the hand ranges is a 422 and adds nothing.
#[tokio::test]
async fn a_point_outside_the_hand_ranges_is_422() {
    let daemon = fake_daemon_playing("gungnir2-v2", "dac").await;
    let web = web_over(&daemon);
    for body in [
        r#"{"type":"PK","f":1000,"g":12,"q":0}"#,
        r#"{"type":"PK","f":0,"g":0,"q":1}"#,
        r#"{"type":"PK","f":1000,"g":100000,"q":1}"#,
        r#"{"type":"PK","f":30000,"g":0,"q":1}"#,
    ] {
        let reply = call(&web, post("/api/v1/host/eq/points", body)).await;
        assert_eq!(reply.status, Code::UNPROCESSABLE_ENTITY, "{body}");
    }
    assert_eq!(view_of(&daemon).await.eq.expect("eq").points.len(), 1);
    daemon.stop().await;
}

/// With the host off every route answers 503 with the reason.
#[tokio::test]
async fn unavailable_is_503_with_the_reason() {
    let daemon = fake_daemon("gungnir2-v2", "dac").await;
    let web = web_over(&daemon);
    for (path, body) in ROUTES {
        let reply = call(&web, post(path, body)).await;
        assert_eq!(reply.status, Code::SERVICE_UNAVAILABLE, "{path}");
        assert_eq!(
            json(&reply.body)["error"],
            "computer controls unavailable: host audio is off",
            "{path}"
        );
    }
    daemon.stop().await;
}

/// A preset a connected device plays too is a question, not a plain refusal; yes repeats the
/// request with `confirm` and the device is flattened before the computer takes it.
#[tokio::test]
async fn the_same_preset_on_both_asks_and_confirm_flattens_the_dac() {
    let daemon = fake_daemon_playing("gungnir2-v2", "dac").await;
    let web = web_over(&daemon);
    let reply = call(
        &web,
        post("/api/v1/devices/dac/presets/recall", r#"{"name":"Warm"}"#),
    )
    .await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    let body = r#"{"name":"Warm","device":"dac"}"#;
    let reply = call(&web, post("/api/v1/host/eq/preset", body)).await;
    assert_eq!(reply.status, Code::CONFLICT, "{}", reply.body);
    let said = json(&reply.body);
    assert_eq!(
        said["error"],
        "Warm is on the dac too: the correction would play twice"
    );
    assert_eq!(said["ask"]["kind"], "both_sides");
    assert_eq!(said["ask"]["name"], "Warm");
    assert_eq!(said["ask"]["devices"], serde_json::json!(["dac"]));
    assert_eq!(
        said["ask"]["question"],
        "Warm is on the dac too: flatten the dac and apply on the computer?"
    );
    assert!(
        !view_of(&daemon).await.eq.expect("eq").on,
        "asking changes nothing"
    );
    let again = r#"{"name":"Warm","device":"dac","confirm":true}"#;
    let reply = call(&web, post("/api/v1/host/eq/preset", again)).await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    let eq = view_of(&daemon).await.eq.expect("eq");
    assert_eq!(eq.preset.as_deref(), Some("Warm"));
    daemon.stop().await;
}

/// The question is built from the daemon's fields: a device whose name has " and the " in it is
/// one device, and the several are joined for the sentence only.
#[tokio::test]
async fn the_question_keeps_every_device_whole() {
    let said = question(
        "Warm is on the cat and the hat and the dac too: the correction would play twice".into(),
        "Warm",
        &["cat and the hat".to_string(), "dac".to_string()],
    );
    assert_eq!(said.status(), Code::CONFLICT);
    let body = axum::body::to_bytes(said.into_body(), usize::MAX)
        .await
        .unwrap();
    let said = json(std::str::from_utf8(&body).unwrap());
    assert_eq!(
        said["ask"]["devices"],
        serde_json::json!(["cat and the hat", "dac"])
    );
    assert_eq!(
        said["ask"]["question"],
        "Warm is on the cat and the hat and the dac too: flatten the cat and the hat and the dac \
         and apply on the computer?"
    );
}

/// A curve that changes nothing is never asked about, though a device plays it: Flat on the
/// computer while the DAC is flat is a plain 200.
#[tokio::test]
async fn a_neutral_curve_never_asks() {
    let daemon = fake_daemon_playing("gungnir2-v2", "dac").await;
    let web = web_over(&daemon);
    let reply = call(
        &web,
        post("/api/v1/devices/dac/presets/recall", r#"{"name":"Flat"}"#),
    )
    .await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    let reply = call(
        &web,
        post(
            "/api/v1/host/eq/preset",
            r#"{"name":"Flat","device":"dac"}"#,
        ),
    )
    .await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    assert!(json(&reply.body).get("ask").is_none());
    daemon.stop().await;
}

/// The crossfeed route reaches the controller: on, a model, values held to the model's range, a
/// drag; a body that names nothing is a 409 in the daemon's words and an unknown field is a 400.
#[tokio::test]
async fn the_crossfeed_route_changes_the_computers_crossfeed() {
    let daemon = fake_daemon_playing("gungnir2-v2", "dac").await;
    let web = web_over(&daemon);
    let crossfeed = |daemon: &FakeDaemon| {
        let daemon_fleet = Arc::clone(&daemon.fleet);
        async move {
            match daemon_fleet.request(Request::Host).await {
                Response::Host(view) => view.eq.expect("eq").crossfeed.expect("crossfeed"),
                other => panic!("no host view: {other:?}"),
            }
        }
    };
    let reply = call(&web, post("/api/v1/host/crossfeed", r#"{"on":true}"#)).await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    assert_eq!(json(&reply.body), serde_json::json!({ "ok": true }));
    assert!(crossfeed(&daemon).await.on);
    assert!(
        !view_of(&daemon).await.eq.unwrap().on,
        "the EQ's switch is its own"
    );

    let reply = call(
        &web,
        post(
            "/api/v1/host/crossfeed",
            r#"{"model":"meier","amount_pct":99,"crossover_hz":1000}"#,
        ),
    )
    .await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    let now = crossfeed(&daemon).await;
    assert_eq!(now.model, "meier");
    assert_eq!(now.amount_pct, 50.0, "held to the model's range");
    assert_eq!(now.crossover_hz, 1000.0);
    assert_eq!(now.preset, None, "a value edit is Custom");

    let reply = call(
        &web,
        post(
            "/api/v1/host/crossfeed",
            r#"{"amount_pct":20,"done":false}"#,
        ),
    )
    .await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);

    let reply = call(&web, post("/api/v1/host/crossfeed", "{}")).await;
    assert_eq!(reply.status, Code::CONFLICT, "{}", reply.body);
    assert!(
        json(&reply.body)["error"]
            .as_str()
            .unwrap()
            .contains("names nothing")
    );
    let reply = call(&web, post("/api/v1/host/crossfeed", r#"{"volume":1}"#)).await;
    assert_eq!(reply.status, Code::BAD_REQUEST, "{}", reply.body);
    let reply = call(&web, post("/api/v1/host/crossfeed", r#"{"on":"yes"}"#)).await;
    assert_eq!(reply.status, Code::BAD_REQUEST, "{}", reply.body);
    let reply = call(
        &web,
        post("/api/v1/host/crossfeed", r#"{"model":"nonsense"}"#),
    )
    .await;
    assert_eq!(reply.status, Code::CONFLICT, "{}", reply.body);
    daemon.stop().await;
}

/// The tube route takes one wire change at a time: a knob, a voicing, a roll; a value out of its
/// range, a word that names nothing and a knob that is none are 409s in the daemon's words (and
/// leave everything as it was), and a body that is no change is a 400.
#[tokio::test]
async fn the_tube_route_changes_one_thing_at_a_time() {
    let daemon = fake_daemon_playing("gungnir2-v2", "dac").await;
    let web = web_over(&daemon);
    let tube = |daemon: &FakeDaemon| {
        let fleet = Arc::clone(&daemon.fleet);
        async move {
            match fleet.request(Request::Host).await {
                Response::Host(view) => view.eq.expect("eq").tube,
                other => panic!("no host view: {other:?}"),
            }
        }
    };
    let reply = call(
        &web,
        post(
            "/api/v1/host/tube",
            r#"{"kind":"knobs","values":{"amount":6,"even":30}}"#,
        ),
    )
    .await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    assert_eq!(json(&reply.body), serde_json::json!({ "ok": true }));
    let now = tube(&daemon).await;
    assert_eq!(now.settings.knobs().amount_db, 6.0);
    assert_eq!(now.settings.knobs().even, 30.0);
    assert!(!now.on, "a knob does not switch it on");

    let reply = call(
        &web,
        post("/api/v1/host/tube", r#"{"kind":"voicing","word":"set"}"#),
    )
    .await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    let now = tube(&daemon).await;
    assert_eq!(now.settings.voicing.index(), 2);
    assert_eq!(
        now.settings.per_voicing[0].amount_db, 6.0,
        "OTL keeps its knobs"
    );

    let was = tube(&daemon).await.settings.knobs().number;
    let reply = call(&web, post("/api/v1/host/tube", r#"{"kind":"roll"}"#)).await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    assert_ne!(tube(&daemon).await.settings.knobs().number, was);

    let before = tube(&daemon).await;
    for body in [
        r#"{"kind":"knobs","values":{"amount":99}}"#,
        r#"{"kind":"knobs","values":{"nonsense":1}}"#,
        r#"{"kind":"knobs","values":{}}"#,
        r#"{"kind":"voicing","word":"nonsense"}"#,
        r#"{"kind":"preset","word":"nonsense"}"#,
    ] {
        let reply = call(&web, post("/api/v1/host/tube", body)).await;
        assert_eq!(reply.status, Code::CONFLICT, "{body}: {}", reply.body);
        assert!(json(&reply.body)["error"].is_string(), "{}", reply.body);
    }
    assert_eq!(
        tube(&daemon).await.settings,
        before.settings,
        "a refusal changes nothing"
    );
    for body in [
        "{}",
        r#"{"kind":"nonsense"}"#,
        r#"{"kind":"number","n":"x"}"#,
    ] {
        let reply = call(&web, post("/api/v1/host/tube", body)).await;
        assert_eq!(reply.status, Code::BAD_REQUEST, "{body}: {}", reply.body);
    }
    daemon.stop().await;
}

/// The loudness route reaches the controller like the crossfeed's: settings snapped and held, a
/// drag, a body that names nothing a 409 in the daemon's words, an unknown field a 400, and the
/// volume not read yet is refused for `reference_now`.
#[tokio::test]
async fn the_loudness_route_changes_the_computers_loudness_settings() {
    let daemon = fake_daemon_playing("gungnir2-v2", "dac").await;
    let web = web_over(&daemon);
    let loudness = |daemon: &FakeDaemon| {
        let daemon_fleet = Arc::clone(&daemon.fleet);
        async move {
            match daemon_fleet.request(Request::Host).await {
                Response::Host(view) => view.eq.expect("eq").loudness.expect("loudness"),
                other => panic!("no host view: {other:?}"),
            }
        }
    };
    assert!(!loudness(&daemon).await.on);
    let reply = call(
        &web,
        post(
            "/api/v1/host/loudness",
            r#"{"on":true,"strength_pct":37,"reference_pct":250}"#,
        ),
    )
    .await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    assert_eq!(json(&reply.body), serde_json::json!({ "ok": true }));
    let now = loudness(&daemon).await;
    assert!(now.on);
    assert_eq!(now.strength_pct, 35.0, "snapped to the step");
    assert_eq!(now.reference_pct, 100.0, "held to the range");
    let reply = call(
        &web,
        post(
            "/api/v1/host/loudness",
            r#"{"strength_pct":60,"done":false}"#,
        ),
    )
    .await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    assert_eq!(loudness(&daemon).await.strength_pct, 60.0);
    let reply = call(&web, post("/api/v1/host/loudness", "{}")).await;
    assert_eq!(reply.status, Code::CONFLICT, "{}", reply.body);
    assert!(
        json(&reply.body)["error"]
            .as_str()
            .unwrap()
            .contains("names nothing")
    );
    let reply = call(&web, post("/api/v1/host/loudness", r#"{"volume":1}"#)).await;
    assert_eq!(reply.status, Code::BAD_REQUEST, "{}", reply.body);
    let reply = call(&web, post("/api/v1/host/loudness", r#"{"on":"yes"}"#)).await;
    assert_eq!(reply.status, Code::BAD_REQUEST, "{}", reply.body);
    daemon.stop().await;
}

/// The bypass route: nothing playing is a 409 in the daemon's words, with the EQ on it turns
/// every stage off and off brings it back, and a body that is not `{"on": bool}` is a 422.
#[tokio::test]
async fn the_bypass_route_turns_the_computer_off_and_back() {
    let daemon = fake_daemon_playing("gungnir2-v2", "dac").await;
    let web = web_over(&daemon);
    let bypass = |daemon: &FakeDaemon| {
        let fleet = Arc::clone(&daemon.fleet);
        async move {
            match fleet.request(Request::Host).await {
                Response::Host(view) => view.eq.expect("eq").bypass.expect("bypass"),
                other => panic!("no host view: {other:?}"),
            }
        }
    };
    let reply = call(&web, post("/api/v1/host/bypass", r#"{"on":true}"#)).await;
    assert_eq!(reply.status, Code::CONFLICT, "{}", reply.body);
    assert!(
        json(&reply.body)["error"]
            .as_str()
            .unwrap()
            .starts_with("nothing plays on the computer to bypass")
    );
    let reply = call(&web, post("/api/v1/host/eq", r#"{"on":true}"#)).await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    let reply = call(&web, post("/api/v1/host/bypass", r#"{"on":true}"#)).await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    assert_eq!(json(&reply.body), serde_json::json!({ "ok": true }));
    let now = bypass(&daemon).await;
    assert!(now.on && now.held.eq);
    let eq = view_of(&daemon).await.eq.expect("eq");
    assert!(!eq.on);
    let reply = call(&web, post("/api/v1/host/bypass", r#"{"on":false}"#)).await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    assert!(!bypass(&daemon).await.on);
    assert!(view_of(&daemon).await.eq.expect("eq").on);
    for body in ["{}", r#"{"on":"yes"}"#, r#"{"on":true,"x":1}"#, "nope"] {
        let reply = call(&web, post("/api/v1/host/bypass", body)).await;
        assert_eq!(reply.status, Code::UNPROCESSABLE_ENTITY, "{body}");
    }
    daemon.stop().await;
}

/// The speakers route reaches the controller: a body that names nothing and an op the daemon
/// cannot serve (no store in the fake) are 409s in its words, an unknown field is a 400.
#[tokio::test]
async fn the_speakers_route_reaches_the_controller_and_says_what_it_refuses() {
    let daemon = fake_daemon_playing("gungnir2-v2", "dac").await;
    let web = web_over(&daemon);
    let reply = call(&web, post("/api/v1/host/speakers", "{}")).await;
    assert_eq!(reply.status, Code::CONFLICT, "{}", reply.body);
    assert!(
        json(&reply.body)["error"]
            .as_str()
            .unwrap()
            .contains("names nothing")
    );
    let reply = call(&web, post("/api/v1/host/speakers", r#"{"on":true}"#)).await;
    assert_eq!(reply.status, Code::CONFLICT, "{}", reply.body);
    assert!(
        json(&reply.body)["error"]
            .as_str()
            .unwrap()
            .contains("not available")
    );
    let reply = call(&web, post("/api/v1/host/speakers", r#"{"volume":1}"#)).await;
    assert_eq!(reply.status, Code::BAD_REQUEST, "{}", reply.body);
    let reply = call(&web, post("/api/v1/host/speakers", r#"{"set":3}"#)).await;
    assert_eq!(reply.status, Code::BAD_REQUEST, "{}", reply.body);
    daemon.stop().await;
}
