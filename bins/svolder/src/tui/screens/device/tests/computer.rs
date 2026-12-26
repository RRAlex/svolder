// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The device screen with no device open, on the computer's side: the computer's rows and no
//! device's, what the header says, and what the keys do.

use svolder_ipc::host::{HostView, HostVolume, PlayingView};

use super::host_group::{hdmi_route, listed};
use super::setup_box::clean_setup;
use super::*;
use crate::tui::app::{Holding, Intent, Side};
use crate::tui::render::FrameId;
use crate::tui::test_support::{
    computer_eq, drawn, mockup_scenes, offering_scenes, press, profile,
};

/// What the daemon says of a computer that can be used, playing to an HDMI screen.
fn view() -> HostView {
    let mut route = hdmi_route();
    route.setup = Some(clean_setup());
    HostView {
        available: true,
        playing: Some(PlayingView {
            title: "So What".into(),
            artist: "Miles Davis".into(),
            player: "mpv".into(),
            status: "playing".into(),
            ..PlayingView::default()
        }),
        volume: Some(HostVolume {
            pct: 42,
            muted: false,
            sink: "Speakers".into(),
        }),
        eq: Some(*computer_eq(true, &[("PK", 1000.0, 2.0, 1.0)])),
        route: Some(route),
        now_ms: 0,
    }
}

/// An app as a start with no connected device leaves it: the daemon's computer on the screen,
/// `holding` standing for the device `name`, and `configured` naming the file's devices.
fn alone(holding: Holding, name: &str, configured: &[&str]) -> App {
    let rows = configured
        .iter()
        .map(|name| listed(name, "bifrost3", false))
        .collect();
    let mut app = App::new(
        Registry::generic(0),
        name.into(),
        &TuiConfig::default(),
        rows,
    );
    app.session.product = match name {
        "" => "no device".into(),
        name => name.into(),
    };
    app.session.connected = false;
    app.session.feed_open = false;
    app.session.holding = Some(holding);
    app.host.linked = true;
    app.host.fold_daemon(view(), app.now);
    app.side = Side::Computer;
    app.clock = "14:02".into();
    app
}

fn waiting(why: Option<&str>) -> Holding {
    Holding::Waiting {
        since: std::time::SystemTime::UNIX_EPOCH,
        why: why.map(|why| (why.to_string(), "Switch it on.".to_string())),
    }
}

fn waited() -> App {
    alone(waiting(None), "Bifrost 3", &["Bifrost 3"])
}

fn none_configured() -> App {
    alone(Holding::Nothing { why: None }, "", &[])
}

fn rows_at(app: &mut App, width: u16, height: u16) -> Vec<String> {
    app.size = (width, height);
    text(&drawn(app, width, height).0)
}

fn all_at(app: &mut App, width: u16, height: u16) -> String {
    rows_at(app, width, height).join("\n")
}

#[test]
fn a_waited_device_leaves_the_computers_screen_at_every_size() {
    for (width, height) in [(80, 24), (120, 40), (200, 60)] {
        for mut app in [waited(), none_configured()] {
            let all = all_at(&mut app, width, height);
            for word in [
                "┌ Controls",
                "Volume",
                "42",
                "Transport",
                "Path",
                "┌ Tone control",
                "1000 Hz",
                "┌ Status",
                "Level from",
                "Now playing: So What",
            ] {
                assert!(all.contains(word), "{width}x{height} {word}:\n{all}");
            }
            for word in [
                "Waiting", "Input", "Phase", "NOS", "Balance", "Raw:", "Faults", "profile",
                "Link ", "0 centre",
            ] {
                assert!(!all.contains(word), "{width}x{height} {word}:\n{all}");
            }
            assert_eq!(all.contains("VU"), height >= 45, "{all}");
            assert_eq!(
                frames_of(Rect::new(0, 0, width, height), &app).len(),
                3,
                "three panes are traced"
            );
        }
    }
}

#[test]
fn the_header_says_this_computer_and_what_became_of_the_device() {
    let head = |app: &mut App| rows_at(app, 80, 24)[0].clone();
    let line = head(&mut waited());
    assert!(
        line.contains("This computer · Bifrost 3: not found, still looking"),
        "{line}"
    );
    assert!(!line.contains("disconnected"), "{line}");
    let line = head(&mut alone(
        waiting(Some("Bluetooth cannot be reached")),
        "Bifrost 3",
        &["Bifrost 3"],
    ));
    assert!(line.contains("Bifrost 3: not opened, d says why"), "{line}");
    let line = head(&mut none_configured());
    assert!(line.contains("This computer"), "{line}");
    assert!(
        !line.contains("This computer ·") && !line.contains("no device"),
        "{line}"
    );
    let long = "A device with a very long name!!";
    assert_eq!(long.len(), 32);
    let line = head(&mut alone(waiting(None), long, &[long]));
    assert!(line.contains("14:02") && line.contains("mouse:"), "{line}");
    assert!(
        line.contains("…: not found, still looking"),
        "the name is what is cut: {line}"
    );
}

/// `Nothing` with a failure to tell, as an open that came to no device leaves it.
fn failed() -> Holding {
    Holding::Nothing {
        why: Some(("no configured device matches".into(), "Pick one.".into())),
    }
}

/// With a failure to tell and no device asked for by name, the header names the default device or
/// the only one, and with several and no default it still says that none was opened.
#[test]
fn the_header_says_that_nothing_was_opened_with_no_device_to_name() {
    let head = |app: &mut App| rows_at(app, 80, 24)[0].clone();
    let mut app = alone(failed(), "", &["Bifrost 3", "amp"]);
    let line = head(&mut app);
    assert!(
        line.contains("This computer · not opened, d says why"),
        "{line}"
    );
    app.devices.default_device = Some("amp".into());
    let line = head(&mut app);
    assert!(line.contains("· amp: not opened, d says why"), "{line}");
    let line = head(&mut alone(failed(), "", &["Bifrost 3"]));
    assert!(line.contains("· Bifrost 3: not opened"), "{line}");
}

/// The words of a header before its first run of blanks after `This computer`, and its end.
fn header_parts(app: &mut App, width: u16) -> (String, String) {
    let rows = rows_at(app, width, 30);
    let line = rows
        .iter()
        .find(|row| row.contains("mouse:"))
        .expect("the header's text row");
    let at = line.find("This computer").expect("the header's words");
    let words = line[at..].split("  ").next().unwrap_or_default();
    let end = line[line.find("mouse:").unwrap_or(0)..].trim_end();
    (words.to_string(), end.to_string())
}

/// With a preset on the computer EQ the header gives way in steps: the EQ's name is shortened
/// before the device's is cut under eight cells, a name that has no room goes with its state, and
/// the clock is whole at every width.
#[test]
fn a_preset_and_a_long_name_leave_the_header_its_clock_and_a_name() {
    let long = "A device with a very long name!!";
    for preset in ["Sennheiser HD 650 (oratory1990)", "Harman 2018 target", "X"] {
        for name in ["Bifrost 3", long] {
            for width in 80..=170 {
                let mut app = alone(waiting(None), name, &[name]);
                if let Some(eq) = app.host.computer.eq.as_mut() {
                    eq.preset = Some(preset.into());
                }
                let (words, end) = header_parts(&mut app, width);
                assert_eq!(end, "mouse:on 14:02", "{width}: {words}");
                let device = words
                    .strip_prefix("This computer · ")
                    .and_then(|rest| rest.split_once(": not found, still looking"))
                    .map(|(name, _)| name);
                let device = device.unwrap_or_else(|| panic!("{width}: no device in {words}"));
                assert!(
                    device == name || device.chars().count() >= 8,
                    "{width}: {words}"
                );
                if width >= 120 {
                    assert!(words.contains("Host EQ "), "{width}: {words}");
                }
            }
        }
    }
    let mut app = waited();
    if let Some(eq) = app.host.computer.eq.as_mut() {
        eq.preset = Some("Sennheiser HD 650 (oratory1990)".into());
    }
    let (words, _) = header_parts(&mut app, 120);
    assert!(
        words.starts_with("This computer · Bifrost 3: not found, still looking · Host EQ Senn"),
        "{words}"
    );
}

#[test]
fn c_shows_the_waiting_panel_of_a_configured_device_and_comes_back() {
    let mut app = waited();
    assert!(all_at(&mut app, 80, 24).contains("Target"));
    assert!(press(&mut app, KeyCode::Char('C')).is_empty());
    let all = all_at(&mut app, 80, 24);
    assert!(all.contains("Bifrost 3 not found yet"), "{all}");
    assert!(all.contains("Is it on and in range?"), "{all}");
    assert!(press(&mut app, KeyCode::Char('C')).is_empty());
    assert!(all_at(&mut app, 80, 24).contains("┌ Tone control"));
}

#[test]
fn the_waiting_panel_gives_the_reason_where_there_is_one() {
    let mut app = alone(
        waiting(Some("Bluetooth cannot be reached")),
        "Bifrost 3",
        &["Bifrost 3"],
    );
    press(&mut app, KeyCode::Char('C'));
    let all = all_at(&mut app, 80, 24);
    assert!(all.contains("Bluetooth cannot be reached"), "{all}");
    assert!(all.contains("Bifrost 3 not opened"), "{all}");
    assert!(
        !all.contains("in range") && !all.contains("keeps looking"),
        "{all}"
    );
}

#[test]
fn with_nothing_configured_there_is_no_switch_and_no_telemetry() {
    let mut app = none_configured();
    for (width, height) in [(80, 24), (120, 40)] {
        let all = all_at(&mut app, width, height);
        assert!(!all.contains("Target"), "{all}");
        assert!(!all.contains("Telemetry"), "{all}");
    }
    assert!(press(&mut app, KeyCode::Char('C')).is_empty());
    assert!(app.on_computer());
    assert!(press(&mut app, KeyCode::Char('t')).is_empty());
    assert_eq!(app.screen, Screen::Device);
    press(&mut app, KeyCode::Char('e'));
    assert_eq!(app.screen, Screen::Tone);
    let all = all_at(&mut app, 80, 24);
    assert!(
        !all.contains("Target") && !all.contains("Telemetry"),
        "{all}"
    );
    assert!(
        all.contains("This computer") && all.contains("1000 Hz"),
        "{all}"
    );

    let mut app = waited();
    assert!(all_at(&mut app, 80, 24).contains("Telemetry"));
    press(&mut app, KeyCode::Char('t'));
    assert_eq!(app.screen, Screen::Telemetry);
    let mut app = waited();
    press(&mut app, KeyCode::Char('e'));
    assert_eq!(app.screen, Screen::Tone);
}

#[test]
fn the_keys_reach_the_computer() {
    for mut app in [waited(), none_configured()] {
        rows_at(&mut app, 120, 40);
        assert!(matches!(
            press(&mut app, KeyCode::Char('+'))[..],
            [Intent::HostVolume(_)]
        ));
        assert!(matches!(
            press(&mut app, KeyCode::Char('m'))[..],
            [Intent::HostMute]
        ));
        press(&mut app, KeyCode::Down);
        assert!(matches!(
            press(&mut app, KeyCode::Char(' '))[..],
            [Intent::HostPress(_)]
        ));
        press(&mut app, KeyCode::Tab);
        assert_eq!(app.pane, Pane::Tone);
        press(&mut app, KeyCode::Down);
        rows_at(&mut app, 120, 40);
        assert!(matches!(
            press(&mut app, KeyCode::Right)[..],
            [Intent::HostEq(_)]
        ));
        assert!(app.cursor_id().is_none(), "a point has no function");
        press(&mut app, KeyCode::Up);
        assert!(app.cursor_id().is_some(), "the mode row is traced");
        press(&mut app, KeyCode::Char('p'));
        assert!(app.modal_open(), "the preset list");
        assert!(matches!(
            press(&mut app, KeyCode::Enter)[..],
            [Intent::HostEq(_)]
        ));
    }
}

#[test]
fn the_keys_of_a_device_say_none_is_open() {
    for mut app in [waited(), none_configured()] {
        for key in ['b', 'i', 'o'] {
            app.dismiss_toast();
            assert!(press(&mut app, KeyCode::Char(key)).is_empty(), "{key}");
            let toast = app.toast().expect("a toast");
            assert_eq!(toast.text, "No device is open", "{key}");
        }
    }
}

#[test]
fn host_audio_turned_off_shows_the_panel_and_on_again_the_computer() {
    let mut app = waited();
    app.tui.host_audio = false;
    let all = all_at(&mut app, 80, 24);
    assert!(all.contains("Bifrost 3 not found yet"), "{all}");
    assert!(!all.contains("This computer"), "{all}");
    app.tui.host_audio = true;
    let all = all_at(&mut app, 80, 24);
    assert!(all.contains("┌ Tone control"), "{all}");
    assert!(all.contains("This computer"), "{all}");
}

#[test]
fn k_opens_the_check_of_the_output_that_plays() {
    for mut app in [waited(), none_configured()] {
        assert!(all_at(&mut app, 80, 24).contains("k check"));
        press(&mut app, KeyCode::Char('k'));
        assert!(app.modal_open(), "no box");
    }
}

#[test]
fn the_computers_rows_are_not_greyed() {
    let mut app = waited();
    let mut connected = waited();
    connected.session.connected = true;
    app.size = (120, 40);
    connected.size = (120, 40);
    let row = |app: &App| {
        let buffer = drawn(app, 120, 40).0;
        row_cells(&buffer, "1000 Hz")
            .iter()
            .map(|cell| cell.style())
            .collect::<Vec<_>>()
    };
    assert_eq!(row(&app), row(&connected));
}

/// The words of the Controls pane's Volume row.
fn volume_row(app: &mut App, width: u16, height: u16) -> String {
    let rows = rows_at(app, width, height);
    let row = rows.iter().find(|row| row.contains("Volume "));
    let row = row.expect("the Volume row");
    let mut cells = row.split('│').map(str::trim);
    cells
        .find(|cell| cell.contains("Volume"))
        .expect("the row's words")
        .to_string()
}

/// The computer's Volume row names its output and says that it is muted, with a bar that does not
/// move for it.
#[test]
fn the_volume_row_says_muted_and_names_the_output() {
    for (width, height) in [(80, 24), (120, 40), (200, 60)] {
        for mut app in [waited(), none_configured()] {
            let bar = |row: &str| {
                row.chars()
                    .filter(|c| matches!(c, '█' | '░' | '%') || c.is_ascii_digit())
                    .count()
            };
            let live = volume_row(&mut app, width, height);
            assert!(live.contains("Speakers"), "{width}x{height}: {live}");
            assert!(!live.contains("muted"), "{width}x{height}: {live}");
            app.host.computer.volume = Some(HostVolume {
                pct: 42,
                muted: true,
                sink: "Speakers".into(),
            });
            let muted = volume_row(&mut app, width, height);
            assert!(muted.contains("muted  Speak"), "{width}x{height}: {muted}");
            assert_eq!(bar(&live), bar(&muted), "{live}\n{muted}");
            assert!(bar(&muted) >= 7, "{width}x{height}: {muted}");
        }
    }
}

/// The help overlay's rows over `app`.
fn help_of(app: &mut App) -> Vec<String> {
    app.overlays.help_open = true;
    let rows = rows_at(app, 200, 60);
    app.overlays.help_open = false;
    rows
}

/// The help overlay names the keys that act on the computer alone as keys that act, and leaves out
/// the ones for the device's side and its telemetry where there is no device.
#[test]
fn the_help_lists_the_keys_that_act_on_the_computer_alone() {
    let has = |rows: &[String], text: &str| rows.iter().any(|row| row.contains(text));
    for (mut app, device) in [(waited(), true), (none_configured(), false)] {
        let rows = help_of(&mut app);
        let all = rows.join("\n");
        for reason in ["needs a mute", "needs a volume"] {
            assert!(!has(&rows, reason), "{reason}:\n{all}");
        }
        for key in ["Tab/⇧Tab", "< > |"] {
            let row = rows.iter().find(|row| row.contains(key));
            let row = row.unwrap_or_else(|| panic!("no {key}:\n{all}"));
            let from = row.find(key).unwrap_or(0);
            let words: String = row[from..].chars().take(50).collect();
            assert!(!words.contains("needs an EQ"), "{words}");
        }
        for key in ["on Target", "toggle computer", "raw ±1"] {
            assert_eq!(has(&rows, key), device, "{key}:\n{all}");
        }
        assert_eq!(
            rows.iter()
                .any(|row| row.contains("t ") && row.contains("  telemetry")),
            device,
            "{all}"
        );
    }
    let mut quiet = none_configured();
    quiet.host.computer.volume = None;
    let rows = help_of(&mut quiet);
    assert!(has(&rows, "needs a mute") && has(&rows, "needs a volume"));
}

/// The word `mute` in the Controls border is drawn as a key that acts while the computer has a
/// volume.
#[test]
fn the_border_draws_mute_as_a_key_that_acts() {
    let theme = Theme::new(false);
    let mut app = none_configured();
    let mute = |app: &mut App| {
        app.size = (80, 24);
        let buffer = drawn(app, 80, 24).0;
        let cells = row_cells(&buffer, "┌ Controls");
        let at = (0..cells.len())
            .find(|at| {
                cells[*at..]
                    .iter()
                    .take(4)
                    .map(|cell| cell.symbol())
                    .collect::<String>()
                    == "mute"
            })
            .expect("the word");
        cells[at].fg
    };
    assert_eq!(Some(mute(&mut app)), theme.style(Role::KeyHint).fg);
    app.host.computer.volume = None;
    assert_eq!(Some(mute(&mut app)), theme.style(Role::Faint).fg);
}

/// Why the computer's EQ cannot be used, as the daemon says it.
const NO_PW_CLI: &str = "computer controls unavailable: no pw-cli on this computer";

/// `app` on a computer with a volume whose EQ cannot be used.
fn refused(mut app: App) -> App {
    app.host.computer.eq = Some(Box::new(svolder_host::eq::EqView {
        unavailable: Some(NO_PW_CLI.into()),
        ..Default::default()
    }));
    app
}

/// Where the computer's EQ cannot be used the device's side is still one key away, and with none
/// open so is the way back.
#[test]
fn an_eq_that_cannot_be_used_does_not_hold_the_screen_on_the_computer() {
    let mut app = refused(waited());
    assert!(all_at(&mut app, 80, 24).contains("┌ Tone control"));
    assert!(press(&mut app, KeyCode::Char('C')).is_empty());
    assert!(all_at(&mut app, 80, 24).contains("Bifrost 3 not found yet"));
    assert!(press(&mut app, KeyCode::Char('C')).is_empty());
    assert!(app.on_computer(), "the computer is what there is to use");
    app.pick_side(Side::Dac);
    assert!(!app.on_computer());

    // The device that was away is open now, behind the computer's side.
    let mut app = refused(waited());
    app.profile = profile();
    app.session.holding = None;
    app.session.connected = true;
    assert!(app.on_computer());
    press(&mut app, KeyCode::Char('C'));
    assert!(!app.on_computer(), "C stayed on the computer");
    press(&mut app, KeyCode::Char('C'));
    assert!(!app.on_computer(), "a device open keeps the refusal");
    assert_eq!(app.toast().expect("a toast").text, NO_PW_CLI);
}

/// The words of `rows` between `from` and `to`, their wraps joined.
fn joined(rows: &[String]) -> String {
    rows.iter()
        .flat_map(|row| row.split('│'))
        .flat_map(str::split_whitespace)
        .collect::<Vec<_>>()
        .join(" ")
}

/// A computer whose EQ cannot be used says why in the Tone pane and on the EQ screen, whole, in
/// place of the empty table.
#[test]
fn an_eq_that_cannot_be_used_says_why_where_its_table_would_be() {
    for (width, height) in [(80, 24), (120, 40), (200, 60)] {
        for mut app in [refused(waited()), refused(none_configured())] {
            let buffer = {
                app.size = (width, height);
                drawn(&app, width, height).0
            };
            let tone = app_tone_pane(&app, width, height);
            let rows: Vec<String> = text(&buffer)
                .iter()
                .skip(usize::from(tone.y))
                .take(usize::from(tone.height))
                .map(|row| {
                    let from = usize::from(tone.x);
                    row.chars()
                        .skip(from)
                        .take(usize::from(tone.width))
                        .collect()
                })
                .collect();
            let said = joined(&rows);
            assert!(said.contains(NO_PW_CLI), "{width}x{height}:\n{rows:#?}");
            assert!(!said.contains("Freq"), "{width}x{height}:\n{rows:#?}");

            press(&mut app, KeyCode::Char('e'));
            assert_eq!(app.screen, Screen::Tone);
            let rows = rows_at(&mut app, width, height);
            let said = joined(&rows);
            assert!(said.contains(NO_PW_CLI), "{width}x{height}:\n{rows:#?}");
            assert!(!said.contains("Freq "), "{width}x{height}:\n{rows:#?}");
            assert!(!said.contains("· :"), "a header with no name: {said}");
            assert!(said.contains("This computer") && said.contains("mouse:on"));
        }
    }
}

/// A daemon that lost the computer while it is shown sends no EQ at all: the same words stand on
/// both screens.
#[test]
fn a_computer_the_daemon_lost_says_why() {
    let mut app = none_configured();
    app.host.computer.eq = None;
    app.host.computer.volume = None;
    app.host.computer.why = Some("computer controls unavailable: host audio is off".into());
    for key in ['c', 'e'] {
        press(&mut app, KeyCode::Char(key));
        let said = joined(&rows_at(&mut app, 120, 40));
        assert!(said.contains("unavailable: host audio is off"), "{said}");
    }
}

/// Points kept from before the EQ was refused stay listed under the reason, the focused one in
/// view.
#[test]
fn points_kept_stay_under_the_reason() {
    let points: Vec<(&str, f64, f64, f64)> = (1..=14)
        .map(|n| ("PK", 100.0 * f64::from(n), 1.0, 1.0))
        .collect();
    for screen in ['c', 'e'] {
        let mut app = none_configured();
        let mut eq = computer_eq(true, &points);
        eq.unavailable = Some(NO_PW_CLI.into());
        app.host.computer.eq = Some(eq);
        press(&mut app, KeyCode::Char(screen));
        app.focus_point(13);
        let said = joined(&rows_at(&mut app, 80, 24));
        assert!(said.contains("Freq"), "{said}");
        assert!(said.contains("1400 Hz"), "{said}");
        assert!(said.contains("on this computer"), "{said}");
    }
}

/// What the chain adds to the volume stays on the row at 120 columns.
#[test]
fn the_volume_row_keeps_the_chains_level_at_120_columns() {
    let mut app = none_configured();
    app.host.computer.eq = Some(crate::tui::test_support::computer_eq_stages(
        crate::tui::app::Space::Off,
    ));
    let row = volume_row(&mut app, 120, 40);
    assert!(row.contains("· chain "), "{row}");
}

/// Where the Tone pane of `app`'s device screen is.
fn app_tone_pane(app: &App, width: u16, height: u16) -> Rect {
    frames_of(Rect::new(0, 0, width, height), app)
        .into_iter()
        .find(|(id, _)| *id == FrameId::Pane(Pane::Tone))
        .expect("the Tone pane")
        .1
}

/// The cover's box is beside the Status pane's rows, which keep the three rows it needs.
#[test]
fn the_cover_has_its_box_with_the_computer_alone() {
    for (width, height) in [(80, 24), (120, 40), (200, 60)] {
        for mut app in [waited(), none_configured()] {
            app.size = (width, height);
            let area = Rect::new(0, 0, width, height);
            assert_eq!(art_box(area, &app), None, "no cover yet");
            app.host.cover.hash = Some("0123456789abcdef".into());
            app.host.cover.font = Some((8, 16));
            let size = art_box(area, &app).expect("a box for the cover");
            assert!(size.height >= 3, "{width}x{height}: {size:?}");
            press(&mut app, KeyCode::Char('C'));
            assert_eq!(
                art_box(area, &app).is_some(),
                !app.device_known(),
                "the waiting panel has no cover"
            );
        }
    }
}

/// The VU rows are fed wherever they are drawn: in a tall terminal, and not over the waiting panel.
#[test]
fn the_vu_is_fed_with_the_computer_alone() {
    for mut app in [waited(), none_configured()] {
        app.size = (120, 50);
        assert!(app.vu_shown());
        assert!(all_at(&mut app, 120, 50).contains("VU L"));
        app.size = (120, 40);
        assert!(!app.vu_shown());
    }
    let mut app = waited();
    app.size = (120, 50);
    press(&mut app, KeyCode::Char('C'));
    assert!(!app.vu_shown());
}

/// The Status pane opens on the scene that is on, where one is kept.
#[test]
fn the_scene_row_shows_with_the_computer_alone() {
    for (width, height) in [(80, 24), (120, 40), (200, 60)] {
        for app in [waited(), none_configured()] {
            let mut app = offering_scenes(app, mockup_scenes());
            let all = all_at(&mut app, width, height);
            assert!(all.contains("Scene"), "{width}x{height}:\n{all}");
            assert!(all.contains("Late night"), "{width}x{height}:\n{all}");
        }
    }
}

/// The step a failure named is shown by `a` on a line of the Status pane, and goes again.
#[test]
fn the_advice_line_shows_with_the_computer_alone() {
    let mut app = none_configured();
    app.notify_failure(&Failure {
        next: "Start PipeWire.".into(),
        ..Failure::of(Kind::DaemonError, "PipeWire did not answer")
    });
    assert!(!all_at(&mut app, 80, 24).contains("Advice:"));
    press(&mut app, KeyCode::Char('a'));
    let all = all_at(&mut app, 80, 24);
    assert!(all.contains("Advice: Start PipeWire."), "{all}");
    assert!(all.contains("Now playing"), "{all}");
    press(&mut app, KeyCode::Char('a'));
    assert!(!all_at(&mut app, 80, 24).contains("Advice:"));
}

/// `b` on the Devices list asks the device under the cursor to show itself with none open.
#[test]
fn b_on_the_devices_list_reaches_the_row_under_the_cursor() {
    let mut app = waited();
    press(&mut app, KeyCode::Char('d'));
    assert_eq!(app.screen, Screen::Devices);
    let asked = press(&mut app, KeyCode::Char('b'));
    assert!(
        matches!(&asked[..], [Intent::Identify(Some(name))] if name == "Bifrost 3"),
        "{asked:?}"
    );
}

/// The mascot is at ease with the computer alone and not over a waiting panel.
#[test]
fn the_mascot_sees_a_computer_that_is_there() {
    use crate::tui::decoration::mascot::Link;
    let mut app = waited();
    assert_eq!(app.mascot_view().link, Link::Connected);
    press(&mut app, KeyCode::Char('C'));
    assert_eq!(app.mascot_view().link, Link::Offline);
}

/// No device anywhere and svolder told to use this computer only, with the computer's controls out
/// of reach for `why`.
fn nothing_at_all(why: &str) -> App {
    let mut app = none_configured();
    app.take_config(&svolder_ipc::Config::parse("computer_only = true\n").expect("a config"));
    app.devices.none_to_open = true;
    app.session.holding = Some(failed());
    *app.host.computer = crate::tui::host::Computer {
        why: Some(why.into()),
        ..Default::default()
    };
    app.side = Side::Dac;
    app
}

/// Where svolder is used with this computer only and its sound cannot be reached, the Controls and
/// the Devices screens say why and what to do about it, and nothing of a device to add or open.
#[test]
fn a_computer_that_cannot_be_used_says_why_in_place_of_a_device() {
    for (why, next) in [
        (
            "computer controls unavailable: no pw-cli on this computer",
            "pipewire-utils and wireplumber",
        ),
        (
            "computer controls unavailable: host audio is off",
            "SVOLDER_HOST=off",
        ),
    ] {
        for screen in [Screen::Device, Screen::Devices] {
            let mut app = nothing_at_all(why);
            app.screen = screen;
            let rows = rows_at(&mut app, 80, 24);
            let all: String = rows
                .iter()
                .map(|row| row.trim_matches(|c| c == '│' || c == ' ').to_string() + " ")
                .collect();
            assert!(all.contains(why), "{screen:?}: {all}");
            assert!(all.contains(next), "{screen:?}: {all}");
            assert!(all.contains("┌ This computer "), "{screen:?}: {all}");
            assert!(!all.contains("no configured device"), "{screen:?}: {all}");
            assert!(!all.contains("No device is open"), "{screen:?}: {all}");
        }
        let mut app = nothing_at_all(why);
        app.side = Side::Computer;
        let line = rows_at(&mut app, 80, 24)[0].clone();
        assert!(!line.contains("not opened"), "{line}");
    }
    // A failure of another kind, such as a daemon out of reach, stays the one that is told.
    let mut app = nothing_at_all("computer controls unavailable: no pw-cli on this computer");
    app.devices.none_to_open = false;
    app.screen = Screen::Devices;
    assert!(all_at(&mut app, 80, 24).contains("no configured device matches"));
}
