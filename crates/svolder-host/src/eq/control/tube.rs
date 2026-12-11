// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The tube stage in [`EqControl`]: its settings, its lifecycle and its resets.
//!
//! The stage is one stereo node last in the computer EQ's chain (see [`live`](super::super::live)),
//! so the controller that owns the chain owns it. It is a graph-shape change: the node is in the
//! graph only once the stage was first switched on, which applies the chain once with the node (and
//! the plugin file it names) in its config. From then on the node stays, off, and every later
//! switch-on, knob, voicing or preset is a `set-param` line.
//!
//! - **On and off.** On with no chain applies a chain with the EQ flat, as crossfeed does, with the
//!   node in its config; on with a chain that has no node rebuilds it once; on with a chain that
//!   has one sends every port. Off sends `on` 0 and keeps the node; a chain that runs for the tube
//!   alone stays as a pass-through while a stream plays through it (the node and its headroom
//!   stay), and is removed otherwise, taking the node with it.
//! - **Knobs.** Every change of the settings marks them due, and the tick sends the newest ones in
//!   one line (only the ports that differ from the last line), however many changes came between
//!   two ticks. The state file is written once the changes have been quiet for a moment.
//! - **Restarts clean.** The stage is off after the owner starts, after the chain restarts, after
//!   the sample rate changes (PipeWire builds the graph from the config again), after the output
//!   changes and after a graceful stop. The settings and whether the config holds the node
//!   (`tube_loaded`) are kept; a restart finds the node in the config with `on` 0.
//! - **Rebuilds svolder makes stay on.** An apply svolder makes for another reason (a speakers
//!   set, a curve) puts a new chain in front of the sink with the node off; a stage that was on
//!   stays on, and the next tick sends it every port, as crossfeed and the speakers are sent
//!   again.
//! - **The bypass holds it.** The bypass turns the stage off with the others and brings it back
//!   when it ends; a stage that was held is not kept across a restart of the owner, which starts
//!   it off.
//! - **A failed load.** A plugin that cannot be written or loaded leaves the chain applied without
//!   the node, the stage off, a note in the view and the EQ playing.

use super::*;
use crate::eq::live::{TUBE_NODE, tube_params};
use crate::eq::manage::tube_reserve_db;
use crate::eq::tube::{PLUGIN_ENV, TubeOp, TubeSettings, TubeView};
use svolder_tube::ports::CONTROL_INS;

/// What the view says when the stage was found on at the owner's start.
const RESTART_NOTE: &str = "tube turned off: it is off after a restart";

/// The index of the `offset` port among the control inputs.
const OFFSET_AT: usize = svolder_tube::ports::OFFSET - svolder_tube::ports::ON;

/// How many ticks the settings must be unchanged before they are written to the state file.
pub(super) const SAVE_QUIET_TICKS: u64 = 10;

/// The tube stage's part of the controller.
#[derive(Debug)]
pub(super) struct Tube {
    /// The settings, kept while the stage is off.
    pub settings: TubeSettings,
    /// The settings are written to the state file: they were read from it or set by a request.
    pub kept: bool,
    /// Whether the stage plays.
    pub on: bool,
    /// The running chain's config holds the node, on or off.
    pub loaded: bool,
    /// The next apply holds the node whatever `loaded` says: the stage is being switched on.
    pub asked: bool,
    /// The `node.name` of the output the stage was turned on for.
    pub for_output: Option<String>,
    /// What the view says: why the stage is off, or what was wrong.
    pub note: Option<String>,
    /// The settings changed since the last line: the tick sends them.
    pub dirty: bool,
    /// The values of the control ports the node holds, as the last line left them; `None` after a
    /// chain was applied, restarted or lost.
    pub sent: Option<[f32; CONTROL_INS]>,
    /// The node may still play the stage: a reset owes it the off line.
    pub owed_off: bool,
    /// The tick of the last try at the off line that failed.
    pub owed_tried: Option<u64>,
    /// The file that replaces the embedded plugin.
    pub source: Option<PathBuf>,
    /// The tick at which the settings are written, once nothing changes before it.
    pub save_at: Option<u64>,
    /// The bypass that holds turned the stage off: it comes back when the bypass ends.
    pub held: bool,
    /// The whole computer volume in dB the last reading said (the sink's and the node's; 0
    /// until one is read); a muted or unread volume leaves it where it was.
    pub volume_db: f64,
    /// The chain node's own share of it in dB, the part the stage sees (0 until one is read).
    pub node_db: f64,
}

impl Default for Tube {
    fn default() -> Tube {
        Tube {
            settings: TubeSettings::default(),
            kept: false,
            on: false,
            loaded: false,
            asked: false,
            for_output: None,
            note: None,
            dirty: false,
            sent: None,
            owed_off: false,
            owed_tried: None,
            source: std::env::var_os(PLUGIN_ENV)
                .filter(|path| !path.is_empty())
                .map(PathBuf::from),
            save_at: None,
            held: false,
            volume_db: 0.0,
            node_db: 0.0,
        }
    }
}

impl EqControl {
    /// The tube node the next config holds, when the running chain has one or the stage is being
    /// switched on; the plugin file is written by the apply.
    pub(super) fn tube_conf(&self) -> Option<crate::eq::TubeConf> {
        (self.tb.loaded || self.tb.asked).then(|| crate::eq::TubeConf {
            settings: self.tb.settings,
            source: self.tb.source.clone(),
            path: None,
        })
    }

    /// The headroom the chain holds for the tube node while the config has it, on or off: the
    /// preamp pays it on every line, so a switch-on changes no level.
    pub(super) fn tube_reserve(&self) -> f64 {
        tube_reserve_db(self.tb.loaded)
    }

    /// Take the volumes from the newest reading of the computer's volume (the one loudness
    /// follows): the whole of it, and the chain node's share. The chain node applies its volume
    /// before the filter graph, so the tube sees that share; the sink's is applied after the
    /// chain.
    fn tube_read_volume(&mut self) {
        if let Some(level) = self.ld.level
            && !level.muted
            && level.linear.is_finite()
            && level.linear > 0.0
            && level.node.is_finite()
            && level.node > 0.0
        {
            self.tb.volume_db = 20.0 * level.linear.log10();
            self.tb.node_db = 20.0 * level.node.log10();
        }
    }

    /// The `offset` port in dB: what is taken off the recording before the stage (the preamp the
    /// chain plays, the node's volume, the speakers' level while they play, never under 0 dB),
    /// put back in front of the curve and taken off after it, so Amount stays tied to the
    /// recording's level. The sink's volume comes after the chain: it reaches the stage only when
    /// the drive follows the volume.
    fn tube_offset_db(&self) -> f32 {
        // The volume the stage is compensated for: the node's, which is applied before it; with
        // the drive following the volume, the sink's (the whole reading less the node's) is
        // followed instead, as a cut.
        let volume = match self.tb.settings.drive_follows_volume {
            true => self.tb.node_db - self.tb.volume_db,
            false => self.tb.node_db,
        };
        let speakers = match self.sp.on {
            true => self.speakers_view().map_or(0.0, |view| view.loudness_db),
            false => 0.0,
        };
        let (min, max) = {
            let port = svolder_tube::ports::control(OFFSET_AT);
            (f64::from(port.min), f64::from(port.max))
        };
        // Never under 0 dB: a drive under the chain-side level would only raise the stage's
        // makeup gain, and the headroom reserve covers the stage's peaks at the reference level.
        let db = (-self.preamp() - volume - speakers).clamp(min.max(0.0), max);
        // A tenth of a dB: a slider's finer moves are not worth a line each.
        ((db * 10.0).round() / 10.0) as f32
    }

    /// Every control port for a stage that plays, the offset as it stands now.
    fn tube_ports(&mut self) -> [f32; CONTROL_INS] {
        self.tube_read_volume();
        let mut ports = self.tb.settings.ports(true);
        ports[OFFSET_AT] = self.tube_offset_db();
        ports
    }

    /// Whether the tube plays, which keeps the chain running (flat when the EQ is off).
    pub(super) fn tube_keeps_chain(&self) -> bool {
        self.tb.on
    }

    /// Take the tube from `state`: its settings and whether the config holds the node, and a stage
    /// that is never on from a file. A state that says it plays was left by a run that did not
    /// stop gracefully; a change made from outside while it played took it off.
    pub(super) fn adopt_tube(&mut self, state: &HostEqState) {
        let was_on = std::mem::take(&mut self.tb.on);
        self.tb.note = None;
        match state.tube {
            Some(saved) => {
                let (settings, warnings) = saved.repaired();
                self.tb.settings = settings;
                self.tb.kept = true;
                if !warnings.is_empty() {
                    self.tb.note = Some(warnings.join("; "));
                }
            }
            None => {
                self.tb.settings = TubeSettings::default();
                self.tb.kept = false;
            }
        }
        self.tb.loaded = state.tube_loaded && state.on;
        self.tb.sent = None;
        self.tb.dirty = false;
        self.tb.for_output = None;
        self.tb.owed_off = false;
        if state.tube_on {
            self.tb.note = Some(RESTART_NOTE.to_string());
            self.tb.owed_off = true;
        } else if was_on {
            self.tb.note =
                Some("tube turned off: the computer EQ was applied again from outside".to_string());
            self.tb.owed_off = true;
        }
    }

    /// Take the settings kept while no state existed.
    pub(super) fn adopt_tube_settings(&mut self, settings: Option<TubeSettings>) {
        if let Some(saved) = settings {
            let (settings, warnings) = saved.repaired();
            self.tb.settings = settings;
            self.tb.kept = true;
            if !warnings.is_empty() {
                self.tb.note = Some(warnings.join("; "));
            }
        }
    }

    /// An apply put a new chain in front of the sink: it holds the node as the state says, with
    /// the stage off, and nothing sent to the old one is on it.
    pub(super) fn tube_applied(&mut self, state: &HostEqState) {
        // A stage that plays stays on through a rebuild svolder made when the new chain holds the
        // node: the next tick sends it every port, `on` included.
        let stays = self.tb.on && state.tube_loaded;
        if self.tb.on && !stays {
            self.tb.note = Some("tube turned off: the computer EQ chain was rebuilt".to_string());
        }
        self.tb.on = stays;
        self.tb.loaded = state.tube_loaded;
        self.tb.sent = None;
        self.tb.dirty = stays;
        if !stays {
            self.tb.for_output = None;
        }
        self.tb.owed_off = false;
        if let Some(why) = self.chain.take_tube_note() {
            self.tb.note = Some(why);
        }
    }

    /// The graph was built again from its config (a chain that started again, or a new rate): what
    /// was sent to the old node is forgotten, so the next switch-on sends every port. A chain that
    /// started again holds the config's values (`on` 0); a node that stays across a new rate keeps
    /// the controls it was given, so the stage is turned off by a line of its own.
    pub(super) fn tube_rebuilt(&mut self) {
        self.tb.sent = None;
    }

    /// The chain is gone (removed, or found not to run): no node, no stage.
    pub(super) fn tube_gone(&mut self) {
        if self.tb.on {
            self.tb.note = Some("tube turned off: the computer EQ chain was removed".to_string());
        }
        self.tb.on = false;
        self.tb.loaded = false;
        self.tb.sent = None;
        self.tb.dirty = false;
        self.tb.for_output = None;
        self.tb.owed_off = false;
    }

    /// The stage goes off by itself, with `note`; `owes` says whether the node may still play it
    /// (the line that turns it off is owed), and not a chain built from its config again.
    pub(super) fn tube_reset(&mut self, note: String, owes: bool) {
        if !self.tb.on {
            return;
        }
        self.tb.on = false;
        self.tb.for_output = None;
        self.tb.dirty = false;
        self.tb.sent = None;
        self.tb.note = Some(note);
        self.tb.owed_off = owes;
        self.tb.owed_tried = None;
        if !owes {
            let _ = self.save_state();
        }
    }

    /// Whether the bypass has something to hold: the stage plays.
    pub(super) fn tube_playing(&self) -> bool {
        self.tb.on
    }

    /// The bypass turns the stage off and holds it to come back: the line that turns it off goes
    /// to the chain, and nothing is held when it fails.
    pub(super) async fn tube_hold(&mut self) -> Result<(), EqFailure> {
        if !self.tb.on {
            self.tb.held = false;
            return Ok(());
        }
        self.tube_stop().await?;
        self.tb.held = true;
        Ok(())
    }

    /// The bypass ended or did not take: the stage that was held plays again. What stops it is
    /// said in the view's note and returned.
    pub(super) async fn tube_unhold(&mut self) -> Option<String> {
        if !std::mem::take(&mut self.tb.held) {
            return None;
        }
        match self.tube_start().await {
            Ok(()) => None,
            Err(failure) => {
                let said = format!("tube did not come back: {}", failure.what);
                self.tb.note = Some(said.clone());
                Some(said)
            }
        }
    }

    /// Compare the output the stage was turned on for with the one the last look saw: another one
    /// is a reset.
    pub(super) fn check_tube_output(&mut self, now: &OutputSink) {
        if !self.tb.on {
            return;
        }
        match self.tb.for_output.as_deref() {
            Some(was) if was != now.name => {
                let name = now.description.clone().unwrap_or_else(|| now.name.clone());
                self.tube_reset(
                    format!("tube turned off: the output changed to {name}"),
                    true,
                );
            }
            Some(_) => {}
            None => self.tb.for_output = Some(now.name.clone()),
        }
    }

    /// The tube as a screen shows it.
    pub(super) fn tube_view(&self) -> TubeView {
        TubeView {
            on: self.tb.on,
            loaded: self.tb.loaded,
            settings: self.tb.settings,
            bloom_db: self.tb.settings.bloom_db(),
            reserve_db: self.tube_reserve() as f32,
            latency: svolder_tube::stage::latency_for(self.rate()),
            note: self.tb.note.clone(),
        }
    }

    /// Send `params` to the chain's node, which is looked at first when it is not the one the
    /// last look found. Whether the line went.
    async fn tube_send(&mut self, params: Vec<(String, f64)>) -> bool {
        if params.is_empty() {
            return true;
        }
        let Some(node) = self.params.node().await else {
            return false;
        };
        if self.sent.node != Some(node.key()) {
            self.watch().await;
        }
        let Some(vouched) = self.sent.node else {
            return false;
        };
        self.params.send(vouched, &params).await
    }

    /// Whether the running chain's node has the stage's controls, from a fresh look.
    async fn tube_in_chain(&mut self) -> bool {
        self.params.forget_node();
        self.params
            .node()
            .await
            .is_some_and(|node| node.has_tube_controls())
    }

    /// Do what a reset owes the chain: the chain that runs for the tube alone is removed, any
    /// other has the node turned off. One that fails is tried again a second later.
    pub(super) async fn tube_finish(&mut self) {
        if !self.tb.owed_off {
            return;
        }
        if self
            .tb
            .owed_tried
            .is_some_and(|at| self.ticks < at + WATCH_EVERY)
        {
            return;
        }
        if self.running().await == Some(false) {
            self.tb.owed_off = false;
            self.tb.loaded = false;
            self.pin();
            if self.flat {
                self.runs = false;
                self.flat = false;
            }
            let _ = self.save_state();
            return;
        }
        let done = if self.flat && !self.keeps_chain() {
            self.turn_off().await.is_ok()
        } else if self.live_now() && self.tube_in_chain().await {
            let off = vec![(format!("{TUBE_NODE}:on"), 0.0)];
            self.tube_send(off).await
        } else if self.live_now() {
            // The node is not in the graph: nothing plays the stage.
            true
        } else {
            self.apply().await.is_ok()
        };
        match done {
            true => {
                self.tb.owed_off = false;
                let _ = self.save_state();
            }
            false => self.tb.owed_tried = Some(self.ticks),
        }
    }

    /// One tick of the tube: the newest settings go to a stage that plays, in one line, and the
    /// settings are written once nothing has changed for a moment.
    pub(super) async fn tube_step(&mut self) {
        if self.tb.on && self.runs && self.live_now() {
            let ports = self.tube_ports();
            let moved = self
                .tb
                .sent
                .is_some_and(|sent| sent[OFFSET_AT] != ports[OFFSET_AT]);
            let params = tube_params(&ports, self.tb.sent.as_ref());
            if (self.tb.dirty || moved) && self.tube_send(params).await && self.tb.on {
                self.tb.sent = Some(ports);
                self.tb.dirty = false;
            }
        }
        if self.tb.save_at.is_some_and(|at| self.ticks >= at) && !self.tb.dirty {
            self.tb.save_at = None;
            let _ = self.save_settings().await;
        }
    }

    /// A change of the settings: kept, due at the next tick when the stage plays.
    fn tube_changed(&mut self, settings: TubeSettings) {
        self.tb.settings = settings;
        self.tb.kept = true;
        self.tb.dirty = self.tb.on;
        self.tb.save_at = Some(self.ticks + SAVE_QUIET_TICKS);
    }

    /// Change the tube stage. The settings of `Set` must hold numbers inside the plugin's ranges
    /// (and each voicing's output impedance inside its own): anything else is refused in words
    /// that name the value. A change while the stage plays goes out on the next tick, the newest
    /// of several winning; `On` and `Off` go at once.
    pub async fn tube(&mut self, op: TubeOp) -> Result<TubeView, EqFailure> {
        self.rise_ok_until = self.ticks + RISE_OK_TICKS;
        let result = self.tube_inner(op).await;
        self.disarm_climb();
        self.end_bypass_if_on();
        self.publish();
        result.map(|()| self.tube_view())
    }

    /// Switch the stage on or off, as the op does; a recall puts the part's switch back this way.
    pub(super) async fn tube_switch(&mut self, on: bool) -> Result<(), EqFailure> {
        match on {
            true => self.tube_start().await,
            false => self.tube_stop().await,
        }
    }

    async fn tube_inner(&mut self, op: TubeOp) -> Result<(), EqFailure> {
        self.finish_reset().await;
        match op {
            TubeOp::On => self.tube_start().await,
            TubeOp::Off => self.tube_stop().await,
            change => {
                let seed = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map_or(self.ticks as u32, |t| t.subsec_nanos());
                let settings = self
                    .tb
                    .settings
                    .after(&change, seed)
                    .map_err(|why| refusal(why.message, why.hint))?;
                self.tube_changed(settings);
                Ok(())
            }
        }
    }

    /// What stops the stage from playing now (no chain to join, an older svolder's chain, a hold,
    /// no live changes, a rate it cannot run at, settings outside their ranges), as a refusal in
    /// words; `None` when it can start.
    pub(super) async fn tube_refusal(&mut self) -> Option<EqFailure> {
        if let Some(failure) = self.chain.unavailable() {
            return Some(failure);
        }
        if self.legacy {
            return Some(refusal(
                "an older svolder's computer EQ is playing, and the tube cannot join it",
                "Turn the computer EQ off and on, which replaces it",
            ));
        }
        if self.held {
            return Some(refusal(
                HELD_NOTE,
                "Turn the computer EQ off, or change the output",
            ));
        }
        if !self.live {
            return Some(refusal(
                LIVE_NOTE,
                "The tube stage is changed live: use a PipeWire that takes live changes",
            ));
        }
        if let Some(refused) = over_stage_rate("the tube stage runs", self.stage_start_rate().await)
        {
            return Some(refused);
        }
        if let Some(why) = self.tb.settings.problem() {
            return Some(refusal(
                format!("the tube settings cannot be used: {why}"),
                "Set every value inside its range",
            ));
        }
        None
    }

    /// Turn the stage on with the settings as they stand: the chain is there first (applied flat
    /// when none runs, rebuilt once when it has no node), then every port goes in one line.
    async fn tube_start(&mut self) -> Result<(), EqFailure> {
        if self.tb.on {
            return Ok(());
        }
        if let Some(failure) = self.tube_refusal().await {
            return Err(failure);
        }
        self.tb.note = None;
        let had_chain = self.runs;
        let was_flat = self.flat;
        let result = self.tube_start_inner(had_chain).await;
        if result.is_err() {
            self.tb.on = false;
            self.tb.sent = None;
            self.tb.for_output = None;
            // A flat chain applied for this start goes again, so the EQ the user had turned off
            // stays off; one that cannot be removed now is owed its removal.
            if !had_chain && self.runs {
                self.flat = true;
                if self.turn_off().await.is_err() {
                    self.tb.owed_off = true;
                    self.tb.owed_tried = Some(self.ticks);
                }
            } else {
                self.flat = was_flat;
            }
        }
        result
    }

    async fn tube_start_inner(&mut self, had_chain: bool) -> Result<(), EqFailure> {
        let needs_node = !(had_chain && self.tb.loaded && self.tube_in_chain().await);
        if needs_node {
            if !had_chain {
                // The EQ is off: the chain plays flat for the tube alone.
                self.flat = true;
            }
            self.tb.asked = true;
            let applied = self.apply().await;
            self.tb.asked = false;
            applied?;
            if !self.tb.loaded {
                let why = self
                    .tb
                    .note
                    .clone()
                    .unwrap_or_else(|| "the tube stage could not be loaded".to_string());
                return Err(refusal(
                    why,
                    "The computer EQ plays without it; check the plugin file",
                ));
            }
            if had_chain {
                self.tb.note =
                    Some("the computer EQ chain was rebuilt once to add the tube stage".into());
            }
        }
        self.look_output().await;
        let ports = self.tube_ports();
        if !self
            .tube_send(tube_params(&ports, self.tb.sent.as_ref()))
            .await
        {
            return Err(refusal(
                "the tube stage could not be switched on: the line did not reach the chain",
                "Try again",
            ));
        }
        self.tb.sent = Some(ports);
        self.tb.on = true;
        self.tb.dirty = false;
        self.tb.for_output = self.output.as_ref().map(|out| out.name.clone());
        self.save().await
    }

    /// Turn the stage off: the node goes to its bypass and stays in the graph; a chain that runs
    /// for the tube alone is removed.
    async fn tube_stop(&mut self) -> Result<(), EqFailure> {
        if !self.tb.on {
            return Ok(());
        }
        self.tb.on = false;
        self.tb.dirty = false;
        let for_output = self.tb.for_output.take();
        if self.flat && !self.keeps_chain() {
            // With a stream playing through the chain it stays as a pass-through, node and
            // headroom included, so the comparison is not a step of the reserve; else it is
            // removed.
            let off = vec![(format!("{TUBE_NODE}:on"), 0.0)];
            if self.tube_send(off).await {
                if let Some(sent) = self.tb.sent.as_mut() {
                    sent[0] = 0.0;
                }
                match self.keep_passthrough().await {
                    Ok(true) => return Ok(()),
                    Ok(false) => {}
                    Err(failure) => {
                        self.tb.on = true;
                        self.tb.for_output = for_output;
                        return Err(failure);
                    }
                }
            }
            let removed = self.turn_off().await;
            if removed.is_err() {
                self.tb.on = true;
                self.tb.for_output = for_output;
            }
            return removed;
        }
        let off = vec![(format!("{TUBE_NODE}:on"), 0.0)];
        if !self.tube_send(off).await {
            self.tb.on = true;
            self.tb.for_output = for_output;
            return Err(refusal(
                "the tube stage could not be switched off: the line did not reach the chain",
                "Try again",
            ));
        }
        if let Some(sent) = self.tb.sent.as_mut() {
            sent[0] = 0.0;
        }
        self.save().await
    }
}
