// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Writing to a device that takes its time (`Profile::pace`): one whose volume walks to the level
//! written and reports each step it passes, that ignores what comes too soon after a report, and
//! that says nothing to a write of the value it holds.
//!
//! Nothing here waits: a write goes out, or is kept until its time, and [`Session::recv`] writes
//! what is kept.
//!
//! - What takes sound away (a mute, a power-off, a level no louder than the one read or the one on
//!   its way) goes out at once. The device may have ignored it, so it is looked at again when the
//!   quiet after the last report is over. A mute or a power-off is written again until the device has
//!   said it, also where nothing is heard at all, for it cannot let sound through. A level is written
//!   again only straight after a report of the volume above it: whatever else happens it may be a
//!   raise, over a hand that nobody heard of. Where the volume is not known it is asked for.
//! - Anything else waits for the quiet, and a raise for the end of the walk that is on, since every
//!   step of that walk starts the quiet anew. It is written once. Where another hand turns the volume
//!   meanwhile that hand has the last word, but for the presses that wait, which are counted again
//!   from the new level at once: the next press goes on from there.
//! - A report that comes closer to the level on its way, by no more than the steps there was time for,
//!   is one of that walk. Any other is another hand's, and ends it.
//! - The last level asked for is where the volume ends, on a way nobody here knows of too: one that
//!   another session began, or that was on before the link came up. While reports show the volume going
//!   up a step at a time past what was asked for, or standing above it, that is written again; a louder
//!   level is written once the volume has been stopped where it is.

use std::time::Duration;

use futures::StreamExt;
use svolder_profiles::{Pace, roles, safety};
use svolder_proto::{FunctionId, Message, encode_command};
use tokio::time::Instant;

use super::{Basis, Session, rewrite, same_value};
use crate::error::BleError;

/// How often reports have a write that takes sound away looked at again at most: once for each step of
/// the longest walk.
const TRIES: u32 = 130;

/// How many looks land in the time a walk leaves free between two quiets, wherever that is, on a
/// device whose quiet is as long as its profile says.
const LOOKS: u32 = 6;

/// How long [`Session::close`] goes on with what is kept: some quiets, and the looks after them.
const FAREWELL: Duration = Duration::from_millis(1500);

/// How long what takes sound away, and the device never showed it took, may still be written again with
/// no report that shows the volume going up, or moving above it: reports are lost for some seconds at
/// times. The device is asked for one until then, and what waits for one is given up after it.
const UNHEARD: Duration = Duration::from_secs(10);

/// How long a level stays in doubt that the device says nothing of: longer than any link is silent.
const FOREVER: Duration = Duration::from_secs(24 * 60 * 60);

/// Where a level is on its way to, on a device that takes its time.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Heading {
    /// The raw step it ends at.
    pub to: i64,
    /// What it read when it set out.
    pub began: i64,
    /// Whether that step is kept until the device takes it, and not written yet.
    pub waits: bool,
    /// Until when it counts as on its way, should the device say nothing more.
    pub until: Instant,
    /// Until when a press goes on from it, should the device say nothing more: a volume that takes
    /// longer than this for a step may stand.
    pub sure: Instant,
}

impl Heading {
    /// Whether `raw` is a level on this way.
    pub fn passes(&self, raw: i64) -> bool {
        (self.began.min(self.to)..=self.began.max(self.to)).contains(&raw)
    }

    /// The step a change of the level is worked out from while it reads `reading`: the one it is on
    /// its way to. A raise the device has said nothing of for longer than a step takes may have been
    /// lost, so nothing goes on from it; a lowering counts for as long as it may take.
    pub fn goes_on_from(&self, reading: i64) -> i64 {
        let now = Instant::now();
        match now < self.until && (self.to < reading || now < self.sure) {
            true => self.to,
            false => reading,
        }
    }
}

/// How a write that was kept ended, where it was not written as it was handed over.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Kept {
    /// The level's function.
    pub id: FunctionId,
    /// The raw step handed over.
    pub handed: i64,
    /// The step written in its place, `None` where none was.
    pub written: Option<i64>,
}

/// The times of a device that takes its time.
#[derive(Clone, Copy)]
struct Times {
    /// How long after a report it may ignore a write.
    settle: Duration,
    /// How long its volume takes for a step.
    step: Duration,
    /// How long a write waits for a report ([`super::SessionConfig::set_timeout`]).
    wait: Duration,
    /// Whether it reports a write of the value it holds.
    echoes_unchanged: bool,
}

impl Times {
    /// The longest a volume that is walking goes without a report.
    fn stride(&self) -> Duration {
        self.step * 3 / 2 + self.settle
    }

    /// The most steps a walk takes in `long`, its reports a little early or late.
    fn steps(&self, long: Duration) -> u64 {
        let whole = long.as_millis().checked_div(self.step.as_millis());
        whole.map_or(u64::MAX, |whole| whole as u64 + 1)
    }

    /// How long after a write a report may still come that the device sent before it heard that: no way
    /// that it sets out on with it comes with one as soon.
    fn crossing(&self) -> Duration {
        self.step * 2 / 3
    }

    /// How long after a report a write is looked at, once `tries` reports have had it looked at. In
    /// the middle of a walk there is only the time between the end of one quiet and the next step to
    /// land in, and how long the way there and back takes is not known: the looks move through a step
    /// by thirds, and by the sixths between them after that.
    fn quiet(&self, tries: u32) -> Duration {
        let sixths = [0, 2, 4, 1, 3, 5][(tries % LOOKS) as usize];
        self.settle.saturating_sub(self.step * sixths / LOOKS)
    }
}

/// What is on its way on one function.
#[derive(Default)]
pub(super) struct Paced {
    /// When the device last reported it, on this link.
    heard: Option<Instant>,
    /// The raw step last reported, where it is a level.
    reads: Option<i64>,
    /// What the level read when it set out on the way it is on.
    began: Option<i64>,
    /// When the first write of what is on its way went out.
    set_out: Option<Instant>,
    /// The last write that went out, until the device is where it asks.
    sent: Option<Sent>,
    /// The steps written before that one that the level may still be on its way to: the device may
    /// have ignored the last.
    older: Vec<i64>,
    /// Whether nobody knows if the level is still on its way there, or in another hand: some reports
    /// were lost, or none comes. Until it is seen to stand it counts as the lower of what it reads and
    /// what was asked for last wherever something is worked out from it, and as the louder one for what
    /// lets sound through.
    doubt: bool,
    /// The write that waits for its time.
    parked: Option<Parked>,
    /// The write that waited and was dropped after a gap in the reports, until something else is asked
    /// for: nobody is told that it was done.
    dropped: Option<Message>,
    /// Whether a write since the last report was never answered: what that report said may be over.
    open: bool,
    /// When a report last showed the level go up a step on a way that nobody here asked for.
    strays: Option<Instant>,
    /// The write the device seems to have done, until it has said nothing against it for a while.
    held: Option<Sent>,
    /// When the level was first reported where it is, or, where something was written since, when it had
    /// to leave for that.
    came: Option<Instant>,
}

/// A write that went out.
#[derive(Clone)]
struct Sent {
    message: Message,
    /// How it was worked out.
    basis: Option<Basis>,
    /// The raw step, where it is a level.
    to: Option<i64>,
    /// What the level read as it first went out.
    left: Option<i64>,
    /// When it first went out.
    first: Instant,
    /// When it last went out, or a report last showed the level on its way.
    seen: Instant,
    /// When it first went out, or another function's report last gave the device a reason not to have
    /// heard it.
    stirred: Instant,
    /// When it first went out, or a report last showed the level going up, or down to somewhere above it.
    rose: Instant,
    /// Whether it takes sound away.
    lowers: bool,
    /// Whether a report has shown that the device took it.
    taken: bool,
    /// Whether the last report shows the level on its way down to it, or to a step written shortly
    /// before.
    nears: bool,
    /// When it is written once more. For a level that is set by a report from above it and unset by any
    /// other, but for the end of the quiet that a write fell into.
    again: Option<Instant>,
    /// How often a report has had it looked at again.
    tries: u32,
    /// How often one had what it took the place of, which the device did not hear either.
    before: u32,
    /// Whether the level had stood for a while as it first went out.
    rested: bool,
    /// Whether the level had been seen on a way that this session has sent it on.
    known: bool,
    /// How many reports that come closer it takes until it counts as taken, and one more: the level may
    /// have been on its way down already, and end above it. 0 where it was not.
    doubts: u32,
    /// Whether the first of those came as late as the first step of a volume that stood.
    likely: bool,
    /// When the device was asked where the level stands, since a report last showed it on its way.
    asked: Option<Instant>,
}

impl Sent {
    /// Whether the volume is to end there on a way nobody here asked for too: a press up asks for a
    /// step more than it is, and for no level.
    fn stays(&self) -> bool {
        !matches!(self.basis, Some(Basis::Press { by, .. }) if by > 0)
    }

    /// `message`, a write of the raw step `to` where it is a level, that goes out `now`.
    fn new(message: Message, to: Option<i64>, now: Instant) -> Self {
        Self {
            message,
            basis: None,
            to,
            left: None,
            first: now,
            seen: now,
            stirred: now,
            rose: now,
            lowers: false,
            taken: false,
            nears: false,
            again: None,
            tries: 0,
            before: 0,
            rested: false,
            known: false,
            doubts: 0,
            likely: false,
            asked: None,
        }
    }

    /// Whether it takes sound away and the device, which reports something `now`, may have been
    /// ignoring what came as it went out: that is the `first` it says since, or it says it soon.
    fn unseen(&self, first: bool, now: Instant, times: &Times) -> bool {
        let open = first || self.again.is_some() || now < self.seen + times.settle;
        self.lowers && !self.taken && self.tries < TRIES && open
    }

    /// Until when a report may still say that the device has not done it, where it seems to have.
    fn unsaid(&self, times: &Times) -> Instant {
        self.seen
            + match self.to {
                Some(_) if !self.rested => times.stride(),
                _ => times.settle,
            }
    }

    /// How long after a report it is looked at next.
    fn quiet(&self, times: &Times) -> Duration {
        times.quiet(self.before + self.tries)
    }

    /// A report shows the level on its way `now`.
    fn moves(&mut self, now: Instant) {
        self.seen = now;
        self.asked = None;
    }

    /// When the device is asked where the level stands, `long` after it was last heard or asked, or at
    /// once where another function's report says that it may not have heard the write.
    fn asks(&self, long: Duration) -> Instant {
        let last = self.asked.unwrap_or(self.seen).max(self.seen);
        match self.stirred > last {
            true => self.stirred,
            false => last + long,
        }
    }

    /// When the device is asked no more where the level stands.
    fn given_up(&self) -> Instant {
        self.seen.max(self.stirred) + UNHEARD
    }

    /// Whether it takes sound away and may still be written again, should the device not have heard it.
    fn owed(&self, now: Instant) -> bool {
        self.lowers && !self.taken && now < self.rose + UNHEARD
    }

    /// Look at it once more `at` that moment.
    fn look_at(&mut self, at: Instant) {
        self.again = Some(at);
        self.tries += 1;
    }
}

/// A write that waits for its time.
struct Parked {
    message: Message,
    basis: Option<Basis>,
    /// When it was asked for.
    since: Instant,
    /// The raw step the level is at once what went out before this has landed, the last of it that the
    /// device took: what a press that waits goes on from.
    counts_on: Option<i64>,
    /// The step the presses that wait were counted from, where it is one of them: what lies between it
    /// and the step asked for is all they ask for.
    pressed_from: Option<i64>,
    /// Whether another hand has turned the level above it since, so that it waits for nothing.
    lowers: bool,
    /// Whether the level went past it on its way down, so that it waits until that is seen to stand.
    passed: bool,
}

/// What a report tells of the last write to its function.
#[derive(Clone, PartialEq)]
enum Told {
    /// That the device took it.
    Taken,
    /// That another hand has turned the level to that raw step.
    Turned(i64),
    /// That the device ignored it and went past it on an older way, and how it was worked out.
    Passed(Message, Option<Basis>),
    /// That the level, now at that raw step, was on its way up before it went out.
    Strayed(i64),
    /// None of these.
    Nothing,
}

/// Whether a write worked out by `basis` asks for a level as such, wherever that leaves it.
fn as_such(basis: Option<Basis>) -> bool {
    matches!(basis, None | Some(Basis::Asked))
}

/// Whether a level worked out by `basis` is gone back up to where the device went past it: one asked
/// for as such, and a raise worked out from the lower step it went on to.
fn gone_back_to(basis: Option<Basis>) -> bool {
    match basis {
        Some(Basis::Press { by, .. }) => by > 0,
        Some(Basis::Climb { .. }) => true,
        basis => as_such(basis),
    }
}

/// Whether a level that read `before` and reads `raw` came closer to `to`, without passing it.
fn closer(before: i64, raw: i64, to: i64) -> bool {
    (before < raw && raw <= to) || (before > raw && raw >= to)
}

impl Paced {
    /// Until when the last write counts as on its way, should the device say nothing more. `None` where
    /// that is over, and only a report says more.
    fn end(&self, times: &Times) -> Option<Instant> {
        let sent = self.sent.as_ref().filter(|_| !self.doubt)?;
        Some(match sent.to {
            Some(_) => sent.seen + times.step + times.wait,
            None => sent.stirred + times.wait + times.settle,
        })
    }

    /// Until when what is louder waits for the level to get there. Where that is in doubt it waits for a
    /// report, and is given up where none comes.
    fn awaited(&self, times: &Times) -> Option<Instant> {
        let given_up = self.sent.as_ref().map(Sent::given_up);
        self.end(times).or(given_up)
    }

    /// Whether a report has come since `sent` first went out.
    fn heard_since(&self, sent: &Sent) -> bool {
        self.heard.is_some_and(|heard| heard > sent.first)
    }

    /// When the last write is looked at once more, or, where no report comes, the device asked where the
    /// level stands: a walk whose reports are lost, and one that another hand stopped, look the same.
    fn look(&self, times: &Times) -> Option<Instant> {
        let sent = self.sent.as_ref()?;
        let there = sent.to == self.reads && self.older.is_empty() && !self.doubt;
        let asks = (sent.to.is_some() && !there).then(|| sent.asks(self.stride(sent, times)));
        sent.again.or(asks.filter(|at| *at < sent.given_up()))
    }

    /// How long the volume may walk without a report. The first one after a write may be of a step the
    /// volume set out on just after it.
    fn stride(&self, sent: &Sent, times: &Times) -> Duration {
        match self.heard_since(sent) {
            true => times.stride(),
            false => times.stride() + times.step,
        }
    }

    /// Until when a report may still show that the device has not done what it was last asked for,
    /// though it reads so, or though a report has come closer. `None` where that is settled.
    fn unsettled(&self, times: &Times) -> Option<Instant> {
        if let Some(held) = &self.held {
            return Some(held.unsaid(times));
        }
        let sent = self.sent.as_ref().filter(|sent| !sent.taken)?;
        let early = (!sent.lowers && !sent.rested).then(|| sent.first + times.crossing());
        let looks = self.look(times).filter(|_| sent.lowers);
        looks.or(early)
    }

    /// When the level that is on its way will be there, and the quiet after its last report over.
    fn walked(&self, times: &Times) -> Option<Instant> {
        let sent = self.sent.as_ref()?;
        let left = u32::try_from(sent.to?.abs_diff(self.reads?)).ok()?;
        Some(sent.seen + times.step * left + times.settle)
    }

    /// Whether a lowering is on its way that no report has shown the device took.
    fn lowers_unseen(&self) -> bool {
        let sent = self.sent.as_ref();
        sent.is_some_and(|sent| sent.lowers && !sent.taken && !sent.nears && sent.to != self.reads)
    }

    /// Whether a write is on its way that no report has shown the device took.
    fn unanswered(&self) -> bool {
        let sent = self.sent.as_ref();
        sent.is_some_and(|sent| !sent.taken && !sent.nears && !self.doubt)
    }

    /// Keep `message` until its time, in place of the one that waits.
    fn park(&mut self, message: Message, basis: Option<Basis>, since: Instant) {
        self.held = None;
        self.dropped = None;
        let to = self.sent.as_ref().and_then(|sent| sent.to);
        let before = self.parked.take().and_then(|on| on.pressed_from);
        let pressed_from = match basis {
            Some(Basis::Press { from, by }) if by != 0 => {
                Some(before.map_or(from, |before| before.min(from)))
            }
            _ => None,
        };
        self.parked = Some(Parked {
            message,
            basis,
            since,
            counts_on: to.or(self.reads),
            pressed_from,
            lowers: false,
            passed: false,
        });
    }

    /// Have the volume stop at `raw`, where it is on a way nobody here asked for: the louder level
    /// `message` waits for it to stand.
    fn stop(&mut self, message: &Message, raw: i64, now: Instant) {
        if self.sent.as_ref().is_some_and(|sent| sent.lowers) {
            return;
        }
        let mut message = message.clone();
        if rewrite(&mut message, raw).is_err() {
            return;
        }
        self.arrive();
        let mut stop = Sent::new(message, Some(raw), now);
        stop.basis = Some(Basis::Lowering);
        stop.left = Some(raw);
        stop.lowers = true;
        stop.look_at(now);
        self.sent = Some(stop);
        self.began = Some(raw);
        self.set_out = Some(now);
        self.strays = Some(now);
    }

    /// Take the last write back to wait once more: the level was on its way up before it went out.
    fn take_back(&mut self, now: Instant) {
        let Some(sent) = self.sent.take() else {
            return;
        };
        self.arrive();
        self.strays = Some(now);
        if self.parked.is_none() {
            self.park(sent.message, sent.basis, now);
        }
    }

    /// Forget what went out: the device is there, or in another hand.
    fn arrive(&mut self) {
        self.sent = None;
        self.older.clear();
        self.began = None;
        self.set_out = None;
        self.strays = None;
        self.doubt = false;
    }

    /// The level is where one of the writes before the one that waits has left it: that one goes on
    /// from there.
    fn ended(&mut self) {
        if let Some(parked) = &mut self.parked {
            parked.counts_on = self.reads;
        }
    }

    /// Nothing is on its way any more, and the level stands. Where it was stopped before its end, by
    /// another hand, that is where.
    fn over(&mut self) -> Option<i64> {
        let sent = self.sent.as_ref()?;
        let (known, to) = (sent.taken || sent.lowers, sent.to);
        self.open |= !sent.taken;
        let there = to == self.reads || self.reads.is_some_and(|on| self.older.contains(&on));
        if there {
            self.ended();
        }
        self.arrive();
        self.reads.filter(|_| known && !there)
    }

    /// Nothing is heard of the last write any more: a level, and what takes sound away, stays until a
    /// report says more.
    fn silent(&mut self) {
        match self.sent.as_mut() {
            Some(sent) if sent.to.is_some() || sent.lowers && !sent.taken => {
                sent.again = None;
                self.doubt = true;
            }
            _ => _ = self.over(),
        }
    }

    /// A report comes `now`: a mute that was given up as none did is on its way again.
    fn hear_again(&mut self, now: Instant) {
        if !self.doubt {
            return;
        }
        self.doubt = false;
        match self.sent.as_mut().filter(|sent| sent.owed(now)) {
            Some(sent) => (sent.seen, sent.stirred) = (now, now),
            None => _ = self.over(),
        }
    }

    /// The device reports the level at `raw`: what that tells of the last write.
    fn heard_level(&mut self, raw: i64, now: Instant, times: &Times) -> Told {
        self.open = false;
        let sent = self.sent.as_ref();
        let first = sent.is_some_and(|sent| !self.heard_since(sent));
        let told = self.heard.replace(now).max(self.set_out);
        let Some(before) = self.reads.replace(raw) else {
            self.came = Some(now);
            return Told::Nothing;
        };
        // A walk takes one step at a time and reports each, one of them late or lost at times: a level
        // further off is another hand's where nothing else is known.
        let mut long = told.map_or(Duration::ZERO, |told| now - told);
        let most = times.stride() + times.step;
        // One that has got to a level asked for before says nothing there until it sets out again: that is
        // no gap for as long as it may take to set out for the last one.
        let stood = long > most && self.older.contains(&before);
        let since = sent.filter(|_| stood).map(|sent| now - sent.first);
        if let Some(since) = since.filter(|since| *since < most) {
            long = since;
        }
        let gap = long > most;
        let steps = times.steps(long);
        let far = raw.abs_diff(before);
        let on_way = |to| far <= steps && closer(before, raw, to);
        if raw != before {
            self.came = Some(now);
        }
        // A volume that walks says another step in that time.
        let standing = self.came.is_some_and(|came| came + times.stride() <= now);
        if let Some(sent) = &mut self.sent {
            if sent.to >= Some(raw) {
                sent.again = None;
            }
            if raw > before || raw < before && sent.to < Some(raw) {
                sent.rose = now;
            }
            if gap && !(raw == before && standing) {
                // After so long the volume may be on its way there still, or in another hand. It has the
                // last word where that way would have taken the volume elsewhere by now, but for the
                // steps that the way there and back takes.
                sent.moves(now);
                if sent.to < Some(raw) && sent.owed(now) {
                    sent.look_at(now + sent.quiet(times));
                }
                let there = sent.to == Some(raw) || far + 3 >= steps && self.older.is_empty();
                let goes_on = raw == before || there && sent.to.is_some_and(on_way);
                self.doubt = true;
                self.strays = None;
                if let Some(parked) = &mut self.parked {
                    // What waits asks for its level then, and for no steps on from another hand's.
                    parked.pressed_from = None;
                }
                return match goes_on {
                    true => Told::Nothing,
                    false => Told::Turned(raw),
                };
            }
        }
        if raw == before {
            return self.heard_again(raw, standing, now);
        }
        let strayed = self.strays.take();
        let up = (far <= steps && !gap && raw > before).then_some(now);
        let sent = self.sent.as_mut();
        let Some((sent, to)) = sent.and_then(|sent| sent.to.map(|to| (sent, to))) else {
            self.strays = up;
            self.doubt(before, raw, now, times);
            return Told::Turned(raw);
        };
        // While it is on its way to one of them, the device may have yet to take those after it.
        let mut goes = false;
        self.older.retain(|older| {
            goes |= on_way(*older);
            goes
        });
        let nears = on_way(to) && (raw < before || !self.doubt);
        let missed = sent.lowers && !sent.taken && self.older.is_empty() && raw <= to && !nears;
        if missed && far <= steps {
            // It may be on its way up past it: what was written waits for a report from above.
            sent.moves(now);
            self.doubt = true;
            self.strays = up;
            return Told::Turned(raw);
        }
        sent.nears = on_way(to) && self.older.iter().all(|older| *older <= raw);
        let quiet = sent.quiet(times);
        let out = sent.first;
        let fresh = first && !sent.rested;
        let early = |long| fresh && now < out + long;
        // The step after one that the volume took of itself comes sooner than its first step from where
        // it stands, which has the way there and back to go as well. On a walk of slow steps it may come
        // as late, which is looked for and holds no answer up.
        let soon = early(times.step * 2 + times.crossing());
        if on_way(to) && sent.lowers && !sent.known && strayed.is_none() && soon {
            sent.doubts = LOOKS + 1;
            sent.likely = !early(times.step * 5 / 4);
        }
        match (on_way(to), self.older.is_empty()) {
            (true, true) => {
                // A raise goes out after a quiet: soon after that comes the next step of a walk that was
                // on, and not yet the first one of its own.
                let on_before = early(times.crossing());
                if on_before && !sent.lowers && raw < to && sent.stays() {
                    return Told::Strayed(raw);
                }
                sent.rested |= !sent.lowers && !on_before;
                sent.moves(now);
                if raw > to && sent.doubts > 1 {
                    sent.doubts -= 1;
                    sent.look_at(now + quiet);
                    return Told::Nothing;
                }
                sent.taken = true;
                sent.again = None;
                if raw == to {
                    let passes = !sent.rested && (up.is_some() || sent.doubts > 0);
                    let held = self.sent.take().filter(Sent::stays);
                    self.held = held.filter(|_| passes);
                    self.arrive();
                    self.ended();
                }
                Told::Taken
            }
            // On its way to the last step, or to one before it. Where that is a lower one, one look
            // is enough: the level ends no louder than asked. Where it is a louder one, all looks are
            // made twice, since a mute that goes out with it may have had the one that the device hears.
            (true, false) => {
                sent.moves(now);
                let looks = match self.older.iter().any(|older| *older > to) {
                    true => 2 * LOOKS,
                    false => 1,
                };
                if sent.lowers && raw > to && sent.tries < looks {
                    sent.look_at(now + quiet);
                }
                Told::Nothing
            }
            // Still on its way to one before: the last was ignored, or crossed this report.
            (false, false) => {
                sent.moves(now);
                let louder = raw > to || self.older.iter().any(|older| *older > to);
                if sent.lowers && louder {
                    if raw > to {
                        sent.look_at(now + quiet);
                    }
                    return Told::Nothing;
                }
                let Some(nth) = self.older.iter().rposition(|older| on_way(*older)) else {
                    return Told::Nothing;
                };
                let older = self.older[nth];
                self.older.truncate(nth);
                // The level has passed it, so to write it again would be a raise: one that was asked
                // for is, once this walk is over.
                let message = sent.message.clone();
                sent.to = Some(older);
                sent.lowers = false;
                sent.taken = true;
                sent.again = None;
                match rewrite(&mut sent.message, older) {
                    Ok(()) if gone_back_to(sent.basis) => Told::Passed(message, sent.basis),
                    _ => Told::Nothing,
                }
            }
            // Another hand's. A lowering the device has not taken stands: it crossed this report, or was
            // ignored for it, or for the step of a way up that goes on past it.
            (false, true) => {
                let goes_on = up.is_some() && !sent.taken && sent.stays();
                if raw > to && (sent.owed(now) || goes_on) {
                    sent.lowers = true;
                    sent.moves(now);
                    sent.look_at(now + quiet);
                } else {
                    self.arrive();
                }
                self.strays = up;
                Told::Turned(raw)
            }
        }
    }

    /// The device reports the level at `raw` where it was: the answer to a refresh, or the echo of the
    /// value held.
    fn heard_again(&mut self, raw: i64, standing: bool, now: Instant) -> Told {
        let Some(sent) = self.sent.as_mut() else {
            return Told::Nothing;
        };
        let there = sent.to == Some(raw) && self.older.is_empty() && self.strays.is_none();
        if !standing && (self.doubt || !there && sent.asked.is_none()) {
            return Told::Nothing;
        }
        if there {
            self.arrive();
            self.ended();
            return Told::Taken;
        }
        let above = sent.to < Some(raw);
        if above && sent.owed(now) {
            // It has come to stand above what was asked for last, which it may never have heard.
            sent.again = Some(now);
            return Told::Nothing;
        }
        if sent.lowers && !sent.taken && !standing {
            return Told::Nothing;
        }
        let stopped = self.over();
        self.open = false;
        stopped.map_or(Told::Nothing, Told::Turned)
    }

    /// The level has gone from `before` to `raw` though nothing is on its way: where that is up from a
    /// level written shortly before, the device had not done that, and it is written again.
    fn doubt(&mut self, before: i64, raw: i64, now: Instant, times: &Times) {
        let Some(mut held) = self.held.take() else {
            return;
        };
        let stepped = self.strays.is_some() && now <= held.seen + times.stride();
        let crossed = !held.taken && now < held.seen + times.settle;
        if raw > before && held.to == Some(before) && (stepped || crossed) {
            held.lowers = true;
            held.taken = false;
            held.seen = now;
            held.look_at(now + held.quiet(times));
            self.began = Some(raw);
            self.set_out = Some(now);
            self.sent = Some(held);
        }
    }

    /// The device reports a function that is no level as `message`: what that tells of the last
    /// write.
    fn heard_other(&mut self, message: &Message, now: Instant, times: &Times) -> Told {
        self.hear_again(now);
        self.heard = Some(now);
        self.open = false;
        // Its report was on its way as the value the device seemed to hold was written.
        let held = self.held.take();
        let held = held.filter(|held| held.lowers && now < held.seen + times.settle);
        if held.is_some() && self.sent.is_none() {
            self.sent = held;
        }
        let Some(sent) = self.sent.as_mut() else {
            return Told::Nothing;
        };
        if same_value(&sent.message.value, &message.value) {
            // An answer to an ask may be from before the write: the report that says so comes soon.
            self.held = self.sent.take().filter(|sent| sent.lowers);
            self.arrive();
            return Told::Taken;
        }
        if sent.lowers && sent.tries < TRIES {
            sent.look_at(now + sent.quiet(times));
        }
        Told::Nothing
    }

    /// The device reports another function: it may have ignored what came at the same time.
    fn heard_elsewhere(&mut self, now: Instant, times: &Times) {
        let heard = self.heard;
        let level = |sent: &&mut Sent| sent.to.is_some();
        if let Some(sent) = self.sent.as_mut().filter(level) {
            // That says nothing of the level, which is asked for unless it was just heard, or may be on
            // a walk that says each step.
            let long = match heard == self.came {
                true => times.stride(),
                false => times.settle,
            };
            let known = heard.max(sent.asked).is_some_and(|at| now < at + long);
            if sent.lowers && !sent.taken && sent.again.is_none() && !known {
                sent.stirred = now;
            }
            return;
        }
        self.hear_again(now);
        let Some(sent) = self.sent.as_mut() else {
            return;
        };
        let first = heard.is_none_or(|heard| heard <= sent.first);
        if !sent.unseen(first, now, times) {
            return;
        }
        sent.stirred = now;
        let at = now + sent.quiet(times);
        if sent.again.is_none_or(|again| again > at) {
            sent.look_at(at);
        }
    }
}

impl Session {
    /// The times of the device, where it takes its time.
    fn times(&self) -> Option<Times> {
        let pace = self.profile.pace;
        (pace != Pace::default()).then(|| Times {
            settle: Duration::from_millis(pace.write_settle_ms.into()),
            step: Duration::from_millis(pace.walk_step_ms.into()),
            wait: self.config.set_timeout,
            echoes_unchanged: pace.echoes_unchanged,
        })
    }

    /// Whether `message` is written in the device's own time: it sets a control of a device that
    /// takes its time, which reports it under the same id.
    pub(super) fn takes_time(&self, message: &Message) -> bool {
        self.profile.takes_time(message.id)
    }

    /// When the quiet after the last report of any function is over.
    fn quiet_until(&self) -> Option<Instant> {
        Some(self.last_heard? + self.times()?.settle)
    }

    /// Whether the function `id` is a level.
    fn is_level(&self, id: FunctionId) -> bool {
        let control = self.profile.control_by_id(id);
        control.is_some_and(|control| control.range.is_some())
    }

    /// Where the level `id` is on its way to, on a device that takes its time: the step that waits,
    /// else the one last written while the device is not there. `None` on any other device.
    pub fn heading(&self, id: FunctionId) -> Option<Heading> {
        let times = self.times()?;
        let paced = self.paced.get(&id).filter(|_| self.is_level(id))?;
        let began = paced.began.or(paced.reads)?;
        if let Some(parked) = &paced.parked {
            let due = self.due(id, paced, parked, &times).max(Instant::now());
            return Some(Heading {
                to: parked.message.value.as_i64()?,
                began,
                waits: true,
                until: due + times.step + times.wait,
                sure: match paced.doubt {
                    true => parked.since,
                    false => due + times.stride(),
                },
            });
        }
        let sent = paced.sent.as_ref()?;
        let (until, sure) = match paced.doubt {
            true => (sent.seen + FOREVER, sent.first),
            false => {
                let until = paced.end(&times).filter(|end| *end > Instant::now())?;
                (until, sent.seen + paced.stride(sent, &times))
            }
        };
        Some(Heading {
            to: sent.to?,
            began,
            waits: false,
            until,
            sure,
        })
    }

    /// The writes that were kept and then written as another step, or not at all, since this was last
    /// asked.
    pub fn kept(&mut self) -> Vec<Kept> {
        std::mem::take(&mut self.kept)
    }

    /// Follow what is on its way through the `reported` messages of one notification.
    pub(super) fn follow_pace(&mut self, reported: &[Message]) {
        let Some(times) = self.times() else {
            return;
        };
        let now = Instant::now();
        for m in reported {
            if self.profile.control_by_id(m.id).is_none() {
                continue;
            }
            let level = m.value.as_i64().filter(|_| self.is_level(m.id));
            let paced = self.paced.entry(m.id).or_default();
            let told = match level {
                Some(raw) => paced.heard_level(raw, now, &times),
                None => paced.heard_other(m, now, &times),
            };
            match told {
                Told::Taken => self.accepted = !self.state.passphrase_rejected(),
                Told::Turned(raw) => self.turned(m.id, raw),
                Told::Strayed(raw) => {
                    paced.take_back(now);
                    self.turned(m.id, raw);
                }
                Told::Passed(message, basis) if paced.parked.is_none() => {
                    paced.park(message, basis, now);
                    paced.parked.iter_mut().for_each(|on| on.passed = true);
                }
                Told::Passed(..) | Told::Nothing => {}
            }
            for (id, other) in &mut self.paced {
                if *id != m.id {
                    other.heard_elsewhere(now, &times);
                }
            }
            self.last_heard = Some(now);
        }
    }

    /// Another hand has turned the level `id`, or stopped it, at `raw`: a raise asked for before that
    /// does not undo it, and a level asked for that is a lower one by now waits no longer. The presses
    /// that wait go on from where the level is, and what is worked out from them next does too. Where
    /// that was one step up of a way that may go on, a level asked for is where it ends: it goes out
    /// once the level has got there, or has been stopped where it is.
    fn turned(&mut self, id: FunctionId, raw: i64) {
        let control = self.profile.control_by_id(id);
        let lowest = control.and_then(|control| control.range).map(|(lo, _)| lo);
        let Some(paced) = self.paced.get_mut(&id) else {
            return;
        };
        let Some(mut parked) = paced.parked.take() else {
            return;
        };
        let handed = parked.message.clone();
        let strays = paced.strays.filter(|_| parked.pressed_from.is_none());
        if let Some(now) = strays.filter(|_| handed.value.as_i64() > Some(raw)) {
            paced.stop(&handed, raw, now);
            parked.counts_on = Some(raw);
            paced.parked = Some(parked);
            return;
        }
        let goes_on = handed.value.as_i64().and_then(|step| {
            let to = match (parked.basis, parked.pressed_from) {
                _ if strays.is_some() => Some(step),
                (Some(Basis::Climb { .. }), _) => return None,
                (_, None) => Some(step).filter(|step| *step < raw),
                (_, Some(from)) if step > from => {
                    let to = raw.saturating_add(step.saturating_sub(from)).min(step);
                    Some(to).filter(|to| *to > raw)
                }
                (_, Some(from)) => {
                    let to = raw.saturating_sub(from.saturating_sub(step));
                    let to = lowest.map_or(to, |lowest| to.max(lowest));
                    Some(to).filter(|to| *to < raw)
                }
            }?;
            rewrite(&mut parked.message, to).ok()?;
            Some((step, to))
        });
        let Some((step, to)) = goes_on else {
            paced.dropped = paced.doubt.then(|| handed.clone());
            self.note_kept(id, &handed, None);
            return;
        };
        parked.lowers = to <= raw;
        parked.counts_on = Some(raw);
        parked.pressed_from = parked.pressed_from.map(|_| raw);
        paced.parked = Some(parked);
        if to != step {
            self.note_kept(id, &handed, Some(to));
        }
    }

    /// Note that `message`, which was kept, was written as `written`, or not at all.
    fn note_kept(&mut self, id: FunctionId, message: &Message, written: Option<i64>) {
        self.moved = true;
        if let Some(handed) = message.value.as_i64() {
            self.kept.push(Kept {
                id,
                handed,
                written,
            });
        }
    }

    /// When `parked`, a write of the function `id`, goes out: once the quiet after the device's last
    /// report is over and, for a level, the walk that is on has ended. A control that is no level
    /// waits for a lowering of the volume to be taken as well, since it may let sound through, and for
    /// the end of a walk that is soon there. What other functions report or have yet to answer holds
    /// it up for so long at most.
    fn due(&self, id: FunctionId, paced: &Paced, parked: &Parked, times: &Times) -> Instant {
        if parked.lowers {
            return parked.since;
        }
        let walk = self.waits_for(id, paced).and_then(|on| on.awaited(times));
        let quiet = match parked.passed {
            true => times.stride(),
            false => times.settle,
        };
        let own = paced.heard.map(|at| at + quiet);
        let free = [walk, own]
            .into_iter()
            .flatten()
            .fold(parked.since, Instant::max);
        // A write to another function that is on its way starts a quiet once it is reported. Where more than
        // one report could have come by now, none is waited for any longer.
        let others = self.paced.iter().filter(|(other, _)| **other != id);
        let most = free + times.wait;
        let open = others.filter(|(_, other)| other.unanswered());
        let open = open.filter_map(|(_, other)| other.sent.as_ref());
        let answered = open.map(|sent| {
            let told = sent.first + times.stride() + times.step;
            told.max(sent.seen + times.settle)
        });
        let until = answered.max().or(self.quiet_until()).unwrap_or(free);
        let walks = self.paced.iter().filter(|(other, _)| **other != id);
        let walked = walks.filter_map(|(_, other)| other.walked(times)).max();
        let walked = walked.filter(|walked| *walked <= most);
        until.max(walked.unwrap_or(until)).clamp(free, most)
    }

    /// Until when an answer to the write `message` may come, on a device that takes its time: a write
    /// that was kept has its time from when it went out. `None` where nothing more comes of it, and
    /// for a level that is kept, which is on its way as it is.
    pub fn answer_due(&self, message: &Message) -> Option<Instant> {
        let times = self.times()?;
        let paced = self.paced.get(&message.id)?;
        let asks = |on: &Message| same_value(&on.value, &message.value);
        if let Some(parked) = &paced.parked {
            let kept = asks(&parked.message) && !self.is_level(message.id);
            let due = self.due(message.id, paced, parked, &times);
            return kept.then(|| due.max(Instant::now()) + times.wait);
        }
        let sent = paced.sent.as_ref()?;
        let long = match self.passes(message) {
            true => times.wait + times.stride(),
            false => times.wait,
        };
        (asks(&sent.message) && !sent.taken).then(|| sent.first + long)
    }

    /// The level that what waits on the function `id` waits for: its own, and on a control that is no
    /// level a lowering of the volume that the device has not shown it took.
    fn waits_for<'a>(&'a self, id: FunctionId, paced: &'a Paced) -> Option<&'a Paced> {
        if self.is_level(id) {
            return Some(paced);
        }
        let volume = roles::volume(&self.profile)?;
        let volume = self.paced.get(&volume.id)?;
        Some(volume).filter(|on| on.lowers_unseen())
    }

    /// Whether `message`, a write of the function `id`, takes sound away: a mute, a power-off, a
    /// level no louder than the one read or than the one it is on its way to.
    fn takes_away(&self, id: FunctionId, message: &Message) -> bool {
        let Some(control) = self.profile.control_by_id(id) else {
            return false;
        };
        let Some(step) = message.value.as_i64().filter(|_| control.range.is_some()) else {
            return safety::silences(control, &message.value);
        };
        let Some(paced) = self.paced.get(&id) else {
            return false;
        };
        let older = paced.older.iter().copied().filter(|_| paced.doubt);
        let to = older
            .chain(paced.sent.as_ref().and_then(|sent| sent.to))
            .max();
        let loudest = paced.reads.map(|reads| reads.max(to.unwrap_or(reads)));
        loudest.is_some_and(|loudest| step <= loudest)
    }

    /// Write `message` in the device's own time, judged by `basis` as [`Session::set_step`] says: at
    /// once, or kept for [`Session::recv`] to write.
    pub(super) async fn put(
        &mut self,
        message: &mut Message,
        basis: Option<Basis>,
    ) -> Result<(), BleError> {
        self.overtaken.clear();
        if self.state.passphrase_rejected() {
            return Err(BleError::PassphraseRejected);
        }
        encode_command(message, self.passphrase)?;
        if self.link.is_none() {
            return Err(BleError::Connection("not connected".into()));
        }
        self.wait_spacing().await;
        let id = message.id;
        self.read_now();
        if self.state.passphrase_rejected() {
            return Err(BleError::PassphraseRejected);
        }
        self.let_go(Instant::now());
        if let Some(basis) = basis {
            self.last_look(id, message, basis)?;
        }
        if self.takes_away(id, message) || basis == Some(Basis::Waited) {
            return self.put_out(id, message.clone(), basis, true).await;
        }
        let now = Instant::now();
        let volume = roles::volume(&self.profile).map(|volume| volume.id);
        for (on, paced) in &mut self.paced {
            // What waits for a level in doubt has the device asked for it.
            let waits = paced.doubt && (*on == id || Some(*on) == volume);
            if let Some(sent) = paced.sent.as_mut().filter(|_| waits) {
                sent.stirred = now;
            }
        }
        let paced = self.paced.entry(id).or_default();
        paced.park(message.clone(), basis, now);
        self.flush_pace().await
    }

    /// Write `message` to the function `id` now, in place of the one that waits.
    async fn put_out(
        &mut self,
        id: FunctionId,
        message: Message,
        basis: Option<Basis>,
        lowers: bool,
    ) -> Result<(), BleError> {
        let Some(times) = self.times() else {
            return Ok(());
        };
        let frame = encode_command(&message, self.passphrase)?;
        let control = self.profile.control_by_id(id);
        if lowers && control.is_some_and(|control| control.powers_output) {
            self.drop_raise();
        }
        let now = Instant::now();
        let quiet = self.quiet_until();
        let holds = self.state.current(id);
        let holds = holds.is_some_and(|m| same_value(&m.value, &message.value));
        let to = message.value.as_i64().filter(|_| self.is_level(id));
        let paced = self.paced.entry(id).or_default();
        // A level below a raise that was still to go out, or that the device may have ignored, is as
        // much asked for as that was.
        let waited = paced.parked.take().and_then(|on| on.message.value.as_i64());
        let before = paced.sent.take();
        let ignored = before
            .as_ref()
            .filter(|sent| !sent.taken && gone_back_to(sent.basis));
        let louder = waited.max(ignored.and_then(|sent| sent.to));
        let unheard = before.as_ref().filter(|sent| sent.lowers && !sent.taken);
        let looks = unheard.map_or(0, |sent| sent.before + sent.tries);
        let basis = basis.map(|basis| match louder > to && to.is_some() {
            true => Basis::Asked,
            false => basis,
        });
        paced.held = None;
        paced.dropped = None;
        paced.doubt = false;
        paced.strays = paced.strays.filter(|at| now < *at + times.stride());
        let rested = paced.heard.is_some_and(|at| at + times.stride() <= now);
        let known = before.as_ref().is_some_and(|sent| sent.taken || sent.known);
        // A step held to the one before it does not take back that this one was asked for.
        let same = before.as_ref().filter(|sent| sent.to == to && !sent.taken);
        let raised = same.map(|sent| sent.basis).filter(|on| gone_back_to(*on));
        let basis = raised.unwrap_or(basis);
        // What it reads may be from before a write whose report is still to come.
        let holds = holds && before.is_none() && !paced.open;
        paced.older.extend(before.and_then(|sent| sent.to));
        paced.older.retain(|older| Some(*older) != to);
        paced.began = paced.began.or(paced.reads);
        paced.set_out = paced.set_out.or(Some(now));
        paced.came = Some(now + times.step);
        let sent = Sent {
            basis,
            left: paced.reads,
            lowers,
            again: quiet
                .filter(|quiet| *quiet > now)
                .or_else(|| to.is_none().then_some(now + times.stride()))
                .filter(|_| lowers),
            rested,
            known,
            before: looks,
            ..Sent::new(message, to, now)
        };
        if holds && !times.echoes_unchanged && paced.strays.is_none() {
            // The device is there, and says nothing to it.
            paced.arrive();
            paced.held = Some(sent).filter(Sent::stays);
        } else {
            paced.sent = Some(sent);
        }
        self.write(&frame).await
    }

    /// Drop the louder volume that waits for its time: the device is switched off before that.
    fn drop_raise(&mut self) {
        let volume = roles::volume(&self.profile).map(|volume| volume.id);
        let paced = volume.and_then(|id| Some((id, self.paced.get_mut(&id)?)));
        if let Some((id, raise)) = paced.and_then(|(id, on)| Some((id, on.parked.take()?))) {
            self.note_kept(id, &raise.message, None);
        }
    }

    /// Forget what has been on its way for longer than it may take, or have it in doubt.
    fn let_go(&mut self, now: Instant) {
        let Some(times) = self.times() else {
            return;
        };
        for paced in self.paced.values_mut() {
            let held = paced.held.as_ref().map(|held| held.unsaid(&times));
            if held.is_some_and(|end| end <= now) {
                paced.held = None;
            }
            if paced.end(&times).is_some_and(|end| end <= now) {
                paced.silent();
                self.moved = true;
            }
        }
    }

    /// When the next of what is kept is due, or what is on its way is let go.
    pub(super) fn pace_wake(&self) -> Option<Instant> {
        let times = self.times()?;
        let due = self.paced.iter().flat_map(|(id, paced)| {
            let parked = paced.parked.as_ref();
            let parked = parked.map(|parked| self.due(*id, paced, parked, &times));
            let held = paced.held.as_ref().map(|held| held.unsaid(&times));
            [paced.look(&times), parked, paced.end(&times), held]
        });
        due.flatten().min()
    }

    /// Write what is due by now, first what takes sound away.
    pub(super) async fn flush_pace(&mut self) -> Result<(), BleError> {
        while self.pace_wake().is_some_and(|at| at <= Instant::now()) {
            self.wait_spacing().await;
            // What has arrived by now may end or put off what is due.
            self.read_now();
            if self.state.passphrase_rejected() || self.link.is_none() {
                self.paced.clear();
                return Ok(());
            }
            let now = Instant::now();
            self.let_go(now);
            let Some(times) = self.times() else {
                return Ok(());
            };
            let mut looks = self.paced.iter();
            let lowers = looks.find(|(_, on)| on.look(&times).is_some_and(|at| at <= now));
            if let Some(id) = lowers.map(|(id, _)| *id) {
                self.look_again(id).await?;
                continue;
            }
            let parked = self.paced.iter().find_map(|(id, paced)| {
                let parked = paced.parked.as_ref()?;
                (self.due(*id, paced, parked, &times) <= now).then_some(*id)
            });
            if let Some(id) = parked {
                self.write_parked(id).await?;
            }
        }
        Ok(())
    }

    /// Write once more what the function `id` was last written, where that is due: a level is so by a
    /// report from above it alone, anything else while the device has not reported itself muted, or off,
    /// since. Where nothing is due, ask the device where the level stands.
    async fn look_again(&mut self, id: FunctionId) -> Result<(), BleError> {
        let current = self.state.current(id).cloned();
        let long = self.times().map(|times| times.stride()).unwrap_or_default();
        let now = Instant::now();
        let Some(paced) = self.paced.get_mut(&id) else {
            return Ok(());
        };
        let due = |sent: &&mut Sent| sent.again.is_some_and(|at| at <= now);
        let Some(sent) = paced.sent.as_mut().filter(due) else {
            // It stays owed until the link has it, as any refresh.
            self.write_refresh(true).await?;
            let paced = self.paced.get_mut(&id);
            if let Some(sent) = paced.and_then(|on| on.sent.as_mut()) {
                sent.asked = Some(Instant::now());
            }
            return Ok(());
        };
        let still = match sent.to {
            Some(to) => {
                let mut levels = paced.older.iter().copied().chain(paced.reads);
                levels.any(|level| level > to) || paced.strays.is_some_and(|at| now < at + long)
            }
            None => {
                let holds = current.is_some_and(|m| same_value(&m.value, &sent.message.value));
                !holds || paced.heard.is_none_or(|heard| heard < sent.first)
            }
        };
        if !still {
            sent.again = None;
            return Ok(());
        }
        let frame = encode_command(&sent.message, self.passphrase)?;
        // It stays due until the link has it, so a call dropped in the write repeats it. One that
        // goes out within the quiet is looked at again at its end.
        self.write(&frame).await?;
        let now = Instant::now();
        let quiet = self.quiet_until().filter(|quiet| *quiet > now);
        let sent = self.paced.get_mut(&id).and_then(|on| on.sent.as_mut());
        if let Some(sent) = sent {
            let quiet = quiet.filter(|_| sent.doubts == 0);
            sent.again = quiet.or_else(|| sent.to.is_none().then_some(now + long));
            sent.seen = now;
        }
        Ok(())
    }

    /// Write what waited on the function `id`, by what its basis says now.
    async fn write_parked(&mut self, id: FunctionId) -> Result<(), BleError> {
        let waits = self.paced.get(&id).and_then(|on| self.waits_for(id, on));
        let doubt = waits.is_some_and(|on| on.doubt);
        let Some(paced) = self.paced.get_mut(&id) else {
            return Ok(());
        };
        let reads = paced.reads;
        let Some(parked) = paced.parked.take() else {
            return Ok(());
        };
        self.moved = true;
        if doubt && !parked.lowers {
            paced.dropped = Some(parked.message.clone());
            self.note_kept(id, &parked.message, None);
            return Ok(());
        }
        let mut message = parked.message.clone();
        if let Some(step) = message.value.as_i64().filter(|_| parked.basis.is_some()) {
            let written = judge_parked(&parked, step, reads);
            if written != Some(step) {
                self.note_kept(id, &parked.message, written);
            }
            let Some(written) = written else {
                return Ok(());
            };
            rewrite(&mut message, written)?;
        }
        let lowers = self.takes_away(id, &message);
        self.put_out(id, message, parked.basis, lowers).await
    }

    /// Whether what is on its way has changed, since this was last asked, with no report to show it.
    pub(super) fn take_moved(&mut self) -> bool {
        std::mem::take(&mut self.moved)
    }

    /// Go on for a moment with what is kept, before the link is released: a lowering the device may
    /// have ignored, and a raise that waits for the quiet. The last write has the time to get there.
    pub(super) async fn settle_pace(&mut self) {
        let bound = Instant::now() + FAREWELL;
        while self.link.is_some() {
            let now = Instant::now();
            let (Ok(()), Some(times)) = (self.flush_pace().await, self.times()) else {
                return;
            };
            let kept = self.paced.iter().filter_map(|(id, paced)| {
                let parked = paced.parked.as_ref();
                let looks = paced.unsettled(&times).filter(|at| *at > now);
                looks.or_else(|| Some(self.due(*id, paced, parked?, &times)))
            });
            let next = kept.min().filter(|at| *at < bound);
            // What is in the air as the link ends is lost.
            let sent = self.paced.values().filter_map(|paced| paced.sent.as_ref());
            let landed = sent.map(|sent| sent.seen + times.settle).max();
            let landed = landed.filter(|at| *at > now && *at <= bound + times.settle);
            let Some(next) = next.or(landed) else {
                return;
            };
            if self.read_until(next).await.is_err() {
                return;
            }
        }
    }

    /// The whole of [`Session::set`] on a device that takes its time: the write, and the wait for the
    /// first report that answers it. For a level that is the first one that comes closer, which is
    /// returned: the level is on its way then ([`Session::heading`]). A value the device holds is
    /// returned at once. Where the volume may have been on its way already, unknown to this session,
    /// that takes until it is seen to have obeyed, and at most as long again as the set timeout: what
    /// is not seen by then has not been confirmed, nor has a level that another hand has taken over.
    pub(super) async fn put_and_wait(
        &mut self,
        message: &mut Message,
        basis: Option<Basis>,
    ) -> Result<Message, BleError> {
        let id = message.id;
        self.put(message, basis).await?;
        let from = self.state.current(id).cloned();
        let asked = Instant::now();
        loop {
            if self.state.passphrase_rejected() {
                return Err(BleError::PassphraseRejected);
            }
            let kept = self.kept();
            let kept = kept.iter().rfind(|kept| kept.id == id);
            if let Some(written) = kept.and_then(|kept| kept.written) {
                rewrite(message, written)?;
            }
            let settled = self.settled(id);
            if let Some(now) = self.landed(message, from.as_ref()).filter(|_| settled) {
                let there = self.heading(id).is_some() || same_value(&now.value, &message.value);
                return match there || !as_such(basis) || !self.is_level(id) {
                    true => Ok(now),
                    // Another hand has the level.
                    false => Err(self.not_confirmed(Some(&now))),
                };
            }
            let walks = self.paced.get(&id).and_then(|paced| paced.heard);
            let walks = !settled && self.is_level(id) && walks.is_some_and(|heard| heard > asked);
            let most = asked + self.config.set_timeout * if walks { 2 } else { 1 };
            let deadline = most.max(self.answer_due(message).unwrap_or(most));
            if Instant::now() >= deadline {
                return match settled || !walks {
                    true => self.not_landed(message, from.as_ref()),
                    false => {
                        let now = self.state.current(id);
                        Err(self.not_confirmed(now.filter(|now| Some(*now) != from.as_ref())))
                    }
                };
            }
            self.flush_replies().await?;
            self.flush_refresh().await?;
            let wake = self.next_wake().map_or(deadline, |at| at.min(deadline));
            self.read_until(wake).await?;
        }
    }

    /// Whether nothing the device may still report would show that it has not done what the function
    /// `id` was last written.
    fn settled(&self, id: FunctionId) -> bool {
        let (Some(times), Some(paced)) = (self.times(), self.paced.get(&id)) else {
            return true;
        };
        let held = paced
            .held
            .as_ref()
            .filter(|held| !held.rested && !held.likely);
        let held = held.filter(|held| held.to.is_some());
        paced.parked.is_none()
            && (paced.sent.as_ref()).is_none_or(|sent| sent.taken || sent.likely)
            && held.is_none_or(|held| held.unsaid(&times) <= Instant::now())
    }

    /// What the function `message` was written to reads, once the wait for its answer is over: `from`
    /// is what it read as the write went out ([`Session::set_no_wait`]). A level is answered by the
    /// first report that comes closer, any other function by its echo, and both where a newer write
    /// or another hand has the function.
    pub fn landed(&self, message: &Message, from: Option<&Message>) -> Option<Message> {
        let now = self.state.current(message.id)?;
        let over = self.answered(message, from, now) || self.given_up(message);
        over.then(|| now.clone())
    }

    /// Whether nothing more comes of the write `message`: a newer one took its place, or another hand
    /// has the function.
    fn given_up(&self, message: &Message) -> bool {
        let paced = self.paced.get(&message.id);
        let dropped = paced.and_then(|paced| paced.dropped.as_ref());
        if dropped.is_some_and(|dropped| same_value(&dropped.value, &message.value)) {
            return false;
        }
        let newest = paced.and_then(|paced| {
            let parked = paced.parked.as_ref().map(|parked| &parked.message);
            parked.or(paced.sent.as_ref().map(|sent| &sent.message))
        });
        match newest {
            Some(newest) => !same_value(&newest.value, &message.value),
            None => !self.passes(message),
        }
    }

    /// The end of the wait for [`Session::landed`] after the set timeout: what the function reads
    /// where that is what was written, or while the write is still kept for its time, else that nothing
    /// has confirmed it.
    pub fn not_landed(
        &self,
        message: &Message,
        from: Option<&Message>,
    ) -> Result<Message, BleError> {
        let now = self.state.current(message.id);
        let heading = self.heading(message.id);
        let kept = heading.is_some_and(|on| on.waits && Some(on.to) == message.value.as_i64());
        // It says nothing to a write of what it holds.
        let silent = self.times().is_some_and(|times| !times.echoes_unchanged);
        let holds = silent && now.is_some_and(|now| same_value(&now.value, &message.value));
        let holds = holds && !self.passes(message);
        match now.filter(|_| kept || holds) {
            Some(now) => Ok(now.clone()),
            None => Err(self.not_confirmed(now.filter(|now| Some(*now) != from))),
        }
    }

    /// Whether the level may be on a way past the step of `message` to one written before it, which it
    /// has not been seen to leave, or anywhere: that it reads that step does not say that it is there.
    fn passes(&self, message: &Message) -> bool {
        self.paced.get(&message.id).is_some_and(|paced| {
            let taken = paced.sent.as_ref().is_none_or(|sent| sent.taken);
            let there = paced.reads == message.value.as_i64();
            !taken && (paced.doubt || there && !paced.older.is_empty())
        })
    }

    /// Whether the reading `now` answers the write `message` of a function that read `from` as it was
    /// asked for: the device is there, or the level on its way there has come closer, than it was or
    /// than it had gone by the time the write went out.
    fn answered(&self, message: &Message, from: Option<&Message>, now: &Message) -> bool {
        if self.passes(message) {
            return false;
        }
        let paced = self.paced.get(&message.id);
        let open = paced.is_some_and(|paced| paced.sent.is_some() || paced.parked.is_some());
        if !open && same_value(&now.value, &message.value) {
            return true;
        }
        let step = message.value.as_i64();
        let heading = self.heading(message.id);
        let Some(to) = heading.map(|on| on.to).filter(|to| Some(*to) == step) else {
            return false;
        };
        let sent = paced.filter(|paced| paced.parked.is_none());
        let sent = sent.and_then(|paced| paced.sent.as_ref());
        let from = from.and_then(|from| from.value.as_i64());
        let mut left = from.into_iter().chain(sent.and_then(|sent| sent.left));
        let raw = now.value.as_i64();
        sent.is_some_and(|sent| sent.taken || (sent.lowers && sent.nears))
            || raw.is_some_and(|raw| left.any(|from| closer(from, raw, to)))
    }

    /// Read one notification, folded into state and queued for [`Session::recv`], waiting until
    /// `until` at most.
    async fn read_until(&mut self, until: Instant) -> Result<(), BleError> {
        let Some(notes) = self.notifications.as_mut() else {
            return Err(self.drop_link());
        };
        match tokio::time::timeout_at(until, notes.next()).await {
            Ok(Some(bytes)) => {
                if let Some(n) = self.fold(&bytes) {
                    self.queue_pending(n.messages);
                }
                Ok(())
            }
            Ok(None) => Err(self.drop_link()),
            Err(_) => Ok(()),
        }
    }
}

/// The raw step that `parked`, a level that waited to be written as `step`, is written as while the
/// level reads `reads`: a climb's step not at all where that is below what it was worked out from, or
/// below the step the level was on its way to then, where what it was worked out from had yet to go out;
/// a press not at all where the level is there already or above, and as far above the level as it was
/// asked to go where that did not get to where the press goes on from.
fn judge_parked(parked: &Parked, step: i64, reads: Option<i64>) -> Option<i64> {
    if parked.lowers {
        return Some(step);
    }
    match parked.basis {
        Some(Basis::Climb { from }) => {
            let from = parked.counts_on.map_or(from, |on| on.min(from));
            reads.filter(|reads| *reads >= from).map(|_| step)
        }
        Some(Basis::Press { .. }) => reads.and_then(|reads| {
            let short = parked.counts_on.map_or(0, |on| on.saturating_sub(reads));
            Some(step.saturating_sub(short.max(0))).filter(|step| *step > reads)
        }),
        _ => Some(step),
    }
}

#[cfg(test)]
mod tests;
