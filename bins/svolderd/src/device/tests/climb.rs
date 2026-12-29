// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! A volume's climb over the real session: a knob turned while a step of it is on its way to the
//! device, whose report the session reads before the step's echo, or before it writes the step.

use super::*;
use crate::writer::{Glided, Mode, Origin, Outcome};

/// The volume's function on the Gungnir 2.
pub(super) const VOLUME: FunctionId = FunctionId::one(10);

/// The volume's function on the Freya 2, and its power function.
pub(super) const FREYA_VOLUME: FunctionId = FunctionId::two(6, 1);
pub(super) const FREYA_POWER: FunctionId = FunctionId::one(10);

/// The volume's report at `raw`.
pub(super) fn volume(raw: u8) -> Message {
    Message::status(VOLUME, Value::U8(raw))
}

/// A linked actor over a fake Gungnir 2 at `raw`, whose answers take 30 ms.
async fn linked_at(raw: u8) -> (Arc<svolder_ble::FakeTransport>, DeviceHandle) {
    linked("gungnir2-v2", VOLUME, raw).await
}

/// A linked actor over a fake of the built-in `profile`, whose volume function is `volume`, at `raw`:
/// its answers take 30 ms.
pub(super) async fn linked(
    profile: &str,
    volume: FunctionId,
    raw: u8,
) -> (Arc<svolder_ble::FakeTransport>, DeviceHandle) {
    let registry = Registry::builtin().expect("the built-in profiles load");
    let transport = Arc::new(svolder_ble::FakeTransport::from_profile(
        registry.get(profile).expect("a built-in"),
        "0102030405060708".parse().expect("a valid unit id"),
        3,
        Passphrase::from_text("1234").expect("four digits"),
    ));
    let device = transport.device();
    device
        .lock()
        .expect("the fake device")
        .set_raw(volume, Value::U8(raw));
    let shared = Arc::clone(&transport) as Arc<dyn Transport>;
    let handle = spawn(
        Arc::clone(&shared),
        Arc::new(Registry::builtin().unwrap()),
        fake_config("1234"),
        scan_for(&shared),
    )
    .expect("the actor starts");
    let mut feed = handle.feed.clone();
    tokio::time::timeout(
        Duration::from_secs(60),
        feed.wait_for(|feed| feed.connected && feed.current(volume) == Some(i64::from(raw))),
    )
    .await
    .expect("the link comes up in time")
    .expect("the actor runs");
    transport.answer_late(Duration::from_millis(30));
    (transport, handle)
}

/// The volume the Gungnir 2 is at.
pub(super) fn at(transport: &svolder_ble::FakeTransport) -> i64 {
    level(transport, VOLUME)
}

/// The level the device's function `id` is at.
pub(super) fn level(transport: &svolder_ble::FakeTransport, id: FunctionId) -> i64 {
    let device = transport.device();
    let device = device.lock().expect("the fake device");
    let reading = device.reading(id).expect("a level");
    reading.as_i64().expect("a raw step")
}

/// The web page's glide of the volume to `raw`, answered.
async fn glide(handle: &DeviceHandle, raw: i64) -> Glided {
    handle
        .writer
        .glide(Origin::Web, "volume".into(), raw, Mode::Latest)
        .await
        .expect("an answer")
}

/// A knob turned down while a climb's step is on its way ends the climb, though the step's echo
/// follows the knob's report and is what the volume reads: nothing is written after that step.
#[tokio::test(start_paused = true)]
async fn a_knob_turned_down_while_a_climbs_step_is_on_its_way_ends_the_climb() {
    let (transport, handle) = linked_at(100).await;
    glide(&handle, 120).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    let before = at(&transport);
    assert!((101..119).contains(&before), "it climbs: {before}");
    transport.report_before_next_write(volume(60));
    tokio::time::sleep(Duration::from_secs(4)).await;
    assert_eq!(at(&transport), before + 1, "the step on its way, no more");
    assert_eq!(*handle.writer.climb().borrow(), None);
}

/// A knob turned down while a glide's first step is on its way starts no climb: the step lands, and
/// the glide is answered with it.
#[tokio::test(start_paused = true)]
async fn a_knob_turned_down_while_a_glides_first_step_is_on_its_way_starts_no_climb() {
    let (transport, handle) = linked_at(63).await;
    transport.report_before_next_write(volume(40));
    let glided = glide(&handle, 120).await;
    assert!(matches!(glided, Glided::Landed(_)), "{glided:?}");
    tokio::time::sleep(Duration::from_secs(4)).await;
    assert_eq!(at(&transport), 95);
}

/// A knob turned down while a write to the volume is on its way ends the glide asked for behind that
/// write, whether it climbs already or its first step still waits: nothing is written after it.
#[tokio::test(start_paused = true)]
async fn a_knob_turned_down_under_a_write_on_its_way_ends_the_glide_behind_it() {
    for (from, write) in [(110, 105), (63, 64)] {
        let (transport, handle) = linked_at(from).await;
        transport.report_before_next_write(volume(40));
        let command = Command::Set {
            key: "volume".into(),
            value: write.to_string(),
            step: 1,
            no_wait: false,
        };
        let written = handle.writer.submit(Origin::Mqtt, command, Mode::Ordered);
        let glided = glide(&handle, 120).await;
        written.await.expect("an answer");
        tokio::time::sleep(Duration::from_secs(4)).await;
        assert_eq!(at(&transport), write, "from {from}: {glided:?}");
        assert_eq!(*handle.writer.climb().borrow(), None);
    }
}

/// What the device reports of the volume it had before a step, late, is no knob: the climb goes on
/// to its target, and so does one whose first step such a report follows.
#[tokio::test(start_paused = true)]
async fn a_late_report_of_the_volume_before_a_step_leaves_the_climb_on() {
    let (transport, handle) = linked_at(63).await;
    transport.report_before_next_write(volume(63));
    let glided = glide(&handle, 120).await;
    assert!(matches!(glided, Glided::Climbing { .. }), "{glided:?}");
    tokio::time::sleep(Duration::from_millis(300)).await;
    let before = u8::try_from(at(&transport)).expect("a raw step");
    assert!((96..119).contains(&before), "it climbs: {before}");
    transport.report_before_next_write(volume(before));
    tokio::time::sleep(Duration::from_secs(4)).await;
    assert_eq!(at(&transport), 120);
}

/// A Freya 2 that comes back on is asked for everything again, and a step waits for those reports
/// before it is written. A knob turned down by then shows in them alone: neither that step nor any
/// after it is written. With no knob turned, the glide reaches its target.
#[tokio::test(start_paused = true)]
async fn a_knob_turned_down_while_a_step_waits_for_a_refresh_ends_the_glide() {
    let mut ended = Vec::new();
    for (from, turned) in [(63, 40), (100, 60), (63, 63), (100, 100)] {
        let (transport, handle) = linked("freya2", FREYA_VOLUME, from).await;
        // Longer than a climb waits for its first step, so that step waits for the refresh too.
        transport.answer_late(Duration::from_millis(150));
        {
            let device = transport.device();
            let mut device = device.lock().expect("the fake device");
            device.set_raw(FREYA_POWER, Value::Bool(true));
            device.set_raw(FREYA_VOLUME, Value::U8(turned));
        }
        transport.push(&[Message::status(FREYA_POWER, Value::Bool(true))]);
        let mut feed = handle.feed.clone();
        tokio::time::timeout(
            Duration::from_secs(1),
            feed.wait_for(|feed| feed.current_step(FREYA_POWER) == Some(1)),
        )
        .await
        .expect("the power is read in time")
        .expect("the actor runs");
        let read = handle.feed.borrow().current(FREYA_VOLUME);
        assert_eq!(read, Some(i64::from(from)), "the knob is not read yet");
        glide(&handle, 120).await;
        tokio::time::sleep(Duration::from_secs(6)).await;
        assert_eq!(*handle.writer.climb().borrow(), None, "from {from}");
        ended.push((from, turned, level(&transport, FREYA_VOLUME)));
    }
    let expected = [(63, 40, 40), (100, 60, 60), (63, 63, 120), (100, 100, 120)];
    assert_eq!(
        ended, expected,
        "volume before, knob turned to, volume after"
    );
}

/// The highest the device's volume goes in the next `span`, looked at every millisecond.
pub(super) async fn highest(transport: &svolder_ble::FakeTransport, span: Duration) -> i64 {
    let until = tokio::time::Instant::now() + span;
    let mut top = at(transport);
    while tokio::time::Instant::now() < until {
        tokio::time::sleep(Duration::from_millis(1)).await;
        top = top.max(at(transport));
    }
    top
}

/// Turn the device's volume knob to `raw`, which it reports.
pub(super) fn turn(transport: &svolder_ble::FakeTransport, raw: u8) {
    let device = transport.device();
    let mut device = device.lock().expect("the fake device");
    device.set_raw(VOLUME, Value::U8(raw));
    drop(device);
    transport.push(&[volume(raw)]);
}

/// [`linked_at`], once the answers to what the daemon asks of a new link are in: a report made while
/// one is on its way reaches the daemon only after it.
pub(super) async fn settled_at(raw: u8) -> (Arc<svolder_ble::FakeTransport>, DeviceHandle) {
    let linked = linked_at(raw).await;
    tokio::time::sleep(Duration::from_secs(5)).await;
    linked
}

/// Another control's write, whose answer the device's next command waits behind.
pub(super) fn balance(handle: &DeviceHandle) -> tokio::sync::oneshot::Receiver<Outcome> {
    let command = Command::Set {
        key: "balance".into(),
        value: "70".into(),
        step: 1,
        no_wait: false,
    };
    handle.writer.submit(Origin::Web, command, Mode::Latest)
}

/// A step of a climb waits behind another control's write, whose answer takes 100 ms, and the knob is
/// turned down meanwhile: the step is not written over it, at any moment of the climb, and the feed
/// reads the knob's level by the time the climb is over, also with one more write waiting.
#[tokio::test(start_paused = true)]
async fn a_climbs_step_behind_another_controls_write_is_not_written_over_a_knob_turned_down() {
    for phase in (0..150).step_by(3) {
        let (transport, handle) = settled_at(100).await;
        glide(&handle, 120).await;
        let mut climb = handle.writer.climb();
        tokio::time::sleep(Duration::from_millis(300 + phase)).await;
        transport.answer_late(Duration::from_millis(100));
        turn(&transport, 10);
        let _written = balance(&handle);
        tokio::time::sleep(Duration::from_millis(90)).await;
        let command = Command::Set {
            key: "input".into(),
            value: "2".into(),
            step: 1,
            no_wait: false,
        };
        let _behind = handle.writer.submit(Origin::Web, command, Mode::Latest);
        climb
            .wait_for(Option::is_none)
            .await
            .expect("the writer runs");
        let read = handle.feed.borrow().current(VOLUME);
        assert_eq!(read, Some(10), "the climb is over, at {phase}");
        let top = highest(&transport, Duration::from_secs(4)).await;
        assert_eq!(top, 10, "at {phase}");
    }
}

/// The terminal's own climb, a step at a time worked out from the reading and sent without waiting:
/// its step that waits behind another control's write is not written over a knob turned down either,
/// and is answered with the knob's level. With no knob turned every step goes out.
#[tokio::test(start_paused = true)]
async fn a_terminals_step_behind_another_write_is_not_written_over_a_knob_turned_down() {
    for turned in [true, false] {
        for phase in (0..90).step_by(10) {
            let (transport, handle) = settled_at(100).await;
            transport.answer_late(Duration::from_millis(100));
            let _written = balance(&handle);
            tokio::time::sleep(Duration::from_millis(phase)).await;
            let stepped = handle
                .writer
                .set_from(Origin::Socket, "volume".into(), 101, 100, None);
            tokio::task::yield_now().await;
            if turned {
                turn(&transport, 10);
            }
            let answer = stepped.await.expect("an answer");
            let read = match &answer {
                Outcome::Done(Response::Value(vo)) => vo.raw.as_i64(),
                _ => None,
            };
            let top = highest(&transport, Duration::from_secs(1)).await;
            let expected = if turned { (Some(10), 10) } else { (None, 101) };
            assert_eq!((read, top), expected, "at {phase}: {answer:?}");
        }
    }
}

/// A higher level a person asks for, typed or by a slider, is not written over a knob turned while it
/// waited behind another control's write, and is told that.
#[tokio::test(start_paused = true)]
async fn a_level_asked_for_is_not_written_over_a_knob_turned_while_it_waited() {
    let over = |answer: &Response| {
        let why = "not done: the volume was changed meanwhile";
        matches!(answer, Response::Error { message, .. } if message == why)
    };
    let (transport, handle) = settled_at(63).await;
    transport.answer_late(Duration::from_millis(100));
    let _written = balance(&handle);
    let shared = Arc::clone(&transport);
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(50)).await;
        turn(&shared, 10);
    });
    let glided = glide(&handle, 70).await;
    assert!(
        matches!(&glided, Glided::Landed(answer) if over(answer)),
        "{glided:?}"
    );
    assert_eq!(at(&transport), 10);
    let _written = balance(&handle);
    let command = Command::Set {
        key: "volume".into(),
        value: "80".into(),
        step: 1,
        no_wait: false,
    };
    let asked = handle.writer.submit(Origin::Socket, command, Mode::Ordered);
    tokio::time::sleep(Duration::from_millis(50)).await;
    turn(&transport, 20);
    let answer = asked.await.expect("an answer");
    assert!(
        matches!(&answer, Outcome::Done(answer) if over(answer)),
        "{answer:?}"
    );
    assert_eq!(at(&transport), 20);
}
