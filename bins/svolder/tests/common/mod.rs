// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Helpers shared by the integration tests.
//!
//! Every test binary compiles this module of its own, and each reaches for a different part
//! of it, so what one binary does not call is not unused code.
#![allow(dead_code)]

#[path = "../../../../crates/svolder-host/tests/common/script.rs"]
mod script;

#[allow(
    unused_imports,
    reason = "each test binary uses the part of this it needs"
)]
pub use script::install_script;

#[path = "../../../../crates/svolder-host/tests/common/short_socket.rs"]
mod short_socket;

/// The directory a case makes a daemon's directory in: a socket path must be shorter than
/// `SUN_LEN` (108 bytes), and `TMPDIR` can be most of that already.
#[allow(
    unused_imports,
    reason = "each test binary uses the part of this it needs"
)]
pub use short_socket::short_join;

/// Whether `stderr` says the system bus has no BlueZ to answer: the bus replies that the name
/// `org.bluez` has no service behind it, which is what a machine with a system D-Bus and no
/// BlueZ (a CI runner) says to every adapter lookup. A case that needs BlueZ's own answer
/// skips on this, printing why, and keeps its full assertions where BlueZ is there.
pub fn bluez_absent(stderr: &str) -> bool {
    [
        "was not provided by any .service files",
        "NameHasNoOwner",
        "ServiceUnknown",
    ]
    .iter()
    .any(|said| stderr.contains(said))
}

use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Output};
use std::sync::OnceLock;
use std::sync::mpsc::{Receiver, channel};
use std::time::{Duration, Instant};

/// The `svolder` under test, [`seal`]ed into `home`.
pub fn sealed(home: &Path) -> Command {
    let mut command = Command::new(env!("CARGO_BIN_EXE_svolder"));
    seal(&mut command, home);
    command
}

/// Cut `command` off from whoever runs the tests: no `SVOLDER_*` variable of their shell reaches
/// it, `home` is its home and every XDG directory, there is no host, the programs it would ask
/// about the daemon are not there, and the AutoEq and speaker sets' addresses are ones nothing
/// listens on. A case then sets what is its own: the socket, the transport, [`NOWHERE`], a
/// token.
pub fn seal(command: &mut Command, home: &Path) {
    for (name, _) in std::env::vars_os() {
        if name.to_string_lossy().starts_with("SVOLDER_") {
            command.env_remove(name);
        }
    }
    command
        .env("SVOLDER_HOST", "off")
        .env("SVOLDER_AUTOEQ_URL", "http://127.0.0.1:9/")
        .env("SVOLDER_SPEAKERS_URL", "http://127.0.0.1:9/")
        .env("SVOLDER_SYSTEMCTL", home.join("no-systemctl"))
        .env("SVOLDER_WIREPLUMBER", home.join("no-wireplumber"))
        .env("SVOLDER_UNITDIR", home.join("units"))
        .env("HOME", home)
        .env("XDG_CONFIG_HOME", home)
        .env("XDG_STATE_HOME", home)
        .env("XDG_DATA_HOME", home)
        .env("XDG_CACHE_HOME", home)
        .env("XDG_RUNTIME_DIR", home);
}

/// An adapter that does not exist, for a case that could otherwise reach the machine's radio.
pub const NOWHERE: [(&str, &str); 1] = [("SVOLDER_ADAPTER", "hci-none")];

/// The exit code of a finished run (`None` for one a signal ended), its stdout and its stderr.
pub fn ran(out: Output) -> (Option<i32>, String, String) {
    (
        out.status.code(),
        String::from_utf8_lossy(&out.stdout).into_owned(),
        String::from_utf8_lossy(&out.stderr).into_owned(),
    )
}

/// [`ran`] with -1 for the exit code of a run a signal ended.
pub fn ran_code(out: Output) -> (i32, String, String) {
    let (code, stdout, stderr) = ran(out);
    (code.unwrap_or(-1), stdout, stderr)
}

/// Write `text` as the `config.toml` of the XDG config home `home`.
pub fn write_config(home: &Path, text: &str) {
    let dir = home.join("svolder");
    std::fs::create_dir_all(&dir).expect("create the config directory");
    std::fs::write(dir.join("config.toml"), text).expect("write the config");
}

/// How long a watching case waits for the line it is looking for.
///
/// Generous on purpose: the child has to connect, read a snapshot and print it while the rest
/// of the suite — five other daemon cases and a nested `cargo build` — competes for the same
/// cores. The case ends as soon as the line arrives, so a long deadline costs nothing.
pub const WATCH_DEADLINE: Duration = Duration::from_secs(20);

/// A spawned `svolder watch` and the lines it has printed.
///
/// `watch` never ends on its own — over a fake device the link never drops — so an orphan
/// would outlive the whole test run. Dropping this kills the child and reaps it, on a failed
/// assertion as much as on a clean end.
pub struct Watcher {
    child: Child,
    /// Lines from the child's stdout, read by a thread of their own so a deadline can be
    /// applied to waiting for one.
    lines: Receiver<String>,
    /// Everything read so far, for the failure message.
    seen: String,
}

impl Watcher {
    /// Take a spawned child whose stdout is piped, and start reading it.
    pub fn new(mut child: Child) -> Watcher {
        let stdout = child.stdout.take().expect("the child's stdout is piped");
        let (tx, lines) = channel();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                let Ok(line) = line else { return };
                if tx.send(line).is_err() {
                    return; // the test is gone; stop reading
                }
            }
        });
        Watcher {
            child,
            lines,
            seen: String::new(),
        }
    }

    /// Read lines until one contains `needle`, and say whether one did.
    ///
    /// Gives up when `deadline` passes with no such line, or when the child's stdout ends.
    pub fn wait_for_line(&mut self, needle: &str, deadline: Duration) -> bool {
        let until = Instant::now() + deadline;
        loop {
            let left = until.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return false;
            }
            // An error is the deadline or the end of the child's output; either way there is
            // no line to find.
            let Ok(line) = self.lines.recv_timeout(left) else {
                return false;
            };
            let found = line.contains(needle);
            self.seen.push_str(&line);
            self.seen.push('\n');
            if found {
                return true;
            }
        }
    }

    /// Send the child SIGINT, as Ctrl-C in its terminal does.
    pub fn interrupt(&self) {
        // SAFETY: `kill` takes a pid and a signal number and touches no memory of this process.
        unsafe { libc::kill(self.child.id() as libc::pid_t, libc::SIGINT) };
    }

    /// The child's exit status once it has left, or `None` when `deadline` passes first.
    pub fn exit_within(&mut self, deadline: Duration) -> Option<std::process::ExitStatus> {
        let until = Instant::now() + deadline;
        loop {
            if let Ok(Some(status)) = self.child.try_wait() {
                return Some(status);
            }
            if Instant::now() >= until {
                return None;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    /// Everything the child has printed that this watcher has read.
    pub fn output(&self) -> &str {
        &self.seen
    }
}

impl Drop for Watcher {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// A path under the system temp dir that one test owns — a directory, or a socket file —
/// removed when the test lets go of it, whether the test passed or an assertion failed first.
pub struct TempPath(pub PathBuf);

impl Drop for TempPath {
    fn drop(&mut self) {
        if std::fs::remove_dir_all(&self.0).is_err() {
            let _ = std::fs::remove_file(&self.0);
        }
    }
}

/// A directory under the system temp dir that one test owns, created empty with mode 0700 and
/// removed, with whatever is in it, when the test lets go of it.
///
/// The name is never reused: a directory that exists already is left alone and the next name
/// is tried.
pub struct TempDir(PathBuf);

impl TempDir {
    /// Make a directory whose name starts `svolder-<tag>-<pid>-`.
    pub fn new(tag: &str) -> TempDir {
        Self::under(Some(&std::env::temp_dir()), tag)
    }

    /// [`TempDir::new`] under the short base, for a case that binds a socket in it.
    pub fn short(tag: &str) -> TempDir {
        Self::under(None, tag)
    }

    fn under(base: Option<&Path>, tag: &str) -> TempDir {
        use std::os::unix::fs::DirBuilderExt;
        static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        loop {
            let seq = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            let name = format!("svolder-{tag}-{}-{seq}", std::process::id());
            let path = match base {
                Some(base) => base.join(name),
                None => short_join(&name),
            };
            match std::fs::DirBuilder::new().mode(0o700).create(&path) {
                Ok(()) => return TempDir(path),
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(e) => panic!("create {}: {e}", path.display()),
            }
        }
    }

    /// The same name with no directory there yet, for a case whose `svolder` has to make its own
    /// home, as on a machine with no `~/.config`. What is made there is removed all the same.
    pub fn unmade(self) -> TempDir {
        std::fs::remove_dir(&self.0).expect("remove the empty directory");
        self
    }

    pub fn path(&self) -> &Path {
        &self.0
    }

    pub fn join(&self, name: &str) -> PathBuf {
        self.0.join(name)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// The `svolderd` a case spawns.
///
/// With `SVOLDER_TEST_PREBUILT=1` (what `make test` sets) every binary was built by the one
/// workspace invocation, so the sibling of the `svolder` under test is used as it stands.
/// Otherwise the daemon is built once into `<target>/test-daemon`, a directory of its own: the
/// build a single package gets is not the workspace build's artifact, and sharing the path would
/// relink a daemon another suite may be running.
///
/// The first bare run compiles the daemon's whole dependency tree here, so a case calls this
/// before its own deadline starts, never inside it.
pub fn daemon_binary() -> PathBuf {
    static DAEMON: OnceLock<PathBuf> = OnceLock::new();
    DAEMON
        .get_or_init(|| {
            let svolder = Path::new(env!("CARGO_BIN_EXE_svolder"));
            if std::env::var("SVOLDER_TEST_PREBUILT").as_deref() == Ok("1") {
                let path = svolder.with_file_name("svolderd");
                assert!(
                    path.exists(),
                    "{} is not there: SVOLDER_TEST_PREBUILT=1 says the caller already built \
                     every binary in the workspace, so build the workspace first or unset the \
                     variable and let this build the daemon itself",
                    path.display()
                );
                return path;
            }
            let dir = daemon_target_dir(svolder);
            let cargo = std::env::var("CARGO").unwrap_or_else(|_| "cargo".to_string());
            let built = Command::new(cargo)
                .args(["build", "-q", "-p", "svolderd", "--target-dir"])
                .arg(&dir)
                .status()
                .expect("run cargo build");
            assert!(built.success(), "cargo build -p svolderd failed");
            let path = dir.join("debug").join("svolderd");
            assert!(
                path.exists(),
                "{} is not there, even though cargo build -p svolderd reported success",
                path.display()
            );
            path
        })
        .clone()
}

/// Where the private daemon build goes, given the path of the `svolder` binary under test
/// (`<target>/debug/svolder`): `<target>/test-daemon`.
pub fn daemon_target_dir(svolder_exe: &Path) -> PathBuf {
    svolder_exe
        .parent()
        .and_then(Path::parent)
        .expect("a target directory")
        .join("test-daemon")
}

/// The `svolder` a case runs.
///
/// The demo starts the `svolderd` that stands beside the `svolder` it runs from. With
/// `SVOLDER_TEST_PREBUILT=1` that is the `svolder` under test, whose sibling the workspace build
/// made. Otherwise it is a copy of it placed beside the private daemon build, so the demo finds
/// that daemon and nothing is built into `target/debug`. The copy is made once per process, under
/// a temporary name renamed into place, so a copy another run is executing is never written to.
pub fn svolder_with_daemon() -> PathBuf {
    static EXE: OnceLock<PathBuf> = OnceLock::new();
    EXE.get_or_init(|| {
        let own = PathBuf::from(env!("CARGO_BIN_EXE_svolder"));
        if std::env::var("SVOLDER_TEST_PREBUILT").as_deref() == Ok("1") {
            return own;
        }
        let beside = daemon_binary().with_file_name("svolder");
        let staged = beside.with_extension(format!("{}.tmp", std::process::id()));
        std::fs::copy(&own, &staged).expect("copy svolder beside the private daemon");
        std::fs::rename(&staged, &beside).expect("put the copy in place");
        beside
    })
    .clone()
}
