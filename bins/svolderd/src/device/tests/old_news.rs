// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Gestures on a volume whose session has heard more of the device than the writer worked them out
//! from: a write whose report was lost keeps it busy, or another control's, and the knob is turned
//! meanwhile.

use super::climb::{VOLUME, at, balance, highest, settled_at, turn, volume};
use super::*;
use crate::writer::{Glided, Mode, Origin, Outcome};
use svolder_ipc::{VolumeGesture, VolumeGestures, VolumeMove};

/// A device over the real session, and the pages that move its volume.
struct Play {
    transport: Arc<svolder_ble::FakeTransport>,
    handle: DeviceHandle,
    /// How many gestures each of two pages has made.
    made: [u64; 2],
}

const PAGES: [&str; 2] = ["one", "two"];

impl Play {
    async fn at(level: u8) -> Play {
        let (transport, handle) = settled_at(level).await;
        let made = [0, 0];
        Play {
            transport,
            handle,
            made,
        }
    }

    /// The page `page` makes `gestures`, one post for each.
    fn make(&mut self, page: usize, gestures: &[VolumeMove]) {
        for does in gestures {
            self.made[page] += 1;
            let n = self.made[page];
            let sent = VolumeGestures {
                from: PAGES[page].to_string(),
                run: None,
                gestures: vec![VolumeGesture { n, does: *does }],
            };
            drop(self.handle.writer.gestures(Origin::Web, sent, 127));
        }
    }

    /// The first page's `gesture`, which the device carries out, and its report is lost.
    async fn unconfirmed(&mut self, gesture: VolumeMove) {
        self.transport.lose_answers(true);
        self.make(0, &[gesture]);
        tokio::time::sleep(Duration::from_millis(60)).await;
        self.transport.lose_answers(false);
    }

    /// Another control's write, whose report is lost: the session waits 2 s for it.
    async fn lose_other(&self) -> tokio::sync::oneshot::Receiver<Outcome> {
        self.transport.lose_answers(true);
        let answer = balance(&self.handle);
        wait(60).await;
        self.transport.lose_answers(false);
        answer
    }

    /// Whether the page `page` was told that its last gesture was not carried out.
    fn told(&self, page: usize) -> bool {
        let goal = self.handle.writer.goal().borrow().clone();
        let hand = goal.hands.into_iter().find(|on| on.from == PAGES[page]);
        let missed = hand.and_then(|hand| hand.missed);
        missed.is_some_and(|missed| missed.n == self.made[page])
    }
}

async fn wait(ms: u64) {
    tokio::time::sleep(Duration::from_millis(ms)).await;
}

fn touch(raw: i64, shown: i64) -> VolumeMove {
    VolumeMove::Level { raw, shown }
}

fn press(by: i64) -> VolumeMove {
    VolumeMove::Press { by }
}

/// From, the raise, the page that goes on and its gestures, the knob, and where that ends.
type Case<'a> = (u8, VolumeMove, usize, &'a [VolumeMove], u8, i64);

/// A raise that nothing confirms, a gesture after it, and the knob turned down before the write of
/// that gesture: it counts from the knob, whoever made it, whichever control's write waits in between,
/// and at any moment of the wait. The raise is not brought back with it.
#[tokio::test(start_paused = true)]
async fn a_gesture_after_a_raise_nothing_confirms_brings_the_raise_not_back() {
    let plays: [Case; 9] = [
        (10, touch(90, 10), 1, &[press(1)], 5, 6),
        (35, touch(65, 35), 1, &[press(1)], 10, 11),
        (35, touch(65, 35), 0, &[press(1)], 10, 11),
        (35, press(10), 0, &[press(1), press(1)], 10, 12),
        (13, touch(90, 13), 0, &[press(-1)], 20, 19),
        (13, touch(90, 13), 1, &[touch(60, 90)], 20, 20),
        (
            13,
            touch(90, 13),
            1,
            &[VolumeMove::Hold { raw: 90 }, VolumeMove::Pull { raw: 85 }],
            20,
            20,
        ),
        (
            13,
            touch(90, 13),
            1,
            &[VolumeMove::Hold { raw: 90 }, VolumeMove::Pull { raw: 95 }],
            20,
            20,
        ),
        (
            13,
            touch(90, 13),
            1,
            &[VolumeMove::Most { raw: 80 }],
            20,
            20,
        ),
    ];
    for (from, raise, page, after, knob, ends) in plays {
        for (gesture, turned) in [(500, 50), (500, 1300), (1500, -700), (1900, -1)] {
            for _ in 0..4 {
                let mut play = Play::at(from).await;
                play.unconfirmed(raise).await;
                wait(390).await;
                let _other = balance(&play.handle);
                let (first, second) = match turned > 0 {
                    true => (gesture, turned),
                    false => (gesture + turned, -turned),
                };
                wait(first as u64 - 450).await;
                if turned < 0 {
                    turn(&play.transport, knob);
                } else {
                    play.make(page, after);
                }
                wait(second as u64).await;
                if turned < 0 {
                    play.make(page, after);
                } else {
                    turn(&play.transport, knob);
                }
                let top = highest(&play.transport, Duration::from_secs(9)).await;
                let case = format!("{raise:?} {after:?} at {gesture}, knob {knob} {turned}");
                let end = at(&play.transport);
                assert_eq!((end, top), (ends, ends.max(i64::from(knob))), "{case}");
            }
        }
    }
}

/// Presses alone go on from where the knob is by then, whichever way they go, also where svolderd knew the
/// volume to be at the bottom. A lowering before them that nothing has confirmed is still owed, and they go
/// no higher than from there.
#[tokio::test(start_paused = true)]
async fn presses_after_a_knob_turned_up_count_from_there() {
    for (from, raise, page, after, knob, ends) in [
        (13, press(-5), 0, press(1), 40, 9),
        (1, press(-1), 0, press(-1), 40, 0),
    ] {
        let mut play = Play::at(from).await;
        play.unconfirmed(raise).await;
        wait(390).await;
        let _other = balance(&play.handle);
        wait(50).await;
        turn(&play.transport, knob);
        wait(100).await;
        play.make(page, &[after]);
        let top = highest(&play.transport, Duration::from_secs(9)).await;
        let case = format!("{raise:?} {after:?}, knob {knob}");
        assert_eq!((at(&play.transport), top), (ends, ends.max(40)), "{case}");
        assert!(!play.told(page), "{case}");
    }
    let mut play = Play::at(0).await;
    let _other = play.lose_other().await;
    turn(&play.transport, 40);
    wait(100).await;
    play.make(0, &[press(-1)]);
    highest(&play.transport, Duration::from_secs(9)).await;
    assert_eq!(at(&play.transport), 39);
}

/// A raise to a level that waits behind another control's write is over once another hand has turned
/// the volume below it, and its page is told: a touch where the knob came after it, and a climb between its
/// steps. A touch made after the knob is a level that somebody chose, also one that has to climb.
#[tokio::test(start_paused = true)]
async fn a_raise_to_a_level_ends_with_a_knob_turned_down_and_is_told() {
    // From, the touch, when it comes and when the knob, where to, and where it ends.
    for (from, raw, touched, turned, knob, ends) in [
        (13, 90, 200, 500, 5, 5),
        (13, 90, 700, 500, 5, 90),
        (60, 110, 200, 500, 30, 30),
        (60, 110, 700, 500, 30, 110),
        (20, 25, 700, 500, 60, 25),
    ] {
        let mut play = Play::at(from).await;
        let _other = play.lose_other().await;
        let first = touched.min(turned);
        wait(first - 60).await;
        for now in [first, touched.max(turned)] {
            wait(now - first).await;
            match now == touched {
                true => play.make(0, &[touch(raw, i64::from(from))]),
                false => turn(&play.transport, knob),
            }
        }
        highest(&play.transport, Duration::from_secs(9)).await;
        let case = format!("{from} to {raw} at {touched}, knob {knob} at {turned}");
        assert_eq!(at(&play.transport), ends, "{case}");
        assert_eq!(play.told(0), ends != raw, "{case}");
    }
    // A climb under way: its next step waits.
    let mut play = Play::at(60).await;
    play.make(0, &[touch(110, 60)]);
    wait(30).await;
    let _other = play.lose_other().await;
    wait(400).await;
    turn(&play.transport, 30);
    highest(&play.transport, Duration::from_secs(9)).await;
    assert_eq!(at(&play.transport), 30);
}

/// A step down during a climb goes on from the climb's end, and from the knob where that was turned down
/// meanwhile: nothing of the climb is left then.
#[tokio::test(start_paused = true)]
async fn a_press_down_in_a_climb_brings_nothing_of_it_back() {
    // The device says the level from before the climb again where the knob goes to 57.
    for (knob, ends) in [
        (None, 97),
        (Some(49), 46),
        (Some(0), 0),
        (Some(57), 54),
        // The climb's first step may have landed after the knob.
        (Some(110), 92),
    ] {
        let mut play = Play::at(57).await;
        play.unconfirmed(touch(100, 57)).await;
        play.make(1, &[press(-3)]);
        wait(300).await;
        let _other = balance(&play.handle);
        wait(300).await;
        if let Some(knob) = knob {
            turn(&play.transport, knob);
        }
        highest(&play.transport, Duration::from_secs(9)).await;
        assert_eq!(at(&play.transport), ends, "knob {knob:?}");
    }
}

/// A drag to the level that svolderd takes the volume to be at already brings it there from where the
/// knob is by then, and holds the presses that wait before it.
#[tokio::test(start_paused = true)]
async fn a_drag_to_a_level_that_is_met_already_is_carried_out() {
    let drag = |raw| [VolumeMove::Hold { raw }, VolumeMove::Pull { raw: 0 }];
    for (before, held, ends) in [
        (&[press(-1)][..], &drag(0)[..], 0),
        (&[press(-1)], &drag(3), 0),
        (&[press(-1)], &[], 7),
        (&[], &drag(0), 0),
        (&[], &drag(3), 0),
    ] {
        let mut play = Play::at(0).await;
        let _other = play.lose_other().await;
        play.make(0, before);
        wait(200).await;
        turn(&play.transport, 8);
        wait(200).await;
        play.make(0, held);
        highest(&play.transport, Duration::from_secs(9)).await;
        assert_eq!(at(&play.transport), ends, "{before:?} {held:?}");
    }

    // Behind a raise that nothing confirms, with a press down that waits in the line.
    let mut play = Play::at(13).await;
    play.unconfirmed(press(10)).await;
    play.make(0, &[press(-1)]);
    wait(400).await;
    turn(&play.transport, 40);
    wait(200).await;
    let drag = [VolumeMove::Hold { raw: 25 }, VolumeMove::Pull { raw: 22 }];
    play.make(1, &drag);
    assert_eq!(highest(&play.transport, Duration::from_secs(9)).await, 40);
    assert_eq!(at(&play.transport), 22);
}

/// A press down at the bottom is one more lowering while nothing has confirmed the one before it, also in
/// the moment between its end without an answer and what the device says when it is asked.
#[tokio::test(start_paused = true)]
async fn a_press_down_at_a_bottom_that_nothing_confirms_is_no_empty_one() {
    for after in [2001, 2010, 2020, 2040] {
        let mut play = Play::at(6).await;
        play.unconfirmed(press(-14)).await;
        wait(500).await;
        turn(&play.transport, 4);
        wait(after - 560).await;
        play.make(0, &[press(-1)]);
        assert!(highest(&play.transport, Duration::from_secs(9)).await <= 4);
        assert!(at(&play.transport) < 4 || play.told(0), "after {after} ms");
    }
}

/// A drag up in place of a press down that waits is over as every raise is once the knob is lower, and its
/// page is told, though the drag ends lower than the volume was going before both.
#[tokio::test(start_paused = true)]
async fn a_drag_up_over_a_press_down_is_told_where_the_knob_ends_it() {
    let mut play = Play::at(93).await;
    play.unconfirmed(press(-10)).await;
    wait(300).await;
    turn(&play.transport, 1);
    wait(600).await;
    play.make(0, &[press(-3)]);
    wait(500).await;
    let drag = [VolumeMove::Hold { raw: 80 }, VolumeMove::Pull { raw: 81 }];
    play.make(0, &drag);
    assert_eq!(highest(&play.transport, Duration::from_secs(9)).await, 1);
    assert!(play.told(0));
}

/// Presses that are counted again after the knob was turned up take what is owed up with them where it is
/// their own, and not where the volume was lowered behind them: that stays owed, over a lost link as well.
#[tokio::test(start_paused = true)]
async fn presses_counted_again_lift_no_lowering_behind_them() {
    let pull = [VolumeMove::Hold { raw: 60 }, VolumeMove::Pull { raw: 39 }];
    for (page, behind, ends) in [
        (0, &[][..], 49),
        (0, &[touch(21, 39)], 21),
        (1, &[touch(21, 39)], 21),
        (1, &pull, 39),
    ] {
        let mut play = Play::at(40).await;
        let _other = play.lose_other().await;
        play.make(0, &[press(-1)]);
        wait(200).await;
        turn(&play.transport, 50);
        wait(200).await;
        play.make(page, behind);
        // The presses go out as the other control's write is given up, and the link breaks behind them.
        wait(1480).await;
        play.transport.lose_answers(true);
        wait(200).await;
        play.transport.lose_answers(false);
        play.transport.sever();
        wait(20_000).await;
        assert_eq!(at(&play.transport), ends, "{page} {behind:?}");
    }
}

/// Presses after a lowering go no higher than from there while nothing has confirmed that, wherever the
/// knob is by then, and count from the knob where that is lower.
#[tokio::test(start_paused = true)]
async fn presses_after_a_lowering_go_no_higher_than_from_there() {
    // A step down to the bottom that nothing confirms, the knob up, a drag to the bottom, and two up.
    let mut play = Play::at(1).await;
    play.unconfirmed(press(-13)).await;
    wait(700).await;
    turn(&play.transport, 9);
    wait(400).await;
    play.make(
        0,
        &[VolumeMove::Hold { raw: 0 }, VolumeMove::Pull { raw: 0 }],
    );
    wait(130).await;
    play.make(1, &[press(2)]);
    assert_eq!(highest(&play.transport, Duration::from_secs(9)).await, 9);
    assert_eq!(at(&play.transport), 2);

    // A drag down that nothing confirms, another front end's step down behind another control's write, a
    // step down after it, and the knob up.
    for up in [false, true] {
        let mut play = Play::at(65).await;
        play.unconfirmed(touch(52, 65)).await;
        let _other = balance(&play.handle);
        let writer = &play.handle.writer;
        drop(writer.step(Origin::Mqtt, "volume".to_string(), up, 127));
        wait(200).await;
        play.make(0, &[press(-1)]);
        turn(&play.transport, 70);
        assert_eq!(highest(&play.transport, Duration::from_secs(9)).await, 70);
        assert_eq!(at(&play.transport), if up { 52 } else { 50 });
    }

    // The knob down, a touch above it, and two down.
    let mut play = Play::at(36).await;
    let _other = play.lose_other().await;
    wait(200).await;
    turn(&play.transport, 30);
    wait(200).await;
    play.make(0, &[touch(32, 36)]);
    wait(200).await;
    play.make(1, &[press(-2)]);
    assert_eq!(highest(&play.transport, Duration::from_secs(9)).await, 30);
    assert_eq!(at(&play.transport), 28);
}

/// A touch that has to climb and finds the volume turned down before it, under a raise that nothing
/// confirmed, climbs from there.
#[tokio::test(start_paused = true)]
async fn a_touch_that_has_to_climb_goes_on_from_a_level_turned_down() {
    let mut play = Play::at(13).await;
    play.unconfirmed(touch(90, 13)).await;
    wait(440).await;
    turn(&play.transport, 20);
    wait(100).await;
    play.make(1, &[touch(100, 90)]);
    highest(&play.transport, Duration::from_secs(9)).await;
    assert_eq!(at(&play.transport), 100);
    assert!(!play.told(1));
}

/// A level that needs a climb where svolderd last heard the volume, and finds it higher by the time it goes
/// out, is written as it is, with the presses after it. While the last write may have come after the knob
/// it is a climb still, from the step that is safe there.
#[tokio::test(start_paused = true)]
async fn a_climb_that_finds_the_volume_higher_goes_straight_to_its_level() {
    let pull = [VolumeMove::Hold { raw: 87 }, VolumeMove::Pull { raw: 96 }];
    // From, the write that nothing confirms, the gestures after the knob, the knob, and the level after it.
    let plays: [(u8, VolumeMove, &[VolumeMove], u8, i64); 3] = [
        (82, press(5), &pull, 99, 96),
        (61, press(-10), &[touch(106, 51), press(-1)], 109, 105),
        (46, press(11), &[touch(101, 57)], 110, 101),
    ];
    for (from, before, after, knob, ends) in plays {
        // How long after that write the knob is turned, and the lowest level from there on.
        for (late, lowest) in [(300, 95), (2000, ends)] {
            if late == 2000 && after.len() > 1 {
                // The drag began at a level that the knob had left, and the press ends a climb.
                continue;
            }
            let mut play = Play::at(from).await;
            play.unconfirmed(before).await;
            wait(late).await;
            let _other = play.lose_other().await;
            wait(240).await;
            turn(&play.transport, knob);
            wait(300).await;
            play.make(1, after);
            let mut least = i64::from(knob);
            for _ in 0..9000 {
                wait(1).await;
                least = least.min(at(&play.transport));
            }
            let case = format!("{after:?}, {late} later");
            assert_eq!((least, at(&play.transport)), (lowest, ends), "{case}");
            assert!(!play.told(1), "{case}");
        }
    }
}

/// Presses that wait as the knob goes up count from the knob, though that takes a climb, where the device
/// has said so long enough after the raise that nothing confirmed. Until then that raise may have landed
/// after the knob, and they count from there.
#[tokio::test(start_paused = true)]
async fn presses_that_need_a_climb_from_a_knob_turned_up_go_on_from_there() {
    // How long after the raise another control's write is made that is waited for, and where it ends.
    for (after, ends) in [(300, 86), (2000, 108)] {
        let mut play = Play::at(70).await;
        play.unconfirmed(press(13)).await;
        wait(after).await;
        let _other = play.lose_other().await;
        wait(100).await;
        play.make(1, &[press(3)]);
        wait(200).await;
        turn(&play.transport, 105);
        let (mut least, mut most) = (105, 105);
        for _ in 0..9000 {
            wait(1).await;
            least = least.min(at(&play.transport));
            most = most.max(at(&play.transport));
        }
        let whole = (least, most, at(&play.transport));
        assert_eq!(whole, (ends.min(105), ends.max(105), ends));
        assert!(!play.told(1));
    }
}

/// A knob turned to a level that svolder has written before, or that the volume had, is a knob all the same:
/// a gesture after a raise that nothing confirms counts from there.
#[tokio::test(start_paused = true)]
async fn a_knob_turned_to_an_older_level_is_no_late_report() {
    let mut play = Play::at(40).await;
    play.unconfirmed(press(-10)).await;
    wait(700).await;
    turn(&play.transport, 20);
    wait(2500).await;
    play.unconfirmed(press(60)).await;
    wait(600).await;
    play.make(1, &[press(-1)]);
    wait(50).await;
    turn(&play.transport, 30);
    assert_eq!(highest(&play.transport, Duration::from_secs(9)).await, 30);
    assert_eq!(at(&play.transport), 29);

    let mut play = Play::at(94).await;
    play.unconfirmed(press(9)).await;
    wait(700).await;
    turn(&play.transport, 97);
    wait(400).await;
    turn(&play.transport, 94);
    wait(400).await;
    let pull = [VolumeMove::Hold { raw: 103 }, VolumeMove::Pull { raw: 100 }];
    play.make(0, &pull);
    assert_eq!(highest(&play.transport, Duration::from_secs(9)).await, 94);
}

/// A lowering made after a raise that waits is no part of that raise: the volume comes down to it, also
/// where a turn of the knob comes last and ends the raise.
#[tokio::test(start_paused = true)]
async fn a_lowering_after_a_raise_that_the_knob_ends_is_carried_out() {
    for _ in 0..8 {
        let mut play = Play::at(40).await;
        play.unconfirmed(touch(60, 40)).await;
        wait(440).await;
        play.make(0, &[touch(90, 60)]);
        wait(100).await;
        play.make(1, &[touch(30, 90)]);
        wait(300).await;
        turn(&play.transport, 50);
        assert_eq!(highest(&play.transport, Duration::from_secs(9)).await, 50);
        assert_eq!(at(&play.transport), 30, "a touch, the knob above it");

        let mut play = Play::at(85).await;
        play.unconfirmed(touch(84, 85)).await;
        wait(766).await;
        play.make(0, &[touch(127, 84)]);
        wait(53).await;
        let pull = [VolumeMove::Hold { raw: 127 }, VolumeMove::Pull { raw: 69 }];
        play.make(1, &pull);
        wait(925).await;
        turn(&play.transport, 90);
        assert_eq!(highest(&play.transport, Duration::from_secs(9)).await, 90);
        assert_eq!(at(&play.transport), 69, "a drag, the knob above it");

        let mut play = Play::at(85).await;
        play.unconfirmed(touch(84, 85)).await;
        wait(573).await;
        play.make(1, &[press(3)]);
        wait(151).await;
        turn(&play.transport, 81);
        wait(35).await;
        play.make(1, &[VolumeMove::Hold { raw: 87 }]);
        wait(7).await;
        play.make(0, &[touch(127, 87)]);
        wait(53).await;
        play.make(1, &[VolumeMove::Pull { raw: 69 }]);
        wait(925).await;
        turn(&play.transport, 85);
        assert_eq!(highest(&play.transport, Duration::from_secs(9)).await, 85);
        assert_eq!(at(&play.transport), 69, "a drag, the knob turned twice");
    }
}

/// What is worked out again goes out before the writes that wait behind it, and none of those is lost.
#[tokio::test(start_paused = true)]
async fn a_write_worked_out_again_keeps_its_place_in_the_line() {
    let mut play = Play::at(13).await;
    play.unconfirmed(touch(90, 13)).await;
    wait(390).await;
    turn(&play.transport, 20);
    play.make(1, &[press(-1)]);
    wait(20).await;
    let before = play.transport.written().len();
    let others: Vec<_> = [("input", "4"), ("balance", "70")]
        .into_iter()
        .map(|(key, value)| {
            let command = Command::Set {
                key: key.into(),
                value: value.into(),
                step: 1,
                no_wait: false,
            };
            play.handle
                .writer
                .submit(Origin::Socket, command, Mode::Latest)
        })
        .collect();
    highest(&play.transport, Duration::from_secs(5)).await;
    let written = play.transport.written();
    assert_eq!(written[before].1.id, VOLUME, "{written:?}");
    assert_eq!(at(&play.transport), 19);
    for other in others {
        let outcome = other.await.expect("an answer");
        assert!(
            matches!(outcome, Outcome::Done(Response::Value(_))),
            "{outcome:?}"
        );
    }
}

/// A lowering whose report was lost, and a report of the level before it that comes late: a step down
/// after them goes on from the lowering, not from that report.
#[tokio::test(start_paused = true)]
async fn a_report_from_before_a_lowering_takes_no_press_back() {
    for (late, pressed) in [(70, 400), (70, 2500), (1500, 1800), (1500, 3500)] {
        let mut play = Play::at(83).await;
        play.make(0, &[press(-2)]);
        wait(100).await;
        play.transport.lose_answers(true);
        play.make(0, &[press(-2)]);
        wait(60).await;
        play.transport.lose_answers(false);
        wait(late - 60).await;
        play.transport
            .push(&[Message::status(VOLUME, Value::U8(81))]);
        wait(pressed - late).await;
        play.make(0, &[press(-1)]);
        let top = highest(&play.transport, Duration::from_secs(9)).await;
        let case = format!("late {late}, pressed {pressed}");
        assert_eq!((at(&play.transport), top), (78, 79), "{case}");
    }
}

/// A drag up, or presses, go on from a raise that nothing has confirmed, and the knob is turned before
/// that is known here. Nothing of the raise comes back, wherever the knob is by then: where the volume was
/// before the raise, below that or above it. The pointer raises nothing, and the presses count from there.
#[tokio::test(start_paused = true)]
async fn a_raise_that_goes_on_from_another_is_over_with_the_knob() {
    let drag = |from, to| [VolumeMove::Hold { raw: from }, VolumeMove::Pull { raw: to }];
    // The raise from 20, another page's gestures behind it, the knob, and the gestures after that.
    type Told<'a> = (i64, &'a [VolumeMove], u8, &'a [VolumeMove], i64);
    let plays: [Told; 9] = [
        (97, &[press(-1)], 30, &drag(96, 110), 30),
        (97, &[], 19, &drag(97, 110), 19),
        (97, &[], 20, &drag(97, 110), 20),
        (97, &[], 21, &drag(97, 110), 21),
        (110, &drag(110, 124), 96, &[], 96),
        (126, &[], 20, &[press(2)], 22),
        (126, &[press(2)], 20, &[], 22),
        (60, &[press(2)], 20, &[], 22),
        (126, &[press(-3)], 20, &[], 17),
    ];
    for (raise, before, knob, after, ends) in plays {
        let mut play = Play::at(20).await;
        play.unconfirmed(touch(raise, 20)).await;
        wait(240).await;
        play.make(1, before);
        wait(250).await;
        turn(&play.transport, knob);
        wait(650).await;
        play.make(1, after);
        let top = highest(&play.transport, Duration::from_secs(9)).await;
        let case = format!("{raise} {before:?}, knob {knob}, {after:?}");
        let end = at(&play.transport);
        assert_eq!((end, top), (ends, ends.max(i64::from(knob))), "{case}");
        let drags = before.len() + after.len() > 1;
        assert_eq!(play.told(1), drags, "{case}");
    }
}

/// The knob was turned up, and that is read only after a write that came later, up or down, and whose own
/// report is lost: presses count from the lower of the two for as long as nothing says that the volume is
/// not there. One down never raises the volume to where the device said it was before.
#[tokio::test(start_paused = true)]
async fn presses_count_from_a_write_that_nothing_confirms() {
    // Who writes what, from where, and the knob before it.
    for (page, slider, from, written, knob) in [
        (false, true, 8, 7, 90),
        (false, false, 8, 7, 90),
        (true, false, 38, 41, 81),
        (true, false, 38, 20, 81),
        (false, true, 38, 45, 81),
        (false, false, 38, 45, 81),
    ] {
        for (by, after) in [
            (3, 100),
            (-3, 100),
            (-3, 850),
            (3, 1900),
            (-3, 2400),
            (1, 2400),
        ] {
            let mut play = Play::at(from).await;
            play.transport.lose_answers(true);
            match page {
                true => play.make(0, &[touch(written, i64::from(from))]),
                false => drop(ask(&play, Origin::Mqtt, written, slider)),
            }
            wait(60).await;
            play.transport.lose_answers(false);
            play.transport
                .push(&[Message::status(VOLUME, Value::U8(knob))]);
            wait(after).await;
            play.make(1, &[press(by)]);
            let top = highest(&play.transport, Duration::from_secs(9)).await;
            let case = format!("{written} by a page: {page}, then {by} after {after}");
            let ends = written + by;
            assert_eq!(
                (at(&play.transport), top),
                (ends, ends.max(written)),
                "{case}"
            );
            assert!(!play.told(1), "{case}");
        }
    }
}

/// A write that nothing confirms, another page's gestures behind it, the knob, and more gestures: what the
/// knob does not end is carried out, also where it had to climb by what was known before.
#[tokio::test(start_paused = true)]
async fn what_the_knob_does_not_end_is_carried_out() {
    let drag = |from, to| [VolumeMove::Hold { raw: from }, VolumeMove::Pull { raw: to }];
    // From where, the write, what comes before the knob, the knob, what comes after it, and the end.
    type Story<'a> = (u8, VolumeMove, &'a [VolumeMove], u8, &'a [VolumeMove], i64);
    let stories: [Story; 7] = [
        // Presses up from a lowering, which is no longer owed then.
        (12, press(-10), &[press(110)], 5, &[], 112),
        // A lowering with presses after it, from a level above the safe step.
        (
            94,
            press(14),
            &[],
            103,
            &[&drag(108, 92)[..], &[press(4)]].concat(),
            96,
        ),
        (90, touch(95, 90), &drag(95, 93), 62, &[press(-2)], 60),
        // A level asked for later, below the knob's.
        (23, touch(95, 23), &[], 98, &[touch(96, 95)], 96),
        // The knob goes back to exactly where the volume was.
        (26, press(4), &drag(30, 46), 26, &[], 26),
        (26, press(4), &drag(30, 46), 26, &[press(3)], 29),
        (
            7,
            press(10),
            &[&drag(17, 41)[..], &[press(1)]].concat(),
            7,
            &[],
            8,
        ),
    ];
    for (from, first, before, knob, after, ends) in stories {
        let mut play = Play::at(from).await;
        play.unconfirmed(first).await;
        wait(300).await;
        play.make(1, before);
        wait(200).await;
        turn(&play.transport, knob);
        wait(400).await;
        play.make(1, after);
        highest(&play.transport, Duration::from_secs(9)).await;
        let case = format!("{first:?}, {before:?}, knob {knob}, {after:?}");
        assert_eq!(at(&play.transport), ends, "{case}");
    }
}

/// The terminal's step up and a page's level after it come to the same step, and the knob is turned down
/// between them: only the terminal's is worked out again from there, and the goal is where the page's ends.
#[tokio::test(start_paused = true)]
async fn a_step_worked_out_again_leaves_the_same_step_asked_for_since() {
    let mut play = Play::at(15).await;
    play.unconfirmed(touch(22, 15)).await;
    let up = Command::Set {
        key: "volume".into(),
        value: "up".into(),
        step: 1,
        no_wait: true,
    };
    let writer = &play.handle.writer;
    let _up = writer.submit(Origin::Socket, up, Mode::Ordered);
    wait(400).await;
    turn(&play.transport, 10);
    wait(200).await;
    play.make(0, &[touch(16, 15)]);
    wait(1000).await;
    // Nothing of the terminal's step is ever read back.
    play.transport.lose_answers(true);
    wait(340).await;
    play.transport.lose_answers(false);
    highest(&play.transport, Duration::from_secs(9)).await;
    let steps: Vec<_> = play.transport.written();
    assert_eq!(at(&play.transport), 16, "{steps:?}");
    assert_eq!(
        play.handle.writer.goal().borrow().raw,
        Some(16),
        "{steps:?}"
    );
}

/// The front ends that name a level without gestures, and whether they do it with a slider.
const OLD_WAYS: [(Origin, bool); 3] = [
    (Origin::Mqtt, true),
    (Origin::Mcp, true),
    (Origin::Socket, false),
];

/// `raw` asked for as such by `origin`: with its slider, or as the command line does. Whether it was told
/// that the volume was changed meanwhile.
fn ask(play: &Play, origin: Origin, raw: i64, slider: bool) -> impl Future<Output = bool> + use<> {
    let writer = &play.handle.writer;
    let command = Command::Set {
        key: "volume".into(),
        value: raw.to_string(),
        step: 1,
        no_wait: false,
    };
    let glided = slider.then(|| writer.glide(origin, "volume".into(), raw, Mode::Latest));
    let set = (!slider).then(|| writer.submit(origin, command, Mode::Ordered));
    async move {
        let answer = match (glided, set) {
            (Some(glided), _) => match glided.await {
                Ok(Glided::Refused(answer) | Glided::Landed(answer)) => Some(answer),
                _ => None,
            },
            (_, Some(set)) => match set.await {
                Ok(Outcome::Done(answer)) => Some(answer),
                _ => None,
            },
            _ => None,
        };
        matches!(answer, Some(Response::Error { message, .. }) if message.contains("changed meanwhile"))
    }
}

/// A raise waits behind another control's write, and the knob is turned after it was asked for: that is
/// newer, whichever way it went, and the front end is told. One asked for after the knob goes where it was
/// asked to.
#[tokio::test(start_paused = true)]
async fn a_raise_that_waits_is_over_with_the_knob_whoever_asked() {
    let drag = |to| [VolumeMove::Hold { raw: 13 }, VolumeMove::Pull { raw: to }];
    let pages: [&[VolumeMove]; 5] = [
        &[touch(90, 13)],
        &[touch(110, 13)],
        &drag(60),
        &drag(93),
        &drag(110),
    ];
    for knob in [12, 14, 30] {
        for gestures in pages {
            let mut play = Play::at(13).await;
            let _other = play.lose_other().await;
            wait(140).await;
            play.make(0, gestures);
            wait(300).await;
            turn(&play.transport, knob);
            let top = highest(&play.transport, Duration::from_secs(9)).await;
            let (case, knob) = (format!("{gestures:?}, knob {knob}"), i64::from(knob));
            assert_eq!((at(&play.transport), top), (knob, knob), "{case}");
            assert!(play.told(0), "{case}");
        }
        let raises = OLD_WAYS.map(|(origin, slider)| [(origin, 90, slider), (origin, 110, slider)]);
        for (origin, raw, slider) in raises.concat() {
            for first in [true, false] {
                if !first && slider && raw > 95 {
                    // Answered with where the knob is.
                    continue;
                }
                let play = Play::at(13).await;
                let _other = play.lose_other().await;
                wait(140).await;
                if !first {
                    turn(&play.transport, knob);
                    wait(100).await;
                }
                let told = ask(&play, origin, raw, slider);
                if first {
                    wait(300).await;
                    turn(&play.transport, knob);
                }
                highest(&play.transport, Duration::from_secs(9)).await;
                let ends = if first { i64::from(knob) } else { raw };
                let case = format!("{origin:?} {raw}, knob {knob} after it: {first}");
                assert_eq!(at(&play.transport), ends, "{case}");
                assert_eq!(told.await, first, "{case}");
            }
        }
    }
}

/// So it is behind a write of the volume itself whose report is lost, wherever the knob is by then.
#[tokio::test(start_paused = true)]
async fn a_raise_behind_a_write_that_nothing_confirms_is_over_with_the_knob() {
    let pull = [VolumeMove::Hold { raw: 2 }, VolumeMove::Pull { raw: 60 }];
    let raises: [&[VolumeMove]; 3] = [&[touch(110, 2)], &[touch(90, 2)], &pull];
    for raise in raises {
        for knob in [5, 12, 30] {
            let mut play = Play::at(12).await;
            play.unconfirmed(press(-10)).await;
            wait(240).await;
            play.make(1, raise);
            wait(200).await;
            turn(&play.transport, knob);
            let top = highest(&play.transport, Duration::from_secs(9)).await;
            let (case, knob) = (format!("{raise:?}, knob {knob}"), i64::from(knob));
            assert_eq!((at(&play.transport), top), (knob, knob), "{case}");
            assert!(play.told(1), "{case}");
        }
    }
}

/// A press down goes no higher than from the lowest of what the device last said and what was last written:
/// after a raise whose report is lost too, which the device may never have had.
#[tokio::test(start_paused = true)]
async fn a_press_down_never_raises_the_volume() {
    for (raise, by, ends) in [
        (press(10), -1, 37),
        (touch(90, 38), -4, 34),
        (touch(110, 38), -4, 34),
        (press(-10), -4, 24),
    ] {
        for after in [0, 300, 1500] {
            let mut play = Play::at(38).await;
            play.unconfirmed(raise).await;
            wait(after).await;
            play.make(1, &[press(by)]);
            highest(&play.transport, Duration::from_secs(9)).await;
            let case = format!("{raise:?}, {after} later {by}");
            assert_eq!(at(&play.transport), ends, "{case}");
        }
    }
}

/// Presses of a page that go on from such a raise take over when it was asked for too: with the knob turned
/// after it they count from there, whether they came before the knob or after it.
#[tokio::test(start_paused = true)]
async fn presses_take_no_raise_with_them_over_a_knob_turned_since() {
    for (origin, slider) in OLD_WAYS {
        for (by, knob, late) in [
            (-3, 5, true),
            (3, 5, true),
            (-3, 5, false),
            (3, 5, false),
            (-1, 30, true),
        ] {
            let mut play = Play::at(12).await;
            let _other = play.lose_other().await;
            wait(200).await;
            let _raise = ask(&play, origin, 70, slider);
            wait(100).await;
            if !late {
                play.make(1, &[press(by)]);
                wait(100).await;
            }
            turn(&play.transport, knob);
            wait(200).await;
            if late {
                play.make(1, &[press(by)]);
            }
            let top = highest(&play.transport, Duration::from_secs(9)).await;
            let (ends, knob) = (i64::from(knob) + by, i64::from(knob));
            let case = format!("{origin:?} {slider}, then {by}, knob {knob}, late {late}");
            assert_eq!((at(&play.transport), top), (ends, ends.max(knob)), "{case}");
            assert!(!play.told(1), "{case}");
        }
    }
}

/// A raise that waits at the device's task behind another control's write goes no higher than a lower level
/// that is asked for since, whoever asks: the volume never gets there, and nobody is told of a miss. Presses
/// after it count from it.
#[tokio::test(start_paused = true)]
async fn a_raise_that_was_handed_over_is_held_to_a_lower_level() {
    let raises: [&[VolumeMove]; 3] = [
        &[touch(90, 13)],
        &[touch(110, 13)],
        &[VolumeMove::Hold { raw: 13 }, VolumeMove::Pull { raw: 90 }],
    ];
    let lower = |play: &mut Play, way: Option<(Origin, bool)>| match way {
        Some((origin, slider)) => drop(ask(play, origin, 5, slider)),
        None => play.make(1, &[touch(5, 90)]),
    };
    let ways = OLD_WAYS.map(Some).into_iter().chain([None]);
    for way in ways {
        for raise in raises {
            let mut play = Play::at(13).await;
            let _other = play.lose_other().await;
            play.make(0, raise);
            wait(300).await;
            lower(&mut play, way);
            let top = highest(&play.transport, Duration::from_secs(9)).await;
            assert_eq!((at(&play.transport), top), (5, 13), "{raise:?}, {way:?}");
            assert!(!play.told(0) && !play.told(1), "{raise:?}, {way:?}");
        }
        for (origin, slider) in OLD_WAYS {
            let mut play = Play::at(13).await;
            let _other = play.lose_other().await;
            let raise = ask(&play, origin, 90, slider);
            wait(300).await;
            lower(&mut play, way);
            let top = highest(&play.transport, Duration::from_secs(9)).await;
            assert_eq!((at(&play.transport), top), (5, 13), "{origin:?}, {way:?}");
            assert!(!raise.await, "{origin:?}, {way:?}");
        }
    }
    let most = VolumeMove::Most { raw: 60 };
    for (raise, then, ends) in [
        (90, press(-3), 87),
        (90, touch(60, 90), 60),
        (90, most, 60),
        (110, most, 60),
        (110, VolumeMove::Most { raw: 100 }, 100),
    ] {
        let mut play = Play::at(13).await;
        let _other = play.lose_other().await;
        play.make(0, &[touch(raise, 13)]);
        wait(300).await;
        play.make(1, &[then]);
        highest(&play.transport, Duration::from_secs(9)).await;
        assert_eq!(at(&play.transport), ends, "{raise}, {then:?}");
    }
}

/// The first step of a climb is out and nothing confirms it, and the knob is turned to a level on the way to
/// that step, then to the very step: the climb was over with the first turn. As with any climb that a hand
/// ends, its page sees where the volume is and is told of no miss.
#[tokio::test(start_paused = true)]
async fn a_knob_turned_on_the_way_to_a_climbs_first_step_ends_the_climb() {
    for knobs in [&[93, 95][..], &[80, 95], &[94, 90, 95]] {
        let mut play = Play::at(79).await;
        play.unconfirmed(touch(105, 79)).await;
        for knob in knobs {
            wait(300).await;
            turn(&play.transport, *knob);
        }
        let top = highest(&play.transport, Duration::from_secs(9)).await;
        assert_eq!((at(&play.transport), top), (95, 95), "{knobs:?}");
        assert!(!play.told(0), "{knobs:?}");
    }
}

/// The knob was turned before the command line's steps, and svolder hears of that only while they wait: the
/// goal goes by the knob from then on, and a finger that is put down there drags the volume on from there.
#[tokio::test(start_paused = true)]
async fn the_goal_goes_by_a_knob_heard_of_after_the_steps_that_wait() {
    let mut play = Play::at(63).await;
    let set = |key: &str, value: &str, step| Command::Set {
        key: key.into(),
        value: value.into(),
        step,
        no_wait: false,
    };
    play.unconfirmed(touch(67, 63)).await;
    play.transport.answer_late(Duration::from_millis(300));
    let writer = play.handle.writer.clone();
    let _first = balance(&play.handle);
    let _second = writer.submit(Origin::Web, set("input", "2", 1), Mode::Latest);
    wait(300).await;
    turn(&play.transport, 34);
    wait(300).await;
    let _up = writer.submit(Origin::Socket, set("volume", "up", 3), Mode::Ordered);
    let _down = writer.submit(Origin::Socket, set("volume", "down", 1), Mode::Ordered);
    let shown = || writer.goal().borrow().raw;
    wait(10).await;
    assert_eq!(shown(), Some(62));
    wait(1790).await;
    let goal = shown().expect("a goal");
    assert!((33..=36).contains(&goal), "{goal}");
    let raw = goal + 3;
    let drag = [VolumeMove::Hold { raw: goal }, VolumeMove::Pull { raw }];
    play.make(0, &drag);
    let top = highest(&play.transport, Duration::from_secs(9)).await;
    assert_eq!(at(&play.transport), raw);
    // The three up alone go to 37.
    assert!(top <= raw.max(37), "{top}");
}

/// The volume is at the bottom by what is known, and the knob has just been turned up, the report of that
/// still on its way: a hand that turns the volume down then has the last word, though it asks for nothing
/// new. One that only lets go of the bar asks for nothing at all.
#[tokio::test(start_paused = true)]
async fn a_lowering_at_the_bottom_goes_out_over_a_knob_not_heard_of_yet() {
    let drag = [VolumeMove::Hold { raw: 0 }, VolumeMove::Pull { raw: 0 }];
    for (does, ends) in [
        (&[press(-1)][..], 0),
        (&drag, 0),
        (&[touch(0, 0)], 0),
        (&[VolumeMove::Most { raw: 0 }], 90),
    ] {
        let mut play = Play::at(0).await;
        play.transport.answer_late(Duration::from_millis(100));
        let device = play.transport.device();
        let knob = device
            .lock()
            .map(|mut device| device.set_raw(VOLUME, Value::U8(90)));
        knob.expect("the fake device");
        play.make(0, does);
        wait(20).await;
        play.transport.push(&[volume(90)]);
        wait(12_000).await;
        assert_eq!(at(&play.transport), ends, "{does:?}");
        assert!(!play.told(0), "{does:?}");
    }
}

/// The terminal's bar is moved to a level below the one that was asked for just before, which the device has
/// not shown yet: it is turned down with that, whether the louder one waits in the line, is out with its
/// report lost, or is a climb's. A louder one than that is no lowering, and a bar above three quarters steps
/// up from the level it shows alone. A knob turned below the bar has the last word.
#[tokio::test(start_paused = true)]
async fn a_bar_below_a_level_on_its_way_turns_that_one_down() {
    for waits in [true, false] {
        for (asked, bar, knob, ends) in [
            (92, 54, None, 54),
            (113, 72, None, 72),
            (60, 80, None, 60),
            // The climb of a page whose first step is not confirmed goes no further.
            (113, 99, None, if waits { 113 } else { 95 }),
            (92, 54, Some(4), 4),
        ] {
            let mut play = Play::at(10).await;
            if waits {
                drop(play.lose_other().await);
            }
            play.transport.lose_answers(!waits);
            play.make(0, &[touch(asked, 10)]);
            wait(60).await;
            play.transport.lose_answers(false);
            let writer = play.handle.writer.clone();
            let _bar = writer.set_from(Origin::Socket, "volume".into(), bar, 10, None);
            wait(60).await;
            if let Some(knob) = knob {
                turn(&play.transport, knob);
            }
            wait(12_000).await;
            let case = format!("{asked}, bar {bar}, knob {knob:?}, waits {waits}");
            assert_eq!(at(&play.transport), ends, "{case}");
        }
    }
}

/// Presses down behind such a bar count from it, and leave it where it is in the line, also with the knob
/// turned up before it: whichever the writer takes first, the answer that is lost or the knob's report.
#[tokio::test(start_paused = true)]
async fn presses_down_behind_a_bar_that_waits_do_not_take_it_out() {
    for _ in 0..20 {
        let mut play = Play::at(5).await;
        play.unconfirmed(touch(83, 5)).await;
        wait(300).await;
        turn(&play.transport, 86);
        let _other = balance(&play.handle);
        wait(300).await;
        let writer = play.handle.writer.clone();
        let _bar = writer.set_from(Origin::Socket, "volume".into(), 11, 5, None);
        wait(300).await;
        play.make(0, &[press(-3)]);
        wait(12_000).await;
        assert_eq!(at(&play.transport), 8);
    }
}

/// The terminal's bar turns down what was asked for before it, whatever the volume reads by then: a level that
/// is there already and unconfirmed with steps on top of it, or a touch after a knob that was turned down.
/// And it is over with a knob turned after it, though that is to the very level the bar was moved from.
#[tokio::test(start_paused = true)]
async fn a_bar_turns_down_what_was_asked_before_it_whatever_the_volume_reads() {
    let bar = |play: &Play, raw, from| {
        let writer = &play.handle.writer;
        drop(writer.set_from(Origin::Socket, "volume".into(), raw, from, None));
    };
    let mut play = Play::at(6).await;
    play.transport.lose_answers(true);
    drop(ask(&play, Origin::Mqtt, 64, true));
    wait(60).await;
    play.transport.lose_answers(false);
    let _other = balance(&play.handle);
    wait(1200).await;
    play.make(1, &[press(13)]);
    wait(300).await;
    bar(&play, 8, 6);
    let top = highest(&play.transport, Duration::from_secs(12)).await;
    assert_eq!((at(&play.transport), top), (8, 64));

    let mut play = Play::at(27).await;
    play.unconfirmed(press(-3)).await;
    wait(800).await;
    turn(&play.transport, 17);
    wait(60).await;
    play.make(0, &[touch(114, 17)]);
    wait(900).await;
    bar(&play, 43, 17);
    let top = highest(&play.transport, Duration::from_secs(12)).await;
    assert!(top <= 43, "{top}");

    let mut play = Play::at(25).await;
    play.unconfirmed(touch(112, 25)).await;
    wait(800).await;
    bar(&play, 54, 25);
    wait(500).await;
    turn(&play.transport, 25);
    let top = highest(&play.transport, Duration::from_secs(12)).await;
    assert_eq!((at(&play.transport), top), (25, 25));
}

/// A step waits behind other writes, with a touch behind it, and the knob is turned as the step goes out:
/// the session counts it again from there and says where it wrote it before anything else is said. The
/// touch is over with that knob all the same, at any moment of it.
#[tokio::test(start_paused = true)]
async fn a_touch_behind_a_step_counted_again_is_over_with_the_knob() {
    for phase in (10..34).step_by(2) {
        let mut play = Play::at(16).await;
        play.unconfirmed(touch(63, 16)).await;
        play.transport.answer_late(Duration::from_millis(20));
        wait(900).await;
        turn(&play.transport, 79);
        let writer = play.handle.writer.clone();
        let set = |key: &str, value: &str, step, no_wait| Command::Set {
            key: key.into(),
            value: value.into(),
            step,
            no_wait,
        };
        let socket = |command| writer.submit(Origin::Socket, command, Mode::Ordered);
        let _power = socket(set("power", "on", 1, false));
        // The terminal waits for no report.
        let _mute = socket(set("mute", "on", 1, true));
        wait(600).await;
        let _down = socket(set("volume", "down", 2, false));
        wait(100).await;
        play.make(0, &[touch(108, 77)]);
        wait(330 + phase).await;
        turn(&play.transport, 8);
        let top = highest(&play.transport, Duration::from_secs(12)).await;
        assert!(top <= 8, "{top} at {phase}");
    }
}

/// `value` asked for of the control `key` over the socket, as the terminal does where it waits for no report.
fn socket(play: &Play, key: &str, value: &str, no_wait: bool) {
    let command = Command::Set {
        key: key.into(),
        value: value.into(),
        step: 1,
        no_wait,
    };
    let writer = &play.handle.writer;
    drop(writer.submit(Origin::Socket, command, Mode::Ordered));
}

/// The knob is turned away and back to the level from before a raise that nothing confirms, all while the
/// session waits for that: the writer hears one level, the old one, and that is a turn. What waits from
/// before it is over, and presses after it count from there.
#[tokio::test(start_paused = true)]
async fn a_knob_turned_away_and_back_while_a_write_waits_is_a_turn() {
    let down = |play: &Play| {
        let command = Command::Set {
            key: "volume".into(),
            value: "down".into(),
            step: 10,
            no_wait: false,
        };
        let writer = &play.handle.writer;
        drop(writer.submit(Origin::Socket, command, Mode::Ordered));
    };
    for (way, bar) in [(None, true), (None, false)]
        .into_iter()
        .chain(OLD_WAYS.map(|way| (Some(way), false)))
    {
        // Whether the writer takes the answer or the level first is chance.
        for _ in 0..12 {
            let mut play = Play::at(6).await;
            play.transport.lose_answers(true);
            drop(ask(&play, Origin::Mqtt, 34, true));
            wait(60).await;
            play.transport.lose_answers(false);
            play.transport.answer_late(Duration::from_millis(80));
            wait(410).await;
            down(&play);
            wait(530).await;
            match way {
                Some((origin, slider)) => drop(ask(&play, origin, 12, slider)),
                None if bar => {
                    let writer = &play.handle.writer;
                    drop(writer.set_from(Origin::Socket, "volume".into(), 12, 6, None));
                }
                None => play.make(1, &[touch(12, 0)]),
            }
            wait(520).await;
            turn(&play.transport, 5);
            socket(&play, "mute", "on", false);
            wait(80).await;
            turn(&play.transport, 6);
            wait(100).await;
            socket(&play, "mute", "off", true);
            wait(370).await;
            play.make(0, &[press(3)]);
            let top = highest(&play.transport, Duration::from_secs(8)).await;
            assert_eq!((at(&play.transport), top), (3, 6), "{way:?} {bar}");
        }
    }
}

/// svolder's own steps away from a level and back to it are no turn of a hand, nor is the level said again
/// as a mute begins and ends: a raise that waits behind them is written.
#[tokio::test(start_paused = true)]
async fn a_level_left_and_met_again_with_no_hand_in_it_is_no_turn() {
    for (late, phase) in [20, 80, 300]
        .into_iter()
        .flat_map(|late| (0..200).step_by(20).map(move |phase| (late, phase)))
    {
        for no_wait in [true, false] {
            let play = Play::at(20).await;
            play.transport.answer_late(Duration::from_millis(late));
            socket(&play, "volume", "up", no_wait);
            socket(&play, "volume", "down", no_wait);
            wait(phase).await;
            drop(ask(&play, Origin::Mqtt, 40, true));
            wait(6000).await;
            assert_eq!(at(&play.transport), 40, "{late} {phase} {no_wait}");
        }
        let play = Play::at(20).await;
        play.transport.answer_late(Duration::from_millis(late));
        socket(&play, "mute", "on", false);
        wait(phase).await;
        play.transport.push(&[volume(20)]);
        socket(&play, "mute", "off", false);
        drop(ask(&play, Origin::Mqtt, 40, true));
        wait(phase).await;
        play.transport.push(&[volume(20)]);
        wait(6000).await;
        assert_eq!(at(&play.transport), 40, "a mute: {late} {phase}");
    }
}

/// Levels that wait one behind the other go no higher than the lowest asked for after them, whoever asks:
/// on a link that loses nothing the volume never gets above that, and nobody is told of a miss.
#[tokio::test(start_paused = true)]
async fn a_level_that_waits_is_held_to_a_lower_one_behind_it() {
    for way in OLD_WAYS.map(Some).into_iter().chain([None]) {
        let mut play = Play::at(13).await;
        play.transport.answer_late(Duration::from_millis(100));
        let _other = balance(&play.handle);
        let first = ask(&play, Origin::Socket, 59, false);
        let second = ask(&play, Origin::Socket, 76, false);
        wait(30).await;
        match way {
            Some((origin, slider)) => drop(ask(&play, origin, 47, slider)),
            None => play.make(1, &[touch(47, 76)]),
        }
        let top = highest(&play.transport, Duration::from_secs(3)).await;
        assert_eq!((at(&play.transport), top), (47, 47), "{way:?}");
        assert!(!first.await && !second.await && !play.told(1), "{way:?}");
    }
}

/// On a link that loses nothing every gesture counts, and no page is told of anything.
#[tokio::test(start_paused = true)]
async fn on_a_good_link_every_gesture_counts_and_nothing_is_told() {
    let hold = |raw| VolumeMove::Hold { raw };
    let pull = |raw| VolumeMove::Pull { raw };
    let up = [40, 45, 50, 60, 70, 80, 90].map(pull);
    let down = [90, 80, 60, 45, 30].map(pull);
    for (from, knob, gestures, apart, ends) in [
        (40, None, &[press(1); 3][..], 5, 43),
        (40, None, &[press(1); 20], 45, 60),
        (90, None, &[press(1); 12], 45, 102),
        (40, None, &[&[hold(40)], &up[..]].concat(), 20, 90),
        (40, None, &[&[hold(40)], &up[..], &down].concat(), 20, 30),
        (
            90,
            None,
            &[hold(90), pull(100), pull(105), pull(110)],
            20,
            110,
        ),
        (40, Some(60), &[press(1); 1], 0, 61),
        (40, Some(20), &[press(1); 3], 15, 23),
        (40, Some(60), &[hold(60), pull(70)], 20, 70),
        (60, None, &[touch(110, 60), press(1), press(1)], 300, 112),
        (
            40,
            None,
            &[touch(70, 40), touch(30, 70), touch(80, 30)],
            10,
            80,
        ),
    ] {
        let mut play = Play::at(from).await;
        if let Some(knob) = knob {
            turn(&play.transport, knob);
            // Its report is just in.
            wait(35).await;
        }
        for gesture in gestures {
            play.make(0, &[*gesture]);
            wait(apart).await;
            assert!(!play.told(0), "{gestures:?}");
        }
        for _ in 0..90 {
            wait(100).await;
            assert!(!play.told(0), "{gestures:?}");
        }
        assert_eq!(at(&play.transport), ends, "{gestures:?}");
    }
}

/// The volume never ends above the device's last word where the gestures after that only lower it.
#[tokio::test(start_paused = true)]
async fn what_only_lowers_never_ends_above_the_last_word() {
    let lowers = [
        press(-1),
        touch(60, 90),
        touch(3, 90),
        VolumeMove::Pull { raw: 85 },
        VolumeMove::Most { raw: 80 },
        VolumeMove::Stop,
    ];
    for raise in [touch(90, 13), press(9)] {
        for knob in [0, 20, 70] {
            for (one, other) in lowers.iter().zip(lowers.iter().cycle().skip(1)) {
                let mut play = Play::at(13).await;
                play.unconfirmed(raise).await;
                play.make(0, &[VolumeMove::Hold { raw: 90 }]);
                wait(390).await;
                let _other = balance(&play.handle);
                wait(100).await;
                turn(&play.transport, knob);
                wait(1).await;
                play.make(0, &[*one]);
                play.make(1, &[*other]);
                let top = highest(&play.transport, Duration::from_secs(5)).await;
                let case = format!("{raise:?} {one:?} {other:?}, knob {knob}");
                assert_eq!(top, i64::from(knob), "{case}");
            }
        }
    }
}
