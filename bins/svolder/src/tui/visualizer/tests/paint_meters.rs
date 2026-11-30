// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The tests of the painted Meters mode.

use svolder_host::vu::Scale;
use svolder_ipc::{ColorDepth, MeterGlow, TuiConfig};

use crate::tui::host::vu::Channel;
use crate::tui::theme::{Rgb, Theme};
use crate::tui::visualizer::paint::meters::{base, dials, geometry, paint};
use crate::tui::visualizer::palette::VisPalette;
use crate::tui::visualizer::raster::Canvas;
use crate::tui::visualizer::text::meters::layout;
use ratatui::layout::Rect;

/// The canvas covers 2 * BW + 2 = 82 cells of 8.78 px at 720 wide.
const BW: u16 = 40;
const W: u32 = 720;
const H: u32 = 180;
const BG: Rgb = (12, 14, 18);

fn palette(name: &str) -> VisPalette {
    let config = TuiConfig {
        palette: name.into(),
        ..TuiConfig::default()
    };
    VisPalette::of(&Theme::from_config(&config, false, ColorDepth::TrueColor))
}

fn channel(ratio: f64) -> Channel {
    Channel {
        ratio,
        deflection: Scale::deflection(ratio),
        lit: false,
    }
}

fn painted(name: &str, glow: MeterGlow, needles: [Option<Channel>; 2]) -> Canvas {
    let mut c = Canvas::new(W, H, BG);
    paint(&mut c, BW, needles, glow, &palette(name));
    c
}

fn rgb(p: [u8; 4]) -> Rgb {
    (p[0], p[1], p[2])
}

/// `from` taken `w` of the way to `to`.
fn mix(from: Rgb, to: Rgb, w: f32) -> Rgb {
    let m = |a: u8, b: u8| (f32::from(a) + (f32::from(b) - f32::from(a)) * w).round() as u8;
    (m(from.0, to.0), m(from.1, to.1), m(from.2, to.2))
}

/// How much of the wash (1 at its centre) reaches pixel `(x, y)` of face `g`.
fn wash_weight(g: &crate::tui::visualizer::paint::meters::Geometry, x: u32, y: u32) -> f32 {
    let (cx, cy) = (g.x + g.width / 2.0, H as f32 * 0.8);
    let dist = (x as f32 + 0.5 - cx).hypot(y as f32 + 0.5 - cy);
    (1.0 - dist / (0.8 * g.width)).max(0.0)
}

fn near(a: Rgb, b: Rgb, tol: i32) -> bool {
    [(a.0, b.0), (a.1, b.1), (a.2, b.2)]
        .iter()
        .all(|&(x, y)| (i32::from(x) - i32::from(y)).abs() <= tol)
}

#[test]
fn zone_pixels_red_only_right_of_0vu() {
    for name in ["red", "amber"] {
        let pal = palette(name);
        let c = painted(name, MeterGlow::Subtle, [None, None]);
        let [left, _] = geometry(W, H, BW);
        let zero = Scale::deflection(1.0) as f32;
        let (zx, zy) = left.at(zero, left.radius() - 2.0);
        let mut seen = 0;
        for y in 0..H {
            for x in 0..W / 2 {
                if rgb(c.pixel(x, y)) == pal.alert() {
                    seen += 1;
                    // The zone's round cap reaches two pixels left of its start.
                    assert!(
                        x as f32 >= zx - 3.0,
                        "{name}: alert pixel at {x},{y} left of 0 VU"
                    );
                }
            }
        }
        assert!(seen > 50, "{name}: the zone is drawn ({seen} pixels)");
        // The arc is in the scale colour, not the alert's (f = 0.3 is left of 0 VU).
        let (x, y) = left.at(0.3, left.radius());
        let hit = (0..25).any(|n| {
            let (px, py) = (x as u32 + n % 5 - 2, y as u32 + n / 5 - 2);
            near(rgb(c.pixel(px, py)), pal.scale(), 25)
        });
        assert!(hit, "{name}: the arc is in the scale colour");
        // No red halo left of 0 VU: 8 to 12 px left of the tick at the zone's radius.
        let dist = |a: Rgb, b: Rgb| {
            let d = |x: u8, y: u8| (f32::from(x) - f32::from(y)).powi(2);
            (d(a.0, b.0) + d(a.1, b.1) + d(a.2, b.2)).sqrt()
        };
        let full = dist(BG, pal.alert());
        let tint = |dx: f32| {
            let p = rgb(c.pixel((zx - dx) as u32, zy as u32));
            1.0 - dist(p, pal.alert()) / full
        };
        // A single halo: beyond the zone's own cap the tint falls to the wash's level.
        let wash = tint(40.0);
        for dx in 8..=12 {
            let extra = tint(dx as f32) - wash;
            assert!(
                extra < 0.08,
                "{name}: red halo {extra} at {dx} px left of 0 VU"
            );
        }
        // One glow pass along the zone: 4 px off its line at mid-zone the tint over the wash
        // stays a single halo's (about 0.16), where a glow per segment stacks to 0.28 and more.
        let mid = (zero + 1.0) / 2.0;
        let (hx, hy) = left.at(mid, left.radius() + 2.0);
        let p = rgb(c.pixel(hx as u32, hy as u32));
        let halo = 1.0 - dist(p, pal.alert()) / full;
        assert!(
            halo - wash < 0.22,
            "{name}: the zone's halo {halo} over {wash} stacks"
        );
    }
}

#[test]
fn needle_angle_at_0vu() {
    let pal = palette("amber");
    let c = painted("amber", MeterGlow::Filament, [Some(channel(1.0)), None]);
    let [left, _] = geometry(W, H, BW);
    let f = Scale::deflection(1.0) as f32;
    let (x, y) = left.at(f, left.radius() * 0.7);
    assert_eq!(
        rgb(c.pixel(x as u32, y as u32)),
        pal.text(),
        "on the needle"
    );
    // The same radius at a different angle is not the needle.
    let (x, y) = left.at(f - 0.2, left.radius() * 0.7);
    assert_ne!(rgb(c.pixel(x as u32, y as u32)), pal.text());
}

#[test]
fn backlight_face_opaque() {
    let pal = palette("amber");
    let c = painted("amber", MeterGlow::Backlight, [None, None]);
    let [left, right] = geometry(W, H, BW);
    for g in [left, right] {
        let corner = c.pixel(g.x as u32 + 1, 1);
        let w = wash_weight(&g, g.x as u32 + 1, 1);
        assert_eq!(
            rgb(corner),
            mix(pal.ramp(0.55), pal.ramp(0.95), w),
            "the face's far corner is the dark ramp with the wash's reach"
        );
        let (cx, cy) = (g.x + g.width * 0.6, H as f32 * 0.7);
        let inner = rgb(c.pixel(cx as u32, cy as u32));
        assert_ne!(inner, BG);
        assert!(
            inner.0 > pal.ramp(0.55).0,
            "the middle is lighter: {inner:?}"
        );
    }
    // The scale is inked dark on the lit face.
    let (x, y) = left.at(0.2, left.radius());
    let ink = pal.backlight_ink();
    let hit = (0..9).any(|n| {
        let (px, py) = (x as u32 + n % 3 - 1, y as u32 + n / 3 - 1);
        near(rgb(c.pixel(px, py)), ink, 25)
    });
    assert!(hit, "the arc is inked dark on the lit face");
}

#[test]
fn subtle_and_filament_wash_the_face() {
    let pal = palette("amber");
    let [left, right] = geometry(W, H, BW);
    let (cx, cy) = (left.x + left.width * 0.75, H as f32 * 0.8);
    for (glow, alpha) in [(MeterGlow::Subtle, 0.18), (MeterGlow::Filament, 0.08)] {
        let c = painted("amber", glow, [None, None]);
        let ramp = pal.ramp(0.6);
        // 0.25 of the face width off the centre, the wash reaches 0.8 of it.
        let w = (1.0 - 0.25 / 0.8) * alpha;
        let want = mix(BG, ramp, w);
        let got = rgb(c.pixel(cx as u32, cy as u32));
        assert!(near(got, want, 2), "{glow:?}: {got:?} vs {want:?}");
        // The corner gets the wash's far reach.
        let w = wash_weight(&left, left.x as u32 + 1, 1) * alpha;
        let corner = rgb(c.pixel(left.x as u32 + 1, 1));
        assert!(
            near(corner, mix(BG, ramp, w), 2),
            "{glow:?} corner {corner:?}"
        );
        // At the face's side column the wash still lifts the pane grey.
        let side = rgb(c.pixel(left.x as u32 + 1, (H as f32 * 0.8) as u32));
        assert!(
            side.0 > BG.0 + 1,
            "{glow:?}: the wash reaches the side: {side:?}"
        );
        // Nothing of the left wash lands in the right face: both faces look alike.
        let (a, b) = (
            c.pixel(left.x as u32 + 1, 100),
            c.pixel(right.x as u32 + 1, 100),
        );
        assert!(near(rgb(a), rgb(b), 1), "{glow:?}: {a:?} vs {b:?}");
    }
}

#[test]
fn glow_sits_around_the_needle_except_on_backlight() {
    let [left, _] = geometry(W, H, BW);
    let f = Scale::deflection(1.0) as f32;
    // A point 4 px off the needle's line, perpendicular to it.
    let (x, y) = left.at(f, left.radius() * 0.7);
    let a = -50f32.to_radians() + 100f32.to_radians() * f;
    let (sx, sy) = ((x + 4.0 * a.cos()) as u32, (y + 4.0 * a.sin()) as u32);
    for glow in [MeterGlow::Subtle, MeterGlow::Filament] {
        let near_needle = painted("amber", glow, [Some(channel(1.0)), None]).pixel(sx, sy);
        let away = painted("amber", glow, [None, None]).pixel(sx, sy);
        assert_ne!(near_needle, away, "{glow:?}: the needle glows");
    }
    let near_needle =
        painted("amber", MeterGlow::Backlight, [Some(channel(1.0)), None]).pixel(sx, sy);
    let away = painted("amber", MeterGlow::Backlight, [None, None]).pixel(sx, sy);
    assert_eq!(near_needle, away, "no glow on backlight");
}

#[test]
fn paint_keeps_the_gap_and_draws_the_edges() {
    // The two columns between the boxes keep the background, with every glow; the four
    // side-edge columns carry a 1 px dim rule at their centres.
    let cell = W as f32 / f32::from(2 * BW + 2);
    let pal = palette("amber");
    for glow in [MeterGlow::Subtle, MeterGlow::Filament, MeterGlow::Backlight] {
        let c = painted("amber", glow, [Some(channel(2.0)), Some(channel(0.5))]);
        for y in 0..H {
            for x in (f32::from(BW) * cell + 1.0) as u32..(f32::from(BW + 2) * cell - 1.0) as u32 {
                assert_eq!(rgb(c.pixel(x, y)), BG, "{glow:?} wrote at {x},{y}");
            }
        }
        for col in [0, BW - 1, BW + 2, 2 * BW + 1] {
            let x = ((f32::from(col) + 0.5) * cell) as u32;
            assert!(
                (0..H).all(|y| near(rgb(c.pixel(x, y)), pal.dim(), 40)),
                "{glow:?}: the edge rule in column {col}"
            );
        }
    }
}

#[test]
fn faces_sit_on_the_interiors() {
    for cols in [80u16, 150] {
        let l = layout(Rect::new(0, 0, cols, 30));
        let n = 2 * l.box_width + 2;
        let cell = 8.0;
        let [a, b] = geometry(u32::from(n) * 8, 90, l.box_width);
        for (k, g) in [a, b].into_iter().enumerate() {
            let first = k as u16 * (l.box_width + 2) + 1;
            let centre = (f32::from(first) + f32::from(l.box_width - 2) / 2.0) * cell;
            assert!(
                (g.x + g.width / 2.0 - centre).abs() < 0.01,
                "{cols} cols, face {k}"
            );
            assert!((g.width - f32::from(l.box_width - 2) * cell).abs() < 0.01);
        }
    }
}

#[test]
fn tiny_canvases_do_not_panic() {
    // Tiny canvases do not panic.
    for (w, h) in [(1, 1), (3, 2), (20, 5)] {
        let mut c = Canvas::new(w, h, BG);
        paint(
            &mut c,
            BW,
            [Some(channel(1.0)), None],
            MeterGlow::Filament,
            &palette("red"),
        );
    }
}

/// A base copied under the dials is the picture `paint` draws in one go, at every glow.
#[test]
fn a_copied_base_under_the_dials_is_the_whole_picture() {
    let pal = palette("amber");
    let needles = [Some(channel(0.3)), Some(channel(0.7))];
    for glow in [MeterGlow::Subtle, MeterGlow::Filament, MeterGlow::Backlight] {
        let whole = painted("amber", glow, needles);
        let mut shared = Canvas::new(W, H, BG);
        base(&mut shared, BW, glow, &pal);
        let mut c = Canvas::new(W, H, (1, 2, 3));
        c.copy_from(&shared);
        dials(&mut c, BW, needles, glow, &pal);
        for y in 0..H {
            for x in 0..W {
                assert_eq!(c.pixel(x, y), whole.pixel(x, y), "{glow:?} at {x},{y}");
            }
        }
    }
}
