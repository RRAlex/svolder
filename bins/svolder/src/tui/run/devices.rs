// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The device list's own flows: walking someone through adding a device, editing, renaming and
//! removing one, switching to another, keeping the app's copy of the configuration file in
//! step with what is on disk — the preset list's writes go the same way — and keeping what a
//! daemon says about each device current while the rows are in use.

use std::path::{Path, PathBuf};
use std::time::Duration;

use crossterm::event::{Event, KeyEventKind, MouseEventKind};
use futures::Stream;
use ratatui::Terminal;

use svolder_ipc::{
    Config, ConfiguredDevice, DeviceConfig, DeviceConfigOp, PassphraseKind, Response,
};

use crate::backend::{Backend, DeviceRow, Failure};
use crate::recovery::Kind;

use crate::tui::app::{App, CameUp, Holding, Screen, Side};
use crate::tui::mouse::HitMap;
use crate::tui::widgets::spinner;
use crate::tui::wizard::{self, WizardEnd};

use super::arrival::{keep_place, moved, spot_of};
use super::writes::through_door;
use super::{
    Adding, Kept, Landing, Look, OnScreen, Open, Opener, Shown, Watching, refresh_note, waiting,
};
use crate::tui::waiting::{Interrupted, STOP_AFTER_ERRORS, gives_up};

/// How often the device list asks a daemon again how each device is doing while it shows: a
/// wait before the next connect attempt is a number of seconds, and a number on screen must not
/// fall behind by more than this.
pub(super) const RELIST_PERIOD: Duration = Duration::from_secs(2);

/// How long one of those asks may take before the list keeps what it has: the daemon answers a
/// listing from what it holds, so an answer this late is one the loop should not wait on.
pub(super) const RELIST_BOUND: Duration = Duration::from_secs(1);

/// What switching to a name the device list does not carry is answered with.
fn no_such_device(name: &str) -> String {
    format!("no device named {name}")
}

/// What walking someone through adding a device left the loop with.
pub(super) enum Added {
    /// The loop goes on, on whatever device it is watching now.
    Carried,
    /// The loop is over: the code to leave with, and what to say once the terminal is back.
    Ends(u8, Option<String>),
}

/// What the frame that stands while the host is being looked over is titled.
const ADDING: &str = "Add a device";

/// What that frame says is being waited for.
const LOOKING_AT_THE_HOST: &str = "looking at the host…";

/// Walk someone through adding a device, over the session that is running.
///
/// The walk is the one the setup wizard's own front end runs, drawn on this terminal and read
/// from this input, so `n` on the device list and `svolder setup` walk the very same steps. It
/// starts at the scan: the host is already running a TUI, so there is nothing to check and
/// nothing to fix. A walk that added a device switches to it; one that was left, by `q` or by
/// `Esc` on the scan, switches to nothing and comes back to the screen it was opened from, an empty
/// Devices screen included. Only an effect the machine refused ends the run.
pub(super) async fn add_device<O, A, B, S>(
    adder: &A,
    opener: &Opener<O>,
    watching: &mut Watching,
    terminal: &mut Terminal<B>,
    events: &mut S,
    look: &mut Look,
) -> Added
where
    O: Open,
    A: Adding,
    B: ratatui::backend::Backend,
    S: Stream<Item = std::io::Result<Event>> + Unpin,
{
    // The walk draws its own frames and reads the keys itself, so nothing takes the capture's
    // blocks while it runs: the capture is stopped, and the frame after the walk starts it
    // again where it is still wanted.
    watching.host.stop_capture(&mut watching.app);
    // Building the walk looks the host over — its adapters, what it makes of a background
    // service — which is a second or so of D-Bus and subprocesses with nothing on the screen.
    // The frame that says so is up while it is spent, and the keys that give up are read
    // throughout, as they are through every other wait the wizard makes.
    let mut hits = HitMap::default();
    let mut view = wizard::ShownStep::waiting_on(ADDING, LOOKING_AT_THE_HOST);
    let mut reading = true;
    let looked = {
        let mut canvas = wizard::Canvas::new(terminal, &mut hits, &look.theme);
        wizard::wait_on(
            &mut canvas,
            events,
            &mut reading,
            &mut view,
            true,
            adder.wizard(),
        )
        .await
    };
    watching.app.frame_flags.screen_changed = true;
    let mut wizard = match looked {
        wizard::Waited::Done(Ok(wizard)) | wizard::Waited::Left(Ok(wizard)) => wizard,
        wizard::Waited::Done(Err(failure)) | wizard::Waited::Left(Err(failure)) => {
            watching.app.notify_failure(&failure);
            return Added::Carried;
        }
        wizard::Waited::GaveUp => return Added::Carried,
    };
    let end = wizard::event_loop(
        terminal,
        events,
        &mut wizard,
        &look.theme,
        wizard::Leaving::ToTui,
        watching.app.tui.tooltips && watching.app.mouse,
    )
    .await;
    // The screen the wizard drew over is about to be drawn again, which is a screen change as
    // far as the animation layer is concerned.
    watching.app.frame_flags.screen_changed = true;
    let added = match end {
        WizardEnd::Quit | WizardEnd::Later => None,
        WizardEnd::Signalled => return Added::Ends(wizard::SIGNALLED, None),
        WizardEnd::Added(device) => Some(device.name),
        // The daemon's walk that could not be had, or went away, is a notice on the screen it
        // was opened from: the TUI's own session is the daemon's client too, and carries on.
        WizardEnd::Stopped { why, .. } if wizard.is_remote() => {
            watching.app.warn(why);
            None
        }
        WizardEnd::Stopped { code, why } => return Added::Ends(code, Some(why)),
    };
    if let Err(e) = relisted(&opener.path, &mut watching.app) {
        watching
            .app
            .notify_failure(&Failure::of(Kind::ConfigUnreadable, e.to_string()));
    }
    // A walk that ended with nothing added stays on the screen it came from, an empty Devices
    // screen included.
    if let Some(name) = added {
        let mut screen = OnScreen {
            terminal,
            hits: &mut hits,
            events,
        };
        if switch_device(opener, watching, &name, look, &mut screen).await == Switched::GaveUp {
            return Added::Ends(0, None);
        }
    }
    Added::Carried
}

/// Write `device` over the block named `name`, and watch it under whichever name it now has.
///
/// A rename of the device being watched is a rename of what a daemon holds it under and what
/// every request names it by, so the session is opened again on the new name and the header
/// follows it; every other device is a row in the list, and the list is what refreshes. The
/// writer carries a `default_device` naming this device along with the rename, so nothing else
/// has to be written for it.
pub(super) async fn update_device<O: Open>(
    opener: &Opener<O>,
    watching: &mut Watching,
    name: &str,
    device: &DeviceConfig,
    look: &Look,
    screen: &mut dyn Shown,
) -> Switched {
    let renamed = watches(watching, name) && !device.name.eq_ignore_ascii_case(name);
    // Only what the person changed is sent: the record the editor opened on may be older than
    // what another front end wrote since, and a field left alone must stay as that left it.
    let opened = watching
        .app
        .devices
        .opened
        .iter()
        .chain(watching.app.devices.configured.iter())
        .find(|record| record.name.eq_ignore_ascii_case(name))
        .cloned();
    let op = DeviceConfigOp::Update {
        device: name.to_string(),
        name: opened
            .as_ref()
            .is_none_or(|was| was.name != device.name)
            .then(|| device.name.clone()),
        profile: opened
            .as_ref()
            .is_none_or(|was| was.profile != device.profile)
            .then(|| device.profile.clone()),
        passphrase: opened
            .as_ref()
            .is_none_or(|was| was.passphrase != device.passphrase)
            .then(|| device.passphrase.clone()),
    };
    let (own_name, record) = (name.to_string(), device.clone());
    let written = write_device(opener, watching, look, screen, op, move |path| {
        // The daemon's view never carries a code, so a block it shows as `set` is not a file's.
        if record.passphrase == "set" {
            return Err(svolder_ipc::ConfigError::Parse(
                "the daemon went away: open the editor again".into(),
            ));
        }
        Config::update_device(path, &own_name, &record).map(drop)
    })
    .await;
    let mut switched = Switched::Stayed;
    if written && renamed {
        switched = switch_device(opener, watching, &device.name, look, screen).await;
    }
    if written && switched != Switched::GaveUp {
        say_passphrase_note(watching, device).await;
    }
    switched
}

/// Say, right after the editor saved `device`, that its passphrase does not match the code the
/// device advertises, when it does not: the note the Status pane would carry, said where the
/// editor was, since the screen the editor is on has no Status pane.
///
/// The editor has no advertisement to judge a code by as it is typed, and a verdict on it would
/// take a request to the daemon for each digit, so the entry is judged once it is saved (a direct
/// session takes it in then too). Best effort, as the note always is: the save has happened
/// either way. The Status pane's copy of the note is asked for again afterwards, since a direct
/// session has only just taken the entry in.
async fn say_passphrase_note(watching: &mut Watching, device: &DeviceConfig) {
    let Some(backend) = watching.backend.as_mut() else {
        return;
    };
    if let Some(note) = backend.passphrase_note_for(device).await {
        watching
            .app
            .warn(format!("{}: {}", device.name, note.words()));
    }
    refresh_note(backend, &mut watching.app).await;
}

/// Take the device named `name` out of the configuration file, and say whether the loop is left
/// with no device at all — which is what sends it to the wizard — or was told to give up while
/// the next device opened.
///
/// Removing the device being watched leaves the session on a device the file no longer names, so
/// the first one still configured is opened instead. A `default_device` naming this device goes
/// in the writer's own edit, so one write and one reload take the whole removal.
pub(super) async fn remove_device<O: Open>(
    opener: &Opener<O>,
    watching: &mut Watching,
    name: &str,
    look: &Look,
    screen: &mut dyn Shown,
) -> Removed {
    let watched = watches(watching, name);
    let op = DeviceConfigOp::Remove {
        device: name.to_string(),
    };
    let own_name = name.to_string();
    let wrote = write_device(opener, watching, look, screen, op, move |path| {
        Config::remove_device(path, &own_name)
    })
    .await;
    if !wrote {
        return Removed::Kept;
    }
    if !watched {
        return Removed::Kept;
    }
    match watching
        .app
        .devices
        .rows
        .first()
        .map(|row| row.name.clone())
    {
        Some(first) => match switch_device(opener, watching, &first, look, screen).await {
            Switched::GaveUp => Removed::GaveUp,
            Switched::Opened | Switched::Stayed => Removed::Kept,
        },
        // Nothing left to watch: the walk that adds one is what the loop does next.
        None => Removed::Empty,
    }
}

/// What taking a device out of the file left the loop to do.
pub(super) enum Removed {
    /// Carry on: the device is gone, or was not the one being watched.
    Kept,
    /// The last device is gone: the walk that adds one comes next.
    Empty,
    /// Ctrl-C or `q` was pressed while the device that replaced it opened.
    GaveUp,
}

/// How a device switch came out.
#[derive(Debug, PartialEq, Eq)]
pub(super) enum Switched {
    /// The device asked for is the one being watched now.
    Opened,
    /// No other device is being watched: the switch was refused, or an open failed and the
    /// device before it was opened again, or the loop is left with nothing to read.
    Stayed,
    /// Ctrl-C or `q` was pressed. A press during the close let the close finish and skipped the
    /// open; one during an open dropped it. Either way nothing is held.
    GaveUp,
}

/// Whether the device the loop is watching is the one called `name`.
///
/// The backend says which configured device it is on — the name a daemon lists it under, or the
/// `[[device]]` block a direct session was opened against — which is the name the file spells
/// and a writer edits. A backend that was not picked out by the file at all leaves the selector
/// the loop opened with to answer, and with neither there is no configured device to be
/// watching.
fn watches(watching: &Watching, name: &str) -> bool {
    watching
        .backend
        .as_ref()
        .and_then(Backend::configured_name)
        .or_else(|| watching.device.clone())
        .is_some_and(|watched| watched.eq_ignore_ascii_case(name))
}

/// Write a device change through the daemon's `device_config` op while one runs, and through the
/// file's own writer when none does; a daemon that cannot take the op is refused in words and
/// nothing is written behind it. A write in flight is shown as a wait; a refusal is worded from
/// its typed reason. Says whether the change was written.
pub(super) async fn write_device<O: Open>(
    opener: &Opener<O>,
    watching: &mut Watching,
    look: &Look,
    screen: &mut dyn Shown,
    op: DeviceConfigOp,
    local: impl FnOnce(&Path) -> Result<(), svolder_ipc::ConfigError> + Send + 'static,
) -> bool {
    let socket = daemon_socket(opener, watching);
    let mut wait = Wait::after("saving…".to_string(), SAVING_GRACE);
    let sent = wait
        .on(
            crate::reach::device_request(&socket, op),
            watching,
            look,
            screen,
            Interrupted::Carry,
        )
        .await;
    match sent {
        Some(Ok(None)) => {
            // No daemon answers: the file's own writer, which may wait for another writer's lock,
            // runs on a thread of its own while the loop draws the wait.
            let path = opener.path.clone();
            let write = move || through_door(Some(&socket), &path, || local(&path));
            let wrote = off_loop("saving…", write, watching, look, screen).await;
            written(opener, watching, wrote).await
        }
        Some(Ok(Some(Response::DeviceConfig { devices, .. }))) => {
            // The daemon wrote the file and reloaded: nothing is left to tell it.
            if let Some(backend) = watching.backend.as_mut() {
                refresh_note(backend, &mut watching.app).await;
            }
            ask_again(watching);
            relist(opener, watching);
            apply_view(&mut watching.app, &devices);
            true
        }
        Some(Ok(Some(Response::Error {
            message, reason, ..
        }))) => {
            let words = crate::reach::refusal_words(reason, &message);
            watching.app.warn(words);
            false
        }
        Some(Ok(Some(other))) => {
            watching
                .app
                .warn(format!("the daemon sent an unexpected reply: {other:?}"));
            false
        }
        Some(Err(failure)) => {
            watching.app.notify_failure(&failure);
            false
        }
        None => false,
    }
}

/// Run `work`, a write of the configuration file that may wait for another writer's lock, on a
/// thread of its own while the loop draws `words` as a wait and reads the screen's input: a
/// held lock freezes neither keys nor frames. The keys pressed meanwhile are dropped, as in any
/// wait, except the ones that give up: the write is seen through and
/// [`Watching::give_up_asked`] ends the loop after it.
pub(super) async fn off_loop<T: Send + 'static>(
    words: &str,
    work: impl FnOnce() -> T + Send + 'static,
    watching: &mut Watching,
    look: &Look,
    screen: &mut dyn Shown,
) -> T {
    let thread = tokio::task::spawn_blocking(work);
    let mut wait = Wait::after(words.to_string(), SAVING_GRACE);
    let answer = wait
        .on(thread, watching, look, screen, Interrupted::Carry)
        .await;
    // The write is seen through (a quit that left it half-waited would lose it); the loop ends
    // when the intent that asked for it has finished.
    watching.give_up_asked |= wait.gave_up;
    match answer {
        Some(Ok(done)) => done,
        Some(Err(e)) => panic!("the configuration write stopped: {e}"),
        None => unreachable!("a carried wait always sees its work through"),
    }
}

/// Take the daemon's view of the configured devices into `app`: the records the editor edits, the
/// default, and the list's rows. A passphrase is only ever its kind (`auto`, `none`, `set`), as
/// the daemon never reads one back; what a record holds besides (its input names) is kept from
/// the record it replaces.
pub(super) fn apply_view(app: &mut App, devices: &[ConfiguredDevice]) {
    let configured: Vec<DeviceConfig> = devices
        .iter()
        .map(|device| DeviceConfig {
            name: device.name.clone(),
            udid: device.unit.clone(),
            profile: device.profile.clone(),
            passphrase: match device.passphrase {
                PassphraseKind::None => "none",
                PassphraseKind::Set => "set",
                _ => "auto",
            }
            .to_string(),
            inputs: app
                .devices
                .configured
                .iter()
                .find(|had| had.udid.eq_ignore_ascii_case(&device.unit))
                .map(|had| had.inputs.clone())
                .unwrap_or_default(),
        })
        .collect();
    let rows: Vec<_> = configured
        .iter()
        .map(
            |device| match app.devices.rows.iter().find(|had| had.name == device.name) {
                Some(had) => had.clone(),
                None => crate::backend::DeviceRow {
                    name: device.name.clone(),
                    ..Default::default()
                },
            },
        )
        .collect();
    let on = cursor_device(app);
    app.devices.rows = rows;
    app.devices.default_device = devices
        .iter()
        .find(|device| device.default)
        .map(|device| device.name.clone());
    app.devices.configured = configured;
    keep_cursor(app, on);
}

/// The device the device list's cursor is on, while that list is on show.
fn cursor_device(app: &App) -> Option<String> {
    let on = (app.screen == Screen::Devices).then(|| app.devices.rows.get(app.selected()))?;
    on.map(|row| row.name.clone())
}

/// With the list's rows replaced, keep its cursor on the device `on`, wherever its row is now,
/// so `Enter` never means a neighbour; one that is gone leaves the cursor on its row number.
fn keep_cursor(app: &mut App, on: Option<String>) {
    if app.screen != Screen::Devices {
        return;
    }
    let rows = &app.devices.rows;
    let at = on.and_then(|name| rows.iter().position(|row| row.name == name));
    let last = rows.len().saturating_sub(1);
    app.set_selected(at.unwrap_or_else(|| app.selected().min(last)));
}

/// The socket of the daemon this session talks to, or the one this run resolves to when the
/// session is direct.
pub(super) fn daemon_socket<O: Open>(opener: &Opener<O>, watching: &Watching) -> PathBuf {
    if let Some(socket) = watching.backend.as_ref().and_then(Backend::daemon_socket) {
        return socket;
    }
    let configured = Config::load_from(&opener.path).ok().and_then(|c| c.socket);
    svolder_ipc::socket::path::resolve(opener.globals.socket.as_deref(), configured.as_deref())
}

/// Report what a write to the configuration file came to, tell whatever holds the devices to
/// read the file again, and take what it now says into the app.
///
/// Every write the device list makes goes through here (the preset list's land through
/// [`preset_landed`]), so a refusal is a notice rather than a crash or a silent no-op, and the
/// screen always shows what is on disk rather than what was asked for.
pub(super) async fn written<O: Open>(
    opener: &Opener<O>,
    watching: &mut Watching,
    wrote: Result<(), svolder_ipc::ConfigError>,
) -> bool {
    if let Err(e) = wrote {
        watching
            .app
            .notify_failure(&crate::commands::device::config_failure(e));
        return false;
    }
    if let Some(backend) = watching.backend.as_mut() {
        if let Err(failure) = backend.reload().await {
            watching.app.notify_failure(&failure);
        }
        // The daemon judged the passphrase again as it took the entry in.
        refresh_note(backend, &mut watching.app).await;
    }
    ask_again(watching);
    relist(opener, watching);
    true
}

/// What the loop does when a write of the preset library has ended, whichever way: ask the
/// daemon how it stands, so the `config changed` line follows the reload the write caused, and
/// show what is on disk again, which is the record whatever the write came to.
pub(super) fn preset_landed<O: Open>(opener: &Opener<O>, watching: &mut Watching) {
    ask_again(watching);
    relist(opener, watching);
}

/// Ask the daemon how it stands after a write of this session's, so the `config changed` line
/// and its once-per-change toast follow the reload the write caused. An ask in flight is kept.
pub(super) fn ask_again(watching: &mut Watching) {
    if watching.daemon_version.is_none() {
        watching.daemon_version = super::connect::ask_daemon(watching.backend.as_ref());
    }
}

/// Show what is on disk again after a write of this session's, noticing a file that cannot be
/// read. An answer of the daemon's list still on its way may be from before the write, so it is
/// not waited for: the next relist asks again.
fn relist<O: Open>(opener: &Opener<O>, watching: &mut Watching) {
    if let Some(ask) = watching.view_ask.take() {
        ask.abort();
    }
    if let Err(e) = relisted(&opener.path, &mut watching.app) {
        watching
            .app
            .notify_failure(&Failure::of(Kind::ConfigUnreadable, e.to_string()));
    }
}

/// Take what the configuration file at `path` says about the devices and the presets into
/// `app`: the records the editor edits, the device a command acts on when it names none, the
/// list itself, and the presets the preset list offers after the built-ins. A device the daemon
/// holds and the file does not name keeps its row, after the file's own; one the file named until
/// now does not.
///
/// What the backend said about each device it still names is kept (its product, and whether the
/// link is up), so editing one device does not blank the column beside every other one. The
/// device list's cursor is kept on a row it still has; on any other screen the focused row is
/// that screen's own, which a device list of any length says nothing about.
pub(super) fn relisted(path: &Path, app: &mut App) -> Result<(), svolder_ipc::ConfigError> {
    let config = Config::load_from(path)?;
    let named = |devices: &[svolder_ipc::DeviceConfig], row: &DeviceRow| {
        devices
            .iter()
            .any(|device| device.name.eq_ignore_ascii_case(&row.name))
    };
    let let_go = |in_file: &[String], row: &DeviceRow| {
        in_file
            .iter()
            .any(|name| name.eq_ignore_ascii_case(&row.name))
    };
    let only_held: Vec<_> = app
        .devices
        .rows
        .iter()
        .filter(|row| !named(&config.devices, row) && !let_go(&app.devices.in_file, row))
        .cloned()
        .collect();
    let on = cursor_device(app);
    app.devices.rows = crate::backend::rows_from_config(&config)
        .into_iter()
        .map(
            |row| match app.devices.rows.iter().find(|had| had.name == row.name) {
                Some(had) => had.clone(),
                None => row,
            },
        )
        .chain(only_held)
        .collect();
    app.take_config(&config);
    app.devices.in_file = config.devices.iter().map(|had| had.name.clone()).collect();
    app.devices.configured = config.devices;
    app.devices.default_device = config.default_device;
    app.presets.saved = config.presets;
    app.tone.target_cache.clear();
    keep_cursor(app, on);
    Ok(())
}

/// Whether the rows a daemon keeps current are in use, and so are to be asked for again every
/// [`RELIST_PERIOD`]: on the device list's own screen, and on every screen while the open
/// device's link is down, as the Path row goes by whether another DAC is connected (a wait asks
/// for itself, in [`wait_over`](super::wait_over)). A direct session's rows come from the
/// configuration file, which says nothing about how a device is doing.
pub(super) fn relisting(watching: &Watching) -> bool {
    let app = &watching.app;
    (app.screen == Screen::Devices || (!app.session.connected && !waiting(watching)))
        && watching
            .backend
            .as_ref()
            .is_some_and(Backend::lists_held_devices)
}

/// What the daemon's list ask came to.
pub(super) enum ViewAnswer {
    /// The configured devices.
    Devices(Vec<svolder_ipc::ConfiguredDevice>),
    /// The daemon cannot list them (it lacks `device_crud`).
    TooOld,
    /// Anything else: a busy file, a restart, a timeout.
    Failed,
}

/// Take in the daemon's list of the configured devices when its ask has answered, and start the
/// next ask. Nothing is awaited: a daemon that is slow or too old costs the loop nothing, and one
/// that said it cannot list is not asked again.
fn take_view(watching: &mut Watching) {
    use futures::FutureExt;
    if let Some(ask) = watching.view_ask.as_mut() {
        match ask.now_or_never() {
            None => return,
            Some(answer) => {
                watching.view_ask = None;
                match answer {
                    Ok(ViewAnswer::Devices(devices)) => apply_view(&mut watching.app, &devices),
                    // Only a daemon that cannot list turns the list off; any other failure is
                    // tried again at the next relist.
                    Ok(ViewAnswer::TooOld) => watching.view_off = true,
                    Ok(ViewAnswer::Failed) | Err(_) => {}
                }
            }
        }
    }
    if watching.view_off {
        return;
    }
    let Some(socket) = watching.backend.as_ref().and_then(Backend::daemon_socket) else {
        return;
    };
    watching.view_ask = Some(tokio::spawn(async move {
        match crate::reach::device_request(&socket, DeviceConfigOp::List).await {
            Ok(Some(Response::DeviceConfig { devices, .. })) => ViewAnswer::Devices(devices),
            Err(failure) if crate::reach::is_too_old(&failure) => ViewAnswer::TooOld,
            // No daemon any more is the session's own business: nothing to list, no word of it.
            _ => ViewAnswer::Failed,
        }
    }));
}

/// Ask the daemon holding the devices how each of them is doing now, and take what it says into
/// the rows the list shows.
///
/// A row the daemon lists takes its product, its link and the wait before its next attempt from
/// the answer; one it does not list — a device the file names that the daemon has not taken up
/// yet — keeps what it had, and a device only the daemon knows gets a row. The row of the device
/// the TUI is on is also the Status pane's facts. An answer that fails, or does not come within
/// [`RELIST_BOUND`], leaves the list as it was: the list is only looking, and the next ask is a
/// period away.
pub(super) async fn relist_held(watching: &mut Watching) {
    // The configured devices as the daemon holds them: asked in a task of its own, taken here
    // once it has answered, so this never waits on the version ask or the list.
    take_view(watching);
    let Some(backend) = watching.backend.as_ref() else {
        return;
    };
    let Ok(Ok(heard)) = tokio::time::timeout(RELIST_BOUND, backend.held_rows()).await else {
        return;
    };
    take_rows(&mut watching.app, &heard);
    // The device the TUI is on is one of them: its Status pane takes the same answer, so it
    // and the list agree.
    if let Some(own) = heard
        .iter()
        .find(|fresh| fresh.name == watching.app.session.device_name)
    {
        watching.app.session.facts = Some(own.clone());
    }
}

/// Take what the daemon said of its devices (`heard`) into the rows the list has; a row it does
/// not list keeps what it had, and a device the list does not have (the configuration file here
/// does not name it) follows the others.
pub(super) fn take_rows(app: &mut App, heard: &[DeviceRow]) {
    for fresh in heard {
        let rows = &mut app.devices.rows;
        match rows
            .iter_mut()
            .find(|row| row.name.eq_ignore_ascii_case(&fresh.name))
        {
            Some(row) => row.clone_from(fresh),
            None => rows.push(fresh.clone()),
        }
    }
    app.devices.forget_cleared_dismissal();
}

/// Watch the device the list has selected, or say why not.
///
/// A name no configured device answers to is refused where it is asked for, with nothing
/// closed and nothing opened. A switch that went through leaves the device screen showing:
/// the list has done its job. The device opened is shown on its own side, so its volume is what
/// the keys move, where no device was open before or a start had picked the computer's side; a
/// side the user went to over an open device stays.
pub(super) async fn switch_device<O: Open>(
    opener: &Opener<O>,
    watching: &mut Watching,
    name: &str,
    look: &Look,
    screen: &mut dyn Shown,
) -> Switched {
    if !watching.app.devices.rows.iter().any(|row| row.name == name) {
        watching.app.warn(no_such_device(name));
        return Switched::Stayed;
    }
    let none_open = watching.app.session.holding.is_some();
    let switched = switch(opener, watching, Some(name), look, screen).await;
    if switched == Switched::Opened {
        show_opened(&mut watching.app, none_open);
    }
    switched
}

/// Show the device screen for a device the user had opened, on the device's side unless the user
/// went to the computer's themselves. `asked` is for a device asked for with none open before: it
/// is what they want to see, whichever side they were on. A device that is still waited for leaves
/// the side alone.
pub(super) fn show_opened(app: &mut App, asked: bool) {
    if app.session.holding.is_none() && (asked || !app.side_picked) {
        app.side = Side::Dac;
    }
    app.settle_on(Screen::Device);
}

/// Open `name` and watch that instead, and say how it came out.
///
/// `None` is the device already being watched, which is what a refresh with the feed closed
/// asks for. Whatever was held is released first either way: a Forkbeard device serves one
/// central at a time, and both links would run over the same adapter. An open that fails is
/// reported as a notice and the device the loop was on opened again; when that fails too the
/// loop keeps drawing with nothing to read from and says the link is lost.
///
/// The close, the scan and the connect can each take seconds, so `screen` is drawn first with
/// `opening NAME…` in a Wait toast and again at the spinner's own step for as long as they last.
///
/// The keys are read meanwhile, from the screen's own input: Ctrl-C and `q` give up, and every
/// other event is dropped. The close is not safe to drop, so a give-up during it is remembered,
/// the close runs to its end and the open is skipped; the open is dropped where it stands.
pub(super) async fn switch<O: Open>(
    opener: &Opener<O>,
    watching: &mut Watching,
    name: Option<&str>,
    look: &Look,
    screen: &mut dyn Shown,
) -> Switched {
    switch_via(opener, watching, name, None, look, screen).await
}

/// [`switch`] opening over the daemon on `socket` alone when one is named, never through the
/// launcher chain.
pub(super) async fn switch_via<O: Open>(
    opener: &Opener<O>,
    watching: &mut Watching,
    name: Option<&str>,
    socket: Option<PathBuf>,
    look: &Look,
    screen: &mut dyn Shown,
) -> Switched {
    switch_landing(opener, watching, name, socket, false, look, screen).await
}

/// Start again, for a loop whose start found neither a device nor a computer to show: what
/// [`switch`] does with no name, landing where a start would ([`Kept::starts_again`]).
pub(super) async fn start_again<O: Open>(
    opener: &Opener<O>,
    watching: &mut Watching,
    look: &Look,
    screen: &mut dyn Shown,
) -> Switched {
    switch_landing(opener, watching, None, None, true, look, screen).await
}

/// What [`switch_via`] and [`start_again`] do; `starts_again` says by which rules an open that
/// comes to no device lands. A device opened by no name while the computer's side is shown opens
/// behind it, with the keys where they were ([`keep_place`]).
async fn switch_landing<O: Open>(
    opener: &Opener<O>,
    watching: &mut Watching,
    name: Option<&str>,
    socket: Option<PathBuf>,
    starts_again: bool,
    look: &Look,
    screen: &mut dyn Shown,
) -> Switched {
    let previous = watching.device.clone();
    let target = name.map(str::to_string).or_else(|| previous.clone());
    let behind = name.is_none() && watching.app.on_computer();
    let stay = |from: &App, app: &mut App| {
        if behind {
            keep_place(from, app, spot_of(from));
            moved(app, true);
        }
    };
    // What the loop shows now when no device is open on it, and the name its wait is under.
    let held = watching
        .app
        .session
        .holding
        .clone()
        .map(|holding| (watching.app.session.device_name.clone(), holding));
    let Some(mut wait) =
        close_current(watching, previous.as_ref(), target.as_ref(), look, screen).await
    else {
        return Switched::GaveUp;
    };
    let Some(opened) = install(
        opener,
        watching,
        target.as_deref(),
        socket.clone(),
        look,
        screen,
        &mut wait,
    )
    .await
    else {
        return Switched::GaveUp;
    };
    let mut why = match opened {
        Ok(old) => {
            stay(&old, &mut watching.app);
            return Switched::Opened;
        }
        Err(why) => why,
    };
    // A device the daemon has not found yet is waited for, on the device screen, not toasted.
    let waited_for = async |why: &Failure| {
        opener
            .waiting_after(
                target.as_deref(),
                why,
                socket.clone(),
                held.as_ref()
                    .map(|(name, holding)| (name.as_str(), holding)),
            )
            .await
    };
    let mut waiting = waited_for(&why).await;
    // The open and the check are two asks of the daemon: a device it found in between is listed
    // as connected, which is never waited for, so it is opened once more rather than left
    // under the words of a failure that has passed.
    if waiting.is_none() && why.is_not_found_yet() {
        match install(
            opener,
            watching,
            target.as_deref(),
            socket.clone(),
            look,
            screen,
            &mut wait,
        )
        .await
        {
            None => return Switched::GaveUp,
            Some(Ok(old)) => {
                stay(&old, &mut watching.app);
                return Switched::Opened;
            }
            Some(Err(again)) => {
                why = again;
                waiting = waited_for(&why).await;
            }
        }
    }
    if let Some(landing) = waiting {
        land_over(opener, watching, landing, None, starts_again, look).await;
        return Switched::Opened;
    }
    // A loop that had no device open has none to go back to: it lands on the Devices screen, which
    // says why this one did not open.
    if held.is_some() {
        // A wait that was interrupted by a switch that failed resumes, saying why, on the
        // daemon this switch used. With none there to hold, nothing is left to wait on, and
        // the Devices screen says why this switch failed.
        let waited = held.filter(|_| target != previous);
        resume_wait(opener, watching, waited, socket, why, starts_again, look).await;
        // The header names the device that was tried beside the computer.
        if target.is_some() {
            watching.app.session.asked = target;
        }
        return Switched::Stayed;
    }
    if target == previous {
        watching.lost();
        return Switched::Stayed;
    }
    match install(
        opener,
        watching,
        previous.as_deref(),
        socket,
        look,
        screen,
        &mut wait,
    )
    .await
    {
        None => return Switched::GaveUp,
        Some(Ok(_)) => watching.app.notify_failure(&why),
        Some(Err(again)) => {
            // The device before it may itself be one the daemon has not found yet.
            let waiting = opener
                .waiting_after(previous.as_deref(), &again, None, None)
                .await;
            match waiting {
                Some(landing) => land_over(opener, watching, landing, None, false, look).await,
                None => watching.lost(),
            }
        }
    }
    Switched::Stayed
}

/// What the wait of an open that names no device says, where none was open before it either.
const LOOKING: &str = "looking for a device…";

/// Close the device that is watched, under a wait named for the one to open. `None` when the
/// close was given up on.
async fn close_current(
    watching: &mut Watching,
    previous: Option<&String>,
    target: Option<&String>,
    look: &Look,
    screen: &mut dyn Shown,
) -> Option<Wait> {
    // Closing one device and opening another holds the loop, and nothing takes the capture's
    // blocks meanwhile: it is stopped, and the frame after the switch starts it again where it
    // is still wanted.
    watching.host.stop_capture(&mut watching.app);
    let shown = target
        .cloned()
        .unwrap_or_else(|| watching.app.session.device_name.clone());
    let mut wait = Wait::new(match shown.is_empty() {
        true => LOOKING.to_string(),
        false => format!("opening {shown}…"),
    });
    if let Some(backend) = watching.backend.take() {
        // A give-up here leaves the close running to its end and no open to come, so the
        // toast says what is still going on.
        wait.after_give_up = Some(format!(
            "closing {}…",
            previous
                .cloned()
                .unwrap_or_else(|| watching.app.session.device_name.clone())
        ));
        wait.on(backend.close(), watching, look, screen, Interrupted::Carry)
            .await;
    }
    watching.feed_open = false;
    if wait.gave_up {
        return None;
    }
    Some(wait)
}

/// Resume what `waited` holds, the wait for the device it names, saying why the switch failed, on
/// the daemon `socket` names; with no wait to resume, or no daemon to hold, land with no device
/// and `why`.
async fn resume_wait<O: Open>(
    opener: &Opener<O>,
    watching: &mut Watching,
    waited: Option<(String, Holding)>,
    socket: Option<PathBuf>,
    why: Failure,
    starts_again: bool,
    look: &Look,
) {
    let held = match &waited {
        Some((device, Holding::Waiting { .. })) => {
            let mut globals = opener.globals.clone();
            globals.device = Some(device.clone());
            globals.verbose = false;
            opener
                .open
                .hold(socket.clone(), globals, Some(device.clone()), &opener.path)
                .await
        }
        _ => None,
    };
    match (waited, held) {
        (Some((device, Holding::Waiting { since, why: kept })), Some(held)) => {
            let landing = Landing::Waiting {
                device,
                since,
                why: kept,
                held: Some(Box::new(held)),
            };
            land_over(opener, watching, landing, None, false, look).await;
            watching.app.notify_failure(&why);
        }
        _ => {
            let landing = Landing::Devices {
                why: Some(why.clone()),
            };
            land_over(opener, watching, landing, socket, starts_again, look).await;
            // The Devices screen says why; a screen that stayed for the computer cannot.
            let failed = matches!(
                watching.app.session.holding,
                Some(Holding::Nothing { why: Some(_) })
            );
            if watching.app.screen != Screen::Devices && failed {
                watching.app.notify_failure(&why);
            }
        }
    }
}

/// Put what `landing` names in place of what is watched, as an open that did succeed would: the
/// screen's own state, the look this session resolved and the host carry over, and the keys stay
/// where they are while the computer's side goes on being shown ([`keep_place`]). Where a device was
/// open behind it the computer has come up alone with nobody asking, so what is typed or clicked
/// next is kept off it for a moment ([`keeps_off`](super::arrival::keeps_off)). `socket` is the
/// daemon to hold where the landing holds none yet and one is known; `starts_again` has it land as a
/// start does.
async fn land_over<O: Open>(
    opener: &Opener<O>,
    watching: &mut Watching,
    landing: Landing,
    socket: Option<PathBuf>,
    starts_again: bool,
    look: &Look,
) {
    let kept = Kept {
        starts_again,
        ..Kept::of(&watching.app)
    };
    let fresh = opener.land_from(landing, Some(kept), None, socket).await;
    let old = take_over(watching, fresh, look);
    let app = &mut watching.app;
    // A wait whose computer has not been heard of yet shows it as soon as it is.
    let waits = matches!(app.session.holding, Some(Holding::Waiting { .. }));
    if old.side == Side::Computer && (waits || app.computer_alone()) {
        keep_place(&old, app, spot_of(&old));
        if old.session.holding.is_none() {
            app.session.came_up = Some(CameUp::Undrawn);
        }
    }
}

/// Watch `fresh` in place of what is watched, which it replaces whole: it draws as this session
/// does rather than as the configuration file did when the TUI started, so a setting changed
/// since is kept, and it takes over what is the session's rather than the device's: the host it
/// reaches, the terminal's pictures, the demo's join command, a split between the panes not saved
/// yet and the reload a Settings write owes. Answers the app that was watched.
pub(super) fn take_over(watching: &mut Watching, mut fresh: Watching, look: &Look) -> Box<App> {
    // A key read during the open counts for the app it opened.
    fresh.app.session.touched |= watching.app.session.touched;
    fresh.app.session.behind = watching.app.session.behind;
    fresh.app.session.came_up = watching.app.session.came_up;
    fresh.app.set_look(&look.tui, &look.effects);
    if watching.app.pointer.split_due.is_some() {
        fresh.app.tui.device_split = watching.app.tui.device_split;
        fresh.app.pointer.split_due = watching.app.pointer.split_due;
    }
    fresh.app.mascot.capable = look.mascot_capable();
    let steady = watching
        .app
        .pointer
        .steady
        .handed_on(std::time::Instant::now());
    fresh.app.pointer.steady = steady;
    fresh.host = std::mem::take(&mut watching.host);
    fresh.jobs = std::mem::take(&mut watching.jobs);
    fresh.computer = std::mem::take(&mut watching.computer);
    fresh.settle_computer();
    std::mem::swap(&mut fresh.app.vis_pictures, &mut watching.app.vis_pictures);
    fresh.app.vis_pictures.clear();
    fresh.app.session.join_hint = watching.app.session.join_hint.take();
    // A reload a Settings write still owes is the session's, not the device's: it goes out from
    // the device now watched, at the time it was due.
    fresh.reload_owed = watching.reload_owed.take();
    fresh.give_up_asked = watching.give_up_asked;
    std::mem::replace(watching, fresh).app
}

/// How long a write of the configuration file runs before the loop draws a wait for it: a write
/// that takes no longer than this (the usual one) shows none.
pub(super) const SAVING_GRACE: Duration = Duration::from_millis(250);

/// Whether `event` is a key or a click: what makes a screen one the user has touched.
pub(super) fn touches(event: &Event) -> bool {
    match event {
        Event::Key(key) => key.kind != KeyEventKind::Release,
        Event::Mouse(mouse) => !matches!(mouse.kind, MouseEventKind::Moved | MouseEventKind::Up(_)),
        _ => false,
    }
}

/// A wait the loop draws while it lasts: `words` behind a spinner that turns at its own step,
/// reading the screen's input for the keys that give up.
pub(super) struct Wait {
    words: String,
    began: tokio::time::Instant,
    ticks: tokio::time::Interval,
    /// Whether the screen's input has anything left to say: a stream that ended, or failed
    /// [`STOP_AFTER_ERRORS`] times in a row, is not read again.
    reading: bool,
    /// Read errors since the last event that was not one.
    errors_in_a_row: u32,
    /// Whether Ctrl-C or `q` has been pressed during this wait.
    gave_up: bool,
    /// The words a give-up during a carried wait puts in place of `words`, taken by the first.
    after_give_up: Option<String>,
    /// Whether a toast showing when the wait begins goes at once: a wait with a grace stands for
    /// a write whose own toast would have replaced it, drawn or not.
    clears: bool,
}

impl Wait {
    /// A wait that says `words`, its first frame due at once.
    pub(super) fn new(words: String) -> Wait {
        Wait::after(words, Duration::ZERO)
    }

    /// A wait that says `words` once `grace` has passed: work that ends first draws no wait at
    /// all, so a write to a local file does not flash one frame of it.
    pub(super) fn after(words: String, grace: Duration) -> Wait {
        let mut ticks =
            tokio::time::interval_at(tokio::time::Instant::now() + grace, spinner::STEP);
        ticks.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        Wait {
            words,
            began: tokio::time::Instant::now(),
            ticks,
            reading: true,
            errors_in_a_row: 0,
            gave_up: false,
            after_give_up: None,
            clears: !grace.is_zero(),
        }
    }

    /// Wait for `work`, drawing `watching`'s app through `screen` on every tick with the
    /// spinner's current glyph in front of the words as a Wait toast, and reading `screen`'s
    /// input meanwhile. The toast is cleared when the wait ends, finished or given up.
    ///
    /// A give-up key is remembered in [`Wait::gave_up`], and a carried wait then says
    /// [`Wait::after_give_up`] in place of its words. With [`Interrupted::Stop`] the work is
    /// dropped where it stands and the answer is `None`; with [`Interrupted::Carry`] the work is
    /// seen through and answers as it would have. Every other event is dropped. A read error is
    /// dropped like any other event, and [`STOP_AFTER_ERRORS`] of them in a row end the reading.
    pub(super) async fn on<T>(
        &mut self,
        work: impl Future<Output = T>,
        watching: &mut Watching,
        look: &Look,
        screen: &mut dyn Shown,
        interrupted: Interrupted,
    ) -> Option<T> {
        if self.clears {
            watching.app.dismiss_toast();
        }
        let answer = self.turn(work, watching, look, screen, interrupted).await;
        watching.app.end_wait();
        answer
    }

    /// The loop [`Wait::on`] runs until the work answers or a give-up stops it.
    async fn turn<T>(
        &mut self,
        work: impl Future<Output = T>,
        watching: &mut Watching,
        look: &Look,
        screen: &mut dyn Shown,
        interrupted: Interrupted,
    ) -> Option<T> {
        tokio::pin!(work);
        loop {
            tokio::select! {
                biased;
                _ = self.ticks.tick() => {
                    let glyph = spinner::glyph(self.began.elapsed());
                    watching.app.waiting(spinner::before(glyph, &self.words));
                    screen.frame(&mut watching.app, look);
                }
                done = &mut work => return Some(done),
                event = screen.next_event(), if self.reading => match event {
                    Some(Ok(event)) if touches(&event) => {
                        watching.app.session.touched = true;
                        self.errors_in_a_row = 0;
                        let Event::Key(key) = event else { continue };
                        if !gives_up(key) {
                            continue;
                        }
                        self.gave_up = true;
                        if matches!(interrupted, Interrupted::Stop) {
                            return None;
                        }
                        if let Some(words) = self.after_give_up.take() {
                            self.words = words;
                        }
                    }
                    Some(Ok(_)) => self.errors_in_a_row = 0,
                    Some(Err(_)) => {
                        self.errors_in_a_row += 1;
                        if self.errors_in_a_row >= STOP_AFTER_ERRORS {
                            self.reading = false;
                        }
                    }
                    None => self.reading = false,
                },
            }
        }
    }
}

/// Open `device` and watch it in place of whatever is being watched now, or say why not.
///
/// Nothing is closed here: the caller has already released what it held. A device that would
/// not open leaves everything as it was, so the caller still has an app to keep and a device
/// to fall back to. The app that opened draws as this session does rather than as the
/// configuration file did when the TUI started, so a setting changed since is kept; the app it
/// replaced is answered.
async fn install<O: Open>(
    opener: &Opener<O>,
    watching: &mut Watching,
    device: Option<&str>,
    socket: Option<PathBuf>,
    look: &Look,
    screen: &mut dyn Shown,
    wait: &mut Wait,
) -> Option<Result<Box<App>, Failure>> {
    let kept = Kept::of(&watching.app);
    let opened = wait
        .on(
            opener.reopen_via(device, Some(kept), socket),
            watching,
            look,
            screen,
            Interrupted::Stop,
        )
        .await?;
    Some(opened.map(|fresh| take_over(watching, fresh, look)))
}

#[cfg(test)]
mod tests;
