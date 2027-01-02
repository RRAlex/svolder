// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! One tokio task per configured device, the actor: it owns that device's `Session` and its
//! readings, keeps the link up, publishes every status it reads, and runs the commands the
//! handler forwards to it.
//!
//! The actor also owns what its device is known by: the profile it converts values through, the
//! last advertisement seen, the passphrase entry and its verdict, the link history and the ring
//! of recent readings. [`spawn`] starts it and returns a [`DeviceHandle`], the one door to it;
//! the children are its parts:
//! - `answers`: the response codes and words an actor answers with.
//! - `attempt`: one discover-and-connect attempt, run in a task of its own.
//! - `awaited`: the writes to a device that takes its time, answered while others go on.
//! - `commands`: answering one command.
//! - `entry`: adopting a changed config entry or profile registry.
//! - `history`: the day of link changes.
//! - `link`: keeping the link up, and waiting between attempts.
//! - `passphrase`: the code, its verdict and its refusals.
//! - `publish`: what the actor reports to the handle, the feed and the event stream.
//! - `ring`: the half hour of readings.

mod answers;
mod attempt;
mod awaited;
mod commands;
mod entry;
mod history;
mod link;
mod passphrase;
mod publish;
mod ring;

#[cfg(test)]
pub(crate) use answers::error_for;
pub use answers::{Refused, code_for, without_bluetooth};
pub(crate) use answers::{not_connected, outdated};

use std::collections::{BTreeMap, BTreeSet, HashMap, VecDeque};
use std::sync::atomic::AtomicI64;
use std::sync::{Arc, Mutex};

use svolder_ble::{Advertisement, DeviceState, Episode, Heading, Look, Session, Transport, Word};
use svolder_ipc::config::DeviceConfig;
use svolder_ipc::{Event, OnWay, PassphraseNote, Response, VolumeGoal};
use svolder_profiles::history::Window;
use svolder_profiles::{Profile, Registry};
use svolder_proto::{FunctionId, Message, UnitId};
use tokio::sync::{broadcast, mpsc, oneshot, watch};

use crate::locks::locked;
use crate::log;
use crate::scanner::Scanner;
use crate::writer::{ClimbView, Handed, Writer};
use awaited::Awaited;
use history::History;
#[cfg(test)]
pub(crate) use history::TEST_CLOCK;
pub(crate) use history::wall_ms;

#[cfg(test)]
use answers::no_eq;
#[cfg(test)]
use attempt::{Attempt, Carried, connect_attempt, discover};
#[cfg(test)]
use commands::{build_raw, refuse};
#[cfg(test)]
use futures::StreamExt;
#[cfg(test)]
use history::HISTORY_CAP;
#[cfg(test)]
use link::AttemptEnd;
#[cfg(any(test, doc))]
use link::RETRY_SCHEDULE;
#[cfg(test)]
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(test)]
use std::time::Duration;
#[cfg(test)]
use svolder_ble::BleError;
#[cfg(test)]
use svolder_profiles::ProfileError;
#[cfg(test)]
use svolder_proto::{Passphrase, ProtoError, Value};

/// Commands queued for one device before a sender waits for room.
const COMMAND_QUEUE: usize = 32;
/// Events buffered for one subscriber before it is told it lagged.
const EVENT_QUEUE: usize = 256;

/// One thing the handler asks a device's actor to do.
pub enum Command {
    /// Every reading the device has confirmed.
    State,
    /// One control's confirmed reading.
    Get {
        /// The profile key to read.
        key: String,
    },
    /// Set one control from a literal value, or `up`/`down` by `step`.
    Set {
        /// The profile key to set.
        key: String,
        /// The value as the user wrote it.
        value: String,
        /// How far `up`/`down` moves a level control.
        step: i64,
        /// Send without waiting for the echoed status.
        no_wait: bool,
    },
    /// Set a level to a step the writer worked out as `basis` says, looked at once more as it goes
    /// out ([`svolder_ble::Session::set_step`]): a climb's step and a lowering that no longer hold
    /// are not written, and answered with the reading, but for a lowering with a louder step on its
    /// way, which is written as the reading; a press is counted again from the reading. While the
    /// device has not said where the level stands a press is refused, and a lowering of the volume
    /// goes to three quarters of its range at most. One that names the report it was worked out from
    /// ([`Look::word`]) may have to be worked out again, where the device has said more since
    /// ([`svolder_ble::BleError::Outdated`]): the feed holds that by then.
    Step {
        /// The level's profile key.
        key: String,
        /// The raw step to write, as [`Command::Set`] takes a value.
        value: String,
        /// Send without waiting for the echoed status.
        no_wait: bool,
        /// By what the step is looked at once more.
        look: Look,
        /// The lowest level asked for since: a step above it is outdated too.
        most: Arc<AtomicI64>,
        /// Where the step comes from that is worked out again in place of one that is outdated. It is
        /// carried out before every other command that waits.
        again: Option<oneshot::Receiver<Handing>>,
    },
    /// Set one function id directly.
    Raw {
        /// The dotted function id.
        id: String,
        /// The wire type its value carries.
        value_type: String,
        /// The value as the user wrote it.
        value: String,
        /// Send without waiting for the echoed status.
        no_wait: bool,
    },
    /// A write to a control of a device that takes its time ([`Profile::takes_time`]), sent without
    /// waiting: `Ack` once it is handed over, so that the actor goes on with other commands, and how
    /// it ended to `landed` once the device has shown it. Any other answer is the end of it, and
    /// `landed` is dropped.
    Watched {
        /// The write: a [`Command::Set`], [`Command::Step`] or [`Command::Raw`] with `no_wait`.
        command: Box<Command>,
        /// Where the answer of a waited write goes.
        landed: oneshot::Sender<Response>,
    },
    /// Every tone-control reading the device has confirmed.
    EqShow,
    /// Set one band's frequency, gain or Q. `band` is 1-based, as on the wire.
    EqSet {
        /// The 1-based band number.
        band: usize,
        /// `f`, `g` or `q`, spelled out or abbreviated.
        param: String,
        /// The value in Hz, dB or Q.
        value: f64,
        /// Send without waiting for the echoed status.
        no_wait: bool,
    },
    /// Select the tone-control mode.
    EqMode {
        /// `flat`, `eq` or `loudness`.
        mode: String,
        /// Send without waiting for the echoed status.
        no_wait: bool,
    },
    /// Change the device's passphrase: the one sanctioned path to function 250.
    Passphrase {
        /// The new passphrase's four digits.
        digits: String,
    },
    /// Ask the device for its readings again: it may stand at a step it never read back
    /// ([`svolder_ble::Session::ask_again`]).
    AskAgain,
    /// Ask the device to show itself (function 200), on the link the actor holds. Not on the
    /// `needs_link` list: a device that is away answers not connected without the wait ending.
    Identify,
    /// Adopt a freshly loaded profile registry and re-resolve this device's profile.
    Reload(Arc<Registry>),
    /// Adopt a changed entry for this device: the passphrase to encode with, the profile to
    /// name its controls through, and the labels its inputs carry. The unit id is the one
    /// thing this cannot change, since it is the device the actor is talking to.
    Configure(DeviceConfig),
    /// End the wait between connect attempts and try the device now (the web UI's Try now). A
    /// device that holds a link is left as it is.
    Wake,
    /// The adapter changed under the actor: drop the link it holds, or the one an attempt in
    /// flight is about to hand over, and connect again through the transport as it now stands.
    Reconnect,
    /// Close the session and stop the actor.
    Shutdown,
}

impl Command {
    /// What a step was worked out from, for a test's stand-in device.
    #[cfg(test)]
    pub fn look(&self) -> Option<Look> {
        match self {
            Command::Watched { command, .. } => command.look(),
            Command::Step { look, .. } => Some(*look),
            _ => None,
        }
    }

    /// A worked out step as the plain set it is, for a test's stand-in device; any other as it is.
    #[cfg(test)]
    pub fn into_set(self) -> Command {
        match self {
            Command::Watched { command, .. } => command.into_set(),
            Command::Step {
                key,
                value,
                no_wait,
                ..
            } => Command::Set {
                key,
                value,
                step: 1,
                no_wait,
            },
            command => command,
        }
    }

    /// Whether this command has to reach the device to mean anything. Reads answer from the
    /// last known state, and `Raw` carries its own function id, so neither is on the list.
    /// `Identify` is not on it either: it is a cue, not a change, so it never ends the wait
    /// between connect attempts; the actor refuses it itself while there is no link.
    fn needs_link(&self) -> bool {
        if let Command::Watched { command, .. } = self {
            return command.needs_link();
        }
        matches!(
            self,
            Command::Set { .. }
                | Command::Step { .. }
                | Command::EqSet { .. }
                | Command::EqMode { .. }
                | Command::Passphrase { .. }
        )
    }

    /// Whether this command is a reason to stop waiting between connect attempts and try the
    /// device now, against the entry the actor is running as `config`.
    ///
    /// True for a command that needs the link (the sender is at the device), or a changed
    /// config entry (passphrase, profile, input labels) since the next attempt uses it, or a
    /// `Wake`, which asks for exactly that.
    /// `Reload` alone, or a `Configure` that repeats the current entry, does not count — a
    /// bare profile reload would otherwise restart every waiting device's schedule.
    fn ends_the_wait(&self, config: &DeviceConfig) -> bool {
        self.needs_link()
            || matches!(self, Command::Wake | Command::Reconnect)
            || matches!(self, Command::Configure(entry) if entry != config)
    }
}

/// What `devices` reports for one device, updated by its actor as the link changes.
#[derive(Debug, Clone)]
pub struct LiveInfo {
    /// The device's unit id.
    pub unit: String,
    /// The advertised product id, once one has been seen.
    pub product_id: u16,
    /// The advertised product name, once one has been seen.
    pub product: Option<String>,
    /// The advertised firmware build, once one has been seen.
    pub firmware: u16,
    /// The name of the profile the actor resolved for this device.
    pub profile: String,
    /// True while the actor holds a link.
    pub connected: bool,
    /// True when the readings are from before a disconnect.
    pub stale: bool,
    /// When the actor runs its next discover-and-connect attempt, while it is waiting
    /// between attempts. `None` while a link is up and while an attempt is running.
    pub next_attempt: Option<tokio::time::Instant>,
    /// How the configured passphrase disagrees with the advertisement the actor holds, while
    /// it does and the device has not shown the code works.
    pub passphrase_note: Option<PassphraseNote>,
    /// While the connects keep failing on one adapter and another hears the device: what each
    /// hears and the adapter to switch to.
    pub adapter_hint: Option<svolder_ipc::AdapterHint>,
    /// Bumped whenever the hint is cleared, so a scan that began before cannot set one after.
    pub hint_epoch: u64,
    /// True while the link the actor holds has been refused its code and no changed code has
    /// lifted it.
    pub refused: bool,
    /// How strong the device's signal last was, where that was heard and when. Kept as it was
    /// when the link goes away, and replaced by the next advertisement that carries one.
    pub signal: Option<svolder_ipc::Signal>,
    /// Every change of the link the actor has made within the last day.
    pub history: Arc<Mutex<History>>,
    /// The last half hour of the device's readings.
    pub ring: Arc<Mutex<ring::Ring>>,
}

/// What the MQTT client reads one device through, kept by its actor: the name the file gives
/// it, its profile once the device has been seen, its firmware, its link, and every reading it
/// has confirmed. The bridge only ever reads this; what it writes goes through the command
/// channel, as every other request does.
#[derive(Debug, Clone, Default)]
pub struct Feed {
    /// The configured name.
    pub name: String,
    /// The unit id, as the sixteen hex characters the topics are built from.
    pub unit: String,
    /// The profile the actor names and converts values with. `None` until the device has been
    /// seen, since until then the actor holds a placeholder that describes nothing the device
    /// has.
    pub profile: Option<Arc<Profile>>,
    /// The advertised firmware build, once the device has been seen.
    pub firmware: Option<u16>,
    /// How strong the device's signal last was, where that was measured and when: what the
    /// bridge's signal sensor publishes. Kept as it was while the link is gone.
    pub signal: Option<svolder_ipc::Signal>,
    /// True while the actor holds a link.
    pub connected: bool,
    /// How many links the actor has held: the number of the one that is up.
    pub links: u64,
    /// Whether the device has yet to say where its volume stands, since it came back on or on the
    /// link that is up: what the volume reads until then is from before
    /// ([`Session::unheard`](svolder_ble::Session::unheard)).
    pub unheard: bool,
    /// The same of a control that mutes the device ([`Session::said`](svolder_ble::Session::said)).
    pub mute_unheard: bool,
    /// How many times the device has gone from on to standby, off or warming up
    /// ([`Session::power_offs`](svolder_ble::Session::power_offs)).
    pub power_offs: u64,
    /// Every reading the device has confirmed, in function-id order: what `state` answers
    /// with.
    pub readings: Vec<Message>,
    /// The functions among [`Feed::readings`] whose reading is kept from before the link that is
    /// up (every one while none is): the device has not reported them on it, so they are shown
    /// and nothing is worked out from them ([`Feed::current`]).
    pub kept: BTreeSet<FunctionId>,
    /// When the actor last heard each reading from the device, in unix milliseconds: what a
    /// reading's `heard_at_ms` is answered from. A reading kept from before a disconnect keeps
    /// its stamp.
    pub heard_at: BTreeMap<FunctionId, u64>,
    /// What each level read as the last waited write to it went out, and what else than the value
    /// written the device reported of it before the echo: a knob turned while a write was on its
    /// way. The echo has replaced them in [`Feed::readings`], so who follows a level through its own
    /// writes finds them here. For a step that was not written ([`Command::Step`]), what the device
    /// had reported of the level by then. In place before the write is answered.
    pub overtaken: BTreeMap<FunctionId, Vec<i64>>,
    /// The levels whose last write was a press the session counted again ([`Command::Step`]): the
    /// raw step it was handed over as, then the one it was written as. In place before the write is
    /// answered.
    pub recounted: BTreeMap<FunctionId, (i64, i64)>,
    /// Where each level is on its way to, on a device that takes its time
    /// ([`Session::heading`](svolder_ble::Session::heading)). In place before the write is answered,
    /// `Ack` included.
    pub headings: BTreeMap<FunctionId, Heading>,
    /// The device's last report of each function, for those it has reported on the link that is up and
    /// since it last came on ([`Session::word`](svolder_ble::Session::word)): the one that
    /// [`Feed::readings`] shows.
    pub words: BTreeMap<FunctionId, Word>,
}

impl Feed {
    /// Function `id`'s raw reading, when the device has reported it on the link that is up: what
    /// a change may be worked out from. A reading kept from before a lost link may be far from
    /// where the device stands now, its knob turned meanwhile, so it is none.
    pub fn current(&self, id: FunctionId) -> Option<i64> {
        self.readings
            .iter()
            .find(|m| m.id == id && !self.kept.contains(&id))
            .and_then(|m| m.value.as_i64())
    }

    /// The step the level `id` is on its way to, on a device that takes its time, for as long as that
    /// may take: every reading on the way is one of its own.
    pub fn heads_to(&self, id: FunctionId) -> Option<i64> {
        self.current(id)?;
        let on = self.headings.get(&id)?;
        (tokio::time::Instant::now() < on.until).then_some(on.to)
    }

    /// The step a change of the level `id` is worked out from: the one it is on its way to, else
    /// [`Feed::current`] ([`Heading::goes_on_from`]).
    pub fn level(&self, id: FunctionId) -> Option<i64> {
        let reading = self.current(id)?;
        let on = self.headings.get(&id);
        Some(on.map_or(reading, |on| on.goes_on_from(reading)))
    }

    /// [`Feed::heads_to`] in words, for the front ends, while the level is not there.
    pub fn on_way(&self, id: FunctionId) -> Option<Box<OnWay>> {
        let to = self.heads_to(id)?;
        let reading = self.readings.iter().find(|m| m.id == id)?;
        OnWay::of(self.profile.as_deref()?, reading, to)
    }

    /// Function `id`'s raw reading kept from before the link that is up, while the device has not
    /// reported it on it: what the front ends show, and never where the device is.
    pub fn kept_reading(&self, id: FunctionId) -> Option<i64> {
        self.readings
            .iter()
            .find(|m| m.id == id && self.kept.contains(&id))
            .and_then(|m| m.value.as_i64())
    }

    /// [`Feed::current`] as a scene reads a control: a toggle is the step 0 or 1
    /// ([`svolder_profiles::scene::raw_of`]).
    pub fn current_step(&self, id: FunctionId) -> Option<i64> {
        svolder_profiles::scene::raw_of(&self.readings)(id).filter(|_| !self.kept.contains(&id))
    }

    /// What the device, a DAC of `profile`, reports of its end of the path.
    pub fn dac_facts(&self, profile: &Profile) -> svolder_ipc::DacFacts {
        let raw = svolder_profiles::scene::raw_of(&self.readings);
        svolder_ipc::DacFacts::of(profile, self.connected, raw)
    }
}

/// The handler's end of one device actor.
pub struct DeviceHandle {
    /// The configured name.
    pub name: String,
    /// The configured unit id, which is the device this actor talks to and the one thing a
    /// reload cannot change without starting another actor.
    pub udid: String,
    /// Commands, each with the channel its response comes back on.
    pub commands: mpsc::Sender<(Command, oneshot::Sender<Response>)>,
    /// Every write to the device goes through here, in the order it is asked for, before the
    /// actor's channel.
    pub writer: Writer,
    /// Events this device publishes; subscribe for a fresh receiver.
    pub events: broadcast::Sender<Event>,
    /// Identity and link state, as the actor last left them.
    pub info: Arc<Mutex<LiveInfo>>,
    /// What the MQTT client reads the device through; clone it for a receiver of one's own.
    pub feed: watch::Receiver<Feed>,
}

impl DeviceHandle {
    /// Whether `selector` names this device: its configured name, its product name, or a
    /// prefix of its unit id, none of them case-sensitive.
    ///
    /// An empty selector names nothing: every unit id starts with the empty string, so without
    /// this it would match whatever device happened to be checked first instead of nothing.
    pub fn matches(&self, selector: &str) -> bool {
        if selector.is_empty() {
            return false;
        }
        if self.name.eq_ignore_ascii_case(selector) {
            return true;
        }
        let info = locked(&self.info).clone();
        let lower = selector.to_ascii_lowercase();
        info.product
            .as_deref()
            .is_some_and(|p| p.eq_ignore_ascii_case(selector))
            || info.unit.to_ascii_lowercase().starts_with(&lower)
    }

    /// Whether `selector` is the whole of this device's unit id, case aside.
    pub fn unit_is(&self, selector: &str) -> bool {
        locked(&self.info).unit.eq_ignore_ascii_case(selector)
    }

    /// The same actor under the name the configuration file now spells it with.
    ///
    /// Everything that reaches the actor is shared with the handle this was made from — the
    /// command channel, the events, the identity and link state it publishes — so a rename
    /// costs the device nothing: the link stays up, and only what the daemon calls it changes.
    pub fn renamed(&self, name: &str) -> DeviceHandle {
        DeviceHandle {
            name: name.to_string(),
            udid: self.udid.clone(),
            commands: self.commands.clone(),
            writer: self.writer.clone(),
            events: self.events.clone(),
            info: Arc::clone(&self.info),
            feed: self.feed.clone(),
        }
    }

    /// The `history` reply for this device: its link changes within the last `span_secs`
    /// seconds and the one before them, empty for a device that has never had a link.
    pub fn history(&self, span_secs: u64) -> Response {
        let now_ms = wall_ms();
        let history = Arc::clone(&locked(&self.info).history);
        let transitions = locked(&history).within(now_ms, span_secs);
        Response::History {
            device: self.name.clone(),
            now_ms,
            transitions,
        }
    }

    /// The `readings` reply for this device: the last `span_secs` seconds (at most
    /// [`svolder_ipc::READINGS_SPAN_SECS`]) of its readings, binned by the second, and its link's
    /// changes in that span, the presets recalled on it in that span, and the signal strengths
    /// heard in it. Each series and the link's changes start with the newest point from before
    /// the span, which says what held when it began.
    pub fn readings(&self, span_secs: u64) -> Response {
        let now_ms = wall_ms();
        let now = std::time::Instant::now();
        let span_secs = span_secs.min(svolder_ipc::READINGS_SPAN_SECS);
        let (ring, history) = {
            let info = locked(&self.info);
            (Arc::clone(&info.ring), Arc::clone(&info.history))
        };
        let profile = self.feed.borrow().profile.clone();
        let span = std::time::Duration::from_secs(span_secs);
        // One hold of the ring for its three answers: each is taken in a statement of its own,
        // since a guard made inside the answer below would live to its end.
        let (series, recalls, signal) = {
            let ring = locked(&ring);
            (
                ring.series_out(profile.as_deref(), now, now_ms, span),
                ring.recalls_out(now, now_ms, span),
                ring.signal_out(now, now_ms, span),
            )
        };
        let link = locked(&history).within(now_ms, span_secs);
        Response::Readings {
            device: self.name.clone(),
            now_ms,
            bin_ms: u64::try_from(Window::DAEMON.bin.as_millis()).unwrap_or(1000),
            series,
            recalls,
            link,
            signal,
        }
    }

    /// When the link was last lost, in unix milliseconds: the newest change of the day's
    /// history, when it is a loss. None while the link is up and for a device that has had no
    /// link within the history.
    pub fn lost_at_ms(&self) -> Option<u64> {
        let history = Arc::clone(&locked(&self.info).history);
        let newest = locked(&history).newest();
        newest.filter(|change| !change.connected).map(|c| c.at_ms)
    }

    /// The ids of the device's key readings, in order: the signal strength, which every device
    /// has, then the keys its profile marks, once the device has been seen and the actor knows
    /// which profile that is.
    pub fn key_readings(&self) -> Vec<String> {
        let profile = self.feed.borrow().profile.clone();
        std::iter::once(svolder_ipc::SERIES_SIGNAL)
            .chain(profile.iter().flat_map(|profile| profile.key_readings()))
            .map(str::to_string)
            .collect()
    }

    /// Whether this is the device that sends `advert`.
    pub fn sends(&self, advert: &Advertisement) -> bool {
        self.udid
            .parse::<UnitId>()
            .is_ok_and(|unit| unit == advert.unit_id())
    }

    /// Take a hearing of the device by a listen that was not its own (the `scan` verb's, a
    /// walk's) as its signal: the strength the advertisement carries, heard now, and a point of
    /// its signal series. An advertisement that carries no strength changes nothing.
    pub fn heard_on_air(&self, advert: &Advertisement) {
        let Some(dbm) = advert.rssi else {
            return;
        };
        let ring = {
            let mut info = locked(&self.info);
            info.signal = Some(svolder_ipc::Signal {
                dbm,
                source: svolder_ipc::SignalSource::Advert,
                heard_at_ms: history::wall_ms(),
            });
            Arc::clone(&info.ring)
        };
        locked(&ring).heard_signal(dbm, std::time::Instant::now());
    }

    /// This device's row for the `devices` verb.
    ///
    /// The moment of the next connect attempt is reported as the whole seconds left until
    /// it, rounded up, so a device that is waiting out a long step of the retry schedule says
    /// how long it is waiting for rather than only that it is not connected.
    pub fn describe(&self) -> svolder_ipc::DeviceInfo {
        let info = locked(&self.info).clone();
        let retry_in_secs = info.next_attempt.map(|at| {
            let left = at.saturating_duration_since(tokio::time::Instant::now());
            left.as_secs() + u64::from(left.subsec_nanos() > 0)
        });
        svolder_ipc::DeviceInfo {
            name: self.name.clone(),
            unit: info.unit,
            product_id: info.product_id,
            product: info.product,
            firmware: info.firmware,
            profile: info.profile,
            connected: info.connected,
            stale: info.stale,
            retry_in_secs,
            passphrase_note: info.passphrase_note,
            refused: info.refused,
            recalled: self.writer.recalled().borrow().clone(),
            signal: info.signal,
            key_readings: self.key_readings(),
            adapter_hint: info.adapter_hint,
            unreachable: None,
        }
    }
}

/// Start the actor for one configured device and hand back the handle to reach it.
///
/// `scanner` is shared by every actor and the handler's own `scan`: an actor looking for its
/// device shares the listen that is running with every other actor looking for theirs.
pub fn spawn(
    transport: Arc<dyn Transport>,
    registry: Arc<Registry>,
    config: DeviceConfig,
    scanner: Arc<Scanner>,
) -> Result<DeviceHandle, String> {
    spawn_reporting(transport, registry, config, scanner, None)
}

/// How a probe's first discover-and-connect attempt ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FirstAttempt {
    /// The link is up and the device has said something on it; `refused` when it turned the
    /// passphrase away.
    Connected {
        /// whether the device refused the code
        refused: bool,
    },
    /// The attempt failed, or the link it opened was lost or stayed silent; `heard` when a listen
    /// heard the device before that.
    Failed {
        /// whether the device was heard
        heard: bool,
    },
}

/// [`spawn`] for a passphrase test: the same actor, which also says how its first attempt ended
/// on the receiver handed back. It is meant to be asked to shut down once that answer is in.
pub fn spawn_probe(
    transport: Arc<dyn Transport>,
    registry: Arc<Registry>,
    config: DeviceConfig,
    scanner: Arc<Scanner>,
) -> Result<(DeviceHandle, oneshot::Receiver<FirstAttempt>), String> {
    let (first, answer) = oneshot::channel();
    spawn_reporting(transport, registry, config, scanner, Some(first)).map(|h| (h, answer))
}

/// [`spawn`], with the sender a probe's first attempt is reported on.
fn spawn_reporting(
    transport: Arc<dyn Transport>,
    registry: Arc<Registry>,
    config: DeviceConfig,
    scanner: Arc<Scanner>,
    first_attempt: Option<oneshot::Sender<FirstAttempt>>,
) -> Result<DeviceHandle, String> {
    let unit: UnitId = config
        .udid
        .parse()
        .map_err(|_| format!("device {}: bad udid {:?}", config.name, config.udid))?;
    let (commands, rx) = mpsc::channel(COMMAND_QUEUE);
    let (events, _) = broadcast::channel(EVENT_QUEUE);
    let info = Arc::new(Mutex::new(LiveInfo {
        unit: unit.to_string(),
        product_id: 0,
        product: None,
        firmware: 0,
        profile: String::new(),
        connected: false,
        stale: true,
        next_attempt: None,
        passphrase_note: None,
        adapter_hint: None,
        hint_epoch: 0,
        refused: false,
        signal: None,
        history: Arc::default(),
        ring: Arc::default(),
    }));
    let (feed, feed_rx) = watch::channel(Feed {
        name: config.name.clone(),
        unit: unit.to_string(),
        ..Feed::default()
    });
    let udid = config.udid.clone();
    let writer = Writer::spawn(commands.clone(), feed_rx.clone());
    let actor = Actor {
        name: config.name.clone(),
        unit,
        profile: Registry::generic(0),
        advert: None,
        config,
        transport,
        registry,
        scanner,
        events: events.clone(),
        info: Arc::clone(&info),
        feed,
        session: None,
        last_state: DeviceState::default(),
        written: HashMap::new(),
        again: None,
        handed: None,
        awaited: Vec::new(),
        climb: writer.climb(),
        told: BTreeMap::new(),
        last_failure: None,
        note: None,
        failures: 0,
        drop_due: false,
        farewell: None,
        episode: Episode::default(),
        first_attempt,
    };
    let name = actor.name.clone();
    tokio::spawn(actor.run(rx));
    tokio::spawn(forward(
        feed_rx.clone(),
        writer.recalled(),
        writer.climb(),
        writer.goal(),
        events.clone(),
        Arc::clone(&locked(&info).ring),
    ));
    Ok(DeviceHandle {
        name,
        udid,
        commands,
        writer,
        events,
        info,
        feed: feed_rx,
    })
}

/// Push the writer's recall memory, its climb and the volume's goal on the device's events as they
/// change, under the name the feed carries, and note each recall in the ring, until the writer
/// stops.
async fn forward(
    feed: watch::Receiver<Feed>,
    mut recalled: watch::Receiver<Option<String>>,
    mut climb: watch::Receiver<Option<ClimbView>>,
    mut goal: watch::Receiver<VolumeGoal>,
    events: broadcast::Sender<Event>,
    ring: Arc<Mutex<ring::Ring>>,
) {
    let (mut recalls_open, mut climbs_open, mut goals_open) = (true, true, true);
    // The key of the climb last published, which its end is pushed under.
    let mut climbing: Option<String> = None;
    while recalls_open || climbs_open || goals_open {
        tokio::select! {
            changed = recalled.changed(), if recalls_open => match changed {
                Ok(()) => {
                    let name = recalled.borrow_and_update().clone();
                    if let Some(name) = name {
                        locked(&ring).recalled(&name, std::time::Instant::now());
                        let device = feed.borrow().name.clone();
                        let _ = events.send(Event::Recalled { device, name });
                    }
                }
                Err(_) => recalls_open = false,
            },
            changed = climb.changed(), if climbs_open => match changed {
                Ok(()) => {
                    let view = climb.borrow_and_update().clone();
                    let (key, target) = match view {
                        Some(view) => {
                            climbing = Some(view.key.clone());
                            (view.key, Some(view.target))
                        }
                        None => match climbing.take() {
                            Some(key) => (key, None),
                            None => continue,
                        },
                    };
                    let device = feed.borrow().name.clone();
                    let _ = events.send(Event::Climb { device, key, target });
                }
                Err(_) => climbs_open = false,
            },
            changed = goal.changed(), if goals_open => match changed {
                Ok(()) => {
                    let goal = goal.borrow_and_update().clone();
                    let device = feed.borrow().name.clone();
                    let _ = events.send(Event::VolumeGoal { device, goal });
                }
                Err(_) => goals_open = false,
            },
        }
    }
}

/// A command, with the channel its response goes back on.
pub type Handing = (Command, oneshot::Sender<Response>);

/// The command channel's receiving end.
struct Commands {
    line: mpsc::Receiver<Handing>,
    /// What was taken from it while another command went first.
    taken: VecDeque<Handing>,
}

impl From<mpsc::Receiver<Handing>> for Commands {
    fn from(line: mpsc::Receiver<Handing>) -> Commands {
        let taken = VecDeque::new();
        Commands { line, taken }
    }
}

impl Commands {
    /// The next command, or `None` once every sender is gone. Cancel-safe.
    async fn recv(&mut self) -> Option<Handing> {
        match self.taken.pop_front() {
            Some(next) => Some(next),
            None => self.line.recv().await,
        }
    }

    /// The command that `again` brings, before all that wait; `None` where it brings none. The line is
    /// taken from meanwhile, so that who brings it is not held up by a full one.
    async fn first(&mut self, mut again: oneshot::Receiver<Handing>) -> Option<Handing> {
        loop {
            tokio::select! {
                biased;
                first = &mut again => return first.ok(),
                Some(next) = self.line.recv() => self.taken.push_back(next),
            }
        }
    }
}

/// One device's supervision loop and everything it owns.
struct Actor {
    name: String,
    unit: UnitId,
    config: DeviceConfig,
    transport: Arc<dyn Transport>,
    registry: Arc<Registry>,
    /// The profile the actor names and converts values with. The session holds a clone; this
    /// one is authoritative, so a reload can replace it without disturbing the link.
    profile: Profile,
    /// The last advertisement seen; `None` until the device has been found once, meaning
    /// there is no profile yet to look a key up in.
    advert: Option<Advertisement>,
    scanner: Arc<Scanner>,
    events: broadcast::Sender<Event>,
    info: Arc<Mutex<LiveInfo>>,
    /// What the MQTT client reads this device through.
    feed: watch::Sender<Feed>,
    /// The live session, absent while a connect attempt owns it.
    session: Option<Session>,
    /// The readings as of the moment the session was handed to an attempt, so `state` and
    /// `get` still answer while the attempt runs.
    last_state: DeviceState,
    /// The raw step last written to each level, until the device reports it or has said where the
    /// level is instead ([`Handed::counts`]): a step goes from it while it is below the reading, so
    /// a lowering whose answer is on its way, or lost, is never undone.
    written: HashMap<FunctionId, Handed>,
    /// Where the step comes from that takes the place of the one just refused ([`Command::Step`]).
    again: Option<oneshot::Receiver<Handing>>,
    /// The write last handed to a device that takes its time, until who watches it has it.
    handed: Option<Message>,
    /// The writes to such a device that wait for their answer.
    awaited: Vec<Awaited>,
    /// The climb the writer has on.
    climb: watch::Receiver<Option<ClimbView>>,
    /// Where each level was on its way to as the events said last.
    told: BTreeMap<FunctionId, i64>,
    /// The reason the last attempt failed, so a repeat of it is logged quietly.
    last_failure: Option<String>,
    /// How the configured passphrase last judged against the advertisement, which a change of
    /// is logged once and shown to the front ends through [`LiveInfo`].
    note: Option<PassphraseNote>,
    /// Set by [`Command::Reconnect`]: the link held, or one an attempt hands over, is on an
    /// adapter the daemon has left, and is released at the next chance.
    drop_due: bool,
    /// How many attempts have failed in a row, which is the step of [`RETRY_SCHEDULE`] the
    /// next wait is taken from. A link, and a command that asks for one, put it back to zero.
    failures: u32,
    /// Whoever asked the actor to shut down, answered once the session is really closed.
    farewell: Option<oneshot::Sender<Response>>,
    /// Where the refusal episode of a device on `auto` stands: whether its one drop of the link
    /// is spent. See [`Episode`].
    episode: Episode,
    /// A probe's: where its first attempt's end is reported, until it is.
    first_attempt: Option<oneshot::Sender<FirstAttempt>>,
}

impl Actor {
    /// Supervise the device until the handler drops its command sender or asks to shut down.
    ///
    /// A `Shutdown` is answered only after the session is closed, so a caller that awaits it
    /// knows the radio has been released.
    async fn run(mut self, rx: mpsc::Receiver<Handing>) {
        let mut rx = Commands::from(rx);
        while self.ensure_connected(&mut rx).await {
            let goes_on = self.serve_connected(&mut rx).await;
            self.drop_awaited();
            if !goes_on {
                break;
            }
        }
        self.close().await;
        log::info(&format!("{}: actor stopped", self.name));
        if let Some(reply) = self.farewell.take() {
            let _ = reply.send(Response::Ack);
        }
    }
}

#[cfg(test)]
mod tests;
