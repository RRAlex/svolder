// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Work that is carried out whole whatever becomes of who asked for it.
//!
//! A web request is dropped where it waits when its page is closed, and so is a write of the MQTT
//! bridge when its session ends. A change of several steps (a chain written, started and entered
//! in the state) must not stop between two of them.

use std::future::Future;
use std::task::Poll;

use tokio::task::JoinError;

/// Carry `work` out to its end on a task of its own and give what it answers; a caller that goes
/// away leaves it running. An error is a `work` that panicked, or a runtime that ended first.
///
/// `work` is begun here, before the task exists, so works that wait for the same lock stand in
/// its line in the order they were asked for.
pub(crate) async fn carry_out<T>(
    work: impl Future<Output = T> + Send + 'static,
) -> Result<T, JoinError>
where
    T: Send + 'static,
{
    let mut work = Box::pin(work);
    match futures::poll!(work.as_mut()) {
        Poll::Ready(answer) => Ok(answer),
        Poll::Pending => tokio::spawn(work).await,
    }
}
