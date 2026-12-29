// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The step last handed to the device for a level, while the device has not read it back. An echo
//! may be lost, and the level still reads what it did before the write then: the device may stand
//! at the step for as long as it says nothing else.

use svolder_ble::{Turn, Word};
use tokio::time::Instant;

use super::{ASKED_LIFETIME, ECHO_WAIT, Task};
use svolder_proto::FunctionId;

/// How many steps handed over before the last are remembered: a slider writes many in a row.
const EARLIER: usize = 16;

/// The step last handed over for a level.
#[derive(Debug, Clone)]
pub(crate) struct Handed {
    /// The raw step.
    pub raw: i64,
    /// Whether a relative step worked it out.
    pub chain: bool,
    /// The device's last report of the level as this was last looked at.
    pub stamp: Option<Word>,
    /// The link it was handed over on, by its number.
    link: u64,
    /// When it was handed over.
    at: Instant,
    /// What the level read as it was handed over, or a step before it that was read back since.
    pub was: Option<i64>,
    /// Until when a report of that level is no news.
    known: Instant,
    /// What the feed said as it was handed over of the last step that was counted again
    /// ([`super::Feed::recounted`]): of another write, and no news of this one.
    pub recounted: Option<(i64, i64)>,
    /// Whether the device has reported a step of the level since that is neither what it read then
    /// nor one handed over: another hand moved it.
    pub strange: bool,
    /// When the device last reported what it read then once more: from before it had the step, or a hand's
    /// that turned the level back there.
    pub again: Option<Turn>,
    /// Whether the device has reported the level since, but for the echo of a step before it.
    spoken: bool,
    /// Whether the device has reported another step of the level since, that is news.
    reported: bool,
    /// Whether the device has reported the level since, too soon to say that it is not at the step,
    /// and is not asked where it is yet.
    unsettled: bool,
    /// The steps handed over before it and not read back either, whose echoes may still come, and when.
    earlier: Vec<(i64, Instant)>,
}

/// What a report of the level says of the step last handed over for it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Says {
    /// The level is there: its echo.
    Step,
    /// The echo of a step before it.
    Before,
    /// The level is where it was as the step was handed over ([`Handed::again`]).
    Again,
    /// The level is elsewhere: another hand moved it.
    Another,
}

impl Handed {
    /// The step `raw`, handed over just now on the link `link` after `before`.
    pub fn after(before: Option<&Handed>, raw: i64, chain: bool, link: u64) -> Handed {
        let mut earlier = Vec::new();
        if let Some(before) = before.filter(|before| before.counts()) {
            earlier.clone_from(&before.earlier);
            earlier.push((before.raw, before.at));
            earlier.drain(..earlier.len().saturating_sub(EARLIER));
        }
        let now = Instant::now();
        Handed {
            raw,
            chain,
            stamp: before.and_then(|before| before.stamp),
            link,
            at: now,
            was: None,
            known: now,
            recounted: None,
            strange: false,
            again: None,
            spoken: false,
            reported: false,
            unsettled: false,
            earlier,
        }
    }

    /// The device reported the level at `raw` with `word`: what that says of this step. It is the echo of
    /// a step before this one while that one to the same level still waits for its own. No echo comes
    /// [`ECHO_WAIT`] after its step, and a level that was left since is news: but for one that `walks`,
    /// which comes by the steps before it at any time.
    pub fn heard(&mut self, raw: i64, word: Word, walks: bool) -> Says {
        self.unsettled = true;
        let echo =
            |&(step, at): &(i64, Instant)| step == raw && (walks || word.since < at + ECHO_WAIT);
        if let Some(echo) = self.earlier.iter().position(echo) {
            self.earlier.drain(..=echo);
            self.was = Some(raw);
            self.known = word.since.max(self.known);
            return Says::Before;
        }
        self.spoken = true;
        self.reported |= word.at >= self.at + ECHO_WAIT;
        if raw == self.raw {
            return Says::Step;
        }
        if Some(raw) == self.was && (walks || word.since <= self.known) {
            self.again = Some(word.turn);
            return Says::Again;
        }
        self.strange = true;
        Says::Another
    }

    /// Whether the level may be there, or on its way there: for [`ASKED_LIFETIME`], and then until
    /// the device has said where it is.
    pub fn counts(&self) -> bool {
        self.at.elapsed() < ASKED_LIFETIME || !self.reported
    }

    /// Whether the device, on the link `link` that it was handed over on, has said nothing of the
    /// level since: it is where the level goes, whether its echo is lost or yet to come.
    pub fn unanswered(&self, link: u64) -> bool {
        self.counts() && !self.spoken && !self.left_behind(link)
    }

    /// Where the level may have stood as this was handed over, by what it read and by the steps before
    /// it, while the device has said nothing else of it since: a level that reads something else then
    /// was moved meanwhile. Empty where nothing says.
    pub fn over(&self) -> Vec<i64> {
        match self.was.is_some() && self.counts() && !self.spoken {
            true => self.before(),
            false => Vec::new(),
        }
    }

    /// Where the level may have stood as this was handed over ([`Handed::over`]), whatever the device
    /// has said since.
    pub fn before(&self) -> Vec<i64> {
        let earlier = self.earlier.iter().map(|(step, _)| *step);
        earlier.chain(self.was).collect()
    }

    /// Whether the device has said where the level is since the echo could no longer come: there, and
    /// not at this step.
    pub fn told(&self) -> bool {
        self.reported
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
        (self.raw, _) = self.earlier.pop()?;
        self.chain = false;
        Some(self)
    }

    /// Whether it was handed over so long ago that its echo is lost, and the device has not said
    /// where the level is.
    pub fn lost(&self) -> bool {
        self.counts() && self.at.elapsed() >= ASKED_LIFETIME
    }
}

/// Where a level is now, by each way to ask that. The device's word knows nothing of a write whose echo is
/// under way or lost: [`Task::stands`] alone says what such a write counts for.
#[derive(Debug, Clone, Copy)]
pub(super) struct Stands {
    /// Where the device says it is ([`Task::reading`]).
    pub reads: Option<i64>,
    /// Where it is once what was handed over has landed: that step while [`Task::awaits_echo`], and what
    /// the device has said since otherwise.
    pub lands: Option<i64>,
    /// The lowest it may be at: at the step handed over, or where the device says.
    pub lowest: Option<i64>,
    /// The same with the step last asked for: what a raise is judged from, so that a lowering whose echo
    /// was lost, or is still on its way, is never undone.
    pub base: Option<i64>,
    /// Where it is heading: the step last asked for while no reading has shown it, unless that is a
    /// glide's first step or a climb's step that waits in the line and will never be sent.
    pub heads: Option<i64>,
}

impl Task {
    /// Where the level `id` is now.
    pub(super) fn stands(&self, id: FunctionId) -> Stands {
        let reads = self.reading(id);
        let asked = self.fresh_asked(id);
        let sent = self.sent.get(&id).filter(|on| on.counts());
        let least =
            |of: Option<i64>, raw: Option<i64>| of.map(|of| raw.map_or(of, |raw| raw.min(of)));
        let lowest = least(reads, sent.map(|on| on.raw));
        let climbs = self.stepped.get(&id);
        Stands {
            reads,
            lands: match sent {
                Some(on) if self.awaits_echo(id, on) => Some(on.raw),
                Some(on) if on.told() => reads,
                _ => lowest,
            },
            lowest,
            base: least(lowest, asked),
            heads: asked
                .filter(|_| climbs.is_none_or(|epoch| *epoch == self.epoch))
                .or(reads),
        }
    }

    /// Whether the echo of `sent`, the step last handed over for the level `id`, may still come and the
    /// device has reported no other hand's level since, or it has said nothing of the level at all: what was
    /// asked holds then, whether the device took it or not. On one that takes its time not where its
    /// session goes on from another level and has written the step: one that waits there is written yet.
    fn awaits_echo(&self, id: FunctionId, sent: &Handed) -> bool {
        let feed = self.feed.borrow();
        let written = feed.headings.get(&id).is_some_and(|on| !on.waits);
        let doubted =
            written && feed.heads_to(id) == Some(sent.raw) && feed.level(id) != Some(sent.raw);
        let heard = feed.heard_at.get(&id).copied();
        !sent.strange && !doubted && (sent.unanswered(feed.links) || self.unheard(id, heard))
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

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
                let says = on.heard(*step, Word::now(), false);
                assert_eq!(says == Says::Step, at == last, "{steps:?} at {at}");
                assert!(!on.strange, "{steps:?} at {at}");
            }
            assert_eq!(on.heard(90, Word::now(), false), Says::Another);
            assert!(on.strange, "{steps:?}");
        }
    }

    /// A step written before, and the level before that, are another hand's once the device says them
    /// anew: too late for an echo, or after another level.
    #[tokio::test(start_paused = true)]
    async fn a_level_said_anew_is_another_hands() {
        for (raw, wait, since, strange) in [
            (30, 100, 100, false),
            (30, 2100, 2100, true),
            (30, 2100, 100, false),
            (40, 100, 0, false),
            (40, 100, 100, true),
            (20, 100, 100, true),
        ] {
            let ms = Duration::from_millis;
            let first = Handed::after(None, 30, false, 1);
            let begun = Instant::now();
            let mut on = Handed::after(Some(&first), 80, false, 1);
            on.was = Some(40);
            tokio::time::sleep(ms(wait)).await;
            let mut word = Word::now();
            word.since = begun + ms(since);
            assert_ne!(on.heard(raw, word, false), Says::Step);
            assert_eq!(on.strange, strange, "{raw} after {since}");
            assert_ne!(on.heard(raw, word, false), Says::Step);
            assert_eq!(on.strange, strange, "{raw} after {since}, said again");
        }
    }
}
