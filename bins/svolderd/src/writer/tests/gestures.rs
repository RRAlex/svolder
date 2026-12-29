// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The one goal of the volume and the numbered gestures that move it ([`Writer::gestures`]).

use svolder_ipc::{VolumeGesture, VolumeGestures, VolumeGoal, VolumeMove, VolumeTaken};

use super::*;

/// A page that numbers its gestures, and what it has not heard was taken.
pub(super) struct Page<'a> {
    writer: &'a Writer,
    name: &'static str,
    next: u64,
    sent: Vec<VolumeGesture>,
}

impl<'a> Page<'a> {
    pub(super) fn new(writer: &'a Writer, name: &'static str) -> Page<'a> {
        Page {
            writer,
            name,
            next: 1,
            sent: Vec::new(),
        }
    }

    /// The post of `gestures` as they are, up to the step `top`.
    fn post(&self, gestures: &[VolumeGesture], top: i64) -> oneshot::Receiver<VolumeTaken> {
        let sent = VolumeGestures {
            from: self.name.to_string(),
            run: None,
            gestures: gestures.to_vec(),
        };
        self.writer.gestures(Origin::Web, sent, top)
    }

    /// Make a gesture and send it, alone: what it is answered.
    pub(super) fn make(&mut self, does: VolumeMove) -> oneshot::Receiver<VolumeTaken> {
        let gesture = VolumeGesture { n: self.next, does };
        self.next += 1;
        self.sent.push(gesture);
        self.post(&[gesture], 127)
    }

    /// Make a gesture, and wait for its early answer: the goal by then.
    async fn made(&mut self, does: VolumeMove) -> VolumeGoal {
        let number = self.next;
        let taken = self.make(does).await.expect("an answer");
        assert_eq!(taken.taken, number);
        taken.goal
    }
}

/// A Gungnir 2 whose volume stands at `level`, and which echoes every write.
fn at(level: i64) -> (Writer, Stand) {
    stand_in("gungnir2-v2", &[("volume", level), ("mute", 0)])
}

/// One at `level` that has yet to say anything on this link.
fn unread(level: i64) -> (Writer, Stand) {
    let (writer, stand) = at(level);
    relink(&stand);
    (writer, stand)
}

/// A step of the volume up by `step`, as `svolder set volume +9` asks for it.
fn up(step: i64) -> Command {
    Command::Set {
        key: "volume".into(),
        value: "up".into(),
        step,
        no_wait: false,
    }
}

/// Have `stand` back on, which has yet to say where its volume is since.
fn switch_on(stand: &Stand) {
    stand.feed.send_modify(|feed| {
        feed.unheard = true;
        feed.words.clear();
    });
}

/// Wait until nothing is left to do.
async fn settled() {
    tokio::time::sleep(Duration::from_secs(20)).await;
}

/// Lose the link of `stand`.
fn cut(stand: &Stand) {
    stand.feed.send_modify(|feed| feed.connected = false);
}

/// Have it back, with nothing reported on it yet.
fn join(stand: &Stand) {
    relink(stand);
    stand.feed.send_modify(|feed| {
        feed.connected = true;
        feed.links += 1;
    });
}

/// The words the page `name` was last told of a gesture that was not carried out, and its number.
fn missed(writer: &Writer, name: &str) -> Option<(u64, String)> {
    let goal = writer.goal().borrow().clone();
    let missed = goal.hands.into_iter().find(|on| on.from == name)?.missed?;
    Some((missed.n, missed.text))
}

/// Presses made at once, while a write is on its way or none is, from one page or two and in one
/// post or several, all count: the goal is where they end, the device gets there, and no step goes
/// above it.
#[tokio::test(start_paused = true)]
async fn every_press_counts() {
    for by in [1, -1, 3] {
        for shut in [false, true] {
            for pages in [1, 2] {
                let (writer, stand) = at(60);
                if shut {
                    stand.gate.forget_permits(1000);
                }
                let mut hands = [Page::new(&writer, "a"), Page::new(&writer, "b")];
                for press in 0..4 {
                    drop(hands[press % pages].make(VolumeMove::Press { by }));
                }
                writer.view().await;
                let ends = 60 + 4 * by;
                assert_eq!(writer.goal().borrow().raw, Some(ends), "{by} {shut}");
                stand.gate.add_permits(1000);
                settled().await;
                assert_eq!(volume(&stand), Some(ends), "{by} {shut} {pages}");
                assert!(
                    volume_steps(&stand)
                        .iter()
                        .all(|step| *step <= ends.max(60))
                );
                assert_eq!(writer.goal().borrow().raw, Some(ends));
            }
        }
    }
}

/// A press down at the bottom is written, since the knob may have been turned up just before it: a key held
/// down there writes once for each at most. A device that is off is left alone, and nobody is told of a miss.
#[tokio::test(start_paused = true)]
async fn a_press_down_at_the_bottom_is_written_while_the_device_is_on() {
    for (power, most) in [(1, 10), (0, 0)] {
        let readings = [("volume", 0), ("mute", 0), ("power", power), ("gain", 1)];
        let (writer, stand) = stand_in("freya2", &readings);
        let mut hand = Page::new(&writer, "a");
        for _ in 0..10 {
            drop(hand.make(VolumeMove::Press { by: -1 }));
            tokio::time::sleep(Duration::from_millis(45)).await;
        }
        settled().await;
        let steps = volume_steps(&stand);
        assert!(steps.iter().all(|step| *step == 0), "{power}: {steps:?}");
        assert!(steps.len() <= most, "{power}: {steps:?}");
        assert_eq!(steps.is_empty(), most == 0, "{power}");
        assert_eq!(missed(&writer, "a"), None, "{power}");
    }
}

/// A post sent again, one that arrives after a newer one, and one whose answer was lost change
/// nothing: every gesture counts once.
#[tokio::test(start_paused = true)]
async fn a_post_again_changes_nothing() {
    let (writer, stand) = at(60);
    let page = Page::new(&writer, "a");
    let press = |number| VolumeGesture {
        n: number,
        does: VolumeMove::Press { by: 1 },
    };
    let all: Vec<_> = (1..=4).map(press).collect();
    for post in [
        &all[..1],
        &all[..3],
        &all[..2],
        &all[..3],
        &all[1..],
        &all[..1],
    ] {
        let taken = page.post(post, 127).await.expect("an answer");
        assert!(taken.taken >= post.last().map_or(0, |last| last.n));
    }
    settled().await;
    assert_eq!(volume(&stand), Some(64));
    let taken = page.post(&all, 127).await.expect("an answer");
    assert_eq!((taken.taken, taken.goal.raw), (4, Some(64)));
    settled().await;
    assert_eq!(volume(&stand), Some(64));
}

/// Eight other front ends make a gesture each, which changes nothing.
async fn crowd(writer: &Writer) {
    for name in ["1", "2", "3", "4", "5", "6", "7", "8"] {
        Page::new(writer, name)
            .made(VolumeMove::Most { raw: 127 })
            .await;
    }
}

/// So does one that comes again after so many others that its page is not among the last ones any more.
#[tokio::test(start_paused = true)]
async fn a_post_again_after_many_others_changes_nothing() {
    let (writer, stand) = at(50);
    let mut page = Page::new(&writer, "a");
    page.made(VolumeMove::Press { by: 5 }).await;
    crowd(&writer).await;
    let taken = page.post(&page.sent, 127).await.expect("an answer");
    assert_eq!((taken.taken, taken.goal.raw), (1, Some(55)));
    settled().await;
    assert_eq!(volume(&stand), Some(55));
}

/// Nor does a drag of such a page have the volume any more: another hand may have turned it down.
#[tokio::test(start_paused = true)]
async fn a_drag_raises_nothing_after_many_others() {
    let (writer, stand) = at(50);
    let run = writer.goal().borrow().run.clone();
    let drags = |n, does| {
        let sent = VolumeGestures {
            from: "a".to_string(),
            run: Some(run.clone()),
            gestures: vec![VolumeGesture { n, does }],
        };
        writer.gestures(Origin::Web, sent, 127)
    };
    let pulled = |n, raw| drags(n, VolumeMove::Pull { raw });
    let held = drags(1, VolumeMove::Hold { raw: 50 }).await;
    assert_eq!(held.expect("an answer").taken, 1);
    pulled(2, 45).await.expect("an answer");
    crowd(&writer).await;
    settled().await;
    turn(&stand, 20);
    pulled(3, 60).await.expect("an answer");
    settled().await;
    assert_eq!(volume(&stand), Some(20));
    let held = drags(4, VolumeMove::Hold { raw: 20 }).await;
    assert_eq!(held.expect("an answer").taken, 4);
    pulled(5, 30).await.expect("an answer");
    settled().await;
    assert_eq!(volume(&stand), Some(30));
}

/// A level below the one the page showed only lowers, wherever the volume has gone meanwhile; one at
/// or above it is a level as such.
#[tokio::test(start_paused = true)]
async fn a_level_below_the_one_shown_only_lowers() {
    for (raw, stands, ends) in [(50, 40, 40), (50, 70, 50), (60, 40, 60), (70, 40, 70)] {
        let (writer, stand) = at(60);
        turn(&stand, stands);
        let mut page = Page::new(&writer, "a");
        let goal = page.made(VolumeMove::Level { raw, shown: 60 }).await;
        assert_eq!(goal.raw, Some(ends), "{raw} at {stands}");
        settled().await;
        assert_eq!(volume(&stand), Some(ends), "{raw} at {stands}");
    }
}

/// No higher than what was shown: it raises nothing, ends a climb and presses that wait, and may
/// come twice.
#[tokio::test(start_paused = true)]
async fn no_higher_than_what_was_shown() {
    let (writer, stand) = at(60);
    let mut page = Page::new(&writer, "a");
    assert_eq!(page.made(VolumeMove::Most { raw: 70 }).await.raw, Some(60));
    settled().await;
    assert!(volume_steps(&stand).is_empty());
    page.made(VolumeMove::Level {
        raw: 120,
        shown: 60,
    })
    .await;
    tokio::time::sleep(Duration::from_millis(400)).await;
    let climbing = volume(&stand).expect("a volume");
    assert!(climbing > 90 && climbing < 110, "{climbing}");
    let goal = page.made(VolumeMove::Most { raw: 80 }).await;
    assert_eq!(goal.raw, Some(80));
    page.made(VolumeMove::Most { raw: 80 }).await;
    settled().await;
    assert_eq!(volume(&stand), Some(80));
    stand.gate.forget_permits(1000);
    page.made(VolumeMove::Press { by: 1 }).await;
    page.made(VolumeMove::Press { by: 1 }).await;
    let goal = page.made(VolumeMove::Most { raw: 80 }).await;
    assert_eq!(goal.raw, Some(80));
    stand.gate.add_permits(1000);
    settled().await;
    assert_eq!(volume(&stand), Some(80));
}

/// A touch that stops ends a climb where it is, and leaves a volume that goes nowhere alone.
#[tokio::test(start_paused = true)]
async fn a_stop_ends_what_is_on_its_way() {
    let (writer, stand) = at(60);
    let mut page = Page::new(&writer, "a");
    page.made(VolumeMove::Stop).await;
    settled().await;
    assert!(volume_steps(&stand).is_empty());
    page.made(VolumeMove::Level {
        raw: 127,
        shown: 60,
    })
    .await;
    tokio::time::sleep(Duration::from_millis(500)).await;
    let there = volume(&stand).expect("a volume");
    let goal = page.made(VolumeMove::Stop).await;
    assert_eq!(goal.raw, Some(there));
    settled().await;
    assert_eq!(volume(&stand), Some(there));
}

/// So does one while the first step of a touch is on its way and the device has not said on this link where
/// its volume stands: it goes back to the level that is shown, also behind a mute. Where none is shown,
/// nothing goes on from that step.
#[tokio::test(start_paused = true)]
async fn a_stop_ends_a_raise_before_the_level_is_known() {
    for shown in [true, false] {
        for mutes in [false, true] {
            let case = format!("shown {shown}, mutes {mutes}");
            let (writer, stand) = unread(60);
            let profile = stand_profile(&stand);
            let id = profile.control_by_key("volume").expect("a volume").id;
            if !shown {
                let forget = |feed: &mut Feed| feed.readings.retain(|on| on.id != id);
                stand.feed.send_modify(forget);
            }
            stand.gate.forget_permits(1000);
            if mutes {
                drop(writer.submit(Origin::Socket, set("mute", "on"), Mode::Ordered));
            }
            let mut page = Page::new(&writer, "a");
            page.made(VolumeMove::Level {
                raw: 122,
                shown: 60,
            })
            .await;
            tokio::time::sleep(Duration::from_millis(27)).await;
            page.made(VolumeMove::Stop).await;
            stand.gate.add_permits(1000);
            settled().await;
            let ends = if shown { 60 } else { 95 };
            assert_eq!(volume(&stand), Some(ends), "{case}");
            assert!(volume_steps(&stand).iter().all(|on| *on <= 95), "{case}");
        }
    }
}

/// A drag lowers and raises the volume with the pointer, by its last step, and never to a step above
/// the level it took hold at once another hand has it lower.
#[tokio::test(start_paused = true)]
async fn a_drag_goes_with_the_pointer() {
    let (writer, stand) = at(60);
    let mut page = Page::new(&writer, "a");
    page.made(VolumeMove::Hold { raw: 60 }).await;
    for raw in [55, 50, 58, 64] {
        assert_eq!(page.made(VolumeMove::Pull { raw }).await.raw, Some(raw));
    }
    settled().await;
    assert_eq!(volume(&stand), Some(64));
    page.made(VolumeMove::Hold { raw: 64 }).await;
    turn(&stand, 30);
    page.made(VolumeMove::Pull { raw: 63 }).await;
    settled().await;
    assert_eq!(volume(&stand), Some(30));
}

/// A pointer holds the volume at 40 as the link breaks, and its step up is refused. A knob turned down in the
/// break, or once the link is back, is not undone by its next move, down or up. Where nobody turned the knob
/// that move is carried out.
#[tokio::test(start_paused = true)]
async fn a_drag_does_not_undo_a_turn_after_a_step_that_was_refused() {
    for next in [36, 46] {
        for (in_the_break, after, ends) in [(5, 5, 5), (40, 5, 5), (40, 40, next)] {
            let (writer, stand) = at(40);
            let mut page = Page::new(&writer, "a");
            page.made(VolumeMove::Hold { raw: 40 }).await;
            cut(&stand);
            page.made(VolumeMove::Pull { raw: 45 }).await;
            assert_eq!(missed(&writer, "a").map(|on| on.0), Some(2));
            join(&stand);
            turn(&stand, in_the_break);
            settled().await;
            turn(&stand, after);
            page.made(VolumeMove::Pull { raw: next }).await;
            settled().await;
            let case = format!("{in_the_break}, {after}, then {next}");
            assert_eq!(volume(&stand), Some(ends), "{case}");
            assert!(volume_steps(&stand).iter().all(|on| *on <= ends), "{case}");
        }
    }
}

/// Two steps up that wait as the link breaks are both missed: the knob turned since is not undone by the next
/// move, and without one the pointer still has the volume.
#[tokio::test(start_paused = true)]
async fn a_drag_does_not_undo_a_turn_after_two_steps_that_were_missed() {
    for next in [41, 52] {
        for (knob, ends) in [(5, 5), (40, next)] {
            let (writer, stand) = at(40);
            stand.refuses.lock().expect("them").push("volume".into());
            stand.gate.forget_permits(1000);
            let mut page = Page::new(&writer, "a");
            page.made(VolumeMove::Hold { raw: 40 }).await;
            for raw in [45, 47, 50] {
                page.made(VolumeMove::Pull { raw }).await;
            }
            cut(&stand);
            stand.gate.add_permits(1000);
            tokio::time::sleep(Duration::from_secs(3)).await;
            assert_eq!(missed(&writer, "a").map(|on| on.0), Some(4));
            stand.refuses.lock().expect("them").clear();
            stand.log.lock().expect("the log").clear();
            join(&stand);
            turn(&stand, knob);
            settled().await;
            page.made(VolumeMove::Pull { raw: next }).await;
            settled().await;
            assert_eq!(
                volume(&stand),
                Some(ends),
                "the knob to {knob}, then {next}"
            );
            assert!(
                volume_steps(&stand).iter().all(|on| *on <= ends),
                "{knob}, {next}"
            );
        }
    }
}

/// The first step up was refused and the second carried out: a knob turned down to between the two is not
/// undone by the pointer as it moves down.
#[tokio::test(start_paused = true)]
async fn a_drag_does_not_undo_a_turn_between_two_of_its_steps() {
    let (writer, stand) = at(40);
    let mut page = Page::new(&writer, "a");
    page.made(VolumeMove::Hold { raw: 40 }).await;
    cut(&stand);
    page.made(VolumeMove::Pull { raw: 45 }).await;
    join(&stand);
    turn(&stand, 40);
    settled().await;
    page.made(VolumeMove::Pull { raw: 50 }).await;
    settled().await;
    assert_eq!(volume(&stand), Some(50));
    turn(&stand, 47);
    page.made(VolumeMove::Pull { raw: 49 }).await;
    settled().await;
    assert_eq!(volume(&stand), Some(47));
}

/// A step down that nothing carried out for as long as it is owed is missed: the knob turned further down
/// since is not undone by the next move.
#[tokio::test(start_paused = true)]
async fn a_drag_down_that_was_given_up_does_not_undo_a_turn() {
    for next in [30, 37] {
        let (writer, stand) = at(40);
        let mut page = Page::new(&writer, "a");
        page.made(VolumeMove::Hold { raw: 40 }).await;
        cut(&stand);
        page.made(VolumeMove::Pull { raw: 35 }).await;
        settled().await;
        assert_eq!(missed(&writer, "a").map(|on| on.0), Some(2));
        join(&stand);
        turn(&stand, 5);
        settled().await;
        page.made(VolumeMove::Pull { raw: next }).await;
        settled().await;
        assert_eq!(volume(&stand), Some(5), "then {next}");
    }
}

/// The report of a step up is lost while another waits, and both are missed: a knob turned down is not undone
/// by the pointer as it moves down.
#[tokio::test(start_paused = true)]
async fn a_drag_does_not_undo_a_turn_after_a_step_that_nothing_confirmed() {
    let (writer, stand) = at(40);
    stand.gate.forget_permits(1000);
    stand
        .times_out
        .store(true, std::sync::atomic::Ordering::SeqCst);
    let mut page = Page::new(&writer, "a");
    page.made(VolumeMove::Hold { raw: 40 }).await;
    page.made(VolumeMove::Pull { raw: 45 }).await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    page.made(VolumeMove::Pull { raw: 50 }).await;
    turn(&stand, 5);
    stand.gate.add_permits(1000);
    settled().await;
    page.made(VolumeMove::Pull { raw: 41 }).await;
    settled().await;
    assert_eq!(volume(&stand), Some(5));
}

/// After a switch-on the level is as good as unread until the device has said it again, and a press up is on
/// its way all the same. What lowers the volume then, from the same page or another, takes the raise back that
/// waits behind that press, as it does with the level read: it is written next, and not lost.
#[tokio::test(start_paused = true)]
async fn a_lowering_takes_back_a_raise_that_waits_whether_the_level_is_read_or_not() {
    use VolumeMove::{Level, Press, Stop};
    let touch = |raw, shown| Level { raw, shown };
    let plays = [
        // The level, the raise that waits, what lowers, and where that ends.
        (23, Press { by: 1 }, touch(4, 25), 4),
        (23, Press { by: 1 }, touch(24, 25), 24),
        (23, Press { by: 1 }, Press { by: -3 }, 22),
        (23, Press { by: 3 }, Press { by: -1 }, 26),
        (23, Press { by: 3 }, Stop, 23),
        (23, touch(60, 24), Stop, 23),
        (23, touch(60, 24), touch(4, 60), 4),
        (23, touch(60, 24), Press { by: -3 }, 57),
        (97, touch(110, 98), touch(4, 110), 4),
    ];
    for profile in ["freya2", "bifrost3"] {
        for (level, raise, lowers, ends) in plays {
            for (read, same_page) in [(true, true), (true, false), (false, true), (false, false)] {
                let (writer, stand) = stand_in(profile, &[("volume", level), ("mute", 0)]);
                if !read {
                    switch_on(&stand);
                }
                stand.gate.forget_permits(1000);
                let (mut page, mut other) = (Page::new(&writer, "a"), Page::new(&writer, "b"));
                page.made(Press { by: 1 }).await;
                tokio::time::sleep(Duration::from_millis(1)).await;
                page.made(raise).await;
                let last = if same_page { &mut page } else { &mut other };
                last.made(lowers).await;
                stand.gate.add_permits(1000);
                settled().await;
                let case =
                    format!("{profile} at {level}, {raise:?}, {lowers:?}, {read}, {same_page}");
                assert_eq!(volume(&stand), Some(ends), "{case}");
                let steps = volume_steps(&stand);
                assert!(steps[0] <= level + 1, "{case}: {steps:?}");
                assert!(steps[1..].iter().all(|on| *on <= ends), "{case}: {steps:?}");
                assert!(
                    steps.windows(2).all(|on| on[1] <= on[0].max(95) + 1),
                    "{case}: {steps:?}"
                );
            }
        }
    }
}

/// The same with a gesture more once the device has said where the volume is and before that press is answered:
/// it goes on from all of those before it.
#[tokio::test(start_paused = true)]
async fn a_gesture_after_a_switch_on_goes_on_from_the_raise_and_the_lowering_that_wait() {
    use VolumeMove::{Level, Press};
    let plays = [
        (Press { by: 3 }, Press { by: -1 }, Press { by: 1 }, 27),
        (Press { by: 3 }, Press { by: -1 }, Press { by: -2 }, 24),
        (
            Level { raw: 60, shown: 24 },
            Press { by: -3 },
            Press { by: 1 },
            58,
        ),
        (
            Level { raw: 60, shown: 24 },
            Level { raw: 4, shown: 60 },
            Press { by: 2 },
            6,
        ),
    ];
    for (raise, lowers, last, ends) in plays {
        for read in [true, false] {
            let (writer, stand) = at(23);
            if !read {
                switch_on(&stand);
            }
            stand.answers.forget_permits(1000);
            let mut page = Page::new(&writer, "a");
            stand.gate.forget_permits(1000);
            page.made(Press { by: 1 }).await;
            tokio::time::sleep(Duration::from_millis(1)).await;
            page.made(raise).await;
            page.made(lowers).await;
            stand.gate.add_permits(1000);
            tokio::time::sleep(Duration::from_millis(1)).await;
            assert_eq!(volume(&stand), Some(24));
            let goal = page.made(last).await;
            assert_eq!(
                goal.raw,
                Some(ends),
                "{raise:?}, {lowers:?}, {last:?}, {read}"
            );
            stand.answers.add_permits(1000);
            settled().await;
            assert_eq!(
                volume(&stand),
                Some(ends),
                "{raise:?}, {lowers:?}, {last:?}, {read}"
            );
        }
    }
}

/// The same with another front end's raise between that press and what lowers the volume. That is not lost to a
/// press up that follows, and no level named before it is written after a lower one.
#[tokio::test(start_paused = true)]
async fn a_lowering_after_another_front_ends_raise_is_kept_whether_the_level_is_read_or_not() {
    use VolumeMove::{Level, Press, Stop};
    let key = || "volume".to_string();
    let touch = Level { raw: 4, shown: 30 };
    for (other, lowers, below) in [
        ("step", Press { by: -3 }, 22),
        ("step", touch, 4),
        ("step", Stop, 23),
        ("set", touch, 4),
        ("set", Stop, 23),
        ("latest", touch, 4),
        ("latest", Stop, 23),
        ("glide", Press { by: -3 }, 27),
        ("glide", touch, 4),
        ("glide", Stop, 23),
    ] {
        for (more, read) in [
            (0, true),
            (0, false),
            (1, true),
            (1, false),
            (5, true),
            (5, false),
        ] {
            let (writer, stand) = at(23);
            if !read {
                switch_on(&stand);
            }
            stand.answers.forget_permits(1000);
            stand.gate.forget_permits(1000);
            let mut page = Page::new(&writer, "a");
            page.made(Press { by: 1 }).await;
            tokio::time::sleep(Duration::from_millis(1)).await;
            let set = |mode| writer.submit(Origin::Socket, set("volume", "30"), mode);
            match other {
                "step" => drop(writer.step(Origin::Mqtt, key(), true, 127)),
                "set" => drop(set(Mode::Ordered)),
                "latest" => drop(set(Mode::Latest)),
                _ => drop(writer.glide(Origin::Mqtt, key(), 30, Mode::Latest)),
            }
            writer.view().await;
            page.made(lowers).await;
            stand.gate.add_permits(1000);
            tokio::time::sleep(Duration::from_millis(1)).await;
            if more > 0 {
                page.made(Press { by: more }).await;
            }
            stand.answers.add_permits(1000);
            settled().await;
            let (steps, ends) = (volume_steps(&stand), below + more);
            let case = format!("{other}, {lowers:?}, {more}, {read}: {steps:?}");
            assert_eq!(volume(&stand), Some(ends), "{case}");
            assert!(steps.iter().all(|on| *on <= ends.max(24)), "{case}");
        }
    }
}

/// Once a hand has stopped the volume or turned it down, no press up made before that raises it, whichever front
/// end that is from and wherever the knob leaves the volume while the press waits for the answer to another write.
/// Steps down that wait count from there still. With no knob turned the volume ends where the hand had it.
#[tokio::test(start_paused = true)]
async fn presses_up_that_wait_are_over_with_a_stop_or_a_touch_down() {
    use VolumeMove::{Hold, Level, Press, Pull, Stop};
    let key = || "volume".to_string();
    let touch = |raw| Level { raw, shown: 48 };
    let raises: [(&str, Vec<VolumeMove>, i64); 11] = [
        ("presses", vec![Press { by: 9 }], 0),
        ("on a touch up", vec![touch(60), Press { by: 9 }], 0),
        ("on a touch down", vec![touch(20), Press { by: 9 }], 0),
        ("down, then up", vec![Press { by: -9 }, Press { by: 12 }], 0),
        ("up, then down", vec![Press { by: 12 }, Press { by: -9 }], 0),
        ("as far down", vec![Press { by: -9 }, Press { by: 9 }], 0),
        ("further down", vec![Press { by: -9 }, Press { by: 7 }], 2),
        ("step", vec![], 0),
        ("press", vec![], 0),
        ("+9", vec![], 0),
        ("30, then +9", vec![], 0),
    ];
    for (raise, does, down) in raises {
        for lowers in ["stop", "touch 40", "touch 50", "drag"] {
            for knob in [None, Some((7, false)), Some((7, true)), Some((1, false))] {
                let (writer, stand) = at(47);
                stand.answers.forget_permits(1000);
                let mut page = Page::new(&writer, "a");
                page.made(Press { by: 1 }).await;
                tokio::time::sleep(Duration::from_millis(1)).await;
                for does in &does {
                    page.made(*does).await;
                }
                let submit = |to| writer.submit(Origin::Socket, to, Mode::Ordered);
                let raw = writer.goal().borrow().raw.expect("a goal");
                match raise {
                    "step" => drop(writer.step(Origin::Mqtt, key(), true, 127)),
                    "press" => drop(writer.press(Origin::Mqtt, key(), raw + 9, 9, Mode::Latest)),
                    "+9" => drop(submit(up(9))),
                    "30, then +9" => drop((submit(set("volume", "30")), submit(up(9)))),
                    _ => {}
                }
                writer.view().await;
                let goal = writer.goal().borrow().raw.expect("a goal");
                let (hand, to) = match lowers {
                    "stop" => (vec![Stop], goal.min(48)),
                    "touch 40" => (
                        vec![Level {
                            raw: 40,
                            shown: goal,
                        }],
                        40,
                    ),
                    "touch 50" => (
                        vec![Level {
                            raw: 50,
                            shown: goal,
                        }],
                        50,
                    ),
                    _ => (vec![Hold { raw: goal }, Pull { raw: goal - 1 }], goal - 1),
                };
                if to > goal {
                    continue;
                }
                if let Some((raw, true)) = knob {
                    turn(&stand, raw);
                }
                for does in hand {
                    page.made(does).await;
                }
                if let Some((raw, false)) = knob {
                    turn(&stand, raw);
                }
                let before = volume_steps(&stand).len();
                stand.answers.add_permits(1000);
                settled().await;
                let steps = volume_steps(&stand)[before..].to_vec();
                let case = format!("{raise}, {lowers}, {knob:?}: {goal}, then {steps:?}");
                let ends = knob.map_or(to, |(raw, _)| (raw - down).max(0));
                assert_eq!(volume(&stand), Some(ends), "{case}");
                assert!(steps.iter().all(|step| *step <= ends.max(to)), "{case}");
            }
        }
    }
}

/// The same where the knob was turned before the raise was asked for, and svolder hears of that only once the write
/// that is out is answered. After a stop that holds for a level that was asked for as well.
#[tokio::test(start_paused = true)]
async fn a_raise_after_a_turn_not_heard_of_yet_is_over_with_a_stop() {
    use VolumeMove::{Level, Press, Stop};
    let key = || "volume".to_string();
    let shown = 90;
    let touch = |raw| Level { raw, shown };
    let raises = [
        "page",
        "step",
        "press",
        "+9",
        "30, then +9",
        "95",
        "80",
        "touch 95",
        "95, then 3",
        "95, then -9",
    ];
    for raise in raises {
        for lowers in [Stop, touch(85)] {
            let names = !matches!(raise, "page" | "step" | "press" | "+9");
            if lowers != Stop && names {
                continue;
            }
            let (writer, stand) = at(111);
            stand.answers.forget_permits(1000);
            let mut page = Page::new(&writer, "a");
            page.made(Level {
                raw: 90,
                shown: 111,
            })
            .await;
            tokio::time::sleep(Duration::from_millis(1)).await;
            let turned = Word::now();
            let set = |to| writer.submit(Origin::Socket, set("volume", to), Mode::Ordered);
            match raise {
                "page" => drop(page.made(Press { by: 9 }).await),
                "step" => drop(writer.step(Origin::Mqtt, key(), true, 127)),
                "press" => drop(writer.press(Origin::Mqtt, key(), 93, 3, Mode::Latest)),
                "touch 95" => drop(page.made(touch(95)).await),
                "+9" => drop(writer.submit(Origin::Socket, up(9), Mode::Ordered)),
                "30, then +9" => {
                    drop(set("30"));
                    drop(writer.submit(Origin::Socket, up(9), Mode::Ordered));
                }
                "95, then 3" => {
                    drop(set("95"));
                    page.made(Press { by: 3 }).await;
                }
                "95, then -9" => {
                    drop(set("95"));
                    page.made(Press { by: -9 }).await;
                }
                to => drop(set(to)),
            }
            writer.view().await;
            page.made(lowers).await;
            turn(&stand, 40);
            let id = stand.feed.borrow().readings.last().expect("the volume").id;
            stand.feed.send_modify(|feed| {
                feed.words.insert(id, turned);
            });
            let before = volume_steps(&stand).len();
            stand.answers.add_permits(1000);
            settled().await;
            let steps = volume_steps(&stand)[before..].to_vec();
            let case = format!("{raise}, {lowers:?}: {steps:?}");
            assert!(volume(&stand) <= Some(40), "{case}");
            assert!(steps.iter().all(|on| *on <= 40), "{case}");
        }
    }
}

/// What a stop or a touch down leaves of presses up goes out as they do: the session holds it until the device has
/// said where its volume is, and no power-off goes out before it.
#[tokio::test(start_paused = true)]
async fn what_is_left_of_presses_goes_out_as_presses() {
    use VolumeMove::{Level, Press, Stop};
    let up = [Press { by: 9 }, Level { raw: 60, shown: 48 }];
    let hands = [Stop, Level { raw: 20, shown: 57 }];
    for (raise, hand) in [(up[0], hands[0]), (up[0], hands[1]), (up[1], hands[0])] {
        let (writer, stand) = at(47);
        stand.answers.forget_permits(1000);
        let mut page = Page::new(&writer, "a");
        page.made(Press { by: 1 }).await;
        tokio::time::sleep(Duration::from_millis(1)).await;
        page.made(raise).await;
        let goal = page.made(hand).await.raw.expect("a goal");
        stand.answers.add_permits(1000);
        settled().await;
        assert_eq!(volume(&stand), Some(goal), "{hand:?}");
        let look = stand.look.lock().expect("the look").expect("a step");
        let presses = matches!(look.basis, Some(Basis::Press { by, .. }) if by <= 0);
        assert!(presses, "{raise:?}, {hand:?}: {look:?}");
    }
}

/// A louder level that waits, with a step down after it, goes out no more after a stop, though the volume was to end
/// no higher than that already.
#[tokio::test(start_paused = true)]
async fn a_louder_level_that_waits_is_not_written_after_a_stop() {
    let (writer, stand) = at(47);
    stand.answers.forget_permits(1000);
    let mut page = Page::new(&writer, "a");
    page.made(VolumeMove::Level { raw: 16, shown: 47 }).await;
    tokio::time::sleep(Duration::from_millis(1)).await;
    drop(writer.submit(Origin::Socket, set("volume", "31"), Mode::Ordered));
    // By then the step counts from the level that is out.
    tokio::time::sleep(Duration::from_millis(1500)).await;
    drop(writer.submit(Origin::Socket, set("volume", "down"), Mode::Ordered));
    writer.view().await;
    let goal = page.made(VolumeMove::Stop).await.raw;
    assert_eq!(goal, Some(15));
    stand.answers.add_permits(1000);
    settled().await;
    let steps = volume_steps(&stand);
    assert!(steps.iter().all(|on| *on <= 16), "{steps:?}");
    assert!(volume(&stand) <= goal, "{steps:?}");
}

/// With the link broken under a press that waits, that is refused, and steps down made after it stay steps: they
/// count from where the knob leaves the volume meanwhile. A press down that waits was made with the level read, so
/// it asks for the level that it leads to, and the knob is below that already.
#[tokio::test(start_paused = true)]
async fn steps_down_after_a_press_that_a_broken_link_refuses_count_from_the_knob() {
    for (waits, down, ends) in [(2, -4, 46), (-1, -2, 48), (2, -1, 49)] {
        let (writer, stand) = at(59);
        stand.answers.forget_permits(1000);
        let mut page = Page::new(&writer, "a");
        page.made(VolumeMove::Press { by: -1 }).await;
        tokio::time::sleep(Duration::from_millis(1)).await;
        page.made(VolumeMove::Press { by: waits }).await;
        cut(&stand);
        page.made(VolumeMove::Press { by: down }).await;
        stand.refuses.lock().expect("them").push("volume".into());
        stand.answers.add_permits(1000);
        tokio::time::sleep(Duration::from_millis(10)).await;
        assert_eq!(missed(&writer, "a").is_some(), waits > 0, "{waits} {down}");
        stand.refuses.lock().expect("them").clear();
        join(&stand);
        turn(&stand, 50);
        settled().await;
        assert_eq!(
            volume(&stand),
            Some(ends),
            "{waits} {down}: {:?}",
            volume_steps(&stand)
        );
    }
}

/// A drag up that is refused lowers nothing, and steps down after it name no level: with a device that says
/// nothing they wait for its word, as they do alone. A level below the one shown is written all the same.
#[tokio::test(start_paused = true)]
async fn steps_down_after_a_refused_drag_up_wait_for_the_level() {
    use VolumeMove::{Hold, Level, Most, Press, Pull};
    let refused = [Hold { raw: 34 }, Pull { raw: 36 }];
    let touch = Level { raw: 20, shown: 34 };
    let plays = [
        (refused.to_vec(), None),
        (vec![refused[0], Pull { raw: 35 }], None),
        (vec![Most { raw: 34 }], None),
        (vec![], None),
        (vec![touch], Some(17)),
        (vec![refused[0], refused[1], touch], Some(17)),
    ];
    for (does, written) in plays {
        let (writer, stand) = at(34);
        cut(&stand);
        let mut page = Page::new(&writer, "a");
        for does in &does {
            page.made(*does).await;
        }
        join(&stand);
        page.made(Press { by: -3 }).await;
        tokio::time::sleep(Duration::from_secs(5)).await;
        assert_eq!(volume_steps(&stand), Vec::from_iter(written), "{does:?}");
        turn(&stand, 5);
        settled().await;
        let ends = if written.is_some() { 5 } else { 2 };
        assert_eq!(volume(&stand), Some(ends), "{does:?}");
    }
}

/// Presses and levels stay below what the front end's cap leaves; a press up above it lowers nothing.
#[tokio::test(start_paused = true)]
async fn nothing_goes_above_the_cap() {
    let (writer, stand) = at(60);
    let page = Page::new(&writer, "a");
    let gesture = |number, does| [VolumeGesture { n: number, does }];
    let post = |number, does| page.post(&gesture(number, does), 62);
    for number in 1..=4 {
        drop(post(number, VolumeMove::Press { by: 1 }));
    }
    settled().await;
    assert_eq!(volume(&stand), Some(62));
    let level = VolumeMove::Level { raw: 80, shown: 62 };
    let taken = post(5, level).await.expect("an answer");
    assert_eq!(taken.goal.raw, Some(62));
    turn(&stand, 70);
    drop(post(6, VolumeMove::Press { by: 1 }));
    settled().await;
    assert_eq!(volume(&stand), Some(70));
    // One down from above it lands on it, and the next goes on from there.
    let down = |number| VolumeGesture {
        n: number,
        does: VolumeMove::Press { by: -3 },
    };
    let taken = page.post(&[down(7), down(8)], 62).await;
    assert_eq!(taken.expect("an answer").goal.raw, Some(59));
}

/// The knob is a hand like the others: a press made before the device tells of a turn goes on from
/// where the knob left the volume.
#[tokio::test(start_paused = true)]
async fn a_press_goes_on_from_the_knob() {
    for (by, ends) in [(1, 41), (-1, 39)] {
        let (writer, stand) = at(60);
        stand.gate.forget_permits(1000);
        *stand.knob.lock().expect("the knob") = Some(40);
        let mut page = Page::new(&writer, "a");
        page.made(VolumeMove::Press { by: 3 }).await;
        page.made(VolumeMove::Press { by }).await;
        stand.gate.add_permits(1000);
        settled().await;
        assert_eq!(volume(&stand), Some(ends));
        assert_eq!(writer.goal().borrow().raw, Some(ends));
    }
}

/// A press goes on from what another front end asked for, a slider's level that waits, a climb and a
/// button's press alike.
#[tokio::test(start_paused = true)]
async fn a_press_goes_on_from_what_others_asked() {
    for before in ["level", "climb", "step", "set"] {
        for by in [1, -1] {
            let (writer, stand) = at(60);
            let key = || "volume".to_string();
            let asked = match before {
                "level" => {
                    drop(writer.glide(Origin::Mqtt, key(), 70, Mode::Latest));
                    70
                }
                "climb" => {
                    drop(writer.glide(Origin::Web, key(), 110, Mode::Latest));
                    tokio::time::sleep(Duration::from_millis(300)).await;
                    110
                }
                "step" => {
                    drop(writer.step(Origin::Mqtt, key(), true, 127));
                    61
                }
                _ => {
                    drop(writer.submit(Origin::Socket, set("volume", "45"), Mode::Ordered));
                    45
                }
            };
            let mut page = Page::new(&writer, "a");
            let goal = page.made(VolumeMove::Press { by }).await;
            settled().await;
            let ends = volume(&stand).expect("a volume");
            // A press down ends a climb where it is.
            match (before, by) {
                ("climb", -1) => assert!(ends > 90 && ends < 105, "{ends}"),
                _ => assert_eq!(ends, asked + by, "{before} {by}"),
            }
            assert_eq!(goal.raw, Some(ends), "{before} {by}");
        }
    }
}

/// The answer comes before the device has taken anything, and the goal in it is the one published;
/// every goal has a higher number than the one before.
#[tokio::test(start_paused = true)]
async fn the_answer_comes_at_once_with_the_goal() {
    let (writer, stand) = at(60);
    stand.gate.forget_permits(1000);
    let mut page = Page::new(&writer, "a");
    let mut last = writer.goal().borrow().n;
    for press in 1..=3 {
        let goal = page.made(VolumeMove::Press { by: 1 }).await;
        assert_eq!(goal.raw, Some(60 + press));
        assert_eq!(*writer.goal().borrow(), goal);
        assert!(goal.n > last, "{goal:?}");
        assert!(!goal.run.is_empty());
        last = goal.n;
    }
    stand.gate.add_permits(1000);
    settled().await;
    turn(&stand, 30);
    writer.view().await;
    let goal = writer.goal().borrow().clone();
    assert!(goal.n > last);
    assert_eq!(goal.raw, volume(&stand));
}

/// A lowering made without a link is kept until the device is back within ten seconds, and written
/// then: it leaves a volume that stands lower by then alone.
#[tokio::test(start_paused = true)]
async fn a_lowering_waits_for_the_link() {
    for (back, ends) in [(60, 50), (45, 45)] {
        let (writer, stand) = at(60);
        cut(&stand);
        let mut page = Page::new(&writer, "a");
        let goal = page.made(VolumeMove::Level { raw: 50, shown: 60 }).await;
        assert_eq!(goal.raw, Some(50));
        tokio::time::sleep(Duration::from_secs(9)).await;
        assert!(volume_steps(&stand).is_empty());
        join(&stand);
        turn(&stand, back);
        settled().await;
        assert_eq!(volume(&stand), Some(ends));
        assert_eq!(missed(&writer, "a"), None);
        assert_eq!(writer.goal().borrow().raw, Some(ends));
    }
}

/// What another front end asks for without a link is refused, below the lowering or above it: that takes
/// nothing from what is owed.
#[tokio::test(start_paused = true)]
async fn a_lowering_waits_on_behind_a_refused_level() {
    for (other, glides) in [
        (10, false),
        (40, false),
        (80, false),
        (40, true),
        (110, true),
    ] {
        let (writer, stand) = at(60);
        cut(&stand);
        stand.refuses.lock().expect("them").push("volume".into());
        let mut page = Page::new(&writer, "a");
        page.made(VolumeMove::Level { raw: 20, shown: 60 }).await;
        match glides {
            true => {
                let glided = writer.glide(Origin::Mqtt, "volume".into(), other, Mode::Latest);
                glided.await.expect("an answer");
            }
            false => {
                let other = set("volume", &other.to_string());
                let answer = writer.submit(Origin::Socket, other, Mode::Ordered);
                answer.await.expect("an answer");
            }
        }
        assert_eq!(writer.goal().borrow().raw, Some(20), "{other}");
        stand.refuses.lock().expect("them").clear();
        join(&stand);
        turn(&stand, 60);
        settled().await;
        assert_eq!(volume(&stand), Some(20), "{other}");
        assert_eq!(missed(&writer, "a"), None);
    }
}

/// So are presses down, from where the device then says it is, and ones that take each other back.
#[tokio::test(start_paused = true)]
async fn presses_down_wait_for_the_link() {
    let (writer, stand) = at(60);
    cut(&stand);
    let mut page = Page::new(&writer, "a");
    for (by, goal) in [(-1, 59), (-1, 58), (1, 59), (-3, 56)] {
        assert_eq!(page.made(VolumeMove::Press { by }).await.raw, Some(goal));
    }
    join(&stand);
    tokio::time::sleep(Duration::from_secs(1)).await;
    assert!(volume_steps(&stand).is_empty(), "nothing says where it is");
    turn(&stand, 40);
    settled().await;
    assert_eq!(volume(&stand), Some(36));
}

/// A lowering that no link came for within ten seconds has not arrived: the page is told, the goal
/// is what the volume last read, and nothing is written later.
#[tokio::test(start_paused = true)]
async fn a_lowering_is_given_up_after_ten_seconds() {
    let (writer, stand) = at(60);
    cut(&stand);
    let mut page = Page::new(&writer, "a");
    page.made(VolumeMove::Press { by: -2 }).await;
    tokio::time::sleep(Duration::from_millis(9900)).await;
    assert_eq!(missed(&writer, "a"), None);
    assert_eq!(writer.goal().borrow().raw, Some(58));
    tokio::time::sleep(Duration::from_millis(200)).await;
    let (number, why) = missed(&writer, "a").expect("it was told");
    assert_eq!((number, why.contains("not connected")), (1, true), "{why}");
    assert_eq!(writer.goal().borrow().raw, Some(60));
    join(&stand);
    turn(&stand, 60);
    settled().await;
    assert!(volume_steps(&stand).is_empty());
}

/// A lowering on its way as the link breaks goes out again on the next one.
#[tokio::test(start_paused = true)]
async fn a_lowering_whose_link_breaks_goes_out_again() {
    let (writer, stand) = at(60);
    stand.refuses.lock().expect("them").push("volume".into());
    let mut page = Page::new(&writer, "a");
    page.made(VolumeMove::Press { by: -4 }).await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    cut(&stand);
    stand.refuses.lock().expect("them").clear();
    tokio::time::sleep(Duration::from_secs(3)).await;
    assert_eq!(volume_steps(&stand), [56]);
    assert_eq!(writer.goal().borrow().raw, Some(56));
    join(&stand);
    turn(&stand, 60);
    settled().await;
    assert_eq!(volume(&stand), Some(56));
    assert_eq!(missed(&writer, "a"), None);
}

/// A raise is not kept: without a link its page is told that it was not done, and it is not done
/// later.
#[tokio::test(start_paused = true)]
async fn a_raise_does_not_wait_for_the_link() {
    for does in [
        VolumeMove::Press { by: 2 },
        VolumeMove::Level { raw: 70, shown: 60 },
    ] {
        let (writer, stand) = at(60);
        cut(&stand);
        let mut page = Page::new(&writer, "a");
        let goal = page.made(does).await;
        assert_eq!(goal.raw, Some(60), "{does:?}");
        let (number, why) = missed(&writer, "a").expect("it was told");
        assert_eq!((number, why.contains("not connected")), (1, true), "{why}");
        join(&stand);
        turn(&stand, 60);
        settled().await;
        assert!(volume_steps(&stand).is_empty(), "{does:?}");
        // The next gesture takes the words away.
        page.made(VolumeMove::Press { by: -1 }).await;
        assert_eq!(missed(&writer, "a"), None);
    }
}

/// Before the device has said where its volume stands a press down waits until it has, and one up is
/// refused with words, but for one that takes a press down back.
#[tokio::test(start_paused = true)]
async fn down_waits_for_the_level_and_up_is_refused() {
    let (writer, stand) = unread(60);
    let mut page = Page::new(&writer, "a");
    page.made(VolumeMove::Press { by: 1 }).await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    let (number, why) = missed(&writer, "a").expect("it was told");
    assert_eq!(number, 1);
    assert!(why.contains("volume"), "{why}");
    for by in [-1, -1, 1] {
        page.made(VolumeMove::Press { by }).await;
        assert_eq!(missed(&writer, "a"), None);
    }
    page.made(VolumeMove::Press { by: 2 }).await;
    let (number, why) = missed(&writer, "a").expect("it was told");
    assert_eq!(
        (number, why.contains("has not reported its volume")),
        (5, true),
        "{why}"
    );
    assert!(volume_steps(&stand).is_empty());
    tokio::time::sleep(Duration::from_secs(5)).await;
    turn(&stand, 30);
    settled().await;
    let ends = volume(&stand).expect("a volume");
    assert!((28..=30).contains(&ends), "{ends}");
}

/// Why a gesture is not done that may have been done before: svolderd was started again where it names
/// another run, and nobody can tell where it names none.
#[tokio::test(start_paused = true)]
async fn a_gesture_that_may_have_been_done_says_why_it_is_not() {
    let started = "not done: svolderd was started again meanwhile";
    let unknown = "not done: svolderd cannot tell whether it was done before";
    for (run, why) in [(Some("old"), started), (None, unknown)] {
        let (writer, _stand) = at(60);
        let sent = VolumeGestures {
            from: "a".to_string(),
            run: run.map(str::to_string),
            gestures: vec![VolumeGesture {
                n: 3,
                does: VolumeMove::Press { by: 1 },
            }],
        };
        let taken = writer.gestures(Origin::Web, sent, 127).await;
        assert_eq!(taken.expect("an answer").goal.raw, Some(60));
        assert_eq!(missed(&writer, "a"), Some((3, why.to_string())));
    }
}

/// A press by as many steps as a number can say goes to the end of the range.
#[tokio::test(start_paused = true)]
async fn a_press_by_more_steps_than_there_are_goes_to_the_end() {
    for (by, end) in [(i64::MIN, 0), (i64::MAX, 127)] {
        let (writer, stand) = at(60);
        let goal = Page::new(&writer, "a").made(VolumeMove::Press { by }).await;
        assert_eq!(goal.raw, Some(end));
        tokio::time::sleep(Duration::from_secs(120)).await;
        assert_eq!(volume(&stand), Some(end));
    }
}

/// What a page made in another run of svolderd raises nothing here, and its page is told; what lowers
/// is done, once or twice.
#[tokio::test(start_paused = true)]
async fn what_another_run_may_have_done_raises_nothing() {
    let (writer, stand) = at(60);
    let post = |number, does, run: Option<&str>| {
        let sent = VolumeGestures {
            from: "a".into(),
            run: run.map(str::to_string),
            gestures: vec![VolumeGesture { n: number, does }],
        };
        writer.gestures(Origin::Web, sent, 127)
    };
    let taken = post(7, VolumeMove::Press { by: 5 }, Some("before"))
        .await
        .expect("one");
    assert_eq!((taken.taken, taken.goal.raw), (7, Some(60)));
    assert_eq!(missed(&writer, "a").map(|on| on.0), Some(7));
    let run = taken.goal.run;
    let taken = post(8, VolumeMove::Press { by: -1 }, Some("before"))
        .await
        .expect("one");
    assert_eq!((taken.goal.raw, missed(&writer, "a")), (Some(59), None));
    let taken = post(9, VolumeMove::Press { by: 5 }, Some(&run))
        .await
        .expect("one");
    assert_eq!(taken.goal.raw, Some(64));
    settled().await;
    assert_eq!(volume(&stand), Some(64));
}

/// A preset, a mute and another device's volume are no gestures' matter: the old ways in go on as
/// they are, and the goal follows them.
#[tokio::test(start_paused = true)]
async fn the_goal_follows_the_old_ways_in() {
    let (writer, stand) = at(60);
    let glided = writer.glide(Origin::Web, "volume".into(), 120, Mode::Latest);
    writer.view().await;
    assert_eq!(writer.goal().borrow().raw, Some(120));
    drop(glided);
    settled().await;
    let _ = writer
        .submit(Origin::Socket, set("volume", "30"), Mode::Ordered)
        .await;
    assert_eq!(writer.goal().borrow().raw, Some(30));
    turn(&stand, 44);
    writer.view().await;
    assert_eq!(writer.goal().borrow().raw, Some(44));
}

/// A write that nothing confirms leaves the goal where it was: presses that wait behind it, and one
/// made after it, go on from there, whether the device took it or not. The device is asked where the
/// volume stands, and the next press goes on from what it says.
#[tokio::test(start_paused = true)]
async fn a_write_that_nothing_confirms_leaves_the_goal() {
    let later = Duration::from_millis(100);
    for by in [2, -2] {
        let (writer, stand) = at(60);
        let mut page = Page::new(&writer, "a");
        stand.gate.forget_permits(1000);
        stand
            .times_out
            .store(true, std::sync::atomic::Ordering::SeqCst);
        drop(page.make(VolumeMove::Press { by }));
        let goal = page.made(VolumeMove::Press { by }).await;
        assert_eq!(goal.raw, Some(60 + 2 * by));
        stand.gate.add_permits(1000);
        tokio::time::sleep(later).await;
        assert_eq!(volume(&stand), Some(60 + 2 * by), "{by}");

        stand
            .times_out
            .store(true, std::sync::atomic::Ordering::SeqCst);
        drop(page.make(VolumeMove::Press { by: 1 }));
        tokio::time::sleep(later).await;
        let asked = stand.log.lock().unwrap().iter().any(|on| on == "ask again");
        assert!(asked, "{by}");
        assert_eq!(volume(&stand), Some(60 + 2 * by), "{by}");
        let goal = page.made(VolumeMove::Press { by: 1 }).await;
        assert_eq!(goal.raw, Some(62 + 2 * by));
        tokio::time::sleep(later).await;
        assert_eq!(volume(&stand), Some(62 + 2 * by), "{by}");
        turn(&stand, 40);
        let goal = page.made(VolumeMove::Press { by: 1 }).await;
        assert_eq!(goal.raw, Some(41));
    }
}

/// Presses up that wait behind a lowering count above three quarters of the range as well, where the
/// way up is a climb.
#[tokio::test(start_paused = true)]
async fn presses_up_behind_a_lowering_climb_on_from_it() {
    for ups in [1, 2, 3] {
        let (writer, stand) = at(115);
        let mut page = Page::new(&writer, "a");
        stand.gate.forget_permits(1000);
        for by in [-3, -3, -3] {
            drop(page.make(VolumeMove::Press { by }));
        }
        for up in 1..=ups {
            let goal = page.made(VolumeMove::Press { by: 3 }).await;
            assert_eq!(goal.raw, Some(106 + 3 * up), "{up} of {ups}");
        }
        stand.gate.add_permits(1000);
        settled().await;
        assert_eq!(volume(&stand), Some(106 + 3 * ups));
    }
}

/// A lowering that was written and that nothing confirms goes out again where the volume still stands
/// as before it, on the same link and on the next. One that has been moved since stays where that hand
/// left it, and the page is told.
#[tokio::test(start_paused = true)]
async fn a_lowering_written_before_the_knob_was_turned_does_not_undo_that() {
    for breaks in [false, true] {
        for (reads, ends, told) in [(60, 56, false), (56, 56, false), (62, 62, true)] {
            let (writer, stand) = at(60);
            stand.gate.forget_permits(1000);
            stand
                .times_out
                .store(true, std::sync::atomic::Ordering::SeqCst);
            let mut page = Page::new(&writer, "a");
            page.made(VolumeMove::Press { by: -4 }).await;
            if breaks {
                cut(&stand);
            }
            stand.gate.add_permits(1000);
            let answers = if breaks { 100 } else { 2000 };
            tokio::time::sleep(Duration::from_millis(answers)).await;
            if breaks {
                join(&stand);
            }
            turn(&stand, reads);
            settled().await;
            let case = format!("{breaks} {reads}");
            assert_eq!(volume(&stand), Some(ends), "{case}");
            assert_eq!(writer.goal().borrow().raw, Some(ends), "{case}");
            let words = missed(&writer, "a");
            assert_eq!(words.is_some(), told, "{case}");
            if let Some((number, why)) = words {
                assert_eq!((number, why.contains("not confirmed")), (1, true), "{why}");
            }
        }
    }
}

/// A raise that nothing confirms, and that another front end's press does not go on from, is told as
/// not confirmed.
#[tokio::test(start_paused = true)]
async fn a_raise_that_another_front_end_goes_over_is_told() {
    let (writer, stand) = at(60);
    stand.gate.forget_permits(1000);
    stand
        .times_out
        .store(true, std::sync::atomic::Ordering::SeqCst);
    let mut page = Page::new(&writer, "a");
    page.made(VolumeMove::Press { by: 2 }).await;
    let other = writer.press(Origin::Mqtt, "volume".into(), 61, 1, Mode::Latest);
    writer.view().await;
    stand.gate.add_permits(1000);
    other.await.expect("an answer");
    settled().await;
    let (number, why) = missed(&writer, "a").expect("it was told");
    assert_eq!((number, why.contains("not confirmed")), (1, true), "{why}");
}

/// Another front end's press on gestures that wait goes on from them: neither is lost.
#[tokio::test(start_paused = true)]
async fn another_front_ends_press_goes_on_from_gestures_that_wait() {
    for (by, ends) in [(1, 71), (-1, 69)] {
        let (writer, stand) = at(60);
        stand.gate.forget_permits(1000);
        let mut page = Page::new(&writer, "a");
        page.made(VolumeMove::Press { by: -10 }).await;
        page.made(VolumeMove::Level { raw: 70, shown: 50 }).await;
        let (up, top) = (by > 0, 127);
        let other = writer.step(Origin::Mqtt, "volume".into(), up, top);
        writer.view().await;
        assert_eq!(writer.goal().borrow().raw, Some(ends));
        stand.gate.add_permits(1000);
        other.await.expect("an answer");
        settled().await;
        assert_eq!(volume(&stand), Some(ends));
    }
}

/// Without a link one press down from above the cap lands no higher than that, as with one.
#[tokio::test(start_paused = true)]
async fn the_cap_holds_for_a_press_that_waits_for_the_link() {
    let (writer, stand) = at(80);
    cut(&stand);
    let page = Page::new(&writer, "a");
    let does = VolumeMove::Press { by: -2 };
    let taken = page.post(&[VolumeGesture { n: 1, does }], 62).await;
    assert_eq!(taken.expect("an answer").goal.raw, Some(62));
    join(&stand);
    turn(&stand, 80);
    settled().await;
    assert_eq!(volume(&stand), Some(62));
}

/// A drag up while the device has not said where its volume stands is told as not done.
#[tokio::test(start_paused = true)]
async fn a_drag_up_before_the_level_is_known_is_told() {
    let (writer, stand) = unread(60);
    let mut page = Page::new(&writer, "a");
    page.made(VolumeMove::Hold { raw: 60 }).await;
    page.made(VolumeMove::Pull { raw: 70 }).await;
    let (number, why) = missed(&writer, "a").expect("it was told");
    assert_eq!((number, why.contains("has not reported")), (2, true));
    turn(&stand, 60);
    settled().await;
    assert_eq!(volume(&stand), Some(60));
}

/// Gestures of two pages that came to one write are told of together where the volume does not get to the
/// level they were shown, and a step before them whose echo was lost is no other hand's: the lowering goes
/// out again.
#[tokio::test(start_paused = true)]
async fn every_page_is_told_of_a_write_that_was_for_both() {
    for back in [false, true] {
        let (writer, stand) = at(12);
        stand.gate.forget_permits(1000);
        stand
            .times_out
            .store(true, std::sync::atomic::Ordering::SeqCst);
        let mut pages = [Page::new(&writer, "a"), Page::new(&writer, "b")];
        let does = VolumeMove::Level { raw: 90, shown: 12 };
        pages[0].made(does).await;
        pages[0].made(VolumeMove::Press { by: -2 }).await;
        pages[1].made(VolumeMove::Press { by: -2 }).await;
        stand.gate.add_permits(1);
        tokio::time::sleep(Duration::from_secs(2)).await;
        stand
            .times_out
            .store(true, std::sync::atomic::Ordering::SeqCst);
        stand.gate.add_permits(1000);
        tokio::time::sleep(Duration::from_secs(2)).await;
        if back {
            turn(&stand, 90);
        }
        settled().await;
        assert_eq!(volume_steps(&stand)[..2], [90, 8]);
        for name in ["a", "b"] {
            assert!(missed(&writer, name).is_some(), "{name} {back}");
        }
        if back {
            assert_eq!(volume(&stand), Some(8));
        }
    }
}

/// "No higher than this" and a level below the one shown raise nothing, also where the device does not
/// say for long where its volume stands: they wait for that, and are told as not done after ten
/// seconds.
#[tokio::test(start_paused = true)]
async fn what_only_lowers_is_not_written_before_the_level_is_known() {
    for does in [
        VolumeMove::Most { raw: 31 },
        VolumeMove::Level { raw: 31, shown: 40 },
    ] {
        for (says, ends) in [(Some(50), 31), (Some(11), 11), (None, 11)] {
            let (writer, stand) = unread(11);
            let mut page = Page::new(&writer, "a");
            page.made(does).await;
            tokio::time::sleep(Duration::from_secs(5)).await;
            assert!(volume_steps(&stand).is_empty(), "{does:?}");
            if let Some(says) = says {
                turn(&stand, says);
            }
            settled().await;
            assert_eq!(volume_steps(&stand).last(), (ends == 31).then_some(&31));
            assert_eq!(missed(&writer, "a").is_some(), says.is_none(), "{does:?}");
        }
    }
}

/// A lowering whose write another front end's took the place of is kept where that one is lost with
/// the link, and over where it is not.
#[tokio::test(start_paused = true)]
async fn a_lowering_taken_over_is_not_lost_with_the_link() {
    for breaks in [true, false] {
        let (writer, stand) = at(58);
        stand.gate.forget_permits(1000);
        let mut page = Page::new(&writer, "a");
        page.made(VolumeMove::Press { by: 2 }).await;
        page.made(VolumeMove::Press { by: -3 }).await;
        let other = writer.submit(Origin::Socket, set("volume", "26"), Mode::Ordered);
        writer.view().await;
        assert_eq!(writer.goal().borrow().raw, Some(26));
        // The press up lands, with the lowerings behind it.
        stand.gate.add_permits(1);
        tokio::time::sleep(Duration::from_millis(10)).await;
        assert_eq!(volume(&stand), Some(60));
        if breaks {
            stand.refuses.lock().expect("them").push("volume".into());
            cut(&stand);
        }
        stand.gate.add_permits(1000);
        other.await.expect("an answer");
        tokio::time::sleep(Duration::from_millis(100)).await;
        stand.refuses.lock().expect("them").clear();
        if breaks {
            join(&stand);
            turn(&stand, 60);
        }
        settled().await;
        assert_eq!(volume(&stand), Some(if breaks { 57 } else { 26 }));
    }
}

/// A lowering that is on its way as the link breaks is where the volume goes all along: before its write
/// has failed, and after.
#[tokio::test(start_paused = true)]
async fn the_goal_holds_while_the_link_breaks_under_a_lowering() {
    let (writer, stand) = at(50);
    stand.gate.forget_permits(1000);
    let mut page = Page::new(&writer, "a");
    let goal = page.made(VolumeMove::Press { by: -9 }).await;
    assert_eq!(goal.raw, Some(41));
    stand.refuses.lock().expect("them").push("volume".into());
    cut(&stand);
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(*writer.goal().borrow(), goal);
    stand.gate.add_permits(1000);
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(*writer.goal().borrow(), goal);
}

/// A level below the one shown is kept without a link also where the goal reads no higher, while a
/// raise that the link broke on may have reached the device.
#[tokio::test(start_paused = true)]
async fn a_lowering_after_a_raise_in_doubt_is_kept() {
    let (writer, stand) = at(34);
    stand.refuses.lock().expect("them").push("volume".into());
    let mut page = Page::new(&writer, "a");
    page.made(VolumeMove::Press { by: 6 }).await;
    cut(&stand);
    tokio::time::sleep(Duration::from_millis(100)).await;
    stand.refuses.lock().expect("them").clear();
    page.made(VolumeMove::Level { raw: 34, shown: 40 }).await;
    join(&stand);
    turn(&stand, 40);
    settled().await;
    assert_eq!(volume(&stand), Some(34));
}

/// After a step up whose echo was lost, on a link that then broke, a press goes on from what the
/// device says on the next one, also where that takes a climb.
#[tokio::test(start_paused = true)]
async fn a_press_climbs_on_from_what_the_next_link_says() {
    let (writer, stand) = at(100);
    let mut page = Page::new(&writer, "a");
    stand
        .times_out
        .store(true, std::sync::atomic::Ordering::SeqCst);
    page.made(VolumeMove::Press { by: 1 }).await;
    tokio::time::sleep(Duration::from_secs(1)).await;
    cut(&stand);
    tokio::time::sleep(Duration::from_millis(100)).await;
    join(&stand);
    turn(&stand, 100);
    page.made(VolumeMove::Press { by: 2 }).await;
    settled().await;
    assert_eq!(volume(&stand), Some(102));
}

/// A press down near the end of a climb is a step down from there. Far from it, it ends the climb where
/// the volume is.
#[tokio::test(start_paused = true)]
async fn a_press_down_in_a_climb_counts_from_its_end_where_that_is_near() {
    for (to, near) in [(103, true), (120, false)] {
        let (writer, stand) = at(100);
        let mut page = Page::new(&writer, "a");
        page.made(VolumeMove::Level {
            raw: to,
            shown: 100,
        })
        .await;
        tokio::time::sleep(Duration::from_millis(100)).await;
        let there = volume(&stand).expect("a volume");
        assert!((100..103).contains(&there), "{there}");
        let goal = page.made(VolumeMove::Press { by: -1 }).await;
        let ends = if near { to - 1 } else { there - 1 };
        assert_eq!(goal.raw, Some(ends), "{to}");
        settled().await;
        assert_eq!(volume(&stand), Some(ends), "{to}");
    }
}

/// Presses that wait to climb on from a write go on from the knob where that was turned meanwhile, which
/// ends the climb and not the presses.
#[tokio::test(start_paused = true)]
async fn presses_that_wait_for_a_climb_go_on_from_the_knob() {
    let (writer, stand) = at(94);
    stand.gate.forget_permits(1000);
    *stand.knob.lock().expect("the knob") = Some(40);
    let mut page = Page::new(&writer, "a");
    page.made(VolumeMove::Press { by: -10 }).await;
    page.made(VolumeMove::Press { by: 14 }).await;
    stand.gate.add_permits(1000);
    settled().await;
    assert_eq!(volume(&stand), Some(54));
}

/// Behind a raise that nothing confirms, what waits is written with it, by the last word of the device:
/// where that has said more by then, its session does not write it.
#[tokio::test(start_paused = true)]
async fn what_waits_behind_a_raise_in_doubt_goes_with_it() {
    let lower = VolumeMove::Level { raw: 65, shown: 70 };
    for (does, step) in [(VolumeMove::Press { by: 2 }, 72), (lower, 65)] {
        let (writer, stand) = at(60);
        let word = {
            let feed = stand.feed.borrow();
            let volume = feed.profile.as_deref().and_then(roles::volume);
            feed.words.get(&volume.expect("a volume").id).copied()
        };
        stand.gate.forget_permits(1000);
        stand
            .times_out
            .store(true, std::sync::atomic::Ordering::SeqCst);
        let mut page = Page::new(&writer, "a");
        page.made(VolumeMove::Press { by: 10 }).await;
        page.made(does).await;
        stand.gate.add_permits(2);
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert_eq!(volume_steps(&stand), [70, step]);
        let last = stand.look.lock().expect("the look").expect("a step");
        assert!(word.is_some() && last.word == word, "{does:?}: {last:?}");
        assert_eq!(last.counts, step == 72, "{does:?}");
    }
}

/// What the device says of the volume while a write is awaited counts before the answer to that write.
#[tokio::test(start_paused = true)]
async fn a_turn_before_the_answer_comes_first() {
    for _ in 0..20 {
        let (writer, stand) = at(60);
        stand.gate.forget_permits(1000);
        stand
            .times_out
            .store(true, std::sync::atomic::Ordering::SeqCst);
        *stand.before.lock().expect("the early knob") = Some(40);
        let mut page = Page::new(&writer, "a");
        page.made(VolumeMove::Press { by: 2 }).await;
        page.made(VolumeMove::Press { by: 2 }).await;
        tokio::time::sleep(Duration::from_secs(2)).await;
        stand.gate.add_permits(1000);
        settled().await;
        assert_eq!(volume(&stand), Some(42));
    }
}

/// A level touched above the one shown is meant as such, also where svolderd takes the volume higher. The
/// knob turned down before it goes out ends it.
#[tokio::test(start_paused = true)]
async fn a_level_above_the_one_shown_is_written_as_it_is() {
    for knob in [None, Some(30)] {
        let (writer, stand) = at(60);
        stand.gate.forget_permits(1000);
        *stand.knob.lock().expect("the knob") = knob;
        let mut page = Page::new(&writer, "a");
        page.made(VolumeMove::Press { by: 2 }).await;
        page.made(VolumeMove::Level { raw: 55, shown: 50 }).await;
        stand.gate.add_permits(1000);
        settled().await;
        assert_eq!(volume(&stand), knob.or(Some(55)));
        assert_eq!(missed(&writer, "a").is_some(), knob.is_some());
    }
}

/// Presses down that wait for the device to say where its volume stands are older than a level that
/// another front end asks for, and end with it.
#[tokio::test(start_paused = true)]
async fn a_level_from_another_front_end_is_newer_than_what_is_kept() {
    let (writer, stand) = unread(60);
    let mut page = Page::new(&writer, "a");
    page.made(VolumeMove::Press { by: -2 }).await;
    stand.gate.forget_permits(1000);
    let other = writer.submit(Origin::Socket, set("volume", "40"), Mode::Ordered);
    writer.view().await;
    turn(&stand, 60);
    stand.gate.add_permits(1000);
    other.await.expect("an answer");
    settled().await;
    assert_eq!(volume(&stand), Some(40));
}

/// A drag up that waits is none once the volume turns out to be lower than where it went on from.
#[tokio::test(start_paused = true)]
async fn a_drag_up_ends_where_the_knob_was_turned_down() {
    let (writer, stand) = at(60);
    stand.gate.forget_permits(1000);
    *stand.knob.lock().expect("the knob") = Some(30);
    let mut page = Page::new(&writer, "a");
    page.made(VolumeMove::Press { by: 1 }).await;
    page.made(VolumeMove::Hold { raw: 61 }).await;
    page.made(VolumeMove::Pull { raw: 70 }).await;
    stand.gate.add_permits(1000);
    settled().await;
    assert_eq!(volume(&stand), Some(30));
}

/// A raise that waited behind another goes out with the device's last word that is known, so that the
/// session does not write it over a knob turned since, by however little. The first step of a climb says
/// where it goes from as well: where nothing has confirmed the one before, the volume may stand where that
/// found it.
#[tokio::test(start_paused = true)]
async fn a_raise_that_waited_goes_on_from_what_is_confirmed_by_then() {
    use VolumeMove::{Hold, Level, Press, Pull};
    let hold = Hold { raw: 18 };
    let plays = [
        (vec![hold, Pull { raw: 22 }, Pull { raw: 27 }], 27),
        (vec![hold, Pull { raw: 22 }, Pull { raw: 98 }], 95),
        (vec![Press { by: 4 }, Level { raw: 98, shown: 22 }], 95),
    ];
    for (confirmed, from) in [(true, 22), (false, 18)] {
        for (does, step) in &plays {
            let (writer, stand) = at(18);
            stand.gate.forget_permits(1000);
            let lost = !confirmed;
            stand
                .times_out
                .store(lost, std::sync::atomic::Ordering::SeqCst);
            let mut page = Page::new(&writer, "a");
            for does in does {
                page.made(*does).await;
            }
            stand.gate.add_permits(1);
            tokio::time::sleep(Duration::from_millis(1)).await;
            stand.gate.add_permits(1);
            tokio::time::sleep(Duration::from_millis(1)).await;
            assert_eq!(volume_steps(&stand)[..2], [22, *step], "{does:?}");
            let last = stand.look.lock().expect("the look").expect("a step");
            let climbs = (*step == 95).then_some(Basis::Climb { from });
            assert_eq!(last.basis, climbs, "{does:?}");
            assert!(last.word.is_some(), "{does:?}");
        }
    }
}

/// The late echo of a step before a lowering is no other hand's: the lowering, which nothing confirms,
/// goes out again.
#[tokio::test(start_paused = true)]
async fn a_late_echo_does_not_stand_for_the_lowering_after_it() {
    let (writer, stand) = at(12);
    stand.gate.forget_permits(1000);
    let lost = || {
        stand
            .times_out
            .store(true, std::sync::atomic::Ordering::SeqCst);
    };
    lost();
    let mut page = Page::new(&writer, "a");
    page.made(VolumeMove::Level { raw: 90, shown: 12 }).await;
    page.made(VolumeMove::Press { by: -4 }).await;
    stand.gate.add_permits(1);
    tokio::time::sleep(Duration::from_millis(10)).await;
    turn(&stand, 90);
    lost();
    stand.gate.add_permits(1000);
    tokio::time::sleep(Duration::from_secs(2)).await;
    turn(&stand, 90);
    settled().await;
    assert_eq!(volume_steps(&stand), [90, 8, 8]);
    assert_eq!(volume(&stand), Some(8));
}

/// A level from another front end that took the place of a lowering and lands on the next link is the
/// newer of the two.
#[tokio::test(start_paused = true)]
async fn a_lowering_taken_over_is_over_once_the_other_lands() {
    let (writer, stand) = at(60);
    stand.gate.forget_permits(1000);
    let mut page = Page::new(&writer, "a");
    page.made(VolumeMove::Press { by: 2 }).await;
    page.made(VolumeMove::Press { by: -5 }).await;
    let other = writer.submit(Origin::Socket, set("volume", "70"), Mode::Ordered);
    writer.view().await;
    cut(&stand);
    join(&stand);
    turn(&stand, 60);
    stand.gate.add_permits(1000);
    other.await.expect("an answer");
    settled().await;
    assert_eq!(volume(&stand), Some(70));
}

/// The pages whose raise a climb is are told where the link breaks under it, each of them: a press on a
/// climb goes on with that. Where a hand has turned the knob since, or the climb is through, they are not.
#[tokio::test(start_paused = true)]
async fn a_climb_that_ends_with_the_link_is_told() {
    for (before_the_cut, told) in [("a press", true), ("a turn", false), ("the end", false)] {
        let (writer, stand) = at(100);
        let mut pages = [Page::new(&writer, "a"), Page::new(&writer, "b")];
        pages[0].made(VolumeMove::Press { by: 5 }).await;
        // Between two steps of the climb: a step's echo in the same moment would hide the turn.
        tokio::time::sleep(CLIMB_TICK * 3 / 2).await;
        match before_the_cut {
            "a press" => drop(pages[1].made(VolumeMove::Press { by: 1 }).await),
            "a turn" => turn(&stand, 90),
            _ => settled().await,
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
        cut(&stand);
        tokio::time::sleep(Duration::from_millis(100)).await;
        let words = missed(&writer, "a").map(|on| on.1);
        let said = words.is_some_and(|why| why.contains("not connected"));
        assert_eq!(said, told, "{before_the_cut}");
        let other = missed(&writer, "b").is_some();
        assert_eq!(other, told, "{before_the_cut}");
    }
}

/// So are they of a step of the climb that nothing confirms, which ends it.
#[tokio::test(start_paused = true)]
async fn a_climb_that_ends_unconfirmed_is_told() {
    let (writer, stand) = at(100);
    let mut page = Page::new(&writer, "a");
    page.made(VolumeMove::Press { by: 5 }).await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    let reached = volume(&stand).expect("a volume");
    assert!((101..105).contains(&reached), "{reached}");
    stand
        .times_out
        .store(true, std::sync::atomic::Ordering::SeqCst);
    settled().await;
    let (number, why) = missed(&writer, "a").expect("it was told");
    assert_eq!((number, why.contains("not confirmed")), (1, true), "{why}");
}

/// So are they where it ends for anything else that is no hand on the volume: the device is muted, by its
/// own button or by another front end, or it turns out to be another one. That holds from the climb's
/// first step on.
#[tokio::test(start_paused = true)]
async fn a_climb_that_ends_with_the_sound_is_told() {
    for ends in ["a button", "a mute", "a profile"] {
        for first in [true, false] {
            let (writer, stand) = at(100);
            let mut page = Page::new(&writer, "a");
            if first {
                // The first step is on its way to the device.
                stand.gate.forget_permits(1000);
            }
            page.made(VolumeMove::Press { by: 5 }).await;
            tokio::time::sleep(CLIMB_TICK * 3 / 2).await;
            match ends {
                "a button" => {
                    let profile = stand.feed.borrow().profile.clone().expect("a profile");
                    let m = svolder_profiles::intent(&profile, "mute", "on").expect("a mute");
                    publish_all(&stand.feed, [Message::status(m.id, m.value)].into_iter());
                }
                "a mute" => drop(writer.submit(Origin::Mqtt, set("mute", "on"), Mode::Ordered)),
                _ => stand.feed.send_modify(|feed| {
                    let mut other = feed.profile.as_deref().expect("a profile").clone();
                    other.name.push_str(" of another revision");
                    feed.profile = Some(Arc::new(other));
                }),
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
            stand.gate.add_permits(1000);
            settled().await;
            assert!(volume(&stand) < Some(105), "{ends} {first}");
            let told = missed(&writer, "a").map(|on| on.0);
            assert_eq!(told, Some(1), "{ends} {first}");
        }
    }
}

/// To be told changes nothing in where the volume goes: a pointer on its way up as the sound ends does
/// not have the volume any more, and no later move of it brings the volume further up.
#[tokio::test(start_paused = true)]
async fn a_pointer_whose_climb_ends_with_the_sound_raises_nothing_after() {
    for first in [true, false] {
        let (writer, stand) = at(100);
        let mut page = Page::new(&writer, "a");
        page.made(VolumeMove::Hold { raw: 100 }).await;
        if first {
            stand.gate.forget_permits(1000);
        }
        page.made(VolumeMove::Pull { raw: 110 }).await;
        tokio::time::sleep(CLIMB_TICK * 3 / 2).await;
        for mute in ["on", "off"] {
            let profile = stand.feed.borrow().profile.clone().expect("a profile");
            let m = svolder_profiles::intent(&profile, "mute", mute).expect("a mute");
            publish_all(&stand.feed, [Message::status(m.id, m.value)].into_iter());
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        stand.gate.add_permits(1000);
        tokio::time::sleep(Duration::from_millis(100)).await;
        let stood = volume(&stand);
        assert!(stood < Some(110), "{first}: {stood:?}");
        page.made(VolumeMove::Pull { raw: 112 }).await;
        settled().await;
        assert_eq!(volume(&stand), stood, "{first}");
    }
}

/// Whether no step above three quarters of the range is more than one above the step before it.
fn climbs(steps: &[i64]) -> bool {
    steps.windows(2).all(|w| w[1] <= 95 || w[1] <= w[0] + 1)
}

/// Raises that come between the echo of the write before them and its answer go on from that write,
/// whether it was a climb's first step or ends at three quarters of the range itself.
#[tokio::test(start_paused = true)]
async fn a_raise_between_an_echo_and_its_answer_climbs_on() {
    use VolumeMove::{Hold, Level, Press, Pull};
    let plays = [
        (
            13,
            vec![Level {
                raw: 123,
                shown: 13,
            }],
            Press { by: 1 },
            124,
        ),
        (94, vec![Press { by: 1 }], Press { by: 1 }, 96),
        (
            60,
            vec![Hold { raw: 60 }, Pull { raw: 98 }],
            Pull { raw: 101 },
            101,
        ),
        (
            5,
            vec![Press { by: 7 }],
            Level {
                raw: 100,
                shown: 12,
            },
            100,
        ),
    ];
    for (level, first, then, end) in plays {
        let (writer, stand) = at(level);
        stand.answers.forget_permits(1000);
        let mut page = Page::new(&writer, "a");
        for does in first {
            page.made(does).await;
        }
        tokio::time::sleep(Duration::from_millis(1)).await;
        assert_ne!(volume(&stand), Some(level), "the echo is read");
        page.made(then).await;
        tokio::time::sleep(Duration::from_millis(1)).await;
        stand.answers.add_permits(1000);
        settled().await;
        assert_eq!(volume(&stand), Some(end), "from {level}");
        assert_eq!(writer.goal().borrow().raw, Some(end), "from {level}");
        assert_eq!(missed(&writer, "a"), None, "from {level}");
        let steps = volume_steps(&stand);
        assert!(climbs(&steps), "{steps:?}");
    }
}

/// Where the first step of a climb was lost, a raise that comes meanwhile, or once that is known, writes no
/// step that the device may not jump to from where it still stands.
#[tokio::test(start_paused = true)]
async fn a_raise_behind_a_lost_first_step_does_not_jump() {
    let (writer, stand) = at(13);
    stand.gate.forget_permits(1000);
    stand
        .times_out
        .store(true, std::sync::atomic::Ordering::SeqCst);
    let mut page = Page::new(&writer, "a");
    page.made(VolumeMove::Level {
        raw: 123,
        shown: 13,
    })
    .await;
    page.made(VolumeMove::Press { by: 1 }).await;
    stand.gate.add_permits(1);
    tokio::time::sleep(Duration::from_millis(100)).await;
    page.made(VolumeMove::Press { by: 1 }).await;
    assert_eq!(volume(&stand), Some(13), "nothing was heard of the step");
    stand.gate.add_permits(1000);
    settled().await;
    let steps = volume_steps(&stand);
    assert_eq!(steps[..2], [95, 95], "it is written again: {steps:?}");
    assert!(climbs(&steps), "{steps:?}");
    assert_eq!(volume(&stand), Some(125));

    for does in [
        VolumeMove::Level { raw: 97, shown: 95 },
        VolumeMove::Press { by: 84 },
    ] {
        let (writer, stand) = at(13);
        stand
            .times_out
            .store(true, std::sync::atomic::Ordering::SeqCst);
        let mut page = Page::new(&writer, "a");
        page.made(VolumeMove::Level { raw: 96, shown: 13 }).await;
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert_eq!((volume(&stand), volume_steps(&stand)), (Some(13), vec![95]));
        page.made(does).await;
        settled().await;
        let steps = volume_steps(&stand);
        assert_eq!(steps[..2], [95, 95], "{does:?}: {steps:?}");
        assert!(climbs(&steps), "{does:?}: {steps:?}");
    }
}

/// The knob has the last word between an echo and its answer: turned before the echo, no step follows the
/// one that was on its way; turned after it, to whatever step, the volume stays there.
#[tokio::test(start_paused = true)]
async fn a_knob_turned_between_an_echo_and_its_answer_ends_the_raise() {
    for (early, late) in [
        (Some(5), None),
        (Some(40), None),
        (None, Some(5)),
        (None, Some(13)),
        (None, Some(40)),
        (None, Some(94)),
        (None, Some(110)),
    ] {
        let (writer, stand) = at(13);
        *stand.before.lock().expect("the early knob") = early;
        stand.answers.forget_permits(1000);
        let mut page = Page::new(&writer, "a");
        page.made(VolumeMove::Level {
            raw: 123,
            shown: 13,
        })
        .await;
        tokio::time::sleep(Duration::from_millis(1)).await;
        assert_eq!(volume(&stand), Some(95), "the echo is read");
        page.made(VolumeMove::Press { by: 1 }).await;
        if let Some(raw) = late {
            turn(&stand, raw);
        }
        tokio::time::sleep(Duration::from_millis(1)).await;
        stand.answers.add_permits(1000);
        settled().await;
        assert_eq!(volume_steps(&stand), [95], "{early:?} {late:?}");
        assert_eq!(volume(&stand), late.or(Some(95)), "{early:?} {late:?}");
    }
}

/// A press up that takes one down back which waits, for the link or for the device's first word, gets no
/// further than its cap, wherever the volume was before.
#[tokio::test(start_paused = true)]
async fn the_cap_holds_for_a_press_that_takes_one_back() {
    for linked in [true, false] {
        let (writer, stand) = if linked { unread(70) } else { at(70) };
        if !linked {
            cut(&stand);
        }
        let page = Page::new(&writer, "a");
        for (n, by) in [(1, -1), (2, 1)] {
            let does = VolumeMove::Press { by };
            let taken = page.post(&[VolumeGesture { n, does }], 60).await;
            let goal = taken.expect("an answer").goal.raw;
            assert!(goal <= Some(60), "{linked} {by}: {goal:?}");
        }
        if !linked {
            join(&stand);
        }
        turn(&stand, 70);
        settled().await;
        assert_eq!(volume(&stand), Some(60), "{linked}");
    }
}

/// A press up after a lowering that never got to the device is owed with it: once the link is back the
/// volume comes down to the level the press asked for, and is never above where it stood.
#[tokio::test(start_paused = true)]
async fn a_press_up_after_a_lowering_leaves_the_rest_of_it_owed() {
    for other in [false, true] {
        let (writer, stand) = at(40);
        stand.gate.forget_permits(1000);
        let (mut page, mut second) = (Page::new(&writer, "a"), Page::new(&writer, "b"));
        page.made(VolumeMove::Level { raw: 20, shown: 40 }).await;
        let up = VolumeMove::Press { by: 5 };
        let goal = match other {
            true => second.made(up).await,
            false => page.made(up).await,
        };
        assert_eq!(goal.raw, Some(25));
        cut(&stand);
        stand.gate.add_permits(1000);
        tokio::time::sleep(Duration::from_millis(500)).await;
        join(&stand);
        turn(&stand, 40);
        settled().await;
        assert_eq!(volume(&stand), Some(25), "{:?}", volume_steps(&stand));
        assert!(volume_steps(&stand).iter().all(|step| *step <= 25));
    }
}

/// A drag up that takes the place of presses that wait, or waits behind steps down, goes on from what
/// comes before it in the line. The knob turned below that is a hand's, and stays.
#[tokio::test(start_paused = true)]
async fn a_drag_up_goes_on_from_what_comes_before_it_in_the_line() {
    let later = Duration::from_millis(100);
    for (knob, ends) in [(None, 18), (Some(2), 2)] {
        let (writer, stand) = at(76);
        stand.gate.forget_permits(1000);
        let mut others = vec![writer.step(Origin::Mqtt, "volume".into(), false, 127)];
        writer.view().await;
        drop(writer.submit(Origin::Socket, set("volume", "4"), Mode::Ordered));
        others.push(writer.step(Origin::Mqtt, "volume".into(), true, 127));
        let mut page = Page::new(&writer, "a");
        page.made(VolumeMove::Press { by: 1 }).await;
        page.made(VolumeMove::Hold { raw: 6 }).await;
        page.made(VolumeMove::Pull { raw: 13 }).await;
        assert_eq!(page.made(VolumeMove::Pull { raw: 18 }).await.raw, Some(18));
        stand.gate.add_permits(1);
        tokio::time::sleep(later).await;
        *stand.knob.lock().unwrap() = knob;
        stand.gate.add_permits(1000);
        settled().await;
        assert_eq!(volume(&stand), Some(ends), "{:?}", volume_steps(&stand));
        assert_eq!(missed(&writer, "a").is_some(), knob.is_some());
    }

    let (writer, stand) = at(79);
    stand.gate.forget_permits(1000);
    let down = |step| Command::Set {
        key: "volume".into(),
        value: "down".into(),
        step,
        no_wait: false,
    };
    let mut others = Vec::new();
    for by in [3, 2] {
        others.push(writer.submit(Origin::Socket, down(by), Mode::Ordered));
        writer.view().await;
    }
    let mut page = Page::new(&writer, "a");
    page.made(VolumeMove::Hold { raw: 74 }).await;
    page.made(VolumeMove::Pull { raw: 78 }).await;
    page.made(VolumeMove::Pull { raw: 80 }).await;
    stand
        .times_out
        .store(true, std::sync::atomic::Ordering::SeqCst);
    stand.gate.add_permits(1000);
    settled().await;
    assert_eq!(volume(&stand), Some(80), "{:?}", volume_steps(&stand));
    assert_eq!(missed(&writer, "a"), None);
}

/// How another front end's write ends in [`a_lowering_that_a_write_had_met_is_owed_where_that_is_lost`].
#[derive(Debug, Clone, Copy, PartialEq)]
enum Meets {
    /// The device takes it.
    Lands,
    /// The link is lost before it is out, or before its echo.
    Breaks,
    /// Nothing confirms it.
    TimesOut,
    /// The device says no.
    Refused,
    /// The link is lost, and stays away.
    StaysAway,
}

/// A page's lowering to a level that another front end's write goes below already hangs on that write:
/// it is done with it, and where that is lost it is written itself, or told as not done. So is a stop
/// in the middle of a way up, and a pointer that goes down.
#[tokio::test(start_paused = true)]
async fn a_lowering_that_a_write_had_met_is_owed_where_that_is_lost() {
    use std::sync::atomic::Ordering::SeqCst;
    let later = Duration::from_millis(100);
    let down = VolumeMove::Level { raw: 30, shown: 60 };
    let most = VolumeMove::Most { raw: 30 };
    let pull = [VolumeMove::Hold { raw: 60 }, VolumeMove::Pull { raw: 30 }];
    let same = [VolumeMove::Hold { raw: 60 }, VolumeMove::Pull { raw: 20 }];
    // The first write goes up for the stop, whose level is the one that is read as it is made.
    let hands: [(&[VolumeMove], &str, i64); 5] = [
        (&[down], "58", 30),
        (&[most], "58", 30),
        (&pull, "58", 30),
        (&same, "58", 20),
        (&[VolumeMove::Stop], "80", 60),
    ];
    for (does, first, owed) in hands {
        for meets in [
            Meets::Lands,
            Meets::Breaks,
            Meets::TimesOut,
            Meets::Refused,
            Meets::StaysAway,
        ] {
            let case = format!("{does:?} {meets:?}");
            let (writer, stand) = at(60);
            stand.gate.forget_permits(1000);
            let mut others = Vec::new();
            for raw in [first, "20"] {
                others.push(writer.submit(Origin::Socket, set("volume", raw), Mode::Ordered));
                tokio::time::sleep(Duration::from_millis(1)).await;
            }
            let mut page = Page::new(&writer, "a");
            for does in does {
                assert_eq!(page.made(*does).await.raw, Some(20), "{case}");
            }
            let breaks = matches!(meets, Meets::Breaks | Meets::StaysAway);
            if breaks {
                cut(&stand);
                stand.times_out.store(true, SeqCst);
            }
            stand.gate.add_permits(1);
            tokio::time::sleep(later).await;
            let reads = volume(&stand).expect("a reading");
            match meets {
                Meets::Lands => {}
                Meets::Refused => stand.refuses.lock().unwrap().push("volume".into()),
                _ => stand.times_out.store(true, SeqCst),
            }
            stand.gate.add_permits(1);
            tokio::time::sleep(later).await;
            stand.refuses.lock().unwrap().clear();
            stand.times_out.store(false, SeqCst);
            stand.gate.add_permits(1000);
            match meets {
                Meets::Breaks => {
                    join(&stand);
                    turn(&stand, reads);
                }
                Meets::TimesOut => turn(&stand, reads),
                _ => {}
            }
            settled().await;
            let told = missed(&writer, "a").is_some();
            let ends = volume(&stand).expect("a reading");
            match meets {
                Meets::Lands => assert_eq!((ends, told), (20, false), "{case}"),
                Meets::Breaks | Meets::TimesOut => {
                    // The other's level may have arrived, and is not to be raised then.
                    assert!(
                        (20..=owed).contains(&ends) && !told,
                        "{case}: {ends} {told}"
                    );
                }
                Meets::Refused | Meets::StaysAway => assert!(told, "{case}: {ends}"),
            }
            writer.view().await;
            assert_eq!(writer.goal().borrow().raw, Some(ends), "{case}");
        }
    }
}

/// A newer level of another front end's, or the knob, is the last word over such a lowering: nothing
/// brings the volume down from there.
#[tokio::test(start_paused = true)]
async fn a_lowering_that_a_write_had_met_is_over_with_a_newer_level() {
    let (writer, stand) = at(60);
    stand.gate.forget_permits(1000);
    let mut others = Vec::new();
    for raw in ["58", "20"] {
        others.push(writer.submit(Origin::Socket, set("volume", raw), Mode::Ordered));
        tokio::time::sleep(Duration::from_millis(1)).await;
    }
    let mut page = Page::new(&writer, "a");
    page.made(VolumeMove::Most { raw: 30 }).await;
    others.push(writer.submit(Origin::Socket, set("volume", "50"), Mode::Ordered));
    writer.view().await;
    stand.gate.add_permits(1000);
    settled().await;
    assert_eq!((volume(&stand), missed(&writer, "a")), (Some(50), None));
    turn(&stand, 55);
    settled().await;
    assert_eq!((volume(&stand), missed(&writer, "a")), (Some(55), None));
}

/// Where nobody waits for that write, nothing is said while its echo may still come. Where none does, the
/// lowering is carried out itself or told as not done.
#[tokio::test(start_paused = true)]
async fn a_lowering_that_hangs_on_an_echo_is_not_told_as_failed_before_that_may_come() {
    let does = [
        &[VolumeMove::Most { raw: 30 }][..],
        &[VolumeMove::Level { raw: 30, shown: 60 }],
        &[VolumeMove::Hold { raw: 60 }, VolumeMove::Pull { raw: 30 }],
    ];
    for does in does {
        for (comes, sent) in [(true, true), (true, false), (false, true), (false, false)] {
            let (writer, stand) = stand_in_acking("gungnir2-v2", &[("volume", 60), ("mute", 0)]);
            if !sent {
                stand.gate.forget_permits(1000);
            }
            drop(writer.submit(Origin::Socket, no_wait("volume", "20"), Mode::Ordered));
            tokio::time::sleep(Duration::from_millis(10)).await;
            let mut page = Page::new(&writer, "a");
            for does in does {
                page.made(*does).await;
            }
            stand.gate.add_permits(1000);
            tokio::time::sleep(Duration::from_millis(50)).await;
            assert_eq!(missed(&writer, "a"), None, "{does:?} {comes} {sent}");
            if comes {
                show(&stand);
            }
            settled().await;
            let told = missed(&writer, "a").is_some();
            let ends = volume(&stand).expect("a reading");
            assert!(ends <= 30 || told, "{does:?} {comes} {sent}: {ends}");
            assert!(!(comes && told), "{does:?} {sent}");
        }
    }
}

/// A raise counted again from a lower level that nothing confirms leaves the goal where the device
/// last said the volume stands, though it said so before the write was answered.
#[tokio::test(start_paused = true)]
async fn the_goal_is_where_the_volume_was_last_reported_once_a_raise_is_given_up() {
    let later = Duration::from_millis(100);
    let (writer, stand) = at(46);
    stand.gate.forget_permits(1000);
    let mut page = Page::new(&writer, "a");
    page.made(VolumeMove::Press { by: 3 }).await;
    tokio::time::sleep(later).await;
    // The knob goes by the very step that was handed over, and on down.
    for raw in [49, 0] {
        turn(&stand, raw);
        tokio::time::sleep(later).await;
    }
    stand.feed.send_modify(|feed| {
        let profile = feed.profile.as_ref().expect("a profile");
        let id = profile.control_by_key("volume").expect("a volume").id;
        feed.recounted.insert(id, (49, 3));
    });
    tokio::time::sleep(later).await;
    stand
        .times_out
        .store(true, std::sync::atomic::Ordering::SeqCst);
    stand.gate.add_permits(1000);
    settled().await;
    assert_eq!(volume(&stand), Some(0));
    assert_eq!(writer.goal().borrow().raw, Some(0));
    assert!(missed(&writer, "a").is_some());
}

/// The words of a device that says its volume while a lowering's write is awaited are no word of that:
/// where the volume reads as before it is written again, where a hand has turned it up the page is told,
/// and at or below the level asked for it is done. A lowering made since that write went out may be newer
/// than the hand's turn: it is written.
#[tokio::test(start_paused = true)]
async fn a_lowering_whose_write_is_lost_is_owed_whatever_the_device_says_meanwhile() {
    let later = Duration::from_millis(300);
    let level = [VolumeMove::Level { raw: 20, shown: 70 }];
    let press = [VolumeMove::Press { by: -50 }];
    let pull = [VolumeMove::Hold { raw: 70 }, VolumeMove::Pull { raw: 20 }];
    let left = [VolumeMove::Press { by: -50 }, VolumeMove::Most { raw: 20 }];
    for does in [&level[..], &press, &pull, &left] {
        for (reads, ends, told) in [
            (70, 20, false),
            (71, 71, true),
            (20, 20, false),
            (9, 9, false),
        ] {
            let case = format!("{does:?} {reads}");
            let (ends, told) = match does == left && told {
                true => (20, false),
                false => (ends, told),
            };
            let (writer, stand) = at(70);
            stand.gate.forget_permits(1000);
            stand
                .times_out
                .store(true, std::sync::atomic::Ordering::SeqCst);
            let mut page = Page::new(&writer, "a");
            for does in does {
                page.made(*does).await;
            }
            tokio::time::sleep(later).await;
            turn(&stand, reads);
            tokio::time::sleep(ECHO_WAIT).await;
            stand.gate.add_permits(1000);
            tokio::time::sleep(later).await;
            // What it says as it is asked again.
            let reads = volume(&stand).expect("a reading");
            turn(&stand, reads);
            settled().await;
            assert_eq!(volume(&stand), Some(ends), "{case}");
            assert_eq!(writer.goal().borrow().raw, Some(ends), "{case}");
            assert_eq!(missed(&writer, "a").is_some(), told, "{case}");
        }
    }
}

/// A raise is not written again so: the device has said since where the volume stands.
#[tokio::test(start_paused = true)]
async fn a_raise_whose_write_is_lost_is_not_written_again() {
    let (writer, stand) = at(70);
    stand.gate.forget_permits(1000);
    stand
        .times_out
        .store(true, std::sync::atomic::Ordering::SeqCst);
    let mut page = Page::new(&writer, "a");
    page.made(VolumeMove::Press { by: 3 }).await;
    turn(&stand, 70);
    tokio::time::sleep(Duration::from_millis(300)).await;
    stand.gate.add_permits(1000);
    for _ in 0..3 {
        tokio::time::sleep(Duration::from_secs(1)).await;
        turn(&stand, 70);
    }
    settled().await;
    assert_eq!(volume_steps(&stand), [73]);
    assert_eq!(volume(&stand), Some(70));
}

/// Where the write of a lowering is lost and so is the newer one behind it, whosever that is, the lowering
/// is still asked for: written again, or told. A newer one that the device takes is the last word.
#[tokio::test(start_paused = true)]
async fn a_lowering_lives_on_with_the_newer_write_behind_it() {
    use std::sync::atomic::Ordering::SeqCst;
    let later = Duration::from_millis(300);
    for newer in ["a page", "its own", "a level", "a lower level", "a press"] {
        for (lost, again) in [(true, true), (true, false), (false, false)] {
            let case = format!("{newer} {lost} {again}");
            let (writer, stand) = at(60);
            stand.gate.forget_permits(1000);
            let mut page = Page::new(&writer, "a");
            let mut other = Page::new(&writer, "b");
            page.made(VolumeMove::Level { raw: 20, shown: 60 }).await;
            tokio::time::sleep(later).await;
            let mqtt = |raw| writer.submit(Origin::Mqtt, set("volume", raw), Mode::Latest);
            let mut others = Vec::new();
            let to = match newer {
                "a page" => {
                    other.made(VolumeMove::Press { by: 1 }).await;
                    21
                }
                "its own" => {
                    page.made(VolumeMove::Press { by: 1 }).await;
                    21
                }
                "a level" => {
                    others.push(mqtt("50"));
                    50
                }
                "a lower level" => {
                    others.push(mqtt("12"));
                    12
                }
                _ => {
                    let press = writer.press(Origin::Mqtt, "volume".into(), 21, 1, Mode::Latest);
                    drop(press);
                    21
                }
            };
            writer.view().await;
            stand.times_out.store(true, SeqCst);
            stand.gate.add_permits(1);
            tokio::time::sleep(later).await;
            if again {
                turn(&stand, 60);
            }
            stand.times_out.store(lost, SeqCst);
            stand.gate.add_permits(1);
            tokio::time::sleep(later).await;
            stand.times_out.store(false, SeqCst);
            stand.gate.add_permits(1000);
            if lost {
                turn(&stand, 60);
            }
            settled().await;
            let ends = volume(&stand).expect("a reading");
            let told = missed(&writer, "a").is_some();
            match lost {
                true => assert!(ends <= to.max(20) || told, "{case}: {ends}"),
                false => assert_eq!((ends, told), (to, false), "{case}"),
            }
            writer.view().await;
            assert_eq!(writer.goal().borrow().raw, Some(ends), "{case}");
        }
    }
}

/// So is one that never went out, where another front end's level that took its place in the line is lost.
#[tokio::test(start_paused = true)]
async fn a_lowering_is_owed_where_what_took_its_place_is_lost() {
    use std::sync::atomic::Ordering::SeqCst;
    let later = Duration::from_millis(100);
    for (raw, lost) in [("50", true), ("50", false), ("12", true), ("12", false)] {
        let (writer, stand) = at(60);
        stand.gate.forget_permits(1000);
        let first = writer.submit(Origin::Socket, set("volume", "61"), Mode::Ordered);
        tokio::time::sleep(later).await;
        let mut page = Page::new(&writer, "a");
        page.made(VolumeMove::Level { raw: 20, shown: 60 }).await;
        let newer = writer.submit(Origin::Mqtt, set("volume", raw), Mode::Latest);
        writer.view().await;
        stand.gate.add_permits(1);
        first.await.expect("an answer");
        stand.times_out.store(lost, SeqCst);
        stand.gate.add_permits(1);
        newer.await.expect("an answer");
        stand.times_out.store(false, SeqCst);
        stand.gate.add_permits(1000);
        tokio::time::sleep(later).await;
        if lost {
            turn(&stand, 61);
        }
        settled().await;
        let ends = volume(&stand).expect("a reading");
        let told = missed(&writer, "a").is_some();
        match lost {
            true => assert!(ends <= 50 || told, "{raw}: {ends}"),
            false => assert_eq!((ends.to_string().as_str(), told), (raw, false)),
        }
    }
}

/// A lowering that waits for the device's first word has it asked for that, made with the link up or while
/// it was away, and however lately it was asked on the link before: a device that stands lower is not
/// raised to it.
#[tokio::test(start_paused = true)]
async fn a_lowering_that_waits_for_the_first_word_asks_for_it() {
    let level = [VolumeMove::Level { raw: 30, shown: 60 }];
    let pull = [VolumeMove::Hold { raw: 60 }, VolumeMove::Pull { raw: 30 }];
    for does in [&level[..], &pull] {
        for away in [false, true] {
            for asked in [false, true] {
                let case = format!("{does:?} {away} {asked}");
                let (writer, stand) = at(60);
                if asked {
                    let lost = std::sync::atomic::Ordering::SeqCst;
                    stand.times_out.store(true, lost);
                    drop(writer.submit(Origin::Socket, set("volume", "58"), Mode::Ordered));
                    tokio::time::sleep(Duration::from_millis(10)).await;
                    assert!(log(&stand).contains(&"ask again".to_string()), "{case}");
                }
                cut(&stand);
                if !away {
                    join(&stand);
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
                stand.log.lock().unwrap().clear();
                let mut page = Page::new(&writer, "a");
                for does in does {
                    page.made(*does).await;
                }
                if away {
                    tokio::time::sleep(Duration::from_millis(500)).await;
                    join(&stand);
                }
                tokio::time::sleep(Duration::from_millis(100)).await;
                if log(&stand).contains(&"ask again".to_string()) {
                    turn(&stand, 5);
                }
                settled().await;
                assert_eq!(volume(&stand), Some(5), "{case}");
                assert_eq!(volume_steps(&stand), Vec::<i64>::new(), "{case}");
                assert_eq!(missed(&writer, "a"), None, "{case}");
            }
        }
    }
}

/// A lower level of another front end's that was replaced in the line, and so never went out, takes
/// nothing down with it that is owed. The one that did go out does, though it is lost.
#[tokio::test(start_paused = true)]
async fn only_a_lower_level_that_went_out_is_owed_with_the_lowering_before() {
    use std::sync::atomic::Ordering::SeqCst;
    let (writer, stand) = at(60);
    stand.gate.forget_permits(1000);
    let mut page = Page::new(&writer, "a");
    page.made(VolumeMove::Level { raw: 40, shown: 60 }).await;
    let gone = writer.submit(Origin::Mqtt, set("volume", "10"), Mode::Latest);
    let last = writer.submit(Origin::Mqtt, set("volume", "30"), Mode::Latest);
    writer.view().await;
    for _ in 0..2 {
        stand.times_out.store(true, SeqCst);
        stand.gate.add_permits(1);
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    gone.await.expect("an answer");
    last.await.expect("an answer");
    stand.gate.add_permits(1000);
    turn(&stand, 60);
    settled().await;
    assert_eq!((volume(&stand), missed(&writer, "a")), (Some(30), None));
}

/// A lower level behind presses up that are on their way or wait is owed, as any lower one is: where the
/// link is lost before it is out, it is written on the next.
#[tokio::test(start_paused = true)]
async fn a_lowering_behind_presses_up_is_carried_out_on_the_next_link() {
    for does in [
        VolumeMove::Level { raw: 27, shown: 65 },
        VolumeMove::Most { raw: 27 },
    ] {
        let (writer, stand) = at(55);
        stand.gate.forget_permits(1000);
        let mut page = Page::new(&writer, "a");
        page.made(VolumeMove::Level { raw: 65, shown: 55 }).await;
        page.made(VolumeMove::Press { by: 3 }).await;
        page.made(does).await;
        cut(&stand);
        stand.gate.add_permits(1000);
        tokio::time::sleep(Duration::from_millis(500)).await;
        join(&stand);
        turn(&stand, 65);
        settled().await;
        assert_eq!(volume(&stand), Some(27), "{does:?}");
    }
}

/// A press down that is counted from a lowering still owed goes down from where a hand has turned the
/// volume by the time it is written, below that lowering.
#[tokio::test(start_paused = true)]
async fn a_press_down_on_what_is_owed_goes_down_from_a_lower_turn() {
    use std::sync::atomic::Ordering::SeqCst;
    let (writer, stand) = at(71);
    stand.gate.forget_permits(1000);
    let (mut page, mut other) = (Page::new(&writer, "a"), Page::new(&writer, "b"));
    page.made(VolumeMove::Level { raw: 65, shown: 71 }).await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    other.made(VolumeMove::Press { by: -1 }).await;
    stand.times_out.store(true, SeqCst);
    turn(&stand, 43);
    stand.gate.add_permits(1);
    tokio::time::sleep(Duration::from_millis(10)).await;
    stand.times_out.store(false, SeqCst);
    stand.gate.add_permits(1000);
    settled().await;
    assert_eq!(volume(&stand), Some(42));
}

/// Presses up on a device that a hand has turned higher than they come to meanwhile are written once, and
/// owe nothing.
#[tokio::test(start_paused = true)]
async fn presses_up_behind_a_higher_turn_owe_nothing() {
    let (writer, stand) = at(50);
    stand.gate.forget_permits(1000);
    let first = writer.submit(Origin::Socket, set("volume", "52"), Mode::Ordered);
    writer.view().await;
    turn(&stand, 60);
    let mut page = Page::new(&writer, "a");
    page.made(VolumeMove::Press { by: 3 }).await;
    stand.gate.add_permits(1000);
    first.await.expect("an answer");
    settled().await;
    let ends = volume(&stand).expect("a reading");
    writer.view().await;
    assert_eq!(writer.goal().borrow().raw, Some(ends));
    assert_eq!(missed(&writer, "a"), None);
}
