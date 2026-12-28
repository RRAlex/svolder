// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use std::os::unix::fs::{MetadataExt, PermissionsExt};

use rcgen::{
    BasicConstraints, CertificateParams, IsCa, Issuer, KeyPair, PKCS_ECDSA_P256_SHA256,
    PKCS_ECDSA_P384_SHA384, PKCS_ED25519, PKCS_RSA_SHA256, SignatureAlgorithm,
};
use x509_parser::time::ASN1Time;

use super::*;

/// The last second of the certificates [`Person::certificate`] makes.
const END: i64 = TODAY + 90 * DAY;

/// A certificate for `names` that is good from `from` to `until`, and its key, as PEM.
pub(super) fn made(
    names: &[&str],
    (from, until): (i64, i64),
    algorithm: &'static SignatureAlgorithm,
) -> (String, String) {
    let key = KeyPair::generate_for(algorithm).expect("a key");
    let names: Vec<String> = names.iter().map(|name| name.to_string()).collect();
    let mut params = CertificateParams::new(names).expect("names");
    let time = |at| ASN1Time::from_timestamp(at).expect("a time").to_datetime();
    params.not_before = time(from);
    params.not_after = time(until);
    let certificate = params.self_signed(&key).expect("a certificate");
    (certificate.pem(), key.serialize_pem())
}

/// A person with a certificate and a key of their own in two files, and a state directory that
/// svolder has no use for.
struct Person {
    base: Dir,
    web: WebConfig,
}

impl Person {
    /// The person of the test `name`, whose files hold a pair for `music.home.lan`.
    fn new(name: &str) -> Person {
        let base = Dir::new(name);
        let path = |file: &str| Some(base.join(file).display().to_string());
        let web = WebConfig {
            https_certificate: path("certificate.pem"),
            https_key: path("key.pem"),
            ..WebConfig::default()
        };
        let person = Person { base, web };
        let (certificate, key) = Person::certificate(&["music.home.lan", "192.168.1.20"]);
        person.put(&certificate, &key);
        person
    }

    /// A certificate for `names` that is good until [`END`], and its key.
    fn certificate(names: &[&str]) -> (String, String) {
        made(names, (TODAY - DAY, END), &PKCS_ECDSA_P256_SHA256)
    }

    /// Put `certificate` and `key` in the two files, the key readable by its owner alone.
    fn put(&self, certificate: &str, key: &str) {
        std::fs::write(self.base.join("certificate.pem"), certificate).expect("written");
        std::fs::write(self.base.join("key.pem"), key).expect("written");
        self.key_mode(0o600);
    }

    /// Give the key's file the permission bits `mode`.
    fn key_mode(&self, mode: u32) {
        let mode = std::fs::Permissions::from_mode(mode);
        std::fs::set_permissions(self.base.join("key.pem"), mode).expect("set");
    }

    /// svolder's own state directory, which does not exist.
    fn state(&self) -> PathBuf {
        self.base.join("svolder")
    }

    /// https on the person's files at `now`.
    fn open(&self, now: i64) -> Result<Certificates, String> {
        let opened = open(&self.web, &self.state(), now);
        assert!(!self.state().exists(), "nothing of svolder's own is made");
        opened
    }

    /// What a write would change of the two files: the [`print`] of what they hold, their bits and
    /// their times.
    fn files(&self) -> [(Vec<u8>, u32, i64, i64, u64); 2] {
        ["certificate.pem", "key.pem"].map(|name| {
            let path = self.base.join(name);
            let meta = std::fs::metadata(&path).expect("it is there");
            let text = std::fs::read(&path).expect("read");
            (
                print(&text),
                meta.mode(),
                meta.ctime(),
                meta.ctime_nsec(),
                meta.ino(),
            )
        })
    }
}

/// The person's pair is shown as the files hold it, the chain included, and told of in the status;
/// the files are left as they are by all that https does, and there is nothing of svolder's to
/// renew or to trust.
#[test]
fn the_persons_pair_is_shown_and_only_read() {
    let person = Person::new("person");
    let before = person.files();
    let certificates = person.open(TODAY).expect("certificates");
    let info = certificates.info();
    assert_eq!(info.source, CertificateSource::Files);
    assert_eq!(info.names, ["music.home.lan", "192.168.1.20"]);
    assert_eq!(info.last_day, day(END));
    assert_eq!(info.fingerprints.quantum_proof, None);
    assert_eq!(info.notes, [] as [String; 0]);
    assert!(certificates.shown().borrow().quantum_proof.is_none());
    certificates.look(at(TODAY + 1));
    let refused = certificates.renew(at(TODAY)).expect_err("not svolder's");
    assert!(refused.contains("your own certificate"), "{refused}");
    for refused in [
        authority(&person.web, &person.state()),
        certificates.authority(),
    ] {
        let refused = refusal(refused);
        assert!(refused.contains("your own certificate"), "{refused}");
    }
    assert_eq!(forget(&person.state(), &CancellationToken::new()), Ok(()));
    assert_eq!(certificates.info(), info);
    assert_eq!(person.files(), before);
    assert!(!person.state().exists());
}

/// A certificate with the ones that vouch for it is shown with all of them, its own first; each
/// usual kind of key is taken.
#[test]
fn a_chain_and_each_usual_kind_of_key_are_taken() {
    let person = Person::new("person-kinds");
    let authority_key = KeyPair::generate_for(&PKCS_ECDSA_P384_SHA384).expect("a key");
    let mut params = CertificateParams::default();
    params.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
    let vouching = params.self_signed(&authority_key).expect("one").pem();
    let issuer = Issuer::new(params, authority_key);
    let key = KeyPair::generate_for(&PKCS_ED25519).expect("a key");
    let own = CertificateParams::new(vec!["music.home.lan".to_string()])
        .and_then(|params| params.signed_by(&key, &issuer))
        .expect("a certificate")
        .pem();
    person.put(&format!("{own}{vouching}"), &key.serialize_pem());
    let certificates = person.open(TODAY).expect("a chain");
    assert_eq!(certificates.info().names, ["music.home.lan"]);
    assert_eq!(certificates.shown().borrow().normal.cert.len(), 2);

    person.put(&format!("{vouching}{own}"), &key.serialize_pem());
    let refused = refusal(person.open(TODAY));
    assert!(refused.contains("the first certificate"), "{refused}");

    for algorithm in [&PKCS_RSA_SHA256, &PKCS_ECDSA_P384_SHA384] {
        let (certificate, key) = made(&["localhost"], (TODAY - DAY, END), algorithm);
        person.put(&certificate, &key);
        assert_eq!(person.open(TODAY).map(|_| ()), Ok(()));
    }
}

/// What is wrong with a pair of the person's, and the words the refusal has for it.
fn harms(person: &Person) -> Vec<(&'static str, String, String, u32)> {
    let (certificate, key) = Person::certificate(&["music.home.lan"]);
    let (_, other) = Person::certificate(&["music.home.lan"]);
    let locked = key.replace("PRIVATE KEY", "ENCRYPTED PRIVATE KEY");
    let cut = |text: &str| text[..text.len() / 2].to_string();
    assert!(person.open(TODAY).is_ok(), "the pair before is a good one");
    vec![
        ("does not belong to", certificate.clone(), other, 0o600),
        (
            "https_certificate names holds no",
            cut(&certificate),
            key.clone(),
            0o600,
        ),
        (
            "https_certificate names holds no",
            String::new(),
            key.clone(),
            0o600,
        ),
        (
            "https_certificate names holds no",
            key.clone(),
            key.clone(),
            0o600,
        ),
        (
            "https_key names holds no",
            certificate.clone(),
            cut(&key),
            0o600,
        ),
        (
            "https_key names holds no",
            certificate.clone(),
            certificate.clone(),
            0o600,
        ),
        (
            "https_key names holds no",
            certificate.clone(),
            locked,
            0o600,
        ),
        ("(mode 0604)", certificate.clone(), key.clone(), 0o604),
        ("(mode 0644)", certificate, key, 0o644),
    ]
}

/// A pair that does not match, does not parse, is not there or whose key everybody can read is
/// refused in words that say which, and svolder makes none in its place.
#[test]
fn a_pair_that_cannot_be_used_is_refused_and_not_replaced() {
    let person = Person::new("person-refused");
    for (words, certificate, key, mode) in harms(&person) {
        person.put(&certificate, &key);
        person.key_mode(mode);
        let refused = refusal(person.open(TODAY));
        assert!(refused.contains(words), "{refused}, not {words}");
    }
    let (certificate, key) = Person::certificate(&["music.home.lan"]);
    for (name, setting) in [
        ("certificate.pem", "https_certificate"),
        ("key.pem", "https_key"),
    ] {
        person.put(&certificate, &key);
        std::fs::remove_file(person.base.join(name)).expect("deleted");
        let refused = refusal(person.open(TODAY));
        let words = format!("the file {setting} names cannot be read: No such file");
        assert!(refused.starts_with(&words), "{refused}");
    }
}

/// What is no file, or is far too large for one, is refused in place of either file and at once: a
/// named pipe that nobody writes to would else hold the caller for good.
#[test]
fn what_is_not_a_file_of_a_likely_size_is_refused() {
    let person = Person::new("person-odd");
    let (certificate, key) = Person::certificate(&["music.home.lan"]);
    for (name, setting) in [
        ("certificate.pem", "https_certificate"),
        ("key.pem", "https_key"),
    ] {
        let path = person.base.join(name);
        let refused = |why: &str| {
            let let_go = || {
                let mut either_end = std::fs::OpenOptions::new();
                let _ = either_end.read(true).write(true).open(&path);
            };
            let refused = refusal(without_waiting(|| person.open(TODAY), let_go));
            let words = format!("the file {setting} names cannot be read: {why}");
            assert_eq!(refused, words);
        };
        person.put(&certificate, &key);
        std::fs::remove_file(&path).expect("deleted");
        std::fs::create_dir(&path).expect("a directory");
        refused("it is not a file");
        std::fs::remove_dir(&path).expect("deleted");
        let pipe = std::process::Command::new("mkfifo")
            .args(["-m", "600"])
            .arg(&path)
            .status();
        assert!(pipe.expect("mkfifo runs").success());
        refused("it is not a file");
        std::fs::remove_file(&path).expect("deleted");
        person.put(&certificate, &key);
        let mut text = std::fs::read(&path).expect("read");
        text.resize(256 * 1024, b'\n');
        std::fs::write(&path, &text).expect("written");
        assert_eq!(person.open(TODAY).map(|_| ()), Ok(()), "{name} just fits");
        text.push(b'\n');
        std::fs::write(&path, &text).expect("written");
        refused("it is larger than 262144 bytes");
    }
}

/// https that closed while the person's files were read shows nothing, whatever they hold.
#[test]
fn the_persons_files_are_not_shown_by_an_https_that_has_closed() {
    let person = Person::new("person-closed");
    let stop = CancellationToken::new();
    stop.cancel();
    let opened = Certificates::open(&person.web, &person.state(), at(TODAY), &stop);
    assert_eq!(opened.map(|_| ()), Err(CLOSED.to_string()));
}

/// A look waits for the one before it to be done, so what the later one read is what stays.
#[test]
fn two_looks_at_the_persons_files_take_turns() {
    let person = Person::new("person-turns");
    let certificates = person.open(TODAY).expect("certificates");
    let (certificate, key) = Person::certificate(&["other.home.lan"]);
    person.put(&certificate, &key);
    std::thread::scope(|threads| {
        let turn = locked(&certificates.looking);
        let (done, looked) = mpsc::channel();
        let certificates = &certificates;
        threads.spawn(move || {
            certificates.look(at(TODAY));
            let _ = done.send(());
        });
        // Long enough for a look that does not wait to be done.
        let early = looked.recv_timeout(Duration::from_millis(300));
        drop(turn);
        assert_eq!(early, Err(mpsc::RecvTimeoutError::Timeout));
        assert_eq!(looked.recv_timeout(Duration::from_secs(10)), Ok(()));
    });
    assert_eq!(certificates.info().names, ["other.home.lan"]);
}

/// A key its group can read is used, and a note says so until it is closed.
#[test]
fn a_key_its_group_can_read_is_used_with_a_note() {
    let person = Person::new("person-group");
    person.key_mode(0o640);
    let certificates = person.open(TODAY).expect("certificates");
    let note = only_note(&certificates);
    assert!(note.contains("group (mode 0640)"), "{note}");
    let shown = certificates.shown();
    person.key_mode(0o600);
    certificates.look(at(TODAY));
    assert_eq!(certificates.info().notes, [] as [String; 0]);
    assert!(!shown.has_changed().expect("open"), "it is the same pair");
}

/// Files that hold another pair are shown from the next look on, and the log says so once, with the
/// last day and no file's name; files that are as they were are no swap. An https that has closed
/// takes nothing.
#[test]
fn a_changed_pair_is_swapped_in_while_https_runs() {
    log::hold_lines();
    let person = Person::new("person-changed");
    let certificates = person.open(TODAY).expect("certificates");
    let mut shown = certificates.shown();
    let kept = Arc::clone(&shown.borrow_and_update());
    certificates.look(at(TODAY));
    assert!(!shown.has_changed().expect("open"));
    assert_eq!(log::held_lines(), [], "the same pair is no news");
    let (certificate, key) = made(
        &["other.home.lan"],
        (TODAY - DAY, END + DAY),
        &PKCS_ECDSA_P256_SHA256,
    );
    person.put(&certificate, &key);
    assert_eq!(
        certificates.info().names,
        ["music.home.lan", "192.168.1.20"]
    );
    certificates.look(at(TODAY));
    certificates.look(at(TODAY));
    let swapped = format!(
        "https: shows a new certificate from your files, until {}",
        day(END + DAY)
    );
    assert_eq!(log::held_lines(), [(log::Level::Info, swapped.clone())]);
    assert!(shown.has_changed().expect("open"));
    assert!(!Arc::ptr_eq(&shown.borrow_and_update(), &kept));
    assert_eq!(certificates.info().names, ["other.home.lan"]);
    assert_eq!(certificates.info().notes, [] as [String; 0]);
    certificates.stop.cancel();
    let (certificate, key) = Person::certificate(&["third.home.lan"]);
    person.put(&certificate, &key);
    certificates.look(at(TODAY));
    assert!(!shown.has_changed().expect("open"));
    assert_eq!(certificates.info().names, ["other.home.lan"]);
    assert_eq!(log::held_lines(), [(log::Level::Info, swapped)]);
}

/// Files changed to something that cannot be used leave the pair that is shown, and a note keeps
/// the reason, said once in the log, until they can be used again.
#[test]
fn a_pair_changed_to_a_bad_one_leaves_the_old_one_and_says_why() {
    let person = Person::new("person-worse");
    let certificates = person.open(TODAY).expect("certificates");
    let first = certificates.info();
    let mut shown = certificates.shown();
    log::hold_lines();
    let mut said = Vec::new();
    for (words, certificate, key, mode) in harms(&person) {
        person.put(&certificate, &key);
        person.key_mode(mode);
        certificates.look(at(TODAY));
        certificates.look(at(TODAY + 60 * 60));
        let note = only_note(&certificates);
        assert!(note.contains(words), "{note}, not {words}");
        assert!(note.starts_with("the page still shows the certificate it had"));
        said.push(format!("https: {note}"));
        assert_eq!(certificates.info().fingerprints, first.fingerprints);
        assert!(!shown.has_changed().expect("open"));
    }
    said.dedup();
    let lines: Vec<String> = log::held_lines()
        .into_iter()
        .map(|(_, line)| line)
        .collect();
    assert_eq!(lines, said);
    let (certificate, key) = Person::certificate(&["music.home.lan"]);
    person.put(&certificate, &key);
    certificates.look(at(TODAY));
    assert_eq!(certificates.info().notes, [] as [String; 0]);
    assert!(shown.has_changed().expect("open"));
    assert_ne!(certificates.info().fingerprints, first.fingerprints);
    shown.mark_unchanged();
}

/// The person's certificate is warned of from 14 days before its end and not a second earlier, and
/// is shown after it too, with a note; svolder makes no other.
#[test]
fn the_end_of_the_persons_certificate_is_warned_of_14_days_before() {
    let person = Person::new("person-end");
    let certificates = person.open(END - 14 * DAY - 1).expect("certificates");
    assert_eq!(certificates.info().notes, [] as [String; 0]);
    let warning = format!(
        "your certificate ends on {}; svolder never renews it",
        day(END)
    );
    certificates.look(at(END - 14 * DAY));
    assert_eq!(only_note(&certificates), warning);
    certificates.look(at(END));
    assert_eq!(only_note(&certificates), warning);
    let ended = warning.replace("ends on", "ended on");
    certificates.look(at(END + 1));
    assert_eq!(only_note(&certificates), ended);
    let late = person.open(END + 1).expect("one that has ended is shown");
    assert_eq!(only_note(&late), ended);
    let early = person
        .open(TODAY - 2 * DAY)
        .expect("one that has not started is shown");
    assert!(only_note(&early).starts_with("your certificate starts on"));
}
