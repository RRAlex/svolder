// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The Visualizer tab in the real TUI: a direct session whose host is faked by two small
//! programs, a `wpctl` that names a sink and a `pw-record` that plays a steady 1 kHz sine, so the
//! loop's own capture runs as analysed frames with the sample window. The Scope trace stands
//! still, the arrows step the mode and the mode is written to the configuration, a terminal under
//! 80 by 24 says so and comes back, and the capture runs only while the tab shows.

use std::time::Duration;

use crate::harness::*;
use crate::tap::*;

/// Frames in one chunk the fake capture writes: 20 ms at 48 kHz, a whole number of periods of
/// the 1 kHz tone, so the stream is continuous across chunks.
const CHUNK: usize = 960;

/// The peak of the sine: -6 dBFS.
const PEAK: f32 = 0.5;

/// The fake programs and their tone.
pub struct Rig {
    recorder: FakeRecorder,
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
        let recorder = FakeRecorder::new("visualizer-rig", "vis_sink", "Visualizer sink");
        let tone: Vec<u8> = (0..CHUNK)
            .flat_map(|frame| {
                let phase = (frame % 48) as f32 / 48.0;
                let sample = ((phase * std::f32::consts::TAU).sin() * PEAK).to_le_bytes();
                [sample, sample]
            })
            .flatten()
            .collect();
        std::fs::write(recorder.dir.join("sine.raw"), tone).expect("write the sine");
        Rig {
            recorder,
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
        let host = self.recorder.env();
        let mut all: Vec<(&str, &str)> = host.iter().map(|(k, v)| (*k, v.as_str())).collect();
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
        self.recorder.recording()
    }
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
