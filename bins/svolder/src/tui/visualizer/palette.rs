// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The theme's preset as the Visualizer draws with it: the ramp, the classic bar colours, the
//! meter faces, and what each becomes at every colour depth.

use ratatui::style::{Color, Style};
use svolder_ipc::ColorDepth;
use svolder_profiles::Family;

use crate::tui::palette::{nearest_256, nearest_cube, nearest_grey_256};
use crate::tui::theme::{Preset, Rgb, Role, Surface, Theme};

/// The classic analyzer colours by height, toned down: green, yellow-green, amber, orange, red.
const CLASSIC: [Rgb; 5] = [
    (0x3f, 0x8a, 0x4e),
    (0x8a, 0xa5, 0x45),
    (0xc4, 0xa0, 0x42),
    (0xc4, 0x76, 0x3c),
    (0xb4, 0x4a, 0x3c),
];

/// The heights the [`CLASSIC`] colours sit at.
const CLASSIC_AT: [f64; 5] = [0.0, 0.12, 0.32, 0.62, 1.0];

/// How many of a bar's top segments light in the preset's alert colour.
const ALERT_SEGMENTS: usize = 2;

/// The text colour a backlit meter face is inked in.
const BACKLIGHT_INK: Rgb = (0x1a, 0x12, 0x08);

/// How much lighter than the pane a ghost segment is drawn at 256 colours, in grey levels,
/// at least, so it stays apart from the pane.
const GHOST_LIFT: u8 = 14;

/// The height from which a bar segment reads as hot.
const HOT_AT: f64 = 0.6;

/// How the colours reach the terminal.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Depth {
    /// True colour: the exact values.
    Full,
    /// 256 colours: the nearest cube entries.
    Cube,
    /// 16 colours: roles, no values.
    Ansi16,
    /// No colour at all: glyphs only.
    Mono,
}

/// How a meter face is lit.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FaceLight {
    /// The pane shows through.
    None,
    /// A faint wash of the ramp.
    Subtle,
    /// A strong glow behind the dial.
    Backlight,
}

/// The colours of one theme, resolved for the Visualizer.
#[derive(Clone)]
pub struct VisPalette {
    preset: &'static Preset,
    depth: Depth,
    pane_cell: Option<Color>,
    ramp_stops: Vec<Rgb>,
    heat_stops: Vec<Rgb>,
    left: Rgb,
    right: Rgb,
    accent16: Color,
    roles: [Style; STYLED_ROLES.len()],
}

/// The roles whose theme styles the palette keeps for the depths where roles speak instead of
/// colours (16 colours and monochrome).
const STYLED_ROLES: [Role; 14] = [
    Role::Text,
    Role::Dim,
    Role::Faint,
    Role::Good,
    Role::Warn,
    Role::Alert,
    Role::MeterOk,
    Role::MeterHot,
    Role::MeterClip,
    Role::KeyHint,
    Role::KeyDesc,
    Role::Bar,
    Role::Rule,
    Role::Title,
];

impl VisPalette {
    /// The palette of `theme`.
    pub fn of(theme: &Theme) -> VisPalette {
        let preset = theme.preset();
        let depth = match (theme.monochrome(), theme.depth()) {
            (true, _) => Depth::Mono,
            (false, ColorDepth::TrueColor) => Depth::Full,
            (false, ColorDepth::Ansi256) => Depth::Cube,
            (false, _) => Depth::Ansi16,
        };
        let ramp_stops = match preset.curve {
            Some(curve) => curve.to_vec(),
            None => theme.stops().to_vec(),
        };
        let mut heat_stops = vec![preset.greys[1]];
        heat_stops.extend_from_slice(&ramp_stops);
        VisPalette {
            preset,
            depth,
            pane_cell: theme.surface(Surface::Pane),
            ramp_stops,
            heat_stops,
            left: theme.family_rgb(Family::Dac),
            right: theme.family_rgb(Family::Preamp),
            accent16: theme.accent(),
            roles: STYLED_ROLES.map(|role| theme.style(role)),
        }
    }

    /// The TUI's accent as it draws flat: at 16 colours the slot the preset names for its family
    /// or the user's named `[tui] accent`, as [`Theme::accent`] gives it.
    pub fn accent_ansi16(&self) -> Color {
        self.accent16
    }

    /// The theme's style for `role`, as [`Theme::style`] gives it (monochrome keeps only the
    /// weight). Kept for the roles the visualizer draws with; any other role is the plain style.
    pub fn role_style(&self, role: Role) -> Style {
        STYLED_ROLES
            .iter()
            .position(|kept| *kept == role)
            .map_or_else(Style::default, |n| self.roles[n])
    }

    /// How colours reach the terminal.
    pub fn depth(&self) -> Depth {
        self.depth
    }

    /// `rgb` as a terminal colour: exact at true colour, the nearest cube entry at 256 (the
    /// pane's own cell for the pane grey, and a grey of the whole 240 entries for a colour the
    /// cube would turn black), and `None` at 16 colours and in monochrome, where roles and
    /// glyphs speak instead.
    pub fn colour(&self, rgb: Rgb) -> Option<Color> {
        match self.depth {
            Depth::Full => Some(Color::Rgb(rgb.0, rgb.1, rgb.2)),
            Depth::Cube => match (rgb == self.pane(), self.pane_cell) {
                (true, Some(cell)) => Some(cell),
                _ => match nearest_cube(rgb) {
                    Color::Indexed(16) => Some(nearest_256(rgb)),
                    cube => Some(cube),
                },
            },
            Depth::Ansi16 | Depth::Mono => None,
        }
    }

    /// The colour of bar segment `seg`'s ghost (an unlit segment) of `count`: `bar_ghost` as a
    /// terminal colour. At 256 colours it is a grey kept lighter than the pane, so a ghost
    /// never falls to the pane's own colour.
    pub fn ghost_colour(&self, seg: usize, count: usize) -> Option<Color> {
        let ghost = self.bar_ghost(seg, count);
        match self.depth {
            Depth::Cube => {
                let pane = luma(self.preset.greys[1]);
                let level = luma(ghost).max(pane.saturating_add(GHOST_LIFT));
                let grey = nearest_grey_256(level);
                match Some(grey) == self.pane_cell {
                    true => Some(nearest_grey_256(level.saturating_add(GHOST_LIFT))),
                    false => Some(grey),
                }
            }
            _ => self.colour(ghost),
        }
    }

    /// The ramp at `t` (0..1): the preset's tone curve, else the spectrum stops the theme draws
    /// with (`[tui.spectrum]` `stops`, or the preset's own).
    pub fn ramp(&self, t: f64) -> Rgb {
        sample(&self.ramp_stops, t)
    }

    /// The pane grey, then the ramp, at `t`: a waterfall's cell for a level.
    pub fn heat(&self, t: f64) -> Rgb {
        sample(&self.heat_stops, t)
    }

    /// The colour of a lit bar segment: `seg` of `count`, bottom first.
    pub fn bar_segment(&self, seg: usize, count: usize) -> Rgb {
        let h = height(seg, count);
        if self.preset.name == "amber" {
            return classic(h);
        }
        if seg + ALERT_SEGMENTS >= count {
            return self.preset.alert;
        }
        self.ramp((0.7 * h + 0.15).min(1.0))
    }

    /// The colour of an unlit bar segment: its lit colour at 10 % over the pane grey.
    pub fn bar_ghost(&self, seg: usize, count: usize) -> Rgb {
        mix(self.pane(), self.bar_segment(seg, count), 0.10)
    }

    /// The left channel's colour: the DAC accent, as the theme has it.
    pub fn left(&self) -> Rgb {
        self.left
    }

    /// The right channel's colour: the preamplifier accent, as the theme has it.
    pub fn right(&self) -> Rgb {
        self.right
    }

    /// The text colour.
    pub fn text(&self) -> Rgb {
        self.preset.text
    }

    /// The secondary text colour.
    pub fn dim(&self) -> Rgb {
        self.preset.dim
    }

    /// The alert colour.
    pub fn alert(&self) -> Rgb {
        self.preset.alert
    }

    /// The meter scale's colour: the DAC accent, a cream on the red preset.
    pub fn scale(&self) -> Rgb {
        match self.is_red() {
            true => self.cream(),
            false => self.preset.dac,
        }
    }

    /// The meter scale's label colour: the preamplifier accent, a cream on the red preset.
    pub fn scale_label(&self) -> Rgb {
        match self.is_red() {
            true => self.cream(),
            false => self.preset.preamp,
        }
    }

    /// The pane grey: the palette's pane background, the one the TUI fills its panes with.
    pub fn pane(&self) -> Rgb {
        self.preset.greys[1]
    }

    /// The fill of a meter face, if it has one.
    pub fn face(&self, light: FaceLight) -> Option<Rgb> {
        match light {
            FaceLight::None => None,
            FaceLight::Subtle => Some(mix(self.pane(), self.ramp(0.6), 0.12)),
            FaceLight::Backlight => Some(mix(self.pane(), self.ramp(0.75), 0.75)),
        }
    }

    /// The ink of a backlit face's scale and needle.
    pub fn backlight_ink(&self) -> Rgb {
        BACKLIGHT_INK
    }

    /// The role bar segment `seg` of `count` takes at 16 colours: ok below 0.6 of the bar's
    /// height, hot from there, clipping on the top two segments.
    pub fn role_for_segment(&self, seg: usize, count: usize) -> Role {
        match seg + ALERT_SEGMENTS >= count {
            true => Role::MeterClip,
            false if height(seg, count) >= HOT_AT => Role::MeterHot,
            false => Role::MeterOk,
        }
    }

    fn is_red(&self) -> bool {
        self.preset.name == "red"
    }

    fn cream(&self) -> Rgb {
        mix(self.ramp(0.95), self.preset.text, 0.35)
    }
}

/// A segment's height in 0..1: the bottom segment is 0 and the top 1.
fn height(seg: usize, count: usize) -> f64 {
    match count {
        0 | 1 => 0.0,
        _ => seg.min(count - 1) as f64 / (count - 1) as f64,
    }
}

/// The classic colour at height `h`.
fn classic(h: f64) -> Rgb {
    let x = h.clamp(0.0, 1.0);
    let i = (0..CLASSIC.len() - 2)
        .find(|&i| x <= CLASSIC_AT[i + 1])
        .unwrap_or(CLASSIC.len() - 2);
    let span = CLASSIC_AT[i + 1] - CLASSIC_AT[i];
    mix(CLASSIC[i], CLASSIC[i + 1], (x - CLASSIC_AT[i]) / span)
}

/// `stops` at `t` (0..1), spread evenly and blended linearly.
fn sample(stops: &[Rgb], t: f64) -> Rgb {
    match stops {
        [] => (0, 0, 0),
        [only] => *only,
        _ => {
            let x = t.clamp(0.0, 1.0) * (stops.len() - 1) as f64;
            let i = (x.floor() as usize).min(stops.len() - 2);
            mix(stops[i], stops[i + 1], x - i as f64)
        }
    }
}

/// The colour `f` of the way from `a` to `b`.
fn mix(a: Rgb, b: Rgb, f: f64) -> Rgb {
    let channel = |from: u8, to: u8| {
        (f64::from(from) + (f64::from(to) - f64::from(from)) * f)
            .round()
            .clamp(0.0, 255.0) as u8
    };
    (channel(a.0, b.0), channel(a.1, b.1), channel(a.2, b.2))
}

/// The grey level a colour's brightness amounts to.
fn luma((r, g, b): Rgb) -> u8 {
    (0.2126 * f64::from(r) + 0.7152 * f64::from(g) + 0.0722 * f64::from(b)).round() as u8
}
