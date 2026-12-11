// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! `svolder host tube`: the tube stage on what the computer plays, through the daemon.
//!
//! The daemon owns the stage (it watches the output and resets it), so every verb is one
//! `HostEqOp::Tube` request to it, a change of the one thing the verb names (`set a=1 b=2` is one
//! `Knobs` change): the daemon applies it to the settings it holds, so another front's change in
//! between is not undone. The names and ranges of the knobs are the plugin's port table and each
//! voicing's output-impedance range, checked by `svolder_ipc::host` in the words every front uses;
//! a value outside its range is refused here with the range before anything is sent, never held
//! to it. `set` checks every pair before it sends any. Without a daemon, `show` reads the saved
//! settings and every verb is refused.

use std::process::ExitCode;

use svolder_host::eq::EqFailure;
use svolder_host::eq::tube::{TubeSettings, TubeView, TubeVoicing, tube_latency_for};
use svolder_ipc::host::{
    check_tube_knob, tube_knob, tube_knob_names, tube_knob_words, tube_preset, tube_type_index,
    tube_type_label, tube_voicing, tube_voicing_word,
};
use svolder_ipc::{CODE_COMPUTER_UNAVAILABLE, Config, HostEqOp, TubeChange};

use std::collections::BTreeMap;

use super::host_crossfeed::{Answer, Reach, reach, usage};
use super::host_eq::{eq_op, eq_view};
use crate::backend::Globals;
use crate::cli::HostTubeCommand;
use crate::recovery::{Failure, Kind};

/// Why `show` has only the saved settings when a daemon answers with no computer EQ.
const HOST_IS_OFF: &str = "the daemon's host audio is off";
/// Why `show` has only the saved settings when the daemon did not answer in time.
const NO_ANSWER_UNKNOWN: &str = "the daemon did not answer, so whether it plays now is unknown";
/// Why `show` cannot say whether the tube plays when no daemon runs: a TUI without a daemon may
/// be playing it.
const NO_DAEMON_UNKNOWN: &str = "no daemon is running, so whether it plays now is unknown";

/// The rates a stage's latency is told in, to put a time beside its samples.
const USUAL_RATES: [u32; 8] = [
    44_100, 48_000, 88_200, 96_000, 176_400, 192_000, 352_800, 384_000,
];

/// `svolder host tube [--json] [VERB]`.
pub(crate) async fn run(g: &Globals<'_>, json: bool, command: Option<HostTubeCommand>) -> ExitCode {
    let config = Config::load().map_err(|e| e.to_string());
    let (saved, saved_on) = saved_at(&super::host_eq::state_path());
    match answer(
        g,
        config.as_ref().map_err(String::as_str),
        saved,
        saved_on,
        json,
        command,
    )
    .await
    {
        Ok(answer) => {
            answer.out.iter().for_each(|line| println!("{line}"));
            answer
                .err
                .iter()
                .for_each(|line| eprintln!("svolder: {line}"));
            ExitCode::SUCCESS
        }
        Err(failure) => failure.report(),
    }
}

/// The tube settings in effect at the state file `path` and its switch: the state's, else the
/// settings kept before any state existed ([`svolder_host::eq::HostEqSettings::effective`]).
fn saved_at(path: &std::path::Path) -> (Option<TubeSettings>, bool) {
    let on = svolder_host::eq::HostEqState::load(path)
        .ok()
        .flatten()
        .is_some_and(|state| state.tube_on);
    if let Some(why) = svolder_host::eq::HostEqSettings::unreadable(path) {
        eprintln!("svolder: ignoring the kept computer EQ settings: {why}");
    }
    (svolder_host::eq::HostEqSettings::effective(path).tube, on)
}

/// What `command` (show, with none) does and says. `saved` is the settings the state file keeps
/// and `saved_on` its tube switch, which `show` reads when no daemon serves the computer EQ.
async fn answer(
    g: &Globals<'_>,
    config: Result<&Config, &str>,
    saved: Option<TubeSettings>,
    saved_on: bool,
    json: bool,
    command: Option<HostTubeCommand>,
) -> Result<Answer, Failure> {
    // An unreadable configuration is reported for a verb; `show` still has the saved settings to
    // read.
    let config = match (config, &command) {
        (Ok(config), _) => Some(config),
        (Err(why), Some(_)) => return Err(Failure::of(Kind::ConfigUnreadable, why)),
        (Err(_), None) => None,
    };
    let (socket, eq) = match reach(g, config).await {
        Reach::Serving(socket, eq) => (socket, eq),
        Reach::NoComputer => {
            return match command {
                None => {
                    let (view, repairs) = offline(saved, false, HOST_IS_OFF);
                    Ok(shown(&view, json, true, &repairs))
                }
                Some(_) => Err(Failure {
                    code: CODE_COMPUTER_UNAVAILABLE,
                    what: "the daemon serves no computer EQ (host audio is off for it)".to_string(),
                    next: "Restart it without SVOLDER_HOST=off, then try again".to_string(),
                    reason: None,
                    adapter_hint: None,
                }),
            };
        }
        Reach::Silent => {
            return match command {
                None => {
                    let (view, repairs) = offline(saved, saved_on, NO_ANSWER_UNKNOWN);
                    Ok(shown_unknown(&view, json, &repairs))
                }
                Some(_) => Err(Failure::of(
                    Kind::DaemonError,
                    "the daemon did not answer in time",
                )),
            };
        }
        Reach::NoDaemon => {
            return match command {
                None => {
                    let (view, repairs) = offline(saved, saved_on, NO_DAEMON_UNKNOWN);
                    Ok(shown_unknown(&view, json, &repairs))
                }
                Some(_) => Err(needs_a_daemon()),
            };
        }
    };
    let before = eq.tube;
    let Some(command) = command else {
        return Ok(shown(&before, json, false, &[]));
    };
    eq_op(&socket, request(&command, before.settings.voicing)?).await?;
    let after = eq_view(&socket).await.map(|eq| eq.tube).ok_or_else(|| {
        Failure::of(
            Kind::DaemonError,
            "the daemon did not show the tube stage after the change",
        )
    })?;
    Ok(match json {
        true => shown(&after, true, false, &[]),
        false => said(&command, &after),
    })
}

/// The refusal of a verb with no daemon serving the computer EQ.
fn needs_a_daemon() -> Failure {
    Failure {
        code: Kind::NoDaemon.code(),
        what: "the tube stage needs svolderd, and none serves the computer EQ".to_string(),
        next: "Start it with `svolder daemon install`, then try again".to_string(),
        reason: None,
        adapter_hint: None,
    }
}

/// The saved settings as a view, for a machine with no daemon: the settings repaired as the
/// controller would on its start, the state file's switch `on`, and `why` as the note. The repairs
/// come back as the warnings the controller would give, which `show` prints too.
fn offline(settings: Option<TubeSettings>, on: bool, why: &str) -> (TubeView, Vec<String>) {
    let (settings, repairs) = settings.unwrap_or_default().repaired();
    let view = TubeView {
        on,
        bloom_db: settings.bloom_db(),
        settings,
        note: Some(why.to_string()),
        ..TubeView::default()
    };
    (view, repairs)
}

/// The request `command` stands for, its words and numbers checked against the voicings, the tube
/// types and the port table's ranges (in the words every front uses) before anything is sent.
/// `voicing` is the one that plays now, which the output impedance and the tube type are checked
/// against; the daemon checks again against the voicing it holds when the change lands.
fn request(command: &HostTubeCommand, voicing: TubeVoicing) -> Result<HostEqOp, Failure> {
    let refused = |e: EqFailure| usage(e.what, e.next);
    let change = match command {
        HostTubeCommand::On => TubeChange::On,
        HostTubeCommand::Off => TubeChange::Off,
        HostTubeCommand::Voicing { word } => {
            tube_voicing(word).map_err(refused)?;
            TubeChange::Voicing { word: word.clone() }
        }
        HostTubeCommand::Preset { name } => {
            tube_preset(name).map_err(refused)?;
            TubeChange::Preset { word: name.clone() }
        }
        HostTubeCommand::Roll => TubeChange::Roll,
        HostTubeCommand::Reset => TubeChange::Reset,
        HostTubeCommand::Tube { kind } => {
            tube_type_index(voicing, kind).map_err(refused)?;
            TubeChange::TubeType { word: kind.clone() }
        }
        HostTubeCommand::Number { n } => {
            let number = number_of("number", n)?;
            check_tube_knob(voicing, "number", number).map_err(refused)?;
            TubeChange::Number { n: number as u32 }
        }
        HostTubeCommand::Set { pairs } => {
            let mut values = BTreeMap::new();
            for pair in pairs {
                let Some((name, value)) = pair.split_once('=') else {
                    return Err(usage(
                        format!("{pair:?} is not a name=value pair"),
                        format!(
                            "Write each knob as name=value, from {}",
                            tube_knob_names().join(", ")
                        ),
                    ));
                };
                let name = tube_knob(name).map_err(refused)?.name;
                let number = number_of(name, value)?;
                check_tube_knob(voicing, name, number).map_err(refused)?;
                values.insert(name.to_string(), number);
            }
            TubeChange::Knobs { values }
        }
        HostTubeCommand::DriveFollowsVolume { state } => TubeChange::DriveFollowsVolume {
            on: match state.trim().to_ascii_lowercase().as_str() {
                "on" => true,
                "off" => false,
                _ => {
                    return Err(usage(
                        format!("{state:?} is not on or off"),
                        "Say `on` or `off`".to_string(),
                    ));
                }
            },
        },
    };
    Ok(HostEqOp::Tube { change })
}

/// The number in `value`, the value of the knob `name`; else the refusal that gives the range.
fn number_of(name: &str, value: &str) -> Result<f64, Failure> {
    value
        .trim()
        .parse::<f64>()
        .ok()
        .filter(|v| v.is_finite())
        .ok_or_else(|| {
            let range = tube_knob(name).map_or_else(
                |_| String::new(),
                |port| format!(" from {} to {}", port.min, port.max),
            );
            usage(
                format!("{name}={value} is not a number"),
                format!("Give {name} as a number{range}"),
            )
        })
}

/// `view` for `show`: its lines, or with `--json` the view as the daemon sends it. `unavailable`
/// is a view of the saved settings for a daemon with no computer EQ: its note leads the lines.
fn shown(view: &TubeView, json: bool, unavailable: bool, repairs: &[String]) -> Answer {
    let out = match json {
        true => {
            // The repairs of the saved settings ride in the note, which is the view's one place
            // for what there is to say.
            let mut view = view.clone();
            if !repairs.is_empty() {
                let note = view.note.iter().chain(repairs).cloned().collect::<Vec<_>>();
                view.note = Some(note.join("; "));
            }
            vec![serde_json::to_string(&view).unwrap_or_default()]
        }
        false => {
            let mut lines = lines(view, unavailable);
            lines.extend(repairs.iter().map(|warning| format!("note: {warning}")));
            lines
        }
    };
    Answer {
        out,
        err: Vec::new(),
    }
}

/// `show` for a machine whose daemon cannot say whether the tube plays (none runs, or it is
/// silent): the first line says the live state is unknown and what the state file holds; with
/// `--json` the view carries the file's switch and the reason in `note`, then what the repair of
/// the saved settings said.
fn shown_unknown(view: &TubeView, json: bool, repairs: &[String]) -> Answer {
    let mut answer = shown(view, json, true, repairs);
    if !json {
        let why = view.note.as_deref().unwrap_or_default();
        answer.out[0] = format!(
            "tube: unknown: {why} (the saved state says {})",
            on_word(view)
        );
    }
    answer
}

/// What a verb says after the daemon took it: the value it holds now. A note the daemon left
/// follows.
fn said(command: &HostTubeCommand, after: &TubeView) -> Answer {
    let knobs = |names: &[&str]| -> Vec<String> {
        names
            .iter()
            .map(|name| knob_line(&after.settings, name))
            .collect()
    };
    let voicing = tube_voicing_word(after.settings.voicing);
    let mut err = match command {
        HostTubeCommand::On | HostTubeCommand::Off => vec![format!("tube {}", on_word(after))],
        HostTubeCommand::Voicing { .. } => vec![format!("tube voicing: {voicing}")],
        HostTubeCommand::Preset { name } => vec![format!(
            "tube preset: {} ({voicing})",
            name.trim().to_ascii_lowercase()
        )],
        HostTubeCommand::Roll | HostTubeCommand::Number { .. } => knobs(&["number"]),
        HostTubeCommand::Reset => vec![format!("tube {voicing} knobs: stock")],
        HostTubeCommand::Tube { .. } => knobs(&["tube"]),
        HostTubeCommand::Set { pairs } => {
            let names: Vec<String> = pairs
                .iter()
                .filter_map(|pair| pair.split_once('=').map(|(n, _)| n.trim().to_lowercase()))
                .collect();
            let names: Vec<&str> = names.iter().map(String::as_str).collect();
            knobs(&names)
        }
        HostTubeCommand::DriveFollowsVolume { .. } => vec![format!(
            "tube drive follows volume: {}",
            on_off(after.settings.drive_follows_volume)
        )],
    };
    err.extend(after.note.iter().map(|note| format!("note: {note}")));
    Answer {
        out: Vec::new(),
        err,
    }
}

/// The line that says the value of the knob `name`: the tube knob as the tube it chooses, the
/// others by their name.
fn knob_line(settings: &TubeSettings, name: &str) -> String {
    match name {
        "tube" => format!("tube type: {}", type_label(settings)),
        _ => format!("tube {name}: {}", knob_text(settings, name)),
    }
}

/// The tube the current voicing plays, as `6N1P into 6N6P`.
fn type_label(settings: &TubeSettings) -> String {
    tube_type_label(settings.voicing, settings.knobs().tube)
}

fn on_word(view: &TubeView) -> &'static str {
    on_off(view.on)
}

fn on_off(on: bool) -> &'static str {
    match on {
        true => "on",
        false => "off",
    }
}

/// The value of the knob `name` as a line shows it, with its unit: the one table of words every
/// screen reads, and for the raw tuning values (no words) the number and its unit.
fn knob_text(settings: &TubeSettings, name: &str) -> String {
    let Some(value) = settings.value(name) else {
        return String::new();
    };
    if let Some(words) = tube_knob_words(name) {
        return words.text(f64::from(value));
    }
    match name {
        "t_sag_att" | "t_sag_rel" | "t_grid" => format!("{value} ms"),
        "t_heat" => format!("{value} s"),
        _ => format!("{value}"),
    }
}

/// The latency as a line shows it: samples, and the time at each usual rate that has this many
/// (the view carries no rate, and 88.2 and 96 kHz share a count, as 176.4 and 192 do).
// One sample is singular, and a time under 0.01 ms is shown in microseconds.
fn latency_text(samples: u32) -> String {
    let times: Vec<String> = USUAL_RATES
        .into_iter()
        .filter(|rate| tube_latency_for(*rate) == samples)
        .map(|rate| {
            let ms = f64::from(samples) * 1000.0 / f64::from(rate);
            if ms < 0.01 {
                format!("{:.1} \u{b5}s at {rate} Hz", ms * 1000.0)
            } else {
                format!("{ms:.2} ms at {rate} Hz")
            }
        })
        .collect();
    let noun = if samples == 1 { "sample" } else { "samples" };
    match samples {
        0 => "0 samples".to_string(),
        _ if times.is_empty() => format!("{samples} {noun}"),
        _ => format!("{samples} {noun} ({})", times.join(", ")),
    }
}

/// The lines `show` prints for `view`.
fn lines(view: &TubeView, unavailable: bool) -> Vec<String> {
    let s = &view.settings;
    let mut lines = vec![match (&view.note, unavailable) {
        (Some(why), true) => format!("tube: {}: {why}", on_word(view)),
        _ => format!("tube: {}", on_word(view)),
    }];
    lines.push(format!(
        "loaded: {}",
        if view.loaded { "yes" } else { "no" }
    ));
    lines.push(format!("voicing: {}", tube_voicing_word(s.voicing)));
    lines.push(format!("tube type: {}", type_label(s)));
    for name in ["number", "amount", "even", "warmth", "sag", "zout"] {
        lines.push(format!("{name}: {}", knob_text(s, name)));
    }
    lines.push(format!(
        "load: {}, resonance {}, peak {}",
        knob_text(s, "zload"),
        knob_text(s, "res_hz"),
        knob_text(s, "peak")
    ));
    lines.push(format!(
        "imperfections: grid {}, heat {}, mismatch {}, drift {}, noise {}",
        knob_text(s, "grid"),
        knob_text(s, "heat"),
        knob_text(s, "mismatch"),
        knob_text(s, "drift"),
        knob_text(s, "noise")
    ));
    lines.push(format!(
        "raw: t_sag_att {}, t_sag_rel {}, t_grid {}, t_heat {}, t_bias {}",
        knob_text(s, "t_sag_att"),
        knob_text(s, "t_sag_rel"),
        knob_text(s, "t_grid"),
        knob_text(s, "t_heat"),
        knob_text(s, "t_bias")
    ));
    lines.push(format!(
        "drive follows volume: {}",
        on_off(s.drive_follows_volume)
    ));
    lines.push(format!("bloom: {:.1} dB", view.bloom_db).replace('-', "\u{2212}"));
    lines.push(format!("reserve: {:.1} dB", view.reserve_db));
    lines.push(format!("latency: {}", latency_text(view.latency)));
    if !unavailable {
        lines.extend(view.note.iter().map(|note| format!("note: {note}")));
    }
    lines
}

#[cfg(test)]
mod tests;
