// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The MQTT client: one task beside the device actors that publishes every device the daemon
//! holds to the broker `[mqtt]` names, announced for Home Assistant's discovery.
//!
//! It reads each device only through its actor's feed. It publishes: the device's availability
//! as the link comes and goes, a discovery config per exposed control once the device has been
//! seen, the state JSON on a changed reading (at most every [`STATE_EVERY`]), the meters
//! JSON (at most every [`METERS_EVERY`]) and the diagnostics: the signal strength with its
//! source and time, and the firmware builds the device has reported. A device removed from the
//! configuration has every retained topic of its own cleared — including any discovery config an
//! earlier run left under it that no control announces any more — so its entities leave Home
//! Assistant.
//!
//! A stop (the daemon's own, or a reload that disables the bridge or changes its section)
//! publishes `offline` for every device and for the bridge before disconnecting. A daemon that
//! dies without one leaves the broker to publish the bridge's last will, also `offline`.
//!
//! When a message too large to read on a command topic has ended the connection twice in a row,
//! the bridge takes no more commands until it is started again: the entities that take commands
//! say unavailable, the rest goes on being published, and [`Bridge::status`] says why.
//!
//! With `commands = true` it also subscribes to each device's command topics and writes what
//! arrives there through the device's actor as a `set` request: parsed against the device's
//! profile, volume capped at `max_volume_db`, then the actor's own validation and refusals; the
//! identify button's press is not a control and goes to the unit as its own command. Each
//! command goes to the device's writer ([`crate::writer`]), which keeps one write in flight per
//! control with the latest waiting behind it, holds tone-control writes during a recall and
//! sends in the order the commands arrived; the writer switches a band written while the tone
//! control reads Flat to EQ ([`crate::writer::Options::flat_to_eq`]). A volume command climbs
//! above three quarters of the range rather than jumping ([`crate::writer::Writer::glide`]).
//! Writes handed to a writer before a bridge stop still reach the device afterwards: the stop
//! does not take them back.
//!
//! A device with a tone control also gets a preset select, the loudness strength and every
//! band's gain, frequency and Q (see `svolder_mqtt::eq`). The select offers the presets that
//! fit the device, which the daemon hands over at start and again on every reload; recalling
//! one sends the writes [`crate::recall`] plans, in order, as one write under the select's key.
//!
//! The computer is a unit of its own, named by its host ([`svolder_mqtt::computer`]): the EQ, the
//! stages beside it, the levels and the path to the DAC, published while the host reports an EQ and
//! followed through its view ([`ComputerLink`]). Its commands are never acted on when retained, and
//! an ON with nothing kept to apply leaves the EQ off and says why in the log.
//!
//! The scenes are a select to recall one and a text to save the current settings, on the computer's
//! device ([`scenes`]), followed through the daemon's view ([`ScenesLink`]).
//!
//! A command for the computer or for the scenes starts as it arrives; when many are unanswered the
//! next wait in a line that keeps only the newest of each control or scene ([`mod@line`]). The tube
//! amount and the loudness strength keep one write out at a time, of the newest value.
//!
//! The task's work is written in six children, each an `impl BridgeTask` block; this file holds
//! the handle ([`Bridge`]) and the types they share:
//! - [`commands`]: a message from the broker, parsed into a write, and the end of that write.
//! - [`computer`]: the computer's entities and the commands on them.
//! - [`connection`]: the task's loop and its farewell.
//! - [`scenes`]: the scene select and text.
//! - [`discovery`]: following the devices and presets, subscriptions, clearing a device.
//! - [`state`]: marking devices changed and publishing availability, configs, state, meters and
//!   diagnostics.

mod commands;
mod computer;
mod connection;
mod discovery;
mod line;
mod scenes;
mod state;

use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use svolder_ipc::config::MqttConfig;
use svolder_ipc::{MqttProblem, MqttStatus};
use svolder_mqtt::computer::Computer;
use svolder_mqtt::{Client, Link, Settings, Trouble, topics};
use svolder_profiles::Profile;
use svolder_profiles::tone::preset::Preset;
use svolder_proto::FunctionId;
use tokio::sync::{mpsc, oneshot, watch};
use tokio::task::{JoinHandle, JoinSet};
use tokio::time::Instant;

use crate::device::{DeviceHandle, Feed};
use crate::host::EqSwitch;
use crate::log;
use crate::writer::{Outcome, Planned, Writer};

/// The environment variable whose value, when set and not empty, is the broker password in
/// place of the config's `password`.
const PASSWORD_VAR: &str = "SVOLDER_MQTT_PASSWORD";

/// The shortest time between two state publishes: a burst of readings — a knob turned, a
/// refresh after a connect — is one publish of where it ended.
const STATE_EVERY: Duration = Duration::from_millis(100);
/// The shortest time between two meters publishes of one device.
const METERS_EVERY: Duration = Duration::from_secs(1);
/// The longest a stop waits for the broker to take the last words before it disconnects
/// regardless.
const STOP_WITHIN: Duration = svolder_ipc::BRIDGE_STOP_BOUND.saturating_sub(Duration::from_secs(1));

/// What the bridge reaches the computer's EQ through: the host's view as it changes, and what
/// changes the EQ and the stages beside it.
#[derive(Clone)]
pub struct ComputerLink {
    /// The host's view.
    pub view: watch::Receiver<svolder_ipc::host::HostView>,
    /// Takes the changes.
    pub switch: Arc<dyn EqSwitch>,
    /// Makes the slow hold on the route reads the bridge keeps while the computer's entities are
    /// published (one `pw-dump` every 30 s); `None` where nothing reads a route.
    pub slow: Option<crate::host::SlowHolds>,
    /// The daemon's scenes, when it serves them: the select and the text are announced only with
    /// this.
    pub scenes: Option<ScenesLink>,
}

/// What the bridge reaches the daemon's scenes through: the view as it changes, and the desk the
/// scene requests go to.
#[derive(Clone)]
pub struct ScenesLink {
    /// The scenes' view.
    pub view: watch::Receiver<svolder_ipc::socket::protocol::ScenesView>,
    /// Takes a scene request as the MQTT client's.
    pub desk: Arc<dyn SceneDesk>,
}

/// Where a scene request from the bridge goes: the daemon's own request handling, as the MQTT
/// client.
#[async_trait::async_trait]
pub trait SceneDesk: Send + Sync {
    /// Answer one scene operation the way the daemon answers it for any front end.
    async fn request(&self, op: svolder_ipc::socket::protocol::SceneOp) -> svolder_ipc::Response;
}

/// Where Linux keeps the host name.
pub const HOSTNAME_FILE: &str = "/proc/sys/kernel/hostname";

/// The host name the computer's Home Assistant device and ids are made from when the file holds
/// none.
const FALLBACK_HOSTNAME: &str = "localhost";

/// The host name in `path`, trimmed; `localhost` (with a log line) when the file is unreadable or
/// empty.
pub fn read_hostname(path: &std::path::Path) -> String {
    match std::fs::read_to_string(path) {
        Ok(text) if !text.trim().is_empty() => text.trim().to_string(),
        Ok(_) => {
            log::info(&format!(
                "mqtt: {} is empty; this computer is named {FALLBACK_HOSTNAME} in Home Assistant",
                path.display()
            ));
            FALLBACK_HOSTNAME.to_string()
        }
        Err(why) => {
            log::info(&format!(
                "mqtt: cannot read {}: {why}; this computer is named {FALLBACK_HOSTNAME} in \
                 Home Assistant",
                path.display()
            ));
            FALLBACK_HOSTNAME.to_string()
        }
    }
}

/// The daemon's end of a running bridge.
pub struct Bridge {
    /// The section the bridge was started from.
    config: MqttConfig,
    ops: mpsc::UnboundedSender<Op>,
    /// Where the connection stands, as the client reports it.
    link: watch::Receiver<Link>,
    /// Why no command is taken, once the task has given up on them.
    commands_off: Arc<OnceLock<String>>,
    task: JoinHandle<()>,
}

/// What the daemon asks of the bridge's task.
enum Op {
    /// The devices the daemon now holds.
    Devices(Vec<Arc<DeviceHandle>>),
    /// The user's presets as the configuration now holds them.
    Presets(Vec<Preset>),
    /// Forget every device but the units kept, then say `offline` for the ones kept and for
    /// the bridge, disconnect, and answer.
    Stop {
        keep: BTreeSet<String>,
        done: oneshot::Sender<()>,
    },
}

impl Bridge {
    /// Start the bridge `config` describes, publishing `devices`, or `None` when the section
    /// does not turn one on — in which case nothing opens a socket to anything. `socket` is
    /// the one the daemon serves on, which the default client id is made from.
    pub fn start(
        config: &MqttConfig,
        devices: Vec<Arc<DeviceHandle>>,
        presets: Vec<Preset>,
        computer: Option<ComputerLink>,
        socket: &std::path::Path,
        hostname: &str,
    ) -> Option<Bridge> {
        if !config.enabled {
            return None;
        }
        let host = config.host.clone()?;
        let me = Computer::new(hostname);
        let settings = Settings {
            host,
            port: config.port,
            client_id: svolder_mqtt::client::client_id(config.client_id.as_deref(), socket),
            username: config.username.clone(),
            password: password(std::env::var(PASSWORD_VAR).ok(), config.password.as_deref()),
            availability: topics::bridge_availability(&config.base_topic, me.id()),
        };
        if settings.username.is_none() && settings.password.is_some() {
            log::warn(
                "mqtt: a password with no username is not sent; MQTT 3.1.1 carries a password \
                 only with a username",
            );
        }
        log::info(&format!(
            "mqtt: connecting to {} as {}, {}",
            address(&settings.host, settings.port),
            settings.client_id,
            match config.commands {
                true => "taking commands",
                false => "read-only",
            }
        ));
        let (client, events) = Client::start(settings);
        let link = client.watch_link();
        let (ops, ops_rx) = mpsc::unbounded_channel();
        let (changes_tx, changes) = mpsc::unbounded_channel();
        let commands_off = Arc::new(OnceLock::new());
        let mut task = BridgeTask {
            commands_off: Arc::clone(&commands_off),
            config: config.clone(),
            client,
            devices: BTreeMap::new(),
            changes_tx,
            writes: JoinSet::new(),
            flush_at: None,
            last_flush: None,
            last_lost: None,
            retained_commands: BTreeSet::new(),
            foreign: BTreeSet::new(),
            computer_line: line::Line::default(),
            scene_line: line::Line::default(),
            identifying: BTreeSet::new(),
            presets,
            computer: None,
            scenes: None,
            me,
        };
        if config.commands {
            // A run that ended without a stop may have left it saying `offline`.
            let topic = topics::commands_availability(&config.base_topic, task.me.id());
            task.client.clear(topic);
        }
        if let Some(link) = computer {
            let scenes = link.scenes.clone();
            task.follow_computer(link);
            if let Some(scenes) = scenes {
                task.follow_scenes(scenes);
            }
        }
        let task = tokio::spawn(task.run(events, ops_rx, changes));
        let bridge = Bridge {
            config: config.clone(),
            ops,
            link,
            commands_off,
            task,
        };
        bridge.devices(devices);
        Some(bridge)
    }

    /// Where the bridge stands, as `version` reports it: connecting, with the whole seconds
    /// until the next attempt while it waits between attempts, in trouble when the last attempt
    /// failed in a way that has words, or connected.
    pub fn status(&self) -> MqttStatus {
        let host = self.config.host.clone().unwrap_or_default();
        let port = self.config.port;
        let link = *self.link.borrow();
        let (trouble, retry_in_secs) = match link {
            Link::Connected => {
                return MqttStatus::Connected {
                    host,
                    port,
                    commands: self.config.commands,
                    commands_off: self.commands_off.get().cloned(),
                };
            }
            Link::Connecting { after } => (after, None),
            Link::Waiting { retry_at, trouble } => {
                let left = retry_at.saturating_duration_since(Instant::now());
                let secs = left.as_secs() + u64::from(left.subsec_nanos() > 0);
                (Some(trouble), Some(secs))
            }
        };
        match trouble.and_then(|trouble| problem(trouble, port)) {
            Some(problem) => MqttStatus::Trouble {
                host,
                port,
                problem,
                retry_in_secs,
            },
            None => MqttStatus::Connecting {
                host,
                port,
                retry_in_secs,
            },
        }
    }

    /// The section this bridge runs with.
    pub fn config(&self) -> &MqttConfig {
        &self.config
    }

    /// Publish exactly `devices` from now on: a device new to the list is announced, one that
    /// left it has its retained topics cleared.
    pub fn devices(&self, devices: Vec<Arc<DeviceHandle>>) {
        let _ = self.ops.send(Op::Devices(devices));
    }

    /// Offer `presets`, the user's own as the configuration now holds them, from now on: a
    /// device's preset select is announced again with the options they make, and its state
    /// published again.
    pub fn presets(&self, presets: Vec<Preset>) {
        let _ = self.ops.send(Op::Presets(presets));
    }

    /// Stop the bridge, keeping `devices`: every device it publishes that is not among them
    /// has its topics cleared as if it had been taken out of the file, then `offline` goes out
    /// for each one kept and for the bridge, and it disconnects — taking no longer than
    /// [`svolder_ipc::BRIDGE_STOP_BOUND`].
    pub async fn stop(self, devices: &[Arc<DeviceHandle>]) {
        let keep = devices
            .iter()
            .map(|handle| handle.feed.borrow().unit.clone())
            .collect();
        let (done, stopped) = oneshot::channel();
        if self.ops.send(Op::Stop { keep, done }).is_ok() {
            let _ = tokio::time::timeout(svolder_ipc::BRIDGE_STOP_BOUND, stopped).await;
        }
    }
}

impl Drop for Bridge {
    fn drop(&mut self) {
        self.task.abort();
    }
}

/// The broker password: `from_env`, [`PASSWORD_VAR`]'s value, when it names one, else the
/// config's.
fn password(from_env: Option<String>, configured: Option<&str>) -> Option<String> {
    from_env
        .filter(|p| !p.is_empty())
        .or_else(|| configured.map(str::to_string))
}

/// The port MQTT over TLS conventionally uses, which svolder does not speak.
const TLS_PORT: u16 = 8883;

/// The words-bearing problem a failed attempt on `port` comes to, or `None` for a failure that
/// has none. A broker that accepts and then closes the connection on the TLS port is a TLS
/// port spoken to in plain text; elsewhere it is simply not usable.
fn problem(trouble: Trouble, port: u16) -> Option<MqttProblem> {
    match trouble {
        Trouble::LoginRefused => Some(MqttProblem::Refused),
        Trouble::Dropped if port == TLS_PORT => Some(MqttProblem::Tls),
        Trouble::Unreachable | Trouble::Dropped => Some(MqttProblem::Unreachable),
        Trouble::Other => None,
    }
}

/// `host:port`, the way the log and `daemon status` name the broker.
fn address(host: &str, port: u16) -> String {
    format!("{host}:{port}")
}

/// The bridge's own task and everything it keeps.
struct BridgeTask {
    /// Set, with why, when the bridge stops taking commands; shared with [`Bridge::status`].
    commands_off: Arc<OnceLock<String>>,
    config: MqttConfig,
    client: Client,
    /// Every device published, by unit id.
    devices: BTreeMap<String, PublishedDevice>,
    /// Where each device's feed watcher says a device changed, by unit id.
    changes_tx: mpsc::UnboundedSender<String>,
    /// The writes handed to the devices' writers, each coming back as a recall's plan or a
    /// write's end.
    writes: JoinSet<WriteOutcome>,
    /// When the devices marked dirty are published next.
    flush_at: Option<Instant>,
    /// When they were last published.
    last_flush: Option<Instant>,
    /// Why the last attempt to reach the broker failed, so a repeat of it is logged quietly.
    last_lost: Option<String>,
    /// The command topics a retained command was found on and ignored, each said once, up to
    /// [`commands::REMEMBERED_MAX`].
    retained_commands: BTreeSet<String>,
    /// The discovery topics found under the devices that no config of this run is on, taken for
    /// clearing, up to [`commands::REMEMBERED_MAX`].
    foreign: BTreeSet<String>,
    /// The commands to the computer's switches, and those on the scenes.
    computer_line: line::Line,
    scene_line: line::Line,
    /// The units with an identify press not answered yet: another press for one is dropped.
    identifying: BTreeSet<String>,
    /// The user's presets, from which each device's fitting ones are chosen.
    presets: Vec<Preset>,
    /// The computer's EQ, when the daemon hands the bridge one.
    computer: Option<computer::Published>,
    /// The daemon's scenes, when it hands the bridge them.
    scenes: Option<scenes::Published>,
    /// This computer as Home Assistant sees it: the host name its topics and ids carry.
    me: Computer,
}

/// What a write handed to a device's writer comes back as.
#[allow(
    clippy::large_enum_variant,
    reason = "an outcome is made once per write and moved once"
)]
enum WriteOutcome {
    /// A recall started: its control, and its plan or why there is none.
    Planned(Control, Planned),
    /// A write ended: its control, and how it ended.
    Written(Control, Outcome),
    /// A press of a volume button ended: the button, and how it ended.
    Pressed(Control, Outcome),
    /// A recall a later pick replaced before it started, or a tube amount or loudness strength
    /// a newer value replaced before its turn came.
    Replaced,
    /// A command to the computer ended: what it asked, as a phrase for the log, and how it ended.
    Computer(String, Result<(), String>),
    /// [`WriteOutcome::Computer`] for a tube amount or a loudness strength, which take no place
    /// in the bridge's line of the computer's commands.
    Number(String, Result<(), String>),
    /// A command to the computer or the scenes panicked, which the daemon's own output tells of.
    Lost,
    /// A scene command ended: the daemon's answer to it.
    Scene(scenes::SceneAnswer),
}

/// One control of one device: its unit id and its profile key.
type Control = (String, String);

/// A command ready for a device's actor, as a `set` or an `eq mode` request carries it.
#[derive(Debug, Clone, PartialEq)]
enum WriteRequest {
    /// `set <key> <value>`.
    Set { key: String, value: String },
    /// `eq mode <mode>`.
    EqMode { mode: String },
    /// `eq set <band> <param> <value>`, the band counted from 1.
    EqBand {
        band: usize,
        param: &'static str,
        value: f64,
    },
    /// The loudness strength, as the tone screen writes it: through the profile's control on
    /// that function when it has one, else as a raw `u8`.
    Loudness {
        key: Option<String>,
        id: FunctionId,
        raw: u8,
    },
    /// Recall the preset of this name.
    Preset { name: String },
    /// Recall this slot of the device's own.
    Slot { slot: u8 },
    /// Apply the built-in setting of this name.
    Setting { name: String },
    /// Ask the unit to show itself (the identify button's press).
    Identify,
}

/// What a device's discovery configs were built from.
struct ConfigsFrom {
    profile: Arc<Profile>,
    name: String,
    firmware: Option<u16>,
    /// The preset names the select offered, in order.
    presets: Vec<String>,
}

/// One device the bridge publishes, and what it has published for it.
struct PublishedDevice {
    feed: watch::Receiver<Feed>,
    /// Where the device's writes go: its writer.
    writer: Writer,
    /// The task that turns a change of the feed into a message on `changes_tx`.
    watcher: JoinHandle<()>,
    /// Whether the feed has changed since the device was last published.
    dirty: bool,
    /// The availability last published: `true` for `online`.
    available: Option<bool>,
    /// What the discovery configs were last built from: the profile, the name and the
    /// firmware. Built again only when one of them changes. The profile is held, not just
    /// its address, so a profile freed and another allocated where it was is never taken
    /// for the same one.
    configs_from: Option<ConfigsFrom>,
    /// Every discovery config published, by topic.
    configs: BTreeMap<String, String>,
    /// Discovery configs found on the broker under this device before its profile was known,
    /// to clear once it is if no control announces them.
    leftovers: BTreeSet<String>,
    /// The state JSON last published.
    state: Option<String>,
    /// The diagnostic topics' payloads last published (the signal and its attributes, the
    /// firmware builds), by topic. A topic is there only once its value was known.
    diagnostics: BTreeMap<String, String>,
    /// The meters JSON last published, and when.
    meters: Option<(String, Instant)>,
    /// Why the last press of a volume button was refused, if it was: said once for a run of them.
    refused: Option<String>,
}

/// Tell the bridge each time one device's feed or its recall memory changes, until either goes
/// or the bridge does.
async fn watch_feed(
    mut feed: watch::Receiver<Feed>,
    mut recalled: watch::Receiver<Option<String>>,
    unit: String,
    changes: mpsc::UnboundedSender<String>,
) {
    // A closed memory watch only stops that arm: the feed goes on being followed, and the
    // feed's end is the device's.
    let mut memory_open = true;
    loop {
        tokio::select! {
            changed = feed.changed() => if changed.is_err() { return },
            changed = recalled.changed(), if memory_open => {
                if changed.is_err() {
                    memory_open = false;
                    continue;
                }
            }
        }
        if changes.send(unit.clone()).is_err() {
            return;
        }
    }
}

/// Tell the bridge `what` each time `view` changes, until the view or the bridge goes.
async fn watch_view<T>(
    mut view: watch::Receiver<T>,
    what: String,
    changes: mpsc::UnboundedSender<String>,
) {
    while view.changed().await.is_ok() {
        if changes.send(what.clone()).is_err() {
            return;
        }
    }
}

/// Wait until `at`; the caller only polls this with a deadline in hand.
async fn sleep_until(at: Option<Instant>) {
    match at {
        Some(at) => tokio::time::sleep_until(at).await,
        None => std::future::pending().await,
    }
}

#[cfg(test)]
mod tests;
