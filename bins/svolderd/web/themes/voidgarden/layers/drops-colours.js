/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The six colours the wheel of drops (./drops.js) wears, all of them the scene's own: the hues of its voices and its
// lights, and what lies between and beside them. They keep together on one side of the wheel of hues, and one comes
// from the other side: a set, and no rainbow. What sets them apart is also how light they are: strong ones, a pearl, a
// deep one. Pure.
//
//   huesOf(hexes)              five hues of a scene's set: four, the fullest first, each at least `APART` degrees from
//                              the others, with `HOLE` degrees of the wheel free of them, and one from in there
//   PEARL                      which of the six is the pearl: it is for small drops
//   sixOf(hexes, out, mates)   writes the six colours, linear red, green and blue each, and for each which of the
//                              others lies nearest to it: one runs into that one without turning grey on the way

import { clean, hueGap, hueTurn, oklchLinear, oklchOf, wrap } from '../palette.js';

export const APART = 26;
export const HOLE = 170;
const MANY = 4;
/** Each of the six: which hue it takes, how much lighter than that is at its fullest (`light`: how light it is at
 * all), how full it is. Two strong ones, a pearl, a deep one, a light one, and the one from the other side. */
const ROLES = Object.freeze([
  { hue: 0, more: 0, C: 0.25 }, { hue: 1, more: 0, C: 0.24 }, { hue: 2, light: 0.88, C: 0.1 },
  { hue: 2, more: -0.1, C: 0.22 }, { hue: 3, more: 0.06, C: 0.19 }, { hue: 4, more: 0, C: 0.25 },
]);
export const PEARL = ROLES.findIndex(({ light }) => light !== undefined);
/** How far the nearest of the others may lie for a colour to run into it. */
const NEAR = 75;
/** The lightness a hue is fullest at: a yellow is light there, a blue and a violet dark. */
const bell = (h, at) => Math.exp(-((hueGap(h, at) / 42) ** 2));
const fullest = (h) => 0.65 + 0.2 * bell(h, 105) - 0.12 * bell(h, 285);

/** The widest stretch of the wheel between two neighbours of these hues: where it begins and how wide it is,
 * degrees. */
function hole(hues) {
  const row = [...hues].sort((a, b) => a - b);
  return row.reduce((most, h, i) => {
    const from = row[i ? i - 1 : row.length - 1];
    const wide = i ? h - from : h + 360 - from;
    return wide > most[1] ? [from, wide] : most;
  }, [0, 0]);
}

export function huesOf(hexes) {
  const set = hexes.map(oklchOf).filter(([, C]) => C > 0.045).sort((a, b) => b[1] - a[1]);
  const hues = [];
  const take = (to) => {
    const h = wrap(to);
    if (hues.length >= MANY || hues.some((own) => hueGap(own, h) < APART)) return;
    if (hole([...hues, h])[1] >= HOLE) hues.push(h);
  };
  for (const [, , h] of set) take(h);
  if (!hues.length) take(oklchOf(hexes[0])[2]);
  const own = [...hues];
  // what lies between two of them, then what lies beside each
  own.forEach((h, i) => own.slice(i + 1).forEach((to) => {
    const gap = hueTurn(h, to);
    if (Math.abs(gap) < 130) take(h + gap / 2);
  }));
  for (const by of [34, -34, 68, -68, 102, -102, 136]) own.forEach((h) => take(h + by));
  // the one from the other side: of the set's own one that found no room, else what lies in the middle of it
  const [from, wide] = hole(hues);
  const across = set.map(([, , h]) => h).find((h) => hues.every((to) => hueGap(h, to) >= wide * 0.3));
  hues.push(wrap(across ?? from + wide / 2));
  return hues;
}

export function sixOf(hexes, out, mates) {
  const hues = huesOf(hexes);
  const of = ROLES.map(({ hue }) => hues[hue % hues.length]);
  ROLES.forEach(({ more, light, C }, k) => {
    const h = of[k];
    oklchLinear(...clean(light ?? fullest(h) + more, C, h), out[k]);
    // (of two that are as near the other strong one: a pearl runs into its colour, and that not back into the pearl)
    let best = -1;
    of.forEach((to, j) => {
      if (j !== k && ROLES[j].light === undefined && (best < 0 || hueGap(h, to) < hueGap(h, of[best]))) best = j;
    });
    mates[k] = hueGap(h, of[best]) > NEAR ? k : best;
  });
  return out;
}
