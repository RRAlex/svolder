// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The tube stage's LADSPA plugin as bytes.
//!
//! The build script compiles the shim (`crates/svolder-tube-ladspa`) for the target this crate is
//! built for and embeds the shared object, so svolder can write it to disk and name it in the
//! chain's configuration.

/// The plugin's shared object, for the target this crate was built for.
pub static PLUGIN: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/svolder_tube.so"));

/// The first 12 hex digits of the SHA-256 of [`PLUGIN`]: the file's name carries it.
pub const PLUGIN_HASH: &str = include_str!(concat!(env!("OUT_DIR"), "/svolder_tube.hash"));

/// The plugin's label, the name a filter-chain node gives for it.
pub const LABEL: &str = "svolder_tube";
