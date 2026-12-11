// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The Tube panel and the strip's Tube stop, against the approved mockup (option B): the
//! essentials, the two folds, the reserve said once, the side box from 120 columns.

use super::stages::stages_app;
use super::*;
use crate::tui::app::{Space, Stage, TubeRow};
use svolder_host::eq::ChainLevels;
use svolder_host::eq::levels::db_word;
use svolder_host::eq::tube::TubeVoicing;

/// An app with the Tube panel open and the stage on, as a loaded chain says it.
fn tube_app() -> App {
    let mut app = stages_app(Space::Crossfeed, Stage::Tube);
    let eq = app.host.computer.eq.as_mut().expect("a view");
    eq.tube.on = true;
    eq.tube.loaded = true;
    eq.tube.reserve_db = 4.5;
    // the parts add up: EQ -7.8, Space -3.1 and the tube's -4.5 are -15.4 in all
    eq.levels = Some(ChainLevels::of(true, -7.8, -3.1, -15.4, false).with_tube(-4.5));
    app
}

fn go_to(app: &mut App, row: TubeRow) {
    for _ in 0..20 {
        let stops = app.tube_stops();
        let from = stops.iter().position(|r| ToneRow::Tube(*r) == app.tone.row);
        let to = stops
            .iter()
            .position(|r| *r == row)
            .expect("the row is shown");
        match from.map(|from| to.cmp(&from)) {
            Some(std::cmp::Ordering::Equal) => return,
            Some(std::cmp::Ordering::Less) => keyed(app, &[KeyCode::Up]),
            _ => keyed(app, &[KeyCode::Down]),
        }
    }
    panic!("never reached {row:?}");
}

/// 80x24: the strip's Tube stop with the reserve, the seven essentials, the two folded groups.
#[test]
fn at_80_by_24_the_tube_panel_is_the_mockups() {
    let rows = rows_of(&tube_app(), 80, 24);
    assert_eq!(
        rows[11].trim_end(),
        " EQ ● −7.8 │ Loudness ● 60 % │ Space ● −3.1 │ Tube ● −4.5 │ Bypass ○ │ all −15.4"
    );
    assert!(
        rows[12].starts_with("┏ Tube · OTL ━") && rows[12].ends_with("━ reserve 4.5 dB ┓"),
        "{}",
        rows[12]
    );
    let wanted = [
        "▶ Tube       ‹ on ›  the chain plays 4.5 dB lower: room for its peaks",
        "  Voicing    ‹ OTL ›  Modern OTL",
        "  Tubes      ‹ 6N1P into 6N6P ›  no. 1 · Enter types · R rolls",
        "  Amount     ‹ 0 dB ›  ████░░░░░░  as measured",
        "  Even/odd   ‹ 50 % ›  █████░░░░░  H3 ◂ ▸ H2",
        "  Warmth     ‹ 0 % ›  ░░░░░░░░░░  top end untouched",
        "  Sag        ‹ 15 % ›  █░░░░░░░░░",
        "  ▸ Load",
        "  ▸ Imperfections",
    ];
    for (at, want) in wanted.into_iter().enumerate() {
        assert!(rows[13 + at].contains(want), "{at}: {}", rows[13 + at]);
    }
    assert!(rows[13 + 7].contains("300 Ω headphone · amp 30 Ω · bloom +0.3 dB at 70 Hz"));
    assert!(rows[13 + 8].contains("realistic · noise floor off"));
    assert_eq!(
        rows[22],
        "┗ ↑↓ row · ←→ change · Enter open · R roll · 0 stock · ␣ on/off · Esc strip ━━━┛"
    );
    // the raw constants stay off the screen
    for word in ["t_sag", "t_heat", "bias", "recovery"] {
        assert!(!rows.iter().any(|row| row.contains(word)), "{word}");
    }
    crate::tui::test_support::assert_usage_md_shows_trimmed(&rows[11..23], "Tube panel");
}

/// The Tube stop shows the reserve while the stage is loaded, on or off, and nothing before it is.
#[test]
fn the_strips_tube_stop_says_the_reserve_on_or_off_and_nothing_before_it_loads() {
    let mut app = tube_app();
    app.host.computer.eq.as_mut().unwrap().tube.on = false;
    let rows = rows_of(&app, 80, 24);
    assert!(rows[11].contains("Tube ○ −4.5 │ Bypass"), "{}", rows[11]);
    app.host
        .computer
        .eq
        .as_mut()
        .unwrap()
        .levels
        .as_mut()
        .unwrap()
        .tube_db = 0.0;
    let rows = rows_of(&app, 80, 24);
    assert!(rows[11].contains("Tube ○ │ Bypass"), "{}", rows[11]);
}

/// While the node is not loaded the chain pays nothing: the title says 0.0 dB and the note says
/// what setting the stage up will cost. Loaded, the title and the note say what it holds.
#[test]
fn the_reserve_is_what_the_chain_pays_now_in_both_states() {
    let mut app = tube_app();
    let rows = rows_of(&app, 120, 24);
    assert!(rows[12].ends_with("━ reserve 4.5 dB ┓"), "{}", rows[12]);
    assert!(
        rows[13].contains("the chain plays 4.5 dB lower: room for its peaks"),
        "{}",
        rows[13]
    );
    let eq = app.host.computer.eq.as_mut().unwrap();
    eq.tube.on = false;
    eq.tube.loaded = false;
    eq.tube.reserve_db = 0.0;
    let rows = rows_of(&app, 120, 24);
    assert!(rows[12].contains("reserve 0.0 dB"), "{}", rows[12]);
    assert!(
        rows[13].contains("turning it on lowers the chain 4.5 dB"),
        "{}",
        rows[13]
    );
}

/// From 100 columns the Space stop keeps its mode word; under it the word goes.
#[test]
fn the_space_stop_drops_its_word_under_100_columns() {
    let app = tube_app();
    assert!(
        rows_of(&app, 99, 24)[11].contains("Space ● −3.1"),
        "{}",
        rows_of(&app, 99, 24)[11]
    );
    let at_100 = &rows_of(&app, 100, 24)[11];
    assert!(at_100.contains("Space ● crossfeed −3.1"), "{at_100}");
}

/// A fold opened in place pushes the rows below it down, and the title says what scrolled away.
#[test]
fn an_open_fold_scrolls_the_panel_and_the_title_counts_the_rows() {
    let mut app = tube_app();
    go_to(&mut app, TubeRow::Load);
    keyed(&mut app, &[KeyCode::Enter]);
    let rows = rows_of(&app, 80, 24);
    assert!(holds(&rows, "▶ ▾ Load"), "{rows:#?}");
    assert!(
        holds(&rows, "bloom +0.3 dB at 70 Hz · Enter folds"),
        "{rows:#?}"
    );
    assert!(
        rows[12].contains("more ↑") && rows[12].contains("more ↓"),
        "{}",
        rows[12]
    );
    go_to(&mut app, TubeRow::Peak);
    let rows = rows_of(&app, 80, 24);
    assert!(rows[12].contains("more ↑"), "{}", rows[12]);
    assert!(rows.iter().any(|row| row.contains("▶   Peak")));
    assert!(rows.iter().any(|row| row.contains("Headphone")));
    go_to(&mut app, TubeRow::AmpOut);
    let rows = rows_of(&app, 80, 24);
    assert!(
        rows.iter()
            .any(|row| row.contains("▶   Amp's out") && row.contains("OTL 25 to 120 Ω")),
        "{rows:#?}"
    );
}

/// From 120 columns the load's curve is drawn in a side box, with the bloom in words.
#[test]
fn from_120_columns_a_side_box_draws_the_loads_curve() {
    let rows = rows_of(&tube_app(), 120, 40);
    assert!(rows.iter().any(|row| row.contains("The load's curve")));
    assert!(
        rows.iter()
            .any(|row| row.contains("bloom +0.3 dB at 70 Hz") && row.contains('│')),
        "{rows:#?}"
    );
    let narrow = rows_of(&tube_app(), 100, 30);
    assert!(!narrow.iter().any(|row| row.contains("The load's curve")));
}

/// Every palette at every depth draws the panel whole, the focused row standing out.
#[test]
fn every_theme_draws_the_panel() {
    for palette in ["amber", "ice", "red", "neon"] {
        for depth in [
            ColorDepth::TrueColor,
            ColorDepth::Ansi256,
            ColorDepth::Ansi16,
        ] {
            let theme = theme_for(palette, depth);
            let buffer = frame_with_theme(&tube_app(), 80, 24, &theme);
            let rows = text(&buffer);
            assert!(
                rows.iter().any(|row| row.contains("▶ Tube")),
                "{palette} at {depth:?}"
            );
        }
    }
}

/// The strip at `width`, as the row that holds the stops.
fn strip_at(app: &App, width: u16) -> String {
    let height = if width >= 120 { 40 } else { 24 };
    let rows = rows_of(app, width, height);
    rows.iter()
        .find(|row| row.starts_with(" EQ "))
        .expect("a strip")
        .trim_end()
        .to_string()
}

/// A chain with every stage on and two-digit levels: the strip fits every width, and a total that
/// shows is whole.
#[test]
fn the_strip_fits_every_width_with_every_stage_on_and_two_digit_levels() {
    for space in [Space::Crossfeed, Space::Speakers] {
        for (loudness, climb) in [(60.0, None), (100.0, None), (100.0, Some(-17.8))] {
            let mut app = tube_app();
            app.host.computer.eq = {
                let mut eq = app.host.computer.eq.take().expect("a view");
                let space_db = match space {
                    Space::Speakers => -7.0,
                    _ => -3.1,
                };
                eq.loudness.as_mut().expect("loudness").strength_pct = loudness;
                let mut levels =
                    ChainLevels::of(true, -17.8, space_db, -23.5, false).with_tube(-4.5);
                if let Some(to) = climb {
                    levels.climb_to_db = Some(to);
                    levels.words = format!("climbing to {} dB", db_word(to));
                }
                eq.levels = Some(levels);
                Some(eq)
            };
            for width in [80, 99, 100, 120] {
                let line = strip_at(&app, width);
                let cells = crate::tui::widgets::text::cells(&line);
                assert!(
                    cells <= usize::from(width),
                    "{space:?} {loudness} {climb:?} {width}: {cells} {line}"
                );
                let whole = match climb {
                    Some(_) => line.ends_with("climbing to −17.8 dB") || line.ends_with("Bypass ○"),
                    None => {
                        line.ends_with("−23.5 dB in all")
                            || line.ends_with("all −23.5 dB")
                            || line.ends_with("all −23.5")
                            || line.ends_with("Bypass ○")
                    }
                };
                assert!(whole, "{space:?} {loudness} {climb:?} {width}: {line}");
            }
        }
    }
}

/// A value set elsewhere reads as the knobs' table writes it, not by the key step: the
/// decimals of its `places`, the unit, and the zero word for the noise floor.
#[test]
fn values_off_the_key_step_read_as_the_knobs_table_writes_them() {
    let mut app = tube_app();
    {
        let settings = &mut app.host.computer.eq.as_mut().unwrap().tube.settings;
        settings.knobs_mut().amount_db = 2.5;
        settings.load.rating_ohm = 32.5;
    }
    let rows = rows_of(&app, 80, 24);
    assert!(
        holds(&rows, "Amount     \u{2039} +2.5 dB \u{203a}"),
        "{rows:#?}"
    );
    assert!(
        holds(&rows, "32.5 \u{3a9} headphone \u{b7} amp 30 \u{3a9}"),
        "{rows:#?}"
    );
    {
        let settings = &mut app.host.computer.eq.as_mut().unwrap().tube.settings;
        settings.voicing = TubeVoicing::from_index(1);
        settings.knobs_mut().zout = 1.0;
    }
    let rows = rows_of(&app, 80, 24);
    assert!(holds(&rows, "amp 1 \u{3a9} \u{b7}"), "{rows:#?}");
    go_to(&mut app, TubeRow::Imperfections);
    keyed(&mut app, &[KeyCode::Enter]);
    let rows = rows_of(&app, 80, 40);
    let noise = rows
        .iter()
        .find(|row| row.contains("Noise floor"))
        .expect("the noise row");
    assert!(noise.contains("\u{2039} off \u{203a}"), "{noise}");
    assert!(!noise.contains("off \u{b7}"), "{noise}");
}

/// Every voicing with no named preset at its stock knobs reads `Stock`, and `your own` once a
/// knob moved.
#[test]
fn the_other_voicings_at_stock_read_stock() {
    for (at, label) in [(1, "Hybrid"), (2, "SET"), (3, "Push-pull")] {
        let mut app = tube_app();
        app.host.computer.eq.as_mut().unwrap().tube.settings.voicing = TubeVoicing::from_index(at);
        let rows = rows_of(&app, 80, 24);
        let want = format!("\u{2039} {label} \u{203a}  Stock \u{b7} 0 back to stock");
        assert!(holds(&rows, &want), "{label}: {rows:#?}");
        app.host
            .computer
            .eq
            .as_mut()
            .unwrap()
            .tube
            .settings
            .knobs_mut()
            .even += 7.0;
        let rows = rows_of(&app, 80, 24);
        assert!(
            holds(&rows, "your own \u{b7} 0 back to stock"),
            "{label}: {rows:#?}"
        );
    }
}

/// The Imperfections fold says what the shared rule says: the same state, the same words.
#[test]
fn the_imperfections_fold_says_the_shared_words() {
    let mut app = tube_app();
    {
        let i = &mut app
            .host
            .computer
            .eq
            .as_mut()
            .unwrap()
            .tube
            .settings
            .imperfections;
        (i.grid, i.heat, i.mismatch, i.drift, i.noise) = (0.0, 0.0, 0.0, 0.0, 40.0);
    }
    let rows = rows_of(&app, 80, 24);
    assert!(holds(&rows, "none \u{b7} noise floor 40 %"), "{rows:#?}");
    app.host
        .computer
        .eq
        .as_mut()
        .unwrap()
        .tube
        .settings
        .imperfections
        .heat = 50.0;
    assert!(holds(
        &rows_of(&app, 80, 24),
        "adjusted \u{b7} noise floor 40 %"
    ));
}

/// The Tubes row's edit line says what it types: `no.`, then the number, in single spacing.
#[test]
fn the_tubes_edit_line_says_no_and_keeps_single_spacing() {
    let mut app = tube_app();
    go_to(&mut app, TubeRow::Tubes);
    keyed(&mut app, &[KeyCode::Enter]);
    let rows = rows_of(&app, 80, 24);
    assert!(
        holds(&rows, "Tubes      no. [1]  Enter writes \u{b7} Esc cancels"),
        "{rows:#?}"
    );
}
