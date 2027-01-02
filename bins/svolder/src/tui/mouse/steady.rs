// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What keeps the wheel, and a press on the Volume bar, to the control they were aimed at while
//! the layout moves under a resting pointer.
//!
//! A turn of the wheel begins with a notch [`STEADY`] or more after the last one, or with the
//! pointer in another cell than at the last one. Every further notch goes to the control the first
//! one hit, wherever the layout has put it by then, and to nothing when that control is not drawn.
//! A turn whose first notch hits no control has none: each notch is then read as a first one.
//!
//! A control that came under the resting pointer through a change of the layout less than
//! [`STEADY`] ago takes neither the turn that begins on it nor a press on the Volume bar that asks
//! for more than its level. Turning the Volume down is never held back.

use std::time::{Duration, Instant};

use crossterm::event::{MouseEvent, MouseEventKind};
use svolder_proto::FunctionId;

use super::{Hit, HitMap, MouseAction, resolve_wheel, wheel_on};
use crate::tui::app::curve_drag::{self, Gesture};
use crate::tui::app::{App, Ld, TubeRow, Xf};
use crate::tui::host::HostRow;

/// How long a rest of the wheel ends a turn, and how long a control that has just come under the
/// pointer is left alone.
pub const STEADY: Duration = Duration::from_millis(500);

/// A control the wheel steps, by what it is rather than where it is drawn.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Target {
    /// A row of the device's own controls.
    Control(FunctionId),
    /// The computer's volume.
    ComputerVolume,
    /// A band of the tone control, or of the computer's table (`true`).
    Band(bool, usize),
    /// The tone control's Loudness.
    Loudness,
    /// A row of the computer's Crossfeed section.
    Crossfeed(Xf),
    /// A row of the computer's Tube panel.
    Tube(TubeRow),
    /// A row of the computer's Loudness section.
    Ld(Ld),
    /// The Response curve of the tone control, or of the computer's table (`true`), which the
    /// wheel turns a band's Q on.
    Curve(bool),
}

/// Where the notches of a turn go.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Goes {
    /// To what is under the pointer: the turn has hit no control.
    Under,
    /// Nowhere: it began on a control that had just come under the pointer.
    Held,
    /// To the control the first notch hit, with the band it had on the curve.
    To(Target, usize),
}

/// A turn of the wheel: the cell and the moment of its last notch, and where they go.
#[derive(Debug, Clone, Copy)]
struct Turn {
    cell: (u16, u16),
    at: Instant,
    goes: Goes,
}

/// The cell the pointer rests in, the control drawn there, and when a change of the layout put it
/// there (`None` for one the pointer came to).
#[derive(Debug, Clone, Copy)]
struct Rest {
    cell: (u16, u16),
    under: Option<Target>,
    came: Option<Instant>,
}

/// What the pointer rests on and where the wheel's turn goes.
#[derive(Debug, Default)]
pub struct Steady {
    rest: Option<Rest>,
    turn: Option<Turn>,
    just_came: bool,
}

impl Steady {
    /// What the screen of another device goes on with at `now`, in the place of this one. The
    /// pointer has not moved, so whatever is drawn under it there has only just come to it; and a
    /// turn of the wheel ends with the screen it began on, as the two Volumes are not one control.
    pub fn handed_on(&self, now: Instant) -> Steady {
        Steady {
            rest: self.rest.map(|rest| Rest {
                under: None,
                came: Some(now),
                ..rest
            }),
            ..Steady::default()
        }
    }

    /// Whether the control under the pointer had only just come there at the last mouse event.
    pub(super) fn just_came(&self) -> bool {
        self.just_came
    }
}

/// Whether a box is over the screen, which hides every control from the pointer.
fn covered(app: &App) -> bool {
    app.modal_open()
        || app.overlays.help_open
        || app.overlays.menu.is_some()
        || app.overlays.settings.is_some()
}

/// The control `hit` is drawn for, if the wheel steps one.
fn target_of(hit: Hit, app: &App) -> Option<Target> {
    Some(match hit {
        Hit::Level(i) | Hit::LevelBar(i) => {
            let rows = app.rows();
            match rows.get(i) {
                Some(row) if app.is_computer_volume(row.control) => Target::ComputerVolume,
                Some(row) => Target::Control(row.control.id),
                None => match app.host_rows().get(i - rows.len()) {
                    Some(HostRow::Volume) => Target::ComputerVolume,
                    _ => return None,
                },
            }
        }
        Hit::Band(i) | Hit::BandField(i, _) | Hit::Point(i) | Hit::PointField(i, _) => {
            Target::Band(app.on_computer(), i)
        }
        Hit::Loudness | Hit::LoudnessBar => Target::Loudness,
        Hit::Crossfeed(row) | Hit::CrossfeedStep(row, _) => Target::Crossfeed(row),
        Hit::Tube(row) | Hit::TubeStep(row, _) => Target::Tube(row),
        Hit::Ld(row) | Hit::LdStep(row, _) => Target::Ld(row),
        Hit::LdBar => Target::Ld(Ld::Strength),
        Hit::Curve => Target::Curve(app.on_computer()),
        _ => return None,
    })
}

/// The control drawn at `cell`.
fn target_at(hits: &HitMap, app: &App, cell: (u16, u16)) -> Option<Target> {
    if covered(app) {
        return None;
    }
    target_of(*hits.hit_at(cell.0, cell.1)?, app)
}

/// Whether `target` is a Volume, the device's or the computer's.
fn is_volume(target: Target, app: &App) -> bool {
    match target {
        Target::ComputerVolume => true,
        Target::Control(id) => app.volume().is_some_and(|volume| volume.id == id),
        _ => false,
    }
}

/// Take in the frame just drawn into `hits`: another control under the resting pointer than the
/// frame before had there came to it at `now`.
pub fn drawn(app: &mut App, hits: &HitMap, now: Instant) {
    let Some(rest) = app.pointer.steady.rest else {
        return;
    };
    let under = target_at(hits, app, rest.cell);
    if under != rest.under {
        app.pointer.steady.rest = Some(Rest {
            under,
            came: Some(now),
            ..rest
        });
    }
}

/// Note the mouse `event` at `now`, before it is resolved: where the pointer rests, and for a
/// notch of the wheel, which turn it is of.
pub fn note(app: &mut App, hits: &HitMap, event: &MouseEvent, now: Instant) {
    let cell = (event.column, event.row);
    let under = target_at(hits, app, cell);
    let rest = match app.pointer.steady.rest {
        Some(rest) if rest.cell == cell => rest,
        _ => Rest {
            cell,
            under,
            came: None,
        },
    };
    let just_came = rest
        .came
        .is_some_and(|came| now.saturating_duration_since(came) < STEADY);
    app.pointer.steady.rest = Some(rest);
    app.pointer.steady.just_came = just_came;
    if !matches!(
        event.kind,
        MouseEventKind::ScrollUp | MouseEventKind::ScrollDown
    ) {
        return;
    }
    if covered(app) {
        app.pointer.steady.turn = None;
        return;
    }
    let goes = match app.pointer.steady.turn {
        Some(turn)
            if turn.goes != Goes::Under
                && turn.cell == cell
                && now.saturating_duration_since(turn.at) < STEADY =>
        {
            turn.goes
        }
        _ => match under {
            None => Goes::Under,
            Some(_) if just_came => Goes::Held,
            Some(target) => {
                let band = match target {
                    Target::Curve(_) => hits
                        .area_of(Hit::Curve)
                        .and_then(|curve| curve_drag::grab(app, curve, cell, Gesture::Width))
                        .unwrap_or(app.tone.band),
                    _ => 0,
                };
                Goes::To(target, band)
            }
        },
    };
    app.pointer.steady.turn = Some(Turn {
        cell,
        at: now,
        goes,
    });
}

/// A `dir` step of the wheel at `(x, y)`, to where its turn goes. A step that turns the Volume
/// under the pointer down goes through wherever the turn has nothing of its own to step.
pub(super) fn wheel(hits: &HitMap, x: u16, y: u16, app: &App, dir: i64) -> Option<MouseAction> {
    let turn = app.pointer.steady.turn.filter(|turn| turn.cell == (x, y));
    let lowers = || dir < 0 && target_at(hits, app, (x, y)).is_some_and(|t| is_volume(t, app));
    match turn.map_or(Goes::Under, |turn| turn.goes) {
        Goes::Under => resolve_wheel(hits, x, y, app, dir),
        Goes::To(target, band) => {
            let hit = hits
                .entries()
                .map(|(_, hit)| hit)
                .find(|hit| target_of(*hit, app) == Some(target));
            match hit {
                Some(hit) => wheel_on(hit, app, band, dir),
                None if lowers() => resolve_wheel(hits, x, y, app, dir),
                None => None,
            }
        }
        Goes::Held if lowers() => resolve_wheel(hits, x, y, app, dir),
        Goes::Held => None,
    }
}

#[cfg(test)]
mod tests;
