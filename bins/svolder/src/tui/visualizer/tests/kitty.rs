// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The tests of the kitty transmission and placeholders.

use std::io::Read as _;

use base64::Engine as _;
use ratatui::buffer::Buffer;
use ratatui::layout::{Rect, Size};
use ratatui::style::Color;

use crate::tui::visualizer::kitty::Picture;
use crate::tui::visualizer::raster::Canvas;

const PLACEHOLDER: char = '\u{10EEEE}';

/// The row/column diacritics 0, 1 and 2 of the kitty spec's table.
const D0: char = '\u{305}';
const D1: char = '\u{30D}';
const D2: char = '\u{30E}';

/// A canvas whose bytes tell their position, so a payload that is not the canvas shows.
fn canvas(w: u32, h: u32) -> Canvas {
    let mut canvas = Canvas::new(w, h, (9, 9, 9));
    for y in 0..h {
        canvas.fill_row(y, |x| ((x * 7 % 256) as u8, (y * 11 % 256) as u8, 40));
    }
    canvas
}

fn raw(canvas: Canvas) -> Vec<u8> {
    canvas.into_image().into_rgba8().into_raw()
}

/// What the first cell of the picture drawn over `area` holds, transmission included.
fn first_cell(picture: &Picture, area: Rect) -> String {
    let mut buf = Buffer::empty(area);
    picture.render(area, &mut buf);
    buf.cell((area.x, area.y))
        .expect("cell")
        .symbol()
        .to_string()
}

/// The transmission a picture writes: what the first cell holds before its placeholder.
fn transmission(picture: &Picture, cells: Size) -> String {
    let symbol = first_cell(picture, Rect::new(0, 0, cells.width, cells.height));
    let end = symbol.find(PLACEHOLDER).expect("a placeholder");
    symbol[..end].to_string()
}

/// The escapes of a plain transmission as (control keys, payload).
fn chunks(sent: &str) -> Vec<(String, String)> {
    sent.split("\x1b\\")
        .filter(|part| !part.is_empty())
        .map(|part| {
            let body = part.strip_prefix("\x1b_G").expect("an APC graphics escape");
            let (control, payload) = body.split_once(';').expect("a payload");
            (control.to_string(), payload.to_string())
        })
        .collect()
}

fn payload(chunks: &[(String, String)]) -> Vec<u8> {
    let joined: String = chunks.iter().map(|(_, payload)| payload.as_str()).collect();
    base64::engine::general_purpose::STANDARD
        .decode(joined)
        .expect("base64")
}

#[test]
fn header_and_chunks_of_a_plain_transmission() {
    let cells = Size::new(4, 2);
    let image = canvas(100, 50);
    let bytes = raw(image.copy());
    let picture = Picture::new(image, cells, 0x00A7_5601, false, false);
    let parts = chunks(&transmission(&picture, cells));
    // 20000 bytes of pixels is 26668 base64 characters: six full chunks and a short one.
    assert_eq!(parts.len(), 7);
    assert_eq!(
        parts[0].0,
        "a=T,U=1,i=10966529,p=1,c=4,r=2,f=32,t=d,s=100,v=50,q=2,m=1"
    );
    for (control, payload) in &parts[1..6] {
        assert_eq!(control, "q=2,m=1");
        assert_eq!(payload.len(), 4096);
    }
    assert_eq!(parts[0].1.len(), 4096);
    assert_eq!(parts[6].0, "q=2,m=0");
    assert_eq!(parts[6].1.len(), 26668 - 6 * 4096);
    assert_eq!(payload(&parts), bytes);
}

#[test]
fn one_chunk_when_it_fits() {
    let cells = Size::new(1, 1);
    let picture = Picture::new(canvas(8, 8), cells, 0x00A7_5600, false, false);
    let parts = chunks(&transmission(&picture, cells));
    assert_eq!(parts.len(), 1);
    assert!(parts[0].0.ends_with("q=2,m=0"), "{}", parts[0].0);
}

#[test]
fn compressed_payload_inflates_to_the_canvas_at_level_2() {
    let cells = Size::new(4, 2);
    let image = canvas(100, 50);
    let bytes = raw(image.copy());
    let picture = Picture::new(image, cells, 0x00A7_5601, false, true);
    let parts = chunks(&transmission(&picture, cells));
    assert!(
        parts[0]
            .0
            .starts_with("a=T,U=1,i=10966529,p=1,c=4,r=2,f=32,t=d,s=100,v=50,q=2,o=z,m="),
        "{}",
        parts[0].0
    );
    let stream = payload(&parts);
    // The zlib header names the level: 0x5e is levels 2 to 5. Level 1 (0x01) is the stream
    // Ghostty 1.3.0-dev crashes inflating.
    assert_eq!(stream[..2], [0x78, 0x5e]);
    let mut inflated = Vec::new();
    flate2::read::ZlibDecoder::new(stream.as_slice())
        .read_to_end(&mut inflated)
        .expect("a zlib stream");
    assert_eq!(inflated, bytes);
}

#[test]
fn compressed_stream_is_chunked_too() {
    // Noise does not compress: the stream is several chunks, the flags still chain.
    let mut image = Canvas::new(120, 60, (0, 0, 0));
    for y in 0..60u32 {
        image.fill_row(y, |x| {
            let h = (y * 120 + x).wrapping_mul(2_654_435_761);
            ((h >> 8) as u8, (h >> 16) as u8, (h >> 24) as u8)
        });
    }
    let cells = Size::new(2, 2);
    let picture = Picture::new(image, cells, 0x00A7_5600, false, true);
    let parts = chunks(&transmission(&picture, cells));
    assert!(parts.len() > 2);
    let last = parts.len() - 1;
    for (i, (control, payload)) in parts.iter().enumerate() {
        assert!(
            control.ends_with(if i == last { "m=0" } else { "m=1" }),
            "{control}"
        );
        assert!(payload.len() <= 4096);
    }
}

#[test]
fn placeholders_carry_row_column_and_id() {
    // The id's high byte is the third diacritic, its low 24 bits the foreground.
    let id = 0x01A7_5602;
    let cells = Size::new(3, 2);
    let picture = Picture::new(canvas(30, 20), cells, id, false, false);
    let area = Rect::new(2, 1, 3, 2);
    let mut buf = Buffer::empty(Rect::new(0, 0, 8, 5));
    picture.render(area, &mut buf);
    let first = buf[(2, 1)].symbol();
    let (sent, placeholder) = first.split_at(first.find(PLACEHOLDER).expect("a placeholder"));
    assert!(sent.starts_with("\x1b_Ga=T,U=1,i=27743746,"), "{sent:.40}");
    assert_eq!(placeholder, format!("{PLACEHOLDER}{D0}{D0}{D1}"));
    assert_eq!(buf[(3, 1)].symbol(), PLACEHOLDER.to_string());
    assert_eq!(buf[(4, 1)].symbol(), PLACEHOLDER.to_string());
    assert_eq!(buf[(2, 2)].symbol(), format!("{PLACEHOLDER}{D1}{D0}{D1}"));
    assert_eq!(buf[(3, 2)].symbol(), PLACEHOLDER.to_string());
    for (x, y) in [(2, 1), (3, 1), (4, 1), (2, 2), (3, 2), (4, 2)] {
        assert_eq!(buf[(x, y)].fg, Color::Rgb(0xA7, 0x56, 0x02), "{x},{y}");
    }
    // Nothing outside the area.
    assert_eq!(buf[(1, 1)].symbol(), " ");
    assert_eq!(buf[(2, 3)].symbol(), " ");
    // Row 2 and column 2 take the table's third entry.
    let tall = Picture::new(canvas(30, 30), Size::new(3, 3), 0x00A7_5600, false, false);
    let mut buf = Buffer::empty(Rect::new(0, 0, 3, 3));
    tall.render(Rect::new(0, 0, 3, 3), &mut buf);
    assert!(
        buf[(0, 2)]
            .symbol()
            .ends_with(&format!("{PLACEHOLDER}{D2}{D0}{D0}"))
    );
}

#[test]
fn every_placeholder_names_the_one_placement_the_transmission_makes() {
    // A transmission without `p=` adds one more virtual placement on each re-send in a terminal
    // that keeps the old ones (Ghostty 1.3.0), and a placeholder without a placement id shows
    // any of them: a picture drawn at another mode's size. With `p=1` a re-send replaces the
    // placement (kitty graphics protocol: "If you send two placements with the same image id
    // and placement id the second one will replace the first"), and the placeholders' underline
    // colour names it.
    let cells = Size::new(3, 2);
    let picture = Picture::new(canvas(30, 20), cells, 0x00A7_5600, false, true);
    let area = Rect::new(1, 1, 3, 2);
    let mut buf = Buffer::empty(Rect::new(0, 0, 6, 4));
    picture.render(area, &mut buf);
    let first = buf[(1, 1)].symbol();
    let sent = &first[..first.find(PLACEHOLDER).expect("a placeholder")];
    assert!(
        sent.starts_with("\x1b_Ga=T,U=1,i=10966528,p=1,"),
        "{sent:.40}"
    );
    for y in 1..3 {
        for x in 1..4 {
            assert_eq!(buf[(x, y)].underline_color, Color::Rgb(0, 0, 1), "{x},{y}");
        }
    }
    // A cell outside the picture keeps no placement id.
    assert_eq!(buf[(0, 1)].underline_color, Color::Reset);
}

#[test]
fn the_transmission_is_written_once() {
    let cells = Size::new(2, 1);
    let picture = Picture::new(canvas(20, 10), cells, 0x00A7_5600, false, false);
    let area = Rect::new(0, 0, 2, 1);
    assert!(first_cell(&picture, area).contains("a=T,U=1,i="));
    assert!(!first_cell(&picture, area).contains("a=T"));
}

#[test]
fn render_never_draws_past_the_picture_cells() {
    let cells = Size::new(2, 1);
    let picture = Picture::new(canvas(20, 10), cells, 0x00A7_5600, false, false);
    let mut buf = Buffer::empty(Rect::new(0, 0, 4, 3));
    picture.render(Rect::new(0, 0, 4, 3), &mut buf);
    assert_eq!(buf[(2, 0)].symbol(), " ");
    assert_eq!(buf[(0, 1)].symbol(), " ");
}

#[test]
fn tmux_wraps_every_escape() {
    let cells = Size::new(4, 2);
    let image = canvas(100, 50);
    let bytes = raw(image.copy());
    let picture = Picture::new(image, cells, 0x00A7_5601, true, false);
    let sent = transmission(&picture, cells);
    let parts: Vec<&str> = sent.split("\x1b\\\x1b\\").collect();
    // Each escape is `ESC P tmux; ESC ESC _G … ESC ESC \ ESC \`: the split on the closing pair
    // leaves the opening on every part but the empty tail.
    assert_eq!(parts.len(), 8, "{sent:.200}");
    assert_eq!(parts[7], "");
    let mut plain = String::new();
    for part in &parts[..7] {
        let body = part
            .strip_prefix("\x1bPtmux;\x1b\x1b_G")
            .unwrap_or_else(|| panic!("{part:.60}"));
        let body = body.strip_suffix("\x1b").unwrap_or(body);
        plain.push_str("\x1b_G");
        plain.push_str(body);
        plain.push_str("\x1b\\");
    }
    let unwrapped = chunks(&plain);
    assert_eq!(payload(&unwrapped), bytes);
    assert!(unwrapped[0].0.starts_with("a=T,U=1,i="));
    assert_eq!(unwrapped[6].0, "q=2,m=0");
}
