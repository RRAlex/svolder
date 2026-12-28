// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The computer's entities on the bridge: following the host's view, announcing the entities
//! [`computer::entries_of`] lists for it, publishing their states and attributes, and carrying out
//! the commands on them. The crossfeed's, the speakers', the loudness's, the bypass's and the
//! levels' entities are announced only while the view carries them.
//!
//! Two read-only entities say what the path to the DAC does to the sound: the path sensor and the
//! PipeWire config's problem sensor ([`computer::path`]). They are judged here, from the view's
//! route and the DACs the bridge publishes, by the IPC crate's judges; a route read needs a hold
//! on the daemon's route reads, which the bridge keeps (slowly) while it is connected and the
//! entities are published.
//!
//! Nothing is announced while the host reports no EQ at all (host audio off): what an earlier
//! announcement left is cleared, once the host has had [`START_SETTLES`] from the start to report
//! one. While it reports the computer's controls unavailable the
//! entities stay and the computer's availability says `offline`. Home Assistant is only ever
//! told what the view says: an EQ whose chain the daemon could not verify reads as the saved
//! state says.

use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::Duration;

use svolder_host::RouteFacts;
use svolder_host::eq::EqView;
use svolder_ipc::host::{
    DacFacts, HostView, ROUTE_NOT_READ, SETUP_LIMIT, SetupSummary, path_line, setup_check,
    sink_is_dac, tube_voicing_word,
};
use svolder_ipc::{HostEqOp, TubeChange};
use svolder_mqtt::computer::path::{self, ConfigLine, ConfigState, PathState};
use svolder_mqtt::computer::{Computer, Kind};
use svolder_mqtt::{computer, payload, topics};
use svolder_profiles::Family;
use tokio::sync::watch;
use tokio::task::{JoinHandle, JoinSet};
use tokio::time::Instant;

use super::discovery::{announce_computer, config_bodies};
use super::line::begin;
use super::state::flush_by;
use super::{BridgeTask, ComputerLink, METERS_EVERY, PublishedDevice, WriteOutcome, watch_view};
use crate::host::{EqSwitch, SlowHolds, Watcher, loudness_op};
use crate::log;

/// How long a start waits for the host to report the computer's EQ before it takes down what an
/// earlier run left: the host's first view comes a moment after the bridge's, and clearing an
/// entity that is about to be announced makes Home Assistant remove and add it again.
pub(super) const START_SETTLES: Duration = Duration::from_secs(3);

/// What the bridge keeps of the computer's EQ.
pub(super) struct Published {
    pub(super) view: watch::Receiver<HostView>,
    pub(super) switch: Arc<dyn EqSwitch>,
    /// Tells the task each time the view changes.
    watcher: JoinHandle<()>,
    /// Whether the view changed since it was last published.
    pub(super) dirty: bool,
    /// The discovery configs announced, by topic.
    pub(super) configs: BTreeMap<String, String>,
    /// The availability last published: `true` for `online`.
    pub(super) available: Option<bool>,
    /// What the entities' state and attributes topics last carried, by topic.
    pub(super) states: BTreeMap<String, String>,
    /// When the levels were last published: they go out at most every [`METERS_EVERY`], a change
    /// sooner than that waits and the last value always lands.
    pub(super) levels_at: Option<Instant>,
    /// The tube amounts commanded.
    tube_amount: Slider,
    /// The loudness strengths commanded.
    loudness_strength: Slider,
    /// Makes the slow hold on the route reads; `None` where nothing reads a route.
    slow: Option<SlowHolds>,
    /// The hold on the route reads, while the broker is connected and the entities published.
    hold: Option<Watcher>,
    /// Whether the broker is connected.
    connected: bool,
    /// Whether what an earlier run left retained has been cleared.
    pub(super) swept: bool,
    /// When the bridge began following the computer.
    pub(super) since: Instant,
}

/// The values one slider was dragged through. Each takes its place in the computer's line as it
/// arrives, among what the other front ends ask for, and leaves the line when a newer one arrives
/// before its turn, so a drag makes one change under way and one waiting.
#[derive(Default)]
pub(super) struct Slider(watch::Sender<u64>);

impl Slider {
    /// Ask `switch` for `op`, the slider's newest value; `what` is the phrase the log says of it.
    fn to(
        &self,
        writes: &mut JoinSet<WriteOutcome>,
        switch: Arc<dyn EqSwitch>,
        what: String,
        op: HostEqOp,
    ) {
        self.0.send_modify(|asked| *asked += 1);
        let mut asked = self.0.subscribe();
        let overtaken = Box::pin(async move {
            if asked.changed().await.is_err() {
                // The slider is gone: no newer value comes.
                std::future::pending::<()>().await;
            }
        });
        begin(writes, (), async move {
            match switch.slide(op, overtaken).await {
                Some(result) => WriteOutcome::Number(what, result),
                None => WriteOutcome::Replaced,
            }
        });
    }
}

impl Drop for Published {
    fn drop(&mut self) {
        self.watcher.abort();
    }
}

impl Published {
    /// Hold the route reads while the broker is connected and the states are published (whether
    /// or not discovery announces the entities), and let go otherwise.
    fn keep_hold(&mut self) {
        let wanted = self.connected && !self.states.is_empty();
        match (wanted, self.hold.is_some()) {
            (true, false) => self.hold = self.slow.as_ref().map(SlowHolds::hold),
            (false, true) => self.hold = None,
            _ => {}
        }
    }
}

impl BridgeTask {
    /// Follow the computer's EQ through `link`, from the first publish on, and take its commands
    /// when commands are on.
    pub(super) fn follow_computer(&mut self, link: ComputerLink) {
        let watcher = tokio::spawn(watch_view(
            link.view.clone(),
            self.me.unit().to_string(),
            self.changes_tx.clone(),
        ));
        if self.config.commands {
            self.client.subscribe(topics::command(
                &self.config.base_topic,
                self.me.unit(),
                "+",
            ));
        }
        self.computer = Some(Published {
            view: link.view,
            switch: link.switch,
            watcher,
            dirty: true,
            configs: BTreeMap::new(),
            available: None,
            states: BTreeMap::new(),
            levels_at: None,
            tube_amount: Slider::default(),
            loudness_strength: Slider::default(),
            slow: link.slow,
            hold: None,
            connected: false,
            swept: false,
            since: Instant::now(),
        });
        self.computer_changed();
    }

    /// Publish what changed for the computer: the entities, their availability and their states.
    pub(super) fn publish_computer(&mut self) {
        let commands_off = self.commands_off_topic();
        let Some(published) = self.computer.as_mut().filter(|c| c.dirty) else {
            return;
        };
        published.dirty = false;
        let (client, me) = (&self.client, &self.me);
        let base = &self.config.base_topic;
        let prefix = &self.config.discovery_prefix;
        let commands = self.config.commands;
        let view = published.view.borrow().clone();
        let eq = view.eq.as_ref().filter(|_| view.available);

        // The first publish takes down what an earlier run left retained, whichever entities it
        // announced and whether or not this run serves the computer. While the host has not yet
        // reported an EQ it waits, so a computer about to be announced is never cleared first;
        // a host that reports none within [`START_SETTLES`] is swept then.
        let due = published.since + START_SETTLES;
        if !published.swept && eq.is_none() && Instant::now() < due {
            published.dirty = true;
            return flush_by(&mut self.flush_at, due);
        }
        let next = eq.map_or_else(BTreeMap::new, |eq| {
            let entries = computer::entries_of(me, base, prefix, commands, eq);
            config_bodies(entries, commands_off.as_deref())
        });
        if !published.swept {
            published.swept = true;
            for topic in leftovers(me, base, prefix, &next, eq.is_some()) {
                client.clear(topic);
            }
        }
        announce_computer(client, &mut published.configs, next);

        let Some(eq) = eq else {
            // No computer EQ: take down what was published.
            if published.available.take().is_some() {
                for topic in computer::state_topics(me, base) {
                    client.clear(topic);
                }
            }
            published.states.clear();
            published.levels_at = None;
            return published.keep_hold();
        };

        let usable = eq.unavailable.is_none();
        if published.available != Some(usable) {
            let word = match usable {
                true => payload::ONLINE,
                false => payload::OFFLINE,
            };
            client.retain(topics::device_availability(base, me.unit()), word);
            published.available = Some(usable);
        }
        if !usable {
            return;
        }

        let was = &mut published.states;
        let mut now = states_of(me, base, eq, view.route.as_ref(), &dacs_of(&self.devices));
        // The EQ switch says its state again with each new preset.
        let preset = topics::diagnostic(base, me.unit(), computer::PRESET_KEY);
        if was.get(&preset) != now.get(&preset) {
            was.remove(&topics::diagnostic(base, me.unit(), computer::EQ_KEY));
        }
        let levels = computer::bypass::levels_topics(me, base);
        let due = published.levels_at.map(|at| at + METERS_EVERY);
        if eq.levels.is_none() {
            published.levels_at = None;
        } else if levels.iter().any(|topic| was.get(topic) != now.get(topic)) {
            match due.filter(|due| Instant::now() < *due) {
                // Too soon after the last publish: the change waits for the flush owed then.
                Some(due) => {
                    published.dirty = true;
                    flush_by(&mut self.flush_at, due);
                    let kept = levels.iter().filter_map(|topic| was.get_key_value(topic));
                    now.extend(kept.map(|(topic, body)| (topic.clone(), body.clone())));
                }
                None => published.levels_at = Some(Instant::now()),
            }
        }
        for topic in computer::state_topics(me, base) {
            match (was.get(&topic), now.get(&topic)) {
                (was, now) if was == now => {}
                (_, Some(body)) if !body.is_empty() => client.retain(topic, body.clone()),
                _ => client.clear(topic),
            }
        }
        published.states = now;
        published.keep_hold();
    }

    /// A command on one of the computer's topics: the EQ, crossfeed, tube, speakers and loudness
    /// switches and the bypass take `ON` or `OFF`, the crossfeed preset, tube voicing and speakers
    /// set selects take one of their options, the tube amount takes a number in dB and the loudness
    /// strength one in percent. EQ ON with nothing kept to apply leaves the EQ off, and speakers ON
    /// with no fetched set chosen leaves them off. `Custom` is no command.
    pub(super) fn computer_command(&mut self, key: &str, body: &[u8]) {
        let drop = |why: &str| {
            log::warn(&format!(
                "mqtt: {}: a command for {key} dropped: {why}",
                self.me.name()
            ))
        };
        let tell = |what: &str| log::info(&format!("mqtt: {}: {what}", self.me.name()));
        let Some(published) = self.computer.as_ref() else {
            return;
        };
        let Some(entity) = computer::commanded(key) else {
            return drop(
                "nothing of the computer but its EQ, crossfeed, tube stage, virtual speakers, \
                 loudness and bypass takes commands",
            );
        };
        let Ok(text) = std::str::from_utf8(body).map(str::trim) else {
            return drop("the payload is not text");
        };
        // Whether a switch goes on; nothing of a select or a number.
        let on = match entity.kind {
            Kind::Switch => match computer::parse(text) {
                Some(on) => on,
                None => return drop(&format!("{text:?} is not ON or OFF")),
            },
            _ => false,
        };
        let word = if on { "on" } else { "off" };
        let view = published.view.borrow().clone();
        let Some(eq) = view.eq.as_ref().filter(|_| view.available) else {
            return drop("computer controls unavailable: host audio is off");
        };
        if let Some(why) = &eq.unavailable {
            return drop(why);
        }
        let (what, op) = match entity.key {
            computer::EQ_KEY => {
                if on && !eq.on && computer::nothing_kept(eq) {
                    return tell(
                        "ON left the EQ off: no EQ points are saved yet; set the EQ up first",
                    );
                }
                (format!("turning the EQ {word}"), HostEqOp::Mode { on })
            }
            computer::bypass::BYPASS_KEY => {
                if eq.bypass.is_none() {
                    return drop("this computer serves no bypass");
                }
                (
                    format!("turning the bypass {word}"),
                    HostEqOp::Bypass { on },
                )
            }
            computer::tube::SWITCH_KEY => {
                let change = if on { TubeChange::On } else { TubeChange::Off };
                let what = format!("turning the tube stage {word}");
                (what, HostEqOp::Tube { change })
            }
            computer::tube::VOICING_KEY => {
                let Some(voicing) = computer::tube::parse_voicing(text) else {
                    return drop(&format!("{text:?} is not a tube voicing"));
                };
                let word = tube_voicing_word(voicing).to_string();
                let change = TubeChange::Voicing { word };
                let what = format!("choosing the tube voicing {text:?}");
                (what, HostEqOp::Tube { change })
            }
            computer::tube::AMOUNT_KEY => {
                let Some(db) = computer::tube::parse_amount(text) else {
                    return drop(&format!("{text:?} is not an amount in dB"));
                };
                let values = BTreeMap::from([("amount".to_string(), db)]);
                let change = TubeChange::Knobs { values };
                let what = format!("setting the tube amount to {text} dB");
                (what, HostEqOp::Tube { change })
            }
            computer::loudness::SWITCH_KEY | computer::loudness::STRENGTH_KEY
                if eq.loudness.is_none() =>
            {
                return drop("this computer serves no loudness");
            }
            // While loudness cannot follow the volume, a change is still taken and saved; it acts
            // once loudness can follow again.
            computer::loudness::SWITCH_KEY => {
                let what = format!("turning loudness {word}");
                (what, loudness_op(Some(on), None))
            }
            computer::loudness::STRENGTH_KEY => {
                let Some(strength) = computer::loudness::parse_strength(text) else {
                    return drop(&format!("{text:?} is not a strength in percent"));
                };
                let what = format!("setting the loudness strength to {text}");
                (what, loudness_op(None, Some(strength)))
            }
            key @ (computer::speakers::SWITCH_KEY | computer::speakers::SET_KEY) => {
                let Some(speakers) = eq.speakers.as_ref() else {
                    return drop("this computer serves no virtual speakers");
                };
                if let Some(why) = &speakers.unavailable {
                    return drop(why);
                }
                let (what, on, set) = if key == computer::speakers::SET_KEY {
                    let Some(id) = computer::speakers::parse_set(speakers, text) else {
                        return drop(&format!("{text:?} is not a fetched set"));
                    };
                    let what = format!("choosing the virtual speakers set {text:?}");
                    (what, None, Some(id))
                } else {
                    if on && computer::speakers::state(speakers).set.is_empty() {
                        return tell(
                            "ON left the virtual speakers off: no fetched set is chosen; choose \
                             one first",
                        );
                    }
                    (
                        format!("turning the virtual speakers {word}"),
                        Some(on),
                        None,
                    )
                };
                let done = true;
                (what, HostEqOp::Speakers { on, set, done })
            }
            _ => {
                let Some(crossfeed) = eq.crossfeed.as_ref() else {
                    return drop("this computer serves no crossfeed");
                };
                if let Some(why) = &crossfeed.unavailable {
                    return drop(why);
                }
                let (what, on, choice) = if entity.key == computer::crossfeed::PRESET_KEY {
                    match computer::crossfeed::parse_preset(crossfeed, text) {
                        None => return drop(&format!("{text:?} is not a crossfeed preset")),
                        Some(computer::crossfeed::Choice::Custom) => {
                            return tell(
                                "Custom is a crossfeed state, not a choice; the settings stay as \
                                 they are",
                            );
                        }
                        Some(computer::crossfeed::Choice::Preset { model, preset }) => (
                            format!("choosing the crossfeed preset {text:?}"),
                            None,
                            Some((model, preset)),
                        ),
                    }
                } else {
                    (format!("turning crossfeed {word}"), Some(on), None)
                };
                let (model, preset) = choice.unzip();
                let op = HostEqOp::Crossfeed {
                    on,
                    model,
                    preset,
                    amount_pct: None,
                    crossover_hz: None,
                    delay_ms: None,
                    done: true,
                };
                (what, op)
            }
        };
        let switch = Arc::clone(&published.switch);
        let slider = match entity.key {
            computer::tube::AMOUNT_KEY => &published.tube_amount,
            computer::loudness::STRENGTH_KEY => &published.loudness_strength,
            key => {
                return self
                    .computer_line
                    .push(&mut self.writes, key.to_string(), async move {
                        WriteOutcome::Computer(what, switch.change(op).await)
                    });
            }
        };
        slider.to(&mut self.writes, switch, what, op);
    }

    /// The end of a command to the computer: say so when it was refused.
    pub(super) fn computer_written(&mut self, what: &str, result: Result<(), String>) {
        if let Err(why) = result {
            log::warn(&format!("mqtt: {}: {what} failed: {why}", self.me.name()));
        }
        // The state is whatever the view says now.
        self.computer_changed();
    }

    /// The broker was reached or lost: the route reads are held only while it is connected.
    pub(super) fn computer_link(&mut self, connected: bool) {
        let Some(computer) = self.computer.as_mut() else {
            return;
        };
        computer.connected = connected;
        if connected {
            self.computer_changed();
        } else {
            computer.keep_hold();
        }
    }

    /// Say `offline` for the computer on the way out, when it was announced, and let go of the
    /// route reads.
    pub(super) fn computer_farewell(&mut self) {
        if let Some(computer) = self.computer.as_mut() {
            computer.hold = None;
        }
        if self
            .computer
            .as_ref()
            .is_some_and(|c| c.available.is_some())
        {
            self.client.retain(
                topics::device_availability(&self.config.base_topic, self.me.unit()),
                payload::OFFLINE,
            );
        }
    }
}

/// What an earlier run may have left retained: all of the unit `computer`, which leaves Home
/// Assistant before the named computer is announced, the entities not in `next`, and, with no EQ
/// `served`, the availability, the states and the attributes.
fn leftovers(
    me: &Computer,
    base: &str,
    prefix: &str,
    next: &BTreeMap<String, String>,
    served: bool,
) -> Vec<String> {
    let old = [true, false].map(|commands| computer::legacy_topics_of(prefix, commands));
    let own = [true, false].map(|commands| computer::topics_of(me, prefix, commands));
    let mut all = old.concat();
    all.extend(computer::legacy_state_topics(base));
    all.extend(own.concat().into_iter().filter(|t| !next.contains_key(t)));
    if !served {
        all.extend(computer::state_topics(me, base));
    }
    all
}

/// What each state and attributes topic of the computer says for `eq` and `route`, by topic.
fn states_of(
    me: &Computer,
    base: &str,
    eq: &EqView,
    route: Option<&RouteFacts>,
    dacs: &[DacFacts],
) -> BTreeMap<String, String> {
    let mut all = BTreeMap::new();
    let mut say = |key: &str, body: &str| {
        all.insert(topics::diagnostic(base, me.unit(), key), body.to_string());
    };
    let (on, preset) = computer::state(Some(eq));
    say(computer::EQ_KEY, on);
    say(computer::PRESET_KEY, &preset);
    if let Some(crossfeed) = &eq.crossfeed {
        let (on, preset) = computer::crossfeed::state(crossfeed);
        say(computer::crossfeed::SWITCH_KEY, on);
        say(computer::crossfeed::PRESET_KEY, &preset);
    }
    let (on, voicing, amount) = computer::tube::state(&eq.tube);
    say(computer::tube::SWITCH_KEY, on);
    say(computer::tube::VOICING_KEY, &voicing);
    say(computer::tube::AMOUNT_KEY, &amount);
    if let Some(loudness) = &eq.loudness {
        let (on, strength) = computer::loudness::state(loudness);
        say(computer::loudness::SWITCH_KEY, on);
        say(computer::loudness::STRENGTH_KEY, &strength);
    }
    if let Some(bypass) = &eq.bypass {
        say(
            computer::bypass::BYPASS_KEY,
            computer::bypass::state(bypass),
        );
    }
    if let Some(levels) = &eq.levels {
        let [chain, own, space] = computer::bypass::levels_state(levels);
        say(computer::bypass::CHAIN_LEVEL_KEY, &chain);
        say(computer::bypass::EQ_LEVEL_KEY, &own);
        say(computer::bypass::SPACE_LEVEL_KEY, &space);
    }
    let speakers = eq.speakers.as_ref().map(computer::speakers::state);
    if let Some(speakers) = &speakers {
        say(computer::speakers::SWITCH_KEY, speakers.on);
        say(computer::speakers::SET_KEY, speakers.set_payload());
    }
    let (path, config) = judge(route, dacs);
    say(path::PATH_KEY, path.state);
    say(path::CONFIG_KEY, config.payload());

    let levels = eq.levels.as_ref().map(computer::bypass::levels_attributes);
    let set = speakers.map(|speakers| speakers.attributes_payload().to_string());
    let attributes = [
        (computer::bypass::CHAIN_LEVEL_KEY, levels),
        (computer::speakers::SET_KEY, set),
        (path::PATH_KEY, Some(path.attributes)),
        (path::CONFIG_KEY, Some(config.attributes)),
    ];
    for (key, body) in attributes {
        all.extend(body.map(|body| (topics::attributes(base, me.unit(), key), body)));
    }
    all
}

/// The DACs the bridge publishes, as the page reads them: what each one reports of its end of the
/// path.
fn dacs_of(devices: &BTreeMap<String, PublishedDevice>) -> Vec<DacFacts> {
    devices
        .values()
        .filter_map(|published| {
            let feed = published.feed.borrow();
            let profile = feed.profile.as_ref().filter(|p| p.family == Family::Dac)?;
            Some(feed.dac_facts(profile))
        })
        .collect()
}

/// What the path sensor and the config sensor say for `route` against the DAC that is its sink:
/// the path judged by the IPC crate's `path_line` (a sink that is no configured DAC reads
/// `not_this_dac` and is named), the config by its `setup_check`, and only while the sink is a
/// DAC. A config that was not fully read says nothing, never `OFF`.
fn judge(route: Option<&RouteFacts>, dacs: &[DacFacts]) -> (PathState, ConfigState) {
    let Some(route) = route else {
        return (
            path::path_state(path::NOT_READ, &[ROUTE_NOT_READ.to_string()], None, None),
            path::config_unjudged(),
        );
    };
    let dac = route
        .sink
        .as_ref()
        .and_then(|sink| dacs.iter().find(|dac| sink_is_dac(sink, dac)));
    let line = path_line(route, dac.unwrap_or(&DacFacts::default()));
    let state = match (&route.sink, &line.verdict) {
        (None, _) => path::NOT_READ,
        (_, verdict) => verdict.key(),
    };
    let said = path::path_state(
        state,
        &line.words,
        line.sentence().as_deref(),
        dac.map(|dac| dac.display.as_str()),
    );
    if dac.is_none() {
        return (said, path::config_unjudged());
    }
    let check = setup_check(route);
    let problem = match check.summary {
        SetupSummary::Untouched => Some(false),
        SetupSummary::Changes(_) => Some(true),
        SetupSummary::Unread(_) | SetupSummary::NotRead | SetupSummary::OtherVersion => None,
    };
    let lines: Vec<ConfigLine> = check
        .lines
        .iter()
        .map(|line| ConfigLine {
            key: &line.key,
            outcome: line.outcome.key(),
            words: &line.words,
        })
        .collect();
    let config = path::config_state(
        problem,
        check.summary.key(),
        &check.summary_words(),
        &check.sink,
        SETUP_LIMIT,
        &lines,
    );
    (said, config)
}
