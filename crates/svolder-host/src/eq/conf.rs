// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! An apply's request, checked, and the config text of the chain it asks for.

use svolder_profiles::tone::apo;

use super::crossfeed::Stage;
use super::failure::{EqFailure, refusal};
use super::headroom::{check_playable, config_stage_cost_db, played_preamp, tube_reserve_db};
use super::live::{self, CONFIG_RATE_HZ, SLOTS, SpeakersGraph};
use super::manage::ApplyRequest;
use super::points::Points;
use super::{HostEqState, Route};

/// The pure prefix of an apply: the request's preamp, filters and rate are checked, and its preamp
/// is set to the one the filters need at its rate, so nothing is ever applied above unity. Returns
/// the points the request holds. Every path that applies (`Host::apply`, the lab's model of it)
/// goes through here.
///
/// The stated preamp is bounded where it is read (a file, the configuration); the one saved may
/// be lower than -30 dB for a correction that peaks high, and is applied again as it stands. Here
/// the filters are checked, and a preamp that is not a number or boosts beyond +30 dB is refused.
pub(crate) fn checked_request(request: &mut ApplyRequest) -> Result<Points, EqFailure> {
    let stated = request.correction.preamp_db;
    if !stated.is_finite() || stated > 30.0 {
        return Err(refusal(
            format!("the correction cannot be applied: Preamp {stated} dB is not within +30 dB"),
            "Fix the preamp",
        ));
    }
    let held = Points::from_filters(&request.correction.filters, &request.slots);
    if let Some(why) = request
        .tube
        .as_ref()
        .and_then(|conf| conf.settings.problem())
    {
        return Err(refusal(
            format!("the tube stage cannot be applied: {why}"),
            "Set the value inside its range",
        ));
    }
    if request.correction.filters.len() > SLOTS {
        return Err(refusal(
            format!(
                "{} filters; the computer EQ holds {SLOTS}",
                request.correction.filters.len()
            ),
            "Use a curve of 16 filters or fewer",
        ));
    }
    let mut shape = request.correction.clone();
    shape.preamp_db = 0.0;
    apo::validate(&shape).map_err(|e| {
        refusal(
            format!("the correction cannot be applied: {e}"),
            "Fix the band or the filter it names",
        )
    })?;
    // A flat request plays none of its points: they are kept, and are not checked.
    let playable = match check_playable(
        &request.correction,
        request.rate_hz.unwrap_or(CONFIG_RATE_HZ),
    ) {
        Ok(()) => true,
        Err(why) if !request.flat => return Err(why),
        Err(_) => false,
    };
    if let Some(settings) = &request.crossfeed {
        Stage::of(settings, request.rate_hz.unwrap_or(CONFIG_RATE_HZ)).map_err(|why| {
            refusal(
                format!("the crossfeed cannot be applied: {why}"),
                "Change the crossfeed's crossover or model",
            )
        })?;
    }
    if let Some(speakers) = &request.speakers {
        SpeakersGraph::new(&speakers.wav, speakers.on).map_err(|why| {
            refusal(
                format!("the virtual speakers cannot be applied: {why}"),
                "Fetch the set again, or choose another",
            )
        })?;
    }
    // Whatever the correction states, it is never applied above unity. Points that cannot be
    // measured at this rate keep the preamp they state, which a later turn-on measures again.
    request.correction.preamp_db = match playable {
        true => played_preamp(
            &request.correction,
            request.rate_hz.unwrap_or(CONFIG_RATE_HZ),
        ),
        false => request.correction.preamp_db.min(0.0),
    };
    Ok(held)
}

/// The config a running chain restarts from for `request`: its points under the preamp they need
/// at its rate, written for the sink and route `state` holds. Shared by `Host::keep_conf` and the
/// lab's model of it.
pub(crate) fn kept_conf(state: &HostEqState, request: ApplyRequest) -> String {
    let mut correction = request.correction.clone();
    correction.preamp_db = played_preamp(&correction, request.rate_hz.unwrap_or(CONFIG_RATE_HZ));
    let points = Points::from_filters(&correction.filters, &request.slots);
    conf_text(
        &points,
        correction.preamp_db,
        &state.target,
        state.route,
        &request,
    )
}

/// The config text for `points` under the EQ preamp `preamp_db`, as `request` says: a flat
/// request writes the identity slots and no EQ preamp, a crossfeed in the request writes the
/// stage on with its worst gain taken from the preamp, so nothing plays above unity.
pub(crate) fn conf_text(
    points: &Points,
    preamp_db: f64,
    target: &str,
    route: Route,
    request: &ApplyRequest,
) -> String {
    let rate = request.rate_hz.unwrap_or(CONFIG_RATE_HZ);
    let (points, eq_preamp) = match (request.flat, request.identity) {
        (_, Some(db)) => (
            Points {
                filters: Vec::new(),
                slots: Vec::new(),
            },
            db,
        ),
        (true, None) => (
            Points {
                filters: Vec::new(),
                slots: Vec::new(),
            },
            0.0,
        ),
        (false, None) => (points.clone(), preamp_db),
    };
    let (stage, preamp) = match &request.crossfeed {
        // The request was checked ([`checked_request`]): the stage holds at this rate.
        Some(settings) => match Stage::of(settings, rate) {
            Ok(stage) => (stage, eq_preamp - config_stage_cost_db(settings, rate)),
            Err(_) => (Stage::bypass(), eq_preamp),
        },
        None => (Stage::bypass(), eq_preamp),
    };
    // The request was checked ([`checked_request`]): the path is one the config can hold.
    let speakers = request
        .speakers
        .as_ref()
        .and_then(|speakers| SpeakersGraph::new(&speakers.wav, speakers.on).ok());
    // The node is written only once its plugin file was ([`Host::apply`]), and always off.
    let tube = request.tube.as_ref().and_then(|conf| {
        live::TubeGraph::new(conf.path.as_deref()?, &conf.settings.ports(false)).ok()
    });
    let preamp = preamp - tube_reserve_db(tube.is_some());
    live::render_live_conf_with_tube(
        &points,
        preamp,
        target,
        route,
        rate,
        &stage,
        speakers.as_ref(),
        tube.as_ref(),
    )
}
