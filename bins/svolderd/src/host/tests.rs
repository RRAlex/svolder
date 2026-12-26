// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use svolder_host::fake::FakePlayers;
use svolder_host::route::{PlayerMatch, SinkFacts, StreamFacts};
use svolder_host::{Mpris, NoBus, Progress, Status};

use super::*;
use crate::locks::locked;

/// What a test's players play: a track with a cover address.
fn track(title: &str, art: Option<&str>) -> NowPlaying {
    NowPlaying {
        title: title.to_string(),
        artist: "Miles Davis".to_string(),
        album: "Kind of Blue".to_string(),
        identity: "Fake Player".to_string(),
        status: Status::Playing,
        art_url: art.map(str::to_string),
        length_us: Some(562_000_000),
        progress: Some(Progress {
            position_us: 12_000_000,
            rate_milli: 1000,
            read_at_ms: 1_000,
        }),
        pid: Some(4242),
        ..NowPlaying::default()
    }
}

/// A cover source that has a picture, made of the address itself, for every `file://` address
/// and none for the others.
fn covers() -> CoverSource {
    Arc::new(|url| {
        url.starts_with("file://").then(|| Cover {
            bytes: url.as_bytes().to_vec(),
            mime: "image/png",
        })
    })
}

/// A route reader that counts its reads and answers what the test last set.
#[derive(Clone, Default)]
struct Counting {
    reads: Arc<AtomicUsize>,
    sink: Arc<Mutex<String>>,
    /// How long a read takes on the (paused) clock.
    delay: Arc<Mutex<Duration>>,
    /// Whether a lone stream plays with no MPRIS player (read as `NoMpris` when none is followed).
    lone_stream: Arc<AtomicUsize>,
}

impl Counting {
    fn reads(&self) -> usize {
        self.reads.load(Ordering::SeqCst)
    }

    fn takes(&self, delay: Duration) {
        *self.delay.lock().unwrap() = delay;
    }

    fn lone_stream(&self, plays: bool) {
        self.lone_stream.store(usize::from(plays), Ordering::SeqCst);
    }

    fn sink_is(&self, name: &str) {
        *self.sink.lock().unwrap() = name.to_string();
    }
}

#[async_trait]
impl Routes for Counting {
    async fn read(&self, player: Option<NowPlaying>) -> Option<RouteFacts> {
        self.reads.fetch_add(1, Ordering::SeqCst);
        let delay = *self.delay.lock().unwrap();
        tokio::time::sleep(delay).await;
        Some(RouteFacts {
            sink: Some(SinkFacts {
                name: self.sink.lock().unwrap().clone(),
                ..SinkFacts::default()
            }),
            player: match (&player, self.lone_stream.load(Ordering::SeqCst)) {
                (None, 0) => None,
                _ => Some(StreamFacts::default()),
            },
            player_match: match (&player, self.lone_stream.load(Ordering::SeqCst)) {
                (Some(_), _) => PlayerMatch::Pid,
                (None, 0) => PlayerMatch::NoPlayer,
                (None, _) => PlayerMatch::NoMpris,
            },
            ..RouteFacts::default()
        })
    }
}

/// A service following `players`, reading routes through `routes` and covers through `covers`.
fn service(players: &FakePlayers, routes: Option<&Counting>, covers: CoverSource) -> HostService {
    let service = HostService::idle();
    let players: Arc<dyn Players> = Arc::new(players.clone());
    service.run_with(Parts {
        connect: found(players),
        routes: routes.map(|routes| Arc::new(routes.clone()) as Arc<dyn Routes>),
        covers,
        helpers: Vec::new(),
        frames: Err("no capture in this test".to_string()),
        computer: None,
    });
    service
}

/// Let every task that can run, run, and give the blocking pool (where covers are read) real
/// time to answer; the paused clock does not move meanwhile.
pub(super) async fn settle() {
    for _ in 0..20 {
        tokio::task::yield_now().await;
        std::thread::sleep(Duration::from_millis(1));
    }
}

/// Settle until `ready`: what a thread of the blocking pool does takes as long as a busy machine
/// needs, and a minute is given up on. The paused clock does not move meanwhile.
async fn settle_until(what: &str, ready: impl Fn() -> bool) {
    let start = std::time::Instant::now();
    loop {
        settle().await;
        if ready() {
            return;
        }
        assert!(start.elapsed() < Duration::from_secs(60), "{what}");
    }
}

/// Settle until the playing track has a cover other than `last`: its hash.
async fn cover_read(service: &HostService, last: Option<&str>) -> String {
    let read = || {
        let cover = service.view().playing.and_then(|p| p.cover);
        cover.filter(|hash| Some(hash.as_str()) != last)
    };
    settle_until("a cover is read", || read().is_some()).await;
    read().expect("just read")
}

/// Move the paused clock on by `by`, and settle.
pub(super) async fn pass(by: Duration) {
    tokio::time::advance(by).await;
    settle().await;
}

#[tokio::test(start_paused = true)]
async fn the_view_carries_the_playing_track() {
    let players = FakePlayers::new(Some(track("So What", Some("file:///cover/a.png"))));
    let service = service(&players, None, covers());
    cover_read(&service, None).await;

    let view = service.view();
    assert!(view.available);
    assert!(view.now_ms > 0, "the view carries the daemon's clock");
    let playing = view.playing.expect("a player");
    assert_eq!(playing.title, "So What");
    assert_eq!(playing.artist, "Miles Davis");
    assert_eq!(playing.album, "Kind of Blue");
    assert_eq!(playing.player, "Fake Player");
    assert_eq!(playing.status, "playing");
    assert_eq!(playing.length_us, Some(562_000_000));
    assert_eq!(playing.progress.map(|p| p.position_us), Some(12_000_000));
    let hash = playing.cover.expect("a cover was read");
    assert_eq!(hash.len(), 16);
    assert!(
        hash.bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    );
    let cover = service.cover(&hash).expect("the current cover");
    assert_eq!(cover.bytes, b"file:///cover/a.png");
    assert_eq!(service.cover("0000000000000000"), None);
}

/// The hash is the first 16 hex characters of the cover's SHA-256.
#[tokio::test(start_paused = true)]
async fn the_cover_hash_is_the_sha_256_of_the_picture() {
    let players = FakePlayers::new(Some(track("So What", Some("file:///cover/a.png"))));
    let service = service(&players, None, covers());
    let hash = cover_read(&service, None).await;
    let digest = ring::digest::digest(&ring::digest::SHA256, b"file:///cover/a.png");
    let expected: String = digest.as_ref()[..8]
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    assert_eq!(hash, expected);
}

#[tokio::test(start_paused = true)]
async fn the_cover_hash_changes_with_the_art() {
    let players = FakePlayers::new(Some(track("So What", Some("file:///cover/a.png"))));
    let service = service(&players, None, covers());
    let first = cover_read(&service, None).await;

    players.set(Some(track(
        "Freddie Freeloader",
        Some("file:///cover/b.png"),
    )));
    let second = cover_read(&service, Some(&first)).await;
    assert_ne!(first, second);
    assert_eq!(
        service.cover(&second).expect("served").bytes,
        b"file:///cover/b.png"
    );
    assert_eq!(
        service.cover(&first),
        None,
        "only the current cover is served"
    );

    // An address that is no cover leaves the view with none, and nothing to serve.
    players.set(Some(track(
        "Blue in Green",
        Some("http://example.org/a.png"),
    )));
    settle().await;
    assert_eq!(service.view().playing.expect("a player").cover, None);
    assert_eq!(service.cover(&second), None);
}

/// A cover source that has a picture from its `n`th ask on, counting its asks.
fn cover_from_ask(n: usize) -> (CoverSource, Arc<AtomicUsize>) {
    let asked = Arc::new(AtomicUsize::new(0));
    let counted = Arc::clone(&asked);
    let source: CoverSource = Arc::new(move |_| {
        (counted.fetch_add(1, Ordering::SeqCst) + 1 >= n).then(|| Cover {
            bytes: vec![1, 2, 3],
            mime: "image/png",
        })
    });
    (source, asked)
}

/// A cover that was not there at first is read again 1 s after the first read, so a picture a
/// player writes a moment after it names it is picked up; a player change in between does not
/// read it sooner.
#[tokio::test(start_paused = true)]
async fn a_cover_that_was_missing_is_read_again_a_second_later() {
    let (late, asked) = cover_from_ask(2);
    let players = FakePlayers::new(Some(track("So What", Some("file:///cover/a.png"))));
    let service = service(&players, None, late);
    settle_until("the first read", || asked.load(Ordering::SeqCst) == 1).await;
    assert_eq!(service.view().playing.expect("a player").cover, None);

    let mut paused = track("So What", Some("file:///cover/a.png"));
    paused.status = Status::Paused;
    players.set(Some(paused));
    pass(Duration::from_millis(500)).await;
    assert_eq!(
        asked.load(Ordering::SeqCst),
        1,
        "a player change reads nothing sooner"
    );

    pass(Duration::from_millis(600)).await;
    cover_read(&service, None).await;
    assert_eq!(asked.load(Ordering::SeqCst), 2);
}

/// A picture that is still missing 1 s later is read once more 3 s after the first read, and
/// then never again.
#[tokio::test(start_paused = true)]
async fn a_cover_is_read_three_times_at_most() {
    let (never, asked) = cover_from_ask(usize::MAX);
    let players = FakePlayers::new(Some(track("So What", Some("file:///cover/a.png"))));
    let service = service(&players, None, never);
    settle_until("the first read", || asked.load(Ordering::SeqCst) == 1).await;
    pass(Duration::from_millis(1_100)).await;
    settle_until("the second read", || asked.load(Ordering::SeqCst) == 2).await;
    pass(Duration::from_millis(1_800)).await;
    assert_eq!(
        asked.load(Ordering::SeqCst),
        2,
        "2.9 s after the first read"
    );
    pass(Duration::from_millis(200)).await;
    let third = || asked.load(Ordering::SeqCst) == 3;
    settle_until("the third read, 3.1 s after the first", third).await;
    pass(Duration::from_secs(60)).await;
    assert_eq!(asked.load(Ordering::SeqCst), 3);
    assert_eq!(service.view().playing.expect("a player").cover, None);
}

/// The cover is read off the task that follows the player: a source that blocks leaves the
/// player's changes published meanwhile.
#[tokio::test(start_paused = true)]
async fn a_slow_cover_read_does_not_hold_up_the_player() {
    let (release, hold) = std::sync::mpsc::channel::<()>();
    let hold = Mutex::new(hold);
    let slow: CoverSource = Arc::new(move |_| {
        let _ = hold.lock().unwrap().recv();
        None
    });
    let players = FakePlayers::new(Some(track("So What", Some("file:///cover/a.png"))));
    let service = service(&players, None, slow);
    settle().await;

    players.set(Some(track("Freddie Freeloader", None)));
    settle().await;
    assert_eq!(
        service.view().playing.expect("a player").title,
        "Freddie Freeloader",
        "the new track is published while the old cover read is stuck"
    );
    release.send(()).unwrap();
}

#[tokio::test(start_paused = true)]
async fn a_press_reaches_the_player() {
    let players = FakePlayers::new(Some(track("So What", None))).answering();
    let service = service(&players, None, covers());
    settle().await;

    assert!(service.press(Button::Pause).await);
    settle().await;
    assert_eq!(players.presses(), [Button::Pause]);
    assert_eq!(service.view().playing.expect("a player").status, "paused");

    assert!(service.press(Button::Play).await);
    settle().await;
    assert_eq!(service.view().playing.expect("a player").status, "playing");
}

/// A press with no player to take it is refused.
#[tokio::test(start_paused = true)]
async fn a_press_with_no_player_is_refused() {
    let players = FakePlayers::new(None);
    let service = service(&players, None, covers());
    settle().await;
    assert!(!service.press(Button::Next).await);
}

/// The player quits mid-track, and the view goes quietly to no player, with
/// no title, no cover to serve and the host still there.
#[tokio::test(start_paused = true)]
async fn a_lost_player_empties_the_view() {
    let players = FakePlayers::new(Some(track("So What", Some("file:///cover/a.png"))));
    let service = service(&players, None, covers());
    let hash = cover_read(&service, None).await;

    players.set(None);
    settle().await;
    let view = service.view();
    assert!(view.available, "the host is still watched");
    assert_eq!(view.playing, None);
    assert_eq!(service.cover(&hash), None, "no stale picture is served");
}

/// The bus going away (the stream of changes ends) makes the host unavailable.
#[tokio::test(start_paused = true)]
async fn a_lost_bus_reports_unavailable() {
    let players = FakePlayers::new(Some(track("So What", None)));
    let service = service(&players, None, covers());
    settle().await;
    assert!(service.view().available);

    players.lose();
    settle().await;
    let view = service.view();
    assert!(!view.available);
    assert_eq!(view.playing, None);
    assert!(!service.press(Button::Pause).await);
}

/// `SVOLDER_HOST=off` (the mode it makes) leaves no host at all.
#[tokio::test(start_paused = true)]
async fn host_off_reports_unavailable() {
    let service = HostService::start(&HostConfig::default(), HostMode::Off);
    settle().await;
    let view = service.view();
    assert!(!view.available);
    assert_eq!(view.playing, None);
    assert_eq!(view.route, None);
    assert!(!service.press(Button::Play).await);
}

/// `[host] enabled = false` is as off as the environment, even in fake mode.
#[tokio::test(start_paused = true)]
async fn a_disabled_section_reports_unavailable() {
    let service = HostService::start(&HostConfig { enabled: false }, HostMode::Fake);
    settle().await;
    assert!(!service.view().available);
}

/// A bus that cannot be reached is no host, reached the way the real one is.
#[tokio::test(start_paused = true)]
async fn an_unreachable_bus_reports_unavailable() {
    let service = HostService::idle();
    service.run_with(Parts {
        connect: Arc::new(|| {
            Box::pin(async {
                Mpris::look("unix:path=/nonexistent/svolderd-test-bus")
                    .await
                    .map(|mpris| Arc::new(mpris) as Arc<dyn Players>)
            })
        }),
        routes: None,
        covers: covers(),
        helpers: Vec::new(),
        frames: Err("no capture in this test".to_string()),
        computer: None,
    });
    for _ in 0..5 {
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
    assert!(!service.view().available);
}

/// No read while nobody watches; while someone does, one at once and then at most one
/// every two seconds, whatever the player does in between.
#[tokio::test(start_paused = true)]
async fn routes_are_read_only_while_watched_and_at_most_every_2_s() {
    let players = FakePlayers::new(Some(track("So What", None)));
    let routes = Counting::default();
    routes.sink_is("dac");
    let service = service(&players, Some(&routes), covers());
    tokio::time::sleep(Duration::from_secs(10)).await;
    assert_eq!(routes.reads(), 0, "nobody watches");
    assert_eq!(service.view().route, None);

    let watcher = service.watching();
    settle().await;
    assert_eq!(routes.reads(), 1, "the first look comes at once");
    let route = service.view().route.expect("a route");
    assert_eq!(route.sink.expect("a sink").name, "dac");

    tokio::time::sleep(Duration::from_millis(500)).await;
    players.set(Some(track("Freddie Freeloader", None)));
    settle().await;
    assert_eq!(
        routes.reads(),
        1,
        "a player change inside two seconds waits"
    );

    tokio::time::sleep(Duration::from_millis(1_400)).await;
    assert_eq!(routes.reads(), 1, "1.9 s after the first read");
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(routes.reads(), 2, "2.1 s after it");

    tokio::time::sleep(Duration::from_secs(10)).await;
    let reads = routes.reads();
    assert!((6..=8).contains(&reads), "{reads} reads in about 12 s");

    drop(watcher);
    settle().await;
    tokio::time::sleep(Duration::from_secs(10)).await;
    assert_eq!(routes.reads(), reads, "nobody watches again");
    assert_eq!(service.view().route, None, "no stale route is kept");
}

/// Two watchers read once, and the last to go stops the reads.
#[tokio::test(start_paused = true)]
async fn watchers_share_the_reads() {
    let players = FakePlayers::new(Some(track("So What", None)));
    let routes = Counting::default();
    let service = service(&players, Some(&routes), covers());
    let (first, second) = (service.watching(), service.watching());
    settle().await;
    assert_eq!(routes.reads(), 1);
    drop(first);
    tokio::time::sleep(Duration::from_millis(2_100)).await;
    assert_eq!(routes.reads(), 2, "one watcher is enough");
    drop(second);
    settle().await;
    tokio::time::sleep(Duration::from_secs(6)).await;
    assert_eq!(routes.reads(), 2);
}

/// The default sink changes mid-play, and the next read says so, within two
/// seconds, to whoever listens for changes.
#[tokio::test(start_paused = true)]
async fn a_sink_change_rereads_the_route() {
    let players = FakePlayers::new(Some(track("So What", None)));
    let routes = Counting::default();
    routes.sink_is("alsa_output.usb-dac");
    let service = service(&players, Some(&routes), covers());
    let mut changes = service.changes();
    let _watcher = service.watching();
    settle().await;
    changes.borrow_and_update();
    let sink = |view: &HostView| view.route.as_ref()?.sink.as_ref().map(|s| s.name.clone());
    assert_eq!(
        sink(&service.view()).as_deref(),
        Some("alsa_output.usb-dac")
    );

    routes.sink_is("alsa_output.hdmi");
    tokio::time::sleep(Duration::from_millis(2_100)).await;
    changes.changed().await.expect("the service is up");
    assert_eq!(sink(&changes.borrow()).as_deref(), Some("alsa_output.hdmi"));
}

/// A read that finds nothing (no `pw-dump`) leaves no route.
#[tokio::test(start_paused = true)]
async fn a_route_that_cannot_be_read_is_no_route() {
    struct Nothing;
    #[async_trait]
    impl Routes for Nothing {
        async fn read(&self, _player: Option<NowPlaying>) -> Option<RouteFacts> {
            None
        }
    }
    let players = FakePlayers::new(Some(track("So What", None)));
    let service = HostService::idle();
    let shared: Arc<dyn Players> = Arc::new(players);
    service.run_with(Parts {
        connect: found(shared),
        routes: Some(Arc::new(Nothing)),
        covers: covers(),
        helpers: Vec::new(),
        frames: Err("no capture in this test".to_string()),
        computer: None,
    });
    let _watcher = service.watching();
    tokio::time::sleep(Duration::from_secs(5)).await;
    let view = service.view();
    assert!(view.available);
    assert_eq!(view.route, None);
}

/// The fake mode: a fixed track with the bundled cover, a route on a Schiit sink that reads
/// untouched, and presses the player answers.
#[tokio::test(start_paused = true)]
async fn the_fake_host_plays_a_fixed_track_with_its_cover_and_route() {
    let service = HostService::start(&HostConfig::default(), HostMode::Fake);
    let _watcher = service.watching();
    cover_read(&service, None).await;
    let view = service.view();
    assert!(view.available);
    let playing = view.playing.expect("the fake player");
    assert_eq!(playing.status, "playing");
    assert!(!playing.title.is_empty() && !playing.player.is_empty());
    assert!(playing.length_us.is_some() && playing.progress.is_some());
    let cover = service
        .cover(&playing.cover.expect("the bundled cover"))
        .expect("served");
    assert_eq!(cover.bytes, BUNDLED_COVER);
    assert_eq!(cover.mime, "image/png");

    let route = view.route.expect("the fake route");
    let sink = route.sink.expect("a sink");
    assert_eq!(
        sink.usb_vendor_id,
        Some(svolder_ipc::host::SCHIIT_VENDOR_ID)
    );
    assert!(svolder_ipc::host::sink_is_dac(
        &sink,
        &svolder_ipc::host::DacFacts {
            display: "Gungnir 2".to_string(),
            input: None,
            rate_hz: sink.rate_hz,
            usb_ports: None,
            stage: Default::default(),
        }
    ));
    assert_eq!(
        sink.rate_hz,
        Some(svolder_fake::SAMPLE_RATE_HZ),
        "the rate the fake device reads"
    );
    assert_eq!(route.player_match, PlayerMatch::Pid);
    assert_eq!(route.player.expect("a stream").rate_hz, sink.rate_hz);
    assert_eq!((route.others_mixing, route.host_eq), (0, false));

    assert!(service.press(Button::Pause).await);
    settle().await;
    assert_eq!(service.view().playing.expect("the player").status, "paused");
}

/// The fake player quits, or loses its art, this long after the host starts.
#[tokio::test(start_paused = true)]
async fn the_fake_host_can_lose_its_cover_and_then_its_player() {
    let knobs = FakeKnobs {
        cover_gone_after: Some(Duration::from_secs(3)),
        player_gone_after: Some(Duration::from_secs(6)),
        ..FakeKnobs::default()
    };
    let service = HostService::idle();
    service.run_with(Parts::fake(knobs));
    cover_read(&service, None).await;

    tokio::time::sleep(Duration::from_secs(4)).await;
    let playing = service.view().playing.expect("still playing");
    assert_eq!(playing.cover, None, "the art was dropped");
    assert!(!playing.title.is_empty(), "the track stays");

    tokio::time::sleep(Duration::from_secs(3)).await;
    let view = service.view();
    assert!(view.available);
    assert_eq!(view.playing, None, "the player quit");
}

/// The fake player quits, or loses its art, on a file's appearing, not on a clock: nothing goes
/// before the file does, however long the host has run.
#[tokio::test(start_paused = true)]
async fn the_fake_host_loses_its_cover_and_its_player_when_a_file_appears() {
    let dir = std::env::temp_dir().join(format!("svolder-fake-gone-{}", std::process::id()));
    std::fs::create_dir_all(&dir).expect("a temp dir");
    let cover = dir.join("cover");
    let player = dir.join("player");
    let knobs = FakeKnobs {
        cover_gone_file: Some(cover.clone()),
        player_gone_file: Some(player.clone()),
        ..FakeKnobs::default()
    };
    let service = HostService::idle();
    service.run_with(Parts::fake(knobs));
    tokio::time::sleep(Duration::from_secs(600)).await;
    assert!(service.view().playing.expect("a player").cover.is_some());

    std::fs::write(&cover, b"").expect("the cover file");
    tokio::time::sleep(Duration::from_millis(200)).await;
    let playing = service.view().playing.expect("still playing");
    assert_eq!(playing.cover, None, "the art was dropped");
    assert!(!playing.title.is_empty(), "the track stays");

    std::fs::write(&player, b"").expect("the player file");
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(service.view().playing, None, "the player quit");
    let _ = std::fs::remove_dir_all(&dir);
}

/// The fake player moves to a second track with a second cover on a file's appearing, which is
/// what a check of the TUI's cover art cues a track change by: the title and the cover's hash
/// both change, and the cover's bytes are another picture.
#[tokio::test(start_paused = true)]
async fn the_fake_host_changes_track_and_cover_when_a_file_appears() {
    let dir = std::env::temp_dir().join(format!("svolder-fake-next-{}", std::process::id()));
    std::fs::create_dir_all(&dir).expect("a temp dir");
    let next = dir.join("next");
    let knobs = FakeKnobs::from_knobs(|name| {
        (name == "SVOLDER_FAKE_COVER_NEXT_FILE").then(|| next.display().to_string())
    });
    assert_eq!(knobs.cover_next_file, Some(next.clone()));
    let service = HostService::idle();
    service.run_with(Parts::fake(knobs));
    tokio::time::sleep(Duration::from_secs(600)).await;
    let first = service.view().playing.expect("a player");
    let first_cover = first.cover.clone().expect("the bundled cover");
    let first_bytes = service.cover(&first_cover).expect("served").bytes.clone();

    std::fs::write(&next, b"").expect("the file");
    tokio::time::sleep(Duration::from_millis(200)).await;
    let second = service.view().playing.expect("still playing");
    assert_ne!(second.title, first.title, "a new track");
    let second_cover = second.cover.expect("a second cover");
    assert_ne!(second_cover, first_cover, "another hash");
    let second_bytes = service.cover(&second_cover).expect("served").bytes.clone();
    assert_ne!(second_bytes, first_bytes, "another picture");
    assert_eq!(service.cover(&first_cover), None, "the old hash is gone");
    let _ = std::fs::remove_dir_all(&dir);
}

/// The knobs are plain milliseconds; anything else is unset.
#[test]
fn the_fake_knobs_read_milliseconds() {
    let knobs = FakeKnobs::from_knobs(|name| match name {
        "SVOLDER_FAKE_COVER_GONE_AFTER_MS" => Some("1500".to_string()),
        "SVOLDER_FAKE_PLAYER_GONE_AFTER_MS" => Some("soon".to_string()),
        "SVOLDER_FAKE_COVER_GONE_FILE" => Some("/run/cover-gone".to_string()),
        "SVOLDER_FAKE_PLAYER_GONE_FILE" => Some(String::new()),
        _ => None,
    });
    assert_eq!(
        knobs.cover_gone_file,
        Some(std::path::PathBuf::from("/run/cover-gone"))
    );
    assert_eq!(knobs.player_gone_file, None);
    assert_eq!(knobs.cover_gone_after, Some(Duration::from_millis(1500)));
    assert_eq!(knobs.player_gone_after, None);
    assert!(!knobs.route_changed);
    for (value, changed) in [
        ("changed", true),
        (" Changed ", true),
        ("", false),
        ("x", false),
    ] {
        let knobs =
            FakeKnobs::from_knobs(|name| (name == "SVOLDER_FAKE_ROUTE").then(|| value.to_string()));
        assert_eq!(knobs.route_changed, changed, "{value:?}");
    }
    let knobs =
        FakeKnobs::from_knobs(|name| (name == "SVOLDER_FAKE_ROUTE").then(|| "no-mpris".into()));
    assert!(knobs.route_no_mpris && !knobs.route_changed);
}

/// `SVOLDER_FAKE_ROUTE=no-mpris` keeps the stream playing once the player is gone, as a sound
/// with no MPRIS player; with the player present the match is the pid's, and without the knob a
/// gone player leaves no stream.
#[tokio::test]
async fn the_no_mpris_fake_route_keeps_the_stream_after_the_player_goes() {
    let route = |changed, no_mpris| FakeRoute {
        display: "Gungnir 2".to_string(),
        changed,
        no_mpris,
        setup_fail: false,
        computer: None,
        sounding: None,
    };
    let gone = route(false, true).read(None).await.expect("a route");
    assert_eq!(gone.player_match, PlayerMatch::NoMpris);
    assert!(gone.player.is_some());
    assert_eq!(gone.others_mixing, 0);
    let there = route(false, true).read(Some(track("x", None))).await;
    assert_eq!(there.expect("a route").player_match, PlayerMatch::Pid);
    let none = route(false, false).read(None).await.expect("a route");
    assert_eq!(
        (none.player_match, none.player),
        (PlayerMatch::NoPlayer, None)
    );
    // The changed route with the player gone is the several-streams card.
    let several = route(true, false).read(None).await.expect("a route");
    assert_eq!(several.player_match, PlayerMatch::NoPlayer);
    assert_eq!(several.others_mixing, 2);
}

/// `SVOLDER_FAKE_TITLE` names the fake track; empty or unset leaves the fixed title.
#[test]
fn the_fake_title_knob_replaces_the_fixed_title() {
    let title = |value: Option<&str>| {
        FakeKnobs::from_knobs(|name| {
            (name == "SVOLDER_FAKE_TITLE")
                .then(|| value.map(str::to_string))
                .flatten()
        })
        .title
    };
    assert_eq!(title(None), None);
    assert_eq!(title(Some("  ")), None);
    assert_eq!(
        title(Some(" A Title Too Long For A Phone ")).as_deref(),
        Some("A Title Too Long For A Phone")
    );
    let players = fake_players(Some("A Title Too Long For A Phone"));
    let now = players.now_playing().expect("a track");
    assert_eq!(now.title, "A Title Too Long For A Phone");
    assert_eq!(
        fake_players(None).now_playing().expect("a track").title,
        "Test Pressing"
    );
}

/// The changed fake route alters the signal in every way a route can, and names each in the
/// verdict the page shows for the fake DAC.
#[tokio::test]
async fn the_changed_fake_route_changes_everything() {
    let route = FakeRoute {
        display: "Gungnir 2".to_string(),
        changed: true,
        no_mpris: false,
        setup_fail: false,
        computer: None,
        sounding: None,
    };
    let facts = route.read(Some(track("x", None))).await.expect("a route");
    let dac = svolder_ipc::host::DacFacts {
        display: "Gungnir 2".to_string(),
        input: None,
        rate_hz: Some(FAKE_RATE_HZ),
        usb_ports: None,
        stage: Default::default(),
    };
    let line = svolder_ipc::host::path_line(&facts, &dac);
    assert_eq!(line.verdict, svolder_ipc::host::Verdict::Changed);
    assert_eq!(
        line.words,
        [
            "player volume 91 %",
            "resampled 44.1 → 48 kHz",
            "computer volume 54 %",
            "host EQ on",
            "2 other sounds mixing",
            "cut to 16 bits (S32 → S16)",
            "dither on (triangular)"
        ]
    );
}

/// The fake route follows the fake computer's EQ: untouched while the EQ is off or flat, and the
/// verdict says `host EQ on` once it is on with a point that is not flat; the crossfeed in the
/// path says `crossfeed on`.
#[tokio::test]
async fn the_fake_route_follows_the_fake_computers_eq() {
    let parts = Parts::fake(FakeKnobs::default());
    let routes = parts.routes.expect("a route");
    let computer = parts.computer.expect("a computer");
    let dac = svolder_ipc::host::DacFacts {
        display: "Gungnir 2".to_string(),
        input: Some("USB".to_string()),
        rate_hz: Some(FAKE_RATE_HZ),
        usb_ports: None,
        stage: Default::default(),
    };
    let verdict = || async {
        let facts = routes.read(Some(track("x", None))).await.expect("a route");
        svolder_ipc::host::path_line(&facts, &dac)
    };
    computer.set_volume(100).await.expect("the volume is full");
    assert_eq!(
        verdict().await.verdict,
        svolder_ipc::host::Verdict::Untouched
    );
    let eq = |op| computer.eq_op(op, &[], |_| Vec::new(), |_| async { Ok(()) });
    eq(HostEqOp::Mode { on: true }).await.expect("on");
    assert_eq!(
        verdict().await.verdict,
        svolder_ipc::host::Verdict::Untouched,
        "on and flat leaves the sound alone"
    );
    eq(HostEqOp::Set {
        index: 1,
        slot: None,
        kind: None,
        f: None,
        g: Some(3.0),
        q: None,
        done: true,
    })
    .await
    .expect("a point moved");
    let line = verdict().await;
    assert_eq!(line.verdict, svolder_ipc::host::Verdict::Changed);
    assert_eq!(line.words, ["host EQ on"]);
    eq(HostEqOp::Mode { on: false }).await.expect("off");
    assert_eq!(
        verdict().await.verdict,
        svolder_ipc::host::Verdict::Untouched
    );
    let crossfeed = |on| {
        eq(HostEqOp::Crossfeed {
            on: Some(on),
            model: None,
            preset: None,
            amount_pct: None,
            crossover_hz: None,
            delay_ms: None,
            done: true,
        })
    };
    crossfeed(true).await.expect("crossfeed on");
    let line = verdict().await;
    assert_eq!(line.verdict, svolder_ipc::host::Verdict::Changed);
    assert_eq!(line.words, ["crossfeed on"]);
    eq(HostEqOp::Mode { on: true }).await.expect("on again");
    assert_eq!(verdict().await.words, ["host EQ on", "crossfeed on"]);
    crossfeed(false).await.expect("crossfeed off");
    eq(HostEqOp::Mode { on: false }).await.expect("off again");
    assert_eq!(
        verdict().await.verdict,
        svolder_ipc::host::Verdict::Untouched
    );
    let tube = |change| eq(HostEqOp::Tube { change });
    tube(svolder_ipc::socket::protocol::TubeChange::On)
        .await
        .expect("tube on");
    let line = verdict().await;
    assert_eq!(line.verdict, svolder_ipc::host::Verdict::Changed);
    assert_eq!(line.words, ["tube on"]);
    tube(svolder_ipc::socket::protocol::TubeChange::Off)
        .await
        .expect("tube off");
    assert_eq!(
        verdict().await.verdict,
        svolder_ipc::host::Verdict::Untouched
    );
}

/// The fake route follows the fake computer's volume and mute too: the fake computer starts at
/// 42 %, which the verdict names, and 100 % unmuted reads untouched.
#[tokio::test]
async fn the_fake_route_follows_the_fake_computers_volume() {
    let parts = Parts::fake(FakeKnobs::default());
    let routes = parts.routes.expect("a route");
    let computer = parts.computer.expect("a computer");
    let dac = svolder_ipc::host::DacFacts {
        display: "Gungnir 2".to_string(),
        input: Some("USB".to_string()),
        rate_hz: Some(FAKE_RATE_HZ),
        usb_ports: None,
        stage: Default::default(),
    };
    let line = || async {
        let facts = routes.read(Some(track("x", None))).await.expect("a route");
        svolder_ipc::host::path_line(&facts, &dac)
    };
    let first = line().await;
    assert_eq!(first.verdict, svolder_ipc::host::Verdict::Changed);
    assert_eq!(first.words, ["computer volume 42 %"]);
    computer.set_volume(100).await.expect("volume");
    assert_eq!(line().await.verdict, svolder_ipc::host::Verdict::Untouched);
    computer.set_mute(true).await.expect("mute");
    assert_eq!(line().await.words, ["computer muted"]);
}

#[test]
fn the_mode_follows_svolder_host() {
    for (value, mode) in [
        (None, HostMode::Real),
        (Some(""), HostMode::Real),
        (Some("off"), HostMode::Off),
        (Some(" OFF "), HostMode::Off),
        (Some("fake"), HostMode::Fake),
        (Some("Fake"), HostMode::Fake),
        (Some("on"), HostMode::Real),
    ] {
        let value = value.map(std::ffi::OsStr::new);
        assert_eq!(HostMode::of(value), mode, "{value:?}");
    }
}

/// A reconfiguration to the same thing leaves a running host alone; to another, restarts it
/// on the same channel its listeners already hold.
#[tokio::test(start_paused = true)]
async fn reconfiguring_keeps_the_listeners_channel() {
    let service = HostService::start(&HostConfig::default(), HostMode::Fake);
    let mut changes = service.changes();
    settle().await;
    assert!(changes.borrow_and_update().available);

    service.reconfigure(&HostConfig { enabled: false }, HostMode::Fake);
    settle().await;
    assert!(changes.has_changed().unwrap());
    assert!(!changes.borrow_and_update().available);

    service.reconfigure(&HostConfig::default(), HostMode::Fake);
    settle().await;
    assert!(changes.has_changed().unwrap());
    assert!(changes.borrow_and_update().available);
    // The track's cover is read on a thread of its own, however long that takes: the last change.
    let covered = |view: &HostView| view.playing.as_ref().is_some_and(|now| now.cover.is_some());
    let read = tokio::time::timeout(Duration::from_secs(60), changes.wait_for(covered)).await;
    assert!(matches!(read, Ok(Ok(_))), "the cover is read");
    drop(read);

    // Nothing changed: no restart, so no flicker.
    service.reconfigure(&HostConfig::default(), HostMode::Fake);
    settle().await;
    assert!(!changes.has_changed().unwrap());

    service.stop();
    settle().await;
    assert!(!service.view().available);
    service.reconfigure(&HostConfig::default(), HostMode::Fake);
    settle().await;
    assert!(!service.view().available, "a stopped host stays stopped");
}

/// The player quits while someone watches and a route is held: the route stops naming its
/// stream at once, without waiting for the next read.
#[tokio::test(start_paused = true)]
async fn a_lost_player_leaves_no_stream_in_the_route() {
    let players = FakePlayers::new(Some(track("So What", None)));
    let routes = Counting::default();
    routes.sink_is("dac");
    let service = service(&players, Some(&routes), covers());
    let _watcher = service.watching();
    settle().await;
    let route = service.view().route.expect("a route");
    assert!(route.player.is_some());
    assert_eq!(route.player_match, PlayerMatch::Pid);

    routes.takes(Duration::from_secs(1));
    players.set(None);
    settle().await;
    assert_eq!(routes.reads(), 2, "the hand-over is read at once");
    let view = service.view();
    assert_eq!(view.playing, None);
    let route = view.route.expect("the route stays");
    assert_eq!(route.sink.expect("the sink stays").name, "dac");
    assert_eq!(route.player, None);
    assert_eq!(route.player_match, PlayerMatch::NoPlayer);
}

/// A player coming or going is read at once, inside the two seconds, so the route does not name
/// the wrong stream for a period; a stream with no MPRIS player is kept while none is followed.
#[tokio::test(start_paused = true)]
async fn a_player_coming_or_going_rereads_the_route_at_once() {
    let players = FakePlayers::new(None);
    let routes = Counting::default();
    routes.sink_is("dac");
    routes.lone_stream(true);
    let service = service(&players, Some(&routes), covers());
    let _watcher = service.watching();
    settle().await;
    assert_eq!(routes.reads(), 1);
    assert_eq!(
        service.view().route.expect("a route").player_match,
        PlayerMatch::NoMpris
    );

    players.set(Some(track("So What", None)));
    settle().await;
    assert_eq!(routes.reads(), 2, "the player's arrival is read at once");
    assert_eq!(
        service.view().route.expect("a route").player_match,
        PlayerMatch::Pid
    );

    players.set(None);
    settle().await;
    assert_eq!(routes.reads(), 3, "the player's departure is read at once");
    let route = service.view().route.expect("a route");
    assert_eq!(route.player_match, PlayerMatch::NoMpris);
    assert!(route.player.is_some());
}

/// A route reader that never answers and says when it is dropped.
struct Hanging(Arc<std::sync::atomic::AtomicBool>);

struct SetOnDrop(Arc<std::sync::atomic::AtomicBool>);

impl Drop for SetOnDrop {
    fn drop(&mut self) {
        self.0.store(true, Ordering::SeqCst);
    }
}

#[async_trait]
impl Routes for Hanging {
    async fn read(&self, _player: Option<NowPlaying>) -> Option<RouteFacts> {
        let _dropped = SetOnDrop(Arc::clone(&self.0));
        std::future::pending().await
    }
}

/// Stopping the host ends a route read that is under way and the tasks that run beside it.
#[tokio::test(start_paused = true)]
async fn stop_ends_a_route_read_and_the_helper_tasks() {
    let read_dropped = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let helper_dropped = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let guard = SetOnDrop(Arc::clone(&helper_dropped));
    let players: Arc<dyn Players> = Arc::new(FakePlayers::new(Some(track("So What", None))));
    let service = HostService::idle();
    service.run_with(Parts {
        connect: found(players),
        routes: Some(Arc::new(Hanging(Arc::clone(&read_dropped)))),
        covers: covers(),
        helpers: vec![tokio::spawn(async move {
            let _guard = guard;
            std::future::pending::<()>().await;
        })],
        frames: Err("no capture in this test".to_string()),
        computer: None,
    });
    let _watcher = service.watching();
    settle().await;
    assert!(
        !read_dropped.load(Ordering::SeqCst),
        "the read is under way"
    );
    assert!(!helper_dropped.load(Ordering::SeqCst));

    service.stop();
    settle().await;
    assert!(read_dropped.load(Ordering::SeqCst), "the read was ended");
    assert!(
        helper_dropped.load(Ordering::SeqCst),
        "the helper was ended"
    );
    assert!(!service.view().available);
}

/// A task of a run that was halted changes nothing, even when it is not ended: it neither takes
/// the players nor publishes an available view afterwards.
#[tokio::test(start_paused = true)]
async fn a_halted_run_can_no_longer_publish() {
    let service = HostService::idle();
    let shared = Arc::clone(&service.shared);
    let generation = *locked(&shared.generation);
    let players = FakePlayers::new(Some(track("So What", Some("file:///cover/a.png"))));
    let following: Arc<dyn Players> = Arc::new(players.clone());

    // One that connects after the halt never takes the players.
    let late = tokio::spawn(follow(
        Arc::clone(&shared),
        generation,
        Arc::new(move || {
            let following = Arc::clone(&following);
            Box::pin(async move {
                tokio::time::sleep(Duration::from_secs(1)).await;
                Ok(following)
            })
        }),
        None,
        covers(),
    ));
    // One already following, which the halt does not end.
    let running: Arc<dyn Players> = Arc::new(players.clone());
    let early = tokio::spawn(follow(
        Arc::clone(&shared),
        generation,
        found(running),
        None,
        covers(),
    ));
    settle().await;
    assert!(service.view().available, "the early run published");

    service.stop();
    assert!(!service.view().available);
    players.set(Some(track(
        "Freddie Freeloader",
        Some("file:///cover/b.png"),
    )));
    pass(Duration::from_secs(2)).await;
    let view = service.view();
    assert!(!view.available, "a halted run published {view:?}");
    assert!(
        locked(&shared.players).is_none(),
        "a halted run took the players"
    );
    assert!(locked(&shared.cover).is_none(), "a halted run left a cover");
    early.abort();
    late.abort();
}

/// Players on a bus that goes away when told to: the stream of changes ends then.
struct OnABus {
    now: NowPlaying,
    gone: Mutex<Option<tokio::sync::oneshot::Receiver<()>>>,
}

#[async_trait]
impl Players for OnABus {
    fn now_playing(&self) -> Option<NowPlaying> {
        Some(self.now.clone())
    }

    fn changes(&self) -> svolder_host::players::Changes {
        let gone = locked(&self.gone).take().expect("followed once");
        futures::stream::pending::<Option<NowPlaying>>()
            .take_until(gone)
            .boxed()
    }

    async fn press(&self, _button: Button) -> bool {
        true
    }
}

/// A session bus that goes away is looked for again every 10 s, as often as it takes, and the
/// host is available again with what the players on the new bus play; one that is never lost
/// is not looked for again.
#[tokio::test(start_paused = true)]
async fn a_bus_that_goes_away_is_looked_for_again_every_10_s() {
    let (lose, gone) = tokio::sync::oneshot::channel();
    let first: Arc<dyn Players> = Arc::new(OnABus {
        now: track("So What", None),
        gone: Mutex::new(Some(gone)),
    });
    let (_stays, never) = tokio::sync::oneshot::channel();
    let second: Arc<dyn Players> = Arc::new(OnABus {
        now: track("Blue in Green", None),
        gone: Mutex::new(Some(never)),
    });
    let looked = Arc::new(AtomicUsize::new(0));
    let counted = Arc::clone(&looked);
    let connect: Connector = Arc::new(move || {
        let attempt = counted.fetch_add(1, Ordering::SeqCst);
        // The bus is back on the third look, not the second.
        let found = match attempt {
            0 => Ok(Arc::clone(&first)),
            2 => Ok(Arc::clone(&second)),
            _ => Err(NoBus::Absent),
        };
        Box::pin(async move { found })
    });
    let service = HostService::idle();
    service.run_with(Parts {
        connect,
        routes: None,
        covers: covers(),
        helpers: Vec::new(),
        frames: Err("no capture in this test".to_string()),
        computer: None,
    });
    settle().await;
    assert_eq!(title_of(&service), Some("So What".to_string()));
    pass(Duration::from_secs(30)).await;
    assert_eq!(
        looked.load(Ordering::SeqCst),
        1,
        "a bus still there was looked for"
    );

    lose.send(()).expect("the bus is followed");
    settle().await;
    assert!(
        !service.view().available,
        "the lost bus left the host available"
    );
    assert!(
        !service.press(Button::Play).await,
        "a press went to the lost bus"
    );

    pass(Duration::from_secs(9)).await;
    assert_eq!(looked.load(Ordering::SeqCst), 1, "looked for before 10 s");
    pass(Duration::from_secs(2)).await;
    assert_eq!(looked.load(Ordering::SeqCst), 2);
    assert!(
        !service.view().available,
        "a look that found none made it available"
    );

    pass(Duration::from_secs(10)).await;
    assert_eq!(looked.load(Ordering::SeqCst), 3);
    assert_eq!(title_of(&service), Some("Blue in Green".to_string()));
    assert!(
        service.press(Button::Play).await,
        "the new bus took no press"
    );
    pass(Duration::from_secs(60)).await;
    assert_eq!(
        looked.load(Ordering::SeqCst),
        3,
        "a bus that is back was looked for"
    );
}

/// The title the host's view carries, if it has a track.
fn title_of(service: &HostService) -> Option<String> {
    service.view().playing.map(|playing| playing.title)
}

/// The look for a lost bus ends with the host: stopped while it waits for the next look, nothing
/// is looked for again.
#[tokio::test(start_paused = true)]
async fn a_stopped_host_does_not_look_for_the_lost_bus() {
    let (lose, gone) = tokio::sync::oneshot::channel();
    let first: Arc<dyn Players> = Arc::new(OnABus {
        now: track("So What", None),
        gone: Mutex::new(Some(gone)),
    });
    let looked = Arc::new(AtomicUsize::new(0));
    let counted = Arc::clone(&looked);
    let connect: Connector = Arc::new(move || {
        counted.fetch_add(1, Ordering::SeqCst);
        let first = Arc::clone(&first);
        Box::pin(async move { Ok(first) })
    });
    let service = HostService::idle();
    service.run_with(Parts {
        connect,
        routes: None,
        covers: covers(),
        helpers: Vec::new(),
        frames: Err("no capture in this test".to_string()),
        computer: None,
    });
    settle().await;
    lose.send(()).expect("the bus is followed");
    pass(Duration::from_secs(5)).await;
    service.stop();
    pass(Duration::from_secs(60)).await;
    assert_eq!(
        looked.load(Ordering::SeqCst),
        1,
        "a stopped host looked for the bus"
    );
    assert!(!service.view().available);
}

/// A first look that finds a bus that took the connection and has not answered (or one that an
/// earlier, abandoned look still waits on) is looked for again every ten seconds, like a lost
/// bus, until it answers: the host comes up by itself.
#[tokio::test(start_paused = true)]
async fn a_bus_that_has_not_answered_yet_is_looked_for_again() {
    let players: Arc<dyn Players> = Arc::new(FakePlayers::new(Some(track("So What", None))));
    let looked = Arc::new(AtomicUsize::new(0));
    let counted = Arc::clone(&looked);
    let connect: Connector = Arc::new(move || {
        let attempt = counted.fetch_add(1, Ordering::SeqCst);
        let players = Arc::clone(&players);
        // Silent on the first two looks, answering on the third.
        Box::pin(async move {
            match attempt {
                0 | 1 => Err(NoBus::Silent),
                _ => Ok(players),
            }
        })
    });
    let service = HostService::idle();
    service.run_with(Parts {
        connect,
        routes: None,
        covers: covers(),
        helpers: Vec::new(),
        frames: Err("no capture in this test".to_string()),
        computer: None,
    });
    settle().await;
    assert!(!service.view().available, "a silent bus made it available");
    pass(Duration::from_secs(9)).await;
    assert_eq!(looked.load(Ordering::SeqCst), 1, "looked for before 10 s");
    pass(Duration::from_secs(2)).await;
    assert_eq!(looked.load(Ordering::SeqCst), 2);
    pass(Duration::from_secs(10)).await;
    assert_eq!(looked.load(Ordering::SeqCst), 3);
    assert_eq!(title_of(&service), Some("So What".to_string()));
    pass(Duration::from_secs(60)).await;
    assert_eq!(
        looked.load(Ordering::SeqCst),
        3,
        "a bus that answered was looked for"
    );
}

/// A first look that finds no bus at all is not repeated: a bus that starts later is left to the
/// next reconfiguration.
#[tokio::test(start_paused = true)]
async fn a_bus_that_is_not_there_is_not_looked_for_again() {
    let looked = Arc::new(AtomicUsize::new(0));
    let counted = Arc::clone(&looked);
    let connect: Connector = Arc::new(move || {
        counted.fetch_add(1, Ordering::SeqCst);
        Box::pin(async { Err(NoBus::Absent) })
    });
    let service = HostService::idle();
    service.run_with(Parts {
        connect,
        routes: None,
        covers: covers(),
        helpers: Vec::new(),
        frames: Err("no capture in this test".to_string()),
        computer: None,
    });
    pass(Duration::from_secs(60)).await;
    assert_eq!(looked.load(Ordering::SeqCst), 1);
    assert!(!service.view().available);
}

/// A bus that took the connection and then, on a later look, is not there (its socket went while
/// the host waited) is still looked for: a bus once seen is not given up.
#[tokio::test(start_paused = true)]
async fn a_silent_bus_that_then_looks_absent_is_still_looked_for() {
    let players: Arc<dyn Players> = Arc::new(FakePlayers::new(Some(track("So What", None))));
    let looked = Arc::new(AtomicUsize::new(0));
    let counted = Arc::clone(&looked);
    let connect: Connector = Arc::new(move || {
        let attempt = counted.fetch_add(1, Ordering::SeqCst);
        let players = Arc::clone(&players);
        Box::pin(async move {
            match attempt {
                0 => Err(NoBus::Silent),
                1 | 2 => Err(NoBus::Absent),
                _ => Ok(players),
            }
        })
    });
    let service = HostService::idle();
    service.run_with(Parts {
        connect,
        routes: None,
        covers: covers(),
        helpers: Vec::new(),
        frames: Err("no capture in this test".to_string()),
        computer: None,
    });
    for _ in 0..4 {
        pass(Duration::from_secs(11)).await;
    }
    assert_eq!(looked.load(Ordering::SeqCst), 4, "the looks went on");
    assert_eq!(title_of(&service), Some("So What".to_string()));
}

/// The daemon serves the crossfeed op: on carries it out, and a change that names nothing is
/// refused in words.
#[tokio::test]
async fn the_daemon_serves_the_crossfeed_op() {
    let parts = Parts::fake(FakeKnobs::default());
    let computer = parts.computer.expect("a computer");
    let op = |on: Option<bool>| HostEqOp::Crossfeed {
        on,
        model: None,
        preset: None,
        amount_pct: None,
        crossover_hz: None,
        delay_ms: None,
        done: true,
    };
    computer
        .eq_op(op(Some(true)), &[], |_| Vec::new(), |_| async { Ok(()) })
        .await
        .expect("served");
    assert!(computer.eq_view().crossfeed.expect("a view").on);
    let why = computer
        .eq_op(op(None), &[], |_| Vec::new(), |_| async { Ok(()) })
        .await
        .expect_err("refused");
    assert!(why.to_string().contains("names nothing"), "{why}");
}

/// The daemon serves the tube op: on, a voicing by its word, a preset, a roll, a set and a reset
/// are carried out; a word that names nothing and a value out of range are refused in words
/// that name the choices or the range; and the computer's stop turns the stage off.
#[tokio::test]
async fn the_daemon_serves_the_tube_op() {
    use svolder_ipc::TubeChange as C;
    let parts = Parts::fake(FakeKnobs::default());
    let computer = parts.computer.expect("a computer");
    let eq = |change| {
        computer.eq_op(
            HostEqOp::Tube { change },
            &[],
            |_| Vec::new(),
            |_| async { Ok(()) },
        )
    };
    eq(C::On).await.expect("on");
    assert!(computer.eq_view().tube.on);
    eq(C::Voicing {
        word: "Push-Pull".into(),
    })
    .await
    .expect("a voicing");
    let view = computer.eq_view().tube;
    assert_eq!(
        svolder_host::eq::tube::voicing_word(view.settings.voicing),
        "push_pull"
    );
    let was = view.settings.knobs().number;
    eq(C::Roll).await.expect("roll");
    assert_ne!(computer.eq_view().tube.settings.knobs().number, was);
    eq(C::Reset).await.expect("reset");
    assert_eq!(computer.eq_view().tube.settings.knobs().number, was);
    eq(C::Preset {
        word: "planar".into(),
    })
    .await
    .expect("a load preset");
    let why = eq(C::Voicing {
        word: "warm".into(),
    })
    .await
    .expect_err("refused");
    assert!(
        why.to_string().contains("otl, hybrid, set, push-pull"),
        "{why}"
    );
    let knobs = |pairs: &[(&str, f64)]| C::Knobs {
        values: pairs.iter().map(|(n, v)| (n.to_string(), *v)).collect(),
    };
    let why = eq(knobs(&[("zout", 500.0)])).await.expect_err("refused");
    assert!(why.to_string().contains("zout"), "{why}");
    assert!(why.to_string().contains("push-pull"), "{why}");
    // Two changes of different knobs, each read-modified-written under the controller, both stay,
    // and what neither names (the other voicings) stays too.
    let before = computer.eq_view().tube.settings;
    eq(knobs(&[("amount", 6.0)])).await.expect("a knob");
    eq(knobs(&[("zload", 32.0), ("noise", 40.0)]))
        .await
        .expect("two more");
    eq(C::DriveFollowsVolume { on: true }).await.expect("drive");
    let after = computer.eq_view().tube.settings;
    assert_eq!(after.knobs().amount_db, 6.0);
    assert_eq!(after.load.rating_ohm, 32.0);
    assert_eq!(after.imperfections.noise, 40.0);
    assert!(after.drive_follows_volume);
    assert_eq!(after.voicing, before.voicing);
    assert_eq!(after.per_voicing[0], before.per_voicing[0]);
    assert_eq!(after.per_voicing[2], before.per_voicing[2]);
    assert!(computer.eq_view().tube.on, "a refusal leaves it as it was");
    computer.shutdown().await;
    assert!(!computer.eq_view().tube.on, "the stop turns it off");
}

/// A fake sink read the way the daemon's two readers read the real one: the computer's volume
/// read publishes, the capture's look takes a young published reading.
struct Readers {
    sink: svolder_host::fake::FakeSink,
    held: svolder_host::sink::Coalescer,
}

impl Readers {
    fn new() -> Self {
        Self {
            sink: svolder_host::fake::FakeSink::new(Some(SinkState {
                volume: 0.5,
                muted: false,
                name: "DAC".to_string(),
                target: Some("dac".to_string()),
            })),
            held: svolder_host::sink::Coalescer::default(),
        }
    }

    async fn computer(&self) -> Option<SinkState> {
        self.held.publish(self.sink.read()).await
    }

    async fn capture(&self) -> Option<SinkState> {
        self.held
            .held(svolder_host::sink::READ_HELD, self.sink.read())
            .await
    }
}

/// Run the computer's reader (when `computer`) and the capture's, each every 2 s and a second
/// apart, for 60 virtual seconds; the sink's volume is 50 % until 30 s and 80 % after, and the
/// volumes the computer's reads saw come back with the number of reads of the sink.
async fn beat(computer: bool, capture: bool) -> (usize, Vec<(u64, f32)>) {
    let readers = Arc::new(Readers::new());
    let seen = Arc::new(Mutex::new(Vec::new()));
    let start = tokio::time::Instant::now();
    for (on, is_computer, phase) in [(computer, true, 0), (capture, false, 1)] {
        if !on {
            continue;
        }
        let (readers, seen) = (Arc::clone(&readers), Arc::clone(&seen));
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_secs(phase)).await;
            loop {
                if is_computer {
                    let read = readers.computer().await.expect("a sink");
                    locked(&seen).push((start.elapsed().as_secs(), read.volume));
                } else {
                    readers.capture().await;
                }
                tokio::time::sleep(Duration::from_secs(2)).await;
            }
        });
    }
    for second in 0..60 {
        if second == 30 {
            readers.sink.set(Some(SinkState {
                volume: 0.8,
                muted: false,
                name: "DAC".to_string(),
                target: Some("dac".to_string()),
            }));
        }
        pass(Duration::from_secs(1)).await;
    }
    let seen = locked(&seen).clone();
    (readers.sink.reads(), seen)
}

/// The capture's look and the computer's volume read the sink every 2 s, a second apart: 60
/// reads of the sink in 60 virtual seconds read separately (the baseline), and at most one in 2
/// s with the capture's look taking the computer's reading.
#[tokio::test(start_paused = true)]
async fn two_readers_every_two_seconds_cost_one_read_in_two_seconds() {
    let (reads, _) = beat(true, true).await;
    assert!((29..=31).contains(&reads), "{reads} reads in 60 s");
}

/// A capture that is alone (nobody watches the computer) reads at its own beat and never takes
/// its own reading for a young one.
#[tokio::test(start_paused = true)]
async fn a_capture_alone_reads_at_every_look() {
    let (reads, _) = beat(false, true).await;
    assert!((29..=31).contains(&reads), "{reads} reads in 60 s");
}

/// The computer's reader always reads fresh: an outside change of the volume reaches it within
/// its own 2 s beat, whatever the capture's look holds.
#[tokio::test(start_paused = true)]
async fn an_outside_volume_change_reaches_the_computer_within_a_beat() {
    let (_, seen) = beat(true, true).await;
    let first = seen
        .iter()
        .find(|(_, volume)| *volume > 0.7)
        .expect("the change was seen");
    assert!(first.0 <= 32, "seen at {} s, changed at 30 s", first.0);
}

/// The fake computer serves virtual speakers from the store it is given, with two synthetic sets
/// in it (one for each choice, under ids no catalogue has) and none chosen; the same fake with no
/// store serves none, as the fake always did.
#[tokio::test]
async fn the_fake_computer_serves_speakers_from_a_store_with_two_synthetic_sets() {
    let dir = std::env::temp_dir().join(format!("svolder-fake-speakers-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let store = Arc::new(svolder_speakers::Store::new(&dir));
    let parts = Parts::fake_with(FakeKnobs::default(), Some(Arc::clone(&store)));
    let view = parts.computer.expect("a computer").eq_view();
    let speakers = view.speakers.expect("the speakers are served");
    assert!(!speakers.on);
    assert_eq!(speakers.set, None);
    let mut ids: Vec<_> = speakers.sets.iter().map(|set| set.id.as_str()).collect();
    ids.sort_unstable();
    assert_eq!(
        ids,
        ["fake-no-room", "fake-with-room"],
        "{:?}",
        speakers.sets
    );
    for set in &speakers.sets {
        store.check(&set.id).expect("the stored set plays");
        assert!(
            svolder_speakers::find(&set.id).is_none(),
            "no catalogue entry"
        );
        assert!(set.label.starts_with("Synthetic"), "{}", set.label);
    }
    let bare = Parts::fake(FakeKnobs::default())
        .computer
        .expect("a computer");
    assert!(bare.eq_view().speakers.is_none(), "no store, no speakers");
    let _ = std::fs::remove_dir_all(&dir);
}

/// The fake daemon's store is made fresh, with the two synthetic sets in it.
#[test]
fn the_fake_daemons_store_is_made_fresh() {
    let run = std::env::temp_dir().join(format!("svolder-fake-run-{}", std::process::id()));
    let dir = run.join("fake-speakers");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("left-over.toml"), "x").unwrap();
    let store = fake_speakers::open_in(&dir);
    assert!(!dir.join("left-over.toml").exists(), "made fresh");
    assert_eq!(store.list_sidecars().len(), 2);
    let _ = std::fs::remove_dir_all(&run);
}

/// A one-shot `host` request reads the route now when none is kept, and reads nothing when a
/// watcher keeps one.
#[tokio::test(start_paused = true)]
async fn view_now_reads_a_route_only_when_none_is_kept() {
    let players = FakePlayers::new(Some(track("So What", None)));
    let routes = Counting::default();
    routes.sink_is("dac");
    let service = service(&players, Some(&routes), covers());
    settle().await;
    assert_eq!(service.view().route, None, "nobody watches");

    let view = service.view_now().await;
    assert_eq!(routes.reads(), 1, "one read for the request");
    let route = view.route.expect("a route read now");
    assert_eq!(route.sink.expect("a sink").name, "dac");
    assert!(route.player.is_some(), "for the followed player");
    assert_eq!(service.view().route, None, "nothing is kept from it");
    service.view_now().await;
    assert_eq!(routes.reads(), 2, "each request reads again");

    let watcher = service.watching();
    settle().await;
    assert_eq!(routes.reads(), 3, "the watcher's own read");
    let view = service.view_now().await;
    assert_eq!(routes.reads(), 3, "a kept route is not read again");
    assert!(view.route.is_some());
    drop(watcher);
}

/// One-shot requests that arrive while a read is in flight share it: five at once run one read,
/// a later one runs its own.
#[tokio::test(start_paused = true)]
async fn concurrent_one_shot_requests_share_one_read() {
    let players = FakePlayers::new(Some(track("So What", None)));
    let routes = Counting::default();
    routes.sink_is("dac");
    routes.takes(Duration::from_millis(300));
    let service = service(&players, Some(&routes), covers());
    settle().await;
    let views = tokio::join!(
        service.view_now(),
        service.view_now(),
        service.view_now(),
        service.view_now(),
        service.view_now()
    );
    assert_eq!(routes.reads(), 1, "one read for five requests");
    for view in [views.0, views.1, views.2, views.3, views.4] {
        assert_eq!(
            view.route
                .expect("every request has the route")
                .sink
                .unwrap()
                .name,
            "dac"
        );
    }
    service.view_now().await;
    assert_eq!(routes.reads(), 2, "a request after it reads again");
}

/// A host with no route reader answers a one-shot request without a route.
#[tokio::test(start_paused = true)]
async fn view_now_without_a_route_reader_has_no_route() {
    let players = FakePlayers::new(Some(track("So What", None)));
    let service = service(&players, None, covers());
    settle().await;
    assert_eq!(service.view_now().await.route, None);
}

/// A slow watcher alone reads the route at once and then every 30 s; a fast one joining makes
/// the period 2 s, so a read older than that is due at once; the fast one leaving makes it 30 s
/// again; the last one leaving ends the reads and drops the route.
#[tokio::test(start_paused = true)]
async fn a_slow_watcher_reads_every_30_s_and_a_fast_one_every_2_s() {
    let players = FakePlayers::new(Some(track("So What", None)));
    let routes = Counting::default();
    let service = service(&players, Some(&routes), covers());
    let slow = service.watching_slow();
    settle().await;
    assert_eq!(routes.reads(), 1, "the first look comes at once");
    assert!(service.view().route.is_some());

    tokio::time::sleep(Duration::from_secs(29)).await;
    assert_eq!(routes.reads(), 1, "29 s after the first read");
    tokio::time::sleep(Duration::from_secs(2)).await;
    assert_eq!(routes.reads(), 2, "31 s after it");
    tokio::time::sleep(Duration::from_secs(2)).await;

    let fast = service.watching();
    settle().await;
    assert_eq!(
        routes.reads(),
        3,
        "a fast watcher joining reads at once when the last read is over 2 s old"
    );
    tokio::time::sleep(Duration::from_millis(2_100)).await;
    assert_eq!(routes.reads(), 4, "then every 2 s");
    tokio::time::sleep(Duration::from_millis(2_100)).await;
    assert_eq!(routes.reads(), 5);

    drop(fast);
    settle().await;
    tokio::time::sleep(Duration::from_secs(10)).await;
    assert_eq!(routes.reads(), 5, "10 s after: back to 30 s");
    tokio::time::sleep(Duration::from_secs(21)).await;
    assert_eq!(routes.reads(), 6);
    assert!(
        service.view().route.is_some(),
        "the slow hold keeps the route"
    );

    drop(slow);
    settle().await;
    tokio::time::sleep(Duration::from_secs(60)).await;
    assert_eq!(routes.reads(), 6, "nobody watches");
    assert_eq!(service.view().route, None, "no stale route is kept");
}

/// A slow hold is not a fast watcher: the fast count stays 0, so the computer's volume is not
/// followed, and two slow holds read the route once.
#[tokio::test(start_paused = true)]
async fn a_slow_hold_does_not_count_as_a_fast_watcher() {
    let players = FakePlayers::new(Some(track("So What", None)));
    let routes = Counting::default();
    let service = service(&players, Some(&routes), covers());
    let _slow = service.watching_slow();
    settle().await;
    assert_eq!(service.watcher_count(), 0, "the fast count stays 0");
    let holds = service.slow_holds();
    let _more = holds.hold();
    settle().await;
    assert_eq!(service.watcher_count(), 0);
    assert_eq!(routes.reads(), 1, "two slow holds read once");
}

/// A slow watcher alone makes no volume read: only a fast one does.
#[tokio::test(start_paused = true)]
async fn a_slow_watcher_reads_no_volume() {
    let service = HostService::start(&HostConfig::default(), HostMode::Fake);
    let slow = service.watching_slow();
    settle().await;
    tokio::time::sleep(Duration::from_secs(5)).await;
    assert!(service.view().route.is_some(), "the route is read");
    assert_eq!(service.view().volume, None, "no volume is read");
    let fast = service.watching();
    settle().await;
    assert!(service.view().volume.is_some(), "a fast watcher reads it");
    drop(fast);
    drop(slow);
}

/// The fake route's setup: every line passes by default, the changed route names the sink's
/// width and the dither, and `SVOLDER_FAKE_CONFIG=fail` fails the rates, the forced rate and the
/// filter.
#[tokio::test]
async fn the_fake_routes_setup_lines() {
    use svolder_ipc::host::{SetupOutcome, SetupSummary, setup_check};
    let route = |changed, setup_fail| FakeRoute {
        display: "Gungnir 2".to_string(),
        changed,
        no_mpris: false,
        setup_fail,
        computer: None,
        sounding: None,
    };
    let check = |facts: &RouteFacts| setup_check(facts);
    let facts = route(false, false)
        .read(Some(track("x", None)))
        .await
        .expect("a route");
    let passing = check(&facts);
    assert_eq!(passing.summary, SetupSummary::Untouched, "{passing:?}");
    assert_eq!(passing.lines.len(), 7);

    let facts = route(true, false)
        .read(Some(track("x", None)))
        .await
        .expect("a route");
    let changed = check(&facts);
    let failing: Vec<(&str, &str)> = changed
        .lines
        .iter()
        .filter(|line| line.outcome == SetupOutcome::Fail)
        .map(|line| (line.key.as_str(), line.words.as_str()))
        .collect();
    assert_eq!(
        failing,
        [
            ("dither", "triangular"),
            ("format", "S16LE in use, S32LE available")
        ]
    );

    let facts = route(false, true)
        .read(Some(track("x", None)))
        .await
        .expect("a route");
    let failed = check(&facts);
    let failing: Vec<&str> = failed
        .lines
        .iter()
        .filter(|line| line.outcome == SetupOutcome::Fail)
        .map(|line| line.key.as_str())
        .collect();
    assert_eq!(failing, ["rates", "forced_rate", "filter"]);
    assert_eq!(failed.summary, SetupSummary::Changes(3));
}

/// `SVOLDER_FAKE_CONFIG=fail` (any case, blanks around) is the failing setup; anything else is not.
#[test]
fn the_fake_setup_knob_reads_fail() {
    assert!(!FakeKnobs::default().setup_fail);
    for (value, fails) in [
        ("fail", true),
        (" Fail ", true),
        ("", false),
        ("changed", false),
    ] {
        let knobs = FakeKnobs::from_knobs(|name| {
            (name == "SVOLDER_FAKE_CONFIG").then(|| value.to_string())
        });
        assert_eq!(knobs.setup_fail, fails, "{value:?}");
    }
}

/// The real route read fills the ALSA hop from the card's own files after reading the graph:
/// the sink of the fixture is on card 1, whose substream is open at S32_LE here.
#[tokio::test]
async fn the_real_route_read_fills_the_alsa_hop() {
    let fixtures =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../crates/svolder-host/tests");
    let dir = std::env::temp_dir().join(format!("svolderd-asound-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let sub = dir.join("asound/card1/pcm0p/sub0");
    std::fs::create_dir_all(&sub).unwrap();
    let playing = fixtures.join("fixtures/asound/playing/card3");
    std::fs::copy(playing.join("pcm0p/sub0/hw_params"), sub.join("hw_params")).unwrap();
    std::fs::copy(
        fixtures.join("fixtures/asound/idle/card3/stream0"),
        dir.join("asound/card1/stream0"),
    )
    .unwrap();
    let script = dir.join("pw-dump");
    std::fs::write(
        &script,
        format!(
            "#!/bin/sh\ncat '{}'\n",
            fixtures.join("fixtures/pw-dump/schiit-sink.json").display()
        ),
    )
    .unwrap();
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
    let routes = PwRoutes {
        dump: PwDump::new(script.clone()),
        asound: svolder_host::Asound::new(dir.join("asound")),
    };
    let facts = routes.read(None).await.expect("a route");
    let alsa = facts.setup.expect("setup").alsa.expect("an alsa sink");
    assert!(
        matches!(alsa.hw, svolder_host::HwState::Open(_)),
        "{alsa:?}"
    );
    assert!(alsa.kernel.is_some(), "{alsa:?}");
    let _ = std::fs::remove_dir_all(&dir);
}

/// A route reader that never answers.
struct Stalled;

#[async_trait]
impl Routes for Stalled {
    async fn read(&self, _player: Option<NowPlaying>) -> Option<RouteFacts> {
        std::future::pending().await
    }
}

/// A one-shot request whose route read stalls gives up after a second, with the route it had
/// (none) and the EQ view and volume the other reads gave: a stalled PipeWire costs the request
/// its route only.
#[tokio::test(start_paused = true)]
async fn a_stalled_route_read_costs_a_one_shot_request_its_route_only() {
    let players = FakePlayers::new(Some(track("So What", None)));
    let service = HostService::idle();
    let shared: Arc<dyn Players> = Arc::new(players);
    service.run_with(Parts {
        connect: found(shared),
        routes: Some(Arc::new(Stalled)),
        covers: covers(),
        helpers: Vec::new(),
        frames: Err("no capture in this test".to_string()),
        computer: Some(Arc::new(fake_computer("Gungnir 2", FakeEq::Live, 42, None))),
    });
    settle().await;
    let started = Instant::now();
    let view = service.view_now().await;
    assert!(
        started.elapsed() <= Duration::from_millis(1_100),
        "{:?}",
        started.elapsed()
    );
    assert_eq!(view.route, None);
    assert!(view.eq.is_some(), "the EQ view is still there");
    assert_eq!(view.volume.map(|volume| volume.pct), Some(42));
    assert!(service.eq_now().is_some());
}

/// With only a slow hold, which keeps a route up to 30 s old, a one-shot request reads anew; with
/// a fast one it takes the kept route.
#[tokio::test(start_paused = true)]
async fn a_one_shot_request_reads_anew_unless_a_fast_watcher_keeps_the_route() {
    let players = FakePlayers::new(Some(track("So What", None)));
    let routes = Counting::default();
    routes.sink_is("old");
    let service = service(&players, Some(&routes), covers());
    let slow = service.watching_slow();
    settle().await;
    assert_eq!(routes.reads(), 1);
    routes.sink_is("new");
    let sink = |view: HostView| {
        view.route
            .and_then(|route| route.sink)
            .map(|sink| sink.name)
    };
    assert_eq!(sink(service.view_now().await).as_deref(), Some("new"));
    assert_eq!(routes.reads(), 2, "the request read once more");

    let fast = service.watching();
    settle().await;
    let reads = routes.reads();
    service.view_now().await;
    assert_eq!(
        routes.reads(),
        reads,
        "a fast watcher keeps the route young"
    );
    drop((fast, slow));
}

/// A volume write while only a slow hold is held keeps nothing in the view: the slow hold does
/// not follow the volume.
#[tokio::test(start_paused = true)]
async fn a_volume_write_under_a_slow_hold_leaves_the_views_volume_empty() {
    let service = HostService::start(&HostConfig::default(), HostMode::Fake);
    let _slow = service.watching_slow();
    settle().await;
    service.host_volume(30).await.expect("the write");
    assert_eq!(service.view().volume, None);
    let _fast = service.watching();
    settle().await;
    service.host_volume(31).await.expect("the write");
    assert_eq!(service.view().volume.map(|volume| volume.pct), Some(31));
}

/// A sink whose read takes 900 ms.
struct SlowSink(FakeSink);

#[async_trait]
impl Sink for SlowSink {
    async fn read(&self) -> Option<SinkState> {
        tokio::time::sleep(Duration::from_millis(900)).await;
        self.0.read().await
    }
    async fn set_volume(&self, volume: f32) -> bool {
        self.0.set_volume(volume).await
    }
    async fn toggle_mute(&self) -> bool {
        self.0.toggle_mute().await
    }
    async fn set_mute(&self, muted: bool) -> bool {
        self.0.set_mute(muted).await
    }
}

/// A one-shot request runs the route read and the volume read together: a 900 ms volume read
/// beside a route read that stalls (given up at 1 s) takes about 1 s in all, not 1.9 s.
#[tokio::test(start_paused = true)]
async fn the_route_and_volume_reads_of_a_one_shot_request_run_together() {
    let players = FakePlayers::new(Some(track("So What", None)));
    let sink = FakeSink::new(Some(SinkState {
        volume: 0.42,
        muted: false,
        name: "Schiit".to_string(),
        target: None,
    }));
    let computer = Computer::new(Ok(Arc::new(SlowSink(sink))), Err("no pw-cli".to_string()));
    let service = HostService::idle();
    let shared: Arc<dyn Players> = Arc::new(players);
    service.run_with(Parts {
        connect: found(shared),
        routes: Some(Arc::new(Stalled)),
        covers: covers(),
        helpers: Vec::new(),
        frames: Err("no capture in this test".to_string()),
        computer: Some(Arc::new(computer)),
    });
    settle().await;
    let started = Instant::now();
    let view = service.view_now().await;
    assert!(
        started.elapsed() <= Duration::from_millis(1_200),
        "{:?}",
        started.elapsed()
    );
    assert_eq!(view.route, None);
    assert_eq!(view.volume.map(|volume| volume.pct), Some(42));
}

/// A route reader whose dump tells only that the computer's filter is in the path, as `pw-dump`
/// does: the stages are the daemon's to tell from the EQ view.
struct FilterInPath;

#[async_trait]
impl Routes for FilterInPath {
    async fn read(&self, _player: Option<NowPlaying>) -> Option<RouteFacts> {
        Some(RouteFacts {
            sink: Some(SinkFacts::default()),
            host_eq: true,
            ..RouteFacts::default()
        })
    }
}

/// The stages a route tells are never older than the EQ view the answer carries: a route read
/// while the crossfeed played and kept by a watcher does not say `crossfeed on` once the view says
/// it is off (a daemon resumed from a stop, a change inside the route's own period), in the view
/// everyone reads and in a one-shot request's.
#[tokio::test(start_paused = true)]
async fn a_kept_routes_stages_follow_the_eq_view_it_answers_with() {
    let mut parts = Parts::fake(FakeKnobs::default());
    // A chain a stream plays through, so the EQ view can prove it untouched once the stage is off.
    let params = FakeParams::new();
    params.set_output(Some(svolder_host::eq::live::OutputSink {
        name: "fake-sink".to_string(),
        description: None,
        rate_hz: Some(48_000),
    }));
    params.with_loudness_ports();
    params.set_playing(true);
    let control = EqControl::new(Arc::new(FakeChain::new()), Box::new(params), Keep::Memory);
    let computer = Arc::new(Computer::new(Err("no sink here".to_string()), Ok(control)));
    parts.computer = Some(Arc::clone(&computer));
    parts.routes = Some(Arc::new(FilterInPath));
    let service = HostService::idle();
    service.run_with(parts);
    let watcher = service.watching();
    settle().await;
    let crossfeed = |on| {
        computer.eq_op(
            HostEqOp::Crossfeed {
                on: Some(on),
                model: None,
                preset: None,
                amount_pct: None,
                crossover_hz: None,
                delay_ms: None,
                done: true,
            },
            &[],
            |_| Vec::new(),
            |_| async { Ok(()) },
        )
    };
    let says_crossfeed = |view: HostView| {
        view.route
            .expect("a route")
            .stages
            .is_some_and(|stages| stages.crossfeed)
    };
    crossfeed(true).await.expect("crossfeed on");
    pass(Duration::from_millis(500)).await;
    assert!(says_crossfeed(service.view()), "the kept route tells it");
    crossfeed(false).await.expect("crossfeed off");
    assert!(
        !says_crossfeed(service.view_now().await),
        "a one-shot request answers with the stages of its own EQ view"
    );
    // The climb ends and a look passes (inside a route period, the watcher held) before it is read.
    for _ in 0..60 {
        pass(Duration::from_millis(50)).await;
    }
    let view = service.view();
    let untouched = view
        .eq
        .as_ref()
        .is_some_and(|eq| eq.levels.as_ref().is_some_and(|levels| levels.untouched));
    assert!(
        untouched,
        "the EQ view says the chain is untouched once the climb is over"
    );
    assert!(
        view.route
            .as_ref()
            .and_then(|route| route.stages)
            .is_some_and(|stages| stages.untouched),
        "the route's stages carry the EQ view's `untouched`"
    );
    assert!(
        !says_crossfeed(service.view()),
        "the view everyone reads follows its EQ view, inside the route's period"
    );
    drop(watcher);
}

/// A route reader whose dump tells no filter in the path on its first read and the filter on
/// every read after (the chain came up in between); with `never`, no read ever tells it.
struct FilterAfterFirst {
    reads: std::sync::atomic::AtomicUsize,
    never: bool,
}

#[async_trait]
impl Routes for FilterAfterFirst {
    async fn read(&self, _player: Option<NowPlaying>) -> Option<RouteFacts> {
        let before = self.reads.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        Some(RouteFacts {
            sink: Some(SinkFacts::default()),
            host_eq: before > 0 && !self.never,
            ..RouteFacts::default()
        })
    }
}

/// A service following a chain a stream plays through, with `routes` for the route; the
/// crossfeed turned on once it is held by a watcher.
async fn crossfeed_on_over(routes: Arc<FilterAfterFirst>) -> (HostService, Watcher) {
    let mut parts = Parts::fake(FakeKnobs::default());
    let params = FakeParams::new();
    params.set_output(Some(svolder_host::eq::live::OutputSink {
        name: "fake-sink".to_string(),
        description: None,
        rate_hz: Some(48_000),
    }));
    params.with_loudness_ports();
    params.set_playing(true);
    let control = EqControl::new(Arc::new(FakeChain::new()), Box::new(params), Keep::Memory);
    let computer = Arc::new(Computer::new(Err("no sink here".to_string()), Ok(control)));
    parts.computer = Some(Arc::clone(&computer));
    parts.routes = Some(routes);
    let service = HostService::idle();
    service.run_with(parts);
    let watcher = service.watching();
    settle().await;
    computer
        .eq_op(
            HostEqOp::Crossfeed {
                on: Some(true),
                model: None,
                preset: None,
                amount_pct: None,
                crossover_hz: None,
                delay_ms: None,
                done: true,
            },
            &[],
            |_| Vec::new(),
            |_| async { Ok(()) },
        )
        .await
        .expect("crossfeed on");
    (service, watcher)
}

/// The EQ view cannot know the route: a reader that never finds the filter in the path (the
/// default sink moved, the stream plays straight to the sink) keeps the route without it however
/// the EQ view reads, in the view everyone reads and in a one-shot request's.
#[tokio::test(start_paused = true)]
async fn an_eq_view_does_not_put_a_filter_in_a_route_that_has_none() {
    let reader = Arc::new(FilterAfterFirst {
        reads: std::sync::atomic::AtomicUsize::new(0),
        never: true,
    });
    let (service, watcher) = crossfeed_on_over(reader).await;
    pass(Duration::from_millis(500)).await;
    let filtered = |view: HostView| view.route.expect("a route").host_eq;
    assert!(!filtered(service.view()), "the view everyone reads");
    assert!(!filtered(service.view_now().await), "a one-shot request's");
    drop(watcher);
}

/// A route read before the filter came up is read again as soon as the EQ view vouches for
/// stages, not at the next period: the crossfeed shows in the route inside `ROUTE_EVERY`.
#[tokio::test(start_paused = true)]
async fn the_route_is_read_again_at_once_when_the_eq_view_starts_to_vouch_for_stages() {
    let reader = Arc::new(FilterAfterFirst {
        reads: std::sync::atomic::AtomicUsize::new(0),
        never: false,
    });
    let (service, watcher) = crossfeed_on_over(reader).await;
    pass(Duration::from_millis(500)).await;
    assert!(ROUTE_EVERY > Duration::from_millis(500));
    let route = service.view().route.expect("a route");
    assert!(
        route.host_eq && route.stages.is_some_and(|stages| stages.crossfeed),
        "{route:?}"
    );
    drop(watcher);
}

/// The followed player's genres reach the view a page and a TUI are told; none is an empty list.
#[test]
fn the_playing_view_carries_the_genres() {
    let said = NowPlaying {
        genre: vec!["Jazz".to_string(), "Bebop".to_string()],
        ..track("So What", None)
    };
    assert_eq!(playing_of(&said, None).genre, vec!["Jazz", "Bebop"]);
    assert!(playing_of(&track("So What", None), None).genre.is_empty());
}
