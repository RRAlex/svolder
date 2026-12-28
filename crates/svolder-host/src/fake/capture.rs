// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Captures that give what the test pushes.

use std::collections::VecDeque;
use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use tokio::sync::Notify;

use crate::analysis::Frame;
use crate::capture::{Block, Capture, FrameCapture};

/// A start or a stop a [`FakeSource`] was asked for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CaptureCall {
    /// [`Capture::start`], with the sink named.
    Start(String),
    /// [`Capture::stop`].
    Stop,
}

/// A capture that runs when it is started and gives the items the test pushes while it runs.
#[derive(Debug)]
pub struct FakeSource<T> {
    inner: Arc<Mutex<CaptureInner<T>>>,
    /// Woken when an item is pushed or the capture is ended.
    arrived: Arc<Notify>,
}

/// A capture of the blocks the test pushes.
pub type FakeCapture = FakeSource<Block>;

/// A capture of the frames the test pushes.
pub type FakeFrames = FakeSource<Frame>;

impl<T> Clone for FakeSource<T> {
    fn clone(&self) -> Self {
        Self {
            inner: Arc::clone(&self.inner),
            arrived: Arc::clone(&self.arrived),
        }
    }
}

impl<T> Default for FakeSource<T> {
    fn default() -> Self {
        Self {
            inner: Arc::new(Mutex::new(CaptureInner::default())),
            arrived: Arc::default(),
        }
    }
}

#[derive(Debug)]
struct CaptureInner<T> {
    target: Option<String>,
    items: VecDeque<T>,
    /// Whether the running capture ends once its items are taken.
    ending: bool,
    /// Whether a start fails, as one does without `pw-record`.
    refusing: bool,
    calls: Vec<CaptureCall>,
}

impl<T> Default for CaptureInner<T> {
    fn default() -> Self {
        Self {
            target: None,
            items: VecDeque::new(),
            ending: false,
            refusing: false,
            calls: Vec::new(),
        }
    }
}

impl<T> FakeSource<T> {
    /// A capture that runs nothing until it is started.
    pub fn new() -> Self {
        Self::default()
    }

    /// Hand `item` to the running capture, to be given next. Whether a capture was running to
    /// take it: with none, the item is dropped.
    pub fn push(&self, item: T) -> bool {
        let taken = {
            let mut inner = self.lock();
            if inner.target.is_some() {
                inner.items.push_back(item);
                true
            } else {
                false
            }
        };
        self.arrived.notify_one();
        taken
    }

    /// End the running capture on its own, as `pw-record` stopping does: once the items pushed
    /// before are taken, the capture gives `None` and nothing runs.
    pub fn end(&self) {
        {
            let mut inner = self.lock();
            if inner.target.is_some() {
                inner.ending = true;
            }
        }
        self.arrived.notify_one();
    }

    /// Make every start from now on fail (`true`), as one does on a host without
    /// `pw-record`, or succeed again (`false`).
    pub fn refuse(&self, refusing: bool) {
        self.lock().refusing = refusing;
    }

    /// Every start and stop asked for, in order.
    pub fn calls(&self) -> Vec<CaptureCall> {
        self.lock().calls.clone()
    }

    fn begin(&self, sink: &str) -> bool {
        let mut inner = self.lock();
        inner.calls.push(CaptureCall::Start(sink.to_string()));
        if sink.trim().is_empty() || inner.refusing {
            inner.halt();
            return false;
        }
        if inner.target.as_deref() != Some(sink) {
            inner.halt();
            inner.target = Some(sink.to_string());
        }
        true
    }

    fn cease(&self) {
        let mut inner = self.lock();
        inner.calls.push(CaptureCall::Stop);
        inner.halt();
    }

    fn captured(&self) -> Option<String> {
        self.lock().target.clone()
    }

    async fn taken(&self) -> Option<T> {
        loop {
            {
                let mut inner = self.lock();
                if inner.target.is_some() {
                    if let Some(item) = inner.items.pop_front() {
                        return Some(item);
                    }
                    if inner.ending {
                        inner.halt();
                        return None;
                    }
                }
            }
            // A push between the look above and this wait leaves its wake-up stored, so the
            // wait ends at once and the loop looks again.
            self.arrived.notified().await;
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, CaptureInner<T>> {
        crate::locked(&self.inner)
    }
}

impl<T> CaptureInner<T> {
    fn halt(&mut self) {
        self.target = None;
        self.items.clear();
        self.ending = false;
    }
}

#[async_trait]
impl Capture for FakeCapture {
    fn start(&mut self, sink: &str) -> bool {
        self.begin(sink)
    }

    fn stop(&mut self) {
        self.cease();
    }

    fn target(&self) -> Option<String> {
        self.captured()
    }

    async fn next_block(&mut self) -> Option<Block> {
        self.taken().await
    }
}

#[async_trait]
impl FrameCapture for FakeFrames {
    fn start(&mut self, sink: &str) -> bool {
        self.begin(sink)
    }

    fn stop(&mut self) {
        self.cease();
    }

    fn target(&self) -> Option<String> {
        self.captured()
    }

    async fn next_frame(&mut self) -> Option<Frame> {
        self.taken().await
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;
    use crate::fft::BANDS;

    fn block(level: f32) -> Block {
        Block {
            bands: [level; BANDS],
            left: level,
            right: level,
            levels: Default::default(),
        }
    }

    /// Whether `next_block` still has nothing after a moment.
    async fn nothing_comes(capture: &mut FakeCapture) -> bool {
        tokio::time::timeout(Duration::from_millis(50), capture.next_block())
            .await
            .is_err()
    }

    /// What `next_block` gives, which a case expects at once.
    async fn given(capture: &mut FakeCapture) -> Option<Block> {
        tokio::time::timeout(Duration::from_secs(1), capture.next_block())
            .await
            .expect("next_block gave nothing")
    }

    #[tokio::test]
    async fn the_fake_capture_gives_the_blocks_pushed_while_it_runs() {
        let mut capture = FakeCapture::new();
        let held = capture.clone();
        assert!(!held.push(block(0.1)), "nothing runs to take it");
        assert!(capture.start("alsa_output.usb-dac"));
        assert_eq!(capture.target().as_deref(), Some("alsa_output.usb-dac"));
        assert!(held.push(block(0.5)));
        assert_eq!(given(&mut capture).await, Some(block(0.5)));
        assert!(nothing_comes(&mut capture).await);
        capture.stop();
        assert_eq!(capture.target(), None);
        assert!(nothing_comes(&mut capture).await);
        assert_eq!(
            held.calls(),
            [
                CaptureCall::Start("alsa_output.usb-dac".to_string()),
                CaptureCall::Stop
            ]
        );
    }

    #[tokio::test]
    async fn a_block_pushed_while_the_capture_waits_is_given_at_once() {
        let mut capture = FakeCapture::new();
        let held = capture.clone();
        assert!(capture.start("hdmi-out"));
        let waiting = tokio::spawn(async move { capture.next_block().await });
        tokio::task::yield_now().await;
        assert!(held.push(block(0.7)));
        let given = tokio::time::timeout(Duration::from_secs(1), waiting)
            .await
            .expect("the block was given")
            .unwrap();
        assert_eq!(given, Some(block(0.7)));
    }

    #[tokio::test]
    async fn an_ended_capture_gives_its_last_blocks_then_none_once() {
        let mut capture = FakeCapture::new();
        let held = capture.clone();
        assert!(capture.start("hdmi-out"));
        assert!(held.push(block(0.3)));
        held.end();
        assert_eq!(given(&mut capture).await, Some(block(0.3)));
        assert_eq!(given(&mut capture).await, None);
        assert_eq!(capture.target(), None);
        assert!(nothing_comes(&mut capture).await);
    }

    #[tokio::test]
    async fn the_fake_capture_refuses_no_sink_and_a_refused_start() {
        let mut capture = FakeCapture::new();
        assert!(!capture.start(""));
        capture.refuse(true);
        assert!(!capture.start("hdmi-out"));
        assert_eq!(capture.target(), None);
        capture.refuse(false);
        assert!(capture.start("hdmi-out"));
        assert_eq!(capture.target().as_deref(), Some("hdmi-out"));
    }

    #[tokio::test]
    async fn starting_the_same_sink_goes_on_and_another_replaces_it() {
        let mut capture = FakeCapture::new();
        let held = capture.clone();
        assert!(capture.start("hdmi-out"));
        assert!(held.push(block(0.2)));
        assert!(capture.start("hdmi-out"));
        assert_eq!(given(&mut capture).await, Some(block(0.2)));
        assert!(held.push(block(0.4)));
        assert!(capture.start("alsa_output.usb-dac"));
        assert!(
            nothing_comes(&mut capture).await,
            "a block of the other sink was kept"
        );
        assert_eq!(capture.target().as_deref(), Some("alsa_output.usb-dac"));
    }

    #[tokio::test]
    async fn the_fake_frames_capture_gives_the_frames_pushed_while_it_runs() {
        let frame = Frame {
            capture_ms: 7,
            left: [3; 240],
            right: [4; 240],
            levels: [1, 2, 3, 4],
            beat: true,
            bpm: Some(120),
            phase: 9,
            wave: [0; crate::WAVE_LEN],
        };
        let mut capture = FakeFrames::new();
        let held = capture.clone();
        assert!(!held.push(frame), "nothing runs yet");
        assert!(capture.start("alsa_output.usb-dac"));
        assert!(held.push(frame));
        assert_eq!(capture.next_frame().await, Some(frame));
        assert!(held.push(frame));
        held.end();
        assert_eq!(capture.next_frame().await, Some(frame));
        assert_eq!(capture.next_frame().await, None);
        assert_eq!(capture.target(), None);
        assert_eq!(
            held.calls(),
            [CaptureCall::Start("alsa_output.usb-dac".to_string())]
        );
    }
}
