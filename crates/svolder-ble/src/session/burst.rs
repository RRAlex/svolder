// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The burst of reports a refresh brings, and when it counts as over.

use std::collections::BTreeMap;

use futures::StreamExt;
use svolder_proto::{FunctionId, Notification, Passphrase};
use tokio::time::Instant;

use super::Session;
use crate::error::BleError;

/// A refresh burst the session has asked for and is still waiting to hear, the reply to a
/// function 1 it wrote on its own account.
pub(super) struct Burst {
    /// How many more times each function has to report before the burst is over. A refresh
    /// written twice, because a drop left it unclear whether the first went out, owes each
    /// function twice.
    owed: BTreeMap<FunctionId, u32>,
    /// Whether the profile names any function at all: an empty set ends nothing, so the burst
    /// then ends on a quiet gap or the bound.
    ends_when_complete: bool,
    /// When the burst counts as over whatever the device is still saying.
    pub(super) bound: Instant,
    /// The code the refresh that set the burst off was written under: the burst's answers
    /// prove that code, and no other.
    code: Passphrase,
    /// Whether only a caller's ask ([`Session::ask_again`]) set it off: a [`Session::set`] does
    /// not wait for it to end.
    pub(super) asked: bool,
}

impl Session {
    /// Count the functions of one notification against the burst the session is waiting for,
    /// ending it when every function has reported.
    pub(super) fn count_burst(&mut self, n: &Notification) {
        let Some(burst) = self.burst.as_mut() else {
            return;
        };
        for m in &n.messages {
            if let Some(left) = burst.owed.get_mut(&m.id) {
                *left -= 1;
                if *left == 0 {
                    burst.owed.remove(&m.id);
                }
            }
        }
        if burst.ends_when_complete && burst.owed.is_empty() {
            // A burst asked for under a code the session has since changed proves nothing
            // about the new one.
            let proves = burst.code == self.passphrase;
            self.burst = None;
            self.accepted = proves && !self.state.passphrase_rejected();
        }
    }

    /// Start, or add to, the burst the session is waiting for: every function the profile
    /// names owes one more report, and the bound runs from now. A burst whose bound has already
    /// passed is over, and a fresh one starts in its place. A burst counts as `asked` only while
    /// every refresh in it was.
    pub(super) fn expect_burst(&mut self, asked: bool) {
        let awaited = self.awaited();
        let now = Instant::now();
        let bound = now + self.config.drain_bound;
        if self.burst.as_ref().is_some_and(|b| b.bound <= now) {
            self.burst = None;
        }
        let burst = self.burst.get_or_insert_with(|| Burst {
            owed: BTreeMap::new(),
            ends_when_complete: !awaited.is_empty(),
            bound,
            code: self.passphrase,
            asked,
        });
        burst.asked &= asked;
        burst.bound = bound;
        burst.code = self.passphrase;
        for id in awaited {
            *burst.owed.entry(id).or_insert(0) += 1;
        }
    }

    /// Read what the device is still sending of the burst the session is waiting for, queueing
    /// every message for [`Session::recv`], until the burst is complete, or a `drain_idle` gap
    /// passes with nothing, or its bound does; any of the three ends the wait. Returns at once
    /// when no burst is awaited, and with the error that took the link or the passphrase.
    pub(super) async fn settle_burst(&mut self) -> Result<(), BleError> {
        loop {
            let Some(burst) = self.burst.as_ref() else {
                return Ok(());
            };
            let left = burst.bound.saturating_duration_since(Instant::now());
            let Some(notes) = self.notifications.as_mut() else {
                self.burst = None;
                return Ok(());
            };
            if left.is_zero() {
                self.burst = None;
                return Ok(());
            }
            match tokio::time::timeout(self.config.drain_idle.min(left), notes.next()).await {
                Ok(Some(bytes)) => {
                    let Some(n) = self.fold(&bytes) else {
                        continue;
                    };
                    if self.state.passphrase_rejected() {
                        return Err(BleError::PassphraseRejected);
                    }
                    self.queue_pending(n.messages);
                }
                Ok(None) => return Err(self.drop_link()),
                Err(_) => {
                    self.burst = None;
                    return Ok(());
                }
            }
        }
    }
}
