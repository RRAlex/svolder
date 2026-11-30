// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The Visualizer screen's keys, and the mode Auto picks at the music's moments.

use crossterm::event::KeyCode;
use svolder_host::vu::Reference;
use svolder_ipc::config::{METER_GLOW, VISUALIZER_MODE, VU_REFERENCE};
use svolder_ipc::{MeterGlow, TuiValue, VisualizerMode};

use super::{App, Intent, TuiChange};
use crate::tui::music::moments::Moment;

/// The modes Auto moves through, in the order a Start, a NewTrack or a Section takes the next.
const AUTO_ORDER: [VisualizerMode; 5] = [
    VisualizerMode::Bars,
    VisualizerMode::Waterfall,
    VisualizerMode::Meters,
    VisualizerMode::Scope,
    VisualizerMode::Studio,
];

impl App {
    /// The mode in force: the configured one, and under Auto the one Auto has picked.
    pub fn vis_mode(&self) -> VisualizerMode {
        match self.tui.visualizer_mode {
            VisualizerMode::Auto => self.auto_mode,
            mode => mode,
        }
    }

    /// Take the moment the frames raised, as Auto does: a Drop shows Bars, a Breakdown Scope, and
    /// a Start, a NewTrack or a Section the next of Bars, Waterfall, Meters, Scope and Studio after
    /// the mode showing. Under any other mode the moment waits, to be dropped when the tab is
    /// entered or Auto is chosen.
    pub fn apply_moment(&mut self) {
        if self.tui.visualizer_mode != VisualizerMode::Auto {
            return;
        }
        let Some(moment) = self.pending_moment.take() else {
            return;
        };
        self.auto_mode = match moment {
            Moment::Drop => VisualizerMode::Bars,
            Moment::Breakdown => VisualizerMode::Scope,
            Moment::Start | Moment::NewTrack | Moment::Section => {
                let at = AUTO_ORDER.iter().position(|mode| *mode == self.auto_mode);
                AUTO_ORDER[at.map_or(0, |at| (at + 1) % AUTO_ORDER.len())]
            }
        };
    }

    /// What a key does on the Visualizer screen, once the keys every screen shares have not
    /// taken it: `←` and `→` step the mode and write it to `[tui]`; in Meters `g` steps the glow
    /// and `-` and `+` (or `=`) the VU reference a dB, each written the same way.
    pub(super) fn visualizer_key(&mut self, code: KeyCode) -> Vec<Intent> {
        let change = match code {
            KeyCode::Left => self.stepped_mode(VisualizerMode::prev),
            KeyCode::Right => self.stepped_mode(VisualizerMode::next),
            KeyCode::Char('g') if self.vis_mode() == VisualizerMode::Meters => {
                let at = MeterGlow::ALL
                    .iter()
                    .position(|g| *g == self.tui.meter_glow);
                let next = MeterGlow::ALL[at.map_or(0, |at| (at + 1) % MeterGlow::ALL.len())];
                Some(TuiChange::Set(&METER_GLOW, TuiValue::Word(next.name())))
            }
            KeyCode::Char('-') if self.vis_mode() == VisualizerMode::Meters => {
                self.stepped_reference(-1)
            }
            KeyCode::Char('+' | '=') if self.vis_mode() == VisualizerMode::Meters => {
                self.stepped_reference(1)
            }
            _ => None,
        };
        change.map(Intent::Tui).into_iter().collect()
    }

    /// The change that sets the mode to the one `step` gives from the configured mode.
    fn stepped_mode(&mut self, step: fn(VisualizerMode) -> VisualizerMode) -> Option<TuiChange> {
        let mode = step(self.tui.visualizer_mode);
        Some(TuiChange::Set(
            &VISUALIZER_MODE,
            TuiValue::Word(mode.name()),
        ))
    }

    /// The change that moves the VU reference `by` dB, or `None` at the end of its range.
    fn stepped_reference(&self, by: i32) -> Option<TuiChange> {
        let now = i32::from(self.tui.vu_reference);
        let next = Reference::new(now + by).db();
        (i32::from(next) != now)
            .then(|| TuiChange::Set(&VU_REFERENCE, TuiValue::Number(i64::from(next))))
    }
}
