// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The cells the text Waterfall fills, as the loop that scrolls them reads them.

use ratatui::layout::Rect;
use svolder_host::Frame;
use svolder_host::analysis::{BANDS, WAVE_LEN};
use svolder_ipc::{ColorDepth, TuiConfig, VisualizerMode};

use super::waterfall_text;
use crate::tui::app::{App, Screen};
use crate::tui::test_support::{app_showing, frame_with_theme};
use crate::tui::theme::Theme;

fn music() -> Frame {
    Frame {
        capture_ms: 0,
        left: std::array::from_fn(|i| 200u8.saturating_sub((i * 2) as u8)),
        right: [150; BANDS],
        levels: [180, 170, 200, 190],
        beat: false,
        bpm: None,
        phase: 0,
        wave: [0; WAVE_LEN],
    }
}

/// An app on the Visualizer screen in `mode`, host audio linked and frames heard.
fn playing(mode: VisualizerMode) -> App {
    let mut app = app_showing(Screen::Visualizer);
    app.host.linked = true;
    app.tui.visualizer_mode = mode;
    let now = app.now;
    for _ in 0..4 {
        app.heard_vis_frame(&music(), false, now);
    }
    app
}

fn true_colour() -> Theme {
    Theme::from_config(&TuiConfig::default(), false, ColorDepth::TrueColor)
}

#[test]
fn the_cells_are_the_ones_the_waterfall_fills() {
    let theme = true_colour();
    let app = playing(VisualizerMode::Waterfall);
    for (w, h, cells) in [
        (80, 24, Rect::new(1, 3, 78, 17)),
        (120, 40, Rect::new(2, 5, 116, 30)),
        (200, 60, Rect::new(2, 5, 196, 50)),
    ] {
        let area = Rect::new(0, 0, w, h);
        assert_eq!(waterfall_text(area, &app, &theme), Some(cells), "{w}x{h}");
        // The half blocks fill exactly those cells of the pane's rows and the rows either side.
        let buf = frame_with_theme(&app, w, h, &theme);
        for y in cells.y - 1..=cells.bottom() {
            for x in 0..w {
                let inside = cells.contains((x, y).into());
                assert_eq!(buf[(x, y)].symbol() == "▀", inside, "{w}x{h} at ({x}, {y})");
            }
        }
    }
}

#[test]
fn no_cells_for_another_mode_a_box_or_no_music() {
    let theme = true_colour();
    let area = Rect::new(0, 0, 120, 40);
    assert_eq!(
        waterfall_text(area, &playing(VisualizerMode::Bars), &theme),
        None
    );
    let mut boxed = playing(VisualizerMode::Waterfall);
    boxed.overlays.help_open = true;
    assert_eq!(waterfall_text(area, &boxed, &theme), None, "under the help");
    let mut quiet = app_showing(Screen::Visualizer);
    quiet.host.linked = true;
    quiet.tui.visualizer_mode = VisualizerMode::Waterfall;
    // Past the half second the first frames have to come in.
    quiet.now += std::time::Duration::from_secs(1);
    assert_eq!(waterfall_text(area, &quiet, &theme), None, "no frames");
    let mut elsewhere = playing(VisualizerMode::Waterfall);
    elsewhere.screen = Screen::Device;
    assert_eq!(
        waterfall_text(area, &elsewhere, &theme),
        None,
        "another tab"
    );
    assert_eq!(
        waterfall_text(
            Rect::new(0, 0, 79, 24),
            &playing(VisualizerMode::Waterfall),
            &theme
        ),
        None,
        "too small"
    );
}
