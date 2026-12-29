// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! A step the device took and never reported: however long ago that was, it may stand there.

use super::*;

/// The volume read at 60 and lowered to 20 by `origin`, whose echo is lost, `ago`.
async fn lowered_unread(origin: Origin, ago: Duration) -> (Writer, Stand) {
    let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 60)]);
    stand
        .times_out
        .store(true, std::sync::atomic::Ordering::SeqCst);
    glide(&writer, origin, 20).await;
    assert_eq!(volume(&stand), Some(60), "the echo is lost");
    tokio::time::sleep(ago).await;
    (writer, stand)
}

/// One step up or down of the volume by each way a front end has to ask for one.
async fn stepped(writer: &Writer, origin: Origin, by: i64) {
    match origin {
        Origin::Socket => {
            let way = if by > 0 { "up" } else { "down" };
            let step = writer.submit(origin, set("volume", way), Mode::Ordered);
            step.await.expect("an answer");
        }
        _ => {
            let press = writer.press(origin, "volume".into(), 60 + by, by, Mode::Latest);
            press.await.expect("an answer");
        }
    }
}

/// A press goes from the lowering whose echo was lost, however long ago that was sent: the level
/// read is from before it.
#[tokio::test(start_paused = true)]
async fn a_press_goes_from_a_lowering_never_read_back_however_old() {
    for ago in [1, 6, 3600] {
        for origin in [Origin::Web, Origin::Mqtt, Origin::Socket] {
            for (by, ends) in [(1, 21), (-1, 19)] {
                let (writer, stand) = lowered_unread(Origin::Mqtt, Duration::from_secs(ago)).await;
                stepped(&writer, origin, by).await;
                let steps = volume_steps(&stand);
                assert_eq!(steps, [20, ends], "{origin:?} {by} after {ago} s");
            }
        }
    }
}

/// A lowering that waits in the line counts for as long as it waits: a press that takes its place
/// goes from it, and a step down from the terminal goes below it.
#[tokio::test(start_paused = true)]
async fn a_press_goes_from_a_lowering_that_waits_however_long() {
    for wait in [1, 6, 20] {
        for (origin, by, ends) in [
            (Origin::Web, 1, vec![59, 41]),
            (Origin::Mqtt, -1, vec![59, 39]),
            (Origin::Socket, 1, vec![59, 41]),
        ] {
            let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 60)]);
            stand.gate.forget_permits(1000);
            let _first = writer.submit(Origin::Mqtt, set("volume", "59"), Mode::Latest);
            let _waits = writer.glide(Origin::Mqtt, "volume".into(), 40, Mode::Latest);
            tokio::time::sleep(Duration::from_secs(wait)).await;
            let step = tokio::spawn(async move {
                stepped(&writer, origin, by).await;
                writer
            });
            tokio::time::sleep(Duration::from_millis(1)).await;
            stand.gate.add_permits(1000);
            step.await.expect("a step");
            assert_eq!(volume_steps(&stand), ends, "{origin:?} {by} after {wait} s");
        }
    }
}

/// Once the device has reported the volume again, later than the echo could still have come, a
/// press goes from what it reported.
#[tokio::test(start_paused = true)]
async fn a_press_goes_from_what_the_device_says_after_a_lost_echo() {
    for origin in [Origin::Web, Origin::Mqtt, Origin::Socket] {
        let (writer, stand) = lowered_unread(Origin::Mqtt, Duration::from_secs(3)).await;
        turn(&stand, 40);
        tokio::time::sleep(Duration::from_secs(3)).await;
        stepped(&writer, origin, 1).await;
        assert_eq!(volume_steps(&stand), [20, 41], "{origin:?}");
    }
}

/// A report that comes while the echo still may is no answer to where the volume stands: it may be
/// from before the lowering.
#[tokio::test(start_paused = true)]
async fn a_report_from_as_the_lowering_went_out_does_not_end_the_doubt() {
    let (writer, stand) = stand_in_acking("gungnir2-v2", &[("volume", 60)]);
    acked(writer.submit(Origin::Mqtt, no_wait("volume", "20"), Mode::Ordered)).await;
    stand.unshown.lock().expect("the unshown").clear();
    tokio::time::sleep(Duration::from_millis(300)).await;
    turn(&stand, 59);
    tokio::time::sleep(Duration::from_secs(10)).await;
    stepped(&writer, Origin::Web, 1).await;
    assert_eq!(volume_steps(&stand), [20, 21]);
}

/// A press that comes together with the report goes from it as well.
#[tokio::test(start_paused = true)]
async fn a_press_together_with_the_report_goes_from_it() {
    for _ in 0..20 {
        let (writer, stand) = lowered_unread(Origin::Mqtt, Duration::from_secs(6)).await;
        turn(&stand, 40);
        stepped(&writer, Origin::Web, 1).await;
        assert_eq!(volume_steps(&stand), [20, 41]);
    }
}

/// A step that never reached the device leaves the lowering before it in doubt.
#[tokio::test(start_paused = true)]
async fn a_step_the_device_was_not_written_leaves_the_one_before_it() {
    let (writer, stand) = lowered_unread(Origin::Mqtt, Duration::from_secs(6)).await;
    stand
        .refuses
        .lock()
        .expect("the refusals")
        .push("volume".into());
    stepped(&writer, Origin::Web, 1).await;
    stand.refuses.lock().expect("the refusals").clear();
    stepped(&writer, Origin::Web, 1).await;
    assert_eq!(volume_steps(&stand), [20, 21, 21]);
}

/// A front end that names the level it steps from sees the one from before the lowering: its raise
/// is not written, and the device is asked where the volume stands, so that the next one is.
#[tokio::test(start_paused = true)]
async fn a_raise_from_a_level_in_doubt_asks_the_device() {
    let (writer, stand) = lowered_unread(Origin::Mqtt, Duration::from_secs(6)).await;
    let from = |raw, from| writer.set_from(Origin::Socket, "volume".into(), raw, from, None);
    assert_eq!(log(&stand), ["set volume 20", "ask again"]);
    from(61, 60).await.expect("an answer");
    assert_eq!(log(&stand), ["set volume 20", "ask again", "ask again"]);
    turn(&stand, 20);
    from(21, 20).await.expect("an answer");
    assert_eq!(volume_steps(&stand), [20, 21]);
}
