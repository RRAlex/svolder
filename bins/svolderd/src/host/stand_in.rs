// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Who stands in for the followed player while it does not play: the one other program that
//! really sounds, shown under the title its own stream gives.
//!
//! [`Listening`] belongs to the task that follows the players and has no task of its own. It
//! keeps a meter on each running stream (see [`svolder_host::sounding`]) while three things hold
//! together: a front end that shows what plays is there (a page, a TUI; and [`LINGER`] after the
//! last one left, so a page that is reloaded does not lose the title), the followed player is not
//! playing or there is none, and a stream runs that is not the player's own. Else no meter exists. The streams come
//! with each read of the route; nothing here reads the graph or changes it.

use std::time::Duration;

use svolder_host::route::{Sound, StreamSeen, of_player};
use svolder_host::sounding::{Ears, METERS_MAX, StandIn, StreamMeters};
use svolder_host::{NowPlaying, Status};
use svolder_ipc::host::PlayingView;
use tokio::time::Instant;

/// How long the meters go on after the last front end that shows what plays left.
pub(super) const LINGER: Duration = Duration::from_secs(2);

/// What a [`Listening::refresh`] changed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Moved {
    /// Nothing that is shown.
    Nothing,
    /// The title of the program that stands in.
    Title,
    /// Who is shown: the player, or a program in its place. The route is another one's.
    Who,
}

/// The meters, what they heard, and who stands in because of it.
pub(super) struct Listening {
    /// `None` when there is nothing to listen with.
    meters: Option<Box<dyn StreamMeters>>,
    /// The streams the meters were last put on.
    kept: Vec<u64>,
    /// Whether the graph was read since they were.
    read: bool,
    ears: Ears,
    /// Every output stream, as the last read of the graph gave them.
    streams: Vec<StreamSeen>,
    /// When the meters end, once nobody watches any more.
    until: Option<Instant>,
    watched: bool,
    stand_in: Option<StandIn>,
}

impl Listening {
    pub(super) fn new(meters: Option<Box<dyn StreamMeters>>) -> Self {
        Listening {
            meters,
            kept: Vec::new(),
            read: false,
            ears: Ears::default(),
            streams: Vec::new(),
            until: None,
            watched: false,
            stand_in: None,
        }
    }

    /// Who stands in for the player, as the last [`Listening::refresh`] left it.
    pub(super) fn stand_in(&self) -> Option<&StandIn> {
        self.stand_in.as_ref()
    }

    /// The graph was read, and holds `streams`.
    pub(super) fn saw(&mut self, streams: Vec<StreamSeen>) {
        self.streams = streams;
        self.read = true;
    }

    /// Bring the meters and who stands in up to date with whether somebody watches (`watched`)
    /// and with the followed `player`.
    pub(super) fn refresh(&mut self, watched: bool, player: Option<&NowPlaying>) -> Moved {
        let now = Instant::now();
        if watched {
            self.until = None;
        } else if self.watched {
            self.until = Some(now + LINGER);
        }
        self.watched = watched;
        if self.until.is_some_and(|until| until <= now) {
            self.until = None;
            self.streams.clear();
        }
        let plays = player.is_some_and(|player| player.status == Status::Playing);
        let player = player.map(|player| (player.pid, player.identity.as_str()));
        let listens = (watched || self.until.is_some()) && !plays && self.meters.is_some();
        let (serials, stand_in) = if listens {
            self.ears.forget(&self.streams, now);
            (
                self.audible(player),
                self.ears
                    .stand_in(&self.streams, player, self.stand_in.as_ref(), now),
            )
        } else {
            self.ears = Ears::default();
            (Vec::new(), None)
        };
        // After a read the meters are looked at even where the streams are the same ones: one
        // that ended on its own is started again.
        if let Some(meters) = self.meters.as_mut()
            && (serials != self.kept || (self.read && !serials.is_empty()))
        {
            meters.keep(&serials);
            self.kept = serials;
        }
        self.read = false;
        let who = |by: &Option<StandIn>| by.as_ref().map(|by| (by.program.clone(), by.pid));
        let moved = if who(&stand_in) != who(&self.stand_in) {
            Moved::Who
        } else if stand_in != self.stand_in {
            Moved::Title
        } else {
            Moved::Nothing
        };
        self.stand_in = stand_in;
        moved
    }

    /// The streams worth a meter: every one that runs, the player's own among them (it counts as
    /// a program that sounds), and none when only the player's own do, when one runs that cannot
    /// be listened to, or when more than [`METERS_MAX`] do.
    fn audible(&self, player: Option<(Option<u32>, &str)>) -> Vec<u64> {
        let own = match player {
            Some((pid, identity)) => of_player(&self.streams, pid, identity),
            None => vec![false; self.streams.len()],
        };
        let running = || self.streams.iter().zip(&own).filter(|(s, _)| s.running);
        let serials: Vec<u64> = running()
            .filter(|(stream, _)| stream.sound == Sound::Pcm)
            .map(|(stream, _)| stream.serial)
            .collect();
        let another = running().any(|(_, own)| !own);
        let deaf = running().any(|(stream, _)| stream.sound == Sound::Encoded);
        match another && !deaf && serials.len() <= METERS_MAX {
            true => serials,
            false => Vec::new(),
        }
    }

    /// Wait for something that can change who stands in: a meter's report, which is taken in, a
    /// program's fall into silence, or the end of the time after the last watcher left. It never
    /// finishes while none of them can come.
    pub(super) async fn heard(&mut self) {
        let silence = self.ears.next_silence();
        let end = self.until.into_iter().chain(silence).min();
        let report = async {
            match self.meters.as_mut() {
                Some(meters) if !self.kept.is_empty() => meters.next().await,
                _ => std::future::pending().await,
            }
        };
        tokio::select! {
            heard = report => {
                let stream = self.streams.iter().find(|s| s.serial == heard.serial);
                if let Some(stream) = stream {
                    self.ears.hear(stream, heard.loud, Instant::now());
                }
            }
            () = tokio::time::sleep_until(end.unwrap_or_else(Instant::now)), if end.is_some() => {}
        }
    }
}

/// What a front end is told while `by` stands in: a program that plays, with the title of its
/// stream, and no cover, no position and no buttons. A stream with no title gives the program's
/// name as the title, and then no player's name beside it.
pub(super) fn playing_of(by: &StandIn) -> PlayingView {
    let (title, player) = match &by.title {
        Some(title) => (title.clone(), by.program.clone()),
        None => (by.program.clone(), String::new()),
    };
    PlayingView {
        title,
        player,
        status: "playing".to_string(),
        from_stream: true,
        ..PlayingView::default()
    }
}

/// The program `by` names as the player whose route is read.
pub(super) fn as_player(by: &StandIn) -> NowPlaying {
    NowPlaying {
        identity: by.program.clone(),
        pid: by.pid,
        status: Status::Playing,
        ..NowPlaying::default()
    }
}

#[cfg(test)]
mod tests;
