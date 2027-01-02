// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Which side the volume and the tone control are shown and changed for: the device's own, or
//! the computer's. One switch flips every screen that has one; flipping writes nothing.
//!
//! The computer side has a mode (`Off` or `EQ`) and a table of points, `a` adding one and `x`
//! removing the focused one. Every change goes out as an [`Intent::HostEq`].

use svolder_host::eq::{EqView, HAND, PointView, hold};
use svolder_ipc::HostEqOp;

use crate::tui::host::HOST_OFF;

use super::{App, ControlsCursor, Holding, Intent, Screen, ToneRow};

/// Which side is shown.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Side {
    /// The device's own volume and tone control.
    #[default]
    Dac,
    /// The computer's.
    Computer,
}

/// The gain one press of an arrow on a point moves it, in dB.
const GAIN_STEP: f64 = 0.5;
/// What one press of `[` or `]` multiplies or divides a point's Q by.
pub(super) const Q_FACTOR: f64 = 1.1;
/// The frequency a new point starts at, in Hz.
const NEW_F: f64 = 1000.0;
/// The Q a new point starts with.
const NEW_Q: f64 = 1.0;

/// The cursor id of the Target row: the switch is no control's row, so it has an address of its
/// own for the trail and the shimmer to name it by. Safe: it is only a key into the frame's
/// drawn rows for effects, never written to a device or used to find a control.
pub(crate) const SWITCH_ROW: svolder_proto::FunctionId =
    svolder_proto::FunctionId::three(255, 255, 255);

impl App {
    /// Whether the switch is drawn: the computer's controls are there to flip to, or say why
    /// they are not. Its volume alone is enough with no device open, as the computer is then all
    /// there is to show, and while its side is the one shown, so the volume keys never pass to a
    /// device that opens behind it.
    pub fn computer_offered(&self) -> bool {
        let shown = self.session.holding.is_some() || self.side == Side::Computer;
        let volume_alone = shown && self.host.computer.volume.is_some();
        self.tui.host_audio && (self.host.computer.offered() || volume_alone)
    }

    /// Whether the device screen shows the computer alone: the computer's side with no device
    /// open. Where this does not hold, a screen with no device open draws the waiting panel.
    pub(crate) fn computer_alone(&self) -> bool {
        self.session.holding.is_some() && self.on_computer()
    }

    /// Whether there is a device to speak of: one open or waited for, or one in the device list.
    pub(crate) fn device_known(&self) -> bool {
        !matches!(self.session.holding, Some(Holding::Nothing { .. }))
            || !self.devices.rows.is_empty()
    }

    /// Whether the switch between a device and the computer has two sides to offer.
    pub(crate) fn switch_shown(&self) -> bool {
        self.computer_offered() && self.device_known()
    }

    /// Whether what is on screen is from before the link dropped: never of the computer shown
    /// with no device.
    pub(crate) fn stale(&self) -> bool {
        !self.session.connected && !self.computer_alone()
    }

    /// Why the computer's EQ cannot be used, while the computer is shown alone: said where its
    /// table would be, since no switch may be there to say it.
    pub(crate) fn eq_refused(&self) -> Option<&str> {
        self.host
            .computer
            .unavailable()
            .filter(|_| self.computer_alone())
    }

    /// The tone control the Controls screen draws its Tone pane for: the open device's, and with
    /// the computer alone the computer's ([`App::preset_spec`]).
    pub(crate) fn shown_eq(&self) -> Option<&svolder_profiles::EqSpec> {
        match self.computer_alone() {
            true => self.tone_spec(),
            false => self.profile.eq.as_ref(),
        }
    }

    /// The tone control the shared preset list is built for: the device's own, and on the
    /// computer's side a device with none (a Loki Max) is given the Gungnir 2's five bands, as
    /// `svolder host eq apply` does. Nothing built from it is written to the device.
    pub(crate) fn preset_spec(&self) -> Option<svolder_profiles::EqSpec> {
        self.tone_spec().cloned()
    }

    /// The tone control the tone-control screen is laid out for, which is the one
    /// [`App::preset_spec`] names. `None` where there is no such screen: a device with no tone
    /// control, on its own side.
    pub(crate) fn tone_spec(&self) -> Option<&svolder_profiles::EqSpec> {
        if let Some(eq) = self.profile.eq.as_ref() {
            return Some(eq);
        }
        if !self.on_computer() {
            return None;
        }
        static FALLBACK: std::sync::OnceLock<Option<svolder_profiles::EqSpec>> =
            std::sync::OnceLock::new();
        FALLBACK
            .get_or_init(|| {
                svolder_profiles::Registry::builtin()
                    .ok()?
                    .get("gungnir2-v2")?
                    .eq
                    .clone()
            })
            .as_ref()
    }

    /// Leave the tone-control screen for the device's where there is nothing to draw on it: a
    /// device with no tone control whose computer's side is no longer the one shown, or a device
    /// that is waited for, whose tone control is known once it opens.
    pub(crate) fn settle_screen(&mut self) {
        if self.screen == Screen::Tone && self.tone_spec().is_none() {
            self.show(Screen::Device);
            self.tone_left = matches!(
                self.session.holding,
                Some(crate::tui::app::Holding::Waiting { .. })
            );
        }
    }

    /// The screen the app that replaces this one starts on: the one showing, or the tone-control
    /// screen a wait took away ([`App::settle_screen`]).
    pub(crate) fn screen_to_keep(&self) -> Screen {
        match self.tone_left {
            true => Screen::Tone,
            false => self.screen,
        }
    }

    /// Whether the computer's controls are there and can be used, so the screens lay a switch
    /// out: the reason line stands in its place otherwise.
    pub fn switch_offered(&self) -> bool {
        self.switch_shown() && self.host.computer.unavailable().is_none()
    }

    /// Whether the switch is a row the keys can be on: the computer's controls are there and can
    /// be used (the reason line that stands in the switch's place otherwise is not focusable), and
    /// the screen showing drew it at its last frame (a pane with no room for it has no row).
    pub fn switch_available(&self) -> bool {
        self.switch_offered()
            && match self.screen {
                Screen::Tone => self.drawn.tone_switch.get(),
                _ => self.drawn.controls_switch.get(),
            }
    }

    /// Whether the Controls pane has a switch row of its own over the selected row: the one
    /// carrying the volume, the device's own or the Host group's while the computer is shown.
    fn switch_over_selected(&self) -> bool {
        self.screen == Screen::Device
            && self.pane == super::Pane::Controls
            && self.switch_available()
            && (self.focused_volume_row()
                || (self.on_computer()
                    && self.host_row() == Some(crate::tui::host::HostRow::Volume)))
    }

    /// Whether the selected row is the Host group's Volume row on the device's side of a device
    /// with no volume of its own: the row is the switch itself, with no bar under it, so the
    /// keys are on the switch whenever they are on the row.
    fn switch_is_the_row(&self) -> bool {
        self.screen == Screen::Device
            && self.pane == super::Pane::Controls
            && self.switch_available()
            && !self.on_computer()
            && self.host_row() == Some(crate::tui::host::HostRow::Volume)
    }

    /// Whether the selected control is the device's volume.
    fn focused_volume_row(&self) -> bool {
        match (self.selected_control(), self.volume()) {
            (Some(selected), Some(volume)) => selected.id == volume.id,
            _ => false,
        }
    }

    /// Whether the keys are on the switch row: the tone-control screen's `Target` row, or on the
    /// Controls pane the line over the Volume row.
    pub fn switch_focused(&self) -> bool {
        match self.screen {
            Screen::Tone => self.tone.row == ToneRow::Target && self.switch_available(),
            _ => {
                self.switch_is_the_row() || (self.cursor.on_target() && self.switch_over_selected())
            }
        }
    }

    /// Drop a focus on the switch that no longer holds: the controls became unusable, the row
    /// moved. Called before every key and when the session reaches the host, so a switch that
    /// comes back is not focused again behind the user's back.
    pub(crate) fn settle_switch(&mut self) {
        if self.tone.row == ToneRow::Target && !self.switch_focused() {
            self.tone.row = ToneRow::Mode;
        }
        if let ControlsCursor::Target { over } = self.cursor
            && !self.switch_focused()
        {
            self.cursor = ControlsCursor::Row(over);
        }
    }

    /// The cursor over the selected row: on the switch line when `target`, else on the row.
    fn cursor_over(&self, target: bool) -> ControlsCursor {
        match target {
            true => ControlsCursor::Target {
                over: self.selected(),
            },
            false => ControlsCursor::Row(self.selected()),
        }
    }

    /// `↑` from the row under the switch moves onto the switch, `↓` from the switch back down.
    /// Answers whether the move was the switch's. On the tone screen the switch is a row of the
    /// tone control ([`ToneRow::Target`]) and [`App::move_tone_row`] moves it.
    pub(crate) fn move_onto_switch(&mut self, delta: isize) -> bool {
        if self.screen == Screen::Tone {
            return false;
        }
        if self.switch_is_the_row() {
            return false;
        }
        if self.switch_focused() {
            if delta > 0 || self.selected() == 0 {
                self.cursor = self.cursor_over(delta <= 0);
                return true;
            }
            self.cursor = ControlsCursor::Row(self.selected());
            return false;
        }
        self.cursor = self.cursor_over(delta < 0 && self.switch_over_selected());
        self.cursor.on_target()
    }

    /// After a `↓` that moved the selection off row `from`: where it landed on the row that
    /// carries the switch, the switch is the line it lands on, with the Volume row's bar under
    /// it one more `↓` away.
    pub(crate) fn land_on_switch(&mut self, from: usize) {
        if self.selected() != from && self.switch_over_selected() {
            self.cursor = self.cursor_over(true);
        }
    }

    /// Focus the switch row, the way a click on it does: where the screen has one.
    pub(crate) fn focus_switch(&mut self) {
        if !self.switch_available() {
            return;
        }
        let from = self.cursor_id();
        match self.screen {
            Screen::Tone => self.tone.row = ToneRow::Target,
            Screen::Device => {
                let at = match self.volume() {
                    Some(volume) => self.rows().iter().position(|r| r.control.id == volume.id),
                    None => self
                        .host_rows()
                        .iter()
                        .position(|row| *row == crate::tui::host::HostRow::Volume)
                        .map(|at| self.rows().len() + at),
                };
                if let Some(at) = at {
                    self.frame_flags.pane_changed |= self.pane != super::Pane::Controls;
                    self.pane = super::Pane::Controls;
                    self.cursor = ControlsCursor::Target { over: at };
                }
            }
            _ => {}
        }
        self.cursor_moved(from);
    }

    /// A click on the switch row: focus it, and on a name pick that side.
    pub(crate) fn click_target(&mut self, side: Option<Side>) -> Vec<Intent> {
        self.focus_switch();
        match side {
            Some(side) => self.pick_side(side),
            None => Vec::new(),
        }
    }

    /// Pick `side` for the screens, the way `←` (the device) and `→` (the computer) do on the
    /// switch row; nothing happens where it is the side shown.
    pub(crate) fn pick_side(&mut self, side: Side) -> Vec<Intent> {
        match (side == Side::Computer) == self.on_computer() {
            true => Vec::new(),
            false => self.flip_side(),
        }
    }

    /// The keys of the switch row while it is focused: `←` the device, `→` the computer,
    /// `Space` and `Enter` the other side. `None` for any other key.
    pub(crate) fn switch_key(&mut self, code: crossterm::event::KeyCode) -> Option<Vec<Intent>> {
        use crossterm::event::KeyCode;
        if !self.switch_focused() {
            return None;
        }
        Some(match code {
            KeyCode::Left => self.pick_side(Side::Dac),
            KeyCode::Right => self.pick_side(Side::Computer),
            KeyCode::Char(' ') | KeyCode::Enter => self.flip_side(),
            // `+`, `-` and `m` are the volume's, and the row shows Target: they do nothing.
            KeyCode::Char('+' | '=' | '-' | 'm') => Vec::new(),
            _ => return None,
        })
    }

    /// Whether the computer's side is the one shown.
    pub fn on_computer(&self) -> bool {
        self.side == Side::Computer && self.computer_offered()
    }

    /// Take away the words of a landing that found no device where that is no failure: there is
    /// none anywhere ([`DevicesScreen::none_to_open`](super::DevicesScreen::none_to_open)) and the
    /// computer can be used.
    pub(crate) fn settle_no_device(&mut self) {
        if self.devices.none_to_open
            && self.host.computer.usable()
            && let Some(Holding::Nothing { why }) = &mut self.session.holding
        {
            *why = None;
        }
    }

    /// Why there is nothing to use, and what to do about it, where svolder is used with this
    /// computer only and the computer's controls cannot be used: what the Devices and Controls
    /// screens say then in place of a device to add or open.
    pub(crate) fn computer_failure(&self) -> Option<(String, String)> {
        let alone = self.devices.computer_only && self.devices.none_to_open;
        let nothing = matches!(self.session.holding, Some(Holding::Nothing { .. }));
        let computer = &self.host.computer;
        if !alone || !nothing || (self.asks_host() && computer.usable()) {
            return None;
        }
        let why = computer.unavailable().unwrap_or(HOST_OFF);
        let next = match why == HOST_OFF {
            true => "Turn on Host audio in Settings (s) and `enabled` under [host] in \
                     config.toml, and run svolderd in your session without SVOLDER_HOST=off. \
                     `svolder doctor` checks PipeWire."
                .to_string(),
            false => format!(
                "Install {}, then run `svolder daemon restart`. `svolder doctor` says what is \
                 missing.",
                svolder_ipc::checks::PIPEWIRE_PACKAGES
            ),
        };
        Some((why.to_string(), next))
    }

    /// Show the computer's side as a start would have, for a computer that host audio turned on in
    /// Settings has brought: with no device open, no side the user went to and no choice between
    /// several devices to make. The screen stays.
    pub(crate) fn begin_on_computer(&mut self) {
        let to_pick = matches!(self.session.holding, Some(Holding::Nothing { .. }))
            && self.devices.rows.len() > 1
            && self.devices.default_device.is_none();
        if self.session.holding.is_some()
            && !self.side_picked
            && !to_pick
            && self.host.computer.usable()
        {
            self.side = Side::Computer;
        }
    }

    /// The computer EQ as last heard.
    pub(crate) fn computer_eq(&self) -> Option<&EqView> {
        self.host.computer.eq.as_deref()
    }

    /// The name of the preset on the computer while the computer EQ is on and its points are
    /// still that preset's.
    pub(crate) fn computer_preset(&self) -> Option<String> {
        self.computer_eq()
            .filter(|eq| eq.on)
            .and_then(|eq| eq.preset.clone())
    }

    /// The computer's view changed: a preset the DAC was flattened for is on the computer now, so
    /// a later refusal is no refusal of that move.
    pub(crate) fn note_computer_view(&mut self) {
        self.fix_plays_highlight();
        // Crossfeed that turned itself off says why, once, in a toast.
        let note = self.crossfeed().and_then(|view| view.note.clone());
        if note != self.tone.xf_note {
            if let Some(why) = note.clone() {
                self.notify(why);
            }
            self.tone.xf_note = note;
        }
        // The tube stage's note, likewise.
        let note = self.tube().and_then(|view| view.note.clone());
        if note != self.tone.tube_note {
            if let Some(why) = note.clone() {
                self.notify(why);
            }
            self.tone.tube_note = note;
        }
        self.note_speakers_view();
        self.unfold_focus();
        // A stage the view no longer has gives the keys back to the mode row.
        let gone = match self.tone.row {
            ToneRow::Ld(_) => !self.ld_shown(),
            ToneRow::Bypass => self.bypass_view().is_none(),
            ToneRow::Tube(_) => !self.tube_shown(),
            ToneRow::Strip(stage) => !self.stages().contains(&stage),
            _ => false,
        };
        if gone {
            self.tone.row = ToneRow::Mode;
        }
        let applied = self.computer_preset();
        if self.presets.computer_flattened.is_some()
            && applied.as_ref() == self.presets.computer_flattened.as_ref()
        {
            self.presets.computer_flattened = None;
        }
    }

    /// The computer's points as the correction they play, for a preset saved from them.
    pub(crate) fn computer_correction(&self) -> Option<svolder_profiles::tone::apo::Correction> {
        use svolder_profiles::tone::apo::{Correction, FilterKind, SourceFilter};
        let eq = self.computer_eq()?;
        let filters = self
            .computer_points()
            .iter()
            .map(|point| {
                Some(SourceFilter {
                    kind: point.kind.parse::<FilterKind>().ok()?,
                    f: point.f,
                    g: point.g,
                    q: point.q,
                })
            })
            .collect::<Option<Vec<_>>>()?;
        Some(Correction {
            preamp_db: eq.preamp_db,
            filters,
        })
    }

    /// The computer's points, with the one a drag holds drawn where the pointer put it.
    pub(crate) fn computer_points(&self) -> Vec<PointView> {
        let mut points = self
            .computer_eq()
            .map(|eq| eq.points.clone())
            .unwrap_or_default();
        if let Some(drag) = self.pointer.curve_drag.as_ref()
            && let Some([f, g, q]) = drag.point.as_deref().and_then(|held| held.shown)
            && let Some(index) = super::curve_drag::point_index(&points, drag)
            && let Some(point) = points.get_mut(index)
        {
            (point.f, point.g, point.q) = (f, g, q);
        }
        points
    }

    /// Whether the device screen's Tone pane has folded the computer's points table away: the EQ
    /// is off and the pane, as last drawn, is too short for every point and every row under them.
    /// No point is there to focus, step to or click while it is.
    pub(crate) fn tone_folded(&self) -> bool {
        // A pane never drawn (size 0) has folded nothing.
        let size = self.drawn.tone_pane.get();
        self.screen == Screen::Device
            && self.on_computer()
            && size.1 > 0
            && crate::tui::screens::device::computer_folds(self, size)
    }

    /// A point the table folded away from under the cursor gives the keys back to the mode row. No
    /// matter what folded the table or put the focus there (a flip, a resize or divider drag, the
    /// tone screen, the DAC's loudness, a new view), the one rule runs before a key or a mouse
    /// event acts, on the pane as last drawn, so no key edits a point that is not on the screen.
    pub(crate) fn unfold_focus(&mut self) {
        if matches!(self.tone.row, ToneRow::Point(_)) && self.tone_folded() {
            self.tone.row = ToneRow::Mode;
        }
    }

    /// The focused point, held inside the table.
    pub(crate) fn focused_point(&self) -> usize {
        self.tone
            .point
            .min(self.computer_points().len().saturating_sub(1))
    }

    /// Flip to the other side, writing nothing but the last value of a computer drag in progress.
    /// Where the computer's controls are not there, or cannot be used beside an open device, the
    /// toast says why and the device's side stays. From the computer's side there is always the
    /// way to a device, and with none open the computer is shown for its volume alone.
    pub(crate) fn flip_side(&mut self) -> Vec<Intent> {
        if !self.computer_offered() {
            self.warn("computer controls are not available here");
            return Vec::new();
        }
        // With no device anywhere the computer's side is the only one.
        if self.on_computer() && !self.device_known() {
            return Vec::new();
        }
        let alone = self.session.holding.is_some() && self.host.computer.usable();
        if !self.on_computer()
            && !alone
            && let Some(why) = self.host.computer.unavailable().map(str::to_string)
        {
            self.warn(why);
            return Vec::new();
        }
        // A computer point still held goes out as the last value of its drag, the one it is
        // already playing, so the daemon keeps the points; nothing else is written.
        let held = self
            .pointer
            .curve_drag
            .as_ref()
            .is_some_and(|drag| drag.point.is_some());
        let intents = match held {
            true => super::curve_drag::release_point(self, None),
            false => Vec::new(),
        };
        self.pointer.curve_drag = None;
        self.tone.edit_line = None;
        self.tone.xf_line = None;
        // On the device's side the Host group's Volume row is the switch itself: the cursor stays
        // on the switch line when the row becomes a line and a bar.
        let on_switch = self.switch_focused()
            || (self.screen == Screen::Device
                && self.pane == super::Pane::Controls
                && !self.on_computer()
                && self.host_row() == Some(crate::tui::host::HostRow::Volume));
        self.side = match self.side {
            Side::Dac => Side::Computer,
            Side::Computer => Side::Dac,
        };
        self.side_picked = true;
        self.note_shown();
        self.tone.row = match (self.side, self.tone.row) {
            (Side::Computer, ToneRow::Band | ToneRow::Loudness) => ToneRow::Point(self.tone.point),
            (
                Side::Dac,
                ToneRow::Point(_)
                | ToneRow::Crossfeed(_)
                | ToneRow::Ld(_)
                | ToneRow::Strip(_)
                | ToneRow::Bypass
                | ToneRow::Tube(_),
            ) => ToneRow::Band,
            (_, row) => row,
        };
        self.unfold_focus();
        if self.screen == Screen::Device {
            self.cursor = self.cursor_over(on_switch);
        }
        self.settle_screen();
        self.frame_flags.screen_changed = true;
        intents
    }

    /// Say that the device which was waited for is open behind the computer's side, and that `C`
    /// shows it; nothing where its own side is the one shown.
    pub(crate) fn say_here(&mut self) {
        if self.side != Side::Computer {
            return;
        }
        self.session.behind = true;
        self.notify(self.here_words());
    }

    /// The words of [`App::say_here`].
    fn here_words(&self) -> String {
        format!("{} is here: C shows it", self.session.device_name)
    }

    /// A side was flipped to: the device that opened behind the computer's is not behind it any
    /// more, and the toast that says so goes. No side has come up by itself any more either.
    fn note_shown(&mut self) {
        self.session.behind = false;
        self.session.came_up = None;
        if self
            .toast()
            .is_some_and(|toast| toast.text == self.here_words())
        {
            self.dismiss_toast();
        }
    }

    /// Whether `C` goes to the device from the screen being shown, which has no side of its own:
    /// while the device that opened behind the computer's side has not been shown.
    pub(super) fn shows_it_from_here(&self) -> bool {
        self.session.behind
            && self.session.holding.is_none()
            && self.on_computer()
            && !matches!(self.screen, Screen::Device | Screen::Tone)
    }

    /// Focus point `index` of the computer's table.
    pub(crate) fn focus_point(&mut self, index: usize) {
        self.tone.xf_line = None;
        self.tone.point = index;
        self.tone.row = ToneRow::Point(index);
        if self.screen == Screen::Device {
            self.pane = super::Pane::Tone;
        }
    }

    /// The computer EQ turned `on` or off, or the other way from now when `None`.
    pub(crate) fn computer_mode(&self, on: Option<bool>) -> Vec<Intent> {
        let on = on.unwrap_or_else(|| !self.computer_eq().is_some_and(|eq| eq.on));
        vec![Intent::eq(HostEqOp::Mode { on })]
    }

    /// Step the computer's mode, `Off` before `EQ`.
    pub(crate) fn step_computer_mode(&self, dir: i64) -> Vec<Intent> {
        let on = self.computer_eq().is_some_and(|eq| eq.on);
        match (on, dir > 0) {
            (false, true) | (true, false) => self.computer_mode(Some(dir > 0)),
            _ => Vec::new(),
        }
    }

    /// Add a point after the last: a peaking point at 1 kHz, flat, as wide as Q 1.
    pub(crate) fn add_point(&mut self) -> Vec<Intent> {
        let Some(eq) = self.computer_eq() else {
            return Vec::new();
        };
        if eq.points.len() >= usize::from(eq.max.max(1)) {
            let max = eq.max;
            self.warn(format!("the computer EQ holds {max} points"));
            return Vec::new();
        }
        // A folded table shows no point to add to: the key does nothing, and says why.
        if self.tone_folded() {
            self.warn(
                "the points are folded away: turn the EQ on, or make the pane taller".to_string(),
            );
            return Vec::new();
        }
        let at = eq.points.len();
        self.focus_point(at);
        vec![Intent::eq(HostEqOp::Add {
            kind: "PK".into(),
            f: NEW_F,
            g: 0.0,
            q: NEW_Q,
        })]
    }

    /// Remove the focused point; the only point left is set flat instead (0 dB, its frequency,
    /// type and Q as they are), and stays.
    pub(crate) fn remove_point(&mut self) -> Vec<Intent> {
        let points = self.computer_points();
        let count = points.len();
        let at = self.focused_point();
        let slot = points.get(at).map_or(0, |point| point.slot);
        if count > 1 {
            self.focus_point(at.saturating_sub(usize::from(at + 1 == count)));
        }
        vec![Intent::eq(HostEqOp::Remove {
            index: wire(at),
            slot: held_slot(slot),
        })]
    }

    /// The computer's table was replaced: the focus stays on the point it was on. The daemon
    /// lists the points by frequency when an edit ends, so the point may be elsewhere in the new
    /// list, with new values when the edit was its own.
    pub(crate) fn follow_point(&mut self, before: &[PointView]) {
        let after = self.computer_points();
        let at = self.tone.point;
        let to = followed(before, &after, at);
        if to == at {
            return;
        }
        self.tone.point = to;
        if matches!(self.tone.row, ToneRow::Point(_)) {
            self.tone.row = ToneRow::Point(to);
        }
    }

    /// Cycle point `at`'s type: PK, LSC, HSC and round.
    pub(crate) fn cycle_point_type(&self, at: usize) -> Vec<Intent> {
        let Some(point) = self.computer_points().get(at).cloned() else {
            return Vec::new();
        };
        let next = match point.kind.as_str() {
            "PK" => "LSC",
            "LSC" => "HSC",
            _ => "PK",
        };
        vec![Intent::eq(HostEqOp::Set {
            index: wire(at),
            slot: held_slot(point.slot),
            kind: Some(next.to_string()),
            f: None,
            g: None,
            q: None,
            done: true,
        })]
    }

    /// Put every point at 0 dB.
    pub(crate) fn flatten_computer(&self) -> Vec<Intent> {
        self.computer_points()
            .iter()
            .enumerate()
            .filter(|(_, point)| point.g != 0.0)
            .map(|(at, point)| set_point(at, point.slot, [None, Some(0.0), None], true))
            .collect()
    }

    /// Step the focused point's gain, `dir` times half a dB.
    pub(crate) fn nudge_point_gain(&self, at: usize, dir: i64) -> Vec<Intent> {
        let Some(point) = self.computer_points().get(at).cloned() else {
            return Vec::new();
        };
        let g = hold(point.g + GAIN_STEP * dir.signum() as f64, HAND.g, point.g);
        match g == point.g {
            true => Vec::new(),
            false => vec![set_point(at, point.slot, [None, Some(g), None], true)],
        }
    }

    /// Move the focused point's frequency by `octaves`.
    pub(crate) fn step_point_frequency(&self, octaves: f64) -> Vec<Intent> {
        let at = self.focused_point();
        let Some(point) = self.computer_points().get(at).cloned() else {
            return Vec::new();
        };
        let f = hold(point.f * 2f64.powf(octaves), HAND.f, point.f);
        match f == point.f {
            true => Vec::new(),
            false => vec![set_point(at, point.slot, [Some(f), None, None], true)],
        }
    }

    /// Multiply point `at`'s Q by `factor`.
    pub(crate) fn step_point_q(&self, at: usize, factor: f64) -> Vec<Intent> {
        let Some(point) = self.computer_points().get(at).cloned() else {
            return Vec::new();
        };
        let q = hold(point.q * factor, HAND.q, point.q);
        match q == point.q {
            true => Vec::new(),
            false => vec![set_point(at, point.slot, [None, None, Some(q)], true)],
        }
    }

    /// What the Q keys multiply by.
    pub(crate) fn q_factor(up: bool) -> f64 {
        match up {
            true => Q_FACTOR,
            false => 1.0 / Q_FACTOR,
        }
    }

    /// The tone-control screen's keys on the computer side.
    pub(super) fn computer_tone_key(
        &mut self,
        code: crossterm::event::KeyCode,
    ) -> Option<Vec<Intent>> {
        use crossterm::event::KeyCode;
        let at = self.focused_point();
        Some(match code {
            KeyCode::Char('a') => self.add_point(),
            KeyCode::Char('x') => self.remove_point(),
            KeyCode::Char('f') => self.bypass_set(None),
            KeyCode::Char('0') => self.flatten_computer(),
            KeyCode::Char(',') => self.step_point_frequency(-1.0 / 12.0),
            KeyCode::Char('.') => self.step_point_frequency(1.0 / 12.0),
            KeyCode::Char('[') => self.step_point_q(at, Self::q_factor(false)),
            KeyCode::Char(']') => self.step_point_q(at, Self::q_factor(true)),
            KeyCode::Char(digit @ '1'..='9') => {
                let index = digit as usize - '1' as usize;
                if index < self.computer_points().len() && !self.tone_folded() {
                    self.focus_point(index);
                }
                Vec::new()
            }
            KeyCode::Char('y') => self.cycle_point_type(at),
            KeyCode::Enter => {
                self.open_point_line(at, 0);
                Vec::new()
            }
            _ => return None,
        })
    }
}

/// Where the point at `at` of `before` is listed in `after`: where it kept its values, else the
/// one point whose values are new when it is the one whose values went (an edit of its own), else
/// where it was. A point just added (`at` one past the end) is the one that is new.
pub(crate) fn followed(before: &[PointView], after: &[PointView], at: usize) -> usize {
    // Points that carry their slot are followed by it: it is theirs for as long as they exist.
    if before.iter().chain(after).all(|point| point.slot != 0) {
        let last = after.len().saturating_sub(1);
        return match before.get(at) {
            Some(held) => after
                .iter()
                .position(|point| point.slot == held.slot)
                .unwrap_or(at.min(last)),
            None => after
                .iter()
                .position(|point| before.iter().all(|old| old.slot != point.slot))
                .filter(|_| at == before.len())
                .unwrap_or(at),
        };
    }
    let without = |list: &[PointView], other: &[PointView]| {
        let mut left: Vec<&PointView> = other.iter().collect();
        list.iter()
            .enumerate()
            .filter(
                |(_, point)| match left.iter().position(|held| held == point) {
                    Some(found) => {
                        left.remove(found);
                        false
                    }
                    None => true,
                },
            )
            .map(|(index, _)| index)
            .collect::<Vec<_>>()
    };
    let (gone, new) = (without(before, after), without(after, before));
    let Some(held) = before.get(at) else {
        // a point added: it is the one that is new, wherever the frequency lists it
        return match (at == before.len(), new.as_slice()) {
            (true, [added]) if after.len() == before.len() + 1 => *added,
            _ => at,
        };
    };
    if after.get(at) == Some(held) {
        return at;
    }
    let nearest = after
        .iter()
        .enumerate()
        .filter(|(_, point)| *point == held)
        .map(|(index, _)| index)
        .min_by_key(|index| index.abs_diff(at));
    if let Some(index) = nearest {
        return index;
    }
    match (gone.as_slice(), new.as_slice()) {
        ([gone], [new]) if *gone == at => *new,
        _ => at.min(after.len().saturating_sub(1)),
    }
}

/// A point index as the wire counts it, from 1.
pub(crate) fn wire(index: usize) -> u8 {
    u8::try_from(index + 1).unwrap_or(u8::MAX)
}

/// The slot a request names its point by: the one the table lists it with, `None` when the
/// daemon gave none (0), and the index holds.
pub(crate) fn held_slot(slot: u8) -> Option<u8> {
    (slot != 0).then_some(slot)
}

/// One `Set` of a point's `[f, g, q]`, those given, for the point at `index` that holds `slot`:
/// the daemon changes the point in that slot even when another front end has re-sorted the table
/// since, and refuses the change when the point is gone.
pub(crate) fn set_point(index: usize, slot: u8, [f, g, q]: [Option<f64>; 3], done: bool) -> Intent {
    Intent::eq(HostEqOp::Set {
        index: wire(index),
        slot: held_slot(slot),
        kind: None,
        f,
        g,
        q,
        done,
    })
}

#[cfg(test)]
mod tests;
