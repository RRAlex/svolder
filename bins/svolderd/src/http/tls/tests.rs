// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use std::io;
use std::sync::atomic::Ordering;
use std::time::Duration;

use futures::StreamExt;
use hyper::body::Frame;
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::{SupportedKxGroup, WebPkiSupportedAlgorithms};
use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer, ServerName, UnixTime};
use rustls::{
    AlertDescription, ClientConfig, ClientConnection, DigitallySignedStruct, HandshakeKind,
    NamedGroup, SupportedProtocolVersion, version,
};
use tokio::io::{AsyncReadExt, AsyncWriteExt, DuplexStream};
use tokio::sync::{mpsc, watch};
use tokio::task::JoinHandle;
use tokio_rustls::TlsConnector;
use tokio_rustls::client::TlsStream;
use tokio_stream::wrappers::UnboundedReceiverStream;
use tokio_util::sync::CancellationToken;

use super::super::tests::{Streamed, open_until_they_close, passed, serve_counting, serve_doors};
use super::super::{MAX_CONNECTIONS, accept_loop, bind};
use super::aws_lc_rs::kx_group::{SECP256R1, SECP384R1, X25519, X25519MLKEM768};
use super::*;
use crate::activity::Activity;

/// A certificate for `localhost` with a new key of `kind`.
fn certified(kind: &'static rcgen::SignatureAlgorithm) -> Arc<CertifiedKey> {
    let key = rcgen::KeyPair::generate_for(kind).expect("a key");
    let certificate = rcgen::CertificateParams::new(vec!["localhost".to_string()])
        .and_then(|params| params.self_signed(&key))
        .expect("a certificate");
    let key = PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(key.serialize_der()));
    let provider = aws_lc_rs::default_provider();
    Arc::new(
        CertifiedKey::from_der(vec![certificate.der().clone()], key, &provider)
            .expect("the key is the certificate's"),
    )
}

/// A new pair, as svolder makes one: a P-384 certificate and an ML-DSA-65 one.
fn pair() -> Arc<Pair> {
    Arc::new(Pair {
        normal: certified(&rcgen::PKCS_ECDSA_P384_SHA384),
        quantum_proof: Some(certified(&rcgen::PKCS_ML_DSA_65)),
    })
}

/// Takes any certificate, as a person who goes on past the warning does, and checks that the server
/// holds its key.
#[derive(Debug)]
struct AnyCertificate {
    algorithms: WebPkiSupportedAlgorithms,
    schemes: Vec<SignatureScheme>,
}

impl ServerCertVerifier for AnyCertificate {
    fn verify_server_cert(
        &self,
        _: &CertificateDer<'_>,
        _: &[CertificateDer<'_>],
        _: &ServerName<'_>,
        _: &[u8],
        _: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        certificate: &CertificateDer<'_>,
        signed: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls12_signature(message, certificate, signed, &self.algorithms)
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        certificate: &CertificateDer<'_>,
        signed: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls13_signature(message, certificate, signed, &self.algorithms)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.schemes.clone()
    }
}

/// Every size of ML-DSA.
const ML_DSA: &[SignatureScheme] = &[
    SignatureScheme::ML_DSA_44,
    SignatureScheme::ML_DSA_65,
    SignatureScheme::ML_DSA_87,
];

/// A client that offers `groups`, the first of them with its key share, the sizes `ml_dsa` of
/// ML-DSA beside the usual signatures, and one version of TLS.
fn client(
    groups: &[&'static dyn SupportedKxGroup],
    ml_dsa: &[SignatureScheme],
    version: &'static SupportedProtocolVersion,
) -> ClientConfig {
    let provider = CryptoProvider {
        kx_groups: groups.to_vec(),
        ..aws_lc_rs::default_provider()
    };
    let algorithms = provider.signature_verification_algorithms;
    let mut schemes = algorithms.supported_schemes();
    schemes.retain(|scheme| !ML_DSA.contains(scheme) || ml_dsa.contains(scheme));
    ClientConfig::builder_with_provider(Arc::new(provider))
        .with_protocol_versions(&[version])
        .expect("a version of the provider's")
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(AnyCertificate {
            algorithms,
            schemes,
        }))
        .with_no_client_auth()
}

/// A client with everything a current browser has.
fn current() -> Arc<ClientConfig> {
    let groups: [&dyn SupportedKxGroup; 4] = [X25519MLKEM768, X25519, SECP256R1, SECP384R1];
    Arc::new(client(&groups, ML_DSA, &version::TLS13))
}

/// A handshake of `client` on `stream`.
async fn shake<S: AsyncRead + AsyncWrite + Unpin>(
    client: &Arc<ClientConfig>,
    stream: S,
) -> io::Result<TlsStream<S>> {
    let name = ServerName::try_from("localhost").expect("a name");
    TlsConnector::from(Arc::clone(client))
        .connect(name, stream)
        .await
}

/// A connection of `client` to `addr`, with its handshake done.
async fn dial(client: &Arc<ClientConfig>, addr: SocketAddr) -> io::Result<TlsStream<TcpStream>> {
    let stream = TcpStream::connect(addr).await?;
    tokio::time::timeout(HEADER_TIMEOUT, shake(client, stream))
        .await
        .expect("a handshake ends")
}

/// A connection to `addr` of a browser whose person has gone on past the warning.
pub(crate) async fn browser(addr: SocketAddr) -> TlsStream<TcpStream> {
    dial(&current(), addr).await.expect("a handshake")
}

/// Both ends of a connection over loopback: the client's and the server's.
async fn connected() -> (TcpStream, TcpStream) {
    let listener = bind("127.0.0.1:0".parse().unwrap()).expect("a free port");
    let addr = listener.local_addr().unwrap();
    let (client, server) = tokio::join!(TcpStream::connect(addr), listener.accept());
    (client.expect("a connection"), server.expect("its end").0)
}

/// Serve `stream` as the loop of a TLS listener bound to `bound` does, each request answered with
/// `ok`.
fn serve_encrypted(stream: TcpStream, bound: SocketAddr) -> JoinHandle<()> {
    let (_showing, shown) = watch::channel(pair());
    let tls = Handshakes::new(shown).next();
    let counted = Activity::default().accepted([127, 0, 0, 1].into());
    let door = Door { bound, tls: true };
    tokio::spawn(encrypted(
        stream,
        tls,
        door,
        counted,
        answering("ok".into()),
    ))
}

/// Serve `stream`, one in memory and so under the test's own clock, through a handshake that has
/// the header time from now on.
fn serve_shaken(stream: DuplexStream, serve: Serve<Full<Bytes>>) -> JoinHandle<()> {
    let (_showing, shown) = watch::channel(pair());
    let tls = Handshakes::new(shown).next();
    let until = Instant::now() + HEADER_TIMEOUT;
    let counted = Activity::default().accepted([127, 0, 0, 1].into());
    let door = Door {
        bound: ([127, 0, 0, 1], 0).into(),
        tls: true,
    };
    tokio::spawn(shaken(stream, tls, until, door, counted, serve))
}

/// Every request answered with `body`.
fn answering(body: Bytes) -> Serve<Full<Bytes>> {
    Arc::new(move |_| {
        let body = Full::new(body.clone());
        Box::pin(async { Response::new(body) })
    })
}

/// The first message of a handshake of `client`.
fn hello(client: &Arc<ClientConfig>) -> Vec<u8> {
    let mut hello = Vec::new();
    let name = ServerName::try_from("localhost").expect("a name");
    ClientConnection::new(Arc::clone(client), name)
        .expect("a client")
        .write_tls(&mut hello)
        .expect("a hello");
    hello
}

/// Ask for `path` on `stream`, as the last request of the connection.
async fn ask<S: AsyncWrite + Unpin>(stream: &mut S, path: &str) {
    let request = format!("GET {path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
    stream.write_all(request.as_bytes()).await.unwrap();
    stream.flush().await.unwrap();
}

/// What is still to come on `stream`, up to its end.
async fn rest<S: AsyncRead + Unpin>(stream: &mut S) -> String {
    let mut raw = Vec::new();
    tokio::time::timeout(HEADER_TIMEOUT * 2, stream.read_to_end(&mut raw))
        .await
        .expect("the server ends the connection")
        .expect("an orderly end");
    String::from_utf8_lossy(&raw).into_owned()
}

/// Read from `stream` until `what` has come.
async fn read_to<S: AsyncRead + Unpin>(stream: &mut S, what: &str) {
    let mut seen = Vec::new();
    let mut chunk = [0u8; 1024];
    while !String::from_utf8_lossy(&seen).contains(what) {
        let read = tokio::time::timeout(HEADER_TIMEOUT, stream.read(&mut chunk))
            .await
            .expect("the stream goes on")
            .expect("the connection stands");
        assert!(read > 0, "ended after {:?}", String::from_utf8_lossy(&seen));
        seen.extend_from_slice(&chunk[..read]);
    }
}

/// The certificate the server of `stream` showed.
fn certificate<S>(stream: &TlsStream<S>) -> &CertificateDer<'static> {
    let shown = stream.get_ref().1.peer_certificates().expect("one");
    assert_eq!(shown.len(), 1, "the certificate alone");
    &shown[0]
}

/// How the handshake of `stream` went.
fn kind<S>(stream: &TlsStream<S>) -> HandshakeKind {
    let kind = stream.get_ref().1.handshake_kind();
    kind.expect("a finished handshake")
}

/// Why a handshake was refused: the alert the server sent.
fn alert(refused: io::Result<TlsStream<TcpStream>>) -> AlertDescription {
    let error = refused.map(|_| ()).expect_err("the handshake is refused");
    match error.get_ref().and_then(|e| e.downcast_ref()) {
        Some(rustls::Error::AlertReceived(alert)) => *alert,
        other => panic!("no alert: {other:?} ({error})"),
    }
}

/// A request that came through a handshake carries the listener's door as an encrypted one, bound
/// where the listener is.
#[tokio::test]
async fn a_request_through_a_handshake_carries_an_encrypted_door() {
    let (_showing, shown) = watch::channel(pair());
    let (addr, stop, reached) = serve_doors(Some(shown));
    let mut stream = dial(&current(), addr).await.expect("a handshake");
    ask(&mut stream, "/").await;
    let answer = rest(&mut stream).await;
    let door = Door {
        bound: addr,
        tls: true,
    };
    assert!(answer.starts_with("HTTP/1.1 200"), "{answer}");
    assert!(answer.ends_with(&format!("{:?}", Some(door))), "{answer}");
    assert_eq!(reached.load(Ordering::SeqCst), 1);
    stop.cancel();
}

/// The key exchange is a post-quantum one wherever the client names it, even last, and the
/// certificate the quantum-proof one where the client takes ML-DSA-65, whatever other size of it a
/// client takes. A client with neither still gets in; one that has nothing but P-256 does not.
#[tokio::test]
async fn a_client_gets_the_best_it_offers() {
    let shown = pair();
    let normal = &shown.normal.cert[0];
    let quantum_proof = &shown.quantum_proof.as_ref().expect("one").cert[0];
    let (_showing, following) = watch::channel(Arc::clone(&shown));
    let (addr, stop, _) = serve_doors(Some(following));
    /// The key exchanges and the sizes of ML-DSA a client offers.
    type Offer<'a> = (&'a [&'static dyn SupportedKxGroup], &'a [SignatureScheme]);
    let offers: [(Offer<'_>, NamedGroup, &CertificateDer<'_>); 6] = [
        (
            (&[X25519MLKEM768, X25519, SECP256R1, SECP384R1], ML_DSA),
            NamedGroup::X25519MLKEM768,
            quantum_proof,
        ),
        (
            (
                &[X25519MLKEM768, X25519, SECP256R1, SECP384R1],
                &[SignatureScheme::ML_DSA_44, SignatureScheme::ML_DSA_87],
            ),
            NamedGroup::X25519MLKEM768,
            normal,
        ),
        (
            (&[X25519MLKEM768, X25519, SECP256R1, SECP384R1], &[]),
            NamedGroup::X25519MLKEM768,
            normal,
        ),
        (
            (&[X25519, SECP256R1, SECP384R1, X25519MLKEM768], &[]),
            NamedGroup::X25519MLKEM768,
            normal,
        ),
        ((&[X25519, SECP256R1], &[]), NamedGroup::X25519, normal),
        (
            (&[SECP384R1], &[SignatureScheme::ML_DSA_65]),
            NamedGroup::secp384r1,
            quantum_proof,
        ),
    ];
    for ((groups, ml_dsa), exchange, expected) in offers {
        let case = format!("{groups:?}, {ml_dsa:?}");
        let client = Arc::new(client(groups, ml_dsa, &version::TLS13));
        let mut stream = dial(&client, addr).await.expect(&case);
        let agreed = stream.get_ref().1.negotiated_key_exchange_group();
        assert_eq!(agreed.map(|group| group.name()), Some(exchange), "{case}");
        assert!(certificate(&stream) == expected, "{case}");
        ask(&mut stream, "/").await;
        assert!(
            rest(&mut stream).await.starts_with("HTTP/1.1 200"),
            "{case}"
        );
    }
    let p256 = Arc::new(client(&[SECP256R1], ML_DSA, &version::TLS13));
    assert_eq!(
        alert(dial(&p256, addr).await),
        AlertDescription::HandshakeFailure
    );
    stop.cancel();
}

/// A pair with no quantum-proof certificate shows its normal one to a client that takes ML-DSA too.
#[tokio::test]
async fn a_pair_with_one_certificate_shows_it_to_every_client() {
    let shown = Arc::new(Pair {
        normal: certified(&rcgen::PKCS_ECDSA_P384_SHA384),
        quantum_proof: None,
    });
    let (_showing, following) = watch::channel(Arc::clone(&shown));
    let (addr, stop, _) = serve_doors(Some(following));
    let stream = dial(&current(), addr).await.expect("a handshake");
    assert!(*certificate(&stream) == shown.normal.cert[0]);
    stop.cancel();
}

/// TLS 1.2 is refused by its name, and so is a client that speaks no HTTP/1.1; neither reaches the
/// server.
#[tokio::test]
async fn an_older_tls_and_another_protocol_are_refused() {
    let (_showing, shown) = watch::channel(pair());
    let (addr, stop, reached) = serve_doors(Some(shown));
    let older = Arc::new(client(&[SECP384R1, X25519], &[], &version::TLS12));
    assert_eq!(
        alert(dial(&older, addr).await),
        AlertDescription::ProtocolVersion
    );
    let mut http2 = client(&[X25519MLKEM768], ML_DSA, &version::TLS13);
    http2.alpn_protocols = vec![b"h2".to_vec()];
    assert_eq!(
        alert(dial(&Arc::new(http2.clone()), addr).await),
        AlertDescription::NoApplicationProtocol
    );
    assert_eq!(reached.load(Ordering::SeqCst), 0);
    http2.alpn_protocols.push(b"http/1.1".to_vec());
    let stream = dial(&Arc::new(http2), addr).await.expect("a handshake");
    let agreed = stream.get_ref().1.alpn_protocol();
    assert_eq!(agreed, Some(b"http/1.1".as_slice()));
    stop.cancel();
}

/// A plain request on a listener that speaks TLS gets the https link at once and the end of the
/// connection it asked to keep, with a page that loads nothing and is not kept, and nothing that
/// would send a browser there by itself or keep it from plain HTTP later.
#[tokio::test]
async fn plain_http_on_the_https_port_gets_the_link() {
    let (_showing, shown) = watch::channel(pair());
    let (addr, stop, reached) = serve_doors(Some(shown));
    let mut stream = TcpStream::connect(addr).await.expect("a connection");
    let asked = Instant::now();
    let request = format!("GET / HTTP/1.1\r\nHost: {addr}\r\nX-Forwarded-Proto: https\r\n\r\n");
    stream.write_all(request.as_bytes()).await.unwrap();
    let answer = rest(&mut stream).await;
    assert!(asked.elapsed() < HEADER_TIMEOUT / 2, "{answer}");
    let (head, page) = answer.split_once("\r\n\r\n").expect("a head");
    let head = head.to_ascii_lowercase();
    assert!(head.starts_with("http/1.1 400"), "{head}");
    for sent in [
        "content-type: text/html; charset=utf-8",
        "connection: close",
        "cache-control: no-store",
        "content-security-policy: default-src 'none'; base-uri 'none'; form-action 'none'; \
         frame-ancestors 'none'",
        "x-content-type-options: nosniff",
        "referrer-policy: no-referrer",
    ] {
        assert!(head.lines().any(|line| line == sent), "{sent} in {head}");
    }
    for never in ["location", "strict-transport-security", "set-cookie"] {
        assert!(!head.contains(never), "{head}");
    }
    assert!(
        page.contains(&format!("<a href=\"https://{addr}/\">https://{addr}/</a>")),
        "{page}"
    );
    assert_eq!(page.lines().count(), 1, "{page}");
    assert_eq!(reached.load(Ordering::SeqCst), 0);
    stop.cancel();
}

/// The link names the host and port the client asked for, with port 80 where it named none, and the
/// address the connection came in on where the request has no host that can stand in a page.
#[test]
fn the_link_is_where_the_client_can_reach_the_listener() {
    let link = |host: Option<&[u8]>, reached: &str| {
        let mut request = Request::new(());
        if let Some(host) = host {
            let host = HeaderValue::from_bytes(host).expect("a value");
            request.headers_mut().insert(header::HOST, host);
        }
        let page = https_link(&request, reached.parse().unwrap()).into_body();
        let page = futures::executor::block_on(http_body_util::BodyExt::collect(page));
        let page = String::from_utf8(page.unwrap().to_bytes().to_vec()).unwrap();
        let (_, link) = page.split_once("href=\"https://").expect("a link");
        let (link, _) = link.split_once("/\"").expect("its end");
        assert_eq!(page.matches(link).count(), 2, "{page}");
        link.to_string()
    };
    let here = "192.168.1.5:8739";
    for (host, expected) in [
        ("svolder.local:8739", "svolder.local:8739"),
        ("192.168.1.9:9000", "192.168.1.9:9000"),
        ("[fd00::1]:8739", "[fd00::1]:8739"),
        ("media.lan", "media.lan:80"),
        ("", here),
        (":8739", here),
        ("a b", here),
        ("me@media.lan:8739", here),
        ("media.lan/path", here),
        ("\"><script>alert(1)</script>", here),
        ("a&quot;b:1", here),
    ] {
        assert_eq!(link(Some(host.as_bytes()), here), expected, "{host}");
    }
    assert_eq!(link(Some(b"caf\xe9:8739"), here), here);
    assert_eq!(link(None, here), here);
    assert_eq!(link(None, "[::ffff:192.168.1.5]:8739"), here);
    assert_eq!(link(None, "[fd00::1]:8739"), "[fd00::1]:8739");
}

/// On a listener bound to every address, a request that names no host gets a link to the address its
/// client reached.
#[tokio::test]
async fn a_request_with_no_host_gets_the_address_it_reached() {
    let (mut client, server) = connected().await;
    let reached = client.peer_addr().unwrap();
    let served = serve_encrypted(server, ([0, 0, 0, 0], reached.port()).into());
    client.write_all(b"GET / HTTP/1.0\r\n\r\n").await.unwrap();
    let answer = rest(&mut client).await;
    let link = format!("<a href=\"https://{reached}/\">https://{reached}/</a>");
    assert!(answer.contains(&link), "{answer}");
    served.await.unwrap();
}

/// No answer waits for the client to acknowledge what was sent before it, which is the end of the
/// handshake for the first one.
#[tokio::test]
async fn an_encrypted_connection_holds_no_small_write_back() {
    let (client, server) = connected().await;
    let bound = client.peer_addr().unwrap();
    let server = server.into_std().unwrap();
    // The options are the socket's, so a second handle to it shows what the server sets.
    let socket = server.try_clone().unwrap();
    assert!(!socket.nodelay().unwrap(), "the system's own setting");
    let served = serve_encrypted(TcpStream::from_std(server).unwrap(), bound);
    let mut stream = shake(&current(), client).await.expect("a handshake");
    ask(&mut stream, "/").await;
    assert!(rest(&mut stream).await.ends_with("ok"));
    assert!(socket.nodelay().unwrap());
    served.await.unwrap();
}

/// Connections held open through the encryption count for as long as they are.
#[tokio::test]
async fn held_encrypted_connections_are_open_until_they_close() {
    let (_showing, shown) = watch::channel(pair());
    let (addr, stop, activity) = serve_counting(Some(shown), true);
    let client = current();
    let first = dial(&client, addr).await.expect("a handshake");
    let second = dial(&client, addr).await.expect("a handshake");
    let held = [passed(first, addr).await, passed(second, addr).await];
    open_until_they_close(held, &activity).await;
    stop.cancel();
}

/// Clients that say nothing, stop in the middle of their hello or in the middle of a plain request
/// hold their places among the listener's connections for the header time, and no longer.
#[tokio::test]
async fn silent_and_stalled_clients_hold_a_place_for_the_header_time() {
    let (_showing, shown) = watch::channel(pair());
    let (addr, stop, reached) = serve_doors(Some(shown));
    let client = current();
    let hello = hello(&client);
    let said: [&[u8]; 3] = [b"", &hello[..hello.len() / 2], b"GET / HTTP/1.1\r\nHost: a"];
    let started = Instant::now();
    let mut held = Vec::new();
    for place in 0..MAX_CONNECTIONS {
        let mut stream = TcpStream::connect(addr).await.expect("a connection");
        stream.write_all(said[place % said.len()]).await.unwrap();
        held.push(stream);
    }
    dial(&client, addr)
        .await
        .map(|_| ())
        .expect_err("no place is left");
    assert!(started.elapsed() < HEADER_TIMEOUT, "closed at once");
    for (place, mut stream) in held.into_iter().enumerate() {
        let mut raw = Vec::new();
        tokio::time::timeout_at(started + HEADER_TIMEOUT * 2, stream.read_to_end(&mut raw))
            .await
            .unwrap_or_else(|_| panic!("client {place} is closed"))
            .ok();
        assert!(started.elapsed() >= HEADER_TIMEOUT - Duration::from_secs(1));
    }
    let mut stream = dial(&client, addr).await.expect("places are free again");
    ask(&mut stream, "/").await;
    assert!(rest(&mut stream).await.starts_with("HTTP/1.1 200"));
    assert_eq!(reached.load(Ordering::SeqCst), 1);
    stop.cancel();
}

/// The header time runs from the start of the connection: a client that says nothing for most of it
/// and then half a hello, or half a plain request, gets no more of it.
#[tokio::test(start_paused = true)]
async fn a_client_that_speaks_late_gets_no_more_time() {
    let hello = hello(&current());
    let said: [&[u8]; 2] = [&hello[..hello.len() / 2], b"GET / HTTP/1.1\r\nHost: a"];
    for said in said {
        let (mut client, server) = connected().await;
        let bound = client.peer_addr().unwrap();
        let started = Instant::now();
        let served = serve_encrypted(server, bound);
        tokio::time::sleep(HEADER_TIMEOUT - Duration::from_secs(1)).await;
        assert!(!served.is_finished());
        client.write_all(said).await.unwrap();
        served.await.unwrap();
        assert_eq!(started.elapsed().as_secs(), HEADER_TIMEOUT.as_secs());
    }
}

/// A finished handshake is followed by a header time of its own for the first request, so a client
/// that ends the one late and never sends the other holds its place for nearly two.
#[tokio::test(start_paused = true)]
async fn a_late_handshake_leaves_the_first_request_its_time() {
    const LATE: Duration = Duration::from_secs(4);
    let (near, far): (DuplexStream, DuplexStream) = tokio::io::duplex(4096);
    let started = Instant::now();
    let served = serve_shaken(far, answering("ok".into()));
    tokio::time::sleep(LATE).await;
    let _silent = shake(&current(), near).await.expect("a handshake");
    served.await.unwrap();
    assert_eq!(
        started.elapsed().as_secs(),
        (LATE + HEADER_TIMEOUT).as_secs()
    );
}

/// A swapped pair is what every connection after it is shown, also one of a client that could
/// resume its session with the earlier pair, and an event stream that is open goes on.
#[tokio::test]
async fn a_swapped_pair_serves_new_connections_and_drops_no_open_stream() {
    let listener = bind("127.0.0.1:0".parse().unwrap()).expect("a free port");
    let addr = listener.local_addr().unwrap();
    let stop = CancellationToken::new();
    let (events, coming) = mpsc::unbounded_channel::<&'static str>();
    let coming = std::sync::Mutex::new(Some(coming));
    let serve: Serve<Streamed> = Arc::new(move |request| {
        let events = match request.uri().path() {
            "/events" => coming.lock().unwrap().take(),
            _ => None,
        };
        let parts = match events {
            Some(events) => UnboundedReceiverStream::new(events).boxed(),
            None => futures::stream::iter(["ok"]).boxed(),
        };
        let parts = parts.map(|part| Ok(Frame::data(Bytes::from(part))));
        Box::pin(async { Response::new(Streamed::new(Box::pin(parts) as _)) })
    });
    let (first, second) = (pair(), pair());
    let (showing, shown) = watch::channel(Arc::clone(&first));
    tokio::spawn(accept_loop(
        listener,
        Some(shown),
        serve,
        stop.clone(),
        "test",
        Activity::default(),
    ));
    let client = current();
    let quantum_proof = |pair: &Pair| pair.quantum_proof.as_ref().expect("one").cert[0].clone();

    let mut open = dial(&client, addr).await.expect("a handshake");
    ask(&mut open, "/events").await;
    events.send("one;").unwrap();
    read_to(&mut open, "one;").await;
    assert_eq!(kind(&open), HandshakeKind::Full);

    // The returning client resumes its session, so this test would see one resumed after the swap.
    let mut again = dial(&client, addr).await.expect("a handshake");
    assert_eq!(kind(&again), HandshakeKind::Resumed);
    ask(&mut again, "/").await;
    assert!(rest(&mut again).await.contains("ok"));

    showing.send_replace(Arc::clone(&second));
    for expected in [HandshakeKind::Full, HandshakeKind::Resumed] {
        let mut new = dial(&client, addr).await.expect("a handshake");
        assert_eq!(kind(&new), expected);
        assert!(*certificate(&new) == quantum_proof(&second));
        ask(&mut new, "/").await;
        assert!(rest(&mut new).await.contains("ok"));
    }

    events.send("two;").unwrap();
    read_to(&mut open, "two;").await;
    assert!(*certificate(&open) == quantum_proof(&first));
    drop(events);
    rest(&mut open).await;
    stop.cancel();
}

/// A client that asks for more than the buffers on the way hold and never reads gives its place
/// back through the encryption too, after the time a plain one does.
#[tokio::test(start_paused = true)]
async fn a_client_that_never_reads_its_encrypted_answer_is_let_go() {
    let (near, far): (DuplexStream, DuplexStream) = tokio::io::duplex(4096);
    let served = serve_shaken(far, answering(vec![b'x'; 1 << 20].into()));
    let mut stream = shake(&current(), near).await.expect("a handshake");
    let started = Instant::now();
    ask(&mut stream, "/").await;
    tokio::time::timeout(WRITE_TIMEOUT * 10, served)
        .await
        .expect("the server closed the connection")
        .unwrap();
    assert_eq!(started.elapsed().as_secs(), WRITE_TIMEOUT.as_secs());
}
