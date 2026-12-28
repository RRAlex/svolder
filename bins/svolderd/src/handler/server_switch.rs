// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The switch of the web UI and the MCP server as a request: `Request::ServerSwitch`, and the
//! switch of the web UI's guest read view, `Request::GuestSwitch` (docs/design/server-switch.md).
//!
//! Each writes its key ([`Config::update_web`], [`Config::update_mcp`]) through
//! [`Daemon::edit_then_reload`], and the reload that follows starts or stops the server: nothing
//! waits for a restart. A server that already stands as asked, the environment's default counted,
//! has nothing written. A port that cannot be bound, or a token that cannot be had, is not a
//! refusal of the switch: the key is written and the answer's state says `failed`, as `version`
//! does.
//!
//! The answer is where both servers stand once the reload has run; one that outlasts the write's
//! wait goes on after it, and the answer then still shows the servers as they were. Every refusal
//! reaches the socket through [`super::ConfigWriteError::answer`].

use svolder_ipc::{Config, Response, Server, WebGuest};

use super::{ConfigEdit, Daemon};

/// What a refused write calls itself: `Saving the server switch is off: …`.
const WHAT: &str = "the server switch";

impl Daemon {
    /// Answer one `server_switch` request.
    pub(super) async fn server_switch(&self, server: Server, enabled: bool) -> Response {
        let edit: ConfigEdit = match server {
            Server::Web => {
                Box::new(move |path| Config::update_web(path, |web| web.enabled = enabled))
            }
            Server::Mcp => {
                Box::new(move |path| Config::update_mcp(path, |mcp| mcp.enabled = enabled))
            }
        };
        self.write_switch(edit).await
    }

    /// Answer one `guest_switch` request: `guest = "read"` for `read`, `"none"` otherwise.
    pub(super) async fn guest_switch(&self, read: bool) -> Response {
        let guest = match read {
            true => WebGuest::Read,
            false => WebGuest::None,
        };
        let edit: ConfigEdit =
            Box::new(move |path| Config::update_web(path, |web| web.guest = guest));
        self.write_switch(edit).await
    }

    /// Make `edit` and reload, once the file is known to be writable, and answer where both
    /// servers stand then; a daemon that is stopping refuses in `edit_then_reload`, as it does
    /// every configuration write.
    async fn write_switch(&self, edit: ConfigEdit) -> Response {
        let written = match self.config_for_write(WHAT).await {
            Ok(_) => self.edit_then_reload(edit).await,
            Err(why) => Err(why),
        };
        match written {
            Ok(()) => Response::ServerSwitch {
                web: self.web.status(),
                mcp: self.mcp.status(),
            },
            Err(why) => why.answer(),
        }
    }
}

#[cfg(test)]
mod tests;
