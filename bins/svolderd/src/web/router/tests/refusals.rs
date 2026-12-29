// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What every route says to a request it does not take: the status and the body, word for word,
//! as `refusals.golden` holds them. A route with several things to judge is asked with several
//! of them wrong, so the text shows which it judges first.

use std::sync::Arc;

use crate::web::Web;
use crate::web::test_support::stub::Stub;
use crate::web::test_support::{
    Code, Reply, call, closed_page, fake_daemon_fleet, fake_daemon_playing, get, guest_page, open,
    post, read_only_page, web,
};

/// The routes over the devices and the configuration, each with the bodies it is asked with.
const DEVICES: &[(&str, &[&str])] = &[
    ("/api/v1/devices/nope/controls/phase", &["nope"]),
    (
        "/api/v1/devices/dac/controls/phase",
        &["nope", "{}", r#"{"value":3}"#],
    ),
    (
        "/api/v1/devices/dac/controls/nope",
        &["nope", r#"{"value":true}"#],
    ),
    (
        "/api/v1/devices/dac/controls/input",
        &[r#"{"value":"Moon"}"#],
    ),
    (
        "/api/v1/devices/dac/controls/volume",
        &["{}", r#"{"raw":999}"#, r#"{"value":99}"#],
    ),
    ("/api/v1/devices/nope/volume", &["nope"]),
    (
        "/api/v1/devices/dac/volume",
        &["nope", r#"{"level":1}"#, r#"{"raw":999}"#],
    ),
    ("/api/v1/devices/Vidar/volume", &["nope", r#"{"raw":1}"#]),
    ("/api/v1/devices/nope/volume/stop", &["nope"]),
    ("/api/v1/devices/Vidar/volume/stop", &["nope"]),
    ("/api/v1/devices/nope/volume/gestures", &["nope"]),
    (
        "/api/v1/devices/dac/volume/gestures",
        &[
            "nope",
            "{}",
            r#"{"from":"p","gestures":[{"n":1,"do":"jump"}]}"#,
            r#"{"from":" ","gestures":[]}"#,
            r#"{"from":"a\tb","gestures":[]}"#,
            r#"{"from":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","gestures":[]}"#,
        ],
    ),
    (
        "/api/v1/devices/Vidar/volume/gestures",
        &["nope", r#"{"from":"p","gestures":[]}"#],
    ),
    ("/api/v1/devices/nope/connect", &["nope"]),
    ("/api/v1/devices/nope/identify", &["nope"]),
    ("/api/v1/devices/nope/eq/mode", &["nope"]),
    (
        "/api/v1/devices/dac/eq/mode",
        &["nope", r#"{"word":"eq"}"#, r#"{"mode":"loud"}"#],
    ),
    (
        "/api/v1/devices/Vidar/eq/mode",
        &["nope", r#"{"mode":"loud"}"#, r#"{"mode":"eq"}"#],
    ),
    ("/api/v1/devices/nope/eq/bands/1", &["nope"]),
    (
        "/api/v1/devices/dac/eq/bands/1",
        &[
            "nope",
            r#"{"param":"g"}"#,
            r#"{"param":"x","step":1}"#,
            r#"{"param":"g","step":1,"raw":1}"#,
            r#"{"param":"g","raw":999}"#,
            r#"{"param":"g","value":"loud"}"#,
            r#"{"param":"q","value":"loud"}"#,
        ],
    ),
    (
        "/api/v1/devices/dac/eq/bands/99",
        &["nope", r#"{"param":"x"}"#],
    ),
    ("/api/v1/devices/dac/eq/bands/one", &["nope"]),
    (
        "/api/v1/devices/Vidar/eq/bands/99",
        &["nope", r#"{"param":"x"}"#],
    ),
    ("/api/v1/devices/nope/eq/loudness", &["nope"]),
    (
        "/api/v1/devices/dac/eq/loudness",
        &["nope", "{}", r#"{"raw":999}"#],
    ),
    ("/api/v1/devices/Vidar/eq/loudness", &["nope", "{}"]),
    ("/api/v1/devices/nope/presets/recall", &["nope"]),
    (
        "/api/v1/devices/dac/presets/recall",
        &["nope", "{}", r#"{"name":"Moon"}"#],
    ),
    (
        "/api/v1/devices/Vidar/presets/recall",
        &["nope", r#"{"name":"Moon"}"#],
    ),
    ("/api/v1/devices/nope/presets", &["nope"]),
    (
        "/api/v1/devices/dac/presets",
        &[
            "nope",
            "{}",
            r#"{"name":"Mine","from":"moon"}"#,
            r#"{"name":"Warm","from":"moon","force":true}"#,
            r#"{"name":"Warm","force":true}"#,
            r#"{"name":"Mine","from":"computer","force":true}"#,
            r#"{"name":"Warm","from":"computer"}"#,
            r#"{"name":"Mine","from":"computer"}"#,
        ],
    ),
    (
        "/api/v1/devices/Vidar/presets",
        &["nope", r#"{"name":"Mine"}"#],
    ),
    ("/api/v1/devices/nope/presets/rename", &["nope"]),
    (
        "/api/v1/devices/dac/presets/rename",
        &[
            "nope",
            r#"{"from":"Mine"}"#,
            r#"{"from":"Mine","to":"Moon"}"#,
            r#"{"from":"Warm","to":"Moon"}"#,
        ],
    ),
    ("/api/v1/devices/nope/presets/delete", &["nope"]),
    (
        "/api/v1/devices/dac/presets/delete",
        &["nope", "{}", r#"{"name":"Mine"}"#, r#"{"name":"Warm"}"#],
    ),
    ("/api/v1/devices/nope/device-presets/recall", &["nope"]),
    (
        "/api/v1/devices/dac/device-presets/recall",
        &["nope", "{}", r#"{"slot":9}"#],
    ),
    (
        "/api/v1/devices/Loki/device-presets/recall",
        &["nope", r#"{"slot":9}"#],
    ),
    ("/api/v1/devices/nope/device-presets/save", &["nope"]),
    (
        "/api/v1/devices/dac/device-presets/save",
        &["nope", r#"{"slot":9}"#, r#"{"slot":9,"confirm":true}"#],
    ),
    (
        "/api/v1/devices/Loki/device-presets/save",
        &["nope", r#"{"slot":9}"#, r#"{"slot":9,"confirm":true}"#],
    ),
    ("/api/v1/devices/nope/device-presets/apply", &["nope"]),
    (
        "/api/v1/devices/dac/device-presets/apply",
        &["nope", "{}", r#"{"name":"Moon"}"#],
    ),
    (
        "/api/v1/devices/Loki/device-presets/apply",
        &["nope", r#"{"name":"Moon"}"#],
    ),
    (
        "/api/v1/devices",
        &["nope", "[]", "{}", r#"{"unit":"moon","name":"x"}"#],
    ),
    (
        "/api/v1/devices/nope/edit",
        &["nope", "[]", r#"{"name":"x"}"#],
    ),
    (
        "/api/v1/devices/dac/edit",
        &[r#"{"profile":3}"#, r#"{"profile":"moon"}"#],
    ),
    ("/api/v1/devices/nope/remove", &["nope"]),
    ("/api/v1/devices/nope/default", &["nope"]),
    (
        "/api/v1/hops",
        &[
            "nope",
            "[]",
            "{}",
            r#"{"name":"Amp","kind":"moon"}"#,
            r#"{"device":"moon"}"#,
        ],
    ),
    (
        "/api/v1/hops/edit",
        &["nope", "{}", r#"{"id":"moon","kind":"moon"}"#],
    ),
    ("/api/v1/hops/remove", &["nope", "{}", r#"{"id":"moon"}"#]),
    (
        "/api/v1/hops/move",
        &["nope", r#"{"id":"moon"}"#, r#"{"id":"moon","to":0}"#],
    ),
    (
        "/api/v1/scenes/save",
        &["nope", "{}", r#"{"name":"custom"}"#],
    ),
    (
        "/api/v1/scenes/recall",
        &["nope", "{}", r#"{"name":"Moon"}"#],
    ),
    (
        "/api/v1/scenes/rename",
        &["nope", "{}", r#"{"from":"Moon","to":"Sun"}"#],
    ),
    (
        "/api/v1/scenes/delete",
        &["nope", "{}", r#"{"name":"Moon"}"#],
    ),
    ("/api/v1/autoeq/search", &["nope", "[]", "", r#"{"q":1}"#]),
    ("/api/v1/autoeq/preview", &["nope", "[]", ""]),
    ("/api/v1/autoeq/import", &["nope", "[]", ""]),
    ("/api/v1/autoeq/upload", &["nope", "[]", ""]),
    ("/api/v1/speakers/catalogue", &["nope"]),
    (
        "/api/v1/speakers/fetch",
        &["nope", "", r#"{"id":"a","more":1}"#],
    ),
    (
        "/api/v1/speakers/forget",
        &["nope", "", r#"{"id":"a","more":1}"#],
    ),
    ("/api/v1/walk/moon/answer", &["nope"]),
    (
        "/api/v1/walk/7/answer",
        &[
            "nope",
            "[]",
            r#"{"run":"moon","text":3}"#,
            r#"{"run":1,"text":3}"#,
            r#"{"text":3}"#,
            r#"{"choice":0}"#,
        ],
    ),
    ("/api/v1/walk/moon/back", &["nope"]),
    (
        "/api/v1/walk/7/back",
        &["nope", "[]", r#"{"run":"moon"}"#, r#"{"run":1}"#, ""],
    ),
    ("/api/v1/walk/moon/cancel", &["nope"]),
    (
        "/api/v1/walk/7/cancel",
        &["nope", "[]", r#"{"run":"moon"}"#, r#"{"run":1}"#, ""],
    ),
];

/// The computer's routes, each with the bodies it is asked with.
const COMPUTER: &[(&str, &[&str])] = &[
    (
        "/api/v1/host/press",
        &["nope", r#"{"key":"play"}"#, r#"{"button":"stop"}"#],
    ),
    (
        "/api/v1/host/volume",
        &["nope", r#"{"raw":1}"#, r#"{"pct":101}"#],
    ),
    ("/api/v1/host/mute", &["nope", r#"{"on":true}"#]),
    ("/api/v1/host/eq", &["nope", r#"{"muted":true}"#]),
    (
        "/api/v1/host/crossfeed",
        &["nope", r#"{"x":1}"#, "{}", r#"{"model":"moon"}"#],
    ),
    ("/api/v1/host/tube", &["nope", "{}", r#"{"kind":"moon"}"#]),
    ("/api/v1/host/speakers", &["nope", r#"{"x":1}"#, "{}"]),
    ("/api/v1/host/loudness", &["nope", r#"{"x":1}"#, "{}"]),
    ("/api/v1/host/bypass", &["nope", r#"{"x":1}"#, "{}"]),
    (
        "/api/v1/host/eq/preset",
        &["nope", "{}", r#"{"name":"Moon"}"#],
    ),
    (
        "/api/v1/host/eq/points",
        &[
            "nope",
            "{}",
            r#"{"type":"moon","f":1,"g":3,"q":1}"#,
            r#"{"type":"PK","f":1,"g":99,"q":99}"#,
            r#"{"type":"PK","f":1000,"g":99,"q":99}"#,
            r#"{"type":"PK","f":1000,"g":3,"q":99}"#,
        ],
    ),
    ("/api/v1/host/eq/points/0", &["nope"]),
    (
        "/api/v1/host/eq/points/1",
        &[
            "nope",
            r#"{"type":"moon","slot":99}"#,
            r#"{"slot":99}"#,
            r#"{"slot":9,"g":1}"#,
        ],
    ),
    ("/api/v1/host/eq/points/moon/remove", &["nope"]),
    (
        "/api/v1/host/eq/points/1/remove",
        &["nope", r#"{"slot":99}"#, r#"{"slot":9}"#],
    ),
];

/// The reads that name what is not there.
const READS: &[&str] = &[
    "/api/v1/devices/nope/model",
    "/api/v1/devices/nope/strip",
    "/api/v1/devices/nope/series",
    "/api/v1/events?device=nope",
    "/api/v1/host/cover",
    "/api/v1/host/cover?v=nope",
];

/// The sign-in's routes.
const SIGN_IN: &[(&str, &[&str])] = &[
    (
        "/login",
        &["nope", "{}", r#"{"token":"nope"}"#, r#"{"link":"nope"}"#],
    ),
    ("/pair", &["nope", "{}", r#"{"code":"nope"}"#]),
];

/// `asked` with what it is answered, as a line.
async fn line(web: &Web, asked: &str, request: hyper::Request<axum::body::Body>) -> String {
    let Reply { status, body, .. } = call(web, request).await;
    let line = format!("{asked} -> {} {body}", status.as_u16());
    format!("{}\n", line.trim_end())
}

/// What `web` answers each of `asked`, a line each.
async fn answers(web: &Web, asked: &[(&str, &[&str])]) -> String {
    let mut said = String::new();
    for (path, bodies) in asked {
        for body in *bodies {
            said += &line(web, &format!("{path} {body}"), post(path, body)).await;
        }
    }
    said
}

#[tokio::test]
async fn every_route_refuses_in_its_own_words_and_order() {
    let dacs = fake_daemon_fleet(&[
        ("gungnir2-v2", "dac", "0102030405060708"),
        ("lokimax", "Loki", "1112131415161718"),
        ("vidar2", "Vidar", "f1f2f3f4f5f6f7f8"),
    ])
    .await;
    let playing = fake_daemon_playing("gungnir2-v2", "dac").await;
    let signed = web(open(), Arc::clone(&dacs.fleet));
    let mut said = answers(&signed, DEVICES).await;
    for path in READS {
        said += &line(&signed, path, get(path)).await;
    }
    let computer = web(open(), Arc::clone(&playing.fleet));
    said += &answers(&computer, COMPUTER).await;
    said += &answers(&closed_page(Arc::clone(&dacs.fleet)), SIGN_IN).await;
    assert_eq!(said, include_str!("refusals.golden"));

    // Who asks is judged before what is asked, on every route that writes.
    let sign_in = r#"{"error":"Sign in to change this"}"#;
    let off = r#"{"error":"Read-only: [web] writes is off"}"#;
    for (page, status, words) in [
        (
            guest_page(Arc::clone(&dacs.fleet)),
            Code::UNAUTHORIZED,
            sign_in,
        ),
        (
            read_only_page(Arc::clone(&dacs.fleet)),
            Code::FORBIDDEN,
            off,
        ),
        (closed_page(Arc::clone(&dacs.fleet)), Code::UNAUTHORIZED, ""),
    ] {
        for (path, _) in DEVICES.iter().chain(COMPUTER) {
            // The number of a band is part of the path, which is read before anyone is judged.
            if path.ends_with("/one") {
                continue;
            }
            let reply = call(&page, post(path, "nope")).await;
            assert_eq!(
                (reply.status, reply.body.as_str()),
                (status, words),
                "{path}"
            );
        }
        for path in ["/api/v1/devices", "/api/v1/scenes"] {
            let reply = call(&page, get(path)).await;
            assert_eq!(
                (reply.status, reply.body.as_str()),
                (status, words),
                "{path}"
            );
        }
    }
    let stranger = closed_page(Arc::clone(&dacs.fleet));
    for path in READS {
        let reply = call(&stranger, get(path)).await;
        assert_eq!(
            (reply.status, reply.body.as_str()),
            (Code::UNAUTHORIZED, ""),
            "{path}"
        );
    }
    dacs.stop().await;
    playing.stop().await;
}

/// A device that has not been found yet, and one whose tone control has not been read, are refused
/// in the same words by every route that has to know them.
#[tokio::test]
async fn a_device_not_found_or_not_read_yet_is_refused_in_the_same_words() {
    let unfound = web(open(), Stub::new(false, false));
    let unread = web(open(), Stub::new(true, true));
    let found_yet = r#"{"error":"dac has not been found yet"}"#;
    let read_yet = r#"{"error":"the tone control has not been read yet"}"#;
    for (page, words, asked) in [
        (
            &unfound,
            found_yet,
            &[
                ("controls/phase", r#"{"value":true}"#),
                ("volume", r#"{"raw":40}"#),
                ("volume/stop", ""),
                ("volume/gestures", r#"{"from":"p","gestures":[]}"#),
                ("eq/mode", r#"{"mode":"eq"}"#),
                ("eq/bands/1", r#"{"param":"g","step":1}"#),
                ("eq/loudness", r#"{"step":1}"#),
                ("presets/recall", r#"{"name":"Warm"}"#),
                ("presets", r#"{"name":"Mine"}"#),
                ("device-presets/recall", r#"{"slot":1}"#),
                ("device-presets/save", r#"{"slot":1,"confirm":true}"#),
                ("device-presets/apply", r#"{"name":"Warm"}"#),
            ][..],
        ),
        (
            &unread,
            read_yet,
            &[
                ("eq/bands/1", r#"{"param":"g","step":1}"#),
                ("eq/loudness", r#"{"step":1}"#),
                ("presets", r#"{"name":"Mine"}"#),
            ],
        ),
    ] {
        for (route, body) in asked {
            let reply = call(page, post(&format!("/api/v1/devices/dac/{route}"), body)).await;
            assert_eq!(
                (reply.status, reply.body.as_str()),
                (Code::CONFLICT, words),
                "{route}"
            );
        }
    }
}
