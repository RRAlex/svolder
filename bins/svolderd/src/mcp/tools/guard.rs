// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The volume and unmute guards of the tools: the floors a rise is measured from, the questions a
//! change asks, the answers a retry carries and the checks on a gain select.

use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex};

use futures::StreamExt;
use rmcp::model::{
    CallToolRequestParams, ElicitRequest, ElicitRequestParams, InputRequest, InputRequests,
    InputRequiredResult,
};
use serde_json::{Value, json};
use svolder_ipc::{DeviceInfo, Event};
use svolder_profiles::safety::{self, FLOOR_WINDOW};
use svolder_profiles::units::{self, Outside, Refusal};
use svolder_profiles::{Control, describe, device_presets, roles};
use tokio::time::Instant;
use tokio_util::sync::CancellationToken;

use super::{ASK, Caller, Stop, untrusted};
use crate::fleet::Fleet;
use crate::locks::locked;

/// The levels one control was noted at, oldest first.
type Window = VecDeque<(Instant, f64)>;

/// The levels in dB each device's controls were seen at in the last [`FLOOR_WINDOW`], shared by
/// every request: the lowest of them is what a rise is measured from, so a staircase of small
/// steps adds up to one big rise instead of passing each as a small one.
#[derive(Default)]
pub struct Floors {
    seen: Mutex<HashMap<(String, String), Window>>,
}

impl Floors {
    /// Note that `key` on `device` is at `level` now.
    pub(super) fn record(&self, device: &str, key: &str, level: f64) {
        let now = Instant::now();
        let mut seen = locked(&self.seen);
        let window = seen
            .entry((device.to_ascii_lowercase(), key.to_ascii_lowercase()))
            .or_default();
        while window
            .front()
            .is_some_and(|(at, _)| now.duration_since(*at) > FLOOR_WINDOW)
        {
            window.pop_front();
        }
        window.push_back((now, level));
    }

    /// The lowest level noted for `key` on `device` within the window.
    pub(super) fn floor(&self, device: &str, key: &str) -> Option<f64> {
        let now = Instant::now();
        let seen = locked(&self.seen);
        seen.get(&(device.to_ascii_lowercase(), key.to_ascii_lowercase()))?
            .iter()
            .filter(|(at, _)| now.duration_since(*at) <= FLOOR_WINDOW)
            .map(|(_, level)| *level)
            .min_by(f64::total_cmp)
    }

    /// Start the window over at `level`, after the user agreed to a rise to it.
    pub(super) fn reset(&self, device: &str, key: &str, level: f64) {
        locked(&self.seen).remove(&(device.to_ascii_lowercase(), key.to_ascii_lowercase()));
        self.record(device, key, level);
    }

    /// Note a reading of `device` when it is a level in dB; one with no number is silence.
    fn note(&self, device: &str, key: Option<&str>, unit: Option<&str>, value: Option<f64>) {
        if let Some(key) = key
            && unit.is_some_and(|unit| unit.eq_ignore_ascii_case("dB"))
        {
            self.record(device, key, value.unwrap_or(f64::NEG_INFINITY));
        }
    }

    /// Note every level in dB that `device` holds now, from its feed.
    fn note_held(&self, fleet: &dyn Fleet, device: &str) {
        let Some(watched) = fleet
            .resolve(Some(device))
            .ok()
            .and_then(|info| fleet.watch(&info))
        else {
            return;
        };
        let feed = watched.feed.borrow();
        let Some(profile) = feed.profile.as_deref() else {
            return;
        };
        for message in &feed.readings {
            let reading = describe(profile, message);
            self.note(
                device,
                reading.key.as_deref(),
                reading.unit.as_deref(),
                reading.value,
            );
        }
    }

    /// Note every level in dB the devices report, until `stop`: a knob turned down is a lower
    /// floor whether or not a tool saw it. The levels a device connects with are no event of their
    /// own, so they are read as its link comes up.
    pub(super) async fn watch(self: Arc<Self>, fleet: Arc<dyn Fleet>, stop: CancellationToken) {
        let mut events = fleet.events().await;
        loop {
            let event = tokio::select! {
                () = stop.cancelled() => return,
                event = events.next() => event,
            };
            match event {
                None => return,
                Some(Event::Status { device, reading }) => self.note(
                    &device,
                    reading.key.as_deref(),
                    reading.unit.as_deref(),
                    reading.value,
                ),
                Some(Event::Connection {
                    device,
                    connected: true,
                }) => self.note_held(&*fleet, &device),
                Some(_) => {}
            }
        }
    }
}

/// What lets sound through that a guard asks about.
#[derive(Clone, Copy)]
pub(super) enum LetThrough {
    /// A mute released.
    Unmute,
    /// A device powered on.
    PowerOn,
}

impl LetThrough {
    pub(super) fn gerund(self) -> &'static str {
        match self {
            LetThrough::Unmute => "unmuting",
            LetThrough::PowerOn => "powering on",
        }
    }

    pub(super) fn title(self) -> &'static str {
        match self {
            LetThrough::Unmute => "Unmute",
            LetThrough::PowerOn => "Power on",
        }
    }

    /// The first field of the question's state.
    pub(super) fn tag(self) -> &'static str {
        match self {
            LetThrough::Unmute => "unmute",
            LetThrough::PowerOn => "poweron",
        }
    }
}

/// The question a gain select raised to raw value `new` from `current` asks.
pub(super) fn gain_guard(
    info: &DeviceInfo,
    control: &Control,
    current: Option<i64>,
    new: Option<i64>,
) -> Guard {
    let name = |raw: Option<i64>| {
        raw.and_then(|r| u8::try_from(r).ok())
            .and_then(|r| control.value_name(r))
            .map_or("an unknown setting".to_string(), str::to_string)
    };
    Guard {
        level: None,
        floor_db: None,
        glide: None,
        ask: Some(Ask {
            message: format!(
                "changing {} on {} from {} to {} raises the output",
                control.label.to_ascii_lowercase(),
                info.name,
                name(current),
                name(new)
            ),
            title: format!("Change the {}", control.label.to_ascii_lowercase()),
            state: format!(
                "gain|{}|{}|{}|{}",
                info.name,
                control.key,
                new.map_or("none".to_string(), |n| n.to_string()),
                current.map_or("none".to_string(), |n| n.to_string())
            ),
        }),
    }
}

/// A level's raw step for the number the model gave, in the control's own unit (dB for the
/// volume; steps from the centre for a balance), snapped to the nearest step the device has. A
/// number outside the control's range is refused, not clamped.
pub(super) fn level_raw(control: &Control, value: &Value) -> Result<i64, String> {
    let bad = || {
        format!(
            "{} takes a number{}",
            control.key,
            control
                .unit
                .as_deref()
                .map(|u| format!(" in {u}"))
                .unwrap_or_default()
        )
    };
    let number = match value {
        Value::Number(n) => n.as_f64().filter(|n| n.is_finite()),
        Value::String(s) => units::number_in(s, control.unit.as_deref()),
        _ => None,
    }
    .ok_or_else(bad)?;
    if roles::is_volume(control) && !safety::in_db(control) {
        return Err(
            "the volume of this device has no level in dB, so it cannot be set here".to_string(),
        );
    }
    let unit = control
        .unit
        .as_deref()
        .map(|u| format!(" {u}"))
        .unwrap_or_default();
    match units::raw_for(control, number, Outside::Refuse) {
        Ok(raw) => Ok(raw),
        Err(Refusal::Outside { min, max }) => Err(format!(
            "{} is between {min} and {max}{unit}; {number} is outside that, and the value is a \
             level, not a change",
            control.key
        )),
        Err(Refusal::NotFinite | Refusal::NoRange) => Err(bad()),
    }
}

/// A toggle's or select's value as text for the set path, which reads on/off and names.
pub(super) fn plain_input(value: &Value) -> Result<String, String> {
    match value {
        Value::Bool(true) => Ok("on".to_string()),
        Value::Bool(false) => Ok("off".to_string()),
        Value::String(s) => Ok(s.clone()),
        Value::Number(n) => Ok(n.to_string()),
        _ => Err("value must be a boolean, a string or a number".to_string()),
    }
}

/// What a check found: the level the write lands on, when it is a level, and a question the
/// user must answer first, when there is one.
pub(super) struct Guard {
    pub(super) level: Option<f64>,
    /// The lowest level of the last minute the check judged a level against, when it judged one.
    pub(super) floor_db: Option<f64>,
    pub(super) ask: Option<Ask>,
    /// The raw step a volume is set to through the device's writer, which judges on its own
    /// reading whether it lands at once or climbs; `None` for every other control.
    pub(super) glide: Option<i64>,
}

/// A question the user must answer before a change goes through.
pub(super) struct Ask {
    /// The change in a sentence, which a client that cannot ask is told too.
    pub(super) message: String,
    /// The short title of the question.
    pub(super) title: String,
    /// What the retry must echo for its answer to count for this very change.
    pub(super) state: String,
}

/// Whether `name` is the save action's key, alone or followed by a slot (`save`, `save 2`,
/// `Save Preset 2`), blanks and case aside.
pub(super) fn names_a_save(name: &str) -> bool {
    let name = name.trim();
    match name.get(..roles::SAVE_KEY.len()) {
        Some(head) if head.eq_ignore_ascii_case(roles::SAVE_KEY) => {
            let rest = name[roles::SAVE_KEY.len()..].trim();
            rest.is_empty() || device_presets::parse_slot(rest, u8::MAX).is_some()
        }
        _ => false,
    }
}

/// Whether the user has agreed to what `ask` asks: a client that can ask is asked, and goes
/// ahead on a yes to this very question; any other goes ahead on `confirm`. A no never gets here:
/// [`declined`] ends its call first.
pub(super) fn permission(
    ask: &Ask,
    request: &CallToolRequestParams,
    caller: Caller,
    confirmed: bool,
) -> Result<(), Stop> {
    if caller.can_ask {
        match answered(request, &ask.state) {
            true => Ok(()),
            false => Err(Stop::Ask(question(ask)?)),
        }
    } else if !confirmed {
        Err(Stop::Say(format!(
            "{}; ask the user whether to do it, and if they agree repeat this call with \"confirm\": true",
            ask.message
        )))
    } else {
        Ok(())
    }
}

/// The user's answer the retry carries, `None` when it carries none: an accept with `confirm`
/// true is a yes and anything else a no.
fn says_yes(request: &CallToolRequestParams) -> Option<bool> {
    let reply = request.input_responses.as_ref()?.get(ASK)?;
    Some(reply["action"] == json!("accept") && reply["content"]["confirm"] == json!(true))
}

/// Whether the user said no to the question this call was sent back with. It is a no to the call
/// itself, so it holds whatever has changed since: also when the question would now be another
/// one, or no question at all.
pub(super) fn declined(request: &CallToolRequestParams) -> bool {
    says_yes(request) == Some(false)
}

/// Whether the retry carries a yes to the very question asked with `state`.
pub(super) fn answered(request: &CallToolRequestParams, state: &str) -> bool {
    request.request_state.as_deref() == Some(state) && says_yes(request) == Some(true)
}

/// The question a 2026-07-28 client is sent, its words cleaned, with the state the retry must
/// echo, left as it is.
fn question(ask: &Ask) -> Result<InputRequiredResult, Stop> {
    let schema = serde_json::from_value(json!({
        "type": "object",
        "properties": {
            "confirm": {
                "type": "boolean",
                "title": untrusted::name(&ask.title),
                "description": "Allow this change"
            }
        },
        "required": ["confirm"]
    }))
    .map_err(|e| Stop::Say(format!("could not build the question: {e}")))?;
    let mut requests = InputRequests::new();
    requests.insert(
        ASK.to_string(),
        InputRequest::Elicitation(ElicitRequest::new(
            ElicitRequestParams::FormElicitationParams {
                meta: None,
                message: format!("{}. Allow it?", untrusted::refusal(&ask.message)),
                requested_schema: schema,
            },
        )),
    );
    Ok(InputRequiredResult::new(
        Some(requests),
        Some(ask.state.clone()),
    ))
}
