// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The text Studio mode: scope, spectrum and readout panes.

use ratatui::buffer::Buffer;
use ratatui::layout::Rect;
use ratatui::style::{Modifier, Style};

use crate::tui::layout_tier::Tier;
use crate::tui::music::measures::Readout;
use crate::tui::theme::Role;
use crate::tui::visualizer::dots::Dots;
use crate::tui::visualizer::palette::VisPalette;
use crate::tui::visualizer::signal::Signal;
use crate::tui::visualizer::text::scope::{
    NEEDS_WAVE, accent_ink, ink, needs_wave, trace, trace_ink,
};

/// The readout pane's width, borders included.
const READOUT_W: u16 = 30;
/// The least rows the scope pane has.
const SCOPE_MIN: u16 = 9;
/// The least rows the spectrum and readout panes have.
const LOWER_MIN: u16 = 10;
/// The columns the dB axis takes inside the spectrum pane.
const DB_AXIS: u16 = 4;
/// The columns the `L ` and `R ` labels take inside the scope pane.
const LABELS: u16 = 2;
/// The time the scope window spans, in ms.
const WINDOW_MS: f32 = 21.33;
/// The dB values the spectrum's axis names, top to bottom.
const DB_LABELS: [&str; 4] = ["  0 ", "-24 ", "-48 ", "-72 "];
/// The scope pane's title-bar notes, and the same without the trigger mark.
const SCOPE_RIGHT: &str = "L over R ─ 21 ms ─ trig ↑ ─ ←→ mode";
const SCOPE_RIGHT_SHORT: &str = "L over R ─ 21 ms ─ ←→ mode";
/// The frequencies the Hz row names, with their text.
const HZ_LABELS: [(f32, &str); 10] = [
    (20.0, "20"),
    (50.0, "50"),
    (100.0, "100"),
    (200.0, "200"),
    (500.0, "500"),
    (1_000.0, "1k"),
    (2_000.0, "2k"),
    (5_000.0, "5k"),
    (10_000.0, "10k"),
    (20_000.0, "20k"),
];

/// The three panes of Studio in `area` — Scope across the top, Spectrum and Readout below it —
/// each with its border, or `None` when the area is too small to draw them.
pub fn panes(area: Rect) -> Option<[Rect; 3]> {
    if area.width < READOUT_W + 8 || area.height < 6 {
        return None;
    }
    let scope_h = (area.height * 2 / 5)
        .max(SCOPE_MIN)
        .min(area.height.saturating_sub(LOWER_MIN))
        .max(3);
    let lower_h = area.height - scope_h;
    let scope = Rect::new(area.x, area.y, area.width, scope_h);
    let spectrum = Rect::new(area.x, area.y + scope_h, area.width - READOUT_W, lower_h);
    let readout = Rect::new(spectrum.right(), spectrum.y, READOUT_W, lower_h);
    Some([scope, spectrum, readout])
}

/// Draw Studio in `area`: the Scope pane across the top, titled `{mode_title} · Scope` (the
/// caller passes its frame title, such as `Visualizer · Studio`), the Spectrum pane and the
/// Readout pane below it. The scope pane takes 40 % of the rows (at
/// least 9) and the others the rest (at least 10); the readout is 30 columns wide.
pub fn draw(
    buf: &mut Buffer,
    area: Rect,
    signal: &Signal,
    readout: &Readout,
    pal: &VisPalette,
    tier: Tier,
    mode_title: &str,
) {
    let Some([scope, spectrum, readout_area]) = panes(area) else {
        return;
    };
    let scope_title = format!("{mode_title} · Scope");
    let right = [SCOPE_RIGHT, SCOPE_RIGHT_SHORT]
        .into_iter()
        .find(|right| {
            scope_title.chars().count() + right.chars().count() + 8 <= usize::from(scope.width)
        })
        .unwrap_or(SCOPE_RIGHT_SHORT);
    frame(buf, scope, &scope_title, right, pal);
    frame(buf, spectrum, "Spectrum", "dBFS", pal);
    frame(buf, readout_area, "Readout", "host", pal);
    draw_scope(buf, scope, signal, pal);
    draw_spectrum(buf, spectrum, signal, pal);
    draw_readout(
        buf,
        inner(readout_area),
        readout,
        signal.has_wave(),
        pal,
        tier,
    );
}

/// The cells the traces take inside the scope pane `scope` (its borders, the label column and
/// the tick row left out): where a picture of the scope goes. `None` when there is no room.
pub fn scope_traces(scope: Rect) -> Option<Rect> {
    let inner = inner(scope);
    (inner.height >= 2 && inner.width > LABELS).then(|| {
        Rect::new(
            inner.x + LABELS,
            inner.y,
            inner.width - LABELS,
            inner.height - 1,
        )
    })
}

/// The cells the spectrum takes inside the spectrum pane `spectrum` (its borders, the dB axis and
/// the Hz row left out): where a picture of the spectrum goes. `None` when there is no room.
pub fn spectrum_area(spectrum: Rect) -> Option<Rect> {
    let inner = inner(spectrum);
    (inner.height >= 2 && inner.width > DB_AXIS).then(|| {
        Rect::new(
            inner.x + DB_AXIS,
            inner.y,
            inner.width - DB_AXIS,
            inner.height - 1,
        )
    })
}

fn inner(rect: Rect) -> Rect {
    Rect::new(
        rect.x + 1,
        rect.y + 1,
        rect.width.saturating_sub(2),
        rect.height.saturating_sub(2),
    )
}

fn dim(pal: &VisPalette) -> Style {
    ink(pal, pal.dim(), Role::Dim)
}

fn text(pal: &VisPalette) -> Style {
    ink(pal, pal.text(), Role::Text)
}

fn accent(pal: &VisPalette) -> Style {
    accent_ink(pal).add_modifier(Modifier::BOLD)
}

fn alert(pal: &VisPalette) -> Style {
    ink(pal, pal.alert(), Role::MeterClip).add_modifier(Modifier::BOLD)
}

/// A box of `rect` with `title` on the top border's left and `right` on its right.
fn frame(buf: &mut Buffer, rect: Rect, title: &str, right: &str, pal: &VisPalette) {
    let w = usize::from(rect.width);
    let head = format!("┌ {title} ");
    let tail = match right.is_empty() {
        true => "┐".to_string(),
        false => format!(" {right} ┐"),
    };
    let fill = w.saturating_sub(head.chars().count() + tail.chars().count());
    let top = format!("{head}{}{tail}", "─".repeat(fill));
    let border = pal.role_style(Role::Rule);
    buf.set_stringn(rect.x, rect.y, top, w, border);
    let title_room = w.saturating_sub(2);
    buf.set_stringn(
        rect.x + 2,
        rect.y,
        title,
        title_room,
        pal.role_style(Role::Title),
    );
    let bottom_y = rect.y + rect.height - 1;
    buf.set_string(rect.x, bottom_y, format!("└{}┘", "─".repeat(w - 2)), border);
    for y in rect.y + 1..bottom_y {
        buf.set_string(rect.x, y, "│", border);
        buf.set_string(rect.right() - 1, y, "│", border);
    }
}

/// The scope pane's interior: a label column, the traces, and a tick row under them.
fn draw_scope(buf: &mut Buffer, rect: Rect, signal: &Signal, pal: &VisPalette) {
    let Some(traces) = scope_traces(rect) else {
        return;
    };
    let inner = inner(rect);
    let half = traces.height / 2;
    let top = Rect::new(traces.x, traces.y, traces.width, half);
    let bottom = Rect::new(traces.x, traces.bottom() - half, traces.width, half);
    if !signal.has_wave() {
        needs_wave(buf, inner, pal);
        return;
    }
    buf.set_string(inner.x, top.y, "L ", dim(pal));
    buf.set_string(inner.x, bottom.y, "R ", dim(pal));
    trace(buf, top, signal.scope(0), trace_ink(pal, false));
    trace(buf, bottom, signal.scope(1), trace_ink(pal, true));
    let y = inner.bottom() - 1;
    for (ms, label) in [
        (0.0f32, "▲0"),
        (5.0, "5"),
        (10.0, "10"),
        (15.0, "15"),
        (20.0, "20 ms"),
    ] {
        let at = (ms / WINDOW_MS * f32::from(traces.width - 1)).round() as u16;
        let room = traces.right().saturating_sub(traces.x + at) as usize;
        buf.set_stringn(traces.x + at, y, label, room, dim(pal));
    }
}

/// The spectrum pane's interior: the dB axis, the filled spectrum, the Hz row.
fn draw_spectrum(buf: &mut Buffer, rect: Rect, signal: &Signal, pal: &VisPalette) {
    let Some(area) = spectrum_area(rect) else {
        return;
    };
    let inner = inner(rect);
    let rows = area.height;
    for (k, label) in DB_LABELS.iter().enumerate() {
        let row = (k as f32 * f32::from(rows - 1) / 3.0).round() as u16;
        buf.set_string(inner.x, inner.y + row, label, dim(pal));
    }
    let mut dots = Dots::new(area.width, rows);
    let (width, height) = dots.size_dots();
    for (x, v) in signal.spectrum(width as usize).iter().enumerate() {
        let lit = (v.clamp(0.0, 1.0) * height as f32).round() as i32;
        for y in height - lit..height {
            dots.set(x as i32, y);
        }
    }
    for col in 0..area.width {
        let style = ink(
            pal,
            pal.ramp(f64::from(col) / f64::from(area.width)),
            Role::Bar,
        );
        for row in 0..rows {
            if dots.lit(col, row) {
                let cell = &mut buf[(area.x + col, area.y + row)];
                cell.set_char(dots.glyph(col, row));
                cell.set_style(style);
            }
        }
    }
    draw_hz(buf, area.x, area.bottom(), area.width, pal);
}

/// The Hz row: each frequency's label at its place on the log axis, nudged left (never past
/// two columns) where it would touch the label to its right.
fn draw_hz(buf: &mut Buffer, x: u16, y: u16, cols: u16, pal: &VisPalette) {
    let mut next = i32::from(cols) + 1;
    for (hz, label) in HZ_LABELS.iter().rev() {
        let len = label.chars().count() as i32;
        let along = (hz / 20.0).ln() / 1000f32.ln();
        let wanted = (along * f32::from(cols - 1)).round() as i32 - (len - 1) / 2;
        let wanted = wanted.min(i32::from(cols) - len);
        let start = wanted.min(next - len - 1);
        if start < 0 || wanted - start > 2 {
            continue;
        }
        buf.set_string(x + start as u16, y, label, dim(pal));
        next = start;
    }
}

/// One readout row: its cells as (text, style) pieces.
type Row = Vec<(String, Style)>;

fn db(v: f32) -> String {
    match v {
        v if v.is_nan() => format!("{:>6}", "—"),
        v if v == f32::NEG_INFINITY => format!("{:>6}", "-inf"),
        v => format!("{v:>6.1}"),
    }
}

fn opt_db(v: Option<f32>) -> String {
    v.map_or_else(|| format!("{:>6}", "—"), db)
}

fn readout_rows(r: &Readout, wave: bool, pal: &VisPalette) -> Vec<Row> {
    let (d, t, a, al) = (dim(pal), text(pal), accent(pal), alert(pal));
    let level = |over: bool| if over { al } else { t };
    let peak: Row = vec![
        (" Peak  L".into(), d),
        (db(r.peak_db[0]), level(r.over[0])),
        ("  R".into(), d),
        (db(r.peak_db[1]), level(r.over[1])),
        (" dB".into(), d),
    ];
    let rms: Row = vec![
        (" RMS   L".into(), d),
        (db(r.rms_db[0]), t),
        ("  R".into(), d),
        (db(r.rms_db[1]), t),
        (" dB".into(), d),
    ];
    let crest = match r.rms_db.iter().any(|v| v.is_finite()) {
        true => format!("{:.1} dB", r.crest_db),
        false => "—".to_string(),
    };
    let crest: Row = vec![
        (" Crest ".into(), d),
        (format!("{:<9}", crest), t),
        ("TP≈".into(), d),
        (db(r.tp_db), t),
    ];
    let lufs: Row = vec![
        (" LUFS≈ M".into(), d),
        (opt_db(r.lufs_m), t),
        ("  S".into(), d),
        (opt_db(r.lufs_s), t),
    ];
    let corr: Row = match r.corr {
        _ if !wave => vec![(" Corr  ".into(), d), (NEEDS_WAVE.into(), d)],
        Some(c) => {
            let p = (((c.clamp(-1.0, 1.0) + 1.0) / 2.0 * 11.0).round() as usize).min(11);
            vec![
                (" Corr -1".into(), d),
                ("─".repeat(p), d),
                ("┃".into(), a),
                ("─".repeat(11 - p), d),
                ("+1".into(), d),
                (format!("{c:>6.2}"), t),
            ]
        }
        None => vec![
            (" Corr -1".into(), d),
            ("─".repeat(12), d),
            ("+1".into(), d),
            (format!("{:>6}", "—"), t),
        ],
    };
    let width = r
        .width_pct
        .filter(|_| wave)
        .map_or("—".to_string(), |w| format!("{} %", w.round() as i32));
    let balance = match r.balance_db {
        b if !b.is_finite() => "—".to_string(),
        b if b >= 0.05 => format!("R +{b:.1}"),
        b if b <= -0.05 => format!("L +{:.1}", -b),
        _ => "C".to_string(),
    };
    let stereo: Row = vec![
        (" Width ".into(), d),
        (format!("{width:<7}"), t),
        ("Bal ".into(), d),
        (balance, t),
    ];
    let shape: Row = vec![
        (" Cent  ".into(), d),
        (
            format!(
                "{:<9}",
                r.centroid_hz
                    .map_or("—".to_string(), |hz| format!("{:.1} kHz", hz / 1000.0))
            ),
            t,
        ),
        ("Flat ".into(), d),
        (r.flatness.map_or("—".to_string(), |f| format!("{f:.2}")), t),
    ];
    let beats = match r.beat_in_bar {
        Some(b) => (1..=4).map(|i| if i == b { '●' } else { '○' }).collect(),
        None => "○○○○".to_string(),
    };
    let tempo: Row = vec![
        (" ".into(), d),
        (r.bpm.map_or("—".to_string(), |b| format!("{b}.0")), a),
        (" BPM  ".into(), d),
        (beats, a),
        ("  bar ".into(), d),
        (r.bar.map_or("—".to_string(), |b| b.to_string()), t),
    ];
    vec![peak, rms, crest, lufs, corr, stereo, shape, tempo]
}

/// The readout pane's interior. The rows fall in five groups (levels; LUFS; stereo; spectrum
/// shape; tempo) and a blank row goes between groups while there are rows to spare.
fn draw_readout(
    buf: &mut Buffer,
    inner: Rect,
    readout: &Readout,
    wave: bool,
    pal: &VisPalette,
    tier: Tier,
) {
    let rows = readout_rows(readout, wave, pal);
    let group_ends = [2usize, 3, 5, 6];
    let spare = if tier.tall {
        usize::from(inner.height).saturating_sub(rows.len())
    } else {
        0
    };
    let mut y = inner.y;
    for (i, row) in rows.iter().enumerate() {
        if y >= inner.bottom() {
            return;
        }
        let mut x = inner.x;
        for (piece, style) in row {
            let room = inner.right().saturating_sub(x) as usize;
            buf.set_stringn(x, y, piece, room, *style);
            x += piece.chars().count() as u16;
        }
        y += 1;
        if let Some(gap) = group_ends.iter().position(|&end| end == i)
            && gap < spare
        {
            y += 1;
        }
    }
}
