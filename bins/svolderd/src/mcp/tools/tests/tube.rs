// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The computer's tube stage through `get_host` and `set_host_tube`.

use crate::mcp::tools::host::{tube_args, tube_index_words, tube_number_args};
use svolder_host::eq::tube::{TubeSettings, TubeView, TubeVoicing, low_level_rise_db};
use svolder_ipc::TubeChange;

use super::*;

fn tube_op(change: TubeChange) -> Request {
    Request::HostEq {
        op: HostEqOp::Tube { change },
    }
}

fn knobs(pairs: &[(&str, f64)]) -> TubeChange {
    TubeChange::Knobs {
        values: pairs.iter().map(|(k, v)| (k.to_string(), *v)).collect(),
    }
}

#[tokio::test]
async fn get_host_reads_the_tube_stage_and_the_tube_headroom() {
    let fleet = computer_fleet(20);
    let mut view = computer_view();
    {
        let eq = view.eq.as_mut().unwrap();
        eq.tube.on = true;
        eq.tube.loaded = true;
        eq.tube.settings.voicing = TubeVoicing::PushPull;
        eq.tube.settings.knobs_mut().amount_db = 6.0;
        eq.tube.settings.knobs_mut().number = 4242;
        eq.tube.reserve_db = 4.5;
        eq.tube.latency = 36;
        eq.tube.note = Some("tube stage turned off: the chain could not load it".into());
        let mut levels = svolder_host::eq::ChainLevels::of(true, -7.8, -7.0, -19.3, false);
        levels.tube_db = -4.5;
        eq.levels = Some(levels);
    }
    let expected_bloom = view.eq.as_ref().unwrap().tube.bloom_db;
    *fleet.host.lock().unwrap() = view;
    let reply = structured(&run(&fleet, None, call("get_host", json!({})), false).await);
    let tube = &reply["tube"];
    assert_eq!(tube["on"], true);
    assert_eq!(tube["loaded"], true);
    assert_eq!(tube["voicing"], "push-pull");
    assert_eq!(tube["number"], 4242);
    assert_eq!(tube["amount"], 6.0);
    assert_eq!(tube["voicing_label"], "Push-pull");
    assert_eq!(tube["reserve_db"], 4.5);
    assert_eq!(tube["latency_samples"], 36);
    assert_eq!(
        tube["bloom_db"],
        json!(svolder_host::eq::live::port_value(expected_bloom))
    );
    assert_eq!(
        tube["note"],
        "tube stage turned off: the chain could not load it"
    );
    assert_eq!(tube["zload"], 300.0);
    assert_eq!(tube["noise"], 0.0);
    assert_eq!(tube["drive_follows_volume"], false);
    assert_eq!(reply["levels"]["tube_db"], -4.5);

    // The EQ unavailable takes the tube with it.
    let mut off = computer_view();
    off.eq.as_mut().unwrap().unavailable = Some("computer controls unavailable".into());
    *fleet.host.lock().unwrap() = off;
    let reply = structured(&run(&fleet, None, call("get_host", json!({})), false).await);
    assert_eq!(reply["tube"], Value::Null);
}

#[tokio::test]
async fn set_host_tube_sends_one_per_field_change_each_and_answers_with_the_view() {
    let fleet = computer_fleet(20);
    let reply = run(
        &fleet,
        None,
        call(
            "set_host_tube",
            json!({
                "on": true, "voicing": "hybrid", "amount": 1, "zout": 0.5, "noise": 10,
                "tube": "12AU7", "number": 77, "drive_follows_volume": true
            }),
        ),
        false,
    )
    .await;
    assert!(went(&reply), "{}", error_words(&reply));
    assert_eq!(
        host_sent(&fleet),
        [
            tube_op(TubeChange::Voicing {
                word: "hybrid".into()
            }),
            tube_op(knobs(&[("amount", 1.0), ("noise", 10.0), ("zout", 0.5)])),
            tube_op(TubeChange::TubeType {
                word: "12AU7".into()
            }),
            tube_op(TubeChange::Number { n: 77 }),
            tube_op(TubeChange::DriveFollowsVolume { on: true }),
            tube_op(TubeChange::On),
        ]
    );
    let answer = structured(&reply);
    let tube = &answer["tube"];
    assert_eq!(tube["on"], true);
    assert_eq!(tube["voicing"], "hybrid");
    assert_eq!(tube["amount"], 1.0);
    assert_eq!(tube["zout"], 0.5);
    assert_eq!(tube["number"], 77);
    assert_eq!(tube["tube"], "12AU7");
    assert_eq!(tube["drive_follows_volume"], true);
    assert_eq!(tube["noise"], 10.0);
    assert!(answer.get("levels").is_some());

    let fleet = computer_fleet(20);
    for (args, want) in [
        (
            json!({"preset": "planar"}),
            tube_op(TubeChange::Preset {
                word: "planar".into(),
            }),
        ),
        (json!({"roll": true}), tube_op(TubeChange::Roll)),
        (json!({"reset": true}), tube_op(TubeChange::Reset)),
        (json!({"on": false}), tube_op(TubeChange::Off)),
    ] {
        let reply = run(&fleet, None, call("set_host_tube", args.clone()), false).await;
        assert!(went(&reply), "{args}: {}", error_words(&reply));
        assert_eq!(host_sent(&fleet).last(), Some(&want), "{args}");
    }
}

#[tokio::test]
async fn set_host_tube_refuses_a_range_a_word_and_an_empty_call_before_sending() {
    let fleet = computer_fleet(20);
    for (bad, said) in [
        (json!({"amount": 31}), "-20 to 30"),
        (json!({"even": 101}), "0 to 100"),
        (json!({"zload": 3}), "4 to 1000"),
        (json!({"number": 70000}), "0 to 65535"),
        (json!({"number": 1.5}), "whole number"),
        (json!({"zout": 500}), "25 to 120"),
        (json!({"voicing": "set", "zout": 500}), "16 to 38"),
        (json!({"voicing": "warm"}), "otl, hybrid, set, push-pull"),
        (json!({"preset": "tweed"}), "modern-otl"),
        (json!({"tube": "EL34"}), "6N1P, 6922, 12AU7"),
        (json!({"roll": true, "number": 3}), "not both"),
        (json!({}), "give at least one of"),
        (json!({"on": null}), "give at least one of"),
        (json!({"on": "yes"}), "true or false"),
        (json!({"amount": "lots"}), "must be a number"),
        (json!({"t_sag_att": 5}), "takes no argument"),
        (json!({"offset": 5}), "takes no argument"),
        (json!({"confirm": true}), "give at least one of"),
        // A voicing preset leads to its own voicing, and the knobs are judged against it.
        (json!({"preset": "classic-otl", "zout": 0.5}), "25 to 120"),
        (
            json!({"preset": "modern-otl", "tube": "6SN7"}),
            "no tube type",
        ),
        (json!({"voicing": "set", "preset": "classic-otl"}), "set"),
    ] {
        let reply = run(&fleet, None, call("set_host_tube", bad.clone()), false).await;
        assert!(is_error(&reply), "{bad}");
        let words = error_words(&reply);
        assert!(words.contains(said), "{bad}: {words}");
    }
    assert!(host_sent(&fleet).is_empty());
}

/// A call whose parts disagree with the voicing it ends on is refused before anything is sent,
/// whichever voicing the stage plays now.
#[tokio::test]
async fn a_preset_that_moves_the_voicing_is_judged_with_its_own_knobs_before_any_send() {
    for now in [TubeVoicing::Otl, TubeVoicing::Hybrid, TubeVoicing::Set] {
        let fleet = computer_fleet(20);
        fleet
            .host
            .lock()
            .unwrap()
            .eq
            .as_mut()
            .unwrap()
            .tube
            .settings
            .voicing = now;
        for bad in [
            json!({"preset": "classic-otl", "zout": 0.5}),
            json!({"preset": "modern-otl", "zout": 0.5}),
            json!({"preset": "modern-otl", "tube": "6SN7"}),
        ] {
            let reply = run(&fleet, None, call("set_host_tube", bad.clone()), false).await;
            assert!(is_error(&reply), "{now:?} {bad}");
        }
        // The load preset keeps the voicing: the knob is judged against it.
        let reply = run(
            &fleet,
            None,
            call("set_host_tube", json!({"preset": "planar", "zout": 500})),
            false,
        )
        .await;
        assert!(is_error(&reply), "{now:?}");
        assert!(host_sent(&fleet).is_empty(), "{now:?}");
    }
    // A knob the voicing the preset leads to takes goes through: 100 ohm is inside OTL's range.
    let fleet = computer_fleet(20);
    let reply = run(
        &fleet,
        None,
        call(
            "set_host_tube",
            json!({"preset": "classic-otl", "zout": 100}),
        ),
        false,
    )
    .await;
    assert!(went(&reply), "{}", error_words(&reply));
    assert_eq!(host_sent(&fleet).len(), 2);

    // A voicing together with a voicing preset that leads to another is refused with both names.
    let fleet = computer_fleet(20);
    let reply = run(
        &fleet,
        None,
        call(
            "set_host_tube",
            json!({"voicing": "hybrid", "preset": "classic-otl"}),
        ),
        false,
    )
    .await;
    assert!(is_error(&reply));
    let words = error_words(&reply);
    assert!(
        words.contains("hybrid") && words.contains("classic-otl") && words.contains("otl"),
        "{words}"
    );
    assert!(host_sent(&fleet).is_empty());
    // The same voicing as the preset's is no disagreement.
    let reply = run(
        &fleet,
        None,
        call(
            "set_host_tube",
            json!({"voicing": "otl", "preset": "classic-otl"}),
        ),
        false,
    )
    .await;
    assert!(went(&reply), "{}", error_words(&reply));
}

/// The parts go out voicing, reset, preset, knobs and so on, with `on` last; a reset resets the
/// voicing the call ends on.
#[tokio::test]
async fn the_changes_go_out_in_order_and_reset_resets_the_voicing_the_call_ends_on() {
    let fleet = computer_fleet(20);
    let reply = run(
        &fleet,
        None,
        call(
            "set_host_tube",
            json!({
                "on": true, "reset": true, "preset": "planar", "voicing": "set", "amount": 1,
                "tube": 1, "number": 5, "drive_follows_volume": false
            }),
        ),
        false,
    )
    .await;
    assert!(went(&reply), "{}", error_words(&reply));
    assert_eq!(
        host_sent(&fleet),
        [
            tube_op(TubeChange::Voicing { word: "set".into() }),
            tube_op(TubeChange::Reset),
            tube_op(TubeChange::Preset {
                word: "planar".into()
            }),
            tube_op(knobs(&[("amount", 1.0)])),
            tube_op(TubeChange::TubeType { word: "1".into() }),
            tube_op(TubeChange::Number { n: 5 }),
            tube_op(TubeChange::DriveFollowsVolume { on: false }),
            tube_op(TubeChange::On),
        ]
    );
}

#[tokio::test]
async fn a_voicing_with_reset_resets_that_voicings_knobs() {
    let fleet = computer_fleet(20);
    {
        let mut view = fleet.host.lock().unwrap();
        let tube = &mut view.eq.as_mut().unwrap().tube;
        tube.settings.voicing = TubeVoicing::Hybrid;
        for knobs in &mut tube.settings.per_voicing {
            knobs.warmth = 77.0;
        }
    }
    let reply = run(
        &fleet,
        None,
        call("set_host_tube", json!({"voicing": "set", "reset": true})),
        false,
    )
    .await;
    assert!(went(&reply), "{}", error_words(&reply));
    let tube = &structured(&reply)["tube"];
    assert_eq!(tube["voicing"], "set");
    // SET's stock warmth, not the 77 it was left at (and not Hybrid's).
    assert_eq!(tube["warmth"], 40.0);
}

#[tokio::test]
async fn reset_beside_a_voicing_preset_is_refused_before_any_send_and_beside_a_load_preset_it_goes()
{
    let fleet = computer_fleet(20);
    for preset in ["modern-otl", "classic-otl"] {
        let reply = run(
            &fleet,
            None,
            call("set_host_tube", json!({"reset": true, "preset": preset})),
            false,
        )
        .await;
        assert!(is_error(&reply), "{preset}");
        assert!(
            error_words(&reply).contains("a preset already sets the knobs"),
            "{}",
            error_words(&reply)
        );
        assert!(host_sent(&fleet).is_empty(), "{preset}");
    }
    let reply = run(
        &fleet,
        None,
        call("set_host_tube", json!({"reset": true, "preset": "planar"})),
        false,
    )
    .await;
    assert!(went(&reply), "{}", error_words(&reply));
    assert_eq!(
        host_sent(&fleet),
        [
            tube_op(TubeChange::Reset),
            tube_op(TubeChange::Preset {
                word: "planar".into()
            }),
        ]
    );
}

/// A refusal after earlier parts went out says what was applied, what was refused and where the
/// stage stands.
#[tokio::test]
async fn a_refusal_after_the_first_send_names_what_applied_and_what_was_refused() {
    let fleet = computer_fleet(20);
    *fleet.tube_on_refusal.lock().unwrap() =
        Some("the tube plugin could not be loaded. The computer EQ plays without it".into());
    let reply = run(
        &fleet,
        None,
        call(
            "set_host_tube",
            json!({"on": true, "voicing": "hybrid", "amount": 1, "zout": 0.5}),
        ),
        false,
    )
    .await;
    assert!(is_error(&reply));
    let words = error_words(&reply);
    for part in [
        "applied: voicing hybrid, knobs amount, zout",
        "refused: on: the tube plugin could not be loaded",
        "off with the hybrid voicing at an Amount of +1 dB",
    ] {
        assert!(words.contains(part), "{part}: {words}");
    }
    // The applied parts stayed.
    let tube = &structured(&run(&fleet, None, call("get_host", json!({})), false).await)["tube"];
    assert_eq!(tube["voicing"], "hybrid");
    assert_eq!(tube["on"], false);

    // A refusal of the very first send changes nothing, and says only the host's words.
    let fleet = computer_fleet(20);
    *fleet.tube_on_refusal.lock().unwrap() = Some("could not load".into());
    let reply = run(
        &fleet,
        None,
        call("set_host_tube", json!({"on": true})),
        false,
    )
    .await;
    assert!(is_error(&reply));
    assert!(!error_words(&reply).contains("applied"));
}

/// The stage playing `voicing`, on or off, with the knobs the case names.
pub(super) fn playing(fleet: &Scripted, on: bool, set: impl Fn(&mut TubeSettings)) {
    let mut view = fleet.host.lock().unwrap();
    let tube = &mut view.eq.as_mut().unwrap().tube;
    tube.on = on;
    set(&mut tube.settings);
}

/// SET at the worst corner of the sweep (even 0, warmth `warmth`, sag `sag`, a 4 ohm load at a
/// peak of 3) at an Amount of `amount`: 4.1 dB of rise at +0 and 6.55 dB at +3 with both at 100.
pub(super) fn set_corner(settings: &mut TubeSettings, amount: f32, warmth: f32, sag: f32) {
    settings.voicing = TubeVoicing::Set;
    let knobs = settings.knobs_mut();
    knobs.tube = 0;
    knobs.even = 0.0;
    knobs.warmth = warmth;
    knobs.sag = sag;
    knobs.amount_db = amount;
    settings.load.rating_ohm = 4.0;
    settings.load.peak = 3.0;
}

/// SET at the worst corner with a load raise's start: a 300 ohm load at a peak of 1.
fn set_light_load(settings: &mut TubeSettings) {
    set_corner(settings, 3.0, 100.0, 100.0);
    settings.load.rating_ohm = 300.0;
    settings.load.peak = 1.0;
}

/// The low-level rise of the stage as `stage` leaves it, after `change` went in.
fn rise_after(stage: fn(&mut TubeSettings), change: &Value) -> (f32, f32) {
    let mut start = TubeSettings::default();
    stage(&mut start);
    let mut end = start;
    for (name, value) in change.as_object().unwrap() {
        let Some(v) = value.as_f64().map(|v| v as f32) else {
            continue;
        };
        match name.as_str() {
            "amount" => end.knobs_mut().amount_db = v,
            "zload" => end.load.rating_ohm = v,
            "peak" => end.load.peak = v,
            _ => {}
        }
    }
    (
        low_level_rise_db(&start, 0).unwrap(),
        low_level_rise_db(&end, 0).unwrap(),
    )
}

#[tokio::test]
async fn a_change_that_makes_quiet_passages_over_six_db_louder_asks() {
    // (what it is, the stage on or off, the stage as it is, the change): off to on into a setting
    // over 6 dB, a load raise from 5.0 to 6.55 dB (a knob other than Amount crossing 6 dB), a
    // step up from above 6 dB.
    type Case = (&'static str, bool, fn(&mut TubeSettings), Value);
    let cases: [Case; 3] = [
        (
            "off to on",
            false,
            |s| set_corner(s, 3.0, 100.0, 100.0),
            json!({"on": true}),
        ),
        (
            "a load raise",
            true,
            set_light_load,
            json!({"zload": 4, "peak": 3}),
        ),
        (
            "a step up above 6 dB",
            true,
            |s| set_corner(s, 3.0, 100.0, 100.0),
            json!({"amount": 5}),
        ),
    ];
    // The premise of every case, so a later tuning of the stage that moves the figures fails
    // here, with this message, and not as an ask that flips.
    for (name, on, stage, change) in &cases {
        let (was, now) = rise_after(*stage, change);
        let change = change.as_object().unwrap();
        let (was, now) = if change.contains_key("on") {
            (0.0, was)
        } else {
            (if *on { was } else { 0.0 }, now)
        };
        assert!(
            now >= 6.3 && now - was >= 0.8,
            "the stage's tuning moved: {name} must go from {was:.2} to {now:.2} dB, which is at \
             least 6.3 dB and at least 0.8 dB more; pick another case"
        );
        if name.contains("load") {
            assert!(
                was <= 5.7,
                "the stage's tuning moved: {name} starts at {was:.2} dB"
            );
        }
    }
    for (name, on, stage, change) in cases {
        let fleet = computer_fleet(20);
        playing(&fleet, on, stage);
        // A client that cannot ask is told to repeat with confirm, and nothing is sent.
        let reply = run(&fleet, None, call("set_host_tube", change.clone()), false).await;
        assert!(is_error(&reply), "{name}");
        let words = error_words(&reply);
        assert!(
            words.contains("quiet passages") && words.contains("repeat this call with"),
            "{name}: {words}"
        );
        assert!(host_sent(&fleet).is_empty(), "{name}");
        // A client that can ask is sent the question.
        let reply = run(&fleet, None, call("set_host_tube", change.clone()), true).await;
        assert!(asks(&reply), "{name}");
        assert!(host_sent(&fleet).is_empty(), "{name}");
        // The confirm path goes through.
        let mut confirmed = change.clone();
        confirmed["confirm"] = json!(true);
        let reply = run(&fleet, None, call("set_host_tube", confirmed), false).await;
        assert!(went(&reply), "{name}: {}", error_words(&reply));
        assert!(!host_sent(&fleet).is_empty(), "{name}");
    }
}

#[tokio::test]
async fn a_change_that_does_not_make_quiet_passages_over_six_db_louder_never_asks() {
    // (the stage on or off, the stage as it is, the change): a lowering from above 6 dB, turning
    // off, an Amount raise that stays within 6 dB, turning on within 6 dB, a knob that leaves the
    // rise where it is (above 6 dB), and a step of 0.1 dB above 6 dB (under the margin of 0.5 dB).
    type Case = (bool, fn(&mut TubeSettings), Value);
    let cases: [Case; 6] = [
        (
            true,
            |s| set_corner(s, 3.0, 100.0, 100.0),
            json!({"amount": 0}),
        ),
        (
            true,
            |s| set_corner(s, 3.0, 100.0, 100.0),
            json!({"on": false}),
        ),
        (
            true,
            |s| set_corner(s, 0.0, 100.0, 100.0),
            json!({"amount": 1}),
        ),
        (
            false,
            |s| set_corner(s, 0.0, 100.0, 100.0),
            json!({"on": true}),
        ),
        (
            true,
            |s| set_corner(s, 3.0, 100.0, 100.0),
            json!({"noise": 10}),
        ),
        (
            true,
            |s| set_corner(s, 3.0, 100.0, 100.0),
            json!({"amount": 3.1}),
        ),
    ];
    for (on, stage, change) in cases {
        let fleet = computer_fleet(20);
        playing(&fleet, on, stage);
        for can_ask in [false, true] {
            let reply = run(&fleet, None, call("set_host_tube", change.clone()), can_ask).await;
            assert!(
                went(&reply),
                "{change} ask {can_ask}: {}",
                error_words(&reply)
            );
        }
    }
}

#[tokio::test]
async fn a_yes_to_the_tube_question_goes_through_and_a_no_does_not() {
    let change = json!({"on": true});
    let fleet = computer_fleet(20);
    playing(&fleet, false, |s| set_corner(s, 3.0, 100.0, 100.0));
    let reply = run(&fleet, None, call("set_host_tube", change.clone()), true).await;
    let CallToolResponse::InputRequired(asked) = &reply else {
        panic!("not a question: {reply:?}");
    };
    for (action, content, goes) in [
        ("accept", json!({"confirm": true}), true),
        ("decline", json!({}), false),
    ] {
        let fleet = computer_fleet(20);
        playing(&fleet, false, |s| set_corner(s, 3.0, 100.0, 100.0));
        let mut retry = call("set_host_tube", change.clone());
        retry.request_state = asked.request_state.clone();
        retry.input_responses = Some(
            [(
                ASK.to_string(),
                json!({"action": action, "content": content}),
            )]
            .into_iter()
            .collect(),
        );
        let reply = run(&fleet, None, retry, true).await;
        assert_eq!(went(&reply), goes, "{action}: {}", error_words(&reply));
        assert_eq!(!host_sent(&fleet).is_empty(), goes, "{action}");
    }
}

#[test]
fn the_tube_arguments_are_the_port_tables_names() {
    use svolder_ipc::host::tube_knob_names;
    let mut named: Vec<&str> = tube_number_args();
    named.extend(["tube", "number"]);
    // The rest of the table is the raw constants, which this tool does not take.
    let mut table = tube_knob_names();
    let raw: Vec<&str> = table
        .iter()
        .copied()
        .filter(|n| n.starts_with("t_"))
        .collect();
    assert!(!raw.is_empty());
    table.retain(|n| !n.starts_with("t_"));
    named.sort_unstable();
    table.sort_unstable();
    assert_eq!(named, table);
    let args = tube_args();
    for name in tube_knob_names() {
        assert_eq!(args.contains(&name), !name.starts_with("t_"), "{name}");
    }
    assert!(
        tube_index_words().ends_with("to 2"),
        "{}",
        tube_index_words()
    );
}

#[tokio::test]
async fn set_host_tube_passes_the_daemons_refusal_on() {
    let fleet = computer_fleet(20);
    *fleet.host_error.lock().unwrap() = Some("the tube stage could not load".into());
    let reply = run(
        &fleet,
        None,
        call("set_host_tube", json!({"on": true})),
        false,
    )
    .await;
    assert!(is_error(&reply));
    assert!(error_words(&reply).contains("could not load"));
}

#[test]
fn the_tube_tool_schema_reads_the_port_table_and_the_words() {
    use svolder_host::eq::tube::{tube_ports, zout_range};
    let fleet: Arc<dyn Fleet> = Arc::new(Unavailable);
    let tool = Tools::new(fleet, true, None)
        .list()
        .into_iter()
        .find(|t| t.name == "set_host_tube")
        .expect("listed");
    let schema = Value::Object((*tool.input_schema).clone());
    assert_eq!(schema["additionalProperties"], false);
    assert_eq!(schema["required"], json!([]));
    let props = schema["properties"].as_object().unwrap();
    let mut keys: Vec<&str> = props.keys().map(String::as_str).collect();
    keys.sort_unstable();
    assert_eq!(
        keys,
        [
            "amount",
            "confirm",
            "drift",
            "drive_follows_volume",
            "even",
            "grid",
            "heat",
            "mismatch",
            "noise",
            "number",
            "on",
            "peak",
            "preset",
            "res_hz",
            "reset",
            "roll",
            "sag",
            "tube",
            "voicing",
            "warmth",
            "zload",
            "zout"
        ]
    );
    // No raw constant and no input offset is offered.
    assert!(keys.iter().all(|k| !k.starts_with("t_") && *k != "offset"));
    let spec = |name: &str| {
        (0..tube_ports::CONTROL_INS)
            .map(tube_ports::control)
            .find(|spec| spec.name == name)
            .unwrap()
    };
    for name in [
        "amount", "even", "warmth", "sag", "zload", "res_hz", "peak", "grid", "heat", "mismatch",
        "drift", "noise",
    ] {
        assert_eq!(props[name]["minimum"], json!(spec(name).min), "{name}");
        assert_eq!(props[name]["maximum"], json!(spec(name).max), "{name}");
    }
    assert_eq!(props["number"]["maximum"], json!(spec("number").max));
    assert_eq!(
        props["voicing"]["enum"],
        json!(svolder_ipc::host::TUBE_VOICING_WORDS)
    );
    assert_eq!(
        props["preset"]["enum"],
        json!(
            svolder_ipc::host::TUBE_PRESET_WORDS
                .iter()
                .map(|(word, _)| *word)
                .collect::<Vec<_>>()
        )
    );
    let zout = props["zout"]["description"].as_str().unwrap();
    for (at, word) in svolder_ipc::host::TUBE_VOICING_WORDS.iter().enumerate() {
        let (low, high) = zout_range(svolder_host::eq::tube::TubeVoicing::from_index(at as u32));
        assert!(zout.contains(&format!("{word} {low} to {high}")), "{zout}");
    }
    let description = tool.description.expect("a description");
    assert!(description.ends_with('.'), "{description}");
}

#[tokio::test]
async fn a_rise_that_cannot_be_measured_asks() {
    use crate::mcp::tools::rise::{Cause, Played, rise_question};
    let mut settings = TubeSettings::default();
    set_corner(&mut settings, 0.0, 0.0, 0.0);
    let before = TubeView {
        on: false,
        settings,
        ..TubeView::default()
    };
    let after = Played { settings, on: true };
    // A measurement that fails (a panic on its thread) and one that finds nothing both ask.
    let panics: fn(&TubeSettings) -> Option<f32> = |_| panic!("the measurement failed");
    let nothing: fn(&TubeSettings) -> Option<f32> = |_| None;
    for measure in [panics, nothing] {
        let ask = rise_question(&before, &after, Cause::Tube, measure).await;
        let ask = ask.expect("a change whose rise is unknown asks");
        assert!(
            ask.message.contains("could not be measured"),
            "{}",
            ask.message
        );
    }
    // A figure at or under the step does not ask, so the asks above are the failure's.
    let calm: fn(&TubeSettings) -> Option<f32> = |_| Some(1.0);
    assert!(
        rise_question(&before, &after, Cause::Tube, calm)
            .await
            .is_none()
    );
}

#[tokio::test]
async fn measurements_run_one_after_the_other() {
    use crate::mcp::tools::rise::measured;
    use std::sync::atomic::{AtomicUsize, Ordering};
    static RUNNING: AtomicUsize = AtomicUsize::new(0);
    static MOST: AtomicUsize = AtomicUsize::new(0);
    let work = || {
        let now = RUNNING.fetch_add(1, Ordering::SeqCst) + 1;
        MOST.fetch_max(now, Ordering::SeqCst);
        std::thread::sleep(std::time::Duration::from_millis(40));
        RUNNING.fetch_sub(1, Ordering::SeqCst);
    };
    let runs: Vec<_> = (0..4).map(|_| tokio::spawn(measured(work))).collect();
    for run in runs {
        assert!(run.await.unwrap().is_some());
    }
    assert_eq!(
        MOST.load(Ordering::SeqCst),
        1,
        "two measurements overlapped"
    );
}

/// The knobs' labels and units in the tool's description are the shared table's, and the value
/// `get_host` reads for each is the settings' own getter.
#[test]
fn the_knobs_words_and_values_come_from_the_shared_tables() {
    use crate::mcp::tools::host::views::tube_json;
    use svolder_ipc::host::{TUBE_KNOB_WORDS, tube_knob_words};
    let tool = super::schema::definition("set_host_tube", true);
    let schema = serde_json::Value::Object((*tool.input_schema).clone());
    let props = &schema["properties"];
    for words in &TUBE_KNOB_WORDS {
        let text = props[words.name]["description"].as_str().unwrap();
        assert!(text.starts_with(words.label), "{}: {text}", words.name);
        assert!(text.contains(words.what), "{}: {text}", words.name);
        assert!(text.contains(words.unit_phrase), "{}: {text}", words.name);
    }
    assert!(tube_knob_words("zout").is_some_and(|words| words.label == "Amp's output"));
    let mut settings = TubeSettings::default();
    settings.knobs_mut().amount_db = 3.5;
    settings.imperfections.noise = 40.0;
    let json = tube_json(&TubeView {
        settings,
        ..TubeView::default()
    });
    for words in &TUBE_KNOB_WORDS {
        assert_eq!(
            json[words.name],
            serde_json::json!(
                settings
                    .value(words.name)
                    .map(svolder_host::eq::live::port_value)
            ),
            "{}",
            words.name
        );
    }
}

/// A value such as 2.3 reads back as 2.3, not as the `f32`'s widened digits.
#[test]
fn the_values_read_back_as_the_shortest_text_of_the_f32() {
    use crate::mcp::tools::host::views::tube_json;
    let mut settings = TubeSettings::default();
    settings.knobs_mut().amount_db = 2.3;
    settings.imperfections.noise = 2.3;
    let json = tube_json(&TubeView {
        settings,
        bloom_db: 2.3,
        reserve_db: 4.5,
        ..TubeView::default()
    });
    assert_eq!(json["amount"], serde_json::json!(2.3));
    assert_eq!(json["noise"], serde_json::json!(2.3));
    assert_eq!(json["bloom_db"], serde_json::json!(2.3));
    assert_eq!(json["reserve_db"], serde_json::json!(4.5));
}

/// The bypass on with the tube held at `stage` (its view: off, with the bypass naming it).
pub(super) fn held_tube(fleet: &Scripted, stage: impl Fn(&mut TubeSettings)) {
    use svolder_host::eq::{BypassView, HeldStages};
    playing(fleet, false, stage);
    let mut view = fleet.host.lock().unwrap();
    view.eq.as_mut().unwrap().bypass = Some(BypassView {
        on: true,
        held: HeldStages {
            tube: true,
            ..HeldStages::default()
        },
    });
}

#[tokio::test]
async fn ending_a_bypass_that_holds_a_loud_tube_asks_and_a_stock_one_does_not() {
    let bypass_off = || call("set_host_bypass", json!({"on": false}));
    let corner = |s: &mut TubeSettings| set_corner(s, 3.0, 100.0, 100.0);
    let (_, rise) = rise_after(|s| set_corner(s, 3.0, 100.0, 100.0), &json!({}));
    assert!(
        rise > 6.3,
        "the stage's tuning moved: the held corner rises {rise:.2} dB"
    );

    let fleet = computer_fleet(20);
    held_tube(&fleet, corner);
    // A client that cannot ask is told to repeat with confirm; one that can is asked.
    let reply = run(&fleet, None, bypass_off(), false).await;
    assert!(is_error(&reply));
    let words = error_words(&reply);
    assert!(
        words.contains("ending the bypass") && words.contains("repeat this call with"),
        "{words}"
    );
    assert!(host_sent(&fleet).is_empty());
    let reply = run(&fleet, None, bypass_off(), true).await;
    assert!(asks(&reply));
    assert!(host_sent(&fleet).is_empty());
    // The confirm path goes through, and turning the bypass on never asks.
    let reply = run(
        &fleet,
        None,
        call("set_host_bypass", json!({"on": false, "confirm": true})),
        false,
    )
    .await;
    assert!(went(&reply), "{}", error_words(&reply));
    assert_eq!(host_sent(&fleet).len(), 1);
    let reply = run(
        &fleet,
        None,
        call("set_host_bypass", json!({"on": true})),
        false,
    )
    .await;
    assert!(went(&reply), "{}", error_words(&reply));

    // A held tube at stock settings, and a bypass that holds none, ask nothing.
    let stock = computer_fleet(20);
    held_tube(&stock, |_| {});
    let reply = run(&stock, None, bypass_off(), false).await;
    assert!(went(&reply), "{}", error_words(&reply));
    let none = computer_fleet(20);
    held_tube(&none, corner);
    none.host
        .lock()
        .unwrap()
        .eq
        .as_mut()
        .unwrap()
        .bypass
        .as_mut()
        .unwrap()
        .held
        .tube = false;
    let reply = run(&none, None, bypass_off(), false).await;
    assert!(went(&reply), "{}", error_words(&reply));
}

#[tokio::test]
async fn a_raise_of_a_held_tube_asks_as_it_would_for_a_playing_one() {
    let fleet = computer_fleet(20);
    held_tube(&fleet, |s| set_corner(s, 3.0, 100.0, 100.0));
    let raise = json!({"amount": 30});
    let reply = run(&fleet, None, call("set_host_tube", raise.clone()), false).await;
    assert!(is_error(&reply));
    assert!(
        error_words(&reply).contains("quiet passages"),
        "{}",
        error_words(&reply)
    );
    assert!(host_sent(&fleet).is_empty());
    // A lowering, and a raise that stays under the step, still go.
    let reply = run(
        &fleet,
        None,
        call("set_host_tube", json!({"amount": 0})),
        false,
    )
    .await;
    assert!(went(&reply), "{}", error_words(&reply));
    let stock = computer_fleet(20);
    held_tube(&stock, |_| {});
    let reply = run(
        &stock,
        None,
        call("set_host_tube", json!({"amount": 1})),
        false,
    )
    .await;
    assert!(went(&reply), "{}", error_words(&reply));
}

#[tokio::test]
async fn turning_on_a_held_loud_tube_asks_as_a_start_from_silence() {
    let fleet = computer_fleet(20);
    held_tube(&fleet, |s| set_corner(s, 3.0, 100.0, 100.0));
    // The settings do not change: only the call's own `on` makes the held stage play at once.
    let reply = run(
        &fleet,
        None,
        call("set_host_tube", json!({"on": true})),
        false,
    )
    .await;
    assert!(
        is_error(&reply),
        "the stage would play from silence at its loud settings"
    );
    let words = error_words(&reply);
    assert!(
        words.contains("quiet passages") && words.contains("repeat this call with"),
        "{words}"
    );
    assert!(host_sent(&fleet).is_empty());
    let reply = run(
        &fleet,
        None,
        call("set_host_tube", json!({"on": true})),
        true,
    )
    .await;
    assert!(asks(&reply));
    assert!(host_sent(&fleet).is_empty());
    // A held tube's own question says it plays once the bypass ends.
    let reply = run(
        &fleet,
        None,
        call("set_host_tube", json!({"amount": 30})),
        false,
    )
    .await;
    assert!(
        error_words(&reply).contains("once the bypass ends"),
        "{}",
        error_words(&reply)
    );
}

#[tokio::test]
async fn get_host_and_set_host_bypass_print_the_held_tube() {
    let fleet = computer_fleet(20);
    held_tube(&fleet, |_| {});
    let reply = structured(&run(&fleet, None, call("get_host", json!({})), false).await);
    assert_eq!(reply["bypass"]["held"]["tube"], true);
    let reply = structured(
        &run(
            &fleet,
            None,
            call("set_host_bypass", json!({"on": false})),
            false,
        )
        .await,
    );
    assert_eq!(
        reply["bypass"]["held"]["tube"], true,
        "the view as the fake keeps it"
    );
}
