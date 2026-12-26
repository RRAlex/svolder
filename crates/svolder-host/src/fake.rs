// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Fakes of the sources, for tests of what uses them: each answers from what the test
//! gave it and records what it was asked. A clone shares its original's state, so a test
//! keeps one and hands the other to the code under test.

use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use async_trait::async_trait;
use futures::stream::StreamExt;
use tokio::sync::{Notify, watch};

use crate::analysis::Frame;
use crate::capture::{Block, Capture, FrameCapture};
use crate::eq::live::set_param_line;
use crate::eq::{
    ApplyRequest, Chain, EqFailure, HostEqState, LiveNode, Manager, Params, Route,
    Status as EqStatus, played_preamp,
};
use crate::players::{Button, Changes, NowPlaying, Players, Status};
use crate::route::SinkLevel;
use crate::sink::{Sink, SinkState};
use crate::sounding::{Heard, StreamMeters};

/// A loudness section that changes nothing, on both sections: what a chain's config holds.
const LOUDNESS_IDENTITY: [[f64; 5]; 2] = [[1.0, 0.0, 0.0, 0.0, 0.0]; 2];

/// The tube node's controls at the stock settings, off: what a chain's config holds.
fn tube_node_params() -> Vec<(String, f64)> {
    let stock = crate::eq::TubeSettings::default().ports(false);
    crate::eq::live::tube_params(&stock, None)
}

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

/// A sink that reads what the test set and takes the writes it is asked for.
#[derive(Debug, Clone, Default)]
pub struct FakeSink {
    inner: Arc<Mutex<SinkInner>>,
    hold: Hold,
}

#[derive(Debug, Default)]
struct SinkInner {
    state: Option<SinkState>,
    reads: usize,
    writes: Vec<SinkWrite>,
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
        inner.state.clone()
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

/// Players that follow what the test set and record the presses they are asked for.
#[derive(Debug, Clone)]
pub struct FakePlayers {
    /// Where the changes are sent from, until the players are lost.
    sender: Arc<Mutex<Option<watch::Sender<Option<NowPlaying>>>>>,
    /// What the followed player plays, which outlives the sender.
    now: watch::Receiver<Option<NowPlaying>>,
    presses: Arc<Mutex<Vec<Button>>>,
    /// Whether a press turns the status over as a real player's would.
    answers: bool,
}

impl FakePlayers {
    /// Players following `now`: `None` is a bus with no player on it.
    pub fn new(now: Option<NowPlaying>) -> Self {
        let (sender, now) = watch::channel(now);
        Self {
            sender: Arc::new(Mutex::new(Some(sender))),
            now,
            presses: Arc::default(),
            answers: false,
        }
    }

    /// The same players, answering presses as a real player does: [`Button::Play`] makes the
    /// followed player `Playing` and [`Button::Pause`] makes it `Paused`, the change sent on
    /// [`Players::changes`], its position held where it stood. Previous and next change
    /// nothing.
    pub fn answering(mut self) -> Self {
        self.answers = true;
        self
    }

    /// What the followed player plays from now on, sent on [`Players::changes`] when it differs
    /// from what it played before. Once the players are lost, nothing.
    pub fn set(&self, now: Option<NowPlaying>) {
        if let Some(sender) = crate::locked(&self.sender).as_ref() {
            send_changed(sender, now);
        }
    }

    /// Lose the players, as `Mpris` does when the bus goes away: what is followed becomes
    /// `None` (sent as a last change when it was not already), every change stream ends, and
    /// nothing is followed again.
    pub fn lose(&self) {
        if let Some(sender) = crate::locked(&self.sender).take() {
            send_changed(&sender, None);
        }
    }

    /// Every press asked for, in order, whether a player was there to take it or not.
    pub fn presses(&self) -> Vec<Button> {
        crate::locked(&self.presses).clone()
    }
}

#[async_trait]
impl Players for FakePlayers {
    fn now_playing(&self) -> Option<NowPlaying> {
        self.now.borrow().clone()
    }

    fn changes(&self) -> Changes {
        let mut now = self.now.clone();
        now.mark_unchanged();
        futures::stream::unfold(now, |mut now| async move {
            now.changed().await.ok()?;
            let playing = now.borrow_and_update().clone();
            Some((playing, now))
        })
        .boxed()
    }

    async fn press(&self, button: Button) -> bool {
        crate::locked(&self.presses).push(button);
        if self.answers
            && let Some(sender) = crate::locked(&self.sender).as_ref()
        {
            sender.send_if_modified(|playing| answer(playing.as_mut(), button));
        }
        self.now.borrow().is_some()
    }
}

/// What a player does on `button`: play and pause turn its status over, holding the position
/// where it stood (a pause counts the time played since the position was read). Whether
/// anything changed.
fn answer(playing: Option<&mut NowPlaying>, button: Button) -> bool {
    let Some(playing) = playing else {
        return false;
    };
    let status = match button {
        Button::Play => Status::Playing,
        Button::Pause => Status::Paused,
        Button::Previous | Button::Next => return false,
    };
    if playing.status == status {
        return false;
    }
    let now_ms = crate::players::unix_ms();
    if let Some(progress) = playing.progress.as_mut() {
        if playing.status == Status::Playing {
            let played_ms = now_ms.saturating_sub(progress.read_at_ms);
            progress.position_us += played_ms * 1_000 * u64::from(progress.rate_milli) / 1_000;
        }
        progress.read_at_ms = now_ms;
    }
    playing.status = status;
    true
}

/// Send `now` on `sender` when it differs from what it holds.
fn send_changed(sender: &watch::Sender<Option<NowPlaying>>, now: Option<NowPlaying>) {
    sender.send_if_modified(|playing| {
        if *playing == now {
            return false;
        }
        *playing = now;
        true
    });
}

/// A start or a stop a [`FakeCapture`] or a [`FakeFrames`] was asked for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CaptureCall {
    /// [`Capture::start`], with the sink named.
    Start(String),
    /// [`Capture::stop`].
    Stop,
}

/// A capture that runs when it is started and gives the blocks the test pushes while it runs.
#[derive(Debug, Clone, Default)]
pub struct FakeCapture {
    source: Source<Block>,
}

/// A frames capture that runs when it is started and gives the frames the test pushes while
/// it runs, with the rules of a [`FakeCapture`].
#[derive(Debug, Clone, Default)]
pub struct FakeFrames {
    source: Source<Frame>,
}

/// What a fake capture shares between the clones and the code under test: the items pushed
/// while a capture runs, and the calls it was asked for.
#[derive(Debug)]
struct Source<T> {
    inner: Arc<Mutex<CaptureInner<T>>>,
    /// Woken when an item is pushed or the capture is ended.
    arrived: Arc<Notify>,
}

impl<T> Clone for Source<T> {
    fn clone(&self) -> Self {
        Self {
            inner: Arc::clone(&self.inner),
            arrived: Arc::clone(&self.arrived),
        }
    }
}

impl<T> Default for Source<T> {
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

impl<T> Source<T> {
    fn push(&self, item: T) -> bool {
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

    fn end(&self) {
        {
            let mut inner = self.lock();
            if inner.target.is_some() {
                inner.ending = true;
            }
        }
        self.arrived.notify_one();
    }

    fn refuse(&self, refusing: bool) {
        self.lock().refusing = refusing;
    }

    fn calls(&self) -> Vec<CaptureCall> {
        self.lock().calls.clone()
    }

    fn start(&self, sink: &str) -> bool {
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

    fn stop(&self) {
        let mut inner = self.lock();
        inner.calls.push(CaptureCall::Stop);
        inner.halt();
    }

    fn target(&self) -> Option<String> {
        self.lock().target.clone()
    }

    async fn next(&self) -> Option<T> {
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

impl FakeCapture {
    /// A capture that runs nothing until it is started.
    pub fn new() -> Self {
        Self::default()
    }

    /// Hand `block` to the running capture, to be given by the next [`Capture::next_block`].
    /// Whether a capture was running to take it: with none, the block is dropped.
    pub fn push(&self, block: Block) -> bool {
        self.source.push(block)
    }

    /// End the running capture on its own, as `pw-record` stopping does: once the blocks
    /// pushed before are taken, [`Capture::next_block`] gives `None` and nothing runs.
    pub fn end(&self) {
        self.source.end();
    }

    /// Make every start from now on fail (`true`), as one does on a host without
    /// `pw-record`, or succeed again (`false`).
    pub fn refuse(&self, refusing: bool) {
        self.source.refuse(refusing);
    }

    /// Every start and stop asked for, in order.
    pub fn calls(&self) -> Vec<CaptureCall> {
        self.source.calls()
    }
}

#[async_trait]
impl Capture for FakeCapture {
    fn start(&mut self, sink: &str) -> bool {
        self.source.start(sink)
    }

    fn stop(&mut self) {
        self.source.stop();
    }

    fn target(&self) -> Option<String> {
        self.source.target()
    }

    async fn next_block(&mut self) -> Option<Block> {
        self.source.next().await
    }
}

impl FakeFrames {
    /// A capture that runs nothing until it is started.
    pub fn new() -> Self {
        Self::default()
    }

    /// Hand `frame` to the running capture, to be given by the next
    /// [`FrameCapture::next_frame`]. Whether a capture was running to take it: with none, the
    /// frame is dropped.
    pub fn push(&self, frame: Frame) -> bool {
        self.source.push(frame)
    }

    /// End the running capture on its own: once the frames pushed before are taken,
    /// [`FrameCapture::next_frame`] gives `None` and nothing runs.
    pub fn end(&self) {
        self.source.end();
    }

    /// Make every start from now on fail (`true`), or succeed again (`false`).
    pub fn refuse(&self, refusing: bool) {
        self.source.refuse(refusing);
    }

    /// Every start and stop asked for, in order.
    pub fn calls(&self) -> Vec<CaptureCall> {
        self.source.calls()
    }
}

#[async_trait]
impl FrameCapture for FakeFrames {
    fn start(&mut self, sink: &str) -> bool {
        self.source.start(sink)
    }

    fn stop(&mut self) {
        self.source.stop();
    }

    fn target(&self) -> Option<String> {
        self.source.target()
    }

    async fn next_frame(&mut self) -> Option<Frame> {
        self.source.next().await
    }
}

/// A call a [`FakeChain`] was asked for.
#[derive(Debug, Clone, PartialEq)]
pub enum ChainCall {
    /// [`Chain::apply`], with the request.
    Apply(ApplyRequest),
    /// [`Chain::remove`].
    Remove,
    /// [`Chain::keep_conf`], with the request.
    KeepConf(ApplyRequest),
}

/// A computer EQ that holds its state in memory: it records the calls it is asked for and
/// answers as a manager would, without a file, a program or a process.
#[derive(Debug, Clone, Default)]
pub struct FakeChain {
    inner: Arc<Mutex<ChainInner>>,
    /// Woken when the chain dies.
    died: Arc<Notify>,
    hold: Hold,
}

#[derive(Debug, Default)]
struct ChainInner {
    state: Option<HostEqState>,
    calls: Vec<ChainCall>,
    refusing: Option<EqFailure>,
    /// Every apply stops the chain that is on and then fails (see [`FakeChain::fails_to_start`]).
    failing: Option<EqFailure>,
    /// The last apply ended the chain that was on.
    ended: bool,
    unknown: bool,
    /// The process that runs the chain ended on its own; an apply or a remove clears it.
    dead: bool,
    /// The live parameters whose node an apply starts again.
    restarts: Option<FakeParams>,
    /// Whether a restarted node comes up as a real one does (see
    /// [`FakeChain::restarts_node_like_pipewire`]).
    reads_config: bool,
    /// Every apply that asks for the tube node leaves it out, as a chain whose plugin cannot be
    /// loaded does (see [`FakeChain::fails_tube_load`]).
    tube_fails: bool,
    /// What the last apply said about leaving the tube stage out, once.
    tube_note: Option<String>,
}

impl FakeChain {
    /// Every apply from now on that asks for the tube node starts without it and says so, as a
    /// chain does whose plugin cannot be loaded.
    pub fn fails_tube_load(&self, fails: bool) {
        self.lock().tube_fails = fails;
    }

    /// A chain that already holds `state`, as a state file left by an earlier run would say.
    pub fn with_state(state: HostEqState) -> Self {
        let chain = Self::default();
        chain.lock().state = Some(state);
        chain
    }

    /// Whether the chain cannot tell if it runs: its status then has no `running` answer.
    pub fn cannot_tell(&self, unknown: bool) {
        self.lock().unknown = unknown;
    }

    /// The chain's process ends on its own: it no longer runs, and [`Chain::exited`] resolves,
    /// until an apply or a remove.
    pub fn die(&self) {
        self.lock().dead = true;
        self.died.notify_waiters();
    }

    /// Another process started a chain again: it runs, as `state` says.
    pub fn set_running_again(&self, state: HostEqState) {
        let mut inner = self.lock();
        inner.state = Some(HostEqState { on: true, ..state });
        inner.dead = false;
    }

    /// A chain with nothing applied.
    pub fn new() -> Self {
        Self::default()
    }

    /// Every apply from now on starts the node of `params` again, as a real chain is started
    /// again (see [`FakeParams::restart_node`]).
    pub fn restarts_node_of(&self, params: &FakeParams) {
        self.lock().restarts = Some(params.clone());
    }

    /// Like [`FakeChain::restarts_node_of`], and the node comes up as a real one is read: its
    /// preamp ports hold the config's preamp as `pw-dump` prints it (f32, 6 decimals) and every
    /// slot lists `b0` at 0 until [`FakeParams::run_graph`].
    pub fn restarts_node_like_pipewire(&self, params: &FakeParams) {
        let mut inner = self.lock();
        inner.restarts = Some(params.clone());
        inner.reads_config = true;
    }

    /// Refuse every call from now on with `failure`, `None` to take calls again.
    pub fn refuse(&self, failure: Option<EqFailure>) {
        self.lock().refusing = failure;
    }

    /// Every apply from now on stops the chain that is on, records it as off and then fails with
    /// `failure`, as one whose new chain does not start does; `None` to start chains again.
    pub fn fails_to_start(&self, failure: Option<EqFailure>) {
        self.lock().failing = failure;
    }

    /// Hold every apply from now on after it was asked for and before its chain is recorded, as a
    /// real one is while systemd starts the unit (`true`), or let them go on (`false`).
    pub fn hold_applies(&self, held: bool) {
        self.hold.set(held);
    }

    /// The calls made so far, in order.
    pub fn calls(&self) -> Vec<ChainCall> {
        self.lock().calls.clone()
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, ChainInner> {
        crate::locked(&self.inner)
    }
}

#[async_trait]
impl Chain for FakeChain {
    async fn apply(&self, request: ApplyRequest) -> Result<HostEqState, EqFailure> {
        self.lock().calls.push(ChainCall::Apply(request.clone()));
        self.hold.pass().await;
        let mut inner = self.lock();
        inner.ended = false;
        if let Some(failure) = inner.refusing.clone() {
            return Err(failure);
        }
        if let Some(failure) = inner.failing.clone() {
            let was = inner.state.as_mut();
            inner.ended = was.is_some_and(|state| std::mem::replace(&mut state.on, false));
            return Err(failure);
        }
        // The real host's checks, the same ones: what it refuses, this refuses.
        let mut request = request;
        let held = crate::eq::checked_request(&mut request, Manager::Child)?;
        let rate = request.rate_hz.unwrap_or(crate::eq::live::CONFIG_RATE_HZ);
        let state = HostEqState {
            on: true,
            name: request.name,
            origin: request.origin,
            target: request.sink.unwrap_or_else(|| "fake_sink".to_string()),
            route: Route::Smart,
            manager: Manager::Child,
            previous_default: None,
            preamp_db: played_preamp(&request.correction, rate),
            filters: held.filters,
            slots: held.slots,
            // As the real host keeps them: the settings stay, the request says whether the
            // stage is in the config and whether the EQ plays flat.
            crossfeed: request
                .crossfeed
                .clone()
                .or_else(|| inner.state.as_ref().and_then(|s| s.crossfeed.clone())),
            crossfeed_on: request.crossfeed.is_some(),
            crossfeed_loaded: request.crossfeed.clone(),
            flat: request.flat,
            speakers: request
                .speakers
                .as_ref()
                .map(|speakers| speakers.id.clone())
                .or_else(|| inner.state.as_ref().and_then(|s| s.speakers.clone())),
            speakers_on: request.speakers.is_some(),
            speakers_loaded: request
                .speakers
                .as_ref()
                .map(|speakers| speakers.id.clone()),
            loudness: inner.state.as_ref().and_then(|s| s.loudness),
            bypass: None,
            // The settings stay across an apply; the node is in the chain when the request has it
            // and the plugin loads, and a chain starts with it off.
            tube: request
                .tube
                .as_ref()
                .map(|conf| conf.settings)
                .or_else(|| inner.state.as_ref().and_then(|s| s.tube)),
            tube_on: false,
            tube_loaded: request.tube.is_some() && !inner.tube_fails,
        };
        inner.tube_note = (request.tube.is_some() && inner.tube_fails).then(|| {
            "the tube stage could not be loaded: the chain was started without it".to_string()
        });
        inner.state = Some(state.clone());
        inner.dead = false;
        if let Some(params) = inner.restarts.as_ref() {
            params.restart_node();
            // The node the chain starts has the tube node's controls when its config holds it.
            match state.tube_loaded {
                true => params.with_tube_ports(),
                false => params.without_tube_ports(),
            }
            if inner.reads_config {
                params.start_from_config(request.identity.unwrap_or(state.preamp_db));
            }
        }
        Ok(state)
    }

    async fn remove(&self) -> Result<(), EqFailure> {
        let mut inner = self.lock();
        inner.calls.push(ChainCall::Remove);
        if let Some(failure) = inner.refusing.clone() {
            return Err(failure);
        }
        inner.dead = false;
        if let Some(state) = inner.state.as_mut() {
            state.on = false;
            state.speakers_loaded = None;
            state.crossfeed_loaded = None;
            state.tube_on = false;
            state.tube_loaded = false;
        }
        Ok(())
    }

    async fn keep_conf(&self, request: ApplyRequest) -> Result<(), EqFailure> {
        let mut inner = self.lock();
        inner.calls.push(ChainCall::KeepConf(request));
        match inner.refusing.clone() {
            Some(failure) => Err(failure),
            None => Ok(()),
        }
    }

    fn apply_ended_chain(&self) -> bool {
        self.lock().ended
    }

    fn take_tube_note(&self) -> Option<String> {
        self.lock().tube_note.take()
    }

    async fn status(&self) -> EqStatus {
        let (state, unknown, dead) = {
            let inner = self.lock();
            (inner.state.clone(), inner.unknown, inner.dead)
        };
        let running = state
            .as_ref()
            .map(|state| state.on && !dead)
            .filter(|_| !unknown);
        EqStatus {
            state,
            running,
            unreadable: None,
        }
    }

    fn unavailable(&self) -> Option<EqFailure> {
        self.lock().refusing.clone()
    }

    fn state(&self) -> Option<HostEqState> {
        self.lock().state.clone()
    }

    async fn exited(&self) {
        loop {
            let woken = self.died.notified();
            tokio::pin!(woken);
            woken.as_mut().enable();
            {
                let inner = self.lock();
                if inner.dead && inner.state.as_ref().is_some_and(|state| state.on) {
                    return;
                }
            }
            woken.await;
        }
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;
    use crate::fft::BANDS;
    use crate::players::Progress;

    #[tokio::test]
    async fn the_fake_chain_node_lists_the_crossfeed_ports_until_they_are_removed() {
        let params = FakeParams::new();
        let mut handle = params.clone();
        assert!(handle.node().await.unwrap().has_crossfeed_controls());
        params.without_crossfeed_ports();
        assert!(!handle.node().await.unwrap().has_crossfeed_controls());
    }

    #[tokio::test]
    async fn the_fake_chain_node_lists_the_speakers_ports_only_once_a_set_is_in_its_graph() {
        let params = FakeParams::new();
        let mut handle = params.clone();
        // A current chain with no set chosen has no convolver stage.
        assert!(!handle.node().await.unwrap().has_speakers_controls());
        params.with_speakers_ports(false);
        let node = handle.node().await.unwrap();
        assert!(node.has_speakers_controls());
        assert_eq!(node.params["lvs:Gain 1"], 1.0);
        assert_eq!(node.params["rvs:Gain 2"], 0.0);
        params.with_speakers_ports(true);
        let node = handle.node().await.unwrap();
        assert_eq!(node.params["lvs:Gain 1"], 0.0);
        assert_eq!(node.params["rvs:Gain 3"], 1.0);
        params.without_speakers_ports();
        assert!(!handle.node().await.unwrap().has_speakers_controls());
        // The crossfeed and preamp ports are untouched by any of it.
        assert!(handle.node().await.unwrap().has_crossfeed_controls());
    }

    fn dac(volume: f32, muted: bool) -> SinkState {
        SinkState {
            volume,
            muted,
            name: "USB DAC".to_string(),
            target: Some("alsa_output.usb-dac".to_string()),
        }
    }

    fn track(title: &str, status: Status) -> NowPlaying {
        NowPlaying {
            genre: Vec::new(),
            title: title.to_string(),
            artist: "Miles Davis".to_string(),
            identity: "Fake Player".to_string(),
            status,
            ..Default::default()
        }
    }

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

    /// The next change, which a case expects at once.
    async fn change(changes: &mut Changes) -> Option<NowPlaying> {
        tokio::time::timeout(Duration::from_secs(1), changes.next())
            .await
            .expect("no change came")
            .expect("the changes ended")
    }

    /// Players that answer presses as a real one does: play and pause turn the status over and
    /// hold the position where it was, the other buttons change nothing.
    #[tokio::test]
    async fn answering_players_flip_the_status_on_presses() {
        let playing = NowPlaying {
            progress: Some(Progress {
                position_us: 5_000_000,
                rate_milli: 1000,
                read_at_ms: 1_000,
            }),
            ..track("So What", Status::Playing)
        };
        let players = FakePlayers::new(Some(playing)).answering();
        let mut changes = players.changes();

        assert!(players.press(Button::Pause).await);
        let paused = change(&mut changes).await.expect("a player");
        assert_eq!(paused.status, Status::Paused);
        let held = paused.progress.expect("a position");
        assert!(held.position_us > 5_000_000, "{held:?}");

        assert!(players.press(Button::Play).await);
        let resumed = change(&mut changes).await.expect("a player");
        assert_eq!(resumed.status, Status::Playing);
        assert_eq!(
            resumed.progress.expect("a position").position_us,
            held.position_us
        );

        assert!(players.press(Button::Next).await);
        assert_eq!(players.now_playing(), Some(resumed));
        assert_eq!(
            players.presses(),
            [Button::Pause, Button::Play, Button::Next]
        );
    }

    /// Players that were not told to answer leave the status alone, as before.
    #[tokio::test]
    async fn plain_fake_players_ignore_what_a_press_would_do() {
        let players = FakePlayers::new(Some(track("So What", Status::Playing)));
        assert!(players.press(Button::Pause).await);
        assert_eq!(
            players.now_playing().map(|now| now.status),
            Some(Status::Playing)
        );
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

    #[tokio::test]
    async fn the_fake_players_send_each_change_and_record_each_press() {
        let players = FakePlayers::new(None);
        let held = players.clone();
        let mut changes = players.changes();
        assert!(!players.press(Button::Play).await);
        held.set(Some(track("So What", Status::Playing)));
        assert_eq!(
            change(&mut changes).await,
            Some(track("So What", Status::Playing))
        );
        assert_eq!(
            players.now_playing(),
            Some(track("So What", Status::Playing))
        );
        assert!(players.next().await);
        held.set(None);
        assert_eq!(change(&mut changes).await, None);
        assert_eq!(held.presses(), [Button::Play, Button::Next]);
    }

    #[tokio::test]
    async fn setting_the_same_track_again_sends_no_change() {
        let players = FakePlayers::new(Some(track("So What", Status::Playing)));
        let mut changes = players.changes();
        players.set(Some(track("So What", Status::Playing)));
        assert!(
            tokio::time::timeout(Duration::from_millis(50), changes.next())
                .await
                .is_err(),
            "the same track again was sent as a change"
        );
        players.set(Some(track("So What", Status::Paused)));
        assert_eq!(
            change(&mut changes).await,
            Some(track("So What", Status::Paused))
        );
    }

    #[tokio::test]
    async fn lost_players_send_none_end_every_change_stream_and_take_no_press() {
        let players = FakePlayers::new(Some(track("So What", Status::Playing)));
        let held = players.clone();
        let mut changes = players.changes();
        held.lose();
        assert_eq!(change(&mut changes).await, None);
        let ended = tokio::time::timeout(Duration::from_secs(1), changes.next()).await;
        assert_eq!(ended.expect("the changes ended in time"), None);
        assert_eq!(players.now_playing(), None);
        assert!(!players.press(Button::Play).await);
        assert_eq!(held.presses(), [Button::Play]);
        // A stream asked for afterwards ends at once, and nothing is followed again.
        let later = tokio::time::timeout(Duration::from_secs(1), players.changes().next()).await;
        assert_eq!(later.expect("a later stream ended in time"), None);
        held.set(Some(track("Blue in Green", Status::Playing)));
        assert_eq!(players.now_playing(), None);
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

    #[tokio::test]
    async fn the_fake_chain_keeps_its_state_records_its_calls_and_refuses_when_told_to() {
        use svolder_profiles::tone::apo::{Correction, FilterKind, SourceFilter};
        let chain = FakeChain::new();
        let request = ApplyRequest {
            name: "Phones".into(),
            origin: None,
            correction: Correction {
                preamp_db: 3.0,
                filters: vec![SourceFilter {
                    kind: FilterKind::Peaking,
                    f: 1000.0,
                    g: 4.0,
                    q: 1.0,
                }],
            },
            sink: None,
            slots: Vec::new(),
            rate_hz: None,
            flat: false,
            crossfeed: None,
            speakers: None,
            identity: None,
            tube: None,
        };
        assert_eq!(chain.state(), None);
        let state = chain.apply(request.clone()).await.expect("applies");
        assert!(state.on && state.preamp_db <= -4.0 + 1e-9, "{state:?}");
        assert_eq!(chain.state(), Some(state));
        assert_eq!(chain.status().await.running, Some(true));
        chain.remove().await.expect("removes");
        assert_eq!(chain.status().await.running, Some(false));
        let failure = EqFailure {
            what: "no".into(),
            next: "later".into(),
        };
        chain.refuse(Some(failure.clone()));
        assert_eq!(chain.unavailable(), Some(failure.clone()));
        assert_eq!(chain.apply(request.clone()).await, Err(failure));
        chain.refuse(None);
        assert_eq!(chain.unavailable(), None);
        assert_eq!(
            chain.calls(),
            [
                ChainCall::Apply(request.clone()),
                ChainCall::Remove,
                ChainCall::Apply(request)
            ]
        );
    }

    fn request(filters: usize, preamp_db: f64) -> crate::eq::ApplyRequest {
        use svolder_profiles::tone::apo::{Correction, FilterKind, SourceFilter};
        crate::eq::ApplyRequest {
            name: "Test".into(),
            origin: None,
            correction: Correction {
                preamp_db,
                filters: (0..filters)
                    .map(|i| SourceFilter {
                        kind: FilterKind::Peaking,
                        f: 100.0 + 50.0 * i as f64,
                        g: 0.5,
                        q: 1.0,
                    })
                    .collect(),
            },
            sink: None,
            slots: Vec::new(),
            rate_hz: None,
            flat: false,
            crossfeed: None,
            speakers: None,
            identity: None,
            tube: None,
        }
    }

    #[tokio::test]
    async fn the_fake_chain_refuses_what_the_real_path_refuses() {
        let chain = FakeChain::new();
        // More than 16 filters, and a preamp past +30 dB, are refused by `checked_request`.
        assert!(chain.apply(request(17, 0.0)).await.is_err());
        assert!(chain.apply(request(1, 31.0)).await.is_err());
        assert!(
            chain.lock().state.is_none(),
            "a refused request leaves no state"
        );
        // What the real path takes, it takes, with the slots filled in.
        let state = chain.apply(request(16, -3.0)).await.unwrap();
        assert_eq!(state.slots.len(), 16);
    }
}

/// Live-chain parameters that go nowhere: a [`Params`] that records every send as the line
/// `pw-cli` would have been given, and answers from what the test set.
#[derive(Debug, Clone)]
pub struct FakeParams {
    inner: Arc<Mutex<ParamsInner>>,
}

#[derive(Debug)]
struct ParamsInner {
    node: Option<LiveNode>,
    takes: bool,
    lines: Vec<String>,
    sent: Vec<Vec<(String, f64)>>,
    forgotten: usize,
    holds: bool,
    /// The output the computer plays into, as the last look at the graph saw it.
    output: Option<crate::eq::live::OutputSink>,
    /// The computer's volume as the graph holds it now, or the sink it is read from.
    graph_level: Option<SinkLevel>,
    level_of: Option<FakeSink>,
    /// The computer's volume as the last read of the graph saw it.
    level_read: Option<SinkLevel>,
    /// Whether the node is kept since the last read (a forget drops it, as the session does).
    kept: bool,
    /// How many times the graph was read: a read of the node that was not kept.
    reads: usize,
    /// A send lands on the node and is recorded, yet reports failure (`pw-cli` took the line and
    /// died before saying so).
    lands_but_fails: bool,
    /// Each send lands on the node only when the next one is sent (`pw-cli` is a line behind).
    one_line_late: bool,
    /// The line waiting to land while `one_line_late`.
    pending: Vec<(String, f64)>,
}

impl Default for FakeParams {
    /// A fake with a node (id 1, serial 1, 48 kHz) that takes every send, whose preamp ports hold
    /// +60 dB, which bounds no preamp a controller sends, and that lists the crossfeed stage's
    /// controls as a current chain does.
    fn default() -> Self {
        Self {
            inner: Arc::new(Mutex::new(ParamsInner {
                node: Some(LiveNode {
                    id: 1,
                    serial: Some(1),
                    rate_hz: Some(48_000),
                    sink: None,
                    playing: false,
                    // A current chain lists its preamp and crossfeed controls before any set.
                    params: crate::eq::live::preamp_params(60.0)
                        .into_iter()
                        .chain(crate::eq::live::crossfeed_params(
                            &crate::eq::CrossfeedStage::bypass(),
                        ))
                        .collect(),
                }),
                takes: true,
                lines: Vec::new(),
                sent: Vec::new(),
                forgotten: 0,
                holds: true,
                output: None,
                graph_level: None,
                level_of: None,
                level_read: None,
                kept: false,
                reads: 0,
                lands_but_fails: false,
                one_line_late: false,
                pending: Vec::new(),
            })),
        }
    }
}

impl FakeParams {
    /// A fake with a node that takes every send.
    pub fn new() -> Self {
        Self::default()
    }

    /// Whether sends are taken from now on; a send that is not taken is not recorded.
    pub fn takes(&self, takes: bool) {
        self.lock().takes = takes;
    }

    /// Whether the node holds what a taken send set, so a read back finds it (the default);
    /// a node that does not takes the send and reads back what it held before.
    pub fn holds(&self, holds: bool) {
        self.lock().holds = holds;
    }

    /// Whether a send from now on lands (as `holds` says) and is recorded, yet reports failure.
    pub fn lands_but_fails(&self, on: bool) {
        self.lock().lands_but_fails = on;
    }

    /// Whether each send from now on lands on the node only when the next send comes, so a look
    /// always finds the line before the newest (`pw-cli` applies a line a moment after it is
    /// written).
    pub fn lands_one_line_late(&self, on: bool) {
        self.lock().one_line_late = on;
    }

    /// The node the fake reports from now on, `None` for a chain that is not in the graph.
    pub fn set_node(&self, node: Option<LiveNode>) {
        self.lock().node = node;
    }

    /// The node starts again, as an apply starts a real chain: under the next id and serial,
    /// holding none of what was sent to the one before (its preamp ports at +60 dB, which bound
    /// nothing, and the crossfeed stage's controls at the bypass), with nothing playing through
    /// it yet.
    pub fn restart_node(&self) {
        if let Some(node) = self.lock().node.as_mut() {
            // A chain that had the loudness stage's controls is started with them, at the
            // identity its config holds.
            let loudness = node
                .params
                .contains_key("lld1:b0")
                .then(|| crate::eq::live::loudness_params(&LOUDNESS_IDENTITY));
            // A chain that had the tube node is started with it, off, at the stock settings.
            let tube = node.params.contains_key("tube:on").then(tube_node_params);
            *node = LiveNode {
                id: node.id + 1,
                serial: Some(node.serial.unwrap_or(0) + 1),
                rate_hz: node.rate_hz,
                sink: node.sink.clone(),
                playing: false,
                params: crate::eq::live::preamp_params(60.0)
                    .into_iter()
                    .chain(crate::eq::live::crossfeed_params(
                        &crate::eq::CrossfeedStage::bypass(),
                    ))
                    .chain(loudness.into_iter().flatten())
                    .chain(tube.into_iter().flatten())
                    .collect(),
            };
        }
    }

    /// The node holds the preamp `db` of its config, as `pw-dump` prints it (f32, 6 decimals),
    /// and lists every slot's `b0` at 0, as a graph that has not run does. Not modelled: the
    /// other controls of an unrun graph read 0 too, the preamp here already holds the config's
    /// value, and `db` is the whole preamp (a config with a crossfeed stage writes it less the
    /// stage's cost).
    pub fn start_from_config(&self, db: f64) {
        if let Some(node) = self.lock().node.as_mut() {
            for (name, mult) in crate::eq::live::preamp_params(db) {
                let printed = format!("{:.6}", mult as f32);
                node.params.insert(name, printed.parse().unwrap_or(mult));
            }
            for slot in 1..=crate::eq::live::SLOTS {
                for channel in ['l', 'r'] {
                    node.params.insert(format!("{channel}{slot:02}:b0"), 0.0);
                }
            }
        }
    }

    /// The graph has run: every slot lists the identity's `b0` (not the config's coefficients).
    pub fn run_graph(&self) {
        if let Some(node) = self.lock().node.as_mut() {
            for slot in 1..=crate::eq::live::SLOTS {
                for channel in ['l', 'r'] {
                    node.params.insert(format!("{channel}{slot:02}:b0"), 1.0);
                }
            }
        }
    }

    /// The sink runs at `rate_hz` from now on; the node keeps its id and serial.
    pub fn set_rate(&self, rate_hz: Option<u32>) {
        if let Some(node) = self.lock().node.as_mut() {
            node.rate_hz = rate_hz;
        }
    }

    /// Whether a stream plays through the chain's sink from now on.
    pub fn set_playing(&self, playing: bool) {
        if let Some(node) = self.lock().node.as_mut() {
            node.playing = playing;
        }
    }

    /// The output the fake reports from now on, `None` for none known.
    pub fn set_output(&self, output: Option<crate::eq::live::OutputSink>) {
        self.lock().output = output;
    }

    /// Set the values the node holds for `ports` without a send: PipeWire changed them (the graph
    /// was rebuilt at the same rate and the ports went back to the config's).
    pub fn set_ports(&self, ports: &[(&str, f64)]) {
        if let Some(node) = self.lock().node.as_mut() {
            for (name, value) in ports {
                node.params.insert((*name).to_string(), *value);
            }
        }
    }

    /// A node as a 0.34 chain shows it: the preamp's controls and none of the crossfeed stage's.
    pub fn without_crossfeed_ports(&self) {
        if let Some(node) = self.lock().node.as_mut() {
            for (name, _) in crate::eq::live::crossfeed_params(&crate::eq::CrossfeedStage::bypass())
            {
                node.params.remove(&name);
            }
        }
    }

    /// A node whose graph holds the virtual speakers' stage, its mixers set to play the
    /// convolved sound when `on` and the dry one when not: what the chain is after it is rebuilt
    /// with a set chosen.
    pub fn with_speakers_ports(&self, on: bool) {
        if let Some(node) = self.lock().node.as_mut() {
            node.params.extend(crate::eq::live::speakers_params(on));
        }
    }

    /// A node whose graph holds the tube node, off: what the chain is after it is applied with it.
    pub fn with_tube_ports(&self) {
        if let Some(node) = self.lock().node.as_mut() {
            node.params.extend(tube_node_params());
        }
    }

    /// A node as a chain with no tube node shows it: none of its ports.
    pub fn without_tube_ports(&self) {
        if let Some(node) = self.lock().node.as_mut() {
            node.params.retain(|name, _| !name.starts_with("tube:"));
        }
    }

    /// A node as a chain with no set chosen shows it: none of the virtual speakers' ports.
    pub fn without_speakers_ports(&self) {
        if let Some(node) = self.lock().node.as_mut() {
            for (name, _) in crate::eq::live::speakers_params(false) {
                node.params.remove(&name);
            }
        }
    }

    /// A node as a current chain shows it: the loudness stage's controls, at the identity its
    /// config holds.
    pub fn with_loudness_ports(&self) {
        if let Some(node) = self.lock().node.as_mut() {
            node.params
                .extend(crate::eq::live::loudness_params(&LOUDNESS_IDENTITY));
        }
    }

    /// The computer's volume the graph holds from now on, which the next read of it sees; `None`
    /// for one that cannot be read.
    pub fn set_level(&self, level: Option<SinkLevel>) {
        let mut inner = self.lock();
        inner.graph_level = level;
        inner.level_of = None;
    }

    /// The computer's volume is `sink`'s from now on (its volume on the cubic scale, cubed, and
    /// its mute), as the next read of the graph sees it.
    pub fn level_from(&self, sink: &FakeSink) {
        self.lock().level_of = Some(sink.clone());
    }

    /// How many times the graph was read: a look at the node after it was forgotten, as the
    /// session reads `pw-dump` only then.
    pub fn reads(&self) -> usize {
        self.lock().reads
    }

    /// The lines sent so far, as `pw-cli` would be given them.
    pub fn lines(&self) -> Vec<String> {
        self.lock().lines.clone()
    }

    /// The parameters of every send so far, in order.
    pub fn sent(&self) -> Vec<Vec<(String, f64)>> {
        self.lock().sent.clone()
    }

    /// How many times the node was forgotten.
    pub fn forgotten(&self) -> usize {
        self.lock().forgotten
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, ParamsInner> {
        crate::locked(&self.inner)
    }
}

#[async_trait]
impl Params for FakeParams {
    async fn node(&mut self) -> Option<LiveNode> {
        let mut inner = self.lock();
        if !std::mem::replace(&mut inner.kept, true) {
            inner.reads += 1;
            inner.level_read = match &inner.level_of {
                Some(sink) => sink.state().map(|state| SinkLevel {
                    linear: f64::from(state.volume).powi(3),
                    muted: state.muted,
                    node: 1.0,
                }),
                None => inner.graph_level,
            };
        }
        inner.node.clone()
    }

    fn level(&self) -> Option<SinkLevel> {
        self.lock().level_read
    }

    async fn sink_rate(&mut self) -> Option<u32> {
        self.lock().node.as_ref().and_then(|node| node.rate_hz)
    }

    fn output(&self) -> Option<crate::eq::live::OutputSink> {
        self.lock().output.clone()
    }

    async fn send(&mut self, node: crate::eq::NodeKey, params: &[(String, f64)]) -> bool {
        let mut inner = self.lock();
        // The node as it is now, as the real session reads the graph again before every line.
        let Some(key) = inner.node.as_ref().map(LiveNode::key) else {
            return false;
        };
        if key != node {
            return false;
        }
        if !inner.takes {
            return false;
        }
        inner.lines.push(set_param_line(key.id, params));
        inner.sent.push(params.to_vec());
        let landing = match inner.one_line_late {
            true => std::mem::replace(&mut inner.pending, params.to_vec()),
            false => params.to_vec(),
        };
        if inner.holds
            && let Some(node) = inner.node.as_mut()
        {
            for (name, value) in landing {
                node.params.insert(name, value);
            }
        }
        !inner.lands_but_fails
    }

    fn forget_node(&mut self) {
        let mut inner = self.lock();
        inner.forgotten += 1;
        inner.kept = false;
    }
}
