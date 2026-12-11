// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The tube stage in the controller: its first switch-on, every reset, the failed load and the
//! knob streams.

use super::*;
use crate::eq::live::OutputSink;
use crate::eq::tube::{TubeOp, TubeSettings};
use svolder_tube::params::Voicing;

fn sink(name: &str) -> OutputSink {
    OutputSink {
        name: name.to_string(),
        description: Some(format!("{name} (description)")),
        rate_hz: Some(48_000),
    }
}

async fn looks(control: &mut EqControl, seconds: u64) {
    for _ in 0..seconds * WATCH_EVERY {
        control.tick().await;
    }
}

fn applies(chain: &FakeChain) -> Vec<ApplyRequest> {
    chain
        .calls()
        .into_iter()
        .filter_map(|call| match call {
            ChainCall::Apply(request) => Some(request),
            _ => None,
        })
        .collect()
}

fn removes(chain: &FakeChain) -> usize {
    chain
        .calls()
        .iter()
        .filter(|call| **call == ChainCall::Remove)
        .count()
}

/// The lines that went to the tube node.
fn tube_lines(params: &FakeParams) -> Vec<Vec<(String, f64)>> {
    params
        .sent()
        .into_iter()
        .filter(|line| line.iter().any(|(name, _)| name.starts_with("tube:")))
        .collect()
}

/// A controller with the EQ on over a chain whose node restarts at every apply, the output `a`
/// seen.
async fn eq_on() -> (EqControl, FakeChain, FakeParams) {
    let (mut control, chain, params) = setup(Keep::Memory);
    chain.restarts_node_of(&params);
    params.set_output(Some(sink("a")));
    control.set_on(true).await.unwrap();
    (control, chain, params)
}

/// A controller with the EQ on and the tube on.
async fn both_on() -> (EqControl, FakeChain, FakeParams) {
    let (mut control, chain, params) = eq_on().await;
    control.tube(TubeOp::On).await.unwrap();
    (control, chain, params)
}

/// Settings that are not the stock ones.
#[allow(clippy::field_reassign_with_default)]
fn tuned() -> TubeSettings {
    let mut settings = TubeSettings::default();
    settings.voicing = Voicing::Set;
    settings.per_voicing[Voicing::Set.index() as usize].amount_db = 12.5;
    settings.load.rating_ohm = 32.0;
    settings
}

/// A state file of a chain that runs with the EQ on, the tube node in it and the stage playing,
/// as a run that did not stop gracefully left it.
fn left_on(dir: &Dir) -> HostEqState {
    saved(&dir.state(), vec![pk(1000.0, 2.0, 1.0)], vec![1], true);
    let mut state = HostEqState::load(&dir.state()).unwrap().unwrap();
    state.tube = Some(tuned());
    state.tube_on = true;
    state.tube_loaded = true;
    state.save(&dir.state()).unwrap();
    state
}

#[tokio::test]
async fn the_first_on_rebuilds_once_with_the_node_and_later_switches_are_lines() {
    let (mut control, chain, params) = eq_on().await;
    assert!(applies(&chain).iter().all(|request| request.tube.is_none()));

    let view = control.tube(TubeOp::On).await.unwrap();
    let all = applies(&chain);
    assert_eq!(all.len(), 2, "one rebuild to add the node");
    assert!(all[1].tube.is_some(), "the rebuild's config has the node");
    assert!(view.on && view.loaded);
    let lines = tube_lines(&params);
    assert_eq!(lines.len(), 1);
    assert_eq!(lines[0].len(), 23, "every port goes with the first line");
    assert_eq!(value(&lines[0], "tube:on"), Some(1.0));

    control.tube(TubeOp::Off).await.unwrap();
    assert_eq!(
        tube_lines(&params).last().unwrap(),
        &vec![("tube:on".to_string(), 0.0)]
    );
    assert!(control.view().tube.loaded, "the node stays in the graph");

    control.tube(TubeOp::On).await.unwrap();
    assert_eq!(
        tube_lines(&params).last().unwrap(),
        &vec![("tube:on".to_string(), 1.0)],
        "a later switch-on is one port"
    );
    assert_eq!(applies(&chain).len(), 2, "no rebuild after the first");
}

#[tokio::test]
async fn on_with_the_eq_off_runs_a_flat_chain_for_the_tube_and_off_removes_it() {
    let (mut control, chain, params) = setup(Keep::Memory);
    chain.restarts_node_of(&params);
    params.set_output(Some(sink("a")));
    control.tube(TubeOp::On).await.unwrap();
    let all = applies(&chain);
    assert_eq!(all.len(), 1);
    assert!(all[0].flat && all[0].tube.is_some());
    assert!(!control.view().on, "the EQ itself is off");

    control.tube(TubeOp::Off).await.unwrap();
    assert_eq!(removes(&chain), 1, "a chain for the tube alone is removed");
    let view = control.view().tube;
    assert!(!view.on && !view.loaded, "and takes the node with it");
}

#[tokio::test]
async fn the_eq_removed_takes_the_node_with_it() {
    let (mut control, chain, params) = both_on().await;
    control.tube(TubeOp::Off).await.unwrap();
    assert!(control.view().tube.loaded);
    control.set_on(false).await.unwrap();
    assert_eq!(removes(&chain), 1);
    assert!(!control.view().tube.loaded);
    // The next switch-on is a first one again: the node goes into a new chain.
    params.restart_node();
    control.tube(TubeOp::On).await.unwrap();
    assert!(applies(&chain).last().unwrap().tube.is_some());
}

#[tokio::test]
async fn with_the_tube_on_the_eq_off_keeps_the_chain_flat() {
    let (mut control, chain, _) = both_on().await;
    control.set_on(false).await.unwrap();
    assert_eq!(removes(&chain), 0, "the tube keeps the chain");
    assert!(!control.view().on && control.view().tube.on);
    control.tube(TubeOp::Off).await.unwrap();
    assert_eq!(removes(&chain), 1);
}

#[tokio::test]
async fn a_start_over_a_state_that_says_on_turns_the_stage_off_and_keeps_the_rest() {
    let dir = Dir::new();
    let state = left_on(&dir);
    let chain = FakeChain::with_state(state);
    let params = FakeParams::new();
    params.with_tube_ports();
    let mut control = EqControl::new(
        Arc::new(chain.clone()),
        Box::new(params.clone()),
        Keep::File(dir.state()),
    );
    let view = control.view().tube;
    assert!(!view.on, "never on after a start");
    assert!(view.loaded, "the config still holds the node");
    assert_eq!(view.settings, tuned(), "the settings are kept");
    assert!(view.note.unwrap().contains("restart"));
    looks(&mut control, 2).await;
    assert_eq!(
        tube_lines(&params).last().unwrap(),
        &vec![("tube:on".to_string(), 0.0)],
        "the node that may still play is told off"
    );
    let file = HostEqState::load(&dir.state()).unwrap().unwrap();
    assert!(!file.tube_on && file.tube_loaded);
    assert_eq!(file.tube, Some(tuned()));
    // A chain removed takes the node with it: the next one is applied without it.
    control.edit(gain(0, 3.0, true)).await.unwrap();
    control.set_on(false).await.unwrap();
    control.set_on(true).await.unwrap();
    assert!(
        applies(&chain).last().unwrap().tube.is_none(),
        "removed chains hold no node"
    );
}

/// A controller that keeps its state in a file, with the EQ on and the tube on with the tuned
/// settings.
async fn tuned_on(dir: &Dir) -> (EqControl, FakeChain, FakeParams) {
    let chain = FakeChain::new();
    let params = FakeParams::new();
    chain.restarts_node_of(&params);
    params.set_output(Some(sink("a")));
    let mut control = EqControl::new(
        Arc::new(chain.clone()),
        Box::new(params.clone()),
        Keep::File(dir.state()),
    );
    control.set_on(true).await.unwrap();
    control.tube(TubeOp::Set(tuned())).await.unwrap();
    control.tube(TubeOp::On).await.unwrap();
    (control, chain, params)
}

/// The tube stage is off with its settings kept, in the view and in the file.
fn off_with_the_tuned_settings(control: &EqControl, dir: &Dir, note: &str) {
    let view = control.view().tube;
    assert!(!view.on && view.loaded);
    assert!(view.note.unwrap().contains(note));
    assert_eq!(view.settings, tuned(), "the settings stay");
    let file = HostEqState::load(&dir.state()).unwrap().unwrap();
    assert!(
        !file.tube_on && file.tube_loaded,
        "saved off, the node still in"
    );
    assert_eq!(file.tube, Some(tuned()), "saved with the tuned settings");
}

#[tokio::test]
async fn a_chain_restart_a_rate_change_and_an_output_switch_turn_the_stage_off() {
    // The chain restarts: it plays its config, which holds the node off.
    let dir = Dir::new();
    let (mut control, _, params) = tuned_on(&dir).await;
    looks(&mut control, 1).await;
    assert!(control.view().tube.on, "no change, no reset");
    params.restart_node();
    looks(&mut control, 1).await;
    off_with_the_tuned_settings(&control, &dir, "restarted");

    // The sink's rate changes: the node keeps the controls it was given, so it is told off.
    let dir = Dir::new();
    let (mut control, _, params) = tuned_on(&dir).await;
    looks(&mut control, 1).await;
    params.set_rate(Some(44_100));
    looks(&mut control, 2).await;
    off_with_the_tuned_settings(&control, &dir, "44100");
    assert_eq!(
        tube_lines(&params).last().unwrap(),
        &vec![("tube:on".to_string(), 0.0)]
    );

    // The output changes: the node plays on, so it is told off.
    let dir = Dir::new();
    let (mut control, chain, params) = tuned_on(&dir).await;
    looks(&mut control, 1).await;
    params.set_output(Some(sink("b")));
    looks(&mut control, 2).await;
    off_with_the_tuned_settings(&control, &dir, "b (description)");
    assert_eq!(
        tube_lines(&params).last().unwrap(),
        &vec![("tube:on".to_string(), 0.0)]
    );
    assert_eq!(removes(&chain), 0, "the EQ plays on");
}

#[tokio::test]
async fn a_rate_change_with_the_eq_off_removes_the_chain_that_ran_for_the_tube_alone() {
    let dir = Dir::new();
    let chain = FakeChain::new();
    let params = FakeParams::new();
    chain.restarts_node_of(&params);
    params.set_output(Some(sink("a")));
    let mut control = EqControl::new(
        Arc::new(chain.clone()),
        Box::new(params.clone()),
        Keep::File(dir.state()),
    );
    control.tube(TubeOp::Set(tuned())).await.unwrap();
    control.tube(TubeOp::On).await.unwrap();
    assert!(!control.view().on, "the EQ itself is off");
    looks(&mut control, 1).await;
    assert_eq!(removes(&chain), 0);
    params.set_rate(Some(44_100));
    // The owed line is made at the look that sees the rate, not at a later one.
    looks(&mut control, 1).await;
    assert_eq!(removes(&chain), 1, "the flat chain for the tube alone goes");
    let view = control.view().tube;
    assert!(!view.on && !view.loaded);
    assert!(view.note.unwrap().contains("44100"));
    assert_eq!(view.settings, tuned(), "the settings stay");
    let file = HostEqState::load(&dir.state()).unwrap().unwrap();
    assert!(!file.tube_on, "saved off");
    assert_eq!(file.tube, Some(tuned()), "saved with the tuned settings");
}

#[tokio::test]
async fn a_rebuilt_graph_while_the_stage_is_off_sends_every_port_at_the_next_switch_on() {
    // On, amount 10 sent, off, then the graph is built again from the config (a new rate, or a
    // chain that started again): what was sent is forgotten, so the next switch-on sends them
    // all, the amount included.
    for rebuilt in ["rate", "restart"] {
        let (mut control, _, params) = both_on().await;
        let mut settings = control.view().tube.settings;
        settings.knobs_mut().amount_db = 10.0;
        control.tube(TubeOp::Set(settings)).await.unwrap();
        control.tick().await;
        assert_eq!(
            tube_lines(&params).last().unwrap(),
            &vec![("tube:amount".to_string(), 10.0)]
        );
        control.tube(TubeOp::Off).await.unwrap();
        match rebuilt {
            "rate" => params.set_rate(Some(44_100)),
            _ => params.restart_node(),
        }
        looks(&mut control, 1).await;
        control.tube(TubeOp::On).await.unwrap();
        let line = tube_lines(&params).pop().unwrap();
        assert_eq!(line.len(), 23, "{rebuilt}: every port");
        assert_eq!(value(&line, "tube:amount"), Some(10.0), "{rebuilt}");
        assert_eq!(value(&line, "tube:on"), Some(1.0), "{rebuilt}");
    }
}

#[tokio::test]
async fn a_rebuild_svolder_makes_for_another_stage_keeps_the_stage_on_and_sends_it_again() {
    use super::vs::put_set;
    use crate::eq::SpeakersEdit;
    let dir = Dir::new();
    let store = Arc::new(svolder_speakers::Store::new(&dir.0.join("speakers")));
    put_set(&store, "set-a", "Dummy head, A");
    put_set(&store, "set-b", "Dummy head, B");
    let chain = FakeChain::new();
    let params = FakeParams::new();
    chain.restarts_node_of(&params);
    params.set_output(Some(sink("a")));
    params.with_speakers_ports(false);
    let mut control = EqControl::new(
        Arc::new(chain.clone()),
        Box::new(params.clone()),
        Keep::Memory,
    )
    .with_speakers(store);
    let edit = |on, set: Option<&str>| SpeakersEdit {
        on,
        set: set.map(str::to_string),
        done: true,
    };
    control.set_on(true).await.unwrap();
    control.speakers(edit(None, Some("set-a"))).await.unwrap();
    control.speakers(edit(Some(true), None)).await.unwrap();
    control.tube(TubeOp::On).await.unwrap();
    looks(&mut control, 1).await;
    let built = applies(&chain).len();
    let sent = tube_lines(&params).len();

    // Another set is one rebuild; the new node has the stage off, and the stage that was on is
    // sent every port again.
    control.speakers(edit(None, Some("set-b"))).await.unwrap();
    assert_eq!(applies(&chain).len(), built + 1, "one rebuild");
    assert!(
        applies(&chain).last().unwrap().tube.is_some(),
        "with the node"
    );
    looks(&mut control, 1).await;
    let view = control.view().tube;
    assert!(view.on && view.loaded, "{view:?}");
    let lines = tube_lines(&params);
    assert_eq!(lines.len(), sent + 1, "one line for the new node");
    assert_eq!(lines.last().unwrap().len(), 23, "every port");
    assert_eq!(value(lines.last().unwrap(), "tube:on"), Some(1.0));
}

#[tokio::test]
async fn a_rebuild_that_cannot_hold_the_node_turns_the_stage_off_with_the_reason() {
    let (mut control, chain, _) = both_on().await;
    control.live = false;
    chain.fails_tube_load(true);
    control.set_on(false).await.unwrap();
    control.set_on(true).await.unwrap();
    let view = control.view().tube;
    assert!(!view.on && !view.loaded, "{view:?}");
    assert!(view.note.unwrap().contains("without it"));
}

#[tokio::test]
async fn a_plugin_that_cannot_load_leaves_the_chain_without_the_node_and_the_eq_playing() {
    let (mut control, chain, _) = eq_on().await;
    chain.fails_tube_load(true);
    let failure = control.tube(TubeOp::On).await.unwrap_err();
    assert!(failure.what.contains("could not be loaded"), "{failure:?}");
    let view = control.view();
    assert!(view.on, "the EQ plays");
    assert!(!view.tube.on && !view.tube.loaded);
    assert!(view.tube.note.unwrap().contains("without it"));
    assert_eq!(removes(&chain), 0);

    // With the EQ off the chain that was applied for the tube alone is taken away again.
    let (mut control, chain, _) = setup(Keep::Memory);
    chain.fails_tube_load(true);
    assert!(control.tube(TubeOp::On).await.is_err());
    assert_eq!(removes(&chain), 1);
    assert!(!control.view().on && !control.view().tube.on);
}

#[tokio::test]
async fn a_rate_above_the_stages_highest_refuses_the_tube() {
    let (mut control, chain, params) = eq_on().await;
    params.set_rate(Some(768_000));
    looks(&mut control, 1).await;
    let applied = applies(&chain).len();
    let failure = control.tube(TubeOp::On).await.unwrap_err();
    assert!(failure.what.contains("384 kHz"), "{failure:?}");
    assert!(tube_lines(&params).is_empty());
    assert_eq!(applies(&chain).len(), applied, "nothing was rebuilt");
    assert!(!control.view().tube.on);
}

#[tokio::test]
async fn thirty_sets_within_one_tick_are_one_line_with_the_latest_values() {
    let (mut control, _, params) = both_on().await;
    looks(&mut control, 1).await;
    let before = tube_lines(&params).len();
    for i in 0..30 {
        let mut settings = control.view().tube.settings;
        settings.knobs_mut().amount_db = -10.0 + i as f32;
        control.tube(TubeOp::Set(settings)).await.unwrap();
    }
    assert_eq!(
        tube_lines(&params).len(),
        before,
        "nothing goes before the tick"
    );
    control.tick().await;
    let lines = tube_lines(&params);
    assert_eq!(lines.len(), before + 1, "one line for thirty sets");
    assert_eq!(
        lines.last().unwrap(),
        &vec![("tube:amount".to_string(), 19.0)],
        "only the port that moved, at the newest value"
    );
    control.tick().await;
    assert_eq!(tube_lines(&params).len(), before + 1, "and nothing after");
}

#[tokio::test]
async fn changes_while_off_are_kept_and_sent_with_the_next_switch_on() {
    let (mut control, _, params) = both_on().await;
    control.tube(TubeOp::Off).await.unwrap();
    control
        .tube(TubeOp::Voicing(Voicing::Hybrid))
        .await
        .unwrap();
    control.tick().await;
    let off_lines = tube_lines(&params).len();
    assert_eq!(
        off_lines, 2,
        "the first on and the off: nothing sent while off"
    );
    control.tube(TubeOp::On).await.unwrap();
    let line = tube_lines(&params).pop().unwrap();
    assert_eq!(value(&line, "tube:voicing"), Some(1.0));
    assert_eq!(value(&line, "tube:on"), Some(1.0));
}

#[tokio::test]
async fn a_voicing_keeps_its_own_knobs_and_reset_roll_and_presets_change_the_right_ones() {
    let (mut control, _, _) = setup(Keep::Memory);
    let mut settings = TubeSettings::default();
    settings.knobs_mut().amount_db = 7.0;
    control.tube(TubeOp::Set(settings)).await.unwrap();
    control.tube(TubeOp::Voicing(Voicing::Set)).await.unwrap();
    let view = control.view().tube;
    assert_eq!(
        view.settings.knobs().amount_db,
        TubeSettings::default().knobs().amount_db
    );
    control.tube(TubeOp::Voicing(Voicing::Otl)).await.unwrap();
    assert_eq!(control.view().tube.settings.knobs().amount_db, 7.0);

    let number = control.view().tube.settings.knobs().number;
    control.tube(TubeOp::Roll).await.unwrap();
    assert_ne!(control.view().tube.settings.knobs().number, number);
    control.tube(TubeOp::Reset).await.unwrap();
    assert_eq!(
        control.view().tube.settings.knobs(),
        TubeSettings::default().knobs()
    );

    control
        .tube(TubeOp::Preset(crate::eq::TubePreset::Load32Dynamic))
        .await
        .unwrap();
    assert_eq!(
        control.view().tube.settings.load,
        svolder_tube::presets::load_preset(svolder_tube::presets::Preset::Load32Dynamic).unwrap()
    );
}

#[tokio::test]
async fn values_outside_the_ranges_are_refused_in_words_and_change_nothing() {
    let (mut control, _, params) = both_on().await;
    for (name, change) in [
        (
            "zload",
            (|s: &mut TubeSettings| s.load.rating_ohm = 0.0) as fn(&mut TubeSettings),
        ),
        ("res_hz", |s| s.load.res_hz = f32::NAN),
        ("number", |s| {
            s.knobs_mut().number = 1_000_000_000_000u64 as u32
        }),
        ("zout", |s| s.knobs_mut().zout = 500.0),
        ("noise", |s| s.imperfections.noise = f32::INFINITY),
    ] {
        let mut settings = control.view().tube.settings;
        change(&mut settings);
        let failure = control.tube(TubeOp::Set(settings)).await.unwrap_err();
        assert!(failure.what.contains(name), "{name}: {failure:?}");
    }
    let sent = tube_lines(&params).len();
    control.tick().await;
    assert_eq!(tube_lines(&params).len(), sent, "nothing reached the node");
    assert_eq!(control.view().tube.settings, TubeSettings::default());
}

#[tokio::test]
async fn the_settings_are_written_once_the_changes_are_quiet_and_survive_a_restart() {
    let dir = Dir::new();
    let chain = FakeChain::new();
    let params = FakeParams::new();
    chain.restarts_node_of(&params);
    let mut control = EqControl::new(
        Arc::new(chain.clone()),
        Box::new(params.clone()),
        Keep::File(dir.state()),
    );
    control.set_on(true).await.unwrap();
    control.tube(TubeOp::On).await.unwrap();
    control.tube(TubeOp::Set(tuned())).await.unwrap();
    let on_disk = || HostEqState::load(&dir.state()).unwrap().unwrap();
    assert_ne!(on_disk().tube, Some(tuned()), "not written at once");
    looks(&mut control, 1).await;
    let file = on_disk();
    assert_eq!(file.tube, Some(tuned()));
    assert!(file.tube_on && file.tube_loaded);

    // A new owner: off, with everything else as it was.
    let again = EqControl::new(
        Arc::new(chain.clone()),
        Box::new(params.clone()),
        Keep::File(dir.state()),
    );
    let view = again.view().tube;
    assert!(!view.on && view.loaded);
    assert_eq!(view.settings, tuned());
}

#[tokio::test]
async fn a_hand_edited_state_falls_back_to_stock_values_for_the_voicing_with_a_warning() {
    let dir = Dir::new();
    saved(&dir.state(), vec![pk(1000.0, 2.0, 1.0)], vec![1], true);
    let text = std::fs::read_to_string(dir.state()).unwrap()
        + "\n[tube]\nvoicing = 1\n[tube.hybrid]\nzout = 30.0\namount = 6.0\n[tube.otl]\namount = 9.0\nzout = 40.0\n[tube.load]\nzload = 0.0\n";
    std::fs::write(dir.state(), text).unwrap();
    let (control, _, _) = setup(Keep::File(dir.state()));
    let view = control.view().tube;
    assert_eq!(view.settings.voicing, Voicing::Hybrid);
    let stock = TubeSettings::default();
    assert_eq!(
        view.settings.per_voicing[Voicing::Hybrid.index() as usize],
        stock.per_voicing[Voicing::Hybrid.index() as usize],
        "zout 30 is not a Hybrid's: its stock values"
    );
    assert_eq!(
        view.settings.per_voicing[0].amount_db, 9.0,
        "OTL's good values stay"
    );
    assert_eq!(view.settings.load, stock.load, "a load of 0 ohm is not one");
    let note = view.note.unwrap();
    assert!(note.contains("hybrid") && note.contains("zout"), "{note}");
    assert!(note.contains("load"), "{note}");
}

#[tokio::test]
async fn an_unknown_tube_key_in_the_state_file_is_listed_and_its_value_not_used() {
    let dir = Dir::new();
    saved(&dir.state(), vec![pk(1000.0, 2.0, 1.0)], vec![1], true);
    let text = std::fs::read_to_string(dir.state()).unwrap()
        + "\n[tube]\n[tube.otl]\namount_db = 9.0\n[tube.load]\nrating_ohm = 8.0\n";
    std::fs::write(dir.state(), text).unwrap();
    let (mut control, _, _) = setup(Keep::File(dir.state()));
    assert_eq!(
        control.take_tube_unknown_keys(),
        ["load.rating_ohm", "otl.amount_db"]
    );
    assert!(
        control.take_tube_unknown_keys().is_empty(),
        "said once per read"
    );
    assert_eq!(control.view().tube.settings, TubeSettings::default());
    let (clean, _, _) = setup(Keep::Memory);
    let mut clean = clean;
    assert!(clean.take_tube_unknown_keys().is_empty());
}

#[tokio::test]
async fn a_reload_after_the_file_changed_lists_its_unknown_tube_keys_again() {
    let dir = Dir::new();
    saved(&dir.state(), vec![pk(1000.0, 2.0, 1.0)], vec![1], true);
    let (mut control, _, _) = setup(Keep::File(dir.state()));
    assert!(control.take_tube_unknown_keys().is_empty());
    let text = std::fs::read_to_string(dir.state()).unwrap() + "\n[tube.set]\nbias_offset = 0.5\n";
    std::fs::write(dir.state(), text).unwrap();
    assert!(control.reload_if_changed());
    assert_eq!(control.take_tube_unknown_keys(), ["set.bias_offset"]);
    assert!(
        control.take_tube_unknown_keys().is_empty(),
        "said once per read"
    );
}

#[tokio::test]
async fn the_tube_playing_counts_as_a_stage_and_turning_it_on_ends_a_held_bypass() {
    let (mut control, _, _) = eq_on().await;
    control.bypass(true).await.unwrap();
    assert!(control.view().bypass.unwrap().on);
    control.tube(TubeOp::On).await.unwrap();
    assert!(control.view().tube.on);
    assert!(
        !control.view().bypass.unwrap().on,
        "a stage turned on ends the bypass"
    );
}

#[tokio::test]
async fn the_bypass_holds_the_tube_off_and_brings_it_back() {
    let (mut control, _, params) = both_on().await;
    control.bypass(true).await.unwrap();
    assert!(!control.view().tube.on, "held off");
    assert!(control.view().bypass.unwrap().on);
    assert_eq!(
        value(tube_lines(&params).last().unwrap(), "tube:on"),
        Some(0.0),
        "the node is told off while the bypass holds"
    );
    control.bypass(false).await.unwrap();
    assert!(
        control.view().tube.on && control.view().on,
        "both come back"
    );
    assert_eq!(
        value(tube_lines(&params).last().unwrap(), "tube:on"),
        Some(1.0)
    );
    assert!(!control.view().bypass.unwrap().on);

    // The tube alone is something to bypass; its flat chain goes and comes back with it.
    let (mut control, chain, params) = setup(Keep::Memory);
    chain.restarts_node_of(&params);
    params.set_output(Some(sink("a")));
    control.tube(TubeOp::On).await.unwrap();
    control.bypass(true).await.unwrap();
    assert!(!control.view().tube.on);
    assert_eq!(removes(&chain), 1, "a chain for the tube alone is removed");
    control.bypass(false).await.unwrap();
    assert!(control.view().tube.on, "{:?}", control.view().tube);
}

#[tokio::test]
async fn the_bypass_view_names_a_held_tube_and_only_while_it_is_held() {
    let (mut control, _, _) = both_on().await;
    assert!(
        !control.view().bypass.unwrap().held.tube,
        "nothing held yet"
    );
    control.bypass(true).await.unwrap();
    let held = control.view().bypass.unwrap().held;
    assert!(held.tube && held.eq, "{held:?}");
    control.bypass(false).await.unwrap();
    assert!(!control.view().bypass.unwrap().held.tube);

    // Without the tube playing, the bypass holds none.
    let (mut control, _chain, _params) = setup(Keep::Memory);
    control.edit(gain(0, 6.0, true)).await.unwrap();
    control.bypass(true).await.unwrap();
    assert!(!control.view().bypass.unwrap().held.tube);
}

fn reserve() -> f64 {
    f64::from(svolder_tube::presets::RESERVE_DB)
}

/// The `offset` of the newest line that carried it.
fn offset_sent(params: &FakeParams) -> Option<f64> {
    tube_lines(params)
        .iter()
        .rev()
        .find_map(|line| value(line, "tube:offset"))
}

/// The EQ on with a curve that needs a preamp, the stage off and no node yet.
async fn curve_then_node() -> (EqControl, FakeChain, FakeParams) {
    let (mut control, chain, params) = eq_on().await;
    control
        .load(
            "Curve".into(),
            None,
            correction(vec![pk(1000.0, 4.0, 1.0)], 0.0),
        )
        .await
        .unwrap();
    looks(&mut control, 1).await;
    (control, chain, params)
}

#[tokio::test]
async fn the_reserve_comes_off_the_preamp_with_the_node_and_a_switch_on_changes_no_preamp() {
    let (mut control, _, _) = curve_then_node().await;
    let before = control.view().preamp_db;
    let today =
        crate::eq::manage::played_preamp(&correction(vec![pk(1000.0, 4.0, 1.0)], 0.0), 48_000);
    assert_eq!(
        before.to_bits(),
        today.to_bits(),
        "no node: today's preamp to the bit"
    );
    assert_eq!(control.view().tube.reserve_db, 0.0, "no reserve held yet");

    control.tube(TubeOp::On).await.unwrap();
    looks(&mut control, 1).await;
    let on = control.view().preamp_db;
    assert!(
        (on - (before - reserve())).abs() < 1e-9,
        "the node's reserve is paid: {before} -> {on}"
    );
    assert_eq!(control.view().tube.reserve_db, reserve() as f32);

    control.tube(TubeOp::Off).await.unwrap();
    looks(&mut control, 1).await;
    assert_eq!(
        control.view().preamp_db.to_bits(),
        on.to_bits(),
        "off with the node still in the chain: the same preamp"
    );
    control.tube(TubeOp::On).await.unwrap();
    looks(&mut control, 1).await;
    assert_eq!(
        control.view().preamp_db.to_bits(),
        on.to_bits(),
        "on again: the same"
    );
}

#[tokio::test]
async fn a_held_bypass_keeps_the_node_and_its_reserve_while_a_stream_plays() {
    let (mut control, chain, params) = curve_then_node().await;
    control.tube(TubeOp::On).await.unwrap();
    looks(&mut control, 1).await;
    params.set_playing(true);
    let before = control.view().preamp_db;
    let built = applies(&chain).len();
    control.bypass(true).await.unwrap();
    looks(&mut control, 1).await;
    let held = control.view().tube;
    assert!(!held.on && held.loaded, "the node stays: {held:?}");
    assert_eq!(held.reserve_db, reserve() as f32);
    let levels = control.levels(None);
    assert!(levels.passthrough, "{levels:?}");
    assert!(
        (levels.total_db + reserve()).abs() < 1e-9,
        "the pass-through plays the reserve: {levels:?}"
    );
    assert_eq!(applies(&chain).len(), built, "no apply at the start");
    control.bypass(false).await.unwrap();
    looks(&mut control, 1).await;
    let back = control.view().tube;
    assert!(back.on && back.loaded, "{back:?}");
    assert_eq!(back.reserve_db, reserve() as f32);
    assert_eq!(applies(&chain).len(), built, "no apply at the end");
    assert_eq!(
        control.view().preamp_db.to_bits(),
        before.to_bits(),
        "the chain comes back with the preamp it had"
    );
}

#[tokio::test]
async fn a_bypass_that_removed_the_chain_rebuilds_once_on_its_return() {
    let (mut control, chain, _) = curve_then_node().await;
    control.tube(TubeOp::On).await.unwrap();
    looks(&mut control, 1).await;
    control.bypass(true).await.unwrap();
    looks(&mut control, 1).await;
    assert_eq!(removes(&chain), 1, "nothing plays: the chain goes");
    let built = applies(&chain).len();
    control.bypass(false).await.unwrap();
    looks(&mut control, 1).await;
    assert_eq!(
        applies(&chain).len(),
        built + 1,
        "one rebuild, with the node"
    );
    let back = control.view().tube;
    assert!(back.on && back.loaded, "{back:?}");
}

#[tokio::test]
async fn the_levels_show_the_reserve_as_the_tubes_and_not_as_spaces() {
    let (mut control, _, _) = curve_then_node().await;
    control
        .crossfeed(crate::eq::CrossfeedEdit {
            on: Some(true),
            model: Some("mid-side".into()),
            done: true,
            ..Default::default()
        })
        .await
        .unwrap();
    looks(&mut control, 1).await;
    let plain = control.levels(None);
    assert_eq!(plain.tube_db, 0.0, "{plain:?}");
    control.tube(TubeOp::On).await.unwrap();
    looks(&mut control, 1).await;
    let both = control.levels(None);
    assert!((both.tube_db + reserve()).abs() < 1e-9, "{both:?}");
    assert!(plain.space_db < 0.0, "crossfeed costs: {plain:?}");
    assert!(
        (both.space_db - plain.space_db).abs() < 1e-9,
        "space shows the crossfeed only: {plain:?} -> {both:?}"
    );
    assert!(
        (both.total_db - plain.total_db + reserve()).abs() < 1e-9,
        "the total holds both: {plain:?} -> {both:?}"
    );
    assert!(
        (both.eq_db - plain.eq_db).abs() < 1e-9,
        "the EQ's share is its own: {plain:?} -> {both:?}"
    );
}

#[tokio::test]
async fn off_with_a_stream_playing_keeps_a_pass_through_and_the_preamp() {
    let (mut control, chain, params) = eq_on().await;
    control.set_on(false).await.ok();
    control.tube(TubeOp::On).await.unwrap();
    looks(&mut control, 1).await;
    params.set_playing(true);
    let built = applies(&chain).len();
    let removed = removes(&chain);
    let on = control.view().preamp_db;
    control.tube(TubeOp::Off).await.unwrap();
    looks(&mut control, 1).await;
    assert_eq!(
        removes(&chain),
        removed,
        "the chain stays while music plays"
    );
    let view = control.view();
    assert!(view.tube.loaded && !view.tube.on, "{:?}", view.tube);
    assert_eq!(view.preamp_db.to_bits(), on.to_bits());
    control.tube(TubeOp::On).await.unwrap();
    looks(&mut control, 1).await;
    assert_eq!(applies(&chain).len(), built, "no rebuild on the way back");
    assert_eq!(control.view().preamp_db.to_bits(), on.to_bits());
    assert!(control.view().tube.on);
}

#[tokio::test]
async fn the_reserve_holds_through_a_rebuild_svolder_makes() {
    use super::vs::put_set;
    use crate::eq::SpeakersEdit;
    let dir = Dir::new();
    let store = Arc::new(svolder_speakers::Store::new(&dir.0.join("speakers")));
    put_set(&store, "set-a", "Dummy head, A");
    put_set(&store, "set-b", "Dummy head, B");
    let chain = FakeChain::new();
    let params = FakeParams::new();
    chain.restarts_node_of(&params);
    params.set_output(Some(sink("a")));
    params.with_speakers_ports(false);
    let mut control = EqControl::new(
        Arc::new(chain.clone()),
        Box::new(params.clone()),
        Keep::Memory,
    )
    .with_speakers(store);
    let edit = |on, set: Option<&str>| SpeakersEdit {
        on,
        set: set.map(str::to_string),
        done: true,
    };
    control.set_on(true).await.unwrap();
    control.speakers(edit(None, Some("set-a"))).await.unwrap();
    control.speakers(edit(Some(true), None)).await.unwrap();
    control.tube(TubeOp::On).await.unwrap();
    looks(&mut control, 1).await;
    let before = control.view().preamp_db;
    assert_eq!(control.view().tube.reserve_db, reserve() as f32);
    let built = applies(&chain).len();
    control.speakers(edit(None, Some("set-b"))).await.unwrap();
    assert_eq!(applies(&chain).len(), built + 1, "one rebuild");
    looks(&mut control, 1).await;
    assert!(control.view().tube.on && control.view().tube.loaded);
    assert_eq!(control.view().tube.reserve_db, reserve() as f32);
    assert_eq!(
        control.view().preamp_db.to_bits(),
        before.to_bits(),
        "the rebuilt chain pays the same reserve"
    );
}

#[tokio::test]
async fn the_offset_follows_a_preamp_change_within_one_tick() {
    let (mut control, _, params) = eq_on().await;
    let flat = |db| correction(vec![pk(1000.0, 0.0, 1.0)], db);
    control.load("Flat".into(), None, flat(0.0)).await.unwrap();
    control.tube(TubeOp::On).await.unwrap();
    looks(&mut control, 1).await;
    let first = offset_sent(&params).expect("the first line carries the offset");
    assert!(
        (first - reserve()).abs() < 0.11,
        "preamp -reserve: offset {first}"
    );

    control.load("Flat".into(), None, flat(-6.0)).await.unwrap();
    control.tick().await;
    let moved = offset_sent(&params).unwrap();
    assert!(
        (moved - first - 6.0).abs() < 0.11,
        "a -6 dB preamp moves the offset by +6 dB at the next tick: {first} -> {moved}"
    );
    let lines = tube_lines(&params).len();
    control.tick().await;
    assert_eq!(
        tube_lines(&params).len(),
        lines,
        "nothing is sent while it holds"
    );
}

/// A flat EQ with the stage on and its first offset sent.
async fn flat_with_node() -> (EqControl, FakeParams, f64) {
    let (mut control, _, params) = eq_on().await;
    control
        .load(
            "Flat".into(),
            None,
            correction(vec![pk(1000.0, 0.0, 1.0)], 0.0),
        )
        .await
        .unwrap();
    control.tube(TubeOp::On).await.unwrap();
    looks(&mut control, 1).await;
    let full = offset_sent(&params).unwrap();
    (control, params, full)
}

async fn follow(control: &mut EqControl, on: bool) {
    let mut settings = control.view().tube.settings;
    settings.drive_follows_volume = on;
    control.tube(TubeOp::Set(settings)).await.unwrap();
    control.tick().await;
}

fn level_of(sink: f64, node: f64) -> crate::route::SinkLevel {
    crate::route::SinkLevel {
        linear: sink.powi(3) * node.powi(3),
        muted: false,
        node: node.powi(3),
    }
}

#[tokio::test]
async fn on_the_smart_route_a_sink_move_reaches_the_offset_only_with_the_drive_following() {
    let (mut control, params, full) = flat_with_node().await;
    // The volume keys move the device sink, which is applied after the chain: 0.9 of the scale
    // is -2.7 dB the stage never sees (the drive holds at the chain's own level, so the shift stays
    // inside the reserve).
    control.level_hint().volume(0.9, false);
    control.tick().await;
    assert!(
        (offset_sent(&params).unwrap() - full).abs() < 0.11,
        "the drive stays where it was"
    );
    follow(&mut control, true).await;
    let moved = offset_sent(&params).unwrap();
    assert!((moved - full + 2.74).abs() < 0.11, "{full} -> {moved}");
    control.level_hint().volume(0.95, false);
    control.tick().await;
    let lower = offset_sent(&params).unwrap();
    assert!((lower - moved - 1.4).abs() < 0.15, "{moved} -> {lower}");
    follow(&mut control, false).await;
    assert!((offset_sent(&params).unwrap() - full).abs() < 0.11);
}

#[tokio::test]
async fn on_the_default_route_a_node_move_reaches_the_offset_unless_the_drive_follows() {
    let (mut control, params, full) = flat_with_node().await;
    // The sink sits at 0.9 of the scale all along; the chain node (the default sink) moves.
    params.set_level(Some(level_of(0.9, 1.0)));
    looks(&mut control, 1).await;
    let steady = offset_sent(&params).unwrap();
    assert!(
        (steady - full).abs() < 0.11,
        "the sink's share: {full} -> {steady}"
    );
    params.set_level(Some(level_of(0.9, 0.5)));
    looks(&mut control, 1).await;
    let moved = offset_sent(&params).unwrap();
    assert!(
        (moved - steady - 18.1).abs() < 0.11,
        "the node's -18.06 dB comes back: {steady} -> {moved}"
    );
    follow(&mut control, true).await;
    looks(&mut control, 1).await;
    let following = offset_sent(&params).unwrap();
    assert!(
        (following - full + 2.74).abs() < 0.11,
        "only the sink's share is followed: {full} -> {following}"
    );
    params.set_level(Some(level_of(0.9, 0.25)));
    looks(&mut control, 1).await;
    assert!(
        (offset_sent(&params).unwrap() - following).abs() < 0.11,
        "a node move leaves it"
    );
}

#[tokio::test]
async fn a_drive_that_follows_the_volume_down_stops_at_zero_db() {
    let (mut control, _, params) = eq_on().await;
    control
        .load(
            "Flat".into(),
            None,
            correction(vec![pk(1000.0, 0.0, 1.0)], -6.0),
        )
        .await
        .unwrap();
    control.tube(TubeOp::On).await.unwrap();
    looks(&mut control, 1).await;
    follow(&mut control, true).await;
    // The device sink at -30 dB (a tenth of the scale, cubed) under a preamp of -12 dB: the
    // offset would be -18 dB, and is sent as 0.
    control.level_hint().volume(0.1, false);
    control.tick().await;
    control.tick().await;
    let sent = offset_sent(&params).unwrap();
    assert_eq!(sent, 0.0, "the drive never sits under the chain-side level");
}

#[tokio::test]
async fn an_unknown_tube_key_in_the_settings_file_with_no_state_file_is_listed() {
    let dir = Dir::new();
    let settings = crate::eq::HostEqSettings::path(&dir.state());
    std::fs::write(&settings, "[tube.otl]\namount_db = 9.0\n").unwrap();
    let (mut control, _, _) = setup(Keep::File(dir.state()));
    assert_eq!(control.tube_unknown_keys_file(), Some(settings.as_path()));
    assert_eq!(control.take_tube_unknown_keys(), ["otl.amount_db"]);
}
