// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The one goal of the volume, and the numbered gestures that move it ([`Writer::gestures`]).
//!
//! The goal is where everything asked of the volume so far leaves it ([`Task::volume_goal`]): the
//! writes that wait, the climb that is on, the write on its way, or the level read. A gesture goes on
//! from there, whoever moved it there, so two presses sent at once are two steps. What the gestures
//! come to is one write that waits in the line ([`Sum`]), counted again from the level as it goes out,
//! so a knob turned meanwhile keeps its place in the order.
//!
//! A gesture that lowers is owed until the device has said that the volume is there ([`Owed`]), over a
//! lost link and before the device has said where its volume stands as well. One that raises is refused
//! then, and one whose write is lost is told.

use svolder_ipc::{VolumeGestures, VolumeGoal, VolumeMove, VolumeTaken};

use super::owed::UNREPORTED;
use super::*;

/// What a front end is told of a gesture that may have been carried out before svolderd was started,
/// and that would raise the volume a second time.
const MAYBE_DONE: &str = "not done: svolderd was started again meanwhile";

/// What it is told of one that names no run and follows others svolderd does not know: that may have
/// been carried out by this svolderd or by one before it.
const DONE_UNKNOWN: &str = "not done: svolderd cannot tell whether it was done before";

/// What a front end is told of a gesture on a device that has no volume.
const NO_VOLUME: &str = "the device has no volume";

/// A gesture's front end, and the number of its last gesture that a write is for.
pub(super) type Who = (String, u64);

/// What a write was for that gestures came to.
pub(super) struct Asking {
    /// The number of the write among those for gestures ([`Task::follow`]).
    number: u64,
    /// Whose gestures.
    who: Vec<Who>,
    /// The volume's function.
    id: FunctionId,
    /// Where they leave the volume.
    to: i64,
    /// Whether they raise the volume from where it stood: what lowers it is owed ([`Owed`]).
    raises: bool,
    /// The link that was up ([`Feed::links`]).
    link: u64,
}

/// How a write for gestures ended; nothing where its waiter was dropped.
pub(super) type Gestured = BoxFuture<'static, (Asking, Option<Glided>)>;

/// The front end whose gestures are taken.
struct By<'a> {
    /// The kind of front end.
    origin: Origin,
    /// Its name.
    from: &'a str,
    /// The highest its cap lets a press or a level go.
    top: i64,
}

/// What gestures come to that were taken together and are not in the line yet.
struct Draft {
    /// Where they leave the volume.
    sum: Sum,
    /// Where it was going before them.
    before: i64,
    /// The number of the last one.
    number: u64,
    /// Whether any of them asks for something.
    asks: bool,
    /// The lowest level that one of them asks for as the most there is, where the volume goes no
    /// higher already.
    met: Option<i64>,
    /// Whether one of those is a hand's that turns down, by what its front end showed.
    quieter: bool,
}

impl Draft {
    /// A gesture asks for `raw`, over `range`, as the most there is. Where the volume ends no higher by what
    /// is known here, that asks for nothing. But presses that wait may be counted from elsewhere as they go
    /// out: they are held to it.
    fn at_most(&mut self, range: (i64, i64), raw: i64) {
        let sum = &mut self.sum;
        let met = sum.comes_to() <= raw;
        if met {
            self.met = Some(self.met.map_or(raw, |met| met.min(raw)));
        }
        let bare = sum.level.is_none() && sum.presses == Presses::none(range);
        match met {
            true if !sum.alone() => return,
            false if bare && raw <= sum.from => *sum = Sum::at_most(range, raw),
            _ => sum.presses.at_most(raw),
        }
        self.asks = true;
    }

    /// A hand turns the volume down to `raw`, or stops it there: [`Draft::at_most`], and no press up that
    /// waits counts from where a knob leaves it any more ([`Sum::named`]). It `lands` where it was written to.
    fn lower(&mut self, range: (i64, i64), raw: i64, lands: Option<i64>) {
        if raw <= self.sum.comes_to() {
            let left = self.sum.named(raw, lands);
            self.asks |= left != self.sum;
            self.sum = left;
        }
        self.at_most(range, raw);
    }
}

impl Task {
    /// Take the gestures of `sent` that were not taken yet, in their order, and say how far they are
    /// taken and where the volume goes now.
    pub(super) async fn gestures(
        &mut self,
        origin: Origin,
        (sent, top): (VolumeGestures, i64),
    ) -> VolumeTaken {
        self.note_heard();
        self.settle_owed().await;
        let new = self.hands.take(&sent);
        let by = By {
            origin,
            from: &sent.from,
            top,
        };
        let control = self.volume_id().and_then(|id| self.control_at(id));
        let mut draft = None;
        for (number, does) in new {
            match (&control, does) {
                (_, None) => {
                    let why = sent.run.as_ref().map_or(DONE_UNKNOWN, |_| MAYBE_DONE);
                    self.hands.miss(by.from, number, why);
                }
                (None, _) => {
                    let why = match self.feed.borrow().profile {
                        Some(_) => NO_VOLUME.to_string(),
                        None => words_of(&not_connected()),
                    };
                    self.hands.miss(by.from, number, &why);
                }
                (Some(control), Some(does)) => {
                    let does = within(control, does);
                    self.gesture(control, &by, (number, does), &mut draft).await;
                }
            }
        }
        if let Some(control) = &control {
            self.write_draft(control, &by, draft).await;
        }
        self.settle_owed().await;
        let goal = self.show_goal();
        let taken = goal.hands.iter().find(|hand| hand.from == by.from);
        VolumeTaken {
            taken: taken.map_or(0, |hand| hand.taken),
            goal,
        }
    }

    /// Take one gesture: into `draft`, or in the line after what is in that.
    async fn gesture(
        &mut self,
        control: &Control,
        by: &By<'_>,
        (number, does): (u64, VolumeMove),
        draft: &mut Option<Draft>,
    ) {
        let counted = match self.known(control.id) {
            true => self.counted(control),
            false => None,
        };
        let Some(sum) = counted else {
            let before = draft.take();
            self.write_draft(control, by, before).await;
            return self.keep(control, by, number, does).await;
        };
        let draft = draft.get_or_insert_with(|| Draft {
            before: sum.comes_to(),
            sum,
            number,
            asks: false,
            met: None,
            quieter: false,
        });
        draft.number = number;
        self.add(draft, control, does, by);
    }

    /// Whether the volume `id` is where a gesture can go on from: the link is up, and the device has said
    /// where it stands.
    fn known(&self, id: FunctionId) -> bool {
        let connected = self.feed.borrow().connected;
        connected && self.volume_heard(id).is_some()
    }

    /// Where the volume `control` is going, as the start of a sum that takes the place of what waits
    /// last in the line, or goes behind what is on its way. `None` while nothing says where the
    /// volume is.
    fn counted(&self, control: &Control) -> Option<Sum> {
        let id = control.id;
        let range = control.range?;
        let reading = self.reading(id)?;
        let from = |from: i64, climb: Option<i64>| Sum {
            climb,
            everyone: true,
            known: self.turned,
            ..Sum::none(range, from)
        };
        let last = self.slots.last_for(id).filter(|(on, _)| {
            let steps = matches!(on.answer, Answer::Step { .. });
            !steps && !self.outlived(on)
        });
        if let Some((last, mode)) = last {
            let level = |raw: i64, lowers: bool| Sum {
                lowers,
                ..Sum::at(range, raw, Some(last.at))
            };
            let glide = last.glide.as_ref();
            let sum = match &last.answer {
                Answer::First(start) => Some(start.sum.unwrap_or(level(start.target, false))),
                _ if mode == Mode::Ordered => None,
                _ => glide.map(|glide| match (glide.sum, glide.by) {
                    (Some(sum), _) => sum,
                    (None, Some(by)) => {
                        let top = if by > 0 { glide.raw } else { range.1 };
                        Sum {
                            presses: Presses::of(range, by, top),
                            known: glide.known,
                            ..from(glide.raw - by, None)
                        }
                    }
                    (None, None) => level(glide.raw, glide.basis == Some(Basis::Lowering)),
                }),
            };
            if let Some(sum) = sum {
                let mut sum = self.known_now(id, sum);
                sum = self.with_lowerings(id, last.at, sum);
                // A climb that is on goes on from what waits: any write asked for since has ended it.
                if let Some(target) = self.climb_target(id, Some(reading)) {
                    for _ in sum.comes_to()..target {
                        sum.presses.add(true, target);
                    }
                }
                // Another front end's steps know nothing of what is owed before them.
                let theirs = !sum.everyone && sum.climb.is_none();
                return Some(Sum {
                    everyone: true,
                    owed: sum.owed || (theirs && self.owes(id, sum.from)),
                    ..sum
                });
            }
            let ends = match &last.relative {
                // Another hand was heard of since: it steps from where that leaves the volume.
                Some(on) if self.turned > on.known => {
                    (self.stands(id).lands? + on.delta).clamp(range.0, range.1)
                }
                Some(on) => on.to,
                None => self.asked_of(id, &last.command)?,
            };
            let relative = last.relative.as_ref();
            let sum = Sum {
                owed: self.owes(id, ends),
                known: relative.map_or(Some(last.at), |_| self.turned),
                ..from(ends, None)
            };
            let sum = self.known_now(id, sum);
            return Some(self.with_lowerings(id, last.at, sum));
        }
        if let Some(target) = self.climb_target(id, Some(reading)) {
            return Some(from(self.stands(id).base?, Some(target)));
        }
        if let Some(starting) = self.starting.as_ref().filter(|on| on.id == id) {
            return Some(from(starting.step, Some(starting.target)));
        }
        let owed = self
            .owed
            .as_ref()
            .filter(|on| self.owes(id, on.from(range.1)));
        let from = |raw: i64| {
            let owed = owed.map(|on| on.from(raw));
            Some(Sum {
                owed: owed.is_some(),
                ..from(owed.unwrap_or(raw), None)
            })
        };
        let moved = self.sent.get(&id).is_some_and(|on| on.strange);
        if let Some(raw) = self.fresh_asked(id)
            && self.slots.pending(id)
            && !moved
        {
            return from(raw);
        }
        from(self.stands(id).lands?)
    }

    /// Whether `id` is the volume, and the device, which said on this link where that stands, has said
    /// nothing of it since a step was handed over for it.
    pub(super) fn unsaid(&self, id: FunctionId) -> bool {
        let link = self.feed.borrow().links;
        let sent = self.sent.get(&id).filter(|on| on.unanswered(link));
        self.is_volume(id) && sent.is_some() && self.volume_heard(id).is_some()
    }

    /// Whether the last write of the volume `id` was answered without an echo, so nothing says
    /// whether the device took it.
    fn in_doubt(&self, id: FunctionId) -> bool {
        let heard = self.feed.borrow().heard_at.get(&id).copied();
        let sent = self.sent.get(&id).is_some_and(|on| !on.told());
        sent && !self.slots.pending(id) && !self.unheard(id, heard)
    }

    /// The level that a stop leaves the volume `id` at: the lower of the last one read and the one that is
    /// written already, so that nothing which waits raises it any more.
    fn stops_at(&self, id: FunctionId) -> Option<i64> {
        let now = self.shown_volume(id)?;
        Some(self.stands(id).lands.map_or(now, |lands| lands.min(now)))
    }

    /// A hand has stopped the volume, which leaves it at `raw`.
    fn note_stopped(&mut self, raw: Option<i64>) {
        self.stopped = Some(Stopped {
            at: Turn::next(),
            known: self.turned,
            raw,
        });
    }

    /// A hand turns the volume `id` down to `raw`, by what its front end showed. Where that is no lower than
    /// the volume goes by now, since another hand has moved it after the presses that wait, they are over too.
    fn turn_down(&self, draft: &mut Draft, id: FunctionId, range: (i64, i64), raw: i64) {
        let lands = self.stands(id).lands;
        let mut waiting = self.slots.waiting_for(id);
        let before = raw >= draft.sum.comes_to() && waiting.any(|on| Some(on.at) < self.turned);
        let most = lands.filter(|_| before).map_or(raw, |lands| lands.min(raw));
        draft.lower(range, most, lands);
    }

    /// Add what a gesture does to `draft`.
    fn add(&mut self, draft: &mut Draft, control: &Control, does: VolumeMove, by: &By<'_>) {
        let Some(range) = control.range else {
            return;
        };
        let (id, top) = (control.id, by.top);
        match does {
            VolumeMove::Press { by: steps } => {
                if steps < 0 && draft.sum.level.is_none() {
                    self.end_way_up(&mut draft.sum, id, range, steps);
                }
                let above = draft.sum.comes_to() > top;
                for _ in 0..steps.unsigned_abs().min(range_of(control)) {
                    draft.sum.presses.add(steps > 0, top);
                }
                if above && steps < 0 {
                    // One down from above the cap lands no higher than that, and the next goes on
                    // from there.
                    draft.sum.presses.at_most(top);
                }
                draft.asks |= steps != 0;
            }
            VolumeMove::Level { raw, shown } if raw < shown => {
                draft.quieter = true;
                self.turn_down(draft, id, range, raw.min(top));
            }
            VolumeMove::Level { raw, .. } => {
                draft.sum = Sum::at(range, raw.min(top), Some(Turn::next()));
                draft.asks = true;
            }
            VolumeMove::Stop => {
                let now = self.stops_at(id);
                let ends = now.map(|now| draft.sum.comes_to().min(now));
                if let Some(ends) = ends {
                    draft.lower(range, ends, self.stands(id).lands);
                    if draft.sum.level.is_some() && !draft.sum.lowers {
                        draft.sum = Sum {
                            left: true,
                            ..Sum::at_most(range, ends)
                        };
                        draft.asks = true;
                    }
                }
                self.note_stopped(ends);
            }
            // No hand turns anything down here: the presses that wait go on, and no higher than this.
            VolumeMove::Most { raw } => draft.at_most(range, raw),
            VolumeMove::Hold { raw } => {
                self.hands
                    .hold((by.from, draft.number), raw, Some(draft.sum.comes_to()))
            }
            VolumeMove::Pull { raw } => {
                let raw = raw.min(top);
                let ends = draft.sum.comes_to();
                let drag = self.hands.drag((by.from, draft.number), raw);
                let above = drag.as_ref().is_some_and(|drag| drag.is_above(raw));
                draft.quieter |= above || raw == ends;
                let step = (draft.number, raw);
                let moves = drag.is_some_and(|drag| drag.moves(step, ends, draft.before));
                if raw < ends || (above && (!moves || raw == ends)) {
                    return self.turn_down(draft, id, range, raw);
                }
                if !moves || raw == ends {
                    return draft.at_most(range, raw);
                }
                // From the goal that is known: a hand that is heard of later has moved that.
                draft.sum = Sum::at(range, raw, self.turned);
                draft.asks = true;
            }
        }
    }

    /// `sum`, from where the volume `id` is now where another hand has moved that since: a raise before the
    /// presses is over, and they count from there, or from the lowering before them where that is lower.
    pub(super) fn known_now(&self, id: FunctionId, sum: Sum) -> Sum {
        let Stands { reads, lands, .. } = self.stands(id);
        let Some(lands) = lands.filter(|_| self.turned > sum.known) else {
            return sum;
        };
        // A level that the volume is not below is no raise, whatever a lowering behind it made of that.
        let (stands, level) = match sum.presses.count() {
            0 => (reads, sum.level.map(|_| sum.comes_to())),
            _ => (Some(lands), sum.level),
        };
        let stays = sum.climb.is_none() && level.is_some_and(|level| stands >= Some(level));
        let lower = |raw: i64| raw.min(lands);
        let now = match () {
            _ if stays => sum,
            _ if sum.lowers || sum.owed => Sum {
                level: sum.level.map(lower),
                from: lower(sum.from),
                ..sum
            },
            _ => {
                // Once the device is known to be louder than that, they end no higher than with the raise.
                let mut presses = sum.after(lands);
                if sum.level.or(sum.climb).is_some() {
                    presses.presses.at_most(sum.comes_to());
                }
                presses
            }
        };
        Sum {
            known: self.turned,
            ..now
        }
    }

    /// The level that `pending` may raise the volume `id` to, and what was known as that was asked for, as
    /// [`Sum::known`] has it. `None` for presses, for a lowering, and for a step of a climb, which is judged by
    /// the level it was worked out from.
    pub(super) fn raise_of(
        &self,
        id: FunctionId,
        pending: &Pending,
    ) -> Option<(i64, Option<Turn>)> {
        if let Some(sum) = any_sum(pending) {
            let level = sum.climb.or(sum.level.filter(|_| !sum.lowers))?;
            return Some((level, sum.known));
        }
        let glide = pending.glide.as_ref();
        let lowers = glide.is_some_and(|glide| glide.basis == Some(Basis::Lowering));
        let named = pending.from.as_ref().is_some_and(|on| on.raw <= on.from);
        let lowers = lowers || pending.lowers || named;
        let level = match &pending.answer {
            _ if lowers || pending.by().is_some() => None,
            Answer::Step { .. } => None,
            Answer::First(start) => Some(start.target),
            _ => self.asked_of(id, &pending.command),
        };
        level.map(|level| (level, Some(pending.at)))
    }

    /// The level that `pending` names for the function `id`. `None` for presses and a climb's step.
    fn names(&self, id: FunctionId, pending: &Pending) -> Option<i64> {
        match any_sum(pending) {
            _ if matches!(pending.answer, Answer::Step { .. }) => None,
            Some(sum) => sum.level.into_iter().chain(sum.presses.limit()).min(),
            None if pending.by().is_some() => None,
            None => self.asked_of(id, &pending.command),
        }
    }

    /// `pending` is asked for: the raise of the volume `id` that was handed over last goes no higher than the
    /// level it names, should it wait at the actor still.
    pub(super) fn note_most(&self, id: FunctionId, pending: &Pending) {
        let most = self.most.as_ref().filter(|_| self.is_volume(id));
        if let Some((most, level)) = most.zip(self.names(id, pending)) {
            most.fetch_min(level, Ordering::Relaxed);
        }
    }

    /// The stop of the volume `id` that a hand has made since `pending` was asked for.
    fn stopped_since(&self, id: FunctionId, pending: &Pending) -> Option<Stopped> {
        let stopped = self.stopped.filter(|on| pending.at < on.at);
        stopped.filter(|_| self.is_volume(id))
    }

    /// `pending`, a write of the level `id` about to go out: the volume goes no higher than the lowest level
    /// named by what waits behind it, or by a stop since. Steps up from before that are the level that they
    /// came to by then.
    pub(super) fn held_behind(&mut self, id: FunctionId, pending: Pending) -> Pending {
        let behind = self.slots.waiting_for(id).filter(|_| self.is_volume(id));
        let behind = behind.filter_map(|on| self.names(id, on)).min();
        let stopped = self.stopped_since(id, &pending).and_then(|on| on.raw);
        let asked = self.asked_of(id, &pending.command);
        let stopped = stopped.map(|raw| asked.map_or(raw, |asked| asked.min(raw)));
        match behind.into_iter().chain(stopped).min() {
            Some(most) => self.held_to(id, pending, most),
            None => pending,
        }
    }

    /// `pending`, a write of the level `id` that is worked out again, to `most` at most. A step up is none any
    /// more then, from wherever a knob leaves the volume before it goes out ([`Sum::named`]).
    pub(super) fn held_to(&mut self, id: FunctionId, mut pending: Pending, most: i64) -> Pending {
        let up = any_sum(&pending).is_none() && pending.by() > Some(0);
        let stopped = self.stopped_since(id, &pending).is_some();
        if self.asked_of(id, &pending.command) <= Some(most) && !(up && stopped) {
            return pending;
        }
        if matches!(pending.answer, Answer::First(_)) {
            self.end_climb("a lower level was asked for since");
        }
        let lands = self.stands(id).lands;
        let mut sum = any_sum(&pending).map(|sum| sum.named(most, lands));
        if let Some(sum) = &mut sum {
            sum.presses.at_most(most);
        }
        let range = self.control_at(id).and_then(|on| on.range);
        if let Some(range) = range.filter(|_| up) {
            let known = match (pending.relative.take(), &pending.glide) {
                (Some(on), _) => on.known,
                (None, glide) => glide.and_then(|glide| glide.known),
            };
            sum = Some(Sum {
                lowers: lands >= Some(most),
                ..Sum::at(range, most, known)
            });
        }
        let meant = Meant {
            raw: most,
            basis: None,
            by: None,
            known: self.turned,
            drag: pending.drag(),
            sum,
        };
        pending.glide = pending.glide.or(up.then_some(meant));
        self.without_climb(id, pending, meant)
    }

    /// `pending`, a write of the level `id` about to go out, without the raise in it where that is over:
    /// a raise goes no higher than the newest word of another hand and what was asked for after that. The
    /// presses made after the raise count from where the volume is then. With none of them this is `None`,
    /// and the front end is told. A level that the volume is not below is no raise.
    pub(super) fn raise_over(&mut self, id: FunctionId, mut pending: Pending) -> Option<Pending> {
        let raise = self.raise_of(id, &pending).filter(|_| self.is_volume(id));
        // Before a stop, whatever has been heard of since is news.
        let stopped = self.stopped_since(id, &pending);
        let news = |known| self.turned > stopped.map_or(known, |on| on.known.min(known));
        let Some((level, _)) = raise.filter(|(_, known)| news(*known)) else {
            return Some(pending);
        };
        let now = any_sum(&pending).map(|sum| self.known_now(id, sum));
        let there = || self.reading(id) >= Some(level);
        if now.map_or_else(there, |now| now.level.is_some()) {
            return Some(pending);
        }
        if matches!(pending.answer, Answer::First(_)) && !self.outlived(&pending) {
            self.hand_ends_climb("another hand has moved the volume");
        }
        if now.is_none_or(|now| now.presses.count() == 0) {
            self.settle_asked(id, self.asked_of(id, &pending.command), &changed());
            // A front end that names the level it goes from goes on from the one it is told.
            let reads = self.current(id).filter(|_| pending.from.is_some());
            let answer = reads.unwrap_or_else(changed);
            pending.answer.send(Outcome::Done(answer));
            return None;
        }
        // They are counted as they go out ([`Task::rejudged`], [`Task::presses_again`]).
        match (&mut pending.answer, &mut pending.glide) {
            (Answer::First(start), _) => start.sum = now,
            (_, Some(glide)) => glide.sum = now,
            _ => {}
        }
        Some(pending)
    }

    /// `pending`, a write of the level `id` that goes out now, whatever it was counted from: presses that go
    /// down never write the volume above the lowest of what the device last said and what was last written,
    /// unless a level was asked for before them that is not over ([`Task::raise_over`]). They end a climb. On
    /// its way a volume that takes its time counts as being at the end of that.
    pub(super) fn held_low(&mut self, id: FunctionId, pending: Pending) -> Pending {
        let control = self.control_at(id).filter(|_| self.is_volume(id));
        let Some(range) = control.and_then(|on| on.range) else {
            return pending;
        };
        let sum = any_sum(&pending);
        let by = || Presses::of(range, pending.by().unwrap_or(0), range.1);
        let presses = sum.map_or_else(by, |sum| sum.presses);
        let ended = sum.is_some_and(|sum| sum.climb.is_some()) && presses.go_down();
        let raise = self.raise_of(id, &pending).filter(|_| !ended);
        let wrote = self.sent.get(&id).filter(|on| !on.told()).map(|on| on.raw);
        let lowest = match self.takes_time(id) {
            true => self.stands(id).lands,
            false => self.reading(id).into_iter().chain(wrote).min(),
        };
        let asked = self.asked_of(id, &pending.command);
        let Some((asked, lowest)) = asked.zip(lowest).filter(|(asked, lowest)| asked > lowest)
        else {
            return pending;
        };
        let ends = presses.from(lowest, None);
        if ends >= lowest || raise.is_some_and(|(_, known)| self.turned <= known) {
            return pending;
        }
        log::debug(&format!(
            "{}: presses down to {ends} and not to {asked}, from the lowest the volume may be at",
            self.name(),
        ));
        self.written_as(id, pending, ends)
    }

    /// Have the way up that `sum` is on end for a press of `by` steps down: where the level stands, if
    /// that is far from its end ([`roles::step_from`]), and at its end otherwise, so that every step
    /// counts.
    fn end_way_up(&self, sum: &mut Sum, id: FunctionId, range: (i64, i64), by: i64) {
        let ends = sum.comes_to();
        let climbs = sum.climb.is_some() && !sum.presses.go_down();
        let stands = self.feed.borrow().current(id);
        let stands = stands.filter(|_| self.takes_time(id));
        let stands = stands.unwrap_or(if climbs { sum.from } else { ends });
        if roles::step_from((stands, ends), by) < ends {
            sum.from = stands;
            sum.climb = Some(ends);
        } else if climbs && ends >= sum.from && !self.takes_time(id) {
            sum.level = sum.climb.take();
        } else if climbs {
            sum.climb = None;
            sum.presses = Presses::of(range, (ends - sum.from).max(0), ends);
            if ends < sum.from {
                sum.presses.at_most(ends);
            }
        }
    }

    /// Whether `draft`, which leaves the volume where it goes already, is a hand's that wants it no higher:
    /// it turns it down, or names that very level. And whether the device may have said more of the volume
    /// than is known here: its session hands a report on once the write that is out is answered. At the
    /// `bottom` that is so at any time, while the device is on: no level is left there to ask for, and the
    /// report of a knob turned up may be on its way.
    fn holds_down(&self, draft: &Draft, bottom: i64) -> bool {
        let sum = &draft.sum;
        let hand = match draft.asks {
            true => sum.level.is_some() || sum.presses.unread() > 0,
            false => draft.quieter,
        };
        let unheard = !(self.replies.is_empty() && self.recalls.is_empty());
        hand && (unheard || (sum.comes_to() == bottom && !self.off()))
    }

    /// Put `draft` in the line, where it asks for something. What leaves the volume lower than it may stand
    /// is owed from here on, and nothing is once a gesture raises it above that. A lowering that asks for
    /// nothing by what is known here goes out all the same while a write is out ([`Task::holds_down`]), as
    /// the most there is, or as the steps down it is: the session knows where the volume is by then.
    async fn write_draft(&mut self, control: &Control, by: &By<'_>, draft: Option<Draft>) {
        let (Some(mut draft), Some(range)) = (draft, control.range) else {
            return;
        };
        let id = control.id;
        let ends = draft.sum.comes_to();
        let waits = self.slots.waiting_for(id).next().is_some();
        let climbs = self.climbing_id() == Some(id) || self.heads_to(id).is_some();
        let moves = climbs || self.in_doubt(id);
        let asks = draft.asks && (ends != draft.before || moves || self.slots.pending(id));
        let holds = !asks && !moves && !waits && self.holds_down(&draft, range.0);
        if holds && (!draft.asks || draft.sum.level.is_some()) {
            draft.sum = Sum::at_most(range, ends);
        }
        let Sum { level, presses, .. } = &draft.sum;
        // One more step down is as much a lowering as the one to the bottom before it that is owed still.
        let step = draft.asks && presses.go_down() && self.owes(id, ends);
        let (lowers, most) = match asks {
            // Presses up that nothing holds down are counted from where the volume stands by then.
            true => (
                self.owed.is_some()
                    || level.is_some()
                    || presses.go_down()
                    || presses.limit().is_some(),
                ends,
            ),
            false if holds || draft.asks => (step, ends),
            false => (draft.met.is_some(), draft.met.unwrap_or(ends)),
        };
        // Those that go on from what is owed leave the rest of it owed.
        let rests = asks && self.rests_on_owed(id, &draft.sum);
        if holds || (lowers && (rests || self.may_pass(id, most))) {
            self.owe(control, (by.origin, by.from, draft.number), |below| {
                if asks || holds {
                    *below = Below::none(range);
                }
                below.at_most(most);
            });
        } else if asks {
            // Steps that still count from the level are in it ([`Task::with_lowerings`]).
            self.owed
                .take_if(|on| on.counts() || on.from(range.1) < ends);
        }
        if !asks && !holds {
            return;
        }
        // What waits is replaced, but for the writes that go out before this one.
        let before = self.slots.ordered_for(id);
        let before = before.filter_map(|on| self.asked_of(id, &on.command));
        let least = self.stands(id).lowest.map(|on| before.fold(on, i64::min));
        let asking = Asking {
            number: 0,
            who: vec![(by.from.to_string(), draft.number)],
            id,
            to: ends,
            raises: Some(ends) > least.min(self.shown_volume(id)),
            link: self.feed.borrow().links,
        };
        self.hand(control, by.origin, asking, Asked::Presses(draft.sum))
            .await;
    }

    /// Set the volume to what `asked` says, and follow how that ends.
    async fn hand(&mut self, control: &Control, by: Origin, mut asking: Asking, asked: Asked) {
        // It goes on from where the climb was going, so it is for the gestures of that as well.
        asking.who.splice(..0, std::mem::take(&mut self.climbers));
        let (glided, answer) = oneshot::channel();
        let asked = (asking.to, asked);
        self.glide(by, control.key.clone(), asked, Mode::Latest, glided)
            .await;
        self.follow(asking, answer);
    }

    /// Take how the write `asking` is for has ended, now or once it has.
    fn follow(&mut self, mut asking: Asking, mut answer: oneshot::Receiver<Glided>) {
        self.gesture_writes += 1;
        asking.number = self.gesture_writes;
        match answer.try_recv() {
            Ok(glided) => self.gestured(asking, Some(glided)),
            Err(oneshot::error::TryRecvError::Closed) => {}
            Err(oneshot::error::TryRecvError::Empty) => {
                let ended = async move { (asking, answer.await.ok()) };
                self.gestured.push(Box::pin(ended));
            }
        }
    }

    /// A write for gestures has ended: those of a raise that was not carried out, or that nothing
    /// confirms, are told. One that a newer gesture's write took the place of is that one's from there on.
    /// What becomes of a lowering is no matter of its write alone ([`Task::settle_owed`]).
    pub(super) fn gestured(&mut self, mut asking: Asking, glided: Option<Glided>) {
        let number = asking.number;
        let newest = number == self.gesture_writes;
        if matches!(glided, Some(Glided::Superseded)) && !newest {
            self.joined.push((number, asking.who));
            return;
        }
        let joined = self.joined.extract_if(.., |on| on.0 < number);
        let joined: Vec<Who> = joined.flat_map(|on| on.1).collect();
        asking.who.splice(..0, joined);
        let answer = match glided {
            Some(Glided::Landed(answer) | Glided::Refused(answer)) => answer,
            Some(Glided::Climbing { .. }) if newest => {
                self.climbers = asking.who;
                return;
            }
            _ => return,
        };
        let (id, slow) = (asking.id, self.takes_time(asking.id));
        let (links, connected) = {
            let feed = self.feed.borrow();
            (feed.links, feed.connected)
        };
        let gone = !connected || links != asking.link;
        let mut why = words_of(&answer);
        let over = answer == changed();
        match &answer {
            // Whatever was asked since: this raise was none any more as it went out.
            _ if over => {}
            Response::Error { .. } if timed_out(&answer) && !gone => {
                // What was asked since, or what the device has said since, is newer. Another front end's
                // write does not go on from a raise that nothing confirms, as one of a gesture's does. And
                // what a device says on its way to the step before is no word of this one.
                let silent = self.sent.get(&id).is_some_and(|on| on.unanswered(links));
                let newer = self.slots.pending(id) || !silent;
                if newer && !(newest && (silent || slow)) {
                    return;
                }
            }
            Response::Error { .. } => {}
            // The device may not have heard it: the answer only says that it was written.
            _ if gone && slow => why = words_of(&not_connected()),
            _ => {
                let short = ends_at(&answer) != Some(asking.to);
                if let Some((_, why)) = self.broken.take_if(|on| on.0 == number && short) {
                    self.tell_all(&asking.who, &why);
                }
                return;
            }
        }
        for who in asking.who.iter().filter(|_| asking.raises || over) {
            self.miss_up(who, asking.to, &why);
        }
    }

    /// Tell each of `who` why its gestures did not get to their end, and change nothing by it.
    fn tell_all(&mut self, who: &[Who], why: &str) {
        for (from, number) in who {
            self.hands.tell(from, *number, why);
        }
    }

    /// End the climb for something that is no hand on the volume and no newer request for it: those it
    /// is for are told `why`, now or once its first step is answered.
    pub(super) fn break_climb(&mut self, why: &str) {
        let who = std::mem::take(&mut self.climbers);
        self.tell_all(&who, why);
        if self.starting.is_some() {
            self.broken = Some((self.gesture_writes, why.to_string()));
        }
        self.end_climb(why);
    }

    /// The climb ends with `answer`: where that is a failure, those it is for are told.
    pub(super) fn miss_climb(&mut self, answer: &Response) {
        if matches!(answer, Response::Error { .. }) {
            for (from, number) in std::mem::take(&mut self.climbers) {
                self.hands.miss(&from, number, &words_of(answer));
            }
        }
    }

    /// Take a gesture while nothing can go on from the volume: the link is down, or the device has
    /// not said where the volume stands. One that lowers is owed; one that raises is refused, but
    /// for a press up that takes a press down back, and with the link up a level as such.
    async fn keep(&mut self, control: &Control, by: &By<'_>, number: u64, does: VolumeMove) {
        let id = control.id;
        if matches!(does, VolumeMove::Stop) {
            self.note_stopped(self.stops_at(id));
        }
        let connected = self.feed.borrow().connected;
        let goal = self.volume_goal();
        let whose = (by.origin, by.from, number);
        match does {
            VolumeMove::Press { by: steps } if steps < 0 => {
                let steps = steps.unsigned_abs().min(range_of(control));
                self.owe(control, whose, |below| {
                    for _ in 0..steps {
                        below.press(false);
                    }
                    if goal > Some(by.top) {
                        below.at_most(by.top);
                    }
                });
            }
            VolumeMove::Press { by: steps } => {
                for _ in 0..steps.unsigned_abs().min(range_of(control)) {
                    if !self.take_back(control, whose, by.top) {
                        return self.raise_unread(control, by, number, steps).await;
                    }
                }
            }
            VolumeMove::Level { raw, shown } if raw >= shown => match connected {
                true => {
                    self.owed = None;
                    let asking = Asking {
                        number: 0,
                        who: vec![(by.from.to_string(), number)],
                        id,
                        to: raw.min(by.top),
                        raises: true,
                        link: self.feed.borrow().links,
                    };
                    let asked = Asked::Level(Hand::Value);
                    self.hand(control, by.origin, asking, asked).await;
                }
                false => self.miss_raise(by, number),
            },
            VolumeMove::Hold { raw } => self.hands.hold((by.from, number), raw, goal),
            VolumeMove::Pull { raw } => {
                let raw = raw.min(by.top);
                let drag = self.hands.drag((by.from, number), raw).map(|drag| {
                    let goal = goal.unwrap_or(raw);
                    drag.moves((number, raw), goal, goal);
                    drag.number
                });
                if let Some(drag) = drag {
                    self.owe(control, whose, |below| below.pull(drag, raw));
                }
                if self.volume_goal().is_some_and(|goal| goal < raw) {
                    self.miss_raise(by, number);
                }
            }
            VolumeMove::Stop => match self.stops_at(id) {
                Some(now) if self.may_pass(id, now) => {
                    self.owe(control, whose, |below| below.at_most(now));
                }
                Some(_) => {}
                // No level to go back to: a raise goes no further than its first step.
                None => self.break_climb(UNREPORTED),
            },
            VolumeMove::Level { raw, .. } | VolumeMove::Most { raw } => {
                let raw = match does {
                    VolumeMove::Level { .. } => raw.min(by.top),
                    _ => raw,
                };
                let broke = self.broke.is_some_and(|(on, _)| on == id);
                let open = broke || self.in_doubt(id) || self.may_pass(id, raw);
                let lowers = connected || goal > Some(raw) || open;
                if lowers {
                    self.owe(control, whose, |below| below.at_most(raw));
                }
            }
        }
    }

    /// One press up while nothing says where the volume stands: whether it takes a press down back that is
    /// owed, or that waits with a lowering. One at its cap, `top`, changes nothing on those.
    fn take_back(&mut self, control: &Control, whose: (Origin, &str, u64), top: i64) -> bool {
        let waiting = self
            .waiting
            .as_ref()
            .filter(|_| self.joins_waiting(control.id));
        let below = waiting.map(|on| on.lowers.below);
        let Some(mut below) = below.or(self.owed.as_ref().map(|on| on.below)) else {
            return false;
        };
        if self.volume_goal() >= Some(top) {
            return true;
        }
        let takes = below.press(true);
        if takes {
            self.owe(control, whose, |on| *on = below);
        }
        takes
    }

    /// Presses up while the device has not said where the volume stands. With nothing before them
    /// they go to the device's session, which counts them if the level comes just then, and refuses
    /// them otherwise.
    async fn raise_unread(&mut self, control: &Control, by: &By<'_>, number: u64, steps: i64) {
        let id = control.id;
        let first = self.owed.is_none() && !self.joins_waiting(id);
        let connected = self.feed.borrow().connected;
        let counted = self.counted(control).filter(|_| connected && first);
        let Some(sum) = counted else {
            return self.miss_raise(by, number);
        };
        let mut draft = Draft {
            before: sum.comes_to(),
            sum,
            number,
            asks: false,
            met: None,
            quieter: false,
        };
        self.add(&mut draft, control, VolumeMove::Press { by: steps }, by);
        self.write_draft(control, by, Some(draft)).await;
    }

    /// The gesture `number` of `by` would raise the volume and cannot now.
    fn miss_raise(&mut self, by: &By<'_>, number: u64) {
        let why = match self.feed.borrow().connected {
            true => UNREPORTED.to_string(),
            false => words_of(&not_connected()),
        };
        self.hands.miss(by.from, number, &why);
    }

    /// Where the volume is going: by the last write of it in the line, the climb, the write on its
    /// way, or as it reads, and by the lowerings that wait outside the line.
    pub(super) fn volume_goal(&self) -> Option<i64> {
        let control = self.volume_id().and_then(|id| self.control_at(id))?;
        let id = control.id;
        let shown = self.shown_volume(id)?;
        let connected = self.feed.borrow().connected;
        let line = match connected {
            true => self.counted(&control).map(|sum| sum.comes_to()),
            // A lowering on its way as the link was lost is owed.
            false => {
                let asked = self.fresh_asked(id).filter(|_| self.slots.pending(id));
                asked.map(|raw| raw.min(shown))
            }
        };
        let goal = line.unwrap_or(shown);
        // What is owed waits with it.
        let waiting = self.waiting.as_ref().filter(|_| self.joins_waiting(id));
        let owed = self.owed.as_ref().map(|on| on.below);
        let below = waiting.map(|on| on.lowers.below).or(owed);
        Some(below.map_or(goal, |below| below.from(goal)))
    }

    /// Publish the goal as it stands, with the next number where it is another one.
    pub(super) fn show_goal(&mut self) -> VolumeGoal {
        let (raw, hands) = (self.volume_goal(), self.hands.views());
        self.shown_goal.send_if_modified(|shown| {
            let changed = shown.raw != raw || shown.hands != hands;
            if changed {
                shown.raw = raw;
                shown.hands = hands;
                shown.n += 1;
            }
            changed
        });
        self.shown_goal.borrow().clone()
    }
}

/// `does` with each level in it at a step that `control` has.
fn within(control: &Control, does: VolumeMove) -> VolumeMove {
    let (lo, hi) = control.range.unwrap_or((0, 0));
    let step = |raw: i64| raw.clamp(lo, hi);
    match does {
        VolumeMove::Press { .. } | VolumeMove::Stop => does,
        VolumeMove::Level { raw, shown } => VolumeMove::Level {
            raw: step(raw),
            shown: step(shown),
        },
        VolumeMove::Hold { raw } => VolumeMove::Hold { raw: step(raw) },
        VolumeMove::Pull { raw } => VolumeMove::Pull { raw: step(raw) },
        VolumeMove::Most { raw } => VolumeMove::Most { raw: step(raw) },
    }
}

/// How many steps the range of `control` has.
fn range_of(control: &Control) -> u64 {
    control.range.map_or(0, |(lo, hi)| hi.abs_diff(lo))
}

/// What the front end of a raise is told that another hand has ended before it went out
/// ([`Task::raise_over`]).
fn changed() -> Response {
    let why = "not done: the volume was changed meanwhile";
    Response::error(CODE_TIMEOUT, why.to_string())
}

/// What a refusal says.
pub(super) fn words_of(response: &Response) -> String {
    match response {
        Response::Error { message, .. } => message.clone(),
        _ => String::new(),
    }
}
