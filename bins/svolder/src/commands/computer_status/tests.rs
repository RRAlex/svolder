// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! `svolder status` with no device configured, against a stub daemon and a fake `pw-dump`.

use svolder_host::eq::{CrossfeedView, EqView, LoudnessView, SpeakersView};
use svolder_host::{Asound, PlayerMatch, PwDump, RouteFacts, route};
use svolder_ipc::CODE_COMPUTER_UNAVAILABLE;
use svolder_ipc::host::{HostView, HostVolume, PlayingView};

use super::*;
use crate::test_support::stub_daemon::stub_daemon;
use crate::test_support::{install_script, temp_dir};

/// One stream playing into the default sink, and an idle Firefox stream.
const ONE_STREAM: &str = "one-stream.json";
/// [`ONE_STREAM`] with a second stream playing.
const TWO_STREAMS: &str = "two-streams.json";
/// How long the cases in which nothing is named listen for a name.
const SHORTLY: Duration = Duration::from_millis(100);
/// What the text says of a stream that no playing track names, which may be silent.
const UNNAMED: &str = "Playing: no title known (a program keeps the output open, maybe in silence)";

fn fixture(name: &str) -> String {
    let path = format!(
        "{}/../../crates/svolder-host/tests/fixtures/pw-dump/{name}",
        env!("CARGO_MANIFEST_DIR")
    );
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"))
}

/// The route of the graph in `name` with the player `identity` followed, none when it is empty.
fn route_in(name: &str, identity: &str) -> RouteFacts {
    route(&fixture(name), None, identity).expect("the fixture is a dump")
}

fn route_of() -> RouteFacts {
    let mut facts = route_in(ONE_STREAM, "");
    facts.player_match = PlayerMatch::Assumed;
    facts
}

fn globals<'a>(transport: &'a str, socket: Option<&'a str>) -> Globals<'a> {
    Globals {
        transport,
        adapter: None,
        socket,
        device: None,
        verbose: false,
    }
}

/// The report of a daemon showing `view`, with a `pw-dump` of its own that would fail.
async fn through_daemon(view: HostView, json: bool) -> Vec<String> {
    through_daemon_beside(view, json, "exit 77").await
}

/// [`through_daemon`] with a `pw-dump` that is the shell line `dump`.
async fn through_daemon_beside(view: HostView, json: bool, dump: &str) -> Vec<String> {
    let daemon = stub_daemon().await;
    daemon.hosts(view);
    let socket = daemon.socket.display().to_string();
    let home = temp_dir("computer-status-daemon");
    let program = home.join("pw-dump");
    install_script(&program, &format!("#!/bin/sh\n{dump}\n"));
    answer(
        &globals("auto", Some(&socket)),
        &Config::default(),
        json,
        Some(PwDump::new(program)),
        &Asound::new(home.join("no-asound")),
        SHORTLY,
    )
    .await
    .expect("read")
}

fn view(eq: EqView, playing: Option<PlayingView>) -> HostView {
    HostView {
        available: true,
        route: Some(route_of()),
        volume: Some(HostVolume {
            pct: 54,
            muted: false,
            sink: "a sink".to_string(),
        }),
        eq: Some(eq),
        playing,
        ..HostView::default()
    }
}

/// The one object `--json` prints.
fn object_of(said: &[String]) -> serde_json::Value {
    assert_eq!(said.len(), 1, "{said:?}");
    serde_json::from_str(&said[0]).expect("one object")
}

fn track(status: &str) -> Option<PlayingView> {
    Some(PlayingView {
        title: "Song\u{1b}[2J".to_string(),
        artist: "Band".to_string(),
        status: status.to_string(),
        ..PlayingView::default()
    })
}

#[tokio::test]
async fn the_text_is_the_output_the_path_what_is_on_and_what_plays() {
    let mut eq = EqView {
        on: true,
        ..EqView::default()
    };
    eq.tube.on = true;
    let said = through_daemon(view(eq, track("playing")), false).await;
    let route = route_of();
    assert_eq!(
        said[0],
        format!("Output: {}, volume 54 %", setup_check(&route).sink)
    );
    let path = computer_line(&route);
    assert_eq!(said[1], format!("Path: {}", path.words_line()));
    assert!(said.contains(&"On: EQ, tube".to_string()), "{said:?}");
    assert_eq!(
        said.last().map(String::as_str),
        Some("Playing: Song[2J — Band"),
        "no control character reaches the terminal"
    );
}

/// Silence is a route no running stream plays into: with no player, with a paused one that has
/// no stream, and with a paused one whose own stream stands idle.
#[tokio::test]
async fn with_nothing_on_and_nothing_playing_it_says_so() {
    let quiet = |player_match| RouteFacts {
        player: None,
        player_match,
        others_mixing: 0,
        ..route_in(ONE_STREAM, "")
    };
    let mut idle = route_in(ONE_STREAM, "Firefox");
    assert_eq!(idle.player_match, PlayerMatch::Name);
    idle.others_mixing = 0;
    for (route, playing) in [
        (quiet(PlayerMatch::NoPlayer), None),
        (quiet(PlayerMatch::NotFound), track("paused")),
        (idle, track("paused")),
    ] {
        let mut view = view(EqView::default(), playing);
        view.route = Some(route);
        let said = through_daemon(view, false).await;
        assert!(said.contains(&"On: all off".to_string()), "{said:?}");
        assert_eq!(said.last().map(String::as_str), Some("Nothing is playing"));
    }
}

/// A stream that runs while no track plays has no title to tell, and is not said to sound: the
/// daemon that was asked heard nobody. `--json` has no track to name.
#[tokio::test]
async fn a_stream_with_no_track_is_called_neither_sound_nor_silence() {
    let lone = route_in(ONE_STREAM, "");
    assert_eq!(lone.player_match, PlayerMatch::NoMpris);
    let several = route_in(TWO_STREAMS, "");
    assert_eq!(
        (&several.player_match, several.others_mixing),
        (&PlayerMatch::NoPlayer, 2)
    );
    let beside_a_paused_tab = route_in(ONE_STREAM, "Firefox");
    assert_eq!(
        (
            &beside_a_paused_tab.player_match,
            beside_a_paused_tab.others_mixing
        ),
        (&PlayerMatch::Name, 1)
    );
    let for_a_player_with_no_stream = route_in(ONE_STREAM, "Another Player");
    assert_eq!(
        for_a_player_with_no_stream.player_match,
        PlayerMatch::Assumed
    );
    for (what, route, playing) in [
        ("a lone stream", lone, None),
        ("several streams", several, None),
        ("beside a paused tab", beside_a_paused_tab, track("paused")),
        (
            "a paused player with no stream of its own",
            for_a_player_with_no_stream,
            track("paused"),
        ),
    ] {
        let mut view = view(EqView::default(), playing);
        view.route = Some(route);
        let said = through_daemon(view.clone(), false).await;
        assert_eq!(said.last().map(String::as_str), Some(UNNAMED), "{what}");
        let object = object_of(&through_daemon(view, true).await);
        assert!(object["playing"].is_null(), "{what}: {object}");
    }
}

/// A stream that plays beside a paused tab is listened to through the daemon, which names it: the
/// text and `--json` give its title, with its own path and no artist.
#[tokio::test]
async fn a_program_the_daemon_hears_is_named() {
    let mut paused = view(EqView::default(), track("paused"));
    paused.route = Some(route_in(ONE_STREAM, "Firefox"));
    let named = |route| HostView {
        playing: Some(PlayingView {
            title: "Fire x High Life".to_string(),
            player: "mpv".to_string(),
            status: "playing".to_string(),
            from_stream: true,
            ..PlayingView::default()
        }),
        route: Some(route),
        ..paused.clone()
    };
    let old_route = named(route_in(ONE_STREAM, "Firefox"));
    let own_route = named(route_of());
    for json in [false, true] {
        let daemon = stub_daemon().await;
        daemon.hosts(paused.clone());
        let socket = daemon.socket.display().to_string();
        let g = globals("auto", Some(&socket));
        let (config, asound) = (Config::default(), Asound::new("no-asound"));
        let asked = answer(&g, &config, json, None, &asound, Duration::from_secs(20));
        let says = async {
            while daemon.host_asked().is_empty() {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
            daemon.publish(Event::Host(paused.clone()));
            daemon.publish(Event::Host(old_route.clone()));
            daemon.publish(Event::Host(own_route.clone()));
        };
        let (said, ()) = tokio::join!(asked, says);
        let said = said.expect("read");
        assert_eq!(daemon.titles_asked(), [true]);
        if json {
            let object = object_of(&said);
            assert_eq!(
                object["playing"],
                serde_json::json!({"title": "Fire x High Life", "artist": ""})
            );
            assert_eq!(object["path"], path_json(&computer_line(&route_of()), None));
        } else {
            assert_eq!(
                said.last().map(String::as_str),
                Some("Playing: Fire x High Life")
            );
        }
    }
}

/// A browser that sounds is told by its name, as the daemon gives it, in the title's place.
#[tokio::test]
async fn a_browser_the_daemon_hears_is_told_by_its_name() {
    let browser = view(
        EqView::default(),
        Some(PlayingView {
            title: "Firefox".to_string(),
            status: "playing".to_string(),
            from_stream: true,
            ..PlayingView::default()
        }),
    );
    let said = through_daemon(browser.clone(), false).await;
    assert_eq!(said.last().map(String::as_str), Some("Playing: Firefox"));
    let object = object_of(&through_daemon(browser, true).await);
    assert_eq!(
        object["playing"],
        serde_json::json!({"title": "Firefox", "artist": ""})
    );
}

/// A playing track, and silence, are told at once: nobody listens for a name.
#[tokio::test]
async fn nothing_is_listened_to_where_nothing_is_missing() {
    let mut silent = view(EqView::default(), None);
    let mut idle = route_in(ONE_STREAM, "Firefox");
    idle.others_mixing = 0;
    silent.route = Some(idle);
    for view in [view(EqView::default(), track("playing")), silent] {
        let daemon = stub_daemon().await;
        daemon.hosts(view);
        let socket = daemon.socket.display().to_string();
        let g = globals("auto", Some(&socket));
        let (config, asound) = (Config::default(), Asound::new("no-asound"));
        answer(&g, &config, false, None, &asound, SHORTLY)
            .await
            .expect("read");
        assert_eq!(daemon.host_asked(), Vec::<bool>::new());
    }
}

/// Switches one stage of a view on.
type SwitchOn = fn(&mut EqView);

/// Each stage alone shows under its own name and its own key, and the others read as off.
#[tokio::test]
async fn each_stage_shows_under_its_own_name() {
    let stages: [(&str, &str, SwitchOn); 5] = [
        ("eq", "EQ", |eq| eq.on = true),
        ("crossfeed", "crossfeed", |eq| {
            eq.crossfeed = Some(CrossfeedView {
                on: true,
                ..CrossfeedView::default()
            });
        }),
        ("loudness", "loudness", |eq| {
            eq.loudness = Some(LoudnessView {
                on: true,
                ..LoudnessView::default()
            });
        }),
        ("speakers", "speakers", |eq| {
            eq.speakers = Some(SpeakersView {
                on: true,
                ..SpeakersView::default()
            });
        }),
        ("tube", "tube", |eq| eq.tube.on = true),
    ];
    for (key, name, switch_on) in stages {
        let mut eq = EqView::default();
        switch_on(&mut eq);
        let said = through_daemon(view(eq.clone(), None), false).await;
        assert!(said.contains(&format!("On: {name}")), "{key}: {said:?}");
        let object = object_of(&through_daemon(view(eq, None), true).await);
        let on = object["on"].as_object().expect("the stages");
        assert_eq!(on.len(), 5, "{object}");
        for (stage, plays) in on {
            assert_eq!(plays.as_bool(), Some(stage == key), "{key}: {object}");
        }
    }
}

#[tokio::test]
async fn a_muted_volume_is_said_in_both_forms() {
    let muted = || {
        let mut view = view(EqView::default(), None);
        view.volume.as_mut().expect("a volume").muted = true;
        view
    };
    let said = through_daemon(muted(), false).await;
    assert!(said[0].ends_with(", volume 54 %, muted"), "{said:?}");
    let object = object_of(&through_daemon(muted(), true).await);
    assert_eq!(
        object["volume"],
        serde_json::json!({"pct": 54, "muted": true})
    );
}

/// A daemon whose host audio is off answers and tells nothing: the output and the path are read
/// here, and the rest is not known, which is neither off nor silent.
#[tokio::test]
async fn a_daemon_with_host_audio_off_leaves_the_rest_not_known() {
    let home = temp_dir("computer-status-host-off");
    let file = home.join("dump.json");
    std::fs::write(&file, fixture(ONE_STREAM)).expect("the dump is written");
    let dump = format!("cat '{}'", file.display());
    let off = HostView {
        available: false,
        ..HostView::default()
    };

    let said = through_daemon_beside(off.clone(), false, &dump).await;
    let sink = setup_check(&route_of()).sink;
    assert!(
        said[0].starts_with(&format!("Output: {sink}, volume ")),
        "{said:?}"
    );
    assert!(said[1].starts_with("Path: "), "{said:?}");
    assert_eq!(
        said[said.len() - 2..],
        ["On: not known", "Playing: not known"],
        "{said:?}"
    );

    let object = object_of(&through_daemon_beside(off, true, &dump).await);
    assert_eq!(object["sink"], serde_json::json!(sink));
    assert!(object["path"]["verdict"].is_string(), "{object}");
    assert!(
        object["on"].is_null() && object["playing"].is_null(),
        "{object}"
    );
}

#[tokio::test]
async fn controls_that_cannot_be_used_are_not_said_to_be_off() {
    let eq = EqView {
        unavailable: Some("computer controls unavailable: no pw-cli".to_string()),
        ..EqView::default()
    };
    let said = through_daemon(view(eq.clone(), None), false).await;
    assert!(
        said.contains(&"On: computer controls unavailable: no pw-cli".to_string()),
        "{said:?}"
    );
    let said = through_daemon(view(eq, None), true).await;
    let object = object_of(&said);
    assert!(object["on"].is_null(), "{object}");
}

#[tokio::test]
async fn json_is_one_object_with_host_check_s_path() {
    let said = through_daemon(view(EqView::default(), track("playing")), true).await;
    let object = object_of(&said);
    let route = route_of();
    assert_eq!(
        object,
        serde_json::json!({
            "sink": setup_check(&route).sink,
            "volume": {"pct": 54, "muted": false},
            "path": path_json(&computer_line(&route), None),
            "on": {"eq": false, "crossfeed": false, "loudness": false,
                   "speakers": false, "tube": false},
            "playing": {"title": "Song\u{1b}[2J", "artist": "Band"},
        })
    );
}

#[tokio::test]
async fn with_no_daemon_it_reads_the_graph_and_says_what_it_cannot_know() {
    let home = temp_dir("computer-status-alone");
    let program = home.join("pw-dump");
    let file = home.join("dump.json");
    std::fs::write(&file, fixture(ONE_STREAM)).expect("the dump is written");
    install_script(&program, &format!("#!/bin/sh\ncat '{}'\n", file.display()));
    let socket = home.join("no-daemon.sock").display().to_string();
    let g = globals("auto", Some(&socket));
    let asound = Asound::new(home.join("no-asound"));
    let config = Config::default();
    let dump = || Some(PwDump::new(program.clone()));

    let said = answer(&g, &config, false, dump(), &asound, SHORTLY)
        .await
        .expect("read");
    assert!(said[0].starts_with("Output: "), "{said:?}");
    assert!(said[0].contains(", volume "), "{said:?}");
    assert_eq!(
        said.last().map(String::as_str),
        Some("svolderd is not running: what is on and what plays are not known")
    );

    let said = answer(&g, &config, true, dump(), &asound, SHORTLY)
        .await
        .expect("read");
    let object = object_of(&said);
    assert!(
        object["on"].is_null() && object["playing"].is_null(),
        "{object}"
    );
    assert!(object["path"]["verdict"].is_string(), "{object}");
}

#[tokio::test]
async fn with_no_daemon_and_no_graph_it_fails_as_host_check_does() {
    let home = temp_dir("computer-status-nothing");
    let socket = home.join("no-daemon.sock").display().to_string();
    let failure = answer(
        &globals("auto", Some(&socket)),
        &Config::default(),
        false,
        None,
        &Asound::new(home.join("no-asound")),
        SHORTLY,
    )
    .await
    .expect_err("no graph to read");
    assert_eq!(failure.code, CODE_COMPUTER_UNAVAILABLE);
}

#[tokio::test]
async fn a_daemon_with_devices_the_file_does_not_list_is_still_asked() {
    let daemon = stub_daemon().await;
    let socket = daemon.socket.display().to_string();
    let g = globals("auto", Some(&socket));
    let listed = devices_on(&daemon.socket).await.expect("the list");
    assert!(!listed.is_empty());
    assert!(!applies(&g, &Config::default(), Some(&listed)));
}

#[test]
fn it_stands_in_only_where_no_device_is_named_configured_or_listed() {
    let none = Config::default();
    let one =
        Config::parse("schema = 1\n[[device]]\nname = \"dac\"\nudid = \"0102030405060708\"\n")
            .expect("a configuration with a device");
    let auto = globals("auto", None);
    assert!(applies(&auto, &none, None));
    assert!(applies(&auto, &none, Some(&[])));
    assert!(!applies(&auto, &one, None));
    let named = Globals {
        device: Some("dac"),
        ..globals("auto", None)
    };
    assert!(!applies(&named, &none, None));
    // A transport that names its own device, or insists on a daemon that is not there.
    for transport in ["fake", "ble", "daemon", "running"] {
        assert!(
            !applies(&globals(transport, None), &none, None),
            "{transport}"
        );
    }
    assert!(applies(&globals("daemon", None), &none, Some(&[])));
}
