// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! An in-process transport backed by a [`svolder_fake::FakeDevice`], for tests and for the
//! CLI's default `--transport fake` mode, which needs no radio.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use async_trait::async_trait;
use futures::stream::{self, BoxStream, StreamExt};
use svolder_fake::{FakeDevice, Signal};
use svolder_proto::{ADVERT_COMPANY_ID, UnitId};
use tokio::sync::mpsc;
use tokio::task::JoinHandle;
use tokio_stream::wrappers::UnboundedReceiverStream;

use crate::advert::{Advertisement, ManufacturerRecord};
use crate::error::BleError;
use crate::transport::{Advertisements, Link, Notifications, Transport};

mod fleet;
pub use fleet::FakeFleet;

/// What the fake device's advertisement says about its code.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Advertised {
    /// The code the device holds: what a device that has just advertised says.
    #[default]
    Truthfully,
    /// This code, which is not the device's, until the next link to it is released or lost: what
    /// an adapter holding an old advertisement says of a device a central is holding, which
    /// advertises again only once the link is gone.
    UntilReleased(svolder_proto::Passphrase),
    /// This code, which is not the device's, for good.
    Always(svolder_proto::Passphrase),
    /// `stale`, which is not the device's, until the next link to it is released or lost, and
    /// then `next`, which is not its code either, for good: a device whose code was changed
    /// twice, or one that advertises something else than the code it holds.
    ThenAlways {
        /// What the advertisement says until the link ends.
        stale: svolder_proto::Passphrase,
        /// What it says from then on.
        next: svolder_proto::Passphrase,
    },
}

/// What the fake device does on the air, shared with the links it hands out so a link's end
/// can change it.
#[derive(Default)]
struct Air {
    /// What the advertisement says of the device's code.
    advertised: Mutex<Advertised>,
    /// Whether the device advertises nothing from the next release on, while the adapter goes
    /// on holding its last advertisement.
    quiet_after_release: AtomicBool,
    /// Whether the device is advertising nothing now.
    quiet: AtomicBool,
    /// How many links have been opened.
    connects: AtomicUsize,
    /// How many links a caller has released.
    releases: AtomicUsize,
    /// How long after the next link comes up it is cut, once, when a test armed it.
    sever_after: Mutex<Option<Duration>>,
    /// How long after it comes up every link from now on stays silent, when a test asked for it.
    speaks_after: Mutex<Option<Duration>>,
    /// How long what the device answers a write with is on its way, when a test asked for it.
    answers_after: Mutex<Duration>,
    /// How much longer the next answer is on its way, when a test asked for it.
    late_once: Mutex<Option<Duration>>,
    /// Whether the report of what a hand does on the device is on its way as long as an answer.
    hands_late: AtomicBool,
    /// Whether what the device answers a write with is lost on its way.
    answers_lost: AtomicBool,
    /// How long a write is on its way to the device, when a test asked for it.
    lands_after: Mutex<Duration>,
    /// The writes on their way, the oldest first.
    landing: Mutex<VecDeque<Landing>>,
    /// What the device reports on its own just before it takes the next write of the same function,
    /// when a test asked for it.
    reports_first: Mutex<Option<svolder_proto::Message>>,
    /// Every value written on a link, with when it went out.
    written: Mutex<Vec<(tokio::time::Instant, svolder_proto::Message)>>,
    /// Whether a task takes the steps of the volume on its way ([`Steps::take`]).
    walked: AtomicBool,
    /// Off the air for good: not heard, not reached.
    gone: AtomicBool,
}

/// Take the device off the air for good: its link, if one is up, is cut.
fn go_away(current: &Mutex<Option<Current>>, air: &Air) {
    air.gone.store(true, Ordering::SeqCst);
    let ended = current.lock().expect("current link mutex").take().is_some();
    if ended {
        air.link_ended();
    }
}

impl Air {
    /// When an answer that goes out now arrives.
    fn answer_arrives(&self) -> tokio::time::Instant {
        let once = self.late_once.lock().expect("answer mutex").take();
        let after = *self.answers_after.lock().expect("answer mutex");
        tokio::time::Instant::now() + after + once.unwrap_or_default()
    }

    /// The device is on the air again after a link to it ended.
    fn link_ended(&self) {
        let mut advertised = self.advertised.lock().expect("advertised mutex");
        *advertised = match *advertised {
            Advertised::UntilReleased(_) => Advertised::Truthfully,
            Advertised::ThenAlways { next, .. } => Advertised::Always(next),
            other => other,
        };
    }
}

/// The link that is up: which `connect` opened it, and the sender its notifications go out on.
struct Current {
    /// The link's ordinal, the `connects` count when it was opened.
    token: usize,
    tx: mpsc::UnboundedSender<Note>,
}

/// One notification on its way: when it arrives, and its frame.
type Note = (tokio::time::Instant, Vec<u8>);

/// One write on its way to the device: when it lands, the link it went out on, and its frame.
type Landing = (tokio::time::Instant, usize, Vec<u8>);

/// What takes the steps of the volume on its way, one each time one is due, and reports each on the
/// link that is up then, if one is.
struct Steps {
    device: Arc<Mutex<FakeDevice>>,
    current: Arc<Mutex<Option<Current>>>,
    air: Arc<Air>,
}

impl Steps {
    /// When the next step is due: `None` once the volume stands, which ends the task there, so that
    /// the write that sends it on its way again starts another.
    fn due(&self) -> Option<std::time::Instant> {
        let device = self.device.lock().expect("device mutex");
        let due = device.next_step();
        if due.is_none() {
            self.air.walked.store(false, Ordering::SeqCst);
        }
        due
    }

    /// Take them until the volume stands.
    async fn take(self) {
        while let Some(due) = self.due() {
            tokio::time::sleep_until(due.into()).await;
            let now = tokio::time::Instant::now();
            let mut device = self.device.lock().expect("device mutex");
            let Some(report) = device.walk_on(now.into_std()) else {
                continue;
            };
            if self.air.answers_lost.load(Ordering::SeqCst) {
                continue;
            }
            let arrives = self.air.answer_arrives();
            let current = self.current.lock().expect("current link mutex");
            if let Some(current) = current.as_ref() {
                let _ = current.tx.send((arrives, report));
            }
        }
    }
}

/// A transport that talks to one in-process fake device.
pub struct FakeTransport {
    device: Arc<Mutex<FakeDevice>>,
    unit: UnitId,
    /// The link that is up, shared with every `FakeLink`. `connect` replaces it, ending the
    /// earlier link's stream; `sever` clears it without a replacement.
    current: Arc<Mutex<Option<Current>>>,
    /// How many times a caller has asked this transport to settle.
    settles: Arc<AtomicUsize>,
    /// The devices a caller asked this transport to settle, in order.
    settled: Arc<Mutex<Vec<UnitId>>>,
    /// The task [`drive_signal`] started, if one was asked for. The transport owns it, so
    /// letting the transport go stops the signal.
    signal: Mutex<Option<JoinHandle<()>>>,
    /// What the device says and does on the air.
    air: Arc<Air>,
}

/// The `key=value` pairs of `SVOLDER_FAKE_READINGS`, separated by commas, in order: the key is
/// a profile key or `loudness_strength`, the value a whole number from 0 to 255. An empty text is
/// no pair; an entry that is not `key=value` is an error naming it.
pub fn parse_readings(text: &str) -> Result<Vec<(String, u8)>, String> {
    let mut pairs = Vec::new();
    for entry in text.split(',').map(str::trim).filter(|e| !e.is_empty()) {
        let (key, value) = entry
            .split_once('=')
            .ok_or_else(|| format!("bad SVOLDER_FAKE_READINGS: {entry:?} is not key=value"))?;
        let value = value.trim().parse::<u8>().map_err(|_| {
            format!("bad SVOLDER_FAKE_READINGS: {entry:?} has no whole number from 0 to 255")
        })?;
        pairs.push((key.trim().to_string(), value));
    }
    Ok(pairs)
}

impl FakeTransport {
    /// Wrap a freshly seeded fake device for one product.
    pub fn from_profile(
        profile: &svolder_profiles::Profile,
        unit: UnitId,
        firmware_build: u16,
        passphrase: svolder_proto::Passphrase,
    ) -> Self {
        Self::from_device(
            FakeDevice::from_profile(profile, unit, firmware_build, passphrase),
            unit,
        )
    }

    /// Wrap a fake device that is already built.
    pub fn from_device(device: FakeDevice, unit: UnitId) -> Self {
        Self {
            device: Arc::new(Mutex::new(device)),
            unit,
            current: Arc::new(Mutex::new(None)),
            settles: Arc::new(AtomicUsize::new(0)),
            settled: Arc::default(),
            signal: Mutex::new(None),
            air: Arc::new(Air::default()),
        }
    }

    /// The transport the `SVOLDER_FAKE_*` knobs describe, as the environment gives them: the
    /// device [`FakeTransport::from_knobs`] builds, and with `SVOLDER_FAKE_MORE` set, the fleet
    /// of it and the devices that names ([`FakeFleet`]).
    pub fn transport_from_env(
        registry: &svolder_profiles::Registry,
    ) -> Result<Arc<dyn Transport>, String> {
        Self::transport_from_knobs(registry, |name| std::env::var(name).ok())
    }

    /// [`FakeTransport::transport_from_env`] with the knobs `knob` gives.
    pub fn transport_from_knobs(
        registry: &svolder_profiles::Registry,
        knob: impl Fn(&str) -> Option<String>,
    ) -> Result<Arc<dyn Transport>, String> {
        let first = Self::from_knobs(registry, &knob)?;
        match knob("SVOLDER_FAKE_MORE") {
            Some(more) => {
                let signal = knob("SVOLDER_FAKE_SIGNAL").as_deref() == Some("1");
                FakeFleet::from_more(registry, first, &more, signal)
                    .map(|fleet| Arc::new(fleet) as Arc<dyn Transport>)
            }
            None => Ok(Arc::new(first)),
        }
    }

    /// Build the fake device from the `SVOLDER_FAKE_*` knobs, as the environment gives them.
    pub fn from_env(registry: &svolder_profiles::Registry) -> Result<Self, String> {
        Self::from_knobs(registry, |name| std::env::var(name).ok())
    }

    /// Build the fake device from knobs `knob` answers by variable name, `None` for one that is
    /// not set:
    /// - `SVOLDER_FAKE_PROFILE`, the profile (default `gungnir2-v2`);
    /// - `SVOLDER_FAKE_UNIT`, the unit id (default `0102030405060708`);
    /// - `SVOLDER_FAKE_FIRMWARE`, the firmware build (default `3`);
    /// - `SVOLDER_FAKE_PASSPHRASE`, the code (`1234` by default, `none` for no passphrase, or
    ///   another 4-digit string);
    /// - `SVOLDER_FAKE_FAULTS`, `1` to seed every `Fault` control of the profile as active;
    /// - `SVOLDER_FAKE_READINGS`, readings the device starts with, `key=value` pairs separated by
    ///   commas (see [`parse_readings`]): a flag readout by its profile key, `usb_connected=1`,
    ///   and `loudness_strength=60`; an unknown key is an error;
    /// - `SVOLDER_FAKE_SIGNAL`, `1` to play a signal on the meters, which needs a profile whose
    ///   meters have a scale, such as `fake-amp`, and a Tokio runtime;
    /// - `SVOLDER_FAKE_LOKI_REPORTS`, `full` (the default) to report a Loki Max band on its own
    ///   three-id form, or `short` to report it on its two-id form (see
    ///   [`FakeDevice::report_aliases`]); any other value is an error naming both;
    /// - `SVOLDER_FAKE_SILENT_RECALL`, `1` to have a device-slot recall set the bands without
    ///   reporting them (see [`FakeDevice::silent_recall`]);
    /// - `SVOLDER_FAKE_QUIET_SAME`, `1` to have every control stay silent on a Command equal to
    ///   the value it holds (see [`FakeDevice::quiet_same`]);
    /// - `SVOLDER_FAKE_WALK_MS`, the milliseconds the volume takes for each step on its way to the
    ///   level written, reporting each (see [`FakeDevice::walk`]), which needs a Tokio runtime;
    /// - `SVOLDER_FAKE_DEAF_MS`, the milliseconds after an echo in which the device ignores what is
    ///   written to it (see [`FakeDevice::deaf`]);
    /// - `SVOLDER_FAKE_SEVER_AFTER_MS`, the milliseconds after which the first link is cut (see
    ///   [`FakeTransport::sever_next_link_after`]), which needs a Tokio runtime;
    /// - `SVOLDER_FAKE_GONE_AFTER_MS`, the milliseconds after which the device goes off the air
    ///   for good (see [`FakeTransport::go_away_after`]), which needs a Tokio runtime;
    /// - `SVOLDER_FAKE_GONE_FILE`, a path: the device goes off the air for good when a file
    ///   appears there (see [`FakeTransport::go_away_when_file`]), which needs a Tokio runtime.
    ///
    /// A value that does not parse is an error naming its variable. `SVOLDER_FAKE_MORE` is read
    /// by [`FakeTransport::transport_from_knobs`], and the knobs above describe the first device
    /// alone, except `SVOLDER_FAKE_SIGNAL`, which plays on every device of a fleet.
    pub fn from_knobs(
        registry: &svolder_profiles::Registry,
        knob: impl Fn(&str) -> Option<String>,
    ) -> Result<Self, String> {
        let profile_name = knob("SVOLDER_FAKE_PROFILE").unwrap_or_else(|| "gungnir2-v2".into());
        let profile = registry
            .get(&profile_name)
            .ok_or_else(|| format!("no profile {profile_name}"))?
            .clone();
        let unit: UnitId = knob("SVOLDER_FAKE_UNIT")
            .unwrap_or_else(|| "0102030405060708".into())
            .parse()
            .map_err(|_| "bad SVOLDER_FAKE_UNIT".to_string())?;
        let firmware: u16 = knob("SVOLDER_FAKE_FIRMWARE")
            .unwrap_or_else(|| "3".into())
            .parse()
            .map_err(|_| "bad SVOLDER_FAKE_FIRMWARE".to_string())?;
        let passphrase = svolder_proto::Passphrase::from_text(
            knob("SVOLDER_FAKE_PASSPHRASE").as_deref().unwrap_or("1234"),
        )
        .map_err(|e| format!("bad SVOLDER_FAKE_PASSPHRASE: {e}"))?;
        let report_aliases = match knob("SVOLDER_FAKE_LOKI_REPORTS").as_deref() {
            None | Some("full") => false,
            Some("short") => true,
            Some(other) => {
                return Err(format!(
                    "bad SVOLDER_FAKE_LOKI_REPORTS: {other:?} is neither full nor short"
                ));
            }
        };
        let silent_recall = knob("SVOLDER_FAKE_SILENT_RECALL").as_deref() == Some("1");
        let quiet_same = knob("SVOLDER_FAKE_QUIET_SAME").as_deref() == Some("1");
        let millis = |name: &str| match knob(name) {
            Some(ms) => ms
                .parse::<u64>()
                .map(Duration::from_millis)
                .map_err(|_| format!("bad {name}")),
            None => Ok(Duration::ZERO),
        };
        let mut device = FakeDevice::from_profile(&profile, unit, firmware, passphrase)
            .report_aliases(report_aliases)
            .silent_recall(silent_recall)
            .quiet_same(quiet_same)
            .walk(millis("SVOLDER_FAKE_WALK_MS")?)
            .deaf(millis("SVOLDER_FAKE_DEAF_MS")?);
        if let Some(text) = knob("SVOLDER_FAKE_READINGS") {
            for (key, value) in parse_readings(&text)? {
                device
                    .seed_reading(&key, value)
                    .map_err(|e| format!("bad SVOLDER_FAKE_READINGS: {e}"))?;
            }
        }
        let transport = Self::from_device(device, unit);
        if knob("SVOLDER_FAKE_FAULTS").as_deref() == Some("1") {
            let mut device = transport.device.lock().expect("device mutex");
            for control in &profile.controls {
                if control.kind == svolder_profiles::ControlKind::Fault {
                    device.set_raw(control.id, svolder_proto::Value::Bool(true));
                }
            }
        }
        let sever_after = knob("SVOLDER_FAKE_SEVER_AFTER_MS")
            .map(|ms| {
                ms.parse::<u64>()
                    .map_err(|_| "bad SVOLDER_FAKE_SEVER_AFTER_MS".to_string())
            })
            .transpose()?;
        let gone_after = knob("SVOLDER_FAKE_GONE_AFTER_MS")
            .map(|ms| {
                ms.parse::<u64>()
                    .map_err(|_| "bad SVOLDER_FAKE_GONE_AFTER_MS".to_string())
            })
            .transpose()?;
        if knob("SVOLDER_FAKE_SIGNAL").as_deref() == Some("1") {
            drive_signal(&transport, svolder_fake::SIGNAL_PERIOD);
        }
        if let Some(ms) = sever_after {
            transport.sever_next_link_after(Duration::from_millis(ms));
        }
        if let Some(ms) = gone_after {
            transport.go_away_after(Duration::from_millis(ms));
        }
        if let Some(path) = knob("SVOLDER_FAKE_GONE_FILE") {
            transport.go_away_when_file(path.into());
        }
        Ok(transport)
    }

    /// Say what the advertisement carries as the device's code from now on, which a test uses
    /// to hand a session a code that is not the device's.
    pub fn advertise(&self, how: Advertised) {
        *self.air.advertised.lock().expect("advertised mutex") = how;
    }

    /// Have the device advertise nothing once a link to it has been released, while
    /// [`Transport::held`] goes on answering with the advertisement it had: a device that is
    /// not heard again in the window a caller listens for.
    pub fn go_quiet_after_release(&self) {
        self.air.quiet_after_release.store(true, Ordering::SeqCst);
    }

    /// Have the device advertise again after `go_quiet_after_release`: it is heard from now on,
    /// and is not silenced by a later release either.
    pub fn speak_again(&self) {
        self.air.quiet_after_release.store(false, Ordering::SeqCst);
        self.air.quiet.store(false, Ordering::SeqCst);
    }

    /// How many links have been opened on this transport.
    pub fn connects(&self) -> usize {
        self.air.connects.load(Ordering::SeqCst)
    }

    /// How many links a caller has released with [`Link::disconnect`].
    pub fn releases(&self) -> usize {
        self.air.releases.load(Ordering::SeqCst)
    }

    /// Shared handle to the underlying device, for assertions in tests.
    pub fn device(&self) -> Arc<Mutex<FakeDevice>> {
        Arc::clone(&self.device)
    }

    /// How many times a caller has asked this transport to [`Transport::settle`], so a test
    /// can prove that a session waiting on the radio asks before it stops driving it.
    pub fn settles(&self) -> usize {
        self.settles.load(Ordering::SeqCst)
    }

    /// The devices a caller asked this transport to settle for, in order.
    pub fn settled(&self) -> Vec<UnitId> {
        self.settled.lock().expect("settled mutex").clone()
    }

    /// Test seam: cut the current link the way a device dropping the connection would,
    /// without a new `connect` replacing it. The next read of the notification stream the
    /// session holds ends, and any further write on that link fails.
    pub fn sever(&self) {
        *self.current.lock().expect("current link mutex") = None;
        self.air.link_ended();
    }

    /// Test seam: cut the next link `after` it comes up, the way a device dropping the
    /// connection would, once. The link is cut only if it is still the one up by then; the links
    /// after it are left alone. Needs a Tokio runtime at the `connect` it arms.
    pub fn sever_next_link_after(&self, after: Duration) {
        *self.air.sever_after.lock().expect("sever mutex") = Some(after);
    }

    /// Test seam: have the device say nothing for this long after each link from now on comes up,
    /// and then everything it had to say at once, as over a weak link: what it is asked for
    /// meanwhile is done. Read as the link's notifications are taken.
    pub fn speak_late(&self, after: Duration) {
        *self.air.speaks_after.lock().expect("silence mutex") = Some(after);
    }

    /// Test seam: have every answer to a write from now on arrive this long after the write, as over a
    /// radio: the device has done what it was told by then. What it reports on its own is not held
    /// up, but never overtakes an answer on its way.
    pub fn answer_late(&self, after: Duration) {
        *self.air.answers_after.lock().expect("answer mutex") = after;
    }

    /// Test seam: have the next answer alone, a step of a walk included, arrive this much later still.
    /// What comes after it does not overtake it.
    pub fn answer_later_once(&self, by: Duration) {
        *self.air.late_once.lock().expect("answer mutex") = Some(by);
    }

    /// Test seam: have what [`FakeTransport::turn`] does be reported as late as an answer
    /// ([`FakeTransport::answer_late`]) from now on, as over a radio.
    pub fn turn_late(&self, late: bool) {
        self.air.hands_late.store(late, Ordering::SeqCst);
    }

    /// Test seam: have every answer to a write from now on be `lost` on its way, or arrive again:
    /// the device has done what it was told. What it reports on its own arrives.
    pub fn lose_answers(&self, lost: bool) {
        self.air.answers_lost.store(lost, Ordering::SeqCst);
    }

    /// Test seam: have every write from now on reach the device this long after it went out, as
    /// over a radio, never before one written earlier: the device takes and answers it then. One on
    /// its way as its link ends is lost. Needs a Tokio runtime.
    pub fn land_late(&self, after: Duration) {
        *self.air.lands_after.lock().expect("landing mutex") = after;
    }

    /// Test seam: have the device report `message` on its own just before it takes the next write of
    /// that function, as one whose knob is turned while the write is on its way to it: the report is
    /// read as the write's answer is waited for.
    pub fn report_before_next_write(&self, message: svolder_proto::Message) {
        *self.air.reports_first.lock().expect("report mutex") = Some(message);
    }

    /// Test seam: take the device off the air `after` this long, for good: the link that is up
    /// is cut, and it is neither heard by a scan nor held nor reached afterwards. Needs a Tokio
    /// runtime.
    pub fn go_away_after(&self, after: Duration) {
        let current = Arc::clone(&self.current);
        let air = Arc::clone(&self.air);
        tokio::spawn(async move {
            tokio::time::sleep(after).await;
            go_away(&current, &air);
        });
    }

    /// Test seam: take the device off the air, as [`FakeTransport::go_away_after`] does, the
    /// moment a file appears at `path`, so a test drops the device on its own cue instead of on
    /// a clock. The path is looked at every 50 ms. Needs a Tokio runtime.
    pub fn go_away_when_file(&self, path: std::path::PathBuf) {
        let current = Arc::clone(&self.current);
        let air = Arc::clone(&self.air);
        tokio::spawn(async move {
            while !path.exists() {
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            go_away(&current, &air);
        });
    }

    /// Test seam: notify the current link of these statuses, as a device reporting on its own
    /// would. Nothing is sent while no link is up.
    pub fn push(&self, messages: &[svolder_proto::Message]) {
        let Ok(frame) = svolder_proto::encode_notification(messages) else {
            return;
        };
        if let Some(tx) = self.current_sender() {
            let _ = tx.send((tokio::time::Instant::now(), frame));
        }
    }

    /// Every value written so far on any link, with when it went out, whether or not the device took
    /// it: a control's, not a request for its readings.
    pub fn written(&self) -> Vec<(tokio::time::Instant, svolder_proto::Message)> {
        self.air.written.lock().expect("written mutex").clone()
    }

    /// Test seam: turn the device's own knob, so that the level `id` is at `raw`, wherever it was on
    /// its way to, or press a switch of its remote, and have it reported on the link that is up.
    pub fn turn(&self, id: svolder_proto::FunctionId, raw: i64) {
        let now = tokio::time::Instant::now();
        let mut device = self.device.lock().expect("device mutex");
        let report = device.turn(id, raw, now.into_std());
        let arrives = match self.air.hands_late.load(Ordering::SeqCst) {
            true => self.air.answer_arrives(),
            false => now,
        };
        if let (Some(tx), Some(report)) = (self.current_sender(), report) {
            let _ = tx.send((arrives, report));
        }
    }

    /// Test seam: have the device take the write `frame` now, from a listener on another way to it than
    /// this transport. What it reports goes to the link that is up, if one is. Returns whether the
    /// device was listening.
    pub fn ask_elsewhere(&self, frame: &[u8]) -> bool {
        let now = tokio::time::Instant::now().into_std();
        let hears = self.device.lock().expect("device mutex").hears(now);
        let nobody = || mpsc::unbounded_channel().0;
        let sender = self.current_sender().unwrap_or_else(nobody);
        let link = FakeLink {
            advert: self.advertisement(),
            token: usize::MAX,
            device: Arc::clone(&self.device),
            current: Arc::clone(&self.current),
            air: Arc::clone(&self.air),
            rx: Arc::default(),
        };
        link.take(frame, &sender);
        hears
    }

    /// The sender of the link that is up, if one is.
    fn current_sender(&self) -> Option<mpsc::UnboundedSender<Note>> {
        self.current
            .lock()
            .expect("current link mutex")
            .as_ref()
            .map(|current| current.tx.clone())
    }

    /// The advertisement the device broadcasts now, carrying the code [`FakeTransport::advertise`]
    /// says.
    pub fn advertisement(&self) -> Advertisement {
        let mut manufacturer = self
            .device
            .lock()
            .expect("device mutex")
            .manufacturer_data();
        let said = match *self.air.advertised.lock().expect("advertised mutex") {
            Advertised::Truthfully => None,
            Advertised::UntilReleased(code)
            | Advertised::Always(code)
            | Advertised::ThenAlways { stale: code, .. } => Some(code),
        };
        if let Some(code) = said {
            manufacturer.encrypted_passphrase = match code.is_none() {
                true => 0,
                false => svolder_proto::Passphrase::encrypt(
                    code.encoded(),
                    svolder_proto::Passphrase::advert_key(manufacturer.unit_id),
                ),
            };
        }
        let bytes = manufacturer.to_bytes().to_vec();
        Advertisement {
            manufacturer,
            rssi: Some(-50),
            record: Some(ManufacturerRecord {
                company_id: ADVERT_COMPANY_ID,
                bytes,
            }),
        }
    }
}

impl Drop for FakeTransport {
    /// The signal task holds the device and the notification slot itself, so nothing else
    /// would end it: it is stopped here, with the transport that started it.
    fn drop(&mut self) {
        if let Some(task) = self.signal.lock().expect("signal mutex").take() {
            task.abort();
        }
    }
}

/// Play a signal on the fake device's meters, one notification every `period` for as long as
/// the transport lives.
///
/// Nothing is sent while no link is up — a device off the air notifies nobody — and a device
/// whose meters have no scale has nothing to play, so the task ends at once. It must be
/// started inside a Tokio runtime, and the transport owns the one signal it plays: asking for
/// another replaces this one, and dropping the transport stops it.
pub fn drive_signal(transport: &FakeTransport, period: Duration) {
    let device = Arc::clone(&transport.device);
    let current = Arc::clone(&transport.current);
    let task = tokio::spawn(async move {
        let signal = Signal::new(1);
        let started = tokio::time::Instant::now();
        let mut ticks = tokio::time::interval(period);
        loop {
            ticks.tick().await;
            let elapsed = started.elapsed();
            let frame = {
                let mut device = device.lock().expect("device mutex");
                device.signal_frame(&|channel| signal.at(elapsed, channel))
            };
            let Some(frame) = frame else { return };
            // With no link there is nobody to tell, and a send fails only once the link's
            // own receiver has gone, which leaves nobody to tell either.
            let tx = current
                .lock()
                .expect("current link mutex")
                .as_ref()
                .map(|current| current.tx.clone());
            if let Some(tx) = tx {
                let _ = tx.send((tokio::time::Instant::now(), frame));
            }
        }
    });
    if let Some(playing) = transport.signal.lock().expect("signal mutex").replace(task) {
        playing.abort();
    }
}

#[async_trait]
impl Transport for FakeTransport {
    async fn scan(&self, _window: Duration) -> Result<Advertisements, BleError> {
        if self.air.quiet.load(Ordering::SeqCst) || self.air.gone.load(Ordering::SeqCst) {
            return Ok(stream::empty().boxed());
        }
        let advert = self.advertisement();
        let s: BoxStream<'static, Advertisement> = stream::once(async move { advert }).boxed();
        Ok(s)
    }

    /// The fake device is the only device there is, and the transport draws no line between
    /// what it can see now and what it holds, so this answers with the same advertisement
    /// `scan` does, and with it when the device is quiet too.
    async fn held(&self) -> Result<Advertisements, BleError> {
        if self.air.gone.load(Ordering::SeqCst) {
            return Ok(stream::empty().boxed());
        }
        let advert = self.advertisement();
        let s: BoxStream<'static, Advertisement> = stream::once(async move { advert }).boxed();
        Ok(s)
    }

    async fn connect(&self, unit: UnitId) -> Result<Box<dyn Link>, BleError> {
        if unit != self.unit || self.air.gone.load(Ordering::SeqCst) {
            return Err(BleError::NotFound);
        }
        let token = self.air.connects.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = mpsc::unbounded_channel();
        // Installing the fresh link drops whatever the slot held before, which ends the
        // notification stream of any link this one is replacing.
        *self.current.lock().expect("current link mutex") = Some(Current { token, tx });
        if let Some(after) = self.air.sever_after.lock().expect("sever mutex").take() {
            let current = Arc::clone(&self.current);
            let air = Arc::clone(&self.air);
            tokio::spawn(async move {
                tokio::time::sleep(after).await;
                let mut slot = current.lock().expect("current link mutex");
                if slot.as_ref().is_some_and(|c| c.token == token) {
                    *slot = None;
                    drop(slot);
                    air.link_ended();
                }
            });
        }
        Ok(Box::new(FakeLink {
            advert: self.advertisement(),
            token,
            device: Arc::clone(&self.device),
            current: Arc::clone(&self.current),
            air: Arc::clone(&self.air),
            rx: Arc::new(Mutex::new(Some(rx))),
        }))
    }

    /// Nothing here outlives the call that asked for it, so there is nothing to wait for; the
    /// ask itself is counted, and [`FakeTransport::settles`] reports it.
    async fn settle(&self, _bound: Duration) {
        self.settles.fetch_add(1, Ordering::SeqCst);
    }

    /// Records the device, then counts as a settle of everything.
    async fn settle_for(&self, unit: UnitId, bound: Duration) {
        self.settled.lock().expect("settled mutex").push(unit);
        self.settle(bound).await;
    }
}

/// One connection to the fake device. Writes are handled synchronously, unless a test asked for
/// them to land late ([`FakeTransport::land_late`]), and the resulting notifications are pushed
/// onto the notification channel.
#[derive(Clone)]
struct FakeLink {
    /// What the device advertised when the link was opened.
    advert: Advertisement,
    /// Which `connect` opened this link: it acts on the device only while it is the one up.
    token: usize,
    device: Arc<Mutex<FakeDevice>>,
    current: Arc<Mutex<Option<Current>>>,
    air: Arc<Air>,
    rx: Arc<Mutex<Option<mpsc::UnboundedReceiver<Note>>>>,
}

impl FakeLink {
    /// Keep the values `frame` writes ([`FakeTransport::written`]).
    fn note(&self, frame: &[u8]) {
        let Ok(decoded) = svolder_proto::decode_command(frame) else {
            return;
        };
        let now = tokio::time::Instant::now();
        let values = decoded.body.messages.into_iter();
        let values = values.filter(|m| !matches!(m.value, svolder_proto::Value::Data(_)));
        let mut written = self.air.written.lock().expect("written mutex");
        written.extend(values.map(|message| (now, message)));
    }

    /// The device takes the write `frame`: what it answers goes out to `sender`.
    fn take(&self, frame: &[u8], sender: &mpsc::UnboundedSender<Note>) {
        if let Some(report) = self.reported_first(frame) {
            let _ = sender.send((tokio::time::Instant::now(), report));
        }
        let notifications = {
            let mut device = self.device.lock().expect("device mutex");
            let now = tokio::time::Instant::now();
            let notifications = device.handle_at(frame, now.into_std());
            let sets_out = device.next_step().is_some();
            if sets_out && !self.air.walked.swap(true, Ordering::SeqCst) {
                let steps = Steps {
                    device: Arc::clone(&self.device),
                    current: Arc::clone(&self.current),
                    air: Arc::clone(&self.air),
                };
                tokio::spawn(steps.take());
            }
            notifications
        };
        if self.air.answers_lost.load(Ordering::SeqCst) {
            return;
        }
        if notifications.is_empty() {
            return;
        }
        let arrives = self.air.answer_arrives();
        for note in notifications {
            // A send fails only once the notification receiver has been dropped, so there
            // is nobody left to tell and the result is ignored.
            let _ = sender.send((arrives, note));
        }
    }

    /// When a write going out now lands, if it does not at once: when its time on the way is over
    /// and every write before it has landed.
    fn lands(&self) -> Option<tokio::time::Instant> {
        let now = tokio::time::Instant::now();
        let at = now + *self.air.lands_after.lock().expect("landing mutex");
        let landing = self.air.landing.lock().expect("landing mutex");
        let before = landing.back().map(|(at, ..)| *at);
        (before.is_some() || at > now).then(|| before.map_or(at, |before| before.max(at)))
    }

    /// The device takes every write whose time on the way is over, the oldest first.
    fn land_due(&self) {
        let now = tokio::time::Instant::now();
        let due = || {
            let mut landing = self.air.landing.lock().expect("landing mutex");
            landing.pop_front_if(|(at, ..)| *at <= now)
        };
        while let Some((_, token, frame)) = due() {
            if let Some(sender) = self.sender_of(token) {
                self.take(&frame, &sender);
            }
        }
    }

    /// The report a test asked for before the write `frame`, as a frame, when `frame` writes its
    /// function ([`FakeTransport::report_before_next_write`]).
    fn reported_first(&self, frame: &[u8]) -> Option<Vec<u8>> {
        let mut first = self.air.reports_first.lock().expect("report mutex");
        let id = first.as_ref()?.id;
        let written = svolder_proto::decode_command(frame).ok()?.body.messages;
        written.iter().find(|m| m.id == id)?;
        svolder_proto::encode_notification(&[first.take()?]).ok()
    }

    /// This link's sender while it is the link that is up; `None` once it was severed,
    /// released or replaced.
    fn sender(&self) -> Option<mpsc::UnboundedSender<Note>> {
        self.sender_of(self.token)
    }

    /// The sender of the link `token`, while it is the link that is up.
    fn sender_of(&self, token: usize) -> Option<mpsc::UnboundedSender<Note>> {
        self.current
            .lock()
            .expect("current link mutex")
            .as_ref()
            .filter(|current| current.token == token)
            .map(|current| current.tx.clone())
    }
}

#[async_trait]
impl Link for FakeLink {
    async fn write(&self, frame: &[u8]) -> Result<(), BleError> {
        let Some(sender) = self.sender() else {
            return Err(BleError::Connection("link severed".into()));
        };
        self.note(frame);
        let Some(at) = self.lands() else {
            self.take(frame, &sender);
            return Ok(());
        };
        let on_way = (at, self.token, frame.to_vec());
        let mut landing = self.air.landing.lock().expect("landing mutex");
        landing.push_back(on_way);
        let link = self.clone();
        tokio::spawn(async move {
            tokio::time::sleep_until(at).await;
            link.land_due();
        });
        Ok(())
    }

    fn notifications(&self) -> Notifications {
        let Some(rx) = self.rx.lock().expect("rx mutex").take() else {
            return stream::empty().boxed();
        };
        let notes = UnboundedReceiverStream::new(rx).then(|(arrives, frame)| async move {
            // What has arrived is handed over without a timer, which could hold it up a tick.
            if arrives > tokio::time::Instant::now() {
                tokio::time::sleep_until(arrives).await;
            }
            frame
        });
        match *self.air.speaks_after.lock().expect("silence mutex") {
            Some(after) => stream::once(async move {
                tokio::time::sleep(after).await;
                notes
            })
            .flatten()
            .boxed(),
            None => notes.boxed(),
        }
    }

    fn advertisement(&self) -> Option<&Advertisement> {
        Some(&self.advert)
    }

    async fn disconnect(&self) -> Result<(), BleError> {
        self.air.releases.fetch_add(1, Ordering::SeqCst);
        let mut current = self.current.lock().expect("current link mutex");
        // Only the link that is up holds the device: a replaced link's release leaves it be.
        if current.as_ref().is_some_and(|c| c.token == self.token) {
            *current = None;
            drop(current);
            self.air.link_ended();
            if self.air.quiet_after_release.load(Ordering::SeqCst) {
                self.air.quiet.store(true, Ordering::SeqCst);
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::builtin;
    use crate::transport::Listening;
    use svolder_profiles::Registry;
    use svolder_proto::{
        FunctionId, Message, Passphrase, UnitId, Value, decode_notification, encode_command,
    };

    /// A listening that wants one unit, or none, and records what it hears.
    struct Wanting {
        unit: Option<UnitId>,
        heard: Mutex<Vec<UnitId>>,
        done: bool,
    }

    impl Listening for Wanting {
        fn wants(&self, unit: UnitId) -> bool {
            self.unit == Some(unit)
        }

        fn heard(&self, advert: &Advertisement) {
            self.heard.lock().unwrap().push(advert.unit_id());
        }

        fn done(&self) -> bool {
            self.done
        }
    }

    /// The advert carries the record a radio would deliver: company id `0xFFFF`, the device's
    /// 27 manufacturer bytes.
    #[test]
    fn the_fake_advert_carries_its_record() {
        let t = transport();
        let want = t.device().lock().unwrap().manufacturer_data().to_bytes();
        assert_eq!(
            t.advertisement().record,
            Some(ManufacturerRecord {
                company_id: 0xFFFF,
                bytes: want.to_vec()
            })
        );
    }

    /// The record stays the manufacturer data's bytes when the advert says another code.
    #[test]
    fn the_fake_record_follows_an_advertised_code() {
        let t = transport();
        t.advertise(Advertised::Always(
            Passphrase::from_digits([9, 8, 7, 6]).unwrap(),
        ));
        let advert = t.advertisement();
        assert_ne!(advert.manufacturer.encrypted_passphrase, 0);
        let record = advert.record.expect("a record");
        assert_eq!(record.bytes, advert.manufacturer.to_bytes().to_vec());
    }

    /// Writes asked to land late reach the device in the order they were made, each no sooner than
    /// its time on the way, and one still on its way as the link ends never does.
    #[tokio::test(start_paused = true)]
    async fn a_late_write_lands_in_its_turn() {
        let id = FunctionId::one(10);
        let t = transport();
        let level = || {
            let device = t.device();
            let device = device.lock().unwrap();
            device.reading(id).and_then(|value| value.as_i64())
        };
        let code = Passphrase::from_text("1234").unwrap();
        let write = |raw| encode_command(&Message::command(id, Value::U8(raw)), code).unwrap();
        let link = t.connect(unit()).await.unwrap();
        for (after, raw) in [(40, 50), (10, 60), (0, 70)] {
            t.land_late(Duration::from_millis(after));
            link.write(&write(raw)).await.unwrap();
        }
        let before = level();
        tokio::time::sleep(Duration::from_millis(39)).await;
        assert_eq!(level(), before, "nothing overtakes the first");
        tokio::time::sleep(Duration::from_millis(2)).await;
        assert_eq!(level(), Some(70), "the last one made stands");

        t.land_late(Duration::from_millis(10));
        link.write(&write(80)).await.unwrap();
        t.sever();
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert_eq!(level(), Some(70), "lost with its link");
    }

    /// A listen over the fake hands the device over when it is wanted, and only then.
    #[tokio::test]
    async fn a_listen_hands_over_the_device_only_when_it_is_wanted() {
        let t = transport();
        let wanting = Wanting {
            unit: Some(unit()),
            heard: Mutex::new(Vec::new()),
            done: false,
        };
        t.listen(Duration::from_millis(10), &wanting).await.unwrap();
        assert_eq!(*wanting.heard.lock().unwrap(), vec![unit()]);

        let stranger = Wanting {
            unit: Some("AABBCCDDEEFF0011".parse().unwrap()),
            heard: Mutex::new(Vec::new()),
            done: false,
        };
        t.listen(Duration::from_millis(10), &stranger)
            .await
            .unwrap();
        assert!(stranger.heard.lock().unwrap().is_empty());
    }

    /// A listen that has nobody left to listen for hands nothing over.
    #[tokio::test]
    async fn a_listen_that_is_done_hands_nothing_over() {
        let t = transport();
        let done = Wanting {
            unit: Some(unit()),
            heard: Mutex::new(Vec::new()),
            done: true,
        };
        t.listen(Duration::from_millis(10), &done).await.unwrap();
        assert!(done.heard.lock().unwrap().is_empty());
    }

    fn transport() -> FakeTransport {
        let code = Passphrase::from_digits([1, 2, 3, 4]).unwrap();
        FakeTransport::from_profile(&builtin("gungnir2-v2"), unit(), 3, code)
    }

    /// A transport over the fake amplifier, whose meters have the scale a signal needs.
    fn amp_transport() -> FakeTransport {
        FakeTransport::from_profile(&builtin("fake-amp"), unit(), 3, Passphrase::NONE)
    }

    fn unit() -> UnitId {
        "0102030405060708".parse().unwrap()
    }

    /// A transport that counts its scans and hears nothing.
    struct CountingScans(AtomicUsize);

    #[async_trait::async_trait]
    impl Transport for CountingScans {
        async fn scan(&self, _window: Duration) -> Result<Advertisements, BleError> {
            self.0.fetch_add(1, Ordering::SeqCst);
            Ok(stream::empty().boxed())
        }

        async fn connect(&self, _unit: UnitId) -> Result<Box<dyn Link>, BleError> {
            Err(BleError::NotFound)
        }
    }

    /// A transport whose scan lists the amplifier twice.
    struct Repeating(FakeTransport);

    #[async_trait::async_trait]
    impl Transport for Repeating {
        async fn scan(&self, window: Duration) -> Result<Advertisements, BleError> {
            let once: Vec<Advertisement> = self.0.scan(window).await?.collect().await;
            Ok(stream::iter(once.iter().chain(once.iter()).cloned().collect::<Vec<_>>()).boxed())
        }

        async fn connect(&self, _unit: UnitId) -> Result<Box<dyn Link>, BleError> {
            Err(BleError::NotFound)
        }
    }

    /// A device a scan lists twice is handed over once.
    #[tokio::test]
    async fn a_listen_hands_a_device_over_once() {
        let t = Repeating(transport());
        let wanting = Wanting {
            unit: Some(unit()),
            heard: Mutex::new(Vec::new()),
            done: false,
        };
        t.listen(Duration::from_millis(10), &wanting).await.unwrap();
        assert_eq!(*wanting.heard.lock().unwrap(), vec![unit()]);
    }

    /// A listen with nobody to listen for does not scan at all.
    #[tokio::test]
    async fn a_listen_that_is_done_before_it_starts_does_not_scan() {
        let t = CountingScans(AtomicUsize::new(0));
        let done = Wanting {
            unit: None,
            heard: Mutex::new(Vec::new()),
            done: true,
        };
        t.listen(Duration::from_secs(5), &done).await.unwrap();
        assert_eq!(t.0.load(Ordering::SeqCst), 0);
    }

    /// The next notification on a link, or a failure naming how long it waited.
    async fn next_frame(notes: &mut Notifications) -> Vec<u8> {
        tokio::time::timeout(Duration::from_secs(5), notes.next())
            .await
            .expect("a notification within five seconds")
            .expect("the notification stream is still open")
    }

    /// The signal plays on the link: every reading is a meter status, and the pushed frames
    /// carry a reading for each of the two meters.
    #[tokio::test]
    async fn the_signal_pushes_meter_readings_onto_the_link() {
        let t = amp_transport();
        let link = t.connect(unit()).await.unwrap();
        let mut notes = link.notifications();
        drive_signal(&t, Duration::from_millis(10));
        for _ in 0..3 {
            let n = decode_notification(&next_frame(&mut notes).await).unwrap();
            let ids: Vec<FunctionId> = n.messages.iter().map(|m| m.id).collect();
            assert_eq!(ids, vec![FunctionId::two(20, 1), FunctionId::two(20, 2)]);
            for m in &n.messages {
                let Value::U16(raw) = m.value else {
                    panic!("a meter reads a u16, got {:?}", m.value)
                };
                assert!((160..=350).contains(&raw), "{raw} is on the meter's scale");
            }
        }
    }

    /// A device whose meters have no scale has nothing to play, so a signal asked for on one
    /// sends nothing rather than pushing empty frames at whatever is listening.
    #[tokio::test]
    async fn a_dac_plays_no_signal() {
        let t = transport();
        let link = t.connect(unit()).await.unwrap();
        let mut notes = link.notifications();
        drive_signal(&t, Duration::from_millis(10));
        let quiet = tokio::time::timeout(Duration::from_millis(300), notes.next()).await;
        assert!(quiet.is_err(), "nothing should have arrived, got {quiet:?}");
    }

    /// The transport owns the signal: once it is gone the pushing stops, so a fake a session
    /// has let go of does not go on notifying the link it left behind.
    #[tokio::test]
    async fn dropping_the_transport_stops_the_signal() {
        let t = amp_transport();
        let link = t.connect(unit()).await.unwrap();
        let mut notes = link.notifications();
        drive_signal(&t, Duration::from_millis(5));
        // One frame first, so the signal is proven to be playing before it is taken away.
        let _ = next_frame(&mut notes).await;
        drop(t);
        // What the channel already held drains at once; a signal still playing would keep
        // refilling it and the drain would never come up empty.
        for drained in 0..200 {
            match tokio::time::timeout(Duration::from_millis(300), notes.next()).await {
                Err(_) | Ok(None) => return,
                Ok(Some(_)) => assert!(
                    drained < 199,
                    "the signal was still playing after the transport was dropped"
                ),
            }
        }
    }

    /// The transport owns one signal at a time: asking for a second while the first is still
    /// running stops the first task rather than leaking it, so only the second goes on
    /// notifying the link.
    #[tokio::test]
    async fn starting_a_second_signal_stops_the_first() {
        let t = amp_transport();
        let _link = t.connect(unit()).await.unwrap();
        drive_signal(&t, Duration::from_millis(10));
        let first = t
            .signal
            .lock()
            .expect("signal mutex")
            .as_ref()
            .expect("the first signal is running")
            .abort_handle();
        assert!(!first.is_finished(), "the first signal had already ended");

        drive_signal(&t, Duration::from_millis(10));
        tokio::task::yield_now().await;
        assert!(
            first.is_finished(),
            "starting a second signal left the first one running"
        );
    }

    #[tokio::test]
    async fn scan_yields_the_device() {
        let t = transport();
        let mut adverts = t.scan(Duration::from_millis(10)).await.unwrap();
        let a = adverts.next().await.expect("one advertisement");
        assert_eq!(a.product_name(), Some("Gungnir 2"));
        assert_eq!(a.unit_id().to_string(), "0102030405060708");
    }

    #[tokio::test]
    async fn held_yields_the_device() {
        let t = transport();
        let mut adverts = t.held().await.unwrap();
        let a = adverts.next().await.expect("one advertisement");
        assert_eq!(a.unit_id().to_string(), "0102030405060708");
    }

    #[tokio::test]
    async fn connect_write_refresh_yields_statuses() {
        let t = transport();
        let unit = "0102030405060708".parse::<UnitId>().unwrap();
        let link = t.connect(unit).await.unwrap();
        let mut notes = link.notifications();
        let pass = Passphrase::from_digits([1, 2, 3, 4]).unwrap();
        let refresh = encode_command(
            &Message::command(FunctionId::one(1), Value::Data(vec![])),
            pass,
        )
        .unwrap();
        link.write(&refresh).await.unwrap();
        let bytes = notes.next().await.expect("a notification");
        let n = decode_notification(&bytes).unwrap();
        assert!(
            n.messages.iter().any(|m| m.id == FunctionId::one(10)),
            "volume status present"
        );
    }

    #[tokio::test]
    async fn connect_to_a_stranger_is_not_found() {
        let t = transport();
        let other = "AABBCCDDEEFF0011".parse::<UnitId>().unwrap();
        assert!(matches!(t.connect(other).await, Err(BleError::NotFound)));
    }

    /// A late answer has the device do what it was told at once and say so later, and what it reports
    /// on its own meanwhile comes behind that answer.
    #[tokio::test(start_paused = true)]
    async fn a_late_answer_comes_after_the_write_was_done() {
        let volume = FunctionId::one(10);
        let t = transport();
        let link = t.connect(unit()).await.unwrap();
        let mut notes = link.notifications();
        t.answer_late(Duration::from_millis(80));
        let code = Passphrase::from_digits([1, 2, 3, 4]).unwrap();
        let set = encode_command(&Message::command(volume, Value::U8(40)), code).unwrap();
        let sent = tokio::time::Instant::now();
        link.write(&set).await.unwrap();
        let held = t.device().lock().unwrap().reading(volume).unwrap().as_i64();
        assert_eq!(held, Some(40));
        t.push(&[Message::status(volume, Value::U8(41))]);
        for raw in [40, 41] {
            let note = decode_notification(&notes.next().await.expect("a note")).unwrap();
            assert_eq!(note.messages[0].value.as_i64(), Some(raw));
            assert!(sent.elapsed() >= Duration::from_millis(80));
        }
    }

    /// An armed sever cuts the next link once its delay has passed, and that link only.
    #[tokio::test(start_paused = true)]
    async fn an_armed_sever_cuts_the_next_link_once_after_its_delay() {
        let t = transport();
        t.sever_next_link_after(Duration::from_millis(500));
        let first = t.connect(unit()).await.unwrap();
        tokio::time::sleep(Duration::from_millis(499)).await;
        first
            .write(&refresh())
            .await
            .expect("the link is up until its delay has passed");
        tokio::time::sleep(Duration::from_millis(2)).await;
        assert!(
            first.write(&refresh()).await.is_err(),
            "the link outlived its delay"
        );
        let second = t.connect(unit()).await.unwrap();
        tokio::time::sleep(Duration::from_secs(5)).await;
        second
            .write(&refresh())
            .await
            .expect("the sever was armed for one link only");
    }

    /// A device gone after its time has its link cut, and is neither heard nor reached again.
    #[tokio::test(start_paused = true)]
    async fn a_device_gone_after_its_time_is_out_of_reach() {
        let t = transport();
        let unit: UnitId = "0102030405060708".parse().unwrap();
        let _link = t.connect(unit).await.unwrap();
        t.go_away_after(Duration::from_millis(100));
        tokio::time::sleep(Duration::from_millis(150)).await;
        assert!(t.current.lock().unwrap().is_none(), "the link was not cut");
        assert!(
            t.scan(Duration::from_millis(10))
                .await
                .unwrap()
                .next()
                .await
                .is_none()
        );
        assert!(t.held().await.unwrap().next().await.is_none());
        assert!(t.connect(unit).await.is_err());
    }

    /// A device told to go when a file appears stays on the air until the file is there, then is
    /// cut and out of reach.
    #[tokio::test(start_paused = true)]
    async fn a_device_gone_when_a_file_appears_stays_until_then() {
        let dir = std::env::temp_dir().join(format!("svolder-fake-gone-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("drop");
        let _ = std::fs::remove_file(&file);
        let t = transport();
        let unit: UnitId = "0102030405060708".parse().unwrap();
        let _link = t.connect(unit).await.unwrap();
        t.go_away_when_file(file.clone());
        tokio::time::sleep(Duration::from_millis(500)).await;
        assert!(
            t.current.lock().unwrap().is_some(),
            "the link was cut early"
        );
        std::fs::write(&file, b"").unwrap();
        tokio::time::sleep(Duration::from_millis(150)).await;
        assert!(t.current.lock().unwrap().is_none(), "the link was not cut");
        assert!(t.connect(unit).await.is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// `SVOLDER_FAKE_READINGS` text is `key=value` pairs; anything else is refused naming it.
    #[test]
    fn readings_parse_as_pairs() {
        assert_eq!(
            parse_readings("usb_connected=1, loudness_strength=60").unwrap(),
            vec![
                ("usb_connected".to_string(), 1),
                ("loudness_strength".to_string(), 60)
            ]
        );
        assert_eq!(parse_readings("").unwrap(), vec![]);
        for bad in ["usb_connected", "usb_connected=yes", "usb_connected=256"] {
            let err = parse_readings(bad).unwrap_err();
            assert!(
                err.contains("SVOLDER_FAKE_READINGS") && err.contains(bad),
                "got {err}"
            );
        }
    }

    /// The knob seeds what the fake device reports, and an unknown key is refused naming it.
    #[test]
    fn the_readings_knob_seeds_the_device() {
        let reg = Registry::builtin().unwrap();
        let knobs = |n: &str| match n {
            "SVOLDER_FAKE_PROFILE" => Some("bifrost3".to_string()),
            "SVOLDER_FAKE_READINGS" => Some("usb_connected=1,loudness_strength=60".to_string()),
            _ => None,
        };
        let transport = FakeTransport::from_knobs(&reg, knobs).expect("the readings seed");
        let device = transport.device();
        let device = device.lock().unwrap();
        let eq = Registry::builtin()
            .unwrap()
            .get("bifrost3")
            .unwrap()
            .eq
            .clone()
            .unwrap();
        assert_eq!(
            device.reading(svolder_proto::FunctionId::one(7)),
            Some(svolder_proto::Value::Bool(true))
        );
        assert_eq!(
            device.reading(eq.loudness_id()),
            Some(svolder_proto::Value::U8(60))
        );
        let err = FakeTransport::from_knobs(&reg, |n| match n {
            "SVOLDER_FAKE_READINGS" => Some("no_such_key=1".to_string()),
            _ => None,
        })
        .err()
        .expect("an unknown key is refused");
        assert!(
            err.contains("SVOLDER_FAKE_READINGS") && err.contains("no_such_key"),
            "got {err}"
        );
    }

    /// A knob that does not parse is refused in words that name its variable, and an unset one
    /// takes its default.
    #[test]
    fn a_bad_knob_names_its_variable() {
        let reg = Registry::builtin().unwrap();
        for (name, value) in [
            ("SVOLDER_FAKE_UNIT", "xyz"),
            ("SVOLDER_FAKE_FIRMWARE", "many"),
            ("SVOLDER_FAKE_PASSPHRASE", "12"),
            ("SVOLDER_FAKE_SEVER_AFTER_MS", "soon"),
            ("SVOLDER_FAKE_GONE_AFTER_MS", "soon"),
        ] {
            let err = FakeTransport::from_knobs(&reg, |n| (n == name).then(|| value.to_string()))
                .err()
                .unwrap_or_else(|| panic!("{name}={value} was accepted"));
            assert!(err.contains(name), "got {err}");
        }
        let err = FakeTransport::from_knobs(&reg, |n| {
            (n == "SVOLDER_FAKE_PROFILE").then(|| "no-such".to_string())
        })
        .err()
        .expect("an unknown profile is refused");
        assert!(err.contains("no-such"), "got {err}");
        let defaults = FakeTransport::from_knobs(&reg, |_| None).expect("the defaults build");
        assert_eq!(defaults.unit, unit());
    }

    /// A fake Loki Max from the knobs `set` names, with no passphrase.
    fn loki_with(set: &[(&str, &str)]) -> Result<FakeTransport, String> {
        let reg = Registry::builtin().unwrap();
        FakeTransport::from_knobs(&reg, |n| {
            match n {
                "SVOLDER_FAKE_PROFILE" => Some("lokimax"),
                "SVOLDER_FAKE_PASSPHRASE" => Some("none"),
                _ => set.iter().find(|(name, _)| *name == n).map(|(_, v)| *v),
            }
            .map(str::to_string)
        })
    }

    /// What the fake Loki Max in `t` answers to `command`, decoded.
    fn answer(t: &FakeTransport, command: Message) -> Vec<svolder_proto::Notification> {
        let frame = encode_command(&command, Passphrase::NONE).unwrap();
        t.device()
            .lock()
            .unwrap()
            .handle(&frame)
            .iter()
            .map(|n| decode_notification(n).unwrap())
            .collect()
    }

    /// `SVOLDER_FAKE_LOKI_REPORTS` is `full` (the default) for a band reported on its own three-id
    /// form or `short` for its two-id form, and anything else is refused in words that name the
    /// variable and both values.
    #[test]
    fn the_loki_reports_knob_takes_full_or_short_and_refuses_the_rest() {
        let band_write = || Message::command(FunctionId::three(6, 1, 3), Value::U8(20));
        for set in [&[][..], &[("SVOLDER_FAKE_LOKI_REPORTS", "full")][..]] {
            let t = loki_with(set).unwrap();
            assert_eq!(
                answer(&t, band_write())[0].messages[0].id,
                FunctionId::three(6, 1, 3)
            );
        }
        let t = loki_with(&[("SVOLDER_FAKE_LOKI_REPORTS", "short")]).unwrap();
        assert_eq!(
            answer(&t, band_write())[0].messages[0].id,
            FunctionId::two(6, 1)
        );
        let err = loki_with(&[("SVOLDER_FAKE_LOKI_REPORTS", "long")])
            .err()
            .expect("another value is refused");
        for word in ["SVOLDER_FAKE_LOKI_REPORTS", "full", "short"] {
            assert!(err.contains(word), "{word} missing from {err}");
        }
    }

    /// `SVOLDER_FAKE_SILENT_RECALL=1` makes the fake set the bands on a recall without reporting
    /// them; unset, a recall reports what it changed.
    #[test]
    fn the_silent_recall_knob_reaches_the_fake() {
        let recall = || Message::command(FunctionId::three(7, 2, 1), Value::Data(Vec::new()));
        for (set, reports) in [
            (&[][..], true),
            (&[("SVOLDER_FAKE_SILENT_RECALL", "1")][..], false),
        ] {
            let t = loki_with(set).unwrap();
            t.device()
                .lock()
                .unwrap()
                .set_raw(FunctionId::three(6, 1, 3), Value::U8(30));
            assert_eq!(!answer(&t, recall()).is_empty(), reports, "{set:?}");
        }
    }

    /// `SVOLDER_FAKE_QUIET_SAME=1` makes a repeated Command of any control go unreported; unset,
    /// every repeat is reported.
    #[test]
    fn the_quiet_same_knob_reaches_the_fake() {
        for (set, reports) in [
            (&[][..], true),
            (&[("SVOLDER_FAKE_QUIET_SAME", "1")][..], false),
        ] {
            let t = loki_with(set).unwrap();
            let band = || Message::command(FunctionId::three(6, 1, 3), Value::U8(30));
            assert!(!answer(&t, band()).is_empty(), "a change is reported");
            assert_eq!(!answer(&t, band()).is_empty(), reports, "{set:?}");
        }
    }

    /// `SVOLDER_FAKE_WALK_MS` has the volume take a step at a time and report each on the link, and
    /// `SVOLDER_FAKE_DEAF_MS` has the device ignore what comes too soon after an echo; unset, the
    /// level written is reported at once. One that is no number is refused by name.
    #[tokio::test(start_paused = true)]
    async fn the_walk_and_deaf_knobs_reach_the_fake() {
        let volume = FunctionId::one(6);
        let kara = |knobs: &[(&str, &str)]| {
            let knobs = [&[("SVOLDER_FAKE_PROFILE", "kara")][..], knobs].concat();
            let registry = Registry::builtin().unwrap();
            let value = |name: &str| knobs.iter().find(|(knob, _)| *knob == name);
            let read = |name: &str| value(name).map(|(_, value)| value.to_string());
            FakeTransport::from_knobs(&registry, read)
        };
        for knob in ["SVOLDER_FAKE_WALK_MS", "SVOLDER_FAKE_DEAF_MS"] {
            let refused = kara(&[(knob, "soon")]).err().expect("not a number");
            assert_eq!(refused, format!("bad {knob}"));
        }
        let code = Passphrase::from_text("1234").unwrap();
        let write = |id, value| {
            let command = Message::command(FunctionId::one(id), value);
            encode_command(&command, code).unwrap()
        };
        let walks = [
            ("SVOLDER_FAKE_WALK_MS", "300"),
            ("SVOLDER_FAKE_DEAF_MS", "200"),
        ];
        for (knobs, steps, muted) in [
            (&[][..], vec![(0, 32)], true),
            (&walks[..], vec![(300, 31), (600, 32)], false),
        ] {
            let t = kara(knobs).unwrap();
            t.device().lock().unwrap().set_raw(volume, Value::U8(30));
            let link = t.connect(unit()).await.unwrap();
            let mut notes = link.notifications();
            let began = tokio::time::Instant::now();
            link.write(&write(6, Value::U8(32))).await.unwrap();
            for (after, level) in steps {
                let report = decode_notification(&next_frame(&mut notes).await).unwrap();
                assert_eq!(report.messages[0].value.as_i64(), Some(level));
                assert_eq!(began.elapsed().as_millis(), after);
            }
            link.write(&write(4, Value::Bool(true))).await.unwrap();
            let mute = t.device().lock().unwrap().reading(FunctionId::one(4));
            assert_eq!(mute, Some(Value::Bool(muted)), "just after the echo");
            let written: Vec<_> = t.written().into_iter().map(|(_, m)| m.value).collect();
            assert_eq!(written, [Value::U8(32), Value::Bool(true)], "both went out");
        }
    }

    /// A volume on its way goes on with its link gone, and a write that turns it is walked to from
    /// where it is; the knob ends it.
    #[tokio::test(start_paused = true)]
    async fn a_walk_goes_on_without_a_link() {
        let volume = FunctionId::one(6);
        let device = FakeDevice::from_profile(&builtin("kara"), unit(), 3, Passphrase::NONE);
        let t = FakeTransport::from_device(device.walk(Duration::from_millis(300)), unit());
        t.device().lock().unwrap().set_raw(volume, Value::U8(30));
        let level = || {
            let device = t.device();
            let device = device.lock().unwrap();
            device.reading(volume).and_then(|value| value.as_i64())
        };
        let write = |raw| {
            let command = Message::command(volume, Value::U8(raw));
            encode_command(&command, Passphrase::NONE).unwrap()
        };
        let link = t.connect(unit()).await.unwrap();
        link.write(&write(40)).await.unwrap();
        tokio::time::sleep(Duration::from_millis(650)).await;
        t.sever();
        assert_eq!(level(), Some(32));
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert_eq!(level(), Some(33));

        let link = t.connect(unit()).await.unwrap();
        link.write(&write(31)).await.unwrap();
        tokio::time::sleep(Duration::from_secs(5)).await;
        assert_eq!(level(), Some(31), "it turned");
        link.write(&write(60)).await.unwrap();
        tokio::time::sleep(Duration::from_millis(350)).await;
        t.turn(volume, 20);
        tokio::time::sleep(Duration::from_secs(5)).await;
        assert_eq!(level(), Some(20), "the knob took over");
    }

    /// A refresh frame under the fake's code.
    fn refresh() -> Vec<u8> {
        encode_command(
            &Message::command(FunctionId::one(1), Value::Data(vec![])),
            Passphrase::from_digits([1, 2, 3, 4]).unwrap(),
        )
        .unwrap()
    }

    /// A link `connect` has replaced is gone: it writes nothing onto the link that replaced it,
    /// and its release leaves that link up.
    #[tokio::test]
    async fn a_replaced_link_neither_writes_on_nor_releases_its_successor() {
        let t = transport();
        let old = t.connect(unit()).await.unwrap();
        let new = t.connect(unit()).await.unwrap();
        let mut notes = new.notifications();
        assert!(
            old.write(&refresh()).await.is_err(),
            "the replaced link wrote on the one that replaced it"
        );
        old.disconnect().await.unwrap();
        new.write(&refresh())
            .await
            .expect("the live link still writes after the old one's release");
        let n = decode_notification(&next_frame(&mut notes).await).unwrap();
        assert!(n.messages.iter().any(|m| m.id == FunctionId::one(10)));
        assert_eq!(
            t.releases(),
            1,
            "a release is counted whichever link it was"
        );
    }

    /// Disconnecting clears the shared sender slot, so the notification stream the link
    /// handed out ends rather than waiting for something that will never arrive.
    #[tokio::test]
    async fn disconnecting_ends_the_notification_stream() {
        let t = transport();
        let link = t.connect(unit()).await.unwrap();
        let mut notes = link.notifications();
        link.disconnect().await.unwrap();
        let ended = tokio::time::timeout(Duration::from_millis(300), notes.next()).await;
        assert!(matches!(ended, Ok(None)), "got {ended:?}");
    }

    /// The receiver is handed out once; a second call finds nothing left to take and comes
    /// back with a stream that is already over.
    #[tokio::test]
    async fn a_second_call_to_notifications_is_already_ended() {
        let t = transport();
        let link = t.connect(unit()).await.unwrap();
        let _first = link.notifications();
        let mut second = link.notifications();
        assert!(second.next().await.is_none());
    }

    /// Nobody is left to read a write's notifications once the receiver has been dropped, but
    /// the write itself still succeeds: a send failing is not a write failing.
    #[tokio::test]
    async fn a_write_after_the_receiver_is_dropped_still_succeeds() {
        let t = transport();
        let link = t.connect(unit()).await.unwrap();
        drop(link.notifications());
        let pass = Passphrase::from_digits([1, 2, 3, 4]).unwrap();
        let refresh = encode_command(
            &Message::command(FunctionId::one(1), Value::Data(vec![])),
            pass,
        )
        .unwrap();
        assert!(link.write(&refresh).await.is_ok());
    }
}
