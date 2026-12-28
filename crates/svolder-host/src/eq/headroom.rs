// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The headroom of the computer EQ: the preamp under which nothing the chain plays goes above
//! unity, what each stage takes off it, and the curves that cannot be played.

use svolder_profiles::tone::apo::Correction;
use svolder_profiles::tone::response;

use super::crossfeed::{CrossfeedSettings, Stage, stage_worst_over_db, worst_gain_db};
use super::failure::{EqFailure, refusal};
use super::live::{self, CONFIG_RATE_HZ};

/// The preamp a correction is applied with: its stated preamp, or minus its peak when that is
/// lower. The peak is the highest the filters rise anywhere the chain plays, DC to Nyquist, floored at 0 and
/// rounded up to 0.1 dB, so the computer EQ never goes above unity.
pub fn safe_preamp(correction: &Correction) -> f64 {
    played_preamp(correction, CONFIG_RATE_HZ)
}

/// [`safe_preamp`] of `correction` as it plays at `rate_hz`: the filters are held to what the
/// biquads are worked out for (`live::held`) and the peak is read at that rate, so the preamp
/// is measured on the very curve that comes out of the chain.
pub fn played_preamp(correction: &Correction, rate_hz: u32) -> f64 {
    let (sets, centres) = live::played_sets(correction, rate_hz);
    let peak = played_peak(&sets, &centres, rate_hz);
    // A peak that is not a number, or has no bound, is a filter that is not a filter:
    // [`check_playable`] refuses it, and the preamp then is the floor, never below it.
    let peak = match peak.is_nan() {
        true => f64::INFINITY,
        false => peak.max(0.0),
    };
    // Rounded up to a tenth of a dB, but a peak within 0.008 dB over a tenth (what
    // f32 rounding of the coefficients leaves) does not cost the next one.
    let limit = -((peak * 10.0 - PEAK_TOLERANCE_TENTHS).ceil().max(0.0) / 10.0);
    correction.preamp_db.min(limit).max(PREAMP_FLOOR_DB) + 0.0
}

/// What the crossfeed stage `settings` takes off the preamp at `rate_hz`, in dB: its worst gain
/// ([`worst_gain_db`]) rounded up to 0.1 as the EQ's own preamp is (a gain within 0.008 dB over a
/// tenth does not cost the next one), never below 0. The config's preamp and the controller's
/// both subtract this, so what the chain is started with is what the controller sends.
pub fn stage_cost_db(settings: &CrossfeedSettings, rate_hz: u32) -> f64 {
    ((worst_gain_db(settings, rate_hz) * 10.0 - STAGE_TOLERANCE_TENTHS)
        .ceil()
        .max(0.0))
        / 10.0
}

/// The sink rates a stage worked out at one rate may play at later: those of DACs up to 384 kHz,
/// and 705.6 and 768 kHz. No stage runs above [`STAGE_RATE_MAX_HZ`], but a graph that holds one in
/// its config is built again with it at whatever rate the sink moves to, and plays it until the
/// next look turns it off: that moment is paid for too.
pub(crate) const CONFIG_STAGE_RATES: [u32; 10] = [
    44_100, 48_000, 88_200, 96_000, 176_400, 192_000, 352_800, 384_000, 705_600, 768_000,
];

/// The highest sink rate a stage (crossfeed or the virtual speakers) runs at: their headroom is
/// shown up to it, so above it the stage is turned off with a note, and turning it on there is
/// refused.
pub const STAGE_RATE_MAX_HZ: u32 = 384_000;

/// The headroom a chain holds while its config has the tube node, in dB: the stage's gain is at
/// most this (flat, worst case), so a preamp that pays it keeps the played gain at or under unity
/// with the stage on or off. 0 for a chain with no node, so the preamp of a user who never loaded
/// the tube is today's to the bit.
pub fn tube_reserve_db(loaded: bool) -> f64 {
    match loaded {
        true => f64::from(svolder_tube::presets::RESERVE_DB),
        false => 0.0,
    }
}

/// How many answers of [`config_stage_cost_db`] each thread keeps: a drag asks for the same
/// settings several times an update (the view, the send, the save), the view asks on every tick
/// for the stage the last line put on the node, and an adopted state asks for up to two stages at
/// every rate a config may play at. The memo is per thread: a controller that moves between a
/// runtime's threads fills one on each.
const STAGE_COSTS_KEPT: usize = 2 * CONFIG_STAGE_RATES.len() + 4;

/// What a stage takes off the preamp, held in a config or sent live: the stage as it was worked
/// out for `rate_hz` plays at whatever rate the sink runs at later (a config's coefficients do not
/// follow it, and a line sent before the controller looks again carries the old ones), so this is
/// the most [`stage_cost_db`]-style cost over every usual rate, the delay's whole samples
/// included. A stage with no delayed side path (every model but Meier with an added delay) plays
/// the same at every rate, so its cost is [`stage_cost_db`]'s. The newest answers are kept
/// ([`STAGE_COSTS_KEPT`]) by the whole settings and the rate, which hold everything
/// [`fresh_stage_cost_db`] reads.
pub fn config_stage_cost_db(settings: &CrossfeedSettings, rate_hz: u32) -> f64 {
    use std::cell::RefCell;
    thread_local! {
        static KEPT: RefCell<Vec<(CrossfeedSettings, u32, f64)>> = const { RefCell::new(Vec::new()) };
    }
    if let Some(cost) = KEPT.with_borrow(|kept| {
        kept.iter()
            .find(|(held, at, _)| *at == rate_hz && held == settings)
            .map(|(.., cost)| *cost)
    }) {
        return cost;
    }
    let cost = fresh_stage_cost_db(settings, rate_hz);
    KEPT.with_borrow_mut(|kept| {
        if kept.len() >= STAGE_COSTS_KEPT {
            kept.remove(0);
        }
        kept.push((settings.clone(), rate_hz, cost));
    });
    cost
}

/// [`config_stage_cost_db`] worked out, with nothing kept.
pub(super) fn fresh_stage_cost_db(settings: &CrossfeedSettings, rate_hz: u32) -> f64 {
    match Stage::of(settings, rate_hz) {
        Ok(stage) if stage.delay_s != 0.0 && stage.s != [0.0; 5] => {
            let rates: Vec<u32> = CONFIG_STAGE_RATES
                .iter()
                .copied()
                .chain([rate_hz])
                .collect();
            ((stage_worst_over_db(&stage, &rates) * 10.0 - STAGE_TOLERANCE_TENTHS)
                .ceil()
                .max(0.0))
                / 10.0
        }
        _ => stage_cost_db(settings, rate_hz),
    }
}

/// How many answers of [`played_peak`] each thread keeps.
const PEAKS_KEPT: usize = 4;

/// [`response::played_peak_db_of`], remembering the newest few answers: a drag asks for the same
/// curve several times an update (the check, the view, the send, the save), a tick asks
/// for a few curves in turn, and one answer costs about a millisecond for sixteen filters.
pub(super) fn played_peak(sets: &[[f64; 5]], centres: &[f64], rate_hz: u32) -> f64 {
    use std::cell::RefCell;
    thread_local! {
        static NEWEST: RefCell<Vec<(Vec<u64>, f64)>> = const { RefCell::new(Vec::new()) };
    }
    // The count of sets keeps two splits of the same numbers into sets and centres apart.
    let key: Vec<u64> = [u64::from(rate_hz), sets.len() as u64]
        .into_iter()
        .chain(sets.iter().flatten().map(|c| c.to_bits()))
        .chain(centres.iter().map(|c| c.to_bits()))
        .collect();
    if let Some(peak) = NEWEST.with_borrow(|newest| {
        newest
            .iter()
            .find(|(held, _)| *held == key)
            .map(|(_, peak)| *peak)
    }) {
        return peak;
    }
    let peak = response::played_peak_db_of(sets, centres, rate_hz);
    NEWEST.with_borrow_mut(|newest| {
        if newest.len() >= PEAKS_KEPT {
            newest.remove(0);
        }
        newest.push((key, peak));
    });
    peak
}

/// The peak over a tenth of a dB the preamp's rounding forgives, in tenths of a dB: 0.008 dB.
/// The preamp is measured on the f32 coefficients that play; the tolerance only keeps a tenth
/// that the curve passes by a hair from costing the next one.
const PEAK_TOLERANCE_TENTHS: f64 = 0.08;
/// The stage's cost forgives only float noise (a worst gain of 1e-15 dB over a tenth): the EQ's
/// preamp beside it already spends [`PEAK_TOLERANCE_TENTHS`], and the two together must stay
/// within what a played chain is held to (0.01 dB).
const STAGE_TOLERANCE_TENTHS: f64 = 1e-4;
/// The deepest preamp the computer EQ plays, in dB: a curve that needs less is silence with a
/// resonance on top. A policy floor, the same as a typed biquad's own gain minimum.
const PREAMP_FLOOR_DB: f64 = -120.0;
/// The largest a coefficient can be: PipeWire clamps a `bq_raw`'s coefficient ports to this,
/// either way, so a filter past it would play as another filter.
const COEFFICIENT_LIMIT: f64 = 10.0;
/// The margin of the f32 stability test: the second Jury condition, `1 + a2 - |a1|`, must stay
/// above it, so the filter is stable in the coefficients as the chain runs them. It guards
/// stability and nothing about fidelity or noise: every hand-range point at every rate up to
/// 192 kHz passes.
const STABLE_MARGIN: f64 = 1e-7;

/// Whether `correction` can be played at `rate_hz` as it stands, `Ok` when it can: every filter
/// is finite and strictly stable in the f32 coefficients the chain runs, and the curve needs a
/// preamp within the floor. The refusal says which and what to do; nothing has changed when it is
/// asked for.
pub fn check_playable(correction: &Correction, rate_hz: u32) -> Result<(), EqFailure> {
    let (sets, centres) = live::played_sets(correction, rate_hz);
    for (index, set) in sets.iter().enumerate() {
        if set.iter().any(|c| !c.is_finite()) {
            return Err(refusal(
                format!(
                    "point {} cannot be worked out at {rate_hz} Hz: its frequency is too low for its shape at this rate",
                    index + 1
                ),
                "Raise its frequency, lower its Q or its gain, or use a lower sample rate",
            ));
        }
        if set.iter().any(|c| c.abs() > COEFFICIENT_LIMIT) {
            return Err(refusal(
                format!(
                    "point {} boosts more than the computer EQ's chain can hold at {rate_hz} Hz",
                    index + 1
                ),
                "Lower its gain",
            ));
        }
        let [b0, b1, b2, a1, a2] = *set;
        // A filter whose numerator is its denominator (0 dB) is the identity whatever its
        // poles: it is never refused, so a point can always be flattened and removed.
        if b0 == 1.0 && b1 == a1 && b2 == a2 {
            continue;
        }
        let stable = a2.abs() < 1.0 - STABLE_MARGIN && a1.abs() < 1.0 + a2 - STABLE_MARGIN;
        if !stable {
            return Err(refusal(
                format!(
                    "point {} would not be stable at {rate_hz} Hz: its frequency is too low for its shape at this rate",
                    index + 1
                ),
                "Raise its frequency, lower its Q or its gain, or use a lower sample rate",
            ));
        }
    }
    let peak = played_peak(&sets, &centres, rate_hz);
    if !peak.is_finite() || peak > -PREAMP_FLOOR_DB {
        return Err(refusal(
            match peak.is_finite() {
                true => format!(
                    "this curve peaks {peak:.0} dB above unity; the computer EQ plays curves up to {} dB",
                    -PREAMP_FLOOR_DB
                ),
                false => format!(
                    "this curve peaks without bound; the computer EQ plays curves up to {} dB",
                    -PREAMP_FLOOR_DB
                ),
            },
            "Lower the gains or the Q of the sharpest filters",
        ));
    }
    Ok(())
}

/// The sentence that says an apply lowered the stated preamp, `None` when it did not.
pub fn lowered_note(stated: f64, applied: f64) -> Option<String> {
    (applied < stated - 1e-9).then(|| {
        format!(
            "preamp lowered from {stated:.1} dB to {applied:.1} dB so the correction never clips"
        )
    })
}
