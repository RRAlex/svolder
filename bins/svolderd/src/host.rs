// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The daemon's host service: the computer's music player, its cover, the transport presses and
//! the route the sound takes to the default sink, kept once for every front end
//! (docs/design/host-audio.md, "The daemon's host service").
//!
//! What it learns is published as a [`HostView`] on a watch channel that the socket's `Host`
//! request, every `Subscribe` stream that asks for the host and the web UI read.
//!
//! Reading the route and capturing what plays are work, done only for those who look. The route is
//! read while someone holds a [`Watcher`], every two seconds for a fast one and every 30 s for a
//! slow one (the MQTT client's), and once for a one-shot `host` request. The capture runs while any
//! [`FramesHold`] exists, and 2 s longer.
//!
//! [`HostMode`] says where the sources come from: the real session bus and PipeWire, a fake
//! player with a fake route and the bundled cover (for demos and checks), or nothing at all. A
//! service that cannot reach a bus, or is switched off, reports `available = false` and nothing
//! else. [`HostService::reconfigure`] swaps what runs behind the same channel, so a stream that
//! is open when the config changes hears the change.
//!
//! - `capture`: the capture of the default sink, for as long as someone holds it.
//! - `computer`: the computer's volume, mute and EQ.
//! - `fake`: the fake host's player, route, cover and EQ.
//! - `fake_speakers`: the fake host's virtual speakers' sets.
//! - `follow`: the task that follows the players and reads the route.
//! - `stand_in`: the program that sounds while the followed player does not play.
//! - `synthetic`: the music the fake host's capture hears.

use std::ffi::OsStr;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use async_trait::async_trait;
use futures::StreamExt;
use futures::future::BoxFuture;
use futures::stream::BoxStream;
use svolder_host::cover::{self, Cover, CoverPlaces};
use svolder_host::eq::{EqView, SpeakersStore};
use svolder_host::route::{self, ChainStages, Look, PwDump};
use svolder_host::sounding::{PwMeters, StandIn, StreamMeters};
use svolder_host::{
    Asound, Button, Frame, FrameCapture, Mpris, NoBus, NowPlaying, Players, PwFrames, RouteFacts,
    Sink, Wpctl, fill_alsa, unix_ms,
};
use svolder_ipc::config::HostConfig;
use svolder_ipc::host::{CaptureKind, CaptureView, HostView, HostVolume};
use svolder_ipc::{Event, HostEqOp};
use svolder_profiles::tone::preset::Preset;
use tokio::sync::{broadcast, watch};
use tokio::task::JoinHandle;
use tokio_stream::wrappers::WatchStream;

use crate::locks::locked;
use crate::whole::carry_out;

use fake::FakeKnobs;
use follow::follow;

mod capture;
mod computer;
pub(crate) mod fake;
pub(crate) mod fake_speakers;
mod follow;
mod song;
mod stand_in;
mod synthetic;

#[cfg(test)]
pub(crate) use computer::quiets;
pub(crate) use computer::quiets_stage;
pub(crate) use computer::{Computer, EqRefusal, SceneRefusal, VolumeAsk, is_unavailable};

/// The longest a one-shot request waits for its own route read: under the CLI's wait for an
/// answer, so a stalled PipeWire costs the request its route and nothing else.
const ROUTE_NOW_WITHIN: Duration = Duration::from_secs(1);

/// How many frames a page may fall behind before the oldest are skipped: about a quarter of a
/// second at 30 frames a second.
const FRAMES_BACKLOG: usize = 8;

/// Where the host's sources come from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum HostMode {
    /// The session bus and PipeWire's tools.
    Real,
    /// A fixed fake player, a fake route and the bundled cover.
    Fake,
    /// No host at all.
    Off,
}

impl HostMode {
    /// The mode `SVOLDER_HOST` says for this process.
    pub(crate) fn from_env() -> HostMode {
        Self::of(std::env::var_os(svolder_host::HOST_ENV).as_deref())
    }

    /// The mode a value of `SVOLDER_HOST` says: `off` is off, `fake` is fake (both in any case,
    /// blanks around), anything else, or nothing, is the real host.
    pub(crate) fn of(value: Option<&OsStr>) -> HostMode {
        if svolder_host::is_off(value) {
            HostMode::Off
        } else if svolder_host::is_fake(value) {
            HostMode::Fake
        } else {
            HostMode::Real
        }
    }
}

/// Where the route comes from.
#[async_trait]
pub(crate) trait Routes: Send + Sync {
    /// The route to the default sink for the player being followed, or `None` when it cannot
    /// be read.
    async fn read(&self, player: Option<NowPlaying>) -> Option<RouteFacts>;

    /// [`Routes::read`] with every output stream of the graph beside the route; with `stream`,
    /// the route of the stream with that serial while it is there. A reader that knows no
    /// streams gives none.
    async fn look(&self, player: Option<NowPlaying>, stream: Option<u64>) -> Option<Look> {
        let _ = stream;
        self.read(player).await.map(|facts| Look {
            facts,
            streams: Vec::new(),
        })
    }

    /// What listens to the streams [`Routes::look`] gives; `None` when nothing can.
    fn meters(&self) -> Option<Box<dyn StreamMeters>> {
        None
    }

    /// Whether the stages of the chain in a route it reads are the daemon's to tell, from the
    /// computer's EQ view each time a view is made (see [`staged`]); `false` for a reader that
    /// tells them itself.
    fn stages_from_eq(&self) -> bool {
        true
    }
}

/// Finds the players on the bus: called when the host starts, and again every `follow::BUS_RETRY`
/// once a bus it found has gone away, or one that took the connection and has not answered
/// ([`NoBus::Silent`]). It says why there is no bus ([`NoBus`]) when there is none.
pub(crate) type Connector =
    Arc<dyn Fn() -> BoxFuture<'static, Result<Arc<dyn Players>, NoBus>> + Send + Sync>;

/// A connector that finds `players` every time.
pub(crate) fn found(players: Arc<dyn Players>) -> Connector {
    Arc::new(move || {
        let players = Arc::clone(&players);
        Box::pin(async move { Ok(players) })
    })
}

/// Where a cover comes from: the picture an address names, if it names one that can be read.
pub(crate) type CoverSource = Arc<dyn Fn(&str) -> Option<Cover> + Send + Sync>;

/// What a running host is made of.
pub(crate) struct Parts {
    /// Reaches the players.
    pub(crate) connect: Connector,
    /// Reads the route; `None` when there is no tool to read it with.
    pub(crate) routes: Option<Arc<dyn Routes>>,
    /// Finds the picture a player names.
    pub(crate) covers: CoverSource,
    /// Tasks that run beside the host and end with it.
    pub(crate) helpers: Vec<JoinHandle<()>>,
    /// What the capture of the sink is made of, or why there is none.
    pub(crate) frames: Result<Frames, String>,
    /// The computer's volume and EQ; `None` serves neither.
    pub(crate) computer: Option<Arc<Computer>>,
}

/// What a capture of the default sink is made of: the capture itself, and the sink it follows.
/// The sink is only ever read.
pub(crate) struct Frames {
    /// The capture, started on the sink's node and stopped when nobody watches.
    pub(crate) capture: Box<dyn FrameCapture>,
    /// The default sink, read every 2 s while capturing to follow it.
    pub(crate) sink: Arc<dyn Sink>,
}

/// Where the daemon's capture stands, for the pages and the TUIs that hold it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CaptureState {
    /// Nothing is captured: it has not started, or it waits for a viewer.
    Starting,
    /// Frames are coming from a sink.
    Running {
        /// What the sink is called for people.
        sink: String,
        /// The node the capture runs on.
        target: String,
    },
    /// No capture is possible now.
    Unavailable {
        /// Why, in a plain sentence.
        why: String,
    },
}

impl CaptureState {
    /// The state as the socket and the pages say it.
    pub fn view(&self) -> CaptureView {
        match self {
            CaptureState::Starting => CaptureView {
                state: CaptureKind::Starting,
                sink: None,
                why: None,
            },
            CaptureState::Running { sink, .. } => CaptureView {
                state: CaptureKind::Running,
                sink: Some(sink.clone()),
                why: None,
            },
            CaptureState::Unavailable { why } => CaptureView {
                state: CaptureKind::Unavailable,
                sink: None,
                why: Some(why.clone()),
            },
        }
    }

    /// The state of a capture that is off: the host does not run.
    fn off() -> Self {
        CaptureState::Unavailable {
            why: "host audio is off".to_string(),
        }
    }
}

/// What a holder of the capture hears.
#[derive(Debug, Clone)]
pub enum FramesEvent {
    /// The capture's state: the first event of a stream, and each change after it.
    Capture(CaptureState),
    /// One analysed frame, shared by everyone who holds the capture.
    Frame(Arc<Frame>),
}

impl Parts {
    /// The real host: the session bus, `pw-dump` and the places a cover may be read from, the
    /// computer's EQ serving the virtual speakers from `speakers`.
    fn real(speakers: Option<Arc<SpeakersStore>>) -> Parts {
        let places = CoverPlaces::from_env();
        Parts {
            connect: Arc::new(|| {
                Box::pin(async {
                    Mpris::look_session()
                        .await
                        .map(|mpris| Arc::new(mpris) as Arc<dyn Players>)
                })
            }),
            routes: PwDump::from_env().map(|dump| {
                Arc::new(PwRoutes {
                    dump,
                    asound: Asound::from_env(),
                }) as Arc<dyn Routes>
            }),
            covers: Arc::new(move |url| cover::cover(url, &places)),
            helpers: Vec::new(),
            frames: match (PwFrames::from_env(), Wpctl::from_env()) {
                // The capture's look takes the reading the computer's volume read published
                // when there is a young one, so the two readers cost one `wpctl` call a beat.
                (Some(capture), Some(sink)) => Ok(Frames {
                    capture: Box::new(capture),
                    sink: Arc::new(sink.held()),
                }),
                _ => Err("this host has no capture tool".to_string()),
            },
            computer: Some(Arc::new(Computer::real_with(speakers))),
        }
    }
}

/// The real route: `pw-dump`, read for the player being followed, and the ALSA card's own files
/// for the sink's last hop.
struct PwRoutes {
    dump: PwDump,
    asound: Asound,
}

#[async_trait]
impl Routes for PwRoutes {
    async fn read(&self, player: Option<NowPlaying>) -> Option<RouteFacts> {
        self.look(player, None).await.map(|look| look.facts)
    }

    async fn look(&self, player: Option<NowPlaying>, stream: Option<u64>) -> Option<Look> {
        let dump = self.dump.read().await?;
        let pid = player.as_ref().and_then(|player| player.pid);
        let identity = player
            .as_ref()
            .map_or("", |player| player.identity.as_str());
        let mut look = route::look(&dump, pid, identity, stream)?;
        fill_alsa(&mut look.facts, &self.asound);
        Some(look)
    }

    fn meters(&self) -> Option<Box<dyn StreamMeters>> {
        PwMeters::from_env().map(|meters| Box::new(meters) as Box<dyn StreamMeters>)
    }
}

/// What the service's task and its handles share.
struct Shared {
    /// The view, which the task publishes and everyone reads.
    view: watch::Sender<HostView>,
    /// How many fast [`Watcher`]s are held (a page or a TUI): the route is read every
    /// [`follow::ROUTE_EVERY`] and the computer's volume is followed while there is one.
    watchers: watch::Sender<usize>,
    /// How many slow [`Watcher`]s are held (the MQTT client): the route alone is read, every
    /// `follow::ROUTE_EVERY_SLOW`, while only these are held.
    slow: watch::Sender<usize>,
    /// Asks the route watcher to read at once, not at its next period: the EQ view began to
    /// vouch for stages while the kept route says no filter is in the path.
    route_wake: tokio::sync::Notify,
    /// Where the route comes from, while a run has one: a one-shot `host` request reads it when
    /// no watcher keeps a route.
    routes: Mutex<Option<Arc<dyn Routes>>>,
    /// Who stands in for the followed player now, whose route a read is made for.
    stand_in: Mutex<Option<StandIn>>,
    /// How many of the fast watchers show what plays (see [`HostService::listening`]).
    listeners: AtomicUsize,
    /// The last one-shot route read and when it ended: a request that arrived before that moment
    /// shares it instead of running a read of its own (see [`HostService::route_shared`]).
    shot: tokio::sync::Mutex<Option<(tokio::time::Instant, Option<RouteFacts>)>>,
    /// How many [`FramesHold`]s are held: the capture runs while there is one.
    holds: watch::Sender<usize>,
    /// The frames of the running capture, to every hold.
    frames: broadcast::Sender<Arc<Frame>>,
    /// Where the capture stands.
    capture: watch::Sender<CaptureState>,
    /// Whether a run is in place that captures (or says why it cannot): false before the first
    /// run and after a halt, when no hold is given.
    capturing: AtomicBool,
    /// The players presses go to, while there is a bus.
    players: Mutex<Option<Arc<dyn Players>>>,
    /// The computer's volume and EQ, while a run has them.
    computer: Mutex<Option<Arc<Computer>>>,
    /// The task that turns the last computer side's crossfeed and tube off, while it runs: the
    /// next side waits for it.
    stopping: Mutex<Option<JoinHandle<()>>>,
    /// The current cover and its hash.
    cover: Mutex<Option<(String, Arc<Cover>)>>,
    /// Which run is the current one. Halting moves it on, and a task of an earlier run, which
    /// may get one more step in before it is ended, changes nothing (see [`Shared::current`]).
    generation: Mutex<u64>,
}

impl Shared {
    /// The computer's controls, or the sentence that says why there are none.
    fn computer(&self) -> Result<Arc<Computer>, String> {
        locked(&self.computer)
            .clone()
            .ok_or_else(|| "computer controls unavailable: host audio is off".to_string())
    }

    /// Run `change` if `generation` is still the current one. The gate is held throughout, so a
    /// halt cannot come between the check and the change: a task that was halted never
    /// publishes an available view, takes the players or leaves a cover behind.
    fn current<R>(&self, generation: u64, change: impl FnOnce() -> R) -> Option<R> {
        let gate = locked(&self.generation);
        (*gate == generation).then(change)
    }
}

/// What the task that follows the players is made of.
#[derive(Clone)]
struct Follows {
    connect: Connector,
    routes: Option<Arc<dyn Routes>>,
    covers: CoverSource,
}

/// What is running behind the service.
#[derive(Default)]
struct Running {
    /// The task following the players.
    task: Option<JoinHandle<()>>,
    /// The tasks that run beside it.
    helpers: Vec<JoinHandle<()>>,
    /// What the following task is made of, kept so one that finished (a bus that never answered)
    /// can be started again without stopping the computer's controls.
    follows: Option<Follows>,
    /// What [`HostService::reconfigure`] last started: whether `[host]` was enabled and the mode.
    wanted: Option<(bool, HostMode)>,
    /// Whether the daemon's stop has begun, after which nothing is started.
    stopped: bool,
}

/// The host as the daemon holds it.
pub(crate) struct HostService {
    shared: Arc<Shared>,
    running: Mutex<Running>,
    /// The daemon's one store of virtual speakers' sets, which every real computer this service
    /// starts serves them from.
    speakers: Mutex<Option<Arc<SpeakersStore>>>,
}

/// The computer's EQ at one moment.
#[derive(Clone, Debug, Default)]
pub struct EqNow {
    /// The EQ.
    pub view: EqView,
    /// How often any front end has asked for less since the daemon started: the tube stage off or
    /// its amount lower, or the bypass on. It moves too when there was nothing left to turn off.
    pub quieted: u64,
}

/// Whether a change that was judged a moment ago may still be made, asked of the computer's EQ as
/// it is when the change's turn comes.
pub type Still = Arc<dyn Fn(&EqNow) -> bool + Send + Sync>;

/// The change of the loudness's switch or strength, whichever is given.
pub(crate) fn loudness_op(on: Option<bool>, strength_pct: Option<f64>) -> HostEqOp {
    HostEqOp::Loudness {
        on,
        strength_pct,
        reference_pct: None,
        reference_now: None,
        done: true,
    }
}

/// Ends once a newer value of the same slider has been asked for.
pub(crate) type Overtaken = BoxFuture<'static, ()>;

/// The words for a change that ended before it was done.
const CUT_SHORT: &str = "the change of the computer's EQ was cut short";

/// What changes the computer's EQ for a front end that holds no controller of its own: the MQTT
/// client.
#[async_trait::async_trait]
pub(crate) trait EqSwitch: Send + Sync {
    /// Carry out one change of the computer's EQ, whole even when the bridge's session ends.
    async fn change(&self, op: HostEqOp) -> Result<(), String>;

    /// Carry out `op`, one value of a slider, in its place in the controller's line. It leaves the
    /// line when `overtaken` ends before its turn: `None`, and nothing was changed.
    async fn slide(&self, op: HostEqOp, overtaken: Overtaken) -> Option<Result<(), String>>;
}

/// The computer's controller as the service holds it, reached when a switch is turned.
struct SharedSwitch(Arc<Shared>);

#[async_trait::async_trait]
impl EqSwitch for SharedSwitch {
    async fn change(&self, op: HostEqOp) -> Result<(), String> {
        let computer = self.0.computer()?;
        carry_out(async move {
            computer
                .eq_op(op, &[], |_| Vec::new(), |_| async { Ok(()) })
                .await
        })
        .await
        .map_err(|_| CUT_SHORT.to_string())?
        .map_err(|refusal| refusal.to_string())
    }

    async fn slide(&self, op: HostEqOp, overtaken: Overtaken) -> Option<Result<(), String>> {
        let computer = match self.0.computer() {
            Ok(computer) => computer,
            Err(why) => return Some(Err(why)),
        };
        carry_out(async move { computer.slide(op, overtaken).await })
            .await
            .unwrap_or_else(|_| Some(Err(CUT_SHORT.to_string())))
    }
}

/// A hold on the route reads: while one exists the route is read and kept up to date. A fast
/// hold ([`HostService::watching`]) is a page or a TUI looking and reads every 2 s, with the
/// computer's volume; a slow one ([`SlowHolds::hold`]) reads the route alone every
/// 30 s. Dropping it lets go.
/// Of the fast ones, those of a front end that shows what plays also have the daemon listen for
/// the program that sounds ([`HostService::listening`]).
pub(crate) struct Watcher {
    shared: Arc<Shared>,
    slow: bool,
    listens: bool,
}

impl Drop for Watcher {
    fn drop(&mut self) {
        // Before the count below, whose change wakes the task that looks at this one.
        if self.listens {
            self.shared.listeners.fetch_sub(1, Ordering::SeqCst);
        }
        let count = if self.slow {
            &self.shared.slow
        } else {
            &self.shared.watchers
        };
        count.send_modify(|count| *count = count.saturating_sub(1));
    }
}

/// What makes slow holds on the route reads: kept by a front end that holds one while it is
/// connected (the MQTT client).
#[derive(Clone)]
pub(crate) struct SlowHolds {
    shared: Arc<Shared>,
}

impl SlowHolds {
    /// A slow hold, held until it is dropped.
    pub(crate) fn hold(&self) -> Watcher {
        self.shared.slow.send_modify(|count| *count += 1);
        Watcher {
            shared: Arc::clone(&self.shared),
            slow: true,
            listens: false,
        }
    }
}

/// A hold on the capture: while one exists the daemon captures the default sink and analyses it
/// (see [`HostService::frames`]). Dropping it lets go.
pub struct FramesHold {
    shared: Arc<Shared>,
    frames: broadcast::Receiver<Arc<Frame>>,
    state: watch::Receiver<CaptureState>,
}

impl Drop for FramesHold {
    fn drop(&mut self) {
        self.shared
            .holds
            .send_modify(|count| *count = count.saturating_sub(1));
    }
}

impl FramesHold {
    /// Where the capture stands now.
    #[cfg(test)]
    pub fn state(&self) -> CaptureState {
        self.state.borrow().clone()
    }

    /// The capture's state now and on each change, and the frames while it runs, for as long as
    /// the stream lives: it owns the hold. A listener that falls behind skips to the newest
    /// frames, so the capture never waits for it.
    pub fn events(self) -> BoxStream<'static, FramesEvent> {
        futures::stream::unfold((self, true), |(mut hold, first)| async move {
            if first {
                let state = hold.state.borrow_and_update().clone();
                return Some((FramesEvent::Capture(state), (hold, false)));
            }
            loop {
                tokio::select! {
                    biased;
                    changed = hold.state.changed() => {
                        changed.ok()?;
                        let state = hold.state.borrow_and_update().clone();
                        return Some((FramesEvent::Capture(state), (hold, false)));
                    }
                    frame = hold.frames.recv() => match frame {
                        Ok(frame) => return Some((FramesEvent::Frame(frame), (hold, false))),
                        Err(broadcast::error::RecvError::Lagged(_)) => continue,
                        Err(broadcast::error::RecvError::Closed) => return None,
                    },
                }
            }
        })
        .boxed()
    }
}

impl Drop for HostService {
    fn drop(&mut self) {
        halt(&mut locked(&self.running), &self.shared);
    }
}

impl HostService {
    /// A service that runs nothing yet: unavailable until [`HostService::reconfigure`] or a
    /// test seam starts something.
    pub(crate) fn idle() -> Self {
        HostService {
            shared: Arc::new(Shared {
                view: watch::channel(HostView::default()).0,
                watchers: watch::channel(0).0,
                slow: watch::channel(0).0,
                route_wake: tokio::sync::Notify::new(),
                routes: Mutex::new(None),
                stand_in: Mutex::new(None),
                listeners: AtomicUsize::new(0),
                shot: tokio::sync::Mutex::new(None),
                holds: watch::channel(0).0,
                frames: broadcast::channel(FRAMES_BACKLOG).0,
                capture: watch::channel(CaptureState::off()).0,
                capturing: AtomicBool::new(false),
                players: Mutex::new(None),
                computer: Mutex::new(None),
                stopping: Mutex::new(None),
                cover: Mutex::new(None),
                generation: Mutex::new(0),
            }),
            running: Mutex::new(Running::default()),
            speakers: Mutex::new(None),
        }
    }

    /// Serve the virtual speakers from `store` in every real computer started from now on: the
    /// daemon's one store, shared with the speakers service.
    pub(crate) fn serve_speakers(&self, store: Arc<SpeakersStore>) {
        *locked(&self.speakers) = Some(store);
    }

    /// What the speakers service asks for the chosen set: the one the computer running now keeps
    /// (the service is linked once, and the computer is started again at every change of the
    /// host's section or mode). `None` with no computer.
    pub(crate) fn chosen_speakers_fn(&self) -> Box<dyn Fn() -> Option<String> + Send + Sync> {
        let shared = Arc::clone(&self.shared);
        Box::new(move || {
            let computer = locked(&shared.computer).clone()?;
            computer.chosen_speakers()
        })
    }

    /// What the speakers service calls when the sets changed: the computer running now reads
    /// them again, on the runtime this is called from, whatever thread the call comes from.
    /// Needs a tokio runtime.
    pub(crate) fn sets_changed_fn(&self) -> Box<dyn Fn() + Send + Sync> {
        let shared = Arc::clone(&self.shared);
        let runtime = tokio::runtime::Handle::current();
        Box::new(move || {
            let computer = locked(&shared.computer).clone();
            if let Some(computer) = computer {
                computer.sets_changed(&runtime);
            }
        })
    }

    /// A service running what `config` and `mode` ask for. Needs a tokio runtime.
    #[cfg(test)]
    pub(crate) fn start(config: &HostConfig, mode: HostMode) -> Self {
        let service = Self::idle();
        service.reconfigure(config, mode);
        service
    }

    /// Bring what runs in line with `config` and `mode`. A host that is off (either way) runs
    /// nothing and reports itself unavailable; one that already runs the same is left alone,
    /// except that one whose bus never answered is tried again; any other change stops the old
    /// one and starts the new behind the same channels. Nothing starts once [`HostService::stop`]
    /// has been called. Needs a tokio runtime.
    pub(crate) fn reconfigure(&self, config: &HostConfig, mode: HostMode) {
        let wanted = (config.enabled, mode);
        let off = !config.enabled || mode == HostMode::Off;
        let mut running = locked(&self.running);
        if running.stopped {
            return;
        }
        let alive = running
            .task
            .as_ref()
            .is_some_and(|task| !task.is_finished());
        if running.wanted == Some(wanted) && (off || alive) {
            return;
        }
        // The same host whose following task has finished (no bus answered) is tried again; the
        // computer's controls keep running, so a reload never takes the chain away.
        if running.wanted == Some(wanted)
            && let Some(follows) = running.follows.clone()
        {
            let generation = *locked(&self.shared.generation);
            running.task = Some(spawn_follow(&self.shared, generation, follows));
            return;
        }
        halt(&mut running, &self.shared);
        running.wanted = Some(wanted);
        if off {
            return;
        }
        let parts = match mode {
            HostMode::Fake => {
                Parts::fake_with(FakeKnobs::from_env(), locked(&self.speakers).clone())
            }
            _ => Parts::real(locked(&self.speakers).clone()),
        };
        launch(
            &mut running,
            &self.shared,
            parts,
            svolder_ipc::checks::live::in_container(),
        );
    }

    /// Run `parts` in place of whatever runs, for tests. Needs a tokio runtime.
    #[cfg(test)]
    pub(crate) fn run_with(&self, parts: Parts) {
        self.run_with_in(parts, false);
    }

    /// [`HostService::run_with`] as a daemon that runs in a container (or not) starts it.
    #[cfg(test)]
    pub(crate) fn run_with_in(&self, parts: Parts, container: bool) {
        let mut running = locked(&self.running);
        halt(&mut running, &self.shared);
        launch(&mut running, &self.shared, parts, container);
    }

    /// [`HostService::stop`] after the computer's controls stop gracefully: crossfeed, the tube and
    /// the virtual speakers turn off (a chain that ran for them alone is removed) and the loudness
    /// stage is sent flat with its chain kept. This is the daemon's graceful stop.
    pub(crate) async fn shutdown(&self) {
        let computer = locked(&self.shared.computer).clone();
        if let Some(computer) = computer {
            computer.shutdown().await;
        }
        self.stop();
    }

    /// End the host for good: what runs stops, the view goes unavailable, and no later
    /// reconfiguration starts anything.
    pub(crate) fn stop(&self) {
        let mut running = locked(&self.running);
        running.stopped = true;
        halt(&mut running, &self.shared);
    }

    /// The host as it stands, stamped with the daemon's clock.
    pub(crate) fn view(&self) -> HostView {
        stamped(self.shared.view.borrow().clone())
    }

    /// The host as it stands, with the computer's EQ as it is this moment, its volume read now
    /// when nobody watches and so none is kept, and the route read now unless a fast watcher
    /// keeps a young one, for a one-shot `host` request. The two reads run together, and the
    /// route read gives up after [`ROUTE_NOW_WITHIN`], keeping the route the view had.
    pub(crate) async fn view_now(&self) -> HostView {
        let mut view = self.view();
        let computer = locked(&self.shared.computer).clone();
        let read_route = *self.shared.watchers.borrow() == 0;
        let route = async {
            if !read_route {
                return None;
            }
            tokio::time::timeout(ROUTE_NOW_WITHIN, self.route_shared())
                .await
                .ok()
                .flatten()
        };
        let volume = async {
            match (&computer, &view.volume) {
                (Some(computer), None) => computer.read_volume().await,
                _ => None,
            }
        };
        let (route, volume) = tokio::join!(route, volume);
        if route.is_some() {
            view.route = route;
        }
        let Some(computer) = computer else {
            return view;
        };
        // The controller's own newest view, not the one the throttle last let through.
        view.eq = Some(computer.eq_view());
        if volume.is_some() {
            view.volume = volume;
        }
        staged(&self.shared, &mut view);
        view
    }

    /// The computer's EQ as it is this moment, with nothing else read; `None` with no computer.
    pub(crate) fn eq_now(&self) -> Option<svolder_host::eq::EqView> {
        let computer = locked(&self.shared.computer).clone()?;
        Some(computer.eq_view())
    }

    /// [`route_now`](Self::route_now), shared: requests take turns at the one read, and one that
    /// arrived before a read ended takes its answer instead of reading again, so several
    /// clients asking together run one `pw-dump`. A read the request's timeout cuts off leaves
    /// nothing behind, and the next request in turn reads for itself.
    async fn route_shared(&self) -> Option<RouteFacts> {
        let arrived = tokio::time::Instant::now();
        let mut last = self.shared.shot.lock().await;
        if let Some((_, route)) = last.as_ref().filter(|(ended, _)| *ended > arrived) {
            return route.clone();
        }
        let route = self.route_now().await;
        *last = Some((tokio::time::Instant::now(), route.clone()));
        route
    }

    /// The route read now for the followed player, as read (its stages are told by [`staged`]);
    /// `None` with no route reader or when the read finds nothing.
    async fn route_now(&self) -> Option<RouteFacts> {
        let routes = locked(&self.shared.routes).clone()?;
        let players = locked(&self.shared.players).clone();
        let player = players.and_then(|players| players.now_playing());
        let (player, stream) = source_of(&self.shared, player);
        routes.look(player, stream).await.map(|look| look.facts)
    }

    /// The computer's controls, or the sentence that says why there are none.
    pub(crate) fn computer(&self) -> Result<Arc<Computer>, String> {
        self.shared.computer()
    }

    /// Keep what a write read back in the view, while someone watches (nothing is kept for
    /// nobody).
    fn keep_volume(&self, volume: &HostVolume) {
        if *self.shared.watchers.borrow() > 0 {
            computer::put_volume(&self.shared, Some(volume.clone()));
        }
    }

    /// Set the computer's volume to a level or by a step, and read it back.
    pub(crate) async fn host_volume(
        &self,
        ask: impl Into<VolumeAsk>,
    ) -> Result<HostVolume, String> {
        let computer = self.computer()?;
        // Taken here, so requests are kept in the order they came.
        let number = computer.ask_volume(ask.into())?;
        // The write runs on a task of its own: a requester that goes away does not take what
        // it asked with it.
        let volume = tokio::spawn(async move { computer.write_volume(number).await })
            .await
            .map_err(|_| "the computer's volume write was cut short".to_string())??;
        self.keep_volume(&volume);
        Ok(volume)
    }

    /// Mute or unmute the computer's sink and read it back. The write is made even when who asked
    /// for it goes away, so a mute never waits for a sink and is then lost.
    pub(crate) async fn host_mute(&self, muted: bool) -> Result<HostVolume, String> {
        let computer = self.computer()?;
        let volume = carry_out(async move { computer.set_mute(muted).await })
            .await
            .map_err(|_| "the computer's mute was cut short".to_string())??;
        self.keep_volume(&volume);
        Ok(volume)
    }

    /// Change the computer's EQ (see [`Computer::eq_op`]).
    pub(crate) async fn host_eq<F, Fut>(
        &self,
        op: HostEqOp,
        presets: &[Preset],
        holders: impl Fn(&str) -> Vec<String>,
        flatten: F,
    ) -> Result<(), EqRefusal>
    where
        F: FnOnce(Vec<String>) -> Fut,
        Fut: std::future::Future<Output = Result<(), String>>,
    {
        self.computer()?.eq_op(op, presets, holders, flatten).await
    }

    /// The computer's EQ once every change asked for before this is done; `None` with no computer.
    pub(crate) async fn eq_in_turn(&self) -> Option<EqNow> {
        self.computer().ok()?.eq_in_turn().await
    }

    /// Whether `still` holds of the computer's EQ as it is this moment, whatever waits in its line,
    /// or what it is instead; with no computer it holds.
    pub(crate) fn holds_now(&self, still: &Still) -> Result<(), Box<EqNow>> {
        match self.computer() {
            Ok(computer) => computer.holds_now(still),
            Err(_) => Ok(()),
        }
    }

    /// Carry out `op`, whole even when who asked for it goes away, if `still` holds of the EQ when
    /// its turn comes ([`Computer::eq_op_if`]).
    pub(crate) async fn host_eq_if(
        &self,
        op: HostEqOp,
        still: Still,
    ) -> Result<Result<(), String>, Box<EqNow>> {
        let computer = match self.computer() {
            Ok(computer) => computer,
            Err(why) => return Ok(Err(why)),
        };
        carry_out(async move { computer.eq_op_if(op, &still).await })
            .await
            .unwrap_or_else(|_| Ok(Err(CUT_SHORT.to_string())))
    }

    /// The computer's part of a scene as it plays now ([`Computer::scene_part`]).
    pub(crate) async fn scene_part(&self) -> Result<svolder_host::eq::ComputerPart, String> {
        self.computer()?.scene_part().await
    }

    /// Put a scene's computer part on the computer as one change, if `still` holds when its turn
    /// comes ([`Computer::scene_recall`]).
    pub(crate) async fn scene_recall(
        &self,
        part: svolder_host::eq::ComputerPart,
        still: Option<&Still>,
    ) -> Result<svolder_host::eq::Recalled, SceneRefusal> {
        let computer = self.computer().map_err(|words| SceneRefusal {
            words,
            changed: false,
        })?;
        computer.scene_recall(part, still).await
    }

    /// The computer's EQ as it is this moment while its controls can be used (a computer is
    /// there and the view is not the unavailable one): what a scene's computer part is judged
    /// against. `None` otherwise, which leaves the computer out of every scene.
    pub(crate) fn scene_eq(&self) -> Option<svolder_host::eq::EqView> {
        self.eq_now().filter(|view| view.unavailable.is_none())
    }

    /// The switch of the computer EQ, which follows the controller the service holds when it is
    /// turned, whatever reloads happened since it was handed out.
    pub(crate) fn eq_switch(&self) -> Arc<dyn EqSwitch> {
        Arc::new(SharedSwitch(Arc::clone(&self.shared)))
    }

    /// A receiver that hears each change of the view. Its stamp is the time of the change.
    pub(crate) fn changes(&self) -> watch::Receiver<HostView> {
        self.shared.view.subscribe()
    }

    /// The view now and each change after it, as socket events, for as long as the stream
    /// lives: it keeps `watcher` all that time, so the route is read for it.
    pub(crate) fn events(&self, watcher: Watcher) -> BoxStream<'static, Event> {
        WatchStream::new(self.shared.view.subscribe())
            .map(move |view| {
                let _held = &watcher;
                Event::Host(stamped(view))
            })
            .boxed()
    }

    /// Press `button` on the followed player. Whether a player took it: none does while another
    /// program stands in for it, so no press starts what is not shown.
    pub(crate) async fn press(&self, button: Button) -> bool {
        if locked(&self.shared.stand_in).is_some() {
            return false;
        }
        let players = locked(&self.shared.players).clone();
        match players {
            Some(players) => players.press(button).await,
            None => false,
        }
    }

    /// The current cover, when `hash` is its hash; never an earlier one.
    /// The picture is shared, so a caller slices it outside the lock without a copy.
    pub(crate) fn cover(&self, hash: &str) -> Option<Arc<Cover>> {
        locked(&self.shared.cover)
            .as_ref()
            .filter(|(current, _)| current == hash)
            .map(|(_, cover)| Arc::clone(cover))
    }

    /// How many [`Watcher`]s are held now.
    #[cfg(test)]
    pub(crate) fn watcher_count(&self) -> usize {
        *self.shared.watchers.borrow()
    }

    /// How many slow [`Watcher`]s are held now.
    #[cfg(test)]
    pub(crate) fn slow_count(&self) -> usize {
        *self.shared.slow.borrow()
    }

    /// Wait until no [`Watcher`] is held, or `limit` passes: whether none is. A task that lets go
    /// of its hold only when it next looks at the channel it answers on, which a loaded machine
    /// can put off for longer than any sleep loop guesses.
    #[cfg(test)]
    pub(crate) async fn watchers_gone(&self, limit: std::time::Duration) -> bool {
        let mut count = self.shared.watchers.subscribe();
        tokio::time::timeout(limit, count.wait_for(|held| *held == 0))
            .await
            .is_ok_and(|seen| seen.is_ok())
    }

    /// How many [`FramesHold`]s are held now.
    #[cfg(test)]
    pub(crate) fn frame_holds(&self) -> usize {
        *self.shared.holds.borrow()
    }

    /// Hold the capture of what the computer plays for as long as the returned value lives:
    /// the first hold starts it, and it stops 2 s after the last is let go. `None` when the
    /// host is off, which has nothing to capture and says nothing of why.
    pub(crate) fn frames(&self) -> Option<FramesHold> {
        if !self.shared.capturing.load(Ordering::SeqCst) {
            return None;
        }
        // Receivers first, so no frame or change after the hold is missed.
        let frames = self.shared.frames.subscribe();
        let state = self.shared.capture.subscribe();
        self.shared.holds.send_modify(|count| *count += 1);
        Some(FramesHold {
            shared: Arc::clone(&self.shared),
            frames,
            state,
        })
    }

    /// Hold the route reads for as long as the returned value lives, every 2 s, and the
    /// computer's volume with them.
    pub(crate) fn watching(&self) -> Watcher {
        self.shared.watchers.send_modify(|count| *count += 1);
        Watcher {
            shared: Arc::clone(&self.shared),
            slow: false,
            listens: false,
        }
    }

    /// [`HostService::watching`] for a front end that shows what plays: for as long as the
    /// returned value lives the daemon also listens for the program that sounds while the
    /// followed player does not (see [`stand_in`]).
    pub(crate) fn listening(&self) -> Watcher {
        self.shared.listeners.fetch_add(1, Ordering::SeqCst);
        let mut watcher = self.watching();
        watcher.listens = true;
        watcher
    }

    /// Hold the route reads for as long as the returned value lives, every 30 s while no fast
    /// hold is there, and no volume read.
    #[cfg(test)]
    pub(crate) fn watching_slow(&self) -> Watcher {
        self.slow_holds().hold()
    }

    /// What makes slow holds, for a front end that keeps one while it is connected.
    pub(crate) fn slow_holds(&self) -> SlowHolds {
        SlowHolds {
            shared: Arc::clone(&self.shared),
        }
    }
}

/// End what runs and leave the view unavailable and empty, and every task of this run unable
/// to change that.
fn halt(running: &mut Running, shared: &Shared) {
    running.follows = None;
    if let Some(task) = running.task.take() {
        task.abort();
    }
    for helper in running.helpers.drain(..) {
        helper.abort();
    }
    let mut gate = locked(&shared.generation);
    *gate += 1;
    *locked(&shared.players) = None;
    *locked(&shared.routes) = None;
    *locked(&shared.stand_in) = None;
    // The computer's controls end with this run: its crossfeed and tube are turned off first, by
    // a task of its own where no one waits for it (a reload, a drop); the daemon's stop waits for
    // it.
    if let Some(computer) = locked(&shared.computer).take()
        && let Ok(runtime) = tokio::runtime::Handle::try_current()
    {
        // The next computer side waits for it before its own start reset ([`computer::run`]), so
        // two applies or removes of one chain never interleave.
        *locked(&shared.stopping) = Some(runtime.spawn(async move { computer.shutdown().await }));
    }
    *locked(&shared.cover) = None;
    shared.capturing.store(false, Ordering::SeqCst);
    shared.capture.send_replace(CaptureState::off());
    shared.view.send_if_modified(|current| {
        let cleared = *current == HostView::default();
        *current = HostView::default();
        !cleared
    });
}

/// Start the task that runs `parts`.
fn launch(running: &mut Running, shared: &Arc<Shared>, parts: Parts, container: bool) {
    let Parts {
        connect,
        routes,
        covers,
        helpers,
        frames,
        computer,
    } = parts;
    running.helpers = helpers;
    let generation = *locked(&shared.generation);
    if let Some(computer) = computer {
        *locked(&shared.computer) = Some(Arc::clone(&computer));
        running.helpers.push(tokio::spawn(computer::run(
            Arc::clone(shared),
            generation,
            computer,
            container,
        )));
    }
    shared.capturing.store(true, Ordering::SeqCst);
    match frames {
        Ok(frames) => {
            shared.capture.send_replace(CaptureState::Starting);
            running.helpers.push(tokio::spawn(capture::run(
                Arc::clone(shared),
                generation,
                frames,
            )));
        }
        Err(why) => {
            shared
                .capture
                .send_replace(CaptureState::Unavailable { why });
        }
    }
    let follows = Follows {
        connect,
        routes,
        covers,
    };
    running.follows = Some(follows.clone());
    running.task = Some(spawn_follow(shared, generation, follows));
}

/// Start the task that follows the players.
fn spawn_follow(shared: &Arc<Shared>, generation: u64, follows: Follows) -> JoinHandle<()> {
    let Follows {
        connect,
        routes,
        covers,
    } = follows;
    tokio::spawn(follow(
        Arc::clone(shared),
        generation,
        connect,
        routes,
        covers,
    ))
}

/// Whose route a read is made for: the program standing in for `player`, and its stream's
/// serial, or `player`.
fn source_of(shared: &Shared, player: Option<NowPlaying>) -> (Option<NowPlaying>, Option<u64>) {
    match locked(&shared.stand_in).as_ref() {
        Some(by) => (Some(stand_in::as_player(by)), Some(by.serial)),
        None => (player, None),
    }
}

/// `view` with the daemon's clock now.
fn stamped(view: HostView) -> HostView {
    HostView {
        now_ms: unix_ms(),
        ..view
    }
}

/// `view` with the stages of the route's filter chain taken from the EQ view it carries, where the
/// route alone could not tell them apart: the route is kept as it was read, and what it says of
/// the chain (and `untouched` with it) is never older than that EQ view.
fn staged(shared: &Shared, view: &mut HostView) {
    let from_eq = locked(&shared.routes)
        .as_ref()
        .is_some_and(|routes| routes.stages_from_eq());
    if let (true, Some(route), Some(eq)) = (from_eq, view.route.as_mut(), view.eq.as_ref())
        && route.host_eq
    {
        route.stages = ChainStages::of_view(eq);
    }
}

/// Wakes the route watcher when `eq` is the first EQ view to vouch for stages (`was` did not)
/// while the route `view` keeps says no filter is in the path: that route may be older than the
/// filter, and only a read can tell. The route stays as it was read until the read lands.
fn wake_route_if_unfiltered(
    shared: &Shared,
    view: &HostView,
    was: Option<&svolder_host::eq::EqView>,
    eq: &svolder_host::eq::EqView,
) {
    let kept_without_filter = view.route.as_ref().is_some_and(|route| !route.host_eq);
    let vouches = |eq: &svolder_host::eq::EqView| ChainStages::of_view(eq).is_some();
    if kept_without_filter && vouches(eq) && !was.is_some_and(vouches) {
        shared.route_wake.notify_one();
    }
}

#[cfg(test)]
mod tests;
