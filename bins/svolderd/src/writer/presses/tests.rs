// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use super::*;

const RANGE: (i64, i64) = (0, 127);

/// The presses `keys`, `+` and `-`, none of them up above `top`.
fn presses(keys: &str, top: i64) -> Presses {
    let mut presses = Presses::none(RANGE);
    for key in keys.chars() {
        presses.add(key == '+', top);
    }
    presses
}

/// Where the presses `keys` take `level` one after the other.
fn one_by_one(keys: &str, level: i64, top: i64) -> i64 {
    keys.chars().fold(level, |at, key| match key {
        '+' => (at + 1).min(top).max(at),
        _ => (at - 1).max(0).min(top),
    })
}

/// Together the presses come to what each of them does after the one before: every order of up to
/// ten, from every level near an end of the range or the cap.
#[test]
fn presses_together_end_where_they_end_one_by_one() {
    for length in 0..=10 {
        for bits in 0..1_u32 << length {
            let keys: String = (0..length)
                .map(|at| if bits >> at & 1 == 1 { '+' } else { '-' })
                .collect();
            for (level, top) in [(0, 127), (3, 127), (60, 127), (125, 127), (127, 127)] {
                let ends = presses(&keys, top).from(level, None);
                assert_eq!(ends, one_by_one(&keys, level, top), "{keys} from {level}");
            }
            for level in [57, 60, 62] {
                let ends = presses(&keys, 62).from(level, None);
                assert_eq!(ends, one_by_one(&keys, level, 62), "{keys} from {level}");
            }
        }
    }
}

/// From above the cap a press up goes nowhere and a press down lands under it.
#[test]
fn above_the_cap_only_a_press_down_moves_the_level() {
    for (keys, ends) in [("+", 90), ("+++", 90), ("-", 62), ("+-", 62), ("-+", 62)] {
        assert_eq!(presses(keys, 62).from(90, None), ends, "{keys}");
    }
}

/// A cap lowered between two presses holds the sum.
#[test]
fn a_cap_lowered_meanwhile_holds_every_press() {
    let mut sum = presses("+++", 127);
    sum.add(true, 61);
    assert_eq!(sum.from(60, None), 61);
    let mut sum = presses("+++", 127);
    sum.add(false, 61);
    assert_eq!(sum.from(60, None), 60);
    assert_eq!(sum.from(20, None), 22);
}

/// Presses up go on from a climb's target; the first one down ends the climb where the level is, and
/// the ones up before it with it.
#[test]
fn a_press_down_takes_the_climb_and_the_presses_on_it_back() {
    for (keys, ends) in [
        ("+", 101),
        ("+++", 103),
        ("-", 69),
        ("+-", 69),
        ("+++-", 69),
        ("-+", 70),
        ("-++", 71),
    ] {
        assert_eq!(presses(keys, 127).from(70, Some(100)), ends, "{keys}");
    }
}

/// How far the presses go themselves leaves out what is left of a climb.
#[test]
fn what_is_left_of_a_climb_is_no_move_of_the_presses() {
    for (keys, moves) in [("+", 1), ("+++", 3), ("+++-", -1), ("-", -1), ("-++", 1)] {
        let presses = presses(keys, 127);
        assert_eq!(presses.moves(70, Some(100)), moves, "{keys} on a climb");
        let alone = one_by_one(keys, 70, 127) - 70;
        assert_eq!(presses.moves(70, None), alone, "{keys}");
    }
}

/// With nothing read only the presses down that no press up took back are steps.
#[test]
fn with_no_reading_only_presses_down_are_steps() {
    for (keys, down) in [
        ("", 0),
        ("+", 0),
        ("-", 1),
        ("--+", 1),
        ("-++-", 1),
        ("+-", 1),
    ] {
        assert_eq!(presses(keys, 127).unread(), down, "{keys}");
    }
}
