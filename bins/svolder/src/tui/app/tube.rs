// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The computer's tube stage in the TUI: its rows, their keys and the edit line.
//!
//! The controller owns the stage; this side reads the view ([`TubeView`]) and sends
//! [`HostEqOp::Tube`], one [`TubeChange`] for one thing, so a change made from another front is
//! never undone. Every word, range and refusal is `svolder_ipc::host`'s (the voicings, presets and
//! tube types) or the plugin's port table's (the knobs); the raw constants stay off the screen.
//!
//! The tone screen's Tube panel is these rows ([`TubeRow`], [`ToneRow::Tube`] while the keys are
//! in one): seven essentials, then two folds, Load and Imperfections, that `Enter` opens in
//! place. `↑↓` move, `←→` change, `Enter` opens a fold, types a number or (on Voicing) applies
//! the next preset, `␣` turns the stage on or off, `R` rolls a new tube, `0` puts the voicing
//! back to stock and `v` toggles "drive follows volume".

use std::collections::BTreeMap;

use crossterm::event::KeyCode;
use svolder_host::eq::TubeView;
use svolder_host::eq::tube::{TubePreset, VoicingPreset, tube_ports, zout_range};
use svolder_ipc::host::{
    TUBE_PRESET_WORDS, TUBE_VOICING_WORDS, tube_knob_words, tube_load_presets, tube_preset_label,
    tube_type_words, tube_voicing_label,
};
use svolder_ipc::{HostEqOp, TubeChange};

use super::crossfeed::{XfLine, plain};
use super::{App, Intent, Screen, Stage, ToneRow};

/// The headphone ratings `←→` step through, in ohms; a number typed with `Enter` may be any the
/// plugin's range takes.
pub const HEADPHONE_LADDER: [f64; 10] = [
    16.0, 24.0, 32.0, 40.0, 64.0, 80.0, 150.0, 250.0, 300.0, 600.0,
];

/// A fold of the panel.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Fold {
    /// The headphone load.
    Load,
    /// The imperfections.
    Imperfections,
}

/// One row of the Tube panel, top to bottom (a folded group's rows only while it is open).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TubeRow {
    /// The stage on or off, with the reserve it costs said once.
    On,
    /// The voicing, with its preset's name.
    Voicing,
    /// Which tube the voicing plays, with the tube's number.
    Tubes,
    /// How hard the stage is driven, in dB.
    Amount,
    /// The balance of even and odd harmonics.
    Even,
    /// The top-end softening.
    Warmth,
    /// The supply sag.
    Sag,
    /// The Load fold's heading.
    Load,
    /// A load preset.
    Preset,
    /// The amp's output impedance.
    AmpOut,
    /// The headphone's rated impedance.
    Headphone,
    /// The headphone's resonance.
    Resonance,
    /// How far the impedance peaks at the resonance.
    Peak,
    /// The Imperfections fold's heading.
    Imperfections,
    /// Grid memory.
    Grid,
    /// Heat.
    Heat,
    /// Channel mismatch.
    Mismatch,
    /// Drift.
    Drift,
    /// The noise floor.
    Noise,
}

impl TubeRow {
    /// The rows that are always there.
    pub const ESSENTIALS: [TubeRow; 7] = [
        TubeRow::On,
        TubeRow::Voicing,
        TubeRow::Tubes,
        TubeRow::Amount,
        TubeRow::Even,
        TubeRow::Warmth,
        TubeRow::Sag,
    ];
    /// The Load fold's rows.
    pub const LOAD: [TubeRow; 5] = [
        TubeRow::Preset,
        TubeRow::AmpOut,
        TubeRow::Headphone,
        TubeRow::Resonance,
        TubeRow::Peak,
    ];
    /// The Imperfections fold's rows.
    pub const IMPERFECTIONS: [TubeRow; 5] = [
        TubeRow::Grid,
        TubeRow::Heat,
        TubeRow::Mismatch,
        TubeRow::Drift,
        TubeRow::Noise,
    ];

    /// The row's label as the knobs' table says it in a column that has room for no more than the
    /// short form (the label column is 11 cells wide, and an indented row adds 2): the Amp's
    /// output row reads `Amp's out` here and in no other place.
    pub fn label(self) -> &'static str {
        match self.knob().and_then(tube_knob_words) {
            Some(words) => words.short,
            None => self.other_label(),
        }
    }

    /// The row's label in full, where there is room for it (a tooltip).
    pub fn full_label(self) -> &'static str {
        match self.knob().and_then(tube_knob_words) {
            Some(words) => words.label,
            None => self.other_label(),
        }
    }

    /// The label of a row that is not one knob.
    fn other_label(self) -> &'static str {
        match self {
            TubeRow::On => "Tube",
            TubeRow::Voicing => "Voicing",
            TubeRow::Tubes => "Tubes",
            TubeRow::Load => "Load",
            TubeRow::Preset => "Preset",
            TubeRow::Imperfections => "Imperfections",
            _ => unreachable!("a knob row has its label from the knobs' table"),
        }
    }

    /// The unit its edit line shows after the number: the knobs' table's.
    pub fn unit(self) -> &'static str {
        self.knob()
            .and_then(tube_knob_words)
            .map_or("", |words| words.unit)
    }

    /// The fold the row belongs to or heads.
    pub fn fold(self) -> Option<Fold> {
        match self {
            TubeRow::Load => Some(Fold::Load),
            TubeRow::Imperfections => Some(Fold::Imperfections),
            row if Self::LOAD.contains(&row) => Some(Fold::Load),
            row if Self::IMPERFECTIONS.contains(&row) => Some(Fold::Imperfections),
            _ => None,
        }
    }

    /// The plugin's port the row's number is, for the rows that are one knob.
    pub fn knob(self) -> Option<&'static str> {
        Some(match self {
            TubeRow::Amount => "amount",
            TubeRow::Even => "even",
            TubeRow::Warmth => "warmth",
            TubeRow::Sag => "sag",
            TubeRow::AmpOut => "zout",
            TubeRow::Headphone => "zload",
            TubeRow::Resonance => "res_hz",
            TubeRow::Peak => "peak",
            TubeRow::Grid => "grid",
            TubeRow::Heat => "heat",
            TubeRow::Mismatch => "mismatch",
            TubeRow::Drift => "drift",
            TubeRow::Noise => "noise",
            _ => return None,
        })
    }
}

/// The range and step of a number row.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Stepping {
    /// The lowest value.
    pub min: f64,
    /// The highest value.
    pub max: f64,
    /// What one key press moves it.
    pub step: f64,
}

impl Stepping {
    /// `value` held to the range and rounded to the step, as its text writes it.
    fn snap(self, value: f64) -> f64 {
        let steps = ((value - self.min) / self.step).round();
        let held = (self.min + steps * self.step).clamp(self.min, self.max);
        plain(held, self.step).parse().unwrap_or(held)
    }
}

/// The words that refuse a tube number the plugin does not take, with its range.
pub(crate) fn number_refusal() -> String {
    let (min, max) = port_range("number").unwrap_or((0.0, 65535.0));
    format!("a whole number from {min} to {max}")
}

/// `value` as a tube number: a whole number inside the plugin's range, nothing else.
pub(crate) fn tube_number(value: f64) -> Option<u32> {
    let (min, max) = port_range("number").unwrap_or((0.0, 65535.0));
    (value.fract() == 0.0 && (min..=max).contains(&value)).then_some(value as u32)
}

/// The plugin's range of the knob `name`.
fn port_range(name: &str) -> Option<(f64, f64)> {
    (0..tube_ports::CONTROL_INS)
        .map(tube_ports::control)
        .find(|spec| spec.name == name)
        .map(|spec| (f64::from(spec.min), f64::from(spec.max)))
}

/// The load presets in the order `←→` step through them, with their names.
pub(crate) fn load_presets() -> Vec<(&'static str, TubePreset, &'static str)> {
    tube_load_presets()
        .into_iter()
        .map(|(word, preset)| (word, preset, tube_preset_label(preset)))
        .collect()
}

/// The load preset the view's load is, by position in [`load_presets`].
pub(crate) fn load_preset_now(view: &TubeView) -> Option<usize> {
    load_presets()
        .iter()
        .position(|(_, preset, _)| view.settings.is_preset(*preset))
}

/// The wire word of `preset`, from the shared table.
fn preset_word(preset: TubePreset) -> Option<&'static str> {
    TUBE_PRESET_WORDS
        .iter()
        .find(|(_, known)| *known == preset)
        .map(|(word, _)| *word)
}

/// The voicing preset the playing voicing is on: a named one (Modern or Classic OTL), `Stock`
/// for the other voicings' stock knobs, `None` once a knob was turned.
pub(crate) fn voicing_preset_now(view: &TubeView) -> Option<VoicingPreset> {
    view.settings.voicing_preset()
}

impl App {
    /// The tube stage as the controller last said it: `None` where there is no computer view.
    pub(crate) fn tube(&self) -> Option<&TubeView> {
        self.computer_eq().map(|eq| &eq.tube)
    }

    /// Whether the computer side is shown with the tube stage to show.
    pub(crate) fn tube_shown(&self) -> bool {
        self.on_computer()
            && self
                .computer_eq()
                .is_some_and(|eq| eq.unavailable.is_none())
    }

    /// `T`: the Tube panel, on the tone screen, from wherever the keys are; pressed in the
    /// panel, back to the strip.
    pub(crate) fn jump_to_tube(&mut self) -> Vec<Intent> {
        if !self.tube_shown() {
            return Vec::new();
        }
        self.jump_to_stage(Stage::Tube);
        Vec::new()
    }

    /// The row of the panel the keys are on, if they are on one.
    pub(crate) fn tube_row(&self) -> Option<TubeRow> {
        match (self.screen, self.tone.row) {
            (Screen::Tone, ToneRow::Tube(row)) => Some(row),
            // The device screen's Tone pane has the on/off row only.
            (Screen::Device, ToneRow::Tube(TubeRow::On)) if self.pane == super::Pane::Tone => {
                Some(TubeRow::On)
            }
            _ => None,
        }
        .filter(|_| self.tube_shown())
    }

    /// The keys of the device pane's Tube row while the keys are in it: `←→` and `␣` turn the stage
    /// on or off, `Enter` opens the tone screen's panel on the row. `None` for any other key; the
    /// panel has its own ([`stages`](super::stages)).
    pub(crate) fn tube_key(&mut self, code: KeyCode) -> Option<Vec<Intent>> {
        let row = self.tube_row()?;
        if self.screen == Screen::Tone {
            return None;
        }
        Some(match code {
            KeyCode::Left | KeyCode::Char(',') => self.tube_arrow(row, -1),
            KeyCode::Right | KeyCode::Char('.') => self.tube_arrow(row, 1),
            KeyCode::Char(' ') => self.tube_toggle(None),
            KeyCode::Enter => {
                self.show(Screen::Tone);
                self.focus_tube(row);
                Vec::new()
            }
            _ => return None,
        })
    }

    /// Whether `fold` is open.
    pub(crate) fn tube_open(&self, fold: Fold) -> bool {
        self.tone.tube_folds[fold as usize]
    }

    /// The rows the panel moves through, in order: the essentials, then each fold's heading and,
    /// while it is open, its rows.
    pub(crate) fn tube_stops(&self) -> Vec<TubeRow> {
        if !self.tube_shown() {
            return Vec::new();
        }
        if self.screen != Screen::Tone {
            return vec![TubeRow::On];
        }
        let mut rows = TubeRow::ESSENTIALS.to_vec();
        rows.push(TubeRow::Load);
        if self.tube_open(Fold::Load) {
            rows.extend(TubeRow::LOAD);
        }
        rows.push(TubeRow::Imperfections);
        if self.tube_open(Fold::Imperfections) {
            rows.extend(TubeRow::IMPERFECTIONS);
        }
        rows
    }

    /// Put the keys on `row` of the panel, opening the tone screen's panel on it.
    pub(crate) fn focus_tube(&mut self, row: TubeRow) {
        if !self.tube_shown() {
            return;
        }
        let from = self.cursor_id();
        if self.screen == Screen::Device {
            self.frame_flags.pane_changed |= self.pane != super::Pane::Tone;
            self.pane = super::Pane::Tone;
        }
        self.tone.xf_line = None;
        self.tone.plays = None;
        self.tone.row = ToneRow::Tube(row);
        self.cursor_moved(from);
    }

    /// A click on `row` (`step` 0: it is focused, a heading folds, and a double-click on a value
    /// opens its edit line), or on its `‹` or `›`, or the wheel over it (`step` -1 or 1: the row
    /// is stepped, the focus stays where it is).
    pub(crate) fn click_tube(&mut self, row: TubeRow, step: i64) -> Vec<Intent> {
        if !self.tube_shown() {
            return Vec::new();
        }
        if step != 0 {
            return self.tube_arrow(row, step);
        }
        let was = self.tube_row() == Some(row);
        self.focus_tube(row);
        if matches!(row, TubeRow::Load | TubeRow::Imperfections) {
            return self.tube_enter(row);
        }
        if was && self.pointer.double_click {
            self.open_tube_line(row);
        }
        Vec::new()
    }

    /// One change of the stage; the controller refuses a value out of range in its words.
    fn tube_send(&mut self, change: TubeChange) -> Vec<Intent> {
        vec![Intent::eq(HostEqOp::Tube { change })]
    }

    /// Turn the stage on or off, or the other way from now when `on` is `None`.
    pub(crate) fn tube_toggle(&mut self, on: Option<bool>) -> Vec<Intent> {
        let Some(view) = self.tube() else {
            return Vec::new();
        };
        let on = on.unwrap_or(!view.on);
        if on == view.on {
            return Vec::new();
        }
        self.tube_send(match on {
            true => TubeChange::On,
            false => TubeChange::Off,
        })
    }

    /// The range and step of number row `row`, and the number it stands at.
    pub(crate) fn tube_range(&self, row: TubeRow) -> Option<(Stepping, f64)> {
        let view = self.tube()?;
        let settings = &view.settings;
        let name = row.knob()?;
        let (min, max) = port_range(name)?;
        let now = f64::from(settings.value(name)?);
        let span = match row {
            TubeRow::Amount => (min, max, 1.0),
            TubeRow::AmpOut => {
                let (low, high) = zout_range(settings.voicing);
                let step = if high <= 1.0 { 0.1 } else { 1.0 };
                (f64::from(low), f64::from(high), step)
            }
            TubeRow::Headphone => (min, max, 1.0),
            TubeRow::Peak => (min, max, 0.1),
            _ => (min, max, 5.0),
        };
        let (min, max, step) = span;
        Some((Stepping { min, max, step }, now))
    }

    /// The write that sets number row `row` to `value`.
    fn tube_set(&mut self, row: TubeRow, value: f64) -> Vec<Intent> {
        let Some(name) = row.knob() else {
            return Vec::new();
        };
        let values = BTreeMap::from([(name.to_string(), value)]);
        self.tube_send(TubeChange::Knobs { values })
    }

    /// Step number row `row` one of its steps, held to its range: nothing at either end. The
    /// headphone steps through the usual ratings.
    pub(crate) fn tube_value_step(&mut self, row: TubeRow, dir: i64) -> Vec<Intent> {
        let Some((span, now)) = self.tube_range(row) else {
            return Vec::new();
        };
        let up = dir > 0;
        let next = match row {
            TubeRow::Headphone => {
                let ladder = HEADPHONE_LADDER.iter().copied();
                let found = match up {
                    true => ladder.clone().find(|v| *v > now + 1e-9),
                    false => ladder.rev().find(|v| *v < now - 1e-9),
                };
                match found {
                    Some(value) => value,
                    None => return Vec::new(),
                }
            }
            _ => span.snap(now + span.step * dir.signum() as f64),
        };
        if (next - now).abs() < span.step / 2.0 {
            return Vec::new();
        }
        self.tube_set(row, next)
    }

    /// The voicing `dir` steps from the one that plays, round the ends.
    fn tube_voicing_step(&mut self, dir: i64) -> Vec<Intent> {
        let Some(view) = self.tube() else {
            return Vec::new();
        };
        let count = TUBE_VOICING_WORDS.len();
        let at = view.settings.voicing.index() as usize;
        let next = match dir > 0 {
            true => (at + 1) % count,
            false => (at + count - 1) % count,
        };
        self.tube_send(TubeChange::Voicing {
            word: TUBE_VOICING_WORDS[next].to_string(),
        })
    }

    /// The tube `dir` steps from the one the voicing plays, round the ends.
    fn tube_type_step(&mut self, dir: i64) -> Vec<Intent> {
        let Some(view) = self.tube() else {
            return Vec::new();
        };
        let count = tube_type_words(view.settings.voicing).len();
        let at = usize::from(view.settings.knobs().tube);
        let next = match dir > 0 {
            true => (at + 1) % count,
            false => (at + count - 1) % count,
        };
        let word = tube_type_words(view.settings.voicing)[next].to_string();
        self.tube_send(TubeChange::TubeType { word })
    }

    /// The load preset `dir` steps from the one the load is, round the ends; from a load of the
    /// user's own the first step goes to the nearest end of the list in that direction.
    fn tube_preset_step(&mut self, dir: i64) -> Vec<Intent> {
        let Some(view) = self.tube() else {
            return Vec::new();
        };
        let presets = load_presets();
        let count = presets.len();
        let next = match (load_preset_now(view), dir > 0) {
            (Some(at), true) => (at + 1) % count,
            (Some(at), false) => (at + count - 1) % count,
            (None, true) => 0,
            (None, false) => count - 1,
        };
        let word = presets[next].0.to_string();
        self.tube_send(TubeChange::Preset { word })
    }

    /// What the arrows do on `row`: the voicing, the tube and the load preset step round, a
    /// number steps, the on/off row goes off with `←` and on with `→`, a group's heading closes
    /// with `←` and opens with `→`.
    pub(crate) fn tube_arrow(&mut self, row: TubeRow, dir: i64) -> Vec<Intent> {
        match row {
            TubeRow::On => self.tube_toggle(Some(dir > 0)),
            TubeRow::Voicing => self.tube_voicing_step(dir),
            TubeRow::Tubes => self.tube_type_step(dir),
            TubeRow::Preset => self.tube_preset_step(dir),
            TubeRow::Load | TubeRow::Imperfections => {
                if let Some(fold) = row.fold() {
                    self.tone.tube_folds[fold as usize] = dir > 0;
                }
                Vec::new()
            }
            row => self.tube_value_step(row, dir),
        }
    }

    /// `Enter` on `row`: a heading folds or opens, the on/off row turns the stage on or off,
    /// Voicing applies the voicing's next preset (Modern and Classic OTL), Preset steps on to the
    /// next choice, a number and the Tubes row's tube number open their edit line.
    pub(crate) fn tube_enter(&mut self, row: TubeRow) -> Vec<Intent> {
        match row {
            TubeRow::Load | TubeRow::Imperfections => {
                if let Some(fold) = row.fold() {
                    let open = &mut self.tone.tube_folds[fold as usize];
                    *open = !*open;
                }
                Vec::new()
            }
            TubeRow::On => self.tube_toggle(None),
            TubeRow::Voicing => self.tube_voicing_preset(),
            TubeRow::Preset => self.tube_arrow(row, 1),
            row => {
                self.open_tube_line(row);
                Vec::new()
            }
        }
    }

    /// The other OTL preset from the one that plays; nothing for a voicing that has one.
    fn tube_voicing_preset(&mut self) -> Vec<Intent> {
        let Some(view) = self.tube() else {
            return Vec::new();
        };
        if view.settings.voicing.index() != 0 {
            return Vec::new();
        }
        let other = match view.settings.voicing_preset() {
            Some(VoicingPreset::Named(TubePreset::ModernOtl)) => TubePreset::ClassicOtl,
            _ => TubePreset::ModernOtl,
        };
        let Some(word) = preset_word(other) else {
            return Vec::new();
        };
        self.tube_send(TubeChange::Preset {
            word: word.to_string(),
        })
    }

    /// `v`: the drive follows the computer's volume, or stops doing so.
    fn tube_follow_toggle(&mut self) -> Vec<Intent> {
        let Some(view) = self.tube() else {
            return Vec::new();
        };
        let on = !view.settings.drive_follows_volume;
        self.tube_send(TubeChange::DriveFollowsVolume { on })
    }

    /// The panel's own keys, in a row of it: `←→` change, `Enter` folds, types or applies, `R`
    /// rolls a new tube, `0` puts the voicing back to stock, `v` toggles drive follows volume.
    pub(crate) fn tube_panel_key(&mut self, code: KeyCode) -> Option<Vec<Intent>> {
        let ToneRow::Tube(row) = self.tone.row else {
            return None;
        };
        Some(match code {
            KeyCode::Left | KeyCode::Char(',') => self.tube_arrow(row, -1),
            KeyCode::Right | KeyCode::Char('.') => self.tube_arrow(row, 1),
            KeyCode::Enter => self.tube_enter(row),
            KeyCode::Char('R') => self.tube_send(TubeChange::Roll),
            KeyCode::Char('0') => self.tube_send(TubeChange::Reset),
            KeyCode::Char('v') => self.tube_follow_toggle(),
            _ => return None,
        })
    }

    /// Open the edit line on number row `row`, on the number it stands at.
    pub(crate) fn open_tube_line(&mut self, row: TubeRow) {
        let text = match row {
            TubeRow::Tubes => self
                .tube()
                .map(|view| view.settings.knobs().number.to_string()),
            row => self
                .tube_range(row)
                .map(|(span, now)| plain(now, span.step)),
        };
        let Some(text) = text else {
            return;
        };
        self.focus_tube(row);
        self.tone.xf_line = Some(XfLine {
            row: super::crossfeed::LineRow::Tube(row),
            text,
            fresh: true,
            refusal: None,
        });
    }

    /// The write a typed number is for row `row`, nothing when it is the number the row has.
    pub(crate) fn write_tube_line(&mut self, row: TubeRow, value: f64, text: &str) -> Vec<Intent> {
        if row == TubeRow::Tubes {
            let same = self
                .tube()
                .is_some_and(|view| view.settings.knobs().number.to_string() == text.trim());
            return match (same, tube_number(value)) {
                (false, Some(n)) => self.tube_send(TubeChange::Number { n }),
                _ => Vec::new(),
            };
        }
        let same = self
            .tube_range(row)
            .is_some_and(|(span, now)| plain(now, span.step) == text);
        match same {
            true => Vec::new(),
            false => self.tube_set(row, value),
        }
    }

    /// The voicing's output impedance range as the pane's `Amp's out` row says it: `OTL 25 to
    /// 120 \u{3a9}`.
    pub(crate) fn zout_words(&self) -> Option<String> {
        let voicing = self.tube()?.settings.voicing;
        let (low, high) = zout_range(voicing);
        let text = |v: f32| plain(f64::from(v), if v < 1.0 { 0.1 } else { 1.0 });
        Some(format!(
            "{} {} to {} \u{3a9}",
            tube_voicing_label(voicing),
            text(low),
            text(high)
        ))
    }
}

#[cfg(test)]
mod tests;
