// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Who is shown while the player does not play, through the whole service: fake players, a graph
//! whose streams the case sets, and meters that hear what the case says sounds. The clock is the
//! paused one.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use svolder_host::fake::{FakeMeters, FakePlayers};
use svolder_host::route::{Look, PlayerMatch, SinkFacts, StreamFacts};
use svolder_host::sounding::HOLD;
use svolder_host::{Players, RouteFacts};
use svolder_ipc::host::HostView;

use super::super::tests::settle;
use super::super::{HostService, Parts, Routes, found};
use super::*;

const SILENT: u64 = 1;
const MPV: u64 = 2;
const PLAYERS_PID: u32 = 4242;

/// A graph the case sets: its reads give the streams it holds, and a route that names the
/// stream it was read for (its serial as the stream's rate) or the player.
#[derive(Clone, Default)]
struct Graph {
    streams: Arc<Mutex<Vec<StreamSeen>>>,
    meters: FakeMeters,
    reads: Arc<AtomicUsize>,
    /// Whether a read finds nothing, as when `pw-dump` ran out of time.
    fails: Arc<Mutex<bool>>,
}

impl Graph {
    fn holds(&self, streams: Vec<StreamSeen>) {
        *self.streams.lock().unwrap() = streams;
    }

    fn reads(&self) -> usize {
        self.reads.load(Ordering::SeqCst)
    }
}

#[async_trait]
impl Routes for Graph {
    async fn read(&self, player: Option<NowPlaying>) -> Option<RouteFacts> {
        self.look(player, None).await.map(|look| look.facts)
    }

    async fn look(&self, player: Option<NowPlaying>, stream: Option<u64>) -> Option<Look> {
        self.reads.fetch_add(1, Ordering::SeqCst);
        if *self.fails.lock().unwrap() {
            return None;
        }
        let rate_hz = stream.and_then(|serial| u32::try_from(serial).ok());
        Some(Look {
            facts: RouteFacts {
                sink: Some(SinkFacts::default()),
                player: player.as_ref().map(|_| StreamFacts {
                    rate_hz,
                    ..StreamFacts::default()
                }),
                player_match: match player {
                    Some(_) => PlayerMatch::Pid,
                    None => PlayerMatch::NoPlayer,
                },
                ..RouteFacts::default()
            },
            streams: self.streams.lock().unwrap().clone(),
        })
    }

    fn meters(&self) -> Option<Box<dyn StreamMeters>> {
        Some(Box::new(self.meters.clone()))
    }
}

fn video(status: Status) -> NowPlaying {
    NowPlaying {
        title: "A Video".to_string(),
        identity: "Mozilla Firefox".to_string(),
        status,
        art_url: Some("file:///cover/a.png".to_string()),
        length_us: Some(60_000_000),
        pid: Some(PLAYERS_PID),
        ..NowPlaying::default()
    }
}

fn mpv(serial: u64, title: &str) -> StreamSeen {
    StreamSeen::playing(serial, Some(77), "mpv", &format!("{title} - mpv"))
}

fn silent_tab() -> StreamSeen {
    StreamSeen::playing(SILENT, Some(99), "Chat", "Open WebUI")
}

/// The service over `graph` with `player` followed.
fn service(graph: &Graph, player: Option<NowPlaying>) -> (HostService, FakePlayers) {
    let players = FakePlayers::new(player).answering();
    let service = HostService::idle();
    let shared: Arc<dyn Players> = Arc::new(players.clone());
    service.run_with(Parts {
        connect: found(shared),
        routes: Some(Arc::new(graph.clone())),
        covers: Arc::new(|url| {
            Some(svolder_host::cover::Cover {
                bytes: url.as_bytes().to_vec(),
                mime: "image/png",
            })
        }),
        helpers: Vec::new(),
        frames: Err("no capture in this test".to_string()),
        computer: None,
    });
    (service, players)
}

/// A mix in mpv beside a paused video and a silent tab: the user's evening.
fn evening() -> Graph {
    let graph = Graph::default();
    graph.holds(vec![silent_tab(), mpv(MPV, "Fire x High Life")]);
    graph.meters.sound(&[MPV]);
    graph
}

async fn secs(secs: f64) {
    tokio::time::sleep(Duration::from_secs_f64(secs)).await;
    settle().await;
}

fn title(view: &HostView) -> String {
    view.playing
        .as_ref()
        .map_or("nothing".to_string(), |playing| playing.title.clone())
}

/// The stream the view's route was read for.
fn route_of(view: &HostView) -> Option<u32> {
    view.route.as_ref()?.player.as_ref()?.rate_hz
}

#[tokio::test(start_paused = true)]
async fn the_program_that_sounds_is_shown_while_the_player_is_paused() {
    let graph = evening();
    let (service, _players) = service(&graph, Some(video(Status::Paused)));
    let _watcher = service.listening();
    settle().await;
    let before = service.view().playing.expect("the player");
    assert_eq!(
        (before.title.as_str(), before.from_stream),
        ("A Video", false)
    );
    assert!(before.cover.is_some());

    secs(1.5).await;
    let view = service.view();
    let playing = view.playing.clone().expect("mpv");
    assert_eq!(
        playing,
        PlayingView {
            title: "Fire x High Life".to_string(),
            player: "mpv".to_string(),
            status: "playing".to_string(),
            from_stream: true,
            ..PlayingView::default()
        },
        "a title and a program: no cover, no position"
    );
    assert_eq!(
        route_of(&view),
        Some(2),
        "the route is its stream's, at once"
    );
}

/// A player that stopped, and no player at all, are the same as a paused one.
#[tokio::test(start_paused = true)]
async fn a_stopped_player_and_none_at_all_give_way_too() {
    for player in [Some(video(Status::Stopped)), None] {
        let graph = evening();
        let (service, _players) = service(&graph, player);
        let _watcher = service.listening();
        secs(1.5).await;
        assert_eq!(title(&service.view()), "Fire x High Life");
    }
}

/// While the player plays nothing is listened to; it takes the display back the moment it plays
/// again, in the same view, and its route is read again at once.
#[tokio::test(start_paused = true)]
async fn the_player_that_plays_again_is_back_at_once() {
    let graph = evening();
    let (service, players) = service(&graph, Some(video(Status::Playing)));
    let _watcher = service.listening();
    secs(10.0).await;
    assert_eq!(title(&service.view()), "A Video");
    assert_eq!(graph.meters.kept(), Vec::<u64>::new());

    players.set(Some(video(Status::Paused)));
    secs(1.5).await;
    assert_eq!(title(&service.view()), "Fire x High Life");
    assert_eq!(graph.meters.kept(), [SILENT, MPV]);

    let mut changes = service.changes();
    changes.borrow_and_update();
    let reads = graph.reads();
    players.set(Some(video(Status::Playing)));
    changes.changed().await.expect("the service runs");
    let playing = changes.borrow_and_update().playing.clone();
    let playing = playing.expect("the player, in the first view that differs");
    assert_eq!(
        (playing.title.as_str(), playing.status.as_str()),
        ("A Video", "playing")
    );
    assert!(playing.cover.is_some(), "with its cover");
    assert!(!playing.from_stream);
    settle().await;
    let view = service.view();
    assert_eq!(title(&view), "A Video");
    assert_eq!(graph.reads(), reads + 1);
    assert_eq!(route_of(&view), None, "the player's route");
    assert_eq!(graph.meters.kept(), Vec::<u64>::new());
}

/// The next title is followed with no restart, and the pause before it is no gap.
#[tokio::test(start_paused = true)]
async fn the_title_follows_the_stream() {
    let graph = evening();
    let (service, _players) = service(&graph, Some(video(Status::Paused)));
    let _watcher = service.listening();
    secs(1.5).await;
    let mut titles = Vec::new();
    let mut watch = async |span: f64| {
        for _ in 0..(span * 10.0) as u32 {
            secs(0.1).await;
            let now = title(&service.view());
            if titles.last() != Some(&now) {
                titles.push(now);
            }
        }
    };
    watch(1.0).await;
    graph.holds(vec![silent_tab(), mpv(MPV, "Second")]);
    watch(4.0).await;
    // Three silent seconds, then a new stream at another rate.
    graph.meters.sound(&[]);
    graph.holds(vec![silent_tab()]);
    watch(3.0).await;
    graph.holds(vec![silent_tab(), mpv(9, "Third")]);
    graph.meters.sound(&[9]);
    watch(4.0).await;
    assert_eq!(titles, ["Fire x High Life", "Second", "Third"]);
    assert_eq!(route_of(&service.view()), Some(9));
}

/// A player process per file: the next one's title follows the one before it, and the paused video
/// is not shown in between.
#[tokio::test(start_paused = true)]
async fn the_next_programs_title_follows_the_one_that_ended() {
    let graph = evening();
    let (service, _players) = service(&graph, Some(video(Status::Paused)));
    let _watcher = service.listening();
    secs(12.0).await;
    let mut titles = vec![title(&service.view())];
    for track in 0..3 {
        // One second with no player at all, then a new process with a stream of its own.
        graph.holds(vec![silent_tab()]);
        graph.meters.sound(&[]);
        let serial = 10 + u64::from(track);
        let next = StreamSeen::playing(serial, Some(80 + track), "mpv", &format!("{track} - mpv"));
        for tenth in 0..120 {
            if tenth == 10 {
                graph.holds(vec![silent_tab(), next.clone()]);
                graph.meters.sound(&[serial]);
            }
            secs(0.1).await;
            let now = title(&service.view());
            if titles.last() != Some(&now) {
                titles.push(now);
            }
        }
    }
    assert_eq!(titles, ["Fire x High Life", "0", "1", "2"]);
}

/// A meter that ends on its own while its stream plays on is started again at the next read of
/// the graph, and the title stays.
#[tokio::test(start_paused = true)]
async fn a_meter_that_ended_is_started_again() {
    let graph = evening();
    let (service, _players) = service(&graph, Some(video(Status::Paused)));
    let _watcher = service.listening();
    secs(3.0).await;
    graph.meters.end(MPV);
    assert_eq!(graph.meters.kept(), [SILENT]);
    secs(2.5).await;
    assert_eq!(graph.meters.kept(), [SILENT, MPV]);
    secs(20.0).await;
    assert_eq!(title(&service.view()), "Fire x High Life");
}

#[tokio::test(start_paused = true)]
async fn when_it_falls_silent_the_player_is_shown_again() {
    let graph = evening();
    let (service, _players) = service(&graph, Some(video(Status::Paused)));
    let _watcher = service.listening();
    secs(3.0).await;
    graph.meters.sound(&[]);
    tokio::time::sleep(HOLD - Duration::from_millis(500)).await;
    assert_eq!(title(&service.view()), "Fire x High Life");
    secs(1.0).await;
    assert_eq!(title(&service.view()), "A Video");
    // Also when the program is gone and no report comes any more.
    graph.meters.sound(&[MPV]);
    secs(3.0).await;
    assert_eq!(title(&service.view()), "Fire x High Life");
    graph.holds(Vec::new());
    secs(11.0).await;
    assert_eq!(title(&service.view()), "A Video");
    assert_eq!(route_of(&service.view()), None);
}

/// Two programs that sound: today's words stay.
#[tokio::test(start_paused = true)]
async fn two_that_sound_change_nothing() {
    let graph = evening();
    graph.meters.sound(&[SILENT, MPV]);
    let (service, _players) = service(&graph, Some(video(Status::Paused)));
    let _watcher = service.listening();
    secs(20.0).await;
    assert_eq!(title(&service.view()), "A Video");
}

/// Nobody watches, or only the MQTT client and the desktop's indicator do, which show no title: no
/// meter runs and nobody stands in.
#[tokio::test(start_paused = true)]
async fn nothing_is_listened_to_while_nobody_looks() {
    let graph = evening();
    let (service, _players) = service(&graph, Some(video(Status::Paused)));
    secs(5.0).await;
    assert_eq!(graph.meters.kept(), Vec::<u64>::new());
    let _slow = service.watching_slow();
    secs(65.0).await;
    assert!(graph.reads() > 0, "the slow watcher reads the route");
    let _fast = service.watching();
    secs(5.0).await;
    assert_eq!(graph.meters.kept(), Vec::<u64>::new());
    assert_eq!(title(&service.view()), "A Video");
}

/// A page that is reloaded keeps the title; one that is closed ends the meters two seconds
/// later, and the watcher left behind has the player's route read again.
#[tokio::test(start_paused = true)]
async fn the_meters_outlive_a_reload_and_not_the_page() {
    let graph = evening();
    let (service, _players) = service(&graph, Some(video(Status::Paused)));
    let _indicator = service.watching();
    let page = service.listening();
    secs(3.0).await;
    drop(page);
    secs(1.0).await;
    assert_eq!(title(&service.view()), "Fire x High Life");
    let page = service.listening();
    secs(5.0).await;
    assert_eq!(title(&service.view()), "Fire x High Life");
    assert_eq!(route_of(&service.view()), Some(2));

    drop(page);
    secs(2.5).await;
    assert_eq!(graph.meters.kept(), Vec::<u64>::new());
    assert_eq!(title(&service.view()), "A Video");
    assert_eq!(route_of(&service.view()), None);
}

/// With nothing but the player's own streams there is nobody to find: no meter runs.
#[tokio::test(start_paused = true)]
async fn the_players_own_streams_alone_are_not_listened_to() {
    let own = StreamSeen::playing(5, Some(PLAYERS_PID), "Firefox", "Another tab");
    let graph = Graph::default();
    graph.holds(vec![own.clone()]);
    graph.meters.sound(&[5]);
    let (service, _players) = service(&graph, Some(video(Status::Paused)));
    let _watcher = service.listening();
    secs(5.0).await;
    assert_eq!(graph.meters.kept(), Vec::<u64>::new());
    // Beside another program they are: two that sound are none.
    graph.holds(vec![own, mpv(MPV, "Fire x High Life")]);
    graph.meters.sound(&[5, MPV]);
    secs(5.0).await;
    assert_eq!(graph.meters.kept(), [5, MPV]);
    assert_eq!(title(&service.view()), "A Video");
}

/// A stream whose bytes are no level, or a crowd of streams: none is listened to.
#[tokio::test(start_paused = true)]
async fn an_encoded_stream_or_a_crowd_is_left_alone() {
    let graph = evening();
    let mut film = StreamSeen::playing(3, Some(8), "Kodi", "A film");
    film.sound = Sound::Encoded;
    graph.holds(vec![mpv(MPV, "Fire x High Life"), film]);
    let (service, _players) = service(&graph, Some(video(Status::Paused)));
    let _watcher = service.listening();
    secs(5.0).await;
    assert_eq!(graph.meters.kept(), Vec::<u64>::new());
    let crowd = |n: usize| (0..n as u64).map(|n| mpv(MPV + n, "One")).collect();
    graph.holds(crowd(METERS_MAX + 1));
    secs(5.0).await;
    assert_eq!(graph.meters.kept(), Vec::<u64>::new());
    graph.holds(crowd(METERS_MAX));
    secs(5.0).await;
    assert_eq!(graph.meters.kept().len(), METERS_MAX);
}

/// One read of the graph that fails does not take the title away.
#[tokio::test(start_paused = true)]
async fn a_failed_read_of_the_graph_keeps_the_title() {
    let graph = evening();
    let (service, _players) = service(&graph, Some(video(Status::Paused)));
    let _watcher = service.listening();
    secs(3.0).await;
    *graph.fails.lock().unwrap() = true;
    secs(5.0).await;
    assert_eq!(service.view().route, None);
    assert_eq!(title(&service.view()), "Fire x High Life");
}

/// The host switched off takes the stand-in with it, and it does not come back with the host.
#[tokio::test(start_paused = true)]
async fn a_halted_host_forgets_who_stood_in() {
    let graph = evening();
    let (service, _players) = service(&graph, Some(video(Status::Paused)));
    let _watcher = service.listening();
    secs(3.0).await;
    service.stop();
    settle().await;
    assert_eq!(service.view().playing, None);
    assert_eq!(*crate::locks::locked(&service.shared.stand_in), None);
}

/// A stream with no title shows the program's name, once.
#[test]
fn a_program_with_no_title_is_named_once() {
    let by = StandIn {
        program: "Chromium".to_string(),
        pid: None,
        title: None,
        serial: 3,
    };
    let playing = playing_of(&by);
    assert_eq!(
        (playing.title.as_str(), playing.player.as_str()),
        ("Chromium", "")
    );
}

/// `SVOLDER_FAKE_SOUNDING` is that evening on the fake host.
#[tokio::test(start_paused = true)]
async fn the_fake_host_can_have_a_program_that_sounds() {
    use super::super::FakeKnobs;
    let knobs = |name: &str| {
        FakeKnobs::from_knobs(|asked| (asked == "SVOLDER_FAKE_SOUNDING").then(|| name.to_string()))
    };
    assert_eq!(knobs("  ").sounding, None);
    let service = HostService::idle();
    service.run_with(Parts::fake(knobs("Fire x High Life - mpv")));
    let _watcher = service.listening();
    settle().await;
    let paused = service.view().playing.expect("the fake player");
    assert_eq!(paused.status, "paused");
    secs(1.5).await;
    let playing = service.view().playing.expect("the fake mpv");
    assert_eq!(playing.title, "Fire x High Life");
    assert_eq!(
        (playing.player.as_str(), playing.from_stream),
        ("mpv", true)
    );
}
