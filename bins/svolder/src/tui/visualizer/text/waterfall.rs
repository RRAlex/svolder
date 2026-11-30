// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The text Waterfall mode: the spectrum falling in half blocks.

use ratatui::backend::Backend;
use ratatui::buffer::{Buffer, Cell};
use ratatui::layout::Rect;
use ratatui::style::Style;
use ratatui::{CompletedFrame, Terminal};

use crate::tui::visualizer::palette::{Depth, VisPalette};
use crate::tui::visualizer::signal::Signal;

/// How many heat colours a true-colour cell takes, silence and full included: neighbouring
/// cells often share one, and a run of cells in the same two colours goes out with one colour
/// change rather than one a cell. At 32 the ramp shows no banding.
pub const HEAT_LEVELS: u16 = 32;

/// `v` (0..1) at the nearest of the [`HEAT_LEVELS`] levels.
fn level(v: f64) -> f64 {
    let top = f64::from(HEAT_LEVELS - 1);
    (v.clamp(0.0, 1.0) * top).round() / top
}

/// The shades a cell takes without colour, from silence to full.
const SHADES: [char; 5] = [' ', '░', '▒', '▓', '█'];

/// The steps (newest first) row `row` draws in its upper and lower halves after `seen` steps.
/// Rows hold whole pairs of steps counted from the first, so a row keeps its pair as the
/// waterfall falls: after an odd count the newest step starts a row of its own, in both halves.
fn pair_of(row: usize, seen: u64) -> (usize, usize) {
    match (seen % 2 == 1, row) {
        (true, 0) => (0, 0),
        (true, row) => (row * 2 - 1, row * 2),
        (false, row) => (row * 2, row * 2 + 1),
    }
}

/// Draw the waterfall into `area`: every row holds a pair of steps, the newer in the upper half
/// of a `▀` cell and the older in the lower, the newest row at the top. At 16 colours and in
/// monochrome a cell is a shade of the larger of its two steps.
pub fn draw(buf: &mut Buffer, area: Rect, signal: &Signal, pal: &VisPalette) {
    let rows = usize::from(area.height);
    let cols = usize::from(area.width);
    let steps = signal.waterfall(cols, rows * 2);
    let seen = signal.steps_seen();
    let at = |step: usize, col: usize| steps.get(step).map_or(0.0, |row| f64::from(row[col]));
    for row in 0..rows {
        let (upper, lower) = pair_of(row, seen);
        for col in 0..cols {
            let (newer, older) = (at(upper, col), at(lower, col));
            let cell = &mut buf[(area.x + col as u16, area.y + row as u16)];
            match pal.depth() {
                Depth::Full | Depth::Cube => {
                    // The 256-colour cube already holds few colours; true colour takes a level.
                    let (newer, older) = match pal.depth() {
                        Depth::Full => (level(newer), level(older)),
                        _ => (newer, older),
                    };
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

/// The rows of pairs a waterfall shows after `seen` steps: the pairs begun so far. A new one
/// moves every row down by one.
pub fn pairs(seen: u64) -> u64 {
    seen.div_ceil(2)
}

/// The text waterfall as a drawn frame left it: its cells, the pairs begun when it was drawn,
/// and that frame's whole screen and number, which [`scroll`] moves and checks against.
#[derive(Clone)]
pub struct Shown {
    cells: Rect,
    pairs: u64,
    frame: usize,
    screen: Buffer,
}

impl Shown {
    /// The waterfall drawn into `cells` after `pairs` pairs by the frame `drawn`.
    pub fn of(cells: Rect, pairs: u64, drawn: &CompletedFrame) -> Shown {
        Shown {
            cells,
            pairs,
            frame: drawn.count,
            screen: drawn.buffer.clone(),
        }
    }

    /// The same as [`Shown::of`], reusing the screen this one holds.
    pub fn again(mut self, cells: Rect, pairs: u64, drawn: &CompletedFrame) -> Shown {
        // The cells are copied into the kept vector, which keeps its allocation (a `Buffer`'s
        // derived `clone_from` would build a new one).
        self.screen.area = drawn.buffer.area;
        self.screen.content.clone_from(&drawn.buffer.content);
        Shown {
            cells,
            pairs,
            frame: drawn.count,
            screen: self.screen,
        }
    }
}

/// Before the next frame draws the waterfall into `cells` after `pairs` pairs, move the rows
/// `shown` holds down by the pairs begun since, with the terminal's own scroll of those rows (the
/// whole width of the screen), and make the terminal's last frame read as the moved screen, so
/// the frame sends only the rows that are new. Nothing moves unless the last frame drawn is
/// the one `shown` was taken from, on a screen of the same size, the cells are the same and
/// fewer rows moved than they have. Says how many rows moved.
pub fn scroll<B: Backend>(
    terminal: &mut Terminal<B>,
    shown: &mut Shown,
    cells: Rect,
    pairs: u64,
) -> Result<u16, B::Error> {
    let Shown {
        cells: was,
        pairs: before,
        frame,
        screen,
    } = shown;
    let moved = pairs.saturating_sub(*before);
    if cells != *was
        || moved == 0
        || moved >= u64::from(cells.height)
        || terminal.get_frame().count() != frame.wrapping_add(1)
        || terminal.get_frame().area() != screen.area
    {
        return Ok(0);
    }
    let moved = moved as u16;
    let band = cells.y..cells.bottom();
    terminal
        .backend_mut()
        .scroll_region_down(band.clone(), moved)?;
    let area = screen.area;
    // Bottom up, so each row is read before it is written over.
    for y in band.clone().rev() {
        for x in area.left()..area.right() {
            screen[(x, y)] = match y >= band.start + moved {
                true => screen[(x, y - moved)].clone(),
                // A row the scroll brings in is blank, in the terminal's own colours.
                false => Cell::default(),
            };
        }
    }
    // The terminal's last frame becomes the moved screen: the first swap brings the last frame's
    // buffer forward (blanking it), it takes the moved screen, and the second swap puts it back
    // behind the buffer the next frame draws into, which both swaps leave blank.
    terminal.swap_buffers();
    std::mem::swap(terminal.current_buffer_mut(), screen);
    terminal.swap_buffers();
    Ok(moved)
}
