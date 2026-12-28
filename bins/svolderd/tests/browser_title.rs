// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! A browser that plays in place of a paused player is shown by its name. Its stream carries the
//! title of the page, a private window's too, and that title leaves the daemon by none of its
//! ways out: the socket (which the terminal, `svolder status` and the GNOME extension's feed
//! read), the web page, MCP, MQTT and the log. A real `svolderd` over the fake device and the
//! fake host, with every one of its servers on.

mod common;

#[path = "../../../crates/svolder-mqtt/tests/support/broker.rs"]
mod broker;

use std::net::SocketAddr;
use std::time::Duration;

use futures::StreamExt;
use serde_json::{Value, json};
use svolder_ipc::host::HostView;
use svolder_ipc::{Client, Event, HostEqOp, McpStatus, Request, Response, VersionInfo, WebStatus};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

use broker::{TestBroker, Watcher};
use common::{CONFIG, POLL, POLLS, connect, spawn_daemon_isolated, wait_until_connected};

/// What the page is called, and a word of it that nothing else holds.
const STREAM: &str = "Mysecret Page - Firefox";
const SECRET: &str = "mysecret";

/// How long one step waits, and the whole case: a daemon, a broker and several steps, on a
/// machine that runs every suite at once.
const STEP: Duration = Duration::from_secs(20);
const TEST_TIMEOUT: Duration = Duration::from_secs(150);

/// One HTTP request on a connection of its own, answered with the whole response as text.
async fn http(addr: SocketAddr, line: &str, headers: &str, body: &str) -> String {
    let request = format!(
        "{line} HTTP/1.1\r\nHost: {addr}\r\n{headers}Content-Length: {}\r\n\
         Connection: close\r\n\r\n{body}",
        body.len()
    );
    let mut stream = TcpStream::connect(addr).await.expect("connect");
    stream.write_all(request.as_bytes()).await.expect("send");
    let mut raw = Vec::new();
    stream.read_to_end(&mut raw).await.expect("read");
    String::from_utf8_lossy(&raw).into_owned()
}

/// Where the web page and the MCP server listen, once both do.
async fn servers(client: &mut Client) -> (SocketAddr, SocketAddr) {
    for _ in 0..POLLS {
        if let Ok(Response::Version(VersionInfo {
            web: Some(WebStatus::Listening { listen: web, .. }),
            mcp: Some(McpStatus::Listening { listen: mcp, .. }),
            ..
        })) = client.request(Request::Version).await
        {
            return (web, mcp);
        }
        tokio::time::sleep(POLL).await;
    }
    panic!("the servers never listened");
}

/// The first view on `events` in which a program stands in for the player.
async fn stand_in(events: &mut (impl futures::Stream<Item = Event> + Unpin)) -> HostView {
    let watched = async {
        loop {
            if let Event::Host(view) = events.next().await.expect("the stream is open")
                && view.playing.as_ref().is_some_and(|now| now.from_stream)
            {
                return view;
            }
        }
    };
    tokio::time::timeout(STEP, watched)
        .await
        .expect("a program that sounds is shown")
}

#[tokio::test]
async fn the_title_of_a_browsers_page_never_leaves_the_daemon() {
    tokio::time::timeout(TEST_TIMEOUT, async {
        let broker = TestBroker::start();
        let config = format!(
            "{CONFIG}[web]\nenabled = true\nlisten = \"127.0.0.1:0\"\nauth = \"none\"\n\
             [mcp]\nenabled = true\nlisten = \"127.0.0.1:0\"\n\
             [mqtt]\nenabled = true\nhost = \"127.0.0.1\"\nport = {}\n",
            broker.port
        );
        let (mut child, socket) = spawn_daemon_isolated(
            &config,
            &[
                ("SVOLDER_HOST", "fake"),
                ("SVOLDER_FAKE_SOUNDING", STREAM),
                ("RUST_LOG", "debug"),
            ],
        );
        let mut client = connect(&mut child, &socket).await;
        wait_until_connected(&mut child, &mut client).await;
        let (web, mcp) = servers(&mut client).await;
        let mut watcher = Watcher::connect(broker.port, &["#"]).await;
        let mut out: Vec<(&str, String)> = Vec::new();

        // The socket: the subscription of a front end that shows what plays, and a single read.
        let mut events = Client::connect(&socket)
            .await
            .expect("a second connection")
            .subscribe_with_titles(None)
            .await
            .expect("a subscription");
        let view = stand_in(&mut events).await;
        let playing = view.playing.as_ref().expect("it stands in");
        assert_eq!(
            (playing.title.as_str(), playing.player.as_str()),
            ("Firefox", ""),
            "the browser by its name, once"
        );
        out.push(("subscription", serde_json::to_string(&view).unwrap()));
        let Response::Host(read) = client.request(Request::Host).await.expect("an answer") else {
            panic!("not a host answer");
        };
        out.push(("host request", serde_json::to_string(&read).unwrap()));
        let press = Request::HostPress {
            button: "play".into(),
        };
        let refused = client.request(press).await.expect("an answer");
        assert!(matches!(refused, Response::Error { .. }), "{refused:?}");
        out.push(("refused press", format!("{refused:?}")));

        // The web page with the model it carries, and the models its script reads.
        for path in ["/", "/api/v1/host", "/api/v1/devices/fake/model"] {
            let page = http(web, &format!("GET {path}"), "", "").await;
            assert!(page.starts_with("HTTP/1.1 200"), "{path}: {page:.200}");
            assert!(page.contains("\"Firefox\""), "{path}: {page}");
            out.push(("web", page));
        }

        // MCP says that something plays, and not what.
        let token = std::fs::read_to_string(
            child
                .config_path()
                .with_file_name("svolder")
                .join("mcp-token"),
        )
        .expect("the token file");
        let call = json!({
            "jsonrpc": "2.0", "id": 1, "method": "tools/call",
            "params": {"name": "get_host", "arguments": {}, "_meta": {
                "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                "io.modelcontextprotocol/clientInfo": {"name": "test", "version": "1"},
                "io.modelcontextprotocol/clientCapabilities": {}
            }}
        });
        let headers = format!(
            "Authorization: Bearer {}\r\nContent-Type: application/json\r\n\
             Accept: application/json, text/event-stream\r\nMCP-Protocol-Version: 2026-07-28\r\n\
             Mcp-Method: tools/call\r\nMcp-Name: get_host\r\n",
            token.trim()
        );
        let answer = http(mcp, "POST /mcp", &headers, &call.to_string()).await;
        assert!(
            answer.contains(&json!({"status": "playing"}).to_string()),
            "{answer}"
        );
        assert!(!answer.contains("Firefox"), "{answer}");
        out.push(("mcp", answer));

        // MQTT: everything published until a change made now is on the broker.
        let on = Request::HostEq {
            op: HostEqOp::Mode { on: true },
        };
        assert_eq!(client.request(on).await.expect("an answer"), Response::Ack);
        let deadline = tokio::time::Instant::now() + STEP;
        loop {
            let left = deadline.saturating_duration_since(tokio::time::Instant::now());
            let seen = watcher.next(left).await.expect("the computer's state");
            let last = seen.topic.ends_with("/computer_eq/state") && seen.payload == "ON";
            out.push(("mqtt", format!("{} {}", seen.topic, seen.payload)));
            if last {
                break;
            }
        }

        let log = child.said();
        assert!(log.contains("web: listening"), "{log}");
        out.push(("log", log));
        for (way, said) in &out {
            assert!(!said.to_lowercase().contains(SECRET), "{way}: {said}");
        }
        // The stream itself does carry the title: the same words from a program that is no
        // browser are shown.
        drop(child);
        let (mut child, socket) = spawn_daemon_isolated(
            CONFIG,
            &[
                ("SVOLDER_HOST", "fake"),
                ("SVOLDER_FAKE_SOUNDING", "Mysecret Page - mpv"),
            ],
        );
        connect(&mut child, &socket).await;
        let mut events = Client::connect(&socket)
            .await
            .expect("a connection")
            .subscribe_with_titles(None)
            .await
            .expect("a subscription");
        let view: Value = serde_json::to_value(stand_in(&mut events).await).unwrap();
        assert_eq!(view["playing"]["title"], "Mysecret Page");
    })
    .await
    .expect("test timed out");
}
