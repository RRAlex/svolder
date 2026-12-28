// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! A daemon that started where Bluetooth could not be reached: what it answers for a device
//! meanwhile, and how it takes Bluetooth up once it is there.

use std::sync::Mutex;

use svolder_ble::{AbsentTransport, SwitchableTransport};

use super::super::tests::{Behind, DEVICE_BLOCK, daemon, next_link};
use super::super::*;
use crate::locks::locked;
use crate::transport::IfOff;

/// The Bluetooth of a test: which adapters there are, and which were asked for.
#[derive(Default)]
struct Radio {
    /// The adapters there are, the first one first.
    present: Mutex<Vec<&'static str>>,
    /// The adapter each look asked for, in order.
    asked: Mutex<Vec<Option<String>>>,
    /// When each of them did.
    at: Mutex<Vec<tokio::time::Instant>>,
    /// Held by a test for as long as the looks for this adapter are to go unanswered.
    unanswered: Mutex<Option<&'static str>>,
}

impl Radio {
    fn asked(&self) -> Vec<Option<String>> {
        locked(&self.asked).clone()
    }

    /// How many whole seconds after `start` each look was made.
    fn seconds_since(&self, start: tokio::time::Instant) -> Vec<u64> {
        let at = locked(&self.at);
        at.iter().map(|at| (*at - start).as_secs()).collect()
    }
}

/// A daemon in a folder of its own that found no Bluetooth when it started, with the fake device
/// configured and `adapter` named by its command line (`pinned`) or by nothing yet.
struct Without {
    dir: PathBuf,
    path: PathBuf,
    daemon: Arc<Daemon>,
    radio: Arc<Radio>,
}

impl Drop for Without {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

impl Without {
    /// The daemon over `open`, or over a [`Radio`] when there is none.
    fn new(folder: &str, pinned: Option<&str>, open: Option<crate::transport::Opener>) -> Without {
        let dir = std::env::temp_dir().join(format!("svolderd-{folder}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("config.toml");
        std::fs::write(&path, format!("schema = 1\n{DEVICE_BLOCK}")).unwrap();
        let base = daemon();
        let device = Arc::clone(&base.transport);
        let radio = Arc::new(Radio::default());
        let open = open.unwrap_or_else(|| {
            let radio = Arc::clone(&radio);
            Box::new(move |adapter, _, if_off| {
                assert_eq!(if_off, IfOff::Leave, "a look has BlueZ started");
                locked(&radio.asked).push(adapter.map(str::to_string));
                locked(&radio.at).push(tokio::time::Instant::now());
                let unanswered = adapter.is_some() && adapter == *locked(&radio.unanswered);
                let present = locked(&radio.present).clone();
                let found = match adapter {
                    Some(named) => present.into_iter().find(|there| *there == named),
                    None => present.first().copied(),
                };
                let device = Arc::clone(&device);
                Box::pin(async move {
                    // An answer is never there the moment it is asked for.
                    tokio::task::yield_now().await;
                    if unanswered {
                        std::future::pending::<()>().await;
                    }
                    match found {
                        Some(adapter) => {
                            Ok(Arc::new(Behind { adapter, device }) as Arc<dyn Transport>)
                        }
                        None => Err("no Bluetooth adapter found".to_string()),
                    }
                })
            })
        });
        let absent = AbsentTransport::new("no BlueZ".to_string());
        let switch = Arc::new(SwitchableTransport::new(Arc::new(absent)));
        let daemon = Daemon::new(
            Arc::clone(&switch) as Arc<dyn Transport>,
            read(&base.registry).clone(),
            path.clone(),
            path.with_file_name("profiles"),
            PathBuf::from("/nonexistent/svolder.sock"),
            Config::load_from(&path).unwrap(),
        )
        .with_adapter_switch(switch, open, pinned.is_some(), pinned.map(str::to_string))
        .shared();
        Without {
            dir,
            path,
            daemon,
            radio,
        }
    }

    /// The configuration file with `adapter` in it, as a hand edit leaves it.
    fn name_adapter(&self, adapter: &str) {
        let text = format!("schema = 1\nadapter = \"{adapter}\"\n{DEVICE_BLOCK}");
        std::fs::write(&self.path, text).unwrap();
    }

    /// The configured device's row.
    async fn row(&self) -> svolder_ipc::DeviceInfo {
        match self.daemon.handle(Request::Devices).await {
            Response::Devices { devices } => devices.into_iter().next().expect("one device"),
            other => panic!("{other:?}"),
        }
    }

    /// Wait until the device is connected.
    async fn connected(&self) {
        for _ in 0..500 {
            if self.row().await.connected {
                return;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        panic!("never connected: {:?}", self.row().await);
    }
}

/// Once Bluetooth is there the daemon takes it up with no restart and connects its device, and
/// taking it up again changes nothing: no line in the log and no link let go.
#[tokio::test]
async fn bluetooth_that_appears_is_taken_up_once() {
    let fake = crate::transport::opener("fake".into());
    let without = Without::new("bt-appears", None, Some(fake));
    let daemon = &without.daemon;
    daemon.reload_all().await.expect("the first reload");
    assert_eq!(without.row().await.unreachable.as_deref(), Some("no BlueZ"));

    assert!(daemon.take_up_bluetooth().await, "Bluetooth is there");
    without.connected().await;
    assert_eq!(without.row().await.unreachable, None);

    let mut events = daemon.devices()[0].events.subscribe();
    crate::log::hold_lines();
    assert!(daemon.take_up_bluetooth().await, "and still is");
    assert_eq!(
        next_link(&mut events, Duration::from_millis(600)).await,
        None,
        "a second look touched a link"
    );
    assert_eq!(crate::log::held_lines(), []);
    daemon.shutdown().await;
}

/// A daemon that started without Bluetooth goes on looking for it by itself: an adapter that comes
/// up after two looks is found by the third and its device connected, and nothing is looked for
/// afterwards.
#[tokio::test(start_paused = true)]
async fn bluetooth_is_looked_for_until_it_is_there() {
    let without = Without::new("bt-loop", None, None);
    let daemon = &without.daemon;
    daemon.reload_all().await.expect("the first reload");
    let start = tokio::time::Instant::now();
    let looking = {
        let daemon = Arc::clone(daemon);
        tokio::spawn(async move { daemon.wait_for_bluetooth().await })
    };
    tokio::time::sleep(Duration::from_millis(1500)).await;
    assert_eq!(without.radio.seconds_since(start), [0, 1]);
    assert!(!looking.is_finished(), "gave up");

    *locked(&without.radio.present) = vec!["hci0"];
    tokio::time::timeout(Duration::from_secs(5), looking)
        .await
        .expect("still looking")
        .expect("the looks ended in order");
    assert_eq!(daemon.adapter_in_use().as_deref(), Some("hci0"));
    without.connected().await;
    tokio::time::sleep(Duration::from_secs(60)).await;
    assert_eq!(without.radio.seconds_since(start), [0, 1, 3]);
    daemon.shutdown().await;
}

/// In the first minute a look is never more than 5 s after the one before, the pace at which a
/// daemon that stops for want of Bluetooth would be started again; after that it is one every 10 s.
#[tokio::test(start_paused = true)]
async fn bluetooth_is_looked_for_often_at_first() {
    let without = Without::new("bt-pace", None, None);
    let start = tokio::time::Instant::now();
    let looking = tokio::time::timeout(
        Duration::from_millis(80_500),
        without.daemon.wait_for_bluetooth(),
    );
    assert!(looking.await.is_err(), "there is none to find");
    assert_eq!(
        without.radio.seconds_since(start),
        [
            0, 1, 3, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 70, 80
        ]
    );
}

/// `adapter` edited while there is no Bluetooth: the adapter named last is the one looked for
/// from then on and the one taken up, once.
#[tokio::test]
async fn an_adapter_edited_while_bluetooth_is_missing_is_the_one_taken_up() {
    let without = Without::new("bt-edited", None, None);
    let (daemon, radio) = (&without.daemon, &without.radio);
    daemon.reload_all().await.expect("the first reload");
    assert!(!daemon.take_up_bluetooth().await);

    without.name_adapter("hci1");
    daemon.follow_adapter_edit().await;
    assert_eq!(daemon.adapter_in_use(), None);
    assert_eq!(radio.asked(), [None, Some("hci1".to_string())]);

    *locked(&radio.present) = vec!["hci0", "hci1"];
    assert!(daemon.take_up_bluetooth().await);
    assert_eq!(daemon.adapter_in_use().as_deref(), Some("hci1"));
    without.connected().await;
    let looks = radio.asked().len();
    assert!(daemon.take_up_bluetooth().await);
    daemon.follow_adapter_edit().await;
    assert_eq!(radio.asked().len(), looks, "looked again once it was there");
    daemon.shutdown().await;
}

/// `adapter` edited in the middle of a look for the one named before: what that look finds is
/// let go, whether the one named now is there yet or not.
#[tokio::test]
async fn an_adapter_edited_during_a_look_is_the_one_taken_up() {
    let without = Without::new("bt-race", None, None);
    let (daemon, radio) = (&without.daemon, &without.radio);
    without.name_adapter("hci0");
    daemon.reload_all().await.expect("the first reload");
    *locked(&radio.present) = vec!["hci0"];

    let look = daemon.take_up_bluetooth();
    tokio::pin!(look);
    // The look has asked for hci0 and is answered only after the edit.
    let open = radio.asked().len();
    while radio.asked().len() == open {
        assert!(futures::poll!(&mut look).is_pending(), "the look ended");
    }
    without.name_adapter("hci1");
    daemon.follow_adapter_edit().await;
    assert!(!look.await, "the adapter named before was taken up");
    assert_eq!(daemon.adapter_in_use(), None);

    *locked(&radio.present) = vec!["hci0", "hci1"];
    assert!(daemon.take_up_bluetooth().await);
    assert_eq!(daemon.adapter_in_use().as_deref(), Some("hci1"));
    daemon.shutdown().await;
}

/// An adapter the command line names is the one taken up, whatever the file says meanwhile.
#[tokio::test]
async fn a_pinned_adapter_is_taken_up_too() {
    let without = Without::new("bt-pinned", Some("hci2"), None);
    let (daemon, radio) = (&without.daemon, &without.radio);
    without.name_adapter("hci1");
    daemon.reload_all().await.expect("the first reload");
    daemon.follow_adapter_edit().await;
    *locked(&radio.present) = vec!["hci0", "hci1"];
    assert!(!daemon.take_up_bluetooth().await);
    *locked(&radio.present) = vec!["hci0", "hci1", "hci2"];
    assert!(daemon.take_up_bluetooth().await);
    assert_eq!(daemon.adapter_in_use().as_deref(), Some("hci2"));
    assert!(
        radio
            .asked()
            .iter()
            .all(|asked| asked.as_deref() == Some("hci2")),
        "{:?}",
        radio.asked()
    );
    without.connected().await;
    daemon.shutdown().await;
}

/// Every request that needs the device, and a scan, is refused with the missing Bluetooth under
/// the code of a link that is not there, never as a device that was not found; the device is
/// listed with the reason.
#[tokio::test]
async fn a_device_request_without_bluetooth_says_so() {
    let without = Without::new("bt-asked", None, None);
    without.daemon.reload_all().await.expect("the first reload");
    assert_eq!(without.row().await.unreachable.as_deref(), Some("no BlueZ"));
    let device = || Some("amp".to_string());
    let asks = [
        Request::State { device: device() },
        Request::EqShow { device: device() },
        Request::Get {
            device: device(),
            key: "volume".into(),
        },
        Request::Set {
            device: device(),
            key: "volume".into(),
            value: "10".into(),
            step: 1,
            no_wait: false,
            early: false,
        },
        Request::Raw {
            device: device(),
            id: "10".into(),
            value_type: "u8".into(),
            value: "1".into(),
            no_wait: false,
        },
        Request::Scan { window_ms: 10 },
    ];
    for ask in asks {
        let said = format!("{ask:?}");
        let answer = without.daemon.handle(ask).await;
        assert!(
            matches!(&answer, Response::Error { code: CODE_LINK, message, reason: Some(Reason::NoBluetooth) }
                if message.contains("no BlueZ")),
            "{said}: {answer:?}"
        );
    }
    without.daemon.shutdown().await;
}

/// A look that finds nothing warns of nothing, and neither do the device's own attempts, which all
/// fail for that one reason; the reason the device is listed with is the newest one.
#[tokio::test]
async fn a_look_for_bluetooth_that_fails_is_quiet_and_keeps_the_newest_reason() {
    crate::log::hold_lines();
    let without = Without::new("bt-quiet", None, None);
    without.daemon.reload_all().await.expect("the first reload");
    for _ in 0..2 {
        assert!(!without.daemon.take_up_bluetooth().await);
    }
    assert_eq!(
        without.row().await.unreachable.as_deref(),
        Some("no Bluetooth adapter found")
    );
    while without.row().await.retry_in_secs.is_none() {
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    let aloud: Vec<_> = crate::log::held_lines()
        .into_iter()
        .filter(|(level, _)| *level < crate::log::Level::Info)
        .collect();
    assert_eq!(
        aloud,
        [],
        "the look or the device's own failed attempt was said"
    );
    without.daemon.shutdown().await;
}

/// A Bluetooth that takes the question and never answers it holds up nothing else: a reload that
/// comes during the look, or that names the adapter in question, still applies the whole file in
/// less than the time a write waits for it.
#[tokio::test(start_paused = true)]
async fn a_reload_goes_on_while_bluetooth_is_looked_for() {
    let without = Without::new("bt-unsaid", None, None);
    let daemon = &without.daemon;
    without.name_adapter("hci1");
    *locked(&without.radio.unanswered) = Some("hci1");
    let named = tokio::time::timeout(config_write::RELOAD_WAIT, daemon.reload_all());
    assert_eq!(named.await.expect("held by its own look").unwrap(), ["amp"]);

    let looking = {
        let daemon = Arc::clone(daemon);
        tokio::spawn(async move { daemon.take_up_bluetooth().await })
    };
    tokio::time::sleep(Duration::from_millis(1)).await;
    let started = tokio::time::Instant::now();
    assert_eq!(daemon.reload_all().await.unwrap(), ["amp"]);
    assert!(
        started.elapsed() < Duration::from_secs(1),
        "the reload waited {:?} for the look",
        started.elapsed()
    );
    looking.abort();
    daemon.shutdown().await;
}

/// The adapter a walk picks is taken up at once when it is there, and is never called reached
/// while the daemon still has no Bluetooth.
#[tokio::test]
async fn an_adapter_switch_without_bluetooth_says_whether_it_was_reached() {
    let without = Without::new("bt-walk", None, None);
    let (daemon, radio) = (&without.daemon, &without.radio);
    let address = "AA:BB:CC:DD:EE:01";
    let refused = daemon
        .switch_adapter_to(address, "hci0")
        .await
        .expect_err("there is no Bluetooth");
    assert!(refused.contains("no Bluetooth adapter found"), "{refused}");

    // The file names the adapter already, so the reload alone moves nothing.
    *locked(&radio.present) = vec![address];
    daemon
        .switch_adapter_to(address, address)
        .await
        .expect("the adapter is there now");
    assert_eq!(daemon.adapter_in_use().as_deref(), Some(address));
    daemon.shutdown().await;
}
