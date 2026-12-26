// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The streams of the `pw-dump` fixtures as programs with titles, and the names that are no
//! title.

use super::super::{PlayerMatch, look};
use super::*;

const TWO_STREAMS: &str = include_str!("../../../tests/fixtures/pw-dump/two-streams.json");
const ELSEWHERE: &str = include_str!("../../../tests/fixtures/pw-dump/stream-elsewhere.json");
const HOST_EQ: &str = include_str!("../../../tests/fixtures/pw-dump/host-eq.json");
const LIVE_CHAIN: &str = include_str!("../../../tests/fixtures/pw-dump/live-chain.json");

const FIREFOX_PID: u32 = 123_123;

fn streams(dump: &str) -> Vec<StreamSeen> {
    look(dump, None, "", None)
        .expect("the fixture is a pw-dump")
        .streams
}

fn title(media_name: &str, program: &str) -> Option<String> {
    title_of(media_name, &[program.to_string()])
}

/// `dump` with `edit` made to every stream node's `info`.
fn edited(dump: &str, edit: impl Fn(&mut Value)) -> String {
    let mut objects: Vec<Value> = serde_json::from_str(dump).expect("valid JSON");
    for object in &mut objects {
        if object["info"]["props"]["media.class"] == "Stream/Output/Audio" {
            edit(&mut object["info"]);
        }
    }
    serde_json::to_string(&objects).expect("it serialises")
}

#[test]
fn every_stream_is_a_program_with_what_it_says_it_plays() {
    let seen = streams(TWO_STREAMS);
    let told: Vec<_> = seen
        .iter()
        .map(|s| {
            let title = s.title.as_deref();
            (s.serial, s.program.as_str(), title, s.running)
        })
        .collect();
    assert_eq!(
        told,
        [
            (94, "speech-dispatcher-dummy", None, false),
            (1543, "Firefox", None, false),
            (1799, "Fixture Other", None, true),
            (1800, "pw-cat", None, true),
        ]
    );
    assert_eq!(seen[1].pid, Some(FIREFOX_PID));
    assert!(seen.iter().all(|s| s.sound == Sound::Pcm));
}

/// A stream that plays into another sink does not run into the default one; one that goes
/// through the computer EQ does, and the EQ's own output is no program's stream.
#[test]
fn only_what_reaches_the_default_sink_runs() {
    let running = |dump: &str| -> Vec<String> {
        let seen = streams(dump).into_iter();
        seen.filter(|s| s.running).map(|s| s.program).collect()
    };
    assert_eq!(running(ELSEWHERE), Vec::<String>::new());
    assert_eq!(running(HOST_EQ), ["pw-cat"]);
    assert_eq!(running(LIVE_CHAIN), ["pw-cat"]);
    assert!(streams(LIVE_CHAIN).iter().all(|s| s.program != "svolder"));
}

/// The sound of svolder's own intro, as `pw-play` runs it, is no program that plays.
#[test]
fn svolders_own_sound_is_left_out() {
    let named = |name: &str| {
        let dump = edited(TWO_STREAMS, |info| {
            if info["props"]["object.serial"] == 1800 {
                info["props"]["application.name"] = Value::from(name);
                info["props"]["media.name"] = Value::from("svolder intro");
            }
        });
        let seen = streams(&dump);
        seen.iter().map(|s| s.serial).collect::<Vec<_>>()
    };
    assert_eq!(named(APPLICATION), [94, 1543, 1799]);
    assert_eq!(named("svolder fan radio"), [94, 1543, 1799, 1800]);
    // Its stream still mixes into what is heard, so the path line counts it.
    let dump = edited(TWO_STREAMS, |info| {
        info["props"]["application.name"] = Value::from(APPLICATION);
    });
    let look = look(&dump, None, "", None).expect("a pw-dump");
    assert_eq!((look.streams.len(), look.facts.others_mixing), (0, 2));
}

/// An encoded or one-bit stream has no level to hear, and one with no format yet is neither.
#[test]
fn a_stream_that_is_no_plain_samples_is_told_apart() {
    for (subtype, sound) in [
        ("iec958", Sound::Encoded),
        ("dsd", Sound::Encoded),
        ("raw", Sound::Pcm),
    ] {
        let dump = edited(TWO_STREAMS, |info| {
            info["params"]["Format"][0]["mediaSubtype"] = Value::from(subtype);
        });
        assert!(streams(&dump).iter().all(|s| s.sound == sound), "{subtype}");
    }
    let none = edited(TWO_STREAMS, |info| {
        info["params"]["Format"] = Value::Array(Vec::new());
    });
    assert!(streams(&none).iter().all(|s| s.sound == Sound::Unknown));
}

/// The player's own streams are the ones the route takes as its: by process id, and by name only
/// when no stream has that id.
#[test]
fn the_players_own_streams_are_found_as_the_route_finds_them() {
    let seen = streams(TWO_STREAMS);
    let own = |pid, identity| -> Vec<String> {
        let own = of_player(&seen, pid, identity);
        let both = seen.iter().zip(own);
        both.filter(|(_, own)| *own)
            .map(|(s, _)| s.program.clone())
            .collect()
    };
    assert_eq!(own(Some(FIREFOX_PID), "Mozilla Firefox"), ["Firefox"]);
    assert_eq!(own(Some(7), "Mozilla Firefox"), ["Firefox"]);
    assert_eq!(own(Some(FIREFOX_PID), "pw-cat"), ["Firefox"], "pid first");
    assert_eq!(own(None, ""), Vec::<String>::new());
    assert_eq!(own(Some(7), "Nobody"), Vec::<String>::new());
}

/// A stream asked for by its serial is the route's own, whatever else its program plays; one that
/// is gone falls back to the program.
#[test]
fn the_route_can_be_read_for_one_stream() {
    let read = |serial| {
        look(TWO_STREAMS, None, "Fixture Other", Some(serial))
            .expect("a pw-dump")
            .facts
    };
    let cat = read(1800);
    assert_eq!(cat.player_match, PlayerMatch::Pid);
    assert_eq!(cat.player.expect("a stream").rate_hz, Some(44_100));
    assert_eq!(cat.others_mixing, 1);
    let gone = read(9_999);
    assert_eq!(gone.player_match, PlayerMatch::Name);
    assert_eq!(gone.player.expect("a stream").rate_hz, Some(48_000));
    // Not into the default sink: not the route's stream either.
    let idle = look(ELSEWHERE, None, "Nobody", Some(1543)).expect("a pw-dump");
    assert_eq!(idle.facts.player_match, PlayerMatch::Pid);
}

#[test]
fn a_title_loses_the_programs_name_at_its_end() {
    let plain = Some("Fire x High Life".to_string());
    assert_eq!(title("Fire x High Life - mpv", "mpv"), plain);
    assert_eq!(title("Fire x High Life — MPV", "mpv"), plain);
    assert_eq!(title("Fire x High Life", "mpv"), plain);
    // Only the program's own name goes, and only at the end.
    assert_eq!(
        title("Fire x High Life - mpv", "VLC").as_deref(),
        Some("Fire x High Life - mpv")
    );
    assert_eq!(
        title("mpv - a history - mpv", "mpv").as_deref(),
        Some("mpv - a history")
    );
    assert_eq!(
        title("A video - YouTube", "mpv").as_deref(),
        Some("A video - YouTube")
    );
}

/// The name of a browser's stream is the title of the page, a private window's too: a browser has
/// no title, whichever of its names says what it is.
#[test]
fn a_browser_gives_no_title() {
    for browser in [
        "Firefox",
        "firefox-esr",
        "org.mozilla.firefox",
        "Mozilla Firefox",
        "LibreWolf",
        "io.gitlab.librewolf-community",
        "zen",
        "app.zen_browser.zen",
        "Tor Browser",
        "mullvadbrowser",
        "Floorp",
        "Waterfox",
        "Chromium",
        "google-chrome",
        "Brave-browser",
        "vivaldi-bin",
        "msedge",
        "org.gnome.Epiphany",
        "WebKitWebProcess",
        "QtWebEngineProcess",
        "thunderbird",
    ] {
        assert_eq!(title("Secret Game Title", browser), None, "{browser}");
        let names = ["AudioIPC Server".to_string(), browser.to_string()];
        assert_eq!(title_of("Secret Game Title", &names), None, "{browser}");
    }
    for program in ["mpv", "Zenith Player", "pw-cat", "Operator", "Celluloid"] {
        let shown = title("A Game Title", program);
        assert_eq!(shown.as_deref(), Some("A Game Title"), "{program}");
    }
}

/// The route says nothing a stream is named by: neither beside the streams nor when it is read for
/// the browser's own.
#[test]
fn a_route_names_no_page() {
    assert!(TWO_STREAMS.contains("A video - YouTube"));
    for (pid, asked) in [(None, None), (Some(FIREFOX_PID), None), (None, Some(1543))] {
        let look = look(TWO_STREAMS, pid, "Firefox", asked).expect("the fixture is a pw-dump");
        assert!(look.facts.player.is_some(), "{pid:?} {asked:?}");
        let facts = serde_json::to_string(&look.facts).expect("it serialises");
        assert!(!facts.contains("YouTube"), "{facts}");
        let streams = format!("{:?}", look.streams);
        assert!(!streams.contains("YouTube"), "{streams}");
    }
}

/// A browser built from Firefox whose name nobody knows is told by the audio library its stream
/// names, which is Firefox's own.
#[test]
fn a_browser_of_another_name_is_told_by_its_audio_library() {
    let fork = TWO_STREAMS
        .replace("Firefox", "Nightowl")
        .replace("firefox", "nightowl");
    let title = |dump: &str| {
        let seen = streams(dump).into_iter().find(|s| s.serial == 1543);
        let seen = seen.expect("the browser's stream");
        assert_eq!(seen.program, "Nightowl");
        seen.title
    };
    assert_eq!(title(&fork), None);
    let other = fork.replace("cubeb-output-v1:", "sink-input-by-application-name:");
    assert_eq!(title(&other).as_deref(), Some("A video - YouTube"));
}

/// mpv takes the scheme and the folders off an address and undoes its escapes before it names
/// its stream: what is left with the query, or with the name and password, is no title.
#[test]
fn an_address_with_a_key_in_it_is_no_title() {
    for name in [
        "stream.wav?token=SECRETKEY - mpv",
        "stream.mp3?token=abc - mpv",
        "universal?UserId=1&api_key=abc - mpv",
        "stream?name=My Song&api_key=abc - mpv",
        "b&key=SECRET - mpv",
        "live#access_token=abc - mpv",
        "?key=abc",
        "user:secret@radio.example - mpv",
        "user:secret@radio.example:8000 - mpv",
    ] {
        assert_eq!(title(name, "mpv"), None, "{name:?}");
    }
    for kept in [
        "Who? = Me",
        "What Is Love?",
        "Rock & Roll = Life",
        "E=mc² & More",
        "Live: Me @ The Club",
        "Artist: Song @Home",
        "Song #1 (2+2=4)",
    ] {
        assert_eq!(title(kept, "mpv").as_deref(), Some(kept));
    }
}

#[test]
fn a_name_that_is_no_title_is_none() {
    for name in [
        "",
        "  ",
        "-",
        "…",
        "AudioStream",
        "audio-src",
        "Playback",
        "playback stream",
        "ALSA Playback",
        "pipe",
        "mpv",
        "MPV",
        " - mpv",
        "mpv - mpv",
        "\u{202e}\u{7}",
        "https://user:secret@radio.example/live?key=1",
        "file:///home/someone/a.flac",
    ] {
        assert_eq!(title(name, "mpv"), None, "{name:?}");
    }
    // A title that only holds such a word is a title.
    assert_eq!(title("Playback FM", "mpv").as_deref(), Some("Playback FM"));
}

/// A path shows the file's name, never the folders it is in.
#[test]
fn a_path_is_cut_to_the_files_name() {
    assert_eq!(
        title("/home/someone/Private/01 Intro.flac", "pw-cat").as_deref(),
        Some("01 Intro.flac")
    );
    assert_eq!(
        title("/home/someone/01 Intro.flac - mpv", "mpv").as_deref(),
        Some("01 Intro.flac")
    );
    assert_eq!(title("/home/someone/", "mpv"), None);
}

/// A title is one line of plain text of a bounded length, whatever the stream says.
#[test]
fn a_title_is_cleaned_and_cut() {
    assert_eq!(
        title(
            "  A\ttitle\r\nwith \u{1b}[31m\u{202e}tricks\u{2069} \0",
            "x"
        )
        .as_deref(),
        Some("A title with [31mtricks")
    );
    let long = title(&"é".repeat(5_000), "x").expect("a title");
    assert_eq!(long.chars().count(), TITLE_MAX);
    assert!(long.ends_with('…'));
    let whole = "é".repeat(TITLE_MAX);
    assert_eq!(title(&whole, "x"), Some(whole));
    // Other scripts and joined emoji stay as they are.
    for kept in ["שלום עולם", "音楽 👩‍🎤", "Кино"] {
        assert_eq!(title(kept, "x").as_deref(), Some(kept));
    }
}

/// The program's name is text from outside too.
#[test]
fn a_programs_name_is_cleaned_and_cut() {
    let dump = edited(TWO_STREAMS, |info| {
        info["props"]["application.name"] = Value::from(format!("a\n{}", "b".repeat(900)));
    });
    for stream in streams(&dump) {
        assert!(stream.program.starts_with("a b"), "{}", stream.program);
        assert_eq!(stream.program.chars().count(), TITLE_MAX);
    }
}
