// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What a certificate says of itself: its names, its first and last moment, and the fingerprint a
//! browser shows of it. Moments are seconds since 1970, before it when negative.

use std::net::{Ipv4Addr, Ipv6Addr};
use std::time::{SystemTime, UNIX_EPOCH};

use ring::digest;
use x509_parser::extensions::GeneralName;
use x509_parser::time::ASN1Time;

/// What a certificate says of itself.
pub(super) struct Facts {
    /// The names and addresses it lists.
    pub(super) names: Vec<String>,
    /// The first second it is good for.
    pub(super) from: i64,
    /// The last second it is good for.
    pub(super) until: i64,
    /// Its SHA-256, as browsers write it.
    pub(super) fingerprint: String,
}

/// The facts of the certificate `der`; `None` when it does not parse.
pub(super) fn read(der: &[u8]) -> Option<Facts> {
    let (_, certificate) = x509_parser::parse_x509_certificate(der).ok()?;
    let listed = certificate.subject_alternative_name().ok()?;
    let names = listed.map_or(Vec::new(), |listed| {
        listed.value.general_names.iter().filter_map(name).collect()
    });
    Some(Facts {
        names,
        from: certificate.validity().not_before.timestamp(),
        until: certificate.validity().not_after.timestamp(),
        fingerprint: fingerprint(der),
    })
}

/// One name of a certificate as text; `None` for a kind no browser looks at (a mail address), an
/// address of a wrong length, or a name with a character that is not to be printed.
fn name(name: &GeneralName<'_>) -> Option<String> {
    match name {
        GeneralName::DNSName(name) => name
            .chars()
            .all(|c| c.is_ascii_graphic())
            .then(|| name.to_string()),
        GeneralName::IPAddress(bytes) => match bytes.len() {
            4 => <[u8; 4]>::try_from(*bytes)
                .ok()
                .map(|bytes| Ipv4Addr::from(bytes).to_string()),
            _ => <[u8; 16]>::try_from(*bytes)
                .ok()
                .map(|bytes| Ipv6Addr::from(bytes).to_string()),
        },
        _ => None,
    }
}

/// The SHA-256 of `der`: 32 bytes in capital hex, a colon between them.
fn fingerprint(der: &[u8]) -> String {
    digest::digest(&digest::SHA256, der)
        .as_ref()
        .iter()
        .map(|byte| format!("{byte:02X}"))
        .collect::<Vec<_>>()
        .join(":")
}

/// `at` in seconds since 1970.
pub(super) fn seconds(at: SystemTime) -> i64 {
    let whole = |time: std::time::Duration| i64::try_from(time.as_secs()).unwrap_or(i64::MAX);
    match at.duration_since(UNIX_EPOCH) {
        Ok(since) => whole(since),
        Err(before) => -whole(before.duration()),
    }
}

/// The day of `seconds` in UTC, as `YYYY-MM-DD`.
pub(super) fn day(seconds: i64) -> String {
    match ASN1Time::from_timestamp(seconds) {
        Ok(time) => time.to_datetime().date().to_string(),
        Err(_) => "a day no calendar has".to_string(),
    }
}
