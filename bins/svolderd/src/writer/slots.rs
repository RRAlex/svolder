// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Which write goes to a device next, as bookkeeping alone: one write in flight per function;
//! behind it, in one line in arrival order across every function, the writes that wait — a
//! [`Mode::Latest`] write replaces the one waiting on its function and keeps that one's place, but
//! never in front of a power-on, nor an unmute in front of a lowering;
//! a [`Mode::Ordered`] write is never dropped — and a waiting write is not overtaken by a write
//! that arrived after it, whatever function that one is on, but for one that silences the device or
//! switches it on again ([`Sound`]); and a preset recall, which holds the writes to the functions it
//! rewrites while it runs or waits and drops the held ones a later recall rewrites, and may start
//! ahead of a waiting write to another control. The writer task carries the actions out; nothing
//! here waits or sends.

use std::collections::{BTreeMap, BTreeSet, VecDeque};

use svolder_proto::FunctionId;

/// How a write waits behind the one in flight on its function.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    /// It replaces the write waiting on its function, whose waiter is told it was superseded:
    /// a slider dragged.
    Latest,
    /// It waits its turn and is never dropped, and drops a waiting [`Mode::Latest`] write: a
    /// typed command, a relative step.
    Ordered,
}

/// What a write has to do with whether sound comes out, and so what goes ahead of it while it
/// waits, or what it goes ahead of. What waited keeps its order.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Sound {
    /// Nothing: a mute and a power-off go ahead of it.
    Apart,
    /// Nothing, and a power-off went ahead of it: so does a power-on, with what was asked for since
    /// that power-off, as a device in standby may never answer it.
    Passed,
    /// It may turn the volume down: a mute goes ahead of it, and a power-off once it went out, since
    /// a device in standby may not take it.
    Lowers,
    /// It turns the volume down as [`Sound::Lowers`] does, and took the place of a [`Mode::Ordered`]
    /// write that did, as a power-off was asked for ([`Slots::keep_lowerings`]): nothing but another
    /// lowering takes its place.
    LowersLast,
    /// It writes a control that mutes the device, powers it or sets its gain, or recalls one: nothing
    /// goes ahead of it, since it may undo a mute.
    Decides,
    /// It mutes the device: the unmutes that wait are not written any more.
    Mutes,
    /// It switches the device off.
    SwitchesOff,
    /// It switches the device on.
    SwitchesOn,
}

impl Sound {
    /// Whether it may turn the volume down.
    fn lowers(self) -> bool {
        matches!(self, Sound::Lowers | Sound::LowersLast)
    }
}

/// A write the slots hold: how it waits, whether a recall holds it, and the caller's
/// own item, which the slots never look inside.
pub struct Queued<T> {
    /// How it waits.
    pub mode: Mode,
    /// Whether a recall holds it: it writes a function the recall rewrites.
    pub held: bool,
    /// Whether it goes out only once no held write is in flight and no echo is awaited for any
    /// of its `echoes`, and holds the line behind it until then: a write after whose effects
    /// nothing earlier may still be on its way.
    pub barrier: bool,
    /// The functions whose awaited echo ([`Slots::await_echo`]) a barrier write waits for: the
    /// controls it changes.
    pub echoes: Vec<FunctionId>,
    /// Whether it is one pick among several functions of which only the newest matters: it
    /// replaces a waiting [`Mode::Latest`] one of them, whatever function that is on.
    pub pick: bool,
    /// What it has to do with whether sound comes out.
    pub sound: Sound,
    /// The caller's own.
    pub item: T,
}

/// What the writer does after a change of the slots.
pub enum Action<T, R> {
    /// Send this write, on this function, now.
    Send(FunctionId, T),
    /// Tell this write's waiter a newer write took its place.
    Supersede(T),
    /// Start this recall now.
    Start(R),
    /// Tell this recall's waiter a later one took its place before it started.
    Replace(R),
}

/// The writes and the recalls of one device.
pub struct Slots<T, R> {
    /// The functions with a write in flight, each with whether a recall holds it.
    flying: BTreeMap<FunctionId, bool>,
    /// The writes waiting, oldest first: each behind the one in flight on its function, or
    /// behind an older write that waits.
    queue: VecDeque<(FunctionId, Queued<T>)>,
    /// The writes a recall holds, in the order their functions first arrived, each
    /// with whether it arrived before the recall now waiting.
    held: Vec<(FunctionId, Queued<T>, bool)>,
    /// Whether a recall is running.
    running: bool,
    /// The functions whose echo is awaited after their write was answered: a write that is no
    /// barrier does not wait for it, and neither does the next write on the function. A barrier
    /// write waits for the ones it names, and a recall waiting to start ([`Slots::pick`]), a
    /// preset or a built-in setting, for any.
    echoing: BTreeSet<FunctionId>,
    /// The recall waiting to start: behind the one running, or behind a held write in
    /// flight or waiting.
    waiting: Option<R>,
}

impl<T, R> Default for Slots<T, R> {
    fn default() -> Self {
        Slots {
            flying: BTreeMap::new(),
            queue: VecDeque::new(),
            held: Vec::new(),
            running: false,
            echoing: BTreeSet::new(),
            waiting: None,
        }
    }
}

impl<T, R> Slots<T, R> {
    /// A write for function `id` has arrived. A write a recall holds is held while a recall runs
    /// or waits; any other write goes now when nothing is in flight on its function and no older
    /// write waits, and otherwise waits its turn as its mode says.
    pub fn submit(&mut self, id: FunctionId, queued: Queued<T>) -> Vec<Action<T, R>> {
        if queued.held && self.recall_pending() {
            return self.hold(id, queued);
        }
        let mut actions = self.wait(id, queued);
        actions.extend(self.pump());
        actions
    }

    /// The write in flight on `id` has been answered: the waiting writes that can go now do,
    /// oldest first, and a recall waiting for them starts once the writes held before it have
    /// gone and no held write is in flight or waiting.
    pub fn answered(&mut self, id: FunctionId) -> Vec<Action<T, R>> {
        self.flying.remove(&id);
        let mut actions = self.pump();
        actions.extend(self.settle());
        actions
    }

    /// The write on `id` was answered before its echo, which is awaited: a barrier write that
    /// waits for `id` goes out only after [`Slots::echo_in`], and so does a recall waiting to start.
    pub fn await_echo(&mut self, id: FunctionId) {
        self.echoing.insert(id);
    }

    /// The echo awaited on `id` has come or is no longer waited for: whatever waited for it can
    /// go now.
    pub fn echo_in(&mut self, id: FunctionId) -> Vec<Action<T, R>> {
        self.echoing.remove(&id);
        let mut actions = self.pump();
        actions.extend(self.settle());
        actions
    }

    /// A recall has been asked for. The held [`Mode::Latest`] writes it rewrites go —
    /// every one but those `keeps` says it leaves alone — and it starts now, or waits behind the
    /// recall running or a held write in flight or waiting, in place of any recall
    /// waiting; the writes held then are older than it and go out before it.
    pub fn pick(&mut self, recall: R, keeps: impl Fn(FunctionId) -> bool) -> Vec<Action<T, R>> {
        let mut actions = Vec::new();
        for (id, queued, older) in std::mem::take(&mut self.held) {
            match queued.mode == Mode::Latest && !keeps(id) {
                true => actions.push(Action::Supersede(queued.item)),
                false => self.held.push((id, queued, older)),
            }
        }
        if self.running || self.held_pending() {
            for (_, _, older) in &mut self.held {
                *older = true;
            }
            if let Some(replaced) = self.waiting.replace(recall) {
                actions.push(Action::Replace(replaced));
            }
        } else {
            self.running = true;
            actions.push(Action::Start(recall));
        }
        actions
    }

    /// The recall running is done. With one waiting, the writes held from before it go out first,
    /// in the order their functions first arrived, and it starts once no held write is in
    /// flight or waiting, holding the writes held since; with none, every held write goes, in
    /// that order.
    pub fn recall_done(&mut self) -> Vec<Action<T, R>> {
        self.running = false;
        if self.waiting.is_some() {
            return self.settle();
        }
        let mut actions = Vec::new();
        for (id, queued, _) in std::mem::take(&mut self.held) {
            actions.extend(self.wait(id, queued));
            actions.extend(self.pump());
        }
        actions
    }

    /// With no recall running and one waiting: send the writes held from before it, and start it
    /// once no held write is in flight or waiting.
    fn settle(&mut self) -> Vec<Action<T, R>> {
        let mut actions = Vec::new();
        if self.running || self.waiting.is_none() {
            return actions;
        }
        for (id, queued, older) in std::mem::take(&mut self.held) {
            match older {
                true => {
                    actions.extend(self.wait(id, queued));
                    actions.extend(self.pump());
                }
                false => self.held.push((id, queued, false)),
            }
        }
        if !self.held_pending()
            && let Some(recall) = self.waiting.take()
        {
            self.running = true;
            actions.push(Action::Start(recall));
        }
        actions
    }

    /// Every write and recall still waiting, taken out, for a writer that stops to answer.
    pub fn drain(&mut self) -> (Vec<T>, Vec<R>) {
        let mut writes: Vec<T> = self
            .queue
            .drain(..)
            .map(|(_, queued)| queued.item)
            .collect();
        writes.extend(self.held.drain(..).map(|(_, queued, _)| queued.item));
        (writes, self.waiting.take().into_iter().collect())
    }

    /// Whether a write is in flight on `id`.
    pub fn flies(&self, id: FunctionId) -> bool {
        self.flying.contains_key(&id)
    }

    /// Whether a write is in flight on `id` or waiting for it.
    pub fn pending(&self, id: FunctionId) -> bool {
        self.flies(id) || self.queue.iter().any(|(waiting, _)| *waiting == id)
    }

    /// Whether a recall holds a write for function `id`.
    pub fn holds(&self, id: FunctionId) -> bool {
        self.held.iter().any(|(held, _, _)| *held == id)
    }

    /// The writes waiting for function `id`, oldest first.
    pub fn waiting_for(&self, id: FunctionId) -> impl Iterator<Item = &T> {
        self.queue
            .iter()
            .filter(move |(waiting, _)| *waiting == id)
            .map(|(_, queued)| &queued.item)
    }

    /// The write that waits last for function `id`, and how it waits.
    pub fn last_for(&self, id: FunctionId) -> Option<(&T, Mode)> {
        let last = self.queue.iter().rfind(|(waiting, _)| *waiting == id);
        last.map(|(_, queued)| (&queued.item, queued.mode))
    }

    /// The writes waiting for function `id` that nothing takes the place of ([`Mode::Ordered`]), oldest
    /// first.
    pub fn ordered_for(&self, id: FunctionId) -> impl Iterator<Item = &T> {
        self.queue
            .iter()
            .filter(move |(to, queued)| *to == id && queued.mode == Mode::Ordered)
            .map(|(_, queued)| &queued.item)
    }

    /// A power-off is asked for: take out the writes to function `id` that are not to go out before it,
    /// oldest first. `waits` says of each that waits, oldest first, whether it turns the volume down now,
    /// and whether it is written as the level it asks for, whatever goes out before it. The last that
    /// does both takes the place of all before it. Any other lowering goes out behind the ones it may
    /// count from, and a raise never does. The last lowering before an unmute, or before another write
    /// that decides whether sound comes out, stays as well, since that one would let the volume through
    /// as it is.
    pub fn keep_lowerings(&mut self, id: FunctionId, waits: &[(bool, bool)]) -> Vec<T> {
        let mut taken = VecDeque::new();
        let mut waits = waits.iter().rev();
        // How far from the end of the line the lowering is that takes the place of those before it.
        let mut last = None;
        for (to, mut queued) in std::mem::take(&mut self.queue).into_iter().rev() {
            if to == id {
                let (lowers, names) = waits.next().copied().unwrap_or_default();
                let lowers = lowers || queued.sound.lowers();
                let stays = queued.mode == Mode::Ordered || queued.sound == Sound::LowersLast;
                if let Some(back) = last.filter(|_| lowers && stays) {
                    let at = self.queue.len() - back;
                    self.queue[at].1.sound = Sound::LowersLast;
                }
                if last.is_some() || !lowers {
                    taken.push_front(queued.item);
                    continue;
                }
                if !queued.sound.lowers() {
                    queued.sound = Sound::Lowers;
                }
                last = names.then_some(self.queue.len() + 1);
            } else if !matches!(queued.sound, Sound::Apart | Sound::Passed) {
                last = None;
            }
            self.queue.push_front((to, queued));
        }
        taken.into()
    }

    /// The writes to function `id` that a power-off went ahead of, oldest first, taken out.
    pub fn take_passed(&mut self, id: FunctionId) -> Vec<T> {
        let passed = |(to, queued): &(_, Queued<T>)| *to == id && queued.sound == Sound::Passed;
        let (passed, stays): (VecDeque<_>, _) = std::mem::take(&mut self.queue)
            .into_iter()
            .partition(passed);
        self.queue = stays;
        passed.into_iter().map(|(_, queued)| queued.item).collect()
    }

    /// Whether a write that switches the device on waits.
    pub fn switches_on(&self) -> bool {
        let mut waiting = self.queue.iter().map(|(_, queued)| queued.sound);
        waiting.any(|sound| sound == Sound::SwitchesOn)
    }

    /// The functions with a write in flight.
    #[cfg(test)]
    pub fn flying(&self) -> Vec<FunctionId> {
        self.flying.keys().copied().collect()
    }

    /// How many writes a recall holds.
    #[cfg(test)]
    pub fn held(&self) -> usize {
        self.held.len()
    }

    /// Whether a recall is running.
    #[cfg(test)]
    pub fn running(&self) -> bool {
        self.running
    }

    /// The recall waiting to start.
    #[cfg(test)]
    pub fn waiting(&self) -> Option<&R> {
        self.waiting.as_ref()
    }

    /// Whether a recall runs or waits to start.
    pub fn busy(&self) -> bool {
        self.recall_pending()
    }

    fn recall_pending(&self) -> bool {
        self.running || self.waiting.is_some()
    }

    /// Whether a held write is in flight or waiting, or the echo of one answered is awaited.
    fn held_pending(&self) -> bool {
        self.flying.values().any(|held| *held)
            || !self.echoing.is_empty()
            || self.queue.iter().any(|(_, queued)| queued.held)
    }

    /// Hold a write behind a recall. A pick replaces every held [`Mode::Latest`] pick, whatever
    /// function that is on, and goes to the back. Another [`Mode::Latest`] one takes the place of the
    /// one held last for its function when that is [`Mode::Latest`] too, keeping its place in
    /// the order; a [`Mode::Ordered`] one drops the [`Mode::Latest`] ones held for its function
    /// before it.
    fn hold(&mut self, id: FunctionId, queued: Queued<T>) -> Vec<Action<T, R>> {
        let mut actions = Vec::new();
        match queued.mode {
            Mode::Latest if queued.pick => {
                // The newest goes to the back, behind whatever was asked before it.
                for (held, waiting, older) in std::mem::take(&mut self.held) {
                    match waiting.pick && waiting.mode == Mode::Latest {
                        true => actions.push(Action::Supersede(waiting.item)),
                        false => self.held.push((held, waiting, older)),
                    }
                }
            }
            Mode::Latest => {
                if let Some(slot) = self.held.iter_mut().rev().find(|(held, _, _)| *held == id)
                    && slot.1.mode == Mode::Latest
                {
                    slot.2 = false;
                    let replaced = std::mem::replace(&mut slot.1, queued);
                    return vec![Action::Supersede(replaced.item)];
                }
            }
            Mode::Ordered => {
                for (held, waiting, older) in std::mem::take(&mut self.held) {
                    match held == id && waiting.mode == Mode::Latest {
                        true => actions.push(Action::Supersede(waiting.item)),
                        false => self.held.push((held, waiting, older)),
                    }
                }
            }
        }
        self.held.push((id, queued, false));
        actions
    }

    /// Whether a write that has to do with sound as `sound` says may stand at `at` in the line, in
    /// front of what was asked for since the write there: not in front of a power-on, but for a
    /// lowering with the power-off still between the two, which it goes out before; and not in front
    /// of a lowering where it may let sound through.
    fn stands_at(&self, at: usize, sound: Sound) -> bool {
        let mut since = self.queue.iter().skip(at + 1).map(|(_, on)| on.sound);
        match sound {
            Sound::Decides | Sound::SwitchesOn => !since.any(Sound::lowers),
            Sound::Lowers => {
                let switch = |on: &Sound| matches!(on, Sound::SwitchesOff | Sound::SwitchesOn);
                since.find(switch) != Some(Sound::SwitchesOn)
            }
            _ => !since.any(|on| on == Sound::SwitchesOn),
        }
    }

    /// Put a write in the line of waiting writes, as its mode says. A mute takes the place of every
    /// unmute that waits: none lets sound through after it was asked for.
    fn wait(&mut self, id: FunctionId, mut queued: Queued<T>) -> Vec<Action<T, R>> {
        let mut actions = Vec::new();
        if queued.sound == Sound::Mutes {
            for (waiting, write) in std::mem::take(&mut self.queue) {
                match waiting == id && write.sound == Sound::Decides {
                    true => actions.push(Action::Supersede(write.item)),
                    false => self.queue.push_back((waiting, write)),
                }
            }
        }
        match queued.mode {
            Mode::Latest if queued.pick => {
                // The newest goes to the back, behind whatever was asked before it.
                for (waiting, write) in std::mem::take(&mut self.queue) {
                    match write.pick && write.mode == Mode::Latest {
                        true => actions.push(Action::Supersede(write.item)),
                        false => self.queue.push_back((waiting, write)),
                    }
                }
            }
            Mode::Latest => {
                let last = self.queue.iter().rposition(|(waiting, _)| *waiting == id);
                if let Some(at) = last.filter(|at| self.queue[*at].1.mode == Mode::Latest) {
                    let stays = self.queue[at].1.sound == Sound::LowersLast;
                    let lowers = queued.sound == Sound::Lowers;
                    if self.stands_at(at, queued.sound) && (lowers || !stays) {
                        if stays {
                            queued.sound = Sound::LowersLast;
                        }
                        let replaced = std::mem::replace(&mut self.queue[at].1, queued);
                        actions.push(Action::Supersede(replaced.item));
                        return actions;
                    }
                    let replaced = (!stays).then(|| self.queue.remove(at)).flatten();
                    actions.extend(replaced.map(|(_, on)| Action::Supersede(on.item)));
                }
            }
            Mode::Ordered => {
                for (waiting, write) in std::mem::take(&mut self.queue) {
                    let stays = write.sound == Sound::LowersLast;
                    match waiting == id && write.mode == Mode::Latest && !stays {
                        true => actions.push(Action::Supersede(write.item)),
                        false => self.queue.push_back((waiting, write)),
                    }
                }
            }
        }
        self.queue.push_back((id, queued));
        actions
    }

    /// Send the writes at the front of the line that can go, and stop at the first that cannot, so
    /// none is overtaken but as [`Sound`] says.
    fn pump(&mut self) -> Vec<Action<T, R>> {
        let mut actions = Vec::new();
        while let Some(at) = self.ahead().or_else(|| self.goes(0).then_some(0))
            && let Some((id, queued)) = self.queue.remove(at)
        {
            if queued.sound == Sound::SwitchesOff {
                for (_, passed) in self.queue.iter_mut().take(at) {
                    passed.sound = Sound::Passed;
                }
            }
            self.flying.insert(id, queued.held);
            actions.push(Action::Send(id, queued.item));
        }
        actions
    }

    /// Where in the line the write is that goes ahead of the others now, as [`Sound`] says: a mute,
    /// a power-off or a power-on, or what is to go out before it, the older writes to the same
    /// function first. One whose function has a write in flight stays in its place, so it holds back
    /// nothing asked before it.
    fn ahead(&self) -> Option<usize> {
        let (mut lowering, mut since) = (None, None);
        for (at, (id, queued)) in self.queue.iter().enumerate() {
            let first = || self.queue.iter().position(|(other, _)| other == id);
            let ahead = match queued.sound {
                Sound::Passed => continue,
                Sound::Apart => {
                    since = since.or_else(first);
                    continue;
                }
                Sound::Lowers | Sound::LowersLast => {
                    since = since.or_else(first);
                    lowering = lowering.or_else(first);
                    continue;
                }
                Sound::Decides => return None,
                Sound::Mutes => at,
                Sound::SwitchesOff => lowering.unwrap_or(at),
                Sound::SwitchesOn => since.unwrap_or(at),
            };
            return self.goes(ahead).then_some(ahead);
        }
        None
    }

    /// Whether the write at `at` in the line can go: its function has nothing in flight, and for a
    /// barrier write no held write is in flight and no echo it waits for is awaited.
    fn goes(&self, at: usize) -> bool {
        self.queue.get(at).is_some_and(|(id, queued)| {
            let held = || self.flying.values().any(|held| *held);
            let awaited = || queued.echoes.iter().any(|echo| self.echoing.contains(echo));
            !self.flying.contains_key(id) && !(queued.barrier && (held() || awaited()))
        })
    }
}

#[cfg(test)]
mod tests;
