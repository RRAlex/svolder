// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Session timing and queue bounds, on paused time against the fake link.

use super::*;
use crate::fake::FakeTransport;
use crate::tap::{FrameDirection, FrameTap, TappedTransport};
use crate::test_support::{builtin, fake_of};
use std::sync::Mutex;
use svolder_profiles::Registry;

/// A link that stamps every write with the time it went out.
type Stamps = Arc<Mutex<Vec<Instant>>>;

struct StampedLink {
    inner: Box<dyn Link>,
    writes: Arc<Mutex<Vec<Instant>>>,
    disconnects: Arc<Mutex<Vec<Instant>>>,
}

struct StampedTransport {
    inner: Arc<FakeTransport>,
    writes: Arc<Mutex<Vec<Instant>>>,
    disconnects: Arc<Mutex<Vec<Instant>>>,
}

#[async_trait::async_trait]
impl Transport for StampedTransport {
    async fn scan(&self, window: Duration) -> Result<crate::Advertisements, BleError> {
        self.inner.scan(window).await
    }

    async fn connect(&self, unit: svolder_proto::UnitId) -> Result<Box<dyn Link>, BleError> {
        let inner = self.inner.connect(unit).await?;
        Ok(Box::new(StampedLink {
            inner,
            writes: Arc::clone(&self.writes),
            disconnects: Arc::clone(&self.disconnects),
        }))
    }
}

#[async_trait::async_trait]
impl Link for StampedLink {
    async fn write(&self, frame: &[u8]) -> Result<(), BleError> {
        self.writes.lock().unwrap().push(Instant::now());
        self.inner.write(frame).await
    }

    fn notifications(&self) -> Notifications {
        self.inner.notifications()
    }

    async fn disconnect(&self) -> Result<(), BleError> {
        self.disconnects.lock().unwrap().push(Instant::now());
        self.inner.disconnect().await
    }
}

/// A connected session whose writes are stamped, with the connect's own writes cleared.
async fn stamped_session(config: SessionConfig) -> (Session, Arc<Mutex<Vec<Instant>>>) {
    let profile = builtin("gungnir2-v2");
    let transport = fake_of(&profile, Passphrase::NONE);
    let advert = transport.advertisement();
    let writes = Arc::new(Mutex::new(Vec::new()));
    let stamped = StampedTransport {
        inner: transport,
        writes: Arc::clone(&writes),
        disconnects: Arc::default(),
    };
    let mut s = Session::with_config(Arc::new(stamped), advert, profile, Passphrase::NONE, config);
    s.connect().await.unwrap();
    writes.lock().unwrap().clear();
    (s, writes)
}

fn volume(v: u8) -> Message {
    Message::command(FunctionId::one(10), Value::U8(v))
}

#[tokio::test(start_paused = true)]
async fn set_gives_up_set_timeout_after_it_began_not_after_its_write() {
    let config = SessionConfig {
        write_spacing: Duration::from_millis(500),
        set_timeout: Duration::from_millis(600),
        ..SessionConfig::default()
    };
    let (mut s, _) = stamped_session(config).await;
    s.set_no_wait(volume(1)).await.unwrap();
    let began = Instant::now();
    // No device answers function 200, so this runs to its deadline; its write first waits out
    // the spacing left from the write above.
    let err = s
        .set(Message::command(FunctionId::one(200), Value::Data(vec![])))
        .await
        .unwrap_err();
    assert!(matches!(err, BleError::Timeout(_)), "got {err:?}");
    assert_eq!(began.elapsed(), Duration::from_millis(600));
}

#[tokio::test(start_paused = true)]
async fn a_cancelled_write_does_not_shorten_the_next_spacing() {
    let spacing = Duration::from_millis(100);
    let config = SessionConfig {
        write_spacing: spacing,
        ..SessionConfig::default()
    };
    let (mut s, writes) = stamped_session(config).await;
    tokio::time::sleep(spacing).await;
    // The first write goes out and its call returns at once.
    let _ = tokio::time::timeout(Duration::from_millis(50), s.set_no_wait(volume(1))).await;
    // A second is dropped in its spacing wait, and writes nothing.
    let _ = tokio::time::timeout(Duration::from_millis(10), s.set_no_wait(volume(2))).await;
    s.set_no_wait(volume(3)).await.unwrap();
    s.set_no_wait(volume(4)).await.unwrap();
    let times = writes.lock().unwrap().clone();
    assert_eq!(times.len(), 3, "the dropped second write sent nothing");
    for pair in times.windows(2) {
        assert!(
            pair[1] - pair[0] >= spacing,
            "two writes {:?} apart",
            pair[1] - pair[0]
        );
    }
}

#[tokio::test(start_paused = true)]
async fn a_set_that_timed_out_leaves_the_spacing_intact() {
    let config = SessionConfig {
        write_spacing: Duration::from_millis(100),
        set_timeout: Duration::from_millis(50),
        ..SessionConfig::default()
    };
    let (mut s, writes) = stamped_session(config).await;
    // The refresh's last write is out of the way, so the set writes at once; its timeout lands
    // inside the spacing after that write.
    tokio::time::sleep(Duration::from_millis(100)).await;
    let err = s
        .set(Message::command(FunctionId::one(200), Value::Data(vec![])))
        .await
        .unwrap_err();
    assert!(matches!(err, BleError::Timeout(_)), "got {err:?}");
    s.set_no_wait(volume(1)).await.unwrap();
    let times = writes.lock().unwrap().clone();
    assert_eq!(times.len(), 2);
    assert!(times[1] - times[0] >= Duration::from_millis(100));
}

fn numbered(from: usize, count: usize) -> Vec<Message> {
    (from..from + count)
        .map(|i| {
            Message::command(
                FunctionId::one(1),
                Value::Data(vec![(i >> 8) as u8, i as u8]),
            )
        })
        .collect()
}

fn number(m: &Message) -> usize {
    match &m.value {
        Value::Data(d) => ((d[0] as usize) << 8) | d[1] as usize,
        other => panic!("not a numbered message: {other:?}"),
    }
}

#[tokio::test(start_paused = true)]
async fn pending_holds_its_cap_and_drops_the_oldest_with_one_warning_per_run() {
    let (mut s, _) = stamped_session(SessionConfig::default()).await;
    // Many small batches, as repeated `set` calls queue them.
    for batch in 0..(PENDING_CAP + 50) / 5 {
        s.queue_pending(numbered(batch * 5, 5));
    }
    let total = (PENDING_CAP + 50) / 5 * 5;
    assert_eq!(s.pending.len(), PENDING_CAP);
    assert_eq!(number(s.pending.front().unwrap()), total - PENDING_CAP);
    assert_eq!(number(s.pending.back().unwrap()), total - 1);
    assert_eq!(s.overflow_runs, 1, "one warning for the whole run");

    // Draining it empty through `recv` ends the run; the next overflow is a new one.
    while !s.pending.is_empty() {
        s.recv().await.unwrap();
    }
    s.queue_pending(numbered(0, PENDING_CAP + 1));
    assert_eq!(s.overflow_runs, 2);
}

#[tokio::test(start_paused = true)]
async fn recv_draining_the_queue_ends_the_overflow_run() {
    let (mut s, _) = stamped_session(SessionConfig::default()).await;
    s.queue_pending(numbered(0, PENDING_CAP + 3));
    assert_eq!(s.overflow_runs, 1);
    for _ in 0..PENDING_CAP {
        s.recv().await.unwrap();
    }
    assert!(!s.overflowing);
}

/// A link that hands the frame to the device at once and answers `latency` later, as a D-Bus
/// round trip does.
struct SlowLink {
    inner: Box<dyn Link>,
    latency: Duration,
}

struct SlowTransport(StampedTransport, Duration);

#[async_trait::async_trait]
impl Transport for SlowTransport {
    async fn scan(&self, window: Duration) -> Result<crate::Advertisements, BleError> {
        self.0.scan(window).await
    }

    async fn connect(&self, unit: svolder_proto::UnitId) -> Result<Box<dyn Link>, BleError> {
        let inner = self.0.connect(unit).await?;
        Ok(Box::new(SlowLink {
            inner,
            latency: self.1,
        }))
    }
}

#[async_trait::async_trait]
impl Link for SlowLink {
    async fn write(&self, frame: &[u8]) -> Result<(), BleError> {
        self.inner.write(frame).await?;
        tokio::time::sleep(self.latency).await;
        Ok(())
    }

    fn notifications(&self) -> Notifications {
        self.inner.notifications()
    }

    async fn disconnect(&self) -> Result<(), BleError> {
        self.inner.disconnect().await
    }
}

/// A connected session over a `SlowLink`, with the connect's own writes cleared and its spacing
/// passed.
async fn slow_session(spacing: Duration, latency: Duration) -> (Session, Stamps, Stamps) {
    let profile = builtin("gungnir2-v2");
    let transport = fake_of(&profile, Passphrase::NONE);
    slow_session_on(transport, profile, spacing, latency).await
}

/// [`slow_session`] with the device of `transport`.
async fn slow_session_on(
    transport: Arc<FakeTransport>,
    profile: Profile,
    spacing: Duration,
    latency: Duration,
) -> (Session, Stamps, Stamps) {
    let advert = transport.advertisement();
    let writes = Arc::new(Mutex::new(Vec::new()));
    let disconnects = Arc::new(Mutex::new(Vec::new()));
    let slow = SlowTransport(
        StampedTransport {
            inner: transport,
            writes: Arc::clone(&writes),
            disconnects: Arc::clone(&disconnects),
        },
        latency,
    );
    let config = SessionConfig {
        write_spacing: spacing,
        ..SessionConfig::default()
    };
    let mut s = Session::with_config(Arc::new(slow), advert, profile, Passphrase::NONE, config);
    s.connect().await.unwrap();
    tokio::time::sleep(spacing).await;
    writes.lock().unwrap().clear();
    (s, writes, disconnects)
}

#[tokio::test(start_paused = true)]
async fn a_write_dropped_inside_the_link_still_spaces_the_next() {
    let spacing = Duration::from_millis(100);
    let (mut s, writes, _) = slow_session(spacing, Duration::from_millis(10)).await;
    let dropped = tokio::time::timeout(Duration::from_millis(5), s.set_no_wait(volume(1))).await;
    assert!(
        dropped.is_err(),
        "the call was dropped inside the link's write"
    );
    s.set_no_wait(volume(2)).await.unwrap();
    let times = writes.lock().unwrap().clone();
    assert_eq!(times.len(), 2);
    assert!(
        times[1] - times[0] >= spacing,
        "two writes {:?} apart",
        times[1] - times[0]
    );
}

/// The ask for where a walk that went silent stands is made again at once where its call was dropped
/// inside the link's write. Where the link has it, the next one comes about a second later while still
/// nothing is heard, and none after 10 seconds.
#[tokio::test(start_paused = true)]
async fn an_ask_after_a_silent_walk_that_was_dropped_is_made_again() {
    let profile = builtin("kara");
    let unit = "0102030405060708".parse().unwrap();
    let device = svolder_fake::FakeDevice::from_profile(&profile, unit, 3, Passphrase::NONE);
    let device = device.walk(Duration::from_millis(300));
    let transport = Arc::new(FakeTransport::from_device(device, unit));
    let level = roles::volume(&profile).expect("a volume").id;
    let (spacing, latency) = (Duration::from_millis(20), Duration::from_millis(10));
    let device = Arc::clone(&transport);
    let (mut s, writes, _) = slow_session_on(device, profile, spacing, latency).await;
    let raise = Message::command(level, Value::U8(90));
    s.set_no_wait(raise).await.unwrap();
    let _ = tokio::time::timeout(Duration::from_millis(1000), async {
        while s.recv().await.is_some() {}
    })
    .await;
    transport.lose_answers(true);
    writes.lock().unwrap().clear();
    let mut calls = 0;
    while writes.lock().unwrap().len() < 3 {
        calls += 1;
        assert!(calls < 400, "it is not made again");
        let _ = tokio::time::timeout(Duration::from_millis(5), s.recv()).await;
    }
    let silent = tokio::time::Instant::now();
    let _ = tokio::time::timeout(Duration::from_secs(30), async {
        while s.recv().await.is_some() {}
    })
    .await;
    assert!(
        silent.elapsed() >= Duration::from_secs(30),
        "the link holds"
    );
    let times = writes.lock().unwrap()[3..].to_vec();
    assert!(times.len() > 5, "it is asked while nothing is heard");
    let soonest = times.windows(2).map(|pair| pair[1] - pair[0]).min();
    assert!(
        soonest >= Some(Duration::from_millis(600)),
        "the link had it: {soonest:?}"
    );
    let last = times.last().map(|at| *at - silent);
    assert!(
        last <= Some(Duration::from_secs(10)),
        "it is given up: {last:?}"
    );
}

#[tokio::test(start_paused = true)]
async fn close_waits_out_the_spacing_before_it_disconnects() {
    let spacing = Duration::from_millis(100);
    let (mut s, writes, disconnects) = slow_session(spacing, Duration::ZERO).await;
    s.set_no_wait(volume(1)).await.unwrap();
    let wrote = writes.lock().unwrap()[0];
    s.close().await;
    let disconnected = disconnects.lock().unwrap()[0];
    assert!(
        disconnected - wrote >= spacing,
        "the link was disconnected {:?} after the last write",
        disconnected - wrote
    );
}

/// How long after its write a refresh burst ended.
async fn refresh_burst(s: &mut Session, writes: &Stamps) -> Duration {
    let before = writes.lock().unwrap().len();
    s.refresh().await.unwrap();
    let wrote = writes.lock().unwrap()[before];
    Instant::now() - wrote
}

#[tokio::test(start_paused = true)]
async fn a_new_profile_changes_what_the_next_refresh_burst_ends_on() {
    let config = SessionConfig {
        drain_idle: Duration::from_millis(300),
        ..SessionConfig::default()
    };
    let (mut s, writes) = stamped_session(config).await;
    let before = refresh_burst(&mut s, &writes).await;
    assert!(
        before < Duration::from_millis(300),
        "every function the profile names reports at once, so the burst ends complete: {before:?}"
    );

    // A function the device never reports: the burst can only end on the quiet gap.
    let mut next = s.profile().clone();
    let mut silent = next.controls[0].clone();
    silent.id = FunctionId::one(200);
    next.controls.push(silent);
    s.set_profile(next);
    let after = refresh_burst(&mut s, &writes).await;
    assert!(
        after >= Duration::from_millis(300),
        "the burst waited for the new profile's function: {after:?}"
    );
}

/// A connected session over a tapped fake link, the device holding `device_code` and the
/// session sending `session_code`. The tap has the connect's own frames in it.
async fn tapped_session(device_code: Passphrase, session_code: Passphrase) -> (Session, FrameTap) {
    let profile = builtin("gungnir2-v2");
    tapped_session_of(profile, device_code, session_code).await
}

/// [`tapped_session`] for another profile.
async fn tapped_session_of(
    profile: Profile,
    device_code: Passphrase,
    session_code: Passphrase,
) -> (Session, FrameTap) {
    let transport = fake_of(&profile, device_code);
    let advert = transport.advertisement();
    let tap = FrameTap::new();
    let tapped = TappedTransport::new(transport, tap.clone());
    let mut s = Session::new(Arc::new(tapped), advert, profile, session_code);
    s.connect().await.unwrap();
    (s, tap)
}

/// When a device answers a firmware ask.
#[derive(Clone, Copy)]
enum Report {
    /// As soon as it has the ask.
    Now,
    /// That long after it has the ask.
    After(Duration),
    /// Never: the ask is lost on its way.
    Never,
}

/// A link that holds back, or loses, what a firmware ask would bring.
struct ReportingLink {
    inner: Arc<dyn Link>,
    report: Arc<Mutex<Report>>,
}

struct ReportingTransport {
    inner: Arc<FakeTransport>,
    report: Arc<Mutex<Report>>,
}

#[async_trait::async_trait]
impl Transport for ReportingTransport {
    async fn scan(&self, window: Duration) -> Result<crate::Advertisements, BleError> {
        self.inner.scan(window).await
    }

    async fn connect(&self, unit: svolder_proto::UnitId) -> Result<Box<dyn Link>, BleError> {
        let inner: Arc<dyn Link> = Arc::from(self.inner.connect(unit).await?);
        Ok(Box::new(ReportingLink {
            inner,
            report: Arc::clone(&self.report),
        }))
    }
}

#[async_trait::async_trait]
impl Link for ReportingLink {
    async fn write(&self, frame: &[u8]) -> Result<(), BleError> {
        let asks = svolder_proto::decode_command(frame)
            .unwrap()
            .body
            .messages
            .iter()
            .any(|m| m.id.first() == 210);
        let report = *self.report.lock().unwrap();
        match (asks, report) {
            (true, Report::Never) => Ok(()),
            (true, Report::After(late)) => {
                let (inner, frame) = (Arc::clone(&self.inner), frame.to_vec());
                tokio::spawn(async move {
                    tokio::time::sleep(late).await;
                    let _ = inner.write(&frame).await;
                });
                Ok(())
            }
            _ => self.inner.write(frame).await,
        }
    }

    fn notifications(&self) -> Notifications {
        self.inner.notifications()
    }

    async fn disconnect(&self) -> Result<(), BleError> {
        self.inner.disconnect().await
    }
}

/// A connected session over a tapped link whose device answers firmware asks as the returned
/// [`Report`] says (at once to begin with).
async fn reporting_session() -> (Session, FrameTap, Arc<Mutex<Report>>) {
    let (s, tap, report, _) = reporting_session_over_fake().await;
    (s, tap, report)
}

/// [`reporting_session`], with the fake transport too, to push statuses the device says on its
/// own.
async fn reporting_session_over_fake() -> (Session, FrameTap, Arc<Mutex<Report>>, Arc<FakeTransport>)
{
    let profile = builtin("gungnir2-v2");
    let fake = fake_of(&profile, Passphrase::NONE);
    let advert = fake.advertisement();
    let report = Arc::new(Mutex::new(Report::Now));
    let reporting = ReportingTransport {
        inner: Arc::clone(&fake),
        report: Arc::clone(&report),
    };
    let tap = FrameTap::new();
    let tapped = TappedTransport::new(Arc::new(reporting), tap.clone());
    let mut s = Session::new(Arc::new(tapped), advert, profile, Passphrase::NONE);
    s.connect().await.unwrap();
    (s, tap, report, fake)
}

/// The messages of every frame the session has sent so far, one entry per frame.
fn sent_messages(tap: &FrameTap) -> Vec<Vec<Message>> {
    tap.frames()
        .iter()
        .filter(|f| f.direction == FrameDirection::Sent)
        .map(|f| {
            svolder_proto::decode_command(&f.bytes)
                .unwrap()
                .body
                .messages
        })
        .collect()
}

fn identify_frames(tap: &FrameTap) -> usize {
    sent_messages(tap)
        .iter()
        .filter(|m| m.iter().any(|m| m.id == FunctionId::one(200)))
        .count()
}

#[tokio::test(start_paused = true)]
async fn identify_sends_one_frame_per_gap() {
    let (mut s, tap) = tapped_session(Passphrase::NONE, Passphrase::NONE).await;
    let before = sent_messages(&tap).len();
    assert!(s.identify().await.unwrap());
    let sent = Instant::now();
    tokio::time::sleep(Duration::from_millis(900)).await;
    assert!(!s.identify().await.unwrap());
    tokio::time::sleep(Duration::from_millis(900)).await;
    assert!(!s.identify().await.unwrap());
    let frames = sent_messages(&tap);
    assert_eq!(frames.len(), before + 1, "one frame went out in 1.8 s");
    let frame = tap
        .frames()
        .into_iter()
        .rfind(|f| f.direction == FrameDirection::Sent)
        .unwrap();
    // Header 0x01: Command, Data, one function id.
    let decoded = svolder_proto::decode_command(&frame.bytes).unwrap();
    assert_eq!(
        decoded.body.messages,
        vec![Message::command(FunctionId::one(200), Value::Data(vec![]))]
    );
    assert_eq!(decoded.body.messages[0].header().encode(), 0x01);

    tokio::time::sleep(IDENTIFY_GAP - sent.elapsed()).await;
    assert_eq!(sent.elapsed(), IDENTIFY_GAP);
    assert!(s.identify().await.unwrap());
    assert_eq!(identify_frames(&tap), 2);
    assert!(
        !sent_messages(&tap)[before..]
            .iter()
            .flatten()
            .any(|m| m.id == FunctionId::one(1)),
        "identify sends no refresh"
    );
}

#[tokio::test(start_paused = true)]
async fn identify_goes_out_on_a_refused_link() {
    let device = Passphrase::from_digits([1, 2, 3, 4]).unwrap();
    let wrong = Passphrase::from_digits([9, 9, 9, 9]).unwrap();
    let (mut s, tap) = tapped_session(device, wrong).await;
    assert!(s.refused());
    assert!(s.set_no_wait(volume(1)).await.is_err());
    assert!(s.identify().await.unwrap());
    assert_eq!(identify_frames(&tap), 1);
}

#[tokio::test(start_paused = true)]
async fn identify_without_a_link_is_an_error_and_a_new_link_starts_with_no_gap() {
    let (mut s, tap) = tapped_session(Passphrase::NONE, Passphrase::NONE).await;
    assert!(s.identify().await.unwrap());
    s.close().await;
    assert!(s.identify().await.is_err());
    s.connect().await.unwrap();
    assert!(s.identify().await.unwrap(), "a new link has no gap");
    assert_eq!(identify_frames(&tap), 2);
}

/// The ids of the messages in the frames the session sent, in order, one list per frame.
fn sent_ids(tap: &FrameTap) -> Vec<Vec<FunctionId>> {
    sent_messages(tap)
        .iter()
        .map(|frame| frame.iter().map(|m| m.id).collect())
        .collect()
}

/// Read until the session has been quiet for longer than any gap of the firmware ask.
async fn read_until_quiet(s: &mut Session) {
    while let Ok(Some(_)) = tokio::time::timeout(Duration::from_millis(500), s.recv()).await {}
}

/// Each firmware ask the session sent, with the time it went out, by subsystem.
fn firmware_asks(tap: &FrameTap) -> Vec<(Duration, u8)> {
    tap.frames()
        .into_iter()
        .filter(|f| f.direction == FrameDirection::Sent)
        .flat_map(|f| {
            let at = f.at;
            svolder_proto::decode_command(&f.bytes)
                .unwrap()
                .body
                .messages
                .into_iter()
                .filter(|m| m.id.first() == 210)
                .map(move |m| (at, m.id.third().expect("a subsystem")))
        })
        .collect()
}

/// Each firmware report the session read, with the time it read it, by subsystem.
fn firmware_reports(tap: &FrameTap) -> Vec<(Duration, u8)> {
    tap.frames()
        .into_iter()
        .filter(|f| f.direction == FrameDirection::Received)
        .flat_map(|f| {
            let at = f.at;
            svolder_proto::decode_notification(&f.bytes)
                .unwrap()
                .messages
                .into_iter()
                .filter(|m| m.id.first() == 210)
                .map(move |m| (at, m.id.third().expect("a subsystem")))
        })
        .collect()
}

#[tokio::test(start_paused = true)]
async fn a_connect_asks_each_listed_subsystem_once() {
    let (mut s, tap) = tapped_session(Passphrase::NONE, Passphrase::NONE).await;
    let ask = |sub| vec![FunctionId::three(210, 2, sub)];
    let refresh = vec![FunctionId::one(1)];
    assert_eq!(
        sent_ids(&tap),
        std::slice::from_ref(&refresh),
        "the connect sends the refresh"
    );
    read_until_quiet(&mut s).await;
    assert_eq!(
        sent_ids(&tap),
        [refresh.clone(), ask(1), ask(2)],
        "the refresh first, then one ask per subsystem, in order"
    );
    let first = sent_messages(&tap)[1][0].clone();
    assert_eq!(
        first,
        Message::command(FunctionId::three(210, 2, 1), Value::Data(vec![]))
    );
    // A reconnect is a new link and asks again, after its own refresh.
    s.connect().await.unwrap();
    read_until_quiet(&mut s).await;
    assert_eq!(
        sent_ids(&tap),
        [refresh.clone(), ask(1), ask(2), refresh, ask(1), ask(2)]
    );
}

/// How long a firmware ask waits, and for what: the first 300 ms after the connect's refresh,
/// and not a moment sooner.
#[tokio::test(start_paused = true)]
async fn the_first_ask_goes_out_300_ms_after_the_refresh() {
    let (mut s, tap) = tapped_session(Passphrase::NONE, Passphrase::NONE).await;
    let armed = tap.elapsed();
    let refresh = vec![vec![FunctionId::one(1)]];
    assert!(
        tokio::time::timeout(FIRMWARE_ASK_DELAY - Duration::from_millis(1), s.recv())
            .await
            .is_err(),
        "nothing is read inside the delay"
    );
    assert_eq!(sent_ids(&tap), refresh, "no ask inside the delay");
    let heard = tokio::time::timeout(Duration::from_secs(1), s.recv())
        .await
        .expect("recv() hung")
        .expect("the first report");
    assert_eq!(heard.id, FunctionId::three(210, 2, 1));
    assert_eq!(firmware_asks(&tap), [(armed + FIRMWARE_ASK_DELAY, 1)]);
}

/// A device that holds its report back for a second: the next ask waits for the report, then
/// for the delay after it.
#[tokio::test(start_paused = true)]
async fn the_next_ask_goes_out_300_ms_after_the_previous_report() {
    let (mut s, tap, report) = reporting_session().await;
    let armed = tap.elapsed();
    let late = Duration::from_secs(1);
    *report.lock().unwrap() = Report::After(late);
    for sub in [1, 2] {
        let heard = tokio::time::timeout(Duration::from_secs(5), s.recv())
            .await
            .expect("recv() hung")
            .expect("a firmware report");
        assert_eq!(heard.id, FunctionId::three(210, 2, sub));
    }
    let asks = firmware_asks(&tap);
    let reports = firmware_reports(&tap);
    assert_eq!(asks[0], (armed + FIRMWARE_ASK_DELAY, 1));
    assert_eq!(
        reports[0],
        (armed + FIRMWARE_ASK_DELAY + late, 1),
        "the report came a second after its ask"
    );
    assert_eq!(
        asks[1],
        (reports[0].0 + FIRMWARE_ASK_DELAY, 2),
        "the second ask waited for the first report, then the delay"
    );
    assert_eq!(asks.len(), 2);
}

/// Only the report of the subsystem asked last starts the next ask's delay: another status, or
/// the report of another subsystem, arriving while it is awaited does not.
#[tokio::test(start_paused = true)]
async fn only_the_awaited_report_starts_the_next_asks_delay() {
    let (mut s, tap, report, fake) = reporting_session_over_fake().await;
    let armed = tap.elapsed();
    let late = Duration::from_secs(1);
    *report.lock().unwrap() = Report::After(late);
    let first_ask = armed + FIRMWARE_ASK_DELAY;
    let report_at = first_ask + late;
    // While 210.2.1 is awaited, a volume and the report of 210.2.2 arrive.
    tokio::spawn(async move {
        tokio::time::sleep(FIRMWARE_ASK_DELAY + Duration::from_millis(100)).await;
        fake.push(&[Message::status(FunctionId::one(10), Value::U8(42))]);
        tokio::time::sleep(Duration::from_millis(100)).await;
        fake.push(&[Message::status(FunctionId::three(210, 2, 2), Value::U16(9))]);
    });
    let mut heard = Vec::new();
    while heard.len() < 4 {
        let m = tokio::time::timeout(Duration::from_secs(5), s.recv())
            .await
            .expect("recv() hung")
            .expect("a status");
        heard.push(m.id);
    }
    assert_eq!(
        heard,
        [
            FunctionId::one(10),
            FunctionId::three(210, 2, 2),
            FunctionId::three(210, 2, 1),
            FunctionId::three(210, 2, 2),
        ],
        "the volume, the stray report, the awaited report, then the report of the second ask"
    );
    let asks = firmware_asks(&tap);
    assert_eq!(asks[0], (first_ask, 1));
    assert_eq!(
        asks[1],
        (report_at + FIRMWARE_ASK_DELAY, 2),
        "the second ask followed the awaited report, not the volume or the stray report"
    );
}

/// The app neither retries nor times out: a report that never comes ends the chain.
#[tokio::test(start_paused = true)]
async fn a_report_that_never_comes_leaves_the_later_subsystems_unasked() {
    let (mut s, tap, report) = reporting_session().await;
    *report.lock().unwrap() = Report::Never;
    assert!(
        tokio::time::timeout(Duration::from_secs(600), s.recv())
            .await
            .is_err(),
        "nothing is heard"
    );
    let asked: Vec<u8> = firmware_asks(&tap)
        .into_iter()
        .map(|(_, sub)| sub)
        .collect();
    assert_eq!(asked, [1], "one ask, never repeated, and no second");
    // Still the one ask after any more time.
    let _ = tokio::time::timeout(Duration::from_secs(3600), s.recv()).await;
    assert_eq!(firmware_asks(&tap).len(), 1);
}

/// A link that goes in the middle of the chain takes it with it: the next link asks again from
/// the first subsystem.
#[tokio::test(start_paused = true)]
async fn a_link_lost_mid_chain_starts_again_from_the_first_subsystem() {
    let (mut s, tap) = tapped_session(Passphrase::NONE, Passphrase::NONE).await;
    let heard = tokio::time::timeout(Duration::from_secs(1), s.recv())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(heard.id, FunctionId::three(210, 2, 1));
    // The second ask is a delay away when the link goes.
    s.close().await;
    assert!(s.recv().await.is_none());
    assert_eq!(firmware_asks(&tap).len(), 1);
    s.connect().await.unwrap();
    read_until_quiet(&mut s).await;
    let asked: Vec<u8> = firmware_asks(&tap)
        .into_iter()
        .map(|(_, sub)| sub)
        .collect();
    assert_eq!(asked, [1, 1, 2], "the new link began again with the first");
}

/// Reads dropped at any point of the chain neither lose an ask nor send one twice.
#[tokio::test(start_paused = true)]
async fn reads_dropped_during_the_chain_lose_and_double_no_ask() {
    let (mut s, tap) = tapped_session(Passphrase::NONE, Passphrase::NONE).await;
    // Every 100 ms the read is dropped; the waits for the delays are crossed in pieces.
    for _ in 0..30 {
        let _ = tokio::time::timeout(Duration::from_millis(100), s.recv()).await;
    }
    let asked: Vec<u8> = firmware_asks(&tap)
        .into_iter()
        .map(|(_, sub)| sub)
        .collect();
    assert_eq!(asked, [1, 2]);
}

#[tokio::test(start_paused = true)]
async fn a_profile_without_subsystems_asks_nothing() {
    let mut profile = builtin("gungnir2-v2");
    profile.firmware_subsystems.clear();
    let (_s, tap) = tapped_session_of(profile, Passphrase::NONE, Passphrase::NONE).await;
    assert_eq!(sent_ids(&tap), [vec![FunctionId::one(1)]]);
}

#[tokio::test(start_paused = true)]
async fn the_answers_become_readings() {
    let (mut s, _tap) = tapped_session(Passphrase::NONE, Passphrase::NONE).await;
    let mut heard = Vec::new();
    while let Ok(Some(m)) = tokio::time::timeout(Duration::from_millis(500), s.recv()).await {
        heard.push(m);
    }
    for sub in [1, 2] {
        let id = FunctionId::three(210, 2, sub);
        assert!(
            heard.iter().any(|m| m.id == id && m.value == Value::U16(3)),
            "210.2.{sub} came out of recv with the fake's build: {heard:?}"
        );
        assert_eq!(s.state().get(id).map(|m| &m.value), Some(&Value::U16(3)));
    }
}

#[tokio::test(start_paused = true)]
async fn a_refused_link_asks_nothing_until_the_code_is_corrected() {
    let device = Passphrase::from_digits([1, 2, 3, 4]).unwrap();
    let wrong = Passphrase::from_digits([9, 9, 9, 9]).unwrap();
    let (mut s, tap) = tapped_session(device, wrong).await;
    assert!(s.refused());
    // Not even once the delay of the first ask is long past.
    let _ = tokio::time::timeout(Duration::from_secs(5), s.recv()).await;
    assert_eq!(
        sent_ids(&tap),
        [vec![FunctionId::one(1)]],
        "a refused link asks no firmware"
    );
    // The corrected code lifts the refusal and owes a refresh; the ask follows it, once.
    s.set_passphrase(device);
    while let Ok(Some(_)) = tokio::time::timeout(Duration::from_millis(500), s.recv()).await {}
    let ask = |sub| vec![FunctionId::three(210, 2, sub)];
    assert_eq!(
        sent_ids(&tap),
        [
            vec![FunctionId::one(1)],
            vec![FunctionId::one(1)],
            ask(1),
            ask(2)
        ]
    );
}

#[tokio::test(start_paused = true)]
async fn a_device_coming_back_on_refreshes_without_asking_firmware_again() {
    let (mut s, tap) = tapped_session(Passphrase::NONE, Passphrase::NONE).await;
    read_until_quiet(&mut s).await;
    let before = sent_ids(&tap).len();
    s.refresh_due = true;
    s.flush_refresh().await.unwrap();
    let after = sent_ids(&tap);
    assert_eq!(after.len(), before + 1);
    assert_eq!(after[before], [FunctionId::one(1)]);
}

#[tokio::test(start_paused = true)]
async fn an_ask_dropped_in_its_write_spacing_is_written_by_the_next_call() {
    let (mut s, tap) = tapped_session(Passphrase::NONE, Passphrase::NONE).await;
    let ask = |sub| vec![FunctionId::three(210, 2, sub)];
    let connected = sent_ids(&tap).len();
    // The ask falls due just after another write, so it waits out the write spacing.
    tokio::time::sleep(FIRMWARE_ASK_DELAY).await;
    s.set_no_wait(volume(1)).await.unwrap();
    let cut = tokio::time::timeout(Duration::from_millis(10), s.flush_refresh()).await;
    assert!(cut.is_err(), "the ask was still waiting out its spacing");
    assert_eq!(sent_ids(&tap)[connected..], [vec![FunctionId::one(10)]]);
    // The next call writes it, once; and sends nothing more while the report is awaited.
    s.flush_refresh().await.unwrap();
    s.flush_refresh().await.unwrap();
    assert_eq!(
        sent_ids(&tap)[connected..],
        [vec![FunctionId::one(10)], ask(1)]
    );
}

/// A set is not held up by a firmware ask that is due, nor by the wait for one, and the ask
/// then goes out at the next read.
#[tokio::test(start_paused = true)]
async fn a_set_is_not_held_up_by_the_chain() {
    let (mut s, tap) = tapped_session(Passphrase::NONE, Passphrase::NONE).await;
    let connected = sent_ids(&tap).len();
    // Inside the delay.
    let began = Instant::now();
    s.set(volume(5)).await.unwrap();
    assert!(
        began.elapsed() < FIRMWARE_ASK_DELAY,
        "took {:?}",
        began.elapsed()
    );
    // With the ask due.
    tokio::time::sleep(FIRMWARE_ASK_DELAY).await;
    let began = Instant::now();
    s.set(volume(6)).await.unwrap();
    assert!(
        began.elapsed() < s.config.write_spacing,
        "took {:?}",
        began.elapsed()
    );
    assert_eq!(
        sent_ids(&tap)[connected..],
        [vec![FunctionId::one(10)], vec![FunctionId::one(10)]],
        "no ask went out before or between the sets"
    );
    let heard = tokio::time::timeout(Duration::from_secs(1), s.recv())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(heard.id, FunctionId::three(210, 2, 1));
    assert_eq!(firmware_asks(&tap).len(), 1);
}

/// A reading that arrives while the next ask waits for its time is handed over at once, and
/// the ask still goes out on time.
#[tokio::test(start_paused = true)]
async fn a_reading_is_not_held_up_by_the_wait_for_an_ask() {
    let profile = builtin("gungnir2-v2");
    let transport = fake_of(&profile, Passphrase::NONE);
    let advert = transport.advertisement();
    let tap = FrameTap::new();
    let tapped = TappedTransport::new(Arc::clone(&transport) as Arc<dyn Transport>, tap.clone());
    let mut s = Session::new(Arc::new(tapped), advert, profile, Passphrase::NONE);
    s.connect().await.unwrap();
    let armed = tap.elapsed();
    let sooner = Duration::from_millis(100);
    tokio::spawn(async move {
        tokio::time::sleep(sooner).await;
        transport.push(&[Message::status(FunctionId::one(10), Value::U8(42))]);
    });
    let heard = s.recv().await.unwrap();
    assert_eq!(heard.id, FunctionId::one(10));
    assert_eq!(tap.elapsed(), armed + sooner, "handed over when it arrived");
    let heard = s.recv().await.unwrap();
    assert_eq!(heard.id, FunctionId::three(210, 2, 1));
    assert_eq!(firmware_asks(&tap), [(armed + FIRMWARE_ASK_DELAY, 1)]);
}

#[tokio::test(start_paused = true)]
async fn the_answers_to_a_refresh_written_under_another_code_prove_nothing() {
    let device = Passphrase::from_digits([1, 2, 3, 4]).unwrap();
    let wrong = Passphrase::from_digits([9, 9, 9, 9]).unwrap();
    let (mut s, _tap) = tapped_session(device, wrong).await;
    assert!(s.refused());
    // The corrected code owes a refresh, which goes out under it...
    s.set_passphrase(device);
    s.flush_refresh().await.unwrap();
    // ...and the code changes again before its answers are read.
    s.set_passphrase(wrong);
    while let Ok(Some(_)) = tokio::time::timeout(Duration::from_millis(500), s.recv()).await {}
    assert!(!s.code_accepted());
}

#[tokio::test(start_paused = true)]
async fn a_corrected_code_asks_once_it_is_proven_and_a_wrong_correction_spends_nothing() {
    let device = Passphrase::from_digits([1, 2, 3, 4]).unwrap();
    let refused = Passphrase::from_digits([9, 9, 9, 9]).unwrap();
    let wrong_again = Passphrase::from_digits([8, 8, 8, 8]).unwrap();
    let (mut s, tap) = tapped_session(device, refused).await;
    assert!(s.refused());
    let firmware_frames = |tap: &FrameTap| {
        sent_ids(tap)
            .into_iter()
            .flatten()
            .filter(|id| id.first() == 210)
            .collect::<Vec<_>>()
    };

    // A correction the device refuses again sends its refresh and nothing else.
    s.set_passphrase(wrong_again);
    while let Ok(Some(_)) = tokio::time::timeout(Duration::from_millis(500), s.recv()).await {}
    assert!(s.refused());
    assert_eq!(
        sent_ids(&tap),
        [vec![FunctionId::one(1)], vec![FunctionId::one(1)]]
    );
    assert!(firmware_frames(&tap).is_empty());

    // The right code: its refresh, then, once its burst has proven it, one ask per subsystem.
    s.set_passphrase(device);
    while let Ok(Some(_)) = tokio::time::timeout(Duration::from_millis(500), s.recv()).await {}
    assert!(s.code_accepted());
    assert_eq!(
        firmware_frames(&tap),
        [FunctionId::three(210, 2, 1), FunctionId::three(210, 2, 2)]
    );
    let frames = tap.frames();
    let ask_at = frames
        .iter()
        .position(|f| {
            f.direction == FrameDirection::Sent
                && svolder_proto::decode_command(&f.bytes)
                    .unwrap()
                    .body
                    .messages
                    .iter()
                    .any(|m| m.id.first() == 210)
        })
        .unwrap();
    let last_refresh = frames[..ask_at]
        .iter()
        .rposition(|f| {
            f.direction == FrameDirection::Sent
                && svolder_proto::decode_command(&f.bytes)
                    .unwrap()
                    .body
                    .messages
                    .iter()
                    .any(|m| m.id == FunctionId::one(1))
        })
        .unwrap();
    assert!(
        frames[last_refresh..ask_at]
            .iter()
            .any(|f| f.direction == FrameDirection::Received),
        "the burst that proved the code was read before the ask"
    );
}

/// A profile that names no function has nothing a refresh burst could prove a code with, so a
/// corrected code that lifted a refusal defers the firmware ask until a set's echo proves it:
/// then, and not before, each subsystem is asked, once.
#[tokio::test(start_paused = true)]
async fn a_corrected_code_proven_by_a_sets_echo_then_asks_for_the_firmware_once() {
    let device = Passphrase::from_digits([1, 2, 3, 4]).unwrap();
    let refused = Passphrase::from_digits([9, 9, 9, 9]).unwrap();
    let full = builtin("gungnir2-v2");
    // The device has every function; the session's profile names none of them.
    let mut bare = full.clone();
    bare.controls.clear();
    bare.eq = None;
    let transport = fake_of(&full, device);
    let advert = transport.advertisement();
    let tap = FrameTap::new();
    let tapped = TappedTransport::new(transport, tap.clone());
    let mut s = Session::new(Arc::new(tapped), advert, bare, refused);
    s.connect().await.unwrap();
    assert!(s.refused());
    let asks = |tap: &FrameTap| {
        sent_messages(tap)
            .into_iter()
            .flatten()
            .filter(|m| m.id.first() == 210)
            .map(|m| m.id)
            .collect::<Vec<_>>()
    };
    assert!(asks(&tap).is_empty(), "a refused link asks nothing");

    // The corrected code lifts the refusal; its refresh awaits nothing, so nothing proves it.
    s.set_passphrase(device);
    while let Ok(Some(_)) = tokio::time::timeout(Duration::from_millis(500), s.recv()).await {}
    assert!(!s.refused());
    assert!(!s.code_accepted());
    assert!(asks(&tap).is_empty(), "an unproven code defers the ask");

    // A set's echo proves it; the next read then asks, once per subsystem and no more.
    s.set(Message::command(FunctionId::one(10), Value::U8(100)))
        .await
        .expect("the device echoes");
    assert!(s.code_accepted());
    for _ in 0..2 {
        while let Ok(Some(_)) = tokio::time::timeout(Duration::from_millis(500), s.recv()).await {}
    }
    assert_eq!(
        asks(&tap),
        [FunctionId::three(210, 2, 1), FunctionId::three(210, 2, 2)]
    );
}

/// A fake device without a passphrase, set by the fake's own `knobs`.
fn fake_with(knobs: &[(&str, &str)]) -> Arc<FakeTransport> {
    let knob = |name: &str| match name {
        "SVOLDER_FAKE_PASSPHRASE" => Some("none".into()),
        _ => (knobs.iter().find(|(k, _)| *k == name)).map(|(_, value)| (*value).into()),
    };
    Arc::new(FakeTransport::from_knobs(&Registry::builtin().unwrap(), knob).unwrap())
}

/// A connected session over a tapped fake Loki Max. Its bands are reported on the short
/// two-id form when `short`, and a recall reports nothing when `silent`; `firmware` gives the
/// profile two firmware subsystems to ask for. The tap has the connect's own frames in it.
async fn loki_session(
    short: bool,
    silent: bool,
    firmware: bool,
    config: SessionConfig,
) -> (Session, FrameTap, Arc<FakeTransport>) {
    let mut knobs = vec![("SVOLDER_FAKE_PROFILE", "lokimax")];
    if short {
        knobs.push(("SVOLDER_FAKE_LOKI_REPORTS", "short"));
    }
    if silent {
        knobs.push(("SVOLDER_FAKE_SILENT_RECALL", "1"));
    }
    let fake = fake_with(&knobs);
    let mut profile = builtin("lokimax");
    if firmware {
        profile.firmware_subsystems = vec![1, 2];
    }
    let advert = fake.advertisement();
    let tap = FrameTap::new();
    let tapped = TappedTransport::new(Arc::clone(&fake) as Arc<dyn Transport>, tap.clone());
    let mut s = Session::with_config(Arc::new(tapped), advert, profile, Passphrase::NONE, config);
    s.connect().await.unwrap();
    (s, tap, fake)
}

/// Read for `span` of virtual time, handing nothing back.
async fn read_for(s: &mut Session, span: Duration) {
    let end = Instant::now() + span;
    while let Ok(Some(_)) = tokio::time::timeout_at(end, s.recv()).await {}
}

/// When each function 1 the session sent went out.
fn refresh_times(tap: &FrameTap) -> Vec<Duration> {
    tap.frames()
        .into_iter()
        .filter(|f| f.direction == FrameDirection::Sent)
        .filter(|f| {
            svolder_proto::decode_command(&f.bytes)
                .unwrap()
                .body
                .messages
                .iter()
                .any(|m| m.id == FunctionId::one(1))
        })
        .map(|f| f.at)
        .collect()
}

/// The recall of `slot`, as `set recall <slot>` builds it.
fn recall(s: &Session, slot: &str) -> Message {
    svolder_profiles::intent(s.profile(), "recall", slot).unwrap()
}

#[tokio::test(start_paused = true)]
async fn a_band_reported_on_its_two_id_form_is_read_as_the_band() {
    let (mut s, _, fake) = loki_session(true, false, false, SessionConfig::default()).await;
    let band = FunctionId::three(6, 1, 3);
    let mut heard = Vec::new();
    // A fresh report of band 1 on its two-id form, and one of band 2 on a third id under its
    // prefix.
    fake.push(&[Message::status(FunctionId::two(6, 1), Value::U8(20))]);
    fake.push(&[Message::status(FunctionId::three(6, 2, 9), Value::U8(7))]);
    while let Ok(Some(m)) = tokio::time::timeout(Duration::from_secs(1), s.recv()).await {
        heard.push(m);
    }
    assert!(
        heard
            .iter()
            .all(|m| m.id.first() != 6 || m.id.third() == Some(3)),
        "recv hands out the band's own id and never the alias: {heard:?}"
    );
    assert!(heard.contains(&Message::status(band, Value::U8(20))));
    assert!(heard.contains(&Message::status(FunctionId::three(6, 2, 3), Value::U8(7))));
    assert_eq!(s.state().get(band).map(|m| &m.value), Some(&Value::U8(20)));
    assert!(s.state().get(FunctionId::two(6, 1)).is_none());
    assert!(s.state().get(FunctionId::three(6, 2, 9)).is_none());
}

#[tokio::test(start_paused = true)]
async fn a_refresh_whose_bands_come_on_the_two_id_form_completes_its_burst() {
    let before = Instant::now();
    let (mut s, tap, _) = loki_session(true, true, false, SessionConfig::default()).await;
    assert!(
        before.elapsed() < SessionConfig::default().drain_idle,
        "the connect's burst ends complete, not on a quiet gap"
    );
    assert!(s.code_accepted());
    // The refresh the recall guard writes counts its burst the same way: owed on `6.1.3`, it is
    // paid by the report on `6.1`.
    s.set_no_wait(recall(&s, "1")).await.unwrap();
    read_for(&mut s, Duration::from_secs(2)).await;
    assert_eq!(refresh_times(&tap).len(), 2);
    assert!(s.burst.is_none(), "the guard's refresh burst is complete");
}

#[tokio::test(start_paused = true)]
async fn a_write_on_the_two_id_form_is_confirmed_by_the_bands_report() {
    for short in [false, true] {
        let (mut s, _, _) = loki_session(short, false, false, SessionConfig::default()).await;
        let echo = s
            .set(Message::command(FunctionId::two(6, 1), Value::U8(20)))
            .await
            .unwrap_or_else(|e| panic!("short={short}: {e}"));
        assert_eq!(
            echo,
            Message::status(FunctionId::three(6, 1, 3), Value::U8(20))
        );
        assert_eq!(
            s.state().get(FunctionId::three(6, 1, 3)).map(|m| &m.value),
            Some(&Value::U8(20))
        );
    }
}

#[tokio::test(start_paused = true)]
async fn a_recall_sends_one_empty_data_frame_on_7_2_and_the_slot() {
    let (mut s, tap, _) = loki_session(false, false, false, SessionConfig::default()).await;
    let sent = tap.frames().len();
    s.set_no_wait(recall(&s, "2")).await.unwrap();
    let frames: Vec<_> = tap.frames()[sent..]
        .iter()
        .filter(|f| f.direction == FrameDirection::Sent)
        .cloned()
        .collect();
    assert_eq!(frames.len(), 1);
    // Four bytes of passphrase field, then the length, header 0x03 and the three ids.
    assert_eq!(frames[0].bytes[4..10], [4, 0, 0x03, 7, 2, 2]);
    assert_eq!(
        frames[0].bytes.len(),
        12,
        "no data bytes, then the checksum"
    );
    let decoded = svolder_proto::decode_command(&frames[0].bytes).unwrap();
    assert_eq!(
        decoded.body.messages,
        [Message::command(
            FunctionId::three(7, 2, 2),
            Value::Data(vec![])
        )]
    );
}

#[tokio::test(start_paused = true)]
async fn a_recall_whose_bands_are_reported_asks_for_no_refresh() {
    let (mut s, tap, _) = loki_session(false, false, false, SessionConfig::default()).await;
    s.set_no_wait(recall(&s, "2")).await.unwrap();
    read_for(&mut s, Duration::from_secs(2)).await;
    assert_eq!(refresh_times(&tap).len(), 1, "the connect's refresh alone");
}

#[tokio::test(start_paused = true)]
async fn a_recall_with_no_band_report_within_a_second_asks_for_one_refresh() {
    let (mut s, tap, _) = loki_session(false, true, false, SessionConfig::default()).await;
    let recalled = tap.elapsed();
    s.set_no_wait(recall(&s, "2")).await.unwrap();
    read_for(
        &mut s,
        (recalled + Duration::from_millis(999)).saturating_sub(tap.elapsed()),
    )
    .await;
    assert_eq!(refresh_times(&tap).len(), 1, "nothing at 999 ms");
    read_for(&mut s, Duration::from_millis(100)).await;
    assert_eq!(
        refresh_times(&tap)[1..],
        [recalled + Duration::from_secs(1)],
        "one refresh, at one second"
    );
    read_for(&mut s, Duration::from_secs(10)).await;
    assert_eq!(refresh_times(&tap).len(), 2, "still one");
}

#[tokio::test(start_paused = true)]
async fn a_save_arms_no_refresh() {
    let (mut s, tap, _) = loki_session(false, true, false, SessionConfig::default()).await;
    let save = svolder_profiles::intent(s.profile(), "save", "1").unwrap();
    s.set_no_wait(save).await.unwrap();
    read_for(&mut s, Duration::from_secs(10)).await;
    assert_eq!(refresh_times(&tap).len(), 1, "the connect's refresh alone");
}

#[tokio::test(start_paused = true)]
async fn a_raw_recall_frame_arms_the_guard_as_set_recall_does() {
    let (mut s, tap, _) = loki_session(false, true, false, SessionConfig::default()).await;
    let raw = Message::command(FunctionId::three(7, 2, 3), Value::Data(vec![]));
    assert_eq!(raw, recall(&s, "3"));
    let recalled = tap.elapsed();
    // The waited set, as the daemon's raw command takes it: no echo is awaited.
    let sent = s.set(raw.clone()).await.unwrap();
    assert_eq!(sent, raw);
    read_for(&mut s, Duration::from_secs(5)).await;
    assert_eq!(
        refresh_times(&tap)[1..],
        [recalled + Duration::from_secs(1)]
    );
}

#[tokio::test(start_paused = true)]
async fn a_waited_set_of_an_action_returns_at_once_and_arms_the_guard() {
    let (mut s, tap, _) = loki_session(false, true, false, SessionConfig::default()).await;
    let recalled = tap.elapsed();
    let began = Instant::now();
    let sent = s.set(recall(&s, "2")).await.unwrap();
    assert_eq!(sent, recall(&s, "2"));
    assert!(
        began.elapsed() < s.config().set_timeout,
        "no echo is waited for: {:?}",
        began.elapsed()
    );
    read_for(&mut s, Duration::from_secs(10)).await;
    assert_eq!(
        refresh_times(&tap)[1..],
        [recalled + Duration::from_secs(1)],
        "exactly one refresh, at one second"
    );
}

/// A guard that falls due while a waited set awaits its echo writes its refresh then.
#[tokio::test(start_paused = true)]
async fn a_guard_falling_due_during_a_waited_set_is_written_at_once() {
    let (mut s, tap, _) = loki_session(false, true, false, SessionConfig::default()).await;
    let recalled = tap.elapsed();
    s.set_no_wait(recall(&s, "2")).await.unwrap();
    // No device answers function 200, so this waits for its whole timeout.
    let err = s
        .set(Message::command(FunctionId::one(200), Value::Data(vec![])))
        .await
        .unwrap_err();
    assert!(matches!(err, BleError::Timeout(_)), "got {err:?}");
    assert!(tap.elapsed() >= recalled + Duration::from_secs(2));
    assert_eq!(
        refresh_times(&tap)[1..],
        [recalled + Duration::from_secs(1)],
        "the refresh went out at one second, not when the set ended"
    );
}

#[tokio::test(start_paused = true)]
async fn a_link_that_drops_forgets_the_guard() {
    let (mut s, tap, fake) = loki_session(false, true, false, SessionConfig::default()).await;
    s.set_no_wait(recall(&s, "2")).await.unwrap();
    assert!(s.guard.is_some());
    fake.sever();
    assert!(s.recv().await.is_none());
    assert!(s.guard.is_none());
    s.connect().await.unwrap();
    read_for(&mut s, Duration::from_secs(10)).await;
    assert_eq!(
        refresh_times(&tap).len(),
        2,
        "the connect and the reconnect"
    );
}

/// Both timed asks wait on the same stream, whichever is due first: the guard's refresh at one
/// second after the recall and the firmware ask at its delay after the connect's refresh.
#[tokio::test(start_paused = true)]
async fn the_firmware_ask_and_the_recall_guard_each_go_out_on_time_when_both_wait() {
    // The firmware asks fall due before the guard.
    let (mut s, tap, _) = loki_session(false, true, true, SessionConfig::default()).await;
    let armed = tap.elapsed();
    let recalled = tap.elapsed();
    s.set_no_wait(recall(&s, "2")).await.unwrap();
    read_for(&mut s, Duration::from_millis(1500)).await;
    assert_eq!(
        firmware_asks(&tap),
        [
            (armed + FIRMWARE_ASK_DELAY, 1),
            (armed + FIRMWARE_ASK_DELAY * 2, 2)
        ]
    );
    assert_eq!(
        refresh_times(&tap)[1..],
        [recalled + Duration::from_secs(1)]
    );

    // The guard falls due before the first firmware ask.
    let config = SessionConfig {
        firmware_delay: Duration::from_secs(2),
        ..SessionConfig::default()
    };
    let (mut s, tap, _) = loki_session(false, true, true, config).await;
    let armed = tap.elapsed();
    let recalled = tap.elapsed();
    s.set_no_wait(recall(&s, "2")).await.unwrap();
    read_for(&mut s, Duration::from_millis(2500)).await;
    assert_eq!(
        refresh_times(&tap)[1..],
        [recalled + Duration::from_secs(1)]
    );
    assert_eq!(firmware_asks(&tap), [(armed + Duration::from_secs(2), 1)]);
}

/// A link that loses every command carrying one function, as a device that never answers it.
struct DeafLink {
    inner: Arc<dyn Link>,
    deaf_to: FunctionId,
}

struct DeafTransport {
    inner: Arc<FakeTransport>,
    deaf_to: FunctionId,
}

#[async_trait::async_trait]
impl Transport for DeafTransport {
    async fn scan(&self, window: Duration) -> Result<crate::Advertisements, BleError> {
        self.inner.scan(window).await
    }

    async fn connect(&self, unit: svolder_proto::UnitId) -> Result<Box<dyn Link>, BleError> {
        let inner: Arc<dyn Link> = Arc::from(self.inner.connect(unit).await?);
        Ok(Box::new(DeafLink {
            inner,
            deaf_to: self.deaf_to,
        }))
    }
}

#[async_trait::async_trait]
impl Link for DeafLink {
    async fn write(&self, frame: &[u8]) -> Result<(), BleError> {
        let deaf = svolder_proto::decode_command(frame)
            .unwrap()
            .body
            .messages
            .iter()
            .any(|m| m.id == self.deaf_to);
        if deaf {
            return Ok(());
        }
        self.inner.write(frame).await
    }

    fn notifications(&self) -> Notifications {
        self.inner.notifications()
    }

    async fn disconnect(&self) -> Result<(), BleError> {
        self.inner.disconnect().await
    }
}

/// The refresh a guard writes while a set awaits its echo reports the awaited band too, and
/// that report is no echo: a device that never answers the write leaves the set to time out.
#[tokio::test(start_paused = true)]
async fn a_report_in_the_burst_of_a_guards_refresh_is_not_taken_for_the_echo() {
    let band = FunctionId::three(6, 1, 3);
    let profile = builtin("lokimax");
    let fake = fake_with(&[
        ("SVOLDER_FAKE_PROFILE", "lokimax"),
        ("SVOLDER_FAKE_SILENT_RECALL", "1"),
    ]);
    let advert = fake.advertisement();
    let deaf = DeafTransport {
        inner: Arc::clone(&fake),
        deaf_to: band,
    };
    let tap = FrameTap::new();
    let tapped = TappedTransport::new(Arc::new(deaf), tap.clone());
    let mut s = Session::new(Arc::new(tapped), advert, profile, Passphrase::NONE);
    s.connect().await.unwrap();
    let recalled = tap.elapsed();
    s.set_no_wait(recall(&s, "2")).await.unwrap();
    let err = s
        .set(Message::command(band, Value::U8(20)))
        .await
        .expect_err("the band's report in the guard's burst is not the echo");
    assert!(matches!(err, BleError::Timeout(_)), "got {err:?}");
    assert_eq!(
        refresh_times(&tap)[1..],
        [recalled + Duration::from_secs(1)],
        "the guard's refresh went out while the echo was awaited"
    );
}

/// A recall sent while a refresh is owed writes that refresh and hears its burst first, so the
/// burst's reports cannot cancel the guard; a recall that is then not reported gets its refresh.
#[tokio::test(start_paused = true)]
async fn a_recall_sent_while_a_refresh_is_owed_settles_the_burst_first() {
    let (mut s, tap, _) = loki_session(false, true, false, SessionConfig::default()).await;
    s.refresh_due = true;
    s.set_no_wait(recall(&s, "2")).await.unwrap();
    assert!(
        s.burst.is_none(),
        "the owed refresh's burst was heard out first"
    );
    let ids = sent_ids(&tap);
    let recall_id = FunctionId::three(7, 2, 2);
    assert_eq!(
        ids[1..],
        [vec![FunctionId::one(1)], vec![recall_id]],
        "the owed refresh, then the recall"
    );
    let recalled_at = tap
        .frames()
        .iter()
        .rfind(|f| f.direction == FrameDirection::Sent)
        .unwrap()
        .at;
    read_for(&mut s, Duration::from_secs(5)).await;
    let refreshes = refresh_times(&tap);
    assert_eq!(
        refreshes.len(),
        3,
        "the connect, the owed one and the guard's"
    );
    let guarded = refreshes[2] - recalled_at;
    assert!(
        guarded <= Duration::from_secs(1) && guarded >= Duration::from_millis(980),
        "the guard's refresh came a second after the recall: {guarded:?}"
    );
}

/// A session against a fake that reports changes only (`SVOLDER_FAKE_QUIET_SAME=1`), no code.
async fn quiet_session() -> Session {
    let fake = fake_with(&[("SVOLDER_FAKE_QUIET_SAME", "1")]);
    let profile = builtin("gungnir2-v2");
    let advert = fake.advertisement();
    let mut s = Session::with_config(
        fake,
        advert,
        profile,
        Passphrase::NONE,
        SessionConfig::default(),
    );
    s.connect().await.unwrap();
    s
}

/// A unit that reports a change only gives a repeated write no echo: that is sent and not
/// confirmed, never answered with the report it held; a change is echoed as usual.
#[tokio::test(start_paused = true)]
async fn a_write_of_the_held_value_with_no_echo_is_not_confirmed() {
    let mut s = quiet_session().await;
    let began = Instant::now();
    let err = s.set(volume(63)).await.unwrap_err();
    assert!(matches!(err, BleError::Timeout(_)), "got {err:?}");
    assert_eq!(began.elapsed(), s.config.set_timeout);
    let changed = s.set(volume(77)).await.unwrap();
    assert_eq!(changed.value, Value::U8(77));
    let err = s.set(volume(77)).await.unwrap_err();
    assert!(matches!(err, BleError::Timeout(_)), "got {err:?}");
}

/// A link that, as a write goes out, has an older report of one function reach the host first:
/// a status the device sent before the write, delivered after it.
struct StaleLink {
    inner: Arc<dyn Link>,
    fake: Arc<FakeTransport>,
    stale: Message,
}

struct StaleTransport {
    inner: Arc<FakeTransport>,
    stale: Message,
}

#[async_trait::async_trait]
impl Transport for StaleTransport {
    async fn scan(&self, window: Duration) -> Result<crate::Advertisements, BleError> {
        self.inner.scan(window).await
    }

    async fn connect(&self, unit: svolder_proto::UnitId) -> Result<Box<dyn Link>, BleError> {
        let inner: Arc<dyn Link> = Arc::from(self.inner.connect(unit).await?);
        Ok(Box::new(StaleLink {
            inner,
            fake: Arc::clone(&self.inner),
            stale: self.stale.clone(),
        }))
    }
}

#[async_trait::async_trait]
impl Link for StaleLink {
    async fn write(&self, frame: &[u8]) -> Result<(), BleError> {
        let writes_it = svolder_proto::decode_command(frame)
            .map(|c| c.body.messages.iter().any(|m| m.id == self.stale.id))
            .unwrap_or(false);
        if writes_it {
            self.fake.push(std::slice::from_ref(&self.stale));
        }
        self.inner.write(frame).await
    }

    fn notifications(&self) -> Notifications {
        self.inner.notifications()
    }

    async fn disconnect(&self) -> Result<(), BleError> {
        self.inner.disconnect().await
    }
}

/// A session on the fake gungnir2-v2 whose link delivers `stale` ahead of the device's echo of
/// any write of `stale.id`.
async fn stale_session(stale: Message) -> Session {
    let fake = fake_with(&[]);
    let profile = builtin("gungnir2-v2");
    let advert = fake.advertisement();
    let transport = StaleTransport { inner: fake, stale };
    let mut s = Session::new(Arc::new(transport), advert, profile, Passphrase::NONE);
    s.connect().await.unwrap();
    s
}

/// A report of the written function that was sent before the write and arrives after it is not
/// the device's answer to it: the echo that follows is.
#[tokio::test(start_paused = true)]
async fn a_stale_report_delivered_after_the_write_is_not_taken_for_the_echo() {
    let mut s = stale_session(Message::status(FunctionId::one(10), Value::U8(5))).await;
    let answer = s.set(volume(77)).await.expect("the device's echo");
    assert_eq!(
        answer.value,
        Value::U8(77),
        "the echo, not the older report"
    );
    // Nothing of the older report is left to be read as a later status.
    assert_eq!(
        s.state().get(FunctionId::one(10)).unwrap().value,
        Value::U8(77)
    );
}

/// A session on a fake the device of which never hears a write of volume, with the fake to push
/// the device's own reports through.
async fn deaf_volume_session() -> (Session, Arc<FakeTransport>) {
    let fake = fake_with(&[]);
    let profile = builtin("gungnir2-v2");
    let advert = fake.advertisement();
    let deaf = DeafTransport {
        inner: Arc::clone(&fake),
        deaf_to: FunctionId::one(10),
    };
    let mut s = Session::new(Arc::new(deaf), advert, profile, Passphrase::NONE);
    s.connect().await.unwrap();
    (s, fake)
}

/// Report volume `raw` through `fake` after each delay, as the device sending its own reports.
fn say_volume(
    fake: &Arc<FakeTransport>,
    reports: &[(Duration, u8)],
) -> tokio::task::JoinHandle<()> {
    let fake = Arc::clone(fake);
    let reports = reports.to_vec();
    tokio::spawn(async move {
        let mut at = Duration::ZERO;
        for (when, raw) in reports {
            tokio::time::sleep(when - at).await;
            at = when;
            fake.push(&[Message::status(FunctionId::one(10), Value::U8(raw))]);
        }
    })
}

/// A report of another value is held, whatever its age: the echo of the value written that
/// follows it after 300 ms, or after 1.5 s, is the answer, and the report is told apart.
#[tokio::test(start_paused = true)]
async fn an_echo_after_a_report_of_another_value_is_the_answer() {
    for echo_at in [300, 1500] {
        let (mut s, fake) = deaf_volume_session().await;
        let say = say_volume(
            &fake,
            &[
                (Duration::from_millis(10), 40),
                (Duration::from_millis(echo_at), 90),
            ],
        );
        let before = s.state().current(FunctionId::one(10)).expect("a volume");
        let before = before.value.clone();
        let began = Instant::now();
        let answer = s.set(volume(90)).await.expect("the echo");
        say.await.unwrap();
        assert_eq!(answer.value, Value::U8(90), "echo at {echo_at} ms");
        assert_eq!(began.elapsed(), Duration::from_millis(echo_at));
        let overtaken: Vec<_> = s.overtaken().iter().map(|m| m.value.clone()).collect();
        assert_eq!(
            overtaken,
            [before, Value::U8(40)],
            "what it read as the write went out, then what the echo hid"
        );
    }
}

/// With no echo after a report of another value, the wait runs to the timeout and the answer is
/// "sent, not confirmed" with what the device last reported, never that value as the echo.
#[tokio::test(start_paused = true)]
async fn no_echo_after_a_report_of_another_value_says_what_it_last_reported() {
    let (mut s, fake) = deaf_volume_session().await;
    let say = say_volume(&fake, &[(Duration::from_millis(100), 40)]);
    let began = Instant::now();
    let err = s.set(volume(90)).await.expect_err("not confirmed");
    say.await.unwrap();
    assert!(matches!(err, BleError::Unconfirmed { .. }), "got {err:?}");
    assert!(
        err.to_string()
            .starts_with("sent, not confirmed: the device last reported Volume = "),
        "got {err}"
    );
    assert_eq!(began.elapsed(), s.config.set_timeout);
    // The device's last report is still there for the stream's readers.
    let queued = s.recv().await.expect("the held report");
    assert_eq!(queued.value, Value::U8(40));
}

/// In a frame carrying a report of another value and one of the value written, the written
/// value wins, whichever comes first.
#[tokio::test(start_paused = true)]
async fn the_value_written_wins_within_one_frame() {
    for order in [[40, 90], [90, 40]] {
        let (mut s, fake) = deaf_volume_session().await;
        let pusher = Arc::clone(&fake);
        let say = tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(50)).await;
            let reports = order.map(|raw| Message::status(FunctionId::one(10), Value::U8(raw)));
            pusher.push(&reports);
        });
        let answer = s.set(volume(90)).await.expect("the echo");
        say.await.unwrap();
        assert_eq!(answer.value, Value::U8(90), "order {order:?}");
    }
}

/// A write whose echo never comes is reported as sent and not confirmed, in those words, and an
/// older reading of the function is never given as its answer, the held value included.
#[tokio::test(start_paused = true)]
async fn a_missing_echo_is_sent_not_confirmed_even_for_the_held_value() {
    let mut s = quiet_session().await;
    let held = s.state().get(FunctionId::one(10)).cloned().expect("volume");
    let err = s
        .set(Message::command(held.id, held.value.clone()))
        .await
        .expect_err("no echo came: not an answer");
    assert!(matches!(err, BleError::Timeout(_)), "got {err:?}");
    assert!(
        err.to_string().starts_with("sent, not confirmed"),
        "got {err}"
    );
}

/// A stale report of a tone control's mode or of a band's gain, delivered after the write, is not
/// the echo either: the echo that follows is.
#[tokio::test(start_paused = true)]
async fn a_stale_tone_report_delivered_after_the_write_is_not_taken_for_the_echo() {
    let eq = builtin("gungnir2-v2").eq.expect("a tone control");
    let gain = eq.band_id(0, svolder_profiles::EqParam::Gain).unwrap();
    for (id, old, new) in [(eq.mode_id(), 1, 2), (gain, 20, 70)] {
        let mut s = stale_session(Message::status(id, Value::U8(old))).await;
        let answer = s
            .set(Message::command(id, Value::U8(new)))
            .await
            .expect("the device's echo");
        assert_eq!(answer.value, Value::U8(new), "{id:?}");
    }
}

/// An echo matches by value whatever its type: a write declared u8 and reported as u16 with the
/// same value is confirmed, and with another value it is held and ends unconfirmed.
#[tokio::test(start_paused = true)]
async fn an_echo_matches_by_value_whatever_its_type() {
    let (mut s, fake) = deaf_volume_session().await;
    let pusher = Arc::clone(&fake);
    let say = tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(50)).await;
        pusher.push(&[Message::status(FunctionId::one(10), Value::U16(90))]);
    });
    let answer = s.set(volume(90)).await.expect("the same value, wider");
    say.await.unwrap();
    assert_eq!(answer.value, Value::U16(90));

    let pusher = Arc::clone(&fake);
    let say = tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(50)).await;
        pusher.push(&[Message::status(FunctionId::one(10), Value::U16(40))]);
    });
    let err = s.set(volume(90)).await.expect_err("another value");
    say.await.unwrap();
    assert!(matches!(err, BleError::Unconfirmed { .. }), "got {err:?}");
}

/// A set made after a caller asked for the readings again goes out before that refresh, and one
/// made while its burst arrives is answered by its own echo, not by the burst's older report.
#[tokio::test(start_paused = true)]
async fn a_refresh_a_caller_asked_for_holds_no_set_up() {
    let code = Passphrase::from_digits([1, 2, 3, 4]).unwrap();
    let (mut s, tap) = tapped_session(code, code).await;
    let id = FunctionId::one(10);
    s.ask_again();
    s.set(volume(20)).await.unwrap();
    assert_eq!(sent_ids(&tap)[1..], [vec![id]], "the set alone went out");
    let heard = s.recv().await.expect("a status");
    assert_eq!(
        sent_ids(&tap)[1..],
        [vec![id], vec![FunctionId::one(1)]],
        "the read wrote the refresh; it handed out {heard:?}"
    );
    let confirmed = s.set(volume(30)).await.expect("the echo");
    assert_eq!(confirmed.value.as_i64(), Some(30));
    read_for(&mut s, Duration::from_secs(5)).await;
    assert_eq!(
        refresh_times(&tap).len(),
        2,
        "the connect's and the one asked for"
    );
}

/// A caller that asks for the volume while the device, back on, has yet to say where it stands is
/// asked for once more a second later, for the answer may be lost: once, and not where the volume
/// was heard by then, or the link has gone.
#[tokio::test(start_paused = true)]
async fn a_volume_still_unheard_a_second_after_the_ask_is_asked_for_once_more() {
    let id = FunctionId::two(6, 1);
    let power = |on| Message::status(FunctionId::one(10), Value::Bool(on));
    for (lost, asks) in [(true, 1), (false, 0)] {
        let (mut s, fake) = fake_session("freya2").await;
        read_for(&mut s, Duration::from_secs(30)).await;
        fake.lose_answers(true);
        fake.push(&[power(false), power(true)]);
        read_for(&mut s, Duration::from_millis(50)).await;
        assert!(s.unheard(id));
        s.ask_again();
        read_for(&mut s, Duration::from_millis(900)).await;
        fake.lose_answers(false);
        if !lost {
            let volume = fake.device().lock().unwrap().reading(id);
            fake.push(&[Message::status(id, volume.expect("a volume"))]);
        }
        let started = Instant::now();
        let mut answers = 0;
        while started.elapsed() < Duration::from_secs(10) {
            if let Ok(Some(m)) = tokio::time::timeout(Duration::from_millis(1), s.recv()).await
                && m.id == FunctionId::one(10)
            {
                answers += 1;
                assert!(started.elapsed() < Duration::from_millis(200), "late");
            }
        }
        assert_eq!(answers, asks, "lost {lost}: answers to another ask");
        assert!(!s.unheard(id), "lost {lost}");
    }
}

/// A session over a fake Gungnir 2 whose code is `1234`, connected under `code`, on a link that
/// stays silent for `late` after it comes up.
async fn late_session(code: &str, late: Duration) -> (Session, Arc<FakeTransport>) {
    let profile = builtin("gungnir2-v2");
    let device_code = Passphrase::from_digits([1, 2, 3, 4]).unwrap();
    let fake = fake_of(&profile, device_code);
    fake.speak_late(late);
    let advert = fake.advertisement();
    let shared = Arc::clone(&fake) as Arc<dyn Transport>;
    let mut s = Session::new(
        shared,
        advert,
        profile,
        Passphrase::from_text(code).unwrap(),
    );
    s.connect().await.unwrap();
    (s, fake)
}

/// What a device said of the code is its refusal, or that it spoke without one until the time ran
/// out, or that it said nothing; the statuses read meanwhile still come out of `recv`.
#[tokio::test(start_paused = true)]
async fn a_verdict_on_the_code_waits_for_what_the_device_says() {
    let bound = Duration::from_secs(2);
    let late = Duration::from_millis(400);
    for (code, late, expected) in [
        ("9999", late, CodeVerdict::Refused),
        ("1234", late, CodeVerdict::Accepted),
        ("1234", Duration::from_secs(3600), CodeVerdict::Silent),
    ] {
        let (mut s, _fake) = late_session(code, late).await;
        let started = Instant::now();
        let verdict = s.code_verdict(started + bound).await.expect("a link");
        assert_eq!(verdict, expected, "{code} {late:?}");
        assert!(started.elapsed() <= bound, "{:?}", started.elapsed());
        if verdict == CodeVerdict::Accepted {
            let next = tokio::time::timeout(Duration::ZERO, s.recv()).await;
            assert!(matches!(next, Ok(Some(_))), "{next:?}");
        }
    }
}

/// A code the connect has already shown to work, or to be refused, is told at once, and a link
/// lost during the wait is an error.
#[tokio::test(start_paused = true)]
async fn a_verdict_on_a_code_already_judged_takes_no_time() {
    for (code, expected) in [
        ("9999", CodeVerdict::Refused),
        ("1234", CodeVerdict::Accepted),
    ] {
        let (mut s, _fake) = late_session(code, Duration::ZERO).await;
        let started = Instant::now();
        let verdict = s.code_verdict(started + Duration::from_secs(2)).await;
        assert_eq!(verdict.expect("a link"), expected);
        assert_eq!(started.elapsed(), Duration::ZERO);
    }
    let (mut s, fake) = late_session("1234", Duration::from_secs(1)).await;
    fake.sever();
    let lost = s
        .code_verdict(Instant::now() + Duration::from_secs(2))
        .await;
    assert!(matches!(lost, Err(BleError::Connection(_))), "{lost:?}");
    assert!(!s.is_connected());
}

/// A connected session on a fake of the built-in `profile`, quiet since a second, and the fake.
async fn fake_session(profile: &str) -> (Session, Arc<FakeTransport>) {
    let profile = builtin(profile);
    let fake = fake_of(&profile, Passphrase::NONE);
    let advert = fake.advertisement();
    let transport = Arc::clone(&fake) as Arc<dyn Transport>;
    let mut s = Session::new(transport, advert, profile, Passphrase::NONE);
    s.connect().await.unwrap();
    read_for(&mut s, Duration::from_secs(1)).await;
    (s, fake)
}

/// Write a level's step, waited for or not.
async fn step(
    s: &mut Session,
    message: &mut Message,
    look: impl Into<Look>,
    no_wait: bool,
) -> Result<(), BleError> {
    match no_wait {
        true => s.set_step_no_wait(message, look).await,
        false => s.set_step(message, look).await.map(|_| ()),
    }
}

/// The volume the fake device is at.
fn volume_of(fake: &FakeTransport, id: FunctionId) -> Option<i64> {
    let device = fake.device();
    let device = device.lock().unwrap();
    device.reading(id).and_then(|value| value.as_i64())
}

/// A step up worked out from a level is not written once the device has reported a lower one, read
/// before or arriving in the wait for the write spacing, nor when the knob went down and came back:
/// what the device reported is told, and handed out in the order it came. A report of that level, once
/// or twice, or of a higher one, lets it through.
#[tokio::test(start_paused = true)]
async fn a_step_up_is_not_written_over_a_lower_level_already_reported() {
    let id = FunctionId::one(10);
    let other = |raw: u8| Message::status(FunctionId::one(11), Value::U8(raw));
    let said = |raw: u8| Message::status(id, Value::U8(raw));
    for no_wait in [false, true] {
        for late in [false, true] {
            for (reports, written) in [
                (vec![other(1), said(10), other(2)], false),
                (vec![said(10), said(10)], false),
                (vec![said(10), other(1), said(100)], false),
                (vec![said(100), said(100)], true),
                (vec![other(1), said(104), other(2)], true),
                (vec![], true),
            ] {
                let (mut s, fake) = fake_session("gungnir2-v2").await;
                s.set(volume(100)).await.unwrap();
                if !late {
                    tokio::time::sleep(Duration::from_secs(1)).await;
                }
                let say = {
                    let (fake, reports) = (Arc::clone(&fake), reports.clone());
                    tokio::spawn(async move {
                        if late {
                            tokio::time::sleep(Duration::from_millis(5)).await;
                        }
                        reports
                            .iter()
                            .for_each(|m| fake.push(std::slice::from_ref(m)));
                    })
                };
                if !late {
                    say.await.unwrap();
                }
                let climb = Basis::Climb { from: 100 };
                let outcome = step(&mut s, &mut volume(101), climb, no_wait).await;
                let case = format!("{reports:?}, no wait {no_wait}, late {late}");
                assert_eq!(
                    volume_of(&fake, id),
                    Some(if written { 101 } else { 100 }),
                    "{case}"
                );
                if written {
                    outcome.expect(&case);
                    continue;
                }
                assert!(
                    matches!(outcome, Err(BleError::Overtaken)),
                    "{case}: {outcome:?}"
                );
                let lowest = s.overtaken().iter().filter_map(|m| m.value.as_i64()).min();
                assert_eq!(lowest, Some(10), "{case}");
                for report in &reports {
                    let next = tokio::time::timeout(Duration::ZERO, s.recv()).await;
                    let next = next.expect(&case).expect("a link");
                    assert_eq!((next.id, &next.value), (report.id, &report.value), "{case}");
                }
            }
        }
    }
}

/// A step that names the report it was worked out from is written as it is for as long as the device
/// says nothing more, though an earlier raise was not confirmed. Once it has said anything, the very
/// level it reads as well, a level is written only where it is no higher, and one that counts from there
/// not at all: nothing goes out then, and the reports are still handed out.
#[tokio::test(start_paused = true)]
async fn a_step_from_an_older_report_is_a_level_that_cannot_raise_or_is_not_written() {
    let id = FunctionId::one(10);
    let said = |raw: u8| Message::status(id, Value::U8(raw));
    for no_wait in [false, true] {
        for (says, to, counts, written) in [
            (None, 91, false, true),
            (None, 91, true, true),
            (None, 89, false, true),
            (Some(20), 91, false, false),
            (Some(20), 89, false, false),
            (Some(20), 21, false, false),
            (Some(20), 20, false, true),
            (Some(20), 7, false, true),
            (Some(20), 7, true, false),
            (Some(13), 91, true, false),
            (Some(100), 91, false, true),
            (Some(100), 91, true, false),
        ] {
            let case = format!("{says:?} {to} {counts}, no wait {no_wait}");
            let (mut s, fake) = fake_session("gungnir2-v2").await;
            s.set(volume(13)).await.unwrap();
            let word = s.word(id);
            let look = |word| Look {
                word,
                counts,
                ..Look::default()
            };
            fake.lose_answers(true);
            let raised = s.set_step(&mut volume(90), look(word)).await;
            assert!(matches!(raised, Err(BleError::Timeout(_))), "{raised:?}");
            fake.lose_answers(false);
            says.iter().for_each(|raw| fake.push(&[said(*raw)]));
            let before = fake.written().len();
            let outcome = step(&mut s, &mut volume(to), look(word), no_wait).await;
            assert_eq!(
                fake.written().len() - before,
                usize::from(written),
                "{case}"
            );
            if written {
                outcome.expect(&case);
                assert_eq!(volume_of(&fake, id), Some(i64::from(to)), "{case}");
                continue;
            }
            assert!(
                matches!(outcome, Err(BleError::Outdated)),
                "{case}: {outcome:?}"
            );
            let next = tokio::time::timeout(Duration::ZERO, s.recv()).await;
            assert_eq!(next.expect(&case).map(|m| m.value), says.map(Value::U8));
            // Worked out from that report it goes out.
            assert_ne!(s.word(id), word, "{case}");
            let now = look(s.word(id));
            step(&mut s, &mut volume(to), now, no_wait)
                .await
                .expect(&case);
            assert_eq!(volume_of(&fake, id), Some(i64::from(to)), "{case}");
        }
    }
}

/// No report is the same as one of another session, another link or before the device was switched off:
/// a step that names one of those is not written while the device has yet to say where the level stands,
/// each in its own words, nor is a raise after that.
#[tokio::test(start_paused = true)]
async fn a_report_from_another_link_is_never_the_last_one() {
    let (id, power) = (FunctionId::two(6, 1), FunctionId::one(10));
    let volume = |raw| Message::command(id, Value::U8(raw));
    let (mut other, _fake) = fake_session("freya2").await;
    other.set(volume(30)).await.unwrap();
    for (basis, refused) in [
        (Some(Basis::Press { from: 30, by: 1 }), BleError::Unread),
        (Some(Basis::Lowering), BleError::Unheard),
        (None, BleError::Outdated),
    ] {
        for (away, no_wait) in [(true, false), (true, true), (false, false), (false, true)] {
            let (mut s, fake) = fake_session("freya2").await;
            s.set(volume(30)).await.unwrap();
            let word = s.word(id);
            assert!(word.is_some() && word != other.word(id));
            match away {
                true => s.state.set_stale(true),
                false => {
                    let turned = |on| Message::status(power, Value::Bool(on));
                    fake.push(&[turned(false), turned(true)]);
                    let _ = tokio::time::timeout(Duration::ZERO, s.recv()).await;
                }
            }
            assert_eq!(s.word(id), None);
            let counts = false;
            let look = Look {
                basis,
                word,
                counts,
            };
            let written = fake.written().len();
            let outcome = step(&mut s, &mut volume(31), look, no_wait).await;
            let case = format!("{basis:?}, away {away}, no wait {no_wait}: {outcome:?}");
            // One that came back on may have answered the refresh before the write's turn.
            let refused = match away {
                true => vec![refused.to_string()],
                false => vec![refused.to_string(), BleError::Outdated.to_string()],
            };
            let said = outcome.expect_err(&case).to_string();
            assert!(refused.contains(&said), "{case}");
            assert_eq!(fake.written().len(), written, "{case}");
            fake.push(&[Message::status(id, Value::U8(30))]);
            read_for(&mut s, Duration::from_millis(1)).await;
            let after = step(&mut s, &mut volume(31), look, no_wait).await;
            assert!(
                matches!(after, Err(BleError::Outdated)),
                "{case}, then {after:?}"
            );
        }
    }
}

/// A step up is not written to a device that has come back on and not said yet where it stands, nor
/// on a link it has reported nothing on. The refresh that comes back on owes goes out all the same.
#[tokio::test(start_paused = true)]
async fn a_step_up_is_not_written_before_a_device_back_on_says_where_it_stands() {
    let (id, power) = (FunctionId::two(6, 1), FunctionId::one(10));
    for no_wait in [false, true] {
        let (mut s, fake) = fake_session("freya2").await;
        s.set(Message::command(id, Value::U8(100))).await.unwrap();
        fake.device().lock().unwrap().set_raw(id, Value::U8(40));
        let turned = |on| Message::status(power, Value::Bool(on));
        fake.push(&[turned(false), turned(true)]);
        let mut next = Message::command(id, Value::U8(101));
        let outcome = step(&mut s, &mut next, Basis::Climb { from: 100 }, no_wait).await;
        assert!(matches!(outcome, Err(BleError::Overtaken)), "{outcome:?}");
        read_for(&mut s, Duration::from_secs(1)).await;
        assert_eq!(volume_of(&fake, id), Some(40), "no wait {no_wait}");
        let read = s.state().current(id).expect("the refresh reports it");
        assert_eq!(read.value.as_i64(), Some(40));

        s.state.set_stale(true);
        let mut next = Message::command(id, Value::U8(41));
        let outcome = step(&mut s, &mut next, Basis::Climb { from: 40 }, no_wait).await;
        assert!(matches!(outcome, Err(BleError::Overtaken)), "{outcome:?}");
    }
}

/// A step waits for no more than a plain set does: a refresh a caller asked for holds none up.
#[tokio::test(start_paused = true)]
async fn a_step_waits_for_nothing_a_set_does_not_wait_for() {
    let mut took = Vec::new();
    for basis in [
        None,
        Some(Basis::Climb { from: 100 }),
        Some(Basis::Press { from: 100, by: 1 }),
        Some(Basis::Lowering),
    ] {
        let (mut s, fake) = fake_session("gungnir2-v2").await;
        s.set(volume(100)).await.unwrap();
        fake.answer_late(Duration::from_millis(40));
        s.ask_again();
        let burst = tokio::time::timeout(Duration::from_millis(30), s.recv()).await;
        assert!(
            burst.is_err(),
            "the refresh is written and not answered yet"
        );
        assert!(s.burst.is_some());
        let began = Instant::now();
        let to = if basis == Some(Basis::Lowering) {
            99
        } else {
            101
        };
        match basis {
            Some(basis) => s.set_step(&mut volume(to), basis).await.unwrap(),
            None => s.set(volume(to)).await.unwrap(),
        };
        took.push(began.elapsed());
        assert_eq!(volume_of(&fake, FunctionId::one(10)), Some(i64::from(to)));
    }
    assert!(took.iter().all(|time| *time == took[0]), "{took:?}");
}

/// A press goes from the last level reported by the time it is written, where that is below what it
/// was worked out from: as far as it was asked to go, never above the step handed over, and never
/// below the range. The message then holds the step written, and what the device echoes is it.
#[tokio::test(start_paused = true)]
async fn a_press_is_counted_from_a_lower_level_already_reported() {
    let id = FunctionId::one(10);
    let said = |raw: u8| Message::status(id, Value::U8(raw));
    let other = |raw: u8| Message::status(FunctionId::one(11), Value::U8(raw));
    for no_wait in [false, true] {
        for late in [false, true] {
            for (by, reports, written) in [
                (1, vec![said(10)], 11),
                (-1, vec![said(10)], 9),
                (5, vec![said(40), other(1), said(10)], 15),
                (-5, vec![said(10), said(12)], 7),
                (-5, vec![said(3)], 0),
                (-1, vec![said(0)], 0),
                (-5, vec![said(62)], 57),
                // Not lower, or lower and back: the step stands as it was worked out.
                (1, vec![], 64),
                (-1, vec![other(1)], 62),
                (1, vec![said(10), said(63)], 64),
                (1, vec![said(90)], 64),
                (-1, vec![said(90)], 62),
            ] {
                let case = format!("{by} after {reports:?}, no wait {no_wait}, late {late}");
                let (mut s, fake) = fake_session("gungnir2-v2").await;
                s.set(volume(63)).await.unwrap();
                if !late {
                    tokio::time::sleep(Duration::from_secs(1)).await;
                }
                let say = {
                    let (fake, reports) = (Arc::clone(&fake), reports.clone());
                    tokio::spawn(async move {
                        if late {
                            tokio::time::sleep(Duration::from_millis(5)).await;
                        }
                        let push = |m| fake.push(std::slice::from_ref(m));
                        reports.iter().for_each(push);
                    })
                };
                if !late {
                    say.await.unwrap();
                }
                let mut press = volume(u8::try_from(63 + by).unwrap());
                let basis = Basis::Press { from: 63, by };
                step(&mut s, &mut press, basis, no_wait).await.expect(&case);
                assert_eq!(press.value.as_i64(), Some(written), "{case}");
                assert_eq!(volume_of(&fake, id), Some(written), "{case}");
            }
        }
    }
}

/// The echo of a step this session wrote without waiting is no other hand, though it is below what a
/// later press was worked out from: `-`, `+`, `+` ends one step up. Another level reported meanwhile
/// is one, and so is that same step reported again once another was.
#[tokio::test(start_paused = true)]
async fn an_echo_of_an_earlier_step_does_not_count_a_press_again() {
    let id = FunctionId::one(10);
    for (turned, written) in [(None, 101), (Some(50), 51)] {
        let (mut s, fake) = fake_session("gungnir2-v2").await;
        s.set(volume(100)).await.unwrap();
        tokio::time::sleep(Duration::from_secs(1)).await;
        fake.answer_late(Duration::from_millis(30));
        let press = |from, by| Basis::Press { from, by };
        step(&mut s, &mut volume(99), press(100, -1), true)
            .await
            .unwrap();
        step(&mut s, &mut volume(100), press(99, 1), true)
            .await
            .unwrap();
        if let Some(turned) = turned {
            tokio::time::sleep(Duration::from_millis(200)).await;
            fake.push(&[Message::status(id, Value::U8(turned))]);
        }
        step(&mut s, &mut volume(101), press(100, 1), true)
            .await
            .unwrap();
        let read = s.state().current(id).and_then(|m| m.value.as_i64());
        assert_eq!(read, Some(i64::from(turned.unwrap_or(99))), "what it read");
        assert_eq!(volume_of(&fake, id), Some(written), "turned to {turned:?}");
    }

    let (mut s, fake) = fake_session("gungnir2-v2").await;
    s.set(volume(100)).await.unwrap();
    step(
        &mut s,
        &mut volume(99),
        Basis::Press { from: 100, by: -1 },
        true,
    )
    .await
    .unwrap();
    for raw in [40, 99] {
        fake.push(&[Message::status(id, Value::U8(raw))]);
    }
    let mut press = volume(111);
    let basis = Basis::Press { from: 110, by: 1 };
    step(&mut s, &mut press, basis, true).await.unwrap();
    assert_eq!(press.value.as_i64(), Some(100), "the knob went to 99");
}

/// A press of no steps, and a lowering to a level somebody chose, are not written over a lower level;
/// that lowering goes out over a higher one, though the device read lower in between.
#[tokio::test(start_paused = true)]
async fn a_lowering_is_not_written_over_a_lower_level() {
    let id = FunctionId::one(10);
    for no_wait in [false, true] {
        for (basis, reports, written) in [
            (Basis::Lowering, [40, 10], None),
            (Basis::Lowering, [10, 105], Some(100)),
            (Basis::Press { from: 100, by: 0 }, [40, 10], None),
            (Basis::Press { from: 100, by: 0 }, [10, 105], Some(100)),
        ] {
            let case = format!("{basis:?} after {reports:?}, no wait {no_wait}");
            let (mut s, fake) = fake_session("gungnir2-v2").await;
            s.set(volume(110)).await.unwrap();
            tokio::time::sleep(Duration::from_secs(1)).await;
            for raw in reports {
                let device = fake.device();
                device.lock().unwrap().set_raw(id, Value::U8(raw));
                fake.push(&[Message::status(id, Value::U8(raw))]);
            }
            let outcome = step(&mut s, &mut volume(100), basis, no_wait).await;
            let kept = matches!(outcome, Err(BleError::Overtaken));
            assert_eq!(kept, written.is_none(), "{case}: {outcome:?}");
            let last = i64::from(reports[1]);
            assert_eq!(
                volume_of(&fake, id),
                Some(written.unwrap_or(last)),
                "{case}"
            );
        }
    }
}

/// While a device that came back on has not said where its level stands, nothing worked out from the
/// level before is written without waiting: neither before the refresh for it goes out nor while its
/// answer is on its way. A press that waits for its echo waits for that answer too and goes from it,
/// but one that reads only as it goes out that the device is back on is not written. A level somebody
/// chose is turned away at once, to wait for the answer.
#[tokio::test(start_paused = true)]
async fn a_step_is_not_worked_out_from_a_level_before_the_device_came_back_on() {
    let (id, power) = (FunctionId::two(6, 1), FunctionId::one(10));
    let climb = Basis::Climb { from: 100 };
    let press = |by| Basis::Press { from: 100, by };
    for asked in [false, true] {
        for (basis, to, no_wait, after) in [
            (climb, 101, true, 40),
            (press(1), 101, true, 40),
            (press(-1), 99, true, 40),
            (press(1), 101, false, if asked { 41 } else { 40 }),
            (press(-1), 99, false, if asked { 39 } else { 40 }),
            (Basis::Lowering, 90, true, 40),
            (Basis::Lowering, 90, false, 40),
            (Basis::Asked, 90, true, 40),
            (Basis::Asked, 90, false, 40),
        ] {
            let case = format!("{basis:?}, no wait {no_wait}, refresh written {asked}");
            let (mut s, fake) = fake_session("freya2").await;
            s.set(Message::command(id, Value::U8(100))).await.unwrap();
            tokio::time::sleep(Duration::from_secs(1)).await;
            fake.device().lock().unwrap().set_raw(id, Value::U8(40));
            fake.answer_late(Duration::from_millis(100));
            let turned = |on| Message::status(power, Value::Bool(on));
            fake.push(&[turned(false), turned(true)]);
            if asked {
                read_for(&mut s, Duration::from_millis(50)).await;
                assert!(s.burst.is_some() && !s.refresh_due, "{case}");
            }
            let mut message = Message::command(id, Value::U8(to));
            let started = Instant::now();
            let outcome = step(&mut s, &mut message, basis, no_wait).await;
            match (basis, after) {
                (Basis::Climb { .. }, _) => {
                    assert!(matches!(outcome, Err(BleError::Overtaken)), "{case}");
                }
                (Basis::Lowering | Basis::Asked, _) => {
                    assert!(matches!(outcome, Err(BleError::Unheard)), "{case}");
                    assert_eq!(started.elapsed(), Duration::ZERO, "{case}");
                }
                (_, 40) => assert!(matches!(outcome, Err(BleError::Unread)), "{case}"),
                _ => outcome.expect(&case),
            }
            read_for(&mut s, Duration::from_secs(1)).await;
            assert_eq!(volume_of(&fake, id), Some(after), "{case}");

            // Once it has said so, a press goes from there.
            let from = after;
            let mut message = Message::command(id, Value::U8(u8::try_from(from + 1).unwrap()));
            let next = Basis::Press { from, by: 1 };
            step(&mut s, &mut message, next, true).await.expect(&case);
            assert_eq!(volume_of(&fake, id), Some(from + 1), "{case}");
        }
    }
}

/// A device that came back on may say where its level stands only after the refresh for that has
/// gone quiet or run past its bound. However late it says so, and whenever a step is asked for
/// before, none is written from the level before; a press refused asks for the level, and the next
/// one goes from it.
#[tokio::test(start_paused = true)]
async fn a_level_from_before_the_device_came_back_on_is_no_base_until_it_is_reported() {
    let (id, power) = (FunctionId::two(6, 1), FunctionId::one(10));
    let press = |by| Basis::Press { from: 100, by };
    let command = |raw: i64| Message::command(id, Value::U8(u8::try_from(raw).unwrap()));
    for late in [320, 600, 1500, 2500] {
        for before in [0, 10, 400, 2100] {
            for (basis, by) in [
                (press(1), 1),
                (press(-1), -1),
                (Basis::Climb { from: 100 }, 1),
            ] {
                for no_wait in [false, true] {
                    let case = format!("{basis:?} after {before} of {late} ms, no wait {no_wait}");
                    let (mut s, fake) = fake_session("freya2").await;
                    s.set(command(100)).await.unwrap();
                    tokio::time::sleep(Duration::from_secs(1)).await;
                    fake.device().lock().unwrap().set_raw(id, Value::U8(40));
                    fake.answer_late(Duration::from_millis(late));
                    let turned = |on| Message::status(power, Value::Bool(on));
                    fake.push(&[turned(false), turned(true)]);
                    read_for(&mut s, Duration::from_millis(before)).await;
                    let outcome = step(&mut s, &mut command(100 + by), basis, no_wait).await;
                    let ended = match (basis, &outcome) {
                        (Basis::Press { .. }, Ok(())) => 40 + by,
                        (Basis::Press { .. }, Err(BleError::Unread)) => 40,
                        (Basis::Climb { .. }, Err(BleError::Overtaken)) => 40,
                        _ => panic!("{case}: {outcome:?}"),
                    };
                    assert_eq!(volume_of(&fake, id), Some(ended), "{case}");
                    s.ask_again();
                    read_for(&mut s, Duration::from_secs(6)).await;
                    let next = Basis::Press { from: ended, by: 1 };
                    step(&mut s, &mut command(ended + 1), next, true)
                        .await
                        .expect(&case);
                    assert_eq!(volume_of(&fake, id), Some(ended + 1), "{case}");
                }
            }
        }
    }
}

/// While a device that came back on has not said where its level stands, a lowering of the level
/// before may be a rise: one that has waited for that long enough goes out at three quarters of the
/// volume at most. Once the device has said so, it goes out as asked.
#[tokio::test(start_paused = true)]
async fn a_lowering_that_has_waited_goes_no_higher_than_three_quarters() {
    let (id, power) = (FunctionId::two(6, 1), FunctionId::one(10));
    let command = |raw| Message::command(id, Value::U8(raw));
    for (no_wait, late, before) in [
        (true, 100, 0),
        (true, 100, 10),
        (true, 1500, 1000),
        (false, 1500, 0),
    ] {
        for (to, written) in [(114, 95), (96, 95), (95, 95), (60, 60)] {
            let case = format!("to {to} after {before} of {late} ms, no wait {no_wait}");
            let (mut s, fake) = fake_session("freya2").await;
            s.set(command(120)).await.unwrap();
            tokio::time::sleep(Duration::from_secs(1)).await;
            fake.device().lock().unwrap().set_raw(id, Value::U8(40));
            fake.answer_late(Duration::from_millis(late));
            let turned = |on| Message::status(power, Value::Bool(on));
            fake.push(&[turned(false), turned(true)]);
            read_for(&mut s, Duration::from_millis(before)).await;
            assert!(s.unheard(id), "{case}");
            let mut message = command(to);
            step(&mut s, &mut message, Basis::Waited, no_wait)
                .await
                .expect(&case);
            assert_eq!(volume_of(&fake, id), Some(written), "{case}");
            assert_eq!(message.value.as_i64(), Some(written), "{case}");

            read_for(&mut s, Duration::from_secs(3)).await;
            assert!(!s.unheard(id), "{case}");
            for basis in [Basis::Lowering, Basis::Asked, Basis::Waited] {
                s.set(command(120)).await.unwrap();
                step(&mut s, &mut command(114), basis, no_wait)
                    .await
                    .expect(&case);
                assert_eq!(volume_of(&fake, id), Some(114), "{case}, then {basis:?}");
            }
        }
    }
}

/// A press worked out on top of steps on their way goes from a lower level reported after them, not
/// with those steps on top: the knob turned to 40 after two presses from 60 leaves a third one step
/// from 40, whether or not whoever asked had heard of the knob. With no knob turned each of them
/// counts, their echoes in or not.
#[tokio::test(start_paused = true)]
async fn a_press_on_top_of_others_goes_from_a_knob_turned_down_after_them() {
    let id = FunctionId::one(10);
    let command = |raw: i64| volume(u8::try_from(raw).unwrap());
    for by in [1, 10, -1, -10] {
        for turned in [None, Some(40), Some(7)] {
            for (echo, heard) in [(5, true), (5, false), (30, false)] {
                let case = format!("by {by}, knob {turned:?}, echo {echo} ms, heard {heard}");
                let (mut s, fake) = fake_session("gungnir2-v2").await;
                s.set(volume(60)).await.unwrap();
                tokio::time::sleep(Duration::from_secs(1)).await;
                fake.answer_late(Duration::from_millis(echo));
                for n in [1, 2] {
                    let from = (60 + (n - 1) * by).min(60);
                    let basis = Basis::Press { from, by };
                    step(&mut s, &mut command(60 + n * by), basis, true)
                        .await
                        .unwrap();
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
                if let Some(raw) = turned {
                    let device = fake.device();
                    device.lock().unwrap().set_raw(id, Value::U8(raw));
                    fake.push(&[Message::status(id, Value::U8(raw))]);
                    tokio::time::sleep(Duration::from_millis(echo)).await;
                }
                let sent = 60 + 2 * by;
                let from = match (turned, heard) {
                    (Some(raw), true) => sent.min(i64::from(raw)),
                    _ => sent.min(60),
                };
                let mut third = command(60 + 3 * by);
                step(&mut s, &mut third, Basis::Press { from, by }, true)
                    .await
                    .unwrap();
                let ended = turned.map_or(60 + 3 * by, |raw| (i64::from(raw) + by).max(0));
                assert_eq!(volume_of(&fake, id), Some(ended), "{case}");
            }
        }
    }
}

/// A press down that names the step it goes to, asked by someone who saw the level higher, lands on
/// that step while the level is where it was worked out from: the distance asked for is not taken
/// off a second time. Below that level it goes its distance from what is reported.
#[tokio::test(start_paused = true)]
async fn a_press_down_from_a_level_seen_earlier_is_not_counted_twice() {
    let id = FunctionId::one(10);
    for (level, from, by, asked, landed) in [
        (49, 49, -2, 48, 48),
        (40, 40, -83, 20, 20),
        (30, 49, -2, 48, 28),
    ] {
        for no_wait in [false, true] {
            let (mut s, fake) = fake_session("gungnir2-v2").await;
            s.set(volume(level)).await.unwrap();
            tokio::time::sleep(Duration::from_secs(1)).await;
            let basis = Basis::Press { from, by };
            step(&mut s, &mut volume(asked), basis, no_wait)
                .await
                .unwrap();
            assert_eq!(volume_of(&fake, id), Some(landed), "{level} {asked}");
        }
    }
}

/// A lowering, and a press of no steps, that find the level lower already are written as that level
/// while a louder step is on its way: that one lands first. A step on its way that is no louder
/// than what was asked, sent once the lower level was read, is left alone, and so is one that has
/// landed.
#[tokio::test(start_paused = true)]
async fn a_lowering_takes_back_a_louder_step_on_its_way() {
    let id = FunctionId::one(10);
    let touch = Basis::Press { from: 63, by: 0 };
    let low = Basis::Lowering;
    for no_wait in [false, true] {
        for (start, on_way, read_first, basis, to, ended) in [
            // The step goes out, then the knob is turned to 10.
            (63, 95, false, touch, 63, 10),
            (63, 62, false, touch, 63, 10),
            (110, 120, false, low, 100, 10),
            (110, 80, false, low, 100, 10),
            // The knob is turned to 10, then the step goes out.
            (63, 95, true, touch, 63, 10),
            (63, 11, true, touch, 63, 11),
            (110, 120, true, low, 100, 10),
        ] {
            let case = format!("{on_way} from {start}, read first {read_first}, no wait {no_wait}");
            let (mut s, fake) = fake_session("gungnir2-v2").await;
            s.set(volume(start)).await.unwrap();
            tokio::time::sleep(Duration::from_secs(1)).await;
            fake.land_late(Duration::from_millis(60));
            let turn = || {
                let device = fake.device();
                device.lock().unwrap().set_raw(id, Value::U8(10));
                fake.push(&[Message::status(id, Value::U8(10))]);
            };
            if read_first {
                turn();
                read_for(&mut s, Duration::from_millis(5)).await;
            }
            s.set_no_wait(volume(on_way)).await.unwrap();
            if !read_first {
                turn();
            }
            let outcome = step(&mut s, &mut volume(to), basis, no_wait).await;
            assert_eq!(
                matches!(outcome, Err(BleError::Overtaken)),
                ended == 11,
                "{case}: {outcome:?}"
            );
            read_for(&mut s, Duration::from_secs(1)).await;
            assert_eq!(volume_of(&fake, id), Some(ended), "{case}");
        }
        // A lower step sent behind the louder one takes it back already.
        let (mut s, fake) = fake_session("gungnir2-v2").await;
        s.set(volume(63)).await.unwrap();
        tokio::time::sleep(Duration::from_secs(1)).await;
        fake.land_late(Duration::from_millis(60));
        for raw in [95, 8] {
            s.set_no_wait(volume(raw)).await.unwrap();
        }
        fake.push(&[Message::status(id, Value::U8(10))]);
        let outcome = step(&mut s, &mut volume(63), touch, no_wait).await;
        assert!(matches!(outcome, Err(BleError::Overtaken)), "{outcome:?}");
        read_for(&mut s, Duration::from_secs(1)).await;
        assert_eq!(volume_of(&fake, id), Some(8), "no wait {no_wait}");
        for wait in [true, false] {
            // Landed and read back, then the knob; or lost with its link.
            let (mut s, fake) = fake_session("gungnir2-v2").await;
            s.set(volume(63)).await.unwrap();
            tokio::time::sleep(Duration::from_secs(1)).await;
            fake.land_late(Duration::from_millis(20));
            s.set_no_wait(volume(95)).await.unwrap();
            if wait {
                read_for(&mut s, Duration::from_millis(50)).await;
            } else {
                fake.sever();
                read_for(&mut s, Duration::from_millis(50)).await;
                s.connect().await.unwrap();
            }
            fake.push(&[Message::status(id, Value::U8(10))]);
            let outcome = step(&mut s, &mut volume(63), touch, no_wait).await;
            assert!(matches!(outcome, Err(BleError::Overtaken)), "{outcome:?}");
        }
    }
}

/// A refusal of the code that arrives as a step waits for the write spacing ends it: nothing goes
/// out that the device would not do, and nobody waits for its answer.
#[tokio::test(start_paused = true)]
async fn a_step_is_not_written_once_the_code_was_refused() {
    let refusal = Message::status(PASSPHRASE_REJECTED, Value::Data(vec![]));
    for no_wait in [false, true] {
        for basis in [
            Basis::Press { from: 63, by: 1 },
            Basis::Climb { from: 63 },
            Basis::Lowering,
        ] {
            let (mut s, fake) = fake_session("gungnir2-v2").await;
            s.set(volume(63)).await.unwrap();
            fake.push(std::slice::from_ref(&refusal));
            let began = Instant::now();
            let outcome = step(&mut s, &mut volume(62), basis, no_wait).await;
            assert!(
                matches!(outcome, Err(BleError::PassphraseRejected)),
                "{basis:?}, no wait {no_wait}: {outcome:?}"
            );
            assert!(began.elapsed() < Duration::from_millis(100));
            assert_eq!(volume_of(&fake, FunctionId::one(10)), Some(63));
        }
    }
}
