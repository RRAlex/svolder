/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The beacon kinds' ids and names (pure data, shared by layers/beacons.js and debug.js's
// `beacon:<kind>` word). Ten kinds: pillars, masts, lighthouse, obelisks, runway and stones keep
// the ids 0 to 5; the crowd lasers, strobing towers, arcs and spotlights are 6, 8, 9 and 10 (7 is
// the id of an empty slot, which nothing draws).

/** The new kinds' ids. */
export const NEW_KINDS = Object.freeze([6, 8, 9, 10]);

/** Every kind's id, old then new. */
export const ALL_KINDS = Object.freeze([0, 1, 2, 3, 4, 5, ...NEW_KINDS]);

/** The name of each kind (the word after `beacon:`). */
export const KIND_NAMES = Object.freeze({
  0: 'pillars', 1: 'masts', 2: 'lighthouse', 3: 'obelisks', 4: 'runway', 5: 'stones',
  6: 'lasers', 8: 'towers', 9: 'arcs', 10: 'spots',
});

/** The id of the kind called `name`, or null. */
export function kindOfName(name) {
  const hit = Object.entries(KIND_NAMES).find(([, v]) => v === name);
  return hit ? Number(hit[0]) : null;
}

/** The names of all the kinds, for the debug word's check. */
export const KIND_WORDS = Object.freeze(Object.values(KIND_NAMES));

/** The kind words, as the other lanes' name for the list (the same array as `KIND_WORDS`). */
export const BEACON_KINDS = KIND_WORDS;

/** The id of the kind called `name`, or -1 when no kind has that name. */
export const beaconKindOf = (name) => kindOfName(name) ?? -1;

/** The crystals' forms (the word after `crystalform:`): a cluster of crystals, one tall spire, floating shards. */
export const CRYSTAL_FORMS = Object.freeze(['cluster', 'spire', 'shards']);

/** The masts' silhouettes (the word after `chimney:`): a slim tapering shaft, a stack of square tiers, a twisted prism. */
export const CHIMNEY_FORMS = Object.freeze(['slim', 'stacked', 'twisted']);

/** What the air of the world is made of for a beam: the sky's fog `fogD` and `mist`, and the haze of the post composite
 * (`air`: its density per unit of eye distance times its level, 0 when the haze is off). */
export const AIR_K = 40;

/** How thick the air is for a beam's halo, 0.2 in clear air to 1.5 in thick haze. Nothing of the frame's status cue enters. */
export const hazeOf = ({ fogD = 0.005, air = 0, mist = 0.3 }) => {
  const v = 0.25 + fogD * 70 + air * AIR_K + mist * 0.7;
  return v < 0.2 ? 0.2 : v > 1.5 ? 1.5 : v;
};

/** The air as the layers hold it: `ctx.air`'s density and level, `ctx.env`'s fog and mist (uniforms; a missing one reads as the
 * default), written into `out`. */
export function airReading(ctx, out = { fogD: 0.005, air: 0, mist: 0.3 }) {
  const a = ctx?.air?.uniforms;
  out.air = a ? (a.density?.value ?? 0) * (a.level?.value ?? 0) : 0;
  out.fogD = ctx?.env?.fogD?.value ?? 0.005;
  out.mist = ctx?.env?.mist?.value ?? 0.3;
  return out;
}
