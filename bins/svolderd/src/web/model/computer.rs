// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The computer's own controls as the page's model: its volume, its live EQ with the curve the
//! points make, and the presets the computer side lists. Built per page for the shown device,
//! whose tone control gives the built-in presets their bands.

use serde::Serialize;
use svolder_host::eq::{
    BypassView, ChainLevels, CrossfeedView, EqView, LEGACY_NOTE, LEVEL_HELD_NOTE, LIVE_NOTE,
    LoudnessView, PASSTHROUGH_NOTE, SpeakersView,
};
use svolder_ipc::{DeviceInfo, HostView};
use svolder_profiles::tone::apo::{Correction, SourceFilter};
use svolder_profiles::tone::preset::{self, Preset};
use svolder_profiles::tone::response;

use crate::web::Web;
use crate::web::view::Access;

mod tube;
pub(crate) use tube::TubeModel;

/// How many points the curve has, as the tone control's does.
const POINTS: usize = svolder_profiles::tone::fit::PREVIEW_POINTS;

/// The computer's volume as the page draws it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub(crate) struct VolumeModel {
    /// Percent; above 100 when another program boosted the sink, which is shown as read.
    pub(crate) pct: u16,
    pub(crate) muted: bool,
    pub(crate) sink: String,
}

/// One point of the computer's EQ.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub(crate) struct PointModel {
    /// The slot the point sits in: its identity for as long as it exists, whatever place the
    /// table lists it in.
    pub(crate) slot: u8,
    /// `PK`, `LSC` or `HSC`.
    #[serde(rename = "type")]
    pub(crate) kind: String,
    pub(crate) f: f64,
    pub(crate) g: f64,
    pub(crate) q: f64,
}

/// The computer's EQ.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub(crate) struct EqModel {
    pub(crate) on: bool,
    /// Whether it could not be told if the chain runs: `on` is only what the state file says.
    pub(crate) running_unknown: bool,
    /// How many presets were loaded so far: a held value ends when it moves, even for a preset
    /// of the same name.
    pub(crate) loads: u64,
    pub(crate) points: Vec<PointModel>,
    pub(crate) preamp_db: f64,
    /// The preset the points came from, `custom` once a hand changed them.
    pub(crate) preset: Option<String>,
    /// Whether a drag is heard as it moves.
    pub(crate) live: bool,
    /// Why it is not.
    pub(crate) note: Option<String>,
    /// The most points there can be.
    pub(crate) max: u8,
    /// The points' summed curve in dB at 181 log-spaced frequencies from 20 Hz to 20 kHz, the
    /// preamp left out.
    pub(crate) response: Vec<f64>,
    /// The crossfeed as the host's own view gives it (the Sound popup's Crossfeed tab draws it);
    /// none from a host that has none.
    pub(crate) crossfeed: Option<CrossfeedView>,
    /// The virtual speakers as the host's own view gives it (the Sound popup's Virtual speakers
    /// tab draws it); none from a host that has none.
    pub(crate) speakers: Option<SpeakersView>,
    /// The loudness as the host's own view gives it; none from a host that has none.
    pub(crate) loudness: Option<LoudnessView>,
    /// What the chain plays at and the words for it, as the host's own view gives them; none
    /// from a host that has none.
    pub(crate) levels: Option<ChainLevels>,
    /// The bypass as the host's own view gives it; none from a host that has none, and then the
    /// page offers no bypass.
    pub(crate) bypass: Option<BypassView>,
    /// The tube stage in the words the Sound popup's Tube tab draws.
    pub(crate) tube: Option<TubeModel>,
}

/// One preset the computer side lists.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub(crate) struct PresetModel {
    pub(crate) name: String,
    pub(crate) built_in: bool,
    /// Whether the computer EQ is on with this preset.
    pub(crate) on: bool,
    /// Whether the computer can play it.
    pub(crate) playable: bool,
    /// Why not, when it cannot.
    pub(crate) why: Option<String>,
}

/// The computer's controls.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub(crate) struct ComputerModel {
    /// Absent while the sink has not been read, which the daemon does only while someone watches.
    pub(crate) volume: Option<VolumeModel>,
    pub(crate) eq: EqModel,
    pub(crate) presets: Vec<PresetModel>,
    /// Why the controls cannot be used: a whole `computer controls unavailable: <why>` sentence.
    pub(crate) unavailable: Option<String>,
}

/// The correction `points` make; a point whose type is not one the core knows is left out.
fn correction_of(points: &[PointModel], preamp_db: f64) -> Correction {
    Correction {
        preamp_db,
        filters: points
            .iter()
            .filter_map(|p| {
                Some(SourceFilter {
                    kind: p.kind.parse().ok()?,
                    f: p.f,
                    g: p.g,
                    q: p.q,
                })
            })
            .collect(),
    }
}

/// The curve of `points`, 181 values.
pub(crate) fn response_of(points: &[PointModel]) -> Vec<f64> {
    let freqs = response::log_freqs(POINTS);
    response::correction_db(&correction_of(points, 0.0), &freqs)
}

fn eq_model(view: &EqView) -> EqModel {
    let points: Vec<PointModel> = view
        .points
        .iter()
        .map(|p| PointModel {
            slot: p.slot,
            kind: p.kind.clone(),
            f: p.f,
            g: p.g,
            q: p.q,
        })
        .collect();
    EqModel {
        on: view.on,
        running_unknown: view.running_unknown,
        loads: view.loads,
        preamp_db: view.preamp_db,
        preset: view.preset.clone(),
        live: view.live,
        note: view.note.clone(),
        max: view.max,
        response: response_of(&points),
        points,
        crossfeed: view.crossfeed.clone(),
        speakers: view.speakers.clone(),
        loudness: view.loudness.clone(),
        levels: view.levels.clone(),
        bypass: view.bypass.clone(),
        tube: Some(tube::tube_model(&view.tube)),
    }
}

/// `view` as a guest reads it. What the EQ and its stages say of a failure can name a file or a
/// command of the user's, so a guest is told that there is a note and not what it says, and of what
/// cannot be used only that it cannot. The EQ's fixed notes name nothing and stay.
fn for_guest(view: &EqView) -> EqView {
    const WHY: &str = "sign in to see why";
    const FIXED: [&str; 4] = [LIVE_NOTE, LEGACY_NOTE, PASSTHROUGH_NOTE, LEVEL_HELD_NOTE];
    let kept_back = |note: &mut Option<String>, whose: &str| {
        if let Some(note) = note {
            *note = format!("{whose} a note; sign in to read it");
        }
    };
    let stage = |note: &mut Option<String>, unavailable: &mut Option<String>, whose: &str| {
        kept_back(note, whose);
        *unavailable = unavailable.take().map(|_| format!("unavailable: {WHY}"));
    };
    let mut view = view.clone();
    if !view
        .note
        .as_deref()
        .is_some_and(|note| FIXED.contains(&note))
    {
        kept_back(&mut view.note, "the computer EQ has");
    }
    view.unavailable = view
        .unavailable
        .map(|_| format!("computer controls unavailable: {WHY}"));
    kept_back(&mut view.tube.note, "the tube has");
    if let Some(xf) = &mut view.crossfeed {
        stage(&mut xf.note, &mut xf.unavailable, "crossfeed has");
    }
    if let Some(sp) = &mut view.speakers {
        stage(
            &mut sp.note,
            &mut sp.unavailable,
            "the virtual speakers have",
        );
    }
    if let Some(ld) = &mut view.loudness {
        stage(&mut ld.note, &mut ld.unavailable, "loudness has");
    }
    view
}

/// The presets the computer lists, `saved` and the built-ins of `shown`'s tone control among
/// them, each with whether the computer plays it.
fn presets_model(
    web: &Web,
    shown: Option<&DeviceInfo>,
    on: Option<&str>,
    saved: &[Preset],
) -> Vec<PresetModel> {
    let eq = shown
        .and_then(|info| web.fleet.profile(info))
        .and_then(|profile| profile.eq.clone());
    let listed: Vec<(Preset, bool)> = match &eq {
        Some(eq) => preset::fitting(eq, saved),
        None => saved.iter().map(|p| (p.clone(), false)).collect(),
    };
    listed
        .into_iter()
        .map(|(p, built_in)| {
            let why = preset::host_correction(&p).err();
            PresetModel {
                built_in,
                on: on.is_some_and(|name| preset::same_name(name, &p.name)),
                playable: why.is_none(),
                why,
                name: p.name,
            }
        })
        .collect()
}

/// The saved presets of `web`'s configuration, as the daemon holds it; none when it has none.
fn saved_presets(web: &Web) -> Vec<Preset> {
    web.fleet
        .config()
        .map(|config| config.presets.clone())
        .unwrap_or_default()
}

/// The computer's controls for a page showing `shown` to a viewer with `access`, from `view`;
/// `None` while the daemon does not serve them (the host is off).
pub(crate) async fn computer_model(
    web: &Web,
    access: Access,
    view: &HostView,
    shown: Option<&DeviceInfo>,
) -> Option<ComputerModel> {
    if !view.available {
        return None;
    }
    let eq = match view.eq.as_ref()? {
        eq if access.guest => &for_guest(eq),
        eq => eq,
    };
    let saved = saved_presets(web);
    let on = eq.on.then_some(eq.preset.as_deref()).flatten();
    Some(ComputerModel {
        volume: view.volume.as_ref().map(|v| VolumeModel {
            pct: v.pct,
            muted: v.muted,
            sink: v.sink.clone(),
        }),
        eq: eq_model(eq),
        presets: presets_model(web, shown, on, &saved),
        unavailable: eq.unavailable.clone(),
    })
}

#[cfg(test)]
mod tests;
