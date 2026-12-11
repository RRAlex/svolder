// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The tube stage's DSP: plain `no_std` Rust with no allocation, so the same code runs inside the
//! plugin shim and under the host's tests. The port table in [`ports`] is the one list of names,
//! ranges and defaults that the plugin's descriptor and the host's settings both read.
#![cfg_attr(not(test), no_std)]
#![warn(missing_docs)]

pub mod curve;
pub mod dc;
pub mod envelopes;
pub mod imperfect;
pub mod load;
pub mod noise;
pub mod oversample;
pub mod params;
pub mod ports;
pub mod presets;
pub mod prng;
pub mod stage;
pub mod tone;
pub mod triode;
pub mod tubes;
pub mod tubes_fitted;
pub mod voicing;
