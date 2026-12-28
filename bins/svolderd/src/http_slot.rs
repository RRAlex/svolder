// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The daemon's slot for one of its two HTTP servers, the MCP server or the web UI: the one
//! place the steps that bring a server in line with its config section are written, so a fix to
//! one of them reaches both.
//!
//! A slot holds at most one server and whether the daemon's own stop has begun, after which no
//! server is started at all. Bringing it in line is two steps: [`Slot::release`] keeps a server
//! that already serves the section (re-reading its token) or stops the one that does not, and
//! says whether a new one is wanted; [`Slot::start`] then starts it. The daemon runs the first
//! step of every slot before the second step of any on a reload ([`crate::handler::Daemon`]'s
//! `servers_to`), so servers that swap ports find them free; at startup, and for one slot alone,
//! the steps run one slot at a time.
//!
//! What both servers are made of is here too: the token they check against ([`Key`]), where it is
//! read ([`TokenAt`]), what a start needs ([`ready`]) and the accept loop that runs
//! ([`Running`]).

use std::net::SocketAddr;
use std::path::Path;
use std::pin::Pin;
use std::sync::{Mutex, RwLock};

use svolder_ipc::TokenInfo;
use svolder_ipc::token::{self, Store, Token};
use tokio::net::TcpListener;
use tokio::task::JoinHandle;
use tokio_util::sync::CancellationToken;

use crate::activity::Activity;
use crate::http::{STEP_LATE, blocking, prepare};
use crate::locks::{locked, read, written};
use crate::log;

/// The token a server checks against, and where it comes from, for `version`. It is replaced
/// while the server runs, so a rotated token takes effect on a reload without closing the port.
pub struct Key {
    token: RwLock<String>,
    info: RwLock<Option<TokenInfo>>,
}

impl Key {
    /// A key for `token`.
    pub fn new(token: &Token) -> Key {
        Key {
            token: RwLock::new(token.value().to_string()),
            info: RwLock::new(Some(token.info())),
        }
    }

    /// A key for a token of `value` from a file of the test's own.
    #[cfg(test)]
    pub fn for_test(value: &str) -> Key {
        Key {
            token: RwLock::new(value.to_string()),
            info: RwLock::new(None),
        }
    }

    /// Check against `value` from now on, and no other, which `info` describes.
    pub fn set(&self, value: &str, info: Option<TokenInfo>) {
        *written(&self.token) = value.to_string();
        *written(&self.info) = info;
    }

    /// Replace the token with `value`, as a reload that read a new one does.
    #[cfg(test)]
    pub fn replace_for_test(&self, value: &str) {
        *written(&self.token) = value.to_string();
    }

    /// The token checked against now.
    pub fn token(&self) -> String {
        read(&self.token).clone()
    }

    /// Whether `given` is the token checked against now.
    pub fn matches(&self, given: &str) -> bool {
        token::token_matches(&read(&self.token), given)
    }

    /// Where the token comes from and its tail, never the token.
    pub fn info(&self) -> Option<TokenInfo> {
        read(&self.info).clone()
    }
}

/// Where a server's token is read: its store, and the file its section names, if any.
pub struct TokenAt {
    /// the server's store
    pub store: Store,
    /// the section's `token_file`
    pub file: Option<String>,
}

impl TokenAt {
    /// The token, from the environment, the file the section names, or the generated file
    /// (created when missing). It may block.
    fn read(&self) -> Result<Token, String> {
        token::resolve(self.store, self.file.as_deref().map(Path::new)).map_err(|e| e.to_string())
    }
}

/// What the server `name` needs to serve on `listen`, as [`prepare`] gets it: the token at `at`
/// (none for a server with no auth), whose source the log names, and the address bound.
pub async fn ready(
    name: &str,
    listen: SocketAddr,
    at: Option<TokenAt>,
) -> Result<(Option<Token>, TcpListener), String> {
    let (token, listener) = prepare(STEP_LATE, listen, at.is_none(), move || {
        at.map(|at| at.read()).transpose()
    })
    .await?;
    if let Some(token) = &token {
        log::info(&format!(
            "{name}: the token comes from {}",
            token.source.describe()
        ));
    }
    Ok((token, listener))
}

/// A server that serves: the address it is bound to, what it answers with, and what ends its
/// accept loop.
pub struct Running<T> {
    /// the address the listener is bound to
    pub addr: SocketAddr,
    /// what the server answers with, which holds the token a reload replaces
    pub with: T,
    /// ends the accept loop
    pub stop: CancellationToken,
    /// the accept loop
    pub task: JoinHandle<()>,
}

impl<T> Running<T> {
    /// Stop serving and close the port: connections in flight are dropped, and the listener is
    /// gone when this returns.
    pub async fn stop(self, name: &str) {
        self.stop.cancel();
        let _ = self.task.await;
        log::info(&format!("{name}: stopped"));
    }
}

/// What a slot needs of a server it holds.
pub trait Server: Sized + Send + 'static {
    /// The config section the server is started from.
    type Config: PartialEq;
    /// The server's state as `version` reports it.
    type Status;

    /// The name that heads the server's log lines.
    const NAME: &'static str;

    /// The status of a slot that holds no server.
    fn off() -> Self::Status;
    /// The section this server was started from.
    fn config(&self) -> &Self::Config;
    /// Whether the server is serving, rather than failed.
    fn serving(&self) -> bool;
    /// The server's state as `version` reports it.
    fn status(&self) -> Self::Status;
    /// Where the token the server compares against comes from, and its tail.
    fn token_info(&self) -> Option<TokenInfo>;
    /// What reads the token again, for a server that has one to replace.
    fn refresher(&self) -> Option<Refresher>;
    /// Stop serving and close the port.
    fn stop(self) -> impl Future<Output = ()> + Send;
}

/// A running server's token, to be read again without holding the daemon's lock.
pub struct Refresher(Pin<Box<dyn Future<Output = Result<(), String>> + Send>>);

impl Refresher {
    /// A refresher that reads the token at `at` and hands it to the server with `take`.
    pub fn new(at: TokenAt, take: impl FnOnce(&Token) + Send + 'static) -> Refresher {
        Refresher(Box::pin(async move {
            take(&blocking(STEP_LATE, move || at.read()).await?);
            Ok(())
        }))
    }

    /// Read the token again and accept it from now on, or say why it cannot be had; the caller
    /// then stops the server, since one that kept the old token would be serving on a secret
    /// the operator has replaced.
    pub async fn refresh(self) -> Result<(), String> {
        self.0.await
    }
}

/// The server a daemon runs, and whether its own stop has begun.
pub struct Slot<S> {
    inner: Mutex<Inner<S>>,
    /// The server's client counts, which outlive each server the slot starts and end with the
    /// daemon.
    activity: Activity,
}

struct Inner<S> {
    running: Option<S>,
    stopping: bool,
}

impl<S> Default for Slot<S> {
    fn default() -> Self {
        Slot {
            inner: Mutex::new(Inner {
                running: None,
                stopping: false,
            }),
            activity: Activity::default(),
        }
    }
}

impl<S: Server> Slot<S> {
    /// Make the slot free for the server `config` describes: one already serving that section,
    /// whatever its auth, is kept, and one with a token re-reads it (a rotated one takes effect
    /// at once); a failed one, one on a changed section and one that `enabled` turns off are
    /// stopped, their ports closed. Answers whether a new server is to be started with
    /// [`Slot::start`]: not when one was kept, when `enabled` is off, or when the daemon's stop
    /// has begun.
    pub async fn release(&self, config: &S::Config, enabled: bool) -> bool {
        let (kept, refresher) = {
            let slot = locked(&self.inner);
            if slot.stopping {
                return false;
            }
            let same = slot
                .running
                .as_ref()
                .filter(|running| running.serving() && running.config() == config);
            (same.is_some(), same.and_then(S::refresher))
        };
        if kept {
            let Some(refresher) = refresher else {
                return false;
            };
            match refresher.refresh().await {
                Ok(()) => return false,
                Err(message) => log::error(&format!("{}: {message}; stopping the server", S::NAME)),
            }
        }
        let replaced = {
            let mut slot = locked(&self.inner);
            if slot.stopping {
                return false;
            }
            slot.running.take()
        };
        if let Some(old) = replaced {
            old.stop().await;
        }
        enabled
    }

    /// Start the server `make` builds and keep it, unless the daemon's stop began meanwhile, in
    /// which case it is stopped again. A server still in the slot is stopped, so the slot never
    /// loses one it has not closed. `make` runs outside the lock: reading the token can be
    /// slow, and `version` must not wait. It answers nothing when no server can be built.
    pub async fn start<F>(&self, make: impl FnOnce() -> F)
    where
        F: Future<Output = Option<S>>,
    {
        let Some(started) = make().await else {
            return;
        };
        let to_stop = {
            let mut slot = locked(&self.inner);
            match slot.stopping {
                true => Some(started),
                false => slot.running.replace(started),
            }
        };
        if let Some(server) = to_stop {
            server.stop().await;
        }
    }

    /// Stop the server, if one runs, and close its port. Marks the stop first, so a reload
    /// running at the same time starts no server after it.
    pub async fn stop(&self) {
        let running = {
            let mut slot = locked(&self.inner);
            slot.stopping = true;
            slot.running.take()
        };
        if let Some(server) = running {
            server.stop().await;
        }
    }

    /// Where the server stands: off while the slot holds none.
    pub fn status(&self) -> S::Status {
        match &locked(&self.inner).running {
            Some(server) => server.status(),
            None => S::off(),
        }
    }

    /// The counts of the slot's clients, for a server it starts to record into.
    pub fn activity(&self) -> Activity {
        self.activity.clone()
    }

    /// The counts of the slot's clients while its server serves; none while it is off or failed.
    pub fn counts(&self) -> Option<svolder_ipc::ServerActivity> {
        let serving = locked(&self.inner).running.as_ref().is_some_and(S::serving);
        serving.then(|| self.activity.snapshot())
    }

    /// Where the running server's token comes from, for the `version` reply alone.
    pub fn token_info(&self) -> Option<TokenInfo> {
        locked(&self.inner).running.as_ref().and_then(S::token_info)
    }

    /// `read` over the running server, or over none, with the slot locked.
    pub fn with<R>(&self, read: impl FnOnce(Option<&S>) -> R) -> R {
        read(locked(&self.inner).running.as_ref())
    }
}

#[cfg(test)]
mod tests;
