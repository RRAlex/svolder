// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The tube stage in a scene's computer part: captured, put back to the bit, loaded by a recall
//! that turns it on, and left alone by a part that says nothing of it.

use super::*;
use crate::eq::ComputerPart;
use crate::eq::live::OutputSink;
use crate::eq::tube::{TubeOp, TubeSettings};
use svolder_tube::params::Voicing;

fn sink(name: &str) -> OutputSink {
    OutputSink {
        name: name.to_string(),
        description: None,
        rate_hz: Some(48_000),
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

/// A controller with the EQ on, the output `a` seen.
async fn eq_on() -> (EqControl, FakeChain, FakeParams) {
    let (mut control, chain, params) = setup(Keep::Memory);
    chain.restarts_node_of(&params);
    params.set_output(Some(sink("a")));
    control.set_on(true).await.unwrap();
    (control, chain, params)
}

/// Settings that are not the stock ones, in every part: voicing, a knob of each voicing, the
/// load, an imperfection and the drive.
#[allow(clippy::field_reassign_with_default)]
fn tuned() -> TubeSettings {
    let mut settings = TubeSettings::default();
    settings.voicing = Voicing::Set;
    settings.per_voicing[Voicing::Set.index() as usize].amount_db = 12.5;
    settings.per_voicing[Voicing::Otl.index() as usize].warmth = 0.375;
    settings.load.rating_ohm = 32.0;
    settings.imperfections.noise = 0.25;
    settings.drive_follows_volume = true;
    settings
}

/// A part with the EQ on and nothing else, as the controller captures it.
async fn plain_part() -> ComputerPart {
    let (control, _, _) = eq_on().await;
    control.computer_part()
}

#[tokio::test]
async fn a_part_holds_the_stage_and_every_setting() {
    let (mut control, _, _) = eq_on().await;
    control.tube(TubeOp::Set(tuned())).await.unwrap();
    control.tube(TubeOp::On).await.unwrap();
    let part = control.computer_part();
    assert!(part.tube_on);
    assert_eq!(part.tube, Some(tuned()));
    assert!(part.matches(&control.view()));
    control.tube(TubeOp::Off).await.unwrap();
    assert!(!part.matches(&control.view()), "the stage is off now");
}

#[tokio::test]
async fn a_recall_puts_the_stage_back_to_the_bit_with_the_chain_kept() {
    let (mut control, _, _) = eq_on().await;
    control.tube(TubeOp::Set(tuned())).await.unwrap();
    control.tube(TubeOp::On).await.unwrap();
    let saved = control.computer_part();

    control.tube(TubeOp::Off).await.unwrap();
    control
        .tube(TubeOp::Set(TubeSettings::default()))
        .await
        .unwrap();
    assert_ne!(control.computer_part(), saved);

    control.recall(saved.clone()).await.unwrap();
    assert_eq!(control.computer_part(), saved);
    assert!(control.view().tube.on);
    assert_eq!(control.view().tube.settings, tuned());
    assert!(saved.matches(&control.view()));
}

#[tokio::test]
async fn a_recall_puts_the_stage_off_and_its_settings_back() {
    let (mut control, _, params) = eq_on().await;
    control.tube(TubeOp::Set(tuned())).await.unwrap();
    let saved = control.computer_part();
    assert!(!saved.tube_on);

    control.tube(TubeOp::On).await.unwrap();
    control
        .tube(TubeOp::Set(TubeSettings::default()))
        .await
        .unwrap();
    control.recall(saved.clone()).await.unwrap();
    assert_eq!(control.computer_part(), saved);
    assert!(!control.view().tube.on);
    assert_eq!(
        value(params.sent().last().unwrap(), "tube:on"),
        Some(0.0),
        "the node was told to stop"
    );
}

#[tokio::test]
async fn everything_changed_and_recalled_comes_back_with_the_node_added_again() {
    let (mut control, chain, params) = eq_on().await;
    control.tube(TubeOp::Set(tuned())).await.unwrap();
    control.tube(TubeOp::On).await.unwrap();
    let saved = control.computer_part();

    // Everything off: the chain goes, and takes the node with it.
    control.tube(TubeOp::Off).await.unwrap();
    control
        .tube(TubeOp::Set(TubeSettings::default()))
        .await
        .unwrap();
    control.set_on(false).await.unwrap();
    assert_eq!(removes(&chain), 1);
    let applied = applies(&chain).len();

    control.recall(saved.clone()).await.unwrap();
    let all = applies(&chain);
    assert_eq!(
        all.len(),
        applied + 1,
        "one apply builds the chain with the node"
    );
    assert!(all.last().unwrap().tube.is_some());
    assert_eq!(control.computer_part(), saved);
    assert!(control.view().tube.on && control.view().tube.loaded);
    assert_eq!(value(params.sent().last().unwrap(), "tube:on"), Some(1.0));
    assert!(saved.matches(&control.view()));
}

#[tokio::test]
async fn a_recall_that_turns_it_on_adds_the_node_when_it_is_not_loaded_yet() {
    let (mut control, chain, params) = eq_on().await;
    assert!(applies(&chain).iter().all(|request| request.tube.is_none()));
    let mut part = plain_part().await;
    part.tube_on = true;
    part.tube = Some(tuned());

    control.recall(part.clone()).await.unwrap();
    let all = applies(&chain);
    assert_eq!(all.len(), 2, "one rebuild adds the node");
    assert!(all[1].tube.is_some());
    let view = control.view();
    assert!(view.tube.on && view.tube.loaded);
    assert_eq!(view.tube.settings, tuned());
    assert!(
        params
            .sent()
            .iter()
            .any(|line| value(line, "tube:on") == Some(1.0) && line.len() == 23),
        "every port went in the switch-on line"
    );
    assert!(part.matches(&view));
}

#[tokio::test]
async fn a_recall_with_only_the_stage_runs_a_flat_chain_for_it() {
    let (mut control, chain, params) = setup(Keep::Memory);
    chain.restarts_node_of(&params);
    params.set_output(Some(sink("a")));
    let mut part = control.computer_part();
    part.eq_on = false;
    part.tube_on = true;
    part.tube = Some(tuned());
    control.recall(part.clone()).await.unwrap();
    let view = control.view();
    assert!(!view.on && view.tube.on && view.tube.loaded);
    assert_eq!(applies(&chain).len(), 1, "the one chain holds the node");
    assert!(applies(&chain)[0].tube.is_some());
}

#[tokio::test]
async fn a_failed_load_leaves_the_rest_of_the_recall_in_place_and_says_so() {
    let (mut control, chain, _) = eq_on().await;
    chain.fails_tube_load(true);
    let mut part = plain_part().await;
    part.tube_on = true;
    part.tube = Some(tuned());
    let before = applies(&chain).len();
    let said = control.recall(part).await.unwrap();
    assert_eq!(
        applies(&chain).len(),
        before + 1,
        "the load is tried once, as a switch-on tries it"
    );
    assert_eq!(removes(&chain), 0);
    assert!(
        said.notes
            .iter()
            .any(|note| note.contains("tube stage left off")),
        "{:?}",
        said.notes
    );
    let view = control.view();
    assert!(view.on, "the EQ plays");
    assert!(!view.tube.on && !view.tube.loaded);
    assert_eq!(view.tube.settings, tuned(), "the settings were put back");

    // With the EQ off the chain that was applied for the stage alone goes again.
    let (mut control, chain, _) = setup(Keep::Memory);
    chain.fails_tube_load(true);
    let mut part = control.computer_part();
    part.eq_on = false;
    part.tube_on = true;
    part.tube = Some(tuned());
    control.recall(part).await.unwrap();
    assert_eq!(applies(&chain).len(), 1, "one apply, not two");
    assert_eq!(removes(&chain), 1);
    assert!(!control.view().on && !control.view().tube.on);
}

#[tokio::test]
async fn a_recall_that_turns_everything_off_leaves_no_stale_tube_note() {
    let (mut control, chain, params) = setup(Keep::Memory);
    chain.restarts_node_of(&params);
    params.set_output(Some(sink("a")));
    let mut on = control.computer_part();
    on.eq_on = false;
    on.tube_on = true;
    on.tube = Some(tuned());
    control.recall(on).await.unwrap();
    assert!(control.view().tube.on);
    let mut part = control.computer_part();
    part.eq_on = false;
    part.tube_on = false;
    part.tube = Some(tuned());
    control.recall(part).await.unwrap();
    let view = control.view();
    assert!(!view.on && !view.tube.on);
    assert_eq!(view.tube.note, None, "as a manual off leaves it");
}

#[tokio::test]
async fn a_part_with_no_tube_settings_leaves_the_stage_as_it_is() {
    let (mut control, chain, _) = eq_on().await;
    control.tube(TubeOp::Set(tuned())).await.unwrap();
    control.tube(TubeOp::On).await.unwrap();
    let mut old = control.computer_part();
    old.tube_on = false;
    old.tube = None;
    old.eq_on = false;
    let applied = applies(&chain).len();

    // The EQ goes off, the stage stays on, so the chain stays (flat) for it.
    control.recall(old.clone()).await.unwrap();
    let view = control.view();
    assert!(!view.on && view.tube.on, "the stage was not touched");
    assert_eq!(view.tube.settings, tuned());
    assert_eq!(removes(&chain), 0);
    assert!(applies(&chain).len() >= applied);
    assert!(old.matches(&view), "a part with no tube says nothing of it");

    // Off stays off, too.
    control.tube(TubeOp::Off).await.unwrap();
    control.recall(old.clone()).await.unwrap();
    assert!(!control.view().tube.on);
    assert_eq!(control.view().tube.settings, tuned());
}

#[tokio::test]
async fn settings_outside_their_ranges_refuse_the_part_and_change_nothing() {
    let (mut control, chain, _) = eq_on().await;
    let before = control.computer_part();
    let calls = chain.calls().len();
    let mut part = plain_part().await;
    let mut bad = tuned();
    bad.per_voicing[Voicing::Set.index() as usize].zout = 9_999.0;
    part.tube_on = true;
    part.tube = Some(bad);
    let failure = control.recall(part).await.unwrap_err();
    assert!(failure.what.contains("tube settings"), "{}", failure.what);
    assert_eq!(control.computer_part(), before);
    assert_eq!(chain.calls().len(), calls);
}

#[tokio::test]
async fn the_part_matches_by_the_playing_voicings_numbers_only_while_it_plays() {
    let (mut control, _, _) = eq_on().await;
    control.tube(TubeOp::Set(tuned())).await.unwrap();
    control.tube(TubeOp::On).await.unwrap();
    let part = control.computer_part();
    // Another voicing's knobs are not heard.
    let mut other = tuned();
    other.per_voicing[Voicing::Otl.index() as usize].warmth = 0.5;
    control.tube(TubeOp::Set(other)).await.unwrap();
    assert!(part.matches(&control.view()));
    // The playing voicing's are.
    let mut louder = tuned();
    louder.per_voicing[Voicing::Set.index() as usize].amount_db = 13.0;
    control.tube(TubeOp::Set(louder)).await.unwrap();
    assert!(!part.matches(&control.view()));
}
