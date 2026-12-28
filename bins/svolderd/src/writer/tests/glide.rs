// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use super::*;

/// A relative step and then a glide to 99 wait behind a write whose answer is the timeout, after
/// the volume was read at 111. The knob is turned down to 51 while they wait, so the volume reads
/// 52 once the step is judged: the step goes out as 52 (the reading plus one), and the glide,
/// asked for as a lowering from 111, is judged again as it goes out, so it raises nothing over the
/// volume the knob and that step left.
#[tokio::test(start_paused = true)]
async fn a_glide_that_waited_is_judged_again_from_the_reading_when_it_goes_out() {
    let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 111)]);
    stand
        .times_out
        .store(true, std::sync::atomic::Ordering::SeqCst);
    stand.gate.forget_permits(1000);
    let stuck = writer.submit(Origin::Socket, set("volume", "111"), Mode::Ordered);
    let glided = glide(&writer, Origin::Mcp, 99);
    let step = writer.submit(Origin::Socket, set("volume", "up"), Mode::Ordered);
    let turned = async {
        tokio::time::sleep(Duration::from_millis(10)).await;
        turn(&stand, 51);
        stand.gate.add_permits(1000);
    };
    let (stuck, glided, step, ()) = tokio::join!(stuck, glided, step, turned);
    assert!(matches!(stuck, Ok(Outcome::Done(_))), "{stuck:?}");
    assert!(matches!(glided, Glided::Landed(_)), "{glided:?}");
    assert!(matches!(step, Ok(Outcome::Done(_))), "{step:?}");
    assert_eq!(volume_steps(&stand), [111, 52, 52]);
}

/// The same wait in the other order: an ordered glide to 99, then a relative step, both behind
/// the stuck write, the volume read at 111 and the knob turned down to 51 just before the next
/// command goes out. The glide was asked for as a lowering, so as it goes out it is no louder than
/// the volume the knob left, and the step after it goes one up from there.
#[tokio::test(start_paused = true)]
async fn an_ordered_glide_then_a_step_that_waited_never_write_over_the_knob() {
    let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 111)]);
    stand
        .times_out
        .store(true, std::sync::atomic::Ordering::SeqCst);
    stand.gate.forget_permits(1000);
    let stuck = writer.submit(Origin::Socket, set("volume", "111"), Mode::Ordered);
    let queued = async {
        let glided = writer.glide(Origin::Mcp, "volume".into(), 99, Mode::Ordered);
        let step = async {
            writer
                .submit(Origin::Socket, set("volume", "up"), Mode::Ordered)
                .await
        };
        tokio::join!(glided, step)
    };
    let turned = async {
        tokio::time::sleep(Duration::from_millis(10)).await;
        turn(&stand, 51);
        stand.gate.add_permits(1000);
    };
    let (stuck, (glided, step), ()) = tokio::join!(stuck, queued, turned);
    assert!(matches!(stuck, Ok(Outcome::Done(_))), "{stuck:?}");
    assert!(matches!(glided, Ok(Glided::Landed(_))), "{glided:?}");
    assert!(matches!(step, Ok(Outcome::Done(_))), "{step:?}");
    assert_eq!(volume_steps(&stand), [111, 51, 52]);
}

/// A slider dragged down and back up a little before the write it waits behind is answered ends
/// where it was let go: the last level is a raise from the one before it, and goes out as asked.
#[tokio::test(start_paused = true)]
async fn a_slider_down_and_up_again_behind_a_write_ends_where_it_was_let_go() {
    for mode in [Mode::Latest, Mode::Ordered] {
        let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 120)]);
        stand.gate.forget_permits(1000);
        let first = writer.glide(Origin::Mqtt, "volume".into(), 115, mode);
        let under = writer.glide(Origin::Mqtt, "volume".into(), 50, mode);
        let last = writer.glide(Origin::Mqtt, "volume".into(), 80, mode);
        writer.view().await;
        stand.gate.add_permits(1000);
        for asked in [first, under, last] {
            asked.await.expect("an answer");
        }
        assert_eq!(volume(&stand), Some(80), "{mode:?}");
    }
}

/// A page lowers the volume from 118 to 50 and lets go at 99 while 117 is on its way: judged from
/// the 50 it took the place of, 99 is a climb, whose first step waits in the line. What comes next
/// drops that step with its climb. It asks for less than the volume is heading for, so it is
/// written, and a press up goes on from the 99.
#[tokio::test(start_paused = true)]
async fn what_drops_a_first_step_that_waited_still_lowers_the_volume() {
    for (raw, by, ends) in [
        (119, Some(1), 100),
        (117, Some(-1), 94),
        (113, None, 113),
        (90, None, 90),
    ] {
        for origin in [Origin::Mqtt, Origin::Web] {
            let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 118)]);
            stand.gate.forget_permits(1000);
            let first = writer.submit(Origin::Socket, set("volume", "117"), Mode::Ordered);
            let _deep = writer.glide(Origin::Web, "volume".into(), 50, Mode::Latest);
            let let_go = writer.glide(Origin::Web, "volume".into(), 99, Mode::Latest);
            let last = match by {
                Some(by) => writer.press(origin, "volume".into(), raw, by, Mode::Latest),
                None => writer.glide(origin, "volume".into(), raw, Mode::Latest),
            };
            writer.view().await;
            stand.gate.add_permits(1000);
            let _ = first.await;
            let let_go = let_go.await.expect("an answer");
            assert!(matches!(let_go, Glided::Superseded), "{raw}: {let_go:?}");
            last.await.expect("an answer");
            tokio::time::sleep(Duration::from_secs(5)).await;
            let steps = volume_steps(&stand);
            assert_eq!(volume(&stand), Some(ends), "{raw} {by:?}: {steps:?}");
        }
    }
}

/// A press of `by` steps that came to `raw`, asked behind a write the actor has not answered; the
/// device is as `meanwhile` leaves it when that write is.
async fn waiting_press(raw: i64, by: i64, meanwhile: impl FnOnce(&Stand)) -> (Glided, Stand) {
    let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 60)]);
    stand
        .times_out
        .store(true, std::sync::atomic::Ordering::SeqCst);
    stand.gate.forget_permits(1000);
    let stuck = writer.submit(Origin::Socket, set("volume", "60"), Mode::Ordered);
    let pressed = writer.press(Origin::Web, "volume".into(), raw, by, Mode::Latest);
    writer.view().await;
    meanwhile(&stand);
    stand.gate.add_permits(1000);
    let _ = stuck.await;
    (pressed.await.expect("an answer"), stand)
}

/// A press that waited while the knob was turned goes no further than itself from there.
#[tokio::test(start_paused = true)]
async fn a_press_that_waited_goes_from_where_the_knob_was_turned() {
    for (raw, by, landed) in [(62, 2, 32), (59, -1, 29), (10, -50, 10)] {
        let (_, stand) = waiting_press(raw, by, |stand| turn(stand, 30)).await;
        assert_eq!(volume_steps(&stand), [60, landed], "{raw}");
    }
}

/// A press whose link was lost while it waited has no level left to go from: a lowering goes as the
/// step it is, for the actor to refuse or to take from what the device says, and a raise as none.
#[tokio::test(start_paused = true)]
async fn a_press_that_waited_over_a_lost_link_writes_no_level_worked_out_before_it() {
    for (raw, by) in [(62, 2), (58, -2)] {
        let (_, stand) = waiting_press(raw, by, relink).await;
        assert_eq!(log(&stand), ["set volume 60", "set volume down"], "{raw}");
    }
    let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 60)]);
    relink(&stand);
    let pressed = writer.press(Origin::Web, "volume".into(), 61, 1, Mode::Latest);
    let pressed = pressed.await.expect("an answer");
    assert!(matches!(pressed, Glided::Refused(_)), "{pressed:?}");
    assert!(log(&stand).is_empty(), "{:?}", log(&stand));
}
