// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What is owed of the volume to the front ends whose gestures lowered it.
//!
//! A gesture that leaves the volume lower than it may stand is owed from the moment it is taken
//! ([`Task::owe`]): by the device's newest word, or by a write that is out, waits or is under way. There
//! is one record for all of them ([`Owed`]), and one place that says what becomes of it
//! ([`Task::settle_owed`]), looked at after everything that happens. A lowering is over in no other way:
//! the device has said that the volume is no higher, something newer raises it, or its front end is told.

use futures::FutureExt;

use super::gestures::{Who, words_of};
use super::*;

/// How long a lowering is owed, from the last one on.
pub(super) const LOWERING_KEPT: Duration = Duration::from_secs(10);

/// What a front end is told of a gesture before the device has said where its volume stands.
pub(super) const UNREPORTED: &str =
    "the device has not reported its volume since it connected; try again in a moment";

/// What a front end is told of a lower level that the volume did not get to.
const NOT_DOWN: &str = "not confirmed: the volume did not go all the way down";

/// What the gestures that lowered the volume are owed, all of them.
pub(super) struct Owed {
    /// The volume's function.
    id: FunctionId,
    /// The front end the last one came from.
    origin: Origin,
    /// Where they leave the volume: a level once the device has said where it stands.
    pub below: Below,
    /// Whose they are, each front end once, with its last gesture. And where that one was to raise the
    /// volume to from where it stood, with why it did not, for one that did that as well.
    who: Vec<(Who, Option<(i64, String)>)>,
    /// When they are given up.
    until: Instant,
    /// When the last one was made, for what was asked before it ([`Pending::at`]).
    asked: Turn,
    /// The link the last one was made on, where the device had not said its level, and [`Waiting::offs`]
    /// for it: they are given up where it is switched off after that.
    pub made_on: Option<(u64, Option<u64>)>,
    /// The newest word as the last one was made.
    since: Option<Word>,
    /// What the volume read as the last write for them went out, and since then for as long as it is on its
    /// way there, one that takes its time: by its session, or because each word is nearer.
    near: Option<i64>,
    /// The last write for them.
    last: Option<Last>,
}

/// A write for what is owed.
struct Last {
    /// The step.
    raw: i64,
    /// Whether it is for gestures.
    gestures: bool,
    /// Whether the session was told that it lowers the volume, and so writes it from any level above.
    lowers: bool,
    /// The link that was up, and the newest word, as it went out or ended, or since then on the way down.
    link: u64,
    word: Option<Word>,
    /// Where the volume may have stood without it: where it was read last, once it was on its way.
    over: Vec<i64>,
    /// When it was asked for ([`Pending::at`]). Where a gesture has lowered the volume since, a word that
    /// comes then may be from before that one.
    asked: Turn,
    /// How it ended: where that leaves the volume, or why nothing says so. `None` before that.
    ended: Option<Result<i64, Response>>,
}

impl Owed {
    /// Where they leave a volume at `level`.
    pub fn from(&self, level: i64) -> i64 {
        self.below.from(level)
    }

    /// Whether there are steps in them, that count from where the device says the volume stands.
    pub fn counts(&self) -> bool {
        self.below.most().is_none() || self.below.steps_down() > 0
    }

    /// They leave the volume at `raw` at most, in place of what they did.
    fn set(&mut self, raw: i64) {
        self.below = Below::none(self.below.range());
        self.below.at_most(raw);
    }
}

impl Task {
    /// The newest word of the volume `id`.
    fn word(&self, id: FunctionId) -> Option<Word> {
        self.feed.borrow().words.get(&id).copied()
    }

    /// Where a volume that takes its time is on its way to, by its session, or by a write that nothing
    /// confirmed while no word leads away from there ([`Task::rises`]).
    fn way_up(&self, id: FunctionId) -> Option<i64> {
        self.heads_to(id).or(self.rises.map(|(to, _)| to))
    }

    /// Whether the volume `id` stands above `raw`, or may get there with what was asked for before.
    pub(super) fn may_pass(&self, id: FunctionId, raw: i64) -> bool {
        let sent = self.sent.get(&id).filter(|on| !on.told());
        let sent = sent
            .into_iter()
            .flat_map(|on| on.over().into_iter().chain([on.raw]));
        let steps = self.shown_volume(id).into_iter().chain(sent);
        let steps = steps.chain(self.waiting(id)).chain(self.way_up(id));
        steps.max() > Some(raw)
    }

    /// The gesture `number` of `from` lowers the volume `control`: `adds` puts it to what is owed.
    pub(super) fn owe(
        &mut self,
        control: &Control,
        (origin, from, number): (Origin, &str, u64),
        adds: impl FnOnce(&mut Below),
    ) {
        let Some(range) = control.range else {
            return;
        };
        let link = self.feed.borrow().links;
        let since = self.word(control.id);
        let unread = self.volume_heard(control.id).is_none();
        let until = Instant::now() + LOWERING_KEPT;
        let waits = self.joins_waiting(control.id);
        let owed = self.owed.get_or_insert_with(|| Owed {
            id: control.id,
            origin,
            below: Below::none(range),
            who: Vec::new(),
            until,
            asked: Turn::next(),
            made_on: None,
            since,
            near: None,
            last: None,
        });
        if let Some(waiting) = self.waiting.as_ref().filter(|_| waits) {
            // With the presses of the old ways in that joined it.
            owed.below = waiting.lowers.below;
        }
        adds(&mut owed.below);
        (owed.origin, owed.until, owed.since) = (origin, until, since);
        owed.asked = Turn::next();
        owed.made_on = unread.then_some((link, None));
        owed.who.retain(|((on, _), _)| on != from);
        owed.who.push(((from.to_string(), number), None));
        match waits {
            true => self.wait_owed(),
            false => self.note_silence(),
        }
    }

    /// A gesture of `who` did not raise the volume to `to`: it is told so, now, or with the lowering
    /// that it is as well.
    pub(super) fn miss_up(&mut self, who: &Who, to: i64, why: &str) {
        let mut owed = self.owed.iter_mut().flat_map(|on| &mut on.who);
        match owed.find(|(on, _)| on == who) {
            Some((_, up)) => *up = Some((to, why.to_string())),
            None => self.hands.miss(&who.0, who.1, why),
        }
    }

    /// Whether something is owed of the volume `id` and neither a write for that nor the device's word
    /// since has it at `raw` or below, with nothing on its way above that.
    pub(super) fn owes(&self, id: FunctionId, raw: i64) -> bool {
        let owed = self.owed.as_ref().filter(|on| on.id == id);
        owed.is_some_and(|on| {
            let ended = on.last.as_ref().and_then(|last| last.ended.as_ref());
            let reads = self.shown_volume(id).filter(|_| self.word(id) != on.since);
            let said = reads.is_some_and(|reads| reads <= raw) && self.way_up(id) <= Some(raw);
            !said && !matches!(ended, Some(Ok(ends)) if *ends <= raw)
        })
    }

    /// Whether `sum` is presses alone that go on from what is owed of the volume `id`, and that is still.
    pub(super) fn rests_on_owed(&self, id: FunctionId, sum: &Sum) -> bool {
        sum.level.is_none() && sum.owed && self.owes(id, sum.from)
    }

    /// `pending`, a write of the level `id`: presses of gestures come to no more than they do from what is
    /// owed before them, whatever the device says until they are written. A write that is not worked out again
    /// ([`Task::take_lowerings`]) goes no higher than a level that a gesture has named since, where that is
    /// not in the line behind it ([`Task::held_behind`]).
    pub(super) fn held_to_owed(&mut self, id: FunctionId, mut pending: Pending) -> Pending {
        let sum = pending.glide.as_mut().and_then(|glide| glide.sum.as_mut());
        if let Some(sum) = sum.filter(|sum| self.rests_on_owed(id, sum)) {
            sum.presses.at_most(sum.presses.from(sum.from, None));
        }
        let plain = !matches!(pending.answer, Answer::First(_) | Answer::Landed(_));
        let last = plain && self.slots.waiting_for(id).next().is_none();
        let owed = self.owed.as_ref().filter(|on| last && on.id == id);
        let owed = owed.filter(|on| pending.at < on.asked && !on.counts());
        match owed.and_then(|on| on.below.most()) {
            Some(most) => self.held_to(id, pending, most),
            None => pending,
        }
    }

    /// `sum`, what a write in the line for the volume `id` asked for at `at`, with the lowerings made after it:
    /// a gesture that found no level to go on from is owed ([`Task::keep`]), and the line knows nothing of it.
    pub(super) fn with_lowerings(&self, id: FunctionId, at: Turn, sum: Sum) -> Sum {
        let owed = self.owed.as_ref().filter(|on| on.id == id && at < on.asked);
        let Some(owed) = owed else {
            return sum;
        };
        let sum = match owed.below.most() {
            Some(_) => sum.named(sum.comes_to(), self.stands(id).lands),
            None => sum,
        };
        let mut lower = Sum {
            everyone: true,
            ..sum
        };
        lower.presses.then(owed.below.presses());
        match lower.comes_to() < sum.comes_to() {
            true => lower,
            false => sum,
        }
    }

    /// What `pending`, a write of the level `id` about to go out, comes to with the lowerings made after it,
    /// and the volume's key, where it is to be asked for anew. `None` where they lower it no further, while
    /// anything newer waits, and without a connection: that refuses the write, and what is owed stays as it is.
    fn lowered_since(&self, id: FunctionId, pending: &Pending) -> Option<(String, Sum)> {
        let control = self.control_at(id)?;
        let to = match &pending.answer {
            Answer::First(start) => start.target,
            Answer::Landed(_) => self.asked_of(id, &pending.command)?,
            _ => return None,
        };
        let alone = self.slots.waiting_for(id).next().is_none() && self.feed.borrow().connected;
        let level = Sum::at(control.range?, to, Some(pending.at));
        let sum = any_sum(pending).unwrap_or(level);
        let lower = self.with_lowerings(id, pending.at, sum);
        (alone && lower.comes_to() < sum.comes_to()).then_some((control.key, lower))
    }

    /// [`Task::lowered_since`], which is owed from then on as the level that it comes to.
    pub(super) fn take_lowerings(
        &mut self,
        id: FunctionId,
        pending: &Pending,
    ) -> Option<(String, Sum)> {
        let lowered = self.lowered_since(id, pending)?;
        if let Some(owed) = &mut self.owed {
            owed.set(lowered.1.comes_to());
        }
        Some(lowered)
    }

    /// Another front end than the gestures' has asked something of the volume `id`, by a write that is
    /// in the line by now or a climb: that is newer than what is owed. Below where the volume may stand it
    /// is what is owed from here on, and above that nothing is. Without a link it goes to no device and is
    /// refused, which changes nothing of what is owed.
    pub(super) fn asked_beside(&mut self, id: FunctionId) {
        let to = self.climb_target(id, self.reading(id));
        let connected = self.feed.borrow().connected;
        let Some(raw) = to.or(self.fresh_asked(id)).filter(|_| connected) else {
            return;
        };
        let below = self.volume_heard(id).is_some() && self.may_pass(id, raw);
        let owed = self.owed.as_mut().filter(|on| on.id == id);
        if let Some(owed) = owed.filter(|on| on.below.most() < Some(raw)) {
            owed.set(raw);
            self.owed.take_if(|_| !below);
        }
    }

    /// The step `raw` of the volume `id` goes out, for gestures or not as `sum` says, and as a lowering or
    /// not as `lowers` does: what is owed from here on where it is theirs, or was counted for them, and
    /// nothing that waits behind it goes higher.
    ///
    /// It may lower what is owed, and lifts it only where no gesture has lowered the volume since it was
    /// asked for, at `at`.
    pub(super) fn owed_sent(
        &mut self,
        (id, raw): (FunctionId, i64),
        sum: bool,
        lowers: bool,
        at: Turn,
    ) {
        let newest = self.waiting(id).max() <= Some(raw);
        let (word, near) = (self.word(id), self.shown_volume(id));
        let before = self.sent.get(&id).map(Handed::before);
        let over = before.into_iter().flatten().chain(near).collect();
        let (connected, link) = {
            let feed = self.feed.borrow();
            (feed.connected, feed.links)
        };
        let owed = self.owed.as_mut().filter(|on| connected && on.id == id);
        let Some(owed) = owed.filter(|on| sum || Some(raw) <= on.below.most()) else {
            return;
        };
        let own = at > owed.asked || Some(raw) < owed.below.most();
        if newest && own && (sum || owed.counts()) {
            owed.set(raw);
        }
        owed.near = near;
        owed.last = Some(Last {
            raw,
            gestures: sum,
            lowers,
            link,
            word,
            over,
            asked: at,
            ended: None,
        });
    }

    /// The step handed over last was refused, to be worked out again: nothing was written.
    pub(super) fn owed_refused(&mut self) {
        if let Some(owed) = &mut self.owed {
            owed.last.take_if(|on| on.ended.is_none());
        }
    }

    /// The write of the volume `id` to `asked` was answered with `response`, before anything else is made
    /// of that.
    pub(super) fn owed_ended(&mut self, id: FunctionId, asked: Option<i64>, response: &Response) {
        let Some(asked) = asked.filter(|_| self.is_volume(id)) else {
            return;
        };
        let slow = self.takes_time(id);
        let acked = matches!(response, Response::Ack);
        let lost = matches!(response, Response::Error { .. });
        let written = acked || (!slow && (!lost || timed_out(response)));
        let was = self.sent.get(&id).and_then(|on| on.was);
        // Whoever lowers, what is owed goes down with it once the device has the write.
        if written
            && was.is_none_or(|was| asked < was)
            && self.waiting(id).max() <= Some(asked)
            && let Some(owed) = &mut self.owed
            && Some(asked) < owed.below.most()
        {
            owed.set(asked);
        }
        if slow && acked {
            // One that takes its time answers once more.
            return;
        }
        let ends = ends_at(response);
        if slow && let Some(reads) = self.shown_volume(id) {
            match ends {
                Some(ends) if ends == asked => self.rises = None,
                None if lost && asked > reads => self.rises = Some((asked, reads)),
                _ => {}
            }
        }
        let word = self.word(id);
        let (link, recounted) = {
            let feed = self.feed.borrow();
            (feed.links, feed.recounted.get(&id).copied())
        };
        let Some(owed) = &mut self.owed else {
            return;
        };
        let open = |on: &&mut Last| on.ended.is_none() && on.raw == asked;
        let Some(last) = owed.last.as_mut().filter(open) else {
            return;
        };
        let recounted = recounted.filter(|(handed, _)| *handed == asked);
        let recounted = recounted.map(|(_, written)| written);
        last.raw = recounted.unwrap_or(asked);
        let own = last.gestures && last.asked > owed.asked;
        let moves = own && owed.below.most() == Some(asked);
        (last.link, last.word) = (link, word);
        last.ended = match ends {
            // Not written: the volume read less, on its way up, or a hand's level was no start for it.
            Some(ends) if ends != last.raw && (self.rises.is_some() || !last.lowers) => None,
            Some(ends) => Some(Ok(ends)),
            None if unheard(response) || *response == not_connected() => None,
            None if lost => Some(Err(response.clone())),
            None => {
                let words = BleError::Timeout(LEVEL_WAIT).to_string();
                Some(Err(Response::error(CODE_TIMEOUT, words)))
            }
        };
        owed.last.take_if(|on| on.ended.is_none());
        if let Some(raw) = recounted.filter(|_| moves) {
            owed.set(raw);
        }
    }

    /// What becomes of what is owed, by all that is known now.
    ///
    /// It is over once the device has said, since the last of it was asked for and written, that the
    /// volume is no higher, and nothing asked for before is on its way above that. While the volume
    /// stands above it, it is written: a new level at once, and the same one again only after a word
    /// since, that the volume is where it may have stood without the write. A word that it stands
    /// elsewhere is a hand's, which came last. Where there is no word, the device is asked.
    pub(super) async fn settle_owed(&mut self) {
        // The goal is not to be told between a write's end and what that means for its gestures.
        while let Some(Some((asking, glided))) = self.gestured.next().now_or_never() {
            self.gestured(asking, glided);
        }
        let Some(id) = self.owed.as_ref().map(|on| on.id) else {
            return;
        };
        let (connected, link, offs, reads) = {
            let feed = self.feed.borrow();
            let reads = feed.current(id).filter(|_| !feed.unheard);
            (feed.connected, feed.links, feed.power_offs, reads)
        };
        let (word, slow, to) = (self.word(id), self.takes_time(id), self.heads_to(id));
        let (heard, rises) = (self.volume_heard(id), self.way_up(id));
        let busy = !connected || self.slots.pending(id);
        let before = self.slots.waiting_for(id).map(|on| on.at).min();
        let awaited = self.echo_until(id).is_some();
        let Some(owed) = &mut self.owed else {
            return;
        };
        // Steps after what waits in the line count from where that ends ([`Task::with_lowerings`]).
        let first = before.is_none_or(|at| at > owed.asked);
        if let Some(heard) = heard.filter(|_| connected && first && owed.counts()) {
            owed.set(owed.from(heard));
        }
        let level = owed.below.most();
        let down = to.is_some() && to <= level;
        let rises = rises.is_some() && rises > level;
        let known = owed.last.as_ref().is_some_and(|on| on.link == link);
        let on_way = |reads: &i64| match owed.near {
            Some(near) if down => *reads != near,
            Some(near) => known && *reads < near,
            None => down || known,
        };
        let above = reads.filter(|reads| slow && Some(*reads) >= level);
        if let Some(reads) = above.filter(on_way) {
            let up = owed.near.is_some_and(|near| near < reads);
            (owed.near, owed.until) = (Some(reads), Instant::now() + LOWERING_KEPT);
            if let Some(on) = &mut owed.last {
                // On its way up still, it may get as far as the write before took it.
                on.over.retain(|_| up);
                on.over.push(reads);
                (on.link, on.word) = (link, word);
            }
        }
        let off =
            |(on, before): (u64, Option<u64>)| on == link && before.is_some_and(|on| on != offs);
        if connected && owed.made_on.is_some_and(off) {
            return self.give_up(&words_of(&switched_off()));
        }
        let there = reads.is_some() && reads <= level;
        if Instant::now() >= owed.until {
            if rises && there {
                return self.end_owed(reads.unwrap_or_default());
            }
            let failed = owed.last.as_ref().filter(|on| Some(on.raw) == level);
            let why = match failed.and_then(|on| on.ended.as_ref()) {
                _ if !connected => words_of(&not_connected()),
                Some(Err(failed)) => words_of(failed),
                _ if heard.is_none() => UNREPORTED.to_string(),
                _ => NOT_DOWN.to_string(),
            };
            return self.give_up(&why);
        }
        if busy {
            return;
        }
        let (Some(reads), Some(level)) = (reads, level) else {
            return self.await_level(id, link).await;
        };
        // One that had no end on a link before is lost.
        let last = owed.last.as_ref();
        let last = last.filter(|on| on.raw <= level && (known || on.ended.is_some()));
        let ended = last.and_then(|on| on.ended.as_ref());
        let echo = match ended {
            Some(Ok(ends)) if known => Some(*ends),
            _ => None,
        };
        let echoed = echo.is_some_and(|ends| ends <= level) && (there || !slow);
        // Nothing was said since the write ended without an echo.
        let failed = ended.and_then(|ended| ended.as_ref().err());
        let silent = failed.filter(|_| last.is_some_and(|on| on.word == word));
        let said = there && word != owed.since && silent.is_none();
        if (echoed || said) && !rises {
            return self.end_owed(reads);
        }
        if (last.is_some() && ended.is_none()) || (down && !there) {
            // On its way.
            return;
        }
        if let Some(failed) = silent {
            if timed_out(failed) && !awaited {
                self.ask_again().await;
            }
            return;
        }
        // One that rises is held as it gets there.
        if there && !(last.is_none() && rises && reads == level) {
            if word == owed.since && !rises {
                self.ask_again().await;
            }
            return;
        }
        let stood = |over: &i64| *over == reads || (slow && reads < *over);
        let stood = |on: &Last| on.asked < owed.asked || on.over.iter().any(stood);
        if last.is_none_or(|on| echo.is_none() && stood(on)) {
            return self.write_owed(id, level).await;
        }
        let why = failed.map_or_else(|| NOT_DOWN.to_string(), words_of);
        self.give_up(&why);
    }

    /// The device has not said where the volume `id` stands, on the link `link` or since it is on: it is
    /// asked. A level waits for that as the old ways in do ([`Task::settle_waiting`]), where that is
    /// below the one shown: one that went out unheard could be a raise otherwise. Steps alone wait on, and
    /// so do steps after a level that is not below, such as that of a drag up which was refused.
    async fn await_level(&mut self, id: FunctionId, link: u64) {
        let Some(owed) = &self.owed else {
            return;
        };
        let level = owed.below.most();
        let went = |on: &Last| on.link == link && Some(on.raw) == level;
        let went = owed.last.as_ref().is_some_and(went);
        let shown = self.shown_volume(id);
        let lowers = shown.is_some_and(|shown| owed.below.names_below(shown));
        if self.joins_waiting(id) || went || !lowers {
            return self.ask_again().await;
        }
        self.wait_owed();
        self.ask_for_level().await;
    }

    /// Have what is owed wait for the device to say where the volume stands, in place of what does.
    fn wait_owed(&mut self) {
        let Some(owed) = &self.owed else {
            return;
        };
        let (id, origin, below) = (owed.id, owed.origin, owed.below);
        let Some(control) = self.control_at(id) else {
            return;
        };
        let mut until = Instant::now() + LEVEL_WAIT;
        if let Some(before) = self.waiting.take() {
            until = before.until;
            self.give_way(before);
        }
        self.waiting = Some(Waiting {
            id,
            lowers: Lowers {
                origin,
                key: control.key,
                raw: below.most().unwrap_or_default(),
                drag: None,
                below,
                named: false,
                others: None,
                no_wait: false,
                early: false,
                link: self.feed.borrow().links,
                sent_before: None,
            },
            answer: None,
            until,
            offs: None,
        });
        self.note_silence();
    }

    /// Write the volume `id` to `level`, as the most that is owed: at once, and never as a climb.
    async fn write_owed(&mut self, id: FunctionId, level: i64) {
        let origin = self.owed.as_ref().map(|on| on.origin);
        let control = self.control_at(id);
        let Some((origin, control)) = origin.zip(control) else {
            return;
        };
        let pending = Pending {
            glide: Some(Meant {
                raw: level,
                basis: Some(Basis::Lowering),
                by: None,
                known: self.turned,
                drag: None,
                sum: control.range.map(|range| Sum::at_most(range, level)),
            }),
            ..Pending::new(
                origin,
                set_to(&control.key, level),
                Answer::Landed(oneshot::channel().0),
            )
        };
        self.submit(pending, Mode::Latest).await;
    }

    /// The volume, at `reads`, is where it is owed to be. One of them that was to raise it from where it
    /// stood is told where it did not get there.
    fn end_owed(&mut self, reads: i64) {
        for ((from, number), up) in self.owed.take().into_iter().flat_map(|on| on.who) {
            if let Some((_, why)) = up.filter(|(to, _)| reads < *to) {
                self.hands.miss(&from, number, &why);
            }
        }
    }

    /// Give up what is owed, and tell whose it is why.
    pub(super) fn give_up(&mut self, why: &str) {
        let Some(owed) = self.owed.take() else {
            return;
        };
        if let Some(last) = owed.last {
            self.asked
                .retain(|on, asked| *on != owed.id || asked.raw != last.raw);
        }
        for ((from, number), _) in owed.who {
            self.hands.miss(&from, number, why);
        }
    }

    /// Follow a volume that takes its time where it may be on its way up with a write that nothing
    /// confirmed: it is not once a word leads away from there. And forget the step that a broken link left
    /// without an answer once the device has said on the next where the volume stands.
    pub(super) fn note_rise(&mut self) {
        let links = self.feed.borrow().links;
        let broke = self
            .broke
            .filter(|(id, link)| *link == links || self.volume_heard(*id).is_none());
        self.broke = broke;
        let reads = self
            .volume_id()
            .and_then(|id| self.feed.borrow().current(id));
        if let (Some((to, before)), Some(reads)) = (&mut self.rises, reads) {
            let on_way = reads < *to && reads >= *before;
            *before = reads;
            if !on_way {
                self.rises = None;
            }
        }
    }

    /// Until when the echo of a write of the volume `id` that nobody waits for may still come. A device
    /// that takes its time says where the level goes instead.
    fn echo_until(&self, id: FunctionId) -> Option<Instant> {
        let heard = self.feed.borrow().heard_at.get(&id).copied();
        let awaited = !self.takes_time(id) && self.unheard(id, heard);
        let (_, at, _) = self.unheard.get(&id).filter(|_| awaited)?;
        Some(*at + ECHO_WAIT)
    }

    /// When what is owed is to be looked at again though nothing has happened.
    pub(super) fn owed_due(&self) -> Option<Instant> {
        let owed = self.owed.as_ref()?;
        let asks = self.feed.borrow().connected && !self.slots.pending(owed.id);
        let asked = self.asked_again.filter(|_| asks).map(|at| at + ECHO_WAIT);
        let echo = self.echo_until(owed.id);
        let next = asked.into_iter().chain(echo);
        let next = next.filter(|next| *next > Instant::now());
        next.chain([owed.until]).min()
    }
}
