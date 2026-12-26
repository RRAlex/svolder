// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use super::*;
use crate::host::path::tests::clean;

#[test]
fn a_view_without_what_it_lacks_is_a_short_line() {
    let line = serde_json::to_string(&HostView::default()).unwrap();
    assert_eq!(line, r#"{"available":false,"now_ms":0}"#);
    let back: HostView = serde_json::from_str("{}").unwrap();
    assert_eq!(back, HostView::default());
}

#[test]
fn a_view_round_trips() {
    let view = HostView {
        available: true,
        playing: Some(PlayingView {
            title: "Song".into(),
            artist: "Artist".into(),
            album: "Album".into(),
            genre: vec!["Jazz".into()],
            player: "Spotify".into(),
            status: "playing".into(),
            length_us: Some(200_000_000),
            progress: Some(Progress {
                position_us: 5_000_000,
                rate_milli: 1000,
                read_at_ms: 99,
            }),
            cover: Some("0123456789abcdef".into()),
            from_stream: false,
        }),
        route: Some(clean()),
        now_ms: 1_700_000_000_000,
        volume: None,
        eq: None,
    };
    let back: HostView = serde_json::from_str(&serde_json::to_string(&view).unwrap()).unwrap();
    assert_eq!(back, view);
}

/// A frame survives the trip through its wire form, and a wire frame whose bands are not
/// 240 a channel is no frame.
#[test]
fn a_frame_view_makes_the_frame_it_came_from() {
    let mut frame = svolder_host::Frame {
        capture_ms: 1_700_000_000_123,
        left: [0; 240],
        right: [0; 240],
        levels: [1, 2, 3, 4],
        beat: true,
        bpm: Some(118),
        phase: 200,
        wave: [0; svolder_host::WAVE_LEN],
    };
    frame.left[0] = 255;
    frame.right[239] = 17;
    let view = FrameView::from(&frame);
    assert_eq!(
        (view.t, view.left.len(), view.right.len()),
        (frame.capture_ms, 240, 240)
    );
    assert_eq!(view.to_frame(), Some(frame));
    let short = FrameView {
        left: vec![0; 239],
        ..view
    };
    assert_eq!(short.to_frame(), None);
}

/// The wave is absent from the wire while empty (the bytes a joined TUI is sent stay as they
/// were, and an old peer reads the frame), and a filled one survives the trip.
#[test]
fn a_frame_view_skips_an_empty_wave() {
    let frame = svolder_host::Frame {
        capture_ms: 5,
        left: [0; 240],
        right: [0; 240],
        levels: [0; 4],
        beat: false,
        bpm: None,
        phase: 0,
        wave: [3; svolder_host::WAVE_LEN],
    };
    let view = FrameView::from(&frame);
    assert!(view.wave.is_empty());
    let json = serde_json::to_string(&view).unwrap();
    assert!(!json.contains("wave"), "{json}");
    let old: FrameView = serde_json::from_str(&json).unwrap();
    assert_eq!(old, view);
    let filled = FrameView {
        wave: vec![-5; svolder_host::WAVE_LEN],
        ..view
    };
    let json = serde_json::to_string(&filled).unwrap();
    let back: FrameView = serde_json::from_str(&json).unwrap();
    assert_eq!(back, filled);
    assert_eq!(back.to_frame().unwrap().wave, [-5; svolder_host::WAVE_LEN]);
}

/// A daemon from before the cover hash sends a track with no `cover`, and a front end from
/// before it drops the field it does not know: both read as no art.
#[test]
fn a_track_with_no_cover_field_is_a_track_with_no_art() {
    let old: PlayingView = serde_json::from_str(r#"{"title":"Song","status":"playing"}"#).unwrap();
    assert_eq!(old.cover, None);
    let line = serde_json::to_string(&old).unwrap();
    assert!(!line.contains("cover"), "{line}");
    let new = PlayingView {
        cover: Some("0123456789abcdef".into()),
        ..PlayingView::default()
    };
    let wire = serde_json::to_string(&new).unwrap();
    assert!(wire.contains(r#""cover":"0123456789abcdef""#), "{wire}");
}

/// A track with no genre has none on the wire (so an older TUI or daemon reads it as before), a
/// genre list round-trips, and a track from before the field parses with none.
#[test]
fn a_genre_is_a_list_that_is_absent_when_empty() {
    let old: PlayingView = serde_json::from_str(r#"{"title":"Song","status":"playing"}"#).unwrap();
    assert!(old.genre.is_empty());
    let line = serde_json::to_string(&old).unwrap();
    assert!(!line.contains("genre"), "{line}");
    let new = PlayingView {
        genre: vec!["Jazz".into(), "Bebop".into()],
        ..PlayingView::default()
    };
    let wire = serde_json::to_string(&new).unwrap();
    assert!(wire.contains(r#""genre":["Jazz","Bebop"]"#), "{wire}");
    let back: PlayingView = serde_json::from_str(&wire).unwrap();
    assert_eq!(back, new);
}

/// A media player's track says nothing of streams on the wire, so an older client reads it as
/// before; a daemon from before the field gives a player's track; and an older client that drops
/// the field still reads a playing title with no cover and no position.
#[test]
fn a_program_that_is_no_player_is_marked_only_when_it_is_one() {
    let old: PlayingView = serde_json::from_str(r#"{"title":"Song","status":"playing"}"#).unwrap();
    assert!(!old.from_stream);
    let line = serde_json::to_string(&old).unwrap();
    assert!(!line.contains("from_stream"), "{line}");
    let new = PlayingView {
        title: "Song".into(),
        player: "mpv".into(),
        status: "playing".into(),
        from_stream: true,
        ..PlayingView::default()
    };
    let mut wire = serde_json::to_value(&new).unwrap();
    assert_eq!(wire["from_stream"], true);
    let back: PlayingView = serde_json::from_value(wire.clone()).unwrap();
    assert_eq!(back, new);
    wire.as_object_mut().unwrap().remove("from_stream");
    let older: PlayingView = serde_json::from_value(wire).unwrap();
    assert_eq!(
        (older.title.as_str(), older.status.as_str()),
        ("Song", "playing")
    );
    assert_eq!(
        (older.cover, older.length_us, older.progress),
        (None, None, None)
    );
}

/// The sample window goes into the view only when the request asked for it.
#[test]
fn frame_view_of_carries_wave_only_when_asked() {
    let frame = svolder_host::Frame {
        capture_ms: 5,
        left: [0; 240],
        right: [0; 240],
        levels: [0; 4],
        beat: false,
        bpm: None,
        phase: 0,
        wave: [7; svolder_host::WAVE_LEN],
    };
    assert_eq!(
        FrameView::of(&frame, true).wave,
        vec![7; svolder_host::WAVE_LEN]
    );
    assert!(FrameView::of(&frame, false).wave.is_empty());
    assert_eq!(FrameView::of(&frame, false), FrameView::from(&frame));
}
