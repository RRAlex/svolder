// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Opening a device inside the loop: the open and reopen a start or a switch goes through, and the
//! landing a start or a switch lands on when it opened no device.

use svolder_ipc::host::HostView;
use svolder_ipc::{Reason, Response};

use crate::tui::app::Side;

use super::*;

impl<O: Open> Opener<O> {
    /// An opener that opens through `open`, under `globals`, filling apps that draw as `tui`
    /// asks from the devices the file at `path` names.
    pub(in crate::tui) fn new(
        globals: OwnedGlobals,
        tui: TuiConfig,
        path: PathBuf,
        open: O,
    ) -> Opener<O> {
        Opener {
            globals,
            tui,
            path,
            open,
            daemon_wait: DAEMON_WAIT,
        }
    }

    /// The same, waiting `wait` for a daemon that went away rather than [`DAEMON_WAIT`].
    #[cfg(test)]
    pub(in crate::tui) fn waiting_for_the_daemon(mut self, wait: Duration) -> Opener<O> {
        self.daemon_wait = wait;
        self
    }

    /// Whether a session opened now shows the host's own audio, and so wants a daemon's view of
    /// it: `[tui] host_audio` is on and `SVOLDER_HOST=off` does not hold it off. The setting is
    /// the session's own when one is being replaced (`keep`), else the one the TUI started with.
    fn shows_host(&self, keep: Option<&Kept>) -> bool {
        keep.map_or(self.tui.host_audio, |keep| keep.host_audio) && !svolder_host::host_held_off()
    }

    /// Open `backend`'s update feed, with the daemon's host view on it when `host`.
    async fn open_feed(&self, backend: &mut Backend, host: bool) -> Result<(), BleError> {
        match host {
            true => backend.open_host_feed(true).await,
            false => backend.open_feed().await,
        }
    }

    /// Open the device `name`, and fill an app from everything it holds.
    ///
    /// These are the same steps the TUI starts on, in the same order, so switching device
    /// cannot drift from starting on one. `name` is `None` for whichever device the
    /// configuration picks; `keep` is the app being replaced (whose screen and settings the new
    /// one takes over), `None` at the start when there is nothing yet to keep.
    ///
    /// Nothing is printed on any path that fails: a failure comes back in words for the caller to
    /// report or show. `-v` is dropped from every open the TUI makes, including the first: the
    /// terminal is claimed before any device is opened, so every open happens with the alternate
    /// screen up, where a diagnostic would land mid-frame. What `-v` says about a TUI run is said
    /// in [`run`](fn@super::super::run) before the screen is claimed.
    pub(in crate::tui) async fn reopen(
        &self,
        name: Option<&str>,
        keep: Option<&App>,
    ) -> Result<Watching, Failure> {
        self.reopen_keeping(name, keep.map(Kept::of)).await
    }

    /// [`Opener::reopen`] with what it keeps already copied out of the app being replaced, so
    /// the wait holds nothing of that app and the loop can keep drawing it meanwhile.
    pub(in crate::tui) async fn reopen_keeping(
        &self,
        name: Option<&str>,
        keep: Option<Kept>,
    ) -> Result<Watching, Failure> {
        self.reopen_via(name, keep, None).await
    }

    /// [`Opener::reopen_keeping`], connecting to the daemon on `socket` and nothing else when
    /// one is named, and walking the launcher chain otherwise.
    pub(in crate::tui) async fn reopen_via(
        &self,
        name: Option<&str>,
        keep: Option<Kept>,
        socket: Option<PathBuf>,
    ) -> Result<Watching, Failure> {
        let mut globals = self.globals.clone();
        // No name is the device the start named, if it named one: a retry of a start that
        // landed with nothing open asks for what that start asked for.
        globals.device = name.map(str::to_string).or(globals.device);
        globals.verbose = false;
        let (mut backend, devices) = match socket {
            Some(socket) => self.open.open_on(socket, globals).await?,
            None => self.open.open(globals, &self.path).await?,
        };
        // Filled before the draw loop turns: the unit id the header shows, and the readings
        // every row draws from. The unit is read from what the open answered for the device it
        // resolved, so it comes after the open.
        let unit = backend.unit().await;
        let values = match backend.snapshot().await {
            Ok(values) => values,
            Err(failure) => {
                backend.close().await;
                return Err(failure);
            }
        };
        // Also before the loop: it reads the feed inside a `select!`, with no place to open one.
        // A daemon's feed carries the host's view when this session shows the host.
        let host = self.shows_host(keep.as_ref());
        if let Err(e) = self.open_feed(&mut backend, host).await {
            backend.close().await;
            return Err(Failure::from_ble(&e));
        }
        // The daemon holds a day of the link's changes, the longest span the strip shows. It is
        // asked once the feed is open, so a change between the two is in the reply or on the
        // feed, and one in both is recorded once.
        let link_history = backend.link_history(LINK_HISTORY_SECS).await;
        // The daemon's last half hour of readings, which the graphs start from unless this
        // session carries its own of the same device.
        let readings = backend.readings(svolder_ipc::READINGS_SPAN_SECS).await;
        // `-d` names it first; otherwise this backend already knows which `[[device]]` block it
        // is on (the name a rename or the devices screen's listing uses), falling back to the
        // profile's display name only for a device the file says nothing about.
        let display = name.map(str::to_string).unwrap_or_else(|| {
            backend
                .configured_name()
                .unwrap_or_else(|| backend.profile().display.clone())
        });
        let mut app = App::new(backend.profile().clone(), display, &self.tui, devices);
        app.config_path = self.path.clone();
        app.session.unit = unit;
        app.session.daemon = backend.through_daemon();
        app.session.passphrase_note = backend.passphrase_note_as_opened();
        app.session.facts = backend.own_row_as_opened();
        app.presets.loaded_preset = backend.recalled_as_opened();
        // Asked once per daemon connection, over its own socket spawned right away so it never
        // holds up this open or the draw loop later: the app holds no daemon
        // version until it answers, and never on a direct session.
        let daemon_version = connect::ask_daemon(Some(&backend));
        // The screen shown and mouse capture are the session's own, which no configuration
        // answers for; how the app draws comes from the loop's own [`Look`] via [`install`].
        let mut carried = false;
        if let Some(keep) = keep {
            app.screen = keep.screen;
            app.mouse = keep.mouse;
            // The host is the session's, not the device's, so its state carries over too. What
            // a daemon said of it is asked again of this backend's own daemon below.
            app.host = keep.host;
            app.side = keep.side;
            app.side_picked = keep.side_picked;
            app.session.touched = keep.touched;
            app.host.daemon = None;
            app.mascot = keep.mascot.reopened();
            app.session.daemon_version_warned = keep.daemon_version_warned;
            app.session.config_changed_told = keep.config_changed_told;
            app.overlays.held_accents = keep.held_accents;
            if keep.unit.is_some() && keep.unit == app.session.unit {
                app.readings.histories = keep.histories;
                app.readings.link = keep.link;
                carried = true;
            }
        }
        if !carried && let Some((now_ms, series)) = readings {
            app.readings.histories.seed(&series, Instant::now(), now_ms);
        }
        // A daemon's history is its own account of the link, and of where it stands now. It
        // joins what was carried, if anything: the carried changes stamped before the daemon's
        // first stay, so a restart's gap shows. Without a history the strip is the carried one,
        // if any, and what this session sees, starting with the link as it was when this one
        // opened.
        match link_history {
            Some(changes) if !changes.is_empty() => {
                app.readings.link.merge(
                    changes
                        .iter()
                        .map(|change| (change.at_ms, change.connected)),
                );
            }
            _ => app
                .readings
                .link
                .record(crate::tui::widgets::graph::wall_ms(), true),
        }
        app.replace_all(values, Instant::now());
        // The daemon's host view, so the first frame already shows its player and the loop's own
        // watcher is never started where the daemon is the authority.
        if host && let Some(view) = backend.host_view().await {
            app.host.fold_daemon(view, Instant::now());
        }
        // Devices and presets are read here too, for the editors to edit and the lists to show.
        // A file that cannot be read is no reason not to watch the device that did open: the
        // list keeps what the backend said, and the editors have nothing to edit until the file
        // can be read again.
        let _ = relisted(&self.path, &mut app);
        // The backend prints nothing of its own, so whatever it kept is said the same way every
        // other message this loop has is said.
        let warnings = backend.take_warnings();
        if !warnings.is_empty() {
            app.warn(warnings.join("; "));
        }
        Ok(Watching {
            reload_owed: None,
            give_up_asked: false,
            backend: Some(backend),
            app: Box::new(app),
            device: name.map(str::to_string),
            feed_open: true,
            daemon_version,
            view_ask: None,
            view_off: false,
            web_code: None,
            web_check: None,
            adapters_scan: None,
            web_copy: None,
            web_copy_next: None,
            setup: Box::default(),
            reconnect: None,
            host_refresh: None,
            host_wanted: host,
            host: HostLink::none(),
            jobs: Box::default(),
            computer: Box::default(),
        })
    }
}

/// Where a start, or a switch, that opened no device lands.
pub enum Landing {
    /// The daemon holds `device` but has not found it yet: the waiting panel, from `since`.
    Waiting {
        /// The name the daemon lists the device under.
        device: String,
        /// When this session began waiting for it.
        since: SystemTime,
        /// What keeps the daemon from looking for it, in the failure's words and its next step.
        why: Option<(String, String)>,
        /// What the check that found it waiting already holds: the backend on that device, the
        /// daemon's rows and its socket, so the landing makes no second look and holds the
        /// daemon that answered. `None` makes the landing look for
        /// itself.
        held: Option<Box<Held>>,
    },
    /// The Devices screen, with the failure's words and next step when there is one.
    Devices {
        /// Why no device opened.
        why: Option<Failure>,
    },
}

/// A `Watching` for `landing`: the configuration's rows, a backend where one can be had
/// without opening a device, and the app on the screen the landing names.
#[cfg(test)]
pub async fn land<O: Open>(opener: &Opener<O>, landing: Landing) -> Watching {
    opener.land_keeping(landing, None).await
}

/// How long a start with no connected device gives a daemon that says it has no computer to find
/// one: a daemon this start has just brought up answers before it has reached the session's bus.
const HOST_SETTLES: Duration = Duration::from_millis(500);
/// How often it asks meanwhile.
const HOST_POLL: Duration = Duration::from_millis(50);

/// The host view of the daemon `backend` is on, asked again while it says there is no computer,
/// for [`HOST_SETTLES`] at most; `None` from a daemon that has no such view.
async fn settled_view(backend: &Backend) -> Option<HostView> {
    let until = Instant::now() + HOST_SETTLES;
    loop {
        let view = backend.host_view().await?;
        if view.available || Instant::now() >= until {
            return Some(view);
        }
        tokio::time::sleep(HOST_POLL).await;
    }
}

/// Whether the computer `view` tells of has something to control, so a start that has no
/// connected device to show begins on it: a volume, or an EQ that can be used.
pub(super) fn computer_usable(view: &HostView) -> bool {
    let eq = view.eq.as_ref();
    view.available && (view.volume.is_some() || eq.is_some_and(|eq| eq.unavailable.is_none()))
}

impl<O: Open> Opener<O> {
    /// What the loop starts on after the open of `device` (`None` for the one the configuration
    /// picks) came to `opened`: that device where it is connected, else where the failure lands
    /// ([`Opener::landing_after`]).
    ///
    /// With no connected device a computer that can be used ([`computer_usable`]) is what the
    /// start shows: the device screen on the computer's side, with a device the daemon holds
    /// waited for meanwhile. A device the daemon has seen before answers the open from its last
    /// readings while it is away, and is then waited for as one never found is; without a usable
    /// computer it stays open on those readings. Several devices with none asked for and no
    /// default is a choice for the user, on the Devices screen.
    ///
    /// The open and the check for a wait are two asks of the daemon, and the intro can run between
    /// them. A device the daemon had not found at the open can be connected by the check, which
    /// waits only for a device listed as not connected: that device is opened, once more, rather
    /// than left under the words of a failure that has passed.
    pub(in crate::tui) async fn start_on(
        &self,
        device: Option<&str>,
        opened: Result<Watching, Failure>,
    ) -> Watching {
        let failure = match opened {
            Ok(watching) => return self.here_or_waited_for(watching).await,
            Err(failure) => failure,
        };
        let mut landing = self.landing_after(device, failure).await;
        if let Landing::Devices { why: Some(why) } = &landing
            && why.is_not_found_yet()
        {
            match self.reopen(device, None).await {
                Ok(watching) => return self.here_or_waited_for(watching).await,
                Err(again) => landing = self.landing_after(device, again).await,
            }
        }
        self.land_from(landing, None, device, None).await
    }

    /// What the loop starts on after a setup walk that was left with no device written: what a
    /// start that names none begins on ([`Opener::start_on`]), through the same launcher chain, so
    /// the daemon the computer's controls and the Visualizer need is started where none runs.
    ///
    /// Having no device is no failure here: with none anywhere nothing is told above the Devices
    /// list.
    pub(in crate::tui) async fn start_with_none_written(&self) -> Watching {
        let opened = self.reopen(None, None).await;
        let mut watching = self.start_on(None, opened).await;
        let app = &mut watching.app;
        if app.devices.rows.is_empty()
            && let Some(Holding::Nothing { why }) = &mut app.session.holding
        {
            *why = None;
        }
        watching
    }

    /// `watching` as a start begins on it: as it is while its device is connected or the computer
    /// cannot be used, else closed to wait for the device on the computer's side.
    ///
    /// The wait goes on over the backend that opened, whose subscription is already running, so a
    /// link that comes up meanwhile is not missed.
    async fn here_or_waited_for(&self, watching: Watching) -> Watching {
        let facts = watching.app.session.facts.as_ref();
        let away = facts.is_some_and(|row| row.connected == Some(false));
        let Some(backend) = watching.backend.as_ref().filter(|_| away) else {
            return watching;
        };
        let (Some(device), true) = (backend.configured_name(), self.shows_host(None)) else {
            return watching;
        };
        let view = settled_view(backend).await;
        if !view.as_ref().is_some_and(computer_usable) {
            return watching;
        }
        let held = watching.backend.map(|backend| {
            Box::new(Held {
                rows: backend.listed_rows().unwrap_or_default(),
                backend,
            })
        });
        let landing = Landing::Waiting {
            device,
            since: SystemTime::now(),
            why: None,
            held,
        };
        self.land_from(landing, None, None, None).await
    }

    /// Where an open that failed with `failure` lands, for the device `name` names (`None` for
    /// the one the configuration picks).
    ///
    /// A device the daemon has not found yet is waited for; everything else is the Devices
    /// screen, saying `failure`. See [`Opener::waiting_after`].
    pub(in crate::tui) async fn landing_after(
        &self,
        name: Option<&str>,
        failure: Failure,
    ) -> Landing {
        match self.waiting_after(name, &failure, None, None).await {
            Some(landing) => landing,
            None => Landing::Devices { why: Some(failure) },
        }
    }

    /// The waiting landing `failure` earns, when it earns one.
    ///
    /// Only the daemon's code 3 starts the check, and then only the daemon's own device list
    /// decides: the device must be listed there, not connected. The words of the failure are
    /// never read. `socket` is the daemon to ask when one is known, and `held` what the loop was
    /// showing before, whose wait carries on from when it began when it is for the same device.
    pub(in crate::tui) async fn waiting_after(
        &self,
        name: Option<&str>,
        failure: &Failure,
        socket: Option<PathBuf>,
        held: Option<(&str, &Holding)>,
    ) -> Option<Landing> {
        if failure.code != 3 {
            return None;
        }
        let wanted = match name.or(self.globals.device.as_deref()) {
            Some(name) => name.to_string(),
            None => self.picked_by_the_daemon(socket.clone()).await?,
        };
        let mut globals = self.globals.clone();
        globals.device = Some(wanted.clone());
        globals.verbose = false;
        let seen = self
            .open
            .hold(socket, globals, Some(wanted.clone()), &self.path)
            .await?;
        let device = seen.backend.configured_name().unwrap_or(wanted);
        let since = match held {
            Some((was, Holding::Waiting { since, .. })) if was.eq_ignore_ascii_case(&device) => {
                *since
            }
            _ => SystemTime::now(),
        };
        Some(Landing::Waiting {
            device,
            since,
            why: match failure.reason {
                Some(Reason::NoBluetooth) => Some((failure.what.clone(), failure.next.clone())),
                _ => None,
            },
            held: Some(Box::new(seen)),
        })
    }

    /// The device the daemon on `socket` opens when none is named, as it lists it: the one this
    /// session's configuration file picks where the daemon holds that, else the daemon's own
    /// choice, which is its only device or the one it says is the default. The file can be another
    /// than the daemon's. `None` where the daemon has several and no default, or none.
    async fn picked_by_the_daemon(&self, socket: Option<PathBuf>) -> Option<String> {
        let mut globals = self.globals.clone();
        globals.verbose = false;
        let seen = self.open.hold(socket, globals, None, &self.path).await?;
        let socket = seen.backend.daemon_socket();
        seen.backend.close().await;
        let in_file = Config::load_from(&self.path).ok().and_then(|config| {
            match (config.default_device, config.devices.as_slice()) {
                (Some(default), _) => Some(default),
                (None, [only]) => Some(only.name.clone()),
                _ => None,
            }
        });
        let held = |name: String| {
            let mut rows = seen.rows.iter();
            rows.any(|row| row.name.eq_ignore_ascii_case(&name))
                .then_some(name)
        };
        match (in_file.and_then(held), seen.rows.as_slice()) {
            (Some(name), _) => Some(name),
            (None, []) => None,
            (None, [only]) => Some(only.name.clone()),
            (None, _) => match crate::reach::device_request(&socket?, DeviceConfigOp::List).await {
                Ok(Some(Response::DeviceConfig { devices, .. })) => devices
                    .into_iter()
                    .find(|device| device.default)
                    .map(|device| device.name),
                _ => None,
            },
        }
    }

    /// [`Opener::land_from`] for a landing no name or socket is known of.
    #[cfg(test)]
    pub(in crate::tui) async fn land_keeping(
        &self,
        landing: Landing,
        keep: Option<Kept>,
    ) -> Watching {
        self.land_from(landing, keep, None, None).await
    }

    /// A `Watching` for `landing`, taking over what `keep` carries from the app being replaced:
    /// the landing of an open that asked for `name`, over the daemon on `socket` when one is named.
    ///
    /// Nothing is opened on a device. The daemon that answers is asked for its device list and
    /// held for a reload ([`Backend::hold`]); a wait also subscribes to that device's events, so
    /// the loop hears the link come up. With no device to wait for, the subscription is there for
    /// the computer: it is opened where this session shows the host and the daemon tells of one. A
    /// wait whose daemon cannot be held any more lands on the Devices screen instead, with nothing
    /// to say.
    ///
    /// A start (no `keep`, or one that starts again, [`Kept::starts_again`]) shows the computer
    /// where it can be used, unless the user has a device to pick ([`Opener::start_on`]). Any other
    /// landing in place of a running app flips no side: it keeps the screen that was showing for a
    /// wait and for a computer that goes on being shown, and goes to the Devices screen otherwise.
    pub(super) async fn land_from(
        &self,
        landing: Landing,
        keep: Option<Kept>,
        name: Option<&str>,
        socket: Option<PathBuf>,
    ) -> Watching {
        let landed_hint = match &landing {
            Landing::Devices { why: Some(why) } => why.adapter_hint.as_deref().cloned(),
            _ => None,
        };
        let (waited, held, why, failed) = match landing {
            Landing::Waiting {
                device,
                since,
                why,
                held,
            } => (Some((device, since)), held.map(|held| *held), why, None),
            Landing::Devices { why } => (None, None, None, why),
        };
        let named = waited.as_ref().map(|(device, _)| device.clone());
        let held = match held {
            Some(held) => Some(held),
            None => {
                let mut globals = self.globals.clone();
                globals.device.clone_from(&named);
                globals.verbose = false;
                self.open.hold(socket, globals, named, &self.path).await
            }
        };
        let waited = waited.filter(|_| held.is_some());
        let (mut backend, rows) = match held {
            Some(held) => (Some(held.backend), held.rows),
            None => (None, Vec::new()),
        };
        let host = self.shows_host(keep.as_ref());
        let start = keep.as_ref().is_none_or(|keep| keep.starts_again);
        let (mut feed_open, mut view) = (false, None);
        if let Some(backend) = backend.as_mut() {
            if waited.is_some() {
                feed_open = self.open_feed(backend, host).await.is_ok();
            }
            // The daemon's host view, so no search for players of the TUI's own starts here while
            // the daemon has a host.
            view = match host {
                true if start => settled_view(backend).await,
                true => backend.host_view().await,
                false => None,
            };
            if waited.is_none() && view.is_some() {
                feed_open = self.open_feed(backend, host).await.is_ok();
            }
        }
        let usable = feed_open && view.as_ref().is_some_and(computer_usable);
        let listed = rows.len();
        let device = waited.as_ref().map(|(device, _)| device.clone());
        let mut app = App::new(
            Registry::generic(0),
            device.clone().unwrap_or_default(),
            &self.tui,
            rows,
        );
        app.config_path = self.path.clone();
        app.devices.landed_hint = landed_hint;
        app.session.product = device.clone().unwrap_or_else(|| "no device".to_string());
        app.screen = match waited {
            Some(_) => Screen::Device,
            None => Screen::Devices,
        };
        app.session.connected = false;
        // The header's spinner turns for a device that is looked for, which a daemon with no
        // Bluetooth does not do.
        app.session.feed_open = feed_open && waited.is_some() && why.is_none();
        app.session.daemon = backend.as_ref().is_some_and(Backend::through_daemon);
        let mut kept_screen = None;
        if let Some(keep) = keep {
            app.mouse = keep.mouse;
            // Whether there is a computer to show is asked below by the session's own setting.
            app.tui.host_audio = keep.host_audio;
            app.host = keep.host;
            app.side = keep.side;
            app.side_picked = keep.side_picked;
            app.session.touched = keep.touched;
            app.host.daemon = None;
            app.mascot = keep.mascot.reopened();
            app.session.daemon_version_warned = keep.daemon_version_warned;
            app.session.config_changed_told = keep.config_changed_told;
            app.overlays.held_accents = keep.held_accents;
            kept_screen = Some(keep.screen);
        }
        if let Some(view) = view {
            app.host.fold_daemon(view, Instant::now());
        }
        let daemon_version = connect::ask_daemon(backend.as_ref());
        let _ = relisted(&self.path, &mut app);
        // No device named, none by default and several to choose from: the user picks.
        let asked = name.or(self.globals.device.as_deref());
        app.session.asked = asked.map(str::to_string);
        let asked = asked.is_some();
        let to_pick = !asked && listed > 1 && app.devices.default_device.is_none();
        // Said before the computer is asked about: with no device open its volume alone offers it.
        app.session.holding = Some(Holding::Nothing { why: None });
        let on_computer = match start {
            true => usable && (waited.is_some() || !to_pick),
            false => feed_open && app.on_computer(),
        };
        if let Some(screen) = kept_screen.filter(|_| waited.is_some() || on_computer) {
            app.screen = screen;
        }
        if start && on_computer {
            app.side = Side::Computer;
            app.screen = Screen::Device;
        }
        app.session.holding = Some(match waited {
            Some((_, since)) => Holding::Waiting { since, why },
            None => {
                // Nobody asked for a device and there is none anywhere: with a computer that can
                // be used that is no failure to tell, whichever side shows.
                app.devices.none_to_open = !asked
                    && listed == 0
                    && app.devices.configured.is_empty()
                    && failed
                        .as_ref()
                        .is_some_and(|why| why.code == svolder_ipc::CODE_NOT_FOUND);
                let failed = failed.filter(|_| !(usable && app.devices.none_to_open));
                Holding::Nothing {
                    why: failed.map(|why| (why.what, why.next)),
                }
            }
        });
        Watching {
            reload_owed: None,
            give_up_asked: false,
            backend,
            app: Box::new(app),
            device,
            feed_open,
            daemon_version,
            view_ask: None,
            view_off: false,
            web_code: None,
            web_check: None,
            adapters_scan: None,
            web_copy: None,
            web_copy_next: None,
            setup: Box::default(),
            reconnect: None,
            host_refresh: None,
            host_wanted: host,
            host: HostLink::none(),
            jobs: Box::default(),
            computer: Box::default(),
        }
    }
}
