// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The RGBA canvas the painters draw on: anti-aliased lines, filled rectangles, radial glows and
//! a small bitmap font, over an opaque background, handed on as an image for the picture engine.

use image::{DynamicImage, RgbaImage};

use crate::tui::theme::Rgb;

/// A canvas of RGBA pixels, opaque from the start; everything drawn blends over what is there.
pub struct Canvas {
    w: u32,
    h: u32,
    /// Row-major RGBA bytes.
    px: Vec<u8>,
    /// Per-pixel coverage of the polyline being stroked, all zero between strokes; empty until
    /// the first polyline.
    scratch: Vec<f32>,
}

/// How far the two wider passes of a glow line reach, as multiples of the line's width, and the
/// share of the line's alpha each one has.
const GLOW_PASSES: [(f32, f32); 2] = [(6.0, 0.06), (3.0, 0.15)];

/// Width of a glyph in font pixels, and the advance between glyphs.
const GLYPH_W: u32 = 5;
const ADVANCE: u32 = 6;

/// The five-bit rows (most significant bit on the left) of the glyphs the meter labels use:
/// `0-9 + - · L R V U`.
fn glyph(c: char) -> Option<[u8; 7]> {
    Some(match c {
        '0' => [
            0b01110, 0b10001, 0b10011, 0b10101, 0b11001, 0b10001, 0b01110,
        ],
        '1' => [
            0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110,
        ],
        '2' => [
            0b01110, 0b10001, 0b00001, 0b00010, 0b00100, 0b01000, 0b11111,
        ],
        '3' => [
            0b11110, 0b00001, 0b00001, 0b01110, 0b00001, 0b00001, 0b11110,
        ],
        '4' => [
            0b00010, 0b00110, 0b01010, 0b10010, 0b11111, 0b00010, 0b00010,
        ],
        '5' => [
            0b11111, 0b10000, 0b11110, 0b00001, 0b00001, 0b10001, 0b01110,
        ],
        '6' => [
            0b00110, 0b01000, 0b10000, 0b11110, 0b10001, 0b10001, 0b01110,
        ],
        '7' => [
            0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b01000, 0b01000,
        ],
        '8' => [
            0b01110, 0b10001, 0b10001, 0b01110, 0b10001, 0b10001, 0b01110,
        ],
        '9' => [
            0b01110, 0b10001, 0b10001, 0b01111, 0b00001, 0b00010, 0b01100,
        ],
        '+' => [
            0b00000, 0b00100, 0b00100, 0b11111, 0b00100, 0b00100, 0b00000,
        ],
        '-' => [
            0b00000, 0b00000, 0b00000, 0b11111, 0b00000, 0b00000, 0b00000,
        ],
        '\u{b7}' => [
            0b00000, 0b00000, 0b00000, 0b00100, 0b00000, 0b00000, 0b00000,
        ],
        'L' => [
            0b10000, 0b10000, 0b10000, 0b10000, 0b10000, 0b10000, 0b11111,
        ],
        'R' => [
            0b11110, 0b10001, 0b10001, 0b11110, 0b10100, 0b10010, 0b10001,
        ],
        'V' => [
            0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01010, 0b00100,
        ],
        'U' => [
            0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110,
        ],
        _ => return None,
    })
}

impl Canvas {
    /// A canvas of `w` by `h` pixels (at least one each) filled with `bg`.
    pub fn new(w: u32, h: u32, bg: Rgb) -> Canvas {
        let (w, h) = (w.max(1), h.max(1));
        let px = [bg.0, bg.1, bg.2, 255].repeat((w * h) as usize);
        Canvas {
            w,
            h,
            px,
            scratch: Vec::new(),
        }
    }

    /// The canvas's width and height in pixels.
    pub fn size(&self) -> (u32, u32) {
        (self.w, self.h)
    }

    /// The RGBA of the pixel at `x`, `y`; transparent black outside the canvas.
    #[cfg(test)]
    pub fn pixel(&self, x: u32, y: u32) -> [u8; 4] {
        if x >= self.w || y >= self.h {
            return [0; 4];
        }
        let at = ((y * self.w + x) * 4) as usize;
        [
            self.px[at],
            self.px[at + 1],
            self.px[at + 2],
            self.px[at + 3],
        ]
    }

    /// Blend `rgb` over the pixel at `x`, `y` with `weight` (0 to 1); outside the canvas nothing
    /// is drawn.
    fn blend(&mut self, x: i64, y: i64, rgb: Rgb, weight: f32) {
        if x < 0 || y < 0 || x >= i64::from(self.w) || y >= i64::from(self.h) {
            return;
        }
        // A NaN weight draws nothing.
        if weight.is_nan() || weight <= 0.0 {
            return;
        }
        let weight = weight.min(1.0);
        let at = ((y as u32 * self.w + x as u32) * 4) as usize;
        for (k, src) in [rgb.0, rgb.1, rgb.2].into_iter().enumerate() {
            let dst = f32::from(self.px[at + k]);
            self.px[at + k] = (dst + (f32::from(src) - dst) * weight).round() as u8;
        }
    }

    /// The pixel range `lo..hi` (floats) touches, clamped to `0..limit`.
    fn span(lo: f32, hi: f32, limit: u32) -> std::ops::Range<i64> {
        let first = lo.floor().max(0.0) as i64;
        let last = (hi.ceil().min(limit as f32)) as i64;
        first..last.max(first)
    }

    /// An anti-aliased line of `width` pixels from `(x0, y0)` to `(x1, y1)`, round at its ends,
    /// blended at `alpha`.
    #[expect(
        clippy::too_many_arguments,
        reason = "a line is two points, a colour, a width and an alpha"
    )]
    pub fn line(&mut self, x0: f32, y0: f32, x1: f32, y1: f32, rgb: Rgb, width: f32, alpha: f32) {
        let half = width.max(0.0) / 2.0;
        let (dx, dy) = (x1 - x0, y1 - y0);
        let len2 = dx * dx + dy * dy;
        let reach = half + 1.0;
        let xs = Self::span(x0.min(x1) - reach, x0.max(x1) + reach, self.w);
        let ys = Self::span(y0.min(y1) - reach, y0.max(y1) + reach, self.h);
        for y in ys {
            for x in xs.clone() {
                let (px, py) = (x as f32 + 0.5 - x0, y as f32 + 0.5 - y0);
                let t = if len2 > 0.0 {
                    ((px * dx + py * dy) / len2).clamp(0.0, 1.0)
                } else {
                    0.0
                };
                let dist = (px - t * dx).hypot(py - t * dy);
                self.blend(x, y, rgb, (half + 0.5 - dist).clamp(0.0, 1.0) * alpha);
            }
        }
    }

    /// A line with a glow: two wider, fainter passes under the line itself.
    #[expect(
        clippy::too_many_arguments,
        reason = "a line is two points, a colour, a width and an alpha"
    )]
    pub fn glow_line(
        &mut self,
        x0: f32,
        y0: f32,
        x1: f32,
        y1: f32,
        rgb: Rgb,
        width: f32,
        alpha: f32,
    ) {
        for (scale, share) in GLOW_PASSES {
            self.line(x0, y0, x1, y1, rgb, width * scale, alpha * share);
        }
        self.line(x0, y0, x1, y1, rgb, width, alpha);
    }

    /// A polyline through `points` of `width` pixels, round at its joints and ends: each pixel
    /// takes the highest coverage of any segment and is blended once at `alpha`, so a joint is no
    /// darker than a straight run.
    pub fn polyline(&mut self, points: &[(f32, f32)], rgb: Rgb, width: f32, alpha: f32) {
        self.stroke(points, width, alpha, &|_| rgb);
    }

    /// A polyline with a glow: two wider, fainter strokes under the line itself.
    pub fn glow_polyline(&mut self, points: &[(f32, f32)], rgb: Rgb, width: f32, alpha: f32) {
        self.glow_polyline_tinted(points, &|_| rgb, width, alpha);
    }

    /// [`Canvas::glow_polyline`] with the colour chosen by the pixel's column.
    pub fn glow_polyline_tinted(
        &mut self,
        points: &[(f32, f32)],
        tint: &dyn Fn(u32) -> Rgb,
        width: f32,
        alpha: f32,
    ) {
        for (scale, share) in GLOW_PASSES {
            self.stroke(points, width * scale, alpha * share, tint);
        }
        self.stroke(points, width, alpha, tint);
    }

    /// Stroke `points` into the scratch coverage, then blend the touched box once and clear it.
    fn stroke(&mut self, points: &[(f32, f32)], width: f32, alpha: f32, tint: &dyn Fn(u32) -> Rgb) {
        if points.is_empty() || points.iter().any(|&(x, y)| x.is_nan() || y.is_nan()) {
            return;
        }
        let len = (self.w * self.h) as usize;
        if self.scratch.len() != len {
            self.scratch = vec![0.0; len];
        }
        let half = width.max(0.0) / 2.0;
        let reach = half + 1.0;
        let (mut x_lo, mut x_hi, mut y_lo, mut y_hi) = (i64::MAX, 0, i64::MAX, 0);
        let width_px = self.w as usize;
        for pair in 0..points.len().max(2) - 1 {
            let (x0, y0) = points[pair];
            let (x1, y1) = points[(pair + 1).min(points.len() - 1)];
            let (dx, dy) = (x1 - x0, y1 - y0);
            let len2 = dx * dx + dy * dy;
            let xs = Self::span(x0.min(x1) - reach, x0.max(x1) + reach, self.w);
            let ys = Self::span(y0.min(y1) - reach, y0.max(y1) + reach, self.h);
            if xs.is_empty() || ys.is_empty() {
                continue;
            }
            x_lo = x_lo.min(xs.start);
            x_hi = x_hi.max(xs.end);
            y_lo = y_lo.min(ys.start);
            y_hi = y_hi.max(ys.end);
            for y in ys {
                for x in xs.clone() {
                    let (px, py) = (x as f32 + 0.5 - x0, y as f32 + 0.5 - y0);
                    let t = if len2 > 0.0 {
                        ((px * dx + py * dy) / len2).clamp(0.0, 1.0)
                    } else {
                        0.0
                    };
                    let dist = (px - t * dx).hypot(py - t * dy);
                    let cover = (half + 0.5 - dist).clamp(0.0, 1.0);
                    let at = y as usize * width_px + x as usize;
                    if cover > self.scratch[at] {
                        self.scratch[at] = cover;
                    }
                }
            }
        }
        for y in y_lo..y_hi.max(y_lo) {
            for x in x_lo..x_hi.max(x_lo) {
                let at = y as usize * width_px + x as usize;
                let cover = std::mem::take(&mut self.scratch[at]);
                if cover > 0.0 {
                    self.blend(x, y, tint(x as u32), cover * alpha);
                }
            }
        }
    }

    /// Set row `y` to the colour `colour(x)` gives each column, opaque; a row outside the canvas
    /// is ignored.
    pub fn fill_row(&mut self, y: u32, colour: impl Fn(u32) -> Rgb) {
        if y >= self.h {
            return;
        }
        for x in 0..self.w {
            let (r, g, b) = colour(x);
            let at = ((y * self.w + x) * 4) as usize;
            self.px[at..at + 4].copy_from_slice(&[r, g, b, 255]);
        }
    }

    /// A rectangle at `(x, y)` of `w` by `h` pixels; a pixel it covers in part takes that part
    /// of `alpha`.
    pub fn fill_rect(&mut self, x: f32, y: f32, w: f32, h: f32, rgb: Rgb, alpha: f32) {
        let (x1, y1) = (x + w, y + h);
        for py in Self::span(y, y1, self.h) {
            let cover_y = (y1.min(py as f32 + 1.0) - y.max(py as f32)).clamp(0.0, 1.0);
            for px in Self::span(x, x1, self.w) {
                let cover_x = (x1.min(px as f32 + 1.0) - x.max(px as f32)).clamp(0.0, 1.0);
                self.blend(px, py, rgb, cover_x * cover_y * alpha);
            }
        }
    }

    /// A glow of `inner` centred at `(cx, cy)`: `alpha` at the centre, fading linearly to nothing
    /// at the radius `r`.
    #[cfg(test)]
    pub fn radial(&mut self, cx: f32, cy: f32, r: f32, inner: Rgb, alpha: f32) {
        if r <= 0.0 {
            return;
        }
        for y in Self::span(cy - r, cy + r, self.h) {
            for x in Self::span(cx - r, cx + r, self.w) {
                let dist = (x as f32 + 0.5 - cx).hypot(y as f32 + 0.5 - cy);
                self.blend(x, y, inner, (1.0 - dist / r) * alpha);
            }
        }
    }

    /// `s` in a 5 by 7 bitmap font at `(x, y)` (the top left), each font pixel `scale` pixels
    /// square, opaque; characters the font does not have leave a gap.
    pub fn text(&mut self, x: f32, y: f32, s: &str, scale: u32, rgb: Rgb) {
        let scale = scale.max(1);
        for (n, c) in s.chars().enumerate() {
            let Some(rows) = glyph(c) else { continue };
            let left = x + (n as u32 * ADVANCE * scale) as f32;
            for (row, bits) in rows.into_iter().enumerate() {
                for col in 0..GLYPH_W {
                    if bits >> (GLYPH_W - 1 - col) & 1 == 1 {
                        let (px, py) = (col * scale, row as u32 * scale);
                        self.fill_rect(
                            left + px as f32,
                            y + py as f32,
                            scale as f32,
                            scale as f32,
                            rgb,
                            1.0,
                        );
                    }
                }
            }
        }
    }

    /// Overwrite every pixel with those of `other`, a canvas of the same size.
    pub fn copy_from(&mut self, other: &Canvas) {
        assert_eq!((self.w, self.h), (other.w, other.h), "canvases of one size");
        self.px.copy_from_slice(&other.px);
    }

    /// A canvas of its own holding these pixels (the scratch is left behind): what the picture
    /// engine encodes while this one is drawn on again.
    pub fn copy(&self) -> Canvas {
        Canvas {
            w: self.w,
            h: self.h,
            px: self.px.clone(),
            scratch: Vec::new(),
        }
    }

    /// The canvas as an image.
    pub fn into_image(self) -> DynamicImage {
        let image = RgbaImage::from_raw(self.w, self.h, self.px).expect("w * h * 4 bytes");
        DynamicImage::ImageRgba8(image)
    }
}
