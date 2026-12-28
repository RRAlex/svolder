// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The two doors of one server, http and https: what a browser may do through each, and that what
//! one gives opens nothing on the other.

use std::sync::Arc;

use hyper::Method;
use hyper::header::HeaderValue;
use svolder_ipc::config::WebConfig;

use super::{TOKEN, token_config};
use crate::fleet::Unavailable;
use crate::http::Door;
use crate::web::auth::{self, COOKIE_MAX_AGE, LOGIN_LIFE, mint, now_secs};
use crate::web::test_support::{
    Code, Folder, HTTP, HTTPS, Reply, address, asks, call, certificates, closed_page, fake_daemon,
    guest_page, own_files, read_only_page, web_with,
};
use crate::web::{Web, router, test_support};

/// Sign in to `web` with its token, `headers` beside the page's own.
async fn sign_in(web: &Web, headers: &[(&str, &str)]) -> Reply {
    let body = format!(r#"{{"token":"{TOKEN}"}}"#);
    call(
        web,
        asks(web.door(), Method::POST, "/login", &body, headers),
    )
    .await
}

/// The name and the value of the cookie `reply` sets.
fn cookie_of(reply: &Reply) -> (String, String) {
    let line = reply.header("set-cookie").expect("a cookie");
    let (name, rest) = line.split_once('=').expect("a name");
    let value = rest.split(';').next().expect("a value");
    (name.to_string(), value.to_string())
}

/// A server on `config` that signs in with [`TOKEN`], through its http door and its https one.
fn doors(config: WebConfig) -> [Web; 2] {
    let plain = web_with(config, Arc::new(Unavailable), Some(TOKEN));
    let encrypted = plain.through(HTTPS, None);
    [plain, encrypted]
}

/// Whether `cookie`, a whole `Cookie` header, signs a browser in on `web`'s door.
async fn signs_in(web: &Web, cookie: &str) -> bool {
    let request = asks(
        web.door(),
        Method::GET,
        "/api/v1/session",
        "",
        &[("cookie", cookie)],
    );
    test_support::json(&call(web, request).await.body)["signed_in"] == true
}

/// The https door's cookie has a name of its own and every flag a browser asks of a `__Host-`
/// name, when it is given, when a page load renews it, when an old sign-in has ended and when the
/// browser signs out.
#[tokio::test]
async fn the_https_door_gives_its_own_cookie_with_its_flags() {
    let [_, secure] = doors(token_config());
    let renewable = "HttpOnly; SameSite=Strict; Max-Age=34560000; Path=/; Secure";
    assert_eq!(COOKIE_MAX_AGE, 34_560_000);
    let given = sign_in(&secure, &[]).await;
    assert_eq!(given.status, Code::OK, "{}", given.body);
    let (name, value) = cookie_of(&given);
    assert_eq!(name, "__Host-svolder_web_8739");
    assert_eq!(
        given.header("set-cookie"),
        Some(format!("{name}={value}; {renewable}").as_str())
    );
    let page = |value: &str| {
        let cookie = format!("{name}={value}");
        asks(HTTPS, Method::GET, "/", "", &[("cookie", cookie.as_str())])
    };
    let login = now_secs() - 86_400;
    let kept = mint(HTTPS, TOKEN, login);
    let renewed = call(&secure, page(&kept)).await;
    assert_eq!(
        renewed.header("set-cookie"),
        Some(format!("{name}={kept}; {renewable}").as_str())
    );
    let cleared = format!("{name}=; HttpOnly; SameSite=Strict; Max-Age=0; Path=/; Secure");
    let old = mint(HTTPS, TOKEN, now_secs() - LOGIN_LIFE - 10);
    let ended = call(&secure, page(&old)).await;
    assert!(ended.body.contains("ended after three years"));
    assert_eq!(ended.header("set-cookie"), Some(cleared.as_str()));
    let out = call(&secure, asks(HTTPS, Method::POST, "/logout", "{}", &[])).await;
    assert_eq!(out.header("set-cookie"), Some(cleared.as_str()));
}

/// A sign-in made on one door is none on the other, whichever of the two names its cookie is sent
/// under: not to the page, not to the session and not to a write.
#[tokio::test]
async fn a_sign_in_on_one_door_opens_nothing_on_the_other() {
    let [plain, secure] = doors(token_config());
    for (from, to) in [(&plain, &secure), (&secure, &plain)] {
        let (name, value) = cookie_of(&sign_in(from, &[]).await);
        assert!(signs_in(from, &format!("{name}={value}")).await);
        let theirs = auth::cookie_name(to.door());
        for copied in [
            format!("{name}={value}"),
            format!("{theirs}={value}"),
            format!("{name}={value}; {theirs}={value}"),
        ] {
            let sent = [("cookie", copied.as_str())];
            assert!(!signs_in(to, &copied).await, "{copied}");
            let page = call(to, asks(to.door(), Method::GET, "/", "", &sent)).await;
            assert!(page.body.contains("<title>Sign in"), "{copied}");
            assert_eq!(page.header("set-cookie"), None, "{copied}");
            let write = asks(to.door(), Method::POST, "/api/v1/host/mute", "{}", &sent);
            assert_eq!(call(to, write).await.status, Code::UNAUTHORIZED, "{copied}");
        }
    }
}

/// A write on the https door needs an `Origin` that is https: the page's own, or one `[web]
/// origins` lists. The http page of the same computer sends none, even one that is listed.
#[tokio::test]
async fn a_post_to_the_https_door_needs_an_https_origin() {
    let [plain, secure] = doors(WebConfig {
        origins: vec!["http://127.0.0.1:8738".into(), "https://pi.lan".into()],
        ..token_config()
    });
    for (web, origin, status) in [
        (&secure, "https://127.0.0.1:8739", Code::OK),
        (&secure, "https://pi.lan", Code::OK),
        (&secure, "http://127.0.0.1:8739", Code::FORBIDDEN),
        (&secure, "http://127.0.0.1:8738", Code::FORBIDDEN),
        (&secure, "https://127.0.0.1:8738", Code::FORBIDDEN),
        (&secure, "https://evil.example", Code::FORBIDDEN),
        (&secure, "null", Code::FORBIDDEN),
        (&plain, "http://127.0.0.1:8738", Code::OK),
        (&plain, "https://127.0.0.1:8738", Code::OK),
        (&plain, "https://127.0.0.1:8739", Code::FORBIDDEN),
    ] {
        for proxied in [None, Some("https"), Some("http")] {
            let mut headers = vec![("origin", origin)];
            headers.extend(proxied.map(|proto| ("x-forwarded-proto", proto)));
            let reply = sign_in(web, &headers).await;
            assert_eq!(reply.status, status, "{:?} {headers:?}", web.door());
        }
    }
}

/// What a proxy's `X-Forwarded-Proto` says changes nothing on the https door.
#[tokio::test]
async fn the_https_door_does_not_read_x_forwarded_proto() {
    let [_, secure] = doors(token_config());
    for proxied in ["http", "https", "http, https"] {
        let reply = sign_in(&secure, &[("x-forwarded-proto", proxied)]).await;
        let line = reply.header("set-cookie").expect("a cookie");
        assert!(line.starts_with("__Host-svolder_web_8739="), "{line}");
        assert!(line.ends_with("; Path=/; Secure"), "{line}");
    }
}

/// With the https door on, an `https://` address in `[web] url` may be that door's: the cookie of
/// the plain page stays one a plain page can set, and signs in there. Only a proxy that says the
/// browser came over https makes it `Secure`.
#[tokio::test]
async fn an_https_url_leaves_the_plain_doors_cookie_usable_while_https_is_on() {
    let [plain, _] = doors(WebConfig {
        https: true,
        url: Some("https://127.0.0.1:8739".into()),
        ..token_config()
    });
    let reply = sign_in(&plain, &[]).await;
    let line = reply.header("set-cookie").expect("a cookie");
    assert!(!line.contains("Secure"), "{line}");
    let (name, value) = cookie_of(&reply);
    assert_eq!(name, "svolder_web_8738");
    assert!(signs_in(&plain, &format!("{name}={value}")).await);
    let out = call(&plain, asks(HTTP, Method::POST, "/logout", "{}", &[])).await;
    assert_eq!(
        out.header("set-cookie"),
        Some("svolder_web_8738=; HttpOnly; SameSite=Strict; Max-Age=0")
    );
    let proxied = sign_in(&plain, &[("x-forwarded-proto", "https")]).await;
    let line = proxied.header("set-cookie").expect("a cookie");
    assert!(line.ends_with("; Secure"), "{line}");
}

/// Each door answers to its own address and to the names `[web]` gives, and not to the address of
/// the other.
#[tokio::test]
async fn each_door_answers_to_its_own_address() {
    let [plain, secure] = doors(WebConfig {
        hosts: vec!["pi.lan".into()],
        ..token_config()
    });
    for (web, host, status) in [
        (&plain, "127.0.0.1:8738", Code::OK),
        (&plain, "127.0.0.1:8739", Code::FORBIDDEN),
        (&plain, "pi.lan:8738", Code::OK),
        (&secure, "127.0.0.1:8739", Code::OK),
        (&secure, "localhost:8739", Code::OK),
        (&secure, "127.0.0.1:8738", Code::FORBIDDEN),
        (&secure, "pi.lan:8739", Code::OK),
        (&secure, "evil.example:8739", Code::FORBIDDEN),
    ] {
        let request = asks(web.door(), Method::GET, "/", "", &[("host", host)]);
        assert_eq!(call(web, request).await.status, status, "{host}");
    }
}

/// A name that `[web] hosts` or `[web] url` gives with the http port reaches the page at the https
/// port too, and one with another port stays at that one. The http door takes them as they stand.
#[tokio::test]
async fn a_name_with_the_http_port_reaches_the_https_door_too() {
    let [plain, secure] = doors(WebConfig {
        hosts: vec![
            "pi.lan:8738".into(),
            "[fd00::5]:8738".into(),
            "far.lan:9000".into(),
        ],
        url: Some("http://tv.lan:8738/".into()),
        ..token_config()
    });
    for (web, host, status) in [
        (&secure, "pi.lan:8739", Code::OK),
        (&secure, "[fd00::5]:8739", Code::OK),
        (&secure, "tv.lan:8739", Code::OK),
        (&secure, "far.lan:9000", Code::OK),
        (&secure, "far.lan:8739", Code::FORBIDDEN),
        (&secure, "pi.lan:9000", Code::FORBIDDEN),
        (&secure, "evil.example:8739", Code::FORBIDDEN),
        (&plain, "pi.lan:8738", Code::OK),
        (&plain, "tv.lan:8738", Code::OK),
        (&plain, "pi.lan:8739", Code::FORBIDDEN),
        (&plain, "tv.lan:8739", Code::FORBIDDEN),
    ] {
        let request = asks(web.door(), Method::GET, "/", "", &[("host", host)]);
        assert_eq!(call(web, request).await.status, status, "{host}");
    }
    // At the port https has by itself a browser names none.
    let usual = Door {
        bound: ([127, 0, 0, 1], 443).into(),
        tls: true,
    };
    let secure = plain.through(usual, None);
    for host in ["pi.lan", "tv.lan"] {
        let request = asks(usual, Method::GET, "/", "", &[("host", host)]);
        assert_eq!(call(&secure, request).await.status, Code::OK, "{host}");
    }
}

/// Cookies of other services on the same address come in one line with this one's: whatever bytes
/// they hold, and wherever they stand, the sign-in counts, on both doors.
#[tokio::test]
async fn a_strange_cookie_beside_it_ends_no_sign_in() {
    for web in doors(token_config()) {
        let (name, value) = cookie_of(&sign_in(&web, &[]).await);
        for (before, after) in [
            (&b"name=\xc3\xa9; "[..], &b""[..]),
            (b"", b"; name=\xff"),
            (b"\xe9; other=\"a=b\";", b" ;="),
        ] {
            let line = [before, format!("{name}={value}").as_bytes(), after].concat();
            let mut request = asks(web.door(), Method::GET, "/api/v1/session", "", &[]);
            let line = HeaderValue::from_bytes(&line).expect("a header");
            request.headers_mut().insert("cookie", line.clone());
            let said = test_support::json(&call(&web, request).await.body);
            assert_eq!(said["signed_in"], true, "{:?} {line:?}", web.door());
        }
    }
}

/// Every path of the router of `web`, as the router itself lists them.
fn paths(web: &Web) -> Vec<String> {
    let listed = format!("{:?}", router::router(web.clone()));
    let mut paths: Vec<String> = listed
        .split("RouteId(")
        .filter_map(|entry| entry.split_once("): \""))
        .filter(|(id, _)| id.bytes().all(|b| b.is_ascii_digit()))
        .filter_map(|(_, path)| path.split('"').next())
        .filter(|path| !path.contains("__private"))
        .map(str::to_string)
        .collect();
    paths.sort();
    paths.dedup();
    assert!(
        paths.len() > 50 && paths.iter().any(|path| path == "/api/v1/events"),
        "the router lists its paths in another way: {listed}"
    );
    paths
}

/// `path` with something in the place of each of its parameters.
fn filled(path: &str) -> String {
    path.replace("{device}", "dac")
        .replace("{key}", "volume")
        .replace("{band}", "1")
        .replace("{n}", "1")
        .replace("{job}", "1")
        .replace("{*file}", "core/frame.css")
}

/// The one route the encrypted door has beside those of the plain one is the file to trust, and
/// the plain door answers its path as any that does not exist.
#[tokio::test]
async fn the_doors_have_the_same_routes_but_for_the_file_to_trust() {
    let [plain, secure] = doors(token_config());
    let mut both = paths(&plain);
    both.push("/svolder.crt".to_string());
    both.sort();
    assert_eq!(paths(&secure), both);
    for method in [Method::GET, Method::POST] {
        let ask = |path| asks(HTTP, method.clone(), path, "{}", &[]);
        let there = call(&plain, ask("/svolder.crt")).await;
        let nowhere = call(&plain, ask("/nowhere")).await;
        assert_eq!(there.status, Code::NOT_FOUND);
        assert_eq!((there.headers, there.raw), (nowhere.headers, nowhere.raw));
    }
}

/// Who asks for a route, by the page that answers: a guest, who may read; a visitor nobody let in;
/// and someone who may read everything and change nothing.
#[derive(Debug, Clone, Copy)]
enum Visitor {
    Guest,
    Stranger,
    Reader,
}

/// `text` without the moments in it, which the daemon counts in milliseconds since 1970 and works
/// out anew for each answer.
fn timeless(text: &str) -> String {
    text.split(|c: char| !c.is_ascii_digit())
        .filter(|digits| digits.len() == 13)
        .fold(text.to_string(), |kept, moment| {
            kept.replace(moment, "THEN")
        })
}

/// What `web` answers `method` on `path`, with its address, its own cookie and every moment
/// taken out of it: a stream of events by its first two.
async fn told(web: &Web, method: &Method, path: &str) -> (Code, Vec<(String, String)>, String) {
    let request = asks(web.door(), method.clone(), path, "{}", &[]);
    let reply = test_support::call_or_first_events(web, request).await;
    let anywhere = |text: &str| text.replace(&address(web.door()), "HERE");
    let headers = reply
        .headers
        .iter()
        .map(|(name, value)| {
            let value = anywhere(value.to_str().unwrap());
            let own = value.starts_with(&auth::cookie_name(web.door()));
            match name == "set-cookie" && own {
                true => (name.to_string(), "the door's own cookie".to_string()),
                false => (name.to_string(), value),
            }
        })
        .collect();
    (reply.status, headers, timeless(&anywhere(&reply.body)))
}

/// Whoever has not signed in is told the same on both doors, and refused the same: on every route
/// of the router, asked and written to.
#[tokio::test]
async fn each_visitor_is_answered_the_same_on_both_doors_on_every_route() {
    let dac = fake_daemon("gungnir2-v2", "dac").await;
    for visitor in [Visitor::Guest, Visitor::Stranger, Visitor::Reader] {
        let fleet = Arc::clone(&dac.fleet);
        let plain = match visitor {
            Visitor::Guest => guest_page(fleet),
            Visitor::Stranger => closed_page(fleet),
            Visitor::Reader => read_only_page(fleet),
        };
        let secure = plain.through(HTTPS, None);
        for path in paths(&plain).iter().map(|path| filled(path)) {
            for method in [Method::GET, Method::POST] {
                let case = format!("{visitor:?} {method} {path}");
                // A reading's age moves on by itself: the answers count once two of the plain
                // door, one on each side of the encrypted one's, are the same.
                let mut before = told(&plain, &method, &path).await;
                let mut tries = 0;
                loop {
                    let answer = told(&secure, &method, &path).await;
                    let after = told(&plain, &method, &path).await;
                    if before == after {
                        assert_eq!(answer, before, "{case}");
                        break;
                    }
                    tries += 1;
                    assert!(tries < 50, "{case}: never twice the same");
                    before = after;
                }
            }
        }
    }
    dac.stop().await;
}

/// The sign-in page of the encrypted door has a link to the file a phone can be told to trust, and
/// whoever opens it gets the authority's certificate: one certificate, and no key, there or in any
/// other answer of the door. The plain door's sign-in page is without it.
#[tokio::test]
async fn the_encrypted_door_gives_the_file_to_trust_and_never_a_key() {
    let dac = fake_daemon("gungnir2-v2", "dac").await;
    let (shown, kept) = certificates(&token_config(), "to-trust");
    let plain = closed_page(Arc::clone(&dac.fleet));
    let secure = plain.through(HTTPS, Some(Arc::clone(&shown)));
    let get = |web: &Web, path: &str| asks(web.door(), Method::GET, path, "", &[]);
    let link = "href=\"svolder.crt\"";
    let page = call(&secure, get(&secure, "/")).await.body;
    // What to compare comes before the file.
    let compare = page.find("compare the certificate").expect("said");
    assert!(compare < page.find(link).expect("a link"), "{page}");
    assert!(!call(&plain, get(&plain, "/")).await.body.contains(link));

    let file = call(&secure, get(&secure, "/svolder.crt")).await;
    assert_eq!(file.status, Code::OK);
    assert_eq!(
        file.header("content-type"),
        Some("application/x-x509-ca-cert")
    );
    assert_eq!(
        file.header("content-disposition"),
        Some("attachment; filename=\"svolder.crt\"")
    );
    assert_eq!(file.header("cache-control"), Some("no-store"));
    assert!(file.body == shown.authority().expect("svolder's own"));
    assert_eq!(file.body.matches("-----BEGIN ").count(), 1);
    assert!(file.body.starts_with("-----BEGIN CERTIFICATE-----"));

    let keys: Vec<&str> = kept
        .iter()
        .filter(|(name, _)| name.contains("key"))
        .flat_map(|(_, text)| text.lines().filter(|line| line.len() > 40))
        .collect();
    assert!(keys.len() > 1, "the set holds two keys");
    let reader = read_only_page(Arc::clone(&dac.fleet)).through(HTTPS, Some(shown));
    for web in [&secure, &reader] {
        for path in paths(web).iter().map(|path| filled(path)) {
            for method in [Method::GET, Method::POST] {
                let request = asks(HTTPS, method, &path, "{}", &[]);
                let said = test_support::call_or_first_events(web, request).await.body;
                let leaks = said.contains("PRIVATE KEY") || keys.iter().any(|k| said.contains(k));
                assert!(!leaks, "{path} gives a key away");
            }
        }
    }
    dac.stop().await;
}

/// Whoever the page itself is shown to never sees the sign-in page: a phone that came by the code to
/// scan, a guest, everybody where there is no sign-in. The page tells Help of the file then, on the
/// encrypted door alone, and only while it is svolder's.
#[tokio::test]
async fn the_page_itself_knows_of_the_file_to_trust() {
    let (shown, _) = certificates(&token_config(), "page-trust");
    let files = Folder::new("page-own");
    let (own, _) = certificates(&own_files(token_config(), &files), "page-own-kept");
    let fleet = || Arc::new(Unavailable);
    let said = "data-to-trust=\"svolder.crt\"";
    for web in [guest_page(fleet()), read_only_page(fleet())] {
        for (web, told) in [
            (web.through(HTTPS, Some(Arc::clone(&shown))), true),
            (web.through(HTTPS, Some(Arc::clone(&own))), false),
            (web, false),
        ] {
            let page = call(&web, asks(web.door(), Method::GET, "/", "", &[])).await;
            assert!(page.body.contains("id=\"svolder-page\""));
            assert_eq!(page.body.contains(said), told, "{:?}", web.door());
        }
    }
}

/// With the person's own certificate there is no file of svolder's to trust: no link, and a 404
/// that says why.
#[tokio::test]
async fn with_a_certificate_of_the_persons_own_there_is_no_file_to_trust() {
    let files = Folder::new("no-file");
    let config = own_files(token_config(), &files);
    let (shown, _) = certificates(&config, "no-file-kept");
    let plain = web_with(config, Arc::new(Unavailable), Some(TOKEN));
    let secure = plain.through(HTTPS, Some(shown));
    let get = |path: &str| asks(HTTPS, Method::GET, path, "", &[]);
    let page = call(&secure, get("/")).await;
    assert!(page.body.contains("<title>Sign in"));
    assert!(!page.body.contains("svolder.crt"));
    let file = call(&secure, get("/svolder.crt")).await;
    assert_eq!(file.status, Code::NOT_FOUND);
    assert_eq!(
        test_support::json(&file.body)["error"],
        "the page shows your own certificate, so svolder has no file of its own to trust"
    );
}
