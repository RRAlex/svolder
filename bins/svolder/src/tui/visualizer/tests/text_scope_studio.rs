// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The tests of the text Scope and Studio modes.

use std::time::Instant;

use ratatui::buffer::Buffer;
use ratatui::layout::Rect;
use ratatui::style::Color;
use svolder_host::Frame;
use svolder_host::analysis::{BANDS, WAVE_HALF, WAVE_LEN};
use svolder_ipc::{ColorDepth, TuiConfig};

use crate::tui::layout_tier::Tier;
use crate::tui::music::measures::Readout;
use crate::tui::theme::{Role, Theme};
use crate::tui::visualizer::palette::VisPalette;
use crate::tui::visualizer::signal::Signal;
use crate::tui::visualizer::text::{scope, studio};

fn pal(depth: ColorDepth, mono: bool) -> VisPalette {
    let config = TuiConfig {
        palette: "amber".into(),
        ..TuiConfig::default()
    };
    VisPalette::of(&Theme::from_config(&config, mono, depth))
}

fn full() -> VisPalette {
    pal(ColorDepth::TrueColor, false)
}

/// A frame whose waves are one period of a sine over the first `WAVE_HALF / 2` samples.
fn sine_frame(left_amp: f32, right_amp: f32) -> Frame {
    let mut wave = [0i8; WAVE_LEN];
    for i in 0..WAVE_HALF {
        let phase = std::f32::consts::TAU * 4.0 * i as f32 / WAVE_HALF as f32;
        wave[i] = (left_amp * phase.sin() * 127.0) as i8;
        wave[WAVE_HALF + i] = (right_amp * phase.sin() * 127.0) as i8;
    }
    Frame {
        capture_ms: 0,
        left: [40; BANDS],
        right: [40; BANDS],
        levels: [0; 4],
        beat: false,
        bpm: None,
        phase: 0,
        wave,
    }
}

fn signal_with(frame: &Frame, wave: bool) -> Signal {
    let mut signal = Signal::new();
    signal.fold(frame, wave, Instant::now());
    signal
}

fn sine_signal() -> Signal {
    signal_with(&sine_frame(0.8, 0.8), true)
}

fn row_text(buf: &Buffer, y: u16, x0: u16, x1: u16) -> String {
    (x0..x1).map(|x| buf[(x, y)].symbol().to_string()).collect()
}

fn braille_cells(buf: &Buffer, rows: std::ops::Range<u16>, cols: std::ops::Range<u16>) -> usize {
    rows.flat_map(|y| cols.clone().map(move |x| (x, y)))
        .filter(|&(x, y)| {
            let s = buf[(x, y)].symbol();
            s.chars()
                .next()
                .is_some_and(|c| ('\u{2801}'..='\u{28ff}').contains(&c))
        })
        .count()
}

fn readout() -> Readout {
    Readout {
        peak_db: [-4.2, -0.5],
        over: [false, true],
        rms_db: [-14.0, -15.3],
        crest_db: 9.8,
        tp_db: -3.9,
        lufs_m: Some(-12.4),
        lufs_s: Some(-13.1),
        corr: Some(0.55),
        width_pct: Some(30.0),
        balance_db: 0.3,
        centroid_hz: Some(1700.0),
        flatness: Some(0.42),
        bpm: Some(124),
        beat_in_bar: Some(2),
        bar: Some(17),
    }
}

fn empty_readout() -> Readout {
    Readout {
        peak_db: [f32::NEG_INFINITY; 2],
        over: [false; 2],
        rms_db: [f32::NEG_INFINITY; 2],
        crest_db: 0.0,
        tp_db: f32::NEG_INFINITY,
        lufs_m: None,
        lufs_s: None,
        corr: None,
        width_pct: None,
        balance_db: f32::NAN,
        centroid_hz: None,
        flatness: None,
        bpm: None,
        beat_in_bar: None,
        bar: None,
    }
}

fn studio_buf_with(
    pal: &VisPalette,
    w: u16,
    h: u16,
    signal: &Signal,
    readout: &Readout,
    title: &str,
) -> Buffer {
    let area = Rect::new(0, 0, w, h);
    let mut buf = Buffer::empty(area);
    studio::draw(
        &mut buf,
        area,
        signal,
        readout,
        pal,
        Tier::of(Rect::new(0, 0, w, h + 5)),
        title,
    );
    buf
}

fn studio_buf(w: u16, h: u16, signal: &Signal, readout: &Readout) -> Buffer {
    studio_buf_with(&full(), w, h, signal, readout, "Studio")
}

fn named(palette: &str, depth: ColorDepth) -> VisPalette {
    let config = TuiConfig {
        palette: palette.into(),
        ..TuiConfig::default()
    };
    VisPalette::of(&Theme::from_config(&config, false, depth))
}

fn fg_of(style: ratatui::style::Style) -> Color {
    style.fg.unwrap_or(Color::Reset)
}

#[test]
fn scope_sine_draws_in_both_halves() {
    let area = Rect::new(0, 0, 78, 17);
    let mut buf = Buffer::empty(area);
    scope::draw(&mut buf, area, &sine_signal(), &full());
    // 8 rows each, the 17th (middle) row blank
    assert!(braille_cells(&buf, 0..8, 0..78) > 60, "L trace");
    assert!(braille_cells(&buf, 9..17, 0..78) > 60, "R trace");
    assert_eq!(braille_cells(&buf, 8..9, 0..78), 0, "blank middle row");
    // a sine spans most of the half: lit cells near its top and its bottom row
    assert!(braille_cells(&buf, 0..2, 0..78) > 0);
    assert!(braille_cells(&buf, 6..8, 0..78) > 0);
}

#[test]
fn scope_colours_left_and_right() {
    let area = Rect::new(0, 0, 78, 16);
    let mut buf = Buffer::empty(area);
    let p = full();
    scope::draw(&mut buf, area, &sine_signal(), &p);
    let (l, r) = (p.colour(p.left()), p.colour(p.right()));
    assert_ne!(l, r);
    let colours = |rows: std::ops::Range<u16>| {
        rows.flat_map(|y| (0..78).map(move |x| (x, y)))
            .filter(|&(x, y)| buf[(x, y)].symbol() != " ")
            .map(|(x, y)| buf[(x, y)].fg)
            .collect::<Vec<Color>>()
    };
    let top = colours(0..8);
    let bottom = colours(8..16);
    assert!(!top.is_empty() && !bottom.is_empty());
    assert!(top.iter().all(|c| Some(*c) == l));
    assert!(bottom.iter().all(|c| Some(*c) == r));
}

#[test]
fn scope_without_wave_says_so() {
    let area = Rect::new(0, 0, 78, 17);
    let mut buf = Buffer::empty(area);
    scope::draw(
        &mut buf,
        area,
        &signal_with(&sine_frame(0.8, 0.8), false),
        &full(),
    );
    let text = "needs svolderd 0.42.0";
    let y = 8;
    let start = (78 - text.chars().count() as u16) / 2;
    assert_eq!(
        row_text(&buf, y, start, start + text.chars().count() as u16),
        text
    );
    assert_eq!(braille_cells(&buf, 0..17, 0..78), 0);
    let p = full();
    assert_eq!(buf[(start, y)].fg, p.colour(p.dim()).unwrap());
}

#[test]
fn scope_monochrome_reads_by_glyph() {
    let area = Rect::new(0, 0, 40, 10);
    let mut buf = Buffer::empty(area);
    scope::draw(
        &mut buf,
        area,
        &sine_signal(),
        &pal(ColorDepth::TrueColor, true),
    );
    // no colour anywhere; the traces are told apart by the L and R at the start of each half
    for y in 0..10 {
        for x in 0..40 {
            assert_eq!(buf[(x, y)].fg, Color::Reset, "cell {x},{y}");
        }
    }
    assert_eq!(buf[(0, 0)].symbol(), "L");
    assert_eq!(buf[(0, 5)].symbol(), "R");
    assert!(braille_cells(&buf, 0..5, 1..40) > 20);
    assert!(braille_cells(&buf, 5..10, 1..40) > 20);
}

#[test]
fn studio_80x24_matches_layout() {
    let buf = studio_buf(80, 19, &sine_signal(), &readout());
    // scope pane: rows 0..9 across the width; spectrum 0..50 and readout 50..80 below
    let top = row_text(&buf, 0, 0, 80);
    assert!(top.starts_with("┌ Studio · Scope "), "{top}");
    assert_eq!(top.chars().count(), 80);
    assert!(
        top.ends_with(" L over R ─ 21 ms ─ trig ↑ ─ ←→ mode ┐"),
        "{top}"
    );
    assert_eq!(row_text(&buf, 8, 0, 80), format!("└{}┘", "─".repeat(78)));
    let mid = row_text(&buf, 9, 0, 80);
    assert!(mid.starts_with("┌ Spectrum "), "{mid}");
    assert!(mid.contains(" dBFS ┐┌ Readout "), "{mid}");
    assert!(mid.ends_with(" host ┐"), "{mid}");
    for y in 10..18 {
        for x in [0u16, 49, 50, 79] {
            assert_eq!(buf[(x, y)].symbol(), "│", "edge {x},{y}");
        }
    }
    assert_eq!(
        row_text(&buf, 18, 0, 80),
        format!("└{}┘└{}┘", "─".repeat(48), "─".repeat(28))
    );
    // trace rows: L and R labels, no trace under the border
    assert_eq!(row_text(&buf, 1, 1, 3), "L ");
    assert_eq!(row_text(&buf, 4, 1, 3), "R ");
    assert!(braille_cells(&buf, 1..4, 3..77) > 50);
    assert!(braille_cells(&buf, 4..7, 3..77) > 50);
    // the readout copy, one row each
    let line = |y| row_text(&buf, y, 51, 79).trim_end().to_string();
    assert_eq!(line(10), " Peak  L  -4.2  R  -0.5 dB");
    assert_eq!(line(11), " RMS   L -14.0  R -15.3 dB");
    assert_eq!(line(12), " Crest 9.8 dB   TP≈  -3.9");
    assert_eq!(line(13), " LUFS≈ M -12.4  S -13.1");
    assert_eq!(line(14), " Corr -1─────────┃──+1  0.55");
    assert_eq!(line(15), " Width 30 %   Bal R +0.3");
    assert_eq!(line(16), " Cent  1.7 kHz  Flat 0.42");
    assert_eq!(line(17), " 124.0 BPM  ○●○○  bar 17");
    // over is drawn in the alert colour, the quiet channel is not
    let p = full();
    assert_eq!(buf[(51 + 22, 10)].fg, p.colour(p.alert()).unwrap());
    assert_ne!(buf[(51 + 13, 10)].fg, p.colour(p.alert()).unwrap());
}

#[test]
fn studio_ticks_positions() {
    let buf = studio_buf(80, 19, &sine_signal(), &readout());
    // the tick row is the last row inside the scope pane; the trace area is 76 columns from col 3
    let ticks = row_text(&buf, 7, 3, 79);
    for (text, ms) in [
        ("▲0", 0.0f32),
        ("5", 5.0),
        ("10", 10.0),
        ("15", 15.0),
        ("20 ms", 20.0),
    ] {
        let at = (ms / 21.33 * 75.0).round() as usize;
        let found: String = ticks.chars().skip(at).take(text.chars().count()).collect();
        assert_eq!(found, text, "tick {ms} ms at {at}: {ticks:?}");
    }
}

#[test]
fn studio_spectrum_axis_rows() {
    let buf = studio_buf(80, 19, &sine_signal(), &readout());
    // spectrum rows are 10..17: the dB axis on rows 0, 2, 4, 6 of them
    for (row, label) in [(10, "  0 "), (12, "-24 "), (14, "-48 "), (16, "-72 ")] {
        assert_eq!(row_text(&buf, row, 1, 5), label);
    }
    for row in [11, 13, 15] {
        assert_eq!(row_text(&buf, row, 1, 5), "    ");
    }
    // the Hz row: 20 starts on the first spectrum column, 20k ends on the last spectrum column, 1k sits near the middle
    let hz = row_text(&buf, 17, 5, 49);
    assert_eq!(hz.chars().count(), 44);
    assert!(hz.trim_end().ends_with("20k"), "{hz:?}");
    for label in [
        "20", "50", "100", "200", "500", "1k", "2k", "5k", "10k", "20k",
    ] {
        assert!(hz.contains(label), "{label} in {hz:?}");
    }
    for (label, at) in [
        ("20", 0),
        ("50", 6),
        ("100", 9),
        ("200", 13),
        ("500", 19),
        ("1k", 24),
        ("2k", 29),
        ("5k", 34),
        ("10k", 37),
        ("20k", 41),
    ] {
        let found: String = hz.chars().skip(at).take(label.chars().count()).collect();
        assert_eq!(found, label, "{label} at {at} in {hz:?}");
    }
    // the spectrum is filled braille, coloured along the ramp: left and right ends differ
    let p = full();
    let lit = |x: u16| {
        (10..17).find(|&y| buf[(x, y)].symbol() != " " && buf[(x, y)].symbol() != "\u{2800}")
    };
    let (a, b) = (lit(5).unwrap(), lit(48).unwrap());
    assert_ne!(buf[(5, a)].fg, buf[(48, b)].fg);
    assert_eq!(buf[(5, a)].fg, p.colour(p.ramp(0.0)).unwrap());
}

#[test]
fn readout_dashes_without_values() {
    let buf = studio_buf(
        80,
        19,
        &signal_with(&sine_frame(0.8, 0.8), false),
        &empty_readout(),
    );
    let line = |y| row_text(&buf, y, 51, 79).trim_end().to_string();
    assert_eq!(line(10), " Peak  L  -inf  R  -inf dB");
    assert_eq!(line(13), " LUFS≈ M     —  S     —");
    assert_eq!(line(12), format!(" Crest —        TP≈{:>6}", "-inf"));
    assert_eq!(line(14), " Corr  needs svolderd 0.42.0");
    assert_eq!(line(15), " Width —      Bal —");
    assert_eq!(line(16), " Cent  —        Flat —");
    assert_eq!(line(17), " — BPM  ○○○○  bar —");
    // the scope pane says why it is empty, alone and centred: no labels, no ticks
    assert_eq!(row_text(&buf, 4, 29, 50), "needs svolderd 0.42.0");
    assert_eq!(row_text(&buf, 1, 1, 3), "  ");
    assert_eq!(row_text(&buf, 7, 1, 79).trim(), "");
    let p = full();
    assert_eq!(buf[(29, 4)].fg, p.colour(p.dim()).unwrap());
}

#[test]
fn studio_tall_tier_splits_40_60() {
    let buf = studio_buf(120, 40, &sine_signal(), &readout());
    // 40 % of 40 rows is the scope pane (16 rows), the other 24 the spectrum and readout
    assert!(row_text(&buf, 0, 0, 120).starts_with("┌ Studio"));
    assert_eq!(row_text(&buf, 15, 0, 1), "└");
    assert!(row_text(&buf, 16, 0, 120).starts_with("┌ Spectrum"));
    assert_eq!(row_text(&buf, 39, 0, 1), "└");
    // readout is still 30 wide at the right edge, the spectrum takes the rest
    assert_eq!(buf[(90, 16)].symbol(), "┌");
    assert_eq!(buf[(89, 16)].symbol(), "┐");
    assert!(row_text(&buf, 16, 90, 120).starts_with("┌ Readout"));
    // the readout groups get blank rows between them: 8 rows + 4 gaps fit the 22 interior rows
    let text = |y| row_text(&buf, y, 91, 119);
    assert!(text(17).starts_with(" Peak"));
    assert!(text(19).starts_with(" Crest"));
    assert!(text(20).trim().is_empty());
    assert!(text(21).starts_with(" LUFS"));
    assert!(text(22).trim().is_empty());
    assert!(text(23).starts_with(" Corr"));
    assert!(text(24).starts_with(" Width"));
    assert!(text(25).trim().is_empty());
    assert!(text(26).starts_with(" Cent"));
    assert!(text(27).trim().is_empty());
    assert!(text(28).contains("BPM"));
}

#[test]
fn studio_without_wave_keeps_balance() {
    let buf = studio_buf(
        80,
        19,
        &signal_with(&sine_frame(0.8, 0.8), false),
        &readout(),
    );
    let line = |y| row_text(&buf, y, 51, 79).trim_end().to_string();
    assert_eq!(line(14), " Corr  needs svolderd 0.42.0");
    assert_eq!(line(15), " Width —      Bal R +0.3");
    let p = full();
    assert_eq!(buf[(58, 14)].fg, p.colour(p.dim()).unwrap());
}

#[test]
fn studio_corr_bar_keeps_its_width() {
    let with = studio_buf(80, 19, &sine_signal(), &readout());
    let mut none = readout();
    none.corr = None;
    let without = studio_buf(80, 19, &sine_signal(), &none);
    let at = |buf: &Buffer| row_text(buf, 14, 51, 79).find("+1").unwrap();
    assert_eq!(at(&with), at(&without));
    assert_eq!(row_text(&without, 14, 59, 71), "────────────");
}

#[test]
fn studio_title_names_the_scope_pane() {
    let p = full();
    let title = "Visualizer · Auto · Studio";
    let buf = studio_buf_with(&p, 80, 19, &sine_signal(), &readout(), title);
    let top = row_text(&buf, 0, 0, 80);
    assert!(
        top.starts_with("┌ Visualizer · Auto · Studio · Scope "),
        "{top}"
    );
    assert!(
        top.ends_with(" L over R ─ 21 ms ─ trig ↑ ─ ←→ mode ┐"),
        "{top}"
    );
    // a title too long for the whole right side drops the trigger mark first
    let long = "Visualizer · Auto · Studio · Extra words";
    let buf = studio_buf_with(&p, 80, 19, &sine_signal(), &readout(), long);
    let top = row_text(&buf, 0, 0, 80);
    assert!(top.ends_with(" L over R ─ 21 ms ─ ←→ mode ┐"), "{top}");
    assert!(!top.contains("trig"), "{top}");
}

#[test]
fn studio_frames_use_the_rule_and_title_roles() {
    for depth in [
        ColorDepth::TrueColor,
        ColorDepth::Ansi256,
        ColorDepth::Ansi16,
    ] {
        let p = named("neon", depth);
        let buf = studio_buf_with(&p, 80, 19, &sine_signal(), &readout(), "Studio");
        let rule = fg_of(p.role_style(Role::Rule));
        let title = fg_of(p.role_style(Role::Title));
        for (x, y) in [(0, 0), (79, 0), (0, 4), (49, 12), (0, 18)] {
            assert_eq!(buf[(x, y)].fg, rule, "{depth:?} border {x},{y}");
        }
        assert_eq!(buf[(2, 0)].fg, title, "{depth:?} title");
        assert_eq!(buf[(2, 9)].fg, title, "{depth:?} spectrum title");
    }
}

#[test]
fn studio_accent_is_the_dac_accent() {
    let p = named("red", ColorDepth::TrueColor);
    let buf = studio_buf_with(&p, 80, 19, &sine_signal(), &readout(), "Studio");
    assert_eq!(buf[(68, 14)].symbol(), "┃");
    let beat = Some(buf[(68, 14)].fg);
    assert_eq!(beat, p.colour(p.left()));
    assert_ne!(beat, p.colour(p.scale()));
}

#[test]
fn studio_at_16_colours_follows_the_theme() {
    for palette in ["red", "neon", "amber"] {
        let p = named(palette, ColorDepth::Ansi16);
        let buf = studio_buf_with(&p, 80, 19, &sine_signal(), &readout(), "Studio");
        let accent = p.accent_ansi16();
        let text = fg_of(p.role_style(Role::Text));
        let clip = fg_of(p.role_style(Role::MeterClip));
        assert_eq!(buf[(68, 14)].symbol(), "┃", "{palette}");
        assert_eq!(buf[(68, 14)].fg, accent, "{palette} beat");
        assert_eq!(buf[(52, 17)].fg, accent, "{palette} bpm");
        assert_eq!(buf[(73, 10)].fg, clip, "{palette} over");
        assert_eq!(buf[(64, 10)].fg, text, "{palette} text");
        assert_eq!(
            buf[(52, 10)].fg,
            fg_of(p.role_style(Role::Dim)),
            "{palette} dim"
        );
        let fgs = |rows: std::ops::Range<u16>, cols: std::ops::Range<u16>| {
            rows.flat_map(|y| cols.clone().map(move |x| (x, y)))
                .filter(|&(x, y)| braille_cells(&buf, y..y + 1, x..x + 1) == 1)
                .map(|(x, y)| buf[(x, y)].fg)
                .collect::<Vec<Color>>()
        };
        let left = fgs(1..4, 3..77);
        let right = fgs(4..7, 3..77);
        assert!(
            !left.is_empty() && left.iter().all(|c| *c == accent),
            "{palette} L trace"
        );
        assert!(
            !right.is_empty() && right.iter().all(|c| *c == text),
            "{palette} R trace"
        );
        let bar = fg_of(p.role_style(Role::Bar));
        let spectrum = fgs(10..17, 5..49);
        assert!(
            !spectrum.is_empty() && spectrum.iter().all(|c| *c == bar),
            "{palette} spectrum"
        );
    }
    let neon = named("neon", ColorDepth::Ansi16);
    let buf = studio_buf_with(&neon, 80, 19, &sine_signal(), &readout(), "Studio");
    assert_eq!(buf[(68, 14)].fg, Color::LightMagenta);
    assert_eq!(buf[(73, 10)].fg, Color::Red);
    let amber = named("amber", ColorDepth::Ansi16);
    let buf = studio_buf_with(&amber, 80, 19, &sine_signal(), &readout(), "Studio");
    assert_eq!(buf[(64, 10)].fg, Color::Gray);
}
