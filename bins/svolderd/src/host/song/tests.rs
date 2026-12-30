// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use std::io::Write;

use svolder_host::Analyser;

use super::*;
use crate::host::fake::FakeKnobs;
use crate::host::{HostService, Parts};

const SONGS: [FakeSong; 2] = [FakeSong::Club, FakeSong::Broken];

fn knob(value: Option<&str>) -> FakeKnobs {
    FakeKnobs::from_knobs(|name| {
        (name == "SVOLDER_FAKE_SONG")
            .then(|| value.map(str::to_string))
            .flatten()
    })
}

/// `song`, as a player that has played `position_us` of it at `now_ms` shows it.
fn played(song: FakeSong, position_us: u64, now_ms: u64) -> NowPlaying {
    NowPlaying {
        progress: Some(Progress {
            position_us,
            rate_milli: 1000,
            read_at_ms: now_ms,
        }),
        ..song.playing()
    }
}

#[test]
fn the_knob_names_a_song() {
    for (value, song) in [
        (Some("club"), Some(FakeSong::Club)),
        (Some(" Broken "), Some(FakeSong::Broken)),
        (Some("CLUB"), Some(FakeSong::Club)),
        (Some("clubs"), None),
        (Some(""), None),
        (None, None),
    ] {
        assert_eq!(knob(value).song, song, "{value:?}");
    }
}

/// The fake host shows the song's own title, length and cover, and serves the cover.
#[tokio::test(start_paused = true)]
async fn the_fake_host_shows_the_song() {
    let mut covers = Vec::new();
    for (value, song) in [("club", FakeSong::Club), ("broken", FakeSong::Broken)] {
        let service = HostService::idle();
        service.run_with(Parts::fake(knob(Some(value))));
        tokio::time::sleep(Duration::from_secs(1)).await;
        let playing = service.view().playing.expect("a player");
        assert_eq!(playing.title, song.title());
        assert_eq!(playing.length_us, Some(song.length_us()));
        let cover = playing.cover.expect("a cover");
        let bytes = service.cover(&cover).expect("served").bytes.clone();
        assert_eq!(Some(bytes.as_slice()), FakeSong::cover(song.art_url()));
        covers.push(bytes);
    }
    assert_ne!(covers[0], covers[1]);
    assert_eq!(FakeSong::cover("file:///elsewhere.png"), None);
}

/// One song after the other and back, each from its start, and no sooner than its length.
#[tokio::test(start_paused = true)]
async fn the_songs_take_turns() {
    let players = FakePlayers::new(Some(FakeSong::Club.playing())).answering();
    let turns = tokio::spawn(take_turns(players.clone()));
    let mut changes = players.changes();
    let mut song = FakeSong::Club;
    for _ in 0..3 {
        let begun = tokio::time::Instant::now();
        let now = changes.next().await.flatten().expect("the next song");
        let lasted = begun.elapsed().as_secs_f64();
        let length = song.length_us() as f64 / 1e6;
        assert!((lasted - length).abs() < 1.0, "{lasted} s of {length}");
        song = song.next();
        assert_eq!(FakeSong::of(&now), Some(song));
        assert_eq!(now.progress.expect("a position").position_us, 0);
    }
    players.lose();
    tokio::time::timeout(Duration::from_secs(1), turns)
        .await
        .expect("the turns end with the players")
        .expect("no panic");
}

/// A paused song waits: the other one does not begin.
#[tokio::test(start_paused = true)]
async fn a_paused_song_keeps_its_turn() {
    let players = FakePlayers::new(Some(FakeSong::Club.playing())).answering();
    let turns = tokio::spawn(take_turns(players.clone()));
    assert!(SongPlayer(players.clone()).press(Button::Pause).await);
    tokio::time::sleep(Duration::from_secs(1_000)).await;
    let now = players.now_playing().expect("a player");
    assert_eq!(FakeSong::of(&now), Some(FakeSong::Club));
    assert_eq!(now.status, Status::Paused);
    turns.abort();
}

#[tokio::test]
async fn next_and_previous_change_the_song() {
    let players = FakePlayers::new(Some(FakeSong::Club.playing())).answering();
    let buttons = SongPlayer(players.clone());
    let song = || FakeSong::of(&players.now_playing().expect("a player"));
    assert!(buttons.press(Button::Next).await);
    assert_eq!(song(), Some(FakeSong::Broken));
    assert!(buttons.press(Button::Previous).await);
    assert_eq!(song(), Some(FakeSong::Club), "just begun: the one before");
    players.set(Some(played(FakeSong::Club, 60_000_000, unix_ms())));
    assert!(buttons.press(Button::Previous).await);
    let now = players.now_playing().expect("a player");
    assert_eq!(
        FakeSong::of(&now),
        Some(FakeSong::Club),
        "well into it: its start"
    );
    assert!(position_us(&now, unix_ms()) < 1_000_000);
}

/// The samples are those of the player's position, wherever it is, and their time is when the last is due.
#[test]
fn the_tape_follows_the_player() {
    const NOW: u64 = 1_000_000;
    let players = FakePlayers::new(Some(played(FakeSong::Club, 90_000_000, NOW))).answering();
    let mut tape = Tape::new(players.clone());
    let (samples, at) = tape.due(NOW).expect("the frame just played");
    let frame = 90 * u64::from(FRAME_RATE) - 1;
    let score = FakeSong::Club.score();
    assert_eq!(samples, score.block((frame * HOP) as u32, HOP as usize));
    assert_eq!(at, NOW);
    let wait = tape.due(NOW).expect_err("the next is not due yet");
    assert!(wait <= Duration::from_millis(34), "{wait:?}");
    let (samples, at) = tape.due(NOW + 40).expect("due by now");
    assert_eq!(
        samples,
        score.block(((frame + 1) * HOP) as u32, HOP as usize)
    );
    assert!((NOW + 33..=NOW + 34).contains(&at), "{at}");

    // the other song begins: its samples, from where it is
    players.set(Some(played(FakeSong::Broken, 60_000_000, NOW + 40)));
    let (samples, _) = tape.due(NOW + 40).expect("due");
    let frame = 60 * u64::from(FRAME_RATE) - 1;
    let score = FakeSong::Broken.score();
    assert_eq!(samples, score.block((frame * HOP) as u32, HOP as usize));

    // paused: silence, a frame at a time
    let paused = NowPlaying {
        status: Status::Paused,
        ..played(FakeSong::Broken, 60_000_000, NOW + 40)
    };
    players.set(Some(paused));
    let (samples, _) = tape.due(NOW + 80).expect("due");
    assert_eq!(samples, vec![0.0; HOP as usize * 2]);
    assert!(tape.due(NOW + 80).is_err());
}

/// The parts follow each other, the length is theirs, the samples are in range, and the breaks lie well under
/// the drops.
#[test]
fn the_songs_are_as_written() {
    for song in SONGS {
        let score = song.score();
        let mut bar = 0;
        for part in &score.parts {
            assert_eq!(part.bar, bar, "{}", part.what);
            bar += part.bars;
        }
        let seconds = f64::from(bar) * 240.0 / f64::from(score.bpm);
        assert!((song.length_us() as f64 / 1e6 - seconds).abs() < 0.001);
        assert!((140.0..=200.0).contains(&seconds), "{seconds} s");

        let bar_len = f64::from(score.samples()) / f64::from(bar);
        // the level of eight frames spread over a bar
        let level = |bar: u32| {
            let (mut sum, mut n) = (0.0, 0);
            for quarter in 0..8 {
                let from = (f64::from(bar) + f64::from(quarter) / 8.0) * bar_len;
                for sample in score.block(from as u32, HOP as usize) {
                    assert!(sample.is_finite() && sample.abs() <= 1.0, "{sample}");
                    sum += f64::from(sample).powi(2);
                    n += 1;
                }
            }
            10.0 * (sum / f64::from(n)).log10()
        };
        let of = |what: &str| -> Vec<f64> {
            score
                .parts
                .iter()
                .filter(|part| part.what == what)
                .map(|part| level(part.bar + part.bars / 2))
                .collect()
        };
        let quietest = of("drop").into_iter().fold(f64::MAX, f64::min);
        let loudest = of("break").into_iter().fold(f64::MIN, f64::max);
        assert!(quietest > loudest + 10.0, "{quietest} dB, {loudest} dB");
    }
}

/// A place in a song sounds the same whether the song was played up to it or begun there.
#[test]
fn a_song_sounds_the_same_from_anywhere() {
    for song in SONGS {
        let score = song.score();
        let from = 700 * HOP as u32;
        let whole = score.block(from, 4 * HOP as usize);
        for n in 0..4 {
            let part = score.block(from + n * HOP as u32, HOP as usize);
            let at = n as usize * HOP as usize * 2;
            assert_eq!(part, whole[at..at + part.len()], "{n}");
        }
    }
}

/// Writes the frames of both songs, as `GET api/v1/host/frames` sends them but for the bands, which are
/// plain numbers, one JSON object a line to `<SONG_FRAMES>/<song>.jsonl` after a first line with the song's tempo and parts. Not a check: `make song-parts`
/// runs it, and `scripts/web-checks/song-parts.mjs` reads what it wrote.
#[test]
#[ignore = "writes files for `make song-parts`"]
fn write_the_songs_frames() {
    let dir = std::path::PathBuf::from(std::env::var("SONG_FRAMES").expect("a directory"));
    for (name, song) in [("club", FakeSong::Club), ("broken", FakeSong::Broken)] {
        let score = song.score();
        let mut out = std::io::BufWriter::new(
            std::fs::File::create(dir.join(format!("{name}.jsonl"))).expect("the file"),
        );
        let parts: Vec<_> = score
            .parts
            .iter()
            .map(
                |part| serde_json::json!({ "what": part.what, "bar": part.bar, "bars": part.bars }),
            )
            .collect();
        let head = serde_json::json!({ "bpm": score.bpm, "title": song.title(), "parts": parts });
        writeln!(out, "{head}").expect("written");
        let mut analyser = Analyser::new(RATE);
        let mut made = Duration::ZERO;
        let mut heard = Duration::ZERO;
        let frames = u64::from(score.samples()) / HOP;
        for frame in 0..frames {
            let start = std::time::Instant::now();
            let samples = score.block((frame * HOP) as u32, HOP as usize);
            made += start.elapsed();
            let start = std::time::Instant::now();
            let analysed = analyser.push(&samples);
            heard += start.elapsed();
            for f in analysed {
                let line = serde_json::json!({
                    "t": (frame + 1) * 1_000 / u64::from(FRAME_RATE),
                    "l": f.left.as_slice(),
                    "r": f.right.as_slice(),
                    "lv": f.levels,
                    "beat": u8::from(f.beat),
                    "bpm": f.bpm,
                    "phase": f.phase,
                });
                writeln!(out, "{line}").expect("written");
            }
        }
        let share = |spent: Duration| 100.0 * spent.as_secs_f64() * 30.0 / frames as f64;
        println!(
            "{name}: {frames} frames, making them {:.1} % of a core, analysing them {:.1} %",
            share(made),
            share(heard)
        );
    }
}
