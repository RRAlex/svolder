// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Writes worked out from a level ([`Writer::set_from`]): the steps of a climb a front end paces
//! itself.

use super::*;

/// The volume's write to `raw`, worked out while it read `from`, by the TUI.
fn step(writer: &Writer, raw: i64, from: i64) -> oneshot::Receiver<Outcome> {
    writer.set_from(Origin::Socket, "volume".into(), raw, from, None)
}

/// The raw step a write was answered with.
fn answered_with(answer: Result<Outcome, oneshot::error::RecvError>) -> Option<i64> {
    match answer {
        Ok(Outcome::Done(Response::Value(vo))) => vo.raw.as_i64(),
        other => panic!("not answered with a reading: {other:?}"),
    }
}

/// A step from the level the volume reads is written, and so is the next one from there.
#[tokio::test(start_paused = true)]
async fn a_step_from_the_level_the_volume_reads_is_written() {
    let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 103)]);
    assert_eq!(answered_with(step(&writer, 104, 103).await), Some(104));
    assert_eq!(answered_with(step(&writer, 105, 104).await), Some(105));
    assert_eq!(volume_steps(&stand), [104, 105]);
}

/// Another front end's lowering is on its way, not read back yet, as a climb's next step comes
/// in: the step is not written, so the lowering stands, and it is answered with a reading.
#[tokio::test(start_paused = true)]
async fn a_step_never_undoes_a_lowering_on_its_way() {
    let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 103)]);
    stand.gate.forget_permits(1000);
    let lowered = glide(&writer, Origin::Mqtt, 40);
    let stepped = async {
        tokio::time::sleep(Duration::from_millis(10)).await;
        let answer = step(&writer, 104, 103);
        stand.gate.add_permits(1000);
        answer.await
    };
    let (lowered, stepped) = tokio::join!(lowered, stepped);
    assert!(matches!(lowered, Glided::Landed(_)), "{lowered:?}");
    answered_with(stepped);
    assert_eq!(volume_steps(&stand), [40]);
    assert_eq!(volume(&stand), Some(40));
}

/// A lowering another front end sent without waiting, answered before its echo, holds a step back
/// too.
#[tokio::test(start_paused = true)]
async fn a_step_never_undoes_a_lowering_whose_echo_is_awaited() {
    let (writer, stand) = stand_in_acking("gungnir2-v2", &[("volume", 103)]);
    acked(writer.submit(Origin::Socket, no_wait("volume", "40"), Mode::Ordered)).await;
    assert_eq!(volume(&stand), Some(103), "the echo is not in");
    answered_with(step(&writer, 104, 103).await);
    show(&stand);
    assert_eq!(volume_steps(&stand), [40]);
    assert_eq!(volume(&stand), Some(40));
}

/// A step is not written on a device that is muted, nor on one a mute is on its way to, waited
/// for or sent without waiting.
#[tokio::test(start_paused = true)]
async fn a_step_is_not_written_on_a_muted_device_or_behind_a_mute() {
    let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 103), ("mute", 1)]);
    assert_eq!(answered_with(step(&writer, 104, 103).await), Some(103));
    assert!(volume_steps(&stand).is_empty(), "muted: {:?}", log(&stand));

    let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 103), ("mute", 0)]);
    stand.gate.forget_permits(1000);
    let muted = writer.submit(Origin::Mqtt, set("mute", "on"), Mode::Ordered);
    let stepped = step(&writer, 104, 103);
    stand.gate.add_permits(1000);
    let (muted, stepped) = tokio::join!(muted, stepped);
    assert!(muted.is_ok(), "{muted:?}");
    assert_eq!(answered_with(stepped), Some(103));
    assert!(volume_steps(&stand).is_empty(), "behind: {:?}", log(&stand));

    let (writer, stand) = stand_in_acking("gungnir2-v2", &[("volume", 103), ("mute", 0)]);
    acked(writer.submit(Origin::Socket, no_wait("mute", "on"), Mode::Ordered)).await;
    assert_eq!(answered_with(step(&writer, 104, 103).await), Some(103));
    assert!(volume_steps(&stand).is_empty(), "acked: {:?}", log(&stand));
}

/// A step judged good as it came in is judged again as it goes out: the knob was turned down
/// while it waited behind another write.
#[tokio::test(start_paused = true)]
async fn a_step_that_waited_is_judged_again_as_it_goes_out() {
    let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 103)]);
    stand
        .times_out
        .store(true, std::sync::atomic::Ordering::SeqCst);
    stand.gate.forget_permits(1000);
    let stuck = writer.submit(Origin::Socket, set("volume", "103"), Mode::Ordered);
    let stepped = step(&writer, 104, 103);
    let turned = async {
        tokio::time::sleep(Duration::from_millis(10)).await;
        turn(&stand, 60);
        stand.gate.add_permits(1000);
    };
    let (stuck, stepped, ()) = tokio::join!(stuck, stepped, turned);
    assert!(stuck.is_ok(), "{stuck:?}");
    assert_eq!(answered_with(stepped), Some(60));
    assert_eq!(volume_steps(&stand), [103]);
}

/// A step worked out from a level the volume has left, or is leaving, upward is not written
/// either: another front end's raise is not taken back by a climb behind it.
#[tokio::test(start_paused = true)]
async fn a_step_from_a_level_the_volume_has_left_is_not_written() {
    let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 110)]);
    assert_eq!(answered_with(step(&writer, 104, 103).await), Some(110));
    assert!(volume_steps(&stand).is_empty(), "{:?}", log(&stand));

    let (writer, stand) = stand_in_acking("gungnir2-v2", &[("volume", 103)]);
    acked(writer.submit(Origin::Socket, no_wait("volume", "110"), Mode::Ordered)).await;
    answered_with(step(&writer, 104, 103).await);
    assert_eq!(volume_steps(&stand), [110]);
}

/// A step that was a lowering from the level it was worked out from goes out whatever has happened
/// since, muted or not; over a deeper lowering on its way it goes out as that one's level.
#[tokio::test(start_paused = true)]
async fn a_lowering_always_goes_out_and_never_above_a_deeper_one() {
    let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 118), ("mute", 1)]);
    assert_eq!(answered_with(step(&writer, 110, 120).await), Some(110));
    assert_eq!(volume_steps(&stand), [110]);

    let (writer, stand) = stand_in_acking("gungnir2-v2", &[("volume", 120)]);
    acked(writer.submit(Origin::Mqtt, no_wait("volume", "40"), Mode::Ordered)).await;
    acked(step(&writer, 110, 120)).await;
    show(&stand);
    assert_eq!(volume_steps(&stand), [40, 40]);
    assert_eq!(volume(&stand), Some(40));
}

/// Another front end's lowering got no answer and the volume still reads where it was: a lowering
/// to a level between the two goes out at once, at the lower of them, not once that write is
/// forgotten.
#[tokio::test(start_paused = true)]
async fn a_lowering_after_a_write_with_no_answer_goes_out_at_once() {
    let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 120)]);
    stand
        .times_out
        .store(true, std::sync::atomic::Ordering::SeqCst);
    let lost = writer.submit(Origin::Mqtt, set("volume", "100"), Mode::Ordered);
    assert!(lost.await.is_ok());
    assert_eq!(volume(&stand), Some(120), "nothing was read back");
    assert_eq!(answered_with(step(&writer, 110, 120).await), Some(100));
    assert_eq!(volume_steps(&stand), [100, 100]);
}

/// A lowering got no answer and is forgotten, so the volume counts as where it was read and no step
/// goes up from the lowering. Asked for again, that level goes out, and once it is read back the step
/// up from it does too.
#[tokio::test(start_paused = true)]
async fn a_forgotten_lowering_asked_for_again_goes_out_and_is_gone_up_from() {
    let (writer, stand) = stand_in_acking("gungnir2-v2", &[("volume", 120)]);
    acked(step(&writer, 100, 120)).await;
    tokio::time::sleep(Duration::from_secs(6)).await;
    assert_eq!(answered_with(step(&writer, 101, 100).await), Some(120));
    acked(step(&writer, 100, 100)).await;
    show(&stand);
    assert_eq!(volume(&stand), Some(100));
    acked(step(&writer, 101, 100)).await;
    assert_eq!(volume_steps(&stand), [100, 100, 101]);
}

/// A lowering that waited behind another write while the knob was turned down below it goes out at
/// the level the knob left, never back up to the one it asked.
#[tokio::test(start_paused = true)]
async fn a_lowering_that_waited_is_held_to_where_the_knob_was_turned() {
    let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 120)]);
    stand
        .times_out
        .store(true, std::sync::atomic::Ordering::SeqCst);
    stand.gate.forget_permits(1000);
    let stuck = writer.submit(Origin::Socket, set("volume", "120"), Mode::Ordered);
    let stepped = step(&writer, 110, 120);
    let turned = async {
        tokio::time::sleep(Duration::from_millis(10)).await;
        turn(&stand, 60);
        stand.gate.add_permits(1000);
    };
    let (stuck, stepped, ()) = tokio::join!(stuck, stepped, turned);
    assert!(stuck.is_ok(), "{stuck:?}");
    assert_eq!(answered_with(stepped), Some(60));
    assert_eq!(volume_steps(&stand), [120, 60]);
}

/// A step that is not written leaves another front end's climb on; one that is written ends it, as
/// any write to the volume does.
#[tokio::test(start_paused = true)]
async fn a_step_that_is_not_written_leaves_another_front_ends_climb_on() {
    let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 100)]);
    glide(&writer, Origin::Mqtt, 110).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    answered_with(step(&writer, 97, 96).await);
    tokio::time::sleep(Duration::from_secs(3)).await;
    assert_eq!(volume(&stand), Some(110));
    assert_eq!(volume_steps(&stand), (101..=110).collect::<Vec<_>>());
}

/// Only a step of a level is worked out from another: a key that is no level, and a step past the
/// range, are refused and nothing is written.
#[tokio::test(start_paused = true)]
async fn a_step_of_no_level_is_refused() {
    let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 103), ("input", 1)]);
    let input = writer.set_from(Origin::Socket, "input".into(), 2, 1, None);
    for (what, answer) in [("input", input), ("volume", step(&writer, 400, 103))] {
        let answer = answer.await;
        assert!(
            matches!(
                &answer,
                Ok(Outcome::Done(Response::Error {
                    code: svolder_ipc::CODE_USAGE,
                    ..
                }))
            ),
            "{what}: {answer:?}"
        );
    }
    assert!(log(&stand).is_empty(), "{:?}", log(&stand));
}

// ---- a level the daemon holds only from before a lost link ----

/// A raise worked out from a level the device has not reported on this link is not written, though
/// the reading kept from before shows that very level: it is answered with it, said to be kept.
/// Once the device has reported, the raise goes from the level it reported and from no other.
#[tokio::test(start_paused = true)]
async fn a_raise_from_a_kept_reading_is_not_written() {
    let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 103)]);
    relink(&stand);
    match step(&writer, 104, 103).await {
        Ok(Outcome::Done(Response::Value(vo))) => {
            assert_eq!((vo.raw.as_i64(), vo.kept), (Some(103), true));
        }
        other => panic!("not answered with the kept reading: {other:?}"),
    }
    assert!(log(&stand).is_empty(), "{:?}", log(&stand));

    turn(&stand, 60);
    assert_eq!(answered_with(step(&writer, 104, 103).await), Some(60));
    assert!(log(&stand).is_empty(), "{:?}", log(&stand));
    turn(&stand, 103);
    assert_eq!(answered_with(step(&writer, 104, 103).await), Some(104));
    assert_eq!(volume_steps(&stand), [104]);
}

/// A lowering worked out from a level the device has not reported on this link may be a raise by
/// now: it always goes out, three quarters at most, and no higher than a lowering on its way.
#[tokio::test(start_paused = true)]
async fn a_lowering_from_a_kept_reading_goes_no_higher_than_three_quarters() {
    for (asked, written) in [(105, 95), (110, 95), (95, 95), (40, 40)] {
        let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 110)]);
        relink(&stand);
        answered_with(step(&writer, asked, 110).await);
        assert_eq!(volume_steps(&stand), [written], "{asked}");
    }

    let (writer, stand) = stand_in_acking("gungnir2-v2", &[("volume", 110)]);
    relink(&stand);
    acked(writer.submit(Origin::Mqtt, no_wait("volume", "20"), Mode::Ordered)).await;
    acked(step(&writer, 90, 110)).await;
    assert_eq!(volume_steps(&stand), [20, 20]);
}

/// The first report after a reconnect is where a lowering is held to.
#[tokio::test(start_paused = true)]
async fn a_lowering_after_a_reconnect_is_held_to_what_the_device_reported() {
    let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 120)]);
    relink(&stand);
    turn(&stand, 60);
    assert_eq!(answered_with(step(&writer, 110, 120).await), Some(60));
    assert_eq!(volume_steps(&stand), [60]);
}

/// Steps that waited in the line while the link was lost and came back are judged by what the
/// device has said since: with nothing said a raise is not written and a lowering goes to three
/// quarters at most; with a lower level reported, no step goes above it.
#[tokio::test(start_paused = true)]
async fn a_step_that_waited_over_a_lost_link_never_raises_the_volume() {
    for (raw, reported, after) in [
        (104, None, vec![]),
        (102, None, vec![95]),
        (104, Some(60), vec![]),
        (102, Some(60), vec![60]),
    ] {
        let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 103)]);
        stand
            .times_out
            .store(true, std::sync::atomic::Ordering::SeqCst);
        stand.gate.forget_permits(1000);
        let stuck = writer.submit(Origin::Socket, set("volume", "103"), Mode::Ordered);
        let stepped = step(&writer, raw, 103);
        writer.view().await;
        relink(&stand);
        if let Some(at) = reported {
            turn(&stand, at);
        }
        stand.gate.add_permits(1000);
        let _ = stuck.await;
        answered_with(stepped.await);
        let mut wanted = vec![103];
        wanted.extend(after);
        assert_eq!(volume_steps(&stand), wanted, "{raw} {reported:?}");
    }
}

/// A lowering the link was lost on may still stand: for as long as it counts, a raise from the
/// louder level the device reports is dropped.
#[tokio::test(start_paused = true)]
async fn a_raise_after_a_reconnect_waits_for_a_lowering_lost_with_the_link() {
    let (writer, stand) = stand_in_acking("gungnir2-v2", &[("volume", 103)]);
    acked(writer.submit(Origin::Mqtt, no_wait("volume", "40"), Mode::Ordered)).await;
    stand.unshown.lock().expect("the unshown").clear();
    relink(&stand);
    turn(&stand, 103);
    assert_eq!(answered_with(step(&writer, 104, 103).await), Some(103));
    assert_eq!(volume_steps(&stand), [40]);
    tokio::time::sleep(ASKED_LIFETIME).await;
    turn(&stand, 103);
    acked(step(&writer, 104, 103)).await;
    assert_eq!(volume_steps(&stand), [40, 104]);
}
