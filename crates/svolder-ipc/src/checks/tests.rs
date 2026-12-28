// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use super::bluetooth::NOPLUGIN;
use super::environment::WIREPLUMBER_DROP_IN;
use super::*;
use crate::checks::processes::RunningDaemon;
use std::path::PathBuf;

/// The socket path every test resolves to.
fn sock() -> &'static Path {
    Path::new("/run/user/1000/svolder.sock")
}

/// A config naming one device, with a profile that is compiled into the binary.
const CONFIG_TEXT: &str = "schema = 1\n\n[[device]]\nname = \"bifrost\"\n\
                               udid = \"0011223344556677\"\nprofile = \"bifrost3\"\n";

/// A snapshot whose every fact a test sets by hand.
struct FakeProbes {
    bluez: BluezFacts,
    systemd: SystemdFacts,
    env: EnvFacts,
    config: Option<Result<String, String>>,
    daemons: Vec<RunningDaemon>,
    rfkill: Vec<RfkillFacts>,
    pipewire: Option<PipewireFacts>,
}

impl Probes for FakeProbes {
    fn bluez(&self) -> BluezFacts {
        self.bluez.clone()
    }
    fn systemd(&self) -> SystemdFacts {
        self.systemd.clone()
    }
    fn env(&self) -> EnvFacts {
        self.env.clone()
    }
    fn config_text(&self) -> Option<Result<String, String>> {
        self.config.clone()
    }
    fn daemons(&self) -> Vec<RunningDaemon> {
        self.daemons.clone()
    }
    fn rfkill(&self) -> Vec<RfkillFacts> {
        self.rfkill.clone()
    }
    fn pipewire(&self) -> Option<PipewireFacts> {
        self.pipewire.clone()
    }
}

/// A svolderd listening on the socket `on` names, `None` for one whose socket cannot be
/// told.
fn daemon_on(pid: u32, on: Option<&str>) -> RunningDaemon {
    RunningDaemon {
        pid,
        socket: on.map(PathBuf::from),
    }
}

/// A host with nothing wrong with it: two extended-advertising adapters, the units
/// installed and enabled on the resolved socket, a bluetoothd without the plugins that
/// fight for the same devices, and one configured device.
fn healthy() -> FakeProbes {
    FakeProbes {
        bluez: BluezFacts {
            reachable: Ok(()),
            adapters: vec![
                AdapterFacts {
                    name: "hci0".into(),
                    address: "DE:C1:BE:1B:EA:75".into(),
                    powered: true,
                    max_adv_len: Some(251),
                },
                AdapterFacts {
                    name: "hci1".into(),
                    address: "CA:B1:E5:0F:DA:C5".into(),
                    powered: true,
                    max_adv_len: Some(251),
                },
            ],
            unreadable: None,
        },
        systemd: SystemdFacts {
            present: true,
            socket_unit: Some(UnitFacts {
                installed: true,
                enabled: true,
                active: true,
                running: true,
            }),
            service_unit: Some(UnitFacts {
                installed: true,
                enabled: true,
                active: false,
                running: false,
            }),
            listen_stream: Some("/run/user/1000/svolder.sock".into()),
            bluetoothd_exec_start: Some(format!(
                "/usr/libexec/bluetooth/bluetoothd --noplugin={NOPLUGIN}"
            )),
            unreadable: None,
        },
        env: EnvFacts {
            runtime_dir: Some("/run/user/1000".into()),
            socket_dir_writable: Some(true),
            container: false,
            nixos: false,
            uid: 1000,
            wireplumber_version: Some("0.5.13".into()),
            wireplumber_midi_disabled: Some(true),
        },
        config: Some(Ok(CONFIG_TEXT.into())),
        daemons: Vec::new(),
        rfkill: Vec::new(),
        pipewire: None,
    }
}

fn blocked(soft: bool, hard: bool) -> Vec<RfkillFacts> {
    ["hci0", "hci1"]
        .iter()
        .map(|name| RfkillFacts {
            name: (*name).into(),
            soft,
            hard,
        })
        .collect()
}

/// The one outcome named `check`, or a panic naming what was produced instead.
fn named(outcomes: Vec<Outcome>, check: &str) -> Outcome {
    outcomes
        .iter()
        .find(|o| o.check == check)
        .unwrap_or_else(|| panic!("no {check} check in {outcomes:?}"))
        .clone()
}

#[test]
fn a_healthy_host_passes_every_core_check() {
    let out = run(&healthy(), Path::new("/run/user/1000/svolder.sock"), false);
    assert!(
        out.iter()
            .all(|o| matches!(o.state, State::Pass | State::Note)),
        "{out:?}"
    );
    assert_eq!(exit_code(&out), 0);
}

#[test]
fn no_bluez_fails_with_the_systemctl_fix_and_no_adapter_fails_too() {
    let mut p = healthy();
    p.bluez.reachable = Err("org.bluez did not answer".into());
    let out = run(&p, sock(), false);
    let svc = out.iter().find(|o| o.check == "Bluetooth service").unwrap();
    assert!(matches!(svc.state, State::Fail));
    assert!(
        svc.fix
            .as_ref()
            .unwrap()
            .command
            .contains("sudo systemctl unmask bluetooth && sudo systemctl enable --now bluetooth")
    );
    assert!(matches!(named(out.clone(), "Adapters").state, State::Fail));
    assert_eq!(exit_code(&out), 2);
}

#[test]
fn missing_units_fail_with_a_fix_doctor_applies_itself_and_no_systemd_is_a_note() {
    let mut p = healthy();
    p.systemd.socket_unit = None;
    p.systemd.service_unit = None;
    let daemon = run(&p, sock(), false)
        .into_iter()
        .find(|o| o.check == "Daemon")
        .unwrap();
    assert!(matches!(daemon.state, State::Fail) && daemon.fix.as_ref().unwrap().applies_itself);
    assert_eq!(daemon.fix.unwrap().command, "svolder daemon install");
    p.systemd.present = false;
    assert!(matches!(
        run(&p, sock(), false)
            .into_iter()
            .find(|o| o.check == "Daemon")
            .unwrap()
            .state,
        State::Note
    ));
}

#[test]
fn the_socket_units_path_must_match_the_resolved_socket() {
    let mut p = healthy();
    p.systemd.listen_stream = Some("/run/user/1000/other.sock".into());
    let daemon = run(&p, sock(), false)
        .into_iter()
        .find(|o| o.check == "Daemon")
        .unwrap();
    assert!(matches!(daemon.state, State::Warn) && daemon.reason.contains("other.sock"));
}

/// Another svolderd is a row of its own, naming where it listens and the one command that
/// stops that one — which nothing ever runs for the reader.
#[test]
fn another_svolderd_warns_with_where_it_listens_and_what_stops_it() {
    let mut p = healthy();
    p.daemons = vec![daemon_on(4711, Some("/tmp/svolder-firstrun/svolder.sock"))];
    let out = run(&p, sock(), false);
    let other = named(out.clone(), OTHER_DAEMONS);
    assert!(matches!(other.state, State::Warn), "{other:?}");
    assert_eq!(
        other.reason,
        "another svolderd (pid 4711) is listening on /tmp/svolder-firstrun/svolder.sock"
    );
    let fix = other.fix.expect("the command that stops that daemon");
    assert_eq!(
        fix.command,
        "svolder --socket /tmp/svolder-firstrun/svolder.sock daemon stop"
    );
    assert!(!fix.applies_itself, "nothing stops a daemon for the reader");
    // The daemon check itself is still about the units, and says nothing about this.
    assert!(matches!(named(out.clone(), DAEMON).state, State::Pass));
    assert_eq!(exit_code(&out), 1, "{out:?}");
}

/// The daemon this session would reach is not another one: neither the one on the resolved
/// socket nor the one on the socket the unit listens on is worth a word, and one whose
/// socket cannot be told has no path to name.
#[test]
fn the_daemon_this_session_reaches_is_not_another_one() {
    let mut p = healthy();
    p.systemd.listen_stream = Some("/run/user/1000/svolder.sock".into());
    p.daemons = vec![
        daemon_on(11, Some("/run/user/1000/svolder.sock")),
        daemon_on(12, None),
    ];
    let out = run(&p, sock(), false);
    assert!(
        out.iter().all(|o| o.check != OTHER_DAEMONS),
        "nothing is said about the daemon this session reaches: {out:?}"
    );
    assert_eq!(exit_code(&out), 0, "{out:?}");
}

/// Every other daemon gets its own row, under the daemon check, each carrying the command
/// that stops that one.
#[test]
fn every_other_svolderd_reads_under_the_daemon_row_with_a_command_of_its_own() {
    let mut p = healthy();
    p.systemd.listen_stream = Some("/run/user/1000/svolder.sock".into());
    p.daemons = vec![
        daemon_on(11, Some("/run/user/1000/svolder.sock")),
        daemon_on(12, Some("/tmp/svolder-1000/svolder.sock")),
        daemon_on(13, Some("/tmp/svolder-firstrun/svolder.sock")),
    ];
    let out = run(&p, sock(), false);
    let names: Vec<&str> = out.iter().map(|o| o.check).collect();
    assert_eq!(
        names,
        [
            BLUETOOTH_SERVICE,
            ADAPTERS,
            RUNTIME,
            DAEMON,
            OTHER_DAEMONS,
            OTHER_DAEMONS,
            CONFIG,
        ]
    );
    let commands: Vec<String> = out
        .iter()
        .filter(|o| o.check == OTHER_DAEMONS)
        .map(|o| o.fix.as_ref().unwrap().command.clone())
        .collect();
    assert_eq!(
        commands,
        [
            "svolder --socket /tmp/svolder-1000/svolder.sock daemon stop",
            "svolder --socket /tmp/svolder-firstrun/svolder.sock daemon stop",
        ]
    );
}

#[test]
fn a_disabled_socket_unit_warns() {
    let mut p = healthy();
    p.systemd.socket_unit = Some(UnitFacts {
        installed: true,
        enabled: false,
        active: false,
        running: false,
    });
    let daemon = named(run(&p, sock(), false), DAEMON);
    assert!(matches!(daemon.state, State::Warn), "{daemon:?}");
    assert!(daemon.reason.contains("not enabled"), "{daemon:?}");
    assert_eq!(daemon.fix.unwrap().command, "svolder daemon install");
}

#[test]
fn dev_checks_need_two_extended_adapters_and_the_plugin_exclusions() {
    let mut p = healthy();
    p.bluez.adapters[0].max_adv_len = Some(31);
    p.systemd.bluetoothd_exec_start = Some("/usr/libexec/bluetooth/bluetoothd".into());
    let out = run(&p, sock(), true);
    assert!(
        out.iter()
            .any(|o| o.check == "Extended advertising" && matches!(o.state, State::Warn))
    );
    let plugins = out
        .iter()
        .find(|o| o.check == "bluetoothd plugins")
        .unwrap();
    assert!(
        matches!(plugins.state, State::Warn)
            && plugins
                .fix
                .as_ref()
                .unwrap()
                .command
                .contains("--noplugin=midi")
    );
    assert!(
        run(&healthy(), sock(), false)
            .iter()
            .all(|o| o.check != "Extended advertising")
    );
}

#[test]
fn the_bluetoothd_fix_clears_and_rewrites_the_discovered_exec_start() {
    let mut p = healthy();
    p.systemd.bluetoothd_exec_start = Some("/nix/store/xyz/bluetoothd --experimental".into());
    let plugins = named(run(&p, sock(), true), BLUETOOTHD_PLUGINS);
    let command = plugins.fix.unwrap().command;
    assert!(command.contains("/etc/systemd/system/bluetooth.service.d/noplugin.conf"));
    assert!(command.contains("ExecStart=\\nExecStart=/nix/store/xyz/bluetoothd --experimental"));
    assert!(command.contains(&format!("--noplugin={NOPLUGIN}")));
    assert!(command.contains("sudo systemctl daemon-reload && sudo systemctl restart bluetooth"));
}

#[test]
fn the_wireplumber_check_follows_the_installed_version() {
    let mut p = healthy();
    assert!(matches!(
        named(run(&p, sock(), true), WIREPLUMBER).state,
        State::Pass
    ));

    p.env.wireplumber_midi_disabled = Some(false);
    let modern = named(run(&p, sock(), true), WIREPLUMBER);
    assert!(matches!(modern.state, State::Warn), "{modern:?}");
    let command = modern.fix.unwrap().command;
    assert!(command.contains(WIREPLUMBER_DROP_IN), "{command}");
    assert!(
        command.contains("monitor.bluez-midi = disabled"),
        "{command}"
    );
    assert!(
        command.contains("systemctl --user restart wireplumber"),
        "{command}"
    );

    p.env.wireplumber_version = Some("0.4.17".into());
    let legacy = named(run(&p, sock(), true), WIREPLUMBER);
    assert!(matches!(legacy.state, State::Warn), "{legacy:?}");
    assert!(legacy.reason.contains("bluetooth.lua.d"), "{legacy:?}");
    assert!(legacy.fix.is_none(), "{legacy:?}");

    p.env.wireplumber_version = None;
    p.env.wireplumber_midi_disabled = None;
    assert!(matches!(
        named(run(&p, sock(), true), WIREPLUMBER).state,
        State::Note
    ));
}

#[test]
fn a_container_reports_what_it_needs() {
    let mut p = healthy();
    p.env.container = true;
    p.systemd.present = false;
    p.bluez.reachable = Err("no such file".into());
    let out = run(&p, sock(), false);
    assert!(
        out.iter()
            .any(|o| o.check == "Container" && o.reason.contains("/run/dbus/system_bus_socket"))
    );
    // An unmounted bus is a mount to add, and nothing is said about the group.
    let mount = named(out, CONTAINER).fix.unwrap().command;
    assert_eq!(
        mount,
        "run the container with \
             -v /run/dbus/system_bus_socket:/run/dbus/system_bus_socket:ro"
    );

    // A bus that answers with no adapter behind it is a group to join, and nothing is said
    // about the mount.
    p.bluez.adapters.clear();
    p.bluez.reachable = Ok(());
    let group = named(run(&p, sock(), false), CONTAINER);
    assert!(matches!(group.state, State::Warn), "{group:?}");
    assert_eq!(
        group.fix.unwrap().command,
        "run the container with --group-add \"$(getent group bluetooth | cut -d: -f3)\""
    );
}

#[test]
fn a_container_with_everything_mounted_passes_and_no_container_is_not_checked() {
    let mut p = healthy();
    p.env.container = true;
    p.systemd.present = false;
    let container = named(run(&p, sock(), false), CONTAINER);
    assert!(matches!(container.state, State::Pass), "{container:?}");
    assert!(container.reason.contains("no systemd"), "{container:?}");
    assert!(
        run(&healthy(), sock(), false)
            .iter()
            .all(|o| o.check != CONTAINER)
    );
}

#[test]
fn an_absent_or_unusable_adapter_warns_and_no_adapter_at_all_fails() {
    let mut p = healthy();
    p.config = Some(Ok(
        CONFIG_TEXT.replace("schema = 1", "schema = 1\nadapter = \"hci9\"")
    ));
    let missing = named(run(&p, sock(), false), ADAPTERS);
    assert!(matches!(missing.state, State::Warn), "{missing:?}");
    assert!(missing.reason.contains("hci9"), "{missing:?}");

    let mut p = healthy();
    p.bluez.adapters[0].powered = false;
    p.bluez.adapters[1].powered = false;
    let off = named(run(&p, sock(), false), ADAPTERS);
    assert!(matches!(off.state, State::Warn), "{off:?}");
    let fix = off.fix.unwrap();
    assert_eq!(fix.command, "bluetoothctl power on");
    assert!(!fix.applies_itself, "nothing switches a radio on unasked");

    let mut p = healthy();
    p.bluez.adapters.clear();
    let none = named(run(&p, sock(), false), ADAPTERS);
    assert!(matches!(none.state, State::Fail), "{none:?}");
    assert_eq!(exit_code(&run(&p, sock(), false)), 2);
}

/// A config that names its adapter by address (in either case) finds it among the adapters the
/// way a name does, and the check names it by the kernel name BlueZ gives it.
#[test]
fn a_config_naming_the_adapter_by_address_finds_it() {
    let mut p = healthy();
    p.config = Some(Ok(
        CONFIG_TEXT.replace("schema = 1", "schema = 1\nadapter = \"ca:b1:e5:0f:da:c5\"")
    ));
    let found = named(run(&p, sock(), false), ADAPTERS);
    assert!(matches!(found.state, State::Pass), "{found:?}");
    assert!(found.reason.starts_with("hci1 is powered on"), "{found:?}");

    p.config = Some(Ok(
        CONFIG_TEXT.replace("schema = 1", "schema = 1\nadapter = \"AA:BB:CC:DD:EE:FF\"")
    ));
    let missing = named(run(&p, sock(), false), ADAPTERS);
    assert!(matches!(missing.state, State::Warn), "{missing:?}");
}

#[test]
fn the_runtime_check_warns_only_when_the_socket_is_the_tmp_fallback() {
    let mut p = healthy();
    p.env.runtime_dir = None;
    // No runtime directory and a socket in the private fallback: the one case to warn on,
    // and the path it names is the one that was resolved.
    let fallback = named(
        run(&p, Path::new("/tmp/svolder-1000/svolder.sock"), false),
        RUNTIME,
    );
    assert!(matches!(fallback.state, State::Warn), "{fallback:?}");
    assert!(
        fallback.reason.contains("/tmp/svolder-1000/svolder.sock"),
        "{fallback:?}"
    );

    // No runtime directory but a socket named elsewhere — the container image, whose
    // SVOLDER_SOCKET is /run/svolder/svolder.sock — is not a problem at all.
    let named_socket = named(
        run(&p, Path::new("/run/svolder/svolder.sock"), false),
        RUNTIME,
    );
    assert!(
        matches!(named_socket.state, State::Pass),
        "{named_socket:?}"
    );
    assert!(
        named_socket.reason.contains("/run/svolder/svolder.sock"),
        "{named_socket:?}"
    );
    assert!(
        !named_socket.reason.contains("/tmp/svolder-1000"),
        "{named_socket:?}"
    );

    let mut p = healthy();
    p.env.socket_dir_writable = Some(false);
    let unwritable = named(run(&p, sock(), false), RUNTIME);
    assert!(matches!(unwritable.state, State::Warn), "{unwritable:?}");
    assert!(
        unwritable.reason.contains("/run/user/1000"),
        "{unwritable:?}"
    );
}

#[test]
fn bluez_that_could_not_be_read_warns_without_a_fix_where_no_answer_fails_with_one() {
    // The same host, told two ways: the bus refused, and the bus was never asked.
    let mut refused = healthy();
    refused.bluez.reachable = Err("org.bluez did not answer".into());
    refused.bluez.adapters.clear();
    let service = named(run(&refused, sock(), false), BLUETOOTH_SERVICE);
    assert!(matches!(service.state, State::Fail), "{service:?}");
    assert!(service.fix.is_some(), "{service:?}");
    assert_eq!(exit_code(&run(&refused, sock(), false)), 2);

    let mut unread = refused;
    unread.bluez.unreadable = Some("timed out after 8 s".into());
    unread.env.container = true;
    let out = run(&unread, sock(), true);
    for check in [BLUETOOTH_SERVICE, ADAPTERS, CONTAINER] {
        let row = named(out.clone(), check);
        assert!(matches!(row.state, State::Warn), "{row:?}");
        assert!(row.fix.is_none(), "{row:?}");
        assert!(row.reason.contains("timed out after 8 s"), "{row:?}");
    }
    let extended = named(out.clone(), EXTENDED_ADVERTISING);
    assert!(matches!(extended.state, State::Note), "{extended:?}");
    assert_eq!(exit_code(&out), 1, "{out:?}");
}

#[test]
fn systemd_that_could_not_be_read_is_a_note_that_says_so() {
    let mut p = healthy();
    p.systemd.unreadable = Some("timed out after 8 s".into());
    p.systemd.present = false;
    let daemon = named(run(&p, sock(), false), DAEMON);
    assert!(matches!(daemon.state, State::Note), "{daemon:?}");
    assert!(daemon.reason.contains("could not be read"), "{daemon:?}");
    assert!(daemon.reason.contains("timed out after 8 s"), "{daemon:?}");
}

#[test]
fn an_unparsable_config_fails_with_one_line_of_the_parsers_message() {
    let mut p = healthy();
    p.config = Some(Ok("schema = 1\nthis is not toml\n".into()));
    let config = named(run(&p, sock(), false), CONFIG);
    assert!(matches!(config.state, State::Fail), "{config:?}");
    // A reason is read, and logged, as one line: the parser's words say where the error is.
    let whole = Config::parse("schema = 1\nthis is not toml\n")
        .unwrap_err()
        .to_string();
    assert!(!config.reason.contains('\n'), "{config:?}");
    assert_eq!(config.reason, whole);
    assert!(config.reason.contains("line 2"), "{config:?}");
    assert!(config.fix.is_none(), "{config:?}");
    assert_eq!(exit_code(&run(&p, sock(), false)), 2);
}

#[test]
fn a_device_naming_a_profile_that_does_not_exist_fails() {
    let mut p = healthy();
    p.config = Some(Ok(CONFIG_TEXT.replace("bifrost3", "no-such-profile")));
    let config = named(run(&p, sock(), false), CONFIG);
    assert!(matches!(config.state, State::Fail), "{config:?}");
    assert!(config.reason.contains("no-such-profile"), "{config:?}");
}

/// A file that configures one unit twice warns, but a device in it naming a missing profile is
/// still a failure: the worst result wins.
#[test]
fn a_duplicate_does_not_hide_a_missing_profile() {
    let mut p = healthy();
    p.config = Some(Ok(format!(
        "{}\n[[device]]\nname = \"amp\"\nudid = \"0011223344556677\"\n",
        CONFIG_TEXT.replace("bifrost3", "no-such-profile")
    )));
    let config = named(run(&p, sock(), false), CONFIG);
    assert!(matches!(config.state, State::Fail), "{config:?}");
    assert!(config.reason.contains("no-such-profile"), "{config:?}");

    p.config = Some(Ok(format!(
        "{CONFIG_TEXT}\n[[device]]\nname = \"amp\"\nudid = \"0011223344556677\"\n"
    )));
    let config = named(run(&p, sock(), false), CONFIG);
    assert!(matches!(config.state, State::Warn), "{config:?}");
    assert!(config.reason.contains("\"amp\" is left out"), "{config:?}");
}

#[test]
fn an_unreadable_config_fails_with_what_the_reader_said() {
    let mut p = healthy();
    p.config = Some(Err("/home/u/.config/svolder/config.toml: denied".into()));
    let config = named(run(&p, sock(), false), CONFIG);
    assert!(matches!(config.state, State::Fail), "{config:?}");
    assert!(config.reason.contains("denied"), "{config:?}");
}

#[test]
fn no_device_warns_with_setup_applying_itself() {
    for text in [Some(Ok("schema = 1\n".to_string())), None] {
        let mut p = healthy();
        p.config = text;
        let config = named(run(&p, sock(), false), CONFIG);
        assert!(matches!(config.state, State::Warn), "{config:?}");
        let fix = config.fix.unwrap();
        assert_eq!(fix.command, "svolder setup");
        assert!(fix.applies_itself);
        assert_eq!(exit_code(&run(&p, sock(), false)), 1);
    }
}

#[test]
fn an_outcome_is_one_json_object_of_check_state_reason_fix_and_applies_itself() {
    let mut p = healthy();
    p.systemd.socket_unit = None;
    p.systemd.service_unit = None;
    let value = serde_json::to_value(run(&p, sock(), false)).unwrap();
    let outcomes = value.as_array().unwrap();

    let daemon = outcomes.iter().find(|o| o["check"] == "Daemon").unwrap();
    let keys: Vec<&str> = daemon
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    assert_eq!(
        keys,
        ["applies_itself", "check", "fix", "reason", "state"],
        "{daemon}"
    );
    assert_eq!(daemon["state"], "fail");
    assert_eq!(daemon["fix"], "svolder daemon install");
    assert_eq!(daemon["applies_itself"], true);

    let service = outcomes
        .iter()
        .find(|o| o["check"] == "Bluetooth service")
        .unwrap();
    assert_eq!(service["state"], "pass");
    assert_eq!(service["fix"], serde_json::Value::Null);
    assert_eq!(service["applies_itself"], false);
}

/// The commands the two fixes a front end may run itself name are the ones this module
/// publishes, so a front end that dispatches on a command dispatches on what was written.
#[test]
fn the_fixes_a_front_end_applies_carry_the_commands_this_module_names() {
    let mut p = healthy();
    p.systemd.socket_unit = None;
    p.systemd.service_unit = None;
    p.config = None;
    let out = run(&p, sock(), false);
    assert_eq!(
        named(out.clone(), DAEMON).fix.unwrap().command,
        DAEMON_INSTALL
    );
    assert_eq!(named(out, CONFIG).fix.unwrap().command, SETUP);
}

#[test]
fn the_checks_come_out_in_the_order_they_are_read() {
    let mut p = healthy();
    p.env.container = true;
    let names: Vec<&str> = run(&p, sock(), true).iter().map(|o| o.check).collect();
    assert_eq!(
        names,
        [
            BLUETOOTH_SERVICE,
            ADAPTERS,
            RUNTIME,
            DAEMON,
            CONFIG,
            CONTAINER,
            EXTENDED_ADVERTISING,
            BLUETOOTHD_PLUGINS,
            WIREPLUMBER,
        ]
    );
}

/// A config that configures one unit twice reads, and the config check warns with the words
/// that name both devices and the cure, instead of failing.
#[test]
fn a_unit_configured_twice_warns_the_config_check() {
    let mut p = healthy();
    p.config = Some(Ok(
        "schema = 1\n\n[[device]]\nname = \"dac\"\nudid = \"0011223344556677\"\n\n\
                        [[device]]\nname = \"amp\"\nudid = \"0011223344556677\"\n"
            .into(),
    ));
    let config = named(run(&p, sock(), false), CONFIG);
    assert_eq!(config.state, State::Warn, "{config:?}");
    assert!(
        config.reason.contains("\"dac\"") && config.reason.contains("svolder remove amp"),
        "{config:?}"
    );
}

#[test]
fn a_soft_blocked_adapter_names_rfkill_not_bluetoothctl() {
    let mut p = healthy();
    p.bluez.adapters[0].powered = false;
    p.bluez.adapters[1].powered = false;
    p.rfkill = blocked(true, false);
    let off = named(run(&p, sock(), false), ADAPTERS);
    assert!(matches!(off.state, State::Warn), "{off:?}");
    assert!(off.reason.contains("rfkill"), "{off:?}");
    let fix = off.fix.unwrap();
    assert_eq!(fix.command, "sudo rfkill unblock bluetooth");
    assert!(!fix.applies_itself, "nothing unblocks a radio unasked");

    // A named adapter that is off and blocked gets the same fix.
    let mut p = healthy();
    p.config = Some(Ok(
        CONFIG_TEXT.replace("schema = 1", "schema = 1\nadapter = \"hci0\"")
    ));
    p.bluez.adapters[0].powered = false;
    p.rfkill = blocked(true, false);
    let named_off = named(run(&p, sock(), false), ADAPTERS);
    assert_eq!(
        named_off.fix.unwrap().command,
        "sudo rfkill unblock bluetooth"
    );

    // No adapter listed stays a failure, whatever rfkill says.
    let mut p = healthy();
    p.bluez.adapters.clear();
    p.rfkill = blocked(true, false);
    let none = named(run(&p, sock(), false), ADAPTERS);
    assert!(matches!(none.state, State::Fail), "{none:?}");
}

#[test]
fn a_hard_blocked_adapter_has_no_command() {
    let mut p = healthy();
    p.bluez.adapters[0].powered = false;
    p.bluez.adapters[1].powered = false;
    p.rfkill = blocked(true, true);
    let off = named(run(&p, sock(), false), ADAPTERS);
    assert!(matches!(off.state, State::Warn), "{off:?}");
    assert!(off.reason.contains("hard-blocked"), "{off:?}");
    assert!(off.reason.contains("switch"), "{off:?}");
    assert!(off.fix.is_none(), "{off:?}");
}

#[test]
fn an_unblocked_radio_keeps_the_power_on_fix_and_a_working_one_is_left_alone() {
    let mut p = healthy();
    p.bluez.adapters[0].powered = false;
    p.bluez.adapters[1].powered = false;
    p.rfkill = blocked(false, false);
    let off = named(run(&p, sock(), false), ADAPTERS);
    assert_eq!(off.fix.unwrap().command, "bluetoothctl power on");

    let mut p = healthy();
    p.rfkill = blocked(true, false);
    let on = named(run(&p, sock(), false), ADAPTERS);
    assert!(matches!(on.state, State::Pass), "{on:?}");
}

#[test]
fn bluez_missing_from_the_bus_names_the_service_fix() {
    // The shapes the probe produces: the D-Bus error's name, then its message.
    for why in [
        "org.freedesktop.DBus.Error.ServiceUnknown: The name org.bluez was not provided by any \
         .service files",
        "org.freedesktop.DBus.Error.NameHasNoOwner: Could not get owner of name 'org.bluez'",
        "org.freedesktop.systemd1.NoSuchUnit: Unit dbus-org.bluez.service not found.",
        "org.freedesktop.systemd1.UnitMasked: Unit bluetooth.service is masked.",
    ] {
        let mut p = healthy();
        p.bluez.reachable = Err(why.into());
        p.bluez.adapters.clear();
        let service = named(run(&p, sock(), false), BLUETOOTH_SERVICE);
        assert!(matches!(service.state, State::Fail), "{service:?}");
        assert!(
            service.reason.contains("not on the system bus"),
            "{service:?}"
        );
        assert!(service.reason.contains("install bluez"), "{service:?}");
        assert_eq!(
            service.fix.unwrap().command,
            "sudo systemctl unmask bluetooth && sudo systemctl enable --now bluetooth",
            "{why}"
        );
    }

    // Message text alone is not a name: it keeps the group advice.
    let mut p = healthy();
    p.bluez.reachable = Err("something was not provided by any .service files".into());
    p.bluez.adapters.clear();
    let text_only = named(run(&p, sock(), false), BLUETOOTH_SERVICE);
    assert!(text_only.fix.unwrap().command.contains("bluetooth group"));

    // A refusal is not an absence: it keeps the group advice.
    let mut p = healthy();
    p.bluez.reachable = Err("org.freedesktop.DBus.Error.AccessDenied: rejected".into());
    p.bluez.adapters.clear();
    let denied = named(run(&p, sock(), false), BLUETOOTH_SERVICE);
    assert!(denied.fix.unwrap().command.contains("bluetooth group"));
}

fn switch(name: &str, soft: bool, hard: bool) -> RfkillFacts {
    RfkillFacts {
        name: name.into(),
        soft,
        hard,
    }
}

/// A laptop's platform switch (`thinkpad_bluetooth`, `dell-bluetooth`) is named for the vendor,
/// not for an adapter, and blocks every adapter.
#[test]
fn a_platform_rfkill_switch_blocks_every_adapter() {
    let mut p = healthy();
    p.bluez.adapters[0].powered = false;
    p.bluez.adapters[1].powered = false;
    p.rfkill = vec![switch("thinkpad_bluetooth", true, false)];
    let soft = named(run(&p, sock(), false), ADAPTERS);
    assert_eq!(soft.fix.unwrap().command, "sudo rfkill unblock bluetooth");
    p.rfkill = vec![switch("dell-bluetooth", false, true)];
    let hard = named(run(&p, sock(), false), ADAPTERS);
    assert!(hard.fix.is_none(), "{hard:?}");
    // An unblocked platform switch changes nothing.
    p.rfkill = vec![switch("asus-bluetooth", false, false)];
    let off = named(run(&p, sock(), false), ADAPTERS);
    assert_eq!(off.fix.unwrap().command, "bluetoothctl power on");
}

#[test]
fn rfkill_is_judged_per_adapter() {
    // The onboard radio (hci0) is blocked on purpose; the dongle (hci1) is wanted and just off.
    let mut p = healthy();
    p.config = Some(Ok(
        CONFIG_TEXT.replace("schema = 1", "schema = 1\nadapter = \"hci1\"")
    ));
    p.bluez.adapters[0].powered = false;
    p.bluez.adapters[1].powered = false;
    p.rfkill = vec![switch("hci0", true, false), switch("hci1", false, false)];
    let off = named(run(&p, sock(), false), ADAPTERS);
    assert_eq!(off.fix.unwrap().command, "bluetoothctl power on");

    // A hard block on hci0 does not take hci1's fix away.
    p.rfkill = vec![switch("hci0", true, true), switch("hci1", false, false)];
    let off = named(run(&p, sock(), false), ADAPTERS);
    assert_eq!(off.fix.unwrap().command, "bluetoothctl power on");

    // The wanted adapter's own soft block gets the unblock; its own hard block no command.
    p.rfkill = vec![switch("hci0", false, false), switch("hci1", true, false)];
    let soft = named(run(&p, sock(), false), ADAPTERS);
    assert!(soft.reason.contains("hci1"), "{soft:?}");
    assert_eq!(soft.fix.unwrap().command, "sudo rfkill unblock bluetooth");
    p.rfkill = vec![switch("hci0", false, false), switch("hci1", false, true)];
    let hard = named(run(&p, sock(), false), ADAPTERS);
    assert!(hard.fix.is_none(), "{hard:?}");

    // No adapter named: any off adapter that is not blocked can be powered on.
    p.config = Some(Ok(CONFIG_TEXT.into()));
    p.rfkill = vec![switch("hci0", true, true), switch("hci1", false, false)];
    let any = named(run(&p, sock(), false), ADAPTERS);
    assert_eq!(any.fix.unwrap().command, "bluetoothctl power on");
    // All blocked: soft ones get the unblock, all hard ones none.
    p.rfkill = vec![switch("hci0", true, true), switch("hci1", true, false)];
    let some = named(run(&p, sock(), false), ADAPTERS);
    assert_eq!(some.fix.unwrap().command, "sudo rfkill unblock bluetooth");
    p.rfkill = vec![switch("hci0", true, true), switch("hci1", false, true)];
    let all = named(run(&p, sock(), false), ADAPTERS);
    assert!(all.fix.is_none(), "{all:?}");
}

/// Where svolder was told this computer only, no device, no BlueZ and no adapter are facts to
/// note and not faults; without the key, or with a device, each is the fault it was.
#[test]
fn computer_only_notes_no_device_and_no_bluetooth() {
    let no_bluez = |p: &mut FakeProbes| {
        p.bluez.reachable = Err("org.freedesktop.DBus.Error.ServiceUnknown: none".into());
        p.bluez.adapters.clear();
    };
    let no_adapter = |p: &mut FakeProbes| p.bluez.adapters.clear();
    let probes = |config: &str, break_it: &dyn Fn(&mut FakeProbes)| {
        let mut p = healthy();
        p.config = Some(Ok(config.to_string()));
        break_it(&mut p);
        p
    };
    let alone = "computer_only = true\n";
    let with_device = format!("computer_only = true\n{CONFIG_TEXT}").replace("schema = 1\n\n", "");

    for (break_it, checks) in [
        (
            &no_bluez as &dyn Fn(&mut FakeProbes),
            vec![CONFIG, BLUETOOTH_SERVICE, ADAPTERS],
        ),
        (&no_adapter, vec![CONFIG, ADAPTERS]),
    ] {
        let out = run(&probes(alone, break_it), sock(), false);
        for check in &checks {
            let outcome = named(out.clone(), check);
            assert_eq!(outcome.state, State::Note, "{check}: {outcome:?}");
            assert_eq!(outcome.fix, None, "{check}");
        }
        assert_eq!(exit_code(&out), 0, "{out:?}");

        let out = run(&probes(&with_device, break_it), sock(), false);
        let plain = with_device.replace("computer_only = true\n", "");
        let today = run(&probes(&plain, break_it), sock(), false);
        assert_eq!(out, today, "a device wins over the key");
    }

    // No device and no key: nobody said there is none to have, so each is a fault with its fix.
    for config in ["", "computer_only = false\n"] {
        let said = |break_it: &dyn Fn(&mut FakeProbes), check: &str| {
            let outcome = named(run(&probes(config, break_it), sock(), false), check);
            (outcome.state, outcome.fix.map(|fix| fix.command))
        };
        for break_it in [&no_bluez as &dyn Fn(&mut FakeProbes), &no_adapter] {
            assert_eq!(said(break_it, ADAPTERS), (State::Fail, None), "{config:?}");
            assert_eq!(
                said(break_it, CONFIG),
                (State::Warn, Some(SETUP.to_string())),
                "{config:?}"
            );
        }
        let start = "sudo systemctl unmask bluetooth && sudo systemctl enable --now bluetooth";
        assert_eq!(
            said(&no_bluez, BLUETOOTH_SERVICE),
            (State::Fail, Some(start.to_string())),
            "{config:?}"
        );
    }

    let mut p = probes(alone, &no_bluez);
    p.env.container = true;
    let container = named(run(&p, sock(), false), CONTAINER);
    assert_eq!((container.state, container.fix), (State::Note, None));
}

/// Where svolder was told this computer only, an adapter that is off, blocked or not the one the
/// file names is a fact to note too; without the key each keeps its warning.
#[test]
fn computer_only_notes_an_adapter_that_cannot_be_used() {
    let off = |p: &mut FakeProbes| {
        for adapter in &mut p.bluez.adapters {
            adapter.powered = false;
        }
    };
    type Break<'a> = &'a dyn Fn(&mut FakeProbes);
    let cases: [(&str, &str, Break, Option<&str>); 5] = [
        ("off", "", &off, Some("bluetoothctl power on")),
        (
            "soft-blocked",
            "",
            &|p| {
                off(p);
                p.rfkill = blocked(true, false);
            },
            Some("sudo rfkill unblock bluetooth"),
        ),
        (
            "hard-blocked",
            "",
            &|p| {
                off(p);
                p.rfkill = blocked(false, true);
            },
            None,
        ),
        (
            "named and off",
            "adapter = \"hci1\"\n",
            &off,
            Some("bluetoothctl power on"),
        ),
        (
            "named and missing",
            "adapter = \"hci7\"\n",
            &|_| {},
            Some(
                "set adapter = \"DE:C1:BE:1B:EA:75\" in config.toml, or clear the key to use the \
                 first adapter",
            ),
        ),
    ];
    for (case, adapter, break_it, fix) in cases {
        let with = |key: &str| {
            let mut p = healthy();
            p.config = Some(Ok(format!("{key}{adapter}")));
            break_it(&mut p);
            run(&p, sock(), false)
        };
        let warned = named(with(""), ADAPTERS);
        assert_eq!(warned.state, State::Warn, "{case}");
        assert_eq!(
            warned.fix.as_ref().map(|fix| fix.command.as_str()),
            fix,
            "{case}"
        );
        let out = with("computer_only = true\n");
        let noted = named(out.clone(), ADAPTERS);
        assert_eq!((noted.state, &noted.fix), (State::Note, &None), "{case}");
        assert_eq!(
            noted.reason, warned.reason,
            "{case}: what was found is said"
        );
        assert_eq!(exit_code(&out), 0, "{case}: {out:?}");
    }
}

/// A Bluetooth fault that was not found out stays a warning, and a config file that does not
/// load stays a failure.
#[test]
fn computer_only_hides_no_other_fault() {
    let mut p = healthy();
    p.config = Some(Ok("computer_only = true\n".into()));
    p.bluez.unreadable = Some("timed out".into());
    let out = run(&p, sock(), false);
    assert_eq!(named(out.clone(), BLUETOOTH_SERVICE).state, State::Warn);
    assert_eq!(named(out, ADAPTERS).state, State::Warn);

    let mut p = healthy();
    p.config = Some(Ok("computer_only = true\nadapter = [oops\n".into()));
    assert_eq!(named(run(&p, sock(), false), CONFIG).state, State::Fail);
}

/// Where svolder was told this computer only, there is nothing to use without PipeWire: a tool that
/// is missing is named with the packages it comes in, and a PipeWire that does not answer or host
/// audio held off is told. With a device, the sound is not what svolder is there for, so nothing
/// is said.
#[test]
fn computer_only_says_whether_pipewire_can_be_reached() {
    let said = |config: &str, facts: PipewireFacts| {
        let mut p = healthy();
        p.config = Some(Ok(config.into()));
        p.pipewire = Some(facts);
        run(&p, sock(), false)
            .into_iter()
            .find(|outcome| outcome.check == PIPEWIRE)
    };
    let alone = |facts| said("computer_only = true\n", facts).expect("a PipeWire check");

    let missing = alone(PipewireFacts::Missing(vec![
        "wpctl".into(),
        "pw-cli".into(),
    ]));
    assert_eq!((missing.state, missing.fix), (State::Fail, None));
    for word in [
        "no wpctl and no pw-cli",
        "pipewire-bin",
        "pipewire-utils",
        "wireplumber",
    ] {
        assert!(missing.reason.contains(word), "{word}: {}", missing.reason);
    }
    let silent = alone(PipewireFacts::Silent);
    assert_eq!(silent.state, State::Fail);
    assert!(
        silent.reason.contains("does not answer"),
        "{}",
        silent.reason
    );
    let off = alone(PipewireFacts::Off);
    assert_eq!(off.state, State::Warn);
    assert!(off.reason.contains("SVOLDER_HOST=off"), "{}", off.reason);
    assert_eq!(alone(PipewireFacts::Answers).state, State::Pass);

    let disabled = "computer_only = true\n[host]\nenabled = false\n";
    let disabled = said(disabled, PipewireFacts::Answers).expect("a PipeWire check");
    assert_eq!(disabled.state, State::Warn);
    assert!(disabled.reason.contains("[host]"), "{}", disabled.reason);

    for config in [CONFIG_TEXT, ""] {
        assert_eq!(said(config, PipewireFacts::Silent), None, "{config:?}");
    }
}
