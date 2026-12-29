// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! A level the web page, Home Assistant or an assistant asks for as such, over the real session: a
//! lowering, and a raise on a muted device, are not written over a volume read lower meanwhile.

use super::climb::{at, balance, highest, settled_at, turn};
use super::*;
use crate::writer::{Glided, Mode, Origin, Outcome};

/// The Gungnir 2's mute.
const MUTE: FunctionId = FunctionId::one(5);

/// The front ends that ask for a level as such.
const ASKING: [Origin; 3] = [Origin::Web, Origin::Mqtt, Origin::Mcp];

/// The front end's glide of the volume to `raw`.
fn ask(handle: &DeviceHandle, origin: Origin, raw: i64) -> tokio::sync::oneshot::Receiver<Glided> {
    let volume = "volume".to_string();
    handle.writer.glide(origin, volume, raw, Mode::Latest)
}

/// An assistant's glide of the volume to `raw`, which nothing asked for later takes the place of.
fn assist(handle: &DeviceHandle, raw: i64) -> tokio::sync::oneshot::Receiver<Glided> {
    let volume = "volume".to_string();
    handle.writer.glide(Origin::Mcp, volume, raw, Mode::Ordered)
}

/// `svolder set volume` to `raw`, which waits for no echo.
fn set(handle: &DeviceHandle, raw: i64) -> tokio::sync::oneshot::Receiver<Outcome> {
    let command = Command::Set {
        key: "volume".into(),
        value: raw.to_string(),
        step: 1,
        no_wait: true,
    };
    handle.writer.submit(Origin::Socket, command, Mode::Ordered)
}

/// The terminal's bar dragged to `raw` from the `from` it shows.
fn drag(handle: &DeviceHandle, from: i64, raw: i64) -> tokio::sync::oneshot::Receiver<Outcome> {
    let volume = "volume".to_string();
    handle
        .writer
        .set_from(Origin::Socket, volume, raw, from, None)
}

/// Whether a glide was told that another hand came after it.
fn outdated(glided: &Glided) -> bool {
    let why = "not done: the volume was changed meanwhile";
    matches!(glided, Glided::Landed(Response::Error { message, .. }) if message == why)
}

/// The level a landed glide was answered with.
fn landed(glided: &Glided) -> Option<i64> {
    match glided {
        Glided::Landed(Response::Value(read)) => read.raw.as_i64(),
        _ => None,
    }
}

/// The device reads itself muted, or not, which it reports.
async fn mute(transport: &svolder_ble::FakeTransport, on: u8) {
    let device = transport.device();
    let set = device
        .lock()
        .map(|mut device| device.set_raw(MUTE, Value::U8(on)));
    set.expect("the fake device");
    transport.push(&[Message::status(MUTE, Value::U8(on))]);
    tokio::time::sleep(Duration::from_millis(50)).await;
}

/// A lower level asked for waits behind another control's write, whose wait reads the knob turned
/// down below it: the volume stays at the knob, and the answer says so. With no knob turned it goes
/// out as soon as that write is answered.
#[tokio::test(start_paused = true)]
async fn a_lower_level_asked_for_is_not_written_over_a_knob_turned_below_it() {
    for origin in ASKING {
        for (from, to) in [(120, 110), (100, 98), (90, 85), (60, 40)] {
            for (phase, turned) in [(0, true), (30, true), (60, true), (90, true), (30, false)] {
                let case = format!("{origin:?}, {from} to {to}, {phase} ms in, turned {turned}");
                let (transport, handle) = settled_at(from).await;
                transport.answer_late(Duration::from_millis(100));
                let _written = balance(&handle);
                tokio::time::sleep(Duration::from_millis(phase)).await;
                let asked = ask(&handle, origin, to);
                tokio::task::yield_now().await;
                if turned {
                    turn(&transport, 10);
                } else {
                    tokio::time::sleep(Duration::from_millis(105 - phase)).await;
                    assert_eq!(at(&transport), to, "{case}: at once");
                }
                let top = highest(&transport, Duration::from_secs(3)).await;
                let ends = if turned { 10 } else { to };
                assert_eq!(top, ends, "{case}");
                let glided = asked.await.expect("an answer");
                assert_eq!(landed(&glided), Some(ends), "{case}: {glided:?}");
            }
        }
    }
}

/// The same behind a lowering of its own still on its way, whose answer comes with the knob's
/// report, so svolder has read the knob's level as it writes. A raise is told that the knob came after it.
#[tokio::test(start_paused = true)]
async fn a_level_that_waits_behind_the_one_before_it_is_not_written_over_the_knob() {
    for origin in ASKING {
        for (muted, from, before, to) in [
            (0, 120, 115, 110),
            (0, 90, 88, 85),
            (0, 60, 50, 40),
            (1, 94, 90, 97),
            (1, 60, 40, 120),
        ] {
            let case = format!("{origin:?}, muted {muted}, {from} to {before} to {to}");
            let (transport, handle) = settled_at(from).await;
            mute(&transport, muted).await;
            transport.answer_late(Duration::from_millis(100));
            let _before = ask(&handle, origin, before);
            tokio::time::sleep(Duration::from_millis(20)).await;
            assert_eq!(at(&transport), before, "{case}");
            let asked = ask(&handle, origin, to);
            tokio::time::sleep(Duration::from_millis(20)).await;
            turn(&transport, 10);
            let top = highest(&transport, Duration::from_secs(3)).await;
            assert_eq!(top, 10, "{case}");
            let glided = asked.await.expect("an answer");
            let answered = match to > before {
                true => outdated(&glided),
                false => landed(&glided) == Some(10),
            };
            assert!(answered, "{case}: {glided:?}");
        }
    }
}

/// A lower level asked for with nothing else on its way is at the device within a millisecond, and
/// so is one the terminal's bar is dragged to.
#[tokio::test(start_paused = true)]
async fn a_lower_level_asked_for_waits_for_nothing() {
    for (from, to) in [(120, 110), (90, 85), (60, 40)] {
        for origin in ASKING {
            let (transport, handle) = settled_at(from).await;
            let _asked = ask(&handle, origin, to);
            tokio::time::sleep(Duration::from_millis(1)).await;
            assert_eq!(at(&transport), to, "{origin:?} from {from}");
        }
        let (transport, handle) = settled_at(from).await;
        let _dragged = drag(&handle, i64::from(from), to);
        tokio::time::sleep(Duration::from_millis(1)).await;
        assert_eq!(at(&transport), to, "the terminal's bar from {from}");
    }
}

/// A deeper level still waits in the line, and Home Assistant's slider moves above it and down a
/// little: the slider's last level lands after the deeper one, and the volume ends there.
#[tokio::test(start_paused = true)]
async fn a_slider_let_go_above_a_level_that_waits_ends_where_it_was_let_go() {
    for late in [30, 100, 250] {
        for assistant in [false, true] {
            for slid in [&[70][..], &[71, 70], &[80, 60, 50], &[95, 11]] {
                let case = format!("answers {late} ms, an assistant {assistant}, {slid:?}");
                let (transport, handle) = settled_at(110).await;
                transport.answer_late(Duration::from_millis(late));
                let _page = ask(&handle, Origin::Web, 97);
                tokio::time::sleep(Duration::from_millis(2)).await;
                assert_eq!(at(&transport), 97, "{case}");
                match assistant {
                    true => drop(assist(&handle, 10)),
                    false => drop(set(&handle, 10)),
                }
                for &raw in slid {
                    tokio::time::sleep(Duration::from_millis(2)).await;
                    drop(ask(&handle, Origin::Mqtt, raw));
                }
                tokio::time::sleep(Duration::from_secs(3)).await;
                assert_eq!(Some(&at(&transport)), slid.last(), "{case}");
            }
        }
    }
}

/// A lower level an assistant asked for waits in the line as `−` is pressed on the page: it lands
/// as it was asked, and the press goes its own steps below it, counted once.
#[tokio::test(start_paused = true)]
async fn a_press_behind_a_waiting_lower_level_is_counted_once() {
    for (asked, by, ends) in [(45, -3, 42), (45, -1, 44), (80, -10, 70)] {
        let (transport, handle) = settled_at(110).await;
        transport.answer_late(Duration::from_millis(100));
        let _page = ask(&handle, Origin::Web, 97);
        tokio::time::sleep(Duration::from_millis(5)).await;
        let assisted = assist(&handle, asked);
        tokio::time::sleep(Duration::from_millis(5)).await;
        let volume = "volume".to_string();
        let _pressed = handle
            .writer
            .press(Origin::Web, volume, 110 + by, by, Mode::Latest);
        tokio::time::sleep(Duration::from_secs(3)).await;
        assert_eq!(at(&transport), ends, "{asked}, then {by}");
        let glided = assisted.await.expect("an answer");
        assert_eq!(landed(&glided), Some(asked), "then {by}: {glided:?}");
    }
}

/// A raise above three quarters on a muted device goes to three quarters and no further, and is not
/// written over a knob turned down while it waits behind another control's write.
#[tokio::test(start_paused = true)]
async fn a_raise_on_a_muted_device_is_not_written_over_a_knob_turned_below_it() {
    for origin in ASKING {
        for (from, to, knob) in [(94, 97, 47), (40, 120, 10)] {
            for (phase, turned) in [(0, true), (45, true), (90, true), (45, false)] {
                let case = format!("{origin:?}, {from} to {to}, {phase} ms in, turned {turned}");
                let (transport, handle) = settled_at(from).await;
                mute(&transport, 1).await;
                transport.answer_late(Duration::from_millis(100));
                let _written = balance(&handle);
                tokio::time::sleep(Duration::from_millis(phase)).await;
                let asked = ask(&handle, origin, to);
                tokio::task::yield_now().await;
                if turned {
                    turn(&transport, knob);
                }
                tokio::time::sleep(Duration::from_secs(1)).await;
                mute(&transport, 0).await;
                let top = highest(&transport, Duration::from_secs(4)).await;
                let ends = if turned { i64::from(knob) } else { 95 };
                assert_eq!(top, ends, "{case}");
                let glided = asked.await.expect("an answer");
                let answered = match turned {
                    true => outdated(&glided),
                    false => landed(&glided) == Some(95),
                };
                assert!(answered, "{case}: {glided:?}");
            }
        }
    }
}

/// A raise asked for once the knob's level is read goes out as asked: at once up to three quarters,
/// and by a climb above that; on a muted device to three quarters.
#[tokio::test(start_paused = true)]
async fn a_raise_asked_for_after_the_knob_was_read_goes_out_as_asked() {
    for origin in ASKING {
        for (muted, to, ends) in [(0, 80, 80), (0, 100, 100), (1, 80, 80), (1, 100, 95)] {
            let (transport, handle) = settled_at(110).await;
            turn(&transport, 10);
            mute(&transport, muted).await;
            transport.answer_late(Duration::from_millis(100));
            let _written = balance(&handle);
            let asked = ask(&handle, origin, to);
            let top = highest(&transport, Duration::from_secs(5)).await;
            asked.await.expect("an answer");
            assert_eq!(top, ends, "{origin:?}, muted {muted}, to {to}");
        }
    }
}
