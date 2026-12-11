// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The computer's tube stage in the real TUI, over the demo daemon's simulated host: the strip's
//! Tube stop, the tone screen's Tube panel, and a change that goes through the daemon and comes
//! back in the view.

use crate::harness::*;
use crate::tap::*;

/// The sizes of the cases: the smallest terminal and a wide, tall one.
const SIZES: [(u16, u16); 2] = [(80, 24), (120, 36)];

/// The tone screen's computer side with the keys in the Tube panel: the panel follows EQ,
/// Loudness and Space in the chain's order.
fn in_tube_panel(cols: u16, rows: u16) -> Tui {
    let tui = Tui::start(cols, rows, Responder::None);
    tui.wait_ready();
    tui.send_keys("C");
    tui.wait_for_text("Space");
    tui.send_keys("e");
    tui.wait_for("the tone screen, drawn whole", WAIT, |s| {
        let text = s.contents();
        text.contains("┏ EQ") && text.contains("Esc strip") && !text.contains("tui --join")
    });
    for panel in ["┏ Loudness", "┏ Space", "┏ Tube"] {
        tui.send_keys("\t");
        tui.wait_for(panel, WAIT, |s| s.contents().contains(panel));
    }
    tui
}

fn has(tui: &Tui, needle: &str) -> bool {
    tui.screen_text().contains(needle)
}

/// The tube number the Tubes row says (`no. 1`), once it says one.
fn number_of(tui: &Tui) -> String {
    let text = tui.screen_text();
    let at = text.find("no. ").expect("the Tubes row names the number");
    let rest = &text[at..];
    let end = rest.find(" \u{b7}").expect("a dot ends the number");
    rest[..end].to_string()
}

#[test]
#[ignore = "runs the real binary in a pty: make tui-harness"]
fn the_strip_has_a_tube_stop_before_bypass_and_the_panel_opens_on_it() {
    for (cols, rows) in SIZES {
        let tui = in_tube_panel(cols, rows);
        let text = tui.screen_text();
        let tube = text.find("Tube ").expect("the strip's stop");
        let bypass = text.find("Bypass ").expect("the bypass stop");
        assert!(tube < bypass, "{cols}x{rows}: Tube before Bypass:\n{text}");
        assert!(has(&tui, "Voicing"), "{cols}x{rows}:\n{text}");
        assert!(has(&tui, "Sag"), "{cols}x{rows}:\n{text}");
        assert!(has(&tui, "Load"), "{cols}x{rows}: a folded group:\n{text}");
        // the raw constants stay off the screen
        assert!(!has(&tui, "t_sag") && !has(&tui, "bias"), "{text}");
        tui.quit();
    }
}

#[test]
#[ignore = "runs the real binary in a pty: make tui-harness"]
fn space_turns_the_tube_on_through_the_daemon_and_the_strip_says_so() {
    for (cols, rows) in SIZES {
        let tui = in_tube_panel(cols, rows);
        assert!(has(&tui, "Tube ○"), "{}", tui.screen_text());
        tui.send_keys(" ");
        tui.wait_for("on in the view", WAIT, |s| s.contents().contains("Tube ●"));
        tui.wait_for_text("‹ on ›");
        tui.send_keys(" ");
        tui.wait_for("off again", WAIT, |s| s.contents().contains("Tube ○"));
        tui.quit();
    }
}

#[test]
#[ignore = "runs the real binary in a pty: make tui-harness"]
fn the_bypass_panel_names_the_tube_it_holds() {
    for (cols, rows) in SIZES {
        let tui = in_tube_panel(cols, rows);
        tui.send_keys(" ");
        tui.wait_for("the tube on", WAIT, |s| s.contents().contains("Tube ●"));
        tui.send_keys("f");
        tui.wait_for("the bypass on", WAIT, |s| s.contents().contains("Bypass ●"));
        tui.send_keys("\t");
        tui.wait_for("the Bypass panel", WAIT, |s| {
            s.contents().contains("┏ Bypass")
        });
        tui.wait_for("the held tube named", WAIT, |s| {
            s.contents()
                .lines()
                .any(|row| row.contains("Brings back") && row.contains("Tube"))
        });
        tui.quit();
    }
}

#[test]
#[ignore = "runs the real binary in a pty: make tui-harness"]
fn a_voicing_change_comes_back_in_the_view_and_the_title() {
    let tui = in_tube_panel(80, 24);
    assert!(has(&tui, "Tube · OTL"), "{}", tui.screen_text());
    tui.send_keys("\x1b[B");
    tui.wait_for("the cursor on Voicing", WAIT, |s| {
        s.contents().contains("▶ Voicing")
    });
    tui.send_keys("\x1b[C");
    tui.wait_for("Hybrid playing", WAIT, |s| {
        s.contents().contains("Tube · Hybrid")
    });
    tui.send_keys("\x1b[D");
    tui.wait_for("OTL back", WAIT, |s| s.contents().contains("Tube · OTL"));
    tui.quit();
}

#[test]
#[ignore = "runs the real binary in a pty: make tui-harness"]
fn a_knob_steps_by_its_step_and_comes_back_as_exactly_that() {
    let tui = in_tube_panel(80, 24);
    // Amount is the fourth row
    tui.send_keys("\x1b[B\x1b[B\x1b[B");
    tui.wait_for("the cursor on Amount", WAIT, |s| {
        s.contents().contains("▶ Amount")
    });
    tui.wait_for_text("‹ 0 dB");
    tui.send_keys("\x1b[C");
    tui.wait_for("one dB up", WAIT, |s| s.contents().contains("‹ +1 dB"));
    // each step is taken from the value the view shows: wait for it between the two
    tui.send_keys("\x1b[D");
    tui.wait_for("back at zero", WAIT, |s| s.contents().contains("‹ 0 dB"));
    tui.send_keys("\x1b[D");
    tui.wait_for("below zero is cleaner", WAIT, |s| {
        let text = s.contents();
        text.contains("‹ −1 dB") && text.contains("cleaner")
    });
    tui.quit();
}

#[test]
#[ignore = "runs the real binary in a pty: make tui-harness"]
fn r_rolls_a_new_tube_number() {
    let tui = in_tube_panel(80, 24);
    let before = number_of(&tui);
    tui.send_keys("R");
    tui.wait_for("another tube number", WAIT, |s| {
        let text = s.contents();
        text.contains("no. ") && !text.contains(&format!("{before} \u{b7}"))
    });
    tui.quit();
}

#[test]
#[ignore = "runs the real binary in a pty: make tui-harness"]
fn enter_on_tubes_types_a_tube_number_and_it_comes_back_in_the_view() {
    let tui = in_tube_panel(80, 24);
    // Tubes is the third row
    tui.send_keys("\x1b[B\x1b[B");
    tui.wait_for("the cursor on Tubes", WAIT, |s| {
        s.contents().contains("▶ Tubes")
    });
    tui.send_keys("\r");
    tui.wait_for("the edit line", WAIT, |s| {
        s.contents().contains("Enter writes")
    });
    tui.send_keys("70000\r");
    tui.wait_for("the refusal with the range", WAIT, |s| {
        s.contents().contains("a whole number from 0 to 65535")
    });
    tui.send_keys("\x7f\x7f\x7f\x7f\x7f4242\r");
    tui.wait_for("the number 4242", WAIT, |s| {
        s.contents().contains("no. 4242")
    });
    tui.quit();
}

#[test]
#[ignore = "runs the real binary in a pty: make tui-harness"]
fn enter_opens_a_fold_in_place_and_the_panel_scrolls_to_the_row() {
    let tui = in_tube_panel(80, 24);
    // Load is the eighth row
    tui.send_keys("\x1b[B\x1b[B\x1b[B\x1b[B\x1b[B\x1b[B\x1b[B");
    tui.wait_for("the cursor on Load", WAIT, |s| {
        s.contents().contains("▶ ▸ Load")
    });
    tui.send_keys("\r");
    tui.wait_for("the Load rows", WAIT, |s| {
        let text = s.contents();
        text.contains("▾ Load") && text.contains("Preset")
    });
    // down through the group scrolls the panel; the title says what is above
    tui.send_keys("\x1b[B\x1b[B\x1b[B\x1b[B\x1b[B");
    tui.wait_for("the Peak row and a scrolled title", WAIT, |s| {
        let text = s.contents();
        text.contains("▶   Peak") && text.contains("more ↑")
    });
    tui.quit();
}

/// The device screen's Tone pane has a Tube row, and `T` opens the Tube panel from there.
#[test]
#[ignore = "runs the real binary in a pty: make tui-harness"]
fn t_opens_the_tube_panel_from_the_device_screen_whose_pane_has_a_tube_row() {
    let (cols, rows) = (120, 36);
    let tui = Tui::start(cols, rows, Responder::None);
    tui.wait_ready();
    tui.send_keys("C");
    tui.wait_for("the Tube row of the Tone pane", WAIT, |s| {
        s.contents().contains("Tube      ‹ ")
    });
    assert!(!has(&tui, "┏ Tube"), "{}", tui.screen_text());
    tui.send_keys("T");
    tui.wait_for("the Tube panel", WAIT, |s| s.contents().contains("┏ Tube"));
    tui.send_keys("T");
    tui.wait_for("back on the strip", WAIT, |s| {
        s.contents().contains("┌ Tube")
    });
    tui.quit();
}
