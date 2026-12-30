/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What the stair falls play (stairs.js draws them): how much water goes over which edge, how far down it reaches, how bright the pools are,
// and the clock the water falls by, from the song as proto/score.js tells it. Pure numbers: no three, no DOM.
//
// The stairs are played step by step, the left and the right of the flight apart. A stroke (./acts.js) is water that lands or light that rings:
//   groove   on the kick a thicker sheet goes over edge after edge toward the flight and lands right ahead of it on the beat; the
//            snare rings light in the pools, left and right in turn
//   build    the water runs backward: a step on every beat it is drawn up its wall, from the flight on up, and the pools fill with light
//   breath   dry stone and the light in the pools, nothing moves
//   drop     all of it comes at once, edge after edge from the flight on; then a figure every `SCORE.turn` beats (`FIGURES`)
//   break    the water stops in the air: strands hang from the edges, drops stand over the pools; the first beat after lets them fall
//   free     music without a beat, or nothing that may answer: `on` is 0, the scene moves by its bands alone
//
// The falls have a clock of their own, the song's time and what is added to it: it stands in a break and runs back through a build.
//
//   createStairs({ seed, turn })   `{ on, mode, figure, table, late, hang, foam, step(song, at, bass, kick), reset(), strokes }`
//     `table`   `SIDES` by `STEPS * 2` texels of four numbers; the step `i` is the row `mod(i, STEPS)`, and that row `+ STEPS`:
//               its fall: how thick it is beside today's (0), how far down it reaches (1 the pool), the head of a thicker sheet (0 the
//               edge, 1 the pool) and its strength
//               its pool: its light beside today's (0), the radius of a ring in it and the ring's strength, the light of the pool below
//     `late`    what the falls' clock is ahead of the song's time, seconds; `hang` how far the water stands in the air; `foam` how much of it lands,
//               `day` how much of the day is left
//   `at`        the camera's place in steps; `bass` and `kick` (`{ age, amp }`) what the scene moves by without a beat

import { BREAK, BUILD, createActs, DROP, ease, GROOVE, MODES, partsOf } from './acts.js';
import { SCORE } from './score.js';
import { clamp, lerp as mix, mod, smooth } from '../num.js';

export const STEPS = 16;
export const SIDES = 2;
export const STAIRS = Object.freeze({
  /** A fall takes so long, seconds. */
  fall: 0.34,
  /** A wave goes from step to step in this part of a beat, in a groove and in a drop. */
  groove: 0.06,
  step: 0.125,
  /** At the drop the next edge lets go so much later, seconds. */
  after: 0.045,
  /** The light of the pools by themselves: in a groove, at a build's end, in a drop, under its figures, in a break. */
  light: Object.freeze({ free: 0, groove: 0, build: 2.1, drop: 0.5, figure: 0, break: 0.25 }),
  /** How much of the day is left while the pools fill, and in a break. */
  dusk: 0.35,
  dim: 0.65,
  /** How thick the falls are beside today's. */
  flow: Object.freeze({ free: 0, groove: -0.05, build: -0.04, drop: 0.12, figure: 0.02, break: -0.12 }),
  /** The falls' clock beside the song's: at a build's start and end, just after a drop, in one. */
  back: Object.freeze([-0.3, -1.5]),
  rush: 2.6,
  run: 1.3,
  /** The way of the water in a build is made in this last part of a beat. */
  draw: 0.45,
});
/** The figures of a drop, and the music that calls for each (./figures.js). */
export const CALLS = Object.freeze({
  down: { climb: 0, bass: 1 }, // a melody that falls, heavy: the water goes down step by step
  climb: { climb: 1, bright: 1 }, // a melody that rises, bright: the light goes up step by step
  turns: { dense: 1, tempo: 1 }, // many hits, and quick: every other step, in turn
  sides: { kick: 0, hats: 1 }, // the snare leads, many hats: left and right in turn
  halt: { kick: 1, hats: 0 }, // a bare kick without hats: it stops, and goes on with the kick
});
export const FIGURES = Object.freeze(Object.keys(CALLS));

const [WATER, LIGHT] = ['water', 'light'];
const BOTH = 2;
/** What the stairs remember: their clock, how thick and how bright, how far up they are dry, how far the water hangs, how much of it lands, the day. */
const [LATE, FLOW, GLOW, DRY, HANG, FOAM, DAY] = Array(7).keys();
const WET = -2.5;

export function createStairs({ seed = 0, turn: beats = SCORE.turn } = {}) {
  const acts = createActs({
    seed, name: 'water', calls: CALLS, turn: beats, beat: strike, change, remember, numbers: [0, 0, 0, WET, 0, 1, 1],
  });
  const { now: own, strokes, put } = acts;
  const s = {};
  const table = new Float32Array(SIDES * STEPS * 2 * 4);
  const self = { on: 0, mode: 'free', figure: null, table, late: 0, hang: 0, foam: 1, day: 1, strokes };

  self.reset = () => {
    Object.assign(s, { beat: null, was: WET, next: WET, build: 0 });
    acts.reset();
    self.late = 0;
    self.day = 1;
    self.on = 0;
  };

  /** The strokes of the beat `at`, the beat `b` of a figure. (`how`: the next step up has it so many beats later; `side`; `mark`: only the steps
   * whose number is even, 0, or odd, 1.) */
  function strike(song, at, mode, n, b, figure) {
    if (mode === BUILD) {
      const parts = partsOf(song.build);
      for (let i = 0; i < parts; i++) put(song, at + i / parts, (0.25 + 0.5 * song.build) * (i ? 0.7 : 1), LIGHT, STAIRS.step / parts, BOTH);
      return;
    }
    if (n === 0) {
      put(song, at, b === 0 ? 1.5 : 0.9, LIGHT, b === 0 ? 0.04 : STAIRS.step, BOTH);
      if (b > 0) put(song, at, 1, WATER, 0, BOTH);
      return;
    }
    // (every change is seen: all the pools once)
    if (b === 0) put(song, at, 0.8, LIGHT, 0, BOTH);
    if (figure === 'down') put(song, at, 1.2, WATER, -STAIRS.step, BOTH);
    else if (figure === 'climb') {
      put(song, at, 1.3, LIGHT, STAIRS.step, BOTH);
      if (b % 4 === 3) put(song, at + 0.5, 1.1, LIGHT, STAIRS.step, BOTH);
    } else if (figure === 'turns' || figure === 'sides') {
      // (the side that is louder begins, else the lower steps in a deep song: ./figures.js `sideOf`)
      const which = (b + (acts.wayIn(n) < 0 ? 0 : 1)) % 2;
      const side = figure === 'sides' ? which : BOTH;
      const water = put(song, at, 1, WATER, 0, side);
      const light = put(song, at, 1, LIGHT, 0, side);
      if (figure === 'turns') { water.mark = which; light.mark = which; }
    } else put(song, at, 1.1, WATER, 0, BOTH);
  }

  function change(mode) {
    if (mode === BUILD) { s.beat = null; s.build = 0; }
  }

  function remember(live, song, dt, mode, n, b) {
    if (mode === GROOVE) {
      acts.follow(song, song.kicks, 0, 0.9, WATER, -STAIRS.groove, BOTH);
      acts.follow(song, song.snares, 1, 0.75, LIGHT);
    }
    const light = STAIRS.light;
    const flow = STAIRS.flow;
    const part = mode === DROP && n > 0 ? 'figure' : MODES[mode];
    ease(live, GLOW, light[part] * (mode === BUILD ? smooth(song.build * 1.1) : 1), dt, mode === DROP ? 0.12 : 0.5);
    ease(live, FLOW, flow[part], dt, mode === DROP ? 0.1 : 0.6);
    ease(live, HANG, mode === BREAK ? 1 : 0, dt, mode === BREAK ? 0.5 : 0.16);
    let run = 1;
    if (mode === BUILD) {
      // the water is drawn up one wall more in the last part of every beat
      const beat = Math.floor(song.pos + 1e-3);
      if (beat !== s.beat) {
        s.was = s.beat === null ? live[DRY] : s.next;
        const next = song.build + Math.max(0, s.beat === null ? 0.02 : song.build - s.build);
        s.next = Math.max(s.was, mix(-1, 10.5, clamp(next * 1.08) ** 1.15));
        s.build = song.build;
        s.beat = beat;
      }
      live[DRY] = mix(s.was, s.next, smooth((song.pos - beat - 1 + STAIRS.draw) / STAIRS.draw));
      run = mix(STAIRS.back[0], STAIRS.back[1], smooth(song.build * 1.2)) * (1 - song.breath);
    } else if (mode === DROP) {
      if (song.drop.age > 1.2) live[DRY] = WET;
      run = n === 0 ? mix(STAIRS.run, STAIRS.rush, Math.exp(-song.drop.age / 0.5)) : STAIRS.run;
      // it stops on every half and goes on with the beat
      if (acts.figureIn(n) === 'halt') run = mod(b, 1) < 0.5 ? 2 * STAIRS.run : 0;
    } else {
      ease(live, DRY, WET, dt, 0.3);
      if (mode === BREAK) run = 0;
    }
    ease(live, FOAM, mode === BUILD ? 1 - smooth(song.build * 1.5) : mode === BREAK ? 0.15 : 1, dt, 0.4);
    ease(live, DAY, mode === BUILD ? mix(1, STAIRS.dusk, smooth(song.build * 1.2)) : mode === BREAK ? STAIRS.dim : 1, dt, mode === DROP ? 0.05 : 0.6);
    live[LATE] += dt * (run - 1);
  }

  /** How far down the fall of a step reaches in a figure in which they take turns; `x` beats since it began to come, of two. (One comes while
   * the other goes, and that is done on the beat.) */
  const inTurn = (x) => smooth(x / 0.4) ** 1.6 * (1 - smooth((x - 1) / 0.4));

  function step(song, at, bass = 0, kick = null) {
    acts.step(song);
    const on = acts.on;
    self.on = on;
    self.mode = acts.mode;
    self.figure = acts.figure;
    self.late = own[LATE];
    self.hang = own[HANG] * on;
    self.foam = mix(1, own[FOAM], on);
    self.day = mix(1, own[DAY], on);
    const now = song.now;
    const bps = song.bps;
    const breath = song.breath;
    const drop = song.drop;
    const heard = self.mode === 'drop' ? 1 : 1 - breath;
    const beat = song.pos - drop.pos;
    const first = acts.way < 0 ? 0 : 1; // (the side, or the steps, that begin)
    const fresh = self.mode === 'drop' && drop.age < 1.2;
    // what the scene does without a beat
    const freeRing = kick ? kick.amp * Math.exp(-kick.age * 1.1) : 0;
    const top = Math.floor(at) - STEPS + 4;
    for (let j = 0; j < STEPS; j++) {
      const i = top + j;
      const k = at - i; // how many steps up
      const row = mod(i, STEPS);
      let foot = clamp((k - own[DRY]) * 1.2);
      if (fresh) foot = Math.max(foot, clamp((drop.age - Math.max(k, 0) * STAIRS.after) / 0.3) ** 1.7);
      for (let side = 0; side < SIDES; side++) {
        let reach = foot;
        if (self.figure === 'turns') reach *= inTurn(mod(beat - ((mod(i, 2) + first) % 2) + 0.4, 2));
        else if (self.figure === 'sides') reach *= inTurn(mod(beat - ((side + first) % 2) + 0.4, 2));
        let head = 9;
        let much = 0;
        let light = own[GLOW] * heard;
        let ring = 99;
        let rung = 0;
        for (let n = 0; n < strokes.length; n++) {
          const o = strokes[n];
          const amp = o.amp * heard;
          if (o.what === null || amp < 0.02 || (o.side !== BOTH && o.side !== side)) continue;
          const t = now - o.at;
          if (t > 3 || t < -1.6) continue;
          if (o.what === WATER) {
            // the fall right ahead lands on the beat, those above it before or after
            if (o.mark === o.mark && o.mark !== mod(i, 2)) continue;
            const land = t - ((k - 1) * o.how) / bps;
            const h = (land + STAIRS.fall) / STAIRS.fall;
            if (h > 0 && h < 2.4 && h ** 1.5 < head) { head = h ** 1.5; much = amp; }
          }
          // the pool: what lands in it comes from the step above
          const pool = o.what === WATER ? t - (k * o.how) / bps : t - (Math.max(k, 0) * o.how) / bps;
          if (o.what === LIGHT && o.mark === o.mark && o.mark !== mod(i, 2)) continue;
          if (pool < 0) continue;
          light += amp * (o.what === WATER ? 0.55 : 1.15) * Math.exp(-pool * 3.4);
          if (pool * 17 < ring) { ring = pool * 17; rung = amp * Math.exp(-pool * 1.3); }
        }
        const a = (row * SIDES + side) * 4;
        const p = ((row + STEPS) * SIDES + side) * 4;
        table[a] = own[FLOW] * on;
        table[a + 1] = mix(1.3, reach * 1.3, on);
        table[a + 2] = head;
        table[a + 3] = much * on;
        table[p] = mix(bass * 0.7, light, on);
        table[p + 1] = on < 0.5 ? (kick ? kick.age * 17 : 99) : ring;
        table[p + 2] = on < 0.5 ? freeRing * (1 - 2 * on) : rung * (2 * on - 1);
      }
    }
    // the wall of a step is lit by the pool under it
    for (let row = 0; row < STEPS; row++) for (let side = 0; side < SIDES; side++) table[((row + STEPS) * SIDES + side) * 4 + 3] = table[((mod(row + 1, STEPS) + STEPS) * SIDES + side) * 4];
    return self;
  }
  self.step = step;
  self.reset();
  return self;
}
