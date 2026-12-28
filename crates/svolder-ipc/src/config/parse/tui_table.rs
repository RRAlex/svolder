// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The `[tui]` table: its on-disk shapes, [`tui`] that checks them, and the checks on its keys.

use super::super::tui_config::EFFECT_KEYS;
use super::super::{
    ColorDepth, ConfigError, CoverArt, EffectsConfig, FamilyAccents, GraphSpan, IntroEffect,
    LinkSpan, MeterGlow, Transition, TuiConfig, VisualizerMode, VisualizerPictures,
};
use super::is_named;

/// The on-disk shape of the `[tui]` table, before validation.
#[derive(serde::Deserialize)]
#[serde(default)]
pub(super) struct RawTui {
    accent: Option<String>,
    palette: String,
    accents: RawAccents,
    spectrum: RawSpectrum,
    colors: ColorDepth,
    monochrome: bool,
    theme_background: bool,
    mouse: bool,
    tooltips: bool,
    scroll_long_lines: bool,
    intro: bool,
    intro_sound: bool,
    transition: String,
    intro_effect: String,
    title_meter: bool,
    confirm_quit: bool,
    host_audio: bool,
    visualizer: bool,
    visualizer_mode: String,
    meter_glow: String,
    visualizer_pictures: String,
    cover_art: String,
    graphs: bool,
    graph_span: String,
    link_span: String,
    vu_reference: i64,
    device_split: f64,
    #[serde(deserialize_with = "effects")]
    effects: EffectsConfig,
}

impl Default for RawTui {
    /// The same defaults [`TuiConfig::default`] names, read from it directly rather than
    /// repeated here: no accent override, auto colour depth, not monochrome, the trace
    /// between screens, and mouse, intro, title meter, the quit question, host audio and the
    /// visualizer all on. `accents` and `spectrum` have no on-disk default of their own
    /// beyond "empty", so the two keep their own literals.
    fn default() -> Self {
        let TuiConfig {
            accent,
            palette,
            accents: _,
            spectrum: _,
            colors,
            monochrome,
            theme_background,
            mouse,
            tooltips,
            scroll_long_lines,
            intro,
            intro_sound,
            transition,
            intro_effect,
            title_meter,
            confirm_quit,
            host_audio,
            visualizer,
            visualizer_mode,
            meter_glow,
            visualizer_pictures,
            cover_art,
            graphs,
            graph_span,
            link_span,
            vu_reference,
            device_split,
            effects,
        } = TuiConfig::default();
        RawTui {
            accent,
            palette,
            accents: RawAccents::default(),
            spectrum: RawSpectrum::default(),
            colors,
            monochrome,
            theme_background,
            mouse,
            tooltips,
            scroll_long_lines,
            intro,
            intro_sound,
            transition: transition.name().into(),
            intro_effect: intro_effect.name().into(),
            title_meter,
            confirm_quit,
            host_audio,
            visualizer,
            visualizer_mode: visualizer_mode.name().into(),
            meter_glow: meter_glow.name().into(),
            visualizer_pictures: visualizer_pictures.name().into(),
            cover_art: cover_art.name().into(),
            graphs,
            graph_span: graph_span.name().into(),
            link_span: link_span.name().into(),
            vu_reference: i64::from(vu_reference),
            device_split,
            effects,
        }
    }
}

/// Read `effects` under `[tui]`: the one switch every older file writes, for every animation at
/// once, or a table that starts from the defaults, whose keys are all among [`EFFECT_KEYS`] and
/// whose values are all bools. Anything else is an error naming the key or the shape.
fn effects<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<EffectsConfig, D::Error> {
    struct Visitor;

    impl<'de> serde::de::Visitor<'de> for Visitor {
        type Value = EffectsConfig;

        fn expecting(&self, out: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            out.write_str("true, false or a table, [tui.effects]")
        }

        fn visit_bool<E: serde::de::Error>(self, on: bool) -> Result<EffectsConfig, E> {
            Ok(match on {
                true => EffectsConfig::default(),
                false => EffectsConfig::off(),
            })
        }

        fn visit_map<A: serde::de::MapAccess<'de>>(
            self,
            mut map: A,
        ) -> Result<EffectsConfig, A::Error> {
            use serde::de::Error;

            let mut effects = EffectsConfig::default();
            while let Some(key) = map.next_key::<String>()? {
                let switch = effects.switch_mut(&key).ok_or_else(|| {
                    A::Error::custom(format!(
                        "tui.effects: unknown key {key:?}; the keys are {}",
                        EFFECT_KEYS.join(", ")
                    ))
                })?;
                *switch = map.next_value::<bool>().map_err(|_| {
                    A::Error::custom(format!("tui.effects.{key} must be true or false"))
                })?;
            }
            Ok(effects)
        }
    }

    deserializer.deserialize_any(Visitor)
}

/// The on-disk shape of the `[tui.accents]` table, before validation.
#[derive(Default, serde::Deserialize)]
#[serde(default)]
struct RawAccents {
    dac: Option<String>,
    amp: Option<String>,
    preamp: Option<String>,
}

/// The on-disk shape of the `[tui.spectrum]` table, before validation.
#[derive(Default, serde::Deserialize)]
#[serde(default)]
struct RawSpectrum {
    stops: Vec<String>,
}

/// The `[tui]` table, with `[tui.accents]`, `[tui.spectrum]` and `effects`.
pub(super) fn tui(raw: RawTui) -> Result<TuiConfig, ConfigError> {
    /// The `$kind` the raw key `$key` names.
    macro_rules! word {
        ($key:ident, $kind:ident) => {
            one_of(stringify!($key), &raw.$key, &$kind::ALL, $kind::name)?
        };
    }
    let accent = raw.accent.filter(|value| is_named(value));
    let accents = FamilyAccents {
        dac: raw.accents.dac.filter(|value| is_named(value)),
        amp: raw.accents.amp.filter(|value| is_named(value)),
        preamp: raw.accents.preamp.filter(|value| is_named(value)),
    };
    one_of("palette", &raw.palette, &PALETTES, |palette| palette)?;
    let transition = word!(transition, Transition);
    let intro_effect = word!(intro_effect, IntroEffect);
    let visualizer_mode = word!(visualizer_mode, VisualizerMode);
    let meter_glow = word!(meter_glow, MeterGlow);
    let visualizer_pictures = word!(visualizer_pictures, VisualizerPictures);
    let cover_art = word!(cover_art, CoverArt);
    let graph_span = word!(graph_span, GraphSpan);
    let link_span = word!(link_span, LinkSpan);
    validate_split(raw.device_split)?;
    for accent in [&accent, &accents.dac, &accents.amp, &accents.preamp]
        .into_iter()
        .flatten()
    {
        validate_accent(accent)?;
    }
    for stop in &raw.spectrum.stops {
        validate_stop(stop)?;
    }
    let RawTui {
        accent: _,
        palette,
        accents: _,
        spectrum,
        colors,
        monochrome,
        theme_background,
        mouse,
        tooltips,
        scroll_long_lines,
        intro,
        intro_sound,
        transition: _,
        intro_effect: _,
        title_meter,
        confirm_quit,
        host_audio,
        visualizer,
        visualizer_mode: _,
        meter_glow: _,
        visualizer_pictures: _,
        cover_art: _,
        graphs,
        graph_span: _,
        link_span: _,
        vu_reference,
        device_split,
        effects,
    } = raw;
    Ok(TuiConfig {
        accent,
        palette,
        accents,
        spectrum: spectrum.stops,
        colors,
        monochrome,
        theme_background,
        mouse,
        tooltips,
        scroll_long_lines,
        intro,
        intro_sound,
        transition,
        intro_effect,
        title_meter,
        confirm_quit,
        host_audio,
        visualizer,
        visualizer_mode,
        meter_glow,
        visualizer_pictures,
        cover_art,
        graphs,
        graph_span,
        link_span,
        vu_reference: super::super::tui_settings::held_reference(vu_reference),
        device_split,
        effects,
    })
}

/// The palette presets `svolder tui` ships, in the order the error lists them.
pub(in super::super) const PALETTES: [&str; 4] = ["amber", "ice", "red", "neon"];

/// The palette a config that names none draws from.
pub(in super::super) const DEFAULT_PALETTE: &str = "amber";

/// The one of `all` that `word`, the value of the `[tui]` key `key`, names; or the error that
/// lists the words the key takes.
fn one_of<T: Copy>(
    key: &str,
    word: &str,
    all: &[T],
    name: fn(T) -> &'static str,
) -> Result<T, ConfigError> {
    all.iter()
        .copied()
        .find(|value| name(*value) == word)
        .ok_or_else(|| {
            let words: Vec<&str> = all.iter().map(|value| name(*value)).collect();
            ConfigError::Parse(format!("tui.{key} must be one of {}", words.join(", ")))
        })
}

/// A `[tui]` `device_split` is a share: a number from 0 to 1.
fn validate_split(split: f64) -> Result<(), ConfigError> {
    if (0.0..=1.0).contains(&split) {
        return Ok(());
    }
    Err(ConfigError::Parse(
        "tui.device_split must be a number from 0 to 1".into(),
    ))
}

/// The 16 ANSI colour names, lowercase, without a `bright-` prefix.
const ANSI_COLOUR_NAMES: [&str; 8] = [
    "black", "red", "green", "yellow", "blue", "magenta", "cyan", "white",
];

/// A `[tui]` `accent` is one of the 16 ANSI colour names (case-insensitive, with an optional
/// `bright-` prefix) or a `#rrggbb` value.
fn validate_accent(accent: &str) -> Result<(), ConfigError> {
    let lower = accent.to_ascii_lowercase();
    let name = lower.strip_prefix("bright-").unwrap_or(&lower);
    if ANSI_COLOUR_NAMES.contains(&name) {
        return Ok(());
    }
    if let Some(hex) = accent.strip_prefix('#')
        && hex.len() == 6
        && hex.bytes().all(|b| b.is_ascii_hexdigit())
    {
        return Ok(());
    }
    Err(ConfigError::Parse(format!(
        "accent {accent:?} is not an ANSI colour name or #rrggbb"
    )))
}

/// A `[tui.spectrum]` stop is a `#rrggbb` value: the stops are blended into one another, and
/// an ANSI colour name is a terminal slot rather than a colour there is anything to blend
/// from.
fn validate_stop(stop: &str) -> Result<(), ConfigError> {
    if let Some(hex) = stop.strip_prefix('#')
        && hex.len() == 6
        && hex.bytes().all(|b| b.is_ascii_hexdigit())
    {
        return Ok(());
    }
    Err(ConfigError::Parse(format!(
        "tui.spectrum stop {stop:?} is not a #rrggbb colour"
    )))
}
