// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The computer's tube stage on the bridge: its three entities, their states and the commands
//! that reach the controller as one per-field change each.

use std::collections::BTreeMap;

use svolder_host::eq::tube::TubeVoicing;
use svolder_ipc::TubeChange;

use super::*;

/// A computer view whose tube stage is `on`, playing `voicing` at `amount` dB.
fn tube_computer_view(on: bool, voicing: TubeVoicing, amount: f32) -> svolder_ipc::host::HostView {
    let mut view = computer_view(false, None, 0.0);
    let tube = &mut view.eq.as_mut().unwrap().tube;
    tube.on = on;
    tube.settings.voicing = voicing;
    tube.settings.knobs_mut().amount_db = amount;
    view
}

fn tube_calls(switch: &RecordingSwitch) -> Vec<TubeChange> {
    switch.tubes.lock().unwrap().clone()
}

fn amount(db: f64) -> TubeChange {
    TubeChange::Knobs {
        values: BTreeMap::from([("amount".to_string(), db)]),
    }
}

#[tokio::test]
async fn the_tube_is_announced_and_its_states_follow_the_view() {
    let (mut task, tx, _switch) =
        with_computer(tube_computer_view(true, TubeVoicing::Set, 6.0), Ok(())).await;
    task.publish_computer();
    let published = task.computer.as_ref().unwrap();
    for entity in [
        "switch/svolder_computer_reframe/computer_tube",
        "select/svolder_computer_reframe/computer_tube_voicing",
        "number/svolder_computer_reframe/computer_tube_amount",
    ] {
        assert!(
            published
                .configs
                .contains_key(&format!("homeassistant/{entity}/config")),
            "{entity}"
        );
    }
    assert_eq!(
        published.tube_state,
        Some(("ON", "SET".to_string(), "6".to_string()))
    );

    tx.send_replace(tube_computer_view(false, TubeVoicing::PushPull, -2.0));
    task.changed("computer_reframe");
    task.publish_computer();
    assert_eq!(
        task.computer.as_ref().unwrap().tube_state,
        Some(("OFF", "Push-pull".to_string(), "-2".to_string()))
    );
}

#[tokio::test]
async fn host_audio_off_clears_the_tube_with_the_computer() {
    let (mut task, tx, _switch) =
        with_computer(tube_computer_view(true, TubeVoicing::Otl, 0.0), Ok(())).await;
    task.publish_computer();
    assert!(task.computer.as_ref().unwrap().tube_state.is_some());
    tx.send_replace(svolder_ipc::host::HostView::default());
    task.changed("computer_reframe");
    task.publish_computer();
    let published = task.computer.as_ref().unwrap();
    assert!(published.configs.is_empty() && published.tube_state.is_none());
}

#[tokio::test]
async fn tube_commands_reach_the_controller_as_one_change_each() {
    let (mut task, _tx, switch) =
        with_computer(tube_computer_view(false, TubeVoicing::Otl, 0.0), Ok(())).await;
    for (key, body) in [
        ("computer_tube", &b"ON"[..]),
        ("computer_tube", b" off "),
        ("computer_tube_voicing", b"Push-pull"),
        ("computer_tube_voicing", b"hybrid"),
        ("computer_tube_amount", b"12"),
        ("computer_tube_amount", b" -3.5 "),
        // Outside the range: the controller refuses it, the bridge does not clamp it.
        ("computer_tube_amount", b"250"),
    ] {
        task.message(&format!("svolder/computer_reframe/{key}/set"), body, false);
        // One at a time: an amount asked while an earlier one waits replaces it.
        settle(&mut task).await;
    }
    let mut calls = tube_calls(&switch);
    let word = |w: &str| TubeChange::Voicing { word: w.into() };
    let mut want = vec![
        TubeChange::On,
        TubeChange::Off,
        word("push-pull"),
        word("hybrid"),
        amount(12.0),
        amount(-3.5),
        amount(250.0),
    ];
    let key = |c: &TubeChange| format!("{c:?}");
    calls.sort_by_key(key);
    want.sort_by_key(key);
    assert_eq!(calls, want);
    // The EQ's own switch was not touched.
    assert!(computer_calls(&switch).is_empty());
}

#[tokio::test]
async fn the_last_tube_amount_asked_is_the_one_applied() {
    let (mut task, _tx, switch) =
        with_computer(tube_computer_view(true, TubeVoicing::Otl, 0.0), Ok(())).await;
    let key = "svolder/computer_reframe/computer_tube_amount/set";
    task.message(key, b"1", false);
    // The write of 1 is under way (it takes its time) when the next two are asked.
    for _ in 0..5 {
        tokio::task::yield_now().await;
    }
    task.message(key, b"2", false);
    task.message(key, b"3", false);
    settle(&mut task).await;
    let calls = tube_calls(&switch);
    assert_eq!(calls.last(), Some(&amount(3.0)), "{calls:?}");
}

#[tokio::test]
async fn unknown_tube_commands_change_nothing() {
    let (mut task, _tx, switch) =
        with_computer(tube_computer_view(true, TubeVoicing::Otl, 0.0), Ok(())).await;
    for body in [&b"warm"[..], b"push_pull", b"", &[0xff]] {
        task.message(
            "svolder/computer_reframe/computer_tube_voicing/set",
            body,
            false,
        );
    }
    for body in [&b"loud"[..], b"NaN", b"", &[0xff]] {
        task.message(
            "svolder/computer_reframe/computer_tube_amount/set",
            body,
            false,
        );
    }
    task.message(
        "svolder/computer_reframe/computer_tube/set",
        b"toggle",
        false,
    );
    settle(&mut task).await;
    assert!(tube_calls(&switch).is_empty());
}

#[tokio::test]
async fn a_refused_tube_command_is_followed_by_the_views_state() {
    let (mut task, _tx, switch) = with_computer(
        tube_computer_view(false, TubeVoicing::Hybrid, 3.0),
        Err("the tube stage could not load".into()),
    )
    .await;
    task.publish_computer();
    task.message("svolder/computer_reframe/computer_tube/set", b"ON", false);
    settle(&mut task).await;
    assert_eq!(tube_calls(&switch), [TubeChange::On]);
    assert!(task.computer.as_ref().unwrap().dirty);
    task.publish_computer();
    assert_eq!(
        task.computer.as_ref().unwrap().tube_state,
        Some(("OFF", "Hybrid".to_string(), "3".to_string()))
    );
}

#[tokio::test]
async fn a_tube_command_the_host_cannot_take_does_nothing() {
    let (mut task, _tx, switch) =
        with_computer(svolder_ipc::host::HostView::default(), Ok(())).await;
    for key in [
        "computer_tube",
        "computer_tube_voicing",
        "computer_tube_amount",
    ] {
        task.message(&format!("svolder/computer_reframe/{key}/set"), b"ON", false);
    }
    settle(&mut task).await;
    assert!(tube_calls(&switch).is_empty());
}

/// Home Assistant's amount and loudness strength take their place in the computer's own line as
/// they arrive: a value another front end asks for later is the one that stays, and of a drag only
/// the newest value waits.
#[tokio::test]
async fn a_later_value_from_elsewhere_is_not_followed_by_an_older_one() {
    use svolder_host::fake::{FakeChain, FakeParams};
    let service = Arc::new(crate::host::HostService::idle());
    let (chain, params) = (FakeChain::new(), FakeParams::new());
    params.with_tube_ports();
    params.with_loudness_ports();
    service.run_with_eq(chain.clone(), params);
    let eq = |op: svolder_ipc::HostEqOp| {
        let service = Arc::clone(&service);
        async move {
            let done = service.host_eq(op, &[], |_| Vec::new(), |_| async { Ok(()) });
            done.await.map_err(|why| why.to_string())
        }
    };
    let tube = |change| svolder_ipc::HostEqOp::Tube { change };
    let strength = |pct| crate::host::loudness_op(None, Some(pct));

    let mut view = tube_computer_view(true, TubeVoicing::Otl, 0.0);
    view.eq.as_mut().unwrap().loudness = Some(Default::default());
    let (mut task, _tx, _switch) = with_computer(view, Ok(())).await;
    task.computer.as_mut().unwrap().switch = service.eq_switch();

    // the stage's first turning on holds the line while its chain starts
    chain.hold_applies(true);
    let on = ask_elsewhere(eq(tube(TubeChange::On))).await;
    for body in [&b"3"[..], b"4", b"6"] {
        task.message(
            "svolder/computer_reframe/computer_tube_amount/set",
            body,
            false,
        );
    }
    for body in [&b"60"[..], b"70", b"80"] {
        let key = "svolder/computer_reframe/computer_loudness_strength/set";
        task.message(key, body, false);
    }
    let lower = ask_elsewhere(eq(tube(amount(-6.0)))).await;
    let less = ask_elsewhere(eq(strength(20.0))).await;
    for _ in 0..20 {
        tokio::task::yield_now().await;
    }
    // of each drag the newest value alone is left in the line
    let mut ended = 0;
    while let Some(outcome) = task.writes.try_join_next() {
        assert!(matches!(outcome, Ok(WriteOutcome::Replaced)));
        ended += 1;
    }
    assert_eq!(ended, 4, "the values a newer one replaced left the line");
    chain.hold_applies(false);
    settle(&mut task).await;
    for asked in [on, lower, less] {
        asked.await.expect("the other front end");
    }
    let eq = service.eq_now().expect("a computer");
    assert_eq!(eq.tube.settings.knobs().amount_db, -6.0);
    assert_eq!(eq.loudness.expect("loudness").strength_pct, 20.0);
}
