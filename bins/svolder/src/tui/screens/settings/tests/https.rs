// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The Web UI box's https rows and the certificate's box, drawn and keyed.

use super::*;
use crate::tui::boxes::web_box::WebRow;
use crate::tui::boxes::web_box::https::FileRow;
use svolder_ipc::config::{WebAuth, WebGuest};
use svolder_ipc::{CertificateInfo, CertificateSource, Fingerprints, HttpsStatus, WebStatus};

/// A fingerprint of 32 bytes, each `byte`.
fn print_of(byte: u8) -> String {
    vec![format!("{byte:02X}"); 32].join(":")
}

fn certificate(source: CertificateSource, notes: &[&str]) -> CertificateInfo {
    CertificateInfo {
        source,
        names: [
            "myhost",
            "myhost.local",
            "localhost",
            "127.0.0.1",
            "::1",
            "192.168.1.20",
        ]
        .map(String::from)
        .to_vec(),
        last_day: "2028-12-26".into(),
        fingerprints: Fingerprints {
            normal: print_of(0xAB),
            quantum_proof: (source == CertificateSource::Svolder).then(|| print_of(0xCD)),
        },
        notes: notes.iter().map(|note| note.to_string()).collect(),
    }
}

fn serving(listen: &str, https: Option<HttpsStatus>) -> WebStatus {
    WebStatus::Listening {
        listen: listen.parse().unwrap(),
        auth: WebAuth::Token,
        writes: true,
        guest: WebGuest::None,
        https,
    }
}

fn on_the_network(source: CertificateSource, notes: &[&str]) -> Option<HttpsStatus> {
    Some(HttpsStatus::Listening {
        listen: "0.0.0.0:8739".parse().unwrap(),
        certificate: certificate(source, notes),
    })
}

/// The Web UI box of a daemon that serves https, the web UI on the network, https as `https` says
/// and the file's keys set to match.
fn https_app(https: Option<HttpsStatus>) -> App {
    let mut app = connect_app();
    app.overlays.conn.daemon_up = Some(true);
    app.overlays.conn.https_known = true;
    app.overlays.conn.lan = Some([192, 168, 1, 20].into());
    let web = &mut app.overlays.conn.web;
    web.enabled = true;
    web.listen = "0.0.0.0:8738".parse().unwrap();
    web.https = https.is_some();
    web.https_listen = "0.0.0.0:8739".parse().unwrap();
    app.overlays.conn.web_status = Some(serving("0.0.0.0:8738", https));
    select(&mut app, Setting::WebUi);
    press(&mut app, KeyCode::Enter);
    app
}

fn web_box(app: &mut App) -> &mut WebBox {
    match app.overlays.conn.modal.as_mut() {
        Some(Modal::Web(web)) => web,
        other => panic!("no Web UI box: {other:?}"),
    }
}

/// The frame at 80×24, the smallest terminal the app is drawn in, as one string.
fn drawn_small(app: &App) -> String {
    text(&frame(app, 80, 24)).join("\n")
}

/// Whether the box's two closing lines are on screen: nothing pushed them off.
fn has_keys(rows: &str) -> bool {
    rows.contains("↑↓") && rows.contains("Esc/q")
}

fn down_to(app: &mut App, row: WebRow) {
    for _ in 0..10 {
        if web_box(app).row == row {
            return;
        }
        press(app, KeyCode::Down);
    }
    panic!("never reached {row:?}");
}

#[test]
fn each_state_of_the_https_rows_is_drawn_at_the_smallest_size() {
    let off = drawn_small(&https_app(None));
    assert!(off.contains("HTTPS         off"), "{off}");
    assert!(off.contains("Certificate   https is off"), "{off}");
    assert!(!off.contains("plain page"), "{off}");
    assert!(has_keys(&off), "{off}");

    let mut here = https_app(Some(HttpsStatus::Listening {
        listen: "127.0.0.1:8739".parse().unwrap(),
        certificate: certificate(CertificateSource::Svolder, &[]),
    }));
    here.overlays.conn.web.https_listen = "127.0.0.1:8739".parse().unwrap();
    let rows = drawn_small(&here);
    assert!(rows.contains("HTTPS         this computer"), "{rows}");
    assert!(rows.contains("https on 127.0.0.1:8739"), "{rows}");
    assert!(rows.contains("Certificate   until 2028-12-26"), "{rows}");

    let network = drawn_small(&https_app(on_the_network(CertificateSource::Svolder, &[])));
    assert!(network.contains("HTTPS         your network"), "{network}");
    assert!(
        network.contains("listening on 0.0.0.0:8738"),
        "both addresses: {network}"
    );
    assert!(network.contains("https on 0.0.0.0:8739"), "{network}");
    assert!(
        network.contains("the plain page is on your network too"),
        "{network}"
    );
    assert!(network.contains("Reach keeps it on"), "{network}");
    assert!(!network.contains("not in the certificate"), "{network}");
    assert!(has_keys(&network), "{network}");

    let failed = drawn_small(&https_app(Some(HttpsStatus::Failed {
        listen: "0.0.0.0:8739".parse().unwrap(),
        error: "port in use".into(),
    })));
    assert!(failed.contains("https failed: port in use"), "{failed}");
    assert!(
        failed.contains("Certificate   none: https failed"),
        "{failed}"
    );

    let own = drawn_small(&https_app(on_the_network(
        CertificateSource::Files,
        &["the certificate ends in 9 days"],
    )));
    assert!(
        own.contains("yours, until 2028-12-26 · Enter: warning"),
        "{own}"
    );

    let mut elsewhere = https_app(on_the_network(CertificateSource::Svolder, &[]));
    elsewhere.overlays.conn.lan = Some([192, 168, 1, 23].into());
    let rows = drawn_small(&elsewhere);
    assert!(
        rows.contains("192.168.1.23 is not in the certificate"),
        "{rows}"
    );

    let mut waiting = https_app(None);
    waiting.overlays.conn.web.enabled = false;
    waiting.overlays.conn.web.https = true;
    waiting.overlays.conn.web_status = Some(WebStatus::Off);
    let rows = drawn_small(&waiting);
    assert!(
        rows.contains("your network · opens with the web UI"),
        "{rows}"
    );
    assert!(rows.contains("made once the web UI is on"), "{rows}");

    let mut alone = https_app(None);
    alone.overlays.conn.daemon_up = Some(false);
    alone.overlays.conn.web_status = None;
    let rows = drawn_small(&alone);
    assert!(rows.contains("Certificate   the daemon makes it"), "{rows}");
    assert!(has_keys(&rows), "{rows}");
}

/// The fullest box: a link, a pairing code, the guest view, a warning and the token question, all
/// on an 80×24 terminal. The keys and the question stay on screen.
#[test]
fn the_fullest_box_keeps_its_keys_on_the_smallest_terminal() {
    let mut app = https_app(on_the_network(
        CertificateSource::Svolder,
        &["it ends soon"],
    ));
    app.overlays.conn.web.guest = WebGuest::Read;
    app.overlays.conn.lan = Some([192, 168, 1, 23].into());
    let until = app.now + std::time::Duration::from_secs(90);
    let code = |text: &str| crate::tui::boxes::web_box::Code {
        text: text.into(),
        until,
    };
    let web = web_box(&mut app);
    web.link = Some(code("https://192.168.100.200:8739/#login=abcdefghijklmnop"));
    web.pair = Some(code("123456"));
    web.link_replaced = true;
    let rows = drawn_small(&app);
    assert!(rows.contains("#login=abcdefghijklmnop"), "{rows}");
    assert!(rows.contains("123 456"), "{rows}");
    assert!(rows.contains("Token"), "{rows}");
    assert!(has_keys(&rows), "{rows}");
    web_box(&mut app).rotating = true;
    let rows = drawn_small(&app);
    assert!(rows.contains("Replace the web token? [Y/n]"), "{rows}");
    assert!(has_keys(&rows), "{rows}");
}

/// Enter on Certificate opens its box, which shows both fingerprints whole, the names, the last
/// day, the two file rows and its keys on an 80×24 terminal.
#[test]
fn the_certificates_box_shows_the_whole_of_it_at_the_smallest_size() {
    let mut app = https_app(on_the_network(CertificateSource::Svolder, &[]));
    down_to(&mut app, WebRow::Certificate);
    assert!(press(&mut app, KeyCode::Enter).is_empty());
    let rows = drawn_small(&app);
    assert!(rows.contains("Certificate ─"), "{rows}");
    assert!(rows.contains("From          svolder's own"), "{rows}");
    assert!(rows.contains("Last day      2028-12-26"), "{rows}");
    assert!(rows.contains("myhost.local, localhost"), "{rows}");
    assert!(rows.contains("192.168.1.20"), "{rows}");
    assert!(rows.contains("SHA-256 normal"), "{rows}");
    assert!(rows.contains("SHA-256 quantum-proof"), "{rows}");
    for byte in ["AB", "CD"] {
        assert_eq!(
            rows.matches(byte).count(),
            32,
            "a fingerprint is cut: {rows}"
        );
    }
    assert!(
        rows.contains("Your file     (none: svolder makes one)"),
        "{rows}"
    );
    assert!(rows.contains("Its key file"), "{rows}");
    assert!(rows.contains("n new one"), "{rows}");

    // Long warnings and many names give way to the fingerprints, the files and the keys.
    let long = "the changed files could not be taken and the earlier pair goes on serving, \
                because the certificate does not parse"
        .repeat(3);
    let mut crowded = https_app(on_the_network(CertificateSource::Svolder, &[&long, &long]));
    if let Some(WebStatus::Listening {
        https: Some(HttpsStatus::Listening { certificate, .. }),
        ..
    }) = crowded.overlays.conn.web_status.as_mut()
    {
        certificate.names = (0..40).map(|i| format!("name-{i}.local")).collect();
    }
    down_to(&mut crowded, WebRow::Certificate);
    press(&mut crowded, KeyCode::Enter);
    press(&mut crowded, KeyCode::Char('n'));
    let rows = drawn_small(&crowded);
    for byte in ["AB", "CD"] {
        assert_eq!(rows.matches(byte).count(), 32, "{rows}");
    }
    assert!(rows.contains("has it all"), "{rows}");
    assert!(rows.contains("Its key file"), "{rows}");
    assert!(rows.contains("Make a new certificate? [y/N]"), "{rows}");
    assert!(rows.contains("Enter/n/Esc cancels"), "{rows}");
}

/// An https that has not had its first try yet is said to be opening, never to have failed.
#[test]
fn https_that_is_still_opening_is_not_called_failed() {
    let mut app = https_app(Some(HttpsStatus::Failed {
        listen: "0.0.0.0:8739".parse().unwrap(),
        error: svolder_ipc::HTTPS_OPENING.into(),
    }));
    let rows = drawn_small(&app);
    assert!(rows.contains("https is still opening"), "{rows}");
    assert!(!rows.contains("failed"), "{rows}");
    down_to(&mut app, WebRow::Certificate);
    press(&mut app, KeyCode::Enter);
    press(&mut app, KeyCode::Char('n'));
    let rows = drawn_small(&app);
    assert!(rows.contains("https is still opening"), "{rows}");
    assert!(!rows.contains("failed"), "{rows}");
}

#[test]
fn the_certificates_box_says_why_there_is_none_to_show() {
    for (https, up, words) in [
        (None, Some(true), "https is off"),
        (
            Some(HttpsStatus::Failed {
                listen: "0.0.0.0:8739".parse().unwrap(),
                error: "port in use".into(),
            }),
            Some(true),
            "none: https failed",
        ),
        (None, Some(false), "the daemon makes it"),
    ] {
        let mut app = https_app(https);
        app.overlays.conn.daemon_up = up;
        down_to(&mut app, WebRow::Certificate);
        press(&mut app, KeyCode::Enter);
        let rows = drawn_small(&app);
        assert!(rows.contains(words), "{words}: {rows}");
        assert!(rows.contains("Your file"), "{rows}");
    }
}

#[test]
fn a_daemon_without_https_shows_neither_row() {
    let mut app = https_app(None);
    app.overlays.conn.https_known = false;
    let rows = drawn_small(&app);
    assert!(!rows.contains("HTTPS"), "{rows}");
    assert!(!rows.contains("Certificate"), "{rows}");
    assert!(rows.contains("Enter link/code"), "{rows}");
    // The cursor passes from Reach to Guest view.
    down_to(&mut app, WebRow::Reach);
    press(&mut app, KeyCode::Down);
    assert_eq!(web_box(&mut app).row, WebRow::Guest);
}

#[test]
fn the_https_row_steps_off_this_computer_and_your_network() {
    let on = |listen: &str| {
        vec![Intent::Connection(ConnChange::WebHttps(Some(
            listen.parse().unwrap(),
        )))]
    };
    let off = vec![Intent::Connection(ConnChange::WebHttps(None))];
    let mut app = https_app(None);
    down_to(&mut app, WebRow::Https);
    assert_eq!(press(&mut app, KeyCode::Right), on("127.0.0.1:8739"));
    assert!(press(&mut app, KeyCode::Left).is_empty());
    assert!(press(&mut app, KeyCode::Enter).is_empty());
    let web = &mut app.overlays.conn.web;
    web.https = true;
    web.https_listen = "127.0.0.1:8739".parse().unwrap();
    assert_eq!(press(&mut app, KeyCode::Right), on("0.0.0.0:8739"));
    assert_eq!(press(&mut app, KeyCode::Left), off);
    app.overlays.conn.web.https_listen = "0.0.0.0:9000".parse().unwrap();
    assert_eq!(press(&mut app, KeyCode::Left), on("127.0.0.1:9000"));
    assert!(press(&mut app, KeyCode::Right).is_empty());
    app.overlays.conn.web.https_listen = "192.168.1.20:8739".parse().unwrap();
    assert_eq!(press(&mut app, KeyCode::Right), on("127.0.0.1:8739"));
    assert_eq!(press(&mut app, KeyCode::Left), off);
    app.overlays.conn.elsewhere = Some("/elsewhere/config.toml".into());
    assert!(press(&mut app, KeyCode::Left).is_empty());
    assert!(app.toast().is_some());
}

/// Every row the cursor stops on answers its keys.
#[test]
fn every_row_of_the_box_takes_its_keys() {
    let mut app = https_app(on_the_network(CertificateSource::Svolder, &[]));
    let stops: Vec<WebRow> = std::iter::from_fn({
        let mut last = None;
        let app = &mut app;
        move || {
            let row = web_box(app).row;
            if last == Some(row) {
                return None;
            }
            last = Some(row);
            press(app, KeyCode::Down);
            Some(row)
        }
    })
    .collect();
    let expected = [
        WebRow::WebUi,
        WebRow::Reach,
        WebRow::Https,
        WebRow::Certificate,
        WebRow::Guest,
        WebRow::Link,
        WebRow::Pairing,
        WebRow::Token,
    ];
    assert_eq!(stops, expected);
    for row in stops {
        let mut app = https_app(on_the_network(CertificateSource::Svolder, &[]));
        down_to(&mut app, row);
        let asked = press(&mut app, KeyCode::Char('l'));
        assert_eq!(asked, vec![Intent::WebLink], "{row:?}");
        let asked = press(&mut app, KeyCode::Char('g'));
        assert_eq!(
            asked,
            vec![Intent::Connection(ConnChange::WebGuest(true))],
            "{row:?}"
        );
        press(&mut app, KeyCode::Esc);
        assert!(app.overlays.conn.modal.is_none(), "{row:?}");
    }
}

/// The box's own keys: ↑↓ between the two files, `n` asks first and only `y` renews, Esc and `q`
/// go back to the Web UI box.
#[test]
fn the_certificates_box_asks_before_a_new_one() {
    let mut app = https_app(on_the_network(CertificateSource::Svolder, &[]));
    down_to(&mut app, WebRow::Certificate);
    press(&mut app, KeyCode::Enter);
    let file = |app: &mut App| web_box(app).certificate.as_ref().unwrap().row;
    press(&mut app, KeyCode::Down);
    assert_eq!(file(&mut app), FileRow::Key);
    press(&mut app, KeyCode::Up);
    assert_eq!(file(&mut app), FileRow::Certificate);
    for no in [
        KeyCode::Enter,
        KeyCode::Esc,
        KeyCode::Char('n'),
        KeyCode::Char('q'),
    ] {
        assert!(press(&mut app, KeyCode::Char('n')).is_empty());
        assert!(press(&mut app, no).is_empty(), "{no:?}");
        assert!(!web_box(&mut app).certificate.as_ref().unwrap().renewing);
    }
    press(&mut app, KeyCode::Char('n'));
    assert_eq!(
        press(&mut app, KeyCode::Char('y')),
        vec![Intent::Connection(ConnChange::WebRenew)]
    );
    for back in [KeyCode::Esc, KeyCode::Char('q')] {
        press(&mut app, back);
        assert!(web_box(&mut app).certificate.is_none(), "{back:?}");
        assert_eq!(web_box(&mut app).row, WebRow::Certificate);
        press(&mut app, KeyCode::Enter);
    }
}

#[test]
fn no_new_certificate_is_asked_for_where_none_can_be_made() {
    for (https, up) in [
        (on_the_network(CertificateSource::Files, &[]), Some(true)),
        (None, Some(true)),
        (on_the_network(CertificateSource::Svolder, &[]), Some(false)),
    ] {
        let mut app = https_app(https);
        app.overlays.conn.daemon_up = up;
        down_to(&mut app, WebRow::Certificate);
        press(&mut app, KeyCode::Enter);
        press(&mut app, KeyCode::Char('n'));
        assert!(!web_box(&mut app).certificate.as_ref().unwrap().renewing);
        assert!(app.toast().is_some());
    }
}

fn type_path(app: &mut App, path: &str) -> Vec<Intent> {
    press(app, KeyCode::Enter);
    let old = web_box(app)
        .certificate
        .as_ref()
        .unwrap()
        .editing
        .as_ref()
        .map_or(0, |(text, _)| text.chars().count());
    for _ in 0..old {
        press(app, KeyCode::Backspace);
    }
    for letter in path.chars() {
        press(app, KeyCode::Char(letter));
    }
    press(app, KeyCode::Enter)
}

fn pair(certificate: &str, key: &str) -> Vec<Intent> {
    vec![Intent::Connection(ConnChange::WebCertificate(Some((
        certificate.into(),
        key.into(),
    ))))]
}

/// One file is held until the other is named, and both are asked for in one change; either order.
#[test]
fn the_first_file_is_held_until_the_second_is_named() {
    let mut app = https_app(None);
    down_to(&mut app, WebRow::Certificate);
    press(&mut app, KeyCode::Enter);
    assert!(type_path(&mut app, "/etc/c.pem").is_empty());
    let shown = web_box(&mut app).certificate.clone().unwrap();
    assert_eq!(shown.row, FileRow::Key, "the cursor moves to the other row");
    assert_eq!(
        shown.held,
        Some((FileRow::Certificate, "/etc/c.pem".into()))
    );
    let rows = drawn_small(&app);
    assert!(rows.contains("Your file     /etc/c.pem"), "{rows}");
    assert!(rows.contains("held until its key file is named"), "{rows}");
    assert_eq!(
        type_path(&mut app, "/etc/k.pem"),
        pair("/etc/c.pem", "/etc/k.pem")
    );
    assert!(
        web_box(&mut app)
            .certificate
            .as_ref()
            .unwrap()
            .held
            .is_none()
    );

    // The key first.
    press(&mut app, KeyCode::Down);
    assert!(type_path(&mut app, "/etc/k.pem").is_empty());
    assert_eq!(
        type_path(&mut app, "/etc/c.pem"),
        pair("/etc/c.pem", "/etc/k.pem")
    );
}

/// With a pair saved, a change to one writes both; an emptied row clears both; a name given again
/// unchanged writes nothing.
#[test]
fn a_saved_pair_changes_and_clears_together() {
    let mut app = https_app(on_the_network(CertificateSource::Files, &[]));
    app.overlays.conn.web.https_certificate = Some("/etc/c.pem".into());
    app.overlays.conn.web.https_key = Some("/etc/k.pem".into());
    down_to(&mut app, WebRow::Certificate);
    press(&mut app, KeyCode::Enter);
    press(&mut app, KeyCode::Down);
    assert_eq!(
        type_path(&mut app, "/etc/k2.pem"),
        pair("/etc/c.pem", "/etc/k2.pem")
    );
    assert!(type_path(&mut app, "/etc/k.pem").is_empty());
    assert_eq!(
        type_path(&mut app, ""),
        vec![Intent::Connection(ConnChange::WebCertificate(None))]
    );
}

/// Nothing pasted stays: a certificate or key in place of a path, or a path that is not whole, is
/// refused and the line emptied, and no dump of the app holds it.
#[test]
fn a_key_typed_in_place_of_a_path_is_refused_and_not_kept() {
    let mut app = https_app(None);
    down_to(&mut app, WebRow::Certificate);
    press(&mut app, KeyCode::Enter);
    for typed in [
        "-----BEGIN PRIVATE KEY-----",
        "MC4CAQAwBQYDK2Vw",
        "certs/key.pem",
    ] {
        press(&mut app, KeyCode::Enter);
        for letter in typed.chars() {
            press(&mut app, KeyCode::Char(letter));
        }
        assert!(
            !format!("{:?}", app.overlays.conn.modal).contains(typed),
            "{typed} in a dump"
        );
        assert!(press(&mut app, KeyCode::Enter).is_empty(), "{typed}");
        let shown = web_box(&mut app).certificate.clone().unwrap();
        assert_eq!(shown.editing, Some((String::new(), 0)), "{typed}");
        assert!(shown.held.is_none(), "{typed}");
        press(&mut app, KeyCode::Esc);
    }
}

/// A held file is lost on leaving, which the box says.
#[test]
fn leaving_with_one_file_held_says_it_was_not_saved() {
    let mut app = https_app(None);
    down_to(&mut app, WebRow::Certificate);
    press(&mut app, KeyCode::Enter);
    type_path(&mut app, "/etc/c.pem");
    press(&mut app, KeyCode::Esc);
    let said = app
        .toast()
        .map(|toast| toast.text.clone())
        .unwrap_or_default();
    assert!(said.contains("not saved"), "{said}");
    press(&mut app, KeyCode::Enter);
    assert!(
        web_box(&mut app)
            .certificate
            .as_ref()
            .unwrap()
            .held
            .is_none()
    );
}

/// A key on its way in as a terminal pastes it: one key press a character, Enter for a new line.
/// Every request that came out.
fn paste(app: &mut App, text: &str) -> Vec<Intent> {
    text.chars()
        .flat_map(|letter| match letter {
            '\n' => press(app, KeyCode::Enter),
            letter => press(app, KeyCode::Char(letter)),
        })
        .collect()
}

/// A made-up key in PEM's shape, whose body lines start with `/` and spell the box's commands.
fn pasted_key(begin: bool) -> String {
    let line = |start: &str| format!("{start:A<64}\n");
    let mut text = match begin {
        true => "-----BEGIN PRIVATE KEY-----\n".to_string(),
        false => String::new(),
    };
    for start in ["MIIEvQ", "/mkrtylp", "ZZ", "/mmrr", "gg", "qq"] {
        text += &line(start);
    }
    text + "/last+line==\n-----END PRIVATE KEY-----\n"
}

/// The certificate's box with nothing named, the cursor on its first row.
fn certificate_open() -> App {
    let mut app = https_app(on_the_network(CertificateSource::Svolder, &[]));
    down_to(&mut app, WebRow::Certificate);
    press(&mut app, KeyCode::Enter);
    app
}

#[test]
fn a_pasted_key_asks_for_nothing_and_leaves_nothing() {
    // With the line up, with no line up, and a body with no opening line; a chain too, with the
    // blank line some have between their blocks.
    let chain = format!("{}\n{}\n\n", pasted_key(true), pasted_key(true));
    for (line_up, text) in [
        (true, pasted_key(true)),
        (false, pasted_key(true)),
        (true, pasted_key(false)),
        (true, chain),
    ] {
        let mut app = certificate_open();
        if line_up {
            press(&mut app, KeyCode::Enter);
        }
        assert_eq!(paste(&mut app, &text), [], "{line_up} {text}");
        let shown = web_box(&mut app)
            .certificate
            .clone()
            .expect("the box stays");
        assert!(shown.held.is_none() && !shown.renewing, "{text}");
        assert_eq!(shown.editing, Some((String::new(), 0)), "{text}");
        let rows = drawn_small(&app);
        assert!(!rows.contains("AAAA"), "{rows}");
        press(&mut app, KeyCode::Esc);
        assert!(web_box(&mut app).certificate.is_some());
        press(&mut app, KeyCode::Enter);
        assert_eq!(
            web_box(&mut app).certificate.as_ref().unwrap().editing,
            Some((String::new(), 0))
        );
    }
}

/// With a pair saved, the blank lines of a paste clear nothing.
#[test]
fn a_paste_over_a_saved_pair_changes_nothing() {
    let mut app = https_app(on_the_network(CertificateSource::Files, &[]));
    app.overlays.conn.web.https_certificate = Some("/etc/c.pem".into());
    app.overlays.conn.web.https_key = Some("/etc/k.pem".into());
    down_to(&mut app, WebRow::Certificate);
    press(&mut app, KeyCode::Enter);
    press(&mut app, KeyCode::Enter);
    for _ in 0.."/etc/c.pem".len() {
        press(&mut app, KeyCode::Backspace);
    }
    let key = pasted_key(true);
    let (body, closing) = key.split_at(key.find("-----END").unwrap());
    assert_eq!(paste(&mut app, body), []);
    let rows = drawn_small(&app);
    assert!(rows.contains("pasted text ignored: Esc"), "{rows}");
    assert!(!rows.contains("clears both"), "{rows}");
    assert_eq!(paste(&mut app, &format!("{closing}\n\n")), []);
    let rows = drawn_small(&app);
    assert!(!rows.contains("pasted text ignored"), "{rows}");
    assert!(!rows.contains("clears both"), "{rows}");
}

/// Pasted with no line up over a saved pair, the Enter after the opening line would put the line up
/// with the saved name in it, and the key after it.
#[test]
fn a_paste_with_no_line_up_over_a_saved_pair_changes_nothing() {
    let mut app = https_app(on_the_network(CertificateSource::Files, &[]));
    app.overlays.conn.web.https_certificate = Some("/etc/c.pem".into());
    app.overlays.conn.web.https_key = Some("/etc/k.pem".into());
    down_to(&mut app, WebRow::Certificate);
    press(&mut app, KeyCode::Enter);
    assert_eq!(paste(&mut app, &pasted_key(true)), []);
    let shown = web_box(&mut app).certificate.clone().unwrap();
    assert_eq!(shown.editing, Some((String::new(), 0)));
}

/// Enter twice on the empty other row leaves the held file held.
#[test]
fn an_empty_line_on_the_other_row_keeps_the_held_file() {
    let mut app = certificate_open();
    type_path(&mut app, "/etc/c.pem");
    assert!(type_path(&mut app, "").is_empty());
    let shown = web_box(&mut app).certificate.clone().unwrap();
    assert_eq!(
        shown.held,
        Some((FileRow::Certificate, "/etc/c.pem".into()))
    );
    assert_eq!(
        type_path(&mut app, "/etc/k.pem"),
        pair("/etc/c.pem", "/etc/k.pem")
    );
}

/// https known and off on terminals 40 rows high: the two rows do not cost the QR code its place.
#[test]
fn the_https_rows_leave_the_qr_code_its_place_at_40_rows() {
    for cols in [80, 120] {
        let mut app = https_app(None);
        app.overlays.conn.activity = Some(svolder_ipc::Activity {
            web: Some(svolder_ipc::ServerActivity {
                open: 1,
                hour: 1,
                day: 2,
                counted_secs: 86_400,
                capped: false,
            }),
            mcp: None,
        });
        let until = app.now + std::time::Duration::from_secs(90);
        web_box(&mut app).link = Some(crate::tui::boxes::web_box::Code {
            text: "http://192.168.100.200:8738/#login=abcdefghijklmnopqrstuv".into(),
            until,
        });
        let rows = text(&frame(&app, cols, 40)).join("\n");
        assert!(rows.contains("HTTPS         off"), "{rows}");
        assert!(rows.contains("█▀▀▀▀▀█"), "{cols}: {rows}");
        assert!(has_keys(&rows), "{rows}");
    }
}

/// The line about the plain page is said only while both doors are on the network.
#[test]
fn the_plain_page_line_needs_both_on_the_network() {
    let said = |app: &App| drawn_small(app).contains("plain page");
    let here = Some(HttpsStatus::Listening {
        listen: "127.0.0.1:8739".parse().unwrap(),
        certificate: certificate(CertificateSource::Svolder, &[]),
    });
    let failed = Some(HttpsStatus::Failed {
        listen: "0.0.0.0:8739".parse().unwrap(),
        error: "port in use".into(),
    });
    let network = on_the_network(CertificateSource::Svolder, &[]);
    assert!(said(&https_app(network.clone())));
    assert!(!said(&https_app(here)));
    assert!(!said(&https_app(failed)));
    let mut http_here = https_app(network.clone());
    http_here.overlays.conn.web_status = Some(serving("127.0.0.1:8738", network.clone()));
    assert!(!said(&http_here));
    let mut alone = https_app(network);
    alone.overlays.conn.daemon_up = Some(false);
    assert!(!said(&alone));
}

/// With the plain page on this computer, a phone that cannot be shown a code is not made a reason
/// to put that page on the network while https is on and does not serve.
#[test]
fn a_failed_https_is_the_reason_no_phone_reaches_the_link() {
    let failed = Some(HttpsStatus::Failed {
        listen: "0.0.0.0:8739".parse().unwrap(),
        error: "port in use".into(),
    });
    let mut app = https_app(failed.clone());
    app.overlays.conn.web.listen = "127.0.0.1:8738".parse().unwrap();
    app.overlays.conn.web_status = Some(serving("127.0.0.1:8738", failed));
    let until = app.now + std::time::Duration::from_secs(90);
    web_box(&mut app).link = Some(crate::tui::boxes::web_box::Code {
        text: "http://127.0.0.1:8738/#login=abc".into(),
        until,
    });
    let rows = text(&frame(&app, 120, 50)).join("\n");
    assert!(
        rows.contains("no phone reaches this link while https does not serve"),
        "{rows}"
    );
    assert!(!rows.contains("choose your network"), "{rows}");
}

#[test]
fn the_certificate_row_says_what_is_true_of_it() {
    let row = |app: &App| drawn_small(app);
    let own = |app: &mut App| {
        app.overlays.conn.web.https_certificate = Some("/etc/c.pem".into());
        app.overlays.conn.web.https_key = Some("/etc/k.pem".into());
    };
    let mut alone = https_app(None);
    own(&mut alone);
    alone.overlays.conn.daemon_up = Some(false);
    alone.overlays.conn.web_status = None;
    assert!(row(&alone).contains("Certificate   your files"));

    let mut web_off = https_app(None);
    own(&mut web_off);
    web_off.overlays.conn.web.https = true;
    web_off.overlays.conn.web.enabled = false;
    web_off.overlays.conn.web_status = Some(WebStatus::Off);
    assert!(row(&web_off).contains("Certificate   your files"));

    // The file has https on, and the daemon serves without it: a hand edit it has not read, or
    // another file than this session's.
    let mut unread = https_app(None);
    unread.overlays.conn.web.https = true;
    let rows = row(&unread);
    assert!(
        rows.contains("Certificate   none: the daemon has https off"),
        "{rows}"
    );

    let mut failed = https_app(None);
    failed.overlays.conn.web.https = true;
    failed.overlays.conn.web_status = Some(WebStatus::Failed {
        listen: "0.0.0.0:8738".parse().unwrap(),
        error: "address already in use".into(),
    });
    let rows = row(&failed);
    assert!(
        rows.contains("Certificate   none: the web UI failed"),
        "{rows}"
    );
}

/// An https state of a newer daemon is said, a failed https takes no `n`, and a session that only
/// reads edits nothing in the certificate's box.
#[test]
fn what_cannot_be_done_or_known_is_said() {
    let rows = drawn_small(&https_app(Some(HttpsStatus::Unknown)));
    assert!(rows.contains("https: unknown to this svolder"), "{rows}");

    let mut failed = https_app(Some(HttpsStatus::Failed {
        listen: "0.0.0.0:8739".parse().unwrap(),
        error: "port in use".into(),
    }));
    down_to(&mut failed, WebRow::Certificate);
    press(&mut failed, KeyCode::Enter);
    press(&mut failed, KeyCode::Char('n'));
    assert!(!web_box(&mut failed).certificate.as_ref().unwrap().renewing);

    let mut elsewhere = certificate_open();
    elsewhere.overlays.conn.elsewhere = Some("/elsewhere/config.toml".into());
    for key in [KeyCode::Char('n'), KeyCode::Enter] {
        assert!(press(&mut elsewhere, key).is_empty());
        let shown = web_box(&mut elsewhere).certificate.clone().unwrap();
        assert!(!shown.renewing && shown.editing.is_none(), "{key:?}");
    }
}

/// A key that arrives as one paste is not typed into the path line at all; a path that arrives as
/// one is typed, without its line end, and waits for `Enter`.
#[test]
fn a_bracketed_paste_of_a_key_is_not_taken_and_one_of_a_path_is() {
    let mut app = certificate_open();
    press(&mut app, KeyCode::Enter);
    assert!(app.paste(&pasted_key(true)).is_empty());
    let shown = web_box(&mut app).certificate.clone().unwrap();
    assert_eq!(shown.editing, Some((String::new(), 0)));
    assert!(shown.paste.is_none() && shown.refused);
    assert!(app.paste("/etc/c.pem\n").is_empty());
    let shown = web_box(&mut app).certificate.clone().unwrap();
    assert_eq!(
        shown.editing.map(|(text, _)| text),
        Some("/etc/c.pem".into())
    );
}
