// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The step last handed to the device for a level, while the device has not read it back. An echo
//! may be lost, and the level still reads what it did before the write then: the device may stand
//! at the step for as long as it says nothing else.

use tokio::time::Instant;

use super::{ASKED_LIFETIME, ECHO_WAIT};

/// How many steps handed over before the last are remembered: a slider writes many in a row.
const EARLIER: usize = 16;

/// The step last handed over for a level.
#[derive(Debug, Clone)]
pub(crate) struct Handed {
    /// The raw step.
    pub raw: i64,
    /// Whether a relative step worked it out.
    pub chain: bool,
    /// When the feed had last heard the level as this was last looked at.
    pub stamp: Option<u64>,
    /// The link it was handed over on, by its number.
    link: u64,
    /// When it was handed over.
    at: Instant,
    /// What the level read as it was handed over.
    pub was: Option<i64>,
    /// Whether the device has reported a step of the level since that is neither what it read then
    /// nor one handed over: another hand moved it.
    pub strange: bool,
    /// Whether the device has reported another step of the level since, that is news.
    reported: bool,
    /// Whether the device has reported the level since, too soon to say that it is not at the step,
    /// and is not asked where it is yet.
    unsettled: bool,
    /// The steps handed over before it and not read back either, whose echoes may still come.
    earlier: Vec<i64>,
}

impl Handed {
    /// The step `raw`, handed over just now on the link `link` after `before`.
    pub fn after(before: Option<&Handed>, raw: i64, chain: bool, link: u64) -> Handed {
        let mut earlier = Vec::new();
        if let Some(before) = before.filter(|before| before.counts()) {
            earlier.clone_from(&before.earlier);
            earlier.push(before.raw);
            earlier.drain(..earlier.len().saturating_sub(EARLIER));
        }
        Handed {
            raw,
            chain,
            stamp: before.and_then(|before| before.stamp),
            link,
            at: Instant::now(),
            was: None,
            strange: false,
            reported: false,
            unsettled: false,
            earlier,
        }
    }

    /// The device reported the level at `raw`: whether that is this step, read back. It is not while
    /// a step before this one to that same level still waits for its echo: the report is that one's.
    /// Any other is news of where the level stands, unless it may be from before this step went out.
    pub fn heard(&mut self, raw: i64) -> bool {
        self.unsettled = true;
        if let Some(echo) = self.earlier.iter().position(|step| *step == raw) {
            self.earlier.drain(..=echo);
            return false;
        }
        self.strange |= raw != self.raw && Some(raw) != self.was;
        self.reported |= self.at.elapsed() >= ECHO_WAIT;
        raw == self.raw
    }

    /// Whether the level may be there, or on its way there: for [`ASKED_LIFETIME`], and then until
    /// the device has said where it is.
    pub fn counts(&self) -> bool {
        self.at.elapsed() < ASKED_LIFETIME || !self.reported
    }

    /// Whether it was handed over on another link than `link`: what the device says on this one is
    /// where the level stands, and no echo of the step can come.
    pub fn left_behind(&self, link: u64) -> bool {
        self.link != link
    }

    /// When the device is to be asked where the level is: its echo is lost by then, though the
    /// device has reported the level since.
    pub fn ask_due(&self) -> Option<Instant> {
        (self.unsettled && !self.reported).then(|| self.at + ASKED_LIFETIME)
    }

    /// The device is asked where the level is, if that is due.
    pub fn note_asked(&mut self) {
        self.unsettled &= self.ask_due().is_none_or(|due| Instant::now() < due);
    }

    /// The step before this one, which was not written: that one is the last on its way again.
    pub fn taken_back(mut self) -> Option<Handed> {
        self.raw = self.earlier.pop()?;
        self.chain = false;
        Some(self)
    }

    /// Whether it was handed over so long ago that its echo is lost, and the device has not said
    /// where the level is.
    pub fn lost(&self) -> bool {
        self.counts() && self.at.elapsed() >= ASKED_LIFETIME
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The echoes of a level moved to and fro come in the order of its steps: only the last one is
    /// the last step's own, whatever the ones before it read, and none is another hand's.
    #[test]
    fn each_echo_is_the_first_step_that_waits_for_it() {
        for steps in [&[5, 0, 2, 0][..], &[0, 2, 0, 3, 0], &[7]] {
            let mut on = None;
            for step in steps {
                on = Some(Handed::after(on.as_ref(), *step, false, 1));
            }
            let mut on = on.expect("a step");
            let last = steps.len() - 1;
            for (at, step) in steps.iter().enumerate() {
                assert_eq!(on.heard(*step), at == last, "{steps:?} at {at}");
                assert!(!on.strange, "{steps:?} at {at}");
            }
            on.heard(90);
            assert!(on.strange, "{steps:?}");
        }
    }
}
