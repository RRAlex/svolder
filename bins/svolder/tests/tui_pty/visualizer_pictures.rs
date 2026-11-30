// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The Visualizer's pictures in the real TUI, on the terminals the harness plays: a kitty one
//! gets pictures with the fixed ids, one that never answers the probe gets text at once and takes
//! keys, and a sixel one gets text. The host is the rig of `visualizer.rs` (a steady 1 kHz tone),
//! and the terminal says it has true colour, which pictures need.

use std::time::Duration;

use crate::harness::*;
use crate::tap::*;
use crate::visualizer::{Rig, braille_rows};

/// The first kitty image id of a picture pane, and one past the last.
const ID_BASE: u32 = 0x00A7_5600;
const IDS: std::ops::Range<u32> = ID_BASE..ID_BASE + 3;

/// What a picture's first transmission starts with: `a=T,U=1,i=` and then the id.
const TRANSMIT: &[u8] = b"\x1b_Ga=T,U=1,i=";

/// The kitty image ids of the pictures `raw` transmits, in order.
fn transmitted(raw: &[u8]) -> Vec<u32> {
    let mut ids = Vec::new();
    let mut at = 0;
    while let Some(rel) = raw[at..]
        .windows(TRANSMIT.len())
        .position(|w| w == TRANSMIT)
    {
        let digits = at + rel + TRANSMIT.len();
        let id: String = raw[digits..]
            .iter()
            .take_while(|b| b.is_ascii_digit())
            .map(|b| char::from(*b))
            .collect();
        // A snapshot taken mid-stream can end between `i=` and the digits: that id is not in yet.
        if id.is_empty() {
            break;
        }
        ids.push(id.parse().expect("an image id"));
        at = digits;
    }
    ids
}

/// The key after the image id of every transmission in `raw` (the placement id), the ones a
/// snapshot cut short left out.
fn placements(raw: &[u8]) -> Vec<String> {
    let mut keys = Vec::new();
    let mut at = 0;
    while let Some(rel) = raw[at..]
        .windows(TRANSMIT.len())
        .position(|w| w == TRANSMIT)
    {
        let start = at + rel + TRANSMIT.len();
        let rest = &raw[start..];
        let digits = rest.iter().take_while(|b| b.is_ascii_digit()).count();
        let key = rest.get(digits + 1..).and_then(|after| {
            let end = after.iter().position(|b| *b == b',')?;
            String::from_utf8(after[..end].to_vec()).ok()
        });
        keys.extend(key);
        at = start;
    }
    keys
}

/// The underline colour that names placement 1: what every placeholder cell carries.
const PLACEMENT_1: &[u8] = b"\x1b[58;2;0;0;1m";

const TRUECOLOR: [(&str, &str); 1] = [("COLORTERM", "truecolor")];

/// The placeholder cells on the screen: the cells kitty draws a picture in.
fn placeholder_cells(screen: &vt100::Screen) -> usize {
    screen
        .contents()
        .chars()
        .filter(|c| *c == '\u{10EEEE}')
        .count()
}

#[test]
#[ignore = "runs the real binary in a pty: make tui-harness"]
fn kitty_terminal_gets_fixed_id_pictures() {
    let rig = Rig::new();
    let tui = rig.start_on(80, 24, "studio", Responder::Kitty, "auto", &TRUECOLOR);
    tui.send_keys("v");
    tui.wait_for_text("Visualizer · Studio");
    // Studio has two picture panes, the scope and the spectrum: the ids after the base.
    tui.wait_tap("pictures for Studio's two panes", WAIT, |tap| {
        let ids = transmitted(&tap.raw);
        [ID_BASE + 1, ID_BASE + 2].iter().all(|id| ids.contains(id))
            && placeholder_cells(tap.parser.screen()) > 200
    });
    assert!(!transmitted(&tui.raw()).contains(&ID_BASE));
    // The next mode has one pane, the first id.
    tui.send_keys("\x1b[C");
    tui.wait_for_text("Visualizer · Scope");
    tui.wait_tap("the main pane's picture", WAIT, |tap| {
        transmitted(&tap.raw).contains(&ID_BASE)
    });
    // The terminal answered for zlib, so the pictures say so.
    assert!(
        tui.count_in_raw(b"o=z,") > 0,
        "pictures were not compressed"
    );
    let all = transmitted(&tui.raw());
    assert!(
        all.iter().all(|id| IDS.contains(id)),
        "an id outside the panes': {all:?}"
    );
    // Each picture replaces its pane's one placement, which its placeholders name.
    let keys = placements(&tui.raw());
    assert!(
        !keys.is_empty() && keys.iter().all(|key| key == "p=1"),
        "a picture without placement 1: {keys:?}"
    );
    assert!(
        tui.count_in_raw(PLACEMENT_1) > 0,
        "no placeholder names placement 1"
    );
    // A steady tone is re-sent as often as the engine allows and no oftener: a pane's pictures
    // are at least 29 ms apart (33 ms less the early allowance), so at most 69 in a 2 s window.
    let before = transmitted(&tui.raw()).len();
    std::thread::sleep(Duration::from_secs(2));
    let sent = transmitted(&tui.raw()).len() - before;
    assert!(sent >= 3, "pictures stopped: {sent}");
    assert!(sent <= 69, "pictures came faster than 29 ms a pane: {sent}");
    // The pane's frame stays text around the picture.
    let text = tui.screen_text();
    assert!(
        text.contains("Visualizer · Scope") && text.contains("Now playing"),
        "{text}"
    );
    tui.quit();
}

/// Ghostty as it answered on a look run, at that run's size (83 by 26, cells of 19 by 42 pixels),
/// in the demo, whose TUI reaches no host of its own and follows the daemon's simulated host: the
/// pictures follow the daemon's frames for as long as the tab shows, and an arrow redraws the
/// title at once.
#[test]
#[ignore = "runs the real binary in a pty: make tui-harness"]
fn ghostty_in_the_demo_keeps_sending_pictures() {
    // Held, unused, so no rig case runs beside this one: its pictures' encoding in an unoptimised
    // build starves a rig's own capture of the time to keep its frames fresh.
    let _alone = Rig::new();
    let tui = Tui::start_with(83, 26, Responder::Ghostty, &["--demo"], &TRUECOLOR);
    tui.wait_ready();
    tui.send_keys("v");
    tui.wait_for_text("Visualizer · Studio");
    tui.wait_tap("the first picture", WAIT, |tap| {
        !transmitted(&tap.raw).is_empty()
    });
    // Two windows of 2 s each, the second well past the half second a pane with no frames
    // waits before it says so. Two panes at up to 30 pictures a second each; the unoptimised
    // build this runs encodes about 15 a second in all, a pane with no frames sends none. Counted
    // once a window has passed, as a scan of the bytes on every chunk would slow the tap's reading.
    for window in ["first", "second"] {
        let before = tui.raw().len();
        std::thread::sleep(Duration::from_secs(2));
        let sent = transmitted(&tui.raw()[before..]).len();
        assert!(sent >= 12, "{sent} pictures in the {window} 2 s");
    }
    let text = tui.screen_text();
    assert!(!text.contains("No frames"), "{text}");
    tui.send_keys("\x1b[C");
    tui.wait_for("the arrow answered", Duration::from_millis(300), |s| {
        s.contents().contains("Visualizer · Scope")
    });
    tui.quit();
}

#[test]
#[ignore = "runs the real binary in a pty: make tui-harness"]
fn probe_silence_draws_text_and_takes_keys() {
    let rig = Rig::new();
    let tui = rig.start_on(80, 24, "scope", Responder::None, "auto", &TRUECOLOR);
    tui.send_keys("v");
    tui.wait_for_text("Visualizer · Scope");
    tui.wait_for("braille drawn", WAIT, |s| {
        braille_rows(&s.contents()).len() >= 4
    });
    // The keys are answered at once: no late reply or probe thread holds them.
    tui.send_keys("\x1b[D");
    tui.wait_for("the arrow answered", Duration::from_millis(300), |s| {
        s.contents().contains("Visualizer · Studio")
    });
    assert!(transmitted(&tui.raw()).is_empty());
    assert_eq!(tui.with_screen(placeholder_cells), 0);
    tui.quit();
}

#[test]
#[ignore = "runs the real binary in a pty: make tui-harness"]
fn sixel_terminal_draws_text() {
    let rig = Rig::new();
    let tui = rig.start_on(80, 24, "scope", Responder::Sixel, "auto", &TRUECOLOR);
    tui.send_keys("v");
    tui.wait_for_text("Visualizer · Scope");
    tui.wait_for("braille drawn", WAIT, |s| {
        braille_rows(&s.contents()).len() >= 4
    });
    assert!(transmitted(&tui.raw()).is_empty());
    assert_eq!(tui.sixel_count(), 0, "a sixel picture for the visualizer");
    tui.quit();
}
