// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Adding, updating, renaming and removing a device in the file.

use super::*;

/// The device writers edit the `[[device]]` blocks and nothing else: the comments, the
/// keys and the tables around them come through byte for byte.
#[test]
fn devices_are_added_updated_and_removed_without_touching_the_rest() {
    let dir = temp_dir("config-writer");
    let path = dir.join("config.toml");
    let original = "# mine\nschema = 1\nadapter = \"hci1\" # dongle\n\n[[device]]\nname = \"amp\"\nudid = \"0102030405060708\"\n\n[tui]\npalette = \"ice\"\n";
    std::fs::write(&path, original).unwrap();
    let dac = DeviceConfig {
        name: "dac".into(),
        udid: "1112131415161718".into(),
        profile: Some("bifrost3".into()),
        passphrase: String::new(),
        inputs: BTreeMap::new(),
    };
    Config::add_device(&path, &dac).unwrap();
    let text = std::fs::read_to_string(&path).unwrap();
    assert!(
        text.starts_with("# mine\nschema = 1\nadapter = \"hci1\" # dongle\n"),
        "{text}"
    );
    assert!(text.contains("[tui]\npalette = \"ice\"\n"), "{text}");
    assert_eq!(Config::parse(&text).unwrap().devices.len(), 2);

    let renamed = DeviceConfig {
        name: "bifrost".into(),
        ..dac.clone()
    };
    Config::update_device(&path, "dac", &renamed).unwrap();
    assert_eq!(
        Config::parse(&std::fs::read_to_string(&path).unwrap())
            .unwrap()
            .devices[1]
            .name,
        "bifrost"
    );

    Config::remove_device(&path, "amp").unwrap();
    let text = std::fs::read_to_string(&path).unwrap();
    let cfg = Config::parse(&text).unwrap();
    assert_eq!(cfg.devices.len(), 1);
    assert!(text.contains("adapter = \"hci1\" # dongle"), "{text}");
    assert!(matches!(
        Config::remove_device(&path, "nobody"),
        Err(ConfigError::Missing { kind: "device", .. })
    ));
    assert!(matches!(
        Config::update_device(&path, "nobody", &dac),
        Err(ConfigError::Missing { kind: "device", .. })
    ));
}

/// A device written into a file the template made sits at the end of it, after the
/// comments that explain the rest — and taking it out again puts the file back as it was,
/// rather than carrying those comments off with the block.
#[test]
fn a_device_added_to_a_template_and_taken_out_again_leaves_the_file_as_it_was() {
    let dir = temp_dir("config-writer");
    let path = dir.join("config.toml");
    Config::add_device(&path, &device("dac", "1112131415161718")).unwrap();
    let added = std::fs::read_to_string(&path).unwrap();
    assert!(
            added.contains("# stops = [\"#5a1a08\", \"#c04a10\", \"#e0a030\", \"#f6dca0\"]\n\n[[device]]\nname = \"dac\"\n"),
            "the block goes after the comments that were at the end of the file:\n{added}"
        );

    Config::remove_device(&path, "dac").unwrap();
    assert_eq!(std::fs::read_to_string(&path).unwrap(), Config::template());

    // A comment written right above a block is the block's own and goes with it; one a
    // blank line sets apart from it is the file's, and is handed to what follows.
    let original = "schema = 1\n\n# my devices\n\n# the study dac\n[[device]]\nname = \"dac\"\nudid = \"1112131415161718\"\n\n[[device]]\nname = \"amp\"\nudid = \"0102030405060708\"\n";
    std::fs::write(&path, original).unwrap();
    Config::remove_device(&path, "dac").unwrap();
    let left = std::fs::read_to_string(&path).unwrap();
    assert!(left.contains("# my devices"), "{left}");
    assert!(!left.contains("# the study dac"), "{left}");
    assert_eq!(Config::parse(&left).unwrap().devices.len(), 1);
}

/// Two devices a selector cannot tell apart never reach the file, whether the second one is
/// added under a taken name or renamed onto one.
#[test]
fn a_device_whose_name_is_taken_is_refused() {
    let dir = temp_dir("config-writer");
    let path = dir.join("config.toml");
    Config::add_device(&path, &device("dac", "1112131415161718")).unwrap();
    let before = std::fs::read_to_string(&path).unwrap();
    let err = Config::add_device(&path, &device("DAC", "0102030405060708")).unwrap_err();
    assert!(
        matches!(&err, ConfigError::Taken { kind: "device", name } if name == "dac"),
        "got {err:?}"
    );
    assert_eq!(std::fs::read_to_string(&path).unwrap(), before);

    Config::add_device(&path, &device("amp", "0102030405060708")).unwrap();
    let before = std::fs::read_to_string(&path).unwrap();
    let err = Config::update_device(&path, "dac", &device("AMP", "1112131415161718")).unwrap_err();
    assert!(
        matches!(&err, ConfigError::Taken { kind: "device", name } if name == "amp"),
        "got {err:?}"
    );
    assert_eq!(
        std::fs::read_to_string(&path).unwrap(),
        before,
        "a refused rename wrote to the file"
    );

    // Renaming a block to the name it has, or to another spelling of it, is no collision,
    // and neither is a rename onto a name nothing carries.
    Config::update_device(&path, "dac", &device("dac", "1112131415161718")).unwrap();
    Config::update_device(&path, "dac", &device("DAC", "1112131415161718")).unwrap();
    Config::update_device(&path, "DAC", &device("bifrost", "1112131415161718")).unwrap();
    let names: Vec<String> = Config::parse(&std::fs::read_to_string(&path).unwrap())
        .unwrap()
        .devices
        .into_iter()
        .map(|d| d.name)
        .collect();
    assert_eq!(names, ["bifrost", "amp"]);
}

/// The default device is written and cleared where the template comments it out, and the
/// file is only ever left naming a device it also configures.
#[test]
fn the_default_device_is_written_where_the_template_comments_it_out() {
    let dir = temp_dir("config-writer");
    let path = dir.join("config.toml");
    std::fs::write(&path, Config::template()).unwrap();
    Config::add_device(&path, &device("dac", "1112131415161718")).unwrap();

    Config::set_default_device(&path, Some("dac")).unwrap();
    let set = std::fs::read_to_string(&path).unwrap();
    assert!(set.contains("\ndefault_device = \"dac\"\n"), "{set}");
    assert!(!set.contains("# default_device = "), "{set}");
    let explained = set
        .lines()
        .position(|l| l.contains("when it names none"))
        .unwrap();
    let live = set
        .lines()
        .position(|l| l == "default_device = \"dac\"")
        .unwrap();
    assert_eq!(live, explained + 1, "{set}");
    assert_eq!(
        Config::parse(&set).unwrap().default_device.as_deref(),
        Some("dac")
    );

    // A default naming a device the file does not configure is written; it loads with a
    // warning.
    Config::set_default_device(&path, Some("nobody")).unwrap();
    let dangling = Config::load_from(&path).unwrap();
    assert_eq!(dangling.dangling_default(), Some("nobody"));

    Config::set_default_device(&path, None).unwrap();
    let cleared = std::fs::read_to_string(&path).unwrap();
    assert!(cleared.contains("# default_device = \"\"\n"), "{cleared}");
    assert_eq!(Config::parse(&cleared).unwrap().default_device, None);
    Config::remove_device(&path, "dac").unwrap();
    assert_eq!(std::fs::read_to_string(&path).unwrap(), Config::template());
}

/// The device writers carry `default_device` along: a rename takes it to the new name and a
/// removal puts its commented line back, so the file is never left naming a default it does
/// not configure — which is a file that would not load.
#[test]
fn renaming_and_removing_a_device_carry_the_default_along() {
    let dir = temp_dir("config-writer");
    let path = dir.join("config.toml");
    let original = "# mine\nschema = 1\ndefault_device = \"dac\"\nadapter = \"hci1\" # dongle\n\n[[device]]\nname = \"dac\"\nudid = \"1112131415161718\"\n\n[[device]]\nname = \"amp\"\nudid = \"0102030405060708\"\n";
    std::fs::write(&path, original).unwrap();

    Config::update_device(&path, "dac", &device("bifrost", "1112131415161718")).unwrap();
    let renamed = std::fs::read_to_string(&path).unwrap();
    assert!(
        renamed.contains("default_device = \"bifrost\""),
        "{renamed}"
    );
    assert!(
        renamed.starts_with("# mine\nschema = 1\n")
            && renamed.contains("adapter = \"hci1\" # dongle"),
        "the rest of the file moved:\n{renamed}"
    );
    let config = Config::parse(&renamed).unwrap();
    assert_eq!(config.default_device.as_deref(), Some("bifrost"));

    // A default naming another device is left where it is.
    Config::set_default_device(&path, Some("amp")).unwrap();
    Config::update_device(&path, "bifrost", &device("dac", "1112131415161718")).unwrap();
    let other = std::fs::read_to_string(&path).unwrap();
    assert_eq!(
        Config::parse(&other).unwrap().default_device.as_deref(),
        Some("amp")
    );

    Config::set_default_device(&path, Some("dac")).unwrap();
    Config::remove_device(&path, "dac").unwrap();
    let gone = std::fs::read_to_string(&path).unwrap();
    assert!(gone.contains("# default_device = \"\"\n"), "{gone}");
    let config = Config::parse(&gone).unwrap();
    assert_eq!(config.default_device, None);
    assert_eq!(config.devices.len(), 1);
}

/// The writers refuse a second block for a unit a device already carries, naming both devices,
/// and leave the file as it was: `add_device`, and `update_device` that moves a device onto
/// another's unit.
#[test]
fn a_unit_another_device_carries_is_refused_by_the_writers() {
    let dir = temp_dir("config-writer");
    let path = dir.join("config.toml");
    let original = "[[device]]\nname = \"amp\"\nudid = \"0102030405060708\"\n\n[[device]]\nname = \"dac\"\nudid = \"1112131415161718\"\n";
    std::fs::write(&path, original).unwrap();
    let twin = DeviceConfig {
        name: "twin".into(),
        udid: "0102030405060708".into(),
        profile: None,
        passphrase: String::new(),
        inputs: BTreeMap::new(),
    };
    let err = Config::add_device(&path, &twin).unwrap_err().to_string();
    assert!(
        err.contains("\"amp\"") && err.contains("\"twin\"") && err.contains("0102030405060708"),
        "{err}"
    );
    let moved = DeviceConfig {
        name: "dac".into(),
        ..twin
    };
    let err = Config::update_device(&path, "dac", &moved)
        .unwrap_err()
        .to_string();
    assert!(err.contains("\"amp\"") && err.contains("\"dac\""), "{err}");
    assert!(!err.contains("already configures"), "{err}");
    assert_eq!(std::fs::read_to_string(&path).unwrap(), original);
    let unit: svolder_proto::UnitId = "0102030405060708".parse().unwrap();
    let config = Config::load_from(&path).unwrap();
    assert_eq!(config.device_for_unit(&unit).unwrap().name, "amp");
}

/// An edit that leaves the file with no unit twice is accepted even when the file started with
/// one: moving `dac` off the unit it shares with `amp` cures the file. An edit that leaves the
/// pair in place is still refused.
#[test]
fn an_edit_that_cures_a_duplicate_unit_is_accepted() {
    let dir = temp_dir("config-writer");
    let path = dir.join("config.toml");
    let shared = "[[device]]\nname = \"amp\"\nudid = \"0102030405060708\"\n\n[[device]]\nname = \"dac\"\nudid = \"0102030405060708\"\n";
    std::fs::write(&path, shared).unwrap();
    let kept = DeviceConfig {
        name: "dac".into(),
        udid: "0102030405060708".into(),
        profile: None,
        passphrase: String::new(),
        inputs: BTreeMap::new(),
    };
    let err = Config::update_device(&path, "dac", &kept)
        .unwrap_err()
        .to_string();
    assert!(err.contains("svolder remove"), "{err}");
    assert_eq!(std::fs::read_to_string(&path).unwrap(), shared);
    let cured = DeviceConfig {
        udid: "1112131415161718".into(),
        ..kept
    };
    Config::update_device(&path, "dac", &cured).unwrap();
    let after = Config::parse_strict(&std::fs::read_to_string(&path).unwrap()).unwrap();
    assert!(after.dropped_duplicates.is_empty());
    assert_eq!(after.devices.len(), 2);
}

/// A name that is none (blank, longer than a name may be, holding a control character) is
/// refused by the add and by a rename onto it, as a hop's is, with a refusal whose reason on the
/// wire is `invalid`; the file is left as it was. A block that already carries such a name is
/// still edited under it.
#[test]
fn a_device_name_that_is_none_is_refused_as_invalid() {
    use crate::socket::protocol::Reason;
    let dir = temp_dir("config-writer");
    let path = dir.join("config.toml");
    Config::add_device(&path, &device("dac", "1112131415161718")).unwrap();
    let before = std::fs::read_to_string(&path).unwrap();
    let long = "x".repeat(41);
    for bad in ["", "   ", "a\nb", long.as_str()] {
        let added = Config::add_device(&path, &device(bad, "0102030405060708")).unwrap_err();
        assert!(matches!(added, ConfigError::Parse(_)), "{bad:?}: {added:?}");
        assert_eq!(added.reason(), Reason::Invalid);
        let renamed =
            Config::update_device(&path, "dac", &device(bad, "1112131415161718")).unwrap_err();
        assert!(
            matches!(renamed, ConfigError::Parse(_)),
            "{bad:?}: {renamed:?}"
        );
        assert_eq!(std::fs::read_to_string(&path).unwrap(), before);
    }
    assert_eq!(
        Config::add_device(&path, &device("", "0102030405060708"))
            .unwrap_err()
            .to_string(),
        "config: a device needs a name"
    );
    let bad_hop = Config::add_hop(
        &path,
        &Hop {
            what: HopWhat::Declared {
                kind: HopKind::Amp,
                name: " ".into(),
            },
            note: None,
            after: None,
        },
    )
    .unwrap_err();
    assert_eq!(bad_hop.reason(), Reason::Invalid);

    // A name written with blanks round it is stored without them.
    Config::add_device(&path, &device(" amp ", "0102030405060708")).unwrap();
    // A file written before the rule keeps its long name through an edit of something else.
    let text = std::fs::read_to_string(&path)
        .unwrap()
        .replace("\"amp\"", &format!("\"{long}\""));
    std::fs::write(&path, text).unwrap();
    let mut kept = device(&long, "0102030405060708");
    kept.passphrase = "1234".into();
    Config::update_device(&path, &long, &kept).unwrap();
    let config = Config::load_from(&path).unwrap();
    assert_eq!(config.devices[1].name, long);
    assert_eq!(config.devices[1].passphrase, "1234");
}

/// The writers that take a selector find the device and write it under the file's one lock: a
/// second writer that comes while the first is between its find and its write waits for it and
/// builds on what it wrote, so neither change is lost. The selector is a configured name or a
/// whole unit id, neither case-sensitive, and one that names nothing is refused as missing.
#[test]
fn a_selected_device_is_found_and_written_under_one_lock() {
    let dir = temp_dir("config-writer");
    let path = dir.join("config.toml");
    Config::add_device(&path, &device("dac", "1112131415161718")).unwrap();
    let (found, proceed) = std::sync::mpsc::channel();
    let first = std::thread::spawn({
        let path = path.clone();
        move || {
            Config::patch_device(&path, "DAC", |current| {
                found.send(()).unwrap();
                std::thread::sleep(std::time::Duration::from_millis(300));
                Ok(DeviceConfig {
                    profile: Some("bifrost3".into()),
                    ..current.clone()
                })
            })
        }
    });
    proceed.recv().unwrap();
    Config::patch_device(&path, "1112131415161718", |current| {
        Ok(DeviceConfig {
            passphrase: "1234".into(),
            ..current.clone()
        })
    })
    .unwrap();
    first.join().unwrap().unwrap();
    let config = Config::load_from(&path).unwrap();
    assert_eq!(config.devices[0].profile.as_deref(), Some("bifrost3"));
    assert_eq!(config.devices[0].passphrase, "1234");

    // The default is written under the name the file spells, only for a device it configures.
    Config::default_to_device(&path, "1112131415161718").unwrap();
    assert_eq!(
        Config::load_from(&path).unwrap().default_device.as_deref(),
        Some("dac")
    );
    for refused in [
        Config::default_to_device(&path, "nobody"),
        Config::remove_selected_device(&path, "0102030405060708"),
        Config::patch_device(&path, "nobody", |current| Ok(current.clone())).map(drop),
    ] {
        assert!(
            matches!(&refused, Err(ConfigError::Missing { kind: "device", .. })),
            "{refused:?}"
        );
    }
    // A patch that refuses writes nothing.
    let before = std::fs::read_to_string(&path).unwrap();
    let refused = Config::patch_device(&path, "dac", |_| Err(ConfigError::Parse("no".into())));
    assert!(matches!(refused, Err(ConfigError::Parse(_))));
    assert_eq!(std::fs::read_to_string(&path).unwrap(), before);

    Config::remove_selected_device(&path, "Dac").unwrap();
    let config = Config::load_from(&path).unwrap();
    assert!(config.devices.is_empty());
    assert_eq!(config.default_device, None);
}

/// The `computer_only` key is written and taken out again with every other line as it was.
#[test]
fn computer_only_round_trips_and_leaves_the_rest() {
    let dir = temp_dir("config-writer");
    let path = dir.join("config.toml");
    let original = "# mine\nschema = 1\nadapter = \"hci1\" # dongle\n\n[tui]\npalette = \"ice\"\n";
    std::fs::write(&path, original).unwrap();
    assert!(!Config::parse(original).unwrap().computer_only);

    Config::set_computer_only(&path, true).unwrap();
    let text = std::fs::read_to_string(&path).unwrap();
    assert!(Config::parse(&text).unwrap().computer_only, "{text}");
    assert!(Config::parse(&text).unwrap().uses_computer_only(), "{text}");
    assert_eq!(text.replace("computer_only = true\n", ""), original);

    // Taken out, the key leaves its commented default where it stood, as every top-level key
    // does.
    Config::set_computer_only(&path, false).unwrap();
    let off = std::fs::read_to_string(&path).unwrap();
    assert!(!Config::parse(&off).unwrap().computer_only, "{off}");
    assert_eq!(off.replace("# computer_only = false\n", ""), original);
}

/// A first write makes the file from the template, with the live key where its commented line
/// stood, and taking it out puts that line back.
#[test]
fn computer_only_stands_where_the_templates_line_did() {
    let dir = temp_dir("config-writer");
    let path = dir.join("config.toml");
    Config::set_computer_only(&path, true).unwrap();
    let text = std::fs::read_to_string(&path).unwrap();
    assert_eq!(
        text,
        Config::template().replace("# computer_only = false\n", "computer_only = true\n")
    );
    Config::set_computer_only(&path, false).unwrap();
    assert_eq!(std::fs::read_to_string(&path).unwrap(), Config::template());
}

/// A configured device wins over the key, which stays in the file.
#[test]
fn a_device_wins_over_computer_only() {
    let config = Config::parse(
        "computer_only = true\n[[device]]\nname = \"dac\"\nudid = \"0102030405060708\"\n",
    )
    .unwrap();
    assert!(config.computer_only);
    assert!(!config.uses_computer_only());
}

/// A device's four digits written into a file others can read narrow it to 0600 and the writer
/// says so; `auto` and `none`, and an edit that leaves the digits as they were, keep the mode.
#[test]
fn a_code_written_into_a_readable_file_narrows_it_to_0600() {
    use std::os::unix::fs::PermissionsExt;
    let dir = temp_dir("config-code-mode");
    let path = dir.join("config.toml");
    let mode = || std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
    let open_up = || {
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
    };
    let with = |name: &str, passphrase: &str| DeviceConfig {
        passphrase: passphrase.into(),
        ..device(name, "1112131415161718")
    };
    std::fs::write(&path, "schema = 1\n").unwrap();
    open_up();

    assert!(!Config::add_device(&path, &with("dac", "auto")).unwrap());
    assert!(!Config::update_device(&path, "dac", &with("dac", "none")).unwrap());
    assert_eq!(mode(), 0o644);

    assert!(Config::update_device(&path, "dac", &with("dac", "4815")).unwrap());
    assert_eq!(mode(), 0o600);

    // A mode its owner opened again stays open while the digits stay the same.
    open_up();
    assert!(!Config::update_device(&path, "dac", &with("amp", "4815")).unwrap());
    assert_eq!(mode(), 0o644);
    let changed = Config::patch_device(&path, "amp", |current| {
        Ok(DeviceConfig {
            passphrase: "1623".into(),
            ..current.clone()
        })
    });
    assert!(changed.unwrap());
    assert_eq!(mode(), 0o600);

    Config::remove_device(&path, "amp").unwrap();
    open_up();
    assert!(Config::add_device(&path, &with("dac", "4815")).unwrap());
    assert_eq!(mode(), 0o600);
}

/// A `config.toml` that is a link into a folder of dotfiles stays that link, and what a command
/// writes is in the file the link names.
#[test]
fn a_write_through_a_symlinked_config_reaches_the_file_it_names() {
    let dir = temp_dir("config-writer");
    let dotfiles = dir.join("dotfiles");
    std::fs::create_dir(&dotfiles).unwrap();
    let real = dotfiles.join("config.toml");
    let link = dir.join("config.toml");
    std::fs::write(
        &real,
        "schema = 1\n\n[[device]]\nname = \"amp\"\nudid = \"0102030405060708\"\n",
    )
    .unwrap();
    std::os::unix::fs::symlink(&real, &link).unwrap();

    Config::set_default_device(&link, Some("amp")).unwrap();

    let kept = std::fs::read_to_string(&real).unwrap();
    assert!(
        std::fs::symlink_metadata(&link).unwrap().is_symlink(),
        "the link is a regular file now"
    );
    assert_eq!(
        Config::parse(&kept).unwrap().default_device.as_deref(),
        Some("amp"),
        "the file the link names is without the write: {kept}"
    );
}

/// A link to a file that is not there yet gets that file, where its directory is; where the
/// directory is not there either, the refusal says so and the link stays as it is.
#[test]
fn a_write_through_a_link_that_points_nowhere_makes_the_file_or_says_why_not() {
    let dir = temp_dir("config-writer");
    std::fs::create_dir(dir.join("dotfiles")).unwrap();
    let link = dir.join("config.toml");
    std::os::unix::fs::symlink("dotfiles/config.toml", &link).unwrap();

    Config::set_default_device(&link, Some("amp")).unwrap();
    assert!(std::fs::symlink_metadata(&link).unwrap().is_symlink());
    let made = std::fs::read_to_string(dir.join("dotfiles/config.toml")).unwrap();
    assert!(made.contains("default_device = \"amp\""), "{made}");

    std::fs::remove_file(&link).unwrap();
    std::os::unix::fs::symlink("nowhere/config.toml", &link).unwrap();
    let refused = Config::set_default_device(&link, Some("amp")).unwrap_err();
    assert!(
        refused.to_string().contains("directory is not there"),
        "{refused}"
    );
    assert!(std::fs::symlink_metadata(&link).unwrap().is_symlink());
}

/// A file that lists its devices inline configures them like one with `[[device]]` blocks, so the
/// writers find them there, and one more device can be added.
#[test]
fn devices_listed_inline_are_found_and_added_to() {
    let dir = temp_dir("config-writer");
    let path = dir.join("config.toml");
    let inline = "schema = 1\ndevice = [{ name = \"amp\", udid = \"0102030405060708\" }]\n";
    let dac = DeviceConfig {
        name: "dac".into(),
        udid: "1112131415161718".into(),
        profile: None,
        passphrase: String::new(),
        inputs: BTreeMap::new(),
    };
    assert_eq!(Config::parse(inline).unwrap().devices.len(), 1);

    std::fs::write(&path, inline).unwrap();
    let removed = Config::remove_device(&path, "amp");
    assert!(
        !matches!(removed, Err(ConfigError::Missing { .. })),
        "a device the file configures is said not to be configured: {removed:?}"
    );

    std::fs::write(&path, inline).unwrap();
    let added = Config::add_device(&path, &dac);
    assert!(added.is_ok(), "{added:?}");
    let names = Config::load_from(&path).unwrap().devices;
    assert_eq!(names.len(), 2, "{names:?}");
}

/// An inline list becomes blocks with its comments and its entries as they were, and an edit that
/// changes nothing leaves it inline.
#[test]
fn an_inline_list_keeps_its_comments_when_it_becomes_blocks() {
    let dir = temp_dir("config-writer");
    let path = dir.join("config.toml");
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    let inline = "schema = 1\n\
                  # the shelf\n\
                  hop = [\n\
                    # for the evening\n\
                    { name = \"Evening\", kind = \"headphones\" }, # mine\n\
                    { name = \"Night\", kind = \"headphones\" },\n\
                    # more to come\n\
                  ]\n\
                  default_device = \"amp\"\n\n\
                  [[device]]\nname = \"amp\"\nudid = \"0102030405060708\"\n";
    std::fs::write(&path, inline).unwrap();
    let before = Config::load_from(&path).unwrap();

    Config::set_default_device(&path, Some("amp")).unwrap();
    assert_eq!(std::fs::read_to_string(&path).unwrap(), inline);

    Config::remove_hop(&path, "Night").unwrap();
    let written = std::fs::read_to_string(&path).unwrap();
    for comment in [
        "# the shelf",
        "# for the evening",
        "# mine",
        "# more to come",
    ] {
        assert!(written.contains(comment), "{comment} is gone:\n{written}");
    }
    assert!(written.contains("[[hop]]\nname = \"Evening\""), "{written}");
    let after = Config::load_from(&path).unwrap();
    assert_eq!(after.hops, before.hops[..1]);
    assert_eq!(after.devices, before.devices);
    assert_eq!(after.default_device, before.default_device);
}

/// The default is read as its device's own block spells the name, the one spelled so before one
/// that differs in the blanks round it, so every reader finds the same device.
#[test]
fn a_default_reads_as_its_device_is_spelled() {
    let read = |default: &str| {
        let text = format!(
            "schema = 1\ndefault_device = {default:?}\n\n\
             [[device]]\nname = \" DAC\"\nudid = \"0102030405060708\"\n\n\
             [[device]]\nname = \"DAC\"\nudid = \"1112131415161718\"\n"
        );
        Config::parse(&text).unwrap().default_device.unwrap()
    };
    assert_eq!(read("dac"), "DAC");
    assert_eq!(read(" dac"), " DAC");
    assert_eq!(
        read("DAC "),
        " DAC",
        "the first that differs in blanks alone"
    );
    assert_eq!(read("amp"), "amp", "one that names nothing stays as it is");
}

/// A default that differs from its device's name in the blanks round it goes with the device: a
/// removal takes it out, and a new name is written into it.
#[test]
fn a_default_with_blanks_round_it_follows_its_device() {
    let dir = temp_dir("config-writer");
    let path = dir.join("config.toml");
    let text = "schema = 1\ndefault_device = \"DAC \"\n\n\
                [[device]]\nname = \"DAC\"\nudid = \"0102030405060708\"\n";
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(&path, text).unwrap();
    let mut device = Config::load_from(&path).unwrap().devices.remove(0);
    device.name = "Desk".into();
    Config::update_device(&path, "DAC", &device).unwrap();
    let renamed = Config::load_from(&path).unwrap();
    assert_eq!(renamed.default_device.as_deref(), Some("Desk"));

    std::fs::write(&path, text).unwrap();
    Config::remove_device(&path, "DAC").unwrap();
    assert_eq!(Config::load_from(&path).unwrap().default_device, None);
}

/// A list written inline stays as it is through an edit of anything else. An edit of its own
/// writes it as blocks with every comment: those inside an entry's braces too, and what stands
/// above the whole list stays in the file when the first entry goes.
#[test]
fn an_inline_list_becomes_blocks_by_its_own_edit_alone_and_loses_no_comment() {
    let dir = temp_dir("config-writer");
    let path = dir.join("config.toml");
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    let list = "# this computer's file\n\
                # adapter = \"hci1\"\n\
                device = [\n\
                \x20 # the big one\n\
                \x20 {\n\
                \x20   # on the shelf\n\
                \x20   name = \"amp\", # since spring\n\
                \x20   # profile = \"aegir\"\n\
                \x20   udid = \"0102030405060708\",\n\
                \x20   inputs.1 = \"USB\", # the computer\n\
                \x20   # inputs.2 = \"AES\"\n\
                \x20 },\n\
                \x20 { name = \"dac\", udid = \"1112131415161718\", inputs.1 = \"BNC\" }, # new\n\
                ]\n";
    let text = format!("schema = 1\n{list}hop = [{{ name = \"Lamp\", kind = \"other\" }}]\n");
    std::fs::write(&path, &text).unwrap();
    let before = Config::load_from(&path).unwrap();
    assert_eq!(before.devices.len(), 2);

    Config::set_computer_only(&path, true).unwrap();
    Config::remove_hop(&path, "Lamp").unwrap();
    let written = std::fs::read_to_string(&path).unwrap();
    assert!(
        written.contains(list),
        "another edit changed the list:\n{written}"
    );

    Config::remove_device(&path, "dac").unwrap();
    let written = std::fs::read_to_string(&path).unwrap();
    let blocks = "# this computer's file\n\
                  # adapter = \"hci1\"\n\
                  \n\
                  # the big one\n\
                  [[device]]\n\
                  # on the shelf\n\
                  name = \"amp\" # since spring\n\
                  # profile = \"aegir\"\n\
                  udid = \"0102030405060708\"\n\
                  inputs.1 = \"USB\" # the computer\n\
                  \n\
                  # inputs.2 = \"AES\"\n";
    assert!(written.ends_with(blocks), "{written}");
    assert_eq!(
        Config::load_from(&path).unwrap().devices,
        before.devices[..1]
    );

    std::fs::write(&path, &text).unwrap();
    Config::remove_device(&path, "amp").unwrap();
    let written = std::fs::read_to_string(&path).unwrap();
    for comment in [
        "# this computer's file",
        "# adapter = \"hci1\"",
        "\"BNC\" # new",
    ] {
        assert!(written.contains(comment), "{comment} is gone:\n{written}");
    }
    assert_eq!(
        Config::load_from(&path).unwrap().devices,
        before.devices[1..]
    );
}

/// A writer that comes through a link and one given the file itself take turns on one lock.
#[test]
fn a_link_and_the_file_it_names_have_one_lock() {
    use super::super::{edit, flock};

    let dir = temp_dir("config-writer");
    std::fs::create_dir_all(dir.join("dotfiles")).unwrap();
    let (real, link) = (dir.join("dotfiles/config.toml"), dir.join("config.toml"));
    std::fs::write(&real, "schema = 1\n").unwrap();
    std::os::unix::fs::symlink(&real, &link).unwrap();
    let held = edit::lock(&link).unwrap().expect("the lock");
    let other = flock::lock_beside(&real, flock::Wait::Not);
    assert!(other.is_err(), "two writers of one file at once");
    drop(held);
}

/// A link into a directory that is not there is said not to be writable, as a write to it is
/// refused.
#[test]
fn a_link_into_a_missing_directory_is_not_writable() {
    let dir = temp_dir("config-writer");
    std::fs::create_dir_all(&dir).unwrap();
    let link = dir.join("config.toml");
    std::os::unix::fs::symlink("dotfiles/config.toml", &link).unwrap();
    let why = Config::writable(&link).unwrap_err();
    assert!(why.contains("whose directory is not there"), "{why}");
    std::fs::create_dir(dir.join("dotfiles")).unwrap();
    assert_eq!(Config::writable(&link), Ok(()));
}

/// A broker's host that is not taken is said to keep MQTT off only where MQTT is on.
#[test]
fn a_refused_broker_keeps_mqtt_off_only_where_it_is_on() {
    let said = |enabled: bool| {
        let text = format!("schema = 1\n[mqtt]\nenabled = {enabled}\nhost = \"mqtt://broker\"\n");
        Config::parse(&text).unwrap().warnings().join("\n")
    };
    assert!(
        said(true).contains("MQTT is off until then"),
        "{}",
        said(true)
    );
    assert!(said(false).contains("mqtt.host must be"), "{}", said(false));
    assert!(
        !said(false).contains("MQTT is off until then"),
        "{}",
        said(false)
    );
}
