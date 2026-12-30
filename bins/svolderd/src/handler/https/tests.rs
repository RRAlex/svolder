// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use svolder_ipc::{
    CODE_USAGE, CertificateInfo, Config, HttpsOp, HttpsStatus, Request, Response, WebStatus,
};
use tokio::io::AsyncReadExt;
use tokio::net::TcpStream;

use crate::handler::Daemon;
use crate::handler::tests::{daemon_on, daemon_over};
use crate::web::certificate::tests::at_the_files;
use crate::web::test_support::{Folder, own_files};
use crate::writer::Origin;

/// The web UI on, with no token to make, and each address on a loopback port the system picks.
const WEB_ON: &str = "schema = 1\n\n[web]\nenabled = true\nlisten = \"127.0.0.1:0\"\n\
                      https_listen = \"127.0.0.1:0\"\nauth = \"none\"\n";

fn every_op() -> [HttpsOp; 7] {
    [
        HttpsOp::On {
            listen: None,
            network: false,
        },
        HttpsOp::On {
            listen: Some(([127, 0, 0, 1], 0).into()),
            network: false,
        },
        HttpsOp::On {
            listen: None,
            network: true,
        },
        HttpsOp::Off { forget: false },
        HttpsOp::Off { forget: true },
        HttpsOp::Renew,
        HttpsOp::Authority,
    ]
}

/// Every op from the web UI, the MCP server and the MQTT client is refused with the way round, and
/// the configuration file stays as it was. The web UI's covers a guest and a signed-in browser
/// alike: both reach the daemon as the web UI.
#[tokio::test]
async fn only_a_client_of_the_socket_may_send_an_https_op() {
    let (dir, path, daemon) = daemon_on("https-origin", WEB_ON);
    for (origin, who) in [
        (Origin::Web, "the web page"),
        (Origin::Mcp, "the MCP server"),
        (Origin::Mqtt, "the MQTT client"),
    ] {
        for op in every_op() {
            let answer = daemon
                .handle_from(origin, Request::Https { op: op.clone() })
                .await;
            assert_eq!(
                answer,
                Response::error(
                    CODE_USAGE,
                    format!("https is set up from this computer's terminal, not from {who}")
                ),
                "{op:?}"
            );
        }
    }
    assert_eq!(std::fs::read_to_string(&path).unwrap(), WEB_ON);
    for op in every_op() {
        let answer = daemon
            .handle_from(Origin::Socket, Request::Https { op: op.clone() })
            .await;
        assert!(
            !matches!(&answer, Response::Error { message, .. } if message.contains("not from")),
            "{op:?}: {answer:?}"
        );
    }
    daemon.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}

/// A file a person wrote, its web UI off so that nothing opens.
const HAND: &str = "# my notes\nschema = 1\n\n[web]\n# the page\nenabled = false # later\n";

async fn op(daemon: &Arc<Daemon>, op: HttpsOp) -> Response {
    daemon
        .handle_from(Origin::Socket, Request::Https { op })
        .await
}

/// `on` writes `https = true` and the address it is given, `off` writes `false`, and a
/// hand-written file keeps its comments through both. With the web UI off the key is written all
/// the same and the answer is a web UI that is off.
#[tokio::test]
async fn on_and_off_write_their_keys_and_keep_the_comments() {
    let (dir, path, daemon) = daemon_on("https-switch", HAND);
    let listen = "0.0.0.0:9443".parse().unwrap();
    let kept = |text: &str| {
        for line in ["# my notes", "# the page", "enabled = false # later"] {
            assert!(text.contains(line), "{line}: {text}");
        }
    };
    for (sent, on) in [
        (
            HttpsOp::On {
                listen: Some(listen),
                network: false,
            },
            true,
        ),
        (
            HttpsOp::On {
                listen: None,
                network: false,
            },
            true,
        ),
        (HttpsOp::Off { forget: false }, false),
    ] {
        let answer = op(&daemon, sent.clone()).await;
        assert!(
            matches!(
                answer,
                Response::ServerSwitch {
                    web: WebStatus::Off,
                    ..
                }
            ),
            "{sent:?}: {answer:?}"
        );
        let text = std::fs::read_to_string(&path).unwrap();
        kept(&text);
        let web = Config::parse(&text).unwrap().web;
        assert_eq!((web.https, web.https_listen), (on, listen), "{sent:?}");
    }
    daemon.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}

/// A write the configuration refuses is answered with why, and the file stays as it was.
#[tokio::test]
async fn a_refused_write_says_why_and_changes_nothing() {
    let (dir, path, daemon) = daemon_on("https-refused", HAND);
    let answer = op(
        &daemon,
        HttpsOp::On {
            listen: Some("0.0.0.0:8738".parse().unwrap()),
            network: false,
        },
    )
    .await;
    assert!(
        matches!(&answer, Response::Error { message, .. } if message.contains("a port each")),
        "{answer:?}"
    );
    assert_eq!(std::fs::read_to_string(&path).unwrap(), HAND);
    daemon.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}

/// Asked for the network, the daemon judges by its own file: an address it names stays, the
/// default one written out included, a file that names none is moved, and a page with no sign-in
/// stays on this computer, none of it refused.
#[tokio::test]
async fn the_network_is_chosen_by_the_file_the_daemon_reads() {
    for (text, stands) in [
        (HAND.to_string(), "0.0.0.0:8739"),
        (
            format!("{HAND}https_listen = \"127.0.0.1:19443\"\n"),
            "127.0.0.1:19443",
        ),
        (
            format!("{HAND}https_listen = \"127.0.0.1:8739\"\n"),
            "127.0.0.1:8739",
        ),
        (format!("{HAND}auth = \"none\"\n"), "127.0.0.1:8739"),
    ] {
        let (dir, path, daemon) = daemon_on("https-network", &text);
        let sent = HttpsOp::On {
            listen: None,
            network: true,
        };
        let answer = op(&daemon, sent).await;
        assert!(
            matches!(answer, Response::ServerSwitch { .. }),
            "{text}: {answer:?}"
        );
        let web = Config::load_from(&path).unwrap().web;
        assert_eq!(
            (web.https, web.https_listen),
            (true, stands.parse().unwrap()),
            "{text}"
        );
        daemon.shutdown().await;
        let _ = std::fs::remove_dir_all(&dir);
    }
}

/// A status with https elsewhere than the address just written is from before the reload, and
/// is answered without it; the same address, and any with port 0, stay.
#[test]
fn a_status_from_before_the_write_is_not_passed_on() {
    let serving = |listen: &str| Response::ServerSwitch {
        web: WebStatus::Listening {
            listen: "127.0.0.1:8738".parse().unwrap(),
            auth: svolder_ipc::config::WebAuth::Token,
            writes: true,
            guest: svolder_ipc::config::WebGuest::None,
            https: Some(svolder_ipc::HttpsStatus::Failed {
                listen: listen.parse().unwrap(),
                error: "taken".to_string(),
            }),
        },
        mcp: svolder_ipc::McpStatus::Off,
    };
    let has_https = |answer: Response| {
        matches!(
            answer,
            Response::ServerSwitch {
                web: WebStatus::Listening { https: Some(_), .. },
                ..
            }
        )
    };
    let written = "0.0.0.0:8739".parse().unwrap();
    assert!(!has_https(super::without_stale(
        serving("127.0.0.1:8739"),
        written
    )));
    assert!(has_https(super::without_stale(
        serving("0.0.0.0:8739"),
        written
    )));
    assert!(has_https(super::without_stale(
        serving("127.0.0.1:40000"),
        "127.0.0.1:0".parse().unwrap()
    )));
}

/// Where the http page listens, and where https listens and what it shows, by the state `web`.
fn both_doors(web: WebStatus) -> (SocketAddr, SocketAddr, CertificateInfo) {
    match web {
        WebStatus::Listening {
            listen: plain,
            https:
                Some(HttpsStatus::Listening {
                    listen,
                    certificate,
                }),
            ..
        } => (plain, listen, certificate),
        other => panic!("not both: {other:?}"),
    }
}

/// `daemon`'s web UI as an answer to a switch gives it.
fn web_in(answer: Response) -> WebStatus {
    match answer {
        Response::ServerSwitch { web, .. } => web,
        other => panic!("refused: {other:?}"),
    }
}

/// Whether the server has closed `connection`, given a moment to do so.
async fn closed(connection: &mut TcpStream) -> bool {
    let mut byte = [0; 1];
    let read = tokio::time::timeout(Duration::from_millis(200), connection.read(&mut byte));
    matches!(read.await, Ok(Ok(0) | Err(_)))
}

/// `on` answers with both addresses once https serves, and `off` with http alone: the file is
/// followed at once, and the http page is there throughout.
#[tokio::test]
async fn on_opens_https_and_off_closes_it() {
    let (dir, path, daemon) = daemon_on("https-opens", WEB_ON);
    let on = HttpsOp::On {
        listen: None,
        network: false,
    };
    let (plain, secure, _) = both_doors(web_in(op(&daemon, on).await));
    assert!(Config::load_from(&path).unwrap().web.https);
    for door in [plain, secure] {
        assert!(TcpStream::connect(door).await.is_ok(), "{door}");
    }
    let off = web_in(op(&daemon, HttpsOp::Off { forget: false }).await);
    let WebStatus::Listening { listen, https, .. } = off else {
        panic!("http went too: {off:?}");
    };
    assert_eq!(https, None);
    assert!(TcpStream::connect(listen).await.is_ok());
    assert!(TcpStream::connect(secure).await.is_err());
    daemon.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}

/// https that takes longer to open than the answer waits holds nothing else up: the answer, the
/// status and `web pair` have the page that serves over http, and https as still opening. It serves
/// once it is ready.
#[tokio::test]
async fn while_https_opens_the_page_is_there_for_everybody() {
    let (dir, _, daemon) = daemon_waiting("https-slow", WEB_ON, SHORT);
    daemon.reload_all().await.expect("a reload");
    let others = at_the_files();
    let on = HttpsOp::On {
        listen: None,
        network: false,
    };
    let answered = web_in(op(&daemon, on).await);
    // A busy machine may not have come as far as the door within the wait: the answer then is the
    // page as it was.
    if !matches!(answered, WebStatus::Listening { https: None, .. }) {
        still_opening(&answered);
    }
    let opening = || {
        !matches!(
            daemon.web.status(),
            WebStatus::Listening { https: None, .. }
        )
    };
    until("https is opening", opening).await;
    let version = daemon.handle_from(Origin::Socket, Request::Version).await;
    let Response::Version(version) = version else {
        panic!("no version: {version:?}");
    };
    let listen = still_opening(version.web.as_ref().expect("a page"));
    assert!(TcpStream::connect(listen).await.is_ok());
    let code = daemon.handle_from(Origin::Socket, Request::WebPair).await;
    assert!(matches!(code, Response::WebPair { .. }), "{code:?}");
    drop(others);
    let serves = || {
        let web = daemon.web.status();
        matches!(
            web,
            WebStatus::Listening {
                https: Some(HttpsStatus::Listening { .. }),
                ..
            }
        )
    };
    until("https opens", serves).await;
    daemon.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}

/// A reload that finds `[web]` changed starts both doors anew; one that finds it as it was leaves
/// both, and what is open on them, alone.
#[tokio::test]
async fn a_change_of_the_section_restarts_both_doors() {
    let text = format!("{WEB_ON}https = true\n");
    let (dir, path, daemon) = daemon_on("https-restart", &text);
    daemon.reload_all().await.expect("a reload");
    let (plain, secure, certificate) = both_doors(daemon.web.status());
    let mut open = [
        TcpStream::connect(plain).await.expect("http"),
        TcpStream::connect(secure).await.expect("https"),
    ];
    daemon.reload_all().await.expect("a reload");
    assert_eq!(
        both_doors(daemon.web.status()),
        (plain, secure, certificate.clone())
    );
    for connection in &mut open {
        assert!(!closed(connection).await, "{connection:?}");
    }
    std::fs::write(&path, format!("{text}writes = false\n")).unwrap();
    daemon.reload_all().await.expect("a reload");
    for connection in &mut open {
        assert!(closed(connection).await, "{connection:?}");
    }
    let (_, _, after) = both_doors(daemon.web.status());
    assert_eq!(
        after, certificate,
        "the certificate is the one that was kept"
    );
    daemon.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}

/// A reload that leaves `[web]` as it was has https look at its certificate: one the person has
/// put in the place of another is shown on the same port.
#[tokio::test]
async fn a_reload_shows_a_certificate_that_was_replaced() {
    let files = Folder::new("reload-files");
    let web = own_files(Default::default(), &files);
    let named = |file: Option<String>| file.expect("a file");
    let text = format!(
        "{WEB_ON}https = true\nhttps_certificate = \"{}\"\nhttps_key = \"{}\"\n",
        named(web.https_certificate),
        named(web.https_key),
    );
    let (dir, _, daemon) = daemon_on("https-replaced", &text);
    daemon.reload_all().await.expect("a reload");
    let (plain, secure, first) = both_doors(daemon.web.status());
    own_files(Default::default(), &files);
    daemon.reload_all().await.expect("a reload");
    let (http, https, next) = both_doors(daemon.web.status());
    assert_eq!((http, https), (plain, secure));
    assert_ne!(next.fingerprints, first.fingerprints);
    daemon.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}

/// The words `answer` refuses in.
fn refused(answer: Response) -> String {
    match answer {
        Response::Error { message, .. } => message,
        other => panic!("not refused: {other:?}"),
    }
}

/// The file to trust in `answer`.
fn file_in(answer: Response) -> String {
    match answer {
        Response::HttpsAuthority { certificate } => certificate,
        other => panic!("no file: {other:?}"),
    }
}

/// `renew` shows a new certificate on the same two ports and writes nothing to the configuration.
#[tokio::test]
async fn renew_shows_a_new_certificate_and_restarts_nothing() {
    let text = format!("{WEB_ON}https = true\n");
    let (dir, path, daemon) = daemon_on("https-renew", &text);
    daemon.reload_all().await.expect("a reload");
    let (plain, secure, first) = both_doors(daemon.web.status());
    let mut open = TcpStream::connect(plain).await.expect("http");
    let (http, https, next) = both_doors(web_in(op(&daemon, HttpsOp::Renew).await));
    assert_eq!((http, https), (plain, secure));
    assert_ne!(next.fingerprints, first.fingerprints);
    assert!(!closed(&mut open).await);
    assert_eq!(std::fs::read_to_string(&path).unwrap(), text);
    daemon.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}

/// `renew` is refused where https does not serve, in words that say why: the web UI is off, https
/// is off, or https is on and failed, with the reason its state gives.
#[tokio::test]
async fn renew_is_refused_with_the_reason_https_does_not_serve() {
    let taken = std::net::TcpListener::bind("127.0.0.1:0").expect("a free port");
    let port = taken.local_addr().unwrap();
    let failing = WEB_ON.replace(
        "https_listen = \"127.0.0.1:0\"",
        &format!("https = true\nhttps_listen = \"{port}\""),
    );
    for (text, why) in [
        (HAND, "the web UI is off"),
        (WEB_ON, "https is off: `svolder web https on` turns it on"),
        (failing.as_str(), "in use"),
    ] {
        let (dir, _, daemon) = daemon_on("https-no-renew", text);
        daemon.reload_all().await.expect("a reload");
        let said = refused(op(&daemon, HttpsOp::Renew).await);
        assert!(said.contains(why), "{said}");
        if let WebStatus::Listening {
            https: Some(HttpsStatus::Failed { error, .. }),
            ..
        } = daemon.web.status()
        {
            assert!(said.contains(&error), "{said}");
        }
        daemon.shutdown().await;
        let _ = std::fs::remove_dir_all(&dir);
    }
}

/// The file to trust is the authority's certificate while https serves, the same one from the disk
/// once https is off, and refused with the reason where there is none.
#[tokio::test]
async fn the_file_to_trust_is_had_while_https_is_on_and_after() {
    let (dir, _, daemon) = daemon_on("https-authority", WEB_ON);
    daemon.reload_all().await.expect("a reload");
    let none = refused(op(&daemon, HttpsOp::Authority).await);
    assert!(none.contains("svolder has no certificate"), "{none}");
    let on = HttpsOp::On {
        listen: None,
        network: false,
    };
    both_doors(web_in(op(&daemon, on).await));
    let state = dir.join("state");
    let kept = std::fs::read_to_string(state.join("web-authority.pem")).expect("kept");
    // What is shown is in memory: the disk is not asked.
    std::fs::rename(&state, dir.join("aside")).expect("moved");
    let file = file_in(op(&daemon, HttpsOp::Authority).await);
    assert!(file == kept && file.starts_with("-----BEGIN CERTIFICATE-----"));
    assert_eq!(file.matches("-----BEGIN ").count(), 1);
    std::fs::rename(dir.join("aside"), &state).expect("moved back");
    web_in(op(&daemon, HttpsOp::Off { forget: false }).await);
    assert!(file_in(op(&daemon, HttpsOp::Authority).await) == kept);
    daemon.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}

/// A wait for a reload that a test can sit out.
const SHORT: Duration = Duration::from_millis(100);

/// [`daemon_on`], waiting `wait` for the reload it asks for.
fn daemon_waiting(tag: &str, text: &str, wait: Duration) -> (PathBuf, PathBuf, Arc<Daemon>) {
    let (dir, path, daemon) = daemon_on(tag, text);
    drop(daemon);
    let mut daemon =
        daemon_over(path.clone(), dir.join("profiles")).with_state_dir(dir.join("state"));
    daemon.reload_wait = wait;
    (dir, path, daemon.shared())
}

/// The address of the page in `web`, which serves over http while https is still opening.
fn still_opening(web: &WebStatus) -> SocketAddr {
    let WebStatus::Listening {
        listen,
        https: Some(HttpsStatus::Failed { error, .. }),
        ..
    } = web
    else {
        panic!("not the page, with https opening: {web:?}");
    };
    assert_eq!(error, "it is still opening");
    *listen
}

/// Whether `daemon` serves the page over http alone.
fn without_https(daemon: &Daemon) -> bool {
    let web = daemon.web.status();
    matches!(web, WebStatus::Listening { https: None, .. })
}

/// Wait until `holds`, which is `what` a test waits for.
async fn until(what: &str, holds: impl Fn() -> bool) {
    let wait = async {
        while !holds() {
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
    };
    let done = tokio::time::timeout(Duration::from_secs(5), wait).await;
    assert!(done.is_ok(), "{what}: not in five seconds");
}

/// The files of svolder's own certificate in `dir`, the daemon's folder.
fn certificates_in(dir: &Path) -> Vec<String> {
    let Ok(state) = std::fs::read_dir(dir.join("state")) else {
        return Vec::new();
    };
    let names = state.map(|entry| entry.expect("a file").file_name());
    let mut names: Vec<String> = names.map(|n| n.to_string_lossy().into_owned()).collect();
    names.retain(|name| name.starts_with("web-"));
    names.sort();
    names
}

const FORGET: HttpsOp = HttpsOp::Off { forget: true };

/// `off` keeps svolder's certificate for the next time, and with `forget` it is deleted once https
/// is closed, also when https is off already. https that is turned on again has a new one.
#[tokio::test]
async fn off_with_forget_deletes_the_certificate_once_https_is_closed() {
    let (dir, path, daemon) = daemon_on("https-forget", WEB_ON);
    let on = HttpsOp::On {
        listen: None,
        network: false,
    };
    let (_, _, first) = both_doors(web_in(op(&daemon, on.clone()).await));
    web_in(op(&daemon, HttpsOp::Off { forget: false }).await);
    assert_eq!(certificates_in(&dir).len(), 5);
    let (_, _, kept) = both_doors(web_in(op(&daemon, on.clone()).await));
    assert_eq!(kept, first);
    for _ in 0..2 {
        let web = web_in(op(&daemon, FORGET).await);
        assert!(
            matches!(web, WebStatus::Listening { https: None, .. }),
            "{web:?}"
        );
        assert_eq!(certificates_in(&dir), [] as [String; 0]);
        assert!(!Config::load_from(&path).unwrap().web.https);
    }
    let (_, secure, next) = both_doors(web_in(op(&daemon, on).await));
    assert_ne!(next.fingerprints, first.fingerprints);
    web_in(op(&daemon, FORGET).await);
    assert!(TcpStream::connect(secure).await.is_err());
    assert_eq!(certificates_in(&dir), [] as [String; 0]);
    daemon.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}

/// A reload that failed leaves https on: nothing is deleted, and the refusal says that `https =
/// false` is written, that the files are kept and why. Once the reload works they go.
#[tokio::test]
async fn off_with_forget_keeps_the_files_while_a_reload_fails() {
    let text = format!("{WEB_ON}https = true\n");
    let (dir, path, daemon) = daemon_on("https-forget-fails", &text);
    daemon.reload_all().await.expect("a reload");
    let (_, secure, _) = both_doors(daemon.web.status());
    let kept = certificates_in(&dir);
    assert_eq!(kept.len(), 5);
    let broken = dir.join("profiles").join("broken.toml");
    std::fs::write(&broken, "not a profile").unwrap();
    assert!(daemon.reload_all().await.is_err(), "the reload fails");
    let said = refused(op(&daemon, FORGET).await);
    for part in [
        "https = false is written",
        "certificate and key are kept",
        "the reload failed",
    ] {
        assert!(said.contains(part), "{said}");
    }
    assert!(!Config::load_from(&path).unwrap().web.https);
    assert_eq!(certificates_in(&dir), kept);
    assert!(TcpStream::connect(secure).await.is_ok(), "https goes on");
    std::fs::remove_file(&broken).unwrap();
    web_in(op(&daemon, FORGET).await);
    assert_eq!(certificates_in(&dir), [] as [String; 0]);
    daemon.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}

/// A reload that is not done within its wait keeps the files too, and says so; nothing is deleted
/// later on either.
#[tokio::test]
async fn off_with_forget_keeps_the_files_while_a_reload_is_not_done() {
    let text = format!("{WEB_ON}https = true\n");
    let (dir, path, daemon) = daemon_waiting("https-forget-waits", &text, SHORT);
    daemon.reload_all().await.expect("a reload");
    let kept = certificates_in(&dir);
    assert_eq!(kept.len(), 5);
    let reloading = daemon.reloading.lock().await;
    let said = refused(op(&daemon, FORGET).await);
    for part in [
        "https = false is written",
        "certificate and key are kept",
        "still reloading",
    ] {
        assert!(said.contains(part), "{said}");
    }
    assert_eq!(certificates_in(&dir), kept);
    drop(reloading);
    until("https closes", || without_https(&daemon)).await;
    drop(daemon.reloading.lock().await);
    assert_eq!(certificates_in(&dir), kept);
    assert!(!Config::load_from(&path).unwrap().web.https);
    daemon.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}

/// A deletion that does not get its turn at the files in time is answered as one that kept them, and
/// it does keep them: they do not go later, when https may be on again.
#[test]
fn off_with_forget_deletes_nothing_once_it_has_said_that_it_did_not() {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .expect("a runtime");
    let (dir, kept) = runtime.block_on(async {
        let text = format!("{WEB_ON}https = true\n");
        let (dir, _, daemon) = daemon_on("https-forget-late", &text);
        daemon.reload_all().await.expect("a reload");
        let kept = certificates_in(&dir);
        assert_eq!(kept.len(), 5);
        let others = at_the_files();
        let forgetting = tokio::spawn({
            let daemon = Arc::clone(&daemon);
            async move { op(&daemon, FORGET).await }
        });
        let waits = || without_https(&daemon) && daemon.reloading.try_lock().is_err();
        until("the deletion holds the reload", waits).await;
        tokio::time::pause();
        tokio::time::advance(crate::http::SETUP_TIMEOUT + Duration::from_millis(1)).await;
        let said = refused(forgetting.await.expect("an answer"));
        for part in [
            "https = false is written",
            "certificate and key are kept",
            "could not be deleted within 5 s",
        ] {
            assert!(said.contains(part), "{said}");
        }
        tokio::time::resume();
        drop(others);
        daemon.shutdown().await;
        (dir, kept)
    });
    // Waits for every thread, the one whose turn has come now included.
    drop(runtime);
    assert_eq!(certificates_in(&dir), kept);
    let _ = std::fs::remove_dir_all(&dir);
}

/// The deletion holds `reloading`: https that is turned on meanwhile opens after it, with a
/// certificate that is whole.
#[tokio::test]
async fn no_https_opens_while_the_certificate_is_deleted() {
    let text = format!("{WEB_ON}https = true\n");
    let (dir, _, daemon) = daemon_on("https-forget-turns", &text);
    daemon.reload_all().await.expect("a reload");
    let others = at_the_files();
    let forgetting = tokio::spawn({
        let daemon = Arc::clone(&daemon);
        async move { op(&daemon, FORGET).await }
    });
    // The reload is done, and the deletion waits for its turn at the files.
    let waits = || without_https(&daemon) && daemon.reloading.try_lock().is_err();
    until("the deletion holds the reload", waits).await;
    tokio::time::sleep(Duration::from_millis(20)).await;
    assert!(waits(), "a reload may start");
    drop(others);
    web_in(forgetting.await.expect("an answer"));
    assert_eq!(certificates_in(&dir), [] as [String; 0]);
    daemon.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}
