// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The text Scope mode: the two traces large, in braille.

use ratatui::buffer::Buffer;
use ratatui::layout::Rect;
use ratatui::style::Style;

use crate::tui::theme::{Rgb, Role};
use crate::tui::visualizer::dots::Dots;
use crate::tui::visualizer::palette::{Depth, VisPalette};
use crate::tui::visualizer::signal::Signal;

/// The message drawn where the wave is missing.
pub const NEEDS_WAVE: &str = "needs svolderd 0.42.0";

/// How much of half a trace's height its full-scale swing takes.
const SWING: f32 = 15.0 / 17.0;

/// `rgb` as a foreground style; at 16 colours and in monochrome the theme's style for `role`
/// stands in.
pub fn ink(pal: &VisPalette, rgb: Rgb, role: Role) -> Style {
    match pal.colour(rgb) {
        Some(colour) => Style::default().fg(colour),
        None => pal.role_style(role),
    }
}

/// The TUI's accent as a foreground style: the DAC accent at 256 and true colour, the theme's
/// accent slot at 16 colours, none in monochrome.
pub fn accent_ink(pal: &VisPalette) -> Style {
    match (pal.colour(pal.left()), pal.depth()) {
        (Some(colour), _) => Style::default().fg(colour),
        (None, Depth::Ansi16) => Style::default().fg(pal.accent_ansi16()),
        (None, _) => Style::default(),
    }
}

/// The style of a channel's trace: the left takes the accent, the right the DAC and
/// preamplifier colours at 256 and true colour and the text role below that.
pub fn trace_ink(pal: &VisPalette, right: bool) -> Style {
    match right {
        true => ink(pal, pal.right(), Role::Text),
        false => accent_ink(pal),
    }
}

/// Draw the two traces in `area`: the left channel in the top half, the right in the bottom
/// half, an odd row left blank between them. Without a wave the area says so instead; when
/// the palette has no colour, an `L` and an `R` open the halves.
pub fn draw(buf: &mut Buffer, area: Rect, signal: &Signal, pal: &VisPalette) {
    if !signal.has_wave() {
        needs_wave(buf, area, pal);
        return;
    }
    let half = area.height / 2;
    if half == 0 || area.width == 0 {
        return;
    }
    let top = Rect::new(area.x, area.y, area.width, half);
    let bottom = Rect::new(area.x, area.y + area.height - half, area.width, half);
    trace(buf, top, signal.scope(0), trace_ink(pal, false));
    trace(buf, bottom, signal.scope(1), trace_ink(pal, true));
    if pal.colour(pal.left()).is_none() {
        buf[(top.x, top.y)].set_symbol("L");
        buf[(bottom.x, bottom.y)].set_symbol("R");
    }
}

/// Draw `samples` (-1..1) as one joined braille line in `style` across `area`, centred on its
/// middle row.
pub fn trace(buf: &mut Buffer, area: Rect, samples: &[f32], style: Style) {
    if area.is_empty() || samples.len() < 2 {
        return;
    }
    let mut dots = Dots::new(area.width, area.height);
    let (width, height) = dots.size_dots();
    let centre = height as f32 / 2.0;
    let amp = centre * SWING;
    let span = (width - 1) as f32 / (samples.len() - 1) as f32;
    let mut prev: Option<(f32, f32)> = None;
    for (i, v) in samples.iter().enumerate() {
        let point = (i as f32 * span, centre - v.clamp(-1.0, 1.0) * amp);
        if let Some((px, py)) = prev {
            dots.line(px, py, point.0, point.1);
        }
        prev = Some(point);
    }
    for row in 0..area.height {
        for col in 0..area.width {
            if dots.lit(col, row) {
                let cell = &mut buf[(area.x + col, area.y + row)];
                cell.set_char(dots.glyph(col, row));
                cell.set_style(style);
            }
        }
    }
}

/// Write [`NEEDS_WAVE`] in dim ink, centred in `area`.
pub fn needs_wave(buf: &mut Buffer, area: Rect, pal: &VisPalette) {
    if area.is_empty() {
        return;
    }
    let len = NEEDS_WAVE.chars().count() as u16;
    let x = area.x + area.width.saturating_sub(len) / 2;
    let y = area.y + area.height / 2;
    let room = area.right().saturating_sub(x) as usize;
    let text: String = NEEDS_WAVE.chars().take(room).collect();
    buf.set_string(x, y, text, ink(pal, pal.dim(), Role::Dim));
}
