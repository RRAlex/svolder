// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What the loop is watching: the app and the backend it reads, the state a switch carries over
//! from one open to the next, and the screen a wait inside a turn draws on.

use super::*;

/// What an open takes over from the app it replaces: the screen shown, mouse capture, and the
/// host's state and the squirrel.
pub(in crate::tui) struct Kept {
    pub(super) screen: Screen,
    pub(super) mouse: bool,
    pub(super) host: crate::tui::host::Host,
    /// Which side the volume and the tone control were shown for.
    pub(super) side: crate::tui::app::Side,
    /// Whether the user went to that side themselves.
    pub(super) side_picked: bool,
    /// Whether a key or a click has been taken since the screens appeared.
    pub(super) touched: bool,
    /// Whether this is a start again (`r` where the start found no computer to show), whose landing
    /// picks the side and the screen as a start's does.
    pub(super) starts_again: bool,
    /// Whether `[tui] host_audio` was on when the app was replaced: what the session says now,
    /// which the opener's own table, read at the start, may not.
    pub(super) host_audio: bool,
    pub(super) mascot: crate::tui::decoration::mascot::Mascot,
    pub(super) daemon_version_warned: Option<String>,
    pub(super) config_changed_told: Option<bool>,
    /// The accent colours of the user's own the Settings box holds as stops.
    pub(super) held_accents: svolder_ipc::FamilyAccents,
    /// The device's unit id and the histories its readings built, which a reopen of the same
    /// device (a daemon restart, a refresh) carries on and a switch to another device drops.
    pub(super) unit: Option<String>,
    pub(super) histories: crate::tui::widgets::graph::Histories,
    pub(super) link: crate::tui::widgets::graph::Link,
}

impl Kept {
    /// What `app` hands on to the app that replaces it.
    pub(in crate::tui) fn of(app: &App) -> Kept {
        Kept {
            screen: app.screen_to_keep(),
            mouse: app.mouse,
            host: app.host.clone(),
            side: app.side,
            side_picked: app.side_picked,
            touched: app.session.touched,
            starts_again: false,
            host_audio: app.tui.host_audio,
            mascot: app.mascot.clone(),
            daemon_version_warned: app.session.daemon_version_warned.clone(),
            config_changed_told: app.session.config_changed_told,
            held_accents: app.overlays.held_accents.clone(),
            unit: app.session.unit.clone(),
            histories: app.readings.histories.clone(),
            link: app.readings.link.clone(),
        }
    }

    /// Hand `app` what every app that replaces the one kept takes over. The screen, whether the
    /// computer shows and the histories are for the caller to judge.
    pub(super) fn hand_to(self, app: &mut App) {
        app.mouse = self.mouse;
        // The host is the session's, not the device's, so its state carries over too. What a
        // daemon said of it is asked again of the new backend's own daemon.
        app.host = self.host;
        app.host.daemon = None;
        app.side = self.side;
        app.side_picked = self.side_picked;
        app.session.touched = self.touched;
        app.mascot = self.mascot.reopened();
        app.session.daemon_version_warned = self.daemon_version_warned;
        app.session.config_changed_told = self.config_changed_told;
        app.overlays.held_accents = self.held_accents;
    }
}

/// Where a wait inside the loop draws: something that shows `app` once, as the terminal does.
///
/// A device switch holds the loop while it closes one device and opens another, so it draws
/// through this between its awaits, and reads the keys that give up on it through it too. A
/// test hands it a closure or `()`, which draw and read nothing, or a stream of its own.
pub(in crate::tui) trait Shown {
    /// Draw one frame of `app`.
    fn frame(&mut self, app: &mut App, look: &Look);

    /// The next event the terminal has to say, or `None` once it has nothing left to say. A
    /// screen with no input to read never answers.
    fn next_event(&mut self) -> LocalBoxFuture<'_, Option<std::io::Result<Event>>> {
        Box::pin(std::future::pending())
    }
}

/// Nothing is drawn: for a case that only cares what a wait ends with.
impl Shown for () {
    fn frame(&mut self, _app: &mut App, _look: &Look) {}
}

impl<F: FnMut(&mut App, &Look)> Shown for F {
    fn frame(&mut self, app: &mut App, look: &Look) {
        self(app, look);
    }
}

/// The terminal the loop draws on, as a wait inside a turn draws on it.
///
/// The input it reads is the loop's own stream, so a key pressed during a wait is read by the
/// wait and not left behind for the loop.
pub(super) struct OnScreen<'a, B: ratatui::backend::Backend, S> {
    pub(super) terminal: &'a mut Terminal<B>,
    pub(super) hits: &'a mut HitMap,
    pub(super) events: &'a mut S,
}

impl<B, S> Shown for OnScreen<'_, B, S>
where
    B: ratatui::backend::Backend,
    S: Stream<Item = std::io::Result<Event>> + Unpin,
{
    fn next_event(&mut self) -> LocalBoxFuture<'_, Option<std::io::Result<Event>>> {
        Box::pin(self.events.next())
    }

    /// The frame the loop would draw, without the animation layer: it holds still while the
    /// wait lasts. A terminal that cannot be drawn to is left for the loop's own next frame to
    /// report.
    fn frame(&mut self, app: &mut App, look: &Look) {
        if let Ok(size) = self.terminal.size() {
            app.resize(size.width, size.height);
        }
        let _ = self.terminal.draw(|frame| {
            let areas = render::draw(frame, app, &look.theme, self.hits);
            spectrum_over(frame, &areas, &look.theme, &look.effects);
        });
    }
}

/// What the loop is watching.
pub(in crate::tui) struct Watching {
    /// The backend it reads, or nothing at all once opening a device and falling back to the
    /// one before it have both failed.
    pub(super) backend: Option<Backend>,
    /// The app the backend fills and every frame draws, boxed so the loop's futures do not carry
    /// it by value.
    pub(in crate::tui) app: Box<App>,
    /// The device the backend is on, as `-d` names one, or `None` for whichever device the
    /// configuration itself picks.
    pub(super) device: Option<String>,
    /// Whether the update feed is still worth reading.
    ///
    /// Cleared the moment the backend reports nothing more to come, and set again only by
    /// opening a device afresh. An ended feed answers instantly forever, so the arm reading it
    /// must stop being polled rather than spin on that same answer every turn.
    pub(super) feed_open: bool,
    /// When a daemon that reads the file is to be told to reload after a Settings write, and the
    /// file: moved on by each further write ([`super::look::reload_soon`]).
    pub(super) reload_owed: Option<Box<(tokio::time::Instant, std::path::PathBuf)>>,
    /// Whether `q` or Ctrl-C was pressed while a write of the configuration file was waited for:
    /// the write was seen through, and the loop ends once the intent that made it is done.
    pub(super) give_up_asked: bool,
    /// Where the daemon's answer (its version and status) lands while an ask is on its way, over a
    /// connection of its own so the draw loop never waits on it. `None` between asks, which the
    /// loop repeats, and always for a direct session.
    pub(super) daemon_version: Option<tokio::sync::oneshot::Receiver<Option<DaemonInfo>>>,
    /// The daemon's list of the configured devices, asked in a task of its own so the loop never
    /// waits on it, while it is on its way; `None` is the answer of a daemon that cannot give it.
    pub(super) view_ask: Option<tokio::task::JoinHandle<super::devices::ViewAnswer>>,
    /// Whether the daemon said it cannot list devices, so it is not asked again this session.
    pub(super) view_off: bool,
    /// A web code asked of the daemon, while it is on its way.
    pub(super) web_code: Option<tokio::sync::oneshot::Receiver<super::web_box::Asked>>,
    /// A check on whether the link on show is still open, asked of the daemon, while it is on
    /// its way.
    pub(super) web_check: Option<tokio::sync::oneshot::Receiver<super::web_box::Checked>>,
    /// The survey the Bluetooth adapter list waits for, while it is on its way.
    pub(super) adapters_scan:
        Option<tokio::sync::oneshot::Receiver<Result<crate::commands::adapters::Survey, String>>>,
    /// The PipeWire config box's own reads, where no daemon gives the route.
    pub(super) setup: Box<super::setup::SetupLink>,
    /// A copy for the Web UI box (a clipboard tool, and a browser for a click), off the loop,
    /// while it is on its way.
    pub(super) web_copy: Option<tokio::sync::oneshot::Receiver<super::web_box::Copied>>,
    /// The newest copy made while one was on its way, which gets its turn at the clipboard tool
    /// when that one ends.
    pub(super) web_copy_next: Option<super::web_box::Next>,
    /// The wait for a daemon to answer on its socket again, held from the moment a daemon's
    /// connection closes until it is over, and `None` otherwise.
    pub(super) reconnect: Option<Reconnect>,
    /// What the daemon is asked again after the feed was opened afresh for the host's view (a
    /// switch of `[tui] host_audio` in Settings), while it is on its way: the loop keeps drawing
    /// and reading keys meanwhile. Ended with the connection it was asked over.
    pub(super) host_refresh: Option<events::Fetching>,
    /// Whether this session wanted the daemon's view of the host ([`App::asks_host`]) when its feed
    /// was last matched to that: with no feed open, one is opened when this turns true and not at
    /// every turn after.
    pub(super) host_wanted: bool,
    /// The host's own audio, which the loop reaches for the whole session: a device switch
    /// hands it on to what is watched next.
    pub(super) host: HostLink,
    /// The slow work the preset list asks for, run off the loop: the AutoEq index and files,
    /// and the computer EQ.
    pub(super) jobs: Box<jobs::Jobs>,
    /// The computer's volume and EQ, which the loop reaches for the whole session.
    pub(super) computer: Box<computer::ComputerLink>,
}

/// The longest leaving the TUI waits for a fetch in flight to be cancelled on the daemon.
const FETCH_LEAVE_WAIT: std::time::Duration = std::time::Duration::from_secs(2);

impl Watching {
    /// `app` with no backend behind it, nothing asked or on its way, and nothing of the host
    /// reached.
    pub(super) fn on(app: App) -> Watching {
        Watching {
            backend: None,
            app: Box::new(app),
            device: None,
            feed_open: false,
            reload_owed: None,
            give_up_asked: false,
            daemon_version: None,
            view_ask: None,
            view_off: false,
            web_code: None,
            web_check: None,
            adapters_scan: None,
            setup: Box::default(),
            web_copy: None,
            web_copy_next: None,
            reconnect: None,
            host_refresh: None,
            host_wanted: false,
            host: HostLink::none(),
            jobs: Box::default(),
            computer: Box::default(),
        }
    }

    /// Reach the host this session runs on, for the loop to follow from its first turn — or
    /// nothing of it at all under `SVOLDER_HOST=off`, which the app is told so its Settings row
    /// can say why. Under `SVOLDER_HOST=fake` the loop reaches nothing of its own either, and
    /// the host is the daemon's simulated one, which the daemon's feed brings.
    pub(in crate::tui) fn reach_host(&mut self) {
        self.reach_host_as(
            svolder_host::host_held_off(),
            svolder_host::host_unreached(),
        );
    }

    /// Draw the Visualizer's pictures as the terminal `probed` says it does, under the setting the
    /// app holds (`None`: nothing was asked, which is text). Called before [`Watching::show_art`]
    /// takes the picker.
    pub(in crate::tui) fn show_pictures(&mut self, probed: Option<&crate::tui::art::Probed>) {
        let engine = crate::tui::visualizer::pictures::Pictures::new(
            probed.map(|probed| &probed.picker),
            self.app.tui.visualizer_pictures,
        );
        *self.app.vis_pictures = engine.compressing(probed.is_some_and(|p| p.zlib));
    }

    /// Draw the cover art of the track the daemon follows as `picker` says the terminal does
    /// (the probe's answer; `None` where none was asked).
    pub(in crate::tui) fn show_art(&mut self, picker: Option<ratatui_image::picker::Picker>) {
        *self.host.art = crate::tui::art::Art::with(picker);
    }

    /// [`Watching::reach_host`] with what the environment says passed in: `held_off` for
    /// `SVOLDER_HOST=off`, `unreached` for `off` or `fake`.
    pub(super) fn reach_host_as(&mut self, held_off: bool, unreached: bool) {
        self.app.host.held_off = held_off;
        self.app.host.linked = !held_off;
        self.host = HostLink::session(unreached);
        *self.computer = match unreached {
            true => ComputerLink::none(),
            false => ComputerLink::reaching(ComputerLink::live),
        };
        if held_off {
            self.app.host.computer.why = Some(crate::tui::host::HOST_OFF.to_string());
        }
        self.settle_computer();
        self.app.settle_switch();
    }

    /// Reach the computer's controls the way the session watched now does: through a controller of
    /// the loop's own with no daemon, and through the daemon otherwise. Called whenever another
    /// backend is watched, since a switch or a reopen can go from one kind to the other.
    pub(super) fn settle_computer(&mut self) {
        let Some(backend) = self.backend.as_ref() else {
            return;
        };
        let direct = backend.daemon_socket().is_none();
        if !self.computer.settle(direct) {
            return;
        }
        let held = &mut self.app.host;
        if direct {
            *held.computer = crate::tui::host::Computer {
                eq: self.computer.view().map(Box::new),
                volume: None,
                why: self.computer.why.clone(),
                no_buttons: false,
            };
        } else if held.daemon.is_none() && held.computer.why.is_none() {
            // What shows is the view of the controller let go of; the daemon has not said its own.
            *held.computer = crate::tui::host::Computer::default();
        }
    }

    /// Leave no search question behind a box that has closed: whatever the closing was (`Esc`, a
    /// switch of device or side), the loop calls this each turn, and the question waiting out the
    /// typing is dropped and the one in flight stopped.
    pub(super) fn settle_search(&mut self) {
        if !crate::tui::boxes::presets::search::showing(&self.app) {
            self.jobs.stop_search();
        }
    }

    /// Say that the device did not come back: the app's values can no longer be updated, so the
    /// link is drawn down as well as reported, and nothing is retrying it, so the header's
    /// spinner stops.
    ///
    /// When `daemon_stopped`, it is the daemon that went: the words say so, with the step of
    /// starting it and a note that the readings are from before the stop, and the device is not
    /// blamed. With no device open there are no readings to speak of. Otherwise a daemon answered
    /// and the device did not come back: with a feed open on that daemon, what it says of the host
    /// stands.
    pub(super) fn gone(&mut self, daemon_stopped: bool) {
        let failure = match (daemon_stopped, &self.app.session.holding) {
            (true, None) => Failure::of(Kind::DaemonStopped, DAEMON_STOPPED_SHOWN),
            (true, Some(_)) => Failure::of(Kind::DaemonStopped, crate::recovery::DAEMON_STOPPED),
            (false, _) => Failure::of(Kind::Dropped, GONE),
        };
        self.app.write_failed(&failure);
        self.app.link_changed(false);
        self.app.session.feed_open = false;
        if !self.feed_open {
            self.app.host.daemon = None;
        }
    }

    /// Start waiting for a daemon to answer on `socket` again, up to `window`: the connection to
    /// the one that was there has closed, and a restart puts another on the same path.
    ///
    /// The wait only looks at the socket and never starts a daemon, so it cannot put one of a
    /// different kind there than the one a restart is starting. The link is drawn down meanwhile,
    /// with the header's spinner turning for the wait.
    pub(super) fn wait_for_daemon(&mut self, socket: PathBuf, window: Duration) {
        self.feed_open = false;
        self.app.link_changed(false);
        // The daemon that spoke for the host is gone: the loop's own watcher takes it over until
        // a feed that is back says its host side is available.
        self.app.host.daemon = None;
        self.host_refresh = None;
        let (tx, answer) = tokio::sync::oneshot::channel();
        let looking = socket.clone();
        let probe = tokio::spawn(async move {
            let _ = tx.send(daemon_answers_within(&looking, window).await);
        });
        self.reconnect = Some(Reconnect {
            socket,
            answer,
            probe,
            found: false,
        });
    }

    /// Keep looking for a daemon on `socket` at a slow pace, with no end, once the wait for it
    /// has given up: a daemon started again (by the step the words give) is taken up without a
    /// key, as one that came back inside the wait is.
    pub(super) fn keep_looking_for_daemon(&mut self, socket: PathBuf) {
        let (tx, answer) = tokio::sync::oneshot::channel();
        let looking = socket.clone();
        let probe = tokio::spawn(async move {
            let _ = tx.send(daemon_answers_every(&looking, DAEMON_SLOW_POLL).await);
        });
        self.reconnect = Some(Reconnect {
            socket,
            answer,
            probe,
            found: false,
        });
    }

    /// Say that there is no device left to read from: the app's values can no longer be updated,
    /// so the link is drawn down as well as reported.
    ///
    /// The toast ages out after six seconds; the header does not, which stops a later frame
    /// from claiming a link this process no longer holds. Nothing is retrying the connection
    /// either, so the header's spinner stops rather than turning for a wait that isn't happening.
    pub(super) fn lost(&mut self) {
        self.app.warn(LINK_LOST);
        self.app.link_changed(false);
        self.app.session.feed_open = false;
    }

    /// Release whatever this holds as the TUI leaves, saying `svolder: releasing NAME…` on
    /// stderr if it takes more than half a second. The caller has restored the terminal, so
    /// the line lands on the user's own screen.
    pub(in crate::tui) async fn release(mut self) {
        // A fetch in flight is stopped and its cancel is out before the runtime goes (a bounded
        // wait), so the daemon does not go on with a set nobody waits for.
        if let Some(fetching) = self.jobs.fetching.take() {
            fetching.finish(FETCH_LEAVE_WAIT).await;
        }
        if let Some(backend) = self.backend {
            backend.release(&self.app.session.device_name).await;
        }
    }

    /// Release whatever this holds at once and silently, for a case that has done with it.
    #[cfg(test)]
    pub(in crate::tui) async fn close(self) {
        if let Some(backend) = self.backend {
            backend.close().await;
        }
    }
}
