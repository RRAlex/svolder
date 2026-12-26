// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! An open subscription across reloads that change the devices: each test drives the fake
//! device through a daemon whose configuration file it rewrites.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use futures::StreamExt;
use futures::stream::BoxStream;
use svolder_ipc::{Event, Request, Response};

use crate::handler::Daemon;
use crate::handler::tests::daemon_over;

/// The unit id the fake device answers to, and one nothing answers to.
const UNIT: &str = "0102030405060708";
const NOBODY: &str = "0908070605040302";

/// How long a test waits for an event that must come, and for one that must not.
const SOON: Duration = Duration::from_secs(5);
const QUIET: Duration = Duration::from_millis(300);

/// A daemon over the fake device, its configuration file and the directory of both.
struct Rig {
    daemon: Arc<Daemon>,
    dir: PathBuf,
}

impl Drop for Rig {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

impl Rig {
    /// A daemon that runs `devices` (name and unit id).
    async fn new(tag: &str, devices: &[(&str, &str)]) -> Rig {
        let dir =
            std::env::temp_dir().join(format!("svolderd-events-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("a scratch directory");
        let config = dir.join("config.toml");
        std::fs::write(&config, "schema = 1\n").expect("a config");
        let daemon = daemon_over(config, dir.join("profiles")).shared();
        let rig = Rig { daemon, dir };
        rig.runs(devices).await;
        rig
    }

    /// The configuration file names `devices` now, and the daemon reloads it.
    async fn runs(&self, devices: &[(&str, &str)]) {
        let mut text = "schema = 1\n".to_string();
        for (name, unit) in devices {
            text.push_str(&format!(
                "[[device]]\nname = \"{name}\"\nudid = \"{unit}\"\npassphrase = \"1234\"\n"
            ));
        }
        std::fs::write(self.dir.join("config.toml"), text).expect("the config is written");
        self.daemon.reload_all().await.expect("the reload");
    }

    /// Mute the device called `name`, which reports it as a status.
    async fn mute(&self, name: &str, value: &str) {
        let answer = self
            .daemon
            .handle_from(
                crate::writer::Origin::Socket,
                Request::Set {
                    device: Some(name.into()),
                    key: "mute".into(),
                    value: value.into(),
                    step: 1,
                    no_wait: false,
                    early: false,
                },
            )
            .await;
        assert!(matches!(answer, Response::Value(_)), "{answer:?}");
    }
}

/// The next event on `events`, which must come.
async fn next(events: &mut BoxStream<'static, Event>) -> Event {
    tokio::time::timeout(SOON, events.next())
        .await
        .expect("an event came")
        .expect("the stream is open")
}

/// Read `events` until `device` is said to be connected or not, as `connected` says.
async fn link(events: &mut BoxStream<'static, Event>, device: &str, connected: bool) {
    let wanted = Event::Connection {
        device: device.into(),
        connected,
    };
    let mut seen = Vec::new();
    let waited = tokio::time::timeout(SOON, async {
        while let Some(event) = events.next().await {
            if event == wanted {
                return;
            }
            seen.push(event);
        }
        panic!("the stream ended");
    })
    .await;
    assert!(waited.is_ok(), "no {wanted:?}; the stream said {seen:?}");
}

/// Mute `device`, and read `events` until it says so under that name.
async fn mutes(rig: &Rig, events: &mut BoxStream<'static, Event>, device: &str) {
    rig.mute(device, "on").await;
    let muted = |event: &Event| {
        matches!(event, Event::Status { device: of, reading }
            if of == device && reading.key.as_deref() == Some("mute") && reading.display == "on")
    };
    let waited = tokio::time::timeout(SOON, async {
        loop {
            match events.next().await {
                Some(event) if muted(&event) => return,
                Some(_) => {}
                None => panic!("the stream ended"),
            }
        }
    })
    .await;
    assert!(
        waited.is_ok(),
        "the stream never said that {device} is muted"
    );
}

/// A stream of every device that is open while a device is added reads that device from then on:
/// its link, then what it reports.
#[tokio::test]
async fn a_stream_of_every_device_reads_one_that_is_added() {
    let rig = Rig::new("added", &[]).await;
    let mut events = rig.daemon.device_events(None);
    rig.runs(&[("amp", UNIT)]).await;
    link(&mut events, "amp", true).await;
    mutes(&rig, &mut events, "amp").await;
    rig.daemon.shutdown().await;
}

/// A renamed device leaves a stream of every device under its old name, disconnected, and goes on
/// under the new one.
#[tokio::test]
async fn a_renamed_device_leaves_under_its_old_name_and_goes_on_under_the_new_one() {
    let rig = Rig::new("renamed", &[("amp", UNIT)]).await;
    let mut events = rig.daemon.device_events(None);
    link(&mut events, "amp", true).await;
    rig.runs(&[("den", UNIT)]).await;
    link(&mut events, "amp", false).await;
    link(&mut events, "den", true).await;
    mutes(&rig, &mut events, "den").await;
    rig.daemon.shutdown().await;
}

/// A stream of one device says that device is gone when the file no longer names it, stays open,
/// and reads the device again when the file does; another device's events never come on it.
#[tokio::test]
async fn a_stream_of_one_device_follows_its_name_through_reloads() {
    let rig = Rig::new("one", &[("amp", UNIT)]).await;
    let mut events = rig.daemon.device_events(Some("amp".into()));
    link(&mut events, "amp", true).await;

    rig.runs(&[("den", UNIT)]).await;
    link(&mut events, "amp", false).await;
    let more = tokio::time::timeout(QUIET, events.next()).await;
    assert!(more.is_err(), "another device on the stream: {more:?}");

    // The name comes back on a unit nobody answers for, then on the one that is there.
    rig.runs(&[("den", NOBODY), ("amp", UNIT)]).await;
    link(&mut events, "amp", true).await;
    mutes(&rig, &mut events, "amp").await;
    rig.daemon.shutdown().await;
}

/// A device whose unit id changed is another actor behind the same name: the stream says the link
/// went and follows the new actor.
#[tokio::test]
async fn a_changed_unit_id_moves_the_stream_to_the_new_actor() {
    let rig = Rig::new("unit", &[("amp", NOBODY)]).await;
    let mut events = rig.daemon.device_events(Some("amp".into()));
    assert_eq!(
        next(&mut events).await,
        Event::Connection {
            device: "amp".into(),
            connected: false
        }
    );
    rig.runs(&[("amp", UNIT)]).await;
    link(&mut events, "amp", true).await;
    rig.runs(&[("amp", NOBODY)]).await;
    link(&mut events, "amp", false).await;
    rig.daemon.shutdown().await;
}

/// A reload that keeps an actor, a change of letter case in its name included, says nothing of its
/// link on an open stream, which goes on reading it.
#[tokio::test]
async fn a_reload_that_keeps_the_actor_says_nothing_of_its_link() {
    let rig = Rig::new("kept", &[("amp", UNIT)]).await;
    let mut events = rig.daemon.device_events(Some("amp".into()));
    link(&mut events, "amp", true).await;
    rig.runs(&[("AMP", UNIT), ("den", NOBODY)]).await;
    // Its readings may come; its link is not touched, and the other device is not on the stream.
    let links = tokio::time::timeout(QUIET, async {
        loop {
            match events.next().await {
                Some(Event::Status { device, .. }) => assert!(device.eq_ignore_ascii_case("amp")),
                other => return other,
            }
        }
    })
    .await;
    assert!(links.is_err(), "a kept actor said {links:?}");
    mutes(&rig, &mut events, "AMP").await;
    rig.daemon.shutdown().await;
}
