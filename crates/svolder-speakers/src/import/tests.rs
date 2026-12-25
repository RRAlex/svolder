// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use super::*;
use crate::wav;

fn dirac(at: usize, gain: f32) -> Vec<f32> {
    let mut v = vec![0.0; 400];
    v[at] = gain;
    v
}

fn four() -> Vec<u8> {
    wav::write(
        48000,
        &[
            dirac(10, 0.5),
            dirac(14, 0.25),
            dirac(20, 0.125),
            dirac(30, 0.75),
        ],
    )
}

fn store() -> (Store, std::path::PathBuf) {
    static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let dir = std::env::temp_dir().join(format!(
        "svolder-speakers-import-{}-{}",
        std::process::id(),
        N.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
    ));
    (Store::new(&dir), dir)
}

#[test]
fn an_own_wav_is_stored_with_its_numbers_and_an_own_id() {
    let (store, dir) = store();
    let bytes = four();
    let saved = import(&store, &bytes, "My room\n.wav", Room::With, 77, None).unwrap();
    let meta = &saved.meta;
    assert_eq!(meta.id, format!("own-{}", &sha256_hex(&bytes)[..8]));
    assert_eq!(meta.label, "My room.wav");
    assert!(meta.own && meta.room == Room::With);
    assert_eq!(meta.licence, OWN_LICENCE);
    assert_eq!(
        (meta.added, meta.used, meta.rate, meta.taps),
        (77, 77, 48000, 438)
    );
    assert!((meta.worst_gain_db + 0.1).abs() < 0.01);
    assert_eq!(meta.source_sha256, sha256_hex(&bytes));
    assert!(store.check(&meta.id).is_ok());
    // The same file again is the same set.
    let again = import(&store, &bytes, "x", Room::With, 90, None).unwrap();
    assert_eq!(again.meta.id, meta.id);
    assert_eq!(store.list().len(), 1);
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn a_pair_of_wavs_is_stored_too() {
    let (store, dir) = store();
    let left = wav::write(48000, &[dirac(10, 0.5), dirac(14, 0.25)]);
    let right = wav::write(48000, &[dirac(20, 0.125), dirac(30, 0.75)]);
    let saved = import_pair(&store, &left, &right, "pair", Room::No, 1, None).unwrap();
    assert!(store.check(&saved.meta.id).is_ok());
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn a_refused_file_stores_nothing_and_says_why() {
    let (store, dir) = store();
    let two = wav::write(48000, &[dirac(1, 1.0), dirac(1, 1.0)]);
    let error = import(&store, &two, "x", Room::No, 1, None).unwrap_err();
    assert_eq!(error, ImportError::Convert(ConvertError::Channels(2)));
    assert!(!dir.exists());
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn a_label_is_printable_and_never_empty() {
    assert_eq!(clean_label("\u{1b}[31m  "), "[31m");
    assert_eq!(clean_label(""), "Own file");
    assert_eq!(clean_label(&"é".repeat(100)).chars().count(), 60);
}

/// Two files whose checksums start alike are two sets: the second is kept beside the first, which
/// stays as it was, and importing either again renews its own set and makes no third.
#[test]
fn a_file_whose_checksum_starts_like_a_stored_ones_does_not_replace_it() {
    let (store, dir) = store();
    let bytes = four();
    let first = import(&store, &bytes, "first", Room::No, 5, None)
        .unwrap()
        .meta;
    // The stored set becomes another file's, with the same start of the checksum.
    let other = format!("{}{}", &first.source_sha256[..8], "0".repeat(56));
    let sidecar = dir.join(format!("{}.toml", first.id));
    let text = std::fs::read_to_string(&sidecar).unwrap();
    std::fs::write(&sidecar, text.replace(&first.source_sha256, &other)).unwrap();
    let before = store.check(&first.id).unwrap();

    let second = import(&store, &bytes, "second", Room::No, 6, None)
        .unwrap()
        .meta;
    assert_ne!(second.id, first.id);
    assert!(crate::valid_id(&second.id), "{}", second.id);
    assert_eq!(second.source_sha256, first.source_sha256);
    assert_eq!(store.check(&first.id).unwrap(), before);

    let again = import(&store, &bytes, "again", Room::No, 7, None)
        .unwrap()
        .meta;
    assert_eq!(again.id, second.id);
    // With the short id free again, the file still renews the set it has.
    store.forget(&first.id).unwrap();
    let again = import(&store, &bytes, "again", Room::No, 8, None)
        .unwrap()
        .meta;
    assert_eq!(again.id, second.id);
    assert_eq!(store.list().len(), 1);
    let _ = std::fs::remove_dir_all(dir);
}

/// A set is found by its file whatever its sidecar's state: one that is damaged is renewed.
#[test]
fn importing_the_file_of_a_damaged_set_renews_it() {
    let (store, dir) = store();
    let first = import(&store, &four(), "first", Room::No, 5, None)
        .unwrap()
        .meta;
    std::fs::write(dir.join(format!("{}.toml", first.id)), "not a sidecar").unwrap();
    let again = import(&store, &four(), "again", Room::No, 6, None)
        .unwrap()
        .meta;
    assert_eq!(again.id, first.id);
    assert!(store.check(&first.id).is_ok());
    let _ = std::fs::remove_dir_all(dir);
}
