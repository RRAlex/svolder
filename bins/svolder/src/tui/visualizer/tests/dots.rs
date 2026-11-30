// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use crate::tui::visualizer::dots::Dots;

#[test]
fn dots_glyph_bits() {
    let mut dots = Dots::new(1, 1);
    assert_eq!(dots.size_dots(), (2, 4));
    assert_eq!(dots.glyph(0, 0), '\u{2800}');
    assert!(!dots.lit(0, 0));
    let expected = [
        ((0, 0), 0x01),
        ((0, 1), 0x02),
        ((0, 2), 0x04),
        ((1, 0), 0x08),
        ((1, 1), 0x10),
        ((1, 2), 0x20),
        ((0, 3), 0x40),
        ((1, 3), 0x80),
    ];
    for ((x, y), bits) in expected {
        let mut one = Dots::new(1, 1);
        one.set(x, y);
        assert_eq!(one.glyph(0, 0), char::from_u32(0x2800 + bits).unwrap());
        assert!(one.lit(0, 0));
        dots.set(x, y);
    }
    assert_eq!(dots.glyph(0, 0), '\u{28ff}');
}

#[test]
fn dots_set_outside_the_canvas_is_ignored() {
    let mut dots = Dots::new(2, 2);
    dots.set(-1, 0);
    dots.set(0, -1);
    dots.set(4, 0);
    dots.set(0, 8);
    for row in 0..2 {
        for col in 0..2 {
            assert!(!dots.lit(col, row));
        }
    }
}

#[test]
fn dots_line_joins() {
    let mut flat = Dots::new(4, 1);
    flat.line(0.0, 0.0, 7.0, 0.0);
    for col in 0..4 {
        assert_eq!(flat.glyph(col, 0), '\u{2809}', "column {col}");
    }
    let mut slope = Dots::new(4, 2);
    slope.line(0.0, 0.0, 7.0, 7.0);
    let (w, h) = slope.size_dots();
    let lit: Vec<(i32, i32)> = (0..h)
        .flat_map(|y| (0..w).map(move |x| (x, y)))
        .filter(|&(x, y)| {
            let bits = [[0x01, 0x08], [0x02, 0x10], [0x04, 0x20], [0x40, 0x80]];
            let glyph = slope.glyph((x / 2) as u16, (y / 4) as u16) as u32 - 0x2800;
            glyph & bits[(y % 4) as usize][(x % 2) as usize] != 0
        })
        .collect();
    assert_eq!(lit.len(), 8);
    for step in lit.windows(2) {
        assert_eq!(step[1].0 - step[0].0, 1);
        assert_eq!(step[1].1 - step[0].1, 1);
    }
}

#[test]
fn dots_line_ignores_non_finite_ends_and_caps_huge_ones() {
    let mut dots = Dots::new(2, 2);
    dots.line(0.0, 0.0, f32::INFINITY, 0.0);
    dots.line(f32::NAN, 0.0, 3.0, 3.0);
    dots.line(0.0, f32::NEG_INFINITY, 1.0, 1.0);
    for row in 0..2 {
        for col in 0..2 {
            assert!(!dots.lit(col, row));
        }
    }
    // A finite but enormous line returns at once and still lights the canvas it crosses.
    dots.line(0.0, 0.0, 1.0e9, 1.0e9);
    assert!(dots.lit(0, 0));
}
