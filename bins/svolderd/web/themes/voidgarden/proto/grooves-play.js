/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The record plays the song (./score.js, ./act-row.js), in every build of ./grooves-forms.js. No three, no DOM.
//
//   groove   the ridges are the sound, a kick runs back along them as light from the needle
//   build    it turns faster and faster and its ridges smooth out into fine lines; the cylinder's turns close; the pieces draw together
//   breath   the needle is lifted: flat, whole and silent
//   drop     it is set down: the ridges stand up from the needle outward, twice as high; every few beats another cut (`CUTS`), and before each the
//            disc is scratched, a quick turn back and on that ends on the beat (none in Calm)
//   break    it turns slower, one long low hill a note, the cylinder opens to the sky, the pieces settle
//
//   rowOf(turn)          where in what the needle cut (`cut`: a row of `RIDGES` levels for each of `TURNS` places round the disc) the row at `turn` begins
//   createVoice({ middle, side, slow })   the ridge that sings now, of those up to `side` ridges either way of the ridge `middle`: `{ q, loud, step(cut, turn, pos),
//                        reset() }`, `q` how far from `middle` it is, `loud` its level. `slow` is how fast it learns what is usual on a ridge, a share a step

import { createPoses, stepped } from './act-row.js';
import { FINE, TURNS } from './grooves-bodies.js';
import { RIDGES } from './grooves-forms.js';
import { mod } from '../num.js';

export const rowOf = (turn) => mod(Math.floor(turn / FINE), TURNS) * RIDGES;

/** How much more another ridge must stand out of what is usual there to take the voice over. */
const OVER = 1.25;
export function createVoice({ middle, side, slow }) {
  const usual = new Float32Array(side * 2 + 1);
  let beat = null;
  const self = { q: 0, loud: 0, step: null, reset() { self.q = 0; } };
  /** It goes over to another ridge on a beat of the song (`pos`), never between two, and only to one that is clearly louder than it is usually. */
  self.step = (cut, turn, pos) => {
    // (the row the needle has just cut, not the one it is about to)
    const at = rowOf(turn - 0.006) + middle;
    let most = -Infinity;
    let best = self.q;
    for (let q = -side; q <= side; q++) {
      const now = cut[at + q];
      const out = now - 0.7 * usual[q + side];
      usual[q + side] += (now - usual[q + side]) * slow;
      // (by a share of what it is, so a soft song moves it as a loud one does, and one that falls away too)
      const stands = q === self.q ? out + Math.abs(out) * (OVER - 1) + 1e-6 : out;
      if (stands > most) { most = stands; best = q; }
    }
    const on = Math.floor(pos + 1e-3);
    if (on !== beat) self.q = best;
    beat = on;
    self.loud = cut[at + self.q];
  };
  return self;
}

/** A pose: how high the sound stands, the light in the grooves, the light of day, how much faster than the flight it turns (radians a second), how
 * far what is open or broken is closed, the long hills of a break, and the cuts. */
export const KEYS = Object.freeze(['relief', 'glow', 'day', 'fast', 'whole', 'hill', 'comb', 'dots', 'roll']);
export const K = Object.freeze(Object.fromEntries(KEYS.map((name, i) => [name, i])));
const pose = (of) => Float64Array.from(KEYS, (name) => of[name] ?? 0);
export const PARTS = Object.freeze({
  quiet: pose({ relief: 1, glow: 1, day: 1 }),
  groove: pose({ relief: 1, glow: 1.15, day: 1 }),
  build: pose({ relief: 0.16, glow: 2, day: 0.5, fast: 0.42, whole: 0.85 }),
  rest: pose({ relief: 0.35, glow: 0.4, day: 0.66, fast: -0.12, whole: -0.35, hill: 1 }),
});
export const CUTS = Object.freeze({
  down: pose({ relief: 2, glow: 2.3, day: 1.15 }),
  comb: pose({ relief: 1.6, glow: 1.7, day: 0.95, comb: 1 }),
  dots: pose({ relief: 1.6, glow: 1.7, day: 0.95, dots: 1 }),
  roll: pose({ relief: 1.3, glow: 1.7, day: 0.95, roll: 1 }),
});
export const FIGURES = CUTS;

/** The music that calls for each (./figures.js). */
export const CALLS = Object.freeze({
  down: { loud: 1, bass: 1 }, // loud and heavy: the ridges at their highest
  comb: { dense: 1, tempo: 1 }, // many hits, and quick: every other ridge, in turn
  dots: { bright: 1, hats: 1 }, // bright and full of hats: many small dots
  roll: { hum: 1, hats: 0 }, // long bass notes and no hats: one slow swell
});

/** A scratch: how far the disc goes back (radians), and the beats it takes there and back. */
export const SCRATCH = Object.freeze({ far: 0.11, beats: 0.5 });
/** The scratch before the beat on which the next cut stands, `into` beats of `turn` on: 0 at its end. */
export function scratchAt(into, turn) {
  const x = 1 - (turn - into) / SCRATCH.beats;
  return x > 0 && x < 1 ? -SCRATCH.far * Math.sin(Math.PI * x ** 1.5) : 0;
}

/** What the record plays: `{ pose, acts, turned, hop, lift, step(song) }`: `turned` how much further than the flight it has turned, radians, `hop` the beats of
 * the drop, stepped, `lift` how far up the needle is, 0 to 1. */
export function createPlay(seed) {
  const poses = createPoses({ seed, name: 'grooves', parts: PARTS, forms: CUTS, calls: CALLS, first: 'down', clocks: 1 });
  const { pose: now, acts } = poses;
  const self = { pose: now, acts, turned: 0, hop: 0, lift: 0, step: null };
  const run = (c, dt, song) => { c[0] += dt * now[K.fast] * (1 - song.breath) * song.level; };
  self.step = (song) => {
    poses.step(song, run);
    const calm = song.level < 1;
    const still = song.breath;
    now[K.relief] *= 1 - 0.92 * still;
    now[K.glow] *= 1 - 0.8 * still;
    now[K.whole] += (1 - now[K.whole]) * still;
    self.lift = still;
    self.hop = stepped(acts.beat, 0.5);
    self.turned = acts.clock[0] + (acts.drop > 0.5 && !calm ? scratchAt(acts.into, acts.len) : 0);
    return self;
  };
  return self;
}
