// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use std::time::Duration;

use crossterm::event::KeyCode;
use ratatui::buffer::Buffer;
use svolder_host::analysis::{WAVE_HALF, WAVE_LEN};
use svolder_host::{Frame, NowPlaying, Status};
use svolder_ipc::{MeterGlow, TuiValue, VisualizerMode};

use crate::tui::app::{App, Intent, Screen, TuiChange};
use crate::tui::decoration::effects::Effects;
use crate::tui::keys;
use crate::tui::mouse::{self, Hit, MouseAction};
use crate::tui::music::moments::Moment;
use crate::tui::screens::device::header_height;
use crate::tui::test_support::{app_showing, click, drawn, frame, press, text};

mod docs;

/// A frame of music: a sine in both waves and a spectrum with some shape.
fn music() -> Frame {
    let mut wave = [0i8; WAVE_LEN];
    for i in 0..WAVE_HALF {
        let phase = std::f32::consts::TAU * 4.0 * i as f32 / WAVE_HALF as f32;
        wave[i] = (0.6 * phase.sin() * 127.0) as i8;
        wave[WAVE_HALF + i] = (0.5 * phase.sin() * 127.0) as i8;
    }
    Frame {
        capture_ms: 0,
        left: std::array::from_fn(|i| 200u8.saturating_sub((i * 3) as u8)),
        right: std::array::from_fn(|i| 190u8.saturating_sub((i * 3) as u8)),
        levels: [180, 170, 200, 190],
        beat: false,
        bpm: None,
        phase: 0,
        wave,
    }
}

/// An app on the Visualizer screen in `mode` with host audio linked and a fresh frame heard.
fn playing(mode: VisualizerMode) -> App {
    let mut app = app_showing(Screen::Visualizer);
    app.host.linked = true;
    app.tui.visualizer_mode = mode;
    let now = app.now;
    app.heard_vis_frame(&music(), true, now);
    app
}

/// Take the `[tui]` change an intent list carries, applied to `app`, as the loop does.
fn applied(app: &mut App, intents: Vec<Intent>) -> (&'static str, String) {
    let [Intent::Tui(change)] = <[Intent; 1]>::try_from(intents).expect("one change") else {
        panic!("a [tui] change");
    };
    let mut tui = app.tui.clone();
    change.apply(&mut tui);
    app.set_look(&tui, &Effects::new(true, &tui.effects));
    let TuiChange::Set(key, value) = change else {
        panic!("a Set");
    };
    (key.key, format!("{value:?}"))
}

/// Every row of the frame `app` draws at `width` by `height`.
fn rows(app: &App, width: u16, height: u16) -> Vec<String> {
    text(&frame(app, width, height))
}

fn at(buffer: &Buffer, row: u16, from: u16, width: u16) -> String {
    (from..from + width)
        .map(|x| buffer.cell((x, row)).unwrap().symbol().to_string())
        .collect()
}

/// The pane's title names the mode, and under Auto the one Auto has picked; Studio's names its
/// scope pane.
#[test]
fn title_names_the_mode() {
    for (mode, name) in [
        (VisualizerMode::Scope, "Scope"),
        (VisualizerMode::Bars, "Bars"),
        (VisualizerMode::Waterfall, "Waterfall"),
        (VisualizerMode::Meters, "Meters"),
    ] {
        let app = playing(mode);
        let rows = rows(&app, 80, 24);
        assert!(rows[2].starts_with('┌'), "{}", rows[2]);
        assert!(
            rows[2].contains(&format!(" Visualizer · {name} ")),
            "{}",
            rows[2]
        );
        assert!(rows[2].contains("←→ mode"), "{}", rows[2]);
    }
    let studio = rows(&playing(VisualizerMode::Studio), 80, 24);
    assert!(
        studio[2].contains("Visualizer · Studio · Scope"),
        "{}",
        studio[2]
    );
    let mut auto = playing(VisualizerMode::Auto);
    assert!(rows(&auto, 80, 24)[2].contains("Visualizer · Auto · Bars"));
    auto.auto_mode = VisualizerMode::Waterfall;
    assert!(rows(&auto, 80, 24)[2].contains("Visualizer · Auto · Waterfall"));
}

/// `←` and `→` step the configured mode and write it; the cycle wraps between Auto and Studio.
#[test]
fn arrows_cycle_and_write_the_mode() {
    let mut app = playing(VisualizerMode::Studio);
    for word in ["scope", "bars", "waterfall", "meters", "auto", "studio"] {
        let intents = press(&mut app, KeyCode::Right);
        let (key, value) = applied(&mut app, intents);
        assert_eq!(key, "visualizer_mode");
        assert_eq!(value, format!("Word({word:?})"));
        assert_eq!(app.tui.visualizer_mode.name(), word);
    }
    let intents = press(&mut app, KeyCode::Left);
    let (_, value) = applied(&mut app, intents);
    assert_eq!(value, "Word(\"auto\")");
    assert_eq!(app.vis_mode(), VisualizerMode::Bars, "Auto opens on Bars");
}

/// Auto's moments: a Drop shows Bars, a Breakdown Scope, and the rest the next mode after the
/// one showing; other modes leave a moment alone.
#[test]
fn auto_title_and_moment_mapping() {
    let mut app = playing(VisualizerMode::Auto);
    assert_eq!(app.vis_mode(), VisualizerMode::Bars);
    for (moment, from, to) in [
        (Moment::Drop, VisualizerMode::Meters, VisualizerMode::Bars),
        (
            Moment::Breakdown,
            VisualizerMode::Bars,
            VisualizerMode::Scope,
        ),
        (
            Moment::Section,
            VisualizerMode::Bars,
            VisualizerMode::Waterfall,
        ),
        (
            Moment::Section,
            VisualizerMode::Waterfall,
            VisualizerMode::Meters,
        ),
        (Moment::Start, VisualizerMode::Meters, VisualizerMode::Scope),
        (
            Moment::NewTrack,
            VisualizerMode::Scope,
            VisualizerMode::Studio,
        ),
        (
            Moment::Section,
            VisualizerMode::Studio,
            VisualizerMode::Bars,
        ),
    ] {
        app.auto_mode = from;
        app.pending_moment = Some(moment);
        app.apply_moment();
        assert_eq!(app.vis_mode(), to, "{moment:?} from {from:?}");
        assert_eq!(app.pending_moment, None);
    }
    assert!(rows(&app, 80, 24)[2].contains("Visualizer · Auto · Bars"));

    app.tui.visualizer_mode = VisualizerMode::Studio;
    app.pending_moment = Some(Moment::Drop);
    app.apply_moment();
    assert_eq!(app.pending_moment, Some(Moment::Drop), "kept for Auto");
    assert_eq!(app.vis_mode(), VisualizerMode::Studio);
}

/// Choosing Auto through the Settings row (any `[tui]` change) opens it on Bars with no moment
/// waiting, as the keys do.
#[test]
fn choosing_auto_in_settings_starts_on_bars() {
    let mut app = playing(VisualizerMode::Studio);
    app.auto_mode = VisualizerMode::Scope;
    app.pending_moment = Some(Moment::Section);
    let mut tui = app.tui.clone();
    TuiChange::Set(
        &svolder_ipc::config::VISUALIZER_MODE,
        TuiValue::Word("auto"),
    )
    .apply(&mut tui);
    let effects = Effects::new(true, &tui.effects);
    app.set_look(&tui, &effects);
    assert_eq!(app.pending_moment, None);
    app.apply_moment();
    assert_eq!(app.vis_mode(), VisualizerMode::Bars);
    // A change of something else under Auto leaves its mode alone.
    app.auto_mode = VisualizerMode::Meters;
    app.set_look(&tui, &effects);
    assert_eq!(app.vis_mode(), VisualizerMode::Meters);
}

/// A moment raised while the tab was away, or under another mode, never moves Auto on entry.
#[test]
fn a_waiting_moment_does_not_jump_auto() {
    let mut app = playing(VisualizerMode::Auto);
    app.show(Screen::Device);
    app.pending_moment = Some(Moment::Breakdown);
    app.show(Screen::Visualizer);
    assert_eq!(app.pending_moment, None);

    app.tui.visualizer_mode = VisualizerMode::Meters;
    app.pending_moment = Some(Moment::Breakdown);
    let intents = press(&mut app, KeyCode::Right);
    applied(&mut app, intents);
    assert_eq!(app.tui.visualizer_mode, VisualizerMode::Auto);
    app.apply_moment();
    assert_eq!(app.vis_mode(), VisualizerMode::Bars);
}

/// `g` steps the glow round its three words, in Meters and nowhere else.
#[test]
fn g_cycles_glow_only_in_meters() {
    let mut app = playing(VisualizerMode::Bars);
    assert!(press(&mut app, KeyCode::Char('g')).is_empty());
    app.tui.visualizer_mode = VisualizerMode::Meters;
    for glow in [MeterGlow::Filament, MeterGlow::Backlight, MeterGlow::Subtle] {
        let intents = press(&mut app, KeyCode::Char('g'));
        let (key, _) = applied(&mut app, intents);
        assert_eq!(key, "meter_glow");
        assert_eq!(app.tui.meter_glow, glow);
    }
    // Auto showing Meters takes it too.
    app.tui.visualizer_mode = VisualizerMode::Auto;
    app.auto_mode = VisualizerMode::Meters;
    assert_eq!(press(&mut app, KeyCode::Char('g')).len(), 1);
}

/// `-`, `+` and `=` move the VU reference a dB, stopping at the ends of its range, in Meters only.
#[test]
fn minus_plus_step_the_reference_in_range() {
    let mut app = playing(VisualizerMode::Scope);
    assert!(press(&mut app, KeyCode::Char('+')).is_empty());
    app.tui.visualizer_mode = VisualizerMode::Meters;
    app.tui.vu_reference = -18;
    let intents = press(&mut app, KeyCode::Char('+'));
    let (key, value) = applied(&mut app, intents);
    assert_eq!((key, value.as_str()), ("vu_reference", "Number(-17)"));
    let intents = press(&mut app, KeyCode::Char('='));
    applied(&mut app, intents);
    assert_eq!(app.tui.vu_reference, -16);
    let intents = press(&mut app, KeyCode::Char('-'));
    applied(&mut app, intents);
    assert_eq!(app.tui.vu_reference, -17);
    app.tui.vu_reference = -6;
    assert!(press(&mut app, KeyCode::Char('+')).is_empty());
    app.tui.vu_reference = -30;
    assert!(press(&mut app, KeyCode::Char('-')).is_empty());
    assert_eq!(app.tui.vu_reference, -30);
}

/// The marks answer clicks as their keys do: `←→ mode`, `[ − ]`, `[ + ]` and the glow word.
#[test]
fn clicks_on_marks() {
    let app = playing(VisualizerMode::Scope);
    let (buffer, hits) = drawn(&app, 80, 24);
    let [mode] = <[_; 1]>::try_from(hits.areas_of(Hit::VisMode).collect::<Vec<_>>()).unwrap();
    assert_eq!(at(&buffer, mode.y, mode.x, mode.width), "←→ mode");
    assert_eq!(
        mouse::resolve(&hits, click(mode.x + 3, mode.y), &app),
        Some(MouseAction::Key(KeyCode::Right))
    );

    let app = playing(VisualizerMode::Meters);
    let (buffer, hits) = drawn(&app, 80, 24);
    let one = |hit| {
        <[_; 1]>::try_from(hits.areas_of(hit).collect::<Vec<_>>())
            .unwrap_or_else(|_| panic!("one {hit:?}"))[0]
    };
    let (minus, plus, glow) = (one(Hit::VuRef(-1)), one(Hit::VuRef(1)), one(Hit::Glow));
    assert_eq!(at(&buffer, minus.y, minus.x, minus.width), "[ − ]");
    assert_eq!(at(&buffer, plus.y, plus.x, plus.width), "[ + ]");
    assert_eq!(at(&buffer, glow.y, glow.x, glow.width).trim(), "subtle");
    for (area, key) in [(minus, '-'), (plus, '+'), (glow, 'g')] {
        assert_eq!(
            mouse::resolve(&hits, click(area.x + 2, area.y), &app),
            Some(MouseAction::Key(KeyCode::Char(key)))
        );
    }
    // Studio's own `←→ mode` is a mark too.
    let app = playing(VisualizerMode::Studio);
    let (buffer, hits) = drawn(&app, 80, 24);
    let mode = hits.areas_of(Hit::VisMode).next().expect("Studio's mark");
    assert_eq!(at(&buffer, mode.y, mode.x, mode.width), "←→ mode");
}

/// With nothing to draw the pane says why, in each mode, and draws no mode.
#[test]
fn messages_for_each_missing_source() {
    for mode in VisualizerMode::ALL {
        let mut app = playing(mode);
        app.host.daemon = Some(crate::tui::host::FromDaemon { route: None });
        let said = |app: &App, words: &str| {
            let rows = rows(app, 80, 24);
            assert!(
                rows.iter().any(|row| row.contains(words)),
                "{mode:?}: {words}\n{rows:#?}"
            );
            assert!(
                !rows
                    .iter()
                    .any(|row| row.contains("Spectrum") || row.contains("VU =")),
                "{mode:?} draws no mode: {rows:#?}"
            );
            assert!(rows[2].contains("Visualizer"), "{}", rows[2]);
            // No braille or block cell is left inside the pane under the message.
            for row in &rows[3..20] {
                let inside: String = row.chars().skip(1).take(78).collect();
                assert!(
                    !inside
                        .chars()
                        .any(|c| ('\u{2800}'..='\u{28ff}').contains(&c) || ('▁'..='█').contains(&c)),
                    "{mode:?} leaves a cell under the message: {row}"
                );
            }
        };
        app.tui.host_audio = false;
        said(&app, "Host audio is off — s, Host audio, to turn it on");
        app.tui.host_audio = true;
        app.host.held_off = true;
        app.host.linked = false;
        said(&app, "SVOLDER_HOST=off");
        app.host.held_off = false;
        app.host.linked = true;
        // Fresh frames win over a capture reason: the pane draws the mode, not the message.
        app.capture_why = Some("no pw-record on the path".into());
        let rows_fresh = rows(&app, 80, 24);
        assert!(
            !rows_fresh.iter().any(|row| row.contains("No capture")),
            "{mode:?}: {rows_fresh:#?}"
        );
        let later = app.now + Duration::from_millis(700);
        app.tick(later);
        said(&app, "No capture: no pw-record on the path");
        app.capture_why = None;
        said(&app, "No frames from the daemon");
        app.host.daemon = None;
        said(&app, "No frames from the capture");
        let now = app.now;
        app.heard_vis_frame(&music(), true, now);
        let rows = rows(&app, 80, 24);
        assert!(
            !rows.iter().any(|row| row.contains("No frames")),
            "{rows:#?}"
        );
    }
}

/// The old-daemon message is chosen from the daemon's answer, not from the last frame: a frame
/// without the wave from a daemon that offers it draws flat traces, and one from a daemon that
/// does not offer it says so.
#[test]
fn needs_svolderd_follows_the_handshake() {
    for mode in [VisualizerMode::Scope, VisualizerMode::Studio] {
        let mut app = app_showing(Screen::Visualizer);
        app.host.linked = true;
        app.host.daemon = Some(crate::tui::host::FromDaemon { route: None });
        app.tui.visualizer_mode = mode;
        let now = app.now;
        app.wave_offered = true;
        app.heard_vis_frame(&music(), false, now);
        let shown = rows(&app, 80, 24);
        assert!(
            !shown
                .iter()
                .any(|row| row.contains(crate::tui::visualizer::text::scope::NEEDS_WAVE)),
            "{mode:?} says the daemon is old: {shown:#?}"
        );
        app.wave_offered = false;
        app.heard_vis_frame(&music(), false, now);
        let shown = rows(&app, 80, 24);
        assert!(
            shown
                .iter()
                .any(|row| row.contains(crate::tui::visualizer::text::scope::NEEDS_WAVE)),
            "{mode:?} hides the old daemon: {shown:#?}"
        );
    }
}

/// Entering the tab shows no stale message before the signal's own staleness has had its half
/// second; after it, the message.
#[test]
fn entering_the_tab_holds_back_the_stale_message() {
    let mut app = app_showing(Screen::Device);
    app.host.linked = true;
    let start = app.now;
    app.tick(start);
    press(&mut app, KeyCode::Char('v'));
    assert_eq!(app.screen, Screen::Visualizer);
    app.tick(start + Duration::from_millis(300));
    let shown = rows(&app, 80, 24);
    assert!(
        !shown.iter().any(|row| row.contains("No frames")),
        "{shown:#?}"
    );
    app.tick(start + Duration::from_millis(600));
    let shown = rows(&app, 80, 24);
    assert!(
        shown.iter().any(|row| row.contains("No frames")),
        "{shown:#?}"
    );
}

/// Every mode draws at the edge sizes of the tiers without a panic, the panes where the
/// geometry puts them: header and strip, the mode pane, three rows of Now playing.
#[test]
fn layouts_hold_at_every_edge_size() {
    for mode in VisualizerMode::ALL {
        for (width, height) in [(80, 24), (81, 25), (119, 39), (120, 40), (200, 60)] {
            let app = playing(mode);
            let rows = rows(&app, width, height);
            let w = usize::from(width);
            assert!(rows.iter().all(|row| row.chars().count() == w));
            let gap = usize::from(height >= 40);
            let now = usize::from(height) - 3;
            let top = usize::from(header_height(width));
            assert!(
                rows[top].contains('┌'),
                "{mode:?} {width}x{height}: {}",
                rows[top]
            );
            assert!(
                rows[now].contains("Now playing"),
                "{mode:?} {width}x{height}"
            );
            assert!(rows[now].contains('┌') && rows[now + 2].contains('└'));
            // The mode pane's bottom edge, then the gap the tall tier leaves, then Now playing.
            let bottom: Vec<char> = rows[now - 1 - gap].chars().collect();
            assert!(
                bottom[0] == '└'
                    && bottom[w - 1] == '┘'
                    && match mode {
                        // Studio's panes sit side by side: their corners join on the row.
                        VisualizerMode::Studio => bottom.iter().all(|c| "└─┘".contains(*c)),
                        _ => bottom[1..w - 1].iter().all(|c| *c == '─'),
                    },
                "{mode:?} {width}x{height}: {}",
                rows[now - 1 - gap]
            );
            if mode != VisualizerMode::Studio {
                for row in &rows[top + 1..now - 1 - gap] {
                    let cells: Vec<char> = row.chars().collect();
                    assert!(
                        cells[0] == '│' && cells[w - 1] == '│',
                        "{mode:?} {width}x{height}: {row}"
                    );
                }
            }
            if gap == 1 {
                assert!(rows[now - 1].trim().is_empty(), "{}", rows[now - 1]);
            }
            if (width, height) == (80, 24) {
                assert_eq!((now, rows[2].chars().next()), (21, Some('┌')));
                assert!(rows[20].starts_with('└') && rows[20].ends_with('┘'));
            }
        }
    }
}

/// The Now playing pane: `Title — Artist · Genres` with the player on the right of the border,
/// a dash without a player, `…` when the words are cut and a window when they scroll.
#[test]
fn now_playing_row() {
    let mut app = playing(VisualizerMode::Bars);
    let rows = rows(&app, 80, 24);
    assert!(rows[21].contains("Now playing"), "{}", rows[21]);
    assert!(rows[22].contains('—'), "{}", rows[22]);
    let mut track = NowPlaying {
        title: "So What".into(),
        artist: "Miles Davis".into(),
        genre: vec!["Jazz".into(), "Bebop".into()],
        identity: "mpv".into(),
        status: Status::Playing,
        album: String::new(),
        art_url: None,
        track_id: None,
        length_us: None,
        progress: None,
        pid: None,
    };
    app.host.playing = Some(track.clone());
    let rows = rows_of(&app);
    assert!(
        rows[21].contains(" mpv ┐")
            || rows[21].contains(" mpv ─┐")
            || rows[21].trim_end().ends_with("mpv ┐"),
        "{}",
        rows[21]
    );
    assert!(
        rows[22].starts_with("│ So What — Miles Davis · Jazz, Bebop"),
        "{}",
        rows[22]
    );

    track.title = "A very long title that cannot fit the line ".repeat(3);
    app.host.playing = Some(track);
    app.tui.scroll_long_lines = false;
    let cut = rows_of(&app);
    assert!(
        cut[22].contains("…") && cut[22].trim_end().ends_with("… │"),
        "{}",
        cut[22]
    );
    app.tui.scroll_long_lines = true;
    app.host.marquee.offset = 7;
    let carried = rows_of(&app);
    assert!(carried[22].starts_with("│ long title"), "{}", carried[22]);
    assert_eq!(super::now_playing_room((80, 24)), 76);
}

fn rows_of(app: &App) -> Vec<String> {
    rows(app, 80, 24)
}

/// The Meters keys are listed while Meters shows, the arrows always.
#[test]
fn meter_keys_are_listed_only_in_meters() {
    let hints = keys::hints_for(Screen::Visualizer);
    let key = |label: &str| hints.iter().find(|hint| hint.label == label).copied();
    let in_meters = keys::KeyContext {
        in_meters: true,
        ..keys::KeyContext::default()
    };
    let elsewhere = keys::KeyContext::default();
    assert!(key("←→").is_some_and(|hint| !keys::hidden_in(hint, elsewhere)));
    for label in ["g", "-/+"] {
        let hint = key(label).expect(label);
        assert!(!keys::hidden_in(hint, in_meters), "{label}");
        assert!(keys::hidden_in(hint, elsewhere), "{label}");
    }
}
