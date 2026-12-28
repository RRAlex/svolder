// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! A route that starts a job in the daemon: it follows the job inside the daemon's own stream and
//! waits for its end, no longer than its family's [`Jobs::wait`], and cancels the job when the HTTP
//! client goes (the handler's future is dropped) or the wait runs out; no event reaches the page.

use std::sync::Arc;
use std::time::Duration;

use axum::response::Response;
use futures::StreamExt;
use hyper::StatusCode;
use svolder_ipc::{CODE_USAGE, Event, JobEvent, JobId, JobState, Request, Response as Answer};

use crate::fleet::Fleet;
use crate::web::Web;
use crate::web::router::{error, refusal};

/// A family of the daemon's jobs, as a route starts and follows them.
pub(super) struct Jobs {
    /// The request whose stream carries the family's events.
    pub(super) follow: Request,
    /// The request that cancels a job.
    pub(super) cancel: fn(JobId) -> Request,
    /// The job an event of the stream is about, if it is of this family.
    pub(super) event: fn(Event) -> Option<JobEvent>,
    /// The longest a route waits for a job.
    pub(super) wait: Duration,
    /// The words of a job that took longer.
    pub(super) too_long: &'static str,
}

/// Cancels a job when dropped while armed: the HTTP client went before the job ended.
struct CancelOnDrop {
    fleet: Arc<dyn Fleet>,
    cancel: fn(JobId) -> Request,
    job: JobId,
    armed: bool,
}

impl Drop for CancelOnDrop {
    fn drop(&mut self) {
        if !self.armed {
            return;
        }
        let (fleet, cancel) = (Arc::clone(&self.fleet), (self.cancel)(self.job));
        if let Ok(runtime) = tokio::runtime::Handle::try_current() {
            runtime.spawn(async move {
                let _ = fleet.request(cancel).await;
            });
        }
    }
}

impl Jobs {
    /// Start the job `request` asks for, wait for its end, and give its result.
    pub(super) async fn run(
        self,
        web: &Web,
        request: Request,
    ) -> Result<serde_json::Value, Response> {
        let job = match web.fleet.request(request).await {
            Answer::Job { job } => job,
            other => return Err(refusal(other)),
        };
        let mut guard = CancelOnDrop {
            fleet: Arc::clone(&web.fleet),
            cancel: self.cancel,
            job,
            armed: true,
        };
        let mut events = web
            .fleet
            .stream(self.follow)
            .await
            .map_err(|refused| refusal(*refused))?;
        let ended = tokio::time::timeout(self.wait, async {
            while let Some(event) = events.next().await {
                if let Some(event) = (self.event)(event)
                    && event.job == job
                    && event.state.is_final()
                {
                    return Some(event.state);
                }
            }
            None
        })
        .await
        .map_err(|_| error(StatusCode::GATEWAY_TIMEOUT, self.too_long))?
        .ok_or_else(|| error(StatusCode::BAD_GATEWAY, "the daemon's job stream ended"))?;
        guard.armed = false;
        match ended {
            JobState::Done { payload } => Ok(payload),
            JobState::Failed { message, reason } => Err(refusal(
                Answer::error(CODE_USAGE, message).with_reason(reason),
            )),
            _ => Err(error(
                StatusCode::CONFLICT,
                "the job was cancelled: another client stopped it, or the daemon is stopping",
            )),
        }
    }
}
