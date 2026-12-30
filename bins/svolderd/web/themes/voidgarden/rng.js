/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The theme's only randomness: a text hashed to a seed, and a seed made into a stream of numbers.
// Pure: the same text or seed always gives the same numbers, on every machine.
//
//   hashStr(text), mulberry(seed)   a text's seed; the stream of a seed. `drawOf(text)` is the one number of a text, `shuffle(list, random)` a list in another order
//   stir(n), churn(n), hash2(a, b), drawAt(base, i), seedKey(seed)   numbers for a draw many times a frame: nothing is made

/** FNV-1a of `text`'s UTF-16 units, as an unsigned 32-bit number. */
export function hashStr(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** A generator of numbers in [0, 1) from `seed` (mulberry32): call it for each next number. */
export function mulberry(seed) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The one number of a text, 0 to 1. */
export const drawOf = (text) => mulberry(hashStr(text))();

/** `list` in another order, in place, by the stream `random`; it is given back. */
export function shuffle(list, random) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

/** A whole number stirred (murmur3's finaliser), as an unsigned 32-bit number: for draws many times a frame, with no text, closure or stream. */
export const stir = (n) => {
  let x = n | 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return x >>> 0;
};
/** The same with other numbers, for the draws that were made of them first: a whole number with its sign. */
export const churn = (n) => {
  let x = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d);
  x = Math.imul(x ^ (x >>> 12), 0x297a2d39);
  return x ^ (x >>> 15);
};
/** A number 0 to 1 from two whole numbers. */
export const hash2 = (a, b) => stir(Math.imul(a | 0, 0x9e3779b1) ^ Math.imul(b | 0, 0x85ebca6b)) / 4294967296;
/** The draw `i` (0 to 1) of the stream `base`. */
export const drawAt = (base, i) => stir(base + Math.imul(i + 1, 0x9e3779b1)) / 4294967296;
/** A visit's seed (any number) as a whole one. */
export const seedKey = (seed) => Math.floor(seed * 4096) | 0;
