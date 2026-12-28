// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What `host eq status` says of the computer EQ, as text and as JSON.

use super::manage::UNIT;
use super::{HostEqState, Manager};

/// What `host eq status` knows: the state file, and whether the chain runs.
#[derive(Debug, Clone, PartialEq)]
pub struct Status {
    /// The state file, `None` when nothing was ever applied or the file cannot be read.
    pub state: Option<HostEqState>,
    /// Whether the unit is active or the process alive, `None` when that could not be told.
    pub running: Option<bool>,
    /// Why the state file cannot be read, when it cannot.
    pub unreadable: Option<String>,
}

impl Status {
    /// The words that name a mismatch between the state file and what runs, with the command
    /// that fixes it; `None` when they agree or the answer is not known.
    pub fn problem(&self) -> Option<String> {
        let state = self.state.as_ref()?;
        let (what, unit) = match state.manager {
            Manager::Systemd => ("the unit", true),
            Manager::Process | Manager::Child => ("the process", false),
        };
        match (state.on, self.running?) {
            (true, false) => Some(match unit {
                true => format!(
                    "{what} is not running: systemctl --user status {}",
                    UNIT.trim_end_matches(".service")
                ),
                false => {
                    format!("{what} is not running: apply it again with svolder host eq apply")
                }
            }),
            (false, true) => Some(format!("{what} is still running: svolder host eq remove")),
            _ => None,
        }
    }

    /// The status as the text `host eq status` prints, one line or two.
    pub fn lines(&self) -> Vec<String> {
        if let Some(why) = &self.unreadable {
            return vec![
                format!("host EQ: unknown: {why}"),
                "delete the file, then apply again".to_string(),
            ];
        }
        let mut lines = Vec::new();
        match &self.state {
            None => lines.push("host EQ: off".to_string()),
            Some(state) if !state.on => {
                lines.push(format!("host EQ: off (last: {})", state.name));
            }
            // The chain runs for crossfeed alone: the EQ in it plays flat.
            Some(state) if state.flat => {
                let word = match self.running {
                    Some(false) => "stopped",
                    _ => "running",
                };
                // Crossfeed off too: a pass-through kept for a stream that plays.
                let why = match state.crossfeed_on {
                    true => format!("{word} for crossfeed alone"),
                    false => format!("kept as a pass-through until idle ({word})"),
                };
                lines.push(format!(
                    "host EQ: off · the chain is {why} · in front of {} · {}",
                    state.target,
                    state.manager.word()
                ));
            }
            Some(state) => {
                let word = match self.running {
                    Some(false) => "stopped",
                    _ => "on",
                };
                lines.push(format!(
                    "host EQ: {} · {word} · in front of {} · {}",
                    state.name,
                    state.target,
                    state.manager.word()
                ));
            }
        }
        lines.extend(self.problem());
        lines
    }

    /// The status as the one JSON object `host eq status --json` prints.
    pub fn json(&self) -> serde_json::Value {
        if let Some(why) = &self.unreadable {
            return serde_json::json!({ "on": null, "running": null, "problem": why });
        }
        let Some(state) = &self.state else {
            return serde_json::json!({ "on": false, "running": null });
        };
        let filters: Vec<_> = state
            .filters
            .iter()
            .map(|f| serde_json::json!({ "type": f.kind.code(), "f": f.f, "g": f.g, "q": f.q }))
            .collect();
        serde_json::json!({
            "on": state.on,
            "running": self.running,
            "name": state.name,
            "origin": state.origin,
            "target": state.target,
            "route": state.route.word(),
            "manager": state.manager.word(),
            "previous_default": state.previous_default,
            "preamp_db": state.preamp_db,
            "filters": filters,
            "crossfeed_on": state.crossfeed_on,
            "flat": state.flat,
            "problem": self.problem(),
        })
    }
}
