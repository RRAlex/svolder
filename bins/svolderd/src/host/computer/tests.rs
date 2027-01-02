// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use std::path::PathBuf;
use std::sync::Mutex as StdMutex;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use svolder_host::eq::HostEqState;
use svolder_host::fake::{FakeChain, FakeParams, FakePlayers, FakeSink, SinkWrite};
use svolder_host::{Sink, SinkState};
use svolder_profiles::tone::apo::{FilterKind, SourceFilter};

use super::super::tests::{pass, settle};
use super::*;
use crate::host::{HostService, Parts, found, loudness_op};
use crate::locks::locked;

/// The sink's name in every test.
const SINK: &str = "Schiit Gungnir 2";

/// A computer over fakes, kept so a test can look at what was written to each.
struct Rig {
    service: HostService,
    sink: FakeSink,
    chain: FakeChain,
    params: FakeParams,
}

/// A scratch directory for a state file, taken away with the test.
struct Dir(PathBuf);

impl Dir {
    fn new() -> Dir {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let path = std::env::temp_dir().join(format!(
            "svolderd-computer-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::SeqCst)
        ));
        std::fs::create_dir_all(&path).expect("a scratch directory");
        Dir(path)
    }

    fn state(&self) -> PathBuf {
        self.0.join("host-eq.toml")
    }
}

impl Drop for Dir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn sink_state(volume: f32) -> SinkState {
    SinkState {
        volume,
        muted: false,
        name: SINK.to_string(),
        target: None,
    }
}

fn computer_over(sink: &FakeSink, chain: &FakeChain, params: &FakeParams, keep: Keep) -> Computer {
    let sink: Arc<dyn Sink> = Arc::new(sink.clone());
    let eq = EqControl::new(Arc::new(chain.clone()), Box::new(params.clone()), keep);
    Computer::new(Ok(sink), Ok(eq))
}

fn parts(computer: Computer) -> Parts {
    Parts {
        connect: found(Arc::new(FakePlayers::new(None))),
        routes: None,
        covers: Arc::new(|_| None),
        helpers: Vec::new(),
        frames: Err("no capture in this test".to_string()),
        computer: Some(Arc::new(computer)),
    }
}

fn rig_keeping(keep: Keep) -> Rig {
    rig_over(FakeChain::new(), keep, false)
}

/// A computer over `chain` and fresh fakes, started as a daemon in a container (or not) starts it.
fn rig_over(chain: FakeChain, keep: Keep, container: bool) -> Rig {
    let (sink, params) = (FakeSink::new(Some(sink_state(0.42))), FakeParams::new());
    let service = HostService::idle();
    let computer = computer_over(&sink, &chain, &params, keep);
    service.run_with_in(parts(computer), container);
    Rig {
        service,
        sink,
        chain,
        params,
    }
}

fn rig() -> Rig {
    rig_keeping(Keep::Memory)
}

impl Rig {
    /// Run a new computer over the same fakes, as a reload that rebuilds it does.
    fn restart(&self, keep: Keep) {
        self.service.run_with(parts(computer_over(
            &self.sink,
            &self.chain,
            &self.params,
            keep,
        )));
    }

    async fn eq(&self, op: HostEqOp) -> Result<(), String> {
        self.service
            .host_eq(op, &[], |_| Vec::new(), |_| async { Ok(()) })
            .await
            .map_err(|refused| refused.to_string())
    }

    /// Whether anything at all was written to the fake sink, chain or `pw-cli`.
    fn wrote(&self) -> bool {
        !self.sink.writes().is_empty()
            || !self.chain.calls().is_empty()
            || !self.params.lines().is_empty()
            || !self.params.sent().is_empty()
    }
}

fn gain(g: f64, done: bool) -> HostEqOp {
    HostEqOp::Set {
        index: 1,
        slot: None,
        kind: None,
        f: None,
        g: Some(g),
        q: None,
        done,
    }
}

#[tokio::test(start_paused = true)]
async fn the_host_view_carries_volume_and_eq() {
    let rig = rig();
    let _watching = rig.service.watching();
    settle().await;

    let view = rig.service.view();
    assert_eq!(
        view.volume,
        Some(HostVolume {
            pct: 42,
            muted: false,
            sink: SINK.to_string()
        })
    );
    let eq = view.eq.expect("the EQ's view");
    assert!(!eq.on);
    assert_eq!(eq.points.len(), 1, "point 1 is always there");
    assert_eq!(eq.max, 16);
    assert_eq!(eq.unavailable, None);
}

#[tokio::test(start_paused = true)]
async fn a_volume_above_100_is_refused() {
    let rig = rig();
    settle().await;
    for pct in [101, 120, 255] {
        let why = rig.service.host_volume(pct).await.unwrap_err();
        assert_eq!(why, "the computer's volume goes up to 100 %");
    }
    assert!(
        rig.sink.writes().is_empty(),
        "a refused write sends nothing"
    );
}

#[tokio::test(start_paused = true)]
async fn a_volume_write_reads_back() {
    let rig = rig();
    let _watching = rig.service.watching();
    settle().await;

    let volume = rig.service.host_volume(30).await.expect("taken");
    assert_eq!(volume.pct, 30);
    assert_eq!(rig.sink.writes(), [SinkWrite::Volume(0.30)]);
    assert_eq!(
        rig.service.view().volume.map(|v| v.pct),
        Some(30),
        "a watcher is told what was read back"
    );
    assert_eq!(rig.service.host_volume(0).await.expect("taken").pct, 0);
    assert_eq!(rig.service.host_volume(100).await.expect("taken").pct, 100);
}

#[tokio::test(start_paused = true)]
async fn a_boosted_sink_reads_as_it_is() {
    let rig = rig();
    rig.sink.set(Some(sink_state(1.2)));
    let _watching = rig.service.watching();
    settle().await;
    assert_eq!(rig.service.view().volume.map(|v| v.pct), Some(120));

    let volume = rig.service.host_volume(100).await.expect("100 is accepted");
    assert_eq!(volume.pct, 100);
    assert_eq!(rig.sink.writes(), [SinkWrite::Volume(1.0)]);
    assert!(rig.service.host_volume(101).await.is_err());
}

#[tokio::test(start_paused = true)]
async fn mute_sets_and_clears() {
    let rig = rig();
    settle().await;
    assert!(rig.service.host_mute(true).await.expect("taken").muted);
    assert!(!rig.service.host_mute(false).await.expect("taken").muted);
    assert_eq!(
        rig.sink.writes(),
        [SinkWrite::Mute(true), SinkWrite::Mute(false)]
    );
}

#[tokio::test(start_paused = true)]
async fn nobody_watching_reads_no_volume() {
    let rig = rig();
    pass(Duration::from_secs(10)).await;
    assert_eq!(rig.sink.reads(), 0);
    assert_eq!(rig.service.view().volume, None);

    let watching = rig.service.watching();
    settle().await;
    assert_eq!(rig.sink.reads(), 1, "the first watcher is read for at once");
    pass(Duration::from_secs(2)).await;
    assert_eq!(rig.sink.reads(), 2, "then every 2 s");
    pass(Duration::from_secs(1)).await;
    assert_eq!(rig.sink.reads(), 2, "and no faster");

    drop(watching);
    settle().await;
    let reads = rig.sink.reads();
    pass(Duration::from_secs(10)).await;
    assert_eq!(rig.sink.reads(), reads, "the last one gone, the reads stop");
    assert_eq!(rig.service.view().volume, None, "and nothing stale is kept");
}

#[tokio::test(start_paused = true)]
async fn two_watchers_see_a_drag_at_most_ten_times_a_second_and_its_end() {
    let rig = rig();
    rig.eq(HostEqOp::Mode { on: true }).await.expect("on");
    settle().await;
    let computer = locked_computer(&rig.service);

    // What the service hands every watcher, counted at the source with the clock it keeps.
    let sent: Arc<StdMutex<Vec<(Instant, EqView)>>> = Arc::default();
    let record = Arc::clone(&sent);
    let mirror = tokio::spawn({
        let computer = Arc::clone(&computer);
        async move {
            computer
                .mirror(move |view| record.lock().unwrap().push((Instant::now(), view)))
                .await;
        }
    });
    // Two watchers of the host view, each counting the views it is woken for.
    let counts: Vec<Arc<AtomicUsize>> = (0..2).map(|_| Arc::default()).collect();
    let ends: Vec<Arc<StdMutex<Option<f64>>>> = (0..2).map(|_| Arc::default()).collect();
    let mut tasks = Vec::new();
    for (count, end) in counts.iter().zip(&ends) {
        let (count, end) = (Arc::clone(count), Arc::clone(end));
        let mut changes = rig.service.changes();
        tasks.push(tokio::spawn(async move {
            while changes.changed().await.is_ok() {
                count.fetch_add(1, Ordering::SeqCst);
                let view = changes.borrow_and_update().clone();
                *end.lock().unwrap() = view.eq.and_then(|eq| eq.points.first().map(|p| p.g));
            }
        }));
    }
    settle().await;
    let started = Instant::now();
    sent.lock().unwrap().clear();
    counts
        .iter()
        .for_each(|count| count.store(0, Ordering::SeqCst));

    // A drag at 100 values a second for 1.5 s, and its end.
    for step in 1..=150u32 {
        let g = f64::from(step) * 0.05;
        rig.eq(gain(g, false)).await.expect("a drag step");
        pass(Duration::from_millis(10)).await;
    }
    rig.eq(gain(8.0, true)).await.expect("the drag ends");
    pass(Duration::from_millis(500)).await;
    let elapsed = started.elapsed();

    let sent = sent.lock().unwrap().clone();
    for pair in sent.windows(2) {
        assert!(
            pair[1].0 - pair[0].0 >= VIEW_EVERY,
            "two views closer than {VIEW_EVERY:?}"
        );
    }
    let allowed = (elapsed.as_millis() / VIEW_EVERY.as_millis()) as usize + 1;
    assert!(
        (5..=allowed).contains(&sent.len()),
        "{} views in {elapsed:?}",
        sent.len()
    );
    assert_eq!(
        sent.last()
            .and_then(|(_, view)| view.points.first())
            .map(|p| p.g),
        Some(8.0),
        "the end of the drag is always sent"
    );
    for (count, end) in counts.iter().zip(&ends) {
        assert!(
            count.load(Ordering::SeqCst) <= allowed,
            "a watcher was woken too often"
        );
        assert_eq!(
            *end.lock().unwrap(),
            Some(8.0),
            "every watcher sees the end"
        );
    }
    mirror.abort();
    tasks.iter().for_each(|task| task.abort());
}

/// The service's computer, as its tasks hold it.
fn locked_computer(service: &HostService) -> Arc<Computer> {
    service.computer().expect("a running computer")
}

#[tokio::test(start_paused = true)]
async fn starting_or_reloading_changes_no_audio() {
    let dir = Dir::new();
    let rig = rig_keeping(Keep::File(dir.state()));
    settle().await;
    let watching = rig.service.watching();
    pass(Duration::from_secs(5)).await;
    drop(watching);
    let _ = rig.service.view_now().await;
    assert!(
        !rig.wrote(),
        "starting and a watcher coming and going write nothing"
    );

    // With the EQ on, a reload that rebuilds the computer and a daemon start write nothing more.
    rig.eq(HostEqOp::Mode { on: true }).await.expect("on");
    rig.eq(gain(3.0, true)).await.expect("a point moved");
    settle().await;
    let (calls, sent, lines) = (
        rig.chain.calls().len(),
        rig.params.sent().len(),
        rig.params.lines().len(),
    );
    let writes = rig.sink.writes().len();
    rig.restart(Keep::File(dir.state()));
    settle().await;
    let watching = rig.service.watching();
    pass(Duration::from_secs(5)).await;
    drop(watching);
    assert_eq!(rig.chain.calls().len(), calls, "the chain was not touched");
    assert_eq!(rig.params.sent().len(), sent);
    assert_eq!(rig.params.lines().len(), lines);
    assert_eq!(rig.sink.writes().len(), writes);
}

/// A computer over fresh fakes (a chain that runs nothing) and the state file in `dir`, started
/// as a daemon in a container (or not) starts it.
fn started(dir: &Dir, container: bool) -> Rig {
    rig_over(FakeChain::new(), Keep::File(dir.state()), container)
}

#[tokio::test(start_paused = true)]
async fn in_a_container_the_chain_is_applied_again_only_when_it_was_on() {
    // Saved as on, no chain running: applied, and the view says on.
    let on = Dir::new();
    save(&on, true);
    let rig = started(&on, true);
    settle().await;
    assert_eq!(rig.chain.calls().len(), 1);
    assert!(rig.service.view().eq.unwrap().on);

    // The host going off and coming back on is a start of the computer side again: a chain that
    // ended with the old one is applied again.
    rig.service.stop();
    let again = started(&on, true);
    settle().await;
    assert_eq!(
        again.chain.calls().len(),
        1,
        "applied again after the toggle"
    );
    assert!(again.service.view().eq.unwrap().on);

    // Saved as off, or never saved: nothing.
    let off = Dir::new();
    save(&off, false);
    let saved_off = started(&off, true);
    let fresh = self::rig();
    settle().await;
    assert!(saved_off.chain.calls().is_empty() && fresh.chain.calls().is_empty());
    assert!(fresh.params.sent().is_empty());
}

/// The log says a start that failed is tried again only when it is: with nothing here to run a
/// chain, nothing is.
#[tokio::test(start_paused = true)]
async fn in_a_container_the_log_promises_another_try_only_when_one_comes() {
    for (can_run, promised) in [(true, true), (false, false)] {
        let dir = Dir::new();
        save(&dir, true);
        let chain = FakeChain::with_state(HostEqState::load(&dir.state()).unwrap().unwrap());
        chain.die();
        let failure = Some(svolder_host::eq::EqFailure {
            what: "PipeWire is not there".into(),
            next: "Install it".into(),
        });
        match can_run {
            true => chain.fails_to_start(failure),
            false => chain.refuse(failure),
        }
        let sink = FakeSink::new(Some(sink_state(0.42)));
        let computer = computer_over(&sink, &chain, &FakeParams::new(), Keep::File(dir.state()));
        let service = HostService::idle();
        crate::log::hold_lines();
        service.run_with_in(parts(computer), true);
        settle().await;
        pass(Duration::from_millis(200)).await;
        let said = crate::log::held_lines();
        let said = said.iter().map(|(_, line)| line.as_str());
        let said: Vec<&str> = said.filter(|line| line.contains("not applied")).collect();
        assert_eq!(said.len(), 1, "{said:?}");
        assert!(said[0].contains("PipeWire is not there"), "{said:?}");
        assert_eq!(said[0].contains("trying again"), promised, "{said:?}");
        assert_eq!(service.view().eq.unwrap().on, promised);
    }
}

/// The container came up before its sound did: the start's apply fails, and the EQ the state says
/// is on comes back by itself once a try takes, unless it is turned off meanwhile.
#[tokio::test(start_paused = true)]
async fn in_a_container_a_start_whose_apply_fails_is_tried_again_until_it_takes() {
    for turned_off in [false, true] {
        let dir = Dir::new();
        save(&dir, true);
        let (sink, chain, params) = (
            FakeSink::new(Some(sink_state(0.42))),
            FakeChain::with_state(HostEqState::load(&dir.state()).unwrap().unwrap()),
            FakeParams::new(),
        );
        // The container's chain ended with the last one.
        chain.die();
        chain.fails_to_start(Some(svolder_host::eq::EqFailure {
            what: "the sink did not appear".into(),
            next: "Check that PipeWire is running".into(),
        }));
        let service = HostService::idle();
        let computer = computer_over(&sink, &chain, &params, Keep::File(dir.state()));
        service.run_with_in(parts(computer), true);
        let rig = Rig {
            service,
            sink,
            chain,
            params,
        };
        settle().await;
        pass(Duration::from_millis(200)).await;
        let eq = rig.service.view().eq.unwrap();
        assert!(eq.on && !eq.live, "{:?}", eq.note);
        let note = eq.note.unwrap_or_default();
        assert!(note.contains("trying again in 1 s"), "{note}");
        if turned_off {
            rig.eq(HostEqOp::Mode { on: false }).await.expect("off");
        }
        rig.chain.fails_to_start(None);
        // Two seconds of the controller's own ticks.
        for _ in 0..40 {
            pass(Duration::from_millis(50)).await;
        }
        let eq = rig.service.view().eq.unwrap();
        assert_eq!(
            (eq.on, eq.live),
            (!turned_off, !turned_off),
            "{:?}",
            eq.note
        );
        assert!(!eq.note.is_some_and(|note| note.contains("trying again")));
        let applies = (rig.chain.calls().iter())
            .filter(|call| matches!(call, svolder_host::fake::ChainCall::Apply(_)))
            .count();
        assert_eq!(applies, if turned_off { 1 } else { 2 });
        let saved = HostEqState::load(&dir.state()).unwrap().unwrap();
        assert_eq!(saved.on, !turned_off);
    }
}

#[tokio::test(start_paused = true)]
async fn outside_a_container_the_same_toggle_applies_nothing_and_the_view_says_off() {
    let on = Dir::new();
    save(&on, true);
    for _ in 0..2 {
        let rig = started(&on, false);
        settle().await;
        assert!(!rig.wrote(), "nothing is applied");
        assert!(
            !rig.service.view().eq.unwrap().on,
            "the view never says on while no chain runs"
        );
    }
}

#[tokio::test(start_paused = true)]
async fn a_second_watcher_joining_or_leaving_reads_nothing_more() {
    let rig = rig();
    let first = rig.service.watching();
    settle().await;
    assert_eq!(rig.sink.reads(), 1);
    let second = rig.service.watching();
    settle().await;
    drop(first);
    settle().await;
    assert_eq!(rig.sink.reads(), 1, "only 0 to n reads at once");
    drop(second);
}

#[tokio::test(start_paused = true)]
async fn volume_writes_are_coalesced_to_the_newest_value_at_most_ten_a_second() {
    let rig = rig();
    let service = Arc::new(rig.service);
    let mut tasks = Vec::new();
    for step in 0..20u8 {
        let service = Arc::clone(&service);
        tasks.push(tokio::spawn(async move {
            service.host_volume(5 + step * 4).await
        }));
        pass(Duration::from_millis(10)).await;
    }
    for task in tasks {
        task.await.unwrap().expect("answered");
    }
    let writes = rig.sink.writes();
    assert!(writes.len() <= 4, "{writes:?}");
    assert_eq!(
        writes.last(),
        Some(&SinkWrite::Volume(0.81)),
        "the last value is written"
    );
}

/// The built-in presets of the profile `mesh-eq-5`.
fn mesh_presets() -> Vec<Preset> {
    let eq = svolder_profiles::Registry::builtin()
        .unwrap()
        .get("mesh-eq-5")
        .unwrap()
        .eq
        .clone()
        .unwrap();
    preset::builtins(&eq)
}

/// Several devices play the preset: the refusal names all of them and a yes flattens all.
#[tokio::test(start_paused = true)]
async fn several_holders_are_all_named_and_all_flattened() {
    let rig = rig();
    let presets = mesh_presets();
    let holders = |_: &str| vec!["amp".to_string(), "dac".to_string()];
    let ask = |confirm| HostEqOp::Preset {
        name: "Warm".into(),
        device: None,
        confirm,
    };
    let refused = rig
        .service
        .host_eq(ask(false), &presets, holders, |_| async { Ok(()) })
        .await
        .unwrap_err();
    assert_eq!(
        refused,
        EqRefusal::Both {
            name: "Warm".into(),
            devices: vec!["amp".into(), "dac".into()],
        }
    );
    assert_eq!(
        refused.to_string(),
        "Warm is on the amp and the dac too: the correction would play twice"
    );
    let flattened: Arc<StdMutex<Vec<String>>> = Arc::default();
    let record = Arc::clone(&flattened);
    rig.service
        .host_eq(ask(true), &presets, holders, move |names| async move {
            record.lock().unwrap().extend(names);
            Ok(())
        })
        .await
        .expect("applied");
    assert_eq!(*flattened.lock().unwrap(), ["amp", "dac"]);
}

/// A reload where no session bus answers (a container) finishes the following task each time;
/// it is started again alone. The computer, its chain and its view stay as they are: nothing is
/// removed or applied, and the host view does not change.
#[tokio::test(start_paused = true)]
async fn a_reload_with_no_session_bus_keeps_the_computer_and_its_chain() {
    let rig = rig();
    let mut absent = parts(computer_over(
        &rig.sink,
        &rig.chain,
        &rig.params,
        Keep::Memory,
    ));
    absent.connect = Arc::new(|| Box::pin(async { Err(crate::host::NoBus::Absent) }));
    rig.service.run_with_in(absent, true);
    locked(&rig.service.running).wanted = Some((true, crate::host::HostMode::Real));
    settle().await;
    rig.eq(HostEqOp::Mode { on: true }).await.expect("on");
    settle().await;
    let applied = rig.chain.calls().len();
    assert_eq!(applied, 1);
    let computer = rig.service.computer().expect("a computer");
    let mut view = rig.service.shared.view.subscribe();
    view.mark_unchanged();
    for _ in 0..3 {
        rig.service.reconfigure(
            &svolder_ipc::config::HostConfig::default(),
            crate::host::HostMode::Real,
        );
        settle().await;
    }
    assert_eq!(rig.chain.calls().len(), applied, "no remove, no apply");
    assert!(
        Arc::ptr_eq(&computer, &rig.service.computer().unwrap()),
        "the same computer keeps running"
    );
    assert!(!view.has_changed().unwrap(), "the host view never dropped");
    assert!(rig.service.view().eq.is_some_and(|eq| eq.on));
}

/// A yes to the question flattens the devices first; a computer that then refuses the preset
/// says the devices were flattened, so the caller knows what to put back.
#[tokio::test(start_paused = true)]
async fn a_refusal_after_the_flattening_says_the_devices_were_flattened() {
    let rig = rig();
    let presets = mesh_presets();
    let holders = |_: &str| vec!["dac".to_string()];
    rig.chain.refuse(Some(svolder_host::eq::EqFailure {
        what: "the chain would not start".into(),
        next: "Try again".into(),
    }));
    let ask = |confirm| HostEqOp::Preset {
        name: "Warm".into(),
        device: None,
        confirm,
    };
    let why = rig
        .service
        .host_eq(ask(true), &presets, holders, |_| async { Ok(()) })
        .await
        .unwrap_err()
        .to_string();
    assert!(why.contains("the chain would not start"), "{why}");
    assert!(why.contains("The dac was flattened"), "{why}");
    assert!(why.contains("svolder eq load Warm"), "{why}");
    // With no device to flatten the refusal is the controller's alone.
    let why = rig
        .service
        .host_eq(
            ask(true),
            &presets,
            |_: &str| Vec::new(),
            |_| async { Ok(()) },
        )
        .await
        .unwrap_err()
        .to_string();
    assert!(!why.contains("flattened"), "{why}");
}

/// A saved state with one point, as on or off.
fn save(dir: &Dir, on: bool) {
    HostEqState {
        on,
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
    .save(&dir.state())
    .expect("the state is saved");
}

#[tokio::test(start_paused = true)]
async fn no_tool_says_what_is_missing_in_the_view() {
    let sink: Result<Arc<dyn Sink>, String> = Err("no wpctl on this computer".to_string());
    let service = HostService::idle();
    service.run_with(parts(Computer::new(
        sink,
        Err("no pw-cli on this computer".to_string()),
    )));
    settle().await;
    let eq = service.view_now().await.eq.expect("a view");
    assert_eq!(
        eq.unavailable.as_deref(),
        Some("computer controls unavailable: no pw-cli on this computer")
    );
    assert_eq!(
        service.host_volume(10).await.unwrap_err(),
        "computer controls unavailable: no wpctl on this computer"
    );
    assert_eq!(
        service
            .host_eq(
                HostEqOp::Mode { on: true },
                &[],
                |_| Vec::new(),
                |_| async { Ok(()) }
            )
            .await
            .unwrap_err()
            .to_string(),
        "computer controls unavailable: no pw-cli on this computer"
    );
}

#[tokio::test(start_paused = true)]
async fn an_unknown_chain_status_keeps_the_state_and_says_it_is_unknown() {
    let dir = Dir::new();
    save(&dir, true);
    let state = HostEqState::load(&dir.state()).unwrap().unwrap();
    let chain = FakeChain::with_state(state);
    chain.cannot_tell(true);
    let keep = Keep::File(dir.state());
    let Rig { service, chain, .. } = rig_over(chain, keep, true);
    settle().await;
    let eq = service.view().eq.unwrap();
    assert!(eq.on && eq.running_unknown, "{eq:?}");
    assert!(
        chain.calls().is_empty(),
        "nothing is applied over a chain that may run"
    );
}

#[tokio::test(start_paused = true)]
async fn the_newest_volume_is_written_though_its_requester_goes_away() {
    let rig = rig();
    let service = Arc::new(rig.service);
    let first = service.host_volume(10).await;
    assert!(first.is_ok());
    let asking = {
        let service = Arc::clone(&service);
        tokio::spawn(async move { service.host_volume(70).await })
    };
    settle().await;
    asking.abort();
    pass(Duration::from_millis(300)).await;
    assert_eq!(rig.sink.writes().last(), Some(&SinkWrite::Volume(0.70)));
}

#[tokio::test(start_paused = true)]
async fn a_mute_is_written_though_its_requester_goes_away() {
    let rig = rig();
    let service = Arc::new(rig.service);
    settle().await;
    rig.sink.hold_mutes(true);
    let asking = {
        let service = Arc::clone(&service);
        tokio::spawn(async move { service.host_mute(true).await })
    };
    settle().await;
    asking.abort();
    settle().await;
    rig.sink.hold_mutes(false);
    settle().await;
    assert_eq!(rig.sink.writes().last(), Some(&SinkWrite::Mute(true)));
    assert!(rig.sink.state().unwrap().muted);
}

#[tokio::test(start_paused = true)]
async fn a_change_by_the_eq_switch_is_made_whole_though_its_session_ends() {
    let rig = rig();
    settle().await;
    let switch = rig.service.eq_switch();
    rig.chain.hold_applies(true);
    let asking = tokio::spawn(async move { switch.change(HostEqOp::Mode { on: true }).await });
    settle().await;
    assert_eq!(rig.chain.calls().len(), 1, "the apply is under way");
    asking.abort();
    settle().await;
    rig.chain.hold_applies(false);
    settle().await;
    assert!(rig.service.eq_now().unwrap().on);
    assert!(svolder_host::eq::Chain::state(&rig.chain).is_some_and(|state| state.on));
}

#[tokio::test(start_paused = true)]
async fn a_mute_makes_a_later_volume_answer_read_the_sink_again() {
    let rig = rig();
    assert!(!rig.service.host_volume(20).await.unwrap().muted);
    rig.service.host_mute(true).await.unwrap();
    let volume = rig.service.host_volume(20).await.unwrap();
    assert!(volume.muted, "an answer never reports a stale mute");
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

#[tokio::test(start_paused = true)]
async fn a_crossfeed_op_changes_the_chain_and_the_host_view() {
    let rig = rig();
    let _watching = rig.service.watching();
    settle().await;
    rig.eq(crossfeed_on()).await.expect("crossfeed on");
    settle().await;
    let eq = rig.service.view().eq.expect("the EQ's view");
    let crossfeed = eq.crossfeed.expect("the crossfeed's view");
    assert!(
        crossfeed.on && !eq.on,
        "crossfeed alone: the EQ's switch stays off"
    );
    assert!(
        rig.chain.calls().iter().any(
            |call| matches!(call, svolder_host::fake::ChainCall::Apply(request) if request.flat)
        ),
        "a flat chain was applied"
    );
    // A value change comes through the same op, and a change that names nothing is refused.
    rig.eq(HostEqOp::Crossfeed {
        on: None,
        model: Some("meier".into()),
        preset: None,
        amount_pct: None,
        crossover_hz: None,
        delay_ms: None,
        done: true,
    })
    .await
    .expect("a model");
    settle().await;
    pass(Duration::from_secs(1)).await;
    assert_eq!(
        rig.service.view().eq.unwrap().crossfeed.unwrap().model,
        "meier"
    );
    let why = rig
        .eq(HostEqOp::Crossfeed {
            on: None,
            model: None,
            preset: None,
            amount_pct: None,
            crossover_hz: None,
            delay_ms: None,
            done: true,
        })
        .await
        .unwrap_err();
    assert!(why.contains("names nothing"), "{why}");
}

fn speakers_op(on: Option<bool>, set: Option<&str>) -> HostEqOp {
    HostEqOp::Speakers {
        on,
        set: set.map(str::to_string),
        done: true,
    }
}

#[tokio::test(start_paused = true)]
async fn a_speakers_op_reaches_the_controller_and_is_refused_where_it_cannot_serve_them() {
    // No store: the op is refused in words, the view has no speakers, nothing is written.
    let rig = rig();
    let _first = rig.service.watching();
    settle().await;
    let why = rig.eq(speakers_op(Some(true), None)).await.unwrap_err();
    assert!(why.contains("not available"), "{why}");
    assert!(rig.service.view().eq.unwrap().speakers.is_none());
    assert!(!rig.wrote());

    // A store with no set in it: the view carries the speakers, and the op's refusals are the
    // controller's own words.
    let dir = Dir::new();
    let (sink, chain, params) = (
        FakeSink::new(Some(sink_state(0.42))),
        FakeChain::new(),
        FakeParams::new(),
    );
    let sink_arc: Arc<dyn Sink> = Arc::new(sink.clone());
    let eq = EqControl::new(
        Arc::new(chain.clone()),
        Box::new(params.clone()),
        Keep::Memory,
    )
    .with_speakers_dir(&dir.0.join("speakers"));
    let service = HostService::idle();
    service.run_with(parts(Computer::new(Ok(sink_arc), Ok(eq))));
    let _watching = service.watching();
    settle().await;
    let view = service
        .view()
        .eq
        .unwrap()
        .speakers
        .expect("the speakers' view");
    assert!(!view.on && view.sets.is_empty());
    let ask = |op| async {
        service
            .host_eq(op, &[], |_| Vec::new(), |_| async { Ok(()) })
            .await
            .map_err(|refused| refused.to_string())
    };
    let why = ask(speakers_op(Some(true), None)).await.unwrap_err();
    assert!(why.contains("no set is chosen"), "{why}");
    let why = ask(speakers_op(None, Some("nope"))).await.unwrap_err();
    assert!(why.contains("nope"), "{why}");
    let why = ask(speakers_op(None, None)).await.unwrap_err();
    assert!(why.contains("names nothing"), "{why}");
    assert!(chain.calls().is_empty(), "a refusal changes nothing");
}

/// A state that says the crossfeed plays, as a run that did not stop leaves it.
fn save_crossfeed_on(dir: &Dir, flat: bool) -> HostEqState {
    let state = HostEqState {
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
        crossfeed: Some(svolder_host::eq::CrossfeedSettings::default()),
        crossfeed_on: true,
        flat,
        ..HostEqState::blank()
    };
    state.save(&dir.state()).expect("the state is saved");
    state
}

#[tokio::test(start_paused = true)]
async fn the_start_turns_a_crossfeed_found_on_off_and_removes_a_chain_that_ran_for_it() {
    for flat in [true, false] {
        let dir = Dir::new();
        let state = save_crossfeed_on(&dir, flat);
        let chain = FakeChain::with_state(state);
        let keep = Keep::File(dir.state());
        let Rig { service, chain, .. } = rig_over(chain, keep, false);
        settle().await;
        let crossfeed = service.view().eq.unwrap().crossfeed.unwrap();
        assert!(!crossfeed.on, "never on after a start (flat: {flat})");
        assert_eq!(crossfeed.off_reason.as_deref(), Some("restart"));
        let calls = chain.calls();
        match flat {
            true => assert!(calls.contains(&svolder_host::fake::ChainCall::Remove)),
            false => assert!(
                calls.iter().any(|call| matches!(call, svolder_host::fake::ChainCall::Apply(request) if request.crossfeed.is_none() && !request.flat)),
                "{calls:?}"
            ),
        }
        let saved = HostEqState::load(&dir.state()).unwrap().unwrap();
        assert!(!saved.crossfeed_on && !saved.flat);
        assert!(saved.crossfeed.is_some(), "the settings stay");
    }
}

#[tokio::test(start_paused = true)]
async fn a_stop_turns_the_crossfeed_off_and_removes_a_chain_that_ran_for_it() {
    let dir = Dir::new();
    let rig = rig_keeping(Keep::File(dir.state()));
    settle().await;
    rig.eq(crossfeed_on()).await.expect("crossfeed on");
    assert!(
        HostEqState::load(&dir.state())
            .unwrap()
            .unwrap()
            .crossfeed_on
    );
    rig.service.shutdown().await;
    assert_eq!(
        rig.chain.calls().last(),
        Some(&svolder_host::fake::ChainCall::Remove),
        "the chain that ran for crossfeed alone is removed"
    );
    let saved = HostEqState::load(&dir.state()).unwrap().unwrap();
    assert!(!saved.crossfeed_on && !saved.flat && !saved.on);
}

#[tokio::test(start_paused = true)]
async fn a_reload_that_ends_the_computer_side_turns_the_crossfeed_off_too() {
    let dir = Dir::new();
    let rig = rig_keeping(Keep::File(dir.state()));
    settle().await;
    rig.eq(crossfeed_on()).await.expect("crossfeed on");
    rig.restart(Keep::File(dir.state()));
    settle().await;
    pass(Duration::from_secs(2)).await;
    assert!(
        rig.chain
            .calls()
            .contains(&svolder_host::fake::ChainCall::Remove),
        "the old computer's chain was taken away"
    );
    assert!(
        !HostEqState::load(&dir.state())
            .unwrap()
            .unwrap()
            .crossfeed_on
    );
}

#[tokio::test(start_paused = true)]
async fn in_a_container_a_crash_with_crossfeed_on_applies_the_eq_again_with_it_off() {
    let dir = Dir::new();
    let mut state = save_crossfeed_on(&dir, false);
    // The container's chain died with the crash.
    state.on = false;
    let chain = FakeChain::with_state(state);
    let keep = Keep::File(dir.state());
    let Rig { service, chain, .. } = rig_over(chain, keep, true);
    settle().await;
    let calls = chain.calls();
    assert!(
        calls.iter().any(|call| matches!(call, svolder_host::fake::ChainCall::Apply(request) if request.crossfeed.is_none() && !request.flat)),
        "{calls:?}"
    );
    let eq = service.view().eq.unwrap();
    assert!(
        eq.on && !eq.crossfeed.unwrap().on,
        "the EQ plays again, the crossfeed does not"
    );
    let saved = HostEqState::load(&dir.state()).unwrap().unwrap();
    assert!(saved.on && !saved.crossfeed_on);
}

/// A volume write hands the controller's loudness the reading it got back without waiting for the
/// controller (held here, as a tick holds it through a `pw-dump`), and the next tick follows it
/// before any look reads the graph.
#[tokio::test]
async fn a_volume_write_hands_the_loudness_its_reading_without_the_controllers_lock() {
    let sink = FakeSink::new(Some(sink_state(0.5)));
    let chain = FakeChain::new();
    let params = FakeParams::new();
    params.with_loudness_ports();
    params.level_from(&sink);
    let computer = computer_over(&sink, &chain, &params, Keep::Memory);
    computer
        .eq_op(
            HostEqOp::Loudness {
                on: Some(true),
                strength_pct: None,
                reference_pct: None,
                reference_now: None,
                done: true,
            },
            &[],
            |_| Vec::new(),
            |_| async { Ok(()) },
        )
        .await
        .unwrap();
    let control = computer.control().unwrap().clone();
    for _ in 0..30 {
        control.lock().await.tick().await;
    }
    let volume = |computer: &Computer| computer.eq_view().loudness.unwrap().volume_pct;
    assert_eq!(volume(&computer), Some(50.0), "the look's reading");
    {
        let _held = control.lock().await;
        tokio::time::timeout(Duration::from_secs(5), computer.set_volume(25))
            .await
            .expect("the write does not wait for the controller")
            .unwrap();
    }
    let reads = params.reads();
    control.lock().await.tick().await;
    assert_eq!(params.reads(), reads, "no look on that tick");
    assert_eq!(volume(&computer), Some(25.0), "the write's reading");
}

/// The switch the MQTT bridge holds writes the loudness as a finished change: the strength is
/// snapped (37 to 35) and the state file holds a `[loudness]` table with it.
#[tokio::test(start_paused = true)]
async fn the_bridges_loudness_write_is_kept_in_the_state_file() {
    let dir = Dir::new();
    save(&dir, false);
    let rig = rig_keeping(Keep::File(dir.state()));
    settle().await;
    rig.service
        .eq_switch()
        .change(loudness_op(Some(true), Some(37.0)))
        .await
        .expect("the loudness write");
    let text = std::fs::read_to_string(dir.state()).expect("the state file was written");
    assert!(
        text.contains("[loudness]"),
        "no [loudness] table in:\n{text}"
    );
    assert!(text.contains("on = true"), "{text}");
    assert!(text.contains("strength_pct = 35"), "{text}");
}

/// The door a scene reaches the computer through: its part as it plays now, and the part put back
/// as one change, judged by the controller's own view.
#[tokio::test(start_paused = true)]
async fn the_door_takes_the_computer_part_and_puts_it_back() {
    let rig = rig();
    settle().await;
    assert_eq!(rig.eq(HostEqOp::Mode { on: true }).await, Ok(()));
    assert_eq!(rig.eq(gain(3.0, true)).await, Ok(()));
    let saved = rig.service.scene_part().await.expect("the computer's part");
    assert!(saved.eq_on);
    assert_eq!(saved.filters[0].g, 3.0);

    assert_eq!(rig.eq(gain(-4.0, true)).await, Ok(()));
    let view = rig.service.scene_eq().expect("the computer is there");
    assert!(
        !saved.matches(&view),
        "the moved point is not the saved part"
    );

    let recalled = rig.service.scene_recall(saved.clone(), None).await;
    assert_eq!(recalled.map(|r| r.notes).ok(), Some(Vec::new()));
    let view = rig.service.scene_eq().expect("the computer is there");
    assert!(saved.matches(&view), "recalled: {view:?}");
}

/// With no computer behind the service the door says so, and no scene counts the computer.
#[tokio::test(start_paused = true)]
async fn the_door_says_why_there_is_no_computer() {
    let service = HostService::idle();
    assert_eq!(service.scene_eq(), None);
    let why = service.scene_part().await.unwrap_err();
    assert!(crate::host::is_unavailable(&why), "{why}");
    let part = svolder_host::eq::ComputerPart {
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
        tube_on: false,
        tube: None,
    };
    let refusal = service.scene_recall(part, None).await.unwrap_err();
    assert!(
        crate::host::is_unavailable(&refusal.words),
        "{}",
        refusal.words
    );
    assert!(!refusal.changed);
}

/// A part the controller refuses before it changes anything is refused in its words and says the
/// computer is as it was.
#[tokio::test(start_paused = true)]
async fn the_door_says_a_refused_part_changed_nothing() {
    let rig = rig();
    settle().await;
    let mut part = rig.service.scene_part().await.expect("the computer's part");
    part.eq_on = true;
    part.filters = vec![
        SourceFilter {
            kind: FilterKind::Peaking,
            f: 100.0,
            g: 2.0,
            q: 1.0,
        };
        17
    ];
    let refusal = rig.service.scene_recall(part, None).await.unwrap_err();
    assert!(refusal.words.contains("16"), "{}", refusal.words);
    assert!(!refusal.changed, "refused before anything changed");
    assert!(!rig.service.scene_eq().expect("the computer").on);
}

/// Ask for `work` now, so that it takes its place in the controller's line, and carry it on in a
/// task.
async fn in_line<T: Send + 'static>(
    work: impl std::future::Future<Output = T> + Send + 'static,
) -> tokio::task::JoinHandle<T> {
    let mut work = Box::pin(work);
    assert!(futures::poll!(work.as_mut()).is_pending());
    tokio::spawn(work)
}

fn tube(change: TubeChange) -> HostEqOp {
    HostEqOp::Tube { change }
}

fn amount(db: f64) -> HostEqOp {
    tube(TubeChange::Knobs {
        values: [("amount".to_string(), db)].into(),
    })
}

/// A rig whose tube stage is being turned on, which holds the controller's line until the chain's
/// apply is let go.
async fn line_held() -> Arc<Rig> {
    let rig = Arc::new(rig());
    rig.params.with_tube_ports();
    rig.chain.hold_applies(true);
    settle().await;
    let asking = Arc::clone(&rig);
    in_line(async move { asking.eq(tube(TubeChange::On)).await }).await;
    settle().await;
    rig
}

/// A judged change is looked at when its turn comes, under the lock it is made under: an off that
/// stood before it in the line is seen, and what is not what was judged is not made.
#[tokio::test(start_paused = true)]
async fn a_judged_change_is_made_only_on_what_was_judged() {
    let rig = line_held().await;
    let asking = Arc::clone(&rig);
    let off = in_line(async move { asking.eq(tube(TubeChange::Off)).await }).await;
    let asking = Arc::clone(&rig);
    let louder = in_line(async move {
        let still: Still = Arc::new(|now| now.view.tube.on && now.quieted == 0);
        asking.service.host_eq_if(amount(6.0), still).await
    })
    .await;
    rig.chain.hold_applies(false);
    settle().await;
    off.await.expect("the off ended").expect("the off");
    let found = louder.await.expect("the change ended").unwrap_err();
    assert!(!found.view.tube.on, "the off is seen");
    assert_eq!(found.quieted, 1);
    let amount_db = |view: EqView| view.tube.settings.knobs().amount_db;
    assert_eq!(amount_db(rig.service.eq_now().unwrap()), 0.0);
    // the same change on what it was judged on
    let still: Still = Arc::new(|now| !now.view.tube.on && now.quieted == 1);
    let made = rig.service.host_eq_if(amount(6.0), still).await;
    assert!(matches!(made, Ok(Ok(()))), "{made:?}");
    assert_eq!(amount_db(rig.service.eq_now().unwrap()), 6.0);
}

/// What asks for less is counted, also when it finds nothing left to turn off; what asks for more
/// is not.
#[tokio::test(start_paused = true)]
async fn what_asks_for_less_is_counted() {
    let rig = rig();
    rig.params.with_tube_ports();
    settle().await;
    let bypass = |on| HostEqOp::Bypass { on };
    for (op, count) in [
        (tube(TubeChange::Off), 1),
        (tube(TubeChange::On), 1),
        (amount(6.0), 1),
        (amount(6.0), 1),
        (amount(3.0), 2),
        (bypass(true), 3),
        (bypass(true), 4),
        (bypass(false), 4),
        (tube(TubeChange::Off), 5),
    ] {
        let what = format!("{op:?}");
        assert_eq!(rig.eq(op).await, Ok(()), "{what}");
        let now = rig.service.eq_in_turn().await.expect("a computer");
        assert_eq!(now.quieted, count, "{what}");
    }
    // a scene that turns the stage off counts too
    let calm = rig.service.scene_part().await.expect("the computer's part");
    assert_eq!(rig.eq(tube(TubeChange::On)).await, Ok(()));
    rig.service
        .scene_recall(calm, None)
        .await
        .expect("recalled");
    let now = rig.service.eq_in_turn().await.expect("a computer");
    assert!(!now.view.tube.on);
    assert_eq!(now.quieted, 6);
}

/// Headphones at 10 % that become the default output as soon as another one was read are never
/// turned to where that one stood: a step down asked nothing before it and is over by then, and a
/// step up turns them by itself alone.
#[tokio::test(start_paused = true)]
async fn a_step_never_carries_one_outputs_level_to_another() {
    for (pct, from, left) in [(79, 80, 0.10), (81, 80, 0.11)] {
        let rig = rig();
        rig.sink.set(Some(sink_state(0.80)));
        settle().await;
        rig.sink.swap_after_read(sink_state(0.10));
        let ask = VolumeAsk::new(pct, Some(from));
        rig.service.host_volume(ask).await.expect("taken");
        assert_eq!(rig.sink.state().map(|state| state.volume), Some(left));
    }
}

/// A step down goes out while the sink gives no reading, and once more when a first write is not
/// taken; a step up does neither.
#[tokio::test(start_paused = true)]
async fn a_step_down_is_written_without_a_reading_and_tried_twice() {
    let rig = rig();
    rig.sink.set(Some(sink_state(0.50)));
    settle().await;
    rig.sink.refuse_steps(1);
    let down = VolumeAsk::new(45, Some(50));
    assert_eq!(rig.service.host_volume(down).await.expect("taken").pct, 45);
    rig.sink.refuse_steps(1);
    let up = VolumeAsk::new(50, Some(45));
    assert!(rig.service.host_volume(up).await.is_err());
    assert_eq!(rig.sink.state().map(|state| state.volume), Some(0.45));
}

/// What waits for one write: steps one way in one, a step down after one up by itself, and a level
/// with the steps after it counted in.
#[test]
fn what_waits_is_written_in_turn() {
    use VolumeAsk::{Level, Step};
    assert_eq!(in_turn(&[Step(2), Step(0), Step(3)]), [Step(5)]);
    assert_eq!(in_turn(&[Step(5), Step(-3), Step(-1)]), [Step(5), Step(-4)]);
    assert_eq!(in_turn(&[Level(98), Step(5), Step(-3)]), [Level(97)]);
    assert_eq!(in_turn(&[Level(2), Step(-5), Step(1)]), [Level(1)]);
    assert_eq!(in_turn(&[Step(0)]), []);
}
