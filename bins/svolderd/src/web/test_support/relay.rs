// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! A fleet that is a fake daemon's own but for what a test has it do otherwise, and that logs what
//! the page sends through it.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use svolder_ipc::{Config, DeviceInfo, Request, Response};
use svolder_profiles::Profile;
use svolder_profiles::tone::preset::Preset;

use crate::device::Command;
use crate::fleet::{Fleet, Watched};
use crate::handler::Daemon;
use crate::recall::{Applied, Recalled};
use crate::web::test_support::FakeDaemon;
use crate::writer::{Glided, Options, Outcome};

/// The fleet: [`Relay::over`] changes nothing, and a test sets what it wants otherwise.
pub(crate) struct Relay {
    /// The daemon's own fleet.
    pub(crate) inner: Arc<dyn Fleet>,
    /// What Try now is answered, in place of waking the device.
    pub(crate) wake: Option<Response>,
    /// What an identify request is answered, in place of the device's own answer.
    pub(crate) identify: Option<Response>,
    /// The wait to the next attempt that every device says it has.
    pub(crate) retry_in_secs: Option<u64>,
    /// The daemon whose devices are all removed just before a `readings` request is answered: what
    /// a route meets when a device goes between its own look-up and the daemon's.
    pub(crate) vanishing: Option<Arc<Daemon>>,
    /// How often a device was woken.
    pub(crate) wakes: AtomicUsize,
    /// How often the configuration was read.
    pub(crate) configs: AtomicUsize,
    /// Each write sent, with how it waits.
    pub(crate) sent: Mutex<Vec<(String, Options)>>,
    /// Each built-in setting applied.
    pub(crate) applied: Mutex<Vec<String>>,
}

impl Relay {
    pub(crate) fn over(dac: &FakeDaemon) -> Relay {
        Relay {
            inner: Arc::clone(&dac.fleet),
            wake: None,
            identify: None,
            retry_in_secs: None,
            vanishing: None,
            wakes: AtomicUsize::new(0),
            configs: AtomicUsize::new(0),
            sent: Default::default(),
            applied: Default::default(),
        }
    }

    /// The writes sent, as the stand-ins log them.
    pub(crate) fn sent(&self) -> Vec<String> {
        let sent = self.sent.lock().unwrap();
        sent.iter().map(|(shown, _)| shown.clone()).collect()
    }
}

#[async_trait::async_trait]
impl Fleet for Relay {
    fn resolve(&self, selector: Option<&str>) -> Result<DeviceInfo, String> {
        let mut info = self.inner.resolve(selector)?;
        if self.retry_in_secs.is_some() {
            info.retry_in_secs = self.retry_in_secs;
        }
        Ok(info)
    }

    async fn request(&self, request: Request) -> Response {
        if let (Request::Identify { .. }, Some(answer)) = (&request, &self.identify) {
            return answer.clone();
        }
        if let (Request::Readings { .. }, Some(daemon)) = (&request, &self.vanishing) {
            daemon.reconcile(&Config::default()).await;
        }
        self.inner.request(request).await
    }

    async fn recall(
        &self,
        device: &DeviceInfo,
        name: &str,
        fitting: Vec<Preset>,
    ) -> Result<(Recalled, Response), String> {
        self.inner.recall(device, name, fitting).await
    }

    async fn apply(&self, device: &DeviceInfo, name: &str) -> Result<(Applied, Response), String> {
        self.applied.lock().unwrap().push(name.to_string());
        self.inner.apply(device, name).await
    }

    async fn glide(&self, device: &DeviceInfo, key: &str, raw: i64) -> Glided {
        self.inner.glide(device, key, raw).await
    }

    async fn submit(&self, device: &DeviceInfo, command: Command, options: Options) -> Outcome {
        let shown = crate::test_support::shown(&command);
        self.sent.lock().unwrap().push((shown, options));
        self.inner.submit(device, command, options).await
    }

    async fn wake(&self, device: &DeviceInfo) -> Response {
        self.wakes.fetch_add(1, Ordering::SeqCst);
        match &self.wake {
            Some(answer) => answer.clone(),
            None => self.inner.wake(device).await,
        }
    }

    fn profile(&self, device: &DeviceInfo) -> Option<Profile> {
        self.inner.profile(device)
    }

    fn watch(&self, device: &DeviceInfo) -> Option<Watched> {
        self.inner.watch(device)
    }

    fn config(&self) -> Result<Arc<Config>, String> {
        self.configs.fetch_add(1, Ordering::SeqCst);
        self.inner.config()
    }
}
