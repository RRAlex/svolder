// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The picture painter for Waterfall: one pixel a column and a step, scaled to the canvas.

use crate::tui::visualizer::palette::VisPalette;
use crate::tui::visualizer::raster::Canvas;

/// Paint `rows` (newest first, each a row of columns 0..1) over the whole canvas: the steps are
/// stretched over the full height, the newest at the top, each pixel row blending its two
/// nearest steps, and a column takes its share of the width, each in `heat`. A short history
/// is stretched too, so the callers pad it to the steps they want shown; a row whose nearest
/// step is empty keeps the canvas as it is.
pub fn paint(c: &mut Canvas, rows: &[Vec<f32>], pal: &VisPalette) {
    let (w, h) = c.size();
    let n = rows.len();
    for y in 0..h {
        let fy =
            ((y as f32 + 0.5) * n as f32 / h as f32 - 0.5).clamp(0.0, n.saturating_sub(1) as f32);
        let a = fy.floor() as usize;
        let b = (a + 1).min(n.saturating_sub(1));
        let t = fy - a as f32;
        let (Some(ra), Some(rb)) = (rows.get(a), rows.get(b)) else {
            continue;
        };
        if (if t < 0.5 { ra } else { rb }).is_empty() {
            continue;
        }
        let sample = |row: &[f32], x: u32| {
            row.get(x as usize * row.len() / w as usize)
                .map(|v| v.clamp(0.0, 1.0))
        };
        c.fill_row(y, |x| {
            let (va, vb) = (sample(ra, x), sample(rb, x));
            let level = match (va, vb) {
                (Some(va), Some(vb)) => va + (vb - va) * t,
                (Some(v), None) | (None, Some(v)) => v,
                (None, None) => 0.0,
            };
            pal.heat(f64::from(level))
        });
    }
}
