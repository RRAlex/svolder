// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use std::time::Duration;

use crossterm::event::{KeyCode, MouseButton, MouseEventKind};
use ratatui::Terminal;
use ratatui::backend::TestBackend;
use ratatui::layout::Rect;
use svolder_ipc::{OnWay, TuiConfig, ValueObject};
use svolder_profiles::describe;
use svolder_proto::{Message, Value};

use super::*;
use crate::backend::DeviceRow;
use crate::tui::app::{Screen, ToneRow};
use crate::tui::mouse::{self, HitMap, MouseAction};
use crate::tui::render;
use crate::tui::test_support::{
    answer, hear_one as hear, mouse_at, press, profile, relinked, row_of,
};
use crate::tui::theme::{Role, Theme};

/// The volume's function on the built-in profile, 0 to 127.
const VOLUME: &str = "10";
/// The balance's, 1 to 127 with 64 for the centre.
const BALANCE: &str = "11";
/// The tone control's loudness strength, 0 to 127.
const LOUDNESS: &str = "12.52";

/// A Gungnir 2 on the device screen, the volume at `volume`, balance centred and the tone
/// control in EQ mode with the loudness at 10.
fn app_at(volume: i64) -> App {
    let mut app = App::new(
        profile(),
        "gungnir".into(),
        &TuiConfig::default(),
        vec![DeviceRow::for_test("gungnir")],
    );
    hear(&mut app, VOLUME, volume);
    hear(&mut app, BALANCE, 64);
    hear(&mut app, "12.50", 2);
    hear(&mut app, LOUDNESS, 10);
    app
}

/// The volume's bar, 127 cells wide: one cell a raw step, cell `i` standing for `i + 1`.
fn wide() -> Rect {
    Rect::new(10, 3, 127, 1)
}

/// The column of [`wide`] whose cell stands for raw value `raw`.
fn col(raw: i64) -> u16 {
    10 + u16::try_from(raw - 1).expect("a value from 1")
}

/// The raw value a `Set` of the volume writes.
fn volume_of(intent: &Intent) -> i64 {
    match intent {
        Intent::Set { key, value, .. } if key == "volume" => value.parse().expect("a number"),
        Intent::SetFrom { key, raw, .. } if key == "volume" => *raw,
        other => panic!("not a volume write: {other:?}"),
    }
}

/// Every volume value among `intents`.
fn volumes(intents: &[Intent]) -> Vec<i64> {
    intents.iter().map(volume_of).collect()
}

/// The hits `app` draws on an 80x24 terminal, or on `size`.
fn hits_of(app: &App, size: (u16, u16)) -> HitMap {
    let mut terminal = Terminal::new(TestBackend::new(size.0, size.1)).expect("a terminal");
    let mut hits = HitMap::default();
    terminal
        .draw(|f| {
            render::draw(f, app, &Theme::new(false), &mut hits);
        })
        .expect("the frame draws");
    hits
}

/// The action a click at `(x, y)` resolves to, after the loop's own press bookkeeping.
fn click(hits: &HitMap, app: &App, x: u16, y: u16) -> Option<MouseAction> {
    mouse::resolve(
        hits,
        mouse_at(MouseEventKind::Down(MouseButton::Left), x, y),
        app,
    )
}

/// Carry out a bar action the way the loop does, answering the writes it asks for.
fn carry(app: &mut App, action: MouseAction) -> Vec<Intent> {
    match action {
        MouseAction::BarPress { bar, at, area } => press_bar(app, bar, area, at),
        MouseAction::BarTo { at, area } => to(app, area, at),
        MouseAction::BarRelease { at, area } => release(app, area.map(|area| (area, at))),
        other => panic!("not a bar action: {other:?}"),
    }
}

fn press_bar(app: &mut App, bar: Bar, area: Rect, at: u16) -> Vec<Intent> {
    super::press(app, bar, area, at)
}

// ---- the value a cell stands for ----

/// The first, middle and last cell of 10-, 20- and 40-cell bars on a 0 to 127 range stand for the
/// value at their middle; a column left of a bar is the minimum and one right of it the maximum.
#[test]
fn a_cell_stands_for_the_value_at_its_middle() {
    // Cell i of w cells: (2i + 1) * 127 / (2w), rounded to the nearest step.
    for (width, first, middle, last) in [(10, 6, 70, 121), (20, 3, 67, 124), (40, 2, 65, 125)] {
        let bar = Rect::new(5, 0, width, 1);
        assert_eq!(value_at(5, bar, 0, 127), first, "{width} cells, first");
        assert_eq!(
            value_at(5 + width / 2, bar, 0, 127),
            middle,
            "{width} cells, middle"
        );
        assert_eq!(
            value_at(5 + width - 1, bar, 0, 127),
            last,
            "{width} cells, last"
        );
    }
}

/// The ends of the range hold: columns outside the bar clamp.
#[test]
fn columns_outside_the_bar_clamp_to_the_range() {
    let bar = Rect::new(5, 0, 10, 1);
    assert_eq!(value_at(4, bar, 0, 127), 0, "left of the bar");
    assert_eq!(value_at(0, bar, 3, 127), 3, "far left of the bar");
    assert_eq!(value_at(15, bar, 0, 127), 127, "right of the bar");
    assert_eq!(value_at(200, bar, 0, 127), 127, "far right of the bar");
    assert_eq!(value_at(7, Rect::new(5, 0, 0, 1), 0, 127), 0, "no bar");
}

/// Balance's track puts its marker on one cell, the first for the minimum and the last for the
/// maximum: an odd track has a centre cell that reads the centre exactly, an even one has two
/// cells either side of it.
#[test]
fn balances_centre_cell_reads_the_centre() {
    let odd = Rect::new(2, 0, 15, 1);
    assert_eq!(marker_at(2, odd, 1, 127), 1);
    assert_eq!(marker_at(2 + 7, odd, 1, 127), 64, "the centre cell");
    assert_eq!(marker_at(2 + 14, odd, 1, 127), 127);
    let even = Rect::new(2, 0, 14, 1);
    let (left, right) = (
        marker_at(2 + 6, even, 1, 127),
        marker_at(2 + 7, even, 1, 127),
    );
    assert!(left < 64 && right > 64, "the two middle cells straddle 64");
    assert_eq!(marker_at(0, even, 1, 127), 1, "left of the track");
    assert_eq!(marker_at(99, even, 1, 127), 127, "right of the track");
}

// ---- clicks and drags on the drawn bars ----

/// A click on the Volume's, the Balance's bar focuses the row and sets the value the cell stands
/// for; a click on the label only focuses the row.
#[test]
fn a_click_on_a_level_bar_focuses_its_row_and_sets_the_cell() {
    let mut app = app_at(40);
    hear(&mut app, BALANCE, 20);
    let hits = hits_of(&app, (80, 24));
    for key in ["volume", "balance"] {
        let row = row_of(&app, key);
        let area = hits.bar_area(Hit::LevelBar(row)).expect("the bar is drawn");
        let mid = area.x + area.width / 2;
        let action = click(&hits, &app, mid, area.y).expect("a click on the bar");
        assert_eq!(
            action,
            MouseAction::BarPress {
                bar: Bar::Row(row),
                at: mid,
                area
            }
        );
        app.set_selected(0);
        let writes = carry(&mut app, action);
        assert_eq!(app.selected(), row, "{key} row focused");
        let wanted = match key {
            "volume" => value_at(mid, area, 0, 127),
            _ => marker_at(mid, area, 1, 127),
        };
        assert_eq!(
            writes,
            vec![Intent::Set {
                key: key.into(),
                value: wanted.to_string(),
                step: 1
            }]
        );
        let _ = release(&mut app, Some((area, mid)));
        answer(&mut app);
        // Left of the bar is the label: it focuses.
        app.set_selected(0);
        let label = click(&hits, &app, area.x - 1, area.y);
        assert_eq!(label, Some(MouseAction::Focus(Pane::Controls, row)));
    }
}

/// The Loudness bar sets its strength on the Tone pane, where it runs at least as wide as the
/// volume bar, and in the tone-control header; its label still toggles the mode.
#[test]
fn a_click_on_the_loudness_bar_sets_the_strength_on_both_screens() {
    for screen in [Screen::Device, Screen::Tone] {
        let mut app = app_at(40);
        app.show(screen);
        let hits = hits_of(&app, (80, 24));
        let area = hits.bar_area(Hit::LoudnessBar).expect("the bar is drawn");
        match screen {
            Screen::Device => {
                let volume = Hit::LevelBar(row_of(&app, "volume"));
                let width = hits
                    .bar_area(volume)
                    .expect("the volume bar is drawn")
                    .width;
                assert!(width >= 5, "the volume bar is {width} cells");
                assert!(area.width >= width, "{screen:?}: {} < {width}", area.width);
            }
            _ => assert_eq!(area.width, 5, "{screen:?}"),
        }
        let last = area.x + area.width - 1;
        let action = click(&hits, &app, last, area.y).expect("a click on the bar");
        let writes = carry(&mut app, action);
        assert_eq!(app.tone.row, ToneRow::Loudness);
        assert_eq!(writes.len(), 1, "{screen:?}");
        let wanted = value_at(last, area, 0, 127);
        assert!(
            format!("{:?}", writes[0]).contains(&wanted.to_string()),
            "{screen:?}: {:?}",
            writes[0]
        );
        // The word still toggles the loudness mode.
        let word = hits.area_of(Hit::Loudness).expect("the half is drawn");
        assert_eq!(
            click(&hits, &app, word.x, word.y),
            Some(MouseAction::ToggleTone(ToneRow::Loudness)),
            "{screen:?}"
        );
    }
}

/// The wheel over a bar nudges as it always did.
#[test]
fn the_wheel_over_a_bar_still_nudges() {
    let app = app_at(40);
    let hits = hits_of(&app, (80, 24));
    let row = row_of(&app, "volume");
    let area = hits.bar_area(Hit::LevelBar(row)).expect("the bar is drawn");
    let wheel = mouse_at(MouseEventKind::ScrollUp, area.x + 1, area.y);
    assert_eq!(
        mouse::resolve(&hits, wheel, &app),
        Some(MouseAction::Intent(Intent::Set {
            key: "volume".into(),
            value: "up".into(),
            step: 1
        }))
    );
}

/// A drag follows the pointer, clamps at both ends and goes on after the pointer leaves the row;
/// its release writes the last value.
#[test]
fn a_drag_follows_the_pointer_and_clamps_and_the_release_writes_the_last() {
    let mut app = app_at(10);
    let hits = hits_of(&app, (80, 24));
    let row = row_of(&app, "balance");
    let area = hits.bar_area(Hit::LevelBar(row)).expect("the bar is drawn");
    let action = click(&hits, &app, area.x + 2, area.y).expect("a press");
    carry(&mut app, action);
    answer(&mut app);
    // Far above and right of the bar, off the row and the pane: the maximum.
    let drag = mouse_at(MouseEventKind::Drag(MouseButton::Left), 79, 0);
    let action = mouse::resolve(&hits, drag, &app).expect("the drag goes on");
    assert_eq!(action, MouseAction::BarTo { at: 79, area });
    let writes = carry(&mut app, action);
    assert_eq!(
        writes,
        vec![Intent::Set {
            key: "balance".into(),
            value: "127".into(),
            step: 1
        }]
    );
    answer(&mut app);
    // And left of everything: the minimum.
    let drag = mouse_at(MouseEventKind::Drag(MouseButton::Left), 0, 23);
    let action = mouse::resolve(&hits, drag, &app).expect("the drag goes on");
    let writes = carry(&mut app, action);
    assert_eq!(
        writes,
        vec![Intent::Set {
            key: "balance".into(),
            value: "1".into(),
            step: 1
        }]
    );
    // Released with the write still unanswered: the value is written all the same.
    let up = mouse_at(MouseEventKind::Up(MouseButton::Left), 0, 23);
    assert!(mouse::resolve(&hits, up, &app).is_some());
    assert!(app.pointer.bar_drag.is_some());
    let _ = release(&mut app, Some((area, 0)));
    assert!(app.pointer.bar_drag.is_none());
}

/// A resize in the middle of a drag keeps it on the bar the new frame draws.
#[test]
fn a_resize_mid_drag_keeps_the_drag_on_the_bar_the_new_frame_draws() {
    let mut app = app_at(10);
    let small = hits_of(&app, (80, 24));
    let row = row_of(&app, "balance");
    let before = small.bar_area(Hit::LevelBar(row)).expect("the bar");
    let action = click(&small, &app, before.x, before.y).expect("a press");
    carry(&mut app, action);
    answer(&mut app);
    app.resize(140, 40);
    let wide = hits_of(&app, (140, 40));
    let after = wide.bar_area(Hit::LevelBar(row)).expect("the bar again");
    assert_ne!(before, after, "the wide frame draws it elsewhere");
    let end = after.x + after.width - 1;
    let drag = mouse_at(MouseEventKind::Drag(MouseButton::Left), end, after.y);
    let action = mouse::resolve(&wide, drag, &app).expect("the drag goes on");
    assert_eq!(
        action,
        MouseAction::BarTo {
            at: end,
            area: after
        }
    );
    let writes = carry(&mut app, action);
    assert_eq!(writes.len(), 1);
    assert!(format!("{:?}", writes[0]).contains("127"), "{writes:?}");
}

/// Mouse capture going off lets go of the bar where the pointer last dragged it; a lost release
/// is made up for by the next press.
#[test]
fn capture_off_and_a_lost_release_let_go_of_the_bar() {
    let mut app = app_at(10);
    let area = Rect::new(10, 3, 15, 1);
    let row = row_of(&app, "balance");
    press_bar(&mut app, Bar::Row(row), area, 10);
    answer(&mut app);
    let sent = to(&mut app, area, 24);
    assert_eq!(sent.len(), 1, "127 goes out at once");
    assert!(to(&mut app, area, 20).is_empty(), "the next step is held");
    app.mouse = false;
    // The held step is written by capture going off, though 127 is unanswered.
    let writes = capture_off(&mut app);
    assert!(app.pointer.bar_drag.is_none());
    assert_eq!(
        writes,
        vec![Intent::Set {
            key: "balance".into(),
            value: "91".into(),
            step: 1
        }]
    );

    app.mouse = true;
    press_bar(&mut app, Bar::Row(row), area, 10);
    let event = mouse_at(MouseEventKind::Down(MouseButton::Left), 11, 3);
    lost(&mut app, &event);
    assert!(app.pointer.bar_drag.is_none());
}

// ---- pacing ----

/// A drag across ten cells with the device silent sends one write, holds the newest step, and
/// sends it when the answer comes; it never sends a value the drag has moved past, and the
/// release is written even where the device has not answered.
#[test]
fn a_drag_paces_its_writes_by_the_devices_answers() {
    let mut app = app_at(10);
    let area = Rect::new(10, 3, 127, 1);
    let loud = Bar::Loudness;
    // The Loudness bar, 127 cells wide for exact steps: a press on cell 20 stands for 21.
    let first = press_bar(&mut app, loud, area, 10 + 20);
    assert_eq!(first.len(), 1);
    let mut sent = 1;
    for cell in 21..30 {
        let writes = to(&mut app, area, 10 + cell);
        assert!(writes.is_empty(), "cell {cell}: {writes:?}");
        sent += writes.len();
    }
    assert_eq!(sent, 1, "one write while the device is silent");
    assert_eq!(
        app.pointer.bar_drag.as_ref().and_then(|drag| drag.held),
        Some(30),
        "the newest step is held"
    );
    assert!(confirmed(&mut app).is_empty(), "nothing before the answer");
    // The device answers: the held step goes, and only it.
    answer(&mut app);
    let writes = confirmed(&mut app);
    assert_eq!(writes.len(), 1);
    assert!(format!("{:?}", writes[0]).contains("30"));
    assert!(
        app.pointer
            .bar_drag
            .as_ref()
            .is_some_and(|drag| drag.held.is_none())
    );
    // Moved on while that one is unanswered, then released onto the very step held: written.
    to(&mut app, area, 10 + 39);
    assert_eq!(
        app.pointer.bar_drag.as_ref().and_then(|drag| drag.held),
        Some(40)
    );
    let writes = release(&mut app, Some((area, 10 + 39)));
    assert_eq!(writes.len(), 1);
    assert!(format!("{:?}", writes[0]).contains("40"), "{writes:?}");
}

// ---- the volume's glide ----

/// Run the climb of `app` from `t0` on a loop ticking every 33 ms, the device answering each
/// write `lag` after it was sent, until `until` has passed: every volume write with the time it
/// was sent at.
fn run_climb(app: &mut App, t0: Instant, lag: Duration, until: Duration) -> Vec<(Duration, i64)> {
    let mut sent = Vec::new();
    let mut due: Vec<(Duration, i64)> = Vec::new();
    let mut at = Duration::ZERO;
    while at < until {
        at += Duration::from_millis(33);
        let ready: Vec<i64> = due
            .iter()
            .filter(|(when, _)| *when <= at)
            .map(|(_, value)| *value)
            .collect();
        due.retain(|(when, _)| *when > at);
        for value in ready {
            hear(app, VOLUME, value);
        }
        app.tick(t0 + at);
        for value in volumes(&confirmed(app)) {
            sent.push((at, value));
            due.push((at + lag, value));
        }
    }
    sent
}

/// From 50%, a click at 90% writes 75% at once, then the value rises a step at a time, a tenth
/// of the range a second: about 80% at half a second, 90% (and no more) at one and a half.
#[test]
fn a_raise_above_three_quarters_writes_75_at_once_then_climbs_a_tenth_a_second() {
    let mut app = app_at(64);
    let t0 = app.now;
    let volume = Bar::Row(row_of(&app, "volume"));
    let writes = press_bar(&mut app, volume, wide(), col(114));
    // 75% of 0..127 is 95.25: the step below it.
    assert_eq!(volumes(&writes), vec![95]);
    assert!(app.climbing());
    answer(&mut app);
    app.tick(t0);

    let sent = run_climb(
        &mut app,
        t0,
        Duration::from_millis(50),
        Duration::from_secs(3),
    );
    let values: Vec<i64> = sent.iter().map(|(_, value)| *value).collect();
    assert_eq!(
        values,
        (96..=114).collect::<Vec<_>>(),
        "one step at a time, to 90%"
    );
    let at = |value: i64| sent.iter().find(|(_, v)| *v == value).expect("sent").0;
    // 95.25 + 0.1 * 127 * t: step 101 near half a second, 114 near one and a half.
    assert!((Duration::from_millis(350)..=Duration::from_millis(700)).contains(&at(101)));
    assert!((Duration::from_millis(1300)..=Duration::from_millis(1700)).contains(&at(114)));
    assert!(!app.climbing(), "the climb ends on its target");
}

/// From 75% to the top takes two and a half seconds.
#[test]
fn the_top_quarter_takes_two_and_a_half_seconds() {
    let mut app = app_at(95);
    let t0 = app.now;
    let volume = Bar::Row(row_of(&app, "volume"));
    let writes = press_bar(&mut app, volume, wide(), col(127));
    assert!(
        writes.is_empty(),
        "already at 75%: nothing to write at once"
    );
    app.tick(t0);
    let sent = run_climb(
        &mut app,
        t0,
        Duration::from_millis(20),
        Duration::from_secs(5),
    );
    let (took, last) = *sent.last().expect("writes");
    assert_eq!(last, 127);
    assert!(
        (Duration::from_millis(2300)..=Duration::from_millis(2800)).contains(&took),
        "took {took:?}"
    );
}

/// Lowering is instant from anywhere, and so is a raise to 75% or below.
#[test]
fn lowering_and_raising_to_three_quarters_are_instant() {
    let mut app = app_at(120);
    let bar = Bar::Row(row_of(&app, "volume"));
    assert_eq!(
        volumes(&press_bar(&mut app, bar, wide(), col(30))),
        vec![30]
    );
    assert!(app.pointer.climb.is_none());
    let _ = release(&mut app, Some((wide(), col(30))));
    answer(&mut app);
    assert_eq!(
        volumes(&press_bar(&mut app, bar, wide(), col(95))),
        vec![95]
    );
    assert!(
        app.pointer.climb.is_none(),
        "75% and below is a plain write"
    );
}

/// The device never receives a volume above what the climb allows at that moment, however late
/// it answers: the step waits behind the unanswered write and is replaced by the newest.
#[test]
fn a_slow_device_is_never_asked_for_more_than_the_climb_allows() {
    let mut app = app_at(64);
    let t0 = app.now;
    let volume = Bar::Row(row_of(&app, "volume"));
    let mut sent = volumes(&press_bar(&mut app, volume, wide(), col(127)));
    assert_eq!(sent, vec![95]);
    // The device is silent for a second and a half; the climb has reached ~114 by then.
    for tenth in 0..=15 {
        app.tick(t0 + Duration::from_millis(100 * tenth));
        assert!(
            confirmed(&mut app).is_empty(),
            "written behind an open write"
        );
    }
    // It answers late: one write, the climb as it stands, not every step it missed.
    answer(&mut app);
    app.tick(t0 + Duration::from_millis(1500));
    let late = volumes(&confirmed(&mut app));
    assert_eq!(late.len(), 1);
    let allowed = 95.25 + 12.7 * 1.5;
    assert!(late[0] as f64 <= allowed, "{late:?} beyond {allowed}");
    assert!(late[0] > 95);
    sent.extend(late);
    assert!(sent.iter().all(|&v| v as f64 <= allowed));
}

/// A device that never answers does not stand in the way for ever: the wait runs out, and the
/// climb ends because the reading is not what it wrote.
#[test]
fn a_device_that_never_answers_ends_the_climb_when_the_wait_runs_out() {
    let mut app = app_at(64);
    let t0 = app.now;
    let volume = Bar::Row(row_of(&app, "volume"));
    press_bar(&mut app, volume, wide(), col(127));
    for second in 1..=8 {
        app.tick(t0 + Duration::from_secs(second));
        let writes = confirmed(&mut app);
        assert!(writes.is_empty(), "second {second}: {writes:?}");
    }
    assert!(app.pointer.climb.is_none());
}

/// A volume changed elsewhere (the knob) ends the climb instead of being climbed from.
#[test]
fn a_reading_that_is_not_the_last_step_written_ends_the_climb() {
    let mut app = app_at(64);
    let t0 = app.now;
    let volume = Bar::Row(row_of(&app, "volume"));
    press_bar(&mut app, volume, wide(), col(127));
    answer(&mut app);
    hear(&mut app, VOLUME, 30);
    app.tick(t0 + Duration::from_millis(500));
    assert!(confirmed(&mut app).is_empty());
    assert!(app.pointer.climb.is_none());
}

/// `after` later, by the climb's own clock rather than the moment the last reading was heard.
fn wait(app: &mut App, after: Duration) {
    let from = app.pointer.climb.as_ref().map_or(app.now, |climb| climb.at);
    app.tick(from + after);
}

/// The volume on its way up from 100, the climb's first step written and heard: 101.
fn climbing_at_101() -> App {
    climb_from_100(app_at(100))
}

/// `app`'s volume, which reads 100, dragged to its top: the climb's first step written and heard.
fn climb_from_100(mut app: App) -> App {
    let volume = Bar::Row(row_of(&app, "volume"));
    let mut writes = press_bar(&mut app, volume, wide(), col(127));
    writes.extend(release(&mut app, Some((wide(), col(127)))));
    wait(&mut app, Duration::from_millis(500));
    writes.extend(confirmed(&mut app));
    assert_eq!(volumes(&writes), vec![101]);
    answer(&mut app);
    app
}

/// A Freya 2, which has a mute and a power switch, on and not muted, its volume at `volume`.
fn preamp_at(volume: i64) -> App {
    let mut app = App::new(
        crate::tui::test_support::profile_named("freya2"),
        "freya".into(),
        &TuiConfig::default(),
        vec![DeviceRow::for_test("freya")],
    );
    hear(&mut app, "6.1", volume);
    hear(&mut app, "4.1", 0);
    hear(&mut app, "10", 1);
    app
}

/// A device that reads itself muted, or off, is not climbed on, whoever muted it: no step more is
/// written and the climb is over, so unmuting does not take it up again.
#[test]
fn a_device_muted_or_off_is_not_climbed_on() {
    for (toggle, id, silent, sounding) in [("mute", "4.1", 1, 0), ("power", "10", 0, 1)] {
        let mut app = climb_from_100(preamp_at(100));
        assert!(app.climbing(), "{toggle}: on its way up");
        hear(&mut app, id, silent);
        wait(&mut app, Duration::from_millis(500));
        let writes = confirmed(&mut app);
        assert!(writes.is_empty(), "{toggle}: {writes:?}");
        assert!(!app.climbing(), "{toggle}: the climb went on");
        hear(&mut app, id, sounding);
        wait(&mut app, Duration::from_secs(2));
        assert!(confirmed(&mut app).is_empty(), "{toggle}: taken up");
    }
}

/// On a muted device a click above three quarters writes three quarters and no more.
#[test]
fn a_raise_on_a_muted_device_stops_at_three_quarters() {
    let mut app = preamp_at(64);
    hear(&mut app, "4.1", 1);
    let volume = Bar::Row(row_of(&app, "volume"));
    let writes = press_bar(&mut app, volume, wide(), col(120));
    assert_eq!(volumes(&writes), vec![95]);
    let _ = release(&mut app, Some((wide(), col(120))));
    answer(&mut app);
    wait(&mut app, Duration::from_secs(2));
    let writes = confirmed(&mut app);
    assert!(writes.is_empty(), "{writes:?}");
    assert!(!app.climbing());
}

/// Every step of the Volume above three quarters names the level it was worked out from, and so
/// does every lowering, however low; a raise to three quarters or below is a plain set.
#[test]
fn a_loud_step_names_the_level_it_was_worked_out_from() {
    let mut app = climbing_at_101();
    wait(&mut app, Duration::from_millis(500));
    let step = |raw, from| Intent::SetFrom {
        key: "volume".into(),
        raw,
        from,
    };
    assert_eq!(confirmed(&mut app), vec![step(102, 101)]);
    answer(&mut app);
    let volume = Bar::Row(row_of(&app, "volume"));
    let lower = press_bar(&mut app, volume, wide(), col(97));
    assert_eq!(lower, vec![step(97, 102)]);
    let _ = release(&mut app, Some((wide(), col(97))));
    answer(&mut app);
    let mut from = 97;
    for quiet in [95, 60, 1] {
        let lower = press_bar(&mut app, volume, wide(), col(quiet));
        assert_eq!(lower, vec![step(quiet, from)]);
        let _ = release(&mut app, Some((wide(), col(quiet))));
        answer(&mut app);
        from = quiet;
    }
    let raise = press_bar(&mut app, volume, wide(), col(95));
    assert_eq!(raise, vec![super::super::intent::set("volume", "95")]);
}

/// On a volume kept from before a lost link too: at or below the level shown a step is a lowering,
/// and names itself, no other level being known; above it the first step is a plain set.
#[test]
fn a_step_from_a_kept_volume_says_whether_it_is_a_lowering() {
    let lower = |raw| Intent::SetFrom {
        key: "volume".into(),
        raw,
        from: raw,
    };
    let raise = |raw: &str| super::super::intent::set("volume", raw);
    for (kept, at, written) in [
        (100, 98, lower(95)),
        (90, 60, lower(60)),
        (60, 60, lower(60)),
        (60, 80, raise("80")),
        (60, 110, raise("95")),
        (100, 110, raise("95")),
    ] {
        let mut app = app_at(kept);
        relinked(&mut app);
        let volume = Bar::Row(row_of(&app, "volume"));
        let sent = press_bar(&mut app, volume, wide(), col(at));
        assert_eq!(sent, vec![written], "kept {kept}, pressed at {at}");
    }
}

/// A step the daemon did not write leaves nothing on its way: the climb is over, and the next
/// raise is worked out from the reading the answer carried.
#[test]
fn a_step_not_written_ends_the_climb_at_the_reading() {
    let mut app = climbing_at_101();
    wait(&mut app, Duration::from_millis(500));
    assert_eq!(volumes(&confirmed(&mut app)), vec![102]);
    let now = app.now;
    app.not_written(crate::tui::test_support::plain_vo(VOLUME, 110), now);
    assert!(app.readings.pending.is_empty() && app.readings.sent.is_empty());
    wait(&mut app, Duration::from_secs(2));
    assert!(confirmed(&mut app).is_empty());
    assert!(!app.climbing());
    let volume = Bar::Row(row_of(&app, "volume"));
    press_bar(&mut app, volume, wide(), col(127));
    wait(&mut app, Duration::from_millis(500));
    let writes = confirmed(&mut app);
    assert_eq!(
        writes,
        vec![Intent::SetFrom {
            key: "volume".into(),
            raw: 111,
            from: 110
        }]
    );
}

/// Any key stops the climb where it is and then does what it does; `m` mutes at once.
#[test]
fn any_key_stops_the_climb_and_m_mutes() {
    for code in [KeyCode::Down, KeyCode::Char('m'), KeyCode::Char('x')] {
        let mut app = app_at(64);
        let t0 = app.now;
        let volume = Bar::Row(row_of(&app, "volume"));
        press_bar(&mut app, volume, wide(), col(127));
        answer(&mut app);
        app.tick(t0 + Duration::from_millis(500));
        let intents = press(&mut app, code);
        assert!(app.pointer.climb.is_none(), "{code:?}");
        assert!(app.pointer.bar_drag.is_none(), "{code:?}");
        app.tick(t0 + Duration::from_secs(3));
        assert!(confirmed(&mut app).is_empty(), "{code:?} the climb went on");
        if code == KeyCode::Char('m') {
            assert!(
                intents
                    .iter()
                    .any(|i| matches!(i, Intent::Set { key, .. } if key == "mute")),
                "{intents:?}"
            );
        }
    }
}

/// A click on the bar below the reached value lowers at once and ends the climb; a new click or
/// drag above sets a new target and the climb carries on toward it.
#[test]
fn a_lower_click_ends_the_climb_and_a_higher_one_retargets_it() {
    let mut app = app_at(64);
    let t0 = app.now;
    let volume = Bar::Row(row_of(&app, "volume"));
    press_bar(&mut app, volume, wide(), col(110));
    answer(&mut app);
    app.tick(t0);
    app.tick(t0 + Duration::from_millis(500));
    // Letting go mid-climb writes nothing the climb has not paid for: the reading is 95, so no
    // more than 96, and nothing at all when the answer is outstanding.
    let released = release(&mut app, Some((wide(), col(110))));
    assert!(highest(&released) <= 96, "{released:?}");
    // Retarget upward mid-climb: the climb goes on from where it is.
    assert!(press_bar(&mut app, volume, wide(), col(125)).len() <= 1);
    assert_eq!(
        app.pointer.climb.as_ref().map(VolumeClimb::target),
        Some(125)
    );
    let _ = release(&mut app, Some((wide(), col(125))));
    answer(&mut app);
    app.tick(t0 + Duration::from_millis(1000));
    let writes = volumes(&confirmed(&mut app));
    assert!(writes.iter().all(|&v| v < 125));
    answer(&mut app);
    // Below what it has reached: a plain write, the climb gone.
    let writes = press_bar(&mut app, volume, wide(), col(70));
    assert_eq!(volumes(&writes), vec![70]);
    assert!(app.pointer.climb.is_none());
    let _ = release(&mut app, Some((wide(), col(70))));
    app.tick(t0 + Duration::from_secs(3));
    answer(&mut app);
    assert!(confirmed(&mut app).is_empty());
}

/// Balance and Loudness never climb, whatever the value.
#[test]
fn balance_and_loudness_never_climb() {
    let mut app = app_at(64);
    let balance = Bar::Row(row_of(&app, "balance"));
    let area = Rect::new(10, 3, 15, 1);
    let writes = press_bar(&mut app, balance, area, 24);
    assert_eq!(writes.len(), 1);
    assert!(app.pointer.climb.is_none());
    let _ = release(&mut app, Some((area, 24)));
    let writes = press_bar(&mut app, Bar::Loudness, wide(), col(127));
    assert_eq!(writes.len(), 1);
    assert!(app.pointer.climb.is_none());
}

/// A resize in the middle of a climb keeps its target and its pace.
#[test]
fn a_resize_mid_climb_keeps_the_target() {
    let mut app = app_at(64);
    let t0 = app.now;
    let volume = Bar::Row(row_of(&app, "volume"));
    press_bar(&mut app, volume, wide(), col(120));
    answer(&mut app);
    app.resize(140, 40);
    app.tick(t0 + Duration::from_millis(500));
    assert_eq!(
        app.pointer.climb.as_ref().map(VolumeClimb::target),
        Some(120)
    );
    assert_eq!(volumes(&confirmed(&mut app)), vec![96]);
}

/// A loop that stalled does not jump the climb: it is one step above the reading, whatever the
/// time that passed.
#[test]
fn a_stalled_loop_slows_the_climb_instead_of_jumping_it() {
    let mut app = app_at(64);
    let t0 = app.now;
    let volume = Bar::Row(row_of(&app, "volume"));
    press_bar(&mut app, volume, wide(), col(127));
    answer(&mut app);
    app.tick(t0 + Duration::from_secs(60));
    let writes = volumes(&confirmed(&mut app));
    assert_eq!(writes, vec![96], "one step above the reading, no more");
}

/// While climbing, the target's cell is drawn dim on the bar and the filled part keeps its
/// shades.
#[test]
fn the_target_cell_is_drawn_dim_while_climbing() {
    let mut app = app_at(64);
    let volume = Bar::Row(row_of(&app, "volume"));
    let hits = hits_of(&app, (80, 24));
    let area = hits
        .bar_area(Hit::LevelBar(row_of(&app, "volume")))
        .expect("the bar");
    let theme = Theme::new(false);
    let draw = |app: &App| {
        let mut terminal = Terminal::new(TestBackend::new(80, 24)).expect("a terminal");
        let mut hits = HitMap::default();
        terminal
            .draw(|f| {
                render::draw(f, app, &theme, &mut hits);
            })
            .expect("the frame draws");
        terminal.backend().buffer().clone()
    };
    let dim = crate::tui::widgets::rows::own_colours(theme.style(Role::Dim));
    let style_at = |buffer: &ratatui::buffer::Buffer, x: u16| {
        let style = buffer.cell((x, area.y)).expect("a cell").style();
        style.add_modifier
    };
    // The row's own colour shows through a style with none of its own, so the weight is what
    // tells the dim cell apart at 16 colours.
    let dim = dim.add_modifier;
    let before = draw(&app);
    let last = area.x + area.width - 1;
    assert_ne!(style_at(&before, last), dim, "not dim before the climb");

    press_bar(&mut app, volume, area, area.x + area.width - 1);
    assert!(app.pointer.climb.is_some());
    let after = draw(&app);
    assert_eq!(style_at(&after, last), dim, "the target's cell is dim");
    assert_eq!(after.cell((last, area.y)).expect("a cell").symbol(), "█");
    assert_eq!(
        style_at(&after, area.x),
        style_at(&before, area.x),
        "the filled part keeps its shades"
    );
}

/// The bar draws the dragged value at once, before the device has confirmed anything, and the
/// Volume's bar draws the step the climb has reached rather than its target.
#[test]
fn a_held_bar_draws_the_dragged_value_at_once() {
    let mut app = app_at(10);
    let balance = app.profile.control_by_key("balance").expect("balance").id;
    let row = row_of(&app, "balance");
    let area = Rect::new(10, 3, 15, 1);
    assert_eq!(app.dragged_raw(balance), None);
    press_bar(&mut app, Bar::Row(row), area, 24);
    assert_eq!(
        app.dragged_raw(balance),
        Some(127),
        "the reading is still 64"
    );
    let _ = release(&mut app, Some((area, 24)));
    assert_eq!(
        app.dragged_raw(balance),
        None,
        "let go, the readings draw again"
    );

    let volume_id = app.volume().expect("volume").id;
    let volume = Bar::Row(row_of(&app, "volume"));
    press_bar(&mut app, volume, wide(), col(127));
    assert_eq!(app.dragged_raw(volume_id), Some(95), "75%, not the target");
}

// ---- the glide waits for the device ----

/// The highest Volume value among `intents`, 0 for none.
fn highest(intents: &[Intent]) -> i64 {
    intents
        .iter()
        .filter_map(|intent| match intent {
            Intent::Set { key, value, .. } if key == "volume" => value.parse().ok(),
            Intent::SetFrom { key, raw, .. } if key == "volume" => Some(*raw),
            _ => None,
        })
        .max()
        .unwrap_or(0)
}

/// A silent device with the last reading 64: the click at the top writes 75%, the bar is dragged
/// back a little and held for 2.6 s (the climb on a clock would be at the top by then), and then
/// the wait expires, or a key is pressed. No write is ever above 95 plus one step.
fn silent_then(finish: impl FnOnce(&mut App, Instant) -> Vec<Intent>) {
    let mut app = app_at(64);
    let t0 = app.now;
    let volume = Bar::Row(row_of(&app, "volume"));
    let mut sent = press_bar(&mut app, volume, wide(), col(127));
    assert_eq!(volumes(&sent), vec![95]);
    let mut at = Duration::ZERO;
    while at < Duration::from_millis(2600) {
        at += Duration::from_millis(33);
        app.tick(t0 + at);
        sent.extend(confirmed(&mut app));
    }
    sent.extend(to(&mut app, wide(), col(110)));
    let end = finish(&mut app, t0 + at);
    sent.extend(end);
    assert!(
        highest(&sent) <= 96,
        "a raise above 95 plus one step reached the device: {sent:?}"
    );
}

#[test]
fn a_held_step_never_jumps_a_silent_device_when_the_wait_runs_out() {
    silent_then(|app, now| {
        let mut sent = Vec::new();
        for tenth in 1..=30 {
            app.tick(now + Duration::from_millis(100 * tenth));
            sent.extend(confirmed(app));
        }
        sent
    });
}

#[test]
fn a_held_step_never_jumps_a_silent_device_when_m_is_pressed() {
    silent_then(|app, _| press(app, KeyCode::Char('m')));
}

#[test]
fn a_held_step_never_jumps_a_silent_device_when_a_key_is_pressed() {
    silent_then(|app, _| press(app, KeyCode::Char('x')));
}

/// A 2 s late answer is followed by one step above the answered value, not by the height the
/// clock reached while the device was silent.
#[test]
fn a_late_answer_resumes_the_climb_one_step_above_it() {
    let mut app = app_at(64);
    let t0 = app.now;
    let volume = Bar::Row(row_of(&app, "volume"));
    assert_eq!(
        volumes(&press_bar(&mut app, volume, wide(), col(127))),
        vec![95]
    );
    let mut at = Duration::ZERO;
    while at < Duration::from_secs(2) {
        at += Duration::from_millis(33);
        app.tick(t0 + at);
        assert!(confirmed(&mut app).is_empty());
    }
    answer(&mut app);
    app.tick(t0 + at + Duration::from_millis(33));
    assert_eq!(volumes(&confirmed(&mut app)), vec![96]);
}

/// A device that answers each write in 50 ms still climbs 75% to 100% in about 2.5 s.
#[test]
fn a_responsive_device_climbs_in_two_and_a_half_seconds() {
    let mut app = app_at(95);
    let t0 = app.now;
    let volume = Bar::Row(row_of(&app, "volume"));
    let mut due: Vec<(Duration, i64)> = Vec::new();
    let mut at = Duration::ZERO;
    app.tick(t0);
    for value in volumes(&press_bar(&mut app, volume, wide(), col(127))) {
        due.push((at + Duration::from_millis(50), value));
    }
    let mut done = None;
    while at < Duration::from_secs(6) && done.is_none() {
        at += Duration::from_millis(33);
        for (_, value) in due.iter().filter(|(when, _)| *when <= at) {
            hear(&mut app, VOLUME, *value);
        }
        due.retain(|(when, _)| *when > at);
        app.tick(t0 + at);
        for value in volumes(&confirmed(&mut app)) {
            due.push((at + Duration::from_millis(50), value));
            if value == 127 {
                done = Some(at);
            }
        }
    }
    let took = done.expect("the climb reached the top");
    assert!(
        (Duration::from_millis(2200)..=Duration::from_millis(2800)).contains(&took),
        "took {took:?}"
    );
}

/// Whatever order the readings come in, no volume write is above the last reading plus one step
/// (or above 75% itself).
#[test]
fn readings_out_of_order_never_let_a_write_exceed_the_reading_plus_one() {
    let mut app = app_at(64);
    let t0 = app.now;
    let volume = Bar::Row(row_of(&app, "volume"));
    let mut sent = volumes(&press_bar(&mut app, volume, wide(), col(127)));
    let script = [95, 96, 90, 97, 96, 99, 98];
    let mut at = Duration::ZERO;
    for heard in script {
        at += Duration::from_millis(400);
        hear(&mut app, VOLUME, heard);
        let reading = heard;
        app.tick(t0 + at);
        for write in volumes(&confirmed(&mut app)) {
            assert!(
                write <= 95 || write <= reading + 1,
                "{write} after a reading of {reading}"
            );
            sent.push(write);
        }
    }
    assert!(sent.iter().all(|&w| w <= 100), "{sent:?}");
}

/// The Balance marker lands on the clicked cell, at 80x24 and at 140x40. The text after the
/// track changes width with the value, which can move the track by a cell, so each click is
/// repeated on the track the value it sets is drawn with until the two agree.
#[test]
fn a_balance_click_draws_the_marker_on_the_clicked_cell() {
    for size in [(80, 24), (140, 40)] {
        let setup = || {
            let mut app = app_at(40);
            app.resize(size.0, size.1);
            hear(&mut app, BALANCE, 20);
            app
        };
        let draw = |app: &App| {
            let mut terminal = Terminal::new(TestBackend::new(size.0, size.1)).expect("terminal");
            let mut hits = HitMap::default();
            terminal
                .draw(|f| {
                    render::draw(f, app, &Theme::new(false), &mut hits);
                })
                .expect("draws");
            (hits, terminal.backend().buffer().clone())
        };
        let app = setup();
        let row = row_of(&app, "balance");
        let first = hits_of(&app, size)
            .bar_area(Hit::LevelBar(row))
            .expect("the track");
        for index in 0..first.width {
            let mut area = first;
            let mut settled = None;
            for _ in 0..4 {
                let mut probe = setup();
                let cell = area.x + index;
                let writes = press_bar(&mut probe, Bar::Row(row), area, cell);
                let Some(Intent::Set { value, .. }) = writes.first() else {
                    panic!("no write at cell {cell}: {writes:?}");
                };
                hear(&mut probe, BALANCE, value.parse().expect("a number"));
                let _ = release(&mut probe, Some((area, cell)));
                let (hits, buffer) = draw(&probe);
                let drawn = hits.bar_area(Hit::LevelBar(row)).expect("the track");
                if drawn == area {
                    settled = Some((area, buffer));
                    break;
                }
                area = drawn;
            }
            let Some((area, buffer)) = settled else {
                continue;
            };
            let marker = (area.x..area.x + area.width)
                .find(|&x| buffer.cell((x, area.y)).expect("cell").symbol() == "┃")
                .expect("a marker");
            assert_eq!(marker, area.x + index, "{size:?}: clicked cell {index}");
        }
    }
}

/// For every track width the layouts draw, the step a cell stands for is drawn on that cell.
#[test]
fn a_cell_of_a_balance_track_is_the_one_its_value_is_drawn_on() {
    for width in 9u16..=25 {
        let bar = Rect::new(3, 0, width, 1);
        for cell in 3..3 + width {
            let value = marker_at(cell, bar, 1, 127);
            let drawn = (value - 1) * i64::from(width - 1) / 126;
            assert_eq!(drawn, i64::from(cell - 3), "width {width}, cell {cell}");
        }
    }
}

// ---- the climb stops where the user cannot see it ----

/// A climb in progress on a responsive device, then `stop` happens: no further Volume write.
fn stops_climb(stop: impl FnOnce(&mut App, &HitMap)) {
    let mut app = app_at(95);
    let t0 = app.now;
    let volume = Bar::Row(row_of(&app, "volume"));
    app.tick(t0);
    press_bar(&mut app, volume, wide(), col(127));
    let _ = release(&mut app, Some((wide(), col(127))));
    let hits = hits_of(&app, (80, 24));
    let early = run_climb(
        &mut app,
        t0,
        Duration::from_millis(20),
        Duration::from_millis(500),
    );
    assert!(!early.is_empty(), "the climb is under way");
    stop(&mut app, &hits);
    let late = run_climb(
        &mut app,
        t0 + Duration::from_millis(500),
        Duration::from_millis(20),
        Duration::from_secs(4),
    );
    assert!(late.is_empty(), "wrote after the stop: {late:?}");
}

/// A press resolved as the loop does: the climb stops unless it was on the Volume bar.
fn pressed(app: &mut App, hits: &HitMap, x: u16, y: u16) -> Option<MouseAction> {
    let action = click(hits, app, x, y);
    press_elsewhere(app, action.as_ref());
    action
}

#[test]
fn a_click_on_a_tab_stops_the_climb() {
    stops_climb(|app, hits| {
        let tab = hits.area_of(Hit::Tab(Screen::Tone)).expect("the Tone tab");
        let action = pressed(app, hits, tab.x, tab.y);
        if let Some(MouseAction::Screen(screen)) = action {
            app.show(screen);
        }
    });
}

#[test]
fn a_click_on_another_row_stops_the_climb() {
    stops_climb(|app, hits| {
        let other = row_of(app, "balance");
        let area = hits
            .area_of(Hit::Row(Pane::Controls, other))
            .expect("a row");
        let action = pressed(app, hits, area.x + 1, area.y);
        assert!(matches!(action, Some(MouseAction::Focus(..))), "{action:?}");
    });
}

#[test]
fn a_box_opening_stops_the_climb() {
    stops_climb(|app, _| {
        press(app, KeyCode::Char('s'));
        assert!(app.overlays.settings.is_some());
    });
}

#[test]
fn a_screen_change_by_key_stops_the_climb() {
    stops_climb(|app, _| {
        press(app, KeyCode::Char('t'));
    });
}

/// A press on the Volume bar itself keeps the climb: above sets a new target.
#[test]
fn a_press_on_the_volume_bar_keeps_the_climb() {
    let mut app = app_at(95);
    let volume = Bar::Row(row_of(&app, "volume"));
    press_bar(&mut app, volume, wide(), col(110));
    let action = MouseAction::BarPress {
        bar: volume,
        at: col(120),
        area: wide(),
    };
    press_elsewhere(&mut app, Some(&action));
    assert!(app.pointer.climb.is_some());
}

// ---- a lowering the device has not confirmed ----

/// Confirmed at 120, a click at 21 whose echo is lost, the wait expires, then a click at 118: the
/// raise is judged from 21, so nothing above 75% (or 21 plus a step) is written.
#[test]
fn a_raise_after_a_lowering_with_a_lost_echo_climbs_from_the_lowering() {
    let mut app = app_at(120);
    let t0 = app.now;
    let volume = Bar::Row(row_of(&app, "volume"));
    let low = press_bar(&mut app, volume, wide(), col(21));
    assert_eq!(volumes(&low), vec![21]);
    let _ = release(&mut app, Some((wide(), col(21))));
    // No echo: the wait expires and the bar still reads 120.
    app.tick(t0 + Duration::from_secs(6));
    assert!(app.readings.pending.is_empty());
    let mut sent = press_bar(&mut app, volume, wide(), col(118));
    sent.extend(release(&mut app, Some((wide(), col(118)))));
    assert!(
        highest(&sent) <= 95,
        "a raise from a stale reading: {sent:?}"
    );
    // The climb started from 21: its first write is 75%, not 121.
    assert_eq!(volumes(&sent), vec![95]);
}

/// A raise whose answer was lost may have reached the device: a click on a lower level is written,
/// once, though the bar reads that level already. Where nothing louder was sent, it is not.
#[test]
fn a_click_below_the_last_step_sent_is_written_though_the_bar_reads_it() {
    let mut app = app_at(50);
    let volume = Bar::Row(row_of(&app, "volume"));
    let click = |app: &mut App, raw: i64| {
        let mut writes = press_bar(app, volume, wide(), col(raw));
        writes.extend(release(app, Some((wide(), col(raw)))));
        volumes(&writes)
    };
    assert!(
        click(&mut app, 50).is_empty(),
        "it reads 50, nothing was sent"
    );
    assert_eq!(click(&mut app, 95), vec![95]);
    app.tick(app.now + Duration::from_secs(6));
    assert!(app.readings.pending.is_empty(), "the wait for 95 ran out");
    assert_eq!(click(&mut app, 50), vec![50]);
    app.tick(app.now + Duration::from_secs(6));
    assert!(click(&mut app, 50).is_empty(), "50 was the last one sent");
}

/// The device behind the daemon, which has forgotten every step asked before: a raise worked out
/// from another level than `read`, the volume it last read, is not written and is answered with
/// that reading; any other step is written and read back.
struct Behind {
    /// Where the volume is.
    level: i64,
    /// What the daemon last read.
    read: i64,
    /// The steps written.
    took: Vec<i64>,
}

impl Behind {
    /// Carry out `intents`, none of which may raise the volume above three quarters by more than a
    /// step.
    fn take(&mut self, app: &mut App, intents: &[Intent]) {
        for intent in intents {
            let (raw, now) = (volume_of(intent), app.now);
            let from = match intent {
                Intent::SetFrom { from, .. } => *from,
                _ => raw,
            };
            if raw > from && from != self.read {
                app.not_written(crate::tui::test_support::plain_vo(VOLUME, self.read), now);
                continue;
            }
            self.took.push(raw);
            assert!(
                raw <= 95 || raw <= self.level + 1,
                "{} steps at once: {:?}",
                raw - self.level,
                self.took
            );
            (self.level, self.read) = (raw, raw);
            let read = crate::tui::test_support::plain_vo(VOLUME, raw);
            app.apply(crate::backend::Update::Status(read), now);
        }
    }

    /// Click the volume's bar at `raw`, the button `held` for as long as the climb takes or let go
    /// at once, and give it three seconds.
    fn click(&mut self, app: &mut App, raw: i64, held: bool) {
        let volume = Bar::Row(row_of(app, "volume"));
        let writes = press_bar(app, volume, wide(), col(raw));
        self.take(app, &writes);
        if !held {
            let writes = release(app, Some((wide(), col(raw))));
            self.take(app, &writes);
        }
        let t0 = app.now;
        for tick in 1..=60 {
            app.tick(t0 + Duration::from_millis(50 * tick));
            let writes = confirmed(app);
            self.take(app, &writes);
        }
        let writes = release(app, Some((wide(), col(raw))));
        self.take(app, &writes);
    }
}

/// A volume that reads 120 lowered to 100 with the answer lost, whether the lowering reached the
/// device or not, and the bar pressed at 118 once the daemon has forgotten it: the device ends at
/// 118, and goes there from 100 one step at a time.
#[test]
fn a_press_after_a_lost_answer_ends_where_it_points_with_no_jump() {
    for level in [100, 120] {
        for held in [true, false] {
            let mut app = app_at(120);
            let volume = Bar::Row(row_of(&app, "volume"));
            let mut lowered = press_bar(&mut app, volume, wide(), col(100));
            lowered.extend(release(&mut app, Some((wide(), col(100)))));
            assert_eq!(volumes(&lowered), vec![100]);
            app.tick(app.now + Duration::from_secs(6));
            let mut device = Behind {
                level,
                read: 120,
                took: Vec::new(),
            };
            device.click(&mut app, 118, held);
            let climbed: Vec<i64> = (100..=118).collect();
            assert_eq!(device.took, climbed, "at {level}, held: {held}");
        }
    }
}

/// A click while the link is away is refused. The same click with the link back lowers the volume to
/// where it points, though it is above the step refused.
#[test]
fn a_press_after_a_refused_lowering_ends_where_it_points() {
    for held in [true, false] {
        let mut app = app_at(120);
        relinked(&mut app);
        let volume = Bar::Row(row_of(&app, "volume"));
        let refused = press_bar(&mut app, volume, wide(), col(110));
        assert_eq!(volumes(&refused), vec![95]);
        app.write_failed(&crate::recovery::Failure::of(
            crate::recovery::Kind::Dropped,
            "device not connected",
        ));
        let _ = release(&mut app, None);
        app.replace_all(
            vec![crate::tui::test_support::plain_vo(VOLUME, 120)],
            app.now,
        );
        let mut device = Behind {
            level: 120,
            read: 120,
            took: Vec::new(),
        };
        device.click(&mut app, 110, held);
        assert_eq!(device.level, 110, "held: {held}, {:?}", device.took);
    }
}

/// A quick drag down to 50 and back up, released before 50 is answered: nothing above 75% (or 50
/// plus a step) is written.
#[test]
fn a_drag_down_and_back_up_before_the_answer_writes_nothing_above_the_base() {
    let mut app = app_at(120);
    let t0 = app.now;
    let volume = Bar::Row(row_of(&app, "volume"));
    let mut sent = press_bar(&mut app, volume, wide(), col(50));
    sent.extend(to(&mut app, wide(), col(118)));
    sent.extend(release(&mut app, Some((wide(), col(118)))));
    for tenth in 1..=20 {
        app.tick(t0 + Duration::from_millis(100 * tenth));
        sent.extend(confirmed(&mut app));
    }
    assert!(highest(&sent) <= 95, "{sent:?}");
}

/// Once the device has confirmed the value sent, a later raise made elsewhere (the knob) is the
/// base: a small lowering click above 75% writes its value at once rather than dipping to the
/// older sent value and climbing back.
#[test]
fn a_confirmed_send_leaves_the_reading_as_the_base() {
    let mut app = app_at(120);
    let volume = Bar::Row(row_of(&app, "volume"));
    let mut lowered = press_bar(&mut app, volume, wide(), col(118));
    lowered.extend(release(&mut app, Some((wide(), col(118)))));
    assert_eq!(volumes(&lowered), vec![118]);
    answer(&mut app);
    assert!(
        app.readings.sent.is_empty(),
        "the confirmed send is still the base"
    );
    // The knob raises the volume on the device itself.
    hear(&mut app, VOLUME, 125);
    let mut clicked = press_bar(&mut app, volume, wide(), col(122));
    clicked.extend(release(&mut app, Some((wide(), col(122)))));
    assert_eq!(volumes(&clicked), vec![122], "the lowering dipped first");
}

/// The wheel stops the climb where it stands, as a press elsewhere does; moves and releases do
/// not.
#[test]
fn the_wheel_stops_the_climb() {
    let mut app = app_at(95);
    let volume = Bar::Row(row_of(&app, "volume"));
    press_bar(&mut app, volume, wide(), col(127));
    let drag = mouse_at(MouseEventKind::Drag(MouseButton::Left), 0, 0);
    mouse_event_unmatched(&mut app, drag.kind);
    assert!(app.pointer.climb.is_some(), "a drag is not a press");
    let hits = hits_of(&app, (80, 24));
    let area = hits
        .bar_area(Hit::LevelBar(row_of(&app, "volume")))
        .expect("the bar");
    let wheel = mouse_at(MouseEventKind::ScrollUp, area.x, area.y);
    let action = mouse::resolve(&hits, wheel, &app);
    assert!(matches!(action, Some(MouseAction::Intent(_))));
    super::mouse_event(&mut app, wheel.kind, action.as_ref());
    assert!(app.pointer.climb.is_none());
}

fn mouse_event_unmatched(app: &mut App, kind: MouseEventKind) {
    super::mouse_event(app, kind, None);
}

// ---- the keys and the wheel above three quarters ----

/// A one-notch raise of the Volume, as `+`, `→` on its row and the wheel send it.
/// The Volume says that it is at `raw`, on its way to `to`.
fn hear_walk(app: &mut App, raw: i64, to: i64) {
    let profile = profile();
    let step = u8::try_from(raw).expect("a step");
    let m = Message::status(FunctionId::one(10), Value::U8(step));
    let value = ValueObject {
        on_way: OnWay::of(&profile, &m, to),
        ..ValueObject::from_reading(&describe(&profile, &m), &m)
    };
    app.apply(crate::backend::Update::Status(value), app.now);
}

/// While the Volume walks, a step of the bar is worked out from where the walk ends: one below that is
/// a lowering, though it is above the reading, and one on a level passed is written.
#[test]
fn a_step_in_a_walk_goes_from_where_the_walk_ends() {
    for (want, from) in [(60, 80), (40, 80), (20, 80)] {
        let mut app = app_at(30);
        hear_walk(&mut app, 40, 80);
        let bar = Bar::Row(row_of(&app, "volume"));
        let writes = press_bar(&mut app, bar, wide(), col(want));
        let named = Intent::SetFrom {
            key: "volume".into(),
            raw: want,
            from,
        };
        assert_eq!(writes, [named], "{want}");
        assert!(!app.climbing());
    }
}

/// A climb waits for the end of the walk each of its steps sets off, however many reports that makes,
/// and goes on from there.
#[test]
fn a_climb_waits_for_the_walk_of_each_step() {
    let mut app = app_at(90);
    let bar = Bar::Row(row_of(&app, "volume"));
    let writes = press_bar(&mut app, bar, wide(), col(100));
    assert_eq!(volumes(&writes), [95]);
    for raw in 91..95 {
        hear_walk(&mut app, raw, 95);
        wait(&mut app, Duration::from_millis(300));
        assert_eq!(confirmed(&mut app), [], "at {raw}");
        assert!(app.climbing(), "at {raw}");
    }
    hear(&mut app, VOLUME, 95);
    assert_eq!(volumes(&confirmed(&mut app)), [96]);
    // The knob stops the next one short.
    hear(&mut app, VOLUME, 80);
    assert!(!app.climbing());
}

fn up() -> Intent {
    Intent::Set {
        key: "volume".into(),
        value: "up".into(),
        step: 1,
    }
}

/// Above three quarters, a key held down at the terminal's repeat rate (30 a second) raises the
/// Volume no faster than the glide: over 3.3 s, a tenth of the range a second and the step and a
/// half a rest leaves, never more.
#[test]
fn a_held_key_above_three_quarters_steps_no_faster_than_the_glide() {
    let mut app = app_at(100);
    let start = app.now;
    let gone = (0..100u64)
        .filter(|&n| app.paces(&up(), start + Duration::from_millis(33 * n)))
        .count();
    assert!((40..=43).contains(&gone), "{gone} of 100 presses went");
}

/// Below three quarters, on the way down and on another control, every press goes at once: from
/// 50, the 45 raises that keep the reading and the raises ahead of it below 95.
#[test]
fn below_three_quarters_and_down_every_press_goes() {
    let mut app = app_at(50);
    let start = app.now;
    assert!(
        (0..45u64).all(|n| app.paces(&up(), start + Duration::from_millis(n))),
        "50 + 45 is 95"
    );
    let mut app = app_at(120);
    let down = Intent::Set {
        key: "volume".into(),
        value: "down".into(),
        step: 1,
    };
    assert!((0..100u64).all(|n| app.paces(&down, start + Duration::from_millis(n))));
    let balance = Intent::Set {
        key: "balance".into(),
        value: "up".into(),
        step: 1,
    };
    assert!((0..100u64).all(|n| app.paces(&balance, start + Duration::from_millis(n))));
}

/// After a rest, the first raise above three quarters goes at once, and the next waits its turn.
#[test]
fn after_a_rest_the_first_raise_above_three_quarters_goes_at_once() {
    let mut app = app_at(95);
    let start = app.now;
    assert!(app.paces(&up(), start));
    assert!(!app.paces(&up(), start + Duration::from_millis(10)));
    assert!(app.paces(&up(), start + Duration::from_secs(5)));
    let mut app = app_at(94);
    let gone = (0..10u64)
        .filter(|&n| app.paces(&up(), start + Duration::from_millis(n)))
        .count();
    assert_eq!(
        gone, 2,
        "94 + 1 is 95, then the glide's pace: one step of a rested credit"
    );
}

/// The raises sent ahead of the Volume's echo count toward three quarters, since the reading lags
/// the keys: from 90, five go at once (90 + 5 is 95), then the glide's pace; once the reading
/// moves, the raises are counted from it afresh.
#[test]
fn presses_ahead_of_the_reading_count_toward_three_quarters() {
    let mut app = app_at(90);
    let start = app.now;
    let gone = (0..10u64)
        .filter(|&n| app.paces(&up(), start + Duration::from_millis(n)))
        .count();
    assert_eq!(
        gone, 6,
        "five below three quarters and one of a rested credit"
    );
    hear(&mut app, VOLUME, 80);
    assert!(
        (10..20u64).all(|n| app.paces(&up(), start + Duration::from_millis(n))),
        "80 + 10 is 90"
    );
}

/// A reading that rises covers only as many of the raises sent as it rose by: from 92, three go
/// at once (92 + 3 is 95); the reading at 93 still has two on its way, so the next press is judged
/// from 95 and spends the rested credit, and the one after it has none left.
#[test]
fn a_rise_of_the_reading_covers_only_the_raises_it_shows() {
    let mut app = app_at(92);
    let start = app.now;
    assert!((0..3u64).all(|n| app.paces(&up(), start + Duration::from_millis(n))));
    hear(&mut app, VOLUME, 93);
    assert!(app.paces(&up(), start + Duration::from_millis(3)));
    assert!(!app.paces(&up(), start + Duration::from_millis(4)));
}

/// On a device that walks its Volume, a key held down is followed no further than two steps above
/// where the Volume is, so that it stops soon after the release; presses a hand makes one by one
/// all go, also while it walks to a far level.
#[test]
fn a_held_key_waits_for_a_volume_that_walks() {
    for a_second in [20u64, 25, 30, 33] {
        for by in [1i64, 3] {
            let mut app = app_at(50);
            app.profile.pace.walk_step_ms = 300;
            let start = app.now;
            let press = Intent::Set {
                key: "volume".into(),
                value: "up".into(),
                step: by,
            };
            let (mut raw, mut to) = (50, 50);
            for n in 0..a_second * 5 / 2 {
                let at = Duration::from_millis(1000 * n / a_second);
                let there = 50 + i64::try_from(at.as_millis() / 300).expect("a step");
                raw = there.min(to).max(raw);
                hear_walk(&mut app, raw, to);
                if app.paces(&press, start + at) {
                    to += by;
                }
            }
            assert!(raw > 53, "{by} at {a_second} a second: {raw}");
            assert!(
                to <= raw + 2 * by,
                "{by} at {a_second} a second: {to} from {raw}"
            );
        }
    }
    let mut app = app_at(50);
    app.profile.pace.walk_step_ms = 300;
    let start = app.now;
    hear_walk(&mut app, 52, 70);
    assert!((0..10u64).all(|n| app.paces(&up(), start + Duration::from_millis(100 * n))));
}

/// A raise by several notches costs as many steps of credit, all or nothing: from 100 a rested
/// credit of a step and a half pays for one notch but not for two at once.
#[test]
fn a_raise_by_several_notches_costs_that_many_steps() {
    let mut app = app_at(100);
    let start = app.now;
    let by = |step| Intent::Set {
        key: "volume".into(),
        value: "up".into(),
        step,
    };
    assert!(!app.paces(&by(2), start), "two notches, a step and a half");
    assert!(app.paces(&by(1), start), "the refusal kept the credit");
    assert!(!app.paces(&by(1), start + Duration::from_millis(10)));
}

/// A click on the first, the middle and the last cell of the balance track at 200 columns,
/// where it runs far past the 25 cells it once had, writes the value that cell stands for across
/// the whole track (the volume's own press is paced by its climb, so the balance shows the map).
#[test]
fn a_click_on_the_stretched_balance_track_maps_across_its_whole_width() {
    let app = app_at(40);
    let hits = hits_of(&app, (200, 24));
    let area = hits
        .bar_area(Hit::LevelBar(row_of(&app, "balance")))
        .expect("the balance track is drawn");
    assert!(area.width > 60, "the track is {} cells", area.width);
    let cells = [
        (area.x, 1),
        (area.x + area.width / 2, 64),
        (area.x + area.width - 1, 127),
    ];
    for (x, near) in cells {
        let mut fresh = app_at(40);
        let action = click(&hits, &fresh, x, area.y).expect("a click on the track");
        let writes = carry(&mut fresh, action);
        if near == 64 {
            // The balance already stands on the centre: the middle cell asks for no change.
            assert!(writes.is_empty(), "{x}: {writes:?}");
            continue;
        }
        assert_eq!(writes.len(), 1, "{x}: {writes:?}");
        let text = format!("{:?}", writes[0]);
        let wrote: i64 = text
            .split("value: \"")
            .nth(1)
            .and_then(|rest| rest.split('"').next())
            .and_then(|digits| digits.parse().ok())
            .expect("a written value");
        assert!(
            (wrote - near).abs() <= 2,
            "cell {x} wrote {wrote}, wanted about {near}"
        );
    }
}

// ---- a reading kept from before a lost link ----

/// The volume read 100, the link dropped and is back, and the device has said nothing since: its
/// knob may stand anywhere. A press just below the reading, a lowering of what the bar shows,
/// writes three quarters and never more, whether the bar is let go before the device answers or
/// after, and however long it is held there; so does one on a link that came back unread.
#[test]
fn a_bar_pressed_just_below_a_kept_volume_goes_no_higher_than_three_quarters() {
    let refreshed: fn(&mut App) = relinked;
    let unread: fn(&mut App) = |app| {
        for connected in [false, true] {
            app.apply(crate::backend::Update::Connection { connected }, app.now);
        }
    };
    for link in [refreshed, unread] {
        for answered_first in [true, false] {
            let mut app = app_at(100);
            link(&mut app);
            let t0 = app.now;
            let volume = Bar::Row(row_of(&app, "volume"));
            let mut sent = press_bar(&mut app, volume, wide(), col(98));
            assert_eq!(volumes(&sent), vec![95], "answered first: {answered_first}");
            if answered_first {
                answer(&mut app);
                sent.extend(confirmed(&mut app));
                sent.extend(to(&mut app, wide(), col(98)));
            }
            sent.extend(release(&mut app, Some((wide(), col(98)))));
            answer(&mut app);
            let climbed = run_climb(&mut app, t0, Duration::ZERO, Duration::from_secs(3));
            assert!(
                highest(&sent) <= 95 && climbed.is_empty(),
                "{sent:?} {climbed:?}"
            );
        }
    }
}

/// A daemon too old to say which readings it kept over a lost link answers the refresh after it
/// with the time each was heard, the time it had before for one not heard since. That one is kept
/// all the same; one heard again is where the device is.
#[test]
fn a_volume_an_older_daemon_repeats_from_before_the_link_is_no_level_to_go_from() {
    for (stamp, written) in [(1_000, 95), (2_000, 98)] {
        let mut app = app_at(100);
        let read_at = |ms| svolder_ipc::ValueObject {
            heard_at_ms: Some(ms),
            ..crate::tui::test_support::plain_vo(VOLUME, 100)
        };
        let now = app.now;
        app.apply(crate::backend::Update::Status(read_at(1_000)), now);
        for connected in [false, true] {
            app.apply(crate::backend::Update::Connection { connected }, now);
        }
        app.replace_all(vec![read_at(stamp)], now);
        let volume = Bar::Row(row_of(&app, "volume"));
        let sent = press_bar(&mut app, volume, wide(), col(98));
        assert_eq!(volumes(&sent), vec![written], "heard at {stamp}");
    }
}

/// The answer to a step the daemon did not write can be the first word of a lost link, ahead of the
/// link's own events: the volume it carries is kept from before. The climb is over, and a press
/// below that volume writes three quarters at most.
#[test]
fn a_step_answered_with_a_kept_volume_ends_the_climb_and_is_no_level_to_go_from() {
    let mut app = climbing_at_101();
    wait(&mut app, Duration::from_millis(500));
    assert_eq!(volumes(&confirmed(&mut app)), vec![102]);
    let mut kept = crate::tui::test_support::plain_vo(VOLUME, 101);
    kept.kept = true;
    let now = app.now;
    app.not_written(kept, now);
    let t0 = app.now;
    let climbed = run_climb(&mut app, t0, Duration::ZERO, Duration::from_secs(3));
    assert!(climbed.is_empty() && !app.climbing(), "{climbed:?}");
    let volume = Bar::Row(row_of(&app, "volume"));
    let mut sent = press_bar(&mut app, volume, wide(), col(99));
    sent.extend(release(&mut app, Some((wide(), col(99)))));
    assert_eq!(volumes(&sent), vec![95]);
}

/// A press at three quarters or below goes out as it is, at the kept reading too, which the volume
/// may be above by now; and once the device has spoken a press is judged from what it said.
#[test]
fn a_bar_pressed_low_on_a_kept_volume_is_written_as_it_is() {
    for (kept, pressed) in [(100, 60), (60, 60), (30, 80)] {
        let mut app = app_at(kept);
        relinked(&mut app);
        let volume = Bar::Row(row_of(&app, "volume"));
        let sent = press_bar(&mut app, volume, wide(), col(pressed));
        assert_eq!(volumes(&sent), vec![pressed], "kept {kept}");
    }
    let mut app = app_at(100);
    relinked(&mut app);
    hear(&mut app, VOLUME, 101);
    let volume = Bar::Row(row_of(&app, "volume"));
    let sent = press_bar(&mut app, volume, wide(), col(98));
    assert_eq!(volumes(&sent), vec![98]);
}

/// A press above a kept reading asks for a raise: three quarters at once, and the climb from
/// there once the device has answered.
#[test]
fn a_bar_pressed_above_a_kept_volume_climbs_from_three_quarters() {
    let mut app = app_at(90);
    relinked(&mut app);
    let t0 = app.now;
    let volume = Bar::Row(row_of(&app, "volume"));
    let mut sent = press_bar(&mut app, volume, wide(), col(98));
    sent.extend(release(&mut app, Some((wide(), col(98)))));
    assert_eq!(volumes(&sent), vec![95]);
    hear(&mut app, VOLUME, 95);
    let climbed = run_climb(&mut app, t0, Duration::ZERO, Duration::from_secs(3));
    let steps: Vec<i64> = climbed.iter().map(|(_, value)| *value).collect();
    assert_eq!(steps, vec![96, 97, 98]);
}

/// A drag held below a kept reading as the device reports where it really is goes by that report:
/// a lowering of it is written as asked, and nothing above it is.
#[test]
fn a_drag_on_a_kept_volume_goes_by_what_the_device_says_then() {
    let mut app = app_at(100);
    relinked(&mut app);
    let t0 = app.now;
    let volume = Bar::Row(row_of(&app, "volume"));
    let mut sent = press_bar(&mut app, volume, wide(), col(60));
    hear(&mut app, VOLUME, 40);
    hear(&mut app, VOLUME, 60);
    sent.extend(to(&mut app, wide(), col(99)));
    answer(&mut app);
    sent.extend(release(&mut app, Some((wide(), col(99)))));
    answer(&mut app);
    let climbed = run_climb(&mut app, t0, Duration::ZERO, Duration::from_secs(3));
    assert!(
        highest(&sent) <= 95 && climbed.is_empty(),
        "{sent:?} {climbed:?}"
    );
}

/// What `app` writes in three seconds of its loop, each write read back at once.
fn left_alone(app: &mut App) -> Vec<i64> {
    let t0 = app.now;
    let climbed = run_climb(app, t0, Duration::ZERO, Duration::from_secs(3));
    climbed.iter().map(|(_, value)| *value).collect()
}

/// A drag down from 110 finds the knob turned to 10, told by the answer to a step that was not
/// written or read before the step's own echo: nothing it asks for at or below 110 goes above 10
/// from then on, while the bar is held, when it is let go, and when a key lets go of it.
#[test]
fn a_drag_down_stays_at_a_knob_turned_below_it() {
    let finish: [fn(&mut App) -> Vec<Intent>; 3] = [
        |app| release(app, Some((wide(), col(105)))),
        |app| release(app, None),
        |app| press(app, KeyCode::Char('x')),
    ];
    for told in [true, false] {
        for finish in finish {
            for held in [105, 109, 60] {
                let mut app = app_at(110);
                let volume = Bar::Row(row_of(&app, "volume"));
                let mut sent = press_bar(&mut app, volume, wide(), col(107));
                assert_eq!(volumes(&sent), vec![107]);
                sent = to(&mut app, wide(), col(105));
                assert!(sent.is_empty(), "held until the answer: {sent:?}");
                match told {
                    true => {
                        let now = app.now;
                        app.not_written(crate::tui::test_support::plain_vo(VOLUME, 10), now);
                    }
                    false => hear(&mut app, VOLUME, 10),
                }
                sent.extend(confirmed(&mut app));
                answer(&mut app);
                sent.extend(to(&mut app, wide(), col(held)));
                answer(&mut app);
                sent.extend(finish(&mut app));
                answer(&mut app);
                sent.retain(|intent| matches!(intent, Intent::Set { .. } | Intent::SetFrom { .. }));
                assert!(highest(&sent) <= 10, "told {told}, to {held}: {sent:?}");
                assert_eq!(left_alone(&mut app), Vec::<i64>::new(), "to {held}");
            }
        }
    }
}

/// A way to let go of a held bar at the value given, and its name.
type LetGo = (&'static str, fn(&mut App, i64) -> Vec<Intent>);

/// A way another hand lowers the volume: its name, the level it ends at, and how it is told.
type Lowered = (&'static str, i64, fn(&mut App));

/// Lets go of the held bar in each way there is, the pointer where it stood: the button's release
/// read; that release lost, and something else clicked; and a key.
const LET_GO: [LetGo; 3] = [
    ("let go", |app, at| release(app, Some((wide(), col(at))))),
    ("another click", |app, _| {
        let down = MouseEvent {
            kind: MouseEventKind::Down(MouseButton::Left),
            column: 0,
            row: 0,
            modifiers: crossterm::event::KeyModifiers::NONE,
        };
        super::lost(app, &down)
    }),
    ("a key", |app, _| press(app, KeyCode::Char('x'))),
];

/// `app` at `start` with its Volume bar pressed at `at` and held for `held`, each step read back.
fn held_at(start: i64, at: i64, held: Duration) -> App {
    let mut app = app_at(start);
    let volume = Bar::Row(row_of(&app, "volume"));
    press_bar(&mut app, volume, wide(), col(at));
    answer(&mut app);
    let t0 = app.now;
    run_climb(&mut app, t0, Duration::ZERO, held);
    answer(&mut app);
    app
}

/// The volume writes among `intents`.
fn volume_writes(mut intents: Vec<Intent>) -> Vec<i64> {
    intents.retain(|intent| matches!(intent, Intent::Set { .. } | Intent::SetFrom { .. }));
    volumes(&intents)
}

/// The device refreshed: every reading taken in afresh, the Volume at `raw`.
fn refresh_at(app: &mut App, raw: i64) {
    let held = app.readings.values.values();
    let mut values: Vec<_> = held.map(|reading| reading.value.clone()).collect();
    for value in values.iter_mut().filter(|value| value.id == VOLUME) {
        *value = crate::tui::test_support::plain_vo(VOLUME, raw);
    }
    app.replace_all(values, app.now);
}

/// The bar pressed above the volume and held, and the volume lowered meanwhile by another hand (the
/// device's knob, Home Assistant, another terminal), once or twice, or lowered and then raised a
/// little, told as a status, as the answer to a step not written, or by a refresh, of a link that
/// was lost too: letting go where the pointer stood writes nothing, with the climb on its way or
/// done, and nothing climbs after it.
#[test]
fn letting_go_where_the_pointer_stood_leaves_another_hands_lowering() {
    let told: [Lowered; 7] = [
        ("lowered", 10, |app| hear(app, VOLUME, 10)),
        ("lowered twice", 10, |app| {
            hear(app, VOLUME, 35);
            hear(app, VOLUME, 10);
        }),
        ("lowered, then up a little", 14, |app| {
            hear(app, VOLUME, 10);
            hear(app, VOLUME, 14);
        }),
        ("lowered bit by bit", 30, |app| {
            for raw in (30..40).rev() {
                hear(app, VOLUME, raw);
            }
        }),
        ("a step not written", 10, |app| {
            let now = app.now;
            app.not_written(crate::tui::test_support::plain_vo(VOLUME, 10), now);
        }),
        ("a refresh", 10, |app| refresh_at(app, 10)),
        ("a link lost and back", 10, |app| {
            app.link_changed(false);
            app.link_changed(true);
            refresh_at(app, 10);
        }),
    ];
    for (start, at, held) in [
        (40, 120, 400),
        (90, 120, 400),
        (110, 120, 400),
        (90, 110, 3000),
        (110, 111, 1000),
        (40, 80, 200),
    ] {
        for (how, level, lowered) in told {
            for (what, let_go) in LET_GO {
                let case = format!("from {start}, held at {at} for {held} ms, {how}, {what}");
                let mut app = held_at(start, at, Duration::from_millis(held));
                lowered(&mut app);
                assert!(left_alone(&mut app).is_empty(), "{case}: held");
                let wrote = volume_writes(let_go(&mut app, at));
                assert!(wrote.is_empty(), "{case}: {wrote:?}");
                assert!(left_alone(&mut app).is_empty(), "{case}: after");
                assert_eq!(app.raw_of(VOLUME.parse().unwrap()), Some(level), "{case}");
            }
        }
    }
}

/// Nor is the pointer sliding down from where it stood a raise, however far above the lowered
/// volume it still is, nor going below the bar's first level and back to where it stood. Higher
/// than it stood it asks for a raise: three quarters at once, and a climb from there.
#[test]
fn only_a_pointer_going_higher_than_it_stood_raises_a_volume_lowered_meanwhile() {
    let held = Duration::from_millis(400);
    for path in [
        &[118][..],
        &[118, 100, 119],
        &[60, 120],
        &[60, 30, 120],
        &[11, 120],
    ] {
        let mut app = held_at(90, 120, held);
        hear(&mut app, VOLUME, 10);
        let mut wrote = Vec::new();
        for &raw in path {
            wrote.extend(to(&mut app, wide(), col(raw)));
            wrote.extend(confirmed(&mut app));
        }
        let last = path[path.len() - 1];
        wrote.extend(release(&mut app, Some((wide(), col(last)))));
        assert!(wrote.is_empty(), "{path:?}: {wrote:?}");
        assert!(left_alone(&mut app).is_empty(), "{path:?}");
    }
    for path in [&[122][..], &[60, 122], &[60, 30, 119, 122]] {
        let mut app = held_at(90, 120, held);
        hear(&mut app, VOLUME, 10);
        let (above, below) = path.split_last().expect("a path");
        for &raw in below {
            assert!(to(&mut app, wide(), col(raw)).is_empty(), "{path:?}");
        }
        let sent = to(&mut app, wide(), col(*above));
        assert_eq!(volumes(&sent), vec![95], "{path:?}");
        answer(&mut app);
        assert_eq!(left_alone(&mut app), (96..=122).collect::<Vec<_>>());
        assert!(release(&mut app, Some((wide(), col(122)))).is_empty());
    }
}

/// The volume lowered while a step of the held bar is on its way: the step lands over it, and
/// letting go puts back the level it was lowered to, never more. A key leaves it where it is.
#[test]
fn a_lowering_before_the_held_bars_step_lands_is_put_back_as_it_is_let_go() {
    for (what, let_go) in LET_GO {
        let mut app = app_at(90);
        let volume = Bar::Row(row_of(&app, "volume"));
        let began = press_bar(&mut app, volume, wide(), col(120));
        assert_eq!(volumes(&began), vec![95]);
        hear(&mut app, VOLUME, 10);
        hear(&mut app, VOLUME, 95);
        assert!(left_alone(&mut app).is_empty(), "{what}: held");
        let wrote = volume_writes(let_go(&mut app, 120));
        let expected: &[i64] = if what == "a key" { &[] } else { &[10] };
        assert_eq!(wrote, expected, "{what}");
        answer(&mut app);
        assert!(left_alone(&mut app).is_empty(), "{what}: after");
    }
}

/// The volume lowered once more before the first step of a pointer gone higher is read back: where
/// the pointer stands is no raise from the new level either, and that level is put back.
#[test]
fn a_second_lowering_before_the_raises_step_lands_stands_too() {
    let mut app = held_at(90, 120, Duration::from_millis(400));
    hear(&mut app, VOLUME, 10);
    assert_eq!(volumes(&to(&mut app, wide(), col(122))), vec![95]);
    hear(&mut app, VOLUME, 5);
    hear(&mut app, VOLUME, 95);
    assert!(left_alone(&mut app).is_empty());
    let wrote = volumes(&release(&mut app, Some((wide(), col(122)))));
    assert_eq!(wrote, vec![5]);
}

/// The bar pressed above a volume kept from before the link, whose first report is lower and comes
/// before the first step's echo: that volume was lowered by nobody, so the bar let go still climbs.
#[test]
fn a_first_report_below_the_kept_volume_is_no_lowering() {
    let mut app = app_at(100);
    app.link_changed(false);
    app.link_changed(true);
    let volume = Bar::Row(row_of(&app, "volume"));
    let began = press_bar(&mut app, volume, wide(), col(110));
    assert_eq!(volumes(&began), vec![95]);
    hear(&mut app, VOLUME, 40);
    hear(&mut app, VOLUME, 95);
    let mut wrote = volumes(&release(&mut app, Some((wide(), col(110)))));
    answer(&mut app);
    wrote.extend(left_alone(&mut app));
    assert_eq!(wrote, (96..=110).collect::<Vec<_>>());
}

/// The volume raised by another hand while the bar is held above it is no lowering: letting go
/// where the pointer stands asks for that level still.
#[test]
fn letting_go_after_another_hand_raised_the_volume_climbs_on() {
    let mut app = held_at(60, 120, Duration::ZERO);
    hear(&mut app, VOLUME, 97);
    let mut wrote = volumes(&release(&mut app, Some((wide(), col(120)))));
    answer(&mut app);
    wrote.extend(left_alone(&mut app));
    assert_eq!(wrote, (98..=120).collect::<Vec<_>>());
}

/// A step of the held bar whose echo never came, and another hand's level below that step read in
/// its place, above where the volume stood as the bar was pressed: letting go where the pointer
/// stood, or moving along no further, raises nothing over it. A pointer that goes on asks for more.
#[test]
fn a_bar_let_go_after_a_lost_echo_leaves_another_hands_level() {
    for (start, at, first, other) in [(40, 80, 80, 60), (90, 110, 95, 92), (40, 80, 80, 79)] {
        for (what, let_go) in LET_GO {
            let case = format!("from {start} to {at}, {other} read for {first}, {what}");
            let mut app = app_at(start);
            let volume = Bar::Row(row_of(&app, "volume"));
            let began = press_bar(&mut app, volume, wide(), col(at));
            assert_eq!(volumes(&began), vec![first], "{case}");
            hear(&mut app, VOLUME, other);
            assert!(left_alone(&mut app).is_empty(), "{case}: held");
            let still = to(&mut app, wide(), col(at));
            assert!(still.is_empty(), "{case}: {still:?}");
            let wrote = volume_writes(let_go(&mut app, at));
            assert!(wrote.is_empty(), "{case}: {wrote:?}");
            assert!(left_alone(&mut app).is_empty(), "{case}: after");
        }
        let mut app = app_at(start);
        let volume = Bar::Row(row_of(&app, "volume"));
        press_bar(&mut app, volume, wide(), col(at));
        hear(&mut app, VOLUME, other);
        let mut wrote = volumes(&to(&mut app, wide(), col(at + 5)));
        answer(&mut app);
        wrote.extend(left_alone(&mut app));
        assert_eq!(wrote.last(), Some(&(at + 5)), "from {start}: {wrote:?}");
    }
}

/// The hand above where its drag began asks for a raise, whatever the knob did: three quarters at
/// once and a climb above that.
#[test]
fn a_drag_above_where_it_began_climbs_from_a_knob_turned_down() {
    let mut app = app_at(100);
    let volume = Bar::Row(row_of(&app, "volume"));
    press_bar(&mut app, volume, wide(), col(98));
    answer(&mut app);
    hear(&mut app, VOLUME, 10);
    assert!(to(&mut app, wide(), col(100)).is_empty(), "where it began");
    let sent = to(&mut app, wide(), col(103));
    assert_eq!(volumes(&sent), vec![95]);
    answer(&mut app);
    assert_eq!(left_alone(&mut app), (96..=103).collect::<Vec<_>>());
}

/// With nobody else at the volume a drag goes down and back up under the hand, below where it began
/// too, and a report repeated or a refresh meanwhile changes nothing of that.
#[test]
fn a_drag_down_and_back_up_follows_the_hand() {
    let nothing: fn(&mut App) = |_| {};
    let again: fn(&mut App) = |app| hear(app, VOLUME, 60);
    let refreshed: fn(&mut App) = |app| {
        let held = app.readings.values.values();
        let values = held.map(|reading| reading.value.clone()).collect();
        app.replace_all(values, app.now);
    };
    for meanwhile in [nothing, again, refreshed] {
        let mut app = app_at(110);
        let volume = Bar::Row(row_of(&app, "volume"));
        let sent = press_bar(&mut app, volume, wide(), col(60));
        assert_eq!(volumes(&sent), vec![60]);
        answer(&mut app);
        meanwhile(&mut app);
        assert_eq!(volumes(&to(&mut app, wide(), col(80))), vec![80]);
        answer(&mut app);
        assert_eq!(volumes(&to(&mut app, wide(), col(98))), vec![95]);
        answer(&mut app);
        assert_eq!(left_alone(&mut app), vec![96, 97, 98]);
        assert!(release(&mut app, Some((wide(), col(98)))).is_empty());
    }
}

/// A hand that goes below the knob has the volume again: from there it goes up as it is dragged.
#[test]
fn a_drag_below_a_knob_turned_down_has_the_volume_again() {
    let mut app = app_at(110);
    let volume = Bar::Row(row_of(&app, "volume"));
    press_bar(&mut app, volume, wide(), col(100));
    answer(&mut app);
    hear(&mut app, VOLUME, 10);
    assert!(to(&mut app, wide(), col(50)).is_empty());
    assert_eq!(volumes(&to(&mut app, wide(), col(5))), vec![5]);
    answer(&mut app);
    assert_eq!(volumes(&to(&mut app, wide(), col(20))), vec![20]);
}

/// Nor does a drag that is on its way back up go over a knob turned before its last step was read.
#[test]
fn a_drag_back_up_stays_at_a_knob_turned_before_its_step_was_read() {
    let mut app = app_at(110);
    let volume = Bar::Row(row_of(&app, "volume"));
    press_bar(&mut app, volume, wide(), col(60));
    answer(&mut app);
    assert_eq!(volumes(&to(&mut app, wide(), col(80))), vec![80]);
    hear(&mut app, VOLUME, 65);
    let mut sent = to(&mut app, wide(), col(82));
    sent.extend(confirmed(&mut app));
    sent.extend(release(&mut app, Some((wide(), col(82)))));
    assert!(highest(&sent) <= 65, "{sent:?}");
}

/// The echo of a step sent before the knob was turned does not undo the turn: a drag down goes no
/// higher than the knob's 33 after it, whether that was written back meanwhile or not, however often
/// the device says the echo's level again, until another hand has the volume elsewhere.
#[test]
fn a_late_echo_of_the_drags_own_step_leaves_it_at_the_knob() {
    for written_back in [false, true] {
        for reports in 1..=2 {
            let mut app = app_at(90);
            let volume = Bar::Row(row_of(&app, "volume"));
            let sent = press_bar(&mut app, volume, wide(), col(84));
            assert_eq!(volumes(&sent), vec![84]);
            hear(&mut app, VOLUME, 33);
            let mut sent = Vec::new();
            if written_back {
                sent.extend(to(&mut app, wide(), col(83)));
                sent.extend(confirmed(&mut app));
            }
            for _ in 0..reports {
                hear(&mut app, VOLUME, 84);
            }
            for want in [83, 80, 85] {
                sent.extend(to(&mut app, wide(), col(want)));
                sent.extend(confirmed(&mut app));
            }
            let case = format!("written back {written_back}, {reports} reports: {sent:?}");
            assert!(highest(&sent) <= 33, "{case}");
            hear(&mut app, VOLUME, 33);
            hear(&mut app, VOLUME, 70);
            let let_go = release(&mut app, Some((wide(), col(80))));
            assert!(highest(&let_go) <= 70, "{case}, {let_go:?}");
        }
    }
}

/// The knob's level written back is no step of the hand below the knob: the knob turned from 52 to 60
/// before that write's echo leaves the drag at 60. Nor does a level the device repeats answer for a
/// step still on its way: the echo of the 96 after it is the drag's own too. A hand that has gone
/// below the 60 has the volume again.
#[test]
fn a_drag_stays_at_the_knobs_last_turn_through_the_echoes_before_it() {
    let moved = |app: &mut App, want: i64| {
        let mut sent = to(app, wide(), col(want));
        sent.extend(confirmed(app));
        sent
    };
    for repeated in [false, true] {
        let mut app = app_at(100);
        let volume = Bar::Row(row_of(&app, "volume"));
        let began = press_bar(&mut app, volume, wide(), col(96));
        assert_eq!(volumes(&began), vec![96]);
        hear(&mut app, VOLUME, 52);
        assert_eq!(volumes(&moved(&mut app, 95)), vec![52], "written back");
        if repeated {
            hear(&mut app, VOLUME, 52);
        }
        hear(&mut app, VOLUME, 96);
        let mut sent = moved(&mut app, 89);
        assert!(highest(&sent) <= 52, "repeated {repeated}: {sent:?}");
        hear(&mut app, VOLUME, 60);
        hear(&mut app, VOLUME, 52);
        sent = moved(&mut app, 88);
        assert!(highest(&sent) <= 60, "repeated {repeated}: {sent:?}");
        hear(&mut app, VOLUME, 60);
        assert_eq!(volumes(&moved(&mut app, 40)), vec![40]);
        hear(&mut app, VOLUME, 40);
        let up = release(&mut app, Some((wide(), col(70))));
        assert_eq!(volumes(&up), vec![70], "repeated {repeated}");
    }
}

/// A knob turned while a climb's step is on its way ends the climb, whatever comes after it: the late
/// echo of the step, which is where the climb had got to, does not take it up again, with the bar
/// held or let go. The level the device was at said once more ends nothing.
#[test]
fn a_climb_does_not_go_on_from_a_late_echo_after_a_knob_turned() {
    for (let_go, said, climbs) in [
        (true, 18, false),
        (false, 18, false),
        (true, 90, true),
        (false, 90, true),
    ] {
        let mut app = app_at(90);
        let volume = Bar::Row(row_of(&app, "volume"));
        let began = press_bar(&mut app, volume, wide(), col(99));
        assert_eq!(volumes(&began), vec![95]);
        if let_go {
            let sent = release(&mut app, Some((wide(), col(99))));
            assert!(sent.is_empty(), "{sent:?}");
        }
        hear(&mut app, VOLUME, said);
        hear(&mut app, VOLUME, 95);
        let expected = match climbs {
            true => vec![96, 97, 98, 99],
            false => Vec::new(),
        };
        let wrote = left_alone(&mut app);
        assert_eq!(wrote, expected, "let go {let_go}, the device says {said}");
    }
}

// ---- a step that waits for the device to say where the volume stands ----

/// The step `raw` was asked of a daemon, or of a direct link, that has yet to hear where the volume
/// stands.
fn waits(app: &mut App, sent: &[Intent], raw: i64) {
    assert_eq!(volumes(sent), vec![raw]);
    let lowers = matches!(sent, [Intent::SetFrom { raw, from, .. }] if raw <= from);
    assert!(lowers, "{sent:?}");
    app.step_waits(raw, app.now);
}

/// While a step waits every other one of the drag goes out at once, to take its place, whether
/// lower or higher, and the same one is not sent twice.
#[test]
fn a_drag_whose_step_waits_sends_each_step_after_it() {
    let mut app = app_at(120);
    let volume = Bar::Row(row_of(&app, "volume"));
    let sent = press_bar(&mut app, volume, wide(), col(110));
    waits(&mut app, &sent, 110);
    for want in [60, 30, 80, 120] {
        let sent = to(&mut app, wide(), col(want));
        waits(&mut app, &sent, want);
        assert!(to(&mut app, wide(), col(want)).is_empty(), "{want} again");
        assert!(confirmed(&mut app).is_empty(), "{want}, nothing held");
    }
    assert!(release(&mut app, Some((wide(), col(120)))).is_empty());
}

/// So is one above the level shown, which is no raise and starts no climb: nothing says yet what it
/// would go up from. The volume is left at the level heard.
#[test]
fn a_drag_whose_step_waits_goes_over_the_level_shown_no_sooner() {
    let mut app = app_at(60);
    let volume = Bar::Row(row_of(&app, "volume"));
    let sent = press_bar(&mut app, volume, wide(), col(50));
    waits(&mut app, &sent, 50);
    for want in [94, 97, 120, 61] {
        let sent = to(&mut app, wide(), col(want));
        waits(&mut app, &sent, want);
        assert!(!app.climbing(), "{want}");
    }
    hear(&mut app, VOLUME, 40);
    let mut sent = to(&mut app, wide(), col(100));
    sent.extend(release(&mut app, Some((wide(), col(110)))));
    sent.extend(confirmed(&mut app));
    assert!(highest(&sent) <= 40, "{sent:?}");
}

/// The step that waited is over after two seconds, whether the device has said a level or not: the
/// same one pressed again is sent.
#[test]
fn a_level_pressed_again_after_the_wait_is_sent() {
    let mut app = app_at(120);
    let volume = Bar::Row(row_of(&app, "volume"));
    let sent = press_bar(&mut app, volume, wide(), col(30));
    waits(&mut app, &sent, 30);
    assert!(release(&mut app, Some((wide(), col(30)))).is_empty());
    app.tick(app.now + Duration::from_secs(10));
    let sent = press_bar(&mut app, volume, wide(), col(30));
    assert_eq!(volumes(&sent), vec![30]);
}

/// Once the device has said where the volume stands, a held bar goes no higher than that: over it,
/// or below it and up again. A new press asks for what it likes.
#[test]
fn a_drag_whose_step_waited_goes_no_higher_than_the_level_heard() {
    for waited in [110, 60, 30] {
        let mut app = app_at(120);
        let volume = Bar::Row(row_of(&app, "volume"));
        let sent = press_bar(&mut app, volume, wide(), col(waited));
        waits(&mut app, &sent, waited);
        hear(&mut app, VOLUME, 40);
        if waited < 40 {
            // It is written now, and read back.
            hear(&mut app, VOLUME, waited);
        }
        let mut sent = confirmed(&mut app);
        for want in [100, 45, 20, 70, 125] {
            sent.extend(to(&mut app, wide(), col(want)));
            sent.extend(confirmed(&mut app));
            if let Some(last) = sent.last() {
                hear(&mut app, VOLUME, volume_of(last));
            }
        }
        sent.extend(release(&mut app, Some((wide(), col(125)))));
        assert!(highest(&sent) <= 40, "waited with {waited}: {sent:?}");
        let sent = press_bar(&mut app, volume, wide(), col(90));
        assert_eq!(volumes(&sent), vec![90], "waited with {waited}");
    }
}

/// The daemon can hear the level, and take a lower step, a moment before the app reads it: until it
/// does, the bar asks for nothing above that step, and then for no more than the level.
#[test]
fn a_drag_is_no_raise_before_the_level_heard_is_read() {
    for (up, ends) in [(16, 14), (110, 14), (12, 12)] {
        for let_go in [false, true] {
            let mut app = app_at(120);
            let volume = Bar::Row(row_of(&app, "volume"));
            let sent = press_bar(&mut app, volume, wide(), col(30));
            waits(&mut app, &sent, 30);
            assert_eq!(volumes(&to(&mut app, wide(), col(1))), vec![1]);
            let mut sent = to(&mut app, wide(), col(up));
            if let_go {
                sent.extend(release(&mut app, Some((wide(), col(up)))));
            }
            sent.extend(confirmed(&mut app));
            assert_eq!(volumes(&sent), Vec::<i64>::new(), "{up}, not read yet");
            hear(&mut app, VOLUME, 14);
            let mut sent = confirmed(&mut app);
            hear(&mut app, VOLUME, 1);
            sent.extend(confirmed(&mut app));
            sent.extend(release(&mut app, Some((wide(), col(up)))));
            let sent = volumes(&sent);
            let last = (!let_go).then_some(ends);
            assert_eq!(sent.last().copied(), last, "{up}, let go: {let_go}");
            assert!(sent.iter().all(|&raw| raw <= 14), "{up}: {sent:?}");
        }
    }
}

/// A bar let go at the step that waits sends nothing more: the step goes out below the level heard,
/// and its echo is this hand's own.
#[test]
fn a_bar_let_go_at_the_step_that_waits_leaves_it_to_that() {
    let mut app = app_at(120);
    let volume = Bar::Row(row_of(&app, "volume"));
    let sent = press_bar(&mut app, volume, wide(), col(30));
    waits(&mut app, &sent, 30);
    hear(&mut app, VOLUME, 90);
    assert!(to(&mut app, wide(), col(30)).is_empty());
    assert!(release(&mut app, Some((wide(), col(30)))).is_empty());
    hear(&mut app, VOLUME, 30);
    assert!(confirmed(&mut app).is_empty());
    assert_eq!(app.raw_of(VOLUME.parse().unwrap()), Some(30));
}

/// A step that waits goes with its link: what the device says on the next one is no answer to it.
#[test]
fn a_step_that_waits_goes_with_its_link() {
    let mut app = app_at(80);
    let volume = Bar::Row(row_of(&app, "volume"));
    let sent = press_bar(&mut app, volume, wide(), col(60));
    waits(&mut app, &sent, 60);
    assert!(release(&mut app, None).is_empty());
    relinked(&mut app);
    let sent = press_bar(&mut app, volume, wide(), col(60));
    assert_eq!(volumes(&sent), vec![60], "asked for again");
}
