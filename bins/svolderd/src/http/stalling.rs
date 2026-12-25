// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! A stream whose writes give up on a peer that has stopped reading. hyper limits how long a
//! request's head may take and not how long its answer may, and the system keeps a connection
//! open for as long as the other end acknowledges it, however little it reads.
//!
//! That a write has to wait says little of the peer: the system lets a writer go on only once
//! about a third of its send buffer is free, which can be a megabyte and more. So while a write
//! waits, what the peer has yet to take is looked at ([`Untaken`]), and only a peer that has taken
//! none of it for the whole limit is given up on. It is the peer's system that takes, into a
//! buffer of its own, and once that has filled up it asks for more only when a part of it is free
//! again: a reader slow enough to need longer than the limit for that part reads as a stopped one.

use std::io;
use std::os::fd::AsRawFd;
use std::pin::Pin;
use std::task::{Context, Poll, ready};
use std::time::Duration;

use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use tokio::net::TcpStream;
use tokio::time::{Instant, Sleep};

/// How many times within the limit a write that waits looks at what its peer has taken: a peer
/// that has stopped is given up on at most this part of the limit late.
const LOOKS: u32 = 30;

/// A stream that knows how much of what was written to it the peer has yet to take.
pub(super) trait Untaken {
    /// The bytes written that the peer's system has not acknowledged.
    fn untaken(&self) -> usize;
}

impl Untaken for TcpStream {
    /// 0 when the system does not say, which reads as a peer that takes nothing.
    fn untaken(&self) -> usize {
        let mut bytes: libc::c_int = 0;
        // SAFETY: the descriptor is the stream's own and open while it is borrowed, and the
        // request (`SIOCOUTQ` by its other name) writes one int to the pointer it is given.
        let told = unsafe { libc::ioctl(self.as_raw_fd(), libc::TIOCOUTQ, &raw mut bytes) };
        match told {
            0 => usize::try_from(bytes).unwrap_or(0),
            _ => 0,
        }
    }
}

/// `inner`, whose write fails with [`io::ErrorKind::TimedOut`] once it has waited while the peer
/// took nothing for `limit`.
pub(super) struct Stalling<S> {
    inner: S,
    limit: Duration,
    /// The wait of the write that is held up now.
    stuck: Option<Stuck>,
}

/// A write that waits.
struct Stuck {
    /// What the peer had yet to take at the last look.
    untaken: usize,
    /// Since when that has not become less.
    since: Instant,
    /// The end of the time to the next look.
    look: Pin<Box<Sleep>>,
}

impl<S: Untaken> Stalling<S> {
    pub(super) fn new(inner: S, limit: Duration) -> Self {
        Stalling {
            inner,
            limit,
            stuck: None,
        }
    }

    /// The answer to a write the inner stream answered with `wrote`: one that went through ends
    /// the wait, and one held up fails once the peer has taken nothing for the limit.
    fn held_up(
        &mut self,
        cx: &mut Context<'_>,
        wrote: Poll<io::Result<usize>>,
    ) -> Poll<io::Result<usize>> {
        if wrote.is_ready() {
            self.stuck = None;
            return wrote;
        }
        let step = self.limit / LOOKS;
        let stuck = self.stuck.get_or_insert_with(|| Stuck {
            untaken: self.inner.untaken(),
            since: Instant::now(),
            look: Box::pin(tokio::time::sleep(step)),
        });
        loop {
            ready!(stuck.look.as_mut().poll(cx));
            let (untaken, now) = (self.inner.untaken(), Instant::now());
            if untaken < stuck.untaken {
                stuck.untaken = untaken;
                stuck.since = now;
            } else if now - stuck.since >= self.limit {
                return Poll::Ready(Err(io::ErrorKind::TimedOut.into()));
            }
            stuck.look.as_mut().reset(now + step);
        }
    }
}

impl<S: AsyncRead + Unpin> AsyncRead for Stalling<S> {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        Pin::new(&mut self.inner).poll_read(cx, buf)
    }
}

impl<S: AsyncWrite + Untaken + Unpin> AsyncWrite for Stalling<S> {
    fn poll_write(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<io::Result<usize>> {
        let wrote = Pin::new(&mut self.inner).poll_write(cx, buf);
        self.held_up(cx, wrote)
    }

    fn poll_write_vectored(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        bufs: &[io::IoSlice<'_>],
    ) -> Poll<io::Result<usize>> {
        let wrote = Pin::new(&mut self.inner).poll_write_vectored(cx, bufs);
        self.held_up(cx, wrote)
    }

    fn is_write_vectored(&self) -> bool {
        self.inner.is_write_vectored()
    }

    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.inner).poll_flush(cx)
    }

    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.inner).poll_shutdown(cx)
    }
}

#[cfg(test)]
mod tests;
