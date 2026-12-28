// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! A chain that dies: seen, started again once, and given up on the second time in a row.

use super::*;
use crate::eq::control::exit::DEATH_WINDOW;
use crate::eq::tube::TubeOp;

/// The chain ends; the waiting task runs and the next tick answers.
async fn dies(control: &mut EqControl, chain: &FakeChain) {
    chain.die();
    tokio::task::yield_now().await;
    control.tick().await;
}

#[tokio::test]
async fn a_chain_that_dies_is_started_again_with_crossfeed_off() {
    let (mut control, chain, params) = setup(Keep::Memory);
    params.set_output(Some(bare_sink("a")));
    control.set_on(true).await.unwrap();
    control.crossfeed(xf(true)).await.unwrap();
    assert!(control.view().crossfeed.unwrap().on);
    let before = apply_count(&chain);

    chain.die();
    tokio::task::yield_now().await;
    // Between the death and the tick that answers it the view does not say live.
    assert!(!control.view().live);
    control.tick().await;

    assert_eq!(
        apply_count(&chain),
        before + 1,
        "the chain is started again once"
    );
    let view = control.view();
    assert!(view.on && view.live, "the EQ plays again");
    let xf = view.crossfeed.unwrap();
    assert!(!xf.on);
    assert_eq!(xf.off_reason.as_deref(), Some("chain-restarted"));
    assert!(
        xf.note
            .as_deref()
            .is_some_and(|note| note.contains("restarted"))
    );
    assert!(control.view().note.is_some());
    // The next death after the window is the first of a new run.
    ticks(&mut control, DEATH_WINDOW + 1).await;
    dies(&mut control, &chain).await;
    assert_eq!(apply_count(&chain), before + 2);
    assert!(control.view().on);
}

#[tokio::test]
async fn the_second_quick_death_after_a_restart_leaves_the_eq_off_with_a_note() {
    let (mut control, chain, _) = setup(Keep::Memory);
    control.set_on(true).await.unwrap();
    dies(&mut control, &chain).await;
    assert!(control.view().on);
    // The chain that was started again dies soon after (PipeWire restarting): started again.
    ticks(&mut control, WATCH_EVERY).await;
    dies(&mut control, &chain).await;
    assert!(
        control.view().on && control.view().live,
        "one quick death is ridden out"
    );
    let applied = apply_count(&chain);
    // And once more: a crash loop.
    ticks(&mut control, WATCH_EVERY).await;
    dies(&mut control, &chain).await;
    let view = control.view();
    assert!(
        !view.on && !view.live,
        "no chain runs, so the view says off"
    );
    assert!(
        view.note
            .as_deref()
            .is_some_and(|note| note.contains("chain stopped")),
        "{:?}",
        view.note
    );
    assert_eq!(
        apply_count(&chain),
        applied,
        "it is not started a third time"
    );
    assert_eq!(removes(&chain), 1);
    assert_eq!(chain.status().await.running, Some(false));
    // Nothing more happens by itself.
    ticks(&mut control, WATCH_EVERY * 3).await;
    assert_eq!(apply_count(&chain), applied);
}

#[tokio::test]
async fn a_death_after_one_an_apply_put_right_is_still_seen() {
    let (mut control, chain, _) = setup(Keep::Memory);
    control.set_on(true).await.unwrap();
    // A death, and an op applies a healthy chain before the tick takes the flag.
    chain.die();
    tokio::task::yield_now().await;
    control.set_on(true).await.unwrap();
    let applied = apply_count(&chain);
    ticks_of(&mut control, WATCH_EVERY).await;
    assert_eq!(apply_count(&chain), applied);
    // The chain dies again later: it is seen.
    chain.die();
    ticks_of(&mut control, 2).await;
    assert_eq!(apply_count(&chain), applied + 1);
    assert!(control.view().on && control.view().live);
}

#[tokio::test]
async fn a_chain_that_runs_for_crossfeed_alone_is_not_started_again_when_it_dies() {
    let (mut control, chain, params) = setup(Keep::Memory);
    params.set_output(Some(bare_sink("a")));
    control.crossfeed(xf(true)).await.unwrap();
    assert!(control.view().crossfeed.unwrap().on);
    let before = apply_count(&chain);
    dies(&mut control, &chain).await;
    assert_eq!(
        apply_count(&chain),
        before,
        "no chain is wanted with both off"
    );
    let view = control.view();
    assert!(!view.on && !view.crossfeed.unwrap().on);
    assert_eq!(chain.status().await.running, Some(false));
}

#[tokio::test]
async fn a_death_while_the_eq_is_off_does_nothing() {
    let (mut control, chain, _) = setup(Keep::Memory);
    control.set_on(true).await.unwrap();
    control.set_on(false).await.unwrap();
    let calls = chain.calls().len();
    dies(&mut control, &chain).await;
    assert_eq!(chain.calls().len(), calls);
    assert!(!control.view().on);
}

fn refusing(what: &str) -> EqFailure {
    EqFailure {
        what: what.to_string(),
        next: "Try again".to_string(),
    }
}

/// `count` ticks, the waiting task given its turn before each.
async fn ticks_of(control: &mut EqControl, count: u64) {
    for _ in 0..count {
        tokio::task::yield_now().await;
        control.tick().await;
    }
}

#[tokio::test]
async fn a_chain_another_svolder_removed_is_not_started_again() {
    let dir = Dir::new();
    saved(&dir.state(), vec![pk(1000.0, 1.0, 1.0)], vec![1], true);
    let (mut control, chain, _) = setup_curve(Keep::File(dir.state()));
    control.set_on(true).await.unwrap();
    let applied = apply_count(&chain);
    // The command line (no daemon behind it) took the chain away and wrote the state.
    chain.die();
    std::thread::sleep(std::time::Duration::from_millis(20));
    saved(&dir.state(), vec![pk(1000.0, 1.0, 1.0)], vec![1], false);
    tokio::task::yield_now().await;
    control.tick().await;
    assert_eq!(apply_count(&chain), applied, "its change is not undone");
    assert!(!control.view().on);
    assert!(!HostEqState::load(&dir.state()).unwrap().unwrap().on);
}

#[tokio::test]
async fn a_chain_another_svolder_replaced_is_not_started_again() {
    let (mut control, chain, _) = setup(Keep::Memory);
    control.set_on(true).await.unwrap();
    let applied = apply_count(&chain);
    chain.die();
    tokio::task::yield_now().await;
    // Another process applied a chain before this one's tick.
    let state = chain.state().unwrap();
    chain.set_running_again(state);
    control.tick().await;
    assert_eq!(apply_count(&chain), applied);
    assert!(control.view().on && control.view().live);
}

#[tokio::test]
async fn a_death_an_apply_already_put_right_is_dropped() {
    let (mut control, chain, _) = setup(Keep::Memory);
    control.set_on(true).await.unwrap();
    dies(&mut control, &chain).await;
    ticks(&mut control, WATCH_EVERY).await;
    chain.die();
    tokio::task::yield_now().await;
    control.set_on(true).await.unwrap();
    control.tick().await;
    assert!(control.view().on && control.view().live);
    assert_eq!(removes(&chain), 0);
}

#[tokio::test]
async fn a_restart_that_fails_is_tried_again_with_a_back_off_and_says_so() {
    let (mut control, chain, _) = setup(Keep::Memory);
    control.set_on(true).await.unwrap();
    let before = apply_count(&chain);
    chain.refuse(Some(refusing("PipeWire is not back")));
    chain.die();
    tokio::task::yield_now().await;
    control.tick().await;
    let view = control.view();
    assert!(!view.live, "no chain, so not live");
    assert!(
        view.note
            .as_deref()
            .is_some_and(|note| note.contains("trying again")),
        "{:?}",
        view.note
    );
    // Seconds go by: tries are 1 s, then 2 s apart, not one a tick.
    ticks_of(&mut control, WATCH_EVERY * 4).await;
    let tries = apply_count(&chain) - before;
    assert!((2..=4).contains(&tries), "{tries} tries in 4 s");
    assert!(removes(&chain) == 0, "the EQ is not turned off");
    // PipeWire is back.
    chain.refuse(None);
    ticks_of(&mut control, WATCH_EVERY * 5).await;
    let view = control.view();
    assert!(view.on && view.live, "{:?}", view.note);
}

#[tokio::test]
async fn a_turn_off_that_fails_after_a_crash_loop_is_not_tried_every_tick() {
    let (mut control, chain, _) = setup(Keep::Memory);
    control.set_on(true).await.unwrap();
    dies(&mut control, &chain).await;
    ticks_of(&mut control, WATCH_EVERY).await;
    // A real second quick death after a restart that went through.
    dies(&mut control, &chain).await;
    assert!(control.view().on, "the first quick death is ridden out");
    ticks_of(&mut control, WATCH_EVERY).await;
    chain.refuse(Some(refusing("cannot remove")));
    chain.die();
    ticks_of(&mut control, WATCH_EVERY * 4).await;
    let tries = removes(&chain);
    assert!((1..=4).contains(&tries), "{tries} removes in 4 s");
}

#[tokio::test]
async fn one_quick_death_whose_restart_is_retried_leaves_the_eq_on() {
    let (mut control, chain, _) = setup(Keep::Memory);
    control.set_on(true).await.unwrap();
    dies(&mut control, &chain).await;
    ticks_of(&mut control, WATCH_EVERY).await;
    // PipeWire restarts: the chain dies once more and the restart finds it not back yet.
    chain.refuse(Some(refusing("PipeWire is not back")));
    chain.die();
    ticks_of(&mut control, 2).await;
    chain.refuse(None);
    ticks_of(&mut control, WATCH_EVERY * 4).await;
    let view = control.view();
    assert!(view.on && view.live, "{:?}", view.note);
    assert_eq!(removes(&chain), 0);
}

#[tokio::test]
async fn an_eq_turned_off_during_the_back_off_is_not_said_to_be_tried_again() {
    let (mut control, chain, _) = setup(Keep::Memory);
    control.set_on(true).await.unwrap();
    chain.fails_to_start(Some(refusing("the unit did not start")));
    dies(&mut control, &chain).await;
    assert!(control.view().note.is_some_and(|n| n.contains("again in")));
    let tried = apply_count(&chain);
    control.set_on(false).await.unwrap();
    assert_eq!(control.view().note, None);
    ticks_of(&mut control, WATCH_EVERY * 3).await;
    assert_eq!(apply_count(&chain), tried);
    assert!(!control.view().on);
}

#[tokio::test]
async fn a_chain_systemd_brought_back_during_the_back_off_is_live_again() {
    let (mut control, chain, _) = setup(Keep::Memory);
    control.set_on(true).await.unwrap();
    let state = chain.state().unwrap();
    let before = apply_count(&chain);
    chain.refuse(Some(refusing("there is no default output")));
    dies(&mut control, &chain).await;
    assert!(!control.view().live);
    let tried = apply_count(&chain);
    assert_eq!(tried, before + 1);
    // The unit comes back with PipeWire, by itself, before the next try.
    chain.refuse(None);
    chain.set_running_again(state);
    ticks_of(&mut control, WATCH_EVERY * 3).await;
    let view = control.view();
    assert!(view.on && view.live, "{:?}", view.note);
    assert!(
        !view
            .note
            .as_deref()
            .is_some_and(|note| note.contains("trying again")),
        "{:?}",
        view.note
    );
    assert_eq!(
        apply_count(&chain),
        tried,
        "a chain that runs is left alone"
    );
    // The next death is a new one: its first retry waits a second, not two.
    chain.refuse(Some(refusing("there is no default output")));
    dies(&mut control, &chain).await;
    assert!(
        control
            .view()
            .note
            .is_some_and(|note| note.contains("in 1 s"))
    );
}

/// Whether a front end is told that the computer EQ's chain is tried again.
fn promises(control: &EqControl) -> bool {
    control
        .view()
        .note
        .is_some_and(|note| note.contains("trying again"))
}

/// A chain that runs for a stage alone is not started again, so a rebuild that took it down (the
/// tube's first switch-on, or the EQ's where nothing goes live) promises nothing.
#[tokio::test]
async fn a_chain_for_a_stage_alone_that_a_rebuild_took_down_is_given_up_and_promises_nothing() {
    for live in [true, false] {
        let dir = Dir::new();
        let (mut control, chain, params) = setup(Keep::File(dir.state()));
        control.live = live;
        params.set_output(Some(bare_sink("a")));
        control.crossfeed(xf(true)).await.unwrap();
        ticks_of(&mut control, 3).await;
        chain.fails_to_start(Some(refusing("the unit did not start")));
        let asked = match live {
            true => control.tube(TubeOp::On).await.map(|_| ()),
            false => control.set_on(true).await,
        };
        assert!(asked.is_err());
        let tried = apply_count(&chain);
        for tick in 0..30 * WATCH_EVERY {
            assert!(!promises(&control), "live {live}, tick {tick}");
            ticks_of(&mut control, 1).await;
        }
        assert_eq!(apply_count(&chain), tried, "live {live}: nothing is tried");
        let view = control.view();
        assert!(!view.on && !view.live && !view.tube.on);
        assert!(!view.crossfeed.unwrap().on);
        assert_eq!(view.note, None);
        assert!(!HostEqState::load(&dir.state()).unwrap().unwrap().on);
        // The next switch-on finds nothing in its way.
        chain.fails_to_start(None);
        control.set_on(true).await.unwrap();
        ticks_of(&mut control, 3).await;
        let view = control.view();
        assert!(view.on && view.live == live, "{:?}", view.note);
    }
}

/// The EQ turned off with a stage on, where nothing goes live: the rebuild that was to play flat
/// fails, so the EQ is on as it was and its chain is wanted.
#[tokio::test]
async fn an_eq_whose_turn_off_took_its_chain_down_is_tried_again() {
    let dir = Dir::new();
    let (mut control, chain, params) = setup(Keep::File(dir.state()));
    control.live = false;
    params.set_output(Some(bare_sink("a")));
    control.set_on(true).await.unwrap();
    control.crossfeed(xf(true)).await.unwrap();
    chain.fails_to_start(Some(refusing("the unit did not start")));
    assert!(control.set_on(false).await.is_err());
    assert!(control.view().on && promises(&control));
    chain.fails_to_start(None);
    let tried = apply_count(&chain);
    ticks_of(&mut control, 2 * WATCH_EVERY).await;
    assert_eq!(apply_count(&chain), tried + 1);
    assert!(control.view().on && !promises(&control));
    assert_eq!(chain.status().await.running, Some(true));
}

#[tokio::test]
async fn a_chain_that_runs_for_the_tube_alone_takes_the_tube_off_when_it_dies() {
    let (mut control, chain, params) = setup(Keep::Memory);
    chain.restarts_node_of(&params);
    params.set_output(Some(bare_sink("a")));
    control.tube(TubeOp::On).await.unwrap();
    let before = apply_count(&chain);
    dies(&mut control, &chain).await;
    let view = control.view();
    assert!(!view.on && !view.live);
    assert!(!view.tube.on && !view.tube.loaded, "no chain, no tube");
    assert!(view.tube.note.is_some());
    ticks_of(&mut control, 3 * WATCH_EVERY).await;
    assert_eq!(apply_count(&chain), before);
    // The next switch-on builds a chain again.
    control.tube(TubeOp::On).await.unwrap();
    assert_eq!(apply_count(&chain), before + 1);
    assert!(control.view().tube.on);
}

#[tokio::test]
async fn an_eq_another_svolder_turned_off_during_a_long_back_off_is_not_said_to_be_tried_again() {
    let dir = Dir::new();
    let (mut control, chain, _) = setup(Keep::File(dir.state()));
    control.set_on(true).await.unwrap();
    chain.fails_to_start(Some(refusing("the unit did not start")));
    dies(&mut control, &chain).await;
    ticks_of(&mut control, 4 * WATCH_EVERY).await;
    let note = control.view().note.unwrap_or_default();
    assert!(note.contains("again in 4 s"), "{note}");
    std::thread::sleep(std::time::Duration::from_millis(20));
    let mut state = HostEqState::load(&dir.state()).unwrap().unwrap();
    state.on = false;
    state.save(&dir.state()).unwrap();
    assert!(control.reload_if_changed());
    ticks_of(&mut control, 1).await;
    let view = control.view();
    assert!(!view.on);
    assert_eq!(view.note, None);
}

/// The container's start: the state says on and no chain runs. The start's own failure is tried
/// again as a death's is, whether it came before anything was started or after.
#[tokio::test]
async fn a_start_that_fails_is_tried_again_after_1_2_4_and_8_seconds() {
    for began in [true, false] {
        let dir = Dir::new();
        saved(&dir.state(), vec![pk(1000.0, 1.0, 1.0)], vec![1], true);
        let state = HostEqState::load(&dir.state()).unwrap().unwrap();
        // A chain the fake knows of is one its failing apply takes down.
        let chain = match began {
            true => FakeChain::with_state(state),
            false => FakeChain::new(),
        };
        chain.die();
        let mut control = over(&chain, &FakeParams::new(), Keep::File(dir.state()));
        chain.fails_to_start(Some(refusing("the sink did not appear")));
        assert!(control.reapply_if_on().await.is_err());
        assert!(!control.sync_running().await, "it is wanted still");
        let view = control.view();
        assert!(view.on && !view.live);
        let note = view.note.unwrap_or_default();
        assert!(
            note.contains("the sink did not appear") && note.contains("trying again in 1 s"),
            "{note}"
        );
        let mut at = Vec::new();
        let mut seen = apply_count(&chain);
        for tick in 1..=24 * WATCH_EVERY {
            ticks_of(&mut control, 1).await;
            if apply_count(&chain) > seen {
                seen = apply_count(&chain);
                at.push(tick / WATCH_EVERY);
            }
        }
        assert_eq!(at, [1, 3, 7, 15, 23], "began {began}");
        assert!(HostEqState::load(&dir.state()).unwrap().unwrap().on);
        chain.fails_to_start(None);
        ticks_of(&mut control, 8 * WATCH_EVERY).await;
        let view = control.view();
        assert!(view.on && view.live, "began {began}: {:?}", view.note);
        assert!(!promises(&control));
        assert_eq!(apply_count(&chain), seen + 1);
    }
}

/// The points do not play at the rate the sink has at the start: the next try reads the rate again.
#[tokio::test]
async fn a_start_its_sinks_rate_refused_is_tried_at_the_rate_the_sink_has_by_then() {
    let dir = Dir::new();
    saved(&dir.state(), vec![pk(10.0, 3.0, 1.0)], vec![1], true);
    let (mut control, chain, params) = setup(Keep::File(dir.state()));
    params.set_rate(Some(768_000));
    assert!(control.reapply_if_on().await.is_err());
    assert!(!control.sync_running().await);
    params.set_rate(Some(48_000));
    // The try alone, with no look before it: the fake lists a node while no chain runs, which would
    // tell the rate as no real one does.
    control.ticks += WATCH_EVERY;
    control.check_exit().await;
    let view = control.view();
    assert!(view.on && view.live, "{:?}", view.note);
    let calls = chain.calls();
    let rates: Vec<_> = calls
        .iter()
        .filter_map(|call| match call {
            ChainCall::Apply(request) => Some(request.rate_hz),
            _ => None,
        })
        .collect();
    assert_eq!(rates, [Some(768_000), Some(48_000)]);
}

/// A machine that cannot run the chain at all is not asked again and again.
#[tokio::test]
async fn a_start_where_the_computer_eq_is_unavailable_is_not_tried_again() {
    let dir = Dir::new();
    saved(&dir.state(), vec![pk(1000.0, 1.0, 1.0)], vec![1], true);
    let (mut control, chain, _) = setup(Keep::File(dir.state()));
    chain.refuse(Some(refusing("PipeWire is not installed")));
    assert!(control.reapply_if_on().await.is_err());
    assert!(control.sync_running().await, "the view says off");
    assert!(!promises(&control));
    let tried = apply_count(&chain);
    ticks_of(&mut control, 10 * WATCH_EVERY).await;
    assert_eq!(apply_count(&chain), tried);
    assert!(HostEqState::load(&dir.state()).unwrap().unwrap().on);
}

/// A drag while the chain is down: the lines that do not go give live changes up, and the apply
/// that follows brings the chain back, so nothing is tried again after it.
#[tokio::test]
async fn a_chain_a_failed_drag_brought_back_is_not_said_to_be_tried_again() {
    let (mut control, chain, params) = setup(Keep::Memory);
    control.set_on(true).await.unwrap();
    ticks_of(&mut control, 3).await;
    chain.fails_to_start(Some(refusing("the unit did not start")));
    dies(&mut control, &chain).await;
    ticks_of(&mut control, WATCH_EVERY).await;
    assert!(promises(&control));
    let tried = apply_count(&chain);
    chain.fails_to_start(None);
    params.takes(false);
    control.edit(gain(0, 3.0, false)).await.unwrap();
    ticks_of(&mut control, FAIL_LIMIT as u64 + 2).await;
    assert_eq!(apply_count(&chain), tried + 1, "before the next try is due");
    assert_eq!(chain.status().await.running, Some(true));
    let view = control.view();
    assert!(view.unavailable.is_some());
    assert_eq!(view.note, None);
}

#[tokio::test]
async fn a_turn_off_that_removes_the_chain_shows_crossfeed_off() {
    let (mut control, chain, params) = setup(Keep::Memory);
    params.set_output(Some(bare_sink("a")));
    control.set_on(true).await.unwrap();
    control.crossfeed(xf(true)).await.unwrap();
    assert!(control.view().crossfeed.unwrap().on);
    // The chain is gone and no tick has seen it: off has no chain to keep for the stage.
    chain.die();
    control.set_on(false).await.unwrap();
    assert_eq!(removes(&chain), 1);
    let view = control.view();
    assert!(!view.on);
    assert!(!view.crossfeed.unwrap().on);
}

#[tokio::test]
async fn a_dead_chain_that_ran_for_crossfeed_alone_leaves_flat_off() {
    let dir = Dir::new();
    let (mut control, chain, params) = setup(Keep::File(dir.state()));
    params.set_output(Some(bare_sink("a")));
    control.crossfeed(xf(true)).await.unwrap();
    assert!(control.flat);
    dies(&mut control, &chain).await;
    assert!(!control.flat);
    assert!(!HostEqState::load(&dir.state()).unwrap().unwrap().flat);
}
