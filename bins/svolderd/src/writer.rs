// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! One writer per device, in front of its actor: every write a front end asks for goes through
//! it, in the order it is asked for. Reads, the passphrase and the actor's own housekeeping go to
//! the actor directly.
//!
//! The actor runs one command at a time, first in, first out, and the writer decides what reaches
//! it ([`slots`]): one write in flight per function as the profile reads it, and behind it one line
//! across every function, in arrival order. A [`Mode::Latest`] write (a slider) replaces the one
//! waiting on its function, whose waiter is told it was superseded; a [`Mode::Ordered`] write is
//! never dropped.
//!
//! A recall, of a preset or of a device's built-in setting ([`Writer::apply`]), is planned from the
//! device's readings when it starts, and holds the writes to what it rewrites until it is done. A
//! setting sends every band that goes down before any that goes up. The recall of a device's slot
//! goes out only once every echo from before it is in or given up on, and a band that has not
//! reported since is planned as unread, so no plan goes by a reading from before the slot. The
//! rules of the line, the echoes and the recalls are in docs/design/daemon.md ("The writer").
//!
//! Steps, glides, recalls and settings are worked out from what the device has reported on the link
//! that is up ([`Feed::current`]). A reading kept from before a lost link is none: a relative step
//! is then the actor's to refuse, a glide goes by the rule of a volume never read, and a recall
//! writes what it cannot tell is there.
//! What they were worked out from goes to the actor with a climb's step, a lowering and a press
//! ([`Command::Step`]), since the device may report less before the step is written: a press is
//! then counted again from that report, and the next one goes on from there ([`Feed::recounted`]).
//!
//! A glide ([`Writer::glide`]) is judged by the shared rule ([`safety::judge`]): a level that may
//! land at once is written at once; a volume above three quarters of its range climbs, one step
//! at a time, a tenth of the range a second, owned by the front end that asked, from the echo of
//! the step written at once. A glide from the owner steers it; any other write to the volume, a
//! mute, a power-off, a reading the climb did not write, a lost link or a changed profile ends
//! it, and ends a climb whose first step is still on its way before it starts: a first step still
//! waiting in the line is then not sent, and its glide is answered with the reading.
//!
//! A lowering of the volume that comes before the device has said where the volume stands, on a new
//! link or once it is back on, would be a rise where it stands lower. The session refuses it
//! ([`BleError::Unheard`]), and the writer keeps it outside the line until the device says so,
//! [`LEVEL_WAIT`] at most ([`Task::settle_waiting`]): the newest lowering alone, and the volume is
//! left at the lower of the two levels. No other write waits behind it.
//!
//! Everything asked of the volume moves one goal ([`Writer::goal`]). A front end may leave the counting
//! to the writer and say only what its hand did, by number ([`Writer::gestures`], in [`gestures`]): a
//! press goes on from the goal, and a gesture sent twice is taken once
//! (docs/design/volume-gestures.md).
//!
//! The writer keeps the device's recall memory, publishes its climb and whether a recall or a
//! setting runs or waits on three `watch` channels ([`Writer::recalled`], [`Writer::climb`],
//! [`Writer::busy`]). A tone named `Custom` is never noted in the memory: no preset has that name.

mod below;
mod gestures;
mod handed;
mod hands;
mod owed;
mod presses;
mod slots;

use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use futures::StreamExt;
use futures::future::BoxFuture;
use futures::stream::FuturesUnordered;
use svolder_ble::{Basis, BleError, LEVEL_WAIT, Look, Turn, Word};
use svolder_ipc::{Response, ValueObject, VolumeGestures, VolumeGoal, VolumeTaken};
use svolder_profiles::device_presets;
use svolder_profiles::roles;
use svolder_profiles::safety::{self, Climb, Motion, Rules, Situation, Step};
use svolder_profiles::tone::preset::{self, Preset};
use svolder_profiles::{Control, ControlKind, EqMode, EqParam, Profile, describe, intent};
use svolder_proto::{FunctionId, Value, ValueType};
use tokio::sync::{mpsc, oneshot, watch};
use tokio::time::Instant;

use crate::device::{Command, Feed, Handing, not_connected, outdated};
use crate::log;
use crate::recall::{self, Applied, Recalled};
use below::Below;
use gestures::Gestured;
use handed::Stands;
pub(crate) use handed::{Handed, Says};
use hands::Hands;
use owed::Owed;
use presses::{Presses, Sum};
pub use slots::Mode;
use slots::{Action, Queued, Slots, Sound};
use svolder_ipc::{CODE_LINK, CODE_TIMEOUT, CODE_USAGE};

/// The longest a write waits to be handed to the actor, and then for the actor's answer.
pub(crate) const WRITE_DEADLINE: Duration = svolder_ipc::COMMAND_DEADLINE;

/// How long a band written without waiting is awaited for its echo; it mirrors the session's set
/// timeout (`SessionConfig::set_timeout`).
const ECHO_WAIT: Duration = Duration::from_secs(2);

/// How often a climb is paid and looked at.
const CLIMB_TICK: Duration = Duration::from_millis(20);

/// How long a step asked for and not yet read back counts as where its function is heading. One
/// that was handed to the device counts until the device has said more ([`Handed::counts`]).
pub(crate) const ASKED_LIFETIME: Duration = Duration::from_secs(5);

/// What a waiter is told when the writer itself stops before its write went out.
const STOPPED: &str = "the device's writer stopped";

/// Why a climb ended on a device that is silent.
const SILENCED: &str = "the device is muted or off";

/// A device actor's command channel.
pub(crate) type Commands = mpsc::Sender<Handing>;

/// The front end a write came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Origin {
    /// A client of the daemon's socket: the CLI, the TUI.
    Socket,
    /// The MCP server.
    Mcp,
    /// The MQTT client.
    Mqtt,
    /// The web UI.
    Web,
}

impl Origin {
    /// The front end, as a log line names it.
    pub(crate) fn word(self) -> &'static str {
        match self {
            Origin::Socket => "socket",
            Origin::Mcp => "mcp",
            Origin::Mqtt => "mqtt",
            Origin::Web => "web",
        }
    }

    /// The front end, as a person is told of it: what a refusal that names who holds the job
    /// says. A terminal's walk is the terminal's, whichever client of the socket it is.
    pub(crate) fn who(self) -> &'static str {
        match self {
            Origin::Socket => "the terminal",
            Origin::Mcp => "the MCP server",
            Origin::Mqtt => "the MQTT client",
            Origin::Web => "the web page",
        }
    }
}

/// How a write ended.
#[derive(Debug)]
#[allow(
    clippy::large_enum_variant,
    reason = "an outcome is made once per write and moved once"
)]
pub enum Outcome {
    /// The actor answered.
    Done(Response),
    /// A newer write to the same function took its place before it was sent.
    Superseded,
    /// It never reached the device, for this reason.
    Cancelled(&'static str),
}

/// How a glide began.
#[derive(Debug)]
pub enum Glided {
    /// It lands at once: the actor's answer.
    Landed(Response),
    /// A climb toward `target` is on, after `first`, the answer to the step written at once when
    /// there was one.
    Climbing {
        /// The answer to the step written at once.
        first: Option<Response>,
        /// Where the climb heads.
        target: i64,
    },
    /// It is written once the device has said where the volume stands ([`Writer::drag`]).
    Waiting {
        /// The level asked for.
        target: i64,
    },
    /// It could not start: why.
    Refused(Response),
    /// A newer write to the same control took its place before it was sent.
    Superseded,
}

/// A recall or a built-in setting as it starts.
pub enum Planned {
    /// The preset found and its plan, whose writes go out now.
    Plan(Recalled),
    /// The built-in setting found and its writes, which go out now; none when the device is
    /// already on it.
    Setting(Applied),
    /// Why it could not be planned.
    Refused(String),
}

/// The two answers of a recall or of a built-in setting.
pub struct Recalling {
    /// Its plan as it starts, or why there is none; dropped unanswered when a later recall took
    /// its place before it started.
    pub planned: oneshot::Receiver<Planned>,
    /// How it ended.
    pub done: oneshot::Receiver<Outcome>,
}

/// A climb as the writer publishes it: the level it climbs and where to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClimbView {
    /// The level's profile key.
    pub key: String,
    /// The raw step it climbs to.
    pub target: i64,
}

/// The order in which requests arrived at one device's writer handles.
#[derive(Default)]
struct Tickets {
    /// The last ticket given.
    issued: u64,
    /// The ticket of the newest request that was sent to the writer.
    sent: u64,
}

/// The front ends' end of one device's writer; its clones share it.
#[derive(Clone)]
pub struct Writer {
    asks: mpsc::UnboundedSender<Ask>,
    /// The preset last recalled on the device, by any front end.
    recalled: watch::Receiver<Option<String>>,
    /// The climb on, while one is.
    climb: watch::Receiver<Option<ClimbView>>,
    /// Whether a recall or a setting runs or waits.
    busy: watch::Receiver<bool>,
    /// Where the volume is going.
    goal: watch::Receiver<VolumeGoal>,
    /// How many writes and recalls the writer has taken in, which a test waits on.
    #[allow(dead_code, reason = "a test waits on it")]
    arrivals: watch::Receiver<u64>,
    /// The tickets of the requests, and the newest one sent: see [`Writer::ticket`].
    tickets: Arc<Mutex<Tickets>>,
}

/// How one submitted write is made: how it waits behind the one in flight on its function, and
/// whether a band written while the tone control reads Flat switches it to EQ afterwards.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Options {
    /// How it waits.
    pub mode: Mode,
    /// Whether a band write that goes through while the tone control reads Flat (the device's
    /// bypass, under which no band applies) is followed by a write of the mode EQ, so the edit
    /// is heard ([`Task::switch_to_eq`]). MQTT and the web ask for it; the socket does not, the
    /// TUI switching itself.
    pub flat_to_eq: bool,
    /// Whether a lowering that waits for the level, or a write held behind one ([`Task::hold`]), is
    /// answered [`Response::Waiting`] at once, and nothing once it goes out: for a front end that
    /// sends its next write only after the answer to this one, so a mute never waits behind it.
    pub early: bool,
}

impl From<Mode> for Options {
    /// `mode`, with no switch to EQ.
    fn from(mode: Mode) -> Self {
        Options {
            mode,
            flat_to_eq: false,
            early: false,
        }
    }
}

/// What a front end asks of the writer.
enum Ask {
    Submit {
        origin: Origin,
        command: Command,
        options: Options,
        /// The level the write was worked out from ([`Writer::set_from`]).
        from: Option<Named>,
        done: oneshot::Sender<Outcome>,
    },
    Recall {
        origin: Origin,
        name: String,
        fitting: Vec<Preset>,
        planned: oneshot::Sender<Planned>,
        done: oneshot::Sender<Outcome>,
    },
    Apply {
        origin: Origin,
        name: String,
        /// The values to set (key and raw step) in place of the setting `name` names.
        values: Option<Vec<(String, i64)>>,
        planned: oneshot::Sender<Planned>,
        done: oneshot::Sender<Outcome>,
    },
    /// An ordered write of the control `key` to raw step `raw`, left unsent when the device reads
    /// that step and nothing is in the line for the control.
    SetIfNeeded {
        origin: Origin,
        key: String,
        raw: i64,
        done: oneshot::Sender<Outcome>,
    },
    Glide {
        origin: Origin,
        key: String,
        raw: i64,
        /// What came to `raw`.
        hand: Asked,
        mode: Mode,
        glided: oneshot::Sender<Glided>,
    },
    /// The pointer of the drag `drag` took hold of the level `key` where it is shown, or came down
    /// to it there, at raw step `raw`.
    Hold { key: String, raw: i64, drag: u64 },
    /// Gestures of a front end that numbers them.
    Gestures {
        origin: Origin,
        /// With the highest step its cap lets them go to.
        sent: (VolumeGestures, i64),
        taken: oneshot::Sender<VolumeTaken>,
    },
    /// A front end recalled this preset by its own writes.
    Recalled(String),
    /// Where the writes of function `id` on their way take it ([`Writer::on_way`]).
    OnWay {
        id: FunctionId,
        reply: oneshot::Sender<Option<(i64, i64)>>,
    },
    #[cfg(test)]
    View(oneshot::Sender<View>),
}

impl Writer {
    /// Start the writer of the device whose actor takes `commands` and publishes `feed`. It runs
    /// until every clone of the returned handle is dropped.
    pub fn spawn(commands: Commands, feed: watch::Receiver<Feed>) -> Writer {
        let (asks, inbox) = mpsc::unbounded_channel();
        let (recalled_tx, recalled) = watch::channel(None);
        let (climb_tx, climb) = watch::channel(None);
        let (busy_tx, busy) = watch::channel(false);
        let (arrivals_tx, arrivals) = watch::channel(0);
        let hands = Hands::new();
        let (goal_tx, goal) = watch::channel(VolumeGoal {
            run: hands.run().to_string(),
            ..VolumeGoal::default()
        });
        let shown = (recalled_tx, climb_tx, busy_tx, goal_tx);
        tokio::spawn(Task::new(commands, feed, hands, shown, arrivals_tx).run(inbox));
        Writer {
            asks,
            recalled,
            climb,
            busy,
            goal,
            arrivals,
            tickets: Arc::default(),
        }
    }

    /// The preset last recalled on the device, by any front end since the daemon started: set
    /// when a recall's plan starts, and by [`Writer::note_recalled`].
    pub fn recalled(&self) -> watch::Receiver<Option<String>> {
        self.recalled.clone()
    }

    /// The climb on, while one is: its level and target, published as it starts, as its owner
    /// steers it and (`None`) as it ends.
    pub fn climb(&self) -> watch::Receiver<Option<ClimbView>> {
        self.climb.clone()
    }

    /// The lowest and the highest step that writes of function `id`, a level or a gain, asked for before
    /// this call take it to, while the device has yet to answer them: the one it was handed last, and
    /// each that waits. `None` with none on its way. What it reads by now is in the feed.
    pub async fn on_way(&self, id: FunctionId) -> Option<(i64, i64)> {
        let (reply, answer) = oneshot::channel();
        let _ = self.asks.send(Ask::OnWay { id, reply });
        answer.await.ok()?
    }

    /// Note that a front end recalled the preset `name` by its own writes.
    pub fn note_recalled(&self, name: String) {
        let _ = self.asks.send(Ask::Recalled(name));
    }

    /// A writer with nothing behind it, for a test's handle that never writes.
    #[cfg(test)]
    pub fn unattended() -> Writer {
        let (asks, _) = mpsc::unbounded_channel();
        let (_, recalled) = watch::channel(None);
        let (_, climb) = watch::channel(None);
        let (_, busy) = watch::channel(false);
        let (_, goal) = watch::channel(VolumeGoal::default());
        let (_, arrivals) = watch::channel(0);
        Writer {
            asks,
            recalled,
            climb,
            busy,
            goal,
            arrivals,
            tickets: Arc::default(),
        }
    }

    /// Write `command` for `origin`, behind whatever is in flight on its function, as `mode`
    /// says; the order of these calls is the order the writer takes them. Answered when the actor
    /// has, or when the write is superseded or cannot be sent. With
    /// [`flat_to_eq`](Options::flat_to_eq), a band written in Flat is followed by the mode EQ.
    pub fn submit(
        &self,
        origin: Origin,
        command: Command,
        options: impl Into<Options>,
    ) -> oneshot::Receiver<Outcome> {
        let (done, answer) = oneshot::channel();
        self.ask(Ask::Submit {
            origin,
            command,
            options: options.into(),
            from: None,
            done,
        });
        answer
    }

    /// Write the level `key` to raw step `raw` for `origin`, worked out while it read `from`,
    /// without waiting for its echo, ordered as [`Writer::submit`] orders. A raise is sent only
    /// while `from` still holds ([`Task::strays`]), and one that is not sent is answered with the
    /// level's reading; any other step is held to where the level is heading ([`Task::held_down`]).
    /// Both are judged as the write arrives and again as it goes out, and once more by the session
    /// as it is written ([`svolder_ble::Session::set_step`]). A lowering of a volume the device has
    /// not said the level of yet is written later ([`Task::settle_waiting`]): the newest of the
    /// steps with one `drag` number, and the lowest of others. One with a number is answered
    /// [`Response::Waiting`] at once, any other once it is over. How a front end that paces its own
    /// climb steps the volume.
    pub fn set_from(
        &self,
        origin: Origin,
        key: String,
        raw: i64,
        from: i64,
        drag: Option<u64>,
    ) -> oneshot::Receiver<Outcome> {
        let (done, answer) = oneshot::channel();
        self.ask(Ask::Submit {
            origin,
            command: Command::Set {
                key,
                value: raw.to_string(),
                step: 1,
                no_wait: true,
            },
            options: Mode::Ordered.into(),
            from: Some(Named {
                from,
                raw,
                drag,
                others: None,
                waited: false,
            }),
            done,
        });
        answer
    }

    /// Write the control `key` to raw step `raw` for `origin`, ordered behind whatever is in the
    /// line for it, unless the device reads `raw` and nothing is in flight, waiting, held or
    /// awaiting its echo for that control: then nothing is sent and the answer is an
    /// acknowledgement at once. The judgement is made as the writer takes the ask, in arrival
    /// order, so a write that arrived before it and has not landed always makes this one go out
    /// behind it. How a scene sets a held control without writing one that is already there.
    pub fn set_if_needed(
        &self,
        origin: Origin,
        key: String,
        raw: i64,
    ) -> oneshot::Receiver<Outcome> {
        let (done, answer) = oneshot::channel();
        self.ask(Ask::SetIfNeeded {
            origin,
            key,
            raw,
            done,
        });
        answer
    }

    /// Set the level `key` to raw step `raw` for `origin` by the shared rule, as the module's docs
    /// say; the step it writes waits as `mode` says. Answered as soon as the climb is on, never
    /// at its end, so a front end that paces its own writes is not held up by it.
    pub fn glide(
        &self,
        origin: Origin,
        key: String,
        raw: i64,
        mode: Mode,
    ) -> oneshot::Receiver<Glided> {
        self.ask_glide(origin, key, raw, Asked::Level(Hand::Value), mode)
    }

    /// [`Writer::glide`] for a step of the drag `drag`, a number its front end picks for it. One
    /// that has to wait for the device to say where the volume stands is answered
    /// [`Glided::Waiting`] at once, and the next step of the drag takes its place. While the level
    /// reads less than the pointer stands at, and not by the drag's own doing, no step of it is
    /// written ([`Dragged`]).
    pub fn drag(
        &self,
        origin: Origin,
        key: String,
        raw: i64,
        drag: u64,
        mode: Mode,
    ) -> oneshot::Receiver<Glided> {
        self.ask_glide(origin, key, raw, Asked::Level(Hand::Drag(drag)), mode)
    }

    /// The pointer of the drag `drag` took hold of the level `key` where its front end shows it, or
    /// came down to it there, at raw step `raw`: nothing is asked for and nothing written, but the
    /// steps of that drag which follow are judged from there ([`Writer::drag`]).
    pub fn hold(&self, key: String, raw: i64, drag: u64) {
        self.ask(Ask::Hold { key, raw, drag });
    }

    /// [`Writer::glide`] for a press of `by` steps that comes to `raw` where its front end counted it
    /// from: it goes no further than those steps from where the level is heading as the writer
    /// takes it, and again as it is sent ([`safety::pressed`]), so it never undoes another front
    /// end's lowering on its way. A press up during a climb goes on from the climb's target
    /// ([`safety::pressed_from`]). It is refused while the device has not reported the level on this
    /// link.
    pub fn press(
        &self,
        origin: Origin,
        key: String,
        raw: i64,
        by: i64,
        mode: Mode,
    ) -> oneshot::Receiver<Glided> {
        self.ask_glide(origin, key, raw, Asked::Level(Hand::Press(by)), mode)
    }

    /// One press of a button that steps the level `key` up or down, a press up to `top` at most, for a
    /// front end that names no level. It goes from where the level is heading, as a press does
    /// ([`Writer::press`]), and behind a write of `origin`'s own from the level that one asked for, a
    /// press up also behind another front end's. While a write of `origin`'s waits in the line, a level
    /// or presses before this one, the press is added to it there, as a press up is to another front
    /// end's level, and who waits for that one is told it was superseded. While the
    /// device has not reported the level on this link a press up writes nothing and has the
    /// device asked, and a press down is the relative step it is.
    pub fn step(
        &self,
        origin: Origin,
        key: String,
        up: bool,
        top: i64,
    ) -> oneshot::Receiver<Glided> {
        self.ask_glide(origin, key, top, Asked::Step { up }, Mode::Latest)
    }

    /// Take the gestures of a front end that numbers them: those not taken yet, in their order. It may
    /// send one again until it hears that it was taken, and always sends every one it has not heard
    /// of: a number that is missing is given up. Answered at once with how far they are taken, before
    /// anything is written; what becomes of them after that is told with the goal ([`Writer::goal`]).
    /// `top` is the highest step the front end's cap lets them go to.
    pub fn gestures(
        &self,
        origin: Origin,
        sent: VolumeGestures,
        top: i64,
    ) -> oneshot::Receiver<VolumeTaken> {
        let (taken, answer) = oneshot::channel();
        self.ask(Ask::Gestures {
            origin,
            sent: (sent, top),
            taken,
        });
        answer
    }

    /// Where the volume is going, by everything any front end has asked of it, published as it
    /// changes: the step that the next press goes on from.
    pub fn goal(&self) -> watch::Receiver<VolumeGoal> {
        self.goal.clone()
    }

    fn ask_glide(
        &self,
        origin: Origin,
        key: String,
        raw: i64,
        hand: Asked,
        mode: Mode,
    ) -> oneshot::Receiver<Glided> {
        let (glided, answer) = oneshot::channel();
        self.ask(Ask::Glide {
            origin,
            key,
            raw,
            hand,
            mode,
            glided,
        });
        answer
    }

    /// Recall the preset `name` among `fitting`, the presets that fit the device, as one batch
    /// (see the module's docs).
    pub fn recall(&self, origin: Origin, name: String, fitting: Vec<Preset>) -> Recalling {
        let mut tickets = self.tickets.lock().unwrap_or_else(PoisonError::into_inner);
        tickets.issued += 1;
        tickets.sent = tickets.issued;
        self.send_recall(origin, name, fitting)
    }

    /// A ticket for a request that must wait before it is sent (for a fit): the request's place
    /// in the order of arrival. It is sent with [`Writer::recall_unless_overtaken`].
    pub fn ticket(&self) -> u64 {
        let mut tickets = self.tickets.lock().unwrap_or_else(PoisonError::into_inner);
        tickets.issued += 1;
        tickets.issued
    }

    /// [`Writer::recall`] for the request that took `ticket`, unless a request that arrived
    /// after it was sent first: `None` then, and nothing is sent, as a later pick replaces an
    /// earlier one. Whichever of two waiting recalls ends its wait first, the older is the one
    /// dropped.
    pub fn recall_unless_overtaken(
        &self,
        ticket: u64,
        origin: Origin,
        name: String,
        fitting: Vec<Preset>,
    ) -> Option<Recalling> {
        let mut tickets = self.tickets.lock().unwrap_or_else(PoisonError::into_inner);
        if tickets.sent > ticket {
            return None;
        }
        tickets.sent = ticket;
        Some(self.send_recall(origin, name, fitting))
    }

    fn send_recall(&self, origin: Origin, name: String, fitting: Vec<Preset>) -> Recalling {
        let (planned, plan) = oneshot::channel();
        let (done, answer) = oneshot::channel();
        let _ = self.asks.send(Ask::Recall {
            origin,
            name,
            fitting,
            planned,
            done,
        });
        Recalling {
            planned: plan,
            done: answer,
        }
    }

    /// Send `ask`, a write or a recall, with the next ticket.
    fn ask(&self, ask: Ask) {
        let mut tickets = self.tickets.lock().unwrap_or_else(PoisonError::into_inner);
        tickets.issued += 1;
        tickets.sent = tickets.issued;
        let _ = self.asks.send(ask);
    }

    /// Apply the built-in setting `name` of the device as one batch (see the module's docs): the
    /// answers are those of a recall, [`Planned::Setting`] for the plan.
    pub fn apply(&self, origin: Origin, name: String) -> Recalling {
        self.apply_asked(origin, name, None)
    }

    /// Apply `values`, each a built-in band's key and the raw step it should read, as one batch
    /// planned from the device's readings when it starts, in the order a named setting uses
    /// (every band going down before any goes up) and with the same holds; `name` labels the
    /// batch in the plan and the log. The answers are those of [`Writer::apply`]; a device with
    /// no built-in settings refuses.
    pub fn apply_values(
        &self,
        origin: Origin,
        name: String,
        values: Vec<(String, i64)>,
    ) -> Recalling {
        self.apply_asked(origin, name, Some(values))
    }

    fn apply_asked(
        &self,
        origin: Origin,
        name: String,
        values: Option<Vec<(String, i64)>>,
    ) -> Recalling {
        let (planned, plan) = oneshot::channel();
        let (done, answer) = oneshot::channel();
        self.ask(Ask::Apply {
            origin,
            name,
            values,
            planned,
            done,
        });
        Recalling {
            planned: plan,
            done: answer,
        }
    }

    /// Whether a recall or a built-in setting runs or waits to start, published as it begins and
    /// as its last write ends: a save of the device's settings is refused while it is.
    pub fn busy(&self) -> watch::Receiver<bool> {
        self.busy.clone()
    }

    /// How many writes and recalls the writer has taken in so far, published as it takes each in:
    /// a test waits on it for the moment its own ask has arrived.
    #[cfg(test)]
    pub fn arrivals(&self) -> watch::Receiver<u64> {
        self.arrivals.clone()
    }

    /// What the writer holds once every ask before this one is taken in.
    #[cfg(test)]
    pub async fn view(&self) -> View {
        let (reply, view) = oneshot::channel();
        let _ = self.asks.send(Ask::View(reply));
        view.await.expect("the writer is running")
    }
}

/// What a writer holds, for a test to look at.
#[cfg(test)]
#[derive(Debug, Default, PartialEq)]
pub struct View {
    /// The functions with a write in flight.
    pub in_flight: Vec<FunctionId>,
    /// How many writes a recall holds.
    pub held: usize,
    /// Whether a recall is running.
    pub recall_running: bool,
    /// The preset a recall waiting to start is for.
    pub recall_waiting: Option<String>,
}

/// A write the writer holds until the actor has answered it.
struct Pending {
    /// The front end it came from.
    origin: Origin,
    /// Its place among all that was asked for and heard.
    at: Turn,
    /// What the actor is asked to do.
    command: Command,
    /// Who waits for the answer.
    answer: Answer,
    /// The relative step this write was worked out from, to work out again as it is sent.
    relative: Option<Relative>,
    /// What a glide asked for, when this write is that glide's immediate step that lands at once:
    /// judged again by [`Task::rejudged`] from the readings as it is sent.
    glide: Option<Meant>,
    /// The origin and arrival number of a band write submitted with `flat_to_eq`, which
    /// [`Task::switch_to_eq`] may follow once it is answered.
    switch: Option<(Origin, u64)>,
    /// The level the write was worked out from ([`Writer::set_from`]), judged again by
    /// [`Task::strays`] and [`Task::held_down`] as it is sent.
    from: Option<Named>,
    /// Whether it asks for the volume as such, at or below the one shown while the device had not
    /// said where the volume stands: a lowering, whatever is heard before it is sent.
    lowers: bool,
    /// Whether its front end is told at once where it waits ([`Options::early`]).
    early: bool,
}

impl Pending {
    /// `command` as `origin` asked for it, with nothing it was worked out from.
    fn new(origin: Origin, command: Command, answer: Answer) -> Pending {
        Pending {
            origin,
            at: Turn::next(),
            command,
            answer,
            relative: None,
            glide: None,
            switch: None,
            from: None,
            lowers: false,
            early: false,
        }
    }

    /// How many steps it goes, where it is one that counts them.
    fn by(&self) -> Option<i64> {
        let relative = self.relative.as_ref().map(|relative| relative.delta);
        relative.or_else(|| self.glide.as_ref()?.by)
    }

    /// The drag it is written for.
    fn drag(&self) -> Option<u64> {
        match &self.answer {
            Answer::First(Start { drag, .. }) | Answer::Step { drag, .. } => return *drag,
            _ => {}
        }
        let glide = self.glide.as_ref().and_then(|glide| glide.drag);
        glide.or_else(|| self.from.as_ref()?.drag)
    }
}

/// The level a write was worked out from, kept with it.
struct Named {
    /// That level.
    from: i64,
    /// The step asked for, before anything held it lower.
    raw: i64,
    /// The drag it is a step of, as its front end numbers it.
    drag: Option<u64>,
    /// The deepest level of another hand that waited in the line before it ([`Lowers::others`]).
    others: Option<i64>,
    /// Whether it has waited as long as it may for the device to say where the volume stands.
    waited: bool,
}

/// What a glide's level comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Hand {
    /// A level asked for as such.
    Value,
    /// A press of that many steps ([`Writer::press`]).
    Press(i64),
    /// A step of the drag of that number ([`Writer::drag`]).
    Drag(u64),
}

/// What the level a front end hands the writer's task is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Asked {
    /// One it names, and what that comes from.
    Level(Hand),
    /// The highest that one press of a button, up or down, may go to ([`Writer::step`]).
    Step {
        /// Whether it is one up.
        up: bool,
    },
    /// What gestures come to ([`Writer::gestures`]).
    Presses(Sum),
}

/// A lowering as asked for, kept until its write is answered: one the device has to say its level
/// for first is asked again from this ([`Task::settle_waiting`]).
struct Lowers {
    /// The front end it came from.
    origin: Origin,
    /// The level's key.
    key: String,
    /// The step asked for, before anything held it lower: the highest it is written as while the
    /// device has not said where the level stands.
    raw: i64,
    /// Where it leaves the level once the device has said where that stands: at `raw` at most, and
    /// then where the presses made after it go ([`Task::join`]).
    below: Below,
    /// The drag it is a step of.
    drag: Option<u64>,
    /// Whether its front end named the level it was worked out from ([`Writer::set_from`]).
    named: bool,
    /// The deepest level of another hand that waited before it, where it is `named`: no step of its
    /// drag takes that back.
    others: Option<i64>,
    /// Whether it is sent without waiting for the echo.
    no_wait: bool,
    /// Whether its front end is told at once that it waits ([`Options::early`]).
    early: bool,
    /// The link it was sent on ([`Feed::links`]).
    link: u64,
    /// The step handed to the actor before it ([`Task::sent`]), which is still the last one sent
    /// where this one has to wait.
    sent_before: Option<Handed>,
}

impl Lowers {
    /// Whether this one, asked for after `before`, is written in its place. A front end that named
    /// the level it goes from saw no lowering but its own, so a step of another drag does not take
    /// back `before`.
    fn replaces(&self, before: &Lowers) -> bool {
        !self.named || (self.drag.is_some() && self.drag == before.drag)
    }

    /// Hold it to `raw` as well.
    fn hold(&mut self, raw: i64) {
        self.below.at_most(raw);
        self.raw = self.raw.min(raw);
    }

    /// Add `presses`, made after it, or nothing where none of them counts ([`Below::then_presses`]).
    fn then(&mut self, presses: Presses) -> bool {
        let counts = self.below.then_presses(presses);
        self.raw = self.below.most().unwrap_or(self.raw);
        counts
    }
}

/// The lowering that waits for the device to say where the volume stands.
struct Waiting {
    /// The volume's function.
    id: FunctionId,
    /// The lowering, the newest one asked for.
    lowers: Lowers,
    /// Who is told how it ends; nobody where the front end was told that it waits.
    answer: Option<Answer>,
    /// When it is written whatever the device has said.
    until: Instant,
    /// [`Feed::power_offs`] as it was asked for, once a power-off the writer sent before it has
    /// been read back: one more, and the device has been off since, which drops it.
    offs: Option<u64>,
}

impl Waiting {
    /// Tell who is still to be told how it ends, `response`.
    fn answer(self, response: Response) {
        if let Some(answer) = self.answer {
            answer.send(Outcome::Done(response));
        }
    }
}

/// A write that lets sound through, held behind the lowering asked for before it, or a mute of a device
/// that is off, held behind such a power-on ([`Task::hold`]).
struct Behind {
    /// The function it writes, which stays in flight in the line meanwhile.
    id: FunctionId,
    /// The write.
    pending: Pending,
    /// The link it was asked for on ([`Feed::links`]).
    link: u64,
    /// Whether the device was last heard muted or off: `None` until it has said so, since it came
    /// back on and since a mute the writer sent before this one.
    silent: Option<bool>,
    /// Whether the device turned from not muted to muted, or off, while this was held: a newer hand
    /// silenced it.
    silenced: bool,
    /// Whether it is a mute.
    mutes: bool,
}

/// How many drags are remembered ([`Task::drags`]).
const DRAGS: usize = 8;

/// A drag of the volume by a front end that numbers its steps ([`Writer::drag`]), remembered over a
/// power-off and a lost link. The pointer has the volume while the level read is the drag's own
/// doing. Where another hand, or the device as it comes back, leaves it below the pointer, a
/// pointer that moves down would raise it, so the drag writes nothing above it until the pointer
/// has come down to it. A lower level another hand asks svolder for counts from then on.
struct Dragged {
    /// The number its front end gave it.
    number: u64,
    /// The volume's function.
    id: FunctionId,
    /// The steps written for it that the device has yet to read back, a climb's among them, each
    /// for [`ASKED_LIFETIME`] at most.
    wrote: Vec<(i64, Instant)>,
    /// The level last read, once one was.
    read: Option<i64>,
    /// The last level another hand asked for since the pointer took hold, or that was not read back
    /// by then, and when; until the device reads it back, the pointer is at it or below, or
    /// [`ASKED_LIFETIME`] passes.
    other: Option<(i64, Instant)>,
    /// Where the pointer stands: the step last asked for, or shown where it asked for nothing.
    at: i64,
    /// Whether the pointer has the volume.
    holds: bool,
}

impl Dragged {
    /// The device reads `raw`.
    fn heard(&mut self, raw: i64) {
        self.other.take_if(|(other, _)| *other == raw);
        if self.read == Some(raw) {
            return;
        }
        self.wrote.retain(|(_, at)| at.elapsed() < ASKED_LIFETIME);
        let own = self.wrote.iter().position(|&(step, _)| step == raw);
        if let Some(last) = own {
            self.wrote.drain(..=last);
        }
        self.holds = own.is_some() || self.at <= raw;
        self.read = Some(raw);
    }

    /// The step `raw` was handed to the actor for it.
    fn wrote(&mut self, raw: i64) {
        self.wrote.push((raw, Instant::now()));
    }
}

/// The level a glide asked for, kept with the step that lands at once for it.
#[derive(Clone, Copy)]
struct Meant {
    /// The raw level asked for.
    raw: i64,
    /// For a level that is no press, what it is looked at once more by as it is written
    /// ([`Task::basis`]): a lowering is never sent above what the device has reported by then, and
    /// the first step of a raise is not written once the device has reported less than it was
    /// worked out from. `None` for a raise that lands at once, which goes out as asked.
    basis: Option<Basis>,
    /// How far the press went that came to `raw` ([`Writer::press`]).
    by: Option<i64>,
    /// What was known of another hand as it was asked for, as [`Sum::known`] has it.
    known: Option<Turn>,
    /// The drag it is a step of ([`Writer::drag`]).
    drag: Option<u64>,
    /// The presses it is ([`Writer::step`]), for the next one to be added to.
    sum: Option<Sum>,
}

/// A hand has stopped the volume: what was asked for before goes no higher than where that left it, and is over
/// once another hand is known to have moved the volume since ([`Task::raise_over`]).
#[derive(Clone, Copy)]
struct Stopped {
    /// When that was.
    at: Turn,
    /// What was known of another hand by then.
    known: Option<Turn>,
    /// Where it left the volume, as far as that was known.
    raw: Option<i64>,
}

/// A relative step worked out to an absolute one when it arrived.
struct Relative {
    /// How far it steps, signed.
    delta: i64,
    /// The step it was worked out to: the step sent is never louder than this.
    to: i64,
    /// The function's raw range.
    range: (i64, i64),
    /// What was known of another hand as it was worked out, as [`Sum::known`] has it.
    known: Option<Turn>,
}

/// Who waits for a write's answer.
#[allow(
    clippy::large_enum_variant,
    reason = "there is one for each write that waits or is on its way, a handful at most"
)]
enum Answer {
    /// A submitted write's waiter.
    Write(oneshot::Sender<Outcome>),
    /// A glide that lands at once.
    Landed(oneshot::Sender<Glided>),
    /// A glide's first step: the climb it starts from its echo ([`Task::first_answered`]).
    First(Start),
    /// Who asked for a lowering and for its echo, which went out without waiting for one since the
    /// device had said nothing for as long: told that nothing has confirmed it.
    Unheard(Box<Answer>),
    /// A climb's own step, which nobody waits for; its answer must be an echo of the step
    /// ([`Task::answered`]).
    Step {
        /// The raw step written.
        step: i64,
        /// [`Task::epoch`] when it went out.
        epoch: Epoch,
        /// The reading the step was taken from: while it waits, the volume reads this or the
        /// step, and anything else is a change the climb did not write.
        before: i64,
        /// The drag the climb is for ([`Climbing::drag`]).
        drag: Option<u64>,
    },
}

/// A glide's first step on its way, and the climb its echo starts.
struct Start {
    /// Who waits for the glide's answer.
    glided: oneshot::Sender<Glided>,
    /// The front end whose glide it is.
    owner: Origin,
    /// Where the climb heads.
    target: i64,
    /// The step written at once: the climb starts only from an echo of it.
    step: i64,
    /// The drag the glide is a step of.
    drag: Option<u64>,
    /// The presses it is ([`Writer::step`]), for the next one to be added to.
    sum: Option<Sum>,
    /// [`Task::epoch`] when the step went out: the climb starts only if it has not moved since.
    epoch: Epoch,
}

impl Answer {
    /// Hand over how the write ended.
    fn send(self, outcome: Outcome) {
        match self {
            Answer::Write(waiter) => {
                let _ = waiter.send(outcome);
            }
            Answer::Landed(glided) | Answer::First(Start { glided, .. }) => {
                let _ = glided.send(match outcome {
                    Outcome::Done(response) => Glided::Landed(response),
                    Outcome::Superseded => Glided::Superseded,
                    Outcome::Cancelled(why) => {
                        Glided::Refused(Response::error(CODE_LINK, why.to_string()))
                    }
                });
            }
            Answer::Unheard(waiter) => waiter.send(match outcome {
                Outcome::Done(Response::Ack) => Outcome::Done(Response::error(
                    CODE_TIMEOUT,
                    BleError::Timeout(LEVEL_WAIT).to_string(),
                )),
                outcome => outcome,
            }),
            Answer::Step { .. } => {}
        }
    }

    /// Tell the front end that its lowering to `target` waits for the device to say where the
    /// volume stands.
    fn waits(self, target: i64) {
        match self {
            Answer::Write(waiter) => {
                let _ = waiter.send(Outcome::Done(Response::Waiting));
            }
            Answer::Landed(glided) | Answer::First(Start { glided, .. }) => {
                let _ = glided.send(Glided::Waiting { target });
            }
            Answer::Unheard(waiter) => waiter.waits(target),
            Answer::Step { .. } => {}
        }
    }
}

/// A volume climbing for the front end that asked.
struct Climbing {
    /// The front end whose glide it is.
    owner: Origin,
    /// The drag that glide is a step of, the last one to steer it.
    drag: Option<u64>,
    /// The volume's function and key.
    id: FunctionId,
    key: String,
    /// The volume's raw range.
    range: (i64, i64),
    /// The stepper.
    climb: Climb,
    /// The readings the volume may show while a write to it is unanswered: the one the climb's own
    /// step was taken from, or, for a climb that starts behind writes on their way, what
    /// [`Task::shows`] lists. Anything else but the step itself is a change the climb did not
    /// write.
    shows: Vec<i64>,
    /// When the credit was last paid.
    at: Instant,
}

impl Climbing {
    /// A climb of `control` toward `target` for `owner` and its drag, from `written`, the step last
    /// written or asked, while the volume may show `shows`; `None` for a control with no range.
    fn new(
        (owner, drag): (Origin, Option<u64>),
        control: &Control,
        target: i64,
        written: i64,
        shows: Vec<i64>,
    ) -> Option<Climbing> {
        Some(Climbing {
            owner,
            drag,
            id: control.id,
            key: control.key.clone(),
            range: control.range?,
            climb: Climb::start(target, written),
            shows,
            at: Instant::now(),
        })
    }

    /// Whether the volume's `reading` is a change the climb did not write: neither one it may show
    /// while a write is unanswered nor the step itself.
    fn disowns(&self, reading: Option<i64>) -> bool {
        reading.is_some_and(|reading| {
            reading != self.climb.written() && !self.shows.contains(&reading)
        })
    }
}

/// Whether the volume's `reading` is a change a climb did not write while its step `step`, taken
/// from `before`, waits: neither of the two.
fn unwritten(reading: Option<i64>, before: i64, step: i64) -> bool {
    reading.is_some_and(|reading| reading != before && reading != step)
}

/// A glide's first step on its way, before the climb it starts.
struct Starting {
    /// The volume's function.
    id: FunctionId,
    /// The step.
    step: i64,
    /// Where the climb will head.
    target: i64,
    /// The readings the volume may show while the step is on its way, as [`Task::shows`] lists
    /// them: where it was when the glide came, where it was heading, the step itself and the
    /// writes held. Any other reading is a change the climb did not write; a knob turned to one
    /// of these values is taken for an echo.
    shows: Vec<i64>,
}

/// What a pick is for.
enum Recipe {
    /// The tone-control preset `name` among `fitting`, the presets that fit the device.
    Preset { name: String, fitting: Vec<Preset> },
    /// The device's built-in setting `name`, or, with `values`, the built-in bands set to those
    /// values (`name` then only labels the batch).
    Setting {
        name: String,
        values: Option<Vec<(String, i64)>>,
    },
}

impl Recipe {
    /// The name asked for.
    fn name(&self) -> &str {
        match self {
            Recipe::Preset { name, .. } | Recipe::Setting { name, .. } => name,
        }
    }
}

/// A recall or a built-in setting asked for and not started.
struct Pick {
    origin: Origin,
    recipe: Recipe,
    planned: oneshot::Sender<Planned>,
    done: oneshot::Sender<Outcome>,
}

/// An answer on its way back from the actor: the function the write was keyed on, the step it
/// asked of it, who waits, the answer, for a lowering what it asked for, and for gestures what they are
/// worked out again from.
type Reply = BoxFuture<
    'static,
    (
        Option<FunctionId>,
        Option<i64>,
        Answer,
        Response,
        Option<(Origin, u64)>,
        Option<Echo>,
        Option<Lowers>,
        Option<oneshot::Receiver<Response>>,
        Option<Again>,
    ),
>;

/// A write of the volume for gestures, kept to be worked out again: the session does not write it where
/// the device has said more than what it was worked out from ([`BleError::Outdated`]).
struct Again {
    /// The front end it came from.
    origin: Origin,
    /// [`Pending::at`].
    at: Turn,
    /// The write.
    command: Command,
    /// The glide it is, but for a climb's first step.
    glide: Option<Meant>,
    /// [`Pending::from`].
    from: Option<Named>,
    /// The step handed to the actor before it ([`Task::sent`]).
    before: Option<Handed>,
    /// [`Task::word`] and [`Task::turned`] as it was handed over.
    heard: (Option<Word>, Option<Turn>),
    /// The way to the actor ahead of every other write.
    first: oneshot::Sender<Handing>,
    /// The lowest level asked for since ([`Task::most`]).
    most: Arc<AtomicI64>,
}

/// How many times a climb has been ended, by what ended it: a glide's first step starts its climb only if
/// this has not moved since the step went out.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
struct Epoch {
    /// By a hand on the volume: what was asked for after that is asked for anew ([`Task::presses_again`]).
    hand: u64,
    /// By a mute, a power-off, a lost link or a newer write: what waited to climb is over.
    called_off: u64,
}

/// The step last asked of a function ([`Task::asked`]).
struct LastAsked {
    /// The raw step.
    raw: i64,
    /// When it was asked for.
    at: Instant,
    /// Whether a relative step worked it out: a chain of them, which [`Task::resolved`] goes on from.
    chain: bool,
    /// The write that asks it ([`Pending::at`]): another one may ask the same step.
    of: Turn,
}

/// A write to a device that takes its time ([`Command::Watched`]), handed over and on its way: the
/// function, the step asked of it, who waits, and how it ended.
type Underway = BoxFuture<'static, (FunctionId, Option<i64>, Answer, Response)>;

/// A write to a band a recall of a device slot changes, whose echo that recall must not take for a
/// report after it ([`Task::note_echo`]): a write sent on its own, or a step of a recall or a
/// built-in setting.
struct Echo {
    /// When the feed last heard the band as the write went out.
    was: Option<u64>,
    /// Whether the write was sent without waiting.
    no_wait: bool,
    /// Whether an earlier write's echo was awaited, or had missed its deadline and may still
    /// come, as the write went out.
    repeated: bool,
}

/// What the answer to a band write says of its echo.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Landing {
    /// `Ack`: a write sent without waiting went out, and its echo is to come.
    Ack,
    /// A reading: the echo of a waited write, or what the session took for it.
    Value,
    /// No echo within the session's set timeout, or no answer at all: the device may have taken
    /// the write, and its echo may still come.
    TimedOut,
    /// A refusal, or a write that never went out: no echo is to come.
    Nothing,
}

impl Landing {
    /// What `response`, the answer to a band write, says of its echo.
    fn of(response: &Response) -> Landing {
        match response {
            Response::Ack => Landing::Ack,
            Response::Value(_) => Landing::Value,
            response if timed_out(response) => Landing::TimedOut,
            _ => Landing::Nothing,
        }
    }
}

/// A step of a recall or a built-in setting to a band a recall of a device slot changes, and its
/// answer, noted once the batch is done ([`Task::note_echo`]).
struct Stepped {
    id: FunctionId,
    echo: Echo,
    landing: Landing,
    /// When the step was answered.
    at: Instant,
}

/// How long a band whose echo did not come in time is not taken as reported.
enum Unsure {
    /// Until the feed hears it: it was last heard with this stamp.
    Until(Option<u64>),
    /// Until the next recall of a device slot, whatever the feed hears.
    Recall,
}

/// A band whose echo is awaited after its write was answered `Ack`, and what a recall of a device
/// slot behind it waits for.
struct Awaiting {
    /// When the feed last heard the band as the first write went out.
    was: Option<u64>,
    /// When to stop waiting.
    due: Instant,
    /// Whether the band was written again while an echo was awaited: the first echo cannot be
    /// told from the second, so only `due` ends the wait.
    repeated: bool,
}

/// A recall or a built-in setting on its way through the actor: who waits, how it ended, and its
/// steps to bands a recall of a device slot changes, as they were answered.
type Steps = BoxFuture<'static, (oneshot::Sender<Outcome>, Response, Vec<Stepped>)>;

/// What the task publishes: the preset last recalled, the climb, whether a recall or a setting runs or
/// waits, and the volume's goal.
type Shown = (
    watch::Sender<Option<String>>,
    watch::Sender<Option<ClimbView>>,
    watch::Sender<bool>,
    watch::Sender<VolumeGoal>,
);

/// The writer's own task and everything it keeps.
struct Task {
    commands: Commands,
    /// What the device says, behind a lock. While one `borrow` of it lives, to the end of its statement
    /// at least, there is no second one: a report that came in between would stop the task for good.
    feed: watch::Receiver<Feed>,
    slots: Slots<Pending, Pick>,
    replies: FuturesUnordered<Reply>,
    recalls: FuturesUnordered<Steps>,
    /// The writes a device that takes its time has yet to answer: the next one goes out meanwhile.
    underway: FuturesUnordered<Underway>,
    /// The step each level of such a device was last seen on its way to ([`Feed::heads_to`]), and when
    /// the device had last reported it then.
    headed: HashMap<FunctionId, (i64, Option<u64>)>,
    /// The volume's climb, while one is on.
    climb: Option<Climbing>,
    /// What has ended climbs so far.
    epoch: Epoch,
    /// The volume while a glide's first step is on its way and its climb has not started:
    /// whatever ends a climb ends that one before it starts.
    starting: Option<Starting>,
    /// When the climb is next paid and looked at.
    due: Instant,
    /// The last absolute step asked of each function, and when, or when it went out after it had
    /// waited in the line, until a reading shows it or [`ASKED_LIFETIME`] passes, or the write that
    /// asked it is answered with a value or a refusal ([`Task::settle_asked`]): where the function
    /// is heading, and what a raise is judged from when it is lower than the reading.
    asked: HashMap<FunctionId, LastAsked>,
    /// The last step handed to the actor on each function, until a reading shows it, the device has
    /// said where it is instead ([`Handed::counts`]), or its write is answered with a value or a
    /// refusal ([`Task::settle_sent`]): the only step a relative step is worked out again from as it
    /// goes out, since a step asked for may never be sent.
    sent: HashMap<FunctionId, Handed>,
    /// The device's last report of the volume, as far as [`Task::sent`] has heard: what a write for
    /// gestures is worked out from. The feed may be ahead of it.
    word: Option<Word>,
    /// The link [`Task::word`] came on, by its number, and the level it says.
    said: (u64, Option<i64>),
    /// The device's last report of the volume at a level that is no doing of [`Task::sent`]: another hand
    /// has moved it. What was asked for before raises it no more ([`Task::raise_over`]).
    turned: Option<Turn>,
    /// The last time that a hand has stopped the volume.
    stopped: Option<Stopped>,
    /// What tells the actor of the lowest level asked for since the raise of the volume that was handed
    /// over last ([`Command::Step`]).
    most: Option<Arc<AtomicI64>>,
    /// The way to the actor for a write worked out again ([`Again::first`]).
    first: Option<oneshot::Sender<Handing>>,
    /// The last step that a broken link left without an answer: the device may have taken that.
    broke: Option<(FunctionId, u64)>,
    /// Where a volume that takes its time may be on its way up to, though nothing confirmed the write or
    /// its link broke, and what it last read ([`Task::note_rise`]).
    rises: Option<(i64, i64)>,
    /// Who asked for the step last asked of each function ([`Task::asked`]), and the level it climbs
    /// on to where it is a glide's first step. None for a climb's own step.
    askers: HashMap<FunctionId, (Origin, Option<i64>)>,
    /// When the device was last asked for its readings again ([`Task::ask_again`]).
    asked_again: Option<Instant>,
    /// The level a press up was last held at by its front end's cap, until a press does something:
    /// a run of them is one line in the log.
    capped: Option<FunctionId>,
    /// The level last asked for a relative step up, and when: a key held down asks for more than a
    /// device that takes its time follows ([`roles::held_ahead`]).
    raised: Option<(FunctionId, Instant)>,
    /// The epoch of the glide's first step or the climb's step that asked each function's
    /// [`Task::asked`] step, while that step still waits in the line (it is forgotten when the
    /// step is handed to the actor): a step whose epoch has moved is never sent, so it is no
    /// place for a climb to start from ([`Stands::heads`]).
    stepped: HashMap<FunctionId, Epoch>,
    /// What each level read as the write to it that is on its way was handed to the actor.
    stood: HashMap<FunctionId, i64>,
    /// The profile the device was last seen with; another one ends a climb.
    profile: Option<Arc<Profile>>,
    /// Whether the actor's feed is still there to watch.
    feed_open: bool,
    /// The preset last recalled, which [`Writer::recalled`] watches.
    recalled: watch::Sender<Option<String>>,
    /// The climb as last published, which [`Writer::climb`] watches.
    shown_climb: watch::Sender<Option<ClimbView>>,
    /// Whether a recall or a setting runs or waits, which [`Writer::busy`] watches.
    shown_busy: watch::Sender<bool>,
    /// The controls a write sent without waiting went to, each with when the feed last heard it as
    /// the write went out and when that was: until the feed hears the control again, or
    /// [`ECHO_WAIT`] passes, the reading it holds may be from before the write
    /// ([`Task::unheard`]); the last flag is whether an earlier write's echo was still awaited when
    /// it went out, which keeps the control unheard for the whole wait whatever the feed hears.
    unheard: HashMap<FunctionId, (Option<u64>, Instant, bool)>,
    /// How many asks have been taken in, which [`Writer::arrivals`] watches.
    shown_arrivals: watch::Sender<u64>,
    /// How many asks have been taken in.
    taken: u64,
    /// How many writes and recalls have been submitted: the arrival number of the latest.
    arrived: u64,
    /// The arrival number of the latest mode write or recall submitted.
    mode_or_recall: u64,
    /// When a recall of a device slot last went out: the controls it changes, each with when the
    /// feed last heard it then. A reading stamped otherwise since is one the device reported after
    /// the recall ([`Task::unreported`]).
    after_recall: Vec<(FunctionId, Option<u64>, bool)>,
    /// The bands whose echo is awaited after a write answered: one written without waiting and
    /// answered `Ack`, and one written, waited or not, while an earlier echo was awaited or
    /// unsure (it has only a deadline), a recall's or a setting's band step among them. Each
    /// stays until the echo or the time to stop waiting ([`ECHO_WAIT`]).
    /// Their writes are answered, so the next write on the band goes at once; only a recall of a
    /// slot waits for its controls' entries ([`Slots::await_echo`]), so it goes out after every
    /// echo from before it, and a setting or a preset waits for any entry before it starts, to be
    /// planned from the readings.
    echoing: HashMap<FunctionId, Awaiting>,
    /// The bands whose echo did not come in time: awaited past [`ECHO_WAIT`], or written, waited
    /// for, and answered with the session's timeout. An echo that comes later cannot be told from
    /// a report after a recall, so a recall that goes out meanwhile marks them unreported for good.
    /// A band written once is unsure until the feed hears it ([`Unsure::Until`]); one written
    /// again while an echo was awaited or unsure stays so until the next recall
    /// ([`Unsure::Recall`], never replaced by the other), since one late echo cannot be told from
    /// the other.
    unsure: HashMap<FunctionId, Unsure>,
    /// The lowering that waits for the device to say where the volume stands, outside the line, so
    /// that no other write waits behind it.
    waiting: Option<Waiting>,
    /// The last [`DRAGS`] drags of the volume.
    drags: VecDeque<Dragged>,
    /// The volume while a lowering of it is with the actor, which may answer that the device has to
    /// say its level first, or while the one that waited is on its way there.
    lowering: Option<FunctionId>,
    /// The writes that let sound through asked for behind a lowering that waits or is with the
    /// actor, in the order asked, one for a function, and a mute behind a power-on among them.
    behind: VecDeque<Behind>,
    /// The function that the device was last asked to switch on by, and when the feed had last heard
    /// that then: until it hears it again the device may be on, whatever it reads.
    switched_on: Option<(FunctionId, Option<u64>)>,
    /// The gain last handed to the actor and its step, which stands for the one shown until it is
    /// read back, and when the feed had last heard the gain then.
    gain_sent: Option<(FunctionId, i64, Option<u64>)>,
    /// The front ends that number their gestures.
    hands: Hands,
    /// What those of them that lowered the volume are owed.
    owed: Option<Owed>,
    /// The writes for gestures that have yet to end.
    gestured: FuturesUnordered<Gestured>,
    /// How many writes there were for gestures.
    gesture_writes: u64,
    /// Whose gestures a newer one's write took in, and the number of the write that was theirs.
    joined: Vec<(u64, Vec<gestures::Who>)>,
    /// The gestures that the climb is for, while it is on.
    climbers: Vec<gestures::Who>,
    /// The number of the write whose climb broke off before its first step was answered, and why.
    broken: Option<(u64, String)>,
    /// The goal as last published, which [`Writer::goal`] watches.
    shown_goal: watch::Sender<VolumeGoal>,
}

impl Task {
    fn new(
        commands: Commands,
        feed: watch::Receiver<Feed>,
        hands: Hands,
        (recalled, shown_climb, shown_busy, shown_goal): Shown,
        shown_arrivals: watch::Sender<u64>,
    ) -> Task {
        let profile = feed.borrow().profile.clone();
        Task {
            commands,
            slots: Slots::default(),
            replies: FuturesUnordered::new(),
            recalls: FuturesUnordered::new(),
            underway: FuturesUnordered::new(),
            headed: HashMap::new(),
            climb: None,
            epoch: Epoch::default(),
            starting: None,
            due: Instant::now(),
            asked: HashMap::new(),
            sent: HashMap::new(),
            word: None,
            said: (0, None),
            turned: None,
            stopped: None,
            most: None,
            first: None,
            broke: None,
            rises: None,
            askers: HashMap::new(),
            asked_again: None,
            capped: None,
            raised: None,
            stepped: HashMap::new(),
            stood: HashMap::new(),
            profile,
            feed,
            feed_open: true,
            recalled,
            shown_climb,
            shown_busy,
            unheard: HashMap::new(),
            shown_arrivals,
            taken: 0,
            arrived: 0,
            mode_or_recall: 0,
            after_recall: Vec::new(),
            echoing: HashMap::new(),
            unsure: HashMap::new(),
            waiting: None,
            drags: VecDeque::new(),
            lowering: None,
            behind: VecDeque::new(),
            switched_on: None,
            gain_sent: None,
            hands,
            owed: None,
            gestured: FuturesUnordered::new(),
            gesture_writes: 0,
            joined: Vec::new(),
            climbers: Vec::new(),
            broken: None,
            shown_goal,
        }
    }

    /// Publish the climb as it stands: its level and target, or none. Only a change is sent, so a
    /// receiver wakes as a climb starts, is steered or ends.
    fn show_climb(&self) {
        let now = self.climb.as_ref().map(|climbing| ClimbView {
            key: climbing.key.clone(),
            target: climbing.climb.target(),
        });
        self.shown_climb.send_if_modified(|shown| {
            let changed = *shown != now;
            if changed {
                *shown = now;
            }
            changed
        });
    }

    /// Publish whether a recall or a setting runs or waits to start; only a change is sent.
    fn show_busy(&self) {
        let busy = self.slots.busy();
        self.shown_busy.send_if_modified(|shown| {
            let changed = *shown != busy;
            *shown = busy;
            changed
        });
    }

    /// Take the asks in order and carry them out, until every [`Writer`] is dropped; then answer
    /// every write and recall still waiting.
    async fn run(mut self, mut inbox: mpsc::UnboundedReceiver<Ask>) {
        loop {
            let echo_due = self.echo_due();
            let level_due = self.level_due();
            let doubt_due = self.sent.values().filter_map(Handed::ask_due).min();
            let owed_due = self.owed_due();
            tokio::select! {
                ask = inbox.recv() => match ask {
                    Some(ask) => {
                        self.hear_sent();
                        self.ask(ask).await;
                        self.taken += 1;
                        self.shown_arrivals.send_replace(self.taken);
                    }
                    None => break,
                },
                Some((id, asked, answer, response, switch, echo, lowers, landed, again)) =
                    self.replies.next(), if !self.replies.is_empty() => 'answered: {
                    // What the device said while the write was awaited came before its answer.
                    self.hear_sent();
                    if let (Some(id), Some(again), true) = (id, again, outdated(&response)) {
                        self.work_out_again(id, answer, again).await;
                        break 'answered;
                    }
                    if let Some(id) = id.filter(|_| timed_out(&response)) {
                        self.note_turned_back(id);
                    }
                    let lowered = id.is_some() && self.lowering == id;
                    self.not_written(id, asked, &response);
                    let answer = self.level_awaited(id, answer, &response, lowers);
                    let answer = self.watch_landing(id, asked, answer, &response, landed);
                    if lowered {
                        // Before the line moves on, whose next step may be a lowering again.
                        self.lowering = None;
                        self.lowered(&response).await;
                    }
                    let unsure = timed_out(&response) && id.is_some_and(|id| self.unsaid(id));
                    if let Some(id) = id {
                        self.owed_ended(id, asked, &response);
                    }
                    self.answered(id, asked, answer, response, switch, echo).await;
                    self.settle_waiting().await;
                    if unsure {
                        // Where the volume goes is told to every front end: it is not to stay a guess.
                        self.ask_again().await;
                    }
                },
                Some((id, asked, answer, response)) = self.underway.next(),
                    if !self.underway.is_empty() => {
                    self.hear_sent();
                    self.owed_ended(id, asked, &response);
                    self.landed(id, asked, answer, response);
                }
                Some((done, response, stepped)) = self.recalls.next(),
                    if !self.recalls.is_empty() => {
                    // The steps' echoes are noted before the line moves on, as a write's are.
                    for step in stepped {
                        self.note_echo(step.id, &step.echo, step.landing, step.at);
                    }
                    let _ = done.send(Outcome::Done(response));
                    let actions = self.slots.recall_done();
                    self.act(actions).await;
                }
                changed = self.feed.changed(), if self.feed_open => match changed {
                    Ok(()) => {
                        self.feed_changed();
                        self.note_silence();
                        self.settle_waiting().await;
                        self.release_echoes().await;
                    }
                    Err(_) => {
                        self.feed_open = false;
                        self.break_climb("the device's actor stopped");
                    }
                },
                () = tokio::time::sleep_until(self.due), if self.climb.is_some() => {
                    self.climb_tick().await;
                }
                () = tokio::time::sleep_until(echo_due), if !self.echoing.is_empty() => {
                    self.release_echoes().await;
                }
                () = tokio::time::sleep_until(level_due.unwrap_or(echo_due)),
                    if level_due.is_some() => {
                    self.settle_waiting().await;
                }
                () = tokio::time::sleep_until(doubt_due.unwrap_or(echo_due)),
                    if doubt_due.is_some() => {
                    self.sent.values_mut().for_each(Handed::note_asked);
                    self.ask_again().await;
                }
                Some((asking, glided)) = self.gestured.next(), if !self.gestured.is_empty() => {
                    self.gestured(asking, glided);
                }
                () = tokio::time::sleep_until(owed_due.unwrap_or(echo_due)),
                    if owed_due.is_some() => {}
            }
            self.settle_owed().await;
            self.release().await;
            self.show_climb();
            self.show_busy();
            // What the answer to a write left open may have been said before it.
            self.hear_sent();
            self.show_goal();
        }
        self.end_climb("the device's writer stopped");
        self.show_climb();
        self.show_busy();
        if let Some(answer) = self.waiting.take().and_then(|waiting| waiting.answer) {
            answer.send(Outcome::Cancelled(STOPPED));
        }
        for held in self.behind.drain(..) {
            held.pending.answer.send(Outcome::Cancelled(STOPPED));
        }
        let (writes, picks) = self.slots.drain();
        for pending in writes {
            pending.answer.send(Outcome::Cancelled(STOPPED));
        }
        for pick in picks {
            let _ = pick.done.send(Outcome::Cancelled(STOPPED));
        }
    }

    async fn ask(&mut self, ask: Ask) {
        match ask {
            Ask::Submit {
                origin,
                command,
                options,
                from,
                done,
            } => {
                if let Some(named) = &from
                    && let Some((id, answer)) = self.unwelcome(&command, named.from)
                {
                    let _ = done.send(Outcome::Done(answer));
                    // The front end sees the reading from before a step the device took and never
                    // read back, and would be turned down by it for good.
                    if self.sent.get(&id).is_some_and(Handed::lost) {
                        self.ask_again().await;
                    }
                    return;
                }
                if let Some(answer) = self.held_ahead(&command) {
                    let _ = done.send(Outcome::Done(answer));
                    return;
                }
                match self.ends_climb(&command) {
                    Some(true) => self.break_climb(SILENCED),
                    Some(false) => self.end_climb("another write"),
                    None => {}
                }
                let level = key_of_level(&self.feed.borrow(), &command);
                self.arrived += 1;
                if matches!(command, Command::EqMode { .. }) {
                    self.mode_or_recall = self.arrived;
                }
                let switch = (options.flat_to_eq && matches!(command, Command::EqSet { .. }))
                    .then_some((origin, self.arrived));
                let pending = Pending {
                    switch,
                    from,
                    early: options.early,
                    ..Pending::new(origin, command, Answer::Write(done))
                };
                self.submit(pending, options.mode).await;
                if let Some(id) = level {
                    self.asked_beside(id);
                }
            }
            Ask::SetIfNeeded {
                origin,
                key,
                raw,
                done,
            } => {
                let command = set_to(&key, raw);
                let needed = {
                    let feed = self.feed.borrow();
                    match feed
                        .profile
                        .as_deref()
                        .and_then(|profile| key_of(profile, &command))
                    {
                        Some((id, _)) => {
                            // Read as a scene reads: a toggle's boolean is the step 0 or 1.
                            feed.current_step(id) != Some(raw)
                                || feed.heads_to(id).is_some()
                                || self.slots.pending(id)
                                || self.slots.holds(id)
                                || self.echoing.contains_key(&id)
                                || self.waiting.as_ref().is_some_and(|on| on.id == id)
                                || self.unheard(id, feed.heard_at.get(&id).copied())
                        }
                        None => true,
                    }
                };
                match needed {
                    true => {
                        let ask = Ask::Submit {
                            origin,
                            command,
                            options: Mode::Ordered.into(),
                            from: None,
                            done,
                        };
                        Box::pin(self.ask(ask)).await;
                    }
                    false => {
                        let _ = done.send(Outcome::Done(Response::Ack));
                    }
                }
            }
            Ask::Glide {
                origin,
                key,
                raw,
                hand,
                mode,
                glided,
            } => {
                let level = self.control_named(&key).map(|control| control.id);
                self.glide(origin, key, (raw, hand), mode, glided).await;
                if let Some(id) = level {
                    self.asked_beside(id);
                }
            }
            Ask::Gestures {
                origin,
                sent,
                taken,
            } => {
                let _ = taken.send(self.gestures(origin, sent).await);
            }
            Ask::Hold { key, raw, drag } => {
                self.note_heard();
                let known = self.drags.iter().any(|on| on.number == drag);
                let control = self.control_named(&key);
                if let Some(control) = control.as_ref().filter(|_| known) {
                    self.above_level(drag, control.id, raw);
                } else if let Some(control) = control {
                    let heard = self.volume_heard(control.id);
                    let holds = heard.is_some_and(|heard| raw <= heard);
                    self.take_hold(drag, control.id, raw, holds);
                    // The level shown as it took hold may be from before one already asked for.
                    let asked = self.asked.get(&control.id);
                    let asked = asked.map(|on| (on.raw, on.at));
                    if let Some(on) = self.drags.iter_mut().find(|on| on.number == drag) {
                        on.other = on.other.or(asked);
                    }
                }
            }
            Ask::Recalled(name) => {
                self.recalled.send_replace(Some(name));
            }
            Ask::OnWay { id, reply } => {
                let _ = reply.send(self.on_way(id));
            }
            Ask::Recall {
                origin,
                name,
                fitting,
                planned,
                done,
            } => {
                self.arrived += 1;
                self.mode_or_recall = self.arrived;
                let loudness = self
                    .feed
                    .borrow()
                    .profile
                    .as_ref()
                    .and_then(|profile| profile.eq.as_ref())
                    .map(|eq| eq.loudness_id());
                // A recall writes every band parameter and the mode, and the loudness strength
                // only for a preset in Loudness mode, so a held strength survives any other.
                let writes_strength = preset::find(&fitting, &name)
                    .is_some_and(|found| found.mode == EqMode::Loudness);
                let said = name.clone();
                let pick = Pick {
                    origin,
                    recipe: Recipe::Preset { name, fitting },
                    planned,
                    done,
                };
                let actions = self
                    .slots
                    .pick(pick, |id| !writes_strength && Some(id) == loudness);
                let dropped = actions
                    .iter()
                    .filter(|action| matches!(action, Action::Supersede(_)))
                    .count();
                if dropped > 0 {
                    log::info(&format!(
                        "{}: preset {said} supersedes {dropped} held tone change(s)",
                        self.name()
                    ));
                }
                self.act(actions).await;
            }
            Ask::Apply {
                origin,
                name,
                values,
                planned,
                done,
            } => {
                self.arrived += 1;
                let profile = self.feed.borrow().profile.clone();
                let said = name.clone();
                let values_given = values.clone();
                let pick = Pick {
                    origin,
                    recipe: Recipe::Setting { name, values },
                    planned,
                    done,
                };
                // A setting rewrites its own bands alone: every other write held is kept, and a
                // set of values rewrites only the bands it is given.
                let given: Option<Vec<FunctionId>> = match (&values_given, profile.as_deref()) {
                    (Some(values), Some(profile)) => Some(value_ids(profile, values)),
                    _ => None,
                };
                let actions = self.slots.pick(pick, |id| {
                    let Some(profile) = profile.as_deref() else {
                        return false;
                    };
                    match &given {
                        Some(ids) => !ids
                            .iter()
                            .any(|own| *own == id || profile.read_as(id) == *own),
                        None => !device_presets::rewrites(profile, id),
                    }
                });
                let dropped = actions
                    .iter()
                    .filter(|action| matches!(action, Action::Supersede(_)))
                    .count();
                if dropped > 0 {
                    log::info(&format!(
                        "{}: setting {said} supersedes {dropped} held band change(s)",
                        self.name()
                    ));
                }
                self.act(actions).await;
            }
            #[cfg(test)]
            Ask::View(reply) => {
                let _ = reply.send(self.view());
            }
        }
    }

    /// One write answered: the climb starts from a glide's first step, every other waiter is
    /// told, and the next write on the function goes.
    async fn answered(
        &mut self,
        id: Option<FunctionId>,
        asked: Option<i64>,
        answer: Option<Answer>,
        response: Response,
        switch: Option<(Origin, u64)>,
        echo: Option<Echo>,
    ) {
        let answered_with_value = matches!(&response, Response::Value(_));
        let landing = Landing::of(&response);
        let asked = id.map_or(asked, |id| self.recounted(id, asked));
        if let Some(id) = id {
            let stood = self.stood.remove(&id);
            self.settle_asked(id, asked, &response);
            if !unheard(&response) {
                // One turned away was never the last step sent ([`Task::level_awaited`]).
                self.settle_sent(id, asked, &response);
            }
            if matches!(response, Response::Ack) {
                self.note_handed(id, asked);
            }
            if answered_with_value && self.turned_meanwhile(id, stood) {
                self.climb_strays();
            }
        }
        match answer {
            Some(Answer::First(start)) => self.first_answered(id, start, response),
            Some(Answer::Step { step, epoch, .. }) => {
                let echoed =
                    matches!(&response, Response::Value(vo) if vo.raw.as_i64() == Some(step));
                if epoch == self.epoch {
                    match echoed {
                        true => self.climb_reached(),
                        false => {
                            self.miss_climb(&response);
                            self.end_climb("a step answered with another value");
                        }
                    }
                }
            }
            Some(answer) => answer.send(Outcome::Done(response)),
            None => {}
        }
        if let Some(id) = id {
            // The echo is noted before the line moves on, so a recall behind the write sees it.
            if let Some(echo) = echo {
                self.note_echo(id, &echo, landing, Instant::now());
            }
            let actions = self.slots.answered(id);
            self.act(actions).await;
        }
        if let Some((origin, number)) = switch
            && answered_with_value
        {
            self.switch_to_eq(origin, number).await;
        }
    }

    /// A write handed over to a device that takes its time is answered later, on
    /// [`Task::underway`]; `answer` comes back for any other.
    fn watch_landing(
        &mut self,
        id: Option<FunctionId>,
        asked: Option<i64>,
        answer: Option<Answer>,
        response: &Response,
        landed: Option<oneshot::Receiver<Response>>,
    ) -> Option<Answer> {
        let (Some(id), Response::Ack, Some(landed)) = (id, response, landed) else {
            return answer;
        };
        let device = self.name();
        let answer = answer?;
        self.underway.push(Box::pin(async move {
            let response = wait(&device, landed).await;
            (id, asked, answer, response)
        }));
        None
    }

    /// A write to a device that takes its time was answered: the level is there, or on its way there
    /// ([`ValueObject::ends_at`]), which is as good as there for all that is worked out from it.
    fn landed(&mut self, id: FunctionId, asked: Option<i64>, answer: Answer, response: Response) {
        let asked = self.recounted(id, asked);
        self.not_written(Some(id), asked, &response);
        self.settle_asked(id, asked, &response);
        self.settle_sent(id, asked, &response);
        match answer {
            Answer::First(start) => self.first_answered(Some(id), start, response),
            Answer::Step { step, epoch, .. } if epoch == self.epoch => {
                let last = self.climb.as_ref().map(|on| on.climb.written()) == Some(step);
                match ends_at(&response) == Some(step) {
                    true if last => self.climb_reached(),
                    true => {}
                    false => {
                        self.miss_climb(&response);
                        self.end_climb("a step answered with another value");
                    }
                }
            }
            answer => answer.send(Outcome::Done(response)),
        }
    }

    /// The step `asked` of the level `id` was handed over: on a device that takes its time, one the
    /// level is not on its way to is there by now, or over.
    fn note_handed(&mut self, id: FunctionId, asked: Option<i64>) {
        self.note_headings();
        let over = {
            let feed = self.feed.borrow();
            let paced = feed.profile.as_deref().is_some_and(|on| on.takes_time(id));
            paced && feed.heads_to(id) != asked
        };
        if over {
            self.asked
                .retain(|on, last| *on != id || Some(last.raw) != asked);
            self.sent
                .retain(|on, handed| *on != id || Some(handed.raw) != asked);
        }
    }

    /// Follow where the levels of a device that takes its time are on their way to: a step one was
    /// on its way to and is no more is there, or over, and no place to work a step out from. One that
    /// ends with no report stays until the device says more, as on any device: the level may be there.
    fn note_headings(&mut self) {
        let feed = self.feed.borrow();
        let heard = |id: &FunctionId| feed.heard_at.get(id).copied();
        let heads: HashMap<FunctionId, (i64, Option<u64>)> = feed
            .headings
            .keys()
            .filter_map(|id| Some((*id, (feed.heads_to(*id)?, heard(id)))))
            .collect();
        let over: Vec<(FunctionId, i64)> = self
            .headed
            .iter()
            .filter(|(id, (was, last))| {
                let to = heads.get(id).map(|(to, _)| to);
                to != Some(was) && (to.is_some() || heard(id) != *last)
            })
            .map(|(id, (was, _))| (*id, *was))
            .collect();
        drop(feed);
        for (id, was) in &over {
            self.asked.retain(|on, last| on != id || last.raw != *was);
            self.sent
                .retain(|on, handed| on != id || handed.raw != *was);
        }
        self.headed = heads;
    }

    /// After a band write that arrived as `number` from `origin` went through: write the mode EQ,
    /// ordered, from the same origin, when the tone control reads Flat, unless a mode write or a
    /// recall arrived after the band (it says what the user wants last, and a recall writes its
    /// own mode) or a mode write is in flight, waiting or held (it decides the mode). Several
    /// bands in Flat earn one switch: the first one's is a mode write the others see.
    async fn switch_to_eq(&mut self, origin: Origin, number: u64) {
        let mode_id = {
            let feed = self.feed.borrow();
            let Some(eq) = feed
                .profile
                .as_ref()
                .and_then(|profile| profile.eq.as_ref())
            else {
                return;
            };
            let mode_id = eq.mode_id();
            let flat = feed
                .current(mode_id)
                .and_then(|raw| u8::try_from(raw).ok())
                .and_then(EqMode::from_raw)
                == Some(EqMode::Flat);
            if !flat {
                return;
            }
            mode_id
        };
        if self.mode_or_recall > number || self.slots.pending(mode_id) || self.slots.holds(mode_id)
        {
            return;
        }
        log::info(&format!(
            "{}: {}: switching to EQ",
            origin.word(),
            self.name()
        ));
        self.arrived += 1;
        self.mode_or_recall = self.arrived;
        // Nobody waits for the switch, but a refusal or a failure is logged.
        let (done, outcome) = oneshot::channel();
        let who = format!("{}: {}", origin.word(), self.name());
        tokio::spawn(async move {
            match outcome.await {
                Ok(Outcome::Done(Response::Error { message, .. })) => {
                    log::warn(&format!("{who}: the switch to EQ: {message}"));
                }
                Ok(Outcome::Cancelled(why)) => {
                    log::warn(&format!("{who}: the switch to EQ was not written: {why}"));
                }
                _ => {}
            }
        });
        let pending = Pending::new(
            origin,
            Command::EqMode {
                mode: EqMode::Eq.name().to_string(),
                no_wait: false,
            },
            Answer::Write(done),
        );
        self.submit(pending, Mode::Ordered).await;
    }

    /// Take in where the session has counted the last step again that was handed over, which the feed
    /// says before the write is answered: the next step may be asked for in between.
    fn hear_recounted(&mut self) {
        let feed = self.feed.borrow();
        let news = |(id, on): (&FunctionId, &Handed)| {
            let now = feed.recounted.get(id).copied();
            let news = now != on.recounted && now.is_some_and(|(handed, _)| handed == on.raw);
            news.then_some((*id, on.raw))
        };
        let news: Vec<_> = self.sent.iter().filter_map(news).collect();
        drop(feed);
        for (id, handed) in news {
            self.recounted(id, Some(handed));
            if self.is_volume(id) {
                // It was counted again because another hand had moved the volume by then.
                let word = self.feed.borrow().words.get(&id).copied();
                self.note_turned(word.map(|word| word.first));
            }
        }
    }

    /// The step a write that handed function `id` step `asked` to the actor was written as: another
    /// one for a press the session counted again ([`Feed::recounted`]). That is where the function
    /// is heading then, for the next step to be worked out from, but for one that waits already: it
    /// was asked for on top of `asked`, and is worked out again as it goes out.
    fn recounted(&mut self, id: FunctionId, asked: Option<i64>) -> Option<i64> {
        let recounted = self.feed.borrow().recounted.get(&id).copied();
        let written = recounted.filter(|(handed, _)| Some(*handed) == asked);
        let Some((handed, written)) = written else {
            return asked;
        };
        // A knob turned to the very step handed over reads like its echo, which forgets the step.
        let link = self.feed.borrow().links;
        let sent = self.sent.entry(id);
        let sent = sent.or_insert_with(|| Handed::after(None, handed, true, link));
        if sent.raw == handed {
            sent.raw = written;
        }
        if self.slots.waiting_for(id).next().is_none()
            && let Some(asked) = self.asked.get_mut(&id)
            && asked.raw == handed
        {
            asked.raw = written;
        }
        Some(written)
    }

    /// A write that asked function `id` for step `asked` was answered. While that is still the
    /// step last asked of the function, a refusal forgets it, and so does an echo: the actor
    /// publishes the reading before it answers, so the reading shows where the device is — the
    /// step, or the knob's value the session took for it. An `Ack`, a write sent without waiting
    /// whose echo is still on its way, keeps it, and so does a timeout: the write may have landed
    /// with no echo to show it (see [`timed_out`]). A step a later write asked for since is that
    /// write's to settle.
    fn settle_asked(&mut self, id: FunctionId, asked: Option<i64>, response: &Response) {
        let still = asked.is_some() && self.asked.get(&id).map(|on| on.raw) == asked;
        if still && !matches!(response, Response::Ack) && !timed_out(response) {
            self.asked.remove(&id);
            self.stepped.remove(&id);
        }
    }

    /// A write that handed function `id` step `sent` to the actor was answered: the same rule as
    /// [`Task::settle_asked`], for the last step sent. One that was refused never reached the
    /// device, which may still stand at the one before it.
    fn settle_sent(&mut self, id: FunctionId, sent: Option<i64>, response: &Response) {
        let still = sent.is_some() && self.sent.get(&id).map(|on| on.raw) == sent;
        // One the level is on its way to is not read back yet: its walk may end in silence.
        let on_way = matches!(response, Response::Value(vo) if vo.on_way.is_some());
        let on_way = on_way && ends_at(response) == sent;
        if !still || on_way || matches!(response, Response::Ack) || timed_out(response) {
            return;
        }
        let refused = self
            .sent
            .remove(&id)
            .filter(|_| !matches!(response, Response::Value(_)));
        if matches!(response, Response::Error { code, .. } if *code == CODE_LINK) {
            self.broke = refused.as_ref().map(|_| (id, self.feed.borrow().links));
        }
        if let Some(before) = refused.and_then(Handed::taken_back) {
            self.sent.insert(id, before);
        }
    }

    /// A glide's first step was answered. The climb starts only from an echo of the step it
    /// asked for, and only while nothing has ended a climb since the step went out (a mute, a
    /// power-off, another write to the volume, a lost link or a changed profile moves
    /// [`Task::epoch`]); the glide is then told it is on. A step answered with another value — the
    /// knob turned while it waited — or after the epoch moved lands where it is and starts
    /// nothing; a refused step is the glide's answer.
    fn first_answered(&mut self, id: Option<FunctionId>, start: Start, response: Response) {
        let Start {
            glided,
            owner,
            target,
            step,
            drag,
            epoch,
            ..
        } = start;
        let current = epoch == self.epoch;
        if current {
            self.starting = None;
        }
        let echo = ends_at(&response);
        if echo.is_none() {
            let _ = glided.send(Glided::Refused(response));
            return;
        }
        // A current epoch means nothing has started or ended a climb since the step went out.
        let climbing = id
            .filter(|_| current && echo == Some(step))
            .and_then(|id| self.control_at(id))
            .and_then(|control| Climbing::new((owner, drag), &control, target, step, vec![step]));
        match climbing {
            Some(climbing) => {
                self.climb = Some(climbing);
                self.due = Instant::now();
                let _ = glided.send(Glided::Climbing {
                    first: Some(response),
                    target,
                });
            }
            None => {
                let _ = glided.send(Glided::Landed(response));
            }
        }
    }

    /// Judge setting the level `key` to `raw` for `origin` by [`Rules::writer`], and land it,
    /// start a climb, or steer `origin`'s own. `hand` says what came to `raw`.
    async fn glide(
        &mut self,
        origin: Origin,
        key: String,
        (raw, hand): (i64, Asked),
        mode: Mode,
        glided: oneshot::Sender<Glided>,
    ) {
        self.note_heard();
        let Some(control) = self
            .control_named(&key)
            .filter(|control| control.kind == ControlKind::Level)
        else {
            let _ = glided.send(Glided::Refused(Response::error(
                CODE_USAGE,
                format!("{key} is not a level of {}", self.name()),
            )));
            return;
        };
        let joins = match (hand, control.range) {
            (Asked::Step { up }, Some(range)) => {
                Some(Presses::of(range, if up { 1 } else { -1 }, raw))
            }
            (Asked::Level(Hand::Press(by)), Some(range)) if by != 0 => {
                Some(Presses::of(range, by, if by > 0 { raw } else { range.1 }))
            }
            _ => None,
        };
        if let Some(presses) = joins
            && self.joins_waiting(control.id)
        {
            self.join(origin, presses, Answer::Landed(glided), false);
            return;
        }
        let reading = self.reading(control.id);
        let mut summed = None;
        let (raw, by, drag) = match hand {
            Asked::Level(Hand::Value) => (raw, None, None),
            Asked::Level(Hand::Press(by)) => (raw, Some(by), None),
            Asked::Level(Hand::Drag(drag)) => (raw, None, Some(drag)),
            Asked::Presses(sum) => {
                summed = Some(sum);
                let settled = self.sent.get(&control.id).is_none_or(Handed::told);
                if settled && !self.slots.pending(control.id) {
                    // The device has said where it stands since the step last asked for.
                    self.asked.remove(&control.id);
                    self.stepped.remove(&control.id);
                }
                let by = sum.level.is_none().then_some(sum.comes_to() - sum.from);
                (sum.comes_to(), by, None)
            }
            Asked::Step { up } => {
                let Some((before, sum)) = self.summed(origin, &control, up, raw, reading) else {
                    return self.step_unread(origin, control, up, glided).await;
                };
                if self.goes_nowhere(origin, control.id, up, before, &sum)
                    && let Some(reading) = self.current(control.id)
                {
                    let _ = glided.send(Glided::Landed(reading));
                    return;
                }
                summed = Some(sum);
                // Presses on a level that waits are that level still.
                let by = sum.level.is_none().then_some(sum.comes_to() - sum.from);
                (sum.comes_to(), by, None)
            }
        };

        let known = drag.is_some_and(|drag| self.drags.iter().any(|on| on.number == drag));
        let level = drag.and_then(|drag| self.above_level(drag, control.id, raw));
        if let Some(level) = level
            && self.volume_heard(control.id).is_some()
            && self.climbing_id() != Some(control.id)
            && self.stands(control.id).heads <= Some(level)
            && let Some(reading) = self.current(control.id)
        {
            let _ = glided.send(Glided::Landed(reading));
            return;
        }
        // What the drag has waiting or on its way, or its climb, is taken back to that level, which
        // is then no step of the drag's.
        let raw = level.unwrap_or(raw);
        let drag = drag.filter(|_| level.is_none());
        if by.is_some() && reading.is_none() && summed.is_none() {
            let _ = glided.send(Glided::Refused(no_reading(&key)));
            return;
        }
        let base = self.stands(control.id).base;
        let level = base.map(|base| match by {
            Some(by) => {
                let climb = self.climb_target(control.id, reading);
                let ahead = climb.or_else(|| self.lowers_to(control.id));
                let base = self.step_from(control.id, base, by);
                safety::pressed_from(by, ahead, base)
            }
            None => base,
        });
        // What presses come to is counted from where the level is heading already.
        let raw = match summed {
            Some(_) => raw,
            None => pressed(&control, raw, by, level),
        };
        let situation = Situation {
            reading,
            kept: self.feed.borrow().kept_reading(control.id),
            base,
            floor_db: None,
            asked_db: None,
        };
        let motion = safety::judge(&control, &situation, raw, &Rules::writer()).motion;
        // A volume at or below the one shown is a lowering until the device says where the volume
        // stands, though svolder has written a lower one since.
        let unheard = self.volume_heard(control.id).is_none();
        let shown = self
            .shown_volume(control.id)
            .filter(|_| unheard && by.is_none());
        // So is every step of a drag but its first: the pointer moved while nothing says from
        // where.
        let waits = shown.is_some_and(|shown| raw <= shown || known);
        let motion = match waits {
            true => Motion::Now(raw),
            false => motion,
        };
        let owned = self
            .climb
            .as_ref()
            .is_some_and(|climbing| climbing.id == control.id && climbing.owner == origin);
        let silenced = silent(&self.feed.borrow());
        match motion {
            // A device that reads itself muted or off is not climbed on: the step that may land at
            // once is written, as any other write, and a glide with none is answered as it is.
            Motion::Glide {
                first: Some(step), ..
            } if silenced => {
                self.end_climb("a glide on a device that reports itself muted or off");
                let pending = Pending {
                    // A press is counted again as it goes out, as one that lands at once is.
                    glide: Some(Meant {
                        raw,
                        basis: base
                            .map(|from| Basis::Climb { from })
                            .filter(|_| by.is_none()),
                        by,
                        known: self.turned,
                        drag,
                        sum: summed,
                    }),
                    ..Pending::new(origin, set_to(&control.key, step), Answer::Landed(glided))
                };
                self.submit(pending, mode).await;
            }
            // A louder write is on its way, so the level asked for is below where the volume is
            // heading: it is written behind that one, and judged again as it goes out, in case the
            // louder one never landed.
            Motion::Glide {
                first: None,
                target,
            } if self.heads_above(control.id, target) => {
                self.end_climb("a glide under a write on its way");
                let pending = Pending {
                    glide: Some(Meant {
                        raw,
                        basis: by.is_none().then_some(Basis::Lowering),
                        by,
                        known: self.turned,
                        drag,
                        sum: summed,
                    }),
                    ..Pending::new(origin, set_to(&control.key, target), Answer::Landed(glided))
                };
                self.submit(pending, mode).await;
            }
            Motion::Glide { first: None, .. } if silenced => {
                self.end_climb("a glide on a device that reports itself muted or off");
                let _ = glided.send(match self.current(control.id) {
                    Some(response) => Glided::Landed(response),
                    None => Glided::Refused(no_reading(&key)),
                });
            }
            Motion::Glide { target, .. } if owned => {
                if let Some(climbing) = self.climb.as_mut() {
                    climbing.climb.steer(target);
                    climbing.drag = drag;
                }
                let _ = glided.send(Glided::Climbing {
                    first: None,
                    target,
                });
            }
            Motion::Glide {
                first: Some(step),
                target,
            } => {
                self.end_climb("a new glide");
                // Until its echo is back, what ends a climb ends this one before it starts.
                self.starting = Some(Starting {
                    id: control.id,
                    step,
                    target,
                    shows: self.shows(control.id, reading, step),
                });
                let pending = Pending::new(
                    origin,
                    set_to(&control.key, step),
                    Answer::First(Start {
                        glided,
                        owner: origin,
                        target,
                        step,
                        drag,
                        sum: summed,
                        epoch: self.epoch,
                    }),
                );
                self.submit(pending, mode).await;
            }
            Motion::Glide {
                first: None,
                target,
            } => {
                self.end_climb("a new glide");
                let climbing = self.stands(control.id).heads.and_then(|written| {
                    let shows = self.shows(control.id, reading, written);
                    Climbing::new((origin, drag), &control, target, written, shows)
                });
                match climbing {
                    Some(climbing) => {
                        self.climb = Some(climbing);
                        self.due = Instant::now();
                        let _ = glided.send(Glided::Climbing {
                            first: None,
                            target,
                        });
                    }
                    None => {
                        let _ = glided.send(Glided::Refused(no_reading(&key)));
                    }
                }
            }
            Motion::Now(target) => {
                if self.climbing_id() == Some(control.id) {
                    self.end_climb("a glide that lands at once");
                }
                // Above a deeper level that lands first it is a raise from that one.
                let from = base.or(situation.kept);
                let below = by.is_none() && from.is_some_and(|from| raw <= from);
                // Presses on a lowering that waits with them are one below the level now.
                let pressed = summed.is_some_and(|sum| sum.lowers)
                    && self
                        .stands(control.id)
                        .lowest
                        .is_none_or(|lowest| raw <= lowest);
                let below = below && !self.waits_below(control.id, raw);
                // A level a gesture chose above the one its page showed is no lowering, wherever the
                // volume is by then.
                let chosen = summed.is_some_and(|sum| sum.everyone && !sum.lowers);
                let below = below && !chosen;
                let lowering = waits || pressed || below;
                let pending = Pending {
                    glide: Some(Meant {
                        raw,
                        basis: lowering.then_some(Basis::Lowering),
                        by,
                        known: self.turned,
                        drag,
                        sum: summed,
                    }),
                    ..Pending::new(origin, set_to(&control.key, target), Answer::Landed(glided))
                };
                self.submit(pending, mode).await;
            }
            Motion::Nothing => {
                let _ = glided.send(Glided::Refused(no_reading(&key)));
            }
        }
    }

    /// One more press of `origin`'s button on `control`, up to `top` at most or down, with those of
    /// `origin`'s that wait in the line and the level asked for before them ([`Task::waits_for`]); and
    /// else from where the level is heading, on top of the climb that is on. With it comes where the level was heading
    /// before this press. `None` with nothing to count from: the device has not reported the level
    /// on this link.
    fn summed(
        &self,
        origin: Origin,
        control: &Control,
        up: bool,
        top: i64,
        reading: Option<i64>,
    ) -> Option<(i64, Sum)> {
        let id = control.id;
        let mut sum = match self.waits_for(origin, control, up) {
            Some(sum) => sum,
            None => {
                let (from, climb) = match self.heads_for(origin, control, up) {
                    Some(own) => own,
                    None => {
                        // One that waits for the device's level is outside the line.
                        let waits = self.waiting.iter().filter(|on| on.id == id);
                        let waits = waits.map(|on| on.lowers.raw);
                        (waits.fold(self.stands(id).base?, i64::min), None)
                    }
                };
                let climb = self.climb_target(id, reading).or(climb);
                Sum {
                    climb: climb.or_else(|| self.lowers_to(id)),
                    known: self.turned,
                    ..Sum::none(control.range?, from)
                }
            }
        };
        let before = sum.comes_to();
        let from = self.step_from(id, before, if up { 1 } else { -1 });
        if from < before && sum.level.is_none() {
            // It ends the way up where the level stands, with the presses up before it, as it ends a
            // climb.
            sum.from = from;
            sum.climb = Some(before);
        }
        sum.presses.add(up, top);
        Some((before, sum))
    }

    /// What `origin` has waiting in the line for the level `control`, where that is the last write
    /// that waits for it: the presses, or the level, as the start of a sum. For a press `up` it may be
    /// another front end's level too. Not a raise whose climb has ended since, which will not be
    /// written.
    fn waits_for(&self, origin: Origin, control: &Control, up: bool) -> Option<Sum> {
        let last = self.slots.waiting_for(control.id).last()?;
        let (level, sum, basis) = match (&last.answer, &last.glide) {
            (Answer::First(start), _) => (start.target, start.sum, None),
            (_, Some(glide)) if glide.by.is_none() || glide.sum.is_some() => {
                (glide.raw, glide.sum, glide.basis)
            }
            _ => return None,
        };
        let others = matches!(last.answer, Answer::Landed(_)) && sum.is_none();
        let everyone = sum.is_some_and(|sum| sum.everyone);
        let ours = last.origin == origin || everyone || (up && others);
        if !ours || last.drag().is_some() || self.outlived(last) {
            return None;
        }
        let sum = sum.unwrap_or(Sum {
            level: Some(level),
            lowers: basis == Some(Basis::Lowering),
            known: Some(last.at),
            ..Sum::none(control.range?, level)
        });
        Some(self.known_now(control.id, sum))
    }

    /// Where `origin`'s own write to function `id` leaves it, while that is the last one asked for
    /// and in flight: the step written, and the level it climbs on to from there. For a press `up` it
    /// may be another front end's that climbs no further, but for one above three quarters of the
    /// range: the first step of the press's climb is worked out from the reading, and may be below it.
    /// Not once the device has reported another level than the writes on their way take it through:
    /// another hand has moved it.
    fn heads_for(&self, origin: Origin, control: &Control, up: bool) -> Option<(i64, Option<i64>)> {
        let id = control.id;
        let raw = self.fresh_asked(id)?;
        let (asker, target) = *self.askers.get(&id)?;
        let moved = self.sent.get(&id).is_some_and(|on| on.strange);
        let quiet = control.range.map(safety::safe_step) >= Some(raw);
        let ours = asker == origin || (up && quiet && target.is_none());
        let ours = ours && self.slots.pending(id) && !moved;
        let starts = self.starting.as_ref().is_some_and(|on| on.id == id);
        ours.then_some((raw, target.filter(|_| starts)))
    }

    /// Whether a press of `origin`'s on function `id`, up or down, that makes `sum` of what was
    /// heading for `before`, leaves nothing to write: it is the only one, and one up at the top, or
    /// one down at the bottom with nothing on its way that it would end. A run of presses up held at
    /// a front end's cap is told of once.
    fn goes_nowhere(
        &mut self,
        origin: Origin,
        id: FunctionId,
        up: bool,
        before: i64,
        sum: &Sum,
    ) -> bool {
        let stays = sum.comes_to() == before;
        match stays && up {
            false => self.capped = None,
            true if !sum.presses.capped() || self.capped.replace(id) == Some(id) => {}
            true => log::info(&format!(
                "{}: a press up over {} went no further than max_volume_db",
                self.name(),
                origin.word()
            )),
        }
        // A raise the device took and never read back is one to end as well.
        let sent = self.fresh_sent(id).is_some_and(|(raw, _)| raw > before);
        let busy = sent || self.slots.pending(id);
        let alone = sum.level.is_none() && sum.presses.count() == 1;
        alone && stays && (up || !busy)
    }

    /// A press of a button on `control` while the device has not reported it on this link: one down
    /// goes as the relative step it is, for the actor to refuse or to step from what the device has
    /// said by then, and one up is refused, since nothing says how loud it would land. The device
    /// is asked for its readings again.
    async fn step_unread(
        &mut self,
        origin: Origin,
        control: Control,
        up: bool,
        glided: oneshot::Sender<Glided>,
    ) {
        if up {
            let _ = glided.send(Glided::Refused(no_reading(&control.key)));
            return self.ask_again().await;
        }
        let pending = Pending::new(
            origin,
            Command::Set {
                key: control.key,
                value: "down".to_string(),
                step: 1,
                no_wait: false,
            },
            Answer::Landed(glided),
        );
        self.submit(pending, Mode::Ordered).await;
    }

    /// The climb's step was answered: with that step its target, the climb is over. It is on until
    /// then, so a press that comes while its last step is on its way moves the target on.
    fn climb_reached(&mut self) {
        if self.climb.take_if(|on| on.climb.reached()).is_some() {
            self.climbers.clear();
            log::debug(&format!("{}: the volume's climb is done", self.name()));
        }
    }

    /// Pay the climb the time that passed and take its next step, if the device has answered
    /// the last one and the credit pays for it.
    async fn climb_tick(&mut self) {
        let now = Instant::now();
        self.due = now + CLIMB_TICK;
        let Some(mut climbing) = self.climb.take() else {
            return;
        };
        let (lo, hi) = climbing.range;
        climbing
            .climb
            .advance(now.saturating_duration_since(climbing.at), hi - lo);
        climbing.at = now;
        if silent(&self.feed.borrow()) {
            log::debug(&format!(
                "{}: the volume's climb ended: the device reports itself muted or off",
                self.name()
            ));
            self.break_climb(SILENCED);
            return;
        }
        if self.heads_to(climbing.id) == Some(climbing.climb.written()) {
            // Not there yet: one step at a time.
            self.climb = Some(climbing);
            return;
        }
        let reading = self.reading(climbing.id);
        let base = self.stands(climbing.id).base;
        let pending = self.slots.pending(climbing.id);
        if pending && climbing.disowns(reading) {
            log::debug(&format!(
                "{}: the volume's climb ended: a reading it did not write",
                self.name()
            ));
            self.climb_strays();
            return;
        }
        match climbing
            .climb
            .next(reading, base, pending, safety::safe_step(climbing.range))
        {
            Step::Wait => self.climb = Some(climbing),
            Step::Done => log::debug(&format!("{}: the volume's climb is done", self.name())),
            Step::Broken => log::debug(&format!(
                "{}: the volume's climb ended: a reading it did not write",
                self.name()
            )),
            Step::Write(step) => {
                let before = reading.unwrap_or(step);
                climbing.shows = vec![before];
                let pending = Pending::new(
                    climbing.owner,
                    set_to(&climbing.key, step),
                    Answer::Step {
                        step,
                        epoch: self.epoch,
                        before,
                        drag: climbing.drag,
                    },
                );
                self.climb = Some(climbing);
                self.submit(pending, Mode::Latest).await;
            }
        }
    }

    /// Take what the device has said of each level since a step of it was handed over: a step read
    /// back, or one it stands elsewhere than, is forgotten. One to the very level that is read
    /// stays on its way until the device says something: a step before it may land yet.
    fn hear_sent(&mut self) {
        self.hear_recounted();
        self.note_rise();
        let volume = self.volume_id();
        let out = volume.is_some_and(|id| self.slots.flies(id));
        let feed = self.feed.borrow();
        let known = self.word;
        self.word = volume.and_then(|id| feed.words.get(&id).copied());
        // With nothing written, and on no way of its own, a level is another hand's once it is a new one,
        // and on another link where it is not the one from before.
        let own = |id: FunctionId| self.sent.contains_key(&id) || feed.heads_to(id).is_some();
        let said = (feed.links, volume.and_then(|id| feed.current(id)));
        let (link, before) = std::mem::replace(&mut self.said, said);
        let same = |(word, known): &(Word, Word)| word.first <= known.turn;
        let mut turned = self.word.zip(known);
        turned.take_if(|on| same(on) || volume.is_some_and(own));
        turned.take_if(|_| link != said.0 && before == said.1);
        let mut turned = turned.map(|(word, _)| word.first);
        self.sent.retain(|id, on| {
            let reading = feed.current(*id);
            // One that still waits for its answer may be written on this link yet.
            let awaited = out && Some(*id) == volume;
            let gone = reading.is_some() && on.left_behind(feed.links) && !awaited;
            let word = feed.words.get(id).copied();
            let news = word.filter(|_| word != on.stamp);
            on.stamp = word.or(on.stamp);
            let read_back = match reading.zip(news) {
                // The steps a volume that takes its time passes on its way say nothing of its end.
                Some((raw, _)) if feed.heads_to(*id).is_some() => raw == on.raw,
                Some((raw, word)) => {
                    let walks = feed.profile.as_deref().is_some_and(|on| on.takes_time(*id));
                    let says = on.heard(raw, word, walks);
                    if Some(*id) == volume {
                        turned = turned.max(match says {
                            Says::Another => Some(word.first),
                            // It had left that level in between, which none of our steps did.
                            Says::Again
                                if !walks
                                    && link == said.0
                                    && known.is_some_and(|on| word.first > on.turn) =>
                            {
                                Some(word.first)
                            }
                            Says::Again if !out && !gone => on.again,
                            _ => None,
                        });
                    }
                    says == Says::Step
                }
                None => false,
            };
            !gone && !read_back && on.counts()
        });
        drop(feed);
        self.note_turned(turned);
    }

    /// Another hand moved the volume, by the device's report `at`: that ends a climb.
    fn note_turned(&mut self, at: Option<Turn>) {
        if at > self.turned {
            self.turned = at;
            self.hand_ends_climb("another hand has moved the volume");
        }
    }

    /// The write of the level `id` that went out last has its answer, and was written: the volume from
    /// before it, said since, is another hand's.
    fn note_turned_back(&mut self, id: FunctionId) {
        let again = self.sent.get(&id).and_then(|on| on.again);
        self.note_turned(again.filter(|_| self.is_volume(id)));
    }

    /// The volume reads something that the climb on it did not write, which the device's last report may
    /// have hidden: another hand moved it.
    fn climb_strays(&mut self) {
        self.note_turned(self.word.map(|word| word.turn));
        self.hand_ends_climb("a reading it did not write");
    }

    /// The feed changed: forget what a reading now shows, and end the climb on a reading it did not
    /// write, a lost link or a profile that changed. A reading is judged here as it comes, not only
    /// when the climb is next paid: a step still on its way may land before that and hide it.
    fn feed_changed(&mut self) {
        self.hear_sent();
        self.note_headings();
        let fresh = |id: &FunctionId| self.fresh_asked(*id).is_some();
        let fresh: Vec<_> = self.asked.keys().copied().filter(fresh).collect();
        let feed = self.feed.borrow();
        self.asked
            .retain(|id, on| feed.current(*id) != Some(on.raw) && fresh.contains(id));
        self.stepped.retain(|id, _| self.asked.contains_key(id));
        self.unsure.retain(|id, mark| match mark {
            Unsure::Until(was) => feed.heard_at.get(id).copied() == *was,
            Unsure::Recall => true,
        });
        let connected = feed.connected;
        let profile = feed.profile.clone();
        let silenced = silent(&feed);
        let strange = self.starting_strangely(&feed) || self.climbing_strangely(&feed);
        drop(feed);
        if strange {
            self.climb_strays();
        }
        if silenced {
            self.break_climb(SILENCED);
        }
        if !connected {
            self.miss_climb(&not_connected());
            self.break_climb(&gestures::words_of(&not_connected()));
        }
        let changed = match (&self.profile, &profile) {
            (Some(was), Some(now)) => !Arc::ptr_eq(was, now) && **was != **now,
            (None, None) => false,
            _ => true,
        };
        if changed {
            self.break_climb("the device turned out to be another one");
        }
        self.profile = profile;
    }

    /// Whether the volume reads, in `feed`, something a glide's first step on its way did not
    /// write: a value it may not show ([`Starting::shows`]).
    fn starting_strangely(&self, feed: &Feed) -> bool {
        self.starting.as_ref().is_some_and(|starting| {
            let heads = feed.heads_to(starting.id);
            heads
                .or_else(|| feed.current(starting.id))
                .is_some_and(|reading| !starting.shows.contains(&reading))
        })
    }

    /// Whether the volume reads, in `feed`, something the climb on it did not write: while a write
    /// to it is unanswered, a value the climb disowns ([`Climbing::disowns`]); else anything but the
    /// step last written.
    fn climbing_strangely(&self, feed: &Feed) -> bool {
        self.climb.as_ref().is_some_and(|climbing| {
            let heads = feed.heads_to(climbing.id);
            let reading = heads.or_else(|| feed.current(climbing.id));
            match self.slots.pending(climbing.id) {
                true => climbing.disowns(reading),
                false => reading.is_some_and(|reading| reading != climbing.climb.written()),
            }
        })
    }

    /// Whether the volume `id`, a write to which was just answered with a value, was changed by
    /// another hand as that write was on its way, which its echo has hidden ([`Feed::overtaken`]): it
    /// read something the climb on it disowns, or, while a glide's first step is on its way, anything
    /// it may not show that is no step before it either. A device that takes its time reports levels it
    /// passes on its way up to a step, and one that had said nothing yet where it was: there only less than
    /// anything it may show.
    /// What it `stood` at as the write was handed over is no change since: a climb that began between
    /// the echo and the answer went on from that echo, and knows nothing of the level before it.
    fn turned_meanwhile(&self, id: FunctionId, stood: Option<i64>) -> bool {
        let passes = self.takes_time(id) || stood.is_none();
        let feed = self.feed.borrow();
        let read = feed.overtaken.get(&id).into_iter().flatten().copied();
        let read: Vec<i64> = read.filter(|raw| Some(*raw) != stood).collect();
        let climbing = self.climb.as_ref().filter(|climbing| climbing.id == id);
        let starting = self.starting.as_ref().filter(|starting| starting.id == id);
        let steps = self.sent.get(&id).map(Handed::before).unwrap_or_default();
        climbing.is_some_and(|on| read.iter().any(|raw| on.disowns(Some(*raw))))
            || starting.is_some_and(|on| {
                read.iter().any(|raw| match passes {
                    true => on.shows.iter().all(|shown| raw < shown),
                    false => !on.shows.contains(raw) && !steps.contains(raw),
                })
            })
    }

    /// Whether the reading now is a change that the climb the step `pending` on `id` belongs to
    /// did not write: the check [`Task::feed_changed`] and [`Task::climb_tick`] make as the feed
    /// changes and the climb is paid, made again as the step is sent, for the order in which the
    /// writer's task takes an answer and the change that comes with it.
    fn knob_turned(&self, id: FunctionId, pending: &Pending) -> bool {
        match &pending.answer {
            Answer::First(Start { epoch, .. }) if *epoch == self.epoch => {
                self.starting_strangely(&self.feed.borrow())
            }
            Answer::Step {
                step,
                epoch,
                before,
                ..
            } if *epoch == self.epoch => unwritten(self.reading(id), *before, *step),
            _ => false,
        }
    }

    /// The answer to `command`, a level's write worked out while it read `from`
    /// ([`Writer::set_from`]), when it may not go in the line: it strays ([`Task::strays`]), or it
    /// is a raise ([`Task::turns_down`]) and a write that asked for another step than `from` is still
    /// on its way, or it names no step of a level. `None` for one that may; the level comes with the
    /// answer.
    fn unwelcome(&self, command: &Command, from: i64) -> Option<(FunctionId, Response)> {
        let (id, _) = key_of(self.feed.borrow().profile.as_deref()?, command)?;
        let Some(raw) = self.asked_of(id, command) else {
            let words = "not a step of a level".to_string();
            return Some((id, Response::error(CODE_USAGE, words)));
        };
        let raises = raw > from && !self.turns_down(id, raw);
        let overtaken = raises && self.stands(id).heads != Some(from);
        (overtaken || self.strays(id, raw, from)).then(|| {
            let reading = self.current(id);
            let unread = || Response::error(CODE_TIMEOUT, "the level has not been read yet");
            (id, reading.unwrap_or_else(unread))
        })
    }

    /// Whether writing `raw` to the level `id`, a raise from the `from` it was worked out at, would
    /// now be louder than what was worked out. It holds only from `from` itself, the lower of the
    /// reading and the steps on their way, and not on a device that reads itself muted or off, nor
    /// while a write to a mute or a power is on its way. A step that is no raise never strays: it
    /// goes out as [`Task::held_down`] has it. Nor does one that turns the level down.
    fn strays(&self, id: FunctionId, raw: i64, from: i64) -> bool {
        raw > from
            && !self.turns_down(id, raw)
            && (self.stands(id).base != Some(from)
                || silent(&self.feed.borrow())
                || self.silencing())
    }

    /// Whether `raw` is no raise of the level `id`, whatever a front end saw it at: it is at `raw` at
    /// least, or on its way there. A volume is where what was asked for before may take it as well
    /// ([`Task::may_pass`]), up to three quarters of its range: above that a front end's steps are its
    /// climb's, each from the one before, and take back nothing that another hand raised.
    fn turns_down(&self, id: FunctionId, raw: i64) -> bool {
        let volume = self.control_at(id).filter(roles::is_volume);
        let there = match volume.and_then(|on| on.range).map(safety::safe_step) {
            Some(safe) => raw <= safe && self.may_pass(id, raw - 1),
            None => self.stands(id).lowest >= Some(raw),
        };
        there || self.heads_to(id) >= Some(raw)
    }

    /// How high a lowering may leave the level `id`: at the lower of its reading and the steps on
    /// their way ([`Stands::base`]). With nothing reported on this link, at the lower of those steps
    /// and, for the volume, of three quarters of its range, since the level the lowering was worked
    /// out from may be far above where the device is by now.
    fn lowering_limit(&self, id: FunctionId) -> Option<i64> {
        if let Some(base) = self.stands(id).base {
            return Some(base);
        }
        let safe = self
            .control_at(id)
            .filter(roles::is_volume)
            .and_then(|volume| volume.range)
            .map(safety::safe_step);
        let sent = self.fresh_sent(id).map(|(raw, _)| raw);
        [safe, self.fresh_asked(id), sent]
            .into_iter()
            .flatten()
            .min()
    }

    /// `pending` for function `id`, a step that was no raise from the level it was worked out at
    /// ([`Writer::set_from`]), as it may be written now: never above [`Task::lowering_limit`], so
    /// it never undoes a deeper lowering, one whose answer was lost included.
    /// Any other write as it is.
    fn held_down(&mut self, id: FunctionId, pending: Pending) -> Pending {
        let from = pending.from.as_ref().map(|named| named.from);
        let (Some(from), Some(raw)) = (from, self.asked_of(id, &pending.command)) else {
            return pending;
        };
        let limit = self.lowering_limit(id);
        let Some(limit) = limit.filter(|&limit| limit < raw && raw <= from) else {
            return pending;
        };
        self.written_as(id, pending, limit)
    }

    /// Whether a write to a control that mutes the device or powers it is in the line, or went out
    /// without waiting and has not been read back.
    fn silencing(&self) -> bool {
        let feed = self.feed.borrow();
        feed.profile.as_deref().is_some_and(|profile| {
            profile
                .controls
                .iter()
                .filter(|control| control.mutes_output || control.powers_output)
                .any(|control| {
                    self.slots.pending(control.id)
                        || self.slots.holds(control.id)
                        || self.unheard(control.id, feed.heard_at.get(&control.id).copied())
                })
        })
    }

    /// Whether `command` ends the climb — the one on, or the one a glide's first step is about
    /// to start: a write to its function, whoever sends it, or a mute set on or a power set off
    /// on the device, for which it is `true`.
    fn ends_climb(&self, command: &Command) -> Option<bool> {
        let climbing = self.climbing_id()?;
        let feed = self.feed.borrow();
        let profile = feed.profile.as_deref()?;
        let level = key_of(profile, command).is_some_and(|(id, _)| id == climbing);
        let silent = silences(profile, command);
        (level || silent).then_some(silent)
    }

    /// The function the climb is on, or the one a glide's first step is about to start a climb
    /// on.
    fn climbing_id(&self) -> Option<FunctionId> {
        self.climb
            .as_ref()
            .map(|climbing| climbing.id)
            .or(self.starting.as_ref().map(|starting| starting.id))
    }

    /// Where the climb on function `id` heads, while its `reading` is one the climb wrote: a climb
    /// the knob has taken over heads nowhere, though it is noticed only at its next tick.
    fn climb_target(&self, id: FunctionId, reading: Option<i64>) -> Option<i64> {
        self.climb
            .as_ref()
            .filter(|climbing| climbing.id == id && !climbing.disowns(reading))
            .map(|climbing| climbing.climb.target())
    }

    /// End the climb, if one is on, for a newer request for the volume, saying why in the log, and keep a
    /// glide's first step on its way from starting one: the epoch moves. Whatever else but a hand ends it
    /// is told ([`Task::break_climb`]).
    fn end_climb(&mut self, why: &str) {
        self.epoch.called_off += 1;
        self.leave_climb(why);
    }

    /// The same for a hand on the volume, turned at the device.
    fn hand_ends_climb(&mut self, why: &str) {
        self.epoch.hand += 1;
        self.leave_climb(why);
    }

    fn leave_climb(&mut self, why: &str) {
        self.climbers.clear();
        self.starting = None;
        if self.climb.take().is_some() {
            log::debug(&format!("{}: the volume's climb ended: {why}", self.name()));
        }
    }

    /// Function `id`'s raw reading, as the device reported it on the link that is up: every step
    /// is worked out from this one, never from a reading kept from before ([`Feed::current`]). On a
    /// device that takes its time it is the step the level is on its way to ([`Feed::level`]).
    fn reading(&self, id: FunctionId) -> Option<i64> {
        self.feed.borrow().level(id)
    }

    /// The step the level `id` is on its way to ([`Feed::heads_to`]).
    fn heads_to(&self, id: FunctionId) -> Option<i64> {
        self.feed.borrow().heads_to(id)
    }

    /// The answer to `command`, a step up of a key held down that its level is too far behind for
    /// ([`roles::held_ahead`]): nothing is written, on a device that takes its time. `None` for every
    /// other write.
    fn held_ahead(&mut self, command: &Command) -> Option<Response> {
        let Command::Set {
            value,
            step,
            no_wait,
            ..
        } = command
        else {
            return None;
        };
        let (id, _) = key_of(self.feed.borrow().profile.as_deref()?, command)?;
        if !value.eq_ignore_ascii_case("up") || !self.takes_time(id) {
            return None;
        }
        let before = self.raised.replace((id, Instant::now()));
        let since = before
            .filter(|(on, _)| *on == id)
            .map(|(_, at)| at.elapsed());
        let reading = self.feed.borrow().current(id)?;
        let way = (reading, self.stands(id).heads?);
        if !roles::held_ahead(since, way, *step) {
            return None;
        }
        match no_wait {
            true => Some(Response::Ack),
            false => self.current(id),
        }
    }

    /// What a relative step of `delta` of the level `id` goes from: [`Task::reading`], but for a
    /// step down in the middle of a long way up ([`roles::step_from`]).
    fn steps_from(&self, id: FunctionId, delta: i64) -> Option<i64> {
        let ends = self.reading(id)?;
        Some(self.step_from(id, ends, delta))
    }

    /// What a step of `delta` of the level `id` goes from, which is on its way to `ends`
    /// ([`roles::step_from`]).
    fn step_from(&self, id: FunctionId, ends: i64, delta: i64) -> i64 {
        let stands = self.feed.borrow().current(id);
        let stands = stands.filter(|_| self.takes_time(id)).unwrap_or(ends);
        roles::step_from((stands, ends), delta)
    }

    /// Whether function `id` is heading above `target` without the climb on it, whose step that
    /// waits in the line goes with it.
    fn heads_above(&self, id: FunctionId, target: i64) -> bool {
        let heading = match self.stepped.contains_key(&id) {
            true => self
                .fresh_sent(id)
                .map(|(raw, _)| raw)
                .or_else(|| self.reading(id)),
            false => self.stands(id).heads,
        };
        heading.is_some_and(|step| step > target)
    }

    /// The level a glide asked for whose first step waits in the line for function `id`, where that
    /// is a lowering from where the function is heading: it was judged a raise from a deeper level
    /// that waited, whose place it took.
    fn lowers_to(&self, id: FunctionId) -> Option<i64> {
        let mut waiting = self.slots.waiting_for(id);
        let target = waiting.find_map(|pending| match &pending.answer {
            Answer::First(start) if start.epoch == self.epoch => Some(start.target),
            _ => None,
        })?;
        self.heads_above(id, target).then_some(target)
    }

    /// The step of every write that waits in the line for function `id` and will be sent.
    fn waiting(&self, id: FunctionId) -> impl Iterator<Item = i64> {
        self.slots
            .waiting_for(id)
            .filter(|pending| !self.outlived(pending))
            .filter_map(move |pending| self.asked_of(id, &pending.command))
    }

    /// Whether a write below `raw` waits in the line for function `id`.
    fn waits_below(&self, id: FunctionId, raw: i64) -> bool {
        self.waiting(id).any(|step| step < raw)
    }

    /// What the readings of function `id` may show while a glide's first step, `step`, is on its
    /// way: the `reading`, where the function is heading, the step itself, the step last handed to
    /// the actor and the step of every write that waits for it and will be sent, whose echoes can
    /// come first.
    fn shows(&self, id: FunctionId, reading: Option<i64>, step: i64) -> Vec<i64> {
        [reading, self.stands(id).heads, Some(step)]
            .into_iter()
            .flatten()
            .chain(self.fresh_sent(id).map(|(raw, _)| raw))
            .chain(self.waiting(id))
            .collect()
    }

    /// The step last asked of `id`, while it is younger than [`ASKED_LIFETIME`], or for as long as a
    /// write waits in the line to ask it.
    fn fresh_asked(&self, id: FunctionId) -> Option<i64> {
        self.asked
            .get(&id)
            .filter(|on| on.at.elapsed() < ASKED_LIFETIME || self.waiting(id).next().is_some())
            .map(|on| on.raw)
    }

    /// The step last handed to the actor on `id`, with whether a relative step worked it out,
    /// while the device may stand there ([`Handed::counts`]).
    fn fresh_sent(&self, id: FunctionId) -> Option<(i64, bool)> {
        self.sent
            .get(&id)
            .filter(|on| on.counts())
            .map(|on| (on.raw, on.chain))
    }

    /// Ask the device for its readings again: a step was turned down for want of one. Not more often
    /// than an answer takes ([`ECHO_WAIT`]).
    async fn ask_again(&mut self) {
        if self.asked_again.is_some_and(|at| at.elapsed() < ECHO_WAIT) {
            return;
        }
        self.ask_for_level().await;
    }

    /// Ask the device for its readings for a lowering that waits for the volume's, as the actor does for
    /// one it turns away unheard: the session sees to it that this is not too often
    /// ([`Session::ask_again`](svolder_ble::Session::ask_again)).
    async fn ask_for_level(&mut self) {
        self.asked_again = Some(Instant::now());
        let pending = Pending::new(Origin::Socket, Command::AskAgain, unread());
        self.send(None, pending).await;
    }

    /// Whether the step last asked of `id` was worked out from a relative step.
    fn chained(&self, id: FunctionId) -> bool {
        self.asked.get(&id).is_some_and(|on| on.chain)
    }

    /// The control at `id`, as the profile has it now.
    fn control_at(&self, id: FunctionId) -> Option<Control> {
        self.feed
            .borrow()
            .profile
            .as_deref()?
            .control_by_id(id)
            .cloned()
    }

    /// The control named `key`, as the profile has it now.
    fn control_named(&self, key: &str) -> Option<Control> {
        self.feed
            .borrow()
            .profile
            .as_deref()?
            .control_by_key(key)
            .cloned()
    }

    /// Key `pending` on the function it writes and put it in the slots, a relative step worked
    /// out first ([`Task::resolved`]). A write that names no function the profile has goes to
    /// the actor as it is, which answers it in its own words.
    async fn submit(&mut self, pending: Pending, mode: Mode) {
        let relative = relative(&pending.command);
        let pending = self.resolved(pending);
        let keyed = self
            .feed
            .borrow()
            .profile
            .as_deref()
            .and_then(|profile| key_of(profile, &pending.command));
        let Some((id, held)) = keyed else {
            self.send(None, pending).await;
            return;
        };
        let outdated = self.outdate(id, &pending.command);
        self.act(outdated).await;
        if !(self.powers(id) && self.lets_through(id, &pending.command)) {
            // A power-off dropped the power-on that a mute waits for.
            self.free_mutes().await;
        }
        if let Some(raw) = self.asked_of(id, &pending.command) {
            let drag = pending.drag();
            let others = |on: &&mut Dragged| on.id == id && drag != Some(on.number);
            for on in self.drags.iter_mut().filter(others) {
                on.other = Some((raw, Instant::now()));
            }
        }
        self.note_most(id, &pending);
        let mut pending = self.held_down(id, pending);
        let drag = pending.from.as_ref().and_then(|named| named.drag);
        let others = self.others_in_line(id, drag);
        if let Some(named) = &mut pending.from {
            named.others = others;
        }
        let pending = Pending {
            lowers: self.volume_heard(id).is_none() && self.asks_no_more(id, &pending),
            ..pending
        };
        if let Some(raw) = self.asked_of(id, &pending.command) {
            self.asks(id, pending.at, raw, relative);
            match &pending.answer {
                Answer::Step { .. } => self.askers.remove(&id),
                Answer::First(start) => {
                    self.askers.insert(id, (pending.origin, Some(start.target)))
                }
                _ => self.askers.insert(id, (pending.origin, None)),
            };
            match &pending.answer {
                Answer::First(Start { epoch, .. }) | Answer::Step { epoch, .. } => {
                    self.stepped.insert(id, *epoch);
                }
                _ => {
                    self.stepped.remove(&id);
                }
            }
        }
        // A relative step is worked out from where its function is heading, so none may be
        // dropped.
        let mode = if relative { Mode::Ordered } else { mode };
        // A recall of a device slot goes out only once the echoes of the band writes before it
        // are in, so a report that predates it is never taken for one that follows it.
        let echoes = self.recall_changes(id);
        let barrier = self.recalls_bands(id);
        // A broker can send slot picks faster than the device takes them: only the newest waits.
        let pick = barrier && pending.origin == Origin::Mqtt;
        let sound = self.sound(id, &echoes, &pending.command);
        if sound == Sound::SwitchesOff {
            self.drop_raises();
        }
        let actions = self.slots.submit(
            id,
            Queued {
                mode,
                held,
                barrier,
                echoes,
                pick,
                sound,
                item: pending,
            },
        );
        self.act(actions).await;
    }

    /// The raw step `command` asks of function `id`, when it names one inside the function's
    /// range: a `set` is read as the actor reads it, so `min` and `-40dB` name steps as `50`
    /// does, and a write the device can only refuse is never where a step starts.
    fn asked_of(&self, id: FunctionId, command: &Command) -> Option<i64> {
        let feed = self.feed.borrow();
        let profile = feed.profile.as_deref()?;
        let raw = match command {
            Command::Set { key, value, .. } => intent(profile, key, value).ok()?.value.as_i64()?,
            Command::Raw { value, .. } => value.trim().parse().ok()?,
            _ => return None,
        };
        let (lo, hi) = profile.control_by_id(id)?.range?;
        (lo..=hi).contains(&raw).then_some(raw)
    }

    /// `pending` with a relative step worked out to an absolute one, so two steps asked for
    /// before the first's echo move two steps. It starts from the step last asked of the
    /// function while that is below the reading (a lowering on its way: never louder) or, for a
    /// chain of quick relative steps, held at two steps above the reading at most, so the chain
    /// stalls there rather than falling back. A lowering is never above the reading less its
    /// step, whatever was asked. An absolute step more than two steps above the reading, and
    /// none asked, start it from the reading, so a write the device refused, dropped or answered
    /// with another value never moves where a step starts. On a device that takes its time the end of
    /// its way stands for the reading ([`Task::steps_from`]). A level with no reading yet, or with one
    /// kept from before the link, keeps its relative step, for the actor to refuse in its own words.
    /// The step keeps its delta and arrival step for [`Task::refreshed`], which works it out again as
    /// it goes out. The step is worked out by [`roles::next_step`].
    fn resolved(&self, pending: Pending) -> Pending {
        self.worked_out(pending, |id, _| {
            self.fresh_asked(id).map(|raw| (raw, self.chained(id)))
        })
    }

    /// `pending` with a relative step worked out to an absolute one by [`roles::next_step`], from the
    /// level's reading and what `last` says was last asked or sent of the function, given that
    /// reading. Any other command as it is, and so is a step of a level with no reading on this link.
    fn worked_out(
        &self,
        pending: Pending,
        last: impl FnOnce(FunctionId, i64) -> Option<(i64, bool)>,
    ) -> Pending {
        let Command::Set {
            key,
            value,
            step,
            no_wait,
        } = &pending.command
        else {
            return pending;
        };
        let delta = match value.to_ascii_lowercase().as_str() {
            "up" => *step,
            "down" => step.saturating_neg(),
            _ => return pending,
        };
        let found = self
            .feed
            .borrow()
            .profile
            .as_deref()
            .and_then(|profile| profile.control_by_key(key))
            .filter(|control| control.kind == ControlKind::Level)
            .and_then(|control| Some((control.id, control.range?)));
        let Some((id, (lo, hi))) = found else {
            return pending;
        };
        let Some(reading) = self.steps_from(id, delta) else {
            return pending;
        };
        let to = roles::next_step(last(id, reading), reading, delta, (lo, hi));
        let command = Command::Set {
            key: key.clone(),
            value: to.to_string(),
            step: *step,
            no_wait: *no_wait,
        };
        let relative = Some(Relative {
            delta,
            to,
            range: (lo, hi),
            known: self.turned,
        });
        Pending {
            command,
            relative,
            ..pending
        }
    }

    /// `pending` as it goes out: a relative step worked out again from the reading now and the
    /// step last handed to the actor, by the rule [`Task::resolved`] uses ([`roles::next_step`]),
    /// so a knob turned while it waited is stepped from, not undone, and a step asked for that
    /// never went out is not stepped from. The step sent is never louder than the step it was
    /// worked out to when it arrived, whichever its sign, which is what holds a chain of quick
    /// steps where it stalls and a lowering on its way where it is. One whose link was lost while
    /// it waited has no reading left to be worked out from: it goes as the relative step it was
    /// asked as, which the actor steps from what the device says on the new link, or refuses. One
    /// that came with no reading to go from and has one now goes from the lower of that reading and
    /// the step last handed to the actor.
    fn refreshed(&mut self, id: FunctionId, pending: Pending) -> Pending {
        let pending = self.rejudged(id, pending);
        let pending = self.held_down(id, pending);
        let Some(Relative {
            delta,
            to,
            range: (lo, hi),
            ..
        }) = pending.relative
        else {
            let sent = self.fresh_sent(id);
            return self.worked_out(pending, |_, reading| sent.filter(|(raw, _)| *raw < reading));
        };
        let Some(reading) = self.steps_from(id, delta) else {
            self.asked.retain(|_, on| on.of != pending.at);
            return as_asked(pending, delta);
        };
        let last = self.fresh_sent(id);
        let step = roles::next_step(last, reading, delta, (lo, hi)).min(to);
        if step == to {
            return pending;
        }
        self.written_as(id, pending, step)
    }

    /// `pending`, a glide's immediate step that lands at once, judged again from the readings as
    /// it goes out, by the rule [`Task::glide`] judged it by on arrival: the step sent is never
    /// louder than the step the glide was judged to, nor than the step the rule lets the volume
    /// take from where it reads now, so a glide that waited behind a write while the knob was
    /// turned down is not sent as the lowering it looked like. A step the rule lets land only at
    /// the level the volume is at is sent as that level, and answers the glide as a write that
    /// landed. A press whose link was lost while it waited goes as the relative step it is, for the
    /// actor to step from what the device says on the new link, or to refuse; one that raised goes as
    /// no step at all, since nothing has judged how loud it would land. Presses on a lowering that
    /// waited with them go from the level now where that is lower, and where the device has not said
    /// where that is, the ones up are none.
    fn rejudged(&mut self, id: FunctionId, pending: Pending) -> Pending {
        let Some(Meant {
            raw,
            basis,
            by,
            sum,
            ..
        }) = pending.glide
        else {
            return pending;
        };
        let everyone = sum.is_some_and(|sum| sum.everyone);
        // A front end's presses go on from where the volume is by now, also where that is higher.
        let alone = everyone && sum.is_some_and(|sum| sum.alone() && sum.climb.is_none());
        let lowered = sum.filter(|sum| sum.lowers);
        let lowered = lowered.and_then(|sum| Some((sum.level?, sum.presses)));
        let basis = basis.filter(|_| lowered.is_none());
        let sum = sum.filter(|sum| sum.level.is_none());
        let (Some(control), Some(asked)) =
            (self.control_at(id), self.asked_of(id, &pending.command))
        else {
            return pending;
        };
        let Some(range) = control.range else {
            return pending;
        };
        let reading = self.reading(id);
        if let (Some(by), None) = (by, reading) {
            self.asked.retain(|_, on| on.of != pending.at);
            let down = sum.map_or(by.min(0), |sum| -sum.presses.unread());
            return as_asked(pending, down);
        }
        // The step last asked of the level may be this press's own, so it goes from the reading and
        // the step last sent alone.
        let stands = self.stands(id);
        let level = if everyone {
            stands.lands
        } else {
            stands.lowest
        };
        let raw = match (lowered, sum.zip(level)) {
            (Some((first, presses)), _) => match level {
                Some(level) => presses.from(first.min(level), None).min(raw),
                None => presses.from(first, None).min(first),
            },
            (None, Some((sum, level))) if alone => sum.presses.from(level, None),
            (None, Some((sum, level))) => sum.presses.from(level, sum.climb).min(raw),
            (None, None) => pressed(&control, raw, by, level),
        };
        let situation = Situation {
            reading,
            kept: self.feed.borrow().kept_reading(id),
            base: match everyone {
                true => level.min(reading),
                false => stands.base,
            },
            floor_db: None,
            asked_db: None,
        };
        let limit = match safety::judge(&control, &situation, raw, &Rules::writer()).motion {
            Motion::Now(step) => step,
            Motion::Glide {
                first: Some(step), ..
            } => step,
            Motion::Glide { first: None, .. } => {
                situation
                    .base
                    .map_or(safety::safe_step(range), |base| match alone {
                        true => base,
                        false => base.min(asked),
                    })
            }
            Motion::Nothing => safety::safe_step(range),
        };
        // A step asked for later is worked out from this one, and is no limit to it.
        let limit = match (basis, level) {
            (Some(Basis::Lowering), Some(level)) => limit.min(level),
            _ if lowered.is_some() => limit.min(raw),
            _ => limit,
        };
        let step = if alone { limit } else { asked.min(limit) };
        let mut pending = pending;
        if lowered.is_some()
            && let Some(glide) = &mut pending.glide
        {
            // Steps up from the level now, or no more than the lowering.
            glide.by = level.map(|level| step - level).filter(|by| *by > 0);
            glide.basis = glide.by.is_none().then_some(Basis::Lowering);
        }
        if let Some((sum, level)) = sum.zip(level)
            && let Some(glide) = &mut pending.glide
        {
            // How far they go themselves, for the actor to count again from a lower level: one that
            // another hand has set, which ends the climb.
            glide.by = Some(sum.presses.moves(level, sum.climb));
        }
        if step == asked {
            return pending;
        }
        self.written_as(id, pending, step)
    }

    /// `pending`, a write of function `id` to a step, to `step` in its place: the function is heading there
    /// then, while nothing newer was asked of it.
    fn written_as(&mut self, id: FunctionId, mut pending: Pending, step: i64) -> Pending {
        if let Some(on) = self.asked.get_mut(&id).filter(|on| on.of == pending.at) {
            on.raw = step;
        }
        if let Command::Set { value, .. } = &mut pending.command {
            *value = step.to_string();
        }
        pending
    }

    /// The write `of` asks function `id` for the step `raw`: the last one, until another does.
    fn asks(&mut self, id: FunctionId, of: Turn, raw: i64, chain: bool) {
        let at = Instant::now();
        self.asked.insert(id, LastAsked { raw, at, chain, of });
    }

    async fn act(&mut self, actions: Vec<Action<Pending, Pick>>) {
        let mut todo: VecDeque<_> = actions.into();
        while let Some(action) = todo.pop_front() {
            let action = match self.goes_before(&action, &todo) {
                Some(at) => {
                    todo.push_front(action);
                    todo.remove(at + 1).expect("a write in the line")
                }
                None => action,
            };
            if let Action::Send(id, pending) = &action
                && self.knob_turned(*id, pending)
            {
                self.climb_strays();
            }
            let action = match action {
                Action::Send(id, pending) => {
                    let joined = self.joined(id, pending);
                    let joined = joined.map(|on| self.held_to_owed(id, on));
                    let joined = joined.map(|on| self.held_behind(id, on));
                    let Some(pending) = joined.and_then(|on| self.raise_over(id, on)) else {
                        for released in self.slots.answered(id).into_iter().rev() {
                            todo.push_front(released);
                        }
                        continue;
                    };
                    let again = self.take_lowerings(id, &pending);
                    let again = again.or_else(|| self.presses_again(id, &pending));
                    if let Some((key, sum)) = again {
                        let (Answer::First(Start { glided, .. }) | Answer::Landed(glided)) =
                            pending.answer
                        else {
                            continue;
                        };
                        for released in self.slots.answered(id).into_iter().rev() {
                            todo.push_front(released);
                        }
                        let ends = sum.comes_to();
                        // Nothing is owed below what was asked for after it.
                        self.owed
                            .take_if(|on| on.below.most().is_some_and(|most| most < ends));
                        let asked = (ends, Asked::Presses(sum));
                        let glide = self.glide(pending.origin, key, asked, Mode::Latest, glided);
                        Box::pin(glide).await;
                        continue;
                    }
                    let pending = self.first_again(id, pending);
                    Action::Send(id, self.still_lowers(id, pending))
                }
                action => action,
            };
            match action {
                Action::Send(id, pending)
                    if self.outlived(&pending) || self.strayed(id, &pending) =>
                {
                    self.settle_asked(
                        id,
                        self.asked_of(id, &pending.command),
                        &Response::error(CODE_LINK, "the climb ended".to_string()),
                    );
                    let ended = match self.current(id) {
                        Some(response) => Outcome::Done(response),
                        None => Outcome::Cancelled("the climb ended"),
                    };
                    pending.answer.send(ended);
                    if self.lowering == Some(id) {
                        self.lowering = None;
                    }
                    for released in self.slots.answered(id).into_iter().rev() {
                        todo.push_front(released);
                    }
                }
                Action::Send(id, pending)
                    if self.held_back(id) && self.lets_through(id, &pending.command)
                        || self.mutes(id, &pending.command) && self.off() && self.holds_on() =>
                {
                    for released in self.hold(id, pending).into_iter().rev() {
                        todo.push_front(released);
                    }
                }
                Action::Send(id, pending) => {
                    if self.powers(id) {
                        self.drop_passed();
                    }
                    for released in self.outdate(id, &pending.command) {
                        todo.push_back(released);
                    }
                    let pending = self.refreshed(id, pending);
                    let pending = self.held_low(id, pending);
                    self.send(Some(id), pending).await;
                }
                Action::Supersede(pending) => {
                    log::debug(&format!(
                        "{}: a {} write superseded by a newer one",
                        self.name(),
                        pending.origin.word()
                    ));
                    pending.answer.send(Outcome::Superseded);
                }
                Action::Start(pick) => self.start(pick),
                Action::Replace(pick) => {
                    log::debug(&format!(
                        "{}: a {} recall of {} replaced by a later one",
                        self.name(),
                        pick.origin.word(),
                        pick.recipe.name()
                    ));
                    let _ = pick.done.send(Outcome::Superseded);
                }
            }
        }
    }

    /// Whether `pending` is a climb's step, or a glide's first step, from a climb that has ended
    /// since: it is not sent, so a step that waited cannot override a write or a knob turn that
    /// ended its climb.
    fn outlived(&self, pending: &Pending) -> bool {
        match &pending.answer {
            Answer::Step { epoch, .. } | Answer::First(Start { epoch, .. }) => *epoch != self.epoch,
            _ => false,
        }
    }

    /// What the gestures `pending` come to from where the volume `id` is now, and the volume's key, where
    /// they are to be asked for anew: another hand has moved the volume, and that has ended the climb
    /// `pending` was to start, or presses that needed no climb need one from there. It takes back no press.
    /// `None` while anything newer waits.
    fn presses_again(&self, id: FunctionId, pending: &Pending) -> Option<(String, Sum)> {
        let control = self.control_at(id)?;
        let range = control.range?;
        let start = match &pending.answer {
            Answer::First(start) => Some(start),
            _ => None,
        };
        // Of a front end that says a level and nothing else.
        let level = start.map(|start| Sum {
            everyone: false,
            ..Sum::at(range, start.target, Some(pending.at))
        });
        let sum = any_sum(pending).or(level)?;
        let newer = self.climbing_id() == Some(id) || self.slots.waiting_for(id).next().is_some();
        if newer {
            return None;
        }
        self.volume_heard(id)?;
        let Stands { reads, lands, .. } = self.stands(id);
        let lands = lands?;
        let now = self.known_now(id, sum);
        // The hand's level counts here where it may be from before the last write.
        let hand = self.sent.get(&id).filter(|on| on.strange);
        let raises = Some(now.comes_to()) >= hand.and(reads).max(Some(lands));
        let moved = match &pending.answer {
            Answer::First(start) if start.epoch == self.epoch => false,
            // Called off, as by a mute or a power-off, or of a front end that says levels alone.
            Answer::First(start)
                if raises
                    && (start.epoch.called_off != self.epoch.called_off || start.sum.is_none()) =>
            {
                false
            }
            // One below the level now is written as it is ([`Task::still_lowers`]).
            Answer::First(_) if sum.ends_below(lands) => false,
            // Asked for after that hand: all of it is ([`Task::raise_over`]).
            Answer::First(_) if now.level.or(now.climb).is_some() => {
                return Some((control.key, now));
            }
            Answer::First(_) => sum.presses != Presses::none(range),
            _ => {
                let ends = sum.presses.from(lands, None);
                let alone = sum.alone() && sum.everyone;
                alone && lands > sum.from && ends > safety::safe_step(range).max(lands)
            }
        };
        moved.then(|| (control.key, sum.after(lands)))
    }

    /// `pending`, a first step of presses that waited, counted again from where the level is as it
    /// goes out: with less to climb to its target is lower, and with nothing left to climb the level
    /// they come to is written.
    fn first_again(&mut self, id: FunctionId, mut pending: Pending) -> Pending {
        let Answer::First(start) = &mut pending.answer else {
            return pending;
        };
        let Some(sum) = start.sum.filter(|sum| sum.level.is_none()) else {
            return pending;
        };
        let Stands { lands, lowest, .. } = self.stands(id);
        let level = if sum.everyone { lands } else { lowest };
        let Some((control, level)) = self.control_at(id).zip(level) else {
            return pending;
        };
        let target = sum.presses.from(level, sum.climb);
        if start.epoch != self.epoch || target >= start.target {
            return pending;
        }
        if target > control.range.map_or(level, safety::safe_step).max(level) {
            start.target = target;
            if let Some(starting) = &mut self.starting {
                starting.target = target;
            }
            return pending;
        }
        self.end_climb("presses that have nothing left to climb");
        self.askers.insert(id, (pending.origin, None));
        let meant = Meant {
            raw: target,
            basis: None,
            by: Some(sum.presses.moves(level, sum.climb)),
            known: self.turned,
            drag: None,
            sum: Some(sum),
        };
        self.without_climb(id, pending, meant)
    }

    /// `pending`, a write of the volume `id`, as one of the level `meant` alone, with no climb after it.
    fn without_climb(&mut self, id: FunctionId, pending: Pending, meant: Meant) -> Pending {
        let mut pending = self.written_as(id, pending, meant.raw);
        if let Answer::First(start) = pending.answer {
            self.stepped.remove(&id);
            pending.answer = Answer::Landed(start.glided);
            pending.glide = Some(meant);
        } else if let Some(glide) = &mut pending.glide {
            *glide = meant;
        }
        pending
    }

    /// `pending`, or the level its glide asked for in place of a first step whose climb has ended
    /// ([`Task::outlived`]), where that is below the volume and nothing newer was asked of it: what
    /// ends a climb takes back no lowering.
    fn still_lowers(&mut self, id: FunctionId, pending: Pending) -> Pending {
        let Answer::First(start) = &pending.answer else {
            return pending;
        };
        let newest = self.stepped.get(&id) == Some(&start.epoch);
        let climbs = start.epoch == self.epoch || self.climbing_id() == Some(id);
        if climbs || !newest || self.stands(id).lands <= Some(start.target) {
            return pending;
        }
        // Asked for as such now: the step it had in its place is no level to judge it from.
        let meant = Meant {
            raw: start.target,
            basis: Some(Basis::Lowering),
            by: None,
            known: self.turned,
            drag: start.drag,
            sum: sum_of(&pending),
        };
        self.without_climb(id, pending, meant)
    }

    /// Whether `pending`, written to `id`, was worked out from a level that no longer holds
    /// ([`Task::strays`]).
    fn strayed(&self, id: FunctionId, pending: &Pending) -> bool {
        pending.from.as_ref().is_some_and(|named| {
            self.asked_of(id, &pending.command)
                .is_some_and(|raw| self.strays(id, raw, named.from))
        })
    }

    /// Function `id`'s reading as the actor would answer a write of it.
    fn current(&self, id: FunctionId) -> Option<Response> {
        let feed = self.feed.borrow();
        let status = feed.readings.iter().find(|m| m.id == id)?;
        let reading = describe(feed.profile.as_deref()?, status);
        let mut shown = ValueObject::from_reading(&reading, status);
        shown.heard_at_ms = feed.heard_at.get(&id).copied();
        shown.kept = feed.kept.contains(&id);
        shown.on_way = feed.on_way(id);
        Some(Response::Value(shown))
    }

    /// What the step `pending` of the level `id` was worked out from, for the actor to look at once
    /// more as it writes it ([`Command::Step`]), which may be behind another control's write: a
    /// step up of a climb, the writer's own or a front end's ([`Writer::set_from`]), a lowering, a
    /// volume asked for as such at or below the one shown, or a press. `None` for a raise to a
    /// level asked for as such that lands at once, which goes out as asked, and for a step over a
    /// level never read on this link.
    fn basis(&self, id: FunctionId, pending: &Pending) -> Option<Basis> {
        let climb = |from| Some(Basis::Climb { from });
        match &pending.answer {
            Answer::Step { before, .. } => return climb(*before),
            Answer::First(Start { epoch, .. }) if *epoch == self.epoch => {
                self.reading(id)?;
                let shows = *self.starting.as_ref()?.shows.iter().min()?;
                return climb(self.found_by_now(id, shows));
            }
            _ => {}
        }
        let step = self.asked_of(id, &pending.command)?;
        if let Some(named) = &pending.from {
            return match step > named.from {
                true => climb(named.from),
                false if named.waited => Some(Basis::Waited),
                false => Some(Basis::Lowering),
            };
        }
        let glide = pending.glide.as_ref();
        // What is left of presses waits for the device's word where they do, with nothing before it.
        let left = glide
            .and_then(|glide| glide.sum)
            .is_some_and(|on| on.left && on.lowers);
        let lowest = self.stands(id).lowest.filter(|on| left && step <= *on);
        if let Some(from) = lowest {
            let by = step - from;
            return Some(Basis::Press { from, by });
        }
        if let Some(basis) = glide.and_then(|glide| glide.basis) {
            return match basis {
                Basis::Climb { from } => climb(self.found_by_now(id, from)),
                basis => Some(basis),
            };
        }
        if pending.lowers {
            return Some(Basis::Lowering);
        }
        if self.asks_no_more(id, pending) {
            return Some(Basis::Asked);
        }
        let by = pending.by()?;
        let from = self.stands(id).lowest?;
        Some(Basis::Press { from, by })
    }

    /// The lowest the level `id` may read as a raise worked out from `from` at least goes out: higher
    /// where the writes the raise waited for are confirmed by now. A lower one after that is another
    /// hand's.
    fn found_by_now(&self, id: FunctionId, from: i64) -> i64 {
        // On its way up it still reads less.
        let reads = self.feed.borrow().current(id);
        let found = reads.into_iter().chain(self.stands(id).lowest).min();
        found.map_or(from, |found| found.max(from))
    }

    /// The write of the volume `id` for gestures that the session did not write, since the device had
    /// said more by then than what it was worked out from: worked out again from that, in its place in
    /// the line, it goes to the actor ahead of every other write.
    async fn work_out_again(&mut self, id: FunctionId, answer: Answer, again: Again) {
        // What was said since is heard anew without it.
        (self.word, self.turned) = again.heard;
        match again.before {
            Some(before) => self.sent.insert(id, before),
            None => self.sent.remove(&id),
        };
        self.owed_refused();
        if let Answer::First(Start { epoch, .. }) = &answer
            && self.fresh_asked(id) == self.asked_of(id, &again.command)
        {
            // It was not sent, so it is no place to start from.
            self.stepped.insert(id, *epoch);
        }
        self.feed_changed();
        self.note_turned_back(id);
        let pending = Pending {
            at: again.at,
            glide: again.glide,
            from: again.from,
            ..Pending::new(again.origin, again.command, answer)
        };
        let pending = self.held_to(id, pending, again.most.load(Ordering::Relaxed));
        let actions = match self.raise_over(id, pending) {
            Some(pending) => vec![Action::Send(id, pending)],
            None => self.slots.answered(id),
        };
        self.first = Some(again.first);
        self.act(actions).await;
        self.first = None;
    }

    /// Hand `pending` to the actor, in the order of these calls, and wait for the answer on
    /// [`Task::replies`]: the actor's, or why there is none.
    async fn send(&mut self, id: Option<FunctionId>, pending: Pending) {
        let basis = id.and_then(|id| self.basis(id, &pending));
        let mut lowers = id
            .filter(|_| matches!(basis, Some(Basis::Lowering | Basis::Asked)))
            .and_then(|id| self.lowers(id, &pending));
        if let Some(volume) = id.filter(|id| self.is_volume(*id)) {
            self.lowering = turns_down(basis).then_some(volume);
        }
        let as_asked = basis.is_none() && id.is_some_and(|id| self.names_step(id, &pending));
        if as_asked && let Some(before) = self.waiting.take_if(|on| Some(on.id) == id) {
            // A level that goes out as asked is newer than the one that waits.
            self.give_way(before);
        }
        let (relative, drag) = (pending.relative.is_some(), pending.drag());
        let sum = sum_of(&pending);
        let raise = id.filter(|id| self.is_volume(*id));
        let raises = raise.is_some_and(|id| self.raise_of(id, &pending).is_some());
        let most = Arc::new(AtomicI64::new(i64::MAX));
        if raise.is_some() {
            self.most = raises.then(|| Arc::clone(&most));
        }
        let climbs = matches!(pending.answer, Answer::First(_));
        let as_lowering = matches!(basis, Some(Basis::Lowering));
        let Pending {
            origin,
            at,
            command,
            answer,
            glide,
            switch,
            from,
            ..
        } = pending;
        if let Some(id) = id {
            self.note_recall(id);
            self.note_gain(id, &command);
            if self.powers(id) && self.lets_through(id, &command) {
                let heard = self.feed.borrow().heard_at.get(&id).copied();
                self.switched_on = Some((id, heard));
            }
        }
        let no_wait = matches!(
            &command,
            Command::Set { no_wait: true, .. } | Command::Raw { no_wait: true, .. }
        );
        // A device that takes its time is not waited for with the next write in line behind this.
        let watched = !no_wait && id.is_some_and(|id| self.takes_time(id));
        let command = match watched {
            true => without_waiting(command),
            false => command,
        };
        let (waits, no_wait) = (!no_wait, no_wait || watched);
        if let (Some(id), true) = (id, no_wait)
            && !self.says_nothing(id, &command)
        {
            let heard = self.feed.borrow().heard_at.get(&id).copied();
            // A write sent while an earlier one's echo is still awaited cannot tell the first echo
            // from the second, as a band's `repeated` cannot: the control stays unheard for the
            // whole echo wait.
            let repeated = self.unheard(id, heard);
            self.unheard.insert(id, (heard, Instant::now(), repeated));
        }
        let echo = id.and_then(|id| {
            let repeated = self.outstanding(id)?;
            Some(Echo {
                was: self.feed.borrow().heard_at.get(&id).copied(),
                no_wait,
                repeated,
            })
        });
        let device = self.name();
        let asked = id.and_then(|id| self.asked_of(id, &command));
        let mut sent_before = None;
        if let Some((id, raw)) = id.zip(asked) {
            // What reads by now is no doing of this step, and a step held to the level read is no
            // step of the drag's.
            self.note_heard();
            let on = |on: &&mut Dragged| Some(on.number) == drag && on.id == id;
            if let Some(drag) = self.drags.iter_mut().find(on)
                && drag.read != Some(raw)
            {
                drag.wrote(raw);
            }
            // An earlier write of the same step may have settled it as it was answered.
            if self.asked.get(&id).is_none_or(|on| on.of == at) {
                self.asks(id, at, raw, relative);
            }
            let before = self.sent.get(&id);
            let link = self.feed.borrow().links;
            let mut handed = Handed::after(before, raw, relative, link);
            handed.stamp = self.feed.borrow().words.get(&id).copied();
            handed.was = self.reading(id);
            match handed.was {
                Some(was) => self.stood.insert(id, was),
                None => self.stood.remove(&id),
            };
            handed.recounted = self.feed.borrow().recounted.get(&id).copied();
            sent_before = self.sent.insert(id, handed);
            if let Some(lowers) = &mut lowers {
                lowers.sent_before.clone_from(&sent_before);
            }
            self.owed_sent((id, raw), sum.is_some() && !climbs, as_lowering, at);
            // A glide's first step or a climb's step handed to the actor goes to the device
            // whatever the epoch does: it is where its function is heading again.
            let stepped = match &answer {
                Answer::First(Start { epoch, .. }) | Answer::Step { epoch, .. } => Some(*epoch),
                _ => None,
            };
            if stepped.is_some()
                && self.stepped.get(&id).copied() == stepped
                && self.fresh_asked(id) == Some(raw)
            {
                self.stepped.remove(&id);
            }
        }
        let look = Look {
            basis,
            word: self
                .word
                .filter(|_| asked.is_some() && (raises || sum.is_some())),
            counts: climbs || sum.is_some_and(|sum| sum.counts()),
        };
        let mut again = None;
        let command = match command {
            Command::Set {
                key,
                value,
                step,
                no_wait,
            } if basis.is_some() || look.word.is_some() => {
                let (first, comes) = oneshot::channel();
                again = look.word.map(|_| Again {
                    origin,
                    at,
                    command: Command::Set {
                        key: key.clone(),
                        value: value.clone(),
                        step,
                        no_wait: !waits,
                    },
                    glide,
                    from,
                    before: sent_before,
                    heard: (self.word, self.turned),
                    first,
                    most: Arc::clone(&most),
                });
                Command::Step {
                    key,
                    value,
                    no_wait,
                    look,
                    most,
                    again: again.is_some().then_some(comes),
                }
            }
            command => command,
        };
        let (landed, landing) = oneshot::channel();
        let (command, landing) = match watched {
            true => {
                let command = Box::new(command);
                (Command::Watched { command, landed }, Some(landing))
            }
            false => (command, None),
        };
        let (reply, answered) = oneshot::channel();
        let first = self.first.take_if(|_| again.is_some());
        let failed = match first {
            Some(first) => first
                .send((command, reply))
                .err()
                .map(|_| not_running(&device)),
            None => {
                let handed = self.commands.send((command, reply));
                match tokio::time::timeout(WRITE_DEADLINE, handed).await {
                    Ok(Ok(())) => None,
                    Ok(Err(_)) => Some(not_running(&device)),
                    Err(_) => Some(not_taken(&device)),
                }
            }
        };
        self.replies.push(Box::pin(async move {
            let response = match failed {
                Some(failed) => failed,
                None => wait(&device, answered).await,
            };
            (
                id, asked, answer, response, switch, echo, lowers, landing, again,
            )
        }));
    }

    /// Whether the device takes a write of the control `id` in its own time
    /// ([`Profile::takes_time`]).
    fn takes_time(&self, id: FunctionId) -> bool {
        let feed = self.feed.borrow();
        feed.profile.as_deref().is_some_and(|on| on.takes_time(id))
    }

    /// Whether `command` writes function `id` the value it holds on a device that says nothing to
    /// that, so that there is no echo to come.
    fn says_nothing(&self, id: FunctionId, command: &Command) -> bool {
        let feed = self.feed.borrow();
        let Some(profile) = feed.profile.as_deref() else {
            return false;
        };
        let last = feed.heard_at.get(&id).copied();
        let settled = feed.heads_to(id).is_none() && !self.unheard(id, last);
        let holds = |(control, value): (&Control, Value)| {
            let step = match control.kind {
                ControlKind::Toggle => Some(i64::from(control.reads_true(&value))),
                _ => value.as_i64(),
            };
            step.is_some() && feed.current_step(id) == step
        };
        !profile.pace.echoes_unchanged && settled && written(profile, command).is_some_and(holds)
    }

    /// Whether `id` is the volume.
    fn is_volume(&self, id: FunctionId) -> bool {
        self.control_at(id).as_ref().is_some_and(roles::is_volume)
    }

    /// The volume's reading as it is shown, kept from before the link or not, when `id` is the
    /// volume.
    fn shown_volume(&self, id: FunctionId) -> Option<i64> {
        self.control_at(id).filter(roles::is_volume)?;
        let feed = self.feed.borrow();
        let shown = feed.readings.iter().find(|m| m.id == id)?;
        shown.value.as_i64()
    }

    /// Whether `pending` names a step of the level `id`, and is no press.
    fn names_step(&self, id: FunctionId, pending: &Pending) -> bool {
        self.asked_of(id, &pending.command).is_some()
    }

    /// Whether `pending` asks for the volume `id` as such, at or below the one shown.
    fn asks_no_more(&self, id: FunctionId, pending: &Pending) -> bool {
        let set = matches!(pending.command, Command::Set { .. });
        let as_such =
            set && pending.relative.is_none() && pending.glide.is_none() && pending.from.is_none();
        let step = self.asked_of(id, &pending.command).filter(|_| as_such);
        step.is_some_and(|step| self.shown_volume(id).is_some_and(|shown| step <= shown))
    }

    /// The deepest step of the level `id` that waits in the line and is not one of the drag `drag`:
    /// another hand's, which a front end that names the level it goes from has not seen.
    fn others_in_line(&self, id: FunctionId, drag: Option<u64>) -> Option<i64> {
        let deepest = |waiting: &Pending| {
            let named = waiting.from.as_ref();
            match drag.is_some() && named.is_some_and(|named| named.drag == drag) {
                true => named?.others,
                false => self.asked_of(id, &waiting.command),
            }
        };
        self.slots.waiting_for(id).filter_map(deepest).min()
    }

    /// What the lowering `pending` of the level `id` asks for.
    fn lowers(&self, id: FunctionId, pending: &Pending) -> Option<Lowers> {
        let Command::Set { key, no_wait, .. } = &pending.command else {
            return None;
        };
        let (named, glide) = (pending.from.as_ref(), pending.glide.as_ref());
        let raw = named
            .map(|named| named.raw)
            .or_else(|| glide.map(|glide| glide.raw))
            .or_else(|| self.asked_of(id, &pending.command))?;
        let mut below = Below::none(self.control_at(id)?.range?);
        // Presses on a lowering that waited with them go from it.
        let sum = glide.and_then(|glide| glide.sum);
        let presses = sum.and_then(|sum| Some((sum.level?, sum.presses)));
        below.at_most(presses.map_or(raw, |(level, _)| level));
        if let Some((_, presses)) = presses {
            below.then_presses(presses);
        }
        Some(Lowers {
            origin: pending.origin,
            key: key.clone(),
            raw: below.most().unwrap_or(raw),
            below,
            drag: named.and_then(|named| named.drag).or_else(|| glide?.drag),
            named: named.is_some(),
            others: named.and_then(|named| named.others),
            no_wait: *no_wait,
            early: pending.early,
            link: self.feed.borrow().links,
            sent_before: None,
        })
    }

    /// Take the actor's answer to a write of function `id` that was the lowering `lowers`. Where
    /// the device has to say its level first, the lowering waits for that, in place of the one that
    /// waited ([`Lowers::replaces`]) and no longer than that one had left: a front end that sends
    /// the steps of a drag, or asks for it ([`Options::early`]), is told so at once, any other once
    /// it is over. Where it was answered otherwise, it takes the place of the one that waits.
    /// `answer` comes back while its front end is still to be told.
    fn level_awaited(
        &mut self,
        id: Option<FunctionId>,
        answer: Answer,
        response: &Response,
        lowers: Option<Lowers>,
    ) -> Option<Answer> {
        let (Some(id), Some(mut lowers)) = (id, lowers) else {
            return Some(answer);
        };
        self.note_heard();
        let mut before = self.waiting.take();
        if !unheard(response) {
            match before {
                Some(before) if lowers.replaces(&before.lowers) => self.give_way(before),
                before => self.waiting = before,
            }
            return Some(answer);
        }
        // It was not sent, so what went out before it is still the last step on its way.
        match lowers.sent_before.take() {
            Some(before) => self.sent.insert(id, before),
            None => self.sent.remove(&id),
        };
        let mut until = Instant::now() + LEVEL_WAIT;
        if let Some(before) = before.take_if(|before| before.lowers.link != lowers.link) {
            before.answer(not_connected());
        }
        if let Some(before) = before {
            if lowers.named {
                let waited = match lowers.replaces(&before.lowers) {
                    true => before.lowers.others,
                    false => Some(before.lowers.raw),
                };
                lowers.others = lowers.others.into_iter().chain(waited).min();
            }
            until = before.until;
            self.give_way(before);
        }
        if let Some(most) = lowers.others {
            lowers.hold(most);
        }
        log::debug(&format!(
            "{}: a lowering waits for the device to say where the volume stands",
            self.name()
        ));
        let answer = match lowers.drag.is_some() || lowers.early {
            true => {
                answer.waits(lowers.raw);
                None
            }
            false => Some(answer),
        };
        self.waiting = Some(Waiting {
            id,
            lowers,
            answer,
            until,
            offs: None,
        });
        self.note_silence();
        None
    }

    /// A newer write took the place of the lowering `before`, which waited.
    fn give_way(&self, before: Waiting) {
        log::debug(&format!(
            "{}: a {} lowering that waited gives way to a newer write",
            self.name(),
            before.lowers.origin.word()
        ));
        if let Some(answer) = before.answer {
            answer.send(Outcome::Superseded);
        }
    }

    /// Whether presses on the level `id` are added to the lowering of it that waits for the device to
    /// say where the volume stands: one does, and nothing newer of the level is in the line.
    fn joins_waiting(&self, id: FunctionId) -> bool {
        self.waiting.as_ref().is_some_and(|on| on.id == id)
            && !self.slots.pending(id)
            && !self.slots.holds(id)
    }

    /// The presses that `pending`, a write of the level `id`, is: a relative step, one of the page, or
    /// those of a button. `None` for anything that names a level.
    fn presses_of(&self, id: FunctionId, pending: &Pending) -> Option<Presses> {
        let range = self.control_at(id)?.range?;
        if let Some(relative) = &pending.relative {
            return Some(Presses::of(range, relative.delta, range.1));
        }
        let sum = match &pending.answer {
            Answer::First(start) => start.sum,
            _ => pending.glide.as_ref().and_then(|glide| glide.sum),
        };
        if let Some(sum) = sum {
            return sum.level.is_none().then_some(sum.presses);
        }
        let glide = pending.glide.as_ref()?;
        let by = glide.by.filter(|by| *by != 0)?;
        let top = if by > 0 { glide.raw } else { range.1 };
        Some(Presses::of(range, by, top))
    }

    /// `pending`, a write of the level `id` about to go out, or nothing where it is presses and a
    /// lowering waits for the device to say where the volume stands: they join that one.
    fn joined(&mut self, id: FunctionId, pending: Pending) -> Option<Pending> {
        let waits = self.waiting.as_ref().is_some_and(|on| on.id == id);
        if !waits || self.outlived(&pending) {
            return Some(pending);
        }
        let Some(presses) = self.presses_of(id, &pending) else {
            return Some(pending);
        };
        let asked = self.asked_of(id, &pending.command);
        self.asked
            .retain(|on, last| *on != id || Some(last.raw) != asked);
        let no_wait = matches!(&pending.command, Command::Set { no_wait: true, .. });
        let answer = match pending.early {
            true => {
                pending.answer.waits(0);
                unread()
            }
            false => pending.answer,
        };
        self.join(pending.origin, presses, answer, no_wait);
        None
    }

    /// Add `presses` of `origin`'s to the lowering that waits: they go from where that one leaves the
    /// volume, once the device has said where it stands, and `answer` is told how both end, by its
    /// echo unless it wants none (`no_wait`). Who asked for the lowering is told that a newer write
    /// took its place. A press up is refused, since nothing says yet how loud it would land.
    fn join(&mut self, origin: Origin, presses: Presses, answer: Answer, no_wait: bool) {
        let Some(waiting) = &mut self.waiting else {
            return;
        };
        if !waiting.lowers.then(presses) {
            answer.send(Outcome::Done(no_reading(&waiting.lowers.key)));
            return;
        }
        waiting.lowers.origin = origin;
        waiting.lowers.no_wait = no_wait;
        if let Some(before) = waiting.answer.replace(answer) {
            before.send(Outcome::Superseded);
        }
    }

    /// When the lowering that waits is written whatever the device has said: `None` with none that
    /// waits, or while a newer write of the volume is in the line, whose answer comes first.
    fn level_due(&self) -> Option<Instant> {
        let waiting = self.waiting.as_ref()?;
        let newer = self.slots.pending(waiting.id) || self.slots.holds(waiting.id);
        (!newer).then_some(waiting.until)
    }

    /// Carry out the lowering that waits, where it is time to. Once the device has said where the
    /// volume stands, the lower of the two is what the volume is left at: a level above the one
    /// heard writes nothing, and is answered with the reading. But a louder step on its way lands
    /// after what was heard, so the level heard is written then, behind that step. After
    /// [`LEVEL_WAIT`] without a level heard the lowering goes out all the same, as
    /// [`Basis::Waited`], and waits for no echo: the device has said nothing for as long as one is
    /// waited for, and a mute would wait behind it. On a link that is lost it is dropped, whatever
    /// level the device comes back at, and so it is where the device has been switched off since.
    async fn settle_waiting(&mut self) {
        self.note_heard();
        let Some(due) = self.level_due() else {
            return;
        };
        let Some(waiting) = self.waiting.take() else {
            return;
        };
        let heard = self.volume_heard(waiting.id);
        let linked = {
            let feed = self.feed.borrow();
            feed.connected && feed.links == waiting.lowers.link
        };
        if !linked {
            waiting.answer(not_connected());
            return;
        }
        let offs = self.feed.borrow().power_offs;
        if waiting.offs.is_some_and(|before| before != offs) {
            waiting.answer(switched_off());
            return self.drop_all(switched_off()).await;
        }
        if heard.is_none() && Instant::now() < due {
            self.waiting = Some(waiting);
            return;
        }
        let sent = self.fresh_sent(waiting.id).map(|(step, _)| step);
        let louder = heard.is_some_and(|heard| sent.is_some_and(|sent| sent > heard));
        let ends = heard.map(|heard| waiting.lowers.below.from(heard));
        if heard.is_some_and(|heard| ends == Some(heard))
            && !louder
            && let Some(reading) = self.current(waiting.id)
        {
            log::debug(&format!(
                "{}: not written: the volume stands no higher than the level asked for",
                self.name()
            ));
            waiting.answer(reading);
            return;
        }
        let Waiting {
            id: waiting_id,
            lowers,
            answer,
            ..
        } = waiting;
        let raw = ends.unwrap_or(lowers.raw);
        // Nobody reads the answer of one whose front end was told that it waits.
        let answer = answer.unwrap_or_else(unread);
        let answer = match heard {
            None if !lowers.no_wait => Answer::Unheard(Box::new(answer)),
            _ => answer,
        };
        let pending = Pending {
            from: Some(Named {
                from: heard.unwrap_or(raw),
                raw,
                drag: lowers.drag,
                others: lowers.others,
                waited: heard.is_none(),
            }),
            ..Pending::new(
                lowers.origin,
                Command::Set {
                    key: lowers.key,
                    value: raw.to_string(),
                    step: 1,
                    no_wait: lowers.no_wait || heard.is_none(),
                },
                answer,
            )
        };
        self.lowering = Some(waiting_id);
        self.submit(pending, Mode::Ordered).await;
    }

    /// Whether a lowering of the volume waits, or may have to once the actor answers it.
    fn level_open(&self) -> bool {
        let owed = self.owed.is_some() && self.feed.borrow().connected;
        self.waiting.is_some() || self.lowering.is_some() || owed
    }

    /// Whether a write of function `id` that lets sound through is held behind a lowering. A power-on is
    /// not behind what is owed: that goes out once the device, which is on then, has said its level.
    fn held_back(&self, id: FunctionId) -> bool {
        match self.powers(id) && self.owed.is_some() {
            true => self.lowering.is_some(),
            false => self.level_open(),
        }
    }

    /// Where in `line` the volume is turned down, when `action` is an unmute or a higher gain that
    /// goes out at the same moment: the lower volume goes before it, though asked for after it.
    fn goes_before(
        &self,
        action: &Action<Pending, Pick>,
        line: &VecDeque<Action<Pending, Pick>>,
    ) -> Option<usize> {
        let Action::Send(id, pending) = action else {
            return None;
        };
        if line.is_empty() || self.powers(*id) || !self.lets_through(*id, &pending.command) {
            return None;
        }
        line.iter().position(|next| match next {
            Action::Send(id, next) => self.is_volume(*id) && turns_down(self.basis(*id, next)),
            _ => false,
        })
    }

    /// Whether `command`, a write of function `id`, may let sound through
    /// ([`safety::may_let_sound_through`]).
    fn lets_through(&self, id: FunctionId, command: &Command) -> bool {
        let feed = self.feed.borrow();
        let Some(profile) = feed.profile.as_deref() else {
            return false;
        };
        let Some((control, value)) = written(profile, command) else {
            return false;
        };
        let sent = self.gain_sent.filter(|(gain, ..)| *gain == id);
        let unread = self.unheard(id, feed.heard_at.get(&id).copied());
        let from = match sent.filter(|_| unread) {
            Some((_, step, _)) => Some(step),
            None => feed.current_step(id),
        };
        safety::may_let_sound_through(control, &value, from)
    }

    /// Keep the step `command` sets function `id` to, where that is a gain ([`Task::gain_sent`]).
    fn note_gain(&mut self, id: FunctionId, command: &Command) {
        if let Some(step) = self.gain_of(command) {
            let heard = self.feed.borrow().heard_at.get(&id).copied();
            self.gain_sent = Some((id, step, heard));
        }
    }

    /// The step `command` sets a gain to, where it sets one.
    fn gain_of(&self, command: &Command) -> Option<i64> {
        let feed = self.feed.borrow();
        let (control, value) = written(feed.profile.as_deref()?, command)?;
        value.as_i64().filter(|_| control.output_gain)
    }

    /// Where the writes of function `id` on their way take it, the lowest and the highest step
    /// ([`Writer::on_way`]).
    fn on_way(&self, id: FunctionId) -> Option<(i64, i64)> {
        let heard = self.feed.borrow().heard_at.get(&id).copied();
        let gain = self
            .gain_sent
            .filter(|&(on, _, at)| on == id && at == heard);
        let gain = gain.map(|(_, step, _)| step);
        let sent = self.fresh_sent(id).map(|(raw, _)| raw);
        let lowering = self.waiting.iter().filter(|on| on.id == id);
        let lowering = lowering.map(|on| on.lowers.raw);
        let line = self.slots.waiting_for(id).filter(|on| !self.outlived(on));
        let held = self.behind.iter().filter(|on| on.id == id);
        let asked = line.chain(held.map(|on| &on.pending)).filter_map(|on| {
            let level = self.asked_of(id, &on.command);
            level.or_else(|| self.gain_of(&on.command))
        });
        let steps = asked.chain(sent).chain(gain).chain(lowering);
        steps.fold(None, |on: Option<(i64, i64)>, step| match on {
            Some((low, high)) => Some((low.min(step), high.max(step))),
            None => Some((step, step)),
        })
    }

    /// Hold `pending`, a write of function `id` that lets sound through, behind the lowering asked
    /// for before it: it goes out once that one is written, or is not needed ([`Task::release`]),
    /// so no sound comes at a level above the one asked for. Or hold it, a mute, behind the power-on
    /// asked for before it, since a device in standby may not take it. It stays in flight in the line,
    /// and a newer write of its function that waits there takes its place at once: the answer is what
    /// can go then.
    fn hold(&mut self, id: FunctionId, mut pending: Pending) -> Vec<Action<Pending, Pick>> {
        if self.slots.waiting_for(id).next().is_some() {
            pending.answer.send(Outcome::Superseded);
            return self.slots.answered(id);
        }
        let mutes = self.mutes(id, &pending.command);
        log::debug(&format!(
            "{}: a {} write that {} waits behind a {}",
            self.name(),
            pending.origin.word(),
            if mutes { "mutes" } else { "lets sound through" },
            if mutes { "power-on" } else { "lowering" },
        ));
        if pending.early {
            let waiter = std::mem::replace(&mut pending.answer, unread());
            waiter.waits(0);
        }
        let link = self.feed.borrow().links;
        self.behind.push_back(Behind {
            id,
            pending,
            link,
            silent: None,
            silenced: false,
            mutes,
        });
        self.note_silence();
        Vec::new()
    }

    /// Keep whether the device is muted or off for what is held and has yet to know
    /// ([`Behind::silent`]), and how often it has been off for the lowering that waits
    /// ([`Waiting::offs`]).
    fn note_silence(&mut self) {
        let (known, offs) = {
            let feed = self.feed.borrow();
            let read = !self.silence_unread(&feed);
            let known = (read && !feed.mute_unheard).then(|| silent(&feed));
            (known, read.then_some(feed.power_offs))
        };
        if let Some(waiting) = &mut self.waiting {
            waiting.offs = waiting.offs.or(offs);
        }
        let link = self.feed.borrow().links;
        let made_on = self.owed.as_mut().and_then(|on| on.made_on.as_mut());
        if let Some((_, before)) = made_on.filter(|(on, _)| *on == link) {
            *before = before.or(offs);
        }
        for held in &mut self.behind {
            if let Some(known) = known {
                held.silenced |= known && held.silent == Some(false);
                held.silent = Some(known);
            }
        }
    }

    /// Whether a write to a control that mutes the device or powers it went out without waiting and
    /// has not been read back in `feed`.
    fn silence_unread(&self, feed: &Feed) -> bool {
        let controls = feed.profile.iter().flat_map(|profile| &profile.controls);
        controls
            .filter(|control| control.mutes_output || control.powers_output)
            .any(|control| self.unheard(control.id, feed.heard_at.get(&control.id).copied()))
    }

    /// Drop the writes held behind a lowering that `command`, a newer write of function `id`, takes
    /// the place of: the one of the same function, all of them but a mute where it switches the device
    /// off, and all but a power-on where it mutes it. One that switches it off drops the lowering that
    /// waits as well. The answer is what can go in the line then.
    fn outdate(&mut self, id: FunctionId, command: &Command) -> Vec<Action<Pending, Pick>> {
        if !self.level_open() && self.behind.is_empty() {
            return Vec::new();
        }
        let silences = {
            let feed = self.feed.borrow();
            let profile = feed.profile.as_deref();
            profile.is_some_and(|profile| silences(profile, command))
        };
        let off = silences && self.powers(id);
        if let Some(waiting) = self.waiting.take_if(|_| off) {
            waiting.answer(switched_off());
        }
        if off && self.feed.borrow().connected {
            self.give_up(gestures::words_of(&switched_off()).as_str());
        }
        self.drop_held(|task, held| {
            let lets_through = !held.mutes && (off || silences && !task.powers(held.id));
            held.id == id || lets_through
        })
    }

    /// Whether `command`, a write of function `id`, mutes the device.
    fn mutes(&self, id: FunctionId, command: &Command) -> bool {
        let silences = {
            let feed = self.feed.borrow();
            let profile = feed.profile.as_deref();
            profile.is_some_and(|profile| silences(profile, command))
        };
        silences && !self.powers(id)
    }

    /// Whether the device is off: it said so on this link, and was not asked to switch on since.
    fn off(&self) -> bool {
        let feed = self.feed.borrow();
        let mut controls = feed.profile.iter().flat_map(|profile| &profile.controls);
        controls.any(|control| {
            let heard = feed.heard_at.get(&control.id).copied();
            control.powers_output
                && feed.current_step(control.id) == Some(0)
                && self.switched_on != Some((control.id, heard))
        })
    }

    /// Whether a power-on is held behind a lowering.
    fn holds_on(&self) -> bool {
        self.behind.iter().any(|held| self.powers(held.id))
    }

    /// What `command`, a write of function `id` that changes the controls `changes` as well, has to
    /// do with whether sound comes out.
    fn sound(&self, id: FunctionId, changes: &[FunctionId], command: &Command) -> Sound {
        let feed = self.feed.borrow();
        let Some(profile) = feed.profile.as_deref() else {
            return Sound::Apart;
        };
        let decides = |id: &FunctionId| {
            profile
                .control_by_id(*id)
                .is_some_and(|on| on.mutes_output || on.powers_output || on.output_gain)
        };
        if !changes.iter().chain([&id]).any(decides) {
            drop(feed);
            return match self.may_turn_down(id, command) {
                true => Sound::Lowers,
                false => Sound::Apart,
            };
        }
        let powers = profile.control_by_id(id).is_some_and(|on| on.powers_output);
        match silences(profile, command) {
            true if powers => Sound::SwitchesOff,
            true => Sound::Mutes,
            false if powers && written(profile, command).is_some() => Sound::SwitchesOn,
            false => Sound::Decides,
        }
    }

    /// Whether `command`, not asked of function `id` yet, may turn the volume down: it is no level
    /// at or above the one read, the one last sent, and every one that goes out before it.
    fn may_turn_down(&self, id: FunctionId, command: &Command) -> bool {
        let waits = self.slots.ordered_for(id);
        let waits = waits.filter_map(|on| self.asked_of(id, &on.command)).max();
        let sent = self.fresh_sent(id).map(|(raw, _)| raw);
        let stands = self.reading(id).max(sent).max(waits);
        let asked = self.asked_of(id, command).zip(stands);
        self.is_volume(id) && asked.is_none_or(|(raw, stands)| raw < stands)
    }

    /// A power-off is asked for: drop the volume's writes that wait and are not to go out before it
    /// ([`Slots::keep_lowerings`]), the raises and the levels that a later lowering takes the place of.
    /// One that was a raise as it came turns the volume down now, where that was turned up meanwhile.
    fn drop_raises(&mut self) {
        let Some(id) = self.volume_id() else {
            return;
        };
        let stands = self
            .reading(id)
            .max(self.fresh_sent(id).map(|(raw, _)| raw));
        let lowers = |on: &Pending| self.asked_of(id, &on.command) < stands;
        let waits = self.slots.waiting_for(id);
        let waits: Vec<_> = waits
            .map(|on| (lowers(on), self.names_level(id, on)))
            .collect();
        let dropped = self.slots.keep_lowerings(id, &waits);
        self.answer_off(id, dropped);
    }

    /// Whether `pending`, a write of the level `id` that waits, is written as the level it asks for
    /// whatever goes out before it: no step up or down from another level, and none of a climb.
    fn names_level(&self, id: FunctionId, pending: &Pending) -> bool {
        let named = pending.from.as_ref();
        let glide = pending.glide.as_ref();
        let steps = pending.relative.is_some()
            || named.is_some_and(|named| named.raw > named.from)
            || glide.is_some_and(|glide| {
                let climbs = matches!(glide.basis, Some(Basis::Climb { .. }));
                climbs || glide.by.is_some() || glide.sum.is_some()
            })
            || matches!(pending.answer, Answer::First(_) | Answer::Step { .. });
        !steps && self.names_step(id, pending)
    }

    /// The function of the device's volume.
    fn volume_id(&self) -> Option<FunctionId> {
        let feed = self.feed.borrow();
        let volume = feed.profile.as_deref().and_then(roles::volume);
        volume.map(|volume| volume.id)
    }

    /// Whether the control `id` powers the device.
    fn powers(&self, id: FunctionId) -> bool {
        self.control_at(id)
            .is_some_and(|control| control.powers_output)
    }

    /// Drop the volume's writes that a power-off went ahead of, raises all of them: none is written
    /// to a device that is off by then, where nothing might answer it.
    fn drop_passed(&mut self) {
        if let Some(id) = self.volume_id() {
            let passed = self.slots.take_passed(id);
            self.answer_off(id, passed);
        }
    }

    /// Answer `dropped`, writes of the level `id` that a power-off is not to wait for.
    fn answer_off(&mut self, id: FunctionId, dropped: Vec<Pending>) {
        for write in dropped {
            let asked = self.asked_of(id, &write.command);
            self.settle_asked(id, asked, &switched_off());
            write.answer.send(Outcome::Done(switched_off()));
        }
    }

    /// Drop the writes held behind a lowering that `goes` picks. The answer is what can go in the
    /// line then.
    fn drop_held(&mut self, goes: impl Fn(&Task, &Behind) -> bool) -> Vec<Action<Pending, Pick>> {
        let mut actions = Vec::new();
        for held in std::mem::take(&mut self.behind) {
            if !goes(self, &held) {
                self.behind.push_back(held);
                continue;
            }
            log::debug(&format!(
                "{}: a {} write held behind a lowering gives way to a newer one",
                self.name(),
                held.pending.origin.word()
            ));
            held.pending.answer.send(Outcome::Superseded);
            actions.extend(self.slots.answered(held.id));
        }
        actions
    }

    /// A lowering was answered with `response`. What is held behind it goes out, but where the
    /// device was not written: then it would let sound through at the level from before, and is
    /// answered as the lowering was.
    async fn lowered(&mut self, response: &Response) {
        let failed = matches!(response, Response::Error { .. }) && !timed_out(response);
        if !failed || self.level_open() {
            return self.release().await;
        }
        self.drop_all(response.clone()).await;
    }

    /// Answer everything held behind a lowering with `response` in place of sending it, but for a
    /// mute, which goes out all the same ([`Task::free_mutes`]).
    async fn drop_all(&mut self, response: Response) {
        let held = std::mem::take(&mut self.behind).into_iter();
        let (mutes, dropped): (VecDeque<_>, VecDeque<_>) = held.partition(|held| held.mutes);
        self.behind = mutes;
        for held in dropped {
            held.pending.answer.send(Outcome::Done(response.clone()));
            let actions = self.slots.answered(held.id);
            self.act(actions).await;
        }
    }

    /// Send what is held behind a lowering, in the order it was asked for, once none waits and none
    /// is with the actor. On a link that is lost it is dropped, as the lowering is, and so is what
    /// was asked for before somebody muted the device or switched it off at the device itself.
    async fn release(&mut self) {
        self.note_silence();
        self.free_mutes().await;
        let goes = |task: &Task, held: &Behind| !held.mutes && !task.held_back(held.id);
        while let Some(at) = self.behind.iter().position(|held| goes(self, held))
            && let Some(held) = self.behind.remove(at)
        {
            let dropped = {
                let feed = self.feed.borrow();
                match feed.connected && feed.links == held.link {
                    false => Some(Outcome::Done(not_connected())),
                    true if held.silenced => Some(Outcome::Superseded),
                    true => None,
                }
            };
            let Some(outcome) = dropped else {
                let pending = self.refreshed(held.id, held.pending);
                self.send(Some(held.id), pending).await;
                self.free_mutes().await;
                continue;
            };
            held.pending.answer.send(outcome);
            let actions = self.slots.answered(held.id);
            self.act(actions).await;
            self.free_mutes().await;
        }
    }

    /// Send the mute held behind a power-on, once that is on its way or was dropped, or the device may
    /// be on without it. One that a newer power-on took the place of may still wait in the line.
    async fn free_mutes(&mut self) {
        while let Some(at) = self.behind.iter().position(|held| held.mutes)
            && !(self.off() && (self.holds_on() || self.slots.switches_on()))
            && let Some(held) = self.behind.remove(at)
        {
            self.send(Some(held.id), held.pending).await;
        }
    }

    /// What the device has said the volume `id` is at since it came back on, on the link that is
    /// up, or the step it is on its way to since ([`Feed::heads_to`]).
    fn volume_heard(&self, id: FunctionId) -> Option<i64> {
        let feed = self.feed.borrow();
        let reads = feed.current(id).filter(|_| !feed.unheard)?;
        Some(feed.heads_to(id).unwrap_or(reads))
    }

    /// Tell the drags what the volume reads ([`Dragged::heard`]).
    fn note_heard(&mut self) {
        let feed = self.feed.borrow();
        for drag in &mut self.drags {
            if let Some(raw) = feed.current(drag.id).filter(|_| !feed.unheard) {
                drag.heard(feed.heads_to(drag.id).unwrap_or(raw));
            }
        }
    }

    /// Forget the step `asked` of the level `id` as one a drag wrote, where `response` says that it
    /// was not: the device reading it later is no doing of the drag's.
    fn not_written(&mut self, id: Option<FunctionId>, asked: Option<i64>, response: &Response) {
        let not = match response {
            Response::Value(vo) => vo.ends_at() != asked,
            Response::Error { code, .. } => unheard(response) || *code != CODE_TIMEOUT,
            _ => false,
        };
        for drag in self.drags.iter_mut().filter(|on| not && Some(on.id) == id) {
            let step = |&(step, _): &(i64, Instant)| Some(step) == asked;
            if let Some(at) = drag.wrote.iter().rposition(step) {
                drag.wrote.remove(at);
            }
        }
    }

    /// Remember the drag `number` of the level `id`, where that is the volume and it is not known.
    /// Its pointer is at `at`, and has the volume or not as `holds` says.
    fn take_hold(&mut self, number: u64, id: FunctionId, at: i64, holds: bool) {
        let known = self.drags.iter().any(|on| on.number == number);
        if known || !self.is_volume(id) {
            return;
        }
        self.drags.push_back(Dragged {
            number,
            id,
            wrote: Vec::new(),
            other: None,
            read: self.volume_heard(id),
            at,
            holds,
        });
        if self.drags.len() > DRAGS {
            self.drags.pop_front();
        }
    }

    /// The level the volume `id` reads, or a lower one another hand has asked for, where the drag
    /// `number` may not take it to `raw`: its pointer is above that level, which is not the drag's
    /// own doing ([`Dragged`]). The first step of a drag may.
    fn above_level(&mut self, number: u64, id: FunctionId, raw: i64) -> Option<i64> {
        let heard = self.volume_heard(id);
        self.take_hold(number, id, raw, heard.is_some());
        let of = |on: &&mut Dragged| on.number == number && on.id == id;
        let drag = self.drags.iter_mut().find(of)?;
        drag.at = raw;
        let over =
            |(other, at): &mut (i64, Instant)| raw <= *other || at.elapsed() >= ASKED_LIFETIME;
        drag.other.take_if(over);
        let other = drag.other.map(|(other, _)| other);
        let level = heard.into_iter().chain(other).min()?;
        drag.holds |= heard.is_some() && raw <= level;
        (other.is_some() || !drag.holds).then_some(level)
    }

    /// Whether function `id` is a control a recall of a device slot changes.
    fn feeds_recall(&self, id: FunctionId) -> bool {
        let feed = self.feed.borrow();
        feed.profile
            .as_deref()
            .is_some_and(|profile| changed_by_recall(profile, id))
    }

    /// Whether a write sent without waiting went to `id` less than [`ECHO_WAIT`] ago and the feed
    /// has not heard the control since (`heard` is when it last did): its reading may be from
    /// before the write, so it says nothing of where the control is going.
    fn unheard(&self, id: FunctionId, heard: Option<u64>) -> bool {
        self.unheard.get(&id).is_some_and(|(then, at, repeated)| {
            (*repeated || *then == heard) && at.elapsed() < ECHO_WAIT
        })
    }

    /// For a write to function `id` going out, when it is a band a recall of a device slot
    /// changes: whether an earlier write's echo is still outstanding on it, awaited or past its
    /// deadline. Either makes the first echo ambiguous, so from here on only a deadline ends the
    /// wait for an awaited one. `None` for any other function.
    fn outstanding(&mut self, id: FunctionId) -> Option<bool> {
        if !self.feeds_recall(id) {
            return None;
        }
        let awaited = self.echoing.get_mut(&id).is_some_and(|awaiting| {
            awaiting.repeated = true;
            true
        });
        Some(awaited || self.unsure.contains_key(&id))
    }

    /// Whether the feed has heard function `id` since it last had the stamp `was`.
    fn heard_since(&self, id: FunctionId, was: Option<u64>) -> bool {
        self.feed.borrow().heard_at.get(&id).copied() != was
    }

    /// When the first band still awaited for its echo stops being waited for.
    fn echo_due(&self) -> Instant {
        self.echoing
            .values()
            .map(|awaiting| awaiting.due)
            .min()
            .unwrap_or_else(Instant::now)
    }

    /// A write to band `id` that `echo` describes was answered at `at` as `landing` says. A band
    /// written without waiting and answered `Ack` is awaited for its echo, unless the feed has
    /// heard it since the write went out. A band written while an earlier echo was outstanding,
    /// waited or not, is awaited until [`ECHO_WAIT`] after this answer whatever the feed hears,
    /// since the first echo cannot be told from the second: so is one whose earlier entry has
    /// expired since the write went out, as the earlier echo may be what answered it. A waited
    /// write answered with the session's timeout, the feed not having heard the band since, was
    /// waited for as long as an echo is awaited: the band is unsure, as at a missed deadline. A
    /// write that was refused or that never went out has no echo to come and leaves the record as
    /// it is, and so does a waited write answered with a reading, which is its echo.
    fn note_echo(&mut self, id: FunctionId, echo: &Echo, landing: Landing, at: Instant) {
        let due = at + ECHO_WAIT;
        let answered = match echo.no_wait {
            true => landing == Landing::Ack,
            false => matches!(landing, Landing::Value | Landing::TimedOut),
        };
        if let Some(awaiting) = self.echoing.get_mut(&id) {
            if answered {
                awaiting.due = awaiting.due.max(due);
            }
            return;
        }
        if !answered {
            return;
        }
        let heard = self.heard_since(id, echo.was);
        if echo.repeated || (echo.no_wait && !heard) {
            self.echoing.insert(
                id,
                Awaiting {
                    was: echo.was,
                    due,
                    repeated: echo.repeated,
                },
            );
            self.slots.await_echo(id);
        } else if landing == Landing::TimedOut && !heard {
            self.unsure.entry(id).or_insert(Unsure::Until(echo.was));
        }
    }

    /// Let go of every band whose echo has come or whose time is up, so the recalls behind it can
    /// go; a band whose echo did not come is noted as unsure.
    async fn release_echoes(&mut self) {
        let now = Instant::now();
        let released: Vec<(FunctionId, bool, bool)> = self
            .echoing
            .iter()
            .filter_map(|(id, awaiting)| {
                let heard = !awaiting.repeated && self.heard_since(*id, awaiting.was);
                (heard || awaiting.due <= now).then_some((*id, heard, awaiting.repeated))
            })
            .collect();
        for (id, heard, repeated) in released {
            self.echoing.remove(&id);
            if !heard {
                // A band written once is unsure until the feed hears it, as it stands now; a
                // band written again until the next recall, as its two echoes cannot be told
                // apart, and a mark of that kind is never weakened.
                let sticky = repeated || matches!(self.unsure.get(&id), Some(Unsure::Recall));
                let mark = match sticky {
                    true => Unsure::Recall,
                    false => Unsure::Until(self.feed.borrow().heard_at.get(&id).copied()),
                };
                self.unsure.insert(id, mark);
            }
            let actions = self.slots.echo_in(id);
            self.act(actions).await;
        }
    }

    /// Whether a write to function `id` is a recall of a device slot: an action that changes
    /// controls.
    fn recalls_bands(&self, id: FunctionId) -> bool {
        self.feed
            .borrow()
            .profile
            .as_deref()
            .and_then(|profile| profile.action_of(id))
            .is_some_and(|(action, _)| !action.changes.is_empty())
    }

    /// The controls a recall of a device slot at function `id` changes, whose awaited echoes it
    /// waits for; none for any other write.
    fn recall_changes(&self, id: FunctionId) -> Vec<FunctionId> {
        let feed = self.feed.borrow();
        let Some(profile) = feed.profile.as_deref() else {
            return Vec::new();
        };
        let Some((action, _)) = profile.action_of(id) else {
            return Vec::new();
        };
        action
            .changes
            .iter()
            .filter_map(|key| profile.control_by_key(key))
            .map(|control| control.id)
            .collect()
    }

    /// Note, when the write to function `id` is a recall of a device slot, when the controls it
    /// changes were last heard, so a report after it can be told from one before it.
    fn note_recall(&mut self, id: FunctionId) {
        let feed = self.feed.borrow();
        let Some(profile) = feed.profile.as_deref() else {
            return;
        };
        let Some((action, _)) = profile.action_of(id) else {
            return;
        };
        if action.changes.is_empty() {
            return;
        }
        let heard: Vec<_> = action
            .changes
            .iter()
            .filter_map(|key| profile.control_by_key(key))
            .map(|control| {
                let unsure = self.unsure.contains_key(&control.id);
                (control.id, feed.heard_at.get(&control.id).copied(), unsure)
            })
            .collect();
        drop(feed);
        self.after_recall = heard;
        self.unsure.clear();
    }

    /// Whether a recall of a device slot went out and control `id`, one it changes, has not been
    /// heard from since: its reading is from before the recall, and says nothing of what the
    /// device holds now.
    fn unreported(&self, feed: &Feed, id: FunctionId) -> bool {
        self.after_recall.iter().any(|(changed, was, unsure)| {
            *changed == id && (*unsure || feed.heard_at.get(&id).copied() == *was)
        })
    }

    /// Plan the recall or the built-in setting `pick` asks for from the device's readings now,
    /// answer its plan, and send its writes one after the other on [`Task::recalls`].
    fn start(&mut self, pick: Pick) {
        let Pick {
            recipe,
            planned,
            done,
            ..
        } = pick;
        let feed = self.feed.borrow().clone();
        let unseen = || "the device has not been seen yet".to_string();
        let plan = match (recipe, feed.profile.as_deref()) {
            (_, None) => Err(unseen()),
            (Recipe::Preset { name, fitting }, Some(profile)) => {
                recall::plan(&feed.name, profile, &fitting, &name, |id| feed.current(id)).map(
                    |recalled| {
                        // No preset can be named `Custom` (the name stands for a curve no preset
                        // is): a scene's tone of that name clears the memory rather than noting a
                        // preset that does not exist.
                        let noted = (!preset::same_name(&recalled.preset.name, preset::CUSTOM))
                            .then(|| recalled.preset.name.clone());
                        self.recalled.send_replace(noted);
                        let steps = recalled.recall.commands.iter().map(recall::command);
                        (steps.collect::<Vec<Command>>(), Planned::Plan(recalled))
                    },
                )
            }
            (Recipe::Setting { name, values }, Some(profile)) => {
                // A band that has not reported since a recall of a slot is planned as unread.
                let raw = |id| feed.current(id).filter(|_| !self.unreported(&feed, id));
                match values {
                    Some(values) => recall::plan_values(&feed.name, profile, &name, &values, raw),
                    None => recall::plan_setting(&feed.name, profile, &name, raw),
                }
                .map(|applied| {
                    let steps = applied.writes.iter().map(recall::setting_command);
                    (steps.collect::<Vec<Command>>(), Planned::Setting(applied))
                })
            }
        };
        match plan {
            Ok((steps, plan)) => {
                let _ = planned.send(plan);
                // A step to a band a recall of a slot changes is tracked as a write is: whether
                // an echo is outstanding on it is judged now, as nothing else writes the band
                // while the batch runs.
                let steps: Vec<(Command, Option<(FunctionId, bool)>)> = steps
                    .into_iter()
                    .map(|command| {
                        let band = feed
                            .profile
                            .as_deref()
                            .and_then(|profile| key_of(profile, &command))
                            .and_then(|(id, _)| Some((id, self.outstanding(id)?)));
                        (command, band)
                    })
                    .collect();
                let commands = self.commands.clone();
                let watched = self.feed.clone();
                let device = feed.name;
                self.recalls.push(Box::pin(async move {
                    let (response, stepped) =
                        recall_steps(&commands, &device, &watched, steps).await;
                    (done, response, stepped)
                }));
            }
            Err(why) => {
                let _ = planned.send(Planned::Refused(why.clone()));
                self.recalls.push(Box::pin(async move {
                    (done, Response::error(CODE_USAGE, why), Vec::new())
                }));
            }
        }
    }

    /// The device's configured name.
    fn name(&self) -> String {
        self.feed.borrow().name.clone()
    }

    #[cfg(test)]
    fn view(&self) -> View {
        View {
            in_flight: self.slots.flying(),
            held: self.slots.held(),
            recall_running: self.slots.running(),
            recall_waiting: self
                .slots
                .waiting()
                .map(|pick| pick.recipe.name().to_string()),
        }
    }
}

/// The function `command` writes, as the profile reads it, and whether a recall holds it; `None`
/// for a command that names none the profile has, and for anything but a write. A write to a
/// control's alternative id is keyed on the control's own, and a `set` of an action is keyed on
/// the command the slot makes.
fn key_of(profile: &Profile, command: &Command) -> Option<(FunctionId, bool)> {
    let id = match command {
        Command::Set { key, value, .. } => match profile.control_by_key(key) {
            Some(control) => control.id,
            None => intent(profile, key, value).ok()?.id,
        },
        Command::Raw { id, .. } => profile.read_as(id.parse().ok()?),
        Command::EqSet { band, param, .. } => {
            let param: EqParam = param.parse().ok()?;
            profile.eq.as_ref()?.band_id(band.checked_sub(1)?, param)?
        }
        Command::EqMode { .. } => profile.eq.as_ref()?.mode_id(),
        _ => return None,
    };
    Some((id, held_by_recall(profile, id)))
}

/// The level that `command` sets, a `set` or a `raw`, as the profile in `feed` has it.
fn key_of_level(feed: &Feed, command: &Command) -> Option<FunctionId> {
    let sets = matches!(command, Command::Set { .. } | Command::Raw { .. });
    let profile = feed.profile.as_deref().filter(|_| sets)?;
    key_of(profile, command).map(|(id, _)| id)
}

/// Whether a recall or a built-in setting holds writes to function `id` while it runs: the tone
/// control's functions, the bands a built-in setting sets and the ids it writes them to, the
/// controls an action's `changes` names, and the actions on a device's slots: a recall makes the
/// device set bands, and a save stores them.
fn held_by_recall(profile: &Profile, id: FunctionId) -> bool {
    profile.eq.as_ref().is_some_and(|eq| id.first() == eq.id)
        || device_presets::rewrites(profile, id)
        || changed_by_recall(profile, id)
        || profile.action_of(id).is_some()
}

/// Whether `id` is a control that an action's `changes` names, or an alternative id the profile
/// reads as one.
fn changed_by_recall(profile: &Profile, id: FunctionId) -> bool {
    profile
        .actions
        .iter()
        .flat_map(|action| &action.changes)
        .filter_map(|key| profile.control_by_key(key))
        .any(|control| {
            control.id == id
                || control
                    .reads
                    .iter()
                    .any(|entry| id.as_slice().starts_with(entry.as_slice()))
        })
}

/// The functions a set of built-in band `values` writes: each band's control and the id the
/// built-in table writes it to.
fn value_ids(profile: &Profile, values: &[(String, i64)]) -> Vec<FunctionId> {
    let Some(table) = profile.builtin_settings.as_ref() else {
        return Vec::new();
    };
    values
        .iter()
        .flat_map(|(key, _)| {
            let written = table
                .keys
                .iter()
                .zip(&table.ids)
                .find(|(own, _)| own.eq_ignore_ascii_case(key))
                .map(|(_, id)| *id);
            let control = profile.control_by_key(key).map(|control| control.id);
            written.into_iter().chain(control)
        })
        .collect()
}

/// `raw`, the level a press of `by` steps came to ([`Writer::press`]), as far as the press goes from
/// `level`, where the level `control` is heading ([`safety::pressed`]). A level no press came to
/// stands.
fn pressed(control: &Control, raw: i64, by: Option<i64>, level: Option<i64>) -> i64 {
    match (by, level, control.range) {
        (Some(by), Some(level), Some((lo, _))) => safety::pressed(raw, by, level).max(lo),
        _ => raw,
    }
}

/// `pending`, a relative step of `delta` worked out to an absolute one, as the relative step it
/// was asked as.
fn as_asked(mut pending: Pending, delta: i64) -> Pending {
    if let Command::Set { value, step, .. } = &mut pending.command {
        let way = match delta <= 0 {
            true => "down",
            false => "up",
        };
        *value = way.to_string();
        *step = delta.saturating_abs();
    }
    pending.relative = None;
    pending
}

/// A waited `set` of `key` to raw step `raw`.
fn set_to(key: &str, raw: i64) -> Command {
    Command::Set {
        key: key.to_string(),
        value: raw.to_string(),
        step: 1,
        no_wait: false,
    }
}

/// `command`, a write, sent without waiting for its echo.
fn without_waiting(mut command: Command) -> Command {
    if let Command::Set { no_wait, .. } | Command::Raw { no_wait, .. } = &mut command {
        *no_wait = true;
    }
    command
}

/// The step a write that was answered with a value leaves the level at ([`ValueObject::ends_at`]).
fn ends_at(response: &Response) -> Option<i64> {
    match response {
        Response::Value(vo) => vo.ends_at(),
        _ => None,
    }
}

/// The answer for a lowering that waited, or a write held behind it, on a device that was switched
/// off meanwhile.
fn switched_off() -> Response {
    let words = "not written: the device was switched off meanwhile";
    Response::error(CODE_LINK, words.to_string())
}

/// The waiter of a write whose answer nobody reads.
fn unread() -> Answer {
    Answer::Write(oneshot::channel().0)
}

/// The control `command` writes and the value it writes to it; `None` for a value the control does
/// not take, and for anything but a `set` or a `raw`.
fn written<'a>(profile: &'a Profile, command: &Command) -> Option<(&'a Control, Value)> {
    match command {
        Command::Set { key, value, .. } => {
            let control = profile.control_by_key(key)?;
            Some((control, intent(profile, key, value).ok()?.value))
        }
        Command::Raw {
            id,
            value_type,
            value,
            ..
        } => {
            let control = profile.control_by_id(id.parse().ok()?)?;
            let value_type: ValueType = value_type.parse().ok()?;
            Some((control, Value::from_text(value_type, value).ok()?))
        }
        _ => None,
    }
}

/// Whether `command` silences the device: a `mutes_output` toggle set on, or a
/// `powers_output` toggle set off.
fn silences(profile: &Profile, command: &Command) -> bool {
    written(profile, command).is_some_and(|(control, value)| safety::silences(control, &value))
}

/// The answer for a level with no reading to judge a glide from.
fn no_reading(key: &str) -> Response {
    Response::error(CODE_TIMEOUT, format!("no current value for {key}"))
}

/// What `pending` is, where it is a write for gestures.
fn sum_of(pending: &Pending) -> Option<Sum> {
    any_sum(pending).filter(|sum| sum.everyone)
}

/// The same, of whichever front end.
fn any_sum(pending: &Pending) -> Option<Sum> {
    match &pending.answer {
        Answer::First(start) => start.sum,
        _ => pending.glide.and_then(|glide| glide.sum),
    }
}

/// Whether a step of the volume worked out from `basis` turns it down.
fn turns_down(basis: Option<Basis>) -> bool {
    match basis {
        Some(Basis::Lowering | Basis::Asked | Basis::Waited) => true,
        Some(Basis::Press { by, .. }) => by < 0,
        _ => false,
    }
}

/// Whether the device reads its output muted (a `mutes_output` toggle on) or off (a
/// `powers_output` toggle off).
fn silent(feed: &Feed) -> bool {
    feed.profile.as_deref().is_some_and(|profile| {
        profile.controls.iter().any(|control| {
            let Some(reading) = feed.readings.iter().find(|m| m.id == control.id) else {
                return false;
            };
            let on = control.reads_true(&reading.value);
            (control.mutes_output && on) || (control.powers_output && !on)
        })
    })
}

/// Whether `command` is a relative step, `up` or `down`.
fn relative(command: &Command) -> bool {
    matches!(command, Command::Set { value, .. }
        if value.eq_ignore_ascii_case("up") || value.eq_ignore_ascii_case("down"))
}

/// Send a recall's commands to the actor in order, waiting for each, and stop at the first the
/// device or the actor refuses, answering with how many went through. Each step that names a
/// band (with whether an echo was outstanding on it) comes back with its answer, and with when
/// `feed` last heard the band as the step went out.
async fn recall_steps(
    commands: &Commands,
    device: &str,
    feed: &watch::Receiver<Feed>,
    steps: Vec<(Command, Option<(FunctionId, bool)>)>,
) -> (Response, Vec<Stepped>) {
    let total = steps.len();
    let mut stepped = Vec::new();
    for (sent, (command, band)) in steps.into_iter().enumerate() {
        let was = band.map(|(id, _)| feed.borrow().heard_at.get(&id).copied());
        let response = ask(commands, device, command).await;
        if let Some(((id, repeated), was)) = band.zip(was) {
            stepped.push(Stepped {
                id,
                echo: Echo {
                    was,
                    no_wait: false,
                    repeated,
                },
                landing: Landing::of(&response),
                at: Instant::now(),
            });
        }
        if let Response::Error {
            code,
            message,
            reason,
        } = response
        {
            let stopped = Response::error(code, recall::stopped_after(sent, total, &message));
            let stopped = match reason {
                Some(reason) => stopped.with_reason(reason),
                None => stopped,
            };
            return (stopped, stepped);
        }
    }
    (Response::Ack, stepped)
}

/// Ask the actor to carry out `command`, waiting no longer than [`WRITE_DEADLINE`] either to hand
/// it over or for the answer.
async fn ask(commands: &Commands, device: &str, command: Command) -> Response {
    let (reply, answered) = oneshot::channel();
    match tokio::time::timeout(WRITE_DEADLINE, commands.send((command, reply))).await {
        Ok(Ok(())) => wait(device, answered).await,
        Ok(Err(_)) => not_running(device),
        Err(_) => not_taken(device),
    }
}

/// The actor's answer, or why there is none.
async fn wait(device: &str, answered: oneshot::Receiver<Response>) -> Response {
    match tokio::time::timeout(WRITE_DEADLINE, answered).await {
        Ok(Ok(response)) => response,
        Ok(Err(_)) => not_running(device),
        Err(_) => unanswered(device),
    }
}

/// The answer for an actor that took a command and did not answer it within [`WRITE_DEADLINE`].
fn unanswered(device: &str) -> Response {
    Response::error(
        CODE_TIMEOUT,
        format!("device {device} did not answer within {WRITE_DEADLINE:?}"),
    )
}

/// Whether `response` says a write was sent and no echo came back in time, so the device may have
/// applied it: the actor's own timeout ([`svolder_ble::BleError::Timeout`], which the actor
/// answers with code 4 and its words) or this writer's [`unanswered`]. The other code 4
/// answers, a level with no reading and a command the actor never took, say it went nowhere.
fn timed_out(response: &Response) -> bool {
    let Response::Error {
        code: CODE_TIMEOUT,
        message,
        ..
    } = response
    else {
        return false;
    };
    message.starts_with("sent, not confirmed") || message.contains(" did not answer within ")
}

/// Whether `response` says that a lowering was not sent because the device has not said where the
/// volume stands ([`BleError::Unheard`]).
fn unheard(response: &Response) -> bool {
    matches!(response, Response::Error { code: CODE_TIMEOUT, message, .. }
        if *message == BleError::Unheard.to_string())
}

/// The answer for a device whose actor has stopped.
pub(crate) fn not_running(device: &str) -> Response {
    Response::error(CODE_LINK, format!("device {device} is not running"))
}

/// The answer for an actor that did not take a command within [`WRITE_DEADLINE`].
fn not_taken(device: &str) -> Response {
    Response::error(
        CODE_TIMEOUT,
        format!("device {device} did not take the command within {WRITE_DEADLINE:?}"),
    )
}

#[cfg(test)]
mod tests;
