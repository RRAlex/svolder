// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The tests of the text Bars and Waterfall modes.

use std::time::Instant;

use ratatui::buffer::Buffer;
use ratatui::layout::Rect;
use ratatui::style::{Color, Modifier};
use svolder_host::Frame;
use svolder_host::analysis::{BANDS, WAVE_LEN};
use svolder_ipc::{ColorDepth, TuiConfig};

use crate::tui::theme::{Role, Theme};
use crate::tui::visualizer::palette::VisPalette;
use crate::tui::visualizer::signal::{BARS, Signal};
use crate::tui::visualizer::text::{bars, waterfall};

fn palette(name: &str, depth: ColorDepth, mono: bool) -> VisPalette {
    let config = TuiConfig {
        palette: name.into(),
        ..TuiConfig::default()
    };
    VisPalette::of(&Theme::from_config(&config, mono, depth))
}

fn full(name: &str) -> VisPalette {
    palette(name, ColorDepth::TrueColor, false)
}

fn frame(byte: u8, capture_ms: u64) -> Frame {
    Frame {
        capture_ms,
        left: [byte; BANDS],
        right: [byte; BANDS],
        levels: [0; 4],
        beat: false,
        bpm: None,
        phase: 0,
        wave: [0; WAVE_LEN],
    }
}

/// A signal whose bars all stand at `byte / 255`.
fn signal_at(byte: u8) -> Signal {
    let mut signal = Signal::new();
    signal.fold(&frame(byte, 0), false, Instant::now());
    signal
}

fn rect(w: u16, h: u16) -> Rect {
    Rect::new(0, 0, w, h)
}

fn draw_bars(signal: &Signal, pal: &VisPalette, w: u16, h: u16) -> Buffer {
    let mut buf = Buffer::empty(rect(w, h));
    bars::draw(&mut buf, rect(w, h), signal, pal);
    buf
}

fn row_text(buf: &Buffer, y: u16) -> String {
    (0..buf.area.width)
        .map(|x| buf[(x, y)].symbol().to_string())
        .collect()
}

fn rgb((r, g, b): (u8, u8, u8)) -> Color {
    Color::Rgb(r, g, b)
}

#[test]
fn bars_26_at_80_cols_pitch_3() {
    // 78x17: 15 segment rows, the floor, the Hz row.
    let buf = draw_bars(&signal_at(255), &full("amber"), 78, 17);
    let bottom = row_text(&buf, 14);
    assert_eq!(bottom, "▃▃ ".repeat(BARS));
    for i in 0..BARS as u16 {
        assert_eq!(buf[(i * 3, 14)].symbol(), "▃");
        assert_eq!(buf[(i * 3 + 1, 14)].symbol(), "▃");
        assert_eq!(buf[(i * 3 + 2, 14)].symbol(), " ", "gap after bar {i}");
    }
    assert_eq!(row_text(&buf, 15), "─".repeat(78));
}

#[test]
fn bars_amber_classic_colours() {
    let pal = full("amber");
    let buf = draw_bars(&signal_at(255), &pal, 78, 17);
    assert_eq!(buf[(0, 14)].fg, rgb((0x3f, 0x8a, 0x4e)), "bottom is green");
    assert_eq!(buf[(0, 0)].fg, rgb((0xb4, 0x4a, 0x3c)), "top is red");
    // the colour climbs the classic stops, not the preset ramp
    assert_eq!(buf[(0, 14 - 9)].fg, rgb(pal.bar_segment(9, 15)));
    assert_ne!(buf[(0, 14 - 9)].fg, buf[(0, 14)].fg);

    // unlit segments are the ghost colour
    let quiet = draw_bars(&signal_at(0), &pal, 78, 17);
    for seg in 0..15usize {
        let cell = &quiet[(0, 14 - seg as u16)];
        assert_eq!(cell.symbol(), "▃");
        assert_eq!(Some(cell.fg), pal.ghost_colour(seg, 15), "ghost {seg}");
    }
}

#[test]
fn bars_neon_top_two_alert() {
    let pal = full("neon");
    let buf = draw_bars(&signal_at(255), &pal, 78, 17);
    let alert = rgb(pal.alert());
    assert_eq!(buf[(0, 0)].fg, alert);
    assert_eq!(buf[(0, 1)].fg, alert);
    assert_ne!(buf[(0, 2)].fg, alert);
    assert_eq!(buf[(0, 2)].fg, rgb(pal.bar_segment(12, 15)));
    assert_eq!(buf[(0, 14)].fg, rgb(pal.bar_segment(0, 15)));
}

#[test]
fn bars_peak_line_above_lit() {
    let pal = full("amber");
    let mut signal = Signal::new();
    let now = Instant::now();
    signal.fold(&frame(255, 0), false, now);
    // a quieter frame: the bar falls to a quarter, its peak holds at the top
    signal.fold(&frame(64, 10), false, now);
    let buf = draw_bars(&signal, &pal, 78, 17);
    let lit = (64.0f64 / 255.0 * 15.0).round() as u16;
    assert_eq!(buf[(0, 14 - (lit - 1))].symbol(), "▃", "top lit segment");
    assert_eq!(buf[(0, 14 - lit)].symbol(), "▃", "ghost just above");
    assert_ne!(buf[(0, 14 - lit)].fg, buf[(0, 14 - (lit - 1))].fg);
    assert_eq!(buf[(0, 0)].symbol(), "▁", "peak on the top row");
    assert_eq!(buf[(1, 0)].symbol(), "▁");
    assert_eq!(buf[(0, 0)].fg, rgb(pal.text()));
}

#[test]
fn bars_wide_tier_pitch_and_30_segment_cap() {
    // 118x39: pitch 4, bar width 3, block 104 wide centred at 7, 30 segments; 7 spare rows, the
    // odd one above: 4 blank rows, the segments on rows 4..34, the floor on 34, the Hz row on 35,
    // 3 blank rows.
    let buf = draw_bars(&signal_at(255), &full("amber"), 118, 39);
    for y in (0..4).chain(36..39) {
        assert!(row_text(&buf, y).trim().is_empty(), "spare row {y}");
    }
    assert_eq!(buf[(7, 4)].symbol(), "▃");
    assert_eq!(buf[(9, 4)].symbol(), "▃");
    assert_eq!(buf[(10, 4)].symbol(), " ");
    assert_eq!(buf[(6, 4)].symbol(), " ");
    assert_eq!(
        buf[(7 + 25 * 4 + 2, 33)].symbol(),
        "▃",
        "last bar's right edge"
    );
    assert_eq!(buf[(7 + 25 * 4 + 3, 33)].symbol(), " ");
    assert_eq!(row_text(&buf, 34), "─".repeat(118));
    assert!(row_text(&buf, 35).contains("125"));
    // a taller terminal gives the same 30 segments, centred
    let tall = draw_bars(&signal_at(255), &full("amber"), 120, 60);
    // 60 rows: 28 spare, 14 above: segments 14..44, floor 44, Hz 45
    assert!(row_text(&tall, 13).trim().is_empty());
    assert_eq!(tall[(8, 14)].symbol(), "▃");
    assert_eq!(tall[(8, 43)].symbol(), "▃");
    assert!(row_text(&tall, 44).starts_with('─'));
    assert!(row_text(&tall, 45).contains("125"));
    assert!(row_text(&tall, 46).trim().is_empty());
    assert!(row_text(&tall, 59).trim().is_empty());
}

#[test]
fn bars_without_spare_rows_do_not_move() {
    // 80x24 pane interior 78x19 is not tall enough for 30 segments: 17 segments, floor 17, Hz 18.
    let buf = draw_bars(&signal_at(255), &full("amber"), 78, 19);
    assert_eq!(buf[(1, 0)].symbol(), "▃");
    assert_eq!(row_text(&buf, 17), "─".repeat(78));
    assert!(row_text(&buf, 18).contains("125"));
}

#[test]
fn bars_hz_labels() {
    let buf = draw_bars(&signal_at(0), &full("amber"), 78, 17);
    let hz = row_text(&buf, 16);
    let at = |label: &str| {
        hz.find(label)
            .unwrap_or_else(|| panic!("{label} in {hz:?}"))
    };
    let labels = ["31", "125", "500", "2k", "8k", "16k"];
    let starts = labels.map(at);
    assert_eq!(starts, [0, 18, 33, 51, 66, 75], "{hz:?}");

    // 118 columns: pitch 4, the block centred at column 7
    let wide = row_text(&draw_bars(&signal_at(0), &full("amber"), 118, 17), 16);
    let wide_starts = labels.map(|l| wide.find(l).unwrap_or_else(|| panic!("{l} in {wide:?}")));
    assert_eq!(wide_starts, [7, 31, 51, 75, 95, 107], "{wide:?}");
}

#[test]
fn waterfall_newest_on_top_half_cell() {
    let pal = full("amber");
    let mut signal = Signal::new();
    let now = Instant::now();
    // each frame is a step: quiet, quiet, loud, quiet (a whole number of pairs)
    for (i, byte) in [0u8, 0, 255, 0].into_iter().enumerate() {
        signal.fold(&frame(byte, i as u64 * 10), false, now);
    }
    let area = rect(20, 4);
    let mut buf = Buffer::empty(area);
    waterfall::draw(&mut buf, area, &signal, &pal);
    // steps newest first: silent, loud, silent, silent
    let top = &buf[(3, 0)];
    assert_eq!(top.symbol(), "▀");
    assert_eq!(top.fg, rgb(pal.heat(0.0)), "newest step is the upper half");
    assert_eq!(top.bg, rgb(pal.heat(1.0)), "the older one the lower half");
    let second = &buf[(3, 1)];
    assert_eq!(second.fg, rgb(pal.heat(0.0)));
    assert_eq!(second.bg, rgb(pal.heat(0.0)));
}

#[test]
fn waterfall_at_16_colours_uses_shades() {
    let pal = palette("amber", ColorDepth::Ansi16, false);
    let mut signal = Signal::new();
    let now = Instant::now();
    for (i, byte) in [255u8, 0].into_iter().enumerate() {
        signal.fold(&frame(byte, i as u64 * 10), false, now);
    }
    let area = rect(10, 3);
    let mut buf = Buffer::empty(area);
    waterfall::draw(&mut buf, area, &signal, &pal);
    // newest step quiet, older loud: the larger of the two draws
    assert_eq!(buf[(2, 0)].symbol(), "█");
    assert_eq!(buf[(2, 0)].fg, Color::Yellow, "amber's 16-colour accent");
    assert_eq!(buf[(2, 1)].symbol(), " ", "no step there");
    for (name, accent) in [("neon", Color::LightMagenta), ("red", Color::Red)] {
        let pal = palette(name, ColorDepth::Ansi16, false);
        let mut buf = Buffer::empty(area);
        waterfall::draw(&mut buf, area, &signal, &pal);
        assert_eq!(buf[(2, 0)].fg, accent, "{name} accent");
        assert_eq!(buf[(2, 0)].fg, pal.accent_ansi16());
    }
    let mono = palette("amber", ColorDepth::TrueColor, true);
    let mut buf = Buffer::empty(area);
    waterfall::draw(&mut buf, area, &signal, &mono);
    assert_eq!(buf[(2, 0)].symbol(), "█");
    assert_eq!(buf[(2, 0)].fg, Color::Reset);
}

#[test]
fn stale_signal_draws_at_rest() {
    let pal = full("amber");
    let mut signal = signal_at(255);
    signal.clear();
    let buf = draw_bars(&signal, &pal, 78, 17);
    for seg in 0..15usize {
        let cell = &buf[(0, 14 - seg as u16)];
        assert_eq!(cell.symbol(), "▃");
        assert_eq!(Some(cell.fg), pal.ghost_colour(seg, 15), "ghost {seg}");
    }
    assert!(!row_text(&buf, 0).contains('▁'), "no peak at rest");

    let area = rect(10, 3);
    let mut wf = Buffer::empty(area);
    waterfall::draw(&mut wf, area, &signal, &pal);
    for y in 0..3 {
        assert_eq!(wf[(4, y)].fg, rgb(pal.heat(0.0)));
        assert_eq!(wf[(4, y)].bg, rgb(pal.heat(0.0)));
    }

    // 16 colours: roles, ghosts faint; monochrome: ghosts blank, lit by glyph only
    let sixteen = palette("amber", ColorDepth::Ansi16, false);
    let lit = draw_bars(&signal_at(255), &sixteen, 78, 17);
    assert_eq!(lit[(0, 14)].fg, Color::Green);
    assert_eq!(lit[(0, 0)].fg, Color::Red);
    let rest = draw_bars(&signal, &sixteen, 78, 17);
    assert_eq!(rest[(0, 14)].fg, Color::DarkGray);
    let dim = sixteen.role_style(Role::Dim);
    for y in [15, 16] {
        assert_eq!(rest[(0, y)].fg, dim.fg.unwrap_or(Color::Reset), "row {y}");
        assert!(rest[(0, y)].modifier.contains(dim.add_modifier), "row {y}");
    }
    let mono = palette("amber", ColorDepth::TrueColor, true);
    let rest = draw_bars(&signal, &mono, 78, 17);
    assert_eq!(rest[(0, 14)].symbol(), " ");
    let lit = draw_bars(&signal_at(255), &mono, 78, 17);
    assert_eq!(lit[(0, 14)].symbol(), "▃");
    assert_eq!(lit[(0, 14)].fg, Color::Reset);
    assert!(rest[(0, 15)].modifier.contains(Modifier::DIM));
}
