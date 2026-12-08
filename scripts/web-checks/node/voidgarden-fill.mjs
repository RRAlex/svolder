/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's fill seam (themes/voidgarden/worlds/fill.js, fill-kit.js, worlds/index.js's fill hooks,
// debug.js's fill words): the schedule of surfaces and the placer of set pieces are pure and seeded; the kit builds a
// world's fill when the world is picked, makes it ahead beside the world on show, hands it over at a take without
// building again, and frees a dropped one without touching the live build or what the live build shares.
// Run: node voidgarden-fill.mjs [part of a case's name].
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  BAR_Z, BLEND, CELL, CLEAR, densityOf, fillCell, runAt, fillOf, pieceWord, placePieces, registerFill, surfaceAt, surfaceNames, surfaceWord,
} from '../../../bins/svolderd/web/themes/voidgarden/worlds/fill.js';
import { CUT_AHEAD, CUT_SPEED, LINGER_FRAMES, SLOTS, createFillKit } from '../../../bins/svolderd/web/themes/voidgarden/worlds/fill-kit.js';
import { debugOf } from '../../../bins/svolderd/web/themes/voidgarden/debug.js';
import { createWorldRuntime, moduleOf } from '../../../bins/svolderd/web/themes/voidgarden/worlds/index.js';

let n = 0;
const only = process.argv[2];
const ok = (name, fn) => {
  if (only && !name.includes(only)) return;
  fn();
  n++;
  console.log('ok', name);
};
const okLater = async (name, fn) => {
  if (only && !name.includes(only)) return;
  await fn();
  n++;
  console.log('ok', name);
};

const SRC = '../../../bins/svolderd/web/themes/voidgarden/worlds/';
const read = (f) => readFileSync(new URL(SRC + f, import.meta.url), 'utf8');

const piece = (extra = {}) => ({
  geometry: () => ({ dispose() {} }), material: () => ({ dispose() {} }), weight: 1, radius: 1, size: [1, 2], ...extra,
});
const surfaces = (names) => Object.fromEntries(names.map((k) => [k, () => 0]));

registerFill('s4', { surfaces: surfaces(['a', 'b', 'c', 'd']) });
registerFill('s2', { surfaces: surfaces(['a', 'b']) });
registerFill('s1', { surfaces: surfaces(['a']) });
registerFill('p2', { pieces: { big: piece({ radius: 3, size: [2, 5], arc: [0, Math.PI] }), small: piece({ weight: 2 }), hidden: piece({ debugOnly: true }) } });

const sample = (world, seed, bar, section = 0) => surfaceAt(seed, world, bar * BAR_Z, section, { a: 0, b: 0, mix: 0 });

// ---------------------------------------------------------------- a fake scene to run the kit and the runtime against

class Obj {
  constructor() { this.children = []; this.parent = null; this.name = ''; this.visible = true; }
  add(o) { o.parent?.remove(o); o.parent = this; this.children.push(o); }
  remove(o) { this.children = this.children.filter((c) => c !== o); if (o.parent === this) o.parent = null; }
  traverse(f) { f(this); this.children.forEach((c) => c.traverse(f)); }
}
const counts = { geometry: {}, material: {}, mesh: {}, life: {}, lifeGeometry: {}, lifeMaterial: {} };
const bump = (kind, owner) => { counts[kind][owner] = (counts[kind][owner] ?? 0) + 1; };
let builds = 0;
const T = {
  Scene: class extends Obj {},
  Group: class extends Obj {},
  InstancedMesh: class extends Obj {
    constructor(geometry, material, max) {
      super();
      this.isInstancedMesh = true;
      this.frustumCulled = true;
      this.geometry = geometry;
      this.material = material;
      this.count = 0;
      this.instanceMatrix = { array: new Float32Array(max * 16), needsUpdate: false };
      this.dispose = () => bump('mesh', geometry.owner);
    }
  },
};
let lifeLog = [];

/** A fake world `name` whose fill counts what it builds and frees by owner (the build's own number). */
function world(name, { shared = null } = {}) {
  const spec = {
    surfaces: surfaces(['a', 'b', 'c']),
    pieces: {
      cube: {
        geometry: () => { builds++; const owner = builds; return { owner, dispose() { bump('geometry', owner); } }; },
        material: () => { const owner = builds; return { owner, map: shared, dispose() { bump('material', owner); } }; },
        weight: 1, radius: 1, size: [1, 2], reach: [0, 4],
      },
    },
    life: [() => {
      const owner = builds;
      return {
        name: 'racer',
        // makes its objects under the kit's root and sets no hook: the build may run on a scratch stage
        build(c, seed, kit) {
          lifeLog.push(['build', c]);
          const mesh = new T.InstancedMesh({ owner, dispose() { bump('lifeGeometry', owner); } }, { dispose() { bump('lifeMaterial', owner); } }, 1);
          kit.root.add(mesh);
        },
        attach(c) { lifeLog.push(['attach', c]); c.world.tint = 'on'; },
        update(c, frame, kit) { lifeLog.push(['update', c, kit.view.names.length]); },
        dispose(c) { lifeLog.push(['dispose', c, owner]); bump('life', owner); delete c.world.tint; },
      };
    }],
  };
  registerFill(name, spec);
  const mod = {
    name, off: [], fill: spec, flight: () => null, build() {}, update() {}, dispose() {},
  };
  const gate = {};
  const pending = new Promise((resolve) => { gate.open = resolve; });
  const log = [];
  const scene = new T.Scene();
  const land = { applyWorld() {}, warmWorld() { return []; }, releaseWorld() {} };
  const chain = { applyWorld() {}, warmWorld() { return Promise.resolve(); }, releaseWorld() {} };
  const gpu = { compile: (sc) => { log.push(['compile', sc.children.map((c) => c.name)]); return pending; } };
  const ctx = {
    T, S: null, fill: null, terrain: { riverX: () => 0, height: () => 0, flightX: () => 0 }, land, chain, scene, gpu, camera: {},
  };
  ctx.fill = createFillKit(ctx);
  return { ctx, mod, gate, log, scene };
}
const frame = ({ loud = 0.5, energy = 0.5, z = 0, sections = 0, dt = 0.016 } = {}) => ({
  budget: { wfx: true }, cam: { x: 0, y: 3, z }, u: { loud }, director: { groove: { energy }, sections }, dt,
});
const reset = () => { builds = 0; lifeLog = []; for (const k of Object.keys(counts)) counts[k] = {}; };
const settle = () => new Promise((resolve) => { setImmediate(resolve); });
const rtOf = (w, extra = {}) => {
  const rt = createWorldRuntime(w.ctx, { ground: moduleOf('ground'), [w.mod.name]: w.mod, ...extra });
  rt.select('ground');
  rt.build(1);
  return rt;
};

// ---------------------------------------------------------------- the schedule

ok('the_schedule_never_holds_one_surface_for_a_visit', () => {
  for (const world of ['s4', 's2']) {
    for (let seed = 0; seed < 300; seed++) {
      for (let block = 0; block < 20; block++) {
        const seen = new Set();
        // the centre of each bar of the block (away from the blends)
        for (let bar = 0; bar < 12; bar++) seen.add(sample(world, seed, block * 12 + bar + 0.5).a);
        assert.ok(seen.size >= 2, `${world} seed ${seed} block ${block}: ${[...seen]}`);
      }
      const visit = new Set();
      for (let bar = 0; bar < 60; bar++) visit.add(sample(world, seed, bar + 0.5).a);
      if (world === 's4') assert.ok(visit.size >= 3, `s4 seed ${seed} over 60 bars shows ${visit.size}`);
    }
  }
});

ok('runs_last_two_to_six_bars_and_blend_continuously_over_the_blend_length', () => {
  let changes = 0;
  for (let seed = 0; seed < 60; seed++) {
    let prev = null;
    let lastChange = null;
    for (let z = 0; z < 24 * 12 * BAR_Z; z += 0.5) {
      const s = surfaceAt(seed, 's4', z, 0, { a: 0, b: 0, mix: 0 });
      if (s.mix > 0) assert.notEqual(s.a, s.b, 'a blend is between two different surfaces');
      assert.ok(s.mix >= 0 && s.mix <= 1);
      if (prev && prev.a !== s.a) {
        // the boundary: the blend had reached its end, and `a` takes what it was blending to
        assert.equal(prev.b, s.a, 'a flips to the surface it was blending to');
        assert.ok(prev.mix > 0.97, `blend ends at the flip (${prev.mix})`);
        if (lastChange !== null) assert.ok(z - lastChange >= 2 * BAR_Z - BLEND - 1, `a run of ${(z - lastChange) / BAR_Z} bars`);
        lastChange = z;
        changes++;
      }
      prev = { a: s.a, b: s.b, mix: s.mix };
    }
  }
  assert.ok(changes > 100);
  // the blend is as long as BLEND: from the first mix above 0 to the flip
  let first = null;
  let flip = null;
  let was = surfaceAt(3, 's4', 0, 0, { a: 0, b: 0, mix: 0 });
  for (let z = 1; z < 8 * 12 * BAR_Z && flip === null; z += 0.25) {
    const s = surfaceAt(3, 's4', z, 0, { a: 0, b: 0, mix: 0 });
    if (s.mix > 0 && first === null) first = z;
    if (s.a !== was.a) flip = z;
    was = s;
  }
  assert.ok(Math.abs(flip - first - BLEND) < 1, `the blend is BLEND units long: ${flip - first}`);
});

ok('the_schedule_is_pure_the_same_either_way_along_the_flight_and_a_section_salts_it', () => {
  for (let seed = 0; seed < 30; seed++) {
    for (let z = 0; z < 6000; z += 37) {
      const p = surfaceAt(seed, 's4', z, 3, { a: 0, b: 0, mix: 0 });
      const m = surfaceAt(seed, 's4', -z, 3, { a: 0, b: 0, mix: 0 });
      assert.deepEqual(p, m);
      assert.deepEqual(p, surfaceAt(seed, 's4', z, (b) => (b >= 0 ? 3 : 0), { a: 0, b: 0, mix: 0 }), 'a function of the block that gives the number gives the same');
    }
  }
  let differs = 0;
  for (let seed = 0; seed < 40; seed++) {
    for (let bar = 0; bar < 36; bar++) if (sample('s4', seed, bar + 0.5, 0).a !== sample('s4', seed, bar + 0.5, 1).a) differs++;
  }
  assert.ok(differs > 100, 'a new section re-rolls the order');
  assert.deepEqual(surfaceAt(1, 'nobody', 100, 0), { a: 0, b: 0, mix: 0 }, 'a world with no fill has no schedule');
  for (let z = 0; z < 5000; z += 91) assert.deepEqual(surfaceAt(5, 's1', z, 0), { a: 0, b: 0, mix: 0 }, 'one surface is held, by necessity');
});

// ---------------------------------------------------------------- the placer

ok('pieces_keep_clearance_from_the_flight_line_and_stay_in_their_cell_and_arc', () => {
  let seen = 0;
  const kinds = new Set();
  for (let seed = 0; seed < 80; seed++) {
    for (const density of [0, 0.3, 0.6, 1]) {
      for (const p of placePieces(seed, 'p2', -3000, 3000, density)) {
        seen++;
        kinds.add(p.kind);
        const spec = fillOf('p2').pieces[p.kind];
        assert.ok(Math.hypot(p.x, p.y) >= CLEAR + spec.radius * p.scale - 1e-9, `${p.kind} at ${p.x}, ${p.y} scale ${p.scale}`);
        assert.ok(p.scale >= spec.size[0] && p.scale <= spec.size[1]);
        assert.ok(p.z >= Math.floor(p.z / CELL) * CELL + 0.1 * CELL && p.z <= Math.floor(p.z / CELL) * CELL + 0.9 * CELL);
        if (p.kind === 'big') assert.ok(p.y >= -1e-9, 'an arc keeps a piece on its side');
        assert.notEqual(p.kind, 'hidden', 'a debug-only piece is never placed unasked');
      }
    }
  }
  assert.ok(seen > 1000);
  assert.deepEqual([...kinds].sort(), ['big', 'small']);
});

ok('the_placer_does_not_depend_on_the_window_asked_for_and_is_pure', () => {
  for (let seed = 0; seed < 20; seed++) {
    const whole = placePieces(seed, 'p2', -2400, 2400, 0.6);
    const left = placePieces(seed, 'p2', -2400, -1, 0.6);
    const right = placePieces(seed, 'p2', 0, 2400, 0.6);
    const key = (p) => `${p.kind}:${p.z.toFixed(4)}`;
    const merged = new Map([...left, ...right].map((p) => [key(p), p]));
    assert.deepEqual([...merged.keys()].sort(), whole.map(key).sort());
    assert.deepEqual(placePieces(seed, 'p2', -2400, 2400, 0.6), whole);
  }
  assert.deepEqual(placePieces(1, 'nobody', 0, 1000, 1), [], 'a world with no fill has no pieces');
});

ok('one_piece_every_few_seconds_at_mid_density', () => {
  // the flight runs about 16 units a second: a cell is 3 s of it
  let count = 0;
  for (let seed = 0; seed < 100; seed++) count += placePieces(seed, 'p2', 0, 4800, 0.5).length;
  const perSecond = count / 100 / (4800 / 16);
  assert.ok(perSecond > 1 / 8 && perSecond < 1 / 2, `a piece every ${(1 / perSecond).toFixed(1)} s`);
});

ok('density_follows_the_feed_through_the_odds_and_through_the_kit', () => {
  assert.ok(densityOf(0.9, 0.9) > densityOf(0.1, 0.1) + 0.4);
  assert.ok(densityOf(0.6, 0.3) < densityOf(0.8, 0.3) && densityOf(0.6, 0.3) < densityOf(0.6, 0.6));
  assert.ok(densityOf(5, 5) <= 1 && densityOf(-1, -1) >= 0);
  const count = (d) => { let c = 0; for (let s = 0; s < 60; s++) c += placePieces(s, 'p2', 0, 4800, d).length; return c; };
  assert.ok(count(0.9) > count(0.2) * 1.5, `${count(0.9)} against ${count(0.2)}`);
  // the kit reads the feed: loud music fills the window, a quiet one thins it
  const filled = (loud, energy) => {
    let total = 0;
    for (let seed = 0; seed < 30; seed++) {
      const { ctx, mod } = world('p2');
      ctx.fill.build(mod, seed);
      ctx.fill.update(frame({ loud, energy, z: seed * 700 }));
      total += ctx.fill.live.meshes.reduce((a, m) => a + m.count, 0);
    }
    return total;
  };
  assert.ok(filled(0.95, 0.9) > filled(0.02, 0.05) * 1.4, `${filled(0.95, 0.9)} against ${filled(0.02, 0.05)}`);
});

// ---------------------------------------------------------------- the kit

ok('the_kit_draws_one_instanced_mesh_per_kind_sized_once_and_a_still_is_the_same_twice', () => {
  reset();
  const run = () => {
    const { ctx, mod } = world('k1');
    ctx.fill.build(mod, 9);
    const live = ctx.fill.live;
    ctx.fill.update(frame({ z: -1500 }));
    return { ctx, live, matrices: live.meshes.map((m) => [m.count, Array.from(m.instanceMatrix.array)]) };
  };
  const a = run();
  const b = run();
  assert.equal(a.live.meshes.length, 1, 'one draw for the one kind');
  assert.ok(a.live.meshes[0].count > 0 && a.live.meshes[0].count <= SLOTS);
  assert.equal(a.live.meshes[0].instanceMatrix.array.length, SLOTS * 16, 'the pool is sized at build');
  assert.deepEqual(a.matrices, b.matrices, 'same seed, same frame: the same pieces');
  assert.ok(a.ctx.scene.children.includes(a.live.root), 'the root is in the live scene');
});

ok('a_world_with_no_fill_or_only_debug_only_pieces_draws_nothing', () => {
  reset();
  const w = world('k2');
  const noFill = { ...w.mod, name: 'nofill', fill: null };
  w.ctx.fill = createFillKit(w.ctx);
  w.ctx.fill.build(noFill, 1);
  assert.equal(w.ctx.fill.live, null);
  assert.equal(w.ctx.scene.children.length, 0);
  registerFill('k2b', { surfaces: surfaces(['a']), pieces: { only: piece({ debugOnly: true }) }, life: [] });
  w.ctx.fill.build({ ...w.mod, name: 'k2b', fill: fillOf('k2b') }, 1);
  w.ctx.fill.update(frame());
  assert.equal(w.ctx.fill.live.meshes.length, 0, 'a debug-only kind gets no mesh unless forced');
  assert.equal(w.ctx.fill.live.root.children.length, 0);
});

/** Frames of a flight along -z at `v` units a second for `seconds`, `dt` apart, through the kit (`sections` of t). */
function fly(kit, { v, seconds, dt = 0.1, sections = () => 0, onFrame }) {
  for (let t = 0; t < seconds; t += dt) {
    kit.update(frame({ z: -v * t, dt, sections: sections(t) }));
    onFrame?.(t);
  }
}

/** Like `fly`, with the microtasks let through every second (a compile of the pair on the land ends). */
async function flyAsync(kit, { v, seconds, dt = 0.1, sections = () => 0, onFrame }) {
  let i = 0;
  for (let t = 0; t < seconds; t += dt) {
    kit.update(frame({ z: -v * t, dt, sections: sections(t) }));
    onFrame?.(t);
    if (++i % 10 === 0) await settle();
  }
}

/** A land with the single warmed slot of land.js: `warmWorld` frees the set it holds first, `applyWorld` takes the set made
 * for the hooks it is given and frees any other, `releaseWorld(after)` frees now or after a promise. A set freed while a
 * compile of it runs is a violation. The compiles end when the test says (`finish`). */
function slotLand(ctx) {
  let ahead = null;
  let wired = null;
  const pend = [];
  const L = {
    violations: [], takes: 0, colds: 0, warms: 0, frees: 0, get ahead() { return ahead; },
    finish() { for (const f of pend.splice(0)) f(); },
  };
  ctx.land = {
    applyWorld() {
      const colour = ctx.world.colour;
      if (colour === wired) return;
      wired = colour;
      if (ahead && ahead.colour === colour) {
        ahead = null;
        L.takes++;
      } else {
        L.colds++;
        ctx.land.releaseWorld();
      }
    },
    warmWorld(hooks) {
      ctx.land.releaseWorld();
      L.warms++;
      const set = { colour: hooks.colour, compiling: 0, freed: false };
      ahead = set;
      const mesh = new Obj();
      mesh.set = set;
      return [mesh];
    },
    releaseWorld(after) {
      if (!ahead) return;
      const set = ahead;
      ahead = null;
      const free = () => {
        if (set.compiling > 0) L.violations.push('a set freed under its compile');
        set.freed = true;
        L.frees++;
      };
      if (after) after.then(free, free);
      else free();
    },
  };
  ctx.gpu.compile = (scene) => {
    const sets = scene.children.map((m) => m.set).filter(Boolean);
    for (const set of sets) set.compiling++;
    return new Promise((resolve) => { pend.push(() => { for (const set of sets) set.compiling--; resolve(); }); });
  };
  return L;
}

/** A world `name` in a runtime whose build wires the fill's pairs the way a world does (`fillWire`), on a land with a slot. */
function wiredWorld(name, seed) {
  const w = world(name);
  const L = slotLand(w.ctx);
  const hook = (a, b) => w.ctx.fill.hookFor(`${name}:${a}:${b}`, () => ({ a, b }));
  w.mod.build = (c, builtSeed) => {
    const first = c.fill.initialPair(name, builtSeed);
    c.world.colour = hook(first.a, first.b);
    c.world.fillWire = { colour: hook };
  };
  const other = world(`${name}x`);
  const rt = createWorldRuntime(w.ctx, { ground: moduleOf('ground'), [name]: w.mod, [`${name}x`]: other.mod });
  rt.select('ground');
  rt.build(1);
  rt.select(name);
  rt.build(seed);
  L.colds = 0;
  L.takes = 0;
  L.warms = 0;
  return { w, L, rt, other, hook };
}
/** A seed whose first run has a next pair of two surfaces (the one the kit warms). */
const seedWithWarm = (name) => {
  for (let seed = 1; seed < 100; seed++) {
    const first = runAt(seed, name, 0, () => 0, { a: 0, b: 0, end: 0 });
    const next = runAt(seed, name, first.end + 1, () => 0, { a: 0, b: 0, end: 0 });
    if (next.a !== next.b && first.a !== first.b) return seed;
  }
  throw new Error('no seed');
};
/** The updates of a visit up to the quiet point the next pair's warm waits for (past the lingering frames and half a bar of
 * flight): one frame at `z0`, then five half a bar on. Returns the camera z it ends at. */
function quiet(rt, z0 = 0) {
  rt.update(frame({ z: z0 }));
  for (let i = 0; i < 5; i++) rt.update(frame({ z: z0 - BAR_Z / 2 - 1 }));
  return z0 - BAR_Z / 2 - 1;
}
/** Updates through the runtime until the kit's schedule changes its pair (or `limit` frames). */
async function pastBoundary(rt, kit, z0 = 0, limit = 1200) {
  const a0 = kit.surface.a;
  const b0 = kit.surface.b;
  let z = z0;
  for (let i = 0; i < limit && kit.surface.a === a0 && kit.surface.b === b0; i++) {
    z -= 4;
    rt.update(frame({ z, dt: 0.1 }));
  }
  return z;
}

ok('the_uniforms_follow_the_run_and_the_first_pair_is_the_visits_start', () => {
  reset();
  const { ctx, mod } = world('k3');
  ctx.S = { uniform: (v) => ({ value: v }) };
  const u = ctx.fill.uniforms();
  assert.equal(ctx.fill.uniforms(), u, 'made once');
  // a seed whose run after the next, and the one after that, are not surface 0 (a uniform starts at 0)
  const sec0 = () => 0;
  const runs = (seed) => {
    const r0 = runAt(seed, 'k3', 0, sec0, { a: 0, b: 0, end: 0 });
    const r1 = runAt(seed, 'k3', r0.end + 1, sec0, { a: 0, b: 0, end: 0 });
    const r2 = runAt(seed, 'k3', r1.end + 1, sec0, { a: 0, b: 0, end: 0 });
    return { r0, r1, r2 };
  };
  let seed = 1;
  while (runs(seed).r1.b === 0 || runs(seed).r2.b === 0 || runs(seed).r1.a === 0) seed++;
  const { r0: want, r1: after, r2: third } = runs(seed);
  const start = { ...ctx.fill.initialPair('k3', seed) };
  assert.deepEqual(start, { a: want.a, b: want.b });
  ctx.fill.build(mod, seed);
  ctx.fill.update(frame({ z: -900 }));
  assert.deepEqual([u.a.value, u.b.value], [start.a, start.b], 'the first frame of a visit is its first run, wherever the camera is');
  assert.equal(u.edge.value, want.end + 900, 'the run ends its length on from where the visit began');
  assert.ok(ctx.fill.surface.edge === u.edge.value);
  // the run after the next: its surface `c` and where the next run ends (`edge2`), written in place with the others
  assert.deepEqual([u.b.value, u.c.value], [after.a, after.b], 'the next run and the one after it');
  assert.equal(u.edge2.value, after.end + 900, 'the next run ends its length on from the first run\'s end');
  assert.deepEqual([ctx.fill.surface.c, ctx.fill.surface.edge2], [u.c.value, u.edge2.value], 'the JS record agrees');
  // a run ends at its length in distance: the pair then moves on, and the old `edge2` is the new `edge`
  ctx.fill.update(frame({ z: -900 - want.end - BLEND }));
  assert.equal(u.a.value, want.b, 'the next run is the one on show');
  assert.equal(u.edge.value, after.end + 900, 'the run on show ends where the next one did');
  assert.equal(u.b.value, after.b, 'and the one after it is the next');
  assert.equal(u.c.value, third.b, 'and the shader\'s third surface is the one after that (not left at its old value)');
  assert.equal(u.edge2.value, third.end + 900);
});

ok('a_visit_changes_in_time_at_any_speed_a_section_ends_a_run_and_a_cap_ends_a_long_one', () => {
  reset();
  registerFill('k7', { surfaces: surfaces(['a', 'b', 'c', 'd', 'e', 'f']) });
  const spec = fillOf('k7');
  const mod = { name: 'k7', fill: spec };
  // the flight's slowest and Calm speeds (units a second), a minute-long and ten-minute visit
  for (const v of [2.5, 5, 10, 22]) {
    for (let seed = 0; seed < 6; seed++) {
      const { ctx } = world('k7x');
      ctx.fill = createFillKit(ctx);
      ctx.fill.build(mod, seed);
      let last = null;
      let lastT = 0;
      let worst = 0;
      const changes = [];
      fly(ctx.fill, {
        v, seconds: 600, onFrame: (t) => {
          const { a, b } = ctx.fill.surface;
          const key = `${a}:${b}`;
          if (last !== null && key !== last) { worst = Math.max(worst, t - lastT); lastT = t; changes.push(t); }
          last = key;
        },
      });
      // a cap of 24 s, the boundary then 160 units ahead and the camera's blend to pass: no gap longer than that
      const bound = 24 + (CUT_AHEAD + BLEND) / v + 6;
      assert.ok(worst < bound, `v ${v} seed ${seed}: the pair held ${worst.toFixed(1)} s (bound ${bound.toFixed(1)})`);
      assert.ok(changes.length >= 600 / bound / 2, `v ${v} seed ${seed}: ${changes.length} changes in ten minutes`);
    }
  }
  // a section change sends the boundary to CUT_AHEAD ahead of the camera, at CUT_SPEED a second, never in one frame
  const { ctx } = world('k7y');
  ctx.fill = createFillKit(ctx);
  ctx.fill.build(mod, 3);
  fly(ctx.fill, { v: 2.5, seconds: 1 });
  const d = 2.5 * 0.9;
  const before = ctx.fill.surface.edge - d;
  const before2 = ctx.fill.surface.edge2 - d;
  assert.ok(before > CUT_AHEAD + 20, 'a long run, to show the cut');
  ctx.fill.update(frame({ z: -d, dt: 0.1, sections: 1 }));
  const first = ctx.fill.surface.edge - d;
  assert.ok(before - first <= 10 && before - first > 0 && Math.abs(before - first - CUT_SPEED * 0.1) < 1e-9, `the boundary moved ${before - first} in the cut's frame: ${CUT_SPEED * 0.1}, at most 10`);
  assert.ok(Math.abs((before2 - (ctx.fill.surface.edge2 - d)) - (before - first)) < 1e-9, 'the next run\'s end moves with it');
  for (let i = 0; i < 100; i++) ctx.fill.update(frame({ z: -d, dt: 0.1, sections: 1 }));
  assert.ok(Math.abs(ctx.fill.surface.edge - d - CUT_AHEAD) < 1, `the boundary is ${ctx.fill.surface.edge - d} ahead`);
});

/** A wired `k9` world under a kit with a world always made ahead (`busy`), flown at 20 u/s: how far ahead of the camera the shader's
 * `edge` reads right after the pair changes (it must not jump ahead: the camera is past the old boundary). */
function crossingWhileBusy(seed, withCut) {
  registerFill('k9', { surfaces: surfaces(['a', 'b', 'c', 'd']) });
  const w = world('k9w');
  const mod = { name: 'k9', fill: fillOf('k9') };
  w.ctx.S = { uniform: (v) => ({ value: v }) };
  const u = w.ctx.fill.uniforms();
  w.ctx.world = { colour: null, vertex: null, post: null };
  w.ctx.world.fillWire = { colour: (a, b) => w.ctx.fill.hookFor(`k9:${a}:${b}`, () => ({ a, b })) };
  w.ctx.gpu.compile = () => Promise.resolve();
  w.ctx.fill.build(mod, seed);
  w.ctx.fill.busy = () => true;
  const dt = 1 / 30;
  let sec = 0;
  let cut = false;
  let prevEdge = null;
  let prevA = null;
  for (let i = 0; i < 30 * 40; i++) {
    const d = 20 * i * dt;
    if (withCut && !cut && i * dt > 1 && w.ctx.fill.surface.edge - d > 200) { sec = 1; cut = true; }
    w.ctx.fill.update(frame({ z: -d, dt, sections: sec }));
    if (prevA !== null && w.ctx.fill.surface.a !== prevA) {
      return { was: prevEdge - d, now: u.edge.value - d };
    }
    prevEdge = u.edge.value;
    prevA = w.ctx.fill.surface.a;
  }
  return null;
}

ok('a_crossing_while_a_world_is_made_ahead_keeps_the_wired_walls_boundary_behind_the_camera', () => {
  reset();
  for (const withCut of [false, true]) {
    let trials = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const r = crossingWhileBusy(seed, withCut);
      if (!r) continue;
      trials++;
      assert.ok(r.now <= BLEND, `seed ${seed}${withCut ? ' after a cut' : ''}: the shader's edge was ${r.was.toFixed(1)} ahead and reads ${r.now.toFixed(1)} ahead after the crossing`);
    }
    assert.ok(trials >= 20, `enough crossings to mean it (${trials})`);
  }
});

ok('a_prepared_take_and_a_cold_build_show_the_same_first_surfaces_at_any_section', () => {
  reset();
  registerFill('m1', { surfaces: surfaces(['a', 'b', 'c', 'd', 'e', 'f']) });
  let differ = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const first = (prepared) => {
      const w = world('m1w');
      const mod = { name: 'm1', fill: fillOf('m1') };
      w.ctx.S = { uniform: (v) => ({ value: v }) };
      w.ctx.fill.uniforms();
      const stage = Object.assign(Object.create(w.ctx), { scene: new T.Scene() });
      const f = frame({ z: -50, sections: 5 });
      w.ctx.fill.build(mod, seed, prepared ? w.ctx.fill.prepare(mod, seed, f, stage) : null);
      w.ctx.fill.update(f);
      const s = w.ctx.fill.surface;
      return [s.a, s.b, s.c];
    };
    if (first(true).join() !== first(false).join()) differ++;
  }
  assert.equal(differ, 0, 'a take and a cold build agree at section 5');
});

await okLater('the_kit_wires_the_next_pair_when_the_camera_is_past_the_boundary_with_one_function_each', async () => {
  reset();
  registerFill('k8', { surfaces: surfaces(['a', 'b', 'c', 'd']) });
  const w = world('k8w');
  const mod = { name: 'k8', fill: fillOf('k8') };
  const wired = [];
  w.ctx.world = { colour: null, vertex: null, post: null };
  w.ctx.world.fillWire = { colour: (a, b) => { const hook = w.ctx.fill.hookFor(`k8:${a}:${b}`, () => ({ a, b })); wired.push(hook); return hook; } };
  let applied = 0;
  w.ctx.land.applyWorld = () => { applied++; };
  w.ctx.gpu.compile = () => Promise.resolve();
  w.ctx.fill.build(mod, 5);
  await flyAsync(w.ctx.fill, { v: 10, seconds: 200 });
  assert.ok(applied >= 4, `${applied} swaps`);
  assert.deepEqual(w.ctx.world.colour, { a: w.ctx.fill.surface.a, b: w.ctx.fill.surface.b }, 'the wall wears the pair on show');
  assert.ok(wired.length > applied, 'the next pair is wired too, to be warmed');
  // a pair met again gives the same function
  const again = w.ctx.fill.hookFor('k8:0:1', () => ({}));
  assert.equal(w.ctx.fill.hookFor('k8:0:1', () => ({ other: 1 })), again);
  for (let i = 0; i < 12; i++) w.ctx.fill.hookFor(`x${i}`, () => ({}));
  assert.notEqual(w.ctx.fill.hookFor('k8:0:1', () => ({ other: 2 })), again, 'a small table: the oldest go');
});

ok('the_debug_words_register_surfaces_and_pieces_and_an_unknown_piece_forces_nothing', () => {
  const d = debugOf('?vg-debug=world:tunnel,tunnel:carved,piece:fan');
  assert.deepEqual(d.surface, { world: 'tunnel', surface: 'carved' });
  assert.equal(d.piece, 'fan');
  assert.deepEqual(d.unknown, []);
  const bad = debugOf('?vg-debug=piece:nope,tunnel:nothing,fill:off');
  assert.equal(bad.piece, null);
  assert.equal(bad.surface, null);
  assert.equal(bad.fillOff, true);
  assert.deepEqual(bad.unknown, ['piece:nope', 'tunnel:nothing']);
  assert.deepEqual(debugOf('?vg-debug=world:tunnel,tunnel:veins').unknown, [], 'today\'s styles still count');
  assert.equal(surfaceWord('tunnel:carved').surface, 'carved');
  assert.equal(surfaceWord('tunnel:rings').surface, 'rings', 'today\'s styles are registered surfaces');
  assert.equal(pieceWord('piece:fan'), 'fan');
  assert.equal(pieceWord('piece:'), null);
  assert.equal(surfaceNames('tunnel').length, 12, 'the tunnel\'s twelve surfaces');
  assert.deepEqual(debugOf('?vg-debug=tunnel:geode').surface, { world: 'tunnel', surface: 'geode' });
});

ok('a_forced_piece_is_placed_alone_and_debug_only_pieces_need_the_word', () => {
  reset();
  globalThis.location = { search: '?vg-debug=piece:hidden' };
  try {
    const w = world('k5');
    registerFill('k5', { pieces: { shown: piece(), hidden: piece({ debugOnly: true }) } });
    const mod = { ...w.mod, name: 'k5', fill: fillOf('k5') };
    w.ctx.fill.build(mod, 2);
    w.ctx.fill.update(frame({ z: 900 }));
    assert.deepEqual(w.ctx.fill.live.names, ['hidden'], 'only the forced kind');
    assert.ok(w.ctx.fill.live.meshes[0].count >= 1, 'forcing lifts the density');
  } finally {
    delete globalThis.location;
  }
  globalThis.location = { search: '?vg-debug=fill:off' };
  try {
    const w = world('k6');
    w.ctx.fill.build(w.mod, 2);
    assert.equal(w.ctx.fill.live, null, 'fill:off builds nothing');
  } finally {
    delete globalThis.location;
  }
});

// ---------------------------------------------------------------- the runtime builds the fill beside the world

const WF = frame({ z: 0 });

ok('the_world_runtime_s_record_has_the_kit_and_prepare_reaches_it_with_the_stage', () => {
  reset();
  const w = world('r1');
  const rt = rtOf(w);
  assert.equal(typeof w.ctx.fill.prepare, 'function', 'the record the runtime reads has prepare');
  const calls = [];
  const real = w.ctx.fill.prepare;
  w.ctx.fill.prepare = (module, seed, f, stage) => { calls.push([module.name, seed, stage !== w.ctx, stage.scene !== w.scene]); return real(module, seed, f, stage); };
  rt.prepare('r1', 7, WF);
  assert.deepEqual(calls, [['r1', 7, true, true]], 'called once, with a scratch stage and its own scene');
  assert.deepEqual(w.log, [['compile', ['fill']]], 'the compile sees the fill root');
  assert.equal(w.scene.children.length, 0, 'nothing in the live scene');
  assert.equal(builds, 1, 'one build, on the stage');
  // the ground has no fill: nothing made for it
  calls.length = 0;
  w.log.length = 0;
  rt.prepare('ground', 8, WF);
  assert.deepEqual(calls.map((c) => c[0]), ['ground'], 'asked, and answers with nothing');
  assert.deepEqual(w.log, [['compile', []]], 'the compile (the ground of another seed is made ahead) sees no fill root');
  assert.equal(builds, 1, 'no second build');
});

await okLater('a_take_adopts_the_fill_made_ahead_and_builds_nothing', async () => {
  reset();
  const w = world('r2');
  const rt = rtOf(w);
  // made ahead for a quiet moment of the world on show
  rt.prepare('r2', 7, frame({ loud: 0.02, energy: 0.02 }));
  const prepared = builds;
  const root = w.log.length && w.ctx.fill.live === null;
  assert.ok(root);
  w.gate.open();
  await settle();
  rt.select('r2');
  rt.build(7);
  assert.equal(builds, prepared, 'builds at the take: 0');
  assert.equal(w.scene.children.length, 1, 'the prepared root is the live one');
  assert.equal(w.ctx.fill.live.root, w.scene.children[0]);
  assert.deepEqual(counts.geometry, {}, 'nothing freed at the take');
  for (let i = 0; i < 6; i++) rt.update(frame({ z: 0 }));
  assert.deepEqual([counts.geometry, counts.material, counts.mesh, counts.life], [{}, {}, {}, {}], 'nor within the lingering updates');
  assert.ok(w.ctx.fill.live.meshes[0].count > 0, 'it draws');
  // the window it was made with is placed again for the live camera: the picture a fresh build gives
  rt.update(frame({ z: 0 }));
  const fresh = world('r2');
  fresh.ctx.fill.build(fresh.mod, 7);
  fresh.ctx.fill.update(frame({ z: 0 }));
  const mat = (kit) => kit.live.meshes.map((m) => [m.count, Array.from(m.instanceMatrix.array.subarray(0, m.count * 16))]);
  assert.deepEqual(mat(w.ctx.fill), mat(fresh.ctx.fill), 'an adopted fill draws what a fresh build draws');
  // leaving the world frees it, once, at once
  rt.select('ground');
  assert.deepEqual(counts.geometry, { 1: 1 });
  assert.deepEqual(counts.mesh, { 1: 2 }, 'the piece mesh and the life\'s');
  assert.deepEqual([counts.lifeGeometry, counts.lifeMaterial], [{ 1: 1 }, { 1: 1 }], 'what a life put under the root is freed by the kit');
  assert.deepEqual(counts.life, { 1: 1 });
  assert.equal(w.scene.children.length, 0);
});

await okLater('a_take_of_another_seed_builds_its_own_and_frees_the_made_ahead_one_late', async () => {
  reset();
  const w = world('r3');
  const rt = rtOf(w);
  rt.prepare('r3', 7, WF);
  rt.select('r3');
  rt.build(8);
  assert.equal(builds, 2, 'the live build is a new one');
  assert.equal(w.ctx.fill.live.seed, 8);
  assert.deepEqual(counts.geometry, {}, 'the prepared build is not freed while its compile runs');
  w.gate.open();
  await settle();
  assert.deepEqual([counts.geometry[1], counts.mesh[1], counts.geometry[2]], [1, 2, undefined], 'then only it is freed');
});

await okLater('a_dropped_prepare_frees_only_its_own_build_never_the_live_one_or_what_the_builds_share', async () => {
  reset();
  const shared = { disposed: 0, dispose() { this.disposed++; } };
  const w = world('r4', { shared });
  const other = world('r4b', { shared });
  const rt = rtOf(w, { r4b: other.mod });
  rt.select('r4');
  rt.build(5);
  const live = w.ctx.fill.live;
  assert.equal(builds, 1);
  rt.update(frame({ z: 300 }));
  // the next world visit is prepared on the stage (a world with a fill of its own, sharing a texture), then dropped
  rt.prepare('r4b', 6, WF);
  assert.equal(builds, 2);
  rt.prepare(null);
  const lifeDisposed = lifeLog.filter((e) => e[0] === 'dispose');
  assert.equal(lifeDisposed.length, 1);
  assert.notEqual(lifeDisposed[0][1], w.ctx, 'the life of the dropped build was freed on its stage, not the live context');
  assert.equal(lifeDisposed[0][2], 2, 'and it was the second build');
  assert.deepEqual([counts.geometry, counts.lifeGeometry], [{}, {}], 'its geometry, and its life\'s, wait for the compile');
  w.gate.open();
  await settle();
  assert.deepEqual(counts.geometry, { 2: 1 });
  assert.deepEqual(counts.material, { 2: 1 });
  assert.deepEqual(counts.mesh, { 2: 2 });
  assert.deepEqual([counts.lifeGeometry, counts.lifeMaterial], [{ 2: 1 }, { 2: 1 }], 'the life\'s meshes are freed late with the others, never at drop time');
  assert.equal(shared.disposed, 0, 'a texture the builds share is never the kit\'s to free');
  assert.equal(counts.geometry[1], undefined, 'the live build kept all of its own');
  assert.equal(counts.life[1], undefined);
  assert.equal(w.ctx.fill.live, live, 'still the live one');
  rt.update(frame({ z: 600 }));
  assert.ok(live.meshes[0].parent === live.root && live.root.parent === w.scene, 'still in the live scene, still drawing');
});

await okLater('a_drop_in_the_same_call_as_a_take_of_the_same_seed_frees_nothing_of_the_live_build', async () => {
  reset();
  const w = world('r5');
  const rt = rtOf(w);
  rt.prepare('r5', 7, WF);
  rt.select('r5');
  rt.build(7);
  rt.prepare(null);
  w.gate.open();
  await settle();
  for (let i = 0; i < 6; i++) rt.update(frame({ z: 0 }));
  assert.deepEqual([counts.geometry, counts.material, counts.mesh, counts.life], [{}, {}, {}, {}]);
});

await okLater('a_life_s_hooks_are_the_same_made_ahead_and_taken_as_built_cold_and_come_after_the_world_s_build', async () => {
  const run = async (ahead) => {
    reset();
    const w = world('c1');
    w.mod.build = (c) => { c.world.tint = 'world'; lifeLog.push(['world-build']); };
    const rt = rtOf(w);
    if (ahead) {
      rt.prepare('c1', 7, WF);
      w.gate.open();
      await settle();
    }
    lifeLog.length = 0;
    rt.select('c1');
    rt.build(7);
    rt.update(frame({ z: 0 }));
    const trace = lifeLog.map((e) => (e[1] === w.ctx ? [e[0], 'live'] : [e[0], e[1] ? 'stage' : 'none']));
    return { tint: w.ctx.world.tint, trace, builds };
  };
  const cold = await run(false);
  const taken = await run(true);
  assert.equal(taken.tint, 'on', 'the life set its hook on the live context');
  assert.equal(cold.tint, 'on', 'after the world\'s own build set its own');
  assert.deepEqual(taken.trace.filter((e) => e[0] !== 'build'), cold.trace.filter((e) => e[0] !== 'build'), 'the same trace made ahead and cold (a build only runs when it is not taken)');
  assert.deepEqual(taken.trace.filter((e) => e[0] === 'attach'), [['attach', 'live']]);
  assert.ok(!taken.trace.some((e) => e[0] === 'build'), 'a take builds no life');
  assert.deepEqual(cold.trace.map((e) => e[0]), ['build', 'world-build', 'attach', 'update'], 'cold: the kit builds, then the world, then attaches');
});

await okLater('a_resource_the_live_build_also_holds_is_never_freed_by_a_dropped_prepare', async () => {
  reset();
  const cached = { dispose() { bump('geometry', 'cached'); } };
  const w = world('m3');
  const spec = fillOf('m3');
  spec.pieces.cube.geometry = () => cached;
  const other = world('m3b');
  other.mod.fill.pieces.cube.geometry = () => cached;
  const rt = rtOf(w, { m3b: other.mod });
  rt.select('m3');
  rt.build(5);
  rt.prepare('m3b', 6, WF);
  rt.prepare(null);
  w.gate.open();
  other.gate.open();
  await settle();
  assert.equal(counts.geometry.cached, undefined, 'the cached geometry the live build draws with is not freed');
});

ok('piece_options_place_around_spin_anchor_extras_and_a_window_biased_ahead', () => {
  reset();
  const base = piece({ radius: 1, size: [1, 1] });
  registerFill('i4', {
    pieces: {
      gate: { ...base, place: 'around', spin: false, weight: 1 },
      pillar: { ...base, anchor: 'floor', weight: 1 },
      fan: { ...base, extras: true, anchor: 'line', weight: 1 },
    },
  });
  for (let seed = 0; seed < 20; seed++) {
    for (const p of placePieces(seed, 'i4', -2000, 2000, 1)) {
      if (p.kind === 'gate') assert.deepEqual([p.x, p.y, p.rot], [0, 0, 0], 'on the line, facing the flight');
      else assert.ok(Math.hypot(p.x, p.y) >= CLEAR);
    }
  }
  const w = world('i4w');
  w.ctx.terrain = { flightX: () => 3, flightY: () => 2, floorAt: () => -40, roamY: 1 };
  const mod = { name: 'i4', fill: fillOf('i4') };
  // a seed whose window holds all three kinds
  let seed = 0;
  for (; seed < 200; seed++) {
    const kinds = new Set(placePieces(seed, 'i4', -384, 96, 0.675).map((p) => p.kind));
    if (kinds.size === 3) break;
  }
  w.ctx.fill.build(mod, seed);
  const kit = w.ctx.fill;
  kit.update(frame({ z: 0 }));
  const view = kit.live.kit.view;
  assert.deepEqual(view.names, ['gate', 'pillar', 'fan']);
  let lo = Infinity;
  let hi = -Infinity;
  const kindsSeen = new Set();
  for (let s = 0; s < SLOTS; s++) {
    if (view.kind[s] < 0) continue;
    const name = view.names[view.kind[s]];
    kindsSeen.add(name);
    const y = view.at[s * 5 + 1];
    const z = view.at[s * 5 + 2];
    lo = Math.min(lo, z);
    hi = Math.max(hi, z);
    if (name === 'pillar') assert.ok(Math.abs(y + 40) <= CLEAR + 21 + 1, `a floor piece is placed from the floor (${y})`);
    if (name === 'gate') assert.equal(y, 2, 'a piece on the line is at the flight height (camera 3, the roam 1 taken off)');
  }
  assert.ok(lo < -300 && hi < 120, `the window runs ahead (${lo.toFixed(0)} to ${hi.toFixed(0)})`);
  assert.equal(kindsSeen.size, 3);
  // extras off: the extras kind draws nothing
  const count = (name) => kit.live.meshes[view.names.indexOf(name)].count;
  assert.ok(count('fan') > 0, 'the extras kind draws with the effects on');
  kit.update({ ...frame({ z: 0 }), wfx: false, budget: { wfx: false } });
  assert.equal(count('fan'), 0, 'an extras kind needs the world effects');
});

ok('a_line_piece_sits_on_the_flight_at_its_own_z_when_the_lift_differs_between_camera_and_piece', () => {
  reset();
  registerFill('i5', { pieces: { fan: { ...piece({ radius: 1, size: [1, 1] }), anchor: 'line', weight: 1 } } });
  const w = world('i5w');
  // the camera is on the flight (its height holds the lift of its own z)
  w.ctx.terrain = { flightX: () => 0, flightY: (z) => 10 + z / 100, roamY: 1 };
  const mod = { name: 'i5', fill: fillOf('i5') };
  w.ctx.fill.build(mod, 3);
  w.ctx.fill.update(frame({ z: 0 }));
  const view = w.ctx.fill.live.kit.view;
  assert.deepEqual([view.lo, view.hi], [-8, 2], 'the view holds the window\'s cells');
  const placed = placePieces(3, 'i5', -384, 96, 0.675);
  let seen = 0;
  for (let s = 0; s < SLOTS; s++) {
    if (view.kind[s] < 0) continue;
    const z = view.at[s * 5 + 2];
    const p = placed.find((q) => Math.abs(q.z - z) < 1e-3);
    if (!p) continue;
    seen++;
    // camera height 3, roam 1: the line at the camera is 2; the piece's line is 2 + z / 100 above that of the camera
    assert.ok(Math.abs(view.at[s * 5 + 1] - (2 + z / 100 + p.y)) < 1e-3, `y ${view.at[s * 5 + 1]} at z ${z}`);
  }
  assert.ok(seen >= 2, `${seen} pieces compared`);
});

ok('the_kit_updates_before_the_world_so_the_world_reads_this_frame_s_run', () => {
  reset();
  const w = world('m1');
  const seen = [];
  w.mod.update = (c) => { seen.push(c.fill.surface.edge); };
  const rt = rtOf(w);
  rt.select('m1');
  rt.build(3);
  rt.update(frame({ z: -50 }));
  assert.equal(seen.length, 1);
  assert.ok(seen[0] < 1e11, 'a still\'s single update already has its run');
});

// ---------------------------------------------------------------- the land's single warmed slot

await okLater('the_pairs_set_on_the_land_is_never_freed_under_its_compile_by_a_world_made_ahead', async () => {
  reset();
  const name = 'l1';
  registerFill(name, { surfaces: surfaces(['a', 'b', 'c']) });
  registerFill(`${name}x`, { surfaces: surfaces(['a', 'b', 'c']) });
  const { w, L, rt } = wiredWorld(name, seedWithWarm(name));
  quiet(rt);
  assert.ok(L.ahead && !L.ahead.freed && L.ahead.compiling === 1, 'the next pair is warmed at the quiet point, its compile runs');
  const pair = L.ahead;
  rt.prepare(`${name}x`, 9, WF);
  assert.deepEqual(L.violations, [], 'the world made ahead frees the pair set after its compile, not under it');
  assert.equal(pair.freed, false, 'it is still there while the compile runs');
  L.finish();
  await settle();
  assert.equal(pair.freed, true, 'and freed once it is over');
  assert.equal(w.ctx.fill.warmDone, null);
});

await okLater('a_pair_swap_waits_while_a_world_is_made_ahead_and_is_made_when_the_land_is_free', async () => {
  reset();
  const name = 'l2';
  registerFill(name, { surfaces: surfaces(['a', 'b', 'c']) });
  registerFill(`${name}x`, { surfaces: surfaces(['a', 'b', 'c']) });
  const { w, L, rt } = wiredWorld(name, seedWithWarm(name));
  const kit = w.ctx.fill;
  const z1 = quiet(rt);
  L.finish();
  await settle();
  rt.prepare(`${name}x`, 9, WF);
  const theirs = L.ahead;
  assert.ok(theirs && theirs.compiling === 1, 'the world made ahead holds the land\'s set, compiling');
  const colds = L.colds;
  const colour = w.ctx.world.colour;
  const z = await pastBoundary(rt, kit, z1);
  assert.ok(z < -100, `flew ${z}`);
  assert.deepEqual(L.violations, [], 'the boundary freed nothing of the world made ahead');
  assert.equal(theirs.freed, false);
  assert.equal(L.colds, colds, 'no swap while the land\'s set is another\'s');
  assert.equal(w.ctx.world.colour, colour, 'the wall keeps the pair it was wired with');
  assert.equal(L.ahead, theirs);
  L.finish();
  await settle();
  rt.prepare(null);
  await settle();
  assert.equal(theirs.freed, true, 'the dropped world\'s set is freed');
  assert.equal(kit.warmDone, null);
  // the next frame is not a run change: the swap and the warm-up still come
  rt.update(frame({ z: z - 1, dt: 0.1 }));
  assert.notEqual(w.ctx.world.colour, colour, 'the swap is made the frame the land is free');
  assert.ok(L.ahead && L.ahead !== theirs && L.ahead.compiling === 1, 'and the next pair is warmed at once, not at the next run change');
  assert.deepEqual(L.violations, []);
});

await okLater('a_warm_up_skipped_while_a_world_is_made_ahead_is_tried_again_the_frame_the_land_is_free', async () => {
  reset();
  const name = 'l4';
  registerFill(name, { surfaces: surfaces(['a', 'b', 'c']) });
  registerFill(`${name}x`, { surfaces: surfaces(['a', 'b', 'c']) });
  const { w, L, rt } = wiredWorld(name, seedWithWarm(name));
  rt.prepare(`${name}x`, 9, WF);
  const theirs = L.ahead;
  const z4 = quiet(rt);
  assert.equal(L.ahead, theirs, 'the first run\'s warm-up waits');
  assert.equal(w.ctx.fill.warmDone, null);
  L.finish();
  await settle();
  rt.prepare(null);
  await settle();
  rt.update(frame({ z: z4 - 4 }));
  assert.ok(L.ahead && L.ahead !== theirs && L.ahead.compiling === 1, 'the pair is warmed on the next frame, not at the next run change');
  assert.deepEqual(L.violations, []);
});

await okLater('a_swap_takes_the_set_of_its_own_pair_while_the_compile_of_it_still_runs', async () => {
  reset();
  const name = 'l5';
  registerFill(name, { surfaces: surfaces(['a', 'b', 'c', 'd']) });
  registerFill(`${name}x`, { surfaces: surfaces(['a']) });
  const { w, L } = wiredWorld(name, seedWithWarm(name));
  const kit = w.ctx.fill;
  const z5 = quiet({ update: (f) => kit.update(f) });
  const set = L.ahead;
  assert.ok(set && set.compiling === 1);
  const first = { a: kit.surface.a, b: kit.surface.b };
  await pastBoundary({ update: (f) => kit.update(f) }, kit, z5);
  assert.notDeepEqual({ a: kit.surface.a, b: kit.surface.b }, first, 'the run changed');
  assert.deepEqual(w.ctx.world.colour, { a: kit.surface.a, b: kit.surface.b }, 'the pair is swapped the frame the run changes');
  assert.equal(L.takes, 1, 'it took the set that was warmed for it');
  assert.deepEqual(L.violations, []);
  assert.equal(set.compiling, 1, 'and its compile goes on');
});

/** A seed whose visit starts on another pair than `seed`'s. */
const seedWithOtherStart = (name, seed) => {
  const first = (x) => runAt(x, name, 0, () => 0, { a: 0, b: 0, end: 0 });
  const at = first(seed);
  for (let other = 1; other < 200; other++) {
    const o = first(other);
    if (other !== seed && (o.a !== at.a || o.b !== at.b)) return other;
  }
  throw new Error('no seed');
};
for (const to of ['ground', 'same_kind_new_seed']) {
  await okLater(`a_world_change_to_${to}_with_no_prepare_never_frees_the_pair_set_under_its_compile`, async () => {
    reset();
    const name = `l6${to[0]}`;
    registerFill(name, { surfaces: surfaces(['a', 'b', 'c']) });
    registerFill(`${name}x`, { surfaces: surfaces(['a']) });
    const seed = seedWithWarm(name);
    const { w, L, rt } = wiredWorld(name, seed);
    quiet(rt);
    const set = L.ahead;
    assert.ok(set && set.compiling === 1, 'the pair is warmed, its compile runs');
    rt.select(to === 'ground' ? 'ground' : name);
    rt.build(seedWithOtherStart(name, seed));
    assert.deepEqual(L.violations, [], 'nothing freed under the compile');
    assert.equal(set.freed, false);
    L.finish();
    await settle();
    assert.equal(set.freed, true, 'freed once the compile is over');
    assert.equal(w.ctx.fill.warmDone, null);
  });
}

await okLater('every_swap_of_a_long_flight_takes_the_set_warmed_for_it', async () => {
  reset();
  const name = 'l3';
  registerFill(name, { surfaces: surfaces(['a', 'b', 'c', 'd']) });
  registerFill(`${name}x`, { surfaces: surfaces(['a']) });
  const { w, L } = wiredWorld(name, seedWithWarm(name));
  let swaps = 0;
  let same = 0;
  let frames = 0;
  let pa = w.ctx.fill.surface.a;
  let pb = w.ctx.fill.surface.b;
  let last = w.ctx.world.colour;
  await flyAsync(w.ctx.fill, {
    v: 10, seconds: 400, onFrame() {
      if (++frames % 25 === 0) L.finish();
      const { a, b } = w.ctx.fill.surface;
      if (a !== pa || b !== pb) {
        // the swap is made the frame the run changes, taking the set warmed for it even while its compile is still running
        assert.deepEqual(w.ctx.world.colour, { a, b }, `the swap of frame ${frames}`);
        [pa, pb] = [a, b];
      }
      if (w.ctx.world.colour === last) return;
      last = w.ctx.world.colour;
      swaps++;
      if (w.ctx.fill.surface.a === w.ctx.fill.surface.b) same++;
    },
  });
  assert.ok(swaps >= 8, `${swaps} swaps`);
  assert.deepEqual(L.violations, []);
  assert.ok(L.colds <= same, `${L.colds} cold of ${swaps} swaps (${same} of one surface, which is not warmed)`);
  assert.ok(L.takes >= swaps - same, `${L.takes} takes`);
});


// ---------------------------------------------------------------- the seam's options (mirror, extras and wfx, the quiet warm)

ok('a_mirrored_kind_stands_on_both_sides_and_a_kind_without_mirror_is_placed_as_before', () => {
  const arc = [-0.4, 0.4];
  registerFill('mr1', { pieces: { a: piece({ arc, mirror: true, reach: [0, 9] }), b: piece({ arc, reach: [0, 9] }) } });
  const into = { kind: '', z: 0, x: 0, y: 0, rot: 0, scale: 1 };
  const sides = { a: [0, 0], b: [0, 0] };
  for (let seed = 1; seed <= 300; seed++) {
    for (let cell = -12; cell <= 12; cell++) {
      if (!fillCell(into, seed, 'mr1', cell, 0.9)) continue;
      sides[into.kind][into.x > 0 ? 1 : 0]++;
      const r = Math.hypot(into.x, into.y);
      const angle = Math.atan2(into.y, Math.abs(into.x));
      assert.ok(into.kind === 'a' || into.x > 0, 'a kind without mirror stays on its arc');
      assert.ok(r >= CLEAR, 'the clearance holds on both sides');
      assert.ok(Math.abs(angle) <= 0.4 + 1e-9, `the angle is the arc's, or its reflection (${angle})`);
    }
  }
  assert.ok(sides.a[0] > 200 && sides.a[1] > 200, `mirror: both sides get pieces (${sides.a})`);
  assert.equal(sides.b[0], 0, 'no mirror: nothing on the far side');
  // a spec with no mirror places byte for byte as it did before the option
  registerFill('mr0', { pieces: { a: piece({ arc: [-0.4, 0.4], reach: [0, 9] }), b: piece({ weight: 2, place: 'around' }), c: piece({ arc: [1, 2] }) } });
  const h = createHash('sha1');
  for (let seed = 1; seed <= 300; seed++) {
    for (let cell = -12; cell <= 12; cell++) {
      const hit = fillCell(into, seed, 'mr0', cell, 0.9);
      h.update(JSON.stringify([hit, into.kind, into.z, into.x, into.y, into.rot, into.scale]));
    }
  }
  assert.equal(h.digest('hex'), '6a9852218b36d9fdfe6aeff597ccc673f908edd7', 'the placements of a spec without mirror are unchanged');
});

/** A world whose fill holds one plain kind and one `extras` kind, counting the extras' builds. */
function extrasWorld(name) {
  const count = { extras: 0 };
  const spec = {
    pieces: {
      wall: piece({ weight: 1 }),
      fan: {
        ...piece({ weight: 3 }), extras: true, geometry: () => { count.extras++; return { dispose() {} }; },
      },
    },
  };
  registerFill(name, spec);
  const w = world(`${name}w`);
  const mod = { name, off: [], fill: spec, flight: () => null, build() {}, update() {}, dispose() {} };
  const stage = () => Object.assign(Object.create(w.ctx), { scene: new T.Scene() });
  return { w, mod, count, stage };
}
const wfxOff = { ...frame({ z: 0 }), budget: { wfx: false }, wfx: false };
const names = (o) => o.children.map((c) => c.name);

/** The compiles of a world's context, each as the objects it saw with their `visible` (a compile skips a hidden one); they end
 * when `pend` is run. */
function recordCompiles(w) {
  const seen = [];
  const pend = [];
  w.ctx.gpu.compile = (scene) => {
    const objs = [];
    scene.traverse((o) => { if (o.isInstancedMesh) objs.push([o.name, o.visible]); });
    seen.push(objs);
    return new Promise((resolve) => { pend.push(resolve); });
  };
  return { seen, finish: () => pend.splice(0).forEach((f) => f()) };
}

await okLater('with_world_effects_off_the_kit_builds_and_compiles_no_extras_and_warms_them_when_they_come_on', async () => {
  reset();
  const { w, mod, count, stage } = extrasWorld('x1');
  const kit = w.ctx.fill;
  const rc = recordCompiles(w);
  // made ahead with the effects off: nothing of the extras is built, the compile sees none
  const off = kit.prepare(mod, 3, wfxOff, stage());
  assert.deepEqual(names(off.root), ['fill-wall']);
  assert.equal(count.extras, 0, 'no extras built while the effects are off');
  // made ahead with them on: built, in the root the compile sees (a life sees them too)
  const on = kit.prepare(mod, 3, frame({ z: 0 }), stage());
  assert.deepEqual(names(on.root), ['fill-wall', 'fill-fan']);
  assert.equal(count.extras, 1);
  assert.ok(on.rec.own.has(on.rec.meshes[1]), 'the record owns the extras');
  count.extras = 0;
  // a cold build builds them with the rest, before the lives
  kit.build(mod, 3);
  assert.deepEqual(names(kit.live.root), ['fill-wall', 'fill-fan'], 'a cold build holds its extras at once');
  assert.ok(kit.live.own.has(kit.live.meshes[1]));
  kit.free();
  // the take of the one made with the effects off: no extras, no compile, over any number of frames
  count.extras = 0;
  kit.build(mod, 3, off);
  for (let i = 0; i < 8; i++) kit.update(wfxOff);
  assert.equal(count.extras, 0);
  assert.deepEqual(rc.seen, [], 'no compile while the effects are off');
  assert.deepEqual(names(kit.live.root), ['fill-wall']);
  // the effects come on: the extras are built on a scratch scene and compiled there, visible, empty
  kit.update(frame({ z: 0 }));
  assert.equal(count.extras, 1);
  assert.deepEqual(rc.seen, [[['fill-fan', true]]], 'the extras are warmed, visible (a compile skips a hidden one)');
  assert.equal(kit.live.meshes[1], null, 'not there to draw yet');
  assert.deepEqual(names(kit.live.root), ['fill-wall'], 'not in the drawn scene while they compile');
  kit.update(frame({ z: 0 }));
  assert.equal(rc.seen.length, 1, 'compiled once');
  rc.finish();
  await settle();
  kit.update(frame({ z: 0 }));
  assert.deepEqual(names(kit.live.root), ['fill-wall', 'fill-fan'], 'taken into the scene once compiled');
  const mesh = kit.live.meshes[1];
  assert.ok(mesh.count > 0 && mesh.frustumCulled === false, 'and it draws');
  assert.ok(kit.live.own.has(mesh), 'the live record owns it');
  assert.equal(rc.seen.length, 1, 'no compile on a drawn frame');
  // off again: it draws nothing
  kit.update(wfxOff);
  assert.equal(mesh.count, 0);
});

await okLater('a_world_prepared_with_effects_off_and_taken_with_them_on_warms_its_extras_before_their_first_draw_and_after_the_lingering_frames', async () => {
  reset();
  const { w, mod, count, stage } = extrasWorld('x5');
  const rc = recordCompiles(w);
  const rt = createWorldRuntime(w.ctx, { ground: moduleOf('ground'), x5: mod });
  rt.select('ground');
  rt.build(1);
  rt.prepare('x5', 3, wfxOff);
  rc.finish();
  await settle();
  rc.seen.length = 0;
  count.extras = 0;
  rt.select('x5');
  rt.build(3);
  const kit = w.ctx.fill;
  assert.equal(kit.live.root.children.length, 1, 'taken with the wall only');
  const drawn = [];
  for (let i = 1; i <= LINGER_FRAMES + 2; i++) {
    rt.update(frame({ z: -50 * i }));
    drawn.push([i, names(kit.live.root).length, rc.seen.length]);
  }
  assert.deepEqual(drawn.slice(0, LINGER_FRAMES + 1), drawn.slice(0, LINGER_FRAMES + 1).map(([i]) => [i, 1, 0]), 'no extras and no compile in the lingering frames');
  assert.deepEqual(rc.seen, [[['fill-fan', true]]], 'then the extras are compiled on a scratch scene, visible');
  assert.equal(names(kit.live.root).length, 1, 'and are not drawn while it runs');
  rc.finish();
  await settle();
  rt.update(frame({ z: -400 }));
  assert.deepEqual(names(kit.live.root), ['fill-wall', 'fill-fan'], 'drawn once warm');
  assert.ok(kit.live.meshes[1].count > 0);
  assert.equal(rc.seen.length, 1, 'no compile landed on a drawn frame');
});

await okLater('a_fill_freed_while_its_extras_compile_frees_them_after_the_compile', async () => {
  reset();
  const freed = [];
  const spec = { pieces: { fan: { ...piece({ weight: 1 }), extras: true, geometry: () => ({ dispose() { freed.push('geometry'); } }) } } };
  registerFill('x2', spec);
  const w = world('x2w');
  const kit = w.ctx.fill;
  const mod2 = { name: 'x2', off: [], fill: spec };
  kit.build(mod2, 3, kit.prepare(mod2, 3, wfxOff, Object.assign(Object.create(w.ctx), { scene: new T.Scene() })));
  for (let i = 0; i < 5; i++) kit.update(wfxOff);
  kit.update(frame({ z: 0 }));
  assert.equal(w.log.length, 1);
  kit.free();
  assert.deepEqual(freed, [], 'not under the compile');
  w.gate.open();
  await settle();
  assert.deepEqual(freed, ['geometry']);
});

/** A world whose fill holds a plain kind and a life flagged `extras`, logging the life's calls and what it frees. */
function lateLifeWorld(name, { extras = true } = {}) {
  const log = [];
  const spec = {
    pieces: { wall: piece({ weight: 1 }) },
    life: [() => ({
      name: 'late',
      extras,
      build(c, seed, kit) {
        log.push('build');
        kit.root.add(Object.assign(new T.InstancedMesh({ dispose() { log.push('geometry'); } }, { dispose() { log.push('material'); } }, 1), { name: 'late-mesh' }));
      },
      attach() { log.push('attach'); },
      update() { log.push('update'); },
      dispose() { log.push('dispose'); },
    })],
  };
  registerFill(name, spec);
  const w = world(`${name}w`);
  const mod = { name, off: [], fill: spec, flight: () => null, build() {}, update() {}, dispose() {} };
  const stage = () => Object.assign(Object.create(w.ctx), { scene: new T.Scene() });
  return { w, mod, log, stage };
}

await okLater('a_life_flagged_extras_is_not_built_with_the_effects_off_and_is_warmed_when_they_come_on', async () => {
  reset();
  const { w, mod, log, stage } = lateLifeWorld('x6');
  const kit = w.ctx.fill;
  const rc = recordCompiles(w);
  // made ahead with the effects off: the life is not built, the compile sees nothing of it
  const off = kit.prepare(mod, 3, wfxOff, stage());
  assert.deepEqual(log, [], 'no life built while the effects are off');
  assert.deepEqual(names(off.root), ['fill-wall']);
  // a cold build with the effects on builds it with the rest
  const on = kit.prepare(mod, 3, frame({ z: 0 }), stage());
  assert.deepEqual(log, ['build'], 'built with the effects on');
  assert.deepEqual(names(on.root), ['fill-wall', 'late-mesh']);
  on.release();
  log.length = 0;
  kit.build(mod, 3, off);
  kit.attach();
  for (let i = 0; i < 8; i++) kit.update(wfxOff);
  assert.deepEqual(log, [], 'taken and run with the effects off: not built, attached or updated');
  assert.deepEqual(rc.seen, [], 'no compile either');
  // the effects come on: the life builds under a scratch root, compiled there (visible), and joins the root once it settles
  kit.update(frame({ z: 0 }));
  assert.deepEqual(log, ['build'], 'built when the effects come on');
  assert.deepEqual(rc.seen, [[['late-mesh', true]]], 'compiled on a scratch scene, visible');
  assert.deepEqual(names(kit.live.root), ['fill-wall'], 'not in the drawn scene while it compiles');
  rc.finish();
  await settle();
  kit.update(frame({ z: 0 }));
  assert.deepEqual(names(kit.live.root), ['fill-wall', 'late-mesh'], 'taken into the scene once compiled');
  assert.deepEqual(log, ['build', 'attach', 'update'], 'attached once, then updated');
  assert.equal(kit.live.root.children[1].frustumCulled, false, 'never culled');
  assert.ok(kit.live.own.has(kit.live.root.children[1].geometry), 'the live record owns its parts');
  kit.free();
  assert.deepEqual(log.slice(3).sort(), ['dispose', 'geometry', 'material'], 'freed with the fill');
  assert.equal(rc.seen.length, 1, 'one compile for it');
  // an unflagged life is built whatever the effects
  const plain = lateLifeWorld('x7', { extras: false });
  plain.w.ctx.fill.prepare(plain.mod, 3, wfxOff, plain.stage());
  assert.deepEqual(plain.log, ['build'], 'a life without the flag is built with the effects off');
});

await okLater('a_fill_freed_while_its_late_life_compiles_frees_it_after_the_compile', async () => {
  reset();
  const { w, mod, log, stage } = lateLifeWorld('x8');
  const kit = w.ctx.fill;
  kit.build(mod, 3, kit.prepare(mod, 3, wfxOff, stage()));
  for (let i = 0; i < 5; i++) kit.update(wfxOff);
  kit.update(frame({ z: 0 }));
  assert.deepEqual(log, ['build']);
  kit.free();
  assert.deepEqual(log, ['build'], 'nothing freed under the compile');
  w.gate.open();
  await settle();
  assert.deepEqual(log.slice(1).sort(), ['dispose', 'geometry', 'material'], 'freed once, after it');
});

await okLater('every_mesh_the_kit_holds_is_never_culled_a_life_s_and_a_late_extras_kind_too', async () => {
  reset();
  const { w, mod, stage } = extrasWorld('x3');
  mod.fill = { ...mod.fill, life: world('x3l').mod.fill.life };
  const kit = w.ctx.fill;
  const all = (kit2) => {
    const meshes = [];
    kit2.root.traverse((o) => { if (o.isInstancedMesh) meshes.push(o); });
    return meshes;
  };
  const prepared = kit.prepare(mod, 3, frame({ z: 0 }), stage());
  assert.equal(all(prepared).length, 3, 'two kinds and the life\'s mesh');
  for (const m of all(prepared)) assert.equal(m.frustumCulled, false, m.name);
  kit.build(mod, 3, kit.prepare(mod, 3, wfxOff, stage()));
  for (let i = 0; i < 5; i++) kit.update(wfxOff);
  kit.update(frame({ z: 0 }));
  w.gate.open();
  await settle();
  kit.update(frame({ z: 0 }));
  const live = all(kit.live);
  assert.equal(live.length, 3);
  for (const m of live) assert.equal(m.frustumCulled, false, m.name);
});

await okLater('the_next_pairs_warm_waits_for_a_quiet_point_after_a_take', async () => {
  reset();
  const name = 'q1';
  registerFill(name, { surfaces: surfaces(['a', 'b', 'c']) });
  registerFill(`${name}x`, { surfaces: surfaces(['a', 'b', 'c']) });
  // a fast flight: past half a bar on the second frame, so the frames alone are tested
  const { L, rt } = wiredWorld(name, seedWithWarm(name));
  const warmsAt = [];
  for (let i = 0; i < LINGER_FRAMES + 3; i++) {
    rt.update(frame({ z: -100 * i }));
    warmsAt.push(L.warms);
  }
  assert.deepEqual(warmsAt.slice(0, LINGER_FRAMES + 1), new Array(LINGER_FRAMES + 1).fill(0), 'no warm in the first frames after the take');
  assert.equal(warmsAt[LINGER_FRAMES + 1], 1, 'it starts at the first quiet frame');
  // a slow flight: the frames pass, the distance is not half a bar yet
  const slow = wiredWorld('q1', seedWithWarm('q1'));
  for (let i = 0; i < 12; i++) slow.rt.update(frame({ z: -i }));
  assert.equal(slow.L.warms, 0, 'nor before half a bar of flight');
  slow.rt.update(frame({ z: -BAR_Z / 2 - 1 }));
  assert.equal(slow.L.warms, 1);
  // and the pair is on the land before its run ends
  await pastBoundary(slow.rt, slow.w.ctx.fill, -BAR_Z / 2 - 1);
  assert.equal(slow.L.takes, 1, 'the swap takes the set warmed for it');
  assert.deepEqual(slow.L.violations, []);
});


// ---------------------------------------------------------------- purity and cost

ok('fill_js_and_the_kit_are_pure_and_an_update_allocates_nothing_in_its_steps', () => {
  const fill = read('fill.js');
  const kit = read('fill-kit.js');
  for (const text of [fill, kit]) assert.doesNotMatch(text.replace(/\/\/.*$/gm, ''), /Math\.random|Date\.now|performance\.now|new Date/);
  const bodyOf = (text, head) => {
    const at = text.indexOf(head);
    assert.ok(at >= 0, head);
    let depth = 0;
    let i = text.indexOf('{', at);
    const start = i;
    for (; i < text.length; i++) {
      if (text[i] === '{') depth++;
      if (text[i] === '}' && --depth === 0) break;
    }
    return text.slice(start, i + 1).replace(/\/\/.*$/gm, '');
  };
  const heads = [[fill, 'export function surfaceAt'], [fill, 'function pickIn'], [fill, 'function runOf'], [fill, 'export function fillCell'],
    [kit, 'function placeWindow'], [kit, 'function schedule'], [kit, 'function writeMatrices'], [kit, '    update(frame) {']];
  for (const [text, head] of heads) {
    const body = bodyOf(text, head);
    assert.doesNotMatch(body, /\bnew\b|=>|function\b|[=(,]\s*[[{]|return\s*[[{]|\.slice\(|\.map\(|\.filter\(|\.concat\(|\[\.\.\.|\.keys\(|\.entries\(|`/, `${head} allocates`);
  }
});

console.log(`${n} ok`);
