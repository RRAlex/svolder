// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The questions a session asks for the firmware versions of a device's subsystems, one at a time.

use svolder_proto::function::{FIRMWARE_FAMILY, FIRMWARE_VERSION_QUERY};
use svolder_proto::{FunctionId, Message, Notification, Value, encode_command};
use tokio::time::Instant;

use super::Session;
use crate::error::BleError;

impl Session {
    /// Ask the device for the firmware version of the next subsystem the profile lists, one
    /// `210.2.<subsystem>` command, once its time has come: the config's `firmware_delay` after
    /// the point this first runs on a link, and as long after the report of the one before
    /// (`follow_firmware`), so a report that never arrives ends the chain there. Before that time
    /// this returns at once, and [`Session::recv`] wakes for it.
    ///
    /// The chain runs once per link. After a corrected code it waits until the device has proven
    /// that code ([`Session::code_accepted`]), so a correction the device refuses again asks
    /// nothing and spends nothing. A write that fails tears the link down and reports the
    /// transport's error.
    ///
    /// Cancel-safe: a subsystem counts as asked once its write has returned, so a call dropped
    /// during the write spacing before it sends nothing, and one dropped inside the link's own
    /// write can repeat that one write.
    pub(super) async fn ask_firmware(&mut self) -> Result<(), BleError> {
        if !self.firmware_askable() {
            return Ok(());
        }
        if self.firmware_asked.is_none() {
            self.firmware_asked = Some(0);
            if !self.profile.firmware_subsystems.is_empty() {
                self.firmware_next = Some(Instant::now() + self.config.firmware_delay);
            }
        }
        let Some(at) = self.firmware_next else {
            return Ok(());
        };
        if at > Instant::now() {
            return Ok(());
        }
        let asked = self.firmware_asked.unwrap_or(0);
        let Some(&sub) = self.profile.firmware_subsystems.get(asked) else {
            self.firmware_next = None;
            return Ok(());
        };
        let ask = Message::command(
            FunctionId::three(FIRMWARE_FAMILY, FIRMWARE_VERSION_QUERY, sub),
            Value::Data(vec![]),
        );
        let frame = encode_command(&ask, self.passphrase)?;
        self.write(&frame).await?;
        self.firmware_asked = Some(asked + 1);
        self.firmware_next = None;
        Ok(())
    }

    /// Whether the firmware ask may go on: there is a link, the device has not refused the code,
    /// and a code a correction lifted a refusal for has been proven.
    fn firmware_askable(&self) -> bool {
        self.link.is_some()
            && !self.state.passphrase_rejected()
            && (!self.firmware_needs_proof || self.code_accepted())
    }

    /// When [`Session::recv`] must wake to write the next firmware ask, if one is waiting for
    /// its time and may be sent.
    pub(super) fn firmware_wake(&self) -> Option<Instant> {
        self.firmware_next.filter(|_| self.firmware_askable())
    }

    /// Set the time of the next firmware ask when `n` carries the report of the subsystem asked
    /// last and one is left to ask.
    pub(super) fn follow_firmware(&mut self, n: &Notification) {
        let Some(asked) = self.firmware_asked.filter(|&asked| asked > 0) else {
            return;
        };
        if self.firmware_next.is_some() || asked >= self.profile.firmware_subsystems.len() {
            return;
        }
        let last = FunctionId::three(
            FIRMWARE_FAMILY,
            FIRMWARE_VERSION_QUERY,
            self.profile.firmware_subsystems[asked - 1],
        );
        if n.messages.iter().any(|m| m.id == last) {
            self.firmware_next = Some(Instant::now() + self.config.firmware_delay);
        }
    }
}
