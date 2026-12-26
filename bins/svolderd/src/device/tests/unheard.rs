// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! A volume asked for at or below the one shown, just after the device came back on or on a new
//! link, over the real session: it waits for the device to say where the volume stands, two seconds
//! at most, and the volume is left at the lower of the two.

use super::climb::{FREYA_POWER, FREYA_VOLUME, level, linked};
use super::*;
use crate::writer::{Glided, Mode, Origin, Outcome};

const FREYA_MUTE: FunctionId = FunctionId::two(4, 1);

/// A front end's way to ask for a volume.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) enum Way {
    /// The terminal's bar.
    Bar,
    /// The bar of a terminal that numbers no drag.
    Unnumbered,
    /// The page's dial, a step of a drag.
    Dial,
    /// Home Assistant's slider.
    Slider,
    /// An assistant's request.
    Assistant,
    /// `svolder set volume`, with or without `--no-wait`.
    Command { no_wait: bool },
}

pub(super) const WAYS: [Way; 7] = [
    Way::Bar,
    Way::Unnumbered,
    Way::Dial,
    Way::Slider,
    Way::Assistant,
    Way::Command { no_wait: false },
    Way::Command { no_wait: true },
];

/// What a front end was told.
#[derive(Debug, Clone, PartialEq)]
pub(super) enum Told {
    /// That it waits.
    Waits,
    /// The reading, or nothing for a write that waits for no echo.
    Level(Option<i64>),
    /// Why it was not written.
    Refused(u8),
    /// That a newer one took its place.
    Superseded,
}

pub(super) fn told(response: Response) -> Told {
    match response {
        Response::Waiting => Told::Waits,
        Response::Value(vo) => Told::Level(vo.raw.as_i64()),
        Response::Ack => Told::Level(None),
        Response::Error { code, .. } => Told::Refused(code),
        other => panic!("{other:?}"),
    }
}

/// Ask for the volume `raw` by `way`, a drag's step with the number `drag`, and answer with what the
/// front end is told and when.
pub(super) fn ask(
    handle: &DeviceHandle,
    way: Way,
    raw: i64,
    drag: u64,
) -> tokio::task::JoinHandle<(Told, Duration)> {
    let (writer, volume) = (&handle.writer, "volume".to_string());
    let from = handle.feed.borrow().readings.iter().find_map(|m| {
        let volume = m.id == FREYA_VOLUME;
        volume.then(|| m.value.as_i64())?
    });
    let started = tokio::time::Instant::now();
    let glided = |answer: tokio::sync::oneshot::Receiver<Glided>| async move {
        match answer.await.expect("an answer") {
            Glided::Waiting { .. } => Told::Waits,
            Glided::Landed(response) | Glided::Refused(response) => told(response),
            Glided::Superseded => Told::Superseded,
            other => panic!("{other:?}"),
        }
    };
    let written = |answer: tokio::sync::oneshot::Receiver<Outcome>| async move {
        match answer.await.expect("an answer") {
            Outcome::Done(response) => told(response),
            Outcome::Superseded => Told::Superseded,
            other => panic!("{other:?}"),
        }
    };
    let told: futures::future::BoxFuture<'static, Told> = match way {
        Way::Bar | Way::Unnumbered => {
            let from = from.expect("a volume shown");
            let drag = (way == Way::Bar).then_some(drag);
            Box::pin(written(writer.set_from(
                Origin::Socket,
                volume,
                raw,
                from,
                drag,
            )))
        }
        Way::Dial => Box::pin(glided(writer.drag(
            Origin::Web,
            volume,
            raw,
            drag,
            Mode::Latest,
        ))),
        Way::Slider => Box::pin(glided(writer.glide(
            Origin::Mqtt,
            volume,
            raw,
            Mode::Latest,
        ))),
        Way::Assistant => Box::pin(glided(writer.glide(
            Origin::Mcp,
            volume,
            raw,
            Mode::Ordered,
        ))),
        Way::Command { no_wait } => {
            let command = Command::Set {
                key: volume,
                value: raw.to_string(),
                step: 1,
                no_wait,
            };
            Box::pin(written(writer.submit(
                Origin::Socket,
                command,
                Mode::Ordered,
            )))
        }
    };
    tokio::spawn(async move { (told.await, started.elapsed()) })
}

/// A Freya 2 last heard at 120, switched off and on again at `raw`, whose answers take `late`: it has
/// just reported its power.
pub(super) async fn back_on(raw: u8, late: u64) -> (Arc<svolder_ble::FakeTransport>, DeviceHandle) {
    let (transport, handle) = linked("freya2", FREYA_VOLUME, 120).await;
    tokio::time::sleep(Duration::from_secs(5)).await;
    transport.answer_late(Duration::from_millis(late));
    off_and_on(&transport, raw);
    (transport, handle)
}

/// The device reports that it is off and on again, its volume at `raw`.
pub(super) fn off_and_on(transport: &svolder_ble::FakeTransport, raw: u8) {
    put(transport, raw);
    turn(transport, false);
    turn(transport, true);
}

/// The device is switched on or off at its own button, and says so.
pub(super) fn turn(transport: &svolder_ble::FakeTransport, on: bool) {
    let device = transport.device();
    let set = device
        .lock()
        .map(|mut device| device.set_raw(FREYA_POWER, Value::Bool(on)));
    set.expect("the fake device");
    transport.push(&[Message::status(FREYA_POWER, Value::Bool(on))]);
}

/// The device's volume is at `raw`, which it does not report.
pub(super) fn put(transport: &svolder_ble::FakeTransport, raw: u8) {
    let device = transport.device();
    let set = device
        .lock()
        .map(|mut device| device.set_raw(FREYA_VOLUME, Value::U8(raw)));
    set.expect("the fake device");
}

/// Every level the device's volume is at in the next `span`, each with when it came to it.
pub(super) async fn levels(
    transport: &svolder_ble::FakeTransport,
    span: Duration,
) -> Vec<(i64, Duration)> {
    let started = tokio::time::Instant::now();
    let mut seen = vec![(level(transport, FREYA_VOLUME), Duration::ZERO)];
    while started.elapsed() < span {
        tokio::time::sleep(Duration::from_millis(1)).await;
        let now = level(transport, FREYA_VOLUME);
        if seen.last().is_some_and(|(last, _)| *last != now) {
            seen.push((now, started.elapsed()));
        }
    }
    seen
}

/// The levels alone.
pub(super) fn only(levels: &[(i64, Duration)]) -> Vec<i64> {
    levels.iter().map(|(raw, _)| *raw).collect()
}

/// From every front end, with the level heard after a third of a second or just inside the two: a
/// volume asked for below the 120 shown writes nothing over a device that came back at 40 or lower,
/// and is written once where it is lower than that. The command line is answered when it is over.
#[tokio::test(start_paused = true)]
async fn a_lower_volume_just_after_power_on_waits_for_the_level_and_is_no_rise() {
    for way in WAYS {
        for late in [300, 1900] {
            for after in [1, 20, 90] {
                for (stands, asked) in [(40, 114), (40, 60), (40, 40), (40, 30), (110, 100)] {
                    let case = format!("{way:?}, {asked} on {stands}, {late} ms, {after} ms on");
                    let (transport, handle) = back_on(stands, late).await;
                    tokio::time::sleep(Duration::from_millis(after)).await;
                    let answer = ask(&handle, way, asked, 1);
                    let seen = levels(&transport, Duration::from_secs(5)).await;
                    let stands = i64::from(stands);
                    let expected = match asked < stands {
                        true => vec![stands, asked],
                        false => vec![stands],
                    };
                    assert_eq!(only(&seen), expected, "{case}");
                    let ended = Some(asked.min(stands));
                    let read = handle.feed.borrow().current(FREYA_VOLUME);
                    assert_eq!(read, ended, "{case}");
                    let (told, when) = answer.await.expect("an answer");
                    let heard = Duration::from_millis(late - after);
                    match way {
                        Way::Bar | Way::Dial => assert_eq!(told, Told::Waits, "{case}"),
                        Way::Unnumbered | Way::Command { no_wait: true } if asked < stands => {
                            assert_eq!(told, Told::Level(None), "{case}");
                        }
                        _ => assert_eq!(told, Told::Level(ended), "{case}"),
                    }
                    if !matches!(way, Way::Bar | Way::Dial) {
                        assert!(when >= heard, "{case}: told after {when:?}");
                    }
                }
            }
        }
    }
}

/// A device that does not say its level within two seconds is written the level asked for then, three
/// quarters of the range at most, and nothing before that.
#[tokio::test(start_paused = true)]
async fn a_lower_volume_no_level_is_heard_for_is_written_after_two_seconds() {
    for way in WAYS {
        for (asked, written) in [(114, 95), (80, 80), (30, 30)] {
            let case = format!("{way:?}, {asked}");
            let (transport, handle) = back_on(40, 60_000).await;
            tokio::time::sleep(Duration::from_millis(20)).await;
            let answer = ask(&handle, way, asked, 1);
            let seen = levels(&transport, Duration::from_secs(6)).await;
            assert_eq!(only(&seen), [40, written], "{case}");
            let (.., when) = seen[1];
            let waited = Duration::from_secs(2)..Duration::from_millis(2100);
            assert!(waited.contains(&when), "{case}: written after {when:?}");
            let (told, when) = answer.await.expect("an answer");
            // Who asked for its echo is told that nothing has confirmed it, without two seconds
            // more.
            let expected = match way {
                Way::Bar | Way::Dial => Told::Waits,
                Way::Unnumbered | Way::Command { no_wait: true } => Told::Level(None),
                _ => Told::Refused(svolder_ipc::CODE_TIMEOUT),
            };
            assert_eq!(told, expected, "{case}");
            let early = expected == Told::Waits;
            assert!(early || waited.contains(&when), "{case}: {when:?}");
        }
    }
}

/// A mute goes out at once while a lower volume waits, from the terminal's key.
#[tokio::test(start_paused = true)]
async fn a_mute_does_not_wait_behind_a_volume_that_does() {
    for way in WAYS {
        let (transport, handle) = back_on(40, 1500).await;
        tokio::time::sleep(Duration::from_millis(50)).await;
        let _asked = ask(&handle, way, 30, 1);
        tokio::time::sleep(Duration::from_millis(50)).await;
        let mute = Command::Set {
            key: "mute".into(),
            value: "on".into(),
            step: 1,
            no_wait: true,
        };
        let muted = handle.writer.submit(Origin::Socket, mute, Mode::Ordered);
        let muted = tokio::time::timeout(Duration::from_millis(45), muted).await;
        assert!(
            matches!(muted, Ok(Ok(Outcome::Done(Response::Ack)))),
            "{way:?}: {muted:?}"
        );
        assert_eq!(
            level(&transport, FREYA_VOLUME),
            40,
            "{way:?}: still waiting"
        );
        tokio::time::sleep(Duration::from_secs(3)).await;
        assert_eq!(level(&transport, FREYA_VOLUME), 30, "{way:?}");
    }
}

/// A mute, and a power-off, leave at once from a front end that waits for their echo too: just
/// after power-on, with a lower volume that waits, and right behind the one written after two
/// seconds. The echo is still the answer.
#[tokio::test(start_paused = true)]
async fn a_mute_and_a_power_off_leave_at_once_from_who_waits_for_their_echo() {
    for (key, value, id) in [("mute", "on", FREYA_MUTE), ("power", "off", FREYA_POWER)] {
        for (late, lower, after) in [
            (300, false, 20),
            (300, true, 60),
            (60_000, true, 60),
            (60_000, true, 2030),
        ] {
            let case = format!("{key} {value}, {late} ms, volume {lower}, {after} ms on");
            let (transport, handle) = back_on(40, late).await;
            tokio::time::sleep(Duration::from_millis(20)).await;
            let _lower = lower.then(|| ask(&handle, Way::Slider, 30, 1));
            tokio::time::sleep(Duration::from_millis(after - 20)).await;
            let command = Command::Set {
                key: key.into(),
                value: value.into(),
                step: 1,
                no_wait: false,
            };
            let quiet = handle.writer.submit(Origin::Mqtt, command, Mode::Ordered);
            tokio::time::sleep(Duration::from_millis(45)).await;
            let device = transport.device();
            let reads = device.lock().expect("the fake device").reading(id);
            assert_eq!(reads, Some(Value::Bool(value == "on")), "{case}");
            if late == 300 {
                let Ok(Outcome::Done(Response::Value(vo))) = quiet.await else {
                    panic!("{case}: no echo");
                };
                assert_eq!(vo.raw, serde_json::json!(value == "on"), "{case}");
                // The answers to the power-on, older than the write, came before its echo.
                tokio::time::sleep(Duration::from_secs(1)).await;
                let reading = handle
                    .feed
                    .borrow()
                    .readings
                    .iter()
                    .find(|m| m.id == id)
                    .cloned();
                let reading = reading.expect("a reading").value;
                assert_eq!(reading, Value::Bool(value == "on"), "{case}: as shown");
            }
        }
    }
}

/// A device switched off during the wait, at its own button or by svolder, drops the volume asked
/// for: it comes back at its own level, also where it is on again before the two seconds are over,
/// and who waits for an answer is told so.
#[tokio::test(start_paused = true)]
async fn a_volume_that_waits_is_dropped_when_the_device_is_switched_off() {
    for way in WAYS {
        for by_svolder in [false, true] {
            for on_again in [None, Some(1300)] {
                let case = format!("{way:?}, by svolder {by_svolder}, on again {on_again:?}");
                let (transport, handle) = back_on(40, 300).await;
                // It says how its power stands, and no more.
                transport.lose_answers(true);
                tokio::time::sleep(Duration::from_millis(20)).await;
                let answer = ask(&handle, way, 30, 1);
                tokio::time::sleep(Duration::from_millis(480)).await;
                if by_svolder {
                    let off = Command::Set {
                        key: "power".into(),
                        value: "off".into(),
                        step: 1,
                        no_wait: true,
                    };
                    let _off = handle.writer.submit(Origin::Socket, off, Mode::Ordered);
                }
                tokio::time::sleep(Duration::from_millis(5)).await;
                turn(&transport, false);
                put(&transport, 10);
                if let Some(on_again) = on_again {
                    tokio::time::sleep(Duration::from_millis(on_again)).await;
                    turn(&transport, true);
                }
                let seen = levels(&transport, Duration::from_secs(6)).await;
                assert_eq!(only(&seen), [10], "{case}");
                let (told, _) = answer.await.expect("an answer");
                match way {
                    Way::Bar | Way::Dial => assert_eq!(told, Told::Waits, "{case}"),
                    _ => assert_eq!(told, Told::Refused(svolder_ipc::CODE_LINK), "{case}"),
                }
            }
        }
    }
}

/// A volume asked for of a device that is off is for when it is back on: the power-on behind it
/// does not drop it.
#[tokio::test(start_paused = true)]
async fn a_volume_asked_for_before_a_power_on_is_kept() {
    for way in WAYS {
        let (transport, handle) = back_on(40, 300).await;
        turn(&transport, false);
        tokio::time::sleep(Duration::from_millis(100)).await;
        let _asked = ask(&handle, way, 30, 1);
        tokio::time::sleep(Duration::from_millis(20)).await;
        turn(&transport, true);
        tokio::time::sleep(Duration::from_secs(4)).await;
        assert_eq!(level(&transport, FREYA_VOLUME), 30, "{way:?}");
    }
}

/// A volume asked for before the level is heard is a lowering however late it is written: behind a
/// mute whose echo is awaited while the level is heard, it still goes no higher than that level.
#[tokio::test(start_paused = true)]
async fn a_lowering_asked_for_before_the_level_is_heard_is_no_raise_behind_a_mute() {
    for way in WAYS {
        for (asked, ends) in [(107, vec![12]), (60, vec![12]), (5, vec![12, 5])] {
            for after in [30, 200] {
                let case = format!("{way:?}, {asked}, {after} ms after the mute");
                let (transport, handle) = back_on(12, 300).await;
                tokio::time::sleep(Duration::from_millis(50)).await;
                let mute = Command::Set {
                    key: "mute".into(),
                    value: "on".into(),
                    step: 1,
                    no_wait: false,
                };
                let _muted = handle.writer.submit(Origin::Socket, mute, Mode::Ordered);
                tokio::time::sleep(Duration::from_millis(after)).await;
                let _answer = ask(&handle, way, asked, 1);
                let seen = levels(&transport, Duration::from_secs(5)).await;
                assert_eq!(only(&seen), ends, "{case}");
            }
        }
    }
}

/// A link lost during the wait drops the volume asked for: nothing is written to the device that
/// comes back, and who waits for an answer is told that the link is gone.
#[tokio::test(start_paused = true)]
async fn a_volume_that_waits_is_dropped_with_the_link() {
    for way in WAYS {
        for lost in [1, 100, 1000] {
            let case = format!("{way:?}, lost after {lost} ms");
            let (transport, handle) = back_on(40, 30).await;
            transport.lose_answers(true);
            tokio::time::sleep(Duration::from_millis(50)).await;
            let answer = ask(&handle, way, 30, 1);
            tokio::time::sleep(Duration::from_millis(lost)).await;
            transport.lose_answers(false);
            put(&transport, 90);
            transport.sever();
            let seen = levels(&transport, Duration::from_secs(30)).await;
            assert_eq!(only(&seen), [90], "{case}");
            assert!(handle.feed.borrow().links > 1, "{case}: it is back");
            let (told, when) = answer.await.expect("an answer");
            let at_once = Duration::from_millis(lost + 50);
            assert!(when < at_once, "{case}: told after {when:?}");
            match way {
                Way::Bar | Way::Dial => assert_eq!(told, Told::Waits, "{case}"),
                _ => assert_eq!(told, Told::Refused(svolder_ipc::CODE_LINK), "{case}"),
            }
        }
    }
}

/// A device found off as a link comes up was not switched off during the wait: the volume asked for
/// just before it says so is written, for it to come on with. So it is where it says no more than
/// that it is off.
#[tokio::test(start_paused = true)]
async fn a_volume_asked_for_on_a_new_link_reaches_a_device_that_is_off() {
    for (way, silent) in WAYS.into_iter().flat_map(|way| [(way, false), (way, true)]) {
        let case = format!("{way:?}, silent {silent}");
        let (transport, handle) = linked("freya2", FREYA_VOLUME, 120).await;
        turn(&transport, true);
        tokio::time::sleep(Duration::from_secs(5)).await;
        put(&transport, 90);
        let device = transport.device();
        let off = device
            .lock()
            .map(|mut device| device.set_raw(FREYA_POWER, Value::Bool(false)));
        off.expect("the fake device");
        transport.answer_late(Duration::from_millis(300));
        transport.lose_answers(silent);
        transport.sever();
        let mut feed = handle.feed.clone();
        feed.wait_for(|feed| !feed.connected).await.expect("down");
        feed.wait_for(|feed| feed.connected).await.expect("up");
        tokio::time::sleep(Duration::from_millis(20)).await;
        let _answer = ask(&handle, way, 30, 1);
        if silent {
            tokio::time::sleep(Duration::from_millis(100)).await;
            turn(&transport, false);
        }
        let seen = levels(&transport, Duration::from_secs(5)).await;
        assert_eq!(only(&seen), [90, 30], "{case}");
    }
}

/// Of the levels a drag asks for during the wait only the newest is written, whether it is lower or
/// higher than the one before. A terminal that asks for a higher one than another hand waits with
/// does not take that back.
#[tokio::test(start_paused = true)]
async fn the_newest_level_of_a_drag_is_the_one_that_waits() {
    let one = |raw| (Way::Bar, raw, 1);
    let page = |raw| (Way::Dial, raw, 7);
    for (steps, ends) in [
        (vec![one(60), one(30)], 30),
        (vec![one(110), one(30), one(60)], 60),
        (vec![page(110), page(80), page(30)], 30),
        (vec![page(30), page(70)], 70),
        (vec![one(30), (Way::Bar, 60, 2)], 30),
        (vec![page(30), one(60)], 30),
        (vec![page(30), one(60), one(80)], 30),
        (vec![page(30), one(20), one(80)], 30),
        (vec![page(30), one(60), page(50)], 50),
        (vec![one(60), page(30)], 30),
        (vec![(Way::Command { no_wait: false }, 30, 0), page(60)], 60),
    ] {
        for apart in [0, 5, 40] {
            let case = format!("{steps:?}, {apart} ms apart");
            let (transport, handle) = back_on(90, 300).await;
            tokio::time::sleep(Duration::from_millis(20)).await;
            let mut answers = Vec::new();
            for (way, raw, drag) in &steps {
                answers.push(ask(&handle, *way, *raw, *drag));
                // The next one is asked for after this one, whatever the runtime does first.
                tokio::time::sleep(Duration::from_millis(apart)).await;
            }
            let seen = levels(&transport, Duration::from_secs(5)).await;
            assert_eq!(only(&seen), [90, ends], "{case}");
        }
    }
}

/// The device's first report may be from before a louder step still on its way: a lowering asked for
/// after that step is not lost by it, and the volume is left at the level heard, behind the step.
#[tokio::test(start_paused = true)]
async fn a_lowering_that_waited_takes_back_a_louder_step_on_its_way() {
    for way in WAYS {
        for (stands, asked, ends) in [(53, 71, 53), (53, 53, 53), (53, 30, 30)] {
            let (transport, handle) = back_on(stands, 300).await;
            tokio::time::sleep(Duration::from_millis(20)).await;
            let raise = Way::Command { no_wait: true };
            let _raised = ask(&handle, raise, 125, 0);
            tokio::time::sleep(Duration::from_millis(30)).await;
            assert_eq!(level(&transport, FREYA_VOLUME), 125, "{way:?}: a raise");
            let _asked = ask(&handle, way, asked, 1);
            tokio::time::sleep(Duration::from_secs(5)).await;
            let case = format!("{way:?}, {asked} on {stands}");
            assert_eq!(level(&transport, FREYA_VOLUME), ends, "{case}");
        }
    }
}

/// A device that says its level only after the two seconds, when a lowering has gone out without it:
/// one asked for since then still leaves the volume at the level heard.
#[tokio::test(start_paused = true)]
async fn a_lowering_after_the_two_seconds_ends_at_the_level_heard_late() {
    for way in WAYS {
        for asked in [118, 95, 80] {
            let case = format!("{way:?}, {asked}");
            let (transport, handle) = back_on(43, 2600).await;
            tokio::time::sleep(Duration::from_millis(20)).await;
            let _first = ask(&handle, Way::Command { no_wait: true }, 112, 0);
            tokio::time::sleep(Duration::from_millis(2300)).await;
            assert_eq!(
                level(&transport, FREYA_VOLUME),
                95,
                "{case}: written unheard"
            );
            let _asked = ask(&handle, way, asked, 1);
            tokio::time::sleep(Duration::from_secs(8)).await;
            assert_eq!(level(&transport, FREYA_VOLUME), 43, "{case}");
        }
    }
}

/// A level that waits in the line, behind a press, is another hand's as much as one that waits for
/// the device: a terminal whose bar is asked for a higher one meanwhile does not take it back, nor
/// does a drag on the page that began before it, and a front end that asks for a level as such
/// does.
#[tokio::test(start_paused = true)]
async fn a_bar_does_not_take_back_another_hands_level_that_waits_in_the_line() {
    for (way, pressed, dragged) in [
        (Way::Bar, 63, 63),
        (Way::Unnumbered, 63, 63),
        (Way::Dial, 90, 63),
        (Way::Slider, 90, 90),
    ] {
        for (first, ends) in [(None, pressed), (Some(110), dragged)] {
            let case = format!("{way:?}, after {first:?}");
            let (transport, handle) = back_on(100, 1000).await;
            tokio::time::sleep(Duration::from_millis(20)).await;
            if let Some(first) = first {
                let _first = ask(&handle, way, first, 1);
                tokio::time::sleep(Duration::from_millis(30)).await;
            }
            let up = Command::Set {
                key: "volume".into(),
                value: "up".into(),
                step: 1,
                no_wait: false,
            };
            let _press = handle.writer.submit(Origin::Socket, up, Mode::Ordered);
            tokio::time::sleep(Duration::from_millis(30)).await;
            let _other = ask(&handle, Way::Slider, 63, 0);
            tokio::time::sleep(Duration::from_millis(30)).await;
            let _asked = ask(&handle, way, 90, 1);
            tokio::time::sleep(Duration::from_secs(8)).await;
            assert_eq!(level(&transport, FREYA_VOLUME), ends, "{case}");
        }
    }
}

/// A louder level than the one shown is asked for as it is, and takes the place of the one that
/// waits; a press, which has no level to go from, does not.
#[tokio::test(start_paused = true)]
async fn a_raise_takes_the_place_of_a_level_that_waits_and_a_press_does_not() {
    for (louder, ends) in [(true, 70), (false, 20)] {
        let (transport, handle) = linked("freya2", FREYA_VOLUME, 60).await;
        tokio::time::sleep(Duration::from_secs(5)).await;
        transport.answer_late(Duration::from_millis(300));
        off_and_on(&transport, 40);
        tokio::time::sleep(Duration::from_millis(20)).await;
        let _waits = ask(&handle, Way::Command { no_wait: true }, 20, 0);
        tokio::time::sleep(Duration::from_millis(30)).await;
        match louder {
            true => drop(ask(&handle, Way::Command { no_wait: true }, 70, 0)),
            false => {
                let up = Command::Set {
                    key: "volume".into(),
                    value: "up".into(),
                    step: 1,
                    no_wait: true,
                };
                let pressed = handle.writer.submit(Origin::Socket, up, Mode::Ordered);
                let pressed = pressed.await.expect("an answer");
                let refused = matches!(pressed, Outcome::Done(Response::Error { .. }));
                assert!(refused, "{pressed:?}");
            }
        }
        tokio::time::sleep(Duration::from_secs(3)).await;
        assert_eq!(level(&transport, FREYA_VOLUME), ends, "louder {louder}");
    }
}

/// The answer to the ask at power-on is lost: the level is asked for once more, and a lower volume
/// waits for that. It is not written over a device that is lower.
#[tokio::test(start_paused = true)]
async fn a_level_whose_answer_is_lost_is_asked_for_once_more() {
    for way in WAYS {
        for (lost, asked, ends) in [
            (5, 60, vec![40]),
            (900, 60, vec![40]),
            (900, 30, vec![40, 30]),
        ] {
            let case = format!("{way:?}, {asked}, lost for {lost} ms");
            let (transport, handle) = back_on(40, 300).await;
            transport.lose_answers(true);
            tokio::time::sleep(Duration::from_millis(3)).await;
            let _answer = ask(&handle, way, asked, 1);
            tokio::time::sleep(Duration::from_millis(lost)).await;
            transport.lose_answers(false);
            let seen = levels(&transport, Duration::from_secs(5)).await;
            assert_eq!(only(&seen), ends, "{case}");
        }
    }
}

/// While a lower volume is in the line the one it takes the place of is not written, though its two
/// seconds are over: behind a mute whose echo is lost, the device is left at the newest.
#[tokio::test(start_paused = true)]
async fn a_volume_that_waited_is_not_written_while_a_newer_one_is_in_the_line() {
    for way in WAYS {
        let (transport, handle) = back_on(40, 300).await;
        transport.lose_answers(true);
        tokio::time::sleep(Duration::from_millis(3)).await;
        let _older = ask(&handle, Way::Slider, 60, 0);
        tokio::time::sleep(Duration::from_secs(1)).await;
        let _mute = handle
            .writer
            .submit(Origin::Mqtt, mute(false), Mode::Ordered);
        tokio::time::sleep(Duration::from_millis(500)).await;
        let _newer = ask(&handle, way, 20, 1);
        let seen = levels(&transport, Duration::from_secs(6)).await;
        assert_eq!(only(&seen), [40, 20], "{way:?}");
    }
}

/// A mute, whose echo is waited for or not.
fn mute(no_wait: bool) -> Command {
    Command::Set {
        key: "mute".into(),
        value: "on".into(),
        step: 1,
        no_wait,
    }
}

/// A lower volume that reaches the device just as the level is heard takes the place of the one
/// that waited for it, which is not written after it.
#[tokio::test(start_paused = true)]
async fn a_volume_written_meanwhile_takes_the_place_of_the_one_that_waits() {
    let (transport, handle) = back_on(90, 300).await;
    tokio::time::sleep(Duration::from_millis(20)).await;
    let older = ask(&handle, Way::Slider, 60, 0);
    tokio::time::sleep(Duration::from_millis(20)).await;
    let _mute = handle
        .writer
        .submit(Origin::Mqtt, mute(false), Mode::Ordered);
    tokio::time::sleep(Duration::from_millis(5)).await;
    let _newer = ask(&handle, Way::Dial, 20, 1);
    let seen = levels(&transport, Duration::from_secs(4)).await;
    assert_eq!(only(&seen), [90, 20]);
    let (told, _) = older.await.expect("an answer");
    assert_eq!(told, Told::Superseded);
}

/// The two seconds run from the first of the volumes that wait, however often another takes its
/// place.
#[tokio::test(start_paused = true)]
async fn a_drag_that_keeps_moving_waits_no_longer_than_one_that_rests() {
    for way in [Way::Dial, Way::Bar] {
        let (transport, handle) = back_on(40, 60_000).await;
        tokio::time::sleep(Duration::from_millis(20)).await;
        let started = tokio::time::Instant::now();
        let mut written = None;
        for raw in (50..90).rev() {
            let _step = ask(&handle, way, raw, 1);
            let seen = levels(&transport, Duration::from_millis(100)).await;
            if seen.len() > 1 && written.is_none() {
                written = Some(started.elapsed());
            }
        }
        let written = written.expect("a write");
        let waited = Duration::from_millis(2000)..Duration::from_millis(2150);
        assert!(waited.contains(&written), "{way:?}: {written:?}");
    }
}
