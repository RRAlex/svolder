// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Sentences about https that the shipped documents have to keep saying, each the way the program
//! behaves.

use std::fs;
use std::path::Path;

/// A shipped file, its lines joined by single spaces.
fn shipped(file: &str) -> String {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .join(file);
    let text = fs::read_to_string(path).expect("read a shipped file");
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// `daemon status` is described line by line, the https one with each form it has.
#[test]
fn daemon_status_is_documented_with_its_https_line() {
    let guide = shipped("docs/usage/daemon.md");
    for form in [
        "`https: listening on ADDR (svolder's certificate, until DAY)`",
        "`your certificate`",
        "`https: still opening on ADDR`",
        "`https: cannot serve on ADDR: WHY`",
        "`https: unknown`",
    ] {
        assert!(guide.contains(form), "{form}");
    }
    let page = shipped("docs/usage/web-ui.md");
    assert!(page.contains("`https: listening on ADDR (svolder's certificate, until DAY)`"));
    assert!(page.contains("`https: cannot serve on ADDR: WHY`"));
}

/// The authority's name constraints take in the names below each host name, a proxy's among them.
#[test]
fn what_the_trusted_file_can_vouch_for_is_said_in_one_way() {
    let said = "this computer's names and addresses, the hosts of `[web] url` and `hosts`, and \
                every name below those names";
    for file in [
        "SECURITY.md",
        "docs/design/web-https.md",
        "docs/usage/web-ui.md",
    ] {
        assert!(shipped(file).contains(said), "{file}");
    }
}

/// With https on, an `https` `url` alone no longer makes the plain cookie `Secure`, and a `hosts`
/// entry with http's port answers on https's port too.
#[test]
fn the_cookie_and_the_hosts_are_described_as_they_are_with_https_on() {
    let design = shipped("docs/design/web-ui.md");
    assert!(design.contains("a proxy says so, or `[web] url` is `https` and https is off"));
    let guide = shipped("docs/usage/web-ui.md");
    assert!(guide.contains("`pi.lan:8738` also reaches `https://pi.lan:8739`"));
}
