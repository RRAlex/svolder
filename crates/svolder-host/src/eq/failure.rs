// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What the computer EQ says when it cannot do something.

/// Something the computer EQ could not do, in its own words and with the step that follows.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EqFailure {
    /// What happened, without a program's name in front of it.
    pub what: String,
    /// The one step that follows.
    pub next: String,
}

impl std::fmt::Display for EqFailure {
    /// What happened and then what to do, as one line: `what. next`. A `what` that already
    /// ends a sentence (`.`, `?` or `!`) gains no full stop.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self.what.ends_with(['.', '?', '!']) {
            true => write!(f, "{} {}", self.what, self.next),
            false => write!(f, "{}. {}", self.what, self.next),
        }
    }
}

impl std::error::Error for EqFailure {}

/// An [`EqFailure`] in the words given.
pub(super) fn refusal(what: impl Into<String>, next: impl Into<String>) -> EqFailure {
    EqFailure {
        what: what.into(),
        next: next.into(),
    }
}
