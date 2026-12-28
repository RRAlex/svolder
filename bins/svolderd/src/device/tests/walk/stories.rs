// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Orders of asks, presses, mutes, turns of the knob, other sessions and lost links that nobody thought
//! of, told to a device that takes its time. The judge knows what was asked and when, how each ask was
//! answered, and where the device was at every moment; nothing of what svolder read or wrote.
//!
//! - The volume rises to no level that was not asked for, or that something quieter has taken the place
//!   of for longer than the device may take to hear it.
//! - The last level asked for is where it ends, unless that ask was answered as not done.
//! - A step after a turn of the knob goes from the level that was left.
//! - A mute is there soon, and stays.
//! - Every ask is answered, and as one that went wrong only where something did.
//! - Where only reports are lost, however long, the device ends no louder than the last ask, a mute asked
//!   for last holds, and a level that was said to hold is where it ends.
//! - Svolder writes no level above where the volume stands, unless it was asked for that one since the
//!   last lower level, whoever set that.

use super::*;

/// How many stories each kind is told.
const RUNS: u64 = 40;

/// How many steps the volume may get past a lowering that the device missed on the way up, where the way
/// there and back takes long.
const OVER: i64 = 5;

/// How much later than the others a report may come, in ms.
const LATE: u64 = 450;

/// Numbers that are the same each run.
struct Dice(u64);

impl Dice {
    fn below(&mut self, most: u64) -> u64 {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (self.0 >> 33) % most
    }

    fn one_in(&mut self, most: u64) -> bool {
        self.below(most) == 0
    }

    fn of<T: Copy>(&mut self, all: &[T]) -> T {
        all[self.below(all.len() as u64) as usize]
    }
}

/// What a story is told with.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Kind {
    /// Everything is asked of svolder.
    OneHand,
    /// The knob is turned and the mute switched on the remote as well.
    Knob,
    /// Another session asks for levels as well.
    Elsewhere,
    /// The link is lost now and then.
    Cut,
    /// Levels above three quarters of the range are asked for, which a front end climbs to.
    Loud,
    /// Reports are lost for a while.
    Lossy,
    /// Reports are lost for one to seven seconds in a row, again and again.
    Gaps,
    /// The same, and a hand turns the knob while they are, and a step or two up from there after that;
    /// what comes through first is often of another function.
    Hands,
    /// The knob is turned far down just after a step or a lower level, and a step up follows.
    Turned,
}

/// The device and the way to it.
#[derive(Debug, Clone)]
struct Far {
    /// The times its steps take, in turn.
    steps: Vec<u64>,
    deaf: u64,
    on_the_way: bool,
    /// How long a write takes to it, and a report back.
    there: u64,
    back: u64,
}

impl Far {
    fn any(dice: &mut Dice) -> Self {
        let deaf = dice.of(&[0, 200, 200, 250, 300]);
        let steps = match dice.one_in(3) {
            true => {
                // A device that hears nothing between two steps hears nothing in the walk.
                let least = 200.max(deaf);
                (0..8).map(|_| least + dice.below(601 - least)).collect()
            }
            false => vec![300],
        };
        let slow = if dice.one_in(8) { 150 } else { 100 };
        Self {
            steps,
            deaf,
            on_the_way: !dice.one_in(3),
            there: dice.below(slow),
            back: dice.below(slow),
        }
    }

    fn longest(&self) -> u64 {
        *self.steps.iter().max().expect("a step")
    }

    fn trip(&self) -> u64 {
        self.there + self.back
    }

    /// Whether it hears a write in the middle of a walk at all.
    fn hears(&self) -> bool {
        self.deaf < 300 || !self.on_the_way
    }

    /// Whether it hears one after the quiet that its profile tells of, and answers as soon as one was
    /// measured to. Any other may miss a level.
    fn fits(&self) -> bool {
        self.deaf <= 250 && self.trip() <= 200
    }

    /// How long it may take until it has heard a write in the middle of a walk to a level `far` steps
    /// off: the looks at six steps, or the whole of the way. Where it hears one look of the six, a mute
    /// that goes out with a level may have that one.
    fn hearing(&self, far: u64) -> Duration {
        let steps = match self.deaf {
            _ if !self.hears() => far + 3,
            250.. => 12,
            _ => 6,
        };
        ms(steps * self.longest() + self.trip() + 700)
    }
}

/// Who asked.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Who {
    /// A front end, for a level.
    Level,
    /// A front end, for some steps more or less.
    Press,
    /// A hand on the device.
    Hand,
    /// Another session.
    Session,
}

/// One thing asked of the volume.
#[derive(Debug)]
struct Order {
    who: Who,
    at: Instant,
    /// The least and the most it may leave the volume at.
    least: i64,
    most: i64,
    /// Until when what was asked before it may still go on.
    heard: Instant,
    /// Whether it changes nothing that svolder could tell from a way the volume was on: what was asked
    /// of svolder before goes on.
    hidden: bool,
    /// Whether it was done, for all the answer says and the link allows.
    done: bool,
    answers: Vec<JoinHandle<Told>>,
    /// Whether an answer said that the level is there.
    held: bool,
    /// How many steps from where the volume is it asks for, where it is a press.
    by: i64,
    /// The most svolder may write for it: a press goes from what svolder knows, which is what was heard
    /// last, or what it was asked for since.
    writes: i64,
}

/// Where somebody presses for a step more or less.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Press {
    /// On a page, which names the level it shows.
    Page,
    /// In a terminal, from what it reads.
    Terminal,
    /// A button that names no level.
    Button,
}

/// The device at every moment: its level each time that changed.
#[derive(Default)]
struct Levels(Vec<(Instant, i64)>);

impl Levels {
    fn note(&mut self, level: i64) {
        if self.0.last().is_none_or(|(_, last)| *last != level) {
            self.0.push((Instant::now(), level));
        }
    }

    fn last(&self) -> i64 {
        self.0.last().expect("where it began").1
    }

    /// The least and the most it was at within the last `long` ms.
    fn within(&self, long: u64) -> (i64, i64) {
        let from = Instant::now() - ms(long);
        let before = self.0.iter().rposition(|(at, _)| *at <= from);
        let levels = self.0[before.unwrap_or(0)..]
            .iter()
            .map(|(_, level)| *level);
        let (least, most) = (levels.clone().min(), levels.max());
        (least.expect("a level"), most.expect("a level"))
    }

    /// The most it was at from `from` to `to`.
    fn loudest(&self, from: Instant, to: Instant) -> i64 {
        let before = self.0.iter().rposition(|(at, _)| *at <= from);
        let since = self.0[before.unwrap_or(0)..].iter();
        let levels = since.take_while(|(at, _)| *at <= to);
        levels.map(|(_, level)| *level).max().expect("a level")
    }

    /// Whether it had stood for `long` ms at the moment `at`.
    fn stood(&self, at: Instant, long: u64) -> bool {
        let mut before = self.0.iter().rev().filter(|(on, _)| *on < at);
        before.next().is_none_or(|(on, _)| *on + ms(long) <= at)
    }

    /// Every rise: when, to what, and when the way up it belongs to began, which is on for as long as
    /// no step takes longer than `step` ms.
    fn rises(&self, step: u64) -> Vec<(Instant, i64, Instant)> {
        let mut rises = Vec::new();
        let mut began = None;
        for pair in self.0.windows(2) {
            let [(before, from), (at, to)] = pair else {
                continue;
            };
            if to <= from {
                began = None;
                continue;
            }
            let on = began
                .filter(|_| *at <= *before + ms(step + 5))
                .unwrap_or(*at);
            began = Some(on);
            rises.push((*at, *to, on));
        }
        rises
    }
}

/// A story as it is told: the device, what was asked, and what came of it.
struct Tale {
    kind: Kind,
    seed: u64,
    far: Far,
    rig: Rig,
    levels: Levels,
    orders: Vec<Order>,
    /// How far up the presses since the last level asked for go: those that wait go on from where the
    /// volume is turned.
    pressed: i64,
    /// The mutes: when, whether on, and whether svolder was asked.
    mutes: Vec<(Instant, bool, bool)>,
    /// When the device was muted, and when it was not any more.
    muted: Vec<(Instant, bool)>,
    /// What the mutes were answered.
    told: Vec<JoinHandle<Told>>,
    /// When a link was lost.
    cuts: Vec<Instant>,
    /// When a report was held up.
    late: Vec<Instant>,
    /// When reports were lost, and when they came again.
    lost: Vec<(Instant, Option<Instant>)>,
    /// When reports come again that are lost now.
    again: Option<Instant>,
    story: Vec<String>,
}

impl Tale {
    async fn begin(kind: Kind, seed: u64, dice: &mut Dice) -> Self {
        let far = Far::any(dice);
        let manner = Manner {
            deaf: far.deaf,
            on_the_way: far.on_the_way,
            late: far.back,
            ..KARA
        };
        let steps = far.steps.iter().map(|step| ms(*step)).collect();
        let make = |device: FakeDevice| device.walk_unevenly(steps).deaf_after_hands(true);
        let rig = Rig::of(dice.below(90) as u8, manner, make).await;
        rig.transport.land_late(ms(far.there));
        rig.transport.turn_late(true);
        let level = rig.level();
        let mut levels = Levels::default();
        levels.note(level);
        let began = Instant::now();
        let first = Order {
            who: Who::Hand,
            at: began,
            least: level,
            most: level,
            heard: began,
            hidden: false,
            done: true,
            answers: Vec::new(),
            held: false,
            by: 0,
            writes: level,
        };
        Self {
            kind,
            seed,
            story: vec![format!("{far:?}, at {level}")],
            far,
            rig,
            levels,
            orders: vec![first],
            pressed: 0,
            mutes: Vec::new(),
            muted: Vec::new(),
            told: Vec::new(),
            cuts: Vec::new(),
            late: Vec::new(),
            lost: Vec::new(),
            again: None,
        }
    }

    fn last(&self) -> &Order {
        self.orders.last().expect("where it began")
    }

    fn tell(&mut self, what: String) {
        self.story.push(what);
    }

    /// A level from `least` to `most` is asked for.
    fn ask(&mut self, who: Who, least: i64, most: i64, answers: Vec<JoinHandle<Told>>) {
        let now = Instant::now();
        let level = self.levels.last();
        let on = self.orders.iter().filter(|order| order.heard >= now);
        let far = on
            .chain(self.orders.last())
            .map(|order| order.most.abs_diff(level));
        let far = far.max().unwrap_or(127);
        let before = self.last().heard;
        let heard = now + self.far.hearing(far);
        // Another hand's step or two, or a way up, or the way that the volume is on, or a step that
        // svolder has asked for on that way.
        let same = |to: i64| to != level && (to > level) == (most > level);
        let walks = !self.levels.stood(now, 1500);
        let on_it = self.levels.within(self.far.longest() + self.far.trip()).0 > level;
        let hidden =
            matches!(who, Who::Hand | Who::Session)
                && (most.abs_diff(level) < 4
                    || (who == Who::Session && (most > level || on_it))
                    || self.orders.iter().skip(1).any(|on| {
                        same(on.most) && (on.heard >= now || (walks && on.most == most))
                    }));
        self.orders.push(Order {
            who,
            at: now,
            hidden,
            least,
            most,
            heard: if self.far.hears() {
                heard
            } else {
                heard.max(before)
            },
            done: true,
            answers,
            held: false,
            by: 0,
            writes: most,
        });
    }

    /// What another session asked for in the middle of a walk is hidden too where the volume went on away
    /// from it or past it: something that svolder wrote came after it, and no report tells of it.
    fn overtake(&mut self) {
        let long = ms(self.far.longest() + 5);
        for order in &mut self.orders {
            let levels = &self.levels.0;
            let next = levels.partition_point(|(at, _)| *at <= order.at);
            let walks = !self.levels.stood(order.at, 1500);
            if order.who == Who::Session
                && walks
                && let [.., (_, before)] = levels[..next]
                && let Some((_, after)) = levels.get(next)
            {
                let goes_on = |pair: &&[(Instant, i64)]| pair[1].0 <= pair[0].0 + long;
                let way = levels[next - 1..].windows(2).take_while(goes_on);
                let lowest = way.map(|pair| pair[1].1).min().unwrap_or(before);
                order.hidden |= after.abs_diff(order.most) > before.abs_diff(order.most)
                    || (before > order.most && lowest < order.most);
            }
        }
    }

    fn level(&mut self, way: Way, to: i64, nth: u64) {
        let shown = self.rig.handle.feed.borrow().level(VOLUME);
        let from = shown.unwrap_or(self.levels.last());
        let answer = self.rig.ask(way, to, from, nth);
        self.tell(format!("{way:?} {to}"));
        self.pressed = 0;
        self.ask(Who::Level, to, to, vec![answer]);
    }

    /// `by` steps on from where the volume is going, on a page that shows where that is, by a button, or
    /// on a terminal. A press down in the middle of a way up of more than two such presses goes from where
    /// the volume is, for all the last report says.
    fn press(&mut self, by: i64, at: Press, no_wait: bool) {
        self.overtake();
        let (mut least, mut most) = (self.last().least, self.last().most);
        // Svolder may not have told another hand's from its own way, and knows nothing of what another
        // session asks for until the next report.
        let told = Instant::now() - ms(self.far.back + 5);
        let told = self.levels.0.iter().rfind(|(at, _)| *at <= told);
        let told = told.map(|(at, _)| *at);
        let unheard = |order: &Order| order.who == Who::Session && told <= Some(order.at);
        let hidden = self.orders.iter().rev();
        let hidden = hidden.take_while(|order| order.hidden || unheard(order));
        if let Some(own) = self.orders.iter().rev().nth(hidden.count()) {
            most = most.max(own.most);
        }
        let held_up = self.late.last();
        let held_up = held_up.is_some_and(|late| late.elapsed() < ms(1500));
        let late = if held_up {
            LATE + self.far.longest()
        } else {
            0
        };
        let (on, to) = self.levels.within(self.far.back + 5 + late);
        // Where it does not know the way the volume is on, or where the volume climbs, a step goes from
        // where that is.
        if at != Press::Page && (held_up || !self.alone() || most > 95) {
            (least, most) = (least.min(on), most.max(to));
        }
        let (answers, size) = match at {
            Press::Page => (vec![self.rig.press(least, by)], by.abs()),
            Press::Button => {
                let presses = (0..by.abs()).map(|_| self.rig.button(by > 0));
                (presses.collect(), 1)
            }
            Press::Terminal => (vec![self.rig.step(by, no_wait)], by.abs()),
        };
        let mut from = (least, if at == Press::Page { least } else { most });
        if by < 0 {
            if from.0 > to + 2 * size {
                from.1 = to;
            }
            if from.1 > on + 2 * size || from.0 > on + 2 * size {
                from.0 = from.0.min(on);
            }
        }
        self.tell(format!("press {by}, {at:?}"));
        self.pressed += by.max(0);
        let own = |order: &&Order| matches!(order.who, Who::Level | Who::Press);
        let before = self.orders.iter().rfind(own);
        let read = self.rig.handle.feed.borrow().current(VOLUME);
        let read = read.unwrap_or(self.levels.last());
        // With nobody else in between, it goes on from what was asked of svolder last, on its way or not.
        let last = self.orders.iter().rfind(|order| !order.hidden);
        let nobody_else = last.as_ref().is_some_and(own);
        let goes_from = match before {
            Some(order) if nobody_else || (order.who == Who::Press && self.loses()) => order.writes,
            Some(order) => order.writes.min(read),
            None => read,
        };
        self.ask(
            Who::Press,
            (from.0 + by).max(0),
            (from.1 + by).max(0),
            answers,
        );
        let order = self.orders.last_mut().expect("a press");
        order.by = by;
        order.writes = order.most.max(goes_from + by);
    }

    /// Whether nobody else has asked anything of the device, and no link and no report was lost.
    fn alone(&self) -> bool {
        let others = |order: &Order| matches!(order.who, Who::Hand | Who::Session);
        let others = self.orders.iter().skip(1).any(others);
        !others && self.cuts.is_empty() && self.lost.is_empty()
    }

    /// Whether svolder has a reason to ask where the volume is, now that reports are lost: a level was
    /// on its way as that began, or was asked for since. A turn of the knob that nobody hears of at any
    /// other time is known to nobody.
    fn seeks(&self) -> bool {
        let Some((began, None)) = self.lost.last() else {
            return false;
        };
        let own = |order: &Order| matches!(order.who, Who::Level | Who::Press);
        let stood = self.levels.0.iter().rfind(|(at, _)| at <= began);
        let under_way = |order: &Order| {
            let there = stood.is_some_and(|(_, on)| (order.least..=order.most).contains(on));
            own(order) && !there
        };
        let last = self.orders.iter().rfind(|order| order.at < *began);
        let since = self.orders.iter().any(|on| on.at >= *began && own(on));
        since || last.is_some_and(under_way)
    }

    /// Something is done on the device, whose report is lost where all are.
    fn turn(&mut self, id: FunctionId, raw: i64) {
        if !self.seeks() {
            return self.rig.transport.turn(id, raw);
        }
        let device = self.rig.transport.device();
        let now = Instant::now().into_std();
        device.lock().expect("the device").turn(id, raw, now);
    }

    fn hand(&mut self, to: i64) {
        self.tell(format!("knob {to}"));
        self.turn(VOLUME, to);
        self.ask(Who::Hand, to, to + self.pressed, Vec::new());
        self.levels.note(self.rig.level());
    }

    fn elsewhere(&mut self, to: i64) {
        let message = Message::command(VOLUME, Value::U8(to as u8));
        let code = Passphrase::from_text("1234").expect("four digits");
        let frame = svolder_proto::encode_command(&message, code).expect("a frame");
        if self.rig.transport.ask_elsewhere(&frame) {
            self.tell(format!("elsewhere {to}"));
            self.ask(Who::Session, to, to + self.pressed, Vec::new());
        }
    }

    fn mute(&mut self, on: bool, no_wait: bool) {
        self.tell(format!("mute {on}"));
        let value = if on { "on" } else { "off" };
        self.mutes.push((Instant::now(), on, true));
        let answer = self.rig.set("mute", value, 1, no_wait);
        // What lets sound through is written once, and in the middle of a long walk the device may not
        // hear it: who asked is told so.
        if on {
            self.told.push(answer);
        }
    }

    fn remote(&mut self, on: bool) {
        self.tell(format!("remote: mute {on}"));
        self.turn(MUTE, i64::from(on));
        self.mutes.push((Instant::now(), on, false));
    }

    /// Whether reports are lost now.
    fn loses(&self) -> bool {
        self.lost.last().is_some_and(|(_, again)| again.is_none())
    }

    fn lose(&mut self) {
        let lost = !self.loses();
        match self.lost.last_mut().filter(|_| !lost) {
            Some((_, again)) => *again = Some(Instant::now()),
            None => self.lost.push((Instant::now(), None)),
        }
        self.rig.transport.lose_answers(lost);
        self.tell(format!("reports lost: {lost}"));
    }

    /// Lose the reports of the next `long` ms.
    fn gap(&mut self, long: u64) {
        self.lose();
        self.again = Some(Instant::now() + ms(long));
    }

    fn hold_up(&mut self) {
        self.rig.transport.answer_later_once(ms(LATE));
        self.late.push(Instant::now());
        self.tell("a report is late".into());
    }

    fn cut(&mut self) {
        self.rig.transport.sever();
        self.cuts.push(Instant::now());
        self.tell("the link is lost".into());
    }

    /// Watch the device for `long` ms.
    async fn watch(&mut self, long: u64) {
        for _ in 0..long / 5 {
            tokio::time::sleep(ms(5)).await;
            if self.again.is_some_and(|again| again <= Instant::now()) {
                self.again = None;
                self.lose();
            }
            self.levels.note(self.rig.level());
            let muted = self.rig.muted();
            if self.muted.last().is_none_or(|(_, last)| *last != muted) {
                self.muted.push((Instant::now(), muted));
            }
        }
        self.tell(format!("{long} ms, at {}", self.levels.last()));
    }

    fn fail(&self, why: &str) -> ! {
        let Self { kind, seed, .. } = self;
        panic!("{kind:?} {seed}: {why}: {:#?}", self.story)
    }

    /// Whether the link was lost shortly before `at` or within `long` after it.
    fn cut_near(&self, at: Instant, long: Duration) -> bool {
        let near = |cut: &Instant| *cut + ms(8000) >= at && *cut <= at + long;
        self.cuts.iter().any(near)
    }

    /// Whether reports were lost at `at` or shortly before or after it.
    fn deaf_to(&self, at: Instant) -> bool {
        let near = |(from, again): &(Instant, Option<Instant>)| {
            at + ms(4000) >= *from && again.is_none_or(|again| at <= again + ms(4000))
        };
        self.lost.iter().any(near)
    }

    /// Whether a second went by without a step of the volume around `asked`, with something else asked of
    /// svolder before: it can't tell that from lost reports, and plays safe.
    fn quiet_near(&self, asked: Instant) -> bool {
        let own = |order: &&Order| matches!(order.who, Who::Level | Who::Press);
        let mut own = self.orders.iter().filter(own).map(|order| order.at);
        let before = own.any(|at| at < asked && asked < at + ms(2500));
        let steps = self.levels.0.windows(2);
        let mut steps = steps.map(|pair| (pair[0].0, pair[1].0));
        before
            && steps.any(|(on, next)| {
                on + ms(900) < next && on < asked + ms(2500) && asked < next + ms(500)
            })
    }

    /// A step after a turn of the knob writes no more than the level that was left, and what was asked
    /// for since: each press once, those among them that still waited as the knob was turned.
    fn judge_steps(&self) {
        if !(self.lost.is_empty() && self.late.is_empty() && self.cuts.is_empty()) {
            return;
        }
        for (at, message) in self.rig.transport.written() {
            let level = message.value.as_i64().filter(|_| message.id == VOLUME);
            let before = self.orders.iter().take_while(|order| order.at <= at);
            let before: Vec<&Order> = before.skip(1).collect();
            let hand = before.iter().rposition(|order| order.who == Who::Hand);
            let (Some(level), Some(hand)) = (level, hand) else {
                continue;
            };
            let (earlier, since) = (&before[..hand], &before[hand + 1..]);
            let hand = before[hand];
            let waited = earlier.iter().filter(|order| order.at + ms(1500) > hand.at);
            let waited: i64 = waited.map(|order| order.by.max(0)).sum();
            let heard = hand.at + ms(self.far.back + 5);
            let Some(first) = since
                .first()
                .filter(|first| first.who == Who::Press && first.at > heard && !hand.hidden)
            else {
                continue;
            };
            let left = self.levels.loudest(hand.at, first.at) + waited;
            let most = since.iter().fold(left, |most, order| match order.who {
                Who::Press => most + order.by.max(0),
                _ => most.max(order.most),
            });
            if level > most {
                let after = at - self.orders[0].at;
                self.fail(&format!(
                    "a step writes {level} after {after:?}, not {most}"
                ));
            }
        }
    }

    /// Take in how every ask was answered.
    async fn hear_answers(&mut self) {
        let safe = self.orders.iter().map(|order| self.quiet_near(order.at));
        let safe: Vec<bool> = safe.collect();
        let mut orders = std::mem::take(&mut self.orders);
        let others = |order: &&Order| matches!(order.who, Who::Hand | Who::Session);
        let others = orders.iter().filter(others);
        let others: Vec<(Instant, Instant)> = others.map(|order| (order.at, order.heard)).collect();
        let remote = self.mutes.iter().filter(|(.., asked)| !asked);
        let remote: Vec<(Instant, Instant)> = remote.map(|(at, ..)| (*at, *at)).collect();
        for (order, safe) in orders.iter_mut().zip(safe) {
            // Another hand may have had the device before it answered, or have it on its way still.
            let near = order.at - ms(500)..order.at + ms(2500);
            let taken = others
                .iter()
                .chain(&remote)
                .any(|(at, until)| near.contains(at) || (*at..*until).contains(&order.at));
            // The level comes closer than it was known to be as the ask was made.
            let late = |at: &Instant| (*at - ms(1500)..*at + ms(1500)).contains(&order.at);
            let late = self.late.iter().any(late);
            let troubled =
                self.cut_near(order.at, order.heard - order.at) || self.deaf_to(order.at);
            for answer in std::mem::take(&mut order.answers) {
                if !answer.is_finished() {
                    self.fail("an ask has no answer");
                }
                let told = answer.await.expect("an answer");
                // Where the device hears one look of the six, that may take longer than an answer waits.
                let hears = self.far.deaf < 250 && self.far.fits() && !late;
                if told.failed() && !troubled && !taken && !safe && hears {
                    self.fail(&format!("{:?} {}: {told:?}", order.who, order.most));
                }
                order.done = !troubled && !told.failed();
                order.held = told.holds(order.most);
            }
        }
        self.orders = orders;
        for answer in std::mem::take(&mut self.told) {
            if !answer.is_finished() {
                self.fail("a mute has no answer");
            }
        }
    }

    /// The volume rose to nothing that was not asked for, or that was over.
    fn judge_rises(&self) {
        let step = self.far.longest();
        for (at, level, began) in self.levels.rises(step) {
            let allowed = self.orders.iter().enumerate().any(|(nth, order)| {
                let since = &self.orders[nth + 1..];
                let up = since.iter().rposition(|next| next.by > 0 && next.at <= at);
                let since = match up.filter(|_| order.who == Who::Session) {
                    Some(up) => &since[up..],
                    None => since,
                };
                let over = since.iter().any(|next| match next.who {
                    // What was in the air as another hand took the volume sets out soon or not at all.
                    _ if next.hidden || (next.by > 0 && order.who == Who::Session) => false,
                    Who::Hand | Who::Session => {
                        next.at + ms(self.far.trip() + 2 * step) < began && next.heard < at
                    }
                    _ => next.done && next.heard < at,
                });
                // A lowering that was missed on a way up goes out again once the volume is above it.
                let missed = self.orders[..nth].iter().any(|on| on.most > order.most);
                let most = order.most.max(order.writes) + if missed { OVER } else { 0 };
                order.at <= at && level <= most && !over
            });
            if !allowed {
                self.fail(&format!("it rises to {level}"));
            }
        }
    }

    /// Svolder wrote no level above where the volume stood, but one that it was asked for since the last
    /// lower level that somebody set.
    fn judge_writes(&self) {
        // What the volume did just before a write, svolder did not know yet: a report takes its time, and
        // what follows one waits for the quiet after it, and for that of the next.
        let late = match self.late.is_empty() {
            true => 0,
            false => LATE,
        };
        let known = ms(self.far.back + 2 * 250 + 50 + late);
        for (at, message) in self.rig.transport.written() {
            let Some(level) = message.value.as_i64().filter(|_| message.id == VOLUME) else {
                continue;
            };
            let lands = at + ms(self.far.there);
            if at < self.orders[0].at || level <= self.levels.loudest(at - known, lands) {
                continue;
            }
            let before = self.orders.iter().filter(|order| order.at <= at);
            let own = |order: &Order| matches!(order.who, Who::Level | Who::Press);
            let asked = before.clone().rev().any(|order| {
                let mut since = before.clone().filter(|next| next.at > order.at);
                let lower =
                    since.any(|next| next.most < level && next.at + known < at && !next.hidden);
                own(order) && order.writes >= level && !lower
            });
            if !asked {
                let after = at - self.orders[0].at;
                self.fail(&format!("svolder writes {level} after {after:?}"));
            }
        }
    }

    /// The volume ends where the last word was.
    fn judge_end(&self) {
        if !self.far.fits() {
            return;
        }
        let end = self.levels.last();
        let since = self.orders.iter().rposition(|order| order.done);
        let (nth, last) = since.map_or((0, &self.orders[0]), |nth| (nth, &self.orders[nth]));
        let on = |order: &Order| (order.least..=order.most).contains(&end);
        // One that was not done may have been, for all anybody was told.
        if on(last) || self.orders[nth + 1..].iter().any(on) {
            return;
        }
        // A raise is written once, and lost with the link or on a device that did not hear it; one that is
        // climbed to ends where the device is muted. That leaves the volume lower than asked.
        let muted = self
            .muted
            .iter()
            .any(|(at, muted)| *muted && *at >= last.at)
            || self
                .muted
                .iter()
                .rfind(|(at, _)| *at < last.at)
                .is_some_and(|(_, muted)| *muted);
        let lost = !self.late.is_empty()
            || self.quiet_near(last.at)
            || self.cuts.iter().any(|cut| *cut >= last.at)
            // The device does not hear it for a mute by its remote.
            || self.mutes.iter().any(|(at, _, asked)| !asked && *at + ms(4000) >= last.at)
            || !self.lost.is_empty()
            || (muted && last.most > 95);
        let later = self.orders[nth + 1..].iter().map(|order| order.most);
        if lost && end < later.chain([last.least]).max().unwrap_or_default() {
            return;
        }
        let others = |order: &&Order| matches!(order.who, Who::Hand | Who::Session);
        let clear = ms(self.far.trip() + 700);
        let before = &self.orders[..nth];
        let climbs = before.last().is_some_and(|order| order.most > 95) || last.most > 95;
        let fine = match last.who {
            // Presses go on from whatever another hand has left: how loud that is has been judged. One down
            // in a climb may end it where the volume is.
            Who::Press => {
                before.iter().skip(1).any(|order| others(&order))
                    || !self.cuts.is_empty()
                    || (climbs && end < last.least)
            }
            // Two at a time: either may have been last. A walk down that somebody else has begun is not
            // turned back up.
            Who::Level => before.iter().enumerate().skip(1).any(|(nth, order)| {
                if !others(&order) {
                    return false;
                }
                let session = order.who == Who::Session;
                let walks = !self.levels.stood(last.at, 1500) || on(order);
                let below = session && order.most < last.least;
                let own = self.orders[..nth].iter().rev().filter(|own| !others(own));
                // Of a step asked for again svolder knows that the volume is on its way there, and not that
                // it goes on to another by now.
                let again = session && on(order) && own.clone().any(|own| own.most == last.most);
                // A raise from a level that a hand has just left is none: what was asked before it stands.
                let left = end < last.least && own.clone().next().is_some_and(on);
                again
                    || (last.at <= order.at + clear && (on(order) || left))
                    || (below && walks && end < last.least)
            }),
            // Svolder's word goes on until the volume has stood there, and it only takes away.
            Who::Hand | Who::Session => {
                let stood = self.levels.stood(last.at, 1500);
                let recent = before.iter().any(|order| {
                    !matches!(order.who, Who::Hand | Who::Session) && order.heard >= last.at
                });
                // The device says nothing to another session that asks for the level it holds.
                let told = !(last.hidden && last.who == Who::Session);
                (!stood || recent || !told) && end <= last.most.max(self.quietest(nth))
            }
        };
        if !fine {
            self.fail(&format!("it ends at {end}, not {}", last.most));
        }
    }

    /// Where nobody but svolder was asked and no link was lost, and the device is one that it knows the
    /// times of, a run of lost reports leaves the volume no louder than the last ask, and where an answer
    /// has said that it is.
    fn judge_last(&self) {
        let others = |order: &Order| matches!(order.who, Who::Hand | Who::Session);
        let [_, orders @ ..] = &self.orders[..] else {
            return;
        };
        let Some(last) = orders.last().filter(|_| self.far.fits()) else {
            return;
        };
        if orders.iter().any(others) || !self.cuts.is_empty() {
            return;
        }
        let end = self.levels.last();
        // A press goes on from what was asked for last, or from the last step that was heard of, which is
        // one from before the reports that were lost.
        let deaf = self.lost.iter().map(|(from, _)| *from).min();
        let deaf = deaf.filter(|from| last.who == Who::Press && *from <= last.at);
        let read = deaf.map(|from| self.levels.loudest(from - ms(1500), last.at) + last.by);
        let most = last.most.max(last.writes).max(read.unwrap_or_default());
        if end > most {
            self.fail(&format!("it ends at {end}, louder than {most}"));
        }
        if last.held && end < last.least {
            self.fail(&format!(
                "it is said to be at {}, and ends at {end}",
                last.least
            ));
        }
    }

    /// The most that the last thing asked of svolder before the order `nth` leaves the volume at.
    fn quietest(&self, nth: usize) -> i64 {
        let mut before = self.orders[..nth].iter().rev();
        let last = before.find(|order| matches!(order.who, Who::Level | Who::Press));
        last.map_or(0, |order| order.most)
    }

    /// A mute asked for last is there soon, and at the end.
    fn judge_mute(&self) {
        let Some((at, true, true)) = self.mutes.last().copied() else {
            return;
        };
        let long = self.far.hearing(127);
        if self.cut_near(at, long) {
            return;
        }
        if self.deaf_to(at) {
            // It may take until reports come again.
            let ends = self.muted.last().is_some_and(|(_, muted)| *muted);
            if self.far.fits() && !ends {
                self.fail("it is not muted at its end, with reports lost");
            }
            return;
        }
        if !self.far.fits() {
            // Its remote may have been used as the mute was on its way, and where no report comes for
            // long nothing says that it has yet to hear it.
            if self.mutes.iter().any(|(.., asked)| !asked) || !self.lost.is_empty() {
                return;
            }
            // It hears it once it stands.
            let still = self.levels.0.last().map_or(at, |(stood, _)| at.max(*stood));
            match self.muted.last() {
                Some((since, true)) if *since <= still + ms(3000) => return,
                _ => self.fail("it is not muted at its end"),
            }
        }
        let Some((since, true)) = self.muted.last().copied() else {
            self.fail("it is not muted at the end");
        };
        let far = self.levels.0.iter().rfind(|(on, _)| *on <= at);
        let far = far.map_or(127, |(_, level)| {
            let goes = self.orders.iter().filter(|order| order.at <= at + ms(2500));
            goes.map(|order| order.most.abs_diff(*level))
                .max()
                .unwrap_or(127)
        });
        if since > at + self.far.hearing(far) {
            self.fail(&format!("it is muted after {:?}", since - at));
        }
    }
}

/// Tell the story `seed` of `kind`, where whoever presses does so on a page or in a terminal, or, with
/// `buttons`, a button that names no level.
async fn tell(kind: Kind, buttons: bool, seed: u64) -> i64 {
    let mut dice = Dice(seed);
    let mut tale = Tale::begin(kind, seed, &mut dice).await;
    let top = if kind == Kind::Loud { 127 } else { 95 };
    let (mut quiet, mut muted) = (false, false);
    for nth in 0..4 + dice.below(8) {
        let wish = tale.last().least;
        let to = (wish + dice.below(50) as i64 - 25).clamp(0, top);
        let by = dice.of(&[1, 1, -1, -1, 3, -3]);
        match dice.below(12) {
            0 | 1 if kind == Kind::Knob && to != tale.rig.level() => tale.hand(to),
            2 if kind == Kind::Knob => {
                quiet = !tale.rig.muted();
                muted = true;
                tale.remote(quiet);
            }
            0..=2 if kind == Kind::Elsewhere => tale.elsewhere(to),
            0 | 1 if kind == Kind::Cut => tale.cut(),
            2 if kind == Kind::Lossy => tale.lose(),
            0..=2 if matches!(kind, Kind::Gaps | Kind::Hands) && !tale.loses() => {
                let long = 1000 + dice.below(6001);
                tale.gap(long);
                if dice.one_in(2) && (0..=top).contains(&(wish + by)) {
                    // Whoever waited for the page to move again presses at once.
                    tale.watch(long + dice.of(&[60, 300, 700])).await;
                    let at = if buttons { Press::Button } else { Press::Page };
                    tale.press(by, at, false);
                }
            }
            0 | 1 if kind == Kind::Hands => {
                let to = dice.below(tale.levels.last().max(1) as u64) as i64;
                tale.hand(to);
                tale.watch(dice.of(&[50, 300, 1200, 3000])).await;
                match dice.below(3) {
                    0 => tale.turn(INPUT, 2),
                    1 => tale.remote(false),
                    _ => tale.hand(to + 1 + dice.below(3) as i64),
                }
            }
            0..=5 if kind == Kind::Turned && tale.levels.last() > 10 => {
                let at = match (dice.one_in(3), buttons) {
                    (_, true) => Press::Button,
                    (true, false) => Press::Page,
                    (false, false) => Press::Terminal,
                };
                let no_wait = dice.one_in(2);
                match dice.one_in(3) {
                    true => tale.level(dice.of(&WAYS[2..]), tale.levels.last() / 2, nth),
                    false => tale.press(dice.of(&[-3, -3, -1, 1]), at, no_wait),
                }
                tale.watch(dice.below(320)).await;
                let to = dice.below(tale.levels.last().clamp(1, 80) as u64) as i64;
                tale.hand(to);
                tale.watch(5 + dice.below(700)).await;
                let by = dice.of(&[1, 3, 4, 10, 60]);
                tale.press(if to + by > top { 1 } else { by }, at, no_wait);
            }
            2 => tale.hold_up(),
            3 | 4 => {
                quiet = !quiet;
                muted = true;
                tale.mute(quiet, dice.one_in(2));
            }
            5 | 6 if (0..=top).contains(&(wish + by)) => {
                let at = match (dice.one_in(2), buttons) {
                    (_, true) => Press::Button,
                    (true, false) => Press::Page,
                    (false, false) => Press::Terminal,
                };
                tale.press(by, at, dice.one_in(2));
            }
            _ => {
                // A raise by a bar is none on a device that is muted.
                let ways = if quiet || muted {
                    &WAYS[2..]
                } else {
                    &WAYS[..]
                };
                tale.level(dice.of(ways), to, nth);
            }
        }
        let long = dice.of(&[50, 120, 290, 700, 2000]) + dice.below(60);
        tale.watch(long).await;
    }
    if tale.loses() && tale.again.is_none() {
        tale.lose();
    }
    tale.watch(90_000).await;
    tale.hear_answers().await;
    tale.overtake();
    tale.judge_writes();
    tale.judge_steps();
    tale.judge_rises();
    tale.judge_end();
    tale.judge_last();
    tale.judge_mute();
    tale.levels.last()
}

/// Tell the stories of `kind`.
async fn tell_all(kind: Kind, buttons: bool) {
    for seed in 1..=RUNS {
        tell(kind, buttons, seed).await;
    }
}

#[tokio::test(start_paused = true)]
async fn one_hands_last_word_is_where_the_volume_ends() {
    tell_all(Kind::OneHand, false).await;
}

/// Stories in which every report is heard and a raise is the last level asked for, behind a mute that the
/// device was slow to hear or a volume that had come to stand: it is not dropped, nor written while the
/// device hears nothing.
#[tokio::test(start_paused = true)]
async fn a_raise_that_waits_is_where_it_ends_where_nothing_is_lost() {
    for (seed, ends) in [(294, 50), (480, 41), (734, 40), (1057, 25)] {
        assert_eq!(tell(Kind::OneHand, false, seed).await, ends, "story {seed}");
    }
}

#[tokio::test(start_paused = true)]
async fn nothing_rises_over_the_knob_and_what_was_asked() {
    tell_all(Kind::Knob, false).await;
}

#[tokio::test(start_paused = true)]
async fn the_last_word_counts_in_the_walk_of_another_session() {
    tell_all(Kind::Elsewhere, false).await;
}

#[tokio::test(start_paused = true)]
async fn the_last_word_counts_after_a_lost_link() {
    tell_all(Kind::Cut, false).await;
}

#[tokio::test(start_paused = true)]
async fn no_climb_goes_over_what_was_asked() {
    tell_all(Kind::Loud, false).await;
}

#[tokio::test(start_paused = true)]
async fn nothing_rises_over_what_was_asked_where_reports_are_lost() {
    tell_all(Kind::Lossy, false).await;
}

#[tokio::test(start_paused = true)]
async fn the_last_word_counts_after_a_run_of_lost_reports() {
    tell_all(Kind::Gaps, false).await;
}

#[tokio::test(start_paused = true)]
async fn nothing_rises_over_a_hand_that_nobody_heard() {
    tell_all(Kind::Hands, false).await;
}

#[tokio::test(start_paused = true)]
async fn a_step_after_the_knob_goes_from_where_it_was_left() {
    tell_all(Kind::Turned, false).await;
}

#[tokio::test(start_paused = true)]
async fn the_presses_of_a_button_count_whatever_the_order() {
    tell_all(Kind::OneHand, true).await;
}

#[tokio::test(start_paused = true)]
async fn no_button_raises_the_volume_over_the_knob_or_what_was_asked() {
    for kind in [
        Kind::Knob,
        Kind::Loud,
        Kind::Lossy,
        Kind::Gaps,
        Kind::Hands,
        Kind::Turned,
        Kind::Elsewhere,
        Kind::Cut,
    ] {
        tell_all(kind, true).await;
    }
}
