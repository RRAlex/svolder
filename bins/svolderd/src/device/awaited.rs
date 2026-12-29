// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The writes to a device that takes its time (`Profile::pace`), answered while the actor goes on
//! with other commands ([`Command::Watched`]): each is handed over at once, and its front end told
//! once a report shows that the device took it, for a level that it is on its way there.

use svolder_ble::{Basis, BleError, Kept, Session};
use svolder_ipc::Response;
use svolder_proto::{Message, Value};
use tokio::sync::oneshot;
use tokio::time::Instant;

use super::answers::error_for;
use super::{Actor, Command};

/// A write that went to the device, or is kept for its time, and who waits for its answer.
pub(super) struct Awaited {
    /// The write, as it was handed over.
    message: Message,
    /// What the function read then.
    from: Option<Message>,
    /// When to stop waiting, but for a write that waited itself ([`Session::answer_due`]).
    until: Instant,
    /// Whether it is a press of a volume button that no newer write took the place of, and that was
    /// not left unwritten either.
    press: bool,
    landed: oneshot::Sender<Response>,
}

impl Awaited {
    /// When it has waited long enough.
    fn until(&self, session: Option<&Session>) -> Instant {
        let due = session.and_then(|session| session.answer_due(&self.message));
        due.map_or(self.until, |due| due.max(self.until))
    }

    /// Whether the device went on without it: a press that nothing took the place of, where the
    /// level reads `reading` and is not on its way to the step either.
    fn strayed(&self, session: &Session, reading: &Message) -> bool {
        let step = self.message.value.as_i64();
        let heading = session.heading(self.message.id).map(|on| on.to);
        self.press && step.is_some() && reading.value.as_i64() != step && heading != step
    }
}

impl Actor {
    /// Hand the write `command` over without waiting, and tell `landed` how it ends. The answer is
    /// `Ack` then, and any other is the end of it: nothing goes to `landed`.
    pub(super) async fn watched(
        &mut self,
        command: Command,
        landed: oneshot::Sender<Response>,
    ) -> Response {
        self.handed = None;
        let press = match &command {
            Command::Set { value, .. } => ["up", "down"].contains(&&*value.to_ascii_lowercase()),
            Command::Step { look, .. } => matches!(look.basis, Some(Basis::Press { .. })),
            _ => false,
        };
        let response = Box::pin(self.run_command(command)).await;
        let handed = self.handed.take();
        let (Response::Ack, Some(message)) = (&response, handed) else {
            return response;
        };
        let wait = self.session.as_ref().map(|on| on.config().set_timeout);
        self.awaited.push(Awaited {
            from: self.state_of().current(message.id).cloned(),
            message,
            until: Instant::now() + wait.unwrap_or_default(),
            press,
            landed,
        });
        self.follow_pace();
        response
    }

    /// When the first of the writes that wait for an answer has waited long enough.
    pub(super) fn awaited_until(&self) -> Option<Instant> {
        let session = self.session.as_ref();
        self.awaited.iter().map(|on| on.until(session)).min()
    }

    /// Take in what a device that takes its time has reported, or done with what was kept for it:
    /// the feed says where its levels are on their way to, and each write a report answers, or that
    /// has waited long enough, is answered.
    pub(super) fn follow_pace(&mut self) {
        let Some(session) = self.session.as_mut() else {
            return;
        };
        let kept = session.kept();
        for kept in &kept {
            self.note_kept(kept);
        }
        if self.awaited.is_empty() {
            return;
        }
        let now = Instant::now();
        for on in std::mem::take(&mut self.awaited) {
            let session = self.session.as_ref();
            let ended = session.and_then(|session| {
                let from = on.from.as_ref();
                match session.landed(&on.message, from) {
                    Some(reading) if on.strayed(session, &reading) => {
                        Some(session.not_landed(&on.message, from))
                    }
                    Some(reading) => Some(Ok(reading)),
                    None if on.until(Some(session)) <= now => {
                        Some(session.not_landed(&on.message, from))
                    }
                    None => None,
                }
            });
            let response = match ended {
                Some(Ok(reading)) => Response::Value(self.value_object(&reading)),
                Some(Err(e)) => error_for(&e),
                None => {
                    self.awaited.push(on);
                    continue;
                }
            };
            let _ = on.landed.send(response);
        }
    }

    /// Note that the write `kept`, which waited for its time, was written as another step or not at
    /// all: for who waits for its answer, and for the next step that is worked out from it.
    fn note_kept(&mut self, kept: &Kept) {
        let Kept {
            id,
            handed,
            written,
        } = *kept;
        self.note_recounted(Some((id, handed)), Some((id, written.unwrap_or(handed))));
        let step = self.written.get_mut(&id).filter(|on| on.raw == handed);
        match (step, written) {
            (Some(step), Some(written)) => step.raw = written,
            (Some(_), None) => {
                self.written.remove(&id);
            }
            _ => {}
        }
        let of =
            |on: &&mut Awaited| on.message.id == id && on.message.value.as_i64() == Some(handed);
        for on in self.awaited.iter_mut().filter(of) {
            match written {
                Some(written) => rewrite(&mut on.message, written),
                None => on.press = false,
            }
        }
    }

    /// Note that `message` was handed over: it takes the place of what was written there before.
    pub(super) fn hand_over(&mut self, message: Message) {
        for on in self
            .awaited
            .iter_mut()
            .filter(|on| on.message.id == message.id)
        {
            on.press = false;
        }
        self.handed = Some(message);
    }

    /// Answer every write that still waits: the link is gone, or was given up.
    pub(super) fn drop_awaited(&mut self) {
        let refused = self.state_of().passphrase_rejected();
        let why = match refused {
            true => BleError::PassphraseRejected,
            false => BleError::Connection("link closed".into()),
        };
        for on in std::mem::take(&mut self.awaited) {
            let _ = on.landed.send(error_for(&why));
        }
    }
}

/// Set the level's step `message` to `raw`, in the type it has.
fn rewrite(message: &mut Message, raw: i64) {
    if let Ok(value) = Value::from_text(message.value.value_type(), &raw.to_string()) {
        message.value = value;
    }
}
