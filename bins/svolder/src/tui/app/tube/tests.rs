// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use std::collections::BTreeMap;

use crossterm::event::KeyCode;
use svolder_ipc::{HostEqOp, TubeChange};

use super::*;
use crate::tui::app::{Pane, Stage};
use crate::tui::test_support::{app_showing, computer_eq, press, type_text};

/// An app on the tone screen's computer side with the stock tube stage, the keys in its panel.
fn app_in_panel() -> App {
    let mut app = app_showing(Screen::Device);
    app.host.computer.eq = Some(computer_eq(true, &[("PK", 1000.0, 0.0, 1.0)]));
    app.flip_side();
    app.show(Screen::Tone);
    app.enter_stage(Stage::Tube);
    assert_eq!(app.tone.row, ToneRow::Tube(TubeRow::On));
    app
}

fn change(intents: &[Intent]) -> TubeChange {
    match intents {
        [Intent::HostEq(op)] => match &**op {
            HostEqOp::Tube { change } => change.clone(),
            other => panic!("a tube change wanted, got {other:?}"),
        },
        other => panic!("one computer change wanted, got {other:?}"),
    }
}

fn knob(name: &str, value: f64) -> TubeChange {
    TubeChange::Knobs {
        values: BTreeMap::from([(name.to_string(), value)]),
    }
}

fn go_to(app: &mut App, row: TubeRow) {
    for _ in 0..30 {
        let stops = app.tube_stops();
        let from = stops.iter().position(|r| ToneRow::Tube(*r) == app.tone.row);
        let to = stops
            .iter()
            .position(|r| *r == row)
            .expect("the row is shown");
        match from.map(|from| to.cmp(&from)) {
            Some(std::cmp::Ordering::Equal) => return,
            Some(std::cmp::Ordering::Less) => press(app, KeyCode::Up),
            _ => press(app, KeyCode::Down),
        };
    }
    panic!("never reached {row:?}");
}

#[test]
fn the_strip_has_a_tube_stop_between_space_and_bypass() {
    let mut app = app_in_panel();
    app.host.computer.eq.as_mut().unwrap().bypass = Some(Default::default());
    let stages = app.stages();
    let at = |stage| stages.iter().position(|s| *s == stage).unwrap();
    assert_eq!(at(Stage::Tube), at(Stage::Bypass) - 1);
    assert!(at(Stage::Eq) < at(Stage::Tube));
    assert!(!app.stage_on(Stage::Tube));
}

#[test]
fn space_and_the_arrows_turn_the_stage_on_and_off() {
    let mut app = app_in_panel();
    assert_eq!(change(&press(&mut app, KeyCode::Char(' '))), TubeChange::On);
    assert_eq!(change(&press(&mut app, KeyCode::Right)), TubeChange::On);
    // already off: the left arrow has nothing to do
    assert!(press(&mut app, KeyCode::Left).is_empty());
    app.host.computer.eq.as_mut().unwrap().tube.on = true;
    assert_eq!(change(&press(&mut app, KeyCode::Left)), TubeChange::Off);
    assert_eq!(
        change(&press(&mut app, KeyCode::Char(' '))),
        TubeChange::Off
    );
}

#[test]
fn the_voicing_and_the_tube_step_round_by_the_shared_words() {
    let mut app = app_in_panel();
    go_to(&mut app, TubeRow::Voicing);
    assert_eq!(
        change(&press(&mut app, KeyCode::Right)),
        TubeChange::Voicing {
            word: "hybrid".into()
        }
    );
    assert_eq!(
        change(&press(&mut app, KeyCode::Left)),
        TubeChange::Voicing {
            word: "push-pull".into()
        }
    );
    go_to(&mut app, TubeRow::Tubes);
    assert_eq!(
        change(&press(&mut app, KeyCode::Right)),
        TubeChange::TubeType {
            word: "6922".into()
        }
    );
    assert_eq!(
        change(&press(&mut app, KeyCode::Left)),
        TubeChange::TubeType {
            word: "12AU7".into()
        }
    );
}

#[test]
fn enter_on_voicing_applies_the_other_otl_preset() {
    let mut app = app_in_panel();
    go_to(&mut app, TubeRow::Voicing);
    assert_eq!(
        change(&press(&mut app, KeyCode::Enter)),
        TubeChange::Preset {
            word: "classic-otl".into()
        }
    );
}

#[test]
fn a_number_steps_by_its_own_step_and_stops_at_the_ends() {
    let mut app = app_in_panel();
    go_to(&mut app, TubeRow::Amount);
    assert_eq!(
        change(&press(&mut app, KeyCode::Right)),
        knob("amount", 1.0)
    );
    assert_eq!(
        change(&press(&mut app, KeyCode::Left)),
        knob("amount", -1.0)
    );
    go_to(&mut app, TubeRow::Even);
    assert_eq!(change(&press(&mut app, KeyCode::Right)), knob("even", 55.0));
    go_to(&mut app, TubeRow::Sag);
    assert_eq!(change(&press(&mut app, KeyCode::Left)), knob("sag", 10.0));
    // at the end of the range nothing is sent
    app.host
        .computer
        .eq
        .as_mut()
        .unwrap()
        .tube
        .settings
        .knobs_mut()
        .sag = 100.0;
    assert!(press(&mut app, KeyCode::Right).is_empty());
}

#[test]
fn a_typed_number_goes_through_the_edit_line_and_amount_takes_a_minus() {
    let mut app = app_in_panel();
    go_to(&mut app, TubeRow::Amount);
    assert!(press(&mut app, KeyCode::Enter).is_empty());
    assert!(app.tone.xf_line.is_some());
    type_text(&mut app, "-12");
    assert_eq!(
        change(&press(&mut app, KeyCode::Enter)),
        knob("amount", -12.0)
    );
    // another row refuses the minus
    go_to(&mut app, TubeRow::Warmth);
    press(&mut app, KeyCode::Enter);
    press(&mut app, KeyCode::Char('-'));
    let line = app.tone.xf_line.as_ref().expect("the line is open");
    assert!(line.refusal.is_some(), "{line:?}");
}

#[test]
fn r_zero_and_v_are_the_panels_own_keys() {
    let mut app = app_in_panel();
    assert_eq!(
        change(&press(&mut app, KeyCode::Char('R'))),
        TubeChange::Roll
    );
    assert_eq!(
        change(&press(&mut app, KeyCode::Char('0'))),
        TubeChange::Reset
    );
    assert_eq!(
        change(&press(&mut app, KeyCode::Char('v'))),
        TubeChange::DriveFollowsVolume { on: true }
    );
    app.host
        .computer
        .eq
        .as_mut()
        .unwrap()
        .tube
        .settings
        .drive_follows_volume = true;
    assert_eq!(
        change(&press(&mut app, KeyCode::Char('v'))),
        TubeChange::DriveFollowsVolume { on: false }
    );
}

#[test]
fn enter_opens_a_fold_in_place_and_its_rows_join_the_walk() {
    let mut app = app_in_panel();
    assert_eq!(app.tube_stops().len(), 9);
    go_to(&mut app, TubeRow::Load);
    assert!(press(&mut app, KeyCode::Enter).is_empty());
    assert_eq!(app.tube_stops().len(), 14);
    press(&mut app, KeyCode::Down);
    assert_eq!(app.tone.row, ToneRow::Tube(TubeRow::Preset));
    // the other fold is still closed; a second Enter on the heading closes the first
    go_to(&mut app, TubeRow::Imperfections);
    assert_eq!(app.tube_stops().len(), 14);
    go_to(&mut app, TubeRow::Peak);
    assert_eq!(change(&press(&mut app, KeyCode::Right)), knob("peak", 1.6));
}

#[test]
fn the_load_rows_send_the_loads_own_knobs_and_presets() {
    let mut app = app_in_panel();
    go_to(&mut app, TubeRow::Load);
    press(&mut app, KeyCode::Enter);
    go_to(&mut app, TubeRow::Preset);
    // the stock load is the 300 ohm dynamic's rating but not its peak: a load of its own
    assert_eq!(
        change(&press(&mut app, KeyCode::Right)),
        TubeChange::Preset {
            word: "300-dynamic".into()
        }
    );
    go_to(&mut app, TubeRow::Headphone);
    // 300 steps to the next rating of the ladder
    assert_eq!(
        change(&press(&mut app, KeyCode::Right)),
        knob("zload", 600.0)
    );
    assert_eq!(
        change(&press(&mut app, KeyCode::Left)),
        knob("zload", 250.0)
    );
    go_to(&mut app, TubeRow::AmpOut);
    assert_eq!(change(&press(&mut app, KeyCode::Right)), knob("zout", 31.0));
    go_to(&mut app, TubeRow::Resonance);
    assert_eq!(
        change(&press(&mut app, KeyCode::Right)),
        knob("res_hz", 75.0)
    );
}

#[test]
fn the_imperfections_rows_send_their_knobs() {
    let mut app = app_in_panel();
    go_to(&mut app, TubeRow::Imperfections);
    press(&mut app, KeyCode::Enter);
    go_to(&mut app, TubeRow::Noise);
    assert_eq!(change(&press(&mut app, KeyCode::Right)), knob("noise", 5.0));
    go_to(&mut app, TubeRow::Grid);
    assert_eq!(change(&press(&mut app, KeyCode::Left)), knob("grid", 95.0));
}

#[test]
fn tab_reaches_the_tube_panel_after_space() {
    let mut app = app_in_panel();
    press(&mut app, KeyCode::Esc);
    assert_eq!(app.tone.row, ToneRow::Strip(Stage::Tube));
    press(&mut app, KeyCode::Left);
    assert_eq!(app.tone.row, ToneRow::Strip(Stage::Eq));
}

#[test]
fn a_tube_note_comes_once_as_a_toast() {
    let mut app = app_in_panel();
    app.host.computer.eq.as_mut().unwrap().tube.note = Some("the plugin did not load".into());
    app.note_computer_view();
    assert_eq!(
        app.tone.tube_note.as_deref(),
        Some("the plugin did not load")
    );
}

/// The change a key sent, as the one knob it names.
fn one_knob(intents: &[Intent]) -> String {
    match change(intents) {
        TubeChange::Knobs { values } => {
            assert_eq!(values.len(), 1, "{values:?}");
            values.into_keys().next().expect("a knob")
        }
        other => panic!("a knob wanted, got {other:?}"),
    }
}

/// Every row that is one knob names a port the plugin has, with a range, and its arrows send
/// that port's name: warmth, heat, mismatch and drift included.
#[test]
fn every_number_row_names_a_port_and_sends_it() {
    let names = svolder_ipc::host::tube_knob_names();
    let mut app = app_in_panel();
    go_to(&mut app, TubeRow::Load);
    press(&mut app, KeyCode::Enter);
    go_to(&mut app, TubeRow::Imperfections);
    press(&mut app, KeyCode::Enter);
    for row in app.tube_stops() {
        let Some(knob_name) = row.knob() else {
            continue;
        };
        assert!(names.contains(&knob_name), "{row:?}: {knob_name}");
        assert!(app.tube_range(row).is_some(), "{row:?} has no range");
        go_to(&mut app, row);
        // a number at the top of its range has nothing to step up to
        let mut sent = press(&mut app, KeyCode::Right);
        if sent.is_empty() {
            sent = press(&mut app, KeyCode::Left);
        }
        assert_eq!(one_knob(&sent), knob_name, "{row:?}");
    }
    for name in ["warmth", "heat", "mismatch", "drift"] {
        assert!(
            app.tube_stops().iter().any(|row| row.knob() == Some(name)),
            "{name} has no row"
        );
    }
}

/// The Tube stop and its panel show only where the controller runs.
#[test]
fn a_controller_that_could_not_start_has_no_tube_stop() {
    let mut app = app_in_panel();
    assert!(app.tube_shown());
    app.host.computer.eq.as_mut().unwrap().unavailable = Some("no pipewire".into());
    assert!(!app.tube_shown());
    assert!(app.tube_stops().is_empty());
    assert!(!app.stages().contains(&Stage::Tube));
}

/// An app on the device screen's Tone pane, computer side.
fn device_app() -> App {
    let mut app = app_showing(Screen::Device);
    app.host.computer.eq = Some(computer_eq(true, &[("PK", 1000.0, 0.0, 1.0)]));
    app.flip_side();
    app.pane = Pane::Tone;
    app
}

/// `T` opens the Tube panel from the device screen and from the tone screen, and from inside the
/// panel it goes back to the strip.
#[test]
fn t_puts_the_keys_in_the_tube_panel_from_either_screen() {
    let mut app = device_app();
    assert!(press(&mut app, KeyCode::Char('T')).is_empty());
    assert_eq!(app.screen, Screen::Tone);
    assert_eq!(app.tone.row, ToneRow::Tube(TubeRow::On));
    assert_eq!(app.open_stage(), Stage::Tube);
    press(&mut app, KeyCode::Char('T'));
    assert_eq!(app.tone.row, ToneRow::Strip(Stage::Tube));
    press(&mut app, KeyCode::Char('L'));
    press(&mut app, KeyCode::Char('T'));
    assert_eq!(app.tone.row, ToneRow::Tube(TubeRow::On));
    // nothing to open where the controller did not start
    let mut app = device_app();
    app.host.computer.eq.as_mut().unwrap().unavailable = Some("no pipewire".into());
    press(&mut app, KeyCode::Char('T'));
    assert_eq!(app.screen, Screen::Device);
}

/// The device pane's Tube row: down reaches it, `␣` and `←→` turn the stage on and off, `Enter`
/// opens the tone screen's panel on it.
#[test]
fn the_device_panes_tube_row_switches_the_stage_and_enter_opens_the_panel() {
    let mut app = device_app();
    app.tone.row = ToneRow::Point(0);
    press(&mut app, KeyCode::Down);
    assert_eq!(app.tone.row, ToneRow::Tube(TubeRow::On));
    assert_eq!(app.tube_row(), Some(TubeRow::On));
    assert_eq!(app.tube_stops(), vec![TubeRow::On]);
    assert_eq!(change(&press(&mut app, KeyCode::Char(' '))), TubeChange::On);
    assert_eq!(change(&press(&mut app, KeyCode::Right)), TubeChange::On);
    assert!(press(&mut app, KeyCode::Left).is_empty(), "already off");
    app.host.computer.eq.as_mut().unwrap().tube.on = true;
    assert_eq!(change(&press(&mut app, KeyCode::Left)), TubeChange::Off);
    assert!(press(&mut app, KeyCode::Enter).is_empty());
    assert_eq!(app.screen, Screen::Tone);
    assert_eq!(app.tone.row, ToneRow::Tube(TubeRow::On));
    assert_eq!(app.open_stage(), Stage::Tube);
}

/// Every number row's port is a knob of the host's table with a range, and its label and unit are
/// the shared table's (the label column takes the short form, the tooltip the long one).
#[test]
fn the_rows_ports_labels_and_units_are_the_shared_tables() {
    use svolder_ipc::host::{TUBE_KNOB_WORDS, tube_knob_names, tube_knob_words};
    let rows: Vec<TubeRow> = TubeRow::LOAD
        .into_iter()
        .chain(TubeRow::IMPERFECTIONS)
        .chain([
            TubeRow::Amount,
            TubeRow::Even,
            TubeRow::Warmth,
            TubeRow::Sag,
        ])
        .collect();
    let mut seen = Vec::new();
    for row in rows {
        let Some(name) = row.knob() else { continue };
        assert!(tube_knob_names().contains(&name), "{row:?}: {name}");
        assert!(port_range(name).is_some(), "{row:?}: {name} has a range");
        let words = tube_knob_words(name).expect("a row's knob is in the words table");
        assert_eq!(row.label(), words.short, "{row:?}");
        assert_eq!(row.full_label(), words.label, "{row:?}");
        assert_eq!(row.unit(), words.unit, "{row:?}");
        seen.push(name);
    }
    for words in &TUBE_KNOB_WORDS {
        assert!(seen.contains(&words.name), "{} has a row", words.name);
    }
    assert_eq!(TubeRow::AmpOut.full_label(), "Amp's output");
    assert_eq!(TubeRow::AmpOut.label(), "Amp's out");
}

/// The voicing's words and its preset come from the shared tables and the host's rule.
#[test]
fn the_voicing_and_preset_words_are_the_shared_ones() {
    use svolder_host::eq::tube::{TubeSettings, VoicingPreset};
    use svolder_ipc::host::{tube_load_presets, tube_preset_label};
    let stock = TubeSettings::default();
    let view = TubeView {
        settings: stock,
        ..TubeView::default()
    };
    assert_eq!(
        voicing_preset_now(&view),
        Some(VoicingPreset::Named(TubePreset::ModernOtl))
    );
    let labels: Vec<_> = load_presets().iter().map(|one| one.2).collect();
    let shared: Vec<_> = tube_load_presets()
        .into_iter()
        .map(|(_, preset)| tube_preset_label(preset))
        .collect();
    assert_eq!(labels, shared);
}

#[test]
fn enter_on_tubes_types_a_tube_number_that_is_sent() {
    let mut app = app_in_panel();
    go_to(&mut app, TubeRow::Tubes);
    assert!(press(&mut app, KeyCode::Enter).is_empty());
    let line = app.tone.xf_line.as_ref().expect("the line is open");
    assert_eq!(
        line.row,
        crate::tui::app::crossfeed::LineRow::Tube(TubeRow::Tubes)
    );
    assert_eq!(line.text, "1", "it opens on the number the tube has");
    type_text(&mut app, "4242");
    assert_eq!(
        change(&press(&mut app, KeyCode::Enter)),
        TubeChange::Number { n: 4242 }
    );
    assert!(app.tone.xf_line.is_none());
    // the ends of the range are numbers
    for (text, n) in [("0", 0), ("65535", 65535)] {
        press(&mut app, KeyCode::Enter);
        type_text(&mut app, text);
        assert_eq!(
            change(&press(&mut app, KeyCode::Enter)),
            TubeChange::Number { n }
        );
    }
}

#[test]
fn a_tube_number_out_of_range_or_not_whole_is_refused_with_the_range_and_the_line_stays() {
    let mut app = app_in_panel();
    go_to(&mut app, TubeRow::Tubes);
    for bad in ["70000", "65536", "12.5", "12,5", "99999999999"] {
        press(&mut app, KeyCode::Enter);
        type_text(&mut app, bad);
        assert!(
            press(&mut app, KeyCode::Enter).is_empty(),
            "{bad} sends nothing"
        );
        let line = app.tone.xf_line.as_ref().expect("the line stays open");
        assert_eq!(
            line.refusal.as_deref(),
            Some("a whole number from 0 to 65535"),
            "{bad}"
        );
        press(&mut app, KeyCode::Esc);
        assert!(app.tone.xf_line.is_none());
    }
    // the number it has is no change
    press(&mut app, KeyCode::Enter);
    assert!(press(&mut app, KeyCode::Enter).is_empty());
}

#[test]
fn r_still_rolls_on_tubes_and_the_arrows_still_step_the_tube() {
    let mut app = app_in_panel();
    go_to(&mut app, TubeRow::Tubes);
    assert_eq!(
        change(&press(&mut app, KeyCode::Char('R'))),
        TubeChange::Roll
    );
    assert_eq!(
        change(&press(&mut app, KeyCode::Right)),
        TubeChange::TubeType {
            word: "6922".into()
        }
    );
}
