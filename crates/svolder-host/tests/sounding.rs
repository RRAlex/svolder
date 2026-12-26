// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The meters against a fake `pw-record`: a script in the case's own directory that logs each
//! run's arguments and pid under the serial it was asked to listen to, then writes what the case
//! prepared for that serial. Nothing here runs the real `pw-record`.

mod common;

use std::path::PathBuf;
use std::time::{Duration, Instant};

use common::{TempDir, install_script, lines};
use svolder_host::sounding::{Heard, PwMeters, StreamMeters, pw_meter_args};

/// A `pw-record` that logs to files named for its target, writes `<target>.raw` and holds its
/// output open as a live recorder does, unless `<target>.ends` is there.
const FAKE_PW_RECORD: &str = r#"#!/bin/sh
here=$(dirname "$0")
target=
last=
for arg in "$@"; do
  [ "$last" = --target ] && target=$arg
  last=$arg
done
printf '%s\n' "$@" > "$here/$target.argv"
echo $$ >> "$here/$target.pids"
[ -e "$here/$target.raw" ] && cat "$here/$target.raw"
[ -e "$here/$target.ends" ] && exit 1
exec sleep 30
"#;

/// How long a case waits for a report or for the fake to act.
const WAIT: Duration = Duration::from_secs(5);

/// A tenth of a second at 8 kHz in stereo, every sample `level`.
fn tenth(level: f32) -> Vec<u8> {
    std::iter::repeat_n(level.to_ne_bytes(), 800 * 2)
        .flatten()
        .collect()
}

fn fake(label: &str) -> (TempDir, PwMeters) {
    let dir = TempDir::new(label);
    install_script(&dir.join("pw-record"), FAKE_PW_RECORD);
    let meters = PwMeters::new(dir.join("pw-record"));
    (dir, meters)
}

/// The pids the runs for `serial` logged, once there are `count` of them.
fn pids(dir: &TempDir, serial: u64, count: usize) -> Vec<u32> {
    let file: PathBuf = dir.join(&format!("{serial}.pids"));
    let deadline = Instant::now() + WAIT;
    loop {
        let logged = std::fs::read_to_string(&file).unwrap_or_default();
        let pids: Vec<u32> = logged.lines().filter_map(|pid| pid.parse().ok()).collect();
        if pids.len() >= count {
            return pids;
        }
        assert!(Instant::now() < deadline, "{serial}: {pids:?}");
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// Whether the process `pid` is gone, reaped too.
fn gone(pid: u32) -> bool {
    !PathBuf::from(format!("/proc/{pid}")).exists()
}

async fn next(meters: &mut PwMeters) -> Heard {
    tokio::time::timeout(WAIT, meters.next())
        .await
        .expect("a report in time")
}

/// Each stream is listened to on its own and told by its serial.
#[tokio::test]
async fn each_stream_has_a_meter_of_its_own() {
    let (dir, mut meters) = fake("meters-own");
    std::fs::write(dir.join("11.raw"), tenth(0.5)).unwrap();
    std::fs::write(dir.join("12.raw"), tenth(0.0)).unwrap();
    meters.keep(&[11, 12]);
    let mut heard = [next(&mut meters).await, next(&mut meters).await];
    heard.sort_by_key(|heard| heard.serial);
    let told = |serial, ms| Heard {
        serial,
        loud: Duration::from_millis(ms),
    };
    assert_eq!(heard, [told(11, 100), told(12, 0)]);
    assert_eq!(lines(&dir.join("11.argv")), pw_meter_args(11));
}

/// A stream that is asked for again keeps its meter; one that is not named any more loses it,
/// and so do all of them when the meters are let go of.
#[tokio::test]
async fn a_meter_lives_as_long_as_its_stream_is_named() {
    let (dir, mut meters) = fake("meters-live");
    meters.keep(&[11, 12]);
    let (first, second) = (pids(&dir, 11, 1)[0], pids(&dir, 12, 1)[0]);
    meters.keep(&[11]);
    assert!(gone(second) && !gone(first));
    meters.keep(&[11]);
    assert_eq!(pids(&dir, 11, 1), [first], "the same meter");
    drop(meters);
    assert!(gone(first));
}

/// What a meter told before its stream was dropped is not told after it.
#[tokio::test]
async fn a_dropped_streams_last_reports_are_not_told() {
    let (dir, mut meters) = fake("meters-stale");
    std::fs::write(dir.join("11.raw"), tenth(0.5)).unwrap();
    meters.keep(&[11]);
    next(&mut meters).await;
    std::fs::write(dir.join("12.raw"), tenth(0.5)).unwrap();
    std::fs::write(dir.join("13.raw"), tenth(0.0)).unwrap();
    meters.keep(&[12]);
    pids(&dir, 12, 1);
    tokio::time::sleep(Duration::from_millis(200)).await;
    meters.keep(&[13]);
    assert_eq!(next(&mut meters).await.serial, 13);
}

/// A meter that ends on its own is started again the next time its stream is named, three times
/// in all, and afresh once the stream was gone in between.
#[tokio::test]
async fn a_meter_that_keeps_ending_is_given_up() {
    let (dir, mut meters) = fake("meters-end");
    std::fs::write(dir.join("11.ends"), "").unwrap();
    for run in 1..=3 {
        meters.keep(&[11]);
        let pid = pids(&dir, 11, run)[run - 1];
        let deadline = Instant::now() + WAIT;
        // Its process is a zombie until the next `keep` reaps it.
        while std::fs::read_to_string(format!("/proc/{pid}/stat"))
            .is_ok_and(|stat| !stat.contains(") Z "))
        {
            assert!(Instant::now() < deadline);
            std::thread::sleep(Duration::from_millis(5));
        }
    }
    meters.keep(&[11]);
    std::thread::sleep(Duration::from_millis(200));
    assert_eq!(pids(&dir, 11, 3).len(), 3);
    meters.keep(&[]);
    meters.keep(&[11]);
    assert_eq!(pids(&dir, 11, 4).len(), 4);
}

/// No `pw-record` on this computer: no report, and no error to handle.
#[tokio::test]
async fn without_the_tool_nothing_is_heard() {
    let dir = TempDir::new("meters-none");
    let mut meters = PwMeters::new(dir.join("not-there"));
    meters.keep(&[11]);
    let waited = tokio::time::timeout(Duration::from_millis(100), meters.next()).await;
    assert!(waited.is_err());
}
