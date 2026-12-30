/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for what a visit to a world of Void Garden leaves behind (themes/voidgarden/worlds/, proto/, layers/, tsl/lib.js):
// nothing, however many there are in a night. The real layers go from world to world, each made ahead first as the page does, and three
// things are followed: the storage buffers (three frees a geometry's buffers with it, and a storage buffer only when somebody says so), the
// colour sets every frame moves, and the geometries of the drawn places, which must leave the page's memory and not only the card's.
// The drawn lands and places go through it twice: as they are, and with all that can meet them there (proto/mix.js) on show.
// Run: node voidgarden-kept.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { bareGpu } from './fixtures/bare-gpu.mjs';
import { cases, n } from './tally.mjs';

const WEB = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url);
globalThis.location = { search: '' };
const T = await import(new URL('vendor/three.webgpu.js', WEB).href);
const TSL = await import(new URL('vendor/three.tsl.js', WEB).href);
const { createLayers } = await import(new URL('layers.js', WEB).href);
const { createLib } = await import(new URL('tsl/lib.js', WEB).href);
const { createRig } = await import(new URL('motion.js', WEB).href);
const { WORLD_KINDS } = await import(new URL('worlds/index.js', WEB).href);
const { KIND_PLACES, LAND_PLACES, loadPlaces } = await import(new URL('proto/places.js', WEB).href);
const { MEETS } = await import(new URL('proto/mix.js', WEB).href);

const { ok, okLater } = cases(process.argv[2]);
setFlagsFromString('--expose-gc');
const collect = runInNewContext('gc');
const settle = () => new Promise((resolve) => { setImmediate(resolve); });

/** TSL with every storage buffer followed: `live` holds where each was made, until its attribute is disposed of. */
function followed() {
  const live = new Map();
  const S = {
    ...TSL,
    instancedArray(...args) {
      const buffer = TSL.instancedArray(...args);
      const at = new Error('made').stack.split('\n').slice(2)
        .map((l) => l.match(/voidgarden\/(.*?):(\d+):\d+/)).filter((m) => m && !m[1].endsWith('tsl/lib.js'));
      live.set(buffer.value, at.length ? `${at[0][1]}:${at[0][2]}` : '?');
      buffer.value.addEventListener('dispose', () => live.delete(buffer.value));
      return buffer;
    },
  };
  return { S, live };
}

const gpuOf = (S, tier = 'webgpu') => bareGpu(T, S, tier);

const frameOf = (layers, rig, seed, t) => ({
  t, dt: 1 / 30, cam: rig.cam, u: { ...rig.u, light: 1, loud: 0.8, bass: 0.6, time: t },
  events: [], section: 'build', cues: {}, looping: true, seed, live: { silent: false }, palette: null,
  director: { seed, beat: t * 2, bpm: 120, section: 'build', pending: null, groove: { energy: 0.7 }, worldKind: layers.world },
  budget: { wfx: true, vjfx: true, water: 1, rings: 1 },
});

/** One visit: the world made ahead on the frame before it, built, seen for some frames. */
async function visit(layers, kind, seed, t) {
  const rig = createRig({ seed });
  const step = (n) => {
    for (let i = 0; i < n; i++) {
      rig.step(1 / 30, { motion: 'full', features: { loud: 0.8, bass: 0.6 }, cues: {}, director: { seed, beat: t * 2, bpm: 120, section: 'build' }, events: [], aspect: 16 / 9, terrain: layers.ctx.terrain });
      layers.update(frameOf(layers, rig, seed, t + i / 30));
      layers.ctx.air.keep?.(); // (as the chain does after the scene's draw)
    }
  };
  layers.prepare(kind, seed);
  step(2);
  await settle();
  layers.build(seed, kind);
  step(3);
  await settle();
}

ok('a_table_gives_its_storage_buffer_back', () => {
  const { S, live } = followed();
  const lib = createLib(T, S, 'webgpu');
  const table = lib.table(16);
  assert.equal(live.size, 1);
  table.dispose();
  assert.equal(live.size, 0, 'its buffer is disposed of');
});

/** Back to the ground in clear air: an atmosphere on show holds its own tables and colours, as it should. */
async function home(layers, clock) {
  do await visit(layers, 'ground', ++clock.seed, clock.t += 1); while (layers.ctx.atmo.name !== null);
}

/** What `more` leaves beyond what stood before it, by the place that made it; it starts and ends at home. */
async function leftBy(seen, layers, more, clock) {
  await home(layers, clock);
  const before = new Set(seen.live.keys());
  await more();
  await home(layers, clock);
  const left = {};
  for (const [value, at] of seen.live) if (!before.has(value)) left[at] = (left[at] ?? 0) + 1;
  return left;
}

/** Every drawn land and place of `layers` from here on has all that can meet it on show from its first frame: the lights, the towers and
 * the fire at their full level, and black and white where it keeps a colour. */
function meetAll(layers) {
  layers.ctx.meets.level = () => 1;
  layers.ctx.guests = { name: 'noir', level: 1, of: () => 'noir', begin: () => 'noir', step() {} };
}
/** That what can meet the land or place on show is there. */
function met(layers, place) {
  const { air, stand } = layers.ctx;
  if (MEETS.noir.includes(place)) assert.equal(typeof air.keep, 'function', `${place}: what keeps its colour`);
  if (['beacons', 'city', 'fire'].some((name) => MEETS[name].includes(place))) assert.ok(stand, `${place}: what stands on it`);
}

const ROUNDS = 4;
await loadPlaces();
const ALONE = () => {};
const GROUPS = [
  ['the_worlds', WORLD_KINDS, ALONE], ['the_drawn_lands', LAND_PLACES, ALONE], ['the_drawn_places', KIND_PLACES, ALONE],
  ['the_drawn_lands_with_all_that_meets_them', LAND_PLACES, meetAll], ['the_drawn_places_in_black_and_white', KIND_PLACES, meetAll],
];
for (const [what, kinds, dress] of GROUPS) {
  await okLater(`${what}_keep_no_storage_buffer_once_left`, async () => {
    const seen = followed();
    const layers = createLayers(gpuOf(seen.S), { seed: 0 });
    dress(layers);
    const clock = { t: 0, seed: 0 };
    const lap = async () => { for (const kind of kinds) await visit(layers, kind, ++clock.seed, clock.t += 1); };
    await lap(); // (what is made once, at its first use, stays)
    const left = await leftBy(seen, layers, async () => { for (let i = 0; i < ROUNDS; i++) await lap(); }, clock);
    assert.deepEqual(left, {}, `kept after ${ROUNDS * kinds.length} visits`);
  });
}

await okLater('a_world_made_ahead_and_never_shown_keeps_no_storage_buffer', async () => {
  const seen = followed();
  const layers = createLayers(gpuOf(seen.S), { seed: 0 });
  const clock = { t: 0, seed: 0 };
  await visit(layers, 'underwater', ++clock.seed, clock.t += 1);
  const left = await leftBy(seen, layers, async () => {
    for (let i = 0; i < ROUNDS; i++) {
      layers.prepare('underwater', ++clock.seed);
      await settle();
      layers.prepare(null);
      await settle();
    }
  }, clock);
  assert.deepEqual(left, {});
});

/** The colour sets `layers` takes from here on (tsl/lib.js `tones`: `setUniforms` moves every one of them each frame), each with
 * the thing it is for, until it is dropped. */
function followSets(layers) {
  const live = new Map();
  const { lib } = layers.ctx;
  const { tones } = lib;
  lib.tones = (key, ...rest) => {
    const set = tones(key, ...rest);
    const { letGo } = set.main;
    live.set(set, String(key).replace(/[\d.]+/g, '#'));
    set.main.letGo = () => {
      live.delete(set);
      letGo?.();
    };
    return set;
  };
  return { live };
}

for (const [what, kinds, dress] of GROUPS) {
  await okLater(`${what}_keep_no_colour_set_once_left`, async () => {
    const layers = createLayers(gpuOf(TSL), { seed: 0 });
    dress(layers);
    const clock = { t: 0, seed: 0 };
    const lap = async () => { for (const kind of kinds) await visit(layers, kind, ++clock.seed, clock.t += 1); };
    await lap();
    const seen = followSets(layers);
    const left = await leftBy(seen, layers, async () => { for (let i = 0; i < ROUNDS; i++) await lap(); }, clock);
    assert.deepEqual(left, {}, `kept after ${ROUNDS * kinds.length} visits`);
  });
}

/** The places of `kinds` whose geometries, or what stood on them, are still in the page's memory two worlds after they were left. */
async function heldBy(kinds, dress = ALONE) {
  const layers = createLayers(gpuOf(TSL), { seed: 0 });
  dress(layers);
  const clock = { t: 0, seed: 0 };
  const seen = [];
  const look = (kind) => {
    const { made } = layers.ctx.placed();
    for (const o of made.objects) o.traverse((x) => { if (x.geometry) seen.push([kind, new WeakRef(x.geometry)]); });
    if (layers.ctx.stand) seen.push([kind, new WeakRef(layers.ctx.stand)]);
    if (dress !== ALONE) met(layers, kind);
  };
  for (const kind of kinds) {
    await visit(layers, kind, ++clock.seed, clock.t += 1);
    look(kind);
  }
  await visit(layers, 'space', ++clock.seed, clock.t += 1);
  await visit(layers, 'ground', ++clock.seed, clock.t += 1);
  const drawn = {};
  for (const [kind] of seen) drawn[kind] = (drawn[kind] ?? 0) + 1;
  assert.deepEqual(Object.keys(drawn), [...kinds], 'every place drew something');
  assert.ok(layers.ctx.stage === null, 'the light that stood in the last of them is let go of');
  // (a look at a weak reference holds its object to the end of the job, and the collector takes some rounds)
  let held;
  for (let i = 0; i < 12; i++) {
    collect();
    await settle();
    held = {};
    for (const [kind, ref] of seen) if (ref.deref()) held[kind] = (held[kind] ?? 0) + 1;
    if (!Object.keys(held).length) break;
    await settle();
  }
  return held;
}

await okLater('a_drawn_land_left_is_let_go_of', async () => { assert.deepEqual(await heldBy(LAND_PLACES), {}); });
await okLater('a_drawn_place_left_is_let_go_of', async () => { assert.deepEqual(await heldBy(KIND_PLACES), {}); });
await okLater('a_drawn_land_left_with_all_that_met_it_is_let_go_of', async () => { assert.deepEqual(await heldBy(LAND_PLACES, meetAll), {}); });
await okLater('a_drawn_place_left_in_black_and_white_is_let_go_of', async () => { assert.deepEqual(await heldBy(KIND_PLACES, meetAll), {}); });

console.log(`${n} ok`);
