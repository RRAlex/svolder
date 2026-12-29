// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! A device that walks its volume step by step, does not obey for a while after each report, and
//! answers no write of the level it holds: what every front end asks of it ends where it was asked
//! to, at once where it takes sound away, and is never answered with an error for being on its way.
//!
//! - `buttons`: presses of a button that names no level.
//! - `line`: what the writer's line does with a walk.
//! - `stories`: the same over orders of asks nobody thought of.

/// Who watches is told where a level was on its way to for as long as nothing more is heard of it, and
/// that it is over once it is.
#[tokio::test(start_paused = true)]
async fn a_walk_that_nothing_is_heard_of_is_told_until_it_is() {
    let rig = Rig::at(30, KARA).await;
    let mut events = rig.handle.events.subscribe();
    let told = rig.to(Way::Command, 80, 1);
    tokio::time::sleep(ms(1500)).await;
    rig.transport.lose_answers(true);
    assert_eq!(told.await.unwrap().on_way(), Some(80));
    tokio::time::sleep(ms(5000)).await;
    assert_eq!(rig.handle.feed.borrow().heads_to(VOLUME), Some(80));
    rig.transport.lose_answers(false);
    tokio::time::sleep(ms(20_000)).await;
    let mut last = Vec::new();
    while let Ok(event) = events.try_recv() {
        if let Event::Status { reading, .. } = event
            && reading.key.as_deref() == Some("volume")
        {
            last.push((reading.raw.as_i64(), reading.on_way.map(|on| on.raw)));
        }
    }
    let (over, on_way) = last.split_last().expect("some reports");
    assert!(on_way.iter().all(|(_, to)| *to == Some(80)), "{last:?}");
    assert_eq!(*over, (Some(80), None));
}

/// While a level climbs, who looks at it is told where the climb ends, between two of its steps too, and
/// that nothing is stepped from there. Once a mute ends the climb, who watches hears that the level goes
/// nowhere any more.
#[tokio::test(start_paused = true)]
async fn a_level_that_climbs_is_told_to_go_to_the_end_of_its_climb() {
    let rig = Rig::at(97, KARA).await;
    let mut events = rig.handle.events.subscribe();
    rig.to(Way::Assistant, 127, 1);
    tokio::time::sleep(ms(2000)).await;
    for _ in 0..30 {
        tokio::time::sleep(ms(50)).await;
        let key = "volume".to_string();
        let one = ask(&rig.handle, Command::Get { key }).await;
        let all = ask(&rig.handle, Command::State).await;
        let Response::Values { values, .. } = all else {
            panic!("{all:?}");
        };
        let all = values.into_iter();
        let mut all = all.filter(|value| value.key.as_deref() == Some("volume"));
        for value in [Some(one), all.next().map(Response::Value)] {
            let Some(Response::Value(value)) = value else {
                panic!("{value:?}");
            };
            let on = value.on_way.as_ref().expect("a climb");
            assert_eq!((on.raw, on.climbs), (127, true));
            assert_eq!(value.ends_at(), value.raw.as_i64());
        }
    }
    rig.set("mute", "on", 1, true);
    tokio::time::sleep(ms(5000)).await;
    let mut last = None;
    while let Ok(event) = events.try_recv() {
        if let Event::Status { reading, .. } = event
            && reading.key.as_deref() == Some("volume")
        {
            last = Some((reading.raw.as_i64(), reading.on_way.map(|on| on.raw)));
        }
    }
    assert_eq!(last, Some((Some(rig.level()), None)));
}

mod buttons;
mod gestures;
mod line;
mod plays;
mod stories;

use futures::future::BoxFuture;
use svolder_fake::FakeDevice;
use tokio::sync::oneshot;
use tokio::task::JoinHandle;
use tokio::time::Instant;

use super::*;
use crate::writer::{Glided, Mode, Origin, Outcome};

const VOLUME: FunctionId = FunctionId::one(6);
const MUTE: FunctionId = FunctionId::one(4);
const INPUT: FunctionId = FunctionId::one(2);

const fn ms(ms: u64) -> Duration {
    Duration::from_millis(ms)
}

/// A device under test: the link to it and its actor.
struct Rig {
    transport: Arc<svolder_ble::FakeTransport>,
    handle: DeviceHandle,
}

/// How a device takes its writes.
#[derive(Debug, Clone, Copy)]
struct Manner {
    profile: &'static str,
    /// The time of a step on the way to a level.
    walk: u64,
    /// How long after a report no write is heard.
    deaf: u64,
    /// Whether the reports on the way count for that.
    on_the_way: bool,
    /// How late every report comes.
    late: u64,
}

/// The Kara as its profile says it is, with a report 30 ms on its way.
const KARA: Manner = Manner {
    profile: "kara",
    walk: 300,
    deaf: 200,
    on_the_way: true,
    late: 30,
};

/// The same device where it hears every write.
const LISTENS: Manner = Manner { deaf: 0, ..KARA };

impl Rig {
    /// A device of `manner` that stands at `raw`, connected, with nothing in the air.
    async fn at(raw: u8, manner: Manner) -> Rig {
        Self::of(raw, manner, |device| device).await
    }

    /// The same, made otherwise by `make`.
    async fn of(raw: u8, manner: Manner, make: impl FnOnce(FakeDevice) -> FakeDevice) -> Rig {
        let registry = match manner.profile {
            "switched" => line::switched(),
            _ => Registry::builtin().expect("the built-in profiles load"),
        };
        let unit = "0102030405060708".parse().expect("a valid unit id");
        let profile = registry.get(manner.profile).expect("a profile");
        let code = Passphrase::from_text("1234").expect("four digits");
        let mut device = FakeDevice::from_profile(profile, unit, 3, code)
            .walk(ms(manner.walk))
            .deaf(ms(manner.deaf))
            .deaf_on_the_way(manner.on_the_way)
            .quiet_same(manner.walk > 0);
        device = make(device);
        device.set_raw(VOLUME, Value::U8(raw));
        let transport = Arc::new(svolder_ble::FakeTransport::from_device(device, unit));
        let shared = Arc::clone(&transport) as Arc<dyn Transport>;
        let scanner = scan_for(&shared);
        let handle = spawn(shared, Arc::new(registry), fake_config("1234"), scanner)
            .expect("the actor starts");
        let mut feed = handle.feed.clone();
        let up =
            feed.wait_for(|feed| feed.connected && feed.current(VOLUME) == Some(i64::from(raw)));
        tokio::time::timeout(ms(60_000), up)
            .await
            .expect("the link comes up in time")
            .expect("the actor runs");
        transport.answer_late(ms(manner.late));
        tokio::time::sleep(ms(6000)).await;
        Rig { transport, handle }
    }

    fn reads(&self, id: FunctionId) -> Option<Value> {
        let device = self.transport.device();
        let device = device.lock().unwrap();
        device.reading(id)
    }

    /// What the volume reads.
    fn reading(&self) -> i64 {
        let feed = self.handle.feed.borrow();
        feed.current(VOLUME).expect("a reading")
    }

    /// Where the volume of the device stands, whatever it has reported.
    fn level(&self) -> i64 {
        self.reads(VOLUME)
            .and_then(|value| value.as_i64())
            .expect("the device has a volume")
    }

    fn muted(&self) -> bool {
        self.reads(MUTE) == Some(Value::Bool(true))
    }

    /// The writes of `id` since `from`: how long after it, and the step.
    fn written(&self, id: FunctionId, from: Instant) -> Vec<(u128, i64)> {
        let writes = self.transport.written().into_iter();
        writes
            .filter(|(at, m)| m.id == id && *at >= from)
            .map(|(at, m)| {
                let raw = match m.value {
                    Value::Bool(on) => i64::from(on),
                    ref step => step.as_i64().expect("a step or a switch"),
                };
                (at.duration_since(from).as_millis(), raw)
            })
            .collect()
    }

    /// Ask for the level `raw` by `way`, worked out from `from`, as the hold `drag` of a bar.
    fn ask(&self, way: Way, raw: i64, from: i64, drag: u64) -> JoinHandle<Told> {
        let (writer, volume) = (&self.handle.writer, "volume".to_string());
        match way {
            Way::Bar | Way::Unnumbered => {
                let drag = (way == Way::Bar).then_some(drag);
                written(writer.set_from(Origin::Socket, volume, raw, from, drag))
            }
            Way::Dial => glided(writer.drag(Origin::Web, volume, raw, drag, Mode::Latest)),
            Way::Slider => glided(writer.glide(Origin::Mqtt, volume, raw, Mode::Latest)),
            Way::Assistant => glided(writer.glide(Origin::Mcp, volume, raw, Mode::Ordered)),
            Way::Command | Way::Unwaited => {
                self.set("volume", &raw.to_string(), 1, way == Way::Unwaited)
            }
        }
    }

    /// [`Rig::ask`] from where the volume ends, as a front end that has read all there is.
    fn to(&self, way: Way, raw: i64, drag: u64) -> JoinHandle<Told> {
        let from = self.handle.feed.borrow().level(VOLUME).expect("a reading");
        self.ask(way, raw, from, drag)
    }

    fn set(&self, key: &str, value: &str, step: i64, no_wait: bool) -> JoinHandle<Told> {
        let command = Command::Set {
            key: key.into(),
            value: value.into(),
            step,
            no_wait,
        };
        written(
            self.handle
                .writer
                .submit(Origin::Socket, command, Mode::Ordered),
        )
    }

    /// A press of `by` steps on the socket.
    fn step(&self, by: i64, no_wait: bool) -> JoinHandle<Told> {
        let way = if by > 0 { "up" } else { "down" };
        self.set("volume", way, by.abs(), no_wait)
    }

    /// A press of `by` steps on a page that shows `from`.
    fn press(&self, from: i64, by: i64) -> JoinHandle<Told> {
        let volume = "volume".to_string();
        let to = from + by;
        glided(
            self.handle
                .writer
                .press(Origin::Web, volume, to, by, Mode::Latest),
        )
    }

    /// The highest level of the device over `span`.
    async fn loudest(&self, span: Duration) -> i64 {
        let end = Instant::now() + span;
        let mut loudest = self.level();
        while Instant::now() < end {
            tokio::time::sleep(ms(5)).await;
            loudest = loudest.max(self.level());
        }
        loudest
    }
}

/// The ways a front end asks for a level.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Way {
    /// The terminal's bar, which numbers its holds.
    Bar,
    /// A terminal of before that.
    Unnumbered,
    /// The page's dial.
    Dial,
    /// Home Assistant's slider.
    Slider,
    /// An assistant's tool.
    Assistant,
    /// `svolder set`.
    Command,
    /// `svolder set --no-wait`.
    Unwaited,
}

const WAYS: [Way; 7] = [
    Way::Bar,
    Way::Unnumbered,
    Way::Dial,
    Way::Slider,
    Way::Assistant,
    Way::Command,
    Way::Unwaited,
];

/// How an ask ended, and after how long.
#[derive(Debug)]
struct Told {
    how: How,
    after: Duration,
}

#[derive(Debug)]
enum How {
    Answer(Box<Response>),
    /// A climb goes on, or a newer ask took its place.
    Else,
}

impl Told {
    fn answer(&self) -> Option<&Response> {
        match &self.how {
            How::Answer(answer) => Some(answer),
            How::Else => None,
        }
    }

    /// Whether the ask was answered as one that went wrong.
    fn failed(&self) -> bool {
        matches!(self.answer(), Some(Response::Error { .. }))
    }

    /// Whether the answer says that the level stands at `raw`.
    fn holds(&self, raw: i64) -> bool {
        let answer = self.answer().filter(|_| self.on_way().is_none());
        matches!(answer, Some(Response::Value(value)) if value.raw.as_i64() == Some(raw))
    }

    /// Where the answer says that the level is on its way to.
    fn on_way(&self) -> Option<i64> {
        match self.answer()? {
            Response::Value(value) => Some(value.on_way.as_ref()?.raw),
            _ => None,
        }
    }

    /// Where the answer says that the level ends.
    fn ends(&self) -> Option<i64> {
        match self.answer()? {
            Response::Value(value) => self.on_way().or(value.raw.as_i64()),
            _ => None,
        }
    }
}

fn timed(answer: BoxFuture<'static, How>) -> JoinHandle<Told> {
    let asked = Instant::now();
    tokio::spawn(async move {
        let how = answer.await;
        Told {
            how,
            after: asked.elapsed(),
        }
    })
}

fn written(answer: oneshot::Receiver<Outcome>) -> JoinHandle<Told> {
    timed(Box::pin(async move {
        match answer.await.expect("an answer") {
            Outcome::Done(answer) => How::Answer(Box::new(answer)),
            Outcome::Superseded => How::Else,
            Outcome::Cancelled(why) => panic!("cancelled: {why}"),
        }
    }))
}

fn glided(answer: oneshot::Receiver<Glided>) -> JoinHandle<Told> {
    timed(Box::pin(async move {
        match answer.await.expect("an answer") {
            Glided::Landed(answer) | Glided::Refused(answer) => How::Answer(Box::new(answer)),
            _ => How::Else,
        }
    }))
}

/// Whichever hand asked first and whichever asks next, on a device that hears every write and on one
/// that is deaf after each report: a lower level asked for on the way up is where the volume ends,
/// one it has yet to pass as well as one it has passed. Where the device did not hear it, a step past it
/// says so.
#[tokio::test(start_paused = true)]
async fn a_lower_level_asked_for_on_the_way_is_where_the_volume_ends() {
    for (nth, first) in WAYS.into_iter().enumerate() {
        for (mth, second) in WAYS.into_iter().enumerate() {
            let manner = [KARA, LISTENS][(nth + mth) % 2];
            let after = [100, 1000, 3000][(nth * 2 + mth) % 3];
            for to in [60, 20] {
                let case = format!("{first:?} to 80, {second:?} to {to} after {after}, {manner:?}");
                let rig = Rig::at(30, manner).await;
                let one = rig.to(first, 80, 1);
                tokio::time::sleep(ms(after)).await;
                let passed = rig.level();
                let two = rig.ask(second, to, passed, 2);
                let loudest = rig.loudest(ms(20_000)).await;
                assert_eq!(rig.level(), to, "{case}");
                assert!(loudest <= (to + 1).max(passed + 4), "{case}: {loudest}");
                for told in [one.await.unwrap(), two.await.unwrap()] {
                    assert!(!told.failed(), "{case}: {told:?}");
                }
            }
        }
    }
}

/// A mute, and a level below the one the device is at, go out as they are asked for, whoever waits
/// for the walk; and a device that did not hear them hears them within a second and a half.
#[tokio::test(start_paused = true)]
async fn what_takes_sound_away_goes_out_at_once_in_the_middle_of_a_walk() {
    for manner in [KARA, LISTENS] {
        for first in WAYS {
            for after in [100, 1000, 3000] {
                let case = format!("{first:?} after {after}, {manner:?}");
                let rig = Rig::at(30, manner).await;
                let one = rig.to(first, 80, 1);
                tokio::time::sleep(ms(after)).await;
                let asked = Instant::now();
                let mute = rig.set("mute", "on", 1, false);
                let lower = rig.to(Way::Command, 20, 0);
                let passed = rig.level();
                let loudest = rig.loudest(ms(1500)).await;
                assert_eq!(rig.written(MUTE, asked)[0], (0, 1), "{case}");
                // One write after another.
                assert_eq!(rig.written(VOLUME, asked)[0], (20, 20), "{case}");
                assert!(rig.muted(), "{case}");
                assert!(loudest <= passed + 3, "{case}: {loudest} from {passed}");
                assert!(rig.level() < passed.max(21), "{case}: {}", rig.level());
                for told in [
                    one.await.unwrap(),
                    mute.await.unwrap(),
                    lower.await.unwrap(),
                ] {
                    assert!(!told.failed(), "{case}: {told:?}");
                }
                tokio::time::sleep(ms(20_000)).await;
                assert_eq!((rig.level(), rig.muted()), (20, true), "{case}");
            }
        }
    }
}

/// Who waits for a write that takes its time hears of it as soon as the device moves: where it goes,
/// and that is no error, however long the way.
#[tokio::test(start_paused = true)]
async fn a_level_on_its_way_is_answered_as_one() {
    for (from, to) in [(30, 80), (80, 30)] {
        for way in [Way::Dial, Way::Slider, Way::Assistant, Way::Command] {
            let rig = Rig::at(from, KARA).await;
            let told = rig.to(way, to, 1).await.unwrap();
            assert_eq!(told.on_way(), Some(to), "{way:?} from {from}: {told:?}");
            assert!(told.after < ms(500), "{way:?} from {from}: {told:?}");
            let feed = rig.handle.feed.borrow().clone();
            assert_eq!(feed.level(VOLUME), Some(to));
            assert_eq!(feed.current(VOLUME), Some(rig.level()));
            tokio::time::sleep(ms(20_000)).await;
            let feed = rig.handle.feed.borrow().clone();
            assert_eq!(feed.current(VOLUME), Some(to));
            assert!(feed.on_way(VOLUME).is_none(), "{way:?} from {from}");
        }
    }
}

/// A key held down repeats faster than the device walks. The volume follows it, and stops within two
/// steps of its release: from the terminal, and from commands bound to a key, waited for or not.
#[tokio::test(start_paused = true)]
async fn a_held_key_is_followed_no_further_than_two_steps() {
    for manner in [KARA, LISTENS] {
        for a_second in [20, 25, 30, 33] {
            for (by, no_wait) in [(1, true), (1, false), (3, true)] {
                let rig = Rig::at(50, manner).await;
                let mut told = vec![rig.step(by, no_wait)];
                tokio::time::sleep(ms(400)).await;
                for _ in 0..5 * a_second / 2 {
                    told.push(rig.step(by, no_wait));
                    tokio::time::sleep(ms(1000 / a_second)).await;
                }
                let released = rig.level();
                let loudest = rig.loudest(ms(30_000)).await;
                let case = format!("{by} at {a_second} a second, {no_wait}, {manner:?}");
                assert!(released > 54, "{case}: {released}");
                assert!(
                    loudest <= released + 2 * by,
                    "{case}: {loudest} from {released}"
                );
                assert_eq!(rig.level(), loudest, "{case}");
                for told in told {
                    assert!(!told.await.unwrap().failed(), "{case}");
                }
            }
        }
    }
}

/// Presses while the device walks go on from where it ends, so that all of them count, the ones up,
/// the ones down, from a terminal or a page.
#[tokio::test(start_paused = true)]
async fn every_press_on_the_way_counts() {
    for manner in [KARA, LISTENS] {
        for by in [1, -1, 5] {
            for gap in [100, 200, 1000] {
                for way in 0..3 {
                    let rig = Rig::at(50, manner).await;
                    let mut told = Vec::new();
                    for nth in 0..8 {
                        told.push(match way {
                            0 => rig.press(50 + nth * by, by),
                            _ => rig.step(by, way == 1),
                        });
                        tokio::time::sleep(ms(gap)).await;
                    }
                    let loudest = rig.loudest(ms(20_000)).await;
                    let case = format!("{by} every {gap}, {way}, {manner:?}");
                    assert_eq!(rig.level(), 50 + 8 * by, "{case}");
                    assert!(loudest <= 50.max(50 + 8 * by), "{case}: {loudest}");
                    for told in told {
                        assert!(!told.await.unwrap().failed(), "{case}");
                    }
                }
            }
        }
    }
}

/// Above three quarters of the range the volume climbs to the end, a step at a time, each written
/// once the device is at the one before it.
#[tokio::test(start_paused = true)]
async fn a_climb_waits_for_every_step_of_the_walk() {
    for manner in [KARA, LISTENS] {
        for from in [60, 95, 100] {
            for way in [Way::Dial, Way::Slider, Way::Assistant] {
                let case = format!("{way:?} from {from}, {manner:?}");
                let rig = Rig::at(from, manner).await;
                let asked = Instant::now();
                let told = rig.to(way, 115, 1);
                let mut stood = i64::from(from);
                for _ in 0..40_000 / 5 {
                    tokio::time::sleep(ms(5)).await;
                    let level = rig.level();
                    assert!(level <= stood + 1, "{case}");
                    stood = level;
                }
                assert_eq!(stood, 115, "{case}");
                let steps = rig.written(VOLUME, asked);
                let steps: Vec<i64> = steps.into_iter().map(|(_, raw)| raw).collect();
                let first = i64::from(from).max(94) + 1;
                assert_eq!(steps, (first..=115).collect::<Vec<_>>(), "{case}");
                assert!(!told.await.unwrap().failed(), "{case}");
            }
        }
    }
}

/// A level the device holds is written, for its reading may be old; it answers nothing, and holds up
/// neither the one who asked nor the mute after it.
#[tokio::test(start_paused = true)]
async fn a_level_the_device_holds_holds_nothing_up() {
    for way in WAYS {
        let rig = Rig::at(50, KARA).await;
        let asked = Instant::now();
        let told = rig.to(way, 50, 1);
        tokio::time::sleep(ms(50)).await;
        let mute = rig.set("mute", "on", 1, false);
        tokio::time::sleep(ms(50)).await;
        assert_eq!(rig.written(VOLUME, asked), [(0, 50)], "{way:?}");
        assert_eq!(rig.written(MUTE, asked), [(50, 1)], "{way:?}");
        assert!(rig.muted(), "{way:?}");
        let told = told.await.unwrap();
        assert!(!told.failed() && told.after < ms(50), "{way:?}: {told:?}");
        assert!(!mute.await.unwrap().failed(), "{way:?}");
    }
}

/// A level asked for just after a report, when the device does not obey, is there in the end, a
/// louder one and a quieter one.
#[tokio::test(start_paused = true)]
async fn a_level_asked_for_in_the_deaf_time_is_not_lost() {
    for way in WAYS {
        for to in [60, 40] {
            for gap in [40, 150] {
                let rig = Rig::at(49, KARA).await;
                rig.to(Way::Unwaited, 50, 0);
                tokio::time::sleep(ms(300 + gap)).await;
                let told = rig.to(way, to, 1);
                let loudest = rig.loudest(ms(8000)).await;
                let case = format!("{way:?} to {to}, {gap} ms after the report");
                assert_eq!((rig.level(), loudest), (to, to.max(50)), "{case}");
                assert!(!told.await.unwrap().failed(), "{case}");
            }
        }
    }
}

/// The knob takes a walk over: no step after it goes on from where the walk went, and a climb ends.
#[tokio::test(start_paused = true)]
async fn the_knob_takes_a_walk_over() {
    for (to, first) in [80, 115]
        .into_iter()
        .flat_map(|to| WAYS.map(|way| (to, way)))
    {
        let rig = Rig::at(60, KARA).await;
        rig.to(first, to, 1);
        tokio::time::sleep(ms(2000)).await;
        rig.transport.turn(VOLUME, 30);
        tokio::time::sleep(ms(500)).await;
        let case = format!("{first:?} to {to}");
        assert_eq!(rig.level(), 30, "{case}");
        assert_eq!(
            rig.handle.feed.borrow().level(VOLUME),
            Some(30),
            "{case}: nothing is on its way"
        );
        for way in 0..2 {
            let told = match way {
                0 => rig.step(1, true),
                _ => rig.press(31, 1),
            };
            assert!(!told.await.unwrap().failed(), "{case}");
            tokio::time::sleep(ms(1500)).await;
        }
        assert_eq!(rig.loudest(ms(10_000)).await, 32, "{case}");
    }
}

/// The knob is turned to a level between where the volume is and where it goes, while a press waits: that
/// press and the next go on from the knob.
#[tokio::test(start_paused = true)]
async fn presses_go_on_from_the_knob_and_not_from_where_the_walk_went() {
    for page in [true, false] {
        for at in (0..300).step_by(25) {
            let rig = Rig::at(71, KARA).await;
            rig.to(Way::Unwaited, 92, 1);
            tokio::time::sleep(ms(400)).await;
            let first = rig.step(1, true);
            tokio::time::sleep(ms(100 + at)).await;
            rig.transport.turn(VOLUME, 83);
            tokio::time::sleep(ms(150)).await;
            let second = match page {
                true => rig.press(84, 1),
                false => rig.step(1, true),
            };
            assert_eq!(rig.loudest(ms(10_000)).await, 85, "{page} {at}");
            for told in [first, second] {
                assert!(!told.await.unwrap().failed(), "{page} {at}");
            }
        }
    }
}

/// A scene asks for a level only where the device is not there: one it only passes on its way to
/// another is asked for.
#[tokio::test(start_paused = true)]
async fn a_scene_does_not_take_a_level_passed_for_one_held() {
    let rig = Rig::at(50, KARA).await;
    rig.to(Way::Unwaited, 80, 0);
    tokio::time::sleep(ms(3100)).await;
    let passed = rig.level();
    let asked = Instant::now();
    let writer = &rig.handle.writer;
    let told = written(writer.set_if_needed(Origin::Socket, "volume".into(), passed));
    let loudest = rig.loudest(ms(10_000)).await;
    assert_eq!(rig.level(), passed);
    assert!(loudest <= passed + 3, "{loudest} from {passed}");
    assert_eq!(rig.written(VOLUME, asked)[0], (0, passed));
    assert!(!told.await.unwrap().failed());
}

/// A bar that shows a level the volume has yet to reach asks for less than where that goes: a lowering,
/// which counts wherever the bar was, and is where the volume ends, a step past it at most. A raise from
/// there is not written, and is answered with where the volume goes.
#[tokio::test(start_paused = true)]
async fn a_bar_that_is_ahead_of_the_walk_lowers_and_does_not_raise() {
    let rig = Rig::at(30, KARA).await;
    rig.to(Way::Unwaited, 80, 0);
    tokio::time::sleep(ms(3000)).await;
    let raise = rig.ask(Way::Unnumbered, 90, 50, 0).await.unwrap();
    assert_eq!(raise.on_way(), Some(80), "{raise:?}");
    rig.ask(Way::Unnumbered, 60, 50, 0);
    let loudest = rig.loudest(ms(20_000)).await;
    assert_eq!(rig.level(), 60);
    assert!(loudest <= 61, "{loudest}");
}

/// A hand that holds the dial keeps hold of the volume while that walks to where the hand points, and
/// takes hold of it below where the walk of another front end ends, but not above.
#[tokio::test(start_paused = true)]
async fn a_hold_of_the_dial_outlasts_the_walk() {
    let rig = Rig::at(30, KARA).await;
    for to in [60, 75, 70] {
        rig.to(Way::Dial, to, 7);
        tokio::time::sleep(ms(2000)).await;
    }
    tokio::time::sleep(ms(20_000)).await;
    assert_eq!(rig.level(), 70);
    for (at, to, ends) in [(85, 82, 82), (95, 93, 90)] {
        let rig = Rig::at(70, KARA).await;
        rig.to(Way::Slider, 90, 0);
        tokio::time::sleep(ms(1500)).await;
        rig.handle.writer.hold("volume".into(), at, 8);
        rig.to(Way::Dial, to, 8);
        tokio::time::sleep(ms(20_000)).await;
        assert_eq!(rig.level(), ends, "taken hold of at {at}");
    }
}

/// A press that waits and is counted again from where the knob goes meanwhile is answered once the
/// device has done that step.
#[tokio::test(start_paused = true)]
async fn a_press_counted_again_is_answered_with_its_own_step() {
    let rig = Rig::at(50, KARA).await;
    rig.transport.turn(VOLUME, 55);
    tokio::time::sleep(ms(40)).await;
    let told = rig.step(1, false);
    tokio::time::sleep(ms(60)).await;
    rig.transport.turn(VOLUME, 53);
    let told = told.await.unwrap();
    let Some(Response::Value(value)) = told.answer() else {
        panic!("{told:?}");
    };
    assert_eq!((value.raw.as_i64(), told.on_way()), (Some(54), None));
    assert_eq!(rig.level(), 54);
}

/// Two levels asked for one after the other in the middle of a way up, the later one a little higher:
/// that one is answered once the volume has turned round, though a report that came late makes it take
/// long to get back below where it was as the level was asked for.
#[tokio::test(start_paused = true)]
async fn a_level_is_answered_once_the_walk_has_turned_round() {
    for late in (30..200).step_by(20) {
        for at in (0..300).step_by(25) {
            let rig = Rig::at(40, Manner { late, ..KARA }).await;
            rig.to(Way::Unwaited, 80, 0);
            tokio::time::sleep(ms(1400 + at)).await;
            rig.transport.answer_later_once(ms(450));
            tokio::time::sleep(ms(550)).await;
            let first = rig.to(Way::Dial, 36, 0);
            tokio::time::sleep(ms(55)).await;
            let told = [first, rig.to(Way::Command, 37, 0)];
            tokio::time::sleep(ms(20_000)).await;
            assert_eq!(rig.level(), 37);
            for told in told {
                let told = told.await.unwrap();
                assert!(!told.failed(), "{late} ms late, at {at}: {told:?}");
            }
        }
    }
}

/// Who waits for a write is told that the link was lost before the device answered.
#[tokio::test(start_paused = true)]
async fn a_write_the_link_was_lost_under_is_told_so() {
    let rig = Rig::at(30, KARA).await;
    let told = rig.to(Way::Command, 80, 0);
    tokio::time::sleep(ms(10)).await;
    rig.transport.sever();
    let told = told.await.unwrap();
    let Some(Response::Error { message, .. }) = told.answer() else {
        panic!("{told:?}");
    };
    assert!(message.contains("link closed"), "{message}");
    assert!(told.after < ms(1000), "{told:?}");
}
