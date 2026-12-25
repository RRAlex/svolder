// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The scenes as the daemon serves them: the `scene` request, and the view every front end
//! follows. The service itself is [`crate::scenes`]; this is its glue to the daemon.

use std::path::PathBuf;
use std::sync::Arc;

use futures::FutureExt;
use futures::future::BoxFuture;
use svolder_ipc::Response;
use svolder_ipc::socket::protocol::{SceneOp, ScenesView};
use tokio::sync::watch;

use super::{Daemon, cut_short};
use crate::host::{EqNow, Still};
use crate::scenes::{self, Scenes};
use crate::writer::Origin;

/// The answer to a scene request, or the computer's EQ a recall was not judged on.
type SceneDone = Result<Response, Box<EqNow>>;

impl Daemon {
    /// The daemon keeping the scene last recalled in the file at `path`, which survives a restart,
    /// and starting with what the file holds.
    #[must_use]
    pub fn with_scenes_file(mut self, path: PathBuf) -> Self {
        let scenes = std::mem::replace(&mut self.scenes, Scenes::new());
        self.scenes = scenes.with_file(path);
        self
    }

    /// The scenes service.
    pub(crate) fn scenes(&self) -> &Scenes {
        &self.scenes
    }

    /// This daemon as the shared handle, while it is behind one.
    pub(crate) fn shared_handle(&self) -> Option<Arc<Daemon>> {
        self.me.get().and_then(std::sync::Weak::upgrade)
    }

    /// What the MQTT bridge follows and asks the scenes through, while the daemon runs behind a
    /// shared handle; none for a daemon that does not (a test's), which has no scene entities.
    pub(crate) fn scenes_link(&self) -> Option<crate::mqtt_bridge::ScenesLink> {
        let me = self.me.get()?.clone();
        Some(crate::mqtt_bridge::ScenesLink {
            view: self.scenes_watch(),
            desk: Arc::new(MqttDesk(me)),
        })
    }

    /// The scenes' view as it is now and every change of it.
    pub(crate) fn scenes_watch(&self) -> watch::Receiver<ScenesView> {
        self.scenes.watch(self)
    }

    /// Put `devices` in the running set in place of the actors, for a test whose devices are
    /// stand-ins (a reload keeps one whose name and unit id the config still lists).
    #[cfg(test)]
    pub(crate) fn with_devices(&self, devices: Vec<Arc<crate::device::DeviceHandle>>) {
        crate::locks::written(&self.devices).devices = devices;
        self.moved.send_replace(());
    }

    /// Answer one `scene` request from `origin`. Every one has several steps (a recall's computer
    /// and devices, a rename's file and memory), so it is carried out whole
    /// ([`Daemon::carried_out`]).
    pub(super) async fn scene(&self, origin: Origin, op: SceneOp) -> Response {
        let answer = self.scene_if(origin, op, None).await;
        answer.expect("a request with no condition is answered")
    }

    /// [`Daemon::scene`] for a recall that was judged before it was sent: when `still` does not hold
    /// of the computer's EQ nothing is changed, and the EQ is given as it was found.
    pub(super) async fn scene_if(
        &self,
        origin: Origin,
        op: SceneOp,
        still: Option<Still>,
    ) -> SceneDone {
        // The turn of a recall or a save is taken by the caller itself, so they run in the order
        // they arrived, whichever front end asks, and one whose caller left before its turn came
        // does nothing.
        match op {
            SceneOp::Recall { name, confirm } => {
                let turn = self.scenes.take_turn().await;
                self.carried_out(move |daemon| {
                    scenes::recall(daemon, origin, name, confirm, turn, still).boxed()
                })
                .await
            }
            SceneOp::Save { name, force } => {
                let turn = self.scenes.take_turn().await;
                self.carried_out(move |daemon| {
                    scenes::save(daemon, name, force, turn).map(Ok).boxed()
                })
                .await
            }
            SceneOp::Rename { from, to } => {
                self.carried_out(move |daemon| scenes::rename(daemon, from, to).map(Ok).boxed())
                    .await
            }
            SceneOp::Delete { name } => {
                self.carried_out(move |daemon| scenes::delete(daemon, name).map(Ok).boxed())
                    .await
            }
        }
    }

    /// Carry `work` out on this daemon: on a task of its own while the daemon is behind a shared
    /// handle, so that a caller that goes away never leaves the first steps done and the rest not.
    async fn carried_out(
        &self,
        work: impl for<'a> FnOnce(&'a Daemon) -> BoxFuture<'a, SceneDone> + Send + 'static,
    ) -> SceneDone {
        match self.shared_handle() {
            Some(daemon) => tokio::spawn(async move { work(&daemon).await })
                .await
                .unwrap_or_else(|_| Ok(cut_short())),
            None => work(self).await,
        }
    }
}

/// The daemon as the MQTT bridge's scene desk: held weakly, so the bridge never keeps the daemon
/// alive.
struct MqttDesk(std::sync::Weak<Daemon>);

#[async_trait::async_trait]
impl crate::mqtt_bridge::SceneDesk for MqttDesk {
    async fn request(&self, op: SceneOp) -> Response {
        match self.0.upgrade() {
            Some(daemon) => daemon.scene(Origin::Mqtt, op).await,
            None => Response::Error {
                code: svolder_ipc::CODE_LINK,
                message: "the daemon is stopping".to_string(),
                reason: Some(svolder_ipc::socket::protocol::Reason::Stopping),
            },
        }
    }
}
