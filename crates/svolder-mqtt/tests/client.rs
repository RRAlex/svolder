// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The broker client against a real broker, `rumqttd` in this process on 127.0.0.1: what a
//! connect puts on the broker, what a lost connection leaves there, what a reconnect puts
//! back, and how long the client waits between attempts.

#[path = "support/broker.rs"]
mod broker;

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use svolder_mqtt::{Client, ClientEvent, Link, Settings};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, watch};

use broker::{TestBroker, Watcher, free_port};

/// How long one step of a case may wait before it is a failure rather than slow.
const STEP: Duration = Duration::from_secs(10);

/// The bridge's availability topic in these cases.
const AVAILABILITY: &str = "svolder/bridge/availability";

/// Settings for a client of the broker on 127.0.0.1:`port`.
fn settings(port: u16) -> Settings {
    static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let n = NEXT.fetch_add(1, Ordering::Relaxed);
    Settings {
        host: "127.0.0.1".to_string(),
        port,
        client_id: format!("svolder-client-test-{}-{n}", std::process::id()),
        username: None,
        password: None,
        availability: AVAILABILITY.to_string(),
    }
}

/// Wait until the client's link is `wanted`.
async fn until_link(client: &Client, wanted: impl Fn(Link) -> bool) -> Link {
    let deadline = tokio::time::Instant::now() + STEP;
    loop {
        let link = client.link();
        if wanted(link) {
            return link;
        }
        assert!(
            tokio::time::Instant::now() < deadline,
            "the link never became what was wanted; it is {link:?}"
        );
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
}

/// A parent config (the computer's device) is put back before every other discovery config on a
/// connect, whatever the topics sort as, so Home Assistant has it when it registers the rest.
#[tokio::test]
async fn a_parent_config_is_put_back_before_the_other_discovery_configs() {
    let broker = TestBroker::start();
    let mut watcher = Watcher::connect(broker.port, &["homeassistant/#"]).await;
    let (client, _events) = Client::start(settings(broker.port));
    // Asked for before the connect, the device's first and its sorting first.
    client.announce("homeassistant/binary_sensor/svolder_0102/link/config", "{}");
    client.announce_parent("homeassistant/switch/svolder_computer_desk/eq/config", "{}");
    let seen = watcher.collect(Duration::from_secs(2)).await;
    let topics: Vec<&str> = seen.iter().map(|s| s.topic.as_str()).collect();
    assert_eq!(
        topics,
        [
            "homeassistant/switch/svolder_computer_desk/eq/config",
            "homeassistant/binary_sensor/svolder_0102/link/config"
        ]
    );
}

/// The next event the client reports that `wanted` accepts.
async fn next_event(
    events: &mut mpsc::UnboundedReceiver<ClientEvent>,
    wanted: impl Fn(&ClientEvent) -> bool,
) -> ClientEvent {
    let deadline = tokio::time::Instant::now() + STEP;
    loop {
        match tokio::time::timeout_at(deadline, events.recv()).await {
            Ok(Some(event)) if wanted(&event) => return event,
            Ok(Some(_)) => {}
            Ok(None) => panic!("the client's events ended"),
            Err(_) => panic!("no wanted event within {STEP:?}"),
        }
    }
}

/// A connect puts `online` on the bridge's topic, then every retained topic the client was
/// handed before there was a connection, and subscribes: a command published afterwards
/// arrives as a message.
#[tokio::test]
async fn a_connect_publishes_online_and_every_retained_topic_and_subscribes() {
    let broker = TestBroker::start();
    let (client, mut events) = Client::start(settings(broker.port));
    client.announce(
        "homeassistant/sensor/svolder_U/volume/config",
        "{\"name\":\"Volume\"}",
    );
    client.retain("svolder/U/state", "{\"volume\":-20.0}");
    client.retain("svolder/U/availability", "online");
    client.subscribe("svolder/U/+/set");
    next_event(&mut events, |e| *e == ClientEvent::Connected).await;
    assert_eq!(client.link(), Link::Connected);

    // A watcher that subscribes afterwards is given each one as the broker's retained copy.
    let mut watcher = Watcher::connect(broker.port, &["svolder/#", "homeassistant/#"]).await;
    let given = watcher
        .wait_for_each(
            &[
                (AVAILABILITY, "online"),
                (
                    "homeassistant/sensor/svolder_U/volume/config",
                    "{\"name\":\"Volume\"}",
                ),
                ("svolder/U/state", "{\"volume\":-20.0}"),
                ("svolder/U/availability", "online"),
            ],
            STEP,
        )
        .await;
    assert!(given.iter().all(|s| s.retained), "{given:#?}");

    watcher.publish("svolder/U/volume/set", "-30").await;
    let arrived = next_event(&mut events, |e| matches!(e, ClientEvent::Message { .. })).await;
    assert_eq!(
        arrived,
        ClientEvent::Message {
            topic: "svolder/U/volume/set".to_string(),
            payload: b"-30".to_vec(),
            retained: false,
        }
    );

    // A retained message is handed over as one, so its owner can tell it from a fresh one.
    watcher.retain("svolder/U/mute/set", "ON").await;
    let retained = next_event(
        &mut events,
        |e| matches!(e, ClientEvent::Message { topic, .. } if topic == "svolder/U/mute/set"),
    )
    .await;
    assert!(
        matches!(
            retained,
            ClientEvent::Message {
                retained: false,
                ..
            }
        ),
        "a publish that is live when it arrives is not the retained copy: {retained:?}"
    );
    let (again, mut again_events) = Client::start(settings(broker.port));
    again.subscribe("svolder/U/+/set");
    let copy = next_event(&mut again_events, |e| {
        matches!(e, ClientEvent::Message { .. })
    })
    .await;
    assert_eq!(
        copy,
        ClientEvent::Message {
            topic: "svolder/U/mute/set".to_string(),
            payload: b"ON".to_vec(),
            retained: true,
        }
    );
    again.stop(STEP).await;
    client.stop(STEP).await;
}

/// A message that is not retained goes out while connected and nowhere at all otherwise; a
/// cleared topic leaves the broker.
#[tokio::test]
async fn a_publish_is_not_retained_and_a_clear_empties_the_topic() {
    let broker = TestBroker::start();
    let (client, mut events) = Client::start(settings(broker.port));
    client.retain("svolder/U/state", "{\"volume\":-20.0}");
    next_event(&mut events, |e| *e == ClientEvent::Connected).await;
    let mut watcher = Watcher::connect(broker.port, &["svolder/U/#"]).await;
    watcher
        .wait_for("svolder/U/state", STEP, |s| s.retained)
        .await;

    client.publish("svolder/U/meters", "{\"meter_1\":-12.0}");
    let meters = watcher.wait_for("svolder/U/meters", STEP, |_| true).await;
    assert_eq!(meters.payload, "{\"meter_1\":-12.0}");
    client.clear("svolder/U/state");
    watcher
        .wait_for("svolder/U/state", STEP, |s| s.payload.is_empty())
        .await;

    // A fresh subscription is given nothing: the meters were never retained, and the state
    // has been cleared.
    let mut later = Watcher::connect(broker.port, &["svolder/U/#"]).await;
    let given = later.collect(Duration::from_millis(500)).await;
    assert!(
        given.is_empty(),
        "a fresh subscription was given {given:#?}"
    );
    client.stop(STEP).await;
}

/// A connection that drops without a goodbye leaves the last will, `offline` retained, on the
/// bridge's topic; the reconnect after the wait puts `online` and every retained topic back,
/// including one the broker had lost meanwhile.
#[tokio::test]
async fn a_lost_connection_leaves_the_will_and_a_reconnect_puts_everything_back() {
    let broker = TestBroker::start();
    let proxy = Proxy::start(broker.port).await;
    let (client, mut events) = Client::start(settings(proxy.port));
    client.announce(
        "homeassistant/switch/svolder_U/mute/config",
        "{\"name\":\"Mute\"}",
    );
    client.retain("svolder/U/state", "{\"mute\":\"OFF\"}");
    next_event(&mut events, |e| *e == ClientEvent::Connected).await;
    let mut watcher = Watcher::connect(broker.port, &["svolder/#", "homeassistant/#"]).await;
    watcher
        .wait_for(AVAILABILITY, STEP, |s| s.payload == "online")
        .await;

    proxy.refuse(true);
    proxy.cut();
    watcher
        .wait_for(AVAILABILITY, STEP, |s| s.payload == "offline")
        .await;
    let lost = next_event(&mut events, |e| matches!(e, ClientEvent::Lost { .. })).await;
    let ClientEvent::Lost { retry_in, .. } = lost else {
        unreachable!()
    };
    assert!(
        retry_in <= Duration::from_secs(2) && retry_in > Duration::from_secs(1),
        "the first wait is two seconds, got {retry_in:?}"
    );
    assert!(
        matches!(client.link(), Link::Waiting { .. }),
        "{:?}",
        client.link()
    );

    // What the broker holds is taken away while the client is gone, and a change is made
    // that has nowhere to go yet.
    watcher.retain("svolder/U/state", "").await;
    watcher
        .retain("homeassistant/switch/svolder_U/mute/config", "")
        .await;
    client.retain("svolder/U/state", "{\"mute\":\"ON\"}");
    proxy.refuse(false);

    next_event(&mut events, |e| *e == ClientEvent::Connected).await;
    watcher
        .wait_for(AVAILABILITY, STEP, |s| s.payload == "online")
        .await;
    watcher
        .wait_for("homeassistant/switch/svolder_U/mute/config", STEP, |s| {
            s.payload == "{\"name\":\"Mute\"}"
        })
        .await;
    watcher
        .wait_for("svolder/U/state", STEP, |s| {
            s.payload == "{\"mute\":\"ON\"}"
        })
        .await;
    client.stop(STEP).await;
}

/// A clear sent while connected is sent again on every connect, so one the connection lost
/// on its way to the broker is not lost for good.
#[tokio::test]
async fn a_clear_is_sent_again_on_a_reconnect() {
    let broker = TestBroker::start();
    let proxy = Proxy::start(broker.port).await;
    let (client, mut events) = Client::start(settings(proxy.port));
    client.announce(
        "homeassistant/sensor/svolder_U/volume/config",
        "{\"name\":\"Volume\"}",
    );
    next_event(&mut events, |e| *e == ClientEvent::Connected).await;
    let mut watcher = Watcher::connect(broker.port, &["homeassistant/#"]).await;
    let topic = "homeassistant/sensor/svolder_U/volume/config";
    watcher
        .wait_for(topic, STEP, |s| !s.payload.is_empty())
        .await;
    client.clear(topic);
    watcher
        .wait_for(topic, STEP, |s| s.payload.is_empty())
        .await;

    // The broker holds the config again, as it would had the clear never reached it.
    watcher.retain(topic, "{\"name\":\"Volume\"}").await;
    watcher
        .wait_for(topic, STEP, |s| !s.payload.is_empty())
        .await;
    proxy.cut();
    next_event(&mut events, |e| *e == ClientEvent::Connected).await;
    watcher
        .wait_for(topic, STEP, |s| s.payload.is_empty())
        .await;
    client.stop(STEP).await;
}

/// Nothing listening is tried again after two seconds; a broker that appears on the port is
/// connected to within the step limit. The doubling after the first wait is pinned by
/// `the_wait_starts_at_two_seconds_and_doubles_to_a_minute`.
#[tokio::test]
async fn a_broker_that_is_not_there_is_tried_again_after_two_seconds() {
    let port = free_port();
    let (client, mut events) = Client::start(settings(port));
    let lost = next_event(&mut events, |e| matches!(e, ClientEvent::Lost { .. })).await;
    let ClientEvent::Lost { retry_in, .. } = lost else {
        unreachable!()
    };
    assert_eq!(
        (retry_in.as_millis() as u64 + 500) / 1000,
        2,
        "the wait was {retry_in:?}"
    );
    let Link::Waiting { retry_at, .. } = client.link() else {
        panic!("waiting between attempts, got {:?}", client.link());
    };
    assert!(retry_at > tokio::time::Instant::now());

    let broker = TestBroker::start();
    let _proxy = Proxy::on(port, broker.port).await;
    next_event(&mut events, |e| *e == ClientEvent::Connected).await;
    until_link(&client, |l| l == Link::Connected).await;
    client.stop(STEP).await;
}

/// Two failures in a row wait two seconds, then four: the live client's failure count grows.
#[tokio::test]
async fn a_second_failure_in_a_row_waits_four_seconds() {
    let (client, mut events) = Client::start(settings(free_port()));
    let mut waits = Vec::new();
    for _ in 0..2 {
        let lost = next_event(&mut events, |e| matches!(e, ClientEvent::Lost { .. })).await;
        let ClientEvent::Lost { retry_in, .. } = lost else {
            unreachable!()
        };
        waits.push((retry_in.as_millis() as u64 + 500) / 1000);
    }
    assert_eq!(waits, [2, 4]);
    client.stop(STEP).await;
}

/// A stop sends what was asked for before it, then `offline` for the bridge, then goes: the
/// broker keeps `offline` on both topics.
#[tokio::test]
async fn a_stop_says_offline_after_everything_asked_before_it() {
    let broker = TestBroker::start();
    let (client, mut events) = Client::start(settings(broker.port));
    client.retain("svolder/U/availability", "online");
    next_event(&mut events, |e| *e == ClientEvent::Connected).await;
    let mut watcher = Watcher::connect(broker.port, &["svolder/#"]).await;
    watcher
        .wait_for(AVAILABILITY, STEP, |s| s.payload == "online")
        .await;

    client.retain("svolder/U/availability", "offline");
    client.stop(STEP).await;
    watcher
        .wait_for("svolder/U/availability", STEP, |s| s.payload == "offline")
        .await;
    watcher
        .wait_for(AVAILABILITY, STEP, |s| s.payload == "offline")
        .await;

    let mut later = Watcher::connect(broker.port, &["svolder/#"]).await;
    let mut kept: Vec<(String, String)> = later
        .collect(Duration::from_millis(500))
        .await
        .into_iter()
        .map(|s| (s.topic, s.payload))
        .collect();
    kept.sort();
    assert_eq!(
        kept,
        [
            ("svolder/U/availability".to_string(), "offline".to_string()),
            (AVAILABILITY.to_string(), "offline".to_string()),
        ]
    );
}

/// A TCP relay between a client and the broker that a case can cut and close, which is a
/// lost connection and a broker that is away as both ends see them.
struct Proxy {
    port: u16,
    cut: watch::Sender<u64>,
    refusing: Arc<AtomicBool>,
    task: tokio::task::JoinHandle<()>,
}

impl Proxy {
    /// A relay on a port of its own to the broker on `upstream`.
    async fn start(upstream: u16) -> Proxy {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind the relay");
        Proxy::serve(listener, upstream)
    }

    /// A relay on `port` to the broker on `upstream`.
    async fn on(port: u16, upstream: u16) -> Proxy {
        let listener = TcpListener::bind(("127.0.0.1", port))
            .await
            .expect("bind the relay on the port the client tries");
        Proxy::serve(listener, upstream)
    }

    fn serve(listener: TcpListener, upstream: u16) -> Proxy {
        let port = listener.local_addr().expect("a local address").port();
        let (cut, _) = watch::channel(0u64);
        let refusing = Arc::new(AtomicBool::new(false));
        let task = tokio::spawn({
            let cut = cut.clone();
            let refusing = Arc::clone(&refusing);
            async move {
                while let Ok((mut inbound, _)) = listener.accept().await {
                    if refusing.load(Ordering::SeqCst) {
                        drop(inbound);
                        continue;
                    }
                    let mut cut = cut.subscribe();
                    tokio::spawn(async move {
                        let Ok(mut outbound) = TcpStream::connect(("127.0.0.1", upstream)).await
                        else {
                            return;
                        };
                        tokio::select! {
                            _ = tokio::io::copy_bidirectional(&mut inbound, &mut outbound) => {}
                            _ = cut.changed() => {}
                        }
                    });
                }
            }
        });
        Proxy {
            port,
            cut,
            refusing,
            task,
        }
    }

    /// Drop every connection the relay carries now.
    fn cut(&self) {
        self.cut.send_modify(|n| *n += 1);
    }

    /// Close each new connection as it arrives while `on`, which is a broker that is away.
    fn refuse(&self, on: bool) {
        self.refusing.store(on, Ordering::SeqCst);
    }
}

impl Drop for Proxy {
    fn drop(&mut self) {
        self.cut();
        self.task.abort();
    }
}

/// One MQTT packet read off a connection: its first byte (type and flags) and its body.
async fn read_packet(stream: &mut TcpStream) -> (u8, Vec<u8>) {
    use tokio::io::AsyncReadExt;
    let first = stream.read_u8().await.expect("a packet");
    let mut length = 0usize;
    let mut shift = 0;
    loop {
        let byte = stream.read_u8().await.expect("a length byte");
        length |= usize::from(byte & 0x7f) << shift;
        if byte & 0x80 == 0 {
            break;
        }
        shift += 7;
    }
    let mut body = vec![0; length];
    stream.read_exact(&mut body).await.expect("a packet body");
    (first, body)
}

/// What a bare-socket broker reads off the client.
const CONNECT: u8 = 0x10;
const SUBSCRIBE: u8 = 0x82;
const DISCONNECT: u8 = 0xe0;

/// [`read_packet`], failing in words when the client sends nothing within [`STEP`].
async fn read_step(stream: &mut TcpStream) -> (u8, Vec<u8>) {
    tokio::time::timeout(STEP, read_packet(stream))
        .await
        .unwrap_or_else(|_| panic!("the client sent no packet within {STEP:?}"))
}

/// A bare-socket broker: accepts the client's connection and answers its connect, and leaves
/// every other answer to the case.
async fn bare_accept(listener: &TcpListener) -> TcpStream {
    use tokio::io::AsyncWriteExt;
    let (mut stream, _) = tokio::time::timeout(STEP, listener.accept())
        .await
        .expect("the client connects")
        .expect("accepted");
    let (kind, _) = read_step(&mut stream).await;
    assert_eq!(kind, CONNECT);
    stream
        .write_all(&[0x20, 0x02, 0x00, 0x00])
        .await
        .expect("a connack");
    stream
}

/// Answer the subscription whose packet body is `body` with `code` (1 granted, 0x80 refused).
async fn bare_suback(stream: &mut TcpStream, body: &[u8], code: u8) {
    use tokio::io::AsyncWriteExt;
    stream
        .write_all(&[0x90, 0x03, body[0], body[1], code])
        .await
        .expect("a suback");
}

/// The next `count` messages the client publishes, as (topic, payload), each acknowledged.
async fn bare_published(stream: &mut TcpStream, count: usize) -> Vec<(String, String)> {
    use tokio::io::AsyncWriteExt;
    let mut published = Vec::new();
    while published.len() < count {
        let (kind, body) = tokio::time::timeout(STEP, read_packet(stream))
            .await
            .expect("the retained topics follow the answer");
        if kind & 0xf0 == 0x30 {
            let topic_len = usize::from(body[0]) << 8 | usize::from(body[1]);
            let topic = String::from_utf8_lossy(&body[2..2 + topic_len]).into_owned();
            let at = if kind & 0x06 == 0 {
                2 + topic_len
            } else {
                stream
                    .write_all(&[0x40, 0x02, body[2 + topic_len], body[3 + topic_len]])
                    .await
                    .expect("a puback");
                4 + topic_len
            };
            published.push((topic, String::from_utf8_lossy(&body[at..]).into_owned()));
        }
    }
    published
}

/// A connect asks for its subscriptions first and announces nothing until the broker has
/// answered them: what a controller sees announced is something its commands can reach. The
/// broker here is a bare socket that holds back its answer to the subscription, and the
/// client is not connected until the retained set is out.
#[tokio::test]
async fn a_connect_announces_only_after_the_subscriptions_are_answered() {
    let listener = TcpListener::bind("127.0.0.1:0").await.expect("a port");
    let port = listener.local_addr().expect("an address").port();
    let (client, mut events) = Client::start(settings(port));
    client.announce("homeassistant/sensor/svolder_U/volume/config", "{}");
    client.retain("svolder/U/state", "{\"volume\":-20.0}");
    client.subscribe("svolder/U/+/set");

    let mut stream = bare_accept(&listener).await;
    let (kind, body) = tokio::time::timeout(STEP, read_packet(&mut stream))
        .await
        .expect("the client subscribes");
    assert_eq!(
        kind, SUBSCRIBE,
        "the first thing sent after the connack is a subscription"
    );
    let early = tokio::time::timeout(Duration::from_millis(500), read_packet(&mut stream)).await;
    assert!(
        early.is_err(),
        "a packet went out before the subscription was answered: {early:?}"
    );
    assert!(
        matches!(client.link(), Link::Connecting { .. }),
        "not connected before the retained set is out: {:?}",
        client.link()
    );

    bare_suback(&mut stream, &body, 1).await;
    let published: Vec<String> = bare_published(&mut stream, 3)
        .await
        .into_iter()
        .map(|(topic, _)| topic)
        .collect();
    assert_eq!(
        published,
        [
            AVAILABILITY,
            "homeassistant/sensor/svolder_U/volume/config",
            "svolder/U/state"
        ]
    );
    next_event(&mut events, |e| *e == ClientEvent::Connected).await;
    assert_eq!(client.link(), Link::Connected);
    client.stop(Duration::from_millis(100)).await;
}

/// A refused answer (0x80) releases the retained set too, and is reported with its filter.
#[tokio::test]
async fn a_refused_subscription_still_lets_the_announcements_out() {
    let listener = TcpListener::bind("127.0.0.1:0").await.expect("a port");
    let port = listener.local_addr().expect("an address").port();
    let (client, mut events) = Client::start(settings(port));
    client.retain("svolder/U/state", "{}");
    client.subscribe("svolder/U/+/set");

    let mut stream = bare_accept(&listener).await;
    let (_, body) = read_step(&mut stream).await;
    bare_suback(&mut stream, &body, 0x80).await;
    let refused = next_event(&mut events, |e| matches!(e, ClientEvent::Refused { .. })).await;
    assert_eq!(
        refused,
        ClientEvent::Refused {
            filter: Some("svolder/U/+/set".to_string())
        }
    );
    let published = bare_published(&mut stream, 2).await;
    assert_eq!(published[0].0, AVAILABILITY);
    assert_eq!(published[1].0, "svolder/U/state");
    next_event(&mut events, |e| *e == ClientEvent::Connected).await;
    client.stop(Duration::from_millis(100)).await;
}

/// A broker that never answers a subscription holds the retained set only for the wait: each
/// unanswered filter is reported as unanswered, and everything goes out. The wait is shortened
/// here; the broker is a bare socket that reads the subscription and says nothing.
#[tokio::test]
async fn a_subscription_that_is_never_answered_gives_up_after_the_wait() {
    let listener = TcpListener::bind("127.0.0.1:0").await.expect("a port");
    let port = listener.local_addr().expect("an address").port();
    let (client, mut events) = Client::start_waiting(settings(port), Duration::from_millis(200));
    client.retain("svolder/U/state", "{}");
    client.subscribe("svolder/U/+/set");

    let mut stream = bare_accept(&listener).await;
    let (kind, _) = read_step(&mut stream).await;
    assert_eq!(kind, SUBSCRIBE);
    let unanswered = next_event(&mut events, |e| matches!(e, ClientEvent::Unanswered { .. })).await;
    assert_eq!(
        unanswered,
        ClientEvent::Unanswered {
            filter: "svolder/U/+/set".to_string()
        }
    );
    let published = bare_published(&mut stream, 2).await;
    assert_eq!(published[0].0, AVAILABILITY);
    assert_eq!(published[1].0, "svolder/U/state");
    next_event(&mut events, |e| *e == ClientEvent::Connected).await;
    assert_eq!(client.link(), Link::Connected);
    client.stop(Duration::from_millis(100)).await;
}

/// A stop while the broker has not answered the subscriptions still puts out everything the
/// client holds, then `offline`, then disconnects: nothing asked for before the stop is lost.
#[tokio::test]
async fn a_stop_before_the_answer_still_puts_out_what_is_held() {
    let listener = TcpListener::bind("127.0.0.1:0").await.expect("a port");
    let port = listener.local_addr().expect("an address").port();
    let (client, mut events) = Client::start(settings(port));
    client.announce("homeassistant/sensor/svolder_U/volume/config", "{}");
    client.retain("svolder/U/state", "{}");
    client.subscribe("svolder/U/+/set");

    let mut stream = bare_accept(&listener).await;
    let (kind, _) = read_step(&mut stream).await;
    assert_eq!(kind, SUBSCRIBE);
    let stopped = tokio::spawn(client.stop(Duration::from_secs(5)));
    let mut published = Vec::new();
    loop {
        let (kind, body) = tokio::time::timeout(STEP, read_packet(&mut stream))
            .await
            .expect("the stop goes out");
        if kind == DISCONNECT {
            break;
        }
        if kind & 0xf0 == 0x30 {
            let topic_len = usize::from(body[0]) << 8 | usize::from(body[1]);
            published.push(String::from_utf8_lossy(&body[2..2 + topic_len]).into_owned());
        }
    }
    assert_eq!(
        published,
        [
            "homeassistant/sensor/svolder_U/volume/config",
            "svolder/U/state",
            AVAILABILITY
        ]
    );
    drop(stream);
    stopped.await.expect("the stop ends");
    assert!(
        !events_have_connected(&mut events),
        "never connected: the subscription was not answered"
    );
}

/// Whether a `Connected` is among the events already delivered.
fn events_have_connected(events: &mut mpsc::UnboundedReceiver<ClientEvent>) -> bool {
    let mut seen = false;
    while let Ok(event) = events.try_recv() {
        seen |= event == ClientEvent::Connected;
    }
    seen
}

/// What is asked for while a later subscription is unanswered goes out once the answer comes,
/// one message per topic, the last asked: a retain then a clear is a clear, a clear then a
/// retain is the retain.
#[tokio::test]
async fn what_is_asked_for_while_held_goes_out_once_with_the_last_word() {
    let listener = TcpListener::bind("127.0.0.1:0").await.expect("a port");
    let port = listener.local_addr().expect("an address").port();
    let (client, mut events) = Client::start(settings(port));
    client.subscribe("svolder/U/+/set");

    let mut stream = bare_accept(&listener).await;
    let (_, body) = read_step(&mut stream).await;
    bare_suback(&mut stream, &body, 1).await;
    next_event(&mut events, |e| *e == ClientEvent::Connected).await;
    let online = bare_published(&mut stream, 1).await;
    assert_eq!(online[0].0, AVAILABILITY);

    client.subscribe("svolder/U/+/get");
    let (kind, body) = tokio::time::timeout(STEP, read_packet(&mut stream))
        .await
        .expect("the second subscription goes out");
    assert_eq!(kind, SUBSCRIBE);
    client.retain("svolder/U/a", "1");
    client.clear("svolder/U/a");
    client.clear("svolder/U/b");
    client.retain("svolder/U/b", "2");
    let early = tokio::time::timeout(Duration::from_millis(300), read_packet(&mut stream)).await;
    assert!(early.is_err(), "held until the answer: {early:?}");

    bare_suback(&mut stream, &body, 1).await;
    let published = bare_published(&mut stream, 2).await;
    assert_eq!(
        published,
        [
            ("svolder/U/b".to_string(), "2".to_string()),
            ("svolder/U/a".to_string(), String::new()),
        ]
    );
    let extra = tokio::time::timeout(Duration::from_millis(300), read_packet(&mut stream)).await;
    assert!(extra.is_err(), "one message per topic: {extra:?}");
    client.stop(Duration::from_millis(100)).await;
}
