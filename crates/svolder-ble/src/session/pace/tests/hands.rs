// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! A hand on the knob while no report comes through: a lowering that the device may never have heard is
//! written again only from above, so it never raises the volume over that hand.

use super::strays::{Far, TRIPS, code, loudest, reads, settled};
use super::*;

/// Turn the knob to `raw`, or switch the mute on the remote, with the report of it lost.
fn unheard(transport: &FakeTransport, id: FunctionId, raw: i64) {
    let device = transport.device();
    let now = Instant::now().into_std();
    device.lock().unwrap().turn(id, raw, now);
}

/// What was asked of svolder, a hand after it with no report coming through, and what is reported first
/// once they do: the hand's level is where the volume ends.
struct Turn {
    /// The level the volume is sent up to first, and for how long that is heard and then not.
    up: Option<(u8, u64, u64)>,
    /// The level asked for next, and how long after that the hand turns the knob, and to what.
    to: u8,
    apart: u64,
    hand: i64,
    /// How long after that reports come through again.
    again: u64,
    /// How long after that something else happens on the device.
    later: u64,
}

impl Turn {
    /// The device, and the session, as reports come through again.
    async fn told(&self, trip: u64) -> (Arc<FakeTransport>, Session) {
        let transport = Far::trip(trip).at(60);
        let mut session = settled(&transport).await;
        if let Some((up, heard, lost)) = self.up {
            session.set_no_wait(volume(up)).await.unwrap();
            listen(&mut session, heard).await;
            transport.lose_answers(true);
            listen(&mut session, lost).await;
        }
        transport.lose_answers(true);
        session.set_no_wait(volume(self.to)).await.unwrap();
        listen(&mut session, self.apart).await;
        unheard(&transport, VOLUME, self.hand);
        listen(&mut session, self.again).await;
        transport.lose_answers(false);
        listen(&mut session, self.later).await;
        (transport, session)
    }
}

fn none_wrong(wrong: &[String]) {
    let some = &wrong[..wrong.len().min(12)];
    assert!(wrong.is_empty(), "{} wrong: {some:#?}", wrong.len());
}

/// Where the volume was on its way up as reports were lost, and a hand has turned it below the level
/// asked for last, a step up by that hand is no way up that is still on.
#[tokio::test(start_paused = true)]
async fn a_step_up_after_a_hand_nobody_heard_raises_nothing() {
    let mut wrong = Vec::new();
    for trip in TRIPS {
        for (to, apart, again) in [
            (40, 3000, 1000),
            (80, 3000, 200),
            (80, 3000, 2000),
            (40, 400, 200),
            (40, 850, 200),
            (80, 700, 600),
        ] {
            for later in (100..2800).step_by(300) {
                for steps in [1, 3] {
                    let turn = Turn {
                        up: Some((90, 600, 1300)),
                        to,
                        apart,
                        hand: 30,
                        again,
                        later,
                    };
                    let (transport, mut session) = turn.told(trip).await;
                    let mut most = 0;
                    for step in 1..=steps {
                        transport.turn(VOLUME, 30 + step);
                        most = most.max(loudest(&mut session, &transport, 200).await - step);
                    }
                    most = most.max(loudest(&mut session, &transport, 20_000).await - steps);
                    if most > 30 {
                        wrong.push(format!(
                            "{trip} ms, {to}, 30 after {apart}, heard {again} later, up {steps} {later} after that: {most}"
                        ));
                    }
                }
            }
        }
    }
    none_wrong(&wrong);
}

/// A report of another function says nothing of the level: where a hand has turned that below the level
/// asked for last, it is asked where it is, and nothing is written.
#[tokio::test(start_paused = true)]
async fn a_report_of_another_function_writes_no_level_again() {
    let mut wrong = Vec::new();
    for trip in TRIPS {
        for (apart, again) in [
            (173, 430),
            (350, 250),
            (540, 60),
            (700, 1200),
            (2900, 200),
            (2900, 2000),
            (2900, 5000),
        ] {
            for later in [10, 100, 500, 1500] {
                for (id, raw) in [(MUTE, 1), (MUTE, 0), (INPUT, 2)] {
                    let turn = Turn {
                        up: None,
                        to: 40,
                        apart,
                        hand: 20,
                        again,
                        later,
                    };
                    let (transport, mut session) = turn.told(trip).await;
                    transport.turn(id, raw);
                    let most = loudest(&mut session, &transport, 20_000).await;
                    if most > 20 {
                        wrong.push(format!(
                            "{trip} ms, 20 after {apart}, heard {again} later, {id:?} {later} after that: {most}"
                        ));
                    }
                }
            }
        }
    }
    none_wrong(&wrong);
}

/// The volume may be on its way up through the level asked for last, which the device ignored: however
/// long reports are lost, and however often, that is where it ends.
#[tokio::test(start_paused = true)]
async fn a_lowering_waits_while_the_volume_goes_up_to_it() {
    let mut wrong = Vec::new();
    for trip in TRIPS {
        for at in (0..300).step_by(60) {
            for (lost, heard) in [
                (vec![1000], 900),
                (vec![2500], 900),
                (vec![6000], 900),
                (vec![9500], 900),
                (vec![6000, 6000], 900),
                (vec![3000, 9000], 400),
                (vec![1200, 1200, 1200, 1200, 1200], 700),
            ] {
                let transport = Far::trip(trip).at(20);
                let mut session = settled(&transport).await;
                session.set_no_wait(volume(100)).await.unwrap();
                listen(&mut session, 800 + at).await;
                session.set_no_wait(volume(85)).await.unwrap();
                listen(&mut session, 100).await;
                for lost in &lost {
                    transport.lose_answers(true);
                    listen(&mut session, *lost).await;
                    transport.lose_answers(false);
                    listen(&mut session, heard).await;
                }
                let most = loudest(&mut session, &transport, 40_000).await;
                let ends = level(&transport);
                if ends != 85 || most > 92 {
                    wrong.push(format!(
                        "{trip} ms, {at}, {lost:?} with {heard} between: {most}, at {ends}"
                    ));
                }
            }
        }
    }
    none_wrong(&wrong);
}

/// A lowering that went out in the quiet after a report, of whatever function, goes out once more as
/// that is over: the device lands on it though it says nothing more for a long time.
#[tokio::test(start_paused = true)]
async fn a_lowering_in_a_quiet_goes_out_once_more_at_its_end() {
    for trip in TRIPS {
        for (id, raw) in [(MUTE, 1), (INPUT, 2), (VOLUME, 63)] {
            for after in (0..200).step_by(20) {
                let transport = Far::trip(trip).at(60);
                let mut session = settled(&transport).await;
                transport.turn(id, raw);
                listen(&mut session, trip / 2 + 5 + after).await;
                transport.lose_answers(true);
                let asked = Instant::now();
                session.set_no_wait(volume(40)).await.unwrap();
                listen(&mut session, 9000).await;
                let case = format!("{trip} ms, {id:?}, {after} after its report");
                let writes = written(&transport, VOLUME, asked);
                assert!(
                    matches!(writes[..], [(0, 40), (40..=260, 40)]),
                    "{case}: {writes:?}"
                );
                assert_eq!(level(&transport), 40, "{case}");
            }
        }
    }
}

/// A mute that nobody heard of is not written again once an unmute was asked for after it.
#[tokio::test(start_paused = true)]
async fn a_lost_mute_does_not_undo_an_unmute_after_it() {
    for trip in TRIPS {
        for apart in [20, 150, 400, 1000, 2600, 6000] {
            for again in [10, 300, 1500, 4000] {
                let transport = Far::trip(trip).at(40);
                let mut session = settled(&transport).await;
                transport.lose_answers(true);
                let asked = Instant::now();
                session.set_no_wait(mute(true)).await.unwrap();
                listen(&mut session, apart).await;
                session.set_no_wait(mute(false)).await.unwrap();
                listen(&mut session, again).await;
                transport.lose_answers(false);
                transport.turn(INPUT, 2);
                listen(&mut session, 15_000).await;
                let writes = written(&transport, MUTE, asked);
                let case = format!("{trip} ms, {apart} and {again}: {writes:?}");
                assert!(matches!(writes[..], [.., (_, 0)]), "{case}");
            }
        }
    }
}

/// How a front end asks for `by` more: from where the level goes on from, or as a page that names the
/// level it showed before.
async fn plus(session: &mut Session, by: i64, shown: Option<i64>) {
    let reading = reads(session);
    let on = session.heading(VOLUME);
    let from = on.map_or(reading, |on| on.goes_on_from(reading));
    press(session, shown.unwrap_or(from), by).await;
}

/// After some lost reports nobody knows whether the volume goes on down or a hand has it: a press up
/// counts from the lower of the two, while they are lost and once they come again.
#[tokio::test(start_paused = true)]
async fn a_press_up_after_a_gap_counts_from_the_lower_level() {
    let mut wrong = Vec::new();
    for trip in TRIPS {
        for heard in (300..900).step_by(100) {
            for lost in [0, 400, 700, 1000, 1600, 2600, 6000] {
                for later in [-1, 20, 300, 700, 1500] {
                    let transport = Far::trip(trip).at(77);
                    let mut session = settled(&transport).await;
                    session.set_no_wait(volume(2)).await.unwrap();
                    listen(&mut session, heard).await;
                    transport.lose_answers(true);
                    listen(&mut session, lost).await;
                    if let Ok(later) = u64::try_from(later) {
                        transport.lose_answers(false);
                        listen(&mut session, later).await;
                    }
                    let shown = (later == 300).then(|| reads(&session));
                    plus(&mut session, 3, shown).await;
                    transport.lose_answers(false);
                    listen(&mut session, 40_000).await;
                    let ends = level(&transport);
                    if ends > 5 {
                        wrong.push(format!(
                            "{trip} ms, heard {heard}, lost {lost}, {later} after: at {ends}"
                        ));
                    }
                }
            }
        }
    }
    none_wrong(&wrong);
}

/// The same on the way up: a hand that nobody heard may have the volume, and a press up asks for a step
/// more than that.
#[tokio::test(start_paused = true)]
async fn a_press_up_after_a_gap_counts_from_a_hand() {
    let mut wrong = Vec::new();
    for trip in TRIPS {
        for lost in [1300, 2600, 6000] {
            for later in [20, 300, 900, 1500, 3000] {
                for shown in [None, Some(90)] {
                    let transport = Far::trip(trip).at(60);
                    let mut session = settled(&transport).await;
                    session.set_no_wait(volume(90)).await.unwrap();
                    listen(&mut session, 1000).await;
                    transport.lose_answers(true);
                    listen(&mut session, lost).await;
                    unheard(&transport, VOLUME, 30);
                    listen(&mut session, 100).await;
                    transport.lose_answers(false);
                    transport.turn(VOLUME, 31);
                    listen(&mut session, trip + later).await;
                    plus(&mut session, 1, shown).await;
                    let most = loudest(&mut session, &transport, 40_000).await;
                    if most > 32 {
                        wrong.push(format!(
                            "{trip} ms, lost {lost}, {later} after, {shown:?}: {most}"
                        ));
                    }
                }
            }
        }
    }
    none_wrong(&wrong);
}

/// A raise that waits for the end of a walk does not go out while nothing is heard, nor over a hand
/// that turned the volume meanwhile; where the walk is seen to go on, it goes out at its end.
#[tokio::test(start_paused = true)]
async fn a_raise_that_waits_goes_out_over_no_hand_nobody_heard() {
    let mut wrong = Vec::new();
    for trip in TRIPS {
        for (heard, raise) in [(250, 200), (250, 1400), (800, 200), (800, 1900)] {
            for lost in [1150, 3150, 7000] {
                for hand in [None, Some(20), Some(58)] {
                    for later in [10, 400, 1200] {
                        let transport = Far::trip(trip).at(60);
                        let mut session = settled(&transport).await;
                        session.set_no_wait(volume(40)).await.unwrap();
                        let began = Instant::now();
                        let until = |at: u64| (began + ms(at) - Instant::now()).as_millis() as u64;
                        if raise < heard {
                            listen(&mut session, raise).await;
                            session.set_no_wait(volume(80)).await.unwrap();
                        }
                        listen(&mut session, until(heard)).await;
                        transport.lose_answers(true);
                        listen(&mut session, until(heard + 650)).await;
                        if let Some(hand) = hand {
                            unheard(&transport, VOLUME, hand);
                        }
                        if raise > heard {
                            listen(&mut session, until(raise)).await;
                            session.set_no_wait(volume(80)).await.unwrap();
                        }
                        let asked = Instant::now();
                        listen(&mut session, lost).await;
                        let blind = written(&transport, VOLUME, asked);
                        transport.lose_answers(false);
                        listen(&mut session, later).await;
                        if let Some(hand) = hand {
                            transport.turn(VOLUME, hand - 1);
                        }
                        let most = loudest(&mut session, &transport, 60_000).await;
                        let ends = level(&transport);
                        let over = hand.is_some_and(|hand| most > hand);
                        let undone = hand.is_none() && ![40, 80].contains(&ends);
                        if over || undone || blind.iter().any(|(_, raw)| *raw == 80) {
                            wrong.push(format!(
                                "{trip} ms, heard {heard}, 80 at {raise}, lost {lost} more, {hand:?}, {later}: {most}, at {ends}, blind {blind:?}"
                            ));
                        }
                    }
                }
            }
        }
    }
    none_wrong(&wrong);
}

/// An unmute that waits for a lowering does not go out before the volume is heard of.
#[tokio::test(start_paused = true)]
async fn an_unmute_that_waits_is_not_written_in_silence() {
    for trip in TRIPS {
        for lost in [2600, 6000] {
            let transport = Far::trip(trip).at(60);
            let mut session = settled(&transport).await;
            session.set_no_wait(mute(true)).await.unwrap();
            listen(&mut session, 2000).await;
            transport.lose_answers(true);
            session.set_no_wait(volume(20)).await.unwrap();
            listen(&mut session, 20).await;
            let asked = Instant::now();
            session.set_no_wait(mute(false)).await.unwrap();
            listen(&mut session, lost).await;
            let case = format!("{trip} ms, {lost}");
            assert_eq!(written(&transport, MUTE, asked), [], "{case}");
            transport.lose_answers(false);
            listen(&mut session, 40_000).await;
            assert_eq!(level(&transport), 20, "{case}");
        }
    }
}

/// Neither a press nor a louder level that waits for the end of a way up is kept, or counted again,
/// where a hand has the volume after a gap, also where the knob had just gone up some steps.
#[tokio::test(start_paused = true)]
async fn what_waits_is_dropped_where_a_hand_has_the_volume_after_a_gap() {
    let mut wrong = Vec::new();
    for trip in TRIPS {
        for presses in [false, true] {
            for (heard, lost) in [(20, 1500), (400, 1300), (400, 4000), (1000, 8000)] {
                for hand in [10, 20] {
                    let transport = Far::trip(trip).at(60);
                    let mut session = settled(&transport).await;
                    transport.turn(VOLUME, 61);
                    listen(&mut session, 350).await;
                    transport.turn(VOLUME, 62);
                    listen(&mut session, 350).await;
                    session.set_no_wait(volume(75)).await.unwrap();
                    listen(&mut session, 20).await;
                    match presses {
                        true => press(&mut session, 75, 3).await,
                        false => session.set_no_wait(volume(80)).await.unwrap(),
                    }
                    listen(&mut session, heard).await;
                    transport.lose_answers(true);
                    listen(&mut session, lost).await;
                    unheard(&transport, VOLUME, hand);
                    listen(&mut session, 100).await;
                    transport.lose_answers(false);
                    transport.turn(VOLUME, hand + 1);
                    let most = loudest(&mut session, &transport, 60_000).await;
                    if most > hand + 1 {
                        wrong.push(format!(
                            "{trip} ms, presses {presses}, heard {heard}, lost {lost}, {hand}: {most}"
                        ));
                    }
                }
            }
        }
    }
    none_wrong(&wrong);
}

/// A raise waits for the quiet after the answer of another function, and not for as long as that may take
/// where the answer is lost: a hand may have the volume by then.
#[tokio::test(start_paused = true)]
async fn a_raise_does_not_wait_long_for_a_lost_answer() {
    for trip in TRIPS {
        for apart in [20, 100, 400, 900] {
            let transport = Far::trip(trip).at(50);
            let mut session = settled(&transport).await;
            transport.lose_answers(true);
            session.set_no_wait(mute(true)).await.unwrap();
            listen(&mut session, apart).await;
            let asked = Instant::now();
            session.set_no_wait(volume(70)).await.unwrap();
            listen(&mut session, 5000).await;
            let writes = written(&transport, VOLUME, asked);
            // As long as one report may be late, from the write that it would answer, and the quiet after
            // the last time that one went out.
            let soon = writes.iter().all(|(at, _)| *at + u128::from(apart) <= 1300);
            assert!(soon, "{trip} ms, {apart}: {writes:?}");
        }
    }
}

/// A raise asked for after a long silence is not written blind and not given up at once: the device is
/// asked where the volume is, and the raise lands once that is known.
#[tokio::test(start_paused = true)]
async fn a_raise_after_a_long_silence_waits_for_the_volume() {
    for trip in TRIPS {
        for lost in [3000, 14_000, 40_000] {
            let transport = Far::trip(trip).at(50);
            let mut session = settled(&transport).await;
            session.set_no_wait(volume(40)).await.unwrap();
            listen(&mut session, 700).await;
            transport.lose_answers(true);
            listen(&mut session, lost).await;
            let asked = Instant::now();
            session.set_no_wait(volume(60)).await.unwrap();
            listen(&mut session, 4000).await;
            assert_eq!(written(&transport, VOLUME, asked), [], "{trip} ms, {lost}");
            transport.lose_answers(false);
            listen(&mut session, 20_000).await;
            assert_eq!(level(&transport), 60, "{trip} ms, {lost}");
        }
    }
}

/// A raise that waited and was dropped after a gap is said not to be confirmed, also while the volume is
/// on its way to the level before it.
#[tokio::test(start_paused = true)]
async fn a_raise_dropped_after_a_gap_is_not_said_to_be_done() {
    for trip in TRIPS {
        for hand in [55, 20] {
            let transport = Far::trip(trip).at(60);
            let mut session = settled(&transport).await;
            session.set_no_wait(volume(40)).await.unwrap();
            listen(&mut session, 100).await;
            transport.lose_answers(true);
            let device = Arc::clone(&transport);
            let turned = tokio::spawn(async move {
                tokio::time::sleep(ms(930)).await;
                unheard(&device, VOLUME, hand + 1);
                tokio::time::sleep(ms(20)).await;
                device.lose_answers(false);
                device.turn(VOLUME, hand);
            });
            let error = session.set(volume(80)).await.unwrap_err();
            assert!(matches!(error, BleError::Unconfirmed { .. }), "{error}");
            turned.await.unwrap();
            assert_eq!(written(&transport, VOLUME, Instant::now()), []);
            assert!(level(&transport) <= hand, "{trip} ms, {hand}");
        }
    }
}

/// The device of `transport` hears nothing for `long` after a report from now on.
fn deaf_for(transport: &FakeTransport, long: u64) {
    let device = transport.device();
    let mut device = device.lock().unwrap();
    let registry = Registry::builtin().unwrap();
    let unit = "0102030405060708".parse().unwrap();
    let spare = FakeDevice::from_profile(registry.get("kara").unwrap(), unit, 3, code());
    let heard = std::mem::replace(&mut *device, spare);
    *device = heard.deaf(ms(long));
}

/// A lower level is missed for seconds on a way down that takes longer than ten: it is still owed as the
/// volume gets to the level before it, and written again there.
#[tokio::test(start_paused = true)]
async fn a_lower_level_missed_on_a_long_way_down_is_written_again() {
    let mut wrong = Vec::new();
    for trip in TRIPS {
        for (from, first, then) in [(90, 28, 19), (80, 34, 0), (100, 20, 18)] {
            for missed in [3000, 4500, 6000] {
                let transport = Far::trip(trip).at(from);
                let mut session = settled(&transport).await;
                session.set_no_wait(volume(first)).await.unwrap();
                listen(&mut session, 1400).await;
                deaf_for(&transport, 60_000);
                session.set_no_wait(volume(then)).await.unwrap();
                listen(&mut session, missed).await;
                deaf_for(&transport, 200);
                listen(&mut session, 60_000).await;
                if level(&transport) != i64::from(then) {
                    let ends = level(&transport);
                    wrong.push(format!(
                        "{trip} ms, {from}, {first}, {then} for {missed}: {ends}"
                    ));
                }
            }
        }
    }
    none_wrong(&wrong);
}

/// No report is lost here. A volume that has got to a level asked for says nothing until it sets out
/// again: a raise asked for after that is not dropped, and is where it ends.
#[tokio::test(start_paused = true)]
async fn a_raise_after_the_volume_stood_at_a_level_before_is_where_it_ends() {
    let mut wrong = Vec::new();
    for trip in TRIPS {
        for deaf in [200, 250, 300] {
            for apart in [100, 155, 300, 500] {
                let far = Far {
                    deaf,
                    ..Far::trip(trip)
                };
                let transport = far.at(28);
                let mut session = settled(&transport).await;
                let mut asked = 0;
                for (at, to) in [
                    (0, 30),
                    (325, 21),
                    (750, 10),
                    (1450, 23),
                    (1450 + apart, 41),
                ] {
                    listen(&mut session, at - asked).await;
                    asked = at;
                    session.set_no_wait(volume(to)).await.unwrap();
                }
                listen(&mut session, 30_000).await;
                if level(&transport) != 41 {
                    let ends = level(&transport);
                    wrong.push(format!("{trip} ms, deaf {deaf}, {apart}: {ends}"));
                }
            }
        }
    }
    none_wrong(&wrong);
}

/// The volume stands at a level asked for before as the reports are lost, and a hand turns it in that
/// time: a silence as long as that is no stand at that level, and a lower level asked for just after the
/// turn, which the device does not hear, is written again.
#[tokio::test(start_paused = true)]
async fn a_lowering_after_a_hand_that_nobody_heard_at_a_level_before_is_written_again() {
    let mut wrong = Vec::new();
    for trip in TRIPS {
        for (hand, turned) in [(65, 20), (65, 50), (65, 100), (62, 50), (70, 50), (72, 50)] {
            for lost in [600, 1500, 4000] {
                for again in [None, Some(200), Some(600)] {
                    let transport = Far::trip(trip).at(80);
                    let mut session = settled(&transport).await;
                    session.set_no_wait(volume(74)).await.unwrap();
                    listen(&mut session, 1800 + trip).await;
                    session.set_no_wait(volume(71)).await.unwrap();
                    listen(&mut session, 50).await;
                    transport.lose_answers(true);
                    listen(&mut session, lost - turned).await;
                    unheard(&transport, VOLUME, hand);
                    listen(&mut session, turned).await;
                    transport.lose_answers(false);
                    session.set_no_wait(volume(60)).await.unwrap();
                    if let Some(again) = again {
                        listen(&mut session, again).await;
                        transport.turn(VOLUME, hand - 1);
                    }
                    listen(&mut session, 30_000).await;
                    if level(&transport) != 60 {
                        let ends = level(&transport);
                        wrong.push(format!(
                            "{trip} ms, {hand} {turned} before, lost {lost}, {again:?}: {ends}"
                        ));
                    }
                }
            }
        }
    }
    none_wrong(&wrong);
}
