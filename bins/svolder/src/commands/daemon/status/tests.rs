// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! `daemon status` against a fake `systemctl` and daemons that answer on a socket, or never do.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use futures::StreamExt;
use svolder_ipc::socket::daemon_version::{Skew, mismatch_line, skew};
use svolder_ipc::{Event, Handler, MqttProblem};

use super::*;
use crate::commands::daemon::POLL;
use crate::commands::daemon::test_support::{
    FAKE_LOG, FakeDaemon, Tools, VERSION, a_daemon_on, installed_units, no_units,
};
use crate::test_support::short_dir;

/// A device's line names the product either way, and says how long the daemon is leaving
/// a device that is away alone for when the daemon reports a wait. A daemon too old to
/// report one is printed as it always was.
#[test]
fn a_device_line_says_how_long_the_daemon_is_waiting_before_it_tries_again() {
    let mut device = DeviceInfo {
        signal: None,
        name: "bf3".into(),
        unit: "0102030405060708".into(),
        product_id: 3,
        product: Some("Gungnir 2".into()),
        firmware: 1,
        profile: "gungnir-2".into(),
        connected: true,
        stale: false,
        retry_in_secs: None,
        passphrase_note: None,
        refused: false,
        recalled: None,
        key_readings: Vec::new(),
        adapter_hint: None,
        unreachable: None,
    };
    assert_eq!(device_line(&device), "device bf3: connected (Gungnir 2)");

    device.connected = false;
    assert_eq!(
        device_line(&device),
        "device bf3: not connected (Gungnir 2)"
    );

    device.retry_in_secs = Some(15);
    assert_eq!(
        device_line(&device),
        "device bf3: not connected, next attempt in 15 s (Gungnir 2)"
    );

    // A device that never advertised a product name is named by its unit id, as ever.
    device.product = None;
    assert_eq!(
        device_line(&device),
        "device bf3: not connected, next attempt in 15 s (0102030405060708)"
    );
}

/// While the daemon runs without Bluetooth a device's line says so in place of the wait, which no
/// attempt would end.
#[test]
fn a_device_line_says_that_bluetooth_is_missing() {
    let mut device = DeviceInfo {
        signal: None,
        name: "bf3".into(),
        unit: "0102030405060708".into(),
        product_id: 3,
        product: Some("Bifrost 3".into()),
        firmware: 1,
        profile: "bifrost-3".into(),
        connected: false,
        stale: false,
        retry_in_secs: Some(5),
        passphrase_note: None,
        refused: false,
        recalled: None,
        key_readings: Vec::new(),
        adapter_hint: None,
        unreachable: Some("the Bluetooth service is not running".into()),
    };
    let said = "device bf3: not connected, Bluetooth cannot be reached: the Bluetooth service is \
                not running (Bifrost 3)";
    assert_eq!(device_line(&device), said);
    device.retry_in_secs = None;
    assert_eq!(device_line(&device), said, "an attempt under way");
}

/// The bridge's line in each state it reports.
#[test]
fn the_mqtt_line_says_where_the_bridge_stands() {
    let host = || "192.168.1.10".to_string();
    for (status, line) in [
        (MqttStatus::Off, "mqtt: off"),
        (
            MqttStatus::Connecting {
                host: host(),
                port: 1883,
                retry_in_secs: None,
            },
            "mqtt: connecting to 192.168.1.10:1883",
        ),
        (
            MqttStatus::Connecting {
                host: host(),
                port: 1883,
                retry_in_secs: Some(8),
            },
            "mqtt: connecting to 192.168.1.10:1883 (retry in 8 s)",
        ),
        (
            MqttStatus::Connected {
                host: host(),
                port: 1883,
                commands: false,
                commands_off: None,
            },
            "mqtt: connected to 192.168.1.10:1883 (read-only)",
        ),
        (
            MqttStatus::Connected {
                host: host(),
                port: 8883,
                commands: true,
                commands_off: None,
            },
            "mqtt: connected to 192.168.1.10:8883 (commands on)",
        ),
        (
            MqttStatus::Trouble {
                host: host(),
                port: 1883,
                problem: MqttProblem::Refused,
                retry_in_secs: Some(8),
            },
            "mqtt: not connected to 192.168.1.10:1883: the broker refused the login (check \
             username and password) (retry in 8 s)",
        ),
        (
            MqttStatus::Trouble {
                host: host(),
                port: 1883,
                problem: MqttProblem::Unreachable,
                retry_in_secs: None,
            },
            "mqtt: not connected to 192.168.1.10:1883: not reachable",
        ),
        (
            MqttStatus::Trouble {
                host: host(),
                port: 8883,
                problem: MqttProblem::Tls,
                retry_in_secs: Some(2),
            },
            "mqtt: not connected to 192.168.1.10:8883: port 8883 is TLS, which svolder does not \
             speak (retry in 2 s)",
        ),
        (MqttStatus::Unknown, "mqtt: unknown"),
    ] {
        assert_eq!(mqtt_line(&status), line);
    }
}

/// The MCP server's line in every state, in the words the daemon's log uses too.
#[test]
fn the_mcp_line_says_where_the_server_stands() {
    let listen: std::net::SocketAddr = "127.0.0.1:8737".parse().unwrap();
    let token = svolder_ipc::config::McpAuth::Token;
    let none = svolder_ipc::config::McpAuth::None;
    for (status, line) in [
        (McpStatus::Off, "mcp: off"),
        (
            McpStatus::Listening {
                listen,
                auth: token,
                writes: false,
            },
            "mcp: listening on 127.0.0.1:8737 (token, read-only)",
        ),
        (
            McpStatus::Listening {
                listen,
                auth: token,
                writes: true,
            },
            "mcp: listening on 127.0.0.1:8737 (token, writes)",
        ),
        (
            McpStatus::Listening {
                listen,
                auth: none,
                writes: false,
            },
            "mcp: listening on 127.0.0.1:8737 (no auth, read-only)",
        ),
        (
            McpStatus::Failed {
                listen,
                error: "Address already in use (os error 98)".into(),
            },
            "mcp: cannot listen on 127.0.0.1:8737: Address already in use (os error 98)",
        ),
        (McpStatus::Unknown, "mcp: unknown"),
    ] {
        assert_eq!(status.line(), line);
    }
}

/// A daemon too old to report a bridge gets no `mqtt:` line at all.
#[tokio::test]
async fn status_prints_no_mqtt_line_for_a_daemon_that_reports_none() {
    let tools = Tools::new(&no_units());
    let dir = short_dir("daemon-status-no-bridge");
    let socket = dir.0.join("svolder.sock");
    let served = a_daemon_on(&socket).await;

    let lines = status_lines(&tools.ctl(), &socket, &dir.0.join("svolderd.log"), &[]).await;
    assert!(
        lines.iter().any(|line| line.starts_with("daemon:")),
        "{lines:?}"
    );
    assert!(
        !lines.iter().any(|line| line.starts_with("mqtt:")),
        "{lines:?}"
    );
    assert!(
        !lines.iter().any(|line| line.starts_with("mcp:")),
        "{lines:?}"
    );

    let mut client = Client::connect(&socket).await.expect("the daemon answers");
    let _ = client.request(Request::Stop).await;
    let _ = served.await;
}

/// `status` on a machine systemd runs the daemon on prints both units' states, and the
/// daemon's own version and devices when it answers.
#[tokio::test]
async fn status_prints_the_unit_states_and_what_the_daemon_answers() {
    let tools = Tools::new(&installed_units("/run/user/1000/svolder.sock"));
    let dir = short_dir("daemon-status");
    let socket = dir.0.join("svolder.sock");
    let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
    let served = tokio::spawn({
        let socket = socket.clone();
        async move {
            let _ = svolder_ipc::serve(&socket, Arc::new(FakeDaemon), async {
                let _ = stopped.await;
            })
            .await;
        }
    });
    for _ in 0..100 {
        if svolder_ipc::is_running(&socket).await {
            break;
        }
        tokio::time::sleep(POLL).await;
    }

    let lines = status_lines(&tools.ctl(), &socket, &dir.0.join("svolderd.log"), &[]).await;
    assert!(
        lines
            .iter()
            .any(|line| line == &format!("{SOCKET_UNIT}: installed, enabled, active")),
        "{lines:?}"
    );
    assert!(
        lines
            .iter()
            .any(|line| line.starts_with(&format!("{SERVICE_UNIT}: installed"))),
        "{lines:?}"
    );
    assert!(
        lines.iter().any(|line| line.contains(VERSION)),
        "the daemon's version: {lines:?}"
    );
    // The mismatch line follows the daemon's own, and the bridge's line that.
    let daemon = lines
        .iter()
        .position(|line| line.starts_with("daemon:"))
        .expect("the daemon's line");
    assert_eq!(
        lines.get(daemon + 1).map(String::as_str),
        Some(
            format!(
                "mismatch: daemon v{VERSION} is older than this svolder v{}: svolder daemon restart",
                env!("CARGO_PKG_VERSION")
            )
            .as_str()
        ),
        "{lines:?}"
    );
    assert_eq!(
        lines.get(daemon + 2).map(String::as_str),
        Some("mqtt: connected to 192.168.1.10:1883 (read-only)"),
        "{lines:?}"
    );
    assert_eq!(
        lines.get(daemon + 3).map(String::as_str),
        Some("mcp: listening on 127.0.0.1:8737 (token, read-only)"),
        "{lines:?}"
    );
    assert_eq!(
        lines.get(daemon + 4).map(String::as_str),
        Some("web: listening on 127.0.0.1:8738 (token, writes)"),
        "{lines:?}"
    );
    assert!(
        !lines
            .iter()
            .any(|line| line.contains("zQ9") || line.contains("mcp-token")),
        "the token description reached the status text: {lines:?}"
    );
    assert!(
        lines
            .iter()
            .any(|line| line.contains("device fake: connected")),
        "the devices it holds: {lines:?}"
    );
    assert!(
        lines
            .iter()
            .any(|line| line == "device away: not connected, next attempt in 15 s (Bifrost 3)"),
        "the wait a device that is away is being left alone for: {lines:?}"
    );
    assert!(
        lines.contains(&format!("log: {FAKE_LOG}")),
        "where the daemon says it logs: {lines:?}"
    );

    let _ = stop.send(());
    let _ = served.await;
}

/// Without a daemon answering, `status` names the log a daemon nobody installed writes.
#[tokio::test]
async fn status_without_a_daemon_names_the_socket_and_the_fallback_log() {
    let tools = Tools::new(&no_units());
    let dir = short_dir("daemon-status-bare");
    let socket = dir.0.join("svolder.sock");
    let log = dir.0.join("svolderd.log");

    let lines = status_lines(&tools.ctl(), &socket, &log, &[]).await;
    assert!(
        lines.iter().any(|line| line.contains("nothing answers")),
        "{lines:?}"
    );
    assert!(
        lines.contains(&format!("log: {}", log.display())),
        "{lines:?}"
    );
}

/// An answering daemon's own log wins: its path, or the journal; an older one that names none
/// gets the fallback path where systemd does not manage the daemon.
#[tokio::test]
async fn status_prints_the_log_a_daemon_reports_else_the_fallback() {
    let fallback = "/home/user/fallback/svolderd.log";
    for (reported, expected) in [
        (Some(FAKE_LOG), format!("log: {FAKE_LOG}")),
        (Some("journal"), "log: the journal".to_string()),
        (None, format!("log: {fallback}")),
    ] {
        let tools = Tools::new(&no_units());
        let dir = short_dir("daemon-status-log");
        let socket = dir.0.join("svolder.sock");
        let (stop, served) = a_logging_daemon(&socket, reported).await;

        let lines = status_lines(&tools.ctl(), &socket, Path::new(fallback), &[]).await;
        let found: Vec<&String> = lines.iter().filter(|l| l.starts_with("log:")).collect();
        assert_eq!(found, [&expected], "{lines:?}");

        let _ = stop.send(());
        let _ = served.await;
    }
}

/// A daemon of a given version that answers a `version` naming `log` as where it writes.
struct LogDaemon(&'static str, Option<&'static str>);

#[async_trait::async_trait]
impl Handler for LogDaemon {
    async fn handle(&self, _request: Request) -> Response {
        Response::Version {
            version: self.0.to_string(),
            mqtt: None,
            mcp: None,
            config: None,
            log: self.1.map(str::to_string),
            mcp_token: None,
            web: None,
            web_token: None,
            features: Vec::new(),
            config_changed: false,
            config_missing: false,
            adapter: None,
            adapter_pinned: false,
            activity: None,
        }
    }

    async fn subscribe(
        &self,
        _device: Option<String>,
    ) -> futures::stream::BoxStream<'static, Event> {
        futures::stream::pending().boxed()
    }
}

/// Serve a [`LogDaemon`] of the test version on `socket` until the returned sender fires.
async fn a_logging_daemon(
    socket: &Path,
    log: Option<&'static str>,
) -> (
    tokio::sync::oneshot::Sender<()>,
    tokio::task::JoinHandle<()>,
) {
    a_daemon_of(socket, VERSION, log).await
}

/// Serve a [`LogDaemon`] of `version` on `socket` until the returned sender fires.
async fn a_daemon_of(
    socket: &Path,
    version: &'static str,
    log: Option<&'static str>,
) -> (
    tokio::sync::oneshot::Sender<()>,
    tokio::task::JoinHandle<()>,
) {
    let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
    let served = tokio::spawn({
        let socket = socket.to_path_buf();
        async move {
            let _ = svolder_ipc::serve(&socket, Arc::new(LogDaemon(version, log)), async {
                let _ = stopped.await;
            })
            .await;
        }
    });
    for _ in 0..100 {
        if svolder_ipc::is_running(socket).await {
            break;
        }
        tokio::time::sleep(POLL).await;
    }
    (stop, served)
}

/// Every other svolderd of this user's is named after the daemon this session reaches,
/// with the command that stops that one — and neither the daemon this session reaches nor
/// one whose socket cannot be told is among them.
#[tokio::test]
async fn status_names_every_other_svolderd_of_this_user_and_what_stops_each() {
    let tools = Tools::new(&no_units());
    let dir = short_dir("daemon-status-others");
    let socket = dir.0.join("svolder.sock");
    let elsewhere = PathBuf::from("/tmp/svolder-firstrun/svolder.sock");
    let running = vec![
        RunningDaemon {
            pid: 11,
            socket: Some(socket.clone()),
        },
        RunningDaemon {
            pid: 12,
            socket: None,
        },
        RunningDaemon {
            pid: 4711,
            socket: Some(elsewhere.clone()),
        },
    ];

    let (stop, served) = a_logging_daemon(&socket, Some(FAKE_LOG)).await;
    let lines = status_lines(&tools.ctl(), &socket, &dir.0.join("svolderd.log"), &running).await;
    let _ = stop.send(());
    let _ = served.await;
    let also: Vec<&String> = lines
        .iter()
        .filter(|line| line.starts_with("also running:"))
        .collect();
    assert_eq!(
        also,
        [&format!(
            "also running: svolderd pid 4711 on {path} — stop it with: \
                 svolder --socket {path} daemon stop",
            path = elsewhere.display()
        )],
        "{lines:?}"
    );
    // It reads after the daemon this session asked about, and before the log.
    let at = |what: &str| lines.iter().position(|line| line.starts_with(what));
    assert!(at("daemon:") < at("also running:"), "{lines:?}");
    assert!(at("also running:") < at("log:"), "{lines:?}");
}

/// Versions compare in semver order, and the line `status` adds names which side is older.
#[test]
fn skew_compares_versions_in_semver_order() {
    let own = env!("CARGO_PKG_VERSION");
    assert_eq!(skew(own, own), None);
    assert_eq!(skew("no version (x)", own), None);
    assert_eq!(skew("0.0.1", own), Some(Skew::Older));
    assert_eq!(skew("0.0.1-rc.1", own), Some(Skew::Older));
    assert_eq!(skew("9.9.9", own), Some(Skew::Newer));
    // Numbers compare as numbers, not as text.
    assert_eq!(skew("0.100.0", own), Some(Skew::Newer));
    assert_eq!(skew("0.9.0", own).is_some(), own != "0.9.0");
    // A pre-release sorts before its release.
    let pre = format!("{own}-rc.1");
    assert_eq!(skew(&pre, own), Some(Skew::Older));
    let (core, _) = own.split_once('-').unwrap_or((own, ""));
    if !own.contains('-') {
        let next = format!("{core}.1");
        assert_eq!(skew(&next, own), Some(Skew::Newer));
    }

    assert_eq!(
        mismatch_line("0.0.1", own).as_deref(),
        Some(
            format!(
                "mismatch: daemon v0.0.1 is older than this svolder v{own}: svolder daemon restart"
            )
            .as_str()
        )
    );
    assert_eq!(
        mismatch_line("9.9.9", own).as_deref(),
        Some(
            format!("mismatch: daemon v9.9.9 is newer than this svolder v{own}: restart svolder")
                .as_str()
        )
    );
    assert_eq!(mismatch_line(own, own), None);
}

/// A daemon of this svolder's own version earns no mismatch line.
#[tokio::test]
async fn status_prints_no_mismatch_for_a_daemon_of_its_own_version() {
    struct Same;
    #[async_trait::async_trait]
    impl Handler for Same {
        async fn handle(&self, request: Request) -> Response {
            match request {
                Request::Version => Response::Version {
                    version: env!("CARGO_PKG_VERSION").to_string(),
                    mqtt: None,
                    mcp: None,
                    config: None,
                    log: None,
                    mcp_token: None,
                    web: None,
                    web_token: None,
                    features: Vec::new(),
                    config_changed: false,
                    config_missing: false,
                    adapter: None,
                    adapter_pinned: false,
                    activity: None,
                },
                _ => Response::Ack,
            }
        }

        async fn subscribe(
            &self,
            _device: Option<String>,
        ) -> futures::stream::BoxStream<'static, Event> {
            futures::stream::pending().boxed()
        }
    }
    let tools = Tools::new(&no_units());
    let dir = short_dir("daemon-status-same");
    let socket = dir.0.join("svolder.sock");
    let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
    let served = tokio::spawn({
        let socket = socket.clone();
        async move {
            let _ = svolder_ipc::serve(&socket, Arc::new(Same), async {
                let _ = stopped.await;
            })
            .await;
        }
    });
    for _ in 0..500 {
        if svolder_ipc::is_running(&socket).await {
            break;
        }
        tokio::time::sleep(POLL).await;
    }

    let lines = status_lines(&tools.ctl(), &socket, &dir.0.join("svolderd.log"), &[]).await;
    assert!(
        lines.iter().any(|line| line.starts_with("daemon: ")),
        "{lines:?}"
    );
    assert!(
        !lines.iter().any(|line| line.starts_with("mismatch:")),
        "{lines:?}"
    );
    let _ = stop.send(());
    let _ = served.await;
}

/// A daemon of this svolder's own version that names no log writes no file: `status` says so
/// instead of naming the autospawn file, and an older daemon keeps the fallback line.
#[tokio::test]
async fn status_says_a_current_daemon_that_names_no_log_writes_no_file() {
    let own = env!("CARGO_PKG_VERSION");
    let fallback = "/home/user/fallback/svolderd.log";
    for (version, expected) in [
        (own, format!("log: {NOT_A_FILE}")),
        ("999.0.0", format!("log: {NOT_A_FILE}")),
        ("0.0.1", format!("log: {fallback}")),
    ] {
        let tools = Tools::new(&no_units());
        let dir = short_dir("daemon-status-nofile");
        let socket = dir.0.join("svolder.sock");
        let (stop, served) = a_daemon_of(&socket, version, None).await;
        let lines = status_lines(&tools.ctl(), &socket, Path::new(fallback), &[]).await;
        let found: Vec<&String> = lines.iter().filter(|l| l.starts_with("log:")).collect();
        assert_eq!(found, [&expected], "{version}: {lines:?}");
        let _ = stop.send(());
        let _ = served.await;
    }
}

/// A daemon on `socket` that takes every connection and reads its requests, answering the
/// first one with `first` (when there is one) and every other never.
fn silent_daemon(socket: &Path, first: Option<svolder_ipc::Response>) {
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt};
    let listener = tokio::net::UnixListener::bind(socket).expect("the socket binds");
    tokio::spawn(async move {
        let mut held = Vec::new();
        while let Ok((stream, _)) = listener.accept().await {
            let (read, mut write) = stream.into_split();
            let mut read = tokio::io::BufReader::new(read);
            let mut line = String::new();
            let _ = read.read_line(&mut line).await;
            if let Some(response) = first.clone() {
                let reply = svolder_ipc::Reply::Response { id: 1, response };
                let text = svolder_ipc::to_line(&reply).expect("a reply line");
                let _ = write.write_all(text.as_bytes()).await;
            }
            held.push((read, write));
        }
    });
}

/// A daemon that takes the connection and never answers is reported as not answering, and
/// `status` ends.
#[tokio::test]
async fn status_gives_up_on_a_daemon_that_never_answers_the_version() {
    let tools = Tools::new(&no_units());
    let dir = short_dir("daemon-status-silent");
    let socket = dir.0.join("svolder.sock");
    silent_daemon(&socket, None);

    let lines = tokio::time::timeout(
        Duration::from_secs(10),
        status_lines(&tools.ctl(), &socket, &dir.0.join("svolderd.log"), &[]),
    )
    .await
    .expect("status ends");
    let said = format!(
        "daemon: no answer within {ASK_WAIT:?} on {}",
        socket.display()
    );
    assert!(lines.contains(&said), "{lines:?}");
    assert!(
        !lines.iter().any(|line| line.starts_with("device")),
        "{lines:?}"
    );
}

/// A daemon that gives its version and then never lists its devices is reported as not
/// answering, and `status` ends.
#[tokio::test]
async fn status_gives_up_on_a_daemon_that_never_lists_its_devices() {
    let tools = Tools::new(&no_units());
    let dir = short_dir("daemon-status-silent-devices");
    let socket = dir.0.join("svolder.sock");
    // One connection answers its first request and holds, so the device ask over the same
    // connection never gets its answer.
    silent_daemon(
        &socket,
        Some(svolder_ipc::Response::Version {
            version: VERSION.into(),
            mqtt: None,
            mcp: None,
            config: None,
            log: None,
            mcp_token: None,
            web: None,
            web_token: None,
            features: Vec::new(),
            config_changed: false,
            config_missing: false,
            adapter: None,
            adapter_pinned: false,
            activity: None,
        }),
    );

    let lines = tokio::time::timeout(
        Duration::from_secs(10),
        status_lines(&tools.ctl(), &socket, &dir.0.join("svolderd.log"), &[]),
    )
    .await
    .expect("status ends");
    assert!(
        lines.contains(&format!("devices: no answer within {ASK_WAIT:?}")),
        "{lines:?}"
    );
}

/// In a container the same daemon's `log:` line names the container's log and the command that
/// reads it, in place of `not a file`.
#[tokio::test]
async fn status_in_a_container_names_the_containers_log() {
    let tools = Tools::new(&no_units());
    let dir = short_dir("daemon-status-container");
    let socket = dir.0.join("svolder.sock");
    let (stop, served) = a_daemon_of(&socket, env!("CARGO_PKG_VERSION"), None).await;
    let ctl = tools.ctl().in_container();
    let lines = status_lines(&ctl, &socket, Path::new("/nowhere/svolderd.log"), &[]).await;
    let found: Vec<&String> = lines.iter().filter(|l| l.starts_with("log:")).collect();
    assert_eq!(
        found,
        [
            "log: not a file; in a container, the container's own log (`docker logs <container>` \
          or `podman logs <container>` on the host)"
        ],
        "{lines:?}"
    );
    let _ = stop.send(());
    let _ = served.await;
}

/// A daemon that answers `version` with `config` and `config_changed`, and nothing else.
struct Says {
    config: Option<&'static str>,
    config_changed: bool,
    config_missing: bool,
}

#[async_trait::async_trait]
impl Handler for Says {
    async fn handle(&self, request: Request) -> Response {
        match request {
            Request::Version => Response::Version {
                version: env!("CARGO_PKG_VERSION").to_string(),
                mqtt: None,
                mcp: None,
                config: self.config.map(str::to_string),
                log: None,
                mcp_token: None,
                web: None,
                web_token: None,
                features: Vec::new(),
                config_changed: self.config_changed,
                config_missing: self.config_missing,
                adapter: None,
                adapter_pinned: false,
                activity: None,
            },
            _ => Response::Ack,
        }
    }

    async fn subscribe(
        &self,
        _device: Option<String>,
    ) -> futures::stream::BoxStream<'static, Event> {
        futures::stream::pending().boxed()
    }
}

/// `status` for a daemon that says what it says of its file.
async fn status_of(tag: &str, says: Says) -> Vec<String> {
    let tools = Tools::new(&no_units());
    let dir = short_dir(tag);
    let socket = dir.0.join("svolder.sock");
    let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
    let served = tokio::spawn({
        let socket = socket.clone();
        async move {
            let _ = svolder_ipc::serve(&socket, Arc::new(says), async {
                let _ = stopped.await;
            })
            .await;
        }
    });
    for _ in 0..500 {
        if svolder_ipc::is_running(&socket).await {
            break;
        }
        tokio::time::sleep(POLL).await;
    }
    let lines = status_lines(&tools.ctl(), &socket, &dir.0.join("svolderd.log"), &[]).await;
    let _ = stop.send(());
    let _ = served.await;
    lines
}

/// A daemon that says its file changed earns one line after its version lines, naming the file
/// the daemon reads and the way to reload; one that does not earns none.
#[tokio::test]
async fn status_says_a_changed_config_with_the_daemons_file_and_the_reload() {
    let quiet = status_of(
        "daemon-status-quiet",
        Says {
            config: Some("/home/u/.config/svolder/config.toml"),
            config_changed: false,
            config_missing: false,
        },
    )
    .await;
    assert!(
        quiet.iter().all(|line| !line.contains("changed")),
        "{quiet:?}"
    );

    let loud = status_of(
        "daemon-status-changed",
        Says {
            config: Some("/config/config.toml"),
            config_changed: true,
            config_missing: false,
        },
    )
    .await;
    let at = loud
        .iter()
        .position(|line| line.starts_with("daemon: "))
        .expect("the daemon line");
    assert_eq!(
        loud[at + 1],
        "config: /config/config.toml changed since the last reload: svolder daemon reload (or SIGHUP)",
        "{loud:?}"
    );

    let gone = status_of(
        "daemon-status-missing",
        Says {
            config: Some("/config/config.toml"),
            config_changed: true,
            config_missing: true,
        },
    )
    .await;
    let at = gone
        .iter()
        .position(|line| line.starts_with("daemon: "))
        .expect("the daemon line");
    assert_eq!(
        gone[at + 1],
        daemon_version::config_missing_line("/config/config.toml"),
        "{gone:?}"
    );
}

/// A daemon that answers a `version` with both servers listening and the given activity.
struct ClientsDaemon(Option<svolder_ipc::Activity>);

#[async_trait::async_trait]
impl Handler for ClientsDaemon {
    async fn handle(&self, _request: Request) -> Response {
        Response::Version {
            version: VERSION.to_string(),
            mqtt: None,
            mcp: Some(McpStatus::Listening {
                listen: "127.0.0.1:8737".parse().unwrap(),
                auth: svolder_ipc::config::McpAuth::Token,
                writes: false,
            }),
            config: None,
            log: None,
            mcp_token: None,
            web: Some(WebStatus::Listening {
                listen: "127.0.0.1:8738".parse().unwrap(),
                auth: svolder_ipc::config::WebAuth::Token,
                writes: true,
                guest: svolder_ipc::config::WebGuest::None,
            }),
            web_token: None,
            features: Vec::new(),
            config_changed: false,
            config_missing: false,
            adapter: None,
            adapter_pinned: false,
            activity: self.0,
        }
    }

    async fn subscribe(
        &self,
        _device: Option<String>,
    ) -> futures::stream::BoxStream<'static, Event> {
        futures::stream::pending().boxed()
    }
}

/// `status` lines of a daemon that reports `activity`.
async fn status_with_activity(tag: &str, activity: Option<svolder_ipc::Activity>) -> Vec<String> {
    let tools = Tools::new(&no_units());
    let dir = short_dir(tag);
    let socket = dir.0.join("svolder.sock");
    let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
    let served = tokio::spawn({
        let socket = socket.clone();
        async move {
            let _ = svolder_ipc::serve(&socket, Arc::new(ClientsDaemon(activity)), async {
                let _ = stopped.await;
            })
            .await;
        }
    });
    for _ in 0..100 {
        if svolder_ipc::is_running(&socket).await {
            break;
        }
        tokio::time::sleep(POLL).await;
    }
    let lines = status_lines(&tools.ctl(), &socket, &dir.0.join("svolderd.log"), &[]).await;
    let _ = stop.send(());
    let _ = served.await;
    lines
}

/// A daemon that reports its clients gets one line per server after that server's status line,
/// in the words every front end shares; one that reports none gets no such line.
#[tokio::test]
async fn status_prints_the_clients_of_each_server_and_none_for_a_daemon_that_says_nothing() {
    let counts = |open, hour, day| svolder_ipc::ServerActivity {
        open,
        hour,
        day,
        counted_secs: svolder_ipc::DAY_SECS,
        capped: false,
    };
    let activity = svolder_ipc::Activity {
        mcp: Some(counts(2, 3, 5)),
        web: Some(counts(1, 1, 4)),
    };
    let lines = status_with_activity("daemon-status-clients", Some(activity)).await;
    let at = |prefix: &str| {
        lines
            .iter()
            .position(|line| line.starts_with(prefix))
            .unwrap_or_else(|| panic!("no {prefix} line in {lines:?}"))
    };
    assert_eq!(
        lines[at("mcp clients: ")],
        "mcp clients: 2 connections open; 3 clients in the past hour, 5 in the past day"
    );
    assert_eq!(
        lines[at("web clients: ")],
        "web clients: 1 connection open; 1 client in the past hour, 4 in the past day"
    );
    assert_eq!(at("mcp clients: "), at("mcp: ") + 1, "{lines:?}");
    assert_eq!(at("web clients: "), at("web: ") + 1, "{lines:?}");

    let none = status_with_activity("daemon-status-no-clients", None).await;
    assert!(
        !none.iter().any(|line| line.contains("clients")),
        "{none:?}"
    );
}
