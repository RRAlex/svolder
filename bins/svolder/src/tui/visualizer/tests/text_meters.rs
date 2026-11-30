// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The tests of the text Meters mode.

use ratatui::buffer::Buffer;
use ratatui::layout::Rect;
use ratatui::style::{Color, Modifier};
use svolder_host::vu::Reference;
use svolder_ipc::{ColorDepth, MeterGlow, TuiConfig};

use crate::tui::host::vu::Channel;
use crate::tui::theme::{Rgb, Role, Theme};
use crate::tui::visualizer::palette::{FaceLight, VisPalette};
use crate::tui::visualizer::text::meters::{draw, layout};

fn theme(name: &str, depth: ColorDepth, mono: bool) -> Theme {
    let config = TuiConfig {
        palette: name.into(),
        ..TuiConfig::default()
    };
    Theme::from_config(&config, mono, depth)
}

fn pal(name: &str) -> VisPalette {
    VisPalette::of(&theme(name, ColorDepth::TrueColor, false))
}

/// The channel a needle reading `vu` shows.
fn channel(vu: f64, lit: bool) -> Channel {
    let ratio = 10f64.powf(vu / 20.0);
    let deflection = ((ratio - 0.1) / (10f64.powf(3.0 / 20.0) - 0.1)).clamp(0.0, 1.0);
    Channel {
        ratio,
        deflection,
        lit,
    }
}

fn render(
    cols: u16,
    rows: u16,
    needles: [Option<Channel>; 2],
    glow: MeterGlow,
    pal: &VisPalette,
) -> Buffer {
    let area = Rect::new(0, 0, cols, rows);
    let mut buf = Buffer::empty(area);
    draw(&mut buf, area, needles, Reference::default(), glow, pal);
    buf
}

fn row_text(buf: &Buffer, row: u16) -> String {
    (0..buf.area.width)
        .map(|col| buf[(col, row)].symbol().to_string())
        .collect()
}

fn rgb(c: Rgb) -> Color {
    Color::Rgb(c.0, c.1, c.2)
}

fn braille(buf: &Buffer, col: u16, row: u16) -> bool {
    buf[(col, row)]
        .symbol()
        .chars()
        .next()
        .is_some_and(|c| ('\u{2801}'..='\u{28ff}').contains(&c))
}

/// The dot position on the 80-column face (36 x 9 cells) at deflection `f`, radius `r`.
fn at(f: f64, r: f64) -> (f64, f64) {
    let a = (-50.0 + 100.0 * f).to_radians();
    (36.0 + a.sin() * r, 46.0 - a.cos() * r)
}

fn deflect(vu: f64) -> f64 {
    (10f64.powf(vu / 20.0) - 0.1) / (10f64.powf(3.0 / 20.0) - 0.1)
}

/// The buffer cell (column, row) of the left face holding dot (x, y).
fn cell_of(x: f64, y: f64) -> (u16, u16) {
    (1 + (x / 2.0).floor() as u16, 1 + (y / 4.0).floor() as u16)
}

#[test]
fn meters_face_rows_without_spare_rows() {
    let p = pal("amber");
    let needles = [Some(channel(-5.0, false)), Some(channel(2.0, true))];
    let buf = render(78, 14, needles, MeterGlow::Filament, &p);
    let edge = |l: &str, r: &str| format!("{l}{}{r}  {l}{}{r}", "─".repeat(36), "─".repeat(36));
    assert_eq!(row_text(&buf, 0), edge("╭", "╮"));
    assert_eq!(row_text(&buf, 10), edge("╰", "╯"));
    for row in 1..=9 {
        let text = row_text(&buf, row);
        let chars: Vec<char> = text.chars().collect();
        for col in [0, 37, 40, 77] {
            assert_eq!(chars[col], '│', "row {row} col {col}");
        }
        assert_eq!(&text.chars().skip(38).take(2).collect::<String>(), "  ");
    }
    let lamp = |k: &str, read: &str| format!(" {k}  ● PEAK{read:>26}  ");
    assert_eq!(
        row_text(&buf, 11),
        format!("{}  {}", lamp("L", "-5.0"), lamp("R", "+2.0"))
    );
    assert_eq!(row_text(&buf, 12), " ".repeat(78));
    assert_eq!(
        row_text(&buf, 13),
        format!(
            "{:<78}",
            " 0 VU = −18 dBFS  [ − ] [ + ]      g  glow: filament "
        )
    );
    // the face captions sit on face row 7, centred
    let caption: String = (16..22).map(|c| buf[(c, 8)].symbol().to_string()).collect();
    assert_eq!(caption, "L · VU");
    // the lit lamp is alert, the dark one dim, the reference words dim and the keys accent
    assert_eq!(buf[(5, 11)].fg, rgb(p.dim()));
    assert_eq!(buf[(45, 11)].fg, rgb(p.alert()));
    assert_eq!(buf[(1, 13)].fg, rgb(p.dim()));
    assert_eq!(buf[(20, 13)].fg, rgb(p.left()));
    assert_eq!(buf[(0, 0)].fg, rgb(p.dim()));
    // a reference move shows in the copy
    let area = Rect::new(0, 0, 78, 14);
    let mut moved = Buffer::empty(area);
    draw(
        &mut moved,
        area,
        needles,
        Reference::new(-12),
        MeterGlow::Subtle,
        &p,
    );
    assert!(row_text(&moved, 13).starts_with(" 0 VU = −12 dBFS"));
    assert!(row_text(&moved, 13).contains("glow: subtle   "));
    // the reading below -20 says so
    let low = render(
        78,
        14,
        [Some(channel(-40.0, false)), None],
        MeterGlow::Subtle,
        &p,
    );
    assert!(row_text(&low, 11).contains("< -20"));
}

#[test]
fn red_only_in_0_to_plus3() {
    let p = pal("amber");
    let needles = [Some(channel(1.0, false)), Some(channel(-8.0, false))];
    let buf = render(78, 14, needles, MeterGlow::Subtle, &p);
    let zero_col = (at(deflect(0.0), 38.0).0 / 2.0).floor() as u16;
    let mut alert_cells = 0;
    for row in 1..=9 {
        for (face, first) in [(0u16, 1u16), (1, 41)] {
            for col in first..first + 36 {
                if buf[(col, row)].fg == rgb(p.alert()) && braille(&buf, col, row) {
                    alert_cells += 1;
                    assert!(
                        col - first >= zero_col,
                        "face {face}: alert at col {} left of the 0 VU tick",
                        col - first
                    );
                }
            }
        }
    }
    assert!(alert_cells > 8, "the 0..+3 zone is drawn in alert");
    // the +3 label is alert, the -20 label is not
    assert_eq!(
        row_text(&buf, 5)
            .chars()
            .skip(35)
            .take(2)
            .collect::<String>(),
        "+3"
    );
    assert_eq!(buf[(35, 5)].fg, rgb(p.alert()));
    assert_eq!(
        row_text(&buf, 5)
            .chars()
            .skip(1)
            .take(3)
            .collect::<String>(),
        "-20"
    );
    assert_ne!(buf[(1, 5)].fg, rgb(p.alert()));
}

#[test]
fn needle_at_0vu_points_at_the_0_tick() {
    let p = pal("amber");
    let f = deflect(0.0);
    // three collinear points along the 0 VU angle (smaller radii share the caption's or the baseline's cell)
    let cells: Vec<(u16, u16)> = [22.0, 26.0, 30.0]
        .iter()
        .map(|&r| {
            let (x, y) = at(f, r);
            cell_of(x, y)
        })
        .collect();
    let on = render(
        78,
        14,
        [Some(channel(0.0, false)), None],
        MeterGlow::Filament,
        &p,
    );
    let rest = render(78, 14, [None, None], MeterGlow::Filament, &p);
    for &(col, row) in &cells {
        assert!(braille(&on, col, row), "the needle crosses ({col},{row})");
        assert!(!braille(&rest, col, row), "({col},{row}) is lit at rest");
    }
    let (col, row) = cells[1];
    // a needle at -5 VU does not cross that cell
    let low = render(
        78,
        14,
        [Some(channel(-5.0, false)), None],
        MeterGlow::Filament,
        &p,
    );
    assert!(!braille(&low, col, row));
}

#[test]
fn red_preset_scale_is_cream() {
    let p = pal("red");
    assert_ne!(p.scale(), p.alert());
    let buf = render(
        78,
        14,
        [Some(channel(-8.0, false)), None],
        MeterGlow::Filament,
        &p,
    );
    // the arc's left end and the -20 label are cream, the zone stays alert
    let (x, y) = at(0.0, 38.0);
    let (col, row) = cell_of(x, y);
    assert!(braille(&buf, col, row));
    assert_eq!(buf[(col, row)].fg, rgb(p.scale()));
    assert_eq!(buf[(1, 5)].symbol(), "-");
    assert_eq!(buf[(1, 5)].fg, rgb(p.scale_label()));
    assert_eq!(buf[(35, 5)].fg, rgb(p.alert()));
    let (zx, zy) = at(0.9, 37.5);
    let (zc, zr) = cell_of(zx, zy);
    assert_eq!(buf[(zc, zr)].fg, rgb(p.alert()));
}

#[test]
fn backlight_paints_the_face() {
    let p = pal("amber");
    let needles = [Some(channel(-8.0, false)), None];
    let back = render(78, 14, needles, MeterGlow::Backlight, &p);
    let bg = rgb(p.face(FaceLight::Backlight).unwrap());
    for row in 1..=9 {
        for col in (1..37).chain(41..77) {
            assert_eq!(back[(col, row)].bg, bg, "({col},{row})");
        }
    }
    // the borders and the rows under the faces stay unpainted
    assert_eq!(back[(0, 3)].bg, Color::Reset);
    assert_eq!(back[(10, 12)].bg, Color::Reset);
    // the scale and its labels are inked, the zone stays alert
    assert_eq!(back[(1, 5)].fg, rgb(p.backlight_ink()));
    assert_eq!(back[(35, 5)].fg, rgb(p.alert()));
    let subtle = render(78, 14, needles, MeterGlow::Subtle, &p);
    let sb = rgb(p.face(FaceLight::Subtle).unwrap());
    assert_eq!(subtle[(20, 2)].bg, sb);
    assert_eq!(subtle[(1, 5)].fg, rgb(p.scale_label()));
}

#[test]
fn filament_paints_no_face() {
    let p = pal("amber");
    let buf = render(
        78,
        14,
        [Some(channel(-8.0, false)), None],
        MeterGlow::Filament,
        &p,
    );
    assert!(row_text(&buf, 0).starts_with('╭'));
    for row in 0..14 {
        for col in 0..78 {
            assert_eq!(buf[(col, row)].bg, Color::Reset, "({col},{row})");
        }
    }
}

#[test]
fn no_capture_needles_at_rest() {
    let p = pal("amber");
    let none = render(78, 14, [None, None], MeterGlow::Subtle, &p);
    let rest = render(
        78,
        14,
        [Some(channel(-60.0, false)), Some(channel(-60.0, false))],
        MeterGlow::Subtle,
        &p,
    );
    assert_eq!(none, rest);
    let lamp = row_text(&none, 11);
    assert!(lamp.contains("PEAK") && lamp.matches("< -20").count() == 2);
    assert_eq!(none[(5, 11)].fg, rgb(p.dim()));
    // nothing crosses the cell the 0 VU needle would
    let (x, y) = at(deflect(0.0), 22.0);
    let (col, row) = cell_of(x, y);
    assert!(!braille(&none, col, row));
}

#[test]
fn face_scales_in_the_tall_tier() {
    let p = pal("amber");
    let needles = [Some(channel(1.0, false)), Some(channel(-3.0, true))];
    let buf = render(150, 23, needles, MeterGlow::Filament, &p);
    // 72 x 18 faces: the boxes are 74 wide with a gap of 2
    let chars = |row: u16| row_text(&buf, row).chars().collect::<Vec<_>>();
    assert_eq!(
        (chars(0)[0], chars(0)[73], chars(0)[76], chars(0)[149]),
        ('╭', '╮', '╭', '╮')
    );
    assert_eq!(chars(19)[0], '╰');
    assert_eq!(chars(18)[0], '│');
    assert!(row_text(&buf, 20).starts_with(" L  ● PEAK"));
    assert!(row_text(&buf, 22).starts_with(" 0 VU = −18 dBFS"));
    let caption: String = (34..40)
        .map(|c| buf[(c, 17)].symbol().to_string())
        .collect();
    assert_eq!(caption, "L · VU");

    let zone = (1..73)
        .flat_map(|c| (1..19).map(move |r| (c, r)))
        .filter(|&(c, r)| buf[(c, r)].fg == rgb(p.alert()) && braille(&buf, c, r))
        .count();
    assert!(zone > 30, "the zone grows with the face");
    // a short, wide pane shrinks the face to fit: 14 rows leave 9 face rows
    let short = render(150, 14, needles, MeterGlow::Filament, &p);
    assert_eq!(short[(0, 10)].symbol(), "╰");
    assert!(row_text(&short, 11).starts_with(" L  ● PEAK"));
    assert!(row_text(&short, 13).starts_with(" 0 VU = −18 dBFS"));
    // a 100-column pane centres two 48-wide boxes
    let mid = render(100, 16, needles, MeterGlow::Filament, &p);
    assert_eq!(mid[(1, 0)].symbol(), "╭");
    assert_eq!(mid[(48, 0)].symbol(), "╮");
}

#[test]
fn meters_monochrome_reads_by_glyph() {
    let p = VisPalette::of(&theme("amber", ColorDepth::TrueColor, true));
    let buf = render(
        78,
        14,
        [Some(channel(2.0, true)), Some(channel(-8.0, false))],
        MeterGlow::Backlight,
        &p,
    );
    for row in 0..14 {
        for col in 0..78 {
            let cell = &buf[(col, row)];
            assert_eq!(
                (cell.fg, cell.bg),
                (Color::Reset, Color::Reset),
                "({col},{row})"
            );
        }
    }
    let lamp = row_text(&buf, 11);
    assert!(lamp.contains("● PEAK") && lamp.contains("○ PEAK"));
    assert!(row_text(&buf, 5).contains("+3"));
}

#[test]
fn meters_at_16_colours_use_roles() {
    for name in ["amber", "ice", "red", "neon"] {
        let p = VisPalette::of(&theme(name, ColorDepth::Ansi16, false));
        let dim = p.role_style(Role::Dim);
        let text = p.role_style(Role::Text);
        let key = p.role_style(Role::KeyHint);
        assert!(dim.add_modifier.contains(Modifier::DIM), "{name}");
        // the left lamp is lit, the right one dark
        let needles = [Some(channel(1.0, true)), Some(channel(-8.0, false))];
        let buf = render(78, 14, needles, MeterGlow::Filament, &p);
        // the box, the names, the dark lamp and the reference words are the Dim role's
        for (col, row) in [
            (0, 0),
            (0, 3),
            (37, 3),
            (40, 11),
            (44, 11),
            (46, 11),
            (1, 13),
        ] {
            let cell = &buf[(col, row)];
            assert_eq!(
                cell.fg,
                dim.fg.unwrap_or(Color::Reset),
                "{name} ({col},{row})"
            );
            assert!(
                cell.modifier.contains(Modifier::DIM),
                "{name} ({col},{row})"
            );
        }
        // the lit lamp is red, the reading is the Text role's, the keys the KeyHint role's
        for col in 4..10 {
            assert_eq!(buf[(col, 11)].fg, Color::Red, "{name} lamp {col}");
        }
        assert_eq!(buf[(30, 11)].fg, text.fg.unwrap_or(Color::Reset), "{name}");
        assert_eq!(buf[(20, 13)].fg, key.fg.unwrap_or(Color::Reset), "{name}");
        // red only in the zone: its braille cells, +3 and the lit lamp
        let zero_col = (at(deflect(0.0), 38.0).0 / 2.0).floor() as u16;
        let mut zone = 0;
        for row in 0..14 {
            for col in 0..78 {
                // the keys take the preset's KeyHint slot, which is red on the red preset
                if buf[(col, row)].fg != Color::Red || row == 13 {
                    continue;
                }
                let face = if col >= 40 { 40 } else { 0 };
                let in_zone = braille(&buf, col, row) && col - face > zero_col;
                let plus3 = row == 5 && (35..37).contains(&(col - face));
                let lamp = row == 11 && face == 0 && (4..10).contains(&col);
                assert!(in_zone || plus3 || lamp, "{name}: red at ({col},{row})");
                zone += usize::from(in_zone);
            }
        }
        assert!(zone > 8, "{name}: the zone is red");
        // the scale and labels keep the default foreground
        assert_eq!(buf[(1, 5)].fg, Color::Reset, "{name}");
    }
}

#[test]
fn needle_parks_on_the_stop_and_the_reading_never_says_minus_zero() {
    let p = pal("amber");
    let at_stop = Channel {
        deflection: 1.03,
        ..channel(3.0, false)
    };
    let at_top = Channel {
        deflection: 1.0,
        ..channel(3.0, false)
    };
    let a = render(78, 14, [Some(at_stop), None], MeterGlow::Filament, &p);
    let b = render(78, 14, [Some(at_top), None], MeterGlow::Filament, &p);
    assert_ne!(a, b, "a needle held on the stop sits past +3");
    let reading = |vu: f64| {
        let buf = render(
            78,
            14,
            [Some(channel(vu, false)), None],
            MeterGlow::Filament,
            &p,
        );
        row_text(&buf, 11)
            .chars()
            .skip(10)
            .take(28)
            .collect::<String>()
            .trim()
            .to_string()
    };
    assert_eq!(reading(-0.04), "+0.0");
    assert_eq!(reading(-20.04), "-20.0");
    assert_eq!(reading(-20.06), "< -20");
}

#[test]
fn layout_names_the_cells() {
    let l = layout(Rect::new(0, 0, 78, 14));
    assert_eq!(
        (
            l.box_width,
            l.face_rows,
            l.left,
            l.lamp_row,
            l.reference_row
        ),
        (38, 9, 0, 11, 13)
    );
    let c = l.controls(Reference::default());
    let row = |buf: &Buffer, col: u16, n: usize| {
        (col..col + n as u16)
            .map(|c| buf[(c, 13)].symbol().to_string())
            .collect::<String>()
    };
    let buf = render(78, 14, [None, None], MeterGlow::Filament, &pal("amber"));
    assert_eq!(row(&buf, c.minus_col, 5), "[ − ]");
    assert_eq!(row(&buf, c.plus_col, 5), "[ + ]");
    assert_eq!(row(&buf, c.glow_col, 8), "filament");
    // a one-digit reference shifts the keys
    let area = Rect::new(0, 0, 78, 14);
    let mut moved = Buffer::empty(area);
    draw(
        &mut moved,
        area,
        [None, None],
        Reference::new(-6),
        MeterGlow::Subtle,
        &pal("amber"),
    );
    let c = l.controls(Reference::new(-6));
    assert_eq!(row(&moved, c.minus_col, 5), "[ − ]");
    assert_eq!(row(&moved, c.glow_col, 6), "subtle");
    assert_eq!(layout(Rect::new(0, 0, 20, 17)).box_width, 0);
    assert_eq!(layout(Rect::new(0, 0, 78, 5)).box_width, 0);
}

/// The block (two faces, lamp row, blank, reference row) is centred vertically in a tall area,
/// the odd spare row above; the lamp and reference rows and the controls follow it.
#[test]
fn block_is_centred_vertically() {
    // 120 wide: boxes 58 wide, faces 14 rows, the block 19 rows.
    for (height, top) in [(19u16, 0u16), (20, 1), (21, 1), (30, 6), (31, 6), (32, 7)] {
        let l = layout(Rect::new(0, 0, 120, height));
        assert_eq!(l.face_rows, 14, "height {height}");
        assert_eq!(l.top, top, "height {height}");
        assert_eq!(l.lamp_row, top + 16, "height {height}");
        assert_eq!(l.reference_row, top + 18, "height {height}");
    }
    let buf = render(120, 30, [None, None], MeterGlow::Filament, &pal("amber"));
    for row in (0..6).chain(25..30) {
        assert_eq!(row_text(&buf, row), " ".repeat(120), "row {row}");
    }
    assert!(row_text(&buf, 6).trim_start().starts_with('╭'));
    assert!(row_text(&buf, 21).trim_start().starts_with('╰'));
    assert!(row_text(&buf, 22).trim_start().starts_with("L  "));
    assert!(row_text(&buf, 24).trim_start().starts_with("0 VU = "));
}

/// At 80x24 the mode pane's interior is 78x17: three spare rows, two above the block and one
/// below.
#[test]
fn meters_80x24_centre_two_rows_down() {
    let l = layout(Rect::new(0, 0, 78, 17));
    assert_eq!(l.top, 2, "{l:?}");
}
