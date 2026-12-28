// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Reports lost in a row, and a link that is released right after a write: what was asked for last is
//! where the device ends all the same.

use super::strays::{Far, TRIPS, join, loudest, reads, settled};
use super::*;

/// How long reports are lost, in ms.
const LOST: [u64; 6] = [600, 1200, 1800, 2400, 4000, 7000];

/// A lower level that is asked for while reports of a way up are lost, or just after, is where the volume
/// ends, however many of them were, and it goes on by no more than the steps it takes to be heard.
#[tokio::test(start_paused = true)]
async fn a_lowering_lands_after_a_run_of_lost_reports() {
    let mut wrong = Vec::new();
    for (trip, to) in TRIPS
        .into_iter()
        .flat_map(|trip| [53, 54, 75, 84].map(|to| (trip, to)))
    {
        for lost in LOST {
            for before in [-100, 20, 150, 400, 800] {
                let asked = lost as i64 - before;
                if asked < 0 {
                    continue;
                }
                let transport = Far::trip(trip).at(51);
                let mut session = settled(&transport).await;
                session.set_no_wait(volume(88)).await.unwrap();
                listen(&mut session, 1100).await;
                transport.lose_answers(true);
                listen(&mut session, (asked as u64).min(lost)).await;
                if before < 0 {
                    transport.lose_answers(false);
                    listen(&mut session, 100).await;
                }
                session.set_no_wait(volume(to)).await.unwrap();
                listen(&mut session, before.max(0) as u64).await;
                transport.lose_answers(false);
                let from = level(&transport).max(i64::from(to));
                let most = loudest(&mut session, &transport, 6000).await;
                listen(&mut session, 30_000).await;
                let ends = level(&transport);
                if ends != i64::from(to) || most > from + 5 {
                    let case = format!("{to}, {trip} ms, lost for {lost}, asked at {asked}");
                    wrong.push(format!("{case}: at {ends}, from {from} up to {most}"));
                }
            }
        }
    }
    assert!(
        wrong.is_empty(),
        "{} wrong: {:#?}",
        wrong.len(),
        &wrong[..wrong.len().min(12)]
    );
}

/// Where every report of a way down was lost, and the volume has long stood at its end, a lower level
/// asked for then lands as well: the first report that comes closer to it is one of the way before.
#[tokio::test(start_paused = true)]
async fn a_lowering_lands_after_a_walk_that_nobody_heard() {
    let mut wrong = Vec::new();
    for trip in TRIPS {
        for lost in [6000, 10_000] {
            for (first, to) in [(47, 14), (47, 40), (60, 30), (40, 38)] {
                for again in [0, 150, 700, 1500, 3000] {
                    let transport = Far::trip(trip).at(66);
                    let mut session = settled(&transport).await;
                    session.set_no_wait(volume(first)).await.unwrap();
                    transport.lose_answers(true);
                    listen(&mut session, lost).await;
                    session.set_no_wait(volume(to)).await.unwrap();
                    listen(&mut session, again).await;
                    transport.lose_answers(false);
                    listen(&mut session, 40_000).await;
                    let ends = level(&transport);
                    if ends != i64::from(to) {
                        let reads = reads(&session);
                        wrong.push(format!(
                            "{trip} ms, {first} lost for {lost}, {to}, heard {again} ms later: at {ends}, reads {reads}"
                        ));
                    }
                }
            }
        }
    }
    assert!(
        wrong.is_empty(),
        "{} wrong: {:#?}",
        wrong.len(),
        &wrong[..wrong.len().min(12)]
    );
}

/// A mute that the device was deaf to each time it was written, while no report of a walk came, is
/// written again once they come: a mute asked for last is where it ends.
#[tokio::test(start_paused = true)]
async fn a_mute_lands_after_a_run_of_lost_reports() {
    let mut wrong = Vec::new();
    for (trip, deaf) in TRIPS
        .into_iter()
        .flat_map(|trip| [(trip, 200), (trip, 250)])
    {
        for lost in [1200, 2400, 4000, 7000] {
            for at in (0..300).step_by(50) {
                let far = Far {
                    deaf,
                    ..Far::trip(trip)
                };
                let transport = far.at(20);
                let mut session = settled(&transport).await;
                session.set_no_wait(volume(80)).await.unwrap();
                listen(&mut session, 1000 + at).await;
                transport.lose_answers(true);
                listen(&mut session, 300).await;
                session.set_no_wait(mute(true)).await.unwrap();
                listen(&mut session, lost).await;
                transport.lose_answers(false);
                // Where it is deaf for longer, it hears one look of the six.
                listen(&mut session, if deaf > 200 { 3600 } else { 1300 }).await;
                if !muted(&transport) {
                    wrong.push(format!("{far:?}, lost for {lost}, asked at {at}"));
                }
            }
        }
    }
    assert!(
        wrong.is_empty(),
        "{} wrong: {:#?}",
        wrong.len(),
        &wrong[..wrong.len().min(12)]
    );
}

/// A link that is released right after a write, as by a command that waits for no answer, stays up until
/// the write is there: that it was written is all that anybody is told. A raise on somebody else's way up
/// first has the volume stopped, and may end there.
#[tokio::test(start_paused = true)]
async fn a_write_is_not_cut_off_by_the_end_of_its_link() {
    let mut wrong = Vec::new();
    for trip in TRIPS {
        for (first, to) in [(35, 16), (35, 30), (10, 40), (10, 5)] {
            for at in (0..600).step_by(40) {
                let transport = Far::trip(trip).at(10);
                let mut other = settled(&transport).await;
                other.set_no_wait(volume(first)).await.unwrap();
                listen(&mut other, 1500 + at).await;
                let mut session = join(&transport).await;
                session.set_no_wait(volume(to)).await.unwrap();
                let asked = Instant::now();
                session.close().await;
                assert!(
                    asked.elapsed() <= FAREWELL + ms(300),
                    "{:?}",
                    asked.elapsed()
                );
                tokio::time::sleep(ms(40_000)).await;
                let ends = level(&transport);
                let stopped = first > to && to > 20 && ends < i64::from(to);
                if ends != i64::from(to) && !stopped {
                    wrong.push(format!(
                        "{trip} ms, {to} at {at} of a way to {first}: at {ends}"
                    ));
                }
            }
        }
    }
    assert!(
        wrong.is_empty(),
        "{} wrong: {:#?}",
        wrong.len(),
        &wrong[..wrong.len().min(12)]
    );
}

/// Where the volume goes one way as reports are lost and another as they come again, the level asked for
/// last is where it ends: the first report may be of any of those ways.
#[tokio::test(start_paused = true)]
async fn the_last_of_the_levels_asked_for_unheard_lands() {
    let mut wrong = Vec::new();
    for trip in TRIPS {
        for (first, levels) in [
            ([56, 56], [92, 90]),
            ([60, 50], [58, 45]),
            ([90, 80], [95, 85]),
            ([30, 69], [66, 40]),
        ] {
            for apart in [300, 2000, 2600] {
                for again in [20, 280, 2500] {
                    let transport = Far::trip(trip).at(75);
                    let mut session = settled(&transport).await;
                    for to in first {
                        session.set_no_wait(volume(to)).await.unwrap();
                        listen(&mut session, 1000).await;
                    }
                    transport.lose_answers(true);
                    for to in levels {
                        listen(&mut session, apart).await;
                        session.set_no_wait(volume(to)).await.unwrap();
                    }
                    listen(&mut session, again).await;
                    transport.lose_answers(false);
                    listen(&mut session, 40_000).await;
                    let ends = level(&transport);
                    if ends > i64::from(levels[1]) {
                        wrong.push(format!(
                            "{trip} ms, {first:?}, {levels:?} every {apart}, heard after {again}: at {ends}"
                        ));
                    }
                }
            }
        }
    }
    assert!(
        wrong.is_empty(),
        "{} wrong: {:#?}",
        wrong.len(),
        &wrong[..wrong.len().min(12)]
    );
}

/// Where a hand turned the volume below the level asked for while no report came, the first report that
/// comes again raises nothing over the hand.
#[tokio::test(start_paused = true)]
async fn a_hand_nobody_heard_keeps_the_volume_down() {
    for trip in TRIPS {
        for apart in [300, 700, 1500, 2600] {
            for (hand, next) in [(58, 57), (58, 50), (40, 39), (70, 69)] {
                for again in [100, 900, 2500] {
                    let transport = Far::trip(trip).at(64);
                    let mut session = settled(&transport).await;
                    session.set_no_wait(volume(92)).await.unwrap();
                    listen(&mut session, 250).await;
                    transport.lose_answers(true);
                    listen(&mut session, apart).await;
                    session.set_no_wait(volume(90)).await.unwrap();
                    listen(&mut session, 500).await;
                    transport.turn(VOLUME, hand);
                    listen(&mut session, again).await;
                    transport.lose_answers(false);
                    transport.turn(VOLUME, next);
                    let most = loudest(&mut session, &transport, 20_000).await;
                    let case =
                        format!("{trip} ms, {hand} {again} ms before {next}, 90 after {apart}");
                    assert_eq!(most, next, "{case}");
                }
            }
        }
    }
}

/// A raise that crossed the first report after a run of lost ones is on its way all the same: a lower
/// level asked for next is where the volume ends.
#[tokio::test(start_paused = true)]
async fn a_lowering_lands_after_a_raise_that_crossed_a_report() {
    let mut wrong = Vec::new();
    for trip in TRIPS {
        for at in (0..400).step_by(20) {
            let transport = Far::trip(trip).at(64);
            let mut session = settled(&transport).await;
            session.set_no_wait(volume(61)).await.unwrap();
            listen(&mut session, 900).await;
            transport.lose_answers(true);
            session.set_no_wait(volume(59)).await.unwrap();
            // It stands at 59 by now, and is asked where it is after 2300 ms.
            listen(&mut session, 2200).await;
            transport.lose_answers(false);
            listen(&mut session, at).await;
            session.set_no_wait(volume(78)).await.unwrap();
            listen(&mut session, 250).await;
            transport.lose_answers(true);
            listen(&mut session, 900).await;
            session.set_no_wait(volume(69)).await.unwrap();
            listen(&mut session, 700).await;
            transport.lose_answers(false);
            listen(&mut session, 40_000).await;
            let ends = level(&transport);
            if ends > 69 {
                wrong.push(format!("{trip} ms, {at}: at {ends}"));
            }
        }
    }
    assert!(
        wrong.is_empty(),
        "{} wrong: {:#?}",
        wrong.len(),
        &wrong[..wrong.len().min(12)]
    );
}

/// Where the volume went down and up again unheard, the first report may read what the last one did: that
/// is no level it stands at.
#[tokio::test(start_paused = true)]
async fn a_level_passed_twice_is_not_where_it_stands() {
    let mut wrong = Vec::new();
    for trip in TRIPS {
        for at in (500..3500).step_by(100) {
            let transport = Far::trip(trip).at(16);
            let mut session = settled(&transport).await;
            transport.lose_answers(true);
            session.set_no_wait(volume(12)).await.unwrap();
            listen(&mut session, 700).await;
            session.set_no_wait(volume(32)).await.unwrap();
            listen(&mut session, at).await;
            session.set_no_wait(volume(23)).await.unwrap();
            listen(&mut session, 300).await;
            transport.lose_answers(false);
            listen(&mut session, 40_000).await;
            let ends = level(&transport);
            if ends > 23 {
                wrong.push(format!("{trip} ms, {at}: at {ends}"));
            }
        }
    }
    assert!(
        wrong.is_empty(),
        "{} wrong: {:#?}",
        wrong.len(),
        &wrong[..wrong.len().min(12)]
    );
}

/// A device whose answers take long is not asked for ever: two that say the same are where it stands.
#[tokio::test(start_paused = true)]
async fn two_late_answers_say_where_the_volume_stands() {
    for trip in [200, 400, 600, 900] {
        let transport = Far::trip(trip).at(64);
        let mut session = settled(&transport).await;
        session.set_no_wait(volume(92)).await.unwrap();
        listen(&mut session, 250).await;
        transport.lose_answers(true);
        session.set_no_wait(volume(90)).await.unwrap();
        listen(&mut session, 600).await;
        transport.turn(VOLUME, 58);
        listen(&mut session, 1000).await;
        transport.lose_answers(false);
        listen(&mut session, 8000).await;
        assert_eq!(level(&transport), 58, "{trip} ms");
        assert_eq!(session.heading(VOLUME), None, "{trip} ms");
    }
}

/// Once a hand has turned the volume and that is heard, the way that nobody heard the end of counts no
/// more: a raise waits for the quiet and is written once.
#[tokio::test(start_paused = true)]
async fn a_raise_waits_again_once_the_volume_is_heard() {
    let transport = Far::trip(40).at(51);
    let mut session = settled(&transport).await;
    session.set_no_wait(volume(88)).await.unwrap();
    listen(&mut session, 1100).await;
    transport.lose_answers(true);
    listen(&mut session, 3000).await;
    transport.lose_answers(false);
    transport.turn(VOLUME, 54);
    listen(&mut session, 100).await;
    let asked = Instant::now();
    session.set_no_wait(volume(60)).await.unwrap();
    listen(&mut session, 8000).await;
    let writes = written(&transport, VOLUME, asked);
    assert!(matches!(writes[..], [(150.., 60)]), "{writes:?}");
    assert_eq!(level(&transport), 60);
}

/// The answer to an ask may say that the device is muted, of the moment before an unmute got there: it is
/// no word on the mute that was written behind that one.
#[tokio::test(start_paused = true)]
async fn an_answer_from_before_an_unmute_does_not_answer_the_mute_after_it() {
    let mut wrong = Vec::new();
    for trip in TRIPS {
        for apart in (0..200).step_by(20) {
            for unmuted in [0, 20, 60, 120] {
                let transport = Far::trip(trip).at(40);
                let mut session = settled(&transport).await;
                session.set_no_wait(mute(true)).await.unwrap();
                listen(&mut session, 3000).await;
                session.ask_again();
                listen(&mut session, unmuted).await;
                session.set_no_wait(mute(false)).await.unwrap();
                listen(&mut session, apart).await;
                session.set_no_wait(mute(true)).await.unwrap();
                listen(&mut session, 4000).await;
                if !muted(&transport) {
                    wrong.push(format!("{trip} ms, {unmuted} and {apart} ms after it"));
                }
            }
        }
    }
    assert!(
        wrong.is_empty(),
        "{} wrong: {:#?}",
        wrong.len(),
        &wrong[..wrong.len().min(12)]
    );
}

/// A level that the volume passes on its way to a lower one is not where it stands, whether reports come
/// after that or not: that it was reached is said once it is where the volume ends.
#[tokio::test(start_paused = true)]
async fn a_level_on_the_way_past_it_is_not_said_to_hold() {
    let mut wrong = Vec::new();
    for (trip, lost) in TRIPS
        .into_iter()
        .flat_map(|trip| [(trip, false), (trip, true)])
    {
        for at in (0..600).step_by(20) {
            let transport = Far::trip(trip).at(82);
            let mut session = settled(&transport).await;
            session.set_no_wait(volume(67)).await.unwrap();
            listen(&mut session, 1100 + at).await;
            let to = reads(&session) - 1;
            let from = session.state().current(VOLUME).cloned();
            let asked = volume(u8::try_from(to).unwrap());
            session.set_no_wait(asked.clone()).await.unwrap();
            let end = Instant::now() + ms(2000);
            let mut said = None;
            while said.is_none() && Instant::now() < end {
                listen(&mut session, 5).await;
                transport.lose_answers(lost && reads(&session) <= to);
                said = session.landed(&asked, from.as_ref());
            }
            let said = said.or_else(|| session.not_landed(&asked, from.as_ref()).ok());
            listen(&mut session, 5000).await;
            transport.lose_answers(false);
            listen(&mut session, 20_000).await;
            let ends = level(&transport);
            let holds = said.is_some_and(|said| said.value.as_i64() == Some(to));
            if holds && ends != to {
                wrong.push(format!(
                    "{trip} ms, {at}, lost {lost}: {to} said, at {ends}"
                ));
            }
        }
    }
    assert!(
        wrong.is_empty(),
        "{} wrong: {:#?}",
        wrong.len(),
        &wrong[..wrong.len().min(12)]
    );
}

/// The first report that comes again from above what was asked for has it written within one quiet.
#[tokio::test(start_paused = true)]
async fn a_lowering_goes_out_again_with_the_first_report() {
    for trip in TRIPS {
        for at in (0..600).step_by(40) {
            let transport = Far::trip(trip).at(51);
            let mut session = settled(&transport).await;
            session.set_no_wait(volume(88)).await.unwrap();
            listen(&mut session, 1100).await;
            transport.lose_answers(true);
            listen(&mut session, 2500 + at).await;
            session.set_no_wait(volume(55)).await.unwrap();
            listen(&mut session, 1500).await;
            transport.lose_answers(false);
            let before = reads(&session);
            while reads(&session) == before {
                listen(&mut session, 5).await;
            }
            let heard = Instant::now() - ms(5);
            assert!(reads(&session) > 55, "{trip} ms, {at}");
            listen(&mut session, 250).await;
            let writes = written(&transport, VOLUME, heard);
            assert!(!writes.is_empty(), "{trip} ms, {at}");
        }
    }
}

/// A level asked for as the volume passes it, or just before or after, is confirmed: the device is asked
/// whether it stands there.
#[tokio::test(start_paused = true)]
async fn a_level_asked_for_as_it_is_passed_is_confirmed() {
    let mut wrong = Vec::new();
    for trip in TRIPS {
        for (first, by) in [(88, 0), (88, 1), (88, -1), (30, 0), (30, 1), (30, -1)] {
            for at in (0..600).step_by(40) {
                let transport = Far::trip(trip).at(60);
                let mut session = settled(&transport).await;
                session.set_no_wait(volume(first)).await.unwrap();
                listen(&mut session, 1100 + at).await;
                let to = reads(&session) + by;
                let message = volume(u8::try_from(to).unwrap());
                let from = session.state().current(VOLUME).cloned();
                let asked = Instant::now();
                session.set_no_wait(message.clone()).await.unwrap();
                let said = loop {
                    if let Some(said) = session.landed(&message, from.as_ref()) {
                        break Ok(said);
                    }
                    let due = session.answer_due(&message).unwrap_or(asked);
                    if Instant::now() >= due.max(asked + ms(2000)) {
                        break session.not_landed(&message, from.as_ref());
                    }
                    listen(&mut session, 5).await;
                };
                let took = asked.elapsed();
                listen(&mut session, 20_000).await;
                let ends = level(&transport);
                if said.is_err() || took > ms(3000) || ends != to {
                    let said = said.map(|said| said.value);
                    wrong.push(format!(
                        "{trip} ms, {by} at {at} of a way to {first}: {to}, {said:?} after {took:?}, at {ends}"
                    ));
                }
            }
        }
    }
    assert!(
        wrong.is_empty(),
        "{} wrong: {:#?}",
        wrong.len(),
        &wrong[..wrong.len().min(12)]
    );
}

/// A raise whose first steps nobody heard is on its way all the same: a lower level that is asked for
/// next is below its end, and is where the volume ends.
#[tokio::test(start_paused = true)]
async fn a_raise_is_known_after_its_first_reports_were_lost() {
    let mut wrong = Vec::new();
    for trip in TRIPS {
        for lost in [900, 1300, 1700, 2100] {
            for at in (0..600).step_by(60) {
                let transport = Far::trip(trip).at(64);
                let mut session = settled(&transport).await;
                session.set_no_wait(volume(87)).await.unwrap();
                transport.lose_answers(true);
                listen(&mut session, lost).await;
                transport.lose_answers(false);
                listen(&mut session, 700 + at).await;
                let way = session.heading(VOLUME).map(|way| way.to);
                transport.lose_answers(true);
                session.set_no_wait(volume(75)).await.unwrap();
                listen(&mut session, 2500).await;
                transport.lose_answers(false);
                listen(&mut session, 30_000).await;
                let ends = level(&transport);
                if ends > 75 || way != Some(87) {
                    wrong.push(format!("{trip} ms, {lost}, {at}: to {way:?}, at {ends}"));
                }
            }
        }
    }
    assert!(
        wrong.is_empty(),
        "{} wrong: {:#?}",
        wrong.len(),
        &wrong[..wrong.len().min(12)]
    );
}
