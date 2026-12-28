// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The text Meters mode: two VU faces.
//!
//! Each face is a braille dial in a rounded box: an arc over a 100 degree span, the 0 to +3 VU
//! zone doubled and drawn in the alert colour, ticks with labels, a baseline and the needle at the
//! engine's deflection. Under the faces come a row of peak lamps with the readings and a row
//! naming the reference and the glow.

use ratatui::buffer::Buffer;
use ratatui::layout::Rect;
use ratatui::style::Style;
use svolder_host::vu::{Reference, Scale};
use svolder_ipc::MeterGlow;

use crate::tui::host::vu::Channel;
use crate::tui::theme::{Rgb, Role};
use crate::tui::visualizer::dots::Dots;
use crate::tui::visualizer::palette::{Depth, FaceLight, VisPalette};

/// The widest face interior, in cells.
const MAX_FACE: u16 = 72;

/// Rows a face's box does not use: the two edges, the lamp, a blank and the reference.
const OTHER_ROWS: u16 = 5;

/// The cells between the two boxes.
const GAP: u16 = 2;

/// The reading marks on the scale, in VU.
pub(in crate::tui::visualizer) const MARKS: [i32; 11] = [-20, -10, -7, -5, -3, -2, -1, 0, 1, 2, 3];

/// The marks that are labelled and drawn with a long tick, with their labels.
pub(in crate::tui::visualizer) const LABELS: [(i32, &str); 7] = [
    (-20, "-20"),
    (-10, "-10"),
    (-7, "-7"),
    (-5, "-5"),
    (-3, "-3"),
    (0, "0"),
    (3, "+3"),
];

/// Half the angle the scale spans, in radians (50 degrees).
const SPAN: f64 = 50.0 * std::f64::consts::PI / 180.0;

/// What a cell of a face shows.
#[derive(Clone, Copy, PartialEq)]
enum Ink {
    Blank,
    Scale,
    Label,
    Zone,
}

/// A face's cells: the glyph and how it is inked.
struct Face {
    cells: Vec<(char, Ink)>,
    width: u16,
}

/// The deflection (0 at -20 VU, 1 at +3 VU) of a reading in VU, as the engine's scale has it.
fn deflect(vu: f64) -> f64 {
    Scale::deflection(10f64.powf(vu / 20.0))
}

/// The dot at deflection `f`, `r` from the pivot, on a face of `w` by `h` dots.
fn at(f: f64, r: f64, w: f64, h: f64) -> (f32, f32) {
    let a = -SPAN + 2.0 * SPAN * f;
    (
        (w / 2.0 + a.sin() * r) as f32,
        (1.28 * h - a.cos() * r) as f32,
    )
}

/// One face of `cols` by `rows` cells with the needle at `deflection`.
fn face(cols: u16, rows: u16, deflection: f64, caption: &str) -> Face {
    let (w, h) = (f64::from(cols) * 2.0, f64::from(rows) * 4.0);
    let scale = h / 36.0;
    let radius = 38.0 / 36.0 * h;
    let mut dots = Dots::new(cols, rows);
    let mut zone = Dots::new(cols, rows);
    let place = |dots: &mut Dots, f: f64, r: f64| {
        let (x, y) = at(f, r, w, h);
        dots.set(x.round() as i32, y.round() as i32);
    };
    let arc_steps = (w * 2.0).ceil() as i32;
    for step in 0..=arc_steps {
        place(&mut dots, f64::from(step) / f64::from(arc_steps), radius);
    }
    let zero = deflect(0.0);
    let zone_steps = (w).ceil() as i32;
    for step in 0..=zone_steps {
        let f = zero + (1.0 - zero) * f64::from(step) / f64::from(zone_steps);
        for r in [radius - 0.5 * scale, radius - 1.5 * scale] {
            place(&mut zone, f, r);
        }
    }
    for mark in MARKS {
        let f = deflect(f64::from(mark));
        let major = LABELS.iter().any(|&(m, _)| m == mark);
        let len = if major { 4.0 } else { 2.0 } * scale;
        let (x0, y0) = at(f, radius, w, h);
        let (x1, y1) = at(f, radius - len, w, h);
        let layer = if mark > 0 { &mut zone } else { &mut dots };
        layer.line(x0, y0, x1, y1);
    }
    let base = (h - 2.0) as f32;
    dots.line(4.0, base, (w - 4.0) as f32, base);
    let (nx, ny) = at(
        deflection.clamp(0.0, Scale::STOP),
        radius - 2.0 * scale,
        w,
        h,
    );
    let (px, py) = at(0.5, 0.0, w, h);
    dots.line(px, py, nx, ny);

    let mut cells = Vec::with_capacity(usize::from(cols) * usize::from(rows));
    for row in 0..rows {
        for col in 0..cols {
            let (glyph, ink) = match (dots.lit(col, row), zone.lit(col, row)) {
                (false, false) => (' ', Ink::Blank),
                (true, false) => (dots.glyph(col, row), Ink::Scale),
                (false, true) => (zone.glyph(col, row), Ink::Zone),
                (true, true) => (dots.glyph(col, row), Ink::Zone),
            };
            cells.push((glyph, ink));
        }
    }
    let mut face = Face { cells, width: cols };
    for (mark, label) in LABELS {
        let (x, y) = at(deflect(f64::from(mark)), radius + 6.0 * scale, w, h);
        let row = (f64::from(y) / 4.0).round();
        let len = label.chars().count() as f64;
        let col = (f64::from(x) / 2.0 - len / 2.0)
            .round()
            .clamp(0.0, f64::from(cols) - len);
        let ink = if mark > 0 { Ink::Zone } else { Ink::Label };
        if row >= 0.0 && row < f64::from(rows) {
            face.write(col as u16, row as u16, label, ink);
        }
    }
    let len = caption.chars().count() as u16;
    face.write(
        (cols / 2).saturating_sub(len / 2),
        rows.saturating_sub(2),
        caption,
        Ink::Label,
    );
    face
}

impl Face {
    fn write(&mut self, col: u16, row: u16, text: &str, ink: Ink) {
        for (i, ch) in text.chars().enumerate() {
            let at = usize::from(row) * usize::from(self.width) + usize::from(col) + i;
            if usize::from(col) + i < usize::from(self.width)
                && let Some(cell) = self.cells.get_mut(at)
            {
                *cell = (ch, ink);
            }
        }
    }
}

/// The styles the mode draws with.
struct Pen {
    dim: Style,
    alert: Style,
    text: Style,
    key: Style,
    scale: Style,
    label: Style,
    backlit: Style,
}

impl Pen {
    /// The pen for `pal`: exact or quantised colours at 256 and true colour, the theme's roles at
    /// 16 colours and in monochrome, where the scale and the labels keep the default foreground
    /// so that red stays in the zone.
    fn new(pal: &VisPalette) -> Self {
        let fg = |rgb: Rgb| {
            pal.colour(rgb)
                .map_or_else(Style::default, |c| Style::default().fg(c))
        };
        match pal.depth() {
            Depth::Mono | Depth::Ansi16 => Self {
                dim: pal.role_style(Role::Dim),
                alert: pal.role_style(Role::Alert),
                text: pal.role_style(Role::Text),
                key: pal.role_style(Role::KeyHint),
                scale: Style::default(),
                label: Style::default(),
                backlit: Style::default(),
            },
            _ => Self {
                dim: fg(pal.dim()),
                alert: fg(pal.alert()),
                text: fg(pal.text()),
                key: fg(pal.left()),
                scale: fg(pal.scale()),
                label: fg(pal.scale_label()),
                backlit: fg(pal.backlight_ink()),
            },
        }
    }
}

/// Write `text` at (`col`, `row`) of `buf` in `style`, clipped to `area`.
fn put(buf: &mut Buffer, area: Rect, col: u16, row: u16, text: &str, style: Style) {
    for (i, ch) in text.chars().enumerate() {
        put_char(buf, area, col.saturating_add(i as u16), row, ch, style);
    }
}

/// Write one character at (`col`, `row`) of `buf` in `style`, clipped to `area`.
fn put_char(buf: &mut Buffer, area: Rect, col: u16, row: u16, ch: char, style: Style) {
    if row >= area.height || col >= area.width {
        return;
    }
    let cell = &mut buf[(area.x + col, area.y + row)];
    cell.set_char(ch);
    cell.set_style(style);
}

/// Where the parts of the mode sit in an area, in cells relative to its left and top edges.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct MetersLayout {
    /// A face's box width, edges included; 0 when the area is too small to draw anything.
    pub box_width: u16,
    /// The braille rows of a face (the box has two more).
    pub face_rows: u16,
    /// The blank rows above the block: it is centred vertically, the odd spare row above.
    pub top: u16,
    /// The column of the left box's left edge.
    pub left: u16,
    /// The row of the lamps and readings.
    pub lamp_row: u16,
    /// The row naming the reference, the keys and the glow.
    pub reference_row: u16,
}

/// The columns of the reference row's marks.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Controls {
    /// The first column of `[ − ]`.
    pub minus_col: u16,
    /// The first column of `[ + ]`.
    pub plus_col: u16,
    /// The first column of the glow word.
    pub glow_col: u16,
}

impl MetersLayout {
    /// The columns of `[ − ]`, `[ + ]` and the glow word for `reference` (the copy before them
    /// grows with the digits of the reference).
    pub fn controls(&self, reference: Reference) -> Controls {
        let digits = reference.db().unsigned_abs().to_string().chars().count() as u16;
        // " 0 VU = " + "−" + digits + " dBFS  "
        let minus_col = self.left + 8 + u16::from(reference.db() < 0) + digits + 7;
        let plus_col = minus_col + 6;
        // "[ + ]" + "      g  glow: "
        Controls {
            minus_col,
            plus_col,
            glow_col: plus_col + 5 + 15,
        }
    }
}

/// The layout of the mode in `area`.
pub fn layout(area: Rect) -> MetersLayout {
    let box_width = (area.width.saturating_sub(GAP) / 2) & !1;
    let box_width = box_width.min(MAX_FACE + 2);
    if box_width < 12 || area.height < OTHER_ROWS + 1 {
        return MetersLayout {
            box_width: 0,
            face_rows: 0,
            top: 0,
            left: 0,
            lamp_row: 0,
            reference_row: 0,
        };
    }
    let cols = box_width - 2;
    let rows = (cols / 4).min(area.height - OTHER_ROWS).max(1);
    let spare = area.height - OTHER_ROWS - rows;
    let top = spare - spare / 2;
    MetersLayout {
        box_width,
        face_rows: rows,
        top,
        left: (area.width - (2 * box_width + GAP)) / 2,
        lamp_row: top + rows + 2,
        reference_row: top + rows + 4,
    }
}

/// Draw the two faces, the lamp row and the reference row into `area`.
pub fn draw(
    buf: &mut Buffer,
    area: Rect,
    needles: [Option<Channel>; 2],
    reference: Reference,
    glow: MeterGlow,
    pal: &VisPalette,
) {
    let MetersLayout {
        box_width,
        face_rows: rows,
        top,
        left,
        lamp_row,
        reference_row,
    } = layout(area);
    if box_width == 0 {
        return;
    }
    let cols = box_width - 2;
    let light = match glow {
        MeterGlow::Subtle => FaceLight::Subtle,
        MeterGlow::Filament => FaceLight::None,
        MeterGlow::Backlight => FaceLight::Backlight,
    };
    let backlit = glow == MeterGlow::Backlight;
    let bg = match pal.depth() {
        Depth::Mono | Depth::Ansi16 => None,
        _ => pal.face(light).and_then(|rgb| pal.colour(rgb)),
    };
    let pen = Pen::new(pal);
    let ink = |ink: Ink| match ink {
        Ink::Blank => Style::default(),
        Ink::Zone => pen.alert,
        _ if backlit => pen.backlit,
        Ink::Label => pen.label,
        Ink::Scale => pen.scale,
    };

    for (k, needle) in needles.iter().enumerate() {
        let x0 = left + k as u16 * (box_width + GAP);
        let caption = if k == 0 { "L · VU" } else { "R · VU" };
        let deflection = needle.map_or(0.0, |channel| channel.deflection);
        let dial = face(cols, rows, deflection, caption);
        let edge = |l: char, r: char| format!("{l}{}{r}", "─".repeat(usize::from(cols)));
        put(buf, area, x0, top, &edge('╭', '╮'), pen.dim);
        put(buf, area, x0, top + rows + 1, &edge('╰', '╯'), pen.dim);
        for row in 0..rows {
            let y = top + row + 1;
            put(buf, area, x0, y, "│", pen.dim);
            put(buf, area, x0 + box_width - 1, y, "│", pen.dim);
            for col in 0..cols {
                let (glyph, kind) =
                    dial.cells[usize::from(row) * usize::from(cols) + usize::from(col)];
                put_char(buf, area, x0 + 1 + col, y, glyph, ink(kind));
                if let Some(bg) = bg
                    && x0 + 1 + col < area.width
                    && y < area.height
                {
                    buf[(area.x + x0 + 1 + col, area.y + y)].set_bg(bg);
                }
            }
        }
        lamp(buf, area, (x0, lamp_row, box_width), k, *needle, pal, &pen);
    }

    let db = reference.db();
    let level = if db < 0 {
        format!("−{}", -i32::from(db))
    } else {
        db.to_string()
    };
    let word = match glow {
        MeterGlow::Subtle => "subtle   ",
        MeterGlow::Filament => "filament ",
        MeterGlow::Backlight => "backlight",
    };
    let lead = format!(" 0 VU = {level} dBFS  ");
    let mut col = left;
    for (text, style) in [
        (lead.as_str(), pen.dim),
        ("[ − ]", pen.key),
        (" ", Style::default()),
        ("[ + ]", pen.key),
        ("      g  glow: ", pen.dim),
        (word, pen.key),
    ] {
        put(buf, area, col, reference_row, text, style);
        col += text.chars().count() as u16;
    }
}

/// The reading column's text for a needle reading `db` VU: one decimal and its sign (never
/// `-0.0`), `< -20` below the scale.
fn reading_text(db: f64) -> String {
    let rounded = (db * 10.0).round() / 10.0;
    if rounded.is_nan() || rounded < -20.0 {
        return "< -20".to_string();
    }
    format!("{:+.1}", rounded + 0.0)
}

/// One face's lamp row: ` L  ● PEAK` and the reading, right-aligned in the box. The tuple is the box's
/// left column, the row and the box width.
fn lamp(
    buf: &mut Buffer,
    area: Rect,
    (x0, row, box_width): (u16, u16, u16),
    k: usize,
    needle: Option<Channel>,
    pal: &VisPalette,
    pen: &Pen,
) {
    let lit = needle.is_some_and(|channel| channel.lit);
    let read = reading_text(needle.map_or(f64::NEG_INFINITY, |channel| channel.reading()));
    let style = if lit { pen.alert } else { pen.dim };
    let dot = if lit || pal.depth() != Depth::Mono {
        "●"
    } else {
        "○"
    };
    let name = if k == 0 { " L  " } else { " R  " };
    put(buf, area, x0, row, name, pen.dim);
    put(buf, area, x0 + 4, row, dot, style);
    put(buf, area, x0 + 5, row, " PEAK", style);
    let pad = usize::from(box_width.saturating_sub(12));
    put(
        buf,
        area,
        x0 + 10,
        row,
        &format!("{read:>pad$}  "),
        pen.text,
    );
}
