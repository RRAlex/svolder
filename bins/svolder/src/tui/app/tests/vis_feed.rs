// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The Visualizer tab's feed: when it shows, what a frame folds into, and what a new track
//! starts again.

use std::time::Instant;

use svolder_host::analysis::{BANDS, Frame, WAVE_LEN};
use svolder_host::{NowPlaying, Status};

use crate::tui::music::moments::Moment;
use crate::tui::visualizer::signal::STALE;

use super::*;

/// A frame with every band and level at `level`, at 120 BPM, flagged a beat or not.
fn frame(level: u8, beat: bool) -> Frame {
    Frame {
        capture_ms: 0,
        left: [level; BANDS],
        right: [level; BANDS],
        levels: [level; 4],
        beat,
        bpm: Some(120),
        phase: 0,
        wave: [0; WAVE_LEN],
    }
}

/// What a player of `title` says it plays.
fn track(title: &str) -> NowPlaying {
    NowPlaying {
        title: title.into(),
        artist: "Miles Davis".into(),
        album: "Kind of Blue".into(),
        status: Status::Playing,
        ..NowPlaying::default()
    }
}

/// An app on the Visualizer tab, linked to a host.
fn on_the_tab() -> App {
    let mut app = app();
    app.host.linked = true;
    app.screen = Screen::Visualizer;
    app
}

/// The tab shows only on its screen, with host audio shown and no box over it.
#[test]
fn the_tab_shows_on_its_screen_with_host_audio_and_no_box() {
    let mut app = on_the_tab();
    assert!(app.visualizer_shown());

    app.overlays.help_open = true;
    assert!(!app.visualizer_shown(), "a box left the tab shown");
    app.overlays.help_open = false;

    app.host.linked = false;
    assert!(!app.visualizer_shown(), "no host, and the tab is shown");
    app.host.linked = true;

    app.tui.host_audio = false;
    assert!(
        !app.visualizer_shown(),
        "host audio off, and the tab is shown"
    );
    app.tui.host_audio = true;

    app.screen = Screen::Device;
    assert!(!app.visualizer_shown());
}

/// The tab moves while a frame came in under [`STALE`] ago; after that it is still.
#[test]
fn the_tab_moves_only_while_its_signal_is_fresh() {
    let mut app = on_the_tab();
    let at = Instant::now();
    assert!(!app.visualizer_moving(), "moving before any frame");

    app.heard_vis_frame(&frame(200, false), true, at);
    assert!(app.visualizer_moving());
    app.tick(at + STALE);
    assert!(!app.visualizer_moving(), "moving on a stale signal");

    app.heard_vis_frame(&frame(200, false), true, at + STALE);
    app.screen = Screen::Device;
    assert!(!app.visualizer_moving(), "moving off the tab");
}

/// A frame lands in the signal, the measures and, as `heard_frame` does, the row's level; the
/// wave flag reaches the signal.
#[test]
fn a_frame_folds_into_the_signal_the_measures_and_the_row() {
    let mut app = on_the_tab();
    let at = Instant::now();
    app.heard_vis_frame(&frame(255, true), false, at);
    assert!(app.vis_signal.fresh(at));
    assert!(!app.vis_signal.has_wave());
    assert!(app.measures.readout().bpm.is_some());
    assert!(app.host.level.is_some_and(|level| level > 0.9));
    assert!(app.host.beat.is_some(), "the beat did not land");

    app.heard_vis_frame(&frame(255, false), true, at);
    assert!(app.vis_signal.has_wave());
}

/// A new title, artist or album starts the bar count and the moments again: a NewTrack waits;
/// the same track, and the first one met, change nothing.
#[test]
fn track_change_resets_bar_and_moments() {
    let mut app = on_the_tab();
    let at = Instant::now();
    app.host.playing = Some(track("So What"));
    for i in 0..6 {
        app.heard_vis_frame(&frame(200, true), true, at + Duration::from_millis(i * 20));
    }
    assert_eq!(
        app.measures.readout().bar,
        Some(2),
        "the bar was not counted"
    );
    assert_eq!(app.pending_moment, None, "the first track raised a moment");

    app.heard_vis_frame(&frame(200, false), true, at);
    assert_eq!(
        app.measures.readout().bar,
        Some(2),
        "the same track reset the bar"
    );
    assert_eq!(app.pending_moment, None);

    app.host.playing = Some(track("Blue in Green"));
    app.heard_vis_frame(&frame(200, false), true, at);
    assert_eq!(app.measures.readout().bar, None, "the bar kept counting");
    assert_eq!(app.pending_moment, None, "a moment landed off the beat");
    app.heard_vis_frame(&frame(200, true), true, at);
    assert_eq!(app.pending_moment, Some(Moment::NewTrack));
    assert_eq!(
        app.measures.readout().bar,
        Some(1),
        "the bar did not start again"
    );
}
