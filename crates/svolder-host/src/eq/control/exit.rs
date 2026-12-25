// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! A chain that dies is seen and started again once.
//!
//! One task waits on [`Chain::exited`] for as long as the controller lives and does nothing but
//! raise a flag; the controller's next tick puts the chain right, and only then is the wait
//! begun again, so a chain that is still gone is not waited on in a loop of the task's own. The
//! task is started once the chain has been seen to run (applied, or found in the graph): a saved
//! state that says on with no chain is the owner's start-up business, not a death.
//!
//! The first death restarts the chain, with the crossfeed off and its "chain restarted" note as
//! for any restart; one that runs for crossfeed alone is not started again, since the crossfeed
//! is off. A restart that fails (PipeWire is not back yet, systemd refuses it) is tried again
//! after 1, 2, 4 and then 8 seconds, and the view says so; the state goes on saying on meanwhile.
//! An apply made for another reason that takes the chain down with it is tried again the same way
//! ([`EqControl::ended_by_apply`]), and so is a container's start that fails
//! ([`EqControl::start_failed`]). A chain found running at such a try (systemd brought it back) is
//! left alone. One that ran for a stage alone is given up ([`EqControl::flat_chain_gone`]), and the
//! view never says that it is tried again. A chain that dies within [`DEATH_WINDOW`] ticks of a
//! restart that went through, twice in a row, is a crash loop: the EQ is left off with a note
//! saying the chain stopped. A death that another svolder's change explains (the state file moved,
//! a chain runs again) or that an apply or a turn-off here already put right is not acted on. A
//! crash loop whose turn-off failed tries the turn-off again after the same waits. A death while a
//! drag has values to send does not re-read the state file ([`EqControl::reload_if_changed`] waits
//! for the drag); `running()` still decides.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use tokio::sync::Notify;
use tokio::task::JoinHandle;

use super::*;

/// How many ticks (10 s at 50 ms) a death after a restart still counts as one in a row with the
/// death before it.
pub(super) const DEATH_WINDOW: u64 = 200;

/// How many deaths in a row within the window of a restart are a crash loop: the first is ridden
/// out (PipeWire restarting stops the chain once more after a restart that went through).
const QUICK_DEATHS: u32 = 2;

/// What the note says when a chain was started again.
const RESTARTED_NOTE: &str = "the computer EQ chain stopped and was started again";

/// What the note begins with while a chain that is down waits for its next try.
const DOWN_NOTE: &str = "the computer EQ chain stopped and could not be started again";

/// The flag the waiting task raises, and the task.
#[derive(Default)]
pub(super) struct ExitWatch {
    /// The chain ended and the controller has not put it right yet.
    died: Arc<AtomicBool>,
    /// The controller put the chain right: the task may wait again.
    handled: Arc<Notify>,
    task: Option<JoinHandle<()>>,
    /// The task waits for [`ExitWatch::done`]: the flag was taken and not answered yet.
    owes_ack: bool,
    /// The tick of the next look at a chain that is down (a back-off); the task is held until
    /// that look finds it put right.
    ack_at: Option<u64>,
    /// The chain is known to be down and has not been put right.
    down: bool,
    /// The tick of the last restart that went through.
    pub(super) restarted_at: Option<u64>,
    /// How many deaths in a row came within [`DEATH_WINDOW`] of a restart that went through.
    quick: u32,
    /// The death being answered is counted in `quick` (a retried restart is the same death).
    counted: bool,
    /// How many tries to start or remove the chain failed one after another.
    pub(super) retries: u32,
}

impl ExitWatch {
    /// Start the waiting task, once, when a runtime is there to run it.
    pub(super) fn arm(&mut self, chain: &Arc<dyn Chain>) {
        if self.task.is_some() {
            return;
        }
        let Ok(runtime) = tokio::runtime::Handle::try_current() else {
            return;
        };
        let (chain, died, handled) = (chain.clone(), self.died.clone(), self.handled.clone());
        self.task = Some(runtime.spawn(async move {
            loop {
                chain.exited().await;
                died.store(true, Ordering::SeqCst);
                handled.notified().await;
            }
        }));
    }

    /// Whether the chain ended and has not been put right yet.
    pub(super) fn pending(&self) -> bool {
        self.down || self.died.load(Ordering::SeqCst)
    }

    /// Whether a chain that is down is looked at again after a back-off.
    pub(super) fn tries_again(&self) -> bool {
        self.ack_at.is_some()
    }

    /// Take the flag the task raised, remembering that the task waits for an answer.
    fn take(&mut self) -> bool {
        let died = self.died.swap(false, Ordering::SeqCst);
        if died {
            self.owes_ack = true;
            self.down = true;
        }
        died
    }

    /// The task may wait again.
    fn done(&mut self) {
        self.ack_at = None;
        if std::mem::take(&mut self.owes_ack) {
            self.handled.notify_one();
        }
    }

    /// An apply or a remove went through: a death before it is out of date, and the chain that
    /// runs now is the one to wait on.
    pub(super) fn put_right(&mut self) {
        // A death the tick has not taken yet still has the task waiting for its answer.
        if self.died.swap(false, Ordering::SeqCst) {
            self.owes_ack = true;
        }
        self.down = false;
        self.counted = false;
        self.retries = 0;
        self.done();
    }
}

impl Drop for ExitWatch {
    fn drop(&mut self) {
        if let Some(task) = self.task.take() {
            task.abort();
        }
    }
}

impl EqControl {
    /// Put right a chain that ended, when it did.
    pub(super) async fn check_exit(&mut self) {
        // An EQ turned off meanwhile is not waited for until its next try.
        let again = (self.exit.ack_at).is_some_and(|at| self.ticks >= at || !self.runs);
        if !self.exit.take() && !again {
            return;
        }
        match self.chain_died().await {
            0 => self.exit.done(),
            ticks => self.exit.ack_at = Some(self.ticks + ticks),
        }
    }

    /// An apply failed with `failure`. One that took the chain that was on down with it leaves an
    /// EQ that is wanted still and has no chain: the state goes on saying on, as it was last kept,
    /// and the chain is tried again as one that died is.
    pub(super) fn ended_by_apply(&mut self, failure: &EqFailure) {
        if !self.runs || !self.chain.apply_ended_chain() {
            return;
        }
        if let (Keep::File(path), Some(base)) = (&self.keep, &self.base) {
            let _ = base.save(path);
        }
        // The off the apply wrote is not another svolder's, also when it could not be replaced.
        self.stamp = stamp_of(&self.keep);
        self.wait_for_chain(failure, WATCH_EVERY);
    }

    /// The start of a chain that the saved state says is on failed with `failure`. It is tried
    /// again as one that died is; not when it ran for a stage alone, or when no chain can run here
    /// at all.
    pub(super) fn start_failed(&mut self, failure: &EqFailure) {
        if self.flat || self.chain.unavailable().is_some() {
            self.note = Some(failure.to_string());
            return;
        }
        let hold = self.back_off();
        self.wait_for_chain(failure, hold);
    }

    /// Look at the chain, which is down after `failure`, again in `hold` ticks, and say so.
    fn wait_for_chain(&mut self, failure: &EqFailure, hold: u64) {
        self.exit.down = true;
        self.exit.ack_at = Some(self.ticks + hold);
        self.note = Some(down_note(failure, hold));
    }

    /// The chain that ran for a stage alone is gone and is not started again: nothing waits for it
    /// any more, and a tube that played on it is off.
    pub(super) fn flat_chain_gone(&mut self) {
        self.runs = false;
        self.flat = false;
        self.tube_gone();
        self.exit.put_right();
        self.drop_down_note();
    }

    /// The chain is not waited for any more: the note does not go on saying that it is, or that it
    /// is rebuilt without a set.
    pub(super) fn drop_down_note(&mut self) {
        if self.waits_for_chain() || self.waits_for_rebuild() {
            self.note = None;
        }
    }

    /// Whether the note says that a chain that is down is tried again.
    pub(super) fn waits_for_chain(&self) -> bool {
        self.note
            .as_deref()
            .is_some_and(|note| note.starts_with(DOWN_NOTE))
    }

    /// The ticks to leave the chain alone before looking again after a try that did not go
    /// through: 1, 2, 4, then 8 seconds.
    fn back_off(&mut self) -> u64 {
        let ticks = (WATCH_EVERY << self.exit.retries.min(3)).min(8 * WATCH_EVERY);
        self.exit.retries += 1;
        ticks
    }

    /// Answer a death; the ticks to wait before the chain is waited on again (0: now).
    async fn chain_died(&mut self) -> u64 {
        // Another svolder (the command line, a peer controller) may have replaced or removed the
        // chain: what its state file says wins, and a chain that runs is not a dead one.
        if self.runs {
            self.reload();
        }
        // The EQ was turned off meanwhile: nothing is owed.
        if !self.runs {
            self.exit.put_right();
            self.drop_down_note();
            return 0;
        }
        match self.running().await {
            Some(true) => {
                // It was started again by something else: systemd, or another svolder.
                self.exit.put_right();
                if self.waits_for_chain() {
                    self.note = Some(RESTARTED_NOTE.to_string());
                }
                return 0;
            }
            None => return self.back_off(),
            Some(false) => {}
        }
        let quick = self
            .exit
            .restarted_at
            .is_some_and(|at| self.ticks < at + DEATH_WINDOW);
        if !std::mem::replace(&mut self.exit.counted, true) {
            self.exit.quick = if quick { self.exit.quick + 1 } else { 0 };
        }
        let crash_loop = self.exit.quick >= QUICK_DEATHS;
        if self.xf_on {
            // The restarted chain plays its config with the stage off.
            self.reset_xf(
                OffReason::ChainRestarted,
                "crossfeed turned off: the computer EQ chain restarted".to_string(),
                false,
            );
        }
        if self.sp.on {
            // The restarted chain plays its config with the stage off.
            self.reset_sp(
                crate::eq::speakers::OffReason::ChainRestarted,
                "virtual speakers turned off: the computer EQ chain restarted".to_string(),
                false,
            );
        }
        if self.flat {
            // The chain ran for crossfeed alone, which is off now (or was a pass-through): no
            // chain is wanted.
            if self.owed.is_none() {
                self.owed = Some(Owed {
                    plays: false,
                    tried: None,
                });
            }
            self.finish_reset().await;
            self.exit.down = false;
            return 0;
        }
        if crash_loop {
            return self.stop_for_good().await;
        }
        match self.apply().await {
            Ok(()) => {
                self.exit.restarted_at = Some(self.ticks);
                self.note = Some(RESTARTED_NOTE.to_string());
                0
            }
            Err(failure) => {
                let hold = self.back_off();
                self.note = Some(down_note(&failure, hold));
                hold
            }
        }
    }

    /// The chain keeps dying: the EQ is left off, with a note.
    async fn stop_for_good(&mut self) -> u64 {
        let why = "it stopped again right after it was started again";
        match self.turn_off().await {
            Ok(()) => {
                self.note = Some(format!("computer EQ turned off: the chain stopped ({why})"));
                0
            }
            Err(_) if !self.runs => {
                self.note = Some(format!(
                    "computer EQ turned off: the chain stopped ({why}); its state could not be saved"
                ));
                0
            }
            Err(error) => {
                self.note = Some(format!(
                    "computer EQ could not be turned off after its chain stopped: {error}"
                ));
                self.back_off()
            }
        }
    }
}

/// What the view says while a chain that is down waits `hold` ticks for its next try.
fn down_note(failure: &EqFailure, hold: u64) -> String {
    format!(
        "{DOWN_NOTE} ({failure}); trying again in {} s",
        hold / WATCH_EVERY
    )
}
