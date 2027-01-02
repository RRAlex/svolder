// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use std::sync::Arc;
use std::time::Duration;

use svolder_host::eq::Keep;
use svolder_host::fake::{ChainCall, FakeChain, FakeParams};

use super::super::test_support::on_a_daemon;
use super::*;

/// How long a case waits for what it expects: far more than it needs.
const WITHIN: Duration = Duration::from_secs(10);

/// A point's `Set` of its gain, as a key sends it.
fn gain(index: u8, g: f64) -> HostEqOp {
    HostEqOp::Set {
        index,
        slot: None,
        kind: None,
        f: None,
        g: Some(g),
        q: None,
        done: true,
    }
}

/// With no daemon the loop owns a controller of its own: a mode and an edit reach it in order,
/// its view comes back on its watch channel, and a refusal comes back in words. Fakes only.
#[tokio::test]
async fn a_direct_tui_drives_its_own_controller() {
    let chain = Arc::new(FakeChain::new());
    let control = EqControl::new(chain.clone(), Box::new(FakeParams::new()), Keep::Memory);
    let mut link = ComputerLink::over(control);
    assert_eq!(
        link.view().map(|view| view.on),
        Some(false),
        "making the link turns nothing on"
    );
    assert!(chain.calls().is_empty(), "and writes nothing");

    link.direct(HostEqOp::Mode { on: true })
        .expect("a controller");
    link.direct(gain(1, 3.0)).expect("a controller");
    let seen = tokio::time::timeout(WITHIN, async {
        loop {
            let view = next_view(&mut link.views).await;
            if view.on && view.points.first().is_some_and(|point| point.g == 3.0) {
                return view;
            }
        }
    })
    .await
    .expect("the view says the change");
    assert!(seen.on);
    assert!(
        chain
            .calls()
            .iter()
            .any(|call| matches!(call, ChainCall::Apply(_))),
        "turning it on applied the chain once"
    );

    link.direct(gain(0, 1.0)).expect("a controller");
    let answer = tokio::time::timeout(WITHIN, answered(&mut link.answers))
        .await
        .expect("a refusal comes back");
    assert!(
        matches!(&*answer, Answer::Said(why) if why.contains("count from 1")),
        "{answer:?}"
    );
}

/// With no daemon the TUI carries the bypass to its own controller like any other op: the EQ goes
/// off and its view says the bypass is on, and a second `f` brings it back; a bypass with nothing
/// to bypass is refused in the controller's words. Fakes only.
#[tokio::test]
async fn a_direct_tui_carries_the_bypass_to_its_own_controller() {
    let chain = Arc::new(FakeChain::new());
    let mut control = EqControl::new(chain.clone(), Box::new(FakeParams::new()), Keep::Memory);
    control.set_on(true).await.unwrap();
    let mut link = ComputerLink::over(control);

    link.direct(HostEqOp::Bypass { on: true })
        .expect("a controller");
    let seen = tokio::time::timeout(WITHIN, async {
        loop {
            let view = next_view(&mut link.views).await;
            if view.bypass.as_ref().is_some_and(|bypass| bypass.on) {
                return view;
            }
        }
    })
    .await
    .expect("the view says the bypass is on");
    assert!(!seen.on, "the EQ is off while the bypass holds");
    assert!(seen.bypass.is_some_and(|bypass| bypass.held.eq));

    link.direct(HostEqOp::Bypass { on: false })
        .expect("a controller");
    let back = tokio::time::timeout(WITHIN, async {
        loop {
            let view = next_view(&mut link.views).await;
            if view.on && view.bypass.as_ref().is_some_and(|bypass| !bypass.on) {
                return view;
            }
        }
    })
    .await
    .expect("the view says the EQ is back");
    assert!(back.on);

    // nothing plays and nothing is held: the controller says so
    link.direct(HostEqOp::Mode { on: false })
        .expect("a controller");
    link.direct(HostEqOp::Bypass { on: true })
        .expect("a controller");
    let answer = tokio::time::timeout(WITHIN, answered(&mut link.answers))
        .await
        .expect("a refusal comes back");
    assert!(
        matches!(&*answer, Answer::Said(why) if why.contains("nothing plays")),
        "{answer:?}"
    );
}

/// With no controller the change says why and goes nowhere.
#[test]
fn a_link_with_no_controller_says_why() {
    let mut link = ComputerLink::none();
    assert_eq!(
        link.direct(HostEqOp::Mode { on: true }),
        Err("computer controls unavailable".to_string())
    );
}

/// Joined to a daemon, every change of the computer is a request to it, in the order it was asked
/// for, and its refusal comes back in its own words.
#[tokio::test]
async fn a_joined_tui_sends_every_computer_write_to_the_daemon() {
    let (daemon, _path, mut watching) = on_a_daemon().await;
    let ops = [
        HostEqOp::Mode { on: true },
        gain(1, 2.0),
        HostEqOp::Add {
            kind: "PK".into(),
            f: 1000.0,
            g: 0.0,
            q: 1.0,
        },
        HostEqOp::Remove {
            index: 2,
            slot: None,
        },
    ];
    for op in ops.clone() {
        eq(&mut watching, op);
    }
    tokio::time::timeout(WITHIN, async {
        while daemon.host_eq_ops().len() < ops.len() {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("the daemon got every request");
    assert_eq!(daemon.host_eq_ops(), ops, "in order");
    assert!(
        watching.computer.control.is_none(),
        "a joined loop owns no controller"
    );

    daemon.refuses_eq("computer controls unavailable: no pw-cli on this computer");
    eq(&mut watching, HostEqOp::Mode { on: false });
    let answer = tokio::time::timeout(WITHIN, answered(&mut watching.computer.answers))
        .await
        .expect("the refusal comes back");
    assert_eq!(
        *answer,
        Answer::Said("computer controls unavailable: no pw-cli on this computer".into())
    );
    watching.close().await;
}

/// A queued change that records its number when it runs, and answers nothing.
fn recording(log: &Arc<std::sync::Mutex<Vec<u32>>>, n: u32) -> Work {
    let log = Arc::clone(log);
    Box::pin(async move {
        log.lock().expect("the log").push(n);
        None
    })
}

/// Live values of a point wait only as the newest, the last value of a drag is always kept and
/// goes last for its point, and a change that does not answer holds up the one in flight, never a
/// backlog in front of the last value.
#[tokio::test]
async fn a_hung_daemon_never_holds_a_backlog_in_front_of_the_last_value() {
    let mut link = ComputerLink::none();
    let log = Arc::new(std::sync::Mutex::new(Vec::new()));
    let gate = Arc::new(tokio::sync::Notify::new());
    // The first change hangs until the gate opens: the daemon that does not answer.
    let held = Arc::clone(&gate);
    let hung: Work = Box::pin(async move {
        held.notified().await;
        None
    });
    link.queue(hung, Tag::Other);
    for n in 1..=200 {
        link.queue(recording(&log, n), Tag::Live(Named::Index(1)));
    }
    link.queue(recording(&log, 1000), Tag::Live(Named::Index(2)));
    link.queue(recording(&log, 2000), Tag::Last(Named::Index(1)));
    link.queue(recording(&log, 3000), Tag::Other);
    assert!(
        link.queue
            .as_ref()
            .expect("a queue")
            .items
            .lock()
            .unwrap()
            .len()
            <= 4,
        "superseded values were kept"
    );
    gate.notify_one();
    tokio::time::timeout(WITHIN, async {
        while log.lock().unwrap().len() < 3 {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("the queue drained");
    assert_eq!(*log.lock().unwrap(), [1000, 2000, 3000]);
}

/// Behind a first change that never ends, the queue holds at most `QUEUE_MAX`: it drops the
/// oldest live values and never a last value or any other change.
#[tokio::test]
async fn the_queue_bound_drops_only_the_oldest_live_values() {
    let mut link = ComputerLink::none();
    link.queue(Box::pin(std::future::pending()), Tag::Other);
    // The worker takes the first change, which stays in flight, out of the queue.
    tokio::task::yield_now().await;
    let log = Arc::new(std::sync::Mutex::new(Vec::new()));
    link.queue(recording(&log, 0), Tag::Last(Named::Index(100)));
    link.queue(recording(&log, 0), Tag::Last(Named::Index(101)));
    for point in 1..=70u8 {
        link.queue(recording(&log, 0), Tag::Live(Named::Index(point)));
    }
    link.queue(recording(&log, 0), Tag::Other);
    let kept: Vec<Tag> = link
        .queue
        .as_ref()
        .expect("a queue")
        .items
        .lock()
        .unwrap()
        .iter()
        .map(|(tag, _)| *tag)
        .collect();
    assert_eq!(kept.len(), QUEUE_MAX);
    for last in [100, 101] {
        assert!(kept.contains(&Tag::Last(Named::Index(last))), "{kept:?}");
    }
    assert!(kept.contains(&Tag::Other), "{kept:?}");
    let live: Vec<u8> = kept
        .iter()
        .filter_map(|tag| match tag {
            Tag::Live(Named::Index(point)) => Some(*point),
            _ => None,
        })
        .collect();
    assert_eq!(live, (10..=70).collect::<Vec<u8>>());
}

/// The DAC's load of a moved preset waits for the computer EQ to be off: a removal that is refused
/// answers in words and sends no load, one that succeeds says `Moved`.
#[tokio::test]
async fn a_failed_removal_loads_nothing_on_the_dac() {
    let chain = Arc::new(FakeChain::new());
    let control = EqControl::new(chain.clone(), Box::new(FakeParams::new()), Keep::Memory);
    let mut link = ComputerLink::over(control);
    link.direct(HostEqOp::Mode { on: true })
        .expect("a controller");
    tokio::time::timeout(WITHIN, async {
        loop {
            if next_view(&mut link.views).await.on {
                return;
            }
        }
    })
    .await
    .expect("it turned on");

    chain.refuse(Some(svolder_host::eq::EqFailure {
        what: "the unit would not stop".into(),
        next: "Try again".into(),
    }));
    link.move_off("Phones".into(), None).expect("a controller");
    let answer = tokio::time::timeout(WITHIN, answered(&mut link.answers))
        .await
        .expect("an answer");
    assert!(
        matches!(&*answer, Answer::Said(why) if why.contains("would not stop")),
        "{answer:?}"
    );

    chain.refuse(None);
    link.move_off("Phones".into(), None).expect("a controller");
    let answer = tokio::time::timeout(WITHIN, answered(&mut link.answers))
        .await
        .expect("an answer");
    assert_eq!(*answer, Answer::Moved("Phones".into()));
}

/// Joined, the computer's volume and mute are requests to the daemon, in order, and a refusal comes
/// back in its words.
#[tokio::test]
async fn a_joined_tui_sends_the_volume_and_the_mute_to_the_daemon() {
    let (daemon, _path, mut watching) = on_a_daemon().await;
    watching.app.tui.host_audio = true;
    watching.app.host.linked = true;
    watching.app.host.daemon = Some(crate::tui::host::FromDaemon { route: None });
    watching.app.host.computer.volume = Some(svolder_ipc::host::HostVolume {
        pct: 40,
        muted: false,
        sink: "Schiit".into(),
    });
    volume(&mut watching, 41);
    volume(&mut watching, 42);
    mute(&mut watching);
    tokio::time::timeout(WITHIN, async {
        while daemon.host_volume_ops().len() < 3 {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("the daemon got every request");
    assert_eq!(
        daemon.host_volume_ops(),
        ["volume 41", "volume 42", "muted true"]
    );
    assert_eq!(
        watching.app.host.asked,
        Some(42),
        "the ask stands until read back"
    );
    for asked in [41, 42] {
        let answer = tokio::time::timeout(WITHIN, answered(&mut watching.computer.answers)).await;
        let Answer::Stepped(pct) = *answer.expect("an answer to each step") else {
            panic!("the daemon took the step");
        };
        assert_eq!(pct, asked);
    }
    watching.close().await;
}

/// Joined, a step of the computer's volume names the reading it was counted from. That is up to 2 s
/// old, and another hand may have turned the computer since: the daemon has to tell a step from a
/// level to play one step down no louder.
#[tokio::test]
async fn a_joined_tuis_step_of_the_volume_names_the_reading_it_was_counted_from() {
    let (daemon, _path, mut watching) = on_a_daemon().await;
    watching.app.tui.host_audio = true;
    watching.app.host.linked = true;
    watching.app.host.daemon = Some(crate::tui::host::FromDaemon { route: None });
    watching.app.host.computer.volume = Some(svolder_ipc::host::HostVolume {
        pct: 80,
        muted: false,
        sink: "Schiit".into(),
    });
    let down = watching.app.host.stepped(-1).expect("a step");
    volume(&mut watching, down);
    tokio::time::timeout(WITHIN, async {
        while daemon.host_volume_sent().is_empty() {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("the daemon got the step");
    let sent = daemon.host_volume_sent().remove(0);
    assert_eq!(sent["pct"], 79);
    assert_eq!(sent["from"], 80, "the request was {sent}");
    watching.close().await;
}

/// A saved state that says on while no chain runs (a reboot) is not shown as on by a direct TUI:
/// the link looks once, writing nothing, and the view says off.
#[tokio::test]
async fn a_direct_tui_never_shows_the_eq_on_with_no_chain() {
    use svolder_host::eq::HostEqState;
    use svolder_profiles::tone::apo::{FilterKind, SourceFilter};
    let dir = std::env::temp_dir().join(format!("svolder-link-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    struct Cleanup(std::path::PathBuf);
    impl Drop for Cleanup {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    let _cleanup = Cleanup(dir.clone());
    let path = dir.join("host-eq.toml");
    HostEqState {
        on: true,
        name: "Saved".into(),
        target: "sink".into(),
        filters: vec![SourceFilter {
            kind: FilterKind::Peaking,
            f: 100.0,
            g: 2.0,
            q: 1.0,
        }],
        slots: vec![1],
        ..HostEqState::blank()
    }
    .save(&path)
    .unwrap();
    let chain = Arc::new(FakeChain::new());
    let control = EqControl::new(chain.clone(), Box::new(FakeParams::new()), Keep::File(path));
    let mut link = ComputerLink::over(control);
    assert_eq!(
        link.view().map(|view| view.on),
        Some(true),
        "as the file says"
    );
    let seen = tokio::time::timeout(WITHIN, async {
        loop {
            let view = next_view(&mut link.views).await;
            if !view.on {
                return view;
            }
        }
    })
    .await
    .expect("the view stops saying on");
    assert!(!seen.on);
    assert!(chain.calls().is_empty(), "looking writes nothing");
}

/// Under `SVOLDER_HOST=fake` (the demo) the loop reaches nothing of the host itself and follows the
/// daemon's simulated one: the Target row flips to the computer on what the daemon's view says,
/// and the volume, the mute and every EQ change go to the daemon, never to a sink or a controller
/// of the loop's own.
#[tokio::test]
async fn under_a_fake_host_the_computer_is_the_daemons_and_the_loop_reaches_nothing() {
    let (daemon, _path, mut watching) = on_a_daemon().await;
    watching.reach_host_as(false, true);
    assert!(watching.app.host_shown() && watching.app.asks_host());
    assert!(watching.host.reaches_nothing());
    assert!(
        watching.computer.control.is_none(),
        "no controller of its own"
    );
    assert_eq!(
        watching.app.host.computer.unavailable(),
        None,
        "no reason given"
    );

    // What the daemon's simulated computer says: a volume and an EQ with a point on.
    watching.app.host.fold_daemon(
        svolder_ipc::host::HostView {
            available: true,
            volume: Some(svolder_ipc::host::HostVolume {
                pct: 40,
                muted: false,
                sink: "Simulated sink".into(),
            }),
            eq: Some(*crate::tui::test_support::computer_eq(
                true,
                &[("PK", 1000.0, 2.0, 1.0)],
            )),
            ..Default::default()
        },
        std::time::Instant::now(),
    );
    assert!(watching.app.switch_offered(), "the Target row is offered");
    watching.app.flip_side();
    assert!(
        watching.app.on_computer(),
        "the Target row flips to the computer"
    );

    volume(&mut watching, 41);
    mute(&mut watching);
    for op in [
        HostEqOp::Mode { on: false },
        gain(1, 3.0),
        HostEqOp::Add {
            kind: "PK".into(),
            f: 500.0,
            g: 1.0,
            q: 1.0,
        },
        HostEqOp::Remove {
            index: 1,
            slot: None,
        },
        HostEqOp::Preset {
            name: "Simulated".into(),
            device: None,
            confirm: false,
        },
    ] {
        eq(&mut watching, op);
    }
    tokio::time::timeout(WITHIN, async {
        while daemon.host_eq_ops().len() < 5 || daemon.host_volume_ops().len() < 2 {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("the daemon got every request");
    assert_eq!(daemon.host_volume_ops(), ["volume 41", "muted true"]);
    watching.close().await;
}

/// The crossfeed's op is the controller's with no daemon too: it plays flat for the crossfeed
/// alone, and a quit takes it out again (the chain that ran for it alone is removed).
#[tokio::test]
async fn a_direct_tui_serves_the_crossfeed_and_a_quit_turns_it_off() {
    let chain = Arc::new(FakeChain::new());
    let control = EqControl::new(chain.clone(), Box::new(FakeParams::new()), Keep::Memory);
    let mut link = ComputerLink::over(control);
    link.direct(HostEqOp::Crossfeed {
        on: Some(true),
        model: None,
        preset: None,
        amount_pct: None,
        crossover_hz: None,
        delay_ms: None,
        done: true,
    })
    .expect("a controller");
    let seen = tokio::time::timeout(WITHIN, async {
        loop {
            let view = next_view(&mut link.views).await;
            if view
                .crossfeed
                .as_ref()
                .is_some_and(|crossfeed| crossfeed.on)
            {
                return view;
            }
        }
    })
    .await
    .expect("the view says crossfeed is on");
    assert!(!seen.on, "the EQ's own switch stays off");
    assert!(
        chain
            .calls()
            .iter()
            .any(|call| matches!(call, ChainCall::Apply(request) if request.flat)),
        "a flat chain was applied"
    );

    // A change that names nothing comes back as a refusal in words.
    link.direct(HostEqOp::Crossfeed {
        on: None,
        model: None,
        preset: None,
        amount_pct: None,
        crossover_hz: None,
        delay_ms: None,
        done: true,
    })
    .expect("a controller");
    let answer = tokio::time::timeout(WITHIN, answered(&mut link.answers))
        .await
        .expect("a refusal comes back");
    assert!(
        matches!(&*answer, Answer::Said(why) if why.contains("names nothing")),
        "{answer:?}"
    );

    link.shutdown().await;
    assert_eq!(
        chain.calls().last(),
        Some(&ChainCall::Remove),
        "the quit removed it"
    );
    // A link joined to a daemon (no controller of its own) has nothing to stop.
    ComputerLink::none().shutdown().await;
}

/// A crossfeed-on still waiting its turn when the loop quits is dropped: the quit wins, and no
/// chain is applied after it.
#[tokio::test]
async fn a_quit_wins_over_a_queued_crossfeed_on() {
    let chain = Arc::new(FakeChain::new());
    let control = EqControl::new(chain.clone(), Box::new(FakeParams::new()), Keep::Memory);
    let mut link = ComputerLink::over(control);
    // Something holds the controller (a slow apply): the queued change waits behind it.
    let held = link
        .control
        .clone()
        .expect("a controller")
        .lock_owned()
        .await;
    link.direct(HostEqOp::Crossfeed {
        on: Some(true),
        model: None,
        preset: None,
        amount_pct: None,
        crossover_hz: None,
        delay_ms: None,
        done: true,
    })
    .expect("a controller");
    tokio::task::yield_now().await;
    let release = tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(100)).await;
        drop(held);
    });
    link.shutdown().await;
    release.await.unwrap();
    assert!(
        chain.calls().is_empty(),
        "the queued crossfeed never ran: {:?}",
        chain.calls()
    );
}

/// A loudness change still waiting its turn when the loop quits is dropped too: no chain is
/// applied for it after the quit.
#[tokio::test]
async fn a_quit_wins_over_a_queued_loudness_on() {
    let chain = Arc::new(FakeChain::new());
    let control = EqControl::new(chain.clone(), Box::new(FakeParams::new()), Keep::Memory);
    let mut link = ComputerLink::over(control);
    let held = link
        .control
        .clone()
        .expect("a controller")
        .lock_owned()
        .await;
    link.direct(HostEqOp::Loudness {
        on: Some(true),
        strength_pct: None,
        reference_pct: None,
        reference_now: None,
        done: true,
    })
    .expect("a controller");
    tokio::task::yield_now().await;
    let release = tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(100)).await;
        drop(held);
    });
    link.shutdown().await;
    release.await.unwrap();
    assert!(
        chain.calls().is_empty(),
        "the queued loudness never ran: {:?}",
        chain.calls()
    );
}

/// A bypass change still waiting its turn when the loop quits is dropped too: the stages it
/// would bring back do not come on again after the quit.
#[tokio::test]
async fn a_quit_wins_over_a_queued_bypass_off() {
    let chain = Arc::new(FakeChain::new());
    let mut control = EqControl::new(chain.clone(), Box::new(FakeParams::new()), Keep::Memory);
    control.set_on(true).await.unwrap();
    control.bypass(true).await.unwrap();
    let before = chain.calls().len();
    let mut link = ComputerLink::over(control);
    let held = link
        .control
        .clone()
        .expect("a controller")
        .lock_owned()
        .await;
    link.direct(HostEqOp::Bypass { on: false })
        .expect("a controller");
    tokio::task::yield_now().await;
    let release = tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(100)).await;
        drop(held);
    });
    link.shutdown().await;
    release.await.unwrap();
    let calls = chain.calls();
    assert!(
        !calls[before..]
            .iter()
            .any(|call| matches!(call, ChainCall::Apply(_))),
        "the queued bypass never brought the EQ back: {:?}",
        &calls[before..]
    );
}

/// A speakers change still waiting its turn when the loop quits is dropped too, and a direct TUI
/// serves the speakers' op (refused in words here: no set is fetched).
#[tokio::test]
async fn a_quit_wins_over_a_queued_speakers_change_and_a_direct_tui_answers_the_op() {
    let chain = Arc::new(FakeChain::new());
    let dir = std::env::temp_dir().join(format!("svolder-tui-speakers-{}", std::process::id()));
    let control = EqControl::new(chain.clone(), Box::new(FakeParams::new()), Keep::Memory)
        .with_speakers_dir(&dir);
    let mut link = ComputerLink::over(control);
    link.direct(HostEqOp::Speakers {
        on: Some(true),
        set: None,
        done: true,
    })
    .expect("a controller");
    let answer = tokio::time::timeout(WITHIN, answered(&mut link.answers))
        .await
        .expect("a refusal comes back");
    assert!(
        matches!(&*answer, Answer::Said(why) if why.contains("no set is chosen")),
        "{answer:?}"
    );
    let held = link
        .control
        .clone()
        .expect("a controller")
        .lock_owned()
        .await;
    link.direct(HostEqOp::Speakers {
        on: Some(true),
        set: Some("x".into()),
        done: true,
    })
    .expect("a controller");
    tokio::task::yield_now().await;
    let release = tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(100)).await;
        drop(held);
    });
    link.shutdown().await;
    release.await.unwrap();
    assert!(chain.calls().is_empty(), "{:?}", chain.calls());
    let _ = std::fs::remove_dir_all(&dir);
}

/// A chain whose apply waits at a gate, so a change can be caught while it runs.
struct Gated {
    inner: FakeChain,
    started: Arc<tokio::sync::Notify>,
    gate: Arc<tokio::sync::Notify>,
}

#[async_trait::async_trait]
impl svolder_host::eq::Chain for Gated {
    async fn apply(
        &self,
        request: svolder_host::eq::ApplyRequest,
    ) -> Result<svolder_host::eq::HostEqState, EqFailure> {
        self.started.notify_one();
        self.gate.notified().await;
        self.inner.apply(request).await
    }
    async fn remove(&self) -> Result<(), EqFailure> {
        self.inner.remove().await
    }
    async fn status(&self) -> svolder_host::eq::Status {
        self.inner.status().await
    }
    async fn keep_conf(&self, request: svolder_host::eq::ApplyRequest) -> Result<(), EqFailure> {
        self.inner.keep_conf(request).await
    }
    fn unavailable(&self) -> Option<EqFailure> {
        self.inner.unavailable()
    }
    fn state(&self) -> Option<svolder_host::eq::HostEqState> {
        self.inner.state()
    }
}

fn crossfeed_on() -> HostEqOp {
    HostEqOp::Crossfeed {
        on: Some(true),
        model: None,
        preset: None,
        amount_pct: None,
        crossover_hz: None,
        delay_ms: None,
        done: true,
    }
}

/// A change that is running when the loop quits is finished, not cancelled (the apply is held at
/// a gate when the quit comes), and a crossfeed-on asked after it never plays; the user's EQ edit
/// queued behind it is applied before the shutdown.
#[tokio::test]
async fn a_quit_finishes_the_running_change_and_keeps_the_users_queued_edit() {
    let inner = FakeChain::new();
    let (started, gate) = (
        Arc::new(tokio::sync::Notify::new()),
        Arc::new(tokio::sync::Notify::new()),
    );
    let chain = Arc::new(Gated {
        inner: inner.clone(),
        started: Arc::clone(&started),
        gate: Arc::clone(&gate),
    });
    let control = EqControl::new(chain, Box::new(FakeParams::new()), Keep::Memory);
    let mut link = ComputerLink::over(control);
    // The EQ turns on (its apply waits at the gate), then the user's edit and a crossfeed-on queue.
    link.direct(HostEqOp::Mode { on: true })
        .expect("a controller");
    tokio::time::timeout(WITHIN, started.notified())
        .await
        .expect("the apply began");
    link.direct(gain(1, 3.0)).expect("a controller");
    link.direct(crossfeed_on()).expect("a controller");
    let release = tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(100)).await;
        gate.notify_one();
        // The edit that follows applies again (a point changed while the EQ is on is live).
        tokio::time::sleep(Duration::from_millis(100)).await;
        gate.notify_one();
    });
    link.shutdown().await;
    release.await.unwrap();
    let calls = inner.calls();
    assert!(
        matches!(calls.first(), Some(ChainCall::Apply(request)) if !request.flat),
        "the running apply finished: {calls:?}"
    );
    assert!(
        !calls
            .iter()
            .any(|call| matches!(call, ChainCall::Apply(request) if request.flat)),
        "no crossfeed was turned on after the quit: {calls:?}"
    );
    let state = svolder_host::eq::Chain::state(&inner).expect("a state");
    assert!(
        state.on && !state.crossfeed_on,
        "the EQ stays as the user left it"
    );
    assert!(
        state.filters.iter().any(|filter| filter.g == 3.0)
            || calls.iter().any(|call| matches!(call, ChainCall::KeepConf(r) if r.correction.filters.iter().any(|f| f.g == 3.0))),
        "the user's last edit was kept: {calls:?}"
    );
}

/// A daemon may take longer over a change of the computer EQ than over a quick request (it waits
/// for the sound server): one that lands late is no failure, and one refused late says the
/// daemon's own words.
#[tokio::test]
async fn a_slow_change_of_the_computer_is_waited_for() {
    let (daemon, _path, mut watching) = on_a_daemon().await;
    tokio::time::pause();
    daemon.delays_eq(Duration::from_secs(5));
    eq(&mut watching, HostEqOp::Mode { on: true });
    let early = tokio::time::timeout(
        Duration::from_secs(6),
        answered(&mut watching.computer.answers),
    )
    .await;
    assert!(early.is_err(), "the change landed, and it said {early:?}");

    daemon.refuses_eq("the sink did not appear");
    eq(&mut watching, HostEqOp::Mode { on: true });
    let said = tokio::time::timeout(WITHIN, answered(&mut watching.computer.answers))
        .await
        .expect("a refusal comes back");
    assert_eq!(*said, Answer::Said("the sink did not appear".to_string()));
    tokio::time::resume();
    watching.close().await;
}

/// A change of the computer EQ the daemon is slow over holds the computer's volume and mute back
/// no longer than a quick request is waited for, however long its own answer takes.
#[tokio::test]
async fn a_slow_change_of_the_eq_holds_the_volume_back_no_longer_than_a_quick_request() {
    let (daemon, _path, mut watching) = on_a_daemon().await;
    watching.app.host.fold_daemon(
        svolder_ipc::host::HostView {
            available: true,
            volume: Some(svolder_ipc::host::HostVolume {
                pct: 60,
                muted: false,
                sink: "Simulated sink".into(),
            }),
            ..Default::default()
        },
        std::time::Instant::now(),
    );
    tokio::time::pause();
    daemon.delays_eq(Duration::from_secs(12));
    eq(&mut watching, HostEqOp::Mode { on: true });
    volume(&mut watching, 30);
    volume(&mut watching, 20);
    mute(&mut watching);
    tokio::time::sleep(svolder_ipc::socket::daemon_version::VERSION_WAIT).await;
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert_eq!(
        daemon.host_volume_ops(),
        ["volume 30", "volume 20", "muted true"]
    );
    tokio::time::resume();
    watching.close().await;
}
