// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What the writer works out while the readings are kept from before a lost link.

use super::*;

/// A relative step with only a kept reading reaches the actor as the relative step it is, for the
/// actor to refuse: it is not worked out from the old reading.
#[tokio::test]
async fn a_step_is_not_worked_out_from_a_kept_reading() {
    let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 100)]);
    relink(&stand);
    let _ = writer
        .submit(Origin::Socket, set("volume", "down"), Mode::Ordered)
        .await;
    assert_eq!(log(&stand), ["set volume down"]);
}

/// A step worked out before the link was lost, which waited in the line until it was back, goes
/// out as the relative step it was asked as, and leaves no step behind for the next one to go
/// from.
#[tokio::test]
async fn a_step_that_waited_over_a_lost_link_is_not_sent_as_worked_out_before_it() {
    let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 100)]);
    stand.gate.forget_permits(1000);
    stand
        .times_out
        .store(true, std::sync::atomic::Ordering::SeqCst);
    let first = writer.submit(Origin::Socket, set("volume", "100"), Mode::Ordered);
    let mut down = set("volume", "down");
    if let Command::Set { step, .. } = &mut down {
        *step = 2;
    }
    let down = writer.submit(Origin::Socket, down, Mode::Ordered);
    writer.view().await;
    relink(&stand);
    stand.gate.add_permits(1000);
    let _ = first.await;
    let _ = down.await;
    assert_eq!(log(&stand), ["set volume 100", "set volume down"]);
}

/// A glide to just below a kept reading is a lowering as far as whoever asked could see: three
/// quarters at most is written, and nothing climbs on from it.
#[tokio::test(start_paused = true)]
async fn a_glide_below_a_kept_reading_goes_no_higher_than_three_quarters() {
    for asked in [98, 99, 100] {
        let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 100)]);
        relink(&stand);
        let glided = glide(&writer, Origin::Web, asked).await;
        assert!(
            matches!(glided, Glided::Landed(Response::Value(_))),
            "{asked}: {glided:?}"
        );
        tokio::time::sleep(Duration::from_secs(5)).await;
        assert_eq!(volume_steps(&stand), [95], "{asked}");
    }
}

/// A glide above a kept reading goes by the rule of a volume never read: three quarters first, and
/// a climb from its echo.
#[tokio::test(start_paused = true)]
async fn a_glide_above_a_kept_reading_writes_three_quarters_first() {
    let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 96)]);
    relink(&stand);
    glide(&writer, Origin::Mqtt, 98).await;
    tokio::time::sleep(Duration::from_secs(5)).await;
    assert_eq!(volume_steps(&stand), [95, 96, 97, 98]);
}

/// A lowering of a kept reading that waits in the line while the device reports a lower level does
/// not raise the volume to three quarters.
#[tokio::test(start_paused = true)]
async fn a_lowering_of_a_kept_reading_raises_nothing_once_the_device_has_spoken() {
    let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 100)]);
    relink(&stand);
    stand.gate.forget_permits(1000);
    stand
        .times_out
        .store(true, std::sync::atomic::Ordering::SeqCst);
    let first = writer.submit(Origin::Socket, set("volume", "20"), Mode::Ordered);
    let glided = writer.glide(Origin::Web, "volume".into(), 99, Mode::Latest);
    writer.view().await;
    turn(&stand, 40);
    stand.gate.add_permits(1000);
    let _ = first.await;
    let _ = glided.await;
    tokio::time::sleep(Duration::from_secs(5)).await;
    let steps = volume_steps(&stand);
    assert_eq!(steps[0], 20);
    assert!(steps.iter().all(|step| *step <= 40), "{steps:?}");
}

/// A glide that waited behind a write while the link was lost and came back is judged again with
/// no reading: it goes no higher than three quarters.
#[tokio::test(start_paused = true)]
async fn a_glide_that_waited_over_a_lost_link_goes_no_higher_than_three_quarters() {
    let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 110)]);
    stand.gate.forget_permits(1000);
    stand
        .times_out
        .store(true, std::sync::atomic::Ordering::SeqCst);
    let first = writer.submit(Origin::Socket, set("volume", "109"), Mode::Ordered);
    let glided = writer.glide(Origin::Mqtt, "volume".into(), 108, Mode::Latest);
    writer.view().await;
    relink(&stand);
    stand.gate.add_permits(1000);
    let _ = first.await;
    let _ = glided.await;
    assert_eq!(volume_steps(&stand), [109, 95]);
}

/// A lowering at or below three quarters needs no reading.
#[tokio::test]
async fn a_lowering_goes_out_whatever_the_reading_is_from() {
    let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 100)]);
    relink(&stand);
    glide(&writer, Origin::Web, 20).await;
    let _ = writer
        .submit(Origin::Socket, set("volume", "10"), Mode::Ordered)
        .await;
    assert_eq!(volume_steps(&stand), [20, 10]);
}

/// A scene's control is written when the reading that already shows it is kept from before: the
/// device may have been changed while it was away.
#[tokio::test]
async fn a_control_a_kept_reading_already_shows_is_written() {
    let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 100), ("mute", 1)]);
    relink(&stand);
    let _ = writer.set_if_needed(Origin::Socket, "mute".into(), 1).await;
    assert_eq!(log(&stand), ["set mute 1"]);
    // Reported now, so the next one is left unsent.
    let _ = writer.set_if_needed(Origin::Socket, "mute".into(), 1).await;
    assert_eq!(log(&stand), ["set mute 1"]);
}

/// A built-in setting writes the bands whose reading is kept from before, though they read its
/// values already.
#[tokio::test]
async fn a_setting_writes_the_bands_only_a_kept_reading_shows() {
    let (writer, stand) = loki([15; 6]);
    let values: Vec<(String, i64)> = vec![("band1".into(), 15), ("band2".into(), 15)];
    let Recalling { done, .. } =
        writer.apply_values(Origin::Socket, "scene".into(), values.clone());
    done.await.expect("an answer");
    assert!(log(&stand).is_empty(), "{:?}", log(&stand));
    relink(&stand);
    let Recalling { done, .. } = writer.apply_values(Origin::Socket, "scene".into(), values);
    done.await.expect("an answer");
    assert_eq!(log(&stand).len(), 2, "{:?}", log(&stand));
}

/// A step asked before the device had reported the volume on the link, waiting behind another front
/// end's lowering while the report came, goes out as the step from the lower of the two. With no
/// report by then it is still the actor's to judge.
#[tokio::test(start_paused = true)]
async fn a_step_that_waited_for_the_first_report_goes_from_the_lowering_before_it() {
    for (value, step, reported, sent) in [
        ("down", 1, Some(110), "set volume 39"),
        ("up", 1, Some(110), "set volume 41"),
        ("down", 0, Some(110), "set volume 40"),
        ("down", 1, Some(20), "set volume 19"),
        ("down", 1, None, "set volume down"),
    ] {
        let (writer, stand) = stand_in_acking("gungnir2-v2", &[("volume", 110)]);
        relink(&stand);
        stand.gate.forget_permits(1000);
        let lowered = writer.submit(Origin::Mqtt, no_wait("volume", "40"), Mode::Ordered);
        let command = Command::Set {
            key: "volume".into(),
            value: value.into(),
            step,
            no_wait: true,
        };
        let stepped = writer.submit(Origin::Socket, command, Mode::Ordered);
        writer.view().await;
        if let Some(raw) = reported {
            turn(&stand, raw);
        }
        stand.gate.add_permits(1000);
        acked(lowered).await;
        let _ = stepped.await;
        assert_eq!(log(&stand), ["set volume 40", sent], "{value} {reported:?}");
    }
}
