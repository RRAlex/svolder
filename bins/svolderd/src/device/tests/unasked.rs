// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! A page's lowering that asks for nothing by what svolderd knows of the volume, over the real session:
//! while the answer to another control's write is awaited, the session may hold a newer report of the
//! volume that nobody else has heard yet.

use svolder_ipc::{VolumeGesture, VolumeGestures, VolumeMove};

use super::climb::{FREYA_VOLUME, level, linked};
use super::*;
use crate::writer::{Mode, Origin};

/// What a page does to a Freya 2 that svolderd knows at `known`, once its knob was turned to `turned`:
/// where the volume is in the end, and whether the page was told of a gesture that was not done. The
/// answer to a gain asked for just before is lost where `busy`, so the session is still waiting for it.
async fn play(known: u8, turned: i64, busy: bool, does: &[VolumeMove]) -> (i64, bool) {
    let (transport, handle) = linked("freya2", FREYA_VOLUME, known).await;
    tokio::time::sleep(Duration::from_secs(5)).await;
    if busy {
        transport.lose_answers(true);
        let gain = Command::Set {
            key: "gain".into(),
            value: "1".into(),
            step: 1,
            no_wait: false,
        };
        drop(handle.writer.submit(Origin::Mqtt, gain, Mode::Ordered));
    }
    tokio::time::sleep(Duration::from_millis(100)).await;
    transport.lose_answers(false);
    transport.turn(FREYA_VOLUME, turned);
    tokio::time::sleep(Duration::from_millis(100)).await;
    for (n, does) in (1..).zip(does) {
        let sent = VolumeGestures {
            from: "page".into(),
            run: None,
            gestures: vec![VolumeGesture { n, does: *does }],
        };
        let taken = handle.writer.gestures(Origin::Web, sent, 127).await;
        assert_eq!(taken.expect("an answer").taken, n);
    }
    tokio::time::sleep(Duration::from_secs(10)).await;
    let goal = handle.writer.goal().borrow().clone();
    let ends = level(&transport, FREYA_VOLUME);
    assert_eq!(goal.raw, Some(ends), "{does:?}");
    (ends, goal.hands.iter().any(|hand| hand.missed.is_some()))
}

/// A press down, a touch and a drag down leave the volume no higher than they say, though svolderd
/// takes it to be there already and a hand has turned it up since.
#[tokio::test(start_paused = true)]
async fn a_lowering_holds_against_a_turn_that_only_the_session_has_heard() {
    let hold = VolumeMove::Hold { raw: 50 };
    let lowerings: [(u8, i64, &[VolumeMove], i64); 5] = [
        (30, 80, &[VolumeMove::Level { raw: 40, shown: 50 }], 40),
        (30, 80, &[hold, VolumeMove::Pull { raw: 40 }], 40),
        (0, 40, &[VolumeMove::Press { by: -1 }], 39),
        (0, 40, &[VolumeMove::Level { raw: 0, shown: 0 }], 0),
        (30, 80, &[VolumeMove::Level { raw: 30, shown: 30 }], 30),
    ];
    for (known, turned, does, most) in lowerings {
        let (ends, told) = play(known, turned, true, does).await;
        assert!(ends <= most && !told, "{does:?}: {ends} {told}");
        // It raises nothing: a hand has turned the volume down instead.
        if known > 0 {
            assert_eq!(play(known, 10, true, does).await, (10, false), "{does:?}");
        }
        // Where svolderd has heard the turn, it goes from there.
        assert_eq!(play(known, turned, false, does).await, (most, false));
    }
}

/// What is no lowering of a person's leaves the turn as it is: a page that lets go of its own raises, a
/// pointer on its way up below the volume, a press at the top, and a press up that takes one down back.
#[tokio::test(start_paused = true)]
async fn what_asks_for_nothing_quieter_leaves_a_turn_alone() {
    let hold = VolumeMove::Hold { raw: 50 };
    let others: [(u8, i64, &[VolumeMove]); 3] = [
        (30, 80, &[VolumeMove::Most { raw: 40 }]),
        (30, 80, &[hold, VolumeMove::Pull { raw: 60 }]),
        (127, 80, &[VolumeMove::Press { by: 1 }]),
    ];
    for (known, turned, does) in others {
        let ends = play(known, turned, true, does).await;
        assert_eq!(ends, (turned, false), "{does:?}");
    }
}

/// One thing that happens after a page's gesture.
#[derive(Clone, Copy)]
enum On {
    /// The page of this name does this.
    Page(&'static str, VolumeMove),
    Knob(i64),
}

/// A Freya 2 at `raw`, the report of a page's `first` lost, and then `rest`, each so many ms after the one
/// before: where the volume ends, and whether a page was told of a gesture that was not done.
async fn lost(raw: u8, first: VolumeMove, rest: &[(u64, On)]) -> (i64, bool) {
    let (transport, handle) = linked("freya2", FREYA_VOLUME, raw).await;
    tokio::time::sleep(Duration::from_secs(5)).await;
    let mut made = std::collections::HashMap::new();
    let first = (0, On::Page("a", first));
    for (after, on) in [first].iter().chain(rest) {
        tokio::time::sleep(Duration::from_millis(*after)).await;
        match *on {
            On::Knob(raw) => transport.turn(FREYA_VOLUME, raw),
            On::Page(from, does) => {
                transport.lose_answers(made.is_empty());
                let n = made.entry(from).or_insert(0);
                *n += 1;
                let sent = VolumeGestures {
                    from: from.into(),
                    run: None,
                    gestures: vec![VolumeGesture { n: *n, does }],
                };
                let taken = handle.writer.gestures(Origin::Web, sent, 127).await;
                assert_eq!(taken.expect("an answer").taken, *n);
                tokio::time::sleep(Duration::from_millis(50)).await;
                transport.lose_answers(false);
            }
        }
    }
    tokio::time::sleep(Duration::from_secs(20)).await;
    let goal = handle.writer.goal().borrow().clone();
    let ends = level(&transport, FREYA_VOLUME);
    assert_eq!(goal.raw, Some(ends));
    (ends, goal.hands.iter().any(|hand| hand.missed.is_some()))
}

/// A lowering to where the goal is already is one all the same while the device may stand higher: a drag,
/// a touch or a press down behind a hand's turn that svolderd has not heard is carried out.
#[tokio::test(start_paused = true)]
async fn a_lowering_to_a_goal_that_is_met_holds_against_a_turn_before_it() {
    let down = VolumeMove::Level { raw: 0, shown: 8 };
    let (hold, pull) = (VolumeMove::Hold { raw: 0 }, VolumeMove::Pull { raw: 0 });
    let again = VolumeMove::Level { raw: 0, shown: 0 };
    let press = VolumeMove::Press { by: -1 };
    for from in ["a", "b"] {
        for does in [&[hold, pull][..], &[again], &[press]] {
            for turned in [4, 45] {
                let does = does.iter().map(|does| (20, On::Page(from, *does)));
                let story: Vec<_> = [(800, On::Knob(turned))].into_iter().chain(does).collect();
                let (ends, told) = lost(8, down, &story).await;
                assert_eq!((ends, told), (0, false), "{from} {turned}");
            }
        }
    }
}

/// A lowering behind a raise that waits is owed on its own: it is carried out though a hand's turn ends
/// that raise.
#[tokio::test(start_paused = true)]
async fn a_lowering_behind_a_raise_that_waits_outlives_it() {
    let touch = |raw, shown| VolumeMove::Level { raw, shown };
    let story = [
        (450, On::Page("a", touch(90, 60))),
        (50, On::Page("b", touch(30, 90))),
        (250, On::Knob(50)),
    ];
    assert_eq!(lost(40, touch(60, 40), &story).await, (30, false));
}

/// Where a lowering's report is lost and a hand turns the volume up, another page's press down goes on
/// from that lowering, or from the hand's level where svolderd has heard that by then: the page of the
/// lowering is told of it first.
#[tokio::test(start_paused = true)]
async fn a_press_down_behind_a_lost_lowering_leaves_its_page_no_doubt() {
    let down = VolumeMove::Level { raw: 30, shown: 60 };
    let press = On::Page("b", VolumeMove::Press { by: -1 });
    for (after, ends) in [(500, (29, false)), (4000, (44, true))] {
        let story = [(400, On::Knob(45)), (after, press)];
        assert_eq!(lost(60, down, &story).await, ends, "{after}");
    }
}

/// A touch down behind another page's drag up that waits is a lowering of its own: it is carried out though
/// a hand has turned the volume below where that drag began.
#[tokio::test(start_paused = true)]
async fn a_touch_down_behind_a_drag_up_is_written_as_a_lowering() {
    let story = [
        (170, On::Page("a", VolumeMove::Hold { raw: 36 })),
        (75, On::Page("a", VolumeMove::Pull { raw: 57 })),
        (60, On::Knob(17)),
        (80, On::Page("b", VolumeMove::Level { raw: 0, shown: 57 })),
    ];
    let first = VolumeMove::Level { raw: 36, shown: 60 };
    assert_eq!(lost(60, first, &story).await, (0, false));
}
