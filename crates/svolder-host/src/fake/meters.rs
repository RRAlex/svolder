// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Meters that hear what the test says sounds.

use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use async_trait::async_trait;

use crate::sounding::{Heard, StreamMeters};

/// Meters that hear what the test says sounds, a report of each stream they are kept on every
/// tenth of a second.
#[derive(Debug, Clone, Default)]
pub struct FakeMeters {
    inner: Arc<Mutex<MetersInner>>,
    /// The reports of the last tenth of a second not taken yet.
    waiting: VecDeque<Heard>,
    /// When the next ones are due.
    due: Option<tokio::time::Instant>,
}

#[derive(Debug, Default)]
struct MetersInner {
    /// The streams that sound.
    loud: Vec<u64>,
    /// The streams the meters are kept on.
    kept: Vec<u64>,
}

impl FakeMeters {
    /// How often each stream is told of, and how much sound a report of a loud one holds.
    const EVERY: Duration = Duration::from_millis(100);

    /// Meters on nothing, in a world where nothing sounds.
    pub fn new() -> Self {
        Self::default()
    }

    /// From now on the streams `serials` sound, and no other.
    pub fn sound(&self, serials: &[u64]) {
        crate::locked(&self.inner).loud = serials.to_vec();
    }

    /// The meter on the stream `serial` ends on its own, as a `pw-record` that died does.
    pub fn end(&self, serial: u64) {
        crate::locked(&self.inner)
            .kept
            .retain(|kept| *kept != serial);
    }

    /// The streams listened to now.
    pub fn kept(&self) -> Vec<u64> {
        crate::locked(&self.inner).kept.clone()
    }
}

#[async_trait]
impl StreamMeters for FakeMeters {
    fn keep(&mut self, serials: &[u64]) {
        crate::locked(&self.inner).kept = serials.to_vec();
    }

    async fn next(&mut self) -> Heard {
        loop {
            if let Some(heard) = self.waiting.pop_front() {
                return heard;
            }
            if self.kept().is_empty() {
                return std::future::pending().await;
            }
            let due = *self
                .due
                .get_or_insert_with(|| tokio::time::Instant::now() + Self::EVERY);
            tokio::time::sleep_until(due).await;
            self.due = None;
            let inner = crate::locked(&self.inner);
            self.waiting.extend(inner.kept.iter().map(|&serial| Heard {
                serial,
                loud: match inner.loud.contains(&serial) {
                    true => Self::EVERY,
                    false => Duration::ZERO,
                },
            }));
        }
    }
}
