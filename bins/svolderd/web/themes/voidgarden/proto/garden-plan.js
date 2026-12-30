/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The giant garden's builds as numbers: which one a visit gets and from what in the music, its proportions, and its ground as the flight and
// the checks read it. ./garden.js draws the same ground on the graphics card.
//
//   grass    a forest of grass that leans over the flight
//   caps     a wood of giant mushrooms, their caps a lit roof
//   pond     over the water of a pond, the leaves of the lotus above like roofs
//   winter   dry umbels in the frost, webs with frozen dew between their stems
//
// The measures of the music are the song's character when the place is made (./mood.js), each 0 to 1.

import { noise } from './noise.js';
import { clamp, lerp, sst } from '../num.js';
import { sized } from './forms.js';

/** The builds, and what of each measure speaks for one: the full and busy song grows the grass, heavy bass in minor the great mushrooms, a
 * clear tune in major lies on the water, a bright and bare song is winter. */
export const FORMS = Object.freeze({
  grass: { by: { loud: 0.75, dense: 0.7 } },
  caps: { by: { bass: 0.9, minor: 0.85 } },
  pond: { by: { tune: 0.75, minor: 0.05 } },
  winter: { by: { bright: 0.8, dense: 0.25 } },
});

/** The proportions: `[from, to, measure, reason]`; the measure runs from the first number to the second. */
export const PROPORTIONS = Object.freeze({
  tall: [0.88, 1.16, 'loud', 'loud is high'],
  wide: [0.82, 1.18, 'bass', 'low notes have broad caps and leaves'],
  many: [0.62, 1, 'dense', 'many hits, many stems'],
  dry: [0.15, 0.95, 'minor', 'minor is late in the year'],
  dew: [0.35, 1, 'bright', 'bright glitters'],
  bloom: [0.3, 1, 'tune', 'a clear tune opens the flowers'],
  ice: [0.7, 1.45, 'bass', 'low notes make the frozen brook wide'],
});

/** How the winter's brook winds along the way: two swings, `[turns per unit, share of the seed, units]`. (No noise: every corner of every blade asks for its ground.) */
export const BROOK = Object.freeze([[0.024, 1, 6.4], [0.063, 2.3, 3.2]]);

export function planOf(r, forms, mood) {
  const P = { off: Math.floor(r() * 400), forms, mood };
  sized(PROPORTIONS, mood, r, P);
  return P;
}

/** The proportions that go on with the music, bar after bar, once the garden stands: it grows and sinks a little as the song gets louder and softer, the
 * flowers open and close with the tune, the dew swells with the brightness. */
export const LIVE = Object.freeze(['tall', 'bloom', 'dew']);
/** What they are now, for `P` and the song's character `mood`, into `out`: as planned where the music is as it was then. */
export function liveOf(P, mood, out = {}) {
  for (const name of LIVE) {
    const [a, b, key] = PROPORTIONS[name];
    out[name] = P[name] + (b - a) * ((mood?.[key] ?? 0.5) - (P.mood?.[key] ?? mood?.[key] ?? 0.5));
    out[name] = clamp(out[name], Math.min(a, b), Math.max(a, b));
  }
  return out;
}

/** The lane: nothing grows within `clear` of the flight's line below `roof`. */
export const CLEAR = 9.5;
export const ROOF = 21;
/** How far a small change of the music takes the garden: this share of the plants at the least change. */
export const LEAST = 0.55;
/** The pond's water when it is whole and before, units. */
export const WATER = Object.freeze([-7, 0]);

/** How far a plant is on its way to the visit's second build: `own` its own number, `ahead` how far ahead of the camera it stands. The near ones go
 * first and it runs on ahead from there. */
export const wayAt = (form, own, ahead) => sst(0, 1, form * 1.75 - 0.4 * own - 0.35 * clamp(ahead / 230));
export const stayOf = (far) => lerp(LEAST, 1.01, sst(0.4, 1, far));

const field = (P, d, z) => 2.6 * noise(d * 0.045 + P.off, z * 0.045) + 1.3 * noise(d * 0.17 + P.off, z * 0.17 + 5) * sst(3, 14, Math.abs(d)) - 0.6;
const GROUNDS = {
  grass: field,
  caps: field,
  // snow the wind has laid in long backs, a brook between them that has frozen over
  winter: (P, d, z) => Math.max(P.ice ?? 0, 3.4 * noise(d * 0.034 + P.off, z * 0.021) + 1.5 * noise(d * 0.12 + P.off, z * 0.05 + 5) - 0.7
    - 2.6 * Math.exp(-(((d - BROOK.reduce((sum, [rate, phase, wide]) => sum + wide * Math.sin(z * rate + P.off * phase), 0)) / 7.5) ** 2))),
  // the bed under the water, and the pond's banks
  pond: (P, d, z) => -7 + 17 * sst(58, 104, Math.abs(d) + 16 * noise(z * 0.03 + P.off, 7.5)),
};
export const formsOf = (P) => P.forms ?? ['grass', 'grass'];
/** The ground at `d` across from the flight's line; `form` how far the visit has gone over. */
export function groundAt(P, form, d, z) {
  const [a, b] = formsOf(P);
  if (GROUNDS[a] === GROUNDS[b] || form <= 0) return GROUNDS[a](P, d, z);
  return form >= 1 ? GROUNDS[b](P, d, z) : lerp(GROUNDS[a](P, d, z), GROUNDS[b](P, d, z), sst(0, 1, form));
}
export const wetOf = (P, form) => { const [a, b] = formsOf(P); return (a === 'pond' ? 1 - sst(0, 1, form) : 0) + (b === 'pond' ? sst(0, 1, form) : 0); };
/** How high the pond's water stands. */
export const levelOf = (P, form) => lerp(WATER[0], WATER[1], wetOf(P, form));
