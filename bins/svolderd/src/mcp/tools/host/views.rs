// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The computer as the tools answer with it: one JSON value for each part of its view.

use serde_json::{Value, json};
use svolder_host::eq::crossfeed::CrossfeedView;
use svolder_host::eq::live::port_value;
use svolder_host::eq::loudness::LoudnessView;
use svolder_host::eq::tube::TubeView;
use svolder_host::eq::{EqView, SpeakersView};
use svolder_ipc::host::{
    DacFacts, HostView, PathLine, SETUP_LIMIT, TUBE_KNOB_WORDS, computer_line, path_line,
    setup_check, sink_is_dac, tube_type_label, tube_voicing_label, tube_voicing_word,
};

pub(super) fn volume_json(view: &HostView) -> Value {
    view.volume.as_ref().map_or(
        Value::Null,
        |volume| json!({ "percent": volume.pct, "muted": volume.muted, "sink": volume.sink }),
    )
}

/// The EQ of `view`, `None` when it is unavailable.
fn eq_of(view: &HostView) -> Option<&EqView> {
    view.eq.as_ref().filter(|eq| eq.unavailable.is_none())
}

pub(super) fn eq_json(eq: &EqView) -> Value {
    let mut out = json!({
        "on": eq.on,
        "preset": eq.preset,
        "preamp_db": eq.preamp_db,
        "points": eq.points.iter().map(|point| json!({
            "type": point.kind,
            "frequency_hz": point.f,
            "gain_db": point.g,
            "q": point.q,
        })).collect::<Vec<_>>(),
    });
    if eq.running_unknown {
        out["unverified"] = json!(true);
    }
    out
}

/// The bypass of `view`, null when the EQ is unavailable or the daemon has none.
pub(super) fn bypass_of(view: &HostView) -> Value {
    eq_of(view)
        .and_then(|eq| eq.bypass.as_ref())
        .map_or(Value::Null, |bypass| {
            json!({
                "on": bypass.on,
                "held": {
                    "eq": bypass.held.eq,
                    "loudness": bypass.held.loudness,
                    "crossfeed": bypass.held.crossfeed,
                    "speakers": bypass.held.speakers,
                    "tube": bypass.held.tube,
                },
            })
        })
}

/// The levels of `view` (what the chain plays at, in dB, and its words), null when the EQ is
/// unavailable or the daemon has none.
pub(super) fn levels_of(view: &HostView) -> Value {
    eq_of(view)
        .and_then(|eq| eq.levels.as_ref())
        .map_or(Value::Null, |levels| {
            json!({
                "eq_db": levels.eq_db,
                "space_db": levels.space_db,
                "tube_db": levels.tube_db,
                "total_db": levels.total_db,
                "climb_to_db": levels.climb_to_db,
                "passthrough": levels.passthrough,
                "untouched": levels.untouched,
                "words": levels.words,
            })
        })
}

/// The loudness as the tools show it. `curve` (plot data, large) is left out on purpose.
fn loudness_json(ld: &LoudnessView) -> Value {
    let range = |r: &svolder_host::eq::crossfeed::Range| json!({ "min": r.min, "max": r.max, "step": r.step });
    let mut out = json!({
        "on": ld.on,
        "strength_pct": ld.strength_pct,
        "reference_pct": ld.reference_pct,
        "volume_pct": ld.volume_pct,
        "depth_db": ld.depth_db,
        "lift_db": ld.lift_db,
        "mids_db": ld.mids_db,
        "treble_db": ld.treble_db,
        "following": ld.following,
        "note": ld.note,
        "ranges": {
            "strength_pct": range(&ld.ranges.strength_pct),
            "reference_pct": range(&ld.ranges.reference_pct),
        },
    });
    if let Some(why) = &ld.unavailable {
        out["unavailable"] = json!(why);
    }
    out
}

/// The loudness of `view`, null when the EQ is unavailable or the daemon has none.
pub(super) fn loudness_of(view: &HostView) -> Value {
    eq_of(view)
        .and_then(|eq| eq.loudness.as_ref())
        .map_or(Value::Null, loudness_json)
}

/// The crossfeed as the tools show it. `curve` (plot data, large) and `models` (the schema of
/// `set_host_crossfeed` carries their words and ranges) are left out on purpose.
fn crossfeed_json(xf: &CrossfeedView) -> Value {
    let mut out = json!({
        "on": xf.on,
        "model": xf.model,
        "preset": xf.preset,
        "edited_from": xf.edited_from,
        "level_pct": xf.amount_pct,
        "level_db": xf.amount_db,
        "feed_db": xf.feed_db,
        "crossover_hz": xf.crossover_hz,
        "delay_ms": xf.delay_ms,
        "delay_floor_ms": xf.delay_floor_ms,
        "delay_own": xf.delay_own,
        "delay_settable": xf.delay_settable,
        "output": xf.output,
        "note": xf.note,
        "off_reason": xf.off_reason,
    });
    if let Some(why) = &xf.unavailable {
        out["unavailable"] = json!(why);
    }
    out
}

/// The virtual speakers as the tools show them. `curve` (plot data, large) is left out; the
/// fetched sets are listed, since `set_host_speakers` names one by its id.
/// The set fields are null while no set is chosen: a 0 dB change would read as a measured one.
fn speakers_json(sp: &SpeakersView) -> Value {
    let chosen = sp.set.is_some();
    let mut out = json!({
        "on": sp.on,
        "set": sp.set,
        "room": sp.room,
        "room_name": sp.room_name,
        "term": sp.term,
        "label": chosen.then_some(&sp.label),
        "licence": chosen.then_some(&sp.licence),
        "credit": sp.credit,
        "source_url": chosen.then_some(&sp.source_url),
        "angles": chosen.then_some(&sp.angles),
        "taps_ms": chosen.then_some(sp.taps_ms),
        "loudness_db": chosen.then_some(sp.loudness_db),
        "cut": sp.cut,
        "note": sp.note,
        "off_reason": sp.off_reason,
        "sets": sp.sets.iter().map(|set| json!({
            "id": set.id,
            "room": set.room,
            "room_name": set.room_name,
            "term": set.term,
            "label": set.label,
            "licence": set.licence,
            "credit": set.credit,
            "source_url": set.source_url,
        })).collect::<Vec<_>>(),
    });
    if let Some(why) = &sp.unavailable {
        out["unavailable"] = json!(why);
    }
    out
}

/// The virtual speakers of `view`, null when the EQ is unavailable or the daemon has none.
pub(super) fn speakers_of(view: &HostView) -> Value {
    eq_of(view)
        .and_then(|eq| eq.speakers.as_ref())
        .map_or(Value::Null, speakers_json)
}

/// The crossfeed of `view`, null when the EQ is unavailable or the daemon has none.
pub(super) fn crossfeed_of(view: &HostView) -> Value {
    eq_of(view)
        .and_then(|eq| eq.crossfeed.as_ref())
        .map_or(Value::Null, crossfeed_json)
}

/// The tube stage as the tools show it: the current voicing's knobs, the load, the
/// imperfections and what the stage says of itself. The knobs are keyed by the names
/// `set_host_tube` takes, so a value read is written back by the same name; the words table says
/// what each is and in which unit.
pub(in crate::mcp::tools) fn tube_json(tube: &TubeView) -> Value {
    let settings = &tube.settings;
    let knobs = settings.knobs();
    let mut out = json!({
        "on": tube.on,
        "loaded": tube.loaded,
        "voicing": tube_voicing_word(settings.voicing),
        "voicing_label": tube_voicing_label(settings.voicing),
        "tube": tube_type_label(settings.voicing, knobs.tube),
        "tube_index": knobs.tube,
        "number": knobs.number,
        "drive_follows_volume": settings.drive_follows_volume,
        "bloom_db": port_value(tube.bloom_db),
        "reserve_db": port_value(tube.reserve_db),
        "latency_samples": tube.latency,
        "note": tube.note,
    });
    if let Value::Object(map) = &mut out {
        for words in &TUBE_KNOB_WORDS {
            map.insert(
                words.name.to_string(),
                json!(settings.value(words.name).map(port_value)),
            );
        }
    }
    out
}

/// The tube stage of `view`, null when the EQ is unavailable or the daemon has no controller.
pub(super) fn tube_of(view: &HostView) -> Value {
    eq_of(view).map_or(Value::Null, |eq| tube_json(&eq.tube))
}

/// The path of `view`'s route judged: the DAC's when the sink is one of `dacs`, else the
/// computer's alone; null with no route.
fn path_of(view: &HostView, dacs: &[DacFacts]) -> Value {
    let Some(route) = &view.route else {
        return Value::Null;
    };
    let dac = route
        .sink
        .as_ref()
        .and_then(|sink| dacs.iter().find(|dac| sink_is_dac(sink, dac)));
    let line: PathLine = match dac {
        Some(dac) => path_line(route, dac),
        None => computer_line(route),
    };
    json!({
        "verdict": line.verdict.key(),
        "end_to_end": line.end_to_end().key(),
        "words": line.words,
        "sentence": line.sentence(),
        "dac": dac.map(|dac| dac.display.clone()),
    })
}

/// The config check of `view`'s route: its sink, summary, `from_player`, `to_dac` and the seven
/// lines; null with no route.
fn config_of(view: &HostView) -> Value {
    let Some(route) = &view.route else {
        return Value::Null;
    };
    let check = setup_check(route);
    let lines: Vec<Value> = check
        .lines
        .iter()
        .map(|line| json!({ "key": line.key, "outcome": line.outcome.key(), "words": line.words }))
        .collect();
    json!({
        "sink": check.sink,
        "outcome": check.summary.key(),
        "summary": check.summary_words(),
        "from_player": check.io.from_player,
        "to_dac": check.io.to_dac,
        "limit": SETUP_LIMIT,
        "lines": lines,
    })
}

pub(super) fn host_json(view: &HostView, dacs: &[DacFacts]) -> Value {
    // The status alone: what a track says of itself is text whoever made the page, the stream or
    // the file wrote, and a model would read it as part of the answer.
    let player = view
        .playing
        .as_ref()
        .map_or(Value::Null, |p| json!({ "status": p.status }));
    let mut out = json!({
        "volume": volume_json(view),
        "eq": eq_of(view).map_or(Value::Null, eq_json),
        "crossfeed": crossfeed_of(view),
        "tube": tube_of(view),
        "speakers": speakers_of(view),
        "loudness": loudness_of(view),
        "bypass": bypass_of(view),
        "levels": levels_of(view),
        "player": player,
        "path": path_of(view, dacs),
        "config": config_of(view),
    });
    if let Some(why) = view.eq.as_ref().and_then(|eq| eq.unavailable.as_ref()) {
        out["unavailable"] = json!(why);
    } else if !view.available {
        out["unavailable"] = json!("computer controls unavailable: host audio is off");
    }
    out
}
