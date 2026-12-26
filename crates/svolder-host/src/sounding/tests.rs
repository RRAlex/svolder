// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The rule of what sounds, on a clock the case moves.

use super::*;

const STEP: Duration = Duration::from_millis(100);
const FIREFOX: u32 = 100;
const MPV: u32 = 200;

/// The streams of a graph, what is loud in each, and the clock.
struct World {
    ears: Ears,
    streams: Vec<StreamSeen>,
    now: Instant,
    was: Option<StandIn>,
}

impl World {
    fn new(streams: Vec<StreamSeen>) -> World {
        World {
            ears: Ears::default(),
            streams,
            now: Instant::now(),
            was: None,
        }
    }

    /// `secs` go by with the streams in `loud` sounding all the time and the others silent;
    /// every running stream reports. Every stand-in on the way, each once.
    fn run(&mut self, secs: f64, loud: &[u64]) -> Vec<Option<String>> {
        let mut seen = Vec::new();
        for _ in 0..(secs * 10.0).round() as u32 {
            self.now += STEP;
            for stream in self.streams.iter().filter(|stream| stream.running) {
                let part = match loud.contains(&stream.serial) {
                    true => STEP,
                    false => Duration::ZERO,
                };
                self.ears.hear(stream, part, self.now);
            }
            self.ears.forget(&self.streams, self.now);
            self.was = self.ears.stand_in(
                &self.streams,
                Some((Some(FIREFOX), "Mozilla Firefox")),
                self.was.as_ref(),
                self.now,
            );
            let shown = self.shown();
            if seen.last() != Some(&shown) {
                seen.push(shown);
            }
        }
        seen
    }

    /// `Title (program)`, or the program alone.
    fn shown(&self) -> Option<String> {
        self.was.as_ref().map(|by| match &by.title {
            Some(title) => format!("{title} ({})", by.program),
            None => by.program.clone(),
        })
    }
}

fn mpv(serial: u64, title: &str) -> StreamSeen {
    StreamSeen::playing(serial, Some(MPV), "mpv", &format!("{title} - mpv"))
}

/// A browser tab that is no player: it runs, and it is silent unless the case says so.
fn tab(serial: u64, title: &str) -> StreamSeen {
    StreamSeen::playing(serial, Some(300), "Chat", title)
}

fn some(text: &str) -> Option<String> {
    Some(text.to_string())
}

/// The user's evening: a paused video holds the player, a silent tab runs, mpv plays a mix.
#[test]
fn the_program_that_sounds_stands_in_and_the_silent_one_never_does() {
    let mut w = World::new(vec![tab(1, "Open WebUI"), mpv(2, "Fire x High Life")]);
    assert_eq!(w.run(0.9, &[2]), [None], "not before a second of sound");
    assert_eq!(
        w.run(0.2, &[2]),
        [None, some("Fire x High Life (mpv)")][1..]
    );
    assert_eq!(w.run(60.0, &[2]), [some("Fire x High Life (mpv)")]);
    assert_eq!(
        w.was.as_ref().map(|by| (by.serial, by.pid)),
        Some((2, Some(MPV)))
    );
}

#[test]
fn a_silent_program_alone_never_stands_in() {
    let mut w = World::new(vec![tab(1, "Open WebUI")]);
    assert_eq!(w.run(60.0, &[]), [None]);
}

/// The next title comes in the same stream, or in a new one when its rate differs, with a pause
/// of up to three seconds between: the title follows and nobody falls out in between.
#[test]
fn a_new_title_is_followed_and_a_pause_between_two_is_ridden_out() {
    let mut w = World::new(vec![mpv(2, "One")]);
    w.run(5.0, &[2]);
    assert_eq!(w.run(1.0, &[]), [some("One (mpv)")]);
    w.streams = vec![mpv(2, "Two")];
    assert_eq!(w.run(5.0, &[2]), [some("Two (mpv)")]);

    // The old stream closed, and the new one is heard after the pause and the next read.
    w.streams = Vec::new();
    assert_eq!(w.run(5.0, &[]), [some("Two (mpv)")]);
    w.streams = vec![mpv(9, "Three")];
    assert_eq!(
        w.run(3.0, &[9]),
        [some("Three (mpv)")],
        "its first sound is enough"
    );
    assert_eq!(w.was.as_ref().map(|by| by.serial), Some(9));
}

/// Eight seconds with no sound end it, not one report less.
#[test]
fn a_program_that_fell_silent_leaves_after_the_hold() {
    let mut w = World::new(vec![mpv(2, "One")]);
    w.run(5.0, &[2]);
    assert_eq!(w.ears.next_silence(), Some(w.now + HOLD));
    assert_eq!(w.run(7.9, &[]), [some("One (mpv)")]);
    assert_eq!(w.run(0.1, &[]), [None]);
    assert_eq!(w.ears.next_silence(), None);
    // And it starts over: a click is not enough to come back.
    assert_eq!(w.run(0.5, &[2]), [None]);
    assert_eq!(w.run(3.0, &[]), [None]);
}

#[test]
fn a_notification_is_no_music() {
    let mut w = World::new(vec![tab(1, "Ding"), mpv(2, "One")]);
    assert_eq!(w.run(0.5, &[1]), [None]);
    assert_eq!(w.run(5.0, &[]), [None]);
    w.run(5.0, &[2]);
    assert_eq!(w.run(0.5, &[1, 2]), [some("One (mpv)")]);
    assert_eq!(w.run(5.0, &[2]), [some("One (mpv)")]);
}

/// Two programs that sound: nothing is guessed until one of them fell silent. The one that
/// joined a program already shown counts once it sounded for three seconds.
#[test]
fn two_programs_that_sound_leave_nobody_standing_in() {
    let mut w = World::new(vec![tab(1, "A call"), mpv(2, "One")]);
    w.run(5.0, &[2]);
    assert_eq!(w.run(2.9, &[1, 2]), [some("One (mpv)")]);
    assert_eq!(w.run(0.1, &[1, 2]), [None]);
    assert_eq!(w.run(60.0, &[1, 2]), [None]);
    assert_eq!(w.run(10.0, &[2]), [None, some("One (mpv)")]);
}

/// Two that began at about the same time: neither was there before the other, so none of them is
/// shown in between, whichever is the first to have sounded for long.
#[test]
fn two_programs_that_began_together_show_neither() {
    let mut w = World::new(vec![tab(1, "A call"), mpv(2, "One")]);
    assert_eq!(w.run(60.0, &[1, 2]), [None]);
    let mut w = World::new(vec![tab(1, "A call"), mpv(2, "One")]);
    w.run(0.5, &[2]);
    let seen = w.run(60.0, &[1, 2]);
    assert_eq!(seen, [None, some("One (mpv)"), None]);
}

/// A chime of more than a second beside music, from another program or from a tab of the paused
/// player's browser: the music's title stays, during it and after it, however often it comes.
#[test]
fn a_chime_beside_music_leaves_its_title() {
    let own = StreamSeen::playing(3, Some(FIREFOX), "Firefox", "A chat");
    let mut w = World::new(vec![tab(1, "A chat"), mpv(2, "One"), own]);
    w.run(5.0, &[2]);
    for chime in [1, 3] {
        for _ in 0..4 {
            assert_eq!(w.run(1.3, &[chime, 2]), [some("One (mpv)")], "{chime}");
            assert_eq!(w.run(3.0, &[2]), [some("One (mpv)")], "{chime}");
        }
    }
}

/// One mpv per file: each is a process of its own. The one that ended does not count beside the
/// next, and keeps its title until the next one sounds.
#[test]
fn a_program_that_ended_gives_way_to_the_next() {
    let track = |serial: u64, pid, title: &str| {
        StreamSeen::playing(serial, Some(pid), "mpv", &format!("{title} - mpv"))
    };
    let mut w = World::new(vec![track(1, 201, "One")]);
    w.run(10.0, &[1]);
    w.streams = vec![track(2, 202, "Two")];
    assert_eq!(w.run(0.9, &[2]), [some("One (mpv)")]);
    assert_eq!(w.run(9.0, &[2]), [some("Two (mpv)")]);
    // The end of a short one, with the one before it still held: the last title stays.
    w.streams = vec![track(3, 203, "Three")];
    assert_eq!(w.run(2.0, &[3]), [some("Two (mpv)"), some("Three (mpv)")]);
    w.streams = Vec::new();
    assert_eq!(w.run(3.0, &[]), [some("Three (mpv)")]);
    // Another program than mpv is no other case.
    w.streams = vec![tab(4, "A song")];
    assert_eq!(
        w.run(9.0, &[4]),
        [some("Three (mpv)"), some("A song (Chat)")]
    );
}

/// The player's own program never stands in for it, and counts as one that sounds.
#[test]
fn the_players_own_sound_is_not_another_programs() {
    let own = || StreamSeen::playing(1, Some(FIREFOX), "Firefox", "Another tab");
    let mut w = World::new(vec![own()]);
    assert_eq!(w.run(5.0, &[1]), [None]);
    let mut w = World::new(vec![own(), mpv(2, "One")]);
    assert_eq!(w.run(5.0, &[1, 2]), [None]);
    // By name when the player's process id is on no stream (Chromium's sound is another process).
    let mut w = World::new(vec![StreamSeen::playing(1, Some(7), "Firefox", "A tab")]);
    assert_eq!(w.run(5.0, &[1]), [None]);
}

/// With no player at all one program that sounds is shown the same way.
#[test]
fn with_no_player_the_one_that_sounds_is_shown() {
    let mut w = World::new(vec![mpv(2, "One")]);
    w.run(2.0, &[2]);
    let by = w.ears.stand_in(&w.streams, None, None, w.now);
    assert_eq!(by.expect("mpv").title.as_deref(), Some("One"));
}

/// Two streams of one program: the title of the one that sounds; the program's name while both
/// sound with two titles; one title when both say the same.
#[test]
fn a_program_with_two_streams_gives_the_title_of_the_one_that_sounds() {
    let mut w = World::new(vec![tab(1, "Silent"), tab(2, "Music")]);
    assert_eq!(w.run(5.0, &[2]), [None, some("Music (Chat)")]);
    assert_eq!(
        w.run(2.0, &[1, 2]),
        [some("Music (Chat)"), some("Chat")],
        "two titles are none"
    );
    assert_eq!(w.run(4.0, &[1]), [some("Chat"), some("Silent (Chat)")]);
    let mut w = World::new(vec![tab(1, "Same"), tab(2, "Same")]);
    assert_eq!(w.run(3.0, &[1, 2]), [None, some("Same (Chat)")]);
}

/// A stream with no title of its own shows its program; a program with no name shows nothing.
#[test]
fn a_stream_with_no_title_is_its_program() {
    let mut w = World::new(vec![StreamSeen::playing(1, None, "Chromium", "Playback")]);
    assert_eq!(w.run(3.0, &[1]), [None, some("Chromium")]);
    let mut w = World::new(vec![StreamSeen::playing(1, None, "", "Playback")]);
    assert_eq!(w.run(3.0, &[1]), [None]);
}

/// A stream whose bytes are no level may be what plays: nothing is guessed beside it.
#[test]
fn beside_a_stream_that_cannot_be_heard_nothing_is_guessed() {
    let mut w = World::new(vec![mpv(2, "One")]);
    w.run(3.0, &[2]);
    let mut encoded = tab(1, "A film");
    encoded.sound = Sound::Encoded;
    w.streams.push(encoded);
    assert_eq!(w.run(1.0, &[2]), [None]);
    w.streams[1].running = false;
    assert_eq!(w.run(1.0, &[2]), [some("One (mpv)")]);
}

/// A long quiet passage with a loud block now and then goes on.
#[test]
fn a_quiet_passage_does_not_end_it() {
    let mut w = World::new(vec![mpv(2, "One")]);
    w.run(3.0, &[2]);
    for _ in 0..5 {
        assert_eq!(w.run(7.0, &[]), [some("One (mpv)")]);
        assert_eq!(w.run(0.1, &[2]), [some("One (mpv)")]);
    }
}
