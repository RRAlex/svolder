// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The web UI's routes, every one relative to where the page is mounted, and the checks every
//! request meets first: `Host`, then the headers every answer carries (the CSP on HTML).

use askama::Template;
use axum::Router;
use axum::body::Body;
use axum::extract::{Path, Query, Request, State};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use hyper::header::{self, HeaderMap, HeaderValue};
use hyper::{Method, StatusCode};
use svolder_ipc::DeviceInfo;
use svolder_ipc::config::WebAuth;
use svolder_ipc::token::token_matches;

use super::auth::{self, MAX_BODY};
use super::codes::Paired;
use super::model;
use super::{Viewer, Web, api, events, guest, pages, themes, viewer};
use crate::activity::Counted;
use crate::locks::locked;
use crate::log;

/// The policy every HTML answer carries: nothing from elsewhere, no inline script or style,
/// no framing.
const CSP: &str = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; \
                   font-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; \
                   form-action 'self'; frame-ancestors 'none'";

/// What a route comes to: its answer, or the refusal that is sent in its place.
pub(crate) type Answered = Result<Response, Response>;

/// The path of the file a phone can be told to trust.
const TRUST_PATH: &str = "/svolder.crt";

/// The web UI's router over `web`: one set of routes for every door, and the file to trust on the
/// encrypted one.
pub(crate) fn router(web: Web) -> Router {
    let routes = match web.door().tls {
        true => Router::new().route(TRUST_PATH, get(to_trust)),
        false => Router::new(),
    };
    routes
        .route("/", get(page))
        .route("/assets/{*file}", get(asset))
        .route("/manifest.webmanifest", get(manifest))
        .route("/api/v1/session", get(session))
        .route("/login", post(login))
        .route("/pair", post(pair))
        .route("/logout", post(logout))
        .merge(api::routes())
        .merge(super::host::routes())
        .merge(events::routes())
        .merge(super::writes::routes())
        .fallback(not_found)
        .layer(middleware::from_fn_with_state(web.clone(), guard))
        .with_state(web)
}

/// The web app manifest. Standalone needs a secure origin: over plain HTTP, "Add to Home
/// Screen" gives an icon that opens a browser tab.
async fn manifest() -> Response {
    let body = serde_json::json!({
        "name": "svolder",
        "short_name": "svolder",
        "start_url": "./",
        "scope": "./",
        "display": "standalone",
        "background_color": "#0f0d0b",
        "theme_color": "#0f0d0b",
        "icons": [
            { "src": "assets/icon-192.png", "sizes": "192x192", "type": "image/png" },
            { "src": "assets/icon-512.png", "sizes": "512x512", "type": "image/png",
              "purpose": "maskable" },
            { "src": "assets/icon.svg", "sizes": "any", "type": "image/svg+xml" },
        ],
    });
    (
        [(header::CONTENT_TYPE, "application/manifest+json")],
        body.to_string(),
    )
        .into_response()
}

/// The file a phone can be told to trust, for whoever asks: it holds a certificate and no key.
/// 404 with the reason while the person's own certificate is shown.
async fn to_trust(State(web): State<Web>) -> Answered {
    let file = web
        .to_trust()
        .map_err(|why| error(StatusCode::NOT_FOUND, why))?;
    Ok((
        [
            (header::CONTENT_TYPE, "application/x-x509-ca-cert"),
            (
                header::CONTENT_DISPOSITION,
                "attachment; filename=\"svolder.crt\"",
            ),
        ],
        file,
    )
        .into_response())
}

/// Refuse a request that may not go on (see [`admitted`]), then set the headers every answer, a
/// refusal included, carries: no sniffing, no referrer, no framing, the same-origin policies,
/// `no-store` unless the answer chose its own caching, and the CSP on HTML.
async fn guard(State(web): State<Web>, request: Request, next: Next) -> Response {
    let mut response = match admitted(&web, request).await {
        Ok(mut request) => {
            count(&web, &mut request);
            next.run(request).await
        }
        Err(refused) => refused,
    };
    secure(response.headers_mut());
    response
}

/// Count the request's connection, if the request is one the server serves as signed in: with
/// `auth = "none"` every request that got past the `Host` check is, and with a token the ones
/// carrying this server's valid cookie are. A guest (a visitor without a sign-in who is let read)
/// has passed no token check, nor has a request with a wrong, ended or absent cookie: none of
/// them is counted. See [`crate::activity`].
fn count(web: &Web, request: &mut Request) {
    // Taken out, so no handler holds the connection's handle past the connection.
    let Some(connection) = request.extensions_mut().remove::<Counted>() else {
        return;
    };
    if !connection.passed() && viewer(web, request.headers()) == Some(Viewer::Signed) {
        connection.pass();
    }
}

/// `request`, when it may go on: its `Host` is one the server answers to, and a POST names an
/// allowed `Origin` (403, nothing said), carries JSON (415) and at most [`MAX_BODY`] of it
/// (413). The body of a POST is read here, within the cap, and handed on whole.
async fn admitted(web: &Web, request: Request) -> Result<Request, Response> {
    let host = request
        .headers()
        .get(header::HOST)
        .and_then(|value| value.to_str().ok());
    if !host_allowed(web.hosts(), host) {
        return Err(bare(StatusCode::FORBIDDEN));
    }
    if request.method() != Method::POST {
        return Ok(request);
    }
    if !auth::origin_allowed(web, request.headers()) {
        return Err(bare(StatusCode::FORBIDDEN));
    }
    let json = request
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .and_then(|kind| kind.split(';').next())
        .is_some_and(|kind| kind.trim().eq_ignore_ascii_case("application/json"));
    if !json {
        return Err(error(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "a request's body is JSON (Content-Type: application/json)",
        ));
    }
    let (mut parts, body) = request.into_parts();
    // The head has its timeout in the loop; the body gets the same, so a body that trickles or
    // stops cannot hold a connection.
    // The paths that take a file have a larger cap of their own.
    // The import's cap is a signed-in writer's: anyone else is read at the ordinary one, and a
    // writer waits for one of the few slots before its body is read.
    let path = parts.uri.path().to_string();
    let writes = super::writes::writer(web, &parts.headers).is_ok();
    let cap = match path.as_str() {
        super::writes::UPLOAD_PATH => super::writes::UPLOAD_BODY_MAX,
        super::writes::IMPORT_PATH if writes => super::writes::IMPORT_BODY_MAX,
        _ => MAX_BODY,
    };
    if path == super::writes::IMPORT_PATH && writes {
        match super::writes::import_permit() {
            Some(permit) => {
                parts.extensions.insert(permit);
            }
            None => {
                return Err(refusal(
                    svolder_ipc::Response::error(
                        svolder_ipc::CODE_USAGE,
                        super::writes::IMPORT_BUSY,
                    )
                    .with_reason(svolder_ipc::Reason::Busy),
                ));
            }
        }
    }
    // A file takes longer to arrive than a few keys.
    let span = match path == super::writes::IMPORT_PATH && writes {
        true => super::writes::IMPORT_BODY_TIMEOUT,
        false => crate::http::HEADER_TIMEOUT,
    };
    let read = axum::body::to_bytes(body, cap);
    match tokio::time::timeout(span, read).await {
        Ok(Ok(bytes)) => Ok(Request::from_parts(parts, Body::from(bytes))),
        Ok(Err(e)) if too_long(&e) => Err(error(
            StatusCode::PAYLOAD_TOO_LARGE,
            format!("a request's body is at most {} KiB", cap / 1024),
        )),
        Ok(Err(_)) => Err(error(
            StatusCode::BAD_REQUEST,
            "a request's body could not be read",
        )),
        Err(_) => Err(error(
            StatusCode::REQUEST_TIMEOUT,
            "a request's body took too long to arrive",
        )),
    }
}

/// Set the headers every answer carries, the CSP on HTML.
fn secure(headers: &mut HeaderMap) {
    for (name, value) in [
        ("x-content-type-options", "nosniff"),
        ("referrer-policy", "no-referrer"),
        ("x-frame-options", "DENY"),
        ("cross-origin-opener-policy", "same-origin"),
        ("cross-origin-resource-policy", "same-origin"),
    ] {
        headers.insert(name, HeaderValue::from_static(value));
    }
    if !headers.contains_key(header::CACHE_CONTROL) {
        headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    }
    let is_html = headers
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|kind| kind.starts_with("text/html"));
    if is_html {
        headers.insert("content-security-policy", HeaderValue::from_static(CSP));
    }
}

/// Whether `host`, a request's `Host`, is one `allowed` lets through: any when the list is
/// empty (a wildcard bind with no `hosts`), else one entry equal to it, case aside, or an entry
/// with no port equal to its name.
fn host_allowed(allowed: &[String], host: Option<&str>) -> bool {
    if allowed.is_empty() {
        return true;
    }
    let Some(host) = host.map(str::to_ascii_lowercase) else {
        return false;
    };
    let name = without_port(&host);
    allowed.iter().any(|entry| {
        let entry = entry.to_ascii_lowercase();
        entry == host || (without_port(&entry) == entry && entry == name)
    })
}

/// `host` without its `:port`, an IPv6 address keeping its brackets.
fn without_port(host: &str) -> &str {
    match host.strip_prefix('[') {
        Some(_) => host
            .split_once("]:")
            .map_or(host, |(name, _)| &host[..name.len() + 1]),
        None => host.rsplit_once(':').map_or(host, |(name, _)| name),
    }
}

/// The page: its shell for a viewer who is signed in (renewing the cookie), the shell read-only
/// for a guest, else the sign-in page, which names the `Host` the browser asked for and says
/// when a sign-in has ended. A guest asks for the sign-in page with `?sign-in`.
async fn page(
    State(web): State<Web>,
    Query(query): Query<std::collections::HashMap<String, String>>,
    headers: HeaderMap,
) -> Response {
    // One look at the cookie decides everything: who is signed in, and the renewal minted under
    // the token it was checked against.
    let (viewer, renewal, ended) = match web.config.auth {
        WebAuth::None => (Some(Viewer::Signed), None, false),
        WebAuth::Token => match auth::cookie(&web, &headers) {
            auth::Cookie::Signed { renewal } => (Some(Viewer::Signed), renewal, false),
            auth::Cookie::Ended => (guest(&web), None, true),
            auth::Cookie::Absent => (guest(&web), None, false),
        },
    };
    let asks_to_sign_in = query.contains_key("sign-in");
    match viewer {
        Some(Viewer::Signed) => {
            let devices = devices(&web).await;
            let mut response =
                render(page_for(&web, Viewer::Signed, &devices, &query, &headers).await);
            if let Some(renewal) = renewal {
                response.headers_mut().insert(header::SET_COOKIE, renewal);
            }
            return response;
        }
        Some(Viewer::Guest) if !asks_to_sign_in => {
            let devices = devices(&web).await;
            return render(page_for(&web, Viewer::Guest, &devices, &query, &headers).await);
        }
        _ => {}
    }
    let mut response = render(pages::SignIn {
        host: host_of(&headers),
        ended,
        to_trust: web.to_trust().is_ok(),
    });
    if ended {
        response
            .headers_mut()
            .insert(header::SET_COOKIE, auth::clear_cookie(&web, &headers));
    }
    response
}

/// The devices the daemon lists, in its order; none when it cannot say.
pub(crate) async fn devices(web: &Web) -> Vec<DeviceInfo> {
    match web.fleet.request(svolder_ipc::Request::Devices).await {
        svolder_ipc::Response::Devices { devices } => devices,
        _ => Vec::new(),
    }
}

/// The page for `viewer` showing the device and wearing the theme `query` asks for (`?device=`,
/// `?theme=`): the device loaded once, with the strip from the daemon's ring for the first paint,
/// and the first snapshot of the model.
async fn page_for(
    web: &Web,
    viewer: Viewer,
    devices: &[DeviceInfo],
    query: &std::collections::HashMap<String, String>,
    headers: &HeaderMap,
) -> pages::Page {
    let asked = query.get("device").map(String::as_str);
    let shown = shown(web, viewer, devices, asked);
    let loaded = match shown.as_ref() {
        Some(info) => api::load_off_thread(web, &info.name).await.ok(),
        None => None,
    };
    let (theme, scheme) = themes::chosen(headers, query.get("theme").map(String::as_str));
    page_over(web, viewer, devices, shown, loaded, theme, scheme).await
}

/// The page for `viewer` over `shown`, the device the page shows, as `loaded` read it, in
/// `theme` and its `scheme`: the frame, carrying the first snapshot of the model for the theme
/// to draw from.
async fn page_over(
    web: &Web,
    viewer: Viewer,
    devices: &[DeviceInfo],
    shown: Option<DeviceInfo>,
    loaded: Option<api::Loaded>,
    theme: &'static themes::Theme,
    scheme: Option<&'static str>,
) -> pages::Page {
    let strip = match &loaded {
        Some(device) => api::strip_of(web, device, 300).await,
        None => None,
    };
    let model =
        model::page_model(web, viewer, devices, shown.as_ref(), loaded.as_ref(), strip).await;
    pages::Page {
        theme,
        scheme,
        guest: viewer == Viewer::Guest,
        writes: api::access(web, viewer).writes,
        to_trust: web.to_trust().is_ok(),
        page: api::embed(&model),
        themes: themes::list_json(),
    }
}

/// The device the page shows: the one asked for (`?device=`), else the default or only
/// device, else the first listed.
fn shown(
    web: &Web,
    viewer: Viewer,
    devices: &[DeviceInfo],
    asked: Option<&str>,
) -> Option<DeviceInfo> {
    asked
        .and_then(|name| api::named(web, viewer, name).ok())
        .or_else(|| web.fleet.resolve(None).ok())
        .or_else(|| devices.first().cloned())
}

/// Whether `error`, from reading a body, is the length limit rather than a failure of the body.
fn too_long(error: &axum::Error) -> bool {
    let mut source = std::error::Error::source(error);
    while let Some(cause) = source {
        if cause.is::<http_body_util::LengthLimitError>() {
            return true;
        }
        source = cause.source();
    }
    false
}

/// What `login` takes.
#[derive(serde::Deserialize)]
struct Login {
    token: Option<String>,
    link: Option<String>,
}

/// `body` as `T`, or a 400 saying the body is not what the endpoint takes.
pub(crate) fn parse<T: serde::de::DeserializeOwned>(body: &[u8]) -> Result<T, Response> {
    serde_json::from_slice(body).map_err(bad_body)
}

/// A 400 saying why a body is not what the endpoint takes.
pub(super) fn bad_body(why: impl std::fmt::Display) -> Response {
    error(
        StatusCode::BAD_REQUEST,
        format!("the body is not what this takes: {why}"),
    )
}

/// Sign a browser in with the web token or a link's code: the cookie on the right one, a 401 on
/// any other. With `auth = "none"` every browser is signed in already.
async fn login(State(web): State<Web>, headers: HeaderMap, body: axum::body::Bytes) -> Answered {
    let login = parse::<Login>(&body)?;
    let Some(key) = web.key.as_ref() else {
        return Ok(axum::Json(serde_json::json!({ "signed_in": true })).into_response());
    };
    match (login.token, login.link) {
        (Some(given), None) => {
            // The token is read once: the one the given token is compared with signs the cookie.
            let token = key.token();
            if !token_matches(&token, given.trim()) {
                return Err(error(
                    StatusCode::UNAUTHORIZED,
                    "That is not this svolder's token.",
                ));
            }
            Ok(signed_in(&web, &headers, &token, auth::now_secs()))
        }
        (None, Some(link)) => {
            // The token is read under the codes' lock, so a rotation cannot fall between
            // spending the code and signing the cookie.
            let token = {
                let mut codes = locked(&web.codes);
                if !codes.link(link.trim(), tokio::time::Instant::now()) {
                    return Err(error(
                        StatusCode::UNAUTHORIZED,
                        "This link has been used or has ended. Make another with `svolder web`.",
                    ));
                }
                key.token()
            };
            Ok(signed_in(&web, &headers, &token, auth::now_secs()))
        }
        _ => Err(error(
            StatusCode::BAD_REQUEST,
            "send a token or a link, one of them",
        )),
    }
}

/// What `pair` takes.
#[derive(serde::Deserialize)]
struct PairCode {
    code: String,
}

/// Sign a browser in with the pairing code `svolder web pair` printed.
async fn pair(State(web): State<Web>, headers: HeaderMap, body: axum::body::Bytes) -> Answered {
    let typed = parse::<PairCode>(&body)?;
    let Some(key) = web.key.as_ref() else {
        return Ok(axum::Json(serde_json::json!({ "signed_in": true })).into_response());
    };
    // A signed-in pairing reads the token under the codes' lock, as `login` does.
    let (paired, token) = {
        let mut codes = locked(&web.codes);
        let paired = codes.pair(&typed.code, tokio::time::Instant::now());
        let token = (paired == Paired::Signed).then(|| key.token());
        (paired, token)
    };
    match paired {
        Paired::Signed => {
            let token = token.unwrap_or_default();
            Ok(signed_in(&web, &headers, &token, auth::now_secs()))
        }
        Paired::Wrong(left) => Err(error(
            StatusCode::UNAUTHORIZED,
            format!(
                "That is not the code shown. {left} {} left.",
                if left == 1 { "try" } else { "tries" }
            ),
        )),
        Paired::Ended => Err(error(
            StatusCode::UNAUTHORIZED,
            "This code has ended. Make another with `svolder web pair`.",
        )),
    }
}

/// 200 `{"signed_in": true}` with the cookie for a login at `login`, signed with `token`.
fn signed_in(web: &Web, headers: &HeaderMap, token: &str, login: u64) -> Response {
    let mut response = axum::Json(serde_json::json!({ "signed_in": true })).into_response();
    if let Some(cookie) = auth::set_cookie(web, headers, token, login) {
        response.headers_mut().insert(header::SET_COOKIE, cookie);
    }
    response
}

/// Sign this browser out: its cookie cleared.
async fn logout(State(web): State<Web>, headers: HeaderMap) -> Response {
    let mut response = axum::Json(serde_json::json!({ "signed_in": false })).into_response();
    response
        .headers_mut()
        .insert(header::SET_COOKIE, auth::clear_cookie(&web, &headers));
    response
}

/// What the page's script asks before it shows a form: whether this browser is signed in, a
/// guest, and may change a device.
async fn session(State(web): State<Web>, headers: HeaderMap) -> Response {
    let viewer = viewer(&web, &headers);
    let signed_in = viewer == Some(Viewer::Signed);
    axum::Json(serde_json::json!({
        "signed_in": signed_in,
        "guest": viewer == Some(Viewer::Guest),
        "writes": signed_in && web.config.writes,
    }))
    .into_response()
}

/// One of the web UI's files, revalidated by its ETag. A file stored packed is sent as its gzip
/// to a client that accepts gzip and unpacked for one that does not; every answer says that it
/// varies with `Accept-Encoding`.
async fn asset(State(web): State<Web>, Path(file): Path<String>, headers: HeaderMap) -> Response {
    let Some(asset) = web.assets.get_stored(&file) else {
        return bare(StatusCode::NOT_FOUND);
    };
    let packed = asset.gzipped && accepts_gzip(&headers);
    let etag = asset.etag_sent(packed);
    let fresh = headers
        .get(header::IF_NONE_MATCH)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|tags| super::host::etag_matches(tags, &etag));
    let mime = asset.mime;
    let mut response = match fresh {
        true => bare(StatusCode::NOT_MODIFIED),
        false => {
            let body = match packed || !asset.gzipped {
                true => asset.bytes,
                false => asset.into_plain(),
            };
            // An embedded file is served from where it lies, with no copy.
            let body = match body {
                std::borrow::Cow::Borrowed(bytes) => Body::from(bytes),
                std::borrow::Cow::Owned(bytes) => Body::from(bytes),
            };
            let mut response = body.into_response();
            response
                .headers_mut()
                .insert(header::CONTENT_TYPE, HeaderValue::from_static(mime));
            if packed {
                response
                    .headers_mut()
                    .insert(header::CONTENT_ENCODING, HeaderValue::from_static("gzip"));
            }
            response
        }
    };
    let headers = response.headers_mut();
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    headers.insert(header::VARY, HeaderValue::from_static("Accept-Encoding"));
    if let Ok(tag) = HeaderValue::from_str(&etag) {
        headers.insert(header::ETAG, tag);
    }
    response
}

/// Whether the request's `Accept-Encoding` takes gzip: an item `gzip` decides (taken unless
/// `q=0`); `*` counts only when gzip is not listed. Names and `q=` match in any case.
fn accepts_gzip(headers: &HeaderMap) -> bool {
    let (mut gzip, mut any) = (None, None);
    for item in headers
        .get_all(header::ACCEPT_ENCODING)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(','))
    {
        let mut parts = item.split(';');
        let coding = parts.next().unwrap_or_default().trim();
        let taken = !parts.any(|param| {
            let param = param.trim();
            param.len() > 2
                && param[..2].eq_ignore_ascii_case("q=")
                && param[2..].trim().parse::<f32>().is_ok_and(|q| q <= 0.0)
        });
        if coding.eq_ignore_ascii_case("gzip") {
            gzip = Some(taken);
        } else if coding == "*" {
            any = Some(taken);
        }
    }
    gzip.or(any).unwrap_or(false)
}

/// Nothing at this path.
async fn not_found() -> Response {
    bare(StatusCode::NOT_FOUND)
}

/// The `Host` a request named, for the sign-in page's line.
fn host_of(headers: &HeaderMap) -> String {
    headers
        .get(header::HOST)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
        .to_string()
}

/// A template rendered as an HTML answer, or a bodiless 500 when it cannot be (logged).
pub(crate) fn render(template: impl Template) -> Response {
    match template.render() {
        Ok(text) => html(text),
        Err(e) => {
            log::error(&format!("web: a page could not be rendered: {e}"));
            bare(StatusCode::INTERNAL_SERVER_ERROR)
        }
    }
}

/// `text` as an HTML answer.
pub(crate) fn html(text: String) -> Response {
    let mut response = text.into_response();
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/html; charset=utf-8"),
    );
    response
}

/// An answer of `status` with nothing in the body.
pub(crate) fn bare(status: StatusCode) -> Response {
    status.into_response()
}

/// An answer of `status` with `{"error": message}` as its JSON body.
pub(crate) fn error(status: StatusCode, message: impl Into<String>) -> Response {
    error_with(status, message, None)
}

/// [`error`] with the daemon's `reason`, when it gives one, as `reason`: a page acts on the reason
/// (`missing`: read the sets again), never on the words.
pub(super) fn error_with(
    status: StatusCode,
    message: impl Into<String>,
    reason: Option<svolder_ipc::Reason>,
) -> Response {
    let mut body = serde_json::json!({ "error": message.into() });
    if let Some(reason) = reason {
        body["reason"] = serde_json::json!(reason);
    }
    (status, axum::Json(body)).into_response()
}

/// The 409 that asks the question of a recall that two sides would play: `{"error": message,
/// "ask": {"kind": "both_sides", "name", "devices", "question"}}`. `question` is the sentence to
/// put to the user; yes sends the same request again with `"confirm": true`.
pub(super) fn ask(message: &str, name: &str, devices: &[String], question: &str) -> Response {
    let body = serde_json::json!({
        "error": message,
        "ask": {
            "kind": "both_sides",
            "name": name,
            "devices": devices,
            "question": question,
        },
    });
    (StatusCode::CONFLICT, axum::Json(body)).into_response()
}

/// The status a daemon's refusal is answered under, by its reason: 422 for what the request
/// asked wrongly, 404 for what is not there, 502 for a source on the internet out of reach, 409
/// for what cannot be done now, 503 while the daemon stops, and 500 for a failure and for a reason
/// this build does not know. A refusal that gives no reason is judged by its `code`: 404 for a
/// device nothing configures (a selector that matches none, as when a device is removed while a
/// request for it is under way), 503 for no link or no daemon, 500 for the rest.
pub(crate) fn status_of(reason: Option<svolder_ipc::Reason>, code: u8) -> StatusCode {
    use svolder_ipc::Reason;
    let Some(reason) = reason else {
        return match code {
            svolder_ipc::CODE_NOT_FOUND => StatusCode::NOT_FOUND,
            svolder_ipc::CODE_LINK => StatusCode::SERVICE_UNAVAILABLE,
            _ => StatusCode::INTERNAL_SERVER_ERROR,
        };
    };
    match reason {
        Reason::Taken | Reason::Invalid | Reason::BadName => StatusCode::UNPROCESSABLE_ENTITY,
        Reason::Missing | Reason::NoSuchJob | Reason::NotListed => StatusCode::NOT_FOUND,
        Reason::Unreachable => StatusCode::BAD_GATEWAY,
        Reason::ReadOnly
        | Reason::FileBusy
        | Reason::Busy
        | Reason::NotConnected
        | Reason::NoBluetooth
        | Reason::NotFoundYet
        | Reason::NothingToSave
        | Reason::OtherProduct
        | Reason::NotWaiting => StatusCode::CONFLICT,
        Reason::Stopping => StatusCode::SERVICE_UNAVAILABLE,
        Reason::Internal | Reason::Unknown => StatusCode::INTERNAL_SERVER_ERROR,
    }
}

/// A daemon's answer that is not what a route asked for, as the route's: its words as `error`
/// and its reason, when it gives one, as `reason`, under [`status_of`] its reason and code; a
/// 500 for an answer of another kind, which is not printed.
pub(crate) fn refusal(answer: svolder_ipc::Response) -> Response {
    let svolder_ipc::Response::Error {
        code,
        message,
        reason,
    } = answer
    else {
        return error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "the daemon gave an answer of another kind",
        );
    };
    error_with(status_of(reason, code), message, reason)
}

#[cfg(test)]
mod tests;
