// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! One device's live session: connect, keep state fresh, set values, and reconnect.
//!
//! - `burst`: the reports a refresh brings, and when they are over.
//! - `firmware`: the questions for the firmware versions.
//! - `guard`: the refresh asked for when a recall's readings do not come by themselves.
//! - `pace`: the writes to a device that takes its time.

use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::sync::Arc;
use std::time::Duration;

use tokio::time::Instant;

use futures::{FutureExt, StreamExt};
use svolder_profiles::{EqParam, Pace, Profile, roles, safety};
use svolder_proto::function::{FIRMWARE_FAMILY, FIRMWARE_VERSION_QUERY, PASSPHRASE_REJECTED};
use svolder_proto::{
    FunctionId, Message, Notification, Passphrase, Value, decode_notification, encode_command,
};

use crate::advert::Advertisement;
use crate::episode::listen_afresh;
use crate::error::BleError;
use crate::power::{PowerRule, PowerWatch};
use crate::state::{DeviceState, Word};
use crate::transport::{Link, Notifications, Transport};

mod burst;
mod firmware;
mod guard;
mod pace;

use burst::Burst;
use guard::Guard;
use pace::Paced;
pub use pace::{Heading, Kept};

/// The least time between two identify frames on one link: a request inside it sends nothing.
pub const IDENTIFY_GAP: Duration = Duration::from_secs(2);

/// How long a lowering of the volume waits for the device to say where the volume stands, once it
/// is back on or connected again ([`BleError::Unheard`]). A device says so in about a third of a
/// second.
pub const LEVEL_WAIT: Duration = Duration::from_secs(2);

/// The default [`SessionConfig::firmware_delay`]: the official app's 300 ms.
const FIRMWARE_ASK_DELAY: Duration = Duration::from_millis(300);

/// Timing knobs for a session, all with field-tuned defaults.
#[derive(Debug, Clone, Copy)]
pub struct SessionConfig {
    /// How long `set` waits for the echo status before giving up.
    pub set_timeout: Duration,
    /// Least gap between two writes, standing in for waiting on each write's completion, which
    /// a write without response over BlueZ does not report (`docs/protocol.md`, "Writes").
    pub write_spacing: Duration,
    /// How long the firmware ask waits before each `210.2.<subsystem>`: after the refresh for
    /// the first, after the previous subsystem's report for each next one.
    pub firmware_delay: Duration,
    /// How long after a recall the session waits for the device to report the readings the
    /// recall changes, before it asks for a refresh instead. A unit that reports its bands after
    /// a recall cancels the wait, so the refresh is never written; one that stays quiet gets
    /// the refresh, once.
    pub recall_guard: Duration,
    /// Quiet gap that marks the end of a refresh burst.
    pub drain_idle: Duration,
    /// How long a refresh burst may run before it counts as over, whatever the device is
    /// still saying.
    pub drain_bound: Duration,
    /// First reconnect backoff.
    pub backoff_min: Duration,
    /// Longest reconnect backoff.
    pub backoff_max: Duration,
    /// How long `connect` keeps retrying before failing.
    pub connect_deadline: Duration,
    /// How long a caller closing down waits for a running connect attempt to hand the
    /// session back, before it stops waiting and leaves the attempt behind.
    pub close_grace: Duration,
}

/// The default [`SessionConfig::close_grace`]: long enough for a connect already under way to
/// finish and be closed, short enough that someone quitting is not made to sit out a whole
/// deadline. A caller that bounds the wait for a closing session derives its bound from this.
pub const CLOSE_GRACE: Duration = Duration::from_secs(8);

/// The longest an actor closing its session can take to answer a shutdown that finds a
/// connect attempt in flight, with the default grace. An attempt that stands down in time takes
/// the wait for it to stand down and the settle the close ends with; one that is stopped takes
/// that wait, the wait for the aborted attempt to drop, and the transport's settle. Each is one
/// [`CLOSE_GRACE`]. A caller that waits for such an actor derives its wait from
/// this, plus a margin for the disconnect and the write spacing.
pub const FAREWELL_BOUND: Duration = CLOSE_GRACE.saturating_mul(3);

impl Default for SessionConfig {
    fn default() -> Self {
        Self {
            set_timeout: Duration::from_secs(2),
            write_spacing: Duration::from_millis(20),
            firmware_delay: FIRMWARE_ASK_DELAY,
            recall_guard: Duration::from_secs(1),
            drain_idle: Duration::from_millis(300),
            // A device whose meters follow the music reports ten times a second and leaves no
            // quiet gap at all; what ends its refresh is the profile's own completed function
            // set, not this. This is the bound behind both endings: long enough for a real
            // refresh burst, which is over in well under a second, to reach one of them, and a
            // backstop for whatever reaches neither — an unprofiled device, or one that never
            // stops talking.
            drain_bound: Duration::from_secs(2),
            backoff_min: Duration::from_millis(100),
            backoff_max: Duration::from_secs(3),
            // The deadline covers the connect attempts and the backoffs between them, and
            // nothing else: a caller scans before it opens a session, not inside this. On a
            // real adapter one connect takes four to seven seconds, and one issued straight
            // after a disconnect is refused for several more, so twenty leaves room for a
            // refusal and the retry that gets past it.
            connect_deadline: Duration::from_secs(20),
            close_grace: CLOSE_GRACE,
        }
    }
}

/// The most messages the session holds for a caller that is not reading them. A caller that
/// keeps calling `set` without draining `recv` stays at this length; the oldest messages go
/// first. No ordinary burst of notifications comes near it.
pub const PENDING_CAP: usize = 1024;

/// How many functions the profile does not name a session keeps the readings of. A real device
/// has a few; one that reports ever new ones would otherwise grow the state, and everything
/// built from it, without end.
pub const UNNAMED_CAP: usize = 256;

/// What a device has said of the code the session holds: see [`Session::code_verdict`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CodeVerdict {
    /// It answered the session, or it has spoken and not refused the code for as long as it was
    /// waited for.
    Accepted,
    /// It refused the code.
    Refused,
    /// It has said nothing at all on this link.
    Silent,
}

/// What [`Session::listen`] hears.
#[derive(Debug, Clone, PartialEq)]
pub enum Heard {
    /// The next status.
    Status(Message),
    /// Nothing the device said: what [`Session::heading`] tells has changed, or [`Session::kept`]
    /// has something to tell. Only of a device that takes its time.
    Moved,
    /// There is no link, or it ended.
    Lost,
}

/// How a step of a level was worked out, for [`Session::set_step`] to look at once more as the step
/// goes out.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Basis {
    /// A climb's step up, worked out while the level read `from` at least.
    Climb {
        /// The lowest raw step the level may read as the step goes out.
        from: i64,
    },
    /// A press of `by` steps, worked out while the level read `from` at least.
    Press {
        /// The lowest raw step the level was known to be at or on its way to.
        from: i64,
        /// How far the press goes, signed.
        by: i64,
    },
    /// A lowering to a level somebody chose.
    Lowering,
    /// A level somebody chose, no louder than the level shown, that is written as it is where the
    /// device has said where the level stands.
    Asked,
    /// One of those two that has waited [`LEVEL_WAIT`] for the device to say where the level
    /// stands.
    Waited,
}

/// By what [`Session::set_step`] looks at a step once more as it goes out.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Look {
    /// How the step was worked out; `None` for a level that is written as it was asked for.
    pub basis: Option<Basis>,
    /// The report of the level it was worked out from, by a caller that works it out again where the
    /// device has said more since ([`BleError::Outdated`]).
    pub word: Option<Word>,
    /// Whether it counts from where the level is by then, wherever that is: presses, and the first step
    /// of a climb.
    pub counts: bool,
}

impl From<Basis> for Look {
    fn from(basis: Basis) -> Look {
        Look {
            basis: Some(basis),
            ..Look::default()
        }
    }
}

/// The steps written to a level without waiting for their echoes.
#[derive(Default)]
struct OnWay {
    /// The raw steps whose echoes have not come, the oldest first, and when each was written.
    steps: VecDeque<(i64, Instant)>,
    /// What the level reads while no other hand has changed it since the newest of them went out:
    /// what it read then, and from the first echo on the last step echoed.
    ours: Option<i64>,
}

impl OnWay {
    /// Forget the steps written longer than `lifetime` ago: their echoes are lost.
    fn forget_older(&mut self, lifetime: Duration) {
        self.steps.retain(|(_, at)| at.elapsed() < lifetime);
    }
}

/// A live session with one device.
pub struct Session {
    transport: Arc<dyn Transport>,
    advert: Advertisement,
    profile: Profile,
    /// The product and firmware the profile was chosen for: those of the advertisement the session
    /// held then, which a listen may have replaced since. See [`Session::connect_as`].
    read_for: (u16, u16),
    passphrase: Passphrase,
    config: SessionConfig,
    link: Option<Box<dyn Link>>,
    notifications: Option<Notifications>,
    state: DeviceState,
    /// Messages already folded into state but not yet handed to a caller: the ones a frame
    /// carried beyond its first, and the ones `set` read while waiting for its echo.
    pending: VecDeque<Message>,
    /// What the function of the last [`Session::set`] read as the write went out and until its echo,
    /// other than the value written ([`Session::overtaken`]).
    overtaken: Vec<Message>,
    /// The `auto_off` replies that `fold` queued and no write has sent yet, one per readout at
    /// most. They are encoded when written, with the passphrase the session holds then.
    replies: VecDeque<Message>,
    /// When the last write the link took went out. The next write waits until `write_spacing`
    /// after it, whatever became of the call that made that write.
    last_write: Option<Instant>,
    /// Where the device's power state stands. It lives as long as the session, so a device
    /// that was in standby when the link dropped and is on when it comes back is noticed.
    power: PowerWatch,
    /// A refresh the session owes the device and has not written: the device came back on, or a
    /// corrected passphrase lifted a refusal. Written by the next `recv`, `set` or `refresh`.
    refresh_due: bool,
    /// A refresh a caller asked for ([`Session::ask_again`]) and the session has not written.
    /// Written by the next `recv` or `refresh`, or with one owed for another reason, so it holds
    /// no command up.
    ask_due: bool,
    /// When a caller's ask is made once more, should the device not have said by then where the
    /// volume stands.
    ask_once_more: Option<Instant>,
    /// The burst the last such refresh set off, until it is complete, or has gone quiet, or has
    /// run past its bound.
    burst: Option<Burst>,
    /// True from the first message `pending` dropped at its cap until `pending` empties, so
    /// one run of overflow is reported once.
    overflowing: bool,
    /// The functions the profile does not name whose readings are kept, [`UNNAMED_CAP`] at most.
    strangers: BTreeSet<FunctionId>,
    /// Whether the log has said that further such functions are ignored.
    strangers_told: bool,
    /// Whether the device has answered one of this session's own frames without refusing it,
    /// under the code the session holds now. See [`Session::code_accepted`].
    accepted: bool,
    /// When the last identify frame went out on the link held now, for [`IDENTIFY_GAP`].
    last_identify: Option<Instant>,
    /// How many of the profile's firmware subsystems have been asked for on the link held now,
    /// `None` until the ask begins: a refresh that follows (the device coming back on) does not
    /// ask again, and an ask cut short carries on from where it stopped.
    firmware_asked: Option<usize>,
    /// When the next subsystem's ask goes out: [`SessionConfig::firmware_delay`] after the
    /// refresh that began the ask, or after the report of the subsystem asked last. `None` while
    /// that report is awaited, and once every subsystem has been asked. [`Session::recv`] wakes
    /// for it.
    firmware_next: Option<Instant>,
    /// Whether the firmware ask waits for the code to be proven: set when a corrected code lifts
    /// a refusal, since the link then holds a code no answer has vouched for yet. The ask goes
    /// out once [`Session::code_accepted`] says so, and a correction that is refused again asks
    /// nothing. A link whose connect was not refused starts its ask at once.
    firmware_needs_proof: bool,
    /// The refresh a recall has armed and no report of the readings it changes has cancelled
    /// yet. [`Session::recv`] wakes for it.
    guard: Option<Guard>,
    /// Whether any control of the profile reads extra ids, so that `fold` has statuses to
    /// rewrite: a profile with none pays nothing per message.
    reads_aliases: bool,
    /// The functions the device has not reported since it last came back on: what they read is from
    /// before, however long the refresh for that has been over.
    unsaid: BTreeSet<FunctionId>,
    /// The steps written to each level without waiting, to tell their echoes from another hand.
    on_way: BTreeMap<FunctionId, OnWay>,
    /// What is on its way on each function of a device that takes its time.
    paced: BTreeMap<FunctionId, Paced>,
    /// When such a device last reported anything its profile names, on this link.
    last_heard: Option<Instant>,
    /// The kept writes that ended other than handed over ([`Session::kept`]).
    kept: Vec<Kept>,
    /// Whether what is on its way has changed with no report to show it.
    moved: bool,
    /// How many runs of overflow have been reported.
    #[cfg(test)]
    overflow_runs: usize,
}

impl Session {
    /// A session with default timing.
    pub fn new(
        transport: Arc<dyn Transport>,
        advert: Advertisement,
        profile: Profile,
        passphrase: Passphrase,
    ) -> Self {
        Self::with_config(
            transport,
            advert,
            profile,
            passphrase,
            SessionConfig::default(),
        )
    }

    /// A session with explicit timing.
    pub fn with_config(
        transport: Arc<dyn Transport>,
        advert: Advertisement,
        profile: Profile,
        passphrase: Passphrase,
        config: SessionConfig,
    ) -> Self {
        let reads_aliases = has_reads(&profile);
        Self {
            transport,
            read_for: identity(&advert),
            advert,
            profile,
            passphrase,
            config,
            link: None,
            notifications: None,
            state: DeviceState::default(),
            pending: VecDeque::new(),
            overtaken: Vec::new(),
            replies: VecDeque::new(),
            power: PowerWatch::default(),
            refresh_due: false,
            ask_due: false,
            ask_once_more: None,
            burst: None,
            last_write: None,
            overflowing: false,
            strangers: BTreeSet::new(),
            strangers_told: false,
            accepted: false,
            last_identify: None,
            firmware_asked: None,
            firmware_next: None,
            firmware_needs_proof: false,
            guard: None,
            reads_aliases,
            unsaid: BTreeSet::new(),
            on_way: BTreeMap::new(),
            paced: BTreeMap::new(),
            last_heard: None,
            kept: Vec::new(),
            moved: false,
            #[cfg(test)]
            overflow_runs: 0,
        }
    }

    /// The device's advertisement.
    pub fn advertisement(&self) -> &Advertisement {
        &self.advert
    }

    /// Say that the device now advertises `passphrase`: a caller that has changed the device's
    /// code with a `250` command keeps the session's copy of the advertisement in step with what
    /// the device holds, so what is read from it (the code `auto` means) is the new one.
    pub fn advertise_passphrase(&mut self, passphrase: Passphrase) {
        self.advert.set_advertised_passphrase(passphrase);
    }

    /// Replace the advertisement the session holds with a newer one from the same device: what
    /// is read from it (the code `auto` means) is then the newer one. The link is untouched.
    pub fn set_advertisement(&mut self, advert: Advertisement) {
        self.advert = advert;
    }

    /// The code every frame is encoded with now.
    pub fn passphrase(&self) -> Passphrase {
        self.passphrase
    }

    /// Whether the device has refused the code on the link the session holds now: the link is
    /// up, a `250.255` came back on it, and no changed code has lifted that since. A refusal an
    /// earlier link earned does not count: [`Session::connect`] forgets it.
    pub fn refused(&self) -> bool {
        self.link.is_some() && self.state.passphrase_rejected()
    }

    /// The profile driving this session.
    pub fn profile(&self) -> &Profile {
        &self.profile
    }

    /// Hand the session a reloaded profile, chosen for the advertisement the session holds. Its
    /// controls and tone control are what the next refresh burst waits to hear and what incoming
    /// statuses are looked up in; the link and the readings gathered so far are untouched, and so is
    /// what a device that takes its time is still to be written, unless it no longer does.
    pub fn set_profile(&mut self, profile: Profile) {
        self.read_for = identity(&self.advert);
        self.reads_aliases = has_reads(&profile);
        if profile.pace == Pace::default() {
            self.paced.clear();
        }
        self.profile = profile;
    }

    /// The last confirmed state of every control.
    pub fn state(&self) -> &DeviceState {
        &self.state
    }

    /// What the function of the last [`Session::set`] read besides the value written: what this link
    /// had last reported of it as the write went out, then every report while the echo was awaited, in
    /// the order they came. The echo replaces them in the state and on the stream, so a knob turned
    /// while a refresh was read before the write, or in the wait for the echo, may show only here.
    /// After a step that was not written ([`BleError::Overtaken`]) it is what was reported of the
    /// function and [`Session::recv`] has not handed out, then what it reads.
    pub fn overtaken(&self) -> &[Message] {
        &self.overtaken
    }

    /// The timing knobs this session runs with.
    pub fn config(&self) -> &SessionConfig {
        &self.config
    }

    /// True while the session holds a link to the device.
    pub fn is_connected(&self) -> bool {
        self.link.is_some()
    }

    /// Use `passphrase` for every frame from now on: the caller changed the device's code with a
    /// `250` command, or corrects a misconfigured one.
    ///
    /// A refusal belongs to the link it came on, where it refuses every write before a frame is
    /// built, so a wrong code is not sent repeatedly. Only a *different* code lifts it there: a
    /// reload hands every device its entry whether or not it changed, and a code still wrong stays
    /// refused. A new link starts unrefused ([`Session::connect`]).
    ///
    /// A changed code that lifts a refusal on a link that is up also owes the device a refresh,
    /// since the connect's own burst was refused: the next `recv`, `set` or `refresh` writes it.
    /// The firmware versions are not asked for until that code's burst has proven it.
    pub fn set_passphrase(&mut self, passphrase: Passphrase) {
        if self.passphrase != passphrase {
            self.accepted = false;
            if self.state.passphrase_rejected() && self.link.is_some() {
                self.refresh_due = true;
                self.firmware_needs_proof = true;
            }
            self.state.clear_passphrase_rejected();
        }
        self.passphrase = passphrase;
    }

    /// Whether the device has shown that the code the session holds works: it answered one of
    /// the session's own frames without refusing it. Two answers count. The refresh burst a
    /// connect takes counts when every function the profile names reported in reply to it, and
    /// a [`Session::set`] counts when its echo came back. A status the device sends on its own
    /// proves nothing, since it sends those whatever the code, so a profile that names no
    /// function never proves the code with a refresh.
    ///
    /// The proof is about the link and the code of now: a new connect, a different code and a
    /// refusal all end it, and a session that has not yet been answered says `false` rather than
    /// that the code is wrong.
    pub fn code_accepted(&self) -> bool {
        self.accepted && !self.state.passphrase_rejected()
    }

    /// What the device says of the code the session holds, for a caller that is testing one: read
    /// until it has refused the code or shown that it works ([`Session::code_accepted`]), and until
    /// `deadline` at most.
    ///
    /// A status proves nothing before then, since a device sends some on its own whatever the code
    /// is. At `deadline` a device that has reported anything on this link without a refusal has
    /// taken the code, and one that has said nothing is [`CodeVerdict::Silent`]. A link that is
    /// lost first is the error.
    ///
    /// What is read meanwhile is folded into state and queued for [`Session::recv`], and what the
    /// session owes the device is written as `recv` writes it. Cancel-safe as `recv` is.
    pub async fn code_verdict(&mut self, deadline: Instant) -> Result<CodeVerdict, BleError> {
        loop {
            if self.refused() {
                return Ok(CodeVerdict::Refused);
            }
            if self.code_accepted() {
                return Ok(CodeVerdict::Accepted);
            }
            if Instant::now() >= deadline {
                return Ok(match self.state.heard_since_stale().next() {
                    Some(_) => CodeVerdict::Accepted,
                    None => CodeVerdict::Silent,
                });
            }
            self.flush_replies().await?;
            self.flush_refresh().await?;
            let wake = self.next_wake().map_or(deadline, |at| at.min(deadline));
            let Some(notes) = self.notifications.as_mut() else {
                return Err(self.drop_link());
            };
            match tokio::time::timeout_at(wake, notes.next()).await {
                Ok(Some(bytes)) => {
                    if let Some(n) = self.fold(&bytes) {
                        self.queue_pending(n.messages);
                    }
                }
                Ok(None) => return Err(self.drop_link()),
                Err(_) => {}
            }
        }
    }

    /// The next status on the link the session already holds, folded into state, under the id of
    /// the control that reads it (`Control::reads`).
    ///
    /// Every message the device sends comes out of here exactly once, one per call and in frame
    /// order, including messages [`Session::set`] read while waiting for its echo, with two
    /// exceptions: a status a confirmed echo of the same function has superseded, and the rest of
    /// a notification that carries a refusal while [`Session::set`] waits for a refresh burst.
    ///
    /// Unlike [`Session::next_status`] this never reconnects: `None` means there is no link or
    /// the stream ended, with the link released and state marked stale first either way; the
    /// caller decides when to `connect` again.
    ///
    /// What the session owes the device is written here, before this waits on the stream again or
    /// hands out the next message: first the `false` that answers an `auto_off` readout, then the
    /// refresh owed by a power-on, a corrected passphrase or a recall whose readings did not come
    /// within [`SessionConfig::recall_guard`], then the one [`Session::ask_again`] asked for, then
    /// the firmware ask whose time has come.
    ///
    /// Cancel-safe: a caller that drops this future in a `select!` loses no notification and
    /// nothing that is owed. A frame counts as sent once the link has returned, so a drop during
    /// the write spacing before it sends nothing, and one inside the link's own write can repeat
    /// that one write.
    pub async fn recv(&mut self) -> Option<Message> {
        loop {
            match self.listen().await {
                Heard::Status(m) => return Some(m),
                Heard::Moved => {}
                Heard::Lost => return None,
            }
        }
    }

    /// [`Session::recv`] for a caller that follows where a level is on its way to
    /// ([`Session::heading`]): it is told when that changes with no status to show it.
    pub async fn listen(&mut self) -> Heard {
        loop {
            self.read_arrived();
            if self.flush_replies().await.is_err() || self.flush_refresh().await.is_err() {
                return Heard::Lost;
            }
            if let Some(m) = self.pending.pop_front() {
                if self.pending.is_empty() {
                    self.overflowing = false;
                }
                return Heard::Status(m);
            }
            if self.take_moved() {
                return Heard::Moved;
            }
            let wake = self.next_wake();
            let Some(notes) = self.notifications.as_mut() else {
                let _ = self.drop_link();
                return Heard::Lost;
            };
            // A firmware ask or a recall guard that falls due ends the wait, and the next turn of
            // the loop writes what it owes.
            let heard = match wake {
                Some(at) => match tokio::time::timeout_at(at, notes.next()).await {
                    Ok(heard) => heard,
                    Err(_) => continue,
                },
                None => notes.next().await,
            };
            match heard {
                Some(bytes) => {
                    let Some(n) = self.fold(&bytes) else {
                        continue;
                    };
                    let mut messages = n.messages.into_iter();
                    if let Some(m) = messages.next() {
                        self.queue_pending(messages);
                        return Heard::Status(m);
                    }
                    // A notification with only dropped messages: keep reading.
                }
                None => {
                    let _ = self.drop_link();
                    return Heard::Lost;
                }
            }
        }
    }

    /// Read what has arrived by now while a write the device earned itself is owed: an `auto_off`
    /// reply, or the refresh that follows a wake. Each waits out the write spacing, so a device
    /// that earns one with every notification would otherwise be read slower than it talks, and
    /// what it said would wait in the transport's stream, which has no bound. Here it waits in
    /// `pending`, which has one, and what is owed for all of it is written once.
    fn read_arrived(&mut self) {
        if !self.replies.is_empty() || self.refresh_due {
            self.read_now();
        }
    }

    /// Read what has arrived by now, without waiting: fold it and queue it for [`Session::recv`],
    /// [`PENDING_CAP`] notifications at most.
    fn read_now(&mut self) {
        for _ in 0..PENDING_CAP {
            let Some(notes) = self.notifications.as_mut() else {
                return;
            };
            match notes.next().now_or_never() {
                Some(Some(bytes)) => {
                    if let Some(n) = self.fold(&bytes) {
                        self.queue_pending(n.messages);
                    }
                }
                // The end is found again by whoever reads next, after what is queued.
                Some(None) => {
                    self.notifications = Some(futures::stream::empty().boxed());
                    return;
                }
                None => return,
            }
        }
    }

    /// Connect (retrying with backoff), subscribe, take a first full refresh, and ask the
    /// device for its firmware versions.
    ///
    /// An already-open link is torn down first, so a reconnect that fails never leaves a dead link
    /// looking live: it returns `Err` with no link held and `state().is_stale()` true.
    /// `connect_deadline` bounds the connecting, a single hung `Transport::connect` included;
    /// giving up then waits up to `close_grace` for the transport to tear down what the abandoned
    /// attempt left it holding.
    ///
    /// A refusal an earlier link earned is forgotten as the new one comes up: the refresh that
    /// ends this call is what says whether the device refuses the code now. The firmware versions
    /// are asked for after it ([`SessionConfig::firmware_delay`]), by [`Session::recv`] or by a
    /// `refresh` one falls due in, and the answers arrive as ordinary statuses out of `recv`.
    pub async fn connect(&mut self) -> Result<(), BleError> {
        self.open_link().await?;
        self.refresh().await?;
        self.ask_firmware().await
    }

    /// [`Session::connect`] for a caller that picked the profile from the advertisement: the
    /// device the link is open on decides which one it is. When that device advertised another
    /// product or firmware than the advertisement the session holds ([`Link::advertisement`]),
    /// the session takes the device's own in its place. When that, or a listen since the profile
    /// was chosen, leaves the session with an advertisement of another product or firmware than
    /// the profile is for, it takes the profile and the code `choose` answers for it (`None` keeps
    /// the code). All of it comes before the session writes anything to the device.
    pub async fn connect_as(
        &mut self,
        choose: impl FnOnce(&Advertisement) -> (Profile, Option<Passphrase>),
    ) -> Result<(), BleError> {
        self.open_link().await?;
        let own = self
            .link
            .as_ref()
            .and_then(|link| link.advertisement())
            .filter(|own| {
                own.unit_id() == self.advert.unit_id() && identity(own) != identity(&self.advert)
            })
            .cloned();
        let another = own.is_some();
        if let Some(own) = own {
            self.advert = own;
        }
        let (was, now) = (self.read_for, identity(&self.advert));
        if now != was {
            crate::log::line(
                crate::log::LogLevel::Warn,
                &format!(
                    "the device {} the link is open on advertises product {} and firmware {}, not \
                     the product {} and firmware {} it was read as; it is read as its own",
                    self.advert.unit_id(),
                    now.0,
                    now.1,
                    was.0,
                    was.1,
                ),
            );
        }
        if another || now != was {
            let (profile, passphrase) = choose(&self.advert);
            self.set_profile(profile);
            if let Some(passphrase) = passphrase {
                self.set_passphrase(passphrase);
            }
        }
        self.refresh().await?;
        self.ask_firmware().await
    }

    /// The first part of [`Session::connect`]: tear down the link there was and open a new one,
    /// with nothing written on it yet.
    async fn open_link(&mut self) -> Result<(), BleError> {
        if self.advert.manufacturer.in_bootloader() {
            return Err(BleError::Bootloader);
        }
        let had_link = self.link.is_some();
        self.accepted = false;
        self.power.linked();
        self.firmware_asked = None;
        self.firmware_next = None;
        self.firmware_needs_proof = false;
        self.guard = None;
        // A refusal belongs to the link it came on, and the new link's refresh is what says
        // whether the device refuses the code now.
        self.state.clear_passphrase_rejected();
        if let Some(link) = self.link.as_ref() {
            // Best-effort teardown of the link this call is about to replace.
            let _ = link.disconnect().await;
        }
        if had_link {
            let _ = self.drop_link();
        }
        let unit = self.advert.unit_id();
        let deadline = tokio::time::Instant::now() + self.config.connect_deadline;
        let mut backoff = self.config.backoff_min;
        let mut last_err: Option<BleError> = None;

        let link = loop {
            // Bound before it is matched on, so the attempt's own borrow of the transport
            // is over by the time an arm asks the session for anything.
            let attempt = tokio::time::timeout_at(deadline, self.transport.connect(unit)).await;
            match attempt {
                Ok(Ok(link)) => break link,
                Ok(Err(e)) => {
                    last_err = Some(e);
                    let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
                    if remaining.is_zero() {
                        return Err(self.gave_up(last_err).await);
                    }
                    tokio::time::sleep(backoff.min(remaining)).await;
                    backoff = backoff.saturating_mul(2).min(self.config.backoff_max);
                }
                Err(_) => return Err(self.gave_up(last_err).await),
            }
        };

        self.notifications = Some(link.notifications());
        self.link = Some(link);
        Ok(())
    }

    /// Send function 1 and fold every status the device sends in reply.
    ///
    /// If the notification stream ends before an idle gap (the device disconnected mid
    /// burst), the link is dropped, the state is marked stale, and this returns an error
    /// instead of reporting a fresh refresh for a device that is gone.
    ///
    /// A refresh the session already has under way for itself is heard out first, so the two
    /// bursts are never read as one. This refresh answers any refresh owed; one the burst itself
    /// owes, a device that reports coming back on inside it, is written once the burst is
    /// read, and its own burst comes out of [`Session::recv`].
    pub async fn refresh(&mut self) -> Result<(), BleError> {
        self.settle_burst().await?;
        let frame = encode_command(&refresh_message(), self.passphrase)?;
        self.refresh_due = false;
        self.ask_due = false;
        self.guard = None;
        self.write(&frame).await?;
        let stream_ended = self.drain().await;
        if stream_ended {
            return Err(self.drop_link());
        }
        // A failed reply or refresh write has torn the link down; the state stays stale and the
        // next read reports the loss.
        if self.flush_replies().await.is_ok() && self.flush_refresh().await.is_ok() {
            self.state.set_stale(false);
        }
        Ok(())
    }

    /// Owe the device a refresh, for a caller that needs a reading the device has not reported on
    /// this link: the next `recv` or `refresh` writes it. A [`Session::set`] made meanwhile goes
    /// out first and does not wait for its answer. Nothing is owed without a link, or while a burst
    /// the session asked for is still arriving, which may yet bring the reading. While the device
    /// has not said where the volume stands it is asked once more after half of [`LEVEL_WAIT`],
    /// since an ask or its answer may be lost as it comes back on.
    pub fn ask_again(&mut self) {
        let arriving = self
            .burst
            .as_ref()
            .is_some_and(|burst| burst.bound > Instant::now());
        if self.link.is_none() {
            return;
        }
        self.ask_due |= !arriving;
        if self.volume_unheard() && self.ask_once_more.is_none() {
            self.ask_once_more = Some(Instant::now() + LEVEL_WAIT / 2);
        }
    }

    /// Whether the profile has a volume that is [`Session::unheard`].
    fn volume_unheard(&self) -> bool {
        roles::volume(&self.profile).is_some_and(|volume| self.unheard(volume.id))
    }

    /// Owe the device the second ask of [`Session::ask_again`], where its time has come and the
    /// volume is still unheard.
    fn fire_second_ask(&mut self) {
        if self.ask_once_more.is_some_and(|at| at <= Instant::now()) {
            self.ask_once_more = None;
            self.ask_due |= self.volume_unheard();
        }
    }

    /// Send a command and resolve when its echo status arrives or the timeout elapses.
    ///
    /// Refuses up front if the device already rejected the passphrase; a `Restricted` function id
    /// fails before any frame reaches the link. A refusal that arrives while waiting is
    /// [`BleError::PassphraseRejected`], and a stream that ends is an error, with the link dropped
    /// and state marked stale.
    ///
    /// The answer is the device's own report of the function, on whichever of its control's ids,
    /// received after the write went out: never an older reading. A report of the value written is
    /// the echo and ends the wait at once. A report of another value may be one the device sent
    /// before the write and the link delivered after it (or the late echo of an earlier write), so
    /// it is only held: if the echo follows before the timeout it is the answer, and if not the
    /// wait ends with [`BleError::Unconfirmed`], which says what the device last reported. A wait
    /// that ends with no report at all is [`BleError::Timeout`]. Both say the command was sent and
    /// not confirmed, even when the device held the value written.
    ///
    /// Every other message read while waiting is queued for [`Session::recv`], in arrival order. A
    /// status of the echoed function queued before the echo is dropped, so `recv` never hands out a
    /// value the echo has replaced.
    ///
    /// A refresh the session owes the device is written first, and the burst it brings, or any
    /// burst of its own still arriving, is read before the command goes out, so that no value in
    /// it can be taken for the echo; the command's timeout starts after it. A mute and a power-off
    /// do not wait for a burst, which would keep the sound on, and nothing waits for a refresh a
    /// caller asked for ([`Session::ask_again`]). A recall guard that falls due while the echo is
    /// awaited writes its refresh then, and no report in that burst is taken for the echo.
    ///
    /// A command on an action of the profile (a recall or a save) has no echo: it is written as
    /// [`Session::set_no_wait`] writes it, and this returns the message sent without waiting.
    ///
    /// Cancel-safe in the way of [`Session::recv`]: a call dropped before its write has returned
    /// may still have sent the frame, and an action's guard is armed before that write, so it
    /// stays armed and a repeated command restarts it.
    pub async fn set(&mut self, mut message: Message) -> Result<Message, BleError> {
        self.set_checked(&mut message, Look::default()).await
    }

    /// [`Session::set`] for a step of a level worked out as `basis` says: once every wait before the
    /// write is over, what has arrived by then is read, and the step is looked at once more. It waits
    /// for nothing that `set` does not wait for.
    ///
    /// - A climb's step is not written when the level has reported less than it was worked out from.
    /// - A press is counted again when the last report is below the level it was worked out from,
    ///   or below the steps on their way it went on from, and is another hand's: neither the echo
    ///   of a step written here nor what the level read as the newest of those went out. It goes as
    ///   far from that report as it was asked to go, never above the step handed over. `message`
    ///   then holds the step written.
    /// - A lowering, and a press of no steps, are not written when the level is below them already,
    ///   unless the last step written here on its way is louder and would undo that: the level read
    ///   is written then, behind it, and `message` holds it.
    ///
    /// - A level asked for as it is ([`Basis::Asked`]) is written.
    /// - A step that names the report it was worked out from ([`Look::word`]) is not counted again
    ///   here. It is written as it is while that is the last one. Where the device has reported the
    ///   level since, a level that cannot raise it is written, and any other, and one that counts from
    ///   where the level is ([`Look::counts`]), is [`BleError::Outdated`].
    ///
    /// A step that is not written is [`BleError::Overtaken`]; the reports stay queued for
    /// [`Session::recv`]. While the device has not said where the level stands, on this link or
    /// since it came back on, a climb's step is that too and a press is [`BleError::Unread`]. A
    /// volume asked for then, at or below the one from before, is [`BleError::Unheard`] at once:
    /// the caller keeps it until [`Session::unheard`] says no more, and asks for the lower of the
    /// two then, or for the same one as [`Basis::Waited`] when no answer comes. That one goes out,
    /// to three quarters of the range at most: `message` holds the step written then too.
    pub async fn set_step(
        &mut self,
        message: &mut Message,
        look: impl Into<Look>,
    ) -> Result<Message, BleError> {
        self.set_checked(message, look.into()).await
    }

    /// [`Session::set_no_wait`] for a step of a level, by the rule of [`Session::set_step`].
    pub async fn set_step_no_wait(
        &mut self,
        message: &mut Message,
        look: impl Into<Look>,
    ) -> Result<(), BleError> {
        let look = look.into();
        if self.takes_time(message) {
            return self.put(message, look).await;
        }
        self.overtaken.clear();
        if self.state.passphrase_rejected() {
            return Err(BleError::PassphraseRejected);
        }
        encode_command(message, self.passphrase)?;
        self.wait_spacing().await;
        self.last_look(self.read_as(message.id), message, look)?;
        let frame = encode_command(message, self.passphrase)?;
        self.write(&frame).await?;
        self.note_on_way(message);
        Ok(())
    }

    /// Read what has arrived by now, and judge the step `message` of `target` by it, as
    /// [`Session::set_step`] says.
    fn last_look(
        &mut self,
        target: FunctionId,
        message: &mut Message,
        look: Look,
    ) -> Result<(), BleError> {
        if self.link.is_none() {
            // The write that follows says so.
            return Ok(());
        }
        self.read_now();
        if self.state.passphrase_rejected() {
            return Err(BleError::PassphraseRejected);
        }
        let queued = self.pending.iter().filter(|m| m.id == target);
        let read: Vec<Message> = queued.chain(self.state.current(target)).cloned().collect();
        let raw = |m: &Message| m.value.as_i64();
        let known = !self.unheard_since_on(target);
        let newest = read.last().filter(|_| known).and_then(raw);
        let (Some(step), Some(newest)) = (raw(message), newest) else {
            match look.basis {
                None => return Err(BleError::Outdated),
                Some(Basis::Climb { .. }) => self.overtaken = read,
                Some(Basis::Press { .. }) => return Err(BleError::Unread),
                Some(Basis::Lowering | Basis::Asked) if self.unheard(target) => {
                    return Err(BleError::Unheard);
                }
                Some(Basis::Lowering | Basis::Waited) => return self.lower_unread(target, message),
                Some(Basis::Asked) => return Ok(()),
            }
            return Err(BleError::Overtaken);
        };
        if let Some(word) = look.word {
            let news = self.state.word(target) != Some(word);
            return match news && (look.counts || step > newest) {
                true => Err(BleError::Outdated),
                false => Ok(()),
            };
        }
        let Some(basis) = look.basis else {
            return Ok(());
        };
        if let Some(on_way) = self.on_way.get_mut(&target) {
            on_way.forget_older(self.config.set_timeout);
        }
        let on_way = self.on_way.get(&target);
        // Where a device that takes its time is going, each report on the way there known for one.
        let on = self.heading(target);
        let heading = on.map(|heading| heading.to);
        let lower = on.map(|heading| heading.goes_on_from(newest));
        let ours = heading.is_some() || on_way.is_some_and(|on_way| on_way.ours == Some(newest));
        // What is on its way lands after what is read here. Left alone, the last of it is where the
        // level ends: it may not be above another hand's level, nor above what is asked now.
        let most = if ours { step } else { newest };
        let last = on_way.and_then(|on_way| on_way.steps.back());
        let louder = last.is_some_and(|(last, _)| *last > most);
        // Below the step such a device is on its way to, a step lowers where the level ends.
        let ahead = heading.is_some_and(|to| to > step);
        let written = match basis {
            Basis::Climb { from } => {
                let lower = match lower {
                    Some(to) => to < from,
                    None => read.iter().filter_map(raw).any(|raw| raw < from),
                };
                (!lower).then_some(step)
            }
            Basis::Lowering | Basis::Waited | Basis::Press { by: 0, .. } if ahead => Some(step),
            Basis::Press { by, .. } if by < 0 && lower.is_some_and(|to| to < step) => lower,
            Basis::Lowering | Basis::Waited if newest < step => louder.then_some(newest),
            Basis::Press { from, by: 0 } if newest <= step && newest < from.max(step) => {
                louder.then_some(newest)
            }
            Basis::Lowering | Basis::Waited | Basis::Asked => Some(step),
            // The steps before it were counted again since: it goes on from the last of them. Or nobody
            // knows if the level is on its way there still, and it goes on from the lower one.
            Basis::Press { from, by }
                if by > 0 && lower.is_some_and(|to| to < from || Some(to) < heading) =>
            {
                lower.map(|to| to.saturating_add(by).min(step))
            }
            Basis::Press { from, by } if ours || newest >= pressed_on(from, by, step) => Some(step),
            Basis::Press { by, .. } => {
                let range = self.profile.control_by_id(target).and_then(|c| c.range);
                let counted = newest.saturating_add(by);
                Some(range.map_or(counted, |(lo, _)| counted.max(lo)).min(step))
            }
        };
        let Some(written) = written else {
            self.overtaken = read;
            return Err(BleError::Overtaken);
        };
        match written == step {
            true => Ok(()),
            false => rewrite(message, written),
        }
    }

    /// The lowering `message` of the level `target`, which the device has not reported since it
    /// came back on or on this link, however long that was waited for: it may be a rise from where
    /// the device stands, so a volume goes to [`safety::safe_step`] at most, as one never read
    /// does.
    fn lower_unread(&self, target: FunctionId, message: &mut Message) -> Result<(), BleError> {
        let control = self.profile.control_by_id(target);
        let volume = control.filter(|control| roles::is_volume(control));
        let most = volume
            .and_then(|volume| volume.range)
            .map(safety::safe_step);
        match message.value.as_i64().zip(most) {
            Some((step, most)) if step > most => rewrite(message, most),
            _ => Ok(()),
        }
    }

    /// Whether what the function `id` reads is from before the device last came back on.
    fn unheard_since_on(&self, id: FunctionId) -> bool {
        self.unsaid.contains(&id)
    }

    /// How many times the device has gone from on to standby, off or warming up while a link was
    /// up, as far as it has said: what waits for the level from before such a change is not asked
    /// of it. How a new link finds the device is no change.
    pub fn power_offs(&self) -> u64 {
        self.power.offs()
    }

    /// Whether the device has said what the function `id` reads since it last came back on, on this
    /// link.
    pub fn said(&self, id: FunctionId) -> bool {
        self.state.heard(id) && !self.unheard_since_on(id)
    }

    /// The last report of the function `id`, where the device has [`said`](Session::said) that.
    pub fn word(&self, id: FunctionId) -> Option<Word> {
        self.state.word(id).filter(|_| self.said(id))
    }

    /// Whether `id` is the volume and what it reads is from before the device last came back on, or
    /// from before this link: the device has not said since where it stands. A volume the device
    /// never reported at all reads nothing.
    pub fn unheard(&self, id: FunctionId) -> bool {
        let volume = self.profile.control_by_id(id);
        volume.is_some_and(roles::is_volume) && self.state.get(id).is_some() && !self.said(id)
    }

    /// Note the step `message` wrote to a level without waiting, until its echo comes or a
    /// [`Session::set`] would have stopped waiting for it, and what the level read as it went out.
    fn note_on_way(&mut self, message: &Message) {
        let id = self.read_as(message.id);
        let control = self.profile.control_by_id(id);
        let level = control.is_some_and(|control| control.range.is_some());
        if let Some(step) = message.value.as_i64().filter(|_| level) {
            let reads = self.state.current(id).and_then(|m| m.value.as_i64());
            let on_way = self.on_way.entry(id).or_default();
            on_way.forget_older(self.config.set_timeout);
            on_way.steps.push_back((step, Instant::now()));
            on_way.ours = reads;
        }
    }

    /// Follow the echoes of the steps written without waiting through one notification: a report of
    /// one of them is its echo, and that of every one before it has gone by.
    fn follow_echoes(&mut self, n: &Notification) {
        let lifetime = self.config.set_timeout;
        for m in &n.messages {
            let Some(on_way) = self.on_way.get_mut(&m.id) else {
                continue;
            };
            on_way.forget_older(lifetime);
            let raw = m.value.as_i64();
            match on_way.steps.iter().position(|(step, _)| Some(*step) == raw) {
                Some(at) => {
                    on_way.steps.drain(..=at);
                    on_way.ours = raw;
                }
                None => on_way.ours = on_way.ours.filter(|ours| Some(*ours) == raw),
            }
        }
    }

    /// The whole of [`Session::set`], and with a `look` of [`Session::set_step`].
    async fn set_checked(
        &mut self,
        message: &mut Message,
        look: Look,
    ) -> Result<Message, BleError> {
        if self.takes_time(message) {
            return self.put_and_wait(message, look).await;
        }
        let confirmed = self.set_and_wait(message, look).await;
        // A reply queued while the echo was awaited goes out now rather than at the next read,
        // and so does a refresh the echo's wait found owed. The outcome of `set` is the echo, or
        // why there is none: a write that fails has already torn the link down, and the next
        // read reports that.
        if self.link.is_some() {
            let _ = self.flush_replies().await;
            let _ = self.write_owed_refresh().await;
        }
        confirmed
    }

    /// The end of a wait with no echo: the timeout, or what the device last reported of the
    /// function when it reported another value than the one written.
    fn unconfirmed(&mut self, held: Option<Message>) -> BleError {
        let error = self.not_confirmed(held.as_ref());
        // Readers of the stream see the device's last report of the function.
        self.queue_pending(held);
        error
    }

    /// The error for a write nothing has confirmed, `held` being the other value the device
    /// reported.
    fn not_confirmed(&self, held: Option<&Message>) -> BleError {
        let within = self.config.set_timeout;
        let Some(report) = held else {
            return BleError::Timeout(within);
        };
        let reading = svolder_profiles::describe(&self.profile, report);
        let said = format!("{} = {}", reading.label, reading.display);
        BleError::Unconfirmed { within, said }
    }

    /// The write and the wait of [`Session::set`], and with a `look` of [`Session::set_step`].
    async fn set_and_wait(
        &mut self,
        message: &mut Message,
        look: Look,
    ) -> Result<Message, BleError> {
        self.overtaken.clear();
        if self.state.passphrase_rejected() {
            return Err(BleError::PassphraseRejected);
        }
        if self.profile.action_of(message.id).is_some() {
            self.set_no_wait(message.clone()).await?;
            return Ok(message.clone());
        }
        // One that has to wait for the level does not wait here, where every other command would
        // too.
        let lowers = matches!(look.basis, Some(Basis::Lowering | Basis::Asked));
        if lowers && self.link.is_some() && self.unheard(self.read_as(message.id)) {
            return Err(BleError::Unheard);
        }
        // A refresh the guard writes while the echo is awaited brings a burst of its own, which
        // may report the target too: until that burst is over no report of the target is the echo.
        let mut refreshed = false;
        let mut held: Option<Message> = None;
        let target = self.read_as(message.id);
        let mut frame = encode_command(message, self.passphrase)?;
        self.write_owed_refresh().await?;
        // The echo of a command read back under its own id is known by its value, so a report in
        // the burst of a refresh a caller asked for is not taken for it. Nor does a mute or a
        // power-off wait for any burst, which would keep the sound on.
        let told_by_value = target == message.id && self.profile.reports_back(target);
        let control = self.profile.control_by_id(target);
        let silences = control.is_some_and(|on| safety::silences(on, &message.value));
        let asked = self.burst.as_ref().is_some_and(|burst| burst.asked);
        if !(told_by_value && (asked || silences)) {
            self.settle_burst().await?;
        }
        // The deadline starts here, so the wait for the write spacing counts against it, and
        // the wait for a burst before it does not.
        let deadline = Instant::now() + self.config.set_timeout;
        if tokio::time::timeout_at(deadline, self.wait_spacing())
            .await
            .is_err()
        {
            return Err(BleError::NotSent(self.config.set_timeout));
        }
        // The spacing is waited out, so the write follows this with nothing in between.
        if look != Look::default() {
            self.last_look(target, message, look)?;
            frame = encode_command(message, self.passphrase)?;
        }
        let now = self.state.current(target);
        let other = now.filter(|m| !same_value(&m.value, &message.value));
        self.overtaken.extend(other.cloned());
        self.write(&frame).await?;
        loop {
            let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
            if remaining.is_zero() {
                return Err(self.unconfirmed(held));
            }
            self.flush_replies().await?;
            // A recall guard falling due ends the wait early, to write its refresh.
            let wake = self
                .guard
                .as_ref()
                .map_or(deadline, |guard| guard.due.min(deadline));
            // The write above already failed if there was no link, and the arms below that tear
            // it down return rather than loop back: `notifications` is always set here.
            let notes = self
                .notifications
                .as_mut()
                .expect("a link that just wrote successfully has a notification stream");
            let burst_open = refreshed
                && self
                    .burst
                    .as_ref()
                    .is_some_and(|burst| burst.bound > Instant::now());
            match tokio::time::timeout_at(wake, notes.next()).await {
                Ok(Some(bytes)) => {
                    let Some(n) = self.fold(&bytes) else {
                        continue;
                    };
                    if self.state.passphrase_rejected() {
                        return Err(BleError::PassphraseRejected);
                    }
                    let mut messages = n.messages;
                    let others = messages
                        .iter()
                        .filter(|m| m.id == target && !same_value(&m.value, &message.value));
                    self.overtaken.extend(others.cloned());
                    let echo = if burst_open {
                        None
                    } else {
                        // The report of the value written wins, else the last one of the frame.
                        messages
                            .iter()
                            .position(|m| m.id == target && same_value(&m.value, &message.value))
                            .filter(|_| target == message.id)
                            .or_else(|| messages.iter().rposition(|m| m.id == target))
                    };
                    match echo {
                        Some(at) => {
                            let confirmed = messages.remove(at);
                            // A report of another value waits in case the device's echo follows
                            // it; a later report of the function replaces it. A function that
                            // is read back (a query) answers with a value of its own.
                            if target == message.id
                                && !same_value(&confirmed.value, &message.value)
                                && self.profile.reports_back(target)
                            {
                                held = Some(confirmed);
                                self.queue_pending(messages);
                                continue;
                            }
                            self.accepted = true;
                            // Whatever of this function is queued was read before the echo.
                            self.pending.retain(|m| m.id != target);
                            if self.pending.is_empty() {
                                self.overflowing = false;
                            }
                            self.queue_pending(messages);
                            return Ok(confirmed);
                        }
                        None => self.queue_pending(messages),
                    }
                }
                Ok(None) => return Err(self.drop_link()),
                Err(_) if Instant::now() >= deadline => {
                    return Err(self.unconfirmed(held));
                }
                Err(_) => {
                    self.write_owed_refresh().await?;
                    refreshed = true;
                }
            }
        }
    }

    /// Send a command without waiting for confirmation.
    ///
    /// Refuses up front if the device has already rejected the passphrase, same as `set`. A
    /// command on an action of the profile that changes readings (a recall) arms the recall
    /// guard, here and in `set`, before the write, as a refresh's burst is armed before its own:
    /// a write that fails tears the link down and the guard with it. Such a command first writes
    /// the refresh the session owes and reads the burst that brings, as `set` does for any
    /// command, so that no report of it is taken for the device's answer to the recall.
    pub async fn set_no_wait(&mut self, mut message: Message) -> Result<(), BleError> {
        if self.takes_time(&message) {
            return self.put(&mut message, Look::default()).await;
        }
        if self.state.passphrase_rejected() {
            return Err(BleError::PassphraseRejected);
        }
        let frame = encode_command(&message, self.passphrase)?;
        if self
            .profile
            .action_of(message.id)
            .is_some_and(|(action, _)| !action.changes.is_empty())
        {
            // The readings the recall changes are what the guard waits for, so a refresh the
            // session owes, and the burst it brings, come first: a report in that burst is no
            // report of the recall.
            self.write_owed_refresh().await?;
            self.settle_burst().await?;
        }
        self.arm_guard(&message);
        self.write(&frame).await?;
        self.note_on_way(&message);
        Ok(())
    }

    /// Ask the device to show itself (function 200, no value), without waiting for anything and
    /// without a refresh. Says whether a frame went out: `Ok(false)` inside [`IDENTIFY_GAP`] of
    /// the last one on this link, which sends nothing.
    ///
    /// Unlike `set_no_wait` this goes out on a link whose passphrase the device has refused, as
    /// the official app's identify does. Fails when there is no link.
    pub async fn identify(&mut self) -> Result<bool, BleError> {
        if self.link.is_none() {
            return Err(BleError::Connection("not connected".into()));
        }
        if self
            .last_identify
            .is_some_and(|at| at.elapsed() < IDENTIFY_GAP)
        {
            return Ok(false);
        }
        let message = Message::command(svolder_proto::function::IDENTIFY, Value::Data(vec![]));
        let frame = encode_command(&message, self.passphrase)?;
        self.write(&frame).await?;
        self.last_identify = Some(Instant::now());
        Ok(true)
    }

    /// The next status the device sends, reconnecting and re-refreshing if the link drops.
    ///
    /// [`Session::recv`] does the reading, so every message of every frame comes out of here
    /// too. If the stream ends, this reconnects with backoff — `connect` tears down the dead
    /// link, marks state stale, and refreshes on success. A device that says nothing to that
    /// refresh leaves the state stale on the new link until its first report. Returns `Ok(None)`
    /// only when the reconnect itself fails within `connect_deadline`, so a caller looping on this
    /// can end cleanly instead of spinning forever.
    pub async fn next_status(&mut self) -> Result<Option<Message>, BleError> {
        loop {
            if self.notifications.is_none() {
                // No link yet: try to establish one. Nothing is queued behind a missing
                // stream, since tearing the link down clears the queue with it.
                self.connect().await?;
            }
            match self.recv().await {
                Some(m) => return Ok(Some(m)),
                None => {
                    // Link dropped: try to come back. `connect` tears down the dead
                    // link and marks state stale before it retries.
                    if self.connect().await.is_err() {
                        return Ok(None);
                    }
                }
            }
        }
    }

    /// Close the link and mark state stale.
    ///
    /// Best effort: the disconnect result is ignored because the point is to release the
    /// radio, and a link that refuses to close cleanly is dropped either way. After this,
    /// the session holds no link, `state().is_stale()` is true, and any write fails until
    /// `connect` opens a new one.
    ///
    /// Ends by giving the transport up to `close_grace` to finish what it still has in
    /// flight, so a caller that stops driving its runtime straight after this does not cut
    /// a connection the transport is taking back down.
    pub async fn close(&mut self) {
        self.settle_pace().await;
        if self.link.is_some() {
            // The last write is not cut off by the disconnect that follows it.
            self.wait_spacing().await;
        }
        if let Some(link) = self.link.take() {
            let _ = link.disconnect().await;
        }
        let _ = self.drop_link();
        self.transport
            .settle_for(self.advert.unit_id(), self.config.close_grace)
            .await;
    }

    /// Release the link, listen for the device's next advertisement for at most `window`, and
    /// key the session with the code that advertisement carries, for a caller that is about to
    /// `connect` again after the device refused the code it held.
    ///
    /// The listen is [`listen_afresh`], so an advertisement the adapter held from before the
    /// release is not taken for the device's word. Says whether a fresh advertisement was
    /// heard; when none was, the session keeps the code and the advertisement it had. A failed
    /// listen is the same as hearing nothing, since the connect that follows settles whether
    /// the device is there.
    pub async fn reread_code(&mut self, window: Duration) -> bool {
        let refused = self.passphrase;
        let unit = self.advert.unit_id();
        self.close().await;
        match listen_afresh(self.transport.as_ref(), unit, refused, window).await {
            Ok(Some(advert)) => {
                self.set_passphrase(advert.manufacturer.passphrase());
                self.advert = advert;
                true
            }
            _ => false,
        }
    }

    /// The error `connect` gives up with, once the transport has had up to `close_grace` to
    /// finish taking down the connection the abandoned attempt left it holding. A caller
    /// that quits on this error stops driving the runtime the transport's release runs on,
    /// so the wait happens here rather than after the error has been reported.
    async fn gave_up(&mut self, last: Option<BleError>) -> BleError {
        self.transport
            .settle_for(self.advert.unit_id(), self.config.close_grace)
            .await;
        no_connection(self.config.connect_deadline, last)
    }

    /// Sleep until `write_spacing` after the last write that went out. The time of that write
    /// is recorded when the link is handed the frame, so a call dropped during this sleep, or
    /// inside the link's own write, leaves the spacing for the next write as it was.
    ///
    /// Once that time has passed the future is ready at its first poll, so that nothing comes
    /// between a caller that has waited it out and its write. It borrows nothing of the session.
    fn wait_spacing(&mut self) -> impl Future<Output = ()> + Send + use<> {
        let until = self.last_write.map(|last| last + self.config.write_spacing);
        async move {
            if let Some(until) = until.filter(|until| *until > Instant::now()) {
                tokio::time::sleep_until(until).await;
            }
        }
    }

    /// Write one frame, once `write_spacing` has passed since the last one. Only one write is
    /// ever in flight because every caller reaches this through a `&mut self` method on
    /// `Session`. A write that fails tears the link down — the link and the notification
    /// stream are cleared and the state is marked stale — and reports the transport's own
    /// error, so a caller never keeps talking to a link the radio has already given up on.
    ///
    /// A write counts from the moment the link has the frame, and again from the moment the
    /// link returns: a call dropped inside the link's own write may still have sent the frame.
    async fn write(&mut self, frame: &[u8]) -> Result<(), BleError> {
        self.wait_spacing().await;
        let written = match self.link.as_ref() {
            Some(link) => {
                self.last_write = Some(Instant::now());
                link.write(frame).await
            }
            None => return Err(BleError::Connection("not connected".into())),
        };
        if let Err(e) = written {
            let _ = self.drop_link();
            return Err(e);
        }
        self.last_write = Some(Instant::now());
        Ok(())
    }

    /// Queue messages for a caller, dropping the oldest past `PENDING_CAP`. The first drop of
    /// a run says so on stderr; the run lasts until the queue empties.
    fn queue_pending(&mut self, messages: impl IntoIterator<Item = Message>) {
        self.pending.extend(messages);
        let excess = self.pending.len().saturating_sub(PENDING_CAP);
        if excess == 0 {
            return;
        }
        self.pending.drain(..excess);
        if !self.overflowing {
            self.overflowing = true;
            #[cfg(test)]
            {
                self.overflow_runs += 1;
            }
            crate::log::line(
                crate::log::LogLevel::Warn,
                &format!("{PENDING_CAP} unread messages are queued; dropping the oldest"),
            );
        }
    }

    /// Read statuses until every function the profile names has reported, until a `drain_idle` gap
    /// with nothing new, or until `drain_bound` has passed: any of the three means the burst is
    /// over. Returns `true` instead when the notification stream ended: the link is gone.
    ///
    /// The full set is the only ending a device that talks on its own ever reaches: meters
    /// following the music report several times a second with no quiet gap, and waiting for one
    /// would hold a snapshot back for as long as the music played. Whichever ending arrives,
    /// everything read on the way is folded into state.
    async fn drain(&mut self) -> bool {
        let bound = tokio::time::Instant::now() + self.config.drain_bound;
        let mut awaited = self.awaited();
        // An empty set has nothing left to wait for from the very first notification, so
        // checking it unguarded would end the burst there rather than on anything the device
        // did; guarding it here means a profile that lists nothing instead waits for the gap.
        let complete_is_an_ending = !awaited.is_empty();
        loop {
            let left = bound.saturating_duration_since(tokio::time::Instant::now());
            if left.is_zero() {
                return false;
            }
            if self.flush_replies().await.is_err() {
                return true;
            }
            let Some(notes) = self.notifications.as_mut() else {
                return false;
            };
            // `notes.next()` is cancel-safe, so dropping it on a timeout loses nothing.
            match tokio::time::timeout(self.config.drain_idle.min(left), notes.next()).await {
                Ok(Some(bytes)) => {
                    let Some(notification) = self.fold(&bytes) else {
                        continue;
                    };
                    for message in &notification.messages {
                        awaited.remove(&message.id);
                    }
                    if complete_is_an_ending && awaited.is_empty() {
                        // Everything the profile names answered the refresh.
                        self.accepted = !self.state.passphrase_rejected();
                        return false;
                    }
                }
                Ok(None) => return true, // stream ended
                Err(_) => return false,  // the quiet gap, or the bound: burst over
            }
        }
    }

    /// Every function a refresh is waiting to hear: the profile's controls, and its tone
    /// control's mode, loudness and the three parameters of each of its bands.
    fn awaited(&self) -> BTreeSet<FunctionId> {
        let mut ids: BTreeSet<FunctionId> = self.profile.controls.iter().map(|c| c.id).collect();
        if let Some(eq) = &self.profile.eq {
            ids.insert(eq.mode_id());
            ids.insert(eq.loudness_id());
            for band in 0..eq.bands.len() {
                for param in [EqParam::Frequency, EqParam::Gain, EqParam::Q] {
                    if let Some(id) = eq.band_id(band, param) {
                        ids.insert(id);
                    }
                }
            }
        }
        ids
    }

    /// Decode one notification frame and fold it into `state`, handing back the decoded
    /// notification so a caller can also inspect its messages. Returns `None`, after
    /// counting the failure, when the frame could not be decoded at all.
    fn fold(&mut self, bytes: &[u8]) -> Option<Notification> {
        match decode_notification(bytes) {
            Ok(mut n) => {
                if self.reads_aliases {
                    for m in &mut n.messages {
                        m.id = self.profile.read_as(m.id);
                    }
                }
                self.leave_out_strangers(&mut n);
                self.cancel_guard(&n);
                self.state.apply_notification(&n);
                self.queue_auto_off_replies(&n);
                self.follow_power(&n);
                self.follow_echoes(&n);
                self.follow_pace(&n.messages);
                self.count_burst(&n);
                self.follow_firmware(&n);
                Some(n)
            }
            Err(_) => {
                self.state.note_decode_error();
                None
            }
        }
    }

    /// Take out of `n` the messages of functions the profile does not name once
    /// [`UNNAMED_CAP`] others are kept, counting them as dropped: nothing downstream (the state,
    /// a caller of [`Session::recv`]) ever sees them. The first one is said in the log.
    fn leave_out_strangers(&mut self, n: &mut Notification) {
        let profile = &self.profile;
        let strangers = &mut self.strangers;
        let before = n.messages.len();
        n.messages.retain(|m| {
            if m.id == PASSPHRASE_REJECTED
                || profile.reports_back(m.id)
                || m.id
                    .as_slice()
                    .starts_with(&[FIRMWARE_FAMILY, FIRMWARE_VERSION_QUERY])
                || strangers.contains(&m.id)
            {
                return true;
            }
            strangers.len() < UNNAMED_CAP && strangers.insert(m.id)
        });
        let left_out = before - n.messages.len();
        if left_out == 0 {
            return;
        }
        self.state.note_dropped(left_out);
        if !self.strangers_told {
            self.strangers_told = true;
            crate::log::line(
                crate::log::LogLevel::Warn,
                &format!(
                    "the device reports more than {UNNAMED_CAP} functions its profile does not \
                     name; the rest are ignored"
                ),
            );
        }
    }

    /// Queue the write that turns each `auto_off` readout this notification reports on back
    /// off. The app does the same with the amplifiers' temperature reporting: a device that
    /// sends it on expects to be told to stop. A device that reports it on again once it was
    /// answered is answered again, and one that reports it off is left alone. A readout has one
    /// reply waiting at most, which answers every report read before it goes out: a device cannot
    /// make the queue longer than the profile has such readouts.
    fn queue_auto_off_replies(&mut self, n: &Notification) {
        if self.state.passphrase_rejected() {
            return;
        }
        for m in &n.messages {
            let Some(control) = self.profile.control_by_id(m.id) else {
                continue;
            };
            if !control.auto_off
                || !control.reads_true(&m.value)
                || self.replies.iter().any(|reply| reply.id == control.id)
            {
                continue;
            }
            self.replies
                .push_back(Message::command(control.id, Value::Bool(false)));
        }
    }

    /// Write the queued `auto_off` replies, each encoded with the passphrase held now, with the
    /// raw write, so they wait on no echo and never recurse into `set`. A reply leaves the queue
    /// as soon as the link has taken it. Each write waits out the write spacing first; one that
    /// fails tears the link down and reports the transport's error.
    async fn flush_replies(&mut self) -> Result<(), BleError> {
        while let Some(reply) = self.replies.front() {
            let Ok(frame) = encode_command(reply, self.passphrase) else {
                self.replies.pop_front();
                continue;
            };
            self.write(&frame).await?;
            self.replies.pop_front();
        }
        Ok(())
    }

    /// Follow the device's power state through one notification, and owe it a refresh for each
    /// change back to on: until a function reports again, what it reads is from before. Nothing is
    /// owed to a device that has refused the passphrase, and a refusal in this notification cancels
    /// what an earlier one owed.
    fn follow_power(&mut self, n: &Notification) {
        if self.state.passphrase_rejected() {
            self.refresh_due = false;
            self.ask_due = false;
            self.burst = None;
        }
        let Some(rule) = PowerRule::of(&self.profile) else {
            return;
        };
        for m in &n.messages {
            self.unsaid.remove(&m.id);
            if self.power.observe(rule, m) && !self.state.passphrase_rejected() {
                self.refresh_due = true;
                self.unsaid = self.awaited();
            }
        }
    }

    /// Write the refresh the session owes, if any, and start counting the burst it brings.
    ///
    /// Nothing is written while the device has refused the passphrase or there is no link, and
    /// what was owed is forgotten. The burst is armed before the write, and the refresh stays
    /// owed until the link has returned: a call dropped inside the link's own write may have
    /// sent the frame, and loses neither the burst nor the refresh. Waits out the write spacing
    /// first; a write that fails tears the link down and reports the transport's error.
    ///
    /// Ends with [`Session::ask_firmware`], which writes the next firmware ask when its time has
    /// come.
    async fn flush_refresh(&mut self) -> Result<(), BleError> {
        self.write_owed_refresh().await?;
        self.fire_second_ask();
        if self.ask_due {
            self.write_refresh(true).await?;
        }
        self.flush_pace().await?;
        self.ask_firmware().await
    }

    /// The part of [`Session::flush_refresh`] a command waits for: a [`Session::set`] leaves the
    /// refresh a caller asked for, and the firmware ask, to the next read.
    async fn write_owed_refresh(&mut self) -> Result<(), BleError> {
        self.fire_guard();
        match self.refresh_due {
            true => self.write_refresh(false).await,
            false => Ok(()),
        }
    }

    /// Write one refresh, which answers whatever the session owes; `asked` says that only a
    /// caller's ask set it off.
    async fn write_refresh(&mut self, asked: bool) -> Result<(), BleError> {
        let sendable = !self.state.passphrase_rejected() && self.link.is_some();
        let frame = encode_command(&refresh_message(), self.passphrase);
        if let (true, Ok(frame)) = (sendable, frame) {
            self.wait_spacing().await;
            self.expect_burst(asked);
            self.guard = None;
            self.write(&frame).await?;
        }
        self.refresh_due = false;
        self.ask_due = false;
        Ok(())
    }

    /// When [`Session::recv`] must wake for a timed write: the firmware ask, the recall guard, the
    /// second ask for the volume or a write a device that takes its time was not ready for,
    /// whichever falls due first.
    fn next_wake(&self) -> Option<Instant> {
        let guard = self.guard.as_ref().map(|guard| guard.due);
        let timed = [
            self.firmware_wake(),
            guard,
            self.ask_once_more,
            self.pace_wake(),
        ];
        timed.into_iter().flatten().min()
    }

    /// The control id a status on `id` is read as: see [`Profile::read_as`], which a profile
    /// whose controls read no extra ids is not asked.
    fn read_as(&self, id: FunctionId) -> FunctionId {
        if self.reads_aliases {
            self.profile.read_as(id)
        } else {
            id
        }
    }

    /// Tear the link down: clear the link, the notification stream and whatever was queued
    /// for a caller or for the device, mark state stale, and return the error callers report
    /// for a link that is no longer usable. The queue goes because the next `connect`
    /// refreshes: its burst is the snapshot, and a message from the link that just died would
    /// arrive behind it.
    fn drop_link(&mut self) -> BleError {
        self.link = None;
        self.notifications = None;
        self.pending.clear();
        self.overflowing = false;
        self.replies.clear();
        self.refresh_due = false;
        self.ask_due = false;
        self.ask_once_more = None;
        self.burst = None;
        self.last_identify = None;
        self.firmware_asked = None;
        self.firmware_next = None;
        self.firmware_needs_proof = false;
        self.guard = None;
        self.unsaid.clear();
        self.on_way.clear();
        self.paced.clear();
        self.last_heard = None;
        self.state.set_stale(true);
        BleError::Connection("link closed".into())
    }
}

/// What a profile is chosen by: the product id and the firmware build `advert` carries.
fn identity(advert: &Advertisement) -> (u16, u16) {
    (advert.manufacturer.product_id, advert.firmware_build())
}

/// Whether any control of `profile` reads ids besides its own.
fn has_reads(profile: &Profile) -> bool {
    profile.controls.iter().any(|c| !c.reads.is_empty())
}

/// The command that asks a device to report everything: function 1, with no value.
fn refresh_message() -> Message {
    Message::command(FunctionId::one(1), Value::Data(vec![]))
}

/// The error `connect` reports once its deadline passes, naming the transport's last
/// failure when there was one to name.
fn no_connection(deadline: Duration, last: Option<BleError>) -> BleError {
    match last {
        Some(e) => BleError::Connection(format!("no connection within {deadline:?}: {e}")),
        None => BleError::Connection(format!("no connection within {deadline:?}")),
    }
}

/// The least the level may read for a press of `by` steps to be written as `step`, worked out while
/// the level was known to be at `from` or on its way there. A press up goes on top of the steps on
/// their way, above `from`. Those of a press down are what `from` is; its `step` may be one
/// somebody named who saw the level higher, and is written only where it lowers the level.
fn pressed_on(from: i64, by: i64, step: i64) -> i64 {
    match by > 0 {
        true => from.max(step.saturating_sub(by)),
        false => from.max(step.saturating_add(1)),
    }
}

/// Have the command `message` of a level name raw step `raw`.
fn rewrite(message: &mut Message, raw: i64) -> Result<(), BleError> {
    message.value = Value::from_text(message.value.value_type(), &raw.to_string())?;
    Ok(())
}

/// Whether two values are the same number, whatever their wire types: a boolean counts as 0 or
/// 1 and an integer by its value, so a unit that reports a control in another width than the
/// profile writes it in still confirms the write. Other values must be equal.
fn same_value(a: &Value, b: &Value) -> bool {
    let widen = |v: &Value| match v {
        Value::Bool(on) => Some(i64::from(*on)),
        other => other.as_i64(),
    };
    match (widen(a), widen(b)) {
        (Some(x), Some(y)) => x == y,
        _ => a == b,
    }
}

#[cfg(test)]
mod tests;
