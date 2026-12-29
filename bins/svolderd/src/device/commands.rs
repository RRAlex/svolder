// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Answering a command: reads from the session's last known state, writes built through the
//! profile and sent to the device.
//!
//! Every command answers at once when the link is down, so a front end is never left waiting on
//! a device that is away.

use std::sync::atomic::Ordering;

use svolder_ble::{Basis, BleError, DeviceState, Look, Word};
use svolder_ipc::Response;
use svolder_profiles::roles;
use svolder_profiles::{ControlKind, EqMode, EqParam, ProfileError, intent};
use svolder_proto::function::IDENTIFY;
use svolder_proto::{FunctionId, Message, ProtoError, Value, ValueType};

use super::answers::{
    Refused, error_for, no_eq, not_connected, outdated, usage, usage_error, without_bluetooth,
};
use super::{Actor, Command};
use crate::log;
use crate::writer::{Handed, Says};
use svolder_ipc::{CODE_LINK, CODE_TIMEOUT, CODE_USAGE, Reason};

impl Actor {
    /// Run one command against the session. Every command answers immediately when the link
    /// is down: a read from the last known state, anything that would send a frame refused.
    pub(super) async fn run_command(&mut self, command: Command) -> Response {
        // A command built from the profile is refused up front while the link is down: until
        // an advertisement has been seen the profile is a placeholder, and its complaints
        // would be about the placeholder rather than about the missing device. `Raw` is not
        // on that list, so its refusal of a protected function id stands whether the device
        // is there or not; `send` still turns it away for want of a link.
        if command.needs_link() && !self.linked() {
            return self.no_link();
        }
        match command {
            Command::State => self.state_values(),
            Command::EqShow => self.eq_values(),
            Command::Get { key } => self.get(&key),
            Command::Set {
                key,
                value,
                step,
                no_wait,
            } => match self.build_set(&key, &value, step) {
                Ok((message, basis)) => self.send(message, no_wait, basis.map(Look::from)).await,
                Err(refused) => {
                    if refused.code == CODE_TIMEOUT
                        && let Some(session) = self.session.as_mut()
                    {
                        // A step with no reading to go from: ask for it, so the next one has it.
                        session.ask_again();
                    }
                    refused.into()
                }
            },
            Command::Step {
                key,
                value,
                no_wait,
                look,
                most,
                again,
            } => match intent(&self.profile, &key, &value) {
                Ok(message) => {
                    let above = message.value.as_i64() > Some(most.load(Ordering::Relaxed));
                    let response = match above {
                        true => error_for(&BleError::Outdated),
                        false => self.send(message, no_wait, Some(look)).await,
                    };
                    self.again = again.filter(|_| outdated(&response));
                    response
                }
                Err(e) => usage_error(&e.to_string()),
            },
            Command::Raw {
                id,
                value_type,
                value,
                no_wait,
            } => match build_raw(&id, &value_type, &value) {
                Ok(message) => self.send(message, no_wait, None).await,
                Err(refused) => refused.into(),
            },
            Command::Watched { command, landed } => self.watched(*command, landed).await,
            Command::EqSet {
                band,
                param,
                value,
                no_wait,
            } => match self.build_eq_set(band, &param, value) {
                Ok(message) => self.send(message, no_wait, None).await,
                Err(refused) => refused.into(),
            },
            Command::EqMode { mode, no_wait } => match self.build_eq_mode(&mode) {
                Ok(message) => self.send(message, no_wait, None).await,
                Err(refused) => refused.into(),
            },
            Command::Passphrase { digits } => self.passphrase(&digits).await,
            Command::AskAgain => {
                if let Some(session) = self.session.as_mut() {
                    session.ask_again();
                }
                Response::Ack
            }
            Command::Identify => self.identify().await,
            Command::Reload(registry) => {
                self.reload(registry);
                Response::Ack
            }
            Command::Configure(config) => self.configure(config),
            Command::Wake => Response::Ack,
            Command::Reconnect => {
                self.drop_due = true;
                Response::Ack
            }
            // Every loop that forwards a command here takes `Shutdown` for itself first, so
            // this arm is unreachable from any of them.
            Command::Shutdown => Response::Ack,
        }
    }

    /// Send one command through the session.
    ///
    /// Every frame the daemon produces passes the one refusal check here, before the session
    /// is even reached: the firmware-update family and the passphrase function are turned
    /// away, so the session's own codec check is a second line of defence, not the first.
    ///
    /// With a `look` the message is a level's step ([`Command::Step`]), which the session looks at
    /// once more: one it does not write is answered with the level's reading, or refused while there
    /// is none to go by or it is to be worked out again, and one it counts again is what the answer
    /// and the feed tell.
    pub(super) async fn send(
        &mut self,
        mut message: Message,
        no_wait: bool,
        look: Option<Look>,
    ) -> Response {
        if let Some(refusal) = refuse(message.id) {
            return refusal;
        }
        if !self.linked() {
            return self.no_link();
        }
        log::message("->", &self.name, &message);
        // An action has no echo and no reading: it is sent as a write that waits for nothing, and
        // nothing of it is published or folded as a status, however the command asked.
        let no_wait = no_wait || self.profile.action_of(message.id).is_some();
        let handed = self.level_step(&message);
        let outcome = {
            let session = self.session.as_mut().expect("a link implies a session");
            match (no_wait, look) {
                (true, None) => {
                    let sent = session.set_no_wait(message.clone()).await;
                    sent.map(|()| None)
                }
                (true, Some(look)) => {
                    let sent = session.set_step_no_wait(&mut message, look).await;
                    sent.map(|()| None)
                }
                (false, None) => session.set(message.clone()).await.map(Some),
                (false, Some(look)) => session.set_step(&mut message, look).await.map(Some),
            }
        };
        let step = self.level_step(&message);
        self.note_recounted(handed, step);
        if let Some((id, raw)) = step {
            match &outcome {
                Ok(Some(_)) => {
                    self.written.remove(&id);
                }
                // Not read back, or lost on the way: the device may have it.
                Ok(None)
                | Err(
                    BleError::Timeout(_) | BleError::Unconfirmed { .. } | BleError::Connection(_),
                ) => {
                    let link = self.feed.borrow().links;
                    let handed = Handed::after(self.written.get(&id), raw, false, link);
                    self.written.insert(id, handed);
                }
                // It was never written, so the one before it stands.
                Err(_) => {}
            }
        }
        if let (Some((id, _)), Ok(Some(_)) | Err(BleError::Overtaken)) = (step, &outcome) {
            self.note_overtaken(id);
        }
        if matches!(outcome, Ok(None)) && self.profile.takes_time(message.id) {
            // Where the level is on its way to is known before the write is answered.
            self.refresh_feed();
            self.hand_over(message.clone());
        }
        if step != handed {
            log::debug(&format!(
                "{}: a step written lower than handed over: the level reads lower, or not yet",
                self.name
            ));
            // The next press is worked out from the feed, once this one is answered.
            self.refresh_feed();
        }
        match outcome {
            Ok(None) => Response::Ack,
            Ok(Some(confirmed)) => {
                // An echo the device answered with no refusal shows the code works.
                self.judge_passphrase();
                // Subscribers see confirmed values too: `Session::set` consumes the echo, so
                // the actor's own read never sees it.
                self.publish_status(&confirmed);
                Response::Value(self.value_object(&confirmed))
            }
            Err(e) => {
                self.judge_passphrase();
                if let (BleError::Unread, Some((id, _))) = (&e, step) {
                    return self.unread(id);
                }
                if matches!(e, BleError::Unheard)
                    && let Some(session) = self.session.as_mut()
                {
                    session.ask_again();
                }
                if matches!(e, BleError::Unheard | BleError::Outdated) {
                    // Who waits for the level sees in the feed that it is still to come, and who works
                    // the step out again what the device has said.
                    self.refresh_feed();
                }
                let reading = step
                    .filter(|_| matches!(e, BleError::Overtaken))
                    .and_then(|(id, _)| self.state_of().current(id));
                let Some(reading) = reading else {
                    return error_for(&e);
                };
                log::debug(&format!(
                    "{}: not written: the level reads lower",
                    self.name
                ));
                // Who works out the next change from the feed, once this is answered, goes from here.
                self.refresh_feed();
                Response::Value(self.value_object(reading))
            }
        }
    }

    /// Note in the feed what the level `id` read as a write to it went out, and what else the device
    /// reported of it before the echo ([`Feed::overtaken`](super::Feed::overtaken)). The feed's
    /// watchers are not woken: the echo's own reading follows.
    fn note_overtaken(&self, id: FunctionId) {
        let read = self.session.iter().flat_map(|session| session.overtaken());
        let overtaken = read.filter_map(|m| m.value.as_i64()).collect();
        self.feed.send_if_modified(|feed| {
            feed.overtaken.insert(id, overtaken);
            false
        });
    }

    /// Note in the feed that the step `handed` over for a level was written as `step`, or, where the
    /// two are one, that the level's last write was no press counted again
    /// ([`Feed::recounted`](super::Feed::recounted)). The feed's watchers are not woken.
    pub(super) fn note_recounted(
        &self,
        handed: Option<(FunctionId, i64)>,
        step: Option<(FunctionId, i64)>,
    ) {
        let Some(((id, handed), (_, step))) = handed.zip(step) else {
            return;
        };
        self.feed.send_if_modified(|feed| {
            match handed == step {
                true => feed.recounted.remove(&id),
                false => feed.recounted.insert(id, (handed, step)),
            };
            false
        });
    }

    /// The answer to a press of the level `id` while the device has not said where that stands: the
    /// level is asked for, so that the next press has it.
    fn unread(&mut self, id: FunctionId) -> Response {
        if let Some(session) = self.session.as_mut() {
            session.ask_again();
        }
        let key = self.profile.control_by_id(id).map(|c| c.key.as_str());
        no_current_value(key.unwrap_or("the level")).into()
    }

    /// Ask the device to show itself, through the session's one send per gap, unless its profile
    /// offers no identify (a usage refusal, link or not). The frame is logged like any other the
    /// daemon sends, only when it goes out.
    async fn identify(&mut self) -> Response {
        if !self.profile.identify {
            return usage_error(&format!("{} offers no identify", self.name));
        }
        if !self.linked() {
            return self.no_link();
        }
        let session = self.session.as_mut().expect("a link implies a session");
        match session.identify().await {
            Ok(sent) => {
                if sent {
                    log::message(
                        "->",
                        &self.name,
                        &Message::command(IDENTIFY, Value::Data(vec![])),
                    );
                }
                Response::Identify {
                    device: self.name.clone(),
                    sent,
                }
            }
            Err(e) => error_for(&e),
        }
    }

    /// The readings reads answer from: the session's own while it holds one, and otherwise
    /// the copy taken before a connect attempt carried the session off.
    pub(super) fn state_of(&self) -> &DeviceState {
        match self.session.as_ref() {
            Some(session) => session.state(),
            None => &self.last_state,
        }
    }

    /// Whether the device has ever been found; until then there is no profile to look a key
    /// up in.
    pub(super) fn seen(&self) -> bool {
        self.advert.is_some()
    }

    /// The answer for anything that would need a link the actor does not have, with the missing
    /// Bluetooth named when that is why.
    pub(super) fn no_link(&self) -> Response {
        match self.transport.missing() {
            Some(why) => without_bluetooth(&why),
            None => not_connected(),
        }
    }

    /// The answer for a read of a device the daemon has never found: code 3, in words that say
    /// the daemon is still looking, which a front end tells from a link that was lost, or that it
    /// has no Bluetooth to look with.
    pub(super) fn not_found(&self) -> Response {
        if let Some(why) = self.transport.missing() {
            return without_bluetooth(&why);
        }
        Response::error(CODE_LINK, svolder_ipc::not_found_yet(&self.name))
            .with_reason(Reason::NotFoundYet)
    }

    /// Every reading the device has confirmed.
    pub(super) fn state_values(&self) -> Response {
        // As in `get` and `eq_values`: with no sighting there is nothing to read and no
        // profile to describe it through, so report the missing device rather than answer
        // with an empty list a front end would print as a healthy device with no controls.
        if !self.seen() {
            return self.not_found();
        }
        let values = self.state_of().messages().map(|m| self.shown(m)).collect();
        Response::Values {
            device: self.name.clone(),
            values,
        }
    }

    /// Every tone-control reading the device has confirmed.
    pub(super) fn eq_values(&self) -> Response {
        // Before the first sighting the profile is a placeholder that describes no tone
        // control whatever the device has: report the missing link, not a missing eq block.
        if !self.seen() {
            return self.not_found();
        }
        let Some(eq) = self.profile.eq.as_ref() else {
            return no_eq();
        };
        let values = self
            .state_of()
            .messages()
            .filter(|m| m.id.first() == eq.id)
            .map(|m| self.value_object(m))
            .collect();
        Response::Values {
            device: self.name.clone(),
            values,
        }
    }

    /// One control's confirmed reading.
    pub(super) fn get(&self, key: &str) -> Response {
        // As in `eq_values`: with no sighting there is no profile to look a key up in.
        if !self.seen() {
            return self.not_found();
        }
        let Some(control) = self.profile.control_by_key(key) else {
            // An action is sent and never read: the profile crate says how to send it.
            if let Some(action) = self.profile.action_by_key(key) {
                return usage_error(
                    &ProfileError::NoReading {
                        key: action.key.clone(),
                        device_word: action.slots_word(),
                    }
                    .to_string(),
                );
            }
            return usage_error(&self.profile.unknown_key(key).to_string());
        };
        match self.state_of().get(control.id) {
            Some(m) => Response::Value(self.shown(m)),
            None => Response::error(CODE_TIMEOUT, format!("no value reported yet for {key}")),
        }
    }

    /// The command one `set` asks for: a literal through `intent`, or a step from the
    /// control's current raw value, with what that was worked out from.
    pub(super) fn build_set(
        &self,
        key: &str,
        value: &str,
        step: i64,
    ) -> Result<(Message, Option<Basis>), Refused> {
        let by = match value.to_ascii_lowercase().as_str() {
            "up" => step,
            "down" => step.saturating_neg(),
            _ => {
                let message = intent(&self.profile, key, value);
                return message
                    .map(|message| (message, None))
                    .map_err(|e| usage(e.to_string()));
            }
        };
        let (message, from) = self.build_relative(key, by)?;
        Ok((message, Some(Basis::Press { from, by })))
    }

    /// The level `message` writes, under the id the session reports it by, and the raw step.
    fn level_step(&self, message: &Message) -> Option<(FunctionId, i64)> {
        let id = self.profile.read_as(message.id);
        let level = self.profile.control_by_id(id)?.kind == ControlKind::Level;
        level.then_some(id).zip(message.value.as_i64())
    }

    /// The device reported `m`: a step written and now read back is no longer what a step goes from.
    pub(super) fn read_back(&mut self, m: &Message) {
        let session = self.session.as_ref();
        let on_its_way = session.is_some_and(|session| session.heading(m.id).is_some());
        let takes_time = self.profile.takes_time(m.id);
        let link = self.feed.borrow().links;
        let Some((written, raw)) = self.written.get_mut(&m.id).zip(m.value.as_i64()) else {
            return;
        };
        let ended = match takes_time {
            // A step passed on the way says nothing of where the level ends.
            true => written.raw == raw || !on_its_way,
            false => written.heard(raw, Word::now(), true) == Says::Step,
        };
        if ended || written.left_behind(link) {
            self.written.remove(&m.id);
        }
    }

    /// The command that nudges a level control, and the raw step it goes from: what the device last
    /// reported on this link, or the step last written to it while that is lower and not read back:
    /// the writer's own rule for a lowering on its way, for the steps it could not work out itself.
    /// On a device that takes its time it goes from where the level ends ([`roles::step_from`]).
    /// A reading kept from before the link is no reading to step from, since a knob turned meanwhile
    /// would make a `down` from it a rise.
    ///
    /// A control that cannot be stepped is turned away before the current value is looked
    /// up, as it is on the CLI's direct path, so `set mute up` complains about the control
    /// (code 1) rather than about a reading a boolean was never going to supply (code 4).
    pub(super) fn build_relative(&self, key: &str, delta: i64) -> Result<(Message, i64), Refused> {
        let current = self.profile.control_by_key(key).and_then(|control| {
            let reading = self.state_of().current(control.id)?.value.as_i64()?;
            let ends = self.feed.borrow().level(control.id);
            let ends = ends.filter(|_| self.profile.takes_time(control.id));
            let reading = ends.map_or(reading, |ends| roles::step_from((reading, ends), delta));
            let written = self.written.get(&control.id).filter(|on| on.counts());
            Some(written.map_or(reading, |on| reading.min(on.raw)))
        });
        roles::relative_step(&self.profile, key, current, delta)
            .map_err(|e| usage(e.to_string()))?
            .zip(current)
            .ok_or_else(|| no_current_value(key))
    }

    /// The command that sets one band parameter; `band` is 1-based, as on the wire.
    pub(super) fn build_eq_set(
        &self,
        band: usize,
        param: &str,
        value: f64,
    ) -> Result<Message, Refused> {
        let param: EqParam = param
            .parse()
            .map_err(|e: ProfileError| usage(e.to_string()))?;
        let band0 = band
            .checked_sub(1)
            .ok_or_else(|| usage("band numbers start at 1"))?;
        svolder_profiles::eq_set(&self.profile, band0, param, value)
            .map_err(|e| usage(e.to_string()))
    }

    /// The command that selects a tone-control mode.
    pub(super) fn build_eq_mode(&self, mode: &str) -> Result<Message, Refused> {
        let mode: EqMode = mode
            .parse()
            .map_err(|e: ProfileError| usage(e.to_string()))?;
        svolder_profiles::eq_mode(&self.profile, mode).map_err(|e| usage(e.to_string()))
    }
}

/// The refusal of a step of the level `key` with no reading to go from.
fn no_current_value(key: &str) -> Refused {
    Refused {
        code: CODE_TIMEOUT,
        message: format!("no current value for {key}"),
    }
}

/// The refusal a protected function id earns, or `None` when a frame for it may be built.
///
/// The words are [`FunctionId::refusal`]'s, so the daemon turns a protected id away in
/// exactly the same terms the CLI's own two gates use: the firmware-update family, and the
/// passphrase function, which only `Command::Passphrase` may address.
pub(super) fn refuse(id: FunctionId) -> Option<Response> {
    id.refusal()
        .map(|refusal| Response::error(CODE_USAGE, refusal.to_string()))
}

/// The command a `raw` request asks for, parsed exactly as the CLI parses it.
pub(super) fn build_raw(id: &str, value_type: &str, value: &str) -> Result<Message, Refused> {
    let id: FunctionId = id.parse().map_err(|e: ProtoError| usage(e.to_string()))?;
    let value_type: ValueType = value_type
        .parse()
        .map_err(|e: ProtoError| usage(e.to_string()))?;
    let value = Value::from_text(value_type, value).map_err(|e| usage(e.to_string()))?;
    Ok(Message::command(id, value))
}
