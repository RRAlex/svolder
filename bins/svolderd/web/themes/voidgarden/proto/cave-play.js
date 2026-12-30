/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What the cave of light plays (kind-cave.js draws it): where its light comes from and where it goes, from the song as proto/score.js tells
// it. Pure numbers: no three, no DOM, no clock.
//
// The cave has five lights: the river, the crystals on its two banks, the shafts of day through the open roofs, the glow worms, and rings of
// light that pass through the rock. A stroke (./acts.js) is one of them lit on a beat:
//   groove   the river's light runs ahead from under the flight on the kick; the crystals answer the snare, one bank and then the other
//   build    the light goes out from the far end toward the flight, a step on every beat, until the glow worms alone are left
//   breath   they too go down, and hang still
//   drop     all of it is back on the one: a wave from under the flight out through the river and up the walls; then a figure every
//            `SCORE.turn` beats, each another of the lights while the rest stand back (`FIGURES`)
//   break    the worms, their threads swinging slowly, and one shaft of day
//   free     music without a beat, or nothing that may answer: `on` is 0, the scene moves by its bands alone
// The threads of the worms swing all the while, from side to side with the beat, slowly in a break.
//
//   createCave({ seed, turn })   `{ on, mode, figure, level, out, edge, low, rock, gem, shaft, worm, swing, flip, step(song), lit(d), flare(side, d), opens(j, of), reset(), strokes }`
//     Distances are units ahead of the camera.
//     `level`   what each light has by itself: `[river, crystals, shafts, worms, the air's own]`
//     `out`     there is light up to this far, and `edge` how brightly its end glows
//     `low`     three waves along the river, `rock` two rings through the rock: `(where, 1 away from you or -1 toward you, strength, length of its tail)`
//     `gem`     `[age, strength]` of the last stroke of the left crystals, then of the right ones; `worm` the same of the worms
//     `shaft`   what the strokes of the three shafts give; `opens(j, of)` what the open roof `j` has of them, counted from the next one ahead, where `of` lie
//               ahead (a stroke more than those begins again at the next one; `j` under 0, behind the flight: what all three give); `one` how far only the next one is open
//     `swing`   the threads' lean, as the cosine and the sine part of a wave along the cave; `flip` 0 or 1: which way round the river is coloured

import { BREAK, BUILD, createActs, DROP, ease, GROOVE, LONG_AGO, partsOf } from './acts.js';
import { SCORE } from './score.js';
import { lerp as mix, smooth } from '../num.js';

/** What each light has by itself in a part: the river, the crystals, the shafts, the worms, the air's own. */
const lights = (river, gems, shafts, worms, air) => Object.freeze([river, gems, shafts, worms, air]);
export const CAVE = Object.freeze({
  groove: lights(0.62, 0.3, 0.9, 1, 0.9),
  build: lights(0.65, 0.35, 0.9, 1.3, 0.85),
  drop: lights(0.9, 0.7, 1.1, 1, 1.1),
  break: lights(0.08, 0.05, 1.8, 2, 0.35),
  /** Under a drop's figures: the one that plays has a little more. */
  flood: lights(0.28, 0.05, 0.12, 0.5, 0.45),
  gems: lights(0.1, 0.1, 0.1, 0.5, 0.35),
  shafts: lights(0.12, 0.05, 0.1, 0.4, 0.35),
  rings: lights(0.14, 0.05, 0.1, 0.5, 0.35),
  roof: lights(0.09, 0.05, 0.08, 1.1, 0.3),
  /** How much brighter the air is when the shafts have their beat. */
  day: 3.2,
  /** The river's waves and the rings through the rock: units a second. */
  run: 135,
  ring: 120,
  /** How far there is light, and how fast it comes back in a drop, units a second; the wave begins so far ahead. */
  far: 230,
  dawn: 240,
  from: 16,
  /** The way of the darkness in a step is made in this last part of a beat. */
  steps: 0.3,
  /** The threads' lean with the beat, and in a break. */
  sway: 0.3,
  slow: 0.5,
});
/** The figures of a drop, and the music that calls for each (./figures.js). */
export const CALLS = Object.freeze({
  flood: { hum: 1, bass: 1 }, // long, heavy bass notes: the river
  gems: { kick: 0, hats: 1 }, // the snare leads, many hats: the stones of one bank, then of the other
  shafts: { climb: 1, tune: 1 }, // a clear melody that rises: one shaft of day after another
  rings: { kick: 1, loud: 1 }, // a loud, bare kick: rings through the rock
  roof: { dense: 1, tempo: 1 }, // many hits, and quick: the roof, twice a beat
});
export const FIGURES = Object.freeze(Object.keys(CALLS));

const [RIVER, ROCK, GEMS, SHAFT, WORMS] = ['river', 'rock', 'gems', 'shaft', 'worms'];
const LEFT = 0;
const RIGHT = 1;
const BOTH = 2;
const ALL = 3;
/** The order the shafts light up in where the low leads, and where the high does. */
const SHAFTS = Object.freeze([Object.freeze([2, 1, 0, ALL]), Object.freeze([0, 1, 2, ALL])]);
/** What the cave remembers: the five levels, how far there is light, how brightly its end glows, the threads' two swings, how far one shaft alone is open, the colours. */
const [L0, , , , , OUT, EDGE, SWAY, SLOW, ONE, FLIP] = Array(11).keys();

export function createCave({ seed = 0, turn: beats = SCORE.turn } = {}) {
  const acts = createActs({
    seed, name: 'lights', calls: CALLS, turn: beats, beat: strike, change, remember, numbers: [...CAVE.groove, CAVE.far, 0, 0, 0, 0, 0],
  });
  const { now: own, strokes, put } = acts;
  const s = {};
  const self = {
    on: 0, mode: 'free', figure: null, strokes, level: new Float32Array(5), out: CAVE.far, edge: 0, low: new Float32Array(12), rock: new Float32Array(8),
    gem: new Float32Array(4), worm: new Float32Array(2), shaft: new Float32Array(3), one: 0, swing: new Float32Array(2), flip: 0,
  };

  self.reset = () => {
    Object.assign(s, { beat: null, was: CAVE.far, next: CAVE.far, build: 0 });
    acts.reset();
    tell(null);
  };

  /** The strokes of the beat `at`, the beat `b` of a figure. (`how`: a wave goes away from you, 1, or comes toward you and is there on the beat, -1; which
   * shaft; `side` which bank.) */
  function strike(song, at, mode, n, b, figure) {
    if (mode === BUILD) {
      const parts = partsOf(song.build);
      for (let i = 0; i < parts; i++) put(song, at + i / parts, (0.35 + 0.5 * song.build) * (i ? 0.7 : 1), WORMS);
      return;
    }
    if (n === 0) {
      const much = b === 0 ? 1.1 : 0.8;
      put(song, at, much, RIVER, 1);
      put(song, at, much, ROCK, 1);
      put(song, at, much, GEMS, 0, BOTH);
      if (b === 0) { put(song, at, 1.2, SHAFT, ALL); put(song, at, 1.2, WORMS); }
      return;
    }
    // (every change is seen: the river and both banks once)
    if (b === 0) { put(song, at, 0.7, RIVER, 1); if (figure !== 'gems') put(song, at, 0.6, GEMS, 0, BOTH); }
    const four = b % 4;
    // (the bank that begins, the way of the river's first wave, the shaft that is first: with the side, or the low or the high, that leads: ./figures.js `sideOf`)
    const way = acts.wayIn(n);
    if (figure === 'flood') {
      put(song, at, 1.2, RIVER, b % 2 ? -way : way);
      if (four === 3) put(song, at + 0.5, 1, RIVER, 1);
    } else if (figure === 'gems') {
      put(song, at, 1.2, GEMS, 0, (b + (way < 0 ? LEFT : RIGHT)) % 2);
      if (four === 3) put(song, at + 0.5, 1, GEMS, 0, BOTH);
    } else if (figure === 'shafts') put(song, at, 1.2, SHAFT, SHAFTS[way < 0 ? 0 : 1][four]);
    else if (figure === 'rings') {
      put(song, at, 1.2, ROCK, -1);
      if (four === 3) put(song, at + 0.5, 1.2, ROCK, 1);
    } else {
      put(song, at, 1.3, WORMS);
      put(song, at + 0.5, 0.8, WORMS);
    }
  }

  function change(mode) {
    if (mode === BUILD) { s.beat = null; s.was = CAVE.far; s.next = CAVE.far; s.build = 0; }
  }

  /** How far there is light when a build is `x` along. */
  const reach = (x) => mix(CAVE.far * 0.75, -24, smooth(x * 1.04) ** 0.75);

  function remember(live, song, dt, mode, n, b) {
    if (mode === GROOVE) {
      acts.follow(song, song.kicks, 0, 0.9, RIVER, 1);
      acts.follow(song, song.snares, 1, 0.9, GEMS);
    }
    const to = mode === GROOVE ? CAVE.groove : mode === BUILD ? CAVE.build : mode === BREAK ? CAVE.break : mode === DROP && n > 0 ? CAVE[acts.figureIn(n)] : CAVE.drop;
    const quick = mode === DROP ? (n === 0 && b < 1 ? 0.01 : 0.12) : mode === BREAK ? 0.9 : 0.4;
    for (let i = 0; i < 5; i++) ease(live, L0 + i, to[i], dt, quick);
    if (mode === BUILD) {
      // the darkness comes a step nearer in the last part of every beat, and stands till the next
      const beat = Math.floor(song.pos + 1e-3);
      if (beat !== s.beat) {
        s.was = s.beat === null ? Math.min(live[OUT], CAVE.far) : s.next;
        s.next = Math.min(s.was, reach(song.build + Math.max(0, s.beat === null ? 0.02 : song.build - s.build)));
        s.build = song.build;
        s.beat = beat;
      }
      live[OUT] = mix(s.was, s.next, smooth((song.pos - beat - 1 + CAVE.steps) / CAVE.steps));
      ease(live, EDGE, 0.8, dt, 0.5);
    } else if (mode === DROP) {
      live[OUT] = CAVE.from + song.drop.age * CAVE.dawn;
      live[EDGE] = 2.2 * Math.exp(-song.drop.age * 1.6);
    } else {
      ease(live, OUT, CAVE.far * 1.3, dt, 1.2);
      ease(live, EDGE, 0, dt, 0.3);
    }
    ease(live, SWAY, mode === BREAK ? 0 : CAVE.sway, dt, 0.5);
    ease(live, SLOW, mode === BREAK ? CAVE.slow : 0, dt, mode === BREAK ? 1.4 : 0.4);
    ease(live, ONE, mode === BREAK ? 1 : 0, dt, mode === BREAK ? 0.6 : 0.2);
    live[FLIP] = mode === DROP ? n % 2 : 0;
  }

  /** A wave's place in `into` at `k`, `age` seconds after its beat; a weaker one gives way to it. */
  function wave(into, count, age, amp, way, speed, tail) {
    let k = 0;
    for (let i = 1; i < count; i++) if (into[i * 4 + 2] < into[k * 4 + 2]) k = i;
    if (into[k * 4 + 2] >= amp) return;
    into[k * 4] = way > 0 ? 4 + age * speed : -age * speed;
    into[k * 4 + 1] = way;
    into[k * 4 + 2] = amp;
    into[k * 4 + 3] = tail;
  }

  function tell(song) {
    self.on = acts.on;
    self.mode = acts.mode;
    self.figure = acts.figure;
    self.flip = own[FLIP];
    self.one = own[ONE];
    const breath = song?.breath ?? 0;
    const heard = self.mode === 'drop' ? 1 : 1 - breath;
    for (let i = 0; i < 5; i++) self.level[i] = own[L0 + i] * (i === 3 ? 1 - 0.55 * (1 - heard) : heard);
    if (self.mode === 'build') self.level[3] *= 1 + 1.1 * (song?.build ?? 0);
    self.out = own[OUT];
    self.edge = own[EDGE] * heard;
    self.low.fill(0);
    self.rock.fill(0);
    for (let i = 3; i < 12; i += 4) { self.low[i] = 1; if (i < 8) self.rock[i] = 1; } // (a wave that is not there has a length too)
    self.shaft.fill(0);
    self.gem[0] = LONG_AGO; self.gem[1] = 0; self.gem[2] = LONG_AGO; self.gem[3] = 0;
    self.worm[0] = LONG_AGO; self.worm[1] = 0;
    const swing = own[SWAY] * heard;
    const pos = song?.pos ?? 0;
    self.swing[0] = swing * Math.cos(Math.PI * pos) + own[SLOW] * Math.cos((Math.PI * pos) / 4);
    self.swing[1] = swing * Math.sin(Math.PI * pos) + own[SLOW] * Math.sin((Math.PI * pos) / 4);
    if (!song || self.on < 1e-3) return;
    for (let j = 0; j < strokes.length; j++) {
      const k = strokes[j];
      const amp = k.amp * heard;
      const age = song.now - k.at;
      if (k.what === null || amp < 0.02 || age > 3 || age < -1.2) continue;
      if (k.what === RIVER) {
        if (k.how < 0 ? age > -1 : age >= 0) wave(self.low, 3, age, amp * (age < 0 ? smooth(1 + age) : Math.exp(-age * 1.5)), k.how, CAVE.run, k.how < 0 ? 60 : 42);
      } else if (k.what === ROCK) {
        if (k.how < 0 ? age > -1 : age >= 0) wave(self.rock, 2, age, amp * (age < 0 ? smooth(1 + age) : Math.exp(-age * (k.how < 0 ? 5 : 1.4))), k.how, CAVE.ring, 9);
      } else if (age < 0) continue;
      else if (k.what === GEMS) {
        for (let side = LEFT; side <= RIGHT; side++) if ((k.side === BOTH || k.side === side) && age < self.gem[side * 2]) { self.gem[side * 2] = age; self.gem[side * 2 + 1] = amp; }
      } else if (k.what === SHAFT) {
        const e = amp * Math.exp(-age * 2.4) * smooth(age / 0.03 + 0.4);
        for (let i = 0; i < 3; i++) if (k.how === ALL || k.how === i) self.shaft[i] = Math.max(self.shaft[i], e);
        // (they stand far apart: on its beat the day comes into the whole cave)
        if (self.figure === 'shafts') self.level[4] = Math.max(self.level[4], own[L0 + 4] + CAVE.day * e);
      } else if (age < self.worm[0]) { self.worm[0] = age; self.worm[1] = amp; }
    }
  }

  self.step = (song) => {
    acts.step(song);
    tell(song);
    return self;
  };
  /** How much of the light is there `d` units ahead. */
  self.lit = (d) => smooth((self.out - d + 12) / 24);
  /** What the last stroke of a bank gives a crystal `d` units ahead: it runs from near to far. */
  self.flare = (side, d) => { const age = self.gem[side * 2] - Math.max(d, 0) / 300; return age < 0 ? 0 : self.gem[side * 2 + 1] * Math.exp(-age * 3.4); };
  self.opens = (j, of) => {
    const { shaft } = self;
    if (j < 0) return Math.min(shaft[0], shaft[1], shaft[2]);
    let most = 0;
    for (let k = j; k < 3; k += of) most = Math.max(most, shaft[k]);
    return most;
  };
  self.reset();
  return self;
}
