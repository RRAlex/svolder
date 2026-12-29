// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! A mute does not wait behind the writes that wait in the line, and a power-off behind none but a
//! lowering of the volume, which a device in standby may not take.

use svolder_ipc::VolumeMove;

use super::gestures::Page;
use super::*;

const ORIGINS: [Origin; 4] = [Origin::Mqtt, Origin::Web, Origin::Socket, Origin::Mcp];

/// A Freya 2 that is on and not muted, its volume at 60 and a write of 50 in flight. The gate is
/// shut: nothing more is answered until it opens.
async fn at_work() -> (Writer, Stand, oneshot::Receiver<Outcome>) {
    let readings = [("volume", 60), ("mute", 0), ("power", 1), ("gain", 1)];
    let (writer, stand) = stand_in("freya2", &readings);
    stand.gate.forget_permits(1000);
    let first = writer.submit(Origin::Socket, set("volume", "50"), Mode::Ordered);
    (writer, stand, first)
}

/// Open the gate and wait until everything was answered: what the device was sent, in order.
async fn done(writer: &Writer, stand: &Stand) -> Vec<String> {
    writer.view().await;
    stand.gate.add_permits(1000);
    tokio::time::sleep(Duration::from_secs(5)).await;
    log(stand)
}

/// A mute and a power-off, asked by any front end in either way a write waits, go out ahead of a
/// volume, a balance and an input that wait.
#[tokio::test(start_paused = true)]
async fn a_mute_and_a_power_off_go_ahead_of_the_writes_that_wait() {
    for origin in ORIGINS {
        for mode in [Mode::Ordered, Mode::Latest] {
            for (key, value) in [("mute", "on"), ("power", "off")] {
                let (writer, stand, _first) = at_work().await;
                let _volume = writer.submit(Origin::Mqtt, set("volume", "40"), Mode::Ordered);
                let _balance = writer.submit(Origin::Web, set("balance", "90"), Mode::Ordered);
                let _input = writer.submit(Origin::Socket, set("input", "2"), Mode::Ordered);
                let _silence = writer.submit(origin, set(key, value), mode);
                let silence = format!("set {key} {value}");
                let sent = done(&writer, &stand).await;
                let mut wanted = [
                    "set volume 50",
                    silence.as_str(),
                    "set volume 40",
                    "set balance 90",
                    "set input 2",
                ];
                if key == "power" {
                    wanted.swap(1, 2);
                }
                assert_eq!(sent, wanted, "{origin:?} {mode:?}");
            }
        }
    }
}

/// A mute never passes a write that waits to a control that decides whether sound comes out, nor
/// what waits before that one; it still goes ahead of what waits after it.
#[tokio::test(start_paused = true)]
async fn a_mute_does_not_pass_a_power_or_a_gain_that_waits() {
    for (key, value) in [("power", "on"), ("gain", "2"), ("mode", "0")] {
        for origin in ORIGINS {
            let readings = [("mute", 1), ("power", 1), ("gain", 1), ("input", 1)];
            let (writer, stand) = stand_in("freya2", &readings);
            stand.gate.forget_permits(1000);
            let ordered = |key, value| {
                writer.submit(Origin::Socket, set(key, value), Mode::Ordered);
            };
            ordered("input", "3");
            ordered("input", "4");
            ordered(key, value);
            ordered("input", "5");
            let _mute = writer.submit(origin, set("mute", "on"), Mode::Ordered);
            let other = format!("set {key} {value}");
            let wanted = [
                "set input 3",
                "set input 4",
                other.as_str(),
                "set mute on",
                "set input 5",
            ];
            assert_eq!(done(&writer, &stand).await, wanted, "{origin:?}");
        }
    }
}

/// An unmute that waits is not written once a mute is asked for after it, by whichever front end, and
/// is told that a newer write took its place.
#[tokio::test(start_paused = true)]
async fn a_mute_takes_the_place_of_an_unmute_that_waits() {
    for origin in ORIGINS {
        for mode in [Mode::Ordered, Mode::Latest] {
            let (writer, stand, _first) = at_work().await;
            let _volume = writer.submit(Origin::Web, set("volume", "40"), Mode::Ordered);
            let unmute = writer.submit(Origin::Mcp, set("mute", "off"), Mode::Ordered);
            let _mute = writer.submit(origin, set("mute", "on"), mode);
            let wanted = ["set volume 50", "set mute on", "set volume 40"];
            assert_eq!(done(&writer, &stand).await, wanted, "{origin:?} {mode:?}");
            assert!(
                matches!(unmute.await, Ok(Outcome::Superseded)),
                "{origin:?} {mode:?}"
            );
        }
    }
}

/// A level below one that waits before it is a lowering, though it is above the one the device reads,
/// and so is one below a level the knob was turned to while it waited: a power-off lets it go first,
/// so that the device does not come back at the louder one. That is written only where its turn comes
/// before the power-off is asked for, and no louder than the level behind it.
#[tokio::test(start_paused = true)]
async fn a_power_off_lets_a_level_go_first_that_lowers_a_louder_one_before_it() {
    // The write that is out, the louder level behind it, and the knob.
    for (out, louder, knob) in [
        (("volume", "41"), Some("90"), None),
        (("input", "2"), None, Some(80)),
    ] {
        for glides in [false, true] {
            for asked in [1, 2] {
                let readings = [("volume", 40), ("mute", 0), ("power", 1), ("gain", 1)];
                let (writer, stand) = stand_in("freya2", &readings);
                stand.gate.forget_permits(1000);
                let _first = writer.submit(Origin::Socket, set(out.0, out.1), Mode::Ordered);
                let volume = |to| writer.submit(Origin::Socket, set("volume", to), Mode::Ordered);
                let _louder = louder.map(volume);
                let _lower = match glides {
                    true => Err(writer.glide(Origin::Web, "volume".into(), 45, Mode::Latest)),
                    false => Ok(volume("45")),
                };
                writer.view().await;
                if let Some(knob) = knob {
                    turn(&stand, knob);
                } else if asked == 2 {
                    stand.gate.add_permits(1);
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
                let _off = writer.submit(Origin::Web, set("power", "off"), Mode::Ordered);
                let sent = done(&writer, &stand).await;
                let mut wanted = vec![format!("set {} {}", out.0, out.1)];
                wanted.extend(
                    louder
                        .filter(|_| asked == 2)
                        .map(|_| "set volume 45".into()),
                );
                wanted.extend(["set volume 45", "set power off"].map(String::from));
                assert_eq!(sent, wanted, "glides {glides}, after {asked}");
            }
        }
    }
}

/// An unmute stays behind a lowering that waits, also after a mute that went ahead of it.
#[tokio::test(start_paused = true)]
async fn an_unmute_after_a_mute_that_went_ahead_waits_for_the_lowering() {
    let (writer, stand, _first) = at_work().await;
    let _volume = writer.submit(Origin::Mqtt, set("volume", "40"), Mode::Ordered);
    let _mute = writer.submit(Origin::Mqtt, set("mute", "on"), Mode::Latest);
    let _unmute = writer.submit(Origin::Web, set("mute", "off"), Mode::Latest);
    let wanted = [
        "set volume 50",
        "set mute on",
        "set volume 40",
        "set mute off",
    ];
    assert_eq!(done(&writer, &stand).await, wanted);
}

/// A mute behind a write of the mute itself waits for its answer, and goes ahead of the volume then.
#[tokio::test(start_paused = true)]
async fn a_mute_behind_an_unmute_goes_ahead_once_that_is_answered() {
    let (writer, stand) = stand_in("freya2", &[("volume", 60), ("mute", 1), ("power", 1)]);
    stand.gate.forget_permits(1000);
    let _unmute = writer.submit(Origin::Web, set("mute", "off"), Mode::Ordered);
    let _volume = writer.submit(Origin::Mqtt, set("volume", "50"), Mode::Ordered);
    let _lower = writer.submit(Origin::Mqtt, set("volume", "40"), Mode::Ordered);
    let _mute = writer.submit(Origin::Mqtt, set("mute", "on"), Mode::Ordered);
    let wanted = [
        "set mute off",
        "set volume 50",
        "set mute on",
        "set volume 40",
    ];
    assert_eq!(done(&writer, &stand).await, wanted);
}

/// A page lowers the volume from 118 to 50 and lets go at 99 while 117 is on its way: 99 waits as a
/// climb's first step. A mute ends the climb, and the lowering is written all the same: an unmute
/// must not bring back 117.
#[tokio::test(start_paused = true)]
async fn a_lowering_that_waits_as_a_first_step_outlives_a_mute() {
    let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 118)]);
    stand.gate.forget_permits(1000);
    let _first = writer.submit(Origin::Socket, set("volume", "117"), Mode::Ordered);
    let _deep = writer.glide(Origin::Web, "volume".into(), 50, Mode::Latest);
    let let_go = writer.glide(Origin::Web, "volume".into(), 99, Mode::Latest);
    let _mute = writer.submit(Origin::Mqtt, set("mute", "on"), Mode::Latest);
    done(&writer, &stand).await;
    assert_eq!(volume_steps(&stand), [117, 99]);
    assert!(matches!(
        let_go.await,
        Ok(Glided::Landed(Response::Value(vo))) if vo.raw.as_i64() == Some(99)
    ));
}

/// A knob turned below that level leaves nothing to lower.
#[tokio::test(start_paused = true)]
async fn a_first_step_dropped_with_its_climb_raises_nothing() {
    let (writer, stand) = stand_in("gungnir2-v2", &[("volume", 118)]);
    stand.gate.forget_permits(1000);
    let _first = writer.submit(Origin::Socket, set("volume", "117"), Mode::Ordered);
    let _deep = writer.glide(Origin::Web, "volume".into(), 50, Mode::Latest);
    let _let_go = writer.glide(Origin::Web, "volume".into(), 99, Mode::Latest);
    writer.view().await;
    *stand.knob.lock().expect("the knob") = Some(60);
    done(&writer, &stand).await;
    assert_eq!(volume(&stand), Some(60), "{:?}", volume_steps(&stand));
}

/// A write that a test asks for while the one before it is in flight.
#[derive(Debug, Clone, Copy)]
enum Then {
    /// Set the volume.
    To(&'static str),
    /// Glide the volume there, as the web API does.
    Glide(i64),
    /// Touch the bar of a page there, or make as many presses.
    Touch(i64),
    Press(i64),
    /// Set the volume from the level that is shown, as the terminal's bar does.
    From(i64, i64),
    Unmute,
}

/// As a power-off is asked for, the last level that lowers the volume goes first, alone: no level that
/// waits before it is written, louder or not, and no raise. A step from the level before it, or one
/// that may not be written any more, goes first with that one, and so does the last level before an
/// unmute.
#[tokio::test(start_paused = true)]
async fn a_power_off_lets_no_raise_out_and_the_last_level_that_lowers_alone() {
    use Then::{From, Glide, Press, To, Touch, Unmute};
    let cases: [(i64, &str, bool, &[Then], &str); 21] = [
        (40, "41", false, &[To("90"), To("45")], "45"),
        (40, "41", false, &[To("90"), Glide(45)], "45"),
        (40, "41", false, &[To("90"), From(90, 45)], "40"),
        (60, "59", false, &[To("20"), To("45")], "45"),
        (60, "59", false, &[To("45"), To("20")], "20"),
        (60, "59", false, &[To("20"), To("70")], "20"),
        (40, "41", false, &[To("90")], ""),
        // A step down from the level before it, and one up, which is not written.
        (60, "59", false, &[To("20"), To("down")], "20, 19"),
        (60, "59", false, &[To("20"), From(20, 55)], "20"),
        // A climb ends with the power-off. While muted its first step is written, and none after it.
        (100, "99", false, &[To("50"), Glide(105)], "50"),
        (100, "99", true, &[To("50"), Glide(105)], "50, 95"),
        (110, "109", false, &[To("50"), Glide(100)], "50"),
        (110, "109", false, &[Glide(100)], "100"),
        // So does what a page asks for.
        (100, "99", false, &[To("50"), Touch(105)], "50"),
        (110, "109", false, &[To("50"), Touch(100)], "50"),
        (100, "99", false, &[To("50"), Press(55)], "50"),
        (100, "99", false, &[To("50"), Touch(105), Press(-2)], "50"),
        (110, "109", false, &[Touch(100)], "100"),
        // A level the device does not have is refused.
        (60, "59", false, &[To("20"), To("999")], "20, 999"),
        // An unmute never plays a level louder than the one asked for before it.
        (
            60,
            "59",
            true,
            &[To("20"), Unmute, To("45")],
            "20, unmute, 45",
        ),
        (40, "41", true, &[To("90"), Unmute], "unmute"),
    ];
    let mut wrong = Vec::new();
    for (reads, first, muted, then, wanted) in cases {
        let readings = [
            ("volume", reads),
            ("mute", i64::from(muted)),
            ("power", 1),
            ("gain", 1),
        ];
        let (writer, stand) = stand_in("freya2", &readings);
        stand.gate.forget_permits(1000);
        let ask = |key, value| writer.submit(Origin::Socket, set(key, value), Mode::Ordered);
        let mut answers = vec![ask("volume", first)];
        let mut page = Page::new(&writer, "a");
        for then in then {
            match *then {
                To(raw) => answers.push(ask("volume", raw)),
                Unmute => answers.push(ask("mute", "off")),
                Glide(raw) => drop(writer.glide(Origin::Web, "volume".into(), raw, Mode::Latest)),
                Touch(raw) => drop(page.make(VolumeMove::Level { raw, shown: raw })),
                Press(by) => drop(page.make(VolumeMove::Press { by })),
                From(from, raw) => {
                    let volume = "volume".to_string();
                    answers.push(writer.set_from(Origin::Socket, volume, raw, from, Some(1)));
                }
            }
        }
        writer.view().await;
        tokio::time::sleep(Duration::from_millis(10)).await;
        answers.push(ask("power", "off"));
        let sent = done(&writer, &stand).await;
        let sent = sent.iter().map(|on| match on.as_str() {
            "set mute off" => "unmute",
            on => on.trim_start_matches("set volume "),
        });
        let all = [first].into_iter().chain(wanted.split(", "));
        let all = all.filter(|on| !on.is_empty()).chain(["set power off"]);
        let sent: Vec<_> = sent.collect();
        if sent != all.collect::<Vec<_>>() {
            wrong.push(format!("at {reads}, {then:?}: {sent:?}, not {wanted}"));
        }
        for answer in answers {
            assert!(answer.await.is_ok(), "at {reads}, {then:?}: all answered");
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// A slider's level that took the place of a lowering of a kind nothing replaces stays before the
/// power-off whatever is asked for after that: only a newer level of a slider that lowers goes there in
/// its place, and stays as well. It goes no higher than a lower level asked for since.
#[tokio::test(start_paused = true)]
async fn a_lowering_before_a_power_off_stays_whatever_is_asked_after_it() {
    use Mode::{Latest, Ordered};
    let cases: [(&[(&str, Mode)], &str); 6] = [
        (&[("96", Ordered)], "20"),
        (&[("96", Latest)], "20"),
        (&[("10", Ordered)], "10"),
        (&[("10", Latest)], "10"),
        (&[("10", Latest), ("96", Ordered)], "10"),
        (&[("10", Latest), ("96", Latest)], "10"),
    ];
    for (after, wanted) in cases {
        let readings = [("volume", 60), ("mute", 0), ("power", 1), ("gain", 1)];
        let (writer, stand) = stand_in("freya2", &readings);
        stand.gate.forget_permits(1000);
        let ask = |raw, mode| drop(writer.submit(Origin::Web, set("volume", raw), mode));
        ask("59", Ordered);
        ask("30", Ordered);
        ask("20", Latest);
        let _off = writer.submit(Origin::Socket, set("power", "off"), Ordered);
        for (raw, mode) in after {
            ask(raw, *mode);
        }
        let sent = done(&writer, &stand).await;
        let wanted = [
            "volume 59".into(),
            format!("volume {wanted}"),
            "power off".into(),
        ];
        let wanted = wanted.map(|on| format!("set {on}"));
        assert_eq!(sent[..3], wanted, "then {after:?}");
    }
}

/// A Freya 2 in standby, its volume at 60, that was asked for a volume of 40, which is in flight, and to
/// switch on, which waits for that. The gate is shut.
async fn in_standby() -> (Writer, Stand, oneshot::Receiver<Outcome>) {
    let readings = [("volume", 60), ("mute", 0), ("power", 0), ("gain", 1)];
    let (writer, stand) = stand_in("freya2", &readings);
    stand.gate.forget_permits(1000);
    drop(writer.submit(Origin::Socket, set("volume", "40"), Mode::Ordered));
    let on = writer.submit(Origin::Web, set("power", "on"), Mode::Ordered);
    (writer, stand, on)
}

/// The device's `key` moved at the device itself, to raw step `raw`.
fn moved(stand: &Stand, key: &str, raw: &str) {
    let profile = stand_profile(stand);
    let status = svolder_profiles::intent(&profile, key, raw).expect("a step");
    let status = Message::status(status.id, status.value);
    publish_all(&stand.feed, [status].into_iter());
}

/// A device in standby may not take a mute: one asked for behind a power-on that waits for a lowering
/// goes out behind that power-on, whichever front end asks.
#[tokio::test(start_paused = true)]
async fn a_mute_goes_out_behind_the_power_on_that_waits_before_it() {
    for origin in ORIGINS {
        for mode in [Mode::Ordered, Mode::Latest] {
            let (writer, stand, on) = in_standby().await;
            let mute = writer.submit(origin, set("mute", "on"), mode);
            let wanted = ["set volume 40", "set power on", "set mute on"];
            assert_eq!(done(&writer, &stand).await, wanted, "{origin:?} {mode:?}");
            for answer in [on, mute] {
                let answer = answer.await;
                let done = matches!(answer, Ok(Outcome::Done(Response::Value(_))));
                assert!(done, "{origin:?} {mode:?}: {answer:?}");
            }
        }
    }
}

/// It waits for nothing on a device that is on, or that may be: one that has not said, one that was
/// switched on by a write it never answered, and one switched on by hand meanwhile.
#[tokio::test(start_paused = true)]
async fn a_mute_waits_for_no_power_on_of_a_device_that_may_be_on() {
    let wanted = ["set volume 40", "set mute on"];
    for power in [Some(1), None] {
        let readings = [("volume", 60), ("mute", 0), ("gain", 1)];
        let power = power.map(|raw| ("power", raw));
        let readings: Vec<_> = readings.into_iter().chain(power).collect();
        let (writer, stand) = stand_in("freya2", &readings);
        stand.gate.forget_permits(1000);
        let _volume = writer.submit(Origin::Socket, set("volume", "40"), Mode::Ordered);
        let _on = writer.submit(Origin::Web, set("power", "on"), Mode::Ordered);
        let _mute = writer.submit(Origin::Mqtt, set("mute", "on"), Mode::Latest);
        assert_eq!(done(&writer, &stand).await[..2], wanted, "{power:?}");
    }

    let readings = [("volume", 60), ("mute", 0), ("power", 0), ("gain", 1)];
    let (writer, stand) = stand_in("freya2", &readings);
    stand
        .times_out
        .store(true, std::sync::atomic::Ordering::SeqCst);
    drop(
        writer
            .submit(Origin::Web, set("power", "on"), Mode::Ordered)
            .await,
    );
    stand.gate.forget_permits(1000);
    let _volume = writer.submit(Origin::Socket, set("volume", "40"), Mode::Ordered);
    let _on = writer.submit(Origin::Web, set("power", "on"), Mode::Ordered);
    let _mute = writer.submit(Origin::Mqtt, set("mute", "on"), Mode::Latest);
    assert_eq!(done(&writer, &stand).await[1..3], wanted, "an answer lost");

    let (writer, stand, _on) = in_standby().await;
    let _mute = writer.submit(Origin::Mqtt, set("mute", "on"), Mode::Latest);
    writer.view().await;
    moved(&stand, "power", "1");
    tokio::time::sleep(Duration::from_millis(10)).await;
    let sent = done(&writer, &stand).await;
    assert_eq!(sent[..2], wanted, "switched on by hand");
}

/// The writes asked for behind a mute that waits, and what goes out once it can.
type Behind = (
    &'static [(&'static str, &'static str)],
    &'static [&'static str],
);

/// A mute that waits for a power-on is dropped for nothing but a newer write of the mute: not for a
/// power-off, for another power-on, nor with the lowering that both wait for.
#[tokio::test(start_paused = true)]
async fn a_mute_behind_a_power_on_is_written_whatever_becomes_of_that() {
    let cases: [Behind; 5] = [
        (&[("power", "off")], &["mute on", "power off"]),
        (&[("power", "on")], &["power on", "mute on"]),
        (&[("mute", "on")], &["power on", "mute on"]),
        (&[("mute", "off")], &["power on", "mute off"]),
        (&[("volume", "30")], &["power on", "mute on", "volume 30"]),
    ];
    for (then, wanted) in cases {
        let (writer, stand, _on) = in_standby().await;
        let _mute = writer.submit(Origin::Web, set("mute", "on"), Mode::Ordered);
        for (key, value) in then {
            drop(writer.submit(Origin::Socket, set(key, value), Mode::Ordered));
        }
        let all = ["volume 40"].into_iter().chain(wanted.iter().copied());
        let all: Vec<_> = all.map(|on| format!("set {on}")).collect();
        assert_eq!(done(&writer, &stand).await, all, "{then:?}");
    }

    let (writer, stand, _on) = in_standby().await;
    let _mute = writer.submit(Origin::Web, set("mute", "on"), Mode::Ordered);
    let refused = vec!["volume".to_string()];
    *stand.refuses.lock().expect("the refusals") = refused;
    let wanted = ["set volume 40", "set mute on"];
    assert_eq!(done(&writer, &stand).await, wanted, "a volume refused");
}
