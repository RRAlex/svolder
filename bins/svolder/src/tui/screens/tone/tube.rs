// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The Tube panel of the tone screen: seven essential rows, then the Load and Imperfections
//! groups that fold, and from 120 columns a side box with the load's curve.
//!
//! Every number and word is the view's ([`TubeView`]) or the shared tables'
//! (`svolder_ipc::host`); the raw constants are not drawn. The panel scrolls to keep the row the
//! keys are on in view, and its title says what is above and below.

use ratatui::Frame;
use ratatui::layout::Rect;
use ratatui::text::Span;
use svolder_host::eq::TubeView;
use svolder_host::eq::tube::{TUBE_CURVE_DB, TUBE_RESERVE_DB, TubeSettings, tube_load_response_db};
use svolder_ipc::host::{
    tube_imperfections_words, tube_knob_words, tube_type_label, tube_voicing_label,
    tube_voicing_preset_label,
};

use crate::tui::app::crossfeed::{LineRow, plain};
use crate::tui::app::tube::{HEADPHONE_LADDER, load_preset_now, load_presets};
use crate::tui::app::{App, Fold, ToneRow, TubeRow};
use crate::tui::layout_tier::Tier;
use crate::tui::mouse::{Hit, HitMap};
use crate::tui::theme::{Role, Theme};

use super::crossfeed::draw_chart;
use super::stages::{PanelRow, Row, beside, keys_line, put_rows, side_box};

/// Points of the curve, spread evenly over 20 Hz to 20 kHz on a log axis.
const CURVE_POINTS: usize = 64;
/// The blanks a row inside a group is indented by.
const INDENT: &str = "  ";

/// The rows the panel draws from `start`, and where that is, for a panel `height` rows tall.
fn window(app: &App, height: usize) -> (Vec<TubeRow>, usize) {
    let stops = app.tube_stops();
    let focused = match app.tone.row {
        ToneRow::Tube(row) => stops.iter().position(|r| *r == row).unwrap_or(0),
        _ => 0,
    };
    let start = super::points::scroll_start(stops.len(), height, focused);
    (stops, start)
}

/// The panel's titles: the voicing and what is scrolled away, the reserve, and the keys.
pub(super) fn tube_titles(app: &App, inner: Rect, wide: bool) -> (String, String, String) {
    let Some(view) = app.tube() else {
        return ("Tube".to_string(), String::new(), String::new());
    };
    let (stops, start) = window(app, usize::from(inner.height));
    let mut title = format!("Tube \u{b7} {}", tube_voicing_label(view.settings.voicing));
    if start > 0 {
        title.push_str(&format!(" \u{b7} {start} more \u{2191}"));
    }
    let below = stops
        .len()
        .saturating_sub(start + usize::from(inner.height));
    if below > 0 {
        title.push_str(&format!(" \u{b7} {below} more \u{2193}"));
    }
    let right = format!("reserve {:.1} dB", view.reserve_db);
    let on_off = match wide {
        true => "\u{2423} Tube on/off",
        false => "\u{2423} on/off",
    };
    let enter = match wide {
        true => "Enter open/type",
        false => "Enter open",
    };
    let keys = keys_line(
        &[
            "\u{2191}\u{2193} row",
            "\u{2190}\u{2192} change",
            enter,
            on_off,
            "Esc strip",
        ],
        &["R roll", "0 stock", "v drive"],
        usize::from(inner.width) + 2,
    );
    (title, right, keys)
}

/// A knob's value written as the knobs' table says.
fn value_words(row: TubeRow, now: f64) -> Option<String> {
    let words = row.knob().and_then(tube_knob_words)?;
    Some(words.text(now))
}

/// The words after a number row's bar, or in place of one.
fn note_text(app: &App, view: &TubeView, row: TubeRow, now: f64) -> String {
    match row {
        TubeRow::Amount => {
            let word = match now {
                n if n < 0.0 => "cleaner",
                n if n > 0.0 => "exaggerated",
                _ => "as measured",
            };
            let from = match view.settings.drive_follows_volume {
                true => "follows the volume",
                false => "from the recording",
            };
            format!("{word} \u{b7} {from} \u{b7} v")
        }
        TubeRow::Even => "H3 \u{25c2} \u{25b8} H2".to_string(),
        TubeRow::Warmth => match now {
            n if n > 0.0 => "softens the top end".to_string(),
            _ => "top end untouched".to_string(),
        },
        TubeRow::Sag => match now {
            n if n > 0.0 => "loud passages squeeze a little".to_string(),
            _ => "no squeeze".to_string(),
        },
        TubeRow::AmpOut => app.zout_words().unwrap_or_default(),
        TubeRow::Headphone => HEADPHONE_LADDER
            .iter()
            .map(|ohm| plain(*ohm, 1.0))
            .collect::<Vec<_>>()
            .join(" "),
        TubeRow::Peak => "\u{d7} the rating at the resonance \u{b7} 1\u{d7} flat".to_string(),
        TubeRow::Noise => match now {
            n if n > 0.0 => String::new(),
            _ => "100 %: old-amp hiss and hum".to_string(),
        },
        _ => String::new(),
    }
}

/// Whether a number row draws a bar after its value.
fn has_bar(row: TubeRow) -> bool {
    matches!(
        row,
        TubeRow::Amount
            | TubeRow::Even
            | TubeRow::Warmth
            | TubeRow::Sag
            | TubeRow::Grid
            | TubeRow::Heat
            | TubeRow::Mismatch
            | TubeRow::Drift
            | TubeRow::Noise
    )
}

/// The label of `row`, indented inside a group.
fn label_of(row: TubeRow) -> String {
    match row.fold() {
        Some(_) if !matches!(row, TubeRow::Load | TubeRow::Imperfections) => {
            format!("{INDENT}{}", row.label())
        }
        _ => row.label().to_string(),
    }
}

/// A row that is a `‹ value ›` select with a note after it.
fn select_row(
    app: &App,
    theme: &Theme,
    row: TubeRow,
    (value, note): (String, String),
    width: usize,
) -> Row {
    let mut drawn = PanelRow::new(app, theme, width, ToneRow::Tube(row), &label_of(row));
    if !drawn.edit_line(LineRow::Tube(row)) {
        drawn.value(&value);
        if !note.is_empty() {
            drawn.note(&note);
        }
    }
    drawn.finish()
}

/// A number row: its value, a bar where it has one, and its note, or its edit line while open.
fn number_row(app: &App, theme: &Theme, view: &TubeView, row: TubeRow, width: usize) -> Row {
    let Some((span, now)) = app.tube_range(row) else {
        return select_row(app, theme, row, (String::new(), String::new()), width);
    };
    let mut drawn = PanelRow::new(app, theme, width, ToneRow::Tube(row), &label_of(row));
    if !drawn.edit_line(LineRow::Tube(row)) {
        drawn.value(&value_words(row, now).unwrap_or_default());
        if has_bar(row) {
            drawn.bar(now, (span.min, span.max), Hit::Tube(row));
        }
        let note = note_text(app, view, row, now);
        if !note.is_empty() {
            drawn.note(&note);
        }
    }
    drawn.finish()
}

/// The on/off row: `Tube ‹ on ›` and the reserve said once.
fn on_row(app: &App, theme: &Theme, view: &TubeView, width: usize) -> Row {
    let on = ToneRow::Tube(TubeRow::On);
    let mut row = PanelRow::new(app, theme, width, on, TubeRow::On.label());
    row.on_off(view.on);
    row.note(&match view.loaded {
        true => format!(
            "the chain plays {:.1} dB lower: room for its peaks",
            view.reserve_db
        ),
        false => format!("turning it on lowers the chain {TUBE_RESERVE_DB:.1} dB"),
    });
    row.finish()
}

/// The heading of a fold: `▸ Load` closed with its summary, `▾ Load` open with a hint.
fn fold_row(app: &App, theme: &Theme, view: &TubeView, fold: Fold, width: usize) -> Row {
    let (row, name) = match fold {
        Fold::Load => (TubeRow::Load, "Load"),
        Fold::Imperfections => (TubeRow::Imperfections, "Imperfections"),
    };
    let open = app.tube_open(fold);
    let mark = match open {
        true => "\u{25be}",
        false => "\u{25b8}",
    };
    let label = format!("{mark} {name}");
    let mut row = PanelRow::new(app, theme, width, ToneRow::Tube(row), &label);
    let settings = &view.settings;
    let text = match (fold, open) {
        (Fold::Load, false) => format!(
            "{} headphone \u{b7} amp {} \u{b7} {}",
            knob_text(settings, "zload"),
            knob_text(settings, "zout"),
            bloom_text(view)
        ),
        (Fold::Load, true) => format!("{} \u{b7} Enter folds", bloom_text(view)),
        (Fold::Imperfections, false) => tube_imperfections_words(settings),
        (Fold::Imperfections, true) => {
            "100 % is a real amp's own \u{b7} 0 % is none \u{b7} Enter folds".to_string()
        }
    };
    row.note(&text);
    row.finish()
}

/// The value of the knob `name` of `settings`, written as the knobs' table says.
fn knob_text(settings: &TubeSettings, name: &str) -> String {
    let value = settings.value(name).map_or(0.0, f64::from);
    tube_knob_words(name).map_or_else(String::new, |words| words.text(value))
}

/// The load's bloom in words: `bloom +0.3 dB at 70 Hz`.
fn bloom_text(view: &TubeView) -> String {
    format!(
        "bloom {} at {} Hz",
        db_text_one(f64::from(view.bloom_db)),
        plain(f64::from(view.settings.load.res_hz), 1.0)
    )
}

/// A signed level with one decimal: `+0.3 dB`.
fn db_text_one(db: f64) -> String {
    let text = format!("{:.1}", db.abs());
    match db {
        db if db < -0.05 => format!("\u{2212}{text} dB"),
        _ => format!("+{text} dB"),
    }
}

/// The preset row's value and the other presets after it.
fn preset_words(view: &TubeView) -> (String, String) {
    let presets = load_presets();
    let at = load_preset_now(view);
    let value = match at {
        Some(at) => presets[at].2.to_string(),
        None => "your own".to_string(),
    };
    let others = presets
        .iter()
        .enumerate()
        .filter(|(i, _)| Some(*i) != at)
        .map(|(_, p)| p.2)
        .collect::<Vec<_>>()
        .join(" \u{b7} ");
    (value, others)
}

/// The tube row's value and the note after it: the tube pair and its number.
fn tubes_words(view: &TubeView) -> (String, String) {
    let knobs = view.settings.knobs();
    (
        tube_type_label(view.settings.voicing, knobs.tube),
        format!("no. {} \u{b7} Enter types \u{b7} R rolls", knobs.number),
    )
}

/// The voicing row's value and the note after it: the preset's name.
fn voicing_words(view: &TubeView) -> (String, String) {
    let preset = crate::tui::app::tube::voicing_preset_now(view)
        .map_or("your own", tube_voicing_preset_label);
    let hint = match view.settings.voicing.index() {
        0 => "Enter: the other OTL \u{b7} 0 back to stock",
        _ => "0 back to stock",
    };
    (
        tube_voicing_label(view.settings.voicing).to_string(),
        format!("{preset} \u{b7} {hint}"),
    )
}

/// Every row the panel has, in order, as drawn.
fn rows(app: &App, view: &TubeView, theme: &Theme, width: usize) -> Vec<(TubeRow, Row)> {
    app.tube_stops()
        .into_iter()
        .map(|row| {
            let drawn = match row {
                TubeRow::On => on_row(app, theme, view, width),
                TubeRow::Voicing => select_row(app, theme, row, voicing_words(view), width),
                TubeRow::Tubes => select_row(app, theme, row, tubes_words(view), width),
                TubeRow::Preset => select_row(app, theme, row, preset_words(view), width),
                TubeRow::Load => fold_row(app, theme, view, Fold::Load, width),
                TubeRow::Imperfections => fold_row(app, theme, view, Fold::Imperfections, width),
                row => number_row(app, theme, view, row, width),
            };
            (row, drawn)
        })
        .collect()
}

/// Draw the panel's rows into `inner`, and from 120 columns the load's curve in a side box.
pub(super) fn draw_tube(
    frame: &mut Frame,
    inner: Rect,
    app: &App,
    (theme, tier): (&Theme, Tier),
    hits: &mut HitMap,
) {
    let Some(view) = app.tube() else {
        return;
    };
    let (rows_area, side) = beside(inner, tier.wide);
    let (_, start) = window(app, usize::from(inner.height));
    let all = rows(app, view, theme, usize::from(rows_area.width));
    let shown: Vec<Row> = all
        .into_iter()
        .skip(start)
        .take(usize::from(inner.height))
        .map(|(_, row)| row)
        .collect();
    put_rows(frame, rows_area, shown, hits);
    if let Some(side) = side {
        draw_side(frame, side, view, theme);
    }
}

/// The side box: the load's response as the stage plays it, in a thin border.
fn draw_side(frame: &mut Frame, area: Rect, view: &TubeView, theme: &Theme) {
    let settings = &view.settings;
    let zout = settings.knobs().zout;
    let data: Vec<(f64, f64)> = (0..CURVE_POINTS)
        .map(|i| {
            let hz = 20.0 * 1000f64.powf(i as f64 / (CURVE_POINTS - 1) as f64);
            let db = tube_load_response_db(zout, &settings.load, hz);
            (hz.log10(), db.clamp(TUBE_CURVE_DB[0], TUBE_CURVE_DB[1]))
        })
        .collect();
    let inner = side_box(frame, area, " The load's curve ", theme);
    let style = theme.style(Role::CurveSum);
    let key = vec![Span::styled(bloom_text(view), style)];
    draw_chart(frame, inner, key, &[(style, data)], TUBE_CURVE_DB, theme);
}
