// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Requests of several steps whose caller goes away half way, as a web page that is closed does:
//! each is carried out to its end all the same, so the devices, the computer, the file and the
//! memory never keep half of it.

use svolder_host::eq::{ApplyRequest, Chain, EqFailure, HostEqState, Status};
use svolder_ipc::HostEqOp;
use tokio::sync::{Notify, Semaphore};

use super::*;

/// The fake chain, whose apply waits until it is let go.
struct HeldChain {
    inner: FakeChain,
    entered: Arc<Notify>,
    gate: Arc<Semaphore>,
}

#[async_trait::async_trait]
impl Chain for HeldChain {
    async fn apply(&self, request: ApplyRequest) -> Result<HostEqState, EqFailure> {
        self.entered.notify_one();
        self.gate
            .acquire()
            .await
            .expect("the gate is open")
            .forget();
        self.inner.apply(request).await
    }

    async fn remove(&self) -> Result<(), EqFailure> {
        self.inner.remove().await
    }

    async fn status(&self) -> Status {
        self.inner.status().await
    }

    async fn keep_conf(&self, request: ApplyRequest) -> Result<(), EqFailure> {
        self.inner.keep_conf(request).await
    }

    fn unavailable(&self) -> Option<EqFailure> {
        self.inner.unavailable()
    }

    fn state(&self) -> Option<HostEqState> {
        self.inner.state()
    }
}

/// Wait up to five seconds for `done`, and say whether it came to hold.
async fn soon(done: impl Fn() -> bool) -> bool {
    for _ in 0..500 {
        if done() {
            return true;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    done()
}

/// `request` sent from a task of its own, as a web page's handler sends it.
fn sent(rig: &Rig, request: Request) -> tokio::task::JoinHandle<Response> {
    let daemon = Arc::clone(&rig.daemon);
    tokio::spawn(async move { daemon.handle_from(Origin::Web, request).await })
}

/// A recall whose page is closed while the computer's chain starts ends as one that was waited
/// for: the EQ is on with the scene's points, which the chain runs, and the device has its part.
#[tokio::test]
async fn a_recall_goes_on_when_its_caller_leaves() {
    let rig = Rig::new(vec![stand("bifrost3", "Desk DAC", BIFROST, &[])], true, "").await;
    let desk = &rig.stands[0];
    let (entered, gate) = (Arc::new(Notify::new()), Arc::new(Semaphore::new(0)));
    rig.daemon.host().run_with_eq(
        HeldChain {
            inner: rig.chain.clone(),
            entered: Arc::clone(&entered),
            gate: Arc::clone(&gate),
        },
        rig.params.clone(),
    );
    rig.add(&[scene(
        "Desk",
        Some(computer_part("Mine", vec![pk(100.0, 2.0, 1.0)], -2.0)),
        vec![part(desk, None, &[("input", desk.other("input"))])],
    )])
    .await;
    let recall = sent(
        &rig,
        Request::Scene {
            op: SceneOp::Recall {
                name: "Desk".into(),
                confirm: false,
            },
        },
    );
    tokio::time::timeout(Duration::from_secs(5), entered.notified())
        .await
        .expect("the chain is being started");
    recall.abort();
    let _ = recall.await;
    gate.add_permits(100);

    assert!(
        soon(|| rig.eq().on && rig.eq().preset.as_deref() == Some("Mine")).await,
        "the computer kept half of the scene: the EQ is on: {}, with {:?}",
        rig.eq().on,
        rig.eq().preset
    );
    assert!(
        rig.chain.state().is_some_and(|state| state.on),
        "the chain runs"
    );
    assert_eq!(desk.raw("input"), Some(desk.other("input")));
    let view = rig
        .view_when("Desk on", |view| view.on.as_deref() == Some("Desk"))
        .await;
    assert_eq!(view.recalled.as_deref(), Some("Desk"));
    rig.daemon.shutdown().await;
}

/// The memory's file, as text.
fn kept(rig: &Rig) -> Option<String> {
    std::fs::read_to_string(&rig.state).ok()
}

/// A rig with the scenes "One" and "Two", the second recalled, whose device answers nothing until
/// its gate opens, so a reload waits for it.
async fn two_scenes_and_a_reload_that_waits() -> Rig {
    let rig = Rig::new(vec![stand("bifrost3", "Desk DAC", BIFROST, &[])], true, "").await;
    let twin = || Some(computer_part("Desk", vec![pk(100.0, 2.0, 1.0)], 0.0));
    rig.add(&[
        scene("One", twin(), Vec::new()),
        scene("Two", twin(), Vec::new()),
    ])
    .await;
    rig.recall("Two").await;
    assert_eq!(kept(&rig).as_deref(), Some("recalled = \"Two\"\n"));
    rig.stands[0].gate.forget_permits(10_000);
    rig
}

/// A rename whose caller leaves while the daemon reloads still moves the memory of the scene last
/// recalled, in the process and in its file.
#[tokio::test]
async fn a_rename_moves_the_memory_when_its_caller_leaves() {
    let rig = two_scenes_and_a_reload_that_waits().await;
    let rename = sent(
        &rig,
        Request::Scene {
            op: SceneOp::Rename {
                from: "Two".into(),
                to: "Second".into(),
            },
        },
    );
    let renamed =
        || Config::load_from(&rig.config).is_ok_and(|config| config.scene("Second").is_some());
    assert!(soon(renamed).await, "the file was written");
    rename.abort();
    let _ = rename.await;
    rig.stands[0].gate.add_permits(10_000);

    assert!(
        soon(|| kept(&rig).as_deref() == Some("recalled = \"Second\"\n")).await,
        "the file still says {:?}",
        kept(&rig)
    );
    assert_eq!(
        rig.daemon.scenes().recalled().as_deref(),
        Some("Second"),
        "the memory follows the rename"
    );
    rig.daemon.shutdown().await;
}

/// A delete whose caller leaves while the daemon reloads still forgets the scene, so a new one of
/// that name is not taken for the one last recalled.
#[tokio::test]
async fn a_delete_forgets_the_scene_when_its_caller_leaves() {
    let rig = two_scenes_and_a_reload_that_waits().await;
    let delete = sent(
        &rig,
        Request::Scene {
            op: SceneOp::Delete { name: "Two".into() },
        },
    );
    let deleted =
        || Config::load_from(&rig.config).is_ok_and(|config| config.scene("Two").is_none());
    assert!(soon(deleted).await, "the file was written");
    delete.abort();
    let _ = delete.await;
    rig.stands[0].gate.add_permits(10_000);

    assert!(
        soon(|| kept(&rig).is_none()).await,
        "the file still says {:?}",
        kept(&rig)
    );
    assert_eq!(rig.daemon.scenes().recalled(), None);
    rig.daemon.shutdown().await;
}

/// A preset moved from a device to the computer, whose page is closed after the first band is
/// flattened: every band of the device ends flat and the computer plays the preset, so no band is
/// corrected twice.
#[tokio::test]
async fn a_preset_moved_to_the_computer_goes_on_when_its_caller_leaves() {
    let rig = Rig::new(vec![stand("bifrost3", "Desk DAC", BIFROST, &[])], true, "").await;
    let desk = &rig.stands[0];
    let eq = desk.profile.eq.as_ref().expect("a tone control").clone();
    let warm = desk
        .handle
        .writer
        .recall(Origin::Socket, "Warm".into(), preset::builtins(&eq));
    warm.done.await.expect("the device plays the preset");
    let before = desk.log().len();

    desk.gate.forget_permits(10_000);
    let moved = sent(
        &rig,
        Request::HostEq {
            op: HostEqOp::Preset {
                name: "Warm".into(),
                device: Some("Desk DAC".into()),
                confirm: true,
            },
        },
    );
    desk.gate.add_permits(1);
    assert!(
        soon(|| desk.log().len() > before).await,
        "the first band is being flattened"
    );
    moved.abort();
    let _ = moved.await;
    desk.gate.add_permits(10_000);

    let flat = tone_of(&desk.profile, "Flat");
    assert!(
        soon(|| preset::matches(&eq, |id| reading(&desk.readings(), id), &flat)).await,
        "the device kept a part of the curve: {:?}",
        &desk.log()[before..]
    );
    assert!(
        soon(|| rig.eq().on && rig.eq().preset.as_deref() == Some("Warm")).await,
        "the computer never took the preset: it is on: {}, with {:?}",
        rig.eq().on,
        rig.eq().preset
    );
    rig.daemon.shutdown().await;
}
