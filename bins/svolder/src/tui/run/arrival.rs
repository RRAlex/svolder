// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The waited device turning up while the computer's side is shown: it is opened beside the loop,
//! which goes on drawing and reading keys, and takes the place of the wait when it is ready.

use crossterm::event::KeyCode;

use svolder_proto::FunctionId;

use crate::tui::app::{CameUp, ControlsCursor};
use crate::tui::host::HostRow;
use crate::tui::waiting::gives_up;

use super::devices::{show_opened, take_over, touches};
use super::*;

/// How long a side that came up by itself has to have been on the screen, with no key or click
/// since, before one acts on it: longer than a held key takes to repeat, which is up to two thirds
/// of a second the first time.
const SETTLES: Duration = Duration::from_millis(750);

/// An open of the waited device on its way.
pub(super) struct Arrival<'p> {
    /// The name the wait is under.
    device: String,
    open: LocalBoxFuture<'p, Result<Watching, Failure>>,
}

/// Whether something over the screen, or a button held on it, would be lost with the app.
fn busy(app: &App) -> bool {
    let pointer = &app.pointer;
    app.modal_open()
        || pointer.curve_drag.is_some()
        || pointer.bar_drag.is_some()
        || pointer.divider_drag.is_some()
}

/// Start opening the device `watching` waits for, unless that is under way. Answers whether it is
/// held back for a box or a drag to end.
pub(super) fn start<'p, O: Open>(
    opener: &'p Opener<O>,
    watching: &Watching,
    arrival: &mut Option<Arrival<'p>>,
) -> bool {
    if arrival.is_some() {
        return false;
    }
    if busy(&watching.app) {
        return true;
    }
    let name = watching.device.clone();
    let kept = Kept::of(&watching.app);
    *arrival = Some(Arrival {
        device: watching.app.session.device_name.clone(),
        open: Box::pin(async move { opener.reopen_keeping(name.as_deref(), Some(kept)).await }),
    });
    false
}

/// What the open on its way answers, with the name it was for; never while none is.
pub(super) async fn opened(
    arrival: &mut Option<Arrival<'_>>,
) -> (String, Result<Watching, Failure>) {
    let Some(pending) = arrival.as_mut() else {
        return std::future::pending().await;
    };
    let opened = (&mut pending.open).await;
    let device = std::mem::take(&mut pending.device);
    *arrival = None;
    (device, opened)
}

/// Put the device that answered in the place of the wait for `device`. Answers whether it was held
/// back for a box or a drag to end, to be opened again then.
///
/// A screen nobody has touched goes to the device. One the user has touched stays as it is, on the
/// side, screen and row it was on, and a toast says the device is there. An answer for a wait that
/// is over, or of a device that is away again, is let go.
pub(super) async fn arrive(
    watching: &mut Watching,
    device: &str,
    opened: Result<Watching, Failure>,
    look: &Look,
) -> bool {
    let waited = watching.reconnect.is_none()
        && waiting(watching)
        && watching.app.session.device_name == device;
    let mut fresh = match opened {
        Ok(fresh) => fresh,
        Err(why) => {
            if waited && !why.is_not_found_yet() {
                watching.app.open_failed(&why);
            }
            return false;
        }
    };
    let away = fresh
        .app
        .session
        .facts
        .as_ref()
        .is_some_and(|row| row.connected == Some(false));
    let held_back = waited && !away && busy(&watching.app);
    if !waited || away || held_back {
        if let Some(backend) = fresh.backend.take() {
            backend.close().await;
        }
        return held_back;
    }
    let spot = spot_of(&watching.app);
    keep_session(&mut watching.app, &mut fresh.app);
    if let Some(backend) = watching.backend.take() {
        backend.close().await;
    }
    let old = take_over(watching, fresh, look);
    let app = &mut watching.app;
    match app.session.touched {
        true => {
            keep_place(&old, app, spot);
            app.say_here();
        }
        false => show_found(app, true),
    }
    false
}

/// Show a device that turned up while the computer's side was the one shown, as [`show_opened`]
/// does. Where its own side then comes up, what is typed or clicked next may have been meant for
/// the computer, so it is kept off the device for a moment ([`keeps_off`]).
pub(super) fn show_found(app: &mut App, asked: bool) {
    let on_computer = app.on_computer();
    show_opened(app, asked);
    if on_computer {
        moved(app, on_computer);
    }
}

/// Keep what is typed or clicked next off the side shown for a moment ([`keeps_off`]) where it is
/// not the one that was shown (`on_computer`: whether that was the computer's), with nobody
/// asking for another.
pub(super) fn moved(app: &mut App, on_computer: bool) {
    if app.on_computer() != on_computer {
        app.session.came_up = Some(CameUp::Undrawn);
    }
}

/// A frame was drawn at `now`: the time a side that came up by itself needs to settle begins with
/// its first.
pub(super) fn drawn(app: &mut App, now: Instant) {
    if app.session.came_up == Some(CameUp::Undrawn) {
        app.session.came_up = Some(CameUp::Since(now));
    }
}

/// Whether `event`, read at `now`, is let go because the side shown came up by itself less than
/// [`SETTLES`] ago: every key and click but the ones that only change what is shown, or quit. Each
/// one let go starts the time again, so a held `+` does not run on into what came up. A side the
/// user flips to is theirs at once ([`App::flip_side`]).
pub(super) fn keeps_off(app: &mut App, event: &Event, now: Instant) -> bool {
    let settled = match app.session.came_up {
        None => return false,
        Some(CameUp::Undrawn) => false,
        Some(CameUp::Since(at)) => now.saturating_duration_since(at) >= SETTLES,
    };
    if settled {
        app.session.came_up = None;
        return false;
    }
    if !touches(event) || app.modal_open() || only_shows(event) {
        return false;
    }
    app.session.touched = true;
    if app.session.came_up != Some(CameUp::Undrawn) {
        app.session.came_up = Some(CameUp::Since(now));
    }
    true
}

/// Whether `event` is a key that only shows another side, screen or box, or that quits.
fn only_shows(event: &Event) -> bool {
    let Event::Key(key) = event else {
        return false;
    };
    let shows = matches!(
        key.code,
        KeyCode::Char('C' | 'c' | 'e' | 't' | 'd' | 'v' | 's' | '?') | KeyCode::Esc
    );
    shows || gives_up(*key)
}

/// What the Controls pane is on, or was left on for another screen.
#[derive(Debug, Clone, Copy)]
pub(super) enum Spot {
    /// One of the computer's rows. Its volume is on the device's own Volume row while a device that
    /// has one is open.
    Computers(HostRow),
    /// The device's own control.
    Devices(FunctionId),
    /// No row.
    Nothing,
}

/// The [`Spot`] the keys have on `app`.
pub(super) fn spot_of(app: &App) -> Spot {
    let row = match app.screen {
        Screen::Device => app.selected(),
        _ => app.focus_memory.device,
    };
    match (app.control_at(row), app.host_row_at(row)) {
        (Some(control), _) if app.is_computer_volume(control) => Spot::Computers(HostRow::Volume),
        (Some(control), _) => Spot::Devices(control.id),
        (None, Some(row)) => Spot::Computers(row),
        (None, None) => Spot::Nothing,
    }
}

/// Carry to `fresh` what is the session's own in the app it replaces, which may have moved since
/// the open began.
fn keep_session(from: &mut App, fresh: &mut App) {
    fresh.mouse = from.mouse;
    fresh.side = from.side;
    fresh.side_picked = from.side_picked;
    std::mem::swap(&mut fresh.host, &mut from.host);
    fresh.mascot = from.mascot.clone().reopened();
    fresh.session.daemon_version_warned = from.session.daemon_version_warned.take();
    fresh.session.config_changed_told = from.session.config_changed_told;
    std::mem::swap(
        &mut fresh.overlays.held_accents,
        &mut from.overlays.held_accents,
    );
    std::mem::swap(&mut fresh.vis_signal, &mut from.vis_signal);
    std::mem::swap(&mut fresh.measures, &mut from.measures);
    std::mem::swap(&mut fresh.moments, &mut from.moments);
    fresh.auto_mode = from.auto_mode;
}

/// Put the user on `app` where they are on `from`, the app it has replaced with the computer's
/// side still shown: the screen, the pane, and what the keys were on in each. `spot` is what the
/// Controls pane was on ([`spot_of`]), whose row is another where a device's own rows came or went.
/// A device's own control that is not there any more leaves the keys on the switch over the
/// volume, or on the Transport row where the switch cannot have them: never on the volume, which
/// they were not on.
pub(super) fn keep_place(from: &App, app: &mut App, spot: Spot) {
    app.screen = from.screen_to_keep();
    app.pane = from.pane;
    app.cursor = from.cursor;
    app.focus_memory = from.focus_memory.clone();
    app.tone.keep_place(&from.tone);
    let had = match spot {
        Spot::Computers(row) => Some(app.row_of_host(row)),
        Spot::Devices(id) => app.row_of_control(id),
        Spot::Nothing => None,
    };
    let row = had.unwrap_or_else(|| app.row_of_host(HostRow::Transport));
    if from.screen != Screen::Device {
        app.focus_memory.device = row;
        return;
    }
    let switch = app.switch_available() && from.drawn.controls_switch.get();
    app.cursor = match had {
        Some(over) if from.cursor.on_target() => ControlsCursor::Target { over },
        None if switch => ControlsCursor::Target {
            over: app.row_of_host(HostRow::Volume),
        },
        _ => ControlsCursor::Row(row),
    };
}
