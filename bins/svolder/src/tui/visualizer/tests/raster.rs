// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The tests of the raster canvas.

use crate::tui::visualizer::raster::Canvas;

const BG: (u8, u8, u8) = (10, 20, 30);
const RED: (u8, u8, u8) = (200, 40, 40);

#[test]
fn canvas_line_covers_its_pixels() {
    let mut c = Canvas::new(32, 16, BG);
    c.line(2.0, 8.0, 28.0, 8.0, RED, 2.0, 1.0);
    // The line's centre row 8 sits between pixel rows 7 and 8: both are fully covered.
    for x in [4, 15, 26] {
        assert_eq!(c.pixel(x, 7), [200, 40, 40, 255], "x {x} row 7");
        assert_eq!(c.pixel(x, 8), [200, 40, 40, 255], "x {x} row 8");
    }
    // Rows away from it keep the background, and so does the area past the end.
    assert_eq!(c.pixel(15, 4), [10, 20, 30, 255]);
    assert_eq!(c.pixel(15, 12), [10, 20, 30, 255]);
    assert_eq!(c.pixel(31, 8), [10, 20, 30, 255]);
    // A diagonal edge blends: a pixel half covered is between the two colours.
    let mut d = Canvas::new(16, 16, BG);
    d.line(0.0, 0.0, 16.0, 16.0, RED, 1.0, 1.0);
    let edge = d.pixel(8, 9);
    assert!(edge[0] > 10 && edge[0] < 200, "edge blended: {edge:?}");
    // Alpha scales the cover.
    let mut a = Canvas::new(32, 16, BG);
    a.line(2.0, 8.0, 28.0, 8.0, RED, 2.0, 0.5);
    let half = a.pixel(15, 8);
    assert_eq!(half[0], 105);
    assert_eq!(half[3], 255);
}

#[test]
fn glow_line_lights_beyond_the_core() {
    let mut plain = Canvas::new(40, 40, BG);
    plain.line(4.0, 20.0, 36.0, 20.0, RED, 2.0, 1.0);
    let mut glow = Canvas::new(40, 40, BG);
    glow.glow_line(4.0, 20.0, 36.0, 20.0, RED, 2.0, 1.0);
    assert_eq!(plain.pixel(20, 15), [10, 20, 30, 255]);
    assert!(glow.pixel(20, 15)[0] > 10, "glow reaches 5 px out");
    assert_eq!(glow.pixel(20, 19), [200, 40, 40, 255]);
}

#[test]
fn fill_rect_and_radial() {
    let mut c = Canvas::new(20, 20, BG);
    c.fill_rect(2.0, 2.0, 4.0, 4.0, RED, 1.0);
    assert_eq!(c.pixel(3, 3), [200, 40, 40, 255]);
    assert_eq!(c.pixel(6, 6), [10, 20, 30, 255]);
    c.fill_rect(10.5, 10.0, 1.0, 1.0, RED, 1.0);
    let half = c.pixel(10, 10)[0];
    assert!(half > 10 && half < 200);
    // Writing outside the canvas is ignored.
    c.fill_rect(-5.0, -5.0, 100.0, 2.0, RED, 1.0);
    c.line(-50.0, -50.0, 500.0, 500.0, RED, 3.0, 1.0);
    let mut r = Canvas::new(21, 21, BG);
    r.radial(10.5, 10.5, 10.0, RED, 1.0);
    assert!(r.pixel(10, 10)[0] > r.pixel(16, 10)[0]);
    assert_eq!(r.pixel(0, 0), [10, 20, 30, 255]);
}

#[test]
fn font_draws_minus_20() {
    let mut c = Canvas::new(40, 16, BG);
    c.text(1.0, 1.0, "-20", 1, RED);
    let lit = |x: u32, y: u32| c.pixel(x, y) == [200, 40, 40, 255];
    // The minus is the middle row (row 3) of a 5 by 7 cell at x 1..6.
    for x in 1..6 {
        assert!(lit(x, 4), "minus pixel {x}");
        assert!(!lit(x, 2));
        assert!(!lit(x, 6));
    }
    // The two starts at the next cell (advance 6): its top row is 01110.
    assert!(!lit(7, 1) && lit(8, 1) && lit(9, 1) && lit(10, 1) && !lit(11, 1));
    // The zero's slash pixel is lit, so the glyph is not the letter O.
    assert!(lit(13 + 2, 4));
    // Scale 2 doubles the pixels.
    let mut big = Canvas::new(40, 20, BG);
    big.text(0.0, 0.0, "-", 2, RED);
    assert_eq!(big.pixel(0, 6), [200, 40, 40, 255]);
    assert_eq!(big.pixel(9, 7), [200, 40, 40, 255]);
    assert_eq!(big.pixel(10, 6), [10, 20, 30, 255]);
    let (w, h) = big.size();
    assert_eq!(big.into_image().width(), w);
    assert_eq!(h, 20);
}

#[test]
fn nan_geometry_draws_nothing() {
    let mut c = Canvas::new(8, 8, BG);
    c.line(f32::NAN, 0.0, 7.0, 7.0, RED, 2.0, 1.0);
    c.line(0.0, 0.0, 7.0, 7.0, RED, 2.0, f32::NAN);
    for y in 0..8 {
        for x in 0..8 {
            assert_eq!(c.pixel(x, y), [10, 20, 30, 255], "{x},{y}");
        }
    }
}

#[test]
fn polyline_joint_blends_once() {
    let mut c = Canvas::new(40, 16, BG);
    c.polyline(&[(2.0, 8.0), (20.0, 8.0), (38.0, 8.0)], RED, 2.0, 0.5);
    let run = c.pixel(10, 8);
    assert_eq!(run[0], 105);
    assert_eq!(c.pixel(20, 8), run, "a joint is no darker than a run");
    assert_eq!(c.pixel(19, 7), c.pixel(10, 7));
    // Per-segment lines stack at the joint; that is what the polyline avoids.
    let mut s = Canvas::new(40, 16, BG);
    s.line(2.0, 8.0, 20.0, 8.0, RED, 2.0, 0.5);
    s.line(20.0, 8.0, 38.0, 8.0, RED, 2.0, 0.5);
    assert_ne!(s.pixel(20, 8), run);
}

#[test]
fn polyline_leaves_no_scratch_behind() {
    let mut c = Canvas::new(32, 16, BG);
    c.polyline(&[(2.0, 4.0), (30.0, 4.0)], RED, 2.0, 1.0);
    let first = c.pixel(10, 4);
    // A second stroke elsewhere must not be touched by the first one's coverage.
    c.polyline(&[(2.0, 12.0), (30.0, 12.0)], RED, 2.0, 1.0);
    assert_eq!(c.pixel(10, 8), [10, 20, 30, 255]);
    assert_eq!(c.pixel(10, 4), first);
    // A single point is a dot; NaN and an empty list draw nothing.
    let mut d = Canvas::new(16, 16, BG);
    d.polyline(&[(8.0, 8.0)], RED, 4.0, 1.0);
    assert_eq!(d.pixel(8, 8), [200, 40, 40, 255]);
    d.polyline(&[], RED, 4.0, 1.0);
    d.polyline(&[(f32::NAN, 1.0), (4.0, 4.0)], RED, 4.0, 1.0);
    assert_eq!(d.pixel(1, 1), [10, 20, 30, 255]);
}

#[test]
fn glow_polyline_glows_evenly_around_a_joint() {
    let pts = [(4.0, 20.0), (7.0, 20.0), (10.0, 20.0), (36.0, 20.0)];
    let mut c = Canvas::new(40, 40, BG);
    c.glow_polyline(&pts, RED, 1.6, 1.0);
    assert_eq!(c.pixel(20, 14), [10, 20, 30, 255]);
    assert!(c.pixel(20, 17)[0] > 10, "the glow reaches out");
    // Short segments glow no more than a long one.
    assert_eq!(c.pixel(7, 17), c.pixel(25, 17));
    let mut t = Canvas::new(40, 40, BG);
    t.glow_polyline_tinted(&pts, &|x| if x < 20 { RED } else { (0, 0, 200) }, 1.6, 1.0);
    assert!(t.pixel(30, 19)[0] < 10, "the right half is blue");
    assert!(t.pixel(30, 19)[2] > 30);
}

#[test]
fn fill_row_sets_one_row() {
    let mut c = Canvas::new(4, 3, BG);
    c.fill_row(1, |x| (x as u8 * 10, 0, 0));
    assert_eq!(c.pixel(2, 1), [20, 0, 0, 255]);
    assert_eq!(c.pixel(2, 0), [10, 20, 30, 255]);
    c.fill_row(9, |_| RED);
}
