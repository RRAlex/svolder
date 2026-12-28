// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! A volume rise that climbs through the device's writer, and the wait for it.

use super::*;
use crate::web::test_support::{FakeDaemon, fake_daemon, fake_daemon_and_device};
use crate::writer::Mode;

/// A rise of 6 dB or less that lands above three quarters of the range needs no question but
/// climbs, through the device's writer, and the tool reports the level the device reached.
#[tokio::test]
async fn a_rise_above_three_quarters_climbs_and_reports_the_level_reached() {
    let fleet = scripted("gungnir2-v2", &[("volume", 120)]);
    let answer = run(&fleet, None, set("volume", json!(0), false), false).await;
    assert!(went(&answer), "{answer:?}");
    assert_eq!(*fleet.glides.lock().unwrap(), [("volume".to_string(), 127)]);
    let CallToolResponse::Complete(result) = &answer else {
        panic!("{answer:?}");
    };
    let reply = result
        .structured_content
        .as_ref()
        .expect("a structured reply");
    assert_eq!(reply["value"], json!(0.0));
}

/// Every volume write goes through the device's writer, which judges it on its own reading: a
/// rise to three quarters and a lowering land at once there, and the tool reports the echo.
#[tokio::test]
async fn every_volume_write_goes_through_the_writer_and_one_that_may_land_at_once_lands() {
    let fleet = scripted("gungnir2-v2", &[("volume", 90)]);
    for raw in [95, 60] {
        let answer = run(
            &fleet,
            None,
            set("volume", json!(db(&fleet.profile, raw)), false),
            false,
        )
        .await;
        assert!(went(&answer), "{raw}: {answer:?}");
        let CallToolResponse::Complete(result) = &answer else {
            panic!("{answer:?}");
        };
        let reply = result
            .structured_content
            .as_ref()
            .expect("a structured reply");
        assert_eq!(reply["value"], json!(db(&fleet.profile, raw)), "{raw}");
    }
    assert_eq!(
        *fleet.glides.lock().unwrap(),
        [("volume".to_string(), 95), ("volume".to_string(), 60)]
    );
    assert_eq!(
        fleet.sets.lock().unwrap().last(),
        Some(&("volume".to_string(), "60".to_string()))
    );
}

/// An MCP climb another front end cuts short is reported, once the wait runs out, at the level
/// the device reached: not an error, and not a hang.
#[tokio::test(start_paused = true)]
async fn a_climb_cut_short_is_reported_at_the_level_reached() {
    let fleet = scripted("gungnir2-v2", &[("volume", 120)]);
    *fleet.stuck.lock().unwrap() = true;
    let started = Instant::now();
    let answer = run(&fleet, None, set("volume", json!(0), false), false).await;
    assert!(went(&answer), "{answer:?}");
    assert!(started.elapsed() >= CLIMB_WAIT, "{:?}", started.elapsed());
    assert!(
        started.elapsed() < CLIMB_WAIT + 2 * CLIMB_GRACE,
        "{:?}",
        started.elapsed()
    );
    let CallToolResponse::Complete(result) = &answer else {
        panic!("{answer:?}");
    };
    let reply = result
        .structured_content
        .as_ref()
        .expect("a structured reply");
    assert_eq!(reply["value"], json!(db(&fleet.profile, 120)));
}

/// A climb the tool waits for is waited for on the writer's climb watch: no read every few
/// milliseconds meanwhile, one when the climb has ended, and the answer carries the level reached.
#[tokio::test(start_paused = true)]
async fn a_climb_is_waited_for_on_the_watch_not_by_reading() {
    let fleet = scripted("gungnir2-v2", &[("volume", 120)]);
    *fleet.shown_climb.lock().unwrap() = true;
    let ending = Arc::clone(&fleet);
    let end = tokio::spawn(async move {
        tokio::time::sleep(Duration::from_secs(4)).await;
        ending.readings.lock().unwrap().insert("volume".into(), 127);
        ending.climb.send_replace(None);
    });
    let started = Instant::now();
    let answer = run(&fleet, None, set("volume", json!(0), false), false).await;
    end.await.unwrap();
    assert!(went(&answer), "{answer:?}");
    let gets = *fleet.gets.lock().unwrap();
    assert!(gets <= 2, "{gets} reads during a 4 s climb");
    assert_eq!(started.elapsed(), Duration::from_secs(4));
    let CallToolResponse::Complete(result) = &answer else {
        panic!("{answer:?}");
    };
    let reply = result
        .structured_content
        .as_ref()
        .expect("a structured reply");
    assert_eq!(reply["value"], json!(0.0));
}

/// The writer shows a climb a moment after it answers that one began: a climb that shows and ends
/// while the tool's one reading is out is over, and the answer does not wait out [`CLIMB_WAIT`].
#[tokio::test(start_paused = true)]
async fn a_climb_that_shows_and_ends_during_the_reading_is_not_waited_for() {
    let fleet = scripted("gungnir2-v2", &[("volume", 120)]);
    *fleet.stuck.lock().unwrap() = true;
    let hooked = Arc::clone(&fleet);
    let once = std::sync::atomic::AtomicBool::new(false);
    *fleet.on_read.lock().unwrap() = Some(Box::new(move |key| {
        if !hooked.glides.lock().unwrap().is_empty()
            && !once.swap(true, std::sync::atomic::Ordering::SeqCst)
        {
            hooked.climb.send_replace(Some(ClimbView {
                key: key.to_string(),
                target: 127,
            }));
            hooked.climb.send_replace(None);
        }
    }));
    let started = Instant::now();
    let answer = run(&fleet, None, set("volume", json!(0), false), false).await;
    assert!(went(&answer), "{answer:?}");
    assert!(started.elapsed() < CLIMB_WAIT, "{:?}", started.elapsed());
    // The guard's reading, the one that tells a shown climb apart, and the answer's.
    assert_eq!(*fleet.gets.lock().unwrap(), 3);
}

/// A climb the writer shows after the tool's one reading is waited for until it ends, and the
/// answer carries the level reached.
#[tokio::test(start_paused = true)]
async fn a_climb_that_shows_after_the_reading_is_waited_for() {
    let fleet = scripted("gungnir2-v2", &[("volume", 120)]);
    *fleet.stuck.lock().unwrap() = true;
    let hooked = Arc::clone(&fleet);
    let once = std::sync::atomic::AtomicBool::new(false);
    *fleet.on_read.lock().unwrap() = Some(Box::new(move |key| {
        if !hooked.glides.lock().unwrap().is_empty()
            && !once.swap(true, std::sync::atomic::Ordering::SeqCst)
        {
            hooked.climb.send_replace(Some(ClimbView {
                key: key.to_string(),
                target: 127,
            }));
        }
    }));
    let ending = Arc::clone(&fleet);
    let end = tokio::spawn(async move {
        tokio::time::sleep(Duration::from_secs(4)).await;
        ending.readings.lock().unwrap().insert("volume".into(), 127);
        ending.climb.send_replace(None);
    });
    let started = Instant::now();
    let answer = run(&fleet, None, set("volume", json!(0), false), false).await;
    end.await.unwrap();
    assert!(went(&answer), "{answer:?}");
    assert_eq!(started.elapsed(), Duration::from_secs(4));
    // The guard's reading, the one that tells a shown climb apart, and the answer's.
    assert_eq!(*fleet.gets.lock().unwrap(), 3);
    let CallToolResponse::Complete(result) = &answer else {
        panic!("{answer:?}");
    };
    let reply = result
        .structured_content
        .as_ref()
        .expect("a structured reply");
    assert_eq!(reply["value"], json!(0.0));
}

/// A daemon that stops answering reads once the climb has begun does not hold the tool past its
/// wait: it answers with an error then.
#[tokio::test(start_paused = true)]
async fn a_daemon_that_stops_answering_does_not_hold_a_climb_past_the_wait() {
    let fleet = scripted("gungnir2-v2", &[("volume", 120)]);
    *fleet.stuck.lock().unwrap() = true;
    *fleet.deaf.lock().unwrap() = true;
    let started = Instant::now();
    let answer = run(&fleet, None, set("volume", json!(0), false), false).await;
    assert!(is_error(&answer), "{answer:?}");
    assert!(
        started.elapsed() < CLIMB_WAIT + 2 * CLIMB_GRACE,
        "{:?}",
        started.elapsed()
    );
}

/// The assistant's `set_control` of the volume to `raw` on the fake Kara of `dac`.
async fn set_kara(dac: &FakeDaemon, raw: i64, confirm: bool) -> CallToolResponse {
    let registry = Registry::builtin().unwrap();
    let level = json!(db(registry.get("kara").unwrap(), raw));
    Tools::new(Arc::clone(&dac.fleet), true, None)
        .call(set("volume", level, confirm), Caller { can_ask: !confirm })
        .await
        .expect("an answer")
}

/// Where the answer says that the level ends.
fn ends(answer: &CallToolResponse) -> Value {
    let CallToolResponse::Complete(result) = answer else {
        panic!("{answer:?}");
    };
    let said = result.structured_content.as_ref().expect("a reply");
    said["on_its_way_to"]["value"].clone()
}

/// In the middle of a walk down, a rise is counted from where the walk ends: a level below the one the
/// device reads at that moment may still be far above that.
#[tokio::test(start_paused = true)]
async fn a_rise_in_the_middle_of_a_walk_down_is_asked_about() {
    let dac = fake_daemon("kara", "pre").await;
    set_kara(&dac, 90, true).await;
    tokio::time::sleep(Duration::from_secs(60)).await;
    let down = set_kara(&dac, 20, false).await;
    assert!(went(&down), "{down:?}");
    tokio::time::sleep(Duration::from_secs(1)).await;
    let up = set_kara(&dac, 70, false).await;
    assert!(asks(&up), "{up:?}");
    dac.stop().await;
}

/// A climb that is still on as the wait for it runs out is answered with where the climb ends, not with
/// its next step.
#[tokio::test(start_paused = true)]
async fn a_long_climb_is_answered_with_its_own_end() {
    let dac = fake_daemon("kara", "pre").await;
    set_kara(&dac, 90, true).await;
    tokio::time::sleep(Duration::from_secs(60)).await;
    let up = set_kara(&dac, 127, true).await;
    assert!(went(&up), "{up:?}");
    assert_eq!(ends(&up), json!(0.0), "{up:?}");
    dac.stop().await;
}

/// An assistant's raise and its unmute are asked for when they are, also while the device has yet to
/// answer the write before them: a lowering and a mute asked for after them stand.
#[tokio::test(start_paused = true)]
async fn what_is_asked_for_after_an_assistant_stands() {
    for (key, args, after) in [
        ("volume", json!(-10), ("volume", "20")),
        ("mute", json!(false), ("mute", "on")),
    ] {
        for lost in [false, true] {
            let (dac, device) = fake_daemon_and_device("gungnir2-v2", "dac").await;
            let info = dac.fleet.resolve(None).expect("one device");
            let ask = |key: &str, value: &str| {
                let (fleet, info) = (Arc::clone(&dac.fleet), info.clone());
                let command = Command::Set {
                    key: key.into(),
                    value: value.into(),
                    step: 1,
                    no_wait: false,
                };
                tokio::spawn(
                    async move { fleet.submit(&info, command, Mode::Ordered.into()).await },
                )
            };
            ask("volume", "30").await.expect("an answer");
            ask("mute", "on").await.expect("an answer");
            device.answer_late(Duration::from_millis(150));
            device.lose_answers(lost);
            let first = ask("volume", "41");
            tokio::time::sleep(Duration::from_millis(30)).await;
            device.lose_answers(false);
            let fleet = Arc::clone(&dac.fleet);
            let call = set(key, args.clone(), true);
            let assistant = tokio::spawn(async move {
                let tools = Tools::new(fleet, true, None);
                tools.call(call, Caller { can_ask: false }).await
            });
            tokio::time::sleep(Duration::from_millis(60)).await;
            let last = ask(after.0, after.1);
            tokio::time::sleep(Duration::from_secs(10)).await;
            for asked in [first, last] {
                asked.await.expect("an answer");
            }
            assistant.await.unwrap().expect("an answer");
            let feed = dac.fleet.watch(&info).expect("a device").feed;
            let reads = |key: &str| {
                let feed = feed.borrow();
                let profile = feed.profile.as_deref().expect("a profile");
                feed.current_step(profile.control_by_key(key).expect("a control").id)
            };
            let wanted = if key == "mute" { 1 } else { 20 };
            assert_eq!(reads(key), Some(wanted), "{key}, an answer lost: {lost}");
            dac.stop().await;
        }
    }
}

/// A volume on its way down from above the cap plays as loud as it reads until it is there: an unmute
/// is refused until then.
#[tokio::test(start_paused = true)]
async fn an_unmute_is_judged_by_the_louder_of_where_the_volume_is_and_where_it_goes() {
    let dac = fake_daemon("kara", "pre").await;
    set_kara(&dac, 90, true).await;
    tokio::time::sleep(Duration::from_secs(60)).await;
    let tools = Tools::new(Arc::clone(&dac.fleet), true, Some(-30.0));
    let mute = |on: bool| {
        let call = call("mute", json!({"on": on, "confirm": true}));
        tools.call(call, Caller { can_ask: false })
    };
    assert!(went(&mute(true).await.expect("an answer")));
    assert!(went(&set_kara(&dac, 20, false).await));
    tokio::time::sleep(Duration::from_secs(1)).await;
    let refused = mute(false).await.expect("an answer");
    assert!(is_error(&refused), "{refused:?}");
    let words = error_words(&refused);
    assert!(
        words.contains("above this server's limit of -30.0 dB"),
        "{words}"
    );
    tokio::time::sleep(Duration::from_secs(60)).await;
    let done = mute(false).await.expect("an answer");
    assert!(went(&done), "{done:?}");
    dac.stop().await;
}

/// A front end's write on the fake device of `dac`, waiting its turn: how it ended, later.
fn ask(dac: &FakeDaemon, key: &str, value: &str) -> tokio::task::JoinHandle<Outcome> {
    let (fleet, info) = (Arc::clone(&dac.fleet), dac.fleet.resolve(None));
    let command = Command::Set {
        key: key.into(),
        value: value.into(),
        step: 1,
        no_wait: false,
    };
    tokio::spawn(async move {
        let info = info.expect("one device");
        fleet.submit(&info, command, Mode::Ordered.into()).await
    })
}

/// What is on its way to a device that is asked for a level as the assistant acts: whether the answer
/// is lost, how long after that the assistant acts, and whether the level waits behind another one.
const ON_ITS_WAY: [(bool, u64, bool); 5] = [
    (false, 5, false),
    (false, 100, false),
    (false, 5, true),
    (true, 100, false),
    (true, 3000, false),
];

/// Ask the device of `dac` for the volume `raw` as `on_its_way` says, after a minute and a half of rest.
async fn on_its_way(
    dac: &FakeDaemon,
    device: &svolder_ble::FakeTransport,
    (lost, after, behind): (bool, u64, bool),
    raw: &str,
) {
    tokio::time::sleep(Duration::from_secs(90)).await;
    device.answer_late(Duration::from_millis(150));
    device.lose_answers(lost);
    if behind {
        drop(ask(dac, "volume", "49"));
        tokio::time::sleep(Duration::from_millis(1)).await;
    }
    drop(ask(dac, "volume", raw));
    tokio::time::sleep(Duration::from_millis(after)).await;
}

/// The assistant's call, for a client that can put a question to its user.
async fn act(dac: &FakeDaemon, cap: Option<f64>, call: CallToolRequestParams) -> CallToolResponse {
    let tools = Tools::new(Arc::clone(&dac.fleet), true, cap);
    let caller = Caller { can_ask: true };
    tools.call(call, caller).await.expect("an answer")
}

/// An unmute lets the volume through at a level that somebody asked for just before it, be it that the
/// device has yet to answer that one: above the cap it is refused.
#[tokio::test(start_paused = true)]
async fn an_unmute_is_judged_by_a_louder_level_the_device_has_yet_to_answer() {
    for case in ON_ITS_WAY {
        let (dac, device) = fake_daemon_and_device("gungnir2-v2", "dac").await;
        ask(&dac, "volume", "50").await.expect("an answer");
        ask(&dac, "mute", "on").await.expect("an answer");
        on_its_way(&dac, &device, case, "120").await;
        let unmute = call("mute", json!({"on": false, "confirm": true}));
        let refused = act(&dac, Some(-30.0), unmute).await;
        assert!(is_error(&refused), "{case:?}: {refused:?}");
        let words = error_words(&refused);
        assert!(words.contains("above this server's limit"), "{words}");
        dac.stop().await;
    }
}

/// A raise is counted from a lower level that somebody asked for just before it, be it that the device
/// has yet to answer that one: it is asked about, and refused above the cap.
#[tokio::test(start_paused = true)]
async fn a_raise_is_judged_from_a_lower_level_the_device_has_yet_to_answer() {
    let registry = Registry::builtin().unwrap();
    let level = |raw| json!(db(registry.get("gungnir2-v2").unwrap(), raw));
    for case in ON_ITS_WAY {
        let (dac, device) = fake_daemon_and_device("gungnir2-v2", "dac").await;
        ask(&dac, "volume", "80").await.expect("an answer");
        on_its_way(&dac, &device, case, "20").await;
        let asked = act(&dac, None, set("volume", level(78), false)).await;
        assert!(asks(&asked), "{case:?}: {asked:?}");
        let capped = act(&dac, Some(-30.0), set("volume", level(78), true)).await;
        assert!(is_error(&capped), "{case:?}: {capped:?}");
        dac.stop().await;
    }
}

/// A gain is raised from a lower one that somebody asked for just before it, be it that the device has
/// yet to answer that one.
#[tokio::test(start_paused = true)]
async fn a_gain_is_judged_from_a_lower_one_the_device_has_yet_to_answer() {
    for lost in [false, true] {
        let (dac, device) = fake_daemon_and_device("hati", "phono").await;
        ask(&dac, "gain", "4").await.expect("an answer");
        device.answer_late(Duration::from_millis(150));
        device.lose_answers(lost);
        drop(ask(&dac, "gain", "1"));
        tokio::time::sleep(Duration::from_millis(5)).await;
        let asked = act(&dac, None, set("gain", json!("60 dB"), false)).await;
        assert!(asks(&asked), "{asked:?}");
        dac.stop().await;
    }
}

/// A setting is not on while a level of it is on its way elsewhere.
#[tokio::test(start_paused = true)]
async fn a_setting_is_not_on_while_a_band_the_device_has_yet_to_answer_leaves_it() {
    let (dac, device) = fake_daemon_and_device("lokimax", "eq").await;
    let flat = || {
        act(
            &dac,
            None,
            call("load_preset", json!({"name": "flat", "confirm": true})),
        )
    };
    assert!(went(&flat().await));
    tokio::time::sleep(Duration::from_secs(5)).await;
    let on = flat().await;
    assert_eq!(structured(&on)["writes"], json!(0), "{on:?}");
    device.answer_late(Duration::from_millis(150));
    let profile = dac
        .fleet
        .profile(&dac.fleet.resolve(None).unwrap())
        .unwrap();
    let table = profile.builtin_settings.as_ref().expect("settings");
    drop(ask(&dac, &table.keys[0], "max"));
    tokio::time::sleep(Duration::from_millis(5)).await;
    let written = flat().await;
    assert_eq!(structured(&written)["writes"], json!(1), "{written:?}");
    dac.stop().await;
}

/// On a device that takes its time, where the volume is heading counts beside where it is: on a way up
/// past the cap an unmute is refused from the start, and a raise is counted from where the volume is,
/// though the way ends above it.
#[tokio::test(start_paused = true)]
async fn an_assistant_is_judged_by_both_ends_of_a_way_up() {
    let registry = Registry::builtin().unwrap();
    let level = json!(db(registry.get("kara").unwrap(), 100));
    for after in [5, 100, 1000, 3000] {
        let dac = fake_daemon("kara", "pre").await;
        set_kara(&dac, 50, true).await;
        tokio::time::sleep(Duration::from_secs(90)).await;
        assert!(went(
            &act(&dac, None, call("mute", json!({"on": true}))).await
        ));
        drop(ask(&dac, "volume", "120"));
        tokio::time::sleep(Duration::from_millis(after)).await;
        let unmute = call("mute", json!({"on": false, "confirm": true}));
        let refused = act(&dac, Some(-30.0), unmute).await;
        assert!(is_error(&refused), "{after}: {refused:?}");
        let words = error_words(&refused);
        assert!(words.contains("above this server's limit"), "{words}");
        let mut raise = set("volume", level.clone(), false);
        let asked = act(&dac, None, raise.clone()).await;
        assert!(asks(&asked), "{after}: {asked:?}");
        // The volume walks on while the user reads the question, and the yes counts all the same.
        if after < 1000 {
            dac.stop().await;
            continue;
        }
        tokio::time::sleep(Duration::from_secs(2)).await;
        raise.request_state = Some(state_of(asked));
        raise.input_responses = Some([(ASK.to_string(), yes())].into_iter().collect());
        let agreed = act(&dac, None, raise).await;
        assert!(went(&agreed), "{after}: {agreed:?}");
        dac.stop().await;
    }
}
