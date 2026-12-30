/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The camera's figures: now and then, in a rush, the flight turns over. A figure starts on a downbeat, lasts a counted number of bars and
// ends level on a downbeat; what it turns is the picture about the middle of the view, so the eye keeps the point it flies to. While one
// runs the rest of the camera is quiet (`still`): no other tilt, no punch of the lens, no shove of a kick. A break, a silence, a journey
// or a lower Motion level brings the view home at once, softly: on over the top when it is past a quarter turn, else back. Pure: no DOM,
// no clock but the `dt` handed in, seeded draws only; a step allocates nothing but at a plan.
//
//   TURNS                the figures: `upsidedown` (half a turn in a beat or two, the flight goes on on its back, and turns on to upright),
//                        `corkscrew` (one slow even turn), `quarters` (a quarter turn on each downbeat, still in between), `over` (up, over the
//                        top on its back, down and level), `helix` (round the flight line in a wide circle, its back to the outside), `knife`
//                        (one bend flown on edge)
//   turnWord(text)       what the address's `turn:<text>` asks: a figure's name (that one again and again), `off`, `more` (twice as often),
//                        a number of degrees (the view held turned by so much, for stills), or null
//   poseOf(name, p, n, h, out)   the figure `name` `p` beats into its `n`, half a turn taking `h` beats: writes `out.roll` (radians, a whole
//                        turn at the end; the knife's comes back to 0), `out.pitch` (radians the view looks up), `out.lift` and `out.side`
//                        (units over and beside the flight's own place)
//   halfTurnBeats(bpm)   the beats half a turn takes: the least of 1, 2 and 4 that is `HALF_S` seconds or more
//   createAcro({ word }) `step(dt, input)` moves it and returns itself: `name` (the figure on, or null), `left` (its bars still to go, this one
//                        counted), `bars`, `planned` (the one a rush will show, or null), `roll`, `pitch`, `lift`, `side` (0 at rest), `still` (0 to 1: how
//                        quiet the rest of the camera is), `began` (true in the step a figure starts), `count` (figures so far), `homing`
//
// `input`: `downbeat` (a bar starts in this step), `beat` (the director's beat phase), `bpm`, `heat` (0 to 1), `gait` (flight-gait.js's), `full` (Full motion,
// the shots on), `gone` (a break or a silence), `busy` (a journey, a moment, another big effect), `offers` (which figures the scene has
// room for: `offersOf`), `bend` (how far the bend of the bar ahead leans the flight, radians, signed; 0 when it is none), `sceneLeft` (the bars before the scene may change), `seed`, `restart` (a new track), `vj` (its `fresh`, `seen`, `heard` and `leans`).

import { hashStr, mulberry } from './rng.js';
import { clamp, ease as smooth3 } from './num.js';
import { along, sideOf } from './by-ear.js';

const TAU = 2 * Math.PI;
/** What a figure moves. */
const PARTS = Object.freeze(['roll', 'pitch', 'lift', 'side']);
const smooth5 = (x) => x * x * x * (10 + x * (6 * x - 15));

/** The figures. `bars`: the lengths it may take; `strong`: one of the big ones, whose first in a song waits for a peak; `whole`: it ends a
 * whole turn on, so past a quarter turn the way home goes on round. */
const figure = (bars, strong, whole = true) => Object.freeze({ bars: Object.freeze(bars), strong, whole });
const FIGURES = Object.freeze({
  upsidedown: figure([4, 8], true),
  corkscrew: figure([4, 8], false),
  quarters: figure([4], false),
  over: figure([4], true),
  helix: figure([4, 8], true),
  knife: figure([1], false, false),
});
export const TURNS = Object.freeze(Object.keys(FIGURES));
/** From a bass that hits and is gone to one that holds on between the beats: the turns in steps, then the long even ones. */
export const TURNS_BY_BASS = Object.freeze(['quarters', 'knife', 'over', 'upsidedown', 'helix', 'corkscrew']);

/** Half a turn takes at least this long (seconds). */
const HALF_S = 0.8;
export const halfTurnBeats = (bpm) => [1, 2, 4].find((beats) => (beats * 60) / bpm >= HALF_S) ?? 4;

/** One even turn, 0 to 1 over 0 to 1: at a steady rate but for the first and the last `RAMP` of it. */
const RAMP = 0.14;
const rampOf = (u) => u * u * u * (1 - u / 2);
export function even(x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  if (x < RAMP) return (RAMP * rampOf(x / RAMP)) / (1 - RAMP);
  if (x > 1 - RAMP) return 1 - (RAMP * rampOf((1 - x) / RAMP)) / (1 - RAMP);
  return (x - RAMP / 2) / (1 - RAMP);
}

/** Over the top: how high it goes over the flight's own place (units), how far the view looks up on the way there and down on the way back
 * (radians), and the share of the figure over which the view leaves level and comes back to it. */
const OVER_LIFT = 26;
const OVER_UP = 0.5;
const OVER_DOWN = 0.42;
const OVER_EASE = 0.14;
/** The helix' half width (units), and how far the view looks down to the line from its top (radians). */
const HELIX = 8;
const HELIX_LOOK = 0.24;
/** On edge (radians), and the lean of a bend from which it is worth one. */
const EDGE = (80 * Math.PI) / 180;
export const BEND = 0.22;

export function poseOf(name, p, n, h, out) {
  const x = clamp(p / n);
  out.pitch = 0;
  out.lift = 0;
  out.side = 0;
  if (name === 'upsidedown') out.roll = (TAU / 2) * (smooth5(clamp(p / h)) + smooth5(clamp((p - n + h) / h)));
  else if (name === 'quarters') {
    out.roll = 0;
    for (let bar = 0; bar < 4; bar++) out.roll += (TAU / 4) * smooth5(clamp((p - (bar * n) / 4) / (h / 2)));
  } else if (name === 'over') {
    const s = Math.sin(Math.PI * x);
    out.lift = OVER_LIFT * s * s;
    out.pitch = Math.sin(TAU * x) * (x < 0.5 ? OVER_UP : OVER_DOWN) * smooth3(clamp(x / OVER_EASE)) * smooth3(clamp((1 - x) / OVER_EASE));
    out.roll = (TAU / 2) * (smooth5(clamp((x - 0.2) / 0.26)) + smooth5(clamp((x - 0.54) / 0.26)));
  } else if (name === 'helix') {
    out.roll = TAU * even(x);
    const up = 1 - Math.cos(out.roll);
    out.side = HELIX * Math.sin(out.roll);
    out.lift = HELIX * up;
    out.pitch = (-HELIX_LOOK * up) / 2;
  } else if (name === 'knife') out.roll = EDGE * smooth5(clamp(p / (h / 2))) * smooth5(clamp((n - p) / (h / 2)));
  else out.roll = TAU * even(x);
  return out;
}

/** What a scene has room for, what suits it best first. `kind` its world, `place` a drawn place's name, `room` whether that is a room,
 * `tube` whether it is a tube, `mirror` whether the picture is folded about the horizon (a view on its back is the same picture there),
 * `roof` whether something hangs over the flight, `forest` whether it flies low through trees, `water` whether water lies wide round it. A
 * slow turn wants lines or a clear horizon to be seen by: water, a tube, the stars; among trees it is only busy. */
const OPEN = Object.freeze(['upsidedown', 'over', 'helix', 'knife', 'quarters', 'corkscrew']);
const WATER = Object.freeze(['upsidedown', 'corkscrew', 'over', 'helix', 'quarters', 'knife']);
const TREES = Object.freeze(['knife', 'upsidedown', 'quarters']);
/** Space and a tube have no up: staying on one's back there is not seen, only the turning is; a helix in space looks like a corkscrew. */
const STARS = Object.freeze(['corkscrew', 'over', 'quarters']);
const DEEP = Object.freeze(['corkscrew', 'upsidedown', 'helix', 'quarters']);
const TUBE = Object.freeze(['corkscrew', 'quarters']);
const ROOM = Object.freeze(['corkscrew', 'upsidedown', 'quarters']);
const FOLDED = Object.freeze(['corkscrew', 'quarters']);
const LOW = Object.freeze(['knife', 'upsidedown', 'corkscrew', 'quarters']);
const DEEPS = Object.freeze(['sky', 'underwater']);
export function offersOf(scene, into = []) {
  into.length = 0;
  const list = scene.mirror ? FOLDED : scene.room ? ROOM : scene.tube ? TUBE : scene.roof || scene.place ? LOW : scene.forest ? TREES : scene.kind === 'space' ? STARS : DEEPS.includes(scene.kind) ? DEEP : scene.water ? WATER : OPEN;
  for (const name of list) into.push(name);
  return into;
}

/** A song's peaks all have a figure; of the other rushes one in this many at the most; the bars the flight stays upright between two; the bars of beat a song has to have had before a
 * drop counts as its peak; the rush from which a song has one without a drop, and the bars since its last drop that takes. */
const ONE_IN = 3;
const UPRIGHT = 16;
const PEAK_BARS = 24;
const PEAK_RUSH = 4;
const DROP_BARS = 48;
/** A figure asked for by name comes again after this many bars. */
const AGAIN = 4;
/** How far the draw leans to the figures that suit the scene best (a power: 1 none). */
const SUITS = 1.6;
/** The bars a planned figure waits for whatever has the picture (it takes a shorter length then, if the rush has no more room). */
const PATIENCE = 4;
/** The way home: the seconds it takes, and as much more for half a turn. */
const HOME_S = 0.9;
const HOME_MORE_S = 1.2;
/** The beats the rest of the camera goes quiet over, stays quiet after a figure, and comes back over. */
const QUIET_IN = 1;
const QUIET_AFTER = 2;
const QUIET_OUT = 8;
/** How far the count of beats leans to the director's own phase (a share of the rate), and the beats off at which it starts over from it. */
const LOCK = 0.35;
const LOST = 2;

export function turnWord(text) {
  if (TURNS.includes(text) || text === 'off' || text === 'more') return text;
  return /^-?\d{1,3}$/.test(text ?? '') && Math.abs(Number(text)) <= 360 ? Number(text) : null;
}

export function createAcro({ word = null } = {}) {
  const only = TURNS.includes(word) ? word : null;
  const held = typeof word === 'number' ? (word * Math.PI) / 180 : null;
  const pose = {
    roll: 0, pitch: 0, lift: 0, side: 0,
  };
  const rest = () => ({
    // the figure's place in beats, its length, half a turn's beats, its side and the beat it began on
    pos: 0, total: 0, half: 2, dir: 1, at: 0, rate: [0, 0, 0, 0], whole: true,
    // the plan: the bars to its start, the figure's bars and the bars it waited; whether a peak still waits for its own
    wait: 0, bars: 0, late: 0, owed: false,
    // the last rush with a figure, the bars upright, the bars heard, whether a big one was shown and the bar of the last drop
    last: -ONE_IN, upright: UPRIGHT, heard: 0, strong: false, back: false, drop: -DROP_BARS,
    // the way home: from where, how fast, to where, its seconds and its age
    from: [0, 0, 0, 0], speed: [0, 0, 0, 0], to: 0, dur: 0, age: 0,
    quiet: 0, after: 0,
  });
  const s = rest();
  const none = () => ({
    name: null, left: 0, bars: 0, planned: null, roll: 0, pitch: 0, lift: 0, side: 0, still: 0, began: false, homing: false, count: 0,
  });
  const self = {
    ...none(),
    reset() {
      Object.assign(s, rest());
      Object.assign(self, none());
    },
    step(dt, i) {
      self.began = false;
      if (i.restart) self.reset();
      if (held !== null) {
        self.roll = i.full ? held : 0;
        self.still = i.full ? 1 : 0;
        return self;
      }
      if (self.homing) homeStep(dt);
      else if (self.name !== null) run(dt, i);
      if (i.downbeat) bar(i);
      quietStep(dt, i);
      return self;
    },
  };

  function quietStep(dt, i) {
    const beats = (dt * Math.max(i.bpm, 60)) / 60;
    if (self.name !== null) {
      s.quiet = Math.min(1, s.quiet + beats / QUIET_IN);
      s.after = QUIET_AFTER;
    } else if (s.after > 0) s.after -= beats;
    else s.quiet = Math.max(0, s.quiet - beats / QUIET_OUT);
    self.still = smooth3(s.quiet);
  }

  /** The figure moves on with the beat. */
  function run(dt, i) {
    if (!i.full || i.gone || i.busy) {
      home();
      homeStep(dt);
      return;
    }
    const rate = (i.bpm > 0 ? i.bpm : 120) / 60;
    let off = 0;
    if (Number.isFinite(i.beat)) {
      off = i.beat - s.at - s.pos;
      if (!(Math.abs(off) <= LOST)) {
        s.at = i.beat - s.pos;
        off = 0;
      }
    }
    s.pos += dt * rate * (1 + clamp(off, -LOCK, LOCK));
    if (s.pos >= s.total) {
      done();
      return;
    }
    poseOf(self.name, s.pos, s.total, s.half, pose);
    pose.roll *= s.dir;
    pose.side *= s.dir;
    for (let k = 0; k < 4; k++) {
      const part = PARTS[k];
      if (dt > 0) s.rate[k] = (pose[part] - self[part]) / dt;
      self[part] = pose[part];
    }
    self.left = Math.max(1, Math.ceil((s.total - s.pos) / 4 - 1e-3));
  }

  /** The way home from where the view is, with the turn it has: on to upright past a quarter turn, else back. */
  function home() {
    self.homing = true;
    self.left = 0;
    s.to = s.whole && Math.abs(self.roll) > TAU / 4 ? s.dir * TAU : 0;
    s.dur = HOME_S + (HOME_MORE_S * Math.max(Math.abs(s.to - self.roll) / Math.PI, self.lift / OVER_LIFT));
    s.age = 0;
    for (let k = 0; k < 4; k++) {
      s.from[k] = self[PARTS[k]];
      // (no more of its speed than the curve can take without swinging past the end)
      const way = Math.abs((k === 0 ? s.to : 0) - s.from[k]);
      s.speed[k] = clamp(s.rate[k] * s.dur, -3 * way, 3 * way);
    }
  }

  function homeStep(dt) {
    s.age += dt;
    const x = clamp(s.age / s.dur);
    if (x >= 1) {
      done();
      return;
    }
    const y = 1 - x;
    for (let k = 0; k < 4; k++) self[PARTS[k]] = s.from[k] * (1 + 2 * x) * y * y + s.speed[k] * x * y * y + (k === 0 ? s.to * x * x * (3 - 2 * x) : 0);
  }

  /** Level again: the whole turn drops out. */
  function done() {
    self.name = null;
    self.homing = false;
    self.left = 0;
    self.bars = 0;
    for (let k = 0; k < 4; k++) {
      self[PARTS[k]] = 0;
      s.rate[k] = 0;
    }
    s.upright = 0;
  }

  /** A bar starts. */
  function bar(i) {
    const g = i.gait;
    if (g.gait !== 'glide') s.heard++;
    if (g.gait === 'rush' && (g.why === 'drop' || g.why === 'return')) s.drop = s.heard;
    if (self.name !== null) return;
    s.upright++;
    if (word === 'off' || !i.full) {
      self.planned = null;
      return;
    }
    if (only !== null) {
      if (s.upright <= AGAIN || i.busy || !i.offers.includes(only) || (only === 'knife' && !bends(i))) return;
      const { bars } = FIGURES[only];
      begin(only, bars[self.count % bars.length], i);
      return;
    }
    // (a peak's figure that finds no room at its start is asked for again while the rush lasts)
    if (g.gait !== 'rush') s.owed = false;
    if (g.gait === 'rush' && (g.opened || s.owed) && self.planned === null) plan(i);
    if (self.planned === null) return;
    if (s.wait > 0) {
      s.wait--;
      return;
    }
    // (the one on edge waits for a bend, as long as the rush lasts)
    const bent = self.planned !== 'knife' || bends(i);
    if (i.gone || !i.offers.includes(self.planned) || s.late > PATIENCE || (!bent && !(g.left > 1))) self.planned = null; // (`owed` stands for a peak)
    else if (!bent) return;
    else if (i.busy) s.late++;
    else begin(self.planned, s.late > 0 ? longest(self.planned, Math.max(g.left, 4)) : s.bars, i);
  }

  /** The longest of a figure's lengths that `room` bars hold. */
  const longest = (name, room) => FIGURES[name].bars.reduce((most, b) => (b <= room && b > most ? b : most), FIGURES[name].bars[0]);
  const bends = (i) => Math.abs(i.bend ?? 0) >= BEND;

  /** A rush opened: whether it has a figure, which, how long and from which of its bars. */
  function plan(i) {
    const g = i.gait;
    // (a build's ramp waits for its drop)
    if (g.why === 'build') return;
    const more = word === 'more';
    const peak = ((g.why === 'drop' || g.why === 'return') && s.heard >= PEAK_BARS) || (!s.strong && g.count >= PEAK_RUSH && s.heard - s.drop >= DROP_BARS);
    s.owed = peak;
    const apart = more ? 1 + (self.count % 2) : peak ? 1 : ONE_IN;
    if (s.upright < (more ? UPRIGHT / 2 : UPRIGHT) || g.count - s.last < apart) return;
    if (!peak && g.count < 2 && !more) return;
    const rnd = mulberry(hashStr(`turn:${i.seed}:${g.count}`));
    const room = Math.min(g.left, i.sceneLeft);
    const fits = (name) => FIGURES[name].bars.some((b) => b <= room);
    // a peak has a big one; before the first of those a small one may come
    const free = i.offers.filter((name) => fits(name) && (peak || s.strong || !FIGURES[name].strong));
    const big = peak ? free.filter((name) => FIGURES[name].strong) : free;
    const names = big.length ? big : free;
    if (!names.length) return;
    const first = Math.floor(rnd() ** SUITS * names.length); // (what suits the scene comes first more often)
    const ranked = names.map((_, k) => names[(first + k) % names.length]);
    // (the first peak that shows it is flown on its back)
    const name = peak && !s.back && names.includes('upsidedown') ? 'upsidedown' : i.vj?.fresh ? i.vj.fresh('turn', ranked, byBass(i, names)) : ranked[0];
    const lengths = FIGURES[name].bars.filter((b) => b <= room);
    s.bars = peak || rnd() < 0.5 ? lengths[lengths.length - 1] : lengths[0];
    // the speed first, then the turn, then level again before the rush ends
    s.wait = 2 * Math.floor((room - s.bars) / 4);
    s.late = 0;
    self.planned = name;
  }

  function byBass(i, names) {
    const heard = i.vj.heard?.();
    return heard ? along(TURNS_BY_BASS.filter((name) => names.includes(name)), heard.hum) : null;
  }

  function begin(name, bars, i) {
    self.name = name;
    self.bars = bars;
    self.left = bars;
    self.planned = null;
    self.began = true;
    self.homing = false;
    self.count++;
    i.vj?.seen?.('turn', name);
    if (FIGURES[name].strong) s.strong = true;
    if (name === 'upsidedown') s.back = true;
    s.last = i.gait.count;
    s.owed = false;
    s.pos = 0;
    s.total = bars * 4;
    s.half = halfTurnBeats(i.bpm > 0 ? i.bpm : 120);
    s.at = Number.isFinite(i.beat) ? Math.round(i.beat) : NaN;
    s.rate.fill(0);
    s.whole = FIGURES[name].whole;
    // (on edge it leans into the bend)
    // (on over toward the louder side: a camera that rolls by a positive angle goes over to the left)
    s.dir = name === 'knife' ? Math.sign(i.bend) || 1 : sideOf(-(i.vj?.leans?.() ?? 0), `turnway:${i.seed}:${self.count}`);
  }

  return self;
}
