// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The gestures a front end numbers, and how far each front end's were taken. One may send a gesture
//! again until it hears that it was taken, over a connection that loses requests and answers or
//! delivers them in the wrong order: a number taken once is not taken again.

use std::collections::VecDeque;
use std::time::Duration;

use svolder_ipc::token::{base64url, random_bytes};
use svolder_ipc::{VolumeGestures, VolumeHand, VolumeMissed, VolumeMove};
use tokio::time::Instant;

use super::owed::LOWERING_KEPT;
use crate::handler::ACTOR_DEADLINE;

/// How many front ends others are told of, as many as drags are remembered ([`super::DRAGS`]).
const HANDS: usize = super::DRAGS;

/// How long the numbers of a front end are known, from its last gestures on, once so many others have
/// made one since that nobody is told of it any more: for longer than it can send one of them again. The
/// page sends a gesture for ten seconds, as long as a lowering is owed, and its last post is given the
/// longest time that anybody waits for the daemon.
const KNOWN: Duration = LOWERING_KEPT.saturating_add(ACTOR_DEADLINE);

/// The pointer of a front end that took hold of the volume.
#[derive(Debug)]
pub(super) struct Drag {
    /// Its number.
    pub number: u64,
    /// Where the pointer is.
    at: i64,
    /// Whether it has the volume. Where another hand leaves that below the pointer, one that moves
    /// down would raise it, so it changes nothing until it has come down to there. Nor has one the
    /// volume whose beginning is not known here.
    holds: bool,
    /// Its steps since it has the volume, the newest at the end, for as long as one may still be missed.
    steps: VecDeque<Step>,
}

/// A step of a drag that has the volume.
#[derive(Debug)]
struct Step {
    /// The number of its gesture.
    number: u64,
    /// When it was made.
    made: Instant,
    /// Where the volume was going before the gestures it was sent with.
    before: i64,
    /// Where it leaves the volume going.
    to: i64,
    /// Whether its front end was told that it was not carried out.
    missed: bool,
}

impl Drag {
    /// The pointer took hold at `at` with the gesture `began`, with the volume on its way to `goal`.
    fn held(number: u64, began: u64, at: i64, goal: Option<i64>) -> Drag {
        let mut drag = Drag {
            number,
            at,
            holds: goal.is_none_or(|goal| at <= goal),
            steps: VecDeque::new(),
        };
        if let Some(goal) = goal {
            drag.step(began, goal, goal);
        }
        drag
    }

    /// Whether the pointer was above `raw` so far.
    pub fn is_above(&self, raw: i64) -> bool {
        self.at > raw
    }

    /// The pointer moved to `raw` with the gesture `number`, with the volume on its way to `goal`, and to
    /// `before` before the gestures it was sent with: whether that takes the volume along.
    pub fn moves(&mut self, (number, raw): (u64, i64), goal: i64, before: i64) -> bool {
        let left = self.left();
        // Below where it may have left the volume that is another hand's doing.
        let lowered = goal < self.at && left.iter().any(|on| goal < *on) && !left.contains(&goal);
        self.holds = (self.holds && !lowered) || raw <= goal;
        self.at = raw;
        match self.holds {
            true => self.step(number, before, raw),
            false => self.steps.clear(),
        }
        self.holds
    }

    /// The gesture `number` takes the volume from `before` to `to`.
    fn step(&mut self, number: u64, before: i64, to: i64) {
        let made = Instant::now();
        self.steps.retain(|on| made < on.made + KNOWN);
        self.steps.push_back(Step {
            number,
            made,
            before,
            to,
            missed: false,
        });
    }

    /// Where it may have left the volume: where its last step leads, and once that was missed also where
    /// the volume was going before it. Where the step before that one led there and was missed as well, the
    /// same holds of it.
    fn left(&self) -> Vec<i64> {
        let mut left = Vec::new();
        for step in self.steps.iter().rev() {
            if left.last().is_some_and(|on| *on != step.to) {
                break;
            }
            left.push(step.to);
            if !step.missed {
                break;
            }
            left.push(step.before);
        }
        left
    }

    /// The gesture `number` was not carried out. One that is no step of it, such as one from before it,
    /// says nothing of where that left the volume: a hand may have it since.
    fn miss(&mut self, number: u64) {
        let steps = self.steps.iter_mut();
        for step in steps.filter(|on| on.number == number) {
            step.missed = true;
        }
    }
}

/// A front end that sends numbered gestures.
#[derive(Debug)]
struct Hand {
    /// What others see of it.
    view: VolumeHand,
    /// The last of its gestures that it is told of without anything else being changed by that
    /// ([`Hands::tell`]).
    told: Option<VolumeMissed>,
    /// Its drag, or its last one.
    drag: Option<Drag>,
    /// When it last sent a gesture.
    heard: Instant,
}

/// The front ends that send numbered gestures.
#[derive(Debug)]
pub(super) struct Hands {
    /// The run of the writer.
    run: String,
    /// The last [`HANDS`] of them, the one that sent something last at the end.
    hands: VecDeque<Hand>,
    /// Those before them, in the same order, for as long as their numbers are [`KNOWN`]. Their drags
    /// are over.
    earlier: VecDeque<Hand>,
    /// The number of the last drag begun.
    drags: u64,
}

impl Hands {
    /// None yet, of a new run.
    pub fn new() -> Hands {
        let mut bytes = [0; 9];
        let run = match random_bytes(&mut bytes) {
            Ok(()) => base64url(&bytes),
            Err(_) => crate::device::wall_ms().to_string(),
        };
        Hands {
            run,
            hands: VecDeque::new(),
            earlier: VecDeque::new(),
            drags: 0,
        }
    }

    /// The name of the run.
    pub fn run(&self) -> &str {
        &self.run
    }

    /// The gestures of `sent` that were not taken yet, which are taken with this, each with what it
    /// does: nothing where it may have been taken before and may raise. That is so of one made in
    /// another run, and where its front end names none, of one that is not its first though nothing
    /// is known of it here.
    pub fn take(&mut self, sent: &VolumeGestures) -> Vec<(u64, Option<VolumeMove>)> {
        if sent.gestures.is_empty() {
            return Vec::new();
        }
        let now = Instant::now();
        let over = |on: &mut Hand| now >= on.heard + KNOWN;
        while self.earlier.pop_front_if(over).is_some() {}
        let known = self.known(&sent.from);
        let first = sent.gestures.first().map_or(0, |gesture| gesture.n);
        let twice = match &sent.run {
            Some(run) => *run != self.run,
            None => known.is_none() && first > 1,
        };
        let mut hand = known.unwrap_or_else(|| Hand {
            view: VolumeHand {
                from: sent.from.clone(),
                taken: 0,
                missed: None,
            },
            told: None,
            drag: None,
            heard: now,
        });
        hand.heard = now;
        let mut new = Vec::new();
        for gesture in &sent.gestures {
            if gesture.n > hand.view.taken {
                hand.view.taken = gesture.n;
                hand.view.missed = None;
                hand.told = None;
                let does = match twice {
                    true => gesture.does.twice(),
                    false => Some(gesture.does),
                };
                new.push((gesture.n, does));
            }
        }
        self.hands.push_back(hand);
        if self.hands.len() > HANDS
            && let Some(mut first) = self.hands.pop_front()
        {
            first.drag = None;
            self.earlier.push_back(first);
        }
        new
    }

    /// Take out what `from` is known by here.
    fn known(&mut self, from: &str) -> Option<Hand> {
        for hands in [&mut self.hands, &mut self.earlier] {
            if let Some(at) = hands.iter().position(|on| on.view.from == from) {
                return hands.remove(at);
            }
        }
        None
    }

    /// What `from` is known by here.
    fn of(&mut self, from: &str) -> Option<&mut Hand> {
        let mut all = self.hands.iter_mut().chain(&mut self.earlier);
        all.find(|hand| hand.view.from == from)
    }

    /// The pointer of `from` took hold of the volume at `at` with its gesture `began`, with the volume on
    /// its way to `goal`.
    pub fn hold(&mut self, (from, began): (&str, u64), at: i64, goal: Option<i64>) {
        self.drags += 1;
        let drag = Drag::held(self.drags, began, at, goal);
        if let Some(hand) = self.of(from) {
            hand.drag = Some(drag);
        }
    }

    /// The drag `from` is in. Where none is known here, for its front end was forgotten or the daemon
    /// started again since, one begins at `at` with its gesture `began` that does not have the volume: a
    /// hand may have turned that down since the pointer took hold.
    pub fn drag(&mut self, (from, began): (&str, u64), at: i64) -> Option<&mut Drag> {
        let hand = self.hands.iter_mut().find(|hand| hand.view.from == from)?;
        Some(hand.drag.get_or_insert_with(|| {
            self.drags += 1;
            Drag {
                holds: false,
                ..Drag::held(self.drags, began, at, None)
            }
        }))
    }

    /// The gesture `number` of `from` was not carried out, for this reason.
    pub fn miss(&mut self, from: &str, number: u64, why: &str) {
        let Some(hand) = self.of(from) else {
            return;
        };
        if let Some(drag) = &mut hand.drag {
            drag.miss(number);
        }
        let last = hand.view.missed.as_ref();
        if last.is_none_or(|last| last.n <= number) {
            hand.view.missed = Some(VolumeMissed {
                n: number,
                text: why.to_string(),
            });
        }
    }

    /// The gesture `number` of `from` did not get to its end, for this reason. That is for its front end
    /// alone: a drag of it goes on as if nothing had been said, so that no write hangs on it.
    pub fn tell(&mut self, from: &str, number: u64, why: &str) {
        if let Some(hand) = self.of(from) {
            hand.told = Some(VolumeMissed {
                n: number,
                text: why.to_string(),
            });
        }
    }

    /// The last front ends as others see them.
    pub fn views(&self) -> Vec<VolumeHand> {
        let view = |hand: &Hand| {
            let mut view = hand.view.clone();
            let missed = view.missed.as_ref().map(|on| on.n);
            if let Some(told) = hand.told.as_ref().filter(|on| missed < Some(on.n)) {
                view.missed = Some(told.clone());
            }
            view
        };
        self.hands.iter().map(view).collect()
    }
}

#[cfg(test)]
mod tests;
