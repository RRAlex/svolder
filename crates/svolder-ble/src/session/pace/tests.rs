// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! A session with a Kara that walks its volume 300 ms a step, ignores what comes within 200 ms of a
//! report, those of the walk included, and says nothing to a write of the value it holds.

use std::sync::Arc;

use svolder_fake::FakeDevice;
use svolder_profiles::Registry;
use svolder_proto::{Passphrase, Value};

use super::*;
use crate::session::Heard;
use crate::{FakeTransport, Transport};

mod gaps;
mod hands;
mod strays;

const VOLUME: FunctionId = FunctionId::one(6);
const MUTE: FunctionId = FunctionId::one(4);
const INPUT: FunctionId = FunctionId::one(2);

const fn ms(ms: u64) -> Duration {
    Duration::from_millis(ms)
}

/// A session with a Kara at `raw`, `late` ms away, after a quiet of a second.
async fn kara(raw: u8, late: u64) -> (Arc<FakeTransport>, Session) {
    kara_deaf(raw, late, true).await
}

/// The same of one that ignores nothing after the steps of a walk but its last, unless `on_the_way`.
async fn kara_deaf(raw: u8, late: u64, on_the_way: bool) -> (Arc<FakeTransport>, Session) {
    let registry = Registry::builtin().unwrap();
    let profile = registry.get("kara").unwrap().clone();
    let unit = "0102030405060708".parse().unwrap();
    let passphrase = Passphrase::from_text("1234").unwrap();
    let mut device = FakeDevice::from_profile(&profile, unit, 3, passphrase)
        .walk(ms(300))
        .deaf(ms(200))
        .deaf_on_the_way(on_the_way)
        .quiet_same(true);
    device.set_raw(VOLUME, Value::U8(raw));
    let transport = Arc::new(FakeTransport::from_device(device, unit));
    let advert = transport.advertisement();
    let mut session = Session::new(
        Arc::clone(&transport) as Arc<dyn Transport>,
        advert,
        profile,
        passphrase,
    );
    session.connect().await.unwrap();
    transport.answer_late(ms(late));
    listen(&mut session, 1000).await;
    (transport, session)
}

/// Read what the device says for `long` ms.
async fn listen(session: &mut Session, long: u64) {
    let end = Instant::now() + ms(long);
    while let Ok(heard) = tokio::time::timeout_at(end, session.listen()).await {
        assert_ne!(heard, Heard::Lost);
    }
}

fn level(transport: &FakeTransport) -> i64 {
    let device = transport.device();
    let device = device.lock().unwrap();
    device.reading(VOLUME).unwrap().as_i64().unwrap()
}

fn muted(transport: &FakeTransport) -> bool {
    let device = transport.device();
    let device = device.lock().unwrap();
    device.reading(MUTE) == Some(Value::Bool(true))
}

/// What was written to the function `id` since `from`: when, in ms, and the value.
fn written(transport: &FakeTransport, id: FunctionId, from: Instant) -> Vec<(u128, i64)> {
    let to = transport.written().into_iter();
    to.filter(|(at, m)| m.id == id && *at >= from)
        .map(|(at, m)| {
            let raw = m.value.as_i64().unwrap_or(i64::from(m.value.bool_value()));
            ((at - from).as_millis(), raw)
        })
        .collect()
}

fn volume(raw: u8) -> Message {
    Message::command(VOLUME, Value::U8(raw))
}

fn mute(on: bool) -> Message {
    Message::command(MUTE, Value::Bool(on))
}

/// Press the volume `by` steps on from the step `from`, without waiting.
async fn press(session: &mut Session, from: i64, by: i64) {
    let mut step = volume(u8::try_from(from + by).unwrap());
    let basis = Basis::Press { from, by };
    session.set_step_no_wait(&mut step, basis).await.unwrap();
}

/// The moments of a walk step a write is tried at.
fn moments() -> impl Iterator<Item = (u64, u64)> {
    let late = [0, 30, 60, 90];
    late.into_iter()
        .flat_map(|late| (0..620).step_by(20).map(move |at| (late, at)))
}

/// A mute, at whatever moment of a walk it comes, goes out at once and mutes the device before the
/// walk's third step after it, however far away the device is.
#[tokio::test(start_paused = true)]
async fn a_mute_in_the_middle_of_a_walk_lands() {
    for (late, at) in moments() {
        let (transport, mut session) = kara(30, late).await;
        session.set_no_wait(volume(60)).await.unwrap();
        listen(&mut session, 600 + at).await;
        let asked = Instant::now();
        session.set_no_wait(mute(true)).await.unwrap();
        assert_eq!(asked.elapsed(), ms(0), "{late} {at}");
        listen(&mut session, 950).await;
        assert!(muted(&transport), "{late} {at}");
        assert_eq!(written(&transport, MUTE, asked)[0], (0, 1), "{late} {at}");
        listen(&mut session, 12_000).await;
        assert_eq!(level(&transport), 60, "{late} {at}");
        assert!(muted(&transport), "{late} {at}");
    }
}

/// It does so where no report comes to say that the device ignored it.
#[tokio::test(start_paused = true)]
async fn a_mute_nothing_is_heard_after_lands() {
    for at in (0..620).step_by(20) {
        let (transport, mut session) = kara(30, 30).await;
        session.set_no_wait(volume(60)).await.unwrap();
        listen(&mut session, 600 + at).await;
        transport.lose_answers(true);
        listen(&mut session, 400).await;
        session.set_no_wait(mute(true)).await.unwrap();
        listen(&mut session, 1600).await;
        assert!(muted(&transport), "{at}");
        let asked = Instant::now();
        listen(&mut session, 12_000).await;
        assert!(written(&transport, MUTE, asked).len() < 8, "{at}");
    }
}

/// A mute after an unmute the device ignored finds it muted, and that is no error.
#[tokio::test(start_paused = true)]
async fn a_mute_the_device_held_all_along_is_answered() {
    let (transport, mut session) = kara(30, 90).await;
    session.set(mute(true)).await.unwrap();
    session.set_no_wait(volume(60)).await.unwrap();
    // The unmute falls in the time after a step's report.
    listen(&mut session, 700).await;
    session.set_no_wait(mute(false)).await.unwrap();
    listen(&mut session, 400).await;
    assert!(muted(&transport));
    let answer = session.set(mute(true)).await.unwrap();
    assert_eq!(answer.value, Value::Bool(true));
}

/// So does a lower level, below where the walk is or above it, and the volume stays there: it never
/// passes the level asked for by more than the steps the device takes before it obeys.
#[tokio::test(start_paused = true)]
async fn a_lower_level_in_the_middle_of_a_walk_lands() {
    for to in [20, 34, 50] {
        for (late, at) in moments() {
            let (transport, mut session) = kara(30, late).await;
            session.set_no_wait(volume(80)).await.unwrap();
            listen(&mut session, 900 + at).await;
            let (asked, from) = (Instant::now(), level(&transport));
            session.set_no_wait(volume(to)).await.unwrap();
            assert_eq!(asked.elapsed(), ms(0), "{to} {late} {at}");
            let mut loudest = 0;
            for _ in 0..200 {
                listen(&mut session, 50).await;
                loudest = loudest.max(level(&transport));
            }
            assert_eq!(level(&transport), i64::from(to), "{to} {late} {at}");
            assert!(
                loudest <= from.max(i64::from(to)) + 3,
                "{to} {late} {at}: {from} {loudest}"
            );
            assert_eq!(session.heading(VOLUME), None, "{to} {late} {at}");
        }
    }
}

/// A lowering that comes within the quiet of a report goes out at once, and once more when the quiet
/// is over, and then while the volume may be on a way down of its own; one to a volume that has stood
/// goes out once.
#[tokio::test(start_paused = true)]
async fn a_lowering_the_device_ignored_is_written_once_more() {
    let (transport, mut session) = kara(50, 30).await;
    transport.turn(VOLUME, 51);
    listen(&mut session, 100).await;
    let asked = Instant::now();
    session.set_no_wait(volume(45)).await.unwrap();
    listen(&mut session, 3000).await;
    // The report of the turn came 100 ms before.
    let writes = written(&transport, VOLUME, asked);
    assert_eq!(writes[..2], [(0, 45), (150, 45)]);
    assert!(writes.len() <= 8 && writes.iter().all(|write| write.1 == 45));
    assert_eq!(level(&transport), 45);

    let asked = Instant::now();
    session.set_no_wait(volume(43)).await.unwrap();
    listen(&mut session, 3000).await;
    assert_eq!(written(&transport, VOLUME, asked), [(0, 43)]);
    assert_eq!(level(&transport), 43);
}

/// A raise waits for the end of the quiet, which any report starts, and holds nothing else up: a mute
/// asked for meanwhile goes out before it, and its echo starts the quiet anew.
#[tokio::test(start_paused = true)]
async fn a_raise_waits_for_the_quiet_and_a_mute_does_not() {
    let (transport, mut session) = kara(50, 0).await;
    transport.turn(VOLUME, 51);
    listen(&mut session, 50).await;
    let asked = Instant::now();
    session.set_no_wait(volume(55)).await.unwrap();
    session.set_no_wait(mute(true)).await.unwrap();
    assert_eq!(asked.elapsed(), ms(0));
    let heading = session.heading(VOLUME).unwrap();
    assert_eq!(
        (heading.to, heading.began, heading.waits),
        (55, 51, true),
        "the raise is known while it waits"
    );
    listen(&mut session, 3000).await;
    assert_eq!(written(&transport, MUTE, asked)[0], (0, 1));
    assert_eq!(written(&transport, VOLUME, asked), [(250, 55)]);
    assert!(muted(&transport));
    assert_eq!(level(&transport), 55);
}

/// A raise on top of a walk waits for the walk's end, and the newest one is written then, once.
#[tokio::test(start_paused = true)]
async fn a_raise_behind_a_walk_lands_after_it() {
    for (late, at) in moments() {
        let (transport, mut session) = kara(30, late).await;
        session.set_no_wait(volume(35)).await.unwrap();
        listen(&mut session, 300 + at).await;
        let asked = Instant::now();
        session.set_no_wait(volume(38)).await.unwrap();
        session.set_no_wait(volume(40)).await.unwrap();
        listen(&mut session, 6000).await;
        let steps: Vec<i64> = written(&transport, VOLUME, asked)
            .into_iter()
            .map(|(_, raw)| raw)
            .collect();
        assert_eq!(steps, [40], "{late} {at}");
        assert_eq!(level(&transport), 40, "{late} {at}");
    }
}

/// So does one asked for right behind a mute, whose echo starts a quiet the raise would fall into.
#[tokio::test(start_paused = true)]
async fn a_raise_behind_a_mute_lands() {
    for late in [0, 30, 60, 90] {
        let (transport, mut session) = kara(50, late).await;
        session.set_no_wait(mute(true)).await.unwrap();
        session.set_no_wait(volume(52)).await.unwrap();
        listen(&mut session, 3000).await;
        assert!(muted(&transport), "{late}");
        assert_eq!(level(&transport), 52, "{late}");
    }
}

/// A level asked for as the walk passes it, that the device ignored, is gone back to after the walk.
/// A lowering is not: that would be a raise.
#[tokio::test(start_paused = true)]
async fn a_level_the_walk_went_past_is_gone_back_to() {
    for (basis, end) in [
        (None, 86),
        (Some(Basis::Asked), 86),
        (Some(Basis::Lowering), 80),
    ] {
        let (transport, mut session) = kara(88, 30).await;
        session.set_no_wait(volume(80)).await.unwrap();
        listen(&mut session, 720).await;
        assert_eq!(level(&transport), 86);
        let mut asked = volume(86);
        match basis {
            None => session.set_no_wait(asked).await.unwrap(),
            Some(basis) => session.set_step_no_wait(&mut asked, basis).await.unwrap(),
        }
        listen(&mut session, 9000).await;
        assert_eq!(level(&transport), end, "{basis:?}");
    }
}

/// A step up worked out from the step the level is on its way to holds, though it reads less by now;
/// one worked out before a lower level was asked for does not.
#[tokio::test(start_paused = true)]
async fn a_step_goes_on_from_the_level_on_its_way() {
    let (transport, mut session) = kara(50, 30).await;
    session.set_no_wait(volume(54)).await.unwrap();
    listen(&mut session, 700).await;
    let step = Basis::Climb { from: 54 };
    let mut up = volume(55);
    session.set_step_no_wait(&mut up, step).await.unwrap();
    listen(&mut session, 3000).await;
    assert_eq!(level(&transport), 55);

    session.set_no_wait(volume(45)).await.unwrap();
    listen(&mut session, 700).await;
    let (mut up, step) = (volume(56), Basis::Climb { from: 50 });
    let answer = session.set_step_no_wait(&mut up, step).await;
    assert!(matches!(answer, Err(BleError::Overtaken)));
    listen(&mut session, 5000).await;
    assert_eq!(level(&transport), 45);
}

/// Another hand that turns the volume down while a raise waits has the last word; a press goes on
/// from the level it left.
#[tokio::test(start_paused = true)]
async fn a_raise_that_waits_does_not_undo_another_hand() {
    let (transport, mut session) = kara(50, 0).await;
    transport.turn(VOLUME, 51);
    listen(&mut session, 50).await;
    session.set_no_wait(volume(60)).await.unwrap();
    transport.turn(VOLUME, 40);
    listen(&mut session, 3000).await;
    assert_eq!(level(&transport), 40);
    assert_eq!(session.heading(VOLUME), None);
    let kept = Kept {
        id: VOLUME,
        handed: 60,
        written: None,
    };
    assert_eq!(session.kept(), [kept]);

    transport.turn(VOLUME, 41);
    listen(&mut session, 50).await;
    let press = Basis::Press { from: 41, by: 2 };
    session
        .set_step_no_wait(&mut volume(43), press)
        .await
        .unwrap();
    transport.turn(VOLUME, 30);
    listen(&mut session, 3000).await;
    assert_eq!(level(&transport), 32);
    let kept = Kept {
        id: VOLUME,
        handed: 43,
        written: Some(32),
    };
    assert_eq!(session.kept(), [kept]);
}

/// A walk that another hand turns back ends there: nothing of it is written again.
#[tokio::test(start_paused = true)]
async fn another_hand_ends_a_walk() {
    for to in [80, 20] {
        let (transport, mut session) = kara(50, 30).await;
        session.set_no_wait(volume(to)).await.unwrap();
        listen(&mut session, 1000).await;
        assert_eq!(session.heading(VOLUME).unwrap().to, i64::from(to));
        let turned = Instant::now();
        transport.turn(VOLUME, 50);
        listen(&mut session, 100).await;
        assert_eq!(session.heading(VOLUME), None);
        listen(&mut session, 3000).await;
        assert_eq!(level(&transport), 50);
        assert_eq!(written(&transport, VOLUME, turned), []);
    }
}

/// A value the device holds is written and answered at once, whatever it says to it.
#[tokio::test(start_paused = true)]
async fn a_value_the_device_holds_is_written_and_answered_at_once() {
    let (transport, mut session) = kara(50, 30).await;
    for message in [volume(50), mute(false)] {
        let asked = Instant::now();
        let id = message.id;
        let answer = session.set(message.clone()).await.unwrap();
        assert!(same_value(&answer.value, &message.value));
        assert_eq!(asked.elapsed(), ms(0));
        assert_eq!(written(&transport, id, asked).len(), 1);
        listen(&mut session, 1000).await;
    }
    // A level passed on the way to another is not held.
    session.set_no_wait(volume(60)).await.unwrap();
    listen(&mut session, 700).await;
    let passed = level(&transport);
    session.set_no_wait(volume(passed as u8)).await.unwrap();
    listen(&mut session, 3000).await;
    assert_eq!(level(&transport), passed);
}

/// A waited write of a level is answered with the first report that comes closer, a short walk with
/// its end, and any other control with its echo.
#[tokio::test(start_paused = true)]
async fn a_waited_write_is_answered_on_the_way() {
    let (transport, mut session) = kara(50, 30).await;
    let asked = Instant::now();
    let answer = session.set(volume(60)).await.unwrap();
    assert_eq!(answer.value, Value::U8(51));
    assert_eq!(asked.elapsed(), ms(330));
    assert_eq!(session.heading(VOLUME).unwrap().to, 60);
    let answer = session.set(volume(45)).await.unwrap();
    assert_eq!(answer.value, Value::U8(50));
    assert_eq!(session.heading(VOLUME).unwrap().to, 45);
    listen(&mut session, 3000).await;
    assert_eq!(level(&transport), 45);
    assert_eq!(session.set(volume(46)).await.unwrap().value, Value::U8(46));
    assert_eq!(session.heading(VOLUME), None);
    listen(&mut session, 1000).await;
    assert_eq!(
        session.set(mute(true)).await.unwrap().value,
        Value::Bool(true)
    );
    let input = Message::command(INPUT, Value::U8(3));
    listen(&mut session, 1000).await;
    assert_eq!(session.set(input).await.unwrap().value, Value::U8(3));
}

/// A raise whose reports are lost is said not to be confirmed, and nothing goes on from it. It stays told
/// that the volume may be there, for what lets sound through.
#[tokio::test(start_paused = true)]
async fn nothing_goes_on_from_a_raise_nobody_hears_of() {
    let (transport, mut session) = kara(50, 30).await;
    transport.lose_answers(true);
    let error = session.set(volume(60)).await.unwrap_err();
    assert!(matches!(error, BleError::Timeout(_)), "{error}");
    listen(&mut session, 2000).await;
    let heading = session.heading(VOLUME).unwrap();
    assert_eq!((heading.to, heading.goes_on_from(50)), (60, 50));
    transport.lose_answers(false);
    listen(&mut session, 9000).await;
    assert_eq!(session.heading(VOLUME), None);
}

/// A write that lets sound through waits for a lowering asked for before it to be taken.
#[tokio::test(start_paused = true)]
async fn an_unmute_waits_for_the_lowering_before_it() {
    for at in (0..300).step_by(20) {
        let (transport, mut session) = kara(50, 30).await;
        session.set(mute(true)).await.unwrap();
        listen(&mut session, 1000).await;
        transport.turn(VOLUME, 51);
        listen(&mut session, 30 + at).await;
        session.set_no_wait(volume(20)).await.unwrap();
        session.set_no_wait(mute(false)).await.unwrap();
        let asked = Instant::now();
        while muted(&transport) {
            assert!(asked.elapsed() < ms(1000), "{at}");
            listen(&mut session, 10).await;
        }
        assert!(level(&transport) < 51, "{at}: the lowering is on its way");
        listen(&mut session, 12_000).await;
        assert_eq!(level(&transport), 20);
    }
}

/// A write that lets sound through waits for the end of a walk that is soon over: in the middle of it
/// the device may not hear it, and it is not written again.
#[tokio::test(start_paused = true)]
async fn an_unmute_waits_for_a_short_walk() {
    for (late, at) in moments() {
        let (transport, mut session) = kara(50, late).await;
        session.set(mute(true)).await.unwrap();
        listen(&mut session, 1000).await;
        session.set_no_wait(volume(55)).await.unwrap();
        listen(&mut session, 200 + at).await;
        let asked = Instant::now();
        let answer = session.set(mute(false)).await.unwrap();
        assert_eq!(answer.value, Value::Bool(false), "{late} {at}");
        assert_eq!(written(&transport, MUTE, asked).len(), 1, "{late} {at}");
        assert_eq!(level(&transport), 55, "{late} {at}");
    }
}

/// So is a raise from a lower level that is on its way, a press or a step of a bar.
#[tokio::test(start_paused = true)]
async fn a_raise_on_the_way_down_that_the_device_ignored_is_gone_back_to() {
    let raises = [Basis::Press { from: 77, by: 1 }, Basis::Climb { from: 77 }];
    for basis in raises {
        for at in (0..300).step_by(10) {
            let (transport, mut session) = kara(80, 60).await;
            session.set_no_wait(volume(77)).await.unwrap();
            listen(&mut session, 400 + at).await;
            let mut step = volume(78);
            session.set_step_no_wait(&mut step, basis).await.unwrap();
            listen(&mut session, 5000).await;
            assert_eq!(level(&transport), 78, "{basis:?} {at}");
        }
    }
}

/// The last of some raises on the way down is gone back to from wherever the way ended, though the
/// device heard none of them.
#[tokio::test(start_paused = true)]
async fn the_last_of_some_raises_the_device_ignored_is_gone_back_to() {
    let steps = [(76, 74, 2), (78, 76, 2)];
    let presses = steps.map(|(to, from, by)| (to, Basis::Press { from, by }));
    let bars = steps.map(|(to, from, _)| (to, Basis::Climb { from }));
    for raises in [presses, bars] {
        for at in (0..300).step_by(10) {
            let (transport, mut session) = kara(80, 60).await;
            session.set_no_wait(volume(74)).await.unwrap();
            listen(&mut session, 200 + at).await;
            for (to, basis) in raises {
                let mut step = volume(to);
                session.set_step_no_wait(&mut step, basis).await.unwrap();
                listen(&mut session, 60).await;
            }
            listen(&mut session, 8000).await;
            assert_eq!(level(&transport), 78, "{raises:?} {at}");
        }
    }
}

/// It is so where a bar let go on that level says it once more.
#[tokio::test(start_paused = true)]
async fn a_raise_said_again_as_the_level_held_is_gone_back_to() {
    let (transport, mut session) = kara(80, 60).await;
    session.set_no_wait(volume(74)).await.unwrap();
    listen(&mut session, 370).await;
    session.set_no_wait(volume(78)).await.unwrap();
    listen(&mut session, 20).await;
    let basis = Basis::Lowering;
    session
        .set_step_no_wait(&mut volume(78), basis)
        .await
        .unwrap();
    listen(&mut session, 8000).await;
    assert_eq!(level(&transport), 78);
}

/// So is a level below a raise that waited behind that way, and above where the way goes: it is the
/// last word on where the volume ends.
#[tokio::test(start_paused = true)]
async fn a_level_below_a_raise_that_waits_is_where_the_volume_ends() {
    for at in (0..300).step_by(10) {
        let (transport, mut session) = kara(80, 60).await;
        session.set_no_wait(volume(74)).await.unwrap();
        listen(&mut session, 400).await;
        session.set_no_wait(volume(90)).await.unwrap();
        listen(&mut session, 200 + at).await;
        let mut step = volume(77);
        let basis = Basis::Lowering;
        session.set_step_no_wait(&mut step, basis).await.unwrap();
        listen(&mut session, 8000).await;
        assert_eq!(level(&transport), 77, "{at}");
    }
}

/// A lowering lands within some steps of a walk up that counts as another hand's, here since the write
/// that set it off crossed a turn of the knob, however long its reports take to come.
#[tokio::test(start_paused = true)]
async fn a_lowering_lands_in_a_walk_of_another_hand() {
    for late in (20..150).step_by(10) {
        for at in (0..300).step_by(50) {
            let (transport, mut session) = kara(50, late).await;
            transport.land_late(ms(20));
            session.set_no_wait(volume(90)).await.unwrap();
            listen(&mut session, 5).await;
            transport.turn(VOLUME, 60);
            listen(&mut session, 1500 + at).await;
            let asked = level(&transport);
            assert!(asked > 60, "{late} {at}: no walk");
            session.set_no_wait(volume(40)).await.unwrap();
            listen(&mut session, 2000).await;
            let now = level(&transport);
            assert!(now < asked + 2, "{late} {at}: {asked}, then {now}");
        }
    }
}

/// A level asked for on the way up, and turned past by hand before it was written, is answered by the
/// way down to it.
#[tokio::test(start_paused = true)]
async fn a_level_the_knob_was_turned_past_is_answered_on_its_way_down() {
    let (transport, mut session) = kara(12, 50).await;
    session.set_no_wait(volume(0)).await.unwrap();
    listen(&mut session, 100).await;
    let asked = volume(23);
    let from = session.state().current(VOLUME).cloned();
    session.set_no_wait(asked.clone()).await.unwrap();
    listen(&mut session, 50).await;
    transport.turn(VOLUME, 34);
    listen(&mut session, 1500).await;
    let landed = session.landed(&asked, from.as_ref());
    let landed = landed.and_then(|on| on.value.as_i64());
    assert!(
        landed.is_some_and(|raw| (24..34).contains(&raw)),
        "{landed:?}"
    );
}

/// A press down that takes the place of a raise that waited is where the volume ends, where the
/// device ignored it on the way down as well.
#[tokio::test(start_paused = true)]
async fn a_press_down_from_a_raise_that_waits_is_where_the_volume_ends() {
    for at in (0..300).step_by(10) {
        let (transport, mut session) = kara(20, 45).await;
        session.set_no_wait(volume(0)).await.unwrap();
        listen(&mut session, 1000).await;
        session.set_no_wait(volume(41)).await.unwrap();
        listen(&mut session, 200 + at).await;
        let from = session.state().current(VOLUME).unwrap();
        let from = from.value.as_i64().unwrap();
        let mut step = volume(u8::try_from(from - 1).unwrap());
        let basis = Basis::Press { from, by: -1 };
        session.set_step_no_wait(&mut step, basis).await.unwrap();
        listen(&mut session, 12_000).await;
        assert_eq!(level(&transport), from - 1, "{at}");
    }
}

/// A press that waits goes on from where another hand turns the volume meanwhile, and so does the
/// next, also one worked out before that turn was known.
#[tokio::test(start_paused = true)]
async fn presses_go_on_from_where_another_hand_left_the_volume() {
    for (late, at) in moments() {
        for known in [true, false] {
            let (transport, mut session) = kara(71, late).await;
            session.set_no_wait(volume(92)).await.unwrap();
            listen(&mut session, 400).await;
            press(&mut session, 92, 1).await;
            listen(&mut session, 100 + at).await;
            transport.turn(VOLUME, 83);
            listen(&mut session, 150).await;
            let to = session.heading(VOLUME).unwrap().to;
            assert_eq!(to, 84, "{late} {at}");
            press(&mut session, if known { to } else { 93 }, 1).await;
            listen(&mut session, 8000).await;
            assert_eq!(level(&transport), 85, "{late} {at} {known}");
        }
    }
}

/// A level that waits is no part of a press worked out from it once another hand has turned the
/// volume: only the press goes on from there.
#[tokio::test(start_paused = true)]
async fn a_press_from_a_level_that_waits_brings_no_more_than_itself() {
    for (late, at) in moments() {
        for by in [1, 3, -1] {
            let (transport, mut session) = kara(50, late).await;
            session.set_no_wait(volume(60)).await.unwrap();
            listen(&mut session, 400).await;
            session.set_no_wait(volume(90)).await.unwrap();
            press(&mut session, 90, by).await;
            listen(&mut session, 100 + at).await;
            transport.turn(VOLUME, 72);
            listen(&mut session, 12_000).await;
            assert_eq!(level(&transport), 72 + by, "{late} {at} {by}");
        }
    }
}

/// A level below a raise that the device ignored is where the volume ends, though the way it is on
/// leads further down.
#[tokio::test(start_paused = true)]
async fn a_level_below_a_raise_the_device_ignored_is_where_the_volume_ends() {
    for (late, at) in moments() {
        for lands in [0, 45] {
            let (transport, mut session) = kara(74, late).await;
            transport.land_late(ms(lands));
            session.set_no_wait(volume(49)).await.unwrap();
            listen(&mut session, 400 + at).await;
            session.set_no_wait(volume(70)).await.unwrap();
            listen(&mut session, 335).await;
            let basis = Basis::Lowering;
            session
                .set_step_no_wait(&mut volume(58), basis)
                .await
                .unwrap();
            listen(&mut session, 16_000).await;
            assert_eq!(level(&transport), 58, "{late} {at} {lands}");
        }
    }
}

/// A write whose answer never came leaves it open what the device holds: the value it last said is
/// written, and waited for, as any other.
#[tokio::test(start_paused = true)]
async fn a_value_held_before_an_answer_that_was_lost_is_written_as_any_other() {
    let (transport, mut session) = kara(50, 30).await;
    session.set(mute(true)).await.unwrap();
    listen(&mut session, 1000).await;
    transport.lose_answers(true);
    session.set_no_wait(mute(false)).await.unwrap();
    listen(&mut session, 3000).await;
    assert!(!muted(&transport));
    // The mute comes in the time after a step's report that nobody heard.
    session.set_no_wait(volume(60)).await.unwrap();
    listen(&mut session, 700).await;
    session.set_no_wait(mute(true)).await.unwrap();
    listen(&mut session, 1600).await;
    assert!(muted(&transport));
}

/// Of raises that wait one after the other the last one is written, worked out from the one before it,
/// which the device never got.
#[tokio::test(start_paused = true)]
async fn a_raise_worked_out_from_one_that_waits_lands() {
    let (transport, mut session) = kara(50, 30).await;
    session.set_no_wait(volume(45)).await.unwrap();
    listen(&mut session, 400).await;
    session.set_no_wait(volume(52)).await.unwrap();
    listen(&mut session, 100).await;
    let mut step = volume(60);
    let basis = Basis::Climb { from: 52 };
    session.set_step_no_wait(&mut step, basis).await.unwrap();
    listen(&mut session, 10_000).await;
    assert_eq!(level(&transport), 60);
}

/// A raise that had to wait is given as long for its answer as any other, from when it went out.
#[tokio::test(start_paused = true)]
async fn a_raise_that_waited_has_its_time_for_an_answer() {
    for (walk, late) in (1..=8).flat_map(|walk| [30, 90, 150].map(|late| (walk, late))) {
        let (_transport, mut session) = kara(50, late).await;
        session.set_no_wait(volume(50 - walk)).await.unwrap();
        listen(&mut session, 20).await;
        let answer = session.set(volume(60)).await;
        assert!(answer.is_ok(), "{walk} {late}: {answer:?}");
        assert_eq!(session.heading(VOLUME).unwrap().to, 60, "{walk} {late}");
    }
}

/// Nor does it wait for more than the first of some lowerings, one after the other: the volume is on
/// its way down.
#[tokio::test(start_paused = true)]
async fn an_unmute_does_not_wait_for_the_last_of_some_lowerings() {
    for late in [30, 90] {
        let (transport, mut session) = kara(80, late).await;
        session.set(mute(true)).await.unwrap();
        listen(&mut session, 1000).await;
        for to in [40, 39, 38, 37] {
            session.set_no_wait(volume(to)).await.unwrap();
            listen(&mut session, 400).await;
        }
        let asked = Instant::now();
        session.set_no_wait(mute(false)).await.unwrap();
        while written(&transport, MUTE, asked).is_empty() {
            assert!(asked.elapsed() < ms(500), "{late}");
            listen(&mut session, 10).await;
        }
        listen(&mut session, 20_000).await;
        assert_eq!(level(&transport), 37, "{late}");
    }
}

/// Closing the link goes on with a lowering the device ignored and a raise that waits.
#[tokio::test(start_paused = true)]
async fn closing_the_link_leaves_nothing_behind() {
    for (to, long) in [(45, 2000), (52, 1000)] {
        let (transport, mut session) = kara(50, 30).await;
        session.set(mute(true)).await.unwrap();
        session.set_no_wait(volume(to)).await.unwrap();
        session.close().await;
        tokio::time::sleep(ms(long)).await;
        assert_eq!(level(&transport), i64::from(to));
    }
}

/// A Bifrost 3 is written to as ever: at once, once, and with nothing on its way.
#[tokio::test(start_paused = true)]
async fn any_other_device_is_written_to_at_once() {
    let registry = Registry::builtin().unwrap();
    for name in registry.names() {
        let profile = registry.get(name).unwrap();
        let takes_time = profile.pace != Pace::default();
        assert_eq!(takes_time, name == "kara", "{name}");
    }
}

/// A listener asks for levels and mutes at any moment, over a link as slow as it likes: the volume ends
/// where it was asked to last, muted where that was asked for last, and rises to no level that a later
/// one has long taken the place of. What a hand at the knob adds is told in the stories of the daemon.
#[tokio::test(start_paused = true)]
async fn whatever_the_order_nothing_is_louder_than_asked() {
    for seed in 1..=RUNS {
        let mut dice = Dice(seed);
        let (raw, late) = (dice.below(100) as u8, dice.below(120));
        let (transport, mut session) = kara_deaf(raw, late, dice.below(2) == 0).await;
        let mut story = Vec::new();
        // Every level asked for and when, and whether a mute was.
        let mut asked = vec![(Instant::now(), level(&transport))];
        let mut quiet = false;
        // The looks at six steps of the walk.
        let hears = ms(6 * 300 + late + 700);
        for nth in 0..=3 + dice.below(8) {
            let to = (level(&transport) + dice.below(40) as i64 - 20).clamp(0, 95);
            if nth > 0 && dice.below(4) == 0 {
                quiet = !quiet;
                session.set_no_wait(mute(quiet)).await.unwrap();
                story.push(format!("mute {quiet}"));
            } else {
                session.set_no_wait(volume(to as u8)).await.unwrap();
                story.push(format!("set {to}"));
                asked.push((Instant::now(), to));
            }
            let long = [0, 40, 150, 290, 700, 2000][dice.below(6) as usize] + dice.below(60);
            let end = Instant::now() + ms(long);
            while Instant::now() < end {
                let before = level(&transport);
                listen(&mut session, 10).await;
                let (now, at) = (Instant::now(), level(&transport));
                let since = asked.iter().rposition(|(when, _)| *when + hears < now);
                let most = asked[since.unwrap_or(0)..].iter().map(|(_, to)| *to).max();
                assert!(at <= before || Some(at) <= most, "{seed}: {at}: {story:?}");
            }
            story.push(format!("{long} ms, reads {}", level(&transport)));
        }
        listen(&mut session, 2500).await;
        // An unmute is written once, and may be lost in the middle of a walk.
        assert!(muted(&transport) || !quiet, "{seed}: {story:?}");
        listen(&mut session, 40_000).await;
        let wish = asked[asked.len() - 1].1;
        assert_eq!(level(&transport), wish, "{seed}: {story:?}");
        assert!(muted(&transport) || !quiet, "{seed}: {story:?}");
        assert_eq!(session.heading(VOLUME), None, "{seed}: {story:?}");
    }
}

/// How many stories are told.
const RUNS: u64 = 400;

/// Numbers that are the same each run.
struct Dice(u64);

impl Dice {
    fn below(&mut self, most: u64) -> u64 {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (self.0 >> 33) % most
    }
}
