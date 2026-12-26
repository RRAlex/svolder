// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What really sounds: which one program makes a sound while the followed player does not play,
//! so its stream's own title can be shown in the player's place.
//!
//! PipeWire lists a silent browser tab as `running` beside the music, so each running stream is
//! listened to on its own ([`StreamMeters`], [`PwMeters`]), and only its level is kept.
//! [`Ears`] is the rule, pure and with the time handed in: a stream sounds once [`START_LOUD`]
//! of the last [`START_WITHIN`] was at or above [`LOUD`], and its program goes on sounding until
//! nothing of it was that loud for [`HOLD`], which carries a title over the pause between two
//! tracks. The rule is the program's and not the stream's, because a program opens a new stream
//! when the next track has another rate. [`Ears::stand_in`] is the decision: one program that is
//! not the player's sounds, or nobody stands in. Beside a program that sounded for long
//! ([`LONG_LOUD`] of [`LONG_WITHIN`]), one that began after that counts only once it did too, so
//! a chime does not take the music's title away.

use std::collections::{HashMap, VecDeque};
use std::time::Duration;

use tokio::time::Instant;

use crate::route::{Sound, StreamSeen, of_player};

mod meters;

pub use meters::{Heard, METERS_MAX, PwMeters, StreamMeters, pw_meter_args};

/// The peak from which a block counts as sound: -80 dBFS. A silent file in a browser and the
/// dither of a silent track are below it, and both are not zero.
pub const LOUD: f32 = 1e-4;

/// How much of [`START_WITHIN`] has to be loud for a stream to start to sound: longer than a
/// notification.
pub const START_LOUD: Duration = Duration::from_secs(1);

/// The stretch of time [`START_LOUD`] is counted in.
pub const START_WITHIN: Duration = Duration::from_millis(1_500);

/// How much of [`LONG_WITHIN`] has to be loud for a program to have sounded for long: longer than
/// a chime.
pub const LONG_LOUD: Duration = Duration::from_secs(3);

/// The stretch of time [`LONG_LOUD`] is counted in.
pub const LONG_WITHIN: Duration = Duration::from_secs(4);

/// How long after its last loud block a program still counts as sounding: a pause between two
/// tracks, the time until the graph is read again and the new stream is heard.
pub const HOLD: Duration = Duration::from_secs(8);

/// The program whose sound is shown while the player does not play.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StandIn {
    /// The program's name; never empty.
    pub program: String,
    /// Its process id, when the graph says.
    pub pid: Option<u32>,
    /// What it plays; `None` when its stream gives no title, or two of its streams give two.
    pub title: Option<String>,
    /// The serial of the stream the title is from.
    pub serial: u64,
}

/// A program: its name and its process id.
type Program = (String, Option<u32>);

/// What was heard of one stream.
#[derive(Debug, Default)]
struct Ear {
    /// When each loud report came and how much of it was loud, over the last [`LONG_WITHIN`].
    recent: VecDeque<(Instant, Duration)>,
    /// When it was last loud.
    last: Option<Instant>,
    /// Whether it was loud for long enough to have started to sound.
    started: bool,
}

impl Ear {
    /// How much of the last `within` was loud, at `now`.
    fn loud(&self, within: Duration, now: Instant) -> Duration {
        self.recent
            .iter()
            .filter(|(at, _)| now.saturating_duration_since(*at) < within)
            .map(|(_, loud)| *loud)
            .sum()
    }
}

/// How long a program that started to sound does so.
#[derive(Debug, Clone, Copy)]
struct Span {
    /// When it started.
    from: Instant,
    /// When it was last loud.
    last: Instant,
    /// When it had sounded for long, once it has.
    long: Option<Instant>,
}

impl Span {
    /// Whether it still counts as sounding at `now`.
    fn held(&self, now: Instant) -> bool {
        held(self.last, now)
    }

    /// Whether `other` is a short sound that began after this one had lasted for long.
    fn outlasts(&self, other: &Span) -> bool {
        other.long.is_none() && self.long.is_some_and(|long| other.from > long)
    }
}

/// What was heard of the streams, and what that makes of their programs.
#[derive(Debug, Default)]
pub struct Ears {
    streams: HashMap<u64, Ear>,
    /// The programs that started to sound.
    programs: HashMap<Program, Span>,
}

impl Ears {
    /// `loud` of the last report of `stream` was at or above [`LOUD`], at `now`.
    pub fn hear(&mut self, stream: &StreamSeen, loud: Duration, now: Instant) {
        let ear = self.streams.entry(stream.serial).or_default();
        ear.recent
            .retain(|(at, _)| now.saturating_duration_since(*at) < LONG_WITHIN);
        if loud.is_zero() {
            return;
        }
        ear.recent.push_back((now, loud));
        ear.last = Some(now);
        ear.started |= ear.loud(START_WITHIN, now) >= START_LOUD;
        let long = (ear.loud(LONG_WITHIN, now) >= LONG_LOUD).then_some(now);
        let program = (stream.program.clone(), stream.pid);
        let span = self.programs.get(&program).filter(|span| span.held(now));
        if ear.started || span.is_some() {
            let span = Span {
                from: span.map_or(now, |span| span.from),
                last: now,
                long: span.and_then(|span| span.long).or(long),
            };
            self.programs.insert(program, span);
        }
    }

    /// Forget what is over at `now`: programs that fell silent, and streams that are not in
    /// `streams` any more.
    pub fn forget(&mut self, streams: &[StreamSeen], now: Instant) {
        self.programs.retain(|_, span| span.held(now));
        self.streams
            .retain(|serial, _| streams.iter().any(|stream| stream.serial == *serial));
        for ear in self.streams.values_mut() {
            if !ear.last.is_some_and(|last| held(last, now)) {
                ear.started = false;
            }
        }
    }

    /// When the next program falls silent if nothing more is heard.
    pub fn next_silence(&self) -> Option<Instant> {
        let last = self.programs.values().map(|span| span.last).min();
        last.map(|last| last + HOLD)
    }

    /// The one program that sounds at `now`, if one alone does. Of several, those with no running
    /// stream in `streams` do not count (a program that ended, beside the one that plays the next
    /// track); with no stream left at all it is `was`, who stood in until now. Beside others that
    /// run, it is the one that outlasts them all.
    fn alone(
        &self,
        streams: &[StreamSeen],
        was: Option<&StandIn>,
        now: Instant,
    ) -> Option<&Program> {
        let sounding: Vec<(&Program, &Span)> = self
            .programs
            .iter()
            .filter(|(_, span)| span.held(now))
            .collect();
        if let [(only, _)] = sounding[..] {
            return Some(only);
        }
        let runs = |program: &Program| streams.iter().any(|s| s.running && is_of(s, program));
        let running: Vec<(&Program, &Span)> = sounding
            .iter()
            .copied()
            .filter(|(program, _)| runs(program))
            .collect();
        if running.is_empty() {
            let mut held = sounding.iter().map(|(program, _)| *program);
            return held.find(|(name, pid)| {
                was.is_some_and(|was| was.program == *name && was.pid == *pid)
            });
        }
        let mut lasting = running.iter().filter(|(program, span)| {
            let mut others = running.iter().filter(|(other, _)| other != program);
            others.all(|(_, other)| span.outlasts(other))
        });
        lasting.next().map(|(program, _)| *program)
    }

    /// Who stands in for a player that does not play, at `now`: the one program that sounds
    /// among `streams`, the last read of the graph, when it is not the player's own (`player`:
    /// its process id and identity). `was` is who stood in until now, and keeps its title while
    /// its program sounds and has no stream to read one from. Nobody does while two programs
    /// sound, or while a stream runs that cannot be listened to.
    pub fn stand_in(
        &self,
        streams: &[StreamSeen],
        player: Option<(Option<u32>, &str)>,
        was: Option<&StandIn>,
        now: Instant,
    ) -> Option<StandIn> {
        let deaf = |stream: &StreamSeen| stream.running && stream.sound == Sound::Encoded;
        if streams.iter().any(deaf) {
            return None;
        }
        let program = self.alone(streams, was, now)?;
        let (name, pid) = program;
        let own = player.map_or_else(Vec::new, |(pid, name)| of_player(streams, pid, name));
        let mut its = streams
            .iter()
            .enumerate()
            .filter(|(_, stream)| is_of(stream, program));
        if name.is_empty() || its.any(|(at, _)| own.get(at) == Some(&true)) {
            return None;
        }
        // Its streams that ran and were loud within the last `within`; those that started to
        // sound only, or a new one just heard for the first time too (the next track's).
        let heard = |started: bool, within: Duration| -> Vec<&StreamSeen> {
            streams
                .iter()
                .filter(|stream| stream.running && is_of(stream, program))
                .filter(|stream| {
                    self.streams.get(&stream.serial).is_some_and(|ear| {
                        let loud = |last| now.saturating_duration_since(last) < within;
                        ear.started >= started && ear.last.is_some_and(loud)
                    })
                })
                .collect()
        };
        let from = [(true, START_WITHIN), (true, HOLD), (false, HOLD)]
            .into_iter()
            .map(|(started, within)| heard(started, within))
            .find(|from| !from.is_empty())
            .unwrap_or_default();
        let was = was.filter(|was| was.program == *name && was.pid == *pid);
        let Some(first) = from.first() else {
            return was.cloned();
        };
        let same = from.iter().all(|stream| stream.title == first.title);
        Some(StandIn {
            program: name.clone(),
            pid: *pid,
            title: first.title.clone().filter(|_| same),
            serial: first.serial,
        })
    }
}

/// Whether `stream` is one of `program`'s.
fn is_of(stream: &StreamSeen, (name, pid): &Program) -> bool {
    stream.program == *name && stream.pid == *pid
}

/// Whether a program last loud at `last` still counts as sounding at `now`.
fn held(last: Instant, now: Instant) -> bool {
    now.saturating_duration_since(last) < HOLD
}

#[cfg(test)]
mod tests;
