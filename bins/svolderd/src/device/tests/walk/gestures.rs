// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Numbered gestures on a device that takes its time: a lowering that a lost link ends on its way.

use svolder_ipc::{VolumeGesture, VolumeGestures, VolumeMove};

use super::*;

impl Rig {
    /// The gesture `n` of a page.
    async fn gesture(&self, n: u64, does: VolumeMove) {
        self.gesture_of("p", n, does).await;
    }

    /// The gesture `n` of the page `from`.
    pub(super) async fn gesture_of(&self, from: &str, n: u64, does: VolumeMove) {
        let sent = VolumeGestures {
            from: from.into(),
            run: None,
            gestures: vec![VolumeGesture { n, does }],
        };
        let taken = self.handle.writer.gestures(Origin::Web, sent, 127);
        assert_eq!(taken.await.expect("an answer").taken, n);
    }
}

/// A page touches 8 on a volume at 92, and the link is lost `walked` ms later: the rig then, and the goal.
async fn cut_on_the_way(walked: u64, heard: bool) -> Rig {
    let rig = Rig::at(92, KARA).await;
    if !heard {
        // A Kara doesn't hear a write that comes right after a report.
        rig.transport.turn(VOLUME, 91);
        tokio::time::sleep(ms(40)).await;
    }
    let level = VolumeMove::Level { raw: 8, shown: 92 };
    rig.gesture(1, level).await;
    tokio::time::sleep(ms(walked)).await;
    rig.transport.sever();
    rig
}

impl Rig {
    /// Turn the knob to `raw` with nobody hearing of it.
    fn turn_unheard(&self, raw: i64) {
        let now = tokio::time::Instant::now().into_std();
        let device = self.transport.device();
        device.lock().expect("device mutex").turn(VOLUME, raw, now);
    }

    /// Watch the volume over `span`: neither it nor its goal goes up. The goal at the end.
    async fn falls(&self, span: u64) -> Option<i64> {
        let goal = self.handle.writer.goal();
        let (mut level, mut last) = (self.level(), goal.borrow().raw);
        for _ in 0..span / 5 {
            tokio::time::sleep(ms(5)).await;
            let (now, to) = (self.level(), goal.borrow().raw);
            assert!(now <= level, "{level} to {now}");
            assert!(to <= last, "goal {last:?} to {to:?}");
            (level, last) = (now, to);
        }
        last
    }
}

/// A volume on its way down as the link is lost goes on to where it was asked, whether the device had
/// heard that yet or not, and what the page does next goes on from there.
#[tokio::test(start_paused = true)]
async fn a_lowering_on_its_way_as_the_link_is_lost_goes_on() {
    for heard in [true, false] {
        for walked in [20, 100, 310, 330, 400, 3000, 14_000] {
            let rig = cut_on_the_way(walked, heard).await;
            assert_eq!(rig.falls(60_000).await, Some(8), "{walked} {heard}");
            assert_eq!(rig.level(), 8, "{walked} {heard}");

            let rig = cut_on_the_way(walked, heard).await;
            let mut feed = rig.handle.feed.clone();
            let back = feed.wait_for(|feed| feed.connected && feed.current(VOLUME).is_some());
            drop(back.await.expect("the actor runs"));
            let shown = rig.level();
            rig.gesture(2, VolumeMove::Hold { raw: shown }).await;
            rig.gesture(3, VolumeMove::Pull { raw: shown - 6 }).await;
            rig.gesture(4, VolumeMove::Press { by: -1 }).await;
            assert_eq!(rig.falls(60_000).await, Some(7), "{walked} {heard}");
            assert_eq!(rig.level(), 7, "{walked} {heard}");
        }
    }
}

/// So does a lower level right behind such a one, whether the link broke before it was out or after.
#[tokio::test(start_paused = true)]
async fn a_lowering_behind_one_on_its_way_goes_on_after_a_lost_link() {
    for walked in [1, 5, 10, 20, 40, 80, 300, 1000] {
        let rig = Rig::at(66, KARA).await;
        let level = VolumeMove::Level { raw: 39, shown: 66 };
        rig.gesture(1, level).await;
        tokio::time::sleep(ms(13)).await;
        let level = VolumeMove::Level { raw: 9, shown: 39 };
        rig.gesture_of("q", 1, level).await;
        tokio::time::sleep(ms(walked)).await;
        rig.transport.sever();
        assert_eq!(rig.falls(60_000).await, Some(9), "{walked}");
        assert_eq!(rig.level(), 9, "{walked}");
    }
}

/// A press up in the middle of such a lowering is in what goes on, or was never heard and is told; a
/// touch where the volume goes changes nothing.
#[tokio::test(start_paused = true)]
async fn a_press_up_in_the_middle_of_a_lowering_goes_on_with_it() {
    let same = VolumeMove::Level { raw: 8, shown: 8 };
    for (does, up) in [(VolumeMove::Press { by: 1 }, 1), (same, 0)] {
        for walked in [1, 20, 60, 150, 240, 280, 310, 330, 1000] {
            let rig = Rig::at(92, KARA).await;
            let level = VolumeMove::Level { raw: 8, shown: 92 };
            rig.gesture(1, level).await;
            tokio::time::sleep(ms(3000)).await;
            rig.gesture(2, does).await;
            tokio::time::sleep(ms(walked)).await;
            rig.transport.sever();
            let end = rig.falls(60_000).await;
            let goal = rig.handle.writer.goal().borrow().clone();
            let told = goal.hands[0].missed.is_some();
            let asked = if told { 8 } else { 8 + up };
            assert_eq!((end, rig.level()), (Some(asked), asked), "{walked} {up}");
        }
    }
}

/// A knob turned up while the link is lost came last: the volume stays there, and the page is told.
#[tokio::test(start_paused = true)]
async fn a_knob_turned_up_while_the_link_is_lost_stays() {
    let rig = cut_on_the_way(3000, true).await;
    rig.transport.turn(VOLUME, 100);
    tokio::time::sleep(ms(30_000)).await;
    assert_eq!(rig.level(), 100);
    let goal = rig.handle.writer.goal().borrow().clone();
    assert_eq!(goal.raw, Some(100));
    assert_eq!(goal.hands[0].missed.as_ref().map(|on| on.n), Some(1));
}

/// A higher level that another front end asked for on the way came last: nothing goes below that.
#[tokio::test(start_paused = true)]
async fn a_higher_level_asked_for_on_the_way_down_is_where_it_ends() {
    let rig = Rig::at(92, KARA).await;
    let level = VolumeMove::Level { raw: 8, shown: 92 };
    rig.gesture(1, level).await;
    tokio::time::sleep(ms(3000)).await;
    drop(rig.to(Way::Slider, 40, 1));
    tokio::time::sleep(ms(3000)).await;
    assert_eq!(rig.handle.writer.goal().borrow().raw, Some(40));
    rig.transport.sever();
    tokio::time::sleep(ms(60_000)).await;
    assert_eq!(rig.level(), 40);
}

/// A link that stays away ends it after ten seconds, and every page is told that lowered the volume.
#[tokio::test(start_paused = true)]
async fn a_lowering_on_its_way_is_given_up_ten_seconds_after_the_link() {
    let rig = Rig::at(92, KARA).await;
    let level = VolumeMove::Level { raw: 8, shown: 92 };
    rig.gesture(1, level).await;
    tokio::time::sleep(ms(3000)).await;
    rig.gesture_of("q", 1, VolumeMove::Press { by: -1 }).await;
    tokio::time::sleep(ms(1000)).await;
    rig.transport.go_away_after(Duration::ZERO);
    rig.transport.sever();
    let missed = || {
        let goal = rig.handle.writer.goal().borrow().clone();
        let hands = goal.hands.into_iter();
        let missed = hands.filter_map(|on| on.missed.map(|missed| missed.n));
        missed.collect::<Vec<_>>()
    };
    tokio::time::sleep(ms(9900)).await;
    assert!(missed().is_empty());
    tokio::time::sleep(ms(200)).await;
    assert_eq!(missed(), [1, 1]);
}

/// A lowering that the device takes no notice of for so long that it is given up is told: before it
/// was on its way, and in the middle of that.
#[tokio::test(start_paused = true)]
async fn a_lowering_that_a_kara_does_not_take_is_told() {
    let deaf = Manner {
        deaf: 40_000,
        on_the_way: false,
        ..KARA
    };
    for walked in [0, 3000] {
        let rig = Rig::of(92, deaf, |device| device.deaf_after_hands(true)).await;
        if walked > 0 {
            let level = VolumeMove::Level { raw: 60, shown: 92 };
            rig.gesture(1, level).await;
            tokio::time::sleep(ms(walked)).await;
        }
        rig.transport.turn(INPUT, 2);
        tokio::time::sleep(ms(400)).await;
        let shown = rig.handle.writer.goal().borrow().raw.expect("a goal");
        let level = VolumeMove::Level { raw: 8, shown };
        rig.gesture(2, level).await;
        tokio::time::sleep(ms(45_000)).await;
        let goal = rig.handle.writer.goal().borrow().clone();
        assert_eq!((goal.raw, rig.level()), (Some(shown), shown), "{walked}");
        let missed = goal.hands[0].missed.as_ref().map(|on| on.n);
        assert_eq!(missed, Some(2), "{walked}");
    }
}

/// So is one that the device did not hear behind another, with the reports of both lost.
#[tokio::test(start_paused = true)]
async fn a_lowering_behind_one_whose_reports_are_lost_is_told() {
    let deaf = Manner {
        deaf: 40_000,
        on_the_way: false,
        ..KARA
    };
    let rig = Rig::at(92, deaf).await;
    rig.transport.lose_answers(true);
    let level = VolumeMove::Level { raw: 88, shown: 92 };
    rig.gesture(1, level).await;
    tokio::time::sleep(ms(1300)).await;
    let level = VolumeMove::Level { raw: 80, shown: 88 };
    rig.gesture(2, level).await;
    tokio::time::sleep(ms(1500)).await;
    rig.transport.lose_answers(false);
    tokio::time::sleep(ms(45_000)).await;
    let goal = rig.handle.writer.goal().borrow().clone();
    assert_eq!((goal.raw, rig.level()), (Some(88), 88));
    let missed = goal.hands[0].missed.as_ref().map(|on| on.n);
    assert_eq!(missed, Some(2));
}

/// The session counts a press that waits again from a knob turned meanwhile. A press that comes in the
/// same moment goes on from there, and not from where the one before it was going.
#[tokio::test(start_paused = true)]
async fn a_press_goes_on_from_one_that_was_counted_again() {
    for after in 0..12 {
        for _ in 0..8 {
            let rig = Rig::at(63, KARA).await;
            rig.gesture(1, VolumeMove::Press { by: 3 }).await;
            tokio::time::sleep(ms(117)).await;
            rig.gesture(2, VolumeMove::Press { by: 3 }).await;
            tokio::time::sleep(ms(154)).await;
            rig.transport.turn(VOLUME, 50);
            for _ in 0..after {
                tokio::task::yield_now().await;
            }
            rig.gesture(3, VolumeMove::Press { by: 1 }).await;
            tokio::time::sleep(ms(20_000)).await;
            let end = rig.level();
            assert!((50..=54).contains(&end), "{after} {end}");
        }
    }
}

/// A pointer that took hold just as the knob was turned down does not bring the volume back up, whatever
/// becomes of the press before it.
#[tokio::test(start_paused = true)]
async fn a_pointer_leaves_the_volume_where_the_knob_was_turned_down() {
    for _ in 0..24 {
        // One that hears no write right after its knob was turned, so not that press either.
        let rig = Rig::of(115, KARA, |device| device.deaf_after_hands(true)).await;
        rig.transport.answer_late(ms(80));
        rig.transport.turn_late(true);
        rig.transport.turn(VOLUME, 25);
        tokio::time::sleep(ms(1)).await;
        rig.gesture(1, VolumeMove::Press { by: -1 }).await;
        tokio::time::sleep(ms(53)).await;
        rig.gesture(2, VolumeMove::Hold { raw: 114 }).await;
        tokio::time::sleep(ms(45)).await;
        rig.gesture(3, VolumeMove::Pull { raw: 111 }).await;
        tokio::time::sleep(ms(80)).await;
        rig.gesture(4, VolumeMove::Pull { raw: 107 }).await;
        tokio::time::sleep(ms(30_000)).await;
        assert!((24..=25).contains(&rig.level()), "{}", rig.level());
    }
}

/// A level that the session is not sure of any more is no place to go on from: a press after the knob
/// was turned down goes from there.
#[tokio::test(start_paused = true)]
async fn a_press_after_a_knob_goes_from_where_that_left_the_volume() {
    let rig = Rig::at(65, KARA).await;
    rig.transport.answer_late(ms(5));
    let level = VolumeMove::Level { raw: 67, shown: 65 };
    rig.gesture(1, level).await;
    for (n, after) in [(2, 56), (3, 124)] {
        tokio::time::sleep(ms(after)).await;
        rig.gesture(n, VolumeMove::Press { by: -1 }).await;
    }
    tokio::time::sleep(ms(885)).await;
    rig.transport.turn(VOLUME, 55);
    for (n, after) in [(4, 32), (5, 45)] {
        tokio::time::sleep(ms(after)).await;
        rig.gesture(n, VolumeMove::Press { by: 1 }).await;
    }
    tokio::time::sleep(ms(20_000)).await;
    assert_eq!(rig.level(), 57);
}

/// A raise that still waits in the session as the device answers late is on its way for a Stop: what is
/// left of it is not written.
#[tokio::test(start_paused = true)]
async fn a_stop_takes_back_a_raise_that_waits_for_a_late_answer() {
    let rig = Rig::at(77, KARA).await;
    rig.transport.answer_late(ms(1_750));
    for (n, after) in [(1, 0), (2, 93), (3, 58), (4, 282)] {
        tokio::time::sleep(ms(after)).await;
        rig.gesture(n, VolumeMove::Press { by: 1 }).await;
    }
    tokio::time::sleep(ms(1_800)).await;
    rig.gesture(5, VolumeMove::Stop).await;
    tokio::time::sleep(ms(20_000)).await;
    assert_eq!(rig.level(), 78);
}

/// That a step was counted again says nothing of a later write of the same step, also before the session
/// has that one: it is where the volume goes until it is told to go no higher.
#[tokio::test(start_paused = true)]
async fn an_older_count_says_nothing_of_the_same_step_asked_for_later() {
    for _ in 0..24 {
        let rig = Rig::at(63, KARA).await;
        rig.gesture(1, VolumeMove::Press { by: 3 }).await;
        tokio::time::sleep(ms(117)).await;
        rig.gesture(2, VolumeMove::Press { by: 3 }).await;
        tokio::time::sleep(ms(154)).await;
        rig.transport.turn(VOLUME, 50);
        tokio::time::sleep(ms(10_000)).await;
        assert_eq!(rig.level(), 53, "69 was counted again");
        tokio::join!(
            rig.gesture_of("a", 1, VolumeMove::Level { raw: 69, shown: 53 }),
            rig.gesture_of("b", 1, VolumeMove::Most { raw: 60 }),
        );
        tokio::time::sleep(ms(20_000)).await;
        assert_eq!(rig.level(), 60);
    }
}

/// A drag whose first step the Kara does not hear goes on to where the pointer went: that the volume is
/// still where it was is no other hand's doing.
#[tokio::test(start_paused = true)]
async fn a_drag_goes_on_when_its_first_step_is_not_heard() {
    let rig = Rig::of(15, KARA, |device| device.deaf_after_hands(true)).await;
    rig.gesture(1, VolumeMove::Hold { raw: 15 }).await;
    rig.turn_unheard(16);
    rig.turn_unheard(15);
    rig.gesture(2, VolumeMove::Pull { raw: 19 }).await;
    tokio::time::sleep(ms(70)).await;
    rig.gesture(3, VolumeMove::Pull { raw: 28 }).await;
    tokio::time::sleep(ms(30_000)).await;
    assert_eq!(rig.level(), 28);
}

/// Of a raise that the session gives up its front end is told, also where the volume has reported
/// levels meanwhile that it passes on its way to the one before.
#[tokio::test(start_paused = true)]
async fn a_raise_that_is_given_up_behind_a_lowering_is_told() {
    let rig = Rig::at(60, KARA).await;
    rig.transport.lose_answers(true);
    let level = VolumeMove::Level { raw: 45, shown: 60 };
    rig.gesture(1, level).await;
    tokio::time::sleep(ms(24)).await;
    rig.turn_unheard(65);
    tokio::time::sleep(ms(306)).await;
    let level = VolumeMove::Level { raw: 92, shown: 45 };
    rig.gesture(2, level).await;
    tokio::time::sleep(ms(40)).await;
    rig.transport.lose_answers(false);
    tokio::time::sleep(ms(30_000)).await;
    let goal = rig.handle.writer.goal().borrow().clone();
    let told = goal.hands.iter().any(|hand| hand.missed.is_some());
    assert!(told || rig.level() == 92, "{} {goal:?}", rig.level());
}

/// A climb whose step the session gives up is not done, and its front end is told.
#[tokio::test(start_paused = true)]
async fn a_climb_that_the_session_gives_up_is_told() {
    let rig = Rig::at(96, KARA).await;
    rig.gesture(1, VolumeMove::Press { by: 12 }).await;
    tokio::time::sleep(ms(700)).await;
    rig.transport.lose_answers(true);
    tokio::time::sleep(ms(30_000)).await;
    let goal = rig.handle.writer.goal().borrow().clone();
    let told = goal.hands.iter().any(|hand| hand.missed.is_some());
    assert!(told, "{} {goal:?}", rig.level());
}
