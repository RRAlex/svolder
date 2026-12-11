// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The computer's EQ as a family of requests: `Request::HostEq { op }`.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

/// One change of the computer's EQ, as a `host_eq` request carries it. Point indexes count from
/// 1, as the bands of a tone control do.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum HostEqOp {
    /// Turn the EQ on or off; off keeps the points
    Mode {
        /// whether the EQ is on
        on: bool,
    },
    /// Recall a preset by name: a saved one, or a built-in of the shown device
    Preset {
        /// the preset's name
        name: String,
        /// the shown device, whose own built-ins the name is looked up in
        #[serde(default, skip_serializing_if = "Option::is_none")]
        device: Option<String>,
        /// yes to the question a preset that a device plays too asks: that device is flattened
        /// first
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        confirm: bool,
    },
    /// Put a correction the caller read on the computer, under a name
    Apply {
        /// the name it is shown under
        name: String,
        /// where it came from, when it came from a catalogue
        #[serde(default, skip_serializing_if = "Option::is_none")]
        origin: Option<String>,
        /// the preamp and the filters
        correction: svolder_profiles::tone::apo::Correction,
        /// the sink to put it in front of, when not the default one
        #[serde(default, skip_serializing_if = "Option::is_none")]
        sink: Option<String>,
    },
    /// Change one point; `done` is false while a drag goes on and true on its last value
    Set {
        /// the point, from 1; not looked at when `slot` is given
        index: u8,
        /// the slot (1 to 16) the sender holds for the point, as the host view lists it. When
        /// given, the daemon changes the point in that slot, whatever place the table lists it
        /// in now, and refuses the request when no point holds the slot; absent means the
        /// point is the one at `index`
        #[serde(default, skip_serializing_if = "Option::is_none")]
        slot: Option<u8>,
        /// `PK`, `LSC` or `HSC`
        #[serde(default, skip_serializing_if = "Option::is_none")]
        kind: Option<String>,
        /// frequency in Hz
        #[serde(default, skip_serializing_if = "Option::is_none")]
        f: Option<f64>,
        /// gain in dB
        #[serde(default, skip_serializing_if = "Option::is_none")]
        g: Option<f64>,
        /// Q
        #[serde(default, skip_serializing_if = "Option::is_none")]
        q: Option<f64>,
        /// whether this is the last value of the drag; absent means it is
        #[serde(default = "done_by_default")]
        done: bool,
    },
    /// Add a point
    Add {
        /// `PK`, `LSC` or `HSC`
        kind: String,
        /// frequency in Hz
        f: f64,
        /// gain in dB
        g: f64,
        /// Q
        q: f64,
    },
    /// Remove a point
    Remove {
        /// the point, from 1; not looked at when `slot` is given
        index: u8,
        /// the slot (1 to 16) the sender holds for the point; as for `Set`
        #[serde(default, skip_serializing_if = "Option::is_none")]
        slot: Option<u8>,
    },
    /// Change the crossfeed. Every field but `done` is optional and only the ones given change.
    /// Offer it only while the host's `EqView.crossfeed` is present: a daemon without it cannot
    /// parse the op. The rules (`CrossfeedSettings::change` in svolder-host holds them):
    ///
    /// - an op that names nothing at all is refused; an unknown `model` word or `preset` name is
    ///   refused in words (it is not held to a default), so is a number that is not finite and a
    ///   `delay_ms` for a model that plays none (Mid/Side bass);
    /// - `model` other than the current one loads that model's default preset; the same model
    ///   changes nothing, so a click on the selected model keeps Custom values;
    /// - then `preset` loads that preset's exact numbers (in the new model when both are sent);
    /// - then any `amount_pct`, `crossover_hz` or `delay_ms` makes the values Custom
    ///   (`EqView.crossfeed.preset` becomes none and `edited_from` names the preset); the daemon
    ///   rounds each to its model's step and holds it to the model's range, so a stepper that
    ///   sends 38.34 gets 38; presets stay exact;
    /// - `delay_ms` at or below the view's `delay_floor_ms` (0 included) asks for the model's own
    ///   delay (the view then says `delay_own`); anything above it is the total lag;
    /// - `on` is applied last, so turning on plays the numbers sent with it. A `Crossfeed` that
    ///   only sets `on` to its current value changes nothing.
    ///
    /// The ranges, presets, words and descriptions come from the view's `models`, never from
    /// the sender. A refusal leaves everything as it was.
    Crossfeed {
        /// turn the crossfeed on or off
        #[serde(default, skip_serializing_if = "Option::is_none")]
        on: Option<bool>,
        /// the model's word: `bauer`, `mid-side`, `meier` or `linkwitz`
        #[serde(default, skip_serializing_if = "Option::is_none")]
        model: Option<String>,
        /// the preset's name within the model, as the view lists it
        #[serde(default, skip_serializing_if = "Option::is_none")]
        preset: Option<String>,
        /// the share of the other channel in percent
        #[serde(default, skip_serializing_if = "Option::is_none")]
        amount_pct: Option<f64>,
        /// the crossover in Hz
        #[serde(default, skip_serializing_if = "Option::is_none")]
        crossover_hz: Option<f64>,
        /// the total lag of the other side in ms, never below the model's own
        #[serde(default, skip_serializing_if = "Option::is_none")]
        delay_ms: Option<f64>,
        /// whether this is the last value of a drag (not a drag: the default); a drag is heard
        /// but not saved
        #[serde(default = "done_by_default")]
        done: bool,
    },
    /// Change the virtual speakers. Every field but `done` is optional and only the ones given
    /// change. Offer it only while the host's `EqView.speakers` is present: a daemon without it
    /// cannot parse the op. The rules:
    ///
    /// - an op that names nothing at all is refused;
    /// - `set` names a fetched set (the view's `sets` lists them by id): the choice goes to that
    ///   set, which rebuilds the chain once; an id that is not fetched is refused in words;
    /// - `on` is applied last, so turning on plays the set sent with it; turning it on while the
    ///   crossfeed plays turns the crossfeed off in the same update, and the other way round;
    /// - turning it on with no set chosen is refused in words.
    ///
    /// A refusal leaves everything as it was.
    Speakers {
        /// turn the virtual speakers on or off
        #[serde(default, skip_serializing_if = "Option::is_none")]
        on: Option<bool>,
        /// the id of the fetched set to choose
        #[serde(default, skip_serializing_if = "Option::is_none")]
        set: Option<String>,
        /// whether this is the last value of a change (the default); kept for the shape the
        /// other ops share
        #[serde(default = "done_by_default")]
        done: bool,
    },
    /// Change the computer's loudness: the equal-loudness correction that follows the computer's
    /// volume. Every field but `done` is optional and only the ones given change. Offer it only
    /// while the host's `EqView.loudness` is present: a daemon without it cannot parse the op.
    /// The rules (`LoudnessSettings::change` in svolder-host holds them):
    ///
    /// - an op that names nothing at all is refused; a number that is not finite is refused in
    ///   words;
    /// - `strength_pct` is snapped to its step (5) and held to 0-100, `reference_pct` to its
    ///   step (1) and held to 1-100 (the view's `ranges` say so);
    /// - `reference_now` sets the reference to the computer's volume as last read (refused in
    ///   words while it has not been read) and is applied before `reference_pct`, which then
    ///   wins when both are sent;
    /// - `on` is applied last, so turning on plays the numbers sent with it. A `Loudness` that
    ///   only sets `on` to its current value changes nothing;
    /// - `done` false is a drag: the value is heard but not saved; the last value of the drag
    ///   (and any change that is not a drag) is saved.
    ///
    /// A refusal leaves everything as it was.
    Loudness {
        /// turn the loudness on or off
        #[serde(default, skip_serializing_if = "Option::is_none")]
        on: Option<bool>,
        /// how much of the correction is given back, in percent
        #[serde(default, skip_serializing_if = "Option::is_none")]
        strength_pct: Option<f64>,
        /// the volume at and above which the stage is flat, in percent of the volume scale
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reference_pct: Option<f64>,
        /// set the reference to the computer's volume now
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reference_now: Option<bool>,
        /// whether this is the last value of a drag (not a drag: the default)
        #[serde(default = "done_by_default")]
        done: bool,
    },
    /// Turn the computer's bypass on or off. On turns every stage off as one change and keeps
    /// which ones played; off brings back exactly those. On with nothing playing is refused in
    /// words, and a restore that cannot be made leaves the bypass on. Offer it only while the
    /// host's `EqView.bypass` is present: a daemon without it cannot parse the op.
    Bypass {
        /// whether the bypass is on
        on: bool,
    },
    /// Change the tube stage: switch it, change a knob, play a voicing, apply a preset, roll a new
    /// tube or put the voicing's knobs back. A daemon from before the stage does not know the op
    /// and refuses it in words, and its `EqView.tube` is the stock view whether or not it has the
    /// stage, so a front tells the two apart by the refusal. A change that cannot be made (a word
    /// that names no voicing, preset or tube, a name that is no knob, a value outside the plugin's
    /// range) is refused in words and leaves everything as it was; the daemon answers an
    /// acknowledgement and the sender reads the result from the view.
    Tube {
        /// what to change
        change: TubeChange,
    },
    /// Save the points as a preset of the user's, under a name
    SaveAs {
        /// the new preset's name
        name: String,
    },
}

/// One change of the tube stage, as `HostEqOp::Tube` carries it. A change names one thing and the
/// daemon applies it to the settings it holds, so two fronts that change different things both
/// land. The words are the ones the
/// command line and the other fronts use: a voicing is `otl`, `hybrid`, `set` or `push-pull`, a
/// preset is `modern-otl`, `classic-otl`, `300-dynamic`, `32-dynamic` or `planar`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum TubeChange {
    /// Switch the colour on with the settings as they stand
    On,
    /// Switch it off
    Off,
    /// Play another voicing, which keeps its own knobs
    Voicing {
        /// the voicing's word
        word: String,
    },
    /// Apply a preset: a voicing's or the load's
    Preset {
        /// the preset's word
        word: String,
    },
    /// Roll a new tube: a new number in the current voicing
    Roll,
    /// Put the current voicing's knobs back at their stock values
    Reset,
    /// Change one or several knobs, by the plugin's port-table names: the current voicing's own
    /// (`amount`, `even`, `warmth`, `sag`, `zout`, `tube`, `number`), the load's (`zload`,
    /// `res_hz`, `peak`), the imperfections' (`grid`, `heat`, `mismatch`, `drift`, `noise`) and the
    /// raw constants (`t_sag_att`, `t_sag_rel`, `t_grid`, `t_heat`, `t_bias`). Every value is a
    /// number inside its range (`zout` inside its voicing's, a whole number where the knob is
    /// one) or the whole change is refused; what it does not name stays as it is.
    Knobs {
        /// the knobs' names and their new values
        values: BTreeMap<String, f64>,
    },
    /// Choose the tube the current voicing plays: one of its types' names (`6N1P`, `6922`,
    /// `12AU7` for OTL; the daemon refuses another with the voicing's list) or the index 0 to 2
    TubeType {
        /// the type's name or its index
        word: String,
    },
    /// Set the tube number of the current voicing, 0 to 65535
    Number {
        /// the number
        n: u32,
    },
    /// Whether the colour follows the computer's volume as well as the music's level
    DriveFollowsVolume {
        /// whether it follows
        on: bool,
    },
}

/// A `set` that does not say it goes on is the last of its drag.
fn done_by_default() -> bool {
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_speakers_op_names_only_what_it_changes() {
        let op: HostEqOp = serde_json::from_str(r#"{"op":"speakers","on":true}"#).unwrap();
        assert_eq!(
            op,
            HostEqOp::Speakers {
                on: Some(true),
                set: None,
                done: true
            }
        );
        let op = HostEqOp::Speakers {
            on: None,
            set: Some("sadie-d2".into()),
            done: true,
        };
        assert_eq!(
            serde_json::to_string(&op).unwrap(),
            r#"{"op":"speakers","set":"sadie-d2","done":true}"#
        );
    }

    #[test]
    fn a_bypass_op_is_on_and_nothing_else() {
        let op: HostEqOp = serde_json::from_str(r#"{"op":"bypass","on":true}"#).unwrap();
        assert_eq!(op, HostEqOp::Bypass { on: true });
        assert_eq!(
            serde_json::to_string(&HostEqOp::Bypass { on: false }).unwrap(),
            r#"{"op":"bypass","on":false}"#
        );
    }

    #[test]
    fn the_other_ops_still_parse_as_they_did() {
        let op: HostEqOp = serde_json::from_str(r#"{"op":"crossfeed","on":false}"#).unwrap();
        assert!(matches!(
            op,
            HostEqOp::Crossfeed {
                on: Some(false),
                ..
            }
        ));
        let op: HostEqOp = serde_json::from_str(r#"{"op":"mode","on":true}"#).unwrap();
        assert_eq!(op, HostEqOp::Mode { on: true });
    }

    #[test]
    fn a_loudness_op_names_only_what_it_changes_and_done_defaults_true() {
        let op: HostEqOp = serde_json::from_str(r#"{"op":"loudness","strength_pct":35}"#).unwrap();
        assert_eq!(
            op,
            HostEqOp::Loudness {
                on: None,
                strength_pct: Some(35.0),
                reference_pct: None,
                reference_now: None,
                done: true
            }
        );
        let op = HostEqOp::Loudness {
            on: Some(true),
            strength_pct: None,
            reference_pct: None,
            reference_now: Some(true),
            done: false,
        };
        let text = serde_json::to_string(&op).unwrap();
        assert_eq!(
            text,
            r#"{"op":"loudness","on":true,"reference_now":true,"done":false}"#
        );
        assert_eq!(serde_json::from_str::<HostEqOp>(&text).unwrap(), op);
    }

    /// Every tube change is one op on the wire, in the words the other fronts use, and comes back
    /// whole; none of them carries the whole settings.
    #[test]
    fn every_tube_change_round_trips_in_its_words() {
        let cases = [
            (TubeChange::On, r#"{"op":"tube","change":{"kind":"on"}}"#),
            (TubeChange::Off, r#"{"op":"tube","change":{"kind":"off"}}"#),
            (
                TubeChange::Voicing {
                    word: "push-pull".into(),
                },
                r#"{"op":"tube","change":{"kind":"voicing","word":"push-pull"}}"#,
            ),
            (
                TubeChange::Preset {
                    word: "300-dynamic".into(),
                },
                r#"{"op":"tube","change":{"kind":"preset","word":"300-dynamic"}}"#,
            ),
            (
                TubeChange::Knobs {
                    values: BTreeMap::from([
                        ("amount".to_string(), 6.0),
                        ("zout".to_string(), 500.0),
                    ]),
                },
                r#"{"op":"tube","change":{"kind":"knobs","values":{"amount":6.0,"zout":500.0}}}"#,
            ),
            (
                TubeChange::TubeType {
                    word: "6922".into(),
                },
                r#"{"op":"tube","change":{"kind":"tube_type","word":"6922"}}"#,
            ),
            (
                TubeChange::Number { n: 4242 },
                r#"{"op":"tube","change":{"kind":"number","n":4242}}"#,
            ),
            (
                TubeChange::DriveFollowsVolume { on: true },
                r#"{"op":"tube","change":{"kind":"drive_follows_volume","on":true}}"#,
            ),
            (
                TubeChange::Roll,
                r#"{"op":"tube","change":{"kind":"roll"}}"#,
            ),
            (
                TubeChange::Reset,
                r#"{"op":"tube","change":{"kind":"reset"}}"#,
            ),
        ];
        for (change, text) in cases {
            let op = HostEqOp::Tube { change };
            assert_eq!(serde_json::to_string(&op).unwrap(), text);
            assert_eq!(serde_json::from_str::<HostEqOp>(text).unwrap(), op);
        }
        let whole = r#"{"op":"tube","change":{"kind":"set","settings":{}}}"#;
        assert!(
            serde_json::from_str::<HostEqOp>(whole).is_err(),
            "the whole settings are not a change"
        );
    }
}
