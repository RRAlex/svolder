// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The person's own certificate and key, from the two files `[web] https_certificate` and
//! `https_key` name. They are only read. A file is spoken of by its setting and not by its path:
//! a key pasted in place of the path would else stand in a message.

use std::path::PathBuf;

use svolder_ipc::config::WebConfig;

use super::pem::{self, Unfit};
use super::{Found, facts};

/// Where the person's own certificate and key are.
pub(super) struct Files {
    certificate: PathBuf,
    key: PathBuf,
}

impl Files {
    /// The files `web` names, if it names them.
    pub(super) fn named(web: &WebConfig) -> Option<Files> {
        let (certificate, key) = web.https_certificate.as_ref().zip(web.https_key.as_ref())?;
        Some(Files {
            certificate: certificate.into(),
            key: key.into(),
        })
    }

    /// The pair as the two files hold it, or why it cannot be used.
    pub(super) fn read(&self) -> Result<Found, String> {
        let unread =
            |key: &str, e: std::io::Error| format!("the file {key} names cannot be read: {e}");
        let certificate =
            pem::read(&self.certificate).map_err(|e| unread("https_certificate", e))?;
        let key = pem::read(&self.key).map_err(|e| unread("https_key", e))?;
        if key.mode & 0o007 != 0 {
            return Err(format!(
                "everyone on this computer can get at the key https_key names (mode {:04o}): \
                 `chmod o= FILE` closes it",
                key.mode
            ));
        }
        let no_certificate = "the file https_certificate names holds no usable certificate (PEM)";
        let chain = pem::certificates(&certificate.bytes).ok_or(no_certificate)?;
        let facts = facts::read(&chain[0]).ok_or(no_certificate)?;
        let no_key = "the file https_key names holds no usable private key (PEM, with no \
                      passphrase)";
        let pair =
            pem::pair(chain, pem::key(&key.bytes).ok_or(no_key)?).map_err(|unfit| match unfit {
                Unfit::Key => no_key,
                Unfit::Certificate => no_certificate,
                Unfit::Mismatch => {
                    "the key https_key names does not belong to the first certificate of the file \
                     https_certificate names"
                }
            })?;
        let note = (key.mode & 0o070 != 0).then(|| {
            format!(
                "your certificate's key is open to its file's group (mode {:04o})",
                key.mode
            )
        });
        Ok(Found::of_the_person(pair, facts, note))
    }
}
