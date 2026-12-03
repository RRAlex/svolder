/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The flora table: each world's trees (land.js picks one per world from the seed, flora.js grows it).
// A row is `{ name, word, f: [share of kind A, kind A, kind B, size] }`; the kinds are flora.js's.
//
//   FLORA, FLORA_WORDS   the rows, frozen; each row's `flora:<word>` word, row by row
//   CLASSIC, NEW_SHARE   the rows the land's bag draws (the first nine), and the share of worlds that
//                        take one of the others instead (land.js draws that from its own stream)
//   LAND_ROWS            the later rows a dry-land world may take (the kelp forest is the water's)
//   KINDS                the plant kinds past the trees: mushroom, kelp, cable, lightpost, cactus
//   KELP                 the kelp: `{ kind, word, row }` (the underwater world reads it by name)
//   floraRowOf(word)     the row a word names, or -1

/** The plant kinds past the seven trees (flora.js draws them): the numbers the table's rows use. */
export const KINDS = Object.freeze({
  mushroom: 8, kelp: 9, cable: 10, lightpost: 11, cactus: 12,
});

/** The tree pairs: share of kind A, kind A, kind B (the shore kind), size. Kinds: 0 pine,
 * 1 cypress, 2 broadleaf, 3 bare, 4 palm, 5 crystal, 6 willow, then `KINDS`. */
export const FLORA = Object.freeze([
  { name: 'pine forest', word: 'pine', f: [0.85, 0, 6, 1] },
  { name: 'cypress groves', word: 'cypress', f: [0.8, 1, 2, 1.05] },
  { name: 'broadleaf wood', word: 'broadleaf', f: [0.85, 2, 6, 0.95] },
  { name: 'winter woods', word: 'winter', f: [0.6, 3, 0, 1] },
  { name: 'palm shore', word: 'palm', f: [0.55, 2, 4, 1] },
  { name: 'crystal grove', word: 'crystal', f: [0.6, 5, 3, 1] },
  { name: 'willow banks', word: 'willow', f: [0.7, 0, 6, 1] },
  { name: 'mixed wood', word: 'mixed', f: [0.55, 0, 2, 1] },
  { name: 'dead pines', word: 'dead', f: [0.65, 3, 1, 1.05] },
  { name: 'mushroom glade', word: 'mushrooms', f: [0.7, 8, 2, 0.95] },
  { name: 'kelp forest', word: 'kelp', f: [0.75, 9, 6, 1.05] },
  { name: 'cable thicket', word: 'cables', f: [0.7, 10, 3, 0.95] },
  { name: 'lamplit lanes', word: 'lightposts', f: [0.5, 11, 2, 1] },
  { name: 'cactus flats', word: 'cacti', f: [0.75, 12, 3, 1] },
]);

/** The rows from the start of the table the land's bag draws from: a seed's worlds keep those picks. */
export const CLASSIC = 9;

/** The later rows the land's swap draws from: no kelp forest (it is the underwater world's, `KELP`). */
export const LAND_ROWS = Object.freeze(
  FLORA.map((r, i) => i).filter((i) => i >= CLASSIC && FLORA[i].word !== 'kelp'),
);

/** The share of a seed's worlds (the first included) that take a later row instead of the bag's. */
export const NEW_SHARE = 0.4;

/** Each row's word, row by row. */
export const FLORA_WORDS = Object.freeze(FLORA.map((r) => r.word));

/** The row a `flora:<word>` word names, or -1. */
export const floraRowOf = (word) => FLORA_WORDS.indexOf(word);

/** The kelp the underwater world draws as its plants. */
export const KELP = Object.freeze({
  kind: KINDS.kelp, word: 'kelp', row: floraRowOf('kelp'),
});
