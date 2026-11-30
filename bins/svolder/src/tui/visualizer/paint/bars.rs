// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The picture painter for Bars: 26 bars of 30 thin segments, ghosts for the unlit ones and a
//! peak segment in off-white.

use crate::tui::theme::Rgb;
use crate::tui::visualizer::palette::VisPalette;
use crate::tui::visualizer::raster::Canvas;
use crate::tui::visualizer::signal::{BARS, Bar};

/// Segments in a bar.
const SEGMENTS: usize = 30;

/// The alpha of an unlit segment's colour.
const GHOST_ALPHA: f32 = 0.10;

/// The alpha of the peak segment.
const PEAK_ALPHA: f32 = 0.85;

/// The alphas of a lit segment's glow: a rect grown by one step, and by two.
const GLOW_INNER: f32 = 0.30;
const GLOW_OUTER: f32 = 0.12;

/// The peak segment's colour.
const PEAK: Rgb = (242, 240, 234);

/// Paint the bars: each takes a pitch of a 26th of the width, its segments two thirds of that
/// less a pixel, each segment 0.45 of its row's height. Lit segments take `bar_segment`, the
/// rest are ghosts at 10 %, and the peak sits in the segment its held peak reaches, unless that
/// is the bottom or past the top. Each lit segment glows under the segments: two grown, faint
/// copies of its colour.
pub fn paint(c: &mut Canvas, bars: &[Bar; BARS], pal: &VisPalette) {
    let (w, h) = c.size();
    let pitch = w as f32 / BARS as f32;
    let width = (pitch * 2.0 / 3.0 - 1.0).max(1.0);
    let seg_h = h as f32 / SEGMENTS as f32;
    let g = (0.3 * seg_h).min(1.5);
    let row = |s: usize| h as f32 - (s + 1) as f32 * seg_h + seg_h * 0.3;
    for (i, bar) in bars.iter().enumerate() {
        let x = i as f32 * pitch;
        let lit = (bar.level.clamp(0.0, 1.0) * SEGMENTS as f32).round() as usize;
        for s in 0..lit.min(SEGMENTS) {
            let colour = pal.bar_segment(s, SEGMENTS);
            for (grow, alpha) in [(2.0 * g, GLOW_OUTER), (g, GLOW_INNER)] {
                c.fill_rect(
                    x - grow,
                    row(s) - grow,
                    width + 2.0 * grow,
                    seg_h * 0.45 + 2.0 * grow,
                    colour,
                    alpha,
                );
            }
        }
        for s in 0..SEGMENTS {
            let alpha = if s < lit { 1.0 } else { GHOST_ALPHA };
            c.fill_rect(
                x,
                row(s),
                width,
                seg_h * 0.45,
                pal.bar_segment(s, SEGMENTS),
                alpha,
            );
        }
        let peak = (bar.peak.clamp(0.0, 1.0) * SEGMENTS as f32).round() as usize;
        if peak > 0 && peak < SEGMENTS {
            c.fill_rect(x, row(peak), width, seg_h * 0.45, PEAK, PEAK_ALPHA);
        }
    }
}
