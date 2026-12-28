// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What the writer's line does with a walk: a mute, a power-off and a lowering in the middle of one, a
//! press down at the bottom as one begins, and the echoes of one that are lost.

use super::*;

const POWER: FunctionId = FunctionId::one(10);

/// A preamplifier with a switch for its power that takes its time.
const SWITCHED: &str = r#"
schema = 1
name = "switched"
display = "Switched"
product_id = 1
min_firmware = 0
family = "preamp"
write_settle_ms = 250
walk_step_ms = 300
echoes_unchanged = false

[[control]]
id = [4]
key = "mute"
label = "Mute"
kind = "toggle"
mutes_output = true

[[control]]
id = [6]
key = "volume"
label = "Volume"
kind = "level"
range = [0, 127]

[[control]]
id = [10]
key = "power"
label = "Power"
kind = "toggle"
powers_output = true
"#;

pub(super) fn switched() -> Registry {
    Registry::from_sources(vec![("switched".into(), SWITCHED.into())]).expect("it loads")
}

/// The same device, as the Kara takes its writes.
const SWITCHES: Manner = Manner {
    profile: "switched",
    ..KARA
};

/// What takes sound away goes out at once in the middle of a walk, in whatever order it is asked for,
/// and does not wait for what lets sound through.
#[tokio::test(start_paused = true)]
async fn a_mute_a_power_off_and_a_lowering_do_not_wait_for_a_walk() {
    for (from, to) in [(30, 80), (80, 30)] {
        for order in [
            &["lower", "mute", "off"][..],
            &["off", "lower", "mute"],
            &["mute", "raise", "off"],
            &["raise", "lower", "off"],
            &["raise", "mute", "lower", "off"],
        ] {
            for at in (0..300).step_by(50) {
                let rig = Rig::at(from, SWITCHES).await;
                rig.to(Way::Unwaited, to, 0);
                tokio::time::sleep(ms(1500 + at)).await;
                let asked = Instant::now();
                for what in order {
                    match *what {
                        "lower" => rig.to(Way::Slider, 20, 0),
                        "raise" => rig.to(Way::Slider, 90, 0),
                        "mute" => rig.set("mute", "on", 1, false),
                        _ => rig.set("power", "off", 1, false),
                    };
                }
                let passed = rig.level();
                let loudest = rig.loudest(ms(40_000)).await;
                let case = format!("{from} to {to}, {order:?} at {at}");
                assert_eq!(rig.reads(POWER), Some(Value::Bool(false)), "{case}");
                assert!(rig.written(POWER, asked)[0].0 <= 60, "{case}");
                if order.contains(&"mute") {
                    assert!(rig.muted(), "{case}");
                    assert!(rig.written(MUTE, asked)[0].0 <= 60, "{case}");
                }
                if order.contains(&"lower") {
                    assert_eq!(rig.level(), 20, "{case}");
                    let lower = rig.written(VOLUME, asked)[0];
                    assert!(lower.0 <= 60 && lower.1 == 20, "{case}: {lower:?}");
                    assert!(loudest <= passed + 7, "{case}: {loudest}");
                }
                assert!(loudest <= 80, "{case}: {loudest}");
            }
        }
    }
}

/// A raise that waits for the end of a walk is dropped as the device is switched off, and does not go
/// out once it is on again: whoever asked for it is not told that the volume goes there.
#[tokio::test(start_paused = true)]
async fn a_power_off_drops_the_raise_that_waits_for_a_walk() {
    for (from, to) in [(30, 80), (80, 30)] {
        for (nth, way) in WAYS.into_iter().enumerate() {
            let rig = Rig::at(from, SWITCHES).await;
            rig.to(Way::Unwaited, to, 0);
            tokio::time::sleep(ms(1500 + 40 * nth as u64)).await;
            let asked = Instant::now();
            let told = rig.to(way, 90, 1);
            tokio::time::sleep(ms(30)).await;
            rig.set("power", "off", 1, false);
            tokio::time::sleep(ms(500)).await;
            rig.set("power", "on", 1, false);
            tokio::time::sleep(ms(30_000)).await;
            let case = format!("{way:?}, {from} to {to}");
            assert_eq!(rig.written(VOLUME, asked), [], "{case}");
            assert_eq!(rig.level(), to, "{case}");
            assert_eq!(
                rig.written(POWER, asked).last().map(|on| on.1),
                Some(1),
                "{case}"
            );
            let told = told.await.unwrap();
            let waits = (told.after < ms(40)).then_some(90);
            assert!(
                [None, Some(to), waits].contains(&told.on_way()),
                "{case}: {told:?}"
            );
        }
    }
}

/// Presses down while a level goes up from the bottom end that where the device stands, though it has
/// not reported a step of it yet; near its end they count from there.
#[tokio::test(start_paused = true)]
async fn a_press_down_at_the_bottom_ends_the_way_up() {
    for (from, to) in [(0, 40), (2, 40), (0, 3), (0, 2)] {
        for at in [0, 20, 60, 200, 290, 340, 700, 1000] {
            for downs in [1, 3] {
                let rig = Rig::at(from, KARA).await;
                rig.to(Way::Slider, to, 0);
                tokio::time::sleep(ms(at)).await;
                let passed = rig.level();
                let reads = rig.reading();
                let mut end = to;
                for _ in 0..downs {
                    end = if end > reads + 2 { reads } else { end };
                    end = (end - 1).max(0);
                }
                let told: Vec<_> = (0..downs).map(|_| rig.button(false)).collect();
                let loudest = rig.loudest(ms(20_000)).await;
                let case = format!("{from} to {to}, {downs} at {at}");
                assert_eq!(rig.level(), end, "{case}");
                assert!(loudest <= end.max(passed + 3), "{case}: {loudest}");
                for told in told {
                    assert!(!told.await.unwrap().failed(), "{case}");
                }
            }
        }
    }
}

/// The reports of a walk are lost for a while, from its write on or later: a press goes from where that
/// walk ends, or from the lower level that the device says next, and takes the volume no higher. One down
/// far below the end goes from what the device said last.
#[tokio::test(start_paused = true)]
async fn a_press_while_the_echoes_of_a_walk_are_lost_does_not_go_from_the_level_before() {
    for (from, to) in [(80, 40), (30, 60)] {
        for heard in [0, 500, 650, 800] {
            for lost in [250, 400, 1500, 5000, 25_000] {
                for (up, before) in [(true, true), (true, false), (false, true), (false, false)] {
                    let rig = Rig::at(from, KARA).await;
                    rig.to(Way::Slider, to, 1);
                    tokio::time::sleep(ms(heard)).await;
                    rig.transport.lose_answers(true);
                    tokio::time::sleep(ms(lost)).await;
                    let (passed, reads) = (rig.level(), rig.reading());
                    if before {
                        rig.button(up);
                    }
                    rig.transport.lose_answers(false);
                    if !before {
                        rig.button(up);
                    }
                    let loudest = rig.loudest(ms(40_000)).await;
                    let end = match up {
                        true => to + 1,
                        false if to > reads + 2 => reads - 1,
                        false => to - 1,
                    };
                    let case =
                        format!("{from} to {to}, {up}, lost for {lost} after {heard}, {before}");
                    assert!(rig.level() <= end, "{case}: {}", rig.level());
                    assert!(loudest <= end.max(passed + 1), "{case}: {loudest}");
                    assert!(lost > 400 || rig.level() == end, "{case}: {}", rig.level());
                }
            }
        }
    }
}

/// The reports of a walk down are lost for a while, or its link, and a step up is asked for meanwhile or
/// soon after. Who asked is told where the volume ends, or that nothing has confirmed the step, and
/// the next one is one step from where the volume is then.
#[tokio::test(start_paused = true)]
async fn a_step_up_that_is_lost_in_a_walk_down_is_not_called_done() {
    let mut seen = Vec::new();
    for link in [false, true] {
        for way in 0..3 {
            for heard in [700, 1500] {
                for at in (0..5000).step_by(150) {
                    let rig = Rig::at(60, KARA).await;
                    rig.to(Way::Command, 20, 1);
                    tokio::time::sleep(ms(heard)).await;
                    match link {
                        true => rig.transport.sever(),
                        false => rig.transport.lose_answers(true),
                    }
                    let press = || match way {
                        0 => rig.button(true),
                        1 => rig.step(1, false),
                        _ => rig.press(20, 1),
                    };
                    tokio::time::sleep(ms(at.min(2500))).await;
                    let mut told = (at < 2500).then(press);
                    tokio::time::sleep(ms(2500 - at.min(2500))).await;
                    rig.transport.lose_answers(false);
                    if at >= 2500 {
                        tokio::time::sleep(ms(at - 2500)).await;
                        told = Some(press());
                    }
                    tokio::time::sleep(ms(10_000)).await;
                    let told = told.expect("a press").await.unwrap();
                    let end = rig.level();
                    let says = told.ends();
                    if says.is_some_and(|says| says != end) {
                        seen.push(format!(
                            "link {link}, way {way}, {heard}+{at}: {end}, {told:?}"
                        ));
                    }
                    let next = rig.press(end, 1);
                    tokio::time::sleep(ms(5_000)).await;
                    if rig.level() != end + 1 {
                        let after = rig.level();
                        let next = next.await.unwrap();
                        seen.push(format!(
                            "link {link}, way {way}, {heard}+{at}: {end}, then {after}, {next:?}"
                        ));
                    }
                }
            }
        }
    }
    assert!(seen.is_empty(), "{seen:#?}");
}
