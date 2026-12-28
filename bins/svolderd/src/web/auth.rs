// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Signing a browser in: the web token compared in constant time, and the stateless cookie it
//! earns — `svolder_web_<port>=v1.<login seconds>.<mac>`, the MAC an HMAC-SHA256 keyed by the
//! token over `svolder-web/v1/<login seconds>` — renewed on each page load with the same login
//! time and refused three years after it. Nothing is stored: a rotated token signs every browser
//! out, and a restart signs nobody out. And the checks every POST meets: its `Origin`.
//!
//! A browser signs in once per door. The doors of one address share its cookie jar, so the one
//! over https is `__Host-svolder_web_<port>`, which a browser takes from an https answer alone and
//! sends to no plain page, and its MAC covers another text: a cookie read off the plain door opens
//! nothing on the encrypted one, under either name, nor the other way round.

use hyper::HeaderMap;
use hyper::header::{self, HeaderValue};
use ring::hmac;
use svolder_ipc::config::normal_origin;
use svolder_ipc::token::{base64url, token_matches};

use super::Web;
use crate::http::Door;

/// How long a browser keeps the cookie, in seconds: 400 days, the cap Chromium applies and the
/// cookie standard's revision asks of every browser. Each page load renews it.
pub(crate) const COOKIE_MAX_AGE: u64 = 34_560_000;

/// How long a sign-in lasts from its login, in seconds: three years.
pub(crate) const LOGIN_LIFE: u64 = 1096 * 86_400;

/// The largest body a POST may carry.
pub(crate) const MAX_BODY: usize = 16 * 1024;

/// The name of the cookie `door` gives and takes: cookies ignore ports, so two daemons on one
/// host, and the two doors of one, keep theirs apart by name. A browser holds a `__Host-` name to
/// its rules: set over https, `Secure`, for every path and for this host alone.
pub(crate) fn cookie_name(door: Door) -> String {
    let port = door.bound.port();
    match door.tls {
        true => format!("__Host-svolder_web_{port}"),
        false => format!("svolder_web_{port}"),
    }
}

/// The value of the cookie `door` gives for a login at `login` seconds, signed with `token`.
pub(crate) fn mint(door: Door, token: &str, login: u64) -> String {
    format!("v1.{login}.{}", mac(door, token, login))
}

/// The MAC of a login on `door` at `login` seconds under `token`, base64url.
fn mac(door: Door, token: &str, login: u64) -> String {
    let what = match door.tls {
        true => "svolder-web-https",
        false => "svolder-web",
    };
    let key = hmac::Key::new(hmac::HMAC_SHA256, token.as_bytes());
    base64url(hmac::sign(&key, format!("{what}/v1/{login}").as_bytes()).as_ref())
}

/// What a cookie's value says.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Check {
    /// Signed in since this login time.
    Valid(u64),
    /// Signed with this token, but more than [`LOGIN_LIFE`] ago.
    Ended,
    /// Not this door's: another token, the other door, another format, or tampered with.
    Invalid,
}

/// Check `value`, a cookie `door` was sent, against `token` at `now` seconds. The MAC is compared
/// in constant time. A login time ahead of `now` (a clock stepped back) is still signed in.
pub(crate) fn check(door: Door, token: &str, value: &str, now: u64) -> Check {
    let mut parts = value.split('.');
    let (Some("v1"), Some(secs), Some(given), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return Check::Invalid;
    };
    if secs.is_empty() || !secs.bytes().all(|b| b.is_ascii_digit()) {
        return Check::Invalid;
    }
    let Ok(login) = secs.parse::<u64>() else {
        return Check::Invalid;
    };
    if !token_matches(&mac(door, token, login), given) {
        return Check::Invalid;
    }
    match now.saturating_sub(login) > LOGIN_LIFE {
        true => Check::Ended,
        false => Check::Valid(login),
    }
}

/// The wall clock, in unix seconds.
pub(crate) fn now_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

/// Where a request stands with its cookie.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Cookie {
    /// A valid sign-in, with the `Set-Cookie` that renews it: minted with the very token the
    /// cookie was checked against, so a token replaced meanwhile cannot be handed a cookie.
    Signed {
        /// The renewal, with the same login time; none when it cannot be written.
        renewal: Option<HeaderValue>,
    },
    /// This server's cookie, three years old.
    Ended,
    /// None, or none of this server's.
    Absent,
}

/// What the cookie in a request says, with the token it was checked against.
pub(crate) enum Seen {
    /// A valid sign-in from `login`, checked against `token`.
    Valid { login: u64, token: String },
    /// This server's cookie, three years old.
    Ended,
    /// None, or none of this server's.
    Absent,
}

/// The door's own cookie in `headers`, checked against the server's token (read once, here). A
/// server with no token signs nobody in by cookie. Mints nothing: for who is asking, not for
/// renewing.
pub(crate) fn seen(web: &Web, headers: &HeaderMap) -> Seen {
    let Some(key) = web.key.as_ref() else {
        return Seen::Absent;
    };
    // By its bytes: a browser sends the cookies of every service on this address in one line, and
    // what another one holds is no reason to miss this door's.
    let own = format!("{}=", cookie_name(web.door()));
    let found = headers
        .get_all(header::COOKIE)
        .iter()
        .flat_map(|line| line.as_bytes().split(|byte| *byte == b';'))
        .find_map(|pair| pair.trim_ascii().strip_prefix(own.as_bytes()))
        .and_then(|value| std::str::from_utf8(value).ok());
    let token = key.token();
    match found.map(|value| check(web.door(), &token, value, now_secs())) {
        Some(Check::Valid(login)) => Seen::Valid { login, token },
        Some(Check::Ended) => Seen::Ended,
        _ => Seen::Absent,
    }
}

/// The sign-in `headers` carry for `web` ([`seen`]), with the renewal minted under the very
/// token the cookie was checked against.
pub(crate) fn cookie(web: &Web, headers: &HeaderMap) -> Cookie {
    match seen(web, headers) {
        Seen::Valid { login, token } => Cookie::Signed {
            renewal: set_cookie(web, headers, &token, login),
        },
        Seen::Ended => Cookie::Ended,
        Seen::Absent => Cookie::Absent,
    }
}

/// Whether the plain door's cookie goes out with `Secure`: a proxy says the browser came over
/// https, or the page's address is `https`. A client that lies about the first only loses its own
/// cookie. The second says nothing of this door once `[web] https` is on, since the address may be
/// the other door's: a browser drops a `Secure` cookie it is given by a plain page, so nobody could
/// sign in here. The proxy's word alone counts then.
fn behind_https(web: &Web, headers: &HeaderMap) -> bool {
    let proxied = headers
        .get("x-forwarded-proto")
        .and_then(|value| value.to_str().ok())
        .and_then(|chain| chain.split(',').next())
        .is_some_and(|proto| proto.trim().eq_ignore_ascii_case("https"));
    let addressed = web
        .config
        .url
        .as_deref()
        .is_some_and(|url| url.starts_with("https://"));
    proxied || (addressed && !web.config.https)
}

/// The `Set-Cookie` of `web`'s door that gives a browser `value` for `max_age` seconds. Over https
/// it carries what a `__Host-` name needs, and nothing a request says is asked. On the plain door
/// it has no `Path` and no `Domain`: set only by root-level URLs, it is scoped to wherever the page
/// is mounted.
fn cookie_line(web: &Web, headers: &HeaderMap, value: &str, max_age: u64) -> String {
    let door = web.door();
    let kept = match door.tls {
        true => "; Path=/; Secure",
        false if behind_https(web, headers) => "; Secure",
        false => "",
    };
    format!(
        "{}={value}; HttpOnly; SameSite=Strict; Max-Age={max_age}{kept}",
        cookie_name(door)
    )
}

/// The `Set-Cookie` that signs a browser in from `login`, signed with `token`: the one the
/// caller checked the request against.
pub(crate) fn set_cookie(
    web: &Web,
    headers: &HeaderMap,
    token: &str,
    login: u64,
) -> Option<HeaderValue> {
    let value = mint(web.door(), token, login);
    HeaderValue::from_str(&cookie_line(web, headers, &value, COOKIE_MAX_AGE)).ok()
}

/// The `Set-Cookie` that signs a browser out.
pub(crate) fn clear_cookie(web: &Web, headers: &HeaderMap) -> HeaderValue {
    HeaderValue::from_str(&cookie_line(web, headers, "", 0))
        .unwrap_or_else(|_| HeaderValue::from_static(""))
}

/// Whether a POST's `Origin` may send it: exactly one, an `http` or `https` origin whose host and
/// port are the request's own `Host`, or one `[web] origins` lists. None, `null` and any other
/// is refused. Over https it is an `https` one in either case, so no page that reached the browser
/// in the clear can send an order here.
pub(crate) fn origin_allowed(web: &Web, headers: &HeaderMap) -> bool {
    let mut origins = headers.get_all(header::ORIGIN).iter();
    let (Some(origin), None) = (origins.next(), origins.next()) else {
        return false;
    };
    let Some(origin) = origin.to_str().ok().and_then(normal_origin) else {
        return false;
    };
    let scheme = origin.split("://").next().unwrap_or_default();
    if web.door().tls && scheme != "https" {
        return false;
    }
    if web.config.origins.contains(&origin) {
        return true;
    }
    let Some(host) = headers
        .get(header::HOST)
        .and_then(|value| value.to_str().ok())
    else {
        return false;
    };
    normal_origin(&format!("{scheme}://{host}")).as_deref() == Some(origin.as_str())
}

#[cfg(test)]
mod tests;
