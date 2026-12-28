// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The control methods' own guards: each acts on its own kind of control only.

use super::*;
use crate::backend::DeviceRow;
use crate::tui::test_support::{hear_one, profile, profile_named, relinked};
use svolder_ipc::TuiConfig;
use svolder_profiles::EqParam;

/// `flip` turns a toggle and nothing else; `step_select` steps a select and nothing else;
/// `step_level` steps a level and nothing else.
#[test]
fn each_control_method_acts_on_its_own_kind_only() {
    let app = App::new(
        profile(),
        "gungnir".into(),
        &TuiConfig::default(),
        vec![DeviceRow {
            name: "gungnir".into(),
            ..DeviceRow::default()
        }],
    );
    let of = |kind| {
        app.profile
            .controls
            .iter()
            .find(|c| c.kind == kind)
            .expect("a control")
    };
    let (toggle, select, level) = (
        of(ControlKind::Toggle),
        of(ControlKind::Select),
        of(ControlKind::Level),
    );
    assert!(!app.flip(toggle).is_empty());
    assert!(app.flip(select).is_empty() && app.flip(level).is_empty());
    assert!(app.step_select(toggle, 1).is_empty() && app.step_select(level, 1).is_empty());
    assert!(!app.step_level(level, 1).is_empty());
    assert!(app.step_level(select, 1).is_empty() && app.step_level(toggle, 1).is_empty());
}

/// Nothing is stepped from a reading kept from before a lost link: a gain shown at high may stand
/// at low by now, and the step below what is shown would raise it. The key says so instead, and once
/// the device has reported, the step goes from what it said.
#[test]
fn a_step_does_not_go_from_a_reading_kept_from_before_the_link() {
    let mut app = App::new(
        profile_named("freya2"),
        "amp".into(),
        &TuiConfig::default(),
        vec![DeviceRow::for_test("amp")],
    );
    let gain = app.profile.control_by_key("gain").expect("a gain").clone();
    hear_one(&mut app, &gain.id.to_string(), 2);
    relinked(&mut app);
    for dir in [-1, 1] {
        assert_eq!(app.step_select(&gain, dir), [Intent::Unreported], "{dir}");
    }
    hear_one(&mut app, &gain.id.to_string(), 2);
    assert_eq!(
        app.step_select(&gain, -1),
        vec![set(&gain.key, "1".to_string())]
    );
}

/// Nor is a band, the loudness or the tone control's mode.
#[test]
fn a_tone_step_does_not_go_from_a_reading_kept_from_before_the_link() {
    let mut app = App::new(
        profile(),
        "gungnir".into(),
        &TuiConfig::default(),
        vec![DeviceRow::for_test("gungnir")],
    );
    let eq = app.profile.eq.clone().expect("a tone control");
    let gain = eq.band_id(0, EqParam::Gain).expect("a gain");
    for id in [gain, eq.loudness_id()] {
        hear_one(&mut app, &id.to_string(), 60);
    }
    relinked(&mut app);
    assert_eq!(app.nudge_band(0, 1), [Intent::Unreported]);
    assert_eq!(app.step_loudness(1), [Intent::Unreported]);
    app.screen = Screen::Tone;
    for key in [',', ']'] {
        assert_eq!(app.tone_key(KeyCode::Char(key)), Vec::new(), "never read");
    }
    for param in [EqParam::Frequency, EqParam::Q] {
        let id = eq.band_id(0, param).expect("a function");
        hear_one(&mut app, &id.to_string(), 60);
    }
    relinked(&mut app);
    for key in [',', ']'] {
        assert_eq!(app.tone_key(KeyCode::Char(key)), [Intent::Unreported]);
    }
    for id in [gain, eq.loudness_id()] {
        hear_one(&mut app, &id.to_string(), 60);
    }
    assert_eq!(app.nudge_band(0, 1).len(), 1);
    assert_eq!(app.step_loudness(1).len(), 1);
}

/// A level on its way names its end in its row, and a step goes from there; the end of a climb is named
/// too, and a step goes from the level. Once the link is lost it is on no way any more.
#[test]
fn a_level_is_on_its_way_until_the_link_is_lost() {
    let mut app = App::new(
        profile_named("kara"),
        "pre".into(),
        &TuiConfig::default(),
        vec![DeviceRow::for_test("pre")],
    );
    let volume = app.volume().expect("a volume").clone();
    for (climbs, from) in [(false, 60), (true, 45)] {
        hear_one(&mut app, &volume.id.to_string(), 45);
        let reading = app.readings.values.get_mut(&volume.id).expect("a reading");
        let status = svolder_proto::Message::status(volume.id, svolder_proto::Value::U8(45));
        let on = svolder_ipc::OnWay::of(&app.profile, &status, 60).expect("a way");
        reading.value.on_way = Some(Box::new(svolder_ipc::OnWay { climbs, ..*on }));
        assert_eq!(app.heads_to(volume.id), Some(60));
        assert_eq!(app.ends_raw(volume.id), Some(from));
        relinked(&mut app);
        assert_eq!(app.heads_to(volume.id), None);
    }
}
