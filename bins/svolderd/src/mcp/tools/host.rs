// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The computer's tools: `get_host` reads its volume, EQ, sound stages and player, and the rest
//! change them. What they answer with is in `views`, and their definitions are in
//! `schema/host.rs`.
//!
//! The volume follows the rules the device's tools follow. It never goes above 100 %. A rise of
//! more than [`MAX_RISE_DB`] over its lowest level of the last minute asks first, the level in
//! dB being `wpctl`'s cubic scale, `60 * log10(percent / 100)`. A recall of a preset that a
//! connected device plays too asks, since the correction would play twice, and is repeated with
//! the answer.

use std::sync::Arc;

use rmcp::model::CallToolRequestParams;
use serde_json::{Value, json};
use svolder_host::eq::crossfeed::Model;
use svolder_host::eq::tube::{
    TubeOp, TubeSettings, TubeView, TubeVoicing, sets_voicing_knobs, tube_ports,
};
use svolder_host::eq::{EqFailure, EqView};
use svolder_ipc::host::{
    DacFacts, HostView, TUBE_KNOB_WORDS, check_tube_knob, tube_knob_words, tube_op, tube_preset,
    tube_voicing, tube_voicing_word,
};
use svolder_ipc::{HostEqOp, Request, Response, TubeChange};
use svolder_profiles::Family;
use svolder_profiles::tone::preset;

use crate::host::{EqNow, Still, quiets_stage};

use super::rise::{Cause, Played, lifts_quiet_passages, measure_rise, rise_question};
use super::{
    Args, Ask, Caller, Done, LetThrough, MAX_RISE_DB, OVERTAKEN, Stop, Tools, answer_error,
    db_text, permission,
};

use views::{
    bypass_of, crossfeed_of, eq_json, host_json, levels_of, loudness_of, speakers_of, tube_of,
    volume_json,
};

pub(super) mod views;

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
                Some(feed.dac_facts(&profile))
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
        self.host_send(Request::HostVolume {
            pct: percent as u8,
            from: None,
        })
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
    /// A change that leaves the stage on with a low-level rise over `ASK_RISE_DB` that is more
    /// than `ASK_RISE_MARGIN_DB` above the rise of what plays asks first (the rise is measured on
    /// the real stage, one measurement at a time and off the async loop; see [`measure_rise`]; a
    /// rise that cannot be measured asks too). Each change is then made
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

/// The arguments of `set_host_loudness`.
const LOUDNESS_ARGS: &[&str] = &["on", "strength_pct", "reference_pct", "reference"];

/// The word of `reference` for the computer's volume now.
pub(super) const NOW: &str = "now";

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
pub(super) const OWN: &str = "own";

/// The arguments of `set_host_speakers`.
const SPEAKERS_ARGS: &[&str] = &["on", "set"];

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
pub(super) fn tube_port(name: &str) -> &'static tube_ports::PortSpec {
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
