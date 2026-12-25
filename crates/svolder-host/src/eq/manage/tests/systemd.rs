// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The systemd manager: the unit, its files, and `systemctl` that is slow or refuses.

use std::sync::Arc;

use super::*;
use crate::eq::control::{EqControl, Keep};
use crate::fake::FakeParams;

#[tokio::test]
async fn systemd_apply_writes_the_conf_and_the_unit_then_reloads_enables_and_restarts() {
    let f = Fixture::new();
    let state = f
        .host(Manager::Systemd)
        .apply(request("HD 650"))
        .await
        .expect("applies");
    assert_eq!(
        f.systemctl_writes(),
        [
            "--user daemon-reload",
            "--user enable svolder-host-eq.service",
            "--user restart svolder-host-eq.service",
        ]
    );
    assert_eq!(
        f.written(),
        [
            "config/svolder/host-eq.conf",
            "state/svolder/host-eq.toml",
            "units/svolder-host-eq.service"
        ]
    );
    let conf = std::fs::read_to_string(f.dir.join("config/svolder/host-eq.conf")).unwrap();
    assert!(
        conf.contains("filter.smart.target = { node.name = \"dac\" }"),
        "{conf}"
    );
    assert!(
        conf.contains("name = lpre label = linear control = { Mult = 0.5956"),
        "{conf}"
    );
    let unit = std::fs::read_to_string(f.dir.join("units/svolder-host-eq.service")).unwrap();
    assert!(
        unit.contains(&format!(
            "ExecStart={} -c {}\n",
            f.dir.join("pipewire").display(),
            f.dir.join("config/svolder/host-eq.conf").display()
        )),
        "{unit}"
    );
    assert_eq!(state.route, Route::Smart);
    assert_eq!(state.manager, Manager::Systemd);
    assert_eq!(state.target, "dac");
    assert_eq!(state.previous_default, None);
    assert_eq!(
        HostEqState::load(&f.dir.join("state/svolder/host-eq.toml")),
        Ok(Some(state))
    );
    // The smart route leaves the default output alone.
    assert_eq!(f.default_id(), "42");
    assert!(
        !f.log("wpctl.log")
            .iter()
            .any(|line| line.starts_with("set-default"))
    );
}

#[tokio::test]
async fn systemd_remove_disables_the_unit_and_deletes_what_apply_wrote() {
    let f = Fixture::new();
    let host = f.host(Manager::Systemd);
    host.apply(request("HD 650")).await.unwrap();
    host.remove().await.expect("removes");
    let writes = f.systemctl_writes();
    assert_eq!(
        writes[3..],
        [
            "--user stop svolder-host-eq.service",
            "--user disable svolder-host-eq.service",
            "--user daemon-reload"
        ]
    );
    // Only the state stays, off, with the correction it had.
    assert_eq!(f.written(), ["state/svolder/host-eq.toml"]);
    let state = host.state().expect("the state stays");
    assert!(!state.on);
    assert_eq!(state.name, "HD 650");
    assert_eq!(state.preamp_db, -4.5);
    assert_eq!(state.filters.len(), 1);
}

#[tokio::test]
async fn a_failed_restart_is_said_and_leaves_nothing_behind() {
    let f = Fixture::new();
    std::fs::write(f.dir.join("restart-fails"), "").unwrap();
    let failure = f
        .host(Manager::Systemd)
        .apply(request("HD 650"))
        .await
        .unwrap_err();
    assert!(failure.what.contains("unit is masked"), "{}", failure.what);
    assert_eq!(f.written(), Vec::<String>::new());
}

/// A controller over the fixture's own host that keeps its state file, as the daemon's does,
/// with its EQ on and the unit's main process there to be waited on.
async fn eq_on(f: &Fixture, host: Host) -> (EqControl, std::process::Child) {
    let main = Command::new("sleep")
        .arg("30")
        .stdin(Stdio::null())
        .spawn()
        .unwrap();
    std::fs::write(f.dir.join("mainpid"), main.id().to_string()).unwrap();
    let keep = Keep::File(f.dir.join("state/svolder/host-eq.toml"));
    let mut control = EqControl::new(Arc::new(host), Box::new(FakeParams::new()), keep);
    control.set_on(true).await.unwrap();
    daemon_ticks(&mut control, 5).await;
    assert!(control.view().on && control.view().live);
    (control, main)
}

/// `count` ticks as the daemon makes them: the state file is read again on every twentieth.
async fn daemon_ticks(control: &mut EqControl, count: u64) {
    for tick in 1..=count {
        control.tick().await;
        if tick % 20 == 0 {
            control.reload_if_changed();
        }
    }
}

/// The unit's process ends and systemd says the unit is stopped; ticks until the controller has
/// answered it.
async fn unit_dies(f: &Fixture, control: &mut EqControl, main: &mut std::process::Child) {
    std::fs::write(f.dir.join("unit-stopped"), "").unwrap();
    main.kill().unwrap();
    let _ = main.wait();
    let tries = restarts(f);
    for _ in 0..200 {
        control.tick().await;
        if restarts(f) > tries {
            return;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    panic!("the death was not answered: {:?}", control.view().note);
}

/// How many times the unit was asked to restart.
fn restarts(f: &Fixture) -> usize {
    f.systemctl_writes()
        .iter()
        .filter(|line| line.contains(" restart "))
        .count()
}

#[tokio::test]
async fn a_restart_that_fails_after_it_began_is_tried_again_and_the_eq_stays_on() {
    let f = Fixture::new();
    let (mut control, mut main) = eq_on(&f, f.host(Manager::Systemd)).await;
    std::fs::write(f.dir.join("restart-fails"), "").unwrap();
    unit_dies(&f, &mut control, &mut main).await;
    let note = control.view().note.unwrap_or_default();
    assert!(note.contains("trying again in 1 s"), "{note}");
    // Half a second on the EQ is on still, and so says the state a start would read.
    daemon_ticks(&mut control, 10).await;
    control.reload_if_changed();
    let view = control.view();
    assert!(view.on && !view.live, "{:?}", view.note);
    let state = HostEqState::load(&f.dir.join("state/svolder/host-eq.toml"));
    assert!(state.unwrap().unwrap().on);
    // systemd takes the restart again.
    std::fs::remove_file(f.dir.join("restart-fails")).unwrap();
    std::fs::remove_file(f.dir.join("unit-stopped")).unwrap();
    let tries = restarts(&f);
    daemon_ticks(&mut control, 40).await;
    let view = control.view();
    assert!(view.on && view.live, "{:?}", view.note);
    assert_eq!(restarts(&f), tries + 1);
    assert!(f.dir.join("units/svolder-host-eq.service").exists());
}

/// A `systemctl` whose `restart` is refused after another svolder turned the EQ off meanwhile.
const OFF_MEANWHILE: &str = r#"#!/bin/sh
D=$(dirname "$0")
[ "$2" = restart ] && sed -i 's/^on = true$/on = false/; s/^name = .*/name = "Theirs"/' "$D/state/svolder/host-eq.toml"
exec "$D/systemctl" "$@"
"#;

#[tokio::test]
async fn an_eq_another_svolder_turned_off_during_a_failed_restart_stays_off() {
    let f = Fixture::new();
    let wrapper = f.dir.join("systemctl-off-meanwhile");
    script::install_script(
        &wrapper,
        "#!/bin/sh\nexec \"$(dirname \"$0\")/systemctl\" \"$@\"\n",
    );
    let mut host = f.host(Manager::Systemd);
    host.ctl = UserSystemd::with_program(&wrapper);
    let (mut control, mut main) = eq_on(&f, host).await;
    script::install_script(&wrapper, OFF_MEANWHILE);
    std::fs::write(f.dir.join("restart-fails"), "").unwrap();
    unit_dies(&f, &mut control, &mut main).await;
    std::fs::remove_file(f.dir.join("restart-fails")).unwrap();
    std::fs::remove_file(f.dir.join("unit-stopped")).unwrap();
    let tries = restarts(&f);
    daemon_ticks(&mut control, 60).await;
    let view = control.view();
    assert!(!view.on, "{:?}", view.note);
    assert_eq!(view.note, None, "nothing is tried again");
    assert_eq!(restarts(&f), tries);
    let state = HostEqState::load(&f.dir.join("state/svolder/host-eq.toml"));
    let state = state.unwrap().unwrap();
    assert!(!state.on);
    assert_eq!(state.name, "Theirs", "what it wrote is not replaced");
}

#[tokio::test]
async fn a_unit_that_is_not_active_after_the_restart_is_a_failure() {
    let f = Fixture::new();
    std::fs::write(f.dir.join("unit-stopped"), "").unwrap();
    let failure = f
        .host(Manager::Systemd)
        .apply(request("HD 650"))
        .await
        .unwrap_err();
    assert!(failure.what.contains("did not start"), "{}", failure.what);
    assert!(
        failure.next.contains("systemctl --user status"),
        "{}",
        failure.next
    );
    assert_eq!(f.written(), Vec::<String>::new());
}

#[tokio::test]
async fn remove_tolerates_what_systemctl_says_is_not_there_and_deletes_the_link() {
    let f = Fixture::new();
    let host = f.host(Manager::Systemd);
    host.apply(request("A")).await.unwrap();
    // The unit file was deleted by hand while systemd still has it loaded, and what it is
    // asked to stop and disable is not there.
    std::fs::remove_file(f.dir.join("units/svolder-host-eq.service")).unwrap();
    std::fs::write(f.dir.join("loaded-anyway"), "").unwrap();
    std::fs::write(f.dir.join("stop-notloaded"), "").unwrap();
    std::fs::write(f.dir.join("disable-missing"), "").unwrap();
    let wants = f.dir.join("units/pipewire.service.wants");
    std::fs::create_dir_all(&wants).unwrap();
    std::os::unix::fs::symlink(
        f.dir.join("units/gone.service"),
        wants.join("svolder-host-eq.service"),
    )
    .unwrap();
    host.remove().await.expect("removes");
    assert!(
        wants
            .join("svolder-host-eq.service")
            .symlink_metadata()
            .is_err(),
        "the dangling link is gone"
    );
    let writes = f.systemctl_writes();
    assert_eq!(
        writes[3..],
        [
            "--user stop svolder-host-eq.service",
            "--user disable svolder-host-eq.service",
            "--user daemon-reload"
        ]
    );
    assert_eq!(f.written(), ["state/svolder/host-eq.toml"]);
}

#[tokio::test]
async fn remove_does_not_delete_files_when_systemctl_refuses_for_another_reason() {
    let f = Fixture::new();
    let host = f.host(Manager::Systemd);
    host.apply(request("A")).await.unwrap();
    std::fs::write(f.dir.join("disable-fails"), "").unwrap();
    let failure = host.remove().await.unwrap_err();
    assert!(failure.what.contains("access denied"), "{}", failure.what);
    assert!(f.dir.join("units/svolder-host-eq.service").exists());
    assert!(host.state().unwrap().on);
}

#[tokio::test]
async fn a_systemd_apply_leaves_the_active_units_own_chain_to_systemctl() {
    let f = Fixture::new();
    let process = f.host(Manager::Process);
    // A chain that runs as the unit's (same command line) while the unit is active.
    process.apply(request("First")).await.unwrap();
    let (pid, argv) = pid_of(&f);
    std::fs::write(f.dir.join("units/svolder-host-eq.service"), "[Unit]\n").unwrap();
    f.host(Manager::Systemd)
        .apply(request("Second"))
        .await
        .unwrap();
    assert!(
        argv.runs(pid),
        "the unit's chain was not signalled by svolder"
    );
    // With no unit active, a process-manager chain is stopped before the unit starts.
    let g = Fixture::new();
    g.host(Manager::Process)
        .apply(request("First"))
        .await
        .unwrap();
    let (pid, argv) = pid_of(&g);
    g.host(Manager::Systemd)
        .apply(request("Second"))
        .await
        .unwrap();
    assert!(until(|| !argv.runs(pid)).await, "the leftover was stopped");
}

/// A `systemctl` that takes a second to answer anything.
pub(super) const SLOW_SYSTEMCTL: &str = "#!/bin/sh\nsleep 1\necho ActiveState=active\nexit 0\n";

/// A slow `systemctl` does not hold the runtime: a 20 ms interval on the same single thread
/// keeps ticking while a unit starts.
#[tokio::test(flavor = "current_thread")]
async fn a_slow_systemctl_does_not_stall_the_runtime() {
    let f = Fixture::new();
    let slow = f.dir.join("slow-systemctl");
    script::install_script(&slow, SLOW_SYSTEMCTL);
    let mut host = f.host(Manager::Systemd);
    host.ctl = UserSystemd::with_program(&slow);
    let staged = stage(&host.unit_path(), "[Unit]\n").unwrap();

    let ticks = std::sync::Arc::new(AtomicU32::new(0));
    let counter = ticks.clone();
    let ticker = tokio::spawn(async move {
        let mut every = tokio::time::interval(Duration::from_millis(20));
        every.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            every.tick().await;
            counter.fetch_add(1, Ordering::Relaxed);
        }
    });
    host.start_unit(staged).await.unwrap();
    ticker.abort();
    let seen = ticks.load(Ordering::Relaxed);
    assert!(
        seen >= 10,
        "the runtime ticked {seen} times in four slow calls"
    );
}
