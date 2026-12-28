// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What the web UI's tests share: a [`Web`] over a fleet of the test's own, nominally bound to
//! `127.0.0.1:8738`, and one request through its router without a socket.

use std::net::{IpAddr, Ipv4Addr};
use std::sync::Arc;
use std::time::Duration;

use axum::body::{Body, Bytes, HttpBody};
use futures::StreamExt;
use http_body_util::{BodyExt, BodyStream};
use hyper::header::HeaderValue;
use hyper::{Request, StatusCode};
use svolder_ipc::config::{WebConfig, WebGuest};
use tower::ServiceExt;

use super::*;
use crate::fleet::Fleet;

pub(crate) mod relay;
pub(crate) mod stub;

/// The address every test's server says it is bound to.
pub(crate) const BOUND: &str = "127.0.0.1:8738";

/// The door of [`BOUND`], which speaks plain http.
pub(crate) const HTTP: Door = Door {
    bound: SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 8738),
    tls: false,
};

/// The door over https beside it.
pub(crate) const HTTPS: Door = Door {
    bound: SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 8739),
    tls: true,
};

/// A server's state over `fleet` as `config` describes it, bound (nominally) to [`BOUND`],
/// with the embedded assets and no token unless `config` asks for one, when it holds `token`.
pub(crate) fn web_with(config: WebConfig, fleet: Arc<dyn Fleet>, token: Option<&str>) -> Web {
    Web::new(
        config,
        BOUND.parse().unwrap(),
        fleet,
        token.map(Key::for_test),
        Assets::Embedded,
        Default::default(),
    )
}

/// [`web_with`] with no token.
pub(crate) fn web(config: WebConfig, fleet: Arc<dyn Fleet>) -> Web {
    web_with(config, fleet, None)
}

/// The token of the pages that ask for one.
pub(crate) const TOKEN: &str = "a-test-token-0123456789abcdefghijklmn";

/// A page that asks for [`TOKEN`] and shows nothing without it.
pub(crate) fn closed_page(fleet: Arc<dyn Fleet>) -> Web {
    let config = WebConfig {
        enabled: true,
        ..WebConfig::default()
    };
    web_with(config, fleet, Some(TOKEN))
}

/// A page that asks for [`TOKEN`] and that a visitor without it may read.
pub(crate) fn guest_page(fleet: Arc<dyn Fleet>) -> Web {
    let config = WebConfig {
        enabled: true,
        guest: WebGuest::Read,
        ..WebConfig::default()
    };
    web_with(config, fleet, Some(TOKEN))
}

/// A page with no sign-in and `[web] writes` off.
pub(crate) fn read_only_page(fleet: Arc<dyn Fleet>) -> Web {
    let config = WebConfig {
        writes: false,
        ..open()
    };
    web(config, fleet)
}

/// A [`Web`] over `daemon`'s fleet with no sign-in.
pub(crate) fn web_over(daemon: &FakeDaemon) -> Web {
    web(open(), Arc::clone(&daemon.fleet))
}

/// What one request came back with.
#[derive(Debug)]
pub(crate) struct Reply {
    pub(crate) status: StatusCode,
    pub(crate) headers: hyper::HeaderMap,
    pub(crate) body: String,
    /// The body's bytes as they came.
    pub(crate) raw: Vec<u8>,
}

impl Reply {
    /// The value of header `name`, when there is exactly one.
    pub(crate) fn header(&self, name: &str) -> Option<&str> {
        self.headers.get(name).and_then(|v| v.to_str().ok())
    }
}

/// What `web`'s router answers `request`. No answer of either door may keep a browser away from the
/// plain one, whatever the test is about.
async fn answered(web: &Web, request: Request<Body>) -> (hyper::http::response::Parts, Body) {
    let response = router::router(web.clone())
        .oneshot(request)
        .await
        .expect("the router never fails");
    let (parts, body) = response.into_parts();
    let bound = parts.headers.get("strict-transport-security");
    assert_eq!(bound, None, "an answer with HSTS");
    (parts, body)
}

/// `request` through `web`'s router, read to the end.
pub(crate) async fn call(web: &Web, request: Request<Body>) -> Reply {
    let (parts, body) = answered(web, request).await;
    let bytes = body.collect().await.expect("a body").to_bytes();
    Reply {
        status: parts.status,
        headers: parts.headers,
        body: String::from_utf8_lossy(&bytes).into_owned(),
        raw: bytes.to_vec(),
    }
}

/// [`call`], but of a stream of events the first two, since it has no end.
pub(crate) async fn call_or_first_events(web: &Web, request: Request<Body>) -> Reply {
    let (parts, body) = answered(web, request).await;
    let stream = parts
        .headers
        .get("content-type")
        .is_some_and(|kind| kind.as_bytes().starts_with(b"text/event-stream"));
    let raw = match stream {
        true => {
            let events = events_until(body, |events| events.len() >= 2).await;
            format!("{events:?}").into_bytes()
        }
        false => body.collect().await.expect("a body").to_bytes().to_vec(),
    };
    Reply {
        status: parts.status,
        headers: parts.headers,
        body: String::from_utf8_lossy(&raw).into_owned(),
        raw,
    }
}

/// A folder of one test's own, gone when the test is done.
pub(crate) struct Folder(std::path::PathBuf);

impl Folder {
    /// The folder called `name`, empty.
    pub(crate) fn new(name: &str) -> Folder {
        let name = format!("svolderd-door-{name}-{}", std::process::id());
        let path = std::env::temp_dir().join(name);
        let _ = std::fs::remove_dir_all(&path);
        std::fs::create_dir_all(&path).expect("a folder");
        Folder(path)
    }

    /// The names of the files in it, in their order.
    pub(crate) fn files(&self) -> Vec<String> {
        let entries = std::fs::read_dir(&self.0).expect("the folder");
        let mut names: Vec<String> = entries
            .map(|entry| entry.expect("a file").file_name())
            .map(|name| name.to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    /// Put `text` in the file `name` that only its owner can read: its path.
    pub(crate) fn secret(&self, name: &str, text: &str) -> String {
        let path = self.0.join(name);
        std::fs::write(&path, text).expect("written");
        let mode = std::os::unix::fs::PermissionsExt::from_mode(0o600);
        std::fs::set_permissions(&path, mode).expect("chmod");
        path.display().to_string()
    }
}

impl std::ops::Deref for Folder {
    type Target = Path;
    fn deref(&self) -> &Path {
        &self.0
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// The certificates https on `config` shows, and every file of svolder's own they left, by name.
/// The folder called `name` they were kept in is gone.
pub(crate) fn certificates(
    config: &WebConfig,
    name: &str,
) -> (Arc<Certificates>, Vec<(String, String)>) {
    let dir = Folder::new(name);
    let now = std::time::SystemTime::now();
    let shown = Certificates::open(config, &dir, now, &CancellationToken::new());
    let read = |name: String| {
        let text = std::fs::read_to_string(dir.join(&name)).expect("a text");
        (name, text)
    };
    let kept = dir.files().into_iter().map(read).collect();
    (Arc::new(shown.expect("a certificate")), kept)
}

/// `config` with a certificate and a key of the person's own in `files`.
pub(crate) fn own_files(config: WebConfig, files: &Folder) -> WebConfig {
    let made = files.file_name().expect("a name").to_string_lossy();
    let (_, kept) = certificates(&WebConfig::default(), &format!("{made}-made"));
    let put = |name: &str| {
        let (name, text) = kept.iter().find(|(kept, _)| kept == name).expect(name);
        Some(files.secret(name, text))
    };
    WebConfig {
        https_certificate: put("web-certificate.pem"),
        https_key: put("web-key.pem"),
        ..config
    }
}

/// A GET of `path` with the server's own `Host`.
pub(crate) fn get(path: &str) -> Request<Body> {
    Request::get(path)
        .header("host", BOUND)
        .body(Body::empty())
        .unwrap()
}

/// `door`'s own address, as a browser on it names the server.
pub(crate) fn address(door: Door) -> String {
    door.bound.to_string()
}

/// `door`'s own origin.
pub(crate) fn origin(door: Door) -> String {
    let scheme = if door.tls { "https" } else { "http" };
    format!("{scheme}://{}", address(door))
}

/// A request a page on `door` makes, with `headers` in place of or beside its own.
pub(crate) fn asks(
    door: Door,
    method: hyper::Method,
    path: &str,
    body: &str,
    headers: &[(&str, &str)],
) -> Request<Body> {
    let mut request = Request::builder()
        .method(&method)
        .uri(path)
        .header("host", address(door))
        .body(Body::from(body.to_string()))
        .unwrap();
    let own = request.headers_mut();
    if method == hyper::Method::POST {
        own.insert("origin", origin(door).parse().unwrap());
        own.insert("content-type", "application/json".parse().unwrap());
    }
    for (name, value) in headers {
        let name: hyper::header::HeaderName = name.parse().unwrap();
        own.insert(name, value.parse().unwrap());
    }
    request
}

/// The JSON the page carries in its data block `id` (`svolder-page` is the model of the page,
/// `svolder-themes` the list of themes), parsed.
pub(crate) fn data_block(body: &str, id: &str) -> serde_json::Value {
    let open = format!("<script type=\"application/json\" id=\"{id}\">");
    let start = body
        .find(&open)
        .unwrap_or_else(|| panic!("no data block {id}: {body}"));
    let text = &body[start + open.len()..];
    let text = &text[..text.find("</script>").expect("the block's end")];
    serde_json::from_str(text).expect("the data block is JSON")
}

/// The model of the page `body` carries.
pub(crate) fn page_model(body: &str) -> serde_json::Value {
    data_block(body, "svolder-page")
}

/// `body` parsed as JSON.
pub(crate) fn json(body: &str) -> serde_json::Value {
    serde_json::from_str(body).unwrap_or_else(|e| panic!("{e}: {body}"))
}

/// `request` from a browser signed in to a page that asks for [`TOKEN`].
pub(crate) fn signed_in(mut request: Request<Body>) -> Request<Body> {
    let value = auth::mint(HTTP, TOKEN, auth::now_secs());
    let cookie = format!("{}={value}", auth::cookie_name(HTTP));
    request
        .headers_mut()
        .insert("cookie", cookie.parse().unwrap());
    request
}

/// Open the stream at `path` as a browser signed in to [`closed_page`] of `fleet`, and see it end
/// at once when the token is rotated: the page and the body of the ended stream, still held, and
/// the cookie that had opened it.
pub(crate) async fn stream_ends_with_the_token(
    fleet: Arc<dyn Fleet>,
    path: &str,
) -> (Web, axum::body::BodyDataStream, HeaderValue) {
    let web = closed_page(fleet);
    let request = signed_in(get(path));
    let cookie = request.headers()["cookie"].clone();
    let response = router::router(web.clone())
        .oneshot(request)
        .await
        .expect("the router never fails");
    assert_eq!(response.status(), 200);
    let mut body = response.into_body().into_data_stream();
    let first = tokio::time::timeout(Duration::from_secs(5), body.next()).await;
    assert!(matches!(first, Ok(Some(Ok(_)))), "no first event");
    web.rekey_value("a-new-token-0123456789abcdefghijklmn", None);
    let ended = tokio::time::timeout(Duration::from_secs(1), async {
        while let Some(Ok(_)) = body.next().await {}
    })
    .await;
    assert!(ended.is_ok(), "the stream outlived the rotation");
    (web, body, cookie)
}

/// A POST of `body` to `path` with the server's own `Host`, the `Origin` its page would send and
/// a JSON content type.
pub(crate) fn post(path: &str, body: &str) -> Request<Body> {
    Request::post(path)
        .header("host", BOUND)
        .header("origin", format!("http://{BOUND}"))
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .unwrap()
}

/// A loopback config with no sign-in, the web UI on.
pub(crate) fn open() -> WebConfig {
    WebConfig {
        enabled: true,
        auth: svolder_ipc::config::WebAuth::None,
        ..WebConfig::default()
    }
}

/// `StatusCode::OK` and the other codes the tests compare with.
pub(crate) use hyper::StatusCode as Code;

/// A daemon over the in-process fake device of a built-in profile, under a configured name,
/// connected, with its configuration in a directory of its own (removed on drop), and the web
/// UI's fleet over it.
pub(crate) struct FakeDaemon {
    pub(crate) daemon: Arc<crate::handler::Daemon>,
    pub(crate) fleet: Arc<dyn Fleet>,
    pub(crate) dir: std::path::PathBuf,
}

impl FakeDaemon {
    /// Shut the daemon's actors down.
    pub(crate) async fn stop(self) {
        self.daemon.shutdown().await;
    }
}

impl Drop for FakeDaemon {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

/// A [`FakeDaemon`] of `profile`'s device named `name`.
pub(crate) async fn fake_daemon(profile: &str, name: &str) -> FakeDaemon {
    fake_daemon_with(profile, name, "").await
}

/// [`fake_daemon`] with the lines of `extra` appended to its `config.toml`.
pub(crate) async fn fake_daemon_with(profile: &str, name: &str, extra: &str) -> FakeDaemon {
    fake_daemon_on(profile, name, extra, crate::host::HostMode::Off).await
}

/// [`fake_daemon`] whose host is the fake one: a fake player with a cover, and a route on a
/// Schiit sink named for the device.
pub(crate) async fn fake_daemon_playing(profile: &str, name: &str) -> FakeDaemon {
    fake_daemon_on(profile, name, "", crate::host::HostMode::Fake).await
}

/// [`fake_daemon_with`] with the host in `mode`.
async fn fake_daemon_on(
    profile: &str,
    name: &str,
    extra: &str,
    mode: crate::host::HostMode,
) -> FakeDaemon {
    fleet_daemon(&[(profile, name, "0102030405060708")], extra, mode, None).await
}

/// A [`FakeDaemon`] of `profile`'s device named `name` whose AutoEq service reaches `client`
/// (a loopback server's), as a real daemon reaches AutoEq's repository.
pub(crate) async fn fake_daemon_reaching(
    profile: &str,
    name: &str,
    client: svolder_autoeq::Client,
) -> FakeDaemon {
    fleet_daemon(
        &[(profile, name, "0102030405060708")],
        "",
        crate::host::HostMode::Off,
        Some(client),
    )
    .await
}

/// A [`FakeDaemon`] of several devices, each `(profile, name, unit id)`, all connected: the
/// first answers as the single one does, the others answer their own units
/// (`SVOLDER_FAKE_MORE`'s fleet).
pub(crate) async fn fake_daemon_fleet(devices: &[(&str, &str, &str)]) -> FakeDaemon {
    fleet_daemon(devices, "", crate::host::HostMode::Off, None).await
}

/// [`fake_daemon`] with the fake device's own transport, for a test that turns its knob, drops its
/// link or has it answer late.
pub(crate) async fn fake_daemon_and_device(
    profile: &str,
    name: &str,
) -> (FakeDaemon, Arc<svolder_ble::FakeTransport>) {
    let devices = [(profile, name, "0102030405060708")];
    let registry = Arc::new(svolder_profiles::Registry::builtin().unwrap());
    let transport = Arc::new(fake_device(&registry, &devices[0]));
    let shared = Arc::clone(&transport) as Arc<dyn svolder_ble::Transport>;
    let mode = crate::host::HostMode::Off;
    let daemon = daemon_on(shared, registry, &devices, "", mode, None).await;
    (daemon, transport)
}

/// Drop the link of `dac`'s device and wait until it is back, `turned` having changed the device
/// meanwhile: its readings are then all kept from before the link, since it says nothing for 400 ms
/// after it came up.
pub(crate) async fn relinked(
    dac: &FakeDaemon,
    transport: &svolder_ble::FakeTransport,
    turned: impl FnOnce(&mut svolder_fake::FakeDevice),
) {
    transport.speak_late(Duration::from_millis(400));
    turned(&mut transport.device().lock().unwrap());
    transport.sever();
    let info = dac.fleet.resolve(None).expect("one device");
    let mut feed = dac.fleet.watch(&info).expect("a device").feed;
    for up in [false, true] {
        let changed = feed.wait_for(|feed| feed.connected == up);
        tokio::time::timeout(Duration::from_secs(60), changed)
            .await
            .expect("the link changes in time")
            .expect("the actor runs");
    }
    assert!(!feed.borrow().kept.is_empty());
}

/// The fake device `(profile, name, unit id)` on the air, its code `1234`: one that takes its time
/// where its profile says so.
fn fake_device(
    registry: &svolder_profiles::Registry,
    (profile, _, udid): &(&str, &str, &str),
) -> svolder_ble::FakeTransport {
    let profile = registry.get(profile).expect("a built-in");
    let unit = udid.parse().unwrap();
    let code = svolder_proto::Passphrase::from_text("1234").unwrap();
    let pace = profile.pace;
    let device = svolder_fake::FakeDevice::from_profile(profile, unit, 3, code)
        .walk(Duration::from_millis(pace.walk_step_ms.into()))
        .deaf(Duration::from_millis(pace.write_settle_ms.into()) * 4 / 5)
        .quiet_same(!pace.echoes_unchanged);
    svolder_ble::FakeTransport::from_device(device, unit)
}

/// The fake daemon over `devices`, with the lines of `extra` appended to its `config.toml`.
async fn fleet_daemon(
    devices: &[(&str, &str, &str)],
    extra: &str,
    mode: crate::host::HostMode,
    autoeq: Option<svolder_autoeq::Client>,
) -> FakeDaemon {
    let registry = Arc::new(svolder_profiles::Registry::builtin().unwrap());
    let transport: Arc<dyn svolder_ble::Transport> = match devices {
        [only] => Arc::new(fake_device(&registry, only)),
        [first, more @ ..] => {
            let more: Vec<String> = more.iter().map(|(p, _, u)| format!("{p}@{u}")).collect();
            let first = fake_device(&registry, first);
            Arc::new(
                svolder_ble::FakeFleet::from_more(&registry, first, &more.join(","), false)
                    .expect("a fleet"),
            )
        }
        [] => panic!("a fake daemon needs a device"),
    };
    daemon_on(transport, registry, devices, extra, mode, autoeq).await
}

/// [`fleet_daemon`] over a given transport, once every device is connected.
async fn daemon_on(
    transport: Arc<dyn svolder_ble::Transport>,
    registry: Arc<svolder_profiles::Registry>,
    devices: &[(&str, &str, &str)],
    extra: &str,
    mode: crate::host::HostMode,
    autoeq: Option<svolder_autoeq::Client>,
) -> FakeDaemon {
    static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!("svolderd-web-{}-{n}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let config = dir.join("config.toml");
    let mut text = "schema = 1\n".to_string();
    for (_, name, udid) in devices {
        let quoted = format!("\"{}\"", name.replace('\\', "\\\\").replace('"', "\\\""));
        text.push_str(&format!(
            "[[device]]\nname = {quoted}\nudid = \"{udid}\"\npassphrase = \"1234\"\n"
        ));
    }
    text.push_str(extra);
    std::fs::write(&config, text).unwrap();
    let mut daemon = crate::handler::Daemon::new(
        transport,
        registry,
        config.clone(),
        dir.join("profiles"),
        dir.join("s.sock"),
        svolder_ipc::Config::load_from(&config).unwrap_or_default(),
    )
    .with_host_mode(mode)
    .with_state_dir(dir.join("state"));
    if let Some(client) = autoeq {
        daemon = daemon.with_autoeq(client);
    }
    let daemon = daemon.shared();
    let loaded = svolder_ipc::Config::load_from(&config).unwrap();
    daemon.reconcile(&loaded).await;
    daemon.host_to(&loaded.host);
    let connected = tokio::time::timeout(std::time::Duration::from_secs(10), async {
        loop {
            if let svolder_ipc::Response::Devices { devices } = daemon
                .handle_from(crate::writer::Origin::Socket, svolder_ipc::Request::Devices)
                .await
                && devices.iter().all(|d| d.connected)
                && !devices.is_empty()
            {
                return;
            }
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
    })
    .await;
    assert!(connected.is_ok(), "the fake device never connected");
    let fleet: Arc<dyn Fleet> = Arc::new(crate::fleet::DaemonFleet::new(
        Arc::downgrade(&daemon),
        crate::writer::Origin::Web,
        crate::writer::Mode::Latest,
    ));
    FakeDaemon { daemon, fleet, dir }
}

/// The events a stream sends until `until` holds of them, as (name, data) pairs, waiting no
/// longer than five seconds. A body lent as `&mut` is read on by the next call.
pub(crate) async fn events_until(
    body: impl HttpBody<Data = Bytes> + Unpin,
    until: impl Fn(&[(String, String)]) -> bool,
) -> Vec<(String, String)> {
    events_within(body, until, Duration::from_secs(5)).await
}

/// The events a stream sends until `until` holds of them or `span` is up, as (name, data) pairs.
pub(crate) async fn events_within(
    body: impl HttpBody<Data = Bytes> + Unpin,
    until: impl Fn(&[(String, String)]) -> bool,
    span: Duration,
) -> Vec<(String, String)> {
    let mut frames = BodyStream::new(body);
    let mut text = String::new();
    let mut seen = Vec::new();
    let _ = tokio::time::timeout(span, async {
        while let Some(Ok(frame)) = frames.next().await {
            if let Ok(data) = frame.into_data() {
                text.push_str(&String::from_utf8_lossy(&data));
            }
            while let Some(end) = text.find("\n\n") {
                let block: String = text.drain(..end + 2).collect();
                if let Some(retry) = block.lines().find_map(|l| l.strip_prefix("retry:")) {
                    seen.push(("retry".to_string(), retry.trim().to_string()));
                }
                let name = block
                    .lines()
                    .find_map(|l| {
                        l.strip_prefix("event: ")
                            .or_else(|| l.strip_prefix("event:"))
                    })
                    .unwrap_or("message")
                    .trim()
                    .to_string();
                let data: Vec<&str> = block
                    .lines()
                    .filter_map(|l| l.strip_prefix("data: ").or_else(|| l.strip_prefix("data:")))
                    .collect();
                seen.push((name, data.join("\n")));
            }
            if until(&seen) {
                return;
            }
        }
    })
    .await;
    seen
}
