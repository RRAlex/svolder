// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The feed is read through a lock, and once a report waits for that lock, whoever asks for it next
//! waits behind the report. So the writer's task never asks for it again while it holds it: with a
//! report in between, the task, the report and every reader of the feed would wait for good.

use super::*;

/// How often each question is asked, with a report in every gap: far more than it took.
const TIMES: usize = 20_000;

/// Whether the task of a Kara's writer answers `asks` [`TIMES`] times, while its device reports
/// without a pause from another thread.
fn answers(asks: fn(&mut Task, &Control)) -> bool {
    let builtin = Registry::builtin().expect("the built-in profiles load");
    let profile = Arc::new(builtin.get("kara").expect("a built-in").clone());
    let volume = profile.control_by_key("volume").expect("a volume").clone();
    let (reports, feed) = watch::channel(Feed {
        profile: Some(profile),
        connected: true,
        ..Feed::default()
    });
    publish_all(
        &reports,
        [Message::status(volume.id, Value::U8(60))].into_iter(),
    );
    std::thread::spawn(move || {
        while reports.receiver_count() > 0 {
            reports.send_modify(|_| {});
        }
    });
    let (done, ended) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let shown = (
            watch::Sender::new(None),
            watch::Sender::new(None),
            watch::Sender::new(false),
            watch::Sender::new(VolumeGoal::default()),
        );
        let commands = mpsc::channel(8).0;
        let mut task = Task::new(commands, feed, Hands::new(), shown, watch::Sender::new(0));
        for _ in 0..TIMES {
            asks(&mut task, &volume);
        }
        let _ = done.send(());
    });
    ended.recv_timeout(Duration::from_secs(60)).is_ok()
}

#[test]
fn a_report_during_the_answer_to_a_write_never_stops_the_writer() {
    assert!(answers(|task, volume| {
        task.turned_meanwhile(volume.id, Some(60));
    }));
}

#[test]
fn a_report_during_a_held_plus_never_stops_the_writer() {
    assert!(answers(|task, _| {
        task.held_ahead(&no_wait("volume", "up"));
    }));
}

#[test]
fn a_report_as_a_lowering_is_taken_never_stops_the_writer() {
    assert!(answers(|task, volume| {
        task.owe(volume, (Origin::Web, "a page", 1), |_| {});
    }));
}
