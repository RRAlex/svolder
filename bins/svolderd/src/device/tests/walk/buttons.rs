// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Presses of a button that names no level ([`Writer::step`](crate::writer::Writer::step)) on a
//! device that takes its time: they go on from where the walk ends, and from the knob where another
//! hand has turned it, those that wait as well as the next.

use super::*;

impl Rig {
    /// A press of the volume button that Home Assistant has, up to the top of the range.
    pub(super) fn button(&self, up: bool) -> JoinHandle<Told> {
        let volume = "volume".to_string();
        glided(self.handle.writer.step(Origin::Mqtt, volume, up, 127))
    }
}

/// The ways to ask for one step.
#[derive(Debug, Clone, Copy)]
enum Presser {
    /// Home Assistant's button.
    Button,
    /// A button of the page, which shows where the walk ends.
    Page,
    /// The terminal and `svolder set --no-wait`.
    Unwaited,
    /// `svolder set`.
    Waited,
    /// A step that the actor works out itself.
    Actor,
}

const PRESSERS: [Presser; 5] = [
    Presser::Button,
    Presser::Page,
    Presser::Unwaited,
    Presser::Waited,
    Presser::Actor,
];

impl Rig {
    fn one(&self, presser: Presser, up: bool) -> JoinHandle<Told> {
        let by = if up { 1 } else { -1 };
        match presser {
            Presser::Button => self.button(up),
            Presser::Page => {
                let ends = self.handle.feed.borrow().level(VOLUME);
                self.press(ends.expect("a reading"), by)
            }
            Presser::Unwaited => self.step(by, true),
            Presser::Waited => self.step(by, false),
            Presser::Actor => {
                let command = Command::Set {
                    key: "volume".into(),
                    value: if up { "up" } else { "down" }.into(),
                    step: 1,
                    no_wait: true,
                };
                let (done, answer) = oneshot::channel();
                let sent = self.handle.commands.try_send((command, done));
                sent.expect("the actor listens");
                timed(Box::pin(async move {
                    How::Answer(Box::new(answer.await.expect("an answer")))
                }))
            }
        }
    }
}

/// A press down in the middle of a long way up ends it where the volume is, whoever presses and
/// whoever asked for that way, as it ends a climb.
#[tokio::test(start_paused = true)]
async fn a_press_down_ends_a_long_way_up() {
    for (nth, way) in WAYS.into_iter().enumerate() {
        for (mth, presser) in PRESSERS.into_iter().enumerate() {
            let manner = [KARA, LISTENS][(nth + mth) % 2];
            for at in (2800..3100).step_by(50) {
                let rig = Rig::at(48, manner).await;
                let mut told = vec![rig.to(way, 90, 1)];
                tokio::time::sleep(ms(at)).await;
                let reads = rig.reading();
                told.push(rig.one(presser, false));
                let loudest = rig.loudest(ms(20_000)).await;
                let case = format!("{way:?}, {presser:?} at {at}, {manner:?}");
                assert_eq!(rig.level(), reads - 1, "{case}");
                assert!(loudest <= reads + 3, "{case}: {loudest} from {reads}");
                for told in told {
                    assert!(!told.await.unwrap().failed(), "{case}");
                }
            }
        }
    }
}

/// Quick presses up and one down come to what they add up to, whoever presses.
#[tokio::test(start_paused = true)]
async fn a_press_down_right_after_two_up_takes_one_of_them_back() {
    for presser in PRESSERS {
        for manner in [KARA, LISTENS] {
            for gap in [50, 100, 150] {
                let rig = Rig::at(60, manner).await;
                let mut told = Vec::new();
                for up in [true, true, false] {
                    told.push(rig.one(presser, up));
                    tokio::time::sleep(ms(gap)).await;
                }
                let loudest = rig.loudest(ms(10_000)).await;
                let case = format!("{presser:?} every {gap}, {manner:?}");
                assert_eq!(rig.level(), 61, "{case}");
                assert!(loudest <= 62, "{case}: {loudest}");
                for told in told {
                    assert!(!told.await.unwrap().failed(), "{case}");
                }
            }
        }
    }
}

/// Presses up in the middle of a long way up go on from its end, and the first one down ends the way
/// where the volume is, with those up before it.
#[tokio::test(start_paused = true)]
async fn a_press_down_takes_the_presses_on_a_long_way_up_with_it() {
    for presser in PRESSERS {
        for gap in [0, 5, 100] {
            let rig = Rig::at(50, KARA).await;
            rig.to(Way::Slider, 80, 1);
            tokio::time::sleep(ms(1500)).await;
            let reads = rig.reading();
            for up in [true, true, false, true] {
                rig.one(presser, up);
                tokio::time::sleep(ms(gap)).await;
            }
            let case = format!("{presser:?} every {gap}");
            let loudest = rig.loudest(ms(20_000)).await;
            assert!(
                (reads..=reads + 2).contains(&rig.level()),
                "{case}: {}",
                rig.level()
            );
            assert!(loudest <= reads + 3, "{case}: {loudest} from {reads}");
        }
    }
}

/// Every press counts, whoever asked for the walk that is on.
#[tokio::test(start_paused = true)]
async fn every_press_of_a_button_on_the_way_counts() {
    for (nth, way) in WAYS.into_iter().enumerate() {
        for (to, up, end) in [(70, true, 78), (30, true, 38), (30, false, 22)] {
            let manner = [KARA, LISTENS][nth % 2];
            for gap in [0, 50, 200, 1000] {
                let rig = Rig::at(50, manner).await;
                let mut told = vec![rig.to(way, to, 1)];
                tokio::time::sleep(ms(700)).await;
                for _ in 0..8 {
                    told.push(rig.button(up));
                    tokio::time::sleep(ms(gap)).await;
                }
                let loudest = rig.loudest(ms(20_000)).await;
                let case = format!("{way:?} to {to}, {up} every {gap}, {manner:?}");
                assert_eq!(rig.level(), end, "{case}");
                assert!(loudest <= end.max(70), "{case}: {loudest}");
                for told in told {
                    assert!(!told.await.unwrap().failed(), "{case}");
                }
            }
        }
    }
}

/// The knob is turned while presses wait, below where the walk goes or below where it is: they go on
/// from the knob, and so do the next.
#[tokio::test(start_paused = true)]
async fn the_presses_of_a_button_go_on_from_the_knob() {
    for (from, to, knob) in [(71, 92, 83), (90, 92, 72), (60, 92, 40)] {
        for presses in 1..=3 {
            for at in (0..300).step_by(25) {
                let rig = Rig::at(from, KARA).await;
                rig.to(Way::Slider, to, 1);
                tokio::time::sleep(ms(400)).await;
                let mut told: Vec<_> = (0..presses).map(|_| rig.button(true)).collect();
                tokio::time::sleep(ms(100 + at)).await;
                rig.transport.turn(VOLUME, knob);
                tokio::time::sleep(ms(150)).await;
                let case = format!("{from} to {to}, knob {knob}, {presses} at {at}");
                assert!(rig.level() <= knob + presses, "{case}: {}", rig.level());
                told.push(rig.button(true));
                let loudest = rig.loudest(ms(10_000)).await;
                assert_eq!(loudest, knob + presses + 1, "{case}");
                for told in told {
                    assert!(!told.await.unwrap().failed(), "{case}");
                }
            }
        }
    }
}

/// A press on top of a level that waits takes the volume one step further than that level alone
/// would, whenever the knob is turned: at most one step above the knob, once that is in.
#[tokio::test(start_paused = true)]
async fn a_press_on_a_level_that_waits_goes_on_from_the_knob() {
    for at in (0..300).step_by(25) {
        let mut loudest = Vec::new();
        for presses in 0..=1 {
            let rig = Rig::at(60, KARA).await;
            rig.to(Way::Slider, 80, 1);
            tokio::time::sleep(ms(400)).await;
            let mut told = vec![rig.to(Way::Slider, 90, 1)];
            told.extend((0..presses).map(|_| rig.button(true)));
            tokio::time::sleep(ms(at)).await;
            rig.transport.turn(VOLUME, 72);
            loudest.push(rig.loudest(ms(15_000)).await);
            // The slider's level is over with the knob, where it still waits.
            for told in told.into_iter().skip(1) {
                assert!(!told.await.unwrap().failed(), "{at}");
            }
        }
        assert!(loudest[1] <= loudest[0] + 1, "{at}: {loudest:?}");
        assert!(at < 100 || loudest[1] <= 73, "{at}: {loudest:?}");
    }
}

/// The knob is turned up while a lowering walks: a step the actor works out itself, and one of the
/// button, go from the knob, and not from where that lowering went.
#[tokio::test(start_paused = true)]
async fn a_step_after_the_knob_does_not_go_from_a_lowering_it_ended() {
    for button in [true, false] {
        let rig = Rig::at(60, KARA).await;
        rig.to(Way::Slider, 40, 1);
        tokio::time::sleep(ms(1000)).await;
        rig.transport.turn(VOLUME, 70);
        tokio::time::sleep(ms(500)).await;
        if button {
            assert!(!rig.button(true).await.unwrap().failed());
        } else {
            let up = Command::Set {
                key: "volume".into(),
                value: "up".into(),
                step: 1,
                no_wait: false,
            };
            let answer = ask(&rig.handle, up).await;
            assert!(!matches!(answer, Response::Error { .. }), "{answer:?}");
        }
        tokio::time::sleep(ms(5000)).await;
        assert_eq!(rig.level(), 71, "by the button: {button}");
    }
}

/// The reports of a lowering are lost while it walks: the device stands at its end by now, and the
/// level last read is louder. A step up, whoever asks for it, goes from that end.
#[tokio::test(start_paused = true)]
async fn a_step_up_after_a_lowering_nothing_more_is_heard_of_goes_from_its_end() {
    for (nth, lowers) in WAYS.into_iter().enumerate() {
        for heard in [500, 4000, 9000] {
            let rig = Rig::at(80, KARA).await;
            rig.to(lowers, 40, 1);
            tokio::time::sleep(ms(heard)).await;
            rig.transport.lose_answers(true);
            tokio::time::sleep(ms(40_000)).await;
            assert_eq!(rig.level(), 40);
            let reads = rig.handle.feed.borrow().current(VOLUME).expect("a reading");
            let told = match nth % 3 {
                0 => rig.button(true),
                1 => rig.press(reads + 1, 1),
                _ => rig.step(1, true),
            };
            let loudest = rig.loudest(ms(20_000)).await;
            assert_eq!(loudest, 41, "{lowers:?}, heard for {heard}, read {reads}");
            drop(told);
        }
    }
}

/// Another hand stops a lowering while it walks, one step on: that reads like a step of the walk, and
/// nothing comes after it. The device is asked where it stands, and a step up goes from there.
#[tokio::test(start_paused = true)]
async fn a_step_up_after_a_lowering_another_hand_stopped_goes_from_where_it_stands() {
    for button in [true, false] {
        let rig = Rig::at(80, KARA).await;
        rig.to(Way::Slider, 40, 1);
        tokio::time::sleep(ms(5000)).await;
        let stands = rig.level() - 1;
        rig.transport.turn(VOLUME, stands);
        tokio::time::sleep(ms(5000)).await;
        assert_eq!(rig.level(), stands);
        let told = match button {
            true => rig.button(true),
            false => rig.step(1, false),
        };
        assert!(!told.await.unwrap().failed());
        tokio::time::sleep(ms(5000)).await;
        assert_eq!(rig.level(), stands + 1, "by the button: {button}");
    }
}

/// Presses down go out at once in the middle of a way up, from where the volume is, and the ones up
/// after them wait.
#[tokio::test(start_paused = true)]
async fn presses_down_lower_the_volume_in_the_middle_of_a_way_up() {
    for downs in [2, 25, 40] {
        let rig = Rig::at(50, KARA).await;
        rig.to(Way::Dial, 90, 1);
        tokio::time::sleep(ms(1500)).await;
        let reads = rig.reading();
        let mut told: Vec<_> = (0..downs).map(|_| rig.button(false)).collect();
        told.extend((0..3).map(|_| rig.button(true)));
        let loudest = rig.loudest(ms(20_000)).await;
        let end = reads - downs + 3;
        assert_eq!(rig.level(), end, "{downs}");
        assert!(loudest <= reads + 3, "{downs}: {loudest}");
        for told in told {
            assert!(!told.await.unwrap().failed(), "{downs}");
        }
    }
}

/// A step down goes out, and just after that a hand turns the knob far down: where the volume stood,
/// where the hand leaves it, and the size of the step up that follows.
const HAND_AFTER_STEP: [(u8, i64, i64); 3] = [(80, 20, 10), (45, 12, 4), (45, 30, 1)];

/// The rig `after` such a hand's turn, and the step down before it.
async fn hand_after_step(
    stands: u8,
    hand: i64,
    after: u64,
    no_wait: bool,
) -> (Rig, JoinHandle<Told>) {
    let rig = Rig::at(stands, KARA).await;
    let down = rig.step(-3, no_wait);
    tokio::time::sleep(ms(90)).await;
    rig.transport.turn(VOLUME, hand);
    tokio::time::sleep(ms(after)).await;
    (rig, down)
}

/// Steps up after that count once each, from where the hand has left the volume, whoever asks for them
/// and however soon they follow each other, and a step that is waited for is answered with that level.
#[tokio::test(start_paused = true)]
async fn steps_up_after_a_hand_that_follows_a_step_down_count_once() {
    for (stands, hand, by) in HAND_AFTER_STEP {
        for after in [20, 50, 90, 200, 400] {
            for (steps, between) in [(1, 0), (2, 30), (3, 100), (3, 150), (2, 1000), (3, 1000)] {
                for no_wait in [false, true] {
                    let (rig, _down) = hand_after_step(stands, hand, after, no_wait).await;
                    let mut told = Vec::new();
                    for _ in 0..steps {
                        told.push(rig.step(by, no_wait));
                        tokio::time::sleep(ms(between)).await;
                    }
                    let to = hand + steps * by;
                    let case = format!(
                        "{stands} to {hand}, {steps} by {by} after {after} and {between}, no wait: {no_wait}"
                    );
                    let loudest = rig.loudest(ms(20_000)).await;
                    assert!(loudest <= to, "{case}: {loudest}");
                    assert_eq!(rig.level(), to, "{case}");
                    let last = told.pop().expect("a step").await.expect("an answer");
                    assert!(!last.failed(), "{case}: {last:?}");
                    assert!(no_wait || last.ends() == Some(to), "{case}: {last:?}");
                }
            }
        }
    }
}

/// The same after any lowering, a step or a level, where the hand comes before the first report of its
/// walk: a step up, small or large, goes from where the hand has left the volume.
#[tokio::test(start_paused = true)]
async fn a_step_up_after_a_hand_goes_from_there_whatever_lowered_the_volume_before() {
    for lowers in [None, Some(Way::Slider), Some(Way::Dial), Some(Way::Command)] {
        for before in [5, 20, 90, 150, 220, 300] {
            for after in [5, 50, 150, 300, 500, 700] {
                for by in [10, 60] {
                    let rig = Rig::at(80, KARA).await;
                    let _lowering = match lowers {
                        Some(way) => rig.to(way, 40, 1),
                        None => rig.step(-3, false),
                    };
                    tokio::time::sleep(ms(before)).await;
                    rig.transport.turn(VOLUME, 20);
                    tokio::time::sleep(ms(after)).await;
                    let _step = rig.step(by, after % 100 == 0);
                    let loudest = rig.loudest(ms(30_000)).await;
                    let case = format!("{lowers:?}, hand after {before}, {by} after {after}");
                    assert_eq!((loudest, rig.level()), (20 + by, 20 + by), "{case}");
                }
            }
        }
    }
}

/// A level asked for after that is where the volume ends, however soon and from wherever it is asked for,
/// and it is answered so: only what was asked for before the hand's turn is over.
#[tokio::test(start_paused = true)]
async fn a_level_asked_for_after_a_hand_that_follows_a_lowering_is_where_it_ends() {
    for lowers in [None, Some(Way::Slider), Some(Way::Command)] {
        for before in [20, 90, 220, 400] {
            for after in [20, 100, 300, 500, 700, 900, 1500, 3000] {
                for to in [15, 35, 50] {
                    let rig = Rig::at(40, KARA).await;
                    let _lowering = match lowers {
                        Some(way) => rig.to(way, 30, 1),
                        None => rig.step(-3, false),
                    };
                    tokio::time::sleep(ms(before)).await;
                    rig.transport.turn(VOLUME, 10);
                    tokio::time::sleep(ms(after)).await;
                    let told = rig.to(Way::Command, to, 1);
                    let loudest = rig.loudest(ms(20_000)).await;
                    let case = format!("{lowers:?}, hand after {before}, {to} after {after}");
                    assert_eq!((loudest, rig.level()), (to, to), "{case}");
                    let told = told.await.expect("an answer");
                    assert_eq!(told.ends(), Some(to), "{case}: {told:?}");
                }
            }
        }
    }
}

/// The hand's turn comes while reports are lost: a step up after the first report that comes through goes
/// up from there once, and not from the level that was asked for before.
#[tokio::test(start_paused = true)]
async fn a_step_up_after_a_hand_in_lost_reports_counts_once() {
    for lowers in [None, Some(Way::Slider)] {
        for lost in [1200, 2500, 6000] {
            for after in [20, 150, 400] {
                for by in [1, 10] {
                    let rig = Rig::at(80, KARA).await;
                    let _lowering = match lowers {
                        Some(way) => rig.to(way, 40, 1),
                        None => rig.step(-3, false),
                    };
                    tokio::time::sleep(ms(20)).await;
                    rig.transport.lose_answers(true);
                    tokio::time::sleep(ms(lost)).await;
                    let now = Instant::now().into_std();
                    let device = rig.transport.device();
                    device.lock().expect("the device").turn(VOLUME, 20, now);
                    tokio::time::sleep(ms(20)).await;
                    rig.transport.lose_answers(false);
                    rig.transport.turn(VOLUME, 21);
                    tokio::time::sleep(ms(after)).await;
                    let _step = rig.step(by, false);
                    let loudest = rig.loudest(ms(30_000)).await;
                    let case = format!("{lowers:?}, lost {lost}, {by} after {after}: {loudest}");
                    assert!(loudest <= 21 + by, "{case}");
                }
            }
        }
    }
}

/// A step down after that goes from the hand's level too, and a mute is on at once.
#[tokio::test(start_paused = true)]
async fn a_step_down_and_a_mute_after_a_hand_that_follows_a_step_down_are_right() {
    for (stands, hand, by) in HAND_AFTER_STEP {
        for after in [20, 50, 90, 200, 400] {
            for no_wait in [false, true] {
                let case = format!("{stands} to {hand}, {by} after {after}, no wait: {no_wait}");
                let (rig, _down) = hand_after_step(stands, hand, after, no_wait).await;
                let down = rig.step(-by, no_wait);
                assert_eq!(rig.loudest(ms(20_000)).await, hand, "{case}");
                assert_eq!(rig.level(), hand - by, "{case}");
                let down = down.await.expect("an answer");
                assert!(!down.failed(), "{case}: {down:?}");

                let (rig, _down) = hand_after_step(stands, hand, after, no_wait).await;
                let mute = rig.set("mute", "on", 1, no_wait);
                tokio::time::sleep(ms(1000)).await;
                assert!(rig.muted(), "{case}");
                assert_eq!(rig.loudest(ms(20_000)).await, hand, "{case}");
                assert!(rig.muted(), "{case}");
                let mute = mute.await.expect("an answer");
                assert!(!mute.failed(), "{case}: {mute:?}");
            }
        }
    }
}

/// Every report is heard, so a jump of the level is a hand's: it has the last word over what was asked for
/// before it, and what is asked for after it is written at once and once.
#[tokio::test(start_paused = true)]
async fn a_hand_whose_turn_is_heard_ends_what_was_asked_for_before() {
    // A level asked for after it, twice.
    for after in [60, 300, 700] {
        let rig = Rig::at(60, KARA).await;
        let _first = rig.to(Way::Command, 50, 1);
        tokio::time::sleep(ms(90)).await;
        rig.transport.turn(VOLUME, 30);
        tokio::time::sleep(ms(after)).await;
        let _once = rig.to(Way::Command, 70, 1);
        tokio::time::sleep(ms(100)).await;
        let told = rig.to(Way::Command, 70, 1);
        tokio::time::sleep(ms(20_000)).await;
        assert_eq!(rig.level(), 70, "after {after}");
        assert_eq!(
            told.await.expect("an answer").ends(),
            Some(70),
            "after {after}"
        );
    }
    // A turn up in the middle of a long way down that the device has shown it took.
    for walked in [2000, 5000, 9000] {
        let rig = Rig::at(80, KARA).await;
        let _down = rig.to(Way::Slider, 43, 1);
        tokio::time::sleep(ms(walked)).await;
        rig.transport.turn(VOLUME, 79);
        tokio::time::sleep(ms(20_000)).await;
        assert_eq!(rig.level(), 79, "after {walked}");
    }
    // A step up just after a turn down onto the way of a raise, and beyond it.
    for (hand, by) in [(81, 4), (65, 4)] {
        for after in [60, 200] {
            let rig = Rig::at(90, KARA).await;
            let _down = rig.to(Way::Slider, 71, 1);
            tokio::time::sleep(ms(700)).await;
            rig.transport.turn(VOLUME, hand);
            tokio::time::sleep(ms(after)).await;
            let _up = rig.step(by, false);
            tokio::time::sleep(ms(20_000)).await;
            assert_eq!(rig.level(), hand + by, "{hand} after {after}");
        }
    }
    // What a level is answered with that a hand has ended.
    let rig = Rig::at(40, KARA).await;
    let told = rig.to(Way::Command, 20, 1);
    tokio::time::sleep(ms(90)).await;
    rig.transport.turn(VOLUME, 10);
    tokio::time::sleep(ms(100)).await;
    let _down = rig.step(-4, false);
    let told = told.await.expect("an answer");
    assert_eq!((told.ends(), told.on_way()), (Some(10), None), "{told:?}");
    tokio::time::sleep(ms(10_000)).await;
    assert_eq!(rig.level(), 6);
}
