/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// When the camera speeds up, and for how long. The flight has three gaits: it glides while no beat plays, it cruises at about half its top
// speed while one does, and now and then it rushes: the top speed for a counted number of bars, from a downbeat to a downbeat. A rush
// opens on a drop, on a strong part that comes back after a quiet stretch, in a groove that is hot now, and in the last bars of a build (as
// a ramp, which the drop turns into the rush itself); after one the flight cruises for a rest, longer after a long one, and a beat that
// goes on brings the next in the end whatever the music does. A break or a silence ends a rush at once. Pure: no DOM, no clock but the
// `dt` handed in, seeded draws only; a step allocates nothing.
//
//   RUSHES                the settings by name: `middle`, `short` (more often, shorter), `long` (rarer, longer), `off` (null: the heat alone
//                         gives the speed, flight-drive.js `speedAt`)
//   RUSH                  the name of the setting in force when none is asked
//   HOWS                  the ways a rush is flown: `low` (along the river), `race` (the lens opening), `weave` (side to side), `beside`
//                         (off the line, past what stands there), `crest` (up over a rise, then down), `aside` (the view hangs out to one side of
//                         the way, then to the other), `under` (low, looking up at what stands there)
//   HOWS_BY_DRUMS         the same from few drums to many: the long swings, the views, then speed close to what goes by
//   lengthOf(R, seed, n, last)   the bars of the rush number `n` of a song in a groove; not the last one's again as a rule
//   restOf(R, bars)       the bars of cruise after a rush of `bars`
//   barLine(events, beat) whether this step's events hold a beat on a bar line (the grid of vj/scenes.js `barOf`)
//   createGait({ name })  `step(dt, input)` moves it and returns itself: `gait` (`glide`, `cruise`, `rush`), `left` (the bars the
//                         rush has still to go, this one counted; 0 outside one), `length`, `bars` (done), `ramp` (0 to 1 up a build,
//                         1 in the rush itself), `why` (`drop`, `return`, `groove`, `due`, `build`), `opened` (true in the step a rush
//                         opens), `count` (rushes so far), `rest` (bars of cruise still owed), `since` (bars with a beat since the last)
//
// `input`: `downbeat` (a bar starts in this step), `beat` (0 to 1: how surely a beat plays, flight-drive.js), `heat` (0 to 1), `drop` (the
// music is in a drop, or one is pending), `tension` (0 to 1: how far a build is), `section` (true in the step a section starts), `barS`
// (a bar, seconds), `busy` (a journey runs, or the VJ asks for no rush now: `V.rushHold`), `ends` (one that runs ends with this bar: something else has the drop, `V.room.lent`), `seed`, `audible`, `restart` (a new track).

import { hashStr, mulberry } from './rng.js';
import { barOf } from './vj/scenes.js';

/** The settings, in bars. `lengths`: what a groove's rush draws from, each with its weight; `drop`: a drop's rush; `least`: the bars after
 * which a drop's rush ends when the music has cooled, and the least of one that was long due; `rest`: the cruise after a rush, as many times its bars and so many
 * more, and the most;
 * `due`: the bars with a beat after which one opens on the next phrase whatever the music does. */
export const RUSHES = Object.freeze({
  middle: Object.freeze({
    lengths: Object.freeze([[8, 0.6], [12, 0.22], [4, 0.18]]), drop: 16, least: 8, rest: Object.freeze([2, 4, 24]), due: 24,
  }),
  short: Object.freeze({
    lengths: Object.freeze([[4, 0.55], [8, 0.45]]), drop: 8, least: 4, rest: Object.freeze([1.5, 0, 12]), due: 16,
  }),
  long: Object.freeze({
    lengths: Object.freeze([[12, 0.5], [16, 0.3], [8, 0.2]]), drop: 16, least: 12, rest: Object.freeze([2, 8, 28]), due: 28,
  }),
  off: null,
});
export const RUSH = 'middle';

export const HOWS = Object.freeze(['low', 'race', 'weave', 'beside', 'crest', 'aside', 'under']); // aside, under
export const HOWS_BY_DRUMS = Object.freeze(['crest', 'under', 'aside', 'beside', 'low', 'weave', 'race']);

/** The most bars of a rush, its ramp counted, and the most seconds (a slow song's bars are long): whole phrases of 4, one at the least. */
const MOST = 16;
const MOST_S = 32;
const within = (bars, barS) => Math.min(bars, MOST, Math.max(4, Math.floor(MOST_S / barS / 4) * 4));
/** The ramp up a build: the tension it starts at, the bars it rises over, and the most it waits for the drop in all. */
const RAMP_FROM = 0.7;
const RAMP_BARS = 4;
const RAMP_MOST = 8;
/** A build may lose its kicks before the drop: the ramp goes on while it rises, and the drop has this long to bring them back (seconds). */
const LED_S = 2;
/** The bars of cruise a drop, a return or a build may cut a rest to. */
const REST_LEAST = 8;
/** The phrase a groove's rush opens on (bars from the section's start). */
const PHRASE = 4;
/** How sure the beat has to be for a cruise and for a rush to open, and under what it is gone. */
const BEAT_ON = 0.45;
const BEAT_SURE = 0.7;
const BEAT_GONE = 0.35;
/** The heat a groove has to have to open a rush by itself, its share of the hottest the song was lately, and how fast that is forgotten (a second). */
const HOT = 0.72;
const HOT_SHARE = 0.9;
const FORGET = 1 / 90;
/** A quiet stretch this long (seconds) makes what follows a return, for this many bars; a song that never had this many bars of beat has
 * nothing to come back to: only a hot start opens one. */
const QUIET_S = 5;
const RETURN_BARS = 3;
const HEARD_BARS = 8;
/** The bars a drop or a return waits for a downbeat it may open on (a journey, the VJ's own no). */
const WAIT_BARS = 8;
/** The share of its opening heat under which a drop's rush has cooled. */
const COOLED = 0.8;

export function lengthOf(R, seed, n, last = 0) {
  const r = mulberry(hashStr(`rush:${seed}:${n}`));
  const draw = () => {
    let x = r();
    for (const [bars, w] of R.lengths) {
      x -= w;
      if (x < 0) return bars;
    }
    return R.lengths[0][0];
  };
  const bars = draw();
  return bars === last ? draw() : bars;
}

export const restOf = (R, bars) => Math.min(R.rest[2], Math.max(REST_LEAST, Math.round((bars * R.rest[0] + R.rest[1]) / PHRASE) * PHRASE));

export function barLine(events, beat) {
  if (!events) return false;
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (e.type === 'beat' && (Number.isFinite(beat) ? barOf(beat) : e.beat % 4 === 0)) return true;
  }
  return false;
}

export function createGait({ name = RUSH } = {}) {
  const R = Object.hasOwn(RUSHES, name) ? RUSHES[name] : RUSHES[RUSH];
  // `grid` the bars since the section's start, `heard` the bars with a beat in the song, `quiet` the seconds without one, `high` the hottest
  // of late, `from` the heat a rush opened at, `gone` the seconds a rush has had no beat and no rising build, `led` whether a ramp led to it and
  // the beat is not back yet, `idle` the bars since the last one, a break's too, `asks` what waits for a downbeat (`wait` its bars),
  // `age` the seconds heard, `cold` whether the beat was there from the first (a page opened in the middle of a song),
  // `met` whether this drop had its rush, `coming` whether the drop was there a step ago, `back` the bars left in which a return counts
  const s = {
    on: false, grid: 0, heard: 0, quiet: 99, high: 0, from: 0, gone: 0, asks: null, wait: 0, met: false, coming: false, back: 0, last: 0, age: 0, cold: false, idle: 0, led: false,
  };
  const self = {
    name: Object.hasOwn(RUSHES, name) ? name : RUSH,
    gait: 'glide',
    left: 0,
    length: 0,
    bars: 0,
    ramp: 0,
    why: null,
    opened: false,
    count: 0,
    rest: 0,
    since: 0,
    reset() {
      Object.assign(s, {
        on: false, grid: 0, heard: 0, quiet: 99, high: 0, from: 0, gone: 0, asks: null, wait: 0, met: false, coming: false, back: 0, last: 0, age: 0, cold: false, idle: 0, led: false,
      });
      Object.assign(self, {
        gait: 'glide', left: 0, length: 0, bars: 0, ramp: 0, why: null, opened: false, count: 0, rest: 0, since: 0,
      });
    },
    step(dt, i) {
      self.opened = false;
      if (i.restart) self.reset();
      if (!R) {
        self.gait = i.beat > BEAT_ON ? 'cruise' : 'glide';
        return self;
      }
      if (i.section) s.grid = 0;
      if (i.beat > BEAT_ON) s.on = true;
      else if (i.beat < BEAT_GONE) s.on = false;
      // a beat that comes back after a quiet stretch opens the time in which a strong part counts as a return
      if (i.audible) s.age += dt;
      if (s.on) {
        if (s.quiet > QUIET_S) {
          s.back = RETURN_BARS;
          s.cold = s.age < QUIET_S;
        }
        s.quiet = 0;
      } else {
        s.quiet += dt;
        if (s.quiet > QUIET_S) s.back = 0;
      }
      s.high = Math.max(i.heat, s.high * Math.exp(-dt * FORGET));
      const rising = i.tension >= RAMP_FROM;
      const hot = i.heat >= HOT && i.heat >= HOT_SHARE * s.high;
      // a drop asks once: from the step it is there or pending until it has been gone
      if (i.drop && !s.coming && !s.met) ask('drop');
      if (!i.drop) s.met = false;
      s.coming = i.drop;
      if (s.back > 0 && i.beat > BEAT_SURE && s.asks === null && self.gait !== 'rush' && (hot || (s.heard >= HEARD_BARS && i.heat >= HOT_SHARE * s.high))) ask('return');
      if (!i.audible) s.asks = null;
      if (self.gait === 'rush') {
        // a break or a silence ends it at once
        s.gone = s.on || rising ? 0 : s.gone + dt;
        if (s.on) s.led = false;
        if (!i.audible || s.gone > (s.led || self.why === 'build' ? LED_S : 0)) close(i);
        else if (i.downbeat && i.ends) close(i);
        else if (i.downbeat) barOfRush(i, hot);
        if (self.gait === 'rush') self.ramp = self.why === 'build' ? Math.min(1, self.ramp + dt / (RAMP_BARS * i.barS)) : 1;
      }
      if (self.gait !== 'rush') {
        self.gait = s.on ? 'cruise' : 'glide';
        if (i.downbeat) s.idle++;
        if (i.downbeat && (s.on || rising)) barOfCruise(i, hot);
      }
      if (i.downbeat) {
        s.grid++;
        if (s.on) s.heard++;
      }
      return self;
    },
  };

  /** A moment asks for a rush: it waits `WAIT_BARS` for a downbeat it may open on. */
  function ask(why) {
    s.asks = why;
    s.wait = WAIT_BARS;
  }

  function open(why, bars, i) {
    self.gait = 'rush';
    self.why = why;
    self.length = within(bars, i.barS);
    self.left = self.length;
    self.bars = 0;
    self.ramp = why === 'build' ? 0 : 1;
    self.opened = true;
    self.count++;
    self.since = 0;
    s.last = self.length;
    s.from = i.heat;
    s.asks = null;
    s.back = 0;
    s.gone = 0;
    s.led = false;
    s.idle = 0;
    if (i.drop) s.met = true;
  }

  function close(i) {
    self.gait = s.on ? 'cruise' : 'glide';
    self.rest = restOf(R, self.bars);
    self.left = 0;
    self.length = 0;
    self.ramp = 0;
    self.since = 0;
    self.why = null;
    // (a drop still on is over: only the next one asks again)
    if (i.drop) s.met = true;
  }

  /** A bar starts in a rush. */
  function barOfRush(i, hot) {
    self.bars++;
    self.left = Math.max(self.length - self.bars, 0);
    if (s.asks !== null) {
      // the drop a ramp led to, or one that fell in a groove's rush: the bars that are left are the drop's, the whole within the most
      if (self.why === 'build' || self.why === 'groove' || self.why === 'due') {
        s.led = self.why === 'build';
        self.why = s.asks;
        self.length = Math.max(self.bars + PHRASE, within(self.bars + R.drop, i.barS));
        self.left = self.length - self.bars;
        s.from = i.heat;
        self.opened = true;
      }
      s.asks = null;
      if (i.drop) s.met = true;
    }
    if (self.left === 0) close(i);
    // a drop that cooled lets go at the end of its least bars, or at a phrase after them
    else if ((self.why === 'drop' || self.why === 'return') && self.bars >= R.least && self.bars % PHRASE === 0 && (i.heat < COOLED * s.from || !hot)) close(i);
  }

  /** A bar starts in a cruise. */
  function barOfCruise(i, hot) {
    self.since++;
    self.rest = Math.max(0, self.rest - 1);
    if (s.back > 0) s.back--;
    if (s.asks !== null && --s.wait < 0) s.asks = null;
    if (i.busy) return;
    const rested = self.count === 0 || s.idle > REST_LEAST;
    if (s.asks !== null) {
      if (rested) open(s.asks, s.asks === 'return' && s.cold ? R.least : R.drop, i);
      return;
    }
    if (i.tension >= RAMP_FROM) {
      if (rested) open('build', RAMP_MOST, i);
      return;
    }
    // a groove's own: hot now and rested, or the beat has gone on for long enough; on a phrase from the section's start
    const due = self.since >= R.due;
    if (s.grid % PHRASE !== 0 || (i.tension > 0 && !due)) return;
    if (due || (hot && self.rest === 0 && self.since >= (self.count === 0 ? HEARD_BARS : 0))) {
      const bars = lengthOf(R, i.seed, self.count, s.last);
      open(due && !hot ? 'due' : 'groove', due ? Math.max(bars, R.least) : bars, i);
    }
  }

  return self;
}
