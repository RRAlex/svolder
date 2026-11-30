// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The Visualizer tab in the real TUI: a direct session whose host is faked by two small
//! programs, a `wpctl` that names a sink and a `pw-record` that plays a steady 1 kHz sine, so the
//! loop's own capture runs as analysed frames with the sample window. The Scope trace stands
//! still, the arrows step the mode and the mode is written to the configuration, a terminal under
//! 80 by 24 says so and comes back, and the capture runs only while the tab shows.

use std::path::Path;
use std::time::Duration;

use crate::common::TempDir;
use crate::harness::*;
use crate::tap::*;

/// Frames in one chunk the fake capture writes: 20 ms at 48 kHz, a whole number of periods of
/// the 1 kHz tone, so the stream is continuous across chunks.
const CHUNK: usize = 960;

/// The peak of the sine: -6 dBFS.
const PEAK: f32 = 0.5;

/// The folder of the fake programs. Dropping it stops the fake `pw-record` the program under
/// test left running.
pub struct Rig {
    dir: TempDir,
    /// Held while the rig lives: each case's own capture analyses a live tone in a debug build,
    /// which a dozen of them side by side starve of the time to keep its frames fresh.
    _one_at_a_time: std::sync::MutexGuard<'static, ()>,
}

/// The lock that lets one rig at a time run.
static RIGS: std::sync::Mutex<()> = std::sync::Mutex::new(());

impl Rig {
    pub fn new() -> Rig {
        let one_at_a_time = RIGS
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let dir = TempDir::new("visualizer-rig");
        let tone: Vec<u8> = (0..CHUNK)
            .flat_map(|frame| {
                let phase = (frame % 48) as f32 / 48.0;
                let sample = ((phase * std::f32::consts::TAU).sin() * PEAK).to_le_bytes();
                [sample, sample]
            })
            .flatten()
            .collect();
        std::fs::write(dir.join("sine.raw"), tone).expect("write the sine");
        let wpctl = "#!/bin/sh\n\
            case \"$1\" in\n\
              get-volume) echo 'Volume: 0.54' ;;\n\
              inspect) printf '  node.name = \"vis_sink\"\\n  node.description = \"Visualizer sink\"\\n  media.class = \"Audio/Sink\"\\n' ;;\n\
              *) exit 1 ;;\n\
            esac\n";
        // The loop ends with its reader (a failed write ends `cat`) and with the folder.
        let record = format!(
            "#!/bin/sh\n\
             echo $$ > '{dir}/record.pid'\n\
             while [ -d '{dir}' ]; do\n\
               cat '{dir}/sine.raw' || exit 0\n\
               sleep 0.02\n\
             done\n",
            dir = dir.path().display()
        );
        for (name, text) in [("wpctl", wpctl.to_string()), ("pw-record", record)] {
            let path = dir.join(name);
            std::fs::write(&path, text).expect("write a fake program");
            make_executable(&path);
        }
        Rig {
            dir,
            _one_at_a_time: one_at_a_time,
        }
    }

    /// The terminal of `cols` x `rows`, a direct session whose host is this rig's, in `mode`,
    /// with nothing but the Visualizer tab asking for the capture.
    fn start(&self, cols: u16, rows: u16, mode: &str) -> Tui {
        self.start_on(cols, rows, mode, Responder::None, "off", &[])
    }

    /// [`Rig::start`] on a terminal that answers as `responder`, with `visualizer_pictures` set
    /// to `pictures` and these extra environment variables.
    pub fn start_on(
        &self,
        cols: u16,
        rows: u16,
        mode: &str,
        responder: Responder,
        pictures: &str,
        env: &[(&str, &str)],
    ) -> Tui {
        let wpctl = self.dir.join("wpctl");
        let record = self.dir.join("pw-record");
        let mut all = vec![
            ("SVOLDER_HOST", "on"),
            ("SVOLDER_WPCTL", wpctl.to_str().expect("a path")),
            ("SVOLDER_PW_RECORD", record.to_str().expect("a path")),
        ];
        all.extend_from_slice(env);
        let tui = Tui::start_plain_with_env(
            cols,
            rows,
            responder,
            &format!(
                "title_meter = false\nvisualizer = false\ncover_art = \"off\"\n\
                 visualizer_pictures = \"{pictures}\"\neffects = false\n\
                 visualizer_mode = \"{mode}\""
            ),
            &all,
        );
        tui.wait_ready();
        tui
    }

    /// The fake `pw-record`'s process id, once it has run.
    fn recording(&self) -> Option<u32> {
        std::fs::read_to_string(self.dir.join("record.pid"))
            .ok()?
            .trim()
            .parse()
            .ok()
    }
}

impl Drop for Rig {
    fn drop(&mut self) {
        let folder = self.dir.path().display().to_string();
        let ours = |pid: u32| {
            std::fs::read(format!("/proc/{pid}/cmdline"))
                .is_ok_and(|cmdline| String::from_utf8_lossy(&cmdline).contains(&folder))
        };
        // Only a process whose command line names this rig's folder is the one it started.
        if let Some(pid) = self.recording().filter(|pid| ours(*pid)) {
            let _ = std::process::Command::new("kill")
                .arg(pid.to_string())
                .status();
        }
    }
}

fn make_executable(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).expect("chmod");
}

/// Whether a process is still running.
fn alive(pid: u32) -> bool {
    std::fs::read_to_string(format!("/proc/{pid}/stat")).is_ok_and(|stat| {
        stat.split_whitespace()
            .nth(2)
            .is_none_or(|state| state != "Z")
    })
}

/// The rows of `screen` that carry braille dots (the traces), as text.
pub fn braille_rows(screen: &str) -> Vec<String> {
    screen
        .lines()
        .filter(|line| line.chars().any(|c| ('\u{2801}'..='\u{28ff}').contains(&c)))
        .map(str::to_string)
        .collect()
}

/// The configuration file the run wrote.
fn config(tui: &Tui) -> String {
    std::fs::read_to_string(tui.home().join("config/svolder/config.toml"))
        .expect("the configuration file")
}

const RIGHT: &str = "\x1b[C";

#[test]
#[ignore = "runs the real binary in a pty: make tui-harness"]
fn v_opens_and_the_scope_stands_still() {
    let rig = Rig::new();
    let tui = rig.start(80, 24, "scope");
    tui.send_keys("v");
    tui.wait_for_text("Visualizer · Scope");
    tui.wait_for(
        "the traces drawn from the own capture's frames",
        WAIT,
        |s| braille_rows(&s.contents()).len() >= 4,
    );
    let first = braille_rows(&tui.screen_text());
    std::thread::sleep(Duration::from_millis(200));
    let second = braille_rows(&tui.screen_text());
    assert!(!first.is_empty());
    assert_eq!(first, second, "the trace of a steady tone moved");
    tui.quit();
}

#[test]
#[ignore = "runs the real binary in a pty: make tui-harness"]
fn arrows_step_modes_and_the_mode_is_kept() {
    let rig = Rig::new();
    let tui = rig.start(80, 24, "scope");
    tui.send_keys("v");
    tui.wait_for_text("Visualizer · Scope");
    tui.send_keys(RIGHT);
    tui.wait_for_text("Visualizer · Bars");
    // The choice is saved where a hand edit would put it, and the run leaves it there.
    tui.wait_for("the mode saved to the configuration", WAIT, |_| {
        config(&tui)
            .lines()
            .any(|line| line == "visualizer_mode = \"bars\"")
    });
    let config = config(&tui);
    assert!(!config.contains("visualizer_mode = \"scope\""), "{config}");
    tui.quit();
}

#[test]
#[ignore = "runs the real binary in a pty: make tui-harness"]
fn resize_to_too_small_and_back() {
    let rig = Rig::new();
    let tui = rig.start(80, 24, "scope");
    tui.send_keys("v");
    tui.wait_for_text("Visualizer · Scope");
    tui.resize(79, 24);
    tui.wait_for_text("terminal too small");
    assert!(
        !tui.screen_text().contains("Visualizer · Scope"),
        "{}",
        tui.screen_text()
    );
    tui.resize(80, 24);
    tui.wait_for_text("Visualizer · Scope");
    tui.wait_for("the traces drawn again", WAIT, |s| {
        braille_rows(&s.contents()).len() >= 4
    });
    assert!(!tui.screen_text().contains("terminal too small"));
    tui.quit();
}

#[test]
#[ignore = "runs the real binary in a pty: make tui-harness"]
fn capture_stops_when_leaving_the_tab() {
    let rig = Rig::new();
    let tui = rig.start(80, 24, "scope");
    // Nothing on the device screen wants the capture.
    assert_eq!(rig.recording(), None, "a capture before the tab was open");
    tui.send_keys("v");
    tui.wait_for("the capture started for the tab", WAIT, |_| {
        rig.recording().is_some()
    });
    let pid = rig.recording().expect("the capture's pid");
    tui.wait_for("the traces drawn", WAIT, |s| {
        braille_rows(&s.contents()).len() >= 4
    });
    assert!(alive(pid));
    tui.send_keys("c");
    tui.wait_for("the capture gone with the tab", WAIT, |_| !alive(pid));
    tui.send_keys("v");
    tui.wait_for("a new capture for the tab again", WAIT, |_| {
        rig.recording().is_some_and(|now| now != pid && alive(now))
    });
    tui.quit();
}
