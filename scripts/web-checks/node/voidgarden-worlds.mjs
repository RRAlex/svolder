/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's world seams (0.43.0 task 2.1: themes/voidgarden/worlds/*.js,
// vj/journey.js, the conductor's world picks, the land's flight hooks in motion.js, the moved flora and
// water tables, debug.js's `world:` and `journey:`): the world sequence of a seed is pure and about two in
// three ground, `kindWeights` follow the part and the energy, every module has the contract's shape, the
// runtime hides a world's `off` layers and installs its flight line and land hooks, a journey hands the
// camera through continuously, the conductor chooses a world's kind fresh-first and weighted by the music
// and changes through a journey when the two worlds have one (else a warp), and the flight reads
// `flightX` / `flightY`; and the review's fixes: a forced world is built once, the camera is continuous through
// a terrain swap on a real rig, the post hook and the journey's cover, the swing follows the flight line, the
// ground is about two fifths of the time over a song (2 h of the song fixtures, about 50 s), one camera path, a
// module for each mount with its context, `wfx` read once a visit, a forced journey chained. Run: node voidgarden-worlds.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { createDirector, WORLDS } from '../../../bins/svolderd/web/themes/voidgarden/director.js';
import {
  JOURNEY_KINDS, MODULES, WORLD_KINDS, createWorldRuntime, journeyBetween, kindWeights, moduleOf, worldOf,
} from '../../../bins/svolderd/web/themes/voidgarden/worlds/index.js';
import { JOURNEYS, createJourney, journeyPose } from '../../../bins/svolderd/web/themes/voidgarden/vj/journey.js';
import { createVj } from '../../../bins/svolderd/web/themes/voidgarden/vj/conductor.js';
import { createMemory } from '../../../bins/svolderd/web/themes/voidgarden/vj/memory.js';
import { FLORA } from '../../../bins/svolderd/web/themes/voidgarden/layers/flora-kinds.js';
import { WATER } from '../../../bins/svolderd/web/themes/voidgarden/layers/water-kinds.js';
import { createRig } from '../../../bins/svolderd/web/themes/voidgarden/motion.js';
import * as LAYERS_API from '../../../bins/svolderd/web/themes/voidgarden/layers.js';
import * as JOURNEY from '../../../bins/svolderd/web/themes/voidgarden/vj/journey.js';
import * as WORLDS_API from '../../../bins/svolderd/web/themes/voidgarden/worlds/index.js';
import { createTerrain } from '../../../bins/svolderd/web/themes/voidgarden/layers/land.js';
import { createFeed } from '../../../bins/svolderd/web/themes/voidgarden/scene-wire.js';
import { songOf } from './fixtures/vj-songs.mjs';
import { debugOf } from '../../../bins/svolderd/web/themes/voidgarden/debug.js';
import { BUDGET, ladderOf } from '../../../bins/svolderd/web/themes/voidgarden/budget.js';

let n = 0;
const only = process.argv[2];
const ok = (name, fn) => {
  if (only && !name.includes(only)) return;
  fn();
  n++;
  console.log('ok', name);
};

const LAYERS = ['sky', 'land', 'river', 'flora', 'beacons', 'hero', 'particles', 'marks', 'objects', 'post'];
const ABSTRACT = WORLD_KINDS.filter((k) => k !== 'ground');

ok('the_world_kinds_are_the_eight_in_order', () => {
  assert.deepEqual(WORLD_KINDS, ['ground', 'sky', 'space', 'underwater', 'tunnel', 'grid', 'mirror', 'data']);
  assert.ok(Object.isFrozen(WORLD_KINDS));
  assert.equal(WORLDS, 6, 'a set is still six worlds');
});

ok('world_of_is_pure_and_the_director_walks_it', () => {
  for (let seed = 0; seed < 30; seed += 1.7) {
    for (let i = 0; i < 8; i++) {
      assert.deepEqual(worldOf(seed, i), worldOf(seed, i), 'same input, same world');
      assert.ok(WORLD_KINDS.includes(worldOf(seed, i).kind));
    }
    assert.deepEqual(worldOf(seed, 3), worldOf(seed, 3 + WORLDS), 'the set comes round');
    const d = createDirector();
    d.state.seed = seed;
    for (let w = 0; w < WORLDS; w++) {
      assert.equal(d.worldSeed(w), worldOf(seed, w).seed, 'the seed is the explore hash, as before');
      assert.deepEqual(d.state.worldAt(w), worldOf(seed, w));
    }
  }
  assert.equal(worldOf(12.34, 0).seed, 12.34, 'world 0 of a track is the track\'s own seed');
  assert.equal(worldOf(12.34, 0).kind, 'ground', 'a track opens on the ground');
  assert.notEqual(worldOf(12.34, 2, 1).seed, worldOf(12.34, 2, 0).seed, 'a new set has its own seeds');
});

ok('about_two_in_three_worlds_are_ground_over_200_seeds', () => {
  const count = Object.fromEntries(WORLD_KINDS.map((k) => [k, 0]));
  let total = 0;
  for (let s = 0; s < 200; s++) {
    for (let i = 0; i < WORLDS; i++) {
      count[worldOf(s * 0.37 + 1, i).kind]++;
      total++;
    }
  }
  const share = count.ground / total;
  assert.ok(share > 0.6 && share < 0.74, `ground is ${share.toFixed(3)} of the worlds`);
  for (const k of ABSTRACT) assert.ok(count[k] > 20, `${k} comes up (${count[k]})`);
});

ok('kind_weights_follow_the_part_and_the_energy', () => {
  for (const part of ['build', 'drop', 'groove', 'break', 'newtrack']) {
    for (const e of [0, 0.4, 1]) {
      const w = kindWeights(part, e);
      assert.deepEqual(Object.keys(w), [...WORLD_KINDS]);
      for (const k of WORLD_KINDS) assert.ok(w[k] > 0 && Number.isFinite(w[k]), `${part} ${e} ${k}`);
      assert.equal(w.ground, 1, 'ground is the unit');
    }
  }
  const calm = kindWeights('break', 0.1);
  const dense = kindWeights('drop', 0.95);
  assert.ok(calm.sky > dense.sky && calm.underwater > dense.underwater, 'calm favours sky and underwater');
  assert.ok(dense.tunnel > calm.tunnel && dense.space > calm.space, 'a dense drop favours tunnel and space');
  assert.ok(calm.sky > 1 && calm.underwater > 1 && dense.tunnel > 1 && dense.space > 1);
  assert.ok(dense.tunnel > dense.sky && dense.space > dense.underwater);
  assert.ok(calm.sky > calm.tunnel && calm.underwater > calm.space);
  assert.deepEqual(kindWeights('drop', 0.5), kindWeights('drop', 0.5), 'pure');
});

ok('every_world_module_has_the_contract_shape', () => {
  assert.deepEqual(Object.keys(MODULES), [...WORLD_KINDS]);
  for (const kind of WORLD_KINDS) {
    const m = moduleOf(kind);
    assert.equal(m.name, kind);
    assert.ok(Array.isArray(m.off) && m.off.every((l) => LAYERS.includes(l)), `${kind}.off names layers`);
    for (const f of ['flight', 'build', 'update', 'dispose']) assert.equal(typeof m[f], 'function', `${kind}.${f}`);
    if (kind === 'ground') {
      assert.deepEqual(m.off, []);
      assert.equal(m.journey, undefined);
    } else {
      assert.ok(m.journey && typeof m.journey.from === 'string' && JOURNEY_KINDS.includes(m.journey.kind), `${kind}.journey`);
      assert.ok(WORLD_KINDS.includes(m.journey.from));
    }
  }
  assert.deepEqual(JOURNEY_KINDS, ['climb', 'climb-further', 'dive', 'approach', 'dissolve', 'flip', 'glyph-rise']);
  assert.ok(moduleOf('sky').off.includes('land') && moduleOf('space').off.includes('land'), 'the abstract worlds hide the land');
  assert.equal(moduleOf('nope'), MODULES.ground, 'an unknown kind is the ground');
});

ok('the_runtime_hides_off_layers_and_installs_the_flight_and_land_hooks', () => {
  const calls = [];
  const terrain = { riverX: (z) => z * 2, height: () => 0 };
  const ctx = { terrain, land: { applyWorld: () => calls.push('apply') } };
  const rt = createWorldRuntime(ctx);
  assert.equal(typeof ctx.world.vertex, 'function');
  const node = {};
  assert.equal(ctx.world.vertex(node), node, 'the land hooks are the identity at rest');
  assert.equal(ctx.world.colour(node), node);
  rt.select('ground');
  rt.build(5);
  assert.equal(terrain.flightX(3), 6, 'the flight line defaults to the river');
  assert.equal(terrain.flightY(3), 0);
  assert.deepEqual([...rt.off], []);
  assert.equal(rt.kind, 'ground');
  rt.select('sky'); // 0.43.0 2.5 hook: the sky's body needs the layers' context (voidgarden-worlds-skyspace.mjs builds it)
  assert.deepEqual([...rt.off], moduleOf('sky').off);
  assert.equal(rt.kind, 'sky');
  // a module of its own: a flight line, land hooks, a body
  const seen = [];
  const fake = {
    name: 'fake', off: ['land', 'flora'], journey: { from: 'ground', kind: 'dive' },
    flight: () => ({ flightX: () => 7, flightY: (z) => z + 1 }),
    build(c, seed) { seen.push(['build', seed]); c.world.vertex = (x) => ({ wrapped: x }); },
    update() { seen.push(['update']); },
    dispose() { seen.push(['dispose']); },
  };
  const rt2 = createWorldRuntime(ctx, { ground: moduleOf('ground'), fake });
  rt2.select('fake');
  calls.length = 0;
  rt2.build(9);
  assert.equal(terrain.flightX(1), 7);
  assert.equal(terrain.flightY(1), 2);
  assert.deepEqual([...rt2.off], ['land', 'flora']);
  assert.deepEqual(ctx.world.vertex(node), { wrapped: node }, 'the module\'s land hook is in force');
  assert.deepEqual(calls, ['apply'], 'the land is told to take the hooks');
  rt2.update({ t: 1 });
  assert.deepEqual(seen, [['build', 9], ['update']]);
  rt2.select('ground');
  assert.deepEqual(seen.at(-1), ['dispose'], 'leaving a world disposes it');
  assert.equal(ctx.world.vertex(node), node, 'the hooks are the identity again');
  calls.length = 0;
  rt2.build(9);
  assert.equal(terrain.flightX(3), 6, 'the ground\'s flight is the river again');
  assert.deepEqual(calls, ['apply']);
});

ok('a world with no flight line of its own follows the ground\'s flight line, not the river, so a switch does not slide the camera', () => {
  const terrain = {
    riverX: (z) => z * 2 + 150, height: () => 0, ground: { flightX: (z) => z * 2 + 10, flightY: () => 0, groundY: () => 3 },
  };
  const none = { name: 'none', off: [], flight: () => null, build() {}, update() {}, dispose() {} };
  const rt = createWorldRuntime({ terrain, land: { applyWorld() {} } }, { ground: moduleOf('ground'), none });
  for (const kind of ['ground', 'none']) {
    rt.select(kind);
    rt.build(5);
    assert.equal(terrain.flightX(3), 16, `${kind} keeps the ground's flight line`);
    assert.equal(terrain.groundY(3), 3, `${kind} keeps the ground's level under the line`);
  }
  const own = { name: 'own', off: [], flight: () => ({ flightX: () => 7, flightY: () => 40 }), build() {}, update() {}, dispose() {} };
  const rt3 = createWorldRuntime({ terrain, land: { applyWorld() {} } }, { ground: moduleOf('ground'), own });
  rt3.select('own');
  rt3.build(5);
  assert.equal(terrain.groundY(3), 0, 'a world with a flight line of its own has no ground lift');
  const bare = { riverX: (z) => z * 2, height: () => 0 };
  const rt2 = createWorldRuntime({ terrain: bare, land: { applyWorld() {} } }, { ground: moduleOf('ground'), none });
  rt2.select('none');
  rt2.build(5);
  assert.equal(bare.flightX(3), 6, 'without a ground seam it is the river');
});

ok('the sky and the underwater world fly the ground\'s flight line, not the river, so a climb or a dive does not slide the camera', () => {
  const terrain = {
    riverX: (z) => z * 2 + 150, height: () => 0, ground: { flightX: (z) => z * 2 + 10, flightY: () => 0, groundY: () => 3 },
  };
  for (const kind of ['sky', 'underwater']) {
    assert.equal(moduleOf(kind).flight(terrain).flightX(3), 16, `${kind} flies the ground's line`);
  }
  const bare = { riverX: (z) => z * 2, height: () => 0 };
  for (const kind of ['sky', 'underwater']) assert.equal(moduleOf(kind).flight(bare).flightX(3), 6, `${kind}: the river without a ground seam`);
});

/** A camera path moving at `speed` units a second along z (and a sway), as the rig's `cam` is. */
const camAt = (t, speed = 30) => ({
  x: Math.sin(t) * 2, y: 4 + Math.sin(t * 0.7), z: -speed * t, lookX: 0, lookY: 3, lookZ: -speed * t - 34, roll: 0.01, fov: 55,
});

ok('a_journey_hands_the_camera_through_continuously', () => {
  const pairs = ABSTRACT.map((k) => [moduleOf(k).journey.from, k]);
  assert.equal(new Set(pairs.map(([, to]) => moduleOf(to).journey.kind)).size, 7, 'seven journeys');
  for (const [from, to] of [...pairs, ...pairs.map(([a, b]) => [b, a])]) {
    const run = createJourney();
    let prev = null;
    let lastK = -1;
    let t = 0;
    let done = false;
    for (let i = 0; i < 30 * 30 && !done; i++) {
      t = i / 30;
      const out = run.step(1 / 30, { from, to, cam: camAt(t), t });
      assert.ok(out.k >= lastK - 1e-9 && out.k >= 0 && out.k <= 1, `${from}>${to}: k ${out.k}`);
      lastK = out.k;
      if (prev) {
        const step = Math.hypot(out.cam.x - prev.x, out.cam.y - prev.y, out.cam.z - prev.z);
        assert.ok(step <= 2, `${from}>${to}: the camera stepped ${step.toFixed(2)} u in 1/30 s`);
      }
      prev = { x: out.cam.x, y: out.cam.y, z: out.cam.z };
      done = out.done;
    }
    assert.ok(done, `${from}>${to} ends`);
    assert.equal(lastK, 1);
    assert.ok(t > 1.5 && t < 12, `${from}>${to} lasts ${t.toFixed(1)} s`);
  }
  assert.deepEqual(Object.keys(JOURNEYS), [...JOURNEY_KINDS]);
});

ok('journey_between_finds_the_move_and_its_reverse_or_none', () => {
  assert.deepEqual(journeyBetween('ground', 'sky'), { kind: 'climb', reverse: false });
  assert.deepEqual(journeyBetween('sky', 'ground'), { kind: 'climb', reverse: true });
  assert.deepEqual(journeyBetween('ground', 'underwater'), { kind: 'dive', reverse: false });
  assert.equal(journeyBetween('tunnel', 'sky'), null);
  assert.equal(journeyBetween('ground', 'ground'), null);
  const run = createJourney();
  const out = run.step(1, { from: 'tunnel', to: 'sky', cam: camAt(0), t: 0 });
  assert.equal(out.done, true, 'no journey between the two: done at once');
});

ok('the_moved_flora_and_water_rows_are_unchanged', () => {
  const flora = [
    ['pine forest', [0.85, 0, 6, 1]], ['cypress groves', [0.8, 1, 2, 1.05]], ['broadleaf wood', [0.85, 2, 6, 0.95]],
    ['winter woods', [0.6, 3, 0, 1]], ['palm shore', [0.55, 2, 4, 1]], ['crystal grove', [0.6, 5, 3, 1]],
    ['willow banks', [0.7, 0, 6, 1]], ['mixed wood', [0.55, 0, 2, 1]], ['dead pines', [0.65, 3, 1, 1.05]],
  ];
  assert.deepEqual(FLORA.slice(0, flora.length).map((f) => [f.name, f.f]), flora);
  const water = [
    ['mirror', [0.3, 0.4, 1, 0]], ['choppy', [1.4, 1.2, 0.6, 0]], ['glass river', [0.6, 0.8, 0.9, 0]], ['glowing', [0.7, 0.6, 0.8, 1]],
  ];
  assert.deepEqual(WATER.slice(0, water.length).map((w) => [w.name, w.w]), water);
  assert.ok(Object.isFrozen(FLORA) && Object.isFrozen(WATER));
});

// ---- the director's world kind --------------------------------------------------------------------

ok('the_director_keeps_the_kind_of_the_world_it_shows', () => {
  const d = createDirector();
  d.state.seed = 3.3;
  assert.equal(d.state.worldKind, 'ground');
  let idx = 1;
  while (worldOf(3.3, idx).kind === 'ground') idx++;
  d.jump(idx, 'warp');
  assert.equal(d.state.worldKind, worldOf(3.3, idx).kind);
  assert.equal(d.state.seed, worldOf(3.3, idx).seed);
  d.jump(0, 'drift');
  assert.equal(d.state.worldKind, 'ground');
  // through the fade the kind comes with the seed, at black
  const f = createDirector();
  f.state.seed = 3.3;
  f.jump(idx, 'fade');
  assert.equal(f.state.worldKind, 'ground', 'the old world shows until black');
  for (let i = 0; i < 40; i++) f.step(0.05, { raw: { bass: 0, mid: 0, high: 0 }, values: { loud: 0.3, flux: 0 }, now: i * 50 });
  assert.equal(f.state.seed, worldOf(3.3, idx).seed);
  assert.equal(f.state.worldKind, worldOf(3.3, idx).kind);
  // a forced kind (the debug word's journey) overrides the sequence's
  const g = createDirector();
  g.state.seed = 3.3;
  g.jump(1, 'journey', null, 'tunnel');
  assert.equal(g.state.worldKind, 'tunnel');
  assert.equal(g.state.seed, g.worldSeed(1));
});

// ---- the conductor's world change ------------------------------------------------------------------

const ALL = Object.freeze({ drift: 1, vjfx: true });

/** A conductor over a director state by hand: the world kinds of the next worlds are `kinds[i]` (world i), the
 * current one `kinds[0]`; `memory` is the VJ's own. */
function synth({
  kinds, energy = 0.5, section = 'build', memory = createMemory(), level = 1, afford = ALL,
}) {
  const vj = createVj({ seed: 5, memory });
  const d = {
    seed: 5, beat: 0, bpm: 120, section, peak: 0, fade: 1, fadeDir: 0, world: 0, still: false, trackFade: false,
    groove: { energy, kick: 0, snare: 0, hat: 0 }, worldKind: kinds[0],
    worldSeed: (w) => 5 + w * 1.3,
    worldAt: (w) => ({ kind: kinds[((w % kinds.length) + kinds.length) % kinds.length], seed: 5 + w * 1.3 }),
  };
  const values = { loud: 0.6, flux: 0.2 };
  const jumps = [];
  const out = [];
  const cam = { x: 0, y: 4, z: 0, lookX: 0, lookY: 3, lookZ: -34 };
  const run = (seconds) => {
    for (let i = 0; i < Math.round(seconds * 30); i++) {
      d.beat += (1 / 30) * 2;
      cam.z -= 1;
      const events = [];
      vj.step(1 / 30, {
        director: d, values, events, level, afford, wallMs: 0, cam,
        jump: (index, cover, kind) => {
          jumps.push({ index, cover, kind });
          d.world = index;
          d.worldKind = kind ?? d.worldAt(index).kind;
        },
      });
      for (const e of events) out.push({ at: d.beat, ...e });
    }
  };
  return { vj, d, run, jumps, out };
}

const types = (out, type) => out.filter((e) => e.type === type);

/** Run a drop's entry on `s` and let the world change finish. */
function drop(s) {
  s.run(10);
  s.d.section = 'drop';
  s.run(14);
}

ok('a_world_change_with_a_journey_runs_it_and_changes_at_its_middle', () => {
  const s = synth({ kinds: ['ground', 'sky', 'ground', 'ground', 'ground'], energy: 0.05 });
  s.run(10);
  s.d.section = 'drop';
  s.run(0.1);
  const j = types(s.out, 'vj-journey');
  assert.equal(j.length, 1, 'a journey, not a warp');
  assert.deepEqual([j[0].kind, j[0].from, j[0].to], ['climb', 'ground', 'sky']);
  assert.equal(types(s.out, 'vj-warp').length, 0);
  assert.equal(s.vj.V.warp.kind, null);
  assert.equal(s.vj.V.journey.kind, 'climb');
  assert.equal(s.jumps.length, 0, 'the world does not change at the start');
  s.run(JOURNEYS.climb.dur * 0.3);
  assert.equal(s.jumps.length, 0);
  s.run(JOURNEYS.climb.dur * 0.4);
  assert.equal(s.jumps.length, 1, 'the world changes in the journey\'s middle');
  assert.equal(s.jumps[0].cover, 'journey');
  assert.equal(s.d.worldKind, 'sky');
  const here = camAt(2);
  const moved = journeyPose(here, s.vj.V.journey); // 0.43.0 2.5 hook: the climb is a lift, no longer a straight pass
  assert.ok(moved.x === here.x && moved.z === here.z && moved.y > here.y, 'the camera is handed through the journey');
  assert.equal(s.vj.V.journey.reverse, false);
  s.run(JOURNEYS.climb.dur);
  assert.equal(s.vj.V.journey.kind, null, 'the journey ends');
  assert.equal(journeyPose(here, s.vj.V.journey), here, 'with no journey the camera is the page\'s own');
  assert.equal(s.jumps.length, 1);
});

ok('a_world_change_without_a_journey_is_a_warp_as_today', () => {
  const s = synth({ kinds: ['sky', 'tunnel', 'sky', 'sky', 'sky'], energy: 0.9 });
  s.run(10);
  s.d.section = 'drop';
  s.run(0.1);
  assert.equal(types(s.out, 'vj-warp').length, 1, 'sky to tunnel has no journey: a warp');
  assert.equal(types(s.out, 'vj-journey').length, 0);
  s.run(3);
  assert.equal(s.jumps.length, 1);
  assert.ok(['warp', 'drift'].includes(s.jumps[0].cover));
  const g = synth({ kinds: ['ground', 'ground', 'ground', 'ground', 'ground'] });
  g.run(10);
  g.d.section = 'drop';
  g.run(3);
  assert.equal(types(g.out, 'vj-warp').length, 1, 'ground to ground: a warp');
});

ok('the_kind_is_picked_by_the_music_among_the_next_worlds', () => {
  // two candidates the memory counts as equally fresh: the weights of the part and the energy decide
  const kinds = ['ground', 'tunnel', 'sky', 'ground', 'ground'];
  const dense = synth({ kinds, energy: 0.95 });
  drop(dense);
  assert.equal(dense.d.worldKind, 'tunnel', 'a dense drop goes to the tunnel');
  const calm = synth({ kinds, energy: 0.05 });
  drop(calm);
  assert.equal(calm.d.worldKind, 'sky', 'a lighter drop goes to the sky');
});

ok('the_kinds_are_fresh_first', () => {
  const kinds = ['ground', 'sky', 'underwater', 'ground', 'ground'];
  // the memory has shown the sky and the ground lately: the underwater (not shown) comes
  const memory = createMemory();
  memory.see('world:kind', 'sky', 0);
  memory.see('world:kind', 'ground', 0);
  const s = synth({ kinds, energy: 0.05, memory });
  drop(s);
  assert.equal(s.d.worldKind, 'underwater', 'the unseen kind is chosen');
  const memory2 = createMemory();
  memory2.see('world:kind', 'underwater', 0);
  memory2.see('world:kind', 'ground', 0);
  const t = synth({ kinds, energy: 0.05, memory: memory2 });
  drop(t);
  assert.equal(t.d.worldKind, 'sky');
});

ok('still_and_calm_keep_their_rules_for_a_journey', () => {
  const still = synth({ kinds: ['ground', 'sky', 'ground', 'ground', 'ground'], energy: 0.05, level: 0 });
  still.run(10);
  still.d.section = 'drop';
  still.run(14);
  assert.equal(types(still.out, 'vj-journey').length, 0, 'Still: no journey');
  assert.equal(still.jumps.length, 0);
  const calm = synth({ kinds: ['ground', 'sky', 'ground', 'ground', 'ground'], energy: 0.05, level: 0.5 });
  calm.run(10);
  calm.d.section = 'drop';
  calm.run(0.1);
  assert.equal(types(calm.out, 'vj-journey').length, 1, 'Calm: a journey is a calm move');
  calm.run(JOURNEYS.climb.dur * 1.4);
  assert.equal(calm.vj.V.journey.kind, 'climb', 'Calm stretches it');
});

ok('a_gap_performs_the_owed_world_change_and_ends_the_journey', () => {
  const s = synth({ kinds: ['ground', 'sky', 'ground', 'ground', 'ground'], energy: 0.05 });
  s.run(10);
  s.d.section = 'drop';
  s.run(0.5);
  assert.equal(s.vj.V.journey.kind, 'climb');
  s.vj.step(2, {
    director: s.d, values: { loud: 0.6, flux: 0.2 }, events: [], level: 1, afford: ALL, wallMs: 0, cam: null,
    jump: (index, cover) => { s.jumps.push({ index, cover }); s.d.worldKind = s.d.worldAt(index).kind; },
  });
  assert.equal(s.jumps.length, 1, 'the change owed is done at the gap');
  assert.equal(s.vj.V.journey.kind, null);
});

ok('the_journey_word_forces_a_journey_on_a_downbeat', () => {
  const kinds = ['ground', 'ground', 'ground', 'ground', 'ground'];
  const vj = createVj({ seed: 5, force: { journey: 'dive' } });
  const d = {
    seed: 5, beat: 0, bpm: 120, section: 'build', peak: 0, fade: 1, fadeDir: 0, world: 0, still: false, trackFade: false,
    groove: { energy: 0.4, kick: 0, snare: 0, hat: 0 }, worldKind: 'ground', worldSeed: (w) => 5 + w,
    worldAt: (w) => ({ kind: kinds[w % 5], seed: 5 + w }),
  };
  const jumps = [];
  const out = [];
  for (let i = 0; i < 30 * 20; i++) {
    d.beat += 2 / 30;
    const events = [];
    vj.step(1 / 30, {
      director: d, values: { loud: 0.6, flux: 0.2 }, events, level: 1, afford: ALL, wallMs: 0, cam: { x: 0 },
      jump: (index, cover, kind) => { jumps.push({ index, cover, kind }); d.worldKind = kind ?? 'ground'; },
    });
    out.push(...events);
  }
  const j = types(out, 'vj-journey');
  assert.ok(j.length >= 1 && j[0].kind === 'dive' && j[0].to === 'underwater', JSON.stringify(j[0]));
  assert.equal(jumps[0].kind, 'underwater', 'the forced journey lands in the world that owns it');
  assert.equal(jumps[0].cover, 'journey');
});

// ---- the flight line -------------------------------------------------------------------------------

ok('the_flight_reads_flight_x_and_flight_y_and_defaults_to_the_river', () => {
  const run = (terrain) => {
    const rig = createRig({ seed: 3 });
    for (let i = 0; i < 90; i++) {
      rig.step(1 / 30, {
        motion: 'full', features: { loud: 0.4 }, cues: {}, director: { section: 'build', groove: { energy: 0.3, bar: 0, kick: 0 }, beat: i / 15 },
        events: [], aspect: 1.6, terrain,
      });
    }
    return { ...rig.cam };
  };
  const river = (z) => 3 * Math.sin(z * 0.01);
  const base = { riverX: river, height: () => 0 };
  const same = { riverX: river, height: () => 0, flightX: river, flightY: () => 0 };
  assert.deepEqual(run(same), run(base), 'flightX = riverX and flightY = 0 is the flight of today');
  const away = run({ riverX: river, height: () => 0, flightX: (z) => river(z) + 25, flightY: () => 0 });
  const ref = run(base);
  assert.ok(Math.abs(away.x - ref.x - 25) < 1, `the flight leaves the river: ${away.x - ref.x}`);
  const up = run({ riverX: river, height: () => 0, flightX: river, flightY: () => 40 });
  assert.ok(up.y - ref.y > 30, `the flight line's height lifts the camera: ${up.y - ref.y}`);
});

// ---- review fixes (fix round 1) --------------------------------------------------------------------

ok('a_forced_world_is_built_once_not_each_step', () => {
  // the scene rebuilds the layers when the seed or the KIND ASKED changes; a forced `world:<kind>` shows that
  // kind whatever is asked, so the asked kind (not the shown one) is what the check compares
  const view = { seed: 4, asked: 'ground', world: 'tunnel' };
  assert.equal(LAYERS_API.needsBuild(view, 4, 'ground'), false, 'a forced world: nothing to rebuild');
  assert.equal(LAYERS_API.needsBuild(view, 5, 'ground'), true, 'a new seed rebuilds');
  assert.equal(LAYERS_API.needsBuild(view, 4, 'sky'), true, 'a new kind asked rebuilds');
});

/** A rig over the real terrain of `seed`, the seam the layers make. */
const seamOf = (seed) => {
  const t = createTerrain(seed);
  return { height: t.height, riverX: t.riverX, flightX: t.riverX, flightY: () => 0 };
};
const rigStep = (rig, terrain, i) => rig.step(1 / 30, {
  motion: 'full', features: { loud: 0.4 }, cues: {},
  director: { section: 'build', groove: { energy: 0.3, bar: 0, kick: 0 }, beat: i / 15 },
  events: [], aspect: 1.6, terrain,
});

ok('the_camera_is_continuous_through_a_terrain_swap_on_a_real_rig', () => {
  const pairs = [];
  for (const seed of [7, 8, 3, 12.34, 55.5]) {
    for (let i = 1; i < 6; i++) {
      const w = worldOf(seed, i);
      if (w.kind !== 'ground') pairs.push([seed, w.seed, w.kind]);
    }
  }
  assert.ok(pairs.length >= 8);
  for (const [a, b, kind] of pairs.slice(0, 12)) {
    for (const dur of [3, 7]) {
      for (const reverse of [false, true]) {
        const rig = createRig({ seed: a });
        const from = seamOf(reverse ? b : a);
        const to = seamOf(reverse ? a : b);
        const cam = JOURNEY.createJourneyCam();
        const J = { kind: 'climb', from: 'ground', to: kind, reverse, age: 0, dur, k: 0, switched: false };
        let terrain = from;
        let epoch = 0;
        let prev = null;
        let prevLook = null;
        let worst = 0;
        let worstLook = 0;
        let swap = false;
        for (let i = 0; i < 90; i++) rigStep(rig, terrain, i);
        const steps = Math.round(dur * 30) + 60;
        for (let i = 0; i < steps; i++) {
          // the scene's order: the journey's k, then the rig on the terrain of that tick, the layers rebuilt after
          if (swap) { terrain = to; epoch++; swap = false; }
          J.age = i / 30;
          J.k = Math.min(1, J.age / dur);
          rigStep(rig, terrain, 90 + i);
          const out = cam.pose(rig.cam, J.k < 1 ? J : { kind: null }, i / 30, epoch);
          if (J.k >= 0.5 && terrain === from) swap = true;
          if (prev) worst = Math.max(worst, Math.hypot(out.x - prev.x, out.y - prev.y, out.z - prev.z));
          prev = { x: out.x, y: out.y, z: out.z };
          // the look-at point is the view: it may not jump either
          if (prevLook) worstLook = Math.max(worstLook, Math.hypot(out.lookX - prevLook[0], out.lookY - prevLook[1], out.lookZ - prevLook[2]));
          prevLook = [out.lookX, out.lookY, out.lookZ];
        }
        assert.ok(worst <= 2, `${a} -> ${b} (${kind}, ${dur} s${reverse ? ', reverse' : ''}): the camera stepped ${worst.toFixed(2)} u`);
        assert.ok(worstLook <= 2, `${a} -> ${b} (${kind}, ${dur} s${reverse ? ', reverse' : ''}): the look point stepped ${worstLook.toFixed(2)} u`);
      }
    }
  }
});

ok('a_second_journey_on_one_camera_keeper_starts_from_the_rig_camera', () => {
  const base = { x: 0, y: 5, z: -100, lookX: 0, lookY: 4, lookZ: -120 };
  const chains = [['climb', 'dive'], ['climb', 'climb-further'], ['dive', 'dive']];
  for (const [k1, k2] of chains) {
    const cam = JOURNEY.createJourneyCam();
    let prev = null;
    let worst = 0;
    const call = (c, J, t, epoch) => {
      const o = cam.pose(c, J, t, epoch);
      if (prev) worst = Math.max(worst, Math.hypot(o.x - prev.x, o.y - prev.y, o.z - prev.z));
      prev = { x: o.x, y: o.y, z: o.z };
      return o;
    };
    // journey 1: the rig jumps 30 u at the swap
    for (let i = 0; i <= 60; i++) {
      const k = i / 60;
      call({ ...base, x: k < 0.5 ? 0 : 30 }, { kind: k1, k, reverse: false }, i / 30, k < 0.5 ? 0 : 1);
    }
    // back to back (a step of idle between, or none at all): the second one starts with the rig at x 30
    for (let i = 0; i < 3; i++) call({ ...base, x: 30 }, { kind: null, k: 0 }, 3 + i / 30, 1);
    for (let i = 1; i <= 20; i++) {
      const o = call({ ...base, x: 30 }, { kind: k2, k: i * 0.01, reverse: false }, 4 + i / 30, 1);
      assert.ok(Math.abs(o.x - 30) < 1e-6, `${k1} -> ${k2}: before the second swap the camera is the rig's (x ${o.x.toFixed(2)})`);
    }
    assert.ok(worst <= 2, `${k1} -> ${k2}: the camera stepped ${worst.toFixed(2)} u`);
  }
});

ok('the_swap_catch_up_cap_is_frame_rate_independent', () => {
  const base = { x: 0, y: 5, z: -100, lookX: 0, lookY: 4, lookZ: -120 };
  // the case tests the swap's cap, not a move: the climb's lift is stubbed out
  const was = JOURNEY.MOVES.climb;
  JOURNEY.MOVES.climb = () => {};
  for (const hz of [30, 144]) {
    const cam = JOURNEY.createJourneyCam();
    const dt = 1 / hz;
    let prev = null;
    let worstPerSecond = 0;
    // a short journey: the swap's offset eases away faster than the cap allows, so the cap decides the speed
    const n = Math.round(0.5 * hz);
    for (let i = 0; i <= n + hz; i++) {
      const k = Math.min(1, i / n);
      const J = i <= n ? { kind: 'climb', k, reverse: false } : { kind: null, k: 0 };
      const o = cam.pose({ ...base, x: k < 0.5 ? 0 : 60 }, J, i * dt, k < 0.5 ? 0 : 1);
      if (prev) worstPerSecond = Math.max(worstPerSecond, Math.hypot(o.x - prev.x, o.y - prev.y, o.z - prev.z) / dt);
      prev = { x: o.x, y: o.y, z: o.z };
    }
    // at most MAX_STEP per 1/30 s: 48 u/s, whatever the rate
    assert.ok(worstPerSecond <= JOURNEY.MAX_STEP * 30 * 1.01, `${hz} Hz: ${worstPerSecond.toFixed(1)} u/s`);
    assert.ok(worstPerSecond >= JOURNEY.MAX_STEP * 30 * 0.9, `${hz} Hz: the cap bites (${worstPerSecond.toFixed(1)} u/s)`);
  }
  JOURNEY.MOVES.climb = was;
});

ok('the_world_post_hook_is_the_identity_at_rest_and_the_runtime_tells_the_chain', () => {
  const calls = [];
  const ctx = { terrain: { riverX: () => 0 }, chain: { applyWorld: () => calls.push('apply') } };
  const rt = createWorldRuntime(ctx);
  const node = {};
  assert.equal(typeof ctx.world.post, 'function', 'there is a post hook');
  assert.equal(ctx.world.post(node), node, 'the identity at rest');
  assert.equal(ctx.world.post, WORLDS_API.IDENTITY, 'the one identity the chain compares against');
  const mine = (n) => ({ mine: n });
  const fake = { name: 'fake', off: [], build(c) { c.world.post = mine; }, update() {}, dispose() {}, flight: () => null };
  const rt2 = createWorldRuntime(ctx, { ground: moduleOf('ground'), fake });
  rt2.select('fake');
  calls.length = 0;
  rt2.build(1);
  assert.equal(ctx.world.post, mine, 'the module fills the hook');
  assert.deepEqual(calls, ['apply'], 'the chain takes it');
  rt2.select('ground');
  assert.equal(ctx.world.post, WORLDS_API.IDENTITY, 'back to the identity when the world is left');
  assert.ok(rt && rt2);
});

ok('every_journey_has_a_cover_that_is_full_at_the_switch', () => {
  assert.deepEqual(Object.keys(JOURNEY.COVERS), [...JOURNEY_KINDS]);
  const out = { strength: 0, r: 0, g: 0, b: 0 };
  const J = { kind: null, k: 0 };
  assert.equal(JOURNEY.coverOf(J, out).strength, 0, 'no journey: no cover');
  for (const kind of JOURNEY_KINDS) {
    const dur = JOURNEYS[kind].dur;
    let prev = 0;
    let worst = 0;
    J.kind = kind;
    for (let i = 0; i <= dur * 30; i++) {
      J.k = i / (dur * 30);
      const s = JOURNEY.coverOf(J, out).strength;
      assert.ok(s >= 0 && s <= 1);
      if (i > 0) worst = Math.max(worst, Math.abs(s - prev));
      prev = s;
      if (Math.abs(J.k - 0.5) < 1 / (dur * 30) + 1e-9) assert.ok(s > 0.99, `${kind}: the cover is full at the switch (k ${J.k}: ${s})`);
    }
    J.k = 0;
    assert.equal(JOURNEY.coverOf(J, out).strength, 0, `${kind}: starts clear`);
    J.k = 1;
    assert.equal(JOURNEY.coverOf(J, out).strength, 0, `${kind}: ends clear`);
    assert.ok(worst < 0.2, `${kind}: the cover never steps by ${worst.toFixed(2)} in a frame`);
    for (const c of ['r', 'g', 'b']) assert.ok(out[c] >= 0 && out[c] <= 1);
  }
});

ok('the_swing_and_the_clearance_follow_the_flight_line', () => {
  // a world whose flight line is not the river: the swing's hero spot and the clearance read the flight line, so
  // the river's line is never asked (it throws here) while a drag swings the camera
  const terrain = {
    riverX: () => { throw new Error('the river was asked'); },
    height: () => 0, flightX: (z) => 25 + 4 * Math.sin(z * 0.02), flightY: () => 0,
  };
  const run = (swing) => {
    const rig = createRig({ seed: 3 });
    for (let i = 0; i < 90; i++) {
      rig.step(1 / 30, {
        motion: 'full', features: { loud: 0.4 }, cues: {}, swing,
        director: { section: 'build', groove: { energy: 0.3, bar: 0, kick: 0 }, beat: i / 15 },
        events: [], aspect: 1.6, terrain,
      });
    }
    return { ...rig.cam };
  };
  const rest = run(null);
  const swung = run({ x: 1, y: 0 });
  assert.ok(Math.abs(swung.x - rest.x) > 1, `the swing still turns the camera (${Math.abs(swung.x - rest.x).toFixed(2)} u)`);
});

/** The ground's share of the time over 2 h of the song fixtures, the real feed (as the page runs it). */
function groundShare(seed) {
  const KINDS = ['edm', 'flat', 'dense', 'edm', 'calm', 'flat', 'edm', 'dense'];
  const store = new Map();
  const memory = createMemory({ store: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) } });
  const feed = createFeed({ memory });
  feed.director.state.seed = 12.34 + seed;
  const total = 2 * 3600;
  let T = 0;
  let track = 0;
  let ground = 0;
  let all = 0;
  while (T < total) {
    const kind = KINDS[track % KINDS.length];
    const song = songOf(kind, { seed: seed + track, bars: kind === 'edm' ? null : 90 });
    if (track > 0) feed.director.track(`t${track}`, `a${seed + track}`);
    for (const step of song.steps(20)) {
      const t = T + step.t;
      if (t > total) break;
      const events = feed.director.step(step.dt, {
        frame: step.frame, raw: step.raw, values: step.values, now: t * 1000, offsetMs: 0, mute: false, pause: false,
      });
      feed.vj.step(step.dt, {
        director: feed.director.state, values: step.values, events, level: 1, afford: { drift: 1, vjfx: true, wfx: true },
        wallMs: t * 1000, jump: (i, c, k) => feed.director.jump(i, c, events, k),
      });
      all += step.dt;
      if (feed.director.state.worldKind === 'ground') ground += step.dt;
    }
    T += song.seconds;
    track++;
  }
  return ground / all;
}

ok('the_ground_shows_about_two_fifths_of_the_time_over_a_song', () => {
  const shares = [1, 2, 3, 4].map(groundShare);
  const mean = shares.reduce((a, b) => a + b, 0) / shares.length;
  assert.ok(mean > 0.34 && mean < 0.46, `the mean ground share is ${mean.toFixed(3)} (${shares.map((s) => s.toFixed(2))})`);
  for (const s of shares) assert.ok(s > 0.25 && s < 0.6, `a track set's ground share ${s.toFixed(3)}`);
});

ok('the_journey_pose_is_the_one_camera_path_and_takes_the_real_time', () => {
  const seen = [];
  const was = JOURNEY.MOVES.climb;
  JOURNEY.MOVES.climb = (pose, k, reverse, t) => { seen.push(t); pose.x += t; };
  try {
    const J = { kind: 'climb', from: 'ground', to: 'sky', reverse: false, age: 0, dur: 7, k: 0.3, switched: false };
    const here = camAt(2);
    const page = { ...JOURNEY.journeyPose(here, J, 12.5) };
    assert.equal(page.x, here.x + 12.5, 'the page\'s path hands the real time to the move');
    const run = createJourney();
    const out = run.step(1, { from: 'ground', to: 'sky', cam: here, t: 12.5 });
    assert.equal(out.cam.x, here.x + 12.5, 'the runner\'s path is the same');
    assert.deepEqual(seen, [12.5, 12.5]);
  } finally {
    JOURNEY.MOVES.climb = was;
  }
});

ok('a_world_runs_per_mount_and_gets_its_context', () => {
  const a = WORLDS_API.createModules();
  const b = WORLDS_API.createModules();
  assert.deepEqual(Object.keys(a), [...WORLD_KINDS]);
  for (const kind of WORLD_KINDS) assert.notEqual(a[kind], b[kind], `${kind}: a module of its own for each mount`);
  const seen = [];
  const ctx = { terrain: { riverX: () => 0 }, land: {} };
  const spy = {
    name: 'spy', off: [], flight: () => null,
    build(c, seed) { seen.push(['build', c === ctx, seed]); },
    update(c, frame) { seen.push(['update', c === ctx, frame.t]); },
    dispose(c) { seen.push(['dispose', c === ctx]); },
  };
  const rt = createWorldRuntime(ctx, { ground: moduleOf('ground'), spy });
  rt.select('spy');
  rt.build(3);
  rt.update({ t: 1 });
  rt.dispose();
  assert.deepEqual(seen, [['build', true, 3], ['update', true, 1], ['dispose', true]]);
});

ok('wfx_is_read_once_a_visit_and_never_gates_the_body', () => {
  const seen = [];
  const ctx = { terrain: { riverX: () => 0 }, land: {} };
  const spy = {
    name: 'spy', off: ['flora'], journey: { from: 'ground', kind: 'dive' }, flight: () => ({ flightX: () => 9, flightY: () => 1 }),
    build() {}, update(c, frame) { seen.push(frame.wfx); }, dispose() {},
  };
  const rt = createWorldRuntime(ctx, { ground: moduleOf('ground'), spy });
  rt.select('spy');
  rt.build(1);
  rt.update({ t: 0, budget: { wfx: false } });
  rt.update({ t: 1, budget: { wfx: true } });
  assert.deepEqual(seen, [false, false], 'the rung is read at the visit\'s first frame and kept');
  assert.equal(ctx.terrain.flightX(0), 9, 'the body (flight line) is there with the rung shed');
  assert.deepEqual([...rt.off], ['flora'], 'the layers it hides are hidden with the rung shed');
  rt.select('spy');
  rt.build(2);
  rt.update({ t: 2, budget: { wfx: true } });
  assert.equal(seen.at(-1), true, 'the next visit reads it afresh');
  rt.select('spy');
  rt.build(2);
  rt.update({ t: 3 });
  assert.equal(seen.at(-1), true, 'a frame with no budget is a world with its effects');
});

ok('a_world_change_is_made_with_wfx_shed_on_a_phone', () => {
  const shed = { drift: 1, vjfx: true, wfx: false };
  const s = synth({ kinds: ['ground', 'sky', 'ground', 'ground', 'ground'], energy: 0.05, afford: shed });
  s.run(10);
  s.d.section = 'drop';
  s.run(JOURNEYS.climb.dur * 1.3);
  assert.equal(types(s.out, 'vj-journey').length, 1, 'the journey runs with the worlds\' effects shed');
  assert.equal(s.d.worldKind, 'sky', 'and the world is reached');
});

ok('a_forced_journey_chains_through_the_world_on_show', () => {
  const run = (here, word) => {
    const vj = createVj({ seed: 5, force: { journey: word } });
    const d = {
      seed: 5, beat: 0, bpm: 120, section: 'build', peak: 0, fade: 1, fadeDir: 0, world: 0, still: false, trackFade: false,
      groove: { energy: 0.4, kick: 0, snare: 0, hat: 0 }, worldKind: here, worldSeed: (w) => 5 + w,
      worldAt: (w) => ({ kind: 'ground', seed: 5 + w }),
    };
    const hops = [];
    for (let i = 0; i < 30 * 40; i++) {
      d.beat += 2 / 30;
      const events = [];
      vj.step(1 / 30, {
        director: d, values: { loud: 0.6, flux: 0.2 }, events, level: 1, afford: ALL, wallMs: 0, cam: { x: 0 },
        jump: (index, cover, kind) => { d.world = index; d.worldKind = kind ?? 'ground'; hops.push(d.worldKind); },
      });
      for (const e of events) if (e.type === 'vj-journey') hops.push(`${e.kind}:${e.from}>${e.to}`);
      if (hops.length >= 4) break;
    }
    return hops;
  };
  assert.deepEqual(run('ground', 'climb-further').slice(0, 4),
    ['climb:ground>sky', 'sky', 'climb-further:sky>space', 'space'], 'ground, then the sky, then space');
  assert.deepEqual(run('sky', 'climb-further').slice(0, 2), ['climb-further:sky>space', 'space']);
  assert.deepEqual(run('tunnel', 'climb').slice(0, 2), ['approach:tunnel>ground', 'ground'], 'back to the ground first');
});

// ---- debug words, ladder ---------------------------------------------------------------------------

ok('the_world_and_journey_words', () => {
  for (const k of WORLD_KINDS) assert.equal(debugOf(`?vg-debug=world:${k}`).world, k, k);
  for (const k of JOURNEY_KINDS) assert.equal(debugOf(`?vg-debug=journey:${k}`).vj.journey, k, k);
  assert.equal(debugOf('?vg-debug').world, null);
  assert.equal(debugOf('?vg-debug=journey:dive').vj.part, null);
  assert.deepEqual(debugOf('?vg-debug=world:tunnel,journey:flip,world:nope').unknown, ['world:nope']);
  assert.equal(debugOf('?vg-debug=world:nope').world, null);
});

ok('the_abstract_worlds_have_a_rung_on_the_ladder', () => {
  assert.equal(BUDGET.version, 7);
  const lad = ladderOf(1);
  const at = lad.findIndex((s) => s.what === 'wfx');
  assert.ok(at >= 0 && lad[at].value === 0, 'a wfx rung');
  const vjfx = lad.findIndex((s) => s.what === 'vjfx');
  assert.ok(at > vjfx, 'after the heavy frame moments');
  assert.ok(at < lad.findIndex((s) => s.what === 'sky'), 'before the backdrop');
});

console.log(`${n} ok`);
