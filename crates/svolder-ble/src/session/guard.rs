// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The recall guard: the refresh a session asks for when an action's readings do not come by
//! themselves.

use std::collections::BTreeSet;

use svolder_proto::{FunctionId, Message, Notification};
use tokio::time::Instant;

use super::Session;

/// A refresh the session will ask for if the device does not report what an action changed in
/// time.
pub(super) struct Guard {
    /// When the refresh falls due.
    pub(super) due: Instant,
    /// The functions whose report cancels it: the readings the action changes.
    watched: BTreeSet<FunctionId>,
}

impl Session {
    /// Arm the recall guard when `message` is an action of the profile that changes readings:
    /// the device is then given the config's `recall_guard` to report them, counted from
    /// here, just before the write goes out. A second such write starts the wait again.
    pub(super) fn arm_guard(&mut self, message: &Message) {
        let Some((action, _)) = self.profile.action_of(message.id) else {
            return;
        };
        if action.changes.is_empty() {
            return;
        }
        let watched = action
            .changes
            .iter()
            .filter_map(|key| self.profile.control_by_key(key))
            .map(|control| control.id)
            .collect();
        self.guard = Some(Guard {
            due: Instant::now() + self.config.recall_guard,
            watched,
        });
    }

    /// Cancel the recall guard when `n` reports a reading it waits for.
    pub(super) fn cancel_guard(&mut self, n: &Notification) {
        let Some(guard) = self.guard.as_ref() else {
            return;
        };
        if n.messages.iter().any(|m| guard.watched.contains(&m.id)) {
            self.guard = None;
        }
    }

    /// Owe the device a refresh, once, when the recall guard has fallen due uncancelled.
    pub(super) fn fire_guard(&mut self) {
        if self
            .guard
            .as_ref()
            .is_some_and(|guard| guard.due <= Instant::now())
        {
            self.guard = None;
            self.refresh_due = true;
        }
    }
}
