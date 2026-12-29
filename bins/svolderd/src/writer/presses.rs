// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What presses of a button come to together, each one step up or down of a level
//! ([`Writer::step`](super::Writer::step)): the ones that wait in the line go out as one write.
//!
//! A press up at the top goes nowhere, so a press down after it is still a step down, and the other
//! way round at the bottom of the range: presses are not simply taken from each other.

use svolder_ble::Turn;

/// Steps of one, made one after the other.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Steps {
    /// The steps up less the steps down.
    by: i64,
    /// The lowest they can end, from wherever they start.
    least: i64,
    /// The highest they can end.
    most: i64,
}

impl Steps {
    /// No step yet on a level that runs over `range`.
    fn none((lo, hi): (i64, i64)) -> Steps {
        Steps {
            by: 0,
            least: lo,
            most: hi,
        }
    }

    /// One more step up, to `top` at most.
    fn up(&mut self, top: i64) {
        self.by += 1;
        self.least = (self.least + 1).min(top);
        self.most = (self.most + 1).min(top);
    }

    /// Hold the steps made so far to `top`.
    fn hold(&mut self, top: i64) {
        self.least = self.least.min(top);
        self.most = self.most.min(top);
    }

    /// One more step down, to `bottom` at most.
    fn down(&mut self, bottom: i64) {
        self.by -= 1;
        self.least = (self.least - 1).max(bottom);
        self.most = (self.most - 1).max(bottom);
    }

    /// Where the steps end from `level`.
    fn from(&self, level: i64) -> i64 {
        level.saturating_add(self.by).max(self.least).min(self.most)
    }

    /// These steps and then `next`.
    fn then(self, next: Steps) -> Steps {
        Steps {
            by: self.by + next.by,
            least: next.from(self.least),
            most: next.from(self.most),
        }
    }
}

/// Presses in the order they were made, and between them how high the level may be at most.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Presses {
    /// The range of the level.
    range: (i64, i64),
    /// Every press.
    all: Steps,
    /// The presses from the first one down on, which ends a climb where the level is: the ones up
    /// before it went on top of the climb's target.
    after: Option<Steps>,
    /// The highest a press up may go: the cap of the front end, or the top of the range.
    top: i64,
    /// The highest the level may be before the first press down ([`Presses::at_most`]).
    held: i64,
    /// The lowest level it was held to, once it was ([`Presses::at_most`]).
    limit: Option<i64>,
    /// The steps down that no press up took back.
    down: i64,
    /// How many presses there are.
    count: usize,
}

impl Presses {
    /// No press yet on a level that runs over `range`.
    pub fn none(range: (i64, i64)) -> Presses {
        Presses {
            range,
            all: Steps::none(range),
            after: None,
            top: range.1,
            held: range.1,
            limit: None,
            down: 0,
            count: 0,
        }
    }

    /// Add a press, up or down, after the others, which go no higher than `top` either.
    pub fn add(&mut self, up: bool, top: i64) {
        let (lo, hi) = self.range;
        self.top = top.clamp(lo, hi);
        self.count += 1;
        match up {
            true => {
                self.all.up(self.top);
                match &mut self.after {
                    Some(after) => after.up(self.top),
                    None if self.held < hi => {
                        self.held = (self.held + 1).min(self.top).max(self.held);
                    }
                    None => {}
                }
                self.down = (self.down - 1).max(0);
            }
            false => {
                self.all.hold(self.top);
                self.all.down(lo);
                let first = Steps::none((lo, self.held));
                self.after.get_or_insert(first).down(lo);
                self.down += 1;
            }
        }
    }

    /// Presses of `by` steps in all, up or down, those up to `top` at most.
    pub fn of(range: (i64, i64), by: i64, top: i64) -> Presses {
        let mut presses = Presses::none(range);
        for _ in 0..by.abs().min(range.1 - range.0) {
            presses.add(by > 0, top);
        }
        presses
    }

    /// After the presses made so far the level is no higher than `raw`: one that is lower stays.
    pub fn at_most(&mut self, raw: i64) {
        let raw = raw.clamp(self.range.0, self.range.1);
        self.all.hold(raw);
        self.limit = Some(self.limit.map_or(raw, |limit| limit.min(raw)));
        match &mut self.after {
            Some(after) => after.hold(raw),
            None => self.held = self.held.min(raw),
        }
    }

    /// The steps up among them count no more, wherever the level is: what is left goes down only. `false`
    /// where they do not go down, with a climb to `climb` or without one, and nothing is left.
    fn only_down(&mut self, climb: Option<i64>) -> bool {
        let lo = self.range.0;
        self.all.least = lo;
        let by = match &mut self.after {
            Some(after) => {
                after.least = lo;
                climb.map_or(self.all.by, |_| after.by)
            }
            None => self.all.by,
        };
        by < 0
    }

    /// Add `next`, presses made after these. For a level that a climb is on or that is above the cap
    /// the sum may end lower than one by one, by what `next` held it to before a press up.
    pub fn then(&mut self, next: Presses) {
        if self.after.is_none() {
            self.held = self.held.min(next.held);
        }
        self.after = match (self.after, next.after) {
            (Some(after), _) => Some(after.then(next.all)),
            (None, Some(first)) => {
                let held = Steps::none((self.range.0, self.held));
                Some(held.then(first))
            }
            (None, None) => None,
        };
        self.all = self.all.then(next.all);
        self.top = next.top;
        self.limit = self.limit.into_iter().chain(next.limit).min();
        self.down = (self.down - next.all.by).max(next.down);
        self.count += next.count;
    }

    /// Whether one of them is down.
    pub fn go_down(&self) -> bool {
        self.after.is_some()
    }

    /// How many presses there are.
    pub fn count(&self) -> usize {
        self.count
    }

    /// Whether a front end's cap is below the top of the range.
    pub fn capped(&self) -> bool {
        self.top < self.range.1
    }

    /// The lowest level the presses were held to between them ([`Presses::at_most`]), where they were.
    pub fn limit(&self) -> Option<i64> {
        self.limit
    }

    /// How many steps down the presses go where nothing says how loud the level is: a press up is no
    /// step at all then.
    pub fn unread(&self) -> i64 {
        self.down
    }

    /// Where the presses take the level from `level`, with a climb to `climb` on it. From above the
    /// top a press up stays where it is, and a press down lands no higher than the top.
    pub fn from(&self, level: i64, climb: Option<i64>) -> i64 {
        match self.after {
            None => {
                let start = climb.map_or(level, |target| target.max(level));
                self.all.from(start).max(start.min(self.held))
            }
            Some(after) if climb.is_some() || level > self.top => after.from(level).min(self.top),
            Some(_) => self.all.from(level),
        }
    }

    /// How far the presses themselves take the level from `level`, up or down, with a climb to
    /// `climb` on it: without what is left of the climb, and without what holds them to a level.
    pub fn moves(&self, level: i64, climb: Option<i64>) -> i64 {
        match (self.limit, self.after) {
            (None, _) => self.from(level, climb).min(self.from(level, None)) - level,
            (Some(_), Some(after)) if climb.is_some() || level > self.top => after.by,
            (Some(_), _) => self.all.by,
        }
    }
}

/// Presses of one front end's button, with what they go from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Sum {
    /// The level the same front end asked for before them, which waited with them: it stays first.
    pub level: Option<i64>,
    /// Whether that level was a lowering: the presses go from where the volume is as they go out where
    /// that is lower by then.
    pub lowers: bool,
    /// Where the climb was heading that was on as the first of them came.
    pub climb: Option<i64>,
    /// Where the level was heading as the first of them came.
    pub from: i64,
    /// The presses.
    pub presses: Presses,
    /// Whether it is one of the gestures' sums, which go on from every write on its way, one sent
    /// without waiting for its echo as well.
    pub everyone: bool,
    /// The last thing known as the level was named, or else the hand that was known last as the climb or
    /// `from` was looked at ([`Task::turned`](super::Task::turned)). Once another hand has moved the volume
    /// since then, that is where it goes from.
    pub known: Option<Turn>,
    /// Whether `from` is what is owed of the volume before them ([`Owed`](super::owed::Owed)): while that
    /// is, they come to no more than they do from there.
    pub owed: bool,
    /// Whether the level is what a stop left, or a touch down of presses ([`Sum::named`]).
    pub left: bool,
}

impl Sum {
    /// No press yet on a level over `range` that is heading for `from`.
    pub fn none(range: (i64, i64), from: i64) -> Sum {
        Sum {
            level: None,
            lowers: false,
            climb: None,
            from,
            presses: Presses::none(range),
            everyone: false,
            known: None,
            owed: false,
            left: false,
        }
    }

    /// The level `raw`, over `range`, for gestures, with what was `known` then.
    pub fn at(range: (i64, i64), raw: i64, known: Option<Turn>) -> Sum {
        Sum {
            level: Some(raw),
            everyone: true,
            known,
            ..Sum::none(range, raw)
        }
    }

    /// The level `raw`, over `range`, as the most there is, for gestures.
    pub fn at_most(range: (i64, i64), raw: i64) -> Sum {
        Sum {
            lowers: true,
            ..Sum::at(range, raw, None)
        }
    }

    /// Whether they are presses alone, held to a level between them or not.
    pub fn alone(&self) -> bool {
        self.level.is_none() && self.presses.count > 0
    }

    /// Whether there are presses that count from where the volume is as they go out: those alone, and those
    /// after a lowering.
    pub fn counts(&self) -> bool {
        self.presses.count > 0 && (self.level.is_none() || self.lowers)
    }

    /// Whether a gesture named a level before the presses, and they come to less than `raw` from there.
    pub fn ends_below(&self, raw: i64) -> bool {
        self.level.is_some() && self.comes_to() < raw
    }

    /// The presses alone, from the volume at `from`: what came before them is over.
    pub fn after(&self, from: i64) -> Sum {
        Sum {
            level: None,
            lowers: false,
            climb: None,
            from,
            owed: false,
            ..*self
        }
    }

    /// What is left once a hand has turned the volume down, or stopped it, after these presses: none up counts
    /// from another level any more. Those that go down stay as they are. The others are the level that they
    /// come to, `most` at most: a lowering for a volume that `lands` there or above, and otherwise a raise,
    /// which is over once another hand has moved the volume ([`Task::raise_over`](super::Task::raise_over)).
    pub fn named(mut self, most: i64, lands: Option<i64>) -> Sum {
        let ends = self.comes_to().min(most);
        if self.presses.count == 0 || self.presses.only_down(self.climb) {
            return self;
        }
        Sum {
            level: Some(ends),
            lowers: self.lowers || lands >= Some(ends),
            climb: None,
            from: ends,
            presses: Presses::none(self.presses.range),
            owed: false,
            left: true,
            ..self
        }
    }

    /// The level they come to, as far as is known before they go out.
    pub fn comes_to(&self) -> i64 {
        match self.level {
            Some(level) => self.presses.from(level, None),
            None => self.presses.from(self.from, self.climb),
        }
    }
}

#[cfg(test)]
mod tests;
