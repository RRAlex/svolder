// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What the session does not know: a walk another session began, or one it has lost sight of, a hand
//! whose report is still in the air, and a device slower and deafer than its profile says.

use super::*;

/// A Kara and the way to it.
#[derive(Debug, Clone)]
pub(super) struct Far {
    /// The times its steps take, in turn.
    pub(super) steps: Vec<u64>,
    /// How long after a report, a hand's too, it hears nothing.
    pub(super) deaf: u64,
    /// How long a write takes to it and its report back.
    pub(super) trip: u64,
}

impl Far {
    pub(super) fn trip(trip: u64) -> Self {
        Self {
            steps: vec![300],
            deaf: 200,
            trip,
        }
    }

    /// The device at `raw`, with nobody on the link.
    pub(super) fn at(&self, raw: u8) -> Arc<FakeTransport> {
        let registry = Registry::builtin().unwrap();
        let profile = registry.get("kara").unwrap();
        let unit = "0102030405060708".parse().unwrap();
        let mut device = FakeDevice::from_profile(profile, unit, 3, code())
            .walk_unevenly(self.steps.iter().copied().map(ms).collect())
            .deaf(ms(self.deaf))
            .deaf_after_hands(true)
            .quiet_same(true);
        device.set_raw(VOLUME, Value::U8(raw));
        let transport = Arc::new(FakeTransport::from_device(device, unit));
        transport.answer_late(ms(self.trip - self.trip / 2));
        transport.land_late(ms(self.trip / 2));
        transport.turn_late(true);
        transport
    }
}

pub(super) fn code() -> Passphrase {
    Passphrase::from_text("1234").unwrap()
}

/// A session that comes to the device now, and has read it.
pub(super) async fn join(transport: &Arc<FakeTransport>) -> Session {
    let registry = Registry::builtin().unwrap();
    let mut session = Session::new(
        Arc::clone(transport) as Arc<dyn Transport>,
        transport.advertisement(),
        registry.get("kara").unwrap().clone(),
        code(),
    );
    session.connect().await.unwrap();
    while session.state().current(VOLUME).is_none() {
        listen(&mut session, 5).await;
    }
    session
}

/// A session that has listened to a device that stands.
pub(super) async fn settled(transport: &Arc<FakeTransport>) -> Session {
    let mut session = join(transport).await;
    listen(&mut session, 3000).await;
    session
}

/// What the session last read.
pub(super) fn reads(session: &Session) -> i64 {
    let reading = session.state().current(VOLUME).unwrap();
    reading.value.as_i64().unwrap()
}

/// Listen until the level reads `raw`.
async fn listen_to(session: &mut Session, raw: i64) {
    for _ in 0..20_000 {
        if reads(session) == raw {
            return;
        }
        listen(session, 5).await;
    }
    panic!("{raw} was never read");
}

/// Listen for `long` ms: the highest level the device was at.
pub(super) async fn loudest(session: &mut Session, transport: &FakeTransport, long: u64) -> i64 {
    let mut loudest = level(transport);
    for _ in 0..long / 10 {
        listen(session, 10).await;
        loudest = loudest.max(level(transport));
    }
    loudest
}

/// The trips that are tried, there and back.
pub(super) const TRIPS: [u64; 6] = [0, 40, 90, 140, 180, 200];

/// How a front end asks for the level `to` where the volume reads `from`.
fn bases(from: i64, to: i64) -> Vec<Option<Basis>> {
    let step = match to > from {
        true => Basis::Climb { from },
        false => Basis::Lowering,
    };
    vec![None, Some(Basis::Asked), Some(step)]
}

async fn ask(session: &mut Session, to: i64, basis: Option<Basis>) {
    let mut message = volume(u8::try_from(to).unwrap());
    match basis {
        Some(basis) => session.set_step_no_wait(&mut message, basis).await,
        None => session.set_no_wait(message).await,
    }
    .unwrap();
}

/// A level asked for in a walk that this session knows nothing of, on a link that has just come up, is
/// where the volume ends, above what it reads or below, whichever way the walk goes.
#[tokio::test(start_paused = true)]
async fn a_level_asked_for_in_an_unknown_walk_is_where_the_volume_ends() {
    for trip in TRIPS {
        for (first, on) in [
            ((10, 80), [1, 3, 8, -3, 0]),
            ((90, 60), [-8, -15, -28, -40, 0]),
        ] {
            for by in on {
                for (nth, at) in (0..600).step_by(50).enumerate() {
                    let transport = Far::trip(trip).at(first.0);
                    let mut one = settled(&transport).await;
                    one.set_no_wait(volume(first.1)).await.unwrap();
                    listen(&mut one, 3000).await;
                    let mut session = join(&transport).await;
                    listen(&mut session, at).await;
                    let from = reads(&session);
                    let to = from + by;
                    let bases = bases(from, to);
                    let basis = bases[nth % bases.len()];
                    let case = format!("{trip} ms, {first:?}, {to} at {from}, {at} ms, {basis:?}");
                    ask(&mut session, to, basis).await;
                    let most = level(&transport).max(to) + 4;
                    let loudest = loudest(&mut session, &transport, 30_000).await;
                    assert!(loudest <= most, "{case}: {loudest}");
                    // A walk that goes down past what was asked for ends no louder: it is left alone.
                    let end = level(&transport);
                    assert!(
                        end == to || (end < to && end == i64::from(first.1)),
                        "{case}: {end}"
                    );
                }
            }
        }
    }
}

/// Two commands one after the other, each with a link of its own: the second is where the volume ends,
/// or says that it is not confirmed.
#[tokio::test(start_paused = true)]
async fn a_command_of_its_own_stays_until_its_level_is_taken() {
    for trip in TRIPS {
        for (first, second) in [
            ((30, 80), 50),
            ((30, 80), 35),
            ((80, 60), 40),
            ((80, 30), 60),
        ] {
            for at in (2500..3100).step_by(50) {
                let transport = Far::trip(trip).at(first.0);
                let mut one = join(&transport).await;
                let answer = one.set(volume(first.1)).await;
                assert!(answer.is_ok(), "{trip} ms, {first:?}: {answer:?}");
                one.close().await;
                tokio::time::sleep(ms(at)).await;
                let mut two = join(&transport).await;
                let answer = two.set(volume(second)).await;
                two.close().await;
                tokio::time::sleep(ms(30_000)).await;
                let end = level(&transport);
                let case = format!("{trip} ms, {first:?}, {second} after {at} ms");
                assert!(
                    end == i64::from(second) || answer.is_err(),
                    "{case}: {end}, told {answer:?}"
                );
                // What goes up is told so at the worst.
                assert!(end <= i64::from(second), "{case}: {end}, told {answer:?}");
            }
        }
    }
}

/// A command to a device that stands is answered within a second and written a few times at most. What
/// comes down so soon after a lowering that it may have been on its way already takes the looks that
/// tell: that is so on a link faster than radio's.
#[tokio::test(start_paused = true)]
async fn a_command_of_its_own_to_a_device_that_stands_is_soon_answered() {
    for trip in TRIPS {
        for to in [30, 49, 50, 51, 80] {
            let transport = Far::trip(trip).at(50);
            let mut session = join(&transport).await;
            let asked = Instant::now();
            let answer = session.set(volume(to)).await;
            let after = asked.elapsed();
            assert!(answer.is_ok(), "{trip} ms, {to}: {answer:?}");
            let near = to < 50 && trip < 75;
            let (within, most) = if near { (2500, 14) } else { (1000, 3) };
            assert!(after <= ms(within), "{trip} ms, {to}: {after:?}");
            let writes = written(&transport, VOLUME, asked);
            assert!(writes.len() <= most, "{trip} ms, {to}: {writes:?}");
            session.close().await;
            tokio::time::sleep(ms(12_000)).await;
            assert_eq!(level(&transport), i64::from(to), "{trip} ms");
        }
    }
}

/// A report that comes late, or a step that takes twice its time, does not make the session forget where
/// the volume goes: a level above what it reads is where it ends, and a press goes on from the end.
#[tokio::test(start_paused = true)]
async fn a_late_report_does_not_hide_a_walk() {
    let slow = |step, trip| Far {
        steps: vec![step],
        ..Far::trip(trip)
    };
    let uneven = |trip| Far {
        steps: vec![300, 600, 200, 450, 550, 250],
        ..Far::trip(trip)
    };
    let mut fars = vec![slow(600, 120), slow(600, 180), slow(550, 160)];
    fars.extend(TRIPS.map(uneven));
    fars.extend(TRIPS.map(Far::trip));
    for far in fars {
        for later in [0, 300, 450] {
            for at in (0..600).step_by(75) {
                let case = format!("{far:?}, {later} ms later, at {at}");
                let transport = far.at(30);
                let mut session = settled(&transport).await;
                session.set_no_wait(volume(80)).await.unwrap();
                listen_to(&mut session, 40).await;
                transport.answer_later_once(ms(later));
                listen(&mut session, at + later).await;
                let to = reads(&session) + 8;
                session.set_no_wait(volume(to as u8)).await.unwrap();
                listen(&mut session, 40_000).await;
                assert_eq!(level(&transport), to, "{case}");
            }
        }
        let transport = far.at(64);
        let mut session = settled(&transport).await;
        session.set_no_wait(volume(44)).await.unwrap();
        listen_to(&mut session, 52).await;
        let from = session.heading(VOLUME).map(|on| on.to);
        assert_eq!(from, Some(44), "{far:?}");
        press(&mut session, 44, -1).await;
        listen(&mut session, 40_000).await;
        assert_eq!(level(&transport), 43, "{far:?}");
    }
}

/// A report from before a lowering, which comes after it, does not make the session forget that the
/// device may have taken it: a level asked for next that the device did not hear, a little above, is
/// gone back to.
#[tokio::test(start_paused = true)]
async fn a_late_report_does_not_hide_a_lowering() {
    for trip in TRIPS {
        for at in (0..300).step_by(20) {
            for then in (20..260).step_by(40) {
                let transport = Far::trip(trip).at(60);
                let mut session = settled(&transport).await;
                session.set_no_wait(volume(80)).await.unwrap();
                listen_to(&mut session, 65).await;
                transport.answer_later_once(ms(450));
                listen(&mut session, 250 + at).await;
                session.set_no_wait(volume(50)).await.unwrap();
                listen(&mut session, then).await;
                session.set_no_wait(volume(52)).await.unwrap();
                listen(&mut session, 40_000).await;
                let case = format!("{trip} ms, 50 at {at}, 52 {then} later");
                assert_eq!(level(&transport), 52, "{case}");
            }
        }
    }
}

/// A level below where an unknown walk down ends is where the volume ends, also where a raise went out
/// shortly before that the device did not hear.
#[tokio::test(start_paused = true)]
async fn a_lowering_after_a_raise_lands_in_an_unknown_walk_down() {
    for trip in TRIPS {
        for joined in [0, 150] {
            for at in (0..600).step_by(15) {
                let transport = Far::trip(trip).at(70);
                let mut one = settled(&transport).await;
                one.set_no_wait(volume(45)).await.unwrap();
                listen(&mut one, 1500).await;
                let mut session = join(&transport).await;
                listen(&mut session, joined).await;
                session.set_no_wait(volume(75)).await.unwrap();
                listen(&mut session, at).await;
                session.set_no_wait(volume(35)).await.unwrap();
                listen(&mut session, 40_000).await;
                let case = format!("{trip} ms, 75 at {joined}, 35 {at} later");
                assert_eq!(level(&transport), 35, "{case}");
            }
        }
    }
}

/// A level that is asked for twice in an unknown walk down is where the volume ends, though the walk
/// comes closer to it by itself.
#[tokio::test(start_paused = true)]
async fn a_lowering_asked_for_again_lands_in_an_unknown_walk_down() {
    for trip in TRIPS {
        for joined in [0, 150] {
            for at in (300..1500).step_by(35) {
                let transport = Far::trip(trip).at(70);
                let mut one = settled(&transport).await;
                one.set_no_wait(volume(63)).await.unwrap();
                listen(&mut one, 400).await;
                let mut session = join(&transport).await;
                listen(&mut session, joined).await;
                session.set_no_wait(volume(35)).await.unwrap();
                listen(&mut session, at).await;
                session.set_no_wait(volume(35)).await.unwrap();
                listen(&mut session, 40_000).await;
                let case = format!("{trip} ms, 35 at {joined} and {at} later");
                assert_eq!(level(&transport), 35, "{case}");
            }
        }
    }
}

/// Two levels asked for one after the other in an unknown walk down, the first of them a step on: the
/// last is where the volume ends, whichever of them the device heard.
#[tokio::test(start_paused = true)]
async fn the_last_of_two_lowerings_lands_in_an_unknown_walk_down() {
    for trip in TRIPS {
        for deaf in [200, 250] {
            for at in (0..300).step_by(20) {
                for then in [20, 80, 160] {
                    let far = Far {
                        deaf,
                        ..Far::trip(trip)
                    };
                    let transport = far.at(60);
                    let mut one = settled(&transport).await;
                    one.set_no_wait(volume(48)).await.unwrap();
                    listen(&mut one, 700).await;
                    let mut session = join(&transport).await;
                    listen(&mut session, 1200 + at).await;
                    let next = reads(&session) - 1;
                    session.set_no_wait(volume(next as u8)).await.unwrap();
                    listen(&mut session, then).await;
                    session.set_no_wait(volume(30)).await.unwrap();
                    listen(&mut session, 40_000).await;
                    let case = format!("{far:?}, {next} at {at}, 30 {then} later");
                    assert_eq!(level(&transport), 30, "{case}");
                }
            }
        }
    }
}

/// The same where the steps of that walk take longer than the profile says.
#[tokio::test(start_paused = true)]
async fn a_lowering_lands_in_an_unknown_walk_down_of_slow_steps() {
    for trip in TRIPS {
        for step in [400, 500, 600] {
            for joined in (0..600).step_by(60) {
                let far = Far {
                    steps: vec![step],
                    ..Far::trip(trip)
                };
                let transport = far.at(60);
                let mut one = settled(&transport).await;
                one.set_no_wait(volume(52)).await.unwrap();
                listen(&mut one, 1200 + joined).await;
                let mut session = join(&transport).await;
                session.set_no_wait(volume(35)).await.unwrap();
                listen(&mut session, 40_000).await;
                let case = format!("{trip} ms, steps of {step}, {joined}");
                assert_eq!(level(&transport), 35, "{case}");
            }
        }
    }
}

/// A command that asks for more than an unknown walk up goes to is done only where the volume ends
/// there, also where a slow step of that walk is reported after the command was written.
#[tokio::test(start_paused = true)]
async fn a_raise_that_crossed_a_slow_step_is_not_told_to_be_done() {
    for trip in TRIPS {
        for step in (300..=440).step_by(10) {
            for joined in [0, 90, 200, 310] {
                let far = Far {
                    steps: vec![step],
                    ..Far::trip(trip)
                };
                let transport = far.at(40);
                let mut one = settled(&transport).await;
                one.set_no_wait(volume(50)).await.unwrap();
                listen(&mut one, 900 + joined).await;
                let mut session = join(&transport).await;
                let answer = session.set(volume(70)).await;
                listen(&mut session, 40_000).await;
                let case = format!("{trip} ms, steps of {step}, {joined}: {answer:?}");
                assert!(answer.is_err() || level(&transport) == 70, "{case}");
                assert_eq!(level(&transport), 70, "{case}");
            }
        }
    }
}

/// A lowering that a hand on its way up goes on past is written until the device takes it, however fast
/// the hand's reports come, and so is a mute.
#[tokio::test(start_paused = true)]
async fn a_lowering_outlasts_a_hand_that_goes_up() {
    for trip in TRIPS {
        for every in [60, 120, 180, 240] {
            for at in (0..every).step_by(20) {
                let case = format!("{trip} ms, a report each {every} ms, asked at {at}");
                let transport = Far::trip(trip).at(50);
                let mut session = settled(&transport).await;
                for nth in 0..10 {
                    transport.turn(VOLUME, 51 + nth);
                    if nth == 4 {
                        listen(&mut session, at).await;
                        session.set_no_wait(volume(20)).await.unwrap();
                        session.set_no_wait(mute(true)).await.unwrap();
                        listen(&mut session, every - at).await;
                    } else {
                        listen(&mut session, every).await;
                    }
                }
                listen(&mut session, 2000).await;
                assert!(muted(&transport), "{case}");
                listen(&mut session, 14_000).await;
                assert_eq!(level(&transport), 20, "{case}");
            }
        }
    }
}

/// Two reports close to each other do not make the session forget a lowering between them.
#[tokio::test(start_paused = true)]
async fn a_lowering_between_two_close_reports_lands() {
    for trip in TRIPS {
        for steps in [
            vec![200, 600],
            vec![600, 200, 200],
            vec![250, 200, 550, 400],
        ] {
            for at in (0..600).step_by(30) {
                let far = Far {
                    steps: steps.clone(),
                    ..Far::trip(trip)
                };
                let transport = far.at(30);
                let mut one = settled(&transport).await;
                one.set_no_wait(volume(42)).await.unwrap();
                listen(&mut one, 700).await;
                let mut session = join(&transport).await;
                listen(&mut session, 500 + at).await;
                session.set_no_wait(volume(18)).await.unwrap();
                listen(&mut session, 20_000).await;
                assert_eq!(level(&transport), 18, "{far:?} at {at}");
            }
        }
    }
}

/// A value the session believes the device holds, while the report of another hand's is in the air, is
/// answered at once and written once more where that report says otherwise.
#[tokio::test(start_paused = true)]
async fn a_value_believed_held_is_looked_at_again() {
    for trip in TRIPS {
        for at in (0..=trip / 2).step_by(10) {
            let transport = Far::trip(trip).at(40);
            let mut session = settled(&transport).await;
            transport.turn(VOLUME, 60);
            listen(&mut session, at).await;
            if reads(&session) == 40 {
                session.set_no_wait(volume(40)).await.unwrap();
                listen(&mut session, 8000).await;
                assert_eq!(level(&transport), 40, "{trip} ms, at {at}");
            }

            let transport = Far::trip(trip).at(40);
            let mut session = settled(&transport).await;
            session.set_no_wait(mute(true)).await.unwrap();
            listen(&mut session, 3000).await;
            transport.turn(MUTE, 0);
            listen(&mut session, at).await;
            let holds = session.state().current(MUTE).unwrap().value == Value::Bool(true);
            if holds {
                let asked = Instant::now();
                assert!(session.set(mute(true)).await.is_ok());
                assert!(asked.elapsed() <= ms(300), "{trip} ms, at {at}");
                listen(&mut session, 2000).await;
                assert!(muted(&transport), "{trip} ms, at {at}");
            }
        }
    }
}

/// A mute lands in the middle of a long walk, however far away the device is, and at its end at the
/// latest on one that hears nothing before.
#[tokio::test(start_paused = true)]
async fn a_mute_lands_in_the_longest_walk() {
    for (deaf, within) in [(200, 2500), (250, 4000), (300, 17_000)] {
        for trip in (0..300).step_by(20) {
            for at in (0..300).step_by(60) {
                let far = Far {
                    deaf,
                    ..Far::trip(trip)
                };
                let transport = far.at(30);
                let mut session = settled(&transport).await;
                session.set_no_wait(volume(80)).await.unwrap();
                listen(&mut session, 1000 + at).await;
                session.set_no_wait(mute(true)).await.unwrap();
                let asked = Instant::now();
                while !muted(&transport) {
                    let after = asked.elapsed();
                    assert!(after < ms(within), "{far:?} at {at}: {after:?}");
                    listen(&mut session, 10).await;
                }
                listen(&mut session, 20_000).await;
                assert!(muted(&transport), "{far:?} at {at}");
            }
        }
    }
}

/// Another hand stops a way up one step on, which reads like a step of it. The device is asked where it
/// stands, so a level asked for after that is not taken for one from before.
#[tokio::test(start_paused = true)]
async fn a_level_asked_for_after_a_walk_was_stopped_is_written() {
    for trip in TRIPS {
        for later in (1300..3000).step_by(100) {
            let transport = Far::trip(trip).at(40);
            let mut session = settled(&transport).await;
            session.set_no_wait(volume(66)).await.unwrap();
            listen_to(&mut session, 43).await;
            transport.turn(VOLUME, 44);
            listen(&mut session, later).await;
            assert_eq!(level(&transport), 44);
            session.set_no_wait(volume(68)).await.unwrap();
            listen(&mut session, 20_000).await;
            assert_eq!(level(&transport), 68, "{trip} ms, {later} ms later");
        }
    }
}

/// A reloaded profile that changes the times leaves what is still to be written again alone.
#[tokio::test(start_paused = true)]
async fn a_reload_keeps_what_is_to_be_written_again() {
    let transport = Far::trip(40).at(50);
    let mut session = settled(&transport).await;
    transport.turn(VOLUME, 55);
    listen(&mut session, 40).await;
    session.set_no_wait(volume(20)).await.unwrap();
    session.set_no_wait(mute(true)).await.unwrap();
    let mut profile = session.profile().clone();
    profile.pace.write_settle_ms = 260;
    session.set_profile(profile);
    listen(&mut session, 12_000).await;
    assert_eq!(level(&transport), 20);
    assert!(muted(&transport));
}

/// What was asked for in a story.
struct Asked {
    at: Instant,
    to: i64,
    /// Whether that is done, for all that was told.
    done: bool,
    /// Whether a command of its own asked for it, which says what came of it.
    command: bool,
}

/// A story of commands, each with a link of its own, and of sessions that stay.
struct Tale {
    transport: Arc<FakeTransport>,
    stays: Option<Session>,
    asked: Vec<Asked>,
    /// How long it may take until the device has heard a write in the middle of a walk.
    heard: Duration,
    stood: i64,
    /// Since when.
    since: Instant,
    story: Vec<String>,
}

impl Tale {
    fn of(seed: u64, far: &Far, raw: u8) -> Self {
        let longest = far.steps.iter().max().unwrap();
        Self {
            transport: far.at(raw),
            stays: None,
            asked: vec![Asked {
                at: Instant::now(),
                to: i64::from(raw),
                done: true,
                command: false,
            }],
            // The looks at six steps, and the first one that tells of the walk.
            heard: ms(7 * longest + far.trip + 700),
            stood: i64::from(raw),
            since: Instant::now(),
            story: vec![format!("{seed}: {far:?}, at {raw}")],
        }
    }

    async fn command(&mut self, to: i64) {
        let now = Instant::now();
        if self.stays.take().is_some() {
            // What it still had to say goes with its link.
            let from = now - self.heard;
            let lost = self.asked.iter_mut().skip(1).filter(|on| on.at >= from);
            lost.for_each(|on| on.done = false);
        }
        let mut command = join(&self.transport).await;
        let answer = command.set(volume(to as u8)).await;
        self.story.push(format!("command {to}: {answer:?}"));
        self.asked.push(Asked {
            at: now,
            to,
            done: answer.is_ok(),
            command: true,
        });
        command.close().await;
    }

    /// Nothing tells whether a raise is done here that goes out in the middle of a walk: it is written
    /// once.
    async fn session(&mut self, to: i64) {
        let rests = self.since.elapsed() > ms(1000);
        self.asked.push(Asked {
            at: Instant::now(),
            to,
            done: to <= self.stood || rests,
            command: false,
        });
        self.story.push(format!("session {to}"));
        let mut session = match self.stays.take() {
            Some(session) => session,
            None => join(&self.transport).await,
        };
        session.set_no_wait(volume(to as u8)).await.unwrap();
        self.stays = Some(session);
    }

    /// Watch the device for `long` ms: it rises to nothing but what was asked for, last or so shortly
    /// before that it may not have heard the last yet.
    async fn watch(&mut self, long: u64) {
        let end = Instant::now() + ms(long);
        while Instant::now() < end {
            match &mut self.stays {
                Some(session) => listen(session, 10).await,
                None => tokio::time::sleep(ms(10)).await,
            }
            // A session tells which level it has not written, since another hand has the volume.
            for kept in self.stays.iter_mut().flat_map(Session::kept) {
                let mut asked = self.asked.iter_mut().rev();
                let asked = asked.find(|on| on.to == kept.handed && kept.written.is_none());
                asked.into_iter().for_each(|on| on.done = false);
            }
            let (level, now) = (level(&self.transport), Instant::now());
            let over = |on: &Asked| on.done && on.at + self.heard < now;
            let last = self.asked.iter().rposition(over).unwrap_or(0);
            let most = self.asked[last..].iter().map(|on| on.to).max();
            let fine = level <= self.stood || Some(level) <= most;
            assert!(fine, "it rises to {level}: {:#?}", self.story);
            if level != self.stood {
                (self.stood, self.since) = (level, now);
            }
        }
        self.story.push(format!("{long} ms, at {}", self.stood));
    }
}

/// Commands and sessions at any moment, on a device nobody knows the times of: the last level that was
/// told to be done is where the volume ends, and it rises to none that a later one has long taken the
/// place of.
#[tokio::test(start_paused = true)]
async fn what_a_command_says_is_done_is_done() {
    for seed in 1..=RUNS / 4 {
        let mut dice = Dice(seed);
        let deaf = [0, 200, 200, 250][dice.below(4) as usize];
        let least = deaf.max(200);
        let uneven = (0..8).map(|_| least + dice.below(601 - least)).collect();
        let far = Far {
            steps: if dice.below(3) == 0 {
                uneven
            } else {
                vec![300]
            },
            deaf,
            trip: dice.below(200),
        };
        let mut tale = Tale::of(seed, &far, dice.below(90) as u8);
        for _ in 0..3 + dice.below(6) {
            let to = (tale.stood + dice.below(60) as i64 - 30).clamp(0, 95);
            match dice.below(2) {
                0 => tale.command(to).await,
                _ => tale.session(to).await,
            }
            let long = [0, 100, 300, 1000, 3000][dice.below(5) as usize];
            tale.watch(long + dice.below(100)).await;
        }
        tale.watch(60_000).await;
        let nth = tale.asked.iter().rposition(|on| on.done).unwrap();
        let (last, end) = (&tale.asked[nth], tale.stood);
        let since = tale.asked[nth + 1..].iter().map(|on| on.to);
        let before = tale.asked[..nth].iter().any(|on| on.to == end);
        // A walk down that a session knows nothing of goes on past what it asks for.
        let below = !last.command && before && end < last.to;
        // Where the steps are uneven, a device may hear none of the looks of a command, which has gone
        // by the time the volume stands.
        let missed = last.command && before && end > last.to && far.steps.len() > 1;
        let fine = end == last.to || since.max().is_some_and(|most| end <= most) || below || missed;
        let last = last.to;
        assert!(fine, "{end}, not {last}: {:#?}", tale.story);
    }
}
