// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use std::collections::BTreeSet;
use std::os::unix::fs::FileExt;

use ring::rand::SystemRandom;
use ring::signature::{ECDSA_P384_SHA384_ASN1_SIGNING, EcdsaKeyPair};

use super::*;

/// The bytes of a P-384 private key.
const SECRET: usize = 48;

/// What a key file (PKCS #8) has right before the private key.
const BEFORE: [u8; 5] = [0x02, 0x01, 0x01, 0x04, 0x30];

/// What it has right after it, with the public key next.
const AFTER: [u8; 5] = [0xA1, 0x64, 0x03, 0x62, 0x00];

/// How many copies of the private key that belongs to `public` are in the memory this process can
/// write. A copy is known by either thing that stands beside it, since what is freed is overwritten
/// from one end.
fn copies(public: &[u8]) -> usize {
    let maps = std::fs::read_to_string("/proc/self/maps").expect("the maps");
    let memory = std::fs::File::open("/proc/self/mem").expect("the memory");
    let mut copies = BTreeSet::new();
    let mut held = Vec::new();
    for line in maps.lines() {
        let mut columns = line.split(' ');
        let (Some(range), Some(rights)) = (columns.next(), columns.next()) else {
            continue;
        };
        if !rights.starts_with("rw") {
            continue;
        }
        let (from, to) = range.split_once('-').expect("a range");
        let address = |text| usize::from_str_radix(text, 16).expect("an address");
        let (from, to) = (address(from), address(to));
        held.resize(to - from, 0);
        // What another thread had mapped may be gone by now.
        if memory.read_exact_at(&mut held, from as u64).is_err() {
            continue;
        }
        let after = all(&held, &BEFORE).map(|at| at + BEFORE.len());
        let before = all(&held, &AFTER).filter_map(|at| at.checked_sub(SECRET));
        for at in after.chain(before) {
            let is_it = held.get(at..at + SECRET).is_some_and(|secret| {
                let (kind, random) = (&ECDSA_P384_SHA384_ASN1_SIGNING, SystemRandom::new());
                EcdsaKeyPair::from_private_key_and_public_key(kind, secret, public, &random).is_ok()
            });
            if is_it {
                copies.insert(from + at);
            }
        }
    }
    copies.len()
}

/// Where `piece` stands in `bytes`.
fn all(bytes: &[u8], piece: &[u8]) -> impl Iterator<Item = usize> {
    let mut next = 0;
    std::iter::from_fn(move || {
        let rest = &bytes[next..];
        // SAFETY: each pointer goes with the length of the slice it is of, and both slices outlive
        // the call, which only reads them.
        let found = unsafe {
            libc::memmem(
                rest.as_ptr().cast(),
                rest.len(),
                piece.as_ptr().cast(),
                piece.len(),
            )
        };
        let at = next + (found as usize).checked_sub(rest.as_ptr() as usize)?;
        next = at + 1;
        Some(at)
    })
}

/// Once a set is made, no copy of the key that signed it is left in the daemon's memory, from where
/// a crash's dump would take it to the disk. A key that is held is found, so the search works.
#[test]
fn the_authoritys_key_is_gone_from_memory_once_a_set_is_made() {
    let held = key();
    // A key file ends in the public key: a point of the curve, uncompressed.
    let public = &held[held.len() - (1 + 2 * SECRET)..];
    assert!(copies(public) > 0, "a key that is held is not found");
    for _ in 0..3 {
        let texts = making::make(&["localhost".to_string()], "pi", TODAY).expect("a set");
        let der = CertificateDer::from_pem_slice(&texts.authority).expect("PEM");
        let (_, authority) = x509_parser::parse_x509_certificate(&der).expect("it parses");
        let public = &authority.public_key().subject_public_key.data;
        assert_eq!(copies(public), 0, "the key is still there");
    }
}
