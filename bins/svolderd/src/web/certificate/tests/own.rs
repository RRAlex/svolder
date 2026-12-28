// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::os::unix::fs::PermissionsExt;
use std::sync::Barrier;

use x509_parser::extensions::{GeneralName, ParsedExtension};

use super::super::kept::FILES;
use super::*;

/// https with a certificate of svolder's own.
fn own() -> WebConfig {
    WebConfig::default()
}

/// The first certificate in the file `name` of `dir`.
fn certificate(dir: &Path, name: &str) -> CertificateDer<'static> {
    CertificateDer::from_pem_file(dir.join(name)).expect("a certificate")
}

/// The permission bits of the file or directory at `path`.
fn mode(path: &Path) -> u32 {
    let meta = std::fs::metadata(path).expect("it is there");
    meta.permissions().mode() & 0o777
}

/// The files of a whole set, by name.
fn whole() -> Vec<String> {
    let mut names = FILES.map(String::from).to_vec();
    names.sort();
    names
}

/// Each file of the set in `dir`, by name, with the [`print`] of what it holds.
fn contents(dir: &Path) -> Vec<(&'static str, Vec<u8>)> {
    FILES
        .map(|name| (name, print(&std::fs::read(dir.join(name)).expect("a file"))))
        .to_vec()
}

/// Keep a new set from being written to `dir`, until the directory this makes is gone: it has the
/// place of the temporary file of the last file of a set, and is not empty.
fn block(dir: &Path) -> PathBuf {
    let name = FILES[FILES.len() - 1];
    let path = dir.join(format!(".{name}.{}.tmp", std::process::id()));
    std::fs::create_dir_all(path.join("full")).expect("a directory");
    path
}

/// The set in `dir` is whole, and the one `certificates` show.
fn assert_kept(certificates: &Certificates, dir: &Path) {
    let info = certificates.info();
    let print = |name| {
        facts::read(&certificate(dir, name))
            .expect("it parses")
            .fingerprint
    };
    assert_eq!(info.fingerprints.normal, print("web-certificate.pem"));
    assert_eq!(
        info.fingerprints.quantum_proof,
        Some(print("web-certificate-quantum.pem"))
    );
    assert_eq!(files(dir), whole());
    let set = kept::read(dir).map(|set| set.facts.fingerprint);
    assert_eq!(set.expect("a whole set"), info.fingerprints.normal);
}

/// The first https makes a set and says nothing of it: five files that only their owner can read,
/// in a directory only their owner can enter, no temporary one left; what the status says is what
/// the certificates on the disk say.
#[test]
fn the_first_https_makes_a_set_only_its_owner_can_read() {
    let base = Dir::new("first");
    let dir = base.join("state/svolder");
    let certificates = open(&own(), &dir, TODAY).expect("certificates");
    assert_kept(&certificates, &dir);
    assert_eq!(mode(&dir), 0o700);
    for name in FILES {
        assert_eq!(mode(&dir.join(name)), 0o600, "{name}");
    }
    let info = certificates.info();
    assert_eq!(info.source, CertificateSource::Svolder);
    assert_eq!(info.notes, [] as [String; 0]);
    assert_eq!(info.names, super::super::names::here(&own()));
    for name in ["localhost", "127.0.0.1", "::1"] {
        assert!(info.names.iter().any(|n| n == name), "{:?}", info.names);
    }
    let bytes: Vec<&str> = info.fingerprints.normal.split(':').collect();
    assert_eq!(bytes.len(), 32);
    assert!(
        bytes
            .iter()
            .all(|b| b.len() == 2 && u8::from_str_radix(b, 16).is_ok())
    );
    let shown = certificates.shown();
    let shown = shown.borrow();
    assert_eq!(shown.normal.cert.len(), 1, "without the authority");
    assert!(shown.quantum_proof.is_some());
}

/// All three certificates are good from a day before they were made, for 730 days.
#[test]
fn a_certificate_lives_730_days_from_a_day_before_it_was_made() {
    let dir = Dir::new("life");
    let certificates = open(&own(), &dir, TODAY).expect("certificates");
    for name in [
        "web-certificate.pem",
        "web-certificate-quantum.pem",
        "web-authority.pem",
    ] {
        let facts = facts::read(&certificate(&dir, name)).expect("it parses");
        assert_eq!(facts.from, TODAY - 24 * 60 * 60, "{name}");
        assert_eq!(facts.until, facts.from + 730 * 24 * 60 * 60, "{name}");
    }
    assert_eq!(certificates.info().last_day, day(TODAY + 729 * DAY));
    assert_eq!(day(1_798_329_600), "2026-12-27");
}

/// The authority may sign certificates and nothing else, and those for the names of these two alone
/// (for a host name, a constraint takes in the names below it too). Its key is in no file: the two
/// keys on the disk belong to the certificates.
#[test]
fn the_authority_vouches_for_these_names_alone_and_leaves_no_key() {
    let dir = Dir::new("authority");
    let certificates = open(&own(), &dir, TODAY).expect("certificates");
    let der = certificate(&dir, "web-authority.pem");
    let (_, authority) = x509_parser::parse_x509_certificate(&der).expect("it parses");
    let limits = authority
        .basic_constraints()
        .expect("one")
        .expect("there")
        .value;
    assert_eq!((limits.ca, limits.path_len_constraint), (true, Some(0)));
    let usage = authority.key_usage().expect("one").expect("there");
    assert!(usage.critical);
    assert_eq!(usage.value.flags, 1 << 5, "certificates only");
    let constraints = authority.name_constraints().expect("one").expect("there");
    assert!(constraints.critical);
    assert!(constraints.value.excluded_subtrees.is_none());
    let allowed: Vec<String> = constraints
        .value
        .permitted_subtrees
        .as_ref()
        .expect("names")
        .iter()
        .map(|subtree| match &subtree.base {
            GeneralName::DNSName(name) => name.to_string(),
            GeneralName::IPAddress(bytes) => {
                let (ip, mask) = bytes.split_at(bytes.len() / 2);
                assert!(
                    mask.iter().all(|byte| *byte == 0xFF),
                    "one address: {bytes:?}"
                );
                match <[u8; 4]>::try_from(ip) {
                    Ok(ip) => IpAddr::from(Ipv4Addr::from(ip)).to_string(),
                    Err(_) => Ipv6Addr::from(<[u8; 16]>::try_from(ip).expect("16")).to_string(),
                }
            }
            other => panic!("another kind of name: {other:?}"),
        })
        .collect();
    assert_eq!(allowed, certificates.info().names);

    let mut keys = 0;
    for name in FILES {
        let text = std::fs::read_to_string(dir.join(name)).expect("PEM");
        assert_eq!(
            text.matches("-----BEGIN").count(),
            1,
            "{name} holds one thing"
        );
        if text.contains("PRIVATE KEY") {
            keys += 1;
            let key = pem::key(text.as_bytes()).expect("a key");
            assert_eq!(
                pem::pair(vec![der.clone()], key).err(),
                Some(pem::Unfit::Mismatch),
                "{name} is not the authority's"
            );
        }
    }
    assert_eq!(keys, 2);
}

/// Each server certificate says that it is one: its key signs, for a server that proves itself, and
/// it names the authority's key as the one that vouches for it. A strict client asks for all three.
#[test]
fn a_certificate_says_that_it_is_a_servers() {
    let dir = Dir::new("usages");
    drop(open(&own(), &dir, TODAY).expect("certificates"));
    let authority = certificate(&dir, "web-authority.pem");
    let (_, authority) = x509_parser::parse_x509_certificate(&authority).expect("it parses");
    let identifier = authority
        .iter_extensions()
        .find_map(|e| match e.parsed_extension() {
            ParsedExtension::SubjectKeyIdentifier(id) => Some(id.0.to_vec()),
            _ => None,
        });
    let identifier = identifier.expect("the authority's key has an identifier");
    for name in ["web-certificate.pem", "web-certificate-quantum.pem"] {
        let der = certificate(&dir, name);
        let (_, server) = x509_parser::parse_x509_certificate(&der).expect("it parses");
        let usage = server.key_usage().expect("one").expect("there").value;
        assert_eq!(usage.flags, 1, "{name} signs and does nothing else");
        let purpose = server.extended_key_usage().expect("one").expect("there");
        assert!(purpose.value.server_auth, "{name}");
        assert!(!purpose.value.any && !purpose.value.client_auth, "{name}");
        let vouching = server
            .iter_extensions()
            .find_map(|e| match e.parsed_extension() {
                ParsedExtension::AuthorityKeyIdentifier(by) => by.key_identifier.as_ref(),
                _ => None,
            });
        assert_eq!(vouching.expect("there").0, identifier, "{name}");
    }
}

/// https that opens again shows the set that is there and writes nothing.
#[test]
fn the_next_https_shows_the_same_set() {
    let dir = Dir::new("again");
    let first = open(&own(), &dir, TODAY).expect("certificates").info();
    let kept = contents(&dir);
    let second = open(&own(), &dir, TODAY + 100 * DAY).expect("certificates");
    assert_eq!(second.info(), first);
    assert_eq!(contents(&dir), kept);
}

/// A crash leaves temporary files, and in a container the next svolderd has the same process id: https
/// opens all the same, now and after any later crash, and none of them stays.
#[test]
fn what_a_crash_left_does_not_keep_https_from_opening() {
    let dir = Dir::new("crash");
    for now in [TODAY, TODAY + LIFE] {
        for name in FILES {
            let left = dir.join(format!(".{name}.{}.tmp", std::process::id()));
            std::fs::write(left, "half").expect("written");
        }
        let certificates = open(&own(), &dir, now).expect("certificates");
        assert_kept(&certificates, &dir);
    }
}

/// A set in place of another has the addresses of the one before it, which the network may not have
/// given yet when the daemon starts, whatever is wrong with that one's other files; a name that the
/// configuration no longer has is gone. A renewal that a person asks for is for what is there now.
#[test]
fn a_set_in_place_of_another_keeps_its_addresses() {
    let before = WebConfig {
        hosts: ["203.0.113.7", "music.lan"].map(String::from).to_vec(),
        ..WebConfig::default()
    };
    let here = super::super::names::here(&own());
    let kept = [&here[..], &["203.0.113.7".to_string()]].concat();
    let gone = |name: &'static str| {
        move |dir: &Path| std::fs::remove_file(dir.join(name)).expect("deleted")
    };
    let end = TODAY - DAY + LIFE;
    let replaced: [(i64, Harm); 5] = [
        (end - 30 * DAY, Box::new(|_| ())),
        (end + 1, Box::new(|_| ())),
        (TODAY, Box::new(gone("web-key.pem"))),
        (TODAY, Box::new(gone("web-certificate.pem"))),
        (TODAY, Box::new(gone("web-certificate-quantum.pem"))),
    ];
    for (now, harm) in replaced {
        let dir = Dir::new("addresses");
        let first = open(&before, &dir, TODAY).expect("certificates").info();
        for name in ["203.0.113.7", "music.lan"] {
            assert!(first.names.iter().any(|n| n == name), "{:?}", first.names);
        }
        harm(&dir);
        let next = open(&own(), &dir, now).expect("certificates");
        assert_ne!(next.info().fingerprints, first.fingerprints);
        assert_eq!(next.info().names, kept);
        assert_kept(&next, &dir);
        next.look(at(now + LIFE));
        assert_eq!(next.info().names, kept, "a look replaces it too");
        assert_eq!(next.renew(at(now)), Ok(()));
        assert_eq!(next.info().names, here);
    }
}

/// The next pair comes 30 days before the end and not a second earlier, at a look of an https that
/// is open: whoever follows the pair shown gets it, whoever has the old one keeps it, and the note
/// says that browsers ask once more. It is said once in the log.
#[test]
fn a_look_makes_the_next_pair_thirty_days_before_the_end() {
    let dir = Dir::new("renewal");
    let certificates = open(&own(), &dir, TODAY).expect("certificates");
    let first = certificates.info();
    let mut shown = certificates.shown();
    let kept = Arc::clone(&shown.borrow_and_update());
    let end = TODAY - DAY + LIFE;
    log::hold_lines();
    certificates.look(at(end - 30 * DAY - 1));
    assert_eq!(certificates.info(), first);
    assert!(!shown.has_changed().expect("open"));
    let then = end - 30 * DAY;
    certificates.look(at(then));
    let next = certificates.info();
    assert_ne!(next.fingerprints, first.fingerprints);
    assert_eq!(next.last_day, day(then - DAY + LIFE));
    assert!(shown.has_changed().expect("open"));
    assert!(!Arc::ptr_eq(&shown.borrow(), &kept));
    assert_kept(&certificates, &dir);
    let note = format!(
        "svolder made a new certificate on {}, since the one before ends on {}: each browser asks \
         once more",
        day(then),
        first.last_day
    );
    assert_eq!(next.notes, std::slice::from_ref(&note));
    certificates.look(at(then + 60 * 60));
    assert_eq!(certificates.info(), next, "one is enough");
    let said: Vec<String> = log::held_lines()
        .into_iter()
        .map(|(_, line)| line)
        .collect();
    assert_eq!(said, [format!("https: {note}")]);
}

/// An https that opens within the 30 days starts with a new pair, and so does one that opens after
/// the end.
#[test]
fn https_that_opens_near_or_after_the_end_starts_with_a_new_pair() {
    for (late, words) in [(-30 * DAY, "ends on"), (DAY, "ended on")] {
        let dir = Dir::new("late");
        let first = open(&own(), &dir, TODAY).expect("certificates").info();
        let now = TODAY - DAY + LIFE + late;
        let next = open(&own(), &dir, now).expect("certificates");
        assert_ne!(next.info().fingerprints, first.fingerprints);
        assert!(only_note(&next).contains(&format!("{words} {}", first.last_day)));
        assert_kept(&next, &dir);
    }
}

/// A pair that ends soon and cannot be replaced is shown until its last second, with a note that
/// says why; https that opens after that has none to show. A look goes on with it, and the note goes
/// once the disk takes the new pair.
#[test]
fn a_pair_that_cannot_be_replaced_is_shown_until_its_last_day() {
    let dir = Dir::new("full");
    let first = open(&own(), &dir, TODAY).expect("certificates").info();
    let end = TODAY - DAY + LIFE;
    let blocked = block(&dir);
    let certificates = open(&own(), &dir, end).expect("the one that is there");
    assert_eq!(certificates.info().fingerprints, first.fingerprints);
    let note = only_note(&certificates);
    let ends = format!("svolder's certificate ends on {}", first.last_day);
    assert!(note.starts_with(&ends), "{note}");
    assert!(note.contains("there is no new one yet"), "{note}");
    certificates.look(at(end + 1));
    assert_eq!(certificates.info().fingerprints, first.fingerprints);
    assert!(only_note(&certificates).starts_with(&format!(
        "svolder's certificate ended on {}",
        first.last_day
    )));
    let refused = refusal(open(&own(), &dir, end + 1));
    assert!(refused.contains("ended on"), "{refused}");
    std::fs::remove_dir_all(blocked).expect("the disk takes files again");
    certificates.look(at(end + 2));
    assert_ne!(certificates.info().fingerprints, first.fingerprints);
    assert!(only_note(&certificates).starts_with("svolder made a new certificate"));
    assert_kept(&certificates, &dir);
}

/// While the clock reads earlier than this build no certificate is made, and the refusal says both
/// days; not even the directory is made. A set that is there is shown all the same, and the note
/// blames the clock and does not send anybody to renew: nothing is wrong with the set.
#[test]
fn no_certificate_is_made_by_a_clock_before_the_build() {
    let base = Dir::new("clock");
    let dir = base.join("svolder");
    for now in [0, BUILT - 1] {
        let refused = refusal(open(&own(), &dir, now));
        assert!(refused.contains(&day(now)), "{refused}");
        assert!(refused.contains(&day(BUILT)), "{refused}");
        assert!(!dir.exists());
    }
    let first = open(&own(), &dir, BUILT)
        .expect("a clock that is right")
        .info();
    let kept = contents(&dir);
    let certificates = open(&own(), &dir, 0).expect("the set that is there");
    assert_eq!(certificates.info().fingerprints, first.fingerprints);
    let note = only_note(&certificates);
    assert!(
        note.contains("this computer's clock says 1970-01-01"),
        "{note}"
    );
    assert!(note.ends_with("the clock is wrong"), "{note}");
    assert!(!note.contains("--renew"), "{note}");
    assert!(
        certificates
            .renew(at(0))
            .expect_err("no")
            .contains("1970-01-01")
    );
    assert_eq!(contents(&dir), kept);
    certificates.look(at(TODAY));
    assert_eq!(
        certificates.info().notes,
        [] as [String; 0],
        "the clock is right again"
    );
}

/// A set made while the clock was ahead starts later than a clock that may well be right: the note
/// says that one of the two is wrong and how to get another set.
#[test]
fn a_set_that_starts_later_than_a_likely_clock_names_its_cure() {
    let dir = Dir::new("ahead");
    let first = open(&own(), &dir, TODAY + 90 * DAY).expect("certificates");
    let certificates = open(&own(), &dir, TODAY).expect("the set that is there");
    assert_eq!(certificates.info().fingerprints, first.info().fingerprints);
    let note = only_note(&certificates);
    assert!(note.contains("one of the two is wrong"), "{note}");
    assert!(note.contains("`svolder web certificate --renew`"), "{note}");
    assert_eq!(certificates.renew(at(TODAY)), Ok(()));
    assert_eq!(certificates.info().notes, [] as [String; 0]);
}

/// Something that harms the set in a directory.
type Harm<'a> = Box<dyn Fn(&Path) + 'a>;

/// Whatever is wrong with the set on the disk, https opens with a new whole one, a note says what it
/// was and that browsers ask once more, and the one after that opens with the same and says nothing.
#[test]
fn a_damaged_set_is_made_anew() {
    let other = Dir::new("damaged-other");
    open(&own(), &other, TODAY).expect("certificates");
    let harm: Vec<(String, Harm)> = FILES
        .iter()
        .flat_map(|name| {
            let cut = |path: &Path| {
                let text = std::fs::read(path).expect("a file");
                std::fs::write(path, &text[..text.len() / 2]).expect("written");
            };
            let from = other.join(name);
            let gone = |path: &Path| std::fs::remove_file(path).expect("deleted");
            let harm: [(&str, Harm); 5] = [
                ("is missing", Box::new(gone)),
                (
                    "cannot be read",
                    Box::new(move |path| {
                        gone(path);
                        std::fs::create_dir(path).expect("a directory");
                    }),
                ),
                ("is damaged", Box::new(cut)),
                (
                    "is damaged",
                    Box::new(|path| std::fs::write(path, "").expect("written")),
                ),
                (
                    "",
                    Box::new(move |path| {
                        std::fs::copy(&from, path).expect("copied");
                    }),
                ),
            ];
            harm.map(|(words, harm)| {
                let words = match words {
                    "" => match *name {
                        "web-authority.pem" => {
                            "web-authority.pem did not sign web-certificate.pem".to_string()
                        }
                        "web-key.pem" | "web-certificate.pem" => {
                            "web-key.pem is not the key of web-certificate.pem".to_string()
                        }
                        _ => "web-key-quantum.pem is not the key of web-certificate-quantum.pem"
                            .to_string(),
                    },
                    words => format!("{name} {words}"),
                };
                let harm: Harm = Box::new(move |dir| harm(&dir.join(name)));
                (words, harm)
            })
        })
        .chain([(
            "web-authority.pem did not sign web-certificate.pem".to_string(),
            Box::new(|dir: &Path| {
                for name in ["web-key.pem", "web-certificate.pem"] {
                    std::fs::copy(other.join(name), dir.join(name)).expect("copied");
                }
            }) as Harm,
        )])
        .chain(["web-key.pem", "web-key-quantum.pem"].map(|name| {
            (
                format!("others on this computer could read {name}, mode 0640"),
                Box::new(move |dir: &Path| {
                    let open = std::fs::Permissions::from_mode(0o640);
                    std::fs::set_permissions(dir.join(name), open).expect("opened");
                }) as Harm,
            )
        }))
        .collect();
    assert_eq!(harm.len(), 28);
    let dir = Dir::new("damaged");
    let mut before = open(&own(), &dir, TODAY).expect("certificates").info();
    for (words, harm) in harm {
        harm(&dir);
        let refused = refusal(authority(&own(), &dir));
        assert!(refused.contains(&words), "{refused}, not {words}");
        let anew = open(&own(), &dir, TODAY).expect("a new set");
        let note = only_note(&anew);
        assert!(note.contains(&words), "{note}, not {words}");
        assert!(note.ends_with("each browser asks once more"), "{note}");
        assert_ne!(anew.info().fingerprints, before.fingerprints, "{words}");
        assert_kept(&anew, &dir);
        for name in FILES {
            assert_eq!(mode(&dir.join(name)), 0o600, "{name}");
        }
        before = open(&own(), &dir, TODAY).expect("the same").info();
        assert_eq!(before.fingerprints, anew.info().fingerprints);
        assert_eq!(before.notes, [] as [String; 0]);
    }
}

/// No byte of the authority's certificate can change unseen, though a client that judges what the
/// authority signed looks at little of it: a phone is told to trust all of it.
#[test]
fn an_authority_with_one_bit_changed_is_damaged() {
    let mut texts = making::make(&["localhost".to_string()], "pi", TODAY).expect("a set");
    let whole = CertificateDer::from_pem_slice(&texts.authority).expect("PEM");
    assert!(Set::of(&texts).is_ok());
    for at in 0..whole.len() {
        let mut harmed = whole.to_vec();
        harmed[at] ^= 1 << (at % 8);
        texts.authority = pem::text(&harmed.into()).into();
        let said = Set::of(&texts).err();
        assert!(said.is_some(), "byte {at} of {}", whole.len());
    }
    texts.authority = pem::text(&[&whole[..], b"more"].concat().into()).into();
    assert!(Set::of(&texts).is_err(), "more after its end");
}

/// A new pair that a person asks for is shown and kept, without a note; one that cannot be written
/// leaves the pair that is shown and the set on the disk as they are, and no temporary file.
#[test]
fn renewing_shows_a_new_pair_or_leaves_the_one_there_is() {
    let dir = Dir::new("renew");
    let certificates = open(&own(), &dir, TODAY).expect("certificates");
    let first = certificates.info();
    let shown = certificates.shown();
    let (pair, kept) = (Arc::clone(&shown.borrow()), contents(&dir));
    let blocked = block(&dir);
    let refused = certificates.renew(at(TODAY)).expect_err("the disk refuses");
    assert!(refused.contains("web-certificate-quantum.pem"), "{refused}");
    assert_eq!(certificates.info(), first);
    assert!(Arc::ptr_eq(&shown.borrow(), &pair));
    assert_eq!(contents(&dir), kept);
    std::fs::remove_dir_all(&blocked).expect("the disk takes files again");
    assert_eq!(files(&dir), whole());
    assert_eq!(certificates.renew(at(TODAY)), Ok(()));
    assert_ne!(certificates.info().fingerprints, first.fingerprints);
    assert_eq!(certificates.info().notes, [] as [String; 0]);
    assert!(!Arc::ptr_eq(&shown.borrow(), &pair));
    assert_kept(&certificates, &dir);
}

/// The file to trust is the authority's certificate alone, as it was written; while there is no
/// set, the answer says what makes one. Asking makes nothing.
#[test]
fn the_file_to_trust_is_the_authoritys_certificate_alone() {
    let base = Dir::new("trust");
    let dir = base.join("svolder");
    let refused = refusal(authority(&own(), &dir));
    assert!(refused.contains("`svolder web https on`"), "{refused}");
    assert!(!dir.exists());
    drop(open(&own(), &dir, TODAY).expect("certificates"));
    let kept = std::fs::read_to_string(dir.join("web-authority.pem")).expect("a file");
    let trusted = authority(&own(), &dir).expect("the file");
    assert!(trusted == kept, "it is not the file that was written");
}

/// While https is open the file to trust is the one of the pair shown, had from memory: whoever is
/// at the files is not waited for, and it is there when they are gone. A renewal brings the next
/// one, and is what the answer from the disk sends a person to.
#[test]
fn an_open_https_has_the_file_to_trust_in_memory() {
    let dir = Dir::new("trust-open");
    let certificates = open(&own(), &dir, TODAY).expect("certificates");
    let first = authority(&own(), &dir).expect("the file");
    let turn = locked(&OWN_FILES);
    let shown = without_waiting(|| certificates.authority(), || drop(turn));
    assert!(
        shown.as_ref() == Ok(&first),
        "it is not the one on the disk"
    );
    assert_eq!(forget(&dir, &CancellationToken::new()), Ok(()));
    certificates.look(at(TODAY));
    assert!(certificates.authority() == shown, "it is another");
    let cure = "while https is on `svolder web certificate --renew` does";
    let refused = refusal(authority(&own(), &dir));
    assert!(refused.contains(cure), "{refused}");
    std::fs::write(dir.join("web-key.pem"), "half").expect("written");
    let refused = refusal(authority(&own(), &dir));
    assert!(refused.contains(cure), "{refused}");
    assert_eq!(certificates.renew(at(TODAY)), Ok(()));
    let next = certificates.authority();
    assert!(next != shown, "it is the one before");
    assert!(
        next == authority(&own(), &dir),
        "it is not the one on the disk"
    );
}

/// Forgetting deletes the set, a temporary file that another process left and nothing else; with
/// nothing to delete it makes nothing and is no error.
#[test]
fn forgetting_deletes_the_set_and_what_a_crash_left() {
    let base = Dir::new("forget");
    let dir = base.join("svolder");
    let asked = CancellationToken::new();
    assert_eq!(forget(&dir, &asked), Ok(()));
    assert!(!dir.exists());
    drop(open(&own(), &dir, TODAY).expect("certificates"));
    let others = [
        "web-token",
        ".web-token.17.tmp",
        "web-key.pem.bak",
        ".web-key.pem.x.tmp",
    ];
    for name in others
        .iter()
        .chain(&[".web-key.pem.17.tmp", ".web-key-quantum.pem.9.tmp"])
    {
        std::fs::write(dir.join(name), "x").expect("written");
    }
    assert_eq!(forget(&dir, &asked), Ok(()));
    let mut left = others.map(String::from);
    left.sort();
    assert_eq!(files(&dir), left);
}

/// A look, a renewal and an open that nobody waits for any more, each cut off by https closing and
/// a deletion at another moment of its work: nothing is on the disk afterwards.
#[test]
fn nothing_comes_back_after_forgetting_whatever_was_at_work() {
    let end = TODAY - DAY + LIFE;
    for turn in 0..24u64 {
        let dir = Dir::new("race");
        let stop = CancellationToken::new();
        let certificates =
            Certificates::open(&own(), &dir, at(TODAY), &stop).expect("certificates");
        let started = Barrier::new(4);
        std::thread::scope(|threads| {
            threads.spawn(|| {
                started.wait();
                certificates.look(at(end));
            });
            threads.spawn(|| {
                started.wait();
                let _ = certificates.renew(at(TODAY));
            });
            threads.spawn(|| {
                started.wait();
                let _ = Certificates::open(&own(), &dir, at(end), &stop);
            });
            started.wait();
            std::thread::sleep(Duration::from_millis(turn * 2));
            stop.cancel();
            assert_eq!(forget(&dir, &CancellationToken::new()), Ok(()));
        });
        assert_eq!(files(&dir), [] as [String; 0], "turn {turn}");
    }
}

/// Makers that start at once leave one whole set, and each shows it.
#[test]
fn makers_at_once_leave_one_whole_set() {
    let dir = Dir::new("makers");
    let started = Barrier::new(4);
    let shown: Vec<Certificates> = std::thread::scope(|threads| {
        let makers: Vec<_> = (0..4)
            .map(|_| {
                threads.spawn(|| {
                    started.wait();
                    open(&own(), &dir, TODAY).expect("certificates")
                })
            })
            .collect();
        makers
            .into_iter()
            .map(|maker| maker.join().expect("a maker"))
            .collect()
    });
    for certificates in &shown {
        assert_kept(certificates, &dir);
        assert_eq!(certificates.info().notes, [] as [String; 0]);
    }
}
