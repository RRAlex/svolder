// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The text Waterfall through the loop's frames: its rows move by a scroll from one frame to the
//! next, the terminal showing what a whole draw would, and never through tmux.

use std::time::Instant;

use svolder_host::Frame;
use svolder_host::analysis::WAVE_LEN;
use svolder_ipc::VisualizerMode;

use super::*;
use crate::tui::art::Art;
use crate::tui::screens::visualizer::waterfall_text;
use crate::tui::test_support::frame_with_theme;
use ratatui_image::picker::{Picker, ProtocolType};

/// A frame of music whose bands rise and fall with `i`.
fn music(i: usize) -> Frame {
    Frame {
        capture_ms: i as u64 * 33,
        left: std::array::from_fn(|band| ((band * 7 + i * 29) % 251) as u8),
        right: std::array::from_fn(|band| ((band * 3 + i * 17) % 241) as u8),
        levels: [180, 170, 200, 190],
        beat: false,
        bpm: None,
        phase: 0,
        wave: [0; WAVE_LEN],
    }
}

/// Draw `frames` frames of the Waterfall through the loop, `per_draw` frames of music (a step
/// each) before each, on a terminal whose `TMUX` is `tmux`; check each against a whole draw of
/// the same moment, and answer the rows the loop scrolled. With `repaint_at`, a sixel picture
/// the frame of that number draws no longer is owed a repaint of every cell just before it.
async fn scrolled_through_the_loop(
    frames: usize,
    per_draw: usize,
    tmux: bool,
    repaint_at: Option<usize>,
) -> u32 {
    let (backend, _gate, mut app) = fake(SHORT_DEADLINE).await;
    app.show(crate::tui::app::Screen::Visualizer);
    app.host.linked = true;
    app.tui.visualizer_mode = VisualizerMode::Waterfall;
    let (recorder, _frames) = Recorder::new(SIZE.0, SIZE.1);
    let mut terminal = Terminal::new(recorder).expect("a test terminal opens");
    let mut mouse = SpyMouse::default();
    let mut title = title();
    let opener = opener_over(never_opens());
    let mut seams = Seams {
        opener: &opener,
        terminal: &mut terminal,
        events: stream::pending::<io::Result<Event>>(),
        mouse: &mut mouse,
        title: &mut title,
    };
    let mut watching = watching(backend, app, None);
    let mut look = look();
    if tmux {
        look.env = Arc::new(|name| (name == "TMUX").then(|| "/tmp/tmux-1/default,1,0".into()));
    }
    let mut turns = Turns::new(Duration::from_millis(33));
    let area = ratatui::layout::Rect::new(0, 0, SIZE.0, SIZE.1);
    for i in 0..frames {
        for k in 0..per_draw {
            let now = Instant::now();
            watching.app.now = now;
            watching
                .app
                .heard_vis_frame(&music(i * per_draw + k), false, now);
        }
        if repaint_at == Some(i) {
            let mut picker = Picker::halfblocks();
            picker.set_protocol_type(ProtocolType::Sixel);
            *watching.host.art = Art::with(Some(picker));
            watching.host.art.owe_repaint();
        }
        draw_frame(&mut seams, &mut watching, &mut look, &mut turns).expect("a frame");
        let cells = waterfall_text(area, &watching.app, &look.theme).expect("the waterfall");
        let want = frame_with_theme(&watching.app, SIZE.0, SIZE.1, &look.theme);
        let shown = seams.terminal.backend().screen();
        for y in cells.top()..cells.bottom() {
            for x in cells.left()..cells.right() {
                assert_eq!(shown[(x, y)], want[(x, y)], "frame {i} at ({x}, {y})");
            }
        }
    }
    seams.terminal.backend().scrolled()
}

#[tokio::test(start_paused = true)]
async fn the_loop_scrolls_the_waterfall_a_row_a_pair() {
    // 40 frames, a new pair before each: a row scrolled for every frame after the first.
    assert_eq!(scrolled_through_the_loop(40, 2, false, None).await, 39);
}

#[tokio::test(start_paused = true)]
async fn a_step_a_frame_scrolls_a_row_every_second_frame() {
    // 40 frames, one step before each: a new pair begins on every second frame after the first
    // (the steps 1, 3, 5, ...), so a row scrolls for 19 of them.
    assert_eq!(scrolled_through_the_loop(40, 1, false, None).await, 19);
}

#[tokio::test(start_paused = true)]
async fn never_through_tmux() {
    assert_eq!(scrolled_through_the_loop(20, 2, true, None).await, 0);
}

#[tokio::test(start_paused = true)]
async fn a_repaint_before_the_frame_forbids_its_scroll() {
    // 10 frames, a scroll for every one after the first but the sixth, which begins with a
    // repaint of every cell: moving the old screen onto the cleared one would show only the new row.
    assert_eq!(scrolled_through_the_loop(10, 2, false, Some(5)).await, 8);
}
