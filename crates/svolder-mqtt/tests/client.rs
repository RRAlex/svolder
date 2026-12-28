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
use tokio::net::{TcpListener, TcpSocket, TcpStream};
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
    events: &mut mpsc::Receiver<ClientEvent>,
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

    // Once each has reached the broker, a watcher that subscribes afterwards is given its retained
    // copy.
    let all = [
        (AVAILABILITY, "online"),
        (
            "homeassistant/sensor/svolder_U/volume/config",
            "{\"name\":\"Volume\"}",
        ),
        ("svolder/U/state", "{\"volume\":-20.0}"),
        ("svolder/U/availability", "online"),
    ];
    let mut early = Watcher::connect(broker.port, &["svolder/#", "homeassistant/#"]).await;
    early.wait_for_each(&all, STEP).await;
    let mut watcher = Watcher::connect(broker.port, &["svolder/#", "homeassistant/#"]).await;
    let given = watcher.wait_for_each(&all, STEP).await;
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
    // The state may reach the broker after this subscription, and comes as a live message then.
    watcher.wait_for("svolder/U/state", STEP, |_| true).await;
    let mut after = Watcher::connect(broker.port, &["svolder/U/#"]).await;
    after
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
    // The port is held from the start, so nothing else takes it; it refuses until it listens.
    let held = TcpSocket::new_v4().expect("a socket");
    held.bind(([127, 0, 0, 1], 0).into()).expect("a port");
    let port = held.local_addr().expect("an address").port();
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
    let listener = held.listen(16).expect("listen on the held port");
    let _proxy = Proxy::serve(listener, broker.port);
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
fn events_have_connected(events: &mut mpsc::Receiver<ClientEvent>) -> bool {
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

/// A retained payload too big for a packet is refused and said, never stored: the connection
/// stays up, everything else goes out, and a reconnect replays nothing that would break it.
#[tokio::test]
async fn a_retained_payload_too_big_to_send_is_refused_and_breaks_nothing() {
    let broker = TestBroker::start();
    let proxy = Proxy::start(broker.port).await;
    let (client, mut events) = Client::start(settings(proxy.port));
    next_event(&mut events, |e| *e == ClientEvent::Connected).await;
    let mut watcher = Watcher::connect(broker.port, &["svolder/U/#"]).await;
    let huge = vec![b'x'; 300 * 1024];
    client.retain("svolder/U/attributes", huge.clone());
    client.announce("svolder/U/config", huge.clone());
    client.publish("svolder/U/meters", huge);
    client.retain("svolder/U/state", "after");
    let seen = watcher.wait_for("svolder/U/state", STEP, |_| true).await;
    assert_eq!(seen.payload, "after");
    let said = next_event(&mut events, |e| {
        matches!(e, ClientEvent::TooLarge { .. } | ClientEvent::Lost { .. })
    })
    .await;
    assert!(
        matches!(&said, ClientEvent::TooLarge { topic, .. } if topic == "svolder/U/attributes"),
        "{said:?}"
    );
    proxy.cut();
    next_event(&mut events, |e| matches!(e, ClientEvent::Lost { .. })).await;
    next_event(&mut events, |e| *e == ClientEvent::Connected).await;
    client.retain("svolder/U/state", "again");
    watcher
        .wait_for("svolder/U/state", STEP, |s| s.payload == "again")
        .await;
    assert_eq!(client.link(), Link::Connected);
    client.stop(STEP).await;
}

/// A retained message too big to read, on a subscription the client can do without, costs the
/// connection once: the client says so, goes back without that subscription and stays.
#[tokio::test]
async fn an_oversized_retained_message_does_not_keep_the_connection_down() {
    let broker = TestBroker::roomy();
    let watcher = Watcher::connect(broker.port, &[]).await;
    watcher
        .retain(
            "homeassistant/x/svolder_U/y/config",
            &"x".repeat(300 * 1024),
        )
        .await;
    let (client, mut events) = Client::start(settings(broker.port));
    client.subscribe("svolder/U/+/set");
    client.subscribe_optional("homeassistant/+/svolder_U/+/config");
    next_event(&mut events, |e| matches!(e, ClientEvent::Lost { .. })).await;
    let said = next_event(&mut events, |e| matches!(e, ClientEvent::Skipped { .. })).await;
    assert_eq!(
        said,
        ClientEvent::Skipped {
            filters: vec!["homeassistant/+/svolder_U/+/config".to_string()]
        }
    );
    next_event(&mut events, |e| *e == ClientEvent::Connected).await;
    // A device added later is not looked for there either.
    client.subscribe_optional("homeassistant/+/svolder_U/+/config");
    watcher.publish("svolder/U/volume/set", "-30").await;
    let arrived = next_event(&mut events, |e| {
        matches!(e, ClientEvent::Message { .. } | ClientEvent::Lost { .. })
    })
    .await;
    assert!(
        matches!(arrived, ClientEvent::Message { .. }),
        "{arrived:?}"
    );
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert_eq!(client.link(), Link::Connected);
    client.stop(STEP).await;
}

/// The same on a subscription the client needs: each further such end waits longer, though the
/// broker accepted the connection in between.
#[tokio::test]
async fn an_oversized_message_that_returns_is_retried_ever_more_slowly() {
    let broker = TestBroker::roomy();
    let watcher = Watcher::connect(broker.port, &[]).await;
    watcher
        .retain("svolder/U/mute/set", &"x".repeat(300 * 1024))
        .await;
    let (client, mut events) = Client::start(settings(broker.port));
    client.subscribe("svolder/U/+/set");
    let mut waits = Vec::new();
    while waits.len() < 2 {
        if let ClientEvent::Lost { retry_in, .. } =
            next_event(&mut events, |e| matches!(e, ClientEvent::Lost { .. })).await
        {
            waits.push(retry_in);
        }
    }
    assert!(waits[1] > Duration::from_secs(3), "{waits:?}");
    client.stop(STEP).await;
}

/// A message too big to read that is retained on a subscription the client needs comes back on
/// every connect: the second end in a row for it leaves those subscriptions out, once, and the
/// client stays connected and goes on publishing.
#[tokio::test]
async fn a_second_oversized_end_in_a_row_leaves_the_needed_subscriptions_out() {
    let broker = TestBroker::roomy();
    let mut watcher = Watcher::connect(broker.port, &["svolder/U/state"]).await;
    watcher
        .retain("svolder/U/mute/set", &"x".repeat(300 * 1024))
        .await;
    let (client, mut events) = Client::start(settings(broker.port));
    client.subscribe("svolder/U/+/set");
    let mut ends = 0;
    let said = loop {
        match next_event(&mut events, |_| true).await {
            ClientEvent::Lost { .. } => ends += 1,
            said @ ClientEvent::Deafened { .. } => break said,
            _ => {}
        }
    };
    assert_eq!(ends, 2);
    assert_eq!(
        said,
        ClientEvent::Deafened {
            filters: vec!["svolder/U/+/set".to_string()]
        }
    );
    next_event(&mut events, |e| *e == ClientEvent::Connected).await;
    // Nothing is subscribed to any more, what is asked for later included.
    client.subscribe("svolder/V/+/set");
    client.retain("svolder/U/state", "after");
    watcher
        .wait_for("svolder/U/state", STEP, |s| s.payload == "after")
        .await;
    watcher.publish("svolder/U/volume/set", "-30").await;
    watcher.publish("svolder/V/volume/set", "-30").await;
    let more = tokio::time::timeout(Duration::from_secs(1), events.recv()).await;
    assert!(more.is_err(), "{more:?}");
    assert_eq!(client.link(), Link::Connected);
    client.stop(STEP).await;
}

/// One message too big to read, or two with a connection lost for another reason between them,
/// change nothing: the subscriptions are asked for again.
#[tokio::test]
async fn oversized_ends_that_are_not_in_a_row_keep_the_subscriptions() {
    let broker = TestBroker::roomy();
    let proxy = Proxy::start(broker.port).await;
    let watcher = Watcher::connect(broker.port, &[]).await;
    let (client, mut events) = Client::start(settings(proxy.port));
    client.subscribe("svolder/U/+/set");
    next_event(&mut events, |e| *e == ClientEvent::Connected).await;
    let huge = "x".repeat(300 * 1024);
    for round in 0..2 {
        if round == 1 {
            proxy.cut();
            next_event(&mut events, |e| matches!(e, ClientEvent::Lost { .. })).await;
            next_event(&mut events, |e| *e == ClientEvent::Connected).await;
        }
        // Published, not retained: it ends one connection and does not come back.
        watcher.publish("svolder/U/volume/set", &huge).await;
        next_event(&mut events, |e| matches!(e, ClientEvent::Lost { .. })).await;
        let next = next_event(&mut events, |e| {
            matches!(e, ClientEvent::Connected | ClientEvent::Deafened { .. })
        })
        .await;
        assert_eq!(next, ClientEvent::Connected);
        watcher.publish("svolder/U/volume/set", "-30").await;
        next_event(&mut events, |e| matches!(e, ClientEvent::Message { .. })).await;
    }
    client.stop(STEP).await;
}

/// Messages that arrive faster than the owner takes them wait on the broker's side of the socket,
/// not in the client's memory: few are held here and none is lost, and a stop still says
/// `offline` past a backlog nobody takes.
#[tokio::test]
async fn a_slow_owner_holds_the_broker_back_and_loses_nothing() {
    const SENT: usize = 1000;
    let broker = TestBroker::start();
    let (client, mut events) = Client::start(settings(broker.port));
    client.subscribe("svolder/U/+/set");
    next_event(&mut events, |e| *e == ClientEvent::Connected).await;
    let mut watcher = Watcher::connect(broker.port, &[AVAILABILITY]).await;
    for n in 0..SENT {
        watcher
            .publish("svolder/U/volume/set", &n.to_string())
            .await;
    }
    tokio::time::sleep(Duration::from_secs(1)).await;
    assert!(events.len() <= 64, "{} held", events.len());
    let mut got = 0;
    while got < SENT {
        if let ClientEvent::Message { payload, .. } =
            next_event(&mut events, |e| matches!(e, ClientEvent::Message { .. })).await
        {
            assert_eq!(payload, got.to_string().into_bytes());
            got += 1;
        }
    }
    for _ in 0..SENT {
        watcher.publish("svolder/U/volume/set", "0").await;
    }
    tokio::time::sleep(Duration::from_secs(1)).await;
    client.stop(STEP).await;
    watcher
        .wait_for(AVAILABILITY, STEP, |s| s.payload == "offline")
        .await;
}

/// The largest message that goes out is one that fills a packet to the byte: a payload one byte
/// longer is refused and said, and the connection stays up.
#[tokio::test]
async fn the_longest_message_that_fits_a_packet_is_sent_and_one_byte_more_is_refused() {
    const TOPIC: &str = "svolder/U/attributes";
    // Beside the topic and the payload a packet holds a type byte, three length bytes, the
    // topic's length and a packet id.
    let fits = 256 * 1024 - TOPIC.len() - 8;
    let broker = TestBroker::roomy();
    let (client, mut events) = Client::start(settings(broker.port));
    next_event(&mut events, |e| *e == ClientEvent::Connected).await;
    let mut watcher = Watcher::connect(broker.port, &["svolder/U/#"]).await;
    for over in 1..=4 {
        client.retain(TOPIC, vec![b'x'; fits + over]);
        let said = next_event(&mut events, |e| {
            matches!(e, ClientEvent::TooLarge { .. } | ClientEvent::Lost { .. })
        })
        .await;
        assert_eq!(
            said,
            ClientEvent::TooLarge {
                topic: TOPIC.to_string(),
                bytes: fits + over
            }
        );
    }
    client.retain(TOPIC, vec![b'x'; fits]);
    let seen = watcher.wait_for(TOPIC, STEP, |_| true).await;
    assert_eq!(seen.payload.len(), fits);
    assert_eq!(client.link(), Link::Connected);
    client.stop(STEP).await;
}

/// While the owner takes nothing, the client stops reading the socket: what a broker can push at
/// it is what the kernel's buffers hold, not the client's memory.
#[tokio::test]
async fn an_owner_that_takes_nothing_stops_the_socket_being_read() {
    use tokio::io::AsyncWriteExt;
    /// Far more than the socket's buffers on both ends hold.
    const OFFERED: usize = 64 * 1024 * 1024;
    let listener = TcpListener::bind("127.0.0.1:0").await.expect("a port");
    let port = listener.local_addr().expect("an address").port();
    let (client, events) = Client::start(settings(port));
    let mut stream = bare_accept(&listener).await;

    // One message of 64 KiB, not retained and unacknowledged.
    let topic = b"svolder/U/volume/set";
    let body = 2 + topic.len() + 64 * 1024;
    let mut packet = vec![0x30];
    let mut left = body;
    while left > 0x7f {
        packet.push((left & 0x7f) as u8 | 0x80);
        left >>= 7;
    }
    packet.push(left as u8);
    packet.extend((topic.len() as u16).to_be_bytes());
    packet.extend(topic);
    packet.resize(packet.len() + 64 * 1024, b'x');

    let mut taken = 0;
    while taken < OFFERED {
        match tokio::time::timeout(Duration::from_secs(2), stream.write_all(&packet)).await {
            Ok(written) => written.expect("the client keeps the connection"),
            Err(_) => break,
        }
        taken += packet.len();
    }
    assert!(
        taken < OFFERED / 2,
        "{taken} bytes were read off the socket"
    );
    drop(events);
    drop(client);
}
