// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! An unmute, a higher gain and a power-on asked for while a lower volume waits for the device to
//! say where its volume stands, over the real session: they go out behind that volume, so no sound
//! comes at a level above the one asked for. A mute, a lower gain and a power-off go out at once.

use super::climb::{FREYA_POWER, FREYA_VOLUME, level, linked};
use super::unheard::{Told, WAYS, Way, ask, put, told};
use super::*;
use crate::writer::{Mode, Options, Origin, Outcome};

const FREYA_GAIN: FunctionId = FunctionId::two(3, 2);
const FREYA_MUTE: FunctionId = FunctionId::two(4, 1);

type Fake = Arc<svolder_ble::FakeTransport>;

/// How the device comes to be one whose level has yet to be heard.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Back {
    /// Off and on again.
    On,
    /// On a new link.
    Linked,
}

/// What lets sound through: the control and its value.
type Louder = (&'static str, &'static str);

const UNMUTE: Louder = ("mute", "off");
const GAIN_UP: Louder = ("gain", "2");
const POWER_ON: Louder = ("power", "on");

/// The reading of the control `id`, a switch's as 0 or 1.
fn reads(transport: &Fake, id: FunctionId) -> Option<i64> {
    let device = transport.device();
    let device = device.lock().expect("the fake device");
    match device.reading(id)? {
        Value::Bool(on) => Some(i64::from(on)),
        value => value.as_i64(),
    }
}

/// Whether what `louder` asks for has happened to the device.
fn is_loud(transport: &Fake, louder: Louder) -> bool {
    match louder {
        UNMUTE => reads(transport, FREYA_MUTE) == Some(0),
        GAIN_UP => reads(transport, FREYA_GAIN) == Some(2),
        _ => reads(transport, FREYA_POWER) == Some(1),
    }
}

/// Set the control `key` to `value` as a key of the terminal does.
fn set(handle: &DeviceHandle, key: &str, value: &str) -> oneshot::Receiver<Outcome> {
    asked(handle, key, value, true)
}

fn asked(
    handle: &DeviceHandle,
    key: &str,
    value: &str,
    no_wait: bool,
) -> oneshot::Receiver<Outcome> {
    let command = Command::Set {
        key: key.into(),
        value: value.into(),
        step: 1,
        no_wait,
    };
    handle.writer.submit(Origin::Socket, command, Mode::Ordered)
}

/// What the front end behind `answer` was told.
async fn heard_back(answer: oneshot::Receiver<Outcome>) -> Told {
    match answer.await.expect("an answer") {
        Outcome::Done(response) => told(response),
        Outcome::Superseded => Told::Superseded,
        Outcome::Cancelled(why) => panic!("{why}"),
    }
}

/// The answers of the device get lost, though it reports its buttons.
const LOST: u64 = u64::MAX;

/// A Freya 2 last heard at 100 on low gain, on and muted, which is `back` at `raw`, and whose
/// answers take `late`.
async fn back(back: Back, raw: u8, late: u64) -> (Fake, DeviceHandle) {
    let (transport, handle) = linked("freya2", FREYA_VOLUME, 100).await;
    tokio::time::sleep(Duration::from_secs(5)).await;
    for (key, value) in [("power", "on"), ("gain", "1"), ("mute", "on")] {
        heard_back(asked(&handle, key, value, false)).await;
    }
    tokio::time::sleep(Duration::from_secs(1)).await;
    match late {
        LOST => transport.lose_answers(true),
        _ => transport.answer_late(Duration::from_millis(late)),
    }
    put(&transport, raw);
    match back {
        Back::On => {
            let power = |on| Message::status(FREYA_POWER, Value::Bool(on));
            transport.push(&[power(false), power(true)]);
        }
        Back::Linked => {
            transport.sever();
            let mut feed = handle.feed.clone();
            feed.wait_for(|feed| !feed.connected).await.expect("down");
            feed.wait_for(|feed| feed.connected).await.expect("up");
        }
    }
    tokio::time::sleep(Duration::from_millis(15)).await;
    (transport, handle)
}

/// The highest the volume is with what `louder` asks for in effect, over the next `span`, and when
/// that came: 0 and nothing while it is not.
async fn loudest(transport: &Fake, louder: Louder, span: Duration) -> (i64, Option<Duration>) {
    let started = tokio::time::Instant::now();
    let (mut most, mut when) = (0, None);
    while started.elapsed() < span {
        if is_loud(transport, louder) {
            most = most.max(level(transport, FREYA_VOLUME));
            when.get_or_insert(started.elapsed());
        }
        tokio::time::sleep(Duration::from_millis(1)).await;
    }
    (most, when)
}

/// From every front end, with the level heard soon, after a third of a second or never: an unmute
/// or a higher gain asked for after a volume of 30 is heard at 30 and no higher, and comes. Who
/// asks for it is not told that it is done before it is.
#[tokio::test(start_paused = true)]
async fn an_unmute_or_a_higher_gain_goes_out_behind_a_lower_volume_that_waits() {
    for from in [Back::On, Back::Linked] {
        for louder in [UNMUTE, GAIN_UP] {
            for way in WAYS {
                for late in [30, 300, 60_000] {
                    for gap in [0, 20, 200] {
                        let case = format!("{from:?}, {louder:?}, {way:?}, {late} ms, {gap} ms on");
                        let (transport, handle) = back(from, 100, late).await;
                        let _lower = ask(&handle, way, 30, 1);
                        tokio::time::sleep(Duration::from_millis(gap)).await;
                        let started = tokio::time::Instant::now();
                        let answer = set(&handle, louder.0, louder.1);
                        let answer =
                            tokio::spawn(
                                async move { (heard_back(answer).await, started.elapsed()) },
                            );
                        let (most, when) =
                            loudest(&transport, louder, Duration::from_secs(5)).await;
                        assert_eq!(most, 30, "{case}");
                        assert_eq!(level(&transport, FREYA_VOLUME), 30, "{case}");
                        let (told, answered) = answer.await.expect("an answer");
                        assert_eq!(told, Told::Level(None), "{case}");
                        let when = when.expect("it comes");
                        // The device is looked at once a millisecond.
                        let looked = when - Duration::from_millis(1);
                        assert!(answered >= looked, "{case}: {answered:?}, {when:?}");
                        assert!(when < Duration::from_millis(2150), "{case}: {when:?}");
                    }
                }
            }
        }
    }
}

/// One asked for around the moment the wait ends, by a level heard or by the two seconds, is heard
/// no higher either.
#[tokio::test(start_paused = true)]
async fn an_unmute_as_the_wait_ends_is_heard_no_higher() {
    for way in [
        Way::Dial,
        Way::Command { no_wait: true },
        Way::Command { no_wait: false },
    ] {
        for (late, around) in [(300, 250..345), (60_000, 1980..2030)] {
            for gap in around.step_by(3) {
                let case = format!("{way:?}, {late} ms, {gap} ms on");
                let (transport, handle) = back(Back::On, 100, late).await;
                let _lower = ask(&handle, way, 30, 1);
                tokio::time::sleep(Duration::from_millis(gap)).await;
                let _louder = set(&handle, "mute", "off");
                let (most, _) = loudest(&transport, UNMUTE, Duration::from_secs(5)).await;
                assert_eq!(most, 30, "{case}");
            }
        }
    }
}

/// Asked for before the lower volume it goes out first, at once. One that is still in the line
/// then, behind the mute before it, goes out behind the volume.
#[tokio::test(start_paused = true)]
async fn an_unmute_asked_for_before_the_lower_volume_goes_first_unless_it_is_in_the_line() {
    for way in WAYS {
        let (transport, handle) = back(Back::On, 100, 300).await;
        let _louder = set(&handle, "mute", "off");
        let _lower = ask(&handle, way, 30, 1);
        let (_, when) = loudest(&transport, UNMUTE, Duration::from_secs(5)).await;
        let when = when.expect("it comes");
        assert!(when < Duration::from_millis(60), "{way:?}: {when:?}");
        assert_eq!(level(&transport, FREYA_VOLUME), 30, "{way:?}");

        let (transport, handle) = back(Back::On, 100, 300).await;
        let _mute = asked(&handle, "mute", "on", false);
        let _louder = set(&handle, "mute", "off");
        let _lower = ask(&handle, way, 30, 1);
        let (most, when) = loudest(&transport, UNMUTE, Duration::from_secs(5)).await;
        assert_eq!((most, when.is_some()), (30, true), "{way:?}: in the line");
    }
}

/// With no lower volume that waits nothing is held: an unmute, a higher gain and a power-on go out
/// at once, just after power-on as at any time, and so does a lower gain while a volume waits.
#[tokio::test(start_paused = true)]
async fn nothing_waits_without_a_lower_volume_that_does() {
    let soon = Duration::from_millis(60);
    for late in [300, 60_000] {
        for louder in [UNMUTE, GAIN_UP, POWER_ON] {
            let (_transport, handle) = back(Back::On, 100, late).await;
            let answer = heard_back(set(&handle, louder.0, louder.1));
            let told = tokio::time::timeout(soon, answer).await;
            assert_eq!(told, Ok(Told::Level(None)), "{louder:?}, {late} ms");
        }
        let (transport, handle) = back(Back::On, 100, late).await;
        heard_back(set(&handle, "gain", "2")).await;
        tokio::time::sleep(soon).await;
        assert!(is_loud(&transport, GAIN_UP));
        let _lower = ask(&handle, Way::Slider, 30, 1);
        let told = tokio::time::timeout(soon, heard_back(set(&handle, "gain", "1"))).await;
        assert_eq!(told, Ok(Told::Level(None)), "a lower gain, {late} ms");
        assert_eq!(level(&transport, FREYA_VOLUME), 100, "the volume waits");

        // One lower than the gain on its way, though not than the one still shown.
        let (transport, handle) = back(Back::On, 100, late).await;
        let _high = set(&handle, "gain", "2");
        let _lower = ask(&handle, Way::Slider, 30, 1);
        let told = tokio::time::timeout(soon, heard_back(set(&handle, "gain", "1"))).await;
        assert_eq!(told, Ok(Told::Level(None)), "a gain back down, {late} ms");
        assert_eq!(level(&transport, FREYA_VOLUME), 100, "the volume waits");
    }
}

/// A mute asked for behind an unmute that waits goes out at once and takes its place, and that of a
/// higher gain; so does a power-off. The volume goes out all the same behind the mute.
#[tokio::test(start_paused = true)]
async fn a_mute_and_a_power_off_go_at_once_and_drop_what_waits() {
    for way in WAYS {
        for (key, value) in [("mute", "on"), ("power", "off")] {
            for louder in [UNMUTE, GAIN_UP] {
                for late in [300, 60_000] {
                    let case = format!("{way:?}, {key} {value} after {louder:?}, {late} ms");
                    let (transport, handle) = back(Back::On, 100, late).await;
                    let _lower = ask(&handle, way, 30, 1);
                    tokio::time::sleep(Duration::from_millis(20)).await;
                    let answer = set(&handle, louder.0, louder.1);
                    tokio::time::sleep(Duration::from_millis(20)).await;
                    let quiet = heard_back(set(&handle, key, value));
                    let quiet = tokio::time::timeout(Duration::from_millis(60), quiet).await;
                    assert_eq!(quiet, Ok(Told::Level(None)), "{case}");
                    let (_, when) = loudest(&transport, louder, Duration::from_secs(6)).await;
                    assert_eq!(when, None, "{case}");
                    assert_eq!(heard_back(answer).await, Told::Superseded, "{case}");
                    if key == "mute" {
                        assert_eq!(level(&transport, FREYA_VOLUME), 30, "{case}");
                    }
                }
            }
        }
    }
}

/// The device muted at its own buttons after the unmute was asked for stays muted.
#[tokio::test(start_paused = true)]
async fn a_mute_at_the_device_itself_drops_an_unmute_that_waits() {
    let (transport, handle) = back(Back::On, 100, LOST).await;
    let muted = |on| {
        let device = transport.device();
        let mut device = device.lock().expect("the fake device");
        device.set_raw(FREYA_MUTE, Value::Bool(on));
        drop(device);
        transport.push(&[Message::status(FREYA_MUTE, Value::Bool(on))]);
    };
    muted(false);
    tokio::time::sleep(Duration::from_millis(20)).await;
    let _lower = ask(&handle, Way::Slider, 30, 1);
    let answer = set(&handle, "mute", "off");
    tokio::time::sleep(Duration::from_millis(20)).await;
    muted(true);
    tokio::time::sleep(Duration::from_secs(6)).await;
    assert!(!is_loud(&transport, UNMUTE), "it stays muted");
    assert_eq!(heard_back(answer).await, Told::Superseded);
    assert_eq!(level(&transport, FREYA_VOLUME), 30);
}

/// A lost link drops what waits behind the volume as it drops the volume: the device that comes
/// back stays muted, and who asked is told that the link is gone.
#[tokio::test(start_paused = true)]
async fn an_unmute_that_waits_is_dropped_with_the_link() {
    for way in WAYS {
        for lost in [1, 100, 1000] {
            let case = format!("{way:?}, lost after {lost} ms");
            let (transport, handle) = back(Back::On, 100, 60_000).await;
            let _lower = ask(&handle, way, 30, 1);
            tokio::time::sleep(Duration::from_millis(5)).await;
            let answer = set(&handle, "mute", "off");
            tokio::time::sleep(Duration::from_millis(lost)).await;
            transport.answer_late(Duration::from_millis(30));
            transport.sever();
            tokio::time::sleep(Duration::from_secs(30)).await;
            assert!(handle.feed.borrow().links > 1, "{case}: it is back");
            assert!(!is_loud(&transport, UNMUTE), "{case}");
            assert_eq!(level(&transport, FREYA_VOLUME), 100, "{case}");
            let told = heard_back(answer).await;
            assert_eq!(told, Told::Refused(svolder_ipc::CODE_LINK), "{case}");
        }
    }
}

/// What waits goes out in the order it was asked for, the newest of each control alone, and behind
/// the volume that takes the place of the one that waited, be it a louder one.
#[tokio::test(start_paused = true)]
async fn what_waits_goes_out_in_order_behind_the_newest_volume() {
    for (then, ends) in [(None, 30), (Some(20), 20), (Some(110), 110)] {
        let (transport, handle) = back(Back::On, 100, 300).await;
        let _lower = ask(&handle, Way::Slider, 30, 1);
        let first = set(&handle, "gain", "2");
        let unmuted = set(&handle, "mute", "off");
        let gain = set(&handle, "gain", "2");
        if let Some(then) = then {
            let _newer = ask(&handle, Way::Command { no_wait: true }, then, 1);
        }
        let mut order = Vec::new();
        for _ in 0..5000 {
            tokio::time::sleep(Duration::from_millis(1)).await;
            let volume = level(&transport, FREYA_VOLUME);
            for louder in [UNMUTE, GAIN_UP] {
                let seen = order.iter().any(|(key, _)| *key == louder.0);
                if is_loud(&transport, louder) && !seen {
                    order.push((louder.0, volume));
                }
            }
        }
        assert_eq!(order, [("mute", ends), ("gain", ends)], "then {then:?}");
        assert_eq!(heard_back(first).await, Told::Superseded, "then {then:?}");
        assert_eq!(
            heard_back(unmuted).await,
            Told::Level(None),
            "then {then:?}"
        );
        assert_eq!(heard_back(gain).await, Told::Level(None), "then {then:?}");
    }
}

/// A front end that sends its next write only after the answer to this one, as the terminal does,
/// is told at once that its unmute waits. The mute it sends then goes out at once.
#[tokio::test(start_paused = true)]
async fn a_terminal_is_told_at_once_that_its_unmute_waits() {
    for late in [300, 60_000] {
        for mute in [false, true] {
            let case = format!("{late} ms, then a mute {mute}");
            let (transport, handle) = back(Back::On, 100, late).await;
            let _lower = ask(&handle, Way::Bar, 30, 1);
            let press = |value: &str| {
                let command = Command::Set {
                    key: "mute".into(),
                    value: value.into(),
                    step: 1,
                    no_wait: true,
                };
                let options = Options {
                    early: true,
                    ..Mode::Ordered.into()
                };
                heard_back(handle.writer.submit(Origin::Socket, command, options))
            };
            let soon = Duration::from_millis(5);
            let told = tokio::time::timeout(soon, press("off")).await;
            assert_eq!(told, Ok(Told::Waits), "{case}");
            if mute {
                // The ask for the level went out just before it.
                let told = tokio::time::timeout(soon * 9, press("on")).await;
                assert_eq!(told, Ok(Told::Level(None)), "{case}: the mute goes out");
            }
            let (most, _) = loudest(&transport, UNMUTE, Duration::from_secs(5)).await;
            assert_eq!(most, if mute { 0 } else { 30 }, "{case}");
        }
    }
}
