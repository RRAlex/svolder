// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The text Waterfall mode: the spectrum falling in half blocks.

use ratatui::buffer::Buffer;
use ratatui::layout::Rect;
use ratatui::style::Style;

use crate::tui::visualizer::palette::{Depth, VisPalette};
use crate::tui::visualizer::signal::Signal;

/// The shades a cell takes without colour, from silence to full.
const SHADES: [char; 5] = [' ', '░', '▒', '▓', '█'];

/// Draw the waterfall into `area`: every row holds two steps, the newer in the upper half of a
/// `▀` cell and the older in the lower, the newest row at the top. At 16 colours and in
/// monochrome a cell is a shade of the larger of its two steps.
pub fn draw(buf: &mut Buffer, area: Rect, signal: &Signal, pal: &VisPalette) {
    let rows = usize::from(area.height);
    let cols = usize::from(area.width);
    let steps = signal.waterfall(cols, rows * 2);
    let at = |step: usize, col: usize| steps.get(step).map_or(0.0, |row| f64::from(row[col]));
    for row in 0..rows {
        for col in 0..cols {
            let (newer, older) = (at(row * 2, col), at(row * 2 + 1, col));
            let cell = &mut buf[(area.x + col as u16, area.y + row as u16)];
            match pal.depth() {
                Depth::Full | Depth::Cube => {
                    let mut style = Style::default();
                    if let Some(fg) = pal.colour(pal.heat(newer)) {
                        style = style.fg(fg);
                    }
                    if let Some(bg) = pal.colour(pal.heat(older)) {
                        style = style.bg(bg);
                    }
                    cell.set_char('▀').set_style(style);
                }
                depth => {
                    let level = newer.max(older);
                    let shade =
                        SHADES[((level * SHADES.len() as f64) as usize).min(SHADES.len() - 1)];
                    let style = match depth {
                        Depth::Ansi16 => Style::default().fg(pal.accent_ansi16()),
                        _ => Style::default(),
                    };
                    cell.set_char(shade).set_style(style);
                }
            }
        }
    }
}
