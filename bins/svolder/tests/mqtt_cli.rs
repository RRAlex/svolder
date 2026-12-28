// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! `svolder mqtt …` against temporary XDG homes and no daemon: the verbs write the file, the
//! password comes from standard input and is never printed, and the environment's `SVOLDER_MQTT_*`
//! defaults are read as the file's fallbacks.

use std::io::Write;
use std::os::unix::fs::PermissionsExt;
use std::path::Path;
use std::process::Stdio;

mod common;

use common::TempDir;

/// What one run printed.
struct Ran {
    code: Option<i32>,
    out: String,
    err: String,
}

/// Run the CLI with `home` as its config and state home, `stdin` piped in and `envs` set.
fn svolder(args: &[&str], home: &Path, stdin: &str, envs: &[(&str, &str)]) -> Ran {
    let mut cmd = common::sealed(home);
    cmd.env("SVOLDER_TRANSPORT", "fake")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .args(args);
    for (name, value) in envs {
        cmd.env(name, value);
    }
    let mut child = cmd.spawn().expect("the binary runs");
    child
        .stdin
        .take()
        .expect("a pipe")
        .write_all(stdin.as_bytes())
        .expect("stdin is written");
    let out = child.wait_with_output().expect("the binary ends");
    let (code, out, err) = common::ran(out);
    Ran { code, out, err }
}

fn home(tag: &str) -> TempDir {
    TempDir::short(&format!("mqtt-{tag}"))
}

fn config_text(home: &Path) -> String {
    std::fs::read_to_string(home.join("svolder").join("config.toml")).unwrap_or_default()
}

#[test]
fn the_verbs_write_the_mqtt_table_and_the_password_comes_from_stdin() {
    let h = home("verbs");
    for args in [
        &["mqtt", "set", "host", "ha.lan"][..],
        &["mqtt", "set", "port", "1884"],
        &["mqtt", "set", "username", "svolder"],
    ] {
        let ran = svolder(args, h.path(), "", &[]);
        assert_eq!(ran.code, Some(0), "{args:?}: {}", ran.err);
    }
    let ran = svolder(&["mqtt", "password"], h.path(), "fake-secret\n", &[]);
    assert_eq!(ran.code, Some(0), "{}", ran.err);
    assert!(!ran.out.contains("fake-secret") && !ran.err.contains("fake-secret"));
    let ran = svolder(&["mqtt", "on"], h.path(), "", &[]);
    assert_eq!(ran.code, Some(0), "{}", ran.err);
    assert!(ran.out.starts_with("mqtt: on in "), "{}", ran.out);
    let text = config_text(h.path());
    assert!(text.contains("host = \"ha.lan\""), "{text}");
    assert!(text.contains("port = 1884"), "{text}");
    assert!(text.contains("username = \"svolder\""), "{text}");
    assert!(text.contains("password = \"fake-secret\""), "{text}");
    assert!(text.contains("enabled = true"), "{text}");
    let mode = std::fs::metadata(h.join("svolder").join("config.toml"))
        .unwrap()
        .permissions()
        .mode();
    assert_eq!(mode & 0o777, 0o600, "a file made with a password in it");

    let ran = svolder(&["config", "show"], h.path(), "", &[]);
    assert!(!ran.out.contains("fake-secret"), "{}", ran.out);

    let ran = svolder(&["mqtt", "password", "--clear"], h.path(), "", &[]);
    assert_eq!(ran.code, Some(0), "{}", ran.err);
    assert!(!config_text(h.path()).contains("fake-secret"));
    let ran = svolder(&["mqtt", "set", "username", ""], h.path(), "", &[]);
    assert_eq!(ran.code, Some(0), "{}", ran.err);
    assert!(!config_text(h.path()).contains("username = \"svolder\""));
    let ran = svolder(&["mqtt", "off"], h.path(), "", &[]);
    assert_eq!(ran.code, Some(0), "{}", ran.err);
    assert!(config_text(h.path()).contains("enabled = false"));
}

#[test]
fn an_empty_password_and_a_bad_value_are_refused_and_write_nothing() {
    let h = home("refused");
    let ran = svolder(&["mqtt", "password"], h.path(), "", &[]);
    assert_eq!(ran.code, Some(1), "{}", ran.err);
    assert!(ran.err.contains("no password"), "{}", ran.err);
    let ran = svolder(&["mqtt", "set", "host", " "], h.path(), "", &[]);
    assert_eq!(ran.code, Some(1), "{}", ran.err);
    let ran = svolder(&["mqtt", "set", "port", "70000"], h.path(), "", &[]);
    assert_eq!(ran.code, Some(1), "{}", ran.err);
    assert!(ran.err.contains("70000"), "{}", ran.err);
    let ran = svolder(&["mqtt", "set", "port", "0"], h.path(), "", &[]);
    assert_eq!(ran.code, Some(1), "{}", ran.err);
    assert!(ran.err.contains("mqtt.port"), "{}", ran.err);
    // On with no host is refused by the file's own rules.
    let ran = svolder(&["mqtt", "on"], h.path(), "", &[]);
    assert_eq!(ran.code, Some(1), "{}", ran.err);
    assert!(ran.err.contains("mqtt.host"), "{}", ran.err);
    assert_eq!(config_text(h.path()), "");
}

/// A shell's `SVOLDER_MQTT_PASSWORD` is said to outrank the file when a password is written.
#[test]
fn the_password_verb_says_when_the_environment_outranks_the_file() {
    let h = home("env");
    let ran = svolder(
        &["mqtt", "password"],
        h.path(),
        "from-stdin\n",
        &[("SVOLDER_MQTT_PASSWORD", "from-env")],
    );
    assert_eq!(ran.code, Some(0), "{}", ran.err);
    assert!(ran.err.contains("SVOLDER_MQTT_PASSWORD"), "{}", ran.err);
    assert!(!ran.err.contains("from-env") && !ran.out.contains("from-env"));
}

/// The environment's defaults turn the bridge on with no file at all; `svolder config show`
/// reads them as the file's fallbacks.
#[test]
fn the_environment_gives_the_mqtt_keys_their_defaults() {
    let h = home("defaults");
    let envs = [
        ("SVOLDER_MQTT_ENABLED", "1"),
        ("SVOLDER_MQTT_HOST", "ha.lan"),
        ("SVOLDER_MQTT_PORT", "1884"),
        ("SVOLDER_MQTT_USERNAME", "svolder"),
    ];
    let ran = svolder(&["config", "show", "--json"], h.path(), "", &envs);
    assert_eq!(ran.code, Some(0), "{}", ran.err);
    let json: serde_json::Value = serde_json::from_str(&ran.out).unwrap();
    assert_eq!(json["mqtt"]["enabled"], true);
    assert_eq!(json["mqtt"]["host"], "ha.lan");
    assert_eq!(json["mqtt"]["port"], 1884);
    assert_eq!(json["mqtt"]["username"], "svolder");
    let ran = svolder(
        &["config", "show", "--json"],
        h.path(),
        "",
        &[("SVOLDER_MQTT_PORT", "nope")],
    );
    assert_ne!(ran.code, Some(0));
    assert!(ran.err.contains("SVOLDER_MQTT_PORT"), "{}", ran.err);
}
