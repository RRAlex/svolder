// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use std::convert::Infallible;
use std::net::SocketAddr;

use http_body_util::{Full, StreamBody};
use hyper::body::{Bytes, Frame};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

use super::*;

/// An answer sent in parts.
pub(super) type Streamed =
    StreamBody<Pin<Box<dyn futures::Stream<Item = Result<Frame<Bytes>, Infallible>> + Send>>>;

/// A loop on a free loopback port answering every request with `ok`.
fn serve_ok() -> (SocketAddr, CancellationToken) {
    let listener = bind("127.0.0.1:0".parse().unwrap()).expect("a free port");
    let addr = listener.local_addr().unwrap();
    let stop = CancellationToken::new();
    let serve: Serve<Full<Bytes>> =
        Arc::new(|_| Box::pin(async { Response::new(Full::new(Bytes::from_static(b"ok"))) }));
    tokio::spawn(accept_loop(
        listener,
        None,
        serve,
        stop.clone(),
        "test",
        Activity::default(),
    ));
    (addr, stop)
}

/// A connection that sends nothing is closed once the header timeout has passed.
#[tokio::test]
async fn an_idle_connection_is_closed_after_the_header_timeout() {
    let (addr, stop) = serve_ok();
    let mut stream = TcpStream::connect(addr).await.unwrap();
    let started = std::time::Instant::now();
    let mut raw = Vec::new();
    tokio::time::timeout(HEADER_TIMEOUT * 2, stream.read_to_end(&mut raw))
        .await
        .expect("the server closed the idle connection")
        .ok();
    assert!(started.elapsed() >= HEADER_TIMEOUT - Duration::from_secs(1));
    stop.cancel();
}

/// A connection kept alive after its answer, and then idle, gives its slot back after the header
/// timeout: a browser's spare connections cannot hold the 64 slots.
#[tokio::test]
async fn an_idle_keep_alive_connection_is_closed_after_the_header_timeout() {
    let (addr, stop) = serve_ok();
    let mut stream = TcpStream::connect(addr).await.unwrap();
    stream
        .write_all(format!("GET / HTTP/1.1\r\nHost: {addr}\r\n\r\n").as_bytes())
        .await
        .unwrap();
    let mut head = vec![0u8; 512];
    let read = stream.read(&mut head).await.unwrap();
    let answer = String::from_utf8_lossy(&head[..read]).into_owned();
    assert!(answer.starts_with("HTTP/1.1 200"), "{answer}");
    assert!(answer.ends_with("ok"), "{answer}");
    let idle = std::time::Instant::now();
    let mut rest = Vec::new();
    tokio::time::timeout(HEADER_TIMEOUT * 2, stream.read_to_end(&mut rest))
        .await
        .expect("the server closed the kept-alive connection")
        .ok();
    assert!(rest.is_empty(), "{rest:?}");
    assert!(idle.elapsed() >= HEADER_TIMEOUT - Duration::from_secs(1));
    stop.cancel();
}

/// An answer that streams for longer than the header timeout (the web UI's events) is an
/// answer, not an idle connection: every part of it arrives.
#[tokio::test]
async fn a_long_answer_is_not_an_idle_connection() {
    let listener = bind("127.0.0.1:0".parse().unwrap()).expect("a free port");
    let addr = listener.local_addr().unwrap();
    let stop = CancellationToken::new();
    let serve: Serve<Streamed> = Arc::new(|_| {
        Box::pin(async {
            let ticks = futures::stream::unfold(0u32, |n| async move {
                if n == 7 {
                    return None;
                }
                tokio::time::sleep(Duration::from_secs(1)).await;
                Some((Ok(Frame::data(Bytes::from(format!("tick{n};")))), n + 1))
            });
            Response::new(StreamBody::new(Box::pin(ticks) as _))
        })
    });
    tokio::spawn(accept_loop(
        listener,
        None,
        serve,
        stop.clone(),
        "test",
        Activity::default(),
    ));
    let mut stream = TcpStream::connect(addr).await.unwrap();
    stream
        .write_all(
            format!("GET / HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n").as_bytes(),
        )
        .await
        .unwrap();
    let mut raw = Vec::new();
    tokio::time::timeout(Duration::from_secs(20), stream.read_to_end(&mut raw))
        .await
        .expect("the answer ended")
        .unwrap();
    let text = String::from_utf8_lossy(&raw);
    assert!(text.contains("tick0;") && text.contains("tick6;"), "{text}");
    stop.cancel();
}

/// A loop on a free loopback port, showing `shown`, that answers every request with the [`Door`] it
/// came in through and counts the requests that reach it.
pub(super) fn serve_doors(
    shown: Option<Shown>,
) -> (
    SocketAddr,
    CancellationToken,
    Arc<std::sync::atomic::AtomicUsize>,
) {
    let listener = bind("127.0.0.1:0".parse().unwrap()).expect("a free port");
    let addr = listener.local_addr().unwrap();
    let stop = CancellationToken::new();
    let reached = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let count = Arc::clone(&reached);
    let serve: Serve<Full<Bytes>> = Arc::new(move |request| {
        count.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let door = request.extensions().get::<Door>().copied();
        Box::pin(async move { Response::new(Full::new(Bytes::from(format!("{door:?}")))) })
    });
    tokio::spawn(accept_loop(
        listener,
        shown,
        serve,
        stop.clone(),
        "test",
        Activity::default(),
    ));
    (addr, stop, reached)
}

/// What a plain request to `addr`, which claims to have come over https, gets back.
pub(super) async fn plain(addr: SocketAddr) -> String {
    let mut stream = TcpStream::connect(addr).await.unwrap();
    let request = format!(
        "GET / HTTP/1.1\r\nHost: {addr}\r\nX-Forwarded-Proto: https\r\nConnection: close\r\n\r\n"
    );
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut raw = Vec::new();
    // A listener that closes with the request unread resets the connection, which is an answer too.
    tokio::time::timeout(HEADER_TIMEOUT * 2, stream.read_to_end(&mut raw))
        .await
        .expect("the server closed the connection")
        .ok();
    String::from_utf8_lossy(&raw).into_owned()
}

/// Each request of a plain listener carries its door: the address the listener is bound to, and not
/// encrypted, whatever the request itself says.
#[tokio::test]
async fn a_request_carries_the_door_it_came_in_through() {
    let (addr, stop, reached) = serve_doors(None);
    let answer = plain(addr).await;
    let door = Door {
        bound: addr,
        tls: false,
    };
    assert!(answer.starts_with("HTTP/1.1 200"), "{answer}");
    assert!(answer.ends_with(&format!("{:?}", Some(door))), "{answer}");
    assert_eq!(reached.load(std::sync::atomic::Ordering::SeqCst), 1);
    stop.cancel();
}

/// A listener that shows a certificate never has a request answered that did not come through the
/// handshake: a plain one does not reach the server behind it.
#[tokio::test]
async fn a_plain_request_never_reaches_the_server_of_a_tls_listener() {
    let pair = crate::web::certificate::tests::pair();
    let (_showing, shown) = tokio::sync::watch::channel(pair);
    let (addr, stop, reached) = serve_doors(Some(shown));
    let answer = plain(addr).await;
    assert!(!answer.contains("Door"), "{answer}");
    assert_eq!(reached.load(std::sync::atomic::Ordering::SeqCst), 0);
    stop.cancel();
}

/// A listener reads the pair shown for each connection it accepts: once another is shown, the next
/// connection takes that one, and nothing in the loop holds the earlier pair any more.
#[tokio::test]
async fn the_connection_after_a_swap_takes_the_pair_shown_then() {
    let first = crate::web::certificate::tests::pair();
    let earlier = Arc::downgrade(&first);
    let (showing, shown) = tokio::sync::watch::channel(first);
    let (addr, stop, _) = serve_doors(Some(shown));
    plain(addr).await;
    assert!(earlier.upgrade().is_some(), "the pair shown stays");
    showing.send_replace(crate::web::certificate::tests::pair());
    plain(addr).await;
    // The first connection's task may end a moment after its client sees the close.
    tokio::time::timeout(Duration::from_secs(1), async {
        while earlier.strong_count() > 0 {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .expect("nothing holds the earlier pair");
    stop.cancel();
}

#[test]
fn the_host_list_follows_the_address() {
    let hosts = |addr: &str, extra: &[&str]| {
        let extra: Vec<String> = extra.iter().map(|h| h.to_string()).collect();
        allowed_hosts(addr.parse().unwrap(), &extra)
    };
    assert_eq!(
        hosts("127.0.0.1:8737", &[]),
        ["127.0.0.1:8737", "localhost:8737", "[::1]:8737"]
    );
    assert_eq!(
        hosts("[::1]:9", &[]),
        ["[::1]:9", "localhost:9", "127.0.0.1:9"]
    );
    assert_eq!(hosts("192.168.1.5:8737", &[]), ["192.168.1.5:8737"]);
    assert_eq!(
        hosts("192.168.1.5:8737", &["mcp.home.lan"]),
        ["192.168.1.5:8737", "mcp.home.lan"]
    );
    assert!(hosts("0.0.0.0:8737", &[]).is_empty());
    assert!(hosts("[::]:8737", &[]).is_empty());
    assert_eq!(
        hosts("0.0.0.0:8737", &["mcp.home.lan"]),
        [
            "localhost:8737",
            "127.0.0.1:8737",
            "[::1]:8737",
            "mcp.home.lan"
        ]
    );
    // A client leaves a scheme's own port out of `Host`, so a name on 80, or on the 443 of a proxy
    // in front, is listed with no port, which matches any.
    assert_eq!(hosts("192.168.1.5:80", &[]), ["192.168.1.5"]);
    assert_eq!(hosts("[fe80::80]:80", &[]), ["[fe80::80]"]);
    assert_eq!(
        hosts(
            "127.0.0.1:80",
            &["media.lan:80", "media.lan:443", "tv.lan:8080"]
        ),
        [
            "127.0.0.1",
            "localhost",
            "[::1]",
            "media.lan",
            "tv.lan:8080"
        ]
    );
    // An IPv6 address with no brackets carries no port to leave out.
    assert_eq!(hosts("192.168.1.5:8737", &["fe80::80"])[1], "fe80::80");
    // The container's setup: a wildcard bind with only the loopback names listed is a list, not
    // the any-Host rule, so a request for another name (a rebinding page's) is refused.
    let container = hosts("0.0.0.0:8737", &["localhost", "127.0.0.1"]);
    assert!(!container.is_empty());
    assert!(container.iter().all(|h| !h.contains("evil")));
    assert!(container.contains(&"localhost".to_string()));
    assert!(container.contains(&"127.0.0.1".to_string()));
}

#[tokio::test]
async fn a_server_with_no_auth_is_refused_off_loopback_before_its_token_is_read() {
    let read = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let seen = read.clone();
    let wildcard: SocketAddr = "0.0.0.0:0".parse().unwrap();
    let err = prepare(STEP_LATE, wildcard, true, move || {
        seen.store(true, std::sync::atomic::Ordering::SeqCst);
        Ok(Some(()))
    })
    .await
    .expect_err("an open server off loopback is refused");
    assert_eq!(err, "auth is \"none\" on an address that is not loopback");
    assert!(
        !read.load(std::sync::atomic::Ordering::SeqCst),
        "the token was read"
    );
}

/// A loop on a free loopback port, showing `shown`, whose answer counts the connection, as a server
/// with no token does, or does not, as `pass` says.
pub(super) fn serve_counting(
    shown: Option<Shown>,
    pass: bool,
) -> (SocketAddr, CancellationToken, Activity) {
    let listener = bind("127.0.0.1:0".parse().unwrap()).expect("a free port");
    let addr = listener.local_addr().unwrap();
    let stop = CancellationToken::new();
    let activity = Activity::default();
    let serve: Serve<Full<Bytes>> = Arc::new(move |mut request| {
        let counted = request
            .extensions_mut()
            .remove::<crate::activity::Counted>()
            .expect("the loop hands each request its connection");
        if pass && request.headers().contains_key("x-pass") {
            counted.pass();
        }
        Box::pin(async { Response::new(Full::new(Bytes::from_static(b"ok"))) })
    });
    tokio::spawn(accept_loop(
        listener,
        shown,
        serve,
        stop.clone(),
        "test",
        activity.clone(),
    ));
    (addr, stop, activity)
}

/// A plain connection kept open after a request that passed.
async fn held(addr: SocketAddr) -> TcpStream {
    passed(TcpStream::connect(addr).await.unwrap(), addr).await
}

/// `stream`, a connection to `addr`, after a request on it that passed, its answer read.
pub(super) async fn passed<S: AsyncRead + AsyncWrite + Unpin>(
    mut stream: S,
    addr: SocketAddr,
) -> S {
    ask(&mut stream, addr, true).await;
    stream
}

/// One request on `stream`, carrying `x-pass` when `pass`, answered 200.
async fn ask<S: AsyncRead + AsyncWrite + Unpin>(stream: &mut S, addr: SocketAddr, pass: bool) {
    let mark = if pass { "x-pass: 1\r\n" } else { "" };
    stream
        .write_all(format!("GET / HTTP/1.1\r\nHost: {addr}\r\n{mark}\r\n").as_bytes())
        .await
        .unwrap();
    stream.flush().await.unwrap();
    let mut head = vec![0u8; 512];
    let read = stream.read(&mut head).await.unwrap();
    assert!(String::from_utf8_lossy(&head[..read]).starts_with("HTTP/1.1 200"));
}

/// `held`, two connections of one client that passed, read open 2 in `activity`, and 0 once they
/// close; the one client is seen.
pub(super) async fn open_until_they_close<S>(held: [S; 2], activity: &Activity) {
    tokio::time::timeout(Duration::from_secs(10), activity.until(|now| now.open == 2))
        .await
        .expect("both connections count");
    let now = activity.snapshot();
    assert_eq!((now.hour, now.day), (1, 1));
    drop(held);
    tokio::time::timeout(Duration::from_secs(10), activity.until(|now| now.open == 0))
        .await
        .expect("the closed connections stop counting");
    assert_eq!(activity.snapshot().day, 1);
}

/// Connections held open count for as long as they are.
#[tokio::test]
async fn held_connections_are_open_until_they_close() {
    let (addr, stop, activity) = serve_counting(None, true);
    open_until_they_close([held(addr).await, held(addr).await], &activity).await;
    stop.cancel();
}

/// A server that stops reads 0 open: its connections are aborted and their guards drop.
#[tokio::test]
async fn a_stopped_server_has_nothing_open() {
    let (addr, stop, activity) = serve_counting(None, true);
    let _held = held(addr).await;
    tokio::time::timeout(Duration::from_secs(10), activity.until(|now| now.open == 1))
        .await
        .expect("the connection counts");
    stop.cancel();
    tokio::time::timeout(Duration::from_secs(10), activity.until(|now| now.open == 0))
        .await
        .expect("a stop closes the count");
}

/// On one kept-alive connection a first request that fails and a second that passes count the
/// connection once, from the passing one.
#[tokio::test]
async fn a_keep_alive_connection_counts_from_the_request_that_passes() {
    let (addr, stop, activity) = serve_counting(None, true);
    let mut stream = TcpStream::connect(addr).await.unwrap();
    ask(&mut stream, addr, false).await;
    let before = activity.snapshot();
    assert_eq!((before.open, before.day), (0, 0));
    ask(&mut stream, addr, true).await;
    ask(&mut stream, addr, true).await;
    let after = activity.snapshot();
    assert_eq!((after.open, after.day), (1, 1));
    stop.cancel();
}

/// A request the server never passes leaves the connection uncounted.
#[tokio::test]
async fn a_connection_the_server_does_not_pass_is_not_counted() {
    let (addr, stop, activity) = serve_counting(None, false);
    let _held = held(addr).await;
    let now = activity.snapshot();
    assert_eq!((now.open, now.hour, now.day), (0, 0, 0));
    stop.cancel();
}

/// A pipe in memory lets its writer go on for every byte taken, so a write that waits is one of
/// which nothing was taken.
impl Untaken for tokio::io::DuplexStream {
    fn untaken(&self) -> usize {
        0
    }
}

/// One request sent on a connection to `serve` in memory, under the test's own clock: the client's
/// end of it, and the task of the server's.
async fn asked<B>(serve: Serve<B>) -> (tokio::io::DuplexStream, tokio::task::JoinHandle<()>)
where
    B: hyper::body::Body + Send + 'static,
    B::Data: Send,
    B::Error: Into<Box<dyn std::error::Error + Send + Sync>>,
{
    let (mut client, server) = tokio::io::duplex(4096);
    let counted = Activity::default().accepted(IpAddr::from([127, 0, 0, 1]));
    let door = Door {
        bound: ([127, 0, 0, 1], 0).into(),
        tls: false,
    };
    let served = tokio::spawn(connection(server, door, counted, serve));
    client
        .write_all(b"GET / HTTP/1.1\r\nHost: svolder\r\nConnection: close\r\n\r\n")
        .await
        .unwrap();
    (client, served)
}

/// Every request answered with `len` bytes of `x`.
fn answering(len: usize) -> Serve<Full<Bytes>> {
    Arc::new(move |_| {
        Box::pin(async move { Response::new(Full::new(Bytes::from(vec![b'x'; len]))) })
    })
}

/// A client that asks for more than the buffers on the way hold and never reads gives its slot
/// back.
#[tokio::test(start_paused = true)]
async fn a_client_that_never_reads_its_answer_is_let_go() {
    let started = tokio::time::Instant::now();
    let (_client, served) = asked(answering(1 << 20)).await;
    tokio::time::timeout(WRITE_TIMEOUT * 10, served)
        .await
        .expect("the server closed the connection")
        .unwrap();
    assert_eq!(started.elapsed().as_secs(), WRITE_TIMEOUT.as_secs());
}

/// A client that takes a little at a time, each well inside the limit, gets its whole answer,
/// however long that takes.
#[tokio::test(start_paused = true)]
async fn a_client_that_reads_slowly_gets_its_whole_answer() {
    const LONG: usize = 64 * 1024;
    let started = tokio::time::Instant::now();
    let (mut client, served) = asked(answering(LONG)).await;
    let mut taken = 0;
    let mut chunk = [0u8; 1024];
    loop {
        tokio::time::sleep(WRITE_TIMEOUT - Duration::from_secs(5)).await;
        match client.read(&mut chunk).await.unwrap() {
            0 => break,
            read => taken += chunk[..read].iter().filter(|b| **b == b'x').count(),
        }
    }
    assert_eq!(taken, LONG);
    assert!(started.elapsed() > WRITE_TIMEOUT * 10);
    served.await.unwrap();
}

/// An answer with nothing to send for longer than the limit (the events of a page where nothing
/// moves) is no stuck write: what comes after the silence arrives.
#[tokio::test(start_paused = true)]
async fn an_answer_that_falls_silent_is_kept() {
    let serve: Serve<Streamed> = Arc::new(|_| {
        Box::pin(async {
            let parts = futures::stream::unfold(0, |n| async move {
                let said = ["first;", "second;"].get(n)?;
                if n > 0 {
                    tokio::time::sleep(WRITE_TIMEOUT * 4).await;
                }
                Some((Ok(Frame::data(Bytes::from(*said))), n + 1))
            });
            Response::new(StreamBody::new(Box::pin(parts) as _))
        })
    });
    let (mut client, served) = asked(serve).await;
    let mut raw = String::new();
    client.read_to_string(&mut raw).await.unwrap();
    assert!(raw.contains("first;") && raw.contains("second;"), "{raw}");
    served.await.unwrap();
}
