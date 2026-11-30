// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The picture painters for Studio's Scope and Spectrum panes.

use crate::tui::visualizer::paint::scope as scope_paint;
use crate::tui::visualizer::palette::VisPalette;
use crate::tui::visualizer::raster::Canvas;
use crate::tui::visualizer::signal::Signal;

/// How much of the area under the spectrum curve its ramp colour fills.
const AREA_ALPHA: f32 = 0.45;

/// The grid's alpha.
const GRID_ALPHA: f32 = 0.25;

/// Paint the Scope pane: the two traces, as in the Scope mode.
pub fn scope(c: &mut Canvas, signal: &Signal, pal: &VisPalette) {
    scope_paint::paint(c, signal, pal);
}

/// Paint the Spectrum pane: a grid at 0, -24, -48 and -72 dB, the area under the curve in the
/// ramp at 45 % and the curve on top as a 1.6 px line with a glow.
pub fn spectrum(c: &mut Canvas, signal: &Signal, pal: &VisPalette) {
    let (w, h) = c.size();
    let (wf, hf) = (w as f32, h as f32);
    for k in 0..=3 {
        let y = 0.5 + k as f32 / 3.0 * (hf - 1.0);
        c.line(0.0, y, wf, y, pal.dim(), 1.0, GRID_ALPHA);
    }
    let cols = signal.spectrum(w as usize);
    let tone = |x: usize| pal.ramp(x as f64 / (cols.len().max(2) - 1) as f64);
    for (x, v) in cols.iter().enumerate() {
        let level = v.clamp(0.0, 1.0) * hf;
        c.fill_rect(x as f32, hf - level, 1.0, level, tone(x), AREA_ALPHA);
    }
    let line: Vec<(f32, f32)> = cols
        .iter()
        .enumerate()
        .map(|(x, v)| (x as f32 + 0.5, hf - v.clamp(0.0, 1.0) * hf))
        .collect();
    c.glow_polyline_tinted(&line, &|x| tone(x as usize), 1.6, 1.0);
}
