// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Stores the web UI's files for the binary. Each file under `web/` is written to
//! `$OUT_DIR/web/<same path>` as one tag byte and a payload: `0` and the file as it is, or `1`
//! and its gzip when that is at least a tenth smaller (fonts and pictures are already packed
//! and stay as they are). `src/web/assets.rs` includes these copies and serves the stored gzip
//! as it is to a client that accepts it.
//!
//! It also tells the build's day (`SVOLDERD_BUILT`, seconds since 1970 at that day's start in UTC),
//! which `src/web/certificate.rs` holds the clock against. `SOURCE_DATE_EPOCH` gives it where it is
//! set, as `make static` sets it to the commit's time, so a package built twice from one commit has
//! the same one.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use flate2::Compression;
use flate2::write::GzEncoder;

fn main() {
    let root = PathBuf::from("web");
    let out = PathBuf::from(std::env::var_os("OUT_DIR").expect("OUT_DIR")).join("web");
    println!("cargo:rerun-if-changed=web");
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-env-changed=SOURCE_DATE_EPOCH");
    println!("cargo:rustc-env=SVOLDERD_BUILT={}", built());
    // A file removed from `web/` must not linger in the output.
    let _ = fs::remove_dir_all(&out);
    store(&root, &root, &out);
}

/// The start of the build's day.
fn built() -> u64 {
    let given = std::env::var("SOURCE_DATE_EPOCH").ok();
    let seconds = match given.filter(|given| !given.trim().is_empty()) {
        Some(given) => given
            .trim()
            .parse()
            .expect("SOURCE_DATE_EPOCH is a number of seconds"),
        None => SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |since| since.as_secs()),
    };
    seconds - seconds % (24 * 60 * 60)
}

/// Stores every file under `dir`, keeping its path relative to `root`.
fn store(root: &Path, dir: &Path, out: &Path) {
    let mut entries: Vec<_> = fs::read_dir(dir)
        .unwrap_or_else(|e| panic!("reading {}: {e}", dir.display()))
        .map(|e| e.expect("a directory entry").path())
        .collect();
    entries.sort();
    for path in entries {
        if path.is_dir() {
            store(root, &path, out);
            continue;
        }
        let name = path.strip_prefix(root).expect("under the root");
        let raw = fs::read(&path).unwrap_or_else(|e| panic!("reading {}: {e}", path.display()));
        let mut encoder = GzEncoder::new(Vec::new(), Compression::best());
        encoder.write_all(&raw).expect("gzip in memory");
        let packed = encoder.finish().expect("gzip in memory");
        let stored = if packed.len() * 10 <= raw.len() * 9 {
            [&[1u8][..], &packed].concat()
        } else {
            [&[0u8][..], &raw].concat()
        };
        let target = out.join(name);
        fs::create_dir_all(target.parent().expect("a parent")).expect("creating the output");
        fs::write(&target, stored).expect("writing the output");
    }
}
