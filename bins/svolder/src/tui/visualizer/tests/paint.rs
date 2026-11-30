// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The tests of the picture painters.

use std::time::Instant;

use svolder_host::Frame;
use svolder_host::analysis::{BANDS, WAVE_HALF, WAVE_LEN};
use svolder_ipc::{ColorDepth, TuiConfig};

use crate::tui::theme::{Rgb, Theme};
use crate::tui::visualizer::paint::{bars, scope, studio, waterfall};
use crate::tui::visualizer::palette::VisPalette;
use crate::tui::visualizer::raster::Canvas;
use crate::tui::visualizer::signal::{BARS, Bar, Signal};

const BLACK: Rgb = (0, 0, 0);

fn pal() -> VisPalette {
    let config = TuiConfig {
        palette: "amber".into(),
        ..TuiConfig::default()
    };
    VisPalette::of(&Theme::from_config(&config, false, ColorDepth::TrueColor))
}

fn frame(byte: u8, amp: f32) -> Frame {
    let mut wave = [0i8; WAVE_LEN];
    for i in 0..WAVE_HALF {
        let phase = std::f32::consts::TAU * 4.0 * i as f32 / WAVE_HALF as f32;
        wave[i] = (amp * phase.sin() * 127.0) as i8;
        wave[WAVE_HALF + i] = (amp * phase.sin() * 127.0) as i8;
    }
    Frame {
        capture_ms: 0,
        left: [byte; BANDS],
        right: [byte; BANDS],
        levels: [0; 4],
        beat: false,
        bpm: None,
        phase: 0,
        wave,
    }
}

fn signal(frames: &[Frame]) -> Signal {
    let mut signal = Signal::new();
    for f in frames {
        signal.fold(f, true, Instant::now());
    }
    signal
}

fn rgb(p: [u8; 4]) -> Rgb {
    (p[0], p[1], p[2])
}

fn mix(a: Rgb, b: Rgb, f: f32) -> [f32; 3] {
    [
        f32::from(a.0) + (f32::from(b.0) - f32::from(a.0)) * f,
        f32::from(a.1) + (f32::from(b.1) - f32::from(a.1)) * f,
        f32::from(a.2) + (f32::from(b.2) - f32::from(a.2)) * f,
    ]
}

fn near(p: [u8; 4], want: [f32; 3], tol: f32) -> bool {
    (0..3).all(|k| (f32::from(p[k]) - want[k]).abs() <= tol)
}

fn count(c: &Canvas, rows: std::ops::Range<u32>, colour: Rgb) -> usize {
    let (w, _) = c.size();
    rows.flat_map(|y| (0..w).map(move |x| (x, y)))
        .filter(|&(x, y)| rgb(c.pixel(x, y)) == colour)
        .count()
}

#[test]
fn scope_traces_sit_in_their_halves() {
    let pal = pal();
    assert_ne!(pal.left(), pal.right());
    let mut c = Canvas::new(200, 100, BLACK);
    scope::paint(&mut c, &signal(&[frame(40, 0.9)]), &pal);
    assert!(count(&c, 0..50, pal.left()) > 20, "left trace on top");
    assert_eq!(count(&c, 50..100, pal.left()), 0);
    assert!(count(&c, 50..100, pal.right()) > 20, "right trace below");
    assert_eq!(count(&c, 0..50, pal.right()), 0);
}

#[test]
fn scope_afterglow_is_faint() {
    let pal = pal();
    let mut c = Canvas::new(200, 100, BLACK);
    // The newest trace is flat, the one before it a loud sine.
    scope::paint(&mut c, &signal(&[frame(40, 0.9), frame(40, 0.0)]), &pal);
    let centre = 25;
    let mut best = 0.0f32;
    for y in 0..50u32 {
        if y.abs_diff(centre) <= 8 {
            continue;
        }
        for x in 0..200 {
            let p = c.pixel(x, y);
            let frac = (0..3)
                .map(|k| {
                    f32::from(p[k])
                        / f32::from([pal.left().0, pal.left().1, pal.left().2][k].max(1))
                })
                .fold(0.0, f32::max);
            best = best.max(frac);
        }
    }
    // One window's alpha: a joint is blended once, so no pixel is brighter.
    let want = 0.22 * (1.0 - 1.0 / 6.0);
    assert!(best > 0.15, "an afterglow is drawn at k=1: {best}");
    assert!(best <= want + 0.03, "afterglow stays faint: {best}");
}

#[test]
fn studio_scope_is_the_scope() {
    let pal = pal();
    let s = signal(&[frame(40, 0.9)]);
    let (mut a, mut b) = (Canvas::new(120, 60, BLACK), Canvas::new(120, 60, BLACK));
    scope::paint(&mut a, &s, &pal);
    studio::scope(&mut b, &s, &pal);
    assert!(count(&b, 0..30, pal.left()) > 10);
    assert_eq!(count(&a, 0..60, pal.left()), count(&b, 0..60, pal.left()));
}

#[test]
fn spectrum_grid_and_area() {
    let pal = pal();
    let bg = pal.pane();
    // Silence: only the grid, rows 0, 30, 60 and 90 of a 91-row canvas.
    let mut c = Canvas::new(100, 91, bg);
    studio::spectrum(&mut c, &signal(&[frame(0, 0.0)]), &pal);
    assert!(near(c.pixel(50, 30), mix(bg, pal.dim(), 0.25), 1.5));
    assert!(near(c.pixel(50, 60), mix(bg, pal.dim(), 0.25), 1.5));
    assert_eq!(rgb(c.pixel(50, 45)), bg);

    // Full scale: the area at 45 % of the ramp, the top line brighter.
    let mut c = Canvas::new(100, 91, bg);
    studio::spectrum(&mut c, &signal(&[frame(255, 0.0)]), &pal);
    let ramp = pal.ramp(50.0 / 99.0);
    assert!(near(c.pixel(50, 10), mix(bg, ramp, 0.45), 2.5));
    let top = c.pixel(50, 0);
    let dist = |p: [u8; 4]| {
        (0..3)
            .map(|k| (f32::from(p[k]) - mix(bg, ramp, 1.0)[k]).abs())
            .sum::<f32>()
    };
    assert!(
        dist(top) < dist(c.pixel(50, 10)),
        "the top line is brighter"
    );
}

fn bars_at(byte: u8) -> [Bar; BARS] {
    signal(&[frame(byte, 0.0)]).bars()
}

#[test]
fn bars_lit_ghost_and_peak() {
    let pal = pal();
    let bg = pal.pane();
    let b = bars_at(128);
    let lit = (b[0].level * 30.0).round() as usize;
    assert!((2..28).contains(&lit), "a middle level: {lit}");
    let mut c = Canvas::new(780, 300, bg);
    bars::paint(&mut c, &b, &pal);
    // Segment s: 10 px tall, its middle at y = 300 - 10 s - 5 + 0.
    let mid = |s: usize| 300 - 10 * s as u32 - 5;
    assert_eq!(rgb(c.pixel(10, mid(0))), pal.bar_segment(0, 30));
    // A ghost above the peak: its lit colour at 10 %.
    let top = bars_ghost_probe(&b);
    assert!(near(
        c.pixel(10, mid(top)),
        mix(bg, pal.bar_segment(top, 30), 0.10),
        1.5
    ));
    // The peak is the segment above the lit ones, off-white at 85 %.
    let peak = (b[0].peak * 30.0).round() as usize;
    let ghost = mix(bg, pal.bar_segment(peak, 30), 0.10);
    let ghost = (
        ghost[0].round() as u8,
        ghost[1].round() as u8,
        ghost[2].round() as u8,
    );
    assert!(near(
        c.pixel(10, mid(peak)),
        mix(ghost, (242, 240, 234), 0.85),
        2.0
    ));
    // The gap between two bars stays the pane.
    assert_eq!(rgb(c.pixel(25, mid(0))), bg);
}

#[test]
fn bars_glow_fills_the_gap_between_lit_segments() {
    let pal = pal();
    let bg = pal.pane();
    let b = bars_at(128);
    let mut c = Canvas::new(780, 300, bg);
    bars::paint(&mut c, &b, &pal);
    // Segments 0 and 1 are lit: the gap row between them (y 290) takes the glow.
    let gap = c.pixel(10, 290);
    assert!(gap[0] > bg.0 + 8, "gap between lit segments glows: {gap:?}");
    let colour = pal.bar_segment(0, 30);
    assert!(
        f32::from(gap[0]) < f32::from(colour.0) * 0.5,
        "but stays dim"
    );
    // The gap between two unlit segments well above the peak is the ghosts' only.
    let peak = (b[0].peak * 30.0).round() as usize;
    let top = (peak + 5).min(28);
    let y = 300 - 10 * top as u32 - 5 - 5;
    assert_eq!(rgb(c.pixel(10, y)), bg, "no glow above the peak");
    // Beside the bar, past the glow's reach, stays the pane.
    assert_eq!(rgb(c.pixel(26, 295)), bg);
}

#[test]
fn bars_peak_only_between_zero_and_full() {
    let pal = pal();
    let bg = pal.pane();
    let mut b = bars_at(0);
    // A tiny peak rounds to segment 0: no peak segment.
    b[0].level = 0.0;
    b[0].peak = 0.01;
    let mut c = Canvas::new(780, 300, bg);
    bars::paint(&mut c, &b, &pal);
    let ghost = mix(bg, pal.bar_segment(0, 30), 0.10);
    assert!(near(c.pixel(10, 295), ghost, 1.5), "no peak in segment 0");
    // A full-scale peak is no peak segment over the top alert segment.
    b[0].level = 1.0;
    b[0].peak = 1.0;
    let mut c = Canvas::new(780, 300, bg);
    bars::paint(&mut c, &b, &pal);
    assert_eq!(rgb(c.pixel(10, 5)), pal.bar_segment(29, 30));
}

#[test]
fn waterfall_blends_steps_in_y() {
    let pal = pal();
    let rows = vec![vec![0.0; 4], vec![1.0; 4]];
    let mut c = Canvas::new(4, 40, BLACK);
    waterfall::paint(&mut c, &rows, &pal);
    assert_eq!(rgb(c.pixel(1, 0)), pal.heat(0.0));
    assert_eq!(rgb(c.pixel(1, 39)), pal.heat(1.0));
    let mid = c.pixel(1, 20);
    assert_ne!(rgb(mid), pal.heat(0.0));
    assert_ne!(rgb(mid), pal.heat(1.0), "a row between steps is a blend");
    let ys: Vec<u8> = (0..40).map(|y| c.pixel(1, y)[0]).collect();
    assert!(
        ys.iter().collect::<std::collections::BTreeSet<_>>().len() > 4,
        "a smooth ramp, not bands: {ys:?}"
    );
}

fn bars_ghost_probe(b: &[Bar; BARS]) -> usize {
    let peak = (b[0].peak * 30.0).round() as usize;
    (peak + 3).min(29)
}

#[test]
fn bars_are_twenty_six_across() {
    let pal = pal();
    let b = bars_at(255);
    let mut c = Canvas::new(780, 300, pal.pane());
    bars::paint(&mut c, &b, &pal);
    // Every bar's pitch of 30 px has a lit bottom segment.
    for i in 0..BARS as u32 {
        assert_eq!(
            rgb(c.pixel(i * 30 + 10, 295)),
            pal.bar_segment(0, 30),
            "bar {i}"
        );
    }
}

#[test]
fn waterfall_pixel_per_column_and_step() {
    let pal = pal();
    let rows = vec![vec![0.0, 1.0, 0.0, 1.0], vec![1.0, 0.0, 1.0, 0.0]];
    let mut c = Canvas::new(8, 4, BLACK);
    waterfall::paint(&mut c, &rows, &pal);
    assert_eq!(rgb(c.pixel(0, 0)), pal.pane(), "heat at 0 is the pane grey");
    assert_eq!(rgb(c.pixel(2, 0)), pal.heat(1.0));
    assert_eq!(rgb(c.pixel(0, 3)), pal.heat(1.0), "older step lower");
    assert_eq!(rgb(c.pixel(2, 3)), pal.pane());
}

#[test]
fn waterfall_without_rows_leaves_the_canvas() {
    let mut c = Canvas::new(8, 4, BLACK);
    waterfall::paint(&mut c, &[], &pal());
    assert_eq!(rgb(c.pixel(3, 2)), BLACK);
}

#[test]
fn painters_hold_at_odd_sizes() {
    let pal = pal();
    let s = signal(&[frame(200, 0.8), frame(120, 0.5)]);
    let rows = s.waterfall(16, 8);
    for (w, h) in [(1, 1), (7, 3), (1024, 512)] {
        let paints: [&dyn Fn(&mut Canvas); 5] = [
            &|c| scope::paint(c, &s, &pal),
            &|c| studio::scope(c, &s, &pal),
            &|c| studio::spectrum(c, &s, &pal),
            &|c| bars::paint(c, &s.bars(), &pal),
            &|c| waterfall::paint(c, &rows, &pal),
        ];
        for paint in paints {
            let mut c = Canvas::new(w, h, pal.pane());
            paint(&mut c);
            assert_eq!(c.size(), (w, h));
            assert_eq!(c.pixel(0, 0)[3], 255, "the canvas stays opaque");
        }
    }
}
