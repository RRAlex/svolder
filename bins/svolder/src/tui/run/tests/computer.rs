// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! A start with no connected device: where it lands when the daemon's computer can be used and
//! when it cannot, what the computer's side then hears, and what a daemon's restart leaves of it.

use crossterm::event::KeyCode;
use svolder_ipc::host::{HostView, HostVolume, PlayingView};

use crate::test_support::stub_daemon::{
    CANONICAL, OTHER, StubServer, fresh_socket, mute, stub_daemon, stub_daemon_at,
};
use crate::tui::app::{CameUp, Pane, Side, Stage, ToneRow};
use crate::tui::host::HostRow;
use crate::tui::test_support::{computer_eq, computer_eq_with_loudness, plain_vo};

use super::*;

/// What the daemon says of a computer that can be used: its volume, its EQ and `title` playing.
fn computer(title: &str) -> HostView {
    HostView {
        available: true,
        playing: Some(PlayingView {
            title: title.into(),
            artist: "Miles Davis".into(),
            player: "mpv".into(),
            status: "playing".into(),
            ..PlayingView::default()
        }),
        volume: Some(HostVolume {
            pct: 42,
            muted: false,
            sink: "Speakers".into(),
        }),
        eq: Some(*computer_eq(false, &[("PK", 1000.0, 0.0, 1.0)])),
        ..HostView::default()
    }
}

/// A stub daemon whose computer can be used and plays `So What`.
async fn daemon_with_a_computer() -> StubServer {
    let daemon = stub_daemon().await;
    daemon.hosts(computer("So What"));
    daemon
}

/// An opener over `daemon` whose sessions read the configuration file at `config`.
fn opener_on(daemon: &StubServer, config: PathBuf) -> Opener<Stubbed> {
    Opener::new(
        globals(false),
        TuiConfig::default(),
        config,
        Stubbed(daemon.socket.clone()),
    )
}

/// The configuration file with [`CANONICAL`] and [`OTHER`] in it, and no default.
fn config_with_both() -> PathBuf {
    let config = config_with_fake();
    Config::add_device(
        &config,
        &svolder_ipc::DeviceConfig {
            name: OTHER.into(),
            udid: "0807060504030201".into(),
            profile: None,
            passphrase: "auto".into(),
            inputs: std::collections::BTreeMap::new(),
        },
    )
    .expect("the scratch config takes a device");
    config
}

/// What a start over `opener` with no `-d` begins the loop on, the host linked as the loop links
/// it, with nothing of this machine's own reached.
async fn started<O: Open>(opener: &Opener<O>) -> Watching {
    let opened = opener.reopen(None, None).await;
    let mut watching = crate::tui::start::landed(opener, None, opened).await;
    watching.reach_host_as(false, true);
    watching
}

/// Assert that `watching` begins on the computer's side of the device screen, with the daemon's
/// view of the host taken and one feed open that carries it.
async fn on_the_computer(watching: &Watching, daemon: &StubServer) {
    assert_eq!(watching.app.screen, Screen::Device);
    assert!(watching.app.on_computer(), "not on the computer's side");
    assert!(daemon.host_snapshots() > 0, "no host view was asked for");
    // A subscription has no answer to wait for, so the daemon may not have read it yet.
    until("the feed was opened", || !daemon.host_asked().is_empty()).await;
    assert_eq!(daemon.host_asked(), [true], "one feed, with the host on it");
}

/// Run the loop on `watching`: the Visualizer, which draws the track whatever device is open,
/// until it shows `So What`, then the Devices screen until it shows `text`, and quit.
async fn track_then_devices<O: Open>(
    opener: &Opener<O>,
    watching: Watching,
    text: &str,
) -> (LoopEnd, Vec<String>) {
    let (keys, input) = keyed();
    loop_over(opener, watching, Box::pin(input), |frames| async move {
        keys.unbounded_send(key('v')).expect("the loop reads keys");
        shown(&frames, "So What").await;
        keys.unbounded_send(key('d')).expect("the loop reads keys");
        shown(&frames, text).await;
        quit(&keys);
    })
    .await
}

/// A DAC the daemon lists and has not found leaves the start on the computer's side, while the
/// wait for it goes on; the track the computer plays is drawn.
#[tokio::test]
async fn a_dac_out_of_reach_lands_on_the_computer() {
    let daemon = daemon_with_a_computer().await;
    daemon.unfound(true);
    let opener = opener_on(&daemon, config_with_fake());
    let watching = started(&opener).await;
    on_the_computer(&watching, &daemon).await;
    assert!(matches!(
        watching.app.session.holding,
        Some(Holding::Waiting { why: None, .. })
    ));
    assert_eq!(watching.app.session.device_name, CANONICAL);
    assert_eq!(daemon.subscribed(), [Some(CANONICAL.to_string())]);
    let (end, _) = track_then_devices(&opener, watching, "┌ Devices").await;
    end.watching.close().await;
}

/// A DAC the daemon has seen and lost answers with its last readings: it is waited for by name
/// like one that was never found, on the computer's side, and none of its old readings is held
/// as the open device's. It opens by itself when it comes back.
#[tokio::test]
async fn a_dac_seen_earlier_but_away_lands_on_the_computer() {
    let daemon = daemon_with_a_computer().await;
    daemon.canonical_waits(12);
    let opener = opener_on(&daemon, config_with_fake());
    let watching = started(&opener).await;
    on_the_computer(&watching, &daemon).await;
    assert!(matches!(
        watching.app.session.holding,
        Some(Holding::Waiting { why: None, .. })
    ));
    assert_eq!(watching.app.session.device_name, CANONICAL);
    assert!(watching.app.readings.values.is_empty(), "old readings kept");
    let (keys, input) = keyed();
    let back = &daemon;
    let (end, _) = loop_over(
        &opener,
        watching,
        Box::pin(input),
        |frames: Frames| async move {
            keys.unbounded_send(key('v')).expect("the loop reads keys");
            shown(&frames, "So What").await;
            back.canonical_comes_back();
            back.publish(svolder_ipc::Event::Connection {
                device: CANONICAL.into(),
                connected: true,
            });
            shown(&frames, "● connected").await;
            quit(&keys);
        },
    )
    .await;
    assert!(end.watching.app.session.holding.is_none(), "not opened");
    end.watching.close().await;
}

/// With no device anywhere the start is on the computer too, its feed names no device, and the
/// Devices screen gives no failure for it.
#[tokio::test]
async fn nothing_configured_lands_on_the_computer() {
    let daemon = daemon_with_a_computer().await;
    daemon.empty();
    let config = scratch_config();
    Config::set_computer_only(&config, true).expect("the scratch config takes the key");
    let opener = opener_on(&daemon, config);
    let watching = started(&opener).await;
    on_the_computer(&watching, &daemon).await;
    assert_eq!(
        watching.app.session.holding,
        Some(Holding::Nothing { why: None })
    );
    assert_eq!(daemon.subscribed(), [None]);
    assert!(!watching.app.spinning(), "nothing is looked for");
    let (end, frames) = track_then_devices(
        &opener,
        watching,
        "Using this computer only - n adds a device",
    )
    .await;
    assert!(!any_frame(&frames, "Not opened"));
    end.watching.close().await;
}

/// A setup walk left with no device written begins on the computer a daemon that answers has, on
/// the device such a daemon holds, and else on the empty Devices screen with nothing told above
/// the list.
#[tokio::test]
async fn a_walk_left_with_no_device_written_lands_as_a_start_does() {
    let daemon = daemon_with_a_computer().await;
    daemon.empty();
    let opener = opener_on(&daemon, scratch_config());
    let mut watching = opener.start_with_none_written().await;
    watching.reach_host_as(false, true);
    on_the_computer(&watching, &daemon).await;
    watching.close().await;

    let holding = daemon_with_a_computer().await;
    holding.holds_one();
    let opener = opener_on(&holding, scratch_config());
    let watching = opener.start_with_none_written().await;
    assert_eq!(watching.app.session.holding, None);
    assert_eq!(watching.app.session.device_name, CANONICAL);
    watching.close().await;

    let gone = Opener::new(
        globals(false),
        TuiConfig::default(),
        scratch_config(),
        Stubbed(std::env::temp_dir().join("svolder-no-daemon-here.sock")),
    );
    let watching = gone.start_with_none_written().await;
    assert_eq!(watching.app.screen, Screen::Devices);
    assert_eq!(watching.app.side, Side::Dac);
    assert_eq!(
        watching.app.session.holding,
        Some(Holding::Nothing { why: None })
    );
    watching.close().await;
}

/// An opener on a machine where no daemon runs: a device open starts one, which holds no device and
/// has a computer to control, as the launcher chain does. Nothing else starts it.
struct StartsTheDaemon {
    over: Stubbed,
    daemon: std::sync::Mutex<Option<StubServer>>,
}

impl Open for StartsTheDaemon {
    async fn open(&self, globals: OwnedGlobals, config: &Path) -> Result<Opened, Failure> {
        if self.daemon.lock().expect("the daemon").is_none() {
            let daemon = stub_daemon_at(self.over.0.clone()).await;
            daemon.empty();
            daemon.hosts(computer("So What"));
            *self.daemon.lock().expect("the daemon") = Some(daemon);
        }
        self.over.open(globals, config).await
    }

    async fn hold(
        &self,
        socket: Option<PathBuf>,
        globals: OwnedGlobals,
        wanted: Option<String>,
        config: &Path,
    ) -> Option<Held> {
        self.over.hold(socket, globals, wanted, config).await
    }

    async fn open_on(&self, socket: PathBuf, globals: OwnedGlobals) -> Result<Opened, Failure> {
        self.over.open_on(socket, globals).await
    }
}

/// A setup walk that ends on this computer alone starts the daemon the computer's controls, the
/// Visualizer and the player need, as `svolder tui` with the same file does, and begins on the
/// computer. The failure such a start gets, no device, is not told on the Devices screen.
#[tokio::test]
async fn a_walk_left_with_no_device_written_starts_the_daemon() {
    let config = scratch_config();
    Config::set_computer_only(&config, true).expect("the scratch config takes the key");
    let opener = Opener::new(
        globals(false),
        TuiConfig::default(),
        config,
        StartsTheDaemon {
            over: Stubbed(fresh_socket()),
            daemon: std::sync::Mutex::new(None),
        },
    );
    let mut watching = opener.start_with_none_written().await;
    watching.reach_host_as(false, true);
    let daemon = opener.open.daemon.lock().expect("the daemon").take();
    let daemon = daemon.expect("no daemon was started");
    on_the_computer(&watching, &daemon).await;
    assert_eq!(
        watching.app.session.holding,
        Some(Holding::Nothing { why: None })
    );
    let (end, _) = track_then_devices(
        &opener,
        watching,
        "Using this computer only - n adds a device",
    )
    .await;
    end.watching.close().await;
}

/// A start that asked for a device by a name nothing answers to says that name in the header of the
/// computer it lands on: not the default device, nor the only one, which nobody tried to open; with
/// none in the file, or several and no default, the same. The Devices screen has the words.
#[tokio::test]
async fn a_start_that_asked_for_a_device_names_it_as_the_one_not_opened() {
    let with_default = config_with_both();
    Config::set_default_device(&with_default, Some(OTHER)).expect("the scratch config takes it");
    for config in [
        with_default,
        config_with_fake(),
        config_with_both(),
        scratch_config(),
    ] {
        let daemon = daemon_with_a_computer().await;
        daemon.empty();
        let mut opener = opener_on(&daemon, config);
        opener.globals.device = Some("typo".into());
        let opened = opener.reopen(None, None).await;
        let mut watching = crate::tui::start::landed(&opener, Some("typo"), opened).await;
        watching.reach_host_as(false, true);
        on_the_computer(&watching, &daemon).await;
        let (keys, input) = keyed();
        let (end, _) = loop_over(&opener, watching, Box::pin(input), |frames| async move {
            shown(&frames, "This computer · typo: not opened, d says why").await;
            quit(&keys);
        })
        .await;
        end.watching.close().await;
    }
}

/// A device picked in the Devices list that does not open is the one the header names afterwards,
/// where none was open before it.
#[tokio::test]
async fn a_device_picked_from_the_list_and_not_opened_is_the_one_named() {
    let daemon = daemon_with_a_computer().await;
    daemon.empty();
    let opener = opener_on(&daemon, config_with_fake());
    let mut watching = started(&opener).await;
    on_the_computer(&watching, &daemon).await;
    switch(&opener, &mut watching, Some("Other"), &look(), &mut ()).await;
    assert!(watching.app.on_computer());
    let (keys, input) = keyed();
    let (end, _) = loop_over(&opener, watching, Box::pin(input), |frames| async move {
        shown(&frames, "This computer · Other: not opened, d says why").await;
        quit(&keys);
    })
    .await;
    end.watching.close().await;
}

/// A computer without Bluetooth is told as such: the wait keeps the daemon's words, the Devices
/// screen shows them, and the device's row has no next attempt, whose search would never come.
#[tokio::test]
async fn bluetooth_missing_is_not_called_a_search() {
    let daemon = daemon_with_a_computer().await;
    daemon.without_bluetooth(Some("no adapter"));
    daemon.canonical_waits(12);
    let opener = opener_on(&daemon, config_with_fake());
    let watching = started(&opener).await;
    on_the_computer(&watching, &daemon).await;
    let Some(Holding::Waiting { why: Some(why), .. }) = &watching.app.session.holding else {
        panic!("not waiting with a reason");
    };
    assert_eq!(why.0, "Bluetooth cannot be reached: no adapter");
    assert!(!watching.app.spinning(), "a search that is not made");
    let waits = watching
        .app
        .devices
        .rows
        .iter()
        .map(|row| row.retry_in_secs);
    assert_eq!(
        waits.collect::<Vec<_>>(),
        [Some(12), None],
        "no wait listed"
    );
    let (end, frames) =
        track_then_devices(&opener, watching, "Bluetooth cannot be reached: no adapter").await;
    let devices = frames
        .iter()
        .rfind(|frame| frame.contains("Bluetooth cannot be reached: no adapter"))
        .expect("a frame with the words");
    assert!(devices.contains("Not opened"), "{devices}");
    assert!(
        devices.contains("disconnected, Bluetooth cannot be reached"),
        "{devices}"
    );
    assert!(!any_frame(&frames, "next attempt"));
    assert!(!has_spinner(devices), "a row that is looked for: {devices}");
    assert_eq!(end.watching.app.screen, Screen::Devices);
    assert!(!end.watching.app.spinning(), "the list turns for no search");
    end.watching.close().await;
}

/// Bluetooth that is there again while the device is waited for ends the reason: the daemon looks
/// for the device from then on, and the wait goes on as one does.
#[tokio::test]
async fn a_wait_takes_back_that_bluetooth_is_missing() {
    let daemon = daemon_with_a_computer().await;
    daemon.without_bluetooth(Some("no adapter"));
    let opener = opener_on(&daemon, config_with_fake());
    let mut watching = started(&opener).await;
    assert!(!wait_over(&mut watching).await, "it is not there");
    assert!(matches!(
        watching.app.session.holding,
        Some(Holding::Waiting { why: Some(_), .. })
    ));
    daemon.unfound(true);
    daemon.without_bluetooth(None);
    assert!(!wait_over(&mut watching).await, "it is not there yet");
    assert!(matches!(
        watching.app.session.holding,
        Some(Holding::Waiting { why: None, .. })
    ));
    assert!(watching.app.spinning(), "the search is on again");
    watching.close().await;
}

/// A volume or an EQ is enough to begin on the computer, each without the other; an EQ that says
/// why it cannot be used is not.
#[tokio::test]
async fn a_volume_or_an_eq_makes_the_computer_worth_showing() {
    let whole = computer("So What");
    let volume = whole.volume.clone();
    let eq = whole.eq.clone();
    let refused = eq.clone().map(|eq| svolder_host::eq::EqView {
        unavailable: Some("computer controls unavailable: no PipeWire".into()),
        ..eq
    });
    for (volume, eq, shown) in [
        (volume.clone(), None, true),
        (None, eq, true),
        (volume, refused.clone(), true),
        (None, refused, false),
    ] {
        let daemon = stub_daemon().await;
        daemon.empty();
        let said = format!("volume {}, eq {}", volume.is_some(), eq.is_some());
        daemon.hosts(HostView {
            volume,
            eq,
            ..whole.clone()
        });
        let watching = started(&opener_on(&daemon, scratch_config())).await;
        assert_eq!(watching.app.on_computer(), shown, "{said}");
        let screen = match shown {
            true => Screen::Device,
            false => Screen::Devices,
        };
        assert_eq!(watching.app.screen, screen, "{said}");
        watching.close().await;
    }
}

/// `r` with no device open looks for one again, and with none to be had the computer goes on being
/// shown where it was, its feed opened afresh. `[tui] host_audio` switched off and on in Settings
/// asks the daemon for the host's view and for nothing of a device.
#[tokio::test]
async fn with_no_device_open_a_refresh_and_the_host_setting_keep_the_computer() {
    let daemon = daemon_with_a_computer().await;
    daemon.empty();
    let opener = opener_on(&daemon, scratch_config());
    let watching = started(&opener).await;
    on_the_computer(&watching, &daemon).await;
    let reads = || {
        daemon
            .requests()
            .iter()
            .filter(|cmd| *cmd == "state")
            .count()
    };
    let (before, (keys, input)) = (reads(), keyed());
    let asked = &daemon;
    let (end, frames) = loop_over(&opener, watching, Box::pin(input), |frames| async move {
        let press = |code: char| keys.unbounded_send(key(code)).expect("the loop reads keys");
        press('r');
        until("the feed was opened again", || {
            asked.host_asked().len() == 2
        })
        .await;
        assert_eq!(reads(), before + 1, "one open");
        for code in ['s', '4', ' '] {
            press(code);
        }
        until("the feed was opened without the host", || {
            asked.host_asked() == [true, true, false]
        })
        .await;
        asked.hosts(computer("Blue in Green"));
        press(' ');
        until("the feed was opened with the host again", || {
            asked.host_asked() == [true, true, false, true]
        })
        .await;
        assert_eq!(reads(), before + 1, "a device was read");
        let esc = crossterm::event::KeyEvent::from(crossterm::event::KeyCode::Esc);
        keys.unbounded_send(Ok(Event::Key(esc)))
            .expect("the loop reads keys");
        press('v');
        shown(&frames, "Blue in Green").await;
        press('c');
        quit(&keys);
    })
    .await;
    assert_eq!(end.watching.app.screen, Screen::Device);
    assert!(end.watching.app.on_computer(), "left the computer");
    assert!(!any_frame(&frames, "┤ Devices ├"));
    assert!(!any_frame(&frames, NO_SNAPSHOT));
    end.watching.close().await;
}

/// Several devices and no default is a question only the user can answer: the start opens the
/// Devices list on the DAC's side, usable computer or not.
#[tokio::test]
async fn several_devices_and_no_default_still_open_the_list() {
    let daemon = daemon_with_a_computer().await;
    daemon.undecided();
    let opener = opener_on(&daemon, config_with_both());
    let watching = started(&opener).await;
    assert_eq!(watching.app.screen, Screen::Devices);
    assert_eq!(watching.app.side, Side::Dac);
    assert!(matches!(
        watching.app.session.holding,
        Some(Holding::Nothing { why: Some(_) })
    ));
    assert_eq!(watching.app.devices.rows.len(), 2);
    watching.close().await;

    // One of them named with `-d` is no question: it is waited for.
    daemon.unfound(true);
    let mut named = opener_on(&daemon, opener.path.clone());
    named.globals.device = Some(CANONICAL.into());
    let watching = started(&named).await;
    assert!(watching.app.on_computer(), "not on the computer's side");
    assert_eq!(watching.app.session.device_name, CANONICAL);
    watching.close().await;
}

/// Reading the configuration file again keeps the row of a device only the daemon knows, after the
/// file's own, and lets go of one the file named until now.
#[tokio::test]
async fn a_reread_file_keeps_the_rows_only_the_daemon_knows() {
    let config = config_with_fake();
    let daemon = daemon_with_a_computer().await;
    daemon.unfound(true);
    let watching = started(&opener_on(&daemon, config.clone())).await;
    let mut app = watching.app;
    let named = |app: &App| -> Vec<String> {
        let rows = app.devices.rows.iter();
        rows.map(|row| row.name.clone()).collect()
    };
    assert_eq!(named(&app), [CANONICAL, OTHER]);
    assert!(relisted(&config, &mut app).is_ok());
    assert_eq!(named(&app), [CANONICAL, OTHER]);
    // What the Devices screen asks the daemon for while it shows: its own list of the devices.
    let held = |name: &str, unit: &str| svolder_ipc::ConfiguredDevice {
        unit: unit.into(),
        name: name.into(),
        profile: None,
        passphrase: svolder_ipc::PassphraseKind::Auto,
        default: false,
        connected: false,
        not_connected_since_ms: None,
    };
    let view = [
        held(CANONICAL, "0102030405060708"),
        held(OTHER, "0807060504030201"),
    ];
    crate::tui::run::devices::apply_view(&mut app, &view);
    assert_eq!(named(&app), [CANONICAL, OTHER]);
    assert!(relisted(&config, &mut app).is_ok());
    assert_eq!(named(&app), [CANONICAL, OTHER]);
    Config::remove_device(&config, CANONICAL).expect("the scratch config lets go of it");
    assert!(relisted(&config, &mut app).is_ok());
    assert_eq!(named(&app), [OTHER]);
}

/// How a computer comes to have nothing to offer a start.
#[derive(Debug, Clone, Copy)]
enum NoComputer {
    /// `[tui] host_audio` is off.
    Off,
    /// The daemon says its host is not available.
    Unavailable,
    /// The host has a track, and no volume and no EQ to control.
    Bare,
    /// The daemon is from before the host's view: it refuses the request and its feed has none.
    NoView,
}

/// Without a computer that can be used every start is what it was: a device that is waited for
/// has the device screen, one that answers from its last readings stays open, and a start with
/// no device has the Devices screen, each on the DAC's side.
#[tokio::test]
async fn no_usable_computer_keeps_todays_screens() {
    for case in [
        NoComputer::Off,
        NoComputer::Unavailable,
        NoComputer::Bare,
        NoComputer::NoView,
    ] {
        let daemon = stub_daemon().await;
        match case {
            NoComputer::Off => daemon.hosts(computer("So What")),
            NoComputer::Unavailable => daemon.hosts(HostView::default()),
            NoComputer::Bare => daemon.hosts(HostView {
                volume: None,
                eq: None,
                ..computer("So What")
            }),
            NoComputer::NoView => {}
        }
        let started_with = |config: PathBuf| {
            let mut opener = opener_on(&daemon, config);
            opener.tui.host_audio = !matches!(case, NoComputer::Off);
            opener
        };
        daemon.canonical_waits(12);
        let away = started(&started_with(config_with_fake())).await;
        assert_eq!(away.app.session.holding, None, "{case:?}");
        assert_eq!(away.app.screen, Screen::Device, "{case:?}");
        assert_eq!(away.app.side, Side::Dac, "{case:?}");
        assert!(!away.app.readings.values.is_empty(), "{case:?}");
        away.close().await;
        daemon.canonical_comes_back();

        daemon.unfound(true);
        let waited = started(&started_with(config_with_fake())).await;
        assert!(
            matches!(
                waited.app.session.holding,
                Some(Holding::Waiting { why: None, .. })
            ),
            "{case:?}"
        );
        assert_eq!(waited.app.screen, Screen::Device, "{case:?}");
        assert_eq!(waited.app.side, Side::Dac, "{case:?}");
        waited.close().await;

        daemon.empty();
        let none = started(&started_with(scratch_config())).await;
        assert!(
            matches!(none.app.session.holding, Some(Holding::Nothing { .. })),
            "{case:?}"
        );
        assert_eq!(none.app.screen, Screen::Devices, "{case:?}");
        assert_eq!(none.app.side, Side::Dac, "{case:?}");
        none.close().await;
    }
}

/// A daemon can hold a device this session's configuration file does not list (the file is
/// another user's, or was moved): the start opens it as the daemon does, and it is shown as the
/// device it is, never as a computer used on its own. While that device is away it is waited for
/// under the daemon's name for it.
#[tokio::test]
async fn a_daemon_holding_a_device_the_file_does_not_list_opens_it() {
    let daemon = daemon_with_a_computer().await;
    daemon.holds_one();
    let config = scratch_config();
    Config::set_computer_only(&config, true).expect("the scratch config takes the key");
    let opener = opener_on(&daemon, config);
    let watching = started(&opener).await;
    assert_eq!(watching.app.session.holding, None);
    assert_eq!(watching.app.side, Side::Dac);
    assert!(!watching.app.readings.values.is_empty(), "not open");
    watching.close().await;

    daemon.unfound(true);
    let watching = started(&opener).await;
    assert_eq!(watching.app.screen, Screen::Device);
    assert!(watching.app.on_computer(), "not on the computer's side");
    assert!(matches!(
        watching.app.session.holding,
        Some(Holding::Waiting { .. })
    ));
    assert_eq!(watching.app.session.device_name, CANONICAL);
    let named: Vec<_> = watching
        .app
        .devices
        .rows
        .iter()
        .map(|row| (row.name.as_str(), row.connected))
        .collect();
    assert_eq!(named, [(CANONICAL, Some(false))]);
    let (end, frames) = track_then_devices(&opener, watching, "disconnected").await;
    assert!(!any_frame(&frames, "Using this computer only"));
    assert!(!any_frame(&frames, "no devices configured"));
    end.watching.close().await;
}

/// A daemon the start has just brought up says it has no computer until it has reached the bus:
/// the start gives it a moment and then lands on the computer all the same.
#[tokio::test]
async fn a_daemon_that_has_just_started_is_given_a_moment_to_find_the_computer() {
    for waited in [true, false] {
        let daemon = stub_daemon().await;
        daemon.hosts(HostView::default());
        let config = match waited {
            true => {
                daemon.unfound(true);
                config_with_fake()
            }
            false => {
                daemon.empty();
                scratch_config()
            }
        };
        let opener = opener_on(&daemon, config);
        let (watching, ()) = tokio::join!(started(&opener), async {
            until("the view was asked for", || daemon.host_snapshots() > 0).await;
            daemon.hosts(computer("So What"));
        });
        on_the_computer(&watching, &daemon).await;
        watching.close().await;
    }
}

/// The daemon restarting under the computer's side leaves the side and the screen as they were
/// and opens the host's feed on the new daemon: what that one says is drawn, at once and as it
/// changes. The same with a device waited for and with none, and with a daemon that has not found
/// the computer yet when it answers.
#[tokio::test]
async fn a_daemon_restart_keeps_the_computer_and_its_feed() {
    for (waited, ready) in [(true, true), (false, true), (true, false), (false, false)] {
        let daemon = daemon_with_a_computer().await;
        let config = match waited {
            true => {
                daemon.unfound(true);
                config_with_fake()
            }
            false => {
                daemon.empty();
                scratch_config()
            }
        };
        let opener = opener_on(&daemon, config).waiting_for_the_daemon(Duration::from_secs(60));
        let watching = started(&opener).await;
        on_the_computer(&watching, &daemon).await;
        let socket = daemon.socket.clone();
        let (keys, input) = keyed();
        let restarting = |frames: Frames| async move {
            keys.unbounded_send(key('v')).expect("the loop reads keys");
            shown(&frames, "So What").await;
            daemon.stop().await;
            let back = crate::test_support::stub_daemon::stub_daemon_at(socket).await;
            match waited {
                true => back.unfound(true),
                false => back.empty(),
            }
            back.hosts(match ready {
                true => computer("Blue in Green"),
                false => HostView::default(),
            });
            until("the feed was opened again", || {
                !back.host_asked().is_empty()
            })
            .await;
            if ready {
                shown(&frames, "Blue in Green").await;
            }
            back.publish(svolder_ipc::Event::Host(computer("All Blues")));
            shown(&frames, "All Blues").await;
            quit(&keys);
            back
        };
        let mut back = None;
        let kept = &mut back;
        let (end, frames) = loop_over(&opener, watching, Box::pin(input), |frames| async move {
            *kept = Some(restarting(frames).await);
        })
        .await;
        let app = &end.watching.app;
        assert!(app.on_computer(), "waited {waited}: left the computer");
        assert_eq!(app.screen, Screen::Visualizer, "waited {waited}");
        assert!(end.watching.feed_open, "waited {waited}: no feed");
        assert_eq!(
            matches!(app.session.holding, Some(Holding::Waiting { .. })),
            waited
        );
        assert!(!any_frame(&frames, "Not opened"), "waited {waited}");
        assert!(any_frame(&frames, RECONNECTED), "waited {waited}");
        assert!(!any_frame(&frames, GONE), "waited {waited}");
        end.watching.close().await;
        back.expect("the daemon came back").stop().await;
    }
}

/// A feed that names no device carries what every device of the daemon says. With no device open
/// nothing of it is taken: no reading, no link that came up, and no frame shows one.
#[tokio::test]
async fn readings_of_a_device_that_is_not_open_are_not_drawn() {
    let daemon = daemon_with_a_computer().await;
    daemon.empty();
    let opener = opener_on(&daemon, scratch_config());
    let watching = started(&opener).await;
    on_the_computer(&watching, &daemon).await;
    let asked = daemon.requests().len();
    let (keys, input) = keyed();
    let said = &daemon;
    let (end, frames) = loop_over(&opener, watching, Box::pin(input), |frames| async move {
        keys.unbounded_send(key('v')).expect("the loop reads keys");
        shown(&frames, "So What").await;
        said.publish(svolder_ipc::Event::Status {
            device: OTHER.into(),
            reading: mute("a reading of another device"),
        });
        said.publish(svolder_ipc::Event::Connection {
            device: OTHER.into(),
            connected: true,
        });
        said.publish(svolder_ipc::Event::Recalled {
            device: OTHER.into(),
            name: "another's preset".into(),
        });
        // Read after them on the same feed, so its frame comes once they were taken in.
        said.publish(svolder_ipc::Event::Host(computer("Freddie Freeloader")));
        shown(&frames, "Freddie Freeloader").await;
        keys.unbounded_send(key('d')).expect("the loop reads keys");
        shown(&frames, "┌ Devices").await;
        quit(&keys);
    })
    .await;
    let app = &end.watching.app;
    assert!(app.readings.values.is_empty(), "a reading was taken");
    assert!(!app.session.connected, "a link was taken");
    assert_eq!(app.presets.loaded_preset, None);
    assert!(!any_frame(&frames, "a reading of another device"));
    assert!(!any_frame(&frames, "another's preset"));
    assert!(
        !daemon.requests()[asked..].iter().any(|cmd| cmd == "state"),
        "a device was read"
    );
    end.watching.close().await;
}

/// The start of someone whose DAC is connected asks the daemon exactly what it always did, and
/// opens on the DAC's side.
#[tokio::test]
async fn an_owners_start_makes_no_extra_request() {
    let daemon = daemon_with_a_computer().await;
    let opener = opener_on(&daemon, config_with_fake());
    let watching = started(&opener).await;
    assert_eq!(watching.app.session.holding, None);
    assert_eq!(watching.app.screen, Screen::Device);
    assert_eq!(watching.app.side, Side::Dac);
    // The daemon's version is asked for on a task of its own, so it can land anywhere among them.
    let mut asked = daemon.requests();
    asked.retain(|cmd| cmd != "version");
    assert_eq!(
        asked,
        [
            "state",
            "devices",
            "state",
            "subscribe",
            "history",
            "readings",
            "host"
        ]
    );
    watching.close().await;
}

/// A device the user picks from the list with none open is shown on its own side, whichever side
/// the start or the user had the screens on: the volume keys are for the device just asked for.
/// The same once a device has opened by itself behind the computer's side a start had picked. A
/// side the user flipped to over a device that is open is theirs, and stays through a switch.
#[tokio::test]
async fn a_device_picked_from_the_list_is_shown_on_its_own_side() {
    let daemon = daemon_with_a_computer().await;
    daemon.canonical_waits(12);
    let config = config_with_both();
    Config::set_default_device(&config, Some(CANONICAL)).expect("the scratch config takes it");
    let opener = opener_on(&daemon, config);
    let mut watching = started(&opener).await;
    on_the_computer(&watching, &daemon).await;
    watching.app.flip_side();
    watching.app.flip_side();
    assert!(watching.app.on_computer(), "not flipped back");
    let switched = switch_device(&opener, &mut watching, OTHER, &look(), &mut ()).await;
    assert_eq!(switched, Switched::Opened);
    assert_eq!(watching.app.session.holding, None);
    assert_eq!(watching.app.screen, Screen::Device);
    assert_eq!(
        watching.app.side,
        Side::Dac,
        "picked, and the computer shown"
    );
    assert_eq!(watching.app.session.came_up, None, "it was asked for");

    // Still the user's own flip, over a device that is open.
    daemon.canonical_comes_back();
    watching.app.flip_side();
    assert!(watching.app.on_computer(), "not flipped");
    switch_device(&opener, &mut watching, CANONICAL, &look(), &mut ()).await;
    assert_eq!(watching.app.session.holding, None);
    assert!(watching.app.on_computer(), "the user's own side was left");
    watching.close().await;

    daemon.canonical_waits(12);
    let mut watching = started(&opener).await;
    daemon.canonical_comes_back();
    switch(&opener, &mut watching, None, &look(), &mut ()).await;
    assert_eq!(watching.app.session.holding, None, "it opened by itself");
    assert!(watching.app.on_computer(), "no side is flipped for it");
    switch_device(&opener, &mut watching, OTHER, &look(), &mut ()).await;
    assert_eq!(
        watching.app.side,
        Side::Dac,
        "picked, and the computer shown"
    );
    watching.close().await;
}

/// A device added with `n` over a computer used on its own is shown on its own side too.
#[tokio::test]
async fn a_device_added_over_the_computer_is_shown_on_its_own_side() {
    use crate::wizard::fake::{self, FakeEffects};

    let daemon = daemon_with_a_computer().await;
    daemon.empty();
    let config = scratch_config();
    let mut watching = started(&opener_on(&daemon, config.clone())).await;
    on_the_computer(&watching, &daemon).await;
    let (_backend, gate) = Backend::fake(SHORT_DEADLINE).await;
    let opener = Opener::new(
        globals(false),
        TuiConfig::default(),
        config.clone(),
        fake_open(Log::default(), gate, &[]),
    );
    let adds = Adds {
        effects: FakeEffects::healthy()
            .with_scan(vec![fake::seen_product(
                "0A0B0C0D0E0F1011",
                "Bifrost 3",
                -50,
            )])
            .writing_into(config),
    };
    let (recorder, _frames) = Recorder::new(80, 24);
    let mut terminal = Terminal::new(recorder).expect("a test terminal opens");
    let mut enters = Box::pin(futures::stream::iter(0..8).then(|_| async {
        tokio::time::sleep(Duration::from_millis(10)).await;
        let enter = crossterm::event::KeyCode::Enter;
        Ok(Event::Key(crossterm::event::KeyEvent::from(enter)))
    }));
    let added = add_device(
        &adds,
        &opener,
        &mut watching,
        &mut terminal,
        &mut enters,
        &mut look(),
    )
    .await;
    assert!(matches!(added, Added::Carried), "the walk ended the run");
    assert_eq!(watching.app.session.holding, None);
    assert_eq!(watching.app.session.device_name, "Bifrost 3");
    assert_eq!(watching.app.screen, Screen::Device);
    assert_eq!(
        watching.app.side,
        Side::Dac,
        "added, and the computer shown"
    );
    watching.close().await;
}

/// Host audio turned off in Settings with no device open, then a refresh, which lands with no
/// feed, then on again: the feed is opened with the host on it, once, and the computer comes back.
#[tokio::test]
async fn host_audio_off_then_a_refresh_then_on_brings_the_computer_back() {
    let daemon = daemon_with_a_computer().await;
    daemon.empty();
    let opener = opener_on(&daemon, scratch_config());
    let watching = started(&opener).await;
    on_the_computer(&watching, &daemon).await;
    let (keys, input) = keyed();
    let asked = &daemon;
    let (end, _) = loop_over(&opener, watching, Box::pin(input), |frames| async move {
        let press = |code: char| keys.unbounded_send(key(code)).expect("the loop reads keys");
        let esc = || {
            let esc = crossterm::event::KeyEvent::from(crossterm::event::KeyCode::Esc);
            keys.unbounded_send(Ok(Event::Key(esc)))
                .expect("the loop reads keys");
        };
        let opens = || {
            let requests = asked.requests();
            requests.iter().filter(|cmd| *cmd == "state").count()
        };
        for code in ['s', '4', ' '] {
            press(code);
        }
        until("the feed was opened without the host", || {
            asked.host_asked() == [true, false]
        })
        .await;
        esc();
        let before = opens();
        press('r');
        until("a device was looked for", || opens() > before).await;
        shown(&frames, "┌ Devices").await;
        asked.hosts(computer("Blue in Green"));
        for code in ['s', '4', ' '] {
            press(code);
        }
        until("the feed was opened with the host again", || {
            asked.host_asked() == [true, false, true]
        })
        .await;
        esc();
        press('v');
        shown(&frames, "Blue in Green").await;
        quit(&keys);
    })
    .await;
    assert!(end.watching.app.on_computer(), "the computer is not back");
    assert_eq!(daemon.host_asked(), [true, false, true], "asked for again");
    end.watching.close().await;
}

/// A start with host audio off has no computer to show. Turned on in Settings, the feed is opened
/// and the computer is what the screens show, the failure of having no device being none any more.
#[tokio::test]
async fn host_audio_turned_on_after_a_start_without_it_shows_the_computer() {
    let daemon = daemon_with_a_computer().await;
    daemon.empty();
    let mut opener = opener_on(&daemon, scratch_config());
    opener.tui.host_audio = false;
    let mut watching = started(&opener).await;
    assert_eq!(watching.app.screen, Screen::Devices);
    assert!(daemon.host_asked().is_empty(), "the host was asked for");
    match_host_feed(&mut watching).await;
    assert!(daemon.host_asked().is_empty(), "the host was asked for");

    watching.app.tui.host_audio = true;
    match_host_feed(&mut watching).await;
    assert!(watching.feed_open, "no feed was opened");
    let answer = fetched(&mut watching.host_refresh).await;
    let answer = answer.expect("the daemon answers");
    take_fetched(&mut watching.app, answer, Instant::now());
    until("the feed carries the host", || {
        daemon.host_asked() == [true]
    })
    .await;
    assert!(watching.app.on_computer(), "not on the computer's side");
    assert_eq!(
        watching.app.session.holding,
        Some(Holding::Nothing { why: None })
    );
    assert_eq!(watching.app.screen, Screen::Devices, "the screen moved");
    assert!(!watching.app.spinning(), "nothing is looked for");

    // The setting is the session's from then on, whatever the TUI started with.
    watching.app.show(Screen::Visualizer);
    let watching = taken(Intent::Refresh, &opener, watching, &mut look()).await;
    assert_eq!(watching.app.screen, Screen::Visualizer, "the screen moved");
    assert!(watching.app.on_computer(), "a refresh left the computer");
    watching.close().await;
}

/// Host audio turned on leaves the DAC's side where a start would, with several devices to pick
/// from, and where the user went to it.
#[tokio::test]
async fn host_audio_turned_on_leaves_a_side_that_is_the_users() {
    let turned_on = async |watching: &mut Watching| {
        watching.app.tui.host_audio = true;
        match_host_feed(watching).await;
        let answer = fetched(&mut watching.host_refresh).await;
        let answer = answer.expect("the daemon answers");
        take_fetched(&mut watching.app, answer, Instant::now());
        assert!(watching.app.computer_offered(), "the view was not taken");
    };
    let daemon = daemon_with_a_computer().await;
    daemon.undecided();
    let mut opener = opener_on(&daemon, config_with_both());
    opener.tui.host_audio = false;
    let mut watching = started(&opener).await;
    turned_on(&mut watching).await;
    assert_eq!(watching.app.side, Side::Dac, "there is a device to pick");
    watching.close().await;

    let daemon = daemon_with_a_computer().await;
    daemon.unfound(true);
    let mut watching = started(&opener_on(&daemon, config_with_fake())).await;
    on_the_computer(&watching, &daemon).await;
    watching.app.flip_side();
    watching.app.tui.host_audio = false;
    match_host_feed(&mut watching).await;
    turned_on(&mut watching).await;
    assert_eq!(watching.app.side, Side::Dac, "the user went to it");
    watching.close().await;
}

/// A daemon that will not take the subscription is asked once for each time host audio is turned
/// on, not at every turn of the loop.
#[tokio::test]
async fn a_feed_that_cannot_be_opened_is_not_asked_for_at_every_turn() {
    let daemon = daemon_with_a_computer().await;
    daemon.empty();
    let mut opener = opener_on(&daemon, scratch_config());
    opener.tui.host_audio = false;
    let mut watching = started(&opener).await;
    let socket = daemon.socket.clone();
    daemon.stop().await;
    watching.app.tui.host_audio = true;
    match_host_feed(&mut watching).await;
    assert!(!watching.feed_open);
    let daemon = stub_daemon_at(socket).await;
    match_host_feed(&mut watching).await;
    assert!(!watching.feed_open, "tried again with nothing turned on");
    watching.app.tui.host_audio = false;
    match_host_feed(&mut watching).await;
    watching.app.tui.host_audio = true;
    match_host_feed(&mut watching).await;
    assert!(watching.feed_open, "turned on again, and not tried");
    watching.close().await;
    daemon.stop().await;
}

/// `r` after a start that found no computer to use is a start again: with the computer there by
/// now it is what shows, and having no device is no failure any more.
#[tokio::test]
async fn a_refresh_after_a_start_without_the_computer_lands_as_a_start() {
    let daemon = stub_daemon().await;
    daemon.empty();
    daemon.hosts(HostView::default());
    let opener = opener_on(&daemon, scratch_config());
    let watching = started(&opener).await;
    assert_eq!(watching.app.screen, Screen::Devices);
    assert!(matches!(
        watching.app.session.holding,
        Some(Holding::Nothing { why: Some(_) })
    ));
    let watching = taken(Intent::Refresh, &opener, watching, &mut look()).await;
    assert_eq!(watching.app.screen, Screen::Devices, "no computer yet");
    assert_eq!(watching.app.side, Side::Dac, "no computer yet");

    daemon.hosts(computer("So What"));
    let watching = taken(Intent::Refresh, &opener, watching, &mut look()).await;
    assert!(watching.app.on_computer(), "not on the computer's side");
    assert_eq!(watching.app.screen, Screen::Device);
    assert_eq!(
        watching.app.session.holding,
        Some(Holding::Nothing { why: None })
    );
    watching.close().await;
}

/// `r` with no device open that finds a connected one is a start with it: the device screen, on
/// the device's side, which came up by itself for whatever is typed next.
#[tokio::test]
async fn a_refresh_that_finds_a_device_opens_it_on_its_own_side() {
    let daemon = daemon_with_a_computer().await;
    daemon.empty();
    let opener = opener_on(&daemon, scratch_config());
    let watching = started(&opener).await;
    on_the_computer(&watching, &daemon).await;
    let socket = daemon.socket.clone();
    daemon.stop().await;
    let daemon = stub_daemon_at(socket).await;
    daemon.hosts(computer("So What"));
    let watching = taken(Intent::Refresh, &opener, watching, &mut look()).await;
    assert_eq!(watching.app.session.holding, None);
    assert_eq!(watching.app.screen, Screen::Device);
    assert_eq!(watching.app.side, Side::Dac);
    assert_eq!(watching.app.session.came_up, Some(CameUp::Undrawn));
    watching.close().await;
    daemon.stop().await;
}

/// A computer the daemon only finds after the start, told on the feed that is open, makes having
/// no device no failure any more. It moves neither the side nor the screen by itself.
#[tokio::test]
async fn a_computer_found_after_the_start_takes_the_failure_away() {
    let daemon = stub_daemon().await;
    daemon.empty();
    daemon.hosts(HostView::default());
    for (config, kept) in [(scratch_config(), false), (config_with_fake(), true)] {
        let mut watching = started(&opener_on(&daemon, config)).await;
        assert!(watching.feed_open, "nothing would tell of it");
        let found = Update::Host(Box::new(computer("So What")));
        watching.app.apply(found, Instant::now());
        assert_eq!(watching.app.screen, Screen::Devices);
        assert_eq!(watching.app.side, Side::Dac);
        let Some(Holding::Nothing { why }) = &watching.app.session.holding else {
            panic!("a device was opened");
        };
        assert_eq!(why.is_some(), kept, "{why:?}");
        watching.close().await;
    }
}

/// The computer that turns up with a daemon's restart flips nothing by itself, but having no
/// device is no failure to tell any more. A side the user went to stays theirs through `r`.
#[tokio::test]
async fn only_a_refresh_lands_as_a_start_and_only_with_no_side_picked() {
    let daemon = stub_daemon().await;
    daemon.empty();
    daemon.hosts(HostView::default());
    let opener = opener_on(&daemon, scratch_config());
    let watching = started(&opener).await;
    daemon.hosts(computer("So What"));
    let socket = daemon.socket.clone();
    let flow = daemon_back(true, socket, &opener, watching, &look(), &mut ()).await;
    let Flow::Continue(watching) = flow else {
        panic!("the restart ended the loop");
    };
    assert_eq!(watching.app.side, Side::Dac, "the side changed by itself");
    assert_eq!(watching.app.screen, Screen::Devices);
    assert_eq!(
        watching.app.session.holding,
        Some(Holding::Nothing { why: None }),
        "a failure told of a computer that can be used"
    );
    watching.close().await;

    let opener = opener_on(&daemon, config_with_fake());
    let mut watching = started(&opener).await;
    assert!(watching.app.on_computer(), "not on the computer's side");
    watching.app.flip_side();
    assert_eq!(watching.app.side, Side::Dac);
    let watching = taken(Intent::Refresh, &opener, watching, &mut look()).await;
    assert_eq!(watching.app.side, Side::Dac, "the user's own side was left");
    watching.close().await;
}

/// The device a start waits for is the one the daemon would have opened, whatever this session's
/// file says: a file naming a device the daemon does not hold leaves its only one, and with
/// several the daemon's own default, away while another is connected.
#[tokio::test]
async fn the_device_waited_for_is_the_daemons_own_choice() {
    let named = |name: &str| {
        let config = scratch_config();
        Config::add_device(
            &config,
            &svolder_ipc::DeviceConfig {
                name: name.into(),
                udid: "0A0B0C0D0E0F1011".into(),
                profile: None,
                passphrase: "auto".into(),
                inputs: std::collections::BTreeMap::new(),
            },
        )
        .expect("the scratch config takes a device");
        config
    };
    let only = daemon_with_a_computer().await;
    only.holds_one();
    only.unfound(true);
    let several = daemon_with_a_computer().await;
    several.unfound(true);
    let its_own = config_with_both();
    Config::set_default_device(&its_own, Some(CANONICAL)).expect("the scratch config takes it");
    several.applies_device_ops_to(&its_own);
    for (case, daemon, config) in [
        ("one, the file names another", &only, named("My DAC")),
        ("several, the file names none", &several, scratch_config()),
        ("several, the file names another", &several, named("My DAC")),
    ] {
        let watching = started(&opener_on(daemon, config)).await;
        assert!(
            matches!(
                watching.app.session.holding,
                Some(Holding::Waiting { why: None, .. })
            ),
            "{case}: {:?}",
            watching.app.session.holding
        );
        assert_eq!(watching.app.session.device_name, CANONICAL, "{case}");
        assert!(watching.app.on_computer(), "{case}");
        assert_eq!(watching.app.screen, Screen::Device, "{case}");
        watching.close().await;
    }

    // A device asked for by name is that one or none.
    let mut asked = opener_on(&only, scratch_config());
    asked.globals.device = Some("My DAC".into());
    let watching = started(&asked).await;
    assert!(matches!(
        watching.app.session.holding,
        Some(Holding::Nothing { why: Some(_) })
    ));
    watching.close().await;
}

/// With no device open a daemon that stays away leaves no readings on the screen, so the notice
/// does not speak of any.
#[tokio::test]
async fn a_daemon_that_stopped_with_no_device_open_is_said_without_readings() {
    let daemon = daemon_with_a_computer().await;
    daemon.empty();
    let opener = opener_on(&daemon, scratch_config());
    let mut watching = started(&opener).await;
    watching.feed_open = false;
    watching.gone(true);
    let told = &watching.app.toast().expect("a notice").text;
    assert!(told.contains("The svolder daemon stopped."), "{told}");
    assert!(!told.contains("readings"), "{told}");
    watching.close().await;
}

/// The daemon's answer adds a row for a device the list lacks, after the others, and takes the
/// place of the row of one it has, however the two spell its name.
#[tokio::test]
async fn a_device_the_list_lacks_gets_a_row_from_the_daemons_answer() {
    let daemon = daemon_with_a_computer().await;
    daemon.empty();
    let mut watching = started(&opener_on(&daemon, scratch_config())).await;
    let app = &mut watching.app;
    app.devices.rows = vec![DeviceRow::for_test("Fake")];
    let heard = |name: &str, connected: bool| DeviceRow {
        connected: Some(connected),
        ..DeviceRow::for_test(name)
    };
    take_rows(app, &[heard(CANONICAL, false), heard(OTHER, true)]);
    let listed: Vec<_> = app
        .devices
        .rows
        .iter()
        .map(|row| (row.name.as_str(), row.connected))
        .collect();
    assert_eq!(listed, [(CANONICAL, Some(false)), (OTHER, Some(true))]);
    watching.close().await;
}

/// A refresh that opens no device and leaves the computer showing says why in a notice, as the
/// Devices screen that would is not up. Having no device at all is nothing to say.
#[tokio::test]
async fn a_refresh_that_fails_behind_the_computer_is_told_in_a_notice() {
    let daemon = daemon_with_a_computer().await;
    daemon.empty();
    for (config, told) in [(config_with_fake(), true), (scratch_config(), false)] {
        let opener = opener_on(&daemon, config);
        let watching = started(&opener).await;
        assert!(watching.app.on_computer(), "not on the computer's side");
        assert!(watching.app.toast().is_none(), "told before the refresh");
        let watching = taken(Intent::Refresh, &opener, watching, &mut look()).await;
        assert!(watching.app.on_computer(), "left the computer");
        assert_eq!(watching.app.screen, Screen::Device);
        let toast = watching.app.toast().map(|toast| toast.text.clone());
        match told {
            true => assert!(
                toast
                    .as_deref()
                    .is_some_and(|said| said.contains("serves no device")),
                "{toast:?}"
            ),
            false => assert_eq!(toast, None),
        }
        watching.close().await;
    }
}

/// A device that did not come back leaves what the daemon says of the computer standing while its
/// feed is open, and takes it away with the feed.
#[tokio::test]
async fn a_device_that_is_gone_leaves_the_computer_while_the_feed_is_open() {
    let daemon = daemon_with_a_computer().await;
    daemon.empty();
    let mut watching = started(&opener_on(&daemon, scratch_config())).await;
    watching.gone(false);
    assert!(watching.app.host.daemon_owns(), "the daemon still speaks");
    assert!(watching.app.on_computer(), "left the computer");
    watching.feed_open = false;
    watching.gone(false);
    assert!(
        !watching.app.host.daemon_owns(),
        "no feed, no daemon's word"
    );
    watching.close().await;
}

/// With no device open the screen is the computer's controls, and what their keys ask reaches the
/// daemon: the volume, the mute, a button of the player and the EQ.
#[tokio::test]
async fn with_no_device_open_the_computers_keys_reach_the_daemon() {
    let daemon = daemon_with_a_computer().await;
    daemon.unfound(true);
    let opener = opener_on(&daemon, config_with_fake());
    let watching = started(&opener).await;
    let (keys, input) = keyed();
    let asked = &daemon;
    let (end, _) = loop_over(
        &opener,
        watching,
        Box::pin(input),
        |frames: Frames| async move {
            let send = |code| keys.unbounded_send(key(code)).expect("the loop reads keys");
            shown(&frames, "not found, still looking").await;
            shown(&frames, "Tone control").await;
            send('+');
            until("the volume", || !asked.host_volume_ops().is_empty()).await;
            send('m');
            until("the mute", || asked.host_volume_ops().len() > 1).await;
            let code = crossterm::event::KeyEvent::from(crossterm::event::KeyCode::Tab);
            keys.unbounded_send(Ok(crossterm::event::Event::Key(code)))
                .expect("the loop reads keys");
            let code = crossterm::event::KeyEvent::from(crossterm::event::KeyCode::Right);
            keys.unbounded_send(Ok(crossterm::event::Event::Key(code)))
                .expect("the loop reads keys");
            until("the EQ", || !asked.host_eq_ops().is_empty()).await;
            quit(&keys);
        },
    )
    .await;
    end.watching.close().await;
}

/// What is said of a waited device that turned up behind the computer's side.
const HERE: &str = "fake is here: C shows it";

/// A start waiting for [`CANONICAL`] on the computer's side.
async fn waiting_on_the_computer() -> (StubServer, Opener<Stubbed>, Watching) {
    let daemon = daemon_with_a_computer().await;
    daemon.unfound(true);
    let opener = opener_on(&daemon, config_with_fake());
    let watching = started(&opener).await;
    on_the_computer(&watching, &daemon).await;
    (daemon, opener, watching)
}

/// Press each of `codes`.
fn press(keys: &futures::channel::mpsc::UnboundedSender<io::Result<Event>>, codes: &[KeyCode]) {
    for &code in codes {
        keys.unbounded_send(Ok(Event::Key(code.into())))
            .expect("the loop reads keys");
    }
}

/// Whether anything was asked to be written to a device of `daemon`.
fn wrote(daemon: &StubServer) -> bool {
    daemon.requests().iter().any(|cmd| cmd.starts_with("set"))
}

/// Which of the computer's rows the Controls pane is on: its volume is on the device's own Volume
/// row where the device has one.
fn computers_row(app: &App) -> Option<HostRow> {
    match (app.selected_control(), app.volume()) {
        (Some(control), Some(volume)) => (control.id == volume.id).then_some(HostRow::Volume),
        _ => app.host_row(),
    }
}

/// Hand the loop `opened`, what the open of the waited DAC came to, with `typed` waiting to be
/// read.
async fn arrived(
    opener: &Opener<Stubbed>,
    watching: Watching,
    opened: Result<Watching, Failure>,
    typed: Vec<io::Result<Event>>,
    look: &mut Look,
) -> Watching {
    let events: BoxStream<'static, io::Result<Event>> =
        Box::pin(stream::iter(typed).chain(stream::pending()));
    let (recorder, _) = Recorder::new(80, 24);
    let mut terminal = Terminal::new(recorder).expect("a test terminal opens");
    let mut mouse = SpyMouse::default();
    let mut title = title();
    let mut seams = Seams {
        opener,
        terminal: &mut terminal,
        events,
        mouse: &mut mouse,
        title: &mut title,
    };
    let mut turns = Turns::new(Duration::from_millis(100));
    match on_arrival("fake", opened, &mut seams, watching, look, &mut turns).await {
        Ok(watching) => watching,
        Err(_) => panic!("the loop ended"),
    }
}

/// `app` drawn on a terminal of `size`, as text.
fn screen_of(app: &App, size: (u16, u16)) -> String {
    let mut terminal = Terminal::new(ratatui::backend::TestBackend::new(size.0, size.1))
        .expect("a test terminal opens");
    let mut hits = HitMap::default();
    terminal
        .draw(|frame| {
            render::draw(frame, app, &Theme::new(false), &mut hits);
        })
        .expect("the frame draws");
    let cells = terminal.backend().buffer().content();
    let row = |row: &[ratatui::buffer::Cell]| row.iter().map(|cell| cell.symbol()).collect();
    let rows: Vec<String> = cells.chunks(usize::from(size.0)).map(row).collect();
    rows.join("\n")
}

/// With no key or click since the screens appeared, the DAC that is found opens on its own side of
/// the device screen, and nothing is said of it.
#[tokio::test]
async fn an_untouched_screen_goes_to_the_dac() {
    let (daemon, opener, watching) = waiting_on_the_computer().await;
    let (keys, input) = keyed();
    let found = &daemon;
    let (end, frames) = loop_over(&opener, watching, Box::pin(input), |frames| async move {
        found.finds_it();
        shown(&frames, "Input").await;
        quit(&keys);
    })
    .await;
    let app = &end.watching.app;
    assert_eq!((app.side, app.screen), (Side::Dac, Screen::Device));
    assert!(app.session.holding.is_none());
    assert!(!any_frame(&frames, "is here"));
    end.watching.close().await;
}

/// A screen the user has touched stays on the computer's side, on the row it was on; a toast says
/// the DAC is here, and `C` shows its own controls.
#[tokio::test]
async fn a_touched_screen_stays_on_the_computer() {
    for flips in [false, true] {
        let (daemon, opener, watching) = waiting_on_the_computer().await;
        let (keys, input) = keyed();
        let found = &daemon;
        let (end, _) = loop_over(&opener, watching, Box::pin(input), |frames| async move {
            // The Volume row, then the transport under it.
            press(&keys, &[KeyCode::Down]);
            shown(&frames, "▶ Transport").await;
            found.finds_it();
            shown(&frames, HERE).await;
            if flips {
                press(&keys, &[KeyCode::Char('C')]);
            }
            quit(&keys);
        })
        .await;
        let app = &end.watching.app;
        assert!(app.session.holding.is_none());
        assert_eq!(app.screen, Screen::Device);
        assert_eq!(app.toast().is_some(), !flips, "{:?}", app.toast());
        match flips {
            true => assert_eq!(app.side, Side::Dac, "C did not flip"),
            false => {
                assert_eq!(app.side, Side::Computer);
                assert_eq!(app.host_row(), Some(HostRow::Transport), "another row");
            }
        }
        end.watching.close().await;
    }
}

/// The Volume row and the switch over it are on the device's own Volume row once its rows are
/// drawn: the keys stay on them.
#[tokio::test]
async fn the_volume_row_and_the_switch_keep_the_keys() {
    for on_switch in [false, true] {
        let (daemon, opener, watching) = waiting_on_the_computer().await;
        let (keys, input) = keyed();
        let found = &daemon;
        let (end, _) = loop_over(&opener, watching, Box::pin(input), |frames| async move {
            press(&keys, &[KeyCode::Down, KeyCode::Up]);
            shown(&frames, "▶ Volume").await;
            if on_switch {
                press(&keys, &[KeyCode::Up]);
            }
            found.finds_it();
            shown(&frames, HERE).await;
            quit(&keys);
        })
        .await;
        let app = &end.watching.app;
        assert_eq!(app.cursor.on_target(), on_switch);
        assert_eq!(
            app.selected_control().map(|control| control.id),
            app.volume().map(|volume| volume.id)
        );
        end.watching.close().await;
    }
}

/// The same from every other screen: it stays, and `C` shows the DAC's own controls and takes the
/// toast away. The EQ screen has a side of the DAC's own, so it stays then too.
#[tokio::test]
async fn a_touched_screen_stays_on_whichever_screen_it_is() {
    for (code, screen, text) in [
        ('e', Screen::Tone, "1000"),
        ('v', Screen::Visualizer, "So What"),
        ('t', Screen::Telemetry, "┌ Telemetry"),
        ('d', Screen::Devices, "┌ Devices"),
    ] {
        for flips in [false, true] {
            let (daemon, opener, watching) = waiting_on_the_computer().await;
            let (keys, input) = keyed();
            let found = &daemon;
            let (end, frames) =
                loop_over(&opener, watching, Box::pin(input), |frames| async move {
                    press(&keys, &[KeyCode::Char(code)]);
                    shown(&frames, text).await;
                    found.finds_it();
                    shown(&frames, HERE).await;
                    if flips {
                        press(&keys, &[KeyCode::Char('C')]);
                    }
                    quit(&keys);
                })
                .await;
            let app = &end.watching.app;
            assert!(app.session.holding.is_none());
            let shows = match (flips, screen) {
                (true, Screen::Tone) => (Side::Dac, Screen::Tone, "Loudness"),
                (true, _) => (Side::Dac, Screen::Device, "Input"),
                (false, _) => (Side::Computer, screen, HERE),
            };
            assert_eq!((app.side, app.screen), (shows.0, shows.1), "{code} {flips}");
            let last = frames.last().expect("a frame");
            assert!(last.contains(shows.2), "{code} {flips}: {last}");
            assert_eq!(last.contains("is here"), !flips, "{code}: {last}");
            end.watching.close().await;
        }
    }
}

/// With a device that was open from the start `C` has nothing to show on the screens that have no
/// side of their own, on either side.
#[tokio::test]
async fn an_open_device_leaves_the_key_to_the_screens_with_a_side() {
    let daemon = daemon_with_a_computer().await;
    let opener = opener_on(&daemon, config_with_fake());
    let mut watching = started(&opener).await;
    for side in [Side::Dac, Side::Computer] {
        for screen in [Screen::Visualizer, Screen::Telemetry, Screen::Devices] {
            watching.app.side = side;
            watching.app.show(screen);
            watching.app.key(KeyCode::Char('C').into());
            assert_eq!((watching.app.side, watching.app.screen), (side, screen));
        }
    }
    watching.close().await;
}

/// A computer with a volume and no EQ keeps its side as well when the DAC opens behind it: `+` and
/// `m` go on being its own, until `C` goes to the DAC.
#[tokio::test]
async fn a_touched_screen_stays_on_a_computer_with_a_volume_alone() {
    let daemon = stub_daemon().await;
    daemon.hosts(HostView {
        eq: None,
        ..computer("So What")
    });
    daemon.unfound(true);
    daemon.reads_level(plain_vo("10", 20));
    let opener = opener_on(&daemon, config_with_fake());
    let watching = started(&opener).await;
    on_the_computer(&watching, &daemon).await;
    let (keys, input) = keyed();
    let found = &daemon;
    let (end, frames) = loop_over(&opener, watching, Box::pin(input), |frames| async move {
        press(&keys, &[KeyCode::Char('+')]);
        until("the computer's volume moved", || {
            found.host_volume_ops() == ["volume 43"]
        })
        .await;
        found.finds_it();
        shown(&frames, HERE).await;
        press(&keys, &[KeyCode::Char('+'), KeyCode::Char('m')]);
        until("the computer heard both keys", || {
            wrote(found) || found.host_volume_ops().len() == 3
        })
        .await;
        press(&keys, &[KeyCode::Char('C')]);
        quit(&keys);
    })
    .await;
    assert!(!wrote(&daemon), "a write to the DAC");
    assert_eq!(end.watching.app.side, Side::Dac, "C did not flip");
    let last = frames.last().expect("a frame");
    assert!(last.contains("Input"), "{last}");
    end.watching.close().await;
}

/// What the keys were on is what they are on once the DAC is open behind it: the point and the
/// stage on the EQ screen, the Tone pane beside the controls, the rows left on for another screen.
#[tokio::test]
async fn the_place_the_keys_were_on_stays() {
    /// How a case is set up, and what is asked of it afterwards.
    type Case = (&'static str, fn(&mut App), fn(&mut App) -> bool);
    let cases: [Case; 5] = [
        (
            "the second point on the EQ screen",
            |app| {
                app.show(Screen::Tone);
                app.focus_point(1);
            },
            |app| app.screen == Screen::Tone && app.tone.row == ToneRow::Point(1),
        ),
        (
            "another stage on the EQ screen",
            |app| {
                app.show(Screen::Tone);
                app.tone.row = ToneRow::Strip(Stage::Loudness);
            },
            |app| app.tone.row == ToneRow::Strip(Stage::Loudness),
        ),
        (
            "the second point in the Tone pane beside the controls",
            |app| {
                app.pane = Pane::Tone;
                app.focus_point(1);
            },
            |app| {
                (app.screen, app.pane) == (Screen::Device, Pane::Tone)
                    && app.tone.row == ToneRow::Point(1)
            },
        ),
        (
            "the Visualizer, gone to from the Transport row",
            |app| {
                app.set_selected(1);
                app.key(KeyCode::Char('v').into());
            },
            |app| {
                app.key(KeyCode::Char('c').into());
                computers_row(app) == Some(HostRow::Transport)
            },
        ),
        (
            "the second row of the Devices list, left for the controls",
            |app| {
                app.show(Screen::Devices);
                app.set_selected(1);
                app.show(Screen::Device);
            },
            |app| {
                app.show(Screen::Devices);
                app.selected() == 1
            },
        ),
    ];
    for (what, goes, stayed) in cases {
        let daemon = stub_daemon().await;
        let mut eq = computer_eq_with_loudness(false, (50.0, 100.0), Some(35.0), 13.7);
        eq.points = computer_eq(false, &[("PK", 100.0, 0.0, 1.0), ("PK", 1000.0, 0.0, 1.0)]).points;
        daemon.hosts(HostView {
            eq: Some(*eq),
            ..computer("So What")
        });
        daemon.unfound(true);
        let opener = opener_on(&daemon, config_with_fake());
        let mut watching = started(&opener).await;
        daemon.unfound(false);
        let opened = opener.reopen(None, Some(&watching.app)).await;
        // While the DAC was being opened.
        goes(&mut watching.app);
        watching.app.session.touched = true;
        let mut watching = arrived(&opener, watching, opened, Vec::new(), &mut look()).await;
        let app = &mut watching.app;
        assert!(app.session.holding.is_none(), "{what}: not opened");
        assert!(app.on_computer(), "{what}: left the computer");
        assert!(
            stayed(app),
            "{what}: row {:?}, {:?}",
            app.cursor,
            app.tone.row
        );
        watching.close().await;
    }
}

/// A split between the panes moved a moment before the DAC opens is saved and stays.
#[tokio::test]
async fn a_split_moved_as_the_dac_opens_stays() {
    for touched in [true, false] {
        let (daemon, opener, mut watching) = waiting_on_the_computer().await;
        daemon.unfound(false);
        let opened = opener.reopen(None, Some(&watching.app)).await;
        watching.app.tui.device_split = 0.6;
        watching.app.pointer.split_due = Some(Instant::now() + Duration::from_secs(60));
        watching.app.session.touched = touched;
        let mut look = look();
        let mut watching = arrived(&opener, watching, opened, Vec::new(), &mut look).await;
        assert!(watching.app.session.holding.is_none());
        let kept = watching.app.tui.device_split;
        assert!((kept - 0.6).abs() < 1e-9, "touched {touched}: {kept}");
        look.save_split_owed(&mut watching.app);
        look.settle(&mut watching).await;
        let saved = Config::load_from(look.path()).expect("the file loads");
        let saved = saved.tui.device_split;
        assert!(
            (saved - 0.6).abs() < 1e-9,
            "touched {touched}: saved {saved}"
        );
        watching.close().await;
    }
}

/// Keys typed as the DAC's side comes up by itself were meant for the screen before it: typed
/// before its first frame, however late that is, or right after it, none reaches the DAC. A while
/// later they are the DAC's.
#[tokio::test]
async fn a_key_typed_as_the_dacs_side_comes_up_never_reaches_it() {
    let (daemon, opener, watching) = waiting_on_the_computer().await;
    daemon.unfound(false);
    daemon.reads_level(plain_vo("10", 20));
    let opened = opener.reopen(None, Some(&watching.app)).await;
    let watching = arrived(&opener, watching, opened, Vec::new(), &mut look()).await;
    assert_eq!(watching.app.side, Side::Dac);
    tokio::time::sleep(Duration::from_secs(1)).await;
    let (keys, input) = keyed();
    press(&keys, &[KeyCode::Char('+')]);
    let found = &daemon;
    let (end, _) = loop_over(&opener, watching, Box::pin(input), |frames| async move {
        shown(&frames, "Input").await;
        press(&keys, &[KeyCode::Char('+'), KeyCode::Char('m')]);
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert!(!wrote(found), "written: {:?}", found.sets());
        tokio::time::sleep(Duration::from_secs(1)).await;
        press(&keys, &[KeyCode::Char('+')]);
        until("the DAC's volume moved", || wrote(found)).await;
        quit(&keys);
    })
    .await;
    assert_eq!(daemon.sets(), ["up"]);
    end.watching.close().await;
}

/// The time keys and clicks are kept off the DAC begins with its side's first frame and again with
/// every one of them, so one held goes on being kept off; a key that only shows something, a
/// pointer that moves and a box open over the screen are left alone.
#[tokio::test]
async fn a_held_key_does_not_run_on_into_the_dac() {
    use crossterm::event::{MouseButton, MouseEventKind};
    let keeps_off = |app: &mut App, event: io::Result<Event>, now| {
        arrival::keeps_off(app, &event.expect("an event"), now)
    };
    let plus = || key('+');
    let (daemon, opener, mut watching) = waiting_on_the_computer().await;
    let start = Instant::now();
    let after = |ms: u64| start + Duration::from_millis(ms);
    let app = &mut watching.app;
    assert!(!keeps_off(app, plus(), start), "the computer's own key");

    daemon.unfound(false);
    let opened = opener.reopen(None, Some(app)).await;
    let mut watching = arrived(&opener, watching, opened, Vec::new(), &mut look()).await;
    let app = &mut watching.app;
    assert!(keeps_off(app, plus(), after(60_000)), "before a frame");
    arrival::drawn(app, start);
    arrival::drawn(app, after(400));
    // Two thirds of a second to the first repeat, then a repeat every 30 ms.
    let held = [0, 660].into_iter().chain((690..3000).step_by(30));
    for at in held {
        assert!(keeps_off(app, plus(), after(at)), "at {at} ms");
    }
    let last = 2970;
    let down = mouse_at(MouseEventKind::Down(MouseButton::Left), 20, 5);
    assert!(keeps_off(app, down, after(last)), "a click");
    let wheel = mouse_at(MouseEventKind::ScrollUp, 20, 5);
    assert!(keeps_off(app, wheel, after(last)), "the wheel");
    for left_alone in [
        key('C'),
        key('e'),
        key('q'),
        mouse_at(MouseEventKind::Moved, 20, 5),
        mouse_at(MouseEventKind::Up(MouseButton::Left), 20, 5),
        Ok(Event::Resize(80, 24)),
    ] {
        assert!(!keeps_off(app, left_alone, after(last)));
    }
    app.overlays.help_open = true;
    assert!(!keeps_off(app, key('x'), after(last)), "a box's key");
    app.overlays.help_open = false;
    assert!(keeps_off(app, plus(), after(last + 700)), "too soon");
    assert!(!keeps_off(app, plus(), after(last + 1500)), "kept for good");
    assert!(!keeps_off(app, plus(), after(last + 1501)), "kept again");

    app.session.came_up = Some(CameUp::Since(start));
    app.flip_side();
    assert!(!keeps_off(app, plus(), start), "the computer's again");
    watching.close().await;
}

/// A DAC that is there and does not open is tried again without a word: the reason is told once,
/// the header sends to the Devices screen, which has it, and it is told again when its words
/// change. One that goes away is looked for again.
#[tokio::test]
async fn a_dac_that_does_not_open_is_told_of_once() {
    let (daemon, opener, mut watching) = waiting_on_the_computer().await;
    daemon.unfound(false);
    let mut look = look();
    let mut told = Vec::new();
    for why in ["no answer", "no answer", "no answer", "refused", "refused"] {
        daemon.refuses_state(Some(svolder_ipc::Response::error(1, why)));
        assert!(wait_over(&mut watching).await, "not listed as connected");
        assert_eq!(watching.app.spinning(), told.is_empty(), "{why}");
        let opened = opener.reopen(None, Some(&watching.app)).await;
        watching = arrived(&opener, watching, opened, Vec::new(), &mut look).await;
        told.extend(watching.app.toast().map(|toast| toast.text.clone()));
        watching.app.dismiss_toast();
        let shown = screen_of(&watching.app, SIZE);
        let words = "This computer · fake: not opened, d says why";
        assert!(shown.contains(words), "{shown}");
        assert!(!watching.app.spinning(), "a search that is not made");
    }
    assert_eq!(told, ["no answer", "refused"]);
    watching.app.show(Screen::Devices);
    let shown = screen_of(&watching.app, SIZE);
    assert!(shown.contains("Not opened"), "{shown}");
    assert!(shown.contains("refused"), "{shown}");
    watching.app.show(Screen::Device);
    watching.app.flip_side();
    let shown = screen_of(&watching.app, SIZE);
    assert!(shown.contains("fake not opened"), "{shown}");
    watching.app.flip_side();

    daemon.canonical_waits(12);
    assert!(!wait_over(&mut watching).await, "it is away");
    let shown = screen_of(&watching.app, SIZE);
    assert!(shown.contains("fake: not found, still looking"), "{shown}");
    assert!(watching.app.spinning(), "the search is on again");
    watching.close().await;
}

/// `r` on the computer's side that finds the DAC opens it behind the screen as a DAC that turns up
/// by itself is: the row stays and a toast says it is here. The same where no device was waited for
/// and the user had gone to the computer's side.
#[tokio::test]
async fn a_refresh_that_finds_the_dac_keeps_the_place() {
    for waits in [true, false] {
        for (at, row) in [HostRow::Volume, HostRow::Transport]
            .into_iter()
            .enumerate()
        {
            let daemon = daemon_with_a_computer().await;
            match waits {
                true => daemon.unfound(true),
                false => daemon.empty(),
            }
            let opener = opener_on(&daemon, config_with_fake());
            let mut watching = started(&opener).await;
            on_the_computer(&watching, &daemon).await;
            watching.app.side_picked = true;
            watching.app.set_selected(at);
            let socket = daemon.socket.clone();
            daemon.stop().await;
            let daemon = stub_daemon_at(socket).await;
            daemon.hosts(computer("So What"));
            let mut watching = taken(Intent::Refresh, &opener, watching, &mut look()).await;
            let app = &watching.app;
            assert!(app.session.holding.is_none(), "waits {waits}: not opened");
            assert_eq!(app.side, Side::Computer, "waits {waits}");
            assert_eq!(computers_row(app), Some(row), "waits {waits}");
            let toast = app.toast().map(|toast| toast.text.as_str());
            assert_eq!(toast, Some(HERE), "waits {waits}");
            // Opened once more, as a daemon's restart does, it still has not been shown.
            switch(&opener, &mut watching, None, &look(), &mut ()).await;
            watching.app.show(Screen::Visualizer);
            watching.app.key(KeyCode::Char('C').into());
            let shown = (watching.app.side, watching.app.screen);
            assert_eq!(shown, (Side::Dac, Screen::Device), "waits {waits}");
            watching.close().await;
            daemon.stop().await;
        }
    }
}

/// A wait that goes on after `r`, or after the daemon restarted, leaves the keys on their row too.
#[tokio::test]
async fn a_wait_that_goes_on_keeps_the_place() {
    let (daemon, opener, mut watching) = waiting_on_the_computer().await;
    watching.app.set_selected(1);
    let watching = taken(Intent::Refresh, &opener, watching, &mut look()).await;
    assert!(matches!(
        watching.app.session.holding,
        Some(Holding::Waiting { .. })
    ));
    assert_eq!(computers_row(&watching.app), Some(HostRow::Transport));
    watching.close().await;
    drop(daemon);
}

/// A click and a turn of the wheel touch the screen as a key does; the pointer moving, a button
/// let go and a resize do not.
#[tokio::test]
async fn a_click_touches_the_screen_and_a_moving_pointer_does_not() {
    use crossterm::event::{MouseButton, MouseEventKind};
    let moves = [
        mouse_at(MouseEventKind::Moved, 1, 1),
        mouse_at(MouseEventKind::Up(MouseButton::Left), 1, 1),
        Ok(Event::Resize(80, 24)),
    ];
    let clicks = [mouse_at(MouseEventKind::Down(MouseButton::Left), 79, 23)];
    let wheel = [mouse_at(MouseEventKind::ScrollDown, 79, 23)];
    for (events, side) in [
        (Vec::from(moves), Side::Dac),
        (Vec::from(clicks), Side::Computer),
        (Vec::from(wheel), Side::Computer),
    ] {
        let (daemon, opener, mut watching) = waiting_on_the_computer().await;
        watching.app.mouse = true;
        let (keys, input) = keyed();
        let found = &daemon;
        let (end, _) = loop_over(&opener, watching, Box::pin(input), |frames| async move {
            for event in events {
                keys.unbounded_send(event).expect("the loop reads events");
            }
            found.finds_it();
            match side {
                Side::Dac => shown(&frames, "Input").await,
                Side::Computer => shown(&frames, HERE).await,
            }
            quit(&keys);
        })
        .await;
        assert_eq!(end.watching.app.side, side);
        end.watching.close().await;
    }
}

/// The key that ends the intro is read by the intro: the screen it ends on is untouched.
#[tokio::test]
async fn the_intro_key_does_not_count_as_a_touch() {
    let daemon = daemon_with_a_computer().await;
    daemon.unfound(true);
    let opener = opener_on(&daemon, config_with_fake());
    let (keys, input) = keyed();
    let mut input: BoxStream<'static, io::Result<Event>> = Box::pin(input);
    press(&keys, &[KeyCode::Esc]);
    let (recorder, _) = Recorder::new(80, 24);
    let mut terminal = Terminal::new(recorder).expect("a test terminal opens");
    let mut plan = crate::tui::decoration::intro::IntroPlan::fade(true);
    // The open answers once the key has ended the intro.
    let mut opening = Box::pin(async {
        tokio::time::sleep(Duration::from_millis(200)).await;
        opener.reopen(None, None).await
    });
    let (opened, gave_up, _) = crate::tui::start::intro_then_open(
        &mut terminal,
        &mut input,
        &Theme::new(false),
        &mut plan,
        &mut opening,
        None,
        |_| None,
    )
    .await;
    assert!(
        opened.is_none() && !gave_up,
        "the key did not end the intro"
    );
    let opened = opening.await;
    let mut watching = crate::tui::start::landed(&opener, None, opened).await;
    watching.reach_host_as(false, true);
    let found = &daemon;
    let (end, _) = loop_over(&opener, watching, input, |frames| async move {
        found.finds_it();
        shown(&frames, "Input").await;
        quit(&keys);
    })
    .await;
    assert_eq!(end.watching.app.side, Side::Dac);
    end.watching.close().await;
}

/// A box that is open when the DAC is found, or opened while it is being opened, is left alone:
/// the device opens once it is closed.
#[tokio::test]
async fn an_open_box_is_not_interrupted() {
    for during in [false, true] {
        let (daemon, opener, watching) = waiting_on_the_computer().await;
        daemon.delays_state(Duration::from_millis(500));
        let (keys, input) = keyed();
        let found = &daemon;
        let (end, _) = loop_over(&opener, watching, Box::pin(input), |frames| async move {
            let reads = states(found);
            if !during {
                press(&keys, &[KeyCode::Char('?')]);
            }
            found.finds_it();
            if during {
                until("the open was begun", || states(found) > reads).await;
                press(&keys, &[KeyCode::Char('?')]);
            }
            tokio::time::sleep(Duration::from_millis(1500)).await;
            assert!(!any_frame(&drawn(&frames), "is here"), "during {during}");
            press(&keys, &[KeyCode::Esc]);
            shown(&frames, HERE).await;
            quit(&keys);
        })
        .await;
        assert!(end.watching.app.session.holding.is_none());
        end.watching.close().await;
    }
}

/// How many `state` reads `daemon` has been sent.
fn states(daemon: &StubServer) -> usize {
    let requests = daemon.requests();
    requests.iter().filter(|cmd| *cmd == "state").count()
}

/// Volume keys pressed while the DAC that was found is still being opened move the computer's
/// volume, each of them, and nothing is written to the DAC.
#[tokio::test]
async fn a_volume_key_during_the_open_never_reaches_the_dac() {
    let (daemon, opener, watching) = waiting_on_the_computer().await;
    daemon.delays_state(Duration::from_secs(2));
    let (keys, input) = keyed();
    let found = &daemon;
    let (end, _) = loop_over(&opener, watching, Box::pin(input), |frames| async move {
        let reads = states(found);
        found.finds_it();
        until("the open was begun", || states(found) > reads).await;
        press(&keys, &[KeyCode::Char('+'); 5]);
        until("the computer's volume moved", || {
            found
                .host_volume_ops()
                .last()
                .is_some_and(|op| op == "volume 47")
        })
        .await;
        shown(&frames, HERE).await;
        quit(&keys);
    })
    .await;
    assert_eq!(end.watching.app.side, Side::Computer);
    assert!(daemon.sets().is_empty(), "a write to the DAC");
    assert!(
        !daemon.requests().iter().any(|cmd| cmd.starts_with("set")),
        "a write to the DAC"
    );
    end.watching.close().await;
}

/// A DAC that is away again by the time its open answers is not shown from old readings: the wait
/// goes on, on the computer's side.
#[tokio::test]
async fn a_dac_gone_again_during_the_open_goes_on_being_waited_for() {
    let (daemon, opener, watching) = waiting_on_the_computer().await;
    daemon.delays_state(Duration::from_millis(300));
    let (keys, input) = keyed();
    let found = &daemon;
    let (end, frames) = loop_over(&opener, watching, Box::pin(input), |_| async move {
        let reads = states(found);
        found.finds_it();
        until("the open was begun", || states(found) > reads).await;
        found.canonical_waits(12);
        tokio::time::sleep(Duration::from_millis(1000)).await;
        quit(&keys);
    })
    .await;
    let app = &end.watching.app;
    assert!(matches!(app.session.holding, Some(Holding::Waiting { .. })));
    assert!(app.on_computer());
    assert!(!any_frame(&frames, "is here"));
    end.watching.close().await;
}

/// A link lost during the session flips no side, on the DAC's side and on the computer's.
#[tokio::test]
async fn a_dac_lost_during_the_session_changes_nothing_by_itself() {
    for side in [Side::Dac, Side::Computer] {
        let daemon = daemon_with_a_computer().await;
        let opener = opener_on(&daemon, config_with_fake());
        let mut watching = started(&opener).await;
        watching.app.side = side;
        let (keys, input) = keyed();
        let said = &daemon;
        let (end, _) = loop_over(&opener, watching, Box::pin(input), |frames| async move {
            shown(&frames, "● connected").await;
            said.publish(svolder_ipc::Event::Connection {
                device: CANONICAL.into(),
                connected: false,
            });
            shown(&frames, "disconnected").await;
            quit(&keys);
        })
        .await;
        let app = &end.watching.app;
        assert_eq!((app.side, app.screen), (side, Screen::Device));
        assert!(app.session.holding.is_none());
        end.watching.close().await;
    }
}

/// A daemon that comes back with the waited DAC connected follows the same rule: an untouched
/// screen goes to it, and a key typed as it comes up does not reach it; a touched one stays, on
/// the row it was on, and says the DAC is here.
#[tokio::test]
async fn a_dac_found_by_a_daemon_restart_follows_the_same_rule() {
    for row in [None, Some(HostRow::Volume), Some(HostRow::Transport)] {
        let (daemon, opener, watching) = waiting_on_the_computer().await;
        let opener = opener.waiting_for_the_daemon(Duration::from_secs(60));
        let socket = daemon.socket.clone();
        let (keys, input) = keyed();
        let restarting = |frames: Frames| async move {
            match row {
                None => {}
                Some(HostRow::Volume) => press(&keys, &[KeyCode::Down, KeyCode::Up]),
                Some(HostRow::Transport) => press(&keys, &[KeyCode::Down]),
            }
            daemon.stop().await;
            let back = stub_daemon_at(socket).await;
            back.hosts(computer("Blue in Green"));
            back.reads_level(plain_vo("10", 20));
            match row {
                Some(_) => {
                    shown(&frames, HERE).await;
                    press(&keys, &[KeyCode::Right]);
                }
                None => {
                    shown(&frames, "Input").await;
                    press(&keys, &[KeyCode::Char('+')]);
                }
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
            assert!(!wrote(&back), "row {row:?}: a write to the DAC");
            quit(&keys);
            back
        };
        let mut back = None;
        let kept = &mut back;
        let (end, _) = loop_over(&opener, watching, Box::pin(input), |frames| async move {
            *kept = Some(restarting(frames).await);
        })
        .await;
        let app = &end.watching.app;
        let side = match row {
            Some(_) => Side::Computer,
            None => Side::Dac,
        };
        assert_eq!(app.side, side, "row {row:?}");
        if row.is_some() {
            assert_eq!(computers_row(app), row);
        }
        assert!(app.session.holding.is_none());
        end.watching.close().await;
        back.expect("the daemon came back").stop().await;
    }
}

/// A key already waiting when the open answers was pressed on the computer's side, and is carried
/// out there, before the side could flip: it moves the computer's volume, and the screen it
/// touched stays.
#[tokio::test]
async fn a_key_waiting_when_the_dac_answers_is_the_computers() {
    for (typed, side) in [(true, Side::Computer), (false, Side::Dac)] {
        let (daemon, opener, watching) = waiting_on_the_computer().await;
        daemon.unfound(false);
        let opened = opener.reopen(None, Some(&watching.app)).await;
        let waiting = typed.then(|| key('+')).into_iter().collect();
        let watching = arrived(&opener, watching, opened, waiting, &mut look()).await;
        assert_eq!(watching.app.side, side, "typed {typed}");
        assert!(watching.app.session.holding.is_none());
        if typed {
            until("the computer's volume moved", || {
                daemon.host_volume_ops() == ["volume 43"]
            })
            .await;
            assert!(daemon.sets().is_empty(), "a write to the DAC");
        }
        watching.close().await;
    }
}

/// The DAC open from the start with the computer's side shown, over a daemon that can restart.
async fn a_dac_behind_the_computer() -> (StubServer, Opener<Stubbed>, Watching) {
    let daemon = daemon_with_a_computer().await;
    let opener =
        opener_on(&daemon, config_with_fake()).waiting_for_the_daemon(Duration::from_secs(60));
    let mut watching = started(&opener).await;
    assert!(watching.app.session.holding.is_none(), "the DAC is open");
    watching.app.flip_side();
    assert!(watching.app.on_computer());
    (daemon, opener, watching)
}

/// Where the DAC's rows have the computer's volume, which its own Volume row shows.
fn volume_row(app: &App) -> usize {
    let volume = app.volume().map(|volume| volume.id);
    app.rows()
        .iter()
        .position(|row| Some(row.control.id) == volume)
        .expect("the DAC has a volume")
}

/// Restart `daemon` on its socket: the new one has the DAC only when `found`, and says `view` of its
/// computer, nothing at all with `None`.
async fn restarted(daemon: StubServer, found: bool, view: Option<HostView>) -> StubServer {
    let socket = daemon.socket.clone();
    daemon.stop().await;
    let back = stub_daemon_at(socket).await;
    back.unfound(!found);
    back.reads_level(plain_vo("10", 20));
    if let Some(view) = view {
        back.hosts(view);
    }
    back
}

/// A daemon that restarts with the DAC open behind the computer's side and does not find it leaves
/// the computer shown alone, with nobody asking for it. A key held across the restart changes no
/// volume, and once let go the keys are on the computer's row they were on; from a row of the
/// DAC's own, which is gone, they are on the switch and not on the volume. The same with a daemon
/// that has not found the computer yet when it answers, or says nothing of one before it has.
#[tokio::test]
async fn a_restart_into_a_wait_never_puts_the_keys_on_the_volume() {
    let nothing_read = HostView {
        available: true,
        ..HostView::default()
    };
    let views = [
        ("there", Some(computer("Blue in Green"))),
        ("not found yet", Some(HostView::default())),
        ("not read yet", Some(nothing_read)),
        ("not told of", None),
    ];
    for (ready, view) in views {
        for was in [None, Some(HostRow::Volume), Some(HostRow::Transport)] {
            let view = view.clone();
            let (daemon, opener, mut watching) = a_dac_behind_the_computer().await;
            let app = &mut watching.app;
            app.set_selected(match was {
                None => 0,
                Some(HostRow::Volume) => volume_row(app),
                Some(HostRow::Transport) => app.controls_len() - 1,
            });
            assert_eq!(computers_row(app), was, "the row the case is about");
            let (keys, input) = keyed();
            let holding = |frames: Frames| async move {
                let back = restarted(daemon, false, view).await;
                let held = |count: usize| {
                    let keys = &keys;
                    async move {
                        for _ in 0..count {
                            press(keys, &[KeyCode::Right]);
                            tokio::time::sleep(Duration::from_millis(30)).await;
                        }
                    }
                };
                while !any_frame(&drawn(&frames), "not found, still looking")
                    && !any_frame(&drawn(&frames), "not found yet")
                {
                    held(1).await;
                }
                held(10).await;
                back.publish(svolder_ipc::Event::Host(computer("All Blues")));
                held(30).await;
                let ops = back.host_volume_ops();
                assert!(ops.is_empty(), "{ready}, {was:?}: held: {ops:?}");
                tokio::time::sleep(Duration::from_secs(1)).await;
                press(&keys, &[KeyCode::Right]);
                tokio::time::sleep(Duration::from_millis(200)).await;
                let ops = back.host_volume_ops();
                match was {
                    Some(HostRow::Volume) => assert_eq!(ops, ["volume 43"], "{ready}"),
                    _ => assert!(ops.is_empty(), "{ready}, {was:?}: {ops:?}"),
                }
                quit(&keys);
                back
            };
            let mut back = None;
            let kept = &mut back;
            let (end, _) = loop_over(&opener, watching, Box::pin(input), |frames| async move {
                *kept = Some(holding(frames).await);
            })
            .await;
            let app = &end.watching.app;
            assert!(app.computer_alone(), "{ready}, {was:?}");
            assert_eq!(app.screen, Screen::Device);
            match was {
                Some(_) => assert_eq!(computers_row(app), was, "{ready}"),
                None if ready == "there" => assert!(app.switch_focused(), "{:?}", app.cursor),
                None => assert_ne!(
                    (app.switch_focused(), computers_row(app)),
                    (false, Some(HostRow::Volume)),
                    "the volume"
                ),
            }
            end.watching.close().await;
            back.expect("the daemon came back").stop().await;
        }
    }
}

/// The row the controls were left on for another screen is no more the volume after such a restart
/// than the row the keys are on.
#[tokio::test]
async fn a_row_left_for_another_screen_is_not_the_volume_after_a_restart() {
    for (row, wanted) in [(0, HostRow::Transport), (1, HostRow::Volume)] {
        let (daemon, opener, mut watching) = a_dac_behind_the_computer().await;
        let app = &mut watching.app;
        app.set_selected(row * volume_row(app));
        app.show(Screen::Visualizer);
        let back = restarted(daemon, false, Some(computer("Blue in Green"))).await;
        switch(&opener, &mut watching, None, &look(), &mut ()).await;
        let app = &mut watching.app;
        assert!(app.computer_alone());
        assert_eq!(app.screen, Screen::Visualizer);
        app.show(Screen::Device);
        assert_eq!(computers_row(app), Some(wanted));
        watching.close().await;
        back.stop().await;
    }
}

/// A daemon that restarts and has the DAC again leaves the computer's side and the row, the pane
/// and the point the keys were on as they were, so a key held across it goes on doing what it did.
#[tokio::test]
async fn a_restart_that_finds_the_open_dac_keeps_the_place_on_the_computer() {
    let (daemon, opener, mut watching) = a_dac_behind_the_computer().await;
    let mut daemon = daemon;
    let volume = volume_row(&watching.app);
    for row in [0, 1, volume, watching.app.controls_len() - 1] {
        watching.app.set_selected(row);
        daemon = restarted(daemon, true, Some(computer("Blue in Green"))).await;
        switch(&opener, &mut watching, None, &look(), &mut ()).await;
        let app = &watching.app;
        assert!(app.session.holding.is_none(), "row {row}: not open");
        assert!(app.on_computer(), "row {row}: left the computer");
        assert_eq!((app.pane, app.selected()), (Pane::Controls, row));
    }
    watching.app.pane = Pane::Tone;
    watching.app.focus_point(0);
    daemon = restarted(daemon, true, Some(computer("Blue in Green"))).await;
    switch(&opener, &mut watching, None, &look(), &mut ()).await;
    let app = &watching.app;
    assert_eq!((app.pane, app.tone.row), (Pane::Tone, ToneRow::Point(0)));
    watching.close().await;
    daemon.stop().await;
}

/// With no device open a preset goes on the computer by its name alone: a daemon that knows no
/// such device refuses a request that names one, an empty name included.
#[tokio::test]
async fn a_preset_is_put_on_the_computer_with_no_device_open() {
    for waited in [false, true] {
        let daemon = daemon_with_a_computer().await;
        match waited {
            true => daemon.unfound(true),
            false => daemon.empty(),
        }
        let config = match waited {
            true => config_with_fake(),
            false => scratch_config(),
        };
        let opener = opener_on(&daemon, config);
        let watching = started(&opener).await;
        on_the_computer(&watching, &daemon).await;
        let (keys, input) = keyed();
        let asked = &daemon;
        let (end, frames) = loop_over(&opener, watching, Box::pin(input), |frames| async move {
            shown(&frames, "This computer").await;
            press(&keys, &[KeyCode::Char('p'), KeyCode::Down, KeyCode::Enter]);
            until("the preset", || !asked.host_eq_ops().is_empty()).await;
            tokio::time::sleep(Duration::from_millis(200)).await;
            quit(&keys);
        })
        .await;
        assert!(
            matches!(
                daemon.host_eq_ops().as_slice(),
                [svolder_ipc::HostEqOp::Preset { device: None, .. }]
            ),
            "waited {waited}: {:?}",
            daemon.host_eq_ops()
        );
        assert!(!any_frame(&frames, "no configured device"));
        end.watching.close().await;
    }
}

/// The computer's side goes with nobody asking when the daemon has no computer to tell of any more,
/// and comes back as it has one: a key held for one volume does not run on into the other, whether
/// the daemon says so on its feed or is another one after a restart.
#[tokio::test]
async fn a_key_held_as_the_side_moves_by_itself_reaches_neither_volume() {
    let nothing = || HostView {
        available: true,
        ..HostView::default()
    };
    let (daemon, opener, watching) = a_dac_behind_the_computer().await;
    daemon.reads_level(plain_vo("10", 20));
    let (keys, input) = keyed();
    let told = &daemon;
    let (end, _) = loop_over(&opener, watching, Box::pin(input), |frames| async move {
        let held = async || {
            for _ in 0..20 {
                press(&keys, &[KeyCode::Char('+')]);
                tokio::time::sleep(Duration::from_millis(30)).await;
            }
        };
        shown(&frames, "Transport").await;
        held().await;
        until("the computer's volume moved", || {
            told.host_volume_ops().len() == 20
        })
        .await;
        told.publish(svolder_ipc::Event::Host(nothing()));
        tokio::time::sleep(Duration::from_millis(20)).await;
        held().await;
        assert!(!wrote(told), "written: {:?}", told.sets());
        told.publish(svolder_ipc::Event::Host(computer("So What")));
        tokio::time::sleep(Duration::from_millis(20)).await;
        held().await;
        assert_eq!(told.host_volume_ops().len(), 20, "the computer's volume");
        quit(&keys);
    })
    .await;
    let mut watching = end.watching;
    assert!(watching.app.on_computer());
    let back = restarted(daemon, true, Some(computer("Blue in Green"))).await;
    back.hosts(nothing());
    switch(&opener, &mut watching, None, &look(), &mut ()).await;
    assert!(watching.app.session.holding.is_none() && !watching.app.on_computer());
    assert_eq!(watching.app.session.came_up, Some(CameUp::Undrawn));
    watching.close().await;
    back.stop().await;
}

/// A DAC that turns up behind the computer's side while that is still kept from the keys leaves it
/// so: a key held for the volume before does not run on into this one.
#[tokio::test]
async fn a_dac_that_turns_up_leaves_a_side_that_just_came_up_kept_off() {
    let daemon = daemon_with_a_computer().await;
    daemon.unfound(true);
    let opener = opener_on(&daemon, config_with_fake());
    let mut watching = started(&opener).await;
    daemon.unfound(false);
    let opened = opener.reopen(None, Some(&watching.app)).await;
    watching.app.session.touched = true;
    watching.app.session.came_up = Some(CameUp::Undrawn);
    let watching = arrived(&opener, watching, opened, Vec::new(), &mut look()).await;
    assert!(watching.app.session.holding.is_none() && watching.app.on_computer());
    assert!(watching.app.session.came_up.is_some());
    watching.close().await;
}
