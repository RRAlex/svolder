// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use std::sync::atomic::{AtomicUsize, Ordering};

use async_trait::async_trait;
use futures::stream::{self, BoxStream};
use ratatui::Terminal;
use svolder_host::fake::{CaptureCall, FakeCapture, FakeFrames, FakePlayers, FakeSink};
use svolder_host::{NoBus, Status};

use crate::tui::decoration::title::TITLE_PERIOD;
use crate::wizard::fake::FakeEffects;

use super::super::test_support::*;
use super::super::*;
use super::*;

/// Run the loop on `watching` with `script` as its input, until the script quits it.
async fn run(
    watching: Watching,
    script: BoxStream<'static, std::io::Result<crossterm::event::Event>>,
) -> LoopEnd {
    let (end, _) = looped(watching, script).await;
    assert_eq!(end.code, 0, "{:?}", end.why);
    end
}

/// While the device screen shows, the sink is read once a second — the first read at once
/// — and the players are followed from the moment the bus answers: nothing is written to
/// the sink and nothing is pressed on a player without a key asking for it.
#[tokio::test(start_paused = true)]
async fn the_sink_is_read_every_second_and_nothing_is_asked_without_a_key() {
    let (backend, _gate, app) = fake(SHORT_DEADLINE).await;
    let sink = FakeSink::new(Some(sink_state(0.54, false)));
    let players = FakePlayers::new(Some(track("So What", Status::Playing)));
    let mut watching = watching(backend, app, None);
    host_on(&mut watching, &sink, finds(players.clone()));

    let end = run(watching, quit_after(Duration::from_millis(3_500))).await;

    assert_eq!(
        sink.reads(),
        4,
        "not one read a second from the first frame on"
    );
    assert_eq!(sink.writes(), [], "the sink was written to with no key");
    assert_eq!(players.presses(), [], "a player was pressed with no key");
    let host = &end.watching.app.host;
    assert_eq!(host.sink, Some(sink_state(0.54, false)));
    assert!(host.bus, "the bus that answered is not followed");
    assert_eq!(host.playing, Some(track("So What", Status::Playing)));
    end.watching.close().await;
}

/// Off the device screen the sink is not read at all, and back on it it is read at once.
#[tokio::test(start_paused = true)]
async fn the_sink_is_read_only_while_the_device_screen_shows() {
    let (backend, _gate, mut app) = fake(SHORT_DEADLINE).await;
    app.show(Screen::Telemetry);
    let sink = FakeSink::new(Some(sink_state(0.54, false)));
    let mut watching = watching(backend, app, None);
    host_on(&mut watching, &sink, no_bus());
    let script = Box::pin(
        stream::once(async {
            tokio::time::sleep(Duration::from_millis(2_500)).await;
            Ok(crossterm::event::Event::Key(
                crossterm::event::KeyCode::Esc.into(),
            ))
        })
        .chain(quit_after(Duration::from_millis(500))),
    );

    let end = run(watching, script).await;

    assert_eq!(
        sink.reads(),
        1,
        "the sink was read off the device screen, or not at once back on it"
    );
    assert_eq!(end.watching.app.host.sink, Some(sink_state(0.54, false)));
    assert!(
        !end.watching.app.host.bus,
        "a bus that never answered is followed"
    );
    end.watching.close().await;
}

/// With `[tui] host_audio` off nothing of the host is read, and the players are not even
/// looked for.
#[tokio::test(start_paused = true)]
async fn with_host_audio_off_nothing_of_the_host_is_read_or_looked_for() {
    let (backend, _gate, mut app) = fake(SHORT_DEADLINE).await;
    app.tui.host_audio = false;
    let sink = FakeSink::new(Some(sink_state(0.54, false)));
    let looked = Arc::new(AtomicUsize::new(0));
    let counted = Arc::clone(&looked);
    let connect: Connect = Box::new(move || {
        counted.fetch_add(1, Ordering::SeqCst);
        Box::pin(async { Err(NoBus::Absent) })
    });
    let mut watching = watching(backend, app, None);
    host_on(&mut watching, &sink, connect);

    let end = run(watching, quit_after(Duration::from_secs(3))).await;

    assert_eq!(sink.reads(), 0, "the sink was read with host audio off");
    assert_eq!(
        looked.load(Ordering::SeqCst),
        0,
        "the players were looked for"
    );
    assert_eq!(end.watching.app.host.sink, None);
    end.watching.close().await;
}

/// The players are looked for once per session, the first time host audio shows: never
/// while it does not, and never again after.
#[tokio::test(start_paused = true)]
async fn the_players_are_looked_for_once_the_first_time_host_audio_shows() {
    let (backend, _gate, mut app) = fake(SHORT_DEADLINE).await;
    app.host.linked = true;
    app.tui.host_audio = false;
    let looked = Arc::new(AtomicUsize::new(0));
    let counted = Arc::clone(&looked);
    let connect: Connect = Box::new(move || {
        counted.fetch_add(1, Ordering::SeqCst);
        Box::pin(async { Err(NoBus::Absent) })
    });
    let mut link = HostLink::over(None, connect);
    link.wake(&app);
    assert_eq!(
        looked.load(Ordering::SeqCst),
        0,
        "looked for with host audio off"
    );
    app.tui.host_audio = true;
    link.wake(&app);
    link.wake(&app);
    assert_eq!(
        looked.load(Ordering::SeqCst),
        1,
        "not looked for exactly once"
    );
    assert!(link.connecting.is_some());
    drop(backend);
}

/// What the followed player plays is followed as it changes, and once the bus goes the
/// Now playing row has nothing left to say.
#[tokio::test(start_paused = true)]
async fn what_the_player_plays_is_followed_until_the_bus_goes() {
    let (backend, _gate, app) = fake(SHORT_DEADLINE).await;
    let sink = FakeSink::new(Some(sink_state(0.54, false)));
    let players = FakePlayers::new(Some(track("So What", Status::Playing)));
    let mut watching = watching(backend, app, None);
    host_on(&mut watching, &sink, finds(players.clone()));
    let held = players.clone();
    let changes = tokio::spawn(async move {
        tokio::time::sleep(Duration::from_secs(1)).await;
        held.set(Some(track("Blue in Green", Status::Paused)));
    });

    let end = run(watching, quit_after(Duration::from_secs(2))).await;
    changes.await.expect("the player changed");
    assert_eq!(
        end.watching.app.host.playing,
        Some(track("Blue in Green", Status::Paused)),
        "the new track was not followed"
    );

    let mut watching = end.watching;
    players.lose();
    let lost = run(watching, quit_after(Duration::from_secs(1))).await;
    watching = lost.watching;
    assert!(!watching.app.host.bus, "a bus that went is still followed");
    assert_eq!(watching.app.host.playing, None);
    assert!(watching.host.changes.is_none() && watching.host.players.is_none());
    watching.close().await;
}

/// A bus that was found and goes away is looked for again every 10 s, as often as it takes, and
/// the Now playing row follows the players on the next bus; one that is back is not looked for.
#[tokio::test(start_paused = true)]
async fn a_bus_that_goes_away_is_looked_for_again_every_10_s() {
    let (backend, _gate, app) = fake(SHORT_DEADLINE).await;
    let sink = FakeSink::new(Some(sink_state(0.54, false)));
    let first = FakePlayers::new(Some(track("So What", Status::Playing)));
    let second = FakePlayers::new(Some(track("Blue in Green", Status::Playing)));
    let looked = Arc::new(AtomicUsize::new(0));
    let (counted, held, next) = (Arc::clone(&looked), first.clone(), second.clone());
    let connect: Connect = Box::new(move || {
        // the bus is back on the third look, not the second
        let found = match counted.fetch_add(1, Ordering::SeqCst) {
            0 => Ok(Arc::new(held.clone()) as Arc<dyn Players>),
            2 => Ok(Arc::new(next.clone()) as Arc<dyn Players>),
            _ => Err(NoBus::Absent),
        };
        Box::pin(async move { found })
    });
    let mut watching = watching(backend, app, None);
    host_on(&mut watching, &sink, connect);

    watching = run(watching, quit_after(Duration::from_secs(25)))
        .await
        .watching;
    assert_eq!(
        looked.load(Ordering::SeqCst),
        1,
        "a bus still there was looked for"
    );
    first.lose();
    watching = run(watching, quit_after(Duration::from_secs(5)))
        .await
        .watching;
    assert!(!watching.app.host.bus && watching.app.host.playing.is_none());
    assert_eq!(looked.load(Ordering::SeqCst), 1, "looked for before 10 s");
    watching = run(watching, quit_after(Duration::from_secs(6)))
        .await
        .watching;
    assert_eq!(looked.load(Ordering::SeqCst), 2);
    assert!(!watching.app.host.bus, "a look that found none found a bus");
    watching = run(watching, quit_after(Duration::from_secs(10)))
        .await
        .watching;
    assert_eq!(looked.load(Ordering::SeqCst), 3);
    assert_eq!(
        watching.app.host.playing,
        Some(track("Blue in Green", Status::Playing)),
        "the next bus's players were not followed"
    );
    for _ in 0..3 {
        watching = run(watching, quit_after(Duration::from_secs(10)))
            .await
            .watching;
    }
    assert_eq!(
        looked.load(Ordering::SeqCst),
        3,
        "a bus that is back was looked for"
    );
    watching.close().await;
}

/// A bus that was never found is not looked for again: only a reload of the session would.
#[tokio::test(start_paused = true)]
async fn a_bus_never_found_is_not_looked_for_again() {
    let (backend, _gate, app) = fake(SHORT_DEADLINE).await;
    let sink = FakeSink::new(Some(sink_state(0.54, false)));
    let looked = Arc::new(AtomicUsize::new(0));
    let counted = Arc::clone(&looked);
    let connect: Connect = Box::new(move || {
        counted.fetch_add(1, Ordering::SeqCst);
        Box::pin(async { Err(NoBus::Absent) })
    });
    let mut watching = watching(backend, app, None);
    host_on(&mut watching, &sink, connect);
    for _ in 0..3 {
        watching = run(watching, quit_after(Duration::from_secs(10)))
            .await
            .watching;
    }
    assert_eq!(looked.load(Ordering::SeqCst), 1);
    watching.close().await;
}

/// A bus that took the connection and has not answered is looked for again every 10 s even though
/// none was found yet, until it answers: a look refused only because an earlier one still waits
/// on it is not the end of the search.
#[tokio::test(start_paused = true)]
async fn a_bus_that_has_not_answered_is_looked_for_again_until_it_does() {
    let (backend, _gate, app) = fake(SHORT_DEADLINE).await;
    let sink = FakeSink::new(Some(sink_state(0.54, false)));
    let players = FakePlayers::new(Some(track("So What", Status::Playing)));
    let looked = Arc::new(AtomicUsize::new(0));
    let (counted, held) = (Arc::clone(&looked), players.clone());
    let connect: Connect = Box::new(move || {
        // silent on the first two looks, answering on the third
        let found = match counted.fetch_add(1, Ordering::SeqCst) {
            0 | 1 => Err(NoBus::Silent),
            _ => Ok(Arc::new(held.clone()) as Arc<dyn Players>),
        };
        Box::pin(async move { found })
    });
    let mut watching = watching(backend, app, None);
    host_on(&mut watching, &sink, connect);

    watching = run(watching, quit_after(Duration::from_secs(5)))
        .await
        .watching;
    assert_eq!(looked.load(Ordering::SeqCst), 1, "the first look");
    assert_eq!(watching.app.host.playing, None);
    watching = run(watching, quit_after(Duration::from_secs(10)))
        .await
        .watching;
    assert_eq!(looked.load(Ordering::SeqCst), 2, "the second look, 10 s on");
    watching = run(watching, quit_after(Duration::from_secs(10)))
        .await
        .watching;
    assert_eq!(looked.load(Ordering::SeqCst), 3, "the third look, 10 s on");
    assert_eq!(
        watching.app.host.playing.as_ref().map(|n| n.title.as_str()),
        Some("So What"),
        "the bus that answered is followed"
    );
    for _ in 0..2 {
        watching = run(watching, quit_after(Duration::from_secs(15)))
            .await
            .watching;
    }
    assert_eq!(
        looked.load(Ordering::SeqCst),
        3,
        "a bus that answered was looked for"
    );
    watching.close().await;
}

/// A bus that took the connection and then, on a later look, is not there is still looked for
/// every 10 s: a bus once seen is not given up.
#[tokio::test(start_paused = true)]
async fn a_silent_bus_that_then_looks_absent_is_still_looked_for() {
    let (backend, _gate, app) = fake(SHORT_DEADLINE).await;
    let sink = FakeSink::new(Some(sink_state(0.54, false)));
    let looked = Arc::new(AtomicUsize::new(0));
    let counted = Arc::clone(&looked);
    let connect: Connect = Box::new(move || {
        let found = match counted.fetch_add(1, Ordering::SeqCst) {
            0 => Err(NoBus::Silent),
            _ => Err(NoBus::Absent),
        };
        Box::pin(async move { found })
    });
    let mut watching = watching(backend, app, None);
    host_on(&mut watching, &sink, connect);
    for _ in 0..3 {
        watching = run(watching, quit_after(Duration::from_secs(10)))
            .await
            .watching;
    }
    assert!(
        looked.load(Ordering::SeqCst) >= 3,
        "gave up after {} looks",
        looked.load(Ordering::SeqCst)
    );
    watching.close().await;
}

/// While host audio is off the bus is not looked for, and no timer runs for it: the look that came
/// due is made the moment host audio shows again.
#[tokio::test(start_paused = true)]
async fn the_look_that_comes_due_with_host_audio_off_waits_for_it_to_show() {
    let (backend, _gate, app) = fake(SHORT_DEADLINE).await;
    let sink = FakeSink::new(Some(sink_state(0.54, false)));
    let looked = Arc::new(AtomicUsize::new(0));
    let counted = Arc::clone(&looked);
    let connect: Connect = Box::new(move || {
        counted.fetch_add(1, Ordering::SeqCst);
        Box::pin(async { Err(NoBus::Silent) })
    });
    let mut watching = watching(backend, app, None);
    host_on(&mut watching, &sink, connect);

    watching = run(watching, quit_after(Duration::from_secs(5)))
        .await
        .watching;
    assert_eq!(looked.load(Ordering::SeqCst), 1, "the first look");
    assert!(
        watching.host.redial.is_some(),
        "the next look is waited for"
    );

    // Host audio goes off before the look is due.
    watching.app.tui.host_audio = false;
    for _ in 0..3 {
        watching = run(watching, quit_after(Duration::from_secs(20)))
            .await
            .watching;
    }
    assert_eq!(
        looked.load(Ordering::SeqCst),
        1,
        "looked with host audio off"
    );
    assert!(
        watching.host.redial.is_none(),
        "a timer keeps running for nothing while host audio is off"
    );

    // And on again: the look that was due is made at once, and the retries go on.
    watching.app.tui.host_audio = true;
    watching = run(watching, quit_after(Duration::from_secs(1)))
        .await
        .watching;
    assert_eq!(
        looked.load(Ordering::SeqCst),
        2,
        "the look owed was not made"
    );
    watching = run(watching, quit_after(Duration::from_secs(10)))
        .await
        .watching;
    assert_eq!(
        looked.load(Ordering::SeqCst),
        3,
        "the retries did not go on"
    );
    watching.close().await;
}

/// The loop's own futures, measured as the test thread's 2 MB stack feels them: what a poll of
/// the whole loop, or of the step that keeps the daemon's feed in line, holds on it. The sizes
/// are of this debug build; a future that outgrows its bound wants what it holds across an
/// await boxed or built in a function of its own (`ask_again`), not the bound raised. The canary
/// is `a_key_on_host_volume_reaches_the_sink_and_a_press_on_next_the_player`, which overflowed
/// first when they grew.
#[tokio::test]
async fn the_loops_futures_stay_small() {
    let (backend, _gate, app) = fake(SHORT_DEADLINE).await;
    let mut watching = watching(backend, app, None);
    let step = super::super::events::match_host_feed(&mut watching);
    let step_size = std::mem::size_of_val(&step);
    drop(step);

    let (recorder, _frames) = Recorder::new(SIZE.0, SIZE.1);
    let mut terminal = Terminal::new(recorder).expect("a test terminal opens");
    let mut mouse = SpyMouse::default();
    let adds = Adds {
        effects: FakeEffects::healthy(),
    };
    let opener = opener_over(never_opens());
    let mut meter = title();
    let looping = event_loop(LoopParts {
        opener: &opener,
        adder: &adds,
        watching,
        terminal: &mut terminal,
        events: quit_after(Duration::from_secs(1)),
        mouse: &mut mouse,
        title: &mut meter,
        look: look(),
    });
    let loop_size = std::mem::size_of_val(&looping);
    drop(looping);
    for (name, size, bound) in [
        ("the loop", loop_size, 12 * 1024),
        ("the feed step", step_size, 1024),
    ] {
        assert!(
            size <= bound,
            "{name}'s future is {size} bytes, over {bound}: box what it holds across an await"
        );
    }
    // The handlers the loop boxes are allocated on every event they carry out: the largest one
    // that a short run of the loop (a key, the ticks, the quit) boxed is bounded too.
    let (backend, _gate, app) = fake(SHORT_DEADLINE).await;
    let ran = super::super::test_support::watching(backend, app, None);
    let end = run(ran, quit_after(Duration::from_millis(50))).await;
    end.watching.close().await;
    let largest = crate::tui::run::LARGEST_BOXED.load(Ordering::Relaxed);
    assert!(
        (1..=HANDLER_BOUND).contains(&largest),
        "the largest boxed handler future is {largest} bytes, over {HANDLER_BOUND}: split it"
    );
}

/// The most a boxed handler's future may be: about a quarter more than the largest is now.
const HANDLER_BOUND: usize = 52 * 1024;

/// A sink that takes ten seconds to answer each read.
struct SlowSink {
    /// How many reads were started.
    reads: Arc<AtomicUsize>,
}

#[async_trait]
impl Sink for SlowSink {
    async fn read(&self) -> Option<SinkState> {
        self.reads.fetch_add(1, Ordering::SeqCst);
        tokio::time::sleep(Duration::from_secs(10)).await;
        Some(sink_state(0.54, false))
    }

    async fn set_volume(&self, _volume: f32) -> bool {
        true
    }

    async fn step_volume(&self, _percent: i16) -> bool {
        true
    }

    async fn toggle_mute(&self) -> bool {
        true
    }

    async fn set_mute(&self, _muted: bool) -> bool {
        true
    }
}

/// A read that takes its time holds up no frame and no key, and no read is asked for
/// while one is still on its way: the loop quits when asked, with the one read started.
#[tokio::test(start_paused = true)]
async fn a_slow_read_holds_up_nothing_and_is_never_piled_on() {
    let (backend, _gate, mut app) = fake(SHORT_DEADLINE).await;
    app.host.linked = true;
    let reads = Arc::new(AtomicUsize::new(0));
    let mut watching = watching(backend, app, None);
    let sink = SlowSink {
        reads: Arc::clone(&reads),
    };
    watching.host = HostLink::over(Some(Arc::new(sink)), no_bus());
    let started = tokio::time::Instant::now();

    let end = run(watching, quit_after(Duration::from_secs(3))).await;

    assert!(
        started.elapsed() < Duration::from_secs(4),
        "the loop waited on the read: {:?}",
        started.elapsed()
    );
    assert_eq!(
        reads.load(Ordering::SeqCst),
        1,
        "reads were piled on a slow one"
    );
    assert_eq!(
        end.watching.host.outstanding, 1,
        "reads were queued behind a slow one"
    );
    assert_eq!(end.watching.app.host.sink, None, "no read has answered yet");
    end.watching.close().await;
}

/// One key press as a terminal reports it.
fn press(code: crossterm::event::KeyCode) -> std::io::Result<crossterm::event::Event> {
    Ok(crossterm::event::Event::Key(code.into()))
}

/// `presses`, once the loop has had `after` to read the sink, then a quit a second later.
fn pressed_after(
    after: Duration,
    presses: Vec<std::io::Result<crossterm::event::Event>>,
) -> BoxStream<'static, std::io::Result<crossterm::event::Event>> {
    Box::pin(
        stream::once(async move {
            tokio::time::sleep(after).await;
            stream::iter(presses)
        })
        .flatten()
        .chain(quit_after(Duration::from_secs(1))),
    )
}

/// `→` twice and `Space` on the computer's volume reach the sink as two steps of 1 % and a mute, in
/// the order they were pressed: the second step follows on from the first even before the
/// sink has answered it.
#[tokio::test(start_paused = true)]
async fn the_keys_on_host_volume_reach_the_sink_in_order() {
    use crossterm::event::KeyCode;
    use svolder_host::fake::SinkWrite;

    let (backend, _gate, app) = fake(SHORT_DEADLINE).await;
    let sink = FakeSink::new(Some(sink_state(0.54, false)));
    let mut watching = watching(backend, app, None);
    host_on(&mut watching, &sink, no_bus());
    on_the_computer_side(&mut watching);
    let keys = vec![
        press(KeyCode::Right),
        press(KeyCode::Right),
        press(KeyCode::Char(' ')),
    ];

    let end = run(watching, pressed_after(Duration::from_millis(500), keys)).await;

    assert_eq!(
        sink.writes(),
        [
            SinkWrite::Volume(0.55),
            SinkWrite::Volume(0.56),
            SinkWrite::Mute(true)
        ]
    );
    let host = &end.watching.app.host;
    assert_eq!(
        host.sink,
        Some(sink_state(0.56, true)),
        "the answers were not read"
    );
    assert_eq!(host.asked, None, "the ask outlived its answer");
    end.watching.close().await;
}

/// The computer's sink once the loop has ended, where another hand (a media key, the desktop's
/// slider) set it to `hand` between two reads of it, and `key` was pressed once before the next
/// read, with 80 % and no mute still on the screen.
async fn pressed_after_another_hand(hand: SinkState, key: char) -> SinkState {
    pressed_after_another_hand_showing(0.80, hand, key).await
}

/// [`pressed_after_another_hand`] with `shown` still on the screen.
async fn pressed_after_another_hand_showing(shown: f32, hand: SinkState, key: char) -> SinkState {
    let (backend, _gate, app) = fake(SHORT_DEADLINE).await;
    let sink = FakeSink::new(Some(sink_state(shown, false)));
    let mut watching = watching(backend, app, None);
    host_on(&mut watching, &sink, no_bus());
    on_the_computer_side(&mut watching);
    let turned = sink.clone();
    let keys = stream::once(async move {
        tokio::time::sleep(Duration::from_millis(1_200)).await;
        turned.set(Some(hand));
        press(crossterm::event::KeyCode::Char(key))
    })
    .chain(quit_after(Duration::from_secs(1)));

    let end = run(watching, Box::pin(keys)).await;
    end.watching.close().await;
    sink.state().expect("a sink")
}

#[tokio::test(start_paused = true)]
async fn minus_after_another_hand_turned_the_computer_down_does_not_turn_it_up() {
    let volume = pressed_after_another_hand(sink_state(0.20, false), '-')
        .await
        .volume;
    assert!(
        volume <= 0.20,
        "one press of - took the computer from 0.20 up to {volume:.2}"
    );
}

#[tokio::test(start_paused = true)]
async fn plus_after_another_hand_turned_the_computer_down_is_one_step_from_where_it_is() {
    let volume = pressed_after_another_hand(sink_state(0.20, false), '+')
        .await
        .volume;
    assert!(
        volume <= 0.215,
        "one press of + took the computer from 0.20 up to {volume:.2}"
    );
}

/// The screen says 0 % and another hand has turned the computer up: `-` still lowers it.
#[tokio::test(start_paused = true)]
async fn minus_at_a_shown_zero_lowers_a_computer_turned_up_meanwhile() {
    let volume = pressed_after_another_hand_showing(0.0, sink_state(0.50, false), '-')
        .await
        .volume;
    assert!(
        volume < 0.50,
        "one press of - left the computer at {volume:.2}"
    );
}

#[tokio::test(start_paused = true)]
async fn m_after_another_hand_muted_the_computer_does_not_unmute_it() {
    let muted = pressed_after_another_hand(sink_state(0.80, true), 'm')
        .await
        .muted;
    assert!(
        muted,
        "m was pressed on a screen that said no mute, and the sound came back"
    );
}

/// `→` on the computer's volume reaches the sink and `Enter` on `▶▶` reaches the followed player,
/// and a click on `▶` presses it too; nothing else reaches either — every write and press
/// is one a key or a click asked for.
#[tokio::test(start_paused = true)]
async fn a_key_on_host_volume_reaches_the_sink_and_a_press_on_next_the_player() {
    use crossterm::event::{KeyCode, MouseButton, MouseEvent, MouseEventKind};
    use svolder_host::Button;
    use svolder_host::fake::SinkWrite;

    let (backend, _gate, mut app) = fake(SHORT_DEADLINE).await;
    app.mouse = true;
    let own = app.rows().len();
    let sink = FakeSink::new(Some(sink_state(0.54, false)));
    let players = FakePlayers::new(Some(track("So What", Status::Playing)));
    let mut watching = watching(backend, app, None);
    host_on(&mut watching, &sink, finds(players.clone()));
    let volume = on_the_computer_side(&mut watching);
    let mut keys = vec![press(KeyCode::Right)];
    keys.extend((volume..own).map(|_| press(KeyCode::Down)));
    keys.extend((0..3).map(|_| press(KeyCode::Right)));
    keys.push(press(KeyCode::Enter));
    // `▶`, the Transport row's second button on the 80×24 frame, at column 21.
    keys.push(Ok(crossterm::event::Event::Mouse(MouseEvent {
        kind: MouseEventKind::Down(MouseButton::Left),
        column: 21,
        row: 14,
        modifiers: crossterm::event::KeyModifiers::NONE,
    })));

    let end = run(watching, pressed_after(Duration::from_millis(500), keys)).await;

    assert_eq!(sink.writes(), [SinkWrite::Volume(0.55)]);
    assert_eq!(players.presses(), [Button::Next, Button::Play]);
    assert_eq!(
        end.watching.app.toast().map(|toast| toast.text.clone()),
        None,
        "{:?}",
        end.watching.app.toast().map(|toast| toast.text.clone())
    );
    end.watching.close().await;
}

/// A press with no player to take it reaches no player, and the key line says so.
#[tokio::test(start_paused = true)]
async fn a_press_with_no_player_reaches_nothing_and_says_so() {
    use crossterm::event::KeyCode;

    let (backend, _gate, app) = fake(SHORT_DEADLINE).await;
    let own = app.rows().len();
    let sink = FakeSink::new(Some(sink_state(0.54, false)));
    let players = FakePlayers::new(None);
    let mut watching = watching(backend, app, None);
    host_on(&mut watching, &sink, finds(players.clone()));
    let mut keys: Vec<_> = (0..own + 1).map(|_| press(KeyCode::Down)).collect();
    keys.push(press(KeyCode::Enter));

    let events = pressed_after(Duration::from_millis(500), keys);
    let (end, frames) = looped(watching, events).await;

    assert_eq!(
        players.presses(),
        [],
        "a press went to a bus with no player"
    );
    assert_eq!(sink.writes(), []);
    assert!(
        any_frame(&drawn(&frames), " no player"),
        "the key line never said there is no player"
    );
    end.watching.close().await;
}

/// A host intent that arrives while host audio is off asks nothing of the sink and
/// presses nothing on a player.
#[tokio::test(start_paused = true)]
async fn nothing_reaches_the_sink_while_host_audio_is_off() {
    let (backend, _gate, mut app) = fake(SHORT_DEADLINE).await;
    app.tui.host_audio = false;
    let sink = FakeSink::new(Some(sink_state(0.54, false)));
    let players = FakePlayers::new(Some(track("So What", Status::Playing)));
    let mut watching = watching(backend, app, None);
    host_on(&mut watching, &sink, no_bus());
    // Found as they would be had host audio shown earlier in the session.
    let found = players.clone();
    watching
        .host
        .found(Ok(Arc::new(found) as Arc<dyn Players>), &mut watching.app);
    for intent in [
        Intent::HostVolume(56),
        Intent::HostMute,
        Intent::HostPress(svolder_host::Button::Next),
    ] {
        watching = taken(intent, &opener_over(never_opens()), watching, &mut look()).await;
    }
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(
        sink.writes(),
        [],
        "the sink was written with host audio off"
    );
    assert_eq!(
        players.presses(),
        [],
        "a player was pressed with host audio off"
    );
    assert!(!watching.host.waiting());
    watching.close().await;
}

/// Under `SVOLDER_HOST=off` the session reaches nothing: no sink, no players to look for,
/// and nothing to capture.
#[test]
fn under_svolder_host_off_the_session_reaches_nothing() {
    let link = HostLink::session(true);
    assert!(link.ops.is_none() && link.states.is_none() && link.poll.is_none());
    assert!(link.connect.is_none(), "the players would be looked for");
    assert!(
        link.capture.is_none(),
        "the sink's monitor would be captured"
    );
}

/// An app on the Gungnir 2, a DAC, linked to a host whose default sink has read, naming
/// the node a capture of its monitor targets.
fn dac() -> App {
    let profile = svolder_profiles::Registry::builtin()
        .expect("the built-in profiles load")
        .get("gungnir2-v2")
        .expect("gungnir2-v2 is built in")
        .clone();
    let mut app = App::new(
        profile,
        "gungnir".into(),
        &svolder_ipc::TuiConfig::default(),
        Vec::new(),
    );
    app.host.linked = true;
    app.host.fold_read(Some(sink_state(0.54, false)), true);
    app
}

/// The capture of the sink `sink_state` names.
fn usb() -> CaptureCall {
    CaptureCall::Start("alsa_output.usb-dac".into())
}

/// The sink is read on the poll's clock while the Visualizer tab shows too, not on the device
/// screen alone: a tab opened before the first read would otherwise never learn the sink, and its
/// capture would never start.
#[test]
fn the_sink_is_polled_while_the_visualizer_tab_shows() {
    let mut link = HostLink::none();
    let (ops, _asked) = mpsc::unbounded_channel();
    link.ops = Some(ops);
    let mut app = dac();
    app.screen = Screen::Device;
    assert!(link.polls(&app), "not polled on the device screen");
    app.screen = Screen::Visualizer;
    assert!(link.polls(&app), "not polled on the Visualizer tab");
    app.screen = Screen::Tone;
    assert!(!link.polls(&app), "polled on a screen that needs no sink");
}

/// The demo's daemon ending for good ends the TUI's own capture too, and nothing starts it again:
/// the daemon's frames were the row's source, and no daemon is coming back to take it over from
/// a loop that would analyse the host in-process for the rest of the run.
#[test]
fn a_demo_daemon_that_is_gone_leaves_no_own_capture_running() {
    let capture = FakeCapture::new();
    let mut link = HostLink::none().with_capture(Box::new(capture.clone()));
    let mut app = dac();
    link.steer(&mut app);
    assert_eq!(capture.calls(), [usb()], "the own capture runs before");

    app.session.daemon_gone = true;
    link.steer(&mut app);
    link.steer(&mut app);
    assert_eq!(
        capture.calls(),
        [usb(), CaptureCall::Stop],
        "the own capture was not stopped once, or started again"
    );
    assert!(!app.host.capturing);
}

/// The capture runs while something wants a level no meter streams — the title meter, the
/// breathing borders — and host audio shows, on the node the default sink named: it moves
/// with the sink, and stops when the switches go off, when the sink names no node, and
/// when a meter of the device's starts to stream.
#[test]
fn the_capture_follows_the_switches_the_sink_and_the_meters() {
    let capture = FakeCapture::new();
    let mut link = HostLink::none().with_capture(Box::new(capture.clone()));
    let mut app = dac();
    link.steer(&mut app);
    link.steer(&mut app);
    assert_eq!(
        capture.calls(),
        [usb()],
        "not started once, for the title meter"
    );
    assert!(app.host.capturing);

    app.tui.title_meter = false;
    link.steer(&mut app);
    assert!(!app.host.capturing, "running with nothing wanting a level");
    app.breathing = true;
    link.steer(&mut app);
    app.tui.host_audio = false;
    link.steer(&mut app);
    app.tui.host_audio = true;
    link.steer(&mut app);
    let mut other = sink_state(0.54, false);
    other.target = Some("hdmi-out".into());
    app.host.fold_read(Some(other), true);
    link.steer(&mut app);
    let mut unnamed = sink_state(0.54, false);
    unnamed.target = None;
    app.host.fold_read(Some(unnamed), true);
    link.steer(&mut app);
    app.host.fold_read(Some(sink_state(0.54, false)), true);
    link.steer(&mut app);
    app.profile = svolder_profiles::Registry::builtin()
        .expect("the built-in profiles load")
        .get("fake-amp")
        .expect("fake-amp is built in")
        .clone();
    let meter = svolder_ipc::ValueObject {
        heard_at_ms: None,
        kept: false,
        on_way: None,
        id: "20.1".into(),
        key: None,
        label: "Meter".into(),
        value_type: "u16".into(),
        raw: serde_json::json!(900),
        display: "900".into(),
        value: None,
        unit: None,
    };
    app.apply(
        crate::backend::Update::Status(meter),
        std::time::Instant::now(),
    );
    link.steer(&mut app);

    assert_eq!(
        capture.calls(),
        [
            usb(),
            CaptureCall::Stop,
            usb(),
            CaptureCall::Stop,
            usb(),
            CaptureCall::Start("hdmi-out".into()),
            CaptureCall::Stop,
            usb(),
            CaptureCall::Stop,
        ]
    );
    assert!(!app.host.capturing, "running while the meters stream");
}

/// With nothing wanting a level, the capture runs for the Spectrum row alone, while the
/// frame last drawn put it on the screen — and on an amp whose meters stream, which keep
/// the level, the row still has it run.
#[test]
fn the_capture_runs_for_the_spectrum_row_while_it_is_on_the_screen() {
    let capture = FakeCapture::new();
    let mut link = HostLink::none().with_capture(Box::new(capture.clone()));
    let mut app = dac();
    app.tui.title_meter = false;
    link.steer(&mut app);
    assert_eq!(
        capture.calls(),
        [],
        "started with nothing on the screen for it"
    );
    app.host.spectrum_on_screen = true;
    link.steer(&mut app);
    app.host.spectrum_on_screen = false;
    link.steer(&mut app);
    app.host.spectrum_on_screen = true;
    link.steer(&mut app);
    app.profile = svolder_profiles::Registry::builtin()
        .expect("the built-in profiles load")
        .get("fake-amp")
        .expect("fake-amp is built in")
        .clone();
    let meter = svolder_ipc::ValueObject {
        heard_at_ms: None,
        kept: false,
        on_way: None,
        id: "20.1".into(),
        key: None,
        label: "Meter".into(),
        value_type: "u16".into(),
        raw: serde_json::json!(900),
        display: "900".into(),
        value: None,
        unit: None,
    };
    app.apply(
        crate::backend::Update::Status(meter),
        std::time::Instant::now(),
    );
    app.tui.title_meter = true;
    link.steer(&mut app);
    assert_eq!(capture.calls(), [usb(), CaptureCall::Stop, usb()]);
    assert!(app.host.capturing, "the row lost its capture to the meters");
    assert_eq!(
        app.level_from(),
        crate::tui::audio_level::LevelFrom::Meters,
        "the row's capture took the level from the meters"
    );
}

/// A capture moved to another sink keeps nothing the old sink played: the level, the
/// channels and the Spectrum row's bands start again from the new sink's first block.
#[test]
fn a_capture_moved_to_another_sink_starts_its_readings_again() {
    let capture = FakeCapture::new();
    let mut link = HostLink::none().with_capture(Box::new(capture.clone()));
    let mut app = dac();
    link.steer(&mut app);
    app.heard_block(&block(0.9, 0.9), std::time::Instant::now());
    assert!(app.host.level.is_some() && app.host.channels.is_some());
    let mut hdmi = sink_state(0.54, false);
    hdmi.target = Some("hdmi-out".into());
    app.host.fold_read(Some(hdmi), true);
    link.steer(&mut app);

    assert_eq!(
        capture.calls(),
        [usb(), CaptureCall::Start("hdmi-out".into())]
    );
    assert!(app.host.capturing, "the moved capture reads as stopped");
    assert_eq!(app.host.level, None, "the old sink's level stayed");
    assert_eq!(app.host.channels, None, "the old sink's channels stayed");
    assert!(
        !app.host.bands.moving(std::time::Instant::now()),
        "the old sink's bands stayed"
    );
    assert_eq!(app.level_from(), crate::tui::audio_level::LevelFrom::Host);
}

/// A capture that could not start — no `pw-record`, say — is not started again on every
/// frame: the sink is left alone for [`CAPTURE_RETRY`], then tried once more.
#[tokio::test(start_paused = true)]
async fn a_capture_that_could_not_start_is_tried_again_only_after_its_wait() {
    let capture = FakeCapture::new();
    capture.refuse(true);
    let mut link = HostLink::none().with_capture(Box::new(capture.clone()));
    let mut app = dac();
    for _ in 0..5 {
        link.steer(&mut app);
    }
    assert_eq!(capture.calls(), [usb()], "started again on every frame");
    assert!(!app.host.capturing);
    tokio::time::advance(CAPTURE_RETRY - Duration::from_millis(1)).await;
    link.steer(&mut app);
    assert_eq!(
        capture.calls().len(),
        1,
        "tried again before its wait was out"
    );
    tokio::time::advance(Duration::from_millis(1)).await;
    capture.refuse(false);
    link.steer(&mut app);
    assert_eq!(capture.calls(), [usb(), usb()]);
    assert!(app.host.capturing, "the second go did not take");
}

/// A capture that stopped by itself — the tool quit, the sink went — leaves nothing to
/// draw and is left alone for [`CAPTURE_RETRY`] before it is started again.
#[tokio::test(start_paused = true)]
async fn a_capture_that_stopped_by_itself_is_left_for_its_wait() {
    let held = FakeCapture::new();
    let mut link = HostLink::none().with_capture(Box::new(held.clone()));
    let mut app = dac();
    link.steer(&mut app);
    assert!(held.push(block(0.5, 0.5)));
    held.end();
    let first = next_block(&mut link.capture).await;
    link.took(first, &mut app);
    assert!(app.host.level.is_some(), "the block was not folded in");
    let ended = next_block(&mut link.capture).await;
    assert_eq!(ended, None, "the fake did not end");
    link.took(ended, &mut app);
    assert!(!app.host.capturing && !link.capturing());
    assert_eq!(
        app.host.level, None,
        "a stopped capture left its level drawn"
    );
    assert!(
        !app.host.bands.moving(std::time::Instant::now()),
        "a stopped capture left its bands falling"
    );

    link.steer(&mut app);
    assert_eq!(held.calls(), [usb()], "started again at once");
    tokio::time::advance(CAPTURE_RETRY).await;
    link.steer(&mut app);
    assert_eq!(held.calls(), [usb(), usb()]);
    assert!(app.host.capturing);
}

/// On a DAC the capture starts once the sink has read and named its node, and stops the
/// moment the loop ends.
#[tokio::test(start_paused = true)]
async fn the_capture_starts_once_the_sink_names_its_node_and_stops_when_the_loop_ends() {
    let (backend, _gate, app) = fake(SHORT_DEADLINE).await;
    let sink = FakeSink::new(Some(sink_state(0.54, false)));
    let capture = FakeCapture::new();
    let mut watching = watching(backend, app, None);
    host_on(&mut watching, &sink, no_bus());
    capture_on(&mut watching, &capture);

    let end = run(watching, quit_after(Duration::from_secs(2))).await;

    assert_eq!(capture.calls(), [usb(), CaptureCall::Stop]);
    assert_eq!(capture.target(), None, "the capture outlived the loop");
    assert!(!end.watching.app.host.capturing);
    end.watching.close().await;
}

/// With no sink the host named — none read, or one that named no node — nothing is ever
/// captured, whatever wants a level.
#[tokio::test(start_paused = true)]
async fn nothing_is_captured_without_a_sink_the_host_named() {
    let mut unnamed = sink_state(0.54, false);
    unnamed.target = None;
    for state in [None, Some(unnamed)] {
        let (backend, _gate, app) = fake(SHORT_DEADLINE).await;
        let sink = FakeSink::new(state);
        let capture = FakeCapture::new();
        let mut watching = watching(backend, app, None);
        host_on(&mut watching, &sink, no_bus());
        capture_on(&mut watching, &capture);

        let end = run(watching, quit_after(Duration::from_secs(2))).await;

        assert_eq!(capture.calls(), [], "a capture started with no sink named");
        end.watching.close().await;
    }
}

/// Through the loop, with nothing wanting a level: the capture runs while the device screen
/// draws the Spectrum row, in the tall tier, and stops as another screen shows, as the
/// terminal shrinks to the 80×24 layout and as a box opens over the screen; the row draws
/// the blocks at the loop's fast tick, never a frame a block.
#[tokio::test(start_paused = true)]
async fn the_capture_follows_the_spectrum_row_across_the_screens_and_the_tiers() {
    use crossterm::event::KeyCode;

    let (backend, _gate, mut app) = fake(SHORT_DEADLINE).await;
    app.tui.title_meter = false;
    let sink = FakeSink::new(Some(sink_state(0.54, false)));
    let capture = FakeCapture::new();
    let held = capture.clone();
    let mut watching = watching(backend, app, None);
    host_on(&mut watching, &sink, no_bus());
    capture_on(&mut watching, &capture);
    let pushed = tokio::spawn(async move {
        let mut taken = 0;
        for _ in 0..600 {
            tokio::time::sleep(Duration::from_millis(5)).await;
            let full = svolder_host::Block {
                bands: [1.0; svolder_host::fft::BANDS],
                left: 0.5,
                right: 0.5,
                levels: Default::default(),
            };
            taken += usize::from(held.push(full));
        }
        taken
    });
    let (recorder, frames, size) = Recorder::resizable(80, 45);
    let (smaller, larger) = (Arc::clone(&size), Arc::clone(&size));
    let half = Duration::from_millis(500);
    let script = Box::pin(
        stream::once(async move {
            tokio::time::sleep(half).await;
            key('t')
        })
        .chain(stream::once(async move {
            tokio::time::sleep(half).await;
            press(KeyCode::Esc)
        }))
        .chain(stream::once(async move {
            tokio::time::sleep(half).await;
            *smaller.lock().expect("size mutex") = (80, 24);
            Ok(crossterm::event::Event::Resize(80, 24))
        }))
        .chain(stream::once(async move {
            tokio::time::sleep(half).await;
            *larger.lock().expect("size mutex") = (80, 45);
            Ok(crossterm::event::Event::Resize(80, 45))
        }))
        .chain(quit_after(half)),
    );
    let mut rig = Rig {
        recorder,
        frames: Arc::clone(&frames),
        look: look(),
    };
    rig.look.tui.title_meter = false;

    let Ran { end, .. } = rig.run_alone(watching, script).await;

    assert_eq!(end.code, 0, "{:?}", end.why);
    let taken = pushed.await.expect("the blocks were pushed");
    // Started on the device screen, stopped on the telemetry screen, started back on the
    // device screen, stopped at 80×24, started at 80×45 again, and stopped under the box
    // `q` opens.
    assert_eq!(
        capture.calls(),
        [
            usb(),
            CaptureCall::Stop,
            usb(),
            CaptureCall::Stop,
            usb(),
            CaptureCall::Stop
        ]
    );
    let frames = drawn(&frames);
    assert!(
        any_frame(&frames, "Spectrum     ████████████████"),
        "the row never drew a block"
    );
    assert!(
        taken > 200 && frames.len() < taken / 2,
        "{} frames for {taken} blocks",
        frames.len()
    );
    end.watching.close().await;
}

/// The blocks the capture reads reach the app's level and the terminal's title, as the
/// facing pair of the capture's two channels, and draw no frame of their own: three hundred
/// of them over three seconds leave the loop well inside its frame budget.
#[tokio::test(start_paused = true)]
async fn the_captures_blocks_reach_the_title_and_draw_no_frame_of_their_own() {
    let (backend, _gate, app) = fake(SHORT_DEADLINE).await;
    let sink = FakeSink::new(Some(sink_state(0.54, false)));
    let capture = FakeCapture::new();
    let held = capture.clone();
    let mut watching = watching(backend, app, None);
    host_on(&mut watching, &sink, no_bus());
    capture_on(&mut watching, &capture);
    let pushed = tokio::spawn(async move {
        let mut taken = 0;
        for n in 0..300 {
            tokio::time::sleep(Duration::from_millis(10)).await;
            taken += usize::from(held.push(block(0.4, 0.6)));
            if n == 150 {
                // The title is written at most once a period of the wall clock, which the
                // paused clock does not move: that much is let pass for real, once.
                std::thread::sleep(TITLE_PERIOD + Duration::from_millis(50));
            }
        }
        taken
    });
    let rig = Rig::new(SIZE);
    let frames = Arc::clone(&rig.frames);

    let Ran { end, titles, .. } = rig
        .run_alone(watching, quit_after(Duration::from_millis(3_500)))
        .await;

    assert_eq!(end.code, 0, "{:?}", end.why);
    let taken = pushed.await.expect("the blocks were pushed");
    assert!(taken > 250, "the capture took {taken} blocks");
    let drawn = drawn(&frames).len();
    assert!(drawn < taken / 4, "{drawn} frames for {taken} blocks");
    assert!(
        titles
            .iter()
            .any(|title| title == "(██░░░░░███) svolder · fake"),
        "{titles:?}"
    );
    end.watching.close().await;
}

/// A frame of the daemon with every band at `level`, flagged a beat or not.
fn analysed(level: u8, beat: bool) -> svolder_ipc::host::FrameView {
    svolder_ipc::host::FrameView {
        t: 1,
        left: vec![level; svolder_host::analysis::BANDS],
        right: vec![level; svolder_host::analysis::BANDS],
        levels: [level; 4],
        beat,
        bpm: None,
        phase: 0,
        wave: Vec::new(),
    }
}

/// A frame the daemon sent lands as a block of the loop's own capture does — the bands on the
/// row, the level, the capture running — and asks for no frame of its own to draw; one with a
/// beat pulses what is drawn; one that is not a whole frame lands nothing.
#[test]
fn a_frame_lands_like_a_block_and_a_beat_pulses() {
    let mut link = HostLink::none();
    let mut app = dac();
    let event = |view| Step::Event(Some(Box::new(svolder_ipc::Event::HostFrame(view))));
    assert!(link.framed(event(analysed(255, false)), &mut app));
    assert!(app.host.capturing);
    assert!(app.host.level.is_some_and(|level| level > 0.9));
    assert!(app.host.bands.moving(app.now));
    assert_eq!(app.host.beat, None, "a frame with no beat pulsed");
    assert_eq!(app.pulse(), 0.0);

    assert!(link.framed(event(analysed(255, true)), &mut app));
    assert!(app.host.beat.is_some(), "the beat did not land");
    assert!(app.pulse() > 0.9, "the pulse starts at its full");

    let mut short = analysed(255, true);
    short.left.truncate(10);
    let mut fresh = dac();
    assert!(!link.framed(event(short), &mut fresh));
    assert!(!fresh.host.capturing, "a frame that is not whole landed");
}

/// The capture's states the daemon reports: running marks the capture running, starting
/// changes nothing, unavailable and the end of the connection let it go (nothing it read is
/// left to draw) and bar it, the first for longer than the second.
#[tokio::test]
async fn the_daemons_capture_states_run_and_let_go_of_the_row() {
    let capture = |state| {
        Step::Event(Some(Box::new(svolder_ipc::Event::HostCapture(
            svolder_ipc::host::CaptureView {
                state,
                sink: None,
                why: None,
            },
        ))))
    };
    use svolder_ipc::host::CaptureKind::{Running, Starting, Unavailable};
    let mut link = HostLink::none();
    link.frames = frames::FramesLink::Open(Box::pin(stream::pending()));
    let mut app = dac();
    assert!(!link.framed(capture(Starting), &mut app));
    assert!(!app.host.capturing);
    assert!(!link.framed(capture(Running), &mut app));
    assert!(app.host.capturing);
    assert!(link.frames.active());

    assert!(!link.framed(capture(Unavailable), &mut app));
    assert!(!link.frames.active(), "the connection was kept");
    assert!(!app.host.capturing);
    assert!(matches!(link.barred, frames::Barred::Until(_)));

    link.frames = frames::FramesLink::Open(Box::pin(stream::pending()));
    app.host.capturing = true;
    assert!(!link.framed(Step::Event(None), &mut app));
    assert!(!link.frames.active() && !app.host.capturing);
    assert!(matches!(link.barred, frames::Barred::Until(_)));
}

/// The loop's own capture keeps feeding the row while the daemon's frames connection is opening
/// or open and no frame has landed; the first frame stops it (what it read stays drawn, now
/// replaced by the daemon's), and it starts again as the connection goes.
#[tokio::test]
async fn the_own_capture_runs_until_the_daemons_first_frame() {
    let capture = FakeCapture::new();
    let mut link = HostLink::none().with_capture(Box::new(capture.clone()));
    let mut app = dac();
    link.frames = frames::FramesLink::Open(Box::pin(stream::pending()));
    link.steer(&mut app);
    assert_eq!(
        capture.calls(),
        [usb()],
        "a daemon yet to speak left the row bare"
    );
    assert!(link.capturing());

    let frame = Step::Event(Some(Box::new(svolder_ipc::Event::HostFrame(analysed(
        255, false,
    )))));
    assert!(link.framed(frame, &mut app));
    assert_eq!(
        capture.calls(),
        [usb(), CaptureCall::Stop],
        "both captures fed the row"
    );
    assert!(!link.capturing());
    assert!(
        app.host.capturing,
        "the hand-over cleared what the frame landed"
    );
    assert!(app.host.level.is_some_and(|level| level > 0.9));
    link.steer(&mut app);
    assert_eq!(
        capture.calls(),
        [usb(), CaptureCall::Stop],
        "the own capture came back"
    );

    link.drop_frames(&mut app);
    link.steer(&mut app);
    assert_eq!(capture.calls(), [usb(), CaptureCall::Stop, usb()]);
}

/// A connection still opening (the daemon has not answered) holds nothing of the own capture,
/// and one that fails or is refused leaves it running as it was.
#[tokio::test]
async fn a_connection_still_opening_leaves_the_own_capture_alone() {
    let capture = FakeCapture::new();
    let mut link = HostLink::none().with_capture(Box::new(capture.clone()));
    let mut app = dac();
    link.frames = frames::FramesLink::Opening(Aborting(tokio::spawn(std::future::pending())));
    link.steer(&mut app);
    assert_eq!(capture.calls(), [usb()]);
    assert!(!link.daemon_feeds());

    assert!(!link.framed(Step::Opened(frames::Opened::Mute), &mut app));
    link.steer(&mut app);
    assert_eq!(capture.calls(), [usb()], "the own capture flapped");
    assert!(app.host.capturing);
}

/// A session with no daemon behind it keeps its own capture, and never asks for frames.
#[tokio::test(start_paused = true)]
async fn direct_mode_keeps_its_own_capture() {
    let (backend, _gate, app) = fake(SHORT_DEADLINE).await;
    assert!(!backend.through_daemon());
    let sink = FakeSink::new(Some(sink_state(0.54, false)));
    let capture = FakeCapture::new();
    let mut watching = watching(backend, app, None);
    host_on(&mut watching, &sink, no_bus());
    capture_on(&mut watching, &capture);

    let held = capture.clone();
    let pushed = tokio::spawn(async move {
        for _ in 0..100 {
            tokio::time::sleep(Duration::from_millis(10)).await;
            held.push(block(0.5, 0.5));
        }
    });
    let end = run(watching, quit_after(Duration::from_secs(2))).await;
    pushed.await.expect("the blocks were pushed");

    assert_eq!(capture.calls(), [usb(), CaptureCall::Stop]);
    assert!(!end.watching.host.listening(), "frames were asked for");
    end.watching.close().await;
}

/// The daemon that gave the frames stops speaking for the host (its feed ended, or it says its
/// host side is off): the connection is let go with it, the row's last frame is forgotten, and
/// the loop's own capture is free to run again; another daemon may be asked afresh, whatever the
/// last one refused.
#[tokio::test]
async fn frames_end_with_the_daemon_that_gave_them() {
    let capture = FakeCapture::new();
    let mut link = HostLink::none().with_capture(Box::new(capture.clone()));
    let mut app = dac();
    app.host.daemon = Some(crate::tui::host::FromDaemon { route: None });
    link.follow(&mut app);
    link.frames = frames::FramesLink::Open(Box::pin(stream::pending()));
    link.barred = frames::Barred::Daemon;
    app.host.capturing = true;

    app.host.daemon = None;
    link.follow(&mut app);
    assert!(!link.frames.active(), "the connection outlived the daemon");
    assert!(!app.host.capturing);
    assert!(matches!(link.barred, frames::Barred::No));
    link.steer(&mut app);
    assert_eq!(
        capture.calls(),
        [usb()],
        "the own capture did not take over"
    );
}

/// A bar set for a time keeps until then, however briefly the frames are not wanted: a help
/// overlay or another screen hiding the Spectrum row does not make a daemon whose capture cannot
/// run be asked again at once.
#[tokio::test]
async fn a_bar_for_a_time_survives_the_frames_not_being_wanted() {
    let mut link = HostLink::none();
    let mut app = dac();
    let until = tokio::time::Instant::now() + Duration::from_secs(30);
    link.barred = frames::Barred::Until(until);
    link.steer_frames(&mut app, None);
    assert_eq!(link.barred, frames::Barred::Until(until));
}

/// Show the computer's side with the cursor on the Volume row, as a session with no daemon does
/// once its controller has been heard: the row index of the volume.
fn on_the_computer_side(watching: &mut Watching) -> usize {
    watching.app.host.computer.eq = Some(crate::tui::test_support::computer_eq(
        false,
        &[("PK", 1000.0, 0.0, 1.0)],
    ));
    watching.app.flip_side();
    let volume = watching
        .app
        .rows()
        .iter()
        .position(|row| row.control.key == "volume")
        .expect("a volume row");
    watching.app.set_selected(volume);
    volume
}

/// The hint the sink task of [`a_volume_write_hands_its_reading_to_the_loops_loudness`] reaches.
static WRITE_HINT: std::sync::OnceLock<svolder_host::eq::LevelHint> = std::sync::OnceLock::new();

fn write_hint() -> Option<svolder_host::eq::LevelHint> {
    Some(WRITE_HINT.get_or_init(Default::default).clone())
}

/// A volume the loop writes hands its read-back to the loop's own controller's loudness, without
/// the controller; a plain read hands nothing.
#[tokio::test]
async fn a_volume_write_hands_its_reading_to_the_loops_loudness() {
    use super::{SinkOp, serve};
    use tokio::sync::mpsc;
    let sink = FakeSink::new(Some(svolder_host::SinkState {
        volume: 0.5,
        muted: false,
        name: "Fake".to_string(),
        target: None,
    }));
    let (ops, asked) = mpsc::unbounded_channel();
    let (answers, mut states) = mpsc::unbounded_channel();
    let task = tokio::spawn(serve(std::sync::Arc::new(sink), asked, answers, write_hint));
    ops.send(SinkOp::Read).unwrap();
    states.recv().await.unwrap();
    assert_eq!(write_hint().unwrap().peek(), None, "a read hands nothing");
    ops.send(SinkOp::Step(-25)).unwrap();
    states.recv().await.unwrap();
    let level = write_hint().unwrap().peek().expect("the write's reading");
    assert!((level.linear - 0.25f64.powi(3)).abs() < 1e-9, "{level:?}");
    assert!(!level.muted);
    task.abort();
}

/// A frame of the loop's own capture, every band and level at `level`, with a sample window.
fn own_frame(level: u8) -> svolder_host::Frame {
    svolder_host::Frame {
        capture_ms: 0,
        left: [level; svolder_host::analysis::BANDS],
        right: [level; svolder_host::analysis::BANDS],
        levels: [level; 4],
        beat: false,
        bpm: None,
        phase: 0,
        wave: [0; svolder_host::WAVE_LEN],
    }
}

/// A frame of the daemon with a sample window.
fn waved_frame(level: u8) -> svolder_ipc::host::FrameView {
    let mut view = analysed(level, false);
    view.wave = vec![level as i8 / 2; svolder_host::WAVE_LEN];
    view
}

/// What a case waits for at most on the stub daemon's real socket.
const WITHIN: Duration = Duration::from_secs(10);

/// The next frame of the own capture, which a case fails on instead of hanging for when none
/// comes.
async fn own_frame_within(link: &mut HostLink) -> Option<Box<svolder_host::Frame>> {
    tokio::time::timeout(WITHIN, next_own_frame(&mut link.own_frames.capture))
        .await
        .expect("no frame came from the own capture")
}

/// The loop joined to the stub daemon, which speaks for the host and gives frames, over a host
/// whose sink reads; `offered` is whether the daemon lists `host_wave`.
async fn waved(daemon: &crate::test_support::stub_daemon::StubServer, offered: bool) -> Watching {
    daemon.frames(svolder_ipc::host::CaptureView {
        state: svolder_ipc::host::CaptureKind::Running,
        sink: None,
        why: None,
    });
    let opener = Opener::new(
        globals(false),
        TuiConfig::default(),
        scratch_config(),
        Stubbed(daemon.socket.clone()),
    );
    let mut watching = opener
        .reopen(None, None)
        .await
        .expect("the stub daemon opens");
    watching.app.host.linked = true;
    watching
        .app
        .host
        .fold_read(Some(sink_state(0.54, false)), true);
    watching.app.host.daemon = Some(crate::tui::host::FromDaemon { route: None });
    watching.app.wave_offered = offered;
    watching
}

/// Take what the frames connection brings next into the app, and say whether it was a frame.
async fn step(watching: &mut Watching) -> bool {
    let step = tokio::time::timeout(WITHIN, frames::next_step(&mut watching.host.frames))
        .await
        .expect("the frames connection brought nothing");
    watching.host.framed(step, &mut watching.app)
}

/// Steer the frames connection and the own capture as the loop does after a frame.
fn steer(watching: &mut Watching) {
    watching
        .host
        .steer_frames(&mut watching.app, watching.backend.as_ref());
    watching.host.steer(&mut watching.app);
}

/// Take steps until the frames connection is plainly open.
async fn until_open(watching: &mut Watching) {
    while !matches!(watching.host.frames, frames::FramesLink::Open(_)) {
        step(watching).await;
    }
}

/// Take steps until a frame has landed.
async fn until_frame(watching: &mut Watching) {
    while !step(watching).await {}
}

/// From the device screen, whose Spectrum row holds a plain stream the daemon feeds, the tab
/// opening asks for a stream with the wave: the old one keeps feeding until the new one's first
/// event, and no own capture starts for the switch.
#[tokio::test]
async fn opening_the_tab_asks_wave_true() {
    let daemon = crate::test_support::stub_daemon::stub_daemon().await;
    let mut watching = waved(&daemon, true).await;
    let blocks = FakeCapture::new();
    let own = FakeFrames::new();
    watching.host = std::mem::take(&mut watching.host)
        .with_capture(Box::new(blocks.clone()))
        .with_frame_capture(Box::new(own.clone()));
    watching.app.screen = Screen::Device;
    watching.app.host.spectrum_on_screen = true;
    steer(&mut watching);
    until_open(&mut watching).await;
    daemon.sends_frame(analysed(200, false));
    until_frame(&mut watching).await;
    steer(&mut watching);
    assert_eq!(daemon.frames_waves(), [false]);
    assert_eq!(blocks.calls(), [usb(), CaptureCall::Stop]);

    watching.app.screen = Screen::Visualizer;
    steer(&mut watching);
    assert!(
        matches!(watching.host.frames, frames::FramesLink::Swapping(..)),
        "the old stream was not kept while the new one opens"
    );
    assert!(
        watching.host.daemon_feeds(),
        "the old stream stopped feeding"
    );
    steer(&mut watching);
    until_open(&mut watching).await;
    assert_eq!(daemon.frames_waves(), [false, true]);
    daemon.sends_frame(waved_frame(200));
    until_frame(&mut watching).await;
    tokio::time::timeout(WITHIN, async {
        while daemon.frames_open() != 1 {
            tokio::task::yield_now().await;
        }
    })
    .await
    .expect("the old connection did not close");
    assert!(
        watching.app.vis_signal.has_wave(),
        "the wave did not arrive"
    );
    steer(&mut watching);
    assert_eq!(
        blocks.calls(),
        [usb(), CaptureCall::Stop],
        "the own capture started for the switch"
    );
    assert_eq!(
        own.calls(),
        [],
        "the own frame capture started for the switch"
    );
}

/// The tab opened with no stream asks for one, with the wave, once.
#[tokio::test]
async fn opening_the_tab_from_nothing_asks_wave_once() {
    let daemon = crate::test_support::stub_daemon::stub_daemon().await;
    let mut watching = waved(&daemon, true).await;
    watching.app.screen = Screen::Visualizer;
    steer(&mut watching);
    until_open(&mut watching).await;
    steer(&mut watching);
    steer(&mut watching);
    assert_eq!(daemon.frames_waves(), [true]);
}

/// A loop that reads no sink of its own (`SVOLDER_HOST=fake`, as the demo's TUI runs, or a
/// `wpctl` that named no node) still asks the daemon that speaks for the host for its frames
/// when the tab opens: the daemon captures its own sink, so the loop's read is not needed. Off
/// the tab nothing else asks for them without that read.
#[tokio::test]
async fn the_tab_asks_the_daemon_for_frames_with_no_sink_read_of_its_own() {
    let daemon = crate::test_support::stub_daemon::stub_daemon().await;
    let mut watching = waved(&daemon, true).await;
    watching.app.host.fold_read(None, true);
    watching.app.screen = Screen::Visualizer;
    steer(&mut watching);
    assert!(
        watching.host.frames.active(),
        "the frames were not asked for"
    );
    until_open(&mut watching).await;
    daemon.sends_frame(waved_frame(200));
    until_frame(&mut watching).await;
    assert_eq!(daemon.frames_waves(), [true]);
    assert!(
        watching.app.vis_signal.has_wave(),
        "no frame reached the tab"
    );
    watching.app.screen = Screen::Device;
    watching.app.host.spectrum_on_screen = true;
    steer(&mut watching);
    assert!(
        !watching.host.frames.active(),
        "the frames outlived the tab with no sink read"
    );
}

/// Leaving the tab asks for the stream without the wave while something else still wants the
/// capture, and lets go of it, and of the own capture, when nothing does.
#[tokio::test]
async fn leaving_the_tab_drops_the_wave() {
    let daemon = crate::test_support::stub_daemon::stub_daemon().await;
    let mut watching = waved(&daemon, true).await;
    let blocks = FakeCapture::new();
    let own = FakeFrames::new();
    watching.host = std::mem::take(&mut watching.host)
        .with_capture(Box::new(blocks.clone()))
        .with_frame_capture(Box::new(own.clone()));
    watching.app.screen = Screen::Visualizer;
    steer(&mut watching);
    until_open(&mut watching).await;
    daemon.sends_frame(waved_frame(200));
    until_frame(&mut watching).await;
    steer(&mut watching);

    // the title meter still wants a level: a stream without the wave takes the place
    watching.app.screen = Screen::Device;
    steer(&mut watching);
    until_open(&mut watching).await;
    assert_eq!(daemon.frames_waves(), [true, false]);

    watching.app.tui.title_meter = false;
    steer(&mut watching);
    assert!(
        !watching.host.frames.active(),
        "the stream outlived what wanted it"
    );
    assert!(!watching.host.capturing() && !watching.host.framing());
    // it ran only until the daemon's first frame, and never again
    assert_eq!(own.calls(), [usb(), CaptureCall::Stop]);
    assert_eq!(blocks.calls(), []);
}

/// A box over the tab keeps the stream with the wave: the daemon is not asked again, and no
/// connection is swapped, as the tab is still the screen.
#[tokio::test]
async fn a_box_over_the_tab_keeps_the_wave_stream() {
    let daemon = crate::test_support::stub_daemon::stub_daemon().await;
    let mut watching = waved(&daemon, true).await;
    watching.app.screen = Screen::Visualizer;
    steer(&mut watching);
    until_open(&mut watching).await;
    daemon.sends_frame(waved_frame(200));
    until_frame(&mut watching).await;
    steer(&mut watching);

    watching.app.overlays.help_open = true;
    steer(&mut watching);
    steer(&mut watching);
    assert!(
        matches!(watching.host.frames, frames::FramesLink::Open(_)),
        "a box swapped the stream"
    );
    watching.app.overlays.help_open = false;
    steer(&mut watching);
    assert_eq!(
        daemon.frames_waves(),
        [true],
        "a box asked for another stream"
    );
}

/// A box over the tab leaves the own frame capture running.
#[tokio::test]
async fn a_box_over_the_tab_keeps_the_own_frames_running() {
    let blocks = FakeCapture::new();
    let own = FakeFrames::new();
    let mut link = HostLink::none()
        .with_capture(Box::new(blocks.clone()))
        .with_frame_capture(Box::new(own.clone()));
    let mut app = dac();
    app.screen = Screen::Visualizer;
    link.steer(&mut app);
    app.overlays.help_open = true;
    link.steer(&mut app);
    app.overlays.help_open = false;
    link.steer(&mut app);
    assert_eq!(own.calls(), [usb()], "a box restarted the frame capture");
    assert_eq!(blocks.calls(), [], "a box started the blocks capture");
}

/// A daemon without `host_wave` is never asked for the wave.
#[tokio::test]
async fn old_daemon_never_asked_wave() {
    let daemon = crate::test_support::stub_daemon::stub_daemon().await;
    let mut watching = waved(&daemon, false).await;
    watching.app.screen = Screen::Visualizer;
    steer(&mut watching);
    until_open(&mut watching).await;
    daemon.sends_frame(analysed(200, false));
    until_frame(&mut watching).await;
    steer(&mut watching);
    assert_eq!(daemon.frames_waves(), [false]);
    assert!(!watching.app.vis_signal.has_wave());
}

/// The daemon's stream ends with the tab open: the signal goes stale after half a second, and
/// the loop is no longer redrawn fast for it.
#[tokio::test]
async fn daemon_gone_goes_stale_and_idle() {
    let mut link = HostLink::none();
    let mut app = dac();
    app.screen = Screen::Visualizer;
    let effects = crate::tui::decoration::effects::Effects::new(
        false,
        &svolder_ipc::EffectsConfig::default(),
    );
    let at = std::time::Instant::now();
    link.frames = frames::FramesLink::Open(Box::pin(stream::pending()));
    app.heard_vis_frame(&own_frame(200), true, at);
    assert!(app.visualizer_moving());
    assert!(look::tick_period(&app, &effects) < app.tick_period());

    assert!(!link.framed(Step::Event(None), &mut app));
    assert!(!link.frames.active());
    app.tick(at + crate::tui::visualizer::signal::STALE);
    assert!(!app.visualizer_moving(), "a stale signal still moves");
    assert_eq!(look::tick_period(&app, &effects), app.tick_period());
}

/// Frames that carry no sound are not motion: after 3.5 s of them the loop is back at the idle
/// pace, and music brings the fast one back at once.
#[tokio::test]
async fn silent_frames_idle_the_loop() {
    let mut app = dac();
    app.screen = Screen::Visualizer;
    let effects = crate::tui::decoration::effects::Effects::new(
        false,
        &svolder_ipc::EffectsConfig::default(),
    );
    let mut at = std::time::Instant::now();
    app.tick(at);
    app.heard_vis_frame(&own_frame(200), true, at);
    assert!(app.visualizer_moving());
    // four seconds of frames at 30 per second, every one of level zero
    for _ in 0..120 {
        at += Duration::from_millis(33);
        app.tick(at);
        app.heard_vis_frame(&own_frame(0), true, at);
    }
    assert!(app.vis_signal.fresh(app.now), "the frames stopped");
    assert!(!app.visualizer_moving(), "silence still moves");
    assert_eq!(look::tick_period(&app, &effects), app.tick_period());

    at += Duration::from_millis(33);
    app.tick(at);
    app.heard_vis_frame(&own_frame(200), true, at);
    assert!(app.visualizer_moving());
    assert!(look::tick_period(&app, &effects) < app.tick_period());
}

/// The own frame capture feeds the tab and the daemon's stream opens `Unavailable` before any
/// frame: the row keeps its capture, which still runs.
#[tokio::test]
async fn unavailable_stream_keeps_the_own_frame_capture_held() {
    use svolder_ipc::host::CaptureKind::Unavailable;
    let own = FakeFrames::new();
    let mut link = HostLink::none().with_frame_capture(Box::new(own.clone()));
    let mut app = dac();
    app.screen = Screen::Visualizer;
    link.steer(&mut app);
    assert!(link.framing());
    assert!(own.push(own_frame(200)));
    let frame = own_frame_within(&mut link).await;
    link.took_frame(frame, &mut app);
    assert!(app.host.capturing);

    link.frames = frames::FramesLink::Open(Box::pin(stream::pending()));
    let unavailable = Step::Event(Some(Box::new(svolder_ipc::Event::HostCapture(
        svolder_ipc::host::CaptureView {
            state: Unavailable,
            sink: None,
            why: None,
        },
    ))));
    assert!(!link.framed(unavailable, &mut app));
    assert!(!link.frames.active());
    assert!(
        app.host.capturing && app.host.level.is_some(),
        "the own capture still runs and the row read no capture"
    );
}

/// A daemon that comes back after the stream ended is asked again with the wave.
#[tokio::test]
async fn reconnect_asks_wave_again() {
    let daemon = crate::test_support::stub_daemon::stub_daemon().await;
    let mut watching = waved(&daemon, true).await;
    watching.app.screen = Screen::Visualizer;
    steer(&mut watching);
    until_open(&mut watching).await;
    let ended = Step::Event(None);
    assert!(!watching.host.framed(ended, &mut watching.app));
    assert!(!watching.host.frames.active());
    assert!(matches!(watching.host.barred, frames::Barred::Until(_)));

    // the wait for another try, passed
    watching.host.barred = frames::Barred::No;
    steer(&mut watching);
    until_open(&mut watching).await;
    assert_eq!(daemon.frames_waves(), [true, true]);
}

/// With no daemon feeding, the loop's own capture is the frame capture while the tab shows, and
/// its frames reach the tab's signal with the wave.
#[tokio::test]
async fn own_capture_runs_frames_while_tab_shows() {
    let blocks = FakeCapture::new();
    let own = FakeFrames::new();
    let mut link = HostLink::none()
        .with_capture(Box::new(blocks.clone()))
        .with_frame_capture(Box::new(own.clone()));
    let mut app = dac();
    app.screen = Screen::Visualizer;
    link.steer(&mut app);
    assert_eq!(own.calls(), [usb()]);
    assert_eq!(blocks.calls(), [], "the blocks capture ran under the tab");
    assert!(link.framing() && !link.capturing());

    assert!(own.push(own_frame(200)));
    let frame = own_frame_within(&mut link).await;
    link.took_frame(frame, &mut app);
    assert!(app.vis_signal.fresh(app.now));
    assert!(app.vis_signal.has_wave());
    assert!(!app.host.from_daemon, "the row says the daemon fed it");
}

/// Leaving the tab hands the own capture back to blocks, and the row keeps what it held.
#[tokio::test]
async fn own_capture_back_to_blocks() {
    let blocks = FakeCapture::new();
    let own = FakeFrames::new();
    let mut link = HostLink::none()
        .with_capture(Box::new(blocks.clone()))
        .with_frame_capture(Box::new(own.clone()));
    let mut app = dac();
    app.screen = Screen::Visualizer;
    link.steer(&mut app);
    assert!(own.push(own_frame(200)));
    let frame = own_frame_within(&mut link).await;
    link.took_frame(frame, &mut app);
    assert!(app.host.level.is_some());

    app.screen = Screen::Device;
    link.steer(&mut app);
    assert_eq!(own.calls(), [usb(), CaptureCall::Stop]);
    assert_eq!(blocks.calls(), [usb()]);
    assert!(link.capturing() && !link.framing());
    assert!(app.host.capturing && app.host.level.is_some());

    app.screen = Screen::Visualizer;
    link.steer(&mut app);
    assert_eq!(blocks.calls(), [usb(), CaptureCall::Stop]);
    assert_eq!(own.calls(), [usb(), CaptureCall::Stop, usb()]);
}

/// What the daemon's `version` answer lists decides whether its frames are asked for with the
/// wave: `host_wave` listed, offered; a daemon from before it, not.
#[tokio::test]
async fn host_wave_listed_by_the_daemon_is_offered() {
    let (backend, _gate, app) = fake(SHORT_DEADLINE).await;
    let mut watching = watching(backend, app, None);
    let said = |features: &[&str]| svolder_ipc::socket::daemon_version::DaemonInfo {
        version: env!("CARGO_PKG_VERSION").to_string(),
        features: features.iter().map(|f| (*f).to_string()).collect(),
        ..svolder_ipc::socket::daemon_version::DaemonInfo::default()
    };
    let path = std::path::Path::new("config.toml");
    assert!(!watching.app.wave_offered);
    connect::daemon_answered(&mut watching, Some(said(&["host_wave"])), path);
    assert!(watching.app.wave_offered);
    connect::daemon_answered(&mut watching, Some(said(&["scenes"])), path);
    assert!(!watching.app.wave_offered, "a daemon without it is offered");
    connect::daemon_answered(&mut watching, Some(said(&["host_wave"])), path);
    connect::daemon_answered(&mut watching, None, path);
    assert!(
        !watching.app.wave_offered,
        "a silent daemon keeps the last offer"
    );
    watching.close().await;
}
