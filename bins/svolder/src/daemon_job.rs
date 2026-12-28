// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! A long job of the daemon, from its start to its end: what the AutoEq import and the virtual
//! speakers' sets ask for alike.
//!
//! Each call opens connections of its own, so nothing else the front end sends waits behind a slow
//! download. The request answers with the job's id, and the end comes on the family's follow
//! stream, which is opened after the start (the stream tells each job's last state first, so a job
//! that has already ended is read all the same). A call that is dropped, or interrupted, while its
//! job runs cancels the job.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use futures::StreamExt;
use svolder_ipc::socket::daemon_version::{RESTART_COMMAND, is_unknown_request};
use svolder_ipc::{
    Client, Event, IpcError, JobEvent, JobId, JobState, Reason, Request, Response,
    request_on_own_connection,
};

use crate::commands::interrupts::Presses;
use crate::reach::daemon_going;
use crate::recovery::{DAEMON_STOPPED, Kind};

/// The longest the start of a job, or a plain request that reaches no network, waits.
pub(crate) const START_WAIT: Duration = Duration::from_secs(15);
/// The longest the follow stream takes to open.
const FOLLOW_WAIT: Duration = Duration::from_secs(10);
/// The longest a cancel is waited for.
const CANCEL_WAIT: Duration = Duration::from_secs(3);
/// The longest the job's end is read after a cancel: a save that was under way runs to its end
/// (the file's lock wait, the write and the reload wait), and then says it saved.
const END_WAIT: Duration = Duration::from_secs(12);

/// A call the daemon did not carry out, in its own words.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Refused {
    /// What went wrong.
    pub message: String,
    /// Why, where the daemon says: `not_listed` is a measurement whose file is not there.
    pub reason: Option<Reason>,
    /// Whether the daemon does not know the request: it is older than this svolder.
    pub too_old: bool,
    /// Whether the caller's interrupt ended the wait and the job was cancelled.
    pub interrupted: bool,
    /// The kind of failure where the conversation with the daemon is what failed: it is not
    /// there, or it is and answers badly or not at all.
    pub connection: Option<Kind>,
}

impl Refused {
    fn words(message: impl Into<String>) -> Refused {
        Refused {
            message: message.into(),
            reason: None,
            too_old: false,
            interrupted: false,
            connection: None,
        }
    }

    /// The daemon is there and the conversation with it failed.
    pub(crate) fn broken(message: impl Into<String>) -> Refused {
        Refused {
            connection: Some(Kind::DaemonError),
            ..Refused::words(message)
        }
    }

    /// The daemon stopped under the call.
    fn stopped(message: impl Into<String>) -> Refused {
        Refused {
            connection: Some(Kind::DaemonStopped),
            ..Refused::words(message)
        }
    }

    /// The refusal for a front end with no `next` line of its own: a daemon too old is told how
    /// to restart.
    pub(crate) fn line(&self) -> String {
        match self.too_old {
            true => format!("{}; run {RESTART_COMMAND}", self.message),
            false => self.message.clone(),
        }
    }
}

/// A family of the daemon's requests that runs jobs, and its own sentences.
pub(crate) struct Family {
    /// Its request's name on the wire.
    pub name: &'static str,
    /// What a daemon that does not know the request cannot do.
    pub purpose: &'static str,
    /// The request that stops a job.
    pub cancel: fn(JobId) -> Request,
    /// The request that opens the stream of its jobs.
    pub follow: Request,
    /// The family's own event of that stream.
    pub event: fn(Event) -> Option<JobEvent>,
    /// The longest a job is waited for.
    pub job_wait: Duration,
    /// The refusal when the stream does not open in time.
    pub not_opened: &'static str,
    /// The refusal when the stream ends before the job does.
    pub ended: &'static str,
    /// The refusal after an interrupt.
    pub interrupted: &'static str,
    /// The refusal of a job that runs longer than `job_wait`.
    pub too_long: &'static str,
}

/// Send `request` to the daemon at `socket` on a connection of its own.
pub(crate) async fn ask(
    socket: &Path,
    request: Request,
    within: Duration,
) -> Result<Response, IpcError> {
    request_on_own_connection(socket, request, Some(within)).await
}

/// Stops the job when dropped while armed: its caller went before it ended.
struct CancelOnDrop {
    socket: PathBuf,
    cancel: Request,
    armed: bool,
}

impl CancelOnDrop {
    /// Stop the job before the caller returns: a CLI's runtime ends at once, and a cancel left to
    /// the task a drop spawns would not go.
    async fn here(&mut self) {
        self.armed = false;
        let _ = ask(&self.socket, self.cancel.clone(), CANCEL_WAIT).await;
    }
}

impl Drop for CancelOnDrop {
    fn drop(&mut self) {
        if !self.armed {
            return;
        }
        let (socket, cancel) = (self.socket.clone(), self.cancel.clone());
        if let Ok(runtime) = tokio::runtime::Handle::try_current() {
            runtime.spawn(async move {
                let _ = ask(&socket, cancel, START_WAIT).await;
            });
        }
    }
}

/// The start of a job, in a task of its own: a caller dropped before the daemon's answer is read
/// still has the job it started stopped, as soon as its id is known and once.
struct Starting {
    socket: PathBuf,
    cancel: fn(JobId) -> Request,
    start: Option<tokio::task::JoinHandle<Result<Response, IpcError>>>,
}

impl Drop for Starting {
    fn drop(&mut self) {
        let Some(start) = self.start.take() else {
            return;
        };
        let (socket, cancel) = (self.socket.clone(), self.cancel);
        if let Ok(runtime) = tokio::runtime::Handle::try_current() {
            runtime.spawn(async move {
                if let Ok(Ok(Response::Job { job })) = start.await {
                    let _ = ask(&socket, cancel(job), START_WAIT).await;
                }
            });
        }
    }
}

impl Family {
    /// A reply that is not the answer the request asks for.
    pub(crate) fn refused(&self, reply: Result<Response, IpcError>) -> Refused {
        let reply = match reply {
            Err(IpcError::Refused(answer)) => Ok(*answer),
            other => other,
        };
        match reply {
            // A daemon from before the family says it does not know the request.
            Ok(Response::Error { code, message, .. })
                if is_unknown_request(None, code, &message, self.name) =>
            {
                Refused {
                    too_old: true,
                    ..Refused::words(crate::reach::too_old_words(None, self.purpose))
                }
            }
            Ok(Response::Error {
                message, reason, ..
            }) => Refused {
                reason,
                ..Refused::words(message)
            },
            Ok(other) => Refused::broken(format!("the daemon answered {other:?}")),
            Err(e) if e.daemon_gone() => Refused::stopped(e.to_string()),
            Err(e) => Refused::broken(e.to_string()),
        }
    }

    /// Send `request` to the daemon at `socket` and read the id of the job it started.
    async fn start(&self, socket: &Path, request: Request) -> Result<JobId, Refused> {
        let owned = socket.to_path_buf();
        let mut starting = Starting {
            socket: owned.clone(),
            cancel: self.cancel,
            start: None,
        };
        let start = starting.start.insert(tokio::spawn(async move {
            ask(&owned, request, START_WAIT).await
        }));
        // The task is left to the guard until it is read, so a drop while it is awaited finds it
        // still there.
        let answer = start.await;
        starting.start = None;
        match answer {
            Ok(Ok(Response::Job { job })) => Ok(job),
            Ok(reply) => Err(self.refused(reply)),
            Err(e) => Err(Refused::words(e.to_string())),
        }
    }

    /// Start the job `request` asks for, wait for its end and give its result. `progress` hears
    /// what the job reports on its way. A press of `interrupt` cancels the job on the daemon, once,
    /// and the call ends as refused, so nothing is kept after the person left.
    pub(crate) async fn job(
        &self,
        socket: &Path,
        request: Request,
        interrupt: Option<Arc<Presses>>,
        progress: &mut (dyn FnMut(serde_json::Value) + Send),
    ) -> Result<serde_json::Value, Refused> {
        let job = self.start(socket, request).await?;
        let mut guard = CancelOnDrop {
            socket: socket.to_path_buf(),
            cancel: (self.cancel)(job),
            armed: true,
        };
        let opened = tokio::time::timeout(FOLLOW_WAIT, async {
            Client::connect(socket)
                .await?
                .stream(self.follow.clone())
                .await
        })
        .await;
        let mut events = match opened {
            Ok(Ok(events)) => events,
            Ok(Err(e)) => {
                guard.here().await;
                return Err(self.refused(Err(e)));
            }
            Err(_) => {
                guard.here().await;
                return Err(Refused::broken(self.not_opened));
            }
        };
        let left = async {
            match &interrupt {
                Some(presses) => presses.next().await,
                None => std::future::pending().await,
            }
        };
        tokio::pin!(left);
        // Reads the stream up to the job's end.
        let mut waiting = Box::pin(tokio::time::timeout(self.job_wait, async {
            while let Some(event) = events.next().await {
                match (self.event)(event).filter(|event| event.job == job) {
                    Some(event) if event.state.is_final() => return Some(event.state),
                    Some(JobEvent {
                        state: JobState::Progress { payload },
                        ..
                    }) => progress(payload),
                    _ => {}
                }
            }
            None
        }));
        // The job's own end wins when both are ready: a job that finished just before the press
        // has kept its result.
        let ended = tokio::select! {
            biased;
            ended = &mut waiting => ended,
            () = &mut left => {
                // Stopped here and now, before the process goes, so the daemon keeps nothing. A
                // cancel that finds the job ended is refused: the end is then read, and says what
                // happened.
                guard.here().await;
                return match tokio::time::timeout(END_WAIT, &mut waiting).await {
                    Ok(Ok(Some(JobState::Done { payload }))) => Ok(payload),
                    _ => Err(Refused {
                        interrupted: true,
                        ..Refused::words(self.interrupted)
                    }),
                };
            }
        };
        let Ok(ended) = ended else {
            guard.here().await;
            return Err(Refused::broken(self.too_long));
        };
        guard.armed = false;
        match ended {
            Some(JobState::Done { payload }) => Ok(payload),
            Some(JobState::Failed { message, reason }) => Err(Refused {
                reason: Some(reason),
                ..Refused::words(message)
            }),
            Some(_) => {
                drop(waiting);
                Err(match daemon_going(&mut events, socket).await {
                    true => Refused::stopped(DAEMON_STOPPED),
                    false => Refused::words("the job was cancelled: another client stopped it"),
                })
            }
            None => Err(Refused::stopped(self.ended)),
        }
    }
}
