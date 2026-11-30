// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The text Waterfall's cost on the wire: the bytes a terminal is sent for each step of music.

use std::cell::RefCell;
use std::io::Write;
use std::rc::Rc;
use std::time::{Duration, Instant};

use ratatui::buffer::Buffer;
use ratatui::layout::Rect;
use ratatui::style::Color;
use ratatui::{Terminal, TerminalOptions, Viewport};
use svolder_host::analysis::{BANDS, WAVE_LEN};
use svolder_host::{Analyser, Frame};
use svolder_ipc::{ColorDepth, TuiConfig};

use ratatui::widgets::{Block, Borders, Paragraph, Widget};

use crate::tui::terminal::FrameBackend;
use crate::tui::theme::Theme;
use crate::tui::visualizer::palette::VisPalette;
use crate::tui::visualizer::signal::Signal;
use crate::tui::visualizer::text::waterfall::{self, Shown, pairs};

const RATE: u32 = 48_000;

fn palette(name: &str) -> VisPalette {
    let config = TuiConfig {
        palette: name.into(),
        ..TuiConfig::default()
    };
    VisPalette::of(&Theme::from_config(&config, false, ColorDepth::TrueColor))
}

fn rgb((r, g, b): (u8, u8, u8)) -> Color {
    Color::Rgb(r, g, b)
}

/// A frame whose every band reads `byte`.
fn flat(byte: u8, capture_ms: u64) -> Frame {
    Frame {
        capture_ms,
        left: [byte; BANDS],
        right: [byte; BANDS],
        levels: [0; 4],
        beat: false,
        bpm: None,
        phase: 0,
        wave: [0; WAVE_LEN],
    }
}

/// A signal of the steps `bytes`, oldest first: each frame is a step.
fn steps_of(bytes: &[u8]) -> Signal {
    let mut signal = Signal::new();
    let now = Instant::now();
    for (i, byte) in bytes.iter().enumerate() {
        signal.fold(&flat(*byte, i as u64 * 33), false, now);
    }
    signal
}

fn draw(signal: &Signal, pal: &VisPalette, w: u16, h: u16) -> Buffer {
    let area = Rect::new(0, 0, w, h);
    let mut buf = Buffer::empty(area);
    waterfall::draw(&mut buf, area, signal, pal);
    buf
}

/// The (upper, lower) colours of the cell at column 3 of `row`.
fn halves(buf: &Buffer, row: u16) -> (Color, Color) {
    let cell = &buf[(3, row)];
    (cell.fg, cell.bg)
}

/// A true-colour waterfall cell's colour for level `v`: the heat of the nearest of the
/// [`waterfall::HEAT_LEVELS`] levels.
fn quantised(pal: &VisPalette, v: f64) -> Color {
    let top = f64::from(waterfall::HEAT_LEVELS - 1);
    rgb(pal.heat((v * top).round() / top))
}

#[test]
fn true_colour_cells_take_32_heat_levels() {
    assert_eq!(waterfall::HEAT_LEVELS, 32);
    for name in ["amber", "ice"] {
        let pal = palette(name);
        let mut seen = std::collections::BTreeSet::new();
        for byte in 0..=255u8 {
            let signal = steps_of(&[byte, byte]);
            let v = f64::from(signal.waterfall(10, 1)[0][3]);
            let cell = &draw(&signal, &pal, 10, 2)[(3, 0)];
            assert_eq!(cell.fg, quantised(&pal, v), "{name} at {byte}");
            assert_eq!(cell.bg, quantised(&pal, v), "{name} at {byte}");
            seen.insert(format!("{:?}", cell.fg));
        }
        assert!(seen.len() <= 32, "{name}: {} colours", seen.len());
        // silence is the pane, full scale the ramp's end
        assert_eq!(
            draw(&steps_of(&[0, 0]), &pal, 10, 2)[(3, 0)].fg,
            rgb(pal.heat(0.0))
        );
        assert_eq!(
            draw(&steps_of(&[255, 255]), &pal, 10, 2)[(3, 0)].fg,
            rgb(pal.heat(1.0))
        );
    }
}

#[test]
fn cells_at_256_colours_keep_the_whole_ramp() {
    let config = TuiConfig {
        palette: "amber".into(),
        ..TuiConfig::default()
    };
    let pal = VisPalette::of(&Theme::from_config(&config, false, ColorDepth::Ansi256));
    for byte in [37u8, 130, 201] {
        let signal = steps_of(&[byte, byte]);
        let v = f64::from(signal.waterfall(10, 1)[0][3]);
        let cell = &draw(&signal, &pal, 10, 2)[(3, 0)];
        assert_eq!(Some(cell.fg), pal.colour(pal.heat(v)), "at {byte}");
    }
}

#[test]
fn the_signal_counts_its_steps() {
    assert_eq!(steps_of(&[]).steps_seen(), 0);
    assert_eq!(steps_of(&[10, 20, 30]).steps_seen(), 3);
    // more steps than are kept still count
    assert_eq!(steps_of(&[5; 300]).steps_seen(), 300);
}

#[test]
fn rows_hold_whole_pairs_of_steps() {
    let pal = palette("amber");
    let heat = |byte: u8| quantised(&pal, f64::from(byte) / 255.0);
    let (a, b, c, d) = (0u8, 255u8, 102u8, 204u8);
    // Four steps: the newest pair on top, newer step in the upper half.
    let even = draw(&steps_of(&[a, b, c, d]), &pal, 10, 3);
    assert_eq!(halves(&even, 0), (heat(d), heat(c)));
    assert_eq!(halves(&even, 1), (heat(b), heat(a)));
    // A fifth step starts a row of its own, both halves the newest step, and the rows under
    // it stay as they were.
    let odd = draw(&steps_of(&[a, b, c, d, b]), &pal, 10, 3);
    assert_eq!(halves(&odd, 0), (heat(b), heat(b)));
    assert_eq!(halves(&odd, 1), (heat(d), heat(c)));
    assert_eq!(halves(&odd, 2), (heat(b), heat(a)));
}

/// A small pseudo-random source, the same numbers every run.
struct Noise(u64);

impl Noise {
    fn next(&mut self) -> f32 {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        ((self.0 >> 40) as f32 / (1u64 << 24) as f32) * 2.0 - 1.0
    }
}

/// `seconds` of music-like sound, interleaved stereo: a chord a second with its harmonics and a
/// bass note, a kick on every beat at 124 bpm with a snare on every second, hats between, and a
/// slow sweep high up.
fn music(seconds: f32) -> Vec<f32> {
    use std::f32::consts::TAU;
    const CHORDS: [[f32; 3]; 4] = [
        [220.0, 277.2, 329.6],
        [196.0, 246.9, 293.7],
        [174.6, 220.0, 261.6],
        [196.0, 246.9, 311.1],
    ];
    let beat = 60.0 / 124.0;
    let mut noise = Noise(7);
    (0..(RATE as f32 * seconds) as usize)
        .flat_map(|n| {
            let t = n as f32 / RATE as f32;
            let chord = CHORDS[(t as usize) % CHORDS.len()];
            let tc = t.fract();
            let env = (tc / 0.02).min(1.0) * (-tc * 1.2).exp();
            let mut s = 0.0;
            for f in chord {
                for (h, a) in [(1.0, 0.08), (2.0, 0.04), (3.0, 0.025), (5.0, 0.012)] {
                    s += a * env * (TAU * f * h * tc + h).sin();
                }
            }
            s += 0.15 * env * (TAU * chord[0] / 2.0 * tc).sin();
            let k = (t / beat) as usize;
            let tk = t - k as f32 * beat;
            if tk < 0.3 {
                s += 0.6
                    * (TAU * (50.0 + 80.0 * (-tk * 30.0).exp()) * tk).sin()
                    * (-tk * 12.0).exp();
                if k % 2 == 1 {
                    s += 0.25 * noise.next() * (-tk * 18.0).exp();
                }
            }
            let th = (t - beat / 4.0).rem_euclid(beat / 2.0);
            if th < 0.08 {
                s += 0.08 * noise.next() * (-th * 60.0).exp();
            }
            s += 0.03 * (TAU * (2000.0 * t + 600.0 * (TAU * t / 4.0).sin())).sin();
            let s = (s * 0.8).clamp(-1.0, 1.0);
            [s, s]
        })
        .collect()
}

/// The frames of [`music`], as the capture's analyser makes them (30 a second).
fn music_frames(seconds: f32) -> Vec<Frame> {
    Analyser::new(RATE).push(&music(seconds))
}

/// What a terminal is sent, kept where the test can read it while the backend writes on.
#[derive(Clone, Default)]
struct Wire(Rc<RefCell<Vec<u8>>>);

impl Write for Wire {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.0.borrow_mut().extend_from_slice(buf);
        Ok(buf.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

impl Wire {
    fn len(&self) -> usize {
        self.0.borrow().len()
    }
}

/// The bytes a terminal is sent for each frame of `frames` drawn into a waterfall pane of `area`
/// (its place on a terminal), from the first frame after `warm` frames on; with `scrolled`, the
/// rows are moved by [`waterfall::scroll`] before each frame, as the loop does.
fn bytes_per_frame(
    area: Rect,
    pal: &VisPalette,
    frames: &[Frame],
    warm: usize,
    scrolled: bool,
) -> Vec<usize> {
    let wire = Wire::default();
    let mut terminal = Terminal::with_options(
        FrameBackend::new(wire.clone()),
        TerminalOptions {
            viewport: Viewport::Fixed(area),
        },
    )
    .expect("a terminal over a vector");
    let mut signal = Signal::new();
    let start = Instant::now();
    let mut sent = Vec::new();
    let mut shown: Option<Shown> = None;
    for (i, frame) in frames.iter().enumerate() {
        signal.fold(frame, false, start + Duration::from_millis(i as u64 * 33));
        let before = wire.len();
        let now_pairs = pairs(signal.steps_seen());
        if let Some(shown) = shown.as_mut().filter(|_| scrolled) {
            waterfall::scroll(&mut terminal, shown, area, now_pairs).expect("a scroll");
        }
        let drawn = terminal
            .draw(|f| {
                waterfall::draw(f.buffer_mut(), area, &signal, pal);
            })
            .expect("a draw");
        shown = Some(Shown::of(area, now_pairs, &drawn));
        if i >= warm {
            sent.push(wire.len() - before);
        }
    }
    sent
}

/// The mean bytes per step of [`bytes_per_frame`] (each frame is a step).
fn per_step(sent: &[usize]) -> usize {
    sent.iter().sum::<usize>() / sent.len()
}

#[test]
fn a_step_at_120_by_40_sends_a_row_not_the_pane() {
    // The pane of a 120x40 terminal; 20 s of music, the first 10 s filling it.
    let frames = music_frames(20.0);
    let area = Rect::new(2, 5, 116, 30);
    for name in ["amber", "ice"] {
        let pal = palette(name);
        let scrolled = per_step(&bytes_per_frame(area, &pal, &frames, 300, true));
        let repainted = per_step(&bytes_per_frame(area, &pal, &frames, 300, false));
        // About 2.7 KB a step against about 50 KB when every row is sent again.
        assert!(scrolled < 4_000, "{name}: {scrolled} bytes a step");
        assert!(
            repainted > 10 * scrolled,
            "{name}: {repainted} against {scrolled}"
        );
    }
}

/// A ratatui colour as the vt100 parser reads it back.
fn vt_colour(colour: Color) -> vt100::Color {
    match colour {
        Color::Reset => vt100::Color::Default,
        Color::Rgb(r, g, b) => vt100::Color::Rgb(r, g, b),
        Color::Indexed(i) => vt100::Color::Idx(i),
        other => panic!("the test screen draws no named colour: {other:?}"),
    }
}

/// Where `screen` (as the parser read the bytes) and `want` differ: the first cell, if any.
fn first_difference(screen: &vt100::Screen, want: &Buffer) -> Option<String> {
    for y in 0..want.area.height {
        for x in 0..want.area.width {
            let cell = &want[(want.area.x + x, want.area.y + y)];
            let got = screen.cell(want.area.y + y, want.area.x + x)?;
            let symbol = match got.contents() {
                "" => " ",
                text => text,
            };
            if symbol != cell.symbol()
                || got.fgcolor() != vt_colour(cell.fg)
                || got.bgcolor() != vt_colour(cell.bg)
            {
                return Some(format!(
                    "({x}, {y}): got {symbol:?} {:?}/{:?}, want {:?} {:?}/{:?}",
                    got.fgcolor(),
                    got.bgcolor(),
                    cell.symbol(),
                    cell.fg,
                    cell.bg
                ));
            }
        }
    }
    None
}

/// What a test screen shows: a line of text on top and at the bottom, and between them a
/// bordered pane `pane_rows` high holding the waterfall, or other words in its place, with or
/// without a box over its middle. Answers the waterfall's cells when it drew one.
#[derive(Clone, Copy)]
struct Look {
    pane_rows: u16,
    waterfall: bool,
    boxed: bool,
}

fn paint(buf: &mut Buffer, look: Look, signal: &Signal, pal: &VisPalette) -> Option<Rect> {
    let area = buf.area;
    let grey = Color::Rgb(40, 40, 40);
    Paragraph::new("header")
        .style(ratatui::style::Style::default().fg(Color::Rgb(200, 200, 200)))
        .render(Rect { height: 1, ..area }, buf);
    let pane = Rect::new(area.x, area.y + 1, area.width, look.pane_rows);
    let block = Block::default().borders(Borders::ALL).border_style(
        ratatui::style::Style::default()
            .fg(Color::Rgb(90, 90, 90))
            .bg(grey),
    );
    let inner = block.inner(pane);
    block.render(pane, buf);
    Paragraph::new("now playing").render(Rect::new(area.x, pane.bottom(), area.width, 1), buf);
    if !look.waterfall {
        Paragraph::new("bars").render(inner, buf);
        return None;
    }
    waterfall::draw(buf, inner, signal, pal);
    if look.boxed {
        let middle = Rect::new(inner.x + 4, inner.y + 2, 12, 3).intersection(inner);
        ratatui::widgets::Clear.render(middle, buf);
        Block::default().borders(Borders::ALL).render(middle, buf);
    }
    Some(inner)
}

/// Draw `frames` the way the loop does, scrolling the waterfall before each frame that draws it
/// again, and check after every frame that a terminal reading the bytes shows exactly what a
/// full draw of that frame would. `look_at` gives the screen for frame `i`, `draws_at` whether
/// frame `i` is drawn at all, and `between` whether another frame of other words is drawn
/// just before it. Answers the rows scrolled in all.
fn replay(
    frames: &[Frame],
    pal: &VisPalette,
    size: (u16, u16),
    look_at: impl Fn(usize) -> Look,
    draws_at: impl Fn(usize) -> bool,
    between: impl Fn(usize) -> bool,
) -> u32 {
    let wire = Wire::default();
    let area = Rect::new(0, 0, size.0, size.1);
    let mut terminal = Terminal::with_options(
        FrameBackend::new(wire.clone()),
        TerminalOptions {
            viewport: Viewport::Fixed(area),
        },
    )
    .expect("a terminal over a vector");
    let mut parser = vt100::Parser::new(
        size.1.try_into().expect("rows"),
        size.0.try_into().expect("columns"),
        0,
    );
    let mut read = 0;
    let mut signal = Signal::new();
    let start = Instant::now();
    let mut shown: Option<Shown> = None;
    let mut moved = 0u32;
    for (i, frame) in frames.iter().enumerate() {
        signal.fold(frame, false, start + Duration::from_millis(i as u64 * 33));
        if between(i) {
            terminal
                .draw(|f| Paragraph::new("a walk").render(f.area(), f.buffer_mut()))
                .expect("a draw");
        }
        if !draws_at(i) {
            continue;
        }
        let look = look_at(i);
        let mut want = Buffer::empty(area);
        let cells = paint(&mut want, look, &signal, pal);
        let now_pairs = pairs(signal.steps_seen());
        let mut kept = shown.take();
        if let (Some(before), Some(cells)) = (kept.as_mut(), cells) {
            moved += u32::from(
                waterfall::scroll(&mut terminal, before, cells, now_pairs).expect("a scroll"),
            );
        }
        let drawn = terminal
            .draw(|f| {
                paint(f.buffer_mut(), look, &signal, pal);
            })
            .expect("a draw");
        shown = cells.map(|cells| match kept {
            Some(old) => old.again(cells, now_pairs, &drawn),
            None => Shown::of(cells, now_pairs, &drawn),
        });
        let bytes = wire.0.borrow()[read..].to_vec();
        read += bytes.len();
        parser.process(&bytes);
        if let Some(why) = first_difference(parser.screen(), &want) {
            panic!("frame {i}: the terminal shows other than a full draw at {why}");
        }
    }
    moved
}

#[test]
fn scrolled_frames_show_what_full_draws_would() {
    let frames = music_frames(30.0);
    let pal = palette("amber");
    let plain = Look {
        pane_rows: 16,
        waterfall: true,
        boxed: false,
    };
    // Drawn every frame, every second or third, and now and then not for a while; another
    // mode for a stretch, a box over the pane, a taller pane, and other frames in between.
    let moved = replay(
        &frames,
        &pal,
        (60, 20),
        |i| match i {
            200..230 => Look {
                waterfall: false,
                ..plain
            },
            300..340 => Look {
                boxed: true,
                ..plain
            },
            400..500 => Look {
                pane_rows: 17,
                ..plain
            },
            _ => plain,
        },
        |i| match i {
            0..100 => true,
            100..200 => i % 3 != 1,
            600..640 => i % 13 == 0,
            _ => i % 2 == 0 || i % 7 == 0,
        },
        |i| i == 550 || i == 551,
    );
    // 30 s is 450 steps, 225 pairs: most of them move by a scroll.
    assert!(moved > 180, "the waterfall scrolled {moved} rows in 30 s");
}

/// A terminal resized while the waterfall falls, as the loop meets it: the backend's size
/// changes between frames, the scroll goes out before the frame finds it, and the frame's
/// autoresize clears the screen and draws it whole. ratatui's own test terminal models the
/// scroll and the clear; after every frame it shows what a whole draw would.
#[test]
fn a_resized_terminal_draws_whole_again() {
    let frames = music_frames(12.0);
    let pal = palette("ice");
    let look = Look {
        pane_rows: 10,
        waterfall: true,
        boxed: false,
    };
    let mut terminal =
        Terminal::new(ratatui::backend::TestBackend::new(40, 14)).expect("a terminal");
    let mut signal = Signal::new();
    let start = Instant::now();
    let mut shown: Option<Shown> = None;
    let mut moved = 0u32;
    for (i, frame) in frames.iter().enumerate() {
        signal.fold(frame, false, start + Duration::from_millis(i as u64 * 33));
        match i {
            200 => terminal.backend_mut().resize(40, 13),
            260 => terminal.backend_mut().resize(52, 16),
            _ => {}
        }
        let size = terminal.backend().buffer().area;
        let mut want = Buffer::empty(size);
        let cells = paint(&mut want, look, &signal, &pal);
        let now_pairs = pairs(signal.steps_seen());
        let mut kept = shown.take();
        if let (Some(before), Some(cells)) = (kept.as_mut(), cells) {
            moved += u32::from(
                waterfall::scroll(&mut terminal, before, cells, now_pairs).expect("a scroll"),
            );
        }
        let drawn = terminal
            .draw(|f| {
                paint(f.buffer_mut(), look, &signal, &pal);
            })
            .expect("a draw");
        shown = cells.map(|cells| match kept {
            Some(old) => old.again(cells, now_pairs, &drawn),
            None => Shown::of(cells, now_pairs, &drawn),
        });
        assert_eq!(terminal.backend().buffer(), &want, "frame {i}");
    }
    // 12 s is 90 pairs: all but the ones the resizes land on move by a scroll.
    assert!(moved >= 85, "the waterfall scrolled {moved} rows in 12 s");
}

#[test]
fn nothing_scrolls_when_the_rows_moved_fill_the_pane_or_the_cells_differ() {
    let pal = palette("amber");
    let signal = steps_of(&[10, 20, 30, 40]);
    let area = Rect::new(0, 0, 20, 8);
    let wire = Wire::default();
    let mut terminal = Terminal::with_options(
        FrameBackend::new(wire.clone()),
        TerminalOptions {
            viewport: Viewport::Fixed(area),
        },
    )
    .expect("a terminal");
    let cells = Rect::new(1, 1, 18, 6);
    let drawn = terminal
        .draw(|f| waterfall::draw(f.buffer_mut(), cells, &signal, &pal))
        .expect("a draw");
    let mut shown = Shown::of(cells, 2, &drawn);
    let sent = wire.len();
    for (cells, now) in [
        (cells, 2),
        (cells, 1),
        (cells, 8),
        (Rect::new(1, 2, 18, 5), 3),
    ] {
        assert_eq!(
            waterfall::scroll(&mut terminal, &mut shown.clone(), cells, now).unwrap(),
            0
        );
    }
    assert_eq!(wire.len(), sent, "nothing sent");
    assert_eq!(
        waterfall::scroll(&mut terminal, &mut shown, cells, 4).unwrap(),
        2
    );
    assert_eq!(
        String::from_utf8_lossy(&wire.0.borrow()[sent..]),
        "\x1b[2;7r\x1b[2;1H\x1b[2L\x1b[r",
        "the pane's rows, scrolled down by two with insert-line, in one piece"
    );
}

#[test]
fn nothing_scrolls_on_a_terminal_resized_since_the_frame() {
    let pal = palette("amber");
    let signal = steps_of(&[10, 20, 30, 40]);
    let area = Rect::new(0, 0, 20, 8);
    let mut terminal = Terminal::with_options(
        ratatui::backend::TestBackend::new(20, 8),
        TerminalOptions {
            viewport: Viewport::Fixed(area),
        },
    )
    .expect("a terminal");
    let cells = Rect::new(1, 1, 18, 6);
    let drawn = terminal
        .draw(|f| waterfall::draw(f.buffer_mut(), cells, &signal, &pal))
        .expect("a draw");
    let mut shown = Shown::of(cells, 2, &drawn);
    terminal.resize(Rect::new(0, 0, 20, 7)).expect("a resize");
    assert_eq!(
        waterfall::scroll(&mut terminal, &mut shown, cells, 3).unwrap(),
        0
    );
}
