/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The water table: each world's river water (river.js picks one per world from the seed).
// A row is `{ name, word, w: [chop, flow, dark horizon, glow], k }`; `k` is the surface: 0 water,
// 1 ice, 2 oil sheen, 3 lava, 4 data stream.
//
//   WATER, WATER_WORDS   the rows, frozen; each row's `water:<word>` word, row by row
//   CLASSIC, NEW_SHARE   the first four rows, and the share of seeds that take a later row instead
//   waterIndexOf(seed)   the row a seed's river has (the conductor names the same one)
//   waterRowOf(word)     the row a word names, or -1

import { hashStr, mulberry } from '../rng.js';

/** The water styles: chop, flow, dark horizon, glow; then the surface. */
export const WATER = Object.freeze([
  { name: 'mirror', word: 'mirror', w: [0.3, 0.4, 1, 0], k: 0 },
  { name: 'choppy', word: 'choppy', w: [1.4, 1.2, 0.6, 0], k: 0 },
  { name: 'glass river', word: 'glass', w: [0.6, 0.8, 0.9, 0], k: 0 },
  { name: 'glowing', word: 'glowing', w: [0.7, 0.6, 0.8, 1], k: 0 },
  { name: 'frozen river', word: 'ice', w: [0.12, 0.2, 0.9, 0], k: 1 },
  { name: 'oil sheen', word: 'oil', w: [0.35, 0.5, 0.8, 0], k: 2 },
  { name: 'lava flow', word: 'lava', w: [0.45, 0.25, 0.5, 1], k: 3 },
  { name: 'data stream', word: 'data', w: [0.25, 1.6, 1, 1], k: 4 },
]);

/** Each row's word, row by row. */
export const WATER_WORDS = Object.freeze(WATER.map((r) => r.word));

/** The row a `water:<word>` word names, or -1. */
export const waterRowOf = (word) => WATER_WORDS.indexOf(word);

/** The rows the first draw picks among (a seed keeps its pick unless the second draw takes a later row). */
export const CLASSIC = 4;

/** The share of seeds whose river is one of the later rows. */
export const NEW_SHARE = 0.35;

/** The row a seed's river has: the first draw's classic row, or (a second draw under `NEW_SHARE`) a later one. */
export function waterIndexOf(seed) {
  const r = mulberry(hashStr(`water:${seed}`));
  const classic = Math.floor(r() * CLASSIC);
  const second = r();
  return second < NEW_SHARE ? CLASSIC + Math.floor((second / NEW_SHARE) * (WATER.length - CLASSIC)) : classic;
}
