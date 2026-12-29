// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The response codes and words the device actor answers with: the code each link failure maps
//! to, and the answers for a refused request, a device with no tone control and a missing link.
//!
//! The actor builds its answers here so every command speaks with the same codes, which the
//! CLI turns into its exit codes.

use svolder_ble::BleError;
use svolder_ipc::{CODE_LINK, CODE_NOT_FOUND, CODE_TIMEOUT, CODE_USAGE, Reason, Response};
use svolder_profiles::ProfileError;

/// The exit code the CLI maps each link failure to, as a response code.
pub fn code_for(err: &BleError) -> u8 {
    match err {
        BleError::NotFound => CODE_NOT_FOUND,
        BleError::Connection(_)
        | BleError::Bootloader
        | BleError::PassphraseRejected
        | BleError::Adapter(_) => CODE_LINK,
        BleError::Timeout(_)
        | BleError::Unconfirmed { .. }
        | BleError::NotSent(_)
        | BleError::Overtaken
        | BleError::Outdated
        | BleError::Unread
        | BleError::Unheard => CODE_TIMEOUT,
        BleError::Proto(_) | BleError::Profile(_) => CODE_USAGE,
    }
}

/// One link failure as a response.
pub(crate) fn error_for(err: &BleError) -> Response {
    Response::error(code_for(err), err.to_string())
}

/// Whether `response` says that a step was not written, since the device has said more than what it was
/// worked out from ([`BleError::Outdated`]).
pub(crate) fn outdated(response: &Response) -> bool {
    matches!(response, Response::Error { message, .. } if *message == BleError::Outdated.to_string())
}

/// A request turned away before any frame was built, carrying the code and words the
/// response reports. Kept small so a `Result` that fails is not dominated by its error.
#[derive(Debug)]
pub struct Refused {
    /// The response code this refusal reports.
    pub code: u8,
    /// What to tell the front end.
    pub message: String,
}

impl From<Refused> for Response {
    fn from(refused: Refused) -> Response {
        Response::error(refused.code, refused.message)
    }
}

/// A request the daemon could not make sense of.
pub fn usage(message: impl Into<String>) -> Refused {
    Refused {
        code: CODE_USAGE,
        message: message.into(),
    }
}

/// A request the daemon could not make sense of, as a response.
pub(super) fn usage_error(message: &str) -> Response {
    usage(message).into()
}

/// The answer for a device whose profile describes no tone control, in the profile crate's words.
pub(super) fn no_eq() -> Response {
    usage(ProfileError::NoEq.to_string()).into()
}

/// The answer for anything that needs a device while the daemon runs without Bluetooth, for the
/// reason `why`.
pub fn without_bluetooth(why: &str) -> Response {
    Response::error(CODE_LINK, svolder_ipc::no_bluetooth(why)).with_reason(Reason::NoBluetooth)
}

/// The answer for anything that would need a link the actor does not have.
pub(crate) fn not_connected() -> Response {
    Response::error(CODE_LINK, svolder_ipc::NOT_CONNECTED).with_reason(Reason::NotConnected)
}
