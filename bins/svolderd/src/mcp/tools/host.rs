// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The computer's tools: `get_host` reads its volume, EQ, crossfeed, tube stage, virtual speakers
//! and player; `set_host_volume`, `host_mute`, `set_host_eq`, `set_host_crossfeed`,
//! `set_host_tube`, `set_host_speakers` and `set_host_loudness` and `set_host_bypass` change them.
//!
//! The volume follows the rules the device's tools follow. It never goes above 100 %. A rise of
//! more than [`MAX_RISE_DB`] over its lowest level of the last minute asks first, the level in
//! dB being `wpctl`'s cubic scale, `60 * log10(percent / 100)`. A recall of a preset that a
//! connected device plays too asks, since the correction would play twice, and is repeated with
//! the answer.

use std::sync::Arc;

use rmcp::model::{CallToolRequestParams, Tool, ToolAnnotations};
use serde_json::{Value, json};
use svolder_host::eq::EqFailure;
use svolder_host::eq::EqView;
use svolder_host::eq::SpeakersView;
use svolder_host::eq::crossfeed::{CrossfeedView, Model, ModelView};
use svolder_host::eq::live::port_value;
use svolder_host::eq::loudness::{LoudnessRanges, LoudnessView};
use svolder_host::eq::speakers::Room;
use svolder_host::eq::tube::{
    TubeOp, TubeSettings, TubeView, TubeVoicing, low_level_rise_db, sets_voicing_knobs, tube_ports,
    zout_range,
};
use svolder_ipc::host::{
    DacFacts, DacStage, HostView, PathLine, SETUP_LIMIT, computer_line, path_line, setup_check,
    sink_is_dac,
};
use svolder_ipc::host::{
    TUBE_KNOB_WORDS, TUBE_PRESET_WORDS, TUBE_VOICING_WORDS, check_tube_knob, tube_knob_words,
    tube_op, tube_preset, tube_type_label, tube_type_words, tube_voicing, tube_voicing_label,
    tube_voicing_word,
};
use svolder_ipc::{HostEqOp, Request, Response, TubeChange};
use svolder_profiles::Family;
use svolder_profiles::tone::preset;

use crate::host::{EqNow, Still, quiets_stage};

use super::{
    Args, Ask, Caller, Done, LetThrough, MAX_RISE_DB, OVERTAKEN, Stop, Tools, answer_error,
    db_text, permission,
};

/// The device the floors of the computer's volume are noted under.
const FLOOR_DEVICE: &str = "computer";

/// The key the computer's volume is noted under in the floors.
const FLOOR_KEY: &str = "host:volume";

/// The top of the computer's volume, in percent.
const MAX_PERCENT: f64 = 100.0;

fn tube_request(change: TubeChange) -> Request {
    Request::HostEq {
        op: HostEqOp::Tube { change },
    }
}

/// The computer as a change of its tube stage or its bypass is judged on it: what must still be
/// there when the change is made.
#[derive(Clone, Copy)]
pub(super) struct Stage {
    /// [`EqNow::quieted`] as the call arrived, and what the call itself added to it since.
    quieted: u64,
    on: bool,
    settings: TubeSettings,
    /// The number is the one a roll landed on, which only the controller knows.
    rolled: bool,
    bypassed: bool,
    /// The bypass holds the stage.
    held: bool,
}

impl Stage {
    /// The stage of `now`, for a call that found `arrived` as it came in.
    pub(super) fn of(now: &EqNow, arrived: &EqNow) -> Stage {
        let bypass = now.view.bypass.as_ref();
        Stage {
            quieted: arrived.quieted,
            on: now.view.tube.on,
            settings: now.view.tube.settings,
            rolled: false,
            bypassed: bypass.is_some_and(|bypass| bypass.on),
            held: bypass.is_some_and(|bypass| bypass.on && bypass.held.tube),
        }
    }

    /// Whether `now` is what was judged, with nobody having asked for less since the call arrived.
    fn is(&self, now: &EqNow) -> bool {
        let found = Stage::of(now, now);
        let mut settings = self.settings;
        if self.rolled {
            let number = TubeChange::Number {
                n: found.settings.knobs().number,
            };
            if let Ok(TubeOp::Set(same)) = tube_op(number, &settings) {
                settings = same;
            }
        }
        self.quieted == found.quieted
            && self.on == found.on
            && settings == found.settings
            && self.bypassed == found.bypassed
            && self.held == found.held
    }

    /// The stage once `change` was made on it, a wish for less counted as the controller counts it.
    fn after(&mut self, change: TubeChange) -> Result<(), String> {
        self.quieted += u64::from(quiets_stage(&change, self.settings.knobs().amount_db));
        self.rolled = match change {
            TubeChange::Roll => true,
            TubeChange::Number { .. } => false,
            _ => self.rolled,
        };
        let mut left = Played {
            settings: self.settings,
            on: self.on,
        };
        left.apply(tube_op(change, &self.settings).map_err(refusal)?)?;
        (self.settings, self.on) = (left.settings, left.on);
        Ok(())
    }

    /// [`Stage::is`] as a request carries it ([`Fleet::request_if`](crate::fleet::Fleet::request_if)).
    pub(super) fn still(self) -> Still {
        Arc::new(move |now| self.is(now))
    }
}

/// Whether all `changes` do on the stage of `now` is turn the amount down, to a value it takes.
fn lowers_amount_only(changes: &[TubeChange], now: &EqNow) -> bool {
    let playing = now.view.tube.settings.knobs().amount_db;
    let [TubeChange::Knobs { values }] = changes else {
        return false;
    };
    values.len() == 1
        && values
            .get("amount")
            .is_some_and(|amount| *amount as f32 <= playing)
        && played(Some(&now.view), changes, None).is_ok()
}

/// `changes` played on the stage of `eq` as it stands, with the controller's own rules: the
/// stage as it plays now, as the call leaves it, and whether the bypass holds it. The voicing
/// the call ends on is so known before anything is sent, and a refusal leaves the stage as it was.
fn played(
    eq: Option<&EqView>,
    changes: &[TubeChange],
    voicing: Option<TubeVoicing>,
) -> Result<(TubeView, Played, bool), Stop> {
    let mut before = eq.map_or_else(TubeView::default, |eq| eq.tube.clone());
    // A tube the bypass holds comes back with the settings this call leaves: it is judged as
    // one that plays, unless the call turns it on itself (which plays it from silence).
    let mut held = false;
    if eq
        .and_then(|eq| eq.bypass.as_ref())
        .is_some_and(|bypass| bypass.on && bypass.held.tube)
        && !changes
            .iter()
            .any(|change| matches!(change, TubeChange::On))
    {
        before.on = true;
        held = true;
    }
    let mut after = Played {
        settings: before.settings,
        on: before.on,
    };
    for change in changes {
        let op = tube_op(change.clone(), &after.settings).map_err(refusal)?;
        after.apply(op)?;
        if let (TubeChange::Preset { word }, Some(wanted)) = (change, voicing)
            && after.settings.voicing != wanted
        {
            return Err(format!(
                "the voicing {} and the preset {word}, which plays the {} voicing, disagree: \
                 give the voicing or a voicing preset, not both",
                tube_voicing_word(wanted),
                tube_voicing_word(after.settings.voicing)
            )
            .into());
        }
    }
    Ok((before, after, held))
}

/// The level in dB `percent` is on `wpctl`'s cubic scale; 0 % reads as 1 %.
fn level_db(percent: f64) -> f64 {
    60.0 * (percent.max(1.0) / 100.0).log10()
}

impl Tools {
    /// The host's view, read fresh.
    pub(super) async fn host_view(&self) -> Result<HostView, Stop> {
        match self.fleet.request(Request::Host).await {
            Response::Host(view) => Ok(view),
            other => Err(answer_error(other).into()),
        }
    }

    /// Send a request for the computer and turn an error answer into the tool's error.
    async fn host_send(&self, request: Request) -> Result<(), Stop> {
        taken(self.fleet.request(request).await)
    }

    /// [`Tools::host_send`] for a request that was judged: it is sent on only if `still` holds when
    /// its turn comes; when it does not, nothing is changed and the EQ is given as it was found.
    async fn host_send_if(
        &self,
        request: Request,
        still: Still,
    ) -> Result<Result<(), Box<EqNow>>, Stop> {
        match self.fleet.request_if(request, still).await {
            Ok(answer) => taken(answer).map(Ok),
            Err(found) => Ok(Err(found)),
        }
    }

    /// [`Tools::host_send`] while the computer is as `judged` on; with no computer it is sent, and
    /// refused in the daemon's words.
    async fn host_send_judged(&self, request: Request, judged: Option<Stage>) -> Result<(), Stop> {
        let Some(judged) = judged else {
            return self.host_send(request).await;
        };
        match self.host_send_if(request, judged.still()).await? {
            Ok(()) => Ok(()),
            Err(_) => Err(OVERTAKEN.to_string().into()),
        }
    }

    pub(super) async fn get_host(&self, request: &CallToolRequestParams) -> Done {
        Args::new(request, &[])?;
        let view = self.host_view().await?;
        Ok(host_json(&view, &self.dacs().await))
    }

    /// What each configured DAC reports of its end of the path: every device whose profile is a
    /// DAC and that the fleet follows, in the daemon's order.
    async fn dacs(&self) -> Vec<DacFacts> {
        let Response::Devices { devices } = self.fleet.request(Request::Devices).await else {
            return Vec::new();
        };
        devices
            .iter()
            .filter_map(|device| {
                let profile = self.fleet.profile(device)?;
                if profile.family != Family::Dac {
                    return None;
                }
                let watched = self.fleet.watch(device)?;
                let feed = watched.feed.borrow();
                let mut facts = DacFacts::read(&profile, |id| {
                    let value = &feed.readings.iter().find(|m| m.id == id)?.value;
                    value.as_i64().or_else(|| match value {
                        svolder_proto::Value::Bool(on) => Some(i64::from(*on)),
                        _ => None,
                    })
                });
                // The readings held while the link is down are from before the drop: the
                // device's own stage is not claimed from them.
                if !feed.connected {
                    facts.stage = DacStage::default();
                }
                Some(facts)
            })
            .collect()
    }

    pub(super) async fn set_host_volume(
        &self,
        request: &CallToolRequestParams,
        caller: Caller,
    ) -> Done {
        let args = Args::new(request, &["percent", "confirm"])?;
        let percent = args
            .number("percent")?
            .ok_or_else(|| "the argument \"percent\" is required: 0 to 100".to_string())?;
        let confirmed = args.flag("confirm")?.unwrap_or(false);
        if !(0.0..=MAX_PERCENT).contains(&percent) || percent.fract() != 0.0 {
            return Err(if percent > MAX_PERCENT {
                "the computer's volume goes up to 100 %; choose a whole number from 0 to 100"
            } else {
                "percent must be a whole number from 0 to 100"
            }
            .to_string()
            .into());
        }
        let target = level_db(percent);
        let view = self.host_view().await?;
        if let Some(volume) = &view.volume {
            self.floors
                .record(FLOOR_DEVICE, FLOOR_KEY, level_db(f64::from(volume.pct)));
        }
        // A volume not reported yet counts as the lowest there is, so a rise from it is the
        // largest.
        let floor = match view.volume {
            Some(_) => self.floors.floor(FLOOR_DEVICE, FLOOR_KEY),
            None => Some(level_db(1.0)),
        };
        if let Some(floor) = floor.filter(|floor| target - floor > MAX_RISE_DB + 1e-9) {
            let ask = Ask {
                message: format!(
                    "raising the computer's volume to {percent:.0} % ({}) is more than \
                     {MAX_RISE_DB} dB above its lowest level in the last minute ({})",
                    db_text(target),
                    db_text(floor)
                ),
                title: "Raise the computer's volume".to_string(),
                state: format!("host_volume|{percent:.0}"),
            };
            permission(&ask, request, caller, confirmed)?;
            self.floors.reset(FLOOR_DEVICE, FLOOR_KEY, target);
        }
        self.host_send(Request::HostVolume { pct: percent as u8 })
            .await?;
        self.floors.record(FLOOR_DEVICE, FLOOR_KEY, target);
        let view = self.host_view().await?;
        Ok(json!({ "volume": volume_json(&view) }))
    }

    pub(super) async fn host_mute(&self, request: &CallToolRequestParams, caller: Caller) -> Done {
        let args = Args::new(request, &["muted", "confirm"])?;
        let muted = args.flag("muted")?.ok_or_else(|| {
            "the argument \"muted\" is required: true to mute, false to unmute".to_string()
        })?;
        let confirmed = args.flag("confirm")?.unwrap_or(false);
        if !muted {
            // An unmute always asks, as the device's does.
            let at = match self.host_view().await?.volume {
                Some(volume) => format!("a volume of {} %", volume.pct),
                None => "a volume it has not reported yet".to_string(),
            };
            let by = LetThrough::Unmute;
            let ask = Ask {
                message: format!("{} the computer lets sound through at {at}", by.gerund()),
                title: by.title().to_string(),
                state: format!("{}|{FLOOR_DEVICE}", by.tag()),
            };
            permission(&ask, request, caller, confirmed)?;
        }
        self.host_send(Request::HostMute { muted }).await?;
        let view = self.host_view().await?;
        Ok(json!({ "volume": volume_json(&view) }))
    }

    pub(super) async fn set_host_eq(
        &self,
        request: &CallToolRequestParams,
        caller: Caller,
    ) -> Done {
        let args = Args::new(request, &["preset", "off", "device", "confirm"])?;
        let preset = args.text("preset")?;
        let off = args.flag("off")?.unwrap_or(false);
        let confirmed = args.flag("confirm")?.unwrap_or(false);
        match (preset, off) {
            (None, false) | (Some(_), true) => {
                return Err(
                    "give exactly one of \"preset\" (a name from list_presets) or \"off\": true"
                        .to_string()
                        .into(),
                );
            }
            (None, true) => {
                self.host_send(Request::HostEq {
                    op: HostEqOp::Mode { on: false },
                })
                .await?;
            }
            (Some(name), false) => {
                let device = self.preset_device(name, args.text("device")?)?;
                let recall = |confirm| Request::HostEq {
                    op: HostEqOp::Preset {
                        name: name.to_string(),
                        device: device.clone(),
                        confirm,
                    },
                };
                match self.fleet.request(recall(false)).await {
                    Response::Ask { message, .. } => {
                        let ask = Ask {
                            message,
                            title: "Play the preset on both".to_string(),
                            state: format!("host_eq|{name}"),
                        };
                        permission(&ask, request, caller, confirmed)?;
                        self.host_send(recall(true)).await?;
                    }
                    Response::Error { message, .. } => return Err(message.into()),
                    Response::Ack => {}
                    other => return Err(answer_error(other).into()),
                }
            }
        }
        let view = self.host_view().await?;
        Ok(match view.eq.as_ref() {
            Some(eq) => json!({ "eq": eq_json(eq) }),
            None => json!({ "eq": null }),
        })
    }

    /// Change the loudness: one [`HostEqOp::Loudness`]. The controller snaps the values to their
    /// steps, holds them to their ranges and words every refusal; `reference: "now"` asks it to
    /// take the computer's volume as the reference.
    pub(super) async fn set_host_loudness(&self, request: &CallToolRequestParams) -> Done {
        let args = Args::new(request, LOUDNESS_ARGS)?;
        let on = args.flag("on")?;
        let strength_pct = args.number("strength_pct")?;
        let reference_pct = args.number("reference_pct")?;
        let reference_now = match args.text("reference")? {
            None => None,
            Some(NOW) => Some(true),
            Some(word) => {
                return Err(format!(
                    "reference must be {NOW:?} (got {word:?}); give a number as reference_pct"
                )
                .into());
            }
        };
        if reference_now.is_some() && reference_pct.is_some() {
            return Err("give reference_pct or reference \"now\", not both"
                .to_string()
                .into());
        }
        if on.is_none()
            && strength_pct.is_none()
            && reference_pct.is_none()
            && reference_now.is_none()
        {
            return Err(format!("give at least one of {}", LOUDNESS_ARGS.join(", ")).into());
        }
        self.host_send(Request::HostEq {
            op: HostEqOp::Loudness {
                on,
                strength_pct,
                reference_pct,
                reference_now,
                done: true,
            },
        })
        .await?;
        let view = self.host_view().await?;
        Ok(json!({ "loudness": loudness_of(&view) }))
    }

    /// Turn the bypass on or off: one [`HostEqOp::Bypass`]. Turning it on never asks: the preamp
    /// falls first, so it cannot make the output suddenly louder. Turning it off asks only when
    /// it brings back a tube stage whose quiet passages rise more than the step (what plays
    /// during a bypass counts as nothing); the other stages' return climbs. The controller words
    /// every refusal.
    pub(super) async fn set_host_bypass(
        &self,
        request: &CallToolRequestParams,
        caller: Caller,
    ) -> Done {
        let args = Args::new(request, &["on", "confirm"])?;
        let confirmed = args.flag("confirm")?.unwrap_or(false);
        let Some(on) = args.flag("on")? else {
            return Err(
                "give \"on\": true to bypass the computer's stages, false to bring them back"
                    .to_string()
                    .into(),
            );
        };
        let bypass = Request::HostEq {
            op: HostEqOp::Bypass { on },
        };
        // Bypassing is never made to wait; bringing the stages back is judged.
        if on {
            self.host_send(bypass).await?;
        } else {
            let arrived = self.fleet.computer_eq().await;
            let _turn = self.turn().await;
            let now = self.fleet.computer_eq().await;
            let judged = arrived
                .zip(now.as_ref())
                .map(|(arrived, now)| Stage::of(now, &arrived));
            if let (Some(stage), Some(now)) = (judged, &now)
                && stage.held
            {
                let before = TubeView {
                    on: false,
                    ..now.view.tube.clone()
                };
                let back = Played {
                    settings: stage.settings,
                    on: true,
                };
                if let Some(ask) = rise_question(&before, &back, Cause::Bypass, measure_rise).await
                {
                    permission(&ask, request, caller, confirmed)?;
                }
            }
            self.host_send_judged(bypass, judged).await?;
        }
        let view = self.host_view().await?;
        Ok(json!({ "bypass": bypass_of(&view), "levels": levels_of(&view) }))
    }

    /// Change the crossfeed. Turning it on never asks: the preamp rule lowers the level first, so
    /// it cannot make the output louder.
    pub(super) async fn set_host_crossfeed(&self, request: &CallToolRequestParams) -> Done {
        let args = Args::new(request, CROSSFEED_ARGS)?;
        let model = args.text("model")?;
        if let Some(word) = model.filter(|word| Model::from_word(word).is_none()) {
            let words: Vec<&str> = Model::ALL.iter().map(|m| m.word()).collect();
            return Err(format!(
                "no crossfeed model {word:?}; the models are {}",
                words.join(", ")
            )
            .into());
        }
        let delay_ms = match args.value("delay_ms") {
            Some(Value::String(word)) if word == OWN => Some(0.0),
            Some(Value::String(_)) => {
                return Err(format!("delay_ms must be a number of ms or {OWN:?}").into());
            }
            _ => args.number("delay_ms")?,
        };
        let on = args.flag("on")?;
        let preset = args.text("preset")?.map(str::to_string);
        let amount_pct = args.number("level_pct")?;
        let crossover_hz = args.number("crossover_hz")?;
        if on.is_none()
            && model.is_none()
            && preset.is_none()
            && amount_pct.is_none()
            && crossover_hz.is_none()
            && delay_ms.is_none()
        {
            return Err(format!("give at least one of {}", CROSSFEED_ARGS.join(", ")).into());
        }
        self.host_send(Request::HostEq {
            op: HostEqOp::Crossfeed {
                on,
                model: model.map(str::to_string),
                preset,
                amount_pct,
                crossover_hz,
                delay_ms,
                done: true,
            },
        })
        .await?;
        let view = self.host_view().await?;
        Ok(json!({ "crossfeed": crossfeed_of(&view), "speakers": speakers_of(&view) }))
    }

    /// Change the tube stage. Every change is one per-field op of the wire, sent in a fixed order
    /// (off, voicing, reset, preset, knobs, tube, number or roll, drive, on). Before the first
    /// send the whole call is played on the stage's settings as they stand, in that order and with
    /// the controller's own rules, so every word and range is judged against the voicing the call
    /// ends on and a refusal leaves the stage as it was. An off alone needs none of that and is sent
    /// at once, and an amount that only goes down is neither measured nor made to wait.
    ///
    /// A change that leaves the stage on with a low-level rise over [`ASK_RISE_DB`] that is more
    /// than [`ASK_RISE_MARGIN_DB`] above the rise of what plays asks first (the rise is measured on
    /// the real stage, one measurement at a time and off the async loop; see
    /// [`low_level_rise_db`]; a rise that cannot be measured asks too). Each change is then made
    /// only while the stage and the bypass are what was judged, with nobody having asked for less
    /// since the call arrived ([`Stage`]). If a change is refused after others went out, the answer
    /// says which were applied and which was refused.
    pub(super) async fn set_host_tube(
        &self,
        request: &CallToolRequestParams,
        caller: Caller,
    ) -> Done {
        let args = Args::new(request, &tube_args())?;
        let on = args.flag("on")?;
        let voicing_word = args.text("voicing")?;
        let preset_word = args.text("preset")?;
        let roll = args.flag("roll")? == Some(true);
        let reset = args.flag("reset")? == Some(true);
        let follows = args.flag("drive_follows_volume")?;
        let confirmed = args.flag("confirm")?.unwrap_or(false);
        let tube = match args.value("tube") {
            None => None,
            Some(Value::String(word)) => Some(word.clone()),
            Some(Value::Number(n)) if n.is_u64() => Some(n.to_string()),
            Some(_) => {
                return Err(format!(
                    "tube must be a type's name or an index {}",
                    tube_index_words()
                )
                .into());
            }
        };
        let number = args.number("number")?;
        let mut values = std::collections::BTreeMap::new();
        for name in tube_number_args() {
            if let Some(value) = args.number(name)? {
                values.insert((*name).to_string(), value);
            }
        }
        if on.is_none()
            && voicing_word.is_none()
            && preset_word.is_none()
            && !roll
            && !reset
            && follows.is_none()
            && tube.is_none()
            && number.is_none()
            && values.is_empty()
        {
            let mut all = tube_args();
            all.retain(|name| *name != "confirm");
            return Err(format!("give at least one of {}", all.join(", ")).into());
        }
        if roll && number.is_some() {
            return Err("give roll or number, not both".to_string().into());
        }
        let voicing = voicing_word
            .map(tube_voicing)
            .transpose()
            .map_err(refusal)?;
        let preset = preset_word.map(tube_preset).transpose().map_err(refusal)?;
        if reset && preset.is_some_and(sets_voicing_knobs) {
            return Err(
                "a preset already sets the knobs: give reset or a voicing preset, not both"
                    .to_string()
                    .into(),
            );
        }

        // The number is a whole number in the port's range; it is checked here, before it is
        // narrowed to the wire's integer.
        if let Some(n) = number {
            check_tube_knob(TubeVoicing::Otl, "number", n).map_err(refusal)?;
        }
        let mut changes = Vec::new();
        if let Some(voicing) = voicing {
            changes.push(TubeChange::Voicing {
                word: tube_voicing_word(voicing).to_string(),
            });
        }
        if reset {
            changes.push(TubeChange::Reset);
        }
        if let Some(word) = preset_word {
            changes.push(TubeChange::Preset {
                word: word.to_string(),
            });
        }
        if !values.is_empty() {
            changes.push(TubeChange::Knobs { values });
        }
        if let Some(word) = tube {
            changes.push(TubeChange::TubeType { word });
        }
        if let Some(n) = number {
            changes.push(TubeChange::Number { n: n as u32 });
        }
        if roll {
            changes.push(TubeChange::Roll);
        }
        if let Some(on) = follows {
            changes.push(TubeChange::DriveFollowsVolume { on });
        }
        match on {
            Some(true) => changes.push(TubeChange::On),
            Some(false) => changes.push(TubeChange::Off),
            None => {}
        }

        let mut applied: Vec<String> = Vec::new();
        // An off goes out before anything else: alone with nothing read, beside other changes if
        // the whole call is one the stage takes when the off has its turn.
        if matches!(changes.last(), Some(TubeChange::Off)) {
            changes.pop();
            let off = tube_request(TubeChange::Off);
            if changes.is_empty() {
                self.host_send(off).await?;
            } else {
                let rest = changes.clone();
                let takes: Still =
                    Arc::new(move |now| played(Some(&now.view), &rest, voicing).is_ok());
                if let Err(found) = self.host_send_if(off, takes).await? {
                    played(Some(&found.view), &changes, voicing)?;
                    return Err(OVERTAKEN.to_string().into());
                }
            }
            applied.push(change_words(&TubeChange::Off));
        }
        // An amount that is lower when its turn comes needs no judgement and waits for no call.
        let mut arrived = None;
        if let [lower @ TubeChange::Knobs { values }] = &changes[..]
            && values.len() == 1
            && values.contains_key("amount")
        {
            let request = tube_request(lower.clone());
            let only = changes.clone();
            let lowers: Still = Arc::new(move |now| lowers_amount_only(&only, now));
            match self.host_send_if(request, lowers).await? {
                Ok(()) => applied.extend(changes.drain(..).map(|change| change_words(&change))),
                Err(found) => arrived = Some(*found),
            }
        }
        if !changes.is_empty() {
            let arrived = match arrived {
                Some(found) => Some(found),
                None => self.fleet.computer_eq().await,
            };
            let _turn = self.turn().await;
            let now = self.fleet.computer_eq().await;
            let (before, after, held) =
                played(now.as_ref().map(|now| &now.view), &changes, voicing)?;
            if let Some(ask) = lifts_quiet_passages(&before, &after, held).await {
                permission(&ask, request, caller, confirmed)?;
            }
            let mut stage = arrived
                .zip(now)
                .map(|(arrived, now)| Stage::of(&now, &arrived));
            for change in changes {
                let named = change_words(&change);
                let sent = self
                    .host_send_judged(tube_request(change.clone()), stage)
                    .await;
                if let Err(Stop::Say(why)) = sent {
                    return Err(self.stopped_at(&applied, &named, why).await);
                }
                if let Some(stage) = &mut stage {
                    stage.after(change)?;
                }
                applied.push(named);
            }
        }
        let view = match self.host_view().await {
            Err(Stop::Say(why)) => {
                return Err(format!(
                    "applied: {}; the computer could not be read after that: {why}",
                    applied.join(", ")
                )
                .into());
            }
            read => read?,
        };
        Ok(json!({ "tube": tube_of(&view), "levels": levels_of(&view) }))
    }

    /// The error of a `set_host_tube` call whose change `named` was not made for `why`, after the
    /// ones in `applied` were.
    async fn stopped_at(&self, applied: &[String], named: &str, why: String) -> Stop {
        if applied.is_empty() {
            return why.into();
        }
        let now = self.host_view().await.ok();
        let state = now
            .as_ref()
            .and_then(|view| view.eq.as_ref())
            .map_or_else(String::new, |eq| {
                format!(" The tube stage is now {}.", tube_state_words(&eq.tube))
            });
        format!(
            "applied: {}; refused: {named}: {}.{state}",
            applied.join(", "),
            why.trim_end_matches('.')
        )
        .into()
    }

    /// Change the virtual speakers: choose a fetched set, turn them on or off, or both. A set is
    /// named by its id from `get_host`; nothing is fetched here. Turning them on turns crossfeed
    /// off in the same update, and the daemon refuses what cannot be (no set chosen, a set not
    /// fetched, the EQ unavailable) in words the model reads.
    pub(super) async fn set_host_speakers(&self, request: &CallToolRequestParams) -> Done {
        let args = Args::new(request, SPEAKERS_ARGS)?;
        let on = args.flag("on")?;
        let set = args.text("set")?.map(str::to_string);
        if set.as_deref().is_some_and(str::is_empty) {
            return Err("\"set\" is the id of a fetched set from get_host"
                .to_string()
                .into());
        }
        if on.is_none() && set.is_none() {
            return Err(format!("give at least one of {}", SPEAKERS_ARGS.join(", ")).into());
        }
        if let Some(id) = &set {
            let view = self.host_view().await?;
            if let Some(why) = view.eq.as_ref().and_then(|eq| eq.unavailable.as_ref()) {
                return Err(why.clone().into());
            }
            let fetched: Vec<&str> = view
                .eq
                .as_ref()
                .and_then(|eq| eq.speakers.as_ref())
                .map(|sp| sp.sets.iter().map(|set| set.id.as_str()).collect())
                .ok_or_else(|| "virtual speakers are not available on this computer".to_string())?;
            if !fetched.contains(&id.as_str()) {
                return Err(format!(
                    "no fetched set {id:?}; the fetched sets are: {}. Sets are fetched with \
                     `svolder host speakers`, the TUI or the web UI, not through MCP",
                    if fetched.is_empty() {
                        "none".to_string()
                    } else {
                        fetched.join(", ")
                    }
                )
                .into());
            }
        }
        self.host_send(Request::HostEq {
            op: HostEqOp::Speakers {
                on,
                set,
                done: true,
            },
        })
        .await?;
        let view = self.host_view().await?;
        Ok(json!({ "crossfeed": crossfeed_of(&view), "speakers": speakers_of(&view) }))
    }

    /// The device a preset recall is shaped to: the named one, else for a built-in the only or
    /// default one, which must have a tone control; a saved preset needs none.
    fn preset_device(&self, name: &str, named: Option<&str>) -> Result<Option<String>, Stop> {
        if !preset::is_builtin(name) {
            return Ok(named.map(str::to_string));
        }
        let shaped = self.device(named).ok().filter(|(_, p)| p.eq.is_some());
        match shaped {
            Some((info, _)) => Ok(Some(info.name)),
            None => Err(format!(
                "{name} is a built-in preset, shaped to a device's tone control, and {}; \
                 name a device that has one in \"device\", or recall a saved preset",
                match named {
                    Some(device) => format!("{device} has none or is not configured"),
                    None =>
                        "no device with a tone control is the only or the default one".to_string(),
                }
            )
            .into()),
        }
    }
}

fn volume_json(view: &HostView) -> Value {
    view.volume.as_ref().map_or(
        Value::Null,
        |volume| json!({ "percent": volume.pct, "muted": volume.muted, "sink": volume.sink }),
    )
}

fn eq_json(eq: &svolder_host::eq::EqView) -> Value {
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
fn bypass_of(view: &HostView) -> Value {
    view.eq
        .as_ref()
        .filter(|eq| eq.unavailable.is_none())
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
fn levels_of(view: &HostView) -> Value {
    view.eq
        .as_ref()
        .filter(|eq| eq.unavailable.is_none())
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

/// The definition of `set_host_bypass`.
pub(super) fn bypass_definition() -> Tool {
    let schema = json!({
        "type": "object",
        "properties": {
            "on": {
                "type": "boolean",
                "description": "true to turn off every stage that plays (EQ, loudness, crossfeed, speakers, tube) and hold them, false to bring back exactly those"
            },
            "confirm": { "type": "boolean", "description": "Only after the user agreed to the question the call raised (bringing back a loud tube stage), and only for a client that cannot ask the user itself; ignored when it can" }
        },
        "required": ["on"],
        "additionalProperties": false
    });
    let Value::Object(schema) = schema else {
        unreachable!("an object literal");
    };
    let mut tool = Tool::new(
        "set_host_bypass",
        "Bypass the computer's stages: on turns off every stage that plays and remembers which, off brings back exactly those as they are now. Turning on never asks, because the level falls first; turning off asks the user first only when it brings back a tube stage that makes quiet passages more than 6 dB louder against loud ones (the other stages' return climbs). Answers with {bypass, levels} as they are after the change; get_host carries both.",
        Arc::new(schema),
    );
    tool.annotations = Some(ToolAnnotations::new().read_only(false));
    tool
}

/// The arguments of `set_host_loudness`.
const LOUDNESS_ARGS: &[&str] = &["on", "strength_pct", "reference_pct", "reference"];

/// The word of `reference` for the computer's volume now.
const NOW: &str = "now";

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
fn loudness_of(view: &HostView) -> Value {
    view.eq
        .as_ref()
        .filter(|eq| eq.unavailable.is_none())
        .and_then(|eq| eq.loudness.as_ref())
        .map_or(Value::Null, loudness_json)
}

/// The definition of `set_host_loudness`; the ranges and steps are the view's own.
pub(super) fn loudness_definition() -> Tool {
    let ranges = LoudnessRanges::default();
    let (strength, reference) = (ranges.strength_pct, ranges.reference_pct);
    let properties = json!({
        "on": { "type": "boolean", "description": "true to turn the loudness on, false to turn it off" },
        "strength_pct": {
            "type": "number", "minimum": strength.min, "maximum": strength.max,
            "description": format!("How much of the correction is given back, in percent, held to {} to {} and snapped in steps of {}", strength.min, strength.max, strength.step)
        },
        "reference_pct": {
            "type": "number", "minimum": reference.min, "maximum": reference.max,
            "description": format!("The volume at and above which the stage is flat, in percent of the volume scale, held to {} to {} and snapped in steps of {}", reference.min, reference.max, reference.step)
        },
        "reference": {
            "type": "string", "enum": [NOW],
            "description": "\"now\" takes the computer's volume now as the reference; not with reference_pct"
        }
    });
    let schema = json!({
        "type": "object",
        "properties": properties,
        "required": [],
        "additionalProperties": false
    });
    let Value::Object(schema) = schema else {
        unreachable!("an object literal");
    };
    let mut tool = Tool::new(
        "set_host_loudness",
        "Change the computer's loudness, which lifts the bass and the treble against the mids as the volume falls below its reference: give at least one of on, strength_pct, reference_pct and reference, and the call answers with {loudness} as it is after the change. It only ever cuts, never raises the level.",
        Arc::new(schema),
    );
    tool.annotations = Some(ToolAnnotations::new().read_only(false));
    tool
}

/// The arguments of `set_host_crossfeed`.
const CROSSFEED_ARGS: &[&str] = &[
    "on",
    "model",
    "preset",
    "level_pct",
    "crossover_hz",
    "delay_ms",
];

/// The word of `delay_ms` for the model's own lag. A null cannot say it: every argument of
/// these tools reads a null as not given.
const OWN: &str = "own";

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

/// The arguments of `set_host_speakers`.
const SPEAKERS_ARGS: &[&str] = &["on", "set"];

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
fn speakers_of(view: &HostView) -> Value {
    view.eq
        .as_ref()
        .filter(|eq| eq.unavailable.is_none())
        .and_then(|eq| eq.speakers.as_ref())
        .map_or(Value::Null, speakers_json)
}

/// The two choices as the descriptions quote them, from the table's own words.
pub(super) fn room_words() -> String {
    [Room::With, Room::No]
        .map(|room| format!("\"{} \u{b7} {}\"", room.name(), room.term()))
        .join(" or ")
}

/// The description of `get_host`.
pub(super) fn get_host_description() -> String {
    format!(
        "Read the computer's volume (percent, muted, the sink), its EQ (on or off, the preset it came from or custom, the preamp in dB and each point's type, frequency, gain and Q), its crossfeed (on or off, model, preset or custom, amount in percent, feed level, crossover, delay and its floor, the output, a note when it turned itself off), its loudness (on or off, strength and reference in percent with their ranges, the volume, the depth, `lift_db` (the bass over the mids), `mids_db` (the mids' cut) and `treble_db` (the top over the mids) in dB, whether it follows the volume now, a note), its virtual speakers (on or off, the chosen set and its room as {}, its label and licence, the set's level change, a note when they turned themselves off, and the fetched sets a call can choose from; the set fields are null while no set is chosen) and the player (`status`: playing, paused or stopped; what it plays is not given), `bypass` (`on`, and `held`: which of eq, loudness, crossfeed, speakers and tube it brings back) and `levels` (`eq_db`, `space_db`, `total_db`, `climb_to_db`, `passthrough`, `untouched` and the `words` for what the chain plays at; both null with no chain or from an older daemon), the path of the sound (`path`: the verdict, its words (a list, one per change or thing not read), the sentence behind them when there is one, and `dac`, the name of the DAC it was judged with; the verdict is `untouched`, `changed`, `not_this_dac` (the sound goes to another sink), `other_input` (the DAC listens to an input the computer does not feed) or `unknown`; `end_to_end` has the same keys and adds the DAC's own volume, tone control and the rest to the verdict; when the computer's sink is one of the configured DACs the path is judged to that DAC and `dac` names it, else the computer's side alone is judged and `dac` is null) and the PipeWire config (`config`: the `sink` it judged, its `outcome` (`untouched`, `changes`, `unread`, `not_read` or `other_version`), summary, the `limit` of what it can judge and seven lines, each with a `key`, an `outcome` of `pass`, `fail` or `unknown`, and the `words` of what was found); each is null while it is not available, `path` and `config` while no route is read, and `unavailable` says why. `tube` is the tube stage (`on`, `loaded` (whether the chain holds it), the `voicing` word and its `voicing_label`, the `tube` type and its `tube_index` and `number`, the voicing's knobs and the headphone load and imperfections under the names `set_host_tube` takes: {knobs}; `drive_follows_volume`, `bloom_db`, `reserve_db` (the dB the chain plays lower now: 4.5 while the chain holds the tube node (`loaded`), on or off; 0 while it does not: before the first switch-on, after the chain is removed (the computer EQ, or a tube that played alone, turned off with no other stage on and nothing playing) and after a failed load), `latency_samples` and a `note`); `levels.tube_db` is the headroom it holds.",
        room_words(),
        knobs = tube_knob_clause()
    )
}

/// The knobs `get_host` reads and `set_host_tube` takes, each with what it is and its unit, from
/// the shared words table.
fn tube_knob_clause() -> String {
    TUBE_KNOB_WORDS
        .iter()
        .map(|words| format!("`{}` ({} {})", words.name, words.what, words.unit_phrase))
        .collect::<Vec<_>>()
        .join(", ")
}

/// The definition of `set_host_speakers`.
pub(super) fn speakers_definition() -> Tool {
    let schema = json!({
        "type": "object",
        "properties": {
            "on": { "type": "boolean", "description": "true to play the virtual speakers, false to stop them; turning them on turns crossfeed off, and needs a chosen set" },
            "set": { "type": "string", "description": format!("The id of a fetched set, from `speakers.sets` in get_host: {} (the first adds a room's own sound, the second is the free-field head only). Nothing is fetched by this call", room_words()) }
        },
        "required": [],
        "additionalProperties": false
    });
    let Value::Object(schema) = schema else {
        unreachable!("an object literal");
    };
    let mut tool = Tool::new(
        "set_host_speakers",
        format!(
            "Change the computer's virtual speakers, which play stereo as if from two speakers in front of the listener, through a measured set ({}): give at least one of on and set. Turning them on turns crossfeed off. The call answers with {{crossfeed, speakers}} as they are after the change, so a crossfeed that went off shows its note. Only a set already fetched can be chosen.",
            room_words()
        ),
        Arc::new(schema),
    );
    tool.annotations = Some(ToolAnnotations::new().read_only(false));
    tool
}

/// The crossfeed of `view`, null when the EQ is unavailable or the daemon has none.
fn crossfeed_of(view: &HostView) -> Value {
    view.eq
        .as_ref()
        .filter(|eq| eq.unavailable.is_none())
        .and_then(|eq| eq.crossfeed.as_ref())
        .map_or(Value::Null, crossfeed_json)
}

/// The definition of `set_host_crossfeed`; the words and ranges come from the models' table.
pub(super) fn crossfeed_definition() -> Tool {
    let views: Vec<ModelView> = Model::ALL.into_iter().map(ModelView::of).collect();
    let least = |f: fn(&ModelView) -> f64| views.iter().map(f).fold(f64::INFINITY, f64::min);
    let most = |f: fn(&ModelView) -> f64| views.iter().map(f).fold(0.0, f64::max);
    let per_model = |f: &dyn Fn(&ModelView) -> String| {
        views
            .iter()
            .map(|view| format!("{}: {}", view.word, f(view)))
            .collect::<Vec<_>>()
            .join("; ")
    };
    let presets = per_model(&|view| {
        view.presets
            .iter()
            .map(|preset| preset.name.clone())
            .collect::<Vec<_>>()
            .join(", ")
    });
    let levels = per_model(&|view| {
        format!(
            "{} to {} in steps of {}",
            view.amount_pct.min, view.amount_pct.max, view.amount_pct.step
        )
    });
    let crossovers = per_model(&|view| {
        format!(
            "{} to {} in steps of {}",
            view.crossover_hz.min, view.crossover_hz.max, view.crossover_hz.step
        )
    });
    let delays = per_model(&|view| match view.delay_settable {
        true => format!(
            "up to {} ms in steps of {}",
            view.delay_max_ms, view.delay_step_ms
        ),
        false => "none".to_string(),
    });
    let properties = json!({
        "on": { "type": "boolean", "description": "true to turn the crossfeed on, false to turn it off; turning it on never raises the level and turns the virtual speakers off" },
        "model": { "type": "string", "enum": Model::ALL.map(Model::word), "description": "The model; a different one loads its default preset" },
        "preset": { "type": "string", "description": format!("A preset's name within the model, loaded after a model change; {presets}") },
        "level_pct": {
            "type": "number", "minimum": least(|m| m.amount_pct.min), "maximum": most(|m| m.amount_pct.max),
            "description": format!("The level of the crossed signal as a share of the input, in percent, held to the model's range and snapped to its step ({levels}); makes the values custom")
        },
        "crossover_hz": {
            "type": "number", "minimum": least(|m| m.crossover_hz.min), "maximum": most(|m| m.crossover_hz.max),
            "description": format!("The crossover in Hz, held to the model's range and snapped to its step ({crossovers}); makes the values custom")
        },
        "delay_ms": {
            "anyOf": [
                { "type": "number", "minimum": 0, "maximum": most(|m| m.delay_max_ms) },
                { "const": OWN }
            ],
            "description": format!("The total lag of the other side in ms, snapped to the model's step ({delays}); \"own\" or a number at or below the model's own lag asks for the model's own; makes the values custom; the answer says what was set")
        }
    });
    let schema = json!({
        "type": "object",
        "properties": properties,
        "required": [],
        "additionalProperties": false
    });
    let Value::Object(schema) = schema else {
        unreachable!("an object literal");
    };
    let mut tool = Tool::new(
        "set_host_crossfeed",
        "Change the computer's crossfeed, which feeds a low-passed, delayed copy of each channel into the other: give at least one of on, model, preset, level_pct, crossover_hz and delay_ms, and the call answers with {crossfeed, speakers} as they are after the change. Turning the crossfeed on turns the virtual speakers off, which the answer's speakers note says.",
        Arc::new(schema),
    );
    tool.annotations = Some(ToolAnnotations::new().read_only(false));
    tool
}

/// The answer to a change of the computer: an error is the tool's.
fn taken(answer: Response) -> Result<(), Stop> {
    match answer {
        Response::Ack => Ok(()),
        Response::Error { message, .. } => Err(message.into()),
        other => Err(answer_error(other).into()),
    }
}

/// A refusal of the shared tube words and ranges, as one sentence.
fn refusal(failure: EqFailure) -> String {
    failure.to_string()
}

/// The plugin's port `name`, from the table.
fn tube_port(name: &str) -> &'static tube_ports::PortSpec {
    (0..tube_ports::CONTROL_INS)
        .map(tube_ports::control)
        .find(|spec| spec.name == name)
        .expect("a port of the table")
}

/// The knobs `set_host_tube` takes as numbers, by the plugin's port-table names: the words
/// table's, that is every knob a screen shows but the tube type and the number, which have
/// arguments of their own (the raw constants, `t_...`, are the command line's and the file's).
pub(super) fn tube_number_args() -> Vec<&'static str> {
    TUBE_KNOB_WORDS.iter().map(|words| words.name).collect()
}

/// The arguments of `set_host_tube`.
pub(super) fn tube_args() -> Vec<&'static str> {
    let mut all = vec![
        "on",
        "voicing",
        "preset",
        "tube",
        "number",
        "roll",
        "reset",
        "drive_follows_volume",
    ];
    all.extend(tube_number_args());
    all.push("confirm");
    all
}

/// The range of the tube index, as the tube port holds it: `0 to 2`.
pub(super) fn tube_index_words() -> String {
    let spec = tube_port("tube");
    format!("{} to {}", spec.min, spec.max)
}

/// What a change is called when the answer lists what was applied or refused.
fn change_words(change: &TubeChange) -> String {
    match change {
        TubeChange::On => "on".to_string(),
        TubeChange::Off => "off".to_string(),
        TubeChange::Voicing { word } => format!("voicing {word}"),
        TubeChange::Preset { word } => format!("preset {word}"),
        TubeChange::Roll => "roll".to_string(),
        TubeChange::Reset => "reset".to_string(),
        TubeChange::Knobs { values } => format!(
            "knobs {}",
            values
                .keys()
                .map(String::as_str)
                .collect::<Vec<_>>()
                .join(", ")
        ),
        TubeChange::TubeType { word } => format!("tube {word}"),
        TubeChange::Number { n } => format!("number {n}"),
        TubeChange::DriveFollowsVolume { on } => format!("drive_follows_volume {on}"),
    }
}

/// The stage in a few words: on or off, the voicing and its Amount.
fn tube_state_words(tube: &TubeView) -> String {
    let amount = tube_knob_words("amount").expect("a knob of the words table");
    format!(
        "{} with the {} voicing at an Amount of {}",
        if tube.on { "on" } else { "off" },
        tube_voicing_word(tube.settings.voicing),
        amount.text(f64::from(tube.settings.knobs().amount_db))
    )
}

/// The stage's state a call leaves it in, played on the settings with the controller's own
/// transition. A roll is played with seed 0, so the number it lands on, and with it the measured
/// rise, is approximate by design (the number moves the rise by 0.06 dB at most).
pub(super) struct Played {
    pub(super) settings: TubeSettings,
    pub(super) on: bool,
}

impl Played {
    fn apply(&mut self, op: TubeOp) -> Result<(), String> {
        match op {
            TubeOp::On => self.on = true,
            TubeOp::Off => self.on = false,
            _ => {
                self.settings = self.settings.after(&op, 0).map_err(|why| why.message)?;
            }
        }
        Ok(())
    }
}

/// The low-level rise, in dB, above which a change asks: the volume rule's step.
const ASK_RISE_DB: f32 = MAX_RISE_DB as f32;

/// How much more than what plays the rise of the settings a call leaves must be for it to ask.
const ASK_RISE_MARGIN_DB: f32 = 0.5;

/// The question a change asks when the settings it leaves make quiet passages louder, against
/// loud ones, by more than [`ASK_RISE_DB`] and by more than [`ASK_RISE_MARGIN_DB`] over what plays
/// now (nothing with the stage off). Lowering, turning off and a change that stays at or under
/// the step never ask. Peaks stay under the chain's ceiling at any setting; the question is for
/// the quiet passages. The two rises are measured on the real stage on a blocking thread.
async fn lifts_quiet_passages(before: &TubeView, after: &Played, held: bool) -> Option<Ask> {
    let cause = if held { Cause::HeldTube } else { Cause::Tube };
    rise_question(before, after, cause, measure_rise).await
}

/// The low-level rise of `settings` on the real stage, at 48 kHz.
pub(super) fn measure_rise(settings: &TubeSettings) -> Option<f32> {
    low_level_rise_db(settings, 0)
}

/// What brings the stage to the settings a question is about.
#[derive(Clone, Copy)]
pub(super) enum Cause {
    /// A `set_host_tube` call.
    Tube,
    /// A `set_host_tube` call on a stage the bypass holds: nothing is heard until the bypass ends.
    HeldTube,
    /// Ending the bypass that holds the stage.
    Bypass,
    /// Recalling a scene.
    Scene,
}

/// The one measurement at a time: further calls wait their turn without holding a thread.
static RISE_PERMIT: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);

/// Runs `work` on a blocking thread once every earlier measurement is done; `None` when it did
/// not finish (a panic).
pub(super) async fn measured<T: Send + 'static>(
    work: impl FnOnce() -> T + Send + 'static,
) -> Option<T> {
    let _turn = RISE_PERMIT.acquire().await.ok()?;
    tokio::task::spawn_blocking(work).await.ok()
}

/// The question for what `cause` leaves the stage as `after`, against what plays in `before`.
pub(super) async fn rise_question(
    before: &TubeView,
    after: &Played,
    cause: Cause,
    measure: fn(&TubeSettings) -> Option<f32>,
) -> Option<Ask> {
    let tag = match cause {
        Cause::Tube | Cause::HeldTube => "host_tube",
        Cause::Bypass => "host_bypass_tube",
        Cause::Scene => "host_scene_tube",
    };
    if !after.on || (before.on && before.settings == after.settings) {
        return None;
    }
    let (was_on, was) = (before.on, before.settings);
    let now = after.settings;
    let rises = measured(move || {
        let now_rise = measure(&now)?;
        let was_rise = if was_on && now_rise > ASK_RISE_DB {
            measure(&was)?
        } else {
            0.0
        };
        Some((now_rise, was_rise))
    })
    .await
    .flatten();
    let what = match (cause, before.on) {
        (Cause::Bypass, _) => "ending the bypass, which brings the computer's tube stage back,",
        (Cause::Scene, false) => "recalling this scene, which turns the computer's tube stage on,",
        (Cause::Scene, true) => "recalling this scene, which changes the computer's tube stage,",
        (Cause::Tube, false) => "turning the computer's tube stage on",
        (Cause::Tube, true) => "changing the computer's tube stage",
        (Cause::HeldTube, _) => {
            "changing the tube stage the bypass holds, which plays once the bypass ends,"
        }
    };
    let title = match cause {
        Cause::Bypass => "End the bypass",
        Cause::Tube | Cause::HeldTube | Cause::Scene => "Colour the sound with the tube stage",
    };
    let voicing = tube_voicing_word(after.settings.voicing);
    let label = tube_voicing_label(after.settings.voicing);
    let Some((now_rise, was_rise)) = rises else {
        return Some(Ask {
            message: format!(
                "{what} cannot be judged: the tube stage's rise of quiet passages against loud \
                 ones could not be measured for the {label} voicing, so it is not known to stay \
                 at or under {ASK_RISE_DB} dB"
            ),
            title: title.to_string(),
            state: format!(
                "{tag}|unmeasured|{voicing}|{}|{}",
                after.settings.knobs().tube,
                before.on
            ),
        });
    };
    if now_rise <= ASK_RISE_DB || now_rise - was_rise <= ASK_RISE_MARGIN_DB {
        return None;
    }
    Some(Ask {
        message: format!(
            "{what} with the {label} voicing makes quiet passages {now_rise:.1} dB louder \
             against loud ones, more than {ASK_RISE_DB} dB (peaks stay under the chain's ceiling)"
        ),
        title: title.to_string(),
        state: format!(
            "{tag}|{voicing}|{}|{:.1}|{}",
            after.settings.knobs().tube,
            now_rise,
            before.on
        ),
    })
}

/// The tube stage as the tools show it: the current voicing's knobs, the load, the
/// imperfections and what the stage says of itself. The knobs are keyed by the names
/// `set_host_tube` takes, so a value read is written back by the same name; the words table says
/// what each is and in which unit.
pub(super) fn tube_json(tube: &TubeView) -> Value {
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
fn tube_of(view: &HostView) -> Value {
    view.eq
        .as_ref()
        .filter(|eq| eq.unavailable.is_none())
        .map_or(Value::Null, |eq| tube_json(&eq.tube))
}

/// The definition of `set_host_tube`; the words and ranges come from the plugin's port table and
/// the voicings' own tables.
pub(super) fn tube_definition() -> Tool {
    let knob_words = |name: &str| {
        let words = tube_knob_words(name).expect("a knob of the words table");
        format!("{}: {} {}", words.label, words.what, words.unit_phrase)
    };
    let number = |name: &str| {
        let spec = tube_port(name);
        json!({
            "type": "number", "minimum": spec.min, "maximum": spec.max,
            "description": format!("{}, {} to {}", knob_words(name), spec.min, spec.max)
        })
    };
    let zouts = TUBE_VOICING_WORDS
        .iter()
        .enumerate()
        .map(|(at, word)| {
            let (low, high) = zout_range(TubeVoicing::from_index(at as u32));
            format!("{word} {low} to {high}")
        })
        .collect::<Vec<_>>()
        .join(", ");
    let types = TUBE_VOICING_WORDS
        .iter()
        .enumerate()
        .map(|(at, word)| {
            let voicing = TubeVoicing::from_index(at as u32);
            format!("{word}: {}", tube_type_words(voicing).join(", "))
        })
        .collect::<Vec<_>>()
        .join("; ");
    let (number_low, number_high) = (tube_port("number").min, tube_port("number").max);
    let tube_range = tube_port("tube");
    let properties = json!({
        "on": { "type": "boolean", "description": "true to turn the tube stage on, false to turn it off" },
        "voicing": { "type": "string", "enum": TUBE_VOICING_WORDS, "description": "The voicing; it keeps its own knobs" },
        "preset": { "type": "string", "enum": TUBE_PRESET_WORDS.map(|(word, _)| word), "description": "A voicing's preset or a headphone load's" },
        "tube": {
            "anyOf": [{ "type": "string" }, { "type": "integer", "minimum": tube_range.min, "maximum": tube_range.max }],
            "description": format!("The tube the voicing plays, by its type's name or the index {} (0 is the stock one); {types}", tube_index_words())
        },
        "number": {
            "type": "integer", "minimum": number_low, "maximum": number_high,
            "description": format!("The tube number of the voicing, the seed of the imperfections, {number_low} to {number_high}")
        },
        "roll": { "type": "boolean", "description": "true to roll a new tube: a new number in the voicing" },
        "reset": { "type": "boolean", "description": "true to reset the knobs of the voicing the call ends on to their stock values (amount, even, warmth, sag, zout, tube, number and its raw constants; the load and the imperfections stay); done after the voicing and before the knobs, so {\"voicing\":\"set\",\"reset\":true} resets SET's knobs; refused with a voicing preset, which sets the knobs itself" },
        "drive_follows_volume": { "type": "boolean", "description": "true for the colour to follow the computer's volume as well as the music's level" },
        "zout": {
            "type": "number",
            "description": format!("{}, held to the voicing's range ({zouts})", knob_words("zout"))
        },
        "confirm": { "type": "boolean", "description": "Only after the user agreed to the question the call raised, and only for a client that cannot ask the user itself; ignored when it can" },
    });
    let mut properties = properties;
    if let Value::Object(map) = &mut properties {
        for words in TUBE_KNOB_WORDS.iter().filter(|words| words.name != "zout") {
            map.insert(words.name.to_string(), number(words.name));
        }
    }
    let schema = json!({
        "type": "object",
        "properties": properties,
        "required": [],
        "additionalProperties": false
    });
    let Value::Object(schema) = schema else {
        unreachable!("an object literal");
    };
    let mut tool = Tool::new(
        "set_host_tube",
        format!(
            "Change the computer's tube stage, which colours the sound as a tube amplifier does: give at least one of on, voicing, preset, tube, number, roll, reset, drive_follows_volume and the knobs ({knobs}). The whole call is checked before anything is sent, against the voicing it ends on: a value outside its range, or a voicing that its preset contradicts, is refused with the range and nothing changes. A change asks the user first when it makes quiet passages more than {step} dB louder against loud ones (measured on the stage's own sound: a -60 dBFS tone against a -12 dBFS one) and more than 0.5 dB above that of what plays now (a tube the bypass holds counts as playing, unless the call turns it on), or when that rise cannot be measured; peaks never rise, so lowering, turning off and a change that stays within {step} dB never ask. The changes go out in a fixed order (voicing, reset, preset, knobs, tube, number or roll, drive, on last); if the host refuses one after others went out, the answer names what was applied, what was refused and the stage's state now, and the applied ones stay. A successful call answers with {{tube, levels}} as they are after the change; `tube` reads its knobs by the names given here.",
            knobs = tube_number_args().join(", "),
            step = MAX_RISE_DB,
        ),
        Arc::new(schema),
    );
    tool.annotations = Some(ToolAnnotations::new().read_only(false));
    tool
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

fn host_json(view: &HostView, dacs: &[DacFacts]) -> Value {
    let eq = view
        .eq
        .as_ref()
        .filter(|eq| eq.unavailable.is_none())
        .map_or(Value::Null, eq_json);
    // The status alone: what a track says of itself is text whoever made the page, the stream or
    // the file wrote, and a model would read it as part of the answer.
    let player = view
        .playing
        .as_ref()
        .map_or(Value::Null, |p| json!({ "status": p.status }));
    let mut out = json!({
        "volume": volume_json(view),
        "eq": eq,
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
