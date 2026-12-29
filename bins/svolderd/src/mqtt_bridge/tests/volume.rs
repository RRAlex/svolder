// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The volume's two buttons on the bridge, over the real writer, actor and session of a fake
//! device whose volume runs from 0 to 127: what that volume does after each press, whatever else is
//! on its way to it.

use std::sync::Mutex;

use svolder_ble::{FakeTransport, Transport};
use svolder_ipc::config::DeviceConfig;
use svolder_profiles::{Registry, roles};
use svolder_proto::{Message, Passphrase};

use super::*;
use crate::scanner::Scanner;
use crate::writer::{Mode, Origin};

/// The volume's function on the Gungnir 2, and its mute's.
const VOLUME: FunctionId = FunctionId::one(10);
const MUTE: FunctionId = FunctionId::one(5);

/// The volume's function on the Freya 2, and its power's.
const FREYA_VOLUME: FunctionId = FunctionId::two(6, 1);
const FREYA_POWER: FunctionId = FunctionId::one(10);

/// A bridge that takes commands for one fake device.
struct Rig {
    task: BridgeTask,
    transport: Arc<FakeTransport>,
    handle: DeviceHandle,
    /// The function the device's volume is on.
    volume: FunctionId,
    /// Every raw step the device's volume has been at since the start, looked at each millisecond.
    steps: Arc<Mutex<Vec<i64>>>,
    /// The task that looks.
    watch: tokio::task::AbortHandle,
}

/// Turn the device's volume, its function `volume`, to `raw`, saying nothing of it.
fn turned(transport: &FakeTransport, volume: FunctionId, raw: u8) {
    let device = transport.device();
    let mut device = device.lock().expect("the fake device");
    device.set_raw(volume, Value::U8(raw));
}

/// The raw step the device's function `volume` is at.
fn volume_of(transport: &FakeTransport, volume: FunctionId) -> i64 {
    let device = transport.device();
    let device = device.lock().expect("the fake device");
    let reading = device.reading(volume).expect("a volume");
    reading.as_i64().expect("a raw step")
}

/// Wait until `handle`'s link is `up`.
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

impl Rig {
    /// A bridge on a Gungnir 2 whose volume is at `raw` and read, and whose answers take 30 ms.
    async fn at(raw: u8) -> Rig {
        Rig::on("gungnir2-v2", VOLUME, raw).await
    }

    /// [`Rig::at`] for a device of the built-in `profile`, whose volume is its function `volume`.
    async fn on(profile: &str, volume: FunctionId, raw: u8) -> Rig {
        let registry = Arc::new(Registry::builtin().expect("the built-in profiles load"));
        let transport = Arc::new(FakeTransport::from_profile(
            registry.get(profile).expect("a built-in"),
            UNIT.parse().expect("a unit id"),
            3,
            Passphrase::from_text("1234").expect("four digits"),
        ));
        turned(&transport, volume, raw);
        let shared = Arc::clone(&transport) as Arc<dyn Transport>;
        let config = DeviceConfig {
            name: "fake".into(),
            udid: UNIT.into(),
            profile: None,
            passphrase: "1234".into(),
            inputs: BTreeMap::new(),
        };
        let scanner = Arc::new(Scanner::new(Arc::clone(&shared)));
        let handle =
            crate::device::spawn(shared, registry, config, scanner).expect("the actor starts");
        link(&handle, true).await;
        // The answers to what the daemon asks of a new link are in.
        tokio::time::sleep(Duration::from_secs(5)).await;
        assert_eq!(
            handle.feed.borrow().current(volume),
            Some(i64::from(raw)),
            "the volume is read"
        );
        transport.answer_late(Duration::from_millis(30));
        let mut task = task_at(1);
        task.config.commands = true;
        task.track(UNIT.into(), &handle);
        let steps = Arc::new(Mutex::new(vec![i64::from(raw)]));
        let (seen, device) = (Arc::clone(&steps), Arc::clone(&transport));
        let watch = tokio::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_millis(1)).await;
                let now = volume_of(&device, volume);
                let mut seen = seen.lock().expect("the steps");
                if seen.last() != Some(&now) {
                    seen.push(now);
                }
            }
        })
        .abort_handle();
        Rig {
            task,
            transport,
            handle,
            volume,
            steps,
            watch,
        }
    }

    /// A bridge on a device that was at `kept` before its link was lost and is at `raw` on the new
    /// one, which it says nothing on for 400 ms.
    async fn back(kept: u8, raw: u8) -> Rig {
        let rig = Rig::at(kept).await;
        rig.transport.speak_late(Duration::from_millis(400));
        turned(&rig.transport, VOLUME, raw);
        rig.transport.sever();
        link(&rig.handle, false).await;
        link(&rig.handle, true).await;
        assert_eq!(rig.handle.feed.borrow().current(VOLUME), None);
        rig.steps.lock().expect("the steps").clear();
        rig
    }

    /// Home Assistant's press of the button `key`.
    fn press(&mut self, key: &str) {
        self.task
            .message(&topic(&format!("{key}/set")), b"PRESS", false);
    }

    /// Home Assistant's slider set to raw step `raw`.
    fn slide(&mut self, raw: i64) {
        let feed = self.handle.feed.borrow().clone();
        let profile = feed.profile.expect("a profile");
        let volume = roles::volume(&profile).expect("a volume");
        let db = roles::step_value(volume, raw).expect("a value");
        self.task
            .message(&topic("volume/set"), format!("{db:.3}").as_bytes(), false);
    }

    /// Another front end's volume set to `raw`, not waited for.
    fn elsewhere(&self, raw: i64) -> oneshot::Receiver<crate::writer::Glided> {
        self.handle
            .writer
            .glide(Origin::Web, "volume".into(), raw, Mode::Latest)
    }

    /// `svolder set volume` to `level`, not waited for.
    fn typed(&self, level: &str) {
        let set = set_of("volume", level);
        drop(
            self.handle
                .writer
                .submit(Origin::Socket, set, Mode::Ordered),
        );
    }

    /// The terminal's bar moved to `raw`, by one that shows `from`: not waited for.
    fn bar(&self, from: i64, raw: i64) {
        drop(
            self.handle
                .writer
                .set_from(Origin::Socket, "volume".into(), raw, from, Some(1)),
        );
    }

    /// The device is linked again after `before` was asked of it on the link it lost, and says that
    /// its volume is at `raw`.
    async fn relinked(&self, before: impl FnOnce(&Rig), raw: u8) {
        self.transport.sever();
        before(self);
        turned(&self.transport, self.volume, raw);
        link(&self.handle, false).await;
        link(&self.handle, true).await;
    }

    /// The knob turned to `raw`, which the device reports.
    fn turn(&self, raw: u8) {
        turned(&self.transport, self.volume, raw);
        self.transport
            .push(&[Message::status(self.volume, Value::U8(raw))]);
    }

    /// Run the bridge for `millis`, handing each write's end back as its loop does.
    async fn run(&mut self, millis: u64) {
        let until = tokio::time::Instant::now() + Duration::from_millis(millis);
        loop {
            tokio::select! {
                Some(done) = self.task.writes.join_next(), if !self.task.writes.is_empty() => {
                    self.task.take_outcome(done.expect("a write task"));
                }
                () = tokio::time::sleep_until(until) => return,
            }
        }
    }

    /// The volume the device is at.
    fn volume(&self) -> i64 {
        volume_of(&self.transport, self.volume)
    }

    /// Every raw step the volume has been at, the one it started at first.
    fn steps(&self) -> Vec<i64> {
        self.steps.lock().expect("the steps").clone()
    }

    /// Whether the device is muted.
    fn muted(&self) -> bool {
        let device = self.transport.device();
        let device = device.lock().expect("the fake device");
        matches!(device.reading(MUTE), Some(Value::Bool(true) | Value::U8(1)))
    }
}

/// A press moves the volume by one step of its range, and its key is read whatever its case.
#[tokio::test(start_paused = true)]
async fn a_volume_button_moves_the_volume_one_step() {
    for (key, to) in [("volume_up", 61), ("volume_down", 59), ("Volume_Up", 61)] {
        let mut rig = Rig::at(60).await;
        rig.press(key);
        rig.run(1000).await;
        assert_eq!(rig.steps(), [60, to], "{key}");
    }
}

/// A slider's level is on its way: a press down goes from that level, not from the volume read
/// before it, and nothing louder is written.
#[tokio::test(start_paused = true)]
async fn volume_down_behind_a_slider_on_its_way_goes_from_the_sliders_level() {
    let mut rig = Rig::at(60).await;
    rig.slide(20);
    rig.press("volume_down");
    rig.run(3000).await;
    assert_eq!(rig.steps(), [60, 20, 19]);
}

/// The same for a press up: one step above the slider's level, not above the volume read before it.
#[tokio::test(start_paused = true)]
async fn volume_up_behind_a_slider_on_its_way_goes_from_the_sliders_level() {
    for wait in [0, 10, 35, 100] {
        let mut rig = Rig::at(60).await;
        rig.slide(30);
        rig.run(wait).await;
        rig.press("volume_up");
        rig.run(3000).await;
        assert_eq!(rig.steps(), [60, 30, 31], "pressed after {wait} ms");
    }
}

/// The volume reads 60 from before a lost link and the device is at 20: a press up writes nothing
/// and has the device asked where its volume is, and the press after its answer is one step.
#[tokio::test(start_paused = true)]
async fn volume_up_never_goes_by_a_reading_from_before_the_link() {
    let mut rig = Rig::back(60, 20).await;
    let frames = |rig: &Rig| rig.transport.device().lock().expect("it").commands_seen();
    let before = frames(&rig);
    rig.press("volume_up");
    rig.run(300).await;
    assert_eq!(rig.steps(), [20]);
    assert_eq!(frames(&rig), before + 1, "the device is asked, once");
    rig.run(2000).await;
    assert_eq!(rig.steps(), [20], "the press is not caught up on");
    rig.press("volume_up");
    rig.run(1000).await;
    assert_eq!(rig.steps(), [20, 21]);
}

/// A press down on a reading from before the link is no level either, since it would be a rise to
/// 59: it is not sent, the log says so, and the next one works.
#[tokio::test(start_paused = true)]
async fn volume_down_never_goes_by_a_reading_from_before_the_link() {
    let mut rig = Rig::back(60, 20).await;
    log::hold_lines();
    rig.press("volume_down");
    rig.run(3000).await;
    assert_eq!(rig.steps(), [20]);
    let said = (
        log::Level::Warn,
        "mqtt: fake: volume_down: no current value for volume".to_string(),
    );
    let lines = log::held_lines();
    assert!(lines.contains(&said), "{lines:?}");
    rig.press("volume_down");
    let before = rig.volume();
    rig.run(1000).await;
    assert_eq!(rig.volume(), before - 1);
}

/// Presses that come before the first one's echo are each a step, up and down alike, and the volume
/// never passes where they end.
#[tokio::test(start_paused = true)]
async fn presses_before_the_echo_add_up() {
    for (keys, to) in [
        (&["volume_down"; 2][..], 58),
        (&["volume_up"; 2], 62),
        (&["volume_up"; 5], 65),
        (&["volume_down"; 5], 55),
        (&["volume_up", "volume_up", "volume_down"], 61),
        (&["volume_up", "volume_down"], 60),
        (&["volume_down", "volume_up"], 60),
    ] {
        for gap in [0, 7, 40] {
            let mut rig = Rig::at(60).await;
            for key in keys {
                rig.press(key);
                rig.run(gap).await;
            }
            rig.run(2000).await;
            assert_eq!(rig.volume(), to, "{keys:?}, {gap} ms apart");
            let steps = rig.steps();
            let ups = keys.iter().filter(|key| **key == "volume_up").count() as i64;
            assert!(
                steps.iter().all(|step| *step <= 60 + ups),
                "{keys:?}, {gap} ms apart: {steps:?}"
            );
        }
    }
}

/// Whatever the time between them, the presses of a long run come to their sum, and no write moves
/// the volume up by more than the presses up that waited for it.
#[tokio::test(start_paused = true)]
async fn a_long_run_of_presses_comes_to_its_sum() {
    let mut seed = 7_u64;
    let mut draw = |below: u64| {
        seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1);
        (seed >> 33) % below
    };
    for run in 0..12 {
        let mut rig = Rig::at(60).await;
        let (mut sum, mut ups) = (60, 0);
        for _ in 0..30 {
            let up = draw(2) == 1;
            rig.press(if up { "volume_up" } else { "volume_down" });
            sum += if up { 1 } else { -1 };
            ups += i64::from(up);
            rig.run(draw(90)).await;
            assert!(rig.volume() <= 60 + ups, "run {run}: {:?}", rig.steps());
        }
        rig.run(2000).await;
        assert_eq!(rig.volume(), sum, "run {run}: {:?}", rig.steps());
    }
}

/// A press up during a climb moves its target on, whichever front end's it is: the volume keeps the
/// climb's pace and ends where both asked.
#[tokio::test(start_paused = true)]
async fn volume_up_during_a_climb_goes_on_from_its_target() {
    for own in [true, false] {
        let mut rig = Rig::at(100).await;
        match own {
            true => rig.slide(110),
            false => assert!(rig.elsewhere(110).await.is_ok()),
        }
        rig.run(400).await;
        let reached = rig.volume();
        assert!((101..110).contains(&reached), "it climbs: {reached}");
        rig.press("volume_up");
        rig.run(4000).await;
        let steps = rig.steps();
        assert_eq!(steps, (100..=111).collect::<Vec<_>>(), "own: {own}");
    }
}

/// A press down during a climb ends it one step below where the volume is.
#[tokio::test(start_paused = true)]
async fn volume_down_during_a_climb_ends_it() {
    for own in [true, false] {
        for phase in (0..90).step_by(9) {
            let mut rig = Rig::at(100).await;
            match own {
                true => rig.slide(120),
                false => assert!(rig.elsewhere(120).await.is_ok()),
            }
            rig.run(400 + phase).await;
            rig.press("volume_down");
            let reached = rig.volume();
            rig.run(4000).await;
            let steps = rig.steps();
            let top = steps.iter().copied().max().expect("a step");
            assert!(top <= reached + 1, "own: {own}, {phase} ms: {steps:?}");
            assert!(rig.volume() < top, "own: {own}, {phase} ms: {steps:?}");
            assert_eq!(*rig.handle.writer.climb().borrow(), None);
        }
    }
}

/// Above three quarters of the range presses up climb, as every raise does: one step at a time, at
/// the glide's pace.
#[tokio::test(start_paused = true)]
async fn presses_up_above_three_quarters_climb() {
    let mut rig = Rig::at(95).await;
    for _ in 0..10 {
        rig.press("volume_up");
    }
    rig.run(300).await;
    assert!(rig.volume() <= 99, "{:?}", rig.steps());
    rig.run(3000).await;
    assert_eq!(rig.steps(), (95..=105).collect::<Vec<_>>());
}

/// A retained press, anything but a press, and a press with commands off write nothing.
#[tokio::test(start_paused = true)]
async fn only_a_press_as_it_is_published_moves_the_volume() {
    let mut rig = Rig::at(60).await;
    for key in ["volume_up", "volume_down"] {
        let topic = topic(&format!("{key}/set"));
        rig.task.message(&topic, b"PRESS", true);
        for body in [&b"ON"[..], b"", b"press", b"PRESS PRESS", b"5", &[0xff]] {
            rig.task.message(&topic, body, false);
        }
        rig.task.config.commands = false;
        rig.task.message(&topic, b"PRESS", false);
        rig.task.config.commands = true;
    }
    assert!(rig.task.writes.is_empty());
    rig.run(1000).await;
    assert_eq!(rig.steps(), [60]);
}

/// A press on a device without a volume, or of one not seen yet, is dropped with its reason.
#[tokio::test]
async fn a_press_on_a_device_without_a_volume_is_dropped() {
    log::hold_lines();
    let (mut task, stand) = published_stand_on("fake-amp").await;
    task.config.commands = true;
    task.message(&topic("volume_up/set"), b"PRESS", false);
    stand.feed.send_modify(|feed| feed.profile = None);
    task.message(&topic("volume_down/set"), b"PRESS", false);
    assert!(task.writes.is_empty());
    let lines: Vec<String> = log::held_lines()
        .into_iter()
        .map(|(_, line)| line)
        .collect();
    assert!(
        lines.iter().any(|line| line
            == "mqtt: fake: a command for volume_up dropped: no control of this device takes \
                commands on that topic"),
        "{lines:?}"
    );
    assert!(
        lines.iter().any(|line| line
            == "mqtt: fake: a command for volume_down dropped: the device has not been seen yet"),
        "{lines:?}"
    );
}

/// The cap: a press up from it writes nothing and says so, one below it goes up to it, and a press
/// down always goes.
#[tokio::test(start_paused = true)]
async fn volume_up_stops_at_the_cap_and_says_so() {
    let mut rig = Rig::at(61).await;
    // Raw step 62 is -26.591 dB, 63 is -26.089.
    rig.task.config.max_volume_db = Some(-26.5);
    log::hold_lines();
    let held = || {
        log::held_lines()
            .into_iter()
            .filter(|(level, line)| *level == log::Level::Info && line.contains("max_volume_db"))
            .map(|(_, line)| line)
            .collect::<Vec<_>>()
    };
    rig.press("volume_up");
    rig.run(500).await;
    assert_eq!(rig.volume(), 62);
    assert!(held().is_empty(), "{:?}", held());
    rig.press("volume_up");
    rig.run(500).await;
    assert_eq!(rig.volume(), 62);
    assert_eq!(
        held(),
        ["fake: a press up over mqtt went no further than max_volume_db"]
    );
    rig.press("volume_down");
    rig.run(500).await;
    assert_eq!(rig.steps(), [61, 62, 61]);
}

/// Above the cap, where the knob put it, the volume is not touched by a press up, and a press down
/// lowers it.
#[tokio::test(start_paused = true)]
async fn above_the_cap_only_volume_down_writes() {
    let mut rig = Rig::at(90).await;
    rig.task.config.max_volume_db = Some(-26.5);
    rig.press("volume_up");
    rig.run(500).await;
    assert_eq!(rig.steps(), [90]);
    rig.press("volume_down");
    rig.run(500).await;
    assert_eq!(rig.steps(), [90, 62]);
}

/// A mute asked for while presses wait goes out as soon as the write in flight is answered, before
/// any of them.
#[tokio::test(start_paused = true)]
async fn a_mute_never_waits_behind_the_presses() {
    let mut rig = Rig::at(60).await;
    rig.transport.answer_late(Duration::from_millis(300));
    for _ in 0..4 {
        rig.press("volume_down");
    }
    rig.run(20).await;
    let asked = tokio::time::Instant::now();
    rig.task.message(&topic("mute/set"), b"ON", false);
    while !rig.muted() {
        rig.run(1).await;
        assert!(
            asked.elapsed() < Duration::from_millis(400),
            "not muted, the volume at {:?}",
            rig.steps()
        );
    }
    assert_eq!(rig.steps(), [60, 59], "the presses that waited went first");
    rig.run(2000).await;
    assert_eq!(rig.volume(), 56);
}

/// However many presses come, one waits behind the one that is out: the ones between are told that
/// a newer one took their place.
#[tokio::test(start_paused = true)]
async fn a_flood_of_presses_leaves_one_write_out() {
    let mut rig = Rig::at(60).await;
    for _ in 0..40 {
        rig.press("volume_down");
        rig.run(0).await;
    }
    rig.run(5).await;
    assert!(rig.task.writes.len() <= 2, "{}", rig.task.writes.len());
    rig.run(2000).await;
    assert_eq!(rig.volume(), 20);
    assert!(rig.steps().len() <= 4, "{:?}", rig.steps());
}

/// A level set after presses that still wait is where the volume ends: they are not added to it.
#[tokio::test(start_paused = true)]
async fn a_level_set_after_waiting_presses_wins() {
    for key in ["volume_up", "volume_down"] {
        let mut rig = Rig::at(60).await;
        for _ in 0..5 {
            rig.press(key);
        }
        rig.slide(20);
        rig.run(2000).await;
        assert_eq!(rig.volume(), 20, "{key}: {:?}", rig.steps());
    }
}

/// The knob turned down while presses wait: they go from where it was turned to.
#[tokio::test(start_paused = true)]
async fn presses_that_waited_go_from_where_the_knob_was_turned() {
    let mut rig = Rig::at(60).await;
    rig.press("volume_up");
    rig.press("volume_up");
    rig.run(10).await;
    rig.turn(10);
    rig.run(2000).await;
    let steps = rig.steps();
    let after = steps
        .iter()
        .position(|step| *step == 10)
        .expect("it was turned");
    assert!(
        steps[after..].iter().all(|step| *step <= 12),
        "a step of the old level came after the knob: {steps:?}"
    );
}

/// Presses down to the bottom of the range and up again end where they do from the level the knob was
/// turned to while they waited.
#[tokio::test(start_paused = true)]
async fn presses_over_the_bottom_are_counted_again_from_the_knob() {
    let mut rig = Rig::at(6).await;
    rig.transport.lose_answers(true);
    let lowered = rig.elsewhere(5);
    rig.run(50).await;
    (0..10).for_each(|_| rig.press("volume_down"));
    (0..3).for_each(|_| rig.press("volume_up"));
    rig.run(50).await;
    rig.turn(2);
    rig.run(6000).await;
    assert!(lowered.await.is_ok());
    assert_eq!(rig.volume(), 3, "{:?}", rig.steps());
}

/// Another front end's lowering on its way is not undone by a press.
#[tokio::test(start_paused = true)]
async fn a_press_goes_from_another_front_ends_lowering_on_its_way() {
    for (key, to) in [("volume_up", 21), ("volume_down", 19)] {
        for wait in [0, 5, 20, 60] {
            let mut rig = Rig::at(60).await;
            let lowered = rig.elsewhere(20);
            rig.run(wait).await;
            rig.press(key);
            rig.run(2000).await;
            assert!(lowered.await.is_ok());
            assert_eq!(rig.steps(), [60, 20, to], "{key} after {wait} ms");
        }
    }
}

/// A louder level on its way counts for a press up, whoever asked for it and whether it is out or
/// waits; a press down ends it where the volume is.
#[tokio::test(start_paused = true)]
async fn a_press_up_goes_from_another_front_ends_raise_on_its_way() {
    type Raise = fn(&mut Rig);
    let raises: [(&str, Raise); 4] = [
        ("the page", |rig| drop(rig.elsewhere(73))),
        ("the page, behind its own level", |rig| {
            drop(rig.elsewhere(62));
            drop(rig.elsewhere(73));
        }),
        ("a command", |rig| rig.typed("73")),
        ("a command, behind another", |rig| {
            rig.typed("62");
            rig.typed("73");
        }),
    ];
    for (name, raise) in raises {
        for wait in [0, 60, 140] {
            for (keys, ends) in [
                (&["volume_up"][..], &[74][..]),
                (&["volume_up", "volume_up"], &[75]),
                (&["volume_down"], &[60, 61]),
                (&["volume_down", "volume_up"], &[61, 62]),
            ] {
                let mut rig = Rig::at(61).await;
                rig.transport.answer_late(Duration::from_millis(150));
                raise(&mut rig);
                rig.run(wait).await;
                for key in keys {
                    rig.press(key);
                }
                rig.run(5000).await;
                let said = format!("{name}, {keys:?} after {wait} ms: {:?}", rig.steps());
                assert!(ends.contains(&rig.volume()), "{said}");
            }
        }
    }
}

/// A level above three quarters of the range that a command asked for does not count for a press up
/// until the device has reported it: the press is one step from what the device reads.
#[tokio::test(start_paused = true)]
async fn a_press_up_does_not_go_from_a_loud_level_that_nothing_has_confirmed() {
    for (wait, ends) in [(0, 62), (60, 62), (140, 62), (400, 101)] {
        let mut rig = Rig::at(61).await;
        rig.transport.answer_late(Duration::from_millis(150));
        rig.typed("100");
        rig.run(wait).await;
        rig.press("volume_up");
        rig.run(5000).await;
        assert_eq!(rig.volume(), ends, "after {wait} ms: {:?}", rig.steps());
    }
}

/// The louder level another front end asked for is lost, or the knob is turned below it: the press up
/// after it raises the volume by its own step alone.
#[tokio::test(start_paused = true)]
async fn a_press_up_after_a_raise_that_came_to_nothing_is_one_step() {
    for (knob, ends) in [(None, 74), (Some(40), 41)] {
        for wait in [0, 5, 60] {
            let mut rig = Rig::at(61).await;
            rig.transport.answer_late(Duration::from_millis(150));
            rig.transport.lose_answers(knob.is_none());
            drop(rig.elsewhere(73));
            rig.run(wait).await;
            rig.press("volume_up");
            rig.run(20).await;
            rig.transport.lose_answers(false);
            if let Some(knob) = knob {
                rig.turn(knob);
            }
            rig.run(5000).await;
            let steps = rig.steps();
            let last = *steps.last().expect("a step");
            assert!(last <= ends, "{knob:?} after {wait} ms: {steps:?}");
        }
    }
}

/// The slider's lowering waits with presses up on it, and the volume is turned further down, by the
/// knob or by another hand: they are steps from there, not from the slider's level.
#[tokio::test(start_paused = true)]
async fn presses_on_a_lowering_that_waits_raise_no_volume_turned_below_it() {
    for (level, presses, knob) in [(40, 1, 10), (58, 2, 25), (40, 3, 38), (40, 1, 50)] {
        for first in [true, false] {
            let mut rig = Rig::at(59).await;
            rig.transport.lose_answers(true);
            rig.typed("59");
            rig.run(20).await;
            rig.transport.lose_answers(false);
            rig.slide(level);
            rig.run(250).await;
            if first {
                rig.turn(knob);
                rig.run(50).await;
            }
            (0..presses).for_each(|_| rig.press("volume_up"));
            rig.run(50).await;
            if !first {
                rig.turn(knob);
            }
            rig.run(5000).await;
            let case = format!("{level}, {presses} up, {knob}, first {first}");
            let ends = level.min(i64::from(knob)) + presses;
            assert_eq!(rig.volume(), ends, "{case}: {:?}", rig.steps());
        }
    }
}

/// A press up on levels that wait behind a write on its way goes from where the volume is as it goes
/// out: the knob turned down after it is no more than that press louder.
#[tokio::test(start_paused = true)]
async fn a_press_on_levels_that_wait_does_not_undo_the_knob_turned_after_it() {
    for (first, second) in [(50, 99), (99, 50), (99, 110), (50, 60), (117, 118)] {
        for knob in [10, 45] {
            for after in [0, 60, 130] {
                let mut rig = Rig::at(118).await;
                rig.transport.answer_late(Duration::from_millis(150));
                rig.typed("117");
                rig.run(5).await;
                drop(rig.elsewhere(first));
                drop(rig.elsewhere(second));
                rig.press("volume_up");
                rig.run(after).await;
                rig.turn(knob);
                rig.run(8000).await;
                let case = format!("{first}, {second}, knob {knob} after {after}");
                let most = i64::from(knob) + 1;
                // A raise that lands at once is an ask of its own, which the knob gives way to.
                let most = if second == 60 { 61 } else { most };
                assert!(rig.volume() <= most, "{case}: {:?}", rig.steps());
            }
        }
    }
}

/// The slider's raise waits with presses on it, and the knob is turned down: the raise is over, and the
/// presses go from the knob.
#[tokio::test(start_paused = true)]
async fn presses_on_a_raise_that_waits_go_from_a_knob_turned_down() {
    let mut rig = Rig::at(40).await;
    rig.transport.lose_answers(true);
    rig.typed("40");
    rig.run(20).await;
    rig.transport.lose_answers(false);
    rig.slide(60);
    rig.press("volume_up");
    rig.run(250).await;
    rig.turn(20);
    rig.run(5000).await;
    assert_eq!(rig.volume(), 21, "{:?}", rig.steps());
}

/// A lowering whose echo is lost is not undone by the press after it, which goes out all the same.
#[tokio::test(start_paused = true)]
async fn a_press_after_a_lost_echo_goes_from_the_lowering() {
    for (key, to) in [("volume_up", 21), ("volume_down", 19)] {
        let mut rig = Rig::at(60).await;
        rig.transport.lose_answers(true);
        rig.slide(20);
        rig.press(key);
        rig.run(8000).await;
        assert_eq!(rig.steps(), [60, 20, to], "{key}");
    }
}

/// The bar goes up and back to the level still read, and the last echo is lost: another front end's
/// write comes before the first echo, and the press goes from where the bar was left all the same.
#[tokio::test(start_paused = true)]
async fn a_step_back_to_the_level_still_read_stays_on_its_way() {
    let mut rig = Rig::at(20).await;
    rig.transport.answer_late(Duration::from_millis(60));
    rig.bar(20, 60);
    rig.run(25).await;
    rig.transport.lose_answers(true);
    rig.bar(60, 20);
    rig.run(5).await;
    rig.transport.lose_answers(false);
    let input = set_of("input", "2");
    drop(rig.handle.writer.submit(Origin::Web, input, Mode::Ordered));
    rig.run(9500).await;
    rig.press("volume_up");
    rig.run(3000).await;
    assert_eq!(rig.steps(), [20, 60, 20, 21]);
}

/// The bar moved to and fro while the echoes are still to come ends where it was left, with another
/// front end's write in between or without.
#[tokio::test(start_paused = true)]
async fn the_bar_moved_to_and_fro_ends_where_it_was_left() {
    let even = [1, 5, 20, 25, 35, 50];
    let even = [30, 60, 90]
        .into_iter()
        .flat_map(|late| even.map(|gap| (late, gap, gap, false)));
    let between = [(60, 5), (60, 10), (90, 5), (90, 13), (90, 20), (90, 24)];
    let between = between.map(|(late, gap)| (late, gap, 20, true));
    for (late, gap, last, input) in even.chain(between) {
        for hold in [None, Some(1)] {
            let mut rig = Rig::at(0).await;
            rig.transport.answer_late(Duration::from_millis(late));
            let writer = rig.handle.writer.clone();
            let mut from = 0;
            for (nth, to) in [5, 0, 2, 0, 3].into_iter().enumerate() {
                drop(writer.set_from(Origin::Socket, "volume".into(), to, from, hold));
                rig.run(if nth == 3 { last } else { gap }).await;
                if nth == 3 && input {
                    drop(writer.submit(Origin::Web, set_of("input", "2"), Mode::Ordered));
                    rig.run(last).await;
                }
                from = to;
            }
            rig.run(3000).await;
            let case = format!("{late} {gap} {last} {input} {hold:?}");
            assert_eq!(rig.volume(), 3, "{case}: {:?}", rig.steps());
        }
    }
}

/// At the bottom of the range a press down is written while a raise is anywhere on its way: in the
/// line, out, or never read back.
#[tokio::test(start_paused = true)]
async fn volume_down_at_the_bottom_ends_a_raise_on_its_way() {
    type Raise = fn(&mut Rig);
    let raises: [(&str, Raise); 4] = [
        ("the bar", |rig| rig.bar(0, 26)),
        ("the page", |rig| drop(rig.elsewhere(26))),
        ("the page, behind its own zero", |rig| {
            drop(rig.elsewhere(0));
            drop(rig.elsewhere(26));
        }),
        ("the page, to a climb", |rig| drop(rig.elsewhere(120))),
    ];
    for (name, raise) in raises {
        for presses in [1, 3] {
            let mut rig = Rig::at(0).await;
            rig.transport.answer_late(Duration::from_millis(90));
            raise(&mut rig);
            for _ in 0..presses {
                rig.run(5).await;
                rig.press("volume_down");
            }
            rig.run(5000).await;
            assert_eq!(rig.volume(), 0, "{name}, {presses}: {:?}", rig.steps());
        }
    }
    let mut rig = Rig::at(0).await;
    rig.transport.lose_answers(true);
    rig.slide(26);
    rig.run(3000).await;
    rig.transport.lose_answers(false);
    for (presses, wait) in [(1, 1000), (3, 60_000), (1, 1000)] {
        (0..presses).for_each(|_| rig.press("volume_down"));
        rig.run(wait).await;
        assert_eq!(rig.steps(), [0, 26, 0]);
    }
}

/// A device in standby answers nothing but its power. The steps down asked for before a power-off go
/// out before it, the raises that wait never do, and what else waits holds a power-on back by one
/// write at most.
#[tokio::test(start_paused = true)]
async fn a_power_on_waits_for_one_write_at_most_that_a_device_in_standby_never_answers() {
    let raises = ["61", "62", "63", "64"].map(|raw| ("volume", raw));
    let balance = ["60", "61", "62", "63"].map(|raw| ("balance", raw));
    for (before, on, ends) in [
        (&[("volume", "down"); 5][..], 1000, 55),
        (&raises, 1000, 61),
        (&balance, 3000, 60),
    ] {
        let mut rig = Rig::on("freya2", FREYA_VOLUME, 60).await;
        rig.transport.answer_late(Duration::from_millis(60));
        let start = tokio::time::Instant::now();
        let ask = |rig: &Rig, key: &str, value: &str| {
            let set = set_of(key, value);
            rig.handle.writer.submit(Origin::Socket, set, Mode::Ordered)
        };
        let power = |rig: &Rig| -> Vec<u128> {
            let written = rig.transport.written();
            let power = written.iter().filter(|(_, m)| m.id == FREYA_POWER);
            power.map(|(at, _)| (*at - start).as_millis()).collect()
        };
        let asked = before.iter().map(|(key, value)| ask(&rig, key, value));
        let answers: Vec<_> = asked.collect();
        drop(ask(&rig, "power", "off"));
        rig.run(1).await;
        while power(&rig).is_empty() {
            rig.run(1).await;
        }
        rig.run(60).await;
        rig.transport.lose_answers(true);
        rig.run(1000 - u64::try_from(start.elapsed().as_millis()).expect("a second"))
            .await;
        drop(ask(&rig, "power", "on"));
        while power(&rig).len() < 2 {
            rig.run(1).await;
        }
        rig.transport.lose_answers(false);
        rig.run(10_000).await;
        let at = power(&rig);
        assert!(at[0] <= 300 && at[1] <= on, "{before:?}: {at:?}");
        assert_eq!(rig.volume(), ends, "{:?}", rig.steps());
        for answer in answers {
            assert!(answer.await.is_ok(), "{before:?}: every write is answered");
        }
    }
}

/// Asked to switch on and then to mute while a lower volume waits for an answer that a device in standby
/// never gives, the device is on first and muted then: a mute before that is one it may not take.
#[tokio::test(start_paused = true)]
async fn a_mute_after_a_power_on_is_not_written_to_a_device_in_standby() {
    let mute = FunctionId::two(4, 1);
    for (raw, gap) in [("40", 100), ("40", 5), ("70", 100)] {
        let mut rig = Rig::on("freya2", FREYA_VOLUME, 60).await;
        rig.transport.turn(FREYA_POWER, 0);
        rig.run(1000).await;
        rig.transport.lose_answers(true);
        let before = rig.transport.written().len();
        let start = tokio::time::Instant::now();
        rig.typed(raw);
        rig.run(gap).await;
        let on = set_of("power", "on");
        drop(rig.handle.writer.submit(Origin::Web, on, Mode::Ordered));
        rig.run(gap).await;
        rig.task.message(&topic("mute/set"), b"ON", false);
        let powered = |rig: &Rig| {
            rig.transport.written()[before..]
                .iter()
                .any(|(_, m)| m.id == FREYA_POWER)
        };
        while !powered(&rig) {
            rig.run(1).await;
        }
        assert!(
            start.elapsed() <= Duration::from_millis(2100),
            "{:?}",
            start.elapsed()
        );
        rig.transport.lose_answers(false);
        rig.run(5000).await;
        let written = rig.transport.written();
        let written: Vec<_> = written[before..].iter().map(|(_, m)| m.id).collect();
        assert_eq!(
            written,
            [FREYA_VOLUME, FREYA_POWER, mute],
            "to {raw}, {gap} ms apart"
        );
    }
}

/// A raise that a power-off dropped counts for nothing: the next press up goes one step from where
/// the volume is, wherever the knob was turned since.
#[tokio::test(start_paused = true)]
async fn a_press_after_a_power_off_does_not_go_from_the_raises_it_dropped() {
    let mut rig = Rig::on("freya2", FREYA_VOLUME, 60).await;
    rig.transport.answer_late(Duration::from_millis(60));
    for (key, value) in [("volume", "61"), ("volume", "64"), ("power", "off")] {
        let set = set_of(key, value);
        drop(rig.handle.writer.submit(Origin::Socket, set, Mode::Ordered));
    }
    rig.run(1000).await;
    rig.turn(75);
    rig.run(100).await;
    rig.press("volume_up");
    rig.run(1000).await;
    assert_eq!(rig.steps(), [60, 61, 75, 76]);
}

/// What the device says on another link is where the volume stands: no step of the link before is
/// in doubt after it.
#[tokio::test(start_paused = true)]
async fn a_press_goes_from_what_the_device_says_on_another_link() {
    for wait in [100, 2500, 5500] {
        let mut rig = Rig::at(71).await;
        rig.bar(71, 60);
        rig.run(20).await;
        rig.relinked(|rig| drop(rig.elsewhere(12)), 71).await;
        rig.run(wait).await;
        rig.press("volume_down");
        rig.run(3000).await;
        assert_eq!(rig.volume(), 70, "{wait}: {:?}", rig.steps());
    }
    let mut rig = Rig::at(40).await;
    rig.transport.lose_answers(true);
    rig.bar(40, 19);
    rig.run(50).await;
    rig.transport.lose_answers(false);
    rig.relinked(|_| {}, 28).await;
    rig.run(5500).await;
    rig.press("volume_down");
    rig.run(3000).await;
    assert_eq!(rig.volume(), 27, "{:?}", rig.steps());
}

/// The slider's lowering waits with presses up on it as the link goes: they are steps from what the
/// device says on the next one at most.
#[tokio::test(start_paused = true)]
async fn presses_on_a_lowering_that_waited_over_a_lost_link_are_steps_from_the_reading() {
    for presses in [1, 3] {
        for raw in [10, 38, 70] {
            let mut rig = Rig::at(60).await;
            rig.transport.answer_late(Duration::from_millis(300));
            rig.typed("61");
            rig.run(5).await;
            rig.slide(40);
            (0..presses).for_each(|_| rig.press("volume_up"));
            rig.run(5).await;
            rig.relinked(|_| {}, raw).await;
            rig.run(8000).await;
            let most = i64::from(raw) + presses;
            assert!(rig.volume() <= most, "{raw}: {:?}", rig.steps());
        }
    }
}

/// The knob is turned just after a lowering whose echo is lost: that report may be from before it, so
/// the device is asked once no echo can come, and a press long after goes from the knob.
#[tokio::test(start_paused = true)]
async fn a_press_long_after_the_knob_goes_from_it() {
    for (key, to) in [("volume_up", 51), ("volume_down", 49)] {
        let mut rig = Rig::at(60).await;
        rig.transport.lose_answers(true);
        rig.bar(60, 30);
        rig.run(300).await;
        rig.transport.lose_answers(false);
        rig.turn(50);
        rig.run(60_000).await;
        rig.press(key);
        rig.run(3000).await;
        assert_eq!(rig.steps(), [60, 30, 50, to], "{key}");
    }
}

/// Presses that wait as the link goes write no level worked out before it, whatever the device is
/// turned to meanwhile.
#[tokio::test(start_paused = true)]
async fn presses_that_waited_over_a_lost_link_raise_nothing() {
    for after in [0, 10, 25, 40] {
        let mut rig = Rig::at(60).await;
        rig.transport.answer_late(Duration::from_millis(300));
        for _ in 0..5 {
            rig.press("volume_up");
        }
        rig.run(after).await;
        turned(&rig.transport, VOLUME, 10);
        rig.transport.sever();
        rig.run(10_000).await;
        let steps = rig.steps();
        let turned = steps
            .iter()
            .position(|step| *step == 10)
            .expect("it was turned");
        assert!(
            steps[turned..].iter().all(|step| *step <= 15),
            "{after} ms: {steps:?}"
        );
    }
}

/// Presses down that wait as the bridge stops, for a reload of its own, are in the line of the
/// device's writer, which goes on.
#[tokio::test(start_paused = true)]
async fn volume_down_waiting_as_the_bridge_stops_still_goes() {
    let mut rig = Rig::at(60).await;
    rig.press("volume_down");
    rig.press("volume_down");
    rig.press("volume_down");
    let Rig {
        task,
        transport,
        handle: _handle,
        volume,
        ..
    } = rig;
    task.farewell().await;
    tokio::time::sleep(Duration::from_secs(1)).await;
    assert_eq!(volume_of(&transport, volume), 57);
}

/// Presses down that wait as the bridge lets go of their device are still written while the device's
/// writer runs.
#[tokio::test(start_paused = true)]
async fn volume_down_waiting_as_its_device_is_forgotten_still_goes() {
    let mut rig = Rig::at(60).await;
    rig.press("volume_down");
    rig.press("volume_down");
    rig.press("volume_down");
    rig.task.set_devices(Vec::new());
    rig.run(1000).await;
    assert_eq!(rig.volume(), 57);
}

/// A device switched back on that has not said where its volume is: the reading is from before, and
/// a press is one step from what the device says, never a rise to beside the old one.
#[tokio::test(start_paused = true)]
async fn a_press_just_after_power_on_goes_from_what_the_device_says() {
    for (key, to) in [("volume_up", 41), ("volume_down", 39)] {
        let mut rig = Rig::on("freya2", FREYA_VOLUME, 63).await;
        rig.transport.answer_late(Duration::from_millis(100));
        turned(&rig.transport, FREYA_VOLUME, 40);
        let power = |on| Message::status(FREYA_POWER, Value::Bool(on));
        rig.transport.push(&[power(false), power(true)]);
        rig.run(50).await;
        let read = rig.handle.feed.borrow().current(FREYA_VOLUME);
        assert_eq!(read, Some(63), "the volume is not read yet");
        rig.press(key);
        rig.run(3000).await;
        assert_eq!(rig.steps(), [63, 40, to], "{key}");
    }
}

/// The presses that wait are gone once another front end asks for a level: that one was asked for
/// last.
#[tokio::test(start_paused = true)]
async fn another_front_ends_level_takes_the_place_of_the_presses_that_wait() {
    for (start, key, presses, level) in [
        (60, "volume_down", 3, 57),
        (60, "volume_up", 3, 57),
        (40, "volume_up", 11, 10),
        (60, "volume_up", 30, 20),
        (60, "volume_down", 30, 70),
    ] {
        for late in [30, 300, 1500] {
            let mut rig = Rig::at(start).await;
            rig.transport.answer_late(Duration::from_millis(late));
            for _ in 0..presses {
                rig.press(key);
            }
            rig.run(10).await;
            let asked = rig.elsewhere(level);
            rig.run(8000).await;
            assert!(asked.await.is_ok());
            let steps = rig.steps();
            assert_eq!(
                rig.volume(),
                level,
                "{key} from {start}, {late} ms: {steps:?}"
            );
        }
    }
}

/// Another front end's press takes the place of the presses that wait too: it is one step from
/// where they had the volume where that is lower, and from the volume read where they raise it.
#[tokio::test(start_paused = true)]
async fn another_front_ends_press_keeps_the_presses_down_that_wait() {
    for (key, by, ends) in [
        ("volume_down", 1, 56),
        ("volume_down", -1, 54),
        ("volume_up", 1, 61),
        ("volume_up", -1, 59),
    ] {
        let mut rig = Rig::at(60).await;
        for _ in 0..5 {
            rig.press(key);
        }
        rig.run(10).await;
        let writer = rig.handle.writer.clone();
        let pressed = writer.press(Origin::Web, "volume".into(), 60 + by, by, Mode::Latest);
        rig.run(3000).await;
        assert!(pressed.await.is_ok());
        assert_eq!(rig.volume(), ends, "{key}, then {by}: {:?}", rig.steps());
    }
}

/// Muted at 60, twenty presses down and an unmute, by either hand: the sound comes back at 40,
/// also where an answer is late or lost.
#[tokio::test(start_paused = true)]
async fn an_unmute_goes_out_behind_the_presses_down_before_it() {
    for late in [30, 300, 1000] {
        for lost in [false, true] {
            for own in [true, false] {
                let mut rig = Rig::at(60).await;
                rig.task.message(&topic("mute/set"), b"ON", false);
                rig.run(1000).await;
                assert!(rig.muted());
                rig.transport.answer_late(Duration::from_millis(late));
                rig.transport.lose_answers(lost);
                for _ in 0..20 {
                    rig.press("volume_down");
                }
                match own {
                    true => rig.task.message(&topic("mute/set"), b"OFF", false),
                    false => drop(rig.handle.writer.submit(
                        Origin::Web,
                        set_of("mute", "off"),
                        Mode::Latest,
                    )),
                }
                let asked = tokio::time::Instant::now();
                while rig.muted() && asked.elapsed() < Duration::from_secs(20) {
                    rig.run(1).await;
                }
                assert!(!rig.muted());
                let steps = rig.steps();
                assert_eq!(
                    rig.volume(),
                    40,
                    "{late} ms, lost {lost}, own {own}: {steps:?}"
                );
            }
        }
    }
}

/// Another front end's raise is asked for while a press up is on its way. A press down ends it,
/// whatever comes with it and whenever: the volume climbs nowhere.
#[tokio::test(start_paused = true)]
async fn a_press_down_ends_another_front_ends_raise_in_its_first_step_too() {
    for at in [0, 10, 40, 100, 290, 310, 400] {
        for first in [true, false] {
            for (keys, most) in [
                (&["volume_up", "volume_down"][..], 61),
                (&["volume_down"], 60),
                (&["volume_down", "volume_up"], 61),
            ] {
                let mut rig = Rig::at(60).await;
                rig.transport.answer_late(Duration::from_millis(300));
                if first {
                    rig.press("volume_up");
                }
                rig.run(at).await;
                let raised = rig.elsewhere(120);
                rig.run(5).await;
                for key in keys {
                    rig.press(key);
                }
                rig.run(4000).await;
                assert!(raised.await.is_ok());
                let steps = rig.steps();
                let said = format!("{keys:?}, up first {first}, {at} ms: {steps:?}");
                assert_eq!(*rig.handle.writer.climb().borrow(), None, "{said}");
                assert!(steps.iter().all(|step| *step <= 95), "{said}");
                assert!(rig.volume() <= most, "{said}");
            }
        }
    }
}

/// The slider's level that waits stays first: the presses go on from it, and it is not written
/// before the ones down.
#[tokio::test(start_paused = true)]
async fn presses_on_a_slider_level_that_waits_are_steps_from_it() {
    for (levels, key, presses, wanted) in [
        (&[70, 75][..], "volume_down", 30, vec![60, 70, 45]),
        (&[70, 75], "volume_up", 3, vec![60, 70, 78]),
        (&[80], "volume_up", 1, vec![60, 80, 81]),
        (&[80], "volume_down", 1, vec![60, 80, 79]),
        (&[80], "volume_down", 30, vec![60, 80, 50]),
        (&[20, 30], "volume_up", 2, vec![60, 20, 32]),
    ] {
        for late in [30, 300] {
            let mut rig = Rig::at(60).await;
            rig.transport.answer_late(Duration::from_millis(late));
            for level in levels {
                rig.slide(*level);
            }
            for _ in 0..presses {
                rig.press(key);
            }
            rig.run(5000).await;
            let steps = rig.steps();
            assert_eq!(steps, wanted, "{levels:?} {key} x{presses}, {late} ms");
        }
    }
}

/// A slider raise above three quarters climbs, and a press up behind it is one step on top of the
/// level it asked for, whether its first step is out, answered or waits.
#[tokio::test(start_paused = true)]
async fn volume_up_behind_a_slider_raise_goes_one_step_above_it() {
    for start in [60, 100] {
        for wait in [0, 10, 100, 310, 700] {
            let mut rig = Rig::at(start).await;
            rig.transport.answer_late(Duration::from_millis(300));
            rig.slide(110);
            rig.run(wait).await;
            rig.press("volume_up");
            rig.run(20_000).await;
            let steps = rig.steps();
            assert_eq!(rig.volume(), 111, "from {start}, {wait} ms: {steps:?}");
            assert!(steps.iter().all(|step| *step <= 111), "{steps:?}");
        }
    }
}

/// At the bottom of the range a press down goes nowhere, and a press up after it is one step up.
#[tokio::test(start_paused = true)]
async fn volume_up_after_volume_down_at_the_bottom_counts() {
    for gap in [0, 40, 400] {
        for downs in 1..5 {
            let mut rig = Rig::at(1).await;
            for _ in 0..downs {
                rig.press("volume_down");
                rig.run(gap).await;
            }
            rig.press("volume_up");
            rig.run(3000).await;
            assert_eq!(rig.volume(), 1, "{downs} down, {gap} ms: {:?}", rig.steps());
        }
    }
}

/// A run of presses that write nothing, at the cap, with no reading and with no link, is one line in
/// the log, and one line again after a press that did something.
#[tokio::test(start_paused = true)]
async fn a_run_of_presses_that_write_nothing_is_one_line_in_the_log() {
    let said = |words: &str| {
        let lines = log::held_lines().into_iter();
        let ours =
            lines.filter(|(level, line)| *level != log::Level::Debug && line.contains(words));
        ours.count()
    };
    let mut rig = Rig::at(62).await;
    rig.task.config.max_volume_db = Some(-26.5);
    log::hold_lines();
    for _ in 0..200 {
        rig.press("volume_up");
        rig.run(1).await;
    }
    assert_eq!(said("max_volume_db"), 1);
    rig.press("volume_down");
    rig.run(200).await;
    for _ in 0..200 {
        rig.press("volume_up");
        rig.run(1).await;
    }
    assert_eq!(said("max_volume_db"), 2);

    let mut rig = Rig::back(60, 20).await;
    log::hold_lines();
    for _ in 0..100 {
        rig.press("volume_up");
        rig.run(1).await;
    }
    assert_eq!(said("no current value"), 1);

    let mut rig = Rig::at(60).await;
    rig.transport.speak_late(Duration::from_secs(3600));
    rig.transport.sever();
    link(&rig.handle, false).await;
    log::hold_lines();
    for _ in 0..100 {
        rig.press("volume_down");
        rig.run(1).await;
    }
    assert_eq!(said("volume_down"), 1, "{:?}", log::held_lines());
}

/// Presses down that wait as their device is stopped, for a reload that removes or renames it, are
/// not sent any more, and the log says so.
#[tokio::test(start_paused = true)]
async fn presses_that_wait_as_their_device_stops_are_told_of() {
    for removed in [false, true] {
        let mut rig = Rig::at(60).await;
        rig.transport.answer_late(Duration::from_millis(300));
        log::hold_lines();
        for _ in 0..5 {
            rig.press("volume_down");
        }
        rig.run(10).await;
        let (reply, stopped) = oneshot::channel();
        let commands = rig.handle.commands.clone();
        assert!(commands.send((Command::Shutdown, reply)).await.is_ok());
        drop(stopped);
        if removed {
            rig.task.set_devices(Vec::new());
        }
        rig.run(2000).await;
        let steps = rig.steps();
        let lines = log::held_lines();
        let told = lines
            .iter()
            .any(|(level, line)| *level == log::Level::Warn && line.contains(": volume_down: "));
        assert!(
            rig.volume() == 55 || told,
            "removed: {removed}: {steps:?} {lines:?}"
        );
    }
}

/// Presses after a slider's lowering that waits for a device just switched on to say where its
/// volume is: the ones down go below that level, and none up goes above it, since it is written
/// after them.
#[tokio::test(start_paused = true)]
async fn presses_go_on_from_a_slider_level_that_waits_for_the_device() {
    for (keys, ends) in [
        (&["volume_down"; 3][..], 37),
        (&["volume_down"; 1], 39),
        (&["volume_down", "volume_up"], 40),
        (&["volume_up"; 2], 40),
    ] {
        for wait in [0, 20, 100] {
            let mut rig = Rig::on("freya2", FREYA_VOLUME, 63).await;
            rig.transport.answer_late(Duration::from_millis(300));
            turned(&rig.transport, FREYA_VOLUME, 50);
            let device = rig.transport.device();
            let on = device
                .lock()
                .map(|mut device| device.set_raw(FREYA_POWER, Value::Bool(true)));
            on.expect("the fake device");
            let power = |on| Message::status(FREYA_POWER, Value::Bool(on));
            rig.transport.push(&[power(false), power(true)]);
            rig.run(20).await;
            assert!(rig.handle.feed.borrow().unheard, "nothing says where it is");
            rig.slide(40);
            rig.run(wait).await;
            for key in keys {
                rig.press(key);
            }
            rig.run(5000).await;
            let steps = rig.steps();
            assert_eq!(rig.volume(), ends, "{keys:?} after {wait} ms: {steps:?}");
        }
    }
}

/// Presses down that wait for long, behind writes of other controls whose answers are lost, still
/// count for the press of another front end that takes their place.
#[tokio::test(start_paused = true)]
async fn presses_down_that_wait_for_long_are_not_forgotten() {
    for wait in [1000, 5500] {
        let mut rig = Rig::at(60).await;
        rig.transport.lose_answers(true);
        for input in ["1", "2", "3", "1", "2"] {
            drop(
                rig.handle
                    .writer
                    .submit(Origin::Socket, set_of("input", input), Mode::Ordered),
            );
        }
        for _ in 0..20 {
            rig.press("volume_down");
        }
        rig.run(wait).await;
        assert_eq!(rig.steps(), [60], "they wait");
        let writer = rig.handle.writer.clone();
        let pressed = writer.press(Origin::Web, "volume".into(), 61, 1, Mode::Latest);
        rig.run(15_000).await;
        assert!(pressed.await.is_ok());
        assert_eq!(rig.volume(), 41, "after {wait} ms: {:?}", rig.steps());
    }
}

/// A waited write of the control `key`.
fn set_of(key: &str, value: &str) -> Command {
    Command::Set {
        key: key.into(),
        value: value.into(),
        step: 1,
        no_wait: false,
    }
}

/// A draw of numbers that is the same on every run.
struct Draw(u64);

impl Draw {
    fn below(&mut self, below: u64) -> u64 {
        let next = self.0.wrapping_mul(6_364_136_223_846_793_005);
        self.0 = next.wrapping_add(1_442_695_040_888_963_407);
        (self.0 >> 33) % below
    }
}

/// What a sweep draws its orders from.
#[derive(Clone, Copy)]
struct Mix {
    /// How many orders.
    runs: u64,
    /// The loudest level asked for.
    top: u64,
    /// Whether another front end asks for levels and mutes, answers are lost, the knob is turned.
    others: bool,
    lossy: bool,
    knob: bool,
}

/// Presses, slider levels, another front end's levels, mutes, a turned knob and lost answers in
/// drawn orders: at rest the volume is no higher than the last level asked for and the presses
/// after it, it was never higher than anything asked for, and with one hand alone it is exactly
/// there.
async fn sweep(name: &str, mix: Mix) {
    for seed in 0..mix.runs {
        let mut draw = Draw(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15));
        let start = 25 + draw.below(mix.top - 25) as i64;
        let mut rig = Rig::at(start as u8).await;
        // What was written says it all, and looking each millisecond takes long.
        rig.watch.abort();
        let late = [5, 30, 100, 300, 900][draw.below(5) as usize];
        rig.transport.answer_late(Duration::from_millis(late));
        // The presses up since the last level: a knob turned meanwhile has them on top of it, and so has
        // that level where it was still on its way.
        let (mut bound, mut most, mut ups, mut last) = (start, start, 0, start);
        let mut story = vec![format!("at {start}, answers {late} ms")];
        let mut asked = Vec::new();
        for _ in 0..4 + draw.below(14) {
            let level = 25 + draw.below(mix.top - 25) as i64;
            let kind = draw.below(12);
            match kind {
                0..=3 => {
                    rig.press("volume_down");
                    bound = (bound - 1).max(0);
                    story.push("-".into());
                }
                4..=7 => {
                    rig.press("volume_up");
                    bound = (bound + 1).min(127);
                    ups += 1;
                    story.push("+".into());
                }
                8 => {
                    rig.slide(level);
                    (bound, ups) = (level, 0);
                    story.push(format!("slider {level}"));
                }
                9 if mix.others => {
                    asked.push(rig.elsewhere(level));
                    (bound, ups) = (level, 0);
                    story.push(format!("web {level}"));
                }
                10 if mix.others => {
                    let on = draw.below(2) == 0;
                    let body: &[u8] = if on { b"ON" } else { b"OFF" };
                    rig.task.message(&topic("mute/set"), body, false);
                    story.push(format!("mute {on}"));
                }
                10 if mix.lossy => {
                    let lost = draw.below(2) == 0;
                    rig.transport.lose_answers(lost);
                    story.push(format!("lost {lost}"));
                }
                11 if mix.knob => {
                    rig.turn(level as u8);
                    bound = level + ups;
                    story.push(format!("knob {level}"));
                }
                _ => {}
            }
            if matches!(kind, 8 | 9) {
                last = bound;
            }
            most = most.max(bound).max((last + ups).min(127));
            let gap = [0, 0, 3, 20, 80, 400][draw.below(6) as usize];
            rig.run(gap).await;
            story.push(format!("{gap} ms"));
        }
        rig.transport.lose_answers(false);
        rig.run(9000).await;
        let written = rig.transport.written().into_iter();
        let steps: Vec<i64> = written
            .filter(|(_, m)| m.id == VOLUME)
            .filter_map(|(_, m)| m.value.as_i64())
            .collect();
        let end = rig.volume();
        let said = format!("{name} seed {seed}: {}: {steps:?}", story.join(", "));
        assert!(
            steps.iter().all(|step| *step <= most),
            "above {most}: {said}"
        );
        assert!(end <= bound, "ends {end}, asked {bound}: {said}");
        let alone = !(mix.others || mix.lossy || mix.knob);
        assert!(!alone || end == bound, "ends {end}, asked {bound}: {said}");
    }
}

const MIX: Mix = Mix {
    runs: 80,
    top: 90,
    others: false,
    lossy: false,
    knob: false,
};

#[tokio::test(start_paused = true)]
async fn a_sweep_of_one_hands_orders_ends_where_they_say() {
    sweep("alone", MIX).await;
}

#[tokio::test(start_paused = true)]
async fn a_sweep_of_two_hands_orders_never_ends_above_what_was_asked() {
    let others = true;
    sweep("two hands", Mix { others, ..MIX }).await;
    sweep(
        "climbs",
        Mix {
            others,
            top: 126,
            ..MIX
        },
    )
    .await;
}

#[tokio::test(start_paused = true)]
async fn a_sweep_with_lost_answers_and_a_knob_never_ends_above_what_was_asked() {
    let (others, lossy, knob) = (true, true, true);
    sweep("lossy", Mix { lossy, ..MIX }).await;
    sweep(
        "knob",
        Mix {
            others,
            knob,
            ..MIX
        },
    )
    .await;
}
