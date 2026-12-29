// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use std::sync::Arc;
use std::time::Duration;

use hyper::Method;
use svolder_ipc::config::WebConfig;
use svolder_ipc::{Request, Response};

use crate::fleet::{DaemonFleet, Fleet};
use crate::web::test_support::relay::Relay;
use crate::web::test_support::stub::Stub;
use crate::web::test_support::{
    Code, FakeDaemon, HTTPS, asks, call, fake_daemon, fake_daemon_and_device, guest_page, open,
    post, read_only_page, relinked, web,
};
use crate::writer::{Mode, Origin};
use svolder_ipc::CODE_LINK;

/// The fake's volume as the daemon reads it now.
async fn volume(dac: &FakeDaemon) -> i64 {
    let Response::Value(value) = dac
        .daemon
        .handle_from(
            Origin::Socket,
            Request::Get {
                device: None,
                key: "volume".into(),
            },
        )
        .await
    else {
        panic!("no volume");
    };
    value.raw.as_i64().expect("a step")
}

/// Set the fake's volume to `raw` as a socket client would.
async fn set_volume(dac: &FakeDaemon, raw: i64) {
    let answer = dac
        .daemon
        .handle_from(
            Origin::Socket,
            Request::Set {
                device: None,
                key: "volume".into(),
                value: raw.to_string(),
                step: 1,
                no_wait: false,
                early: false,
            },
        )
        .await;
    assert!(matches!(answer, Response::Value(_)), "{answer:?}");
}

/// The knob dragged to the top climbs instead of jumping, on the http page and on the https one:
/// three quarters at once, then a tenth of the range a second, through the writer, answered as soon
/// as the climb is on.
#[tokio::test(start_paused = true)]
async fn the_web_knob_at_the_top_climbs_instead_of_jumping() {
    let dac = fake_daemon("gungnir2-v2", "dac").await;
    let web = web(open(), Arc::clone(&dac.fleet));
    for web in [web.through(HTTPS, None), web] {
        let door = web.door();
        set_volume(&dac, 63).await;
        let path = "/api/v1/devices/dac/volume";
        let asked = asks(door, Method::POST, path, r#"{"raw":127}"#, &[]);
        let reply = call(&web, asked).await;
        assert_eq!(reply.status, Code::OK, "{door:?}: {}", reply.body);
        let said: serde_json::Value = serde_json::from_str(&reply.body).unwrap();
        assert_eq!(said["climbing"]["target"], 127, "{door:?}: {said}");
        assert!(
            volume(&dac).await <= 95,
            "{door:?}: the first write went past three quarters"
        );
        tokio::time::sleep(Duration::from_secs(1)).await;
        let after_one = volume(&dac).await;
        assert!(after_one <= 95 + 14, "{door:?}: {after_one}");
        tokio::time::sleep(Duration::from_secs(3)).await;
        assert_eq!(volume(&dac).await, 127, "{door:?}");
    }
    dac.stop().await;
}

/// On a device that walks its volume a write has landed once it is on its way: the page hears where
/// the volume ends and where it is. A press up in the middle of the walk counts from the end, and one
/// down ends a long way up where the volume is.
#[tokio::test(start_paused = true)]
async fn a_volume_on_its_way_has_landed_where_it_ends() {
    let dac = fake_daemon("kara", "pre").await;
    set_volume(&dac, 40).await;
    tokio::time::sleep(Duration::from_secs(20)).await;
    assert_eq!(volume(&dac).await, 40);
    let web = web(open(), Arc::clone(&dac.fleet));
    let mut end = 0;
    for (asked, ends) in [
        (r#"{"raw":60}"#, 60..=60),
        (r#"{"raw":61,"from":60}"#, 61..=61),
        (r#"{"raw":60,"from":61}"#, 40..=43),
    ] {
        let reply = call(&web, post("/api/v1/devices/pre/volume", asked)).await;
        assert_eq!(reply.status, Code::OK, "{asked}: {}", reply.body);
        let said: serde_json::Value = serde_json::from_str(&reply.body).unwrap();
        end = said["landed"]["raw"].as_i64().expect("a level");
        assert!(ends.contains(&end), "{asked}: {said}");
        let reads = said["landed"]["reads"].as_i64().unwrap_or(end);
        assert!((40..59).contains(&reads), "{said}");
    }
    tokio::time::sleep(Duration::from_secs(20)).await;
    assert_eq!(volume(&dac).await, end);
    dac.stop().await;
}

/// The volume's function on the Gungnir 2.
const VOLUME: svolder_proto::FunctionId = svolder_proto::FunctionId::one(10);

/// The volume the fake device `transport` is at.
fn knob(transport: &svolder_ble::FakeTransport) -> i64 {
    let device = transport.device();
    let device = device.lock().unwrap();
    device.reading(VOLUME).unwrap().as_i64().unwrap()
}

/// A daemon whose Gungnir 2 `dac` read a volume of 100, lost its link and is linked again without
/// having said a word yet: its knob was turned to 40 meanwhile, and it answers 400 ms after the
/// link came up. The pages still show 100.
async fn back_with_a_kept_volume() -> (FakeDaemon, Arc<svolder_ble::FakeTransport>) {
    let (dac, transport) = fake_daemon_and_device("gungnir2-v2", "dac").await;
    set_volume(&dac, 100).await;
    relinked(&dac, &transport, |device| {
        device.set_raw(VOLUME, svolder_proto::Value::U8(40));
    })
    .await;
    (dac, transport)
}

/// What a page is told while the device has not reported its volume on the link that is up.
const UNREPORTED: &str =
    "the device has not reported its volume since it connected; try again in a moment";

/// One step on a page that still shows the volume from before a lost link moves nothing until the
/// device has reported again, and the page is told so in plain words. From then on a step goes from
/// where the device is, whatever the page still shows.
#[tokio::test(start_paused = true)]
async fn a_step_from_a_volume_kept_from_before_the_link_is_refused() {
    for (asked, landed) in [
        (r#"{"raw":99,"from":100}"#, 39),
        (r#"{"raw":101,"from":100}"#, 41),
        (r#"{"raw":92,"from":100}"#, 32),
    ] {
        let (dac, transport) = back_with_a_kept_volume().await;
        let web = web(open(), Arc::clone(&dac.fleet));
        let reply = call(&web, post("/api/v1/devices/dac/volume", asked)).await;
        assert_eq!(knob(&transport), 40, "{asked}: {}", reply.body);
        assert_eq!(reply.status, Code::CONFLICT, "{asked}: {}", reply.body);
        assert!(reply.body.contains(UNREPORTED), "{asked}: {}", reply.body);
        tokio::time::sleep(Duration::from_secs(1)).await;
        let reply = call(&web, post("/api/v1/devices/dac/volume", asked)).await;
        assert_eq!(reply.status, Code::OK, "{asked}: {}", reply.body);
        tokio::time::sleep(Duration::from_secs(5)).await;
        assert_eq!(knob(&transport), landed, "{asked}: {}", reply.body);
        dac.stop().await;
    }
}

/// A step goes from the level its page saw: presses sent one after another add up while the page
/// still shows the level of the first, and a step never goes past the step it asked for.
#[tokio::test(start_paused = true)]
async fn a_step_goes_from_the_level_its_page_saw() {
    let dac = fake_daemon("gungnir2-v2", "dac").await;
    let web = web(open(), Arc::clone(&dac.fleet));
    for (at, asked, landed) in [
        (50, r#"{"raw":49,"from":50}"#, 49),
        (49, r#"{"raw":48,"from":50}"#, 48),
        (50, r#"{"raw":51,"from":50}"#, 51),
        (51, r#"{"raw":52,"from":50}"#, 52),
        (50, r#"{"raw":55,"from":50}"#, 55),
        (20, r#"{"raw":51,"from":50}"#, 21),
        (1, r#"{"raw":42,"from":50}"#, 0),
    ] {
        set_volume(&dac, at).await;
        let reply = call(&web, post("/api/v1/devices/dac/volume", asked)).await;
        assert_eq!(reply.status, Code::OK, "{at} {asked}: {}", reply.body);
        assert_eq!(volume(&dac).await, landed, "{at} {asked}");
    }
    dac.stop().await;
}

/// A press up on a page that has heard nothing since its press down, and so counts from the level
/// before that one, is one step from where the device is: the two end where they began, never above.
#[tokio::test(start_paused = true)]
async fn a_press_up_counted_from_before_a_press_down_ends_where_the_two_began() {
    let (dac, transport) = fake_daemon_and_device("gungnir2-v2", "dac").await;
    set_volume(&dac, 50).await;
    let web = web(open(), Arc::clone(&dac.fleet));
    let press = |asked| call(&web, post("/api/v1/devices/dac/volume", asked));
    assert_eq!(press(r#"{"raw":49,"from":50}"#).await.status, Code::OK);
    // longer than a page stands by a step it asked for
    tokio::time::sleep(Duration::from_secs(4)).await;
    assert_eq!(knob(&transport), 49);
    let watching = async {
        let mut loudest = 0;
        for _ in 0..2000 {
            loudest = loudest.max(knob(&transport));
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
        loudest
    };
    let (reply, loudest) = tokio::join!(press(r#"{"raw":51,"from":50}"#), watching);
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    assert_eq!((loudest, knob(&transport)), (50, 50), "{}", reply.body);
    dac.stop().await;
}

/// Post `asked` to `path` while another front end's lowering from 103 to 40 is on its way, which the
/// page and the daemon's reading do not show yet, and answer the volume 6 s later: it was at 103 or
/// below 42 all the while.
async fn beside_a_lowering(path: &str, asked: &'static str) -> i64 {
    let dac = fake_daemon("gungnir2-v2", "dac").await;
    set_volume(&dac, 103).await;
    let web = web(open(), Arc::clone(&dac.fleet));
    let mqtt = DaemonFleet::new(Arc::downgrade(&dac.daemon), Origin::Mqtt, Mode::Latest);
    let info = dac.fleet.resolve(Some("dac")).unwrap();
    let lowered = mqtt.glide(&info, "volume", 40);
    let asking = post(&format!("/api/v1/devices/dac/{path}"), asked);
    let (_, reply) = tokio::join!(biased; lowered, call(&web, asking));
    assert!(reply.status.is_success(), "{path} {asked}: {}", reply.body);
    for _ in 0..60 {
        let now = volume(&dac).await;
        assert!(now == 103 || now < 42, "{path} {asked}: {now}");
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let landed = volume(&dac).await;
    dac.stop().await;
    landed
}

/// A press made on the louder level while another front end's lowering is on its way goes no further
/// than itself from where the volume is heading.
#[tokio::test(start_paused = true)]
async fn a_press_never_undoes_a_lowering_on_its_way() {
    for (asked, landed) in [
        (r#"{"raw":104,"from":103}"#, 41),
        (r#"{"raw":102,"from":103}"#, 39),
        (r#"{"raw":20,"from":103}"#, 20),
    ] {
        assert_eq!(beside_a_lowering("volume", asked).await, landed, "{asked}");
    }
}

/// A Gungnir 2 whose volume `climber` has climbing to 120, somewhere between 96 and 119.
async fn climbing_to_120(climber: Origin) -> (FakeDaemon, Arc<svolder_ble::FakeTransport>) {
    let (dac, transport) = fake_daemon_and_device("gungnir2-v2", "dac").await;
    set_volume(&dac, 63).await;
    let fleet = DaemonFleet::new(Arc::downgrade(&dac.daemon), climber, Mode::Latest);
    let info = dac.fleet.resolve(Some("dac")).unwrap();
    let _ = fleet.glide(&info, "volume", 120).await;
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert!((96..120).contains(&knob(&transport)));
    (dac, transport)
}

/// A press of + during a climb, whoever's it is, is counted from the climb's target: the climb goes
/// on one step further. So does one from a page that counts from the reading, and one that the page
/// held to the top of the range or the cap leaves the climb on.
#[tokio::test(start_paused = true)]
async fn a_press_during_a_climb_goes_on_from_its_target() {
    for (climber, asked, landed) in [
        (Origin::Web, r#"{"raw":121,"from":120}"#, 121),
        (Origin::Web, r#"{"raw":121,"from":101}"#, 121),
        (Origin::Mqtt, r#"{"raw":121,"from":120}"#, 121),
        (Origin::Web, r#"{"raw":120,"from":120}"#, 120),
        (Origin::Mqtt, r#"{"raw":120,"from":120}"#, 120),
    ] {
        let (dac, transport) = climbing_to_120(climber).await;
        let web = web(open(), Arc::clone(&dac.fleet));
        let mut last = knob(&transport);
        let reply = call(&web, post("/api/v1/devices/dac/volume", asked)).await;
        assert!(reply.status.is_success(), "{asked}: {}", reply.body);
        for _ in 0..50 {
            let now = knob(&transport);
            assert!((last..=last + 2).contains(&now), "{asked}: {last} to {now}");
            last = now;
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        let ended = knob(&transport);
        assert_eq!(ended, landed, "{climber:?} {asked}: {}", reply.body);
        dac.stop().await;
    }
}

/// A press counted from a climb's target, or from the presses held before it, is one step from
/// another front end's lowering, which ended the climb: on its way or landed as the press comes.
/// The knob ends the climb as well, and a lowering after the press stands.
#[tokio::test(start_paused = true)]
async fn a_press_during_a_climb_is_one_step_from_a_lowering_that_ended_it() {
    for (order, asked, landed) in [
        ("on its way", r#"{"raw":121,"from":120}"#, 41),
        ("on its way", r#"{"raw":127,"from":126}"#, 41),
        ("landed", r#"{"raw":121,"from":120}"#, 41),
        ("the knob", r#"{"raw":121,"from":120}"#, 41),
        ("the knob, another's climb", r#"{"raw":121,"from":120}"#, 41),
        ("after", r#"{"raw":121,"from":120}"#, 40),
    ] {
        let climber = match order {
            "the knob, another's climb" => Origin::Mqtt,
            _ => Origin::Web,
        };
        let (dac, transport) = climbing_to_120(climber).await;
        transport.answer_late(Duration::from_millis(30));
        let web = web(open(), Arc::clone(&dac.fleet));
        let mqtt = DaemonFleet::new(Arc::downgrade(&dac.daemon), Origin::Mqtt, Mode::Latest);
        let info = dac.fleet.resolve(Some("dac")).unwrap();
        let lowering = async { drop(mqtt.glide(&info, "volume", 40).await) };
        let pressing = async {
            drop(call(&web, post("/api/v1/devices/dac/volume", asked)).await);
        };
        let watching = loudest_after_40(&transport);
        let (loudest, ended) = match order {
            "on its way" => tokio::join!(biased; lowering, pressing, watching).2,
            "after" => tokio::join!(biased; pressing, lowering, watching).2,
            "landed" => {
                lowering.await;
                tokio::join!(biased; pressing, watching).1
            }
            _ => {
                let turned = svolder_proto::Value::U8(40);
                transport
                    .device()
                    .lock()
                    .unwrap()
                    .set_raw(VOLUME, turned.clone());
                transport.push(&[svolder_proto::Message::status(VOLUME, turned)]);
                tokio::time::sleep(Duration::from_millis(1)).await;
                tokio::join!(biased; pressing, watching).1
            }
        };
        assert!(loudest <= landed, "{order} {asked}: {loudest}");
        assert_eq!(ended, landed, "{order} {asked}");
        dac.stop().await;
    }
}

/// Quick presses in both directions, each naming the step asked before it, end where they add up to,
/// whether the device has answered the ones before or not.
#[tokio::test(start_paused = true)]
async fn quick_presses_both_ways_add_up() {
    for (presses, landed) in [
        (vec![(49, 50), (48, 49), (49, 48)], 49),
        (vec![(49, 50), (50, 49)], 50),
    ] {
        for together in [false, true] {
            let (dac, transport) = fake_daemon_and_device("gungnir2-v2", "dac").await;
            set_volume(&dac, 50).await;
            transport.answer_late(Duration::from_millis(30));
            let web = web(open(), Arc::clone(&dac.fleet));
            let asking = presses.iter().map(|(raw, from)| {
                let body = format!(r#"{{"raw":{raw},"from":{from}}}"#);
                call(&web, post("/api/v1/devices/dac/volume", &body))
            });
            match together {
                true => drop(futures::future::join_all(asking).await),
                false => {
                    for press in asking {
                        press.await;
                    }
                }
            }
            tokio::time::sleep(Duration::from_secs(1)).await;
            assert_eq!(knob(&transport), landed, "{presses:?} {together}");
            dac.stop().await;
        }
    }
}

/// Presses down and up which the page sends as one end a climb where the first of them was made: the
/// press down is not lost in the sum.
#[tokio::test(start_paused = true)]
async fn presses_down_and_up_sent_as_one_end_a_climb() {
    for by in [0, 1] {
        let (dac, transport) = climbing_to_120(Origin::Web).await;
        let web = web(open(), Arc::clone(&dac.fleet));
        let from = knob(&transport);
        let body = format!(r#"{{"raw":{},"from":{from}}}"#, from + by);
        let reply = call(&web, post("/api/v1/devices/dac/volume", &body)).await;
        assert!(reply.status.is_success(), "{body}: {}", reply.body);
        tokio::time::sleep(Duration::from_secs(6)).await;
        assert_eq!(knob(&transport), from + by, "{body}: {}", reply.body);
        dac.stop().await;
    }
}

/// One press up, as a page's first gesture.
const GESTURE: &str = r#"{"from":"p","gestures":[{"n":1,"do":"press","by":1}]}"#;

/// Gestures are answered as soon as they are taken, with how far and with where the volume goes; the
/// device has it a moment later. Sent again they are answered the same, and nothing moves.
#[tokio::test(start_paused = true)]
async fn gestures_are_answered_as_they_are_taken_and_taken_once() {
    let (dac, transport) = fake_daemon_and_device("gungnir2-v2", "dac").await;
    set_volume(&dac, 40).await;
    let web = web(open(), Arc::clone(&dac.fleet));
    let two =
        r#"{"from":"p","gestures":[{"n":1,"do":"press","by":1},{"n":2,"do":"press","by":1}]}"#;
    let route = "/api/v1/devices/dac/volume/gestures";
    for _ in 0..2 {
        let reply = call(&web, post(route, two)).await;
        assert_eq!(reply.status, Code::OK, "{}", reply.body);
        let said: serde_json::Value = serde_json::from_str(&reply.body).expect("JSON");
        assert_eq!(said["taken"], 2);
        assert_eq!(said["goal"]["raw"], 42);
        assert_eq!(said["goal"]["hands"][0]["from"], "p");
        assert_eq!(said["goal"]["hands"][0]["taken"], 2);
        tokio::time::sleep(Duration::from_secs(1)).await;
        assert_eq!(knob(&transport), 42);
    }
    dac.stop().await;
}

/// Where nobody can say whether the gestures were taken, the answer is that of a failure and no refusal:
/// after a refusal a page takes them for not done, and after a failure it sends them again.
#[tokio::test]
async fn gestures_that_nobody_answers_for_are_not_refused() {
    let web = web(open(), Stub::new(true, true));
    let reply = call(&web, post("/api/v1/devices/dac/volume/gestures", GESTURE)).await;
    assert_eq!(reply.status, Code::SERVICE_UNAVAILABLE, "{}", reply.body);
    assert!(reply.body.contains("no daemon"), "{}", reply.body);
}

/// The page's cap clamps a level by gestures as it clamps one by the volume's own route.
#[tokio::test(start_paused = true)]
async fn the_cap_holds_for_gestures() {
    let (dac, transport) = fake_daemon_and_device("gungnir2-v2", "dac").await;
    set_volume(&dac, 40).await;
    let capped = WebConfig {
        max_volume_db: Some(-30.0),
        ..open()
    };
    let web = web(capped, Arc::clone(&dac.fleet));
    let route = "/api/v1/devices/dac/volume";
    let level = call(&web, post(route, r#"{"raw":120}"#)).await;
    let level: serde_json::Value = serde_json::from_str(&level.body).expect("JSON");
    set_volume(&dac, 40).await;
    let far = r#"{"from":"p","gestures":[{"n":1,"do":"level","raw":120,"shown":40}]}"#;
    let reply = call(&web, post(&format!("{route}/gestures"), far)).await;
    let said: serde_json::Value = serde_json::from_str(&reply.body).expect("JSON");
    assert_eq!(said["goal"]["raw"], level["landed"]["raw"]);
    tokio::time::sleep(Duration::from_secs(10)).await;
    assert_eq!(Some(knob(&transport)), said["goal"]["raw"].as_i64());
    dac.stop().await;
}

/// Under a cap below every step no gesture raises the volume, which the page is told, and one that
/// lowers still does, to the quietest step.
#[tokio::test(start_paused = true)]
async fn a_cap_below_every_step_lets_gestures_lower_the_volume() {
    let pre = fake_daemon("freya2", "pre").await;
    set_volume(&pre, 40).await;
    let capped = WebConfig {
        max_volume_db: Some(-200.0),
        ..open()
    };
    let web = web(capped, Arc::clone(&pre.fleet));
    let route = "/api/v1/devices/pre/volume/gestures";
    for (body, status, ends) in [
        (GESTURE, Code::CONFLICT, 40),
        (r#"{"from":"p","gestures":[]}"#, Code::OK, 40),
        (
            r#"{"from":"p","gestures":[{"n":1,"do":"press","by":1},{"n":2,"do":"press","by":-1}]}"#,
            Code::OK,
            0,
        ),
    ] {
        let reply = call(&web, post(route, body)).await;
        assert_eq!(reply.status, status, "{}", reply.body);
        assert_eq!(
            status == Code::CONFLICT,
            reply.body.contains("max_volume_db")
        );
        tokio::time::sleep(Duration::from_secs(1)).await;
        assert_eq!(volume(&pre).await, ends, "{body}");
    }
    pre.stop().await;
}

/// A touch on the dial, which asks for no change, leaves another front end's lowering on its way as
/// it is.
#[tokio::test(start_paused = true)]
async fn a_touch_never_undoes_a_lowering_on_its_way() {
    assert_eq!(beside_a_lowering("volume/stop", "{}").await, 40);
}

/// The highest the volume of `transport`'s device was over the next 6 s, looked at every millisecond
/// from when it was first at 40, and where it ended.
async fn loudest_after_40(transport: &svolder_ble::FakeTransport) -> (i64, i64) {
    let mut loudest = None;
    for _ in 0..6000 {
        let now = knob(transport);
        if loudest.is_some() || now == 40 {
            loudest = loudest.max(Some(now));
        }
        tokio::time::sleep(Duration::from_millis(1)).await;
    }
    (loudest.expect("the lowering lands"), knob(transport))
}

/// A press on the page or a step from the socket made right after a reconnect, while the daemon has
/// written another front end's lowering and the device's answer to it is still on its way, never
/// takes the volume back up: the device's older report, which the wait for another control's echo
/// took in, is no level to step from.
#[tokio::test(start_paused = true)]
async fn a_step_behind_a_lowering_not_yet_read_back_never_undoes_it() {
    for late in [30, 80] {
        for (origin, asked, landed) in [
            (Origin::Web, r#"{"raw":109,"from":110}"#, 39),
            (Origin::Web, r#"{"raw":111,"from":110}"#, 40),
            (Origin::Socket, "down", 39),
            (Origin::Socket, "up", 41),
        ] {
            let (dac, transport) = fake_daemon_and_device("gungnir2-v2", "dac").await;
            set_volume(&dac, 110).await;
            transport.answer_late(Duration::from_millis(late));
            relinked(&dac, &transport, |_| {}).await;
            let web = web(open(), Arc::clone(&dac.fleet));
            let socket = |key: &str, value: &str, no_wait| {
                let request = Request::Set {
                    device: None,
                    key: key.into(),
                    value: value.into(),
                    step: 1,
                    no_wait,
                    early: false,
                };
                dac.daemon.handle_from(Origin::Socket, request)
            };
            let stepped = async {
                match origin {
                    Origin::Socket => drop(socket("volume", asked, true).await),
                    _ => drop(call(&web, post("/api/v1/devices/dac/volume", asked)).await),
                }
            };
            let (_, _, (), (loudest, ended)) = tokio::join!(
                biased;
                socket("input", "aes", false),
                socket("volume", "40", true),
                stepped,
                loudest_after_40(&transport)
            );
            assert!(loudest <= landed.max(40), "{late} ms {asked}: {loudest}");
            assert_eq!(ended, landed, "{late} ms {asked}");
            dac.stop().await;
        }
    }
}

/// A level at or below a volume kept from before a lost link never takes the volume above where the
/// device is: it waits until the device says so. A step of a drag, sent with the drag's number, is
/// answered at once that it waits, and that drag raises nothing until it has come down to the
/// device's level; any other level, or an older page's step, which names no level it goes from, is
/// answered with the reading.
#[tokio::test(start_paused = true)]
async fn a_level_below_a_kept_volume_waits_for_the_device_and_is_no_rise() {
    for (steps, waits, ends) in [
        (vec![r#"{"raw":99}"#], false, 40),
        (vec![r#"{"raw":100}"#], false, 40),
        (vec![r#"{"raw":30}"#], false, 30),
        (vec![r#"{"raw":99,"drag":7}"#], true, 40),
        (
            vec![r#"{"raw":99,"drag":7}"#, r#"{"raw":30,"drag":7}"#],
            true,
            30,
        ),
        (
            vec![r#"{"raw":30,"drag":7}"#, r#"{"raw":80,"drag":7}"#],
            true,
            40,
        ),
    ] {
        let (dac, transport) = back_with_a_kept_volume().await;
        let web = web(open(), Arc::clone(&dac.fleet));
        let device = Arc::clone(&transport);
        let watched = tokio::spawn(async move {
            let mut loudest = knob(&device);
            for _ in 0..4000 {
                tokio::time::sleep(Duration::from_millis(1)).await;
                loudest = loudest.max(knob(&device));
            }
            loudest
        });
        for step in &steps {
            let started = tokio::time::Instant::now();
            let reply = call(&web, post("/api/v1/devices/dac/volume", step)).await;
            assert_eq!(reply.status, Code::OK, "{step}: {}", reply.body);
            let said: serde_json::Value = serde_json::from_str(&reply.body).unwrap();
            let asked: serde_json::Value = serde_json::from_str(step).unwrap();
            let (told, raw) = match waits {
                true => (&said["waiting"], &asked["raw"]),
                false => (&said["landed"], &serde_json::json!(ends)),
            };
            assert_eq!(&told["raw"], raw, "{step}: {said}");
            assert!(told["text"].is_string(), "{step}: {said}");
            assert_eq!(started.elapsed().is_zero(), waits, "{step}");
        }
        let loudest = watched.await.expect("the levels");
        assert_eq!((loudest, knob(&transport)), (40, ends), "{steps:?}");
        if waits {
            let step = r#"{"raw":90,"drag":7}"#;
            let reply = call(&web, post("/api/v1/devices/dac/volume", step)).await;
            assert_eq!(
                knob(&transport),
                if ends < 40 { 90 } else { 40 },
                "{steps:?}, then {step}: {}",
                reply.body
            );
        }
        dac.stop().await;
    }
}

/// A finger that takes hold of the needle where the volume is shown asks for nothing. Its drag goes
/// from there, so it raises nothing on its way down to the level the device turns out to have.
#[tokio::test(start_paused = true)]
async fn a_finger_that_takes_hold_writes_nothing_and_its_drag_down_is_no_rise() {
    let (dac, transport) = back_with_a_kept_volume().await;
    let web = web(open(), Arc::clone(&dac.fleet));
    let path = "/api/v1/devices/dac/volume";
    let held = call(&web, post(path, r#"{"raw":100,"drag":7,"hold":true}"#)).await;
    assert_eq!(held.status, Code::NO_CONTENT, "{}", held.body);
    tokio::time::sleep(Duration::from_secs(5)).await;
    assert_eq!(knob(&transport), 40);
    for (step, level) in [(98, 40), (60, 40), (30, 30), (50, 50)] {
        let body = format!(r#"{{"raw":{step},"drag":7}}"#);
        let reply = call(&web, post(path, &body)).await;
        let said: serde_json::Value = serde_json::from_str(&reply.body).unwrap();
        assert_eq!(said["landed"]["raw"], level, "{step}: {said}");
        assert_eq!(knob(&transport), level, "{step}");
    }
    dac.stop().await;
}

/// A touch on the dial writes no level kept from before a lost link: there is nothing to hold the
/// volume at until the device reports.
#[tokio::test(start_paused = true)]
async fn a_touch_does_not_write_a_volume_kept_from_before_the_link() {
    let (dac, transport) = back_with_a_kept_volume().await;
    let web = web(open(), Arc::clone(&dac.fleet));
    let reply = call(&web, post("/api/v1/devices/dac/volume/stop", "{}")).await;
    assert_eq!(knob(&transport), 40, "{}", reply.body);
    assert_eq!(reply.status, Code::CONFLICT, "{}", reply.body);
    assert!(reply.body.contains(UNREPORTED), "{}", reply.body);
    tokio::time::sleep(Duration::from_secs(5)).await;
    assert_eq!(knob(&transport), 40);
    let reply = call(&web, post("/api/v1/devices/dac/volume/stop", "{}")).await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    assert_eq!(knob(&transport), 40);
    dac.stop().await;
}

/// A touch on the dial during another front end's climb stops it where the device is: nothing
/// above that level is written afterwards.
#[tokio::test(start_paused = true)]
async fn a_web_touch_stops_another_front_ends_climb() {
    let dac = fake_daemon("gungnir2-v2", "dac").await;
    set_volume(&dac, 63).await;
    let mqtt = DaemonFleet::new(Arc::downgrade(&dac.daemon), Origin::Mqtt, Mode::Latest);
    let info = dac.fleet.resolve(Some("dac")).unwrap();
    let _ = mqtt.glide(&info, "volume", 127).await;
    tokio::time::sleep(Duration::from_millis(600)).await;
    let web = web(open(), Arc::clone(&dac.fleet));
    let reply = call(&web, post("/api/v1/devices/dac/volume/stop", "{}")).await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    let stopped = volume(&dac).await;
    tokio::time::sleep(Duration::from_secs(4)).await;
    assert!(
        volume(&dac).await <= stopped + 1,
        "the climb went on after the touch"
    );
    assert!(volume(&dac).await < 127);
    dac.stop().await;
}

/// Two pages dragging the knob at once are both the web's: one climb, steered, never two jumps
/// to three quarters and never faster than a tenth of the range a second. The second page's raise
/// comes while the climb is above three quarters, so it must steer the climb, not jump again.
#[tokio::test(start_paused = true)]
async fn two_pages_dragging_the_knob_at_once_steer_one_climb() {
    let dac = fake_daemon("gungnir2-v2", "dac").await;
    set_volume(&dac, 40).await;
    let web = web(open(), Arc::clone(&dac.fleet));
    let first = call(&web, post("/api/v1/devices/dac/volume", r#"{"raw":110}"#)).await;
    assert!(first.status.is_success(), "{first:?}");
    let mut seen = vec![volume(&dac).await];
    assert_eq!(seen[0], 95, "the first raise is at most three quarters");
    let mut posted = false;
    for tick in 0..60 {
        tokio::time::sleep(Duration::from_millis(100)).await;
        if tick == 3 {
            let second = call(&web, post("/api/v1/devices/dac/volume", r#"{"raw":127}"#)).await;
            assert!(second.status.is_success(), "{second:?}");
            posted = true;
        }
        seen.push(volume(&dac).await);
    }
    assert!(posted);
    for pair in seen.windows(2) {
        let (last, now) = (pair[0], pair[1]);
        assert!(now >= last, "a drop from {last} to {now}: {seen:?}");
        assert!(now - last <= 2, "a jump from {last} to {now}: {seen:?}");
    }
    // A tenth of the range is 12.7 steps a second: 14 leaves room for the tick that lands between.
    for window in seen.windows(11) {
        assert!(
            window[10] - window[0] <= 14,
            "faster than the climb: {seen:?}"
        );
    }
    assert_eq!(*seen.last().unwrap(), 127, "{seen:?}");
    dac.stop().await;
}

/// A cap no step is at or below refuses a raise with the cap's words, and writes nothing. The
/// Freya 2's volume runs from −80 dB with no silence, so −200 dB is below every step (a
/// Gungnir 2's bottom step is silence, which is below any cap).
#[tokio::test]
async fn a_cap_below_every_step_refuses_the_raise_with_its_words() {
    let pre = fake_daemon("freya2", "pre").await;
    set_volume(&pre, 40).await;
    let capped = WebConfig {
        max_volume_db: Some(-200.0),
        ..open()
    };
    let web = web(capped, Arc::clone(&pre.fleet));
    let reply = call(&web, post("/api/v1/devices/pre/volume", r#"{"raw":100}"#)).await;
    assert_eq!(reply.status, Code::CONFLICT, "{}", reply.body);
    assert!(reply.body.contains("max_volume_db"), "{}", reply.body);
    assert_eq!(volume(&pre).await, 40);
    pre.stop().await;
}

/// Under that cap a lowering from the page is not refused: it reaches the device at the quietest
/// step through the writer, and a raise from there is still refused.
#[tokio::test]
async fn a_cap_below_every_step_lets_the_page_turn_the_volume_down_to_the_quietest_step() {
    let pre = fake_daemon("freya2", "pre").await;
    set_volume(&pre, 40).await;
    let capped = WebConfig {
        max_volume_db: Some(-200.0),
        ..open()
    };
    let web = web(capped, Arc::clone(&pre.fleet));
    let lower = call(&web, post("/api/v1/devices/pre/volume", r#"{"raw":20}"#)).await;
    assert_eq!(lower.status, Code::OK, "{}", lower.body);
    assert_eq!(volume(&pre).await, 0);
    let raise = call(&web, post("/api/v1/devices/pre/volume", r#"{"raw":30}"#)).await;
    assert_eq!(raise.status, Code::CONFLICT, "{}", raise.body);
    assert_eq!(volume(&pre).await, 0);
    pre.stop().await;
}

/// In the middle of a walk down the page's level is judged from where the walk ends: below what the
/// device reads at that moment, it may be a raise that this cap does not let through.
#[tokio::test(start_paused = true)]
async fn a_level_in_the_middle_of_a_walk_down_is_judged_from_its_end() {
    let pre = fake_daemon("kara", "pre").await;
    set_volume(&pre, 60).await;
    tokio::time::sleep(Duration::from_secs(40)).await;
    set_volume(&pre, 10).await;
    let capped = WebConfig {
        max_volume_db: Some(-200.0),
        ..open()
    };
    let web = web(capped, Arc::clone(&pre.fleet));
    let raise = call(&web, post("/api/v1/devices/pre/volume", r#"{"raw":30}"#)).await;
    assert!(volume(&pre).await > 30);
    assert_eq!(raise.status, Code::CONFLICT, "{}", raise.body);
    tokio::time::sleep(Duration::from_secs(40)).await;
    assert_eq!(volume(&pre).await, 10);
    pre.stop().await;
}

/// A raw step outside the volume's range is refused with 422 and the volume stays where it was;
/// so is the stop of a device with no volume (404).
#[tokio::test]
async fn a_volume_step_out_of_range_is_refused_and_a_device_without_volume_is_not_found() {
    let dac = fake_daemon("gungnir2-v2", "dac").await;
    set_volume(&dac, 40).await;
    let page = web(open(), Arc::clone(&dac.fleet));
    for body in [r#"{"raw":128}"#, r#"{"raw":-1}"#] {
        let reply = call(&page, post("/api/v1/devices/dac/volume", body)).await;
        assert_eq!(
            reply.status,
            Code::UNPROCESSABLE_ENTITY,
            "{body}: {}",
            reply.body
        );
    }
    let reply = call(
        &page,
        post("/api/v1/devices/dac/controls/volume", r#"{"raw":200}"#),
    )
    .await;
    assert_eq!(reply.status, Code::UNPROCESSABLE_ENTITY, "{}", reply.body);
    assert_eq!(volume(&dac).await, 40);
    dac.stop().await;
    let amp = fake_daemon("tyr", "amp").await;
    let page = web(open(), Arc::clone(&amp.fleet));
    let reply = call(&page, post("/api/v1/devices/amp/volume/stop", "{}")).await;
    assert_eq!(reply.status, Code::NOT_FOUND, "{}", reply.body);
    amp.stop().await;
}

/// A cap clamps a raise to it.
#[tokio::test]
async fn the_cap_clamps_the_knob() {
    let dac = fake_daemon("gungnir2-v2", "dac").await;
    set_volume(&dac, 40).await;
    let web = web(
        WebConfig {
            max_volume_db: Some(-30.0),
            ..open()
        },
        Arc::clone(&dac.fleet),
    );
    let reply = call(&web, post("/api/v1/devices/dac/volume", r#"{"raw":90}"#)).await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    let raw = volume(&dac).await;
    let profile = dac
        .fleet
        .profile(&dac.fleet.resolve(Some("dac")).unwrap())
        .unwrap();
    let control = svolder_profiles::roles::volume(&profile).unwrap();
    let db = svolder_profiles::roles::step_value(control, raw).unwrap();
    assert!(db <= -30.0, "{db}");
    dac.stop().await;
}

/// A select by name, a toggle as a bool and a centred level from its centre are written, and the
/// answer carries the device's echo and the part that holds them.
#[tokio::test]
async fn controls_are_written_and_answered_with_the_echo() {
    let dac = fake_daemon("gungnir2-v2", "dac").await;
    let web = web(open(), Arc::clone(&dac.fleet));
    let reply = call(
        &web,
        post(
            "/api/v1/devices/dac/controls/input",
            r#"{"value":"Optical"}"#,
        ),
    )
    .await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    let said: serde_json::Value = serde_json::from_str(&reply.body).unwrap();
    let input = said["parts"]["controls"]
        .as_array()
        .and_then(|controls| controls.iter().find(|c| c["key"] == "input"))
        .unwrap_or_else(|| panic!("the controls part holds the input: {said}"));
    let optical = input["options"]
        .as_array()
        .and_then(|options| options.iter().find(|o| o["label"] == "Optical"))
        .expect("Optical");
    assert_eq!(optical["on"], true, "{input}");
    let reply = call(
        &web,
        post("/api/v1/devices/dac/controls/phase", r#"{"value":true}"#),
    )
    .await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    let reply = call(
        &web,
        post("/api/v1/devices/dac/controls/balance", r#"{"value":-5}"#),
    )
    .await;
    let said: serde_json::Value = serde_json::from_str(&reply.body).unwrap();
    assert_eq!((&said["raw"], &said["text"]), (&59.into(), &"−5".into()));
    assert!(said["parts"].is_object(), "{said}");
    let reply = call(
        &web,
        post("/api/v1/devices/dac/controls/balance", r#"{"raw":70}"#),
    )
    .await;
    let said: serde_json::Value = serde_json::from_str(&reply.body).unwrap();
    assert_eq!(said["raw"], 70);
    for (key, body) in [
        ("input", r#"{"value":"Nowhere"}"#),
        ("phase", r#"{"value":"on"}"#),
        ("sample_rate", r#"{"value":1}"#),
        ("nope", r#"{"value":1}"#),
        ("balance", r#"{"value":99}"#),
    ] {
        let reply = call(
            &web,
            post(&format!("/api/v1/devices/dac/controls/{key}"), body),
        )
        .await;
        assert!(
            reply.status.is_client_error(),
            "{key} {body}: {:?}",
            reply.status
        );
        assert!(reply.body.contains("\"error\""), "{key}: {}", reply.body);
    }
    dac.stop().await;
}

/// A control write answers its echo and the parts it changed: the controls, which hold the toggle
/// as it reads now.
#[tokio::test]
async fn a_control_write_answers_its_echo_and_its_parts() {
    let dac = fake_daemon("gungnir2-v2", "dac").await;
    let web = web(open(), Arc::clone(&dac.fleet));
    let reply = call(
        &web,
        post("/api/v1/devices/dac/controls/phase", r#"{"value":true}"#),
    )
    .await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    let said: serde_json::Value = serde_json::from_str(&reply.body).unwrap();
    assert_eq!(said["raw"], 1, "{said}");
    let controls = said["parts"]["controls"].as_array().expect("controls part");
    let phase = controls
        .iter()
        .find(|c| c["key"] == "phase")
        .expect("the phase toggle");
    assert_eq!(phase["kind"], "toggle");
    assert_eq!(phase["on"], true, "{phase}");
    assert!(said.get("toast").is_none(), "{said}");
    dac.stop().await;
}

/// A control answers with the part that holds it: an amp's switches are in the power part, a
/// DAC's in the controls, whatever the request carries; the page's press names no target.
#[tokio::test]
async fn a_control_answers_with_the_part_that_holds_it() {
    let dac = fake_daemon("gungnir2-v2", "dac").await;
    let web = web(open(), Arc::clone(&dac.fleet));
    // A press from a page that still sends htmx's headers is answered as any other.
    let mut press = post("/api/v1/devices/dac/controls/phase", r#"{"value":true}"#);
    press
        .headers_mut()
        .insert("hx-target", "part-power".parse().unwrap());
    let reply = call(&web, press).await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    let said: serde_json::Value = serde_json::from_str(&reply.body).unwrap();
    assert!(said["parts"]["controls"].is_array(), "{said}");
    assert!(
        said["parts"].get("power").is_none(),
        "no power part here: {said}"
    );
    dac.stop().await;
    let amp = fake_daemon("aegir2", "amp").await;
    let amp_web = self::web(open(), Arc::clone(&amp.fleet));
    let aegir = crate::test_support::profile_named("aegir2");
    let switch = aegir
        .controls
        .iter()
        .find(|c| {
            c.kind == svolder_profiles::ControlKind::Toggle && !c.powers_output && !c.auto_off
        })
        .expect("a switch of the amp");
    let path = format!("/api/v1/devices/amp/controls/{}", switch.key);
    let reply = call(&amp_web, post(&path, r#"{"value":true}"#)).await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    let said: serde_json::Value = serde_json::from_str(&reply.body).unwrap();
    let toggles = said["parts"]["power"]["toggles"]
        .as_array()
        .expect("the power part");
    let held = toggles.iter().find(|t| t["key"] == switch.key.as_str());
    assert!(
        held.is_some(),
        "the amp's switches are in the power part: {said}"
    );
    amp.stop().await;
}

/// A write answers JSON, whatever the request carries: one that comes with htmx's headers is
/// answered as any other: a write's answer is JSON for the page to draw from.
#[tokio::test]
async fn every_write_answers_json_even_from_htmx() {
    let dac = fake_daemon("gungnir2-v2", "dac").await;
    let web = web(open(), Arc::clone(&dac.fleet));
    let from_htmx = |path: &str, body: &str| {
        let mut request = post(path, body);
        let headers = request.headers_mut();
        headers.insert("hx-request", "true".parse().unwrap());
        headers.insert("hx-target", "part-controls".parse().unwrap());
        request
    };
    for (path, body) in [
        ("/api/v1/devices/dac/volume", r#"{"raw":40}"#),
        ("/api/v1/devices/dac/controls/phase", r#"{"value":true}"#),
        ("/api/v1/devices/dac/eq/mode", r#"{"mode":"eq"}"#),
        (
            "/api/v1/devices/dac/eq/bands/1",
            r#"{"param":"g","step":1}"#,
        ),
        ("/api/v1/devices/dac/presets/recall", r#"{"name":"Warm"}"#),
        ("/api/v1/devices/dac/presets", r#"{"name":"Mine"}"#),
    ] {
        let reply = call(&web, from_htmx(path, body)).await;
        assert_eq!(reply.status, Code::OK, "{path}: {}", reply.body);
        assert_eq!(
            reply.header("content-type"),
            Some("application/json"),
            "{path}"
        );
        assert!(reply.header("hx-trigger").is_none(), "{path}");
        let said: serde_json::Value = serde_json::from_str(&reply.body)
            .unwrap_or_else(|e| panic!("{path}: {e}: {}", reply.body));
        assert!(said.is_object(), "{path}: {said}");
    }
    dac.stop().await;
    let loki = fake_daemon("lokimax", "Loki Max").await;
    let loki_web = self::web(open(), Arc::clone(&loki.fleet));
    for (path, body) in [
        (
            "/api/v1/devices/Loki%20Max/device-presets/recall",
            r#"{"slot":2}"#,
        ),
        (
            "/api/v1/devices/Loki%20Max/device-presets/save",
            r#"{"slot":2,"confirm":true}"#,
        ),
        (
            "/api/v1/devices/Loki%20Max/device-presets/apply",
            r#"{"name":"Bass Boost"}"#,
        ),
    ] {
        let reply = call(&loki_web, from_htmx(path, body)).await;
        assert_eq!(reply.status, Code::OK, "{path}: {}", reply.body);
        assert_eq!(
            reply.header("content-type"),
            Some("application/json"),
            "{path}"
        );
        assert!(reply.header("hx-trigger").is_none(), "{path}");
        let said: serde_json::Value = serde_json::from_str(&reply.body).unwrap();
        assert!(said["toast"].is_string(), "{path}: {said}");
    }
    loki.stop().await;
}

/// A guest's write is refused 401, a page with writes off 403, each saying so; the device is
/// not touched.
#[tokio::test]
async fn a_guest_and_a_read_only_page_cannot_write() {
    let dac = fake_daemon("gungnir2-v2", "dac").await;
    set_volume(&dac, 40).await;
    let guests = guest_page(Arc::clone(&dac.fleet));
    let reply = call(&guests, post("/api/v1/devices/dac/volume", r#"{"raw":50}"#)).await;
    assert_eq!(reply.status, Code::UNAUTHORIZED);
    assert!(
        reply.body.contains("Sign in to change this"),
        "{}",
        reply.body
    );
    let read_only = read_only_page(Arc::clone(&dac.fleet));
    for (path, body) in [
        ("/api/v1/devices/dac/volume", r#"{"raw":50}"#),
        ("/api/v1/devices/dac/controls/mute", r#"{"value":true}"#),
        ("/api/v1/devices/dac/connect", "{}"),
        ("/api/v1/devices/dac/identify", "{}"),
    ] {
        let reply = call(&read_only, post(path, body)).await;
        assert_eq!(reply.status, Code::FORBIDDEN, "{path}");
        assert!(
            reply.body.contains("Read-only: [web] writes is off"),
            "{}",
            reply.body
        );
    }
    assert_eq!(volume(&dac).await, 40);
    dac.stop().await;
}

/// A guest is refused 401 on every write route, whatever it posts, and nothing is written.
#[tokio::test]
async fn a_guest_is_refused_on_every_write_route() {
    let dac = fake_daemon("gungnir2-v2", "dac").await;
    set_volume(&dac, 40).await;
    let guests = guest_page(Arc::clone(&dac.fleet));
    for (path, body) in [
        ("/api/v1/devices/dac/volume", r#"{"raw":50}"#),
        ("/api/v1/devices/dac/volume/stop", "{}"),
        ("/api/v1/devices/dac/volume/gestures", GESTURE),
        ("/api/v1/devices/dac/connect", "{}"),
        ("/api/v1/devices/dac/identify", "{}"),
        ("/api/v1/devices/dac/controls/mute", r#"{"value":true}"#),
        ("/api/v1/devices/dac/controls/volume", r#"{"raw":50}"#),
        (
            "/api/v1/devices/dac/controls/input",
            r#"{"value":"Optical"}"#,
        ),
        ("/api/v1/hops", r#"{"name":"Amp","kind":"amp"}"#),
        ("/api/v1/hops/edit", r#"{"id":"Amp","note":"x"}"#),
        ("/api/v1/hops/remove", r#"{"id":"Amp"}"#),
        ("/api/v1/hops/move", r#"{"id":"Amp","to":0}"#),
        ("/api/v1/host/volume", r#"{"pct":50}"#),
        ("/api/v1/host/mute", r#"{"muted":true}"#),
        ("/api/v1/host/eq", r#"{"on":true}"#),
        ("/api/v1/host/eq/preset", r#"{"name":"Warm"}"#),
        (
            "/api/v1/host/eq/points",
            r#"{"type":"PK","f":1000,"g":3,"q":1}"#,
        ),
        ("/api/v1/host/eq/points/1", r#"{"g":2,"done":true}"#),
        ("/api/v1/host/eq/points/1/remove", "{}"),
    ] {
        let reply = call(&guests, post(path, body)).await;
        assert_eq!(reply.status, Code::UNAUTHORIZED, "{path}: {}", reply.body);
    }
    assert_eq!(volume(&dac).await, 40);
    dac.stop().await;
}

/// Every route under `api/v1` that writes, with a body it would accept, and the writer's GET of
/// the configured devices (a writer's view: units, pins, the default).
const WRITE_ROUTES: &[(&str, &str, &str)] = &[
    ("GET", "/api/v1/devices", ""),
    ("POST", "/api/v1/devices", r#"{"unit":"AA:BB","name":"x"}"#),
    ("POST", "/api/v1/devices/dac/edit", r#"{"name":"y"}"#),
    ("POST", "/api/v1/devices/dac/remove", "{}"),
    ("POST", "/api/v1/devices/dac/default", "{}"),
    ("POST", "/api/v1/devices/dac/volume", r#"{"raw":50}"#),
    ("POST", "/api/v1/devices/dac/volume/stop", "{}"),
    ("POST", "/api/v1/devices/dac/volume/gestures", GESTURE),
    ("POST", "/api/v1/devices/dac/connect", "{}"),
    ("POST", "/api/v1/devices/dac/identify", "{}"),
    (
        "POST",
        "/api/v1/devices/dac/controls/mute",
        r#"{"value":true}"#,
    ),
    (
        "POST",
        "/api/v1/devices/dac/controls/volume",
        r#"{"raw":50}"#,
    ),
    (
        "POST",
        "/api/v1/devices/dac/controls/input",
        r#"{"value":"Optical"}"#,
    ),
    ("POST", "/api/v1/devices/dac/eq/mode", r#"{"mode":"tone"}"#),
    ("POST", "/api/v1/devices/dac/eq/bands/0", r#"{"value":1}"#),
    ("POST", "/api/v1/devices/dac/eq/loudness", r#"{"on":true}"#),
    (
        "POST",
        "/api/v1/devices/dac/presets/recall",
        r#"{"name":"Flat"}"#,
    ),
    ("POST", "/api/v1/devices/dac/presets", r#"{"name":"Mine"}"#),
    (
        "POST",
        "/api/v1/devices/dac/presets/rename",
        r#"{"from":"a","to":"b"}"#,
    ),
    (
        "POST",
        "/api/v1/devices/dac/presets/delete",
        r#"{"name":"Mine"}"#,
    ),
    (
        "POST",
        "/api/v1/devices/dac/device-presets/recall",
        r#"{"slot":1}"#,
    ),
    (
        "POST",
        "/api/v1/devices/dac/device-presets/save",
        r#"{"slot":1}"#,
    ),
    (
        "POST",
        "/api/v1/devices/dac/device-presets/apply",
        r#"{"slot":1}"#,
    ),
    ("POST", "/api/v1/hops", r#"{"name":"Amp","kind":"amp"}"#),
    ("POST", "/api/v1/hops/edit", r#"{"id":"Amp","note":"x"}"#),
    ("POST", "/api/v1/hops/remove", r#"{"id":"Amp"}"#),
    ("POST", "/api/v1/hops/move", r#"{"id":"Amp","to":0}"#),
    ("POST", "/api/v1/host/volume", r#"{"pct":50}"#),
    ("POST", "/api/v1/host/mute", r#"{"muted":true}"#),
    ("POST", "/api/v1/host/press", r#"{"key":"play"}"#),
    ("POST", "/api/v1/host/eq", r#"{"on":true}"#),
    ("POST", "/api/v1/host/eq/preset", r#"{"name":"Warm"}"#),
    (
        "POST",
        "/api/v1/host/eq/points",
        r#"{"type":"PK","f":1000,"g":3,"q":1}"#,
    ),
    ("POST", "/api/v1/host/eq/points/1", r#"{"g":2,"done":true}"#),
    ("POST", "/api/v1/host/eq/points/1/remove", "{}"),
    ("POST", "/api/v1/autoeq/search", r#"{"query":"hd 650"}"#),
    ("POST", "/api/v1/autoeq/preview", "{}"),
    ("POST", "/api/v1/autoeq/import", "{}"),
    ("POST", "/api/v1/autoeq/upload", "{}"),
    ("POST", "/api/v1/walk", "{}"),
    ("POST", "/api/v1/walk/job/answer", "{}"),
    ("POST", "/api/v1/walk/job/back", "{}"),
    ("POST", "/api/v1/walk/job/cancel", "{}"),
];

/// A request of one of [`WRITE_ROUTES`].
fn write_request(method: &str, path: &str, body: &str) -> hyper::Request<axum::body::Body> {
    match method {
        "GET" => crate::web::test_support::get(path),
        _ => post(path, body),
    }
}

/// The bytes of the daemon's configuration file, or nothing when there is none.
fn config_bytes(dac: &FakeDaemon) -> Option<Vec<u8>> {
    std::fs::read(dac.dir.join("config.toml")).ok()
}

/// A guest is refused 401 on every write route and the writer's device list, and nothing
/// changes: the volume, the configuration file's bytes.
#[tokio::test(start_paused = true)]
async fn a_guest_is_refused_on_every_route_that_writes() {
    let dac = fake_daemon("gungnir2-v2", "dac").await;
    set_volume(&dac, 40).await;
    let guests = guest_page(Arc::clone(&dac.fleet));
    let before = config_bytes(&dac);
    for (method, path, body) in WRITE_ROUTES {
        let reply = call(&guests, write_request(method, path, body)).await;
        assert_eq!(
            reply.status,
            Code::UNAUTHORIZED,
            "{method} {path}: {}",
            reply.body
        );
    }
    assert_eq!(volume(&dac).await, 40);
    assert_eq!(config_bytes(&dac), before);
    dac.stop().await;
}

/// A signed-in page with `[web] writes` off is refused 403 on every write route and the
/// writer's device list, and nothing changes.
#[tokio::test(start_paused = true)]
async fn a_page_with_writes_off_is_refused_on_every_route_that_writes() {
    let dac = fake_daemon("gungnir2-v2", "dac").await;
    set_volume(&dac, 40).await;
    let read_only = read_only_page(Arc::clone(&dac.fleet));
    let before = config_bytes(&dac);
    for (method, path, body) in WRITE_ROUTES {
        let reply = call(&read_only, write_request(method, path, body)).await;
        assert_eq!(
            reply.status,
            Code::FORBIDDEN,
            "{method} {path}: {}",
            reply.body
        );
    }
    assert_eq!(volume(&dac).await, 40);
    assert_eq!(config_bytes(&dac), before);
    dac.stop().await;
}

/// The volume written through `controls/{key}` takes the same road as `volume`: capped, and a
/// raise to the top climbs instead of jumping.
#[tokio::test(start_paused = true)]
async fn the_volume_through_controls_is_capped_and_glides() {
    let dac = fake_daemon("gungnir2-v2", "dac").await;
    set_volume(&dac, 63).await;
    let plain = web(open(), Arc::clone(&dac.fleet));
    let reply = call(
        &plain,
        post("/api/v1/devices/dac/controls/volume", r#"{"raw":127}"#),
    )
    .await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    assert!(volume(&dac).await <= 95, "the raise jumped");
    let capped = WebConfig {
        max_volume_db: Some(-30.0),
        ..open()
    };
    let capped_web = web(capped, Arc::clone(&dac.fleet));
    set_volume(&dac, 40).await;
    let reply = call(
        &capped_web,
        post("/api/v1/devices/dac/controls/volume", r#"{"raw":90}"#),
    )
    .await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    let profile = dac
        .fleet
        .profile(&dac.fleet.resolve(Some("dac")).unwrap())
        .unwrap();
    let control = svolder_profiles::roles::volume(&profile).unwrap();
    let raw = volume(&dac).await;
    assert!(
        svolder_profiles::roles::step_value(control, raw).unwrap() <= -30.0,
        "{raw}"
    );
    dac.stop().await;
}

/// Try now asks the device's actor to wake once, and says so; a refusal is a 409 in its words.
#[tokio::test]
async fn try_now_wakes_the_device_and_a_refusal_is_a_409() {
    let dac = fake_daemon("gungnir2-v2", "dac").await;
    for (answer, status) in [
        (Response::Ack, Code::OK),
        (
            Response::error(CODE_LINK, "the daemon is stopping"),
            Code::CONFLICT,
        ),
    ] {
        let fleet = Arc::new(Relay {
            wake: Some(answer),
            ..Relay::over(&dac)
        });
        let web = web(open(), Arc::clone(&fleet) as Arc<dyn Fleet>);
        let reply = call(&web, post("/api/v1/devices/dac/connect", "{}")).await;
        assert_eq!(reply.status, status, "{}", reply.body);
        assert_eq!(fleet.wakes.load(std::sync::atomic::Ordering::SeqCst), 1);
        if status == Code::CONFLICT {
            assert!(
                reply.body.contains("the daemon is stopping"),
                "{}",
                reply.body
            );
        }
    }
    dac.stop().await;
}

/// A write does not read the configuration file: a drag streams writes, and the part it answers
/// with has no presets.
#[tokio::test]
async fn a_write_does_not_read_the_configuration() {
    let dac = fake_daemon("gungnir2-v2", "dac").await;
    set_volume(&dac, 40).await;
    let fleet = Arc::new(Relay::over(&dac));
    let web = web(open(), Arc::clone(&fleet) as Arc<dyn Fleet>);
    let reply = call(&web, post("/api/v1/devices/dac/volume", r#"{"raw":50}"#)).await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    let reply = call(
        &web,
        post("/api/v1/devices/dac/controls/phase", r#"{"value":true}"#),
    )
    .await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    assert_eq!(fleet.configs.load(std::sync::atomic::Ordering::SeqCst), 0);
    dac.stop().await;
}

/// Mute from the page ends another front end's climb, as the writer's cancel set says.
#[tokio::test(start_paused = true)]
async fn a_web_mute_stops_another_front_ends_climb() {
    let dac = fake_daemon("gungnir2-v2", "dac").await;
    set_volume(&dac, 63).await;
    let mqtt = DaemonFleet::new(Arc::downgrade(&dac.daemon), Origin::Mqtt, Mode::Latest);
    let info = dac.fleet.resolve(Some("dac")).unwrap();
    let _ = mqtt.glide(&info, "volume", 127).await;
    tokio::time::sleep(Duration::from_millis(600)).await;
    let web = web(open(), Arc::clone(&dac.fleet));
    let reply = call(
        &web,
        post("/api/v1/devices/dac/controls/mute", r#"{"value":true}"#),
    )
    .await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    let at = volume(&dac).await;
    tokio::time::sleep(Duration::from_secs(4)).await;
    assert!(
        volume(&dac).await <= at + 1,
        "the climb went on after the mute"
    );
    dac.stop().await;
}

/// A device named with a space and a slash is written through its percent-encoded name.
#[tokio::test]
async fn a_write_reaches_a_device_named_with_a_space_and_a_slash() {
    let dac = fake_daemon("gungnir2-v2", "Living room/DAC").await;
    let web = web(open(), Arc::clone(&dac.fleet));
    let path = "/api/v1/devices/Living%20room%2FDAC/controls/phase";
    let reply = call(&web, post(path, r#"{"value":true}"#)).await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    dac.stop().await;
}

/// A write a newer one took the place of answers 204 with nothing in it, so the page draws
/// nothing; one that never reached the device answers 409 with why.
#[tokio::test]
async fn a_superseded_write_answers_204_and_draws_nothing() {
    let dac = fake_daemon("gungnir2-v2", "dac").await;
    let web = web(open(), Arc::clone(&dac.fleet));
    let answer = super::outcome(&web, "dac", crate::writer::Outcome::Superseded, &[], |_| {
        serde_json::Value::Null
    })
    .await;
    assert_eq!(answer.status(), Code::NO_CONTENT);
    let answer = super::outcome(
        &web,
        "dac",
        crate::writer::Outcome::Cancelled("the link went down"),
        &[],
        |_| serde_json::Value::Null,
    )
    .await;
    assert_eq!(answer.status(), Code::CONFLICT);
    dac.stop().await;
}

/// Identify is a write: a page with writes off is refused 403 and a guest 401, as every write
/// is, and the device is not asked; a signed-in page's answer is `{"sent": bool}`, `true` the
/// first time and `false` inside the gap the session keeps.
#[tokio::test(start_paused = true)]
async fn identify_route_obeys_the_write_gate() {
    let dac = fake_daemon("gungnir2-v2", "dac").await;
    let guests = guest_page(Arc::clone(&dac.fleet));
    let reply = call(&guests, post("/api/v1/devices/dac/identify", "{}")).await;
    assert_eq!(reply.status, Code::UNAUTHORIZED, "{}", reply.body);
    let read_only = read_only_page(Arc::clone(&dac.fleet));
    let reply = call(&read_only, post("/api/v1/devices/dac/identify", "{}")).await;
    assert_eq!(reply.status, Code::FORBIDDEN, "{}", reply.body);
    // Neither reached the device: the first signed-in press is the first send.
    let page = web(open(), Arc::clone(&dac.fleet));
    for sent in [true, false] {
        let reply = call(&page, post("/api/v1/devices/dac/identify", "{}")).await;
        assert_eq!(reply.status, Code::OK, "{}", reply.body);
        let said: serde_json::Value = serde_json::from_str(&reply.body).unwrap();
        assert_eq!(said, serde_json::json!({ "sent": sent }));
    }
    tokio::time::sleep(Duration::from_secs(3)).await;
    let reply = call(&page, post("/api/v1/devices/dac/identify", "{}")).await;
    assert!(reply.body.contains("\"sent\":true"), "{}", reply.body);
    // The route is behind the guard like every write: JSON only.
    let mut plain = post("/api/v1/devices/dac/identify", "{}");
    plain
        .headers_mut()
        .insert("content-type", "text/plain".parse().unwrap());
    assert_eq!(
        call(&page, plain).await.status,
        Code::UNSUPPORTED_MEDIA_TYPE
    );
    dac.stop().await;
}

/// A device that is down answers identify 409 in the daemon's words with the wait to the next
/// attempt; any other refusal is a 409 in its own words; an unknown device is a 404.
#[tokio::test]
async fn identify_on_a_device_that_is_down_says_so_with_the_wait() {
    let dac = fake_daemon("gungnir2-v2", "dac").await;
    let refusing = |answer: Response| {
        let fleet = Relay {
            identify: Some(answer),
            retry_in_secs: Some(12),
            ..Relay::over(&dac)
        };
        web(open(), Arc::new(fleet))
    };
    let page = refusing(
        Response::error(CODE_LINK, svolder_ipc::NOT_CONNECTED)
            .with_reason(svolder_ipc::Reason::NotConnected),
    );
    let reply = call(&page, post("/api/v1/devices/dac/identify", "{}")).await;
    assert_eq!(reply.status, Code::CONFLICT, "{}", reply.body);
    assert!(
        reply
            .body
            .contains("device not connected, next attempt in 12 s"),
        "{}",
        reply.body
    );
    let page = refusing(Response::error(CODE_LINK, "the transport failed"));
    let reply = call(&page, post("/api/v1/devices/dac/identify", "{}")).await;
    assert_eq!(reply.status, Code::CONFLICT);
    assert!(
        reply.body.contains("the transport failed"),
        "{}",
        reply.body
    );
    let reply = call(&page, post("/api/v1/devices/nope/identify", "{}")).await;
    assert_eq!(reply.status, Code::NOT_FOUND, "{}", reply.body);
    dac.stop().await;
}

/// The band `key`'s reading on the Loki Max `dac` as the daemon holds it, in raw steps.
async fn band(dac: &FakeDaemon, key: &str) -> Option<i64> {
    let Response::Value(value) = dac
        .daemon
        .handle_from(
            Origin::Socket,
            Request::Get {
                device: None,
                key: key.into(),
            },
        )
        .await
    else {
        return None;
    };
    value.raw.as_i64()
}

/// A slot's recall from the page is the recall command of that slot through the writer, in order,
/// and the page is answered with its presets part and a toast; a slot the device lacks is refused.
#[tokio::test]
async fn a_slot_recall_posts_the_recall_through_the_writer() {
    let loki = fake_daemon("lokimax", "Loki Max").await;
    let fleet = Arc::new(Relay::over(&loki));
    let web = web(open(), Arc::clone(&fleet) as Arc<dyn Fleet>);
    let url = "/api/v1/devices/Loki%20Max/device-presets/recall";
    let reply = call(&web, post(url, r#"{"slot":2}"#)).await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    let said: serde_json::Value = serde_json::from_str(&reply.body).unwrap();
    assert_eq!(said["slot"], 2, "{said}");
    assert_eq!(fleet.sent(), ["set recall 2"]);
    assert_eq!(
        fleet.sent.lock().unwrap()[0].1,
        crate::writer::Options::from(Mode::Ordered)
    );
    let reply = call(&web, post(url, r#"{"slot":3}"#)).await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    let said: serde_json::Value = serde_json::from_str(&reply.body).unwrap();
    assert!(said["parts"]["device_presets"].is_object(), "{said}");
    assert_eq!(said["toast"], "Recalled Preset 3", "{said}");
    for body in [
        r#"{"slot":0}"#,
        r#"{"slot":4}"#,
        r#"{"slot":-1}"#,
        r#"{"slot":300}"#,
    ] {
        let reply = call(&web, post(url, body)).await;
        assert_eq!(reply.status, Code::UNPROCESSABLE_ENTITY, "{body}");
    }
    assert_eq!(fleet.sent(), ["set recall 2", "set recall 3"]);
    loki.stop().await;
}

/// A slot's recall answers its toast and the device presets part, with the slots.
#[tokio::test]
async fn a_slot_recall_answers_its_toast_and_the_part() {
    let loki = fake_daemon("lokimax", "Loki Max").await;
    let web = web(open(), Arc::clone(&loki.fleet));
    let url = "/api/v1/devices/Loki%20Max/device-presets/recall";
    let reply = call(&web, post(url, r#"{"slot":2}"#)).await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    let said: serde_json::Value = serde_json::from_str(&reply.body).unwrap();
    assert_eq!(said["slot"], 2, "{said}");
    assert_eq!(said["toast"], "Recalled Preset 2", "{said}");
    assert_eq!(
        said["parts"]["device_presets"]["slots"]
            .as_array()
            .unwrap()
            .len(),
        3
    );
    let url = "/api/v1/devices/Loki%20Max/device-presets/save";
    let reply = call(&web, post(url, r#"{"slot":2,"confirm":true}"#)).await;
    let said: serde_json::Value = serde_json::from_str(&reply.body).unwrap();
    assert_eq!(said["toast"], "Saved to Preset 2", "{said}");
    assert!(said["parts"]["device_presets"].is_object(), "{said}");
    loki.stop().await;
}

/// A setting applied twice says so the second time; the first says it is on.
#[tokio::test]
async fn a_setting_already_on_says_so() {
    let loki = fake_daemon("lokimax", "Loki Max").await;
    let web = web(open(), Arc::clone(&loki.fleet));
    let url = "/api/v1/devices/Loki%20Max/device-presets/apply";
    let first = call(&web, post(url, r#"{"name":"Bass Boost"}"#)).await;
    assert_eq!(first.status, Code::OK, "{}", first.body);
    let said: serde_json::Value = serde_json::from_str(&first.body).unwrap();
    assert_eq!(said["toast"], "Bass Boost on", "{said}");
    assert!(said["parts"]["device_presets"].is_object(), "{said}");
    let again = call(&web, post(url, r#"{"name":"Bass Boost"}"#)).await;
    let said: serde_json::Value = serde_json::from_str(&again.body).unwrap();
    assert_eq!(said["toast"], "Bass Boost is already on", "{said}");
    loki.stop().await;
}

/// A built-in setting from the page is one batch through the writer's apply, not six band writes
/// of the page's own, and the bands end on it.
#[tokio::test]
async fn a_builtin_apply_goes_through_the_writer_as_one_batch() {
    let loki = fake_daemon("lokimax", "Loki Max").await;
    let fleet = Arc::new(Relay::over(&loki));
    let web = web(open(), Arc::clone(&fleet) as Arc<dyn Fleet>);
    let url = "/api/v1/devices/Loki%20Max/device-presets/apply";
    let reply = call(&web, post(url, r#"{"name":"bass boost"}"#)).await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    assert_eq!(*fleet.applied.lock().unwrap(), ["bass boost"]);
    assert!(fleet.sent().is_empty(), "{:?}", fleet.sent());
    let said: serde_json::Value = serde_json::from_str(&reply.body).unwrap();
    assert_eq!(said["toast"], "Bass Boost on", "{said}");
    let lit: Vec<&serde_json::Value> = said["parts"]["device_presets"]["builtins"]
        .as_array()
        .expect("the builtins")
        .iter()
        .filter(|b| b["on"] == true)
        .map(|b| &b["name"])
        .collect();
    assert_eq!(lit, ["Bass Boost"], "{said}");
    for (key, raw) in [("band1", 28), ("band2", 21), ("band3", 17), ("band6", 15)] {
        assert_eq!(band(&loki, key).await, Some(raw), "{key}");
    }
    let again = call(&web, post(url, r#"{"name":"Bass Boost"}"#)).await;
    let said: serde_json::Value = serde_json::from_str(&again.body).unwrap();
    assert_eq!(said["toast"], "Bass Boost is already on", "{said}");
    let unknown = call(&web, post(url, r#"{"name":"Sparkle"}"#)).await;
    assert_eq!(unknown.status, Code::CONFLICT);
    assert!(unknown.body.contains("Sparkle"), "{}", unknown.body);
    loki.stop().await;
}

/// A save without `"confirm": true` is refused 422 and nothing is sent, whatever else the body
/// says; with it the save is the save command of that slot, in order.
#[tokio::test]
async fn a_slot_save_without_confirm_true_is_refused_and_sends_nothing() {
    let loki = fake_daemon("lokimax", "Loki Max").await;
    let fleet = Arc::new(Relay::over(&loki));
    let web = web(open(), Arc::clone(&fleet) as Arc<dyn Fleet>);
    let url = "/api/v1/devices/Loki%20Max/device-presets/save";
    for body in [
        r#"{"slot":2}"#,
        r#"{"slot":2,"confirm":false}"#,
        r#"{"slot":2,"confirm":"true"}"#,
        r#"{"slot":2,"confirm":1}"#,
        r#"{"slot":2,"confirm":null}"#,
    ] {
        let reply = call(&web, post(url, body)).await;
        assert_eq!(reply.status, Code::UNPROCESSABLE_ENTITY, "{body}");
    }
    let reply = call(&web, post(url, r#"{"slot":2}"#)).await;
    assert_eq!(reply.status, Code::UNPROCESSABLE_ENTITY, "{}", reply.body);
    assert!(reply.body.contains("confirm"), "{}", reply.body);
    assert!(fleet.sent().is_empty(), "{:?}", fleet.sent());
    let reply = call(&web, post(url, r#"{"slot":9,"confirm":true}"#)).await;
    assert_eq!(reply.status, Code::UNPROCESSABLE_ENTITY, "{}", reply.body);
    assert!(fleet.sent().is_empty(), "{:?}", fleet.sent());
    let reply = call(&web, post(url, r#"{"slot":2,"confirm":true}"#)).await;
    assert_eq!(reply.status, Code::OK, "{}", reply.body);
    assert_eq!(fleet.sent(), ["set save 2"]);
    let said: serde_json::Value = serde_json::from_str(&reply.body).unwrap();
    assert_eq!(said["toast"], "Saved to Preset 2", "{said}");
    loki.stop().await;
}

/// A save needs a signed-in writer: a guest is refused 401 and a page with writes off 403, with
/// `confirm: true` in the body, and nothing is sent.
#[tokio::test]
async fn a_slot_save_needs_writes() {
    let loki = fake_daemon("lokimax", "Loki Max").await;
    let fleet = Arc::new(Relay::over(&loki));
    let guests = guest_page(fleet.clone());
    let read_only = read_only_page(fleet.clone());
    for (web, status) in [(&guests, Code::UNAUTHORIZED), (&read_only, Code::FORBIDDEN)] {
        for (path, body) in [
            ("save", r#"{"slot":2,"confirm":true}"#),
            ("recall", r#"{"slot":2}"#),
            ("apply", r#"{"name":"Flat"}"#),
        ] {
            let url = format!("/api/v1/devices/Loki%20Max/device-presets/{path}");
            let reply = call(web, post(&url, body)).await;
            assert_eq!(reply.status, status, "{path}: {}", reply.body);
        }
    }
    assert!(fleet.sent().is_empty(), "{:?}", fleet.sent());
    assert!(fleet.applied.lock().unwrap().is_empty());
    loki.stop().await;
}

/// The control route does not reach an action: `recall` and `save` are no controls, so a write to
/// either is a 404 and nothing is sent.
#[tokio::test]
async fn the_control_route_refuses_an_action_key() {
    let loki = fake_daemon("lokimax", "Loki Max").await;
    let fleet = Arc::new(Relay::over(&loki));
    let web = web(open(), Arc::clone(&fleet) as Arc<dyn Fleet>);
    for key in ["recall", "save"] {
        for body in [r#"{"value":2}"#, r#"{"raw":2}"#, r#"{"value":"2"}"#] {
            let url = format!("/api/v1/devices/Loki%20Max/controls/{key}");
            let reply = call(&web, post(&url, body)).await;
            assert_eq!(
                reply.status,
                Code::NOT_FOUND,
                "{key} {body}: {}",
                reply.body
            );
        }
    }
    assert!(fleet.sent().is_empty(), "{:?}", fleet.sent());
    loki.stop().await;
}

/// A device with no presets of its own has no such routes to use: 404 saying so.
#[tokio::test]
async fn a_device_without_presets_of_its_own_has_nothing_to_recall_or_save() {
    let dac = fake_daemon("gungnir2-v2", "dac").await;
    let fleet = Arc::new(Relay::over(&dac));
    let web = web(open(), Arc::clone(&fleet) as Arc<dyn Fleet>);
    for (path, body) in [
        ("recall", r#"{"slot":1}"#),
        ("save", r#"{"slot":1,"confirm":true}"#),
        ("apply", r#"{"name":"Flat"}"#),
    ] {
        let url = format!("/api/v1/devices/dac/device-presets/{path}");
        let reply = call(&web, post(&url, body)).await;
        assert_eq!(reply.status, Code::NOT_FOUND, "{path}: {}", reply.body);
        assert!(
            reply.body.contains("no presets of its own"),
            "{}",
            reply.body
        );
    }
    assert!(fleet.sent().is_empty());
    dac.stop().await;
}
