// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The computer's own controls, served beside its player: the default sink's volume and mute,
//! and the computer EQ's points, kept once for every front end (docs/design/host-control.md).
//!
//! - The EQ is one [`EqControl`] behind an async lock, which a task ticks every 50 ms. Readers
//!   never take that lock, because a tick can sit inside a `pw-dump` or a `pw-cli` write: the view
//!   they get is the controller's own watch channel ([`EqControl::watcher`]), thinned for the host
//!   view to at most one update each [`VIEW_EVERY`], with the last value always delivered.
//! - The volume is read every [`VOLUME_EVERY`] while someone watches, once after a write and once
//!   for a one-shot `host` request; with nobody watching nothing is read. Its writes are coalesced
//!   to the newest value, at most [`VOLUME_WRITE_EVERY`] apart, and the last value is always
//!   written.
//! - Nothing here writes to the computer's audio unless a request asks it to. Starting the
//!   service writes nothing; only a daemon in a container applies the chain again, at each
//!   start of the computer side (the daemon's start, or the host coming back on after a reload),
//!   when the saved state says it was on ([`Computer::start`]); one that fails is tried again
//!   after 1, 2, 4 and then every 8 s. The view says on with no chain only while a try is still to
//!   come. The one exception is the crossfeed, which never stays on across a restart: the start
//!   takes a stage out that a run which did not stop left on (or removes a chain that ran for it
//!   alone), and a stop or a reload that ends the computer side does the same
//!   ([`Computer::shutdown`]). The virtual speakers follow the same rule.

use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use super::{EqNow, Overtaken, Shared, Still};
use svolder_host::eq::{ComputerPart, EqControl, EqView, Keep, LevelHint, PwCliSession, Recalled};
use svolder_host::{Sink, SinkState};
use svolder_ipc::host::{HostVolume, run_eq_op};
use svolder_ipc::{HostEqOp, TubeChange};
use svolder_profiles::tone::preset::{self, BothSides, Preset};
use tokio::sync::{Mutex, watch};
use tokio::time::Instant;

/// How often the EQ controller is ticked: the period its live-update coalescing counts in.
const TICK: Duration = Duration::from_millis(50);

/// How many ticks apart the controller is asked to read its state file again (about 1 s).
const RELOAD_EVERY: u64 = 20;

/// The least time between two EQ views a watcher is sent.
pub(super) const VIEW_EVERY: Duration = Duration::from_millis(100);

/// How often the sink is read while someone watches.
pub(super) const VOLUME_EVERY: Duration = Duration::from_secs(2);

/// The least time between two volume writes to the sink.
const VOLUME_WRITE_EVERY: Duration = Duration::from_millis(100);

/// The most the computer's volume is set to, in percent.
const VOLUME_MAX: u8 = 100;

/// The start of every reason the computer's controls cannot be used.
const UNAVAILABLE: &str = "computer controls unavailable";

/// Why a scene's part that was judged on other settings than it finds is not put on the computer.
const CHANGED_MEANWHILE: &str =
    "the computer's tube stage or bypass was changed meanwhile: its part was left as it is";

/// Whether `message` is one of the reasons the computer's controls cannot be used.
pub(crate) fn is_unavailable(message: &str) -> bool {
    message.starts_with(UNAVAILABLE)
}

/// Why a change of the EQ was not made.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum EqRefusal {
    /// The reason in words.
    Words(String),
    /// A preset that connected devices play too: asked about, not refused. Yes repeats the
    /// request with `confirm`, which flattens `devices` first.
    Both {
        /// The preset's name.
        name: String,
        /// The configured names of the devices that play it.
        devices: Vec<String>,
    },
}

impl From<String> for EqRefusal {
    fn from(words: String) -> Self {
        EqRefusal::Words(words)
    }
}

impl std::fmt::Display for EqRefusal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            EqRefusal::Words(words) => f.write_str(words),
            EqRefusal::Both { name, devices } => write!(
                f,
                "{name} is on the {} too: the correction would play twice",
                devices.join(" and the ")
            ),
        }
    }
}

/// Why a scene's computer part was not put on the computer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct SceneRefusal {
    /// The reason in words.
    pub(crate) words: String,
    /// Whether the computer's part differs from what it was before the recall began: the recall
    /// failed after it changed something that was not put back.
    pub(crate) changed: bool,
}

/// The most points the EQ view says there can be when no controller runs.
const POINTS_MAX: u8 = svolder_host::eq::live::SLOTS as u8;

/// Whether `op` asks for less of the tube stage than `eq` plays: off, a lower amount, or the
/// bypass. One that finds the stage off already asks for it all the same.
pub(crate) fn quiets(op: &HostEqOp, eq: &EqView) -> bool {
    match op {
        HostEqOp::Bypass { on } => *on,
        HostEqOp::Tube { change } => quiets_stage(change, amount_db(eq)),
        _ => false,
    }
}

/// Whether `change` asks for less of a tube stage whose amount is `amount_db`.
pub(crate) fn quiets_stage(change: &TubeChange, amount_db: f32) -> bool {
    match change {
        TubeChange::Off => true,
        TubeChange::Knobs { values } => values
            .get("amount")
            .is_some_and(|amount| (*amount as f32) < amount_db),
        _ => false,
    }
}

/// Whether the tube stage of `after` is off or lower where the one of `before` was not.
fn turned_down(before: &EqView, after: &EqView) -> bool {
    (before.tube.on && !after.tube.on)
        || (before.tube.settings.voicing == after.tube.settings.voicing
            && amount_db(after) < amount_db(before))
}

fn amount_db(eq: &EqView) -> f32 {
    eq.tube.settings.knobs().amount_db
}

/// What the computer's controls are made of.
pub(crate) struct Computer {
    /// The default sink, or why there is none.
    sink: Result<Arc<dyn Sink>, String>,
    /// The EQ controller and the view it publishes, or why there is none.
    eq: Result<Eq, String>,
    /// The volume writes made.
    writes: Mutex<VolumeWrites>,
    /// What was asked of the volume and not yet written.
    asked: std::sync::Mutex<VolumeAsked>,
    /// See [`EqNow::quieted`]. It moves only under the controller's lock.
    quieted: AtomicU64,
}

/// One change of the computer's volume asked for.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) enum VolumeAsk {
    /// A level in percent.
    Level(u8),
    /// So many percent up or down from where the sink stands as it is written.
    Step(i16),
}

impl VolumeAsk {
    /// What a `host_volume` request asks: the level `pct`, or, with the reading `from` it was
    /// counted from, the step between the two.
    pub(crate) fn new(pct: u8, from: Option<u8>) -> Self {
        match from {
            Some(from) => VolumeAsk::Step(i16::from(pct) - i16::from(from)),
            None => VolumeAsk::Level(pct),
        }
    }
}

impl From<u8> for VolumeAsk {
    fn from(pct: u8) -> Self {
        VolumeAsk::Level(pct)
    }
}

/// The number of the newest request, and what was asked since the last write, in the order it
/// came. A level starts the list afresh.
#[derive(Default)]
struct VolumeAsked {
    number: u64,
    waiting: Vec<VolumeAsk>,
}

/// What `asked` come to, in order: a level with the steps after it counted in, or the steps one
/// way as one. A step down after one up is not set off against it: a sink that stands at 100 %
/// takes the step down alone.
fn in_turn(asked: &[VolumeAsk]) -> Vec<VolumeAsk> {
    let mut turns: Vec<VolumeAsk> = Vec::new();
    for ask in asked {
        match (turns.last_mut(), *ask) {
            (_, VolumeAsk::Step(0)) => {}
            (Some(VolumeAsk::Level(at)), VolumeAsk::Step(step)) => {
                let to = i16::from(*at).saturating_add(step);
                *at = u8::try_from(to.clamp(0, i16::from(VOLUME_MAX))).unwrap_or(0);
            }
            (Some(VolumeAsk::Step(sum)), VolumeAsk::Step(step)) if (*sum < 0) == (step < 0) => {
                *sum = sum.saturating_add(step);
            }
            (_, ask) => turns.push(ask),
        }
    }
    turns
}

/// The volume writes made: the number of the last request one covered, when, and what it
/// answered (`None` once the sink was changed in another way since).
#[derive(Default)]
struct VolumeWrites {
    covered: u64,
    at: Option<Instant>,
    answer: Option<Result<HostVolume, String>>,
}

/// A running EQ controller.
struct Eq {
    control: Arc<Mutex<EqControl>>,
    view: watch::Receiver<EqView>,
    /// Where a volume write puts what it read back, for the loudness: never behind the lock.
    hint: LevelHint,
}

impl Computer {
    /// Controls over `sink` and `eq`; each is the reason it is missing when it is.
    pub(crate) fn new(sink: Result<Arc<dyn Sink>, String>, eq: Result<EqControl, String>) -> Self {
        Computer {
            writes: Mutex::default(),
            asked: std::sync::Mutex::default(),
            quieted: AtomicU64::new(0),
            sink,
            eq: eq.map(|control| Eq {
                view: control.watcher(),
                hint: control.level_hint(),
                control: Arc::new(Mutex::new(control)),
            }),
        }
    }

    /// The real computer: `wpctl` for the sink, `pw-cli` and the manager of the chain for the EQ,
    /// serving the virtual speakers from `speakers`: the daemon's one store, which the catalogue
    /// service shares (the pin on the set a chain holds lives in it, so two stores would let a
    /// forget delete a WAV that plays). `None` serves none. Whatever tool is missing says so in
    /// the view.
    pub(crate) fn real_with(speakers: Option<Arc<svolder_host::eq::SpeakersStore>>) -> Self {
        let sink = svolder_host::Wpctl::from_env()
            .map(|wpctl| Arc::new(wpctl) as Arc<dyn Sink>)
            .ok_or_else(|| "no wpctl on this computer".to_string());
        let eq = PwCliSession::from_env()
            .ok_or_else(|| "no pw-cli on this computer".to_string())
            .map(|session| {
                let host = Arc::new(svolder_host::eq::Host::live(
                    svolder_ipc::config::host_eq_paths(),
                    svolder_ipc::checks::live::in_container(),
                ));
                let mut control = EqControl::new(
                    host,
                    Box::new(session),
                    Keep::File(svolder_ipc::config::host_eq_state_path()),
                );
                if let Some(why) = control.settings_unread() {
                    crate::log::warn(&format!(
                        "host: ignoring the kept computer EQ settings: {why}"
                    ));
                }
                log_unknown_tube_keys(&mut control);
                match speakers {
                    Some(store) => control.with_speakers(store),
                    None => control,
                }
            });
        Computer::new(sink, eq)
    }

    /// The id of the set the person chose, as the controller keeps it (kept while the speakers
    /// are off): what the speakers service's eviction spares. Read from the controller's
    /// published view, never from behind its lock, so any thread may ask.
    pub(crate) fn chosen_speakers(&self) -> Option<String> {
        let eq = self.eq.as_ref().ok()?;
        let view = eq.view.borrow();
        view.speakers
            .as_ref()
            .and_then(|speakers| speakers.set.clone())
    }

    /// The speakers service fetched, imported or forgot a set: the controller reads the sets
    /// again and publishes its view, on `runtime`, so a caller on any thread (a blocking
    /// thread, a plain one) never blocks and never needs a runtime of its own.
    pub(crate) fn sets_changed(&self, runtime: &tokio::runtime::Handle) {
        if let Ok(eq) = &self.eq {
            let control = Arc::clone(&eq.control);
            runtime.spawn(async move { control.lock().await.sets_changed() });
        }
    }

    /// The EQ as a front end is shown it: the controller's newest view, or the reason there is
    /// no controller.
    pub(super) fn eq_view(&self) -> EqView {
        match &self.eq {
            Ok(eq) => eq.view.borrow().clone(),
            Err(why) => EqView {
                unavailable: Some(format!("{UNAVAILABLE}: {why}")),
                max: POINTS_MAX,
                ..EqView::default()
            },
        }
    }

    /// The sink as it reads now, as a front end shows it; `None` when there is no sink or it did
    /// not answer.
    pub(super) async fn read_volume(&self) -> Option<HostVolume> {
        let sink = self.sink.as_ref().ok()?;
        sink.read().await.map(volume_of)
    }

    /// Set the volume to a level or by a step, and read it back.
    #[cfg(test)]
    pub(super) async fn set_volume(&self, ask: impl Into<VolumeAsk>) -> Result<HostVolume, String> {
        let number = self.ask_volume(ask.into())?;
        self.write_volume(number).await
    }

    /// Take `ask` to be written, and say its number for [`Computer::write_volume`].
    pub(super) fn ask_volume(&self, ask: VolumeAsk) -> Result<u64, String> {
        if matches!(ask, VolumeAsk::Level(pct) if pct > VOLUME_MAX) {
            return Err(format!("the computer's volume goes up to {VOLUME_MAX} %"));
        }
        self.sink()?;
        let mut asked = crate::locks::locked(&self.asked);
        if matches!(ask, VolumeAsk::Level(_)) {
            asked.waiting.clear();
        }
        asked.waiting.push(ask);
        asked.number += 1;
        Ok(asked.number)
    }

    /// Write what was asked up to request `number` and read it back. Writes are coalesced: a
    /// request that a write has covered by the time its turn comes is answered with what that
    /// write answered, and no two writes are closer than [`VOLUME_WRITE_EVERY`]. Steps that wait
    /// one way add up, a level replaces what waited before it, and a step is counted from where the
    /// sink stands as it is written, whatever the front end had read.
    pub(super) async fn write_volume(&self, number: u64) -> Result<HostVolume, String> {
        let sink = self.sink()?;
        let mut writes = self.writes.lock().await;
        if writes.covered >= number {
            return match &writes.answer {
                Some(answer) => answer.clone(),
                None => self.read_back(sink).await,
            };
        }
        if let Some(at) = writes.at {
            tokio::time::sleep_until(at + VOLUME_WRITE_EVERY).await;
        }
        let (newest, waiting) = {
            let mut asked = crate::locks::locked(&self.asked);
            (asked.number, std::mem::take(&mut asked.waiting))
        };
        let answer = self.write_asked(sink, &waiting).await;
        *writes = VolumeWrites {
            covered: newest,
            at: Some(Instant::now()),
            answer: Some(answer.clone()),
        };
        answer
    }

    /// Write what `asked` come to, one after the other, and read the sink back. One that is not
    /// taken keeps none after it from going out.
    async fn write_asked(
        &self,
        sink: &Arc<dyn Sink>,
        asked: &[VolumeAsk],
    ) -> Result<HostVolume, String> {
        let mut taken = true;
        for ask in in_turn(asked) {
            taken &= match ask {
                VolumeAsk::Level(pct) => sink.set_volume(f32::from(pct) / 100.0).await,
                VolumeAsk::Step(step) => svolder_host::turn_volume(&**sink, step).await,
            };
        }
        if !taken {
            return Err("the computer's sound did not take the volume".to_string());
        }
        self.read_back(sink).await
    }

    /// Mute or unmute the sink and read it back.
    pub(super) async fn set_mute(&self, muted: bool) -> Result<HostVolume, String> {
        let sink = self.sink()?;
        if !sink.set_mute(muted).await {
            return Err("the computer's sound did not take the mute".to_string());
        }
        // What a coalesced volume request would be answered with is no longer what the sink
        // reads.
        self.writes.lock().await.answer = None;
        self.read_back(sink).await
    }

    fn sink(&self) -> Result<&Arc<dyn Sink>, String> {
        self.sink
            .as_ref()
            .map_err(|why| format!("{UNAVAILABLE}: {why}"))
    }

    /// Read the sink after a write, and hand the controller's loudness what it read: the
    /// controller takes it on its next tick, and the write never waits for its lock (a tick holds
    /// it through a `pw-dump`).
    async fn read_back(&self, sink: &Arc<dyn Sink>) -> Result<HostVolume, String> {
        let state = sink
            .read()
            .await
            .ok_or_else(|| "the computer's sound could not be read back".to_string())?;
        if let Ok(eq) = &self.eq {
            eq.hint.volume(f64::from(state.volume), state.muted);
        }
        Ok(volume_of(state))
    }

    fn control(&self) -> Result<&Arc<Mutex<EqControl>>, String> {
        self.eq
            .as_ref()
            .map(|eq| &eq.control)
            .map_err(|why| format!("{UNAVAILABLE}: {why}"))
    }

    /// The start of the computer side: in a container, apply the chain again when the saved
    /// state says it was on and none runs (the controller tries one that fails again); then,
    /// whatever the place, take the EQ as off in the view when it is said to be on and no chain
    /// runs or is tried again. Outside a container nothing is applied.
    async fn start(&self, container: bool) {
        let Ok(control) = self.control() else { return };
        let mut control = control.lock().await;
        let applied = match container {
            true => control.reapply_if_on().await,
            false => Ok(false),
        };
        control.sync_running().await;
        match applied {
            Ok(true) => crate::log::info("host: the computer EQ was applied again"),
            Ok(false) => {}
            Err(why) => {
                // Still on with no chain only while its start is tried again.
                let next = match control.view().on {
                    true => " yet, trying again",
                    false => "",
                };
                crate::log::warn(&format!(
                    "host: the computer EQ was not applied again{next}: {why}"
                ));
            }
        }
    }

    /// Stop the computer's controls gracefully: the crossfeed and the tube turn off (and a chain
    /// that ran for them alone is removed), and the loudness stage is sent flat with its chain
    /// kept, before the controller goes.
    pub(crate) async fn shutdown(&self) {
        if let Ok(control) = self.control() {
            control.lock().await.shutdown().await;
        }
    }

    /// Carry out one change of the EQ. A `Preset` is looked up in `presets`; if a device
    /// `holders` names for it plays the same one, the change is refused with a question unless it
    /// is confirmed, in which case `flatten` flattens those devices first. `SaveAs` is not the
    /// controller's: the daemon answers it.
    pub(super) async fn eq_op<F, Fut>(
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
        let control = self.control()?;
        match op {
            HostEqOp::Preset {
                name,
                confirm,
                device: _,
            } => {
                let found = presets
                    .iter()
                    .find(|candidate| preset::same_name(&candidate.name, &name))
                    .ok_or_else(|| format!("no preset named {name:?}"))?;
                let correction = preset::host_correction(found)?;
                let held = holders(&found.name);
                let other = held.first().map(|_| found.name.as_str());
                let mut flattened = Vec::new();
                if let BothSides::Ask { name, .. } = preset::both_sides(found, other) {
                    if !confirm {
                        return Err(EqRefusal::Both {
                            name,
                            devices: held,
                        });
                    }
                    flatten(held.clone()).await?;
                    flattened = held;
                }
                let origin = found.source.as_ref().and_then(|s| s.origin.clone());
                let mut control = control.lock().await;
                Ok(control
                    .load(found.name.clone(), origin, correction)
                    .await
                    .map_err(|e| flattened_note(e.to_string(), &flattened, &found.name))?)
            }
            HostEqOp::SaveAs { .. } => Err("the daemon saves a preset itself".to_string().into()),
            op => {
                if matches!(op, HostEqOp::Apply { sink: Some(_), .. }) {
                    return Err(
                        "the daemon puts the computer EQ in front of the default sink; \
                         choose another sink without a daemon"
                            .to_string()
                            .into(),
                    );
                }
                let mut control = control.lock().await;
                Ok(self.run(&mut control, op).await?)
            }
        }
    }

    /// Carry out `op` on `control`, and count one that quiets, whatever it finds ([`EqNow`]).
    async fn run(&self, control: &mut EqControl, op: HostEqOp) -> Result<(), String> {
        if quiets(&op, &control.view()) {
            self.quieted.fetch_add(1, Ordering::SeqCst);
        }
        run_eq_op(control, op).await.map_err(|why| why.to_string())
    }

    /// The EQ of `control`.
    fn now(&self, control: &EqControl) -> EqNow {
        EqNow {
            view: control.view(),
            quieted: self.quieted.load(Ordering::SeqCst),
        }
    }

    /// The EQ once every change asked for before this is done; `None` with no controller.
    pub(super) async fn eq_in_turn(&self) -> Option<EqNow> {
        let control = self.control().ok()?.lock().await;
        Some(self.now(&control))
    }

    /// Whether `still` holds of the EQ as it was last published, or what it is instead.
    pub(super) fn holds_now(&self, still: &Still) -> Result<(), Box<EqNow>> {
        let now = EqNow {
            view: self.eq_view(),
            quieted: self.quieted.load(Ordering::SeqCst),
        };
        match still(&now) {
            true => Ok(()),
            false => Err(Box::new(now)),
        }
    }

    /// Carry out `op`, a change of one stage, if `still` holds of the EQ when its turn comes, looked
    /// at under the lock the change is made under, so no other change comes between the two; else
    /// nothing is changed and the EQ is given as it was found.
    pub(super) async fn eq_op_if(
        &self,
        op: HostEqOp,
        still: &Still,
    ) -> Result<Result<(), String>, Box<EqNow>> {
        let mut control = match self.control() {
            Ok(control) => control.lock().await,
            Err(why) => return Ok(Err(why)),
        };
        let now = self.now(&control);
        if !still(&now) {
            return Err(Box::new(now));
        }
        Ok(self.run(&mut control, op).await)
    }

    /// Carry out `op`, one value of a slider, when its turn comes; `None`, with nothing changed,
    /// when `overtaken` ends before that.
    pub(super) async fn slide(
        &self,
        op: HostEqOp,
        overtaken: Overtaken,
    ) -> Option<Result<(), String>> {
        let control = match self.control() {
            Ok(control) => control,
            Err(why) => return Some(Err(why)),
        };
        tokio::select! {
            biased;
            mut control = control.lock() => Some(self.run(&mut control, op).await),
            () = overtaken => None,
        }
    }

    /// The computer's part of a scene as it plays now (what the controller states, never the
    /// level a hold keeps the chain at), taken under the controller's lock.
    pub(super) async fn scene_part(&self) -> Result<ComputerPart, String> {
        Ok(self.control()?.lock().await.computer_part())
    }

    /// Put a scene's computer part on the computer as one change, under the controller's lock.
    /// A refusal is the controller's words, and says whether the computer's part is nevertheless
    /// not what it was before (a recall that failed after it began to change things and could not
    /// put everything back): the part is read under the same lock, before and after. With `still`,
    /// a part it does not hold for, asked under that lock too, is refused and nothing changes.
    pub(super) async fn scene_recall(
        &self,
        part: ComputerPart,
        still: Option<&Still>,
    ) -> Result<Recalled, SceneRefusal> {
        let words = |why: String| SceneRefusal {
            words: why,
            changed: false,
        };
        let mut control = self.control().map_err(words)?.lock().await;
        if still.is_some_and(|still| !still(&self.now(&control))) {
            return Err(words(CHANGED_MEANWHILE.to_string()));
        }
        let before = control.computer_part();
        let played = control.view();
        let recalled = control.recall(part).await;
        if turned_down(&played, &control.view()) {
            self.quieted.fetch_add(1, Ordering::SeqCst);
        }
        match recalled {
            Ok(recalled) => Ok(recalled),
            Err(failure) => Err(SceneRefusal {
                words: failure.to_string(),
                changed: control.computer_part() != before,
            }),
        }
    }

    /// Tick the controller every 50 ms and have it read its state file again about once a
    /// second, until the task is ended.
    pub(super) async fn tick(&self) {
        let Ok(control) = self.control() else {
            return std::future::pending().await;
        };
        let mut every = tokio::time::interval(TICK);
        every.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        let mut ticks = 0u64;
        loop {
            every.tick().await;
            ticks += 1;
            let mut control = control.lock().await;
            control.tick().await;
            if ticks.is_multiple_of(RELOAD_EVERY) {
                control.reload_if_changed();
                log_unknown_tube_keys(&mut control);
            }
        }
    }

    /// Each EQ view worth sending, passed to `send` no closer than [`VIEW_EVERY`] apart, the
    /// newest value always; the first at once.
    pub(super) async fn mirror(&self, send: impl Fn(EqView)) {
        let Ok(eq) = &self.eq else {
            return send(self.eq_view());
        };
        let mut view = eq.view.clone();
        send(view.borrow_and_update().clone());
        let mut last: Option<Instant> = None;
        loop {
            if view.changed().await.is_err() {
                return;
            }
            if let Some(at) = last {
                tokio::time::sleep_until(at + VIEW_EVERY).await;
            }
            send(view.borrow_and_update().clone());
            last = Some(Instant::now());
        }
    }
}

/// Run the computer's controls for one run of the host until the task is ended: tick the EQ,
/// mirror its view into the host's at most ten times a second, and read the volume while someone
/// watches.
pub(super) async fn run(
    shared: Arc<Shared>,
    generation: u64,
    computer: Arc<Computer>,
    container: bool,
) {
    let put_eq = |eq: EqView| {
        shared.current(generation, || {
            shared.view.send_if_modified(|view| {
                let same = view.eq.as_ref() == Some(&eq);
                if !same {
                    let was = view.eq.replace(eq.clone());
                    super::wake_route_if_unfiltered(&shared, view, was.as_ref(), &eq);
                    super::staged(&shared, view);
                }
                !same
            });
        });
    };
    // A computer side that just ended is still turning its crossfeed off: the start reset of this
    // one runs after it, never beside it.
    let stopping = crate::locks::locked(&shared.stopping).take();
    if let Some(stopping) = stopping {
        let _ = stopping.await;
    }
    tokio::join!(
        computer.start(container),
        computer.tick(),
        computer.mirror(put_eq),
        follow_volume(&shared, generation, &computer),
    );
}

/// Put `volume` in the host view, when it is not already there.
pub(super) fn put_volume(shared: &Shared, volume: Option<HostVolume>) {
    shared.view.send_if_modified(|view| {
        let same = view.volume == volume;
        if !same {
            view.volume = volume;
        }
        !same
    });
}

/// Read the sink at once for the first watcher and then every [`VOLUME_EVERY`], and drop what
/// was read when the last one goes; with nobody watching nothing is read.
async fn follow_volume(shared: &Shared, generation: u64, computer: &Computer) {
    let mut watchers = shared.watchers.subscribe();
    loop {
        if *watchers.borrow_and_update() == 0 {
            shared.current(generation, || put_volume(shared, None));
            if watchers.changed().await.is_err() {
                return;
            }
            continue;
        }
        let read = computer.read_volume().await;
        shared.current(generation, || put_volume(shared, read));
        // Another watcher joining, or one of several leaving, changes nothing: only the last
        // one going ends the reads.
        let next = tokio::time::sleep(VOLUME_EVERY);
        tokio::pin!(next);
        loop {
            tokio::select! {
                () = &mut next => break,
                changed = watchers.changed() => {
                    if changed.is_err() {
                        return;
                    }
                    if *watchers.borrow_and_update() == 0 {
                        break;
                    }
                }
            }
        }
    }
}

/// The sink as a front end shows it: the volume in whole percent, boosted or not.
fn volume_of(state: SinkState) -> HostVolume {
    HostVolume {
        pct: (state.volume.max(0.0) * 100.0).round() as u16,
        muted: state.muted,
        sink: state.name,
    }
}

/// `why` a recall was refused, with the devices that were flattened for it said, so the caller
/// knows what to put back; `why` as it is when none were.
fn flattened_note(why: String, devices: &[String], name: &str) -> String {
    match devices.is_empty() {
        true => why,
        false => format!(
            "{why} The {} was flattened; put its curve back with `svolder eq load {name}`.",
            devices.join(" and the ")
        ),
    }
}

/// Say in the log, once for each read of the file, the `[tube]` keys the settings ignore, naming
/// the file read (the state file, or the settings file when there is no state file).
fn log_unknown_tube_keys(control: &mut EqControl) {
    let file = control.tube_unknown_keys_file().map_or_else(
        svolder_ipc::config::host_eq_state_path,
        std::path::Path::to_path_buf,
    );
    let keys = control.take_tube_unknown_keys();
    if !keys.is_empty() {
        crate::log::warn(&format!(
            "host: ignoring unknown [tube] keys in {}: {}",
            file.display(),
            keys.join(", ")
        ));
    }
}

#[cfg(test)]
mod tests;
