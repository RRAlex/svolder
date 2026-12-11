// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Builds the LADSPA shim for the target being built and leaves the shared object and its hash in
//! `OUT_DIR`.
//!
//! The shim is `no_std` with `panic = "abort"`, which the workspace's profiles do not allow, so it
//! is its own package outside the workspace and is built here by a nested `cargo build --release`
//! with a clean build environment: nothing the outer build set (a target directory, rustflags, a
//! wrapper such as `cargo auditable`'s) leaks into it (the network, proxy and registry settings
//! pass, as they do not change the bytes), so the bytes depend only on the sources,
//! the compiler and the target.
//!
//! `SVOLDER_TUBE_SO_BUILT=<path>` skips the nested build and embeds that file instead: for a build
//! that must make the shared object in a step of its own.

use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

fn main() {
    let manifest_dir = PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").unwrap());
    let out_dir = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let shim_dir = manifest_dir.join("../svolder-tube-ladspa");
    let dsp_dir = manifest_dir.join("../svolder-tube");

    println!("cargo:rerun-if-env-changed=SVOLDER_TUBE_SO_BUILT");
    let built = match env::var_os("SVOLDER_TUBE_SO_BUILT") {
        Some(path) => {
            let path = PathBuf::from(path);
            println!("cargo:rerun-if-changed={}", path.display());
            path
        }
        None => {
            for p in ["Cargo.toml", "Cargo.lock", "src"] {
                println!("cargo:rerun-if-changed={}", shim_dir.join(p).display());
            }
            println!("cargo:rerun-if-changed={}", dsp_dir.join("src").display());
            println!(
                "cargo:rerun-if-changed={}",
                dsp_dir.join("Cargo.toml").display()
            );
            build_shim(&manifest_dir, &shim_dir, &out_dir)
        }
    };

    let bytes = fs::read(&built).unwrap_or_else(|e| panic!("read {}: {e}", built.display()));
    fs::write(out_dir.join("svolder_tube.so"), &bytes).unwrap();
    fs::write(out_dir.join("svolder_tube.hash"), &sha256_hex(&bytes)[..12]).unwrap();
}

/// Runs the nested build and returns the path of the shared object it made.
fn build_shim(manifest_dir: &Path, shim_dir: &Path, out_dir: &Path) -> PathBuf {
    let target = env::var("TARGET").unwrap();
    let cargo = env::var_os("CARGO").unwrap_or_else(|| "cargo".into());
    let target_dir = out_dir.join("shim-target");
    let workspace_root = manifest_dir.join("../..").canonicalize().unwrap();

    let mut cmd = Command::new(cargo);
    // The outer build's settings must not reach the nested one.
    for (key, _) in env::vars_os() {
        let key = key.to_string_lossy().into_owned();
        let drop = key == "RUSTFLAGS"
            || key == "RUSTC_WRAPPER"
            || key == "RUSTC_WORKSPACE_WRAPPER"
            || key == "RUSTDOCFLAGS"
            || key == "SVOLDER_TUBE_SO_BUILT"
            || (key.starts_with("CARGO_")
                && !(key == "CARGO_HOME"
                    || key.starts_with("CARGO_HTTP_")
                    || key.starts_with("CARGO_NET_")
                    || key.starts_with("CARGO_REGISTR")))
            || key.starts_with("DEP_");
        if drop {
            cmd.env_remove(&key);
        }
    }
    let musl = target.contains("musl");
    let mut flags = vec![
        // The same bytes wherever the checkout and the cargo home are.
        format!("--remap-path-prefix={}=/svolder", workspace_root.display()),
        "-C".into(),
        "link-arg=-nostartfiles".into(),
        "-C".into(),
        "link-arg=-nodefaultlibs".into(),
        "-C".into(),
        "link-arg=-Wl,-z,noexecstack".into(),
        "-C".into(),
        "link-arg=-Wl,--build-id=none".into(),
    ];
    if let Some(home) = env::var_os("CARGO_HOME") {
        flags.push(format!(
            "--remap-path-prefix={}=/cargo",
            Path::new(&home).display()
        ));
    }
    if musl {
        // A musl target defaults to a static C runtime, which cannot make a shared object.
        flags.push("-C".into());
        flags.push("target-feature=-crt-static".into());
    }
    cmd.env("CARGO_ENCODED_RUSTFLAGS", flags.join("\x1f"));
    cmd.args(["build", "--release", "--locked", "--target", &target]);
    // The build script cannot see `--offline`, only the setting (`CARGO_NET_OFFLINE`, `net.offline`
    // in a config file); the nested cargo inherits both, and this makes the environment's case
    // explicit.
    if env::var("CARGO_NET_OFFLINE").is_ok_and(|v| v == "true") {
        cmd.arg("--offline");
    }
    cmd.arg("--manifest-path").arg(shim_dir.join("Cargo.toml"));
    cmd.arg("--target-dir").arg(&target_dir);
    let status = cmd.status().expect("run the nested cargo");
    assert!(
        status.success(),
        "the nested build of the plugin shim failed"
    );
    target_dir
        .join(&target)
        .join("release")
        .join("libsvolder_tube_ladspa.so")
}

fn sha256_hex(data: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
        0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
        0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
        0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];
    let mut msg = data.to_vec();
    msg.push(0x80);
    while msg.len() % 64 != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&((data.len() as u64) * 8).to_be_bytes());
    for block in msg.chunks(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes(block[i * 4..i * 4 + 4].try_into().unwrap());
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let mut v = h;
        for i in 0..64 {
            let s1 = v[4].rotate_right(6) ^ v[4].rotate_right(11) ^ v[4].rotate_right(25);
            let ch = (v[4] & v[5]) ^ (!v[4] & v[6]);
            let t1 = v[7]
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = v[0].rotate_right(2) ^ v[0].rotate_right(13) ^ v[0].rotate_right(22);
            let maj = (v[0] & v[1]) ^ (v[0] & v[2]) ^ (v[1] & v[2]);
            let t2 = s0.wrapping_add(maj);
            v = [
                t1.wrapping_add(t2),
                v[0],
                v[1],
                v[2],
                v[3].wrapping_add(t1),
                v[4],
                v[5],
                v[6],
            ];
        }
        for i in 0..8 {
            h[i] = h[i].wrapping_add(v[i]);
        }
    }
    h.iter().map(|x| format!("{x:08x}")).collect()
}
