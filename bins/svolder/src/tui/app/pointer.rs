// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What the mouse is doing: the drags it holds, the climb it started, its last press and the
//! tooltip it asks for.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Instant;

use super::divider::DividerDrag;
use super::glide::{BarDrag, StepPace, VolumeClimb};
use crate::tui::app::curve_drag::CurveDrag;
use crate::tui::boxes::tooltip::Tooltip;

/// A step of the Volume that waits for the device to say where the Volume stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(in crate::tui) struct WaitingStep {
    /// The raw step.
    pub(super) raw: i64,
    /// When it is written whatever the device has said.
    pub(super) until: Instant,
}

/// What the mouse is doing: the drags it holds, the climb it started, its last press and the
/// tooltip it asks for.
#[derive(Default)]
pub struct Pointer {
    /// What the pointer rests on and where a turn of the wheel goes
    /// ([`steady`](crate::tui::mouse::steady)).
    pub(crate) steady: crate::tui::mouse::steady::Steady,
    /// The band's point a press on the tone-control screen's curve holds, until its button is
    /// let go: dropped by `Esc`, a screen change and a box opening over the screen as well, and
    /// never carried over to another device, whose app starts without one.
    pub curve_drag: Option<CurveDrag>,
    /// The level bar a left press holds until its button is let go
    /// ([`glide`](super::glide)).
    pub bar_drag: Option<BarDrag>,
    /// The Volume's steps written that the device has not said it is at yet, the oldest first: how a
    /// held bar tells the echo of its own step from another hand's turn
    /// ([`App::heard_at`](super::App)).
    pub(super) wrote: VecDeque<i64>,
    /// The number of the last press that took hold of the Volume bar ([`Pointer::hold_bar`]), which
    /// goes with every step of it: by it the daemon knows them for one hand's.
    pub(in crate::tui) hold: u64,
    /// The Volume's step that waits, unwritten, for the device to say where the Volume stands
    /// ([`App::step_waits`](super::App)).
    pub(in crate::tui) waiting: Option<WaitingStep>,
    /// The bar between the Controls and Tone panes a left press holds until its button is let go
    /// ([`divider`](super::divider)).
    pub divider_drag: Option<DividerDrag>,
    /// When the split of the device screen, moved and not yet saved, is due to be written to the
    /// configuration file: the moment the bar was let go, or a quiet after the last nudge.
    pub split_due: Option<Instant>,
    /// The Volume climbing toward a target above what it may jump
    /// to ([`glide`](super::glide)).
    pub climb: Option<VolumeClimb>,
    /// The pace one-notch raises of the Volume keep above three quarters of its range, from the
    /// keys and the wheel alike ([`glide`](super::glide)).
    pub(crate) step_pace: Option<StepPace>,
    /// The cell and the moment of the last left press, for a second press on that same cell soon
    /// enough after it to make a double-click
    /// ([`mouse::note_press`](super::super::mouse::note_press)):
    /// `None` before the first, and after a double-click, so a third press starts over.
    pub last_press: Option<((u16, u16), Instant)>,
    /// Whether the left press being read is the second of a double-click, as
    /// [`mouse::note_press`](super::super::mouse::note_press) found it before the press is
    /// resolved.
    pub double_click: bool,
    /// The tooltip the pointer's resting asks for, pending or showing
    /// ([`tooltip`](crate::tui::boxes::tooltip)).
    pub tooltip: Option<Tooltip>,
    /// Whether the pointer rests on the Web UI box's link, as the last frame's hits have it: the
    /// box draws every line of the link underlined while it does.
    pub over_link: bool,
    /// Whether the pointer rests on the Controls pane's Path row, as the last frame's hits have
    /// it: the row's scroll stands still while it does. It is read from the last pointer move
    /// only, so a layout that moves under a resting pointer, or a pointer that leaves the
    /// terminal, keeps it until the next move.
    pub over_path: bool,
}

impl Pointer {
    /// Number a new hold of the Volume bar, apart from every other of this terminal's and of
    /// another one's.
    pub(super) fn hold_bar(&mut self) {
        static HOLDS: AtomicU64 = AtomicU64::new(0);
        let count = HOLDS.fetch_add(1, Ordering::Relaxed);
        self.hold = (u64::from(std::process::id()) << 32) | (count & u64::from(u32::MAX));
    }
}
