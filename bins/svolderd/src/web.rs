// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The web UI: a page for a browser on this computer or a phone on the network, served by
//! svolderd on a port of its own through the accept loop MCP shares ([`crate::http`]).
//!
//! Every request meets, in order: the `Host` check (the address the listener is bound to, the
//! loopback names on a loopback or wildcard bind, and `[web] hosts`; a wildcard bind with no
//! hosts lets any Host through and the sign-in is the check), the security headers and the CSP,
//! and then the router ([`router`]). A listener is a [`Door`] of the server: the same handlers
//! answer through each, and what depends on the listener (the `Host` values, the cookie, the
//! `Origin` a write needs) is read from the [`Web`] of that door. The http one is always there, and
//! `[web] https` opens a second beside it ([`https`]). No listener ever stops the daemon: an address
//! that cannot be bound, or a token that cannot be had, leaves a server in the failed state that
//! `version` reports and a reload tries again. The token is never logged, printed or put in a
//! status.
//!
//! - `api`: the private API the page reads and writes: the page's JSON models and the strip.
//! - `assets`: the page's files, embedded in the binary or read from a developer's directory.
//! - [`auth`]: signing a browser in: the web token and the cookie it earns.
//! - [`certificate`]: the certificate the page shows over https.
//! - [`codes`]: the one-use pairing and link codes.
//! - `events`: the page's live events as JSON, one server-sent event stream per page.
//! - `host`: the current cover and the transport presses.
//! - [`https`]: https beside the http page.
//! - `icons`: the page's icons.
//! - `model`: the page's JSON model: what a theme draws from.
//! - `pages`: the page's frame and the sign-in page, as askama templates.
//! - `router`: the routes and the checks every request meets first.
//! - `themes`: the themes the page ships, each with the files it brings.
//! - [`view`]: the view models: what each part of a device's screen says, which the model carries.
//! - `writes`: what the page writes, through the device's writer.

#![allow(
    clippy::result_large_err,
    reason = "a refusal is the answer the handler returns as it is"
)]

use std::net::SocketAddr;
use std::path::Path;
use std::sync::{Arc, OnceLock};

use hyper::HeaderMap;
use svolder_ipc::config::{WebAuth, WebConfig, WebGuest};
use svolder_ipc::token::{Store, Token};
use svolder_ipc::{TokenInfo, WebStatus};
use tokio::net::TcpListener;
use tokio::sync::watch;
use tokio_util::sync::CancellationToken;
use tower::ServiceExt;

use crate::activity::Activity;
use crate::fleet::Fleet;
use crate::http::{self, Door, Serve, allowed_hosts};
use crate::http_slot::{Key, Refresher, Running, Server, TokenAt, ready};
use crate::locks::locked;
use crate::log;

mod api;
mod assets;
pub(crate) mod auth;
pub(crate) mod certificate;
pub(crate) mod codes;
mod events;
mod host;
pub(crate) mod https;
#[cfg(test)]
mod icons;
mod model;
mod pages;
mod router;
#[cfg(test)]
pub(crate) mod test_support;
#[cfg(test)]
mod tests;
mod themes;
pub(crate) mod view;
mod writes;

use assets::Assets;
use certificate::Certificates;
use https::Https;

/// What a request is answered for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Viewer {
    /// A browser that is signed in, or any browser with `auth = "none"`.
    Signed,
    /// A visitor without a sign-in, with `guest = "read"`: the device screens read-only.
    Guest,
}

/// Who sent `headers`: with `auth = "none"`, everyone is signed in; with a token, a browser with
/// this server's valid cookie, else a guest when the server lets visitors read ([`guest`]).
pub(crate) fn viewer(web: &Web, headers: &HeaderMap) -> Option<Viewer> {
    match web.config.auth {
        WebAuth::None => Some(Viewer::Signed),
        WebAuth::Token => match auth::seen(web, headers) {
            auth::Seen::Valid { .. } => Some(Viewer::Signed),
            auth::Seen::Ended | auth::Seen::Absent => guest(web),
        },
    }
}

/// [`Viewer::Guest`] when the server lets visitors without a sign-in read.
pub(crate) fn guest(web: &Web) -> Option<Viewer> {
    (web.config.guest == WebGuest::Read).then_some(Viewer::Guest)
}

/// Everything a request is answered with, whichever door it came in through: the section the
/// server was started from, the token, and the files.
pub(crate) struct Shared {
    pub(crate) config: WebConfig,
    /// The daemon the page reads and writes through.
    pub(crate) fleet: Arc<dyn Fleet>,
    pub(crate) key: Option<Key>,
    pub(crate) assets: Assets,
    /// The one-use codes open now, which the daemon keeps across the servers it starts.
    pub(crate) codes: codes::SharedCodes,
    /// Bumped each time the token changes, which signs every browser out: an open event stream
    /// ends on it.
    pub(crate) signed_out: watch::Sender<u64>,
    /// Bumped when the fleet changed in a way its devices' own rows do not say (the hops after
    /// them): an open event stream sends the fleet again.
    pub(crate) fleet_changed: watch::Sender<u64>,
}

/// What a request is answered with because of the door it came in through.
struct Entrance {
    door: Door,
    /// The `Host` values that reach the server through this door.
    hosts: Vec<String>,
    /// What an encrypted door shows, for the file a phone can be told to trust.
    certificates: Option<Arc<Certificates>>,
}

/// The router's state: one server's [`Shared`] as it is reached through one of its doors, cheap to
/// clone.
#[derive(Clone)]
pub(crate) struct Web {
    shared: Arc<Shared>,
    entrance: Arc<Entrance>,
}

impl std::ops::Deref for Web {
    type Target = Shared;
    fn deref(&self) -> &Shared {
        &self.shared
    }
}

impl Web {
    /// The state of a server whose http listener is bound to `bound`, over the daemon behind
    /// `fleet`, signing in with `codes`: they are bound to this server's token, so ones made under
    /// another end here.
    pub(crate) fn new(
        config: WebConfig,
        bound: SocketAddr,
        fleet: Arc<dyn Fleet>,
        key: Option<Key>,
        assets: Assets,
        codes: codes::SharedCodes,
    ) -> Web {
        locked(&codes).bind(key.as_ref().map(Key::token).as_deref());
        let door = Door { bound, tls: false };
        let entrance = Arc::new(Entrance {
            door,
            hosts: hosts_of(&config, door, bound.port()),
            certificates: None,
        });
        let shared = Arc::new(Shared {
            config,
            fleet,
            key,
            assets,
            codes,
            signed_out: watch::channel(0).0,
            fleet_changed: watch::channel(0).0,
        });
        Web { shared, entrance }
    }

    /// The same server, which is had here as its http listener reaches it, as it is reached through
    /// `door`, which shows `certificates` if it is encrypted.
    pub(crate) fn through(&self, door: Door, certificates: Option<Arc<Certificates>>) -> Web {
        Web {
            shared: Arc::clone(&self.shared),
            entrance: Arc::new(Entrance {
                door,
                hosts: hosts_of(&self.config, door, self.door().bound.port()),
                certificates,
            }),
        }
    }

    /// The door this server is reached through here.
    pub(crate) fn door(&self) -> Door {
        self.entrance.door
    }

    /// The file (PEM) this door has for a phone that is to trust it: the certificate of the
    /// authority that signed what is shown now. Or why there is none.
    pub(crate) fn to_trust(&self) -> Result<String, String> {
        match &self.entrance.certificates {
            Some(certificates) => certificates.authority(),
            None => Err("this page is not encrypted, so there is nothing to trust".to_string()),
        }
    }

    /// The `Host` values that reach the server through this door; any does when there are none.
    pub(crate) fn hosts(&self) -> &[String] {
        &self.entrance.hosts
    }

    /// A fresh pairing code.
    pub(crate) fn new_pair(&self) -> std::io::Result<String> {
        locked(&self.codes).new_pair(tokio::time::Instant::now())
    }

    /// A fresh link code.
    pub(crate) fn new_link(&self) -> std::io::Result<String> {
        locked(&self.codes).new_link(tokio::time::Instant::now())
    }

    /// Whether the link code `code` is open, without spending it.
    pub(crate) fn link_open(&self, code: &str) -> bool {
        locked(&self.codes).link_open(code, tokio::time::Instant::now())
    }

    /// Check sign-ins against `token` from now on; a token that differs from the one before ends
    /// every open code, as it ends every sign-in.
    pub(crate) fn rekey(&self, token: &Token) {
        self.rekey_value(token.value(), Some(token.info()));
    }

    /// [`Web::rekey`] with the token's value and its description as they are.
    pub(crate) fn rekey_value(&self, value: &str, info: Option<TokenInfo>) {
        let Some(key) = self.key.as_ref() else {
            return;
        };
        // The codes' lock is held across the swap, and a sign-in reads the token under it: a code
        // spent before the swap cannot earn a cookie minted under the new token. The order is
        // always codes, then key; nothing takes them the other way round.
        let mut codes = locked(&self.codes);
        let changed = key.token() != value;
        codes.bind(Some(value));
        key.set(value, info);
        drop(codes);
        if changed {
            self.signed_out.send_modify(|turn| *turn += 1);
        }
    }
}

/// The `Host` values that reach a server on `config`, whose http port is `http`, through `door`: the
/// ones of the loop ([`allowed_hosts`]) and the host of `[web] url`, which the link and the QR code
/// svolder prints carry. A list that is open answers every `Host` already and stays so.
///
/// A name the configuration gives with the http port is this computer's, so at the encrypted door it
/// is one with that door's port as well: whoever listed `pi.lan:8738` reaches `https://pi.lan:8739`.
fn hosts_of(config: &WebConfig, door: Door, http: u16) -> Vec<String> {
    let here = |host: &String| match host.rsplit_once(':') {
        Some((name, port)) if door.tls && port.parse() == Ok(http) => {
            Some(match door.bound.port() {
                // The port a browser leaves out.
                443 => name.to_string(),
                port => format!("{name}:{port}"),
            })
        }
        _ => None,
    };
    let mut named = config.hosts.clone();
    named.extend(config.hosts.iter().filter_map(here));
    let mut hosts = allowed_hosts(door.bound, &named);
    let from_url = config
        .url
        .as_deref()
        .and_then(svolder_ipc::config::normal_origin)
        .and_then(|origin| origin.split_once("://").map(|(_, host)| host.to_string()));
    if !hosts.is_empty() {
        for host in from_url
            .iter()
            .flat_map(|host| [Some(host.clone()), here(host)])
        {
            hosts.extend(host.filter(|host| !hosts.contains(host)));
        }
    }
    hosts
}

/// What a person whose page stands behind a proxy has to know while https is on, for the log: a
/// proxy may answer at `[web] url` ([`WebConfig::https_behind_a_proxy`]), and the sign-in cookie
/// it passes on is kept to https by the proxy's word alone ([`auth`]). The address itself is not
/// repeated, since a person may have written a password into it.
fn proxy_note(config: &WebConfig) -> Option<String> {
    config.https_behind_a_proxy().then(|| {
        "web: https is on, so a proxy that serves the address in `[web] url` has to send \
         `X-Forwarded-Proto: https`: without it a browser may send the sign-in it got there over \
         plain http too"
            .to_string()
    })
}

/// What answers the requests of one listener of `web`, which shows `certificates` if it is
/// encrypted: the router, over the server as it is reached through the [`Door`] the loop puts in
/// each of them. Every request of a loop carries the same door, so the first one makes the router
/// for them all.
fn answering(web: Web, certificates: Option<Arc<Certificates>>) -> Serve<axum::body::Body> {
    let router = OnceLock::new();
    Arc::new(move |request| {
        let router = router.get_or_init(|| {
            let door = request.extensions().get::<Door>();
            router::router(web.through(door.copied().unwrap_or(web.door()), certificates.clone()))
        });
        let answer = router.clone().oneshot(request);
        Box::pin(async move {
            match answer.await {
                Ok(response) => response,
                Err(never) => match never {},
            }
        })
    })
}

/// The daemon's end of the web UI `[web]` describes: serving, or failed to start.
pub struct WebServer {
    config: WebConfig,
    /// What serves, with what the server answers from, or why nothing does.
    state: Result<Running<Web>, String>,
    /// https beside the page, while the section asks for it and the page serves.
    https: Option<Arc<Https>>,
}

impl WebServer {
    /// Start the server `config` describes, handing it the daemon's open `codes`. A token that
    /// cannot be had or an address that cannot be bound is logged (without the token) and leaves
    /// the server failed.
    ///
    /// The token is read and the address bound off the runtime's workers and under
    /// [`http::SETUP_TIMEOUT`], so a source that blocks fails only this server.
    ///
    /// Where `config` asks for https it is on beside the page that serves, with the certificates
    /// svolder keeps in `dir`, its state directory, and not open yet: the caller has it open
    /// ([`Https::again`]) once the server is where others find it, since that can take a while. That
    /// it cannot is https's own state.
    pub async fn start(
        config: &WebConfig,
        fleet: Arc<dyn Fleet>,
        codes: codes::SharedCodes,
        activity: Activity,
        dir: &Path,
    ) -> WebServer {
        let ready = ready("web", config.listen, token_at(config)).await;
        let state = ready.and_then(|(token, listener)| {
            let key = token.as_ref().map(Key::new);
            let assets = Assets::from_env();
            let activity = activity.clone();
            WebServer::launch(config, listener, key, fleet, assets, codes, activity)
        });
        let mut server = WebServer::over(config, state);
        if config.https
            && let Ok(running) = &server.state
        {
            if let Some(note) = proxy_note(config) {
                log::warn(&note);
            }
            server.https = Some(Https::new(running.with.clone(), dir, activity));
        }
        server
    }

    /// Serve on `listener`: spawn the accept loop over the router.
    fn launch(
        config: &WebConfig,
        listener: TcpListener,
        key: Option<Key>,
        fleet: Arc<dyn Fleet>,
        assets: Assets,
        codes: codes::SharedCodes,
        activity: Activity,
    ) -> Result<Running<Web>, String> {
        let addr = listener.local_addr().map_err(|e| e.to_string())?;
        let stop = CancellationToken::new();
        let web = Web::new(config.clone(), addr, fleet, key, assets, codes);
        let task = tokio::spawn(http::accept_loop(
            listener,
            None,
            answering(web.clone(), None),
            stop.clone(),
            "web",
            activity,
        ));
        Ok(Running {
            addr,
            with: web,
            stop,
            task,
        })
    }

    /// The server on `config`, http alone, that stands as `state` says, which the log says too.
    fn over(config: &WebConfig, state: Result<Running<Web>, String>) -> WebServer {
        let server = WebServer {
            config: config.clone(),
            state,
            https: None,
        };
        let line = server.status().line();
        match server.serving() {
            true => log::info(&line),
            false => log::error(&line),
        }
        server
    }

    /// A pairing code from the running server, with its life in seconds; why not otherwise.
    pub fn pair_code(&self) -> Result<(String, u64), String> {
        self.code(Web::new_pair)
    }

    /// A link code from the running server, with its life in seconds; why not otherwise.
    pub fn link_code(&self) -> Result<(String, u64), String> {
        self.code(Web::new_link)
    }

    /// Whether the link code `code` is still open, which spends nothing; why not otherwise.
    pub fn link_open(&self, code: &str) -> Result<bool, String> {
        self.running().map(|web| web.link_open(code))
    }

    /// A code `make` draws from the running server, with its life in seconds; why not otherwise.
    fn code(
        &self,
        make: impl Fn(&Web) -> std::io::Result<String>,
    ) -> Result<(String, u64), String> {
        self.running().and_then(|web| {
            make(web)
                .map(|code| (code, codes::CODE_LIFE.as_secs()))
                .map_err(|e| format!("cannot read random bytes from /dev/urandom: {e}"))
        })
    }

    /// https beside the page, while there is one: serving, or not, and why.
    pub(crate) fn https(&self) -> Option<Arc<Https>> {
        self.https.clone()
    }

    /// The running server's [`Web`]; why not otherwise.
    fn running(&self) -> Result<&Web, String> {
        match &self.state {
            Ok(running) => Ok(&running.with),
            Err(error) => Err(format!(
                "the web UI could not start ({error}); see svolder doctor"
            )),
        }
    }
}

impl Server for WebServer {
    type Config = WebConfig;
    type Status = WebStatus;

    const NAME: &'static str = "web";

    fn off() -> WebStatus {
        WebStatus::Off
    }

    fn config(&self) -> &WebConfig {
        &self.config
    }

    fn serving(&self) -> bool {
        self.state.is_ok()
    }

    fn status(&self) -> WebStatus {
        match &self.state {
            Ok(running) => WebStatus::Listening {
                listen: running.addr,
                auth: self.config.auth,
                writes: self.config.writes,
                guest: self.config.guest,
                https: self.https.as_ref().map(|https| https.status()),
            },
            Err(error) => WebStatus::Failed {
                listen: self.config.listen,
                error: error.clone(),
            },
        }
    }

    /// Where the token the server compares against comes from, and its tail; none for a server
    /// with no token to compare or one that is not serving.
    fn token_info(&self) -> Option<TokenInfo> {
        self.state.as_ref().ok()?.with.key.as_ref()?.info()
    }

    /// What a reload that left the section as it was needs to read the token again, when this
    /// server has a token to replace: a rotated token takes effect at once.
    fn refresher(&self) -> Option<Refresher> {
        let web = self.state.as_ref().ok()?.with.clone();
        Some(Refresher::new(token_at(&self.config)?, move |token| {
            web.rekey(token);
        }))
    }

    async fn stop(self) {
        if let Some(https) = self.https {
            https.stop().await;
        }
        if let Ok(running) = self.state {
            running.stop("web").await;
        }
    }
}

/// Where the token for `config` is read; none with `auth = "none"`.
fn token_at(config: &WebConfig) -> Option<TokenAt> {
    (config.auth == WebAuth::Token).then(|| TokenAt {
        store: Store::WEB,
        file: config.token_file.clone(),
    })
}
