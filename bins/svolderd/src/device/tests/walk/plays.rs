// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! A page, other front ends, the knob and the link in close succession, on a device that takes its time:
//! where the volume ends.

use svolder_ipc::VolumeMove::{self, *};

use super::*;

/// One thing that happens.
#[derive(Debug, Clone, Copy)]
enum On {
    /// A page does this.
    Page(VolumeMove),
    /// Another front end asks for this level.
    Other(i64),
    /// One that asks this way does.
    By(Way, i64),
    /// One that waits for no answer asks for so many steps.
    Steps(i64),
    Knob(i64),
    Cut,
    /// The reports are lost from now on, or no more.
    Lost(bool),
    /// They take this many ms from now on.
    Late(u64),
}

use On::{By, Cut, Knob, Late, Lost, Other, Page, Steps};

/// Where the volume stands, what happens and when, and where it ends.
type Story<'a> = (u8, &'a [(u64, On)], i64);

const fn touch(raw: i64, shown: i64) -> VolumeMove {
    Level { raw, shown }
}

/// A volume at `raw` after `story`, each with its time in ms, on a device a write takes `there` ms to
/// and a report `back` ms from: the rig, and the loudest it was.
async fn play(raw: u8, there: u64, back: u64, story: &[(u64, On)]) -> (Rig, i64) {
    let manner = Manner { late: back, ..KARA };
    let rig = Rig::of(raw, manner, |device| device.deaf_after_hands(true)).await;
    rig.transport.land_late(ms(there));
    rig.transport.turn_late(true);
    let began = Instant::now();
    let mut count = 0;
    let mut loudest = 0;
    for (at, on) in story {
        loudest = loudest.max(rig.loudest(began + ms(*at) - Instant::now()).await);
        match on {
            Page(does) => {
                count += 1;
                rig.gesture_of("a", count, *does).await;
            }
            Other(to) => drop(rig.to(Way::Command, *to, 1)),
            By(way, to) => drop(rig.to(*way, *to, *at)),
            Steps(by) => drop(rig.step(*by, true)),
            Knob(to) => rig.transport.turn(VOLUME, *to),
            Cut => rig.transport.sever(),
            Lost(lost) => rig.transport.lose_answers(*lost),
            Late(late) => rig.transport.answer_late(ms(*late)),
        }
    }
    loudest = loudest.max(rig.loudest(ms(60_000)).await);
    let goal = rig.handle.writer.goal().borrow().raw;
    assert_eq!(goal, Some(rig.level()), "the goal is where it stands");
    (rig, loudest)
}

/// Where that volume ends.
async fn end(raw: u8, there: u64, back: u64, story: &[(u64, On)]) -> i64 {
    play(raw, there, back, story).await.0.level()
}

/// A page's lowering to a level that another front end's write goes below already is carried out where
/// the link is lost before that one is out, on its way to the device, or as the volume walks down.
#[tokio::test(start_paused = true)]
async fn a_lowering_that_a_write_had_met_is_carried_out_where_the_link_is_lost() {
    for does in [touch(30, 60), Most { raw: 30 }] {
        for cut in [1, 5, 20, 60, 120, 190, 400, 900, 3000] {
            let story = [
                (100, Other(58)),
                (105, Other(20)),
                (110, Page(does)),
                (110 + cut, Cut),
            ];
            let (rig, loudest) = play(60, 10, 30, &story).await;
            let missed = rig.handle.writer.goal().borrow().hands[0].missed.clone();
            assert!(rig.level() <= 30, "{does:?} {cut}: {}", rig.level());
            assert_eq!((loudest, missed), (60, None), "{does:?} {cut}");
        }
    }
}

/// Where the device takes no notice of that write until it is given up, or the link stays away with the
/// volume on its way down, the page is told that its lowering was not carried out.
#[tokio::test(start_paused = true)]
async fn a_lowering_that_a_write_had_met_is_told_where_that_is_given_up() {
    let deaf = Manner {
        deaf: 40_000,
        on_the_way: false,
        ..KARA
    };
    for does in [
        &[touch(30, 92)][..],
        &[Most { raw: 30 }],
        &[Hold { raw: 92 }, Pull { raw: 30 }],
    ] {
        for away in [false, true] {
            let manner = if away { KARA } else { deaf };
            let rig = Rig::of(92, manner, |device| device.deaf_after_hands(true)).await;
            if !away {
                rig.transport.turn(INPUT, 2);
                tokio::time::sleep(ms(400)).await;
            }
            drop(rig.to(Way::Command, 20, 1));
            tokio::time::sleep(ms(if away { 1500 } else { 20 })).await;
            for (n, does) in (1..).zip(does) {
                rig.gesture_of("a", n, *does).await;
            }
            if away {
                rig.transport.go_away_after(Duration::ZERO);
                rig.transport.sever();
            }
            tokio::time::sleep(ms(35_000)).await;
            assert!(rig.level() > 30 || away, "{does:?}");
            let missed = rig.handle.writer.goal().borrow().hands[0].missed.clone();
            let last = u64::try_from(does.len()).expect("a few");
            assert_eq!(missed.map(|on| on.n), Some(last), "{does:?} {away}");
        }
    }
}

/// A lower level asked for just after the knob was turned far up is carried out, though the device was
/// deaf to it and reports that turn only then.
#[tokio::test(start_paused = true)]
async fn a_lowering_behind_a_far_turn_up_is_carried_out() {
    let story = [
        (136, By(Way::Unwaited, 57)),
        (1292, Other(109)),
        (2230, Knob(125)),
        (2251, By(Way::Dial, 31)),
    ];
    assert_eq!(end(11, 20, 80, &story).await, 31);
}

/// So is one behind a turn down that still leaves the volume above it, where the reports come late for a
/// while.
#[tokio::test(start_paused = true)]
async fn a_lowering_behind_a_turn_down_is_carried_out_while_reports_are_late() {
    let story = [
        (125, By(Way::Dial, 95)),
        (256, By(Way::Slider, 64)),
        (821, Knob(24)),
        (955, Steps(3)),
        (1728, Late(1502)),
        (1795, Knob(22)),
        (1903, By(Way::Unwaited, 0)),
        (2091, Late(30)),
    ];
    assert_eq!(end(88, 40, 30, &story).await, 0);
}

/// So is one where reports are late and then lost, and no hand is on the knob.
#[tokio::test(start_paused = true)]
async fn a_lowering_is_carried_out_through_late_and_lost_reports() {
    let story = [
        (72, Late(1706)),
        (138, By(Way::Slider, 84)),
        (153, Steps(-1)),
        (334, Steps(-1)),
        (449, Lost(true)),
        (584, Lost(false)),
        (739, By(Way::Bar, 86)),
        (767, By(Way::Slider, 61)),
        (809, Late(30)),
        (1113, Lost(true)),
        (1988, Lost(false)),
    ];
    assert_eq!(end(95, 10, 30, &story).await, 61);
}

/// Whoever lowers the volume on a page's lowering that is on its way, the lower level is what the device
/// is taken to after the link was lost.
#[tokio::test(start_paused = true)]
async fn what_anyone_lowers_further_is_carried_out_where_the_link_is_lost() {
    for (lower, ends) in [(Other(10), 10), (Steps(-20), 20), (By(Way::Slider, 10), 10)] {
        for cut in [1401, 1500, 2000, 3000] {
            let story = [(1000, Page(touch(40, 60))), (1400, lower), (cut, Cut)];
            let (rig, loudest) = play(60, 10, 12, &story).await;
            assert_eq!((rig.level(), loudest), (ends, 60), "{lower:?} {cut}");
        }
    }
}

/// A page's lowering that finds the volume on its way up is written again on the next link, though the
/// volume went up some more first and nobody heard that.
#[tokio::test(start_paused = true)]
async fn a_lowering_in_the_middle_of_a_raise_outlives_a_lost_link() {
    for unheard in [620, 700, 750] {
        for cut in [850, 940, 1030, 1089] {
            let story = [
                (144, Page(VolumeMove::Press { by: 2 })),
                (550, Page(touch(30, 35))),
                (unheard, Lost(true)),
                (840, Lost(false)),
                (cut, Cut),
            ];
            assert_eq!(end(33, 10, 150, &story).await, 30, "{unheard} {cut}");
        }
    }
}

/// A raise that nothing has confirmed yet, or that waits, is over once the knob is turned after it, on a
/// Kara as on every other device, and presses go on from where the knob is.
#[tokio::test(start_paused = true)]
async fn a_raise_is_over_with_a_knob_turned_after_it() {
    let hold = |raw| Page(Hold { raw });
    let pull = |raw| Page(Pull { raw });
    let up = Page(touch(80, 30));
    let press = |by| Page(Press { by });
    let lost: [(u64, On); 5] = [
        (0, Lost(true)),
        (10, up),
        (900, Lost(false)),
        (1000, Knob(30)),
        (2000, press(2)),
    ];
    let drag: [(u64, On); 4] = [
        (0, Page(touch(120, 60))),
        (4000, Knob(40)),
        (4500, hold(120)),
        (4550, pull(125)),
    ];
    let stories: [Story; 10] = [
        // On the way up, and before the device had the write.
        (30, &[(0, up), (900, Knob(20))], 20),
        (30, &[(0, up), (900, Knob(30))], 30),
        (30, &[(0, up), (20, Knob(20))], 20),
        (30, &[(0, up), (900, Knob(20)), (1500, press(2))], 22),
        (30, &[(0, hold(30)), (50, pull(80)), (900, Knob(20))], 20),
        (30, &lost, 32),
        (60, &drag, 40),
        (30, &[(0, Other(80)), (900, Knob(20))], 20),
        (30, &[(0, By(Way::Slider, 80)), (900, Knob(20))], 20),
        (60, &[(0, By(Way::Assistant, 110)), (900, Knob(20))], 20),
    ];
    for (level, story, ends) in stories {
        assert_eq!(
            end(level, 30, 30, story).await,
            ends,
            "from {level}, {story:?}"
        );
    }
}

/// Where nothing is lost every gesture counts on a Kara too, on its way and at rest, and no page is told
/// of anything.
#[tokio::test(start_paused = true)]
async fn where_nothing_is_lost_every_gesture_counts() {
    let press = |by| Page(Press { by });
    let hold = |raw| Page(Hold { raw });
    let pull = |raw| Page(Pull { raw });
    let stories: [Story; 7] = [
        (40, &[(0, press(1)), (5, press(1)), (10, press(1))], 43),
        (
            40,
            &[
                (0, hold(40)),
                (50, pull(50)),
                (100, pull(60)),
                (900, pull(70)),
                (950, pull(35)),
            ],
            35,
        ),
        (
            40,
            &[
                (0, hold(40)),
                (50, pull(50)),
                (900, pull(60)),
                (2500, pull(70)),
            ],
            70,
        ),
        (40, &[(0, Knob(50)), (40, press(1))], 51),
        (40, &[(0, Knob(30)), (300, press(1)), (350, press(1))], 32),
        (
            90,
            &[
                (0, Page(touch(104, 90))),
                (1500, press(1)),
                (2500, press(1)),
            ],
            106,
        ),
        (
            40,
            &[(0, Page(touch(60, 40))), (600, press(1)), (1200, press(1))],
            62,
        ),
    ];
    for (level, story, ends) in stories {
        let (rig, _) = play(level, 10, 30, story).await;
        assert_eq!(rig.level(), ends, "from {level}, {story:?}");
        let goal = rig.handle.writer.goal().borrow().clone();
        let missed = goal.hands.iter().filter_map(|on| on.missed.as_ref());
        let missed: Vec<_> = missed.collect();
        assert!(missed.is_empty(), "from {level}, {story:?}: {missed:?}");
    }
}
