// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Fakes of the sources, for tests of what uses them: each answers from what the test
//! gave it and records what it was asked. A clone shares its original's state, so a test
//! keeps one and hands the other to the code under test.

use std::sync::Arc;

use tokio::sync::Notify;

mod capture;
mod eq;
mod meters;
mod players;
mod sink;

pub use capture::{CaptureCall, FakeCapture, FakeFrames, FakeSource};
pub use eq::{ChainCall, FakeChain, FakeParams};
pub use meters::FakeMeters;
pub use players::FakePlayers;
pub use sink::{FakeSink, SinkWrite};

/// Holds a fake in the middle of a call, as a slow program holds the real one: a call that is
/// dropped while it is held never gets past it.
#[derive(Debug, Clone, Default)]
struct Hold {
    held: Arc<std::sync::atomic::AtomicBool>,
    woken: Arc<Notify>,
}

impl Hold {
    fn set(&self, held: bool) {
        self.held.store(held, std::sync::atomic::Ordering::SeqCst);
        self.woken.notify_waiters();
    }

    /// Returns once nothing is held.
    async fn pass(&self) {
        loop {
            let woken = self.woken.notified();
            tokio::pin!(woken);
            woken.as_mut().enable();
            if !self.held.load(std::sync::atomic::Ordering::SeqCst) {
                return;
            }
            woken.await;
        }
    }
}
