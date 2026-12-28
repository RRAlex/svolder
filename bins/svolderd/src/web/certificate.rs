// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The certificate the web UI shows over https: the person's own, read from the two files `[web]`
//! names, or one svolder makes and keeps in its state directory.
//!
//! What https shows at one moment is a [`Pair`]. [`Certificates`] holds the one shown now and is
//! the only one to replace it; the accept loop holds the other end ([`Shown`]) and looks at it for
//! each connection it accepts. A swap is therefore one send: it closes no connection and touches
//! no open stream.
//!
//! A private key leaves this module inside a [`CertifiedKey`] alone, which signs and does not give
//! the key back. No error, note, log line or debug text of the module carries a byte of one. The
//! person's own files are only read. Nothing here runs, reads or writes while https is off, but for
//! [`forget`] and [`authority`], which a person asks for.
//!
//! - `facts`: what a certificate says of itself: names, first and last day, fingerprint.
//! - `files`: the person's own certificate and key.
//! - `kept`: svolder's own set on the disk: read back whole, written, deleted.
//! - `making`: making a set.
//! - `names`: the names and addresses a set is for.
//! - `pem`: certificates and keys out of PEM files.
//!
//! # Who may touch svolder's own files, and when
//!
//! A set of svolder's own is several files: a certificate and a key for each kind of browser, and
//! the authority that signed them. Each is written to a temporary file and renamed into place, so a
//! set is whole only once the last one is there.
//!
//! - **One at a time.** Making, reading, swapping and deleting a set runs in [`alone`] from its first
//!   file to its last, the swap of the pair shown included. The lock is the process's own and not one
//!   [`Certificates`]'s, since work here outlives the wait for it: a thread that blocks cannot be
//!   stopped, so an earlier https can still be at the files when the next one opens.
//! - **Only while it is wanted.** Each call that may write is given the stop of the https it works
//!   for, and [`alone`] looks at it once the lock is held. Work whose turn comes after that writes
//!   nothing, so no key returns to the disk after [`forget`]. The web UI cancels the stop when https
//!   closes, and also when it gives up waiting for [`Certificates::open`].
//! - **A damaged set is made anew.** A set that lacks a file, has one that cannot be read or does not
//!   parse, a key that is not its certificate's or a certificate the authority beside it did not sign
//!   is no set: the next one takes its place, with a note that says so and that browsers ask once
//!   more. A crash between two renames therefore never keeps https from opening.
//! - **The person's own two files** are read without that lock: a mount that hangs would hold it for
//!   good. Two looks at them take turns of their own, so the later read is the one shown.
//!
//! The time is always given (`now`), never read here. Every function but [`Certificates::shown`],
//! [`Certificates::info`] and [`Certificates::authority`] may block on the disk or on the lock, so
//! it is called off the runtime's workers ([`crate::http::blocking`]).

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::SystemTime;

use rustls::sign::CertifiedKey;
use svolder_ipc::config::WebConfig;
use svolder_ipc::{CertificateInfo, CertificateSource, Fingerprints};
use tokio::sync::watch;
use tokio_util::sync::CancellationToken;

use crate::locks::locked;
use crate::log;

mod facts;
mod files;
mod kept;
mod making;
mod names;
mod pem;

use facts::{Facts, day, seconds};
use files::Files;
use kept::{Absent, Set};

/// The seconds of a day.
const DAY: i64 = 24 * 60 * 60;

/// How long a certificate of svolder's own is good for. Apple's devices refuse one of over 825 days.
const LIFE: i64 = 730 * DAY;

/// How long before its end a set of svolder's own is replaced.
const RENEW_BEFORE: i64 = 30 * DAY;

/// How long before its end the person's own certificate is warned of.
const WARN_BEFORE: i64 = 14 * DAY;

/// The day this svolderd was built, in seconds since 1970 (`build.rs`). A clock that reads earlier
/// is wrong, and a certificate made by it would have ended before anybody sees it.
const BUILT: i64 = match i64::from_str_radix(env!("SVOLDERD_BUILT"), 10) {
    Ok(seconds) => seconds,
    Err(_) => panic!("the build script gives seconds"),
};

/// What work on svolder's own files answers when the https it was for closed before its turn came.
const CLOSED: &str = "https was turned off meanwhile";

/// Why there is no file to trust while the person's own pair is shown.
const NOT_SVOLDERS: &str =
    "the page shows your own certificate, so svolder has no file of its own to trust";

/// What gives svolder a whole set again, by whether https is on.
const MAKES_ONE: &str = "`svolder web https on` makes one, and while https is on `svolder web \
                         certificate --renew` does";

/// The turn at svolder's own files. A daemon has one state directory, so one lock stands for it.
static OWN_FILES: Mutex<()> = Mutex::new(());

/// Run `work` on svolder's own files with nobody else at them, or answer [`CLOSED`] and touch
/// nothing when `stop` is cancelled by the time its turn comes. `work` does not come back in here:
/// the lock is held until it is done.
fn alone<T>(
    stop: &CancellationToken,
    work: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    let _turn = locked(&OWN_FILES);
    if stop.is_cancelled() {
        return Err(CLOSED.to_string());
    }
    work()
}

/// What https shows at one moment: a certificate and its key for each kind of browser.
pub(crate) struct Pair {
    /// For every browser that does not offer ML-DSA-65, and for all of them while there is no
    /// other. With svolder's own it is a P-384 one; the person's own is of any usual kind.
    pub(crate) normal: Arc<CertifiedKey>,
    /// For a browser whose hello offers ML-DSA-65; none with the person's own certificate.
    pub(crate) quantum_proof: Option<Arc<CertifiedKey>>,
}

impl std::fmt::Debug for Pair {
    /// Says that the pair is there and whether it has the second certificate, and nothing of what
    /// either holds.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Pair")
            .field("quantum_proof", &self.quantum_proof.is_some())
            .finish_non_exhaustive()
    }
}

/// The pair shown now, as the accept loop follows it. The value read for a connection is the one
/// that connection keeps; another [`Arc`] than the one before is a swapped pair.
pub(crate) type Shown = watch::Receiver<Arc<Pair>>;

/// A pair to show, and what is known of it.
struct Found {
    pair: Pair,
    known: Known,
}

/// What is known of a pair, for the status.
struct Known {
    source: CertificateSource,
    facts: Facts,
    /// The fingerprint of the quantum-proof certificate.
    quantum_proof: Option<String>,
    /// The certificate (PEM) of the authority that signed a pair of svolder's own.
    authority: Option<String>,
    /// What there is to say of this pair for as long as it is shown.
    lasting: Option<String>,
    /// Why the last look could not show another pair, though it should have.
    trouble: Option<String>,
    /// What the clock says of its first and its last day.
    life: Option<String>,
}

impl Found {
    /// The person's own `pair`, with a `note` on its files.
    fn of_the_person(pair: Arc<CertifiedKey>, facts: Facts, note: Option<String>) -> Found {
        Found {
            pair: Pair {
                normal: pair,
                quantum_proof: None,
            },
            known: Known {
                source: CertificateSource::Files,
                facts,
                quantum_proof: None,
                authority: None,
                lasting: note,
                trouble: None,
                life: None,
            },
        }
    }

    /// A set of svolder's own.
    fn of_svolder(set: Set) -> Found {
        Found {
            pair: Pair {
                normal: set.normal,
                quantum_proof: Some(set.quantum_proof),
            },
            known: Known {
                source: CertificateSource::Svolder,
                facts: set.facts,
                quantum_proof: Some(set.quantum_fingerprint),
                authority: Some(set.authority),
                lasting: None,
                trouble: None,
                life: None,
            },
        }
    }
}

impl Known {
    /// Every note there is, one sentence each.
    fn notes(&self) -> Vec<String> {
        [&self.lasting, &self.trouble, &self.life]
            .into_iter()
            .flatten()
            .cloned()
            .collect()
    }

    /// Work out anew what `now` says of the pair's life. A clock before this build is wrong, as on a
    /// computer whose clock starts anew until the network sets it: nothing is wrong with the pair
    /// then, and a new one would only make every browser ask once more.
    fn age(&mut self, now: i64) {
        let (whose, cure) = match self.source {
            CertificateSource::Files => ("your", ""),
            _ => (
                "svolder's",
                "; once the clock is right, `svolder web certificate --renew` makes one by it",
            ),
        };
        let Facts { from, until, .. } = self.facts;
        let ends = ends(until, now);
        self.life = if now < from {
            let wrong = match now < BUILT {
                true => ", which is before this svolder was built: the clock is wrong".to_string(),
                false => format!(": one of the two is wrong{cure}"),
            };
            Some(format!(
                "{whose} certificate starts on {}, and this computer's clock says {}{wrong}",
                day(from),
                day(now)
            ))
        } else if self.source == CertificateSource::Files && until - now <= WARN_BEFORE {
            Some(format!(
                "{whose} certificate {ends}; svolder never renews it"
            ))
        } else {
            None
        };
    }
}

/// `ends on DAY` or `ended on DAY`, for a certificate whose last second is `until`.
fn ends(until: i64, now: i64) -> String {
    let verb = if now > until { "ended" } else { "ends" };
    format!("{verb} on {}", day(until))
}

/// Say each of `notes` that is not among `said` in the log.
fn say(notes: &[String], said: &[String]) {
    for note in notes.iter().filter(|note| !said.contains(note)) {
        log::warn(&format!("https: {note}"));
    }
}

/// Where the pair comes from, to look there again.
enum Origin {
    /// The person's own files.
    Files(Files),
    /// The set svolder keeps.
    Own(Box<Own>),
}

/// The set svolder keeps in its state directory, and what the next one is made for. Every function
/// is called in [`alone`].
struct Own {
    dir: PathBuf,
    web: WebConfig,
}

impl Own {
    /// The set in the directory, or a new one where there is none to use, as
    /// [`Certificates::open`] says.
    fn open(&self, now: i64) -> Result<Found, String> {
        let set = match kept::read(&self.dir) {
            Ok(set) => set,
            Err(Absent::Nothing) => return self.make(now, &[]),
            Err(Absent::Damaged(why)) => {
                return self.replace(now, &format!("cannot be used ({why})"));
            }
        };
        let until = set.facts.until;
        if until - now > RENEW_BEFORE {
            return Ok(Found::of_svolder(set));
        }
        match self.replace_ending(now, until) {
            Err(why) if now <= until => {
                let mut found = Found::of_svolder(set);
                found.known.trouble = Some(why);
                Ok(found)
            }
            made => made,
        }
    }

    /// Make a set, put it in the directory and give it, unless the clock is wrong. It is for the
    /// names this computer has now, and for the addresses among `before`.
    fn make(&self, now: i64, before: &[String]) -> Result<Found, String> {
        if now < BUILT {
            return Err(format!(
                "this computer's clock says {}, which is before this svolder was built ({}): no \
                 certificate is made until the clock is right",
                day(now),
                day(BUILT)
            ));
        }
        let names = names::keeping(names::here(&self.web), before);
        let texts = making::make(&names, &names::computer(), now)?;
        // Judged as it will be when it is read back: what is written can be opened again.
        let set = Set::of(&texts)?;
        kept::write(&self.dir, &texts)?;
        Ok(Found::of_svolder(set))
    }

    /// [`Own::make`] in place of a set that `fault` tells of, which the new one's note repeats. Its
    /// addresses are kept: nobody asked for a new set, and the network may be down.
    fn replace(&self, now: i64, fault: &str) -> Result<Found, String> {
        let mut found = self.make(now, &kept::names(&self.dir))?;
        found.known.lasting = Some(format!(
            "svolder made a new certificate on {}, since the one before {fault}: each browser \
             asks once more",
            day(now)
        ));
        Ok(found)
    }

    /// [`Own::replace`] for a set whose last second, `until`, is near or past.
    fn replace_ending(&self, now: i64, until: i64) -> Result<Found, String> {
        let ends = ends(until, now);
        self.replace(now, &ends).map_err(|why| {
            format!("svolder's certificate {ends}, and there is no new one yet: {why}")
        })
    }
}

/// The certificates of the web UI's https, from [`Certificates::open`] until https closes.
pub(crate) struct Certificates {
    /// The pair shown now, whose receivers the accept loop holds.
    shown: watch::Sender<Arc<Pair>>,
    /// What the status says of it.
    known: Mutex<Known>,
    from: Origin,
    /// The turn at the person's own files.
    looking: Mutex<()>,
    /// Cancelled once https closes: work whose turn comes after that writes and shows nothing.
    stop: CancellationToken,
}

impl Certificates {
    /// The certificates https on `web` starts with at `now`.
    ///
    /// With `https_certificate` and `https_key` named: that pair, read, or why it cannot be used (a
    /// file that is missing or does not parse, a key that does not belong to the certificate or
    /// that others can read; one only its group can read is used, with a note); there is no falling
    /// back to a certificate of svolder's. One that has ended is used too, and a note says so.
    ///
    /// With neither named: the set svolder keeps in `dir`, its state directory
    /// (`$XDG_STATE_HOME/svolder`). One is made first when there is none, when the one there is
    /// damaged, or when it ends within 30 days; one that ends soon and cannot be replaced is used
    /// until its last day, with a note that says why. A set that takes another's place keeps its
    /// addresses. The error says why there is none to be had. None is made while the clock reads
    /// earlier than this build's date, which the error says; the caller tries again later.
    ///
    /// `stop` is the one that ends the accept loop these certificates are for. The caller cancels it
    /// as well when it no longer waits for the answer, since the call goes on without it.
    pub(crate) fn open(
        web: &WebConfig,
        dir: &Path,
        now: SystemTime,
        stop: &CancellationToken,
    ) -> Result<Certificates, String> {
        let now = seconds(now);
        let (mut found, from) = match Files::named(web) {
            Some(files) => {
                let found = files.read()?;
                if stop.is_cancelled() {
                    return Err(CLOSED.to_string());
                }
                (found, Origin::Files(files))
            }
            None => {
                let own = Own {
                    dir: dir.to_path_buf(),
                    web: web.clone(),
                };
                (alone(stop, || own.open(now))?, Origin::Own(Box::new(own)))
            }
        };
        found.known.age(now);
        say(&found.known.notes(), &[]);
        Ok(Certificates {
            shown: watch::channel(Arc::new(found.pair)).0,
            known: Mutex::new(found.known),
            from,
            looking: Mutex::new(()),
            stop: stop.clone(),
        })
    }

    /// The pair shown now and each one that takes its place, for the accept loop.
    pub(crate) fn shown(&self) -> Shown {
        self.shown.subscribe()
    }

    /// What the status says of the pair shown now, its notes included.
    pub(crate) fn info(&self) -> CertificateInfo {
        let known = locked(&self.known);
        CertificateInfo {
            source: known.source,
            names: known.facts.names.clone(),
            last_day: day(known.facts.until),
            fingerprints: Fingerprints {
                normal: known.facts.fingerprint.clone(),
                quantum_proof: known.quantum_proof.clone(),
            },
            notes: known.notes(),
        }
    }

    /// The certificate (PEM) of the authority that signed the pair shown now: the file a phone is
    /// told to trust. Or why there is none: the person's own pair is shown. Nothing is read and
    /// nobody waited for, so it may be given to whoever asks, however often.
    pub(crate) fn authority(&self) -> Result<String, String> {
        locked(&self.known)
            .authority
            .clone()
            .ok_or(NOT_SVOLDERS.to_string())
    }

    /// Look at the pair again, as once an hour and at every reload. The person's own files that
    /// changed are read and shown from the next connection on, which the log says with the last day
    /// and without a file's name; ones that cannot be used leave the
    /// pair that is shown, and a note says why. A pair of svolder's that ends within 30 days is
    /// replaced by a new one. The notes about the end follow `now`. A note that was not there before
    /// is said in the log. Once https has closed nothing is written or shown.
    pub(crate) fn look(&self, now: SystemTime) {
        let now = seconds(now);
        match &self.from {
            Origin::Files(files) => {
                let _turn = locked(&self.looking);
                let read = files.read().map_err(|why| {
                    format!(
                        "the page still shows the certificate it had, since your files cannot be \
                         used as they are: {why}"
                    )
                });
                if !self.stop.is_cancelled() {
                    self.take(read.map(Some), now);
                }
            }
            Origin::Own(own) => {
                let _ = alone(&self.stop, || {
                    let until = locked(&self.known).facts.until;
                    let next = match until - now > RENEW_BEFORE {
                        true => Ok(None),
                        false => own.replace_ending(now, until).map(Some),
                    };
                    self.take(next, now);
                    Ok(())
                });
            }
        }
    }

    /// Make a new pair of svolder's own, for the names and addresses this computer has now, and show
    /// it from the next connection on, or say why not: the person's own files are in use, the clock
    /// is wrong, the disk refuses, or https has closed, each of which leaves the pair that is shown.
    pub(crate) fn renew(&self, now: SystemTime) -> Result<(), String> {
        let now = seconds(now);
        match &self.from {
            Origin::Files(_) => Err(
                "the page shows your own certificate, which svolder never renews: put a new one \
                 in its files"
                    .to_string(),
            ),
            Origin::Own(own) => alone(&self.stop, || {
                self.take(Ok(Some(own.make(now, &[])?)), now);
                Ok(())
            }),
        }
    }

    /// Go on with what a look at the pair's source gave: another pair, none, or why there should be
    /// one and is not. A pair that is the one shown is not a swap.
    fn take(&self, next: Result<Option<Found>, String>, now: i64) {
        let mut known = locked(&self.known);
        let said = known.notes();
        match next {
            Ok(Some(Found { pair, known: next })) => {
                let swapped = self.shown.borrow().normal.cert != pair.normal.cert;
                if swapped {
                    self.shown.send_replace(Arc::new(pair));
                }
                // A new set of svolder's own is said by who asked for it, or by its note.
                if swapped && next.source == CertificateSource::Files {
                    log::info(&format!(
                        "https: shows a new certificate from your files, until {}",
                        day(next.facts.until)
                    ));
                }
                *known = next;
            }
            Ok(None) => known.trouble = None,
            Err(why) => known.trouble = Some(why),
        }
        known.age(now);
        say(&known.notes(), &said);
    }
}

/// The certificate (PEM) of the authority that signed the pair svolder keeps in `dir`, for a person
/// who asks while https is off or has failed; while it serves, [`Certificates::authority`] has the
/// one that is shown. It is kept beside the pair, since the authority's key is gone once the pair is
/// signed. Or why there is none: `web` names the person's own files, no pair was made, or the set is
/// damaged. It only reads, but the whole set and in its turn, so it is not for whoever opens a page.
pub(crate) fn authority(web: &WebConfig, dir: &Path) -> Result<String, String> {
    if Files::named(web).is_some() {
        return Err(NOT_SVOLDERS.to_string());
    }
    alone(&CancellationToken::new(), || match kept::read(dir) {
        Ok(set) => Ok(set.authority),
        Err(Absent::Nothing) => Err(format!("svolder has no certificate: {MAKES_ONE}")),
        Err(Absent::Damaged(why)) => Err(format!(
            "svolder's certificate cannot be used ({why}): {MAKES_ONE}"
        )),
    })
}

/// Delete everything this module keeps in `dir`, a temporary file that a crash left there included,
/// since it may hold a key; nothing to delete is no error. The person's own files are not there and
/// are not touched.
///
/// The caller has seen https closed and its stop cancelled, and lets none open until this is done:
/// it holds what a reload holds. Whoever is at the files is waited for, and whoever waits behind
/// finds its stop cancelled. `asked` is cancelled when the caller no longer waits for the answer: a
/// deletion that would come late, when https may be on again, is left out.
pub(crate) fn forget(dir: &Path, asked: &CancellationToken) -> Result<(), String> {
    alone(asked, || kept::delete(dir))
}

#[cfg(test)]
pub(crate) mod tests;
