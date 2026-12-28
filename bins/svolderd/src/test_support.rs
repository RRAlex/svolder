// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What the daemon's unit tests share across modules: a built-in profile by name, what an actor
//! says of a device it is linked to, the config facts of a path that passes, a command as the
//! tests' stand-ins log it, and the one way a test writes a script it runs. The web UI's own
//! helpers are in `web::test_support`.

#[path = "../../../crates/svolder-host/tests/common/script.rs"]
mod script;

pub(crate) use script::install_script;
use std::sync::Arc;

use svolder_profiles::{Profile, Registry};

use crate::device::{Command, LiveInfo};

/// The built-in profile called `name`.
pub(crate) fn profile_named(name: &str) -> Profile {
    Registry::builtin()
        .expect("the built-in profiles load")
        .get(name)
        .expect("a built-in")
        .clone()
}

/// What an actor says of the device `unit` it holds a link to and has seen no advertisement of.
pub(crate) fn live_info(unit: &str) -> LiveInfo {
    LiveInfo {
        unit: unit.to_string(),
        product_id: 0,
        product: None,
        firmware: 0,
        profile: String::new(),
        connected: true,
        stale: false,
        next_attempt: None,
        passphrase_note: None,
        adapter_hint: None,
        hint_epoch: 0,
        refused: false,
        signal: None,
        history: Arc::default(),
        ring: Arc::default(),
    }
}

/// The config facts of a sink that lets every line through: a USB DAC on `hw:Audio` taking
/// 44.1 to 384 kHz in 32, 24 and 16 bits, every rate allowed, no dither and no filter.
pub(crate) fn passing_setup() -> svolder_host::SetupFacts {
    use svolder_host::{AlsaFacts, ClockFacts, Dither, Layout, Rates, SetupFacts, SinkOffer};
    let stereo = Layout {
        channels: 2,
        positions: vec!["FL".into(), "FR".into()],
    };
    SetupFacts {
        offer: Some(SinkOffer {
            formats: vec!["S32LE".into(), "S24LE".into(), "S16LE".into()],
            rates: Some(Rates::Range {
                min: 44_100,
                max: 384_000,
            }),
            layout: Some(stereo.clone()),
        }),
        clock: Some(ClockFacts {
            rate: Some(48_000),
            allowed_rates: vec![
                44_100, 48_000, 88_200, 96_000, 176_400, 192_000, 352_800, 384_000,
            ],
            force_rate: None,
        }),
        sink_layout: Some(stereo.clone()),
        stream_layout: Some(stereo),
        dither: Some(Dither {
            method: "none".into(),
            noise: 0,
        }),
        sink_filter: Some(false),
        stream_filter: Some(false),
        alsa: Some(AlsaFacts {
            path: Some("hw:Audio".into()),
            ..AlsaFacts::default()
        }),
        ..SetupFacts::default()
    }
}

/// A command as the stand-ins log it.
pub(crate) fn shown(command: &Command) -> String {
    match command {
        Command::Set { key, value, .. } => format!("set {key} {value}"),
        Command::EqSet {
            band, param, value, ..
        } => format!("eq {band} {param} {value}"),
        Command::EqMode { mode, .. } => format!("mode {mode}"),
        Command::Raw { id, value, .. } => format!("raw {id} {value}"),
        Command::Identify => "identify".to_string(),
        Command::AskAgain => "ask again".to_string(),
        _ => "another command".to_string(),
    }
}
