// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The web UI's https as a request: `Request::Https`.
//!
//! Every op is a socket client's alone ([`Daemon::https`]): the web UI, the MCP server and the MQTT
//! client reach the daemon through the same [`Daemon::handle_from`], and are refused here before
//! an op is looked at, so no guest and no signed-in browser turns https on or off, has a
//! certificate made, or deletes one.

use std::net::SocketAddr;
use std::sync::{Arc, Mutex, PoisonError};

use svolder_ipc::{CODE_USAGE, Config, HttpsOp, HttpsStatus, Response, WEB_OFF, WebStatus};
use tokio_util::sync::CancellationToken;

use super::{ConfigEdit, Daemon};
use crate::http::blocking;
use crate::web::certificate;
use crate::writer::Origin;

/// What an op that needs https says while it is off.
const HTTPS_OFF: &str = "https is off: `svolder web https on` turns it on";

/// What a refused write calls itself: `Saving the https switch is off: …`.
const WHAT: &str = "the https switch";

impl Daemon {
    /// Answer one `https` op of `origin`'s: refused, with nothing read or written, unless it came
    /// over the socket.
    pub(super) async fn https(&self, origin: Origin, op: HttpsOp) -> Response {
        if origin != Origin::Socket {
            return Response::error(
                CODE_USAGE,
                format!(
                    "https is set up from this computer's terminal, not from {}",
                    origin.who()
                ),
            );
        }
        match op {
            HttpsOp::On { listen, network } => self.https_on(listen, network).await,
            HttpsOp::Off { forget } => self.https_off(forget).await,
            HttpsOp::Renew => self.https_renew().await,
            HttpsOp::Authority => self.https_authority().await,
        }
    }

    /// Write `[web] https = true`, with the address [`Config::https_on`] chooses for `listen` and
    /// `network`, reload, and answer where both servers stand then, as the server switch does
    /// ([`super::server_switch`]). https that takes longer to open than the wait for the reload is
    /// answered as one that does not serve yet, beside a page that does. A status that still has
    /// https elsewhere than the address written is from before a reload that is not done, and is
    /// answered without it. With `[web] enabled = false` the key is written all the same and the
    /// answer is a web UI that is off, as for the guest switch: nothing opens and no certificate is
    /// made.
    async fn https_on(&self, listen: Option<SocketAddr>, network: bool) -> Response {
        let written = Arc::new(Mutex::new(None));
        let stands = Arc::clone(&written);
        let answer = self
            .write_https(Box::new(move |path| {
                let at = Config::https_on(path, listen, network)?;
                *stands.lock().unwrap_or_else(PoisonError::into_inner) = Some(at);
                Ok(())
            }))
            .await;
        match *written.lock().unwrap_or_else(PoisonError::into_inner) {
            Some(at) => without_stale(answer, at),
            None => answer,
        }
    }

    /// Write `[web] https = false`, reload, and answer where both servers stand then.
    ///
    /// With `forget`, svolder's own certificates are deleted after that
    /// ([`crate::web::certificate::forget`]), also when https was off already. The write returns
    /// when its wait for the reload runs out, so that https is closed is seen and not assumed: the
    /// deletion takes `reloading`, under which no server starts or stops, looks at the web UI's
    /// status, and holds the lock until it is done. While the status still has https, or when the
    /// lock is not had within the reload's wait, nothing is deleted, and an error says so and why.
    async fn https_off(&self, forget: bool) -> Response {
        let answer = self
            .write_https(Box::new(|path| {
                Config::update_web(path, |web| web.https = false)
            }))
            .await;
        if !forget || !matches!(answer, Response::ServerSwitch { .. }) {
            return answer;
        }
        match self.forget_certificates().await {
            Ok(()) => self.both_servers(),
            Err(why) => Response::error(
                CODE_USAGE,
                format!(
                    "[web] https = false is written, and svolder's certificate and key are kept: {why}"
                ),
            ),
        }
    }

    /// Delete svolder's own certificates once https is closed, or say why they are kept.
    async fn forget_certificates(&self) -> Result<(), String> {
        let again = "`svolder web https off --forget` deletes them then";
        // Held until the deletion is done: https opens and closes under it alone.
        let Ok(_reloading) = tokio::time::timeout(self.reload_wait, self.reloading.lock()).await
        else {
            return Err(format!("svolder is still reloading; {again}"));
        };
        if self.https_now().is_some() {
            return Err(format!(
                "https is still on, since the reload failed. Its reason is in svolderd's log; once \
                 that is put right, {again}"
            ));
        }
        let asked = CancellationToken::new();
        // A deletion whose turn comes once nobody waits for it is left out.
        let _given_up = asked.clone().drop_guard();
        let dir = self.state_dir.clone();
        let late = "they could not be deleted within";
        blocking(late, move || certificate::forget(&dir, &asked)).await
    }

    /// Make `edit` of the configuration and reload, once the file is known to be writable, and
    /// answer where both servers stand then.
    async fn write_https(&self, edit: ConfigEdit) -> Response {
        let written = match self.config_for_write(WHAT).await {
            Ok(_) => self.edit_then_reload(edit).await,
            Err(why) => Err(why),
        };
        match written {
            Ok(()) => self.both_servers(),
            Err(why) => why.answer(),
        }
    }

    /// Where both servers stand now, as a switch answers it.
    fn both_servers(&self) -> Response {
        Response::ServerSwitch {
            web: self.web.status(),
            mcp: self.mcp.status(),
        }
    }

    /// Have the running web UI show a new certificate from its next connection on
    /// ([`crate::web::https::Https::renew`]), and answer where both servers stand
    /// then. Nothing is written to the configuration and nothing reloads, so open streams go on.
    /// https that is on but failed has no certificates to renew: the refusal is the reason its
    /// status gives.
    async fn https_renew(&self) -> Response {
        let renewed = match self.https_now() {
            Some(https) => https.renew().await,
            None => Err(match self.web.status() {
                WebStatus::Off => WEB_OFF.to_string(),
                failed @ WebStatus::Failed { .. } => failed.line(),
                _ => HTTPS_OFF.to_string(),
            }),
        };
        match renewed {
            Ok(()) => self.both_servers(),
            Err(why) => Response::error(CODE_USAGE, why),
        }
    }

    /// The authority's certificate as [`Response::HttpsAuthority`]. While https serves it is the one
    /// that vouches for what is shown, from memory; otherwise it is read from the disk
    /// ([`certificate::authority`]), so it is had while https is off too once it has been on.
    async fn https_authority(&self) -> Response {
        let shown = self.https_now().and_then(|https| https.shown().ok());
        let found = match shown {
            Some(certificates) => certificates.authority(),
            None => {
                let web = self.config_snapshot().web.clone();
                let dir = self.state_dir.clone();
                let late = "svolder's certificate could not be read within";
                blocking(late, move || certificate::authority(&web, &dir)).await
            }
        };
        match found {
            Ok(certificate) => Response::HttpsAuthority { certificate },
            Err(why) => Response::error(CODE_USAGE, why),
        }
    }
}

/// `answer` without an https status that names another address than `written`: that one is from
/// before the write. Port 0 is one the system picks, so it names nothing to compare.
fn without_stale(mut answer: Response, written: SocketAddr) -> Response {
    if let Response::ServerSwitch {
        web: WebStatus::Listening { https, .. },
        ..
    } = &mut answer
        && let Some(HttpsStatus::Listening { listen, .. } | HttpsStatus::Failed { listen, .. }) =
            https
        && written.port() != 0
        && *listen != written
    {
        *https = None;
    }
    answer
}

#[cfg(test)]
mod tests;
