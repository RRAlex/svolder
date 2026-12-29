// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! A press asked for right after a lower volume while the device, just back on, has yet to say
//! where its volume stands: it goes from that lower volume, never before it.

use super::climb::{FREYA_VOLUME, linked};
use super::unheard::{WAYS, ask, levels, off_and_on, only};
use super::*;
use crate::writer::{Mode, Origin};

/// A button or key that moves the volume by steps.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Press {
    /// The page's button, which counts from the level the page shows.
    Page,
    /// Home Assistant's button, a press a step.
    Button,
    /// `svolder set volume up`, or down.
    Command,
}

const PRESSES: [Press; 3] = [Press::Page, Press::Button, Press::Command];

/// Ask for `by` steps by `press` on a volume shown at `shown`.
fn press(handle: &DeviceHandle, press: Press, shown: i64, by: i64) {
    let volume = || "volume".to_string();
    match press {
        Press::Page => {
            let writer = &handle.writer;
            drop(writer.press(Origin::Web, volume(), shown + by, by, Mode::Latest));
        }
        Press::Button => {
            for _ in 0..by.abs() {
                drop(handle.writer.step(Origin::Mqtt, volume(), by > 0, 127));
            }
        }
        Press::Command => {
            let command = Command::Set {
                key: volume(),
                value: if by > 0 { "up" } else { "down" }.to_string(),
                step: by.abs(),
                no_wait: false,
            };
            drop(handle.writer.submit(Origin::Socket, command, Mode::Ordered));
        }
    }
}

/// A Freya 2 last heard at 50, switched off and on again at `raw`, whose answers take `late`: it has
/// just reported its power.
async fn back_on(raw: u8, late: u64) -> (Arc<svolder_ble::FakeTransport>, DeviceHandle) {
    let (transport, handle) = linked("freya2", FREYA_VOLUME, 50).await;
    tokio::time::sleep(Duration::from_secs(5)).await;
    transport.answer_late(Duration::from_millis(late));
    off_and_on(&transport, raw);
    (transport, handle)
}

/// The volume ends where the lower level and then the steps down take it from where the device came
/// back. Steps up count too where the device has said its level by then, and are refused before that.
/// Once moved, the volume is never above the step it ends at, but for the lower level itself.
#[tokio::test(start_paused = true)]
async fn a_press_right_after_a_lower_volume_goes_from_it() {
    for way in WAYS {
        for step in PRESSES {
            for late in [30, 300] {
                for after in [1, 20, 45] {
                    for (stands, by) in [(50, 3), (50, -2), (20, 3), (20, -2)] {
                        let case = format!("{way:?} 30, {step:?} {by} {after} ms on, at {stands}");
                        let (transport, handle) = back_on(stands, late).await;
                        tokio::time::sleep(Duration::from_millis(5)).await;
                        let _asked = ask(&handle, way, 30, 1);
                        tokio::time::sleep(Duration::from_millis(after)).await;
                        press(&handle, step, 50, by);
                        let seen = only(&levels(&transport, Duration::from_millis(900)).await);
                        let lowered = i64::from(stands).min(30);
                        let end = match by > 0 && after + 5 < late {
                            true => lowered,
                            false => lowered + by,
                        };
                        assert_eq!(seen.last(), Some(&end), "{case}: {seen:?}");
                        let most = seen[1..].iter().max().copied();
                        assert!(most <= Some(end.max(30)), "{case}: {seen:?}");
                    }
                }
            }
        }
    }
}
