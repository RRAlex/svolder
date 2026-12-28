// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What presses of a button come to together, each one step up or down of a level
//! ([`Writer::step`](super::Writer::step)): the ones that wait in the line go out as one write.
//!
//! A press up at the top goes nowhere, so a press down after it is still a step down, and the other
//! way round at the bottom of the range: presses are not simply taken from each other.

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
}

/// Presses in the order they were made.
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
                if let Some(after) = &mut self.after {
                    after.up(self.top);
                }
                self.down = (self.down - 1).max(0);
            }
            false => {
                self.all.hold(self.top);
                self.all.down(lo);
                self.after.get_or_insert(Steps::none(self.range)).down(lo);
                self.down += 1;
            }
        }
    }

    /// How many presses there are.
    pub fn count(&self) -> usize {
        self.count
    }

    /// Whether a front end's cap is below the top of the range.
    pub fn capped(&self) -> bool {
        self.top < self.range.1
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
                self.all.from(start).max(start)
            }
            Some(after) if climb.is_some() || level > self.top => after.from(level).min(self.top),
            Some(_) => self.all.from(level),
        }
    }

    /// How far the presses themselves take the level from `level`, up or down, with a climb to
    /// `climb` on it: without what is left of the climb.
    pub fn moves(&self, level: i64, climb: Option<i64>) -> i64 {
        self.from(level, climb).min(self.from(level, None)) - level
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
}

impl Sum {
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
