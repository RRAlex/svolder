// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Writes the embedded plugin (`svolder_tube_so::PLUGIN`, the exact bytes this build carries) to
//! the file named as the argument. `make tube-plugin-check` and `make tube-load` take the plugin
//! from here, so they never pick up another build's file.

fn main() {
    let Some(path) = std::env::args().nth(1) else {
        eprintln!("usage: write_plugin <file>");
        std::process::exit(2);
    };
    if let Err(e) = std::fs::write(&path, svolder_tube_so::PLUGIN) {
        eprintln!("write_plugin: {path}: {e}");
        std::process::exit(1);
    }
}
