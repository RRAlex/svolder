// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use svolder_ipc::VolumeGesture;

use super::*;

/// The gestures `numbers` of `from`, each a press up by its own number.
fn sent(from: &str, numbers: std::ops::RangeInclusive<u64>) -> VolumeGestures {
    let gestures = numbers.map(|number| VolumeGesture {
        n: number,
        does: VolumeMove::Press { by: number as i64 },
    });
    VolumeGestures {
        from: from.to_string(),
        run: None,
        gestures: gestures.collect(),
    }
}

/// The numbers of the gestures taken, each only once and as what it was sent as.
fn numbers(taken: Vec<(u64, Option<VolumeMove>)>) -> Vec<u64> {
    for (number, does) in &taken {
        assert_eq!(*does, Some(VolumeMove::Press { by: *number as i64 }));
    }
    taken.into_iter().map(|(number, _)| number).collect()
}

/// Posts sent again, and two that arrive in the wrong order: every gesture is taken once.
#[test]
fn a_gesture_is_taken_once() {
    let mut hands = Hands::new();
    assert_eq!(numbers(hands.take(&sent("a", 1..=2))), [1, 2]);
    assert!(numbers(hands.take(&sent("a", 1..=2))).is_empty());
    assert_eq!(numbers(hands.take(&sent("a", 2..=4))), [3, 4]);
    assert!(numbers(hands.take(&sent("a", 1..=3))).is_empty());
    assert_eq!(numbers(hands.take(&sent("b", 1..=1))), [1]);
    assert_eq!(
        numbers(hands.take(&sent("a", 7..=7))),
        [7],
        "5 and 6 are given up"
    );
    let views: Vec<_> = hands
        .views()
        .into_iter()
        .map(|on| (on.from, on.taken))
        .collect();
    assert_eq!(views, [("b".to_string(), 1), ("a".to_string(), 7)]);
}

/// What another run may have taken is taken again only where that raises nothing.
#[test]
fn what_another_run_may_have_taken_raises_nothing() {
    let all = [
        (VolumeMove::Press { by: 2 }, None),
        (
            VolumeMove::Press { by: -2 },
            Some(VolumeMove::Press { by: -2 }),
        ),
        (VolumeMove::Level { raw: 60, shown: 50 }, None),
        (VolumeMove::Level { raw: 50, shown: 50 }, None),
        (
            VolumeMove::Level { raw: 40, shown: 50 },
            Some(VolumeMove::Level { raw: 40, shown: 50 }),
        ),
        (
            VolumeMove::Hold { raw: 50 },
            Some(VolumeMove::Hold { raw: 50 }),
        ),
        (
            VolumeMove::Pull { raw: 47 },
            Some(VolumeMove::Most { raw: 47 }),
        ),
        (VolumeMove::Stop, Some(VolumeMove::Stop)),
        (
            VolumeMove::Most { raw: 45 },
            Some(VolumeMove::Most { raw: 45 }),
        ),
    ];
    let gestures = |first: u64| VolumeGestures {
        from: "a".into(),
        run: None,
        gestures: (first..)
            .zip(all)
            .map(|(number, (does, _))| VolumeGesture { n: number, does })
            .collect(),
    };
    let again: Vec<_> = all.iter().map(|(_, again)| *again).collect();
    let does = |taken: Vec<(u64, Option<VolumeMove>)>| -> Vec<_> {
        taken.into_iter().map(|(_, does)| does).collect()
    };
    let other = VolumeGestures {
        run: Some("other".into()),
        ..gestures(1)
    };
    assert_eq!(does(Hands::new().take(&other)), again);
    assert_eq!(
        does(Hands::new().take(&gestures(4))),
        again,
        "a run forgotten"
    );
    let mut hands = Hands::new();
    let this = VolumeGestures {
        run: Some(hands.run().to_string()),
        ..gestures(1)
    };
    let once: Vec<_> = all.iter().map(|(does, _)| Some(*does)).collect();
    assert_eq!(does(hands.take(&this)), once);
}

/// Have as many others make a gesture as are remembered.
fn crowd(hands: &mut Hands) {
    for other in 0..HANDS {
        hands.take(&sent(&format!("b{other}"), 1..=1));
    }
}

/// The names of the front ends that others see.
fn names(hands: &Hands) -> Vec<String> {
    hands.views().into_iter().map(|on| on.from).collect()
}

/// A front end that others took the place of is seen no more, and a gesture of it that was taken is not
/// taken again for as long as it may still send that, with the name of the run or without. It goes on
/// where it was with its next one, and is told of what was not done.
#[tokio::test(start_paused = true)]
async fn a_front_end_that_others_took_the_place_of_is_not_taken_twice() {
    for named in [true, false] {
        let mut hands = Hands::new();
        let run = named.then(|| hands.run().to_string());
        let of = |numbers| VolumeGestures {
            run: run.clone(),
            ..sent("a", numbers)
        };
        hands.take(&of(1..=3));
        crowd(&mut hands);
        hands.miss("a", 3, "late");
        assert!(!names(&hands).contains(&"a".to_string()));
        assert!(hands.take(&of(1..=3)).is_empty(), "{named}");
        let view = hands.views().pop().expect("it is seen again");
        assert_eq!((view.from.as_str(), view.taken), ("a", 3));
        assert_eq!(view.missed.map(|on| on.n), Some(3));
        crowd(&mut hands);
        tokio::time::advance(KNOWN - Duration::from_millis(1)).await;
        assert_eq!(numbers(hands.take(&of(2..=4))), [4], "{named}");
    }
}

/// Nothing is known any more of one that sent nothing for longer than that: its next gesture is taken
/// as any front end's first is, if it says that it is of this run.
#[tokio::test(start_paused = true)]
async fn a_front_end_that_was_forgotten_goes_on_in_its_run() {
    let mut hands = Hands::new();
    hands.take(&sent("a", 1..=3));
    crowd(&mut hands);
    tokio::time::advance(KNOWN).await;
    hands.take(&sent("b0", 2..=2));
    assert!(hands.earlier.is_empty(), "nothing is kept for ever");
    let known = VolumeGestures {
        run: Some(hands.run().to_string()),
        ..sent("a", 4..=4)
    };
    assert_eq!(numbers(hands.take(&known)), [4]);
    assert_eq!(hands.take(&sent("c", 3..=3)), [(3, None)]);
}

/// A drag that is not known here does not have the volume: it only lowers, until the pointer takes hold
/// anew or has come down to where the volume is.
#[tokio::test(start_paused = true)]
async fn a_drag_that_was_forgotten_only_lowers() {
    let mut hands = Hands::new();
    hands.take(&sent("a", 1..=1));
    hands.hold(("a", 1), 45, Some(45));
    crowd(&mut hands);
    hands.take(&sent("a", 2..=2));
    let mut moves = |raw, goal| {
        let drag = hands.drag(("a", 2), raw).expect("a drag");
        drag.moves((2, raw), goal, goal)
    };
    assert!(!moves(60, 45));
    assert!(moves(40, 45));
    assert!(moves(50, 40), "from there it has the volume again");
    hands.take(&sent("c", 1..=1));
    hands.hold(("c", 1), 45, Some(45));
    let held = hands.drag(("c", 1), 60).expect("a drag");
    assert!(held.moves((2, 60), 45, 45));
}

/// A reason stays until its front end makes a new gesture, and an older gesture's takes no newer
/// one's place.
#[test]
fn a_reason_stays_until_the_next_gesture() {
    let mut hands = Hands::new();
    hands.take(&sent("a", 1..=3));
    hands.take(&sent("b", 1..=1));
    hands.miss("a", 3, "late");
    hands.miss("a", 2, "early");
    hands.miss("b", 1, "gone");
    let missed = |hands: &Hands| -> Vec<_> {
        let views = hands.views().into_iter();
        let missed = views.filter_map(|on| Some((on.from, on.missed?)));
        missed.map(|(from, on)| (from, on.n, on.text)).collect()
    };
    let gone = ("b".to_string(), 1, "gone".to_string());
    let late = ("a".to_string(), 3, "late".to_string());
    assert_eq!(missed(&hands), [late.clone(), gone.clone()]);
    hands.take(&sent("a", 3..=3));
    assert_eq!(missed(&hands), [gone.clone(), late]);
    hands.take(&sent("a", 3..=4));
    assert_eq!(missed(&hands), [gone]);
}

/// What befalls a drag, in the order in which svolderd hears of it.
#[derive(Debug, Clone, Copy)]
enum Comes {
    /// The pointer moves, as the gesture of that number, to a level, with the volume on its way to another
    /// and before its post to a third: whether that takes the volume along.
    Pull(u64, i64, i64, i64, bool),
    /// The gesture of that number was not carried out.
    Miss(u64),
}
use Comes::{Miss, Pull};

/// Play `plays` on a drag that took hold at 40 with the gesture 2, with the volume there.
fn play(plays: &[&[Comes]]) {
    for play in plays {
        let mut hands = Hands::new();
        hands.take(&sent("a", 1..=2));
        hands.hold(("a", 2), 40, Some(40));
        for (at, comes) in play.iter().enumerate() {
            match *comes {
                Miss(number) => hands.miss("a", number, "why"),
                Pull(number, raw, goal, before, along) => {
                    let drag = hands.drag(("a", number), raw).expect("a drag");
                    let moves = drag.moves((number, raw), goal, before);
                    assert_eq!(moves, along, "{play:?}, {at}");
                }
            }
        }
    }
}

/// A step up that was refused leaves the volume where it stood before that. Another hand that has it lower
/// since is seen all the same, whichever way the pointer moves on.
#[test]
fn a_hand_that_lowers_the_volume_is_seen_after_a_step_that_was_missed() {
    let missed = [Pull(3, 45, 40, 40, true), Miss(3)];
    for raw in [36, 44, 46, 90] {
        play(&[&[missed[0], missed[1], Pull(4, raw, 5, 5, false)]]);
    }
    play(&[
        &[
            missed[0],
            missed[1],
            Pull(4, 5, 5, 5, true),
            Pull(5, 8, 5, 5, true),
        ],
        // Both were refused, and the second went on from where the volume still was.
        &[
            missed[0],
            missed[1],
            Pull(4, 47, 40, 40, true),
            Miss(4),
            Pull(5, 46, 39, 39, false),
        ],
        // One down that was given up.
        &[Pull(3, 35, 40, 40, true), Miss(3), Pull(4, 33, 5, 5, false)],
        &[Pull(3, 35, 40, 40, true), Miss(3), Pull(4, 36, 5, 5, false)],
    ]);
}

/// Nobody else touched the volume: the pointer still has it after a step that was missed, up or down, and
/// after one that the device carried out all the same.
#[test]
fn a_step_that_was_missed_does_not_take_the_volume_from_the_pointer() {
    for raw in [36, 44, 46] {
        play(&[
            &[
                Pull(3, 45, 40, 40, true),
                Miss(3),
                Pull(4, raw, 40, 40, true),
            ],
            &[
                Pull(3, 45, 40, 40, true),
                Miss(3),
                Pull(4, raw, 45, 45, true),
            ],
            &[
                Pull(3, 35, 40, 40, true),
                Miss(3),
                Pull(4, raw, 40, 40, true),
            ],
        ]);
    }
}

/// Two steps that waited for one another and were both missed, whichever is told of first, and two of one
/// post, which are told of as one.
#[test]
fn two_steps_that_were_missed_leave_the_volume_before_both() {
    let (first, second) = (Pull(3, 45, 40, 40, true), Pull(4, 50, 45, 45, true));
    let post = Pull(4, 50, 45, 40, true);
    for misses in [
        [first, second, Miss(3), Miss(4)],
        [first, second, Miss(4), Miss(3)],
        [first, post, Miss(4), Miss(4)],
    ] {
        for (raw, goal, along) in [
            (44, 5, false),
            (55, 5, false),
            (48, 40, true),
            (55, 40, true),
            (49, 41, false),
        ] {
            let mut on = misses.to_vec();
            on.push(Pull(5, raw, goal, goal, along));
            play(&[&on]);
        }
    }
}

/// The first of two steps was missed and the second carried out: another hand between the two is below the
/// pointer.
#[test]
fn a_hand_between_a_step_missed_and_one_carried_out_is_seen() {
    let first = Pull(3, 45, 40, 40, true);
    play(&[
        &[
            first,
            Miss(3),
            Pull(4, 50, 40, 40, true),
            Pull(5, 49, 47, 47, false),
        ],
        &[
            first,
            Pull(4, 50, 45, 45, true),
            Miss(3),
            Pull(5, 49, 47, 47, false),
        ],
        &[
            first,
            Pull(4, 50, 45, 45, true),
            Miss(3),
            Pull(5, 49, 40, 40, false),
        ],
        &[
            first,
            Pull(4, 50, 45, 45, true),
            Miss(3),
            Pull(5, 49, 50, 50, true),
        ],
    ]);
}

/// Where a step was missed on its way the volume may have got a part of it, and another hand may have it:
/// nothing tells the two apart, so the pointer has it again only from there.
#[test]
fn a_volume_on_the_way_of_a_step_that_was_missed_is_not_the_pointers() {
    play(&[
        &[
            Pull(3, 90, 40, 40, true),
            Miss(3),
            Pull(4, 88, 70, 70, false),
            Pull(5, 69, 70, 70, true),
        ],
        // A gesture from before the drag says nothing of it.
        &[Miss(1), Pull(3, 39, 20, 20, false)],
    ]);
}

/// The steps of a drag have its number until the next one begins.
#[test]
fn a_drag_has_one_number() {
    let mut hands = Hands::new();
    hands.take(&sent("a", 1..=1));
    let number = |hands: &mut Hands| hands.drag(("a", 1), 50).expect("a drag").number;
    let first = number(&mut hands);
    assert_eq!(number(&mut hands), first);
    hands.hold(("a", 1), 50, None);
    let next = number(&mut hands);
    assert_ne!(next, first);
    assert_eq!(number(&mut hands), next);
}

/// The volume goes with the pointer, until another hand has it lower than that: then only once the
/// pointer has come down to there.
#[test]
fn a_pointer_has_the_volume_until_another_hand_has_it_lower() {
    // Where the pointer moves, where the volume was going by then, and whether it goes along.
    let steps = [
        (55, 60, true),
        (64, 55, true),
        // Another hand's raise takes nothing from it.
        (66, 90, true),
        (63, 30, false),
        (40, 30, false),
        (30, 30, true),
        (35, 30, true),
        // Lower than it left the volume, but not lower than the pointer.
        (50, 35, true),
        (49, 48, false),
    ];
    let mut drag = Drag::held(1, 1, 60, Some(60));
    for (raw, goal, along) in steps {
        assert_eq!(
            drag.moves((2, raw), goal, goal),
            along,
            "to {raw} at {goal}"
        );
    }
    let mut late = Drag::held(2, 1, 60, Some(40));
    assert!(
        !late.moves((2, 59), 40, 40),
        "it took hold of a level from before a lowering"
    );
    let mut failed = Drag::held(3, 1, 60, Some(60));
    failed.moves((2, 70), 60, 60);
    failed.miss(2);
    assert!(failed.moves((3, 72), 60, 60), "its own step did not arrive");
}
