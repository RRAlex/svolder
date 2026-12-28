// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The refusals a caller matches on, and the words each one says.

use super::*;

/// What each refusal says is pinned word for word: the variants carry what a caller matches on,
/// and the text every front end shows is the text it always was.
#[test]
fn every_refusal_keeps_its_wording() {
    let taken = ConfigError::Taken {
        kind: "device",
        name: "dac".into(),
    };
    assert_eq!(
        taken.to_string(),
        "config: a device named \"dac\" is already configured"
    );
    let missing = ConfigError::Missing {
        kind: "hop",
        name: "amp".into(),
    };
    assert_eq!(
        missing.to_string(),
        "config: no hop named \"amp\" is configured"
    );
    let gone = ConfigError::Vanished {
        kind: "preset",
        name: "warm".into(),
    };
    assert_eq!(gone.to_string(), "config: preset \"warm\" went missing");
    let busy = ConfigError::Busy("/x/config.toml".into());
    assert_eq!(
        busy.to_string(),
        "config io /x/config.toml: another svolder is writing this file"
    );
    let twice = ConfigError::UnitTwice {
        first: "dac".into(),
        second: "amp".into(),
        udid: "1A2B3C4D5E6F7A8B".into(),
    };
    assert_eq!(
        twice.to_string(),
        "config: devices \"dac\" and \"amp\" are both configured for unit 1A2B3C4D5E6F7A8B; \
         a unit is configured once, so remove one of the two blocks"
    );
}

/// The writers refuse with the variant, not with text a caller has to read.
#[test]
fn the_writers_refuse_with_variants() {
    let dir = temp_dir("config-errors");
    let path = dir.join("config.toml");
    Config::add_device(&path, &device("dac", "1112131415161718")).unwrap();
    assert!(matches!(
        Config::add_device(&path, &device("DAC", "0102030405060708")),
        Err(ConfigError::Taken { kind: "device", name }) if name == "dac"
    ));
    assert!(matches!(
        Config::remove_device(&path, "nobody"),
        Err(ConfigError::Missing { kind: "device", name }) if name == "nobody"
    ));
    assert!(matches!(
        Config::update_device(&path, "nobody", &device("x", "0102030405060708")),
        Err(ConfigError::Missing { kind: "device", .. })
    ));
    assert!(matches!(
        Config::add_device(&path, &device("twin", "1112131415161718")),
        Err(ConfigError::UnitTwice { first, second, .. }) if first == "dac" && second == "twin"
    ));
    assert!(matches!(
        Config::remove_hop(&path, "nobody"),
        Err(ConfigError::Missing { kind: "hop", .. })
    ));
    assert!(matches!(
        Config::remove_preset(&path, "nobody"),
        Err(ConfigError::Missing { kind: "preset", .. })
    ));
}

/// A writer that waits out the lock refuses with `Busy`, naming the file.
#[test]
fn a_writer_that_waits_out_the_lock_refuses_with_busy() {
    let dir = temp_dir("config-errors");
    let path = dir.join("config.toml");
    std::fs::write(&path, "schema = 1\n").unwrap();
    let held = flock::lock_beside(&path, flock::Wait::Not).unwrap();
    let err = Config::set_adapter(&path, Some("hci1")).unwrap_err();
    assert!(
        matches!(&err, ConfigError::Busy(busy) if *busy == path),
        "{err:?}"
    );
    drop(held);
}

/// A passphrase of the wrong TOML type is refused without the line or the value it was written
/// with, by the parser and by a writer alike, and the refusal still says where.
#[test]
fn a_passphrase_of_the_wrong_type_is_not_quoted_back() {
    let text = "schema = 1\n\n[[device]]\nname = \"amp\"\nudid = \"0102030405060708\"\npassphrase = 4321\n";
    let err = Config::parse(text).unwrap_err();
    let ConfigError::Parse(words) = &err else {
        panic!("got {err:?}");
    };
    assert!(!words.contains("4321"), "{words}");
    assert_eq!(
        words,
        "[[device]] passphrase must be text in quotes, not a whole number (line 6, column 14)"
    );

    let dir = temp_dir("config-errors");
    let path = dir.join("config.toml");
    std::fs::write(&path, text).unwrap();
    let err = Config::add_preset(&path, &hd650_warm()).unwrap_err();
    assert!(!err.to_string().contains("4321"), "{err}");
    assert_eq!(std::fs::read_to_string(&path).unwrap(), text);
}

/// A value of the wrong shape is refused in the words of the file, in every section: which key, what
/// it must be and what is there. No type of the program's own is named, and no text quoted back.
#[test]
fn a_wrong_shape_names_the_key_what_it_takes_and_what_is_there() {
    for (text, words) in [
        (
            "schema = \"x\"",
            "schema must be a whole number, not text (line 1, column 10)",
        ),
        (
            "schema = -1",
            "schema must be a whole number, not one out of its range (line 1, column 10)",
        ),
        (
            "schema = 99999999999999999999",
            "schema must be a whole number, not one out of its range (line 1, column 10)",
        ),
        (
            "adapter = 99999999999999999999",
            "adapter must be text in quotes, not a whole number (line 1, column 11)",
        ),
        (
            "adapter = 3",
            "adapter must be text in quotes, not a whole number (line 1, column 11)",
        ),
        (
            "tui = 3",
            "tui must be a table, [tui], not a whole number (line 1, column 7)",
        ),
        (
            "mqtt = \"on\"",
            "mqtt must be a table, [mqtt], not text (line 1, column 8)",
        ),
        (
            "web = true",
            "web must be a table, [web], not true (line 1, column 7)",
        ),
        (
            "daemon = [1]",
            "daemon must be a table, [daemon], not a list (line 1, column 11)",
        ),
        (
            "[daemon]\nautospawn = 1",
            "daemon.autospawn must be true or false, not a whole number (line 2, column 13)",
        ),
        (
            "[host]\nenabled = \"yes\"",
            "host.enabled must be true or false, not text (line 2, column 11)",
        ),
        (
            "[tui]\naccents = 1.5",
            "tui.accents must be a table, [tui.accents], not a number with a point (line 2, column 11)",
        ),
        (
            "[tui]\nspectrum = [\"#fff\"]",
            "tui.spectrum must be a table, [tui.spectrum], not a list (line 2, column 13)",
        ),
        (
            "[tui.spectrum]\nstops = \"#fff\"",
            "tui.spectrum.stops must be a list, not text (line 2, column 9)",
        ),
        (
            "[tui.spectrum]\nstops = [\"#fff\", 2]",
            "each entry of tui.spectrum.stops must be text in quotes, not a whole number (line 2, column 18)",
        ),
        (
            "[tui]\ncolors = 256",
            "tui.colors must be one of \"auto\", \"16\", \"256\", \"true\", not a whole number (line 2, column 10)",
        ),
        (
            "[tui]\ncolors = \"many\"",
            "tui.colors must be one of \"auto\", \"16\", \"256\", \"true\", not another word (line 2, column 10)",
        ),
        (
            "[tui]\neffects = 3",
            "tui.effects must be true, false or a table, [tui.effects], not a whole number (line 2, column 11)",
        ),
        (
            "[tui]\ndevice_split = \"half\"",
            "tui.device_split must be a number, not text (line 2, column 16)",
        ),
        (
            "[tui.mouse]\non = true",
            "tui.mouse must be true or false, not a table (line 1, column 1)",
        ),
        (
            "tui = { mouse = 3 }",
            "tui.mouse must be true or false, not a whole number (line 1, column 17)",
        ),
        (
            "tui.mouse = 3",
            "tui.mouse must be true or false, not a whole number (line 1, column 13)",
        ),
        (
            "[mcp]\nauth = false",
            "mcp.auth must be \"token\" or \"none\", not false (line 2, column 8)",
        ),
        (
            "[web]\nauth = \"secret\"",
            "web.auth must be \"token\" or \"none\", not another word (line 2, column 8)",
        ),
        (
            "[web]\nhosts = 1979-05-27",
            "web.hosts must be a list, not a date (line 2, column 9)",
        ),
        (
            "[device]\nname = \"a\"",
            "device must be one or more [[device]] blocks, not a table (line 1, column 1)",
        ),
        (
            "device = [1]",
            "device must be one or more [[device]] blocks, not a list (line 1, column 11)",
        ),
        (
            "preset = 3",
            "preset must be one or more [[preset]] blocks, not a whole number (line 1, column 10)",
        ),
        (
            "[[device]]\nname = \"a\"",
            "[[device]] has no udid (line 1, column 1)",
        ),
        (
            "device = [{ name = \"a\", udid = 3 }]",
            "[[device]] udid must be text in quotes, not a whole number (line 1, column 32)",
        ),
        (
            "[[device]]\nname = \"a\"\nudid = \"0102030405060708\"\n[device.inputs]\n1 = 2",
            "[[device]] inputs.1 must be text in quotes, not a whole number (line 5, column 5)",
        ),
        (
            "[[device]]\nname = \"a\"\nudid = \"0102030405060708\"\ninputs = 2",
            "[[device]] inputs must be a table, [device.inputs], not a whole number (line 4, column 10)",
        ),
    ] {
        let Err(ConfigError::Parse(said)) = Config::parse(text) else {
            panic!("{text} is taken");
        };
        assert_eq!(said, words, "{text}");
    }
}

/// A syntax error in a hand-edited passphrase line stops a writer without quoting the line, and
/// says where; the same words as the parser's.
#[test]
fn a_writer_does_not_quote_a_line_it_cannot_parse() {
    let dir = temp_dir("config-errors");
    let path = dir.join("config.toml");
    let text = "schema = 1\n\n[[device]]\nname = \"amp\"\npassphrase = 43 21\n";
    std::fs::write(&path, text).unwrap();
    let err = Config::add_preset(&path, &hd650_warm()).unwrap_err();
    let ConfigError::Parse(words) = &err else {
        panic!("got {err:?}");
    };
    assert!(!words.contains("43 21"), "{words}");
    assert!(
        words.starts_with("TOML parse error at line 5, column "),
        "{words}"
    );
    assert_eq!(std::fs::read_to_string(&path).unwrap(), text);
}

/// The place an error is reported at never panics on a multi-byte character before it or an
/// offset past the end.
#[test]
fn a_position_is_found_past_multibyte_characters() {
    use crate::error::{line_and_column, without_value};
    let text = "a = \"é\"\nb = 1\n";
    assert_eq!(line_and_column(text, 5), (1, 6));
    assert_eq!(line_and_column(text, 6), (1, 6), "inside the two-byte é");
    assert_eq!(line_and_column(text, 11), (2, 3));
    assert_eq!(line_and_column(text, 999), (3, 1));
    assert_eq!(
        without_value("invalid value: string \"a, expected b\", expected u8"),
        "invalid value: string, expected u8"
    );
}
