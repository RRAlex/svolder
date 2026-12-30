/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The sea's four forms (./kind-sea2.js draws them): what in the music brings each, their proportions, the room each leaves the camera.
//
//   open     open water over sand and reefs, a ball of fish, the light's shafts
//   kelp     a wood of giant kelp from the floor to the skin, golden, the light falling between its stems
//   canyon   the way between two walls of coral, a strip of light above
//   deep     no light from above: the flight goes through the ribs of a whale and past creatures that are their own lamps

import { sized } from './forms.js';

export const FORMS = Object.freeze({
  open: Object.freeze({ by: Object.freeze({ bright: 0.7, tempo: 0.8 }) }),
  kelp: Object.freeze({ by: Object.freeze({ tune: 0.85, dense: 0.25 }) }),
  canyon: Object.freeze({ by: Object.freeze({ dense: 0.75, loud: 0.7 }) }),
  deep: Object.freeze({ by: Object.freeze({ bass: 0.8, bright: 0.05 }) }),
});

/** The proportions: `[from, to, measure, reason]`. */
export const PROPORTIONS = Object.freeze({
  close: [1.14, 0.9, 'dense', 'many hits stand close together'],
  wide: [13.6, 17.5, 'bass', 'low notes need room between the walls'],
  many: [0.55, 1, 'bright', 'bright is rich in small things'],
  warm: [0.25, 0.85, 'minor', 'minor turns the weed to rust'],
  long: [0.8, 1.2, 'hum', 'held notes draw the chains out'],
});

/** What goes on with the music, bar after bar: `[from, to, measure, reason]`. */
export const LIVE = Object.freeze({
  clear: [0.82, 1.14, 'bright', 'bright music lets more of the day down'],
  lamps: [0.72, 1.3, 'hum', 'held notes keep the lamps of the deep burning'],
});
/** What they are now, for the song's character `mood`, into `out`. */
export function liveOf(mood, out = {}) {
  return sized(LIVE, mood, null, out);
}

export const FLOOR = -11.5;
/** The fish's room in each form when they play (./sea-play.js): `side` how far across they may go, `wide` how broad their figures are, 1 all. */
export const SWIM = Object.freeze({
  open: Object.freeze({ side: 60, wide: 1 }), kelp: Object.freeze({ side: 40, wide: 0.3 }), canyon: Object.freeze({ side: 14, wide: 0.45 }), deep: Object.freeze({ side: 17, wide: 0.75 }),
});
export const SKIN = 33;
export const OPEN = Object.freeze({ a: 16, b: 8, below: 0.25, holdX: 8 });
export const NARROW = Object.freeze({ a: 8.5, b: 8, below: 0.25, holdX: 5 });
/** The room of each form. */
export const ROOMS = Object.freeze({ open: OPEN, kelp: Object.freeze({ a: 9, b: 8, below: 0.25, holdX: 5 }), canyon: NARROW, deep: Object.freeze({ a: 10, b: 8, below: 0.25, holdX: 6 }) });
/** The ribs: a cage every `every` units, `ribs` pairs of them `step` apart; half as wide and as high as this at its middle. */
export const CAGE = Object.freeze({ every: 230, ribs: 13, step: 7.4, wide: 19, high: 19 });
/** The rest of the whale lies on the silt beside the way: its skull before the first rib, `skull` units long, its tail's vertebrae after the last. */
export const WHALE = Object.freeze({ skull: 27, before: 9, beside: 20.5, tail: 15, apart: 5.6 });

/** The schools of fish of each form, three: `[across from, to, up from, to, ahead from, to, breadth, height, length of the school, share of its fish that
 * are there, how big they are]`. */
export const SCHOOLS = Object.freeze({
  // balls: a great one and two small ones behind it
  open: Object.freeze([[3, 11, 0, 6, 24, 34, 5.8, 5.4, 6.6, 1, 1], [6, 15, 2, 9, 42, 54, 5, 4.6, 5.6, 1, 0.9], [4, 18, -3, 5, 58, 74, 6, 5.4, 7, 1, 1]]),
  // long low trains that wind between the stems
  kelp: Object.freeze([[3, 7, -6, -2, 30, 38, 4.4, 1.7, 15, 0.5, 0.72], [2, 7, 2, 8, 46, 56, 4, 1.9, 14, 0.55, 0.72], [4, 9, -4, 3, 66, 78, 5, 2.2, 16, 0.7, 0.8]]),
  // curtains that stand along a wall, and one far down the way
  canyon: Object.freeze([[6, 8, -2, 4, 27, 36, 3, 8, 8.5, 0.6, 0.66], [6, 8, 1, 8, 46, 56, 3, 7.5, 9, 0.6, 0.66], [0, 4, -2, 5, 68, 84, 7, 4.4, 6, 0.85, 0.8]]),
  // few, close together, far from the lights
  deep: Object.freeze([[8, 15, -5, 1, 32, 44, 4.2, 2.6, 6, 0.2, 0.8], [9, 17, 3, 9, 54, 64, 4.4, 2.8, 6, 0.18, 0.8], [6, 16, -4, 4, 72, 86, 5, 3, 7, 0.26, 0.85]]),
});
/** A visit's schools of the form `name`: `{ x, y, ahead, wide, high, long, share, fish }` each. */
export const schoolsOf = (name, random) => SCHOOLS[name].map(([x0, x1, y0, y1, z0, z1, wide, high, long, share, fish]) => {
  const [side, x, y, z, k] = Array.from({ length: 5 }, () => random());
  const size = 0.78 + 0.5 * k;
  return { x: (side < 0.5 ? -1 : 1) * (x0 + (x1 - x0) * x), y: y0 + (y1 - y0) * y, ahead: z0 + (z1 - z0) * z, wide: wide * size, high: high * (1.5 - 0.5 * size), long: long * size, share, fish };
});

export function sizesOf(mood, random) {
  return sized(PROPORTIONS, mood, random, {}, { loose: 0.2 });
}
/** The square of the shader's number `x`, which may be below zero (`pow` takes no such number). */
export const sq = (x) => x.mul(x);
