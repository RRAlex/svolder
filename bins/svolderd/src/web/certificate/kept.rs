// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The set svolder keeps in its state directory: reading it back whole, writing it and deleting it.
//! Every function here is called with the turn at these files held ([`super::alone`]).

use std::io::{ErrorKind, Write};
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use ring::signature::{ECDSA_P384_SHA384_ASN1, UnparsedPublicKey};
use rustls::RootCertStore;
use rustls::client::WebPkiServerVerifier;
use rustls::client::danger::ServerCertVerifier;
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::sign::CertifiedKey;

use super::facts::{self, Facts};
use super::pem::{self, Unfit};

const AUTHORITY: &str = "web-authority.pem";
const KEY: &str = "web-key.pem";
const CERTIFICATE: &str = "web-certificate.pem";
const QUANTUM_KEY: &str = "web-key-quantum.pem";
const QUANTUM_CERTIFICATE: &str = "web-certificate-quantum.pem";

/// Every file of a set.
pub(super) const FILES: [&str; 5] = [
    AUTHORITY,
    KEY,
    CERTIFICATE,
    QUANTUM_KEY,
    QUANTUM_CERTIFICATE,
];

/// The texts of a set's files. It holds keys, so it has no debug text.
pub(super) struct Texts {
    pub(super) authority: Vec<u8>,
    pub(super) key: Vec<u8>,
    pub(super) certificate: Vec<u8>,
    pub(super) quantum_key: Vec<u8>,
    pub(super) quantum_certificate: Vec<u8>,
}

impl Texts {
    /// Each file's name and text.
    fn files(&self) -> [(&'static str, &[u8]); 5] {
        [
            (AUTHORITY, &self.authority),
            (KEY, &self.key),
            (CERTIFICATE, &self.certificate),
            (QUANTUM_KEY, &self.quantum_key),
            (QUANTUM_CERTIFICATE, &self.quantum_certificate),
        ]
    }
}

/// A whole set: each key is its certificate's, the authority signed both certificates, and its own
/// certificate is as it was signed.
pub(super) struct Set {
    pub(super) normal: Arc<CertifiedKey>,
    pub(super) quantum_proof: Arc<CertifiedKey>,
    /// What the normal certificate says of itself; the other says the same but for its fingerprint.
    pub(super) facts: Facts,
    pub(super) quantum_fingerprint: String,
    /// The authority's certificate alone, as PEM.
    pub(super) authority: String,
}

impl Set {
    /// The set `texts` make, or what is wrong with them.
    pub(super) fn of(texts: &Texts) -> Result<Set, String> {
        let authority = one_certificate(AUTHORITY, &texts.authority)?;
        if !signed_itself(&authority) {
            return Err(format!("{AUTHORITY} is damaged"));
        }
        let one = |key: (&str, &[u8]), certificate: (&str, &[u8])| {
            let (key_name, name) = (key.0, certificate.0);
            let der = one_certificate(name, certificate.1)?;
            let facts = facts::read(&der).ok_or(format!("{name} is damaged"))?;
            let key = pem::key(key.1).ok_or(format!("{key_name} is damaged"))?;
            let pair = pem::pair(vec![der.clone()], key).map_err(|unfit| match unfit {
                Unfit::Key => format!("{key_name} is damaged"),
                Unfit::Certificate => format!("{name} is damaged"),
                Unfit::Mismatch => format!("{key_name} is not the key of {name}"),
            })?;
            match vouches(&authority, &der, facts.from) {
                true => Ok((pair, facts)),
                false => Err(format!("{AUTHORITY} did not sign {name}")),
            }
        };
        let (normal, mut facts) = one((KEY, &texts.key), (CERTIFICATE, &texts.certificate))?;
        let (quantum_proof, quantum) = one(
            (QUANTUM_KEY, &texts.quantum_key),
            (QUANTUM_CERTIFICATE, &texts.quantum_certificate),
        )?;
        facts.until = facts.until.min(quantum.until);
        Ok(Set {
            normal,
            quantum_proof,
            facts,
            quantum_fingerprint: quantum.fingerprint,
            authority: pem::text(&authority),
        })
    }
}

/// The certificate in `text`, the file `name`'s.
fn one_certificate(name: &str, text: &[u8]) -> Result<CertificateDer<'static>, String> {
    pem::certificates(text)
        .and_then(|found| found.into_iter().next())
        .ok_or(format!("{name} is damaged"))
}

/// Whether the authority's `certificate` is as its own key signed it. [`vouches`] does not look: who
/// judges what an authority signed takes its name, its key and its constraints as they stand, while
/// a phone that is told to trust it looks at all of it.
fn signed_itself(certificate: &[u8]) -> bool {
    let Ok((_, read)) = x509_parser::parse_x509_certificate(certificate) else {
        return false;
    };
    let signed = &read.tbs_certificate;
    let key = &signed.subject_pki.subject_public_key.data;
    UnparsedPublicKey::new(&ECDSA_P384_SHA384_ASN1, key)
        .verify(signed.as_ref(), &read.signature_value.data)
        .is_ok()
}

/// Whether `authority` signed `certificate` and may vouch for the names in it, as a client judges
/// it at the second `at`.
fn vouches(authority: &CertificateDer<'static>, certificate: &CertificateDer<'_>, at: i64) -> bool {
    let mut roots = RootCertStore::empty();
    if roots.add(authority.clone()).is_err() {
        return false;
    }
    let judge =
        WebPkiServerVerifier::builder_with_provider(Arc::new(roots), pem::provider()).build();
    let (Ok(judge), Ok(name)) = (judge, ServerName::try_from("localhost")) else {
        return false;
    };
    let at = UnixTime::since_unix_epoch(Duration::from_secs(at.try_into().unwrap_or(0)));
    judge
        .verify_server_cert(certificate, &[], &name, &[], at)
        .is_ok()
}

/// Why a directory gives no set.
#[derive(Debug)]
pub(super) enum Absent {
    /// Not one file of a set is there.
    Nothing,
    /// There are files of a set, and this is what is wrong with them.
    Damaged(String),
}

/// The set in `dir`. A key that others could have read is as good as none: whoever has a copy can
/// pose as this computer.
pub(super) fn read(dir: &Path) -> Result<Set, Absent> {
    if FILES
        .iter()
        .all(|name| std::fs::symlink_metadata(dir.join(name)).is_err_and(|e| missing(&e)))
    {
        return Err(Absent::Nothing);
    }
    let text = |name: &str| match pem::read(&dir.join(name)) {
        Ok(text) if text.mode & 0o077 != 0 && (name == KEY || name == QUANTUM_KEY) => {
            Err(Absent::Damaged(format!(
                "others on this computer could read {name}, mode {:04o}",
                text.mode
            )))
        }
        Ok(text) => Ok(text.bytes),
        Err(e) if missing(&e) => Err(Absent::Damaged(format!("{name} is missing"))),
        Err(e) => Err(Absent::Damaged(format!("{name} cannot be read: {e}"))),
    };
    let texts = Texts {
        authority: text(AUTHORITY)?,
        key: text(KEY)?,
        certificate: text(CERTIFICATE)?,
        quantum_key: text(QUANTUM_KEY)?,
        quantum_certificate: text(QUANTUM_CERTIFICATE)?,
    };
    Set::of(&texts).map_err(Absent::Damaged)
}

/// The names in the two server certificates in `dir`, those of one that cannot be read left out.
/// The rest of the set may be damaged or gone.
pub(super) fn names(dir: &Path) -> Vec<String> {
    [CERTIFICATE, QUANTUM_CERTIFICATE]
        .into_iter()
        .filter_map(|name| {
            let text = pem::read(&dir.join(name)).ok()?;
            facts::read(&one_certificate(name, &text.bytes).ok()?)
        })
        .flat_map(|facts| facts.names)
        .collect()
}

/// Whether `e` says that there is no such file.
fn missing(e: &std::io::Error) -> bool {
    e.kind() == ErrorKind::NotFound
}

/// Put `texts` in `dir` in place of the set there, making the directory (0700) when needed. Each
/// file is written whole to a temporary one (0600) before the first is renamed into place, so a
/// disk that is full leaves the set that is there. What a crash left of an earlier attempt goes
/// first: its writer may have had this process's id, and so this one's names, as in a container,
/// where svolderd always has the same.
pub(super) fn write(dir: &Path, texts: &Texts) -> Result<(), String> {
    let refused = |name: &str, e| format!("{} cannot be written: {e}", dir.join(name).display());
    std::fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(dir)
        .map_err(|e| format!("{} cannot be made: {e}", dir.display()))?;
    let written = delete_temporary(dir).and_then(|()| {
        for (name, text) in texts.files() {
            write_new(&temporary(dir, name), text).map_err(|e| refused(name, e))?;
        }
        for name in FILES {
            put(&temporary(dir, name), &dir.join(name)).map_err(|e| refused(name, e))?;
        }
        // The names go down to the disk too; a set that a power cut leaves in part is made anew.
        let _ = std::fs::File::open(dir).and_then(|dir| dir.sync_all());
        Ok(())
    });
    if written.is_err() {
        let _ = delete_temporary(dir);
    }
    written
}

/// Write `text` to a new file at `path` that its owner alone can read, down to the disk.
fn write_new(path: &Path, text: &[u8]) -> std::io::Result<()> {
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)?;
    file.write_all(text)?;
    file.sync_all()
}

/// Rename the file `from` to `to`, in place of the file there or of an empty directory, which a
/// container's mount of a file that is missing leaves.
fn put(from: &Path, to: &Path) -> std::io::Result<()> {
    match std::fs::rename(from, to) {
        Err(e) if e.kind() == ErrorKind::IsADirectory => {
            std::fs::remove_dir(to)?;
            std::fs::rename(from, to)
        }
        done => done,
    }
}

/// Where the file `name` of `dir` is written before it is renamed into place.
fn temporary(dir: &Path, name: &str) -> PathBuf {
    dir.join(format!(".{name}.{}.tmp", std::process::id()))
}

/// Delete the set in `dir` and every temporary file of one. A file that cannot be deleted does not
/// keep the others; the error names the first.
pub(super) fn delete(dir: &Path) -> Result<(), String> {
    let mut done = Ok(());
    for name in FILES {
        done = done.and(remove(&dir.join(name)));
    }
    done.and(delete_temporary(dir))
}

/// Delete the temporary files of a set in `dir`, whichever process left them.
fn delete_temporary(dir: &Path) -> Result<(), String> {
    let unread = |e: std::io::Error| format!("{} cannot be read: {e}", dir.display());
    let entries = match std::fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(unread(e)),
    };
    let mut done = Ok(());
    for entry in entries {
        let entry = entry.map_err(unread)?;
        let file = entry.file_type().is_ok_and(|kind| !kind.is_dir());
        if file && entry.file_name().to_str().is_some_and(is_temporary) {
            done = done.and(remove(&entry.path()));
        }
    }
    done
}

/// Whether [`temporary`] gives a file of a set this name in some process.
fn is_temporary(name: &str) -> bool {
    let process = name
        .strip_prefix('.')
        .and_then(|name| name.strip_suffix(".tmp"))
        .and_then(|name| name.rsplit_once('.'));
    process.is_some_and(|(name, process)| {
        FILES.contains(&name) && process.bytes().all(|b| b.is_ascii_digit())
    })
}

/// Delete the file at `path`; one that is not there is as good as deleted.
fn remove(path: &Path) -> Result<(), String> {
    match std::fs::remove_file(path) {
        Err(e) if e.kind() != ErrorKind::NotFound => {
            Err(format!("{} cannot be deleted: {e}", path.display()))
        }
        _ => Ok(()),
    }
}
