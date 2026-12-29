// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The numbered gestures on the wire: their shapes, the early answer, the goal and its event, and the
//! feature that says a daemon takes them.

use super::*;

/// A front end is known by its name without the blanks round it, as a device is, and one that a device
/// could not have is refused in words.
#[test]
fn a_front_end_has_a_name_as_a_device_has() {
    let named = |from: &str| {
        let sent = VolumeGestures {
            from: from.to_string(),
            run: None,
            gestures: Vec::new(),
        };
        sent.named().map(|sent| sent.from)
    };
    let longest = "ü".repeat(40);
    assert_eq!(named(&longest), Ok(longest.clone()));
    assert_eq!(named(" p 1 "), Ok("p 1".to_string()));
    let refused = |from: &str| named(from).expect_err("no name");
    assert_eq!(refused(" "), "a front end needs a name");
    assert!(refused(&"ü".repeat(41)).ends_with("at most 40 characters, not 41"));
    assert!(refused("a\nb").contains("cannot hold a control character"));
}

/// Each gesture is one object, with its number and what the hand did.
#[test]
fn the_gestures_have_their_wire_shapes() {
    let cases = [
        (VolumeMove::Press { by: -2 }, r#""do":"press","by":-2"#),
        (
            VolumeMove::Level { raw: 45, shown: 50 },
            r#""do":"level","raw":45,"shown":50"#,
        ),
        (VolumeMove::Hold { raw: 50 }, r#""do":"hold","raw":50"#),
        (VolumeMove::Pull { raw: 47 }, r#""do":"pull","raw":47"#),
        (VolumeMove::Stop, r#""do":"stop""#),
        (VolumeMove::Most { raw: 45 }, r#""do":"most","raw":45"#),
    ];
    for (does, text) in cases {
        let line = format!(
            r#"{{"cmd":"volume_gestures","device":"g","from":"p","run":"r","gestures":[{{"n":17,{text}}}]}}"#
        );
        let request = Request::VolumeGestures {
            device: Some("g".into()),
            sent: VolumeGestures {
                from: "p".into(),
                run: Some("r".into()),
                gestures: vec![VolumeGesture { n: 17, does }],
            },
        };
        assert_eq!(serde_json::from_str::<Request>(&line).unwrap(), request);
        assert_eq!(serde_json::to_string(&request).unwrap(), line);
    }
    let bare = r#"{"cmd":"volume_gestures","device":null,"from":"p","gestures":[]}"#;
    let request: Request = serde_json::from_str(bare).unwrap();
    assert_eq!(serde_json::to_string(&request).unwrap(), bare);
    assert_eq!(FEATURE_VOLUME_GESTURES, "volume_gestures");
    assert!(FEATURES.contains(&FEATURE_VOLUME_GESTURES));
}

/// The early answer and the event carry the same goal, and an older front end reads the event as a
/// kind it does not know.
#[test]
fn the_goal_has_its_wire_shape() {
    let goal = VolumeGoal {
        raw: Some(45),
        n: 12,
        run: "r".into(),
        hands: vec![
            VolumeHand {
                from: "p".into(),
                taken: 17,
                missed: None,
            },
            VolumeHand {
                from: "q".into(),
                taken: 3,
                missed: Some(VolumeMissed {
                    n: 3,
                    text: "not connected".into(),
                }),
            },
        ],
    };
    let text = r#"{"raw":45,"n":12,"run":"r","hands":[{"from":"p","taken":17},{"from":"q","taken":3,"missed":{"n":3,"text":"not connected"}}]}"#;
    let taken = Response::VolumeTaken(VolumeTaken {
        taken: 17,
        goal: goal.clone(),
    });
    let line = format!(r#"{{"result":"volume_taken","taken":17,"goal":{text}}}"#);
    assert_eq!(serde_json::to_string(&taken).unwrap(), line);
    assert_eq!(serde_json::from_str::<Response>(&line).unwrap(), taken);

    let event = Event::VolumeGoal {
        device: "g".into(),
        goal,
    };
    let line = format!(r#"{{"event":"volume_goal","device":"g","goal":{text}}}"#);
    assert_eq!(serde_json::to_string(&event).unwrap(), line);
    assert_eq!(serde_json::from_str::<Event>(&line).unwrap(), event);

    #[derive(Debug, PartialEq, Deserialize)]
    #[serde(tag = "event", rename_all = "snake_case")]
    enum Older {
        Status {},
        #[serde(other)]
        Unknown,
    }
    assert_eq!(
        serde_json::from_str::<Older>(&line).unwrap(),
        Older::Unknown
    );
}

/// What does no harm twice is what cannot raise the volume: the rest is left out, and a pull is a
/// level at most.
#[test]
fn only_what_cannot_raise_may_be_done_twice() {
    let most = VolumeMove::Most { raw: 45 };
    for (does, twice) in [
        (VolumeMove::Press { by: 1 }, None),
        (VolumeMove::Press { by: 0 }, None),
        (
            VolumeMove::Press { by: -1 },
            Some(VolumeMove::Press { by: -1 }),
        ),
        (VolumeMove::Level { raw: 50, shown: 50 }, None),
        (
            VolumeMove::Level { raw: 49, shown: 50 },
            Some(VolumeMove::Level { raw: 49, shown: 50 }),
        ),
        (VolumeMove::Pull { raw: 45 }, Some(most)),
        (
            VolumeMove::Hold { raw: 45 },
            Some(VolumeMove::Hold { raw: 45 }),
        ),
        (VolumeMove::Stop, Some(VolumeMove::Stop)),
        (most, Some(most)),
    ] {
        assert_eq!(does.twice(), twice, "{does:?}");
    }
}
