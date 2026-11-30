// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The picture painter for Meters: two VU faces side by side, each on the interior of one of the
//! text mode's boxes.
//!
//! A face is the text mode's dial in pixels: a radial wash (or an opaque backlit face), the scale
//! arc, the 0 to +3 VU zone thick in the alert colour, ticks with labels, a baseline, the caption
//! and the needle at the engine's deflection.

use svolder_host::vu::Scale;
use svolder_ipc::MeterGlow;

use crate::tui::host::vu::Channel;
use crate::tui::theme::Rgb;
use crate::tui::visualizer::palette::VisPalette;
use crate::tui::visualizer::raster::Canvas;

/// Half the angle the scale spans, in radians (50 degrees).
const SPAN: f32 = 50.0 * std::f32::consts::PI / 180.0;

/// The reading marks on the scale, in VU.
const MARKS: [i32; 11] = [-20, -10, -7, -5, -3, -2, -1, 0, 1, 2, 3];

/// The marks that are labelled and drawn with a long tick, with their labels.
const LABELS: [(i32, &str); 7] = [
    (-20, "-20"),
    (-10, "-10"),
    (-7, "-7"),
    (-5, "-5"),
    (-3, "-3"),
    (0, "0"),
    (3, "+3"),
];

/// Pixel widths of the strokes.
const ARC_WIDTH: f32 = 1.4;
const ZONE_WIDTH: f32 = 4.0;
const MAJOR_WIDTH: f32 = 1.6;
const MINOR_WIDTH: f32 = 1.0;
const NEEDLE_WIDTH: f32 = 2.0;

/// The needle's ink on a backlit face.
const BACKLIT_NEEDLE: Rgb = (0x14, 0x10, 0x0a);

/// The most points an arc is stroked with.
const MAX_POINTS: usize = 65;

/// Where one face sits on the canvas and how its dial is laid out, in pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Geometry {
    /// The left edge of the face.
    pub x: f32,
    /// The face's width.
    pub width: f32,
    /// The face's height (the canvas's).
    pub height: f32,
}

impl Geometry {
    /// The dial's pivot.
    pub fn pivot(&self) -> (f32, f32) {
        (self.x + self.width / 2.0, 1.28 * self.height)
    }

    /// The scale's radius.
    pub fn radius(&self) -> f32 {
        1.056 * self.height
    }

    /// The point at deflection `f` (0 at -20 VU, 1 at +3 VU), `r` from the pivot.
    pub fn at(&self, f: f32, r: f32) -> (f32, f32) {
        let a = -SPAN + 2.0 * SPAN * f;
        let (px, py) = self.pivot();
        (px + a.sin() * r, py - a.cos() * r)
    }
}

/// The two faces' geometry on a canvas of `w` by `h` pixels covering `2 * box_width + 2` cells
/// (two text boxes `box_width` wide with two columns between them): each face sits on the
/// interior columns of its box, so the four side-edge columns and the gap stay outside it.
pub fn geometry(w: u32, h: u32, box_width: u16) -> [Geometry; 2] {
    let (w, h) = (w as f32, h as f32);
    let cell = w / f32::from(2 * box_width + 2).max(1.0);
    let width = (f32::from(box_width.saturating_sub(2)) * cell).max(1.0);
    [0u16, 1].map(|k| Geometry {
        x: f32::from(k * (box_width + 2) + 1) * cell,
        width,
        height: h,
    })
}

/// The deflection of a mark in VU, as the engine's scale has it.
fn deflect(vu: i32) -> f32 {
    Scale::deflection(10f64.powf(f64::from(vu) / 20.0)) as f32
}

/// Draw the two faces on `c`: `needles` left then right, `glow` as the config has it. The canvas
/// covers `Rect { x: area.x + l.left, y: area.y + l.top + 1, width: 2 * l.box_width + 2, height:
/// l.face_rows }` with `l = text::meters::layout(area)`: both boxes' face rows, side edges
/// included. The four side-edge columns are drawn as 1 px `dim` lines.
pub fn paint(
    c: &mut Canvas,
    box_width: u16,
    needles: [Option<Channel>; 2],
    glow: MeterGlow,
    pal: &VisPalette,
) {
    base(c, box_width, glow, pal);
    dials(c, box_width, needles, glow, pal);
}

/// What every picture of a size and glow shares, drawn first: the side-edge lines and each
/// face's wash (or backlit face). Nothing in it moves with the music, so it can be drawn once
/// and copied under the dials.
pub fn base(c: &mut Canvas, box_width: u16, glow: MeterGlow, pal: &VisPalette) {
    if box_width < 3 {
        return;
    }
    let (w, h) = c.size();
    let cell = w as f32 / f32::from(2 * box_width + 2);
    for col in [0, box_width - 1, box_width + 2, 2 * box_width + 1] {
        // The rule sits on the pixel at the column's centre.
        let x = ((f32::from(col) + 0.5) * cell).floor() + 0.5;
        c.line(x, 0.0, x, h as f32, pal.dim(), 1.0, 1.0);
    }
    for g in geometry(w, h, box_width) {
        wash(c, &g, glow, pal);
    }
}

/// The scales, ticks, captions and needles, drawn over [`base`].
pub fn dials(
    c: &mut Canvas,
    box_width: u16,
    needles: [Option<Channel>; 2],
    glow: MeterGlow,
    pal: &VisPalette,
) {
    if box_width < 3 {
        return;
    }
    let (w, h) = c.size();
    for (k, (g, needle)) in geometry(w, h, box_width)
        .into_iter()
        .zip(needles)
        .enumerate()
    {
        let deflection = needle.map_or(0.0, |channel| channel.deflection);
        face(c, &g, k, deflection, glow, pal);
    }
}

/// The face's wash: the radial light reaching 0.8 of the face's width, inside the face, or the
/// opaque backlit face under it.
fn wash(c: &mut Canvas, g: &Geometry, glow: MeterGlow, pal: &VisPalette) {
    let (cx, cy, reach) = (g.x + g.width / 2.0, g.height * 0.8, g.width * 0.8);
    match glow {
        MeterGlow::Backlight => {
            c.fill_rect(g.x, 0.0, g.width, g.height, pal.ramp(0.55), 1.0);
            clipped_radial(c, g, (cx, cy), reach, pal.ramp(0.95), 1.0);
        }
        MeterGlow::Subtle => clipped_radial(c, g, (cx, cy), reach, pal.ramp(0.6), 0.18),
        MeterGlow::Filament => clipped_radial(c, g, (cx, cy), reach, pal.ramp(0.6), 0.08),
    }
}

/// The colours [`base`] is drawn in: a cached base is good while these are the same.
pub fn base_colours(pal: &VisPalette) -> [Rgb; 5] {
    [
        pal.pane(),
        pal.dim(),
        pal.ramp(0.55),
        pal.ramp(0.6),
        pal.ramp(0.95),
    ]
}

/// One face.
fn face(
    c: &mut Canvas,
    g: &Geometry,
    k: usize,
    deflection: f64,
    glow: MeterGlow,
    pal: &VisPalette,
) {
    let backlit = glow == MeterGlow::Backlight;
    let lit = !backlit;
    let h = g.height;
    let scale = if backlit {
        pal.backlight_ink()
    } else {
        pal.scale()
    };
    let label = if backlit {
        pal.backlight_ink()
    } else {
        pal.scale_label()
    };
    let alert = pal.alert();
    let r = g.radius();

    let zero = deflect(0);
    // The arc up to 0 VU, then the zone, thick and inset by two pixels.
    stroke(c, g, (0.0, zero), r, ARC_WIDTH, scale, lit);
    stroke(c, g, (zero, 1.0), r - 2.0, ZONE_WIDTH, alert, lit);

    let text_scale = ((h / 90.0).round() as u32).max(1);
    for mark in MARKS {
        let f = deflect(mark);
        let major = LABELS.iter().any(|&(m, _)| m == mark);
        let len = h * if major { 0.11 } else { 0.06 };
        let (x0, y0) = g.at(f, r);
        let (x1, y1) = g.at(f, r - len);
        let (ink, width) = (
            if mark > 0 { alert } else { scale },
            if major { MAJOR_WIDTH } else { MINOR_WIDTH },
        );
        c.line(x0, y0, x1, y1, ink, width, 1.0);
    }
    for (mark, text) in LABELS {
        let (x, y) = g.at(deflect(mark), r + h * 0.13);
        let ink = if mark > 0 { alert } else { label };
        // A label never leaves its face.
        let half = (text.chars().count() as f32 * 6.0 - 1.0) * text_scale as f32 / 2.0;
        let x = x.clamp(g.x + half, (g.x + g.width - half).max(g.x + half));
        centred(c, x, y, text, text_scale, ink);
    }

    c.line(
        g.x + 6.0,
        h - 6.0,
        g.x + g.width - 6.0,
        h - 6.0,
        scale,
        1.5,
        1.0,
    );
    let caption = if k == 0 { "L · VU" } else { "R · VU" };
    centred(c, g.x + g.width / 2.0, h * 0.82, caption, text_scale, scale);

    // The needle, from a quarter of its length out.
    let tip = g.at(deflection.clamp(0.0, Scale::STOP) as f32, r - h * 0.06);
    let (px, py) = g.pivot();
    let from = (px + (tip.0 - px) * 0.25, py + (tip.1 - py) * 0.25);
    if lit {
        c.glow_line(from.0, from.1, tip.0, tip.1, scale, NEEDLE_WIDTH, 1.0);
        c.line(from.0, from.1, tip.0, tip.1, pal.text(), NEEDLE_WIDTH, 1.0);
    } else {
        c.line(
            from.0,
            from.1,
            tip.0,
            tip.1,
            BACKLIT_NEEDLE,
            NEEDLE_WIDTH,
            1.0,
        );
    }
}

/// A radial wash of `inner` centred on `at`, `alpha` at the centre fading to nothing at `r`,
/// kept inside the face's own columns.
fn clipped_radial(c: &mut Canvas, g: &Geometry, at: (f32, f32), r: f32, inner: Rgb, alpha: f32) {
    let (w, h) = c.size();
    let x_lo = (g.x.round().max(0.0) as u32).max((at.0 - r).floor().max(0.0) as u32);
    let x_hi = ((g.x + g.width).round().max(0.0) as u32)
        .min(w)
        .min((at.0 + r).ceil().max(0.0) as u32);
    let y_lo = (at.1 - r).floor().max(0.0) as u32;
    let y_hi = h.min((at.1 + r).ceil().max(0.0) as u32);
    for y in y_lo..y_hi {
        for x in x_lo..x_hi {
            let dist = (x as f32 + 0.5 - at.0).hypot(y as f32 + 0.5 - at.1);
            let weight = (1.0 - dist / r) * alpha;
            if weight > 0.0 {
                c.fill_rect(x as f32, y as f32, 1.0, 1.0, inner, weight);
            }
        }
    }
}

/// An arc of the scale from deflection `span.0` to `span.1` at radius `r`, one polyline.
fn stroke(
    c: &mut Canvas,
    g: &Geometry,
    span: (f32, f32),
    r: f32,
    width: f32,
    ink: Rgb,
    glow: bool,
) {
    let steps = (((span.1 - span.0) * g.width / 8.0).ceil() as usize).clamp(4, MAX_POINTS - 1);
    let mut points = [(0.0, 0.0); MAX_POINTS];
    for (step, point) in points.iter_mut().enumerate().take(steps + 1) {
        *point = g.at(span.0 + (span.1 - span.0) * step as f32 / steps as f32, r);
    }
    let points = &points[..=steps];
    if glow {
        c.glow_polyline(points, ink, width, 1.0);
    } else {
        c.polyline(points, ink, width, 1.0);
    }
}

/// `text` centred on `(x, y)` in the bitmap font at `scale`.
fn centred(c: &mut Canvas, x: f32, y: f32, text: &str, scale: u32, ink: Rgb) {
    let len = text.chars().count() as f32;
    let width = (len * 6.0 - 1.0) * scale as f32;
    c.text(x - width / 2.0, y - 3.5 * scale as f32, text, scale, ink);
}
