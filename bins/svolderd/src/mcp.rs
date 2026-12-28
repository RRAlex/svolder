// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The MCP server: the Model Context Protocol (revision 2026-07-28, stateless) over plain
//! HTTP, on `/mcp`, in a task beside the device actors.
//!
//! Every request meets, in order: the [`McpAuth`] check (a bearer token, unless `[mcp] auth`
//! is `none` on a loopback address), the path, the body (at most [`MAX_BODY`], within
//! [`HEADER_TIMEOUT`]) and then rmcp's streamable-HTTP service, which
//! checks the `Host` header against the address the server listens on and the `Origin` header
//! against `[mcp] origins`, caps the body, and answers JSON-RPC. A request that fails the
//! first check is answered 401 with nothing in the body, so it learns nothing, not even which
//! paths exist.
//!
//! The accept loop, with its connection and header limits, is [`crate::http`]'s.
//!
//! The listener never stops the daemon: an address that cannot be bound, or a token that
//! cannot be had, leaves a server in the failed state that `version` reports and a reload
//! tries again. The token is never logged, printed or put in a status.
//!
//! - [`tools`]: the tools the server offers, for the devices, the computer's sound and the scenes.

use std::convert::Infallible;
use std::net::SocketAddr;
use std::sync::Arc;

use http_body_util::{BodyExt, Empty, Full, LengthLimitError, Limited};
use hyper::body::{Bytes, Incoming};
use hyper::header::{AUTHORIZATION, HeaderMap, WWW_AUTHENTICATE};
use hyper::{Request, Response, StatusCode};
use rmcp::transport::streamable_http_server::session::never::NeverSessionManager;
use rmcp::transport::streamable_http_server::{StreamableHttpServerConfig, StreamableHttpService};
use svolder_ipc::McpStatus;
use svolder_ipc::config::{McpAuth as AuthKind, McpConfig};
use svolder_ipc::token::{self, Store};
use tokio::net::TcpListener;
use tokio_util::sync::CancellationToken;

use crate::activity::{Activity, Counted};
use crate::fleet::Fleet;
#[cfg(test)]
use crate::http::bind;
use crate::http::{self, HEADER_TIMEOUT, Serve, allowed_hosts};
use crate::http_slot::{Key, Refresher, Running, Server, TokenAt, ready};
use crate::log;

pub mod tools;
use tools::{Floors, Handler, Tools};

/// The path the server answers on.
const PATH: &str = "/mcp";

/// The largest request body, in bytes. A tool call is a few hundred.
const MAX_BODY: usize = 64 * 1024;

/// The longest an `Authorization` header may be before it is refused unread: the token compare
/// takes time in proportion to the longer of the two values, so an attacker's length is capped.
const MAX_AUTHORIZATION: usize = 512;

// A token the header cap could not carry would never authenticate.
const _: () = assert!(token::MAX_TOKEN_LEN + "Bearer ".len() <= MAX_AUTHORIZATION);

/// The decision on who may send a request. The server asks it once per request, before the
/// request is read any further; a different way of proving identity (a token from an external
/// single sign-on, say) is another implementation of it.
pub trait McpAuth: Send + Sync + 'static {
    /// Whether a request carrying `headers` may go on to the server.
    fn allows(&self, headers: &HeaderMap) -> bool;
}

/// The token as `Authorization: Bearer <token>`.
impl McpAuth for Key {
    fn allows(&self, headers: &HeaderMap) -> bool {
        // Exactly one credential: with several, which one a proxy or this server reads first
        // would decide, and nothing legitimate sends more.
        let mut credentials = headers.get_all(AUTHORIZATION).iter();
        let (Some(value), None) = (credentials.next(), credentials.next()) else {
            return false;
        };
        if value.len() > MAX_AUTHORIZATION {
            return false;
        }
        let Ok(text) = value.to_str() else {
            return false;
        };
        let Some((scheme, given)) = text.split_once(' ') else {
            return false;
        };
        if !scheme.eq_ignore_ascii_case("bearer") {
            return false;
        }
        self.matches(given)
    }
}

/// No check at all, for `auth = "none"`, which the config accepts only on a loopback address.
struct NoAuth;

impl McpAuth for NoAuth {
    fn allows(&self, _headers: &HeaderMap) -> bool {
        true
    }
}

/// What a server is started over besides its config and its check: the fleet its tools reach, the
/// volume floors it keeps and the counts it records its clients in.
struct Wiring {
    fleet: Arc<dyn Fleet>,
    floors: Arc<Floors>,
    activity: Activity,
}

/// The daemon's end of the MCP server `[mcp]` describes: serving, or failed to start.
pub struct McpServer {
    config: McpConfig,
    /// What serves, with the token the server compares against when `auth = "token"`, or why
    /// nothing does.
    state: Result<Running<Option<Arc<Key>>>, String>,
}

impl McpServer {
    /// Start the server `config` describes. A token that cannot be had or an address that
    /// cannot be bound is logged (without the token) and leaves the server failed.
    ///
    /// The token is read and the address bound off the runtime's workers and under
    /// [`http::SETUP_TIMEOUT`], so a source that blocks fails only this server.
    pub async fn start(
        config: &McpConfig,
        fleet: Arc<dyn Fleet>,
        floors: Arc<Floors>,
        activity: Activity,
    ) -> McpServer {
        let ready = ready("mcp", config.listen, token_at(config)).await;
        let state = ready.and_then(|(token, listener)| {
            let key = token.map(|token| Arc::new(Key::new(&token)));
            let auth: Arc<dyn McpAuth> = match &key {
                None => Arc::new(NoAuth),
                Some(key) => Arc::clone(key) as Arc<dyn McpAuth>,
            };
            let wiring = Wiring {
                fleet,
                floors,
                activity,
            };
            McpServer::launch(config, listener, auth, key, wiring, None)
        });
        McpServer::over(config, state)
    }

    /// Start the server with `auth` as its check: bind the address and spawn the accept loop.
    #[cfg(test)]
    fn start_with(
        config: &McpConfig,
        auth: Arc<dyn McpAuth>,
        token: Option<Arc<Key>>,
    ) -> Result<McpServer, String> {
        McpServer::start_counting(config, auth, token, Activity::default())
    }

    /// [`McpServer::start_with`] counting its clients in `activity`.
    #[cfg(test)]
    fn start_counting(
        config: &McpConfig,
        auth: Arc<dyn McpAuth>,
        token: Option<Arc<Key>>,
        activity: Activity,
    ) -> Result<McpServer, String> {
        let listener = bind(config.listen).map_err(|e| e.to_string())?;
        let wiring = Wiring {
            fleet: Arc::new(crate::fleet::Unavailable),
            floors: Arc::default(),
            activity,
        };
        let state = McpServer::launch(config, listener, auth, token, wiring, None)?;
        Ok(McpServer::over(config, Ok(state)))
    }

    /// Serve on `listener`. `inner` stands in for rmcp's service where a test wants to see
    /// what reaches it.
    fn launch(
        config: &McpConfig,
        listener: TcpListener,
        auth: Arc<dyn McpAuth>,
        token: Option<Arc<Key>>,
        wiring: Wiring,
        inner: Option<Inner>,
    ) -> Result<Running<Option<Arc<Key>>>, String> {
        let Wiring {
            fleet,
            floors,
            activity,
        } = wiring;
        let addr = listener.local_addr().map_err(|e| e.to_string())?;
        let stop = CancellationToken::new();
        let inner =
            inner.unwrap_or_else(|| rmcp_inner(service(config, addr, stop.clone(), fleet, floors)));
        let shared = Arc::new(Shared { auth, inner });
        let serve: Serve<Body> = Arc::new(move |request| {
            let shared = Arc::clone(&shared);
            Box::pin(async move { answer(&shared, request).await })
        });
        let task = tokio::spawn(http::accept_loop(
            listener,
            None,
            serve,
            stop.clone(),
            "mcp",
            activity,
        ));
        Ok(Running {
            addr,
            with: token,
            stop,
            task,
        })
    }

    /// The server on `config` that stands as `state` says, which the log says too.
    fn over(config: &McpConfig, state: Result<Running<Option<Arc<Key>>>, String>) -> McpServer {
        let server = McpServer {
            config: config.clone(),
            state,
        };
        let line = server.status().line();
        match server.serving() {
            true => log::info(&line),
            false => log::error(&line),
        }
        server
    }
}

impl Server for McpServer {
    type Config = McpConfig;
    type Status = McpStatus;

    const NAME: &'static str = "mcp";

    fn off() -> McpStatus {
        McpStatus::Off
    }

    fn config(&self) -> &McpConfig {
        &self.config
    }

    fn serving(&self) -> bool {
        self.state.is_ok()
    }

    fn status(&self) -> McpStatus {
        match &self.state {
            Ok(running) => McpStatus::Listening {
                listen: running.addr,
                auth: self.config.auth,
                writes: self.config.writes,
            },
            Err(error) => McpStatus::Failed {
                listen: self.config.listen,
                error: error.clone(),
            },
        }
    }

    /// Where the token the server compares against comes from, and its tail; none for a server
    /// with no token to compare or one that is not serving.
    fn token_info(&self) -> Option<svolder_ipc::TokenInfo> {
        self.state.as_ref().ok()?.with.as_ref()?.info()
    }

    /// What a reload that left the section as it was needs to read the token again, when this
    /// server has a token to replace: a rotated token takes effect at once.
    fn refresher(&self) -> Option<Refresher> {
        let key = Arc::clone(self.state.as_ref().ok()?.with.as_ref()?);
        Some(Refresher::new(token_at(&self.config)?, move |token| {
            key.set(token.value(), Some(token.info()));
        }))
    }

    async fn stop(self) {
        if let Ok(running) = self.state {
            running.stop("mcp").await;
        }
    }
}

/// Where the token for `config` is read; none with `auth = "none"`.
fn token_at(config: &McpConfig) -> Option<TokenAt> {
    (config.auth == AuthKind::Token).then(|| TokenAt {
        store: Store::MCP,
        file: config.token_file.clone(),
    })
}

/// rmcp's service: stateless, JSON answers, a body cap, the `Host` allow-list for the address
/// the server is bound to, and `Origin` validation against `[mcp] origins` — enforced even
/// when that list is empty, so a request with an `Origin` the operator never named is refused
/// and one with none (not a browser) goes on.
fn service(
    config: &McpConfig,
    bound: SocketAddr,
    stop: CancellationToken,
    fleet: Arc<dyn Fleet>,
    floors: Arc<Floors>,
) -> StreamableHttpService<Handler, NeverSessionManager> {
    let server = StreamableHttpServerConfig::default()
        .with_allowed_hosts(allowed_hosts(bound, &config.hosts))
        .with_allowed_origins(config.origins.clone())
        .enforce_origin_validation()
        .with_max_request_body_bytes(MAX_BODY)
        .with_legacy_session_mode(false)
        .with_json_response(true)
        .with_cancellation_token(stop.clone());
    let tools = Tools::with_floors(fleet, config.writes, config.max_volume_db, floors);
    // Ends with the server; nothing waits for it.
    drop(tools.watch(stop.clone()));
    StreamableHttpService::new(
        move || {
            Ok(Handler {
                tools: tools.clone(),
            })
        },
        Arc::default(),
        server,
    )
}

/// The body type rmcp answers with, which the refusals here share.
type Body = http_body_util::combinators::BoxBody<Bytes, Infallible>;

/// What answers a request that passed the auth and the path check.
type Inner = Arc<
    dyn Fn(Request<Full<Bytes>>) -> std::pin::Pin<Box<dyn Future<Output = Response<Body>> + Send>>
        + Send
        + Sync,
>;

/// rmcp's service as the inner answer.
fn rmcp_inner(service: StreamableHttpService<Handler, NeverSessionManager>) -> Inner {
    Arc::new(move |request| {
        let service = service.clone();
        Box::pin(async move { service.handle(request).await })
    })
}

/// Everything a connection's requests are answered with.
struct Shared {
    auth: Arc<dyn McpAuth>,
    inner: Inner,
}

/// One request's answer: refused unless the auth allows it (a request that passes counts its
/// connection, see [`crate::activity`]), 404 off `/mcp`, rmcp's otherwise.
/// The credential is removed before the request goes on, so nothing downstream can see it,
/// log it or echo it.
async fn answer(shared: &Shared, mut request: Request<Incoming>) -> Response<Body> {
    if !shared.auth.allows(request.headers()) {
        return unauthorized();
    }
    // The check passed: the connection counts from here, open and seen.
    if let Some(connection) = request.extensions_mut().remove::<Counted>() {
        connection.pass();
    }
    if request.uri().path() != PATH {
        return refusal(StatusCode::NOT_FOUND);
    }
    request.headers_mut().remove(AUTHORIZATION);
    // The head has its timeout in the loop; the body gets the same, so a request whose body does
    // not come cannot hold its connection.
    let (parts, body) = request.into_parts();
    let read = Limited::new(body, MAX_BODY).collect();
    let body = match tokio::time::timeout(HEADER_TIMEOUT, read).await {
        Ok(Ok(body)) => body.to_bytes(),
        Ok(Err(error)) if error.is::<LengthLimitError>() => {
            return refusal(StatusCode::PAYLOAD_TOO_LARGE);
        }
        Ok(Err(_)) => return refusal(StatusCode::BAD_REQUEST),
        Err(_) => return refusal(StatusCode::REQUEST_TIMEOUT),
    };
    (shared.inner)(Request::from_parts(parts, Full::new(body))).await
}

/// 401, naming the scheme and nothing else.
fn unauthorized() -> Response<Body> {
    let mut response = refusal(StatusCode::UNAUTHORIZED);
    response.headers_mut().insert(
        WWW_AUTHENTICATE,
        hyper::header::HeaderValue::from_static("Bearer"),
    );
    response
}

/// A bodiless answer with `status`.
fn refusal(status: StatusCode) -> Response<Body> {
    let mut response = Response::new(Empty::<Bytes>::new().boxed());
    *response.status_mut() = status;
    response
}

#[cfg(test)]
mod tests;
