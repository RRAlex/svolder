// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The tube stage as the page's model: the host's own view in the words and numbers the Tube tab
//! draws. Every word, range and count is the host's (`svolder_ipc::host`'s tables and the
//! plugin's port table); the page works out nothing of the stage.

use std::collections::BTreeMap;

use serde::Serialize;
use svolder_host::eq::TubeView;
use svolder_host::eq::tube::{
    TUBE_BLOOM_MAX_DB, TUBE_CURVE_DB, TUBE_RESERVE_DB, VOICINGS, tube_load_response_db, tube_ports,
};
use svolder_ipc::host::{
    TubeKnobWords, TubePlaces, tube_front_knob_names, tube_imperfections_words, tube_knob_words,
    tube_load_presets, tube_preset_label, tube_type_label, tube_type_words, tube_voicing_label,
    tube_voicing_preset_label, tube_voicing_presets, tube_voicing_word,
};

/// Points of the load's curve, spread evenly over 20 Hz to 20 kHz on a log axis.
const CURVE_POINTS: usize = 61;

/// A choice of a menu: the wire word, the name on the screen and whether it is the one in play.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub(crate) struct ChoiceModel {
    pub(crate) word: String,
    pub(crate) name: String,
    pub(crate) on: bool,
}

/// The range of a knob.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub(crate) struct RangeModel {
    pub(crate) min: f64,
    pub(crate) max: f64,
    pub(crate) step: f64,
    /// The knob's words, for a knob the tab shows with a label and a unit.
    #[serde(flatten)]
    pub(crate) words: Option<WordsModel>,
}

/// A knob's label, its unit and how a value is written, from `svolder_ipc::host`'s table.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub(crate) struct WordsModel {
    pub(crate) label: &'static str,
    pub(crate) unit: &'static str,
    /// Whether a blank stands between the number and the unit.
    pub(crate) unit_apart: bool,
    /// Whether the number carries a sign.
    pub(crate) signed: bool,
    /// The word a value of 0 is said as, where it is not a number.
    pub(crate) zero: Option<&'static str>,
    pub(crate) places: TubePlaces,
}

impl WordsModel {
    fn of(words: &TubeKnobWords) -> WordsModel {
        WordsModel {
            label: words.label,
            unit: words.unit,
            unit_apart: words.apart,
            signed: words.signed,
            zero: words.zero,
            places: words.places,
        }
    }
}

/// The tube stage as the Tube tab draws it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub(crate) struct TubeModel {
    /// Whether the colour plays.
    pub(crate) on: bool,
    /// Whether the running chain holds the stage (on or off).
    pub(crate) loaded: bool,
    /// The voicing's wire word.
    pub(crate) voicing: String,
    pub(crate) voicings: Vec<ChoiceModel>,
    /// The voicing presets, with the one the settings match marked.
    pub(crate) presets: Vec<ChoiceModel>,
    /// The headphone load presets, with the one the load matches marked.
    pub(crate) load_presets: Vec<ChoiceModel>,
    /// The tubes the voicing plays, by the knob's value.
    pub(crate) tubes: Vec<ChoiceModel>,
    /// Whether the colour follows the computer's volume.
    pub(crate) drive_follows_volume: bool,
    /// Every knob by its port-table name: the voicing's own, the load's and the imperfections'.
    pub(crate) values: BTreeMap<String, f64>,
    /// The range of each of them (`zout` is the voicing's).
    pub(crate) ranges: BTreeMap<String, RangeModel>,
    /// The level change between the load at its peak and at its rating, in dB, as it plays.
    pub(crate) bloom_db: f64,
    /// Whether the bloom is held at the most the reserve allows.
    pub(crate) bloom_capped: bool,
    /// What the stage takes from the chain now, in dB: 0 until the chain holds it.
    pub(crate) reserve_db: f64,
    /// How far under unity the chain plays while the stage is set up, in dB: the figure for the
    /// tab's note, loaded or not.
    pub(crate) reserve_note_db: f64,
    /// What the Preset menu reads: a preset's name, `Stock` for a voicing with no named preset at
    /// its stock knobs, `None` (`Custom`) once a knob moved. A rolled tube is still the preset.
    pub(crate) preset_name: Option<String>,
    /// What the Imperfections fold's summary says.
    pub(crate) imperf_words: String,
    /// The vertical range the curve is drawn in, in dB.
    pub(crate) curve_db: [f64; 2],
    /// The load's response as the stage plays it: `[Hz, dB]` pairs from 20 Hz to 20 kHz on a log
    /// axis, in dB relative to 1 kHz.
    pub(crate) curve: Vec<[f64; 2]>,
    /// What there is to say: why it turned itself off, why it could not load.
    pub(crate) note: Option<String>,
}

/// `x` rounded to four places, so a value the plugin holds as `f32` reads as it was written.
fn round4(x: f32) -> f64 {
    (f64::from(x) * 1e4).round() / 1e4
}

/// The step of a knob: whole numbers by one, a short range by a tenth, any other by one.
fn step_of(min: f64, max: f64, integer: bool) -> f64 {
    if integer || max - min > 5.0 { 1.0 } else { 0.1 }
}

/// The page's model of the view `view`.
pub(crate) fn tube_model(view: &TubeView) -> TubeModel {
    let settings = &view.settings;
    let voicing = settings.voicing;
    let mut values = BTreeMap::new();
    let mut ranges = BTreeMap::new();
    for name in tube_front_knob_names() {
        if let Some(value) = settings.value(name) {
            values.insert(name.to_string(), round4(value));
        }
    }
    for i in 0..tube_ports::CONTROL_INS {
        let spec = tube_ports::control(i);
        if spec.name == "tube" || !values.contains_key(spec.name) {
            continue;
        }
        let (min, max) = if spec.name == "zout" {
            let (low, high) = svolder_host::eq::tube::zout_range(voicing);
            (round4(low), round4(high))
        } else {
            (round4(spec.min), round4(spec.max))
        };
        ranges.insert(
            spec.name.to_string(),
            RangeModel {
                min,
                max,
                step: step_of(min, max, spec.integer),
                words: tube_knob_words(spec.name).map(WordsModel::of),
            },
        );
    }
    let voicings = VOICINGS
        .into_iter()
        .map(|each| ChoiceModel {
            word: tube_voicing_word(each).to_string(),
            name: tube_voicing_label(each).to_string(),
            on: each == voicing,
        })
        .collect();
    let choices = |list: Vec<(&'static str, svolder_host::eq::tube::TubePreset)>| {
        list.into_iter()
            .map(|(word, preset)| ChoiceModel {
                word: word.to_string(),
                name: tube_preset_label(preset).to_string(),
                on: settings.is_preset(preset),
            })
            .collect::<Vec<_>>()
    };
    let presets = choices(tube_voicing_presets());
    let load_presets = choices(tube_load_presets());
    let tubes = tube_type_words(voicing)
        .iter()
        .enumerate()
        .map(|(at, _)| ChoiceModel {
            word: at.to_string(),
            name: tube_type_label(voicing, at as u8),
            on: at as u8 == settings.knobs().tube,
        })
        .collect();
    let preset_name = settings
        .voicing_preset()
        .map(|preset| tube_voicing_preset_label(preset).to_string());
    let zout = settings.knobs().zout;
    let curve = (0..CURVE_POINTS)
        .map(|i| {
            let hz = 20.0 * 1000f64.powf(i as f64 / (CURVE_POINTS - 1) as f64);
            let db = tube_load_response_db(zout, &settings.load, hz);
            [(hz * 10.0).round() / 10.0, (db * 100.0).round() / 100.0]
        })
        .collect();
    let bloom = f64::from(view.bloom_db);
    TubeModel {
        on: view.on,
        loaded: view.loaded,
        voicing: tube_voicing_word(voicing).to_string(),
        voicings,
        presets,
        load_presets,
        tubes,
        drive_follows_volume: settings.drive_follows_volume,
        values,
        ranges,
        bloom_db: (bloom * 10.0).round() / 10.0,
        bloom_capped: view.bloom_db >= TUBE_BLOOM_MAX_DB - 0.05,
        reserve_db: round4(view.reserve_db),
        reserve_note_db: round4(TUBE_RESERVE_DB),
        preset_name,
        imperf_words: tube_imperfections_words(settings),
        curve_db: TUBE_CURVE_DB,
        curve,
        note: view.note.clone(),
    }
}

#[cfg(test)]
mod tests {
    use svolder_host::eq::tube::{TubePreset, TubeSettings, TubeVoicing};
    use svolder_ipc::host::{TUBE_KNOB_WORDS, TUBE_PRESET_WORDS};

    use super::*;

    fn view_of(settings: TubeSettings) -> TubeView {
        TubeView {
            bloom_db: settings.bloom_db(),
            settings,
            ..TubeView::default()
        }
    }

    #[test]
    fn the_stock_view_names_its_voicing_tube_and_choices() {
        let model = tube_model(&TubeView::default());
        assert_eq!(model.voicing, "otl");
        assert_eq!(
            model.voicings.iter().filter(|one| one.on).count(),
            1,
            "one voicing is in play"
        );
        assert_eq!(model.tubes.iter().filter(|one| one.on).count(), 1);
        assert!(model.tubes[0].name.contains("into"), "{:?}", model.tubes);
        assert_eq!(model.reserve_note_db, f64::from(TUBE_RESERVE_DB));
        assert_eq!(
            model.reserve_db, 0.0,
            "nothing is paid until the chain holds the stage"
        );
        assert_eq!(model.curve.len(), CURVE_POINTS);
        assert_eq!(model.curve[0][0], 20.0);
        assert_eq!(model.values["number"], 1.0);
        assert!(model.note.is_none());
    }

    #[test]
    fn a_preset_is_marked_while_the_settings_match_it_and_not_after_an_edit() {
        let stock = TubeSettings::default();
        let modern = stock.with_preset(TubePreset::ModernOtl).unwrap();
        let model = tube_model(&view_of(modern));
        assert!(
            model.presets[0].on && !model.presets[1].on,
            "{:?}",
            model.presets
        );
        let mut edited = modern;
        edited.knobs_mut().amount_db += 1.0;
        let model = tube_model(&view_of(edited));
        assert!(model.presets.iter().all(|one| !one.on), "an edit is Custom");
        let planar = stock.with_preset(TubePreset::LoadPlanar).unwrap();
        let model = tube_model(&view_of(planar));
        assert_eq!(
            model.load_presets.iter().filter(|one| one.on).count(),
            1,
            "{:?}",
            model.load_presets
        );
        assert!(model.load_presets[2].on);
    }

    #[test]
    fn the_output_impedance_range_is_the_voicings_and_the_tubes_are_its_own() {
        let settings = TubeSettings {
            voicing: TubeVoicing::Hybrid,
            ..TubeSettings::default()
        };
        let model = tube_model(&view_of(settings));
        assert_eq!(model.ranges["zout"].min, 0.1);
        assert_eq!(model.ranges["zout"].max, 1.0);
        assert_eq!(model.ranges["zout"].step, 0.1);
        assert_eq!(model.voicing, "hybrid");
        assert_ne!(
            model.tubes[0].name,
            tube_model(&TubeView::default()).tubes[0].name
        );
    }

    #[test]
    fn the_bloom_is_the_capped_figure_and_says_so_at_the_cap() {
        let capped = TubeView {
            bloom_db: TUBE_BLOOM_MAX_DB,
            ..TubeView::default()
        };
        assert!(tube_model(&capped).bloom_capped);
        let view = TubeView {
            bloom_db: 0.4,
            ..TubeView::default()
        };
        let model = tube_model(&view);
        assert!(!model.bloom_capped);
        assert_eq!(model.bloom_db, 0.4);
    }

    #[test]
    fn a_loaded_stage_reports_what_it_takes_and_the_note_keeps_the_reserve() {
        let view = TubeView {
            reserve_db: 3.0,
            ..TubeView::default()
        };
        let model = tube_model(&view);
        assert_eq!(model.reserve_db, 3.0);
        assert_eq!(model.reserve_note_db, f64::from(TUBE_RESERVE_DB));
    }

    #[test]
    fn a_roll_keeps_the_preset_and_the_other_voicings_read_stock() {
        let stock = TubeSettings::default();
        let mut rolled = stock.with_preset(TubePreset::ModernOtl).unwrap();
        rolled.knobs_mut().number += 7;
        let model = tube_model(&view_of(rolled));
        assert!(model.presets[0].on, "a rolled tube is still Modern OTL");
        assert_eq!(model.preset_name.as_deref(), Some("Modern OTL"));
        for voicing in [TubeVoicing::Hybrid, TubeVoicing::Set, TubeVoicing::PushPull] {
            let mut settings = TubeSettings {
                voicing,
                ..TubeSettings::default()
            };
            assert_eq!(
                tube_model(&view_of(settings)).preset_name.as_deref(),
                Some("Stock"),
                "{voicing:?} at stock"
            );
            settings.knobs_mut().number += 1;
            assert_eq!(
                tube_model(&view_of(settings)).preset_name.as_deref(),
                Some("Stock"),
                "{voicing:?} rolled"
            );
            settings.knobs_mut().amount_db += 1.0;
            assert_eq!(
                tube_model(&view_of(settings)).preset_name,
                None,
                "{voicing:?} with a knob moved"
            );
        }
    }

    #[test]
    fn the_curve_is_the_hosts_response_and_peaks_at_the_resonance() {
        let settings = TubeSettings::default();
        let model = tube_model(&view_of(settings));
        assert_eq!(model.curve.len(), 61);
        assert_eq!(model.curve[60][0], 20000.0);
        let at = |hz: f64| {
            model
                .curve
                .iter()
                .min_by(|a, b| (a[0] - hz).abs().total_cmp(&(b[0] - hz).abs()))
                .unwrap()[1]
        };
        assert!(
            at(70.0) > 0.1 && at(70.0) > at(1000.0),
            "the bloom is in the curve: {}",
            at(70.0)
        );
        let planar = settings.with_preset(TubePreset::LoadPlanar).unwrap();
        let other = tube_model(&view_of(planar));
        assert_ne!(other.curve, model.curve, "the load changes the curve");
    }

    /// Every word the page shows is the shared table's: a label, a unit and a preset name change
    /// with the table, and the checks' fixture (`scripts/web-checks/fixtures/tube-words.json`,
    /// which the node and browser checks draw from) is this model's words for the stock view.
    #[test]
    fn the_words_on_the_wire_are_the_tables_and_the_checks_fixture_holds_them() {
        let model = tube_model(&TubeView::default());
        for words in &TUBE_KNOB_WORDS {
            let range = &model.ranges[words.name];
            let sent = range.words.as_ref().expect("a knob of the table has words");
            assert_eq!(sent.label, words.label, "{}", words.name);
            assert_eq!(sent.unit, words.unit, "{}", words.name);
            assert_eq!(sent.zero, words.zero, "{}", words.name);
        }
        assert!(model.ranges["number"].words.is_none());
        assert_eq!(
            model.ranges["zout"].words.as_ref().unwrap().label,
            "Amp's output"
        );
        let names: Vec<_> = model
            .presets
            .iter()
            .chain(&model.load_presets)
            .map(|one| one.name.as_str())
            .collect();
        assert_eq!(names.len(), TUBE_PRESET_WORDS.len());
        for ((word, preset), name) in TUBE_PRESET_WORDS.iter().zip(names) {
            assert_eq!(name, tube_preset_label(*preset), "{word}");
        }
        for (one, voicing) in model.voicings.iter().zip(VOICINGS) {
            assert_eq!(one.name, tube_voicing_label(voicing));
        }
        assert_eq!(model.curve_db, TUBE_CURVE_DB);
        let mut fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../../../../../scripts/web-checks/fixtures/tube-words.json"
        ))
        .unwrap();
        // the two licence keys stand where the file's first lines must carry them
        fixture
            .as_object_mut()
            .unwrap()
            .retain(|key, _| !key.starts_with("licence_"));
        let tubes_by_voicing: serde_json::Map<String, serde_json::Value> = VOICINGS
            .into_iter()
            .map(|voicing| {
                let settings = TubeSettings {
                    voicing,
                    ..TubeSettings::default()
                };
                let model = tube_model(&view_of(settings));
                (model.voicing.clone(), serde_json::json!(model.tubes))
            })
            .collect();
        // sample values and the text the one writer gives them; the web's writer is checked
        // against every pair
        let samples: [(&str, &[f64]); 8] = [
            ("amount", &[0.0, -0.04, 2.25, -2.25, 2.5, -2.5, 3.0]),
            ("even", &[0.0, 50.0, 62.5]),
            ("zout", &[0.1, 1.0, 0.35]),
            ("zload", &[32.0, 32.5, 300.0]),
            ("res_hz", &[70.4, 70.5]),
            ("peak", &[1.25, 2.0, 3.35]),
            ("noise", &[0.0, 40.0]),
            ("grid", &[0.0, 100.0]),
        ];
        let value_words: Vec<serde_json::Value> = samples
            .iter()
            .flat_map(|(name, values)| {
                values.iter().map(move |&value| {
                    let text = tube_knob_words(name).unwrap().text(value);
                    serde_json::json!({ "name": name, "value": value, "text": text })
                })
            })
            .collect();
        let words = serde_json::json!({
            "value_words": value_words,
            "voicings": model.voicings,
            "presets": model.presets,
            "load_presets": model.load_presets,
            "ranges": model.ranges,
            "curve_db": model.curve_db,
            "imperf_words": model.imperf_words,
            "tubes": model.tubes,
            "tubes_by_voicing": tubes_by_voicing,
        });
        assert_eq!(
            words,
            fixture,
            "the fixture is this model's words for the stock view \
             (keep the two licence_ keys first); now: {}",
            serde_json::to_string_pretty(&words).unwrap()
        );
    }
}
