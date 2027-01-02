// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use super::*;
use crate::test_support::live_info;
use crate::writer::Glided;
use svolder_ipc::config::MqttConfig;
use svolder_ipc::{CODE_LINK, CODE_USAGE, MqttStatus, Reason};
use svolder_profiles::tone::preset::Preset;

/// A fake gungnir2-v2 whose code is `1234`.
fn fake() -> svolder_ble::FakeTransport {
    let registry = Registry::builtin().expect("the built-in profiles load");
    svolder_ble::FakeTransport::from_profile(
        registry.get("gungnir2-v2").expect("a built-in"),
        "0102030405060708".parse().expect("a valid unit id"),
        3,
        svolder_proto::Passphrase::from_text("1234").expect("four digits"),
    )
}

/// An empty folder of the test's own, which `tag` names.
pub(super) fn folder(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("svolderd-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).expect("a temp dir");
    dir
}

/// The reason of an answer that refuses, which is always code 1.
pub(super) fn refused(answer: Response) -> Reason {
    match answer {
        Response::Error {
            code: CODE_USAGE,
            reason: Some(reason),
            ..
        } => reason,
        other => panic!("not a refusal with a reason: {other:?}"),
    }
}

/// A daemon with no devices over the fake transport, whose socket and files are paths
/// nothing reads: only its MQTT client is asked about.
pub(super) fn daemon() -> Daemon {
    Daemon::new(
        Arc::new(fake()),
        Arc::new(Registry::builtin().expect("the built-in profiles load")),
        PathBuf::from("/nonexistent/config.toml"),
        PathBuf::from("/nonexistent/profiles"),
        PathBuf::from("/nonexistent/svolder.sock"),
        Config::default(),
    )
}

/// A section for a broker on 127.0.0.1 at a port nothing listens on: the bridge connects
/// nowhere, and says it is connecting.
fn section() -> MqttConfig {
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .expect("bind a free port")
        .local_addr()
        .expect("a local address")
        .port();
    MqttConfig {
        enabled: true,
        host: Some("127.0.0.1".to_string()),
        port,
        ..MqttConfig::default()
    }
}

/// Once the daemon's stop has begun, a reload starts no bridge: neither one that reaches
/// `bridge_to` after the stop was marked, nor one whose handover the stop overtook and
/// that only reaches the point of starting the next bridge afterwards.
#[tokio::test]
async fn a_reload_after_the_stop_began_starts_no_bridge() {
    let daemon = daemon();
    let mqtt = section();
    daemon.bridge_to(&mqtt, &[]).await;
    assert!(
        matches!(daemon.mqtt_status(), MqttStatus::Connecting { .. }),
        "{:?}",
        daemon.mqtt_status()
    );

    daemon.shutdown().await;
    assert_eq!(daemon.mqtt_status(), MqttStatus::Off);
    daemon.bridge_to(&mqtt, &[]).await;
    assert_eq!(
        daemon.mqtt_status(),
        MqttStatus::Off,
        "a reload after the stop"
    );
    daemon.start_bridge(&mqtt, Vec::new(), &[]);
    assert_eq!(
        daemon.mqtt_status(),
        MqttStatus::Off,
        "a handover the stop overtook"
    );
}

/// A device handle whose actor answers every command with an acknowledgement after `delay`
/// and stays up for as long as the handle does.
fn slow_device(name: &str, delay: Duration) -> Arc<DeviceHandle> {
    answering_device(name, move |_| delay)
}

/// A device handle whose actor answers each command with an acknowledgement after the delay
/// `delay_of` gives for it, and stays up for as long as the handle does.
fn answering_device(
    name: &str,
    delay_of: impl Fn(&Command) -> Duration + Send + 'static,
) -> Arc<DeviceHandle> {
    let (commands, mut inbox) =
        tokio::sync::mpsc::channel::<(Command, oneshot::Sender<Response>)>(4);
    tokio::spawn(async move {
        while let Some((command, reply)) = inbox.recv().await {
            let command = command.into_set();
            tokio::time::sleep(delay_of(&command)).await;
            let _ = reply.send(Response::Ack);
        }
    });
    let (events, _) = tokio::sync::broadcast::channel(4);
    let (_feed, feed) = tokio::sync::watch::channel(device::Feed::default());
    Arc::new(DeviceHandle {
        name: name.to_string(),
        udid: "0102030405060708".to_string(),
        commands,
        writer: crate::writer::Writer::unattended(),
        events,
        info: Arc::new(std::sync::Mutex::new(live_info("0102030405060708"))),
        feed,
    })
}

/// A reload asks every actor at once: with several actors that each take a second to answer,
/// it takes about one second, not the sum of them.
#[tokio::test(start_paused = true)]
async fn a_reload_asks_every_actor_at_once() {
    let daemon = daemon();
    written(&daemon.devices).devices = (0..5)
        .map(|i| slow_device(&format!("dev{i}"), Duration::from_secs(1)))
        .collect();
    let registry = Arc::clone(&daemon.registry.read().unwrap_or_else(|e| e.into_inner()));
    let started = tokio::time::Instant::now();
    daemon.reload(registry).await;
    let took = started.elapsed();
    assert!(
        took < Duration::from_millis(1500),
        "the reload took {took:?}, the sum of five one-second answers"
    );
}

/// A transport that records the window of every scan it is asked for and hears nothing.
struct WindowRecorder(std::sync::Mutex<Vec<Duration>>);

#[async_trait::async_trait]
impl Transport for WindowRecorder {
    async fn scan(
        &self,
        window: Duration,
    ) -> Result<svolder_ble::Advertisements, svolder_ble::BleError> {
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .push(window);
        Ok(stream::empty().boxed())
    }

    async fn connect(
        &self,
        _unit: svolder_proto::UnitId,
    ) -> Result<Box<dyn svolder_ble::Link>, svolder_ble::BleError> {
        Err(svolder_ble::BleError::NotFound)
    }
}

/// A scan window longer than [`MAX_SCAN_WINDOW`] is listened for that long, and one within it
/// is listened for as asked.
#[tokio::test]
async fn a_scan_window_is_held_to_the_maximum() {
    let recorder = Arc::new(WindowRecorder(std::sync::Mutex::new(Vec::new())));
    let registry = Arc::new(Registry::builtin().expect("the built-in profiles load"));
    let daemon = Daemon::new(
        Arc::clone(&recorder) as Arc<dyn Transport>,
        registry,
        PathBuf::from("/nonexistent/config.toml"),
        PathBuf::from("/nonexistent/profiles"),
        PathBuf::from("/nonexistent/svolder.sock"),
        Config::default(),
    );
    for window in [
        Duration::from_secs(5),
        MAX_SCAN_WINDOW,
        Duration::from_secs(3600),
    ] {
        daemon.scan(window).await;
    }
    let heard = recorder.0.lock().unwrap_or_else(|e| e.into_inner()).clone();
    assert_eq!(
        heard,
        [Duration::from_secs(5), MAX_SCAN_WINDOW, MAX_SCAN_WINDOW]
    );
}

/// A scan that hears a configured device it holds no link to feeds that device's signal: the
/// strength it was heard at, and a point of its signal series.
#[tokio::test]
async fn a_scan_that_hears_a_configured_device_feeds_its_signal() {
    let daemon = daemon();
    let recorder = Arc::new(WindowRecorder(std::sync::Mutex::new(Vec::new())));
    let transport: Arc<dyn Transport> = recorder;
    let handle = device::spawn(
        Arc::clone(&transport),
        Arc::new(Registry::builtin().expect("the built-in profiles load")),
        amp_entry("0102030405060708"),
        Arc::new(crate::scanner::Scanner::new(transport)),
    )
    .expect("the actor starts");
    let handle = Arc::new(handle);
    written(&daemon.devices).devices = vec![Arc::clone(&handle)];
    assert!(handle.describe().signal.is_none());
    daemon.scan(Duration::from_millis(100)).await;
    let signal = handle
        .describe()
        .signal
        .expect("the scan's hearing is the device's signal");
    assert_eq!(signal.dbm, -50);
    match handle.readings(60) {
        Response::Readings { signal, .. } => {
            assert_eq!(
                signal.iter().map(|(_, dbm)| *dbm).collect::<Vec<_>>(),
                [-50.0]
            );
        }
        other => panic!("readings: {other:?}"),
    }
}

/// A default naming no configured device is refused with the CLI's sentence, even when one
/// device is running, rather than answered by that device.
#[tokio::test]
async fn a_dangling_default_is_refused_even_with_one_device() {
    let daemon = daemon();
    {
        let mut set = daemon.devices.write().unwrap_or_else(|e| e.into_inner());
        set.devices = vec![slow_device("gungnir", Duration::ZERO)];
        set.default_device = Some("ghost".to_string());
    }
    let refused = daemon.resolve(None).err().expect("refused");
    assert_eq!(refused.code, CODE_USAGE);
    assert_eq!(
        refused.message,
        svolder_ipc::config::dangling_default_message("ghost")
    );
    assert!(daemon.resolve(Some("gungnir")).is_ok());
}

/// Of two devices whose names differ in the blanks round them alone, the default is the one it
/// spells.
#[tokio::test]
async fn a_default_is_the_device_it_spells() {
    let daemon = daemon();
    {
        let mut set = daemon.devices.write().unwrap_or_else(|e| e.into_inner());
        set.devices = vec![
            slow_device(" DAC", Duration::ZERO),
            slow_device("DAC", Duration::ZERO),
        ];
        set.default_device = Some("DAC".to_string());
    }
    let picked = daemon.resolve(None).expect("the default");
    assert_eq!(picked.name, "DAC");
}

/// A device handle whose actor takes `queue_delay` before it reads its first command, answers
/// that one at once, and answers every later command after `reply_delay`.
fn stalled_device(queue_delay: Duration, reply_delay: Duration) -> Arc<DeviceHandle> {
    let (commands, mut inbox) =
        tokio::sync::mpsc::channel::<(Command, oneshot::Sender<Response>)>(1);
    // The queue's one slot is taken, so the next send waits for the actor to read.
    let (filler, _) = oneshot::channel();
    commands
        .try_send((Command::Shutdown, filler))
        .expect("the queue has room for one");
    tokio::spawn(async move {
        tokio::time::sleep(queue_delay).await;
        let _ = inbox.recv().await;
        while let Some((_, reply)) = inbox.recv().await {
            tokio::time::sleep(reply_delay).await;
            let _ = reply.send(Response::Ack);
        }
    });
    let handle = slow_device("slow", Duration::ZERO);
    Arc::new(DeviceHandle {
        name: handle.name.clone(),
        udid: handle.udid.clone(),
        commands,
        writer: crate::writer::Writer::unattended(),
        events: handle.events.clone(),
        info: Arc::clone(&handle.info),
        feed: handle.feed.clone(),
    })
}

/// A slow send and a slow reply share one deadline measured from the call: a send that takes
/// three seconds leaves a reply that takes three more only the two seconds that remain.
#[tokio::test(start_paused = true)]
async fn ask_within_spends_one_deadline_on_the_send_and_the_reply() {
    let daemon = daemon();
    let device = stalled_device(Duration::from_secs(3), Duration::from_secs(3));
    let started = tokio::time::Instant::now();
    let response = daemon
        .ask_within(&device, Command::Shutdown, Duration::from_secs(5))
        .await;
    let took = started.elapsed();
    assert!(
        matches!(
            response,
            Response::Error {
                code: CODE_TIMEOUT,
                ..
            }
        ),
        "got {response:?}"
    );
    assert_eq!(took, Duration::from_secs(5), "answered at {took:?}");
}

/// The deadline an actor is given to shut down outlasts the grace it gives a connect attempt
/// to stand down, so an actor closing mid-connect answers before the daemon's own settle step
/// runs rather than being given up on while it is still reclaiming.
#[tokio::test(start_paused = true)]
async fn the_shutdown_deadline_outlasts_the_close_grace() {
    assert!(SHUTDOWN_DEADLINE > svolder_ble::FAREWELL_BOUND);

    let daemon = daemon();
    let device = slow_device("reclaiming", svolder_ble::CLOSE_GRACE);
    let response = daemon
        .ask_within(&device, Command::Shutdown, SHUTDOWN_DEADLINE)
        .await;
    assert!(matches!(response, Response::Ack), "got {response:?}");
}

/// An actor that closes after twice the close grace, as one stopped mid-connect can, is waited
/// for: the daemon's shutdown returns only once it has answered, so the settle step that
/// follows never runs under an actor still reclaiming.
#[tokio::test(start_paused = true)]
async fn shutdown_waits_for_an_actor_that_reclaims_for_twice_the_close_grace() {
    let daemon = daemon();
    let answered = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let slow = slow_device("reclaiming", svolder_ble::CLOSE_GRACE * 2);
    let (commands, mut inbox) =
        tokio::sync::mpsc::channel::<(Command, oneshot::Sender<Response>)>(4);
    let flag = Arc::clone(&answered);
    tokio::spawn(async move {
        while let Some((_, reply)) = inbox.recv().await {
            tokio::time::sleep(svolder_ble::CLOSE_GRACE * 2).await;
            flag.store(true, std::sync::atomic::Ordering::SeqCst);
            let _ = reply.send(Response::Ack);
        }
    });
    let device = Arc::new(DeviceHandle {
        name: slow.name.clone(),
        udid: slow.udid.clone(),
        commands,
        writer: crate::writer::Writer::unattended(),
        events: slow.events.clone(),
        info: Arc::clone(&slow.info),
        feed: slow.feed.clone(),
    });
    written(&daemon.devices).devices = vec![device];
    daemon.shutdown().await;
    assert!(
        answered.load(std::sync::atomic::Ordering::SeqCst),
        "the shutdown returned before the actor answered"
    );
}

/// `history` for a device the daemon does not run is the usual unknown-device refusal, and
/// for one that has never been connected an empty history, not an error.
#[tokio::test]
async fn history_refuses_an_unknown_device_and_is_empty_for_a_quiet_one() {
    let daemon = daemon();
    let refused = daemon
        .handle(Request::History {
            device: Some("nope".into()),
            span_secs: 60,
        })
        .await;
    assert!(
        matches!(
            refused,
            Response::Error {
                code: CODE_NOT_FOUND,
                ..
            }
        ),
        "got {refused:?}"
    );

    let quiet = slow_device("quiet", Duration::ZERO);
    written(&daemon.devices).devices = vec![quiet];
    let reply = daemon
        .handle(Request::History {
            device: Some("quiet".into()),
            span_secs: 60,
        })
        .await;
    assert!(
        matches!(
            &reply,
            Response::History { device, transitions, .. }
                if device == "quiet" && transitions.is_empty()
        ),
        "got {reply:?}"
    );
}

/// The handle of `name` whose writer is the real one, over the actor that takes `commands` and
/// says `feed`.
fn written_device(
    name: &str,
    commands: tokio::sync::mpsc::Sender<(Command, oneshot::Sender<Response>)>,
    feed: tokio::sync::watch::Receiver<device::Feed>,
) -> Arc<DeviceHandle> {
    let slow = slow_device(name, Duration::ZERO);
    Arc::new(DeviceHandle {
        name: name.to_string(),
        udid: slow.udid.clone(),
        writer: crate::writer::Writer::spawn(commands.clone(), feed.clone()),
        commands,
        events: slow.events.clone(),
        info: Arc::clone(&slow.info),
        feed,
    })
}

/// A device handle on a gungnir2-v2 whose writer is the real one, over an actor that answers
/// every command with an acknowledgement once `gate` lets it; the gate starts shut.
fn gated_device(name: &str) -> (Arc<DeviceHandle>, Arc<tokio::sync::Semaphore>) {
    let registry = Registry::builtin().expect("the built-in profiles load");
    let profile = Arc::new(registry.get("gungnir2-v2").expect("a built-in").clone());
    let (commands, mut inbox) =
        tokio::sync::mpsc::channel::<(Command, oneshot::Sender<Response>)>(8);
    let gate = Arc::new(tokio::sync::Semaphore::new(0));
    let opened = Arc::clone(&gate);
    tokio::spawn(async move {
        while let Some((_, reply)) = inbox.recv().await {
            opened.acquire().await.expect("the gate").forget();
            let _ = reply.send(Response::Ack);
        }
    });
    let (_feed, feed) = tokio::sync::watch::channel(device::Feed {
        name: name.to_string(),
        profile: Some(profile),
        connected: true,
        ..device::Feed::default()
    });
    (written_device(name, commands, feed), gate)
}

/// The presets that fit `device`'s tone control.
fn fitting_of(device: &DeviceHandle) -> Vec<Preset> {
    let eq = device
        .feed
        .borrow()
        .profile
        .as_ref()
        .and_then(|profile| profile.eq.clone())
        .expect("a tone control");
    svolder_profiles::tone::preset::fitting(&eq, &[])
        .into_iter()
        .map(|(preset, _)| preset)
        .collect()
}

fn band_write() -> Request {
    Request::EqSet {
        device: None,
        band: 1,
        param: "g".into(),
        value: 5.0,
        no_wait: false,
    }
}

/// A band write a socket client sends goes through the device's writer: while a recall runs, it
/// is held there, and it is answered once the recall is done.
#[tokio::test]
async fn a_socket_band_write_is_held_by_the_writer_during_a_recall() {
    let daemon = daemon();
    let (device, gate) = gated_device("amp");
    written(&daemon.devices).devices = vec![Arc::clone(&device)];
    let recalling = device.writer.recall(
        crate::writer::Origin::Mqtt,
        "Warm".into(),
        fitting_of(&device),
    );
    let mut call = Box::pin(daemon.handle_from(crate::writer::Origin::Socket, band_write()));
    assert!(futures::poll!(call.as_mut()).is_pending());
    assert_eq!(device.writer.view().await.held, 1);
    gate.add_permits(1000);
    let response = call.await;
    assert!(matches!(response, Response::Ack), "got {response:?}");
    assert!(matches!(
        recalling.done.await,
        Ok(Outcome::Done(Response::Ack))
    ));
}

/// A write for a device whose writer has stopped is answered that the device is not running.
#[tokio::test]
async fn a_write_for_a_device_whose_writer_has_stopped_says_it_is_not_running() {
    let daemon = daemon();
    let stopped = slow_device("amp", Duration::ZERO);
    written(&daemon.devices).devices = vec![stopped];
    let response = daemon
        .handle_from(crate::writer::Origin::Socket, band_write())
        .await;
    let Response::Error {
        code: CODE_LINK,
        message,
        ..
    } = &response
    else {
        panic!("got {response:?}");
    };
    assert!(message.contains("is not running"), "{message}");
}

/// A write an actor never answers is given up on, with the actor's silence as the answer, once
/// the deadline has passed.
#[tokio::test(start_paused = true)]
async fn a_write_an_actor_never_answers_is_answered_when_the_deadline_passes() {
    let daemon = daemon();
    let (device, _gate) = gated_device("amp");
    written(&daemon.devices).devices = vec![device];
    let started = tokio::time::Instant::now();
    let response = daemon
        .handle_from(crate::writer::Origin::Socket, band_write())
        .await;
    let Response::Error {
        code: CODE_TIMEOUT,
        message,
        ..
    } = &response
    else {
        panic!("got {response:?}");
    };
    assert!(message.contains("did not answer"), "{message}");
    assert_eq!(started.elapsed(), ACTOR_DEADLINE);
}

/// An MCP recall a later recall replaces before it started is told so, not left waiting.
#[tokio::test]
async fn an_mcp_recall_replaced_before_it_started_says_so() {
    use crate::fleet::Fleet;
    let daemon = daemon().shared();
    let (device, gate) = gated_device("amp");
    written(&daemon.devices).devices = vec![Arc::clone(&device)];
    let fitting = fitting_of(&device);
    let running = device
        .writer
        .recall(crate::writer::Origin::Mqtt, "Warm".into(), fitting.clone());
    let fleet = Arc::new(crate::fleet::DaemonFleet::new(
        Arc::downgrade(&daemon),
        Origin::Mcp,
        Mode::Ordered,
    ));
    let info = device.describe();
    let asked = {
        let (fleet, fitting) = (Arc::clone(&fleet), fitting.clone());
        tokio::spawn(async move { fleet.recall(&info, "Bass", fitting).await })
    };
    while device.writer.view().await.recall_waiting.is_none() {
        tokio::task::yield_now().await;
    }
    let later = device
        .writer
        .recall(crate::writer::Origin::Mqtt, "Presence".into(), fitting);
    let answer = asked.await.expect("the call ends");
    assert!(
        matches!(&answer, Err(why) if why.contains("took this one's place before it started")),
        "got {:?}",
        answer.map(|(_, response)| response)
    );
    gate.add_permits(1000);
    assert!(matches!(
        running.done.await,
        Ok(Outcome::Done(Response::Ack))
    ));
    assert!(matches!(later.done.await, Ok(Outcome::Done(Response::Ack))));
}

/// A built-in setting asked of a device that has none is answered in words, through the fleet.
#[tokio::test]
async fn a_setting_asked_of_a_device_without_builtin_settings_is_refused_in_words() {
    use crate::fleet::Fleet;
    let daemon = daemon().shared();
    let (device, _gate) = gated_device("amp");
    written(&daemon.devices).devices = vec![Arc::clone(&device)];
    let fleet = crate::fleet::DaemonFleet::new(Arc::downgrade(&daemon), Origin::Mcp, Mode::Ordered);
    let answer = fleet.apply(&device.describe(), "Flat").await;
    assert!(
        matches!(&answer, Err(why) if why.starts_with("amp has no device presets")),
        "got {:?}",
        answer.map(|(_, response)| response)
    );
}

/// A device whose actor answers every write once `gate` has a permit, and whose volume reads
/// raw step 63, so a glide has a reading to judge.
fn volume_device(name: &str) -> (Arc<DeviceHandle>, Arc<tokio::sync::Semaphore>) {
    let registry = Registry::builtin().expect("the built-in profiles load");
    let profile = Arc::new(registry.get("gungnir2-v2").expect("a built-in").clone());
    let (commands, mut inbox) =
        tokio::sync::mpsc::channel::<(Command, oneshot::Sender<Response>)>(8);
    let gate = Arc::new(tokio::sync::Semaphore::new(0));
    let opened = Arc::clone(&gate);
    let m = svolder_profiles::intent(&profile, "volume", "63").expect("a step");
    let (feed_in, feed) = tokio::sync::watch::channel(device::Feed {
        name: name.to_string(),
        profile: Some(profile),
        connected: true,
        readings: vec![svolder_proto::Message::status(m.id, m.value)],
        ..device::Feed::default()
    });
    let known = Arc::clone(feed.borrow().profile.as_ref().expect("a profile"));
    tokio::spawn(async move {
        while let Some((command, reply)) = inbox.recv().await {
            let command = command.into_set();
            opened.acquire().await.expect("the gate").forget();
            // The device echoes a set as a reading and answers it with the value, as a real
            // one does.
            let echoed = match command {
                Command::Set { key, value, .. } => {
                    svolder_profiles::intent(&known, &key, &value).ok()
                }
                _ => None,
            };
            let Some(m) = echoed else {
                let _ = reply.send(Response::Ack);
                continue;
            };
            let status = svolder_proto::Message::status(m.id, m.value);
            feed_in.send_modify(|feed| {
                feed.readings.retain(|r| r.id != status.id);
                feed.readings.push(status.clone());
            });
            let reading = svolder_profiles::describe(&known, &status);
            let _ = reply.send(Response::Value(svolder_ipc::ValueObject::from_reading(
                &reading, &status,
            )));
        }
    });
    (written_device(name, commands, feed), gate)
}

/// A glide through a `DaemonFleet` is the fleet's origin's: its climb is owned by it, so that
/// origin's next glide steers the climb and another origin's would start one of its own.
#[tokio::test(start_paused = true)]
async fn a_fleet_glide_climbs_for_the_origin_the_fleet_carries() {
    use crate::fleet::Fleet;
    let daemon = daemon().shared();
    let (device, gate) = volume_device("amp");
    gate.add_permits(1000);
    written(&daemon.devices).devices = vec![Arc::clone(&device)];
    let fleet = crate::fleet::DaemonFleet::new(Arc::downgrade(&daemon), Origin::Mqtt, Mode::Latest);
    let first = fleet.glide(&device.describe(), "volume", 127).await;
    assert!(matches!(first, Glided::Climbing { .. }), "{first:?}");
    tokio::time::sleep(Duration::from_millis(300)).await;
    let steered = device
        .writer
        .glide(Origin::Mqtt, "volume".into(), 120, Mode::Latest)
        .await
        .expect("an answer");
    assert!(
        matches!(
            steered,
            Glided::Climbing {
                first: None,
                target: 120
            }
        ),
        "{steered:?}"
    );
    tokio::time::sleep(Duration::from_millis(1000)).await;
    // An owner's glide steers the climb on the pace it has, so the volume is where the one
    // climb has paid for; another origin's glide would start a climb of its own, a step behind.
    let reached = device
        .feed
        .borrow()
        .readings
        .iter()
        .find(|r| r.id.to_string() == "10")
        .map(|r| r.value.clone());
    assert_eq!(reached, Some(svolder_proto::Value::U8(111)));
}

/// A glide through a `DaemonFleet` waits as the fleet's mode says: through a `Latest` fleet a
/// write waiting behind one in flight is replaced by the next.
#[tokio::test]
async fn a_fleet_glide_waits_in_the_mode_the_fleet_carries() {
    use crate::fleet::Fleet;
    let daemon = daemon().shared();
    let (device, gate) = volume_device("amp");
    written(&daemon.devices).devices = vec![Arc::clone(&device)];
    let fleet = Arc::new(crate::fleet::DaemonFleet::new(
        Arc::downgrade(&daemon),
        Origin::Mqtt,
        Mode::Latest,
    ));
    let info = device.describe();
    let glide = |raw: i64| {
        let (fleet, info) = (Arc::clone(&fleet), info.clone());
        tokio::spawn(async move { fleet.glide(&info, "volume", raw).await })
    };
    let in_flight = glide(70);
    while device.writer.view().await.in_flight.is_empty() {
        tokio::task::yield_now().await;
    }
    let replaced = glide(71);
    for _ in 0..20 {
        tokio::task::yield_now().await;
    }
    let replacing = glide(72);
    for _ in 0..20 {
        tokio::task::yield_now().await;
    }
    gate.add_permits(1000);
    let replaced = replaced.await.expect("the call ends");
    assert!(matches!(replaced, Glided::Superseded), "{replaced:?}");
    assert!(matches!(in_flight.await.unwrap(), Glided::Landed(_)));
    assert!(matches!(replacing.await.unwrap(), Glided::Landed(_)));
}

/// A `set` that lets sound through behind a lower volume is answered at once where it asks to be,
/// and else once it is written, which is behind that volume either way.
#[tokio::test(start_paused = true)]
async fn a_set_that_waits_behind_a_lower_volume_is_answered_early_where_it_asks() {
    for early in [true, false] {
        let daemon = daemon().shared();
        let (device, gate) = volume_device("amp");
        daemon
            .devices
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .devices = vec![Arc::clone(&device)];
        let set = |key: &str, value: &str| {
            let request = Request::Set {
                device: None,
                key: key.into(),
                value: value.into(),
                step: 1,
                no_wait: false,
                early,
            };
            let daemon = Arc::clone(&daemon);
            tokio::spawn(async move { daemon.handle_from(Origin::Socket, request).await })
        };
        let lower = set("volume", "50");
        tokio::time::sleep(Duration::from_millis(10)).await;
        let unmute = set("mute", "off");
        tokio::time::sleep(Duration::from_millis(10)).await;
        assert_eq!(unmute.is_finished(), early);
        assert!(!lower.is_finished(), "a volume waits for its own answer");
        gate.add_permits(1000);
        assert!(matches!(lower.await.unwrap(), Response::Value(_)));
        let answer = unmute.await.unwrap();
        match early {
            true => assert!(matches!(answer, Response::Waiting), "{answer:?}"),
            false => assert!(matches!(answer, Response::Value(_)), "{answer:?}"),
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
        let unmuted = svolder_proto::FunctionId::one(5);
        let feed = device.feed.borrow();
        assert!(feed.readings.iter().any(|m| m.id == unmuted), "it is sent");
    }
}

/// A `recalled` request for a device the daemon does not have is refused as any request is.
#[tokio::test]
async fn a_recalled_request_for_an_unknown_device_is_refused() {
    let daemon = daemon();
    written(&daemon.devices).devices = vec![slow_device("quiet", Duration::ZERO)];
    let answer = daemon
        .handle_from(
            crate::writer::Origin::Socket,
            Request::Recalled {
                device: Some("nope".into()),
                name: "Warm".into(),
            },
        )
        .await;
    assert!(
        matches!(
            answer,
            Response::Error {
                code: CODE_NOT_FOUND,
                ..
            }
        ),
        "{answer:?}"
    );
}

/// A front end's name is held to what a device's is over the socket too, before any gesture is taken.
#[tokio::test]
async fn gestures_under_what_is_no_name_are_refused() {
    let daemon = daemon();
    written(&daemon.devices).devices = vec![slow_device("quiet", Duration::ZERO)];
    for (from, why) in [
        (" ".to_string(), "a front end needs a name"),
        ("a\tb".to_string(), "cannot hold a control character"),
        ("a".repeat(41), "at most 40 characters, not 41"),
    ] {
        let asked = Request::VolumeGestures {
            device: Some("quiet".into()),
            sent: svolder_ipc::VolumeGestures {
                from,
                run: None,
                gestures: Vec::new(),
            },
        };
        let answer = daemon
            .handle_from(crate::writer::Origin::Socket, asked)
            .await;
        let Response::Error { code, message, .. } = &answer else {
            panic!("{answer:?}");
        };
        assert_eq!(*code, CODE_USAGE, "{answer:?}");
        assert!(message.contains(why), "{answer:?}");
    }
}

/// The client's default bound is never shorter than what the daemon may take for one request: a
/// write waits its deadline to be handed over and again for the answer, and a recall waits the
/// actor deadline for its plan and for its end.
#[test]
fn the_clients_default_bound_outlasts_the_daemons_worst_case() {
    let worst = (ACTOR_DEADLINE * 2).max(crate::writer::WRITE_DEADLINE * 2);
    assert!(svolder_ipc::DEFAULT_REQUEST_TIMEOUT > worst);
}

/// The version answer lists the features from the one list.
#[tokio::test]
async fn version_lists_the_features() {
    let daemon = daemon().shared();
    let Response::Version(VersionInfo { features, .. }) =
        daemon.handle_from(Origin::Socket, Request::Version).await
    else {
        panic!("no version");
    };
    assert_eq!(features, svolder_ipc::FEATURES);
}

/// A `[web]` section that serves everyone, on a port of this machine the system picks.
fn open_web() -> svolder_ipc::config::WebConfig {
    svolder_ipc::config::WebConfig {
        enabled: true,
        listen: "127.0.0.1:0".parse().unwrap(),
        auth: svolder_ipc::config::WebAuth::None,
        ..svolder_ipc::config::WebConfig::default()
    }
}

/// A `[web]` section turns the web UI on, a reload that turns it off closes it, and `version`
/// says so each time.
#[tokio::test]
async fn the_web_ui_follows_its_section_and_version_says_where_it_stands() {
    let daemon = daemon().shared();
    daemon.web_to(&open_web()).await;
    let Response::Version(VersionInfo {
        web: Some(svolder_ipc::WebStatus::Listening { .. }),
        ..
    }) = daemon.handle_from(Origin::Socket, Request::Version).await
    else {
        panic!("the web UI is not listening");
    };
    daemon
        .web_to(&svolder_ipc::config::WebConfig::default())
        .await;
    let Response::Version(VersionInfo { web, .. }) =
        daemon.handle_from(Origin::Socket, Request::Version).await
    else {
        panic!("no version");
    };
    assert_eq!(web, Some(svolder_ipc::WebStatus::Off));
    daemon.shutdown().await;
}

/// A web UI that cannot bind fails without touching the devices, and the next reload with the
/// same section starts it once the port is free: a failed server is never kept.
#[tokio::test]
async fn a_failed_web_ui_recovers_on_the_next_reload_and_the_devices_stay() {
    let daemon = daemon().shared();
    let held = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let section = svolder_ipc::config::WebConfig {
        listen: held.local_addr().unwrap(),
        ..open_web()
    };
    let devices = daemon.handle_from(Origin::Socket, Request::Devices).await;
    daemon.web_to(&section).await;
    let Response::Version(VersionInfo { web, .. }) =
        daemon.handle_from(Origin::Socket, Request::Version).await
    else {
        panic!("no version");
    };
    assert!(
        matches!(web, Some(svolder_ipc::WebStatus::Failed { .. })),
        "{web:?}"
    );
    assert_eq!(
        daemon.handle_from(Origin::Socket, Request::Devices).await,
        devices
    );
    drop(held);
    daemon.web_to(&section).await;
    let Response::Version(VersionInfo { web, .. }) =
        daemon.handle_from(Origin::Socket, Request::Version).await
    else {
        panic!("no version");
    };
    assert!(
        matches!(web, Some(svolder_ipc::WebStatus::Listening { .. })),
        "{web:?}"
    );
    assert_eq!(
        daemon.handle_from(Origin::Socket, Request::Devices).await,
        devices
    );
    daemon.shutdown().await;
}

/// One GET of `/` from the web UI at `addr`, as a browser holding `cookie` would send it: the
/// answer's whole text.
async fn web_page(addr: std::net::SocketAddr, cookie: &str) -> String {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let mut stream = tokio::net::TcpStream::connect(addr).await.expect("connect");
    let request = format!(
        "GET / HTTP/1.1\r\nHost: {addr}\r\nCookie: svolder_web_{}={cookie}\r\n\
         Connection: close\r\n\r\n",
        addr.port()
    );
    stream.write_all(request.as_bytes()).await.expect("send");
    let mut answer = Vec::new();
    stream.read_to_end(&mut answer).await.expect("read");
    String::from_utf8_lossy(&answer).into_owned()
}

/// Where the web UI listens and the tail of the token it reports, from `version`.
async fn web_standing(daemon: &Arc<Daemon>) -> (svolder_ipc::WebStatus, Option<String>) {
    let Response::Version(VersionInfo {
        web: Some(web),
        web_token,
        ..
    }) = daemon.handle_from(Origin::Socket, Request::Version).await
    else {
        panic!("no version");
    };
    (web, web_token.map(|info| info.tail))
}

/// Replace `path`'s contents with `value`, mode 0600.
fn write_secret(path: &std::path::Path, value: &str) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::write(path, value).expect("write the token");
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600)).expect("chmod");
}

/// A reload that leaves `[web]` as it was reads the token file again: a token that was replaced
/// signs every browser out at once and `version` shows its new tail; a file that can no longer
/// be read safely stops the server and `version` says it failed.
#[tokio::test]
async fn a_web_token_that_was_replaced_signs_every_browser_out_at_once() {
    use crate::web::auth::{mint, now_secs};
    const OLD: &str = "the-first-web-token-0123456789abcdef";
    const NEW: &str = "the-second-web-token-0123456789abcxyz";
    let dir = folder("web-rotate");
    let file = dir.join("web-token");
    write_secret(&file, OLD);
    let daemon = daemon().shared();
    let section = svolder_ipc::config::WebConfig {
        enabled: true,
        listen: "127.0.0.1:0".parse().unwrap(),
        token_file: Some(file.display().to_string()),
        ..svolder_ipc::config::WebConfig::default()
    };
    daemon.web_to(&section).await;
    let (status, tail) = web_standing(&daemon).await;
    let svolder_ipc::WebStatus::Listening { listen: addr, .. } = status else {
        panic!("not listening: {status:?}");
    };
    assert_eq!(tail.as_deref(), Some("def"));
    let door = crate::http::Door {
        bound: addr,
        tls: false,
    };
    let old_cookie = mint(door, OLD, now_secs());
    assert!(
        web_page(addr, &old_cookie)
            .await
            .contains("id=\"svolder-page\"")
    );

    write_secret(&file, NEW);
    daemon.web_to(&section).await;
    let (status, tail) = web_standing(&daemon).await;
    assert_eq!(
        status,
        svolder_ipc::WebStatus::Listening {
            listen: addr,
            auth: section.auth,
            writes: section.writes,
            guest: section.guest,
            https: None,
        },
        "the port is kept"
    );
    assert_eq!(tail.as_deref(), Some("xyz"));
    assert!(
        !web_page(addr, &old_cookie)
            .await
            .contains("id=\"svolder-page\"")
    );
    let new_cookie = mint(door, NEW, now_secs());
    assert!(
        web_page(addr, &new_cookie)
            .await
            .contains("id=\"svolder-page\"")
    );

    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o644)).expect("chmod");
    daemon.web_to(&section).await;
    let (status, tail) = web_standing(&daemon).await;
    assert!(
        matches!(status, svolder_ipc::WebStatus::Failed { .. }),
        "{status:?}"
    );
    assert_eq!(tail, None);
    daemon.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}

/// The daemon hands out web codes while its web UI runs, and says how to turn it on otherwise.
#[tokio::test]
async fn web_codes_come_from_the_running_web_ui() {
    let daemon = daemon().shared();
    let off = daemon.handle_from(Origin::Socket, Request::WebPair).await;
    assert_eq!(
        off,
        Response::error(CODE_USAGE, svolder_ipc::WEB_OFF.to_string())
    );
    daemon.web_to(&open_web()).await;
    let Response::WebPair {
        code,
        expires_in_secs,
    } = daemon.handle_from(Origin::Socket, Request::WebPair).await
    else {
        panic!("no pairing code");
    };
    assert_eq!((code.len(), expires_in_secs), (6, 300));
    let Response::WebLink { code, .. } = daemon.handle_from(Origin::Socket, Request::WebLink).await
    else {
        panic!("no link code");
    };
    assert_eq!(code.len(), 22);
    daemon.shutdown().await;
}

/// The daemon answers whether a link code is open from its web UI's codes, and says how to turn
/// the web UI on while it runs none.
#[tokio::test]
async fn a_link_code_is_asked_about_without_being_spent() {
    let daemon = daemon().shared();
    let ask = |code: String| Request::WebLinkOpen { code };
    let off = daemon
        .handle_from(Origin::Socket, ask("AAAAAAAAAAAAAAAAAAAAAA".into()))
        .await;
    assert_eq!(
        off,
        Response::error(CODE_USAGE, svolder_ipc::WEB_OFF.to_string())
    );
    daemon.web_to(&open_web()).await;
    let Response::WebLink { code, .. } = daemon.handle_from(Origin::Socket, Request::WebLink).await
    else {
        panic!("no link code");
    };
    for _ in 0..2 {
        assert_eq!(
            daemon.handle_from(Origin::Socket, ask(code.clone())).await,
            Response::WebLinkOpen { open: true }
        );
    }
    assert_eq!(
        daemon
            .handle_from(Origin::Socket, ask("AAAAAAAAAAAAAAAAAAAAAA".into()))
            .await,
        Response::WebLinkOpen { open: false }
    );
    daemon.shutdown().await;
}

/// A daemon over the fake transport that reads `config` and the profiles in `profiles` when it
/// reloads.
pub(super) fn daemon_over(config: PathBuf, profiles: PathBuf) -> Daemon {
    let base = daemon();
    let held = Config::load_from(&config).unwrap_or_default();
    Daemon::new(
        Arc::clone(&base.transport),
        read(&base.registry).clone(),
        config,
        profiles,
        PathBuf::from("/nonexistent/svolder.sock"),
        held,
    )
}

/// A folder of the test's own with a configuration file that holds `text`, the file's path, and a
/// shared daemon reading it.
pub(super) fn daemon_on(tag: &str, text: &str) -> (PathBuf, PathBuf, Arc<Daemon>) {
    // Two modules may use one tag: each call has its own folder.
    static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let nth = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let dir = folder(&format!("on-{tag}-{nth}"));
    std::fs::create_dir(dir.join("profiles")).unwrap();
    let path = dir.join("config.toml");
    std::fs::write(&path, text).unwrap();
    let daemon = daemon_over(path.clone(), dir.join("profiles"))
        .with_state_dir(dir.join("state"))
        .shared();
    (dir, path, daemon)
}

/// Two different free loopback ports: both are held while the second is chosen.
fn two_free_ports() -> (u16, u16) {
    let first = std::net::TcpListener::bind("127.0.0.1:0").expect("bind a free port");
    let second = std::net::TcpListener::bind("127.0.0.1:0").expect("bind a free port");
    (
        first.local_addr().expect("a local address").port(),
        second.local_addr().expect("a local address").port(),
    )
}

/// One reload that swaps the ports of `[mcp]` and `[web]` leaves both listening on the other's
/// old port: neither server starts while the other still holds the port it wants.
///
/// `two_free_ports` frees its pick before the reload binds it, so another test binding port 0 in
/// between can take one: the pick and both reloads are tried again, up to five times with fresh
/// ports, when a status says the address is in use. A swap that does not work says that every
/// time, and fails on the last try.
#[tokio::test]
async fn one_reload_swaps_the_ports_of_the_mcp_server_and_the_web_ui() {
    use svolder_ipc::{McpStatus, WebStatus};
    const TRIES: usize = 5;
    let dir = std::env::temp_dir().join(format!("svolderd-swap-{}", std::process::id()));
    std::fs::create_dir_all(dir.join("profiles")).unwrap();
    let config = dir.join("config.toml");
    let write = |mcp: u16, web: u16| {
        std::fs::write(
            &config,
            format!(
                "[mcp]\nenabled = true\nlisten = \"127.0.0.1:{mcp}\"\nauth = \"none\"\n\n\
                 [web]\nenabled = true\nlisten = \"127.0.0.1:{web}\"\nauth = \"none\"\n"
            ),
        )
        .unwrap();
    };
    let listening =
        |port: u16| -> std::net::SocketAddr { format!("127.0.0.1:{port}").parse().unwrap() };
    let in_use = |error: &str| error.contains("in use");
    for tries_left in (0..TRIES).rev() {
        let (a, b) = two_free_ports();
        let daemon = daemon_over(config.clone(), dir.join("profiles")).shared();
        write(a, b);
        daemon.reload_all().await.expect("the first reload");
        write(b, a);
        daemon.reload_all().await.expect("the swapping reload");
        let Response::Version(VersionInfo { mcp, web, .. }) =
            daemon.handle_from(Origin::Socket, Request::Version).await
        else {
            panic!("no version");
        };
        let taken = matches!(&mcp, Some(McpStatus::Failed { error, .. }) if in_use(error))
            || matches!(&web, Some(WebStatus::Failed { error, .. }) if in_use(error));
        if taken && tries_left > 0 {
            daemon.shutdown().await;
            continue;
        }
        assert!(
            matches!(mcp, Some(McpStatus::Listening { listen, .. }) if listen == listening(b)),
            "{mcp:?}"
        );
        assert!(
            matches!(web, Some(WebStatus::Listening { listen, .. }) if listen == listening(a)),
            "{web:?}"
        );
        daemon.shutdown().await;
        break;
    }
    let _ = std::fs::remove_dir_all(&dir);
}

/// The one-entry config of a device with the unit id `udid`, named `amp`.
pub(super) fn amp_entry(udid: &str) -> DeviceConfig {
    DeviceConfig {
        name: "amp".into(),
        udid: udid.into(),
        profile: None,
        passphrase: "1234".into(),
        inputs: Default::default(),
    }
}

/// The actor of `entry` over `transport`, once it is connected, as the one device of `daemon`.
async fn linked_to(
    daemon: &Daemon,
    transport: Arc<dyn Transport>,
    entry: DeviceConfig,
) -> Arc<DeviceHandle> {
    let registry = Arc::new(Registry::builtin().expect("the built-in profiles load"));
    let scanner = Arc::new(crate::scanner::Scanner::new(Arc::clone(&transport)));
    let handle =
        Arc::new(device::spawn(transport, registry, entry, scanner).expect("the actor starts"));
    while !handle.describe().connected {
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    written(&daemon.devices).devices = vec![Arc::clone(&handle)];
    handle
}

/// Identify asked of a device the daemon is waiting to reach is answered not connected, at
/// once, and leaves the wait as it was: it ends no wait and starts no attempt, which the
/// transport's count of scans and the wait the device reports both say after the clock has moved.
#[tokio::test(start_paused = true)]
async fn identify_on_a_waiting_device_is_not_connected_and_keeps_the_wait() {
    let daemon = daemon();
    let recorder = Arc::new(WindowRecorder(std::sync::Mutex::new(Vec::new())));
    let transport: Arc<dyn Transport> = Arc::clone(&recorder) as Arc<dyn Transport>;
    let scans = || recorder.0.lock().unwrap_or_else(|e| e.into_inner()).len();
    let handle = device::spawn(
        Arc::clone(&transport),
        Arc::new(Registry::builtin().expect("the built-in profiles load")),
        amp_entry("0102030405060708"),
        Arc::new(crate::scanner::Scanner::new(transport)),
    )
    .expect("the actor starts");
    // The first attempt finds nothing and the actor settles into its first wait.
    tokio::time::sleep(Duration::from_millis(1)).await;
    let handle = Arc::new(handle);
    written(&daemon.devices).devices = vec![Arc::clone(&handle)];
    let attempts = scans();
    assert!(
        handle.describe().retry_in_secs.is_some(),
        "the device is waiting between attempts"
    );

    let answer = daemon.handle(Request::Identify { device: None }).await;
    assert_eq!(
        answer,
        Response::error(CODE_LINK, "device not connected").with_reason(Reason::NotConnected)
    );
    // A command that woke the device would have it scanning again by now, and its wait started
    // over from the full step.
    tokio::time::sleep(Duration::from_millis(1100)).await;
    assert_eq!(scans(), attempts, "identify woke the device");
    assert_eq!(
        handle.describe().retry_in_secs,
        Some(1),
        "the wait did not run on from where it was"
    );
}

/// Identify asked of a linked device sends one frame and answers sent; asked again at once it
/// answers just sent and sends nothing more.
#[tokio::test(start_paused = true)]
async fn identify_on_a_linked_fake_answers_sent() {
    let daemon = daemon();
    let fake = fake();
    let seen = fake.device();
    linked_to(&daemon, Arc::new(fake), amp_entry("0102030405060708")).await;
    let connected = seen.lock().unwrap().commands_seen();

    for sent in [true, false] {
        let answer = daemon
            .handle(Request::Identify {
                device: Some("amp".into()),
            })
            .await;
        assert_eq!(
            answer,
            Response::Identify {
                device: "amp".into(),
                sent
            }
        );
    }
    assert_eq!(
        seen.lock().unwrap().commands_seen(),
        connected + 1,
        "one frame reached the device"
    );
}

/// Identify asked of a device that has refused the passphrase, on the link the daemon holds,
/// still goes out: the answer says sent and the fake device is handed function 200.
#[tokio::test(start_paused = true)]
async fn identify_on_a_refused_but_held_link_answers_sent_and_reaches_the_device() {
    let daemon = daemon();
    let tap = svolder_ble::FrameTap::new();
    let tapped = svolder_ble::TappedTransport::new(Arc::new(fake()), tap.clone());
    // The entry holds a code the device does not.
    let mut entry = amp_entry("0102030405060708");
    entry.passphrase = "9999".into();
    let handle = linked_to(&daemon, Arc::new(tapped), entry).await;
    assert!(handle.describe().refused, "the device refused the code");

    let answer = daemon
        .handle(Request::Identify {
            device: Some("amp".into()),
        })
        .await;
    assert_eq!(
        answer,
        Response::Identify {
            device: "amp".into(),
            sent: true
        }
    );
    let identifies = tap
        .frames()
        .iter()
        .filter(|f| f.direction == svolder_ble::FrameDirection::Sent)
        .filter_map(|f| svolder_proto::decode_command(&f.bytes).ok())
        .filter(|d| {
            d.body
                .messages
                .iter()
                .any(|m| m.id == svolder_proto::FunctionId::one(200))
        })
        .count();
    assert_eq!(identifies, 1, "function 200 reached the device once");
}

/// A file that configures one unit twice (written before the rule) starts and reloads with one
/// actor for the unit, the first block's, and says so in its warnings.
#[tokio::test]
async fn a_unit_configured_twice_gets_one_actor_at_start_and_at_reload() {
    let dir = std::env::temp_dir().join(format!("svolderd-dupunit-{}", std::process::id()));
    std::fs::create_dir_all(dir.join("profiles")).unwrap();
    let config = dir.join("config.toml");
    std::fs::write(
        &config,
        "[[device]]\nname = \"dac\"\nudid = \"0102030405060708\"\n\n\
         [[device]]\nname = \"amp\"\nudid = \"0102030405060708\"\n",
    )
    .unwrap();
    let loaded = Config::load_from(&config).expect("the file starts the daemon");
    assert_eq!(loaded.warnings().len(), 1, "{:?}", loaded.warnings());
    let daemon = daemon_over(config.clone(), dir.join("profiles")).shared();
    daemon.reconcile(&loaded).await;
    assert_eq!(daemon.devices().len(), 1);
    daemon.reload_all().await.expect("the reload goes through");
    let names: Vec<String> = daemon.devices().iter().map(|d| d.name.clone()).collect();
    assert_eq!(names, ["dac"]);
    daemon.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}

/// A device file with one unit, for the tests that reload against the stop.
fn one_device_file(tag: &str) -> (std::path::PathBuf, PathBuf) {
    let dir = folder(tag);
    std::fs::create_dir(dir.join("profiles")).unwrap();
    let config = dir.join("config.toml");
    std::fs::write(
        &config,
        "[[device]]\nname = \"dac\"\nudid = \"0102030405060708\"\n",
    )
    .unwrap();
    (dir, config)
}

/// A reload that waits behind another (its turn at `reloading` comes after the stop) starts no
/// actor: the stop marks the device set first, `reload_all` refuses once it is marked, and nothing
/// is left running that `shutdown` never asked to close.
#[tokio::test]
async fn a_reload_that_meets_the_stop_starts_no_actor() {
    let (dir, config) = one_device_file("reload-stop");
    let daemon = daemon_over(config, dir.join("profiles")).shared();
    let turn = daemon.reloading.lock().await;
    let waiting = tokio::spawn({
        let daemon = Arc::clone(&daemon);
        async move { daemon.reload_all().await }
    });
    daemon.shutdown().await;
    drop(turn);
    let answer = waiting.await.expect("the reload ends");
    assert!(
        answer.is_err(),
        "a reload after the stop is refused: {answer:?}"
    );
    let refused = daemon.handle(Request::Reload).await;
    assert!(
        matches!(
            &refused,
            Response::Error {
                reason: Some(Reason::Stopping),
                ..
            }
        ),
        "{refused:?}"
    );
    assert!(
        daemon.devices().is_empty(),
        "no actor started after the stop"
    );
    let _ = std::fs::remove_dir_all(&dir);
}

/// A file with no device is no fault: one line of information, in other words where the file says
/// this computer only.
#[tokio::test]
async fn a_file_with_no_device_is_said_once_and_is_no_warning() {
    use crate::log::Level;
    let daemon = daemon();
    for (text, words) in [
        ("", "serving the computer only"),
        ("computer_only = true\n", "using this computer only"),
    ] {
        crate::log::hold_lines();
        daemon.reconcile(&Config::parse(text).unwrap()).await;
        let said: Vec<_> = crate::log::held_lines()
            .into_iter()
            .filter(|(at, _)| matches!(at, Level::Warn | Level::Info))
            .collect();
        assert!(
            matches!(&said[..], [(Level::Info, line)] if line.contains(words)),
            "{text:?}: {said:?}"
        );
    }
}

/// A reconcile after the stop starts no actor either, and one that was past its start when the
/// stop came does not publish what it started: it asks that actor to close and leaves the set
/// as the stop found it.
#[tokio::test(start_paused = true)]
async fn a_reconcile_after_or_across_the_stop_publishes_no_actor() {
    let (dir, config) = one_device_file("reconcile-stop");
    let loaded = Config::load_from(&config).unwrap();
    let after = daemon_over(config.clone(), dir.join("profiles")).shared();
    after.shutdown().await;
    after.reconcile(&loaded).await;
    assert!(after.devices().is_empty(), "no actor after the stop");

    // `dac` is new and starts first; `slow` is kept and its `Configure` takes a second, during
    // which the stop comes.
    let across = daemon_over(config, dir.join("profiles")).shared();
    across
        .devices
        .write()
        .unwrap_or_else(|e| e.into_inner())
        .devices = vec![slow_device("slow", Duration::from_secs(1))];
    let mut both = loaded.clone();
    let mut slow = both.devices[0].clone();
    slow.name = "slow".into();
    both.devices.push(slow);
    let reconciling = tokio::spawn({
        let across = Arc::clone(&across);
        async move { across.reconcile(&both).await }
    });
    tokio::time::sleep(Duration::from_millis(100)).await;
    across.shutdown().await;
    reconciling.await.expect("the reconcile ends");
    let names: Vec<String> = across.devices().iter().map(|d| d.name.clone()).collect();
    assert_eq!(
        names,
        ["slow"],
        "the actor started across the stop was not published"
    );
    let _ = std::fs::remove_dir_all(&dir);
}

/// A daemon over a fake transport the test keeps, holding one actor, `slow`, whose `Configure`
/// takes most of a command deadline and whose other answers come at once; and a configuration
/// that names a new device, `dac`, before it.
fn daemon_with_a_slow_configure(
    tag: &str,
) -> (
    PathBuf,
    Arc<svolder_ble::FakeTransport>,
    Arc<Daemon>,
    Config,
) {
    let (dir, config) = one_device_file(tag);
    let mut both = Config::load_from(&config).unwrap();
    let mut slow = both.devices[0].clone();
    slow.name = "slow".into();
    both.devices.push(slow);
    let fake = Arc::new(fake());
    let daemon = Daemon::new(
        Arc::clone(&fake) as Arc<dyn Transport>,
        Arc::new(Registry::builtin().expect("the built-in profiles load")),
        config,
        dir.join("profiles"),
        PathBuf::from("/nonexistent/svolder.sock"),
        Config::default(),
    )
    .shared();
    written(&daemon.devices).devices = vec![answering_device("slow", |command| match command {
        Command::Configure(_) => Duration::from_secs(50),
        _ => Duration::ZERO,
    })];
    (dir, fake, daemon, both)
}

/// Wait, on the paused clock, until `fake` has had one link opened.
async fn linked_once(fake: &svolder_ble::FakeTransport) {
    for _ in 0..500 {
        if fake.connects() == 1 {
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("the started actor never linked");
}

/// The stop closes an actor a reconcile started and has not published yet: the reconcile is
/// still held up behind a kept actor's `Configure` when `shutdown` returns, and by then the new
/// actor has released its link.
#[tokio::test(start_paused = true)]
async fn shutdown_closes_an_actor_a_reconcile_in_flight_started() {
    let (dir, fake, daemon, both) = daemon_with_a_slow_configure("stop-owns");
    let reconciling = tokio::spawn({
        let daemon = Arc::clone(&daemon);
        async move { daemon.reconcile(&both).await }
    });
    linked_once(&fake).await;
    daemon.shutdown().await;
    assert!(!reconciling.is_finished(), "the reconcile is still held up");
    assert_eq!(
        (fake.connects(), fake.releases()),
        (1, 1),
        "the stop closed the actor the reconcile started"
    );
    let names = reconciling.await.expect("the reconcile ends");
    assert!(names.is_empty(), "it published nothing: {names:?}");
    let _ = std::fs::remove_dir_all(&dir);
}

/// A reconcile whose task is dropped before any stop takes its actors off the `starting` list
/// and lets their handles go; an actor whose handle is gone closes its link by itself.
#[tokio::test(start_paused = true)]
async fn an_actor_of_a_dropped_reconcile_is_off_the_list_and_closes_itself() {
    let (dir, fake, daemon, both) = daemon_with_a_slow_configure("stop-owns-aborted");
    let reconciling = tokio::spawn({
        let daemon = Arc::clone(&daemon);
        async move { daemon.reconcile(&both).await }
    });
    linked_once(&fake).await;
    reconciling.abort();
    assert!(reconciling.await.is_err(), "the reconcile was aborted");
    assert!(read(&daemon.devices).starting.is_empty());
    for _ in 0..500 {
        if fake.releases() == 1 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert_eq!((fake.connects(), fake.releases()), (1, 1));
    daemon.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}

/// The six seconds the daemon gives an actor beyond the farewell bound is the number the
/// restart wait (`LOCK_WAIT`) adds up.
#[test]
fn the_shutdown_margin_is_the_one_the_restart_wait_assumes() {
    assert_eq!(SHUTDOWN_MARGIN, svolder_ipc::ACTOR_STOP_MARGIN);
    assert_eq!(
        SHUTDOWN_DEADLINE,
        svolder_ble::FAREWELL_BOUND + svolder_ipc::ACTOR_STOP_MARGIN
    );
}

/// The bounded waits of the daemon's stop are the ones the restart wait adds up (`LOCK_WAIT` in
/// the `svolder` binary, `docs/design/jobs.md`): the stop in `Daemon::shutdown` waits on exactly
/// these, and `main` settles the transport and ends its runtime with exactly these. A new bounded
/// wait added to either fails here until it is a named step of the sum.
#[test]
fn the_stop_has_the_steps_the_restart_wait_adds_up() {
    let handler = include_str!("../handler.rs");
    let body = handler
        .split("pub async fn shutdown(&self) {")
        .nth(1)
        .and_then(|rest| rest.split("\n    }\n").next())
        .expect("Daemon::shutdown");
    let mut bounds: Vec<&str> = body
        .split(|c: char| !(c.is_ascii_uppercase() || c == '_'))
        .filter(|w| w.ends_with("BOUND") || w.ends_with("DEADLINE") || w.ends_with("WAIT"))
        .collect();
    bounds.sort_unstable();
    bounds.dedup();
    assert_eq!(
        bounds,
        ["JOB_STOP_BOUND", "SHUTDOWN_DEADLINE", "WRITE_SETTLE_BOUND"],
        "a bounded wait in Daemon::shutdown is a step of LOCK_WAIT"
    );
    assert_eq!(body.matches("tokio::time::timeout(").count(), 1);

    let main = include_str!("../main.rs");
    // The hangup reloader outlives the stop's mark, so an actor its reload started is closed by
    // the stop and not dropped with the task. A tripwire on `main`'s wiring, read from its text:
    // no test runs `main`'s stop, and the behaviour is pinned on `reconcile` and `shutdown` by
    // `shutdown_closes_an_actor_a_reconcile_in_flight_started`.
    let stop = main.find("daemon.shutdown().await").expect("the stop");
    let abort = main.find("reloader.abort()").expect("the reloader's end");
    assert!(stop < abort, "the reloader is aborted after the stop");
    assert_eq!(main.matches(".settle(").count(), 1);
    assert!(main.contains("transport.settle(svolder_ble::CLOSE_GRACE)"));
    assert_eq!(main.matches("shutdown_timeout(").count(), 1);
    assert!(main.contains("shutdown_timeout(svolder_ipc::RUNTIME_STOP_BOUND)"));
}

/// A device's row lists its key readings in order: the signal strength alone until the daemon
/// has seen the device and knows its profile, then the signal strength and the readings the
/// profile marks.
#[tokio::test(start_paused = true)]
async fn a_devices_row_lists_the_key_readings_signal_first() {
    let (dir, config) = one_device_file("key-readings");
    let daemon = daemon_over(config, dir.join("profiles")).shared();
    let silent: Arc<dyn Transport> = Arc::new(WindowRecorder(std::sync::Mutex::new(Vec::new())));
    let unseen = Arc::new(
        device::spawn(
            Arc::clone(&silent),
            daemon.registry(),
            amp_entry("1112131415161718"),
            Arc::new(crate::scanner::Scanner::new(silent)),
        )
        .expect("the actor starts"),
    );
    assert_eq!(unseen.describe().key_readings, ["signal"]);

    daemon.reload_all().await.expect("the reload goes through");
    let rows = || async {
        match daemon.handle(Request::Devices).await {
            Response::Devices { devices } => devices,
            other => panic!("{other:?}"),
        }
    };
    for _ in 0..500 {
        if rows().await[0].connected {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert_eq!(
        rows().await[0].key_readings,
        ["signal", "sample_rate", "volume", "input"]
    );
    daemon.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}

/// A daemon over the fake device that follows `adapter` through reloads, reading `config`.
fn following(config: &std::path::Path) -> Arc<Daemon> {
    let base = daemon();
    let switch = Arc::new(svolder_ble::SwitchableTransport::new(Arc::clone(
        &base.transport,
    )));
    let held = Config::load_from(config).unwrap_or_default();
    Daemon::new(
        Arc::clone(&switch) as Arc<dyn svolder_ble::Transport>,
        read(&base.registry).clone(),
        config.to_path_buf(),
        config.with_file_name("profiles"),
        PathBuf::from("/nonexistent/svolder.sock"),
        held,
    )
    .with_adapter_switch(switch, crate::transport::opener("fake".into()), false, None)
    .shared()
}

/// What a daemon's `version` answer says of its adapter.
async fn adapter_said(daemon: &Daemon) -> (Option<String>, bool) {
    match daemon.handle(Request::Version).await {
        Response::Version(VersionInfo {
            adapter,
            adapter_pinned,
            ..
        }) => (adapter, adapter_pinned),
        other => panic!("{other:?}"),
    }
}

/// The `version` answer names the adapter the daemon holds, and says whether the command line
/// pins it, which is what a front end needs to tell a pick that took from one that did not.
#[tokio::test]
async fn the_version_answer_names_the_adapter_and_whether_it_is_pinned() {
    let dir = folder("said");
    let path = dir.join("config.toml");
    std::fs::write(&path, "schema = 1\n").unwrap();
    // a transport that names its adapter, as BlueZ's does: the answer carries that name
    struct Named;
    #[async_trait::async_trait]
    impl svolder_ble::Transport for Named {
        async fn scan(
            &self,
            _: Duration,
        ) -> Result<svolder_ble::Advertisements, svolder_ble::BleError> {
            Err(svolder_ble::BleError::NotFound)
        }
        async fn connect(
            &self,
            _: svolder_proto::UnitId,
        ) -> Result<Box<dyn svolder_ble::Link>, svolder_ble::BleError> {
            Err(svolder_ble::BleError::NotFound)
        }
        fn adapter(&self) -> Option<&str> {
            Some("hci7")
        }
    }
    let base = daemon();
    let named = Arc::new(svolder_ble::SwitchableTransport::new(Arc::new(Named)));
    let named_daemon = Daemon::new(
        Arc::clone(&named) as Arc<dyn svolder_ble::Transport>,
        read(&base.registry).clone(),
        path.clone(),
        path.with_file_name("profiles"),
        PathBuf::from("/nonexistent/svolder.sock"),
        Config::load_from(&path).unwrap_or_default(),
    )
    .with_adapter_switch(named, crate::transport::opener("hci7".into()), false, None)
    .shared();
    assert_eq!(
        adapter_said(&named_daemon).await,
        (Some("hci7".to_string()), false),
        "the adapter it holds, unpinned"
    );

    let base = daemon();
    let switch = Arc::new(svolder_ble::SwitchableTransport::new(Arc::clone(
        &base.transport,
    )));
    let held = Config::load_from(&path).unwrap_or_default();
    let pinned_daemon = Daemon::new(
        Arc::clone(&switch) as Arc<dyn svolder_ble::Transport>,
        read(&base.registry).clone(),
        path.clone(),
        path.with_file_name("profiles"),
        PathBuf::from("/nonexistent/svolder.sock"),
        held,
    )
    .with_adapter_switch(switch, crate::transport::opener("fake".into()), true, None)
    .shared();
    assert!(
        adapter_said(&pinned_daemon).await.1,
        "a pinned daemon says so"
    );
    let _ = std::fs::remove_dir_all(&dir);
}

/// A hand edit of `adapter` in the file reaches the running daemon with no reload and no
/// restart: the watch sees the write and the daemon's links move to the adapter now named, and
/// an edit of anything else moves nothing.
#[tokio::test]
async fn a_hand_edited_adapter_is_followed_without_a_reload() {
    let (path, _daemon, mut events, watching) = watched_daemon("edited", "").await;
    let dir = path.parent().unwrap().to_path_buf();
    let wait = Duration::from_secs(5);

    // An edit that leaves the adapter as it was touches no link.
    std::fs::write(&path, format!("schema = 1\n# a comment\n{DEVICE_BLOCK}")).unwrap();
    assert_eq!(
        next_link(&mut events, Duration::from_millis(900)).await,
        None,
        "an edit that left the adapter alone touched a link"
    );

    std::fs::write(
        &path,
        format!("schema = 1\nadapter = \"hci1\"\n{DEVICE_BLOCK}"),
    )
    .unwrap();
    assert_eq!(
        next_link(&mut events, wait).await,
        Some(false),
        "the edit did not reach the daemon"
    );
    assert_eq!(
        next_link(&mut events, wait).await,
        Some(true),
        "no reconnect"
    );
    watching.abort();
    let _ = std::fs::remove_dir_all(&dir);
}

/// Have `daemon` read its file, wait for its first device to connect, and hear that device's
/// events from now on.
async fn first_link(daemon: &Daemon) -> tokio::sync::broadcast::Receiver<svolder_ipc::Event> {
    daemon.reload_all().await.expect("the first reload");
    let handle = Arc::clone(&daemon.devices()[0]);
    for _ in 0..250 {
        if handle.info.lock().unwrap().connected {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert!(handle.info.lock().unwrap().connected, "never connected");
    handle.events.subscribe()
}

/// Watch the file at `path` for `daemon`, once the watch is placed.
async fn watch(path: &std::path::Path, daemon: &Arc<Daemon>) -> tokio::task::JoinHandle<()> {
    let (path, daemon) = (path.to_path_buf(), Arc::clone(daemon));
    let watching = tokio::spawn(crate::watch_adapter_edits(path, daemon));
    tokio::time::sleep(Duration::from_millis(100)).await;
    watching
}

/// A watch over a config with one connected device: the daemon, the device's link events and the
/// watching task, with the directory the file lives in.
async fn watched_daemon(
    name: &str,
    adapter: &str,
) -> (
    PathBuf,
    Arc<Daemon>,
    tokio::sync::broadcast::Receiver<svolder_ipc::Event>,
    tokio::task::JoinHandle<()>,
) {
    let dir = folder(name);
    let path = dir.join("config.toml");
    std::fs::write(&path, format!("schema = 1\n{adapter}{DEVICE_BLOCK}")).unwrap();
    let daemon = following(&path);
    let events = first_link(&daemon).await;
    let watching = watch(&path, &daemon).await;
    (path, daemon, events, watching)
}

pub(super) const DEVICE_BLOCK: &str = "[[device]]\nname = \"amp\"\nudid = \"0102030405060708\"\n";

/// A writer that creates the file and writes it slowly, as some editors and tools do, leaves the
/// daemon where it is until the file is closed with its content: the empty file a creation shows
/// is no edit, so no defaults load and no link moves; the close then moves it.
#[tokio::test]
async fn a_slow_writer_that_creates_the_file_first_moves_nothing_until_it_closes() {
    use std::io::Write;

    let (path, _daemon, mut events, watching) =
        watched_daemon("slow", "adapter = \"hci1\"\n").await;
    let dir = path.parent().unwrap().to_path_buf();
    let wait = Duration::from_secs(5);
    // The file is replaced by a new one that is created, held open and empty past the settle.
    std::fs::remove_file(&path).unwrap();
    let mut file = std::fs::File::create(&path).unwrap();
    assert_eq!(
        next_link(&mut events, Duration::from_millis(900)).await,
        None,
        "the empty file a creation shows moved a link"
    );
    write!(file, "schema = 1\nadapter = \"hci2\"\n{DEVICE_BLOCK}").unwrap();
    drop(file);
    assert_eq!(next_link(&mut events, wait).await, Some(false), "no move");
    assert_eq!(
        next_link(&mut events, wait).await,
        Some(true),
        "no reconnect"
    );
    watching.abort();
    let _ = std::fs::remove_dir_all(&dir);
}

/// An emptied file, a missing one and one that does not parse are never followed: no link moves,
/// and the one that does not parse says so in a warning naming the file and the error.
#[tokio::test]
async fn an_empty_missing_or_unparsable_file_is_never_followed() {
    crate::log::hold_lines();
    let (path, _daemon, mut events, watching) =
        watched_daemon("unread", "adapter = \"hci1\"\n").await;
    let dir = path.parent().unwrap().to_path_buf();
    std::fs::write(&path, "").unwrap();
    assert_eq!(
        next_link(&mut events, Duration::from_millis(900)).await,
        None
    );
    std::fs::remove_file(&path).unwrap();
    assert_eq!(
        next_link(&mut events, Duration::from_millis(900)).await,
        None
    );
    std::fs::write(&path, "adapter = [oops\n").unwrap();
    assert_eq!(
        next_link(&mut events, Duration::from_millis(900)).await,
        None
    );
    let warned = crate::log::held_lines()
        .into_iter()
        .map(|(_, line)| line)
        .find(|line| line.contains("adapter is left as it is"))
        .expect("a warning for the unparsable file");
    assert!(warned.contains(&path.display().to_string()), "{warned}");
    watching.abort();
    let _ = std::fs::remove_dir_all(&dir);
}

/// A config.toml that is a symlink (a stow package) is followed through the directory of the file
/// it points at: the write goes to the target, and the link's own directory sees nothing.
#[tokio::test]
async fn an_edit_of_a_symlinked_config_is_followed() {
    let dir = std::env::temp_dir().join(format!("svolderd-linked-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let (target_dir, link_dir) = (dir.join("stow"), dir.join("config"));
    std::fs::create_dir_all(&target_dir).unwrap();
    std::fs::create_dir_all(&link_dir).unwrap();
    let target = target_dir.join("svolder.toml");
    std::fs::write(&target, format!("schema = 1\n{DEVICE_BLOCK}")).unwrap();
    let path = link_dir.join("config.toml");
    std::os::unix::fs::symlink(&target, &path).unwrap();
    let daemon = following(&path);
    let mut events = first_link(&daemon).await;
    let watching = watch(&path, &daemon).await;
    std::fs::write(
        &target,
        format!("schema = 1\nadapter = \"hci1\"\n{DEVICE_BLOCK}"),
    )
    .unwrap();
    let wait = Duration::from_secs(5);
    assert_eq!(next_link(&mut events, wait).await, Some(false), "no move");
    assert_eq!(
        next_link(&mut events, wait).await,
        Some(true),
        "no reconnect"
    );
    watching.abort();
    let _ = std::fs::remove_dir_all(&dir);
}

/// The next link change the device publishes within `within`, `None` when there is none.
pub(super) async fn next_link(
    events: &mut tokio::sync::broadcast::Receiver<svolder_ipc::Event>,
    within: Duration,
) -> Option<bool> {
    tokio::time::timeout(within, async {
        loop {
            if let Ok(svolder_ipc::Event::Connection { connected, .. }) = events.recv().await {
                return connected;
            }
        }
    })
    .await
    .ok()
}

/// A reload that changes `adapter` has every device let its link go and connect again through
/// the adapter now named; a reload that leaves `adapter` as it was touches no link.
#[tokio::test]
async fn a_reload_with_a_new_adapter_connects_every_device_again() {
    let dir = folder("adapter");
    let path = dir.join("config.toml");
    std::fs::write(&path, format!("schema = 1\n{DEVICE_BLOCK}")).unwrap();
    let daemon = following(&path);
    let mut events = first_link(&daemon).await;
    let wait = Duration::from_secs(5);

    std::fs::write(
        &path,
        format!("schema = 1\nadapter = \"hci1\"\n{DEVICE_BLOCK}"),
    )
    .unwrap();
    daemon
        .reload_all()
        .await
        .expect("the reload that names an adapter");
    assert_eq!(
        next_link(&mut events, wait).await,
        Some(false),
        "the link was not let go"
    );
    assert_eq!(
        next_link(&mut events, wait).await,
        Some(true),
        "no reconnect"
    );

    daemon
        .reload_all()
        .await
        .expect("a reload that changes nothing");
    assert_eq!(
        next_link(&mut events, Duration::from_millis(600)).await,
        None,
        "a reload with the same adapter touched a link"
    );
    let _ = std::fs::remove_dir_all(&dir);
}

/// The fake device behind an adapter of a name.
pub(super) struct Behind {
    pub(super) adapter: &'static str,
    pub(super) device: Arc<dyn svolder_ble::Transport>,
}

#[async_trait::async_trait]
impl svolder_ble::Transport for Behind {
    async fn scan(
        &self,
        window: Duration,
    ) -> Result<svolder_ble::Advertisements, svolder_ble::BleError> {
        self.device.scan(window).await
    }

    async fn connect(
        &self,
        unit: svolder_proto::UnitId,
    ) -> Result<Box<dyn svolder_ble::Link>, svolder_ble::BleError> {
        self.device.connect(unit).await
    }

    fn adapter(&self) -> Option<&str> {
        Some(self.adapter)
    }
}

/// Where a test's dongle is when the daemon looks its address up.
#[derive(Clone, Copy)]
enum Dongle {
    /// Under this number.
    At(&'static str),
    /// Not plugged in.
    Away,
    /// Not to be told: Bluetooth takes the question and never answers it.
    Unsaid,
}

/// The address of the dongle [`over_a_dongle`] runs on.
const DONGLE: &str = "AA:BB:CC:DD:EE:01";

/// A daemon over the dongle [`DONGLE`], found as `hci0` at its start, with its configuration file
/// in a folder of its own: `adapter` is what the file says and `pinned` whether the command line
/// named the dongle. With it where the dongle is from now on and how often it was looked up.
#[allow(clippy::type_complexity, reason = "one helper's answer")]
fn over_a_dongle(
    folder: &str,
    adapter: &str,
    pinned: bool,
) -> (
    PathBuf,
    Arc<Daemon>,
    Arc<std::sync::Mutex<Dongle>>,
    Arc<std::sync::atomic::AtomicUsize>,
) {
    let dir = self::folder(folder);
    let path = dir.join("config.toml");
    std::fs::write(
        &path,
        format!("schema = 1\nadapter = \"{adapter}\"\n{DEVICE_BLOCK}"),
    )
    .unwrap();
    let base = daemon();
    let device = Arc::clone(&base.transport);
    let dongle = Arc::new(std::sync::Mutex::new(Dongle::At("hci0")));
    let looks = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let open: crate::transport::Opener = {
        let (dongle, looks) = (Arc::clone(&dongle), Arc::clone(&looks));
        let device = Arc::clone(&device);
        Box::new(move |adapter, _, if_off| {
            assert_eq!(adapter, Some(DONGLE));
            assert_eq!(if_off, crate::transport::IfOff::Start);
            looks.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            let (now, device) = (*dongle.lock().unwrap(), Arc::clone(&device));
            Box::pin(async move {
                match now {
                    Dongle::At(adapter) => {
                        Ok(Arc::new(Behind { adapter, device }) as Arc<dyn svolder_ble::Transport>)
                    }
                    Dongle::Away => Err(format!("no adapter has the address {DONGLE}")),
                    Dongle::Unsaid => std::future::pending().await,
                }
            })
        })
    };
    let switch = Arc::new(svolder_ble::SwitchableTransport::new(Arc::new(Behind {
        adapter: "hci0",
        device,
    })));
    let daemon = Daemon::new(
        Arc::clone(&switch) as Arc<dyn svolder_ble::Transport>,
        read(&base.registry).clone(),
        path.clone(),
        path.with_file_name("profiles"),
        PathBuf::from("/nonexistent/svolder.sock"),
        Config::load_from(&path).unwrap(),
    )
    .with_adapter_switch(switch, open, pinned, Some(DONGLE.to_string()))
    .shared();
    (path, daemon, dongle, looks)
}

/// An adapter named by its address is looked up at each reload: while the same `hciN` has it no
/// link is touched, a dongle that came back under another number is followed there, and one that
/// is not plugged in leaves the daemon where it is.
async fn follows_the_dongle(folder: &str, adapter: &str, pinned: bool) {
    let (path, daemon, dongle, _) = over_a_dongle(folder, adapter, pinned);
    let mut events = first_link(&daemon).await;
    let (wait, quiet) = (Duration::from_secs(5), Duration::from_millis(600));

    daemon.reload_all().await.expect("a reload");
    assert_eq!(
        next_link(&mut events, quiet).await,
        None,
        "a reload with the dongle where it was touched a link"
    );

    *dongle.lock().unwrap() = Dongle::At("hci1");
    daemon.reload_all().await.expect("a reload");
    assert_eq!(
        next_link(&mut events, wait).await,
        Some(false),
        "the link was not let go"
    );
    assert_eq!(
        next_link(&mut events, wait).await,
        Some(true),
        "no reconnect"
    );
    assert_eq!(daemon.adapter_in_use().as_deref(), Some("hci1"));

    *dongle.lock().unwrap() = Dongle::Away;
    daemon.reload_all().await.expect("a reload");
    assert_eq!(next_link(&mut events, quiet).await, None);
    assert_eq!(daemon.adapter_in_use().as_deref(), Some("hci1"));
    daemon.shutdown().await;
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

#[tokio::test]
async fn a_reload_follows_an_address_to_its_new_number() {
    follows_the_dongle("renumbered", DONGLE, false).await;
}

/// The address the command line names is followed as the file's is, and the file's own `adapter`
/// still changes nothing.
#[tokio::test]
async fn a_reload_follows_the_command_lines_address_to_its_new_number() {
    follows_the_dongle("renumbered-pinned", "hci7", true).await;
}

/// A reload that looks the adapter's address up while Bluetooth answers nothing stays on the
/// adapter in use and applies the rest of the file, well within the time a write waits for it.
#[tokio::test(start_paused = true)]
async fn a_reload_goes_on_when_bluetooth_does_not_answer() {
    let (path, daemon, dongle, _) = over_a_dongle("unsaid", DONGLE, false);
    assert_eq!(daemon.reload_all().await.unwrap(), ["amp"]);

    *dongle.lock().unwrap() = Dongle::Unsaid;
    std::fs::write(&path, format!("schema = 1\nadapter = \"{DONGLE}\"\n")).unwrap();
    let left = tokio::time::timeout(config_write::RELOAD_WAIT, daemon.reload_all())
        .await
        .expect("the reload still waits for Bluetooth")
        .unwrap();
    assert!(left.is_empty(), "the removed device runs on: {left:?}");
    assert_eq!(daemon.adapter_in_use().as_deref(), Some("hci0"));
    daemon.shutdown().await;
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

/// An edit of the file that leaves `adapter` as it is asks Bluetooth nothing: the address is
/// looked up by the reload that applies the edit.
#[tokio::test]
async fn an_edit_that_leaves_the_adapter_alone_looks_nothing_up() {
    for pinned in [false, true] {
        let (path, daemon, _, looks) = over_a_dongle("other-edit", DONGLE, pinned);
        daemon.follow_adapter_edit().await;
        assert_eq!(
            looks.load(std::sync::atomic::Ordering::SeqCst),
            0,
            "pinned: {pinned}"
        );
        daemon.shutdown().await;
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }
}

/// A device's own name is enough to name it, beside another unit of the product it is called after.
#[tokio::test]
async fn a_device_called_after_its_product_is_found_by_its_name() {
    let (dir, _, daemon) = daemon_on(
        "called-after-product",
        "[[device]]\nname = \"Gungnir 2\"\nudid = \"0102030405060708\"\n\n\
         [[device]]\nname = \"Living room\"\nudid = \"1112131415161718\"\n",
    );
    daemon.reload_all().await.expect("the reload goes through");
    for device in daemon.devices() {
        crate::locks::locked(&device.info).product = Some("Gungnir 2".to_string());
    }
    for name in ["Living room", "Gungnir 2", "gungnir 2"] {
        let found = daemon.resolve(Some(name)).map(|device| device.name.clone());
        match found {
            Ok(found) => assert!(found.eq_ignore_ascii_case(name), "{name:?} is {found:?}"),
            Err(refused) => panic!("{name:?}: {}", refused.message),
        }
    }
    daemon.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}

/// Every device the daemon holds after a reload has an actor that runs, also where the file gives
/// two units one name, and a reload keeps each unit's actor through a change of their order.
#[tokio::test]
async fn two_units_of_one_name_outlive_a_reload() {
    let (dir, path, daemon) = daemon_on(
        "one-name-twice",
        "[[device]]\nname = \"DAC\"\nudid = \"0102030405060708\"\n\n\
         [[device]]\nname = \"DAC\"\nudid = \"1112131415161718\"\n",
    );
    let swapped = "[[device]]\nname = \"DAC\"\nudid = \"1112131415161718\"\n\n\
                   [[device]]\nname = \"DAC\"\nudid = \"0102030405060708\"\n";
    let mut first: Vec<(String, tokio::sync::mpsc::Sender<_>)> = Vec::new();
    for round in ["the start", "a reload", "a swap of the two blocks"] {
        if round == "a swap of the two blocks" {
            std::fs::write(&path, swapped).unwrap();
        }
        daemon.reload_all().await.expect("the reload goes through");
        assert_eq!(daemon.devices().len(), 2, "after {round}");
        for device in daemon.devices() {
            match first.iter().find(|(udid, _)| *udid == device.udid) {
                Some((_, actor)) => assert!(
                    actor.same_channel(&device.commands),
                    "after {round}, {} has another actor",
                    device.udid
                ),
                None => first.push((device.udid.clone(), device.commands.clone())),
            }
        }
        for device in daemon.devices() {
            assert!(
                !device.commands.is_closed(),
                "after {round}, {} ({}) is held and its actor is gone",
                device.name,
                device.udid
            );
        }
    }
    daemon.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}
