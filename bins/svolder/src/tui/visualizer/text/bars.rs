// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The text Bars mode: 26 segmented bars.

use ratatui::buffer::Buffer;
use ratatui::layout::Rect;
use ratatui::style::{Color, Style};

use crate::tui::theme::Role;
use crate::tui::visualizer::palette::{Depth, VisPalette};
use crate::tui::visualizer::signal::{BARS, Signal, bar_centre_hz};

/// The most segments a bar has.
const MAX_SEGMENTS: usize = 30;

/// The narrowest a bar's column pitch gets: two columns of bar and one of gap.
const MIN_PITCH: usize = 3;

/// The rows under the segments: the floor and the Hz labels.
pub const FOOTER_ROWS: usize = 2;

/// The segment rows of a pane `rows` tall: where the topmost starts (rows blank above it) and how
/// many there are, or `None` when the pane has no room for a segment above the footer. The block
/// of segments, floor and Hz rows is centred, the odd spare row above.
pub fn segment_rows(rows: usize) -> Option<(usize, usize)> {
    let segs = rows.saturating_sub(FOOTER_ROWS).min(MAX_SEGMENTS);
    if segs == 0 {
        return None;
    }
    let spare = rows - FOOTER_ROWS - segs;
    Some((spare - spare / 2, segs))
}

/// The Hz labels and where they sit.
const LABELS: [(&str, f32); 6] = [
    ("31", 31.0),
    ("125", 125.0),
    ("500", 500.0),
    ("2k", 2_000.0),
    ("8k", 8_000.0),
    ("16k", 16_000.0),
];

/// Draw the bars into `area`: [`BARS`] bars of lit and ghost segments with a held peak line,
/// centred, a floor row and a row of Hz labels under them; the whole block is centred vertically
/// and the spare rows stay blank, the odd one above.
pub fn draw(buf: &mut Buffer, area: Rect, signal: &Signal, pal: &VisPalette) {
    let rows = usize::from(area.height);
    let Some((top, segs)) = segment_rows(rows) else {
        return;
    };
    if area.width == 0 {
        return;
    }
    let cols = usize::from(area.width);
    let pitch = (cols / BARS).max(MIN_PITCH);
    let width = pitch - 1;
    let left = cols.saturating_sub(BARS * pitch) / 2;
    let bars = signal.bars();

    for (i, bar) in bars.iter().enumerate() {
        let x0 = left + i * pitch;
        let lit = (f64::from(bar.level) * segs as f64).round() as usize;
        let peak = ((f64::from(bar.peak) * segs as f64).round() as usize).min(segs - 1);
        for seg in 0..segs {
            let on = seg < lit;
            let is_peak = !on && seg == peak && peak > 0;
            let (glyph, style) = match (on, is_peak) {
                (true, _) => ('▃', Some(lit_style(pal, seg, segs))),
                (false, true) => ('▁', Some(role_ink(pal, Role::Text, pal.text()))),
                (false, false) => ('▃', ghost_style(pal, seg, segs)),
            };
            let Some(style) = style else { continue };
            let y = area.y + (top + segs - 1 - seg) as u16;
            for dx in 0..width {
                put(buf, area, x0 + dx, y, glyph, style);
            }
        }
    }

    let dim = dim_style(pal);
    let floor_y = area.y + (top + segs) as u16;
    for x in 0..cols {
        put(buf, area, x, floor_y, '─', dim);
    }
    let hz_y = floor_y + 1;
    for (text, hz) in LABELS {
        let x = left + nearest_bar(hz) * pitch;
        for (j, ch) in text.chars().enumerate() {
            put(buf, area, x + j, hz_y, ch, dim);
        }
    }
}

/// The bar whose centre is nearest `hz`, on the log axis.
fn nearest_bar(hz: f32) -> usize {
    (0..BARS)
        .min_by(|a, b| {
            let d = |i: usize| (bar_centre_hz(i) / hz).ln().abs();
            d(*a).total_cmp(&d(*b))
        })
        .unwrap_or(0)
}

/// The style of a lit segment: its colour at colour depths, its theme role at 16 colours and in
/// monochrome.
fn lit_style(pal: &VisPalette, seg: usize, count: usize) -> Style {
    match pal.depth() {
        Depth::Full | Depth::Cube => with_fg(pal.colour(pal.bar_segment(seg, count))),
        Depth::Ansi16 | Depth::Mono => pal.role_style(pal.role_for_segment(seg, count)),
    }
}

/// The style of an unlit segment, or `None` where ghosts are not drawn (monochrome).
fn ghost_style(pal: &VisPalette, seg: usize, count: usize) -> Option<Style> {
    match pal.depth() {
        Depth::Full | Depth::Cube => Some(with_fg(pal.ghost_colour(seg, count))),
        Depth::Ansi16 => Some(pal.role_style(Role::Faint)),
        Depth::Mono => None,
    }
}

fn dim_style(pal: &VisPalette) -> Style {
    role_ink(pal, Role::Dim, pal.dim())
}

/// `rgb` as a foreground at colour depths, the theme's `role` at 16 colours and in monochrome.
fn role_ink(pal: &VisPalette, role: Role, rgb: crate::tui::theme::Rgb) -> Style {
    match pal.depth() {
        Depth::Ansi16 | Depth::Mono => pal.role_style(role),
        _ => with_fg(pal.colour(rgb)),
    }
}

fn with_fg(colour: Option<Color>) -> Style {
    match colour {
        Some(c) => Style::default().fg(c),
        None => Style::default(),
    }
}

/// Write `ch` at column `x` and row `y` (relative to `area`'s origin for x, absolute for y)
/// when it falls inside `area`.
fn put(buf: &mut Buffer, area: Rect, x: usize, y: u16, ch: char, style: Style) {
    if x >= usize::from(area.width) || y >= area.y + area.height {
        return;
    }
    let cell = &mut buf[(area.x + x as u16, y)];
    cell.set_char(ch).set_style(style);
}
