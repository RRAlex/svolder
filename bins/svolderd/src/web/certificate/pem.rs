// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Certificates and keys out of PEM files, and a certificate back into one. What a reader of PEM
//! says of a text it cannot take repeats the line it stopped at, which may be of a key: no such
//! words leave this module, only that there is nothing to be had.

use std::io::Read;
use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
use std::path::Path;
use std::sync::Arc;

use ::pem::{EncodeConfig, LineEnding, Pem};
use rustls::crypto::{CryptoProvider, aws_lc_rs};
use rustls::pki_types::pem::PemObject;
use rustls::pki_types::{CertificateDer, PrivateKeyDer};
use rustls::sign::CertifiedKey;

/// The most of a file that is read: a certificate with a long chain has some ten thousand bytes.
const MAX_FILE_BYTES: u64 = 256 * 1024;

/// A file as it was read.
pub(super) struct Text {
    pub(super) bytes: Vec<u8>,
    /// Its permission bits.
    pub(super) mode: u32,
}

/// The file at `path`, whose error names neither the path nor anything the file holds. A named pipe
/// does not hold the caller: it is opened without waiting for a writer, and refused.
pub(super) fn read(path: &Path) -> std::io::Result<Text> {
    let file = std::fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NONBLOCK)
        .open(path)?;
    let meta = file.metadata()?;
    if !meta.is_file() {
        return Err(std::io::Error::other("it is not a file"));
    }
    if meta.len() > MAX_FILE_BYTES {
        return Err(std::io::Error::other(format!(
            "it is larger than {MAX_FILE_BYTES} bytes"
        )));
    }
    let mut bytes = Vec::new();
    file.take(MAX_FILE_BYTES).read_to_end(&mut bytes)?;
    Ok(Text {
        bytes,
        mode: meta.permissions().mode() & 0o777,
    })
}

/// The certificates in `text`, in their order; `None` when there is none or one is damaged.
pub(super) fn certificates(text: &[u8]) -> Option<Vec<CertificateDer<'static>>> {
    let found: Vec<_> = CertificateDer::pem_slice_iter(text)
        .collect::<Result<_, _>>()
        .ok()?;
    (!found.is_empty()).then_some(found)
}

/// `certificate` as a PEM file of its own, which holds nothing else.
pub(super) fn text(certificate: &CertificateDer<'_>) -> String {
    let lines = EncodeConfig::new().set_line_ending(LineEnding::LF);
    ::pem::encode_config(&Pem::new("CERTIFICATE", certificate.to_vec()), lines)
}

/// The first private key in `text`; `None` when there is none, it is damaged, or a passphrase locks
/// it.
pub(super) fn key(text: &[u8]) -> Option<PrivateKeyDer<'static>> {
    PrivateKeyDer::from_pem_slice(text).ok()
}

/// Why a certificate and a key make no pair.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Unfit {
    /// The key is of a kind svolder cannot use, or damaged.
    Key,
    /// The certificate cannot be used for a server.
    Certificate,
    /// The key belongs to another certificate.
    Mismatch,
}

/// `chain`, whose first certificate is this server's, with the `key` that belongs to it.
pub(super) fn pair(
    chain: Vec<CertificateDer<'static>>,
    key: PrivateKeyDer<'static>,
) -> Result<Arc<CertifiedKey>, Unfit> {
    CertifiedKey::from_der(chain, key, &provider())
        .map(Arc::new)
        .map_err(|e| match e {
            rustls::Error::InconsistentKeys(_) => Unfit::Mismatch,
            rustls::Error::InvalidCertificate(_) => Unfit::Certificate,
            _ => Unfit::Key,
        })
}

/// The algorithms keys and certificates are read with, the ones the page is served with.
pub(super) fn provider() -> Arc<CryptoProvider> {
    Arc::new(aws_lc_rs::default_provider())
}
