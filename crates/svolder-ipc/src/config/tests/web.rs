// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The `[web]` block: its keys, defaults, warnings and writer.

use super::*;

/// An absent `[web]` table is the web UI off on loopback port 8738, signed in by token, with
/// writes on and no guest; every key reads back as written.
#[test]
fn the_web_table_reads_its_keys_and_defaults() {
    assert_eq!(Config::parse("").unwrap().web, WebConfig::default());
    let web = WebConfig::default();
    assert!(!web.enabled);
    assert_eq!(web.listen, "127.0.0.1:8738".parse().unwrap());
    assert_eq!(
        (web.auth, web.writes, web.guest),
        (WebAuth::Token, true, WebGuest::None)
    );
    let text = r#"
[web]
enabled = true
listen = "0.0.0.0:9000"
auth = "token"
writes = false
max_volume_db = -12.5
guest = "read"
url = "https://svolder.home.lan"
hosts = ["svolder.home.lan", " media.local:9000 "]
origins = ["HTTPS://Svolder.Home.Lan:443", "http://media.local:9000"]
token_file = "/run/secrets/web"
"#;
    let web = Config::parse(text).unwrap().web;
    assert!(web.enabled && !web.writes);
    assert_eq!(web.listen, "0.0.0.0:9000".parse().unwrap());
    assert_eq!(web.max_volume_db, Some(-12.5));
    assert_eq!(web.guest, WebGuest::Read);
    assert_eq!(web.url.as_deref(), Some("https://svolder.home.lan/"));
    assert_eq!(web.hosts, ["svolder.home.lan", "media.local:9000"]);
    assert_eq!(
        web.origins,
        ["https://svolder.home.lan", "http://media.local:9000"]
    );
    assert_eq!(web.token_file.as_deref(), Some("/run/secrets/web"));
    let blank = Config::parse("[web]\nurl = \"\"\ntoken_file = \" \"\n")
        .unwrap()
        .web;
    assert_eq!((blank.url, blank.token_file), (None, None));
}

/// Each refusal names its key, as `[mcp]`'s do.
#[test]
fn a_bad_web_key_is_refused_naming_it() {
    for (line, words) in [
        (
            "listen = \"nowhere\"",
            "web.listen \"nowhere\" must be an address and port",
        ),
        (
            "auth = \"none\"\nlisten = \"0.0.0.0:8738\"",
            "web.auth = \"none\" needs a loopback listen address",
        ),
        (
            "guest = \"everyone\"",
            "web.guest \"everyone\" must be \"none\" or \"read\"",
        ),
        (
            "max_volume_db = nan",
            "web.max_volume_db must be a finite number",
        ),
        (
            "url = \"ftp://x/\"",
            "web.url \"ftp://x/\" must be an http:// or https:// address",
        ),
        (
            "url = \"https://x/?a=1\"",
            "web.url \"https://x/?a=1\" must be an http://",
        ),
        (
            "url = \"https://x/#top\"",
            "web.url \"https://x/#top\" must be an http://",
        ),
        (
            "url = \"https://\"",
            "web.url \"https://\" must be an http://",
        ),
        (
            "hosts = [\"http://x\"]",
            "web.hosts entry \"http://x\" must be a host name",
        ),
        (
            "origins = [\"null\"]",
            "web.origins: \"null\" would admit any sandboxed page",
        ),
        (
            "origins = [\"svolder.lan\"]",
            "web.origins: \"svolder.lan\" must be a scheme and a host",
        ),
        (
            "origins = [\"https://x/path\"]",
            "web.origins: \"https://x/path\" must be a scheme",
        ),
    ] {
        let err = Config::parse(&format!("[web]\n{line}\n")).unwrap_err();
        assert!(
            matches!(&err, ConfigError::Parse(m) if m.contains(words)),
            "{line}: {err:?}"
        );
    }
    // A loopback listen may go without auth.
    let open = Config::parse("[web]\nauth = \"none\"\nlisten = \"[::1]:8738\"\n").unwrap();
    assert_eq!(open.web.auth, WebAuth::None);
}

/// https is off for loopback port 8739 with a certificate of svolder's own until its keys say
/// otherwise; each reads back as written, and a blank address or file counts as absent.
#[test]
fn the_https_keys_read_as_written_and_are_off_by_default() {
    let web = Config::parse("[web]\nenabled = true\n").unwrap().web;
    assert!(!web.https);
    assert_eq!(web.https_listen, "127.0.0.1:8739".parse().unwrap());
    assert_eq!((&web.https_certificate, &web.https_key), (&None, &None));
    let text = r#"
[web]
enabled = true
https = true
https_listen = " 0.0.0.0:9443 "
https_certificate = "/etc/svolder/page.pem"
https_key = "/etc/svolder/page.key"
"#;
    let web = Config::parse(text).unwrap().web;
    assert!(web.https);
    assert_eq!(web.https_listen, "0.0.0.0:9443".parse().unwrap());
    assert_eq!(
        web.https_certificate.as_deref(),
        Some("/etc/svolder/page.pem")
    );
    assert_eq!(web.https_key.as_deref(), Some("/etc/svolder/page.key"));
    assert_eq!(web.listen, WebConfig::default().listen, "http is as it was");
    let blank =
        "[web]\nhttps = false\nhttps_listen = \"\"\nhttps_certificate = \" \"\nhttps_key = \"\"\n";
    assert_eq!(Config::parse(blank).unwrap().web, WebConfig::default());
}

/// http and https on one port, whatever their addresses, and one of the two files without the
/// other are refused, naming the keys. The port is judged only while https is on: a page that
/// http alone serves on 8739 loads.
#[test]
fn https_needs_a_port_of_its_own_and_both_files_or_neither() {
    let refused = |keys: &str| match Config::parse(&format!("[web]\n{keys}\n")) {
        Err(ConfigError::Parse(words)) => words,
        other => panic!("{keys}: {other:?}"),
    };
    for (keys, words) in [
        (
            "https_listen = \"8739\"",
            "web.https_listen \"8739\" must be an address and port, such as \"127.0.0.1:8739\"",
        ),
        (
            "https = true\nlisten = \"0.0.0.0:8739\"",
            "web.https_listen 127.0.0.1:8739 is on the port of the plain page (0.0.0.0:8739): \
             http and https need a port each",
        ),
        (
            "https = true\nhttps_listen = \"192.168.1.5:8738\"",
            "web.https_listen 192.168.1.5:8738 is on the port of the plain page (127.0.0.1:8738)",
        ),
        (
            "https_certificate = \"/a.pem\"",
            "web.https_certificate needs web.https_key beside it",
        ),
        (
            "https = true\nhttps_key = \"/a.key\"\nhttps_certificate = \" \"",
            "web.https_key needs web.https_certificate beside it",
        ),
    ] {
        let said = refused(keys);
        assert!(said.contains(words), "{keys}: {said}");
    }
    for fine in [
        "listen = \"127.0.0.1:8739\"",
        "https = false\nhttps_listen = \"0.0.0.0:8738\"",
        "https = true\nlisten = \"127.0.0.1:0\"\nhttps_listen = \"127.0.0.1:0\"",
    ] {
        assert!(Config::parse(&format!("[web]\n{fine}\n")).is_ok(), "{fine}");
    }
}

/// What a certificate or key file holds, pasted in place of its path, is refused whether https is
/// on or not, and the refusal repeats nothing of it: it names the key of `[web]` alone.
#[test]
fn a_key_pasted_in_place_of_its_path_is_refused_and_not_repeated() {
    let secret = "MIGHAgEAMBMGByqGSM49";
    let whole = format!("-----BEGIN PRIVATE KEY-----\\n{secret}\\n-----END PRIVATE KEY-----\\n");
    let one_line = format!("-----BEGIN EC PRIVATE KEY----- {secret}");
    let no_header = format!("{secret}\\n{secret}");
    let returns = format!("{secret}\\r{secret}");
    // The body on one line, as long as a line of it is and longer, with or without its padding.
    let body = secret.repeat(4);
    let line = body[..64].to_string();
    let padded = format!(" {body}== ");
    for on in [true, false] {
        for pasted in [
            &whole, &one_line, &no_header, &returns, &body, &line, &padded,
        ] {
            for (keys, words) in [
                (
                    format!("https_certificate = \"/a.pem\"\nhttps_key = \"{pasted}\""),
                    "web.https_key must be the path of a file, not the key itself",
                ),
                (
                    format!("https_key = \"{pasted}\""),
                    "web.https_key must be the path of a file, not the key itself",
                ),
                (
                    format!("https_certificate = \"{pasted}\"\nhttps_key = \"/a.key\""),
                    "web.https_certificate must be the path of a file, not the certificate itself",
                ),
            ] {
                let said = Config::parse(&format!("[web]\nhttps = {on}\n{keys}\n"))
                    .expect_err("pasted, not named")
                    .to_string();
                assert!(said.ends_with(words), "{said}");
                assert!(!said.contains(secret), "{said}");
                assert!(!said.contains("BEGIN"), "{said}");
            }
        }
    }
}

/// A long path is told from a key's body by a character base64 has not, a dot here, and a short one
/// is always a path.
#[test]
fn a_long_path_is_no_key() {
    let long = format!("/etc/{}/key.pem", "certificates/".repeat(8));
    for path in [long.as_str(), "/run/secrets/key"] {
        let text = format!("[web]\nhttps_certificate = \"/c.pem\"\nhttps_key = \"{path}\"\n");
        let web = Config::parse(&text).expect("a path").web;
        assert_eq!(web.https_key.as_deref(), Some(path));
    }
}

/// An address of the plain page that `SVOLDER_WEB_LISTEN` gives meets https's port only while the
/// web UI is on, and the refusal names the variable, since the file has no `listen` to correct. One
/// the file gives is judged either way, as `auth = "none"` is.
#[test]
fn a_port_clash_with_the_environments_address_names_the_variable() {
    let env = ListenDefaults {
        web: Some("0.0.0.0:9443".to_string()),
        ..ListenDefaults::default()
    };
    let clash = |enabled: bool, listen: &str| {
        let text = format!(
            "[web]\nenabled = {enabled}\n{listen}https = true\nhttps_listen = \"127.0.0.1:9443\"\n"
        );
        Config::parse_with_listen_defaults(&text, &env).map_err(|e| e.to_string())
    };
    let said = clash(true, "").unwrap_err();
    assert!(
        said.ends_with(
            "web.https_listen 127.0.0.1:9443 is on the port SVOLDER_WEB_LISTEN gives the plain \
             page (0.0.0.0:9443): http and https need a port each"
        ),
        "{said}"
    );
    assert!(clash(false, "").is_ok(), "a server that does not run");
    for enabled in [true, false] {
        let said = clash(enabled, "listen = \"0.0.0.0:9443\"\n").unwrap_err();
        assert!(!said.contains("SVOLDER_WEB_LISTEN"), "{said}");
        assert!(clash(enabled, "listen = \"0.0.0.0:9444\"\n").is_ok());
    }
}

/// A page with no sign-in stays on this computer over https too, whatever http listens on; an
/// https address that is not in use is not judged.
#[test]
fn auth_none_needs_a_loopback_https_address_while_https_is_on() {
    let open = |https: bool, listen: &str| {
        Config::parse(&format!(
            "[web]\nauth = \"none\"\nhttps = {https}\nhttps_listen = \"{listen}\"\n"
        ))
    };
    for network in ["0.0.0.0:8739", "[::]:8739", "192.168.1.5:8739"] {
        let said = open(true, network).unwrap_err().to_string();
        assert!(
            said.contains("web.auth = \"none\" needs a loopback https_listen address"),
            "{said}"
        );
        assert!(open(false, network).is_ok(), "{network}");
    }
    assert!(open(true, "[::1]:8739").is_ok());
}

/// An origin compares as its scheme, its host in lower case, and its port only where it is
/// not the scheme's own.
#[test]
fn origins_compare_without_case_or_the_default_port() {
    assert_eq!(
        normal_origin("HTTP://Media.Local:80").as_deref(),
        Some("http://media.local")
    );
    assert_eq!(
        normal_origin("https://x:443/").as_deref(),
        Some("https://x")
    );
    assert_eq!(
        normal_origin("https://x:8443").as_deref(),
        Some("https://x:8443")
    );
    assert_eq!(
        normal_origin("http://[::1]:8738").as_deref(),
        Some("http://[::1]:8738")
    );
    assert_eq!(
        normal_origin("http://[::1]").as_deref(),
        Some("http://[::1]")
    );
    for bad in [
        "null",
        "x",
        "ftp://x",
        "http://",
        "http://a@b",
        "http://x:port",
        "http://x/p",
    ] {
        assert_eq!(normal_origin(bad), None, "{bad}");
    }
}

/// A guest setting that cannot apply, and a web UI and an MCP server that would meet on one
/// port, are said once as the file loads; neither stops it loading.
#[test]
fn web_settings_that_cannot_work_together_are_warned_about() {
    let quiet = Config::parse("[web]\nenabled = true\n[mcp]\nenabled = true\n").unwrap();
    assert!(quiet.warnings().is_empty(), "{:?}", quiet.warnings());
    let guest =
        Config::parse("[web]\nenabled = true\nauth = \"none\"\nguest = \"read\"\n").unwrap();
    assert_eq!(
        guest.warnings(),
        ["web.guest = \"read\" has no effect with web.auth = \"none\": every visitor is signed in"]
    );
    // A guest's read view on a wildcard listen answers any Host, so DNS rebinding can read it.
    let rebind = "[web]\nenabled = true\nlisten = \"0.0.0.0:9000\"\nguest = \"read\"\n";
    assert_eq!(
        Config::parse(rebind).unwrap().warnings(),
        [
            "web.guest = \"read\" on a wildcard listen with no web.hosts answers any Host name: a \
          page on the web can read the view through DNS rebinding; list the names in web.hosts"
        ]
    );
    for quiet in [
        "[web]\nenabled = true\nlisten = \"0.0.0.0:9000\"\nguest = \"read\"\nhosts = [\"a.lan\"]\n",
        "[web]\nenabled = true\nlisten = \"192.168.1.5:9000\"\nguest = \"read\"\n",
        "[web]\nenabled = true\nlisten = \"0.0.0.0:9000\"\n",
    ] {
        let warned = Config::parse(quiet).unwrap().warnings();
        assert!(warned.is_empty(), "{quiet}: {warned:?}");
    }
    for (web, mcp) in [
        ("127.0.0.1:9000", "127.0.0.1:9000"),
        ("0.0.0.0:9000", "127.0.0.1:9000"),
        ("127.0.0.1:9000", "[::]:9000"),
    ] {
        let text = format!(
            "[web]\nenabled = true\nlisten = \"{web}\"\n[mcp]\nenabled = true\nlisten = \"{mcp}\"\n"
        );
        let warned = Config::parse(&text).unwrap().warnings();
        assert_eq!(
            warned,
            [format!(
                "[web] listen {web} and [mcp] listen {mcp} share port 9000; the second to start \
                 cannot listen"
            )],
            "{web} {mcp}"
        );
    }
    // https meets the MCP server's port the same way, and only while it is on.
    let https = |on: bool| {
        let text = format!(
            "[web]\nenabled = true\nhttps = {on}\nhttps_listen = \"0.0.0.0:8737\"\n\
             [mcp]\nenabled = true\n"
        );
        Config::parse(&text).unwrap().warnings()
    };
    assert_eq!(
        https(true),
        [
            "[web] https_listen 0.0.0.0:8737 and [mcp] listen 127.0.0.1:8737 share port 8737; the \
          second to start cannot listen"
        ]
    );
    assert!(https(false).is_empty());
    // Nor while the web UI is off, whose https key alone opens nothing.
    let web_off = "[web]\nhttps = true\nhttps_listen = \"0.0.0.0:8737\"\n[mcp]\nenabled = true\n";
    assert!(Config::parse(web_off).unwrap().warnings().is_empty());
    let apart = "[web]\nenabled = true\nlisten = \"127.0.0.1:9000\"\n\
                 [mcp]\nenabled = true\nlisten = \"192.168.1.5:9000\"\n";
    assert!(Config::parse(apart).unwrap().warnings().is_empty());
    let off = "[web]\nlisten = \"127.0.0.1:8737\"\n[mcp]\nenabled = true\n";
    assert!(Config::parse(off).unwrap().warnings().is_empty());
}

/// The template documents every `[web]` key after `[mcp]`, and uncommented it is the defaults.
#[test]
fn the_template_names_every_web_key_and_parses_back_to_the_defaults() {
    let template = Config::template();
    for key in [
        "# svolderd's web UI for a browser, off until enabled.\n",
        "[web]",
        "# enabled = false",
        "# listen = \"127.0.0.1:8738\"",
        "# auth = \"token\"",
        "# writes = true",
        "# max_volume_db = -10.0",
        "# guest = \"none\"",
        "# url = \"\"",
        "# hosts = []",
        "# origins = []",
        "# token_file = \"\"",
        "# https = false",
        "# https_listen = \"127.0.0.1:8739\"",
        "# https_certificate = \"\"",
        "# https_key = \"\"",
        "0.0.0.0:8738",
        "0.0.0.0:8739",
        "plain HTTP",
    ] {
        assert!(template.contains(key), "{key}");
    }
    assert!(template.find("[mcp]").expect("[mcp]") < template.find("[web]").expect("[web]"));
    assert_eq!(Config::parse(&template).unwrap().web, WebConfig::default());
}

/// The Web box's writer sets `enabled`, `listen` and `guest` and nothing else, keeping the
/// comments.
#[test]
fn update_web_writes_only_enabled_listen_and_guest() {
    let dir = temp_dir("config-writer");
    let path = dir.join("config.toml");
    std::fs::write(&path, Config::template()).unwrap();
    let before = std::fs::read_to_string(&path).unwrap();
    Config::update_web(&path, |web| {
        web.enabled = true;
        web.listen = "0.0.0.0:8738".parse().unwrap();
        web.writes = false;
        web.guest = WebGuest::Read;
    })
    .unwrap();
    let text = std::fs::read_to_string(&path).unwrap();
    let web = Config::parse(&text).unwrap().web;
    assert!(web.enabled);
    assert_eq!(web.listen, "0.0.0.0:8738".parse().unwrap());
    assert!(web.writes, "writes is not the box's to change");
    assert_eq!(web.guest, WebGuest::Read);
    assert!(
        text.contains("# Whether the page may change a device"),
        "{text}"
    );
    assert!(
        text.contains("guest = \"read\"\n"),
        "lower case, as the parser reads it: {text}"
    );
    assert_eq!(text.lines().count(), before.lines().count());
    let untouched = std::fs::read_to_string(&path).unwrap();
    Config::update_web(&path, |_| {}).unwrap();
    assert!(std::fs::read_to_string(&path).unwrap() == untouched);
}

/// `SVOLDER_WEB_LISTEN` and `SVOLDER_MCP_LISTEN` change only the default address: a `listen` in
/// the file wins, a blank one counts as absent, and a bad value is refused by the variable's name.
#[test]
fn the_listen_defaults_come_from_the_environment_and_the_file_wins() {
    let env = ListenDefaults {
        web: Some("0.0.0.0:8738".to_string()),
        mcp: Some("0.0.0.0:8737".to_string()),
        ..ListenDefaults::default()
    };
    let c = Config::parse_with_listen_defaults("", &env).unwrap();
    assert_eq!(c.web.listen.to_string(), "0.0.0.0:8738");
    assert_eq!(c.mcp.listen.to_string(), "0.0.0.0:8737");
    let c =
        Config::parse_with_listen_defaults("[web]\nenabled = true\n[mcp]\nlisten = \"\"\n", &env)
            .unwrap();
    assert_eq!(c.web.listen.to_string(), "0.0.0.0:8738");
    assert_eq!(c.mcp.listen.to_string(), "0.0.0.0:8737");
    let text = "[web]\nlisten = \"127.0.0.1:9000\"\n[mcp]\nlisten = \"127.0.0.1:9001\"\n";
    let c = Config::parse_with_listen_defaults(text, &env).unwrap();
    assert_eq!(c.web.listen.to_string(), "127.0.0.1:9000");
    assert_eq!(c.mcp.listen.to_string(), "127.0.0.1:9001");
    let none = ListenDefaults::default();
    let c = Config::parse_with_listen_defaults("", &none).unwrap();
    assert_eq!(c, Config::parse("").unwrap());
    let bad = ListenDefaults {
        web: Some("everywhere".to_string()),
        mcp: None,
        ..ListenDefaults::default()
    };
    let err = Config::parse_with_listen_defaults("", &bad).unwrap_err();
    assert!(err.to_string().contains("SVOLDER_WEB_LISTEN"), "{err}");
}

/// The auth check sees the address that applies: `auth = "none"` on a wildcard default is refused.
#[test]
fn auth_none_is_checked_against_the_default_listen_too() {
    let env = ListenDefaults {
        web: Some("0.0.0.0:8738".to_string()),
        mcp: None,
        ..ListenDefaults::default()
    };
    assert!(
        Config::parse_with_listen_defaults("[web]\nenabled = true\nauth = \"none\"\n", &env)
            .is_err()
    );
}

/// A wildcard that came from `SVOLDER_*_LISTEN` refuses `auth = "none"` only for a table that is
/// enabled, and the refusal names the variable; a wildcard written in the file is refused as before.
#[test]
fn auth_none_on_an_env_wildcard_is_refused_by_name_and_only_when_enabled() {
    let env = ListenDefaults {
        web: Some("0.0.0.0:8738".to_string()),
        mcp: Some("0.0.0.0:8737".to_string()),
        ..ListenDefaults::default()
    };
    for table in ["web", "mcp"] {
        let off = format!("[{table}]\nauth = \"none\"\n");
        assert!(
            Config::parse_with_listen_defaults(&off, &env).is_ok(),
            "{table}"
        );
        let on = format!("[{table}]\nenabled = true\nauth = \"none\"\n");
        let err = Config::parse_with_listen_defaults(&on, &env)
            .unwrap_err()
            .to_string();
        let var = format!("SVOLDER_{}_LISTEN", table.to_uppercase());
        assert!(err.contains(&var), "{err}");
        assert!(err.contains("loopback"), "{err}");
        let file = format!("[{table}]\nauth = \"none\"\nlisten = \"0.0.0.0:9000\"\n");
        let err = Config::parse_with_listen_defaults(&file, &env)
            .unwrap_err()
            .to_string();
        assert!(!err.contains("SVOLDER_"), "{err}");
    }
}

/// `SVOLDER_WEB_URL` sets only the default `[web] url`: a `url` in the file wins, a blank one
/// counts as absent, and a bad value is refused by the variable's name.
#[test]
fn the_url_default_comes_from_the_environment_and_the_file_wins() {
    let env = ListenDefaults {
        web_url: Some("http://192.168.1.9:8738".to_string()),
        ..ListenDefaults::default()
    };
    assert_eq!(
        Config::parse_with_listen_defaults("", &ListenDefaults::default())
            .unwrap()
            .web
            .url,
        None
    );
    let c = Config::parse_with_listen_defaults("", &env).unwrap();
    assert_eq!(c.web.url.as_deref(), Some("http://192.168.1.9:8738/"));
    let c = Config::parse_with_listen_defaults("[web]\nurl = \"\"\n", &env).unwrap();
    assert_eq!(c.web.url.as_deref(), Some("http://192.168.1.9:8738/"));
    let c = Config::parse_with_listen_defaults("[web]\nurl = \"https://svolder.home.lan\"\n", &env)
        .unwrap();
    assert_eq!(c.web.url.as_deref(), Some("https://svolder.home.lan/"));
    let bad = ListenDefaults {
        web_url: Some("192.168.1.9".to_string()),
        ..ListenDefaults::default()
    };
    let err = Config::parse_with_listen_defaults("", &bad)
        .unwrap_err()
        .to_string();
    assert!(err.contains("SVOLDER_WEB_URL"), "{err}");
}

/// `SVOLDER_WEB_ENABLED` and `SVOLDER_MCP_ENABLED` turn a server on with no file at all, and
/// change only the default: an `enabled` in the file wins either way.
#[test]
fn the_enabled_defaults_come_from_the_environment_and_the_file_wins() {
    let env = ListenDefaults {
        web_enabled: Some("1".to_string()),
        mcp_enabled: Some("1".to_string()),
        ..ListenDefaults::default()
    };
    let c = Config::parse_with_listen_defaults("", &env).unwrap();
    assert!(c.web.enabled && c.mcp.enabled);
    // A table with other keys and no `enabled` still takes the default.
    let text = "[web]\nguest = \"read\"\n[mcp]\nwrites = true\n";
    let c = Config::parse_with_listen_defaults(text, &env).unwrap();
    assert!(c.web.enabled && c.mcp.enabled);
    let text = "[web]\nenabled = false\n[mcp]\nenabled = false\n";
    let c = Config::parse_with_listen_defaults(text, &env).unwrap();
    assert!(!c.web.enabled && !c.mcp.enabled, "the file's false wins");
    let off = ListenDefaults {
        web_enabled: Some("0".to_string()),
        mcp_enabled: Some("0".to_string()),
        ..ListenDefaults::default()
    };
    let c = Config::parse_with_listen_defaults("", &off).unwrap();
    assert!(!c.web.enabled && !c.mcp.enabled);
    let text = "[web]\nenabled = true\n[mcp]\nenabled = true\n";
    let c = Config::parse_with_listen_defaults(text, &off).unwrap();
    assert!(c.web.enabled && c.mcp.enabled, "the file's true wins");
    // One variable switches one server.
    let web_only = ListenDefaults {
        web_enabled: Some("1".to_string()),
        ..ListenDefaults::default()
    };
    let c = Config::parse_with_listen_defaults("", &web_only).unwrap();
    assert!(c.web.enabled && !c.mcp.enabled);
}

/// The switch reads 1 and 0 and the usual words, whatever their case; anything else is refused
/// by the variable's name, unless the file decides and the variable is never read.
#[test]
fn the_enabled_switch_takes_one_zero_and_the_usual_words() {
    let with = |value: &str| ListenDefaults {
        web_enabled: Some(value.to_string()),
        mcp_enabled: Some(value.to_string()),
        ..ListenDefaults::default()
    };
    for on in ["1", "true", "TRUE", "yes", "on", " 1 "] {
        let c = Config::parse_with_listen_defaults("", &with(on)).unwrap();
        assert!(c.web.enabled && c.mcp.enabled, "{on:?}");
    }
    for off in ["0", "false", "No", "off"] {
        let c = Config::parse_with_listen_defaults("", &with(off)).unwrap();
        assert!(!c.web.enabled && !c.mcp.enabled, "{off:?}");
    }
    let err =
        Config::parse_with_listen_defaults("[mcp]\nenabled = false\n", &with("maybe")).unwrap_err();
    assert_eq!(
        err.to_string(),
        "config: SVOLDER_WEB_ENABLED \"maybe\" must be 1 or 0 (true, false, yes, no, on \
         and off are read too)"
    );
    let err =
        Config::parse_with_listen_defaults("[web]\nenabled = false\n", &with("maybe")).unwrap_err();
    assert!(err.to_string().contains("SVOLDER_MCP_ENABLED"), "{err}");
    let decided = "[web]\nenabled = true\n[mcp]\nenabled = false\n";
    let c = Config::parse_with_listen_defaults(decided, &with("maybe")).unwrap();
    assert!(c.web.enabled && !c.mcp.enabled);
}

/// A server the environment turns on is judged as one the file turns on: `auth = "none"` on the
/// wildcard address the environment also gives is refused.
#[test]
fn a_server_the_environment_enables_is_checked_for_open_auth() {
    let env = ListenDefaults {
        web: Some("0.0.0.0:8738".to_string()),
        web_enabled: Some("1".to_string()),
        ..ListenDefaults::default()
    };
    let err = Config::parse_with_listen_defaults("[web]\nauth = \"none\"\n", &env).unwrap_err();
    assert!(err.to_string().contains("SVOLDER_WEB_LISTEN"), "{err}");
}

/// The Connections writer compares with what the environment made of the file: turning off a
/// server the environment turned on writes `enabled = false`, and turning it on again `true`.
#[test]
fn turning_off_a_server_the_environment_enabled_writes_false() {
    let dir = temp_dir("config-writer-env");
    let path = dir.join("config.toml");
    let env = ListenDefaults {
        web_enabled: Some("1".to_string()),
        ..ListenDefaults::default()
    };
    Config::update_web_with(&path, &env, |web| web.enabled = false).unwrap();
    let text = std::fs::read_to_string(&path).unwrap();
    assert!(text.contains("\nenabled = false\n"), "{text}");
    assert!(
        !Config::parse_with_listen_defaults(&text, &env)
            .unwrap()
            .web
            .enabled
    );
    Config::update_web_with(&path, &env, |web| web.enabled = true).unwrap();
    let text = std::fs::read_to_string(&path).unwrap();
    assert!(text.contains("\nenabled = true\n"), "{text}");
}

/// A file that is not there reads as an empty one, so the environment's defaults reach a
/// first start that has written nothing; with none set it is [`Config::default`].
#[test]
fn a_missing_file_takes_the_environments_defaults() {
    let dir = temp_dir("config-missing-env");
    let path = dir.join("config.toml");
    let env = ListenDefaults {
        web: Some("0.0.0.0:8738".to_string()),
        web_enabled: Some("1".to_string()),
        ..ListenDefaults::default()
    };
    let c = Config::load_from_with(&path, &env).unwrap();
    assert!(c.web.enabled && !c.mcp.enabled);
    assert_eq!(c.web.listen.to_string(), "0.0.0.0:8738");
    let none = Config::load_from_with(&path, &ListenDefaults::default()).unwrap();
    assert_eq!(none, Config::default());
    assert!(!path.exists(), "a load writes nothing");
}

/// The guest switch's writer: `guest = "read"` on, `guest = "none"` off, the file byte for byte
/// when the key already stands as asked, and every comment and other key kept.
#[test]
fn update_web_writes_guest_on_and_off_and_nothing_when_unchanged() {
    let dir = temp_dir("config-writer-guest");
    let path = dir.join("config.toml");
    let hand = "# my notes\nschema = 1\n\n[web]\n# the page\nenabled = true\nlisten = \"127.0.0.1:9000\" # here\n";
    std::fs::write(&path, hand).unwrap();
    // Off already: asking for off writes nothing.
    Config::update_web(&path, |web| web.guest = WebGuest::None).unwrap();
    assert_eq!(std::fs::read_to_string(&path).unwrap(), hand);
    Config::update_web(&path, |web| web.guest = WebGuest::Read).unwrap();
    let on = std::fs::read_to_string(&path).unwrap();
    assert!(on.contains("guest = \"read\""), "{on}");
    for kept in [
        "# my notes",
        "# the page",
        "listen = \"127.0.0.1:9000\" # here",
    ] {
        assert!(on.contains(kept), "{kept}: {on}");
    }
    assert_eq!(Config::parse(&on).unwrap().web.guest, WebGuest::Read);
    // On already: asking for on writes nothing.
    Config::update_web(&path, |web| web.guest = WebGuest::Read).unwrap();
    assert_eq!(std::fs::read_to_string(&path).unwrap(), on);
    Config::update_web(&path, |web| web.guest = WebGuest::None).unwrap();
    let off = std::fs::read_to_string(&path).unwrap();
    assert!(off.contains("guest = \"none\""), "{off}");
    assert_eq!(Config::parse(&off).unwrap().web.guest, WebGuest::None);
    assert!(
        off.contains("# my notes") && off.contains("# the page"),
        "{off}"
    );
    let _ = std::fs::remove_dir_all(&dir);
}

/// `SVOLDER_WEB_HTTPS` and `SVOLDER_WEB_HTTPS_LISTEN` give the https keys where the file has
/// none: a key in the file wins, and a bad value is refused by the variable's name.
#[test]
fn the_https_defaults_come_from_the_environment_and_the_file_wins() {
    let env = ListenDefaults {
        web_https: Some("1".to_string()),
        web_https_listen: Some("0.0.0.0:8739".to_string()),
        ..ListenDefaults::default()
    };
    let c = Config::parse_with_listen_defaults("", &env).unwrap();
    assert!(c.web.https);
    assert_eq!(c.web.https_listen.to_string(), "0.0.0.0:8739");
    let file = "[web]\nhttps = false\nhttps_listen = \"127.0.0.1:9443\"\n";
    let c = Config::parse_with_listen_defaults(file, &env).unwrap();
    assert!(!c.web.https);
    assert_eq!(c.web.https_listen.to_string(), "127.0.0.1:9443");
    for (bad, name) in [
        (
            ListenDefaults {
                web_https: Some("maybe".to_string()),
                ..ListenDefaults::default()
            },
            "SVOLDER_WEB_HTTPS",
        ),
        (
            ListenDefaults {
                web_https_listen: Some("everywhere".to_string()),
                ..ListenDefaults::default()
            },
            "SVOLDER_WEB_HTTPS_LISTEN",
        ),
    ] {
        let err = Config::parse_with_listen_defaults("", &bad).unwrap_err();
        assert!(err.to_string().contains(name), "{err}");
    }
}

/// An https address from `SVOLDER_WEB_HTTPS_LISTEN` that is on http's port, or open while
/// `auth = "none"`, is refused by the variable's name, and only while the web UI is on.
#[test]
fn an_https_address_of_the_environment_is_refused_by_name_and_only_while_the_web_ui_is_on() {
    let on_the_port = ListenDefaults {
        web_https_listen: Some("0.0.0.0:8738".to_string()),
        ..ListenDefaults::default()
    };
    let open = ListenDefaults {
        web_https_listen: Some("0.0.0.0:8739".to_string()),
        ..ListenDefaults::default()
    };
    for (env, keys, words) in [
        (&on_the_port, "https = true\n", "a port each"),
        (&open, "https = true\nauth = \"none\"\n", "loopback"),
    ] {
        let off = format!("[web]\n{keys}");
        assert!(
            Config::parse_with_listen_defaults(&off, env).is_ok(),
            "{keys}"
        );
        let on = format!("[web]\nenabled = true\n{keys}");
        let err = Config::parse_with_listen_defaults(&on, env)
            .unwrap_err()
            .to_string();
        assert!(err.contains("SVOLDER_WEB_HTTPS_LISTEN"), "{err}");
        assert!(err.contains(words), "{err}");
    }
}

/// The four https keys are written and cleared by `update_web`, a hand-written file keeping its
/// comments through on and off; the two files go and come in one edit, one alone being refused.
#[test]
fn update_web_writes_the_https_keys_and_keeps_the_comments() {
    let dir = temp_dir("update-https");
    let path = dir.join("config.toml");
    let hand = "# my notes\nschema = 1\n\n[web]\n# the page\nenabled = true\nlisten = \"127.0.0.1:9000\" # here\n";
    std::fs::write(&path, hand).unwrap();
    let env = ListenDefaults::default();
    let write = |edit: &dyn Fn(&mut WebConfig)| Config::update_web_with(&path, &env, |w| edit(w));
    let read = || std::fs::read_to_string(&path).unwrap();
    let kept = |text: &str| {
        for line in [
            "# my notes",
            "# the page",
            "listen = \"127.0.0.1:9000\" # here",
        ] {
            assert!(text.contains(line), "{line}: {text}");
        }
    };

    write(&|web| web.https = false).unwrap();
    assert_eq!(read(), hand, "off already writes nothing");
    write(&|web| {
        web.https = true;
        web.https_listen = "0.0.0.0:9443".parse().unwrap();
    })
    .unwrap();
    let on = Config::parse(&read()).unwrap().web;
    assert!(on.https);
    assert_eq!(on.https_listen.to_string(), "0.0.0.0:9443");
    kept(&read());

    let before = read();
    let err = write(&|web| web.https_key = Some("/etc/k.pem".to_string())).unwrap_err();
    assert!(err.to_string().contains("https_certificate"), "{err}");
    assert_eq!(read(), before, "one file alone changes nothing");
    write(&|web| {
        web.https_certificate = Some("/etc/c.pem".to_string());
        web.https_key = Some("/etc/k.pem".to_string());
    })
    .unwrap();
    let both = Config::parse(&read()).unwrap().web;
    assert_eq!(both.https_certificate.as_deref(), Some("/etc/c.pem"));
    assert_eq!(both.https_key.as_deref(), Some("/etc/k.pem"));
    write(&|web| {
        web.https_certificate = None;
        web.https_key = None;
        web.https = false;
    })
    .unwrap();
    let off = Config::parse(&read()).unwrap().web;
    assert!(!off.https);
    assert_eq!((off.https_certificate, off.https_key), (None, None));
    assert!(!read().contains("/etc/"), "{}", read());
    kept(&read());
}

/// `https_on` moves https to the network only while nothing names another address: not the
/// file it writes, not the environment, and not with `auth = "none"`.
#[test]
fn https_on_moves_to_the_network_only_where_nothing_names_an_address() {
    let dir = crate::test_support::temp_dir("https-on-network");
    let path = dir.as_ref().join("config.toml");
    let none = ListenDefaults::default();
    let given = |listen: &str| ListenDefaults {
        web_https_listen: Some(listen.to_string()),
        ..ListenDefaults::default()
    };
    let run = |text: &str, env: &ListenDefaults, listen: Option<&str>, network: bool| {
        std::fs::write(&path, text).unwrap();
        let listen = listen.map(|listen| listen.parse().unwrap());
        let stands = Config::https_on_with(&path, env, listen, network).unwrap();
        let written = std::fs::read_to_string(&path).unwrap();
        let web = Config::parse_with_listen_defaults(&written, env)
            .unwrap()
            .web;
        assert!(web.https, "{written}");
        assert_eq!(web.https_listen, stands, "{written}");
        (stands.to_string(), written.contains("https_listen"))
    };
    let moved = ("0.0.0.0:8739".to_string(), true);
    let kept = |at: &str, written| (at.to_string(), written);

    assert_eq!(run("schema = 1\n", &none, None, true), moved);
    assert_eq!(
        run("schema = 1\n", &none, None, false),
        kept("127.0.0.1:8739", false)
    );
    assert_eq!(
        run(
            "[web]\nhttps_listen = \"127.0.0.1:19443\"\n",
            &none,
            None,
            true
        ),
        kept("127.0.0.1:19443", true)
    );
    // The default address written out is one the file names; a blank one names none.
    let explicit = "[web]\nhttps_listen = \"127.0.0.1:8739\"   # only this computer\n";
    assert_eq!(
        run(explicit, &none, None, true),
        kept("127.0.0.1:8739", true)
    );
    let text = std::fs::read_to_string(&path).unwrap();
    assert!(text.contains(explicit), "{text}");
    assert_eq!(
        run("[web]\nhttps_listen = \" \"\n", &none, None, true),
        moved
    );
    // One asked for by address is named from then on, the default too.
    assert_eq!(
        run("schema = 1\n", &none, Some("127.0.0.1:8739"), false),
        kept("127.0.0.1:8739", true)
    );
    assert_eq!(
        Config::https_on_with(&path, &none, None, true).unwrap(),
        "127.0.0.1:8739".parse().unwrap()
    );
    for env in ["127.0.0.1:19443", "127.0.0.1:8739"] {
        assert_eq!(
            run("schema = 1\n", &given(env), None, true),
            kept(env, false)
        );
    }
    assert_eq!(
        run("[web]\nauth = \"none\"\n", &none, None, true),
        kept("127.0.0.1:8739", false)
    );
    assert_eq!(
        run("schema = 1\n", &none, Some("127.0.0.1:9443"), true),
        kept("127.0.0.1:9443", true)
    );
}
