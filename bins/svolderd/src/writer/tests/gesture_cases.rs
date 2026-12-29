// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The table of volume gestures that the page's picture and the daemon's count both have to pass
//! (`scripts/web-checks/node/fixtures/volume-cases.json`): a page draws its gestures before the daemon
//! has them, by a count of its own (`web/core/volume-gestures.js`), so the two must come to the same
//! level. The page's half reads the file in `core-volume-gestures.mjs`.

use serde::Deserialize;
use serde_json::Value;
use svolder_ipc::{VolumeGesture, VolumeGestures, VolumeMove};

use super::*;

/// The file.
#[derive(Deserialize)]
struct Table {
    cases: Vec<Case>,
}

/// A volume that stands somewhere, and what hands do to it one after the other.
#[derive(Deserialize)]
struct Case {
    /// What it shows.
    says: String,
    /// The level at the start.
    stands: i64,
    /// The cap of the pages.
    #[serde(default)]
    cap: Option<i64>,
    /// What happens.
    steps: Vec<Step>,
}

/// One step of a case: a climb that begins, or gestures of a hand in one post.
#[derive(Deserialize)]
struct Step {
    /// Where another hand's climb goes, which is under way after this.
    #[serde(default)]
    climbs: Option<i64>,
    /// The gestures of the page.
    #[serde(default)]
    own: Vec<Value>,
    /// The gestures of another hand.
    #[serde(default)]
    other: Vec<Value>,
    /// The goal they leave.
    #[serde(default)]
    goal: Value,
}

/// A level of the table: a step, or so many from where the volume `stands` in a climb.
fn level(at: &Value, stands: i64) -> i64 {
    match at.get("stands") {
        Some(more) => stands + more.as_i64().expect("a number of steps"),
        None => at.as_i64().expect("a level"),
    }
}

/// The gesture `on` of the table, with the number `n`.
fn gesture(on: &Value, n: u64, stands: i64) -> VolumeGesture {
    let mut on = on.clone();
    if let Some(raw) = on.get("raw").cloned() {
        on["raw"] = level(&raw, stands).into();
    }
    let does: VolumeMove = serde_json::from_value(on).expect("a gesture");
    VolumeGesture { n, does }
}

/// Play `case`, each gesture in a post of its own where they go `apart`.
async fn play(case: &Case, apart: bool) {
    let says = &case.says;
    let (writer, stand) = stand_in("gungnir2-v2", &[("volume", case.stands), ("mute", 0)]);
    let top = case.cap.unwrap_or(127);
    let run = writer.goal().borrow().run.clone();
    let mut made = 0;
    let mut post = |from: &str, gestures: &[Value], stands: i64| {
        let gestures: Vec<_> = gestures
            .iter()
            .map(|on| {
                made += 1;
                gesture(on, made, stands)
            })
            .collect();
        let sent = VolumeGestures {
            from: from.to_string(),
            run: Some(run.clone()),
            gestures,
        };
        writer.gestures(Origin::Web, sent, top)
    };
    for step in &case.steps {
        if let Some(to) = step.climbs {
            let climb = serde_json::json!({ "do": "level", "raw": to, "shown": case.stands });
            post("other", &[climb], 0).await.expect("an answer");
            tokio::time::sleep(Duration::from_millis(400)).await;
            continue;
        }
        let stands = volume(&stand).expect("a volume");
        let (from, gestures) = match step.own.is_empty() {
            true => ("other", &step.other),
            false => ("page", &step.own),
        };
        let size = if apart { 1 } else { gestures.len() };
        let mut goal = None;
        for list in gestures.chunks(size) {
            goal = post(from, list, stands).await.expect("an answer").goal.raw;
        }
        assert_eq!(goal, Some(level(&step.goal, stands)), "{says}: {apart}");
        if !case.steps.iter().any(|step| step.climbs.is_some()) {
            tokio::time::sleep(Duration::from_secs(20)).await;
            assert_eq!(volume(&stand), goal, "{says}: {apart}");
        }
    }
}

/// The daemon's count passes the table, with a step's gestures in one post and in one each.
#[tokio::test(start_paused = true)]
async fn the_table_the_page_draws_by() {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../scripts/web-checks/node/fixtures/volume-cases.json");
    let table = std::fs::read_to_string(path).expect("the table");
    let Table { cases } = serde_json::from_str(&table).expect("a table of cases");
    assert!(cases.len() > 30);
    for case in &cases {
        play(case, false).await;
        // A climb goes on between two posts, so where the volume is by then is not in the table.
        if case.steps.iter().all(|step| step.climbs.is_none()) {
            play(case, true).await;
        }
    }
}
