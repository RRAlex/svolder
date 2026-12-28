// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! `svolder host loudness`: the loudness on what the computer plays, through the daemon.
//!
//! The daemon owns the loudness (it follows the computer's volume), so every verb is one
//! `HostEqOp::Loudness` request to it. Every number printed comes from the `LoudnessView` it
//! sends; this module works none out. Without a daemon, `show` reads the saved settings and every
//! verb is refused.

use std::process::ExitCode;

use svolder_host::eq::{LoudnessSettings, LoudnessView};
use svolder_ipc::{Config, HostEqOp};

use super::host_stage::{self, Answer, Stage, config_for, number, on_word, reach, usage};
use crate::backend::Globals;
use crate::cli::HostLoudnessCommand;
use crate::recovery::Failure;

/// The loudness's own sentences.
const STAGE: Stage = Stage {
    name: "loudness",
    called: "the loudness",
    needs: "loudness needs svolderd",
    silent: "the daemon did not answer, so whether it plays now is unknown",
    no_daemon: "no daemon is running, so nothing follows the volume unless a TUI does",
};

/// `svolder host loudness [--json] [VERB]`.
pub(crate) async fn run(
    g: &Globals<'_>,
    json: bool,
    command: Option<HostLoudnessCommand>,
) -> Result<ExitCode, Failure> {
    let config = Config::load().map_err(|e| e.to_string());
    let saved = saved_at(&super::host_eq::state_path());
    let config = config.as_ref().map_err(String::as_str);
    let said = answer(g, config, saved, json, command).await?;
    Ok(said.print())
}

/// The loudness settings in effect at the state file `path`.
fn saved_at(path: &std::path::Path) -> Option<LoudnessSettings> {
    host_stage::saved_at(path).0.loudness
}

/// What `command` (show, with none) does and says. `saved` is the settings the state file keeps,
/// which `show` reads when no daemon serves the computer EQ.
async fn answer(
    g: &Globals<'_>,
    config: Result<&Config, &str>,
    saved: Option<LoudnessSettings>,
    json: bool,
    command: Option<HostLoudnessCommand>,
) -> Result<Answer, Failure> {
    // `show` spelled out is the same as no verb.
    let command = command.filter(|command| !matches!(command, HostLoudnessCommand::Show));
    let config = config_for(config, command.is_none())?;
    let (socket, eq) = match (reach(g, config).await, &command) {
        (Ok(serving), _) => serving,
        (Err(absent), Some(_)) => return Err(STAGE.refused(absent)),
        (Err(absent), None) => {
            let saved_on = saved.is_some_and(|saved| saved.on);
            return Ok(STAGE.saved(absent, saved_on, json, |on, why| {
                shown(&offline(saved.as_ref(), on, why), json)
            }));
        }
    };
    let before = eq.loudness.ok_or_else(|| STAGE.too_old())?;
    let Some(command) = command else {
        return Ok(shown(&before, json));
    };
    let after = STAGE
        .change(&socket, request(&command)?, |eq| eq.loudness)
        .await?;
    Ok(match json {
        true => shown(&after, true),
        false => said(&command, &after),
    })
}

/// The saved settings as a view, for a machine with no daemon: nothing is read of the volume, so
/// no readout, the switch `on` and `why` in `unavailable`.
fn offline(settings: Option<&LoudnessSettings>, on: bool, why: &str) -> LoudnessView {
    let settings = LoudnessSettings {
        on,
        ..settings.copied().unwrap_or_default()
    };
    LoudnessView::of(&settings, None, 0.0, 48_000, None, Some(why.to_string()))
}

/// The request `command` stands for.
fn request(command: &HostLoudnessCommand) -> Result<HostEqOp, Failure> {
    let (mut on, mut strength_pct, mut reference_pct, mut reference_now) = (None, None, None, None);
    match command {
        HostLoudnessCommand::Show => {
            return Err(usage(
                "show sends nothing",
                "Give a verb that changes something",
            ));
        }
        HostLoudnessCommand::On => on = Some(true),
        HostLoudnessCommand::Off => on = Some(false),
        HostLoudnessCommand::Strength { percent } => {
            strength_pct = Some(percent_of(percent, "a strength")?)
        }
        HostLoudnessCommand::Reference { value } => {
            match value.trim().eq_ignore_ascii_case("now") {
                true => reference_now = Some(true),
                false => reference_pct = Some(percent_of(value, "a reference")?),
            }
        }
    }
    Ok(HostEqOp::Loudness {
        on,
        strength_pct,
        reference_pct,
        reference_now,
        done: true,
    })
}

/// The percent in `value`. The daemon snaps and holds it to its range.
fn percent_of(value: &str, what: &str) -> Result<f64, Failure> {
    number(value, "%", what, "a percent, such as 35")
}

/// `view` for `show`: its lines, or with `--json` the view as the daemon sends it.
fn shown(view: &LoudnessView, json: bool) -> Answer {
    Answer::shown(view, json, lines)
}

/// What a verb says after the daemon took it: the value it holds now, which may differ from the
/// one asked for when the daemon snapped or held it. A note the daemon left follows.
fn said(command: &HostLoudnessCommand, after: &LoudnessView) -> Answer {
    let line = match command {
        HostLoudnessCommand::Show | HostLoudnessCommand::On | HostLoudnessCommand::Off => {
            format!("loudness {}", on_word(after.on))
        }
        HostLoudnessCommand::Strength { .. } => {
            format!("loudness strength: {:.0} %", after.strength_pct)
        }
        HostLoudnessCommand::Reference { value } => {
            match value.trim().eq_ignore_ascii_case("now") {
                true => format!(
                    "loudness reference: {:.0} % (the current volume)",
                    after.reference_pct
                ),
                false => format!("loudness reference: {:.0} %", after.reference_pct),
            }
        }
    };
    Answer::said(vec![line], after.note.as_ref())
}

/// A dB with its sign, to one decimal, with the real minus sign: `+7.3 dB`, `−7.3 dB`, `0.0 dB`.
fn signed_db(db: f64) -> String {
    match db {
        db if db > 0.0 => format!("+{db:.1} dB"),
        db if db < 0.0 => format!("{db:.1} dB").replace('-', "\u{2212}"),
        _ => "0.0 dB".to_string(),
    }
}

/// The lines `show` prints for `view`. The readout (volume, depth and the shelf gains) is the
/// view's, printed once the volume has been read.
fn lines(view: &LoudnessView) -> Vec<String> {
    let mut lines = vec![STAGE.state_line(view.on, view.unavailable.as_ref())];
    lines.push(format!("strength: {:.0} %", view.strength_pct));
    lines.push(format!("reference: {:.0} %", view.reference_pct));
    if let Some(volume) = view.volume_pct {
        lines.push(format!("volume: {volume:.1} %"));
        lines.push(format!("depth: {:.1} dB", view.depth_db));
        lines.push(format!("bass: {}", signed_db(view.lift_db)));
        lines.push(format!("mids: {}", signed_db(view.mids_db)));
        lines.push(format!("treble: {}", signed_db(view.treble_db)));
    }
    lines.extend(view.note.iter().map(|note| format!("note: {note}")));
    lines
}

#[cfg(test)]
mod tests;
