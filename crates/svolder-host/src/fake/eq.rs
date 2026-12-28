// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! A computer EQ without a file, a program or a process, and the live parameters of its chain.

use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use tokio::sync::Notify;

use super::{FakeSink, Hold};
use crate::eq::live::set_param_line;
use crate::eq::{
    ApplyRequest, Chain, EqFailure, HostEqState, LiveNode, Manager, Params, Route,
    Status as EqStatus,
};
use crate::route::SinkLevel;

/// A loudness section that changes nothing, on both sections: what a chain's config holds.
const LOUDNESS_IDENTITY: [[f64; 5]; 2] = [[1.0, 0.0, 0.0, 0.0, 0.0]; 2];

/// The tube node's controls at the stock settings, off: what a chain's config holds.
fn tube_node_params() -> Vec<(String, f64)> {
    let stock = crate::eq::TubeSettings::default().ports(false);
    crate::eq::live::tube_params(&stock, None)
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
    async fn apply(&self, mut request: ApplyRequest) -> Result<HostEqState, EqFailure> {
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
        let held = crate::eq::checked_request(&mut request)?;
        let target = request.sink.clone();
        let mut state = HostEqState::applied(
            inner.state.as_ref(),
            &request,
            &held,
            target.unwrap_or_else(|| "fake_sink".to_string()),
            Route::Smart,
            Manager::Child,
            None,
        );
        state.tube_loaded &= !inner.tube_fails;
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
            state.lose_chain();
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
        self.on_node(|node| {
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
        });
    }

    /// The node holds the preamp `db` of its config, as `pw-dump` prints it (f32, 6 decimals),
    /// and lists every slot's `b0` at 0, as a graph that has not run does. Not modelled: the
    /// other controls of an unrun graph read 0 too, the preamp here already holds the config's
    /// value, and `db` is the whole preamp (a config with a crossfeed stage writes it less the
    /// stage's cost).
    pub fn start_from_config(&self, db: f64) {
        self.on_node(|node| {
            for (name, mult) in crate::eq::live::preamp_params(db) {
                let printed = format!("{:.6}", mult as f32);
                node.params.insert(name, printed.parse().unwrap_or(mult));
            }
            for slot in 1..=crate::eq::live::SLOTS {
                for channel in ['l', 'r'] {
                    node.params.insert(format!("{channel}{slot:02}:b0"), 0.0);
                }
            }
        });
    }

    /// The graph has run: every slot lists the identity's `b0` (not the config's coefficients).
    pub fn run_graph(&self) {
        self.on_node(|node| {
            for slot in 1..=crate::eq::live::SLOTS {
                for channel in ['l', 'r'] {
                    node.params.insert(format!("{channel}{slot:02}:b0"), 1.0);
                }
            }
        });
    }

    /// The sink runs at `rate_hz` from now on; the node keeps its id and serial.
    pub fn set_rate(&self, rate_hz: Option<u32>) {
        self.on_node(|node| node.rate_hz = rate_hz);
    }

    /// Whether a stream plays through the chain's sink from now on.
    pub fn set_playing(&self, playing: bool) {
        self.on_node(|node| node.playing = playing);
    }

    /// The output the fake reports from now on, `None` for none known.
    pub fn set_output(&self, output: Option<crate::eq::live::OutputSink>) {
        self.lock().output = output;
    }

    /// Set the values the node holds for `ports` without a send: PipeWire changed them (the graph
    /// was rebuilt at the same rate and the ports went back to the config's).
    pub fn set_ports(&self, ports: &[(&str, f64)]) {
        self.on_node(|node| {
            for (name, value) in ports {
                node.params.insert((*name).to_string(), *value);
            }
        });
    }

    /// The node of a chain without the crossfeed stage: the preamp's controls and none of the
    /// stage's.
    pub fn without_crossfeed_ports(&self) {
        self.on_node(|node| {
            for (name, _) in crate::eq::live::crossfeed_params(&crate::eq::CrossfeedStage::bypass())
            {
                node.params.remove(&name);
            }
        });
    }

    /// A node whose graph holds the virtual speakers' stage, its mixers set to play the
    /// convolved sound when `on` and the dry one when not: what the chain is after it is rebuilt
    /// with a set chosen.
    pub fn with_speakers_ports(&self, on: bool) {
        self.on_node(|node| node.params.extend(crate::eq::live::speakers_params(on)));
    }

    /// A node whose graph holds the tube node, off: what the chain is after it is applied with it.
    pub fn with_tube_ports(&self) {
        self.on_node(|node| node.params.extend(tube_node_params()));
    }

    /// A node as a chain with no tube node shows it: none of its ports.
    pub fn without_tube_ports(&self) {
        self.on_node(|node| node.params.retain(|name, _| !name.starts_with("tube:")));
    }

    /// A node as a chain with no set chosen shows it: none of the virtual speakers' ports.
    pub fn without_speakers_ports(&self) {
        self.on_node(|node| {
            for (name, _) in crate::eq::live::speakers_params(false) {
                node.params.remove(&name);
            }
        });
    }

    /// A node as a current chain shows it: the loudness stage's controls, at the identity its
    /// config holds.
    pub fn with_loudness_ports(&self) {
        self.on_node(|node| {
            node.params
                .extend(crate::eq::live::loudness_params(&LOUDNESS_IDENTITY));
        });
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

    /// Change the node, if the chain is in the graph.
    fn on_node(&self, change: impl FnOnce(&mut LiveNode)) {
        if let Some(node) = self.lock().node.as_mut() {
            change(node);
        }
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

#[cfg(test)]
mod tests {
    use super::*;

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
