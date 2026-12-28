// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Whatever is done to the files that hold a key, no error, note, log line or debug text of the
//! module holds a piece of it: not as it stands in the file, not in hex, not as a list of numbers.
//! The file a phone is told to trust, which goes to whoever asks, is a certificate and nothing else.
//! A check that fails says where a piece stands and does not repeat it.

use std::collections::HashSet;
use std::os::unix::fs::PermissionsExt;

use rcgen::PKCS_ECDSA_P384_SHA384;

use super::super::kept::FILES;
use super::*;

/// How many bytes of a key in a row make a piece of it.
const PIECE: usize = 6;

/// Every piece of the keys there have been.
#[derive(Default)]
struct Keys {
    /// As base64 has them, eight characters for six bytes.
    texts: HashSet<String>,
    /// The bytes of the key, and those of the characters its file has for it.
    bytes: HashSet<Vec<u8>>,
}

impl Keys {
    /// Take the key in the PEM text `text`, if there is one.
    fn learn(&mut self, text: &[u8]) {
        let Some(key) = pem::key(text) else {
            return;
        };
        let text = String::from_utf8_lossy(text);
        let body = text
            .split("PRIVATE KEY-----")
            .nth(1)
            .and_then(|rest| rest.split("-----").next())
            .expect("the key's lines");
        let body: Vec<char> = body.chars().filter(|c| !c.is_whitespace()).collect();
        self.texts.extend(body.windows(8).map(String::from_iter));
        let written = String::from_iter(&body).into_bytes();
        for bytes in [key.secret_der(), &written] {
            self.bytes.extend(bytes.windows(PIECE).map(<[u8]>::to_vec));
        }
    }

    /// Fail when `said` holds a piece of a key.
    #[track_caller]
    fn assert_absent(&self, said: &str) {
        let characters: Vec<char> = said.chars().filter(|c| !c.is_whitespace()).collect();
        for (at, piece) in characters.windows(8).enumerate() {
            let piece = String::from_iter(piece);
            assert!(!self.texts.contains(&piece), "a key in text at {at}");
        }
        let digits: Vec<u8> = characters
            .windows(2 * PIECE)
            .filter_map(|hex| {
                (0..PIECE)
                    .map(|at| {
                        u8::from_str_radix(&String::from_iter(&hex[2 * at..2 * at + 2]), 16).ok()
                    })
                    .collect::<Option<Vec<u8>>>()
            })
            .flatten()
            .collect();
        for piece in digits.chunks(PIECE) {
            assert!(!self.bytes.contains(piece), "a key in hex");
        }
        let numbers: Vec<u8> = said
            .split(|c: char| !c.is_ascii_digit())
            .filter_map(|number| number.parse().ok())
            .collect();
        for (at, piece) in numbers.windows(PIECE).enumerate() {
            assert!(!self.bytes.contains(piece), "a key in numbers at {at}");
        }
    }
}

/// Numbers that follow from a seed.
struct Dice(u64);

impl Dice {
    /// A number below `sides`.
    fn below(&mut self, sides: usize) -> usize {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut mixed = self.0;
        mixed = (mixed ^ (mixed >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        mixed = (mixed ^ (mixed >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        ((mixed ^ (mixed >> 31)) % sides as u64) as usize
    }

    /// `text`, a PEM file, harmed in one of the ways a hand, a copy or a crash harms one.
    fn harmed(&mut self, text: &str) -> Vec<u8> {
        let at = self.below(text.len().max(1));
        match self.below(9) {
            0 => text[..at].into(),
            1 => text[at..].into(),
            // The key's first line on the line of its header, and all of it on one line.
            2 => text.replacen("-----\n", "-----", 1).into(),
            3 => text.replace('\n', "").into(),
            4 => text.replacen("-----\n", "----\n", 1).into(),
            5 => text.replace("-----END", "----END").into(),
            6 => text.replace("-----", "").into(),
            7 => format!("{}{text}", &text[at..]).into(),
            _ => {
                let mut bytes = text.as_bytes().to_vec();
                if let Some(byte) = bytes.get_mut(at) {
                    *byte = b" -+/=\n\0\xFFA"[self.below(9)];
                }
                bytes
            }
        }
    }
}

/// Fail when `file` is anything but one certificate: more than one part, or in that part more than
/// the certificate's own bytes.
#[track_caller]
fn assert_one_certificate(file: &str) {
    let der = CertificateDer::from_pem_slice(file.as_bytes()).expect("a certificate");
    let (beyond, _) = x509_parser::parse_x509_certificate(&der).expect("it parses");
    assert!(beyond.is_empty(), "more after the certificate's end");
    let body = file
        .strip_prefix("-----BEGIN CERTIFICATE-----\n")
        .and_then(|rest| rest.strip_suffix("\n-----END CERTIFICATE-----\n"))
        .expect("one part, and nothing around it");
    let characters = body.chars().filter(|c| *c != '\n').count();
    assert_eq!(characters, der.len().div_ceil(3) * 4, "more in its text");
}

/// Everything `certificates` say of themselves, or why there are none.
fn said(opened: &Result<Certificates, String>) -> Vec<String> {
    match opened {
        Ok(certificates) => vec![
            format!("{:?}", certificates.info()),
            format!("{:?}", certificates.shown().borrow()),
        ],
        Err(why) => vec![why.clone()],
    }
}

/// svolder's own files, harmed in every way and mixed with one another.
#[test]
fn nothing_said_of_svolders_own_files_holds_a_piece_of_a_key() {
    let dir = Dir::new("secrets-own");
    let web = WebConfig::default();
    let mut dice = Dice(1);
    let mut keys = Keys::default();
    log::hold_lines();
    drop(open(&web, &dir, TODAY).expect("certificates"));
    for _ in 0..60 {
        let texts = FILES.map(|name| std::fs::read_to_string(dir.join(name)).expect("PEM"));
        for text in &texts {
            keys.learn(text.as_bytes());
        }
        let (from, to) = (dice.below(texts.len()), dice.below(texts.len()));
        std::fs::write(dir.join(FILES[to]), dice.harmed(&texts[from])).expect("written");
        match authority(&web, &dir) {
            Ok(file) => assert_one_certificate(&file),
            Err(why) => keys.assert_absent(&why),
        }
        let opened = open(&web, &dir, TODAY);
        for line in said(&opened) {
            keys.assert_absent(&line);
        }
        let shown = opened.expect("certificates").authority();
        assert_one_certificate(&shown.expect("the file to trust"));
        for text in FILES.map(|name| std::fs::read(dir.join(name)).expect("a file")) {
            keys.learn(&text);
        }
    }
    let lines = log::held_lines();
    assert!(lines.len() > 30, "{} sets were made anew", lines.len());
    for (_, line) in lines {
        keys.assert_absent(&line);
    }
}

/// The authority's file with a key's file anywhere before its certificate, as after a copy that broke
/// off and one that began anew: the set is still a whole one, and the file to trust is given out
/// without the key, from the disk and by an https that is open.
#[test]
fn the_file_to_trust_never_holds_a_key() {
    let dir = Dir::new("secrets-trust");
    let web = WebConfig::default();
    drop(open(&web, &dir, TODAY).expect("certificates"));
    let read = |name| std::fs::read_to_string(dir.join(name)).expect("PEM");
    let whole = read("web-authority.pem");
    let keys = ["web-key.pem", "web-key-quantum.pem"].map(read);
    let mut answered = 0;
    for at in (0..=whole.len()).step_by(23) {
        let mixed = format!("{}\n{}{whole}", &whole[..at], keys[at % 2]);
        std::fs::write(dir.join("web-authority.pem"), mixed).expect("written");
        if let Ok(file) = authority(&web, &dir) {
            answered += 1;
            assert_one_certificate(&file);
            assert!(
                file == whole,
                "it is another certificate, with a key at {at}"
            );
        }
    }
    assert!(answered > 10, "{answered} files were given out");
    let shown = open(&web, &dir, TODAY).expect("certificates").authority();
    assert_one_certificate(&shown.expect("the file to trust"));
}

/// The person's files, harmed in every way, exchanged, and the key itself in place of a path.
#[test]
fn nothing_said_of_the_persons_files_holds_a_piece_of_a_key() {
    let base = Dir::new("secrets-person");
    let path = |name: &str| base.join(name).display().to_string();
    let web = WebConfig {
        https_certificate: Some(path("certificate.pem")),
        https_key: Some(path("key.pem")),
        ..WebConfig::default()
    };
    let life = (TODAY - DAY, TODAY + 90 * DAY);
    let (certificate, key) = person::made(&["music.home.lan"], life, &PKCS_ECDSA_P384_SHA384);
    let put = |certificate: &[u8], key: &[u8]| {
        std::fs::write(path("certificate.pem"), certificate).expect("written");
        std::fs::write(path("key.pem"), key).expect("written");
    };
    put(certificate.as_bytes(), key.as_bytes());
    let closed = std::fs::Permissions::from_mode(0o600);
    std::fs::set_permissions(path("key.pem"), closed).expect("closed");
    let mut dice = Dice(2);
    let mut keys = Keys::default();
    keys.learn(key.as_bytes());
    log::hold_lines();
    let running = open(&web, &base, TODAY);
    assert!(running.is_ok());
    for _ in 0..400 {
        let texts = [&certificate, &key];
        let (first, second) = (texts[dice.below(2)], texts[dice.below(2)]);
        put(&dice.harmed(first), &dice.harmed(second));
        running.as_ref().expect("open").look(at(TODAY));
        for line in said(&open(&web, &base, TODAY))
            .iter()
            .chain(&said(&running))
        {
            keys.assert_absent(line);
        }
    }
    let body: String = key.lines().filter(|line| !line.starts_with('-')).collect();
    for pasted in [body.clone(), body[..64].to_string(), key.replace('\n', " ")] {
        for web in [
            WebConfig {
                https_key: Some(pasted.clone()),
                ..web.clone()
            },
            WebConfig {
                https_certificate: Some(pasted.clone()),
                ..web.clone()
            },
        ] {
            put(certificate.as_bytes(), key.as_bytes());
            let opened = open(&web, &base, TODAY);
            assert!(opened.is_err());
            for line in said(&opened) {
                keys.assert_absent(&line);
            }
        }
    }
    let lines = log::held_lines();
    assert!(!lines.is_empty());
    for (_, line) in lines {
        keys.assert_absent(&line);
    }
}

/// The check finds a piece of a key in each of the shapes it looks for.
#[test]
fn a_piece_of_a_key_is_found_in_each_shape() {
    let (_, key) = person::made(&["localhost"], (0, TODAY), &PKCS_ECDSA_P384_SHA384);
    let mut keys = Keys::default();
    keys.learn(key.as_bytes());
    let der = pem::key(key.as_bytes())
        .expect("a key")
        .secret_der()
        .to_vec();
    let some = &der[40..60];
    let hex: String = some.iter().map(|byte| format!("{byte:02x}")).collect();
    let line = key.lines().nth(2).expect("a line of the key");
    let written = format!("{:?}", line.as_bytes());
    let numbers = format!("{some:?}");
    for (shape, said) in [
        ("text", line.to_string()),
        ("the text's bytes", written),
        ("numbers", numbers),
        ("capital hex", hex.to_uppercase()),
        ("hex", hex),
    ] {
        let said = format!("it stopped at {said}");
        let found = std::panic::catch_unwind(|| keys.assert_absent(&said));
        assert!(found.is_err(), "{shape}");
    }
    keys.assert_absent("the file https_key names cannot be read: No such file (os error 2)");
}
