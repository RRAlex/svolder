// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The MQTT client end to end: a real `svolderd` over the fake device, bridged to a broker
//! running in this process on 127.0.0.1 — `rumqttd`, a port of each case's own — and watched
//! from there by a client of the case's own, as Home Assistant would watch it.

mod common;

#[path = "../../../crates/svolder-mqtt/tests/support/broker.rs"]
mod broker;

use std::time::Duration;

use serde_json::Value as Json;
use svolder_ipc::{Client, MqttProblem, MqttStatus, Request, Response, VersionInfo};

use broker::{Seen, TestBroker, Watcher};
use common::{
    CONFIG, ChildGuard, connect, spawn_daemon_isolated, spawn_daemon_isolated_with_profiles,
    wait_until_connected,
};

/// The fake device's unit id, which every one of its topics is built from.
const UNIT: &str = "0102030405060708";

/// How long one step waits for the broker to show something. A step that is met returns at
/// once; the length is what a machine running every suite at the same time needs.
const STEP: Duration = Duration::from_secs(20);

/// How long a whole case may run: a daemon, a broker and several steps.
const TEST_TIMEOUT: Duration = Duration::from_secs(150);

/// The one-device config with an `[mqtt]` section for the broker on `port`, and `extra` lines
/// in that section.
fn bridged(port: u16, extra: &str) -> String {
    format!("{CONFIG}[mqtt]\nenabled = true\nhost = \"127.0.0.1\"\nport = {port}\n{extra}")
}

/// A daemon started on `config`, with `envs`, connected to its fake device.
async fn daemon_on(config: &str, envs: &[(&str, &str)]) -> (ChildGuard, Client) {
    let (mut child, socket) = spawn_daemon_isolated(config, envs);
    let mut client = connect(&mut child, &socket).await;
    wait_until_connected(&mut child, &mut client).await;
    (child, client)
}

/// What the daemon reports for one control of its device, as `get` answers.
async fn reading(client: &mut Client, key: &str) -> svolder_ipc::ValueObject {
    let answer = client
        .request(Request::Get {
            device: None,
            key: key.into(),
        })
        .await
        .expect("a get reply");
    match answer {
        Response::Value(vo) => vo,
        other => panic!("get {key} answered {other:?}"),
    }
}

/// Wait until the device's volume, in dB, is what `wanted` accepts, or fail naming it.
async fn until_volume(client: &mut Client, wanted: impl Fn(f64) -> bool) -> f64 {
    let deadline = tokio::time::Instant::now() + STEP;
    loop {
        let db = reading(client, "volume").await.value.expect("volume in dB");
        if wanted(db) {
            return db;
        }
        assert!(
            tokio::time::Instant::now() < deadline,
            "the volume stayed at {db} dB"
        );
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

/// A watcher of everything the bridge publishes: its own topics and its discovery configs.
async fn watch(broker: &TestBroker) -> Watcher {
    Watcher::connect(broker.port, &["svolder/#", "homeassistant/#"]).await
}

/// A watcher that subscribes once the bridge has published the whole of the fake device's
/// state, so what it is given first is the broker's retained copy of everything and nothing
/// more is published but what a test causes. The bridge's messages are taken as they come, in
/// whatever order and whether live or retained: it is the set of what has arrived that decides.
async fn watch_settled(broker: &TestBroker) -> Watcher {
    let mut first = watch(broker).await;
    let mut settle = Settle::new();
    let deadline = tokio::time::Instant::now() + STEP;
    while !settle.done() {
        let left = deadline.saturating_duration_since(tokio::time::Instant::now());
        match first.next(left).await {
            Some(seen) => settle.note(&seen.topic, &seen.payload),
            None => panic!("the bridge did not publish everything within {STEP:?}: {settle:#?}"),
        }
    }
    watch(broker).await
}

/// What `watch_settled` waits to have seen from the bridge, whichever order it came in: the
/// device's availability and the bridge's, a state carrying every key of `settled_keys`, the
/// firmware builds' state, and every discovery config the bridge publishes for the device
/// (those of `commands = false` or those of `commands = true`: the topics differ by platform).
#[derive(Debug)]
struct Settle {
    keys: Vec<String>,
    configs: [Vec<String>; 2],
    availability: bool,
    bridge: bool,
    state: bool,
    firmware: bool,
    seen: std::collections::BTreeSet<String>,
}

impl Settle {
    fn new() -> Settle {
        let registry = svolder_profiles::Registry::builtin().expect("the built-in profiles");
        let profile = registry
            .get("gungnir2-v2")
            .expect("the gungnir2-v2 profile");
        let device = svolder_mqtt::Device {
            name: "fake",
            unit_id: UNIT,
            firmware: None,
            computer: "computer",
        };
        let configs = [false, true].map(|commands| {
            svolder_mqtt::discovery_configs(
                "svolder",
                "homeassistant",
                profile,
                &device,
                commands,
                &[],
            )
            .into_iter()
            .map(|entry| entry.topic)
            .collect()
        });
        Settle {
            keys: settled_keys(),
            configs,
            availability: false,
            bridge: false,
            state: false,
            firmware: false,
            seen: Default::default(),
        }
    }

    /// Take one message the bridge published.
    fn note(&mut self, topic: &str, payload: &str) {
        if topic == device_topic("availability") {
            self.availability = true;
        } else if topic == bridge_topic() {
            self.bridge = true;
        } else if topic == device_topic("dsp_firmware/state") {
            self.firmware = true;
        } else if topic == device_topic("state") {
            let state: Json = serde_json::from_str(payload).unwrap_or(Json::Null);
            self.state |= self.keys.iter().all(|key| state.get(key).is_some());
        } else if topic.starts_with("homeassistant/") && !payload.is_empty() {
            self.seen.insert(topic.to_string());
        }
    }

    /// Whether everything has arrived.
    fn done(&self) -> bool {
        self.availability
            && self.bridge
            && self.state
            && self.firmware
            && self
                .configs
                .iter()
                .any(|topics| topics.iter().all(|topic| self.seen.contains(topic)))
    }
}

/// The keys the fake device's state carries once the bridge has published everything the
/// device has read: the keys of the controls the bridge exposes for the profile the fake plays,
/// less the meters, which go out on their own topic. Until then the bridge has published the
/// placeholder profile's partial state or a state with some controls still unread.
fn settled_keys() -> Vec<String> {
    let registry = svolder_profiles::Registry::builtin().expect("the built-in profiles");
    let profile = registry
        .get("gungnir2-v2")
        .expect("the gungnir2-v2 profile");
    svolder_mqtt::discovery::exposed_controls(profile)
        .into_iter()
        .filter(|control| control.kind != svolder_profiles::ControlKind::Meter)
        .map(|control| control.key)
        .collect()
}

/// A watcher that subscribes once the bridge has published a device state `ready` accepts.
async fn watch_after(broker: &TestBroker, ready: impl Fn(&Json) -> bool) -> Watcher {
    let mut first = watch(broker).await;
    first
        .wait_for(&device_topic("state"), STEP, |seen| ready(&json(seen)))
        .await;
    first
        .wait_for(&config_topic("binary_sensor", "link"), STEP, |_| true)
        .await;
    watch(broker).await
}

/// A broker, a daemon bridged to it, with `extra` lines in its section and `envs` around it, and
/// [`watch_settled`]'s watcher.
async fn settled(extra: &str, envs: &[(&str, &str)]) -> (TestBroker, ChildGuard, Client, Watcher) {
    let broker = TestBroker::start();
    let (child, client) = daemon_on(&bridged(broker.port, extra), envs).await;
    let watcher = watch_settled(&broker).await;
    (broker, child, client, watcher)
}

/// Wait until `topic` carries `payload`.
async fn until_says(watcher: &mut Watcher, topic: &str, payload: &str) {
    watcher
        .wait_for(topic, STEP, |s| s.payload == payload)
        .await;
}

/// Wait until the daemon has logged `words` this many `times`.
async fn until_said(child: &ChildGuard, words: &str, times: usize) {
    let deadline = tokio::time::Instant::now() + STEP;
    while child.said().matches(words).count() < times {
        assert!(
            tokio::time::Instant::now() < deadline,
            "{words:?} was not logged {times} times: {}",
            child.said()
        );
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

/// Everything a fresh subscription is given, by topic: the broker's retained copies, which come
/// before anything published since. However long they take, all that [`Settle`] waits for is among
/// them; where some of it never comes, what did.
async fn by_topic(watcher: &mut Watcher) -> std::collections::BTreeMap<String, Seen> {
    let mut given = std::collections::BTreeMap::new();
    let mut settle = Settle::new();
    let deadline = tokio::time::Instant::now() + STEP;
    while !settle.done() {
        let left = deadline.saturating_duration_since(tokio::time::Instant::now());
        let Some(seen) = watcher.next(left).await else {
            break;
        };
        settle.note(&seen.topic, &seen.payload);
        given.entry(seen.topic.clone()).or_insert(seen);
    }
    given
}

/// What the broker still gives a fresh subscription of the messages `of` names.
async fn left(broker: &TestBroker, of: impl Fn(&Seen) -> bool) -> Vec<Seen> {
    let mut later = watch(broker).await;
    let mut kept = later.collect(Duration::from_millis(500)).await;
    kept.retain(of);
    kept
}

/// Set `key` of the fake device to `value` over the socket.
async fn set(client: &mut Client, key: &str, value: &str) -> Response {
    client
        .request(Request::Set {
            device: None,
            key: key.into(),
            value: value.into(),
            step: 1,
            no_wait: false,
            early: false,
        })
        .await
        .expect("a set reply")
}

/// Where the bridge stands, as the `version` reply says it.
async fn bridge_stands(client: &mut Client) -> MqttStatus {
    let answer = client
        .request(Request::Version)
        .await
        .expect("a version reply");
    let Response::Version(VersionInfo {
        mqtt: Some(mqtt), ..
    }) = answer
    else {
        panic!("no bridge in {answer:?}");
    };
    mqtt
}

/// The topic under the device's own base.
fn device_topic(leaf: &str) -> String {
    format!("svolder/{UNIT}/{leaf}")
}

/// One discovery topic of the fake device.
fn config_topic(component: &str, key: &str) -> String {
    format!("homeassistant/{component}/svolder_{UNIT}/{key}/config")
}

/// A payload as JSON, or a failure naming it.
fn json(seen: &Seen) -> Json {
    serde_json::from_str(&seen.payload)
        .unwrap_or_else(|e| panic!("{} is not JSON ({e}): {:?}", seen.topic, seen.payload))
}

/// A running daemon's retained topics are on the broker for whoever subscribes: the bridge and
/// the device online, the state in human units, and a read-only discovery config per control.
#[tokio::test]
async fn the_retained_configs_and_state_are_on_the_broker() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let (_broker, _child, _client, mut watcher) = settled("", &[]).await;

        let given = by_topic(&mut watcher).await;
        let at = |topic: &str| {
            given
                .get(topic)
                .unwrap_or_else(|| panic!("nothing retained on {topic}; given {given:#?}"))
        };
        assert!(given.values().all(|s| s.retained), "{given:#?}");
        assert_eq!(at(bridge_topic()).payload, "online");
        assert_eq!(at(&device_topic("availability")).payload, "online");
        let state = json(at(&device_topic("state")));
        assert!(
            state["volume"].as_f64().is_some_and(|db| db < 0.0),
            "{state}"
        );
        assert_eq!(state["mute"], "OFF", "{state}");
        assert!(state["input"].is_string(), "{state}");

        let volume = json(at(&config_topic("sensor", "volume")));
        assert_eq!(volume["unique_id"], format!("svolder_{UNIT}_volume"));
        assert_eq!(volume["state_topic"], device_topic("state"));
        assert!(volume.get("command_topic").is_none(), "read-only: {volume}");
        let link = at(&config_topic("binary_sensor", "link"));
        assert_eq!(json(link)["device_class"], "connectivity");
    })
    .await
    .expect("test timed out");
}

/// The diagnostic entities are announced read-only too, and the firmware builds the fake device
/// reports are on their own retained topics as plain numbers. The identify button is not offered
/// without commands.
#[tokio::test]
async fn the_diagnostic_sensors_are_announced_and_the_firmware_reported() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let broker = TestBroker::start();
        let (_child, mut client) = daemon_on(&bridged(broker.port, ""), &[]).await;
        let mut first = watch(&broker).await;
        // The daemon holds a firmware build once something asked the device for it: ask, as the
        // TUI's telemetry screen does.
        for id in ["210.2.1", "210.2.2"] {
            let asked = client
                .request(Request::Raw {
                    device: None,
                    id: id.into(),
                    value_type: "data".into(),
                    value: String::new(),
                    no_wait: false,
                })
                .await
                .expect("a raw reply");
            assert!(matches!(asked, Response::Value(_)), "{id}: {asked:?}");
        }
        for leaf in ["firmware/state", "dsp_firmware/state"] {
            let seen = first.wait_for(&device_topic(leaf), STEP, |_| true).await;
            assert!(
                seen.payload.parse::<u16>().is_ok(),
                "{leaf} is a number: {:?}",
                seen.payload
            );
        }
        first
            .wait_for(&config_topic("sensor", "dsp_firmware"), STEP, |_| true)
            .await;
        let mut watcher = watch(&broker).await;
        let given = watcher.collect(Duration::from_secs(1)).await;
        let at = |leaf: &str| {
            given
                .iter()
                .find(|s| s.topic == device_topic(leaf))
                .unwrap_or_else(|| panic!("nothing retained on {leaf}: {given:#?}"))
        };
        assert!(at("firmware/state").retained && at("dsp_firmware/state").retained);
        // The fake advertises at -50 dBm, heard as an advert.
        assert_eq!(at("signal/state").payload, "-50");
        let attributes = json(at("signal/attributes"));
        assert_eq!(attributes["source"], "advert");
        assert!(
            attributes["heard_at"]
                .as_str()
                .is_some_and(|stamp| stamp.len() == 20 && stamp.ends_with('Z')),
            "{attributes}"
        );
        for key in ["signal", "firmware", "dsp_firmware"] {
            let config = given
                .iter()
                .find(|s| s.topic == config_topic("sensor", key))
                .unwrap_or_else(|| panic!("no {key} sensor in {given:#?}"));
            assert_eq!(json(config)["entity_category"], "diagnostic");
        }
        assert!(
            !given
                .iter()
                .any(|s| s.topic.starts_with("homeassistant/button/")),
            "no button read-only: {given:#?}"
        );
    })
    .await
    .expect("test timed out");
}

/// With commands on the identify button is announced, and a press on its topic reaches the
/// device: the session's one send per gap is spent, so a request of the daemon's own made right
/// after it sends nothing.
#[tokio::test]
async fn an_identify_press_reaches_the_device() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let (_broker, _child, mut client, mut watcher) = settled("commands = true\n", &[]).await;
        let button = watcher
            .wait_for(&config_topic("button", "identify"), STEP, |s| s.retained)
            .await;
        let button = json(&button);
        assert_eq!(button["payload_press"], "PRESS");
        assert_eq!(button["entity_category"], "config");
        assert_eq!(button["command_topic"], device_topic("identify/set"));

        // Not a press: nothing is sent, so the gap is still free.
        watcher.publish(&device_topic("identify/set"), "ON").await;
        watcher.collect(Duration::from_millis(500)).await;
        watcher
            .publish(&device_topic("identify/set"), "PRESS")
            .await;
        watcher.collect(Duration::from_millis(500)).await;
        let answer = client
            .request(Request::Identify { device: None })
            .await
            .expect("an identify reply");
        assert!(
            matches!(answer, Response::Identify { sent: false, .. }),
            "the press should have spent the gap: {answer:?}"
        );
    })
    .await
    .expect("test timed out");
}

/// A change the device confirms is on the state topic within moments.
#[tokio::test]
async fn a_change_publishes_the_state() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let (_broker, _child, mut client, mut watcher) = settled("", &[]).await;
        watcher
            .wait_for(&device_topic("state"), STEP, |s| s.retained)
            .await;

        let set = set(&mut client, "mute", "on").await;
        assert!(matches!(set, Response::Value(_)), "got {set:?}");
        let state = watcher
            .wait_for(&device_topic("state"), STEP, |s| json(s)["mute"] == "ON")
            .await;
        assert!(
            !state.retained,
            "a live publish reaches a subscriber as it happens"
        );
    })
    .await
    .expect("test timed out");
}

/// A device taken out of the file has its discovery configs, its state and its availability
/// cleared from the broker, so its entities leave Home Assistant.
#[tokio::test]
async fn a_device_taken_out_of_the_file_has_its_topics_cleared() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let (broker, child, mut client, mut watcher) = settled("", &[]).await;
        watcher
            .wait_for(&config_topic("sensor", "volume"), STEP, |s| s.retained)
            .await;

        let without = format!(
            "schema = 1\n[mqtt]\nenabled = true\nhost = \"127.0.0.1\"\nport = {}\n",
            broker.port
        );
        std::fs::write(child.config_path(), without).expect("take the device out");
        let reloaded = client.request(Request::Reload).await.expect("a reload");
        assert!(
            matches!(&reloaded, Response::Reloaded { devices } if devices.is_empty()),
            "got {reloaded:?}"
        );
        watcher
            .wait_for_each(
                &[
                    (&config_topic("sensor", "volume"), ""),
                    (&config_topic("binary_sensor", "link"), ""),
                    (&device_topic("state"), ""),
                    (&device_topic("signal/state"), ""),
                    (&device_topic("signal/attributes"), ""),
                    (&device_topic("availability"), ""),
                ],
                STEP,
            )
            .await;

        // A fresh subscription is given nothing of the device's.
        let kept = left(&broker, |s| s.topic.contains(UNIT)).await;
        assert!(kept.is_empty(), "left on the broker: {kept:#?}");
    })
    .await
    .expect("test timed out");
}

/// A discovery config an earlier run left under the device — a `number` from a run that took
/// commands, say — is cleared by a run that announces no such entity.
#[tokio::test]
async fn a_config_no_control_announces_any_more_is_cleared() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let broker = TestBroker::start();
        let mut watcher = watch(&broker).await;
        let earlier = config_topic("number", "volume");
        watcher.retain(&earlier, "{\"name\":\"Volume\"}").await;
        watcher
            .wait_for(&earlier, STEP, |s| !s.payload.is_empty())
            .await;

        let (_child, _client) = daemon_on(&bridged(broker.port, ""), &[]).await;
        watcher
            .wait_for(&earlier, STEP, |s| s.payload.is_empty())
            .await;
        let kept = left(&broker, |s| s.topic == earlier).await;
        assert!(kept.is_empty(), "left on the broker: {kept:#?}");
    })
    .await
    .expect("test timed out");
}

/// A section that does not turn the bridge on opens no connection: the broker it names hears
/// nothing from the daemon.
#[tokio::test]
async fn a_section_that_is_not_enabled_publishes_nothing() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let broker = TestBroker::start();
        let config = format!(
            "{CONFIG}[mqtt]\nenabled = false\nhost = \"127.0.0.1\"\nport = {}\n",
            broker.port
        );
        let (_child, _client) = daemon_on(&config, &[]).await;
        let mut watcher = Watcher::connect(broker.port, &["#"]).await;
        let heard = watcher.collect(Duration::from_secs(1)).await;
        assert!(heard.is_empty(), "the broker heard {heard:#?}");
    })
    .await
    .expect("test timed out");
}

/// The meters of a device that streams them go out on their own topic, not retained, and no
/// more than once a second.
#[tokio::test]
async fn the_meters_go_out_at_most_once_a_second() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let broker = TestBroker::start();
        let envs = [
            ("SVOLDER_FAKE_PROFILE", "fake-amp"),
            ("SVOLDER_FAKE_SIGNAL", "1"),
        ];
        let (_child, _client) = daemon_on(&bridged(broker.port, ""), &envs).await;
        let mut watcher = Watcher::connect(broker.port, &[&device_topic("meters")]).await;
        watcher
            .wait_for(&device_topic("meters"), STEP, |_| true)
            .await;
        let started = tokio::time::Instant::now();
        let heard = watcher.collect(Duration::from_millis(3500)).await;
        let elapsed = started.elapsed();
        assert!(!heard.is_empty(), "the meters stopped");
        assert!(
            heard.len() as u128 <= elapsed.as_millis() / 1000 + 1,
            "{} publishes in {elapsed:?}",
            heard.len()
        );
        for seen in &heard {
            assert!(!seen.retained, "{seen:?}");
            assert!(
                json(seen).as_object().is_some_and(|m| !m.is_empty()),
                "{seen:?}"
            );
        }
    })
    .await
    .expect("test timed out");
}

/// Switching the device's meters off while they stream sends one payload of zeros, and then
/// nothing more while they are dead, however many readings the device goes on sending.
#[tokio::test]
async fn switching_the_meters_off_sends_one_payload_of_zeros_and_then_nothing() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let broker = TestBroker::start();
        let envs = [
            ("SVOLDER_FAKE_PROFILE", "fake-amp"),
            ("SVOLDER_FAKE_SIGNAL", "1"),
        ];
        let (_child, mut client) = daemon_on(&bridged(broker.port, ""), &envs).await;
        let mut watcher = Watcher::connect(broker.port, &[&device_topic("meters")]).await;
        watcher
            .wait_for(&device_topic("meters"), STEP, |_| true)
            .await;
        let set = set(&mut client, "power_meters", "off").await;
        assert!(matches!(set, Response::Value(_)), "got {set:?}");
        let zeros = |seen: &Seen| {
            json(seen)
                .as_object()
                .is_some_and(|m| !m.is_empty() && m.values().all(|v| v == 0))
        };
        watcher.wait_for(&device_topic("meters"), STEP, zeros).await;
        let heard = watcher.collect(Duration::from_millis(2500)).await;
        assert!(heard.is_empty(), "meters went out while dead: {heard:#?}");
    })
    .await
    .expect("test timed out");
}

/// The broker password comes from `SVOLDER_MQTT_PASSWORD` when it is set, over the file's.
#[tokio::test]
async fn the_password_in_the_environment_wins_over_the_file() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let broker = TestBroker::with_login("svolder", "secret");
        let config = bridged(
            broker.port,
            "username = \"svolder\"\npassword = \"wrong\"\n",
        );
        let (_child, _client) = daemon_on(&config, &[("SVOLDER_MQTT_PASSWORD", "secret")]).await;
        let mut watcher =
            Watcher::connect_as(broker.port, &[bridge_topic()], Some(("svolder", "secret"))).await;
        until_says(&mut watcher, bridge_topic(), "online").await;
    })
    .await
    .expect("test timed out");
}

/// With commands on, a command on a control's topic moves the fake device, in the control's
/// own units: a level in dB, a toggle `ON`/`OFF`, a select by its label, the tone-control mode
/// by its name; and the state topic follows.
#[tokio::test]
async fn a_command_moves_the_device_with_commands_on() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let (_broker, _child, mut client, mut watcher) = settled("commands = true\n", &[]).await;
        let number = watcher
            .wait_for(&config_topic("number", "volume"), STEP, |s| s.retained)
            .await;
        assert_eq!(json(&number)["command_topic"], device_topic("volume/set"));

        watcher.publish(&device_topic("volume/set"), "-20").await;
        let db = until_volume(&mut client, |db| (db + 20.0).abs() < 0.5).await;
        watcher
            .wait_for(&device_topic("state"), STEP, |s| {
                json(s)["volume"].as_f64() == Some(db)
            })
            .await;

        watcher.publish(&device_topic("mute/set"), "ON").await;
        watcher.publish(&device_topic("input/set"), "Coaxial").await;
        watcher
            .publish(&device_topic("eq_mode/set"), "loudness")
            .await;
        watcher
            .wait_for(&device_topic("state"), STEP, |s| {
                let state = json(s);
                state["mute"] == "ON"
                    && state["input"] == "Coaxial"
                    && state["eq_mode"] == "loudness"
            })
            .await;
        assert_eq!(
            reading(&mut client, "mute").await.raw,
            serde_json::json!(true)
        );
    })
    .await
    .expect("test timed out");
}

/// The raw step the device's volume is at, as `get` answers.
async fn volume_step(client: &mut Client) -> i64 {
    let raw = reading(client, "volume").await.raw;
    raw.as_i64().expect("a raw step")
}

/// Wait until the device's volume is at raw step `wanted`, and see that it stays there.
async fn until_step(client: &mut Client, wanted: i64) {
    let deadline = tokio::time::Instant::now() + STEP;
    while volume_step(client).await != wanted {
        assert!(
            tokio::time::Instant::now() < deadline,
            "the volume is at step {}, not {wanted}",
            volume_step(client).await
        );
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(volume_step(client).await, wanted, "it went on");
}

/// The volume's two buttons, as Home Assistant finds and presses them: each press is one step, quick
/// ones add up, and one sent right behind a slider's level goes from that level.
#[tokio::test]
async fn the_volume_buttons_step_the_volume() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let (_broker, _child, mut client, mut watcher) = settled("commands = true\n", &[]).await;
        let given = by_topic(&mut watcher).await;
        for key in ["volume_up", "volume_down"] {
            let button = given
                .get(&config_topic("button", key))
                .unwrap_or_else(|| panic!("no {key} in {given:#?}"));
            assert!(button.retained, "{button:?}");
            let button = json(button);
            assert_eq!(button["payload_press"], "PRESS");
            assert_eq!(button["command_topic"], device_topic(&format!("{key}/set")));
        }
        let (up, down) = (
            device_topic("volume_up/set"),
            device_topic("volume_down/set"),
        );
        watcher.publish(&device_topic("volume/set"), "-40").await;
        until_volume(&mut client, |db| (db + 40.0).abs() < 0.5).await;
        let from = volume_step(&mut client).await;

        watcher.publish(&up, "PRESS").await;
        until_step(&mut client, from + 1).await;
        watcher.publish(&down, "PRESS").await;
        until_step(&mut client, from).await;
        for _ in 0..5 {
            watcher.publish(&up, "PRESS").await;
        }
        until_step(&mut client, from + 5).await;
        for _ in 0..3 {
            watcher.publish(&down, "PRESS").await;
        }
        until_step(&mut client, from + 2).await;

        watcher.publish(&device_topic("volume/set"), "-60").await;
        watcher.publish(&down, "PRESS").await;
        let quiet = until_volume(&mut client, |db| db < -60.5).await;
        let low = volume_step(&mut client).await;
        until_step(&mut client, low).await;
        assert!((quiet + 60.0).abs() < 3.0, "one step below -60 dB: {quiet}");
    })
    .await
    .expect("test timed out");
}

/// With a cap a press up stops at it, and the daemon says so; a press down goes on from there.
#[tokio::test]
async fn max_volume_db_stops_the_volume_up_button() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let broker = TestBroker::start();
        let config = bridged(broker.port, "commands = true\nmax_volume_db = -30.0\n");
        let (child, mut client) = daemon_on(&config, &[]).await;
        let watcher = watch_settled(&broker).await;
        watcher.publish(&device_topic("volume/set"), "-5").await;
        until_volume(&mut client, |db| (db + 30.0).abs() < 0.5).await;
        let cap = volume_step(&mut client).await;
        watcher
            .publish(&device_topic("volume_up/set"), "PRESS")
            .await;
        let words = "fake: a press up over mqtt went no further than max_volume_db";
        until_said(&child, words, 1).await;
        until_step(&mut client, cap).await;
        watcher
            .publish(&device_topic("volume_down/set"), "PRESS")
            .await;
        until_step(&mut client, cap - 1).await;
    })
    .await
    .expect("test timed out");
}

/// Twenty presses down and an unmute, one behind the other, on a muted device: the sound comes back
/// once the volume is all the way down.
#[tokio::test]
async fn an_unmute_waits_for_the_presses_down_before_it() {
    use futures::StreamExt;
    tokio::time::timeout(TEST_TIMEOUT, async {
        let broker = TestBroker::start();
        let config = bridged(broker.port, "commands = true\n");
        let (mut child, socket) = spawn_daemon_isolated(&config, &[]);
        let mut client = connect(&mut child, &socket).await;
        wait_until_connected(&mut child, &mut client).await;
        let mut watcher = watch_settled(&broker).await;
        let (volume, mute) = (device_topic("volume/set"), device_topic("mute/set"));
        watcher.publish(&volume, "-30").await;
        until_volume(&mut client, |db| (db + 30.0).abs() < 0.5).await;
        watcher.publish(&mute, "ON").await;
        let muted = |seen: &Seen| json(seen)["mute"] == "ON";
        watcher.wait_for(&device_topic("state"), STEP, muted).await;
        let from = volume_step(&mut client).await;

        let listener = Client::connect(&socket).await.expect("a second connection");
        let mut events = listener.subscribe(None).await.expect("a subscription");
        for _ in 0..20 {
            let down = device_topic("volume_down/set");
            watcher.publish(&down, "PRESS").await;
        }
        watcher.publish(&mute, "OFF").await;
        let mut at = from;
        loop {
            let event = tokio::time::timeout(STEP, events.next()).await;
            let Some(event) = event.expect("the mute comes off") else {
                panic!("the daemon went away");
            };
            let svolder_ipc::Event::Status { reading, .. } = event else {
                continue;
            };
            match reading.key.as_deref() {
                Some("volume") => at = reading.raw.as_i64().expect("a raw step"),
                Some("mute") if reading.raw == serde_json::json!(false) => break,
                _ => {}
            }
        }
        assert_eq!(at, from - 20, "where the sound came back, from {from}");
        until_step(&mut client, from - 20).await;
    })
    .await
    .expect("test timed out");
}

/// The volume's buttons leave Home Assistant once commands are turned off, and with their device:
/// nothing of theirs is left on the broker.
#[tokio::test]
async fn the_volume_buttons_leave_with_commands_and_with_their_device() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let configs = ["volume_up", "volume_down"].map(|key| config_topic("button", key));
        for device_leaves in [false, true] {
            let (broker, child, mut client, mut watcher) = settled("commands = true\n", &[]).await;
            let there = by_topic(&mut watcher).await;
            for topic in &configs {
                assert!(there.contains_key(topic), "{topic}: {there:#?}");
            }
            let next = match device_leaves {
                true => format!(
                    "schema = 1\n[mqtt]\nenabled = true\nhost = \"127.0.0.1\"\nport = {}\n\
                     commands = true\n",
                    broker.port
                ),
                false => bridged(broker.port, ""),
            };
            std::fs::write(child.config_path(), next).expect("the config is written");
            let reloaded = client.request(Request::Reload).await.expect("a reload");
            assert!(
                matches!(&reloaded, Response::Reloaded { .. }),
                "{reloaded:?}"
            );
            let cleared: Vec<_> = configs.iter().map(|topic| (topic.as_str(), "")).collect();
            watcher.wait_for_each(&cleared, STEP).await;
            let kept = left(&broker, |seen| configs.contains(&seen.topic)).await;
            assert!(
                kept.is_empty(),
                "the device leaves: {device_leaves}: {kept:#?}"
            );
        }
    })
    .await
    .expect("test timed out");
}

/// Read-only, the default: a command on a control's topic moves nothing.
#[tokio::test]
async fn a_command_moves_nothing_read_only() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let (_broker, _child, mut client, mut watcher) = settled("", &[]).await;
        let before = reading(&mut client, "volume").await.raw;
        watcher.publish(&device_topic("volume/set"), "-20").await;
        watcher
            .publish(&device_topic("volume_down/set"), "PRESS")
            .await;
        watcher.publish(&device_topic("mute/set"), "ON").await;
        let heard = watcher.collect(Duration::from_secs(1)).await;
        assert!(
            !heard
                .iter()
                .any(|s| s.topic == device_topic("state") && !s.retained),
            "the state changed: {heard:#?}"
        );
        assert_eq!(reading(&mut client, "volume").await.raw, before);
        assert_eq!(
            reading(&mut client, "mute").await.raw,
            serde_json::json!(false)
        );
    })
    .await
    .expect("test timed out");
}

/// `max_volume_db` caps a volume command before it is sent — never above the cap — and the
/// daemon says so, while the volume's slider still reaches the device's own maximum: Home
/// Assistant ignores a state outside a `number`'s range, and the device can be turned up by
/// its knob or any other front end.
#[tokio::test]
async fn max_volume_db_caps_a_volume_command() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let broker = TestBroker::start();
        let config = bridged(broker.port, "commands = true\nmax_volume_db = -30.0\n");
        let (child, mut client) = daemon_on(&config, &[]).await;
        let mut watcher = watch_settled(&broker).await;
        let slider = watcher
            .wait_for(&config_topic("number", "volume"), STEP, |s| s.retained)
            .await;
        assert_eq!(
            json(&slider)["max"],
            serde_json::json!(0.0),
            "the slider's max"
        );
        watcher.publish(&device_topic("volume/set"), "-5").await;
        let db = until_volume(&mut client, |db| (db + 30.0).abs() < 0.5).await;
        assert!(db <= -30.0, "the cap let {db} dB through");
        let said = child.said();
        assert!(
            said.contains("volume -5 dB capped at max_volume_db, -30 dB"),
            "the clamp went unlogged: {said}"
        );
    })
    .await
    .expect("test timed out");
}

/// A cap below every step of the device sends the quietest step, and the daemon's log says the
/// cap is below every step rather than that the volume was capped at it.
#[tokio::test]
async fn a_cap_below_every_step_logs_the_quietest_step() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let broker = TestBroker::start();
        let config = bridged(broker.port, "commands = true\nmax_volume_db = -300.0\n");
        let (child, mut client) = daemon_on(&config, &[("SVOLDER_FAKE_PROFILE", "freya2")]).await;
        let watcher = watch_after(&broker, |state| state.get("volume").is_some()).await;
        watcher.publish(&device_topic("volume/set"), "-5").await;
        let db = until_volume(&mut client, |db| db <= -79.9).await;
        assert!(db <= -79.9, "{db}");
        let said = child.said();
        assert!(
            said.contains("is below every step; the quietest step was used"),
            "the quietest step went unlogged: {said}"
        );
        assert!(!said.contains("capped at max_volume_db"), "{said}");
    })
    .await
    .expect("test timed out");
}

/// A slider dragged to the top climbs rather than jumps: the volume reaches three quarters of its
/// range at once and the top a tenth of the range a second after, one raw step at a time.
#[tokio::test]
async fn a_slider_at_the_top_climbs_through_the_daemon() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let (_broker, child, mut client, watcher) =
            settled("commands = true\n", &[("RUST_LOG", "debug")]).await;
        // The clock starts before the publish, so a late poll under load can only lengthen
        // what is measured: the climb from three quarters takes 2.52 s at best.
        let started = tokio::time::Instant::now();
        watcher.publish(&device_topic("volume/set"), "0").await;
        until_volume(&mut client, |db| db == 0.0).await;
        let took = started.elapsed();
        assert!(
            took >= Duration::from_millis(2400),
            "the climb took {took:?}"
        );
        let writes = child.said().matches("fake -> 10 ").count();
        assert!(writes >= 30, "{writes} volume writes");
    })
    .await
    .expect("test timed out");
}

/// A control a profile puts on the passphrase function or in the firmware-update family does not
/// load, so the daemon stops at start naming the profile, the key and the function: nothing of
/// either function is ever announced to the broker or written for a command on its topic.
#[tokio::test]
async fn a_control_on_a_restricted_function_stops_the_daemon_naming_it() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        for (id, key, function) in [("[250]", "danger", "250"), ("[210, 1]", "flash", "210.1")] {
            let profile = format!(
                "schema = 1\nname = \"gungnir2-v2\"\n\
                 [[control]]\nid = {id}\nkey = \"{key}\"\nlabel = \"Mine\"\nkind = \"select\"\n"
            );
            let (mut child, _socket) =
                spawn_daemon_isolated_with_profiles(CONFIG, &[("gungnir2-v2", &profile)], &[]);
            let status = child.wait_for_exit().await;
            assert!(!status.success(), "{function}: the daemon started");
            let said = child.said();
            assert!(
                said.contains(&format!(
                    "profile gungnir2-v2, control {key}: function {function} cannot be a control"
                )),
                "{function}: {said}"
            );
        }
    })
    .await
    .expect("test timed out");
}

/// A burst of commands on one topic, as a slider dragged in Home Assistant sends, coalesces:
/// one write in flight at a time, the latest payload the one sent next, and the device ends
/// where the burst ended.
#[tokio::test]
async fn a_burst_on_one_topic_coalesces_to_the_latest() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let (_broker, child, mut client, watcher) =
            settled("commands = true\n", &[("RUST_LOG", "debug")]).await;
        let burst: Vec<String> = (0..30).map(|n| format!("-{}", 60 - n)).collect();
        for value in &burst {
            watcher.publish(&device_topic("volume/set"), value).await;
        }
        until_volume(&mut client, |db| (db + 31.0).abs() < 0.5).await;
        tokio::time::sleep(Duration::from_millis(300)).await;
        let sent = child.said().matches("fake -> 10 ").count();
        assert!(
            (1..burst.len()).contains(&sent),
            "{sent} writes for a burst of {}",
            burst.len()
        );
    })
    .await
    .expect("test timed out");
}

/// A broker that refuses every connect with the return code "not authorized", on a port of its
/// own on 127.0.0.1: what a Mosquitto that wants a login answers an anonymous client with.
async fn refusing_broker() -> u16 {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("a port");
    let port = listener.local_addr().expect("an address").port();
    tokio::spawn(async move {
        loop {
            let Ok((mut stream, _)) = listener.accept().await else {
                return;
            };
            tokio::spawn(async move {
                use tokio::io::{AsyncReadExt, AsyncWriteExt};
                let mut connect = [0u8; 512];
                let _ = stream.read(&mut connect).await;
                // CONNACK, no session, return code 5.
                let _ = stream.write_all(&[0x20, 0x02, 0x00, 0x05]).await;
                let _ = stream.shutdown().await;
            });
        }
    });
    port
}

/// A broker that refuses the login is reported as refusing it, in the problem the `version`
/// reply names, not as a bridge still connecting.
#[tokio::test]
async fn a_broker_that_refuses_the_login_is_reported_as_refusing_it() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let port = refusing_broker().await;
        let (child, mut client) = daemon_on(&bridged(port, ""), &[]).await;
        let deadline = tokio::time::Instant::now() + STEP;
        loop {
            let mqtt = bridge_stands(&mut client).await;
            if matches!(
                mqtt,
                MqttStatus::Trouble {
                    problem: MqttProblem::Refused,
                    ..
                }
            ) {
                break;
            }
            assert!(
                tokio::time::Instant::now() < deadline,
                "the bridge stayed at {mqtt:?}: {}",
                child.said()
            );
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("test timed out");
}

/// A command far too long to read, retained on a command topic, ends the connection at every
/// connect: the second time the bridge takes no more commands. The entities that take them then
/// depend on a topic that says `offline`, what is only read stays as it was, the device's state
/// is still published and `version` says why.
#[tokio::test]
async fn a_retained_command_too_long_to_read_leaves_the_controls_unavailable() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let broker = TestBroker::roomy();
        let watcher = watch(&broker).await;
        watcher
            .retain(&device_topic("mute/set"), &"x".repeat(300 * 1024))
            .await;
        let (child, mut client) = daemon_on(&bridged(broker.port, "commands = true\n"), &[]).await;
        let off = bridge_topic().replace("/availability", "/commands");
        let deadline = tokio::time::Instant::now() + STEP;
        let why = loop {
            if let MqttStatus::Connected {
                commands_off: Some(why),
                ..
            } = bridge_stands(&mut client).await
            {
                break why;
            }
            assert!(
                tokio::time::Instant::now() < deadline,
                "the bridge did not give up on commands: {}",
                child.said()
            );
            tokio::time::sleep(Duration::from_millis(20)).await;
        };
        assert!(
            why.contains("under svolder/") && why.contains("restart svolderd"),
            "{why}"
        );
        let mut later = watch(&broker).await;
        let kept = later.wait_for(&off, STEP, |s| s.retained).await;
        assert_eq!(kept.payload, "offline");
        let depends_on = |payload: &str| {
            let config: Json = serde_json::from_str(payload).expect("a config");
            config["availability"]
                .as_array()
                .expect("an availability list")
                .iter()
                .any(|a| a["topic"] == off.as_str())
        };
        let mut later = watch(&broker).await;
        let volume = later
            .wait_for(&config_topic("number", "volume"), STEP, |s| {
                !s.payload.is_empty()
            })
            .await;
        assert!(depends_on(&volume.payload), "{}", volume.payload);
        let mut later = watch(&broker).await;
        let signal = later
            .wait_for(&config_topic("sensor", "signal"), STEP, |s| {
                !s.payload.is_empty()
            })
            .await;
        assert!(!depends_on(&signal.payload), "{}", signal.payload);
        let mut later = watch(&broker).await;
        later
            .wait_for(&device_topic("state"), STEP, |s| s.retained)
            .await;
        let mut later = watch(&broker).await;
        until_says(&mut later, &device_topic("availability"), "online").await;
        assert_eq!(
            child.said().matches("not taking commands").count(),
            1,
            "{}",
            child.said()
        );
    })
    .await
    .expect("test timed out");
}

/// An `offline` a killed daemon left on the topic that says no command is taken is cleared by the
/// next one that takes commands. One that is read-only leaves it: it takes none.
#[tokio::test]
async fn an_offline_left_on_the_commands_topic_is_cleared_by_a_bridge_that_takes_them() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let off = bridge_topic().replace("/availability", "/commands");
        for (extra, cleared) in [("", false), ("commands = true\n", true)] {
            let broker = TestBroker::start();
            let mut watcher = watch(&broker).await;
            watcher.retain(&off, "offline").await;
            watcher
                .wait_for(&off, STEP, |s| s.payload == "offline")
                .await;
            let (_child, _client) = daemon_on(&bridged(broker.port, extra), &[]).await;
            watcher
                .wait_for(bridge_topic(), STEP, |s| s.payload == "online")
                .await;
            if cleared {
                watcher.wait_for(&off, STEP, |s| s.payload.is_empty()).await;
            }
            let mut later = watch(&broker).await;
            let kept: Vec<Seen> = later
                .collect(Duration::from_millis(500))
                .await
                .into_iter()
                .filter(|s| s.topic == off)
                .collect();
            assert_eq!(kept.is_empty(), cleared, "{extra:?}: {kept:#?}");
        }
    })
    .await
    .expect("test timed out");
}

/// What a case wants the bridge's state to be.
type Wanted = Box<dyn Fn(&MqttStatus) -> bool>;

/// The `version` reply says where the bridge stands: off with no section, connecting — and,
/// between attempts, how long until the next — while no broker answers, and connected,
/// read-only or taking commands.
#[tokio::test]
async fn the_version_reply_says_where_the_bridge_stands() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let broker = TestBroker::start();
        let away = broker::free_port();
        let cases: [(String, Wanted); 4] = [
            (CONFIG.to_string(), Box::new(|s| *s == MqttStatus::Off)),
            (
                bridged(away, ""),
                Box::new(move |s| {
                    matches!(s, MqttStatus::Trouble { host, port, problem: MqttProblem::Unreachable, retry_in_secs: Some(_) }
                        if host == "127.0.0.1" && *port == away)
                }),
            ),
            (
                bridged(broker.port, ""),
                Box::new(|s| {
                    matches!(
                        s,
                        MqttStatus::Connected {
                            commands: false,
                            ..
                        }
                    )
                }),
            ),
            (
                bridged(broker.port, "commands = true\n"),
                Box::new(|s| matches!(s, MqttStatus::Connected { commands: true, .. })),
            ),
        ];
        for (config, wanted) in cases {
            let (_child, mut client) = daemon_on(&config, &[]).await;
            let deadline = tokio::time::Instant::now() + STEP;
            loop {
                let mqtt = bridge_stands(&mut client).await;
                if wanted(&mqtt) {
                    break;
                }
                assert!(
                    tokio::time::Instant::now() < deadline,
                    "the bridge stayed at {mqtt:?} for {config}"
                );
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        }
    })
    .await
    .expect("test timed out");
}

/// Send `signal` to the daemon, the way a service manager or `kill` does.
fn signal(child: &ChildGuard, signal: &str) {
    let sent = std::process::Command::new("kill")
        .arg(format!("-{signal}"))
        .arg(child.pid().to_string())
        .status()
        .expect("run kill");
    assert!(sent.success(), "kill -{signal} failed: {sent:?}");
}

/// A daemon killed outright says nothing, and the broker publishes the bridge's last will:
/// `offline`, retained, on the bridge's availability topic.
#[tokio::test]
async fn a_killed_daemon_leaves_the_last_will() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let (broker, child, _client, mut watcher) = settled("", &[]).await;
        until_says(&mut watcher, bridge_topic(), "online").await;
        signal(&child, "KILL");
        until_says(&mut watcher, bridge_topic(), "offline").await;
        let mut later = Watcher::connect(broker.port, &[bridge_topic()]).await;
        let kept = later.wait_for(bridge_topic(), STEP, |s| s.retained).await;
        assert_eq!(kept.payload, "offline");
    })
    .await
    .expect("test timed out");
}

/// A stop — a `stop` request, or SIGTERM from a service manager — publishes `offline` for the
/// device and for the bridge before the daemon disconnects and exits.
#[tokio::test]
async fn a_stop_says_offline_for_every_device_and_the_bridge() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        for by_signal in [false, true] {
            let (_broker, mut child, mut client, mut watcher) = settled("", &[]).await;
            until_says(&mut watcher, &device_topic("availability"), "online").await;
            match by_signal {
                true => signal(&child, "TERM"),
                false => {
                    let answer = client.request(Request::Stop).await.expect("a stop reply");
                    assert!(matches!(answer, Response::Stopping), "got {answer:?}");
                }
            }
            watcher
                .wait_for_each(
                    &[
                        (&device_topic("availability"), "offline"),
                        (bridge_topic(), "offline"),
                    ],
                    STEP,
                )
                .await;
            let status = child.wait_for_exit().await;
            assert!(status.success(), "the daemon exited with {status:?}");
            assert!(
                child.said().contains("mqtt: disconnected from 127.0.0.1:"),
                "{}",
                child.said()
            );
        }
    })
    .await
    .expect("test timed out");
}

/// SIGHUP with a changed `[mqtt]` section restarts the bridge on the new one: read-only to
/// taking commands, the sensors give way to live controls — the old configs cleared, the new
/// ones announced — and a command then moves the device.
#[tokio::test]
async fn sighup_with_a_changed_section_restarts_the_bridge() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let (broker, child, mut client, mut watcher) = settled("", &[]).await;
        watcher
            .wait_for(&config_topic("sensor", "volume"), STEP, |s| s.retained)
            .await;

        std::fs::write(
            child.config_path(),
            bridged(broker.port, "commands = true\n"),
        )
        .expect("turn commands on");
        signal(&child, "HUP");
        watcher
            .wait_for_each(
                &[
                    (bridge_topic(), "offline"),
                    (bridge_topic(), "online"),
                    (&config_topic("sensor", "volume"), ""),
                ],
                STEP,
            )
            .await;
        // What a fresh subscription is given now: the live control, and no sensor beside it.
        let mut later = watch(&broker).await;
        let given: Vec<Seen> = later
            .collect(Duration::from_secs(1))
            .await
            .into_iter()
            .filter(|s| s.topic.ends_with("/volume/config"))
            .collect();
        assert_eq!(
            given.iter().map(|s| s.topic.as_str()).collect::<Vec<_>>(),
            [config_topic("number", "volume")],
            "{given:#?}"
        );
        later.publish(&device_topic("volume/set"), "-20").await;
        until_volume(&mut client, |db| (db + 20.0).abs() < 0.5).await;
        let mqtt = bridge_stands(&mut client).await;
        assert!(
            matches!(mqtt, MqttStatus::Connected { commands: true, .. }),
            "got {mqtt:?}"
        );
    })
    .await
    .expect("test timed out");
}

/// SIGHUP with the section as it was keeps the bridge's connection — nothing goes offline —
/// and hands it the device set the file now names.
#[tokio::test]
async fn sighup_with_the_same_section_keeps_the_connection() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let (broker, child, _client, mut watcher) = settled("", &[]).await;
        watcher.wait_for(bridge_topic(), STEP, |s| s.retained).await;

        let second = "[[device]]\nname = \"second\"\nudid = \"0908070605040302\"\n";
        let config = bridged(broker.port, "").replacen(CONFIG, &format!("{CONFIG}{second}"), 1);
        std::fs::write(child.config_path(), config).expect("add a second device");
        signal(&child, "HUP");
        // Everything heard from the hangup on, until the second device is announced and for a
        // moment after.
        let mut heard: Vec<Seen> = Vec::new();
        let deadline = tokio::time::Instant::now() + STEP;
        while !heard
            .iter()
            .any(|s| s.topic == "svolder/0908070605040302/availability")
        {
            assert!(
                tokio::time::Instant::now() < deadline,
                "the second device was never announced: {heard:#?}"
            );
            heard.extend(watcher.collect(Duration::from_millis(100)).await);
        }
        heard.extend(watcher.collect(Duration::from_millis(500)).await);
        assert!(
            !heard.iter().any(|s| s.topic == bridge_topic()),
            "the bridge reconnected: {heard:#?}"
        );
    })
    .await
    .expect("test timed out");
}

/// SIGHUP with the section taken out stops the bridge: `offline` for the device and the
/// bridge, and `version` says it is off.
#[tokio::test]
async fn sighup_without_the_section_stops_the_bridge() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let (_broker, child, mut client, mut watcher) = settled("", &[]).await;
        until_says(&mut watcher, &device_topic("availability"), "online").await;

        std::fs::write(child.config_path(), CONFIG).expect("take the section out");
        signal(&child, "HUP");
        watcher
            .wait_for_each(
                &[
                    (&device_topic("availability"), "offline"),
                    (bridge_topic(), "offline"),
                ],
                STEP,
            )
            .await;
        let deadline = tokio::time::Instant::now() + STEP;
        loop {
            let mqtt = bridge_stands(&mut client).await;
            if mqtt == MqttStatus::Off {
                break;
            }
            assert!(tokio::time::Instant::now() < deadline, "got {mqtt:?}");
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("test timed out");
}

/// A command someone published retained is never acted on: the broker hands it to the
/// bridge's command subscription on every connect, the first and each one after a drop, and
/// the device stays where it is each time. It is said once, and the broker keeps its message.
#[tokio::test]
async fn a_retained_command_is_never_acted_on() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let broker = TestBroker::start();
        let watcher = watch(&broker).await;
        watcher.retain(&device_topic("volume/set"), "-5").await;
        // The watcher's own copy coming back is the broker holding it.
        let mut own = Watcher::connect(broker.port, &[&device_topic("volume/set")]).await;
        own.wait_for(&device_topic("volume/set"), STEP, |s| s.retained)
            .await;

        let id = format!("svolder-retained-{}", std::process::id());
        let config = bridged(
            broker.port,
            &format!("commands = true\nclient_id = \"{id}\"\n"),
        );
        let (child, mut client) = daemon_on(&config, &[]).await;
        let before = reading(&mut client, "volume").await.raw;
        let settled = watch_settled(&broker).await;
        drop(settled);
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert_eq!(
            reading(&mut client, "volume").await.raw,
            before,
            "the first connect"
        );

        // Take the bridge's connection away: a client with its id replaces it on the broker,
        // and the bridge connects again after its wait.
        let kicker = Watcher::connect_with(broker.port, &["kick/#"], None, &id).await;
        drop(kicker);
        until_said(&child, "mqtt: connected to", 2).await;
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert_eq!(
            reading(&mut client, "volume").await.raw,
            before,
            "the reconnect"
        );

        let said = child.said();
        assert_eq!(
            said.matches("ignored a retained command on svolder/0102030405060708/volume/set")
                .count(),
            1,
            "{said}"
        );
        let mut later = Watcher::connect(broker.port, &[&device_topic("volume/set")]).await;
        let kept = later
            .wait_for(&device_topic("volume/set"), STEP, |s| s.retained)
            .await;
        assert_eq!(kept.payload, "-5", "the broker's message was touched");
    })
    .await
    .expect("test timed out");
}

/// A device renamed in the file is the same device to the broker: the bridge follows the actor
/// the new name has for the same unit id, so the device comes back online under its new name
/// and a change made on it then publishes.
#[tokio::test]
async fn a_device_renamed_in_the_file_goes_on_publishing() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let (broker, child, mut client, mut watcher) = settled("", &[]).await;
        until_says(&mut watcher, &device_topic("availability"), "online").await;

        let renamed = bridged(broker.port, "").replacen("name = \"fake\"", "name = \"dac\"", 1);
        std::fs::write(child.config_path(), renamed).expect("rename the device");
        signal(&child, "HUP");
        watcher
            .wait_for(&config_topic("sensor", "volume"), STEP, |s| {
                !s.payload.is_empty() && json(s)["device"]["name"] == "dac"
            })
            .await;
        let deadline = tokio::time::Instant::now() + STEP;
        loop {
            let answer = client.request(Request::Devices).await.expect("a devices reply");
            if matches!(&answer, Response::Devices { devices } if devices.iter().any(|d| d.name == "dac" && d.connected))
            {
                break;
            }
            assert!(tokio::time::Instant::now() < deadline, "got {answer:?}");
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        let mut later = Watcher::connect(broker.port, &[&device_topic("availability")]).await;
        until_says(&mut later, &device_topic("availability"), "online").await;

        let set = set(&mut client, "mute", "on").await;
        assert!(matches!(set, Response::Value(_)), "got {set:?}");
        watcher
            .wait_for(&device_topic("state"), STEP, |s| json(s)["mute"] == "ON")
            .await;
    })
    .await
    .expect("test timed out");
}

/// A reload that changes the section and takes the device out in the same edit clears the
/// device's topics as a reload that only took it out does: the bridge that stops forgets it
/// first, so no ghost of it stays in Home Assistant.
#[tokio::test]
async fn a_device_taken_out_with_the_section_changed_is_cleared() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let (broker, child, mut client, mut watcher) = settled("", &[]).await;
        watcher
            .wait_for(&config_topic("sensor", "volume"), STEP, |s| s.retained)
            .await;

        let without = format!(
            "schema = 1\n[mqtt]\nenabled = true\nhost = \"127.0.0.1\"\nport = {}\ncommands = true\n",
            broker.port
        );
        std::fs::write(child.config_path(), without).expect("take the device out");
        let reloaded = client.request(Request::Reload).await.expect("a reload");
        assert!(
            matches!(&reloaded, Response::Reloaded { devices } if devices.is_empty()),
            "got {reloaded:?}"
        );
        watcher
            .wait_for_each(
                &[
                    (&config_topic("sensor", "volume"), ""),
                    (&device_topic("state"), ""),
                    (&device_topic("availability"), ""),
                ],
                STEP,
            )
            .await;
        let kept = left(&broker, |s| s.topic.contains(UNIT)).await;
        assert!(kept.is_empty(), "left on the broker: {kept:#?}");
    })
    .await
    .expect("test timed out");
}

/// While a reload hands over from one section's bridge to the next one's, `version` says the
/// bridge is connecting, never that it is off.
#[tokio::test]
async fn a_bridge_being_restarted_is_never_reported_off() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let (broker, child, mut client, mut watcher) = settled("", &[]).await;
        watcher.wait_for(bridge_topic(), STEP, |s| s.retained).await;

        std::fs::write(
            child.config_path(),
            bridged(broker.port, "commands = true\n"),
        )
        .expect("turn commands on");
        signal(&child, "HUP");
        let deadline = tokio::time::Instant::now() + STEP;
        let mut seen = Vec::new();
        loop {
            let mqtt = bridge_stands(&mut client).await;
            if matches!(mqtt, MqttStatus::Connected { commands: true, .. }) {
                break;
            }
            seen.push(mqtt);
            assert!(tokio::time::Instant::now() < deadline, "{seen:?}");
        }
        assert!(!seen.contains(&MqttStatus::Off), "reported off: {seen:?}");
    })
    .await
    .expect("test timed out");
}

/// A device taken out of the file before this run ever saw it — switched off, say — has the
/// discovery configs an earlier run left under it cleared too, so no ghost of it stays in Home
/// Assistant.
#[tokio::test]
async fn a_device_taken_out_before_it_was_seen_leaves_no_configs() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let broker = TestBroker::start();
        // Its unit id sorts before the fake device's, so the bridge subscribes to its discovery
        // topics first.
        let away = "0000000000000001";
        let earlier = format!("homeassistant/sensor/svolder_{away}/volume/config");
        // A config left under the device that is there, which the bridge clears once it has it.
        let marker = format!("homeassistant/sensor/svolder_{UNIT}/left_over/config");
        let mut watcher = watch(&broker).await;
        watcher.retain(&earlier, "{\"name\":\"Volume\"}").await;
        watcher.retain(&marker, "{\"name\":\"Left over\"}").await;
        watcher
            .wait_for(&earlier, STEP, |s| !s.payload.is_empty())
            .await;

        // The fake transport never advertises the second unit id, so its device is configured
        // and never seen.
        let second = format!("[[device]]\nname = \"away\"\nudid = \"{away}\"\n");
        let config = bridged(broker.port, "").replacen(CONFIG, &format!("{CONFIG}{second}"), 1);
        let (child, mut client) = daemon_on(&config, &[]).await;
        watch_settled(&broker).await;
        // Nothing observable says the bridge holds the away device's leftover, so this rests on
        // two assumptions: rumqttd delivers retained messages in the order of the subscriptions,
        // and the bridge subscribes in unit order (the away unit id sorts first). Then the
        // bridge has the away device's once it has cleared the marker.
        watcher
            .wait_for_each(
                &[
                    (&format!("svolder/{away}/availability"), "offline"),
                    (&marker, ""),
                ],
                STEP,
            )
            .await;

        std::fs::write(child.config_path(), bridged(broker.port, "")).expect("take it out");
        let reloaded = client.request(Request::Reload).await.expect("a reload");
        assert!(
            matches!(&reloaded, Response::Reloaded { devices } if devices == &["fake"]),
            "got {reloaded:?}"
        );
        watcher
            .wait_for_each(
                &[
                    (&earlier, ""),
                    (&format!("svolder/{away}/availability"), ""),
                ],
                STEP,
            )
            .await;
        let kept = left(&broker, |s| s.topic.contains(away)).await;
        assert!(kept.is_empty(), "left on the broker: {kept:#?}");
    })
    .await
    .expect("test timed out");
}

/// The state once the device has reported its tone control: the preset select, the loudness
/// and every band's three parameters are in it.
fn tone_reported(state: &Json) -> bool {
    state.get("eq_preset").is_some()
        && state.get("eq_loudness").is_some()
        && (1..=5).all(|band| {
            ["gain", "frequency", "q"]
                .iter()
                .all(|param| state.get(format!("eq_band_{band}_{param}")).is_some())
        })
}

/// The next state `wanted` accepts.
async fn state_where(watcher: &mut Watcher, wanted: impl Fn(&Json) -> bool) -> Json {
    json(
        &watcher
            .wait_for(&device_topic("state"), STEP, |s| wanted(&json(s)))
            .await,
    )
}

/// A tone control's entities are announced as `select`/`number` with commands and `sensor` read
/// only, and the state carries the preset, the loudness and every band in units.
#[tokio::test]
async fn the_tone_control_is_announced_and_reported() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        for commands in [true, false] {
            let broker = TestBroker::start();
            let extra = if commands { "commands = true\n" } else { "" };
            let (_child, _client) = daemon_on(&bridged(broker.port, extra), &[]).await;
            let mut watcher = watch_after(&broker, tone_reported).await;
            let state = json(
                &watcher
                    .wait_for(&device_topic("state"), STEP, |s| tone_reported(&json(s)))
                    .await,
            );
            assert!(state["eq_preset"].is_string(), "{state}");
            assert!(state["eq_band_3_gain"].is_f64() || state["eq_band_3_gain"].is_i64());

            let (preset, number) = match commands {
                true => ("select", "number"),
                false => ("sensor", "sensor"),
            };
            let given = by_topic(&mut watcher).await;
            let at = |component: &str, key: &str| {
                json(
                    given
                        .get(&config_topic(component, key))
                        .unwrap_or_else(|| panic!("no {component} {key} in {given:#?}")),
                )
            };
            let select = at(preset, "eq_preset");
            assert_eq!(select["name"], "EQ preset");
            if commands {
                let options = select["options"].as_array().expect("options");
                assert_eq!(options.last().expect("an option"), "custom");
                assert!(options.iter().any(|o| o == "Warm"), "{options:?}");
            }
            let gain = at(number, "eq_band_2_gain");
            assert_eq!(gain["unit_of_measurement"], "dB");
            assert_eq!(gain.get("command_topic").is_some(), commands, "{gain}");
            let loudness = at(number, "eq_loudness");
            assert_eq!(loudness["name"], "Loudness strength");
        }
    })
    .await
    .expect("test timed out");
}

/// A band parameter, the loudness strength and a preset move the device through the actor, and
/// the select follows the curve: the preset recalled while it matches, `custom` once a band
/// moves off it. A `custom` command and a name no preset has are dropped, saying so.
#[tokio::test]
async fn a_tone_command_moves_the_device_and_the_select_follows() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let broker = TestBroker::start();
        let (child, _client) = daemon_on(
            &bridged(broker.port, "commands = true\n"),
            &[("RUST_LOG", "debug")],
        )
        .await;
        let mut watcher = watch_after(&broker, tone_reported).await;
        watcher
            .publish(&device_topic("eq_loudness/set"), "42")
            .await;
        state_where(&mut watcher, |s| s["eq_loudness"] == 42).await;

        watcher
            .publish(&device_topic("eq_preset/set"), " warm ")
            .await;
        state_where(&mut watcher, |s| s["eq_preset"] == "Warm").await;

        watcher
            .publish(&device_topic("eq_band_2_gain/set"), "-3.5")
            .await;
        let moved = state_where(&mut watcher, |s| {
            s["eq_band_2_gain"]
                .as_f64()
                .is_some_and(|g| (g + 3.5).abs() < 0.3)
        })
        .await;
        assert_eq!(moved["eq_preset"], "custom", "{moved}");

        watcher
            .publish(&device_topic("eq_band_2_frequency/set"), "250")
            .await;
        state_where(&mut watcher, |s| {
            s["eq_band_2_frequency"]
                .as_f64()
                .is_some_and(|f| (f - 250.0).abs() < 5.0)
        })
        .await;
        watcher.publish(&device_topic("eq_band_2_q/set"), "2").await;
        state_where(&mut watcher, |s| {
            s["eq_band_2_q"]
                .as_f64()
                .is_some_and(|q| (q - 2.0).abs() < 0.1)
        })
        .await;

        // A band changed while the tone control is in flat switches it to EQ.
        watcher.publish(&device_topic("eq_mode/set"), "flat").await;
        state_where(&mut watcher, |s| s["eq_mode"] == "flat").await;
        watcher
            .publish(&device_topic("eq_band_2_gain/set"), "-1")
            .await;
        state_where(&mut watcher, |s| s["eq_mode"] == "eq").await;

        for (topic, payload) in [
            ("eq_preset/set", "custom"),
            ("eq_preset/set", "No such preset"),
            ("eq_band_2_gain/set", "loud"),
            ("eq_loudness/set", "128"),
            ("eq_band_6_gain/set", "1"),
        ] {
            watcher.publish(&device_topic(topic), payload).await;
        }
        until_said(&child, "dropped", 5).await;
        let said = child.said();
        assert!(
            said.contains("\"custom\" is not one of the presets"),
            "{said}"
        );
        assert!(said.contains("\"No such preset\" is not one of"), "{said}");
    })
    .await
    .expect("test timed out");
}

/// A preset the configuration gains is offered after a reload, and one it loses is not: the
/// discovery config is announced again with the new options.
#[tokio::test]
async fn a_reload_republishes_the_preset_options() {
    use svolder_ipc::Config;
    use svolder_profiles::EqMode;
    use svolder_profiles::tone::preset::{Preset, PresetBand};

    tokio::time::timeout(TEST_TIMEOUT, async {
        let broker = TestBroker::start();
        let (child, _client) = daemon_on(&bridged(broker.port, "commands = true\n"), &[]).await;
        let mut watcher = watch_after(&broker, tone_reported).await;
        let topic = config_topic("select", "eq_preset");
        let options = |seen: &Seen| -> Vec<String> {
            json(seen)["options"]
                .as_array()
                .expect("options")
                .iter()
                .map(|o| o.as_str().expect("a name").to_string())
                .collect()
        };
        // The config may still be on its way when the watcher subscribes: it then arrives live,
        // and a live copy is not marked retained.
        let first = watcher.wait_for(&topic, STEP, |_| true).await;
        assert!(!options(&first).contains(&"Evening".to_string()));

        let preset = Preset {
            name: "Evening".into(),
            source: None,
            bands: 5,
            mode: EqMode::Eq,
            loudness: 0,
            band: vec![
                PresetBand {
                    f: 1000.0,
                    g: 1.0,
                    q: 1.0
                };
                5
            ],
        };
        let path = child.config_path();
        Config::add_preset(&path, &preset).expect("a preset is written");
        signal(&child, "HUP");
        let added = watcher
            .wait_for(&topic, STEP, |s| {
                options(s).contains(&"Evening".to_string())
            })
            .await;
        let names = options(&added);
        assert_eq!(names.last().map(String::as_str), Some("custom"));
        assert_eq!(names[names.len() - 2], "Evening");

        watcher
            .publish(&device_topic("eq_preset/set"), "evening")
            .await;
        watcher
            .wait_for(&device_topic("state"), STEP, |s| {
                json(s)["eq_preset"] == "Evening"
            })
            .await;

        Config::remove_preset(&path, "Evening").expect("the preset is removed");
        signal(&child, "HUP");
        watcher
            .wait_for(&topic, STEP, |s| {
                !options(s).contains(&"Evening".to_string())
            })
            .await;
        watcher
            .wait_for(&device_topic("state"), STEP, |s| {
                json(s)["eq_preset"] != "Evening"
            })
            .await;
    })
    .await
    .expect("test timed out");
}

/// A burst of slider moves on one band's gain is one write in flight and the latest value after
/// it, as a burst on the volume is.
#[tokio::test]
async fn a_burst_on_one_band_coalesces_to_the_latest() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let broker = TestBroker::start();
        let (child, _client) = daemon_on(
            &bridged(broker.port, "commands = true\n"),
            &[("RUST_LOG", "debug")],
        )
        .await;
        let mut watcher = watch_after(&broker, tone_reported).await;
        let burst: Vec<String> = (0..30)
            .map(|n| format!("{}", n as f64 / 3.0 - 10.0))
            .collect();
        for value in &burst {
            watcher
                .publish(&device_topic("eq_band_4_gain/set"), value)
                .await;
        }
        let last: f64 = burst.last().expect("a value").parse().expect("a number");
        watcher
            .wait_for(&device_topic("state"), STEP, |s| {
                json(s)["eq_band_4_gain"]
                    .as_f64()
                    .is_some_and(|g| (g - last).abs() < 0.3)
            })
            .await;
        tokio::time::sleep(Duration::from_millis(300)).await;
        let registry = svolder_profiles::Registry::builtin().expect("the built-in profiles");
        let eq = registry
            .get("gungnir2-v2")
            .and_then(|p| p.eq.clone())
            .expect("a tone control");
        let gain = eq
            .band_id(3, svolder_profiles::EqParam::Gain)
            .expect("band 4");
        let sent = child.said().matches(&format!("fake -> {gain} ")).count();
        assert!(
            (1..burst.len()).contains(&sent),
            "{sent} writes for {} values",
            burst.len()
        );
    })
    .await
    .expect("test timed out");
}

/// A Loki Max's preset select is announced with its slots, built-in settings and `custom`; a
/// pick of a built-in setting moves the bands and the select follows it; a pick of a slot the
/// device never saved recalls what the fake holds there, flat, and the select follows that; a
/// pick of `custom`, a save or a slot the device does not have, and a command on the topic of
/// `recall` or `save`, is dropped, saying so, and no recall or save frame reaches the device: the
/// bands stay where they were and slot 1 is still the one never saved.
#[tokio::test]
async fn a_loki_max_preset_select_over_the_broker_recalls_and_applies() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let broker = TestBroker::start();
        let (child, mut client) = daemon_on(
            &bridged(broker.port, "commands = true\n"),
            &[("SVOLDER_FAKE_PROFILE", "lokimax")],
        )
        .await;
        let mut watcher = watch_after(&broker, |s| s["eq_preset"] == "Flat").await;
        let select = json(
            &watcher
                .wait_for(&config_topic("select", "eq_preset"), STEP, |_| true)
                .await,
        );
        assert_eq!(select["name"], "Preset");
        let options: Vec<&str> = select["options"]
            .as_array()
            .expect("options")
            .iter()
            .map(|o| o.as_str().expect("a name"))
            .collect();
        assert_eq!(options[..4], ["Preset 1", "Preset 2", "Preset 3", "Flat"]);
        assert_eq!(options.last(), Some(&"custom"));

        watcher
            .publish(&device_topic("eq_preset/set"), "Bass Boost")
            .await;
        let boosted = state_where(&mut watcher, |s| s["eq_preset"] == "Bass Boost").await;
        assert!(
            boosted["band1"].as_f64().is_some_and(|g| g > 10.0),
            "{boosted}"
        );

        watcher
            .publish(&device_topic("eq_preset/set"), "Preset 2")
            .await;
        state_where(&mut watcher, |s| s["eq_preset"] == "Flat").await;
        watcher
            .publish(&device_topic("eq_preset/set"), "Bass Boost")
            .await;
        state_where(&mut watcher, |s| s["eq_preset"] == "Bass Boost").await;

        for payload in ["custom", "Preset 4", "save", "Save Preset 1"] {
            watcher
                .publish(&device_topic("eq_preset/set"), payload)
                .await;
        }
        watcher.publish(&device_topic("save/set"), "1").await;
        watcher.publish(&device_topic("recall/set"), "1").await;
        until_said(&child, "dropped", 6).await;
        // A recall frame would have set the bands from a slot never saved, which is flat.
        assert_eq!(reading(&mut client, "band1").await.raw, 28);
        // A save frame would have written these bands into slot 1; a recall over the socket
        // brings back flat, which is what an untouched slot holds.
        let recalled = set(&mut client, "recall", "1").await;
        assert!(matches!(recalled, Response::Ack), "{recalled:?}");
        state_where(&mut watcher, |s| s["eq_preset"] == "Flat").await;
        assert_eq!(reading(&mut client, "band1").await.raw, 15);
    })
    .await
    .expect("test timed out");
}

/// The environment that gives the daemon the fake computer, which touches no audio.
const FAKE_COMPUTER: [(&str, &str); 2] = [
    ("SVOLDER_HOST", "fake"),
    ("SVOLDER_SYSTEMCTL", "/bin/false"),
];

/// The host name the daemon reads for its computer's Home Assistant device, as it reads it.
fn host_name() -> &'static str {
    static NAME: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    NAME.get_or_init(|| {
        let read = std::fs::read_to_string("/proc/sys/kernel/hostname").unwrap_or_default();
        match read.trim() {
            "" => "localhost".to_string(),
            name => name.to_string(),
        }
    })
}

/// The id-safe form of [`host_name`] every topic and id of the computer carries.
fn host_id() -> &'static str {
    static ID: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    ID.get_or_init(|| svolder_mqtt::topics::host_id(host_name()))
}

/// `svolder/bridge/<host>/availability`, this computer's bridge availability and last will.
fn bridge_topic() -> &'static str {
    static TOPIC: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    TOPIC.get_or_init(|| format!("svolder/bridge/{}/availability", host_id()))
}

fn computer_topic(leaf: &str) -> String {
    format!("svolder/computer_{}/{leaf}", host_id())
}

/// What the computer's EQ is on the socket: whether it is on, and its preset.
async fn computer_eq(client: &mut Client) -> (bool, Option<String>) {
    let Response::Host(view) = client.request(Request::Host).await.expect("an answer") else {
        panic!("not a host answer");
    };
    let eq = view.eq.expect("the fake computer has an EQ");
    (eq.on, eq.preset)
}

/// Recall the preset Warm on the computer, over the socket.
async fn recall_warm(client: &mut Client) -> Response {
    let op = svolder_ipc::HostEqOp::Preset {
        name: "Warm".into(),
        device: None,
        confirm: true,
    };
    let recalled = client.request(Request::HostEq { op }).await;
    recalled.expect("an answer")
}

/// Send `body` as the computer's `command` until `topic` carries `want`, ten times at most: one sent
/// before the bridge's subscription is in place is lost.
async fn send_until(
    watcher: &mut Watcher,
    command: &str,
    body: &str,
    topic: &str,
    want: &str,
) -> bool {
    for _ in 0..10 {
        watcher.publish(&computer_topic(command), body).await;
        let got = watcher.collect(Duration::from_millis(700)).await;
        if got.iter().any(|s| s.topic == topic && s.payload == want) {
            return true;
        }
    }
    false
}

/// The computer's EQ is one switch and one preset sensor, and the switch turns it on with the
/// points the daemon keeps and off again, which keeps them.
#[tokio::test]
async fn the_computer_switch_follows_the_eq_and_turns_it_on_and_off() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let broker = TestBroker::start();
        let (_child, mut client) =
            daemon_on(&bridged(broker.port, "commands = true\n"), &FAKE_COMPUTER).await;
        let mut first = watch(&broker).await;
        first
            .wait_for_each(
                &[
                    (&computer_topic("availability"), "online"),
                    (&computer_topic("computer_eq/state"), "OFF"),
                ],
                STEP,
            )
            .await;
        let mut watcher = watch(&broker).await;
        let all = watcher.collect(Duration::from_secs(1)).await;
        let config = |component: &str, key: &str| {
            let topic = computer_config(component, key);
            let seen = all.iter().find(|s| s.topic == topic);
            json(seen.unwrap_or_else(|| panic!("no config on {topic}")))
        };
        let switch = config("switch", "computer_eq");
        assert_eq!(switch["command_topic"], computer_topic("computer_eq/set"));
        assert_eq!(switch["device"]["name"], host_name());
        assert_eq!(
            switch["device"]["identifiers"][0],
            format!("svolder_computer_{}", host_id())
        );
        config("sensor", "computer_eq_preset");

        // A recall on the computer turns it on and names the preset.
        assert_eq!(recall_warm(&mut client).await, Response::Ack);
        until_says(&mut watcher, &computer_topic("computer_eq/state"), "ON").await;
        until_says(
            &mut watcher,
            &computer_topic("computer_eq_preset/state"),
            "Warm",
        )
        .await;

        watcher
            .publish(&computer_topic("computer_eq/set"), "OFF")
            .await;
        until_says(&mut watcher, &computer_topic("computer_eq/state"), "OFF").await;
        assert!(!computer_eq(&mut client).await.0);
        // The preset leaves the sensor: its retained message is taken off the broker.
        until_says(
            &mut watcher,
            &computer_topic("computer_eq_preset/state"),
            "",
        )
        .await;

        watcher
            .publish(&computer_topic("computer_eq/set"), "ON")
            .await;
        until_says(&mut watcher, &computer_topic("computer_eq/state"), "ON").await;
        until_says(
            &mut watcher,
            &computer_topic("computer_eq_preset/state"),
            "Warm",
        )
        .await;
        assert_eq!(
            computer_eq(&mut client).await,
            (true, Some("Warm".to_string()))
        );
    })
    .await
    .expect("test timed out");
}

/// The crossfeed's two state topics carry the switch word and the preset option, each on its own
/// topic, through a command on the select, a command on the switch and a change made over the
/// socket (as a reset to OFF reaches the view).
#[tokio::test]
async fn the_crossfeed_states_reach_their_own_topics_over_the_broker() {
    use svolder_ipc::HostEqOp;
    tokio::time::timeout(TEST_TIMEOUT, async {
        let broker = TestBroker::start();
        let (_child, mut client) =
            daemon_on(&bridged(broker.port, "commands = true\n"), &FAKE_COMPUTER).await;
        let switch_state = computer_topic("computer_crossfeed/state");
        let preset_state = computer_topic("computer_crossfeed_preset/state");
        let mut first = watch(&broker).await;
        first
            .wait_for_each(
                &[
                    (&switch_state, "OFF"),
                    (&preset_state, "Bauer · bs2b default"),
                ],
                STEP,
            )
            .await;
        let mut watcher = watch(&broker).await;

        for (command, body, topic, want) in [
            (
                "computer_crossfeed_preset/set",
                "Linkwitz",
                &preset_state,
                "Linkwitz",
            ),
            ("computer_crossfeed/set", "ON", &switch_state, "ON"),
        ] {
            let seen = send_until(&mut watcher, command, body, topic, want).await;
            assert!(seen, "{want} never reached {topic}");
        }

        let off = Request::HostEq {
            op: HostEqOp::Crossfeed {
                on: Some(false),
                model: None,
                preset: None,
                amount_pct: None,
                crossover_hz: None,
                delay_ms: None,
                done: true,
            },
        };
        assert_eq!(client.request(off).await.expect("an answer"), Response::Ack);
        until_says(&mut watcher, &switch_state, "OFF").await;
        // The preset stays: the settings it plays when turned on again.
        let held = watcher.collect(Duration::from_millis(500)).await;
        assert!(
            held.iter()
                .filter(|s| s.topic == preset_state)
                .all(|s| s.payload == "Linkwitz"),
            "{held:#?}"
        );
    })
    .await
    .expect("test timed out");
}

/// The loudness's two state topics follow a command on each, and the controller's snap (37 to 35)
/// shows in the strength state and in the daemon's view. The fake computer keeps its state in
/// memory, so the state file is not seen here.
#[tokio::test]
async fn the_loudness_commands_reach_the_controller_over_the_broker() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let broker = TestBroker::start();
        let config = bridged(broker.port, "commands = true\n");
        let (_child, mut client) = daemon_on(&config, &FAKE_COMPUTER).await;
        let switch_state = computer_topic("computer_loudness/state");
        let strength_state = computer_topic("computer_loudness_strength/state");
        let mut first = watch(&broker).await;
        first.wait_for_each(&[(&switch_state, "OFF")], STEP).await;
        let mut watcher = watch(&broker).await;

        for (command, body, topic, want) in [
            ("computer_loudness/set", "ON", &switch_state, "ON"),
            (
                "computer_loudness_strength/set",
                "37",
                &strength_state,
                "35",
            ),
        ] {
            let seen = send_until(&mut watcher, command, body, topic, want).await;
            assert!(seen, "{want} never reached {topic}");
        }

        let Response::Host(view) = client.request(Request::Host).await.expect("an answer") else {
            panic!("not a host answer");
        };
        let loudness = view
            .eq
            .and_then(|eq| eq.loudness)
            .expect("the fake computer serves loudness");
        assert!(loudness.on);
        assert_eq!(loudness.strength_pct, 35.0);
    })
    .await
    .expect("test timed out");
}

fn computer_config(component: &str, key: &str) -> String {
    format!(
        "homeassistant/{component}/svolder_computer_{}/{key}/config",
        host_id()
    )
}

/// ON with no points kept, the state a fresh daemon starts in, leaves the EQ off and says why.
#[tokio::test]
async fn on_with_nothing_kept_stays_off_over_the_broker() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let broker = TestBroker::start();
        let (child, mut client) =
            daemon_on(&bridged(broker.port, "commands = true\n"), &FAKE_COMPUTER).await;
        let mut watcher = watch(&broker).await;
        until_says(&mut watcher, &computer_topic("computer_eq/state"), "OFF").await;
        watcher
            .publish(&computer_topic("computer_eq/set"), "ON")
            .await;
        until_said(&child, "ON left the EQ off", 1).await;
        assert!(!computer_eq(&mut client).await.0);
    })
    .await
    .expect("test timed out");
}

/// Read-only, the switch is a binary sensor and a command on its topic moves nothing.
#[tokio::test]
async fn read_only_the_computer_switch_is_a_binary_sensor() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let broker = TestBroker::start();
        let (_child, mut client) = daemon_on(&bridged(broker.port, ""), &FAKE_COMPUTER).await;
        let mut watcher = watch(&broker).await;
        let all = watcher.collect(Duration::from_secs(2)).await;
        let topic = computer_config("binary_sensor", "computer_eq");
        let sensor = all
            .iter()
            .find(|s| s.topic == topic)
            .unwrap_or_else(|| panic!("no config on {topic}"));
        assert!(json(sensor).get("command_topic").is_none());
        watcher
            .publish(&computer_topic("computer_eq/set"), "ON")
            .await;
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert!(!computer_eq(&mut client).await.0);
    })
    .await
    .expect("test timed out");
}

/// A command someone published retained for the computer is never acted on, on the first
/// connect or after.
#[tokio::test]
async fn a_retained_computer_command_is_never_acted_on() {
    use svolder_ipc::HostEqOp;
    tokio::time::timeout(TEST_TIMEOUT, async {
        let broker = TestBroker::start();
        let watcher = watch(&broker).await;
        watcher
            .retain(&computer_topic("computer_eq/set"), "ON")
            .await;
        let mut own = Watcher::connect(broker.port, &[&computer_topic("computer_eq/set")]).await;
        own.wait_for(&computer_topic("computer_eq/set"), STEP, |s| s.retained)
            .await;
        let (child, mut client) =
            daemon_on(&bridged(broker.port, "commands = true\n"), &FAKE_COMPUTER).await;
        // Kept points make an ON that would be acted on, were it not retained.
        assert_eq!(recall_warm(&mut client).await, Response::Ack);
        assert_eq!(
            client
                .request(Request::HostEq {
                    op: HostEqOp::Mode { on: false }
                })
                .await
                .expect("an answer"),
            Response::Ack
        );
        let mut seen = watch(&broker).await;
        until_says(&mut seen, &computer_topic("computer_eq/state"), "OFF").await;
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert!(!computer_eq(&mut client).await.0);
        let said = child.said();
        assert_eq!(
            said.matches(&format!(
                "ignored a retained command on {}",
                computer_topic("computer_eq/set")
            ))
            .count(),
            1,
            "{said}"
        );
    })
    .await
    .expect("test timed out");
}

/// A start with the computer not served takes down what an earlier run left retained, so Home
/// Assistant shows no ghost entities.
#[tokio::test]
async fn a_start_with_host_off_clears_the_computers_retained_entities() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let broker = TestBroker::start();
        let mut watcher = watch(&broker).await;
        let stale = [
            computer_config("switch", "computer_eq"),
            computer_config("sensor", "computer_eq_preset"),
            computer_topic("availability"),
            computer_topic("computer_eq/state"),
            computer_topic("computer_eq_preset/state"),
            computer_topic("computer_level_chain/state"),
            computer_topic("computer_level_chain/attributes"),
        ];
        for topic in &stale {
            watcher.retain(topic, "ghost").await;
        }
        let (_child, _client) = daemon_on(&bridged(broker.port, "commands = true\n"), &[]).await;
        let wanted: Vec<(&str, &str)> = stale.iter().map(|t| (t.as_str(), "")).collect();
        watcher.wait_for_each(&wanted, STEP).await;
    })
    .await
    .expect("test timed out");
}

/// The scenes' select and text are announced on the computer's device with no host EQ at all (the
/// default host here is off), the state follows the scene that is on, a typed name saves the
/// current settings and a taken name is refused in the daemon's words in `saved`, and choosing a
/// scene recalls it and leaves its answer in `outcome`.
#[tokio::test]
async fn the_scene_pair_works_with_no_host_eq() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let broker = TestBroker::start();
        let (_child, _client) = daemon_on(&bridged(broker.port, "commands = true\n"), &[]).await;
        let select = computer_config("select", "scene");
        let seen = watch(&broker).await.wait_for(&select, STEP, |_| true).await;
        let config = json(&seen);
        assert_eq!(config["options"], serde_json::json!(["custom"]));
        assert_eq!(config["command_topic"], computer_topic("scene/set"));
        assert_eq!(
            config["device"]["identifiers"][0],
            format!("svolder_computer_{}", host_id())
        );
        let text = watch(&broker)
            .await
            .wait_for(&computer_config("text", "scene_save"), STEP, |_| true)
            .await;
        assert_eq!(
            json(&text)["command_topic"],
            computer_topic("scene_save/set")
        );
        watch(&broker)
            .await
            .wait_for(&computer_topic("scene/state"), STEP, |s| {
                s.payload == "custom"
            })
            .await;

        let watcher = watch(&broker).await;
        watcher
            .publish(&computer_topic("scene_save/set"), "Late night")
            .await;
        let attributes = |seen: &Seen| json(seen);
        watch(&broker)
            .await
            .wait_for(&computer_topic("scene/attributes"), STEP, |s| {
                let a = attributes(s);
                a["saved"]["name"] == "Late night"
                    && a["saved"].get("error").is_none()
                    && a["scenes"][0]["name"] == "Late night"
            })
            .await;
        watch(&broker)
            .await
            .wait_for(&select, STEP, |s| {
                json(s)["options"] == serde_json::json!(["Late night", "custom"])
            })
            .await;
        watch(&broker)
            .await
            .wait_for(&computer_topic("scene/state"), STEP, |s| {
                s.payload == "Late night"
            })
            .await;

        watcher
            .publish(&computer_topic("scene_save/set"), "late night")
            .await;
        let refused = watch(&broker)
            .await
            .wait_for(&computer_topic("scene/attributes"), STEP, |s| {
                attributes(s)["saved"]["error"].is_string()
            })
            .await;
        let saved = &attributes(&refused)["saved"];
        assert_eq!(saved["name"], "late night");
        assert!(!saved["error"].as_str().unwrap().is_empty(), "{saved}");

        watcher
            .publish(&computer_topic("scene/set"), "late night")
            .await;
        let recalled = watch(&broker)
            .await
            .wait_for(&computer_topic("scene/attributes"), STEP, |s| {
                attributes(s).get("outcome").is_some()
            })
            .await;
        let a = attributes(&recalled);
        assert_eq!(a["outcome"]["name"], "Late night");
        assert!(
            a["outcome"]["parts"]
                .as_array()
                .is_some_and(|p| !p.is_empty()),
            "{a}"
        );
        assert_eq!(a["recalled"], "Late night");
    })
    .await
    .expect("test timed out");
}

/// With the fake computer the recall's answer names the computer's part too.
#[tokio::test]
async fn a_recall_through_the_select_names_the_computers_part() {
    use svolder_ipc::socket::protocol::SceneOp;
    tokio::time::timeout(TEST_TIMEOUT, async {
        let broker = TestBroker::start();
        let (_child, mut client) =
            daemon_on(&bridged(broker.port, "commands = true\n"), &FAKE_COMPUTER).await;
        let saved = client
            .request(Request::Scene {
                op: SceneOp::Save {
                    name: "Desk".into(),
                    force: false,
                },
            })
            .await
            .expect("an answer");
        assert!(matches!(saved, Response::Scene { .. }), "{saved:?}");
        // Any retained topic from the bridge proves its subscriptions are answered.
        let mut watcher = watch(&broker).await;
        watcher
            .wait_for(&computer_config("select", "scene"), STEP, |_| true)
            .await;
        watcher.publish(&computer_topic("scene/set"), "Desk").await;
        let seen = watch(&broker)
            .await
            .wait_for(&computer_topic("scene/attributes"), STEP, |s| {
                json(s).get("outcome").is_some()
            })
            .await;
        let parts = json(&seen)["outcome"]["parts"].clone();
        let who: Vec<&str> = parts
            .as_array()
            .unwrap()
            .iter()
            .map(|p| p["who"].as_str().unwrap())
            .collect();
        assert!(who.contains(&"computer"), "{parts}");
    })
    .await
    .expect("test timed out");
}

/// The settle logic does not depend on the order the bridge publishes in: the bridge announces
/// its configs sorted by topic, so the link's (`binary_sensor`) comes before the volume's
/// (`sensor`), and a state may complete before either. A watcher that took the link config as
/// the last message would subscribe again while the rest were still arriving, and be given them
/// live, not retained.
#[test]
fn the_settle_waits_for_every_config_whatever_the_order() {
    let mut settle = Settle::new();
    let all_keys: serde_json::Map<String, Json> = settle
        .keys
        .iter()
        .map(|key| (key.clone(), Json::from(0)))
        .collect();
    let state = Json::Object(all_keys).to_string();
    let configs = settle.configs[0].clone();
    let link = config_topic("binary_sensor", "link");
    assert!(configs.contains(&link));
    assert!(
        configs.len() > 2,
        "the device has more configs than its link"
    );

    // The bad order: state, firmware, availability, then the link config, with the rest of the
    // configs still to come.
    settle.note(&device_topic("state"), &state);
    settle.note(&device_topic("dsp_firmware/state"), "1");
    settle.note(&device_topic("availability"), "online");
    settle.note(bridge_topic(), "online");
    settle.note(&link, "{}");
    assert!(!settle.done(), "the link config alone is not the whole set");
    let (last, rest) = configs
        .iter()
        .filter(|topic| **topic != link)
        .collect::<Vec<_>>()
        .split_last()
        .map(|(last, rest)| {
            (
                last.to_string(),
                rest.iter().map(|t| t.to_string()).collect::<Vec<_>>(),
            )
        })
        .expect("more than one config");
    for topic in &rest {
        settle.note(topic, "{}");
    }
    assert!(!settle.done(), "one config is still to come");
    settle.note(&last, "");
    assert!(!settle.done(), "a cleared config is not a published one");
    settle.note(&last, "{}");
    assert!(settle.done());

    // The other order: the configs first, the state last.
    let mut settle = Settle::new();
    for topic in &configs {
        settle.note(topic, "{}");
    }
    settle.note(&device_topic("availability"), "online");
    settle.note(bridge_topic(), "online");
    settle.note(&device_topic("dsp_firmware/state"), "1");
    assert!(!settle.done(), "the state has not arrived");
    settle.note(&device_topic("state"), "{}");
    assert!(!settle.done(), "a partial state is not the whole");
    settle.note(&device_topic("state"), &state);
    assert!(settle.done());
}
