// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! - `memory`: the authority's key is nowhere in this process once a set is made.
//! - `names`: which names a certificate of svolder's lists.
//! - `own`: the set svolder makes, keeps, replaces and deletes.
//! - `person`: the person's own certificate and key.
//! - `secrets`: no message, note, log line or debug text holds a byte of a key.

use std::sync::mpsc;
use std::time::{Duration, UNIX_EPOCH};

use rustls::pki_types::pem::PemObject;
use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};

use super::*;

mod memory;
mod names;
mod own;
mod person;
mod secrets;

/// The turn at svolder's own files, taken from everybody else until it is dropped.
pub(crate) struct AtTheFiles {
    _turn: std::sync::MutexGuard<'static, ()>,
}

/// Take [`AtTheFiles`], for a test of what waits for it. Every test's files wait then, so it is held
/// for moments.
pub(crate) fn at_the_files() -> AtTheFiles {
    AtTheFiles {
        _turn: locked(&OWN_FILES),
    }
}

/// A P-384 key made for the test, as DER.
fn key() -> Vec<u8> {
    ring::signature::EcdsaKeyPair::generate_pkcs8(
        &ring::signature::ECDSA_P384_SHA384_ASN1_SIGNING,
        &ring::rand::SystemRandom::new(),
    )
    .expect("a key")
    .as_ref()
    .to_vec()
}

/// `key` with `certificate` beside it, which is not looked at.
fn certified(key: &[u8], certificate: &[u8]) -> Arc<CertifiedKey> {
    let key = PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(key.to_vec()));
    let key = rustls::crypto::aws_lc_rs::sign::any_supported_type(&key).expect("a usable key");
    let certificate = CertificateDer::from(certificate.to_vec());
    Arc::new(CertifiedKey::new(vec![certificate], key))
}

/// A pair with a key of its own and a certificate no client would take: for what a loop does with
/// a pair before a handshake.
pub(crate) fn pair() -> Arc<Pair> {
    Arc::new(Pair {
        normal: certified(&key(), b"normal"),
        quantum_proof: None,
    })
}

/// Certificates that show `pair` as a set of svolder's in a directory that does not exist.
fn showing(pair: Arc<Pair>) -> Certificates {
    Certificates {
        shown: watch::channel(pair).0,
        known: Mutex::new(Known {
            source: CertificateSource::Svolder,
            facts: Facts {
                names: vec!["localhost".to_string()],
                from: 0,
                until: BUILT + LIFE,
                fingerprint: "AB:01".to_string(),
            },
            quantum_proof: None,
            authority: None,
            lasting: None,
            trouble: None,
            life: None,
        }),
        from: Origin::Own(Box::new(Own {
            dir: PathBuf::from("/nonexistent/svolder"),
            web: WebConfig::default(),
        })),
        looking: Mutex::new(()),
        stop: CancellationToken::new(),
    }
}

/// A moment at which the clock is right: ten days after this build.
const TODAY: i64 = BUILT + 10 * DAY;

/// `seconds` since 1970 as a clock gives them.
fn at(seconds: i64) -> SystemTime {
    UNIX_EPOCH + Duration::from_secs(seconds.try_into().expect("after 1970"))
}

/// A directory of one test's own, gone when the test is done.
struct Dir(PathBuf);

impl Dir {
    /// The directory of the test called `name`, empty.
    fn new(name: &str) -> Dir {
        let path =
            std::env::temp_dir().join(format!("svolderd-https-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&path);
        std::fs::create_dir_all(&path).expect("a directory");
        Dir(path)
    }
}

impl std::ops::Deref for Dir {
    type Target = Path;
    fn deref(&self) -> &Path {
        &self.0
    }
}

impl Drop for Dir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// [`Certificates::open`] on `web` at `now`, for an https that stays on.
fn open(web: &WebConfig, dir: &Path, now: i64) -> Result<Certificates, String> {
    Certificates::open(web, dir, at(now), &CancellationToken::new())
}

/// What `work` gives on a thread of its own. When it is not done after ten seconds, `let_go` ends
/// what it waits for and the test fails, where it would else never end.
fn without_waiting<T: Send>(work: impl FnOnce() -> T + Send, let_go: impl FnOnce()) -> T {
    std::thread::scope(|threads| {
        let (done, answer) = mpsc::channel();
        threads.spawn(move || done.send(work()));
        match answer.recv_timeout(Duration::from_secs(10)) {
            Ok(answer) => answer,
            Err(_) => {
                let_go();
                panic!("it waits");
            }
        }
    })
}

/// The SHA-256 of `bytes`, by which a test compares files: a comparison that fails prints what it
/// compares, and that is never to be a key.
fn print(bytes: &[u8]) -> Vec<u8> {
    ring::digest::digest(&ring::digest::SHA256, bytes)
        .as_ref()
        .to_vec()
}

/// Why `answer` is none. One that is there is not printed: it may hold what it should not.
fn refusal<T>(answer: Result<T, String>) -> String {
    answer.err().expect("a refusal")
}

/// The one note there is.
fn only_note(certificates: &Certificates) -> String {
    let notes = certificates.info().notes;
    assert_eq!(notes.len(), 1, "{notes:?}");
    notes[0].clone()
}

/// The names of the files in `dir`.
fn files(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .expect("the directory")
        .map(|entry| {
            entry
                .expect("an entry")
                .file_name()
                .into_string()
                .expect("a name")
        })
        .collect();
    names.sort();
    names
}

/// A pair that takes the place of the one shown reaches a loop that already follows it, as another
/// pair; a connection that took the earlier one keeps it. Once the certificates are gone the last
/// pair is still there to read.
#[test]
fn a_swapped_pair_reaches_who_follows_the_one_shown() {
    let first = pair();
    let certificates = showing(Arc::clone(&first));
    let mut shown = certificates.shown();
    let kept = Arc::clone(&shown.borrow_and_update());
    assert!(Arc::ptr_eq(&kept, &first));
    let second = pair();
    certificates.shown.send_replace(Arc::clone(&second));
    assert!(shown.has_changed().expect("the certificates are there"));
    assert!(Arc::ptr_eq(&shown.borrow(), &second));
    assert!(Arc::ptr_eq(&kept, &first), "a taken pair stays");
    assert_eq!(certificates.info().fingerprints.normal, "AB:01");
    drop(certificates);
    assert!(Arc::ptr_eq(&shown.borrow(), &second));
}

/// The debug text of a pair says that it is one and holds nothing of its key or certificate.
#[test]
fn a_pairs_debug_text_holds_nothing_of_the_key() {
    let key = key();
    let with = |quantum_proof| {
        let pair = Pair {
            normal: certified(&key, b"normal"),
            quantum_proof,
        };
        format!("{pair:?}")
    };
    assert_eq!(with(None), "Pair { quantum_proof: false, .. }");
    assert_eq!(
        with(Some(certified(&key, b"quantum"))),
        "Pair { quantum_proof: true, .. }"
    );
}

/// A deletion waits for the maker that is at the files and takes the whole of its set; a maker of
/// the same https whose turn comes once that has closed writes nothing. A deleted key is therefore
/// never on the disk again.
#[test]
fn a_deleted_set_does_not_come_back() {
    let dir = Dir::new("alone");
    let stop = CancellationToken::new();
    let write = |name: &str| std::fs::write(dir.join(name), b"x").map_err(|e| e.to_string());
    let (first_at_it, at_it) = mpsc::channel();
    let (go_on, may_go_on) = mpsc::channel::<()>();
    let (second_asks, asks) = mpsc::channel();
    std::thread::scope(|threads| {
        let first = threads.spawn(|| {
            let (first_at_it, may_go_on) = (first_at_it, may_go_on);
            alone(&stop, || {
                write("key")?;
                first_at_it.send(()).expect("the test listens");
                may_go_on.recv().expect("the test answers");
                write("certificate")
            })
        });
        at_it.recv().expect("the first maker is at the files");
        let second = threads.spawn(|| {
            let second_asks = second_asks;
            second_asks.send(()).expect("the test listens");
            alone(&stop, || write("key-of-the-second"))
        });
        asks.recv().expect("the second maker asks");
        // Long enough for a maker that does not wait to be done, or to have looked too early.
        std::thread::sleep(Duration::from_millis(100));
        let while_the_first_is_at_it = files(&dir);
        stop.cancel();
        let forgotten = threads.spawn(|| {
            alone(&CancellationToken::new(), || {
                let found = files(&dir);
                for name in &found {
                    std::fs::remove_file(dir.join(name)).map_err(|e| e.to_string())?;
                }
                Ok(found)
            })
        });
        go_on.send(()).expect("the first maker waits");
        assert_eq!(first.join().expect("the first maker"), Ok(()));
        // Judged with the first maker let go: a failure before that would wait for it for good.
        assert_eq!(while_the_first_is_at_it, ["key"], "the second maker waits");
        assert_eq!(
            forgotten.join().expect("the deletion"),
            Ok(vec!["certificate".to_string(), "key".to_string()]),
            "a set is deleted whole"
        );
        assert_eq!(
            second.join().expect("the second maker"),
            Err(CLOSED.to_string())
        );
    });
    assert!(files(&dir).is_empty(), "{:?}", files(&dir));
}

/// Each call that writes goes by the stop it is given: once that is cancelled the answer says so,
/// whatever else would have kept it from its work.
#[test]
fn a_call_for_an_https_that_has_closed_says_so() {
    let stop = CancellationToken::new();
    stop.cancel();
    let nowhere = Path::new("/nonexistent/svolder");
    let closed = Err(CLOSED.to_string());
    let opened = Certificates::open(&WebConfig::default(), nowhere, SystemTime::now(), &stop);
    assert_eq!(opened.map(|_| ()), closed);
    let certificates = showing(pair());
    certificates.stop.cancel();
    assert_eq!(certificates.renew(SystemTime::now()), closed);
    assert_eq!(forget(nowhere, &stop), closed);
}
