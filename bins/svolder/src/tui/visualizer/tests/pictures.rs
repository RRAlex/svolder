// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The tests of the picture engine.

use std::time::{Duration, Instant};

use ratatui::buffer::Buffer;
use ratatui::layout::{Rect, Size};
use ratatui_image::picker::{Picker, ProtocolType};
use svolder_ipc::VisualizerPictures;

use crate::tui::visualizer::pictures::{ID_BASE, PaneId, Pictures};
use crate::tui::visualizer::raster::Canvas;

#[expect(deprecated, reason = "the cell size is given, as the probe does")]
fn picker(protocol: ProtocolType) -> Picker {
    let mut picker = Picker::from_fontsize((10, 20).into());
    picker.set_protocol_type(protocol);
    picker
}

/// On a kitty terminal outside tmux: `Picker::from_fontsize` reads `TMUX` from the real
/// environment, so the flag is set here, not taken from it.
fn kitty() -> Pictures {
    Pictures::new(Some(&picker(ProtocolType::Kitty)), VisualizerPictures::Auto).in_tmux(false)
}

fn canvas() -> Canvas {
    Canvas::new(40, 20, (9, 9, 9))
}

const CELLS: Size = Size::new(4, 1);

/// The string the first cell of the picture writes: the transmission, then the placeholder.
fn transmit(pictures: &Pictures, pane: PaneId) -> String {
    let area = Rect::new(0, 0, CELLS.width, CELLS.height);
    let mut buf = Buffer::empty(area);
    pictures.render(pane, area, &mut buf);
    buf.cell((0, 0)).expect("cell").symbol().to_string()
}

#[test]
fn half_blocks_or_sixel_picker_is_text() {
    for picker in [
        Some(Picker::halfblocks()),
        Some(picker(ProtocolType::Sixel)),
        None,
    ] {
        let pictures = Pictures::new(picker.as_ref(), VisualizerPictures::Auto);
        assert!(!pictures.enabled());
        assert!(!pictures.due(PaneId::Main, Instant::now()));
    }
    assert!(kitty().enabled());
}

#[test]
fn off_setting_is_text() {
    let pictures = Pictures::new(Some(&picker(ProtocolType::Kitty)), VisualizerPictures::Off);
    assert!(!pictures.enabled());
}

#[tokio::test]
async fn fixed_id_per_pane() {
    let mut pictures = kitty();
    let now = Instant::now();
    for (n, pane) in [PaneId::Main, PaneId::StudioScope, PaneId::StudioSpectrum]
        .into_iter()
        .enumerate()
    {
        pictures.submit(pane, canvas(), CELLS, now);
        pictures.settled().await;
        let sent = transmit(&pictures, pane);
        let id = ID_BASE + n as u32;
        assert!(
            sent.contains(&format!("a=T,U=1,i={id},")),
            "pane {n}: {sent:?}"
        );
    }
}

/// The test picker is built from a font size, which cannot carry capabilities in ratatui-image
/// 11.1.0, so only the `compressing` switch is driven here, not the capability read in `new`.
#[tokio::test]
async fn compress_when_the_terminal_answered() {
    let now = Instant::now();
    let mut plain = kitty();
    plain.submit(PaneId::Main, canvas(), CELLS, now);
    plain.settled().await;
    assert!(!transmit(&plain, PaneId::Main).contains("o=z"));
    let mut zipped = kitty().compressing(true);
    zipped.submit(PaneId::Main, canvas(), CELLS, now);
    zipped.settled().await;
    assert!(transmit(&zipped, PaneId::Main).contains("o=z"));
}

/// A pane is given a picture a frame at the loop's 33 ms pace, a frame that lands up to 4 ms early
/// included, and no sooner.
#[tokio::test]
async fn rate_cap_33_ms() {
    let mut pictures = kitty();
    let t0 = Instant::now();
    assert!(pictures.due(PaneId::Main, t0));
    pictures.submit(PaneId::Main, canvas(), CELLS, t0);
    pictures.settled().await;
    assert!(!pictures.due(PaneId::Main, t0 + Duration::from_millis(28)));
    assert!(pictures.due(PaneId::Main, t0 + Duration::from_millis(29)));
    assert!(pictures.due(PaneId::Main, t0 + Duration::from_millis(33)));
    // Another pane has its own clock.
    assert!(pictures.due(PaneId::StudioScope, t0));
}

#[tokio::test]
async fn one_encode_in_flight_per_pane() {
    let mut pictures = kitty();
    let t0 = Instant::now();
    pictures.submit(PaneId::Main, canvas(), CELLS, t0);
    // Before the encode is taken, the pane is not due however late it is.
    let late = t0 + Duration::from_secs(5);
    assert!(!pictures.due(PaneId::Main, late));
    assert!(pictures.due(PaneId::StudioScope, late));
    assert!(pictures.picture(PaneId::Main).is_none());
    pictures.settled().await;
    assert!(pictures.picture(PaneId::Main).is_some());
    assert!(pictures.due(PaneId::Main, late));
}

#[test]
fn px_cap_keeps_aspect() {
    let pictures = kitty();
    // 10 x 20 px cells: 40 x 10 cells is 400 x 200, under the cap.
    assert_eq!(pictures.px_for(Size::new(40, 10)), (400, 200));
    // 200 x 40 cells is 2000 x 800: scaled to 1024 wide, 409.6 high.
    let (w, h) = pictures.px_for(Size::new(200, 40));
    assert_eq!(w, 1024);
    assert!((h as i32 - 410).abs() <= 1, "h {h}");
    // Tall: 50 x 60 cells is 500 x 1200: the 512 height binds.
    let (w, h) = pictures.px_for(Size::new(50, 60));
    assert_eq!(h, 512);
    assert!((w as i32 - 213).abs() <= 1, "w {w}");
    // Never zero.
    let (w, h) = pictures.px_for(Size::new(0, 0));
    assert!(w >= 1 && h >= 1);
}

#[tokio::test]
async fn capped_picture_names_its_cells() {
    let mut pictures = kitty();
    // 200 x 40 cells at 10 x 20 px is 2000 x 800: capped to 1024 x 410, then scaled by the
    // terminal over the cells, which the transmission names.
    let cells = Size::new(200, 40);
    let (w, h) = pictures.px_for(cells);
    assert!(w < 2000);
    pictures.submit(
        PaneId::Main,
        Canvas::new(w, h, (9, 9, 9)),
        cells,
        Instant::now(),
    );
    pictures.settled().await;
    let area = Rect::new(0, 0, 200, 40);
    let mut buf = Buffer::empty(area);
    pictures.render(PaneId::Main, area, &mut buf);
    let first = buf.cell((0, 0)).expect("cell").symbol().to_string();
    assert!(first.contains(",c=200,r=40,f=32,"), "{:.120}", first);
    assert_eq!(first.matches("c=200,r=40,").count(), 1);
}

#[tokio::test]
async fn render_into_other_cells_draws_nothing() {
    let mut pictures = kitty();
    pictures.submit(PaneId::Main, canvas(), CELLS, Instant::now());
    pictures.settled().await;
    for area in [
        Rect::new(0, 0, 5, 1),
        Rect::new(0, 0, 4, 2),
        Rect::new(0, 0, 3, 1),
    ] {
        let mut buf = Buffer::empty(area);
        pictures.render(PaneId::Main, area, &mut buf);
        assert_eq!(buf, Buffer::empty(area), "{area:?}");
    }
    // Another pane has no picture.
    let area = Rect::new(0, 0, 4, 1);
    let mut buf = Buffer::empty(area);
    pictures.render(PaneId::StudioScope, area, &mut buf);
    assert_eq!(buf, Buffer::empty(area));
}

#[test]
fn three_slow_flushes_turn_pictures_off() {
    let slow = Duration::from_millis(41);
    let fast = Duration::from_millis(5);
    let mut pictures = kitty();
    pictures.flushed(slow, true);
    pictures.flushed(slow, true);
    pictures.flushed(fast, true);
    pictures.flushed(slow, true);
    pictures.flushed(slow, true);
    assert!(
        pictures.enabled(),
        "two slow, a fast one, two slow is not three in a row"
    );
    assert_eq!(pictures.why_off(), None);
    // A slow flush that carried no picture is not the pictures' doing.
    pictures.flushed(slow, false);
    assert!(pictures.enabled());
    pictures.flushed(slow, true);
    assert!(!pictures.enabled());
    assert_eq!(
        pictures.why_off(),
        Some("text: the terminal is slow to take pictures")
    );
    assert!(!pictures.due(PaneId::Main, Instant::now()));
}

#[tokio::test]
async fn pictures_off_hide_the_last_picture() {
    let mut pictures = kitty();
    pictures.submit(PaneId::Main, canvas(), CELLS, Instant::now());
    pictures.settled().await;
    assert!(pictures.picture(PaneId::Main).is_some());
    for _ in 0..3 {
        pictures.flushed(Duration::from_millis(41), true);
    }
    assert!(pictures.picture(PaneId::Main).is_none());
    let area = Rect::new(0, 0, 4, 1);
    let mut buf = Buffer::empty(area);
    pictures.render(PaneId::Main, area, &mut buf);
    assert_eq!(buf, Buffer::empty(area));
}

#[test]
fn a_flush_of_exactly_40_ms_is_not_slow() {
    let mut pictures = kitty();
    for _ in 0..3 {
        pictures.flushed(Duration::from_millis(40), true);
    }
    assert!(pictures.enabled());
    assert_eq!(pictures.why_off(), None);
}

/// What `render` draws into a buffer of `area`, as the frame's buffer `settle_frame` is told of.
fn drawn(pictures: &Pictures, pane: PaneId, area: Rect) -> Buffer {
    let mut buf = Buffer::empty(area);
    assert!(pictures.render(pane, area, &mut buf));
    buf
}

#[tokio::test]
async fn a_flush_carries_a_picture_once() {
    let mut pictures = kitty();
    let area = Rect::new(0, 0, CELLS.width, CELLS.height);
    pictures.submit(PaneId::Main, canvas(), CELLS, Instant::now());
    pictures.settled().await;
    // Nothing was drawn yet.
    assert!(!pictures.settle_frame(&Buffer::empty(area)));
    // The first frame that draws the picture holds its transmission; the placeholders of the
    // frames after it are not a new picture.
    let first = drawn(&pictures, PaneId::Main, area);
    assert!(pictures.settle_frame(&first));
    let again = drawn(&pictures, PaneId::Main, area);
    assert!(!pictures.settle_frame(&again));
    // A picture that replaces it is carried once more.
    pictures.submit(
        PaneId::Main,
        canvas(),
        CELLS,
        Instant::now() + Duration::from_secs(1),
    );
    pictures.settled().await;
    let next = drawn(&pictures, PaneId::Main, area);
    assert!(pictures.settle_frame(&next));
}

#[tokio::test]
async fn a_lost_transmission_drops_the_picture() {
    let mut pictures = kitty();
    let area = Rect::new(0, 0, CELLS.width, CELLS.height);
    pictures.submit(PaneId::Main, canvas(), CELLS, Instant::now());
    pictures.settled().await;
    // Something drew over the first cell after the picture did: the frame does not hold the
    // transmission, and the picture, which is sent once, can never show.
    let mut buf = drawn(&pictures, PaneId::Main, area);
    buf.cell_mut((0, 0)).expect("cell").set_symbol("x");
    assert!(!pictures.settle_frame(&buf));
    assert!(!pictures.ready(PaneId::Main, area));
}

#[tokio::test]
async fn a_new_key_drops_the_pictures_and_the_encodes_in_flight() {
    let mut pictures = kitty();
    let area = Rect::new(0, 0, CELLS.width, CELLS.height);
    let now = Instant::now();
    pictures.submit(PaneId::Main, canvas(), CELLS, now);
    pictures.settled().await;
    assert!(pictures.ready(PaneId::Main, area));
    pictures.set_key(0);
    assert!(
        pictures.ready(PaneId::Main, area),
        "the same key keeps them"
    );
    pictures.set_key(7);
    assert_eq!(pictures.key(), 7);
    assert!(!pictures.ready(PaneId::Main, area));
    // An encode begun under the old key lands under the new one and is not taken.
    pictures.submit(PaneId::Main, canvas(), CELLS, now + Duration::from_secs(1));
    pictures.set_key(8);
    pictures.settled().await;
    assert!(!pictures.ready(PaneId::Main, area));
    assert!(pictures.due(PaneId::Main, now + Duration::from_secs(2)));
}
