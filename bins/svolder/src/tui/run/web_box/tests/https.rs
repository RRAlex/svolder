// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What the loop does for the Web UI box's https: the daemon's requests, the file's keys with no
//! daemon, and the link over https.

use std::time::Instant;

use svolder_ipc::config::{ListenDefaults, WebAuth, WebConfig, WebGuest};
use svolder_ipc::{
    CertificateInfo, CertificateSource, Config, Fingerprints, HttpsOp, HttpsStatus, WebStatus,
};

use crate::test_support::stub_daemon::StubServer;
use crate::tui::app::{ConnChange, Intent};
use crate::tui::boxes::connections::Modal;
use crate::tui::boxes::web_box::WebBox;
use crate::tui::test_support::{frame, text};

use super::super::super::test_support::*;
use super::super::super::*;

fn serving(https: Option<HttpsStatus>) -> WebStatus {
    WebStatus::Listening {
        listen: "0.0.0.0:8738".parse().unwrap(),
        auth: WebAuth::Token,
        writes: true,
        guest: WebGuest::None,
        https,
    }
}

fn certificate() -> CertificateInfo {
    CertificateInfo {
        source: CertificateSource::Svolder,
        names: vec!["192.0.2.7".into()],
        last_day: "2028-12-26".into(),
        fingerprints: Fingerprints {
            normal: "AB".into(),
            quantum_proof: None,
        },
        notes: Vec::new(),
    }
}

fn listening_at(listen: &str) -> Option<HttpsStatus> {
    Some(HttpsStatus::Listening {
        listen: listen.parse().unwrap(),
        certificate: certificate(),
    })
}

/// A watching over a daemon that serves https as `web` says, with the Web UI box open.
async fn https_daemon(web: WebStatus) -> (StubServer, std::path::PathBuf, Watching) {
    let (daemon, path, mut watching) = on_a_daemon().await;
    daemon.lists_features(&[svolder_ipc::FEATURE_HTTPS]);
    daemon.says_web(Some(web.clone()), None);
    watching.app.overlays.conn.modal = Some(Modal::Web(WebBox::default()));
    watching.app.overlays.conn.web_status = Some(web);
    (daemon, path, watching)
}

fn file(path: &std::path::Path) -> WebConfig {
    Config::load_from_with(path, &ListenDefaults::default())
        .unwrap()
        .web
}

fn said(watching: &Watching) -> String {
    watching
        .app
        .toast()
        .map(|toast| toast.text.clone())
        .unwrap_or_default()
}

async fn carried(change: ConnChange, path: &std::path::Path, watching: Watching) -> Watching {
    let opener = opener_on_nothing(path.to_path_buf());
    let (mut look, _) = look_over(&state_home());
    taken(Intent::Connection(change), &opener, watching, &mut look).await
}

fn on(listen: &str) -> ConnChange {
    ConnChange::WebHttps(Some(listen.parse().unwrap()))
}

#[tokio::test]
async fn the_https_row_asks_the_daemon_and_writes_nothing_behind_it() {
    let (daemon, path, watching) = https_daemon(serving(listening_at("0.0.0.0:8739"))).await;
    let mut watching = carried(on("0.0.0.0:8739"), &path, watching).await;
    assert_eq!(said(&watching), "", "it stands as asked");
    assert_eq!(
        daemon.https_ops(),
        [HttpsOp::On {
            listen: Some("0.0.0.0:8739".parse().unwrap()),
            network: false
        }]
    );
    assert!(!file(&path).https, "no write behind the daemon");
    assert_eq!(daemon.reloads(), 0);
    daemon.says_web(Some(serving(None)), None);
    watching.app.dismiss_toast();
    let watching = carried(ConnChange::WebHttps(None), &path, watching).await;
    assert_eq!(said(&watching), "");
    assert_eq!(daemon.https_ops()[1], HttpsOp::Off { forget: false });
}

#[tokio::test]
async fn what_https_does_not_stand_at_is_said() {
    let failed = Some(HttpsStatus::Failed {
        listen: "0.0.0.0:8739".parse().unwrap(),
        error: "port in use".into(),
    });
    for (web, change, words) in [
        (
            WebStatus::Off,
            on("127.0.0.1:8739"),
            "https is written; it opens once the Web UI row is on",
        ),
        (serving(failed), on("127.0.0.1:8739"), "port in use"),
        (serving(None), on("127.0.0.1:8739"), "has not acted on it"),
        (
            serving(listening_at("0.0.0.0:8739")),
            ConnChange::WebHttps(None),
            "has not acted on it",
        ),
    ] {
        let (_daemon, path, watching) = https_daemon(web).await;
        let watching = carried(change, &path, watching).await;
        assert!(
            said(&watching).contains(words),
            "{words}: {}",
            said(&watching)
        );
    }
}

#[tokio::test]
async fn a_renewal_is_the_daemons_and_says_what_it_costs() {
    let (daemon, path, watching) = https_daemon(serving(listening_at("0.0.0.0:8739"))).await;
    let watching = carried(ConnChange::WebRenew, &path, watching).await;
    assert_eq!(daemon.https_ops(), [HttpsOp::Renew]);
    let words = said(&watching);
    assert!(words.contains("each browser asks once more"), "{words}");
    assert!(words.contains("needs the new file"), "{words}");

    // With no daemon there is nothing to renew, and nothing is written.
    drop(daemon);
    let before = std::fs::read_to_string(&path).unwrap();
    let mut watching = watching;
    watching.app.dismiss_toast();
    let watching = carried(ConnChange::WebRenew, &path, watching).await;
    assert!(
        said(&watching).contains("no daemon answers"),
        "{}",
        said(&watching)
    );
    assert_eq!(std::fs::read_to_string(&path).unwrap(), before);
}

#[tokio::test]
async fn with_no_daemon_the_https_row_writes_the_file() {
    let (daemon, path, watching) = https_daemon(serving(None)).await;
    drop(daemon);
    let watching = carried(on("0.0.0.0:8739"), &path, watching).await;
    let web = file(&path);
    assert!(web.https);
    assert_eq!(web.https_listen, "0.0.0.0:8739".parse().unwrap());
    let _ = carried(ConnChange::WebHttps(None), &path, watching).await;
    assert!(!file(&path).https);
}

/// This computer, chosen on the row, is written though it is the default address: `web https on`
/// moves only an https that nothing gives an address.
#[tokio::test]
async fn this_computer_chosen_on_the_row_is_named_in_the_file() {
    let (daemon, path, watching) = https_daemon(serving(None)).await;
    drop(daemon);
    let names_it = |path: &std::path::Path| {
        let text = std::fs::read_to_string(path).unwrap();
        text.lines()
            .any(|line| line.starts_with("https_listen = \"127.0.0.1:8739\""))
    };
    assert!(!names_it(&path), "the template only shows it");
    let _ = carried(on("127.0.0.1:8739"), &path, watching).await;
    assert!(file(&path).https);
    assert!(names_it(&path));
}

/// The two files are written in one edit, which the parser takes, and cleared in one.
#[tokio::test]
async fn the_two_files_are_written_and_cleared_together() {
    let (_daemon, path, watching) = https_daemon(serving(None)).await;
    let pair = Some(("/etc/c.pem".to_string(), "/etc/k.pem".to_string()));
    let watching = carried(ConnChange::WebCertificate(pair), &path, watching).await;
    let web = file(&path);
    assert_eq!(web.https_certificate.as_deref(), Some("/etc/c.pem"));
    assert_eq!(web.https_key.as_deref(), Some("/etc/k.pem"));
    assert_eq!(
        watching.app.overlays.conn.web.https_key.as_deref(),
        Some("/etc/k.pem"),
        "the box shows what the file holds"
    );
    let _ = carried(ConnChange::WebCertificate(None), &path, watching).await;
    let web = file(&path);
    assert!(web.https_certificate.is_none() && web.https_key.is_none());
}

#[tokio::test]
async fn a_daemon_too_old_for_https_is_told_to_restart_and_nothing_is_written() {
    let (daemon, path, watching) = https_daemon(serving(None)).await;
    daemon.lists_features(&[]);
    let watching = carried(on("127.0.0.1:8739"), &path, watching).await;
    assert!(
        said(&watching).contains("svolder daemon restart"),
        "{}",
        said(&watching)
    );
    assert!(daemon.https_ops().is_empty());
    assert!(!file(&path).https);
}

/// The link and the guest page go over https once the daemon serves it on the network, and are
/// made anew when it starts or stops doing so.
#[tokio::test]
async fn the_link_goes_over_https_once_https_reaches_the_network() {
    let (daemon, path, watching) = https_daemon(serving(None)).await;
    let opener = opener_on_nothing(path);
    let (mut look, _) = look_over(&state_home());
    let mut watching = taken(Intent::WebLink, &opener, watching, &mut look).await;
    web_box::settle(&mut watching).await;
    let link = |watching: &Watching| match &watching.app.overlays.conn.modal {
        Some(Modal::Web(web)) => web.link.clone().expect("a link").text,
        other => panic!("{other:?}"),
    };
    assert!(
        link(&watching).starts_with("http://"),
        "{}",
        link(&watching)
    );
    let https = serving(listening_at("192.0.2.7:8739"));
    daemon.says_web(Some(https.clone()), None);
    watching.app.overlays.conn.web_status = Some(https);
    web_box::tick(&mut watching, Instant::now());
    web_box::settle(&mut watching).await;
    assert!(
        link(&watching).starts_with("https://192.0.2.7:8739/#login="),
        "{}",
        link(&watching)
    );
}

/// Ask the daemon how it stands and take its answer in, as the loop does.
async fn heard(watching: &mut Watching, path: &std::path::Path) {
    watching.daemon_version = connect::ask_daemon(watching.backend.as_ref());
    let info = match watching.daemon_version.as_mut() {
        Some(ask) => ask.await.ok().flatten(),
        None => panic!("nothing to ask"),
    };
    connect::daemon_answered(watching, info, path);
}

/// [`heard`], as the loop takes the answer in: with what it reads again on its own side.
async fn answered(watching: &mut Watching, path: &std::path::Path, look: &Look) {
    watching.daemon_version = connect::ask_daemon(watching.backend.as_ref());
    let info = match watching.daemon_version.as_mut() {
        Some(ask) => ask.await.ok().flatten(),
        None => panic!("nothing to ask"),
    };
    connect::answered(watching, info, path, &look.token_site);
}

/// The frame with the Web UI box over the Settings it opens from.
fn drawn(watching: &mut Watching) -> String {
    watching.app.overlays.settings = Some(crate::tui::app::SettingsBox {
        category: crate::tui::screens::settings::CONNECT,
        row: 0,
    });
    text(&frame(&watching.app, 100, 50)).join("\n")
}

/// The rows come from the daemon's own answer: none while it has not answered, none from a daemon
/// without https, both from one with it, and this computer's address is noted for them.
#[tokio::test]
async fn the_rows_follow_the_daemons_answer() {
    let (daemon, path, mut watching) = on_a_daemon().await;
    watching.app.session.daemon = true;
    watching.app.overlays.conn.modal = Some(Modal::Web(WebBox::default()));
    assert!(watching.app.overlays.conn.daemon_up.is_none());
    let rows = drawn(&mut watching);
    assert!(
        !rows.contains("HTTPS") && !rows.contains("Certificate"),
        "{rows}"
    );

    daemon.says_web(Some(serving(None)), None);
    daemon.lists_features(&[]);
    heard(&mut watching, &path).await;
    let rows = drawn(&mut watching);
    assert!(rows.contains("Web UI"), "{rows}");
    assert!(
        !rows.contains("HTTPS") && !rows.contains("Certificate"),
        "{rows}"
    );

    daemon.lists_features(&[svolder_ipc::FEATURE_HTTPS]);
    daemon.says_web(Some(serving(listening_at("0.0.0.0:8739"))), None);
    let bogus = Some(std::net::Ipv4Addr::new(203, 0, 113, 9));
    watching.app.overlays.conn.lan = bogus;
    heard(&mut watching, &path).await;
    assert_eq!(
        watching.app.overlays.conn.lan,
        crate::commands::web::lan_here()
    );
    let rows = drawn(&mut watching);
    assert!(
        rows.contains("HTTPS") && rows.contains("https on 0.0.0.0:8739"),
        "{rows}"
    );
    watching.app.overlays.conn.lan = bogus;
    web_box::tick(&mut watching, Instant::now());
    assert_eq!(
        watching.app.overlays.conn.lan,
        crate::commands::web::lan_here()
    );
    watching.close().await;
}

/// What another terminal changed in `[web]` shows in the open box with the daemon's next answer:
/// each row that draws the file reads it again. A file that cannot be read leaves the rows as they
/// are.
#[tokio::test]
async fn a_change_made_elsewhere_reaches_the_open_box() {
    let (daemon, path, watching) = https_daemon(serving(listening_at("127.0.0.1:8739"))).await;
    let write = |edit: fn(&mut WebConfig)| Config::update_web(&path, edit).expect("written");
    write(|web| {
        web.enabled = true;
        web.https = true;
    });
    let (look, _) = look_over(&state_home());
    let mut watching = watching;
    answered(&mut watching, &path, &look).await;
    let rows = drawn(&mut watching);
    assert!(rows.contains("HTTPS         this computer"), "{rows}");
    assert!(rows.contains("Guest view    off"), "{rows}");

    write(|web| {
        web.https = false;
        web.guest = WebGuest::Read;
    });
    daemon.says_web(Some(serving(None)), None);
    answered(&mut watching, &path, &look).await;
    let rows = drawn(&mut watching);
    assert!(rows.contains("HTTPS         off"), "{rows}");
    assert!(rows.contains("Certificate   https is off"), "{rows}");
    assert!(rows.contains("Guest view    read-only"), "{rows}");

    std::fs::write(&path, "not a configuration").unwrap();
    answered(&mut watching, &path, &look).await;
    assert_eq!(drawn(&mut watching), rows);
    watching.close().await;
}

/// http on this computer and https on the network: a phone reaches the link over https.
#[tokio::test]
async fn a_link_over_https_reaches_a_phone_though_http_is_here() {
    let web = WebStatus::Listening {
        listen: "127.0.0.1:8738".parse().unwrap(),
        auth: WebAuth::Token,
        writes: true,
        guest: WebGuest::None,
        https: listening_at("192.0.2.7:8739"),
    };
    let (_daemon, path, mut watching) = https_daemon(web).await;
    watching.app.overlays.conn.web.listen = "127.0.0.1:8738".parse().unwrap();
    heard(&mut watching, &path).await;
    web_box::settle(&mut watching).await;
    let rows = drawn(&mut watching);
    assert!(rows.contains("https://192.0.2.7:8739/#login="), "{rows}");
    assert!(!rows.contains("cannot reach"), "{rows}");
    assert!(!rows.contains("plain page"), "{rows}");
}

/// The daemon keeps its codes across a restart of the web server, so a change to https or to the
/// certificate leaves the pairing code and the link on show.
#[tokio::test]
async fn a_change_of_https_leaves_the_codes_on_show() {
    let (daemon, path, watching) = https_daemon(serving(listening_at("0.0.0.0:8739"))).await;
    let opener = opener_on_nothing(path.clone());
    let (mut look, _) = look_over(&state_home());
    let mut watching = taken(Intent::WebPair, &opener, watching, &mut look).await;
    web_box::settle(&mut watching).await;
    let mut watching = carried(on("0.0.0.0:8739"), &path, watching).await;
    let shown = |watching: &Watching| match &watching.app.overlays.conn.modal {
        Some(Modal::Web(web)) => web.pair.clone().map(|code| code.text),
        other => panic!("{other:?}"),
    };
    assert!(shown(&watching).is_some(), "the pairing code went");
    assert!(watching.web_code.is_none(), "a new code was asked for");
    // A file write is told to the daemon twice: by the session, and to whatever daemon reads the
    // file now, which may have started since the switch was tried.
    daemon.says(None, Some(&path.display().to_string()));
    let pair = Some(("/etc/c.pem".to_string(), "/etc/k.pem".to_string()));
    watching = carried(ConnChange::WebCertificate(pair), &path, watching).await;
    assert_eq!(daemon.reloads(), 2);
    assert!(shown(&watching).is_some(), "the pairing code went");
}

/// The Certificate row right after the switch is the switch's own answer, and an answer that was
/// asked for before it does not take that back.
#[tokio::test]
async fn the_certificate_row_follows_the_switch_past_an_older_answer() {
    let (daemon, path, mut watching) = https_daemon(serving(None)).await;
    watching.app.session.daemon = true;
    Config::update_web(&path, |web| web.enabled = true).expect("written");
    let (look, _) = look_over(&state_home());
    answered(&mut watching, &path, &look).await;

    // An ask made before the switch, its answer not taken in yet.
    let info = connect::ask_daemon(watching.backend.as_ref())
        .expect("a daemon to ask")
        .await
        .expect("answered");
    let (older, on_its_way) = tokio::sync::oneshot::channel();
    older.send(info).expect("the receiver is held");
    watching.daemon_version = Some(on_its_way);

    // The daemon writes the file and serves; the stub only does the second.
    Config::https_on(&path, Some("0.0.0.0:8739".parse().unwrap()), false).expect("written");
    daemon.says_web(Some(serving(listening_at("0.0.0.0:8739"))), None);
    let mut watching = carried(on("0.0.0.0:8739"), &path, watching).await;
    let certificate = "Certificate   until 2028-12-26";
    let rows = drawn(&mut watching);
    assert!(rows.contains(certificate), "{rows}");

    let info = match watching.daemon_version.as_mut() {
        Some(ask) => ask.await.ok().flatten(),
        None => panic!("the daemon is asked again"),
    };
    connect::answered(&mut watching, info, &path, &look.token_site);
    let rows = drawn(&mut watching);
    assert!(rows.contains(certificate), "{rows}");
    watching.close().await;
}

/// A `[web] url` written elsewhere while the box is open makes the link and the guest page again.
#[tokio::test]
async fn a_url_written_elsewhere_makes_the_link_again() {
    let web = WebStatus::Listening {
        listen: "127.0.0.1:8738".parse().unwrap(),
        auth: WebAuth::Token,
        writes: true,
        guest: WebGuest::Read,
        https: None,
    };
    let (_daemon, path, mut watching) = https_daemon(web).await;
    watching.app.session.daemon = true;
    let write = |edit: fn(&mut WebConfig)| Config::update_web(&path, edit).expect("written");
    write(|web| web.enabled = true);
    let (look, _) = look_over(&state_home());
    answered(&mut watching, &path, &look).await;
    web_box::settle(&mut watching).await;
    let unreached = "no address a phone can reach was found";
    let url = "https://svolder.home.lan/";

    let text = std::fs::read_to_string(&path).unwrap();
    let text = text.replacen("\n[web]\n", &format!("\n[web]\nurl = \"{url}\"\n"), 1);
    std::fs::write(&path, text).unwrap();
    assert_eq!(file(&path).url.as_deref(), Some(url));
    answered(&mut watching, &path, &look).await;
    web_box::tick(&mut watching, Instant::now());
    web_box::settle(&mut watching).await;
    let Some(Modal::Web(shown)) = &watching.app.overlays.conn.modal else {
        panic!("closed")
    };
    let link = shown.link.as_ref().expect("a link").text.clone();
    assert!(link.starts_with(url), "{link}");
    assert_eq!(shown.page.as_ref().expect("a guest page").url, url);
    let rows = drawn(&mut watching);
    assert!(!rows.contains(unreached), "{rows}");
    watching.close().await;
}
