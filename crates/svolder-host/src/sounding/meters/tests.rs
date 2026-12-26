// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What a meter runs and what it makes of the samples it reads.

use super::*;

/// The value `key` has in the properties `pw-record` is run with.
fn property(args: &[String], key: &str) -> Option<String> {
    let at = args.iter().position(|arg| arg == "-P")?;
    let words: Vec<&str> = args[at + 1].split_whitespace().collect();
    let key = words.iter().position(|word| *word == key)?;
    (words[key + 1] == "=").then(|| words[key + 2].to_string())
}

/// Without `node.dont-fallback` PipeWire's session manager links the recorder to the default
/// microphone once the player closes.
#[test]
fn a_meter_never_falls_back_to_the_microphone() {
    let args = pw_meter_args(1543);
    assert_eq!(
        property(&args, "node.dont-fallback").as_deref(),
        Some("true")
    );
    assert_eq!(
        property(&args, "node.dont-reconnect").as_deref(),
        Some("true")
    );
}

/// A recorder muted once in a mixer would come back muted, and music would read as silence.
#[test]
fn a_meter_takes_nothing_from_an_earlier_one() {
    let args = pw_meter_args(1543);
    assert_eq!(
        property(&args, "state.restore-props").as_deref(),
        Some("false")
    );
    assert_eq!(
        property(&args, "state.restore-target").as_deref(),
        Some("false")
    );
}

/// The stream's own output, passive and with no rate of its own: neither the device nor the
/// graph's rate feels it.
#[test]
fn a_meter_leaves_the_graph_alone() {
    let args = pw_meter_args(1543);
    assert_eq!(property(&args, "stream.monitor").as_deref(), Some("true"));
    assert_eq!(property(&args, "node.passive").as_deref(), Some("true"));
    assert_eq!(property(&args, "node.rate").as_deref(), Some("0"));
    assert_eq!(property(&args, "stream.capture.sink"), None);
    let target = args
        .iter()
        .position(|arg| arg == "--target")
        .expect("a target");
    assert_eq!(args[target + 1], "1543");
    assert_eq!(args.last().map(String::as_str), Some("-"), "to its output");
}

/// `blocks` blocks of stereo samples, all of them `level` on the right and silent on the left.
fn blocks(blocks: usize, level: f32) -> Vec<u8> {
    (0..BLOCK * blocks)
        .flat_map(|_| [0.0, level])
        .flat_map(f32::to_ne_bytes)
        .collect()
}

fn reports(bytes: &[u8]) -> Vec<Heard> {
    let (sender, mut reports) = mpsc::channel(QUEUE);
    read_levels(bytes, 7, &sender);
    drop(sender);
    std::iter::from_fn(|| reports.blocking_recv()).collect()
}

/// A tenth of a second is one report, with as much of it loud as its blocks were.
#[test]
fn each_tenth_of_a_second_is_told_with_how_much_was_loud() {
    let mut bytes = blocks(5, 0.5);
    bytes.extend(blocks(3, 0.0));
    bytes.extend(blocks(2, -0.5));
    bytes.extend(blocks(5, 0.0));
    bytes.extend(blocks(4, 0.5)); // not a whole report
    let loud = |ms| Heard {
        serial: 7,
        loud: Duration::from_millis(ms),
    };
    assert_eq!(reports(&bytes), [loud(100), loud(40), loud(0)]);
}

/// -80 dBFS is the line: 16-bit dither, a browser's silent file and a sample that is no number
/// are silence.
#[test]
fn silence_is_what_stays_under_minus_80_db() {
    for (level, loud) in [
        (1e-4, true),
        (-1e-4, true),
        (9.9e-5, false),
        (2f32.powi(-15), false),
        (1e-30, false),
        (0.0, false),
        (f32::NAN, false),
    ] {
        assert_eq!(is_loud(&blocks(1, level)), loud, "{level}");
    }
}

/// A reader that does not keep up loses reports; the thread neither waits nor grows.
#[test]
fn a_reader_that_falls_behind_loses_reports() {
    let (sender, mut reports) = mpsc::channel(2);
    read_levels(blocks(5 * 10, 0.5).as_slice(), 7, &sender);
    drop(sender);
    let got = std::iter::from_fn(|| reports.blocking_recv()).count();
    assert_eq!(got, 2);
}
