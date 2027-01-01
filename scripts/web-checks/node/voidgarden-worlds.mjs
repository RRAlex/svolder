/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's world seams (themes/voidgarden/worlds/*.js,
// vj/journey.js, the conductor's world picks, the land's flight hooks in motion.js, the moved flora and
// water tables, debug.js's `world:` and `journey:`): the world sequence of a seed is pure and about two in
// three ground, `kindWeights` follow the part and the energy, every module has the contract's shape, the
// runtime hides a world's `off` layers and installs its flight line and land hooks, a journey hands the
// camera through continuously, the conductor chooses a world's kind fresh-first and weighted by the music
// and changes through a journey when the two worlds have one (else a warp), and the flight reads
// `flightX` / `flightY`; a forced world is built once, the camera is continuous through
// a terrain swap on a real rig, the post hook and the journey's cover, the swing follows the flight line, the
// ground is about a quarter of the time over a song (2 h of the song fixtures, about 50 s), one camera path, a
// module for each mount with its context, `wfx` read once a visit, a forced journey chained. Run: node voidgarden-worlds.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createDirector } from '../../../bins/svolderd/web/themes/voidgarden/director.js';
import { placeOf } from '../../../bins/svolderd/web/themes/voidgarden/proto/places.js';
import {
  JOURNEY_KINDS, MODULES, WORLD_KINDS, createWorldRuntime, journeyBetween, kindWeights, moduleOf, worldOf,
} from '../../../bins/svolderd/web/themes/voidgarden/worlds/index.js';
import { JOURNEYS, createJourney, journeyPose } from '../../../bins/svolderd/web/themes/voidgarden/vj/journey.js';
import { createVj } from '../../../bins/svolderd/web/themes/voidgarden/vj/conductor.js';
import { createMemory } from '../../../bins/svolderd/web/themes/voidgarden/vj/memory.js';
import { TUNING as SURPRISE } from '../../../bins/svolderd/web/themes/voidgarden/vj/surprise.js';
import { FLORA } from '../../../bins/svolderd/web/themes/voidgarden/layers/flora-kinds.js';
import { WATER, waterIndexOf } from '../../../bins/svolderd/web/themes/voidgarden/layers/water-kinds.js';
import { createRig } from '../../../bins/svolderd/web/themes/voidgarden/motion.js';
import * as LAYERS_API from '../../../bins/svolderd/web/themes/voidgarden/layers.js';
import * as JOURNEY from '../../../bins/svolderd/web/themes/voidgarden/vj/journey.js';
import * as WORLDS_API from '../../../bins/svolderd/web/themes/voidgarden/worlds/index.js';
import { createTerrain, landLayer } from '../../../bins/svolderd/web/themes/voidgarden/layers/land.js';
import { createBuildHold } from '../../../bins/svolderd/web/themes/voidgarden/scene-wire.js';
import { afterCompiles, createGpu, inLine, isCompiling } from '../../../bins/svolderd/web/themes/voidgarden/gpu.js';
import { AA as AA_LEVELS, createPost } from '../../../bins/svolderd/web/themes/voidgarden/tsl/post.js';
import { createTunnel } from '../../../bins/svolderd/web/themes/voidgarden/worlds/tunnel.js';
import { journeyTurn, synth } from './fixtures/hand-director.mjs';
import { createEvening } from './fixtures/vj-songs.mjs';
import { debugOf } from '../../../bins/svolderd/web/themes/voidgarden/debug.js';
import { BUDGET, ladderOf } from '../../../bins/svolderd/web/themes/voidgarden/budget.js';
import { cases, n } from './tally.mjs';
import { Group, Mesh, own, quiet } from './fixtures/stand-ins.mjs';
import { stubWebGpu } from './fixtures/stub-webgpu.mjs';

const { ok, okLater } = cases(process.argv[2]);

const LAYERS = ['sky', 'land', 'river', 'flora', 'beacons', 'hero', 'particles', 'marks', 'objects', 'post'];
const ABSTRACT = WORLD_KINDS.filter((k) => k !== 'ground');

ok('the_world_kinds_are_the_eight_in_order', () => {
  assert.deepEqual(WORLD_KINDS, ['ground', 'sky', 'space', 'underwater', 'tunnel', 'grid', 'mirror', 'data']);
  assert.ok(Object.isFrozen(WORLD_KINDS));
});

ok('world_of_is_pure_and_the_director_walks_it', () => {
  for (let seed = 0; seed < 30; seed += 1.7) {
    for (let i = 0; i < 8; i++) {
      assert.deepEqual(worldOf(seed, i), worldOf(seed, i), 'same input, same world');
      assert.ok(WORLD_KINDS.includes(worldOf(seed, i).kind));
    }
    const d = createDirector();
    d.state.seed = seed;
    for (let w = 0; w < 14; w++) {
      assert.equal(d.worldSeed(w), worldOf(seed, w).seed, 'the seed is the explore hash, as before');
      // (past the first, with a drawn place for the kind where the seed has one: proto/places.js)
      assert.deepEqual(d.state.worldAt(w), w === 0 ? worldOf(seed, 0) : placeOf(worldOf(seed, w)));
    }
  }
  assert.equal(worldOf(12.34, 0).seed, 12.34, 'world 0 of a track is the track\'s own seed');
  assert.equal(worldOf(12.34, 0).kind, 'ground', 'a track opens on the ground');
  assert.notEqual(worldOf(12.34, 2, 1).seed, worldOf(12.34, 2, 0).seed, 'a new set has its own seeds');
});

/** Worlds 0 to 5 of two track seeds, the first set and a new one: what the stills and the pins of a set show. */
const FIRST_SIX = [
  [12.34, 0, 'ground 12.34, ground 42.16, underwater 70.73, mirror 94.54, ground 23.11, sky 46.92'],
  [12.34, 1, 'ground 49.44, ground 25.63, tunnel 1.82, sky 78.01, ground 54.2, ground 30.39'],
  [55.5, 0, 'ground 55.5, underwater 12.53, ground 83.96, ground 60.15, tunnel 31.58, sky 7.77'],
  [55.5, 1, 'ground 25.89, ground 49.7, underwater 73.51, mirror 97.32, ground 21.13, ground 44.94'],
];

ok('the_worlds_of_a_track_never_loop_and_the_first_six_stay', () => {
  for (const [seed, salt, want] of FIRST_SIX) {
    const got = Array.from({ length: 6 }, (_, i) => worldOf(seed, i, salt)).map((w) => `${w.kind} ${w.seed}`).join(', ');
    assert.equal(got, want, `${seed} salt ${salt}`);
  }
  const forced = new Set();
  let ground = 0;
  let total = 0;
  for (let s = 0; s < 60; s++) {
    const seed = s * 1.37 + 0.5;
    const worlds = Array.from({ length: 66 }, (_, i) => worldOf(seed, i));
    assert.ok(new Set(worlds.map((w) => w.seed)).size >= 60, `${seed}: every index has its own world`);
    for (let i = 6; i < worlds.length; i++) {
      total++;
      if (worlds[i].kind === 'ground') ground++;
      if (i % 6 === 0) forced.add(worlds[i].kind);
    }
  }
  assert.ok(forced.size > 4, `only world 0 is the ground by rule (every sixth: ${[...forced]})`);
  const share = ground / total;
  assert.ok(share > 0.50 && share < 0.56, `past the first six about one world in two is ground (${share.toFixed(3)})`);
});

ok('about_seven_in_twelve_worlds_are_ground_over_200_seeds', () => {
  const count = Object.fromEntries(WORLD_KINDS.map((k) => [k, 0]));
  let total = 0;
  for (let s = 0; s < 200; s++) {
    for (let i = 0; i < 6; i++) {
      count[worldOf(s * 0.37 + 1, i).kind]++;
      total++;
    }
  }
  const share = count.ground / total;
  assert.ok(share > 0.53 && share < 0.64, `ground is ${share.toFixed(3)} of the worlds`);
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
  rt.select('sky'); // the sky's body needs the layers' context (voidgarden-worlds-skyspace.mjs builds it)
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
  assert.deepEqual(journeyBetween('tunnel', 'sky'), { kind: 'approach', reverse: true }, 'a tunnel ends in the open sky too');
  assert.equal(journeyBetween('sky', 'tunnel'), null);
  assert.equal(journeyBetween('ground', 'ground'), null);
  const run = createJourney();
  const out = run.step(1, { from: 'sky', to: 'tunnel', cam: camAt(0), t: 0 });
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
// these cases time a drop's change against a world that has run `SCENE_S`: the moment gap of 20 s keeps a crazy moment from
// holding the change up there (the default gap of 33 s puts a moment into these synth runs)
/** `ok` for the cases that time a drop's change against a world that has run `SCENE_S`: the moment gap of 20 s keeps a crazy
 * moment from holding the change up there. */
const okGap = (name, fn) => ok(name, () => {
  const was = SURPRISE.momentGapS;
  SURPRISE.momentGapS = 20;
  try { fn(); } finally { SURPRISE.momentGapS = was; }
});

const types = (out, type) => out.filter((e) => e.type === type);
/** Seconds after which a drop may change a world that has not changed yet: past its least (12 to 16 bars, 24 to 32 s at the
 * synth's 2 beats a second) and short of the most (19 bars, 38 s). */
const SCENE_S = 34;

/** Run a drop's entry on `s` and let the world change finish. */
function drop(s) {
  s.run(SCENE_S);
  s.d.section = 'drop';
  s.run(14);
}

okGap('a_world_change_with_a_journey_runs_it_and_changes_at_its_middle', () => {
  const s = synth({ kinds: ['ground', 'sky', 'ground', 'ground', 'ground'], energy: 0.05, memory: journeyTurn() });
  s.run(SCENE_S);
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
  const moved = journeyPose(here, s.vj.V.journey); // the climb is a lift, no longer a straight pass
  assert.ok(moved.x === here.x && moved.z === here.z && moved.y > here.y, 'the camera is handed through the journey');
  assert.equal(s.vj.V.journey.reverse, false);
  s.run(JOURNEYS.climb.dur);
  assert.equal(s.vj.V.journey.kind, null, 'the journey ends');
  assert.equal(journeyPose(here, s.vj.V.journey), here, 'with no journey the camera is the page\'s own');
  assert.equal(s.jumps.length, 1);
});

okGap('a_world_change_without_a_journey_is_a_warp_as_today', () => {
  const s = synth({ kinds: ['sky', 'tunnel', 'sky', 'sky', 'sky'], energy: 0.9 });
  s.run(SCENE_S);
  s.d.section = 'drop';
  s.run(0.1);
  assert.equal(types(s.out, 'vj-warp').length, 1, 'sky to tunnel has no journey: a warp');
  assert.equal(types(s.out, 'vj-journey').length, 0);
  s.run(3);
  assert.equal(s.jumps.length, 1);
  assert.ok(['warp', 'drift'].includes(s.jumps[0].cover));
  const g = synth({ kinds: ['ground', 'ground', 'ground', 'ground', 'ground'] });
  g.run(SCENE_S);
  g.d.section = 'drop';
  g.run(3);
  assert.equal(types(g.out, 'vj-warp').length, 1, 'ground to ground: a warp');
});

/** How often a world change on a drop of `energy` lands in each kind, over `n` seeds of a set that holds every kind, the
 * kinds `seen` shown not long ago. */
function landings(energy, seen = [], n = 48) {
  const out = Object.fromEntries(WORLD_KINDS.map((k) => [k, 0]));
  for (let seed = 1; seed <= n; seed++) {
    const memory = createMemory();
    for (const kind of seen) memory.see('world:kind', kind, 0);
    const s = synth({ kinds: WORLD_KINDS, energy, memory, seed });
    s.run(SCENE_S);
    s.d.section = 'drop';
    for (let i = 0; i < 14 && !s.jumps.length; i++) s.run(1);
    assert.equal(s.jumps.length, 1, `seed ${seed}: the drop changes the world`);
    out[s.d.worldKind]++;
  }
  return out;
}

okGap('the_music_leans_the_kind_of_the_next_world', () => {
  const dense = landings(0.95);
  const calm = landings(0.05);
  const heavy = (c) => c.tunnel + c.space;
  const light = (c) => c.sky + c.underwater;
  assert.ok(heavy(dense) > heavy(calm) * 1.3, `a dense drop goes to the tunnel and space more: ${heavy(dense)}, ${heavy(calm)}`);
  assert.ok(light(calm) > light(dense) * 1.3, `a lighter drop goes to the sky and the sea more: ${light(calm)}, ${light(dense)}`);
  assert.equal(dense.ground + calm.ground, 0, 'never the kind on show');
});

okGap('a_kind_shown_not_long_ago_comes_less', () => {
  const fresh = landings(0.05);
  const seen = landings(0.05, ['sky', 'underwater']);
  const both = (c) => c.sky + c.underwater;
  assert.ok(both(seen) * 2 < both(fresh), `the sky and the sea after both were shown: ${both(seen)}, not shown: ${both(fresh)}`);
});

okGap('still_and_calm_keep_their_rules_for_a_journey', () => {
  const still = synth({ kinds: ['ground', 'sky', 'ground', 'ground', 'ground'], energy: 0.05, level: 0 });
  still.run(SCENE_S);
  still.d.section = 'drop';
  still.run(14);
  assert.equal(types(still.out, 'vj-journey').length, 0, 'Still: no journey');
  assert.equal(still.jumps.length, 0);
  const calm = synth({ kinds: ['ground', 'sky', 'ground', 'ground', 'ground'], energy: 0.05, level: 0.5, memory: journeyTurn() });
  calm.run(SCENE_S);
  calm.d.section = 'drop';
  calm.run(0.1);
  assert.equal(types(calm.out, 'vj-journey').length, 1, 'Calm: a journey is a calm move');
  calm.run(JOURNEYS.climb.dur * 1.4);
  assert.equal(calm.vj.V.journey.kind, 'climb', 'Calm stretches it');
});

okGap('a_gap_performs_the_owed_world_change_and_ends_the_journey', () => {
  const s = synth({ kinds: ['ground', 'sky', 'ground', 'ground', 'ground'], energy: 0.05, memory: journeyTurn() });
  s.run(SCENE_S);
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

okGap('the_journey_word_forces_a_journey_on_a_downbeat', () => {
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

// ---- a forced world, the terrain swap, the post hook and the cover ----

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
  const { feed, steps } = createEvening({ seed });
  let ground = 0;
  let all = 0;
  for (const { dt } of steps(2 * 3600)) {
    all += dt;
    if (feed.director.state.worldKind === 'ground') ground += dt;
  }
  return ground / all;
}

ok('the_ground_shows_about_a_quarter_of_the_time_over_a_song', () => {
  const shares = [1, 2, 3, 4].map(groundShare);
  const mean = shares.reduce((a, b) => a + b, 0) / shares.length;
  assert.ok(mean > 0.18 && mean < 0.32, `the mean ground share is ${mean.toFixed(3)} (${shares.map((s) => s.toFixed(2))})`);
  for (const s of shares) assert.ok(s > 0.1 && s < 0.45, `a track set's ground share ${s.toFixed(3)}`);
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
  const s = synth({ kinds: ['ground', 'sky', 'ground', 'ground', 'ground'], energy: 0.05, afford: shed, memory: journeyTurn() });
  s.run(SCENE_S);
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

ok('the_abstract_worlds_have_a_rung_on_a_phones_ladder_and_none_on_a_desktops', () => {
  assert.equal(BUDGET.version, 12);
  assert.equal(ladderOf(1).some((s) => s.what === 'wfx' || s.what === 'vjfx'), false, 'a desktop keeps every effect');
  const lad = ladderOf(1, true);
  const at = lad.findIndex((s) => s.what === 'wfx');
  assert.ok(at >= 0 && lad[at].value === 0, 'a wfx rung');
  const vjfx = lad.findIndex((s) => s.what === 'vjfx');
  assert.ok(at > vjfx, 'after the heavy frame moments');
  assert.ok(at < lad.findIndex((s) => s.what === 'sky'), 'before the backdrop');
});

// ---- a world made ahead (prepare) ----------------------------------------------------------------------------

/** Waits for the promise callbacks queued so far. */
const settle = () => new Promise((resolve) => { setImmediate(resolve); });

/** A runtime over fake modules `a`, `b` and `c` with a log of what the context's land, chain and gpu were asked.
 * `hold`: the compile stays pending until `gate.open()`; `c` adds a mesh (with a shared sprite geometry) to its scene. */
function preparing({ hold = false, river = false } = {}) {
  const log = [];
  const T = { Scene: class { constructor() { this.children = []; } add(o) { this.children.push(o); } remove(o) { this.children = this.children.filter((c) => c !== o); } traverse(f) { f(this); this.children.forEach(f); } } };
  const terrain = { riverX: (z) => z, height: () => 0 };
  const land = {
    applyWorld() { log.push('apply'); },
    seeds: [],
    warmWorld(h, seed) { land.seeds.push(seed); log.push(['warm', h.vertex === WORLDS_API.IDENTITY ? 'identity' : 'hooked']); return [{ mesh: true }]; },
    releaseWorld(after) {
      const done = () => log.push('release-land');
      if (after) after.then(done, done);
      else done();
    },
  };
  const chain = {
    applyWorld() {},
    warmWorld() { log.push('warm-chain'); return Promise.resolve(); },
    releaseWorld() { log.push('release-chain'); },
  };
  const scene = new T.Scene();
  const gate = {};
  const pending = new Promise((resolve) => { gate.open = resolve; });
  const gpu = {
    compile: (sc) => {
      log.push(['compile', sc === scene ? 'real' : 'scratch', sc.children.length]);
      return hold ? pending : Promise.resolve();
    },
  };
  const ctx = { T, terrain, land, chain, scene, gpu, camera: {} };
  if (river) {
    ctx.river = {
      warmWorld(seed) { log.push(['river-warm', seed]); return [{ sheet: true }]; },
      releaseWorld(after) {
        const done = () => log.push('release-river');
        if (after) after.then(done, done);
        else done();
      },
    };
  }
  const parts = {
    geometry: 0, material: 0, shared: 0, objs: [],
  };
  const sharedGeometry = { dispose() { parts.shared++; } };
  const mod = (name) => ({
    name, off: [], flight: () => null,
    build(c, seed) {
      log.push([name, 'build', seed, c.scene === scene ? 'real' : 'scratch']);
      c.world.vertex = (x) => x;
      if (name === 'c') {
        const first = { geometry: { dispose() { parts.geometry++; } }, material: { dispose() { parts.material++; } } };
        parts.objs.push(first);
        c.scene.add(first);
        c.scene.add({ isSprite: true, geometry: sharedGeometry, material: { dispose() { parts.material++; } } });
      }
      if (name === 'k') {
        // a material whose `dispose` is its class's (three's are): holding it must not add a key
        class Part { dispose() { parts.material++; } }
        const proto = { geometry: new Part(), material: new Part() };
        parts.objs.push(proto);
        c.scene.add(proto);
      }
    },
    update(c, f) { log.push([name, 'update', f.wfx, c.scene === scene ? 'real' : 'scratch']); },
    dispose(c) { log.push([name, 'dispose', c.scene === scene ? 'real' : 'scratch']); },
  });
  // a module that keeps its build in its closure and puts its objects in the scene it is built on, as the worlds do
  const made = [];
  let kept = null;
  const holder = {
    name: 'u', off: [], flight: () => null,
    build(c, seed) {
      const o = { seed, geometry: { dispose() {} }, material: { disposed: 0, dispose() { this.disposed++; } } };
      c.scene.add(o);
      kept = o;
      made.push(o);
    },
    update() {},
    dispose(c) {
      if (!kept) return;
      c.scene.remove(kept);
      kept.material.dispose();
      kept = null;
    },
  };
  const rt = createWorldRuntime(ctx, {
    ground: moduleOf('ground'), a: mod('a'), b: mod('b'), c: mod('c'), k: mod('k'), u: holder, s: { ...mod('s'), off: ['land'] }, r: { ...mod('r'), off: ['river'] },
  });
  rt.select('ground');
  rt.build(1);
  log.length = 0;
  return {
    rt, ctx, log, scene, terrain, gate, parts, made,
  };
}
const FRAME = { budget: { wfx: true }, cam: {} };

ok('prepare_builds_the_world_on_a_scratch_context_and_compiles_it_without_touching_the_real_one', () => {
  const { rt, ctx, log, scene } = preparing();
  const hooks = ctx.world.vertex;
  rt.prepare('a', 7, FRAME);
  assert.deepEqual(log, [
    ['a', 'build', 7, 'scratch'], ['a', 'update', true, 'scratch'], ['warm', 'hooked'], 'warm-chain', ['compile', 'scratch', 1],
  ]);
  assert.equal(ctx.world.vertex, hooks, 'the world on show keeps its hooks');
  assert.equal(scene.children.length, 0, 'nothing is added to the real scene');
  assert.equal(rt.kind, 'ground');
  // idempotent
  log.length = 0;
  rt.prepare('a', 7, FRAME);
  assert.deepEqual(log, [], 'asking again for the same world does nothing');
});

ok('a_world_made_ahead_is_made_again_when_the_budget_takes_or_gives_back_its_effects', () => {
  const { rt, log } = preparing();
  const shed = { ...FRAME, budget: { wfx: false } };
  assert.equal(rt.outdated(shed.budget), null, 'nothing made ahead');
  rt.prepare('a', 7, FRAME);
  assert.equal(rt.outdated(FRAME.budget), null);
  assert.equal(rt.outdated(null), null, 'a frame with no budget says nothing');
  const old = rt.outdated(shed.budget);
  assert.deepEqual([old.kind, old.seed], ['a', 7]);
  log.length = 0;
  rt.prepare(old.kind, old.seed, shed);
  assert.ok(log.some((l) => l[1] === 'update' && l[2] === false), 'made as the visit will be built: without them');
  assert.equal(rt.outdated(shed.budget), null);
  log.length = 0;
  rt.prepare('a', 7, shed);
  assert.deepEqual(log, [], 'once');
});

ok('prepare_asks_the_land_for_the_seed_unless_the_world_hides_the_land', () => {
  const { rt, ctx } = preparing();
  rt.prepare('a', 7, FRAME);
  assert.deepEqual(ctx.land.seeds, [7], 'a world that shows the land: its seed, for the cache set');
  rt.prepare('s', 9, FRAME);
  assert.deepEqual(ctx.land.seeds, [7, null], 'a world that hides the land (sky, space): no seed, no set');
});

ok('prepare_then_select_and_build_hands_the_warmed_materials_over', () => {
  const { rt, log } = preparing();
  rt.prepare('a', 7, FRAME);
  log.length = 0;
  rt.select('a');
  assert.deepEqual(log, [], 'select keeps the world made ahead');
  rt.build(7);
  assert.deepEqual(log, [['a', 'dispose', 'scratch'], ['a', 'build', 7, 'real'], 'apply'], 'the scratch world is freed, the world built once for real, the land told');
  assert.ok(!log.includes('release-land') && !log.includes('release-chain'), 'what was warmed is left for the land and the chain to take');
});

await okLater('prepare_is_freed_when_another_world_or_seed_is_built_or_it_is_let_go', async () => {
  const run = async (act) => {
    const { rt, log } = preparing();
    rt.prepare('a', 7, FRAME);
    log.length = 0;
    act(rt);
    await settle();
    return log;
  };
  const freed = (log) => log.includes('release-land') && log.includes('release-chain') && log.some((e) => Array.isArray(e) && e[1] === 'dispose' && e[2] === 'scratch');
  assert.ok(freed(await run((rt) => { rt.select('b'); rt.build(7); })), 'another world');
  assert.ok(freed(await run((rt) => { rt.select('a'); rt.build(8); })), 'another seed');
  assert.ok(freed(await run((rt) => rt.prepare(null))), 'let go');
  assert.ok(freed(await run((rt) => rt.dispose())), 'the runtime disposed');
  assert.ok(freed(await run((rt) => rt.prepare('b', 1, FRAME))), 'another world asked for');
});

ok('prepare_leaves_the_world_on_show_and_a_failing_world_alone', () => {
  const { rt, log } = preparing();
  rt.select('a');
  rt.build(1);
  log.length = 0;
  rt.prepare('a', 2, FRAME);
  assert.deepEqual(log, [], 'the world on show is not prepared');
  rt.prepare('b', 2, null);
  assert.deepEqual(log, [], 'with no frame to update it with nothing is prepared');
  const boom = preparing();
  const rt2 = createWorldRuntime(boom.ctx, { ground: moduleOf('ground'), bad: { name: 'bad', off: [], flight: () => null, build() { throw new Error('no'); }, update() {}, dispose() {} } });
  rt2.select('ground');
  rt2.build(1);
  boom.log.length = 0;
  rt2.prepare('bad', 3, FRAME);
  assert.ok(boom.log.includes('release-land'), 'a world that cannot be made is freed, not thrown');
});

ok('the_scratch_twin_is_kept_for_three_updates_after_it_is_taken_and_then_freed_once', () => {
  const { rt, parts } = preparing();
  rt.prepare('c', 7, FRAME);
  rt.select('c');
  rt.build(7);
  assert.deepEqual([parts.geometry, parts.material], [0, 0], 'taken: the twin\'s resources are not freed with it');
  for (let i = 0; i < 3; i++) {
    rt.update(FRAME);
    assert.deepEqual([parts.geometry, parts.material], [0, 0], `update ${i + 1}: still kept`);
  }
  rt.update(FRAME);
  assert.deepEqual([parts.geometry, parts.material], [1, 2], 'the fourth update frees each once');
  for (let i = 0; i < 4; i++) rt.update(FRAME);
  assert.deepEqual([parts.geometry, parts.material], [1, 2], 'and no more');
  assert.equal(parts.shared, 0, 'a sprite\'s geometry is three\'s own, shared by every sprite: never disposed here');
});

ok('a_change_to_the_ground_of_another_seed_stages_the_atmosphere_and_the_terrain_ahead', () => {
  const { rt, ctx, log } = preparing();
  const asked = [];
  ctx.atmo = { prepare: (kind, seed) => { asked.push([kind, seed]); return null; }, compose: (h) => h };
  rt.prepare('ground', 1, FRAME);
  assert.deepEqual(asked, [], 'the ground on show of the same seed is not prepared');
  assert.deepEqual(ctx.land.seeds, []);
  rt.prepare('ground', 7, FRAME);
  assert.deepEqual(asked, [['ground', 7]], 'another ground seed: its atmosphere is staged');
  assert.deepEqual(ctx.land.seeds, [7], 'and its terrain set warmed for the seed');
  assert.ok(log.some((e) => Array.isArray(e) && e[0] === 'compile'), 'compiled beside the one on show');
  const again = log.length;
  rt.prepare('ground', 7, FRAME);
  assert.equal(log.length, again, 'asking again for the same ground does nothing');
  rt.select('ground');
  rt.build(7);
  assert.ok(!log.includes('release-land'), 'the build takes what was warmed');
  // an abstract kind holds one build at a time: a second world of its kind is not prepared
  rt.select('a');
  rt.build(2);
  asked.length = 0;
  rt.prepare('a', 3, FRAME);
  assert.deepEqual(asked, []);
});

ok('the_linger_of_a_world_taken_into_the_ground_ticks_on_the_ground_too', () => {
  const { rt, ctx } = preparing();
  let freed = 0;
  const piece = { dispose() { freed++; } };
  ctx.atmo = { prepare: () => ({ root: {}, post: null, release: () => [piece] }), compose: (h) => h };
  rt.select('a');
  rt.build(1);
  rt.prepare('ground', 7, FRAME);
  rt.select('ground');
  rt.build(7);
  assert.equal(freed, 0, 'taken: the staged atmosphere\'s piece is kept');
  // the layers call `tick` for a world with no update of its own
  for (let i = 0; i < 3; i++) {
    rt.tick();
    assert.equal(freed, 0, `tick ${i + 1}: still kept`);
  }
  rt.tick();
  assert.equal(freed, 1, 'the fourth frees it once');
  rt.tick();
  assert.equal(freed, 1);
});

await okLater('a_world_dropped_while_it_compiles_is_freed_after_the_compile_settles', async () => {
  const { rt, log, gate } = preparing({ hold: true });
  rt.prepare('a', 7, FRAME);
  assert.equal(rt.waiting(), true, 'compiling: a build is held');
  log.length = 0;
  rt.prepare(null);
  await settle();
  assert.equal(rt.waiting(), true, 'a dropped world still compiling still holds a build');
  assert.ok(!log.includes('release-land'), `the land's materials are not freed while the compile runs: ${JSON.stringify(log)}`);
  assert.ok(log.some((e) => Array.isArray(e) && e[1] === 'dispose' && e[2] === 'scratch'), 'the module is freed at once, so a build of it can come');
  gate.open();
  await settle();
  assert.ok(log.includes('release-land'), 'the land\'s materials are freed once it settled');
  assert.equal(rt.waiting(), false, 'and nothing holds a build');
});

await okLater('a_real_build_of_a_module_keeps_its_parts_when_a_prepare_of_it_is_dropped', async () => {
  for (const hold of [false, true]) {
    const {
      rt, ctx, gate, made,
    } = preparing({ hold });
    rt.prepare('u', 7, FRAME);
    if (!hold) await settle();
    rt.select('u');
    rt.build(8);
    gate.open();
    await settle();
    await settle();
    const real = made.find((o) => o.seed === 8);
    assert.ok(real && ctx.scene.children.includes(real), `${hold ? 'inside a pending compile' : 'after it settled'}: the real build is in the real scene`);
    assert.equal(real.material.disposed, 0, 'its material is alive: the dropped twin freed only its own');
    rt.select('ground');
    rt.build(2);
    assert.ok(!ctx.scene.children.includes(real), 'leaving the world takes its objects out of the real scene');
    assert.equal(real.material.disposed, 1, 'and frees its material once');
  }
});

await okLater('what_a_dropped_world_made_is_freed_when_its_compile_settles', async () => {
  const {
    rt, gate, parts,
  } = preparing({ hold: true });
  rt.prepare('c', 7, FRAME);
  rt.prepare(null);
  await settle();
  assert.deepEqual([parts.geometry, parts.material], [0, 0], 'kept while the compile reads it');
  gate.open();
  await settle();
  assert.deepEqual([parts.geometry, parts.material], [1, 2], 'freed once, after it');
  assert.equal(parts.shared, 0, 'a sprite\'s geometry is never freed here');
});

await okLater('a_held_material_keeps_its_own_keys_through_keep_and_release', async () => {
  for (const name of ['c', 'k']) {
    const {
      rt, gate, parts,
    } = preparing({ hold: true });
    rt.prepare(name, 7, FRAME);
    const [obj] = parts.objs;
    const keys = () => [Object.keys(obj.material), Object.keys(obj.geometry)];
    const before = keys();
    const own = obj.material.dispose;
    rt.prepare(null);
    await settle();
    assert.deepEqual(keys(), before, `${name}: held while the compile reads it: no key came or went`);
    assert.notEqual(obj.material.dispose, own, `${name}: and it is held (its dispose does nothing)`);
    gate.open();
    await settle();
    assert.deepEqual(keys(), before, `${name}: released: the same keys`);
    assert.equal(obj.material.dispose, own, `${name}: its own dispose is back`);
  }
});

await okLater('a_world_ready_to_show_is_not_waited_for', async () => {
  const { rt } = preparing();
  rt.prepare('a', 7, FRAME);
  assert.equal(rt.waiting(), true, 'just asked for');
  await settle();
  assert.equal(rt.waiting(), false, 'the compile settled');
});

ok('the_change_waits_for_a_compile_in_flight_and_goes_after_a_bar', () => {
  const hold = createBuildHold(2);
  assert.equal(hold.wait(false, 10), false, 'nothing compiling: no wait');
  assert.equal(hold.wait(true, 10), true, 'compiling: it waits');
  assert.equal(hold.wait(true, 11.9), true, 'still within the cap');
  assert.equal(hold.wait(true, 12), false, 'the cap lets it go');
  assert.equal(hold.wait(false, 12.1), false);
  assert.equal(hold.wait(true, 20), true, 'the next change starts a new wait');
  assert.equal(hold.wait(false, 20.5), false, 'ready: it goes at once');
  assert.equal(hold.wait(true, 21), true, 'and the one after waits from its own start');
  assert.equal(hold.wait(true, 22.9), true);
});

// the land and the post chain take what was warmed ahead (real code, a stand-in for the GPU namespaces)

ok('the_land_takes_the_materials_warmed_for_its_hooks_and_wires_nothing', () => {
  const made = [];
  class Material {
    constructor() { this.disposed = 0; made.push(this); }

    dispose() { this.disposed++; }
  }
  class Group { constructor() { this.children = []; } add(o) { this.children.push(o); } }
  class Mesh { constructor(geometry, material) { this.geometry = geometry; this.material = material; } }
  const T = own({ MeshBasicNodeMaterial: Material, Group, Mesh });
  const calls = { a: 0, b: 0 };
  const hookSet = (name) => ({ vertex: (node) => { calls[name]++; return node; }, colour: (node) => node });
  const rest = { vertex: (node) => node, colour: (node) => node };
  const ctx = {
    T, S: quiet(), lib: quiet(), u: quiet(), sprites: quiet(), world: rest,
  };
  const layer = landLayer(ctx);
  const rings = made.slice();
  assert.equal(rings.length, 3, 'a material for each of the three rings');
  const A = hookSet('a');
  const warmed = ctx.land.warmWorld(A);
  assert.equal(warmed.length, 3, 'a mesh to compile for each ring');
  assert.equal(calls.a, 3, 'wired once, for the spares');
  assert.equal(ctx.land.warmWorld(rest).length, 0, 'hooks the rings already wear need nothing');
  const spares = made.slice(3);
  ctx.land.warmWorld(A);
  // the first warm was freed for the second: three more spares
  const second = made.slice(6);
  assert.equal(second.length, 3);
  assert.deepEqual(spares.map((m) => m.disposed), [1, 1, 1], 'a warm replaced is freed');
  ctx.world = A;
  ctx.land.applyWorld();
  assert.equal(calls.a, 6, 'the rings were not wired again: the 3 spares of the second warm are the only others');
  assert.deepEqual(rings.map((m) => m.disposed), [1, 1, 1], 'the rings\' old materials are freed');
  assert.deepEqual(second.map((m) => m.disposed), [0, 0, 0], 'the warmed ones are kept');
  layer.dispose();
  assert.deepEqual(second.map((m) => m.disposed), [1, 1, 1], 'and they are the rings\' own now: the layer frees them');
  // other hooks than the ones warmed: the warmed materials are freed and the rings are wired
  const ctx2 = {
    T, S: quiet(), lib: quiet(), u: quiet(), sprites: quiet(), world: rest,
  };
  landLayer(ctx2);
  const before = made.length;
  ctx2.land.warmWorld(A);
  const spare2 = made.slice(before);
  const B = hookSet('b');
  ctx2.world = B;
  ctx2.land.applyWorld();
  assert.deepEqual(spare2.map((m) => m.disposed), [1, 1, 1], 'a warm for other hooks is freed');
  assert.equal(calls.b, 3, 'the rings are wired for the hooks that came');
});

/** The post chain (the real code) over stand-ins: `made` every pipeline it makes (the full composite's, the lean one's,
 * the edge pass's, then the others), `compiled` and `drawn` what it compiles and draws, each as `[which, where]`:
 * 'full', 'lean', 'edge' or 'out1', 'out2'... (the later ones in the order they were made), into 'picture' (the edge
 * pass's target), 'world' (another target, `at.world`) or 'canvas'. With `slow` a compile runs until `end()` ends the
 * oldest. The renderer is WebGPU's, which alone has lens composites, and a uniform keeps the value it is given. */
function hookStage({ slow = false } = {}) {
  const at = { made: [], compiled: [], drawn: [], ends: [], world: null, chain: null };
  let target = null;
  class Target {
    constructor(width, height) { Object.assign(this, { width, height, texture: {}, disposed: 0 }); }

    setSize(width, height) { Object.assign(this, { width, height }); }

    dispose() { this.disposed++; }
  }
  const seen = (pipe) => {
    const i = at.made.indexOf(pipe);
    if (target && target !== at.chain.aaTarget) at.world = target;
    const where = target === at.chain.aaTarget ? 'picture' : 'world';
    return [['full', 'lean', 'edge'][i] ?? `out${i - 2}`, target === null ? 'canvas' : where];
  };
  const renderer = {
    depth: true,
    backend: { isWebGPUBackend: true },
    render(pipe) { at.drawn.push(seen(pipe)); },
    compileAsync(pipe) {
      at.compiled.push(seen(pipe));
      return slow ? new Promise((resolve) => { at.ends.push(resolve); }) : Promise.resolve();
    },
    getDrawingBufferSize: (v) => v,
    getRenderTarget: () => target,
    setRenderTarget(to) { target = to; },
  };
  class Pipeline {
    constructor(_, node) { this.outputNode = node; this.disposed = 0; at.made.push(this); }

    dispose() { this.disposed++; }

    render() { renderer.render(this); }
  }
  const T = own({ RenderPipeline: Pipeline, RenderTarget: Target });
  const S = own({ uniform: (value) => own({ value }) });
  at.chain = createPost({ T, S, lib: quiet(), u: quiet(), scene: quiet(), camera: quiet(), renderer });
  at.chain.aaTarget.setSize(640, 400);
  at.settled = async () => { for (let i = 0; i < 12; i++) await settle(); };
  at.end = async () => { at.ends.shift()(); await at.settled(); };
  /** What one render draws. */
  at.draw = () => { at.drawn.length = 0; at.chain.render(); return at.drawn.slice(); };
  return at;
}

await okLater('two_world_hooks_one_after_the_other_make_neither_composite_a_second_time', async () => {
  const at = hookStage();
  const { chain, made } = at;
  assert.deepEqual(at.draw(), [['full', 'picture'], ['lean', 'picture'], ['edge', 'canvas']], 'the first makes both');
  assert.deepEqual(at.draw(), [['lean', 'picture'], ['edge', 'canvas']], 'and the next draws the one of the moment');
  chain.warmLate();
  await at.settled();
  assert.deepEqual(at.compiled, [['lean', 'world'], ['full', 'world']], 'both, for the target under a hook, behind it');
  const composites = made.slice(0, 2);
  const visits = [(picture) => picture, (picture) => picture.mul(0.9), null, (picture) => picture.mul(0.8)];
  for (const hook of visits) {
    at.compiled.length = 0;
    const before = made.length;
    chain.warmWorld(hook);
    await at.settled();
    const out = `out${made.length - 3}`;
    assert.equal(made.length - before, hook ? 1 : 0, 'a pipeline for the hook: its output');
    assert.deepEqual(at.compiled, hook ? [[out, 'picture']] : [], 'and nothing else is compiled');
    chain.setWorld(hook);
    for (const variant of ['lean', 'full']) {
      chain.forceVariant(variant);
      const drawn = [...(hook ? [[variant, 'world'], [out, 'picture']] : [[variant, 'picture']]), ['edge', 'canvas']];
      assert.deepEqual(at.draw(), drawn, 'the composite of the moment, and the hook\'s picture of it');
      assert.deepEqual(at.draw(), drawn, 'and every render draws its own');
    }
    chain.forceVariant(null);
  }
  assert.equal(chain.coldTakes, 0);
  assert.deepEqual([chain.pipelines.full, chain.pipelines.lean], composites, 'the ones the chain began with');
  assert.ok(composites.every((pipe) => pipe.disposed === 0));
  chain.dispose();
  assert.deepEqual(made.map((pipe) => pipe.disposed), made.map(() => 1), 'all are freed with the chain, once');
  assert.equal(at.world.disposed, 1, 'and the world\'s target');
});

await okLater('a_page_whose_worlds_draw_no_effects_makes_the_composites_under_a_hook_with_its_first_hook', async () => {
  const at = hookStage();
  const { chain } = at;
  at.draw();
  chain.warmLate(false);
  await at.settled();
  assert.deepEqual(at.compiled, [], 'none behind the first picture');
  for (const [hook, made] of [[(picture) => picture, [['lean', 'world'], ['full', 'world'], ['out1', 'picture']]],
    [(picture) => picture.mul(0.9), [['out2', 'picture']]]]) {
    at.compiled.length = 0;
    chain.warmWorld(hook);
    await at.settled();
    assert.deepEqual(at.compiled, made);
    chain.setWorld(hook);
    assert.deepEqual(at.draw(), [['lean', 'world'], made.at(-1), ['edge', 'canvas']], 'drawn with what is there');
  }
});

await okLater('the_post_chain_takes_the_output_warmed_for_its_hook_and_frees_the_others', async () => {
  const at = hookStage();
  const { chain, made } = at;
  at.draw();
  const H = (picture) => picture;
  chain.warmWorld(H);
  await at.settled();
  const own1 = made[3];
  chain.setWorld(H);
  assert.equal(chain.worldPipeline, own1, 'the output made ahead is the chain\'s');
  assert.equal(made.length, 4, 'and nothing is made at the take');
  // another hook than the one warmed: its output is freed and the chain makes the one it needs
  chain.warmWorld((picture) => picture);
  await at.settled();
  chain.setWorld((picture) => picture.add(1));
  await at.settled();
  assert.equal(chain.coldTakes, 1);
  assert.deepEqual([own1, made[4]].map((pipe) => pipe.disposed), [1, 1], 'the last one and the one not taken: freed');
  assert.equal(chain.worldPipeline, made[5]);
  // one let go of before it was taken
  chain.warmWorld((picture) => picture.add(2));
  chain.releaseWorld();
  await at.settled();
  assert.deepEqual([made[5], made[6]].map((pipe) => pipe.disposed), [0, 1], 'the one on show stays');
  chain.setWorld(null);
  await at.settled();
  assert.equal(made[5].disposed, 1, 'no hook: no output');
  assert.equal(chain.worldPipeline, null);
});

await okLater('what_a_compile_still_makes_is_not_drawn_the_picture_goes_the_other_way_until_it_is_there', async () => {
  const straight = [['lean', 'picture'], ['edge', 'canvas']];
  const through = (out) => [['lean', 'world'], [out, 'picture'], ['edge', 'canvas']];
  const at = hookStage({ slow: true });
  const { chain } = at;
  at.draw();
  // the first hook is taken while the composites for its target are being made
  const first = (picture) => picture;
  chain.warmWorld(first);
  await at.settled();
  chain.setWorld(first);
  assert.deepEqual(at.draw(), straight, 'the plain picture');
  await at.end();
  assert.deepEqual(at.draw(), straight, 'one of the two is there');
  await at.end();
  assert.deepEqual(at.draw(), through('out1'), 'both are');
  assert.deepEqual(at.compiled, [['lean', 'world'], ['full', 'world']], 'the output was taken before its turn came');
  // a hook taken while its output is being made
  const H = (picture) => picture.mul(0.9);
  let ready = false;
  chain.warmWorld(H).then(() => { ready = true; });
  await at.settled();
  assert.deepEqual([at.compiled.at(-1), ready], [['out2', 'picture'], false]);
  chain.setWorld(H);
  assert.deepEqual(at.draw(), straight, 'its output is still being made');
  await at.end();
  assert.equal(ready, true);
  assert.deepEqual(at.draw(), through('out2'), 'and there it is');
  // a page that begins in a world with a hook: the plain composites are made behind its first picture
  const other = hookStage({ slow: true });
  other.chain.setWorld(H);
  assert.deepEqual(other.draw(), [['full', 'world'], ...through('out1')]);
  other.chain.warmLate();
  await other.settled();
  assert.deepEqual(other.compiled, [['lean', 'picture']], 'being made');
  other.chain.setWorld(null);
  assert.deepEqual(other.draw(), through('out2'), 'the plain picture by way of the world\'s target');
  await other.end();
  await other.end();
  assert.deepEqual(other.draw(), straight, 'and straight from then on');
});

await okLater('a_lens_composite_is_made_for_the_target_it_is_drawn_into_and_for_no_other', async () => {
  const at = hookStage({ slow: true });
  const { chain } = at;
  const H = (picture) => picture;
  /** What is compiled from here on, until nothing is left to compile. */
  const all = async () => {
    at.compiled.length = 0;
    await at.settled();
    while (at.ends.length > 0) await at.end();
    return at.compiled.slice();
  };
  at.draw();
  chain.warmLate();
  await all();
  // in a world with a hook the plan is made for the world's target, drawn there, and not made again at a later visit
  chain.setWorld(H);
  chain.update({ strengths: { lens: 1 }, lens: { style: 3 }, exposure: 1 }, 0);
  assert.deepEqual(at.draw().slice(0, 2), [['full', 'world'], ['out1', 'picture']], 'the full one while it is made');
  assert.deepEqual(await all(), [['out2', 'world']]);
  assert.deepEqual(at.draw().slice(0, 2), [['out2', 'world'], ['out1', 'picture']]);
  chain.setWorld(null);
  assert.deepEqual(at.draw()[0], ['full', 'picture']);
  assert.deepEqual(await all(), [['out3', 'picture']], 'another for the picture\'s own');
  assert.deepEqual(at.draw()[0], ['out3', 'picture']);
  // a hook taken while its output is being made: the picture goes straight, and no lens composite of the world's does
  const next = (picture) => picture.mul(0.9);
  chain.warmWorld(next);
  await at.settled();
  chain.setWorld(next);
  assert.deepEqual(at.draw()[0], ['full', 'picture']);
  assert.deepEqual(await all(), [], 'and none is made');
  assert.deepEqual(at.draw().slice(0, 2), [['out2', 'world'], ['out4', 'picture']], 'the one from the first visit');
});

await okLater('the_worlds_target_has_the_pictures_size_only_while_a_world_draws_into_it', async () => {
  const at = hookStage();
  const { chain } = at;
  at.draw();
  chain.warmLate();
  await at.settled();
  const size = () => [at.world.width, at.world.height];
  assert.deepEqual(size(), [1, 1], 'compiled against, never drawn into: one pixel');
  chain.setWorld((picture) => picture);
  at.draw();
  assert.deepEqual(size(), [640, 400]);
  chain.aaTarget.setSize(320, 200);
  at.draw();
  assert.deepEqual(size(), [320, 200], 'it follows the picture');
  chain.setWorld((picture) => picture.mul(0.5));
  at.draw();
  assert.deepEqual(size(), [320, 200], 'from one hook to another it stays');
  chain.setWorld(null);
  at.draw();
  assert.deepEqual(size(), [1, 1]);
});

ok('the_post_chain_draws_the_scene_at_one_render_depth_whatever_the_world_hook', () => {
  // stand-ins that read as 0 where the chain compares a strength
  // a renderer that counts its render depth as three does (a render inside a render is one deeper, the top one is 0):
  // three keeps an object's render objects per depth, so a scene drawn at two depths builds a mesh's nodes twice
  const renderer = own({ depth: -1, compileAsync: () => Promise.resolve(), getDrawingBufferSize: (v) => v });
  const depths = [];
  const scenePass = own({ updateBefore(frame) { depths.push(frame.renderer.depth + 1); } });
  // a composite's pipeline (the chain's first two) draws its quad, which reads the scene pass one render deeper
  let made = 0;
  class Pipeline {
    constructor() { this.composite = made++ < 2; }

    dispose() {}

    render() {
      if (!this.composite) return;
      renderer.depth += 1;
      scenePass.updateBefore({ renderer });
      renderer.depth -= 1;
    }
  }
  const chain = createPost({
    T: own({ RenderPipeline: Pipeline }), S: own({ pass: () => scenePass }), lib: quiet(), u: quiet(), scene: quiet(), camera: quiet(), renderer,
  });
  const drawn = (what) => {
    depths.length = 0;
    chain.render();
    assert.equal(depths.length, 1, `${what}: the scene is drawn once a render (${depths})`);
    return depths[0];
  };
  const at = drawn('no hook');
  chain.setWorld((node) => node);
  assert.equal(drawn('a world hook wired at the take'), at, 'a world hook draws the scene at the depth the plain composite does');
  chain.setWorld(null);
  assert.equal(drawn('the hook let go'), at, 'and so does the plain composite again');
  const hook = (node) => node.add(1);
  chain.warmWorld(hook);
  chain.setWorld(hook);
  assert.equal(drawn('a hook made ahead and taken'), at, 'a hook made ahead and taken too');
  assert.equal(drawn('a second render'), at, 'and every render after it');
  assert.equal(at, 0, 'the depth of the chain\'s own render');
});

ok('the_tunnel_keeps_the_style_picked_on_the_stage_for_the_real_build_of_that_seed', () => {
  const tunnel = createTunnel();
  const palette = (a, b) => ({ baseA: { getHexString: () => a }, baseB: { getHexString: () => b } });
  const ctx = (live, u) => {
    const c = {
      terrain: { height: () => 0 }, world: { vertex: null, colour: null }, S: quiet(), T: quiet(), lib: quiet(), u,
    };
    if (live) c.live = true;
    return c;
  };
  const styleOf = (live, pal, seed) => {
    tunnel.build(ctx(live, pal), seed);
    const { style } = tunnel.probe();
    tunnel.dispose();
    return style;
  };
  const pals = [['112233', 'aabbcc'], ['445566', 'ddeeff'], ['778899', '112200'], ['ff0000', '00ff00'], ['0000ff', 'ffff00'], ['abcdef', 'fedcba']].map(([a, b]) => palette(a, b));
  const seed = 12.5;
  const own = pals.map((p) => styleOf(false, p, seed));
  const other = own.findIndex((st) => st !== own[0]);
  assert.ok(other > 0, `the palettes pick different styles for one seed (${own})`);
  // the stage picks with the palette of the time of the prepare, the real build comes after the palette moved on
  styleOf(true, pals[0], seed);
  assert.equal(styleOf(false, pals[other], seed), own[0], 'the real build of the seed wears the style the stage picked');
  assert.equal(styleOf(false, pals[other], seed), own[other], 'and it is used once: the next build picks for itself');
  // a stage's pick is for its own seed only
  styleOf(true, pals[0], seed);
  assert.equal(styleOf(false, pals[other], seed + 1), styleOf(false, pals[other], seed + 1), 'another seed picks for itself');
  assert.equal(styleOf(false, pals[other], seed), own[other], 'a build of another seed let the stage\'s pick go');
  // a stage dropped without being taken lets its pick go: the set wraps and the seed comes back
  const stage = ctx(true, pals[0]);
  tunnel.build(stage, seed);
  tunnel.dispose(stage);
  assert.equal(styleOf(false, pals[other], seed), own[other], 'a dropped stage\'s pick is not kept');
  // a stage taken keeps it
  const taken = ctx(true, pals[0]);
  tunnel.build(taken, seed);
  taken.taken = true;
  tunnel.dispose(taken);
  assert.equal(styleOf(false, pals[other], seed), own[0], 'a taken stage\'s pick is kept for the real build');
});

await okLater('a_compile_that_never_settles_lets_the_next_one_go_after_the_cap', async () => {
  const renderer = {};
  const log = [];
  const never = inLine(renderer, () => new Promise(() => {}), 30);
  const next = inLine(renderer, () => { log.push('second'); return 'done'; }, 30);
  const warn = console.info;
  console.info = () => log.push('warned');
  try {
    assert.equal(await next, 'done', 'the second compile ran');
  } finally {
    console.info = warn;
  }
  assert.deepEqual(log, ['warned', 'second'].sort((a, b) => (a === 'second' ? 1 : -1)), 'after the first held the line its cap, once logged');
  assert.ok(never instanceof Promise);
  const order = [];
  await Promise.all([inLine(renderer, () => { order.push(1); return new Promise((r) => { setTimeout(r, 10); }); }), inLine(renderer, () => { order.push(2); })]);
  assert.deepEqual(order, [1, 2], 'compiles run one after the other');
});

await okLater('a_target_is_freed_at_once_with_no_compile_and_after_the_queued_compiles_settle', async () => {
  const renderer = {};
  const log = [];
  afterCompiles(renderer, () => log.push('free-idle'));
  assert.deepEqual(log, ['free-idle'], 'no compile queued: freed at once');
  assert.equal(isCompiling(renderer), false, 'none runs');
  let finish = null;
  const first = inLine(renderer, () => new Promise((r) => { finish = r; }));
  const second = inLine(renderer, () => { log.push('second-compile'); });
  afterCompiles(renderer, () => log.push('free-busy'));
  await new Promise((r) => { setTimeout(r, 5); });
  assert.deepEqual(log, ['free-idle'], 'a compile running and one queued: nothing freed');
  assert.equal(isCompiling(renderer), true, 'one runs: a still waits for it');
  finish();
  await first;
  await second;
  await new Promise((r) => { setTimeout(r, 5); });
  assert.deepEqual(log, ['free-idle', 'second-compile', 'free-busy'], 'freed after the queued compile too, not between them');
  assert.equal(isCompiling(renderer), false, 'all have settled');
  const late = inLine(renderer, () => { throw new Error('boom'); });
  await late.catch(() => {});
  afterCompiles(renderer, () => log.push('free-after-throw'));
  assert.equal(log[log.length - 1], 'free-after-throw', 'a compile that threw leaves the count');
  assert.equal(isCompiling(renderer), false);
});

await okLater('a_step_of_a_compile_reads_the_formats_of_its_own_target_whatever_was_drawn_since', async () => {
  const make = async (isWebGPUBackend) => {
    class Renderer {
      constructor() { this.backend = { isWebGPUBackend, utils: {} }; this._textures = new Map(); this.begun = []; }
      async init() {}
      hasFeature() { return false; }
      setPixelRatio() {}
      compute() {}
      _beginPreCompile(state) { this.begun.push(state); }
    }
    return (await createGpu({ canvas: {}, load: async () => ({ T: { WebGPURenderer: Renderer }, S: {} }), firefox: false })).renderer;
  };
  const renderer = await make(true);
  const [mine, other] = ['mine', 'other'].map((name) => ({ textures: [`${name} colour`], depthTexture: `${name} depth` }));
  const target = {};
  renderer._textures.set(target, mine);
  // the context the compile shares with a draw into another target of the same formats, as that draw left it
  const shared = () => ({ textures: other.textures, depthTexture: other.depthTexture });
  let state = { renderTarget: target, renderContext: shared() };
  renderer._beginPreCompile(state);
  assert.deepEqual(state.renderContext, mine, 'the step reads its own target, not the last one drawn');
  assert.deepEqual(renderer.begun, [state], 'and begins as the renderer begins it');
  Object.assign(state.renderContext, shared());
  renderer._beginPreCompile(state);
  assert.deepEqual(state.renderContext, mine, 'and again when it goes on after a pause');
  // a target with no textures (a new size threw them away) is given them as the renderer gives them to a draw
  const again = { textures: ['its new colour'], depthTexture: 'its new depth' };
  renderer._textures.updateRenderTarget = (to) => { renderer._textures.set(to, again); };
  const resized = {};
  state = { renderTarget: resized, renderContext: shared() };
  renderer._beginPreCompile(state);
  assert.deepEqual(state.renderContext, again, 'and the step reads those');
  const untouched = {};
  for (const [renderTarget, renderContext] of [[null, shared()], [untouched, undefined]]) {
    const none = { renderTarget, renderContext };
    const before = none.renderContext && { ...none.renderContext };
    renderer._beginPreCompile(none);
    assert.deepEqual(none.renderContext, before, 'the canvas, or a compile with no context yet, is left alone');
  }
  assert.ok(!renderer._textures.has(untouched));
  const gl = await make(false);
  gl._textures.set(target, mine);
  state = { renderTarget: target, renderContext: shared() };
  gl._beginPreCompile(state);
  assert.deepEqual(state.renderContext, other, 'the WebGL2 tier keys no pipeline by its target: the renderer is left as it is');
});

await okLater('a_target_that_gets_a_new_size_under_its_compile_has_its_textures_back_for_the_next_step', async () => {
  // three's own renderer, which throws a target's textures away at its new size and makes them at the next draw into it
  const card = stubWebGpu();
  const errors = [];
  const say = console.error;
  console.error = (...words) => errors.push(words.join(' '));
  try {
    const gpu = await createGpu({ canvas: card.canvas(64, 40) });
    const { T, S, renderer } = gpu;
    // every program is held between its text and the card, as a pause for a frame does, while `meanwhile` runs
    let meanwhile = () => {};
    const build = renderer._nodes.getForRenderAsync;
    renderer._nodes.getForRenderAsync = async function getForRenderAsync(...what) {
      const text = await build.apply(this, what);
      const state = renderer._precompilationState;
      renderer._finishPreCompile();
      await settle();
      meanwhile();
      renderer._beginPreCompile(state);
      return text;
    };
    const camera = new T.PerspectiveCamera();
    camera.position.z = 3;
    const sceneOf = (k) => {
      const mesh = new T.Mesh(new T.PlaneGeometry(), new T.MeshBasicNodeMaterial());
      mesh.material.colorNode = S.vec3(S.uv().mul(k), k);
      return new T.Scene().add(mesh);
    };
    for (const [k, options, size, kind] of [
      // as the edge pass's in a window that grows, and the world's once its post hook has gone
      [0.5, { depthBuffer: false }, [80, 50], { formats: ['rgba8unorm'], depth: null }],
      [0.25, { type: T.HalfFloatType }, [1, 1], { formats: ['rgba16float'], depth: 'depth24plus' }],
    ]) {
      const [target, scene] = [new T.RenderTarget(64, 40, options), sceneOf(k)];
      gpu.drawTargets = () => [{ target }];
      card.programs.length = 0;
      const none = card.bytes();
      const held = size[0] * size[1] * (kind.depth ? 12 : 4);
      meanwhile = () => target.setSize(...size);
      renderer.depth = target.depthBuffer; // (a compile keys its depth from the renderer, as the chain sets it)
      await gpu.compile(scene, camera);
      const made = card.programs.map(({ formats, depth, ahead }) => ({ formats, depth, ahead }));
      assert.deepEqual(made, [{ ...kind, ahead: true }]);
      assert.equal(card.bytes() - none, held, 'it holds the textures of its new size, once');
      renderer.setRenderTarget(target);
      gpu.render(scene, camera);
      renderer.setRenderTarget(null);
      assert.equal(card.programs.length, 1, 'and the draw finds the program: it makes none');
      assert.equal(card.bytes() - none, held, 'nor a texture');
      target.dispose();
      assert.equal(card.bytes(), none);
    }
    // one let go for good under its compile still gives the program its formats, and goes with the renderer
    const gone = new T.RenderTarget(64, 40);
    gpu.drawTargets = () => [{ target: gone }];
    card.programs.length = 0;
    meanwhile = () => gone.dispose();
    await gpu.compile(sceneOf(0.75), camera);
    assert.deepEqual(card.programs.map(({ formats, depth }) => [formats, depth]), [[['rgba8unorm'], 'depth24plus']]);
    await renderer.dispose();
    assert.equal(card.textures.size, 0);
    assert.deepEqual(errors, []);
  } finally {
    console.error = say;
    card.remove();
  }
});

await okLater('what_is_freed_under_a_compile_of_its_scene_stays_freed', async () => {
  const T = await import('../../../bins/svolderd/web/themes/voidgarden/vendor/three.core.js');
  // as three does: a compile lists the scene's objects when it starts and makes each one's buffers and program later, in turns
  const held = new Set();
  const make = (r) => {
    if (held.has(r)) return;
    held.add(r);
    const gone = () => { held.delete(r); r.removeEventListener('dispose', gone); };
    r.addEventListener('dispose', gone);
  };
  let go = null;
  class Renderer {
    constructor() { this.backend = { isWebGPUBackend: true, utils: {} }; this.rt = null; }
    async init() {}
    hasFeature() { return false; }
    setPixelRatio() {}
    compute() {}
    getRenderTarget() { return this.rt; }
    setRenderTarget(t) { this.rt = t; }
    compileAsync(scene) {
      const list = [];
      scene.traverse((o) => { if (o.isMesh) list.push(o.geometry, ...[o.material].flat()); });
      return new Promise((r) => { go = () => { list.forEach(make); r(); }; });
    }
  }
  const gpu = await createGpu({ canvas: {}, load: async () => ({ T: { WebGPURenderer: Renderer }, S: {} }), firefox: false });
  const mesh = (materials = 1) => new T.Mesh(new T.BufferGeometry(), materials === 1 ? new T.Material() : [new T.Material(), new T.Material()]);
  const all = (m) => [m.geometry, ...[m.material].flat()];
  const free = (m) => all(m).forEach((r) => r.dispose());
  const scene = new T.Scene();
  const stays = mesh();
  const goes = mesh(2);
  scene.add(stays, goes);
  const pending = gpu.compile(scene, { layers: { mask: 1 } });
  await settle();
  scene.remove(goes);
  free(goes);
  go();
  await pending;
  await settle();
  for (const r of all(goes)) assert.ok(!held.has(r), `${r.type || 'the geometry'} freed under the compile is not held after it`);
  for (const r of all(stays)) assert.ok(held.has(r), 'what still stands keeps what the compile made');
  // a compile that ends before anything is freed leaves the frees to their owner
  let frees = 0;
  stays.geometry.addEventListener('dispose', () => { frees++; });
  free(stays);
  await settle();
  assert.equal(frees, 1, 'and nothing is freed twice after it');
});

await okLater('gpu_and_post_dispose_free_nothing_a_compile_in_flight_reads_until_it_settles', async () => {
  // gpu.dispose under a compile in flight
  let finish = null;
  let disposed = 0;
  class Renderer {
    constructor() { this.backend = { isWebGPUBackend: true, utils: {} }; this.rt = null; }
    async init() {}
    hasFeature() { return false; }
    setPixelRatio() {}
    compute() {}
    getRenderTarget() { return this.rt; }
    setRenderTarget(t) { this.rt = t; }
    compileAsync() { return new Promise((r) => { finish = r; }); }
    dispose() { disposed++; }
  }
  const gpu = await createGpu({ canvas: {}, load: async () => ({ T: { WebGPURenderer: Renderer }, S: {} }), firefox: false });
  const pending = gpu.compile({}, { layers: { mask: 1 } });
  await settle();
  assert.ok(finish, 'the compile started');
  gpu.dispose();
  assert.equal(disposed, 0, 'gpu.dispose under a compile in flight: the renderer is not disposed yet');
  finish();
  await pending;
  await settle();
  assert.equal(disposed, 1, 'and it is disposed once the compile settled');

  // post.dispose under a compile in flight
  const log = [];
  const recorder = (name) => {
    const own = {};
    return new Proxy(function r() {}, {
      get: (_, k) => (k === 'then' ? undefined : k === 'dispose' ? () => log.push(name) : (k in own ? own[k] : quiet())),
      set: (_, k, v) => { own[k] = v; return true; },
      apply: () => quiet(),
      construct: () => quiet(),
    });
  };
  class Pipeline { constructor(r, node) { this.outputNode = node; } dispose() {} render() {} }
  let targets = 0;
  const T = own({
    RenderPipeline: Pipeline,
    RenderTarget: function RT() {
      const name = `target${targets++}`;
      const made = recorder(name);
      made.texture = { of: name };
      return made;
    },
    DepthTexture: function DT() { return recorder('depth'); },
  });
  const read = []; // the targets whose picture a node reads, in order
  const S = own({
    pass: () => recorder('scenePass'),
    texture: (texture) => { read.push(texture?.of); return quiet(); },
  });
  const renderer = { compileAsync: () => Promise.resolve(), getDrawingBufferSize: (v) => v, setRenderTarget() {}, getRenderTarget: () => null };
  const chain = createPost({ T, S, lib: quiet(), u: quiet(), scene: quiet(), camera: quiet(), renderer });
  let done = null;
  const held = inLine(renderer, () => new Promise((r) => { done = r; }));
  // a hook taken before its compile ended: its output reads the world's target
  const hook = (t) => t;
  chain.warmWorld(hook);
  const world = read.at(-1);
  assert.match(world, /^target\d+$/);
  chain.setWorld(hook);
  await settle();
  chain.dispose();
  assert.ok(!log.includes(world), `post.dispose under a compile in flight keeps the world's target (${log})`);
  assert.ok(!log.includes('scenePass') && !log.includes('depth'), `post.dispose under a compile in flight keeps the scene pass and the backdrop's depth (${log})`);
  done();
  await held;
  await settle();
  assert.ok(['scenePass', 'depth', world].every((n) => log.includes(n)), `and frees them once it settled (${log})`);

  // SMAA asked where it cannot start (a backend that is not WebGPU): the pass drawn is the edge pass, and a still waits for nothing
  for (const webgpu of [false, true]) {
    const r2 = { ...renderer, backend: { isWebGPUBackend: webgpu } };
    const c2 = createPost({ T, S, lib: quiet(), u: quiet(), scene: quiet(), camera: quiet(), renderer: r2 });
    c2.setAa(AA_LEVELS.smaa, true);
    assert.equal(c2.smaa.pass, webgpu ? 'pending' : 'fxaa', `aa:smaa on ${webgpu ? 'WebGPU, not ready yet' : 'a backend with no SMAA'}`);
    c2.dispose();
  }
});

await okLater('the_river_sheet_of_the_next_seed_is_warmed_with_the_prepare_taken_by_the_build_and_freed_when_dropped', async () => {
  const mk = () => preparing({ river: true });
  // the real worlds/index.js record: the sheet is asked for the seed and compiled in the scratch scene with the land's
  const first = mk();
  first.rt.prepare('a', 7, FRAME);
  assert.deepEqual(first.log.filter((e) => Array.isArray(e) && e[0] !== 'a'), [['warm', 'hooked'], ['river-warm', 7], ['compile', 'scratch', 2]],
    'the river is asked for the seed, its sheet joins the scratch scene the compile reads');
  // a world that hides the river asks for no sheet
  const hidden = mk();
  hidden.rt.prepare('r', 7, FRAME);
  assert.ok(!hidden.log.some((e) => Array.isArray(e) && e[0] === 'river-warm' && e[1] === 7), 'a world with the river off warms no seed');
  // the take: the build of the same seed hands the sheet over and frees nothing of it
  first.rt.select('a');
  first.log.length = 0;
  first.rt.build(7);
  await settle();
  assert.ok(!first.log.includes('release-river'), 'a prepare taken is not freed by the river');
  // a dropped prepare lets the river go of its own sheet (after the compile)
  const dropped = mk();
  dropped.rt.prepare('a', 7, FRAME);
  dropped.log.length = 0;
  dropped.rt.prepare(null);
  await settle();
  assert.deepEqual(dropped.log.filter((e) => e === 'release-river'), ['release-river'], 'dropped: freed once');
  // a prepare for another seed than the one built is dropped
  const other = mk();
  other.rt.prepare('a', 7, FRAME);
  other.rt.select('a');
  other.log.length = 0;
  other.rt.build(8);
  await settle();
  assert.deepEqual(other.log.filter((e) => e === 'release-river'), ['release-river'], 'another seed: freed once');
});

/** The page's real layers, for a card that draws nothing (`cardOf`, WebGL2's): loaded by the cases that want them. */
const realLayers = async () => ({ ...await import('./fixtures/layer-stack.mjs'), ...await import('../../../bins/svolderd/web/themes/voidgarden/layers.js') });

await okLater('the_chain_counts_a_world_hook_taken_cold_and_not_one_taken_ahead_or_the_same_twice', async () => {
  const { cardOf, createLayers } = await realLayers();
  const gpu = cardOf('webgl2');
  const chain = createLayers(gpu, { seed: 1 }).list.find((l) => l.name === 'post').post;
  const hook = (node) => node.mul(0.9);
  assert.equal(chain.coldTakes, 0);
  chain.setWorld(hook);
  assert.equal(chain.coldTakes, 1, 'a hook taken with nothing made ahead is cold');
  chain.setWorld(hook);
  assert.equal(chain.coldTakes, 1, 'the same hook again is no take');
  chain.setWorld(null);
  assert.equal(chain.coldTakes, 1, 'the return to the plain composite needs nothing made ahead');
  chain.setWorld(hook);
  assert.equal(chain.coldTakes, 2, 'the hook once more is a take of its own');
  chain.setWorld(null);
  assert.equal(chain.bloomIds.length, 9, 'nine bloom quads');
  assert.equal(new Set(chain.bloomIds).size, 9, 'with a material of its own each');
});

await okLater('a_river_warm_that_throws_leaves_prepare_built_when_shown_and_every_release_called', async () => {
  const { rt, ctx, log } = preparing({ river: true });
  ctx.river.warmWorld = () => { throw new Error('no material'); };
  rt.prepare('a', 7, FRAME);
  await settle();
  assert.ok(log.includes('release-land') && log.includes('release-chain'), 'the land and chain are let go');
  assert.ok(log.includes('release-river'), 'and the river');
  assert.equal(rt.kind, 'ground', 'the world on show is left alone');
  rt.select('a');
  rt.build(7);
});

await okLater('the_river_layer_makes_the_sheet_ahead_the_take_builds_nothing_and_a_drop_frees_only_the_spare', async () => {
  const { cardOf, createLayers } = await realLayers();
  const gpu = cardOf('webgl2');
  const layers = createLayers(gpu, { seed: 1 });
  const river = layers.list.find((l) => l.name === 'river');
  const sheet = river.object.children[0];
  const kindOf = (seed) => WATER[waterIndexOf(seed)].k;
  const live = sheet.material;
  let seed = 2;
  while (kindOf(seed) === kindOf(1)) seed += 1;
  const count = (m) => { m.disposed = 0; const was = m.dispose.bind(m); m.dispose = () => { m.disposed++; was(); }; return m; };
  count(live);
  // the live sheet's kind needs nothing
  assert.deepEqual(layers.ctx.river.warmWorld(1), [], 'a kind the layer already holds makes no sheet');
  // another kind: one mesh over the layer's own geometry
  const [twin] = layers.ctx.river.warmWorld(seed);
  assert.ok(twin && twin.geometry === sheet.geometry && twin.material !== live, 'a mesh with its own material and the shared ribbon');
  assert.equal(twin.layers.mask, sheet.layers.mask);
  // a drop frees the spare once and never the sheet on show
  count(twin.material);
  layers.ctx.river.releaseWorld();
  layers.ctx.river.releaseWorld();
  assert.equal(twin.material.disposed, 1, 'the spare is freed once');
  assert.equal(live.disposed, 0, 'the live sheet is never freed');
  // the take: the build of that seed wears the very material made ahead and makes none of its own
  const [again] = layers.ctx.river.warmWorld(seed);
  count(again.material);
  river.build(seed);
  assert.equal(sheet.material, again.material, 'the take wears the spare');
  layers.ctx.river.releaseWorld();
  assert.equal(again.material.disposed, 0, 'a taken spare is not freed by the release');
  assert.equal(live.disposed, 0, 'and the sheet it replaced on show is still kept for its kind');
  // a spare of the kind built is the layer's own now; a new warm for the other kind frees nothing of it
  layers.ctx.river.warmWorld(1);
  assert.equal(again.material.disposed, 0);
});

await okLater('a_world_taken_shows_the_very_materials_its_twin_compiled_and_frees_none_of_them_while_it_shows', async () => {
  const { cardOf, createLayers } = await realLayers();
  const worn = (scene, walk = 'traverse') => {
    const all = new Set();
    scene[walk]((o) => { if (o.material) all.add(o.material); });
    return all;
  };
  const compiled = new Set();
  const gpu = {
    ...cardOf('webgl2'),
    // a compile in the live scene (`show`) counts for what it puts on show there, and for nothing else
    compile: (scene, camera, show) => {
      const before = show ? worn(scene, 'traverseVisible') : new Set();
      show?.(true);
      for (const m of worn(scene, show ? 'traverseVisible' : 'traverse')) if (!before.has(m)) compiled.add(m);
      show?.(false);
      return Promise.resolve();
    },
  };
  const { T } = gpu;
  const layers = createLayers(gpu, { seed: 1 });
  const director = createDirector();
  let t = 0;
  const frames = (seed, n, wfx = true) => {
    const rig = createRig({ seed });
    director.state.seed = seed;
    for (let i = 0; i < n; i++, t += 1 / 30) {
      rig.step(i ? 1 / 30 : 0, { motion: 'full', features: {}, cues: {}, director: director.state, events: [], aspect: 1.6, terrain: layers.ctx.terrain });
      layers.update({ t, dt: i ? 1 / 30 : 0, cam: rig.cam, u: { ...rig.u }, budget: { q: 1, wfx }, palette: null, seed, director: director.state, events: [] });
    }
  };
  const bodies = {};
  frames(1, 2);
  // the page's late compile makes everything the first scene holds; every world's own is compiled with its twin
  const shown = worn(layers.ctx.scene);
  for (const [kind, seed] of [['sky', 2], ['space', 3], ['underwater', 4], ['grid', 5], ['ground', 6], ['grid', 7], ['ground', 8], ['grid', 9]]) {
    for (const m of compiled) shown.add(m);
    compiled.clear();
    layers.prepare(kind, seed);
    await settle();
    layers.build(seed, kind);
    const freed = [];
    const own = T.Material.prototype.dispose;
    T.Material.prototype.dispose = function dispose() { freed.push(this); return own.call(this); };
    try {
      frames(seed, 6);
    } finally {
      T.Material.prototype.dispose = own;
    }
    const now = worn(layers.ctx.scene, 'traverseVisible');
    const fresh = [...now].filter((m) => !shown.has(m) && !compiled.has(m));
    assert.deepEqual(fresh.map((m) => `${m.type}#${m.id}`), [], `${kind} ${seed}: nothing on show was made after the compile`);
    assert.deepEqual(freed.filter((m) => now.has(m)).length, 0, `${kind} ${seed}: and nothing on show was freed`);
    bodies[kind] = Math.max(bodies[kind] ?? 0, [...now].filter((m) => compiled.has(m)).length);
  }
  for (const kind of ['sky', 'space', 'underwater', 'grid']) assert.ok(bodies[kind] > 0, `${kind} shows what was compiled ahead`);
  // the effects given up between the compile and the visit: the twin's extras go, its body stays
  layers.prepare('sky', 12);
  await settle();
  layers.build(12, 'sky');
  const puffs = () => layers.ctx.scene.children.filter((o) => o.isSprite).length;
  const all = puffs();
  frames(12, 1, false);
  assert.equal(puffs(), all - 1, 'a visit without the effects shows no puffs');
  layers.dispose();
});

await okLater('the_late_compile_sees_every_object_of_the_scene_for_the_moment_it_reads_it_and_the_first_compile_does_not', async () => {
  const { cardOf, createLayers } = await realLayers();
  const gpu = cardOf('webgl2');
  const layers = createLayers(gpu, { seed: 1 });
  const flora = layers.list.find((l) => l.name === 'flora');
  const hidden = () => flora.object.children.filter((o) => !o.visible).length;
  assert.equal(hidden(), 7, 'six plant meshes and the plants\' far sprite start hidden');
  layers.ctx.skyWarm(true);
  assert.equal(hidden(), 7, 'the first compile (the scene\'s skyWarm) shows none of them');
  layers.ctx.skyWarm(false);
  const { scene, camera } = layers.ctx;
  const state = () => {
    const out = [];
    scene.traverse((o) => out.push([o.id, o.visible, o.frustumCulled, o.layers.mask]));
    return out;
  };
  const before = state();
  assert.ok(before.some(([, visible]) => !visible) && before.some(([, , , mask]) => (mask & camera.layers.mask) === 0), 'some are hidden, and the split backdrop\'s quad is on a layer the camera leaves out');
  layers.showAll(true);
  scene.traverse((o) => assert.ok(o.visible && !o.frustumCulled && o.layers.test(camera.layers), `${o.name || o.type} is in the compile's sight`));
  layers.showAll(false);
  assert.deepEqual(state(), before, 'and each is put back as it was');
  const wire = readFileSync(new URL('../../../bins/svolderd/web/themes/voidgarden/scene-wire.js', import.meta.url), 'utf8');
  assert.ok(/run\.draws === 1\) warmLate\(/.test(wire) && /gpu\.compile\(ctx\.scene, ctx\.camera, layers\.showAll\)/.test(wire),
    'the page compiles again with all of them shown right after the first draw');
});

await okLater('building_another_composite_leaves_the_live_bloom_passes_as_they_are', async () => {
  const { cardOf, createLayers } = await realLayers();
  const gpu = cardOf('webgl2');
  const layers = createLayers(gpu, { seed: 1 });
  const bloom = layers.list.find((l) => l.name === 'post').post.bloom;
  assert.equal(bloom.length, 9, 'the nine shared passes');
  const props = new WeakMap();
  // a node builder as far as the texture node's setup reads it; each build has a context of its own
  const builder = () => ({
    context: {}, getSharedContext: () => ({}), getNodeProperties: (n) => { if (!props.has(n)) props.set(n, {}); return props.get(n); },
  });
  for (const pass of bloom) {
    const quad = pass._quadMesh.material;
    pass.setup(builder());
    const live = quad.version;
    const context = quad.contextNode;
    pass.setup(builder()); // a spare composite's build
    pass.setup(builder()); // a lens plan's
    assert.equal(quad.version, live, 'the live pass\'s material is not made again (it would dispose its render object)');
    assert.equal(quad.contextNode, context, 'with the context it was built with');
  }
});

await okLater('a_compile_runs_against_each_draw_target_detached_too_and_leaves_the_renderer_where_it_was', async () => {
  for (const webgpu of [true, false]) {
    const calls = [];
    class Renderer {
      constructor() {
        this.backend = { isWebGPUBackend: webgpu, gl: webgpu ? undefined : { flush() {} }, utils: webgpu ? { getCurrentColorSpace: (c) => `own-${c.textures}` } : undefined };
        this.rt = null;
      }
      async init() {}
      hasFeature() { return false; }
      setPixelRatio() {}
      compute() {}
      getRenderTarget() { return this.rt; }
      setRenderTarget(t) { this.rt = t; }
      compileAsync(scene, camera) {
        const at = this.rt;
        calls.push({ rt: at, mask: camera.layers.mask });
        // three puts the compile's own target back when its last work item ends
        return new Promise((resolve) => { setTimeout(() => { this.rt = at; resolve(); }, 1); });
      }
    }
    const T = { WebGPURenderer: Renderer, ColorManagement: { workingColorSpace: 'working' } };
    const gpu = await createGpu({ canvas: {}, load: async () => ({ T, S: {} }) });
    const camera = { layers: { mask: 3 } };
    gpu.drawTargets = () => [{ target: 'scenePassRT', mask: 3 }, { target: 'backTarget', mask: 2 }];
    await gpu.compile({}, camera);
    const { compile } = gpu; // the atmosphere's roll-in calls it detached
    await compile({}, camera);
    if (webgpu) {
      assert.deepEqual(calls.map((c) => c.rt), ['scenePassRT', 'backTarget', 'scenePassRT', 'backTarget'], 'a compile per target, also detached');
      assert.deepEqual(calls.map((c) => c.mask), [3, 2, 3, 2], 'with the layers of the target');
      assert.equal(gpu.renderer.rt, null, 'the renderer is back on the canvas once the compiles settled');
      assert.equal(camera.layers.mask, 3, 'the camera keeps its layers');
      const utils = gpu.renderer.backend.utils;
      assert.equal(utils.getCurrentColorSpace({ textures: null }), 'working', 'a canvas pipeline is keyed by the working colour space');
      assert.equal(utils.getCurrentColorSpace({ textures: [1] }), 'own-1', 'a target keeps its own');
      gpu.drawTargets = () => [{ target: 'scenePassRT', mask: 3 }];
      const first = calls.length;
      gpu.drawTargets = (() => { let n = 0; return () => (n++ === 0 ? [{ target: 'a', mask: 1 }, { target: 'b', mask: 1 }] : [{ target: 'a', mask: 1 }]); })();
      await gpu.compile({}, camera);
      assert.deepEqual(calls.slice(first).map((c) => c.rt), ['a'], 'a target the chain let go between two passes is not compiled into');
    } else {
      assert.deepEqual(calls.map((c) => c.rt), [null, null], 'WebGL2 makes one plain compile each');
    }
  }
});

console.log(`${n} ok`);
