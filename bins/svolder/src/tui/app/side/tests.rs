// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use super::*;

fn pk(f: f64, g: f64) -> PointView {
    PointView {
        slot: 0,
        kind: "PK".into(),
        f,
        g,
        q: 1.0,
    }
}

#[test]
fn the_focus_stays_where_the_list_did_not_change() {
    let list = [pk(100.0, 0.0), pk(1000.0, 1.0), pk(8000.0, 2.0)];
    assert_eq!(followed(&list, &list, 1), 1);
}

#[test]
fn a_point_whose_frequency_passed_another_is_followed_to_its_new_place() {
    // the focused point (1 kHz) is moved to 9 kHz and listed last
    let before = [pk(100.0, 0.0), pk(1000.0, 1.0), pk(8000.0, 2.0)];
    let after = [pk(100.0, 0.0), pk(8000.0, 2.0), pk(9000.0, 1.0)];
    assert_eq!(followed(&before, &after, 1), 2);
    // and the first moved to the middle
    let before = [pk(100.0, 0.0), pk(1000.0, 1.0), pk(8000.0, 2.0)];
    let after = [pk(1000.0, 1.0), pk(4000.0, 0.0), pk(8000.0, 2.0)];
    assert_eq!(followed(&before, &after, 0), 1);
}

#[test]
fn another_front_ends_move_of_a_different_point_keeps_the_focused_point() {
    let before = [pk(100.0, 0.0), pk(1000.0, 1.0), pk(8000.0, 2.0)];
    // the 100 Hz point went to 9 kHz: the 1 kHz point is point 1 now
    let after = [pk(1000.0, 1.0), pk(8000.0, 2.0), pk(9000.0, 0.0)];
    assert_eq!(followed(&before, &after, 1), 0);
}

#[test]
fn a_list_that_is_all_new_keeps_the_index_held_inside_it() {
    let before = [pk(100.0, 0.0), pk(1000.0, 1.0), pk(8000.0, 2.0)];
    let after = [pk(200.0, 0.0), pk(300.0, 0.0)];
    assert_eq!(followed(&before, &after, 2), 1);
    assert_eq!(followed(&[], &after, 5), 5);
}

#[test]
fn an_added_point_is_followed_to_where_its_frequency_lists_it() {
    let before = [pk(100.0, 0.0), pk(8000.0, 2.0)];
    let after = [pk(100.0, 0.0), pk(1000.0, 0.0), pk(8000.0, 2.0)];
    assert_eq!(followed(&before, &after, 2), 1);
}

fn slotted(slot: u8, f: f64) -> PointView {
    PointView { slot, ..pk(f, 0.0) }
}

#[test]
fn a_point_is_followed_by_its_slot_whatever_the_values_do() {
    let before = [slotted(1, 100.0), slotted(2, 1000.0), slotted(3, 8000.0)];
    // another front end moved the 100 Hz point to the end: the 1 kHz point (slot 2) is point 1
    let after = [slotted(2, 1000.0), slotted(3, 8000.0), slotted(1, 9000.0)];
    assert_eq!(followed(&before, &after, 1), 0);
    assert_eq!(followed(&before, &after, 2), 1);
    // a point added is the slot that was not there
    let added = [
        slotted(1, 100.0),
        slotted(4, 500.0),
        slotted(2, 1000.0),
        slotted(3, 8000.0),
    ];
    assert_eq!(followed(&before, &added, 3), 1);
    // a point removed by another front end: the focus stays inside the table
    let gone = [slotted(1, 100.0), slotted(2, 1000.0)];
    assert_eq!(followed(&before, &gone, 2), 1);
}

/// The tone-control screen on the computer's side with the one point `f`, `g`, `q`.
fn one_point(f: f64, g: f64, q: f64) -> App {
    let mut app = crate::tui::test_support::app_showing(crate::tui::app::Screen::Tone);
    app.host.computer.eq = Some(crate::tui::test_support::computer_eq(
        true,
        &[("PK", f, g, q)],
    ));
    app.flip_side();
    assert!(app.on_computer());
    app.focus_point(0);
    app
}

/// What `code` asks of the one point of `app`: its frequency, gain and Q, those it sets.
fn asked(app: &mut App, code: crossterm::event::KeyCode) -> Option<[Option<f64>; 3]> {
    let intents = crate::tui::test_support::press(app, code);
    match intents.as_slice() {
        [] => None,
        [Intent::HostEq(op)] => match &**op {
            HostEqOp::Set { f, g, q, .. } => Some([*f, *g, *q]),
            other => panic!("not a point's change: {other:?}"),
        },
        other => panic!("not one change: {other:?}"),
    }
}

/// A preset's point beyond the hand ranges is stepped from where it is: a key moves it one step
/// back toward them, and never further out nor to their nearer end.
#[test]
fn a_point_beyond_the_hand_ranges_moves_one_step_and_only_the_keys_way() {
    use crossterm::event::KeyCode::{Char, Left, Right};
    let near = |got: Option<[Option<f64>; 3]>, at: usize, want: f64| {
        let value = got.and_then(|fields| fields[at]);
        assert!(
            value.is_some_and(|value| (value - want).abs() < 1e-6),
            "{got:?}, not {want}"
        );
    };
    assert_eq!(asked(&mut one_point(60.0, -20.0, 1.0), Left), None);
    near(asked(&mut one_point(60.0, -20.0, 1.0), Right), 1, -19.5);
    assert_eq!(asked(&mut one_point(60.0, 15.0, 1.0), Right), None);
    near(asked(&mut one_point(60.0, 15.0, 1.0), Left), 1, 14.5);
    assert_eq!(asked(&mut one_point(60.0, 1.0, 14.0), Char(']')), None);
    near(
        asked(&mut one_point(60.0, 1.0, 14.0), Char('[')),
        2,
        14.0 / Q_FACTOR,
    );
    assert_eq!(asked(&mut one_point(15.0, 1.0, 1.0), Char(',')), None);
    near(
        asked(&mut one_point(15.0, 1.0, 1.0), Char('.')),
        0,
        15.0 * 2f64.powf(1.0 / 12.0),
    );
    // Inside the ranges their ends hold as they are.
    near(asked(&mut one_point(60.0, -11.8, 1.0), Left), 1, -12.0);
    assert_eq!(asked(&mut one_point(60.0, -12.0, 1.0), Left), None);
}

/// A value typed for a point beyond the hand ranges is held between where the point is and the
/// ranges, not at their nearer end.
#[test]
fn a_typed_value_never_lands_beyond_a_point_the_ranges_leave_out() {
    use crossterm::event::KeyCode;
    for (typed, wanted) in [("-15", -15.0), ("-30", -20.0), ("3", 3.0), ("30", 12.0)] {
        let mut app = one_point(60.0, -20.0, 1.0);
        app.open_point_line(0, 1);
        for letter in typed.chars() {
            assert_eq!(asked(&mut app, KeyCode::Char(letter)), None);
        }
        let sent = asked(&mut app, KeyCode::Enter);
        assert_eq!(sent, Some([None, Some(wanted), None]), "{typed}");
    }
}

/// A device with no tone control has a tone-control screen on the computer's side alone: flipping
/// back, or losing the computer's controls, shows the device screen rather than an empty one.
#[test]
fn the_tone_screen_is_left_where_there_is_nothing_to_draw_on_it() {
    let on_tone = |profile: &str| {
        let mut app = crate::tui::test_support::app_showing_on(profile, Screen::Device);
        app.host.computer.eq = Some(crate::tui::test_support::computer_eq(
            true,
            &[("PK", 60.0, 1.0, 1.0)],
        ));
        app.flip_side();
        app.show(Screen::Tone);
        app.settle_screen();
        assert_eq!(app.screen, Screen::Tone);
        app
    };
    let mut flipped = on_tone("lokimax");
    flipped.flip_side();
    assert_eq!(flipped.screen, Screen::Device);
    let mut lost = on_tone("lokimax");
    lost.host.computer.eq = None;
    lost.settle_screen();
    assert_eq!(lost.screen, Screen::Device);
    let mut own = on_tone("gungnir2-v2");
    own.flip_side();
    assert_eq!(own.screen, Screen::Tone);
}
