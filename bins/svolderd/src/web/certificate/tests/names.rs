// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use std::net::Ipv4Addr;

use super::super::names::{keeping, names};
use super::*;

/// The interfaces of a computer with a network cable, a wireless link that is down and Docker.
fn interfaces() -> Vec<(String, Ipv4Addr, bool, bool)> {
    vec![
        ("lo".to_string(), Ipv4Addr::LOCALHOST, true, true),
        (
            "docker0".to_string(),
            Ipv4Addr::new(172, 17, 0, 1),
            true,
            false,
        ),
        (
            "wlan0".to_string(),
            Ipv4Addr::new(10, 0, 0, 9),
            false,
            false,
        ),
        (
            "eth0".to_string(),
            Ipv4Addr::new(192, 168, 1, 20),
            true,
            false,
        ),
        ("eth1".to_string(), Ipv4Addr::new(10, 0, 0, 5), true, false),
    ]
}

/// The names are the computer's, the same with `.local`, `localhost`, both loopback addresses, each
/// IPv4 address on a network, and the hosts of `url` and `hosts`, each once and without a port.
#[test]
fn a_certificate_lists_each_way_to_open_the_page() {
    let plain = names("Pi", &interfaces(), &WebConfig::default());
    let always = [
        "pi",
        "pi.local",
        "localhost",
        "127.0.0.1",
        "::1",
        "192.168.1.20",
        "10.0.0.5",
    ];
    assert_eq!(plain, always);
    let web = WebConfig {
        url: Some("https://Svolder.home.lan:8443/sv/".to_string()),
        hosts: [
            "music.lan:9000",
            "[fd00::5]:8739",
            "fd00::6",
            "192.168.1.20",
            "pi.local.",
        ]
        .map(String::from)
        .to_vec(),
        https_listen: "0.0.0.0:8739".parse().expect("an address"),
        ..WebConfig::default()
    };
    let more = ["svolder.home.lan", "music.lan", "fd00::5", "fd00::6"];
    assert_eq!(
        names("Pi", &interfaces(), &web),
        [&always[..], &more[..]].concat()
    );
}

/// A computer with a name in a domain is `.local` by its first part; the address https is told to
/// listen on is listed on whatever interface it is; what no certificate can carry is left out.
#[test]
fn odd_names_and_addresses_are_listed_or_left_out() {
    let web = WebConfig {
        url: Some("http://user@pi.lan/".to_string()),
        hosts: ["a b", "", "0.0.0.0", "-", "käse.lan"]
            .map(String::from)
            .to_vec(),
        https_listen: "172.17.0.1:8739".parse().expect("an address"),
        ..WebConfig::default()
    };
    let always = ["localhost", "127.0.0.1", "::1", "172.17.0.1"];
    let named = names("pi.lan.", &[], &web);
    assert_eq!(named, [&["pi.lan", "pi.local"][..], &always[..]].concat());
    assert_eq!(names("", &[], &web), always);
}

/// Nothing of an address with user info is listed: what stands before the `@` may be a password, and
/// a certificate is read by everybody.
#[test]
fn a_password_in_an_address_is_not_listed() {
    let always = names("pi", &[], &WebConfig::default());
    for url in [
        "https://someone:hunter2@music.lan/",
        "https://hunter2:x@music.lan:8443/sv/",
        "https://hunter2@music.lan",
        "https://hunter2:12/34@music.lan/",
        "https://hunter2:12?@music.lan/",
        "https://hunter2:12#@music.lan/",
    ] {
        let web = WebConfig {
            url: Some(url.to_string()),
            hosts: vec!["hunter2:x@music.lan".to_string()],
            ..WebConfig::default()
        };
        assert_eq!(names("pi", &[], &web), always, "{url}");
    }
}

/// Of the names before, the addresses that are missing are kept, each once and after the others.
#[test]
fn addresses_of_the_certificate_before_are_kept() {
    let now = names("pi", &[], &WebConfig::default());
    let before = [
        "old.lan", "10.0.0.7", "::1", "fd00::5", "10.0.0.7", "0.0.0.0",
    ];
    let all = keeping(now.clone(), &before.map(String::from));
    assert_eq!(
        all,
        [&now[..], &["10.0.0.7".into(), "fd00::5".into()]].concat()
    );
}

/// Whatever a computer or a host is called, the set made for the names that are listed is one that
/// can be used: a name a client's judge refuses would else keep https from ever opening.
#[test]
fn a_set_for_odd_names_is_a_whole_one() {
    let long = "a".repeat(63);
    let longest = format!("{}.lan", "b".repeat(59));
    for odd in [
        "my_pc",
        "_pc",
        "pc-",
        "-pc",
        "a--b.",
        "xn--kse-qla.lan",
        "käse",
        "PC.Home.LAN",
        "3com",
        "1234",
        "10.0.0",
        "a..b",
        "*.lan",
        "local",
        &long,
        &longest,
    ] {
        let web = WebConfig {
            url: Some(format!("https://{odd}/")),
            hosts: vec![odd.to_string(), format!("web.{odd}:8739")],
            ..WebConfig::default()
        };
        let names = names(odd, &interfaces(), &web);
        let set = making::make(&names, odd, TODAY).and_then(|texts| Set::of(&texts));
        assert_eq!(set.map(|set| set.facts.names), Ok(names), "{odd}");
    }
}
