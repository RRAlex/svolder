// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The web UI's https, on a daemon of its own.

mod common;

use std::os::unix::fs::PermissionsExt;

use svolder_ipc::{HttpsStatus, Request, Response, WebStatus};

/// Start a daemon on `config`: it, where https stands beside its web UI, and the files its state
/// directory holds, by name and mode.
async fn started(config: &str) -> (common::ChildGuard, Option<HttpsStatus>, Vec<(String, u32)>) {
    let (mut guard, socket) = common::spawn_daemon_isolated(config, &[]);
    let mut client = common::connect(&mut guard, &socket).await;
    let answer = client.request(Request::Version).await.expect("an answer");
    let Response::Version(info) = answer else {
        panic!("not the version: {answer:?}");
    };
    let Some(WebStatus::Listening { https, .. }) = info.web else {
        panic!("not listening: {:?}; it said {:?}", info.web, guard.said());
    };
    let state = guard.config_path().with_file_name("svolder");
    let kept = std::fs::read_dir(&state)
        .expect("the state directory")
        .map(|entry| {
            let entry = entry.expect("an entry");
            let mode = entry.metadata().expect("its mode").permissions().mode();
            let name = entry.file_name().to_string_lossy().into_owned();
            (name, mode & 0o777)
        })
        .collect();
    (guard, https, kept)
}

/// A daemon that serves the page over http alone puts no certificate, no key and no temporary file
/// of either on the disk, and does not speak of https.
#[tokio::test]
async fn while_https_is_off_nothing_of_a_certificate_is_on_the_disk() {
    let config = "schema = 1\n[web]\nenabled = true\nlisten = \"127.0.0.1:0\"\n";
    let (guard, https, kept) = started(config).await;
    assert_eq!(https, None);
    assert!(kept.iter().any(|(name, _)| name == "web-token"), "{kept:?}");
    assert!(
        !kept.iter().any(|(name, _)| name.contains(".pem")),
        "{kept:?}"
    );
    assert!(!guard.said().contains("https:"), "{}", guard.said());
}

/// With `https = true` the daemon opens https beside http, keeps its certificate in its state
/// directory, where nobody else can read it, and says where it listens and no byte of a key.
#[tokio::test]
async fn with_https_on_the_certificate_is_kept_in_the_state_directory() {
    let config = "schema = 1\n[web]\nenabled = true\nlisten = \"127.0.0.1:0\"\nhttps = true\n\
                  https_listen = \"127.0.0.1:0\"\n";
    let (guard, https, kept) = started(config).await;
    let https = https.expect("https is on");
    assert!(matches!(https, HttpsStatus::Listening { .. }), "{https:?}");
    let pem: Vec<_> = kept
        .iter()
        .filter(|(name, _)| name.contains(".pem"))
        .collect();
    assert_eq!(pem.len(), 5, "{kept:?}");
    assert!(pem.iter().all(|(_, mode)| *mode == 0o600), "{kept:?}");
    let said = guard.said();
    assert!(said.contains(&https.line()), "{said}");
    assert!(!said.contains("PRIVATE KEY"));
}
