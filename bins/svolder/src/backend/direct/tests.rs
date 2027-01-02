// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

use svolder_ble::SessionConfig;

use super::test_support::*;
use super::*;
use crate::test_support::globals;
use svolder_ipc::{CODE_LINK, CODE_TIMEOUT};

/// The `passphrase` verb's own path over the fake device, and what the setter it ends
/// with does for a session the device has already turned down.
///
/// Function 250 travels under the code the device expects now, so the verb is no way out
/// of a session the device is refusing: it is turned away before it writes anything, and
/// the user has to open with the code the device wants. What the setter does, wherever it
/// is reached from — this verb, or a reload correcting the configured code — is let the
/// next write be sent for the device to judge instead of refusing it here.
#[tokio::test]
async fn the_passphrase_verb_changes_the_code_and_its_setter_frees_a_refused_session() {
    let (mut backend, _gate) = fake_backend().await;
    let right = Passphrase::from_digits([1, 2, 3, 4]).expect("four digits");
    let changed = Passphrase::from_digits([5, 6, 7, 8]).expect("four digits");

    // The verb tells the device its new code and the session the same, so the write
    // after it is carried by the code the device now expects.
    backend
        .passphrase("5678")
        .await
        .expect("the device takes the new code");
    backend
        .set("input", "4", 1, false)
        .await
        .expect("the session followed the device");

    // A code the device does not expect — what a configuration with the wrong digits
    // leaves a session holding — is refused, and the refusal sticks to the session.
    backend
        .session
        .as_mut()
        .expect("a session")
        .set_passphrase(right);
    let refused = backend
        .set("input", "5", 1, false)
        .await
        .expect_err("the device refuses a frame under the wrong code");
    assert!(refused.to_string().contains("passphrase"), "got {refused}");
    let verb = backend
        .passphrase("1234")
        .await
        .expect_err("function 250 travels under the code the device expects");
    assert!(verb.to_string().contains("passphrase"), "got {verb}");

    // Correcting the code is what frees the session: the next write is sent.
    backend
        .session
        .as_mut()
        .expect("a session")
        .set_passphrase(changed);
    backend
        .set("input", "5", 1, false)
        .await
        .expect("the corrected code is tried on the next write");
}

/// Which adapter a session opens on: the one that was asked for, then the one that last
/// connected this device, then the configured one, then whichever the transport finds
/// first.
#[test]
fn the_adapter_asked_for_comes_first_then_the_last_one_then_the_config() {
    assert_eq!(
        preferred_adapter(Some("hci3"), Some("hci0"), Some("hci1".into())),
        Some("hci3".into())
    );
    assert_eq!(
        preferred_adapter(None, Some("hci0"), Some("hci1".into())),
        Some("hci1".into())
    );
    assert_eq!(
        preferred_adapter(None, Some("hci0"), None),
        Some("hci0".into())
    );
    assert_eq!(preferred_adapter(None, None, None), None);
}

/// A device the adapter holds is selected even though the scan window was quiet: a
/// selector names which device to talk to, and the connection that follows is what
/// settles whether it is still there.
#[tokio::test]
async fn a_device_the_adapter_holds_is_selected_when_the_window_is_quiet() {
    let registry = Registry::builtin().expect("the built-in profiles load");
    let profile = registry.get("gungnir2-v2").expect("a profile").clone();
    let unit: UnitId = "0102030405060708".parse().expect("a valid unit id");
    let passphrase = Passphrase::from_digits([1, 2, 3, 4]).expect("four digits");
    let gate = Arc::new(FakeGate::new(&profile, unit, passphrase));
    gate.quiet_scans();
    let transport = Arc::clone(&gate) as Arc<dyn Transport>;

    let selected = select_device(
        &transport,
        &registry,
        Some("01020304"),
        Duration::from_millis(10),
    )
    .await
    .expect("the held device is selected");
    assert_eq!(selected.advert.unit_id(), unit);
    assert!(
        !selected.heard,
        "an advertisement the adapter holds was not heard by this window"
    );
}

/// The signal an advertisement carries is stamped as heard now only when a window heard it: a
/// held advertisement's strength is whatever BlueZ kept, of unknown age, so a session opened on
/// one lists the device with no signal at all.
#[tokio::test]
async fn a_session_opened_on_a_held_advertisement_stamps_no_signal() {
    let registry = Registry::builtin().expect("the built-in profiles load");
    let profile = registry.get("gungnir2-v2").expect("a profile").clone();
    let unit: UnitId = "0102030405060708".parse().expect("a valid unit id");
    let passphrase = Passphrase::from_digits([1, 2, 3, 4]).expect("four digits");
    let g = Globals {
        device: Some("01020304"),
        ..globals("fake", None)
    };
    let config = Config::default();
    let mut signals = Vec::new();
    for quiet in [false, true] {
        let gate = Arc::new(FakeGate::new(&profile, unit, passphrase));
        if quiet {
            gate.quiet_scans();
        }
        let transport = Arc::clone(&gate) as Arc<dyn Transport>;
        let mut opened = open_over(&g, &config, transport, true, Wire::Fake, None)
            .await
            .expect("the device connects");
        signals.push(opened.own_row().and_then(|row| row.signal));
        opened.close().await;
    }
    assert!(
        signals[0]
            .is_some_and(|signal| signal.dbm == -50 && signal.heard_at_ms > 1_000_000_000_000),
        "a heard advertisement is stamped: {signals:?}"
    );
    assert_eq!(signals[1], None, "a held one is not");
}

/// `status -d <unit id>`'s radio path is one scan, and that scan ends the moment the device
/// is heard; a prefix of the unit id still waits the window out, since it has to see every
/// device it could name. Either way the connect that follows is not another scan.
#[tokio::test(start_paused = true)]
async fn a_full_unit_id_is_reached_with_one_scan_that_stops_at_the_device() {
    let registry = Registry::builtin().expect("the built-in profiles load");
    let profile = registry.get("gungnir2-v2").expect("a profile").clone();
    let unit: UnitId = "0102030405060708".parse().expect("a valid unit id");
    let passphrase = Passphrase::from_digits([1, 2, 3, 4]).expect("four digits");
    for (selector, waits_the_window) in [("0102030405060708", false), ("01020304", true)] {
        let gate = Arc::new(FakeGate::new(&profile, unit, passphrase));
        gate.takes_windows();
        let transport = Arc::clone(&gate) as Arc<dyn Transport>;

        let started = tokio::time::Instant::now();
        let (mut session, ..) = reach(&transport, &registry, None, Some(selector))
            .await
            .expect("the device is reached");
        let took = started.elapsed();

        assert_eq!(gate.listens(), 1, "{selector}: not one scan");
        assert!(session.is_connected(), "{selector}");
        assert_eq!(
            took >= crate::scanning::WINDOW,
            waits_the_window,
            "{selector} took {took:?}"
        );
        session.close().await;
    }
}

/// How long this backend's session gives a running reconnect attempt when it closes,
/// read while the session is still in hand: an attempt carries it off with it.
fn close_grace(backend: &DirectBackend) -> Duration {
    backend
        .session
        .as_ref()
        .expect("a connected backend")
        .config()
        .close_grace
}

/// A dropped link is reported the moment it drops, and the recovery on the call after
/// it: the same two updates the daemon publishes, in the same order, so `watch` prints
/// the same markers whichever backend it is running on.
///
/// The gate is closed over the drop, so the first update cannot be coming from the far
/// side of a reconnect; it is opened again before the second call, which is the one that
/// reconnects. Statuses flow once the link is back.
#[tokio::test]
async fn a_severed_link_reports_the_disconnect_then_the_reconnect() {
    tokio::time::timeout(Duration::from_secs(10), async {
        let (mut backend, gate) = fake_backend().await;
        gate.refuse_connects();
        gate.sever();

        let down = backend.next_status().await.expect("an update");
        assert!(
            matches!(down, Some(Update::Connection { connected: false })),
            "got {down:?}"
        );

        gate.allow_connects();
        let up = backend.next_status().await.expect("an update");
        assert!(
            matches!(up, Some(Update::Connection { connected: true })),
            "got {up:?}"
        );

        // The link is live again: the reconnect asked for the firmware versions again, and the
        // echo of a write comes back as a reading after them.
        for id in ["210.2.1", "210.2.2"] {
            let heard = backend.next_status().await.expect("an update");
            assert!(
                matches!(&heard, Some(Update::Status(vo)) if vo.id == id),
                "got {heard:?}"
            );
        }
        backend
            .set("mute", "on", 1, true)
            .await
            .expect("the write goes through the fresh link");
        let status = backend.next_status().await.expect("an update");
        assert!(
            matches!(&status, Some(Update::Status(vo)) if vo.key.as_deref() == Some("mute")),
            "got {status:?}"
        );
    })
    .await
    .expect("test timed out");
}

/// A reconnect a caller stops waiting for is not a reconnect abandoned.
///
/// The attempt runs in a task of its own, so a front end whose `select!` woke on a tick
/// drops this future without touching it, and finds the same attempt still running on its
/// next call. Every wait below is cut short while the device is out of reach; the one
/// after the gate opens is the one that hears the link is back.
#[tokio::test(start_paused = true)]
async fn a_reconnect_survives_a_cancelled_next_status() {
    let (mut backend, gate) = fake_backend_with(Duration::from_secs(30)).await;
    gate.refuse_connects();
    gate.sever();

    let down = backend.next_status().await.expect("an update");
    assert!(
        matches!(down, Some(Update::Connection { connected: false })),
        "got {down:?}"
    );

    for _ in 0..8 {
        let cut_short =
            tokio::time::timeout(Duration::from_millis(250), backend.next_status()).await;
        assert!(
            cut_short.is_err(),
            "the attempt answered while the device was out of reach"
        );
    }

    gate.allow_connects();
    let up = tokio::time::timeout(Duration::from_secs(5), backend.next_status())
        .await
        .expect("the reconnect answered")
        .expect("an update");
    assert!(
        matches!(up, Some(Update::Connection { connected: true })),
        "got {up:?}"
    );
}

/// Closing during a reconnect waits for the attempt to finish rather than stopping it,
/// and the device ends up released: quitting mid-connect leaves no link nobody owns.
///
/// The connect below succeeds well inside the grace, so the wait is what the connect
/// costs and the gate records the disconnect. Which of the two closes issued it — the
/// attempt's own, or the one the backend runs on the session it takes back — is what
/// [`a_cancelled_reconnect_task_closes_the_session_it_hands_back`] tells apart.
#[tokio::test(start_paused = true)]
async fn closing_during_a_reconnect_waits_for_the_attempt_and_closes_the_session() {
    let connect_time = Duration::from_secs(2);
    let (mut backend, gate) = fake_backend_with(Duration::from_secs(30)).await;
    let grace = close_grace(&backend);
    gate.slow_connects(connect_time);
    gate.sever();
    backend.next_status().await.expect("an update");
    assert!(!gate.closed(), "nothing has been disconnected yet");

    let start = tokio::time::Instant::now();
    backend.close().await;
    let waited = start.elapsed();
    assert!(
        waited >= connect_time,
        "close stopped the attempt instead of waiting for it: {waited:?}"
    );
    assert!(
        waited < grace,
        "close waited {waited:?}, past the grace it gives an attempt"
    );
    assert!(
        gate.closed(),
        "the link the attempt opened was left connected"
    );
}

/// The reconnect task itself closes a session it was carrying when the cancel flag went
/// up, so the link is released even by the paths that never close a session.
///
/// The flag is raised while the attempt is still inside its connect, and the session is
/// then taken back through [`DirectBackend::await_reconnect`], which only takes a session
/// back and never closes one. The gate records the disconnect all the same, so the close
/// can only have come from inside the task.
#[tokio::test(start_paused = true)]
async fn a_cancelled_reconnect_task_closes_the_session_it_hands_back() {
    let (mut backend, gate) = fake_backend_with(Duration::from_secs(30)).await;
    gate.slow_connects(Duration::from_secs(2));
    gate.sever();
    backend.next_status().await.expect("an update");

    backend
        .reconnecting
        .as_ref()
        .expect("a running attempt")
        .cancel
        .store(true, Ordering::SeqCst);
    backend
        .await_reconnect()
        .await
        .expect("the attempt finished")
        .expect("an update");

    assert!(
        gate.closed(),
        "the task handed the session back with the link it opened still up"
    );
    assert!(
        backend
            .session
            .as_ref()
            .is_some_and(|session| !session.is_connected()),
        "the session came back still holding a link"
    );
}

/// A reconnect that outlasts the grace is stopped rather than sat out: quitting a front
/// end mid-reconnect must not wait out the whole connect deadline.
///
/// The device below takes ten seconds to answer a connect and then refuses it, for the
/// thirty seconds the attempt is given, so the wait can only end one way; what this
/// measures is which of the two bounds ended it.
#[tokio::test(start_paused = true)]
async fn closing_during_a_slow_reconnect_stops_it_after_the_grace() {
    let (mut backend, gate) = fake_backend_with(Duration::from_secs(30)).await;
    let grace = close_grace(&backend);
    gate.slow_connects(Duration::from_secs(10));
    gate.refuse_connects();
    gate.sever();
    backend.next_status().await.expect("an update");

    let start = tokio::time::Instant::now();
    backend.close().await;
    let waited = start.elapsed();
    assert!(
        waited >= grace,
        "close did not wait for the attempt at all: {waited:?}"
    );
    assert!(
        waited < grace * 2,
        "close waited {waited:?}, which is the connect deadline and not the grace"
    );
    assert!(
        !gate.closed(),
        "the attempt got as far as a link, so this measured the wrong thing"
    );
    // Stopping the attempt hands the link its connect may still be opening to the
    // transport, which is asked to take it back down before the process leaves.
    assert_eq!(
        gate.settles(),
        1,
        "the stopped attempt left the transport unasked"
    );
    assert_eq!(
        gate.settled(),
        ["0102030405060708".parse::<UnitId>().unwrap()],
        "the close settled other devices' work, or none"
    );
    assert_eq!(
        gate.live_at_settle(),
        Some(0),
        "the close settled before the aborted attempt was dropped"
    );
}

/// A write while a reconnect attempt holds the session says so, and the readings that
/// attempt carried off still answer a read.
#[tokio::test(start_paused = true)]
async fn a_write_while_the_link_reconnects_is_refused_and_the_readings_still_answer() {
    let (mut backend, gate) = fake_backend_with(Duration::from_secs(30)).await;
    gate.refuse_connects();
    gate.sever();
    backend.next_status().await.expect("an update");

    for write in ["a literal value", "a step from the last one"] {
        let refusal = match write {
            "a literal value" => backend.set("mute", "on", 1, true).await,
            _ => backend.set("volume", "up", 1, true).await,
        }
        .expect_err("there is no link to write through");
        assert!(
            refusal.to_string().contains("reconnecting"),
            "{write}: {refusal}"
        );
    }
    assert!(
        backend.snapshot().is_err(),
        "a snapshot during a reconnect reports a read that never reached the device"
    );
    assert!(
        !backend.state().is_empty(),
        "the renderer still has the last known values to draw"
    );
}

/// A device that never comes back is still reported as gone: the disconnect comes first,
/// and the call after it is the one that spends the connect deadline and gives up.
#[tokio::test]
async fn a_device_that_does_not_come_back_reports_the_disconnect_then_gives_up() {
    tokio::time::timeout(Duration::from_secs(10), async {
        let (mut backend, gate) = fake_backend().await;
        gate.refuse_connects();
        gate.sever();

        let down = backend.next_status().await.expect("an update");
        assert!(
            matches!(down, Some(Update::Connection { connected: false })),
            "got {down:?}"
        );
        let given_up = backend.next_status().await.expect("an update");
        assert!(given_up.is_none(), "got {given_up:?}");
    })
    .await
    .expect("test timed out");
}

/// A `-d` that is a configured device's unit id, or a prefix of it, names that device, so
/// its configured name is what a backend opened on it answers.
#[test]
fn a_unit_id_or_a_prefix_of_it_selects_the_configured_device() {
    let config = Config::parse(
        "schema = 1\n\
         [[device]]\nname = \"desk\"\nudid = \"0102030405060708\"\n\
         [[device]]\nname = \"amp\"\nudid = \"0102aaaaaaaaaaaa\"\n",
    )
    .expect("a valid configuration");
    let name = |selector: &str| {
        choose_configured(&config, Some(selector)).map(|device| device.name.as_str())
    };
    assert_eq!(name("desk"), Some("desk"), "the name still selects");
    assert_eq!(name("0102030405060708"), Some("desk"), "a whole unit id");
    assert_eq!(name("010203"), Some("desk"), "a prefix only one device has");
    assert_eq!(name("0102AAAA"), Some("amp"), "case aside");
    assert_eq!(
        name("0102"),
        None,
        "a prefix two devices share names neither"
    );
    assert_eq!(name(""), None, "an empty selector names nothing");
    assert_eq!(name("ffff"), None, "a unit id nothing is configured for");
}

/// A backend over the fake device, whose code is `1234`, holding a session keyed from `entry`
/// and an advertisement that says `shown` (`None` for the device's own, and `Some("4321")` for
/// one older than its code), as `open` leaves one after its connect. `generic` reads the device
/// through a profile that names no function, so the connect's refresh proves nothing.
async fn judged_backend(
    entry: &str,
    shown: Option<&str>,
    generic: bool,
) -> (DirectBackend, Arc<FakeGate>) {
    let registry = Registry::builtin().expect("the built-in profiles load");
    let profile = match generic {
        true => Registry::generic(0),
        false => registry.get("gungnir2-v2").expect("a profile").clone(),
    };
    backend_of(entry, shown, profile).await
}

/// The same on a device of `profile`.
async fn backend_of(
    entry: &str,
    shown: Option<&str>,
    profile: Profile,
) -> (DirectBackend, Arc<FakeGate>) {
    let registry = Registry::builtin().expect("the built-in profiles load");
    let unit: UnitId = "0102030405060708".parse().expect("a valid unit id");
    let device = Passphrase::from_digits([1, 2, 3, 4]).expect("four digits");
    let gate = Arc::new(FakeGate::new(&profile, unit, device));
    let mut advert = gate.advertisement();
    if let Some(code) = shown {
        advert.manufacturer.encrypted_passphrase = Passphrase::encrypt(
            Passphrase::from_text(code).expect("four digits").encoded(),
            Passphrase::advert_key(unit),
        );
    }
    let keyed = match entry {
        "auto" => advert.manufacturer.passphrase(),
        text => Passphrase::from_text(text).expect("an entry"),
    };
    let config = SessionConfig {
        write_spacing: Duration::from_millis(1),
        firmware_delay: Duration::from_millis(1),
        drain_idle: Duration::from_millis(10),
        ..SessionConfig::default()
    };
    let mut session = Session::with_config(
        Arc::clone(&gate) as Arc<dyn Transport>,
        advert,
        profile.clone(),
        keyed,
        config,
    );
    session.connect().await.expect("the fake device connects");
    let mut backend = DirectBackend {
        transport: Arc::clone(&gate) as Arc<dyn Transport>,
        registry,
        session: Some(session),
        profile,
        configured: Some("fake".into()),
        entry: None,
        passphrase: entry.into(),
        note: None,
        entry_waits: false,
        episode: Episode::default(),
        reconnecting: None,
        last_state: DeviceState::default(),
        sent: HashMap::new(),
        warnings: Vec::new(),
        heard_ms: None,
        waiting: None,
        behind: VecDeque::new(),
    };
    // The firmware answers a link that was not refused brings come before anything a case sends.
    let asked = match backend.session.as_ref().is_some_and(|s| s.refused()) {
        true => 0,
        false => backend.profile.firmware_subsystems.len(),
    };
    for _ in 0..asked {
        let heard = backend.next_status().await.expect("an update");
        assert!(
            matches!(&heard, Some(Update::Status(vo)) if vo.id.starts_with("210.2.")),
            "the connect's firmware answers come first: {heard:?}"
        );
    }
    backend.judge_passphrase();
    (backend, gate)
}

/// A configured code the advertisement does not match, which the device refuses, earns a note
/// and changes nothing the backend does; `auto` never does; and the line the verb prints names
/// the device and the fix and carries no digit.
#[tokio::test]
async fn a_configured_code_that_differs_earns_a_note_and_auto_never_does() {
    let backend = judged_backend("9999", None, false).await.0;
    assert_eq!(backend.passphrase_note(), Some(PassphraseNote::Differs));
    let line = crate::backend::Backend::Direct(Box::new(backend))
        .passphrase_note_line()
        .await
        .expect("a line");
    assert!(line.starts_with("fake: "), "{line}");
    assert!(line.contains("`auto`"), "{line}");
    assert!(!line.chars().any(|c| c.is_ascii_digit()), "{line}");

    for shown in [None, Some("4321"), Some("none")] {
        let auto = judged_backend("auto", shown, false).await.0;
        assert_eq!(auto.passphrase_note(), None, "auto against {shown:?}");
    }
    let none = judged_backend("none", None, false).await.0;
    assert_eq!(none.passphrase_note(), Some(PassphraseNote::NoneConfigured));
    let digits = judged_backend("9999", Some("none"), false).await.0;
    assert_eq!(
        digits.passphrase_note(),
        Some(PassphraseNote::NoCodeAdvertised)
    );
}

/// A device that answered the connect's refresh in full has shown the code works, so an
/// advertisement older than its code leaves no note.
#[tokio::test]
async fn the_connect_burst_clears_a_note_an_old_advertisement_would_earn() {
    let proven = judged_backend("1234", Some("4321"), false).await.0;
    assert_eq!(proven.passphrase_note(), None);
}

/// The echo of a waited `set` takes the note away where the connect's refresh proved nothing,
/// and a `set` that does not wait leaves it: no echo has been read.
#[tokio::test]
async fn the_echo_of_a_waited_set_clears_the_note() {
    let (mut backend, _gate) = judged_backend("1234", Some("4321"), true).await;
    assert_eq!(backend.passphrase_note(), Some(PassphraseNote::Differs));
    backend
        .raw("10", "u8", "90", true)
        .await
        .expect("a write that waits for nothing");
    assert_eq!(backend.passphrase_note(), Some(PassphraseNote::Differs));
    backend
        .raw("10", "u8", "91", false)
        .await
        .expect("the device echoes");
    assert_eq!(backend.passphrase_note(), None);
}

/// A reconnect judges again: the refresh it takes is what shows the code works, so a note held
/// from before the link dropped is gone once the device has answered it in full.
#[tokio::test]
async fn a_reconnect_that_the_device_answers_clears_the_note() {
    let (mut backend, gate) = judged_backend("1234", Some("4321"), false).await;
    // What an earlier link that proved nothing would have left behind.
    backend.note = Some(PassphraseNote::Differs);
    gate.sever();
    assert!(matches!(
        backend.next_status().await,
        Ok(Some(Update::Connection { connected: false }))
    ));
    assert!(matches!(
        backend.next_status().await,
        Ok(Some(Update::Connection { connected: true }))
    ));
    assert_eq!(backend.passphrase_note(), None);
}

/// A refusal that arrives after the connect's burst showed the code works ends the proof, and
/// the backend judges after the status it reads: the verdict the old advertisement earns is back.
#[tokio::test]
async fn a_refusal_after_a_proof_brings_the_note_back() {
    let (mut backend, gate) = judged_backend("1234", Some("4321"), false).await;
    assert_eq!(backend.passphrase_note(), None);
    gate.push(&[Message::status(
        svolder_proto::function::PASSPHRASE_REJECTED,
        Value::Bool(true),
    )]);
    assert!(matches!(
        backend.next_status().await,
        Ok(Some(Update::Status(_)))
    ));
    assert_eq!(backend.passphrase_note(), Some(PassphraseNote::Differs));
}

/// A direct session takes the entry saved for its own device in, as a daemon does: an entry that
/// means the code the session proved leaves no note, however old the advertisement, and a
/// corrected entry re-keys a refused session and clears the note.
#[tokio::test]
async fn a_saved_entry_is_taken_in_by_a_direct_session_like_a_daemon_takes_it() {
    let entry = |text: &str| DeviceConfig {
        name: "fake".into(),
        udid: "0102030405060708".into(),
        profile: None,
        passphrase: text.into(),
        inputs: Default::default(),
    };
    // Proven on 1234 under an advertisement older than the code: saving the same entry again
    // says nothing.
    let (backend, _gate) = judged_backend("1234", Some("4321"), false).await;
    let mut whole = crate::backend::Backend::Direct(Box::new(backend));
    assert_eq!(whole.passphrase_note_for(&entry("1234")).await, None);

    // Refused on 9999; the corrected entry re-keys the session, clears the note, and the next
    // write goes through.
    let (mut backend, _gate) = judged_backend("9999", None, false).await;
    assert_eq!(backend.passphrase_note(), Some(PassphraseNote::Differs));
    backend.adopt_entry("auto");
    assert_eq!(backend.passphrase_note(), None);
    backend
        .raw("10", "u8", "90", false)
        .await
        .expect("the corrected code is tried on the next write");

    // An entry saved for another device is not this session's to judge.
    let (backend, _gate) = judged_backend("9999", None, false).await;
    let mut whole = crate::backend::Backend::Direct(Box::new(backend));
    let other = DeviceConfig {
        name: "other".into(),
        ..entry("9999")
    };
    assert_eq!(whole.passphrase_note_for(&other).await, None);

    // A changed code in the file that the device does not hold earns the note.
    let (backend, _gate) = judged_backend("1234", None, false).await;
    let mut whole = crate::backend::Backend::Direct(Box::new(backend));
    assert_eq!(
        whole.passphrase_note_for(&entry("9999")).await,
        Some(PassphraseNote::Differs)
    );
}

/// After the passphrase verb the session's copy of the advertisement carries the new code, so
/// what `auto` means and the verdict agree with what the device now holds.
#[tokio::test]
async fn the_passphrase_verb_updates_the_advertisement_the_session_holds() {
    let (mut backend, _gate) = judged_backend("auto", None, false).await;
    backend
        .passphrase("5678")
        .await
        .expect("the device takes it");
    let held = backend
        .session
        .as_ref()
        .expect("a session")
        .advertisement()
        .manufacturer
        .passphrase();
    assert_eq!(held.digits(), [5, 6, 7, 8]);
}

/// A waited `set` that the device refuses ends a proof too: the backend judges on the error, so
/// the verdict the old advertisement earns is back.
#[tokio::test]
async fn a_refused_waited_set_brings_the_note_back() {
    let (mut backend, gate) = judged_backend("1234", Some("4321"), false).await;
    assert_eq!(backend.passphrase_note(), None);
    gate.push(&[Message::status(
        svolder_proto::function::PASSPHRASE_REJECTED,
        Value::Bool(true),
    )]);
    let refused = backend.raw("10", "u8", "90", false).await;
    assert!(refused.is_err(), "the device refused the set");
    assert_eq!(backend.passphrase_note(), Some(PassphraseNote::Differs));
}

/// An entry saved while a reconnect attempt holds the session is kept and applied when the
/// session is back, so the reconnected session runs on the corrected code.
#[tokio::test]
async fn an_entry_saved_during_a_reconnect_is_applied_when_the_session_is_back() {
    let (mut backend, gate) = judged_backend("9999", None, false).await;
    assert_eq!(backend.passphrase_note(), Some(PassphraseNote::Differs));
    gate.sever();
    assert!(matches!(
        backend.next_status().await,
        Ok(Some(Update::Connection { connected: false }))
    ));
    assert!(backend.session.is_none(), "a reconnect holds the session");
    backend.adopt_entry("auto");
    assert!(matches!(
        backend.next_status().await,
        Ok(Some(Update::Connection { connected: true }))
    ));
    assert_eq!(backend.passphrase_note(), None);
    backend
        .raw("10", "u8", "90", false)
        .await
        .expect("the session came back on the corrected code");
}

mod refusal;

/// A step from a reading the session has not had is refused with code 4 and the inspect step;
/// with no session at all, it is the link that is missing, code 3.
#[tokio::test]
async fn a_step_with_no_reading_to_step_from_is_refused_with_code_4() {
    let (mut backend, gate) = fake_backend().await;
    let profile = Registry::builtin()
        .expect("the built-in profiles load")
        .get("gungnir2-v2")
        .expect("a built-in profile")
        .clone();
    // A session that has not connected holds no reading at all.
    backend.session = Some(Session::new(
        Arc::clone(&gate) as Arc<dyn Transport>,
        gate.advertisement(),
        profile,
        Passphrase::from_digits([1, 2, 3, 4]).expect("four digits"),
    ));
    for value in ["up", "down"] {
        match backend.set("volume", value, 1, false).await {
            Err(WriteError::Refused {
                code: CODE_TIMEOUT,
                message,
                next,
            }) => {
                assert_eq!(message, "no current value for volume");
                assert_eq!(next, crate::recovery::INSPECT);
            }
            other => panic!("{value}: got {other:?}"),
        }
    }
    backend.session = None;
    match backend.set("volume", "up", 1, false).await {
        Err(WriteError::Refused {
            code: CODE_LINK,
            message,
            ..
        }) => {
            assert_eq!(message, "no session was opened for this verb");
        }
        other => panic!("got {other:?}"),
    }
}

#[test]
fn the_adapter_named_for_a_session_wins_over_the_one_the_transport_reports() {
    assert_eq!(
        adapter_taken(Some("hci1"), Some("hci0")),
        Some("hci1".to_string())
    );
}

#[test]
fn the_transports_adapter_is_taken_when_none_was_named() {
    assert_eq!(adapter_taken(None, Some("hci2")), Some("hci2".to_string()));
}

#[test]
fn no_adapter_is_recorded_when_none_was_named_or_reported() {
    assert_eq!(adapter_taken(None, None), None);
}

/// A step after a lowering sent without waiting starts from the lowering, not from the level the
/// session still shows before the lowering's echo: a `down` is one below it and an `up` one
/// above it, never a step from the old, louder level.
#[tokio::test]
async fn a_step_after_a_lowering_sent_without_waiting_starts_from_the_lowering() {
    for (way, expected) in [("down", 49), ("up", 51)] {
        let (mut backend, _gate) = fake_backend().await;
        backend
            .set("volume", "120", 1, false)
            .await
            .expect("the device echoes");
        backend
            .set("volume", "50", 1, true)
            .await
            .expect("a write that waits for nothing");
        backend
            .set("volume", way, 1, true)
            .await
            .expect("a write that waits for nothing");
        // The device echoes the lowering, then the step.
        let mut volume = Vec::new();
        while volume.len() < 2 {
            let status = tokio::time::timeout(
                Duration::from_secs(2),
                backend.session.as_mut().expect("a session").next_status(),
            )
            .await
            .expect("an echo in time")
            .expect("the link holds")
            .expect("a status");
            if status.id.as_slice() == [10] {
                volume.push(status.value.as_i64());
            }
        }
        assert_eq!(volume, [Some(50), Some(expected)], "{way}");
    }
}

/// Two quick steps after a lowering sent without waiting never undo it: the second goes on from
/// the first, so the two move two steps, never louder than the lowering plus two. Once the
/// lowering has been read back, a `down` goes below it.
#[tokio::test]
async fn two_quick_steps_after_a_lowering_sent_without_waiting_never_undo_it() {
    for (first, second, unheard, heard) in [
        ("down", "down", [50, 49, 48], [50, 49, 48]),
        ("up", "up", [50, 51, 52], [50, 51, 52]),
        ("down", "up", [50, 49, 50], [50, 49, 50]),
        ("up", "down", [50, 51, 50], [50, 51, 49]),
    ] {
        for (deaf, expected) in [(true, unheard), (false, heard)] {
            let (mut backend, gate) = fake_backend().await;
            backend
                .set("volume", "120", 1, false)
                .await
                .expect("the device echoes");
            gate.hear_nothing(deaf);
            let mut volume = Vec::new();
            for way in ["50", first, second] {
                backend
                    .set("volume", way, 1, true)
                    .await
                    .expect("a write that waits for nothing");
                volume.push(gate.volume().expect("a volume"));
            }
            assert_eq!(volume, expected, "{first}, {second}, deaf {deaf}");
        }
    }
}

/// The volume echoes the device sends next, `count` of them.
async fn volume_echoes(backend: &mut DirectBackend, count: usize) -> Vec<i64> {
    let mut volume = Vec::new();
    while volume.len() < count {
        let status = tokio::time::timeout(
            Duration::from_secs(2),
            backend.session.as_mut().expect("a session").next_status(),
        )
        .await
        .expect("an echo in time")
        .expect("the link holds")
        .expect("a status");
        if status.id.as_slice() == [10] {
            volume.push(status.value.as_i64().expect("a number"));
        }
    }
    volume
}

/// Quick steps before any echo chain: each goes on from the step before it, held at two steps
/// above the reading, as the daemon's writer chains them. With the echoes in, each counts.
#[tokio::test]
async fn two_quick_steps_on_a_direct_session_move_two_steps() {
    for (deaf, expected) in [(true, [64, 65, 66, 66]), (false, [64, 65, 66, 67])] {
        let (mut backend, gate) = fake_backend().await;
        backend
            .set("volume", "63", 1, false)
            .await
            .expect("the device echoes");
        gate.hear_nothing(deaf);
        let mut volume = Vec::new();
        for _ in expected {
            backend
                .set("volume", "up", 1, true)
                .await
                .expect("a write that waits for nothing");
            volume.push(gate.volume().expect("a volume"));
        }
        assert_eq!(volume, expected, "deaf {deaf}");
    }
}

/// The volume's function on a Kara.
const KARA_VOLUME: FunctionId = FunctionId::one(6);

/// A backend on a Kara that walks its volume, which stands at `raw`, at some tenth of a real one's
/// times.
async fn walking(raw: u8) -> (DirectBackend, Arc<FakeGate>) {
    let registry = Registry::builtin().expect("the built-in profiles load");
    let mut profile = registry.get("kara").expect("a profile").clone();
    profile.pace.write_settle_ms = 20;
    profile.pace.walk_step_ms = 20;
    let (mut backend, gate) = backend_of("1234", None, profile).await;
    gate.set_raw(KARA_VOLUME, Value::U8(raw));
    gate.push(&[Message::status(KARA_VOLUME, Value::U8(raw))]);
    updates(&mut backend, 100).await;
    (backend, gate)
}

/// On a device that walks its volume a waited level is answered as on its way, with where it is and
/// where it ends, and presses in the middle of the walk go on from there.
#[tokio::test]
async fn a_level_on_its_way_is_answered_as_one_and_stepped_from() {
    let (mut backend, gate) = walking(30).await;
    let said = backend.set("volume", "50", 1, false).await;
    let said = said.expect("an answer").expect("a reading");
    assert_eq!(said.ends_at(), Some(50), "{said:?}");
    assert!(said.raw.as_i64().is_some_and(|raw| raw < 40), "{said:?}");
    for _ in 0..3 {
        let up = backend.set("volume", "up", 1, true).await;
        up.expect("a write that waits for nothing");
    }
    updates(&mut backend, 1500).await;
    assert_eq!(gate.stands(KARA_VOLUME), Some(53));
}

/// A press down in the middle of a long way up ends it where the volume is; right after two up it takes
/// one of them back.
#[tokio::test]
async fn a_press_down_ends_a_long_way_up_and_takes_a_quick_press_back() {
    for _ in 0..5 {
        let (mut backend, gate) = walking(30).await;
        let set = backend.set("volume", "80", 1, true).await;
        set.expect("a write that waits for nothing");
        updates(&mut backend, 300).await;
        let reads = gate.stands(KARA_VOLUME).expect("a level");
        assert!((33..70).contains(&reads), "{reads}");
        let down = backend.set("volume", "down", 1, true).await;
        down.expect("a write that waits for nothing");
        updates(&mut backend, 1500).await;
        let ends = gate.stands(KARA_VOLUME).expect("a level");
        assert!(
            (reads - 2..=reads + 1).contains(&ends),
            "{ends} from {reads}"
        );
    }
    let (mut backend, gate) = walking(30).await;
    for way in ["up", "up", "down"] {
        let press = backend.set("volume", way, 1, true).await;
        press.expect("a write that waits for nothing");
        updates(&mut backend, 10).await;
    }
    updates(&mut backend, 1500).await;
    assert_eq!(gate.stands(KARA_VOLUME), Some(31));
}

/// A step of the terminal's bar below where the walk ends is no raise, wherever the volume is by then,
/// and one above it is only from there.
#[tokio::test]
async fn a_bars_step_in_a_walk_is_judged_from_where_it_ends() {
    for (raw, from, ends) in [(45, 32, 45), (60, 50, 60), (60, 32, 50)] {
        let (mut backend, gate) = walking(30).await;
        let set = backend.set("volume", "50", 1, false).await;
        set.expect("an answer");
        let step = backend.set_from("volume", raw, from).await;
        step.expect("an answer");
        updates(&mut backend, 1500).await;
        assert_eq!(gate.stands(KARA_VOLUME), Some(ends), "{raw} from {from}");
    }
}

/// A waited lowering whose echo never comes may have landed: a step after it goes on from the
/// lowering, not from the louder reading the session still shows.
#[tokio::test]
async fn a_step_after_a_waited_lowering_that_timed_out_steps_from_the_lowering() {
    let (mut backend, gate) = fake_backend().await;
    backend
        .set("volume", "120", 1, false)
        .await
        .expect("the device echoes");
    gate.hear_nothing(true);
    match backend.set("volume", "50", 1, false).await {
        Err(WriteError::Ble(BleError::Timeout(_))) => {}
        other => panic!("got {other:?}"),
    }
    gate.hear_nothing(false);
    backend
        .set("volume", "down", 1, true)
        .await
        .expect("a write that waits for nothing");
    assert_eq!(volume_echoes(&mut backend, 1).await, [49]);
}

/// A write that is turned away leaves the step sent before it alone: a lowering still on its way
/// is stepped from after a refused write, never undone by working from the reading it has not
/// changed yet.
#[tokio::test]
async fn a_step_after_a_refused_write_goes_on_from_the_lowering_before_it() {
    for (way, expected) in [("up", 51), ("down", 49)] {
        let (mut backend, _gate) = fake_backend().await;
        backend
            .set("volume", "120", 1, false)
            .await
            .expect("the device echoes");
        backend
            .set("volume", "50", 1, true)
            .await
            .expect("a write that waits for nothing");
        assert!(backend.set("volume", "200", 1, true).await.is_err());
        backend
            .set("volume", way, 1, true)
            .await
            .expect("a write that waits for nothing");
        assert_eq!(
            volume_echoes(&mut backend, 2).await,
            [50, expected],
            "{way}"
        );
    }
}

/// The volume statuses `count` reads of the session bring, read as the TUI loop reads them.
async fn read_volume(backend: &mut DirectBackend, count: usize) -> Vec<i64> {
    let mut volume = Vec::new();
    while volume.len() < count {
        let update = tokio::time::timeout(Duration::from_secs(2), backend.next_status())
            .await
            .expect("a status in time")
            .expect("the link holds")
            .expect("an update");
        if let Update::Status(status) = update
            && status.key.as_deref() == Some("volume")
        {
            volume.push(status.raw.as_i64().expect("a number"));
        }
    }
    volume
}

/// A step after the reading showed what was sent, and the knob turned since, goes on from the
/// knob: the note of a step that was read back or answered is gone, so it is never stepped from
/// a level above the knob's.
#[tokio::test]
async fn a_step_after_its_note_was_read_back_and_the_knob_turned_steps_from_the_knob() {
    // A waited write that was answered, then the knob.
    let (mut backend, gate) = fake_backend().await;
    backend
        .set("volume", "65", 1, false)
        .await
        .expect("an echo");
    gate.turn_knob(63);
    assert_eq!(read_volume(&mut backend, 1).await, [63]);
    backend.set("volume", "up", 1, true).await.expect("a step");
    assert_eq!(read_volume(&mut backend, 1).await, [64]);

    // Two quick steps whose echoes were both read, then the knob.
    for (start, knob, expected) in [(63u8, 40u8, 41i64), (93, 93, 94)] {
        let (mut backend, gate) = fake_backend().await;
        backend
            .set("volume", &start.to_string(), 1, false)
            .await
            .expect("an echo");
        for _ in 0..2 {
            backend.set("volume", "up", 1, true).await.expect("a step");
        }
        assert_eq!(
            read_volume(&mut backend, 2).await,
            [i64::from(start) + 1, i64::from(start) + 2]
        );
        gate.turn_knob(knob);
        assert_eq!(read_volume(&mut backend, 1).await, [i64::from(knob)]);
        backend.set("volume", "up", 1, true).await.expect("a step");
        assert_eq!(read_volume(&mut backend, 1).await, [expected], "{start}");
    }
}

/// A step right after a reconnect the device has said nothing on is refused rather than taken from
/// the reading kept from before, which a knob turned meanwhile leaves far too loud; the refusal
/// has the device asked again, and the next step goes from what it says.
#[tokio::test(start_paused = true)]
async fn a_step_does_not_go_from_a_reading_kept_from_before_the_link() {
    let (mut backend, gate) = fake_backend().await;
    backend
        .set("volume", "100", 1, false)
        .await
        .expect("an echo");
    gate.hear_nothing(true);
    gate.sever();
    for up in [false, true] {
        let update = backend.next_status().await.expect("an update");
        assert!(
            matches!(update, Some(Update::Connection { connected }) if connected == up),
            "got {update:?}"
        );
    }
    let kept = |backend: &DirectBackend| {
        let state = backend.state();
        let volume = state.iter().find(|v| v.key.as_deref() == Some("volume"));
        volume.expect("a volume").kept
    };
    assert!(kept(&backend), "the reading is not said to be kept");
    let refused = backend.set("volume", "down", 1, true).await;
    assert!(
        matches!(&refused, Err(WriteError::Refused { code: CODE_TIMEOUT, message, .. })
            if message == "no current value for volume"),
        "got {refused:?}"
    );
    gate.hear_nothing(false);
    assert_eq!(read_volume(&mut backend, 1).await, [100]);
    backend
        .set("volume", "down", 1, true)
        .await
        .expect("a step");
    assert_eq!(read_volume(&mut backend, 1).await, [99]);
    assert!(!kept(&backend));
}

/// The level a step that was not written is answered with.
fn instead(step: Stepped) -> Option<i64> {
    match step {
        Stepped::Instead(vo) => vo.raw.as_i64(),
        _ => None,
    }
}

/// A step worked out from a level the device has left since, by its knob, is not taken for a raise
/// or a lowering of that level: a raise is not written and is answered with the reading, and a
/// lowering goes no higher than the knob.
#[tokio::test(start_paused = true)]
async fn a_step_from_a_level_the_knob_has_left_never_raises_the_volume() {
    // The step asked, the reading it is answered with, the level written last.
    for (raw, back, written) in [(104, Some(40), 104), (102, None, 40)] {
        let (mut backend, gate) = fake_backend().await;
        backend
            .set("volume", "103", 1, false)
            .await
            .expect("an echo");
        let sent = backend.set_from("volume", 104, 103).await.expect("sent");
        assert_eq!(sent, Stepped::Sent, "from the level it reads");
        assert_eq!(read_volume(&mut backend, 1).await, [104]);
        gate.turn_knob(40);
        assert_eq!(read_volume(&mut backend, 1).await, [40]);
        let answer = backend.set_from("volume", raw, 103).await;
        assert_eq!(instead(answer.expect("taken")), back, "{raw}");
        assert_eq!(gate.volume(), Some(written), "{raw}");
    }
}

/// A knob turned down whose report has arrived and is not read yet counts by the time a step goes out:
/// a press goes from there, and so does the one after it; a climb's step up and a lowering that is
/// above it are not written, and are answered with it.
#[tokio::test(start_paused = true)]
async fn a_step_is_looked_at_once_more_as_it_goes_out() {
    let raw = |answer: Option<ValueObject>| answer.and_then(|vo| vo.raw.as_i64());
    for no_wait in [false, true] {
        for (way, landed) in [("up", [11, 12]), ("down", [9, 8])] {
            let (mut backend, gate) = fake_backend().await;
            backend
                .set("volume", "63", 1, false)
                .await
                .expect("an echo");
            gate.turn_knob(10);
            for landed in landed {
                let answer = backend.set("volume", way, 1, no_wait).await;
                let answer = raw(answer.expect("a step"));
                assert_eq!(answer, (!no_wait).then_some(landed), "{way}, {no_wait}");
                assert_eq!(gate.volume(), Some(landed), "{way}, no wait {no_wait}");
            }
        }
    }
    for step in [104, 102] {
        let (mut backend, gate) = fake_backend().await;
        backend
            .set("volume", "103", 1, false)
            .await
            .expect("an echo");
        gate.turn_knob(40);
        let answer = backend.set_from("volume", step, 103).await;
        assert_eq!(instead(answer.expect("taken")), Some(40), "{step}");
        assert_eq!(gate.volume(), Some(103), "nothing is written for {step}");
    }
}

/// A press behind others whose echoes are not read yet goes as far as it was asked to go from a
/// knob turned down after them, above the level last read or below it: they are not counted once
/// more.
#[tokio::test(start_paused = true)]
async fn a_press_after_a_knob_turned_down_does_not_count_the_ones_before_it_again() {
    for (by, knob) in [(1, 65), (1, 40), (10, 84), (10, 40)] {
        for no_wait in [false, true] {
            let (mut backend, gate) = fake_backend().await;
            backend
                .set("volume", "63", 1, false)
                .await
                .expect("an echo");
            for _ in 0..3 {
                backend.set("volume", "up", by, true).await.expect("a step");
            }
            gate.turn_knob(knob);
            let pressed = backend.set("volume", "up", by, no_wait).await;
            pressed.expect("a step");
            let case = format!("by {by}, knob at {knob}, no wait {no_wait}");
            assert_eq!(gate.volume(), Some(i64::from(knob) + by), "{case}");
        }
    }
}

/// Nor is one from a level kept from before a lost link: until the device reports, a raise is not
/// written and is answered with the reading, said to be kept, and a lowering waits. It goes out two
/// seconds later where the device says nothing, to three quarters at most.
#[tokio::test(start_paused = true)]
async fn a_step_from_a_level_kept_from_before_the_link_is_no_raise_of_it() {
    let (mut backend, gate) = fake_backend().await;
    backend
        .set("volume", "103", 1, false)
        .await
        .expect("an echo");
    gate.hear_nothing(true);
    gate.sever();
    for _ in 0..2 {
        backend.next_status().await.expect("an update");
    }
    let raise = backend.set_from("volume", 104, 103).await;
    let Ok(Stepped::Instead(raise)) = raise else {
        panic!("written: {raise:?}");
    };
    assert_eq!((raise.raw.as_i64(), raise.kept), (Some(103), true));
    assert_eq!(gate.volume(), Some(103));
    let lowering = backend.set_from("volume", 102, 103).await;
    assert_eq!(lowering.expect("taken"), Stepped::Waits);
    updates(&mut backend, 1900).await;
    assert_eq!(gate.volume(), Some(103), "still waiting");
    updates(&mut backend, 200).await;
    assert_eq!(gate.volume(), Some(95));
}

/// A backend whose volume read 100 before its link was lost, on a new link on which the device has
/// not said that it stands at `stands`.
async fn back_at(stands: u8) -> (DirectBackend, Arc<FakeGate>) {
    back_muted(stands, false).await
}

/// The same, muted or not, which it has said before its link was lost.
async fn back_muted(stands: u8, muted: bool) -> (DirectBackend, Arc<FakeGate>) {
    back_over(fake_backend().await, stands, muted).await
}

/// The same over the backend `of`.
async fn back_over(
    of: (DirectBackend, Arc<FakeGate>),
    stands: u8,
    muted: bool,
) -> (DirectBackend, Arc<FakeGate>) {
    let (mut backend, gate) = of;
    let mute = if muted { "on" } else { "off" };
    for (key, value) in [("volume", "100"), ("mute", mute)] {
        let set = backend.set(key, value, 1, false).await;
        set.expect("an echo");
    }
    gate.hear_nothing(true);
    gate.sever();
    for _ in 0..2 {
        backend.next_status().await.expect("an update");
    }
    gate.set_raw(FunctionId::one(10), Value::U8(stands));
    gate.hear_nothing(false);
    (backend, gate)
}

/// The updates of the next `span`, read as the terminal reads them.
async fn updates(backend: &mut DirectBackend, span: u64) {
    let until = tokio::time::Instant::now() + Duration::from_millis(span);
    while let Ok(update) = tokio::time::timeout_at(until, backend.next_status()).await {
        update.expect("an update");
    }
}

/// A lowering that waits is written once the device has said where the volume stands, and only
/// where that is louder: the volume is left at the lower of the two, and the newest step counts
/// alone.
#[tokio::test(start_paused = true)]
async fn a_lowering_that_waits_leaves_the_volume_at_the_lower_level() {
    for (stands, steps, ends) in [
        (40, vec![90], 40),
        (40, vec![30], 30),
        (90, vec![60, 30], 30),
        (90, vec![30, 60], 60),
    ] {
        let (mut backend, gate) = back_at(stands).await;
        for step in &steps {
            let waits = backend.set_from("volume", *step, 100).await;
            assert_eq!(waits.expect("taken"), Stepped::Waits, "{steps:?}");
        }
        assert_eq!(gate.volume(), Some(i64::from(stands)), "nothing before");
        updates(&mut backend, 100).await;
        let case = format!("{steps:?} on {stands}");
        assert_eq!(gate.volume(), Some(ends), "{case}");
        updates(&mut backend, 3000).await;
        assert_eq!(gate.volume(), Some(ends), "{case}, later");
    }
}

/// The device's first report may be from before a louder level that went out meanwhile: a lowering
/// that waited for it is not lost by it, and the volume is left at the level heard.
#[tokio::test(start_paused = true)]
async fn a_lowering_that_waited_takes_back_a_louder_level_on_its_way() {
    let (mut backend, gate) = back_at(40).await;
    gate.hear_nothing(true);
    let raise = backend.set("volume", "110", 1, true).await;
    raise.expect("sent");
    assert_eq!(gate.volume(), Some(110));
    let waits = backend.set_from("volume", 60, 100).await;
    assert_eq!(waits.expect("taken"), Stepped::Waits);
    // What the device answers for now is lost, and the first level heard is from before.
    updates(&mut backend, 100).await;
    gate.hear_nothing(false);
    gate.turn_knob(40);
    updates(&mut backend, 3000).await;
    assert_eq!(gate.volume(), Some(40));
}

/// A volume at or below the one shown that goes as a plain set of the terminal's waits as well, and
/// one above it goes out as asked. Both are answered at once.
#[tokio::test(start_paused = true)]
async fn a_volume_the_terminal_sends_as_a_plain_set_waits_for_the_level_too() {
    for (raw, told, ends) in [
        ("60", Stepped::Waits, 40),
        ("30", Stepped::Waits, 30),
        ("110", Stepped::Sent, 110),
    ] {
        let (mut backend, gate) = back_at(40).await;
        let answer = backend.send_now("volume", raw, 1).await;
        assert_eq!(answer.expect("taken"), told, "{raw}");
        updates(&mut backend, 3000).await;
        assert_eq!(gate.volume(), Some(ends), "{raw}");
    }
}

/// A newer level takes the place of the one that waits, which is not written after it: one asked
/// for as such, at once, and a lowering, which waits no longer than the first one had left.
#[tokio::test(start_paused = true)]
async fn a_newer_level_takes_the_place_of_a_lowering_that_waits() {
    for silent in [false, true] {
        let (mut backend, gate) = back_at(90).await;
        gate.answer_late(300);
        gate.hear_nothing(silent);
        let waits = backend.set_from("volume", 60, 100).await;
        assert_eq!(waits.expect("taken"), Stepped::Waits);
        backend.set("volume", "30", 1, true).await.expect("sent");
        for _ in 0..3000 {
            updates(&mut backend, 1).await;
            assert_eq!(gate.volume(), Some(30), "silent {silent}");
        }
    }

    let (mut backend, gate) = back_at(90).await;
    gate.hear_nothing(true);
    for raw in [60, 50] {
        let waits = backend.set_from("volume", raw, 100).await;
        assert_eq!(waits.expect("taken"), Stepped::Waits);
        updates(&mut backend, 990).await;
        assert_eq!(gate.volume(), Some(90), "{raw} waits");
    }
    updates(&mut backend, 100).await;
    assert_eq!(gate.volume(), Some(50), "two seconds after the first");
}

/// The answer to the ask on a new link is lost: the level is asked for once more, and the lowering
/// is not written over a device that is lower.
#[tokio::test(start_paused = true)]
async fn a_level_whose_answer_is_lost_is_asked_for_once_more() {
    let (mut backend, gate) = back_at(40).await;
    gate.hear_nothing(true);
    let waits = backend.set_from("volume", 60, 100).await;
    assert_eq!(waits.expect("taken"), Stepped::Waits);
    updates(&mut backend, 900).await;
    gate.hear_nothing(false);
    updates(&mut backend, 5000).await;
    assert_eq!(gate.volume(), Some(40));
}

/// A lowering that waits goes with its link: the device that comes back keeps its level.
#[tokio::test(start_paused = true)]
async fn a_lowering_that_waits_is_dropped_with_its_link() {
    let (mut backend, gate) = back_at(90).await;
    let waits = backend.set_from("volume", 30, 100).await;
    assert_eq!(waits.expect("taken"), Stepped::Waits);
    gate.sever();
    updates(&mut backend, 10_000).await;
    let session = backend.session.as_ref().expect("a new link");
    assert!(session.state().current(FunctionId::one(10)).is_some());
    assert_eq!(gate.volume(), Some(90));
}

/// A backend whose device is back muted at `stands`, and whose bar has been asked for 30: that
/// waits.
async fn muted_with_a_lowering_that_waits(stands: u8) -> (DirectBackend, Arc<FakeGate>) {
    let (mut backend, gate) = back_muted(stands, true).await;
    let waits = backend.set_from("volume", 30, 100).await;
    assert_eq!(waits.expect("taken"), Stepped::Waits);
    assert!(gate.muted());
    (backend, gate)
}

/// The levels the volume is at with the sound on over the next `span`, read as the terminal reads
/// its updates.
async fn heard_at(backend: &mut DirectBackend, gate: &FakeGate, span: u64) -> Vec<i64> {
    let mut heard = Vec::new();
    for _ in 0..span {
        updates(backend, 1).await;
        let volume = gate.volume().expect("a volume");
        if !gate.muted() && heard.last() != Some(&volume) {
            heard.push(volume);
        }
    }
    heard
}

/// An unmute asked for while a lowering waits goes out behind it, whether the device says where the
/// volume stands or says nothing for two seconds. The key that asked for it is answered at once.
#[tokio::test(start_paused = true)]
async fn an_unmute_goes_out_behind_a_lowering_that_waits() {
    for silent in [false, true] {
        for (stands, ends) in [(100, 30), (20, 20)] {
            let (mut backend, gate) = muted_with_a_lowering_that_waits(stands).await;
            gate.hear_nothing(silent);
            let told = backend.set("mute", "off", 1, true).await.expect("taken");
            assert_eq!(told, None);
            assert!(gate.muted(), "nothing is written yet");
            if silent {
                let heard = heard_at(&mut backend, &gate, 1900).await;
                assert!(heard.is_empty(), "{stands}: {heard:?} before two seconds");
            }
            // With nothing heard the level asked for is written, as at any time.
            let ends = if silent { 30 } else { ends };
            let heard = heard_at(&mut backend, &gate, 300).await;
            assert_eq!(heard, [ends], "from {stands}, silent {silent}");
        }
    }
}

/// A mute goes out at once and drops the unmute held behind a lowering, and so does a lost link. An
/// unmute with no lowering that waits goes out at once.
#[tokio::test(start_paused = true)]
async fn an_unmute_that_is_held_gives_way_to_a_mute_and_goes_with_its_link() {
    for cut in [false, true] {
        let (mut backend, gate) = muted_with_a_lowering_that_waits(100).await;
        backend.set("mute", "off", 1, true).await.expect("taken");
        match cut {
            true => gate.sever(),
            false => drop(backend.set("mute", "on", 1, true).await.expect("sent")),
        }
        let heard = heard_at(&mut backend, &gate, 6000).await;
        assert!(heard.is_empty(), "cut {cut}: {heard:?}");
        backend.set("mute", "off", 1, true).await.expect("sent");
        assert!(!gate.muted(), "cut {cut}");
    }
}

/// A device muted at its own buttons after the unmute was asked for stays muted.
#[tokio::test(start_paused = true)]
async fn an_unmute_that_is_held_gives_way_to_a_mute_at_the_device() {
    let (mut backend, gate) = back_at(100).await;
    gate.lose_answers();
    gate.mute(false);
    let waits = backend.set_from("volume", 30, 100).await;
    assert_eq!(waits.expect("taken"), Stepped::Waits);
    backend.set("mute", "off", 1, true).await.expect("taken");
    updates(&mut backend, 50).await;
    assert_eq!(gate.volume(), Some(100), "still waiting");
    gate.mute(true);
    let heard = heard_at(&mut backend, &gate, 6000).await;
    assert!(heard.is_empty(), "{heard:?}");
    assert_eq!(gate.volume(), Some(30));
}

/// A device that has said it is on and is switched off during the wait, at its own button or by the
/// terminal, drops what waits, also where it is on again before the two seconds are over: it comes
/// back at its own level, still muted.
#[tokio::test(start_paused = true)]
async fn a_lowering_that_waits_is_dropped_when_the_device_is_switched_off() {
    let switch = FunctionId::one(60);
    // The device says how its power stands, and no more.
    let says = async |backend: &mut DirectBackend, gate: &FakeGate, on, span| {
        gate.hear_nothing(false);
        gate.push(&[Message::status(switch, Value::Bool(on))]);
        updates(backend, span).await;
        gate.hear_nothing(true);
    };
    let registry = Registry::builtin().expect("the built-in profiles load");
    let mut profile = registry.get("gungnir2-v2").expect("a profile").clone();
    let powered = registry.get("freya2").expect("a profile");
    let mut power = powered.control_by_key("power").expect("a switch").clone();
    power.id = switch;
    profile.controls.push(power);
    for by_key in [false, true] {
        for on_again in [false, true] {
            let case = format!("by the key {by_key}, on again {on_again}");
            let mut of = fake_backend_over(profile.clone(), Duration::from_millis(50)).await;
            of.1.set_raw(switch, Value::Bool(true));
            says(&mut of.0, &of.1, true, 100).await;
            of.1.hear_nothing(false);
            let (mut backend, gate) = back_over(of, 100, true).await;
            gate.hear_nothing(true);
            updates(&mut backend, 10).await;
            says(&mut backend, &gate, true, 1).await;
            let waits = backend.set_from("volume", 30, 100).await;
            assert_eq!(waits.expect("taken"), Stepped::Waits);
            backend.set("mute", "off", 1, true).await.expect("taken");
            updates(&mut backend, 500).await;
            if by_key {
                backend.set("power", "off", 1, true).await.expect("sent");
            }
            says(&mut backend, &gate, false, 200).await;
            if on_again {
                says(&mut backend, &gate, true, 1).await;
            }
            let heard = heard_at(&mut backend, &gate, 3000).await;
            assert!(heard.is_empty(), "{case}: {heard:?}");
            assert_eq!(gate.volume(), Some(100), "{case}");
        }
    }
}

/// A write that fails on a lost link never reached the device, so the lowering sent before it is
/// still the step a relative step starts from.
#[tokio::test]
async fn a_write_that_fails_on_a_lost_link_leaves_the_lowering_before_it_noted() {
    let (mut backend, gate) = fake_backend().await;
    backend
        .set("volume", "120", 1, false)
        .await
        .expect("the device echoes");
    backend
        .set("volume", "50", 1, true)
        .await
        .expect("a write that waits for nothing");
    gate.sever();
    assert!(backend.set("volume", "60", 1, true).await.is_err());
    let noted = backend.sent.get(&FunctionId::one(10)).map(|&(raw, ..)| raw);
    assert_eq!(noted, Some(50));
}

/// `open_over` takes the transport it is handed: with `connect` it selects the device on it and
/// holds a session, without it only holds the transport, as `open` does over its own.
#[tokio::test]
async fn open_over_a_given_transport_connects_or_only_holds_it() {
    let registry = Registry::builtin().expect("the built-in profiles load");
    let profile = registry.get("gungnir2-v2").expect("a built-in profile");
    let unit: UnitId = "0102030405060708".parse().expect("a valid unit id");
    let passphrase = Passphrase::from_digits([1, 2, 3, 4]).expect("four digits");
    let g = globals("fake", None);
    let config = Config::default();

    let transport: Arc<dyn Transport> = Arc::new(svolder_ble::FakeTransport::from_profile(
        profile, unit, 3, passphrase,
    ));
    let mut connected = open_over(&g, &config, Arc::clone(&transport), true, Wire::Fake, None)
        .await
        .expect("the fake device connects");
    assert!(connected.session.is_some());
    assert_eq!(connected.profile.name, "gungnir2-v2");
    connected.close().await;

    let held = open_over(&g, &config, transport, false, Wire::Fake, None)
        .await
        .expect("a transport is held without connecting");
    assert!(held.session.is_none());
}

/// A direct session lists its own device from the advertisement it opened on: the product and
/// its id, the profile, and the signal strength as an advert stamped when the session opened;
/// the fake's advertisement carries -50 dBm, and a stronger or weaker one replaces it.
#[tokio::test]
async fn a_direct_session_lists_its_own_device_from_its_advertisement() {
    let (mut backend, _gate) = fake_backend().await;
    let row = backend.own_row().expect("a session lists its device");
    assert_eq!(row.profile.as_deref(), Some(backend.profile.name.as_str()));
    assert!(row.product_id.is_some() && row.product.is_some(), "{row:?}");
    assert!(!row.refused && !row.stale);
    assert_eq!(
        row.connected, None,
        "a session says nothing of the link here"
    );
    assert_eq!(
        row.signal.map(|signal| (signal.dbm, signal.source)),
        Some((-50, SignalSource::Advert))
    );

    backend.heard_ms = Some(1234);
    let mut advert = backend
        .session
        .as_ref()
        .expect("a session")
        .advertisement()
        .clone();
    advert.rssi = Some(-71);
    backend
        .session
        .as_mut()
        .expect("a session")
        .set_advertisement(advert);
    assert_eq!(
        backend.own_row().and_then(|row| row.signal),
        Some(Signal {
            dbm: -71,
            source: SignalSource::Advert,
            heard_at_ms: 1234
        })
    );
}

/// A reconnect that listens and takes a fresh advertisement restamps the signal with the moment
/// it was heard, not the moment the session first opened.
#[tokio::test]
async fn a_reconnect_that_hears_the_device_again_restamps_its_signal() {
    tokio::time::timeout(Duration::from_secs(10), async {
        let (mut backend, gate) = fake_backend().await;
        backend.heard_ms = Some(1234);
        gate.sever();
        let down = backend.next_status().await.expect("an update");
        assert!(matches!(
            down,
            Some(Update::Connection { connected: false })
        ));
        let up = backend.next_status().await.expect("an update");
        assert!(matches!(up, Some(Update::Connection { connected: true })));
        let stamp = backend
            .own_row()
            .and_then(|row| row.signal)
            .map(|s| s.heard_at_ms);
        assert!(
            stamp.is_some_and(|ms| ms > 1_000_000_000_000),
            "the signal kept its old stamp: {stamp:?}"
        );
    })
    .await
    .expect("test timed out");
}

/// A direct session asks for the firmware versions after its connect like a daemon does: the
/// answers come out of `next_status` as readings of `210.2.<subsystem>`, and the session's
/// state holds them, so a front end with no daemon shows them too.
#[tokio::test]
async fn a_direct_session_hears_the_firmware_versions_it_asked_for() {
    tokio::time::timeout(Duration::from_secs(10), async {
        let profile = Registry::builtin()
            .expect("the built-in profiles load")
            .get("gungnir2-v2")
            .expect("a built-in profile")
            .clone();
        let (mut backend, _gate) =
            fake_backend_unread_over(profile, Duration::from_millis(50)).await;
        for id in ["210.2.1", "210.2.2"] {
            let heard = backend.next_status().await.expect("an update");
            assert!(
                matches!(&heard, Some(Update::Status(vo)) if vo.id == id && vo.raw == 3),
                "got {heard:?}"
            );
        }
    })
    .await
    .expect("test timed out");
}

/// A control that addresses function 250, put on the profile past the loader (which would refuse
/// it), is turned away by the backend's own send in the passphrase verb's words, whichever verb
/// built the frame; the device is not touched, and an ordinary control still sets.
#[tokio::test(start_paused = true)]
async fn a_control_on_the_passphrase_function_is_refused_by_the_direct_send() {
    let registry = Registry::builtin().expect("the built-in profiles load");
    let mut profile = registry.get("gungnir2-v2").expect("a profile").clone();
    profile.controls.push(svolder_profiles::Control::new(
        PASSPHRASE,
        "danger",
        "Danger",
        svolder_profiles::ControlKind::Select,
        ValueType::U8,
    ));
    let (mut backend, _gate) = fake_backend_over(profile, Duration::from_secs(5)).await;
    let refused = backend
        .set("danger", "1", 1, false)
        .await
        .expect_err("function 250 is never sent by a profile key");
    assert!(
        refused
            .to_string()
            .contains("function 250 changes the passphrase"),
        "got {refused}"
    );
    backend
        .set("input", "4", 1, false)
        .await
        .expect("an ordinary control still sets");
}

/// A recall or a save has no echo: sent waiting, it answers as the daemon's `Ack` does, with no
/// reading, and says nothing of a value the device never reports. The same goes for the raw
/// command on the action's id.
#[tokio::test]
async fn a_direct_set_of_an_action_waits_for_no_echo() {
    let (mut backend, gate) = fake_backend_on("lokimax", Duration::from_secs(5)).await;
    gate.hear_nothing(true);
    let set = backend.set("recall", "2", 1, false).await;
    assert!(matches!(set, Ok(None)), "a recall has no reading: {set:?}");
    let by_name = backend.set("save", "Preset 3", 1, false).await;
    assert!(
        matches!(by_name, Ok(None)),
        "a slot is named either way: {by_name:?}"
    );
    let raw = backend.raw("7.2.2", "data", "", false).await;
    assert!(
        matches!(raw, Ok(None)),
        "the action's id sent raw has no reading either: {raw:?}"
    );
    let bad = backend
        .set("recall", "4", 1, false)
        .await
        .expect_err("the third slot is the last");
    assert!(bad.to_string().contains("1 to 3"), "got {bad}");
}

/// A raw write on the short form of a band's id forgets the step last sent to the band, which
/// the session reads back under the band's own id.
#[tokio::test]
async fn a_raw_write_on_a_bands_short_id_replaces_the_step_sent_to_the_band() {
    let (mut backend, _gate) = fake_backend_on("lokimax", Duration::from_secs(5)).await;
    let band: FunctionId = "6.1.3".parse().expect("an id");
    backend.sent.insert(band, (20, Instant::now(), true));
    backend
        .raw("6.1", "u8", "22", false)
        .await
        .expect("the band takes its short id");
    assert!(
        !backend.sent.contains_key(&band),
        "the step sent before it no longer stands"
    );
}

/// What a connect that ran out its deadline says, as the session words it.
fn deadline_failure() -> Failure {
    Failure::from_ble(&BleError::Connection(
        "no connection within 20s: le-connection-abort-by-local".into(),
    ))
}

fn hearing_at(name: &str, address: &str, rssi: Option<i16>) -> svolder_ble::adapters::Hearing {
    svolder_ble::adapters::Hearing {
        adapter: svolder_ble::adapters::AdapterInfo {
            name: name.into(),
            address: address.into(),
            usb: None,
        },
        heard: Ok(rssi
            .map(|rssi| svolder_ble::adapters::Heard {
                unit: "0A1B2C3D4E5F6071".into(),
                rssi: Some(rssi),
                manufacturer: None,
            })
            .into_iter()
            .collect()),
    }
}

/// A connect that never came up on hci2, with hci0 hearing the device louder: the failure's
/// words end by naming hci0 and the address to put in the config.
#[test]
fn a_failed_connect_names_the_adapter_that_hears_the_device_louder() {
    let hearings = [
        hearing_at("hci0", "AA:BB:CC:DD:EE:01", Some(-62)),
        hearing_at("hci2", "AA:BB:CC:DD:EE:02", Some(-74)),
    ];
    let better = svolder_ble::adapters::better_than("hci2", "0A1B2C3D4E5F6071", &hearings);
    let failure = pointed(deadline_failure(), "hci2", "BF3", better);
    assert!(connect_never_came_up(&failure));
    // The failure keeps its own words; a command prints the two hint lines under them.
    assert_eq!(failure.what, deadline_failure().what);
    assert_eq!(
        failure.hint_lines(),
        [
            "svolder: hci2 hears BF3 at −74 dBm and cannot hold a link; hci0 hears it at −62 dBm:",
            "         try adapter = \"AA:BB:CC:DD:EE:01\" (svolder adapters, or Settings → Bluetooth adapter)"
        ]
    );
    // The hint a front end offers the switch from rides with the failure, whose own words it
    // keeps apart from the pointer.
    let hint = failure.adapter_hint.expect("the hint");
    assert_eq!(
        (
            hint.failing.as_str(),
            hint.better.as_str(),
            hint.take.as_str()
        ),
        ("hci2", "hci0", "AA:BB:CC:DD:EE:01")
    );
    assert_eq!((hint.own_heard, hint.own_dbm), (true, Some(-74)));
    assert_eq!(hint.better_dbm, Some(-62));
    assert_eq!(hint.failure, deadline_failure().what);
}

/// With no other adapter hearing the device the failure is the one it was.
#[test]
fn a_failed_connect_is_unchanged_when_no_other_adapter_hears_the_device() {
    let hearings = [
        hearing_at("hci0", "AA:BB:CC:DD:EE:01", None),
        hearing_at("hci2", "AA:BB:CC:DD:EE:02", Some(-74)),
    ];
    let better = svolder_ble::adapters::better_than("hci2", "0A1B2C3D4E5F6071", &hearings);
    assert_eq!(better, None);
    let before = deadline_failure();
    let after = pointed(deadline_failure(), "hci2", "BF3", better);
    assert_eq!(after.what, before.what);
    assert!(after.adapter_hint.is_none());
    assert_eq!(after.code, before.code);
}

/// Only a connect that ran out its deadline is pointed elsewhere: a refused passphrase or a
/// missing device is not an adapter's trouble.
#[test]
fn only_a_connect_deadline_is_pointed_elsewhere() {
    assert!(!connect_never_came_up(&Failure::from_ble(
        &BleError::NotFound
    )));
    assert!(!connect_never_came_up(&Failure::from_ble(
        &BleError::PassphraseRejected
    )));
}

thread_local! {
    /// What the next [`point_elsewhere`] is told by a scan that no test has a radio for.
    pub(super) static TOLD: std::cell::RefCell<Option<Option<svolder_ble::adapters::Better>>> = const { std::cell::RefCell::new(None) };
}

/// A transport that names an adapter and nothing else.
struct OnAdapter;

#[async_trait::async_trait]
impl Transport for OnAdapter {
    async fn scan(&self, _: Duration) -> Result<svolder_ble::Advertisements, BleError> {
        Err(BleError::NotFound)
    }
    async fn connect(&self, _: UnitId) -> Result<Box<dyn svolder_ble::Link>, BleError> {
        Err(BleError::NotFound)
    }
    fn adapter(&self) -> Option<&str> {
        Some("hci2")
    }
}

/// What a scan finds when hci0 hears the device at −62 dBm and the failing adapter at −74.
fn louder() -> svolder_ble::adapters::Better {
    svolder_ble::adapters::Better {
        take: "AA:BB:CC:DD:EE:01".into(),
        name: "hci0".into(),
        rssi: Some(-62),
        own: Some(Some(-74)),
    }
}

fn bf3() -> DeviceConfig {
    DeviceConfig {
        name: "BF3".into(),
        udid: "0A1B2C3D4E5F6071".into(),
        profile: None,
        passphrase: "auto".into(),
        inputs: Default::default(),
    }
}

/// The step `open_over` takes after a failed `reach`: a connect deadline on a real adapter is
/// pointed at the adapter the scan names, a refusal is not, and a fake wire never is.
#[tokio::test]
async fn point_elsewhere_adds_the_pointer_to_a_connect_deadline_only() {
    let transport: Arc<dyn Transport> = Arc::new(OnAdapter);
    let device = bf3();
    TOLD.with(|told| *told.borrow_mut() = Some(Some(louder())));
    let said = point_elsewhere(deadline_failure(), Wire::Ble, &transport, Some(&device)).await;
    assert_eq!(said.what, deadline_failure().what);
    assert!(
        said.hint_lines()[1].contains("try adapter = \"AA:BB:CC:DD:EE:01\""),
        "{:?}",
        said.hint_lines()
    );

    TOLD.with(|told| *told.borrow_mut() = Some(Some(louder())));
    let refused = Failure::from_ble(&BleError::PassphraseRejected);
    let before = refused.what.clone();
    let after = point_elsewhere(refused, Wire::Ble, &transport, Some(&device)).await;
    assert_eq!(after.what, before);
    let fake = point_elsewhere(deadline_failure(), Wire::Fake, &transport, Some(&device)).await;
    assert!(fake.adapter_hint.is_none() && fake.hint_lines().is_empty());
    TOLD.with(|told| told.take());
}

/// A transport on hci2 whose every attempt at the device ends the way a dongle that hears it and
/// cannot hold a link does, at once rather than after twenty seconds.
struct NeverUp;

#[async_trait::async_trait]
impl Transport for NeverUp {
    async fn scan(&self, _: Duration) -> Result<svolder_ble::Advertisements, BleError> {
        Err(BleError::Connection(
            "no connection within 20s: le-connection-abort-by-local".into(),
        ))
    }
    async fn connect(&self, _: UnitId) -> Result<Box<dyn svolder_ble::Link>, BleError> {
        Err(BleError::Connection(
            "no connection within 20s: le-connection-abort-by-local".into(),
        ))
    }
    fn adapter(&self) -> Option<&str> {
        Some("hci2")
    }
}

/// `open_over` itself adds the pointer to the failure of a connect that never came up: the step
/// is what a direct session's user reads, so a build that drops the call fails here.
#[tokio::test]
async fn open_over_points_a_connect_deadline_at_the_adapter_that_hears_the_device() {
    let g = Globals {
        device: Some("BF3"),
        ..globals("ble", None)
    };
    let mut config = Config::default();
    config.devices.push(bf3());
    let transport: Arc<dyn Transport> = Arc::new(NeverUp);
    TOLD.with(|told| *told.borrow_mut() = Some(Some(louder())));
    let failure = open_over(&g, &config, transport, true, Wire::Ble, Some("hci2"))
        .await
        .err()
        .expect("the connect never comes up");
    TOLD.with(|told| told.take());
    assert!(
        failure.hint_lines()[1].contains("try adapter = \"AA:BB:CC:DD:EE:01\""),
        "{:?}",
        failure.hint_lines()
    );
    assert_eq!(
        failure.adapter_hint.map(|hint| hint.take),
        Some("AA:BB:CC:DD:EE:01".to_string())
    );
}

/// Read `backend` until its link is back, which it must come.
async fn until_back(backend: &mut DirectBackend) {
    loop {
        match backend.next_status().await.expect("an update") {
            Some(Update::Connection { connected: true }) => return,
            Some(_) => {}
            None => panic!("the link never came back"),
        }
    }
}

/// The product, the session's profile and the backend's own: the three that must name one device.
fn read_as(backend: &DirectBackend) -> (u16, &str, &str) {
    let session = backend.session.as_ref().expect("a session");
    (
        session.advertisement().manufacturer.product_id,
        &session.profile().name,
        &backend.profile.name,
    )
}

/// A session whose first link was a stray device's and refused the code goes by the device its
/// second link is open on, not by the one that was heard first.
#[tokio::test(start_paused = true)]
async fn a_second_connect_after_a_refused_code_reads_the_device_it_reached() {
    let air = Stray::new("freya", "saga2", true);
    let backend = opened_over(&air, "auto").await;
    assert_eq!(read_as(&backend), (12, "saga2", "saga2"));
    assert!(!backend.refused());
}

/// A link that comes back on another product than the one it was lost on is read, and written, as
/// the product it is on: a volume in decibels lands at that level on its scale, and a step starts
/// from what this device reports, whatever was last sent to the other one.
#[tokio::test(start_paused = true)]
async fn a_reconnect_reads_the_device_it_reached() {
    for passphrase in ["auto", "1234"] {
        let air = Stray::new("freya", "saga2", false);
        let mut backend = opened_over(&air, passphrase).await;
        assert_eq!(read_as(&backend).1, "freya");
        // A step the other device never answered.
        let volume = svolder_profiles::roles::volume(&backend.profile).expect("a volume");
        backend.sent.insert(volume.id, (127, Instant::now(), true));
        air.sever();
        until_back(&mut backend).await;
        assert_eq!(read_as(&backend), (12, "saga2", "saga2"), "{passphrase}");

        let volume = svolder_profiles::roles::volume(&backend.profile).expect("a volume");
        let id = volume.id;
        let before = air.holds(id).expect("a volume");
        backend.set("volume", "up", 1, false).await.expect("a step");
        assert_eq!(air.holds(id), Some(before + 1), "{passphrase}");
        let asked = intent(&backend.profile, "volume", "-40dB").expect("a level");
        backend
            .set("volume", "-40dB", 1, false)
            .await
            .expect("a level");
        assert_eq!(air.holds(id), asked.value.as_i64(), "{passphrase}");
        assert!(air.holds(id) < Some(32), "{passphrase}: -40 dB of -64 to 0");
        backend.close().await;
    }
}

/// A default with blanks round its device's name picks that device, and never leaves the choice to
/// whatever is in range; of two that differ in blanks alone, the one spelled so.
#[test]
fn a_default_with_blanks_round_it_picks_its_device() {
    let chosen = |default: &str| {
        let config = Config::parse(&format!(
            "schema = 1\ndefault_device = {default:?}\n\
             [[device]]\nname = \" DAC\"\nudid = \"0102030405060708\"\n\
             [[device]]\nname = \"DAC\"\nudid = \"1112131415161718\"\n"
        ))
        .expect("a valid configuration");
        choose_configured(&config, None).map(|device| device.udid.clone())
    };
    assert_eq!(chosen("DAC").as_deref(), Some("1112131415161718"));
    assert_eq!(chosen("DAC ").as_deref(), Some("0102030405060708"));
    assert_eq!(chosen("AMP"), None);
}
