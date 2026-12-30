// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use super::*;
use crate::host::FakeKnobs;

/// With no test song asked for, the frames are the loop's, every band and level of them.
#[tokio::test(start_paused = true)]
async fn without_a_song_the_loop_plays() {
    for value in [None, Some(""), Some("waltz")] {
        let knobs = FakeKnobs::from_knobs(|name| {
            (name == "SVOLDER_FAKE_SONG")
                .then(|| value.map(str::to_string))
                .flatten()
        });
        assert_eq!(knobs.song, None, "{value:?}");
    }
    let mut capture = SyntheticFrames::new();
    assert!(capture.start("a sink"));
    let mut analyser = Analyser::new(RATE);
    let mut music = Music::new();
    for n in 0..150 {
        for wanted in analyser.push(&music.block(HOP)) {
            let mut frame = capture.next_frame().await.expect("a frame");
            frame.capture_ms = wanted.capture_ms;
            assert_eq!(frame, wanted, "frame {n}");
        }
    }
}
