/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The centre piece's pure part: which kind a section shows, what every kind publishes as `ctx.hero`, and the VJ's cue
// for a swap. No DOM, no GPU, no clock, nothing random but the seeded kind. The layer that hosts the kinds is
// layers/centre-host.js; the kinds are layers/hero.js (`sphere`) and layers/centre/<kind>.js.
//
//   CENTRES, ALTERNATIVES, NO_LAND   the kind names; the ones that are not the sphere; the world kinds with no land
//   SPHERE_SHARE                     the chance a section shows the sphere
//   pickCentre(seed, section, world, last) -> name
//                                    one pick, pure: about half `sphere`; an alternative never twice in a row (`last`
//                                    the pick before); `landbars` never in a world of `NO_LAND`
//   centreAt(seed, sections, world)  the pick of section number `sections` (the director's count) along the chain of
//                                    picks from the first section, so every reader of the same seed, count and world
//                                    sees the same name; cached
//   centreWord(word) -> name | null  the debug word `centre:<name>`
//   HERO_FIELDS                      the fields of the `ctx.hero` record
//   createHeroRecord() -> record     a record to fill (`kind.record(out)`), reused every frame
//   resetHeroRecord(out)             `out` back to the defaults, in place (a swap leaves no field of the last kind)
//   createCentreCue() -> cue         the VJ's side: `step(seed, sections, world, down)` -> `out` (`swap`, `warm`)

import { hashStr, mulberry } from '../rng.js';

export const CENTRES = Object.freeze(['sphere', 'ribbon', 'monolith', 'landbars']);
export const ALTERNATIVES = Object.freeze(CENTRES.filter((name) => name !== 'sphere'));
/** The world kinds with no ground under the flight line: the ground bars have nothing to rise from. */
export const NO_LAND = Object.freeze(['sky', 'space', 'underwater', 'tunnel']);
export const SPHERE_SHARE = 0.5;

/**
 * The kind of one section. `last` is the pick before (a name of `CENTRES`): an alternative never follows itself, so the
 * pool is the others (`landbars` only where there is land). The sphere's share is `SPHERE_SHARE` of the picks.
 */
export function pickCentre(seed, section, world, last = 'sphere') {
  const rng = mulberry(hashStr(`centre:${seed}:${section}`));
  const roll = rng();
  const which = rng();
  if (roll < SPHERE_SHARE) return 'sphere';
  const pool = ALTERNATIVES.filter((name) => name !== last && (name !== 'landbars' || !NO_LAND.includes(world)));
  return pool[Math.min(pool.length - 1, Math.floor(which * pool.length))];
}

const CHAINS = new Map();
const CHAINS_MAX = 64;

/** The pick of section number `sections` for `seed` in `world`: the chain of picks from section 0, each the
 * `last` of the next, kept per seed and world and extended as sections come. */
export function centreAt(seed, sections, world) {
  const key = `${seed}:${world}`;
  let chain = CHAINS.get(key);
  if (!chain) {
    if (CHAINS.size >= CHAINS_MAX) CHAINS.delete(CHAINS.keys().next().value);
    chain = [];
    CHAINS.set(key, chain);
  }
  const at = Math.max(0, Math.floor(Number.isFinite(sections) ? sections : 0));
  for (let s = chain.length; s <= at; s++) chain.push(pickCentre(seed, s, world, s === 0 ? 'sphere' : chain[s - 1]));
  return chain[at];
}

/** The kind the debug word `centre:<name>` asks for, or null. */
export const centreWord = (word) => (typeof word === 'string' && word.startsWith('centre:')
  && CENTRES.includes(word.slice(7)) ? word.slice(7) : null);

/** The fields every kind's `record(out)` writes: `t` the frame's time, `sdt` the rig's step in seconds, `at` (`x`, `y`,
 * `z`, `size`) the kind's visual centre and radius (a size of 0 is no centre: the lens ring, the flash, the river's
 * ripples and the grid's rings pass it by), `pos` the centre as an array (the slab's is its foot, sunk while it rises),
 * `hs` the size the swarm and the hero's light read, and the sphere's own numbers the swarm reads (`form`, `swarm`,
 * `kick`, `lift`, `px`, `foc`). */
export const HERO_FIELDS = Object.freeze([
  't', 'sdt', 'at', 'pos', 'hs', 'form', 'swarm', 'kick', 'lift', 'px', 'foc',
]);

/** A `ctx.hero` record to fill: nothing is made per frame, the host hands the same one to every consumer. */
export function createHeroRecord() {
  return {
    t: 0, sdt: 0, at: { x: 0, y: 0, z: 0, size: 0 }, pos: [0, 0, 0], hs: 0, form: 0, swarm: 0, kick: 0, lift: 0,
    px: 1, foc: 1,
  };
}

/** `out` back to `createHeroRecord()`'s numbers, in place: nothing is made. */
export function resetHeroRecord(out) {
  out.t = 0;
  out.sdt = 0;
  out.at.x = 0;
  out.at.y = 0;
  out.at.z = 0;
  out.at.size = 0;
  out.pos[0] = 0;
  out.pos[1] = 0;
  out.pos[2] = 0;
  out.hs = 0;
  out.form = 0;
  out.swarm = 0;
  out.kick = 0;
  out.lift = 0;
  out.px = 1;
  out.foc = 1;
}

/**
 * The VJ's side of a swap: on a downbeat it compares the pick of the section on show with the kind it last asked for
 * and, when they differ, names the kind to swap to (`out.swap`); and on a downbeat with no swap it names the kind the
 * next section will show (`out.warm`, null to let go of one), so the host builds it a bar ahead. `out` is rewritten
 * in place by `step`; `swap` and `warm` are `undefined` when there is nothing to say. A world change resyncs without a
 * swap (the change's own cover and the host's build had shown the new pick). `forced` (the debug word) silences it.
 */
export function createCentreCue() {
  const out = { swap: undefined, warm: undefined };
  let shown = null;
  let warmed = null;
  // what the picks below were made for (compared by value, nothing is built per step)
  let forSeed = null;
  let forSections = -1;
  let forWorld = null;
  let target = 'sphere';
  let next = 'sphere';
  return {
    out,
    step(seed, sections, world, down, forced = null) {
      out.swap = undefined;
      out.warm = undefined;
      if (forced !== null) return out;
      const moved = seed !== forSeed || world !== forWorld;
      if (moved || sections !== forSections) {
        forSeed = seed;
        forSections = sections;
        forWorld = world;
        target = centreAt(seed, sections, world);
        next = centreAt(seed, sections + 1, world);
      }
      if (moved) {
        shown = target;
        warmed = null;
        return out;
      }
      if (!down) return out;
      if (target !== shown) {
        // the swap takes the kind built ahead (when it is the one); the next warm-up comes a bar later
        shown = target;
        out.swap = target;
        if (warmed === target) warmed = null;
        return out;
      }
      const wanted = next !== shown && next !== 'sphere' ? next : null;
      if (wanted !== warmed) {
        warmed = wanted;
        out.warm = wanted;
      }
      return out;
    },
    reset() {
      shown = null;
      warmed = null;
      forSeed = null;
      forSections = -1;
      forWorld = null;
    },
  };
}
