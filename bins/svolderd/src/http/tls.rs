// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The encrypted side of the accept loop: which certificate a client is shown, what its handshake
//! may agree on, and the one line a client that speaks plain HTTP to such a listener gets.
//!
//! TLS 1.3 alone, which every browser the web UI supports has and ML-DSA needs, with a post-quantum
//! key exchange wherever the client offers one, and HTTP/1.1 as the only protocol inside.

use std::net::SocketAddr;
use std::sync::Arc;

use http_body_util::Full;
use hyper::body::Bytes;
use hyper::header::{self, HeaderValue};
use hyper::http::uri::Authority;
use hyper::{Request, Response, StatusCode};
use rustls::crypto::{CryptoProvider, aws_lc_rs};
use rustls::server::{ClientHello, ResolvesServerCert};
use rustls::sign::CertifiedKey;
use rustls::{ServerConfig, SignatureScheme};
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::net::TcpStream;
use tokio::time::{Instant, timeout_at};
use tokio_rustls::TlsAcceptor;

use super::stalling::{Stalling, Untaken};
use super::{Door, HEADER_TIMEOUT, Serve, WRITE_TIMEOUT, authority, connection, requests};
use crate::activity::Counted;
use crate::web::certificate::{Pair, Shown};

/// The first byte of every TLS connection: a record that carries a handshake message. No HTTP
/// request starts with it.
const HANDSHAKE_RECORD: u8 = 0x16;

/// The port a client means whose `Host` names none, having spoken plain HTTP.
const HTTP_PORT: u16 = 80;

/// What the connections of one listener make their handshakes with: the pair shown now, in the
/// config made for it.
pub(super) struct Handshakes {
    shown: Shown,
    /// The pair of the last connection and its config.
    made: Option<(Arc<Pair>, TlsAcceptor)>,
}

impl Handshakes {
    pub(super) fn new(shown: Shown) -> Self {
        Handshakes { shown, made: None }
    }

    /// What the next connection makes its handshake with.
    ///
    /// Connections share a config, and with it the sessions a returning client resumes, for as long
    /// as the same pair is shown. A swapped pair gets a config of its own: a resumed session is not
    /// shown a certificate, so one that outlived its pair would go on under the earlier one.
    pub(super) fn next(&mut self) -> TlsAcceptor {
        let pair = Arc::clone(&self.shown.borrow());
        match &self.made {
            Some((made_for, tls)) if Arc::ptr_eq(made_for, &pair) => tls.clone(),
            _ => {
                let tls = TlsAcceptor::from(Arc::new(config(Arc::clone(&pair))));
                self.made = Some((pair, tls.clone()));
                tls
            }
        }
    }
}

/// The TLS settings of a listener while it shows `pair`.
fn config(pair: Arc<Pair>) -> ServerConfig {
    use aws_lc_rs::kx_group::{SECP384R1, X25519, X25519MLKEM768};
    let provider = CryptoProvider {
        kx_groups: vec![X25519MLKEM768, SECP384R1, X25519],
        ..aws_lc_rs::default_provider()
    };
    let mut config = ServerConfig::builder_with_provider(Arc::new(provider))
        .with_protocol_versions(&[&rustls::version::TLS13])
        .expect("the provider has what TLS 1.3 needs")
        .with_no_client_auth()
        .with_cert_resolver(Arc::new(Chooser(pair)));
    config.alpn_protocols = vec![b"http/1.1".to_vec()];
    config
}

/// Chooses between the certificates of a pair by what a client's hello offers.
#[derive(Debug)]
struct Chooser(Arc<Pair>);

impl ResolvesServerCert for Chooser {
    /// The quantum-proof certificate for a client that takes ML-DSA-65, the normal one for any
    /// other and while there is no quantum-proof one.
    fn resolve(&self, hello: ClientHello<'_>) -> Option<Arc<CertifiedKey>> {
        let offered = hello
            .signature_schemes()
            .contains(&SignatureScheme::ML_DSA_65);
        let quantum_proof = self.0.quantum_proof.as_ref().filter(|_| offered);
        Some(Arc::clone(quantum_proof.unwrap_or(&self.0.normal)))
    }
}

/// Serve one connection of a listener that speaks TLS: the handshake with `tls`, within
/// [`HEADER_TIMEOUT`] of the connection being accepted, and then its requests as [`connection`]
/// serves them.
///
/// `serve` is reached through a finished handshake only. A client that says nothing or stops halfway
/// is closed; one that speaks plain HTTP here gets one line with the https link before it is
/// ([`https_link`]), and its request never reaches the server.
pub(super) async fn encrypted<B>(
    stream: TcpStream,
    tls: TlsAcceptor,
    door: Door,
    counted: Counted,
    serve: Serve<B>,
) where
    B: hyper::body::Body + Send + 'static,
    B::Data: Send,
    B::Error: Into<Box<dyn std::error::Error + Send + Sync>>,
{
    let until = Instant::now() + HEADER_TIMEOUT;
    let mut first = [0u8];
    let Ok(Ok(1)) = timeout_at(until, stream.peek(&mut first)).await else {
        return;
    };
    if first[0] == HANDSHAKE_RECORD {
        // The handshake ends with a small write of the server's own: the tickets a client resumes
        // its session with. The system would hold the first answer back until the client
        // acknowledges them, which clients put off by some 40 ms. A connection that is refused the
        // option works all the same.
        let _ = stream.set_nodelay(true);
        shaken(stream, tls, until, door, counted, serve).await;
        return;
    }
    let plain = Door { tls: false, ..door };
    let reached = stream.local_addr().unwrap_or(door.bound);
    let told: Serve<Full<Bytes>> = Arc::new(move |request| {
        let answer = https_link(&request, reached);
        Box::pin(async move { answer })
    });
    // One short answer and the end of the connection, all of it within the header time.
    let _ = timeout_at(until, connection(stream, plain, counted, told)).await;
}

/// The handshake on `stream`, done by `until`, and the requests that come through it. The limit on a
/// client that takes nothing stands under the encryption, where what it has taken can be seen.
async fn shaken<S, B>(
    stream: S,
    tls: TlsAcceptor,
    until: Instant,
    door: Door,
    counted: Counted,
    serve: Serve<B>,
) where
    S: AsyncRead + AsyncWrite + Untaken + Unpin,
    B: hyper::body::Body + Send + 'static,
    B::Data: Send,
    B::Error: Into<Box<dyn std::error::Error + Send + Sync>>,
{
    let handshake = tls.accept(Stalling::new(stream, WRITE_TIMEOUT));
    // A client whose handshake fails is told why in TLS's own words, and is not worth a line.
    if let Ok(Ok(stream)) = timeout_at(until, handshake).await {
        requests(stream, door, counted, serve).await;
    }
}

/// The answer to a plain HTTP request on a listener that speaks TLS: the address to open instead,
/// as a link. It is the host and port the client itself asked for, since those are the ones that
/// reach this listener from where it is; `reached`, the address the connection came in on, stands
/// in when the request names none that can be used. It is no redirect, and nothing else of the
/// request is looked at.
fn https_link<B>(request: &Request<B>, reached: SocketAddr) -> Response<Full<Bytes>> {
    let asked = request
        .headers()
        .get(header::HOST)
        .and_then(|host| host.to_str().ok())
        .and_then(asked_for)
        .unwrap_or_else(|| authority(reached.ip().to_canonical(), reached.port()));
    let page = format!(
        "<!doctype html><html lang=\"en\"><meta charset=\"utf-8\">\
         <meta name=\"viewport\" content=\"width=device-width\"><title>https</title>\
         <p>This address needs https: <a href=\"https://{asked}/\">https://{asked}/</a></p></html>\n"
    );
    let mut answer = Response::new(Full::new(Bytes::from(page)));
    *answer.status_mut() = StatusCode::BAD_REQUEST;
    for (name, value) in [
        (header::CONTENT_TYPE, "text/html; charset=utf-8"),
        (header::CACHE_CONTROL, "no-store"),
        (header::CONNECTION, "close"),
        (
            header::CONTENT_SECURITY_POLICY,
            "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
        ),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        (header::REFERRER_POLICY, "no-referrer"),
    ] {
        answer
            .headers_mut()
            .insert(name, HeaderValue::from_static(value));
    }
    answer
}

/// `host:port` of the `Host` a plain HTTP client sent, with the port it left out, or nothing when it
/// is not a name or an address. Only characters that stand for themselves in a link and in a page
/// are let through.
fn asked_for(host: &str) -> Option<String> {
    let harmless = |c: char| c.is_ascii_alphanumeric() || ".-_:[]".contains(c);
    if !host.chars().all(harmless) {
        return None;
    }
    let asked: Authority = host.parse().ok()?;
    let port = asked.port_u16().unwrap_or(HTTP_PORT);
    (!asked.host().is_empty()).then(|| format!("{}:{port}", asked.host()))
}

#[cfg(test)]
pub(crate) mod tests;
