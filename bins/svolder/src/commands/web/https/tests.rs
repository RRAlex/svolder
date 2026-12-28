// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! `web https on|off` and `web certificate` over a stub daemon and files of each case's own.

use std::net::Ipv4Addr;
use std::path::PathBuf;

use svolder_ipc::config::{WebAuth, WebGuest};
use svolder_ipc::socket::daemon_version::RESTART_COMMAND;
use svolder_ipc::{
    CertificateInfo, CertificateSource, Client, Config, FEATURE_HTTPS, Fingerprints, HttpsOp,
    HttpsStatus, Response, WebStatus,
};

use super::*;
use crate::commands::web::{link_base, open_base, pair_base};
use crate::test_support::stub_daemon::{STUB_AUTHORITY, StubServer, stub_daemon_at};
use crate::test_support::{short_socket, temp_dir};

async fn stub() -> StubServer {
    let daemon = stub_daemon_at(short_socket("svk2")).await;
    Client::connect(&daemon.socket)
        .await
        .expect("the stub daemon answers on its socket");
    daemon.lists_features(&[FEATURE_HTTPS]);
    daemon
}

fn addr(text: &str) -> SocketAddr {
    text.parse().unwrap()
}

fn certificate(source: CertificateSource) -> CertificateInfo {
    CertificateInfo {
        source,
        names: vec!["myhost.local".to_string(), "192.168.1.9".to_string()],
        last_day: "2028-12-27".to_string(),
        fingerprints: Fingerprints {
            normal: "AA:BB".to_string(),
            quantum_proof: Some("CC:DD".to_string()),
        },
        notes: vec!["a note of the daemon's".to_string()],
    }
}

fn served_on(listen: &str) -> HttpsStatus {
    HttpsStatus::Listening {
        listen: addr(listen),
        certificate: certificate(CertificateSource::Svolder),
    }
}

fn failed() -> HttpsStatus {
    HttpsStatus::Failed {
        listen: addr("0.0.0.0:8739"),
        error: "Address already in use".to_string(),
    }
}

fn web(listen: &str, https: Option<HttpsStatus>) -> WebStatus {
    WebStatus::Listening {
        listen: addr(listen),
        auth: WebAuth::Token,
        writes: true,
        guest: WebGuest::None,
        https,
    }
}

fn says(failed: Result<Said, Failed>) -> String {
    failed.expect_err("it fails").to_string()
}

/// `on` asks for the network's address where the file has the default, shows where https
/// stands with its fingerprints, and says the one line about http when that is on the network.
#[tokio::test]
async fn on_asks_for_the_network_and_shows_the_fingerprints() {
    let dir = temp_dir("https-on");
    let own = dir.0.join("config.toml");
    let daemon = stub().await;
    daemon.says_web(
        Some(web("0.0.0.0:8738", Some(served_on("0.0.0.0:8739")))),
        None,
    );

    let said = on(&daemon.socket, &own).await.expect("https on");
    assert_eq!(
        daemon.https_ops(),
        [HttpsOp::On {
            listen: None,
            network: true
        }]
    );
    assert!(!own.exists(), "the daemon is the writer");
    for line in [
        "https: listening on 0.0.0.0:8739 (svolder's certificate, until 2028-12-27)",
        "SHA-256 normal: AA:BB",
        "SHA-256 quantum-proof: CC:DD",
        "names: myhost.local, 192.168.1.9",
    ] {
        assert!(said.lines.iter().any(|l| l == line), "{line}: {said:?}");
    }
    assert!(said.notes.iter().any(|n| n == PLAIN_BESIDE), "{said:?}");
    assert!(
        said.notes.iter().any(|n| n == "a note of the daemon's"),
        "{said:?}"
    );

    daemon.says_web(
        Some(web("127.0.0.1:8738", Some(served_on("0.0.0.0:8739")))),
        None,
    );
    let said = on(&daemon.socket, &own).await.expect("https on");
    assert!(!said.notes.iter().any(|n| n == PLAIN_BESIDE), "{said:?}");
}

/// This side's file does not choose the address: whatever it says, the daemon is asked for the
/// network, and what is said of the address is judged by the daemon's status.
#[tokio::test]
async fn on_leaves_the_address_to_the_daemon_and_speaks_of_its_answer() {
    let dir = temp_dir("https-on-keeps");
    let own = dir.0.join("config.toml");
    let daemon = stub().await;
    for text in [
        "[web]\nhttps_listen = \"127.0.0.1:9443\"\n",
        "[web]\nauth = \"none\"\n",
    ] {
        std::fs::write(&own, text).unwrap();
        daemon.says_web(
            Some(web("127.0.0.1:8738", Some(served_on("127.0.0.1:9443")))),
            None,
        );
        let said = on(&daemon.socket, &own).await.expect("https on");
        assert!(
            said.notes.iter().any(|n| n
                == "https is on this computer only; [web] https_listen = \"0.0.0.0:9443\" \
                    reaches your phone"),
            "{said:?}"
        );
        let mut open = web("127.0.0.1:8738", Some(served_on("127.0.0.1:9443")));
        if let WebStatus::Listening { auth, .. } = &mut open {
            *auth = WebAuth::None;
        }
        daemon.says_web(Some(open), None);
        let said = on(&daemon.socket, &own).await.expect("https on");
        assert!(
            said.notes
                .iter()
                .any(|n| n == "web.auth = \"none\": https stays on this computer"),
            "{said:?}"
        );
    }
    let asked = HttpsOp::On {
        listen: None,
        network: true,
    };
    assert!(daemon.https_ops().iter().all(|op| *op == asked));
}

/// A daemon that has started since nothing answered, and reads the file written, is told to
/// reload, after `on` and after `off`.
#[tokio::test]
async fn a_write_with_no_daemon_reloads_one_that_now_reads_the_file() {
    let dir = temp_dir("https-late");
    let own = dir.0.join("config.toml");
    let daemon = stub().await;
    daemon.says(None, Some(&own.display().to_string()));

    on_alone(&daemon.socket, &own).await.expect("written");
    assert_eq!(daemon.reloads(), 1, "after on");
    off_alone(&daemon.socket, &own, false)
        .await
        .expect("written");
    assert_eq!(daemon.reloads(), 2, "after off");
}

/// `on` fails with the reason when https could not open, says that it opens with `web on` when
/// the web UI is off, and fails when the daemon's answer still has no https.
#[tokio::test]
async fn on_says_why_https_is_not_there() {
    let dir = temp_dir("https-on-failed");
    let own = dir.0.join("config.toml");
    let daemon = stub().await;

    daemon.says_web(Some(web("127.0.0.1:8738", Some(failed()))), None);
    let why = says(on(&daemon.socket, &own).await);
    assert!(why.contains("Address already in use"), "{why}");
    assert!(why.contains("svolder web https off"), "{why}");

    daemon.says_web(Some(WebStatus::Off), None);
    let said = on(&daemon.socket, &own).await.expect("written");
    assert_eq!(said.lines, ["web: off"]);
    assert_eq!(
        said.notes,
        ["[web] https = true is written; https opens with `svolder web on`"]
    );

    daemon.says_web(Some(web("127.0.0.1:8738", None)), None);
    let why = says(on(&daemon.socket, &own).await);
    assert!(why.contains("not acted on it"), "{why}");
}

/// `off` carries `--forget`, says what became of the certificate, and fails while https is
/// still there; the daemon's refusal is said in its words.
#[tokio::test]
async fn off_says_what_became_of_the_certificate() {
    let dir = temp_dir("https-off");
    let own = dir.0.join("config.toml");
    let daemon = stub().await;
    daemon.says_web(Some(web("127.0.0.1:8738", None)), None);

    let said = off(&daemon.socket, &own, false).await.expect("off");
    assert_eq!(said.lines, ["https: off"]);
    assert!(said.notes[0].contains("--forget"), "{said:?}");
    // The daemon's answer does not say whether there was a set to delete, so the words are true
    // with none, as where the person's own files were in use.
    let said = off(&daemon.socket, &own, true).await.expect("forgotten");
    assert_eq!(
        said.notes,
        ["svolder keeps no certificate or key of its own now; files of your own are left alone"]
    );
    assert_eq!(
        daemon.https_ops(),
        [
            HttpsOp::Off { forget: false },
            HttpsOp::Off { forget: true }
        ]
    );

    daemon.says_web(
        Some(web("127.0.0.1:8738", Some(served_on("0.0.0.0:8739")))),
        None,
    );
    assert!(says(off(&daemon.socket, &own, false).await).contains("not acted on it"));
    daemon.answers_switch(Response::error(1, "the files are kept".to_string()));
    assert_eq!(
        says(off(&daemon.socket, &own, true).await),
        "the files are kept"
    );
}

/// With no daemon `on` and `off` write the keys themselves, and every verb that needs the
/// certificate says to start one.
#[tokio::test]
async fn with_no_daemon_each_verb_says_what_to_do() {
    let dir = temp_dir("https-alone");
    let own = dir.0.join("config.toml");
    let none = short_socket("svk3");
    std::fs::write(
        &own,
        "# mine\nschema = 1\n[web]\n# the page\nenabled = false\n",
    )
    .unwrap();

    let said = on(&none, &own).await.expect("written");
    assert_eq!(said.lines, [format!("https: on in {}", own.display())]);
    let notes = said.notes.join("\n");
    assert!(notes.contains("next daemon"), "{notes}");
    assert!(notes.contains("https opens on 0.0.0.0:8739"), "{notes}");
    assert!(notes.contains("`svolder web on`"), "{notes}");
    let web = Config::load_from(&own).unwrap().web;
    assert!(web.https);
    assert_eq!(web.https_listen, addr("0.0.0.0:8739"));

    let said = off(&none, &own, false).await.expect("written");
    assert_eq!(said.lines, [format!("https: off in {}", own.display())]);
    assert!(!Config::load_from(&own).unwrap().web.https);
    let text = std::fs::read_to_string(&own).unwrap();
    assert!(
        text.contains("# mine") && text.contains("# the page"),
        "{text}"
    );

    let why = says(off(&none, &own, true).await);
    assert!(why.contains("kept"), "{why}");
    assert!(why.contains("svolder web https off --forget"), "{why}");
    let file = dir.0.join("svolder.crt");
    for (renew, save) in [(false, None), (true, None), (false, Some(file.as_path()))] {
        let why = says(certificate_on(&none, renew, save, None).await);
        assert!(why.contains(RESTART_COMMAND), "{why}");
    }
    assert!(!file.exists());
}

/// An address the file names stays with no daemon too, the default one written out included, and
/// the output names it.
#[tokio::test]
async fn with_no_daemon_on_keeps_and_names_the_files_address() {
    let dir = temp_dir("https-alone-named");
    let own = dir.0.join("config.toml");
    let none = short_socket("svk4");
    for listen in ["127.0.0.1:8739", "[::1]:8739"] {
        let line = format!("https_listen = \"{listen}\"   # only this computer");
        std::fs::write(&own, format!("schema = 1\n[web]\nenabled = true\n{line}\n")).unwrap();
        let said = on(&none, &own).await.expect("written");
        let text = std::fs::read_to_string(&own).unwrap();
        assert!(text.contains(&line), "{text}");
        let notes = said.notes.join("\n");
        assert!(
            notes.contains(&format!("https opens on {listen}")),
            "{notes}"
        );
        assert!(notes.contains("on this computer only"), "{notes}");
    }
}

/// The certificate is shown from the daemon's status; each state without one says why.
#[tokio::test]
async fn certificate_shows_what_https_uses_or_why_there_is_none() {
    let daemon = stub().await;
    daemon.says_web(
        Some(web("127.0.0.1:8738", Some(served_on("0.0.0.0:8739")))),
        None,
    );
    let said = certificate_on(&daemon.socket, false, None, None)
        .await
        .expect("shown");
    assert_eq!(
        said.lines,
        [
            "certificate: svolder's own",
            "last day: 2028-12-27",
            "names: myhost.local, 192.168.1.9",
            "SHA-256 normal: AA:BB",
            "SHA-256 quantum-proof: CC:DD",
        ]
    );
    assert_eq!(said.notes, ["a note of the daemon's"]);
    assert_eq!(daemon.https_ops(), []);

    let said = certificate_on(&daemon.socket, true, None, None)
        .await
        .expect("renewed");
    assert_eq!(daemon.https_ops(), [HttpsOp::Renew]);
    assert!(
        said.notes[0].contains("needs the new file"),
        "{:?}",
        said.notes
    );

    for (status, words) in [
        (web("127.0.0.1:8738", None), "svolder web https on"),
        (
            web("127.0.0.1:8738", Some(failed())),
            "Address already in use",
        ),
        (WebStatus::Off, "svolder web on"),
    ] {
        daemon.says_web(Some(status), None);
        let why = says(certificate_on(&daemon.socket, false, None, None).await);
        assert!(why.contains(words), "{words}: {why}");
    }
}

/// `--save` writes the authority's file and never over another file without a yes.
#[tokio::test]
async fn save_never_overwrites_without_asking() {
    let dir = temp_dir("https-save");
    let file = dir.0.join("svolder.crt");
    let daemon = stub().await;
    let save = |ask: Option<&'static dyn Fn(&std::path::Path) -> bool>| {
        let (socket, file) = (daemon.socket.clone(), file.clone());
        async move { certificate_on(&socket, false, Some(&file), ask).await }
    };
    let read = || std::fs::read_to_string(&file).unwrap();

    let said = save(None).await.expect("a new file");
    assert_eq!(said.lines, Vec::<String>::new());
    assert_eq!(read(), STUB_AUTHORITY);

    std::fs::write(&file, "mine").unwrap();
    assert!(says(save(None).await).contains("left as it was"));
    assert!(says(save(Some(&|_: &std::path::Path| false)).await).contains("left as it was"));
    assert_eq!(read(), "mine");
    save(Some(&|_: &std::path::Path| true))
        .await
        .expect("asked, and yes");
    assert_eq!(read(), STUB_AUTHORITY);
    let beside: Vec<PathBuf> = std::fs::read_dir(&dir.0)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .collect();
    assert_eq!(
        beside,
        std::slice::from_ref(&file),
        "no temporary file stays"
    );
}

/// What `--qr` carries: http on this computer or the network, against https off, on this
/// computer, on the network and failed; `--http` asks for the plain one, and `url` wins.
#[test]
fn the_qr_code_carries_https_once_it_reaches_the_network() {
    let lan = Some(Ipv4Addr::new(192, 168, 1, 9));
    let local = addr("127.0.0.1:8738");
    let network = addr("0.0.0.0:8738");
    let off = None;
    let here = Some(served_on("127.0.0.1:8739"));
    let there = Some(served_on("0.0.0.0:8739"));
    let base = |listen, https: &Option<HttpsStatus>, plain| {
        link_base(None, listen, WebAuth::Token, https.as_ref(), lan, plain).map(|(base, _)| base)
    };
    let http = "http://192.168.1.9:8738/".to_string();
    let https = "https://192.168.1.9:8739/".to_string();

    for listen in [local, network] {
        assert_eq!(base(listen, &there, false), Ok(https.clone()), "{listen}");
    }
    for state in [&off, &here] {
        assert_eq!(base(network, state, false), Ok(http.clone()));
        assert!(
            base(local, state, false)
                .unwrap_err()
                .contains("cannot reach")
        );
    }
    assert_eq!(base(network, &there, true), Ok(http.clone()));
    assert!(base(local, &there, true).is_err());

    let broken = Some(failed());
    let (got, note) =
        link_base(None, network, WebAuth::Token, broken.as_ref(), lan, false).unwrap();
    assert_eq!(got, http);
    assert!(note.unwrap().contains("Address already in use"));

    for plain in [false, true] {
        let url = Some("https://svolder.home.lan/");
        let (got, _) = link_base(url, local, WebAuth::Token, there.as_ref(), lan, plain).unwrap();
        assert_eq!(got, "https://svolder.home.lan/");
    }
    let why = link_base(None, local, WebAuth::Token, there.as_ref(), None, false).unwrap_err();
    assert!(why.contains("https://<host-ip>:8739"), "{why}");
}

/// http on this computer and https on the network, as `web https on` leaves them: while https does
/// not serve, a phone reaches neither. `--qr` says why https is not there and never sends the
/// person to put the plain page on the network; `web pair` names this computer's address with the
/// same reason beside it.
#[tokio::test]
async fn an_https_that_is_not_there_is_said_where_no_phone_reaches_the_plain_page() {
    let lan = Some(Ipv4Addr::new(192, 168, 1, 9));
    let daemon = stub().await;
    let at = |listen: &str, error: &str| HttpsStatus::Failed {
        listen: addr(listen),
        error: error.to_string(),
    };
    let taken = "Address already in use (os error 98)";
    for (https, starts, cure) in [
        (
            at("0.0.0.0:8739", taken),
            format!("https: cannot serve on 0.0.0.0:8739: {taken}; "),
            "see `svolder doctor`",
        ),
        (
            at("127.0.0.1:8739", taken),
            format!("https: cannot serve on 127.0.0.1:8739: {taken}; "),
            "see `svolder doctor`",
        ),
        (
            at("0.0.0.0:8739", svolder_ipc::HTTPS_OPENING),
            "https: still opening on 0.0.0.0:8739; ".to_string(),
            "try again in a moment",
        ),
    ] {
        daemon.says_web(Some(web("127.0.0.1:8738", Some(https))), None);
        let why = open_base(&daemon.socket, None, lan, true, false)
            .await
            .expect_err("no phone reaches either");
        assert!(why.starts_with(&starts), "{why}");
        assert!(why.ends_with(cure), "{why}");
        assert!(!why.contains("[web] listen"), "{why}");

        let (base, note) = pair_base(&daemon.socket, None, lan, false).await.unwrap();
        assert_eq!(base, "http://127.0.0.1:8738/");
        let note = note.expect("why https is not there");
        assert!(note.starts_with(&starts), "{note}");

        // Who asks for the plain page is told of the plain page.
        let plain = open_base(&daemon.socket, None, lan, true, true).await;
        assert!(plain.unwrap_err().starts_with("a phone cannot reach"));
        let (_, note) = pair_base(&daemon.socket, None, lan, true).await.unwrap();
        assert_eq!(note, None);
    }
    // The plain page on the network with no address found: https's reason first, then the way out.
    let (listen, broken) = (addr("0.0.0.0:8738"), failed());
    let why = link_base(None, listen, WebAuth::Token, Some(&broken), None, false).unwrap_err();
    assert!(why.starts_with(&broken.line()), "{why}");
    assert!(why.contains("[web] url"), "{why}");
    // https that serves this computer alone is named as what to put on the network.
    let here = served_on("127.0.0.1:8739");
    let why = link_base(
        None,
        addr("127.0.0.1:8738"),
        WebAuth::Token,
        Some(&here),
        lan,
        false,
    )
    .unwrap_err();
    assert!(
        why.contains("[web] https_listen = \"0.0.0.0:8739\""),
        "{why}"
    );
    assert!(!why.contains("[web] listen"), "{why}");
    // Under `auth = "none"` the configuration refuses that line, so it is not advised.
    let open = WebStatus::Listening {
        listen: addr("127.0.0.1:8738"),
        auth: WebAuth::None,
        writes: true,
        guest: WebGuest::None,
        https: Some(here),
    };
    daemon.says_web(Some(open), None);
    let why = open_base(&daemon.socket, None, lan, true, false)
        .await
        .expect_err("no phone reaches it");
    assert_eq!(
        why,
        "a phone cannot reach 127.0.0.1, and web.auth = \"none\": https stays on this computer"
    );
}

/// A plain `[web] url` wins over an https that reaches the network, and that is said once: not for
/// an https url, not where the plain page is asked for, and not while https reaches nobody else.
#[tokio::test]
async fn a_plain_url_beside_https_on_the_network_is_said() {
    let lan = Some(Ipv4Addr::new(192, 168, 1, 9));
    let daemon = stub().await;
    let plain_url = "http://pi.lan:8738/";
    let taken = async |https, url, plain| {
        daemon.says_web(Some(web("0.0.0.0:8738", https)), None);
        let qr = open_base(&daemon.socket, Some(url), lan, true, plain).await;
        let pair = pair_base(&daemon.socket, Some(url), lan, plain).await;
        assert_eq!(qr, pair);
        qr.expect("the url")
    };
    let there = Some(served_on("0.0.0.0:8739"));
    let (base, note) = taken(there.clone(), plain_url, false).await;
    assert_eq!(base, plain_url);
    let note = note.expect("a note");
    assert!(note.contains("[web] url"), "{note}");
    assert!(note.contains("https is on 0.0.0.0:8739"), "{note}");
    for (https, url, plain) in [
        (there.clone(), "https://svolder.home.lan/", false),
        (there, plain_url, true),
        (Some(served_on("127.0.0.1:8739")), plain_url, false),
        (None, plain_url, false),
    ] {
        let (base, note) = taken(https, url, plain).await;
        assert_eq!((base.as_str(), note), (url, None));
    }
}

/// A file that will not be saved to renews nothing, so no browser is made to ask again for a
/// command that failed; a save that fails after the renewal says the new certificate is in use.
#[tokio::test]
async fn renew_and_save_settles_the_file_before_it_renews() {
    let dir = temp_dir("https-renew-save");
    let file = dir.0.join("svolder.crt");
    let daemon = stub().await;
    daemon.says_web(
        Some(web("127.0.0.1:8738", Some(served_on("0.0.0.0:8739")))),
        None,
    );
    std::fs::write(&file, "mine").unwrap();

    let why = says(certificate_on(&daemon.socket, true, Some(&file), None).await);
    assert!(why.contains("left as it was"), "{why}");
    let no = |_: &std::path::Path| false;
    let why = says(certificate_on(&daemon.socket, true, Some(&file), Some(&no)).await);
    assert!(why.contains("left as it was"), "{why}");
    let nowhere = dir.0.join("no-folder/svolder.crt");
    let why = says(certificate_on(&daemon.socket, true, Some(&nowhere), None).await);
    assert!(why.contains("could not be written"), "{why}");
    let why = says(certificate_on(&daemon.socket, true, Some(&dir.0), None).await);
    assert!(why.contains("is a folder"), "{why}");
    assert_eq!(daemon.https_ops(), []);
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "mine");

    // Yes, and then a folder stands where the file was.
    let spoils = |file: &std::path::Path| {
        std::fs::remove_file(file)
            .and_then(|()| std::fs::create_dir_all(file.join("x")))
            .is_ok()
    };
    let why = says(certificate_on(&daemon.socket, true, Some(&file), Some(&spoils)).await);
    assert!(why.contains("new certificate is in use"), "{why}");
    assert_eq!(daemon.https_ops(), [HttpsOp::Renew, HttpsOp::Authority]);
}

/// The address `web --qr` and `web pair` take from a daemon: https once it reaches the network,
/// http's with `--http`, with https failed (and why), and `url` over all.
#[tokio::test]
async fn the_qr_code_and_the_pairing_note_take_the_daemons_https() {
    let lan = Some(Ipv4Addr::new(192, 168, 1, 9));
    let daemon = stub().await;
    let socket = daemon.socket.clone();
    let says_https = |https| daemon.says_web(Some(web("0.0.0.0:8738", https)), None);
    let both = |url: Option<&'static str>, plain| {
        let socket = socket.clone();
        async move {
            let qr = open_base(&socket, url, lan, true, plain).await.unwrap();
            let pair = pair_base(&socket, url, lan, plain).await.unwrap();
            assert_eq!(qr, pair);
            qr
        }
    };
    let http = "http://192.168.1.9:8738/".to_string();

    says_https(Some(served_on("0.0.0.0:8739")));
    assert_eq!(
        both(None, false).await,
        ("https://192.168.1.9:8739/".to_string(), None)
    );
    assert_eq!(both(None, true).await, (http.clone(), None));
    let url = "https://svolder.home.lan/";
    assert_eq!(both(Some(url), false).await, (url.to_string(), None));
    let opened = open_base(&socket, None, lan, false, false).await.unwrap();
    assert_eq!(opened, ("http://127.0.0.1:8738/".to_string(), None));

    says_https(Some(failed()));
    let (base, note) = both(None, false).await;
    assert_eq!(base, http);
    assert!(note.unwrap().contains("Address already in use"));
}
