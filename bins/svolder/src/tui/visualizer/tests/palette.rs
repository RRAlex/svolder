// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use ratatui::style::Color;
use svolder_ipc::{ColorDepth, TuiConfig};

use crate::tui::theme::{Rgb, Role, Surface, Theme};
use crate::tui::visualizer::palette::{Depth, FaceLight, VisPalette};

fn theme(name: &str, depth: ColorDepth, mono: bool) -> Theme {
    let config = TuiConfig {
        palette: name.into(),
        ..TuiConfig::default()
    };
    Theme::from_config(&config, mono, depth)
}

fn palette(name: &str) -> VisPalette {
    VisPalette::of(&theme(name, ColorDepth::TrueColor, false))
}

fn mix(a: Rgb, b: Rgb, f: f64) -> Rgb {
    let c = |x: u8, y: u8| (f64::from(x) + (f64::from(y) - f64::from(x)) * f).round() as u8;
    (c(a.0, b.0), c(a.1, b.1), c(a.2, b.2))
}

#[test]
fn palette_at_each_depth() {
    let rgb = (0xe0, 0xa0, 0x30);

    let full = theme("amber", ColorDepth::TrueColor, false);
    let p = VisPalette::of(&full);
    assert_eq!(p.depth(), Depth::Full);
    assert_eq!(p.colour(rgb), Some(Color::Rgb(0xe0, 0xa0, 0x30)));

    let cube = theme("amber", ColorDepth::Ansi256, false);
    let p = VisPalette::of(&cube);
    assert_eq!(p.depth(), Depth::Cube);
    assert_eq!(p.colour(rgb), Some(cube.quantised(rgb)));
    assert!(matches!(p.colour(rgb), Some(Color::Indexed(_))));
    let pane = cube
        .surface(Surface::Pane)
        .expect("amber paints a pane at 256");
    for count in [8, 26, 30] {
        for seg in 0..count {
            let ghost = p
                .ghost_colour(seg, count)
                .expect("a ghost has a colour at 256");
            assert_ne!(ghost, pane, "ghost {seg} of {count}");
            assert_ne!(Some(ghost), p.colour(p.pane()));
        }
    }

    let sixteen = theme("amber", ColorDepth::Ansi16, false);
    let p = VisPalette::of(&sixteen);
    assert_eq!(p.depth(), Depth::Ansi16);
    assert_eq!(p.colour(rgb), None);
    assert_eq!(p.ghost_colour(3, 26), None);
    assert_eq!(p.role_for_segment(0, 26), Role::MeterOk);
    assert_eq!(p.role_for_segment(14, 26), Role::MeterOk);
    assert_eq!(p.role_for_segment(15, 26), Role::MeterHot);
    assert_eq!(p.role_for_segment(23, 26), Role::MeterHot);
    for count in [15, 20, 26, 30] {
        assert_eq!(p.role_for_segment(count - 1, count), Role::MeterClip);
        assert_eq!(p.role_for_segment(count - 2, count), Role::MeterClip);
        assert_eq!(p.role_for_segment(count - 3, count), Role::MeterHot);
    }

    let mono = theme("amber", ColorDepth::TrueColor, true);
    let p = VisPalette::of(&mono);
    assert_eq!(p.depth(), Depth::Mono);
    assert_eq!(p.colour(rgb), None);
}

#[test]
fn amber_bars_use_classic_stops() {
    let p = palette("amber");
    assert_eq!(p.bar_segment(0, 26), (0x3f, 0x8a, 0x4e));
    assert_eq!(p.bar_segment(8, 26), (0xc4, 0xa0, 0x42));
    assert_eq!(p.bar_segment(25, 26), (0xb4, 0x4a, 0x3c));
    assert_eq!(p.bar_segment(3, 26), (0x8a, 0xa5, 0x45));
    // Between two stops the colour is their mix.
    assert_eq!(
        p.bar_segment(4, 26),
        mix((0x8a, 0xa5, 0x45), (0xc4, 0xa0, 0x42), 0.04 / 0.20)
    );
}

#[test]
fn ice_bars_top_two_alert() {
    let theme = theme("ice", ColorDepth::TrueColor, false);
    let p = VisPalette::of(&theme);
    let alert = theme.preset().alert;
    assert_eq!(p.alert(), alert);
    assert_eq!(p.bar_segment(19, 20), alert);
    assert_eq!(p.bar_segment(18, 20), alert);
    assert_ne!(p.bar_segment(17, 20), alert);
    let h = 5.0 / 19.0;
    assert_eq!(p.bar_segment(5, 20), p.ramp(0.7 * h + 0.15));
    // The ghost is the lit colour at a tenth over the pane grey.
    assert_eq!(
        p.bar_ghost(5, 20),
        mix(p.pane(), p.bar_segment(5, 20), 0.10)
    );
    assert_eq!(p.pane(), theme.preset().greys[1]);
}

#[test]
fn red_scale_is_cream() {
    let p = palette("red");
    let cream = mix(p.ramp(0.95), p.text(), 0.35);
    assert_eq!(p.scale(), cream);
    assert_eq!(p.scale_label(), cream);
    assert!(cream.0 >= 0xc0 && cream.1 >= 0xc0 && cream.2 >= 0xb0);
    let amber = palette("amber");
    let preset = Theme::new(false).preset();
    assert_eq!(amber.scale(), preset.dac);
    assert_eq!(amber.scale_label(), preset.preamp);
    assert_eq!(amber.left(), preset.dac);
    assert_eq!(amber.right(), preset.preamp);
}

#[test]
fn ramp_heat_and_faces() {
    let p = palette("neon");
    assert_eq!(p.ramp(0.0), (0x7b, 0x2f, 0xff));
    assert_eq!(p.ramp(1.0), (0xff, 0xd3, 0x6b));
    assert_eq!(p.heat(0.0), p.pane());
    assert_eq!(p.heat(1.0), p.ramp(1.0));
    assert_eq!(p.face(FaceLight::None), None);
    assert_eq!(
        p.face(FaceLight::Subtle),
        Some(mix(p.pane(), p.ramp(0.6), 0.12))
    );
    assert_eq!(
        p.face(FaceLight::Backlight),
        Some(mix(p.pane(), p.ramp(0.75), 0.75))
    );
    assert_eq!(p.backlight_ink(), (0x1a, 0x12, 0x08));
}

#[test]
fn dark_colours_at_256_are_never_black_holes() {
    for name in ["amber", "ice", "red", "neon"] {
        let t = theme(name, ColorDepth::Ansi256, false);
        let p = VisPalette::of(&t);
        let black = Some(Color::Indexed(16));
        assert_eq!(p.colour(p.pane()), t.surface(Surface::Pane), "{name} pane");
        assert_ne!(p.colour(p.heat(0.0)), black, "{name} heat(0)");
        let subtle = p.face(FaceLight::Subtle).expect("a subtle face has a fill");
        assert_ne!(p.colour(subtle), black, "{name} subtle face");
        assert_ne!(p.colour((0x08, 0x08, 0x10)), black, "{name} dark");
    }
}

#[test]
fn the_ramp_and_channels_follow_the_users_colours() {
    let config = TuiConfig {
        palette: "amber".into(),
        spectrum: vec!["#000000".into(), "#ffffff".into()],
        accent: Some("#112233".into()),
        ..TuiConfig::default()
    };
    let t = Theme::from_config(&config, false, ColorDepth::TrueColor);
    let p = VisPalette::of(&t);
    assert_eq!(p.ramp(0.0), (0, 0, 0));
    assert_eq!(p.ramp(0.5), (128, 128, 128));
    assert_eq!(p.left(), (0x11, 0x22, 0x33));
    assert_eq!(p.right(), (0x11, 0x22, 0x33));
    // The amber bars keep their classic colours whatever the stops say.
    assert_eq!(p.bar_segment(0, 26), (0x3f, 0x8a, 0x4e));

    let config = TuiConfig {
        palette: "ice".into(),
        accents: svolder_ipc::FamilyAccents {
            preamp: Some("#445566".into()),
            ..Default::default()
        },
        ..TuiConfig::default()
    };
    let t = Theme::from_config(&config, false, ColorDepth::TrueColor);
    let p = VisPalette::of(&t);
    assert_eq!(p.right(), (0x44, 0x55, 0x66));
    assert_eq!(p.left(), t.preset().dac);
}

#[test]
fn roles_and_the_accent_at_16_colours_come_from_the_theme() {
    for name in ["amber", "ice", "red", "neon"] {
        let theme = theme(name, ColorDepth::Ansi16, false);
        let pal = VisPalette::of(&theme);
        assert_eq!(pal.accent_ansi16(), theme.accent(), "{name}");
        for role in [
            Role::Dim,
            Role::Faint,
            Role::Alert,
            Role::MeterOk,
            Role::MeterHot,
            Role::MeterClip,
            Role::KeyHint,
            Role::KeyDesc,
            Role::Bar,
            Role::Rule,
            Role::Title,
        ] {
            assert_eq!(pal.role_style(role), theme.style(role), "{name} {role:?}");
        }
    }
    assert_eq!(
        VisPalette::of(&theme("red", ColorDepth::Ansi16, false)).accent_ansi16(),
        Color::Red
    );
    assert_eq!(
        VisPalette::of(&theme("neon", ColorDepth::Ansi16, false)).accent_ansi16(),
        Color::LightMagenta
    );
    let mono = theme("amber", ColorDepth::Ansi16, true);
    assert_eq!(
        VisPalette::of(&mono).role_style(Role::Dim),
        mono.style(Role::Dim)
    );
}
