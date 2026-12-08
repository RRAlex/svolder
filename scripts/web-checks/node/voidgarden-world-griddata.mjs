/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's grid and data worlds (0.43.0 task 2.8: themes/voidgarden/worlds/{grid,data}.js,
// the dissolve and glyph-rise moves of vj/journey.js, the `grid:` and `data:` words of debug.js): each seed picks a
// style (all of them over 200 seeds), the land's height is squashed in one function the terrain and the hooks
// share (and put back on dispose), the hooks are real TSL nodes set once and the same each build, the dissolve and
// the rise are 1 for a still and ease over a journey's second half, the camera's moves are smooth bumps (no step
// over 2 u in a 30th of a second, nothing at both ends), the columns are one instanced draw freed with the world
// and gated by `wfx`, their place is the lattice's function of the depth (always ahead, off the flight line), the
// marks atlas is reused (no second atlas), a ring of the kick follows the music (Calm halves it, Still and
// reduced stop it), nothing in the step allocates. Run: node voidgarden-world-griddata.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  GRID, GRID_STYLES, askedGrid, createGrid, dissolveMix, gridHeight, gridLine, gridOf, isGridWord, moveDissolve, pulseOf,
} from '../../../bins/svolderd/web/themes/voidgarden/worlds/grid.js';
import {
  COLUMNS, DATA_STYLES, TERRACE, askedData, latticeHash, cellUV, columnSlot, createData, dataHeight, dataLine, dataOf, isDataWord,
  moveGlyphRise, riseOf,
} from '../../../bins/svolderd/web/themes/voidgarden/worlds/data.js';
import { IDENTITY, createWorldRuntime, journeyBetween } from '../../../bins/svolderd/web/themes/voidgarden/worlds/index.js';
import { MOVES, coverOf, createJourney, createJourneyCam, journeyPose } from '../../../bins/svolderd/web/themes/voidgarden/vj/journey.js';
import { createTerrain, latticeHash as landHash, terrainNodes } from '../../../bins/svolderd/web/themes/voidgarden/layers/land.js';
import { shading } from '../../../bins/svolderd/web/themes/voidgarden/layers/sky.js';
import { ATLAS, CHARS } from '../../../bins/svolderd/web/themes/voidgarden/layers/marks-plan.js';
import { createRig } from '../../../bins/svolderd/web/themes/voidgarden/motion.js';
import { debugOf } from '../../../bins/svolderd/web/themes/voidgarden/debug.js';

const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
const T = await import(`${WEB}vendor/three.webgpu.js`);
const S = await import(`${WEB}vendor/three.tsl.js`);

let n = 0;
const only = process.argv[2];
const ok = (name, fn) => {
  if (only && !name.includes(only)) return;
  fn();
  n++;
  console.log('ok', name);
};
const src = (f) => readFileSync(new URL(`${WEB}worlds/${f}`, import.meta.url), 'utf8');

/** A context the modules build in: real three nodes, a spy scene, the land's own nodes (its lattice), a mirror. */
function fakeCtx(seed = 7) {
  const ctx = { T, S, caps: { tier: 'webgl2' } };
  ctx.u = {};
  for (const k of ['bass', 'mid', 'high', 'frost', 'fade', 'time']) ctx.u[k] = S.uniform(0);
  ctx.u.colA = S.uniform(new T.Color('#7fe0ff'));
  ctx.u.colB = S.uniform(new T.Color('#ff7a4d'));
  ctx.lib = { frost: (c) => c, finish: (c) => c };
  ctx.land = { nodes: terrainNodes(Object.assign(ctx, { gpu: {}, lib: { ...ctx.lib, uniformBlock: () => ({}) } })), mirror: createTerrain(seed) };
  ctx.lib = { frost: (c) => c, finish: (c) => c };
  ctx.atlas = new T.DataTexture(new Uint8Array(4), 1, 1);
  ctx.scene = new T.Scene();
  ctx.world = { kind: 'ground', vertex: IDENTITY, colour: IDENTITY, post: IDENTITY };
  ctx.terrain = { riverX: (z) => ctx.land.mirror.riverX(z) };
  return ctx;
}
const walk = (module, ctx, seed = 7) => {
  module.build(ctx, seed);
  return module;
};
// the scene's clock: every frame is one 30th of a second later, times `ts` (the rig's time scale: Calm runs at half)
let clock = 0;
const frame = ({ ts = 1, ...over } = {}) => {
  const f = {
    t: 1, dt: 1 / 30, cam: { x: 0, y: 6, z: -50 }, events: [], vj: { level: 1, journey: { kind: null } }, u: { light: 1 }, wfx: true, ...over,
  };
  f.u = { time: (clock += ts / 30), ...f.u };
  return f;
};

ok('every_style_shows_over_200_seeds_and_a_seed_is_pure', () => {
  const g = new Set();
  const d = new Set();
  for (let s = 0; s < 200; s++) {
    const a = gridOf(s);
    assert.deepEqual(a, gridOf(s));
    g.add(a.style);
    assert.ok(a.relief >= GRID.relief[0] && a.relief <= GRID.relief[1] && a.cell >= GRID.cell[0] && a.cell <= GRID.cell[1]);
    const b = dataOf(s);
    assert.deepEqual(b, dataOf(s));
    d.add(b.style);
    assert.ok(b.relief >= 0.35 && b.relief <= 0.6);
  }
  assert.deepEqual([...g].sort(), [...GRID_STYLES].sort());
  assert.deepEqual([...d].sort(), [...DATA_STYLES].sort());
  assert.ok(GRID_STYLES.length >= 4 && DATA_STYLES.length >= 3);
});

ok('the_modules_have_the_contract_and_the_journeys', () => {
  const g = createGrid();
  const d = createData();
  for (const [m, name, kind] of [[g, 'grid', 'dissolve'], [d, 'data', 'glyph-rise']]) {
    assert.equal(m.name, name);
    assert.deepEqual([...m.off], ['flora'], 'the plants are off, the land stays');
    assert.deepEqual({ ...m.journey }, { from: 'ground', kind });
    for (const f of ['flight', 'build', 'update', 'dispose']) assert.equal(typeof m[f], 'function');
    assert.equal(journeyBetween('ground', name).kind, kind);
  }
});

ok('the_height_squash_is_one_function_on_the_terrain_and_put_back', () => {
  for (const [make, squash, seed] of [[createGrid, (h, o) => gridHeight(h, o.relief), 3], [createData, (h, o) => dataHeight(h, o.relief, 1), 4]]) {
    const ctx = fakeCtx(seed);
    const mirror = ctx.land.mirror;
    const was = mirror.height;
    const m = walk(make(), ctx, seed);
    const look = (make === createGrid ? gridOf : dataOf)(seed);
    assert.notEqual(mirror.height, was, 'the terrain the camera reads is squashed');
    let high = 0;
    let max0 = 0;
    for (let z = -400; z < 0; z += 7) {
      for (let x = -60; x < 60; x += 9) {
        const h = was(x, z, 5);
        assert.ok(Math.abs(mirror.height(x, z, 5) - squash(h, look)) < 1e-9);
        high = Math.max(high, mirror.height(x, z, 5));
        max0 = Math.max(max0, h);
      }
    }
    assert.ok(max0 > 5 && high < max0 * (make === createGrid ? 0.25 : 0.65) + TERRACE, `the hills are low: ${high} of ${max0}`);
    m.dispose(ctx);
    assert.equal(mirror.height, was, 'dispose puts the terrain\'s height back');
  }
  assert.equal(gridHeight(-2, 0.1), -2, 'the bed is as it was');
  assert.equal(dataHeight(-2, 0.4), -2);
  assert.equal(dataHeight(10, 0.5, 0), 0, 'no rise: flat');
});

ok('the_hooks_are_real_nodes_set_once_and_the_same_each_build', () => {
  for (const make of [createGrid, createData]) {
    const ctx = fakeCtx();
    const rt = createWorldRuntime(ctx, { ...Object.fromEntries(['ground', 'sky', 'space', 'underwater', 'tunnel', 'mirror']
      .map((k) => [k, { name: k, off: [], flight: () => null, build() {}, update() {}, dispose() {} }])), ground: { name: 'ground', off: [], flight: () => null, build() {}, update() {}, dispose() {} }, grid: createGrid(), data: createData() });
    ctx.land.mirror = createTerrain(7);
    const kind = make === createGrid ? 'grid' : 'data';
    rt.select(kind);
    assert.equal(ctx.world.vertex, IDENTITY);
    rt.build(7);
    const { vertex, colour } = ctx.world;
    assert.notEqual(vertex, IDENTITY);
    assert.notEqual(colour, IDENTITY);
    const placed = vertex(S.vec3(1, 2, 3));
    assert.ok(placed.isNode, 'the vertex hook returns a node');
    const lit = colour(S.vec4(0.2, 0.3, 0.4, 1));
    assert.ok(lit.isNode, 'the colour hook returns a node');
    // the data world's colour hook is its fill's pair on show (the visit's first pair, made once for the pair): the same
    // function for the same pair, which another seed may start on or not
    // 0.44.0 4.5 hook: data's colour hook is its first pair's, so another seed that starts on the same pair is looked for
    let other = 9;
    if (kind === 'data') {
      const first = ctx.fill.initialPair('data', 7);
      const [fa, fb] = [first.a, first.b];
      for (other = 8; other < 400; other++) {
        const p = ctx.fill.initialPair('data', other);
        if (p.a === fa && p.b === fb) break;
      }
      assert.ok(other < 400, 'a second seed starts on the same pair');
    }
    rt.build(other);
    assert.equal(ctx.world.vertex, vertex, 'the same function for another seed');
    // 0.44.0 4.4 hook: the grid's colour hook is one per pair of fill surfaces (a seed's first run), so seed 7 again;
    // 0.44.0 4.5 hook: data's is its first pair's, so the seed above starts on the same pair
    if (kind === 'grid') {
      rt.build(7);
      assert.equal(ctx.world.colour, colour, 'the same pair, the same function');
    } else {
      assert.equal(ctx.world.colour, colour, kind === 'data' ? 'the same pair, the same function' : 'the same function for another seed');
    }
    rt.select('ground');
    assert.equal(ctx.world.vertex, IDENTITY);
    assert.equal(ctx.scene.children.length, 0, 'a world left leaves nothing in the scene');
    rt.dispose();
  }
});

ok('the_dissolve_and_the_rise_are_whole_for_a_still_and_ease_in_the_second_half', () => {
  for (const [fn, kind] of [[dissolveMix, 'dissolve'], [riseOf, 'glyph-rise']]) {
    assert.equal(fn(null), 1);
    assert.equal(fn({ kind: null, k: 0.7 }), 1);
    assert.equal(fn({ kind: 'climb', k: 0.7 }), 1, 'another journey leaves it');
    let last = -1;
    for (let k = 0; k <= 1.0001; k += 0.02) {
      const v = fn({ kind, k, reverse: false });
      assert.ok(v >= last - 1e-12 && v >= 0 && v <= 1);
      last = v;
      if (k <= 0.5) assert.equal(v, 0, 'nothing of it before the world changes');
    }
    assert.ok(Math.abs(fn({ kind, k: 1, reverse: false }) - 1) < 1e-9);
    assert.equal(fn({ kind, k: 0, reverse: true }), 1, 'the way out starts whole');
    assert.equal(fn({ kind, k: 0.5, reverse: true }), 0);
    // continuous: no jump over 1/30 s of a 5 s journey
    for (let k = 0; k < 1; k += 1 / 150) {
      assert.ok(Math.abs(fn({ kind, k: k + 1 / 150, reverse: false }) - fn({ kind, k, reverse: false })) < 0.12);
      assert.ok(Math.abs(fn({ kind, k: k + 1 / 150, reverse: true }) - fn({ kind, k, reverse: true })) < 0.12);
    }
  }
});

ok('the_camera_moves_are_smooth_bumps_wired_into_the_journeys', () => {
  assert.equal(MOVES.dissolve, moveDissolve);
  assert.equal(MOVES['glyph-rise'], moveGlyphRise);
  for (const [kind, dur] of [['dissolve', 5], ['glyph-rise', 6]]) {
    for (const reverse of [false, true]) {
      const cam = { x: 3, y: 8, z: -20, lookX: 3, lookY: 5, lookZ: -60 };
      const a = { ...cam };
      MOVES[kind](a, 0, reverse, 0);
      assert.deepEqual(a, cam, `${kind}: no offset at k 0`);
      const b = { ...cam };
      MOVES[kind](b, 1, reverse, 0);
      for (const key of Object.keys(cam)) assert.ok(Math.abs(b[key] - cam[key]) < 1e-9, `${kind}: none at k 1 (${key})`);
      let prev = null;
      let reach = 0;
      for (let k = 0; k <= 1.0001; k += 1 / (30 * dur)) {
        const p = { ...cam };
        MOVES[kind](p, Math.min(k, 1), reverse, 0);
        reach = Math.max(reach, Math.abs(p.y - cam.y) + Math.abs(p.lookY - cam.lookY) + Math.abs(p.z - cam.z));
        if (prev) {
          const step = Math.hypot(p.x - prev.x, p.y - prev.y, p.z - prev.z);
          const look = Math.hypot(p.lookX - prev.lookX, p.lookY - prev.lookY, p.lookZ - prev.lookZ);
          assert.ok(step <= 2 && look <= 2, `${kind}: step ${step} look ${look}`);
        }
        prev = p;
      }
      assert.ok(reach > 3, `${kind} is not a straight pass: it moves the camera by ${reach}`);
    }
  }
  // through the runner and the one pose path
  const j = createJourney();
  const cam = { x: 0, y: 8, z: -20, lookX: 0, lookY: 5, lookZ: -60 };
  let r = j.step(0, { from: 'ground', to: 'grid', cam, t: 0 });
  assert.equal(r.kind, 'dissolve');
  const mid = j.step(2.5, { from: 'ground', to: 'grid', cam, t: 0 });
  assert.ok(mid.cam.y > 10, 'the dissolve lifts the camera at its middle');
  assert.ok(journeyPose(cam, { kind: 'glyph-rise', k: 0.5, reverse: false }, 0).lookY > 8);
});

/** The seam of the world `kind` of `seed`'s land as the module leaves it: the squashed height, its flight line. */
const worldSeam = (kind, seed) => {
  const t = createTerrain(seed);
  if (kind === 'ground') return { height: t.height, riverX: t.riverX, flightX: t.riverX, flightY: () => 0 };
  const look = (kind === 'grid' ? gridOf : dataOf)(seed);
  const line = (kind === 'grid' ? gridLine : dataLine)(look);
  const height = (x, z, o) => (kind === 'grid' ? gridHeight(t.height(x, z, o), look.relief) : dataHeight(t.height(x, z, o), look.relief, 1));
  return { height, riverX: t.riverX, flightX: line.flightX, flightY: line.flightY };
};

ok('the_camera_is_continuous_through_the_real_moves_and_the_squashed_terrain_on_a_real_rig', () => {
  for (const [kind, journey, dur] of [['grid', 'dissolve', 5], ['data', 'glyph-rise', 6]]) {
    for (const seed of [7, 8, 3, 12.34]) {
      for (const reverse of [false, true]) {
        const rig = createRig({ seed });
        const ground = worldSeam('ground', seed);
        const world = worldSeam(kind, seed + 1);
        const from = reverse ? world : ground;
        const to = reverse ? ground : world;
        const cam = createJourneyCam();
        const J = { kind: journey, from: 'ground', to: kind, reverse, age: 0, dur, k: 0, switched: false };
        let terrain = from;
        let epoch = 0;
        let prev = null;
        let worst = 0;
        let swap = false;
        const step = (i) => rig.step(1 / 30, {
          motion: 'full', features: { loud: 0.4 }, cues: {},
          director: { section: 'build', groove: { energy: 0.3, bar: 0, kick: 0 }, beat: i / 15 },
          events: [], aspect: 1.6, terrain,
        });
        for (let i = 0; i < 90; i++) step(i);
        for (let i = 0; i < dur * 30 + 60; i++) {
          if (swap) { terrain = to; epoch++; swap = false; }
          J.age = i / 30;
          J.k = Math.min(1, J.age / dur);
          step(90 + i);
          const out = cam.pose(rig.cam, J.k < 1 ? J : { kind: null }, i / 30, epoch);
          if (J.k >= 0.5 && terrain === from) swap = true;
          if (prev) worst = Math.max(worst, Math.hypot(out.x - prev.x, out.y - prev.y, out.z - prev.z), Math.hypot(out.lookX - prev.lx, out.lookY - prev.ly, out.lookZ - prev.lz));
          prev = { x: out.x, y: out.y, z: out.z, lx: out.lookX, ly: out.lookY, lz: out.lookZ };
        }
        assert.ok(worst <= 2, `${journey} ${seed}${reverse ? ' reverse' : ''}: the camera stepped ${worst.toFixed(2)} u`);
      }
    }
  }
});

ok('the_camera_stays_above_the_land_the_gpu_draws_through_both_journeys_and_back', () => {
  // the GPU's land for the world at mix m, from the vertex hooks' own formulas (grid: relief mixed in; data: terraces
  // half blended, scaled by the rise): the positive part
  const drawn = (kind, look, h, m) => {
    if (h <= 0) return 0;
    if (kind === 'grid') return h * (1 + (look.relief - 1) * m);
    const y = h * look.relief;
    return (y + (Math.floor(y / TERRACE + 0.5) * TERRACE - y) * 0.5) * m;
  };
  const base = fakeCtx();
  const mixOf = { grid: dissolveMix, data: riseOf };
  for (const [kind, journey, dur, make] of [['grid', 'dissolve', 5, createGrid], ['data', 'glyph-rise', 6, createData]]) {
    for (const reverse of [false, true]) {
      let under = 0;
      for (let seed = 1; seed <= 40; seed++) {
        const rig = createRig({ seed });
        const ground = worldSeam('ground', seed);
        const full = createTerrain(seed + 1);
        const ctx = Object.assign(Object.create(base), { world: { kind: 'ground', vertex: IDENTITY, colour: IDENTITY, post: IDENTITY }, scene: new T.Scene() });
        ctx.land = { nodes: base.land.nodes, mirror: createTerrain(seed + 1) };
        const mod = make();
        const look = (kind === 'grid' ? gridOf : dataOf)(seed + 1);
        mod.build(ctx, seed + 1);
        const line = mod.flight();
        const world = { height: (x, z, o) => ctx.land.mirror.height(x, z, o), riverX: ctx.land.mirror.riverX, flightX: line.flightX, flightY: line.flightY };
        const to = reverse ? ground : world;
        let terrain = reverse ? world : ground;
        const cam = createJourneyCam();
        const J = { kind: journey, from: 'ground', to: kind, reverse, age: 0, dur, k: 0, switched: false };
        let epoch = 0;
        let swap = false;
        const wfr = (i) => ({ u: { light: 1, time: i / 30 }, vj: { level: 1, journey: J }, wfx: true, dt: 1 / 30, events: [] });
        const step = (i) => rig.step(1 / 30, {
          motion: 'full', features: { loud: 0.4 }, cues: {},
          director: { section: 'build', groove: { energy: 0.3, bar: 0, kick: 0 }, beat: i / 15 },
          events: [], aspect: 1.6, terrain,
        });
        for (let i = 0; i < 300; i++) step(i);
        // the world's mix is its own only while it shows: before the swap on a reverse, after it going in
        if (reverse) mod.update(ctx, wfr(0));
        for (let i = 0; i < dur * 30; i++) {
          if (swap) { terrain = to; epoch++; swap = false; }
          J.k = Math.min(1, i / 30 / dur);
          if (terrain === world) mod.update(ctx, wfr(i));
          step(300 + i);
          const o = cam.pose(rig.cam, J, i / 30, epoch);
          if (J.k >= 0.5 && terrain !== to) swap = true;
          if (terrain !== world || coverOf(J, {}).strength >= 0.5) continue;
          const seen = drawn(kind, look, full.height(o.x, o.z, 5), mixOf[kind](J));
          // what the rig reads is what the GPU draws; before the swap (and on the way back) the camera is never under
          // the drawn land; after the swap a camera under it is the journey seam's (the held offset, a clearance
          // the journey camera's floor owns), not this world's
          const read = Math.max(world.height(o.x, o.z, 5), 0);
          assert.ok(Math.abs(read - seen) < 1e-9, `${journey} ${seed} k ${J.k.toFixed(2)}: the camera reads ${read} and the GPU draws ${seen}`);
          if (o.y < seen && (epoch === 0 || reverse)) under++;
        }
      }
      assert.equal(under, 0, `${journey}${reverse ? ' reverse' : ''}: ${under} steps with the camera under the drawn land and over what it reads`);
    }
  }
});

ok('a_reverse_move_is_the_same_bump_and_never_sinks_below_the_forward_one', () => {
  for (const kind of ['dissolve', 'glyph-rise']) {
    for (let k = 0; k <= 1.0001; k += 0.05) {
      const f = { x: 0, y: 8, z: -20, lookX: 0, lookY: 5, lookZ: -60 };
      const r = { ...f };
      MOVES[kind](f, Math.min(k, 1), false, 0);
      MOVES[kind](r, Math.min(k, 1), true, 0);
      assert.ok(r.y >= f.y - 1e-9, `${kind} k ${k.toFixed(2)}: reverse y ${r.y} under forward ${f.y}`);
      assert.deepEqual(r, f, `${kind}: the way back is the same bump`);
    }
  }
});

ok('the_bed_below_the_water_is_left_alone_by_the_hooks_and_the_heights', () => {
  for (const [make, height] of [[createGrid, (h) => gridHeight(h, 0.1, 0.3)], [createData, (h) => dataHeight(h, 0.4, 0.3)]]) {
    assert.equal(height(-2), -2);
    const ctx = fakeCtx();
    walk(make(), ctx, 7);
    const y = S.float(-3);
    const node = ctx.world.vertex(S.vec3(1, y, 2));
    assert.ok(node, 'a vertex node');
  }
  // the hooks read the bed with a test on the sign of y (the same line the heights draw)
  for (const f of ['grid.js', 'data.js']) assert.ok(/greaterThan\(0\)/.test(src(f)), `${f}: the bed is excluded in the hook`);
});

ok('the_flight_stays_above_the_squashed_ground', () => {
  for (const kind of ['grid', 'data']) {
    for (const seed of [7, 8, 3]) {
      const world = worldSeam(kind, seed);
      const rig = createRig({ seed });
      let low = 1e9;
      for (let i = 0; i < 900; i++) {
        rig.step(1 / 30, {
          motion: 'full', features: { loud: 0.4 }, cues: {},
          director: { section: 'build', groove: { energy: 0.3, bar: 0, kick: 0 }, beat: i / 15 },
          events: [], aspect: 1.6, terrain: world,
        });
        if (i > 60) low = Math.min(low, rig.cam.y - Math.max(world.height(rig.cam.x, rig.cam.z, 5), 0));
      }
      assert.ok(low > 1, `${kind} ${seed}: the camera clears the ground it sees by ${low.toFixed(2)}`);
    }
  }
});

ok('the_flight_lines_are_gentle_and_continuous', () => {
  for (let s = 0; s < 40; s++) {
    for (const line of [gridLine(gridOf(s)), dataLine(dataOf(s))]) {
      let prev = line.flightX(0);
      for (let z = -2; z > -2000; z -= 2) {
        const x = line.flightX(z);
        assert.ok(Math.abs(x) < 20.5 && Math.abs(x - prev) < 0.7, `x ${x} step ${x - prev}`);
        prev = x;
      }
      assert.equal(line.flightY(-100), 0);
    }
  }
  const ctx = fakeCtx();
  const g = walk(createGrid(), ctx, 7);
  const f = g.flight(ctx.terrain);
  assert.ok(Math.abs(f.flightX(-300) - gridLine(gridOf(7)).flightX(-300)) < 1e-12);
});

ok('the_ring_of_the_kick_follows_the_music_calm_halves_it_still_and_reduced_stop_it', () => {
  assert.equal(pulseOf(4, 1), 1);
  assert.equal(pulseOf(5, 1), 0.45);
  assert.equal(pulseOf(4, 0.5), 0.5);
  assert.equal(pulseOf(4, 0), 0);
  const read = (level, { wfx = true, reduced = false, beat = 8, steps = 6, cues = {} } = {}) => {
    const ctx = fakeCtx();
    const g = walk(createGrid(), ctx, 7);
    const vj = { level, journey: { kind: null } };
    const u = { light: reduced ? 0 : 1 };
    const ts = level === 1 ? 1 : 0.5;
    g.update(ctx, frame({ ts, vj, u, wfx }));
    g.update(ctx, frame({ events: [{ type: 'beat', beat }], ts, vj, u, wfx, cues }));
    for (let i = 0; i < steps; i++) g.update(ctx, frame({ ts, vj, u, wfx, cues }));
    return g.probe();
  };
  const full = read(1);
  const calm = read(0.5);
  assert.ok(full.pulse.w > 0.5 && full.pulse.w <= 1, `a ring of the downbeat: ${full.pulse.w}`);
  assert.ok(Math.abs(calm.pulse.w - full.pulse.w * 0.5) < 0.08, `Calm halves it: ${calm.pulse.w} of ${full.pulse.w}`);
  assert.ok(Math.abs(calm.pulse.z - full.pulse.z * 0.5) < 1e-6, 'and the ring travels half as fast');
  assert.ok(Math.abs(calm.flow - full.flow * 0.5) < 1e-9, 'and the swell flows half as fast');
  const weak = read(1, { beat: 9 });
  assert.ok(weak.pulse.w < full.pulse.w * 0.6, 'an offbeat sends less');
  for (const [name, got] of [['Still', read(0)], ['reduced motion', read(0, { reduced: true })], ['reduced at Full', read(1, { reduced: true })]]) {
    assert.equal(got.pulse.w, 0, `${name}: no ring`);
    assert.equal(got.pulse.z, 0, `${name}: no ring travel`);
    assert.equal(got.flow, 0, `${name}: the swell stands still`);
    assert.equal(got.amp, 0, `${name}: no swell`);
  }
  const shed = read(1, { wfx: false });
  assert.equal(shed.pulse.w, 0, 'wfx shed: the extras (ring, swell) stop, the grid stays');
  assert.equal(shed.amp, 0);
  // mute and pause: the scene's time stops (mute) or crawls (pause); beats start no ring while either holds
  for (const cues of [{ mute: true }, { pause: true }]) {
    const got = read(1, { cues });
    assert.equal(got.pulse.w, 0, `${Object.keys(cues)}: no ring on a beat`);
  }
  {
    const ctx = fakeCtx();
    const g = walk(createGrid(), ctx, 7);
    const d = walk(createData(), ctx, 7);
    const held = { time: 100 };
    g.update(ctx, { ...frame(), u: { light: 1, ...held } });
    d.update(ctx, { ...frame(), u: { light: 1, ...held } });
    const [f0, f1] = [g.probe().flow, d.probe().flow];
    for (let i = 0; i < 20; i++) {
      g.update(ctx, { ...frame(), u: { light: 1, ...held } });
      d.update(ctx, { ...frame(), u: { light: 1, ...held } });
    }
    assert.equal(g.probe().flow, f0, 'the scene\'s time held (mute): the swell stands');
    assert.equal(d.probe().flow, f1, 'the scene\'s time held (mute): the glyphs stand');
  }
  // the ring fades and dies
  const old = read(1, { steps: Math.ceil(GRID.pulseLife * 30) + 5 });
  assert.equal(old.pulse.w, 0, 'a ring ends');
  // a journey's state reaches the look: the dissolve in the second half, none before
  const ctx = fakeCtx();
  const g = walk(createGrid(), ctx, 7);
  g.update(ctx, frame({ vj: { level: 1, journey: { kind: 'dissolve', k: 0.3, reverse: false } } }));
  assert.equal(g.probe().mix, 0);
  g.update(ctx, frame({ vj: { level: 1, journey: { kind: 'dissolve', k: 0.7, reverse: false } } }));
  assert.ok(g.probe().mix > 0.2 && g.probe().mix < 1);
  g.update(ctx, frame());
  assert.equal(g.probe().mix, 1, 'a still shows the finished grid');
  const c2 = fakeCtx();
  const d = walk(createData(), c2, 7);
  d.update(c2, frame({ vj: { level: 1, journey: { kind: 'glyph-rise', k: 0.3, reverse: false } } }));
  assert.equal(d.probe().rise, 0);
  d.update(c2, frame());
  assert.equal(d.probe().rise, 1);
});

ok('the_columns_are_one_instanced_draw_gated_by_wfx_and_freed_with_the_world', () => {
  const ctx = fakeCtx();
  const d = walk(createData(), ctx, 7);
  assert.equal(ctx.scene.children.length, 1, 'one draw of the columns');
  const mesh = ctx.scene.children[0];
  assert.equal(mesh.count, 0, 'none until the first frame says wfx');
  d.update(ctx, frame());
  assert.equal(mesh.count, COLUMNS.count);
  let freed = 0;
  mesh.geometry.addEventListener('dispose', () => freed++);
  mesh.material.addEventListener('dispose', () => freed++);
  d.dispose(ctx);
  assert.equal(ctx.scene.children.length, 0);
  assert.equal(freed, 2, 'geometry and material disposed');
  // wfx shed: the body is there (the hooks), the columns are not
  const ctx2 = fakeCtx();
  const d2 = walk(createData(), ctx2, 7);
  d2.update(ctx2, frame({ wfx: false }));
  assert.equal(ctx2.scene.children[0].count, 0);
  assert.equal(ctx2.scene.children[0].visible, false, 'a shed mesh is out of the draw, not drawn with no instances');
  assert.equal(ctx.scene.children.length, 0);
  assert.notEqual(ctx2.world.colour, IDENTITY, 'the land\'s glyphs do not depend on wfx');
  d2.update(ctx2, frame({ wfx: true }));
  assert.equal(ctx2.scene.children[0].count, 0, 'wfx is read once a visit');
});

ok('the_columns_stand_ahead_off_the_flight_line_and_recycle_out_of_sight', () => {
  const out = {};
  for (let s = 0; s < 40; s += 3) {
    const look = dataOf(s);
    const line = dataLine(look);
    for (let camZ = -3000; camZ < 3000; camZ += 37.3) {
      for (let i = 0; i < COLUMNS.count; i++) {
        columnSlot(look, i, camZ, out);
        assert.ok(out.z <= camZ + 1e-9 && out.z > camZ - COLUMNS.range - 1e-9, `ahead of the camera: ${out.z} for ${camZ}`);
        assert.ok(Math.abs(out.x - line.flightX(out.z)) >= COLUMNS.lane - 1e-9, 'off the flight line');
        assert.ok(Math.abs(out.x - line.flightX(out.z)) <= COLUMNS.lane + COLUMNS.spread + 1e-9);
        assert.ok(out.h >= 16 && out.w >= 1.6 && out.y >= 1);
      }
    }
    // a column only moves when it recycles, and then at the far end of its range
    for (let i = 0; i < COLUMNS.count; i++) {
      let prev = columnSlot(look, i, 0, {}).z;
      for (let camZ = -1; camZ > -1500; camZ -= 1) {
        const z = columnSlot(look, i, camZ, {}).z;
        if (z !== prev) assert.ok(prev - z <= 0 || Math.abs(z - prev) > COLUMNS.range - 2, 'a jump is a recycle');
        if (z > prev) assert.ok(camZ - z > COLUMNS.range - 2, `recycled at ${camZ - z} ahead, in the fog`);
        prev = z;
      }
    }
  }
  for (let i = -40; i < 40; i += 3) for (let k = -9; k < 9; k++) assert.equal(latticeHash(i, k), landHash(i, k), 'the land\'s hash, bit for bit');
});

ok('the_marks_atlas_is_reused_and_no_second_atlas_is_made', () => {
  const ctx = fakeCtx();
  const seen = [];
  const spy = { ...S, texture: (tex, ...rest) => { seen.push(tex); return S.texture(tex, ...rest); } };
  ctx.S = spy;
  const d = walk(createData(), ctx, 7);
  ctx.world.vertex(S.vec3(1, 2, 3));
  ctx.world.colour(S.vec4(0.1, 0.1, 0.1, 1));
  assert.ok(seen.length >= 2, 'the land and the columns sample an atlas');
  for (const t of seen) assert.equal(t, ctx.atlas, 'the marks layer\'s texture, not one of its own');
  d.dispose(ctx);
  for (const f of ['data.js', 'grid.js']) {
    const text = src(f);
    assert.ok(!/DataTexture|createElement\(|getContext\(|CanvasTexture/.test(text), `${f} makes no atlas`);
  }
  assert.equal(ATLAS.cols * ATLAS.rows >= CHARS.length, true);
});

ok('a_glyph_stands_up_for_a_camera_looking_toward_minus_z', () => {
  const { rows, cols } = ATLAS;
  // character 0 sits in the top row of the canvas, which is the top of the texture (v near 1); its top edge
  // (up = 1) is higher than its bottom (up = 0) by one cell, and a later row is lower
  const [u0, vBottom] = cellUV(0, 0, 0);
  const [, vTop] = cellUV(0, 0, 1);
  assert.equal(u0, 0);
  assert.ok(Math.abs(vTop - vBottom - 1 / rows) < 1e-12 && vTop > vBottom, 'up is toward the top of the cell');
  assert.ok(Math.abs(vTop - 1) < 1e-12, 'row 0 is the texture\'s top row');
  assert.ok(cellUV(cols, 0, 0)[1] < vBottom, 'the next row is below it');
  assert.equal(cellUV(1, 0, 0)[0], 1 / cols);
});

ok('the_words_are_known_and_force_a_style', () => {
  assert.ok(isGridWord('grid:triangle') && !isGridWord('grid:round'));
  assert.ok(isDataWord('data:ledger') && !isDataWord('data:rainbow'));
  assert.equal(askedGrid('?theme=voidgarden&vg-debug=world:grid,grid:nodes'), 'nodes');
  assert.equal(askedData('?vg-debug=data:static'), 'static');
  assert.equal(askedGrid('?vg-debug=world:grid'), null);
  assert.deepEqual(debugOf('?vg-debug=world:grid,grid:diamond,data:rain').unknown, []);
  assert.deepEqual(debugOf('?vg-debug=grid:round').unknown, ['grid:round']);
  const old = globalThis.location;
  globalThis.location = { search: '?vg-debug=grid:diamond,data:ledger' };
  try {
    for (const seed of [1, 2, 3, 4, 5]) {
      const ctx = fakeCtx();
      const g = walk(createGrid(), ctx, seed);
      assert.equal(g.flight().flightX(-10), gridLine({ ...gridOf(seed), style: 'diamond' }).flightX(-10));
      const dd = walk(createData(), fakeCtx(), seed);
      assert.ok(dd);
    }
  } finally {
    globalThis.location = old;
  }
});

ok('nothing_in_a_step_allocates_and_nothing_drawn_is_random', () => {
  const body = (text, head) => {
    const at = text.indexOf(head);
    assert.ok(at > 0, head);
    let depth = 0;
    let started = false;
    for (let i = text.indexOf('{', at); i < text.length; i++) {
      if (text[i] === '{') { depth++; started = true; }
      if (text[i] === '}') depth--;
      if (started && depth === 0) return text.slice(at, i + 1);
    }
    return '';
  };
  for (const f of ['grid.js', 'data.js']) {
    const text = src(f);
    const step = body(text, '    update(ctx, frame) {');
    assert.ok(step.length > 100);
    assert.ok(!/\bnew\b|=>|[=(,]\s*\[|[=(,]\s*\{|function\b/.test(step), `${f}: the step allocates:\n${step}`);
    assert.ok(!/Math\.random|Date\.now|performance\.now/.test(text), `${f}: nothing random or timed`);
  }
  // the proof of the scan: an escaping literal is caught
  assert.ok(/[=(,]\s*\{/.test('x = { a: 1 }') && /\bnew\b/.test('new Float32Array(3)'));
});

ok('a_world_is_a_pure_function_of_its_seed', () => {
  for (const make of [createGrid, createData]) {
    const a = fakeCtx();
    const b = fakeCtx();
    const ma = walk(make(), a, 5);
    const mb = walk(make(), b, 5);
    const x = [-100, -30, 0].map((z) => ma.flight(a.terrain).flightX(z));
    const y = [-100, -30, 0].map((z) => mb.flight(b.terrain).flightX(z));
    assert.deepEqual(x, y);
    const other = walk(make(), fakeCtx(), 6);
    assert.notDeepEqual(x, [-100, -30, 0].map((z) => other.flight({}).flightX(z)));
  }
});

console.log(`${n} ok`);
