// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The tube stage's words, said once for every front: what a preset, a voicing's preset and a
//! knob is called, and how a knob's value is written. The TUI, the web UI's model and the MCP
//! tools read these tables; none of them keeps a list of its own.

use serde::Serialize;
use svolder_host::eq::tube::{
    ImperfectionsState, TubePreset, TubeSettings, VoicingPreset, sets_voicing_knobs,
};

use super::TUBE_PRESET_WORDS;

/// What a screen calls a preset: "Modern OTL", "Classic OTL", "300 Ω dynamic", "32 Ω dynamic",
/// "Planar".
pub fn tube_preset_label(preset: TubePreset) -> &'static str {
    match preset {
        TubePreset::ModernOtl => "Modern OTL",
        TubePreset::ClassicOtl => "Classic OTL",
        TubePreset::Load300Dynamic => "300 \u{3a9} dynamic",
        TubePreset::Load32Dynamic => "32 \u{3a9} dynamic",
        TubePreset::LoadPlanar => "Planar",
    }
}

/// What the voicing's preset menu reads for `preset`: the named preset, or "Stock".
pub fn tube_voicing_preset_label(preset: VoicingPreset) -> &'static str {
    match preset {
        VoicingPreset::Named(named) => tube_preset_label(named),
        VoicingPreset::Stock => "Stock",
    }
}

/// The presets that put a voicing's knobs, as `(word, preset)` in [`TUBE_PRESET_WORDS`]' order.
pub fn tube_voicing_presets() -> Vec<(&'static str, TubePreset)> {
    TUBE_PRESET_WORDS
        .into_iter()
        .filter(|(_, preset)| sets_voicing_knobs(*preset))
        .collect()
}

/// The presets that set the headphone load, as `(word, preset)` in [`TUBE_PRESET_WORDS`]' order.
pub fn tube_load_presets() -> Vec<(&'static str, TubePreset)> {
    TUBE_PRESET_WORDS
        .into_iter()
        .filter(|(_, preset)| !sets_voicing_knobs(*preset))
        .collect()
}

/// How many decimals a knob's value is written with.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TubePlaces {
    /// A whole number.
    Whole,
    /// One decimal.
    Tenth,
    /// A whole number when the value is whole, else one decimal.
    Either,
}

/// A knob's words: its label, its unit and how a value is written.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TubeKnobWords {
    /// The plugin's port name of the knob.
    pub name: &'static str,
    /// The label on a screen.
    pub label: &'static str,
    /// The label where the width allows no more than a short form (a column of 11 cells in the
    /// TUI); the label itself when it is short enough.
    pub short: &'static str,
    /// What the knob is, as a phrase a sentence can hold after the label: `the drive`.
    pub what: &'static str,
    /// The unit after the number: `dB`, `%`, `Ω`, `Hz`, `×`.
    pub unit: &'static str,
    /// Whether a blank stands between the number and the unit (`30 Ω`, but `1.5×`).
    pub apart: bool,
    /// Whether the number carries a sign (`+3 dB`).
    pub signed: bool,
    /// The word a value of 0 is said as, where it is not a number (the noise floor's `off`).
    pub zero: Option<&'static str>,
    /// The decimals a value is written with.
    pub places: TubePlaces,
    /// The unit as a sentence says it after the label: `in dB`, `in percent`.
    pub unit_phrase: &'static str,
}

const fn knob(
    name: &'static str,
    (label, short): (&'static str, &'static str),
    what: &'static str,
    (unit, apart): (&'static str, bool),
    places: TubePlaces,
    unit_phrase: &'static str,
) -> TubeKnobWords {
    TubeKnobWords {
        name,
        label,
        short,
        what,
        unit,
        apart,
        signed: false,
        zero: None,
        places,
        unit_phrase,
    }
}

/// The knobs a screen shows, by the plugin's port names, in the order of the port table: the
/// voicing's knobs, the headphone load and the imperfections.
pub const TUBE_KNOB_WORDS: [TubeKnobWords; 13] = [
    TubeKnobWords {
        signed: true,
        ..knob(
            "amount",
            ("Amount", "Amount"),
            "the drive",
            ("dB", true),
            TubePlaces::Either,
            "in dB",
        )
    },
    knob(
        "even",
        ("Even/odd", "Even/odd"),
        "the even-harmonic share",
        ("%", true),
        TubePlaces::Whole,
        "in percent",
    ),
    knob(
        "warmth",
        ("Warmth", "Warmth"),
        "the warmth",
        ("%", true),
        TubePlaces::Whole,
        "in percent",
    ),
    knob(
        "sag",
        ("Sag", "Sag"),
        "the supply sag",
        ("%", true),
        TubePlaces::Whole,
        "in percent",
    ),
    knob(
        "zout",
        ("Amp's output", "Amp's out"),
        "the amp's output impedance",
        ("\u{3a9}", true),
        TubePlaces::Either,
        "in ohms",
    ),
    knob(
        "zload",
        ("Headphone", "Headphone"),
        "the headphone's rated impedance",
        ("\u{3a9}", true),
        TubePlaces::Either,
        "in ohms",
    ),
    knob(
        "res_hz",
        ("Resonance", "Resonance"),
        "the headphone's resonance",
        ("Hz", true),
        TubePlaces::Whole,
        "in Hz",
    ),
    knob(
        "peak",
        ("Peak", "Peak"),
        "the headphone's peak impedance",
        ("\u{d7}", false),
        TubePlaces::Tenth,
        "as a multiple of the rating",
    ),
    knob(
        "grid",
        ("Grid memory", "Grid memory"),
        "the grid memory",
        ("%", true),
        TubePlaces::Whole,
        "in percent of the realistic figure",
    ),
    knob(
        "heat",
        ("Heat", "Heat"),
        "the heat",
        ("%", true),
        TubePlaces::Whole,
        "in percent of the realistic figure",
    ),
    knob(
        "mismatch",
        ("Mismatch", "Mismatch"),
        "the channel mismatch",
        ("%", true),
        TubePlaces::Whole,
        "in percent of the realistic figure",
    ),
    knob(
        "drift",
        ("Drift", "Drift"),
        "the drift",
        ("%", true),
        TubePlaces::Whole,
        "in percent of the realistic figure",
    ),
    TubeKnobWords {
        zero: Some("off"),
        ..knob(
            "noise",
            ("Noise floor", "Noise floor"),
            "the noise floor",
            ("%", true),
            TubePlaces::Whole,
            "in percent of the realistic figure",
        )
    },
];

impl TubeKnobWords {
    /// `value` written as the table says: the sign where the knob has one (none on a zero), the
    /// decimals of `places`, the unit, and the `zero` word in place of a value of 0. A tie
    /// rounds away from zero, as the web's writer does.
    pub fn text(&self, value: f64) -> String {
        let value = (value * 1e4).round() / 1e4;
        if value == 0.0
            && let Some(zero) = self.zero
        {
            return zero.to_string();
        }
        let tenth_of = (value.abs() * 10.0).round() / 10.0;
        let tenth = match self.places {
            TubePlaces::Whole => false,
            TubePlaces::Tenth => true,
            TubePlaces::Either => value.fract() != 0.0 && tenth_of != 0.0,
        };
        let (magnitude, nonzero) = match tenth {
            true => (format!("{tenth_of:.1}"), tenth_of != 0.0),
            false => {
                let whole = value.abs().round();
                (format!("{whole}"), whole != 0.0)
            }
        };
        let sign = match (self.signed && nonzero, value) {
            (false, _) => "",
            (true, v) if v < 0.0 => "\u{2212}",
            (true, _) => "+",
        };
        let apart = if self.apart { " " } else { "" };
        format!("{sign}{magnitude}{apart}{}", self.unit)
    }
}

/// The words of the Imperfections fold's summary: whether the four that age are at the
/// realistic figure, none or adjusted, and the noise floor (`realistic \u{b7} noise floor off`).
pub fn tube_imperfections_words(settings: &TubeSettings) -> String {
    let state = match settings.imperfections_state() {
        ImperfectionsState::Realistic => "realistic",
        ImperfectionsState::None => "none",
        ImperfectionsState::Adjusted => "adjusted",
    };
    let noise = tube_knob_words("noise").expect("the noise floor has words");
    format!(
        "{state} \u{b7} {} {}",
        noise.label.to_lowercase(),
        noise.text(f64::from(settings.imperfections.noise))
    )
}

/// The words of the knob `name`, or `None` for a name no screen shows.
pub fn tube_knob_words(name: &str) -> Option<&'static TubeKnobWords> {
    TUBE_KNOB_WORDS.iter().find(|words| words.name == name)
}

#[cfg(test)]
mod tests {
    use svolder_host::eq::tube::TUBE_PRESETS;

    use super::super::{tube_front_knob_names, tube_op};
    use super::*;
    use crate::TubeChange;

    #[test]
    fn every_preset_has_a_label_and_the_two_lists_split_the_table() {
        let all: Vec<_> = tube_voicing_presets()
            .into_iter()
            .chain(tube_load_presets())
            .collect();
        assert_eq!(all, TUBE_PRESET_WORDS.to_vec());
        assert_eq!(
            TUBE_PRESET_WORDS.map(|(_, preset)| preset),
            TUBE_PRESETS,
            "the words table and the host's list agree"
        );
        assert_eq!(tube_voicing_presets().len(), 2);
        let labels = TUBE_PRESETS.map(tube_preset_label);
        assert_eq!(
            labels,
            [
                "Modern OTL",
                "Classic OTL",
                "300 \u{3a9} dynamic",
                "32 \u{3a9} dynamic",
                "Planar"
            ]
        );
        assert_eq!(tube_voicing_preset_label(VoicingPreset::Stock), "Stock");
    }

    /// The table holds a row for every front knob, in the port table's order, and a knob's value
    /// is read back by the getter the fronts share.
    #[test]
    fn the_knob_table_covers_the_front_knobs_in_port_order() {
        let table: Vec<_> = TUBE_KNOB_WORDS.iter().map(|words| words.name).collect();
        let front: Vec<_> = tube_front_knob_names()
            .into_iter()
            .filter(|name| !matches!(*name, "tube" | "number"))
            .collect();
        assert_eq!(table, front);
        let settings = svolder_host::eq::tube::TubeSettings::default();
        for words in &TUBE_KNOB_WORDS {
            let Some(low) = settings.value(words.name) else {
                panic!("{} has a value", words.name);
            };
            let change = TubeChange::Knobs {
                values: [(words.name.to_string(), f64::from(low))].into(),
            };
            assert!(tube_op(change, &settings).is_ok(), "{}", words.name);
            assert!(words.short.len() <= words.label.len(), "{}", words.name);
        }
    }

    /// A value is written by the table's places, sign and zero word, and the Imperfections
    /// summary says the same state the same way.
    #[test]
    fn values_and_the_imperfections_summary_are_written_by_the_table() {
        let text = |name: &str, value: f64| tube_knob_words(name).unwrap().text(value);
        assert_eq!(text("amount", 2.5), "+2.5 dB");
        assert_eq!(text("amount", 3.0), "+3 dB");
        assert_eq!(text("amount", -2.5), "\u{2212}2.5 dB");
        assert_eq!(text("amount", 0.0), "0 dB");
        assert_eq!(text("amount", -0.04), "0 dB");
        assert_eq!(text("amount", 2.25), "+2.3 dB");
        assert_eq!(text("amount", -2.25), "\u{2212}2.3 dB");
        assert_eq!(text("zload", 32.5), "32.5 \u{3a9}");
        assert_eq!(text("zout", 1.0), "1 \u{3a9}");
        assert_eq!(text("peak", 2.0), "2.0\u{d7}");
        assert_eq!(text("res_hz", 70.4), "70 Hz");
        assert_eq!(text("noise", 0.0), "off");
        assert_eq!(text("noise", 40.0), "40 %");
        let mut settings = TubeSettings::default();
        assert_eq!(
            tube_imperfections_words(&settings),
            "realistic \u{b7} noise floor off"
        );
        let i = &mut settings.imperfections;
        (i.grid, i.heat, i.mismatch, i.drift, i.noise) = (0.0, 0.0, 0.0, 0.0, 40.0);
        assert_eq!(
            tube_imperfections_words(&settings),
            "none \u{b7} noise floor 40 %"
        );
        settings.imperfections.drift = 99.0;
        assert_eq!(
            tube_imperfections_words(&settings),
            "adjusted \u{b7} noise floor 40 %"
        );
    }
}
