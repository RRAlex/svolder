// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use std::time::Instant;

use crossterm::event::{KeyModifiers, MouseButton, MouseEvent, MouseEventKind};
use ratatui::layout::Rect;
use serde_json::json;
use svolder_ipc::TuiConfig;

use super::super::{Hit, HitMap, MouseAction, resolve};
use super::*;
use crate::tui::app::{App, Intent, Pane};
use crate::tui::test_support::{hear, profile, row_of, vo};

/// A millisecond short of the rest that ends a turn.
const SOON: Duration = Duration::from_millis(499);

/// An app that reads its Volume and Balance in the middle of their ranges.
fn app() -> App {
    let mut app = App::new(
        profile(),
        "gungnir".into(),
        &TuiConfig::default(),
        Vec::new(),
    );
    hear(
        &mut app,
        vec![
            vo("10", Some("volume"), json!(50), "50"),
            vo("11", Some("balance"), json!(0), "0"),
        ],
    );
    app
}

/// A frame drawing each named row's level bar on its line, cells 10 to 29.
fn layout(app: &App, rows: &[(&str, u16)]) -> HitMap {
    let mut hits = HitMap::default();
    for &(key, y) in rows {
        let row = row_of(app, key);
        hits.push(Rect::new(0, y, 40, 1), Hit::Row(Pane::Controls, row));
        hits.push_bar(
            Rect::new(10, y, 20, 1),
            Rect::new(10, y, 20, 1),
            Hit::LevelBar(row),
        );
    }
    hits
}

fn event(kind: MouseEventKind, x: u16, y: u16) -> MouseEvent {
    MouseEvent {
        kind,
        column: x,
        row: y,
        modifiers: KeyModifiers::NONE,
    }
}

/// Note the event at `now` and resolve it, as the loop does.
fn at(app: &mut App, hits: &HitMap, event: MouseEvent, now: Instant) -> Option<MouseAction> {
    note(app, hits, &event, now);
    resolve(hits, event, app)
}

fn notch(app: &mut App, hits: &HitMap, y: u16, up: bool, now: Instant) -> Option<String> {
    let kind = match up {
        true => MouseEventKind::ScrollUp,
        false => MouseEventKind::ScrollDown,
    };
    at(app, hits, event(kind, 12, y), now).map(|action| match action {
        MouseAction::Intent(Intent::Set { key, value, .. }) => format!("{key} {value}"),
        MouseAction::Intent(Intent::SetFrom { key, .. }) => format!("{key} from"),
        other => format!("{other:?}"),
    })
}

/// The pointer comes to rest at `(12, y)` on the frame `hits`.
fn rest(app: &mut App, hits: &HitMap, y: u16, now: Instant) {
    at(app, hits, event(MouseEventKind::Moved, 12, y), now);
}

/// What one notch on the row `key` asks for where nothing has moved.
fn asked(key: &str, up: bool) -> Option<String> {
    let mut app = app();
    let hits = layout(&app, &[(key, 4)]);
    notch(&mut app, &hits, 4, up, Instant::now())
}

#[test]
fn a_turn_stays_on_its_control_wherever_the_layout_puts_it() {
    // The rows re-spaced, the pane re-packed, and the rows moved up a line.
    let layouts: [&[(&str, u16)]; 3] = [
        &[("balance", 4), ("volume", 6)],
        &[("volume", 3), ("balance", 4)],
        &[("volume", 7), ("balance", 4)],
    ];
    for moved in layouts {
        let mut app = app();
        let start = Instant::now();
        let first = layout(&app, &[("volume", 4), ("balance", 5)]);
        assert_eq!(
            notch(&mut app, &first, 4, true, start),
            asked("volume", true)
        );
        let next = layout(&app, moved);
        drawn(&mut app, &next, start);
        let mut now = start;
        for _ in 0..3 {
            now += SOON;
            assert_eq!(
                notch(&mut app, &next, 4, true, now),
                asked("volume", true),
                "{moved:?}"
            );
        }
    }
}

#[test]
fn a_turn_whose_control_is_gone_goes_to_nothing_but_lowers_the_volume() {
    let mut app = app();
    let start = Instant::now();
    let first = layout(&app, &[("balance", 4)]);
    assert!(notch(&mut app, &first, 4, true, start).is_some());
    let next = layout(&app, &[("volume", 4)]);
    drawn(&mut app, &next, start);
    assert_eq!(notch(&mut app, &next, 4, true, start + SOON), None);
    assert_eq!(
        notch(&mut app, &next, 4, false, start + SOON),
        asked("volume", false)
    );
}

#[test]
fn a_rest_or_another_cell_begins_a_new_turn() {
    let mut app = app();
    let start = Instant::now();
    let first = layout(&app, &[("volume", 4), ("balance", 5)]);
    assert!(notch(&mut app, &first, 4, true, start).is_some());
    let next = layout(&app, &[("balance", 4), ("volume", 5)]);
    drawn(&mut app, &next, start);
    let later = start + STEADY;
    assert_eq!(
        notch(&mut app, &next, 4, true, later),
        asked("balance", true)
    );
    assert_eq!(
        notch(&mut app, &next, 5, true, later),
        asked("volume", true)
    );
}

#[test]
fn a_volume_that_has_just_come_under_the_pointer_takes_only_a_lowering() {
    let mut app = app();
    let start = Instant::now();
    let first = layout(&app, &[("balance", 4)]);
    rest(&mut app, &first, 4, start);
    let next = layout(&app, &[("volume", 4)]);
    drawn(&mut app, &next, start);
    assert_eq!(notch(&mut app, &next, 4, true, start), None);
    assert_eq!(notch(&mut app, &next, 4, true, start + SOON), None);
    assert_eq!(
        notch(&mut app, &next, 4, false, start + SOON),
        asked("volume", false)
    );
    // A turn begun by a lowering is held all the same for what raises.
    drawn(&mut app, &first, start);
    drawn(&mut app, &next, start + STEADY * 2);
    let now = start + STEADY * 2;
    assert!(notch(&mut app, &next, 4, false, now).is_some());
    assert_eq!(notch(&mut app, &next, 4, true, now), None);
    // Half a second on, the control is the pointer's.
    assert_eq!(
        notch(&mut app, &next, 4, true, now + STEADY),
        asked("volume", true)
    );
}

#[test]
fn a_control_the_pointer_moved_to_is_taken_at_once() {
    let mut app = app();
    let start = Instant::now();
    let hits = layout(&app, &[("balance", 4), ("volume", 5)]);
    rest(&mut app, &hits, 4, start);
    rest(&mut app, &hits, 5, start);
    assert_eq!(
        notch(&mut app, &hits, 5, true, start),
        asked("volume", true)
    );
}

#[test]
fn a_press_that_would_raise_a_volume_just_arrived_does_nothing() {
    let mut app = app();
    let start = Instant::now();
    let first = layout(&app, &[("balance", 4)]);
    let next = layout(&app, &[("volume", 4)]);
    let press = |x| event(MouseEventKind::Down(MouseButton::Left), x, 4);
    // The bar spans the whole range over cells 10 to 29: 29 asks for the most, 10 the least.
    for (x, taken) in [(29, false), (10, true)] {
        at(&mut app, &first, event(MouseEventKind::Moved, x, 4), start);
        drawn(&mut app, &next, start);
        let action = at(&mut app, &next, press(x), start + SOON);
        assert_eq!(action.is_some(), taken, "column {x}");
        // Once it has stood there, either is taken.
        drawn(&mut app, &next, start);
        assert!(at(&mut app, &next, press(x), start + STEADY * 3).is_some());
    }
}

/// A wheel that spins on while another device's screen takes this one's place turns nothing up
/// there: the Volume that came under the pointer is left alone until the wheel has rested, and a
/// turn down goes through.
#[test]
fn a_turn_does_not_go_on_with_another_devices_volume() {
    let mut old = app();
    let start = Instant::now();
    let hits = layout(&old, &[("volume", 4)]);
    assert_eq!(
        notch(&mut old, &hits, 4, true, start),
        asked("volume", true)
    );

    let mut new = app();
    let hits = layout(&new, &[("volume", 4)]);
    let mut now = start + Duration::from_millis(100);
    new.pointer.steady = old.pointer.steady.handed_on(now);
    assert_eq!(
        notch(&mut new, &hits, 4, true, now),
        None,
        "before it is drawn"
    );
    drawn(&mut new, &hits, now);
    for _ in 0..12 {
        now += Duration::from_millis(100);
        assert_eq!(notch(&mut new, &hits, 4, true, now), None);
    }
    assert_eq!(
        notch(&mut new, &hits, 4, false, now),
        asked("volume", false)
    );
    now += STEADY;
    assert_eq!(notch(&mut new, &hits, 4, true, now), asked("volume", true));
}
