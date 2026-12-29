// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What lowerings asked for one after the other leave of a volume whose level is not known: a level
//! it is not to be above, and steps down from there. Wherever the device turns out to stand, they
//! never raise it.

use super::presses::Presses;

/// Lowerings, in the order they were made.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Below {
    /// The range of the level.
    range: (i64, i64),
    /// The steps and the levels between them.
    presses: Presses,
    /// The highest the volume may be after them, wherever it stands: `None` for steps alone.
    most: Option<i64>,
    /// The drag whose last step is the last of them, and what there was before that drag.
    drag: Option<(u64, Presses, Option<i64>)>,
}

impl Below {
    /// Nothing asked for yet of a level that runs over `range`.
    pub fn none(range: (i64, i64)) -> Below {
        Below {
            range,
            presses: Presses::none(range),
            most: None,
            drag: None,
        }
    }

    /// The range of the level.
    pub fn range(&self) -> (i64, i64) {
        self.range
    }

    /// The level is no higher than `raw` from here on.
    pub fn at_most(&mut self, raw: i64) {
        self.presses.at_most(raw);
        self.most = Some(self.most.map_or(raw, |most| most.min(raw)));
        self.drag = None;
    }

    /// The drag `number` moves to `raw`: its step takes the place of the one before it.
    pub fn pull(&mut self, number: u64, raw: i64) {
        let before = match self.drag {
            Some((on, presses, most)) if on == number => {
                (self.presses, self.most) = (presses, most);
                (presses, most)
            }
            _ => (self.presses, self.most),
        };
        self.at_most(raw);
        self.drag = Some((number, before.0, before.1));
    }

    /// One more press. One up only takes a press down back that was made before it: with none it is
    /// not taken, and the answer is `false`.
    pub fn press(&mut self, up: bool) -> bool {
        let (lo, hi) = self.range;
        if up && self.steps_down() == 0 {
            return false;
        }
        self.presses.add(up, hi);
        let by = if up { 1 } else { -1 };
        self.most = self.most.map(|most| (most + by).clamp(lo, hi));
        self.drag = None;
        true
    }

    /// Add `presses`, made after these, as [`Below::press`] does: whether any of them counts.
    pub fn then_presses(&mut self, presses: Presses) -> bool {
        if let Some(limit) = presses.limit() {
            self.at_most(limit);
        }
        let mut sum = self.presses;
        sum.then(presses);
        let more = sum.unread() - self.steps_down();
        for _ in 0..more.abs() {
            self.press(more < 0);
        }
        more != 0 || presses.limit().is_some()
    }

    /// The steps, and the levels between them.
    pub fn presses(&self) -> Presses {
        self.presses
    }

    /// The steps down that no press up took back.
    pub fn steps_down(&self) -> i64 {
        self.presses.unread()
    }

    /// The highest the volume may be after them, where nothing says where it stands: `None` for steps
    /// alone.
    pub fn most(&self) -> Option<i64> {
        self.most
    }

    /// Whether one of them names a level below `level`, so that they lower a volume from there to the same as
    /// from any level above. Otherwise they are steps down from wherever it is.
    pub fn names_below(&self, level: i64) -> bool {
        let below = |most: i64| most < level && self.from(level - 1) == most;
        self.most.is_some_and(below)
    }

    /// Where they leave a volume at `level`.
    pub fn from(&self, level: i64) -> i64 {
        self.presses.from(level, None).min(level)
    }
}

#[cfg(test)]
mod tests;
