// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Prints the latency in samples the DSP crate's stage reports at a rate: the figure the plugin's
//! `latency` port must carry, read from the stage itself (not through the plugin). `make tube-load`
//! checks the loaded plugin against it.

use std::mem::MaybeUninit;

use svolder_tube::stage::Stage;

fn main() {
    let rate: u32 = std::env::args()
        .nth(1)
        .and_then(|a| a.parse().ok())
        .unwrap_or_else(|| {
            eprintln!("usage: stage_latency <rate in Hz>");
            std::process::exit(2);
        });
    let mut slot = Box::new(MaybeUninit::<Stage>::uninit());
    if !Stage::init(&mut slot, rate) {
        eprintln!("stage_latency: rate {rate} refused");
        std::process::exit(1);
    }
    // The slot is initialised by `init` above.
    let stage = unsafe { slot.assume_init_ref() };
    println!("{}", stage.latency());
}
