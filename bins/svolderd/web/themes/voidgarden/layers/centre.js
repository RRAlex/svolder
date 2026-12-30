/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The centre piece's pure part: which kind a section shows, what every kind publishes as `ctx.hero`, and the VJ's cue
// for a swap. No DOM, no GPU, no clock, nothing random but the seeded kind. The layer that hosts the kinds is
// layers/centre-host.js; the kinds are layers/hero.js (`sphere`) and layers/centre/<kind>.js.
//
//   CENTRES, ALTERNATIVES            the kind names; the ones that are not the sphere
//   NO_LAND                          the world kinds and drawn places with no land the ground bars could rise from
//   NO_BAND                          the world kinds whose walls stand close round the flight
//   SPHERE_SHARE                     the chance a section shows the sphere
//   LEADS                            what in the music calls each alternative: a tune the ribbon, a heavy bass the
//                                    monolith, many drums the land's bars
//   pickCentre(seed, section, world, last, heard, since) -> name
//                                    one pick, pure: about half `sphere`; an alternative never twice in a row (`last`
//                                    the pick before) where there is another; `landbars` never in a world of
//                                    `NO_LAND`, `ribbon` never in one of `NO_BAND`. `world` is the drawn place on show
//                                    (proto/places.js) where there is one, else the world kind. With `heard` (by-ear.js
//                                    `heardOf`) the one that leads the music most, the sphere while nothing stands out
//                                    (`PLAIN`); `since(name)` the picks since it was shown
//   centreAt(seed, sections, world, hear) -> name
//                                    the pick of section number `sections` (the director's count) along the chain of
//                                    picks from the first section, so every reader of the same seed, count and world
//                                    sees the same name; cached. `hear()` -> what is heard, or null, is asked for a
//                                    pick not made yet, and that pick stands; without it the seed's own chain is read
//                                    (a still's)
//   centreWord(word) -> name | null  the debug word `centre:<name>`
//   HERO_FIELDS                      the fields of the `ctx.hero` record
//   createHeroRecord() -> record     a record to fill (`kind.record(out)`), reused every frame
//   resetHeroRecord(out)             `out` back to the defaults, in place (a swap leaves no field of the last kind)
//   createCentreCue() -> cue         the VJ's side: `step(seed, sections, world, down, forced, hear)` -> `out`
//                                    (`swap`, `warm`)

import { LAND_PLACES, hostOfWorld } from '../proto/places.js';
import { hashStr, mulberry } from '../rng.js';
import { recordAt } from './centre/flight-spot.js';
import { chosen, createTurns } from '../by-ear.js';

export const CENTRES = Object.freeze(['sphere', 'ribbon', 'monolith', 'landbars']);
export const ALTERNATIVES = Object.freeze(CENTRES.filter((name) => name !== 'sphere'));
/** The world kinds and drawn places with no ground under the flight line that the ground bars could
 * rise from: a drawn land has a ground of its own, which is not made of the rings they lift. */
export const NO_LAND = Object.freeze(['sky', 'space', 'underwater', 'tunnel', ...LAND_PLACES]);
/** The world kinds whose walls stand close round the flight: the ribbon has no room to dance there. */
export const NO_BAND = Object.freeze(['tunnel', 'library', 'cave']);
export const SPHERE_SHARE = 0.5;
export const LEADS = Object.freeze({ ribbon: 'tune', monolith: 'bass', landbars: 'dense' });
/** An alternative leads from about this place among real songs on: the sphere has half of them. */
export const PLAIN = 0.85;

/**
 * The kind of one section. `last` is the pick before (a name of `CENTRES`): an alternative never follows itself, so the
 * pool is the others the world can show (`landbars` needs land, `ribbon` room beside the way), or the only one. The
 * sphere's share is `SPHERE_SHARE` of the picks.
 */
export function pickCentre(seed, section, world, last = 'sphere', heard = null, since = () => 1) {
  const rng = mulberry(hashStr(`centre:${seed}:${section}`));
  const roll = rng();
  const which = rng();
  if (!heard && roll < SPHERE_SHARE) return 'sphere';
  const barred = { landbars: NO_LAND, ribbon: NO_BAND };
  // (a drawn place bars what is listed for it and what is listed for the world it stands in for)
  const bars = (kind) => kind === world || kind === hostOfWorld(world);
  const able = ALTERNATIVES.filter((name) => !barred[name]?.some(bars));
  const pool = able.length > 1 ? able.filter((name) => name !== last) : able;
  const at = Math.min(pool.length - 1, Math.floor(which * pool.length));
  if (!heard) return pool[at];
  // (the sphere may stay from one section to the next)
  const waits = (name) => (name === 'sphere' ? Math.max(1, since(name)) : since(name));
  const fit = (name) => (name === 'sphere' ? PLAIN : heard[LEADS[name]]);
  return chosen([...pool.slice(at), ...pool.slice(0, at), 'sphere'], fit, waits);
}

const CHAINS = new Map();
const CHAINS_MAX = 64;
/** What a page has shown, whatever the visit. */
const SHOWN = createTurns();
const since = (name) => SHOWN.since('centre', name);

/** The pick of section number `sections` for `seed` in `world`: the chain of picks from section 0, each the
 * `last` of the next, kept per seed and world and extended as sections come. */
export function centreAt(seed, sections, world, hear = null) {
  const key = `${seed}:${world}:${hear ? 'heard' : ''}`;
  let chain = CHAINS.get(key);
  if (!chain) {
    if (CHAINS.size >= CHAINS_MAX) CHAINS.delete(CHAINS.keys().next().value);
    chain = [];
    CHAINS.set(key, chain);
  }
  const at = Math.max(0, Math.floor(Number.isFinite(sections) ? sections : 0));
  const heard = chain.length <= at ? hear?.() ?? null : null;
  // (nothing was heard for the sections before a visit's first one: they have its pick)
  const name = heard && pickCentre(seed, at, world, chain.at(-1), heard, since);
  for (let s = chain.length; s <= at; s++) chain.push(name ?? pickCentre(seed, s, world, chain[s - 1]));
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

const NOWHERE = Object.freeze({
  t: 0, sdt: 0, x: 0, y: 0, z: 0,
});
/** `out` back to `createHeroRecord()`'s numbers, in place: nothing is made. */
export const resetHeroRecord = (out) => recordAt(out, NOWHERE, 0, NOWHERE);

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
    step(seed, sections, world, down, forced = null, hear = null) {
      out.swap = undefined;
      out.warm = undefined;
      if (forced !== null) return out;
      const moved = seed !== forSeed || world !== forWorld;
      if (moved || sections !== forSections) {
        forSeed = seed;
        forSections = sections;
        forWorld = world;
        target = centreAt(seed, sections, world, hear);
        next = centreAt(seed, sections + 1, world, hear);
      }
      if (moved) {
        shown = target;
        SHOWN.see('centre', shown);
        warmed = null;
        return out;
      }
      if (!down) return out;
      if (target !== shown) {
        // the swap takes the kind built ahead (when it is the one); the next warm-up comes a bar later
        shown = target;
        SHOWN.see('centre', shown);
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
