// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The definitions of the computer's tools whose words and ranges come from the stages' tables.

use serde_json::{Value, json};
use svolder_host::eq::crossfeed::{Model, ModelView};
use svolder_host::eq::loudness::LoudnessRanges;
use svolder_host::eq::speakers::Room;
use svolder_host::eq::tube::{TubeVoicing, zout_range};
use svolder_ipc::host::{
    TUBE_KNOB_WORDS, TUBE_PRESET_WORDS, TUBE_VOICING_WORDS, tube_knob_words, tube_type_words,
};

use super::{Parts, confirm_arg};
use crate::mcp::tools::MAX_RISE_DB;
use crate::mcp::tools::host::{NOW, OWN, tube_index_words, tube_number_args, tube_port};

/// The definition of `set_host_bypass`.
pub(super) fn bypass_definition() -> Parts {
    (
        "Bypass the computer's stages: on turns off every stage that plays and remembers which, off brings back exactly those as they are now. Turning on never asks, because the level falls first; turning off asks the user first only when it brings back a tube stage that makes quiet passages more than 6 dB louder against loud ones (the other stages' return climbs). Answers with {bypass, levels} as they are after the change; get_host carries both."
            .to_string(),
        json!({
            "on": {
                "type": "boolean",
                "description": "true to turn off every stage that plays (EQ, loudness, crossfeed, speakers, tube) and hold them, false to bring back exactly those"
            },
            "confirm": confirm_arg("the question the call raised (bringing back a loud tube stage)")
        }),
        &["on"],
    )
}

/// The definition of `set_host_loudness`; the ranges and steps are the view's own.
pub(super) fn loudness_definition() -> Parts {
    let ranges = LoudnessRanges::default();
    let (strength, reference) = (ranges.strength_pct, ranges.reference_pct);
    let properties = json!({
        "on": { "type": "boolean", "description": "true to turn the loudness on, false to turn it off" },
        "strength_pct": {
            "type": "number", "minimum": strength.min, "maximum": strength.max,
            "description": format!("How much of the correction is given back, in percent, held to {} to {} and snapped in steps of {}", strength.min, strength.max, strength.step)
        },
        "reference_pct": {
            "type": "number", "minimum": reference.min, "maximum": reference.max,
            "description": format!("The volume at and above which the stage is flat, in percent of the volume scale, held to {} to {} and snapped in steps of {}", reference.min, reference.max, reference.step)
        },
        "reference": {
            "type": "string", "enum": [NOW],
            "description": "\"now\" takes the computer's volume now as the reference; not with reference_pct"
        }
    });
    (
        "Change the computer's loudness, which lifts the bass and the treble against the mids as the volume falls below its reference: give at least one of on, strength_pct, reference_pct and reference, and the call answers with {loudness} as it is after the change. It only ever cuts, never raises the level."
            .to_string(),
        properties,
        &[],
    )
}

/// The two choices as the descriptions quote them, from the table's own words.
fn room_words() -> String {
    [Room::With, Room::No]
        .map(|room| format!("\"{} \u{b7} {}\"", room.name(), room.term()))
        .join(" or ")
}

/// The description of `get_host`.
pub(super) fn get_host_description() -> String {
    format!(
        "Read the computer's volume (percent, muted, the sink), its EQ (on or off, the preset it came from or custom, the preamp in dB and each point's type, frequency, gain and Q), its crossfeed (on or off, model, preset or custom, amount in percent, feed level, crossover, delay and its floor, the output, a note when it turned itself off), its loudness (on or off, strength and reference in percent with their ranges, the volume, the depth, `lift_db` (the bass over the mids), `mids_db` (the mids' cut) and `treble_db` (the top over the mids) in dB, whether it follows the volume now, a note), its virtual speakers (on or off, the chosen set and its room as {}, its label and licence, the set's level change, a note when they turned themselves off, and the fetched sets a call can choose from; the set fields are null while no set is chosen) and the player (`status`: playing, paused or stopped; what it plays is not given), `bypass` (`on`, and `held`: which of eq, loudness, crossfeed, speakers and tube it brings back) and `levels` (`eq_db`, `space_db`, `total_db`, `climb_to_db`, `passthrough`, `untouched` and the `words` for what the chain plays at; both null with no chain or from an older daemon), the path of the sound (`path`: the verdict, its words (a list, one per change or thing not read), the sentence behind them when there is one, and `dac`, the name of the DAC it was judged with; the verdict is `untouched`, `changed`, `not_this_dac` (the sound goes to another sink), `other_input` (the DAC listens to an input the computer does not feed) or `unknown`; `end_to_end` has the same keys and adds the DAC's own volume, tone control and the rest to the verdict; when the computer's sink is one of the configured DACs the path is judged to that DAC and `dac` names it, else the computer's side alone is judged and `dac` is null) and the PipeWire config (`config`: the `sink` it judged, its `outcome` (`untouched`, `changes`, `unread`, `not_read` or `other_version`), summary, the `limit` of what it can judge and seven lines, each with a `key`, an `outcome` of `pass`, `fail` or `unknown`, and the `words` of what was found); each is null while it is not available, `path` and `config` while no route is read, and `unavailable` says why. `tube` is the tube stage (`on`, `loaded` (whether the chain holds it), the `voicing` word and its `voicing_label`, the `tube` type and its `tube_index` and `number`, the voicing's knobs and the headphone load and imperfections under the names `set_host_tube` takes: {knobs}; `drive_follows_volume`, `bloom_db`, `reserve_db` (the dB the chain plays lower now: 4.5 while the chain holds the tube node (`loaded`), on or off; 0 while it does not: before the first switch-on, after the chain is removed (the computer EQ, or a tube that played alone, turned off with no other stage on and nothing playing) and after a failed load), `latency_samples` and a `note`); `levels.tube_db` is the headroom it holds.",
        room_words(),
        knobs = tube_knob_clause()
    )
}

/// The knobs `get_host` reads and `set_host_tube` takes, each with what it is and its unit, from
/// the shared words table.
fn tube_knob_clause() -> String {
    TUBE_KNOB_WORDS
        .iter()
        .map(|words| format!("`{}` ({} {})", words.name, words.what, words.unit_phrase))
        .collect::<Vec<_>>()
        .join(", ")
}

/// The definition of `set_host_speakers`.
pub(super) fn speakers_definition() -> Parts {
    (
        format!(
            "Change the computer's virtual speakers, which play stereo as if from two speakers in front of the listener, through a measured set ({}): give at least one of on and set. Turning them on turns crossfeed off. The call answers with {{crossfeed, speakers}} as they are after the change, so a crossfeed that went off shows its note. Only a set already fetched can be chosen.",
            room_words()
        ),
        json!({
            "on": { "type": "boolean", "description": "true to play the virtual speakers, false to stop them; turning them on turns crossfeed off, and needs a chosen set" },
            "set": { "type": "string", "description": format!("The id of a fetched set, from `speakers.sets` in get_host: {} (the first adds a room's own sound, the second is the free-field head only). Nothing is fetched by this call", room_words()) }
        }),
        &[],
    )
}

/// The definition of `set_host_crossfeed`; the words and ranges come from the models' table.
pub(super) fn crossfeed_definition() -> Parts {
    let views: Vec<ModelView> = Model::ALL.into_iter().map(ModelView::of).collect();
    let least = |f: fn(&ModelView) -> f64| views.iter().map(f).fold(f64::INFINITY, f64::min);
    let most = |f: fn(&ModelView) -> f64| views.iter().map(f).fold(0.0, f64::max);
    let per_model = |f: &dyn Fn(&ModelView) -> String| {
        views
            .iter()
            .map(|view| format!("{}: {}", view.word, f(view)))
            .collect::<Vec<_>>()
            .join("; ")
    };
    let presets = per_model(&|view| {
        view.presets
            .iter()
            .map(|preset| preset.name.clone())
            .collect::<Vec<_>>()
            .join(", ")
    });
    let levels = per_model(&|view| {
        format!(
            "{} to {} in steps of {}",
            view.amount_pct.min, view.amount_pct.max, view.amount_pct.step
        )
    });
    let crossovers = per_model(&|view| {
        format!(
            "{} to {} in steps of {}",
            view.crossover_hz.min, view.crossover_hz.max, view.crossover_hz.step
        )
    });
    let delays = per_model(&|view| match view.delay_settable {
        true => format!(
            "up to {} ms in steps of {}",
            view.delay_max_ms, view.delay_step_ms
        ),
        false => "none".to_string(),
    });
    let properties = json!({
        "on": { "type": "boolean", "description": "true to turn the crossfeed on, false to turn it off; turning it on never raises the level and turns the virtual speakers off" },
        "model": { "type": "string", "enum": Model::ALL.map(Model::word), "description": "The model; a different one loads its default preset" },
        "preset": { "type": "string", "description": format!("A preset's name within the model, loaded after a model change; {presets}") },
        "level_pct": {
            "type": "number", "minimum": least(|m| m.amount_pct.min), "maximum": most(|m| m.amount_pct.max),
            "description": format!("The level of the crossed signal as a share of the input, in percent, held to the model's range and snapped to its step ({levels}); makes the values custom")
        },
        "crossover_hz": {
            "type": "number", "minimum": least(|m| m.crossover_hz.min), "maximum": most(|m| m.crossover_hz.max),
            "description": format!("The crossover in Hz, held to the model's range and snapped to its step ({crossovers}); makes the values custom")
        },
        "delay_ms": {
            "anyOf": [
                { "type": "number", "minimum": 0, "maximum": most(|m| m.delay_max_ms) },
                { "const": OWN }
            ],
            "description": format!("The total lag of the other side in ms, snapped to the model's step ({delays}); \"own\" or a number at or below the model's own lag asks for the model's own; makes the values custom; the answer says what was set")
        }
    });
    (
        "Change the computer's crossfeed, which feeds a low-passed, delayed copy of each channel into the other: give at least one of on, model, preset, level_pct, crossover_hz and delay_ms, and the call answers with {crossfeed, speakers} as they are after the change. Turning the crossfeed on turns the virtual speakers off, which the answer's speakers note says."
            .to_string(),
        properties,
        &[],
    )
}

/// The definition of `set_host_tube`; the words and ranges come from the plugin's port table and
/// the voicings' own tables.
pub(super) fn tube_definition() -> Parts {
    let knob_words = |name: &str| {
        let words = tube_knob_words(name).expect("a knob of the words table");
        format!("{}: {} {}", words.label, words.what, words.unit_phrase)
    };
    let number = |name: &str| {
        let spec = tube_port(name);
        json!({
            "type": "number", "minimum": spec.min, "maximum": spec.max,
            "description": format!("{}, {} to {}", knob_words(name), spec.min, spec.max)
        })
    };
    let zouts = TUBE_VOICING_WORDS
        .iter()
        .enumerate()
        .map(|(at, word)| {
            let (low, high) = zout_range(TubeVoicing::from_index(at as u32));
            format!("{word} {low} to {high}")
        })
        .collect::<Vec<_>>()
        .join(", ");
    let types = TUBE_VOICING_WORDS
        .iter()
        .enumerate()
        .map(|(at, word)| {
            let voicing = TubeVoicing::from_index(at as u32);
            format!("{word}: {}", tube_type_words(voicing).join(", "))
        })
        .collect::<Vec<_>>()
        .join("; ");
    let (number_low, number_high) = (tube_port("number").min, tube_port("number").max);
    let tube_range = tube_port("tube");
    let properties = json!({
        "on": { "type": "boolean", "description": "true to turn the tube stage on, false to turn it off" },
        "voicing": { "type": "string", "enum": TUBE_VOICING_WORDS, "description": "The voicing; it keeps its own knobs" },
        "preset": { "type": "string", "enum": TUBE_PRESET_WORDS.map(|(word, _)| word), "description": "A voicing's preset or a headphone load's" },
        "tube": {
            "anyOf": [{ "type": "string" }, { "type": "integer", "minimum": tube_range.min, "maximum": tube_range.max }],
            "description": format!("The tube the voicing plays, by its type's name or the index {} (0 is the stock one); {types}", tube_index_words())
        },
        "number": {
            "type": "integer", "minimum": number_low, "maximum": number_high,
            "description": format!("The tube number of the voicing, the seed of the imperfections, {number_low} to {number_high}")
        },
        "roll": { "type": "boolean", "description": "true to roll a new tube: a new number in the voicing" },
        "reset": { "type": "boolean", "description": "true to reset the knobs of the voicing the call ends on to their stock values (amount, even, warmth, sag, zout, tube, number and its raw constants; the load and the imperfections stay); done after the voicing and before the knobs, so {\"voicing\":\"set\",\"reset\":true} resets SET's knobs; refused with a voicing preset, which sets the knobs itself" },
        "drive_follows_volume": { "type": "boolean", "description": "true for the colour to follow the computer's volume as well as the music's level" },
        "zout": {
            "type": "number",
            "description": format!("{}, held to the voicing's range ({zouts})", knob_words("zout"))
        },
        "confirm": confirm_arg("the question the call raised"),
    });
    let mut properties = properties;
    if let Value::Object(map) = &mut properties {
        for words in TUBE_KNOB_WORDS.iter().filter(|words| words.name != "zout") {
            map.insert(words.name.to_string(), number(words.name));
        }
    }
    (
        format!(
            "Change the computer's tube stage, which colours the sound as a tube amplifier does: give at least one of on, voicing, preset, tube, number, roll, reset, drive_follows_volume and the knobs ({knobs}). The whole call is checked before anything is sent, against the voicing it ends on: a value outside its range, or a voicing that its preset contradicts, is refused with the range and nothing changes. A change asks the user first when it makes quiet passages more than {step} dB louder against loud ones (measured on the stage's own sound: a -60 dBFS tone against a -12 dBFS one) and more than 0.5 dB above that of what plays now (a tube the bypass holds counts as playing, unless the call turns it on), or when that rise cannot be measured; peaks never rise, so lowering, turning off and a change that stays within {step} dB never ask. The changes go out in a fixed order (voicing, reset, preset, knobs, tube, number or roll, drive, on last); if the host refuses one after others went out, the answer names what was applied, what was refused and the stage's state now, and the applied ones stay. A successful call answers with {{tube, levels}} as they are after the change; `tube` reads its knobs by the names given here.",
            knobs = tube_number_args().join(", "),
            step = MAX_RISE_DB,
        ),
        properties,
        &[],
    )
}
