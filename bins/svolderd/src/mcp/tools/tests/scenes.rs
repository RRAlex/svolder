// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The scene tools: `list_scenes`, `load_scene`, `save_scene`, `rename_scene` and `delete_scene`.

use svolder_ipc::config::Scene;
use svolder_ipc::{PartOutcome, PartRow, PartStatus, SceneOp, SceneRow, ScenesView, TubeChange};
use svolder_profiles::scene::DevicePart;

use super::presets::{bands, db_of};
use super::tube::{held_tube, playing, set_corner};
use super::*;
use svolder_host::eq::ComputerPart;
use svolder_host::eq::tube::{TubeSettings, TubeView};

const UNIT: &str = "0102030405060708";

/// A scene whose one device part sets `bands` on the scripted device.
fn loki_scene(name: &str, bands: &[(&str, i64)]) -> Scene {
    Scene {
        name: name.to_string(),
        computer: None,
        devices: vec![DevicePart {
            udid: UNIT.to_string(),
            name: "amp".to_string(),
            tone: None,
            raw_bands: Some(bands.iter().map(|(k, v)| (k.to_string(), *v)).collect()),
            controls: Vec::new(),
        }],
    }
}

/// A scene with a device part holding nothing that a guard judges.
fn plain_scene(name: &str) -> Scene {
    Scene {
        devices: vec![DevicePart {
            raw_bands: None,
            ..loki_scene(name, &[]).devices.remove(0)
        }],
        ..loki_scene(name, &[])
    }
}

fn done(who: &str) -> PartOutcome {
    PartOutcome {
        who: who.to_string(),
        status: PartStatus::Done,
        notes: Vec::new(),
    }
}

/// A fleet that answers every scene op as a recall that set every part.
fn with_scenes(fleet: &Arc<Scripted>, scenes: Vec<Scene>) {
    *fleet.scene_config.lock().unwrap() = scenes;
    *fleet.scene_reply.lock().unwrap() = Some(Box::new(|op| match op {
        SceneOp::Save { name, .. } | SceneOp::Recall { name, .. } | SceneOp::Delete { name } => {
            Response::Scene {
                name: name.clone(),
                outcome: vec![done("amp")],
            }
        }
        SceneOp::Rename { to, .. } => Response::Scene {
            name: to.clone(),
            outcome: Vec::new(),
        },
    }));
}

fn ops(fleet: &Scripted) -> Vec<SceneOp> {
    fleet.scene_ops.lock().unwrap().clone()
}

fn recall(name: &str, confirm: bool) -> CallToolRequestParams {
    call("load_scene", json!({"name": name, "confirm": confirm}))
}

#[tokio::test]
async fn list_scenes_gives_the_daemons_view() {
    let fleet = scripted("lokimax", &[]);
    fleet.scene_view.send_replace(ScenesView {
        scenes: vec![SceneRow {
            name: "Late night".into(),
            parts: vec![PartRow {
                who: "amp".into(),
                present: true,
            }],
        }],
        on: Some("Late night".into()),
        recalled: Some("Late night".into()),
        known: true,
    });
    let answer = run(&fleet, None, call("list_scenes", json!({})), false).await;
    assert!(went(&answer), "{answer:?}");
    assert_eq!(
        structured(&answer),
        json!({
            "scenes": [{"name": "Late night", "parts": [{"who": "amp", "present": true}]}],
            "on": "Late night",
            "recalled": "Late night",
            "known": true
        })
    );
    assert!(ops(&fleet).is_empty(), "a read sends no scene request");
}

#[tokio::test]
async fn a_plain_recall_asks_nothing_and_carries_each_part_s_outcome() {
    let fleet = scripted("lokimax", &bands([15; 6]));
    with_scenes(&fleet, vec![plain_scene("Desk")]);
    *fleet.scene_reply.lock().unwrap() = Some(Box::new(|_| Response::Scene {
        name: "Desk".into(),
        outcome: vec![
            done("computer"),
            PartOutcome {
                who: "Kara".into(),
                status: PartStatus::Left,
                notes: vec!["Kara is not connected: its part was left as it is".into()],
            },
        ],
    }));
    for can_ask in [false, true] {
        let answer = run(&fleet, None, recall("desk", false), can_ask).await;
        assert!(went(&answer), "{answer:?}");
        assert_eq!(
            structured(&answer),
            json!({
                "name": "Desk",
                "outcome": [
                    {"who": "computer", "status": "done"},
                    {"who": "Kara", "status": "left",
                     "notes": ["Kara is not connected: its part was left as it is"]}
                ]
            })
        );
    }
    assert_eq!(
        ops(&fleet),
        vec![
            SceneOp::Recall {
                name: "desk".into(),
                confirm: false
            };
            2
        ]
    );
}

#[tokio::test]
async fn a_recall_the_daemon_asks_about_asks_once_and_goes_on_a_yes() {
    let fleet = scripted("lokimax", &bands([15; 6]));
    with_scenes(&fleet, vec![plain_scene("Desk")]);
    *fleet.scene_reply.lock().unwrap() = Some(Box::new(|op| {
        match op {
        SceneOp::Recall { confirm: false, .. } => Response::Ask {
            message: "Desk leaves Warm on the Desk DAC and on the computer: it plays twice. Recall it anyway?"
                .into(),
            name: "Warm".into(),
            devices: vec!["amp".into()],
        },
        _ => Response::Scene {
            name: "Desk".into(),
            outcome: vec![done("amp")],
        },
    }
    }));
    // A client that cannot ask is told the daemon's words and to repeat with confirm.
    let answer = run(&fleet, None, recall("Desk", false), false).await;
    assert!(is_error(&answer), "{answer:?}");
    let words = error_words(&answer);
    assert!(words.contains("it plays twice"), "{words}");
    assert!(
        words.contains("repeat this call with \\\"confirm_both_sides\\\": true"),
        "{words}"
    );
    // A plain `confirm` is no answer to it.
    let answer = run(&fleet, None, recall("Desk", true), false).await;
    assert!(is_error(&answer), "{answer:?}");
    // The yes of a client that cannot ask resends the request confirmed.
    let both = call(
        "load_scene",
        json!({"name": "Desk", "confirm_both_sides": true}),
    );
    let answer = run(&fleet, None, both, false).await;
    assert!(went(&answer), "{answer:?}");
    assert_eq!(
        ops(&fleet),
        [false, false, false, true].map(|confirm| SceneOp::Recall {
            name: "Desk".into(),
            confirm
        })
    );
    // A client that can ask is sent the question, whatever the model confirms; a no changes
    // nothing, the yes of the question asked recalls the scene as saved.
    fleet.scene_ops.lock().unwrap().clear();
    let state = state_of(run(&fleet, None, recall("Desk", true), true).await);
    assert_eq!(state, "scene|Desk|both|");
    for no in [json!({"action": "decline"}), json!({"action": "cancel"})] {
        let answer = run(
            &fleet,
            None,
            answered(recall("Desk", false), &state, no),
            true,
        )
        .await;
        assert!(is_error(&answer) && error_words(&answer).contains("declined"));
    }
    assert!(ops(&fleet).iter().all(|op| *op
        == SceneOp::Recall {
            name: "Desk".into(),
            confirm: false
        }));
    let answer = run(
        &fleet,
        None,
        answered(recall("Desk", false), &state, yes()),
        true,
    )
    .await;
    assert!(went(&answer), "{answer:?}");
    assert_eq!(
        ops(&fleet).last(),
        Some(&SceneOp::Recall {
            name: "Desk".into(),
            confirm: true
        })
    );
}

/// While the form is open the device the scene plays the preset on leaves, so the daemon no longer
/// asks: the no still ends the call, with no scene request sent.
#[tokio::test]
async fn a_no_to_the_both_sides_question_recalls_nothing_once_the_daemon_stops_asking() {
    let fleet = scripted("lokimax", &bands([15; 6]));
    with_scenes(&fleet, vec![plain_scene("Desk")]);
    *fleet.scene_reply.lock().unwrap() = Some(Box::new(|_| Response::Ask {
        message: "Desk plays Warm twice. Recall it anyway?".into(),
        name: "Warm".into(),
        devices: vec!["amp".into()],
    }));
    let state = state_of(run(&fleet, None, recall("Desk", false), true).await);
    with_scenes(&fleet, vec![plain_scene("Desk")]);
    fleet.scene_ops.lock().unwrap().clear();
    for no in noes() {
        let retry = answered(recall("Desk", false), &state, no.clone());
        let answer = run(&fleet, None, retry, true).await;
        assert!(
            is_error(&answer) && error_words(&answer).contains("declined"),
            "{no}: {answer:?}"
        );
    }
    assert!(ops(&fleet).is_empty(), "{:?}", ops(&fleet));
}

#[tokio::test]
async fn a_band_raised_over_6_db_asks_before_any_request_goes() {
    // Band 1 reads 0.0 dB; the scene sets it to 10.4 dB.
    let fleet = scripted("lokimax", &bands([15; 6]));
    with_scenes(
        &fleet,
        vec![loki_scene("Movie", &[("band1", 28), ("band2", 15)])],
    );
    let answer = run(&fleet, None, recall("Movie", false), false).await;
    assert!(is_error(&answer), "{answer:?}");
    let words = error_words(&answer);
    assert!(
        words.contains(
            "raising 20 Hz on amp from 0.0 dB to 10.4 dB is more than 6 dB above its lowest \
             level in the last minute (0.0 dB)"
        ),
        "{words}"
    );
    assert!(
        !words.contains("120 Hz"),
        "only the band that asks is named: {words}"
    );
    assert!(words.contains("repeat this call with"), "{words}");
    assert!(ops(&fleet).is_empty());
    // A client that can ask is sent the question.
    let state = state_of(run(&fleet, None, recall("Movie", true), true).await);
    assert_eq!(state, "scene|Movie|bands|amp.band1=10.4@0.0");
    assert!(ops(&fleet).is_empty());
    // The yes of the question asked recalls, and the band's window starts over at that level.
    let tools = server(&fleet, None);
    let answer = tools
        .call(
            answered(recall("Movie", false), &state, yes()),
            Caller { can_ask: true },
        )
        .await
        .expect("an answer");
    assert!(went(&answer), "{answer:?}");
    assert_eq!(
        ops(&fleet),
        [SceneOp::Recall {
            name: "Movie".into(),
            confirm: false
        }]
    );
    assert_eq!(
        tools.floors.floor("amp", "band1"),
        Some(db_of(&fleet, "band1", 28))
    );
}

#[tokio::test]
async fn a_band_raised_6_db_or_less_goes_through_unasked() {
    let mut raw = [15; 6];
    raw[0] = 23;
    let fleet = scripted("lokimax", &bands(raw));
    with_scenes(&fleet, vec![loki_scene("Movie", &[("band1", 28)])]);
    let answer = run(&fleet, None, recall("Movie", false), true).await;
    assert!(went(&answer), "{answer:?}");
    assert_eq!(ops(&fleet).len(), 1);
}

#[tokio::test]
async fn a_band_question_and_the_daemons_question_are_each_asked_once_in_turn() {
    let fleet = scripted("lokimax", &bands([15; 6]));
    with_scenes(&fleet, vec![loki_scene("Movie", &[("band1", 28)])]);
    *fleet.scene_reply.lock().unwrap() = Some(Box::new(|op| match op {
        SceneOp::Recall { confirm: false, .. } => Response::Ask {
            message: "Movie plays Warm twice. Recall it anyway?".into(),
            name: "Warm".into(),
            devices: vec!["amp".into()],
        },
        _ => Response::Scene {
            name: "Movie".into(),
            outcome: vec![done("amp")],
        },
    }));
    let bands_state = state_of(run(&fleet, None, recall("Movie", false), true).await);
    assert_eq!(bands_state, "scene|Movie|bands|amp.band1=10.4@0.0");
    // The yes to the bands reaches the daemon, whose question is then put.
    let both_state = state_of(
        run(
            &fleet,
            None,
            answered(recall("Movie", false), &bands_state, yes()),
            true,
        )
        .await,
    );
    assert_eq!(both_state, "scene|Movie|both|amp.band1=10.4@0.0");
    assert_eq!(
        ops(&fleet),
        [SceneOp::Recall {
            name: "Movie".into(),
            confirm: false
        }]
    );
    // The yes to that one recalls, without asking about the bands again.
    let answer = run(
        &fleet,
        None,
        answered(recall("Movie", false), &both_state, yes()),
        true,
    )
    .await;
    assert!(went(&answer), "{answer:?}");
    assert_eq!(
        ops(&fleet).last(),
        Some(&SceneOp::Recall {
            name: "Movie".into(),
            confirm: true
        })
    );
}

#[tokio::test]
async fn a_refusal_carries_the_daemons_words() {
    let fleet = scripted("lokimax", &[]);
    with_scenes(&fleet, Vec::new());
    *fleet.scene_reply.lock().unwrap() = Some(Box::new(|_| {
        Response::error(CODE_LINK, "no scene named \"Nope\"".to_string())
    }));
    let answer = run(&fleet, None, recall("Nope", false), false).await;
    assert!(is_error(&answer), "{answer:?}");
    assert!(
        error_words(&answer).contains("no scene named \\\"Nope\\\""),
        "{}",
        error_words(&answer)
    );
}

#[tokio::test]
async fn saving_over_a_taken_name_is_refused_unless_replace_and_replace_asks_once() {
    let fleet = scripted("lokimax", &[]);
    with_scenes(&fleet, vec![plain_scene("Desk")]);
    let save = |replace: bool, confirm: bool| {
        call(
            "save_scene",
            json!({"name": "desk", "replace": replace, "confirm": confirm}),
        )
    };
    // Without replace the name is refused in the daemon's words, with no question.
    *fleet.scene_reply.lock().unwrap() = Some(Box::new(|_| {
        Response::error(
            CODE_LINK,
            "a scene named \"Desk\" already exists".to_string(),
        )
        .with_reason(svolder_ipc::Reason::Taken)
    }));
    for can_ask in [false, true] {
        let answer = run(
            &fleet,
            None,
            call("save_scene", json!({"name": "desk"})),
            can_ask,
        )
        .await;
        assert!(is_error(&answer), "{answer:?}");
        let words = error_words(&answer);
        assert!(words.contains("already exists"), "{words}");
        assert!(words.contains("replace"), "{words}");
    }
    assert_eq!(
        ops(&fleet),
        vec![
            SceneOp::Save {
                name: "desk".into(),
                force: false
            };
            2
        ]
    );
    fleet.scene_ops.lock().unwrap().clear();
    with_scenes(&fleet, vec![plain_scene("Desk")]);
    // Replace asks first, once, and sends nothing until it is answered.
    let answer = run(&fleet, None, save(true, false), false).await;
    assert!(is_error(&answer), "{answer:?}");
    let words = error_words(&answer);
    assert!(words.contains("replaces what Desk holds"), "{words}");
    assert!(
        words.contains("no volume, gain, mute or power is saved"),
        "{words}"
    );
    assert!(ops(&fleet).is_empty());
    let state = state_of(run(&fleet, None, save(true, true), true).await);
    assert_eq!(state, "scene_save|Desk");
    assert!(ops(&fleet).is_empty());
    let answer = run(
        &fleet,
        None,
        answered(save(true, false), &state, yes()),
        true,
    )
    .await;
    assert!(went(&answer), "{answer:?}");
    assert_eq!(structured(&answer)["name"], json!("desk"));
    assert_eq!(
        ops(&fleet),
        [SceneOp::Save {
            name: "desk".into(),
            force: true
        }]
    );
    // The yes of a client that cannot ask goes through too.
    let answer = run(&fleet, None, save(true, true), false).await;
    assert!(went(&answer), "{answer:?}");
}

#[tokio::test]
async fn saving_under_a_new_name_asks_nothing_even_with_replace() {
    let fleet = scripted("lokimax", &[]);
    with_scenes(&fleet, Vec::new());
    for replace in [false, true] {
        let answer = run(
            &fleet,
            None,
            call(
                "save_scene",
                json!({"name": "Late night", "replace": replace}),
            ),
            true,
        )
        .await;
        assert!(went(&answer), "{answer:?}");
    }
    assert_eq!(
        ops(&fleet),
        vec![
            SceneOp::Save {
                name: "Late night".into(),
                force: false
            };
            2
        ]
    );
}

#[tokio::test]
async fn a_save_lists_the_parts_it_left_out() {
    let fleet = scripted("lokimax", &[]);
    with_scenes(&fleet, Vec::new());
    *fleet.scene_reply.lock().unwrap() = Some(Box::new(|_| Response::Scene {
        name: "Desk".into(),
        outcome: vec![PartOutcome {
            who: "Kara".into(),
            status: PartStatus::Left,
            notes: vec!["Kara is not connected: it is not in the scene".into()],
        }],
    }));
    let answer = run(
        &fleet,
        None,
        call("save_scene", json!({"name": "Desk"})),
        false,
    )
    .await;
    assert_eq!(
        structured(&answer)["outcome"],
        json!([{"who": "Kara", "status": "left",
                "notes": ["Kara is not connected: it is not in the scene"]}])
    );
}

#[tokio::test]
async fn a_rename_asks_nothing() {
    let fleet = scripted("lokimax", &[]);
    with_scenes(&fleet, vec![plain_scene("Desk")]);
    for can_ask in [false, true] {
        let answer = run(
            &fleet,
            None,
            call("rename_scene", json!({"from": "Desk", "to": "Study"})),
            can_ask,
        )
        .await;
        assert!(went(&answer), "{answer:?}");
        assert_eq!(structured(&answer), json!({"name": "Study"}));
    }
    assert_eq!(
        ops(&fleet),
        vec![
            SceneOp::Rename {
                from: "Desk".into(),
                to: "Study".into()
            };
            2
        ]
    );
}

#[tokio::test]
async fn a_delete_asks_once() {
    let fleet = scripted("lokimax", &[]);
    with_scenes(&fleet, vec![plain_scene("Desk")]);
    let delete = |confirm: bool| call("delete_scene", json!({"name": "desk", "confirm": confirm}));
    let answer = run(&fleet, None, delete(false), false).await;
    assert!(is_error(&answer), "{answer:?}");
    assert!(
        error_words(&answer).contains("deleting the scene Desk"),
        "{}",
        error_words(&answer)
    );
    assert!(ops(&fleet).is_empty());
    let state = state_of(run(&fleet, None, delete(true), true).await);
    assert_eq!(state, "scene_delete|Desk");
    let no = run(
        &fleet,
        None,
        answered(delete(false), &state, json!({"action": "decline"})),
        true,
    )
    .await;
    assert!(is_error(&no) && error_words(&no).contains("declined"));
    assert!(ops(&fleet).is_empty());
    let answer = run(&fleet, None, answered(delete(false), &state, yes()), true).await;
    assert!(went(&answer), "{answer:?}");
    assert_eq!(
        ops(&fleet),
        [SceneOp::Delete {
            name: "desk".into()
        }]
    );
    let answer = run(&fleet, None, delete(true), false).await;
    assert!(went(&answer), "{answer:?}");
}

#[tokio::test]
async fn deleting_a_scene_that_is_not_there_is_the_daemons_refusal_with_no_question() {
    let fleet = scripted("lokimax", &[]);
    with_scenes(&fleet, Vec::new());
    *fleet.scene_reply.lock().unwrap() = Some(Box::new(|_| {
        Response::error(CODE_LINK, "no scene named \"Gone\"".to_string())
    }));
    let answer = run(
        &fleet,
        None,
        call("delete_scene", json!({"name": "Gone"})),
        true,
    )
    .await;
    assert!(is_error(&answer), "{answer:?}");
    assert!(error_words(&answer).contains("no scene named"));
    assert_eq!(ops(&fleet).len(), 1);
}

#[tokio::test]
async fn with_writes_off_only_list_scenes_is_offered() {
    let fleet = scripted("lokimax", &[]);
    let read = listed(&fleet, false);
    assert!(read.contains(&"list_scenes".to_string()), "{read:?}");
    for tool in ["load_scene", "save_scene", "rename_scene", "delete_scene"] {
        assert!(
            !read.contains(&tool.to_string()),
            "{tool} is listed: {read:?}"
        );
        assert!(listed(&fleet, true).contains(&tool.to_string()));
        let answer = Tools::new(Arc::clone(&fleet) as Arc<dyn Fleet>, false, None)
            .call(call(tool, json!({"name": "Desk"})), Caller::default())
            .await
            .expect("an answer");
        assert!(is_error(&answer), "{answer:?}");
        assert!(error_words(&answer).contains("[mcp] writes"), "{tool}");
    }
    assert!(ops(&fleet).is_empty());
}

/// A scene never writes a volume, gain, mute or power: the tools offer no way to ask for one,
/// and every call is one scene op and nothing else.
#[tokio::test]
async fn the_scene_tools_send_scene_ops_only() {
    let fleet = scripted("lokimax", &bands([15; 6]));
    with_scenes(&fleet, vec![plain_scene("Desk")]);
    run(&fleet, None, recall("Desk", false), false).await;
    run(
        &fleet,
        None,
        call("save_scene", json!({"name": "Late night"})),
        false,
    )
    .await;
    assert!(fleet.sets.lock().unwrap().is_empty());
    assert!(fleet.glides.lock().unwrap().is_empty());
    assert!(fleet.submitted.lock().unwrap().is_empty());
    let tools = server(&fleet, None).list();
    for name in [
        "load_scene",
        "save_scene",
        "rename_scene",
        "delete_scene",
        "list_scenes",
    ] {
        let tool = tools.iter().find(|t| t.name == name).expect("listed");
        let properties = tool.input_schema["properties"]
            .as_object()
            .expect("properties");
        assert!(
            properties
                .keys()
                .all(|k| !["volume", "gain", "mute", "power"].contains(&k.as_str())),
            "{name}: {properties:?}"
        );
        assert!(tool.description.as_deref().is_some_and(|d| !d.is_empty()));
    }
}

/// A client that cannot ask answers each question with its own flag: `confirm` for the band, and
/// `confirm_both_sides` for the daemon's question, which is put after the band was agreed to.
#[tokio::test]
async fn a_client_that_cannot_ask_answers_each_question_with_its_own_flag() {
    let fleet = scripted("lokimax", &bands([15; 6]));
    with_scenes(&fleet, vec![loki_scene("Movie", &[("band1", 28)])]);
    *fleet.scene_reply.lock().unwrap() = Some(Box::new(|op| match op {
        SceneOp::Recall { confirm: false, .. } => Response::Ask {
            message: "Movie plays Warm twice. Recall it anyway?".into(),
            name: "Warm".into(),
            devices: vec!["amp".into()],
        },
        _ => Response::Scene {
            name: "Movie".into(),
            outcome: vec![done("amp")],
        },
    }));
    let load = |confirm: bool, both: bool| {
        call(
            "load_scene",
            json!({"name": "Movie", "confirm": confirm, "confirm_both_sides": both}),
        )
    };
    // 1: the band question only; nothing reaches the daemon.
    let first = run(&fleet, None, load(false, false), false).await;
    assert!(is_error(&first) && error_words(&first).contains("10.4 dB"));
    assert!(ops(&fleet).is_empty());
    // 2: the band agreed to; the daemon's words come back and nothing is recalled.
    let second = run(&fleet, None, load(true, false), false).await;
    assert!(is_error(&second), "{second:?}");
    let words = error_words(&second);
    assert!(words.contains("Movie plays Warm twice"), "{words}");
    assert!(words.contains("confirm_both_sides"), "{words}");
    assert_eq!(
        ops(&fleet),
        [SceneOp::Recall {
            name: "Movie".into(),
            confirm: false
        }]
    );
    // The flag for the daemon's question does not answer the band's.
    let alone = run(&fleet, None, load(false, true), false).await;
    assert!(is_error(&alone) && error_words(&alone).contains("10.4 dB"));
    assert_eq!(ops(&fleet).len(), 1);
    // 3: both answered; the scene is recalled as saved.
    let third = run(&fleet, None, load(true, true), false).await;
    assert!(went(&third), "{third:?}");
    assert_eq!(
        ops(&fleet).last(),
        Some(&SceneOp::Recall {
            name: "Movie".into(),
            confirm: true
        })
    );
}

/// A state echoed with no answer under it answers nothing.
#[tokio::test]
async fn an_echoed_state_with_no_answer_does_not_skip_the_band_question() {
    let fleet = scripted("lokimax", &bands([15; 6]));
    with_scenes(&fleet, vec![loki_scene("Movie", &[("band1", 28)])]);
    let mut request = recall("Movie", false);
    request.request_state = Some("scene|Movie|both|amp.band1=10.4@0.0".to_string());
    let asked = run(&fleet, None, request, true).await;
    assert_eq!(state_of(asked), "scene|Movie|bands|amp.band1=10.4@0.0");
    assert!(ops(&fleet).is_empty());
}

/// While the daemon is going away the tool says so, not that it keeps no scenes.
#[tokio::test]
async fn list_scenes_while_the_daemon_is_stopping_says_so() {
    let fleet = scripted("lokimax", &[]);
    *fleet.stopping.lock().unwrap() = true;
    let answer = run(&fleet, None, call("list_scenes", json!({})), false).await;
    assert!(is_error(&answer), "{answer:?}");
    assert!(
        error_words(&answer).contains("the daemon is stopping"),
        "{}",
        error_words(&answer)
    );
}

/// A scene whose computer part leaves the tube as `tube_on` with `stage`'s settings.
fn tube_scene(name: &str, tube_on: bool, stage: fn(&mut TubeSettings)) -> Scene {
    let mut settings = TubeSettings::default();
    stage(&mut settings);
    Scene {
        computer: Some(ComputerPart {
            eq_on: false,
            name: "custom".into(),
            origin: None,
            preamp_db: 0.0,
            filters: Vec::new(),
            loudness: None,
            crossfeed_on: false,
            crossfeed: None,
            speakers_on: false,
            speakers: None,
            tube_on,
            tube: Some(settings),
        }),
        ..plain_scene(name)
    }
}

fn corner(settings: &mut TubeSettings) {
    set_corner(settings, 3.0, 100.0, 100.0);
}

#[tokio::test]
async fn a_scene_that_leaves_a_loud_tube_on_asks_as_set_host_tube_does() {
    let (_, rise) = {
        let mut s = TubeSettings::default();
        corner(&mut s);
        (
            (),
            svolder_host::eq::tube::low_level_rise_db(&s, 0).unwrap(),
        )
    };
    assert!(
        rise > 6.3,
        "the stage's tuning moved: the corner rises {rise:.2} dB"
    );
    let fleet = scripted("lokimax", &bands([15; 6]));
    with_scenes(&fleet, vec![tube_scene("Warm", true, corner)]);
    // Off now: the scene turns a stage on that rises over 6 dB.
    let reply = run(&fleet, None, recall("warm", false), false).await;
    assert!(is_error(&reply));
    let words = error_words(&reply);
    assert!(
        words.contains("recalling this scene")
            && words.contains("quiet passages")
            && words.contains("repeat this call with"),
        "{words}"
    );
    assert!(ops(&fleet).is_empty(), "nothing is recalled before the yes");
    let reply = run(&fleet, None, recall("warm", false), true).await;
    assert!(asks(&reply));
    assert!(ops(&fleet).is_empty());
    // The confirm path goes through.
    let reply = run(&fleet, None, recall("warm", true), false).await;
    assert!(went(&reply), "{}", error_words(&reply));
    assert_eq!(ops(&fleet).len(), 1);
    // A yes through the client's own question goes through, a no does not.
    let reply = run(&fleet, None, recall("warm", false), true).await;
    let CallToolResponse::InputRequired(asked) = &reply else {
        panic!("not a question: {reply:?}");
    };
    let state = asked.request_state.clone().unwrap();
    let sent = ops(&fleet).len();
    let no = run(
        &fleet,
        None,
        answered(
            recall("warm", false),
            &state,
            json!({"action": "decline", "content": {}}),
        ),
        true,
    )
    .await;
    assert!(!went(&no));
    assert_eq!(ops(&fleet).len(), sent);
    let yes = run(
        &fleet,
        None,
        answered(recall("warm", false), &state, yes()),
        true,
    )
    .await;
    assert!(went(&yes), "{}", error_words(&yes));
    assert_eq!(ops(&fleet).len(), sent + 1);
}

#[tokio::test]
async fn a_scene_does_not_ask_for_a_tube_it_leaves_calm_off_alone_or_already_as_loud() {
    // (the scene, what plays now): stock Hybrid on, off, no word of the tube, the same corner
    // already playing, and a step above 6 dB under the margin.
    type Case = (&'static str, Scene, Option<fn(&mut TubeSettings)>);
    let cases: [Case; 5] = [
        ("stock hybrid", tube_scene("S", true, |_| {}), None),
        ("tube off", tube_scene("S", false, corner), None),
        (
            "no word of the tube",
            {
                let mut scene = tube_scene("S", true, corner);
                scene.computer.as_mut().unwrap().tube = None;
                scene
            },
            None,
        ),
        (
            "already as loud",
            tube_scene("S", true, corner),
            Some(corner),
        ),
        (
            "under the margin",
            tube_scene("S", true, corner),
            Some(|s| set_corner(s, 2.9, 100.0, 100.0)),
        ),
    ];
    for (name, scene, playing_now) in cases {
        let fleet = scripted("lokimax", &bands([15; 6]));
        with_scenes(&fleet, vec![scene]);
        if let Some(stage) = playing_now {
            *fleet.host.lock().unwrap() = computer_view();
            playing(&fleet, true, stage);
        }
        for can_ask in [false, true] {
            let reply = run(&fleet, None, recall("s", false), can_ask).await;
            assert!(went(&reply), "{name}: {}", error_words(&reply));
        }
    }
}

#[tokio::test]
async fn a_scene_whose_tube_cannot_be_measured_asks() {
    use crate::mcp::tools::host::{Cause, Played, rise_question};
    let mut settings = TubeSettings::default();
    corner(&mut settings);
    let before = TubeView::default();
    let after = Played { settings, on: true };
    let none: fn(&TubeSettings) -> Option<f32> = |_| None;
    let ask = rise_question(&before, &after, Cause::Scene, none).await;
    let ask = ask.expect("an unknown rise asks");
    assert!(
        ask.message.contains("could not be measured"),
        "{}",
        ask.message
    );
    assert!(
        ask.state.starts_with("host_scene_tube|unmeasured"),
        "{}",
        ask.state
    );
}

#[tokio::test]
async fn a_scene_that_brings_back_a_tube_the_bypass_holds_asks_from_silence() {
    let fleet = scripted("lokimax", &bands([15; 6]));
    with_scenes(&fleet, vec![tube_scene("Warm", true, corner)]);
    *fleet.host.lock().unwrap() = computer_view();
    // The held stage is the very corner the scene sets: were it playing, the scene would change
    // nothing and ask nothing; held, it comes back from the bypass's silence.
    held_tube(&fleet, corner);
    let reply = run(&fleet, None, recall("warm", false), false).await;
    assert!(is_error(&reply), "{reply:?}");
    assert!(
        error_words(&reply).contains("recalling this scene"),
        "{}",
        error_words(&reply)
    );
    assert!(ops(&fleet).is_empty());
}

#[tokio::test]
async fn a_scene_that_raises_a_band_and_brings_a_loud_tube_asks_both_in_one_question() {
    let fleet = scripted("lokimax", &bands([15; 6]));
    let mut scene = loki_scene("Movie", &[("band1", 28), ("band2", 15)]);
    scene.computer = tube_scene("Movie", true, corner).computer;
    with_scenes(&fleet, vec![scene]);
    *fleet.host.lock().unwrap() = computer_view();
    // A client that cannot ask is told both questions at once; its confirm sends one recall.
    let reply = run(&fleet, None, recall("Movie", false), false).await;
    let words = error_words(&reply);
    assert!(
        words.contains("raising 20 Hz") && words.contains("recalling this scene"),
        "{words}"
    );
    assert!(ops(&fleet).is_empty());
    let reply = run(&fleet, None, recall("Movie", true), false).await;
    assert!(went(&reply), "{}", error_words(&reply));
    assert_eq!(ops(&fleet).len(), 1);
    // A client that can ask is put one question whose state holds the tube's too.
    let fleet_ask = scripted("lokimax", &bands([15; 6]));
    let mut scene = loki_scene("Movie", &[("band1", 28), ("band2", 15)]);
    scene.computer = tube_scene("Movie", true, corner).computer;
    with_scenes(&fleet_ask, vec![scene]);
    *fleet_ask.host.lock().unwrap() = computer_view();
    let state = state_of(run(&fleet_ask, None, recall("Movie", false), true).await);
    assert!(
        state.contains("amp.band1=10.4@0.0") && state.contains("host_scene_tube"),
        "{state}"
    );
    let answer = run(
        &fleet_ask,
        None,
        answered(recall("Movie", false), &state, yes()),
        true,
    )
    .await;
    assert!(went(&answer), "{answer:?}");
    assert_eq!(ops(&fleet_ask).len(), 1);
}

/// What one call judged is what is applied: a second call of the same server that would change it
/// waits for the first to end. Without that, a call that asks nothing lands while another is
/// measuring, and a loud tube stage comes on with no question.
#[tokio::test]
async fn a_second_call_cannot_change_what_the_first_one_judged() {
    // the knobs are turned while the stage is off, during the measurement that lets it on
    let fleet = computer_fleet(20);
    let tools = server(&fleet, None);
    let caller = Caller { can_ask: true };
    let (on, knobs) = tokio::join!(
        tools.call(call("set_host_tube", json!({"on": true})), caller),
        tools.call(
            call(
                "set_host_tube",
                json!({"voicing": "push-pull", "amount": 30})
            ),
            caller
        ),
    );
    let asked = [on.unwrap(), knobs.unwrap()]
        .iter()
        .any(|reply| matches!(reply, CallToolResponse::InputRequired(_)));
    let tube = fleet.host.lock().unwrap().eq.as_ref().unwrap().tube.clone();
    let loud = tube.on && tube.settings.voicing == svolder_host::eq::tube::TubeVoicing::PushPull;
    assert!(asked || !loud, "a loud stage came on unasked");

    // a scene is renamed while the recall of its name is being judged
    let fleet = computer_fleet(20);
    with_scenes(&fleet, vec![tube_scene("Calm", true, |_| {})]);
    let tools = server(&fleet, None);
    let (loaded, renamed) = tokio::join!(
        tools.call(recall("Calm", true), caller),
        tools.call(
            call("rename_scene", json!({"from": "Calm", "to": "Old"})),
            caller
        ),
    );
    loaded.unwrap();
    renamed.unwrap();
    let sent = ops(&fleet);
    assert!(
        matches!(
            sent.as_slice(),
            [SceneOp::Recall { .. }, SceneOp::Rename { .. }]
        ),
        "{sent:?}"
    );
}

/// Holds back the next request of `fleet` that could undo another one.
fn stall(fleet: &Scripted) -> Arc<Stall> {
    let stall = Arc::new(Stall::default());
    *fleet.stall.lock().unwrap() = Some(Arc::clone(&stall));
    stall
}

/// Whether `request` is still waiting when `span` is up.
async fn waits(tools: &Tools, request: CallToolRequestParams, span: Duration) -> bool {
    let caller = Caller { can_ask: false };
    tokio::time::timeout(span, tools.call(request, caller))
        .await
        .is_err()
}

/// Holds the one measurement at a time, as another call's does while it runs, until it is dropped.
struct Measuring(Option<std::sync::mpsc::Sender<()>>);

impl Drop for Measuring {
    fn drop(&mut self) {
        self.0.take();
    }
}

async fn measuring() -> Measuring {
    let (hold, held) = std::sync::mpsc::channel::<()>();
    let begun = Arc::new(tokio::sync::Notify::new());
    let begins = Arc::clone(&begun);
    tokio::spawn(super::super::host::measured(move || {
        begins.notify_one();
        let _ = held.recv();
    }));
    begun.notified().await;
    Measuring(Some(hold))
}

/// The commands another front end can send that ask for less.
fn asks_for_less() -> [Request; 3] {
    let tube = |change| Request::HostEq {
        op: HostEqOp::Tube { change },
    };
    [
        tube(TubeChange::Off),
        tube(TubeChange::Knobs {
            values: [("amount".to_string(), -6.0)].into(),
        }),
        Request::HostEq {
            op: HostEqOp::Bypass { on: true },
        },
    ]
}

/// A lowering goes out at once, whatever another call of the server holds or measures.
#[tokio::test]
async fn a_lowering_never_waits_for_another_call() {
    let loud = |s: &mut TubeSettings| set_corner(s, 6.0, 100.0, 100.0);
    let [off, _, _] = asks_for_less();
    for (tool, args) in [
        ("set_host_tube", json!({"on": false})),
        ("set_host_tube", json!({"on": false, "amount": 0})),
        ("set_host_tube", json!({"amount": -6})),
        ("set_host_tube", json!({"amount": -6, "on": false})),
        ("set_host_bypass", json!({"on": true})),
        ("set_host_loudness", json!({"strength_pct": 1})),
        ("set_host_loudness", json!({"on": false})),
    ] {
        let fleet = computer_fleet(20);
        playing(&fleet, true, loud);
        let tools = server(&fleet, None);
        let _held = tools.turn().await;
        let _measuring = measuring().await;
        let request = call(tool, args.clone());
        assert!(
            !waits(&tools, request, Duration::from_secs(10)).await,
            "{tool} {args} waits"
        );
        assert!(!host_sent(&fleet).is_empty(), "{tool} {args}");
    }
    // the rest of a call that turns the stage off may wait; the off does not
    let fleet = computer_fleet(20);
    playing(&fleet, true, loud);
    let tools = server(&fleet, None);
    let held = tools.turn().await;
    let short = Duration::from_millis(500);
    let reset = call("set_host_tube", json!({"on": false, "reset": true}));
    assert!(waits(&tools, reset, short).await, "a reset waits its turn");
    assert_eq!(host_sent(&fleet), [off]);
    // a call that raises waits, and one the stage would refuse sends nothing
    assert!(waits(&tools, call("set_host_tube", json!({"amount": 9})), short).await);
    drop(held);
    for args in [json!({"on": false, "amount": 99}), json!({"amount": -99})] {
        let fleet = computer_fleet(20);
        playing(&fleet, true, loud);
        let reply = run(&fleet, None, call("set_host_tube", args), false).await;
        assert!(is_error(&reply), "{reply:?}");
        assert!(host_sent(&fleet).is_empty());
    }
}

/// An off needs nothing read: it goes out though the computer's read hangs, and one that fails
/// after it says that the off was applied.
#[tokio::test]
async fn an_off_goes_out_before_the_computer_is_read() {
    let [off, _, _] = asks_for_less();
    for args in [json!({"on": false}), json!({"on": false, "amount": 0})] {
        for reads in [HostReads::Hang, HostReads::Fail] {
            let fleet = computer_fleet(20);
            playing(&fleet, true, |_| {});
            *fleet.host_reads.lock().unwrap() = Some(reads);
            let tools = server(&fleet, None);
            let request = call("set_host_tube", args.clone());
            let caller = Caller { can_ask: false };
            let wait = Duration::from_millis(500);
            let reply = tokio::time::timeout(wait, tools.call(request, caller)).await;
            assert_eq!(host_sent(&fleet).first(), Some(&off), "{args}");
            assert!(!last_tube(&fleet).0, "{args}");
            if let Ok(reply) = reply {
                let words = error_words(&reply.unwrap());
                assert!(words.contains("applied: off"), "{args}: {words}");
            }
        }
    }
}

/// What is asked after an off is a new wish: it is carried out, also while the off is still being
/// answered.
#[tokio::test]
async fn a_newer_on_after_an_older_off_is_taken() {
    let caller = Caller { can_ask: false };
    for newer in [
        call("set_host_tube", json!({"on": true})),
        recall("Calm", false),
    ] {
        let fleet = computer_fleet(20);
        playing(&fleet, true, |_| {});
        with_scenes(&fleet, vec![tube_scene("Calm", true, |_| {})]);
        *fleet.host_reads.lock().unwrap() = Some(HostReads::Slow);
        let tools = server(&fleet, None);
        let name = newer.name.clone();
        let off = call("set_host_tube", json!({"on": false}));
        let (off, newer) = tokio::join!(tools.call(off, caller), async {
            tokio::time::sleep(Duration::from_millis(10)).await;
            tools.call(newer, caller).await
        });
        assert!(went(&off.unwrap()), "{name}");
        let newer = newer.unwrap();
        assert!(went(&newer), "{name}: {}", error_words(&newer));
        assert!(last_tube(&fleet).0 || ops(&fleet).len() == 1, "{name}");
    }
}

/// A scene with no part for the computer is recalled while the computer's controller is busy, as it
/// is while the sound chain starts; one with a part waits for it.
#[tokio::test]
async fn only_a_scene_with_a_part_for_the_computer_waits_for_its_controller() {
    let fleet = computer_fleet(20);
    let scenes = vec![plain_scene("Desk"), tube_scene("Calm", true, |_| {})];
    with_scenes(&fleet, scenes);
    *fleet.controller_busy.lock().unwrap() = true;
    let tools = server(&fleet, None);
    let short = Duration::from_millis(500);
    assert!(waits(&tools, recall("Calm", false), short).await);
    assert!(ops(&fleet).is_empty());
    let long = Duration::from_secs(10);
    assert!(!waits(&tools, recall(" desk ", false), long).await);
    assert_eq!(ops(&fleet).len(), 1);
}

/// A scene that gets a part for the computer while its recall waits for its turn, or is being
/// judged, was judged without one: it is not recalled, and the answer says why.
#[tokio::test]
async fn a_scene_that_gets_a_part_for_the_computer_meanwhile_is_not_recalled() {
    let caller = Caller { can_ask: false };
    let with_part = || vec![tube_scene("Desk", true, |_| {})];
    // while the call waits for its turn
    let fleet = computer_fleet(20);
    with_scenes(&fleet, vec![plain_scene("Desk")]);
    let tools = server(&fleet, None);
    let held = tools.turn().await;
    let (reply, ()) = tokio::join!(tools.call(recall("Desk", true), caller), async {
        tokio::task::yield_now().await;
        *fleet.scene_config.lock().unwrap() = with_part();
        drop(held);
    });
    let words = error_words(&reply.unwrap());
    assert!(words.contains("the scene was changed meanwhile"), "{words}");
    assert!(ops(&fleet).is_empty());
    // once it was judged, before the daemon has its turn
    let fleet = computer_fleet(20);
    with_scenes(&fleet, vec![plain_scene("Desk")]);
    let stalled = stall(&fleet);
    let tools = server(&fleet, None);
    let (reply, ()) = tokio::join!(tools.call(recall("Desk", true), caller), async {
        stalled.reached.notified().await;
        *fleet.scene_config.lock().unwrap() = with_part();
        stalled.go.notify_one();
    });
    let words = error_words(&reply.unwrap());
    assert!(words.contains("the scene was changed meanwhile"), "{words}");
    assert!(ops(&fleet).is_empty());
}

/// Another front end that asks for less while a call is being judged is not undone, though the
/// stage already was what it asks for: the call sends nothing and says why.
#[tokio::test]
async fn what_another_front_end_turns_down_meanwhile_is_not_undone() {
    let caller = Caller { can_ask: false };
    let calm = tube_scene("Calm", true, |_| {});
    let [off, lower, bypass] = asks_for_less();
    let turn_on = || call("set_host_tube", json!({"on": true, "amount": 1}));
    let raise = || call("set_host_tube", json!({"amount": 1}));
    let end_bypass = || call("set_host_bypass", json!({"on": false}));
    // what the call asks, whether the stage plays, whether the bypass holds it, what comes meanwhile
    let cases = [
        (turn_on(), true, false, &off),
        (turn_on(), false, false, &off),
        (turn_on(), true, false, &lower),
        (turn_on(), false, false, &bypass),
        (raise(), true, false, &off),
        (raise(), true, false, &lower),
        (end_bypass(), false, true, &off),
        (end_bypass(), false, true, &bypass),
        (recall("Calm", false), false, false, &off),
        (recall("Calm", false), false, false, &bypass),
    ];
    for (request, plays, bypassed, less) in cases {
        let what = format!("{less:?} during {} {:?}", request.name, request.arguments);
        let fleet = computer_fleet(20);
        with_scenes(&fleet, vec![calm.clone()]);
        match bypassed {
            true => held_tube(&fleet, |_| {}),
            false => playing(&fleet, plays, |_| {}),
        }
        let tools = server(&fleet, None);
        let held = measuring().await;
        let (reply, ()) = tokio::join!(tools.call(request, caller), async {
            tokio::task::yield_now().await;
            assert!(matches!(fleet.request(less.clone()).await, Response::Ack));
            drop(held);
        });
        let reply = reply.unwrap();
        assert!(
            error_words(&reply).contains("meanwhile"),
            "{what}: {reply:?}"
        );
        assert_eq!(host_sent(&fleet), std::slice::from_ref(less), "{what}");
        assert!(ops(&fleet).is_empty(), "{what}");
    }
}

/// On the daemon itself: an On that is newer than an off still waiting its turn is taken, and the
/// off another front end sends while a call is judged stands.
#[tokio::test]
async fn on_the_daemon_the_newest_wish_for_the_stage_stands() {
    use crate::scenes::tests::Rig;
    use crate::writer::Origin;
    let rig = Rig::new(Vec::new(), true, "").await;
    rig.params.with_tube_ports();
    let fleet =
        crate::fleet::DaemonFleet::new(Arc::downgrade(&rig.daemon), Origin::Mcp, Mode::Ordered);
    let tools = Tools::new(Arc::new(fleet), true, None);
    let caller = Caller { can_ask: false };
    let [off, _, _] = asks_for_less();
    let on = Request::HostEq {
        op: HostEqOp::Tube {
            change: TubeChange::On,
        },
    };
    let plays = || rig.daemon.host().eq_now().expect("a computer").tube.on;

    // the stage's first turning on holds the controller while its chain starts
    rig.chain.hold_applies(true);
    let (_, older, newer, ()) = tokio::join!(
        rig.daemon.handle_from(Origin::Web, on),
        tools.call(call("set_host_tube", json!({"on": false})), caller),
        tools.call(call("set_host_tube", json!({"on": true})), caller),
        async {
            tokio::time::sleep(Duration::from_millis(50)).await;
            rig.chain.hold_applies(false);
        }
    );
    assert!(went(&older.unwrap()));
    let newer = newer.unwrap();
    assert!(went(&newer), "{}", error_words(&newer));
    assert!(plays());

    for request in [
        call("set_host_tube", json!({"amount": 1})),
        call("set_host_tube", json!({"on": true, "amount": 1})),
    ] {
        let what = format!("{:?}", request.arguments);
        let held = measuring().await;
        let (judged, ()) = tokio::join!(tools.call(request, caller), async {
            tokio::time::sleep(Duration::from_millis(100)).await;
            let less = rig.daemon.handle_from(Origin::Web, off.clone()).await;
            assert!(matches!(less, Response::Ack));
            drop(held);
        });
        assert!(
            error_words(&judged.unwrap()).contains("meanwhile"),
            "{what}"
        );
        assert!(!plays(), "{what}");
    }
    rig.daemon.shutdown().await;
}

/// A change of the stage from elsewhere that asks for more is not what was judged either.
#[tokio::test]
async fn a_stage_changed_elsewhere_is_not_turned_on_unasked() {
    let caller = Caller { can_ask: false };
    let fleet = computer_fleet(20);
    let tools = server(&fleet, None);
    let held = measuring().await;
    let louder = Request::HostEq {
        op: HostEqOp::Tube {
            change: TubeChange::Knobs {
                values: [("amount".to_string(), 30.0)].into(),
            },
        },
    };
    let on = call("set_host_tube", json!({"on": true}));
    let (reply, ()) = tokio::join!(tools.call(on, caller), async {
        tokio::task::yield_now().await;
        fleet.request(louder.clone()).await;
        drop(held);
    });
    assert!(error_words(&reply.unwrap()).contains("meanwhile"));
    assert_eq!(host_sent(&fleet), [louder]);
}

/// A call of several changes, a roll of the number among them, goes through to its end: its own
/// steps are not taken for someone else's.
#[tokio::test]
async fn a_call_is_not_stopped_by_its_own_changes() {
    let fleet = computer_fleet(20);
    playing(&fleet, true, |_| {});
    let args = json!({
        "voicing": "set", "reset": true, "preset": "planar", "amount": 1, "tube": 1,
        "roll": true, "drive_follows_volume": true, "on": true
    });
    let reply = run(&fleet, None, call("set_host_tube", args), false).await;
    assert!(went(&reply), "{}", error_words(&reply));
    assert_eq!(host_sent(&fleet).len(), 8);

    // A lower amount counts as somebody asking for less, also when the call itself asks.
    for more in [
        json!({"on": true}),
        json!({"tube": 1}),
        json!({"number": 7}),
        json!({"roll": true}),
        json!({"drive_follows_volume": true}),
    ] {
        let fleet = computer_fleet(20);
        playing(&fleet, false, |s| set_corner(s, 2.0, 0.0, 0.0));
        let mut args = more;
        args["amount"] = json!(1);
        let reply = run(&fleet, None, call("set_host_tube", args.clone()), false).await;
        assert!(went(&reply), "{args}: {}", error_words(&reply));
        assert_eq!(host_sent(&fleet).len(), 2, "{args}");
    }
}

fn last_tube(fleet: &Scripted) -> (bool, TubeSettings) {
    let tube = fleet.host.lock().unwrap().eq.as_ref().unwrap().tube.clone();
    (tube.on, tube.settings)
}

fn bypass_sends(fleet: &Scripted) -> Vec<bool> {
    host_sent(fleet)
        .into_iter()
        .filter_map(|request| match request {
            Request::HostEq {
                op: HostEqOp::Bypass { on },
            } => Some(on),
            _ => None,
        })
        .collect()
}

/// A stage turned off, or bypassed, while a change is being judged stays so: the older call does
/// not undo the newer one.
#[tokio::test]
async fn an_off_that_arrives_meanwhile_is_not_undone() {
    let loud = |s: &mut TubeSettings| set_corner(s, 6.0, 100.0, 100.0);
    let caller = Caller { can_ask: true };
    let off = || call("set_host_tube", json!({"on": false}));
    let louder = || call("set_host_tube", json!({"on": true, "amount": 6.2}));

    let fleet = computer_fleet(20);
    playing(&fleet, true, loud);
    let tools = server(&fleet, None);
    let (raised, turned_off) =
        tokio::join!(tools.call(louder(), caller), tools.call(off(), caller));
    assert!(went(&turned_off.unwrap()));
    let raised = raised.unwrap();
    assert!(!last_tube(&fleet).0, "the off was undone: {raised:?}");
    assert!(error_words(&raised).contains("meanwhile"), "{raised:?}");

    // the bypass turned on meanwhile
    let fleet = computer_fleet(20);
    playing(&fleet, true, loud);
    let tools = server(&fleet, None);
    let bypass = call("set_host_bypass", json!({"on": true}));
    let (raised, _) = tokio::join!(tools.call(louder(), caller), tools.call(bypass, caller));
    assert!(error_words(&raised.unwrap()).contains("meanwhile"));
    assert_eq!(host_sent(&fleet).len(), 1, "{:?}", host_sent(&fleet));

    // ending a bypass
    let fleet = computer_fleet(20);
    held_tube(&fleet, |_| {});
    let tools = server(&fleet, None);
    let (ended, _) = tokio::join!(
        tools.call(call("set_host_bypass", json!({"on": false})), caller),
        tools.call(call("set_host_bypass", json!({"on": true})), caller),
    );
    assert_eq!(bypass_sends(&fleet), [true], "{ended:?}");

    // a scene that turns the stage on
    let fleet = computer_fleet(20);
    with_scenes(
        &fleet,
        vec![tube_scene("Calm", true, |s| {
            set_corner(s, 6.0, 100.0, 100.0)
        })],
    );
    let tools = server(&fleet, None);
    let can_not = Caller { can_ask: false };
    let (loaded, _) = tokio::join!(
        tools.call(recall("Calm", true), can_not),
        tools.call(off(), can_not)
    );
    let loaded = loaded.unwrap();
    assert!(ops(&fleet).is_empty(), "{loaded:?}");
    assert!(error_words(&loaded).contains("meanwhile"), "{loaded:?}");
}

/// An off that arrives while a request that turns the stage on is on its way, and has not had its
/// turn at the computer, stands: the request is not carried out.
#[tokio::test]
async fn an_off_during_the_send_of_an_on_stands() {
    let caller = Caller { can_ask: false };
    let calm = tube_scene("Calm", true, |_| {});
    for (request, bypassed) in [
        (call("set_host_tube", json!({"on": true})), false),
        (call("set_host_bypass", json!({"on": false})), true),
        (recall("Calm", false), false),
    ] {
        let fleet = computer_fleet(20);
        with_scenes(&fleet, vec![calm.clone()]);
        if bypassed {
            held_tube(&fleet, |_| {});
        }
        let tools = server(&fleet, None);
        let stall = stall(&fleet);
        let name = request.name.clone();
        let (first, ()) = tokio::join!(tools.call(request, caller), async {
            stall.reached.notified().await;
            let reply = tools
                .call(call("set_host_tube", json!({"on": false})), caller)
                .await;
            assert!(went(&reply.unwrap()));
            stall.go.notify_one();
        });
        assert!(error_words(&first.unwrap()).contains("meanwhile"), "{name}");
        let [off, _, _] = asks_for_less();
        assert_eq!(host_sent(&fleet), [off], "{name}");
        assert!(ops(&fleet).is_empty(), "{name}");
    }
}

/// The calls that change what another one judges wait for it: ending a bypass, saving over a
/// scene and deleting one.
#[tokio::test]
async fn a_change_that_another_call_judges_waits_for_it() {
    let caller = Caller { can_ask: false };
    let rename = || call("rename_scene", json!({"from": "Calm", "to": "Old"}));
    for (request, other) in [
        (
            call("set_host_bypass", json!({"on": false})),
            call("set_host_tube", json!({"amount": 1})),
        ),
        (
            call("delete_scene", json!({"name": "Calm", "confirm": true})),
            rename(),
        ),
        (
            call(
                "save_scene",
                json!({"name": "Calm", "replace": true, "confirm": true}),
            ),
            rename(),
        ),
    ] {
        let fleet = computer_fleet(20);
        with_scenes(&fleet, vec![tube_scene("Calm", true, |_| {})]);
        held_tube(&fleet, |_| {});
        let tools = server(&fleet, None);
        let stall = stall(&fleet);
        let name = request.name.clone();
        let (first, ()) = tokio::join!(tools.call(request, caller), async {
            stall.reached.notified().await;
            let span = Duration::from_secs(10);
            assert!(
                waits(&tools, other, span).await,
                "{name} lets another call by"
            );
            stall.go.notify_one();
        });
        assert!(went(&first.unwrap()), "{name}");
    }
}
