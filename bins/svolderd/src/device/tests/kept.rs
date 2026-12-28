// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! A reading kept from before a lost link is shown, and never what a change is worked out from
//! until the device reports it on the new link.

use super::*;
use crate::writer::{Mode, Origin, Outcome};

/// The fake Gungnir 2, whose code is `1234`.
fn gungnir() -> Arc<svolder_ble::FakeTransport> {
    let registry = Registry::builtin().expect("the built-in profiles load");
    Arc::new(svolder_ble::FakeTransport::from_profile(
        registry.get("gungnir2-v2").expect("a built-in"),
        "0102030405060708".parse().expect("a valid unit id"),
        3,
        Passphrase::from_text("1234").expect("four digits"),
    ))
}

/// The volume the device is at.
fn at(transport: &svolder_ble::FakeTransport) -> i64 {
    let device = transport.device();
    let device = device.lock().expect("the fake device");
    let reading = device.reading(VOLUME).expect("a volume");
    reading.as_i64().expect("a raw step")
}

/// Whether the device's output is muted.
fn muted(transport: &svolder_ble::FakeTransport) -> bool {
    let device = transport.device();
    let device = device.lock().expect("the fake device");
    matches!(device.reading(MUTE), Some(Value::Bool(true) | Value::U8(1)))
}

/// Turn the device's knob to `raw`, saying nothing of it.
fn turn(transport: &svolder_ble::FakeTransport, raw: u8) {
    let device = transport.device();
    let mut device = device.lock().expect("the fake device");
    device.set_raw(VOLUME, Value::U8(raw));
}

/// How many frames the device has taken.
fn frames(transport: &svolder_ble::FakeTransport) -> usize {
    let device = transport.device();
    let device = device.lock().expect("the fake device");
    device.commands_seen()
}

/// The volume's function on the Gungnir 2.
const VOLUME: FunctionId = FunctionId::one(10);

/// The mute's function on the Gungnir 2.
const MUTE: FunctionId = FunctionId::one(5);

/// A waited `set` of the volume to `value`.
fn volume(value: &str) -> Command {
    Command::Set {
        key: "volume".into(),
        value: value.into(),
        step: 1,
        no_wait: false,
    }
}

/// Wait until `handle`'s feed says the link is `up`.
async fn link(handle: &DeviceHandle, up: bool) {
    let mut feed = handle.feed.clone();
    tokio::time::timeout(
        Duration::from_secs(60),
        feed.wait_for(|feed| feed.connected == up),
    )
    .await
    .expect("the link changes in time")
    .expect("the actor runs");
}

/// An actor over `transport` that read the volume at 100, lost the link, and is linked again while
/// the device, whose knob was turned to 40 meanwhile, has not said a word yet: it speaks `late`
/// after the link came up.
async fn back_with_a_kept_volume(
    transport: &Arc<svolder_ble::FakeTransport>,
    late: Duration,
) -> DeviceHandle {
    turn(transport, 100);
    let shared = Arc::clone(transport) as Arc<dyn Transport>;
    let handle = spawn(
        Arc::clone(&shared),
        Arc::new(Registry::builtin().unwrap()),
        fake_config("1234"),
        scan_for(&shared),
    )
    .expect("the actor starts");
    link(&handle, true).await;
    transport.speak_late(late);
    turn(transport, 40);
    transport.sever();
    link(&handle, false).await;
    link(&handle, true).await;
    handle
}

/// The answer to `command`, written through the device's writer.
async fn written(handle: &DeviceHandle, command: Command) -> Response {
    match handle
        .writer
        .submit(Origin::Socket, command, Mode::Ordered)
        .await
    {
        Ok(Outcome::Done(response)) => response,
        other => panic!("got {other:?}"),
    }
}

/// `volume down` right after a reconnect, before the device has reported its volume on the new
/// link, is refused rather than stepped from the reading kept from before: the knob was turned
/// down meanwhile, and one step below the old reading is far above where the volume stands.
#[tokio::test(start_paused = true)]
async fn a_down_right_after_a_reconnect_does_not_step_from_the_reading_before_it() {
    let transport = gungnir();
    let handle = back_with_a_kept_volume(&transport, Duration::from_millis(400)).await;
    let answer = written(&handle, volume("down")).await;
    assert_eq!(at(&transport), 40, "a down moved the volume: {answer:?}");
    assert!(
        matches!(&answer, Response::Error { code: CODE_TIMEOUT, message, .. }
            if message == "no current value for volume"),
        "{answer:?}"
    );
    assert!(
        handle.describe().stale,
        "readings nobody has heard again are said to be current"
    );
    // Once the device has spoken, the step goes from where the volume is.
    tokio::time::sleep(Duration::from_secs(1)).await;
    assert!(!handle.describe().stale);
    written(&handle, volume("down")).await;
    assert_eq!(at(&transport), 39);
}

/// The readings a front end asks for say which of them are kept from before the link, and the
/// device's own report of one says it no longer is.
#[tokio::test(start_paused = true)]
async fn the_readings_say_which_are_kept_from_before_the_link() {
    let transport = gungnir();
    let handle = back_with_a_kept_volume(&transport, Duration::from_millis(400)).await;
    let mut events = handle.events.subscribe();
    let volume = async |command| match ask(&handle, command).await {
        Response::Values { values, .. } => values
            .into_iter()
            .find(|value| value.key.as_deref() == Some("volume"))
            .expect("a volume"),
        Response::Value(value) => value,
        other => panic!("got {other:?}"),
    };
    let get = || Command::Get {
        key: "volume".into(),
    };
    for command in [Command::State, get()] {
        let value = volume(command).await;
        assert_eq!((value.raw, value.kept), (100.into(), true));
    }
    let reported = loop {
        match events.recv().await.expect("an event") {
            Event::Status { reading, .. } if reading.key.as_deref() == Some("volume") => {
                break reading;
            }
            _ => {}
        }
    };
    assert_eq!((reported.raw, reported.kept), (40.into(), false));
    let value = volume(get()).await;
    assert_eq!((value.raw, value.kept), (40.into(), false));
}

/// The same step handed to the actor itself is refused as well.
#[tokio::test(start_paused = true)]
async fn the_actor_steps_nothing_from_a_reading_before_the_link() {
    let transport = gungnir();
    let handle = back_with_a_kept_volume(&transport, Duration::from_millis(400)).await;
    let answer = ask(&handle, volume("down")).await;
    assert_eq!(at(&transport), 40, "a down moved the volume: {answer:?}");
    assert!(
        matches!(
            &answer,
            Response::Error {
                code: CODE_TIMEOUT,
                ..
            }
        ),
        "{answer:?}"
    );
}

/// An actor that read the volume at 110 and was then handed `lowering`, whose answer is `late` on its
/// way; the volume is at 40, which the actor has not heard.
async fn lowered_unheard(
    transport: &Arc<svolder_ble::FakeTransport>,
    lowering: Command,
    late: Duration,
) -> DeviceHandle {
    turn(transport, 110);
    let shared = Arc::clone(transport) as Arc<dyn Transport>;
    let handle = spawn(
        Arc::clone(&shared),
        Arc::new(Registry::builtin().unwrap()),
        fake_config("1234"),
        scan_for(&shared),
    )
    .expect("the actor starts");
    link(&handle, true).await;
    transport.answer_late(late);
    assert_eq!(ask(&handle, lowering).await, Response::Ack);
    assert_eq!(at(transport), 40);
    handle
}

/// A `set` of the volume to `value`, by `step`, sent without waiting.
fn volume_unawaited(value: &str, step: i64) -> Command {
    Command::Set {
        key: "volume".into(),
        value: value.into(),
        step,
        no_wait: true,
    }
}

/// A step handed to the actor behind a lowering it has written and the device has not reported goes
/// from the lowering, whichever command wrote it: the reading from before it is louder.
#[tokio::test(start_paused = true)]
async fn the_actor_steps_from_a_lowering_not_yet_read_back() {
    let raw = || Command::Raw {
        id: "10".into(),
        value_type: "u8".into(),
        value: "40".into(),
        no_wait: true,
    };
    for (value, step, landed) in [("down", 1, 39), ("up", 1, 41), ("down", 0, 40)] {
        for lowering in [volume_unawaited("40", 1), raw()] {
            let transport = gungnir();
            let handle = lowered_unheard(&transport, lowering, Duration::from_millis(80)).await;
            ask(&handle, volume_unawaited(value, step)).await;
            assert_eq!(at(&transport), landed, "{value} {step}");
        }
    }
}

/// Once the device has reported the lowering, a step goes from what it reports next: a knob turned
/// up from there is stepped from, not undone.
#[tokio::test(start_paused = true)]
async fn the_actor_steps_from_the_knob_once_its_write_was_read_back() {
    let transport = gungnir();
    let late = Duration::from_millis(80);
    let handle = lowered_unheard(&transport, volume_unawaited("40", 1), late).await;
    tokio::time::sleep(late * 2).await;
    turn(&transport, 60);
    transport.push(&[Message::status(VOLUME, Value::U8(60))]);
    tokio::time::sleep(late).await;
    ask(&handle, volume_unawaited("up", 1)).await;
    assert_eq!(at(&transport), 61);
}

/// A write the device never reports is stepped from until the device says where the level is.
#[tokio::test(start_paused = true)]
async fn the_actor_steps_from_a_write_never_read_back_until_the_device_says_more() {
    let transport = gungnir();
    let handle = lowered_unheard(&transport, volume_unawaited("40", 1), Duration::ZERO).await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    transport.lose_answers(true);
    ask(&handle, volume_unawaited("down", 1)).await;
    assert_eq!(at(&transport), 39);
    tokio::time::sleep(Duration::from_secs(60)).await;
    ask(&handle, volume_unawaited("down", 1)).await;
    assert_eq!(at(&transport), 38);
    tokio::time::sleep(Duration::from_secs(6)).await;
    turn(&transport, 60);
    transport.push(&[Message::status(VOLUME, Value::U8(60))]);
    tokio::time::sleep(Duration::from_millis(50)).await;
    ask(&handle, volume_unawaited("down", 1)).await;
    assert_eq!(at(&transport), 59);
}

/// What the device says on another link is where it stands, in the first burst or later: the actor
/// steps from that and not from a write of the link before.
#[tokio::test(start_paused = true)]
async fn the_actor_steps_from_what_the_device_says_on_another_link() {
    for late in [Duration::ZERO, Duration::from_millis(400)] {
        let transport = gungnir();
        let handle = lowered_unheard(&transport, volume_unawaited("40", 1), Duration::ZERO).await;
        tokio::time::sleep(Duration::from_millis(100)).await;
        transport.lose_answers(true);
        ask(&handle, volume_unawaited("30", 1)).await;
        transport.lose_answers(false);
        transport.speak_late(late);
        transport.sever();
        turn(&transport, 60);
        link(&handle, false).await;
        link(&handle, true).await;
        tokio::time::sleep(Duration::from_millis(600)).await;
        ask(&handle, volume_unawaited("down", 1)).await;
        assert_eq!(at(&transport), 59, "it spoke after {late:?}");
    }
}

/// A glide to just below the kept reading is no lowering: with nothing reported on the new link
/// the volume goes to three quarters at most, and climbs from there.
#[tokio::test(start_paused = true)]
async fn a_glide_right_after_a_reconnect_lands_at_three_quarters_at_most() {
    let transport = gungnir();
    let handle = back_with_a_kept_volume(&transport, Duration::from_millis(400)).await;
    let glided = handle
        .writer
        .glide(Origin::Mqtt, "volume".into(), 98, Mode::Latest)
        .await
        .expect("an answer");
    assert!(
        at(&transport) <= 95,
        "it went to {} at once: {glided:?}",
        at(&transport)
    );
}

/// An absolute lowering and a mute need no reading: both go out on a link nothing was heard on.
#[tokio::test(start_paused = true)]
async fn a_lowering_and_a_mute_go_out_before_the_device_has_spoken() {
    let transport = gungnir();
    let handle = back_with_a_kept_volume(&transport, Duration::from_millis(400)).await;
    let lowered = written(&handle, volume("20")).await;
    assert!(matches!(lowered, Response::Value(_)), "{lowered:?}");
    assert_eq!(at(&transport), 20);
    let mute = Command::Set {
        key: "mute".into(),
        value: "on".into(),
        step: 1,
        no_wait: false,
    };
    let muted = written(&handle, mute).await;
    assert!(matches!(muted, Response::Value(_)), "{muted:?}");
}

/// A refused step has the device asked for its readings again, so one whose answer to the
/// connect's refresh was lost is stepped the next time.
#[tokio::test(start_paused = true)]
async fn a_step_refused_for_want_of_a_reading_asks_the_device_again() {
    let transport = gungnir();
    let handle = back_with_a_kept_volume(&transport, Duration::from_millis(400)).await;
    let before = frames(&transport);
    written(&handle, volume("down")).await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(at(&transport), 40);
    assert_eq!(frames(&transport), before + 1, "no refresh went out");
}

/// A mute right after a step that was refused for want of a reading goes out at once: the refresh
/// the refusal asked for, whether it is written yet or its answer still on the way, holds nothing
/// up. The same holds on a device that never answers it.
#[tokio::test(start_paused = true)]
async fn a_mute_after_a_refused_step_does_not_wait_for_the_refresh_it_asked_for() {
    let spacing = svolder_ble::SessionConfig::default().write_spacing;
    for late in [Duration::from_millis(400), Duration::from_secs(3600)] {
        for after in [Duration::ZERO, Duration::from_millis(30)] {
            let transport = gungnir();
            let handle = back_with_a_kept_volume(&transport, late).await;
            written(&handle, volume("down")).await;
            tokio::time::sleep(after).await;
            let asked = tokio::time::Instant::now();
            let _answer = handle.writer.submit(
                Origin::Socket,
                Command::Set {
                    key: "mute".into(),
                    value: "on".into(),
                    step: 1,
                    no_wait: false,
                },
                Mode::Ordered,
            );
            while !muted(&transport) {
                tokio::time::sleep(Duration::from_millis(1)).await;
                assert!(
                    asked.elapsed() <= spacing + Duration::from_millis(2),
                    "the mute is still not out {:?} after it was asked, {after:?} after the \
                     refused step, on a device that answers after {late:?}",
                    asked.elapsed()
                );
            }
        }
    }
}

/// How a probe with the code `code` ends over the fake device when it speaks `late` after the link
/// comes up, and how long that took from the start.
async fn probed(code: &str, late: Duration) -> (FirstAttempt, Duration) {
    let transport = gungnir();
    transport.speak_late(late);
    let shared = Arc::clone(&transport) as Arc<dyn Transport>;
    let started = tokio::time::Instant::now();
    let (_handle, first) = spawn_probe(
        Arc::clone(&shared),
        Arc::new(Registry::builtin().unwrap()),
        fake_config(code),
        scan_for(&shared),
    )
    .expect("the probe starts");
    let end = tokio::time::timeout(Duration::from_secs(75), first)
        .await
        .expect("the probe ends in time")
        .expect("the actor says how its first attempt ended");
    (end, started.elapsed())
}

/// A passphrase test on a device that answers late is told what the device said, not that it said
/// nothing against the code: a wrong code is refused, a right one accepted.
#[tokio::test(start_paused = true)]
async fn a_probe_waits_for_the_word_of_a_device_that_answers_late() {
    let late = Duration::from_millis(400);
    for (code, refused) in [("9999", true), ("1234", false)] {
        let (end, _) = probed(code, late).await;
        assert_eq!(end, FirstAttempt::Connected { refused }, "{code}");
    }
}

/// A device that never says a word on its link has accepted nothing: the test fails, soon.
#[tokio::test(start_paused = true)]
async fn a_probe_of_a_device_that_stays_silent_fails() {
    let (end, took) = probed("1234", Duration::from_secs(3600)).await;
    assert_eq!(end, FirstAttempt::Failed { heard: true });
    assert!(took < Duration::from_secs(5), "{took:?}");
}

/// The fake device behind links that lose every frame written to them: all it says is what the
/// test has it say.
struct Unheard(Arc<svolder_ble::FakeTransport>);

/// A link of [`Unheard`].
struct UnheardLink(Box<dyn svolder_ble::Link>);

#[async_trait::async_trait]
impl Transport for Unheard {
    async fn scan(&self, window: Duration) -> Result<svolder_ble::Advertisements, BleError> {
        self.0.scan(window).await
    }

    async fn connect(
        &self,
        unit: svolder_proto::UnitId,
    ) -> Result<Box<dyn svolder_ble::Link>, BleError> {
        Ok(Box::new(UnheardLink(self.0.connect(unit).await?)))
    }
}

#[async_trait::async_trait]
impl svolder_ble::Link for UnheardLink {
    async fn write(&self, _frame: &[u8]) -> Result<(), BleError> {
        Ok(())
    }

    fn notifications(&self) -> svolder_ble::Notifications {
        self.0.notifications()
    }

    async fn disconnect(&self) -> Result<(), BleError> {
        self.0.disconnect().await
    }
}

/// A status the device sends whatever the code is no acceptance: the refusal that follows it is
/// what the test says.
#[tokio::test(start_paused = true)]
async fn a_probe_does_not_take_a_status_of_the_devices_own_for_an_acceptance() {
    let transport = gungnir();
    let shared = Arc::new(Unheard(Arc::clone(&transport))) as Arc<dyn Transport>;
    let (_handle, first) = spawn_probe(
        Arc::clone(&shared),
        Arc::new(Registry::builtin().unwrap()),
        fake_config("9999"),
        scan_for(&shared),
    )
    .expect("the probe starts");
    let telling = Arc::clone(&transport);
    tokio::spawn(async move {
        while telling.connects() == 0 {
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
        tokio::time::sleep(Duration::from_millis(400)).await;
        telling.push(&[Message::status(VOLUME, Value::U8(40))]);
        tokio::time::sleep(Duration::from_millis(50)).await;
        telling.push(&[Message::status(
            svolder_proto::function::PASSPHRASE_REJECTED,
            Value::Bool(true),
        )]);
    });
    let end = tokio::time::timeout(Duration::from_secs(75), first)
        .await
        .expect("the probe ends in time")
        .expect("the actor says how its first attempt ended");
    assert_eq!(end, FirstAttempt::Connected { refused: true });
}
