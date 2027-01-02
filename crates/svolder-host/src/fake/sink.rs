// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! A sink that reads what the test set.

use std::sync::{Arc, Mutex};

use async_trait::async_trait;

use super::Hold;
use crate::sink::{Sink, SinkState};

/// A write a [`FakeSink`] was asked for.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum SinkWrite {
    /// [`Sink::set_volume`], with the volume asked for.
    Volume(f32),
    /// [`Sink::toggle_mute`].
    ToggleMute,
    /// [`Sink::set_mute`], with the mute asked for.
    Mute(bool),
}

/// A sink that reads what the test set and takes the writes it is asked for.
#[derive(Debug, Clone, Default)]
pub struct FakeSink {
    inner: Arc<Mutex<SinkInner>>,
    hold: Hold,
}

#[derive(Debug, Default)]
struct SinkInner {
    state: Option<SinkState>,
    /// What is the default sink once the next read has given `state`.
    next: Option<SinkState>,
    reads: usize,
    writes: Vec<SinkWrite>,
    /// How many steps of the volume are refused before one is taken.
    refused_steps: usize,
}

impl FakeSink {
    /// A sink that reads `state`: `None` is a host with no sink to read (no `wpctl`).
    pub fn new(state: Option<SinkState>) -> Self {
        let sink = Self::default();
        sink.set(state);
        sink
    }

    /// What every read from now on gives.
    pub fn set(&self, state: Option<SinkState>) {
        self.lock().state = state;
    }

    /// What a read would give now, without counting as one.
    pub fn state(&self) -> Option<SinkState> {
        self.lock().state.clone()
    }

    /// Have `next` be the default sink as soon as one more read has given what is there now:
    /// headphones plugged in between a reading and a write.
    pub fn swap_after_read(&self, next: SinkState) {
        self.lock().next = Some(next);
    }

    /// Refuse the next `steps` steps of the volume.
    pub fn refuse_steps(&self, steps: usize) {
        self.lock().refused_steps = steps;
    }

    /// Hold every mute from now on before it is done, as a `wpctl` that has not run yet (`true`),
    /// or let them go on (`false`).
    pub fn hold_mutes(&self, held: bool) {
        self.hold.set(held);
    }

    /// How many times the sink was read.
    pub fn reads(&self) -> usize {
        self.lock().reads
    }

    /// Every write asked for, in order, whether there was a sink to take it or not.
    pub fn writes(&self) -> Vec<SinkWrite> {
        self.lock().writes.clone()
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, SinkInner> {
        crate::locked(&self.inner)
    }
}

#[async_trait]
impl Sink for FakeSink {
    async fn read(&self) -> Option<SinkState> {
        let mut inner = self.lock();
        inner.reads += 1;
        let read = inner.state.clone();
        if let Some(next) = inner.next.take() {
            inner.state = Some(next);
        }
        read
    }

    /// Takes the volume capped to `0.0..=1.0` and rounded to the hundredth `wpctl` is sent.
    async fn set_volume(&self, volume: f32) -> bool {
        let mut inner = self.lock();
        inner.writes.push(SinkWrite::Volume(volume));
        match inner.state.as_mut() {
            Some(state) if volume.is_finite() => {
                state.volume = (volume.clamp(0.0, 1.0) * 100.0).round() / 100.0;
                true
            }
            _ => false,
        }
    }

    /// Takes the step within 0 and 100 %, noted as a write of the volume it leaves.
    async fn step_volume(&self, percent: i16) -> bool {
        let mut inner = self.lock();
        if inner.refused_steps > 0 {
            inner.refused_steps -= 1;
            return false;
        }
        let Some(state) = inner.state.as_mut() else {
            return false;
        };
        let left = (state.volume * 100.0).round() + f32::from(percent);
        state.volume = left.clamp(0.0, 100.0) / 100.0;
        let write = SinkWrite::Volume(state.volume);
        inner.writes.push(write);
        true
    }

    async fn toggle_mute(&self) -> bool {
        let mut inner = self.lock();
        inner.writes.push(SinkWrite::ToggleMute);
        match inner.state.as_mut() {
            Some(state) => {
                state.muted = !state.muted;
                true
            }
            None => false,
        }
    }

    async fn set_mute(&self, muted: bool) -> bool {
        self.hold.pass().await;
        let mut inner = self.lock();
        inner.writes.push(SinkWrite::Mute(muted));
        match inner.state.as_mut() {
            Some(state) => {
                state.muted = muted;
                true
            }
            None => false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dac(volume: f32, muted: bool) -> SinkState {
        SinkState {
            volume,
            muted,
            name: "USB DAC".to_string(),
            target: Some("alsa_output.usb-dac".to_string()),
        }
    }

    #[tokio::test]
    async fn the_fake_sink_reads_what_was_set_and_takes_its_writes() {
        let sink = FakeSink::new(Some(dac(0.54, false)));
        let held = sink.clone();
        assert_eq!(sink.read().await, Some(dac(0.54, false)));
        assert!(sink.set_volume(0.56).await);
        assert!(sink.set_volume(1.2).await);
        assert!(sink.toggle_mute().await);
        assert_eq!(held.state(), Some(dac(1.0, true)));
        assert_eq!(held.reads(), 1);
        assert_eq!(
            held.writes(),
            [
                SinkWrite::Volume(0.56),
                SinkWrite::Volume(1.2),
                SinkWrite::ToggleMute
            ]
        );
    }

    #[tokio::test]
    async fn the_fake_sink_rounds_a_volume_to_the_hundredth_wpctl_is_sent() {
        let sink = FakeSink::new(Some(dac(0.54, false)));
        assert!(sink.set_volume(0.564).await);
        assert_eq!(sink.state().map(|s| s.volume), Some(0.56));
    }

    #[tokio::test]
    async fn without_a_sink_the_fake_records_the_writes_and_takes_none() {
        let sink = FakeSink::new(None);
        assert_eq!(sink.read().await, None);
        assert!(!sink.set_volume(0.5).await);
        assert!(!sink.toggle_mute().await);
        assert_eq!(sink.state(), None);
        assert_eq!(
            sink.writes(),
            [SinkWrite::Volume(0.5), SinkWrite::ToggleMute]
        );
    }
}
