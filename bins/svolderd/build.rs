// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Stores the web UI's files for the binary. Each file under `web/` is written to
//! `$OUT_DIR/web/<same path>` as one tag byte and a payload: `0` and the file as it is, or `1`
//! and its gzip when that is at least a tenth smaller (fonts and pictures are already packed
//! and stay as they are). `src/web/assets.rs` includes these copies and serves the stored gzip
//! as it is to a client that accepts it.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use flate2::Compression;
use flate2::write::GzEncoder;

fn main() {
    let root = PathBuf::from("web");
    let out = PathBuf::from(std::env::var_os("OUT_DIR").expect("OUT_DIR")).join("web");
    println!("cargo:rerun-if-changed=web");
    println!("cargo:rerun-if-changed=build.rs");
    // A file removed from `web/` must not linger in the output.
    let _ = fs::remove_dir_all(&out);
    store(&root, &root, &out);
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
