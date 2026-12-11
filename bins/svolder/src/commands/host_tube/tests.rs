// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Each verb's request and printed answer against the stub daemon, and the refusals that name a
//! knob's range.

use std::collections::BTreeMap;
use svolder_host::eq::EqView;

use svolder_host::eq::tube::{TubeVoicing, VOICINGS};
use svolder_ipc::host::HostView;
use svolder_ipc::{Config, HostEqOp, TubeChange};

use super::*;
use crate::test_support::stub_daemon::{StubServer, stub_daemon};

/// A reserve of the test's own, so no test depends on the stage's constant.
const RESERVE_DB_EXAMPLE: f32 = 4.5;

/// A stage that plays at 48 kHz, on, loaded, with the stock settings.
fn view() -> TubeView {
    TubeView {
        on: true,
        loaded: true,
        latency: 71,
        reserve_db: RESERVE_DB_EXAMPLE,
        ..TubeView::default()
    }
}

/// A daemon that serves the computer EQ with `tube` in it.
async fn serving(tube: TubeView) -> StubServer {
    let daemon = stub_daemon().await;
    daemon.hosts(HostView {
        available: true,
        eq: Some(EqView {
            tube,
            ..EqView::default()
        }),
        ..HostView::default()
    });
    daemon
}

fn globals(socket: &str) -> Globals<'_> {
    Globals {
        transport: "daemon",
        adapter: None,
        socket: Some(socket),
        device: None,
        verbose: false,
    }
}

/// Run `command` against `daemon`.
async fn verb(
    daemon: &StubServer,
    json: bool,
    command: Option<HostTubeCommand>,
) -> Result<Answer, Failure> {
    let socket = daemon.socket.display().to_string();
    answer(
        &globals(&socket),
        Ok(&Config::default()),
        None,
        false,
        json,
        command,
    )
    .await
}

/// The one request a verb sent.
fn sent(daemon: &StubServer) -> HostEqOp {
    let mut ops = daemon.host_eq_ops();
    assert_eq!(ops.len(), 1, "{ops:?}");
    ops.remove(0)
}

fn pairs(list: &[&str]) -> HostTubeCommand {
    HostTubeCommand::Set {
        pairs: list.iter().map(|p| (*p).to_string()).collect(),
    }
}

/// The knobs a `set` request carries.
fn knobs_of(op: HostEqOp) -> BTreeMap<String, f64> {
    match op {
        HostEqOp::Tube {
            change: TubeChange::Knobs { values },
        } => values,
        other => panic!("not a knobs change: {other:?}"),
    }
}

/// `show` prints the state, the voicing, every knob, the load, the imperfections, the bloom, the
/// reserve, the latency in samples and ms, and the note; it changes nothing.
#[tokio::test]
async fn show_prints_the_stage_in_words() {
    let mut shown = view();
    shown.note = Some("tube turned off: the output changed".to_string());
    let daemon = serving(shown).await;
    let said = verb(&daemon, false, None).await.expect("shown");
    assert_eq!(said.out[0], "tube: on");
    assert_eq!(said.out[1], "loaded: yes");
    assert_eq!(said.out[2], "voicing: otl");
    assert_eq!(said.out[3], "tube type: 6N1P into 6N6P");
    assert_eq!(
        said.out
            .iter()
            .filter(|line| line.starts_with("tube"))
            .count(),
        2,
        "only the state line and the type line start with tube: {:?}",
        said.out
    );
    for line in [
        "amount: 0 dB",
        "zout: 30 \u{3a9}",
        "load: 300 \u{3a9}, resonance 70 Hz, peak 1.5\u{d7}",
        "imperfections: grid 100 %, heat 100 %, mismatch 100 %, drift 100 %, noise off",
        "drive follows volume: off",
        &format!("reserve: {RESERVE_DB_EXAMPLE:.1} dB"),
        "latency: 71 samples (1.48 ms at 48000 Hz)",
        "note: tube turned off: the output changed",
    ] {
        assert!(
            said.out.contains(&line.to_string()),
            "{line}: {:?}",
            said.out
        );
    }
    assert!(
        said.out.iter().any(|line| line.starts_with("bloom: ")),
        "{:?}",
        said.out
    );
    assert!(said.err.is_empty());
    assert!(daemon.host_eq_ops().is_empty(), "show changes nothing");
}

/// `--json` prints the view as the daemon sends it, with no repair flag.
#[tokio::test]
async fn json_is_the_view_as_the_daemon_sends_it() {
    let daemon = serving(view()).await;
    let said = verb(&daemon, true, None).await.expect("shown");
    assert_eq!(said.out.len(), 1);
    let back: TubeView = serde_json::from_str(&said.out[0]).expect("one JSON object");
    assert_eq!(back, view());
    assert!(!said.out[0].contains("voicing_unreadable"));
    let object: serde_json::Value = serde_json::from_str(&said.out[0]).unwrap();
    for key in [
        "on",
        "loaded",
        "settings",
        "bloom_db",
        "reserve_db",
        "latency",
    ] {
        assert!(object.get(key).is_some(), "{key}");
    }
}

/// Each verb is one `Tube` request with its own change, and the answer says what the daemon
/// holds afterwards.
#[tokio::test]
async fn each_verb_sends_its_one_request() {
    use HostTubeCommand as C;
    let word = |w: &str| w.to_string();
    let cases: Vec<(C, TubeChange)> = vec![
        (C::On, TubeChange::On),
        (C::Off, TubeChange::Off),
        (C::Roll, TubeChange::Roll),
        (C::Reset, TubeChange::Reset),
        (
            C::Voicing { word: word("set") },
            TubeChange::Voicing { word: word("set") },
        ),
        (
            C::Voicing {
                word: word("push-pull"),
            },
            TubeChange::Voicing {
                word: word("push-pull"),
            },
        ),
        (
            C::Preset {
                name: word("modern-otl"),
            },
            TubeChange::Preset {
                word: word("modern-otl"),
            },
        ),
        (
            C::Preset {
                name: word("planar"),
            },
            TubeChange::Preset {
                word: word("planar"),
            },
        ),
        (
            C::Tube { kind: word("6922") },
            TubeChange::TubeType { word: word("6922") },
        ),
        (
            C::Tube { kind: word("2") },
            TubeChange::TubeType { word: word("2") },
        ),
        (C::Number { n: word("777") }, TubeChange::Number { n: 777 }),
        (
            C::DriveFollowsVolume { state: word("ON") },
            TubeChange::DriveFollowsVolume { on: true },
        ),
        (
            C::DriveFollowsVolume { state: word("off") },
            TubeChange::DriveFollowsVolume { on: false },
        ),
    ];
    for (command, change) in cases {
        let daemon = serving(view()).await;
        let said = verb(&daemon, false, Some(command)).await.expect("taken");
        assert_eq!(sent(&daemon), HostEqOp::Tube { change });
        assert!(!said.err.is_empty(), "{said:?}");
        assert!(said.out.is_empty());
    }
}

/// `set` sends one `Knobs` change that holds only the named knobs (the current voicing's own, the
/// load's, the imperfections' and the raw constants, several at once), never the whole settings.
#[tokio::test]
async fn set_sends_one_change_with_only_the_named_knobs() {
    let daemon = serving(view()).await;
    let said = verb(
        &daemon,
        false,
        Some(pairs(&[
            "amount=12.5",
            "ZOUT=60",
            "zload=32",
            "noise=40",
            "t_sag_att=15",
            "t_bias=-0.25",
            "tube=2",
            "number=4242",
        ])),
    )
    .await
    .expect("taken");
    let expected: BTreeMap<String, f64> = [
        ("amount", 12.5),
        ("zout", 60.0),
        ("zload", 32.0),
        ("noise", 40.0),
        ("t_sag_att", 15.0),
        ("t_bias", -0.25),
        ("tube", 2.0),
        ("number", 4242.0),
    ]
    .into_iter()
    .map(|(n, v)| (n.to_string(), v))
    .collect();
    assert_eq!(knobs_of(sent(&daemon)), expected);
    // One line per knob named, from what the daemon shows (the stub keeps one view); the tube
    // knob says which tube it chose.
    assert_eq!(said.err.len(), 8, "{said:?}");
    assert!(
        said.err.contains(&"tube type: 6N1P into 6N6P".to_string()),
        "{said:?}"
    );
}

/// Every name of the plugin's table that `set` takes is accepted and sent under that name; the
/// list the CLI offers is the table's.
#[tokio::test]
async fn every_knob_of_the_table_is_sent_under_its_name() {
    let names = svolder_ipc::host::tube_knob_names();
    assert_eq!(names.len(), 20);
    for name in names {
        let port = svolder_ipc::host::tube_knob(name).expect(name);
        let at = if name == "zout" {
            40.0
        } else {
            f64::from(port.max)
        };
        let daemon = serving(view()).await;
        let pair = format!("{name}={at}");
        verb(&daemon, false, Some(pairs(&[&pair])))
            .await
            .unwrap_or_else(|e| panic!("{pair}: {e}"));
        assert_eq!(
            knobs_of(sent(&daemon)),
            BTreeMap::from([(name.to_string(), at)]),
            "{name}"
        );
    }
}

/// `tube` takes the current voicing's own type names, in any case, or the index; another voicing's
/// word and an index out of range are refused with this voicing's list and nothing is sent. The
/// answer and `show` say which tube plays.
#[tokio::test]
async fn tube_takes_the_current_voicings_type_words() {
    use HostTubeCommand as C;
    let tube = |kind: &str| Some(C::Tube { kind: kind.into() });
    let daemon = serving(view()).await;
    let said = verb(&daemon, false, tube("12au7")).await.expect("taken");
    assert_eq!(
        sent(&daemon),
        HostEqOp::Tube {
            change: TubeChange::TubeType {
                word: "12au7".into()
            }
        }
    );
    assert_eq!(said.err, ["tube type: 6N1P into 6N6P"], "the stub's view");
    for refused in ["EL34", "3", "-1", ""] {
        let failure = verb(&daemon, false, tube(refused)).await.unwrap_err();
        assert_eq!(failure.code, 1, "{refused}");
        assert!(
            failure.to_string().contains("6N1P, 6922, 12AU7"),
            "{refused}: {failure}"
        );
    }
    assert!(daemon.host_eq_ops().len() == 1, "only the first was sent");
    // A set voicing offers its own three.
    let mut shown = view();
    shown.settings.voicing = TubeVoicing::Set;
    shown.settings.knobs_mut().tube = 2;
    let daemon = serving(shown).await;
    let said = verb(&daemon, false, None).await.expect("shown");
    assert!(
        said.out.contains(&"tube type: EL34".to_string()),
        "{said:?}"
    );
    let failure = verb(&daemon, false, tube("6922")).await.unwrap_err();
    assert!(failure.to_string().contains("300B, 2A3, EL34"), "{failure}");
    verb(&daemon, false, tube("2a3")).await.expect("its own");
}

/// The words of a voicing are the command line's (`push-pull`) in `show`, in the answer of a verb
/// and in a refusal, never the file's `push_pull`.
#[tokio::test]
async fn push_pull_is_spelled_with_a_hyphen_everywhere() {
    let mut shown = view();
    shown.settings.voicing = TubeVoicing::PushPull;
    let daemon = serving(shown.clone()).await;
    let said = verb(&daemon, false, None).await.expect("shown");
    assert!(said.out.contains(&"voicing: push-pull".to_string()));
    for command in [
        HostTubeCommand::Voicing {
            word: "push-pull".into(),
        },
        HostTubeCommand::Reset,
        HostTubeCommand::Preset {
            name: "planar".into(),
        },
    ] {
        let daemon = serving(shown.clone()).await;
        let said = verb(&daemon, false, Some(command)).await.expect("taken");
        assert!(said.err[0].contains("push-pull"), "{said:?}");
        assert!(!said.err[0].contains("push_pull"), "{said:?}");
    }
    let failure = verb(&daemon, false, Some(pairs(&["zout=500"])))
        .await
        .unwrap_err();
    assert!(
        failure
            .to_string()
            .contains("2 to 16 ohm for the push-pull voicing"),
        "{failure}"
    );
    let said = verb(&serving(shown).await, true, None)
        .await
        .expect("shown");
    assert!(
        said.out[0].contains("push_pull"),
        "the json is the file's word"
    );
}

/// Where two rates share a latency (88.2 and 96 kHz, 176.4 and 192 kHz) the line gives both
/// times; a count only one rate has gives its time; none, only the samples.
#[test]
fn the_latency_gives_every_time_a_shared_count_could_be() {
    assert_eq!(latency_text(71), "71 samples (1.48 ms at 48000 Hz)");
    assert_eq!(
        latency_text(27),
        "27 samples (0.31 ms at 88200 Hz, 0.28 ms at 96000 Hz)"
    );
    assert_eq!(
        latency_text(17),
        "17 samples (0.10 ms at 176400 Hz, 0.09 ms at 192000 Hz)"
    );
    // One sample is singular, and a time under 0.01 ms is in microseconds (not "0.00 ms").
    assert_eq!(
        latency_text(1),
        "1 sample (2.8 \u{b5}s at 352800 Hz, 2.6 \u{b5}s at 384000 Hz)"
    );
    assert_eq!(latency_text(0), "0 samples");
    assert_eq!(latency_text(5), "5 samples");
}

/// A value outside its range is refused, with the range, and nothing is sent: a knob of the
/// table, a raw constant, a whole-number knob given a fraction, and the output impedance of each
/// voicing, whose range is the voicing's own.
#[tokio::test]
async fn an_out_of_range_set_names_the_range_and_sends_nothing() {
    let daemon = serving(view()).await;
    for (pair, range) in [
        ("amount=45", "-20 to 30"),
        ("even=101", "0 to 100"),
        ("zload=2", "4 to 1000"),
        ("t_sag_att=5000", "0 to 1000"),
        ("t_bias=2", "-1 to 1"),
        ("number=70000", "0 to 65535"),
        ("number=1.5", "whole number"),
        ("tube=3", "0 to 2"),
        ("zout=10", "25 to 120"),
        ("zout=200", "25 to 120"),
    ] {
        let failure = verb(&daemon, false, Some(pairs(&[pair])))
            .await
            .unwrap_err();
        assert_eq!(failure.code, 1, "{pair}");
        assert!(failure.to_string().contains(range), "{pair}: {failure}");
    }
    assert!(daemon.host_eq_ops().is_empty());
    // Each voicing names its own impedance range.
    for (voicing, range) in
        VOICINGS
            .into_iter()
            .zip(["25 to 120", "0.1 to 1", "16 to 38", "2 to 16"])
    {
        let mut shown = view();
        shown.settings.voicing = voicing;
        let daemon = serving(shown).await;
        let failure = verb(&daemon, false, Some(pairs(&["zout=500"])))
            .await
            .unwrap_err();
        assert!(
            failure.to_string().contains(range),
            "{voicing:?}: {failure}"
        );
        assert!(failure.to_string().contains("ohm"), "{failure}");
        assert!(daemon.host_eq_ops().is_empty());
    }
}

/// An unknown name lists the names; a pair with no `=` and a value that is not a number are
/// refused; one bad pair among good ones sends none.
#[tokio::test]
async fn unknown_names_and_bad_pairs_are_refused_and_none_of_a_set_is_sent() {
    let daemon = serving(view()).await;
    let failure = verb(&daemon, false, Some(pairs(&["loudness=3"])))
        .await
        .unwrap_err();
    assert!(failure.what.contains("no tube knob"), "{failure}");
    assert!(failure.to_string().contains("t_sag_att"), "{failure}");
    assert!(failure.to_string().contains("amount"), "{failure}");
    let failure = verb(&daemon, false, Some(pairs(&["amount"])))
        .await
        .unwrap_err();
    assert!(failure.what.contains("name=value"), "{failure}");
    for value in ["loud", "nan", "inf", ""] {
        let pair = format!("amount={value}");
        let failure = verb(&daemon, false, Some(pairs(&[&pair])))
            .await
            .unwrap_err();
        assert!(failure.what.contains("not a number"), "{value}: {failure}");
    }
    let failure = verb(&daemon, false, Some(pairs(&["amount=3", "even=500"])))
        .await
        .unwrap_err();
    assert!(failure.to_string().contains("0 to 100"), "{failure}");
    assert!(daemon.host_eq_ops().is_empty());
}

/// A voicing or preset word that names nothing is refused with the list, before anything is sent.
#[tokio::test]
async fn an_unknown_voicing_or_preset_is_refused_with_the_list() {
    use HostTubeCommand as C;
    let daemon = serving(view()).await;
    let failure = verb(
        &daemon,
        false,
        Some(C::Voicing {
            word: "warm".into(),
        }),
    )
    .await
    .unwrap_err();
    assert!(
        failure.to_string().contains("otl, hybrid, set, push-pull"),
        "{failure}"
    );
    let failure = verb(
        &daemon,
        false,
        Some(C::Preset {
            name: "tweed".into(),
        }),
    )
    .await
    .unwrap_err();
    assert!(
        failure
            .to_string()
            .contains("modern-otl, classic-otl, 300-dynamic, 32-dynamic, planar"),
        "{failure}"
    );
    assert!(daemon.host_eq_ops().is_empty());
}

/// The daemon's refusal comes back in its words.
#[tokio::test]
async fn the_daemons_refusal_comes_back_in_its_words() {
    let daemon = serving(view()).await;
    daemon.refuses_eq("computer controls unavailable: no pw-cli on this computer");
    let failure = verb(&daemon, false, Some(HostTubeCommand::On))
        .await
        .unwrap_err();
    assert_eq!(failure.code, 1);
    assert!(failure.what.contains("no pw-cli"), "{failure}");
}

/// With no daemon serving the computer EQ every verb fails, with the code of no daemon; `show`
/// says the live state is unknown and what the state file holds.
#[tokio::test]
async fn no_daemon_refuses_every_verb_and_show_says_unknown() {
    let direct = Globals {
        transport: "fake",
        ..globals("/nonexistent")
    };
    let failure = answer(
        &direct,
        Ok(&Config::default()),
        None,
        false,
        false,
        Some(HostTubeCommand::On),
    )
    .await
    .unwrap_err();
    assert_eq!(failure.code, 3);
    assert_eq!(
        failure.to_string(),
        "the tube stage needs svolderd, and none serves the computer EQ. \
         Start it with `svolder daemon install`, then try again"
    );
    let said = answer(&direct, Ok(&Config::default()), None, true, false, None)
        .await
        .expect("shown");
    assert!(
        said.out[0].starts_with("tube: unknown: no daemon is running"),
        "{said:?}"
    );
    assert!(
        said.out[0].ends_with("(the saved state says on)"),
        "{said:?}"
    );
    let said = answer(&direct, Ok(&Config::default()), None, true, true, None)
        .await
        .expect("shown");
    let back: TubeView = serde_json::from_str(&said.out[0]).expect("one object");
    assert!(back.on, "the state file says on");
    assert!(back.note.is_some_and(|why| why.contains("unknown")));
}

/// A daemon that answers but shows no computer EQ gets its own word and the code of an
/// unavailable computer.
#[tokio::test]
async fn a_daemon_with_its_host_off_gets_its_own_word_and_exit_6() {
    let daemon = stub_daemon().await;
    daemon.hosts(HostView {
        available: false,
        eq: None,
        ..HostView::default()
    });
    let failure = verb(&daemon, false, Some(HostTubeCommand::On))
        .await
        .unwrap_err();
    assert_eq!(failure.code, 6);
    let said = verb(&daemon, false, None).await.expect("shown");
    assert_eq!(said.out[0], "tube: off: the daemon's host audio is off");
}

/// A voicing that the saved file holds out of range is repaired for `show`, as the controller
/// repairs it on its start, and `show` says what it repaired (text and `--json`), as the daemon
/// would.
#[tokio::test]
async fn the_saved_settings_are_shown_repaired_with_the_warnings() {
    let mut bad = TubeSettings::default();
    bad.knobs_mut().amount_db = 99.0;
    let (shown, repairs) = offline(Some(bad), false, "why");
    assert_eq!(shown.settings, TubeSettings::default());
    assert_eq!(shown.settings.voicing, TubeVoicing::Otl);
    assert_eq!(repairs.len(), 1, "{repairs:?}");
    assert!(repairs[0].contains("amount 99 is not in"), "{repairs:?}");
    let direct = Globals {
        transport: "fake",
        ..globals("/nonexistent")
    };
    let said = answer(
        &direct,
        Ok(&Config::default()),
        Some(bad),
        true,
        false,
        None,
    )
    .await
    .expect("shown");
    assert!(
        said.out[0].starts_with("tube: unknown: no daemon"),
        "{said:?}"
    );
    assert!(
        said.out
            .iter()
            .any(|line| line.starts_with("note: the saved otl tube settings are not usable")),
        "{said:?}"
    );
    let said = answer(&direct, Ok(&Config::default()), Some(bad), true, true, None)
        .await
        .expect("shown");
    let back: TubeView = serde_json::from_str(&said.out[0]).expect("one object");
    let note = back.note.expect("a note");
    assert!(note.contains("no daemon is running"), "{note}");
    assert!(note.contains("not usable"), "{note}");
    // A host that is off says it too.
    let daemon = stub_daemon().await;
    daemon.hosts(HostView {
        available: false,
        eq: None,
        ..HostView::default()
    });
    let socket = daemon.socket.display().to_string();
    let said = answer(
        &globals(&socket),
        Ok(&Config::default()),
        Some(bad),
        false,
        false,
        None,
    )
    .await
    .expect("shown");
    assert!(
        said.out.iter().any(|line| line.contains("not usable")),
        "{said:?}"
    );
}
