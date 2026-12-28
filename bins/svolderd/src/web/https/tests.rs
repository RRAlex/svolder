// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use std::net::SocketAddr;
use std::sync::atomic::AtomicU64;
use std::time::UNIX_EPOCH;

use svolder_ipc::config::WebConfig;
use svolder_ipc::{CertificateInfo, CertificateSource, Request, Response, WebStatus};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::net::TcpStream;

use super::*;
use crate::fleet::{Fleet, Unavailable};
use crate::http::tls::tests::browser;
use crate::http_slot::Server;
use crate::log::{Level, held_lines, hold_lines};
use crate::web::WebServer;
use crate::web::certificate::tests::at_the_files;
use crate::web::test_support::{Folder, TOKEN, fake_daemon, own_files, web_with};
use crate::writer::Origin;

/// A page on this computer with no sign-in and https beside it, both on ports the system picks.
fn both() -> WebConfig {
    WebConfig {
        enabled: true,
        listen: "127.0.0.1:0".parse().unwrap(),
        auth: WebAuth::None,
        https: true,
        https_listen: "127.0.0.1:0".parse().unwrap(),
        ..WebConfig::default()
    }
}

/// The server on `config` over `fleet`, which keeps its certificates in `dir`, once its https has
/// tried to open.
async fn started(config: &WebConfig, fleet: Arc<dyn Fleet>, dir: &Path) -> WebServer {
    counting(config, fleet, dir, &Activity::default()).await
}

/// [`started`], with its clients counted in `activity`.
async fn counting(
    config: &WebConfig,
    fleet: Arc<dyn Fleet>,
    dir: &Path,
    activity: &Activity,
) -> WebServer {
    let server = WebServer::start(config, fleet, Default::default(), activity.clone(), dir).await;
    if let Some(https) = server.https() {
        https.again().await;
    }
    server
}

/// Where the http page of `server` listens, and where https stands beside it.
fn standing(server: &WebServer) -> (SocketAddr, HttpsStatus) {
    match server.status() {
        WebStatus::Listening {
            listen,
            https: Some(https),
            ..
        } => (listen, https),
        other => panic!("not both: {other:?}"),
    }
}

/// Where https listens and what it shows, by `status`.
fn listening(status: HttpsStatus) -> (SocketAddr, CertificateInfo) {
    match status {
        HttpsStatus::Listening {
            listen,
            certificate,
        } => (listen, certificate),
        other => panic!("not listening: {other:?}"),
    }
}

/// Why https does not serve, by `status`.
fn failed(status: HttpsStatus) -> String {
    match status {
        HttpsStatus::Failed { error, .. } => error,
        other => panic!("not failed: {other:?}"),
    }
}

/// Ask for `path` on `stream`, a connection to `addr`, with the header lines `with` and `body`: the
/// whole answer.
async fn ask(
    mut stream: impl AsyncRead + AsyncWrite + Unpin,
    addr: SocketAddr,
    path: &str,
    with: &str,
    body: &str,
) -> String {
    let method = if body.is_empty() { "GET" } else { "POST" };
    let request = format!(
        "{method} {path} HTTP/1.1\r\nHost: {addr}\r\n{with}Content-Type: application/json\r\n\
         Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    stream.write_all(request.as_bytes()).await.expect("asked");
    stream.flush().await.expect("asked");
    let mut answer = Vec::new();
    stream.read_to_end(&mut answer).await.expect("an answer");
    String::from_utf8_lossy(&answer).into_owned()
}

/// [`ask`] over http.
async fn over_http(addr: SocketAddr, path: &str, with: &str, body: &str) -> String {
    let stream = TcpStream::connect(addr).await.expect("a connection");
    ask(stream, addr, path, with, body).await
}

/// [`ask`] over https.
async fn over_https(addr: SocketAddr, path: &str, with: &str, body: &str) -> String {
    ask(browser(addr).await, addr, path, with, body).await
}

/// Whether the http page at `addr` is there.
async fn http_answers(addr: SocketAddr) -> bool {
    let page = over_http(addr, "/", "", "").await;
    page.starts_with("HTTP/1.1 200") && page.contains("id=\"svolder-page\"")
}

/// https serves the page beside http, with a certificate of svolder's own, until the server stops:
/// both ports are closed then. The log says where each stands after the other, and that each ends.
#[tokio::test]
async fn https_serves_beside_http_and_closes_with_it() {
    hold_lines();
    let dir = Folder::new("both");
    let server = started(&both(), Arc::new(Unavailable), &dir).await;
    let (plain, https) = standing(&server);
    let line = https.line();
    let (secure, certificate) = listening(https);
    assert_ne!(plain, secure);
    assert_eq!(certificate.source, CertificateSource::Svolder);
    assert!(certificate.names.contains(&"localhost".to_string()));
    let page = over_https(secure, "/", "", "").await;
    assert!(page.starts_with("HTTP/1.1 200"), "{page}");
    assert!(page.contains("id=\"svolder-page\""), "{page}");
    assert!(http_answers(plain).await);
    assert_eq!(
        line,
        format!(
            "https: listening on {secure} (svolder's certificate, until {})",
            certificate.last_day
        )
    );
    let web = server.status().line();
    server.stop().await;
    for closed in [plain, secure] {
        assert!(TcpStream::connect(closed).await.is_err(), "{closed}");
    }
    let info = |line: &str| (Level::Info, line.to_string());
    assert_eq!(
        held_lines(),
        [
            info(&web),
            info(&line),
            info("https: stopped"),
            info("web: stopped")
        ]
    );
}

/// With https off nothing of it is there: no state, no file and no word in the log.
#[tokio::test]
async fn with_https_off_there_is_nothing_of_it() {
    hold_lines();
    let dir = Folder::new("off");
    let config = WebConfig {
        https: false,
        ..both()
    };
    let server = started(&config, Arc::new(Unavailable), &dir).await;
    let WebStatus::Listening { listen, https, .. } = server.status() else {
        panic!("not listening");
    };
    assert_eq!(https, None);
    assert!(server.https().is_none());
    assert!(http_answers(listen).await);
    server.stop().await;
    assert_eq!(dir.files(), [] as [String; 0]);
    assert!(held_lines().iter().all(|(_, line)| !line.contains("https")));
}

/// A port that is taken keeps https from opening and nothing else: http serves, the state and the
/// log say why, once for as long as it stays so. A later try opens it with the same certificate.
#[tokio::test]
async fn a_port_that_is_taken_leaves_http_up_and_says_so() {
    hold_lines();
    let dir = Folder::new("taken");
    let taken = std::net::TcpListener::bind("127.0.0.1:0").expect("a free port");
    let config = WebConfig {
        https_listen: taken.local_addr().unwrap(),
        ..both()
    };
    let server = started(&config, Arc::new(Unavailable), &dir).await;
    let (plain, https) = standing(&server);
    let line = https.line();
    assert!(failed(https).contains("in use"), "{line}");
    assert!(line.starts_with(&format!("https: cannot serve on {}: ", config.https_listen)));
    assert!(http_answers(plain).await);
    let kept = dir.files();
    assert!(!kept.is_empty());

    let https = server.https().expect("https is on");
    https.again().await;
    let errors = held_lines();
    let errors = errors.iter().filter(|(level, _)| *level == Level::Error);
    assert_eq!(errors.collect::<Vec<_>>(), [&(Level::Error, line)]);

    drop(taken);
    https.again().await;
    let (secure, certificate) = listening(standing(&server).1);
    assert_eq!(secure, config.https_listen);
    assert_eq!(certificate.notes, [] as [String; 0]);
    assert_eq!(dir.files(), kept);
    assert!(
        over_https(secure, "/", "", "")
            .await
            .contains("svolder-page")
    );
    assert_eq!(held_lines().last().unwrap().1, https.status().line());
    server.stop().await;
}

/// A key that is not the certificate's keeps https from opening and http up, in words that hold
/// nothing of the key; once the file is put right, a later try shows it.
#[tokio::test]
async fn a_bad_key_leaves_http_up_and_says_so() {
    hold_lines();
    let dir = Folder::new("bad-key");
    let (files, others) = (Folder::new("bad-key-files"), Folder::new("bad-key-others"));
    let config = own_files(both(), &files);
    let other = own_files(both(), &others);
    let file = |config: &WebConfig| config.https_key.clone().expect("a key");
    let right = std::fs::read(file(&config)).expect("a key");
    let wrong = std::fs::read(file(&other)).expect("a key");
    std::fs::write(file(&config), &wrong).expect("written");

    let server = started(&config, Arc::new(Unavailable), &dir).await;
    let (plain, https) = standing(&server);
    let why = failed(https);
    assert!(why.contains("does not belong to"), "{why}");
    assert!(http_answers(plain).await);
    let wrong = String::from_utf8(wrong).expect("a text");
    let secret = wrong.lines().find(|line| line.len() > 40).expect("a line");
    assert!(held_lines().iter().all(|(_, line)| !line.contains(secret)));

    std::fs::write(file(&config), right).expect("written");
    server.https().expect("https is on").again().await;
    let (_, certificate) = listening(standing(&server).1);
    assert_eq!(certificate.source, CertificateSource::Files);
    server.stop().await;
    assert_eq!(
        dir.files(),
        [] as [String; 0],
        "nothing is made beside the person's own"
    );
}

/// https beside a page of `config`, by a clock that says what `clock` holds, in seconds since 1970,
/// once it has tried to open.
async fn by_the_clock(config: WebConfig, dir: &Path, clock: &Arc<AtomicU64>) -> Arc<Https> {
    let clock = Arc::clone(clock);
    let web = web_with(config, Arc::new(Unavailable), None);
    let now = move || UNIX_EPOCH + Duration::from_secs(clock.load(Ordering::Relaxed));
    let https = Https::by(web, dir, Activity::default(), Arc::new(now));
    https.again().await;
    https
}

/// https beside a page of `config`, by the clock of this computer.
async fn beside(config: WebConfig, dir: &Path) -> Arc<Https> {
    by_the_clock(config, dir, &Arc::new(AtomicU64::new(today()))).await
}

/// The time of day, in seconds since 1970.
fn today() -> u64 {
    crate::web::auth::now_secs()
}

/// While the clock is before this build https waits without a certificate, and it opens by itself
/// within [`TRY_EVERY`] of the clock being set.
#[tokio::test(start_paused = true)]
async fn https_opens_by_itself_once_the_clock_is_set() {
    let dir = Folder::new("clock");
    let clock = Arc::new(AtomicU64::new(86_400));
    let https = by_the_clock(both(), &dir, &clock).await;
    let why = failed(https.status());
    assert!(why.contains("clock says 1970-01-02"), "{why}");
    tokio::time::sleep(TRY_EVERY * 3).await;
    assert_eq!(failed(https.status()), why);
    assert_eq!(dir.files(), [] as [String; 0]);
    clock.store(today(), Ordering::Relaxed);
    tokio::time::sleep(TRY_EVERY + Duration::from_secs(1)).await;
    listening(https.status());
    https.stop().await;
}

/// A certificate near its end is replaced within [`LOOK_EVERY`] of it, and the port stays open.
#[tokio::test(start_paused = true)]
async fn a_certificate_near_its_end_is_replaced_while_https_serves() {
    let dir = Folder::new("hourly");
    let clock = Arc::new(AtomicU64::new(today()));
    let https = by_the_clock(both(), &dir, &clock).await;
    let (addr, first) = listening(https.status());
    tokio::time::sleep(LOOK_EVERY + Duration::from_secs(1)).await;
    assert_eq!(listening(https.status()), (addr, first.clone()));
    clock.fetch_add(702 * 86_400, Ordering::Relaxed);
    tokio::time::sleep(LOOK_EVERY).await;
    let (still, next) = listening(https.status());
    assert_eq!(still, addr);
    assert!(next.last_day > first.last_day, "{next:?}");
    assert_ne!(next.fingerprints, first.fingerprints);
    https.stop().await;
}

/// Wait until a thread is at work on the certificates of `https`, or holds its turn.
async fn at_work(https: &Https) {
    let since = std::time::Instant::now();
    while https.turn.try_lock().is_ok() {
        assert!(since.elapsed() < SETUP_TIMEOUT, "nothing is at work");
        tokio::task::yield_now().await;
    }
}

/// Work on the certificates that takes too long is not waited for past [`SETUP_TIMEOUT`]: the state
/// says so, nobody starts another beside it, and what it comes to in the end is left out.
#[tokio::test(start_paused = true)]
async fn an_opening_that_takes_too_long_is_given_up_and_makes_nothing_later() {
    let dir = Folder::new("late");
    let clock = Arc::new(AtomicU64::new(0));
    let https = by_the_clock(both(), &dir, &clock).await;
    clock.store(today(), Ordering::Relaxed);
    let others = at_the_files();
    let trying = tokio::spawn({
        let https = Arc::clone(&https);
        async move { https.again().await }
    });
    at_work(&https).await;
    tokio::time::advance(SETUP_TIMEOUT + Duration::from_millis(1)).await;
    trying.await.expect("given up");
    assert_eq!(
        failed(https.status()),
        "the certificate was not ready within 5 s"
    );
    let before = tokio::time::Instant::now();
    https.again().await;
    assert_eq!(before.elapsed(), Duration::ZERO, "nobody waits for it");
    drop(others);
    drop(https.turn.lock().await);
    assert_eq!(dir.files(), [] as [String; 0]);
    https.again().await;
    listening(https.status());
    https.stop().await;
}

/// https that closes while its certificate is being made does not wait for that, and the
/// certificate is not made: nothing opens and nothing is written, then or at a later try.
#[tokio::test]
async fn https_that_closes_while_it_opens_leaves_nothing() {
    hold_lines();
    let dir = Folder::new("closing");
    let clock = Arc::new(AtomicU64::new(0));
    let https = by_the_clock(both(), &dir, &clock).await;
    clock.store(today(), Ordering::Relaxed);
    let lines = held_lines();
    let others = at_the_files();
    let trying = tokio::spawn({
        let https = Arc::clone(&https);
        async move { https.again().await }
    });
    at_work(&https).await;
    https.stop().await;
    trying.await.expect("ended");
    drop(others);
    drop(https.turn.lock().await);
    https.again().await;
    assert_eq!(dir.files(), [] as [String; 0]);
    failed(https.status());
    assert_eq!(
        held_lines(),
        lines,
        "a close that nobody asked about says nothing"
    );
}

/// Until its first try to open is over, https says that it is still opening, and has nothing to
/// renew.
#[tokio::test]
async fn https_that_has_not_tried_yet_says_that_it_is_opening() {
    let dir = Folder::new("opening");
    let web = web_with(both(), Arc::new(Unavailable), None);
    let https = Https::new(web, &dir, Activity::default());
    assert_eq!(failed(https.status()), "it is still opening");
    let refused = https.renew().await.expect_err("it does not serve");
    assert!(refused.ends_with(": it is still opening"), "{refused}");
    https.again().await;
    listening(https.status());
    https.stop().await;
}

/// `https`'s next look at its certificate, or its next try, on a task of its own.
fn trying(https: &Arc<Https>) -> JoinHandle<()> {
    let https = Arc::clone(https);
    tokio::spawn(async move { https.again().await })
}

/// A look at the certificate that takes too long changes nothing: https serves on, with the port it
/// has, and closes it when it stops.
#[tokio::test(start_paused = true)]
async fn a_look_that_takes_too_long_leaves_https_serving() {
    hold_lines();
    let dir = Folder::new("slow-look");
    let https = beside(both(), &dir).await;
    let (addr, shown) = listening(https.status());
    let others = at_the_files();
    let looking = trying(&https);
    at_work(&https).await;
    tokio::time::advance(SETUP_TIMEOUT + Duration::from_millis(1)).await;
    looking.await.expect("given up");
    assert_eq!(listening(https.status()), (addr, shown));
    let line = "https: a look at the certificate failed: it was not done within 5 s";
    assert_eq!(held_lines().last(), Some(&(Level::Warn, line.to_string())));
    drop(others);
    drop(https.turn.lock().await);
    tokio::time::resume();
    let page = over_https(addr, "/", "", "").await;
    assert!(page.starts_with("HTTP/1.1 200"), "{page}");
    https.stop().await;
    assert!(TcpStream::connect(addr).await.is_err());
}

/// A renewal that takes longer than the wait for it is answered as one that is still being made and
/// not as one that failed: the page shows the new certificate once it is there, and the log says so.
#[tokio::test(start_paused = true)]
async fn a_renewal_that_takes_too_long_is_said_to_go_on_and_does() {
    hold_lines();
    let dir = Folder::new("slow-renewal");
    let https = beside(both(), &dir).await;
    let (addr, first) = listening(https.status());
    let others = at_the_files();
    let renewing = tokio::spawn({
        let https = Arc::clone(&https);
        async move { https.renew().await }
    });
    at_work(&https).await;
    let lines = held_lines();
    tokio::time::advance(SETUP_TIMEOUT + Duration::from_millis(1)).await;
    let said = renewing.await.expect("answered").expect_err("not yet");
    for part in ["not ready within 5 s", "still being made", "svolderd's log"] {
        assert!(said.contains(part), "{said}");
    }
    assert_eq!(listening(https.status()), (addr, first.clone()));
    assert_eq!(held_lines(), lines);
    let second = tokio::select! {
        biased;
        said = https.renew() => said,
        () = tokio::task::yield_now() => panic!("a second one waits"),
    };
    assert_eq!(second, Err(BUSY.to_string()), "one at a time");
    drop(others);
    drop(https.turn.lock().await);
    let (still, next) = listening(https.status());
    assert_eq!(still, addr);
    assert_ne!(next.fingerprints, first.fingerprints);
    let line = format!("https: shows a new certificate, until {}", next.last_day);
    assert_eq!(held_lines().last(), Some(&(Level::Info, line)));
    https.stop().await;
}

/// A renewal the disk refuses leaves the certificate that is shown, and the log says why, since the
/// person may have been answered before it was known.
#[tokio::test]
async fn a_renewal_that_fails_says_so_in_the_log() {
    hold_lines();
    let dir = Folder::new("no-renewal");
    let state = dir.join("state");
    let https = beside(both(), &state).await;
    let before = https.status();
    std::fs::remove_dir_all(&state).expect("removed");
    std::fs::write(&state, "a file in the folder's place").expect("written");
    let why = https.renew().await.expect_err("nowhere to write it");
    assert_eq!(https.status(), before);
    let line = format!("https: shows no new certificate: {why}");
    assert_eq!(held_lines().last(), Some(&(Level::Warn, line)));
    https.stop().await;
}

/// Run `test` where one thread does all work that blocks, so that a test which holds it keeps
/// whatever comes after waiting. The clock stands still.
fn with_one_thread(test: impl Future<Output = ()>) {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .start_paused(true)
        .max_blocking_threads(1)
        .build()
        .expect("a runtime")
        .block_on(test);
}

/// https on a port of its own that was taken at its first try and is free now, in the middle of
/// binding it: https, its address, the try, and what lets the bind go on once it is dropped.
async fn in_the_middle_of_binding(
    dir: &Path,
) -> (
    Arc<Https>,
    SocketAddr,
    JoinHandle<()>,
    std::sync::mpsc::Sender<()>,
) {
    let taken = std::net::TcpListener::bind("127.0.0.1:0").expect("a free port");
    let addr = taken.local_addr().expect("an address");
    let config = WebConfig {
        https_listen: addr,
        ..both()
    };
    let https = beside(config, dir).await;
    assert!(failed(https.status()).contains("in use"));
    drop(taken);
    let others = at_the_files();
    let trying = trying(&https);
    at_work(&https).await;
    // It takes the thread after the look at the certificate, and the bind comes behind it.
    let (bind, held) = std::sync::mpsc::channel::<()>();
    tokio::task::spawn_blocking(move || held.recv());
    drop(others);
    let since = std::time::Instant::now();
    while https.settling.try_lock().is_ok() {
        assert!(
            since.elapsed() < SETUP_TIMEOUT,
            "it never comes to the bind"
        );
        tokio::task::yield_now().await;
    }
    (https, addr, trying, bind)
}

/// An address that cannot be bound in time is said to be what was slow, and a later try has it.
#[test]
fn an_address_that_takes_too_long_is_named_as_what_was_slow() {
    with_one_thread(async {
        let dir = Folder::new("slow-address");
        let (https, addr, trying, bind) = in_the_middle_of_binding(&dir).await;
        tokio::time::advance(SETUP_TIMEOUT + Duration::from_millis(1)).await;
        trying.await.expect("given up");
        assert_eq!(
            failed(https.status()),
            "the address could not be opened within 5 s"
        );
        drop(bind);
        https.again().await;
        assert_eq!(listening(https.status()).0, addr);
        https.stop().await;
    });
}

/// https that closes while its address is being bound waits for that: it never says that it listens,
/// and the port is free.
#[test]
fn https_that_closes_while_it_binds_leaves_the_port_free_and_says_nothing() {
    with_one_thread(async {
        hold_lines();
        let dir = Folder::new("closing-bind");
        let (https, addr, trying, bind) = in_the_middle_of_binding(&dir).await;
        let lines = held_lines();
        let stopping = tokio::spawn({
            let https = Arc::clone(&https);
            async move { https.stop().await }
        });
        for _ in 0..20 {
            tokio::task::yield_now().await;
        }
        assert!(!stopping.is_finished(), "the port is not free yet");
        drop(bind);
        stopping.await.expect("stopped");
        std::net::TcpListener::bind(addr).expect("the port is free");
        trying.await.expect("ended");
        assert_eq!(held_lines(), lines);
        failed(https.status());
    });
}

/// A page with no sign-in is not served over https beyond this computer, whatever let the setting
/// through.
#[tokio::test]
async fn https_without_a_sign_in_stays_on_this_computer() {
    let dir = Folder::new("open");
    let config = WebConfig {
        https_listen: "0.0.0.0:0".parse().unwrap(),
        ..both()
    };
    let https = beside(config, &dir).await;
    assert_eq!(
        failed(https.status()),
        "auth is \"none\" on an address that is not loopback"
    );
    https.stop().await;
}

/// Who comes over https counts among the web UI's clients.
#[tokio::test]
async fn a_client_over_https_is_counted() {
    let dir = Folder::new("counted");
    let activity = Activity::default();
    let server = counting(&both(), Arc::new(Unavailable), &dir, &activity).await;
    let (secure, _) = listening(standing(&server).1);
    assert_eq!(activity.snapshot().day, 0);
    over_https(secure, "/", "", "").await;
    assert_eq!(activity.snapshot().day, 1);
    server.stop().await;
}

/// With https on, the sign-in cookie of a page behind a proxy is kept to https by the proxy's word
/// alone, and the log says what the proxy has to send, without the address, which may hold a
/// password. An address that is https's own, or plain, or that a proxy serves while https is off,
/// needs no word.
#[tokio::test]
async fn a_page_behind_a_proxy_is_told_what_the_proxy_has_to_send() {
    let dir = Folder::new("proxied");
    let own = std::net::TcpListener::bind("127.0.0.1:0").expect("a free port");
    let port = own.local_addr().unwrap().port();
    drop(own);
    for (https, url, told) in [
        (true, "https://svolder.example/".to_string(), true),
        (
            true,
            "https://me:secret@svolder.example/amp/".to_string(),
            true,
        ),
        (true, format!("https://pi.lan:{}/", port ^ 1), true),
        (true, format!("https://pi.lan:{port}/"), false),
        (true, "http://pi.lan/".to_string(), false),
        (false, "https://svolder.example/".to_string(), false),
    ] {
        hold_lines();
        let config = WebConfig {
            https,
            https_listen: SocketAddr::from(([127, 0, 0, 1], port)),
            url: Some(url.clone()),
            ..both()
        };
        let server = started(&config, Arc::new(Unavailable), &dir).await;
        server.stop().await;
        let lines = held_lines();
        let mut about = lines
            .iter()
            .filter(|(_, line)| line.contains("`X-Forwarded-Proto: https`"));
        assert_eq!(about.next().is_some(), told, "{url}: {lines:?}");
        assert!(about.next().is_none(), "said once: {lines:?}");
        assert!(lines.iter().all(|(_, line)| !line.contains("secret")));
    }
}

/// A sign-in over a real https connection gives the cookie that is named for that door's port, and
/// it opens the page there and nothing on the http one.
#[tokio::test]
async fn the_loop_says_which_door_a_request_came_through() {
    let dir = Folder::new("doors");
    let config = WebConfig {
        auth: WebAuth::Token,
        token_file: Some(dir.secret("token", TOKEN)),
        ..both()
    };
    let server = started(&config, Arc::new(Unavailable), &dir).await;
    let (plain, https) = standing(&server);
    let (secure, _) = listening(https);
    let body = format!(r#"{{"token":"{TOKEN}"}}"#);
    let from = format!("Origin: https://{secure}\r\nX-Forwarded-Proto: http\r\n");
    let signed = over_https(secure, "/login", &from, &body).await;
    let name = format!("__Host-svolder_web_{}", secure.port());
    let set = signed
        .lines()
        .find_map(|line| line.strip_prefix("set-cookie: "))
        .unwrap_or_else(|| panic!("no cookie: {signed}"));
    assert!(set.starts_with(&format!("{name}=v1.")), "{set}");
    assert!(set.ends_with("; Path=/; Secure"), "{set}");
    let cookie = format!("Cookie: {}\r\n", set.split(';').next().unwrap());
    let there = over_https(secure, "/", &cookie, "").await;
    assert!(there.contains("id=\"svolder-page\""));
    let elsewhere = over_http(plain, "/", &cookie, "").await;
    assert!(elsewhere.contains("<title>Sign in"));
    let refused = over_https(
        secure,
        "/login",
        &format!("Origin: http://{secure}\r\n"),
        &body,
    )
    .await;
    assert!(refused.starts_with("HTTP/1.1 403"), "{refused}");
    server.stop().await;
}

/// A raise to the top over a real https connection climbs as one over http does: when it is
/// answered the device is about three quarters up, and not at the top.
#[tokio::test]
async fn a_raise_over_https_climbs() {
    let dac = fake_daemon("gungnir2-v2", "dac").await;
    let server = started(&both(), Arc::clone(&dac.fleet), &dac.dir.join("state")).await;
    let (secure, _) = listening(standing(&server).1);
    let from = format!("Origin: https://{secure}\r\n");
    let path = "/api/v1/devices/dac/volume";
    let low = over_https(secure, path, &from, r#"{"raw":20}"#).await;
    assert!(low.starts_with("HTTP/1.1 200"), "{low}");
    let raised = over_https(secure, path, &from, r#"{"raw":127}"#).await;
    assert!(raised.contains("\"climbing\""), "{raised}");
    let ask = Request::Get {
        device: None,
        key: "volume".to_string(),
    };
    let answer = dac.daemon.handle_from(Origin::Socket, ask).await;
    let Response::Value(volume) = answer else {
        panic!("no volume: {answer:?}");
    };
    let volume = volume.raw.as_i64().expect("a step");
    assert!((20..=95 + 14).contains(&volume), "{volume}");
    server.stop().await;
    dac.stop().await;
}

/// [`Https::renew`] shows a new certificate at once and keeps the port; https that is on and does
/// not serve refuses with the reason its state gives, and one whose certificate is the person's own
/// with that.
#[tokio::test]
async fn renewing_shows_a_new_certificate_or_says_why_not() {
    hold_lines();
    let dir = Folder::new("renew");
    let clock = Arc::new(AtomicU64::new(0));
    let https = by_the_clock(both(), &dir, &clock).await;
    let why = failed(https.status());
    let refused = https.renew().await.expect_err("it does not serve");
    assert!(refused.contains(&why), "{refused}");
    assert_eq!(dir.files(), [] as [String; 0]);

    clock.store(today(), Ordering::Relaxed);
    https.again().await;
    let (addr, first) = listening(https.status());
    assert_eq!(https.renew().await, Ok(()));
    let (still, next) = listening(https.status());
    assert_eq!(still, addr);
    assert_ne!(next.fingerprints, first.fingerprints);
    let line = format!("https: shows a new certificate, until {}", next.last_day);
    assert_eq!(held_lines().last(), Some(&(Level::Info, line)));
    https.stop().await;
    assert!(https.renew().await.is_err());

    let files = Folder::new("renew-files");
    let own = own_files(both(), &files);
    let https = by_the_clock(own, &dir, &clock).await;
    let refused = https.renew().await.expect_err("svolder renews its own");
    assert!(refused.contains("your own certificate"), "{refused}");
    https.stop().await;
}
