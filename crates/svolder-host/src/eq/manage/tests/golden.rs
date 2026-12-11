// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The config of a chain that never had the tube stage is byte for byte what it was before the
//! stage existed: three configurations, each compared with a file written from the chain's
//! config text.

use super::*;

/// The request every configuration starts from: two filters, an applied rate of 48 kHz.
fn base_request() -> ApplyRequest {
    let mut asked = request("Golden");
    asked.correction.filters.push(SourceFilter {
        kind: FilterKind::LowShelf,
        f: 90.0,
        g: -2.5,
        q: 0.7,
    });
    asked.rate_hz = Some(48_000);
    asked
}

/// The config text `asked` makes, as an apply writes it.
fn rendered(mut asked: ApplyRequest) -> String {
    let held = checked_request(&mut asked, Manager::Child).unwrap();
    conf_text(
        &held,
        asked.correction.preamp_db,
        "alsa_output.golden",
        Route::Smart,
        &asked,
    )
}

#[test]
fn the_eq_alone_renders_the_config_it_always_did() {
    assert_eq!(
        rendered(base_request()),
        include_str!("golden/eq_only.conf")
    );
}

#[test]
fn the_eq_with_crossfeed_renders_the_config_it_always_did() {
    // Loudness is the identity in every config, so it shows in none; crossfeed's stage is in
    // the config when the request holds it.
    let mut asked = base_request();
    asked.crossfeed = Some(CrossfeedSettings::default());
    assert_eq!(
        rendered(asked),
        include_str!("golden/eq_loudness_crossfeed.conf")
    );
}

#[test]
fn the_eq_with_speakers_renders_the_config_it_always_did() {
    let mut asked = base_request();
    asked.speakers = Some(SpeakersConf {
        id: "golden".to_string(),
        wav: PathBuf::from("/state/svolder/speakers/golden/set.wav"),
        on: false,
    });
    assert_eq!(rendered(asked), include_str!("golden/eq_speakers.conf"));
}
