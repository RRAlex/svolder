/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The record's builds as numbers: which one a visit gets and from what in the music, its proportions, and the shape of each as
// the flight and the checks read it. ./grooves.js draws the same shapes on the graphics card.
//
//   hills    every band of the sound is a range of hills, the flight goes over them
//   canyon   the flight is down in one groove, its two walls waver with the sound; the needle rides ahead
//   wax      the inside of a wax cylinder, wound like a spring, that turns round the flight; the day falls in between its turns
//   broken   the record in pieces, heaped like ice, some of them upright; the flight finds its way between them
//
// The measures of the music are the song's character when the place is made (./mood.js), each 0 to 1.

import { hash2 } from './noise.js';
import { lerp, sst } from '../num.js';
import { sized } from './forms.js';

/** The builds, and what of each measure speaks for one: the loud song stands up in hills, a heavy bass cuts a canyon, a soft and bare one
 * is an old cylinder of wax, one chopped into many hits is broken. */
export const FORMS = Object.freeze({
  hills: { by: { loud: 1 } },
  canyon: { by: { bass: 1, hum: 1 } },
  wax: { by: { loud: 0, dense: 0 } },
  broken: { by: { dense: 1, tempo: 1 } },
});
/** The proportions: `[from, to, measure, reason]`; the measure runs from the first number to the second. */
export const PROPORTIONS = Object.freeze({
  high: [0.75, 1.3, 'loud', 'loud is high'],
  deep: [0.82, 1.3, 'bass', 'bass cuts deep'],
  wide: [1.3, 0.85, 'tempo', 'a fast song runs in a narrow groove, a slow one has room'],
  rough: [0.6, 1.5, 'bright', 'bright sounds are fine and sharp lines'],
  shards: [0.2, 1, 'dense', 'many hits, many pieces'],
  dry: [1, -0.7, 'hum', 'long bass notes stand like water'],
});

export const RC = 168;
export const LABEL_R = 63;
export const RIDGES = 40;
export const GAP = 5;
export const EDGE = LABEL_R + RIDGES * GAP;
/** The cutting head: how far ahead (radians of the disc). */
export const HEAD = 0.34;
/** The canyon: from one groove to the next, half its floor, how far out its walls go, how high they are. */
export const CUT = Object.freeze({ pitch: 50, floor: 5.5, wall: 19, deep: 31 });
/** The cylinder: its radius, the height of its axis, from one turn to the next, the share of it that is open, and the levels of the water: it
 * lies in it (`high` to `shallow`) or over it (`under` to `low`), and never at its own floor, where the ridges would let slits of water through. */
export const WAX = Object.freeze({
  radius: 35, axis: 21, pitch: 47, open: 0.3, high: -2, shallow: -8, under: -20, low: -34,
});
/** The water's level for a cylinder so `dry`. */
export const floodOf = (dry) => {
  const t = sst(-0.4, 0.2, dry);
  return t < 0.5 ? lerp(WAX.high, WAX.shallow, t * 2) : lerp(WAX.under, WAX.low, t * 2 - 1);
};
/** The heap: nothing of it stands within the lane, half its width; full height so far out; the level the pieces lie at, and the water's under them. */
export const HEAP = Object.freeze({ lane: 11, full: 52, level: -2.6, water: -5.4 });

/** The numbers of a visit: `forms` its two builds, `mood` the song's character; the seed's numbers `r` bend each proportion a little. */
export function planOf(r, forms, mood) {
  const P = {
    off: Math.floor(r() * 400), side: r() < 0.5 ? -1 : 1, bpm: 84 + 60 * r(), print: Math.floor(3 + r() * 4), forms, mood,
  };
  sized(PROPORTIONS, mood, r, P);
  // the record itself: black, of coloured see-through vinyl, or marbled
  const bright = mood.bright + 0.5 * (r() - 0.5);
  P.vinyl = bright < 0.42 ? 0 : bright < 0.72 ? 1 : 2;
  return P;
}

/** How high the rolling cut lifts the land beside the flight. */
export const ROLL = 9;
/** How high a ridge of the hills may stand at `r` from the middle: low under the flight, hills to both sides. */
const reach = (r) => 1.1 + 10.5 * sst(7, 62, Math.abs(r - RC)) + 1.5 * sst(0, 30, r - RC);
/** The canyon's walls, `u` from the middle of its groove. */
export const cutOf = (P, u) => CUT.deep * P.deep * sst(CUT.floor - 2.5, CUT.wall * P.wide + 2, Math.abs(u));

/** The height of the build `name` at `r` from the disc's middle and `d` across from the flight's line. */
export function levelOf(P, name, r, d, relief = 1, roll = 0) {
  if (name === 'wax') return Math.abs(d) < WAX.radius - 0.5 ? WAX.axis - Math.sqrt(WAX.radius ** 2 - d * d) + 3 : WAX.axis + 40;
  if (r > EDGE + 4 || r < LABEL_R - 3) return 2;
  if (name === 'hills') return reach(r) * 0.8 * P.high * Math.max(1, relief) + 0.3 + ROLL * roll * sst(9, 45, Math.abs(r - RC));
  if (name === 'canyon') {
    const u = r - RC - CUT.pitch * Math.round((r - RC) / CUT.pitch);
    return cutOf(P, u) + 1;
  }
  return 1.4 + 44 * sst(HEAP.lane, HEAP.full, Math.abs(r - RC));
}
export const lean = (id, k) => hash2(id * 13 + k * 101, id * 7 + k * 17);
