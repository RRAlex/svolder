// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use super::*;

const RANGE: (i64, i64) = (0, 127);

/// The lowerings `keys`: `-` and `+` a press, `=` to 61 at most, `~` to 58 at most.
fn below(keys: &str) -> Below {
    let mut below = Below::none(RANGE);
    for key in keys.chars() {
        match key {
            '=' => below.at_most(61),
            '~' => below.at_most(58),
            key => drop(below.press(key == '+')),
        }
    }
    below
}

/// Where `keys` leave a volume at `level`, one after the other: a press up counts only where it takes
/// one down back.
fn one_by_one(keys: &str, level: i64) -> i64 {
    let mut down = 0;
    let ends = keys.chars().fold(level, |at, key| match key {
        '=' => at.min(61),
        '~' => at.min(58),
        '-' => {
            down += 1;
            (at - 1).max(0)
        }
        _ if down == 0 => at,
        _ => {
            down -= 1;
            at + 1
        }
    });
    ends.min(level)
}

/// Every order of up to seven leaves every level where they do one by one, never above it, and never
/// above what is written with nothing known.
#[test]
fn lowerings_together_leave_a_level_where_they_do_one_by_one() {
    for length in 0..=7_u32 {
        for number in 0..4_u32.pow(length) {
            let keys: String = (0..length)
                .map(|at| ['-', '+', '=', '~'][(number / 4_u32.pow(at) % 4) as usize])
                .collect();
            let sum = below(&keys);
            for level in [0, 1, 57, 59, 61, 63, 90, 127] {
                let ends = one_by_one(&keys, level);
                assert_eq!(sum.from(level), ends, "{keys} from {level}");
                assert!(sum.from(level) <= level, "{keys} raises {level}");
                let most = sum.most().unwrap_or(127);
                assert!(sum.from(level) <= most, "{keys} from {level}, {most}");
            }
        }
    }
}

/// A step of a drag takes the place of the one before it, also where the finger went up again, and
/// leaves what was asked for before the drag.
#[test]
fn a_step_of_a_drag_takes_the_place_of_the_last_one() {
    let mut below = Below::none(RANGE);
    below.press(false);
    below.pull(3, 40);
    below.pull(3, 49);
    assert_eq!(
        (below.from(60), below.from(45), below.most()),
        (49, 44, Some(49))
    );
    below.pull(4, 47);
    below.pull(4, 48);
    assert_eq!((below.from(60), below.most()), (48, Some(48)));
    below.press(false);
    below.pull(4, 90);
    assert_eq!((below.from(60), below.most()), (47, Some(47)));
}

/// Steps down after a level that is not below the volume count from the volume, and name nothing.
#[test]
fn steps_after_a_level_above_the_volume_name_none() {
    for (keys, level, names) in [
        ("=", 70, true),
        ("=---", 70, true),
        ("---=", 62, false),
        ("=", 62, true),
        ("=---", 62, true),
        ("=", 61, false),
        ("=---", 61, false),
        ("=---", 60, false),
        ("=---~", 60, false),
        ("=~---", 60, true),
        ("---", 70, false),
        ("", 70, false),
    ] {
        assert_eq!(below(keys).names_below(level), names, "{keys} from {level}");
    }
}
