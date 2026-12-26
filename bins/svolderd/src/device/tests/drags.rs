// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! A drag on the web page's ruler over the real session, while the level turns out to be below the
//! finger and not by the drag's own doing: the device came back lower, or a knob was turned. A
//! finger on its way down then raises nothing, and has the volume again once it has come down to
//! it.

use super::climb::{FREYA_VOLUME, level, linked};
use super::unheard::{Told, Way, ask, back_on, levels, off_and_on, only, put, turn};
use super::*;
use crate::writer::{Mode, Origin};

type Fake = Arc<svolder_ble::FakeTransport>;

/// The next step of the drag 7, and what the device's volume does in the next `millis`.
async fn drag(transport: &Fake, handle: &DeviceHandle, raw: i64, millis: u64) -> Vec<i64> {
    let _told = ask(handle, Way::Dial, raw, 7);
    only(&levels(transport, Duration::from_millis(millis)).await)
}

/// The drag goes on from `lower`, the device's level, which the finger is above: nothing raises it
/// until the finger has come down to it, and then it follows both ways.
async fn takes_over_at(
    transport: &Fake,
    handle: &DeviceHandle,
    above: &[i64],
    lower: i64,
    case: &str,
) {
    for &raw in above {
        let seen = drag(transport, handle, raw, 400).await;
        assert_eq!(seen, [lower], "{case}: the finger at {raw}");
    }
    let (told, _) = ask(handle, Way::Dial, above[0], 7)
        .await
        .expect("an answer");
    assert_eq!(
        told,
        Told::Level(Some(lower)),
        "{case}: it is told the level"
    );
    assert_eq!(
        drag(transport, handle, lower - 2, 400).await.last(),
        Some(&(lower - 2)),
        "{case}"
    );
    assert_eq!(
        drag(transport, handle, lower + 3, 400).await.last(),
        Some(&(lower + 3)),
        "{case}"
    );
    ask(handle, Way::Dial, lower + 20, 8)
        .await
        .expect("an answer");
    assert_eq!(
        level(transport, FREYA_VOLUME),
        lower + 20,
        "{case}: the next drag"
    );
}

/// The finger rests on the needle, where the volume is shown, as the device says that it is lower.
#[tokio::test(start_paused = true)]
async fn a_finger_that_rests_where_the_volume_was_shown_does_not_raise_it() {
    for down in [118, 119, 60] {
        let (transport, handle) = back_on(40, 300).await;
        tokio::time::sleep(Duration::from_millis(200)).await;
        handle.writer.hold("volume".to_string(), 120, 7);
        tokio::time::sleep(Duration::from_millis(200)).await;
        takes_over_at(
            &transport,
            &handle,
            &[down, down + 1, 41],
            40,
            &format!("{down}"),
        )
        .await;
    }
}

/// The finger takes hold just behind a lower level another front end has asked for, where the
/// volume is still shown as it was.
#[tokio::test(start_paused = true)]
async fn a_finger_that_takes_hold_behind_a_level_just_asked_for_does_not_raise_it() {
    for next in (1..700).step_by(23) {
        let (transport, handle) = linked("freya2", FREYA_VOLUME, 90).await;
        transport.answer_late(Duration::from_millis(300));
        let _other = ask(&handle, Way::Slider, 40, 0);
        tokio::time::sleep(Duration::from_millis(40)).await;
        handle.writer.hold("volume".to_string(), 90, 7);
        tokio::time::sleep(Duration::from_millis(next)).await;
        let case = format!("a step {next} ms on");
        takes_over_at(&transport, &handle, &[88, 60], 40, &case).await;
    }
}

/// A finger that takes hold where the volume is, on a device that has said so, turns it at once.
#[tokio::test(start_paused = true)]
async fn a_finger_that_takes_hold_of_the_level_heard_has_it() {
    let (transport, handle) = linked("freya2", FREYA_VOLUME, 40).await;
    handle.writer.hold("volume".to_string(), 40, 7);
    for raw in [44, 42, 50] {
        assert_eq!(drag(&transport, &handle, raw, 100).await.last(), Some(&raw));
    }
}

/// The finger comes down to exactly the level the device was turned to, which asks for nothing: the
/// page says that it is there, and it has the volume again, up as well as down. One that only says
/// it is there while the device reads lower has not.
#[tokio::test(start_paused = true)]
async fn a_finger_that_comes_down_to_the_very_level_has_the_volume_again() {
    for knob in [40, 0] {
        for (there, follows) in [(i64::from(knob), true), (i64::from(knob) + 1, false)] {
            let (transport, handle) = linked("freya2", FREYA_VOLUME, 60).await;
            let hold = |raw| handle.writer.hold("volume".to_string(), raw, 7);
            hold(60);
            put(&transport, knob);
            transport.push(&[Message::status(FREYA_VOLUME, Value::U8(knob))]);
            tokio::time::sleep(Duration::from_millis(100)).await;
            let above = drag(&transport, &handle, i64::from(knob) + 1, 400).await;
            assert_eq!(above, [i64::from(knob)], "one above {knob}");
            hold(there);
            tokio::time::sleep(Duration::from_millis(100)).await;
            for raw in [45, 50, 70] {
                let seen = drag(&transport, &handle, raw, 400).await;
                let ends = if follows { raw } else { i64::from(knob) };
                assert_eq!(seen.last(), Some(&ends), "{knob}, there at {there}: {raw}");
            }
        }
    }
}

/// The first step of the drag stands behind a write of the page's that waits for its echo, and the
/// level is heard before it is written: it is not, and neither is the next one.
#[tokio::test(start_paused = true)]
async fn a_drag_whose_first_step_is_not_written_does_not_raise_the_volume_by_its_next() {
    let (transport, handle) = back_on(40, 300).await;
    tokio::time::sleep(Duration::from_millis(20)).await;
    let input = Command::Set {
        key: "gain".into(),
        value: "1".into(),
        step: 1,
        no_wait: false,
    };
    let _input = handle.writer.submit(Origin::Web, input, Mode::Ordered);
    assert_eq!(drag(&transport, &handle, 89, 700).await, [40]);
    takes_over_at(&transport, &handle, &[88, 60], 40, "behind a write").await;
}

/// The device's knob, or another front end, turns the volume down under the finger, which goes on
/// down.
#[tokio::test(start_paused = true)]
async fn a_level_turned_down_under_the_finger_is_not_raised_by_it() {
    for by_knob in [true, false] {
        let (transport, handle) = linked("freya2", FREYA_VOLUME, 90).await;
        assert_eq!(drag(&transport, &handle, 80, 500).await.last(), Some(&80));
        match by_knob {
            true => {
                put(&transport, 40);
                transport.push(&[Message::status(FREYA_VOLUME, Value::U8(40))]);
            }
            false => drop(ask(&handle, Way::Slider, 40, 0).await.expect("an answer")),
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
        let case = format!("by the knob {by_knob}");
        takes_over_at(&transport, &handle, &[79, 82, 60], 40, &case).await;
    }
}

/// Another front end turns the volume down while the finger moves: whether a step of the drag comes
/// just before it or behind it, before that level is read or after, it stays down.
#[tokio::test(start_paused = true)]
async fn a_level_another_front_end_asks_for_among_the_drags_steps_stands() {
    for late in [0, 30, 300] {
        for apart in [1, 7, 25, 90] {
            for before in 0..3 {
                let case = format!("answers after {late} ms, {apart} ms apart, {before} before");
                let (transport, handle) = linked("freya2", FREYA_VOLUME, 90).await;
                transport.answer_late(Duration::from_millis(late));
                let steps = [88, 85, 80, 78, 70, 66];
                let mut other = None;
                for (n, raw) in steps.into_iter().enumerate() {
                    if n == before + 1 {
                        other = Some(ask(&handle, Way::Slider, 40, 0));
                        tokio::time::sleep(Duration::from_millis(apart)).await;
                    }
                    let _step = ask(&handle, Way::Dial, raw, 7);
                    tokio::time::sleep(Duration::from_millis(apart)).await;
                }
                other.expect("asked").await.expect("an answer");
                let seen = levels(&transport, Duration::from_secs(3)).await;
                assert_eq!(only(&seen).last(), Some(&40), "{case}: {seen:?}");
                takes_over_at(&transport, &handle, &[65, 50], 40, &case).await;
            }
        }
    }
}

/// The same while a step of the drag waits for the device to say where the volume stands: the steps
/// after the other front end's go no higher, whenever they come.
#[tokio::test(start_paused = true)]
async fn a_level_another_front_end_asks_for_during_the_wait_stands() {
    for late in [30, 300, 900] {
        for next in (0..2 * late + 100).step_by(10) {
            let case = format!("answers after {late} ms, the last step {next} ms on");
            let (transport, handle) = back_on(60, late).await;
            tokio::time::sleep(Duration::from_millis(20)).await;
            let _step = ask(&handle, Way::Dial, 118, 7);
            tokio::time::sleep(Duration::from_millis(5)).await;
            let _other = ask(&handle, Way::Slider, 22, 0);
            tokio::time::sleep(Duration::from_millis(5)).await;
            let _step = ask(&handle, Way::Dial, 117, 7);
            tokio::time::sleep(Duration::from_millis(next)).await;
            let _step = ask(&handle, Way::Dial, 107, 7);
            let seen = levels(&transport, Duration::from_secs(5)).await;
            let falls = only(&seen).windows(2).all(|two| two[1] < two[0]);
            assert!(falls, "{case}: {seen:?}");
            assert_eq!(only(&seen).last(), Some(&22), "{case}: {seen:?}");
        }
    }
}

/// The finger is down since before the device was switched off and on, or since before the link was
/// lost, and moves on at any time: before the level is heard, and after.
#[tokio::test(start_paused = true)]
async fn a_finger_down_since_before_the_device_came_back_does_not_raise_it() {
    for lost in [false, true] {
        for first in [20, 150, 290, 300, 310, 1000] {
            let case = format!("link lost {lost}, on after {first} ms");
            let (transport, handle) = linked("freya2", FREYA_VOLUME, 90).await;
            assert_eq!(drag(&transport, &handle, 80, 5000).await.last(), Some(&80));
            transport.answer_late(Duration::from_millis(300));
            match lost {
                false => off_and_on(&transport, 40),
                true => {
                    put(&transport, 40);
                    transport.sever();
                    let mut feed = handle.feed.clone();
                    feed.wait_for(|feed| !feed.connected).await.expect("down");
                    feed.wait_for(|feed| feed.connected).await.expect("up");
                }
            }
            tokio::time::sleep(Duration::from_millis(first)).await;
            takes_over_at(&transport, &handle, &[78, 81, 60], 40, &case).await;
        }
    }
}

/// A drag that waits keeps waiting, whatever its next step: over the level shown nothing says yet
/// what it would be a raise from. The device is left where it is.
#[tokio::test(start_paused = true)]
async fn a_drag_that_waits_goes_over_the_level_shown_no_sooner() {
    for (at, steps) in [(40, [50, 94]), (20, [50, 97]), (20, [110, 121])] {
        for apart in [5, 100] {
            let case = format!("{steps:?} over {at}, {apart} ms apart");
            let (transport, handle) = back_on(at, 300).await;
            tokio::time::sleep(Duration::from_millis(20)).await;
            for raw in steps {
                let (told, _) = ask(&handle, Way::Dial, raw, 7).await.expect("an answer");
                assert_eq!(told, Told::Waits, "{case}");
                tokio::time::sleep(Duration::from_millis(apart)).await;
            }
            let seen = levels(&transport, Duration::from_secs(5)).await;
            assert_eq!(only(&seen), [i64::from(at)], "{case}");
        }
    }
}

/// A step that waited, and that the device turns out to be at, was not the drag's doing: the
/// finger, above it since, does not raise it by going on.
#[tokio::test(start_paused = true)]
async fn a_drag_that_waited_at_the_very_level_heard_does_not_raise_it() {
    let (transport, handle) = back_on(40, 300).await;
    tokio::time::sleep(Duration::from_millis(20)).await;
    for raw in [40, 70] {
        let (told, _) = ask(&handle, Way::Dial, raw, 7).await.expect("an answer");
        assert_eq!(told, Told::Waits, "{raw}");
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    tokio::time::sleep(Duration::from_millis(500)).await;
    takes_over_at(&transport, &handle, &[69, 71], 40, "it waited at 40").await;
}

/// A step that arrives in the same moment as the level is judged by it.
#[tokio::test(start_paused = true)]
async fn a_drags_step_in_the_moment_the_level_is_heard_does_not_raise_it() {
    for step in [60, 111] {
        for micros in (298_000..303_000).step_by(100) {
            let (transport, handle) = back_on(40, 300).await;
            let started = tokio::time::Instant::now();
            tokio::time::sleep(Duration::from_millis(20)).await;
            let _first = ask(&handle, Way::Dial, 110, 7);
            tokio::time::sleep_until(started + Duration::from_micros(micros)).await;
            let seen = drag(&transport, &handle, step, 500).await;
            assert_eq!(seen, [40], "{step} at {micros} us");
        }
    }
}

/// So is one of a drag that had the volume, in the moment a knob turned down is read.
#[tokio::test(start_paused = true)]
async fn a_drags_step_in_the_moment_a_lower_level_is_read_does_not_raise_it() {
    for time in 0..40 {
        let (transport, handle) = linked("freya2", FREYA_VOLUME, 90).await;
        assert_eq!(drag(&transport, &handle, 80, 500).await.last(), Some(&80));
        put(&transport, 40);
        transport.push(&[Message::status(FREYA_VOLUME, Value::U8(40))]);
        let mut feed = handle.feed.clone();
        let read = feed.wait_for(|feed| feed.current(FREYA_VOLUME) == Some(40));
        drop(read.await.expect("the knob is read"));
        let seen = drag(&transport, &handle, 78, 500).await;
        assert_eq!(seen, [40], "time {time}");
    }
}

/// A knob turned down while the drag's climb is under way: the climb's step on its way is taken
/// back to the knob's level, and that write gives the finger above it no hold.
#[tokio::test(start_paused = true)]
async fn a_climb_taken_back_to_a_knobs_level_gives_the_drag_no_hold() {
    let mut stayed = 0;
    for after in (0..200).step_by(5) {
        let (transport, handle) = linked("freya2", FREYA_VOLUME, 40).await;
        turn(&transport, true);
        tokio::time::sleep(Duration::from_secs(5)).await;
        transport.answer_late(Duration::from_millis(100));
        let _climbs = ask(&handle, Way::Dial, 110, 7);
        tokio::time::sleep(Duration::from_millis(1000)).await;
        put(&transport, 30);
        transport.push(&[Message::status(FREYA_VOLUME, Value::U8(30))]);
        tokio::time::sleep(Duration::from_millis(after)).await;
        if drag(&transport, &handle, 108, 800).await.last() != Some(&30) {
            continue;
        }
        stayed += 1;
        for raw in [105, 60] {
            let seen = drag(&transport, &handle, raw, 800).await;
            assert_eq!(seen, [30], "{raw}, {after} ms after the knob");
        }
    }
    assert!(stayed > 10, "{stayed} of 40");
}

/// The knob is turned down while the echo of a step up is due, and the step down asked for then is
/// held to the level read as it goes out: that level is the knob's and no step of the drag's, so
/// the drag's next step does not raise it. So it is where the knob comes back to that level later.
#[tokio::test(start_paused = true)]
async fn a_step_held_to_a_knobs_level_gives_the_drag_no_hold() {
    let knob = |transport: &Fake, raw: u8| {
        put(transport, raw);
        transport.push(&[Message::status(FREYA_VOLUME, Value::U8(raw))]);
    };
    // Which of the reports that arrive together is taken first is chance.
    for turn in 0..40 {
        let (transport, handle) = linked("freya2", FREYA_VOLUME, 60).await;
        transport.answer_late(Duration::from_millis(30));
        handle.writer.hold("volume".to_string(), 60, 7);
        let began = tokio::time::Instant::now();
        for (at, step) in [(15, 58), (30, 61), (60, 0), (61, 55)] {
            tokio::time::sleep_until(began + Duration::from_millis(at)).await;
            match step {
                0 => knob(&transport, 10),
                step => drop(ask(&handle, Way::Dial, step, 7)),
            }
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
        assert_eq!(level(&transport, FREYA_VOLUME), 10, "{turn}: the knob's");
        for turned in [None, Some(100), Some(10)] {
            if let Some(raw) = turned {
                knob(&transport, raw);
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
            if turned != Some(100) {
                let seen = drag(&transport, &handle, 58, 400).await;
                assert_eq!(seen, [10], "{turn}: the finger at 58, {turned:?}");
            }
        }
    }
}

/// The drag's own steps, read back late and while more are on their way, are no other hand's: it
/// goes up and down with the finger, and climbs where it may not jump.
#[tokio::test(start_paused = true)]
async fn a_drag_is_not_held_up_by_its_own_steps() {
    for late in [0, 30, 120] {
        for apart in [5, 20, 70] {
            let case = format!("answers after {late} ms, steps {apart} ms apart");
            let (transport, handle) = linked("freya2", FREYA_VOLUME, 40).await;
            turn(&transport, true);
            tokio::time::sleep(Duration::from_secs(5)).await;
            transport.answer_late(Duration::from_millis(late));
            for raw in (41..90).chain((50..89).rev()).chain(51..=80) {
                let _step = ask(&handle, Way::Dial, raw, 7);
                tokio::time::sleep(Duration::from_millis(apart)).await;
            }
            tokio::time::sleep(Duration::from_secs(2)).await;
            assert_eq!(level(&transport, FREYA_VOLUME), 80, "{case}");
            for (raw, ends) in [(120, 120), (110, 110), (124, 124)] {
                handle
                    .writer
                    .drag(Origin::Web, "volume".to_string(), raw, 7, Mode::Latest)
                    .await
                    .expect("an answer");
                tokio::time::sleep(Duration::from_secs(8)).await;
                assert_eq!(level(&transport, FREYA_VOLUME), ends, "{case}");
            }
        }
    }
}
