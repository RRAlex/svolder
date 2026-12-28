// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! `svolder --version` and `-V`: the long block with the copyright and licence notice, and the
//! one-line form.
//!
//! The spawn runs over the fake transport with a home of its own, so nothing here reaches a
//! radio, a daemon or the machine's configuration.

mod common;

/// Run the binary with `arg` in an isolated environment; the stdout and the exit code.
fn run(arg: &str) -> (String, i32) {
    let home = common::TempDir::new("version-test");
    let out = common::sealed(home.path())
        .env("SVOLDER_TRANSPORT", "fake")
        .envs(common::NOWHERE)
        .arg(arg)
        .output()
        .expect("the binary runs");
    let (code, stdout, _) = common::ran_code(out);
    (stdout, code)
}

#[test]
fn long_version_prints_the_notice_block() {
    let (stdout, code) = run("--version");
    let expected = format!(
        "svolder {}\nCopyright (C) 2026 the svolder authors\n\
         License GPLv3+: GNU GPL version 3 or later <https://gnu.org/licenses/gpl.html>.\n\
         This is free software: you are free to change and redistribute it.\n\
         There is NO WARRANTY, to the extent permitted by law.\n",
        env!("CARGO_PKG_VERSION")
    );
    assert_eq!(stdout, expected);
    assert_eq!(code, 0);
}

#[test]
fn short_version_prints_one_line() {
    let (stdout, code) = run("-V");
    assert_eq!(stdout, format!("svolder {}\n", env!("CARGO_PKG_VERSION")));
    assert_eq!(code, 0);
}
