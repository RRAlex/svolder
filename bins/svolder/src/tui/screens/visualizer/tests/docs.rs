// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The frames docs/usage/tui.md shows of the Visualizer screen, drawn from one fixed signal.

use std::time::Duration;

use svolder_host::Frame;
use svolder_host::analysis::{BANDS, BYTE_FLOOR_DB, LOW_HZ, WAVE_HALF, WAVE_LEN};
use svolder_ipc::VisualizerMode;

use crate::tui::app::{App, Screen};
use crate::tui::test_support::{app_showing, assert_usage_md_shows, frame_with_theme, text};
use crate::tui::theme::Theme;

/// Frames of the fixed signal an app hears before it draws: three seconds.
const HEARD: u32 = 90;

/// The byte a level of `db` dBFS is on the bands' scale.
fn byte(db: f32) -> u8 {
    ((db - BYTE_FLOOR_DB) / -BYTE_FLOOR_DB * 255.0)
        .round()
        .clamp(0.0, 255.0) as u8
}

/// The level of both channels' RMS, dBFS, the bands' power adds up to.
const RMS_DB: f32 = -17.0;

/// The spectrum's shape in dB at band `b`, before its level is set: a hump at 80 Hz, steeper under
/// it than over it.
fn shape(b: usize) -> f32 {
    let octaves = (b as f32 / 24.0) - (80.0 / LOW_HZ).log2();
    match octaves < 0.0 {
        true => 8.0 * octaves,
        false => -4.5 * octaves,
    }
}

/// The dB added to [`shape`] so that the bands' powers sum to [`RMS_DB`].
fn level() -> f32 {
    let power: f32 = (0..BANDS).map(|b| 10f32.powf(shape(b) / 10.0)).sum();
    RMS_DB - 10.0 * power.log10()
}

/// Frame `n` of the fixed signal: a spectrum that rises to a hump at 80 Hz and falls over it,
/// rippling with the frame number, a right channel 2 dB under the left, a tempo of 120 BPM, and
/// a wave of a few cycles of a tone and its third harmonic, the right channel a little late.
fn music(n: u32) -> Frame {
    let band = |b: usize, channel_db: f32| {
        let ripple = 4.0 * (b as f32 * 0.55 + n as f32 * 0.3).sin();
        byte(level() + shape(b) + channel_db + ripple)
    };
    let mut wave = [0i8; WAVE_LEN];
    for i in 0..WAVE_HALF {
        let phase = std::f32::consts::TAU * 5.0 * i as f32 / WAVE_HALF as f32;
        let sample = |lag: f32, gain: f32| {
            let p = phase - lag;
            (gain * (p.sin() + 0.35 * (3.0 * p).sin()) * 127.0) as i8
        };
        wave[i] = sample(0.0, 0.5);
        wave[WAVE_HALF + i] = sample(0.6, 0.42);
    }
    Frame {
        capture_ms: u64::from(n) * 33,
        left: std::array::from_fn(|b| band(b, 0.0)),
        right: std::array::from_fn(|b| band(b, -2.0)),
        levels: [byte(RMS_DB), byte(RMS_DB - 2.0), byte(-7.0), byte(-9.0)],
        beat: n.is_multiple_of(15),
        bpm: Some(120),
        phase: ((n % 15) * 17) as u8,
        wave,
    }
}

/// An app on the Visualizer screen in `mode` that has heard [`HEARD`] frames of the fixed signal,
/// 33 ms apart, and is drawn at the last of them.
fn heard(mode: VisualizerMode) -> App {
    let mut app = app_showing(Screen::Visualizer);
    app.host.linked = true;
    app.host.capturing = true;
    app.tui.visualizer_mode = mode;
    let start = app.now;
    for n in 0..HEARD {
        let at = start + Duration::from_millis(u64::from(n) * 33);
        app.tick(at);
        app.heard_vis_frame(&music(n), true, at);
    }
    app
}

/// The rows of the frame `app` draws at 80 by 24 without colour, which is how the manual shows
/// them: the glyphs alone carry the picture.
fn plain(app: &App) -> Vec<String> {
    text(&frame_with_theme(app, 80, 24, &Theme::new(true)))
}

/// The rows of the frame `mode` draws at 80 by 24 from the fixed signal.
fn shown(mode: VisualizerMode) -> Vec<String> {
    plain(&heard(mode))
}

/// The manual's Studio frame is the one this build draws.
#[test]
fn the_docs_show_the_studio_screen_this_build_draws() {
    assert_usage_md_shows(&shown(VisualizerMode::Studio), "Visualizer screen, Studio");
}

/// The manual's Bars frame is the one this build draws.
#[test]
fn the_docs_show_the_bars_screen_this_build_draws() {
    assert_usage_md_shows(&shown(VisualizerMode::Bars), "Visualizer screen, Bars");
}

/// The manual's Meters frame is the one this build draws.
#[test]
fn the_docs_show_the_meters_screen_this_build_draws() {
    assert_usage_md_shows(&shown(VisualizerMode::Meters), "Visualizer screen, Meters");
}

/// The manual's message frame (no frames from the capture) is the one this build draws.
#[test]
fn the_docs_show_the_message_this_build_draws() {
    let mut app = heard(VisualizerMode::Bars);
    let later = app.now + Duration::from_millis(700);
    app.tick(later);
    assert_usage_md_shows(&plain(&app), "Visualizer screen, a message");
}

/// The fixed signal draws every mode with something on it, so the pinned frames show the modes.
#[test]
fn the_fixed_signal_draws_music_in_every_mode() {
    for mode in VisualizerMode::ALL {
        let rows = shown(mode).join("\n");
        assert!(!rows.contains("No frames"), "{mode:?}");
        assert!(
            rows.chars().any(|c| {
                ('\u{2801}'..='\u{28ff}').contains(&c)
                    || ('▁'..='█').contains(&c)
                    || "░▒▓".contains(c)
            }),
            "{mode:?} draws no music:\n{rows}"
        );
    }
    let studio = shown(VisualizerMode::Studio).join("\n");
    assert!(
        studio.contains("120.0 BPM") && studio.contains("Corr"),
        "{studio}"
    );
}

/// The Corr row is the message and Width a dash when the frames carry no wave.
#[test]
fn studio_without_a_wave_says_what_it_needs() {
    let mut app = app_showing(Screen::Visualizer);
    app.host.linked = true;
    app.tui.visualizer_mode = VisualizerMode::Studio;
    let now = app.now;
    app.heard_vis_frame(&music(0), false, now);
    let rows = plain(&app).join("\n");
    assert!(rows.contains("Corr  needs svolderd 0.42.0"), "{rows}");
    assert!(rows.contains("Width —"), "{rows}");
}
