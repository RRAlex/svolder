// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use std::sync::Mutex;

use super::*;
use crate::test_support::globals;

/// One fix, as a check hands it over.
fn fix(command: &str, applies_itself: bool) -> Fix {
    Fix {
        command: command.to_string(),
        applies_itself,
    }
}

/// One outcome, as a check hands it over.
fn outcome(check: &'static str, state: State, fix: Option<Fix>) -> Outcome {
    Outcome {
        check,
        state,
        reason: "because".into(),
        fix,
    }
}

/// An answer given before the question was asked, and the question it was given to.
struct FakeAsk {
    /// What the answer is.
    answer: bool,
    /// What was asked, once it has been.
    asked: Mutex<Option<String>>,
}

impl FakeAsk {
    /// Someone who will answer `answer` to whatever they are asked.
    fn saying(answer: bool) -> FakeAsk {
        FakeAsk {
            answer,
            asked: Mutex::new(None),
        }
    }

    /// What was asked, or nothing when nothing was.
    fn asked(&self) -> Option<String> {
        self.asked.lock().expect("the question").clone()
    }
}

impl Ask for FakeAsk {
    fn yes_no(&self, question: &str) -> std::io::Result<bool> {
        *self.asked.lock().expect("the question") = Some(question.to_string());
        Ok(self.answer)
    }
}

/// One device heard, as a window reports it.
fn seen(udid: &str, rssi: Option<i16>) -> ScanEntry {
    ScanEntry {
        unit: udid.to_string(),
        product: Some("Gungnir 2".into()),
        product_id: 2,
        firmware: 3,
        passphrase: false,
        rssi,
    }
}

/// Only the fixes this verb can apply itself are offered, only on a terminal or under
/// `--yes`, and only a yes applies them.
#[test]
fn only_unprivileged_fixes_are_offered_and_only_on_a_terminal_or_with_yes() {
    let fixes = vec![
        fix("sudo systemctl enable --now bluetooth", false),
        fix(DAEMON_INSTALL, true),
    ];
    let yes = FakeAsk::saying(true);
    assert_eq!(offer_with(&yes, &fixes, false, false), Vec::new());
    assert_eq!(yes.asked(), None, "a pipe was asked a question");
    assert_eq!(
        offer_with(&yes, &fixes, true, false),
        vec![fix(DAEMON_INSTALL, true)]
    );
    assert!(
        yes.asked().expect("a terminal is asked").contains("[y/N]"),
        "{:?}",
        yes.asked()
    );

    let no = FakeAsk::saying(false);
    assert_eq!(offer_with(&no, &fixes, true, false), Vec::new());

    // `--yes` is the answer, so nothing is asked and nothing needs a terminal.
    let never = FakeAsk::saying(false);
    assert_eq!(
        offer_with(&never, &fixes, false, true),
        vec![fix(DAEMON_INSTALL, true)]
    );
    assert_eq!(never.asked(), None);
}

/// Nothing to apply is nothing to ask about.
#[test]
fn a_run_with_no_fixes_of_its_own_asks_nothing() {
    let ask = FakeAsk::saying(true);
    let root = vec![fix("sudo systemctl enable --now bluetooth", false)];
    assert_eq!(offer_with(&ask, &root, true, false), Vec::new());
    assert_eq!(ask.asked(), None);
}

/// The question names how many fixes there are and lists them, so an answer is given to
/// something the user has read.
#[test]
fn the_question_lists_the_fixes_it_is_about() {
    let asked = question(&[fix(DAEMON_INSTALL, true), fix(SETUP, true)]);
    assert!(asked.contains("2 fixes"), "{asked}");
    assert!(
        asked.contains(DAEMON_INSTALL) && asked.contains(SETUP),
        "{asked}"
    );
    assert!(question(&[fix(SETUP, true)]).contains("1 fix "), "{asked}");
}

/// A device the windows heard passes, with how loud it was and whether a daemon holds it;
/// one they did not warns, with the step that follows as its fix.
#[test]
fn a_device_row_says_whether_it_was_seen_and_what_to_do_when_it_was_not() {
    let udid = "0102030405060708";
    let row = device_row("amp", udid, Ok(vec![seen(udid, Some(-62))]), false);
    assert_eq!(row.check, DEVICES);
    assert_eq!(row.state, State::Pass);
    assert_eq!(row.reason, "amp: seen, -62 dBm");
    assert!(row.fix.is_none());

    let quiet = Failure::of(Kind::NothingInRange, format!("no device {udid} seen"));
    let missing = device_row("amp", udid, Err(quiet), false);
    assert_eq!(missing.state, State::Warn);
    assert_eq!(
        missing.reason,
        format!("amp: not seen in {WINDOWS} windows")
    );
    let fix = missing.fix.expect("a step to take");
    assert_eq!(fix.command, next_step(Kind::NothingInRange));
    assert!(!fix.applies_itself, "a scan is not doctor's to run");
}

/// A device the daemon holds passes on the daemon's own word, whatever the windows heard —
/// a device a central holds stops advertising, so a scan for it hears nothing and that is
/// no trouble to report.
#[test]
fn a_device_the_daemon_holds_passes_whatever_a_scan_heard() {
    let udid = "0102030405060708";
    let quiet = Failure::of(Kind::NothingInRange, format!("no device {udid} seen"));
    let held = device_row("amp", udid, Err(quiet), true);
    assert_eq!(held.state, State::Pass);
    assert_eq!(
        held.reason,
        "amp: connected (held by the daemon; not advertising)"
    );
    assert!(held.fix.is_none(), "{held:?}");

    // And a device the windows did hear while the daemon held it reads the same way: what
    // the daemon says is the whole of the answer.
    let both = device_row("amp", udid, Ok(vec![seen(udid, Some(-40))]), true);
    assert_eq!(both.reason, held.reason);
}

/// With no device to look for there is no row about the devices there are none of, and
/// neither case reaches a backend.
#[tokio::test]
async fn a_run_with_no_device_to_look_for_says_nothing_about_devices() {
    let g = globals("fake", None);
    assert_eq!(device_rows(&g, None).await, Vec::new());
    assert_eq!(device_rows(&g, Some(&Config::default())).await, Vec::new());
}

/// A host with no configuration file gets the row that offers it one, naming the file this
/// front end would write; a host that has one gets no such row.
#[test]
fn the_config_file_row_appears_only_when_there_is_no_file() {
    let path = Path::new("/tmp/nowhere/config.toml");
    let row = config_file_row(path, true).expect("a row about the missing file");
    assert_eq!(row.check, CONFIG_FILE);
    assert_eq!(row.state, State::Warn);
    assert_eq!(row.reason, "there is no config file yet");
    let fix = row.fix.expect("the file to write");
    assert!(fix.command.contains(&path.display().to_string()), "{fix:?}");
    assert!(fix.applies_itself);
    assert_eq!(config_file_row(path, false), None);
}

/// A search that failed for a reason of its own says that reason, and drops a step that
/// would send the reader back to the verb they are running.
#[test]
fn a_device_row_that_could_not_be_looked_for_says_why() {
    let no_adapter = Failure::of(Kind::AdapterMissing, "no adapter named hci9");
    let row = device_row("amp", "0102030405060708", Err(no_adapter), false);
    assert_eq!(row.state, State::Warn);
    assert_eq!(row.reason, "amp: no adapter named hci9");
    assert!(row.fix.is_none(), "{row:?}");

    // A daemon that runs without Bluetooth could not look either; the rows about the service and
    // the adapter carry the fix.
    let what = svolder_ipc::no_bluetooth("the Bluetooth service is not running");
    let reason = Some(svolder_ipc::Reason::NoBluetooth);
    let refused = Failure {
        next: crate::recovery::daemon_step(3, &what, reason).to_string(),
        ..Failure::of(Kind::DaemonError, what)
    };
    let row = device_row("amp", "0102030405060708", Err(refused), false);
    assert_eq!(row.state, State::Warn);
    assert_eq!(
        row.reason,
        "amp: Bluetooth cannot be reached: the Bluetooth service is not running"
    );
    assert!(row.fix.is_none(), "{row:?}");
}

/// The grade row lists every adapter's catch rate, and warns with the one-line config
/// change when the configured adapter is not the best of them.
#[test]
fn the_grade_row_warns_when_the_configured_adapter_is_not_the_best() {
    let grades = vec![
        Grade {
            adapter: "hci0".into(),
            seen: 2,
            of: 5,
            note: None,
        },
        Grade {
            adapter: "hci1".into(),
            seen: 5,
            of: 5,
            note: None,
        },
    ];
    let worse = grade_row(&grades, Some("hci0"), "amp");
    assert_eq!(worse.check, ADAPTER_GRADE);
    assert_eq!(worse.state, State::Warn);
    assert!(worse.reason.starts_with("hci0 2/5, hci1 5/5"), "{worse:?}");
    let fix = worse.fix.expect("the config change");
    assert_eq!(fix.command, "set adapter = \"hci1\" in config.toml");
    assert!(fix.applies_itself);

    let best = grade_row(&grades, Some("hci1"), "amp");
    assert_eq!(best.state, State::Pass);
    assert!(best.fix.is_none());
}

/// Adapters that caught the device equally often are a tie the first of them wins, so the
/// adapter this row would write is the one the adapters row names; a later adapter that
/// caught it more often still wins.
#[test]
fn a_tie_goes_to_the_first_adapter_and_a_better_one_still_wins() {
    let all = |seen: [u8; 3]| {
        ["hci0", "hci1", "hci2"]
            .iter()
            .zip(seen)
            .map(|(adapter, seen)| Grade {
                adapter: (*adapter).to_string(),
                seen,
                of: 5,
                note: None,
            })
            .collect::<Vec<_>>()
    };
    let tied = grade_row(&all([5, 5, 5]), Some("hci9"), "amp");
    assert_eq!(tied.state, State::Warn);
    assert_eq!(
        tied.fix.expect("the config change").command,
        "set adapter = \"hci0\" in config.toml"
    );

    let later = grade_row(&all([3, 3, 5]), Some("hci9"), "amp");
    assert_eq!(
        later.fix.expect("the config change").command,
        "set adapter = \"hci2\" in config.toml"
    );
}

/// An adapter that heard nothing carries the reason it gave, and a device no adapter heard
/// at all is the tie where every one of them caught nothing: the row lists what was found
/// and asks for no change, because there is no better adapter to change to.
#[test]
fn grades_carry_their_notes_and_a_device_nobody_heard_asks_for_no_change() {
    let grades = vec![
        Grade {
            adapter: "hci0".into(),
            seen: 0,
            of: 5,
            note: Some("no adapter named hci0".into()),
        },
        Grade {
            adapter: "hci1".into(),
            seen: 0,
            of: 5,
            note: None,
        },
    ];
    let row = grade_row(&grades, Some("hci1"), "amp");
    assert_eq!(row.state, State::Pass);
    assert_eq!(row.reason, "hci0 0/5 (no adapter named hci0), hci1 0/5");
    assert!(row.fix.is_none(), "{row:?}");
}

/// An adapter the config names that is not there at all grades below whatever is, so the
/// row offers the best one present.
#[test]
fn an_adapter_the_host_does_not_have_is_below_the_one_it_does() {
    let grades = vec![Grade {
        adapter: "hci1".into(),
        seen: 3,
        of: 5,
        note: None,
    }];
    let row = grade_row(&grades, Some("hci9"), "amp");
    assert_eq!(row.state, State::Warn);
    assert_eq!(
        row.fix.expect("the config change").command,
        "set adapter = \"hci1\" in config.toml"
    );
}

/// This verb's own rows go where the table puts them: the grades under the adapters, the
/// file to create and the devices under the config.
#[test]
fn this_verbs_rows_are_spliced_where_the_table_puts_them() {
    let host = vec![
        outcome(checks::BLUETOOTH_SERVICE, State::Pass, None),
        outcome(checks::ADAPTERS, State::Pass, None),
        outcome(checks::RUNTIME, State::Pass, None),
        outcome(checks::DAEMON, State::Pass, None),
        outcome(checks::CONFIG, State::Pass, None),
        outcome(checks::CONTAINER, State::Pass, None),
    ];
    let order: Vec<&str> = spliced(
        host,
        Some(outcome(ADAPTER_GRADE, State::Pass, None)),
        vec![
            outcome(CONFIG_FILE, State::Warn, None),
            outcome(DEVICES, State::Pass, None),
        ],
    )
    .iter()
    .map(|o| o.check)
    .collect();
    assert_eq!(
        order,
        [
            checks::BLUETOOTH_SERVICE,
            checks::ADAPTERS,
            ADAPTER_GRADE,
            checks::RUNTIME,
            checks::DAEMON,
            checks::CONFIG,
            CONFIG_FILE,
            DEVICES,
            checks::CONTAINER,
        ]
    );
}

/// The fixes are offered on a terminal and not into a pipe or a JSON array, and the guided
/// first run among them needs the other end of the conversation as well.
#[test]
fn the_fixes_are_offered_on_a_terminal_and_the_wizard_needs_both_ends_of_one() {
    assert_eq!(asking(true, false, true), (true, true));
    assert_eq!(
        asking(true, false, false),
        (true, false),
        "answers from a file"
    );
    assert_eq!(asking(true, true, true), (false, false), "a JSON array");
    assert_eq!(asking(false, false, true), (false, false), "a pipe");
}

/// Each state is read by its own mark, and only a line that did not pass carries its fix.
#[test]
fn a_line_carries_its_mark_and_a_failing_one_carries_its_fix() {
    let warn = outcome(checks::CONFIG, State::Warn, Some(fix(SETUP, true)));
    assert_eq!(
        lines(&warn),
        vec![
            "! Config — because".to_string(),
            format!("    fix: {SETUP}")
        ]
    );
    let pass = outcome(checks::CONFIG, State::Pass, None);
    assert_eq!(lines(&pass), vec!["✓ Config — because".to_string()]);
    assert_eq!(mark(State::Fail), '✗');
    assert_eq!(mark(State::Note), '·');
}

/// Only the fixes that apply themselves are collected, only from the rows that printed
/// them, and in the order the rows are read.
#[test]
fn the_collected_fixes_are_the_ones_this_verb_showed_and_can_apply() {
    let path = Path::new("/tmp/nowhere/config.toml");
    let outcomes = vec![
        outcome(
            checks::BLUETOOTH_SERVICE,
            State::Fail,
            Some(fix("sudo systemctl enable --now bluetooth", false)),
        ),
        outcome(checks::DAEMON, State::Fail, Some(fix(DAEMON_INSTALL, true))),
        outcome(checks::CONFIG, State::Warn, Some(fix(SETUP, true))),
        config_file_row(path, true).expect("a row about the missing file"),
        // A row that passed prints no fix, so it offers none either.
        outcome(DEVICES, State::Pass, Some(fix("dance", true))),
    ];
    let commands: Vec<String> = fixes(&outcomes)
        .into_iter()
        .map(|fix| fix.command)
        .collect();
    assert_eq!(
        commands,
        vec![
            DAEMON_INSTALL.to_string(),
            SETUP.to_string(),
            write_template(path).command,
        ]
    );
}

/// The daemon fix is the `daemon install` verb, and it is reached for by the command it
/// carries; a fix nothing here recognises says that rather than pretending to have run.
///
/// With no daemon answering, the rows that look at devices read over a session of this
/// process's own: the launcher chain would start a daemon, and a check that started one
/// would be reporting on its own work. With one answering, nothing is forced.
#[test]
fn with_no_daemon_answering_the_rows_look_over_a_session_of_this_process_s_own() {
    let looking = |transport: &str, daemon: bool| {
        looking_only(
            &Globals {
                transport,
                adapter: Some("hci1"),
                socket: Some("/run/user/1000/svolder.sock"),
                device: Some("amp"),
                verbose: true,
            },
            daemon,
        )
    };
    for transport in ["auto", "daemon"] {
        assert_eq!(looking(transport, false).transport, "ble", "{transport}");
        assert_eq!(looking(transport, true).transport, transport);
    }
    for transport in ["ble", "fake"] {
        assert_eq!(looking(transport, false).transport, transport);
        assert_eq!(looking(transport, true).transport, transport);
    }
    // Everything else is the run's own: only where the rows read changes.
    let forced = looking("auto", false);
    assert_eq!(forced.adapter.as_deref(), Some("hci1"));
    assert_eq!(
        forced.socket.as_deref(),
        Some("/run/user/1000/svolder.sock")
    );
    assert_eq!(forced.device.as_deref(), Some("amp"));
    assert!(forced.verbose);
}

/// Nothing installs anything here: what the verb does to a machine is its own tests', and
/// this is about which fix reaches it.
///
/// The guided first run is no command to apply — it is a conversation, and the run that
/// offered it walks it itself — so it falls through with everything else this does not
/// recognise rather than pretending to have run.
#[tokio::test]
async fn the_daemon_fix_installs_and_the_guided_run_is_not_a_command_to_apply() {
    /// A `daemon install` that records that it was asked rather than installing.
    struct Recorded(Mutex<u8>);

    #[async_trait::async_trait(?Send)]
    impl Verbs for Recorded {
        async fn install_daemon(&self) -> Result<String, String> {
            *self.0.lock().expect("the record") += 1;
            Ok("installed the systemd user units".to_string())
        }
    }

    let path = Path::new("/tmp/nowhere/config.toml");
    let verbs = Recorded(Mutex::new(0));
    assert_eq!(
        apply_with(&verbs, &fix(DAEMON_INSTALL, true), path).await,
        Ok("installed the systemd user units".to_string())
    );
    assert_eq!(*verbs.0.lock().expect("the record"), 1);

    let guided = apply_with(&verbs, &fix(SETUP, true), path)
        .await
        .expect_err("not a command");
    assert!(guided.contains(SETUP), "{guided}");
    let unknown = apply_with(&verbs, &fix("dance", true), path)
        .await
        .expect_err("nothing dances");
    assert!(unknown.contains("dance"), "{unknown}");
    assert_eq!(
        *verbs.0.lock().expect("the record"),
        1,
        "only the daemon fix is the daemon verb"
    );
}

/// The adapter a grade's fix names is the one that is written.
#[test]
fn the_adapter_fix_names_the_adapter_to_write() {
    assert_eq!(
        adapter_in("set adapter = \"hci1\" in config.toml"),
        Some("hci1")
    );
    assert_eq!(adapter_in(SETUP), None);
}

/// The config file and the adapter key are written where the fixes said they would be.
#[tokio::test]
async fn the_config_fixes_write_the_file_they_name() {
    // The configuration's own directory does not exist yet: the fix makes it.
    let home = crate::test_support::temp_dir("doctor");
    let path = home.0.join("svolder").join("config.toml");

    let done = apply(&write_template(&path), &path)
        .await
        .expect("the file is written");
    assert!(done.contains(&path.display().to_string()), "{done}");
    assert_eq!(
        std::fs::read_to_string(&path).expect("the file"),
        Config::template()
    );

    apply(&fix("set adapter = \"hci1\" in config.toml", true), &path)
        .await
        .expect("the adapter is written");
    assert_eq!(
        Config::load_from(&path).expect("the file parses").adapter,
        Some("hci1".to_string())
    );

    // A file that is already there is not written over by the fix that makes the first one.
    assert!(apply(&write_template(&path), &path).await.is_err());
}

/// A daemon whose version is not this svolder's grades the daemon check `!`, naming both
/// versions and the restart verb as the fix; a matching one leaves the check as it was.
#[test]
fn a_daemon_of_another_version_grades_the_daemon_check_with_a_restart_fix() {
    let own = env!("CARGO_PKG_VERSION");
    let mut outcomes = vec![outcome(checks::DAEMON, State::Pass, None)];

    grade_daemon_version(&mut outcomes, own);
    assert_eq!(outcomes[0].state, State::Pass, "a matching daemon");
    assert!(outcomes[0].fix.is_none());

    grade_daemon_version(&mut outcomes, "0.0.1-other");
    assert_eq!(outcomes[0].state, State::Warn);
    assert_eq!(
        lines(&outcomes[0]),
        [
            format!(
                "! {} — daemon v0.0.1-other is older than this svolder v{own}",
                checks::DAEMON
            ),
            "    fix: svolder daemon restart".to_string(),
        ]
    );
    assert!(
        !outcomes[0].fix.as_ref().expect("a fix").applies_itself,
        "stopping a daemon drops its links, so the reader runs it"
    );
}

/// A daemon newer than this svolder is named as such and gets no restart fix: restarting it
/// would change nothing.
#[test]
fn a_newer_daemon_is_graded_without_a_restart_fix() {
    let own = env!("CARGO_PKG_VERSION");
    let mut outcomes = vec![outcome(checks::DAEMON, State::Pass, None)];
    grade_daemon_version(&mut outcomes, "99.0.0");
    assert_eq!(outcomes[0].state, State::Warn);
    assert_eq!(
        lines(&outcomes[0]),
        [format!(
            "! {} — daemon v99.0.0 is newer than this svolder v{own}",
            checks::DAEMON
        )]
    );
}

/// A daemon check that already warned keeps its own fix and gains the version in its words.
#[test]
fn a_daemon_check_that_already_warned_keeps_its_fix() {
    let mut outcomes = vec![Outcome {
        reason: "svolderd.socket is installed but not enabled".into(),
        ..outcome(checks::DAEMON, State::Warn, Some(fix(DAEMON_INSTALL, true)))
    }];
    grade_daemon_version(&mut outcomes, "0.0.1-other");
    assert!(
        outcomes[0]
            .reason
            .starts_with("svolderd.socket is installed")
    );
    assert!(outcomes[0].reason.contains("daemon v0.0.1-other is older"));
    assert_eq!(outcomes[0].fix.as_ref().unwrap().command, DAEMON_INSTALL);
}

/// The daemon's version is asked of the daemon the probe found, and only under a transport that
/// uses a daemon.
#[test]
fn the_version_is_asked_only_of_a_probed_daemon_under_a_daemon_transport() {
    let socket = Path::new("/run/user/1000/svolder.sock");
    for transport in ["auto", "daemon"] {
        assert_eq!(version_asked_of(Some(socket), transport), Some(socket));
        assert_eq!(version_asked_of(None, transport), None, "{transport}");
    }
    for transport in ["ble", "fake"] {
        assert_eq!(
            version_asked_of(Some(socket), transport),
            None,
            "{transport}"
        );
        assert_eq!(version_asked_of(None, transport), None, "{transport}");
    }
}

/// The MCP row: absent while nothing turns the server on, a failure for a server that could
/// not start and for a token file others can read, and a pass once the daemon says it listens.
#[test]
fn the_mcp_row_grades_the_server_and_its_token_file() {
    use std::os::unix::fs::PermissionsExt;
    let dir = std::env::temp_dir().join(format!("svolder-doctor-mcp-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join("token");
    std::fs::write(&file, "secret-token-for-the-test").unwrap();
    std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o600)).unwrap();
    let listen: std::net::SocketAddr = "127.0.0.1:8737".parse().unwrap();
    let on = McpConfig {
        enabled: true,
        ..McpConfig::default()
    };
    let listening = McpStatus::Listening {
        listen,
        auth: svolder_ipc::config::McpAuth::Token,
        writes: false,
    };

    assert!(mcp_row(&McpConfig::default(), false, &file, None).is_none());
    assert!(mcp_row(&McpConfig::default(), false, &file, Some(&McpStatus::Off)).is_none());

    let up = mcp_row(&on, false, &file, Some(&listening)).expect("a row");
    assert_eq!(up.state, State::Pass);
    assert_eq!(up.reason, "listening on 127.0.0.1:8737 (token, read-only)");
    let unasked = mcp_row(&on, false, &file, None).expect("a row");
    assert_eq!(unasked.state, State::Note);
    // A daemon that answers "off" for a section that is on has not read the file.
    let unread = mcp_row(&on, false, &file, Some(&McpStatus::Off)).expect("a row");
    assert_eq!(unread.state, State::Warn);
    assert_eq!(
        unread.reason,
        "on in the config, but the daemon has not read it: svolder daemon restart (or SIGHUP)"
    );

    let failed = McpStatus::Failed {
        listen,
        error: "Address already in use (os error 98)".into(),
    };
    let down = mcp_row(&on, false, &file, Some(&failed)).expect("a row");
    assert_eq!(down.state, State::Fail);
    assert_eq!(
        down.reason,
        "cannot listen on 127.0.0.1:8737: Address already in use (os error 98)"
    );

    std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o644)).unwrap();
    let loose = mcp_row(&on, false, &file, Some(&listening)).expect("a row");
    assert_eq!(loose.state, State::Fail);
    assert!(loose.reason.contains("0644"), "{}", loose.reason);
    assert!(!loose.reason.contains("secret-token"));
    // The environment's token outranks the file, so the file's mode is not its concern.
    assert_eq!(
        mcp_row(&on, true, &file, Some(&listening))
            .expect("a row")
            .state,
        State::Pass
    );
    // A named token file that is not there is a failure; a generated one not made yet is not.
    let named = McpConfig {
        token_file: Some(dir.join("missing").display().to_string()),
        ..on.clone()
    };
    assert_eq!(
        mcp_row(&named, false, &file, None).expect("a row").state,
        State::Fail
    );
    assert_eq!(
        mcp_row(&on, false, &dir.join("not-yet"), None)
            .expect("a row")
            .state,
        State::Note
    );
    // Writes without a ceiling on the volume are a warning; with one they are fine.
    std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o600)).unwrap();
    let writes = McpConfig {
        writes: true,
        ..on.clone()
    };
    let open = mcp_row(&writes, false, &file, Some(&listening)).expect("a row");
    assert_eq!(open.state, State::Warn);
    assert!(open.reason.contains("max_volume_db"), "{}", open.reason);
    let capped = McpConfig {
        max_volume_db: Some(-20.0),
        ..writes
    };
    assert_ne!(
        mcp_row(&capped, false, &file, Some(&listening))
            .expect("a row")
            .state,
        State::Warn
    );
    let _ = std::fs::remove_dir_all(dir);
}

/// The Web UI row: absent while nothing turns it on, a failure for a server that could not
/// start, an open address with no auth and a token file others can read, a warning for a section
/// the daemon has not read, a note for plain HTTP on the network, and a pass once it listens.
#[test]
fn the_web_row_grades_the_server_and_its_token_file() {
    use std::os::unix::fs::PermissionsExt;
    use svolder_ipc::WebStatus;
    use svolder_ipc::config::{WebAuth, WebConfig, WebGuest};
    let dir = std::env::temp_dir().join(format!("svolder-doctor-web-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join("token");
    std::fs::write(&file, "web-secret-token-for-the-test").unwrap();
    std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o600)).unwrap();
    let listen: std::net::SocketAddr = "127.0.0.1:8738".parse().unwrap();
    let on = WebConfig {
        enabled: true,
        ..WebConfig::default()
    };
    let listening = WebStatus::Listening {
        listen,
        auth: WebAuth::Token,
        writes: true,
        guest: WebGuest::None,
        https: None,
    };

    assert!(web_row(&WebConfig::default(), false, &file, None).is_none());
    assert!(web_row(&WebConfig::default(), false, &file, Some(&WebStatus::Off)).is_none());

    let up = web_row(&on, false, &file, Some(&listening)).expect("a row");
    assert_eq!((up.check, up.state), ("Web UI", State::Pass));
    assert_eq!(up.reason, "listening on 127.0.0.1:8738 (token, writes)");

    let failed = WebStatus::Failed {
        listen,
        error: "Address already in use (os error 98)".into(),
    };
    let down = web_row(&on, false, &file, Some(&failed)).expect("a row");
    assert_eq!(down.state, State::Fail);
    assert!(
        down.reason.contains("Address already in use"),
        "{}",
        down.reason
    );

    let open = WebConfig {
        listen: "0.0.0.0:8738".parse().unwrap(),
        auth: WebAuth::None,
        ..on.clone()
    };
    assert_eq!(
        web_row(&open, false, &file, None).unwrap().state,
        State::Fail
    );

    std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o644)).unwrap();
    let named = WebConfig {
        token_file: Some(file.display().to_string()),
        ..on.clone()
    };
    let loose = web_row(&named, false, &file, Some(&listening)).expect("a row");
    assert_eq!(loose.state, State::Fail);
    assert!(loose.reason.contains("0644"), "{}", loose.reason);
    assert!(!loose.reason.contains("web-secret-token"));
    // The environment's token outranks the file, so the file's mode is not its concern.
    assert_eq!(
        web_row(&named, true, &file, Some(&listening))
            .unwrap()
            .state,
        State::Pass
    );
    std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o600)).unwrap();

    let unread = web_row(&on, false, &file, Some(&WebStatus::Off)).expect("a row");
    assert_eq!(unread.state, State::Warn);
    assert!(
        unread.reason.contains("daemon restart"),
        "{}",
        unread.reason
    );

    let network = WebConfig {
        listen: "0.0.0.0:8738".parse().unwrap(),
        ..on
    };
    let plain = web_row(&network, false, &file, Some(&listening)).expect("a row");
    assert_eq!(plain.state, State::Note);
    assert!(plain.reason.contains("plain HTTP"), "{}", plain.reason);
    let _ = std::fs::remove_dir_all(dir);
}

/// A fake daemon on a fresh socket that reads one request line and answers it with `reply`, or
/// holds the connection without answering when there is none.
fn fake_daemon(reply: Option<svolder_ipc::socket::protocol::Reply>) -> std::path::PathBuf {
    let socket = crate::test_support::short_socket("svolder-doctor-fake");
    let _ = std::fs::remove_file(&socket);
    let listener = tokio::net::UnixListener::bind(&socket).expect("the socket binds");
    tokio::spawn(async move {
        use tokio::io::{AsyncBufReadExt, AsyncWriteExt};
        let mut held = Vec::new();
        while let Ok((stream, _)) = listener.accept().await {
            let (read, mut write) = stream.into_split();
            let mut read = tokio::io::BufReader::new(read);
            let mut line = String::new();
            let _ = read.read_line(&mut line).await;
            if let Some(reply) = &reply {
                let text = svolder_ipc::socket::protocol::to_line(reply).expect("a reply line");
                let _ = write.write_all(text.as_bytes()).await;
            }
            held.push((read, write));
        }
    });
    socket
}

/// What the doctor reads of the daemon on a socket: its version and its MCP and web statuses
/// when it answers a version, and nothing for any other answer or for silence past the wait.
#[tokio::test]
async fn the_daemon_answer_is_the_version_mcp_and_web_of_a_version_reply_and_nothing_else() {
    use svolder_ipc::socket::protocol::{Reply, Response, VersionInfo};
    let socket = fake_daemon(Some(Reply::Response {
        id: 1,
        response: Response::Version(VersionInfo {
            version: "9.9.9".into(),
            mcp: Some(McpStatus::Off),
            web: Some(svolder_ipc::WebStatus::Off),
            ..VersionInfo::default()
        }),
    }));
    let info = daemon_answer(&socket).await.expect("a version answer");
    assert_eq!(
        (info.version.as_str(), info.mcp, info.web),
        (
            "9.9.9",
            Some(McpStatus::Off),
            Some(svolder_ipc::WebStatus::Off)
        )
    );
    let _ = std::fs::remove_file(&socket);

    let socket = fake_daemon(Some(Reply::Response {
        id: 1,
        response: Response::Ack,
    }));
    assert_eq!(daemon_answer(&socket).await, None);
    let _ = std::fs::remove_file(&socket);
}

/// A daemon that takes the connection and never answers is given up on after the wait.
#[tokio::test(start_paused = true)]
async fn a_silent_daemon_is_given_up_on_for_the_doctor() {
    let socket = fake_daemon(None);
    assert_eq!(daemon_answer(&socket).await, None);
    let _ = std::fs::remove_file(&socket);
}

/// The outcomes a host with no configuration file gets are the rows `run --json` prints, one
/// JSON array of checks, and collecting them offers and applies no fix.
#[tokio::test]
async fn outcomes_over_a_scratch_home_are_the_rows_run_prints() {
    let dir = crate::test_support::temp_dir("doctor-outcomes");
    let socket = dir.as_ref().join("sv.sock");
    let socket = socket.to_str().expect("a utf-8 path");
    let g = globals("fake", Some(socket));
    let rows = outcomes(&g, false).await;
    let checks: Vec<&str> = rows.iter().map(|row| row.check).collect();
    assert!(checks.contains(&CONFIG_FILE), "{checks:?}");
    let json = serde_json::to_value(&rows).expect("the outcomes serialise");
    let printed = json.as_array().expect("one JSON array");
    assert_eq!(printed.len(), rows.len());
    assert!(
        printed
            .iter()
            .all(|row| row["check"].is_string() && row["state"].is_string())
    );
}

/// With `connect` off, the look never connects to the socket: where systemd's socket unit is
/// listening, a connect is what would start the service.
#[tokio::test]
async fn outcomes_without_connecting_leave_the_socket_alone() {
    let dir = crate::test_support::short_dir("doctor-no-connect");
    let socket = dir.as_ref().join("sv.sock");
    let listener = std::os::unix::net::UnixListener::bind(&socket).expect("the socket binds");
    listener.set_nonblocking(true).expect("non-blocking");
    let socket = socket.to_str().expect("a utf-8 path");
    let g = globals("fake", Some(socket));
    let rows = outcomes_with(&g, false, false).await;
    assert!(rows.iter().any(|row| row.check == CONFIG_FILE));
    assert!(
        matches!(
            listener.accept(),
            Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock
        ),
        "nothing connected to the socket"
    );
}

/// With `connect` off and a device in the config file, the whole look never connects to the
/// socket: where systemd's socket unit listens with its service idle, a connect would start the
/// service. The run reads the config file it is given and reports a row for its device.
#[tokio::test]
async fn a_look_with_a_configured_device_does_not_connect_to_the_socket() {
    let dir = crate::test_support::short_dir("doctor-device-no-connect");
    let socket = dir.as_ref().join("sv.sock");
    let listener = std::os::unix::net::UnixListener::bind(&socket).expect("the socket binds");
    listener.set_nonblocking(true).expect("non-blocking");
    let config = dir.as_ref().join("config.toml");
    std::fs::write(
        &config,
        "[[device]]\nname = \"amp\"\nudid = \"0102030405060708\"\npassphrase = \"1234\"\n",
    )
    .expect("the config is written");
    let socket = socket.to_str().expect("a utf-8 path");
    let g = globals("fake", Some(socket));
    let rows = outcomes_over(&g, false, false, &config).await;
    assert!(
        rows.iter().any(|row| row.check == DEVICES),
        "a row for the configured device: {rows:?}"
    );
    assert!(
        matches!(
            listener.accept(),
            Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock
        ),
        "nothing connected to the socket"
    );
}

/// A config file that changed since the daemon's last reload grades the daemon check `!` with
/// the daemon's words and the reload verb, which the doctor offers and never applies; a quiet
/// daemon leaves the check as it was, and a check that already had a fix keeps it.
#[test]
fn a_changed_config_grades_the_daemon_check_with_a_reload_fix() {
    let words = daemon_version::config_changed_line("/config/config.toml");
    let mut outcomes = vec![outcome(checks::DAEMON, State::Pass, None)];

    grade_config_changed(&mut outcomes, None, false);
    assert_eq!(outcomes[0].state, State::Pass);
    assert!(outcomes[0].fix.is_none());

    grade_config_changed(&mut outcomes, Some(words.clone()), false);
    assert_eq!(outcomes[0].state, State::Warn);
    assert_eq!(
        lines(&outcomes[0]),
        [
            format!("! {} — {words}", checks::DAEMON),
            "    fix: svolder daemon reload".to_string(),
        ]
    );
    assert!(!outcomes[0].fix.as_ref().expect("a fix").applies_itself);
    let json = serde_json::to_value(&outcomes[0]).expect("the outcome serialises");
    assert_eq!(json["fix"], "svolder daemon reload");
    assert_eq!(json["applies_itself"], false);

    let mut skewed = vec![Outcome {
        reason: "svolderd.socket is installed but not enabled".into(),
        ..outcome(checks::DAEMON, State::Warn, Some(fix(DAEMON_INSTALL, true)))
    }];
    grade_config_changed(&mut skewed, Some(words.clone()), false);
    assert!(skewed[0].reason.ends_with(&words), "{}", skewed[0].reason);
    assert_eq!(skewed[0].fix.as_ref().unwrap().command, DAEMON_INSTALL);

    // A missing file is told in its own words, and no reload is offered: the daemon refuses it.
    let gone = daemon_version::config_missing_line("/config/config.toml");
    let mut missing = vec![outcome(checks::DAEMON, State::Pass, None)];
    grade_config_changed(&mut missing, Some(gone.clone()), true);
    assert_eq!(missing[0].state, State::Warn);
    assert_eq!(missing[0].reason, gone);
    assert!(missing[0].fix.is_none());
}

/// While the daemon says its file is gone, the rows about the host's own missing file offer
/// nothing that writes one: a file made from the template and then reloaded would drop every
/// device the daemon holds. The restore-then-reload words stay on the daemon row.
#[test]
fn a_missing_daemon_config_withdraws_the_fixes_that_would_write_one() {
    let gone = daemon_version::config_missing_line("/config/config.toml");
    let mut outcomes = vec![
        outcome(checks::DAEMON, State::Pass, None),
        outcome(checks::CONFIG, State::Warn, Some(fix(SETUP, true))),
        config_file_row(Path::new("/config/config.toml"), true).expect("a row"),
    ];
    grade_config_changed(&mut outcomes, Some(gone.clone()), true);
    assert_eq!(outcomes[0].reason, gone);
    assert!(outcomes[1].fix.is_none(), "{:?}", outcomes[1]);
    assert!(outcomes[2].fix.is_none(), "{:?}", outcomes[2]);

    // A file that changed, not one that is gone, leaves them be.
    let mut changed = vec![
        outcome(checks::DAEMON, State::Pass, None),
        outcome(checks::CONFIG, State::Warn, Some(fix(SETUP, true))),
    ];
    grade_config_changed(&mut changed, Some("config: changed".into()), false);
    assert!(changed[1].fix.is_some());
}

/// The doctor's read of a daemon carries the changed flag and the file the daemon names.
#[tokio::test]
async fn the_daemon_answer_carries_the_changed_config_words() {
    use svolder_ipc::socket::protocol::{Reply, Response, VersionInfo};
    let socket = fake_daemon(Some(Reply::Response {
        id: 1,
        response: Response::Version(VersionInfo {
            version: "9.9.9".into(),
            config: Some("/config/config.toml".into()),
            config_changed: true,
            ..VersionInfo::default()
        }),
    }));
    let info = daemon_answer(&socket).await.expect("a version answer");
    assert_eq!(
        info.config_changed_words().as_deref(),
        Some(
            "config: /config/config.toml changed since the last reload: svolder daemon reload (or SIGHUP)"
        )
    );
    let _ = std::fs::remove_file(&socket);
}

/// The MQTT row: absent while nothing turns the bridge on, the broker's own words for a bridge in
/// trouble, a pass once it is connected, and notes on a file that cannot work.
#[test]
fn the_mqtt_row_grades_the_bridge_in_words() {
    use svolder_ipc::config::MqttConfig;
    use svolder_ipc::{MqttProblem, MqttStatus};
    let on = MqttConfig {
        enabled: true,
        host: Some("ha.lan".into()),
        username: Some("svolder".into()),
        ..MqttConfig::default()
    };
    assert!(mqtt_row(&MqttConfig::default(), false, None).is_none());
    assert!(mqtt_row(&MqttConfig::default(), false, Some(&MqttStatus::Off)).is_none());

    let trouble = |problem, port| MqttStatus::Trouble {
        host: "ha.lan".into(),
        port,
        problem,
        retry_in_secs: Some(4),
    };
    let refused = mqtt_row(&on, false, Some(&trouble(MqttProblem::Refused, 1883))).expect("a row");
    assert_eq!(refused.check, "MQTT client");
    assert_eq!(refused.state, State::Fail);
    assert_eq!(
        refused.reason,
        "ha.lan:1883: the broker refused the login (check username and password)"
    );
    let away = mqtt_row(&on, false, Some(&trouble(MqttProblem::Unreachable, 1883))).expect("a row");
    assert_eq!(
        (away.state, away.reason.as_str()),
        (State::Fail, "ha.lan:1883: not reachable")
    );
    let tls = mqtt_row(&on, false, Some(&trouble(MqttProblem::Tls, 8883))).expect("a row");
    assert_eq!(
        (tls.state, tls.reason.as_str()),
        (
            State::Fail,
            "ha.lan:8883: port 8883 is TLS, which svolder does not speak"
        )
    );

    let up = mqtt_row(
        &on,
        false,
        Some(&MqttStatus::Connected {
            host: "ha.lan".into(),
            port: 1883,
            commands: false,
            commands_off: None,
        }),
    )
    .expect("a row");
    assert_eq!(up.state, State::Pass);
    assert_eq!(up.reason, "connected to ha.lan:1883 (read-only)");
    let connecting = mqtt_row(
        &on,
        false,
        Some(&MqttStatus::Connecting {
            host: "ha.lan".into(),
            port: 1883,
            retry_in_secs: None,
        }),
    )
    .expect("a row");
    assert_eq!(connecting.state, State::Note);

    // A daemon that says off for a section that is on has not read the file.
    let unread = mqtt_row(&on, false, Some(&MqttStatus::Off)).expect("a row");
    assert_eq!(unread.state, State::Warn);
    // Nobody asked the daemon: the file alone is read for what cannot work.
    assert_eq!(
        mqtt_row(&on, false, None).expect("a row").state,
        State::Note
    );
    let lonely = MqttConfig {
        username: None,
        password: Some("fake-secret".into()),
        ..on.clone()
    };
    let row = mqtt_row(&lonely, false, None).expect("a row");
    assert_eq!(row.state, State::Warn);
    assert_eq!(
        row.reason,
        "a password is set and no username, so the password is not sent: svolder mqtt set username NAME"
    );
    assert!(!row.reason.contains("fake-secret"));
    // The shell's own password variable counts as one.
    let env_only = MqttConfig {
        username: None,
        ..on.clone()
    };
    assert_eq!(
        mqtt_row(&env_only, true, None).expect("a row").state,
        State::Warn
    );
    let tls_port = MqttConfig {
        port: 8883,
        ..on.clone()
    };
    let row = mqtt_row(&tls_port, false, None).expect("a row");
    assert_eq!(row.state, State::Warn);
    assert!(row.reason.contains("TLS"), "{}", row.reason);
}

/// The PipeWire config row is the check's summary in its words, from the route a daemon read:
/// a pass when the config lets the sound through, a note otherwise (never a warning), and no row
/// without a route.
#[test]
fn the_config_row_says_what_the_check_found() {
    let route = |name: &str| {
        let path = format!(
            "{}/../../crates/svolder-host/tests/fixtures/pw-dump/{name}",
            env!("CARGO_MANIFEST_DIR")
        );
        let dump = std::fs::read_to_string(path).expect("the fixture");
        svolder_host::route(&dump, None, "").expect("a dump")
    };
    assert_eq!(config_row(None), None);

    let mut changed = route("narrow-sink.json");
    let row = config_row(Some(&changed)).expect("a row");
    assert_eq!((row.check, row.state), ("PipeWire config", State::Note));
    assert!(
        row.reason.starts_with("changes the sound: ")
            && row.reason.ends_with(" (svolder host check)"),
        "{}",
        row.reason
    );

    changed.setup = None;
    let row = config_row(Some(&changed)).expect("a row");
    assert_eq!(row.state, State::Note);
    assert_eq!(row.reason, "not read (svolderd's version differs)");

    // A config that lets it through: the clock settings read and every line passing.
    let mut untouched = route("schiit-sink.json");
    let setup = untouched.setup.as_mut().expect("setup facts");
    setup.clock = Some(svolder_host::ClockFacts {
        rate: Some(48_000),
        allowed_rates: vec![
            44_100, 48_000, 88_200, 96_000, 176_400, 192_000, 352_800, 384_000,
        ],
        force_rate: None,
    });
    let row = config_row(Some(&untouched)).expect("a row");
    assert_eq!(
        (row.state, row.reason.as_str()),
        (State::Pass, "lets it through untouched")
    );

    let none = svolder_host::RouteFacts::default();
    let row = config_row(Some(&none)).expect("a row");
    assert_eq!(row.reason, "not read");
}

/// A daemon that answers the version and shows a route gets the config row, placed with the
/// other daemon rows; one that shows none gets no row.
#[tokio::test]
async fn the_route_is_asked_of_the_daemon_the_doctor_found() {
    use crate::test_support::stub_daemon::stub_daemon;
    let daemon = stub_daemon().await;
    assert_eq!(
        crate::commands::host_check::route_on(&daemon.socket).await,
        None
    );
    let dump = std::fs::read_to_string(format!(
        "{}/../../crates/svolder-host/tests/fixtures/pw-dump/schiit-sink.json",
        env!("CARGO_MANIFEST_DIR")
    ))
    .expect("the fixture");
    let route = svolder_host::route(&dump, None, "").expect("a dump");
    daemon.hosts(svolder_ipc::host::HostView {
        available: true,
        route: Some(route.clone()),
        ..Default::default()
    });
    assert_eq!(
        crate::commands::host_check::route_on(&daemon.socket).await,
        Some(route)
    );
}

/// The grades of two adapters that caught the device in every window: the catch rate has nothing
/// to tell them apart by.
fn caught_everywhere() -> Vec<Grade> {
    ["hci0", "hci2"]
        .iter()
        .map(|name| Grade {
            adapter: (*name).into(),
            seen: 5,
            of: 5,
            note: None,
        })
        .collect()
}

fn better(own: Option<Option<i16>>, rssi: i16) -> svolder_ble::adapters::Better {
    svolder_ble::adapters::Better {
        take: "AA:BB:CC:DD:EE:01".into(),
        name: "hci0".into(),
        rssi: Some(rssi),
        own,
    }
}

/// Where the adapter in use does not hear the device at all and another one does, the row warns,
/// naming that adapter, its address and its reading and where to pick it, and offers no change of
/// `adapter`: doctor only reports on the choice.
#[test]
fn an_adapter_in_use_that_does_not_hear_the_device_is_warned_about_with_no_fix() {
    let pass = grade_row(&caught_everywhere(), Some("hci2"), "BF3");
    assert_eq!(pass.state, State::Pass);

    let row = with_signal(pass, Some(better(None, -62)), Some("hci2"), "BF3");
    assert_eq!(row.state, State::Warn);
    assert!(
        row.reason
            .contains("hci2 does not hear BF3; hci0 (AA:BB:CC:DD:EE:01) hears it at −62 dBm"),
        "{row:?}"
    );
    assert!(
        row.reason.contains("Settings, Bluetooth adapter"),
        "{row:?}"
    );
    assert!(
        row.fix.is_none(),
        "doctor offered to write `adapter`: {row:?}"
    );
}

/// A louder reading on another adapter alone is a line of information: the state and the fix are
/// what they were, however large the margin, so the row never flips on a one-reading difference
/// and `--yes` never writes the config for it.
#[test]
fn a_louder_reading_alone_is_information_never_a_warning() {
    let pass = grade_row(&caught_everywhere(), Some("hci2"), "BF3");
    for louder in [-73, -62, -40] {
        let row = with_signal(
            pass.clone(),
            Some(better(Some(Some(-74)), louder)),
            Some("hci2"),
            "BF3",
        );
        assert_eq!(row.state, State::Pass, "{row:?}");
        assert!(row.fix.is_none(), "{row:?}");
        assert!(row.reason.contains("hears it at"), "{row:?}");
    }
    let same = with_signal(
        pass.clone(),
        Some(better(Some(Some(-62)), -74)),
        Some("hci2"),
        "BF3",
    );
    assert_eq!(same.state, State::Pass);
    assert_eq!(with_signal(pass.clone(), None, Some("hci2"), "BF3"), pass);
}

/// A row that already warns by catch rate keeps its own fix when the signal is added.
#[test]
fn the_signal_leaves_a_warning_rows_own_fix_alone() {
    let warns = grade_row(
        &[
            Grade {
                adapter: "hci0".into(),
                seen: 2,
                of: 5,
                note: None,
            },
            Grade {
                adapter: "hci1".into(),
                seen: 5,
                of: 5,
                note: None,
            },
        ],
        Some("hci0"),
        "BF3",
    );
    let both = with_signal(
        warns.clone(),
        Some(better(Some(Some(-80)), -60)),
        Some("hci0"),
        "BF3",
    );
    assert_eq!(both.fix, warns.fix);
}

/// The certificate a daemon reports, naming `names`, with `notes`.
fn https_certificate(
    source: svolder_ipc::CertificateSource,
    notes: &[&str],
) -> svolder_ipc::CertificateInfo {
    svolder_ipc::CertificateInfo {
        source,
        names: vec!["myhost.local".to_string(), "192.0.2.9".to_string()],
        last_day: "2028-12-27".to_string(),
        fingerprints: svolder_ipc::Fingerprints {
            normal: "AA".to_string(),
            quantum_proof: None,
        },
        notes: notes.iter().map(|note| (*note).to_string()).collect(),
    }
}

fn web_serving(https: Option<svolder_ipc::HttpsStatus>) -> WebStatus {
    WebStatus::Listening {
        listen: "0.0.0.0:8738".parse().unwrap(),
        auth: WebAuth::Token,
        writes: true,
        guest: svolder_ipc::config::WebGuest::None,
        https,
    }
}

/// The https row for each state: serving, failed, not read by the daemon, not asked, waiting for
/// the web UI; and none while https is off and the daemon reports none.
#[test]
fn the_https_row_says_each_state() {
    use svolder_ipc::{CertificateSource, HttpsStatus};

    let lan = Some("192.0.2.9".parse().unwrap());
    let on = WebConfig {
        enabled: true,
        https: true,
        https_listen: "0.0.0.0:8739".parse().unwrap(),
        ..WebConfig::default()
    };
    let listen = on.https_listen;
    let row = |web: &WebConfig, reported: Option<&WebStatus>| https_row(web, reported, lan);
    let serving = web_serving(Some(HttpsStatus::Listening {
        listen,
        certificate: https_certificate(CertificateSource::Svolder, &[]),
    }));

    let up = row(&on, Some(&serving)).expect("a row");
    assert_eq!((up.check, up.state), ("Web UI https", State::Pass));
    assert_eq!(
        up.reason,
        "listening on 0.0.0.0:8739 (svolder's certificate, until 2028-12-27)"
    );

    let failed = web_serving(Some(HttpsStatus::Failed {
        listen,
        error: "Address already in use".to_string(),
    }));
    let down = row(&on, Some(&failed)).expect("a row");
    assert_eq!(down.state, State::Fail);
    assert!(down.reason.contains("Address already in use"), "{down:?}");

    let unread = row(&on, Some(&web_serving(None))).expect("a row");
    assert_eq!(unread.state, State::Warn);
    assert!(unread.reason.contains("daemon restart"), "{unread:?}");

    let unasked = row(&on, None).expect("a row");
    assert_eq!(unasked.state, State::Note);
    assert!(unasked.reason.contains("not asked"), "{unasked:?}");

    let off_there = row(&on, Some(&WebStatus::Off)).expect("a row");
    assert_eq!(off_there.state, State::Warn);
    assert!(off_there.reason.contains("daemon restart"), "{off_there:?}");

    let web_off = WebConfig {
        enabled: false,
        ..on.clone()
    };
    let waits = row(&web_off, Some(&WebStatus::Off)).expect("a row");
    assert!(waits.reason.contains("svolder web on"), "{waits:?}");

    let off = WebConfig {
        https: false,
        ..on.clone()
    };
    assert!(row(&off, None).is_none());
    assert!(row(&off, Some(&web_serving(None))).is_none());
    assert!(row(&off, Some(&WebStatus::Off)).is_none());
}

/// A certificate that ends soon is warned about in the daemon's words; an address of this
/// computer that svolder's certificate does not name is noted, and the person's own names are
/// theirs.
#[test]
fn the_https_row_warns_of_an_end_and_names_a_missing_address() {
    use svolder_ipc::{CertificateSource, HttpsStatus};

    let on = WebConfig {
        enabled: true,
        https: true,
        ..WebConfig::default()
    };
    let row = |listen: &str, source, notes: &[&str], lan: &str| {
        let reported = web_serving(Some(HttpsStatus::Listening {
            listen: listen.parse().unwrap(),
            certificate: https_certificate(source, notes),
        }));
        https_row(&on, Some(&reported), Some(lan.parse().unwrap())).expect("a row")
    };
    let soon = "the certificate ends soon: each browser will ask once more";
    for source in [CertificateSource::Svolder, CertificateSource::Files] {
        let ends = row("0.0.0.0:8739", source, &[soon], "192.0.2.9");
        assert_eq!(ends.state, State::Warn);
        assert!(ends.reason.contains(soon), "{ends:?}");
    }
    for (listen, lan, named) in [
        ("0.0.0.0:8739", "192.0.2.23", Some("192.0.2.23")),
        ("192.0.2.40:8739", "192.0.2.9", Some("192.0.2.40")),
        ("0.0.0.0:8739", "192.0.2.9", None),
        ("127.0.0.1:8739", "192.0.2.23", None),
    ] {
        let got = row(listen, CertificateSource::Svolder, &[], lan);
        match named {
            Some(ip) => {
                assert_eq!(got.state, State::Note, "{listen}");
                let words = format!("{ip} is not in the certificate");
                assert!(got.reason.contains(&words), "{got:?}");
            }
            None => assert_eq!(got.state, State::Pass, "{got:?}"),
        }
    }
    let own = row("0.0.0.0:8739", CertificateSource::Files, &[], "192.0.2.23");
    assert_eq!(own.state, State::Pass, "{own:?}");
}

/// A `[web] url` that is https elsewhere than https's own port may be a proxy's: the row says what
/// it has to send, without the address.
#[test]
fn the_https_row_says_what_a_proxy_has_to_send() {
    use svolder_ipc::{CertificateSource, HttpsStatus};

    let reported = web_serving(Some(HttpsStatus::Listening {
        listen: "127.0.0.1:8739".parse().unwrap(),
        certificate: https_certificate(CertificateSource::Svolder, &[]),
    }));
    for (url, told) in [
        (Some("https://me:secret@svolder.example/"), true),
        (Some("https://pi.lan:8739/"), false),
        (Some("http://pi.lan/"), false),
        (None, false),
    ] {
        let web = WebConfig {
            enabled: true,
            https: true,
            url: url.map(str::to_string),
            ..WebConfig::default()
        };
        let got = https_row(&web, Some(&reported), None).expect("a row");
        assert_eq!(
            got.reason.contains("`X-Forwarded-Proto: https`"),
            told,
            "{url:?}: {got:?}"
        );
        assert_eq!(got.state == State::Note, told, "{url:?}: {got:?}");
        assert!(!got.reason.contains("secret"), "{got:?}");
    }
}

/// With no daemon asked, the web UI's row goes by the file: its words about plain HTTP while
/// https is not on the network, and the one line once it is.
#[test]
fn the_web_row_says_the_plain_page_in_one_line_beside_https() {
    let file = std::path::PathBuf::from("/nonexistent/token");
    let listen = "0.0.0.0:8738".parse().unwrap();
    let network = WebConfig {
        enabled: true,
        listen,
        ..WebConfig::default()
    };
    let said = |web: &WebConfig| web_row(web, true, &file, None).expect("a row").reason;
    assert_eq!(said(&network), PLAIN_HTTP);
    // svolder's own way is named before the proxy
    let ours = PLAIN_HTTP.find("`svolder web https on`").expect("named");
    assert!(
        ours < PLAIN_HTTP.find("proxy").expect("named"),
        "{PLAIN_HTTP}"
    );
    let local = WebConfig {
        https: true,
        ..network.clone()
    };
    assert_eq!(said(&local), PLAIN_HTTP);
    let beside = WebConfig {
        https_listen: "0.0.0.0:8739".parse().unwrap(),
        ..local
    };
    assert_eq!(
        said(&beside),
        "the plain page is on your network too; Reach keeps it on this computer"
    );
}

/// The doctor prints the https row for a file that has https on.
#[tokio::test]
async fn the_doctor_has_an_https_row_for_a_file_with_https_on() {
    let dir = crate::test_support::short_dir("doctor-https");
    let config = dir.as_ref().join("config.toml");
    std::fs::write(&config, "[web]\nenabled = true\nhttps = true\n").expect("written");
    let socket = dir.as_ref().join("sv.sock");
    let g = globals("fake", Some(socket.to_str().expect("a utf-8 path")));
    let rows = outcomes_over(&g, false, false, &config).await;
    assert!(rows.iter().any(|row| row.check == WEB_HTTPS), "{rows:?}");
}

/// The short line about plain http stands only while https is served on the network: not for
/// an https that failed or is on this computer only, whatever the file says.
#[test]
fn the_web_row_keeps_its_warning_while_https_is_not_served_on_the_network() {
    use svolder_ipc::{CertificateSource, HttpsStatus};

    let on = WebConfig {
        enabled: true,
        https: true,
        listen: "0.0.0.0:8738".parse().unwrap(),
        https_listen: "0.0.0.0:8739".parse().unwrap(),
        ..WebConfig::default()
    };
    let served = |listen: &str| {
        Some(HttpsStatus::Listening {
            listen: listen.parse().unwrap(),
            certificate: https_certificate(CertificateSource::Svolder, &[]),
        })
    };
    let failed = Some(HttpsStatus::Failed {
        listen: on.https_listen,
        error: "Address already in use".to_string(),
    });
    let reason = |https| {
        let reported = web_serving(https);
        let row = web_row(&on, true, Path::new("/nowhere"), Some(&reported));
        row.expect("a row").reason
    };
    assert_eq!(reason(served("0.0.0.0:8739")), PLAIN_BESIDE);
    for https in [failed, served("127.0.0.1:8739"), None] {
        assert_eq!(reason(https), PLAIN_HTTP);
    }
    let unasked = web_row(&on, true, Path::new("/nowhere"), None);
    assert_eq!(unasked.expect("a row").reason, PLAIN_BESIDE);
}
