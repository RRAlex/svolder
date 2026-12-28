// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Presses of a button that name no level ([`Writer::step`]): what one is, and what the ones that
//! wait in the line go through there.

use super::*;

const ORIGINS: [Origin; 4] = [Origin::Mqtt, Origin::Web, Origin::Socket, Origin::Mcp];

/// `count` presses of Home Assistant's, up or down, up to the top of the range: what the last one is
/// told.
fn press(writer: &Writer, up: bool, count: usize) -> oneshot::Receiver<Glided> {
    let step = || writer.step(Origin::Mqtt, "volume".into(), up, 127);
    (1..count).for_each(|_| drop(step()));
    step()
}

/// A Freya 2 that is on, its volume at 60 and a write of 59 in flight, with the gate shut: what is
/// asked for now waits.
async fn at_work(mute: i64) -> (Writer, Stand) {
    let readings = [("volume", 60), ("mute", mute), ("power", 1), ("gain", 1)];
    let (writer, stand) = stand_in("freya2", &readings);
    stand.gate.forget_permits(1000);
    drop(writer.submit(Origin::Socket, set("volume", "59"), Mode::Ordered));
    writer.view().await;
    (writer, stand)
}

/// Open the gate and wait until everything was answered: what the device was sent, in order.
async fn done(writer: &Writer, stand: &Stand) -> Vec<String> {
    writer.view().await;
    stand.gate.add_permits(1000);
    tokio::time::sleep(Duration::from_secs(5)).await;
    log(stand)
}

/// With no reading on this link a press up is no step at all, and the device is asked where it
/// stands, once for a run of them; a press down is a step from wherever it is.
#[tokio::test(start_paused = true)]
async fn a_press_up_with_no_reading_writes_nothing() {
    let (writer, stand) = stand_in("gungnir2-v2", &[]);
    for _ in 0..5 {
        let told = press(&writer, true, 1).await.expect("an answer");
        assert!(matches!(told, Glided::Refused(_)), "{told:?}");
    }
    assert_eq!(log(&stand), ["ask again"]);
    let _ = press(&writer, false, 1).await;
    assert_eq!(log(&stand), ["ask again", "set volume down"]);
}

/// One press is what a press on the web page is, wherever the volume stands and whatever is on its
/// way: at an end of the range, by the three quarters, during a climb of its own and behind another
/// hand's write.
#[tokio::test(start_paused = true)]
async fn one_press_is_a_press_of_the_page() {
    for level in [0, 1, 60, 94, 95, 96, 126, 127] {
        for before in [None, Some(40), Some(94), Some(120)] {
            for (by, mute) in [(1, 0), (-1, 0), (1, 1), (-1, 1)] {
                let mut steps = Vec::new();
                for page in [true, false] {
                    let readings = [("volume", level), ("mute", mute)];
                    let (writer, stand) = stand_in("gungnir2-v2", &readings);
                    if let Some(raw) = before {
                        drop(writer.glide(Origin::Mcp, "volume".into(), raw, Mode::Ordered));
                        tokio::time::sleep(Duration::from_millis(100)).await;
                    }
                    // The page shows where a climb is heading, and counts a press up from there.
                    let heads = writer.climb().borrow().as_ref().map(|climb| climb.target);
                    let shown = volume(&stand).expect("a volume");
                    let to = heads.filter(|_| by > 0).unwrap_or(shown) + by;
                    let key = "volume".to_string();
                    let _ = match page {
                        true => writer.press(Origin::Mqtt, key, 127.min(to), by, Mode::Latest),
                        false => writer.step(Origin::Mqtt, key, by > 0, 127),
                    }
                    .await;
                    tokio::time::sleep(Duration::from_secs(8)).await;
                    let mut sent = volume_steps(&stand);
                    // Whether a press that goes nowhere writes the level it stands at is no matter.
                    sent.insert(0, level);
                    sent.dedup();
                    steps.push(sent);
                }
                let case = format!("{by} at {level}, {before:?} before, mute {mute}");
                assert_eq!(steps[0], steps[1], "{case}");
            }
        }
    }
}

/// What lets sound through waits behind presses down that wait, whoever asks for it, and so does a
/// power-off, and a mute does not.
#[tokio::test(start_paused = true)]
async fn presses_down_that_wait_are_a_lowering_to_every_front_end() {
    for origin in ORIGINS {
        for (key, value, mute, first) in [
            ("mute", "off", 1, false),
            ("gain", "2", 0, false),
            ("mute", "on", 0, true),
            ("power", "off", 0, false),
        ] {
            let (writer, stand) = at_work(mute).await;
            let _presses = press(&writer, false, 20);
            let _other = writer.submit(origin, set(key, value), Mode::Ordered);
            let other = format!("set {key} {value}");
            let sent = done(&writer, &stand).await;
            let wanted = match first {
                true => ["set volume 59", other.as_str(), "set volume 39"],
                false => ["set volume 59", "set volume 39", other.as_str()],
            };
            // Nothing is written to a device that is off but what was in the line already.
            let sent = &sent[..wanted.len().min(sent.len())];
            assert_eq!(sent, wanted, "{origin:?} {key} {value}");
        }
    }
}

/// Presses that wait to climb on from a slider's level are counted from the level read once the
/// device was not written that one.
#[tokio::test(start_paused = true)]
async fn presses_behind_a_refused_slider_count_from_the_level_read() {
    let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 90)]);
    stand.gate.forget_permits(1000);
    let refuses = |names: &[&str]| {
        let names = names.iter().map(ToString::to_string).collect();
        *stand.refuses.lock().expect("the refusals") = names;
    };
    refuses(&["volume"]);
    drop(writer.glide(Origin::Mqtt, "volume".into(), 94, Mode::Latest));
    let _press = press(&writer, true, 3);
    writer.view().await;
    stand.gate.add_permits(1);
    tokio::time::sleep(Duration::from_millis(1)).await;
    refuses(&[]);
    done(&writer, &stand).await;
    assert_eq!(volume_steps(&stand), [94, 93]);
}

/// Presses do not go on from a slider's climb that waits and that the knob has ended.
#[tokio::test(start_paused = true)]
async fn a_press_does_not_go_on_from_a_climb_that_the_knob_ended() {
    let (writer, stand) = at_work(0).await;
    drop(writer.glide(Origin::Mqtt, "volume".into(), 120, Mode::Latest));
    writer.view().await;
    turn(&stand, 30);
    tokio::time::sleep(Duration::from_millis(1)).await;
    let _press = press(&writer, true, 1);
    done(&writer, &stand).await;
    assert_eq!(volume_steps(&stand), [59, 31]);
}

/// A press up behind the slider's own raise goes from that one only while no other hand has moved the
/// volume since.
#[tokio::test(start_paused = true)]
async fn a_press_behind_the_sliders_raise_goes_from_a_knob_turned_since() {
    for (knob, ends) in [(None, 81), (Some(30), 31)] {
        let (writer, stand) = stand_in("freya2", &[("volume", 60), ("power", 1)]);
        stand.gate.forget_permits(1000);
        drop(writer.glide(Origin::Mqtt, "volume".into(), 80, Mode::Latest));
        writer.view().await;
        if let Some(knob) = knob {
            turn(&stand, knob);
        }
        let _press = press(&writer, true, 1);
        done(&writer, &stand).await;
        assert_eq!(volume_steps(&stand), [80, ends], "{knob:?}");
    }
}

/// A level another front end asks for takes the place of the presses that wait, up and down.
#[tokio::test(start_paused = true)]
async fn a_later_level_of_another_hand_is_the_last_thing_asked() {
    for (origin, mode) in [
        (Origin::Web, Mode::Latest),
        (Origin::Mcp, Mode::Ordered),
        (Origin::Socket, Mode::Ordered),
    ] {
        for up in [true, false] {
            for level in [20, 57, 70] {
                let (writer, stand) = at_work(0).await;
                let presses = press(&writer, up, 15);
                let _level = writer.glide(origin, "volume".into(), level, mode);
                done(&writer, &stand).await;
                assert_eq!(volume_steps(&stand), [59, level], "{origin:?} up: {up}");
                let told = presses.await.expect("an answer");
                assert!(matches!(told, Glided::Superseded), "{told:?}");
            }
        }
    }
}

/// A press of another front end that takes the place of presses that wait keeps the ones down and
/// drops the ones up: it goes from the lower of where they go and where the volume stands.
#[tokio::test(start_paused = true)]
async fn a_later_press_of_another_hand_keeps_the_lowering() {
    for (up, by, ends) in [
        (true, 1, 60),
        (true, -1, 58),
        (false, 1, 45),
        (false, -1, 43),
    ] {
        let (writer, stand) = at_work(0).await;
        let _presses = press(&writer, up, 15);
        let page = writer.press(Origin::Web, "volume".into(), 60 + by, by, Mode::Latest);
        done(&writer, &stand).await;
        page.await.expect("an answer");
        let last = volume_steps(&stand).last().copied();
        assert_eq!(last, Some(ends), "15 up: {up}, then {by}");
    }
}

/// Presses that wait as the link is lost are no level on the next one, where nothing says how loud the
/// volume is: they go as a relative step, which is never one up.
#[tokio::test(start_paused = true)]
async fn presses_up_that_wait_do_not_outlive_their_link() {
    for keys in [&[true; 8][..], &[false, true, true], &[true, false, false]] {
        let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 60), ("input", 1)]);
        stand.gate.forget_permits(1000);
        for input in ["2", "3"] {
            drop(writer.submit(Origin::Socket, set("input", input), Mode::Ordered));
        }
        for up in keys {
            drop(press(&writer, *up, 1));
        }
        writer.view().await;
        relink(&stand);
        let sent = done(&writer, &stand).await;
        let wanted = ["set input 2", "set input 3", "set volume down"];
        assert_eq!(sent, wanted, "{keys:?}");
    }
}
