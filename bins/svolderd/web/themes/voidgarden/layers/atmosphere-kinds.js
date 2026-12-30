/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The atmospheres' table and picks (layers/atmosphere.js draws them): which atmospheres exist, which worlds each
// fits, and the seeded choices of a world visit and of a section's roll-in. Pure: no DOM, no clock, seeded hashes
// only.
//
//   ATMOS                 the names, in order
//   FITS                  `{ [world]: names[] }`: the atmospheres a world takes (the underwater, tunnel and space
//                         worlds take only noir and blacklight, so mostly none)
//   REPAINT               the atmospheres that repaint the whole picture (noir, blacklight): rare, and never a roll-in
//   CARRY                 the chance a visit carries one: `repaint` one of those, `ground` and `other` any other one on the ground and in any other world
//   openTo(past, avail = ATMOS)
//                         the names of `avail` a visit may take after the visits `past` (their names or null, the newest last): none
//                         within `REST` visits of its own last, none that repaints right after another that does
//   ROLL_CHANCE           the chance a section change rolls one into a visit that has none
//   RAIN_WEIGHT           the rain atmospheres' kept share of their weight
//   rainAmount(k, loud)   the rain's drawn amount: light when quiet, more drops with loudness, scaled by the roll-in `k`
//   energyBand(energy)    0 calm, 1 middle, 2 loud: the band of the music a pick leans to
//   weightOf(name, band)  how much the music's band favours an atmosphere (never 0: every name stays reachable)
//   pickAtmo(seed, visit, world, energy, prev = null, avail = ATMOS)
//                         -> a name | null: the atmosphere of world visit `visit` (a count the caller keeps) of the
//                         world `seed` of kind `world`; `prev` the one the visit before carried (never repeated);
//                         `avail` the names that have a module (the pick is made among them)
//   rollIn(seed, section) -> boolean: whether the section change numbered `section` rolls an atmosphere into the
//                         visit `seed` makes
//   rollPick(seed, section, world, energy, avail = ATMOS)
//                         -> the name a roll-in brings (null when the world has none to bring)

import { drawOf } from '../rng.js';

export const ATMOS = Object.freeze(['storm', 'snow', 'ash', 'neonrain', 'noir', 'blacklight', 'sandstorm']);

/** The atmospheres each world takes. */
export const FITS = Object.freeze({
  ground: Object.freeze(['storm', 'snow', 'ash', 'neonrain', 'noir', 'blacklight', 'sandstorm']),
  sky: Object.freeze(['snow', 'ash', 'noir', 'blacklight', 'sandstorm']),
  space: Object.freeze(['noir', 'blacklight']),
  underwater: Object.freeze(['noir', 'blacklight']),
  tunnel: Object.freeze(['noir', 'blacklight']),
  grid: Object.freeze(['storm', 'neonrain', 'noir', 'blacklight', 'sandstorm']),
  mirror: Object.freeze(['storm', 'snow', 'ash', 'neonrain', 'noir', 'blacklight']),
  data: Object.freeze(['storm', 'neonrain', 'noir', 'blacklight']),
});

/** The atmospheres that repaint the whole picture, whatever the scene's colours. */
export const REPAINT = Object.freeze(['noir', 'blacklight']);
/** How many visits an atmosphere rests after it was shown. */
export const REST = 10;

/** The chance a visit carries an atmosphere that repaints (about one scene in ten, as each rests), and any other one: with
 * those that roll in, about four visits to the ground in ten. The scene's own light is the look to show most. */
export const CARRY = Object.freeze({ repaint: 0.13, ground: 0.34, other: 0.3 });

/** The chance a section change brings an atmosphere into a visit that has none. */
export const ROLL_CHANCE = 0.05;

/** The share of the rain atmospheres' weight that is kept: rain shows in about one world in eleven shown. */
export const RAIN_WEIGHT = 0.48;

/** The rain's drawn amount (0 to 1) for the roll-in `k` and the loudness `loud`: a light fall when the music is quiet,
 * more drops as it gets louder, never above `RAIN_MAX`; it fades with `k` as the atmosphere rolls in and out. */
export const RAIN_MIN = 0.12;
export const RAIN_MAX = 0.6;
export const rainAmount = (k, loud) => {
  const l = Math.min(1, Math.max(0, loud) * 1.6);
  return Math.min(1, Math.max(0, k)) * (RAIN_MIN + (RAIN_MAX - RAIN_MIN) * l);
};

/** The music's weight of each atmosphere per band (calm, middle, loud). */
const WEIGHTS = Object.freeze({
  storm: [0.5 * RAIN_WEIGHT, 1.1 * RAIN_WEIGHT, 1.8 * RAIN_WEIGHT],
  snow: [1.8, 1.0, 0.4],
  ash: [1.3, 1.0, 0.7],
  neonrain: [0.7 * RAIN_WEIGHT, 1.1 * RAIN_WEIGHT, 1.4 * RAIN_WEIGHT],
  noir: [1, 1, 1],
  blacklight: [0.8, 1.0, 1.4],
  sandstorm: [0.6, 1.0, 1.5],
});

export const energyBand = (energy) => (energy < 0.3 ? 0 : energy < 0.6 ? 1 : 2);

export const weightOf = (name, band) => WEIGHTS[name]?.[band] ?? 1;

/** The fits of `world` among `avail` (an unknown world is the ground). */
const fitsOf = (world, avail) => {
  const list = Object.hasOwn(FITS, world) ? FITS[world] : FITS.ground;
  return list.filter((name) => avail.includes(name));
};

/** One of `names` by weight, from the unit number `u`. */
function weighted(names, band, u) {
  let total = 0;
  for (const name of names) total += weightOf(name, band);
  let at = u * total;
  for (const name of names) {
    at -= weightOf(name, band);
    if (at < 0) return name;
  }
  return names[names.length - 1] ?? null;
}

export function openTo(past, avail = ATMOS) {
  const last = past[past.length - 1] ?? null;
  const lately = past.slice(-REST);
  return avail.filter((name) => !lately.includes(name) && !(REPAINT.includes(name) && REPAINT.includes(last)));
}

export function pickAtmo(seed, visit, world, energy, prev = null, avail = ATMOS) {
  const names = fitsOf(world, avail).filter((name) => name !== prev);
  const repaints = names.filter((name) => REPAINT.includes(name));
  const others = names.filter((name) => !REPAINT.includes(name));
  const u = drawOf(`atmo:carry:${seed}:${visit}:${world}`);
  const plain = world === 'ground' || !Object.hasOwn(FITS, world) ? CARRY.ground : CARRY.other;
  const from = u < CARRY.repaint && repaints.length > 0 ? repaints : u < CARRY.repaint + plain ? others : [];
  return weighted(from, energyBand(energy ?? 0.3), drawOf(`atmo:pick:${seed}:${visit}:${world}`));
}

export const rollIn = (seed, section) => drawOf(`atmo:roll:${seed}:${section}`) < ROLL_CHANCE;

export function rollPick(seed, section, world, energy, avail = ATMOS) {
  const names = fitsOf(world, avail).filter((name) => !REPAINT.includes(name));
  if (names.length === 0) return null;
  return weighted(names, energyBand(energy ?? 0.3), drawOf(`atmo:rollpick:${seed}:${section}:${world}`));
}
