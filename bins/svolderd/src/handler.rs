// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Request routing: the `Handler` the IPC server calls, one device actor per request.

use std::path::PathBuf;
use std::sync::{Arc, RwLock};
use std::time::Duration;

use futures::StreamExt;
use futures::stream::{self, BoxStream};
use svolder_ble::Transport;
use svolder_host::Button;
use svolder_ipc::config::{DeviceConfig, HostConfig, McpConfig, MqttConfig, WebConfig};
use svolder_ipc::host::FrameView;
use svolder_ipc::{
    Config, Event, Handler, MAX_SCAN_WINDOW, MqttStatus, NO_DEVICES_CONFIGURED, Request, Response,
    ScanEntry,
};
use svolder_profiles::Registry;
use svolder_profiles::tone::preset::Preset;
use tokio::sync::oneshot;
use tokio_stream::wrappers::WatchStream;

use self::autoeq::AutoEqService;
use self::speakers::SpeakersService;
pub use self::speakers::pin_from_state;
pub(crate) use self::speakers::room_of;
use self::walk::WalkService;
use crate::device::{self, Command, DeviceHandle, Refused};
use crate::fleet::DaemonFleet;
use crate::host::{FramesEvent, HostMode, HostService};
use crate::http_slot::Slot;
use crate::locks::{locked, read, written};
use crate::log;
use crate::mcp::McpServer;
use crate::mcp::tools::Floors;
use crate::mqtt_bridge::Bridge;
use crate::scanner::Scanner;
use crate::web::WebServer;
use crate::writer::{Mode, Options, Origin, Outcome};
use svolder_ipc::{
    CODE_LINK, CODE_NOT_FOUND, CODE_TIMEOUT, CODE_USAGE, JOB_STOP_BOUND, Reason, WRITE_SETTLE_BOUND,
};

/// What a reload needs to move the daemon to another adapter.
struct AdapterSwitch {
    /// What the actors and the scanner hold, pointed at the adapter in use.
    switch: Arc<svolder_ble::SwitchableTransport>,
    /// Opens the next one.
    open: crate::transport::Opener,
    /// Whether the command line named the adapter, which the file then cannot change.
    pinned: bool,
    /// The adapter as it was last asked for: `None` for the first one.
    current: tokio::sync::Mutex<Option<String>>,
}

/// The longest a reload waits for Bluetooth to say where the address of the adapter in use is
/// now: shorter than a configuration write waits for its reload, so that a Bluetooth that answers
/// nothing holds back neither that answer nor the rest of the file.
const LOOK_BOUND: Duration = Duration::from_secs(3);

/// What a reload that meets the daemon's stop says.
const STOPPING: &str = "the daemon is stopping";

/// The longest a request waits for an actor, and for a write, the time it spends in the writer's
/// line behind other writes or a recall too. An actor answers a command it cannot carry out
/// rather than holding it, so this only ever fires for one that is genuinely stuck or a line
/// that is long; a write that times out may still reach the device afterwards.
pub(crate) const ACTOR_DEADLINE: Duration = svolder_ipc::COMMAND_DEADLINE;
/// What an actor is given beyond [`svolder_ble::FAREWELL_BOUND`] to finish closing: the
/// disconnect itself and the write spacing before it.
const SHUTDOWN_MARGIN: Duration = svolder_ipc::ACTOR_STOP_MARGIN;
/// The longest the daemon waits for one actor to close its session as it exits. An actor asked
/// to stop mid-connect spends up to the farewell bound reclaiming the attempt and closing, so
/// the wait is that bound and a margin, which keeps the actor's answer ahead of the settle step
/// `main` runs after this, and stays well inside a service manager's own stop timeout.
const SHUTDOWN_DEADLINE: Duration = svolder_ble::FAREWELL_BOUND.saturating_add(SHUTDOWN_MARGIN);

/// Everything a request needs: the device actors, the default among them, the transport a
/// `scan` runs on, and the files a reload re-reads.
pub struct Daemon {
    /// The running actors and the default among them. A reload rebuilds the list and swaps it
    /// in whole, so a request in flight resolves against one complete set or the other.
    devices: Arc<RwLock<DeviceSet>>,
    /// Told each time a set is published, for the open event streams that follow it.
    moved: tokio::sync::watch::Sender<()>,
    transport: Arc<dyn Transport>,
    /// Every scan on the adapter, shared by the actors and the `scan` verb.
    scanner: Arc<Scanner>,
    /// The registry an actor is started with, replaced by every reload.
    registry: RwLock<Arc<Registry>>,
    /// How a reload moves the daemon to another adapter, set once at start.
    adapter_switch: std::sync::OnceLock<AdapterSwitch>,
    /// The configuration file a reload re-reads.
    config_path: PathBuf,
    /// The configuration as of the last reload, which every request reads.
    snapshot: RwLock<config_write::Held>,
    /// Counts the reads of the file that may become the snapshot ([`config_write::ticket`]).
    reads: Arc<std::sync::atomic::AtomicU64>,
    /// How long a write waits for the reload it asks for.
    reload_wait: Duration,
    /// The directory a reload re-reads user profiles from.
    profiles_dir: PathBuf,
    /// Held for the whole of a reload. Two of them — a hangup and a request, or two requests
    /// — would otherwise read the same device set and each write a different one over it:
    /// both would start an actor for a device the other started too, and the set written last
    /// could keep a handle whose actor the other one stopped.
    reloading: tokio::sync::Mutex<()>,
    /// Raised by a `stop` request; what the daemon waits on beside the termination signals.
    stop: tokio::sync::Notify,
    /// The socket the daemon serves on, which makes the MQTT client's default client id its
    /// own.
    socket: PathBuf,
    /// The MQTT client, while `[mqtt]` turns one on.
    bridge: std::sync::Mutex<BridgeSlot>,
    /// The MCP server, while `[mcp]` turns one on.
    mcp: Slot<McpServer>,
    /// The web UI, while `[web]` turns it on.
    web: Slot<WebServer>,
    /// The device walk's jobs.
    walk: WalkService,
    /// AutoEq's jobs.
    autoeq: AutoEqService,
    /// Virtual speakers' sets and their jobs.
    speakers: SpeakersService,
    /// Held (read) by a configuration write for as long as its blocking thread runs; the stop
    /// takes the write side, so it waits for writes under way.
    writes: Arc<tokio::sync::RwLock<()>>,
    /// The computer's player, cover and route, kept once for every front end.
    host: HostService,
    /// Where the host's sources come from; a daemon is made with [`HostMode::Off`] and `main`
    /// says what `SVOLDER_HOST` asks for.
    host_mode: HostMode,
    /// The web UI's one-use codes, which outlive a restart of its server.
    web_codes: crate::web::codes::SharedCodes,
    /// The levels the MCP tools measure a volume rise from, kept across the servers the daemon
    /// starts so a restart of the listener keeps the last minute.
    mcp_floors: Arc<Floors>,
    /// This daemon as a shared handle, which the MCP server's tools reach it through; set by
    /// [`Daemon::shared`], and weak so the server never keeps the daemon alive.
    me: std::sync::OnceLock<std::sync::Weak<Daemon>>,
    /// The scenes: their view, and the scene last recalled.
    scenes: crate::scenes::Scenes,
    /// What the configured units have advertised, kept past their actors for the judgement of a
    /// pin ([`device_config`]).
    advertised: device_config::Advertised,
}

/// The MQTT client the daemon runs, the section the next one is started from while the one
/// before it stops, and whether the daemon's own stop has begun — after which no bridge is
/// started at all.
#[derive(Default)]
struct BridgeSlot {
    running: Option<Bridge>,
    starting: Option<MqttConfig>,
    stopping: bool,
}

/// The devices a request resolves against: the running actors, the name of the one a request
/// that selects none acts on, the actors a reload in flight has started and not yet published,
/// the walk's passphrase test while one runs, and whether the daemon's own stop has begun, after
/// which no actor or probe is started or published. The stop asks the actors of both lists and
/// the probe to close, so it reaches every actor that runs: each is started and entered in its
/// list or slot in one step under this lock, which the stop's mark is set under too.
#[derive(Default)]
struct DeviceSet {
    devices: Vec<Arc<DeviceHandle>>,
    default_device: Option<String>,
    starting: Vec<Arc<DeviceHandle>>,
    /// The walk's passphrase test, while one runs (see `probe`).
    probe: Option<Arc<DeviceHandle>>,
    stopping: bool,
}

impl DeviceSet {
    /// The device a selector names.
    ///
    /// With no selector: the configured default, else the only configured device; a default
    /// naming no configured device is refused, even with one device. With one:
    /// a configured name, a product name, or a unit-id prefix, none case-sensitive; no match
    /// or more than one is an error rather than a guess.
    fn resolve(&self, selector: Option<&str>) -> Result<Arc<DeviceHandle>, Refused> {
        let unresolved = |message: String| Refused {
            code: CODE_NOT_FOUND,
            message,
        };
        let Some(selector) = selector else {
            if let Some(name) = self.default_device.as_deref()
                && !self
                    .devices
                    .iter()
                    .any(|d| d.name.eq_ignore_ascii_case(name))
            {
                return Err(Refused {
                    code: CODE_USAGE,
                    message: svolder_ipc::config::dangling_default_message(name),
                });
            }
            if let [only] = self.devices.as_slice() {
                return Ok(Arc::clone(only));
            }
            if let Some(name) = self.default_device.as_deref()
                && let Some(device) = self
                    .devices
                    .iter()
                    .find(|d| d.name.eq_ignore_ascii_case(name))
            {
                return Ok(Arc::clone(device));
            }
            return Err(unresolved(if self.devices.is_empty() {
                NO_DEVICES_CONFIGURED.to_string()
            } else {
                "several devices are configured; pick one with -d".to_string()
            }));
        };
        let matches: Vec<&Arc<DeviceHandle>> = self
            .devices
            .iter()
            .filter(|d| d.matches(selector))
            .collect();
        match matches.as_slice() {
            [one] => Ok(Arc::clone(one)),
            [] => Err(unresolved(format!(
                "no configured device matches {selector:?}"
            ))),
            _ => Err(unresolved(format!(
                "{selector:?} matches several configured devices"
            ))),
        }
    }
}

/// The actors one [`Daemon::reconcile`] started, for as long as they are in the set's `starting`
/// list. Letting go of it takes them off the list, unless the daemon's stop has begun: from then
/// on they are the stop's to close, whether the reconcile ends, publishes nothing or is dropped
/// half way.
struct Unpublished<'a> {
    set: &'a RwLock<DeviceSet>,
    started: Vec<Arc<DeviceHandle>>,
}

impl Drop for Unpublished<'_> {
    fn drop(&mut self) {
        let mut set = written(self.set);
        if !set.stopping {
            set.starting
                .retain(|s| !self.started.iter().any(|mine| Arc::ptr_eq(mine, s)));
        }
    }
}

impl Daemon {
    /// A handler with no devices yet; [`Daemon::reconcile`] starts the ones the config names.
    /// `config` is the file as the caller read it, which the snapshot holds until the first
    /// reload or write.
    pub fn new(
        transport: Arc<dyn Transport>,
        registry: Arc<Registry>,
        config_path: PathBuf,
        profiles_dir: PathBuf,
        socket: PathBuf,
        config: Config,
    ) -> Self {
        let scanner = Arc::new(Scanner::new(Arc::clone(&transport)));
        Daemon {
            devices: Arc::default(),
            moved: tokio::sync::watch::Sender::new(()),
            transport,
            scanner,
            registry: RwLock::new(registry),
            snapshot: RwLock::new(config_write::Held::first(
                config,
                config_write::file_stamp(&config_path),
            )),
            reads: Arc::default(),
            reload_wait: config_write::RELOAD_WAIT,
            config_path,
            profiles_dir,
            reloading: tokio::sync::Mutex::new(()),
            stop: tokio::sync::Notify::new(),
            bridge: std::sync::Mutex::new(BridgeSlot::default()),
            mcp: Slot::default(),
            web: Slot::default(),
            walk: WalkService::new(),
            autoeq: AutoEqService::new(None),
            speakers: SpeakersService::new(None),
            writes: Arc::default(),
            host: HostService::idle(),
            host_mode: HostMode::Off,
            web_codes: Arc::default(),
            mcp_floors: Arc::default(),
            me: std::sync::OnceLock::new(),
            scenes: crate::scenes::Scenes::new(),
            advertised: device_config::Advertised::default(),
            socket,
            adapter_switch: std::sync::OnceLock::new(),
        }
    }

    /// Let a reload move the daemon to another adapter: `switch` is what every actor and the
    /// scanner hold, `open` what opens the next one, `pinned` whether the
    /// command line named the adapter (so the file's `adapter` is not the daemon's to follow),
    /// and `adapter` the one it runs on now.
    pub fn with_adapter_switch(
        self,
        switch: Arc<svolder_ble::SwitchableTransport>,
        open: crate::transport::Opener,
        pinned: bool,
        adapter: Option<String>,
    ) -> Self {
        let _ = self.adapter_switch.set(AdapterSwitch {
            switch,
            open,
            pinned,
            current: tokio::sync::Mutex::new(adapter),
        });
        self
    }

    /// Follow a changed `adapter` of the configuration: build the transport it names, point
    /// everything at it, and have every device connect again through it. A daemon whose command
    /// line names the adapter goes by that name and not by the file's. An address is looked up
    /// each time, so a dongle that came back under another `hciN` is followed there; one that did
    /// not change is waited for no longer than [`LOOK_BOUND`]. Nothing happens when the adapter
    /// did not change, or when the one named cannot be opened (said in the log; the daemon stays
    /// on the adapter it has and tries again at the next reload). A daemon that runs without
    /// Bluetooth looks for the adapter named instead ([`Daemon::look_for_adapter`]).
    pub(crate) async fn adapter_to(&self, wanted: Option<&str>, registry: &Registry) {
        let Some(switch) = self.adapter_switch.get() else {
            return;
        };
        let mut current = switch.current.lock().await;
        let pinned = switch.pinned.then(|| current.clone());
        let wanted = pinned.as_ref().map_or(wanted, |named| named.as_deref());
        if self.transport.missing().is_some() {
            return self
                .look_for_adapter(switch, &mut current, wanted, registry)
                .await;
        }
        let unchanged = current.as_deref() == wanted;
        if unchanged && !wanted.is_some_and(|a| svolder_ble::adapters::is_address(a.trim())) {
            return;
        }
        let opening = (switch.open)(wanted, registry, crate::transport::IfOff::Start);
        let opened = match unchanged {
            true => tokio::time::timeout(LOOK_BOUND, opening)
                .await
                .unwrap_or_else(|_| {
                    Err(format!(
                        "Bluetooth did not say within {} s which adapter has the address",
                        LOOK_BOUND.as_secs()
                    ))
                }),
            false => opening.await,
        };
        let next = match opened {
            Ok(next) => next,
            Err(why) => {
                log::warn(&format!(
                    "adapter {}: {why}; staying on the one in use",
                    wanted.unwrap_or("(the first)")
                ));
                return;
            }
        };
        *current = wanted.map(str::to_string);
        // The same adapter under another spelling (its name, then its address) moves nothing. One
        // that does not name itself is told by what was asked for alone.
        let same = match (self.transport.adapter(), next.adapter()) {
            (Some(had), Some(now)) => had == now,
            _ => unchanged,
        };
        if same {
            return;
        }
        log::info(&format!(
            "adapter changed to {}: every device connects again through it",
            next.adapter().or(wanted).unwrap_or("(the first)")
        ));
        self.move_to(switch, next).await;
    }

    /// Point everything at `next` and have every device connect again through it. Called with the
    /// lock on the adapter asked for held, as every swap is.
    async fn move_to(&self, switch: &AdapterSwitch, next: Arc<dyn Transport>) {
        switch.switch.swap(next);
        let devices = self.devices();
        futures::future::join_all(
            devices
                .iter()
                .map(|device| self.ask(device, Command::Reconnect)),
        )
        .await;
    }

    /// The kernel name of the adapter the daemon holds, when its transport has one.
    pub(crate) fn adapter_in_use(&self) -> Option<String> {
        self.transport.adapter().map(str::to_string)
    }

    /// Make `address` the adapter every device connects through: written into the configuration
    /// file as `adapter`, then followed as a reload follows it. A daemon its command line pins
    /// refuses in words, and so does one that is still on another adapter afterwards, or still
    /// without Bluetooth (it could not open the one named), so a walk never goes on over an adapter
    /// it did not reach.
    pub(crate) async fn switch_adapter_to(&self, address: &str, name: &str) -> Result<(), String> {
        if let Some(switch) = self.adapter_switch.get()
            && switch.pinned
        {
            return Err(format!(
                "this daemon is pinned to {} by --adapter or SVOLDER_ADAPTER",
                self.adapter_in_use()
                    .unwrap_or_else(|| "its adapter".into())
            ));
        }
        let wanted = address.to_string();
        self.edit_file(Box::new(move |path| {
            Config::set_adapter(path, Some(&wanted))
        }))
        .await
        .map_err(|e| e.to_string())?;
        // Waited for to its end, unlike after other writes: what the daemon is on is read next.
        self.reload_all().await?;
        // A file that named the adapter already gave the reload nothing to look for.
        if !self.take_up_bluetooth().await {
            let why = self.transport.missing().unwrap_or_default();
            return Err(svolder_ipc::no_bluetooth(&why));
        }
        match self.adapter_in_use() {
            Some(now) if now != name => Err(format!(
                "the daemon stays on {now}: it could not use {name} (see its log)"
            )),
            _ => Ok(()),
        }
    }

    /// Move to the adapter the configuration file names now, when a hand edit changed it: the
    /// file is read once, and only its `adapter` is applied, through [`Daemon::adapter_to`] (the
    /// reload's own step). A file that is gone (after one was read), empty or unreadable leaves the
    /// daemon where it is, as a reload leaves its devices: no defaults load and no adapter moves.
    /// One that does not parse leaves it too, with a warning naming the file and the error. An edit
    /// that left `adapter` as it was asks Bluetooth nothing, and neither does any edit when the
    /// command line names the adapter. Taken one at a time with the reloads, and nothing once the
    /// stop began.
    pub(crate) async fn follow_adapter_edit(&self) {
        let _reloading = self.reloading.lock().await;
        if self.is_stopping() {
            return;
        }
        let path = self.config_path.clone();
        let held = config_write::held_stamp(self);
        let loaded = tokio::task::spawn_blocking(move || {
            if held.is_some() && config_write::gone(&path) {
                return None;
            }
            // An absent or empty file reads as the defaults, which is no edit of `adapter`.
            match std::fs::read_to_string(&path) {
                Ok(text) if !text.trim().is_empty() => {
                    Some(Config::load_from(&path).map_err(|e| format!("{}: {e}", path.display())))
                }
                _ => None,
            }
        })
        .await;
        let config = match loaded {
            Ok(Some(Ok(config))) => config,
            Ok(Some(Err(why))) => {
                log::warn(&format!(
                    "{why}; the adapter is left as it is until the file reads"
                ));
                return;
            }
            _ => return,
        };
        if let Some(switch) = self.adapter_switch.get()
            && (switch.pinned || *switch.current.lock().await == config.adapter)
        {
            return;
        }
        let registry = Arc::clone(&read(&self.registry));
        self.adapter_to(config.adapter.as_deref(), &registry).await;
    }

    /// The daemon with its host's sources taken from `mode` from the next
    /// [`Daemon::host_to`] on.
    pub fn with_host_mode(mut self, mode: HostMode) -> Self {
        self.host_mode = mode;
        self
    }

    /// Put the daemon behind the shared handle the MCP server's tools need; a daemon not made
    /// shared serves no MCP.
    pub fn shared(self) -> Arc<Daemon> {
        Arc::new_cyclic(|weak| {
            let _ = self.me.set(weak.clone());
            self
        })
    }

    /// Hand every actor a freshly loaded registry to re-resolve its profile against, and start
    /// the actors of later reloads with it.
    pub async fn reload(&self, registry: Arc<Registry>) {
        *written(&self.registry) = Arc::clone(&registry);
        let devices = self.devices();
        // Every actor is asked at once, so a reload takes as long as the slowest answer rather
        // than the sum of them. An actor that fails to answer is left as it was.
        futures::future::join_all(
            devices
                .iter()
                .map(|device| self.ask(device, Command::Reload(Arc::clone(&registry)))),
        )
        .await;
    }

    /// Re-read the configuration file and the user profiles, and bring the running devices in
    /// line with both. Answers with the name of every device now running, or with why the
    /// file could not be read — in which case the devices are left exactly as they were.
    ///
    /// Every reload comes through here, a hangup's as much as a request's, and they are taken
    /// one at a time: a reload reads the running device set and writes the next one, so two
    /// at once would each reconcile against a set the other was replacing.
    ///
    /// A reload that comes after the daemon's stop began (or waited for its turn past it) is
    /// refused and starts nothing.
    pub async fn reload_all(&self) -> Result<Vec<String>, String> {
        let _reloading = self.reloading.lock().await;
        if self.is_stopping() {
            return Err(STOPPING.to_string());
        }
        // Both files are read before either is acted on, so a profile that will not parse
        // leaves the devices exactly as they were rather than reporting a failure over a
        // device set it has already changed.
        let (config_path, profiles_dir) = (self.config_path.clone(), self.profiles_dir.clone());
        let reads = Arc::clone(&self.reads);
        let held = config_write::held_stamp(self);
        let (generation, stamp, config, registry) = tokio::task::spawn_blocking(move || {
            let generation = config_write::ticket(&reads);
            let stamp = config_write::file_stamp(&config_path);
            // A file that was read once and is gone is not an empty configuration: the devices
            // stay as they are until it is back.
            if held.is_some() && config_write::gone(&config_path) {
                return Err(config_write::missing_refusal(&config_path));
            }
            let config = Config::load_from(&config_path)
                .map_err(|e| format!("{}: {e}", config_path.display()))?;
            // A deletion between the look and the read is not an empty configuration either.
            if held.is_some() && config_write::gone(&config_path) {
                return Err(config_write::missing_refusal(&config_path));
            }
            let registry = Registry::with_user_dir(&profiles_dir)
                .map_err(|e| format!("{}: {e}", profiles_dir.display()))?;
            Ok::<_, String>((generation, stamp, config, registry))
        })
        .await
        .map_err(|_| "the configuration read stopped".to_string())??;
        self.hold_snapshot(config.clone(), generation, stamp);
        for warning in config.warnings() {
            log::warn(&warning);
        }
        // The adapter first, so a device the reload starts opens on the one it names.
        self.adapter_to(config.adapter.as_deref(), &registry).await;
        let devices = self.reconcile(&config).await;
        // The scenes' view follows the config and the device set the reload settled.
        self.scenes.poke();
        self.bridge_to(&config.mqtt, &config.presets).await;
        self.servers_to(&config.mcp, &config.web).await;
        self.host_to(&config.host);
        self.reload(Arc::new(registry)).await;
        Ok(devices)
    }

    /// Bring the MQTT client in line with `mqtt` and the devices as they now stand: a bridge
    /// already running that section keeps its connection and gets the current devices; one on
    /// a changed section is stopped (`offline` for every device and for itself) and the one
    /// `mqtt` describes, if any, started in its place.
    ///
    /// Stopping the old bridge first clears devices the file no longer names, so their
    /// entities leave Home Assistant at once; `version` reports connecting until the next
    /// bridge starts.
    ///
    /// A reload that meets the daemon's stop (a hangup, or a `reload` request racing SIGTERM)
    /// starts nothing: [`Daemon::stop_bridge`] marks the stop under the same lock
    /// [`Daemon::start_bridge`] checks, so a handover the stop overtook ends with the old
    /// bridge stopped and no new one.
    pub async fn bridge_to(&self, mqtt: &MqttConfig, presets: &[Preset]) {
        let devices = self.devices();
        let replaced = {
            let mut slot = locked(&self.bridge);
            if let Some(running) = slot.running.as_ref()
                && running.config() == mqtt
            {
                running.presets(presets.to_vec());
                running.devices(devices);
                return;
            }
            slot.starting = Some(mqtt.clone());
            slot.running.take()
        };
        if let Some(old) = replaced {
            log::info("mqtt: the [mqtt] section changed; stopping the MQTT client it described");
            old.stop(&devices).await;
        }
        self.start_bridge(mqtt, devices, presets);
    }

    /// Start the bridge `mqtt` describes in the slot, unless the daemon's stop has begun. The
    /// check and the start are one step under the lock, so a stop marked a moment earlier is
    /// always seen.
    fn start_bridge(&self, mqtt: &MqttConfig, devices: Vec<Arc<DeviceHandle>>, presets: &[Preset]) {
        let mut slot = locked(&self.bridge);
        slot.starting = None;
        if slot.stopping {
            return;
        }
        let computer = crate::mqtt_bridge::ComputerLink {
            view: self.host.changes(),
            switch: self.host.eq_switch(),
            slow: Some(self.host.slow_holds()),
            scenes: self.scenes_link(),
        };
        slot.running = Bridge::start(
            mqtt,
            devices,
            presets.to_vec(),
            Some(computer),
            &self.socket,
            &crate::mqtt_bridge::read_hostname(std::path::Path::new(
                crate::mqtt_bridge::HOSTNAME_FILE,
            )),
        );
    }

    /// Stop the MQTT client, if one runs, with `offline` for every device and for itself.
    ///
    /// Marks the stop first, so a reload running at the same time starts no bridge after it.
    async fn stop_bridge(&self) {
        let running = {
            let mut slot = locked(&self.bridge);
            slot.stopping = true;
            slot.starting = None;
            slot.running.take()
        };
        if let Some(bridge) = running {
            bridge.stop(&self.devices()).await;
        }
    }

    /// Bring both HTTP servers in line with their sections in one go: each slot releases what
    /// it no longer serves before either starts a server, so servers that swapped ports find
    /// them free rather than one failing until the next reload.
    async fn servers_to(&self, mcp: &McpConfig, web: &WebConfig) {
        let start_mcp = self.mcp.release(mcp, mcp.enabled).await;
        let start_web = self.web.release(web, web.enabled).await;
        if start_mcp {
            self.start_mcp(mcp).await;
        }
        if start_web {
            self.start_web(web).await;
        }
    }

    /// Bring the MCP server in line with `mcp`: one already serving that section, whatever its
    /// auth, keeps its port, and one with a token re-reads it (a rotated one takes effect at
    /// once); a failed one is tried again; one on a changed section, or on a section that turns
    /// it off, is stopped — its port closed — and the one `mcp` describes, if any, started in its
    /// place.
    ///
    /// A server that cannot start is logged and reported by `version`, and never stops
    /// anything else. A reload that meets the daemon's stop starts nothing, the way
    /// [`Daemon::bridge_to`] does.
    pub async fn mcp_to(&self, mcp: &McpConfig) {
        if self.mcp.release(mcp, mcp.enabled).await {
            self.start_mcp(mcp).await;
        }
    }

    /// Bring the host service in line with `host`: switched off by `enabled = false` or by the
    /// mode, it runs nothing and reports itself unavailable; otherwise it follows the player
    /// and, while someone watches, reads the route. A host already running what the section
    /// says is left as it is, so a reload that changes nothing here is not seen by anyone.
    pub fn host_to(&self, host: &HostConfig) {
        self.host.reconfigure(host, self.host_mode);
    }

    /// The host service, which the web UI reads and holds a watcher on.
    pub(crate) fn host(&self) -> &HostService {
        &self.host
    }

    /// Start the MCP server `mcp` describes in its slot.
    async fn start_mcp(&self, mcp: &McpConfig) {
        self.mcp
            .start(|| async {
                let Some(me) = self.me.get().cloned() else {
                    log::error("mcp: the daemon was not made shared, so it serves no MCP");
                    return None;
                };
                Some(
                    McpServer::start(
                        mcp,
                        Arc::new(DaemonFleet::new(me, Origin::Mcp, Mode::Ordered)),
                        Arc::clone(&self.mcp_floors),
                        self.mcp.activity(),
                    )
                    .await,
                )
            })
            .await;
    }

    /// Bring the web UI in line with `web`, as [`Daemon::mcp_to`] does the MCP server: one
    /// already serving that section keeps its port and re-reads its token; a failed one is tried
    /// again; one on a changed section, or on a section that turns it off, is stopped and the
    /// one `web` describes, if any, started in its place.
    ///
    /// A server that cannot start is logged and reported by `version`, and never stops
    /// anything else.
    pub async fn web_to(&self, web: &WebConfig) {
        if self.web.release(web, web.enabled).await {
            self.start_web(web).await;
        }
    }

    /// Start the web UI `web` describes in its slot.
    async fn start_web(&self, web: &WebConfig) {
        self.web
            .start(|| async {
                let Some(me) = self.me.get().cloned() else {
                    log::error("web: the daemon was not made shared, so it serves no web UI");
                    return None;
                };
                Some(
                    WebServer::start(
                        web,
                        Arc::new(DaemonFleet::new(me, Origin::Web, Mode::Latest)),
                        Arc::clone(&self.web_codes),
                        self.web.activity(),
                    )
                    .await,
                )
            })
            .await;
    }

    /// A code from the web UI the daemon runs, answered as `answer` builds it; the words of
    /// [`svolder_ipc::WEB_OFF`] while it runs none.
    fn web_code(
        &self,
        make: impl Fn(&WebServer) -> Result<(String, u64), String>,
        answer: impl Fn(String, u64) -> Response,
    ) -> Response {
        match self.web.with(|server| server.map(make)) {
            Some(Ok((code, secs))) => answer(code, secs),
            Some(Err(message)) => Response::error(CODE_USAGE, message),
            None => Response::error(CODE_USAGE, svolder_ipc::WEB_OFF.to_string()),
        }
    }

    /// Whether the daemon's stop has begun ([`Daemon::shutdown`] marks it first).
    pub(crate) fn is_stopping(&self) -> bool {
        read(&self.devices).stopping
    }

    /// Bring the running actors in line with `config`, and take the default device from it.
    ///
    /// Devices are matched by configured name, case-insensitively like every selector and
    /// writer: a name the file gained gets an actor, a name it lost has its actor stopped, and
    /// a name whose unit id now points elsewhere has its actor stopped and a new one started.
    /// Everything else in an entry — passphrase, profile, input labels — goes to the actor
    /// already running, so a device with only its settings changed keeps its link.
    ///
    /// Answers with the name of every device now running, in the order the file names them.
    ///
    /// It does not set the config snapshot: only `reload_all` and a write do.
    ///
    /// Once the daemon's stop has begun it starts no actor, and an actor it started before the
    /// mark and has not yet published is not published: [`Daemon::shutdown`] asks it to close
    /// with the actors the set holds, and waits for it.
    pub async fn reconcile(&self, config: &Config) -> Vec<String> {
        let running = self.devices();
        let registry = Arc::clone(&read(&self.registry));
        let mut next: Vec<Arc<DeviceHandle>> = Vec::new();
        // The handles that were running and are running still, as the very `Arc`s the set
        // held: a device whose entry changed only in spelling goes into `next` under its own
        // handle, so it does not read as an actor nobody wants.
        let mut kept: Vec<Arc<DeviceHandle>> = Vec::new();
        let mut stopped: Vec<Arc<DeviceHandle>> = Vec::new();
        // The actors this call started, which only the set's `starting` list holds beside it
        // until the set is written.
        let mut started = Unpublished {
            set: &self.devices,
            started: Vec::new(),
        };
        for wanted in &config.devices {
            match running
                .iter()
                .find(|handle| handle.name.eq_ignore_ascii_case(&wanted.name))
            {
                Some(handle) if handle.udid == wanted.udid => {
                    let _ = self.ask(handle, Command::Configure(wanted.clone())).await;
                    kept.push(Arc::clone(handle));
                    next.push(match handle.name == wanted.name {
                        true => Arc::clone(handle),
                        // The actor keeps its link; what the daemon calls it is what the file
                        // now spells, so `devices` answers with the name the file carries.
                        false => Arc::new(handle.renamed(&wanted.name)),
                    });
                }
                found => {
                    // The actor a changed unit id leaves behind is stopped before the new one
                    // starts, so the radio is free by the time the new one reaches for it.
                    if let Some(handle) = found {
                        self.stop(handle).await;
                        stopped.push(Arc::clone(handle));
                    }
                    if let Some(handle) = self.start_unpublished(wanted, &registry) {
                        started.started.push(Arc::clone(&handle));
                        next.push(handle);
                    }
                }
            }
        }
        for handle in &running {
            let still_here = kept.iter().any(|k| Arc::ptr_eq(k, handle));
            let already = stopped.iter().any(|s| Arc::ptr_eq(s, handle));
            if !still_here && !already {
                self.stop(handle).await;
            }
        }
        if next.is_empty() && config.uses_computer_only() {
            log::info(&format!(
                "using this computer only, as {} says",
                self.config_path.display()
            ));
        } else if next.is_empty() {
            log::info(&format!(
                "{NO_DEVICES_CONFIGURED} in {}; serving the computer only",
                self.config_path.display()
            ));
        }
        let names = next.iter().map(|handle| handle.name.clone()).collect();
        let published = {
            let mut set = written(&self.devices);
            match set.stopping {
                true => false,
                false => {
                    set.devices = next;
                    set.default_device = config.default_device.clone();
                    set.starting
                        .retain(|s| !started.started.iter().any(|mine| Arc::ptr_eq(mine, s)));
                    true
                }
            }
        };
        if !published {
            for handle in &started.started {
                log::info(&format!(
                    "{}: started as the daemon began to stop, which closes it",
                    handle.name
                ));
            }
            return Vec::new();
        }
        self.moved.send_replace(());
        names
    }

    /// Where the MQTT client stands: off while no section turns it on, and connecting while a
    /// reload hands over from one section's bridge to the next one's.
    fn mqtt_status(&self) -> MqttStatus {
        let slot = locked(&self.bridge);
        match (&slot.running, &slot.starting) {
            (Some(bridge), _) => bridge.status(),
            (None, Some(next)) if next.enabled => match &next.host {
                Some(host) => MqttStatus::Connecting {
                    host: host.clone(),
                    port: next.port,
                    retry_in_secs: None,
                },
                None => MqttStatus::Off,
            },
            (None, _) => MqttStatus::Off,
        }
    }

    /// Resolve once a `stop` request has been answered; this ends the accept loop.
    pub async fn stop_requested(&self) {
        self.stop.notified().await;
    }

    /// Stop the jobs, then the servers, then the computer's player, then the MQTT client, then
    /// ask every actor (the walk's probe among them) to close its session, so the radio is
    /// released before the daemon exits; last, wait for a configuration write already under way,
    /// so the end of the runtime never cuts one.
    ///
    /// The longest this takes is the sum of its waits: [`JOB_STOP_BOUND`], then the servers (which
    /// stop at once) and the bridge ([`svolder_ipc::BRIDGE_STOP_BOUND`], bounded inside
    /// `stop_bridge`), then [`SHUTDOWN_DEADLINE`] for the actors (they are asked at once), then
    /// [`WRITE_SETTLE_BOUND`]; `main` adds the transport's settle and
    /// [`svolder_ipc::RUNTIME_STOP_BOUND`] after it. `svolder daemon restart` waits for all of it
    /// (`LOCK_WAIT`). A step with a bound that is added here or in `main` enters `LOCK_WAIT` and
    /// `docs/design/jobs.md`. `the_stop_has_the_steps_the_restart_wait_adds_up` is a tripwire for
    /// the two bodies, not for what they call: a bound inside a called function is found by
    /// reading what each step calls. The wait for writes covers the ones the daemon started, not
    /// one a socket connection sends after it. The socket's lock is held to the end of the
    /// process, so the sum is what a new daemon waits for.
    ///
    /// The servers (MCP, web) go before the player's source, so no open page is told on the
    /// way down that the computer is no longer watched. The bridge goes before the actors, while
    /// every device is still its own, and says `offline` for each of them and for itself before
    /// disconnecting. Every actor is asked at once, each under
    /// its own deadline — asking them one at a time could let an unreachable device delay the
    /// exit past a service manager's SIGKILL, leaving its session open.
    pub async fn shutdown(&self) {
        // Marked before anything else: a reload from here on starts no actor, and one in flight
        // does not publish the actors it started (see [`Daemon::reconcile`]).
        written(&self.devices).stopping = true;
        // The scenes' task sees the mark and ends.
        self.scenes.poke();
        // The jobs go first: they may hold the transport or a request of a front end, and no
        // server or actor below should be waited on behind them.
        let (walk, autoeq, speakers) = futures::join!(
            self.walk.shutdown(JOB_STOP_BOUND),
            self.autoeq.shutdown(JOB_STOP_BOUND),
            self.speakers.shutdown(JOB_STOP_BOUND)
        );
        if walk + autoeq + speakers > 0 {
            log::error(&format!(
                "shutdown: {} job(s) did not stop within {} s and were given up on",
                walk + autoeq + speakers,
                JOB_STOP_BOUND.as_secs()
            ));
        }
        self.mcp.stop().await;
        self.web.stop().await;
        self.host.shutdown().await;
        self.stop_bridge().await;
        // The actors the set holds, the ones a reload in flight started and the walk's probe:
        // with the mark set, none of them grows.
        let devices: Vec<Arc<DeviceHandle>> = {
            let set = read(&self.devices);
            set.devices
                .iter()
                .chain(&set.starting)
                .chain(&set.probe)
                .cloned()
                .collect()
        };
        let asks = devices
            .iter()
            .map(|device| self.ask_within(device, Command::Shutdown, SHUTDOWN_DEADLINE));
        futures::future::join_all(asks).await;
        // A write holds a read of this for as long as its blocking thread runs, so taking the
        // write side waits for those threads.
        let _ = tokio::time::timeout(WRITE_SETTLE_BOUND, self.writes.write()).await;
    }

    /// Start the actor for one configured device and enter it in the set's `starting` list,
    /// in one step under the set's lock; nothing is started once the daemon's stop has begun,
    /// nor for the unit the walk's passphrase test holds.
    fn start_unpublished(
        &self,
        config: &DeviceConfig,
        registry: &Arc<Registry>,
    ) -> Option<Arc<DeviceHandle>> {
        let mut set = written(&self.devices);
        if set.stopping {
            return None;
        }
        if set
            .probe
            .as_ref()
            .is_some_and(|probe| probe::same_unit(&probe.udid, &config.udid))
        {
            log::info(&format!(
                "{}: the walk's passphrase test holds {}, so no actor starts for it until the \
                 test ends",
                config.name, config.udid
            ));
            return None;
        }
        let handle = self.start(config, registry)?;
        set.starting.push(Arc::clone(&handle));
        Some(handle)
    }

    /// Start the actor for one configured device, or report why it could not start.
    fn start(&self, config: &DeviceConfig, registry: &Arc<Registry>) -> Option<Arc<DeviceHandle>> {
        match device::spawn(
            Arc::clone(&self.transport),
            Arc::clone(registry),
            config.clone(),
            Arc::clone(&self.scanner),
        ) {
            Ok(handle) => Some(Arc::new(handle)),
            Err(message) => {
                log::error(&message);
                None
            }
        }
    }

    /// Ask one actor to close its session and stop, so the radio is released before the last
    /// handle to it goes.
    async fn stop(&self, device: &DeviceHandle) {
        self.ask_within(device, Command::Shutdown, SHUTDOWN_DEADLINE)
            .await;
    }

    /// The registry an actor is started with now.
    pub(crate) fn registry(&self) -> Arc<Registry> {
        Arc::clone(&read(&self.registry))
    }

    /// The configuration file a reload re-reads.
    pub(crate) fn config_path(&self) -> &std::path::Path {
        &self.config_path
    }

    /// The actors as they stand, taken out of the lock so a caller may await on them.
    pub(crate) fn devices(&self) -> Vec<Arc<DeviceHandle>> {
        read(&self.devices).devices.clone()
    }

    /// The device a selector names; see [`DeviceSet::resolve`].
    pub(crate) fn resolve(&self, selector: Option<&str>) -> Result<Arc<DeviceHandle>, Refused> {
        read(&self.devices).resolve(selector)
    }

    /// Forward one command to an actor and wait for its answer.
    ///
    /// An actor answers a command it cannot carry out rather than holding it, so the wait is
    /// short in practice: the bound below is the backstop that keeps a client from hanging
    /// on an actor that has somehow wedged.
    async fn ask(&self, device: &DeviceHandle, command: Command) -> Response {
        self.ask_within(device, command, ACTOR_DEADLINE).await
    }

    /// Forward one command and wait no longer than `deadline`, measured from this call, for
    /// the send and the answer together.
    async fn ask_within(
        &self,
        device: &DeviceHandle,
        command: Command,
        deadline: Duration,
    ) -> Response {
        let timeout_at = tokio::time::Instant::now() + deadline;
        let (tx, rx) = oneshot::channel();
        match tokio::time::timeout_at(timeout_at, device.commands.send((command, tx))).await {
            Ok(Ok(())) => {}
            Ok(Err(_)) => return actor_gone(&device.name),
            Err(_) => return actor_silent(&device.name, deadline),
        }
        match tokio::time::timeout_at(timeout_at, rx).await {
            Ok(Ok(response)) => response,
            Ok(Err(_)) => actor_gone(&device.name),
            Err(_) => actor_silent(&device.name, deadline),
        }
    }

    /// Route one device command: resolve the device, then hand the command to its actor.
    pub(crate) async fn dispatch(&self, selector: Option<&str>, command: Command) -> Response {
        match self.resolve(selector) {
            Ok(device) => self.ask(&device, command).await,
            Err(refused) => refused.into(),
        }
    }

    /// Every device seen within `window`, one row each, first sighting per unit. A window
    /// longer than [`MAX_SCAN_WINDOW`] is listened for that long.
    async fn scan(&self, window: Duration) -> Response {
        if let Some(why) = self.transport.missing() {
            return device::without_bluetooth(&why);
        }
        let window = window.min(MAX_SCAN_WINDOW);
        let adverts = match self.listen_all(window, &|_| {}).await {
            Ok(adverts) => adverts,
            Err(e) => {
                return Response::error(crate::device::code_for(&e), e.to_string());
            }
        };
        let registry = Arc::clone(&read(&self.registry));
        let entries = adverts
            .iter()
            .map(|a| ScanEntry::from_advert(&a.manufacturer, a.rssi, &registry))
            .collect();
        Response::Scan { entries }
    }

    /// One listen of `window` that hears every device ([`Scanner::scan_each`]): `each` is
    /// handed each unit the first time it is heard, and a configured device it hears takes the
    /// hearing as its signal ([`DeviceHandle::heard_on_air`]).
    pub(crate) async fn listen_all(
        &self,
        window: Duration,
        each: &(dyn Fn(&svolder_ble::Advertisement) + Send + Sync),
    ) -> Result<Vec<svolder_ble::Advertisement>, svolder_ble::BleError> {
        let feed = |advert: &svolder_ble::Advertisement| {
            let device = read(&self.devices)
                .devices
                .iter()
                .find(|device| device.sends(advert))
                .cloned();
            if let Some(device) = device {
                device.heard_on_air(advert);
            }
            each(advert);
        };
        self.scanner.scan_each(window, &feed).await
    }
}

impl Daemon {
    /// Answer one request from `origin`, the way in for the socket's clients and the MCP server:
    /// every write goes through the device's writer
    /// ([`Writer::submit`](crate::writer::Writer::submit)), in order and never dropped; every
    /// other request goes to the actor or is answered here.
    pub async fn handle_from(&self, origin: Origin, request: Request) -> Response {
        match request {
            Request::Devices => Response::Devices {
                devices: self
                    .devices()
                    .iter()
                    .map(|device| self.row_of(device))
                    .collect(),
            },
            Request::Scan { window_ms } => self.scan(Duration::from_millis(window_ms)).await,
            Request::State { device } => self.dispatch(device.as_deref(), Command::State).await,
            Request::History { device, span_secs } => match self.resolve(device.as_deref()) {
                Ok(device) => device.history(span_secs),
                Err(refused) => refused.into(),
            },
            Request::Readings { device, span_secs } => match self.resolve(device.as_deref()) {
                Ok(device) => device.readings(span_secs),
                Err(refused) => refused.into(),
            },
            Request::Recalled { name, .. }
                if name.chars().count() > svolder_profiles::tone::preset::NAME_MAX =>
            {
                Response::error(
                    CODE_USAGE,
                    format!(
                        "a preset's name is at most {} characters",
                        svolder_profiles::tone::preset::NAME_MAX
                    ),
                )
            }
            Request::Recalled { device, name } => match self.resolve(device.as_deref()) {
                Ok(device) => {
                    device.writer.note_recalled(name);
                    Response::Ack
                }
                Err(refused) => refused.into(),
            },
            Request::WebPair => self.web_code(WebServer::pair_code, |code, expires_in_secs| {
                Response::WebPair {
                    code,
                    expires_in_secs,
                }
            }),
            Request::WebLink => self.web_code(WebServer::link_code, |code, expires_in_secs| {
                Response::WebLink {
                    code,
                    expires_in_secs,
                }
            }),
            Request::WebLinkOpen { code } => {
                match self.web.with(|server| server.map(|s| s.link_open(&code))) {
                    Some(Ok(open)) => Response::WebLinkOpen { open },
                    Some(Err(message)) => Response::error(CODE_USAGE, message),
                    None => Response::error(CODE_USAGE, svolder_ipc::WEB_OFF.to_string()),
                }
            }
            Request::EqShow { device } => self.dispatch(device.as_deref(), Command::EqShow).await,
            Request::Get { device, key } => {
                self.dispatch(device.as_deref(), Command::Get { key }).await
            }
            Request::Set {
                device,
                key,
                value,
                step,
                no_wait,
                early,
            } => {
                let command = Command::Set {
                    key,
                    value,
                    step,
                    no_wait,
                };
                let options = Options {
                    early,
                    ..Mode::Ordered.into()
                };
                self.through_writer(device.as_deref(), |writer| {
                    writer.submit(origin, command, options)
                })
                .await
            }
            Request::SetFrom {
                device,
                key,
                raw,
                from,
                drag,
            } => {
                self.through_writer(device.as_deref(), |writer| {
                    writer.set_from(origin, key, raw, from, drag)
                })
                .await
            }
            Request::Raw {
                device,
                id,
                value_type,
                value,
                no_wait,
            } => {
                let command = Command::Raw {
                    id,
                    value_type,
                    value,
                    no_wait,
                };
                self.write(origin, device.as_deref(), command).await
            }
            Request::EqSet {
                device,
                band,
                param,
                value,
                no_wait,
            } => {
                let command = Command::EqSet {
                    band,
                    param,
                    value,
                    no_wait,
                };
                self.write(origin, device.as_deref(), command).await
            }
            Request::EqMode {
                device,
                mode,
                no_wait,
            } => {
                self.write(origin, device.as_deref(), Command::EqMode { mode, no_wait })
                    .await
            }
            Request::Passphrase { device, digits } => {
                self.dispatch(device.as_deref(), Command::Passphrase { digits })
                    .await
            }
            Request::Identify { device } => {
                self.dispatch(device.as_deref(), Command::Identify).await
            }
            Request::Reload => match self.reload_all().await {
                Ok(devices) => Response::Reloaded { devices },
                Err(message) => {
                    let refused = Response::error(CODE_USAGE, message);
                    match self.is_stopping() {
                        true => refused.with_reason(Reason::Stopping),
                        false => refused,
                    }
                }
            },
            Request::Version => {
                let (config_changed, config_missing) = self.config_state().await;
                Response::Version {
                    config_changed,
                    config_missing,
                    adapter: self.transport.adapter().map(str::to_string),
                    adapter_pinned: self.adapter_switch.get().is_some_and(|s| s.pinned),
                    version: env!("CARGO_PKG_VERSION").to_string(),
                    mqtt: Some(self.mqtt_status()),
                    mcp: Some(self.mcp.status()),
                    config: Some(self.config_path.display().to_string()),
                    log: crate::log::target(),
                    mcp_token: self.mcp.token_info(),
                    web: Some(self.web.status()),
                    web_token: self.web.token_info(),
                    features: svolder_ipc::FEATURES
                        .iter()
                        .map(|f| (*f).to_string())
                        .collect(),
                    activity: Some(svolder_ipc::Activity {
                        mcp: self.mcp.counts(),
                        web: self.web.counts(),
                    }),
                }
            }
            Request::Stop => {
                // The accept loop is woken here and the reply is written by the connection
                // task as this returns. What the wake starts is the ordinary exit — every
                // actor asked to close its session, then the transport's in-flight
                // connects and releases waited for — and those awaits are what leave the write
                // its chance to run; a line already in the socket is then readable whether or
                // not the daemon is still there.
                self.stop.notify_one();
                Response::Stopping
            }
            Request::Host => Response::Host(self.host.view_now().await),
            Request::HostPress { button } => self.host_press(&button).await,
            Request::HostVolume { pct } => self.host_volume(pct).await,
            Request::HostMute { muted } => self.host_mute(muted).await,
            Request::HostEq { op } => self.host_eq(origin, op).await,
            Request::Walk { op } => {
                let me = self.me.get().and_then(std::sync::Weak::upgrade);
                self.walk.handle(op, origin, me)
            }
            Request::AutoEq { op } => self.autoeq_op(origin, op).await,
            Request::Speakers { op } => self.speakers_op(origin, op).await,
            Request::DeviceConfig { op } => self.device_config_from(origin, op).await,
            Request::ServerSwitch { server, enabled } => self.server_switch(server, enabled).await,
            Request::GuestSwitch { read } => self.guest_switch(read).await,
            Request::MqttSet { op } => self.mqtt_set(op).await,
            Request::PresetWrite { op } => self.preset_write(op).await,
            Request::HostCover { hash, offset } => self.host_cover(&hash, offset),
            Request::Scene { op } => self.scene(origin, op).await,
            // The server answers `Subscribe` through `stream`, never here.
            Request::Subscribe { .. } => Response::error(
                CODE_USAGE,
                "subscribe is not a request/response verb".to_string(),
            ),
            // And `HostFrames` the same.
            Request::HostFrames { .. } => Response::error(
                CODE_USAGE,
                "host_frames is not a request/response verb".to_string(),
            ),
        }
    }

    /// One chunk of the cover the host holds now, when `hash` is its hash: any other hash, with
    /// no art, is not found, and the bytes are served from the daemon's cache, never from disk
    /// or the network.
    fn host_cover(&self, hash: &str, offset: u64) -> Response {
        let Some(cover) = self.host.cover(hash) else {
            return Response::error(CODE_NOT_FOUND, "no cover with that hash".to_string());
        };
        svolder_ipc::cover_chunk(hash, &cover, offset)
    }

    /// Press `button`, one of `previous`, `play`, `pause` and `next`, on the followed player:
    /// an acknowledgement when the player took it, an error saying why not otherwise.
    async fn host_press(&self, button: &str) -> Response {
        let refuse = |message: &str| Response::error(CODE_USAGE, message.to_string());
        let Some(button) = Button::ALL
            .into_iter()
            .find(|candidate| candidate.method().eq_ignore_ascii_case(button))
        else {
            return refuse(&format!(
                "no button {button:?}; use previous, play, pause or next"
            ));
        };
        let view = self.host.view();
        if !view.available {
            return refuse("host audio is not available");
        }
        match view.playing {
            None => return refuse("no player to press it on"),
            // The player that is not shown would take the press, over the program that sounds.
            Some(playing) if playing.from_stream => {
                return refuse("what plays has no buttons: it is no media player");
            }
            Some(_) => {}
        }
        match self.host.press(button).await {
            true => Response::Ack,
            false => refuse("the player did not take the press"),
        }
    }

    /// Hand one write to the writer of the device `selector` names, as `origin`'s, and wait for
    /// the actor's answer no longer than [`ACTOR_DEADLINE`].
    async fn write(&self, origin: Origin, selector: Option<&str>, command: Command) -> Response {
        self.through_writer(selector, |writer| {
            writer.submit(origin, command, Mode::Ordered)
        })
        .await
    }

    /// Ask the writer of the device `selector` names for a write with `ask`, and wait for the
    /// actor's answer no longer than [`ACTOR_DEADLINE`].
    async fn through_writer(
        &self,
        selector: Option<&str>,
        ask: impl FnOnce(&crate::writer::Writer) -> oneshot::Receiver<Outcome>,
    ) -> Response {
        let device = match self.resolve(selector) {
            Ok(device) => device,
            Err(refused) => return refused.into(),
        };
        let answer = ask(&device.writer);
        match tokio::time::timeout(ACTOR_DEADLINE, answer).await {
            Ok(Ok(Outcome::Done(response))) => response,
            Ok(Ok(Outcome::Superseded)) => Response::error(
                CODE_LINK,
                format!("a newer write to {} took this one's place", device.name),
            ),
            Ok(Ok(Outcome::Cancelled(why))) => Response::error(CODE_LINK, why.to_string()),
            Ok(Err(_)) => actor_gone(&device.name),
            Err(_) => actor_silent(&device.name, ACTOR_DEADLINE),
        }
    }
}

#[async_trait::async_trait]
impl Handler for Daemon {
    async fn handle(&self, request: Request) -> Response {
        self.handle_from(Origin::Socket, request).await
    }

    async fn subscribe(&self, device: Option<String>) -> BoxStream<'static, Event> {
        self.events_of_devices(device, None, true)
    }

    async fn stream(&self, request: Request) -> Result<BoxStream<'static, Event>, Box<Response>> {
        match request {
            Request::Subscribe {
                device,
                host,
                titles,
            } => Ok(match host {
                true => self.subscribe_with_host(device, titles).await,
                false => self.subscribe(device).await,
            }),
            Request::HostFrames { wave } => self
                .host_frames(wave)
                .await
                .map_err(|message| Box::new(Response::error(CODE_USAGE, message))),
            Request::Walk { op } => self.walk.stream(op),
            Request::AutoEq { op } => self.autoeq.stream(op),
            Request::Speakers { op } => self.speakers.stream(op),
            other => Err(Box::new(Response::error(
                CODE_USAGE,
                format!("{} is not a stream", other.cmd()),
            ))),
        }
    }
}

impl Daemon {
    /// The stream of a subscription that asked for the host's view too (`host: true`), and with
    /// `titles` for the program that sounds while the followed player does not.
    pub(crate) async fn subscribe_with_host(
        &self,
        device: Option<String>,
        titles: bool,
    ) -> BoxStream<'static, Event> {
        let hold = match titles {
            true => self.host.listening(),
            false => self.host.watching(),
        };
        self.events_of_devices(device, Some(hold), true)
    }

    /// The stream of a `HostFrames` request: the daemon's capture state and its analysed
    /// frames, held for as long as the stream lives; an error in words when there is no host
    /// audio. With `wave` its frames carry the sample window.
    pub(crate) async fn host_frames(
        &self,
        wave: bool,
    ) -> Result<BoxStream<'static, Event>, String> {
        let hold = self
            .host
            .frames()
            .ok_or_else(|| "host audio is not available".to_string())?;
        Ok(hold
            .events()
            .map(move |event| match event {
                FramesEvent::Capture(state) => Event::HostCapture(state.view()),
                FramesEvent::Frame(frame) => Event::HostFrame(FrameView::of(&frame, wave)),
            })
            .boxed())
    }
}

impl Daemon {
    /// The events of the devices `device` selects (all of them for `None`), after the
    /// connection snapshot, without the host's: what the in-process consumers (the MCP server,
    /// the web UI's device streams) and a plain `Subscribe` read, none of which hold the route
    /// reads open.
    pub(crate) fn device_events(&self, device: Option<String>) -> BoxStream<'static, Event> {
        self.events_of_devices(device, None, false)
    }

    /// The snapshot and the live events of the devices `device` selects, as the reloads leave them
    /// for as long as the stream is open (see [`events`]). With `host` (a `Subscribe` that asked
    /// for it) the host's view follows the snapshot, once and then on each change, whatever the
    /// device filter: the view belongs to the daemon and not to a device. The stream then keeps
    /// that hold, so the route is read for as long as the connection is open. With `with_scenes`
    /// (every `Subscribe`) the scenes' view follows the snapshot, once and then each time it
    /// differs, whatever the device filter: the view belongs to the daemon and not to a device. A
    /// selector that names no device is the one error and the end of the stream, with no host and
    /// no scenes.
    fn events_of_devices(
        &self,
        device: Option<String>,
        host: Option<crate::host::Watcher>,
        with_scenes: bool,
    ) -> BoxStream<'static, Event> {
        let mut following = match events::Following::begin(self, device) {
            Ok(following) => following,
            Err(refused) => {
                log::debug(&format!("subscribe: {}", refused.message));
                return stream::iter(vec![Event::Error {
                    message: refused.message,
                }])
                .boxed();
            }
        };
        let snapshot = stream::iter(following.snapshot());
        let live = following.events();
        let live = match with_scenes {
            true => stream::select(
                live,
                WatchStream::new(self.scenes_watch()).map(Event::Scenes),
            )
            .boxed(),
            false => live,
        };
        match host {
            Some(hold) => snapshot
                .chain(stream::select(live, self.host.events(hold)))
                .boxed(),
            None => snapshot.chain(live).boxed(),
        }
    }
}

/// Carry `work`, a request of several steps, out on a task of its own and answer with what it
/// answers. A caller that goes away before the answer (a web page that is closed, an MQTT client
/// a reload replaced) then never leaves the first steps done and the rest not.
async fn whole(work: impl Future<Output = Response> + Send + 'static) -> Response {
    tokio::spawn(work).await.unwrap_or_else(|_| cut_short())
}

/// The answer for a request whose task broke off.
fn cut_short() -> Response {
    Response::error(CODE_USAGE, "the request ended before it was carried out")
        .with_reason(Reason::Internal)
}

/// The answer for a device whose actor has stopped, which only happens as the daemon exits.
pub(crate) fn actor_gone(name: &str) -> Response {
    Response::error(CODE_LINK, format!("device {name} is not running"))
}

/// The answer for an actor that did not respond within the deadline it was given.
pub(crate) fn actor_silent(name: &str, deadline: Duration) -> Response {
    Response::error(
        CODE_TIMEOUT,
        format!("device {name} did not answer within {deadline:?}"),
    )
}

/// The words of [`actor_silent`], for a caller that wants them as text.
pub(crate) fn silence(name: &str) -> String {
    match actor_silent(name, ACTOR_DEADLINE) {
        Response::Error { message, .. } => message,
        other => format!("{other:?}"),
    }
}

mod autoeq;
mod bluetooth;
mod computer;
mod config_write;
mod device_config;
mod events;
mod jobs;
mod mqtt_set;
mod preset_write;
mod probe;
mod scenes;
mod server_switch;
mod speakers;
mod walk;
use config_write::note_narrowed;
pub use config_write::{ConfigEdit, ConfigWriteError};
pub(crate) use config_write::{file_stamp, imported_overwrite};

#[cfg(test)]
mod families_tests;
#[cfg(test)]
mod host_cover_tests;
#[cfg(test)]
mod host_tests;
#[cfg(test)]
mod tests;
