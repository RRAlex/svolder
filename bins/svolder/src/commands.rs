// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The verbs `svolder` runs, one module per verb group.
//!
//! `main` parses the command line (see [`crate::cli`]) and hands each verb to the module that
//! carries it out. The modules:
//!
//! - [`adapters`]: `adapters`, the Bluetooth adapters, which is in use and what each hears.
//! - [`capture`]: `capture`, one text file of what svolder learns about a device, scrubbed of ids.
//! - [`config`]: `config path|show|template`, the configuration's location and contents.
//! - [`daemon`]: `daemon status|logs|restart|stop|install|uninstall`, the background service.
//! - [`decode`]: `decode`, a captured frame explained.
//! - [`demo`]: `tui --demo` and `tui --join`, the interface on a fake device and a daemon of its
//!   own.
//! - [`device`]: the device-facing verbs, from `status` and `set` to `eq` and `passphrase`, with
//!   `devices`, `add` and `remove`.
//! - [`doctor`]: `doctor`, the checks of the host, the daemon and each device, and their fixes.
//! - [`hops`]: `hops list|add|link|edit|remove|move`, what the sound goes through after the DAC.
//! - [`host_crossfeed`]: `host crossfeed`, the crossfeed on what the computer plays, through the daemon.
//! - [`host_eq`]: `host eq`, an equalizer on what the computer plays.
//! - [`host_bypass`]: `host bypass`, every stage of the computer off in one change and back as it
//!   was, through the daemon.
//! - [`host_tube`]: `host tube`, the tube stage on what the computer plays, through the daemon.
//! - [`host_loudness`]: `host loudness`, the loudness on what the computer plays, through the
//!   daemon.
//! - [`host_speakers`]: `host speakers`, the virtual speakers on what the computer plays, and their
//!   sets, through the daemon.
//! - [`host_stage`]: what the commands of the computer's sound stages share.
//! - [`identify`]: `identify`, a device asked to show itself.
//! - [`interrupts`]: Ctrl-C, SIGTERM and SIGHUP counted, for a verb that must clean up before it
//!   leaves.
//! - [`panel`]: `panel --json`, the model the GNOME indicator draws, as a stream of JSON lines.
//! - [`profiles`]: `profiles list|show`, the device profiles.
//! - [`scene`]: `scene list|show|save|load|rename|delete`, the scenes of sound settings, through the
//!   daemon.
//! - [`token`]: `mcp token` and `web token`, the bearer tokens of the daemon's servers.
//! - [`web`]: `web` and `web pair`, the web UI's link, code and pairing.

pub(crate) mod adapters;
pub(crate) mod capture;
pub(crate) mod computer_status;
pub(crate) mod config;
pub(crate) mod daemon;
pub(crate) mod decode;
pub(crate) mod demo;
pub(crate) mod device;
pub(crate) mod doctor;
pub(crate) mod hops;
pub(crate) mod host_bypass;
pub(crate) mod host_check;
pub(crate) mod host_crossfeed;
pub(crate) mod host_eq;
pub(crate) mod host_loudness;
pub(crate) mod host_speakers;
mod host_stage;
pub(crate) mod host_tube;
pub(crate) mod identify;
pub(crate) mod interrupts;
pub(crate) mod mqtt;
pub(crate) mod panel;
pub(crate) mod profiles;
pub(crate) mod scene;
pub(crate) mod server_switch;
pub(crate) mod token;
pub(crate) mod web;
