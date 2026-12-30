/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The slow roll: where one flies through something (a tunnel, the tower of books, a cave, the inside of a wave) the view turns once round its own
// middle, evenly and over many bars. It is no figure of a rush (flight-acro.js): it comes in any music, the rest of the picture goes on beside it,
// and it gives way to a figure at once. What it does follows the music:
//
//   when      on a line of the phrase, once the place has been seen upright, and again after a rest that loud music shortens
//   how long  loud music turns faster: the fewest of `ROLL.bars` that take the seconds asked for at this heat
//   which way brighter than the bars before turns it to the right, darker to the left; the same as before, the other way than last
//   a stop    softer than the bars before, or a third turn in music that goes on the same: half a turn, some bars on its back, the other half.
//             Music that falls away in the first half of a whole turn leaves it on its back too, until the beat is back
//
// It ends upright on a bar line. The end of the place, a silence, a journey, a lower Motion level or a figure that is to come bring the view home
// softly. Pure: no DOM, no clock but the `dt` handed in; the seed only decides the very first way of music that says nothing.
//
//   ROLL                 every number
//   rollWord(text)       what the address's `roll:<text>` asks: `on` (whole turns, again and again), `back` (the same with a stop), `off`, or null
//   createRoll({ word }) `step(dt, input)` moves it and returns itself: `name` (`whole`, `stop` or null), `roll` (radians, 0 upright), `dir` (1 to the
//                        right, -1 to the left), `bars`, `left` (its bars still to go), `began` (true in the step one starts), `homing`, `count`, `still` (how much of
//                        the view's other tilts it takes away, 0 to 1)
//
// `input`: `downbeat` (a bar starts in this step), `beat` (the director's beat phase), `bpm`, `heat` (0 to 1), `loud` and `cent` (the features: how loud,
// how bright), `part` (the director's section), `gone` (no sound), `full` (Full motion, the shots on), `inside` (one flies through something), `busy` (a
// journey), `hold` (something else turns the picture or has the drop: none begins, one that is on goes on), `figure` (a figure is on or to come), `left` (the bars before the scene may change), `grid`
// (the bar of the section's phrase, 0 its first), `seed`, `restart` (a new track).

import { even } from './flight-acro.js';
import { hashStr, mulberry } from './rng.js';
import { clamp, lerp, near } from './num.js';

const TAU = 2 * Math.PI;

export const ROLL = Object.freeze({
  /** The bars of a whole turn, and the seconds it takes at the least in the softest music and in the loudest. */
  bars: Object.freeze([8, 12, 16]), seconds: Object.freeze([22, 13]),
  /** The bars of a stop's two halves, those on its back between them, and the most of those while the music stays away. */
  half: 4, back: 4, backMost: 16,
  /** The bars the place is seen upright first, and the bars upright between two, in the softest music and in the loudest. */
  first: 2, rest: Object.freeze([8, 4]),
  /** The bars from one line of the phrase to the next. */
  line: 4,
  /** What counts as brighter or darker, and as softer, than the four bars before (a share of them). */
  bright: 0.05, soft: 0.8,
  /** The music is away under this share of what the song usually has; the bars that usual is a mean of. */
  away: 0.5, usual: 24,
  /** The whole turns in a row after which steady music has one with a stop. */
  wholes: 2,
  /** How much of the view's other tilts (the lean into a bend, a kick's) goes quiet beside it. */
  still: 0.85,
  /** The way home: its seconds, and as many more for half a turn; from where on it goes on round (radians). */
  homeS: 1.2, homeMoreS: 2.6, on: (150 * Math.PI) / 180,
});

/** The bars behind that the music is compared over: four against the four before. */
const HEARD = 8;
/** How far the count of beats leans to the director's own phase (a share of the rate), and the beats off at which it starts over from it. */
const LOCK = 0.25;
const LOST = 2;
/** How fast the other tilts go quiet and come back (a second). */
const STILL_RATE = 1.2;
/** Seconds without a bar line after which the beat phase alone counts the bars (music with no beat to hear). */
const LINE_LOST_S = 4;

export const rollWord = (text) => (['on', 'back', 'off'].includes(text) ? text : null);

export function createRoll({ word = null } = {}) {
  const louds = new Float64Array(HEARD);
  const cents = new Float64Array(HEARD);
  const rest = () => ({
    // the leg on (`turn`, `up`, `back`, `on`, `settle`, `home`), its place and length in beats (an eased one's in seconds), where it began on the beat; its ends and speed; the beats on the back so far
    leg: null, pos: 0, total: 0, at: NaN, from: 0, to: 0, speed: 0, rate: 0, held: 0,
    // the bars upright and inside, the whole turns since the last stop, whether the music was away in the last bar
    upright: 99, inside: 0, wholes: 0, away: false,
    // whether it hangs on its back for the beat to come back
    owed: false,
    // the bar being heard: its seconds and sums; the bars heard, the song's usual loudness; the seconds since a bar line, the bar of the beat phase
    dt: 0, loud: 0, cent: 0, heard: 0, usual: 0, quiet: 0, bar: null,
  });
  const none = () => ({
    name: null, roll: 0, dir: 1, bars: 0, left: 0, began: false, homing: false, count: 0, still: 0,
  });
  const s = rest();
  const self = {
    ...none(),
    reset() {
      Object.assign(s, rest());
      Object.assign(self, none());
    },
    step(dt, i) {
      self.began = false;
      if (i.restart) self.reset();
      s.dt += dt;
      s.loud += (i.loud ?? 0) * dt;
      s.cent += (i.cent ?? 0) * dt;
      if (self.name !== null) move(dt, i);
      self.still += ((self.name !== null ? ROLL.still : 0) - self.still) * near(dt, STILL_RATE);
      if (barStarts(dt, i)) bar(i);
      return self;
    },
  };

  /** Whether a bar starts in this step: a bar line of the beat, else (none for a while) the beat phase's own. */
  function barStarts(dt, i) {
    const at = Number.isFinite(i.beat) ? Math.floor(i.beat / 4) : null;
    const over = at !== null && s.bar !== null && at !== s.bar;
    s.bar = at;
    s.quiet = i.downbeat ? 0 : s.quiet + dt;
    return i.downbeat || (over && s.quiet > LINE_LOST_S);
  }

  /** The bar just heard goes into the memory. */
  function hear() {
    if (!(s.dt > 0)) return;
    const loud = s.loud / s.dt;
    louds[s.heard % HEARD] = loud;
    cents[s.heard % HEARD] = s.cent / s.dt;
    s.usual = s.heard === 0 ? loud : s.usual + (loud - s.usual) / Math.min(s.heard + 1, ROLL.usual);
    s.heard++;
    s.dt = 0;
    s.loud = 0;
    s.cent = 0;
  }

  /** The last four bars over the four before them. */
  function against(list) {
    if (s.heard < HEARD / 2 + 1) return 1;
    const before = Math.min(s.heard - 4, 4);
    let a = 0;
    let b = 0;
    for (let k = 1; k <= 4; k++) a += list[(s.heard - k) % HEARD] / 4;
    for (let k = 5; k < 5 + before; k++) b += list[(s.heard - k) % HEARD] / before;
    return b > 1e-4 ? a / b : 1;
  }

  /** A bar starts. */
  function bar(i) {
    hear();
    const last = louds[(s.heard - 1 + HEARD) % HEARD];
    const low = ROLL.away * s.usual;
    s.away = i.part === 'break' || (s.heard > 4 && last < low && (i.loud ?? 0) < low);
    s.inside = i.inside ? s.inside + 1 : 0;
    if (self.name === null) {
      s.upright++;
      if (word !== 'off' && may(i)) begin(i);
    } else if (s.leg === 'back') {
      const held = Math.round(s.held / 4);
      const over = held >= ROLL.back && !(s.away && held < ROLL.backMost);
      // (a beat that is back takes it on at once, and it is upright again before the scene goes)
      if (over || (s.owed && !s.away) || i.left <= ROLL.half) leg('on', ROLL.half * 4, i);
    } else if (s.leg === 'turn' && s.away && s.rate !== 0 && Math.abs(self.roll) < TAU * 0.4 && i.left > ROLL.half) settle(240 / (i.bpm > 0 ? i.bpm : 120));
  }

  function may(i) {
    if (!i.full || !i.inside || i.gone || i.busy || i.hold || i.figure) return false;
    if (word !== null) return s.inside > 1 && s.upright > 1;
    if (s.inside <= ROLL.first || i.left < ROLL.bars[0]) return false;
    if (s.upright < Math.round(lerp(ROLL.rest[0], ROLL.rest[1], clamp(i.heat)))) return false;
    return !Number.isFinite(i.grid) || i.grid % ROLL.line === 0;
  }

  /** One begins: the music of the last bars says what it is. */
  function begin(i) {
    const seconds = lerp(ROLL.seconds[0], ROLL.seconds[1], clamp(i.heat));
    const barS = 240 / (i.bpm > 0 ? i.bpm : 120);
    const room = ROLL.bars.filter((b) => b <= i.left);
    const bars = room.find((b) => b * barS >= seconds) ?? room.at(-1) ?? ROLL.bars[0];
    const stopBars = 2 * ROLL.half + ROLL.back;
    const stop = word === 'back' || (word === null && stopBars <= i.left && (s.away || against(louds) < ROLL.soft || s.wholes >= ROLL.wholes));
    const tone = against(cents);
    const other = self.count > 0 ? -self.dir : mulberry(hashStr(`roll:${i.seed}`))() < 0.5 ? -1 : 1;
    self.dir = tone > 1 + ROLL.bright ? 1 : tone < 1 - ROLL.bright ? -1 : other;
    self.name = stop ? 'stop' : 'whole';
    self.bars = stop ? stopBars : bars;
    self.left = self.bars;
    self.began = true;
    self.homing = false;
    self.count++;
    s.wholes = stop ? 0 : s.wholes + 1;
    s.held = 0;
    s.owed = false;
    s.rate = 0;
    leg(stop ? 'up' : 'turn', (stop ? ROLL.half : bars) * 4, i);
  }

  function leg(name, beats, i) {
    s.leg = name;
    s.pos = 0;
    s.total = beats;
    s.at = Number.isFinite(i.beat) ? Math.round(i.beat) : NaN;
    s.from = self.roll;
    s.to = self.dir * (name === 'up' ? TAU / 2 : TAU);
  }

  /** From where it is on to its back in the bars of a stop's half at the most, from the speed it has to none (`barS` a bar's seconds). */
  function settle(barS) {
    s.leg = 'settle';
    s.pos = 0;
    s.from = self.roll;
    s.to = (self.dir * TAU) / 2;
    const way = Math.abs(s.to - s.from) / TAU;
    s.total = barS * Math.min(ROLL.half, 1.5 * way * self.bars); // (seconds)
    s.speed = clamp(s.rate * s.total, -3 * way * TAU, 3 * way * TAU);
    s.owed = true;
    s.wholes = 0;
    self.name = 'stop';
  }

  /** Home from where it is, with the turn it has: on round once it is nearly on its back, else back. */
  function home() {
    s.leg = 'home';
    s.pos = 0;
    s.from = self.roll;
    s.to = Math.abs(self.roll) > ROLL.on ? self.dir * TAU : 0;
    const way = s.to - s.from;
    s.total = ROLL.homeS + (ROLL.homeMoreS * Math.abs(way)) / Math.PI;
    // (no more of its speed than the curve can take without swinging past the end)
    s.speed = clamp(s.rate * s.total, -3 * Math.abs(way), 3 * Math.abs(way));
    self.homing = true;
    self.left = 0;
  }

  function done() {
    self.name = null;
    self.homing = false;
    self.roll = 0;
    self.left = 0;
    self.bars = 0;
    s.leg = null;
    s.rate = 0;
    s.upright = 0;
  }

  function move(dt, i) {
    if (!self.homing && (!i.full || !i.inside || i.gone || i.busy || i.figure)) home();
    const beats = (dt * (i.bpm > 0 ? i.bpm : 120)) / 60;
    let roll = self.roll;
    if (s.leg === 'home' || s.leg === 'settle') {
      s.pos += dt;
      const x = clamp(s.pos / s.total);
      const y = 1 - x;
      roll = s.from * (1 + 2 * x) * y * y + s.speed * x * y * y + s.to * x * x * (3 - 2 * x);
      if (x >= 1) {
        if (s.leg === 'home') {
          done();
          return;
        }
        s.leg = 'back';
        s.held = 0;
        roll = s.to;
      }
    } else if (s.leg === 'back') s.held += beats;
    else {
      s.pos += beats * lean(i);
      roll = s.from + (s.to - s.from) * even(s.pos / s.total);
      if (s.pos >= s.total) {
        if (s.leg !== 'up') {
          done();
          return;
        }
        s.leg = 'back';
        s.held = 0;
      }
    }
    if (dt > 0) s.rate = (roll - self.roll) / dt;
    self.roll = roll;
    const togo = s.leg === 'up' ? (s.total - s.pos) / 4 + ROLL.back + ROLL.half : s.leg === 'back' || s.leg === 'settle' ? Math.max(ROLL.back - s.held / 4, 0) + ROLL.half : (s.total - s.pos) / 4;
    self.left = self.homing ? 0 : Math.max(1, Math.ceil(togo - 1e-3));
  }

  /** The rate the count of beats takes to stay with the director's phase (a turn ends on a bar line). */
  function lean(i) {
    if (!Number.isFinite(i.beat)) return 1;
    let off = i.beat - s.at - s.pos;
    if (!(Math.abs(off) <= LOST)) {
      s.at = i.beat - s.pos;
      off = 0;
    }
    return 1 + clamp(off, -LOCK, LOCK);
  }

  return self;
}
