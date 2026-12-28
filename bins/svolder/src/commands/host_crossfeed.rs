// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! `svolder host crossfeed`: the crossfeed on what the computer plays, through the daemon.
//!
//! The daemon owns the crossfeed (it watches the output and resets it), so every verb is one
//! `HostEqOp::Crossfeed` request to it. The model words, preset names and ranges come from the
//! `CrossfeedView` it sends; this module holds none of its own. Without a daemon, `show` reads the
//! saved settings and every verb is refused.

use std::process::ExitCode;

use svolder_host::eq::{CrossfeedSettings, CrossfeedView};
use svolder_ipc::{Config, HostEqOp};

use super::host_stage::{self, Answer, Stage, config_for, number, on_word, reach, usage};
use crate::backend::Globals;
use crate::cli::HostCrossfeedCommand;
use crate::recovery::Failure;

/// Why the crossfeed cannot be changed without a daemon.
const NEEDS_A_DAEMON: &str = "crossfeed needs svolderd";

/// The crossfeed's own sentences.
const STAGE: Stage = Stage {
    name: "crossfeed",
    called: "the crossfeed",
    needs: NEEDS_A_DAEMON,
    silent: "the daemon did not answer, so whether it plays now is unknown",
    // A TUI without a daemon may be playing it.
    no_daemon: "no daemon is running, so whether it plays now is unknown",
};

/// `svolder host crossfeed [--json] [VERB]`.
pub(crate) async fn run(
    g: &Globals<'_>,
    json: bool,
    command: Option<HostCrossfeedCommand>,
) -> Result<ExitCode, Failure> {
    let config = Config::load().map_err(|e| e.to_string());
    let (saved, saved_on) = saved_at(&super::host_eq::state_path());
    let config = config.as_ref().map_err(String::as_str);
    let said = answer(g, config, saved, saved_on, json, command).await?;
    Ok(said.print())
}

/// The crossfeed settings in effect at the state file `path`, and its switch.
fn saved_at(path: &std::path::Path) -> (Option<CrossfeedSettings>, bool) {
    let (settings, state) = host_stage::saved_at(path);
    let on = state.is_some_and(|state| state.crossfeed_on);
    (settings.crossfeed, on)
}

/// What `command` (show, with none) does and says. `saved` is the settings the state file keeps
/// and `saved_on` its crossfeed switch, which `show` reads when no daemon serves the computer EQ.
async fn answer(
    g: &Globals<'_>,
    config: Result<&Config, &str>,
    saved: Option<CrossfeedSettings>,
    saved_on: bool,
    json: bool,
    command: Option<HostCrossfeedCommand>,
) -> Result<Answer, Failure> {
    let config = config_for(config, command.is_none())?;
    let (socket, eq) = match (reach(g, config).await, &command) {
        (Ok(serving), _) => serving,
        (Err(absent), Some(_)) => return Err(STAGE.refused(absent)),
        (Err(absent), None) => {
            return Ok(STAGE.saved(absent, saved_on, json, |on, why| {
                shown(&offline(saved.as_ref(), on, why), json)
            }));
        }
    };
    let before = eq.crossfeed.ok_or_else(|| STAGE.too_old())?;
    let Some(command) = command else {
        return Ok(shown(&before, json));
    };
    let op = request(&command, &before)?;
    let after = STAGE.change(&socket, op, |eq| eq.crossfeed).await?;
    Ok(match json {
        true => shown(&after, true),
        false => said(&command, &after),
    })
}

/// The saved settings as a view, for a machine with no daemon: the same view the daemon would
/// send for them (at 48 kHz), with the state file's switch `on` and `why`.
fn offline(settings: Option<&CrossfeedSettings>, on: bool, why: &str) -> CrossfeedView {
    let settings = settings.cloned().unwrap_or_default();
    let mut view = CrossfeedView::of(&settings, on, 48_000, None, None);
    view.unavailable = Some(why.to_string());
    view
}

/// The request `command` stands for, its words checked against the view's own lists.
fn request(command: &HostCrossfeedCommand, view: &CrossfeedView) -> Result<HostEqOp, Failure> {
    let mut op = (None, None, None, None, None, None);
    match command {
        HostCrossfeedCommand::On => op.0 = Some(true),
        HostCrossfeedCommand::Off => op.0 = Some(false),
        HostCrossfeedCommand::Model { word } => {
            let found = view
                .models
                .iter()
                .find(|model| model.word.eq_ignore_ascii_case(word.trim()));
            let Some(found) = found else {
                let words: Vec<_> = view.models.iter().map(|m| m.word.as_str()).collect();
                return Err(usage(
                    format!("no crossfeed model {word:?}"),
                    format!("The models are {}", words.join(", ")),
                ));
            };
            op.1 = Some(found.word.clone());
        }
        HostCrossfeedCommand::Preset { name } => {
            let name = name.join(" ");
            let presets = view
                .models
                .iter()
                .find(|model| model.word == view.model)
                .map_or(&[][..], |model| model.presets.as_slice());
            let Some(found) = presets
                .iter()
                .find(|preset| preset.name.eq_ignore_ascii_case(name.trim()))
            else {
                let names: Vec<_> = presets.iter().map(|p| p.name.as_str()).collect();
                return Err(usage(
                    format!("{} has no preset {name:?}", model_name(view)),
                    format!("The presets are {}", names.join(", ")),
                ));
            };
            op.2 = Some(found.name.clone());
        }
        HostCrossfeedCommand::Level { percent } => {
            op.3 = Some(number(percent, "%", "a level", "a percent, such as 37")?)
        }
        HostCrossfeedCommand::Crossover { hz } => {
            op.4 = Some(number(
                hz,
                "Hz",
                "a crossover",
                "a frequency in Hz, such as 700",
            )?)
        }
        HostCrossfeedCommand::Delay { value } => {
            // At or below the model's own lag the daemon takes it as "own": 0 always is.
            op.5 = Some(match value.trim().eq_ignore_ascii_case("own") {
                true => 0.0,
                false => number(
                    value,
                    "ms",
                    "a delay",
                    "milliseconds, such as 0.5, or `own`",
                )?,
            });
        }
    }
    Ok(HostEqOp::Crossfeed {
        on: op.0,
        model: op.1,
        preset: op.2,
        amount_pct: op.3,
        crossover_hz: op.4,
        delay_ms: op.5,
        done: true,
    })
}

/// `view` for `show`: its lines, or with `--json` the view as the daemon sends it.
fn shown(view: &CrossfeedView, json: bool) -> Answer {
    Answer::shown(view, json, lines)
}

/// What a verb says after the daemon took it: the value it holds now, which may differ from the
/// one asked for when the daemon held it to its range. A note the daemon left follows.
fn said(command: &HostCrossfeedCommand, after: &CrossfeedView) -> Answer {
    let line = match command {
        HostCrossfeedCommand::On | HostCrossfeedCommand::Off => {
            format!("crossfeed {}", on_word(after.on))
        }
        HostCrossfeedCommand::Model { .. } => format!("crossfeed model: {}", model_name(after)),
        HostCrossfeedCommand::Preset { .. } => format!("crossfeed preset: {}", preset_text(after)),
        HostCrossfeedCommand::Level { .. } => format!("crossfeed level: {}", amount_text(after)),
        HostCrossfeedCommand::Crossover { .. } => {
            format!("crossfeed crossover: {:.0} Hz", after.crossover_hz)
        }
        HostCrossfeedCommand::Delay { .. } => format!("crossfeed delay: {}", delay_text(after)),
    };
    Answer::said(vec![line], after.note.as_ref())
}

/// The model's name as the view lists it, else its word.
fn model_name(view: &CrossfeedView) -> &str {
    view.models
        .iter()
        .find(|model| model.word == view.model)
        .map_or(view.model.as_str(), |model| model.name.as_str())
}

fn preset_text(view: &CrossfeedView) -> String {
    match (&view.preset, &view.edited_from) {
        (Some(preset), _) => preset.clone(),
        (None, Some(from)) => format!("Custom (edited from {from})"),
        (None, None) => "Custom".to_string(),
    }
}

/// The level with its dB beside it, as the TUI and the web show it: `37 % · −8.6 dB`.
fn amount_text(view: &CrossfeedView) -> String {
    format!("{:.0} % \u{b7} {:.1} dB", view.amount_pct, view.amount_db).replace('-', "\u{2212}")
}

fn delay_text(view: &CrossfeedView) -> String {
    match (view.delay_settable, view.delay_own) {
        (false, _) => "the model's own (not settable)".to_string(),
        (true, true) => format!(
            "{:.2} ms (own, floor {:.2} ms)",
            view.delay_ms, view.delay_floor_ms
        ),
        (true, false) => format!(
            "{:.2} ms (floor {:.2} ms)",
            view.delay_ms, view.delay_floor_ms
        ),
    }
}

/// The lines `show` prints for `view`.
fn lines(view: &CrossfeedView) -> Vec<String> {
    let mut lines = vec![STAGE.state_line(view.on, view.unavailable.as_ref())];
    lines.push(format!("model: {}", model_name(view)));
    lines.push(format!("preset: {}", preset_text(view)));
    lines.push(format!("level: {}", amount_text(view)));
    lines.push(format!("crossover: {:.0} Hz", view.crossover_hz));
    lines.push(format!("delay: {}", delay_text(view)));
    lines.extend(view.output.iter().map(|output| format!("output: {output}")));
    lines.extend(view.note.iter().map(|note| format!("note: {note}")));
    lines
}

#[cfg(test)]
mod tests;
