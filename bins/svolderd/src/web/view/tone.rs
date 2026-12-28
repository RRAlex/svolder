// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The tone control: its mode, its curve (display only, drawn here from the response maths),
//! the preset that is on and the band table, in the one band wording.
//!
//! `curve_fixture` (tests only) writes the numbers the page's `tone-curve.js` is held to.

use std::collections::BTreeMap;
use std::sync::{Mutex, PoisonError};

use serde::Serialize;
use serde_json::Value;
use svolder_profiles::tone::fit::{GAP_DB, Preview};
use svolder_profiles::tone::preset::{self, On, Preset};
use svolder_profiles::{EqMode, EqParam, EqSpec, tone::response, units};

use svolder_proto::FunctionId;

use super::{Snapshot, minus};

#[cfg(test)]
mod curve_fixture;

/// How many points the curve has: log-spaced, 20 Hz to 20 kHz.
pub(crate) const POINTS: usize = svolder_profiles::tone::fit::PREVIEW_POINTS;

/// The tone control.
#[derive(Debug, Clone, Serialize)]
pub(crate) struct Tone {
    pub(crate) modes: Vec<ModeChoice>,
    /// The mode as the device reads it: `flat`, `eq` or `loudness`; `None` before a reading.
    pub(crate) mode: Option<&'static str>,
    pub(crate) note: Option<&'static str>,
    /// Whether the mode is Loudness: its button then carries the round - and +.
    pub(crate) loud: bool,
    /// The loudness strength's reading, while the mode is Loudness and it has been read.
    pub(crate) strength: Option<String>,
    #[serde(flatten)]
    pub(crate) curve: Curve,
}

/// One value of the mode track.
#[derive(Debug, Clone, Serialize)]
pub(crate) struct ModeChoice {
    /// What a write sends: `flat`, `eq`, `loudness`.
    pub(crate) name: &'static str,
    /// What the track says: `Flat`, `EQ`, `Loudness`.
    pub(crate) label: &'static str,
    pub(crate) on: bool,
}

/// The curve: the raw readings it is made of, the bands' response, its peak and a marker per band.
#[derive(Debug, Clone, Serialize)]
pub(crate) struct Curve {
    pub(crate) readings: Readings,
    /// The bands' curve in dB at the curve's 181 frequencies, while every band is read.
    pub(crate) response: Option<Vec<f64>>,
    /// The imported preset the curve is drawn against, while one is on the device (or loaded
    /// with changes): the TUI's rule. Left out for any other preset.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) overlay: Option<Overlay>,
    /// The summed peak, where it is worth a warning.
    pub(crate) peak: Option<Peak>,
    /// A marker per band that has reported in full, at its own frequency and gain.
    pub(crate) markers: Vec<Marker>,
}

/// The raw readings of the tone control.
#[derive(Debug, Clone, Serialize)]
pub(crate) struct Readings {
    /// Each band's frequency, gain and Q as raw steps, `None` where not read.
    pub(crate) bands: Vec<[Option<i64>; 3]>,
    /// The mode, as [`Tone::mode`] has it.
    pub(crate) mode: Option<&'static str>,
}

/// The summed curve's peak.
#[derive(Debug, Clone, Serialize)]
pub(crate) struct Peak {
    pub(crate) db: f64,
    /// `peak +4.2 dB`.
    pub(crate) words: String,
}

/// An imported preset's correction drawn against the device's curve: the target, the fit and
/// where the fit misses, on the curve's own 181 points.
#[derive(Debug, Clone, Serialize)]
pub(crate) struct Overlay {
    /// The preset's name.
    pub(crate) name: String,
    /// Where it came from, as the preset remembers it.
    pub(crate) origin: Option<String>,
    /// The correction's response in dB, without its preamp.
    pub(crate) target: Vec<f64>,
    /// The response in dB of the bands standing on the device.
    pub(crate) fit: Option<Vec<f64>>,
    /// The runs where the fit misses the target by more than `gap_db`, as `[from_hz, to_hz]`.
    pub(crate) gap: Vec<[f64; 2]>,
    /// The least the fit may miss by, in dB, before the gap between them counts.
    pub(crate) gap_db: f64,
    /// The root-mean-square miss in dB over 20 Hz to 10 kHz.
    pub(crate) rms_db: Option<f64>,
    /// The largest miss in dB.
    pub(crate) worst_db: Option<f64>,
    /// Where the largest miss is, in Hz.
    pub(crate) worst_hz: Option<f64>,
    /// The correction's preamp in dB.
    pub(crate) preamp_db: f64,
    /// How far the fit boosts at most, in dB (the volume to lower by).
    pub(crate) peak_db: f64,
}

/// The overlay of the imported preset standing on the device, `None` while the standing preset
/// is not imported: the one that is on, or the one last recalled while the bands differ from it.
/// The fit, the gap and the miss are those of the bands on the device now (`bands`, every one
/// read), so an edited band moves them as it moves the curve; `None` while a band is unread.
fn overlay(
    s: &Snapshot,
    eq: &EqSpec,
    raw: impl Fn(FunctionId) -> Option<i64>,
    bands: Option<&[response::BandParams]>,
) -> Option<Overlay> {
    let listed = s.presets.iter().map(|(p, _)| p);
    let recalled = s.info.recalled.as_deref();
    let standing = match preset::on(eq, raw, listed.clone(), recalled) {
        On::Preset(p) => p,
        On::Custom => {
            let name = recalled?;
            listed.clone().find(|p| preset::same_name(&p.name, name))?
        }
        On::Unread => return None,
    };
    let source = standing.source.as_ref()?;
    let preview = Preview::of_bands(&source.correction, bands?, &response::log_freqs(POINTS));
    let fit = preview.fit.as_ref();
    Some(Overlay {
        name: standing.name.clone(),
        origin: source.origin.clone(),
        gap: fit
            .iter()
            .flat_map(|fit| fit.gap.iter().map(|span| [span.from_hz, span.to_hz]))
            .collect(),
        gap_db: GAP_DB,
        rms_db: fit.map(|fit| fit.rms_db),
        worst_db: fit.map(|fit| fit.worst_db),
        worst_hz: fit.map(|fit| fit.worst_hz),
        preamp_db: preview.preamp_db,
        peak_db: preview.peak_db,
        target: preview.target,
        fit: preview.fit.map(|fit| fit.response),
    })
}

/// One band's marker.
#[derive(Debug, Clone, Serialize)]
pub(crate) struct Marker {
    pub(crate) band: usize,
    /// Its frequency in Hz.
    pub(crate) hz: f64,
    /// The level it sits at, in dB.
    pub(crate) db: f64,
}

/// The tone control's mode as `raw` reads it.
fn mode_of(eq: &EqSpec, raw: impl Fn(FunctionId) -> Option<i64>) -> Option<EqMode> {
    raw(eq.mode_id())
        .and_then(|r| u8::try_from(r).ok())
        .and_then(EqMode::from_raw)
}

/// The dB a band's marker sits at: its own gain in EQ and in Flat, 0 in Loudness and while the
/// mode is unread.
fn marker_db(mode: Option<EqMode>, gain: f64) -> f64 {
    match mode {
        Some(EqMode::Eq | EqMode::Flat) => gain,
        _ => 0.0,
    }
}

/// The words of a peak of `peak` dB, with the page's minus.
fn peak_words(peak: f64) -> String {
    minus(&format!("peak {peak:+.1} dB"))
}

/// Band `band`'s own frequency in Hz and gain in dB, when it has reported all three of its
/// values and each is a step the band holds.
fn own(eq: &EqSpec, raw: impl Fn(FunctionId) -> Option<i64>, band: usize) -> Option<(f64, f64)> {
    let step = |param: EqParam| u8::try_from(raw(eq.band_id(band, param)?)?).ok();
    step(EqParam::Q)?;
    Some((
        eq.frequency(band, step(EqParam::Frequency)?)?,
        eq.gain_db(step(EqParam::Gain)?),
    ))
}

/// Every step of every band's frequency, gain and Q with the core's words, for the page's drag:
/// `{"bands":[{"f":[[hz,"words"],…]},…],"gain":[[db,"words"],…],"q":[[q,"words"],…]}`, the index of
/// an entry being its raw step. It is some 27 kB and a device's page data is made up to 20 times a
/// second, so the table of each tone control is made once and kept while the daemon runs.
pub(crate) fn steps(eq: &EqSpec) -> &'static Value {
    static TABLES: Mutex<BTreeMap<String, &'static Value>> = Mutex::new(BTreeMap::new());
    let mut tables = TABLES.lock().unwrap_or_else(PoisonError::into_inner);
    // Found by its text: a number in a hand-written profile may be NaN, which equals nothing.
    let table = tables.entry(format!("{eq:?}"));
    table.or_insert_with(|| Box::leak(Box::new(steps_of(eq))))
}

/// The table [`steps`] keeps of `eq`.
fn steps_of(eq: &EqSpec) -> Value {
    let steps = 0..=EqSpec::STEP_MAX;
    let words = |band: usize, param: EqParam, raw: u8| {
        units::band_text(eq, band, param, i64::from(raw)).map_or_else(String::new, |t| minus(&t))
    };
    let bands: Vec<_> = (0..eq.bands.len())
        .map(|band| {
            let f: Vec<_> = steps
                .clone()
                .map(|raw| {
                    serde_json::json!([
                        eq.frequency(band, raw),
                        words(band, EqParam::Frequency, raw)
                    ])
                })
                .collect();
            serde_json::json!({ "f": f })
        })
        .collect();
    // Gain and Q do not depend on the band; band 0 speaks for them.
    let by = |value: fn(&EqSpec, u8) -> f64, param: EqParam| -> Vec<_> {
        steps
            .clone()
            .map(|raw| serde_json::json!([value(eq, raw), words(0, param, raw)]))
            .collect()
    };
    let table = serde_json::json!({
        "bands": bands,
        "gain": by(EqSpec::gain_db, EqParam::Gain),
        "q": by(EqSpec::q, EqParam::Q),
    });
    // The page gets each number as it reads back from its text, which can move its last digit.
    serde_json::from_str(&table.to_string()).unwrap_or(table)
}

/// The tone control's view.
pub(crate) fn tone(s: &Snapshot, eq: &EqSpec) -> Tone {
    let raw = |id| s.raw(id);
    let mode = mode_of(eq, raw);
    let modes = [EqMode::Flat, EqMode::Eq, EqMode::Loudness]
        .into_iter()
        .map(|m| ModeChoice {
            name: m.name(),
            label: m.display(),
            on: mode == Some(m),
        })
        .collect();
    let freqs = response::log_freqs(POINTS);
    let bands = response::bands_of(eq, raw);
    let response_db: Option<Vec<f64>> = bands.as_ref().map(|b| response::response_db(b, &freqs));
    let peak = response::clipping_peak(eq, raw).map(|db| Peak {
        db,
        words: peak_words(db),
    });
    // A band's point: its own frequency and gain in EQ and in Flat, 0 dB in Loudness and while
    // the mode is unread. A band that has not reported in full draws none.
    let markers = (0..eq.bands.len())
        .filter_map(|band| {
            let (hz, gain) = own(eq, raw, band)?;
            let db = marker_db(mode, gain);
            Some(Marker {
                band: band + 1,
                hz,
                db,
            })
        })
        .collect();
    let steps = (0..eq.bands.len())
        .map(|band| {
            [EqParam::Frequency, EqParam::Gain, EqParam::Q]
                .map(|param| eq.band_id(band, param).and_then(raw))
        })
        .collect();
    let note = match mode {
        Some(EqMode::Flat) => Some(
            "Flat bypasses the bands; the faint line is what EQ would do. Step a band and the \
             mode switches to EQ.",
        ),
        Some(EqMode::Loudness) => Some(
            "Loudness follows the volume: it adds more the lower you listen, and nothing at full \
             volume.",
        ),
        _ => None,
    };
    let loud = mode == Some(EqMode::Loudness);
    let strength = loud
        .then(|| raw(eq.loudness_id()))
        .flatten()
        .map(|r| r.to_string());
    Tone {
        modes,
        mode: mode.map(EqMode::name),
        note,
        loud,
        strength,
        curve: Curve {
            readings: Readings {
                bands: steps,
                mode: mode.map(EqMode::name),
            },
            response: response_db,
            overlay: overlay(s, eq, raw, bands.as_deref()),
            peak,
            markers,
        },
    }
}

/// The presets' part.
#[derive(Debug, Clone, Serialize)]
pub(crate) struct Presets {
    pub(crate) status: PresetStatus,
    pub(crate) rows: Vec<PresetRow>,
    /// Whether save, rename and delete show: the viewer may write and the configuration can be.
    pub(crate) editable: bool,
    /// Whether a recall may be made from here.
    pub(crate) recall: bool,
    /// Why save, rename and delete are hidden, for a viewer who may write.
    pub(crate) note: Option<String>,
}

/// The status line: `lead`, the preset's name in bold, `tail`.
#[derive(Debug, Clone, Serialize)]
pub(crate) struct PresetStatus {
    pub(crate) lead: &'static str,
    pub(crate) name: Option<String>,
    pub(crate) tail: &'static str,
}

/// One preset's row.
#[derive(Debug, Clone, Serialize)]
pub(crate) struct PresetRow {
    pub(crate) name: String,
    pub(crate) built_in: bool,
    /// Whether it was imported (AutoEq, a file): its bands are fitted, and are not overwritten
    /// by the device's curve.
    pub(crate) imported: bool,
    pub(crate) on: bool,
    /// What its recall and its delete post: `{"name": …}`.
    pub(crate) json: String,
    /// What its rename posts beside the new name: `{"from": …}`.
    pub(crate) rename_json: String,
}

/// The presets that fit, the one that is on ([`preset::on`] with the daemon's memory), and what
/// the viewer may do with them.
pub(crate) fn presets(s: &Snapshot, eq: &EqSpec) -> Presets {
    let raw = |id| s.raw(id);
    let listed: Vec<Preset> = s.presets.iter().map(|(p, _)| p.clone()).collect();
    let recalled = s.info.recalled.as_deref();
    let mode = mode_of(eq, raw);
    let on = preset::on(eq, raw, &listed, recalled);
    let on_name = match on {
        On::Preset(p) => Some(p.name.clone()),
        On::Unread | On::Custom => None,
    };
    let status = match on {
        On::Unread => PresetStatus {
            lead: "Reading the tone control…",
            name: None,
            tail: "",
        },
        On::Preset(p) => PresetStatus {
            lead: "On: ",
            name: Some(p.name.clone()),
            tail: "",
        },
        On::Custom => match recalled.and_then(|name| preset::find(&listed, name)) {
            Some(edited) => PresetStatus {
                lead: "",
                name: Some(edited.name.clone()),
                tail: ", edited. Save the bands to keep them.",
            },
            None if mode == Some(EqMode::Flat) => PresetStatus {
                lead: "Mode Flat: no preset is on.",
                name: None,
                tail: "",
            },
            None => PresetStatus {
                lead: "No preset matches these bands.",
                name: None,
                tail: "",
            },
        },
    };
    let rows = s
        .presets
        .iter()
        .map(|(p, built_in)| PresetRow {
            name: p.name.clone(),
            built_in: *built_in,
            imported: p.is_imported(),
            on: on_name
                .as_deref()
                .is_some_and(|n| preset::same_name(n, &p.name)),
            json: serde_json::json!({ "name": p.name }).to_string(),
            rename_json: serde_json::json!({ "from": p.name }).to_string(),
        })
        .collect();
    let writer = s.access.writes && !s.access.guest;
    Presets {
        status,
        rows,
        editable: writer && s.writable.is_ok(),
        recall: writer,
        note: match (writer, s.writable) {
            (true, Err(why)) => Some(format!("Saving presets is off: {why}")),
            _ => None,
        },
    }
}

/// The band table.
#[derive(Debug, Clone, Serialize)]
pub(crate) struct Bands {
    pub(crate) rows: Vec<BandRow>,
    /// Whether the rows are faint: the tone control is in Flat.
    pub(crate) faint: bool,
}

/// One band's row, in the one band wording with the page's minus.
#[derive(Debug, Clone, Serialize)]
pub(crate) struct BandRow {
    pub(crate) band: usize,
    pub(crate) f: String,
    pub(crate) g: String,
    pub(crate) q: String,
}

/// Every band's frequency, gain and Q.
pub(crate) fn bands(s: &Snapshot, eq: &EqSpec) -> Bands {
    let text = |band, param| {
        eq.band_id(band, param)
            .and_then(|id| s.raw(id))
            .and_then(|raw| units::band_text(eq, band, param, raw))
            .map_or_else(|| "–".to_string(), |t| minus(&t))
    };
    let mode = mode_of(eq, |id| s.raw(id));
    Bands {
        rows: (0..eq.bands.len())
            .map(|band| BandRow {
                band: band + 1,
                f: text(band, EqParam::Frequency),
                g: text(band, EqParam::Gain),
                q: text(band, EqParam::Q),
            })
            .collect(),
        faint: mode == Some(EqMode::Flat),
    }
}
