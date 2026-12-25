// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! A line of commands for the daemon, so a broker that sends them faster than they are done makes
//! no queue without end. A command starts as it arrives, and so takes its place among what the
//! other front ends ask for. Only past [`OUT_MAX`] unanswered ones do the next wait here: at most
//! one per key, the newest, in the order last asked.

use std::collections::VecDeque;
use std::future::Future;
use std::panic::AssertUnwindSafe;
use std::pin::Pin;
use std::sync::Arc;
use std::task::{Context, Poll};

use futures::FutureExt;
use tokio::task::JoinSet;

use super::WriteOutcome;
use crate::log;

/// The most commands of a line that are out at once. Far more than anyone's presses and
/// automations leave unanswered.
pub(super) const OUT_MAX: usize = 8;

/// The most commands that wait in a line. Its keys are a handful of switches or the scenes by
/// name; past this the oldest gives way.
const WAITING_MAX: usize = 64;

/// A command: nothing of it happens until it is begun.
type Work = Pin<Box<dyn Future<Output = WriteOutcome> + Send>>;

/// A command not begun yet.
struct Waiting {
    key: String,
    /// Whether what was asked before it must stay before it: it reads what they set.
    keeps_order: bool,
    work: Work,
}

/// See the module.
#[derive(Default)]
pub(super) struct Line {
    /// A clone is held by each command that is out, however it ends.
    out: Arc<()>,
    waiting: VecDeque<Waiting>,
}

impl Line {
    /// Ask for `work`: it begins now, or waits in place of an older one of `key`.
    pub(super) fn push(
        &mut self,
        writes: &mut JoinSet<WriteOutcome>,
        key: String,
        work: impl Future<Output = WriteOutcome> + Send + 'static,
    ) {
        self.ask(writes, key, false, work);
    }

    /// [`Line::push`] for a command that reads what the ones before it set, a save: none of
    /// those gives up its place to a later one.
    pub(super) fn push_keeping_order(
        &mut self,
        writes: &mut JoinSet<WriteOutcome>,
        key: String,
        work: impl Future<Output = WriteOutcome> + Send + 'static,
    ) {
        self.ask(writes, key, true, work);
    }

    fn ask(
        &mut self,
        writes: &mut JoinSet<WriteOutcome>,
        key: String,
        keeps_order: bool,
        work: impl Future<Output = WriteOutcome> + Send + 'static,
    ) {
        let work: Work = Box::pin(work);
        if self.waiting.is_empty() && self.has_room() {
            return self.begin(writes, work);
        }
        if let Some(at) = self.waiting.iter().rposition(|older| older.key == key)
            && !self.waiting.range(at + 1..).any(|later| later.keeps_order)
        {
            self.waiting.remove(at);
        }
        if self.waiting.len() >= WAITING_MAX
            && let Some(oldest) = self.waiting.pop_front()
        {
            log::warn(&format!(
                "mqtt: more than {WAITING_MAX} commands are waiting; the oldest was dropped: {}",
                oldest.key
            ));
        }
        self.waiting.push_back(Waiting {
            key,
            keeps_order,
            work,
        });
    }

    /// One that was out has ended: begin those that waited for room.
    pub(super) fn done(&mut self, writes: &mut JoinSet<WriteOutcome>) {
        while self.has_room()
            && let Some(next) = self.waiting.pop_front()
        {
            self.begin(writes, next.work);
        }
    }

    fn has_room(&self) -> bool {
        Arc::strong_count(&self.out) <= OUT_MAX
    }

    fn begin(&self, writes: &mut JoinSet<WriteOutcome>, work: Work) {
        begin(writes, Arc::clone(&self.out), work);
    }
}

/// Run `work` up to its first wait here, where it takes its place in the daemon's line, and the
/// rest of it on `writes`, whose task holds `room` until it ends. One that panics, in its first step
/// too, ends as [`WriteOutcome::Lost`].
pub(super) fn begin(
    writes: &mut JoinSet<WriteOutcome>,
    room: impl Send + 'static,
    work: impl Future<Output = WriteOutcome> + Send + 'static,
) {
    let work = AssertUnwindSafe(work)
        .catch_unwind()
        .map(|ended| ended.unwrap_or(WriteOutcome::Lost));
    // Unconstrained, so that its first poll takes its place whatever this task has spent.
    let mut work = Box::pin(tokio::task::unconstrained(work));
    let first = work
        .as_mut()
        .poll(&mut Context::from_waker(futures::task::noop_waker_ref()));
    writes.spawn(async move {
        let _room = room;
        match first {
            Poll::Ready(outcome) => outcome,
            Poll::Pending => work.await,
        }
    });
}
