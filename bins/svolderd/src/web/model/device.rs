// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The parts of a device's model the view has in another form: the volume, with the words of its
//! reading and its target and with its marks as candidates before any spacing rule, and the tone
//! control with its band table.

use serde::Serialize;

use crate::web::view::{Bands, Knob, Tone};

/// The volume's knob.
#[derive(Debug, Serialize)]
pub(crate) struct VolumeModel {
    pub(crate) key: String,
    pub(crate) label: &'static str,
    pub(crate) lo: i64,
    pub(crate) hi: i64,
    pub(crate) raw: Option<i64>,
    /// The reading's words, `–` before one.
    pub(crate) text: String,
    /// The step a climb goes to, or the one that a device that takes its time is on its way to: below
    /// `raw` on its way down.
    pub(crate) target: Option<i64>,
    pub(crate) target_text: Option<String>,
    pub(crate) muted: bool,
    /// The mute toggle's key.
    pub(crate) mute: Option<String>,
    /// Whether the bottom step is silence.
    pub(crate) silence: bool,
    /// The first step the curve can clip from.
    pub(crate) risk: Option<i64>,
    /// The highest step `[web] max_volume_db` allows.
    pub(crate) cap: Option<i64>,
    /// How long the device takes for each step on its way to the level written, in milliseconds. Left
    /// out for one that is there at once.
    #[serde(skip_serializing_if = "there_at_once")]
    pub(crate) walk_step_ms: u16,
    pub(crate) unread: bool,
    /// The words of every step from `lo` to `hi`.
    pub(crate) texts: Vec<String>,
    /// The dB of every step: `null` for silence and for a control whose unit is not dB.
    pub(crate) db: Vec<Option<f64>>,
    /// The candidate labels: bottom, top, then −60, −40, −20 and −10 where strictly inside.
    pub(crate) marks: Vec<MarkModel>,
    pub(crate) readout: String,
    pub(crate) unit: Option<String>,
    pub(crate) sub: Option<String>,
    pub(crate) notes: Vec<NoteModel>,
    pub(crate) room: bool,
    pub(crate) aria: String,
}

/// Whether a volume that takes `ms` for a step is at the level written at once.
#[expect(
    clippy::trivially_copy_pass_by_ref,
    reason = "serde hands the field by reference"
)]
fn there_at_once(ms: &u16) -> bool {
    *ms == 0
}

/// A candidate label on the volume's scale.
#[derive(Debug, Serialize)]
pub(crate) struct MarkModel {
    /// The fractional step it stands at.
    pub(crate) at: f64,
    pub(crate) text: String,
}

/// A note under the knob.
#[derive(Debug, Serialize)]
pub(crate) struct NoteModel {
    pub(crate) text: String,
    pub(crate) red: bool,
    pub(crate) popup: bool,
    pub(crate) eq: bool,
}

impl From<&Knob> for VolumeModel {
    fn from(knob: &Knob) -> Self {
        let words_at = |raw: i64| {
            usize::try_from(raw - knob.lo)
                .ok()
                .and_then(|i| knob.words.get(i))
                .cloned()
        };
        VolumeModel {
            key: knob.key.clone(),
            label: "Volume",
            lo: knob.lo,
            hi: knob.hi,
            raw: knob.raw,
            text: knob
                .raw
                .and_then(words_at)
                .unwrap_or_else(|| "–".to_string()),
            target: knob.target,
            target_text: knob.target.and_then(words_at),
            muted: knob.muted,
            mute: knob.mute.clone(),
            silence: knob.silence,
            risk: knob.risk,
            cap: knob.cap,
            walk_step_ms: knob.walk_step_ms,
            unread: knob.raw.is_none(),
            texts: knob.words.clone(),
            db: knob.levels.clone(),
            marks: knob
                .marks
                .iter()
                .map(|(at, text)| MarkModel {
                    at: *at,
                    text: text.clone(),
                })
                .collect(),
            readout: knob.readout.clone(),
            unit: knob.unit.clone(),
            sub: knob.sub.clone(),
            notes: knob
                .notes
                .iter()
                .map(|note| NoteModel {
                    text: note.text.clone(),
                    red: note.red,
                    popup: note.popup,
                    eq: note.eq,
                })
                .collect(),
            room: knob.room,
            aria: knob.aria.clone(),
        }
    }
}

/// The tone control with its band table.
#[derive(Debug, Serialize)]
pub(crate) struct ToneModel {
    #[serde(flatten)]
    pub(crate) tone: Tone,
    pub(crate) bands: Option<Bands>,
}
