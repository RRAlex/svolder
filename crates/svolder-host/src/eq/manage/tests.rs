// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The computer EQ's managers, against fake `systemctl`, `pipewire` and `wpctl` programs in a
//! scratch directory. The fakes log their arguments there, so a test reads what was asked of
//! them, and nothing here reaches the real session.

use std::os::unix::fs::PermissionsExt;
use std::sync::atomic::{AtomicU32, Ordering};

use std::process::{Command, Stdio};

use svolder_profiles::tone::apo::{self, FilterKind, SourceFilter};
use svolder_profiles::tone::response;

use super::*;
use crate::eq::headroom::{
    check_playable, config_stage_cost_db, fresh_stage_cost_db, lowered_note, played_peak,
    played_preamp, safe_preamp,
};

#[path = "../../../tests/common/script.rs"]
mod script;

/// A scratch directory removed when the test that made it ends.
struct TempDir(PathBuf);

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

impl std::ops::Deref for TempDir {
    type Target = Path;

    fn deref(&self) -> &Path {
        &self.0
    }
}

/// The programs directory, for the exit handler that removes it.
static MASTERS_AT_EXIT: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();

extern "C" fn remove_masters() {
    if let Some(dir) = MASTERS_AT_EXIT.get() {
        let _ = std::fs::remove_dir_all(dir);
    }
}

/// The one directory the fake programs are written into, once for the whole test process: a
/// script written while another test thread forks can be busy when it is first run, so every
/// script is written before any fixture runs one, and the fixtures only link to them.
fn masters() -> &'static Path {
    static DIR: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();
    DIR.get_or_init(|| {
        sweep_finished_runs();
        let dir = std::env::temp_dir().join(format!("svhe-programs-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("create the programs directory");
        // The directory belongs to the process, so it goes when the process exits.
        let _ = MASTERS_AT_EXIT.set(dir.clone());
        // SAFETY: `atexit` takes an `extern "C"` function that touches only a static and never
        // unwinds, and it is registered once, inside the `OnceLock` that makes the directory.
        unsafe {
            libc::atexit(remove_masters);
        }
        for (name, body) in [
            ("systemctl", SYSTEMCTL),
            ("pipewire", PIPEWIRE),
            ("wpctl", WPCTL),
            ("wireplumber", WIREPLUMBER),
            ("pw-dump", PW_DUMP.get_or_init(pw_dump_script).as_str()),
        ] {
            let path = dir.join(name);
            script::install_script(&path, &format!("#!/bin/sh\nD=$(dirname \"$0\")\n{body}"));
        }
        dir
    })
}

/// Stop the fakes of earlier runs that are over and take their directories away: a run that was
/// killed or aborted never dropped its fixtures, so their fakes still run from them. A directory
/// something was still running from is kept for the next sweep, so a fake that outlives its
/// signal can still be found by it.
fn sweep_finished_runs() {
    sweep_finished_runs_in(&std::env::temp_dir());
}

/// [`sweep_finished_runs`] over the scratch directories of `root`.
fn sweep_finished_runs_in(root: &Path) {
    for entry in std::fs::read_dir(root).into_iter().flatten().flatten() {
        let Some(run) = entry.file_name().to_str().and_then(run_of) else {
            continue;
        };
        if Path::new(&format!("/proc/{run}")).exists() {
            continue;
        }
        let fakes = running_from(&entry.path());
        for fake in &fakes {
            signal(*fake, libc::SIGKILL);
        }
        if fakes.is_empty() {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

/// The test run a scratch directory of these tests belongs to, from its name: `svhe-<pid>-<n>`
/// for a fixture, `svhe-programs-<pid>` and `svhe-desktop-<pid>` for the run's own.
fn run_of(name: &str) -> Option<u32> {
    let pid = match name.strip_prefix("svhe-")?.split_once('-')? {
        ("programs" | "desktop", pid) => pid,
        (pid, _) => pid,
    };
    pid.parse().ok()
}

/// Send `signal` to `pid`: how the tests end the fakes they find by their scratch directory or
/// by a pid file.
fn signal(pid: u32, signal: libc::c_int) {
    // SAFETY: `kill` takes a pid and a signal number and touches no memory of this process.
    unsafe {
        libc::kill(pid as libc::pid_t, signal);
    }
}

/// The pids of this user's processes, other than this one, with an argument inside `dir`: a
/// fake run from a fixture carries its path there, as the script its shell runs.
fn running_from(dir: &Path) -> Vec<u32> {
    use std::os::unix::ffi::OsStrExt;
    use std::os::unix::fs::MetadataExt;
    // SAFETY: `geteuid` has no preconditions and cannot fail.
    let uid = unsafe { libc::geteuid() };
    let own = std::process::id();
    let mut inside = dir.as_os_str().as_bytes().to_vec();
    inside.push(b'/');
    std::fs::read_dir("/proc")
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let pid: u32 = entry.file_name().to_str()?.parse().ok()?;
            if pid == own || entry.metadata().ok()?.uid() != uid {
                return None;
            }
            let cmdline = std::fs::read(format!("/proc/{pid}/cmdline")).ok()?;
            cmdline
                .split(|byte| *byte == 0)
                .any(|arg| arg.starts_with(&inside))
                .then_some(pid)
        })
        .collect()
}

/// A scratch directory with the fake programs and the files the managers write, removed when
/// the test is done. Its path stays short: a unix socket path may not pass 108 bytes.
struct Fixture {
    dir: PathBuf,
}

impl Fixture {
    fn new() -> Fixture {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let dir = std::env::temp_dir().join(format!(
            "svhe-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = std::fs::remove_dir_all(&dir);
        for sub in ["units", "run", "state", "config"] {
            std::fs::create_dir_all(dir.join(sub)).expect("create a scratch directory");
        }
        let fixture = Fixture { dir };
        fixture.script("systemctl", SYSTEMCTL);
        fixture.script("pipewire", PIPEWIRE);
        fixture.script("wpctl", WPCTL);
        fixture.script("wireplumber", WIREPLUMBER);
        fixture.script("pw-dump", "");
        std::fs::write(fixture.dir.join("wpver"), "0.5.13").unwrap();
        std::fs::write(fixture.dir.join("default"), "42").unwrap();
        fixture
    }

    /// Link the fake program `name` into the scratch directory. The fake finds the directory
    /// it logs into from the path it was run by.
    fn script(&self, name: &str, body: &str) {
        let master = masters().join(name);
        let _ = body;
        std::os::unix::fs::symlink(master, self.dir.join(name)).unwrap();
    }

    /// The host these tests run on, with `manager` forced. One whose `pipewire` is to die at its
    /// start waits longer for that, however late a busy machine runs it.
    fn host(&self, manager: Manager) -> Host {
        let dies = ["pipewire-dies", "pipewire-dies-with-tube"];
        let start_watch = match dies.iter().any(|name| self.dir.join(name).exists()) {
            true => Duration::from_secs(2),
            false => START_WATCH,
        };
        Host {
            start_watch,
            shown: command_line,
            off: false,
            container: false,
            wpctl: self.dir.join("wpctl").into(),
            wireplumber: self.dir.join("wireplumber").into(),
            pipewire: Some(self.dir.join("pipewire")),
            ctl: UserSystemd::with_program(self.dir.join("systemctl")),
            forced: Some(manager),
            bad_manager: None,
            conf: self.dir.join("config/svolder/host-eq.conf"),
            state: self.dir.join("state/svolder/host-eq.toml"),
            unit_dir: self.dir.join("units"),
            autostart_dir: self.dir.join("config/autostart"),
            pid_file: Some(self.dir.join("run/svolder-host-eq.pid")),
            plugins: self.dir.join("state/svolder/plugins"),
            dump: Some(PwDump::new(self.dir.join("pw-dump"))),
            tube_note: Mutex::new(None),
            kept_without_tube: std::sync::atomic::AtomicBool::new(false),
            apply_ended_chain: std::sync::atomic::AtomicBool::new(false),
            child: Mutex::new(None),
            gate: tokio::sync::Mutex::new(()),
            epoch: tokio::sync::watch::Sender::new(0),
        }
    }

    /// The lines a fake logged.
    fn log(&self, name: &str) -> Vec<String> {
        std::fs::read_to_string(self.dir.join(name))
            .unwrap_or_default()
            .lines()
            .map(str::to_string)
            .collect()
    }

    /// How often the fake `pipewire` was started, once it has logged `wanted` starts: a busy machine
    /// may run it only after the host has seen its process.
    async fn starts(&self, wanted: usize) -> usize {
        until(|| self.log("pipewire.log").len() >= wanted).await;
        self.log("pipewire.log").len()
    }

    /// What `systemctl` was asked to do, leaving out the reads.
    fn systemctl_writes(&self) -> Vec<String> {
        self.log("systemctl.log")
            .into_iter()
            .filter(|line| !line.starts_with("--user show"))
            .collect()
    }

    /// Everything under the directory that a manager writes, as relative paths.
    fn written(&self) -> Vec<String> {
        let mut files = Vec::new();
        for sub in ["units", "run", "state", "config"] {
            collect(&self.dir.join(sub), &self.dir, &mut files);
        }
        files.sort();
        files
    }

    fn default_id(&self) -> String {
        std::fs::read_to_string(self.dir.join("default"))
            .unwrap()
            .trim()
            .to_string()
    }
}

impl Drop for Fixture {
    /// Stop every fake run from the directory, whatever program of it a test started, then take
    /// the directory away.
    fn drop(&mut self) {
        for pid in running_from(&self.dir) {
            signal(pid, libc::SIGKILL);
        }
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn collect(dir: &Path, root: &Path, files: &mut Vec<String>) {
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = entry.path();
        match path.is_dir() {
            true => collect(&path, root, files),
            false => files.push(path.strip_prefix(root).unwrap().display().to_string()),
        }
    }
}

/// A `systemctl` that knows the one unit: loaded while its file is there, active unless the
/// test says it is stopped, and failing a `restart` when asked. With `unit-runs-pipewire` the
/// unit runs the fake `pipewire` on the config: a `restart` starts it (its pid is `MainPID`, and
/// `NRestarts` is 0), and a `show` that finds it gone starts it again as `Restart=on-failure`
/// would, with a new pid and one more restart. With `unit-flaps` every `show` counts one more
/// restart.
const SYSTEMCTL: &str = r#"echo "$*" >> "$D/systemctl.log"
case "$2" in
show)
  if [ -f "$D/unit-runs-pipewire" ] && [ -f "$D/mainpid" ] && ! kill -0 "$(cat "$D/mainpid")" 2>/dev/null; then
    echo $(( $(cat "$D/nrestarts" 2>/dev/null || echo 0) + 1 )) > "$D/nrestarts"
    "$D/pipewire" -c "$D/config/svolder/host-eq.conf" >/dev/null 2>&1 &
    echo $! > "$D/mainpid"
  fi
  [ -f "$D/unit-flaps" ] && echo $(( $(cat "$D/nrestarts" 2>/dev/null || echo 0) + 1 )) > "$D/nrestarts"
  if [ -f "$D/units/svolder-host-eq.service" ] || [ -f "$D/loaded-anyway" ]; then echo LoadState=loaded; else echo LoadState=not-found; fi
  if [ -f "$D/unit-activating" ]; then echo ActiveState=activating
  elif [ -f "$D/units/svolder-host-eq.service" ] && [ ! -f "$D/unit-stopped" ]; then echo ActiveState=active; else echo ActiveState=inactive; fi
  if [ -f "$D/mainpid" ]; then echo MainPID=$(cat "$D/mainpid"); else echo MainPID=0; fi
  echo NRestarts=$(cat "$D/nrestarts" 2>/dev/null || echo 0) ;;
stop) if [ -f "$D/stop-notloaded" ]; then echo "Unit svolder-host-eq.service not loaded." >&2; exit 1; fi ;;
disable) if [ -f "$D/disable-missing" ]; then echo "Failed to disable unit: Unit file svolder-host-eq.service does not exist." >&2; exit 1; fi
  if [ -f "$D/disable-fails" ]; then echo "Failed to disable unit: access denied" >&2; exit 1; fi ;;
restart) if [ -f "$D/restart-fails" ]; then echo "Failed to restart: unit is masked" >&2; exit 1; fi
  if [ -f "$D/unit-runs-pipewire" ]; then
    [ -f "$D/mainpid" ] && kill "$(cat "$D/mainpid")" 2>/dev/null
    echo 0 > "$D/nrestarts"
    "$D/pipewire" -c "$D/config/svolder/host-eq.conf" >/dev/null 2>&1 &
    echo $! > "$D/mainpid"
  fi ;;
esac
exit 0
"#;

/// A `pipewire` that stays up until it is told to stop, or exits at once when asked (always, or
/// when its config loads the tube plugin), or a moment after it started when its config loads the
/// tube plugin (`pipewire-dies-late-with-tube`: the filter-chain module fails after the process
/// was already seen running).
const PIPEWIRE: &str = r#"echo "$$ $*" >> "$D/pipewire.log"
[ -f "$D/pipewire-dies" ] && exit 1
[ -f "$D/pipewire-dies-with-tube" ] && grep -q 'svolder-tube-' "$2" && { [ -f "$D/then-disable-fails" ] && : > "$D/disable-fails"; exit 1; }
[ -f "$D/pipewire-dies-late-with-tube" ] && grep -q 'svolder-tube-' "$2" && { sleep 0.4; exit 1; }
trap 'exit 0' TERM
while :; do sleep 0.1; done
"#;

/// The `pw-dump` script's body: the chain's node, with the stage's controls when the config names
/// the plugin and the chain is not one that dies with it; no answer with `no-pw-dump`.
static PW_DUMP: std::sync::OnceLock<String> = std::sync::OnceLock::new();

fn pw_dump_script() -> String {
    let controls: Vec<String> = (0..svolder_tube::ports::CONTROL_INS)
        .map(|i| {
            // A real PipeWire prints a toggle as a bool and an integer port as an
            // integer.
            let port = svolder_tube::ports::control(i);
            let zero = match (port.toggled, port.integer) {
                (true, _) => "false",
                (_, true) => "0",
                _ => "0.0",
            };
            format!("\"tube:{}\",{zero}", port.name)
        })
        .collect();
    format!(
        r#"[ -f "$D/no-pw-dump" ] && exit 1
params='"lpre:Mult",0.5'
if grep -q 'svolder-tube-' "$D/config/svolder/host-eq.conf" 2>/dev/null \
  && [ ! -f "$D/pipewire-dies-with-tube" ] && [ ! -f "$D/pipewire-dies-late-with-tube" ]; then
  params='{}'
fi
printf '[{{"id":44,"type":"PipeWire:Interface:Node","info":{{"props":{{"node.name":"svolder_eq","media.class":"Audio/Sink"}},"params":{{"Props":[{{"params":[%s]}}]}}}}}}]\n' "$params"
"#,
        controls.join(",")
    )
}

/// A `wpctl` with four sinks (a DAC, speakers, the chain's own and a fourth) and a default it
/// can change. Like the real one, it has no `--version`.
const WPCTL: &str = r#"echo "$*" >> "$D/wpctl.log"
name_of() {
  case "$1" in
    42) echo dac;; 43) echo alsa_output.speakers;; 44) echo svolder_eq;; 45) echo hdmi;; *) return 1;;
  esac
}
case "$1" in
--version) echo "Error: Unknown option --version"; exit 1;;
status)
  printf 'PipeWire 1.6.2\n\nAudio\n ├─ Devices:\n │      40. Some card\n │\n ├─ Sinks:\n │  *   42. DAC [vol: 1.00]\n │      43. Speakers [vol: 0.50]\n │      44. svolder EQ [vol: 1.00]\n │      45. HDMI [vol: 0.50]\n │\n ├─ Sources:\n │      50. Mic [vol: 1.00]\n\nVideo\n';;
inspect)
  id="$2"
  [ "$id" = "@DEFAULT_AUDIO_SINK@" ] && id="$(cat "$D/default")"
  name="$(name_of "$id")" || exit 1
  printf 'id %s, type PipeWire:Interface:Node\n  * media.class = "Audio/Sink"\n  * node.name = "%s"\n' "$id" "$name";;
set-default) echo "$2" > "$D/default";;
esac
exit 0
"#;

/// A `wireplumber` that prints the version banner, at the version the test sets.
const WIREPLUMBER: &str = r#"echo "$*" >> "$D/wireplumber.log"
[ -f "$D/wireplumber-gone" ] && exit 127
printf 'wireplumber\nCompiled with libwireplumber %s\nLinked with libwireplumber %s\n' "$(cat "$D/wpver")" "$(cat "$D/wpver")"
"#;

fn request(name: &str) -> ApplyRequest {
    ApplyRequest {
        name: name.to_string(),
        origin: Some("AutoEq · test".to_string()),
        correction: Correction {
            preamp_db: -4.5,
            filters: vec![SourceFilter {
                kind: FilterKind::Peaking,
                f: 1000.0,
                g: 3.0,
                q: 1.0,
            }],
        },
        sink: None,
        slots: Vec::new(),
        rate_hz: None,
        flat: false,
        crossfeed: None,
        speakers: None,
        identity: None,
        tube: None,
    }
}

/// Wait up to ten seconds for `done` to hold.
async fn until(done: impl Fn() -> bool) -> bool {
    // Returns as soon as `done` holds; the bound is long because a process may take seconds to
    // start or end on a machine under heavy load.
    for _ in 0..200 {
        if done() {
            return true;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    done()
}

fn pid_of(fixture: &Fixture) -> (u32, Argv) {
    let text = std::fs::read_to_string(fixture.dir.join("run/svolder-host-eq.pid"))
        .expect("the pid file is there");
    parse_pid_file(&text).expect("the pid file parses")
}
fn pid_of_or_none(fixture: &Fixture) -> Option<(u32, Argv)> {
    parse_pid_file(&std::fs::read_to_string(fixture.dir.join("run/svolder-host-eq.pid")).ok()?)
}

mod child;
mod exit;
mod golden;
mod paths;
mod playable;
mod process;
mod range;
mod refusals;
mod route;
mod stale_state;
mod status;
mod systemd;
mod tube;
mod unity;

#[test]
fn status_words_name_a_pass_through_and_a_chain_for_crossfeed_alone() {
    let state = |crossfeed_on| HostEqState {
        on: true,
        name: "x".into(),
        target: "sink".into(),
        crossfeed_on,
        flat: true,
        ..HostEqState::blank()
    };
    let words = |crossfeed_on| {
        Status {
            state: Some(state(crossfeed_on)),
            running: Some(true),
            unreadable: None,
        }
        .lines()
        .join("\n")
    };
    assert!(words(true).contains("running for crossfeed alone"));
    assert!(words(false).contains("kept as a pass-through until idle (running)"));
}

/// The stage-cost and played-peak memos answer what a fresh computation does, whatever order the
/// settings, curves and rates come in: a key that forgets an input (the crossover, say, which an
/// undelayed Meier stage's cost moves with) serves one stage's cost for another.
#[test]
fn the_memos_answer_what_a_fresh_computation_does() {
    use crate::eq::crossfeed::Model;
    let mut settings = Vec::new();
    for model in Model::ALL {
        for (amount, crossover, delay) in [
            (0.5, 2000.0, None),
            (0.5, 300.0, None),
            (0.2, 700.0, None),
            (0.5, 700.0, Some(0.5)),
        ] {
            let mut s = CrossfeedSettings::for_model(model);
            s.amount = amount;
            s.crossover_hz = crossover;
            s.delay_ms = delay;
            settings.push(s);
        }
    }
    let rates = [44_100u32, 96_000, 384_000];
    let fresh: Vec<Vec<u64>> = settings
        .iter()
        .map(|s| {
            rates
                .iter()
                .map(|rate| fresh_stage_cost_db(s, *rate).to_bits())
                .collect()
        })
        .collect();
    for round in 0..2 {
        for (i, s) in settings.iter().enumerate() {
            for k in 0..rates.len() {
                let at = (k + i + round) % rates.len();
                let rate = rates[at];
                assert_eq!(
                    config_stage_cost_db(s, rate).to_bits(),
                    fresh[i][at],
                    "{s:?} at {rate}"
                );
            }
        }
    }
    let curves: Vec<Vec<[f64; 5]>> = [3.0, 6.0, 9.0]
        .iter()
        .map(|g| {
            let c = Correction {
                preamp_db: 0.0,
                filters: vec![
                    SourceFilter {
                        kind: FilterKind::Peaking,
                        f: 1_000.0,
                        g: *g,
                        q: 4.0,
                    },
                    SourceFilter {
                        kind: FilterKind::HighShelf,
                        f: 12_000.0,
                        g: -6.0,
                        q: 0.7,
                    },
                ],
            };
            live::played_sets(&c, 44_100).0
        })
        .collect();
    let centres = [1_000.0, 12_000.0];
    // The same sets peak differently at different rates, so a key without the rate would serve one
    // rate's peak at another.
    for sets in &curves {
        let mut peaks: Vec<u64> = rates
            .iter()
            .map(|rate| response::played_peak_db_of(sets, &centres, *rate).to_bits())
            .collect();
        peaks.dedup();
        assert!(peaks.len() > 1, "the curve peaks the same at every rate");
    }
    for round in 0..3 {
        for (i, sets) in curves.iter().enumerate() {
            for k in 0..rates.len() {
                let rate = rates[(k + i + round) % rates.len()];
                let direct = response::played_peak_db_of(sets, &centres, rate);
                assert_eq!(
                    played_peak(sets, &centres, rate).to_bits(),
                    direct.to_bits(),
                    "curve {i} at {rate}"
                );
            }
        }
    }
}
