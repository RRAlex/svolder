// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Keeping the link up: the loop that connects, serves while it holds, and waits a growing step
//! between failed attempts.
//!
//! The actor's `run` is these two loops in turn, so a device that goes away is found again
//! without a restart.

use std::sync::Arc;
use std::time::Duration;

use svolder_ble::adapters::{Better, better_for};
use svolder_ble::{BleError, CodeVerdict, Heard, Session};
use svolder_ipc::{Event, Response};
use svolder_profiles::Pace;
use svolder_proto::Message;
use tokio::sync::oneshot;

use super::{Actor, Command, Commands, FirstAttempt};
use crate::locks::locked;
use crate::log;

/// How many attempts in a row fail before the actor looks for an adapter that hears the device
/// better: the one scan a streak earns.
const POINTER_STREAK: u32 = 3;

/// Whether the failure that just ended `failures` attempts in a row is the one that earns the
/// pointer: the streak is long enough, and the failure is a connect that never came up. A refused
/// passphrase or a device that is not there says nothing about the adapter.
fn pointer_due(failures: u32, message: &str) -> bool {
    failures == POINTER_STREAK && svolder_ble::adapters::is_connect_deadline(message)
}

/// How long the actor waits between failed discover-and-connect attempts, one step per
/// consecutive failure: 2, 5, 15 and then 30 seconds, the last step repeating as long as the
/// device stays away.
///
/// Growing the steps avoids scanning continuously for a device that is off (power spent on a
/// device that is not there, and a scan every other user of the radio on the host has to share
/// the air with), while the cap picks up a device that came back within 30 seconds.
/// A command that needs the link, or a changed configuration entry, ends the wait early (see
/// [`Command::ends_the_wait`]).
pub(super) const RETRY_SCHEDULE: [Duration; 4] = [
    Duration::from_secs(2),
    Duration::from_secs(5),
    Duration::from_secs(15),
    Duration::from_secs(30),
];

/// How long one discover-and-connect attempt runs before it is cut off: the listen, the connect,
/// the service discovery, the subscribe and the first refresh.
///
/// A plain attempt is about 25 seconds at worst; one whose automatic code was refused listens
/// and connects a second time under the same bound, and an expiry there costs one retry. A BlueZ
/// call that never answers would otherwise hold the retry loop for as long as it likes. Past the
/// bound the attempt fails with [`timed_out`], its link is released (up to about 13 seconds
/// more: a disconnect and the close grace), and the next retry follows [`RETRY_SCHEDULE`].
pub(super) const ATTEMPT_BOUND: Duration = Duration::from_secs(45);

/// The failure reason for an attempt that ran past [`ATTEMPT_BOUND`] in `step`.
pub(super) fn timed_out(step: &str) -> String {
    format!(
        "the connect attempt did not finish within {} s ({step})",
        ATTEMPT_BOUND.as_secs()
    )
}

/// What the supervision loop woke up for.
pub(super) enum Woke {
    /// A command arrived, or the channel closed.
    Command(Option<(Command, oneshot::Sender<Response>)>),
    /// A status arrived, or the link ended.
    Status(Option<Message>),
    /// What is on its way on a device that takes its time has changed with no status to show it, a
    /// climb with it, or a write that waits for its answer has waited long enough.
    Moved,
    /// The device has said what a probe waits for, or has had its time to, or the link ended.
    Verdict(Result<CodeVerdict, BleError>),
}

/// How a wait between two discover-and-connect attempts ended.
pub(super) enum Idled {
    /// The wait ran out, so the next attempt is due.
    Elapsed,
    /// A command that says the device may be reachable now cut the wait short, so the caller
    /// makes its next attempt at once.
    Interrupted,
    /// The actor was asked to stop, or has nobody left to serve.
    Stop,
}

/// How one discover-and-connect attempt ended.
pub(super) enum AttemptEnd {
    /// The link is up.
    Connected,
    /// The attempt failed, with the reason to log.
    Failed(String),
    /// The actor was asked to stop while the attempt ran.
    Stop,
}

impl Actor {
    /// Discover and connect, waiting out a step of [`RETRY_SCHEDULE`] between attempts, until
    /// a link is up.
    ///
    /// Each attempt runs in its own task so the actor keeps answering commands throughout it
    /// (on a real adapter: a five-second scan, then a twenty-second connect deadline, so
    /// twenty-five in all, of which the deadline's own first three seconds are another scan).
    /// No read needs the link. Returns `false` when the actor should stop.
    pub(super) async fn ensure_connected(&mut self, rx: &mut Commands) -> bool {
        loop {
            if self.linked() {
                return true;
            }
            match self.attempt(rx).await {
                AttemptEnd::Stop => return false,
                AttemptEnd::Connected if std::mem::take(&mut self.drop_due) => {
                    self.release_for_adapter().await;
                    self.failures = 0;
                    self.clear_hint();
                }
                AttemptEnd::Connected => {
                    // A device that has neither shown the code works nor turned it away has said
                    // nothing of it yet: `serve_connected` reports a probe's end then.
                    let taken = self.session.as_ref().is_some_and(Session::code_accepted);
                    if locked(&self.info).refused || taken {
                        self.report_connected();
                    }
                    let burst: Vec<Message> =
                        self.state_of().heard_since_stale().cloned().collect();
                    // Whatever was written on the link before, this is where it left the device.
                    for m in &burst {
                        self.written.remove(&m.id);
                    }
                    self.record_state();
                    self.set_connected(true);
                    self.last_failure = None;
                    self.failures = 0;
                    self.clear_hint();
                    let device = self.name.clone();
                    self.publish(Event::Connection {
                        device,
                        connected: true,
                    });
                    log::info(&format!(
                        "{}: connected, profile {}",
                        self.name, self.profile.name
                    ));
                    return true;
                }
                // The attempt went through an adapter the daemon has left since: its failure says
                // nothing of the new one, which is tried at once.
                AttemptEnd::Failed(_) if std::mem::take(&mut self.drop_due) => {
                    self.failures = 0;
                    self.clear_hint();
                }
                AttemptEnd::Failed(message) => {
                    let heard = self.advert.is_some();
                    self.report_first(FirstAttempt::Failed { heard });
                    let wait =
                        RETRY_SCHEDULE[(self.failures as usize).min(RETRY_SCHEDULE.len() - 1)];
                    self.log_failure(&message, wait);
                    self.failures = self.failures.saturating_add(1);
                    if pointer_due(self.failures, &message) {
                        self.point_elsewhere(&message);
                    } else if svolder_ble::adapters::is_connect_deadline(&message) {
                        self.refresh_hint(&message);
                    } else {
                        // A refusal or an absent device says nothing of the adapter.
                        self.clear_hint();
                    }
                    self.set_next_attempt(Some(tokio::time::Instant::now() + wait));
                    match self.idle(rx, wait).await {
                        Idled::Stop => return false,
                        Idled::Elapsed => {}
                        // Something said the device may be reachable before the schedule
                        // expected it ([`Command::ends_the_wait`]): the attempt this loop
                        // makes next starts the schedule over.
                        Idled::Interrupted => {
                            self.failures = 0;
                            // A move to another adapter leaves what was said of the old one.
                            if self.drop_due {
                                self.clear_hint();
                            }
                        }
                    }
                }
            }
        }
    }

    /// Let go of the link because the daemon moved to another adapter, saying so once.
    async fn release_for_adapter(&mut self) {
        self.clear_hint();
        log::info(&format!(
            "{}: the adapter changed; connecting again through it",
            self.name
        ));
        self.close().await;
        let device = self.name.clone();
        self.publish(Event::Connection {
            device,
            connected: false,
        });
    }

    /// Where connects keep failing on an adapter and another one hears the device, say so: in
    /// the log, once per streak, and in the device's row (the adapter hint) until the streak
    /// ends. The scan runs on a task of its own, so the actor's own attempts and commands are
    /// not held for it. A transport with no adapter of its own (the fake) has nothing to point
    /// away from.
    fn point_elsewhere(&self, failure: &str) {
        let Some(failing) = self.transport.adapter().map(str::to_string) else {
            return;
        };
        let unit = self.config.udid.clone();
        let heard = {
            let failing = failing.clone();
            async move { better_for(&failing, &unit).await }
        };
        self.hint_when(failing, failure, heard);
    }

    /// Wait for `heard`, the adapter that hears the device better than `failing`, on a task of
    /// its own; when there is one, say so in the log and set the hint, unless the streak it is
    /// about ended meanwhile.
    pub(super) fn hint_when(
        &self,
        failing: String,
        failure: &str,
        heard: impl Future<Output = Option<Better>> + Send + 'static,
    ) {
        let name = self.name.clone();
        let (info, tries) = (Arc::clone(&self.info), self.failures);
        let (epoch, failure) = (locked(&info).hint_epoch, failure.to_string());
        tokio::spawn(async move {
            let Some(better) = heard.await else {
                return;
            };
            log::warn(&format!(
                "{name}: {}",
                svolder_ble::adapters::pointer_words(&failing, &name, &better)
            ));
            let (own_heard, own_dbm) = svolder_ipc::AdapterHint::own_from(better.own);
            let mut info = locked(&info);
            // A streak that ended while the adapters listened leaves nothing to point at.
            if info.hint_epoch == epoch {
                info.adapter_hint = Some(svolder_ipc::AdapterHint {
                    device: name,
                    failing,
                    own_heard,
                    own_dbm,
                    better: better.name,
                    better_dbm: better.rssi,
                    take: better.take,
                    failure,
                    tries,
                });
            }
        });
    }

    /// Keep the hint's count and failure words up to date while the same streak goes on.
    pub(super) fn refresh_hint(&self, message: &str) {
        if let Some(hint) = locked(&self.info).adapter_hint.as_mut() {
            hint.tries = hint.tries.max(self.failures);
            hint.failure = message.to_string();
        }
    }

    /// Take the adapter hint back: the streak it was about is over.
    pub(super) fn clear_hint(&self) {
        let mut info = locked(&self.info);
        info.adapter_hint = None;
        info.hint_epoch = info.hint_epoch.wrapping_add(1);
    }

    /// Say to a probe's caller that the link is up, and whether the device refused the code on it.
    fn report_connected(&mut self) {
        let refused = locked(&self.info).refused;
        self.report_first(FirstAttempt::Connected { refused });
    }

    /// Say how the first attempt ended, to a probe's caller, once.
    fn report_first(&mut self, end: FirstAttempt) {
        if let Some(first) = self.first_attempt.take() {
            let _ = first.send(end);
        }
    }

    /// Report a failed attempt, naming the wait before the next one: at `warn` the first time
    /// and whenever the reason changes, so a device that never appears is visible in a
    /// journal at the default level, and at `debug` for every repeat of the same reason, so a
    /// retry loop does not flood it. While the daemon runs without Bluetooth every failure is that
    /// one, which the daemon has said for all its devices, so each is at `debug`.
    pub(super) fn log_failure(&mut self, message: &str, wait: Duration) {
        let line = format!(
            "{}: connect failed: {message}; retrying in {} s",
            self.name,
            wait.as_secs()
        );
        if self.transport.missing().is_some() || self.last_failure.as_deref() == Some(message) {
            log::debug(&line);
            return;
        }
        log::warn(&line);
        self.last_failure = Some(message.to_string());
    }

    /// Read statuses and run commands while the link is up.
    ///
    /// Every arm of the `select!` is cancel-safe: `Receiver::recv` loses nothing when it is
    /// dropped, and `Session::recv` writes its queued replies and any refresh it owes the device
    /// and then awaits its notification stream; its own cancel-safety paragraph says what a drop
    /// in either step costs.
    /// Reconnection runs outside this loop, so a cancelled branch can never orphan a radio connection.
    ///
    /// A probe whose connect did not settle the code is told here how that ended: by the
    /// session's own judgement ([`Session::code_verdict`]), which waits as long as it gives an
    /// echo, or as a failure when the link is lost first. The statuses read meanwhile come out of
    /// `Session::recv` afterwards.
    /// Returns `false` when the actor should stop, `true` when the link dropped.
    pub(super) async fn serve_connected(&mut self, rx: &mut Commands) -> bool {
        let up = tokio::time::Instant::now();
        loop {
            let unanswered = self.first_attempt.is_some();
            let due = self.awaited_until();
            let woke = {
                let Some(session) = self.session.as_mut() else {
                    return true;
                };
                let paced = self.profile.pace != Pace::default();
                let climbs = async {
                    if self.climb.changed().await.is_err() {
                        // The writer is gone, and its climbs with it.
                        std::future::pending::<()>().await;
                    }
                };
                let heard = async {
                    match unanswered {
                        true => {
                            let deadline = up + session.config().set_timeout;
                            Woke::Verdict(session.code_verdict(deadline).await)
                        }
                        false => match session.listen().await {
                            Heard::Status(m) => Woke::Status(Some(m)),
                            Heard::Moved => Woke::Moved,
                            Heard::Lost => Woke::Status(None),
                        },
                    }
                };
                tokio::select! {
                    incoming = rx.recv() => Woke::Command(incoming),
                    heard = heard => heard,
                    () = climbs, if paced => Woke::Moved,
                    () = tokio::time::sleep_until(due.unwrap_or(up)), if due.is_some() => {
                        Woke::Moved
                    }
                }
            };
            match woke {
                Woke::Command(None) => return false,
                Woke::Command(Some((Command::Shutdown, reply))) => {
                    self.farewell = Some(reply);
                    return false;
                }
                Woke::Command(mut next) => {
                    while let Some((command, reply)) = next {
                        let response = self.run_command(command).await;
                        let _ = reply.send(response);
                        if std::mem::take(&mut self.drop_due) {
                            self.release_for_adapter().await;
                            return true;
                        }
                        if self.release_after_refusal().await {
                            return true;
                        }
                        next = match self.again.take() {
                            Some(again) => rx.first(again).await,
                            None => None,
                        };
                    }
                }
                Woke::Status(Some(m)) => {
                    self.read_back(&m);
                    self.publish_status(&m);
                    self.publish_turns();
                    self.follow_pace();
                    // A refresh a wake owed may have shown the code works, and a refusal ends
                    // what an earlier answer showed.
                    self.judge_passphrase();
                    if self.release_after_refusal().await {
                        return true;
                    }
                }
                Woke::Moved => {
                    self.refresh_feed();
                    self.publish_turns();
                    self.follow_pace();
                }
                Woke::Verdict(Ok(CodeVerdict::Silent)) => {
                    self.report_first(FirstAttempt::Failed { heard: true });
                }
                Woke::Verdict(Ok(CodeVerdict::Accepted | CodeVerdict::Refused)) => {
                    self.judge_passphrase();
                    if self.release_after_refusal().await {
                        return true;
                    }
                    self.report_connected();
                }
                Woke::Status(None) | Woke::Verdict(Err(_)) => {
                    self.report_first(FirstAttempt::Failed { heard: true });
                    self.set_connected(false);
                    let device = self.name.clone();
                    self.publish(Event::Connection {
                        device,
                        connected: false,
                    });
                    log::warn(&format!("{}: link lost", self.name));
                    return true;
                }
            }
        }
    }

    /// Wait out `delay`, answering commands as they arrive.
    ///
    /// Every command is answered here exactly as it is anywhere else with the link down: one
    /// that needs the link refused, a read from the last known state, a changed entry stored.
    /// What the answer is has nothing to do with whether the wait goes on —
    /// [`Command::ends_the_wait`] decides that, and a wait it ends is one whose next attempt
    /// is worth making now rather than at the end of a step that may be 30 seconds long.
    pub(super) async fn idle(&mut self, rx: &mut Commands, delay: Duration) -> Idled {
        let deadline = tokio::time::Instant::now() + delay;
        loop {
            tokio::select! {
                _ = tokio::time::sleep_until(deadline) => return Idled::Elapsed,
                incoming = rx.recv() => match incoming {
                    None => return Idled::Stop,
                    Some((Command::Shutdown, reply)) => {
                        self.farewell = Some(reply);
                        return Idled::Stop;
                    }
                    Some((command, reply)) => {
                        // Asked before the command is consumed, and against the entry the
                        // actor is still running: `run_command` is what adopts a new one.
                        let ends_the_wait = command.ends_the_wait(&self.config);
                        let response = self.run_command(command).await;
                        let _ = reply.send(response);
                        if ends_the_wait {
                            return Idled::Interrupted;
                        }
                    }
                },
            }
        }
    }

    /// True while the actor holds a link.
    pub(super) fn linked(&self) -> bool {
        self.session.as_ref().is_some_and(Session::is_connected)
    }

    /// Release the radio, so bluetoothd hands the device back.
    pub(super) async fn close(&mut self) {
        if let Some(session) = self.session.as_mut() {
            session.close().await;
        }
        self.set_connected(false);
        self.set_next_attempt(None);
    }
}

#[cfg(test)]
mod pointer_tests {
    use super::*;

    #[test]
    fn only_a_connect_deadline_at_the_streak_earns_the_pointer() {
        let deadline = "connection failed: no connection within 20s: le-connection-abort-by-local";
        assert!(pointer_due(POINTER_STREAK, deadline));
        assert!(!pointer_due(POINTER_STREAK - 1, deadline));
        assert!(!pointer_due(POINTER_STREAK + 1, deadline));
        assert!(!pointer_due(
            POINTER_STREAK,
            "device passphrase was rejected"
        ));
        assert!(!pointer_due(POINTER_STREAK, "no matching device found"));
    }
}
