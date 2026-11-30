// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The picture painter for Scope: the two traces large, each with an afterglow of its earlier
//! windows.

use crate::tui::theme::Rgb;
use crate::tui::visualizer::palette::VisPalette;
use crate::tui::visualizer::raster::Canvas;
use crate::tui::visualizer::signal::Signal;

/// How much of a half's height a full-scale sample swings, from the centre to one side.
const SWING: f32 = 0.42;

/// The alpha of the afterglow trace `k` windows old (1 is the newest, which is solid).
fn afterglow(k: usize) -> f32 {
    0.22 * (1.0 - k as f32 / 6.0)
}

/// Paint both traces: the left over the top half of `c`, the right over the bottom half.
pub fn paint(c: &mut Canvas, signal: &Signal, pal: &VisPalette) {
    let (w, h) = c.size();
    let half = h as f32 / 2.0;
    trace(c, signal, 0, 0.0, (w as f32, half), pal.left());
    trace(c, signal, 1, half, (w as f32, half), pal.right());
}

/// Paint channel `ch`'s traces in the band of `size` (width, height) pixels starting at
/// `top`: the earlier windows faint and thin from the oldest, the newest one 1.6 px with a
/// glow.
fn trace(c: &mut Canvas, signal: &Signal, ch: usize, top: f32, size: (f32, f32), rgb: Rgb) {
    let (w, h) = size;
    // Same-colour blends commute, so the windows need no oldest-first order.
    let mut points = Vec::new();
    for (k, samples) in signal.scope_history(ch).enumerate() {
        if samples.len() < 2 {
            continue;
        }
        points.clear();
        points.extend(samples.iter().enumerate().map(|(i, s)| {
            let x = i as f32 / (samples.len() - 1) as f32 * w;
            (x, top + h / 2.0 - s.clamp(-1.0, 1.0) * h * SWING)
        }));
        match k {
            0 => c.glow_polyline(&points, rgb, 1.6, 1.0),
            _ => c.polyline(&points, rgb, 1.0, afterglow(k)),
        }
    }
}
