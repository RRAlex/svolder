// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! A canvas of braille dots: two columns and four rows of dots to a terminal cell.

/// The bit each dot of a cell sets in its braille glyph, by dot row then dot column.
const BITS: [[u8; 2]; 4] = [[0x01, 0x08], [0x02, 0x10], [0x04, 0x20], [0x40, 0x80]];

/// The first braille glyph, the blank one.
const BASE: u32 = 0x2800;

/// A grid of `cols` by `rows` cells, each holding the dots set in it.
pub struct Dots {
    cols: u16,
    rows: u16,
    cells: Vec<u8>,
}

impl Dots {
    /// A blank canvas of `cols` by `rows` cells.
    pub fn new(cols: u16, rows: u16) -> Dots {
        Dots {
            cols,
            rows,
            cells: vec![0; usize::from(cols) * usize::from(rows)],
        }
    }

    /// The canvas's width and height in dots.
    pub fn size_dots(&self) -> (i32, i32) {
        (i32::from(self.cols) * 2, i32::from(self.rows) * 4)
    }

    /// Light the dot at (`x`, `y`); a dot outside the canvas is dropped.
    pub fn set(&mut self, x: i32, y: i32) {
        let (width, height) = self.size_dots();
        if x < 0 || y < 0 || x >= width || y >= height {
            return;
        }
        let cell = (y / 4) as usize * usize::from(self.cols) + (x / 2) as usize;
        self.cells[cell] |= BITS[(y % 4) as usize][(x % 2) as usize];
    }

    /// Light the dots along the line from (`x0`, `y0`) to (`x1`, `y1`), one per step of the
    /// longer axis, so the line has no gap. An end that is not finite draws nothing; a line
    /// longer than the canvas is stepped no finer than the canvas is wide plus high.
    pub fn line(&mut self, x0: f32, y0: f32, x1: f32, y1: f32) {
        if ![x0, y0, x1, y1].iter().all(|v| v.is_finite()) {
            return;
        }
        let (width, height) = self.size_dots();
        let cap = (width + height).max(1) as f32;
        let steps = (x1 - x0).abs().max((y1 - y0).abs()).ceil().clamp(1.0, cap);
        for i in 0..=steps as i32 {
            let t = i as f32 / steps;
            self.set(
                (x0 + (x1 - x0) * t).round() as i32,
                (y0 + (y1 - y0) * t).round() as i32,
            );
        }
    }

    /// The braille glyph of the cell at `col`, `row`; blank outside the canvas.
    pub fn glyph(&self, col: u16, row: u16) -> char {
        char::from_u32(BASE + u32::from(self.bits(col, row))).unwrap_or(' ')
    }

    /// Whether any dot of the cell at `col`, `row` is lit.
    pub fn lit(&self, col: u16, row: u16) -> bool {
        self.bits(col, row) != 0
    }

    fn bits(&self, col: u16, row: u16) -> u8 {
        if col >= self.cols || row >= self.rows {
            return 0;
        }
        self.cells[usize::from(row) * usize::from(self.cols) + usize::from(col)]
    }
}
