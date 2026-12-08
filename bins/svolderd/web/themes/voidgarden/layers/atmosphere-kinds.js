/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The atmospheres' table and picks (layers/atmosphere.js draws them): which atmospheres exist, which worlds each
// fits, and the seeded choices of a world visit and of a section's roll-in. Pure: no DOM, no clock, seeded hashes
// only.
//
//   ATMOS                 the names, in order
//   FITS                  `{ [world]: names[] }`: the atmospheres a world takes (the underwater, tunnel and space
//                         worlds take only noir and blacklight)
//   CARRY                 the chance a visit carries one: the ground's, and any other world's
//   ROLL_CHANCE           the chance a section change rolls one into a visit that has none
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

import { hashStr, mulberry } from '../rng.js';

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

/** The chance a visit carries an atmosphere: the ground's is the higher (the plain ground is the look to show least);
 * about 2 in 3 over the worlds of a session. */
export const CARRY = Object.freeze({ ground: 0.8, other: 0.65 });

/** The chance a section change brings an atmosphere into a visit that has none. */
export const ROLL_CHANCE = 0.3;

/** The music's weight of each atmosphere per band (calm, middle, loud). */
const WEIGHTS = Object.freeze({
  storm: [0.5, 1.1, 1.8],
  snow: [1.8, 1.0, 0.4],
  ash: [1.3, 1.0, 0.7],
  neonrain: [0.7, 1.1, 1.4],
  noir: [1, 1, 1],
  blacklight: [0.8, 1.0, 1.4],
  sandstorm: [0.6, 1.0, 1.5],
});

export const energyBand = (energy) => (energy < 0.3 ? 0 : energy < 0.6 ? 1 : 2);

export const weightOf = (name, band) => WEIGHTS[name]?.[band] ?? 1;

const unit = (text) => mulberry(hashStr(text))();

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

export function pickAtmo(seed, visit, world, energy, prev = null, avail = ATMOS) {
  const names = fitsOf(world, avail).filter((name) => name !== prev);
  if (names.length === 0) return null;
  const chance = world === 'ground' || !Object.hasOwn(FITS, world) ? CARRY.ground : CARRY.other;
  if (unit(`atmo:carry:${seed}:${visit}:${world}`) >= chance) return null;
  return weighted(names, energyBand(energy ?? 0.3), unit(`atmo:pick:${seed}:${visit}:${world}`));
}

export const rollIn = (seed, section) => unit(`atmo:roll:${seed}:${section}`) < ROLL_CHANCE;

export function rollPick(seed, section, world, energy, avail = ATMOS) {
  const names = fitsOf(world, avail);
  if (names.length === 0) return null;
  return weighted(names, energyBand(energy ?? 0.3), unit(`atmo:rollpick:${seed}:${section}:${world}`));
}
