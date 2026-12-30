// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The fake host's test songs (`SVOLDER_FAKE_SONG`): music with parts, in place of the endless loop of
//! [`super::synthetic`], for a visualizer that is to be judged where no real music plays. Like the
//! loop they are samples for the [`Analyser`](svolder_host::Analyser) only: nothing is played.
//!
//! There are two, [`FakeSong::Club`] and [`FakeSong::Broken`], and they take turns: the fake player names the
//! song with its own title, cover and length, and when it is over ([`take_turns`]), or on next and previous
//! ([`SongPlayer`]), the other one plays. The samples follow the player ([`Tape`]): they are those of the place
//! its position says, silence while it is paused, and each frame carries the time its last sample
//! is due, so what a page shows and what it hears are one.

use std::sync::OnceLock;
use std::time::Duration;

use async_trait::async_trait;
use futures::StreamExt;
use svolder_host::analysis::FRAME_RATE;
use svolder_host::capture::RATE;
use svolder_host::fake::FakePlayers;
use svolder_host::players::Changes;
use svolder_host::{Button, NowPlaying, Players, Progress, Status, unix_ms};

use self::score::Score;

mod score;
mod songs;
mod voices;

#[cfg(test)]
mod tests;

/// The samples, per channel, that make up one frame.
const HOP: u64 = (RATE / FRAME_RATE) as u64;

/// How far the samples may fall behind the player before they jump to it, in frames: half a second.
const BEHIND: u64 = FRAME_RATE as u64 / 2;

/// How far into a song "previous" goes back to its start, not to the song before.
const RESTART: u64 = 3_000_000;

/// A test song.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum FakeSong {
    /// 124 BPM, four on the floor: a quiet opening, a groove, two builds and two drops with a break between.
    Club,
    /// 172 BPM, a breakbeat: a sudden stop, a drop with no build, a slow part.
    Broken,
}

impl FakeSong {
    /// The song `SVOLDER_FAKE_SONG` names (any case, blanks around); anything else is none.
    pub(crate) fn named(name: &str) -> Option<Self> {
        match name.trim().to_ascii_lowercase().as_str() {
            "club" => Some(FakeSong::Club),
            "broken" => Some(FakeSong::Broken),
            _ => None,
        }
    }

    /// The song that plays after it.
    pub(super) fn next(self) -> Self {
        match self {
            FakeSong::Club => FakeSong::Broken,
            FakeSong::Broken => FakeSong::Club,
        }
    }

    fn title(self) -> &'static str {
        match self {
            FakeSong::Club => "Four on the Test Floor",
            FakeSong::Broken => "Half Time, Full Test",
        }
    }

    fn track_id(self) -> &'static str {
        match self {
            FakeSong::Club => "/org/svolder/fake/song/club",
            FakeSong::Broken => "/org/svolder/fake/song/broken",
        }
    }

    fn art_url(self) -> &'static str {
        match self {
            FakeSong::Club => "file:///svolder-fake/song-club.png",
            FakeSong::Broken => "file:///svolder-fake/song-broken.png",
        }
    }

    /// The picture at `url`, when it is one of the songs' covers.
    pub(super) fn cover(url: &str) -> Option<&'static [u8]> {
        [FakeSong::Club, FakeSong::Broken]
            .into_iter()
            .find(|song| song.art_url() == url)
            .map(|song| match song {
                FakeSong::Club => include_bytes!("song/cover-club.png").as_slice(),
                FakeSong::Broken => include_bytes!("song/cover-broken.png").as_slice(),
            })
    }

    /// The song as it is written, made at its first use.
    fn score(self) -> &'static Score {
        static CLUB: OnceLock<Score> = OnceLock::new();
        static BROKEN: OnceLock<Score> = OnceLock::new();
        match self {
            FakeSong::Club => CLUB.get_or_init(songs::club),
            FakeSong::Broken => BROKEN.get_or_init(songs::broken),
        }
    }

    /// Its length, in microseconds.
    fn length_us(self) -> u64 {
        u64::from(self.score().samples()) * 1_000_000 / u64::from(RATE)
    }

    /// The track as the fake player shows it, playing from its start now.
    pub(super) fn playing(self) -> NowPlaying {
        NowPlaying {
            title: self.title().to_string(),
            artist: "The Fakes".to_string(),
            album: "Songs for a Silent Sink".to_string(),
            genre: vec!["Test".to_string()],
            identity: "Fake Player".to_string(),
            status: Status::Playing,
            art_url: Some(self.art_url().to_string()),
            track_id: Some(self.track_id().to_string()),
            length_us: Some(self.length_us()),
            progress: Some(Progress {
                position_us: 0,
                rate_milli: 1000,
                read_at_ms: unix_ms(),
            }),
            pid: Some(std::process::id()),
        }
    }

    /// The song `now` is, if it is one.
    fn of(now: &NowPlaying) -> Option<Self> {
        [FakeSong::Club, FakeSong::Broken]
            .into_iter()
            .find(|song| now.track_id.as_deref() == Some(song.track_id()))
    }
}

/// Where a player is in its track at `now_ms`, in microseconds.
fn position_us(now: &NowPlaying, now_ms: u64) -> u64 {
    let Some(progress) = now.progress else {
        return 0;
    };
    match now.status {
        Status::Playing => {
            progress.position_us + now_ms.saturating_sub(progress.read_at_ms) * 1_000
        }
        _ => progress.position_us,
    }
}

/// Plays the other song each time one is over, for as long as the players live. A player that is paused, gone
/// or on another track is left alone.
pub(super) async fn take_turns(players: FakePlayers) {
    let mut changes = players.changes();
    loop {
        let playing = players
            .now_playing()
            .filter(|now| now.status == Status::Playing)
            .and_then(|now| Some((FakeSong::of(&now)?, position_us(&now, unix_ms()))));
        let Some((song, position)) = playing else {
            if changes.next().await.is_none() {
                return;
            }
            continue;
        };
        let left = Duration::from_micros(song.length_us().saturating_sub(position));
        tokio::select! {
            change = changes.next() => if change.is_none() {
                return;
            },
            () = tokio::time::sleep(left) => players.set(Some(song.next().playing())),
        }
    }
}

/// The fake player with the songs in it: next plays the other song, and so does previous in the first three
/// seconds of one; later it goes back to the song's start. The rest is the fake player's own.
pub(super) struct SongPlayer(pub(super) FakePlayers);

#[async_trait]
impl Players for SongPlayer {
    fn now_playing(&self) -> Option<NowPlaying> {
        self.0.now_playing()
    }

    fn changes(&self) -> Changes {
        self.0.changes()
    }

    async fn press(&self, button: Button) -> bool {
        let taken = self.0.press(button).await;
        let Some(now) = self.0.now_playing() else {
            return taken;
        };
        let song = FakeSong::of(&now);
        let to = match button {
            Button::Next => song.map(FakeSong::next),
            Button::Previous if position_us(&now, unix_ms()) < RESTART => song.map(FakeSong::next),
            Button::Previous => song,
            Button::Play | Button::Pause => None,
        };
        if let Some(to) = to {
            self.0.set(Some(NowPlaying {
                status: now.status,
                ..to.playing()
            }));
        }
        taken
    }
}

/// The samples of what the fake player plays, a frame's worth at a time.
pub(super) struct Tape {
    players: FakePlayers,
    /// The song the last samples were of, and the frame after them.
    at: Option<(FakeSong, u64)>,
    /// When the last silent samples were due, in milliseconds on the Unix clock.
    silent_ms: u64,
}

impl Tape {
    pub(super) fn new(players: FakePlayers) -> Self {
        Tape {
            players,
            at: None,
            silent_ms: 0,
        }
    }

    /// The samples due at `now_ms`, interleaved left then right, with the time the last of them is due; or how long there
    /// is to wait for them. A song that was begun elsewhere, or that the samples fell far behind, goes on
    /// from where the player is.
    fn due(&mut self, now_ms: u64) -> Result<(Vec<f32>, u64), Duration> {
        const FRAME_US: u64 = 1_000_000 / FRAME_RATE as u64;
        let playing = self
            .players
            .now_playing()
            .filter(|now| now.status == Status::Playing)
            .and_then(|now| Some((FakeSong::of(&now)?, position_us(&now, now_ms))));
        let Some((song, position)) = playing else {
            self.at = None;
            let next = self.silent_ms + FRAME_US / 1_000;
            if now_ms < next {
                return Err(Duration::from_millis(next - now_ms));
            }
            self.silent_ms = now_ms;
            return Ok((vec![0.0; HOP as usize * 2], now_ms));
        };
        // The frames whose last sample has been played.
        let played = position * u64::from(RATE) / 1_000_000 / HOP;
        let frame = match self.at {
            Some((was, next)) if was == song && next <= played + 1 && next + BEHIND >= played => {
                next
            }
            _ => played.saturating_sub(1),
        };
        self.at = Some((song, frame));
        let end_us = (frame + 1) * HOP * 1_000_000 / u64::from(RATE);
        if end_us > position {
            return Err(Duration::from_micros(end_us - position));
        }
        self.at = Some((song, frame + 1));
        let samples = song.score().block((frame * HOP) as u32, HOP as usize);
        Ok((samples, now_ms - (position - end_us) / 1_000))
    }

    /// The next samples, when they are due. Dropped while it waits, it has lost none.
    pub(super) async fn next(&mut self) -> (Vec<f32>, u64) {
        loop {
            match self.due(unix_ms()) {
                Ok(samples) => return samples,
                Err(wait) => tokio::time::sleep(wait).await,
            }
        }
    }
}
