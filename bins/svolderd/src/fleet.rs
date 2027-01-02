// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What the daemon's HTTP servers reach it through: the [`Fleet`] trait, and [`DaemonFleet`],
//! the daemon itself as one server's front end, every request answered as the socket answers
//! it, every write made as that server's origin.

use std::sync::Arc;

use async_trait::async_trait;
use futures::StreamExt;
use futures::stream::{self, BoxStream};
use svolder_host::cover::Cover;
use svolder_ipc::host::HostView;
use svolder_ipc::socket::protocol::ScenesView;
use svolder_ipc::{
    Config, DeviceInfo, Event, Request, Response, VolumeGestures, VolumeGoal, VolumeTaken, WalkOp,
};
use svolder_profiles::tone::preset::{self, Preset};
use svolder_profiles::{Family, Profile};
use svolder_proto::FunctionId;

use crate::device::Command;
use crate::handler::{
    ACTOR_DEADLINE, ConfigEdit, ConfigWriteError, Daemon, actor_gone, actor_silent, silence,
};
use crate::host::{EqNow, Still};
use crate::recall::{Applied, Recalled};
use crate::writer::{Glided, Mode, Options, Origin, Outcome, Planned, Recalling, Writer};
use svolder_ipc::CODE_LINK;

/// One device's live state as the web UI follows it: its feed (profile, readings, link), the
/// writer's climb and the volume's goal.
pub struct Watched {
    /// The device's feed.
    pub feed: tokio::sync::watch::Receiver<crate::device::Feed>,
    /// The writer's climb.
    pub climb: tokio::sync::watch::Receiver<Option<crate::writer::ClimbView>>,
    /// Where the writer takes the volume.
    pub goal: tokio::sync::watch::Receiver<VolumeGoal>,
    /// The daemon's recall memory for the device.
    pub recalled: tokio::sync::watch::Receiver<Option<String>>,
}

/// The computer's player as a web page follows it: the host's view and each change of it, and,
/// for a page that shows the path, the route reads held on for as long as the value lives.
pub struct HostWatch {
    /// The view, which the receiver says has changed each time the host publishes.
    pub changes: tokio::sync::watch::Receiver<HostView>,
    /// The hold on the route reads, let go when the page's stream ends.
    _held: Option<crate::host::Watcher>,
}

#[cfg(test)]
impl HostWatch {
    /// A follow of `changes` that holds no route reads.
    pub(crate) fn following(changes: tokio::sync::watch::Receiver<HostView>) -> HostWatch {
        HostWatch {
            changes,
            _held: None,
        }
    }
}

/// The computer's audio as a page's frames stream follows it: the capture's state and each
/// frame, for as long as the stream lives, which holds the daemon's capture on.
pub type FramesWatch = BoxStream<'static, crate::host::FramesEvent>;

/// What the tools reach the daemon through.
#[async_trait]
pub trait Fleet: Send + Sync + 'static {
    /// The device `selector` names, resolved as every request resolves one; with no selector,
    /// the default or only device. The error names the configured devices.
    fn resolve(&self, selector: Option<&str>) -> Result<DeviceInfo, String>;

    /// Answer one request the way the socket's server would.
    async fn request(&self, request: Request) -> Response;

    /// The computer's EQ once every change asked for before this is done; none with no computer.
    async fn computer_eq(&self) -> Option<EqNow> {
        None
    }

    /// [`Fleet::request`] for a change of the computer that was judged before it is sent: it is made
    /// if `still` holds of the EQ when its turn comes. When it does not, nothing is changed and the
    /// EQ is given as it was found.
    async fn request_if(&self, request: Request, still: Still) -> Result<Response, Box<EqNow>> {
        match self.computer_eq().await {
            Some(now) if !still(&now) => Err(Box::new(now)),
            _ => Ok(self.request(request).await),
        }
    }

    /// `walk start` from the web page in the tab `tab`, whose own follow of the walk is what
    /// says the walk has somebody.
    async fn walk_start(&self, _tab: Option<u64>) -> Response {
        self.request(Request::Walk { op: WalkOp::Start }).await
    }

    /// `walk follow` for the web page in the tab `tab`.
    async fn walk_follow(
        &self,
        _tab: Option<u64>,
    ) -> Result<BoxStream<'static, Event>, Box<Response>> {
        self.stream(Request::Walk { op: WalkOp::Follow }).await
    }

    /// The events a request for which [`Request::is_stream`] holds turns into, as the socket's
    /// server would serve them, or the answer that refuses it: how the web and MCP follow a
    /// family's jobs. The one method of the fleet for every family; the default refuses.
    async fn stream(&self, _request: Request) -> Result<BoxStream<'static, Event>, Box<Response>> {
        Err(Box::new(Response::error(
            CODE_LINK,
            "no daemon".to_string(),
        )))
    }

    /// Recall the preset `name` among `fitting` on `device` through the device's writer, so the
    /// tone-control writes other front ends send meanwhile wait for it: the preset and its plan,
    /// and how the recall ended; or why it could not be planned.
    async fn recall(
        &self,
        device: &DeviceInfo,
        name: &str,
        fitting: Vec<Preset>,
    ) -> Result<(Recalled, Response), String>;

    /// Apply the built-in setting `name` of `device` through the device's writer, as one batch
    /// that holds the writes to the bands it sets: the setting and its writes, and how the batch
    /// ended; or why it could not be planned.
    async fn apply(
        &self,
        _device: &DeviceInfo,
        _name: &str,
    ) -> Result<(Applied, Response), String> {
        Err("no daemon".to_string())
    }

    /// Set the level `key` of `device` to raw step `raw` through the device's writer, which
    /// climbs to it where the shared rule says it may not jump
    /// ([`Writer::glide`](crate::writer::Writer::glide)).
    async fn glide(&self, device: &DeviceInfo, key: &str, raw: i64) -> Glided;

    /// [`Fleet::glide`] for a press of `by` steps that comes to `raw` where its front end read the
    /// level ([`Writer::press`](crate::writer::Writer::press)). A fleet with no writer takes it as a
    /// glide.
    async fn press(&self, device: &DeviceInfo, key: &str, raw: i64, _by: i64) -> Glided {
        self.glide(device, key, raw).await
    }

    /// [`Fleet::glide`] for a step of the drag `drag`, a number its front end picks for it
    /// ([`Writer::drag`](crate::writer::Writer::drag)). A fleet with no writer takes it as a glide.
    async fn drag(&self, device: &DeviceInfo, key: &str, raw: i64, _drag: u64) -> Glided {
        self.glide(device, key, raw).await
    }

    /// The pointer of the drag `drag` took hold of the level `key` of `device` where it is shown,
    /// or came down to it there, at raw step `raw`: nothing is written
    /// ([`Writer::hold`](crate::writer::Writer::hold)).
    fn hold(&self, _device: &DeviceInfo, _key: &str, _raw: i64, _drag: u64) {}

    /// Take the numbered gestures `sent` on the volume of `device`, which its front end's cap lets go
    /// to step `top` ([`Writer::gestures`](crate::writer::Writer::gestures)): the answer comes as soon
    /// as they are taken. A fleet with no writer refuses them.
    async fn gestures(
        &self,
        _device: &DeviceInfo,
        _sent: VolumeGestures,
        _top: i64,
    ) -> Result<VolumeTaken, Response> {
        Err(Response::error(CODE_LINK, "no daemon".to_string()))
    }

    /// Write `command` to `device` through its writer, as this fleet's origin, waiting as
    /// `options` says: how the write ended.
    async fn submit(&self, _device: &DeviceInfo, _command: Command, _options: Options) -> Outcome {
        Outcome::Cancelled("no daemon")
    }

    /// The lowest and the highest raw step that writes on their way take the control `id` of `device`
    /// to ([`Writer::on_way`](crate::writer::Writer::on_way)); none for a fleet with no writer.
    async fn on_way(&self, _device: &DeviceInfo, _id: FunctionId) -> Option<(i64, i64)> {
        None
    }

    /// End `device`'s wait between connect attempts: try it now.
    async fn wake(&self, _device: &DeviceInfo) -> Response {
        Response::error(CODE_LINK, "no daemon".to_string())
    }

    /// The profile of that name, as the daemon's registry holds it.
    fn profile(&self, device: &DeviceInfo) -> Option<Profile>;

    /// Whether a DAC the daemon lists is connected; a device with no profile known counts as a
    /// DAC. None for a fleet that has no devices of its own.
    fn dac_connected(&self) -> bool {
        false
    }

    /// The devices' events, readings among them; none for a fleet that has no stream.
    async fn events(&self) -> BoxStream<'static, Event> {
        futures::stream::empty().boxed()
    }

    /// The live state of `device`, for a page that follows it; none for a fleet that has no
    /// devices of its own.
    fn watch(&self, _device: &DeviceInfo) -> Option<Watched> {
        None
    }

    /// The computer's player and route as the host service has them now, stamped with the
    /// daemon's clock; an unavailable host for a fleet that has none.
    fn host_view(&self) -> HostView {
        HostView::default()
    }

    /// Follow the host for a page's stream: its changes, and, when `route` is set, the route read
    /// for as long as the returned value is held; none for a fleet that has no host.
    fn host_watch(&self, _route: bool) -> Option<HostWatch> {
        None
    }

    /// The host's current cover when `hash` is its hash; never an earlier one.
    fn host_cover(&self, _hash: &str) -> Option<Arc<Cover>> {
        None
    }

    /// The scenes' view as the daemon keeps it and each change of it; none for a fleet that
    /// keeps none.
    fn scenes(&self) -> Option<tokio::sync::watch::Receiver<ScenesView>> {
        None
    }

    /// Hold the daemon's capture of what the computer plays for a page's frames stream, and
    /// follow it: the capture's state first, then its changes and the frames. The capture
    /// stops 2 s after the last hold is let go. None for a fleet that has no host, or whose
    /// host is off.
    fn host_frames(&self) -> Option<FramesWatch> {
        None
    }

    /// The configuration the daemon holds: the file as of its last reload or last write. A hand
    /// edit shows after the next reload. An error says only that it could not be had. The
    /// snapshot is shared, never copied: a call costs a reference count.
    fn config(&self) -> Result<Arc<Config>, String>;

    /// The configuration file the daemon reads, for a front end that writes presets into it;
    /// none for a fleet with no file of its own.
    fn config_path(&self) -> Option<std::path::PathBuf> {
        None
    }

    /// The configuration the daemon holds from its last reload, for a write of `what` that
    /// checks names against it; refused with why when the file cannot be written.
    async fn config_for_write(&self, _what: &str) -> Result<Arc<Config>, ConfigWriteError> {
        Err(ConfigWriteError::Unknown)
    }

    /// The words that say the daemon's configuration file changed since its last reload (a hand
    /// edit it has not taken), or `None` while it did not; a fleet with no file of its own has
    /// nothing to say.
    async fn config_changed_words(&self) -> Option<String> {
        None
    }

    /// Run `edit` on the configuration file off the async threads, then have the daemon reload.
    async fn edit_config(&self, _edit: ConfigEdit) -> Result<(), ConfigWriteError> {
        Err(ConfigWriteError::Unknown)
    }

    /// Save `preset` as the user's preset `name` (over an existing one when `force`), then have
    /// the daemon reload; answers with the name as the file spells it.
    async fn save_preset(
        &self,
        _name: &str,
        _preset: Preset,
        _force: bool,
    ) -> Result<String, ConfigWriteError> {
        Err(ConfigWriteError::Unknown)
    }

    /// Rename the user's preset `from` to `to`, then have the daemon reload; answers with the
    /// name as the file spells it.
    async fn rename_preset(&self, _from: &str, _to: &str) -> Result<String, ConfigWriteError> {
        Err(ConfigWriteError::Unknown)
    }

    /// Delete the user's preset `name`, then have the daemon reload; answers with the name as
    /// the file spelled it.
    async fn delete_preset(&self, _name: &str) -> Result<String, ConfigWriteError> {
        Err(ConfigWriteError::Unknown)
    }
}

/// A fleet with nothing behind it, for tests of the server that never reach a device.
#[cfg(test)]
pub struct Unavailable;

#[cfg(test)]
#[async_trait]
impl Fleet for Unavailable {
    fn resolve(&self, _selector: Option<&str>) -> Result<DeviceInfo, String> {
        Err("no devices".to_string())
    }

    async fn request(&self, _request: Request) -> Response {
        Response::error(CODE_LINK, "no daemon".to_string())
    }

    async fn recall(
        &self,
        _device: &DeviceInfo,
        _name: &str,
        _fitting: Vec<Preset>,
    ) -> Result<(Recalled, Response), String> {
        Err("no daemon".to_string())
    }

    async fn glide(&self, _device: &DeviceInfo, _key: &str, _raw: i64) -> Glided {
        Glided::Refused(Response::error(CODE_LINK, "no daemon".to_string()))
    }

    fn profile(&self, _device: &DeviceInfo) -> Option<Profile> {
        None
    }

    fn config(&self) -> Result<Arc<Config>, String> {
        Ok(Arc::default())
    }
}

/// The daemon as one HTTP server reaches it: every request goes through
/// [`Daemon::handle_from`] as `origin`'s, the way a socket client's does, and every glide and
/// recall through the device's writer as `origin`'s, waiting as `mode` says.
pub struct DaemonFleet {
    daemon: std::sync::Weak<Daemon>,
    origin: Origin,
    mode: Mode,
}

impl DaemonFleet {
    /// The daemon behind `daemon`, written to as `origin`, waiting as `mode`.
    pub fn new(daemon: std::sync::Weak<Daemon>, origin: Origin, mode: Mode) -> DaemonFleet {
        DaemonFleet {
            daemon,
            origin,
            mode,
        }
    }

    fn daemon(&self) -> Result<Arc<Daemon>, String> {
        self.daemon
            .upgrade()
            .ok_or_else(|| "the daemon is stopping".to_string())
    }

    /// The handle of the device `device` names, or why there is none.
    fn handle(&self, device: &DeviceInfo) -> Result<Arc<crate::device::DeviceHandle>, String> {
        self.daemon()?
            .resolve(Some(&device.name))
            .map_err(|refused| refused.message)
    }

    /// What the writer of `device` answers the glide `ask` asks of it, waiting no longer than
    /// [`ACTOR_DEADLINE`]. A glide that outlives it is answered with an error but keeps running in
    /// the writer, bounded by the write deadline and the climb's own end.
    async fn glided(
        &self,
        device: &DeviceInfo,
        ask: impl FnOnce(&Writer) -> tokio::sync::oneshot::Receiver<Glided> + Send,
    ) -> Glided {
        let handle = match self.daemon() {
            Ok(daemon) => daemon.resolve(Some(&device.name)),
            Err(message) => return Glided::Refused(Response::error(CODE_LINK, message)),
        };
        let handle = match handle {
            Ok(handle) => handle,
            Err(refused) => return Glided::Refused(refused.into()),
        };
        match tokio::time::timeout(ACTOR_DEADLINE, ask(&handle.writer)).await {
            Ok(Ok(glided)) => glided,
            Ok(Err(_)) => Glided::Refused(actor_gone(&device.name)),
            Err(_) => Glided::Refused(actor_silent(&device.name, ACTOR_DEADLINE)),
        }
    }

    /// Wait for what `recalling` plans and for how it ends, no longer than [`ACTOR_DEADLINE`] for
    /// each; a plan that never comes, or a batch a later one took the place of, is an error that
    /// calls the batch `what`, a `recall` or a `setting`.
    async fn finish(
        &self,
        device: &DeviceInfo,
        recalling: Recalling,
        what: &str,
    ) -> Result<(Planned, Response), String> {
        let Recalling { planned, done } = recalling;
        let planned = match tokio::time::timeout(ACTOR_DEADLINE, planned).await {
            Ok(Ok(planned)) => planned,
            Ok(Err(_)) => {
                return Err(format!(
                    "a later {what} on {} took this one's place before it started",
                    device.name
                ));
            }
            Err(_) => return Err(silence(&device.name)),
        };
        let response = match tokio::time::timeout(ACTOR_DEADLINE, done).await {
            Ok(Ok(Outcome::Done(response))) => response,
            Ok(Ok(Outcome::Superseded)) => Response::error(
                CODE_LINK,
                format!("a later {what} on {} took this one's place", device.name),
            ),
            Ok(Ok(Outcome::Cancelled(why))) => Response::error(CODE_LINK, why.to_string()),
            Ok(Err(_)) => actor_gone(&device.name),
            Err(_) => actor_silent(&device.name, ACTOR_DEADLINE),
        };
        Ok((planned, response))
    }
}

#[async_trait::async_trait]
impl Fleet for DaemonFleet {
    fn resolve(&self, selector: Option<&str>) -> Result<svolder_ipc::DeviceInfo, String> {
        let daemon = self.daemon()?;
        daemon
            .resolve(selector)
            .map(|device| daemon.row_of(&device))
            .map_err(|mut refused| {
                refused.message = refused
                    .message
                    .replace("pick one with -d", "name one with the device argument");
                let names: Vec<String> = daemon.devices().iter().map(|d| d.name.clone()).collect();
                match names.is_empty() {
                    true => refused.message,
                    false => format!("{}; the devices are: {}", refused.message, names.join(", ")),
                }
            })
    }

    async fn events(&self) -> BoxStream<'static, Event> {
        match self.daemon() {
            Ok(daemon) => daemon.device_events(None),
            Err(_) => stream::empty().boxed(),
        }
    }

    async fn request(&self, request: Request) -> Response {
        match self.daemon() {
            Ok(daemon) => daemon.handle_from(self.origin, request).await,
            Err(message) => Response::error(CODE_LINK, message),
        }
    }

    async fn computer_eq(&self) -> Option<EqNow> {
        self.daemon().ok()?.host().eq_in_turn().await
    }

    async fn request_if(&self, request: Request, still: Still) -> Result<Response, Box<EqNow>> {
        match self.daemon() {
            Ok(daemon) => daemon.handle_if(self.origin, request, still).await,
            Err(message) => Ok(Response::error(CODE_LINK, message)),
        }
    }

    async fn stream(&self, request: Request) -> Result<BoxStream<'static, Event>, Box<Response>> {
        match self.daemon() {
            Ok(daemon) => svolder_ipc::Handler::stream(&*daemon, request).await,
            Err(message) => Err(Box::new(Response::error(CODE_LINK, message))),
        }
    }

    async fn walk_start(&self, tab: Option<u64>) -> Response {
        match self.daemon() {
            Ok(daemon) => daemon.walk_start_for_tab(tab).await,
            Err(message) => Response::error(CODE_LINK, message),
        }
    }

    async fn walk_follow(
        &self,
        tab: Option<u64>,
    ) -> Result<BoxStream<'static, Event>, Box<Response>> {
        match self.daemon() {
            Ok(daemon) => Ok(daemon.walk_follow_for_tab(tab)),
            Err(message) => Err(Box::new(Response::error(CODE_LINK, message))),
        }
    }

    async fn glide(&self, device: &svolder_ipc::DeviceInfo, key: &str, raw: i64) -> Glided {
        self.glided(device, |writer| {
            writer.glide(self.origin, key.to_string(), raw, self.mode)
        })
        .await
    }

    async fn press(
        &self,
        device: &svolder_ipc::DeviceInfo,
        key: &str,
        raw: i64,
        by: i64,
    ) -> Glided {
        self.glided(device, |writer| {
            writer.press(self.origin, key.to_string(), raw, by, self.mode)
        })
        .await
    }

    async fn drag(
        &self,
        device: &svolder_ipc::DeviceInfo,
        key: &str,
        raw: i64,
        drag: u64,
    ) -> Glided {
        self.glided(device, |writer| {
            writer.drag(self.origin, key.to_string(), raw, drag, self.mode)
        })
        .await
    }

    fn hold(&self, device: &DeviceInfo, key: &str, raw: i64, drag: u64) {
        let daemon = self.daemon();
        if let Ok(Ok(handle)) = daemon.map(|daemon| daemon.resolve(Some(&device.name))) {
            handle.writer.hold(key.to_string(), raw, drag);
        }
    }

    async fn gestures(
        &self,
        device: &DeviceInfo,
        sent: VolumeGestures,
        top: i64,
    ) -> Result<VolumeTaken, Response> {
        let handle = match self.daemon() {
            Ok(daemon) => daemon.resolve(Some(&device.name)),
            Err(message) => return Err(Response::error(CODE_LINK, message)),
        };
        let taken = handle?.writer.gestures(self.origin, sent, top);
        match tokio::time::timeout(ACTOR_DEADLINE, taken).await {
            Ok(Ok(taken)) => Ok(taken),
            Ok(Err(_)) => Err(actor_gone(&device.name)),
            Err(_) => Err(actor_silent(&device.name, ACTOR_DEADLINE)),
        }
    }

    async fn submit(&self, device: &DeviceInfo, command: Command, options: Options) -> Outcome {
        let handle = match self.daemon() {
            Ok(daemon) => daemon.resolve(Some(&device.name)),
            Err(message) => return Outcome::Done(Response::error(CODE_LINK, message)),
        };
        let handle = match handle {
            Ok(handle) => handle,
            Err(refused) => return Outcome::Done(refused.into()),
        };
        let answer = handle.writer.submit(self.origin, command, options);
        match tokio::time::timeout(ACTOR_DEADLINE, answer).await {
            Ok(Ok(outcome)) => outcome,
            Ok(Err(_)) => Outcome::Done(actor_gone(&device.name)),
            Err(_) => Outcome::Done(actor_silent(&device.name, ACTOR_DEADLINE)),
        }
    }

    async fn wake(&self, device: &DeviceInfo) -> Response {
        match self.daemon() {
            Ok(daemon) => daemon.dispatch(Some(&device.name), Command::Wake).await,
            Err(message) => Response::error(CODE_LINK, message),
        }
    }

    /// Recall the preset `name` on `device`, waiting no longer than [`ACTOR_DEADLINE`] for each
    /// of its plan and its end. A recall that outlives it is answered with an error but keeps
    /// running in the writer, bounded by the write deadline.
    async fn recall(
        &self,
        device: &svolder_ipc::DeviceInfo,
        name: &str,
        fitting: Vec<Preset>,
    ) -> Result<(Recalled, Response), String> {
        let handle = self.handle(device)?;
        // The writer plans the recall from the fit of the imported preset: made first, off the
        // runtime's threads. A write or a recall that reaches the writer meanwhile is a later
        // request, so this recall is dropped rather than planned over it.
        let ticket = handle.writer.ticket();
        let profile = handle.feed.borrow().profile.clone();
        if let (Some(eq), Some(named)) = (
            profile.as_ref().and_then(|profile| profile.eq.as_ref()),
            preset::find(&fitting, name),
        ) {
            crate::recall::warm(eq, std::slice::from_ref(named)).await;
        }
        let Some(recalling) =
            handle
                .writer
                .recall_unless_overtaken(ticket, self.origin, name.to_string(), fitting)
        else {
            return Err(format!(
                "a newer write reached {} while the preset's fit was made, so {name} was not recalled",
                device.name
            ));
        };
        match self.finish(device, recalling, "recall").await? {
            (Planned::Plan(recalled), response) => Ok((recalled, response)),
            (Planned::Setting(_), _) => Err(format!(
                "internal mismatch: the writer of {} planned a built-in setting for a recall",
                device.name
            )),
            (Planned::Refused(why), _) => Err(why),
        }
    }

    /// Apply the built-in setting `name` on `device`, waiting as [`DaemonFleet::recall`] does. A
    /// batch that outlives the wait is answered with an error but keeps running in the writer.
    async fn apply(
        &self,
        device: &svolder_ipc::DeviceInfo,
        name: &str,
    ) -> Result<(Applied, Response), String> {
        let handle = self.handle(device)?;
        let recalling = handle.writer.apply(self.origin, name.to_string());
        match self.finish(device, recalling, "setting").await? {
            (Planned::Setting(applied), response) => Ok((applied, response)),
            (Planned::Plan(_), _) => Err(format!(
                "internal mismatch: the writer of {} planned a recall for a built-in setting",
                device.name
            )),
            (Planned::Refused(why), _) => Err(why),
        }
    }

    fn profile(&self, device: &svolder_ipc::DeviceInfo) -> Option<svolder_profiles::Profile> {
        let daemon = self.daemon().ok()?;
        // The actor's own profile carries the user's input labels; the registry's does not.
        let live = daemon
            .devices()
            .iter()
            .find(|d| d.name == device.name)
            .and_then(|d| d.feed.borrow().profile.clone());
        match live {
            Some(profile) => Some((*profile).clone()),
            None => daemon.registry().get(&device.profile).cloned(),
        }
    }

    fn dac_connected(&self) -> bool {
        self.daemon().is_ok_and(|daemon| {
            daemon.devices().iter().any(|device| {
                let info = device.describe();
                info.connected
                    && self
                        .profile(&info)
                        .is_none_or(|profile| profile.family == Family::Dac)
            })
        })
    }

    fn watch(&self, device: &DeviceInfo) -> Option<Watched> {
        let handle = self.daemon().ok()?.resolve(Some(&device.name)).ok()?;
        Some(Watched {
            feed: handle.feed.clone(),
            climb: handle.writer.climb(),
            goal: handle.writer.goal(),
            recalled: handle.writer.recalled(),
        })
    }

    async fn on_way(&self, device: &DeviceInfo, id: FunctionId) -> Option<(i64, i64)> {
        self.handle(device).ok()?.writer.on_way(id).await
    }

    fn host_view(&self) -> HostView {
        self.daemon()
            .map(|daemon| daemon.host().view())
            .unwrap_or_default()
    }

    fn host_watch(&self, route: bool) -> Option<HostWatch> {
        let daemon = self.daemon().ok()?;
        let host = daemon.host();
        // Held before the receiver is made, so the first read starts as the page's stream does.
        let held = route.then(|| host.listening());
        Some(HostWatch {
            changes: host.changes(),
            _held: held,
        })
    }

    fn host_cover(&self, hash: &str) -> Option<Arc<Cover>> {
        self.daemon().ok()?.host().cover(hash)
    }

    fn scenes(&self) -> Option<tokio::sync::watch::Receiver<ScenesView>> {
        Some(self.daemon().ok()?.scenes_watch())
    }

    fn host_frames(&self) -> Option<FramesWatch> {
        Some(self.daemon().ok()?.host().frames()?.events())
    }

    fn config(&self) -> Result<Arc<Config>, String> {
        Ok(self.daemon()?.config_snapshot())
    }

    fn config_path(&self) -> Option<std::path::PathBuf> {
        Some(self.daemon().ok()?.config_path().to_path_buf())
    }

    async fn config_for_write(&self, what: &str) -> Result<Arc<Config>, ConfigWriteError> {
        let daemon = self.daemon().map_err(|_| ConfigWriteError::Unknown)?;
        daemon.config_for_write(what).await
    }

    async fn config_changed_words(&self) -> Option<String> {
        self.daemon().ok()?.config_changed_words().await
    }

    async fn edit_config(&self, edit: ConfigEdit) -> Result<(), ConfigWriteError> {
        let daemon = self.daemon().map_err(|_| ConfigWriteError::Unknown)?;
        daemon.edit_then_reload(edit).await
    }

    async fn save_preset(
        &self,
        name: &str,
        preset: Preset,
        force: bool,
    ) -> Result<String, ConfigWriteError> {
        let daemon = self.daemon().map_err(|_| ConfigWriteError::Unknown)?;
        daemon.save_preset(name, preset, force).await
    }

    async fn rename_preset(&self, from: &str, to: &str) -> Result<String, ConfigWriteError> {
        let daemon = self.daemon().map_err(|_| ConfigWriteError::Unknown)?;
        daemon.rename_preset(from, to).await
    }

    async fn delete_preset(&self, name: &str) -> Result<String, ConfigWriteError> {
        let daemon = self.daemon().map_err(|_| ConfigWriteError::Unknown)?;
        daemon.delete_preset(name).await
    }
}
