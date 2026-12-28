// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The web UI's second door: https beside a page that serves over http.
//!
//! [`Https`] belongs to a [`WebServer`](super::WebServer) whose `[web] https` is on and whose http
//! page serves, and closes with it. It never touches the http page: whatever keeps https from
//! opening is a state of its own ([`Https::status`]), said in the log each time it changes. While
//! https is off none of this exists, so nothing is read, written, bound or run for it.
//!
//! Opening is two steps: the certificates, then the address. It starts once the page is where the
//! daemon finds it, so what asks where the web UI stands, or for a code, never waits for it
//! ([`Https::again`]). What failed is tried again every [`TRY_EVERY`] and at each reload, and what
//! serves looks at its certificate every [`LOOK_EVERY`] and at each reload.
//!
//! Work on the certificates blocks, so it runs off the runtime's workers and is waited for no longer
//! than [`SETUP_TIMEOUT`]. A thread cannot be stopped, so it may outlive the wait (the person's files
//! on a mount that hangs). It holds the turn for as long as it runs, and nobody starts another then.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, SystemTime};

use svolder_ipc::config::WebAuth;
use svolder_ipc::{HTTPS_OPENING, HttpsStatus};
use tokio::net::TcpListener;
use tokio::sync::OwnedMutexGuard;
use tokio::task::JoinHandle;
use tokio_util::sync::CancellationToken;

use super::certificate::Certificates;
use super::{Web, answering};
use crate::activity::Activity;
use crate::http::{self, SETUP_TIMEOUT, blocking};
use crate::locks::locked;
use crate::log;

/// How often a certificate that is shown is looked at again.
const LOOK_EVERY: Duration = Duration::from_secs(60 * 60);

/// How often https that could not open tries again: a clock that is set or a port that is free
/// again opens it without anybody asking.
const TRY_EVERY: Duration = Duration::from_secs(60);

/// What work answers that https closed under.
const CLOSED: &str = "https was turned off meanwhile";

/// What is said of a new certificate whose making broke off.
const NOT_MADE: &str = "the new certificate could not be made: the step failed unexpectedly";

/// What is answered while the thread of an earlier step still runs past its time.
const BUSY: &str = "the last look at the certificate has not ended yet";

/// What tells the time.
type Clock = Arc<dyn Fn() -> SystemTime + Send + Sync>;

/// The turn at the certificates.
type Turn = OwnedMutexGuard<()>;

/// Where https stands.
enum Stands {
    Serving {
        /// The address it is bound to.
        listen: std::net::SocketAddr,
        certificates: Arc<Certificates>,
        /// The accept loop.
        task: JoinHandle<()>,
    },
    /// It is on and does not serve, and why.
    Failed(String),
}

/// https beside one http page, from the page's start to its stop.
pub(crate) struct Https {
    /// The server as its http listener reaches it.
    web: Web,
    /// svolder's state directory, where the certificates of its own are kept.
    dir: PathBuf,
    activity: Activity,
    clock: Clock,
    /// Cancelled as https closes: it ends the accept loop and the looks, and work on the
    /// certificates whose turn comes after it writes nothing.
    stop: CancellationToken,
    /// The certificates, once they could be opened. They stay while the address cannot be bound.
    certificates: OnceLock<Arc<Certificates>>,
    stands: Mutex<Stands>,
    /// The turn at opening, looking and renewing. It goes along to the thread that does the work and
    /// comes back with what the work gave.
    turn: Arc<tokio::sync::Mutex<()>>,
    /// Whether the thread that holds the turn was given up on.
    late: AtomicBool,
    /// Held from the end of the work on the certificates to what comes of it: the address bound, the
    /// state, the log line. [`Https::stop`] waits for it.
    settling: tokio::sync::Mutex<()>,
}

impl Https {
    /// https beside the page of `web`, with the certificates kept in `dir`: on, and not open yet. The
    /// caller has it open with [`Https::again`] once the page can be found.
    pub(super) fn new(web: Web, dir: &Path, activity: Activity) -> Arc<Https> {
        Https::by(web, dir, activity, Arc::new(SystemTime::now))
    }

    /// [`Https::new`] by `clock`.
    fn by(web: Web, dir: &Path, activity: Activity, clock: Clock) -> Arc<Https> {
        let https = Arc::new(Https {
            web,
            dir: dir.to_path_buf(),
            activity,
            clock,
            stop: CancellationToken::new(),
            certificates: OnceLock::new(),
            stands: Mutex::new(Stands::Failed(HTTPS_OPENING.to_string())),
            turn: Arc::default(),
            late: AtomicBool::new(false),
            settling: tokio::sync::Mutex::new(()),
        });
        tokio::spawn(Arc::clone(&https).keep());
        https
    }

    /// Look at the certificate or try to open, each in its time, until https closes.
    async fn keep(self: Arc<Self>) {
        loop {
            let wait = match self.shown() {
                Ok(_) => LOOK_EVERY,
                Err(_) => TRY_EVERY,
            };
            tokio::select! {
                () = self.stop.cancelled() => return,
                () = tokio::time::sleep(wait) => {}
            }
            self.again().await;
        }
    }

    /// Bring https to where it should be: look at the certificate that is shown, or try once more to
    /// open what did not. The state says what came of it. A look that finds the last one still
    /// running leaves everything as it is.
    pub(crate) async fn again(&self) {
        let Ok(turn) = self.turn().await else {
            return;
        };
        let opened = match self.certificates.get() {
            Some(certificates) => {
                let (certificates, now) = (Arc::clone(certificates), (self.clock)());
                let work = move || certificates.look(now);
                self.off_thread(turn, "it was not done within", work).await
            }
            None => self.open(turn).await,
        };
        let _settling = self.settling.lock().await;
        if self.stop.is_cancelled() {
            return;
        }
        let serves = self.shown().is_ok();
        match opened {
            Ok(_) if serves => {}
            Ok((turn, ())) => self.bind(turn).await,
            Err(why) if serves => {
                log::warn(&format!("https: a look at the certificate failed: {why}"));
            }
            Err(why) => self.fail(why),
        }
    }

    /// Have the certificates opened, in the turn it gives back. Work that outlives the wait for it
    /// is told that nobody waits any more.
    async fn open(&self, turn: Turn) -> Result<(Turn, ()), String> {
        let asked = self.stop.child_token();
        let given_up = asked.clone().drop_guard();
        let (config, dir, now) = (self.web.config.clone(), self.dir.clone(), (self.clock)());
        let work = move || Certificates::open(&config, &dir, now, &asked);
        let late = "the certificate was not ready within";
        let (turn, opened) = self.off_thread(turn, late, work).await?;
        let _ = self.certificates.set(Arc::new(opened?));
        given_up.disarm();
        Ok((turn, ()))
    }

    /// Bind the address and serve on it with the certificates that are open.
    async fn bind(&self, _turn: Turn) {
        let config = &self.web.config;
        let open = config.auth == WebAuth::None;
        let late = "the address could not be opened within";
        // Not cut short by the stop, which waits for this: the port is free again once it is done.
        match http::prepare(late, config.https_listen, open, || Ok(None::<()>)).await {
            Ok((_, listener)) => self.serve(listener),
            Err(why) => self.fail(why),
        }
    }

    /// Serve on `listener`, unless https has closed meanwhile.
    fn serve(&self, listener: TcpListener) {
        let Some(certificates) = self.certificates.get() else {
            return;
        };
        let listen = match listener.local_addr() {
            Ok(listen) => listen,
            Err(e) => return self.fail(e.to_string()),
        };
        let line = {
            let mut stands = locked(&self.stands);
            if self.stop.is_cancelled() {
                return;
            }
            let task = tokio::spawn(http::accept_loop(
                listener,
                Some(certificates.shown()),
                answering(self.web.clone(), Some(Arc::clone(certificates))),
                self.stop.clone(),
                "https",
                self.activity.clone(),
            ));
            *stands = Stands::Serving {
                listen,
                certificates: Arc::clone(certificates),
                task,
            };
            self.said_of(&stands).line()
        };
        log::info(&line);
    }

    /// Stand as failed because of `why`, unless https has closed. The log says it once for as long
    /// as the reason is the same.
    fn fail(&self, why: String) {
        let line = {
            let mut stands = locked(&self.stands);
            let known = matches!(&*stands, Stands::Failed(said) if *said == why);
            if known || self.stop.is_cancelled() {
                return;
            }
            *stands = Stands::Failed(why);
            self.said_of(&stands).line()
        };
        log::error(&line);
    }

    /// The turn at the certificates, or that it is not to be had: at once while the thread that
    /// holds it was given up on.
    async fn turn(&self) -> Result<Turn, String> {
        let turn = Arc::clone(&self.turn);
        if self.late.load(Ordering::Relaxed) && turn.try_lock().is_err() {
            return Err(BUSY.to_string());
        }
        let turn = tokio::time::timeout(SETUP_TIMEOUT, turn.lock_owned())
            .await
            .map_err(|_| BUSY.to_string())?;
        self.late.store(false, Ordering::Relaxed);
        Ok(turn)
    }

    /// What `work` gives, run off the runtime's workers with `turn`, which comes back with it. An
    /// error is one of the wait alone: it ran out, which `late` says ([`blocking`]), or https closed.
    /// The thread goes on then, and has the turn until it is done.
    async fn off_thread<T: Send + 'static>(
        &self,
        turn: Turn,
        late: &str,
        work: impl FnOnce() -> T + Send + 'static,
    ) -> Result<(Turn, T), String> {
        let done = tokio::select! {
            biased;
            () = self.stop.cancelled() => Err(CLOSED.to_string()),
            done = blocking(late, move || { let gave = work(); Ok((turn, gave)) }) => done,
        };
        if done.is_err() {
            self.late.store(true, Ordering::Relaxed);
        }
        done
    }

    /// The certificates that are shown, or why https shows none.
    pub(crate) fn shown(&self) -> Result<Arc<Certificates>, String> {
        match &*locked(&self.stands) {
            Stands::Serving { certificates, .. } => Ok(Arc::clone(certificates)),
            Stands::Failed(why) => Err(why.clone()),
        }
    }

    /// Show a new certificate of svolder's own from the next connection on, or say why not:
    /// [`Certificates::renew`]'s reasons, or the one https does not serve for.
    ///
    /// A set that is being written cannot be taken back, so one that takes longer than
    /// [`SETUP_TIMEOUT`] is still shown once it is ready. The answer then is an error that says so,
    /// and the log says what came of it.
    pub(crate) async fn renew(self: &Arc<Self>) -> Result<(), String> {
        let certificates = self.shown().map_err(|why| {
            format!("https is on and does not serve, so there is nothing to renew: {why}")
        })?;
        let turn = self.turn().await?;
        let making = tokio::spawn(Arc::clone(self).show_another(certificates, turn));
        match tokio::time::timeout(SETUP_TIMEOUT, making).await {
            Ok(made) => made.unwrap_or_else(|_| Err(NOT_MADE.to_string())),
            Err(_) => {
                self.late.store(true, Ordering::Relaxed);
                Err(format!(
                    "the new certificate was not ready within {} s and is still being made: \
                     svolderd's log says once the page shows it, or why it does not",
                    SETUP_TIMEOUT.as_secs()
                ))
            }
        }
    }

    /// Have `certificates` make and show a new set, however long that takes, and say in the log what
    /// came of it, unless https closed meanwhile. The turn is held until then.
    async fn show_another(
        self: Arc<Self>,
        certificates: Arc<Certificates>,
        _turn: Turn,
    ) -> Result<(), String> {
        let now = (self.clock)();
        let work = move || {
            let made = certificates.renew(now);
            made.map(|()| certificates.info().last_day)
        };
        let made = tokio::task::spawn_blocking(work).await;
        let made = made.unwrap_or_else(|_| Err(NOT_MADE.to_string()));
        if !self.stop.is_cancelled() {
            match &made {
                Ok(day) => log::info(&format!("https: shows a new certificate, until {day}")),
                Err(why) => log::warn(&format!("https: shows no new certificate: {why}")),
            }
        }
        made.map(|_| ())
    }

    /// Where https stands, for the status.
    pub(super) fn status(&self) -> HttpsStatus {
        self.said_of(&locked(&self.stands))
    }

    /// `stands` as the status and the log say it.
    fn said_of(&self, stands: &Stands) -> HttpsStatus {
        match stands {
            Stands::Serving {
                listen,
                certificates,
                ..
            } => HttpsStatus::Listening {
                listen: *listen,
                certificate: certificates.info(),
            },
            Stands::Failed(why) => HttpsStatus::Failed {
                listen: self.web.config.https_listen,
                error: why.clone(),
            },
        }
    }

    /// Close https: its port is free, its connections are gone and it says and opens nothing more
    /// when this returns. Work on the certificates that has begun is not waited for, and shows
    /// nothing any more; who deletes them waits for it ([`super::certificate::forget`]).
    pub(super) async fn stop(&self) {
        self.stop.cancel();
        let closed = Stands::Failed(CLOSED.to_string());
        let was = std::mem::replace(&mut *locked(&self.stands), closed);
        if let Stands::Serving { task, .. } = was {
            let _ = task.await;
            log::info("https: stopped");
        }
        drop(self.settling.lock().await);
    }
}

#[cfg(test)]
mod tests;
