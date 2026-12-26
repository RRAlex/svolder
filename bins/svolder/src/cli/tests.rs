// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use clap::{CommandFactory, Parser};

use super::*;

/// Every verb in the tree stands in the grouped block, and every line of the block names a
/// verb the tree has: the command list `--help` prints is the whole vocabulary, in a
/// build where the two are written apart.
///
/// `help` is clap's own and prints the block rather than standing in it, so it is left out
/// of the comparison.
#[test]
fn the_grouped_block_lists_every_verb_the_tree_has() {
    let mut tree: Vec<String> = Cli::command()
        .get_subcommands()
        .map(|sub| sub.get_name().to_string())
        .filter(|name| name != "help")
        .collect();
    let mut listed: Vec<String> = GROUPS
        .iter()
        .flat_map(|(_, verbs)| verbs.iter())
        .map(|(verb, _)| (*verb).to_string())
        .collect();
    tree.sort();
    listed.sort();
    assert_eq!(listed, tree);
}

/// What the command list says a verb gives is what the verb's own `--help` says: both read
/// the one table.
#[test]
fn each_verb_describes_itself_the_way_the_list_describes_it() {
    let command = Cli::command();
    for (_, verbs) in GROUPS {
        for (verb, about) in *verbs {
            let sub = command
                .get_subcommands()
                .find(|sub| sub.get_name() == *verb)
                .unwrap_or_else(|| panic!("the tree has no {verb}"));
            assert_eq!(
                sub.get_about().map(|a| a.to_string()).as_deref(),
                Some(*about),
                "{verb}"
            );
        }
    }
}

/// Each group heads the verbs under it, and the groups come in the order the block lists
/// them: what a new user needs first at the top, what takes a device apart at the bottom.
#[test]
fn the_block_heads_each_group_above_its_own_verbs() {
    let block = grouped_help();
    let mut at = 0;
    for (group, verbs) in GROUPS {
        let heading = block[at..]
            .find(&format!("{group}:"))
            .unwrap_or_else(|| panic!("{group} is not in the block after the group before it"));
        at += heading;
        for (verb, about) in *verbs {
            let line = block[at..]
                .find(&format!("  {verb} "))
                .unwrap_or_else(|| panic!("{verb} is not under {group}"));
            assert!(
                block[at + line..].starts_with(&format!("  {verb} ")),
                "{verb}"
            );
            assert!(block[at + line..].contains(about), "{verb}");
            at += line;
        }
    }
}

/// The tree itself parses: a mistyped derive is a panic here rather than on a user's first
/// command.
#[test]
fn the_command_tree_is_well_formed() {
    Cli::command().debug_assert();
}

#[test]
fn parse_duration_reads_seconds_milliseconds_and_bare_numbers() {
    assert_eq!(parse_duration("5s").unwrap(), Duration::from_secs(5));
    assert_eq!(parse_duration("500ms").unwrap(), Duration::from_millis(500));
    assert_eq!(parse_duration("2.5").unwrap(), Duration::from_millis(2500));
}

/// Nothing `Duration::from_secs_f64` would panic on, and nothing absurd for a CLI timeout,
/// gets past the parse.
#[test]
fn parse_duration_rejects_what_would_not_make_sense_as_a_timeout() {
    assert!(parse_duration("not-a-duration").is_err());
    assert!(parse_duration("-1s").is_err());
    assert!(parse_duration("nans").is_err());
    assert!(parse_duration("1e18s").is_err(), "far past the 1e9 s bound");
}

/// `host crossfeed` takes `--json` before or after its verb, like the other `host` commands.
#[test]
fn host_crossfeed_takes_json_before_or_after_its_verb() {
    for args in [
        ["svolder", "host", "crossfeed", "--json", "level", "40"],
        ["svolder", "host", "crossfeed", "level", "40", "--json"],
    ] {
        let cli = Cli::try_parse_from(args).expect("parses");
        let Some(Command::Host {
            command: HostCommand::Crossfeed { json, command },
        }) = cli.command
        else {
            panic!("not host crossfeed");
        };
        assert!(json, "{args:?}");
        assert!(matches!(command, Some(HostCrossfeedCommand::Level { .. })));
    }
    let cli = Cli::try_parse_from(["svolder", "host", "crossfeed", "level", "-5"])
        .expect("a hyphen value reaches the command");
    assert!(cli.command.is_some());
}

/// Every form of `host tube` parses to its verb, and `--json` goes before or after it.
#[test]
fn host_tube_parses_every_form() {
    use HostTubeCommand as T;
    let parse = |args: &[&str]| {
        let mut full = vec!["svolder", "host", "tube"];
        full.extend_from_slice(args);
        let cli = Cli::try_parse_from(full).unwrap_or_else(|e| panic!("{args:?}: {e}"));
        let Some(Command::Host {
            command: HostCommand::Tube { json, command },
        }) = cli.command
        else {
            panic!("not host tube: {args:?}");
        };
        (json, command)
    };
    assert!(matches!(parse(&[]), (false, None)));
    assert!(matches!(parse(&["--json"]), (true, None)));
    assert!(matches!(parse(&["on"]), (false, Some(T::On))));
    assert!(matches!(parse(&["off", "--json"]), (true, Some(T::Off))));
    assert!(matches!(parse(&["roll"]), (_, Some(T::Roll))));
    assert!(matches!(parse(&["reset"]), (_, Some(T::Reset))));
    assert!(matches!(
        parse(&["voicing", "push-pull"]),
        (_, Some(T::Voicing { word })) if word == "push-pull"
    ));
    assert!(matches!(
        parse(&["tube", "1"]),
        (_, Some(T::Tube { kind })) if kind == "1"
    ));
    assert!(matches!(
        parse(&["number", "4242"]),
        (_, Some(T::Number { n })) if n == "4242"
    ));
    assert!(matches!(
        parse(&["preset", "300-dynamic"]),
        (_, Some(T::Preset { name })) if name == "300-dynamic"
    ));
    assert!(matches!(
        parse(&["drive-follows-volume", "on"]),
        (_, Some(T::DriveFollowsVolume { state })) if state == "on"
    ));
    let (_, set) = parse(&["set", "amount=12", "t_bias=-0.5", "zout=60"]);
    assert!(matches!(
        set,
        Some(T::Set { pairs }) if pairs == ["amount=12", "t_bias=-0.5", "zout=60"]
    ));
    assert!(matches!(
        parse(&["set", "amount=3", "--json"]),
        (true, Some(T::Set { .. }))
    ));
    // `set` and `voicing` need an argument; a verb that is not there is refused.
    for args in [
        ["svolder", "host", "tube", "set"],
        ["svolder", "host", "tube", "voicing"],
        ["svolder", "host", "tube", "warm"],
    ] {
        assert!(Cli::try_parse_from(args).is_err(), "{args:?}");
    }
}

/// `host loudness` takes `--json` before or after its verb, and `reference now` is a verb.
#[test]
fn host_loudness_takes_json_before_or_after_its_verb() {
    for args in [
        ["svolder", "host", "loudness", "--json", "strength", "35"],
        ["svolder", "host", "loudness", "strength", "35", "--json"],
    ] {
        let cli = Cli::try_parse_from(args).expect("parses");
        let Some(Command::Host {
            command: HostCommand::Loudness { json, command },
        }) = cli.command
        else {
            panic!("not host loudness");
        };
        assert!(json, "{args:?}");
        assert!(matches!(
            command,
            Some(HostLoudnessCommand::Strength { .. })
        ));
    }
    let cli =
        Cli::try_parse_from(["svolder", "host", "loudness", "reference", "now"]).expect("parses");
    assert!(cli.command.is_some());
}

/// What the help of `verb` says of its `--json`.
fn json_help(verb: &str) -> String {
    <Cli as clap::CommandFactory>::command()
        .find_subcommand(verb)
        .and_then(|verb| {
            verb.get_arguments()
                .find(|arg| arg.get_id() == "json")
                .and_then(|arg| arg.get_help().map(ToString::to_string))
        })
        .unwrap_or_else(|| panic!("{verb} has --json"))
}

/// `doctor --json` prints one array, and its help and docs/usage/cli.md say so.
#[test]
fn the_doctor_json_help_names_one_array() {
    let help = json_help("doctor");
    assert_eq!(help, "Print the checks as one JSON array instead of text");
    let page = include_str!("../../../../docs/usage/cli.md");
    assert!(page.contains(&help), "cli.md gives the same words");
}

/// `status --json` prints an object per control or one for the computer, and its help and
/// docs/usage/cli.md say so.
#[test]
fn the_status_json_help_names_both_shapes() {
    let help = json_help("status");
    assert_eq!(
        help,
        "Print JSON instead of text: one object per control, or one for the computer"
    );
    let page = include_str!("../../../../docs/usage/cli.md");
    assert!(page.contains(&help), "cli.md gives the same words");
}
