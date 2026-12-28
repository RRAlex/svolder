// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The hardened HTTP/1 accept loop svolderd's two HTTP servers share, the MCP server and the web
//! UI, with its limits: [`MAX_CONNECTIONS`] connections at once, [`HEADER_TIMEOUT`] to send a
//! request head (and, on a connection kept alive, the next one), a [`MAX_HEAD_BYTES`] head,
//! [`WRITE_TIMEOUT`] for a client to take more of its answer, and [`SETUP_TIMEOUT`] for the token
//! and the bind; and the `Host` allow-list both check against. A listener with a certificate to show
//! speaks TLS ([`tls`]), its handshakes under the same limits.

use std::convert::Infallible;
use std::net::{IpAddr, SocketAddr};
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

use hyper::body::Incoming;
use hyper::service::service_fn;
use hyper::{Request, Response};
use hyper_util::rt::{TokioIo, TokioTimer};
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::net::TcpListener;
use tokio::task::JoinSet;
use tokio_util::sync::CancellationToken;

use crate::activity::{Activity, Counted};
use crate::log;
use crate::web::certificate::Shown;

/// How many connections are served at once; one more is closed as soon as it is accepted.
/// Idle connections count until the header timeout closes them, and ones that do not take their
/// answer until the write timeout does, so a client that opens this many keeps the server from
/// answering for up to [`HEADER_TIMEOUT`] at a time by sending nothing and [`WRITE_TIMEOUT`] by not
/// reading. On a listener that speaks TLS the first is up to twice [`HEADER_TIMEOUT`]: once for the
/// handshake and once for the first request after it. That is accepted, since the daemon's socket and
/// devices are not affected.
pub const MAX_CONNECTIONS: usize = 64;

/// The most of a request's head hyper buffers per connection, before the request is looked at.
pub const MAX_HEAD_BYTES: usize = 16 * 1024;

/// The longest the token's source and the bind may take. A source that blocks (a file on a
/// hung mount) fails the server that asked and is reported. The daemon's startup awaits each
/// HTTP server in turn before it accepts on its socket, so a client of the socket waits at most
/// this long for each of them, and once more for each of the two steps the web UI's https takes
/// while it is on (its certificate, its address).
pub const SETUP_TIMEOUT: Duration = Duration::from_secs(5);

/// How long a connection has to send its request line and headers; an idle one is closed then. On a
/// listener that speaks TLS the handshake has as long, from the moment the connection is accepted.
/// A cap per peer address is not needed on top: a connection that sends nothing costs a slot for
/// this long and nothing else, and the daemon's socket and devices do not share it.
pub const HEADER_TIMEOUT: Duration = Duration::from_secs(5);

/// How long a client may take nothing of an answer that waits for it; the connection is closed
/// then ([`stalling`]). A slow client that keeps reading is not held to it, however long its answer
/// takes, nor is an answer with nothing to send (the web UI's events).
pub const WRITE_TIMEOUT: Duration = Duration::from_secs(30);

/// What [`blocking`] says of a server whose token or address took too long.
pub const STEP_LATE: &str = "the step took longer than";

/// Run `work`, which may block, off the runtime's workers, giving up after [`SETUP_TIMEOUT`]. The
/// error of a wait that ran out is `late` with the time behind it, so `late` says what was not done:
/// `the certificate was not ready within`.
pub async fn blocking<T: Send + 'static>(
    late: &str,
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    match tokio::time::timeout(SETUP_TIMEOUT, tokio::task::spawn_blocking(work)).await {
        Ok(Ok(done)) => done,
        Ok(Err(_)) => Err("the step failed unexpectedly".to_string()),
        Err(_) => Err(format!("{late} {} s", SETUP_TIMEOUT.as_secs())),
    }
}

/// What a server needs before it can serve on `listen`: the token `token` reads, if the server
/// has one, and the address bound, all off the runtime's workers and under [`SETUP_TIMEOUT`].
/// `open` is a server with no auth at all, which is refused off a loopback address (the config
/// refuses it too; the gate holds it as well). `late` is [`blocking`]'s.
pub async fn prepare<T: Send + 'static>(
    late: &str,
    listen: SocketAddr,
    open: bool,
    token: impl FnOnce() -> Result<Option<T>, String> + Send + 'static,
) -> Result<(Option<T>, TcpListener), String> {
    blocking(late, move || {
        if open && !listen.ip().is_loopback() {
            return Err("auth is \"none\" on an address that is not loopback".to_string());
        }
        let token = token()?;
        let listener = bind(listen).map_err(|e| e.to_string())?;
        Ok((token, listener))
    })
    .await
}

/// Bind `addr` without waiting, so a start never blocks the daemon.
pub fn bind(addr: SocketAddr) -> std::io::Result<TcpListener> {
    let listener = std::net::TcpListener::bind(addr)?;
    listener.set_nonblocking(true)?;
    TcpListener::from_std(listener)
}

/// The `Host` values a request may carry: the address the server is bound to, with its port,
/// on a loopback address also `localhost` and both loopback literals, and the `hosts`
/// names of `[mcp]` or `[web]` (an entry without a port matches any port, as rmcp reads it).
/// A port a client leaves out of `Host` is left out here too ([`without_default_port`]).
///
/// An unspecified address (`0.0.0.0`, `::`) names no host a client would use, so with no
/// `hosts` every `Host` is let through there; the token, which the config requires off
/// loopback, is the check. With `hosts` set, a wildcard bind allows those names and the
/// loopback ones only.
pub fn allowed_hosts(bound: SocketAddr, hosts: &[String]) -> Vec<String> {
    let port = bound.port();
    let ip = bound.ip();
    if ip.is_unspecified() && hosts.is_empty() {
        return Vec::new();
    }
    let mut allowed = Vec::new();
    let mut add = |host: String| {
        let host = without_default_port(&host).to_string();
        if !allowed.contains(&host) {
            allowed.push(host);
        }
    };
    if !ip.is_unspecified() {
        add(authority(ip, port));
    }
    if ip.is_loopback() || ip.is_unspecified() {
        for name in ["localhost", "127.0.0.1", "[::1]"] {
            add(format!("{name}:{port}"));
        }
    }
    for host in hosts {
        add(host.clone());
    }
    allowed
}

/// `ip:port`, with an IPv6 address in brackets, as a `Host` header carries it.
fn authority(ip: IpAddr, port: u16) -> String {
    match ip {
        IpAddr::V4(ip) => format!("{ip}:{port}"),
        IpAddr::V6(ip) => format!("[{ip}]:{port}"),
    }
}

/// `host` without a port that is its scheme's own, which a client leaves out of the `Host` it
/// sends: 80, and 443 where a proxy in front does the TLS. An IPv6 address with no brackets
/// carries no port.
fn without_default_port(host: &str) -> &str {
    [":80", ":443"]
        .iter()
        .find_map(|port| host.strip_suffix(port))
        .filter(|name| !name.contains(':') || name.ends_with(']'))
        .unwrap_or(host)
}

/// What answers one request.
pub type Answer<B> = Pin<Box<dyn Future<Output = Response<B>> + Send>>;

/// The server behind the loop: one answer per request.
pub type Serve<B> = Arc<dyn Fn(Request<Incoming>) -> Answer<B> + Send + Sync>;

/// The listener a request came in through, which the loop puts in each request's extensions. A
/// server that has two reads here, and nowhere else, which of them it answers on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Door {
    /// the address the listener is bound to
    pub bound: SocketAddr,
    /// whether the connection is encrypted: decided by the listener, never by what a request says
    pub tls: bool,
}

/// Accept connections until `stop`, each served on a task of its own by `serve`. One past
/// [`MAX_CONNECTIONS`] is closed as soon as it is accepted; on the way out every connection still open
/// is aborted and waited for. `name` heads the log line of a failed accept.
///
/// With `shown`, the listener speaks TLS and nothing else: each connection makes its handshake with
/// the pair that is shown as it is accepted ([`encrypted`]), and keeps it when another takes its
/// place. Without, it speaks plain HTTP. The limits are each loop's own, so clients of one listener
/// take no place of another's.
///
/// Each request carries the listener's [`Door`] and its connection's [`Counted`] in its extensions.
/// The server takes the second out and calls `pass` once a request passes its check, so no handler
/// holds it past the connection and a connection that never passes is never counted. The peer's
/// address goes no further than the hash `activity` keeps.
pub async fn accept_loop<B>(
    listener: TcpListener,
    shown: Option<Shown>,
    serve: Serve<B>,
    stop: CancellationToken,
    name: &'static str,
    activity: Activity,
) where
    B: hyper::body::Body + Send + 'static,
    B::Data: Send,
    B::Error: Into<Box<dyn std::error::Error + Send + Sync>>,
{
    let door = match listener.local_addr() {
        Ok(bound) => Door {
            bound,
            tls: shown.is_some(),
        },
        Err(e) => {
            log::error(&format!(
                "{name}: the address it listens on is unknown: {e}"
            ));
            return;
        }
    };
    let mut handshakes = shown.map(Handshakes::new);
    let mut connections = JoinSet::new();
    loop {
        let accepted = tokio::select! {
            () = stop.cancelled() => break,
            accepted = listener.accept() => accepted,
        };
        let (stream, peer) = match accepted {
            Ok(accepted) => accepted,
            Err(e) => {
                // Out of descriptors, most likely: waiting is kinder than spinning.
                log::warn(&format!("{name}: accept failed: {e}"));
                tokio::time::sleep(Duration::from_millis(100)).await;
                continue;
            }
        };
        while connections.try_join_next().is_some() {}
        if connections.len() >= MAX_CONNECTIONS {
            continue;
        }
        let counted = activity.accepted(peer.ip());
        let serve = Arc::clone(&serve);
        match &mut handshakes {
            None => connections.spawn(connection(stream, door, counted, serve)),
            Some(handshakes) => {
                connections.spawn(encrypted(stream, handshakes.next(), door, counted, serve))
            }
        };
    }
    // Abort every connection still open and wait until each task has ended, so nothing is still
    // writing to a socket when the caller goes on.
    connections.shutdown().await;
}

/// Serve one plain connection: its requests on `stream`, whose client is given up on once it takes
/// nothing for [`WRITE_TIMEOUT`].
async fn connection<S, B>(stream: S, door: Door, counted: Counted, serve: Serve<B>)
where
    S: AsyncRead + AsyncWrite + Untaken + Unpin,
    B: hyper::body::Body + Send + 'static,
    B::Data: Send,
    B::Error: Into<Box<dyn std::error::Error + Send + Sync>>,
{
    requests(Stalling::new(stream, WRITE_TIMEOUT), door, counted, serve).await;
}

/// Serve the requests of one connection on `stream` until either side closes it or it outlasts a
/// limit; each carries `door` and `counted`. The limit on a client that takes nothing is the
/// stream's own.
async fn requests<S, B>(stream: S, door: Door, counted: Counted, serve: Serve<B>)
where
    S: AsyncRead + AsyncWrite + Unpin,
    B: hyper::body::Body + Send + 'static,
    B::Data: Send,
    B::Error: Into<Box<dyn std::error::Error + Send + Sync>>,
{
    let served = hyper::server::conn::http1::Builder::new()
        .timer(TokioTimer::new())
        .header_read_timeout(HEADER_TIMEOUT)
        .max_buf_size(MAX_HEAD_BYTES)
        .serve_connection(
            TokioIo::new(stream),
            service_fn(move |mut request| {
                request.extensions_mut().insert(door);
                request.extensions_mut().insert(counted.clone());
                let answer = serve(request);
                async move { Ok::<_, Infallible>(answer.await) }
            }),
        )
        .await;
    // A client that hung up mid-request is not worth a line.
    let _ = served;
}

mod stalling;
pub(crate) mod tls;
use stalling::{Stalling, Untaken};
use tls::{Handshakes, encrypted};

#[cfg(test)]
mod tests;
