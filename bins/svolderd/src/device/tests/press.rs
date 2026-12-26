// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! A press of a volume over the real session: it waits behind another control's write while the
//! knob is turned, whose report the session reads before it writes the press.

use super::climb::{
    FREYA_POWER, FREYA_VOLUME, VOLUME, at, balance, highest, level, linked, settled_at, turn,
};
use super::*;
use crate::writer::{Glided, Mode, Origin, Outcome};

/// A front end's way to press the volume.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Way {
    /// A relative step whose echo is waited for: the command line's.
    Waited,
    /// A relative step that waits for nothing: a key of the terminal.
    Unwaited,
    /// The web page's: the level it came to and how far it went.
    Page,
}

const WAYS: [Way; 3] = [Way::Waited, Way::Unwaited, Way::Page];

/// Press the volume by `by`, which the page counts from `from`, and answer with the level it is told,
/// if it is told one.
fn press(
    handle: &DeviceHandle,
    way: Way,
    from: i64,
    by: i64,
) -> impl Future<Output = Option<i64>> + Send + use<> {
    let value = if by < 0 { "down" } else { "up" };
    let command = Command::Set {
        key: "volume".into(),
        value: value.into(),
        step: by.abs(),
        no_wait: way == Way::Unwaited,
    };
    let writer = &handle.writer;
    let answer = match way {
        Way::Page => {
            let pressed = writer.press(Origin::Web, "volume".into(), from + by, by, Mode::Latest);
            futures::future::Either::Left(async move {
                match pressed.await.expect("an answer") {
                    Glided::Landed(response) => response,
                    other => panic!("{other:?}"),
                }
            })
        }
        _ => {
            let pressed = writer.submit(Origin::Socket, command, Mode::Ordered);
            futures::future::Either::Right(async move {
                match pressed.await.expect("an answer") {
                    Outcome::Done(response) => response,
                    other => panic!("{other:?}"),
                }
            })
        }
    };
    async move {
        match answer.await {
            Response::Value(vo) => vo.raw.as_i64(),
            Response::Ack => None,
            other => panic!("{other:?}"),
        }
    }
}

/// A press that waits behind another control's write, whose answer takes 100 ms, goes from where the
/// knob was turned to meanwhile, from every front end and at any moment of the wait: `+` from 10 ends
/// at 11 and `-` at 9, never above that on the way, and the answer says so. With no knob turned it
/// goes from where the volume was.
#[tokio::test(start_paused = true)]
async fn a_press_behind_another_controls_write_goes_from_a_knob_turned_down() {
    for way in WAYS {
        for by in [1, -1, 5, -5] {
            for phase in (0..90).step_by(10) {
                for turned in [Some(10), None] {
                    let case = format!("{way:?} by {by} at {phase}, knob {turned:?}");
                    let (transport, handle) = settled_at(63).await;
                    transport.answer_late(Duration::from_millis(100));
                    let _written = balance(&handle);
                    tokio::time::sleep(Duration::from_millis(phase)).await;
                    let pressed = press(&handle, way, 63, by);
                    tokio::task::yield_now().await;
                    if let Some(raw) = turned {
                        turn(&transport, raw);
                    }
                    let ended = turned.map_or(63, i64::from) + by;
                    let top = highest(&transport, Duration::from_secs(1));
                    let (told, top) = tokio::join!(pressed, top);
                    let start = turned.map_or(63, i64::from);
                    assert_eq!((at(&transport), top), (ended, ended.max(start)), "{case}");
                    let expected = (way != Way::Unwaited).then_some(ended);
                    assert_eq!(told, expected, "{case}");
                    let read = handle.feed.borrow().current(VOLUME);
                    assert_eq!(read, Some(ended), "{case}");
                }
            }
        }
    }
}

/// Presses that wait together each count once from where the knob was turned to, the first counted
/// again and the ones behind it going on from that, whether or not an echo is waited for. A `-` that
/// waits for no echo is never above the reading less its step, with no knob turned too.
#[tokio::test(start_paused = true)]
async fn presses_that_wait_together_each_count_once_from_a_knob_turned_down() {
    for way in [Way::Waited, Way::Unwaited] {
        for (steps, ended) in [
            ([1, 1, 1], 13),
            ([-1, -1, -1], 7),
            ([1, 1, -1], if way == Way::Waited { 11 } else { 9 }),
            ([-1, 1, 1], 11),
        ] {
            let (transport, handle) = settled_at(63).await;
            transport.answer_late(Duration::from_millis(100));
            let _written = balance(&handle);
            let mut pressed = Vec::new();
            for by in steps {
                pressed.push(press(&handle, way, 63, by));
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
            turn(&transport, 10);
            futures::future::join_all(pressed).await;
            tokio::time::sleep(Duration::from_secs(1)).await;
            assert_eq!(at(&transport), ended, "{way:?} {steps:?}");
        }
    }
}

/// A key's presses while the echo of an earlier one is on its way take that echo for what it is:
/// `-`, `+`, `+` within it ends one step up, as pressed.
#[tokio::test(start_paused = true)]
async fn a_presss_own_echo_does_not_count_the_next_ones_again() {
    let (transport, handle) = settled_at(63).await;
    for echo in [30, 50, 100] {
        transport.answer_late(Duration::from_millis(echo));
        let before = at(&transport);
        for by in [-1, 1, 1] {
            press(&handle, Way::Unwaited, before, by).await;
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
        assert_eq!(at(&transport), before + 1, "echoes take {echo} ms");
    }
}

/// The page's second press waits for its first, which was counted again: it goes one step on from
/// there, though the page counted it from what it asked for first.
#[tokio::test(start_paused = true)]
async fn the_pages_next_press_goes_on_from_one_counted_again() {
    for (by, ended) in [(1, 12), (-1, 8)] {
        let (transport, handle) = settled_at(63).await;
        transport.answer_late(Duration::from_millis(100));
        let _written = balance(&handle);
        let first = press(&handle, Way::Page, 63, by);
        tokio::time::sleep(Duration::from_millis(50)).await;
        let second = press(&handle, Way::Page, 63 + by, by);
        turn(&transport, 10);
        let told = tokio::join!(first, second);
        assert_eq!(told, (Some(10 + by), Some(ended)));
        assert_eq!(at(&transport), ended);
    }
}

/// A press between a mute and an unmute goes from a knob turned down while it waited, from every front
/// end; so does the page's press on a muted device that comes to more than three quarters.
#[tokio::test(start_paused = true)]
async fn a_press_on_a_muted_device_goes_from_a_knob_turned_down() {
    let mute = |handle: &DeviceHandle, on: &str| {
        let command = Command::Set {
            key: "mute".into(),
            value: on.into(),
            step: 1,
            no_wait: false,
        };
        handle.writer.submit(Origin::Socket, command, Mode::Ordered)
    };
    for (way, from, by) in [
        (Way::Waited, 63, 1),
        (Way::Unwaited, 63, 1),
        (Way::Page, 63, 1),
        (Way::Page, 94, 3),
    ] {
        let (transport, handle) = settled_at(from).await;
        mute(&handle, "on").await.expect("an answer");
        transport.answer_late(Duration::from_millis(100));
        let _written = balance(&handle);
        let pressed = press(&handle, way, i64::from(from), by);
        let unmuted = mute(&handle, "off");
        tokio::time::sleep(Duration::from_millis(50)).await;
        turn(&transport, 10);
        pressed.await;
        unmuted.await.expect("an answer");
        assert_eq!(at(&transport), 10 + by, "{way:?} from {from} by {by}");
    }
}

/// A lowering on the terminal's bar, however low, and the page's touch on a volume, are not written
/// over a knob turned below them while they waited: they are answered with its level.
#[tokio::test(start_paused = true)]
async fn a_lowering_or_a_touch_is_not_written_over_a_knob_turned_below_it() {
    // The volume, and where the bar is dragged; none for a touch.
    for (from, dragged) in [
        (110, None),
        (110, Some(100)),
        (120, Some(90)),
        (90, Some(85)),
        (95, Some(94)),
        (60, Some(40)),
    ] {
        let case = format!("from {from}, dragged to {dragged:?}");
        let (transport, handle) = settled_at(from).await;
        transport.answer_late(Duration::from_millis(100));
        let _written = balance(&handle);
        let shared = Arc::clone(&transport);
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(50)).await;
            turn(&shared, 10);
        });
        let from = i64::from(from);
        let told = match dragged {
            None => press(&handle, Way::Page, from, 0).await,
            Some(to) => {
                let writer = &handle.writer;
                let dragged = writer.set_from(Origin::Socket, "volume".into(), to, from, None);
                match dragged.await.expect("an answer") {
                    Outcome::Done(Response::Value(vo)) => vo.raw.as_i64(),
                    other => panic!("{case}: {other:?}"),
                }
            }
        };
        assert_eq!(told, Some(10), "{case}");
        let top = highest(&transport, Duration::from_secs(1)).await;
        assert_eq!(top, 10, "{case}");
    }
}

/// A press that waits for nothing is refused while a device that came back on has not said where its
/// volume stands, and one that waits goes from what it says. The next one goes from there.
#[tokio::test(start_paused = true)]
async fn a_press_does_not_go_from_a_volume_before_the_device_came_back_on() {
    for (way, by, ended) in [
        (Way::Unwaited, 1, 40),
        (Way::Unwaited, -1, 40),
        (Way::Waited, 1, 41),
        (Way::Waited, -1, 39),
        (Way::Page, -1, 39),
    ] {
        let (transport, handle) = linked("freya2", FREYA_VOLUME, 63).await;
        tokio::time::sleep(Duration::from_secs(5)).await;
        transport.answer_late(Duration::from_millis(100));
        {
            let device = transport.device();
            let mut device = device.lock().expect("the fake device");
            device.set_raw(FREYA_VOLUME, Value::U8(40));
        }
        let turned = |on| Message::status(FREYA_POWER, Value::Bool(on));
        transport.push(&[turned(false), turned(true)]);
        tokio::time::sleep(Duration::from_millis(50)).await;
        let read = handle.feed.borrow().current(FREYA_VOLUME);
        assert_eq!(read, Some(63), "the volume is not read yet");
        match way {
            Way::Unwaited => {
                let command = Command::Set {
                    key: "volume".into(),
                    value: if by < 0 { "down" } else { "up" }.into(),
                    step: 1,
                    no_wait: true,
                };
                let writer = &handle.writer;
                let answer = writer.submit(Origin::Socket, command, Mode::Ordered).await;
                let words = match answer.expect("an answer") {
                    Outcome::Done(Response::Error { message, .. }) => message,
                    other => panic!("{other:?}"),
                };
                assert_eq!(words, "no current value for volume");
            }
            _ => assert_eq!(press(&handle, way, 63, by).await, Some(ended)),
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
        assert_eq!(level(&transport, FREYA_VOLUME), ended, "{way:?} by {by}");
        press(&handle, Way::Unwaited, ended, 1).await;
        tokio::time::sleep(Duration::from_secs(1)).await;
        assert_eq!(
            level(&transport, FREYA_VOLUME),
            ended + 1,
            "{way:?} by {by}"
        );
    }
}

/// A press above three quarters that comes to a climb goes with it: a knob turned down ends it, and
/// nothing is written.
#[tokio::test(start_paused = true)]
async fn a_press_that_climbs_ends_with_its_climb() {
    for (from, by) in [(100, 1), (94, 3)] {
        let (transport, handle) = settled_at(from).await;
        transport.answer_late(Duration::from_millis(100));
        let _written = balance(&handle);
        let (writer, to) = (&handle.writer, i64::from(from) + by);
        let pressed = writer.press(Origin::Web, "volume".into(), to, by, Mode::Latest);
        tokio::time::sleep(Duration::from_millis(50)).await;
        turn(&transport, 10);
        pressed.await.expect("an answer");
        let top = highest(&transport, Duration::from_secs(4)).await;
        assert_eq!(top, 10, "from {from} by {by}");
        assert_eq!(*handle.writer.climb().borrow(), None);
    }
}

/// A press, the knob turned down before its echo is read, and another press: that one goes from the
/// knob by itself, however much later it comes, and not with the first one's step on top.
#[tokio::test(start_paused = true)]
async fn a_press_after_a_knob_turned_down_does_not_count_the_one_before_it_again() {
    for by in [1, 10] {
        for turned in [5, 20, 29] {
            for later in [200, 1000, 3000, 4800, 5200] {
                let (transport, handle) = settled_at(90).await;
                press(&handle, Way::Unwaited, 90, by).await;
                tokio::time::sleep(Duration::from_millis(turned)).await;
                turn(&transport, 40);
                tokio::time::sleep(Duration::from_millis(later)).await;
                press(&handle, Way::Unwaited, 40, by).await;
                tokio::time::sleep(Duration::from_secs(1)).await;
                let case = format!("by {by}, knob after {turned} ms, next after {later} ms");
                assert_eq!(at(&transport), 40 + by, "{case}");
            }
        }
    }
}

/// A knob turned to the very step a waiting `-` was worked out to: that press goes one step below
/// it, and the `+` that waits behind it takes that step back, no more.
#[tokio::test(start_paused = true)]
async fn a_knob_turned_to_the_step_of_a_waiting_press_is_not_taken_for_its_echo() {
    for (from, first, second, ended) in [(94, -1, 1, 93), (94, -5, 5, 89)] {
        let (transport, handle) = settled_at(from).await;
        transport.answer_late(Duration::from_millis(60));
        let _written = balance(&handle);
        let _first = press(&handle, Way::Unwaited, i64::from(from), first);
        let _second = press(&handle, Way::Unwaited, i64::from(from), second);
        tokio::time::sleep(Duration::from_millis(50)).await;
        turn(&transport, u8::try_from(i64::from(from) + first).unwrap());
        let top = highest(&transport, Duration::from_secs(1)).await;
        assert_eq!((at(&transport), top), (ended, ended), "from {from}");
    }
}

/// A level sent without waiting is on its way to the device as the knob is turned to 10: a touch on
/// the page's dial, and a drag down in the terminal's bar, asked for just before or just after the
/// turn, take the volume to the knob's level once it has landed. Neither is dropped as "lower
/// already", which would leave the level sent.
#[tokio::test(start_paused = true)]
async fn a_touch_or_a_drag_down_takes_back_a_louder_level_on_its_way() {
    for (from, sent, dragged) in [(63, 95, None), (110, 120, Some(100))] {
        for turned in [1, 5, 15, 40] {
            for asked in [0, 1, 6, 20, 45] {
                if turned >= asked.max(20) {
                    // It goes out 20 ms after the level sent at the soonest, before the turn here.
                    continue;
                }
                let case =
                    format!("{sent} on its way, knob after {turned}, asked after {asked} ms");
                let (transport, handle) = settled_at(from).await;
                transport.land_late(Duration::from_millis(60));
                let command = Command::Set {
                    key: "volume".into(),
                    value: sent.to_string(),
                    step: 1,
                    no_wait: true,
                };
                let quick = handle.writer.submit(Origin::Socket, command, Mode::Ordered);
                quick.await.expect("an answer");
                let shared = Arc::clone(&transport);
                tokio::spawn(async move {
                    tokio::time::sleep(Duration::from_millis(turned)).await;
                    turn(&shared, 10);
                });
                tokio::time::sleep(Duration::from_millis(asked)).await;
                match dragged {
                    None => {
                        press(&handle, Way::Page, i64::from(from), 0).await;
                    }
                    Some(to) => {
                        let writer = &handle.writer;
                        let (volume, from) = ("volume".into(), from.into());
                        let dragged = writer.set_from(Origin::Socket, volume, to, from, None);
                        dragged.await.expect("an answer");
                    }
                }
                tokio::time::sleep(Duration::from_secs(2)).await;
                let read = handle.feed.borrow().current(VOLUME);
                assert_eq!((at(&transport), read), (10, Some(10)), "{case}");
            }
        }
    }
}
