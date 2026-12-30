/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the centre kind `landbars` (themes/voidgarden/layers/centre/landbars.js and the land's one vertex
// hook in layers/land.js), run through the REAL host (layers/centre-host.js with its own FACTORIES): the land's hook (null is today's
// graph: the world's vertex node goes in and comes out unchanged; set, the rings are wired with it), the warm-up through the real host (a kind warmed on a stage twin, compiled once there,
// the live swap compiling nothing; landbars' spare rings made only on the stage), what a dropped warm frees (its own
// materials only, never the live instance's nor the land's rings' geometry) and that the live land's hook survives a
// warm and drop of landbars. No GPU, no clock. Run: node voidgarden-centre-bars.mjs
import assert from 'node:assert/strict';
import { stackOf } from './fixtures/layer-stack.mjs';
import { cases, n } from './tally.mjs';

const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
const load = (path) => import(`${WEB}${path}`);
const host = await load('layers/centre-host.js');
const { centreAt } = await load('layers/centre.js');
const { LANDBARS, BIN_PER_RING, ringBin, motionAmp } = await load('layers/centre/landbars.js');
const T = await load('vendor/three.webgpu.js');
const S = await load('vendor/three.tsl.js');
const { HERO_FIELDS } = await load('layers/centre.js');
const { levelOf } = await load('layers/light-rig.js');

// object identity without assert's diff: a failure on a three.js object must not print (or build a diff of) its graph
const same = (a, b, msg) => assert.ok(a === b, msg ?? 'not the same object');
const differ = (a, b, msg) => assert.ok(a !== b, msg ?? 'the same object');
const { okLater: ok } = cases(process.argv[2]);

/** Every dispose of a material or a geometry in the run, by the object. */
const disposed = new Set();
const disposeCount = new Map();
for (const proto of [T.Material.prototype, T.BufferGeometry.prototype]) {
  const real = proto.dispose;
  proto.dispose = function dispose(...args) {
    disposed.add(this);
    disposeCount.set(this, (disposeCount.get(this) ?? 0) + 1);
    return real.apply(this, args);
  };
}

/** The layers with a rig and a director; the scenes they have compiled, but for the beacons', go into `compiled`. */
function stack(tier, { compiled = null, ...options } = {}) {
  const scope = { traces: [{ l: new Float32Array(256).fill(0.5), r: new Float32Array(256), weight: 1 }], gain: 1, live: true, level: 0.5 };
  const s = stackOf(tier, {
    ...options,
    compile: compiled ? (scene) => { if (scene?.name !== 'vg-beacons-parked') compiled.push(scene); return Promise.resolve(); } : undefined,
    light: (over) => ({ light: levelOf(over.motion ?? 'full') }), more: (over) => ({ scope, ...over.frame }),
  });
  return Object.assign(s, { scope, landLayer: s.layers.list.find((l) => l.name === 'land') });
}

const sectionOf0 = (seed, kind, world) => { for (let s = 1; s < 200; s++) if (centreAt(seed, s, world) === kind) return s; return -1; };
const sectionOf = (seed, kind, world = 'ground') => {
  for (let s = 1; s < 200; s++) if (centreAt(seed, s, world) === kind) return s;
  throw new Error(`no section picks ${kind}`);
};

await ok('the_real_host_has_landbars_and_no_bars_kind', () => {
  assert.equal(typeof host.FACTORIES.landbars, 'function');
  assert.equal(host.FACTORIES.bars, undefined);
});

/** Wrap a real factory so the test reads the kinds it makes (`probe()`); `restore()` puts it back. */
function spy(name) {
  const real = host.FACTORIES[name];
  const made = [];
  host.FACTORIES[name] = (ctx) => {
    const kind = real(ctx);
    made.push({ kind, ctx });
    return kind;
  };
  return { made, restore: () => { host.FACTORIES[name] = real; } };
}

// --------------------------------------------------------------------------------------------- the land hook
await ok('the_lands_own_and_warmed_materials_never_take_the_bars_hook_only_the_spares_do', () => {
  const s = stack('webgl2', { centre: 'sphere' });
  s.step({ dt: 0 });
  const ctx = s.layers.ctx;
  assert.equal(ctx.land.bars, null);
  const seen = [];
  ctx.world.vertex = (node) => { seen.push(node); return node; };
  // a stray hook on the live land is read by nothing: the rings take the world's node
  let strays = 0;
  ctx.land.bars = (node) => { strays++; return node; };
  ctx.land.applyWorld();
  const meshes = s.landLayer.object.children;
  assert.equal(seen.length, 3);
  meshes.forEach((m, i) => same(m.material.positionNode, seen[i], `ring ${i}: today's graph`));
  ctx.land.warmWorld({ vertex: (node) => node, colour: (node) => node }, null);
  assert.equal(strays, 0, 'the warmed rings for the next world never take it either');
  ctx.land.releaseWorld();
  ctx.land.bars = null;
  // the spares take the kind's hooks: the world's vertex first, then the kind's, the colour hook after the world's
  const calls = [];
  const bars = { make: () => ({
    vertex: (node) => { calls.push('bars'); return node.add(S.vec3(0, 1, 0)); },
    colour: (node) => { calls.push('colour'); return node; },
  }) };
  const set = ctx.land.warmBars(bars, ctx.land.hooks());
  assert.equal(set.rings.length, 3);
  assert.equal(calls.filter((x) => x === 'bars').length, 3);
  assert.equal(calls.filter((x) => x === 'colour').length, 3);
  set.rings.forEach((w, i) => { differ(w.material, meshes[i].material); differ(w.material.positionNode, seen[i]); });
  same(set.vertex, ctx.world.vertex, 'the set knows the world hooks it was wired with');
  same(set.colour, ctx.world.colour);
  for (const w of set.rings) w.material.dispose();
  s.layers.dispose();
});

await ok('landbars_hooks_the_live_land_with_the_shared_hook_and_a_leave_puts_the_land_back', () => {
  for (const tier of ['webgl2', 'webgpu']) {
    const s = stack(tier, { centre: null });
    s.step({ dt: 0 });
    const ctx = s.layers.ctx;
    s.heroLayer.centre.swap('landbars');
    s.step({ live: true });
    assert.equal(s.heroLayer.centre.active, 'landbars');
    assert.equal(typeof ctx.land.bars, 'object');
    assert.equal(s.heroLayer.object.children.at(-1).children.length, 1, 'no centre object, only the river line: one draw');
    for (let i = 0; i < 20; i++) s.step({ live: true });
    const rec = ctx.hero;
    for (const f of HERO_FIELDS) assert.ok(f in rec, f);
    assert.equal(rec.at.size, LANDBARS.size);
    assert.equal(rec.swarm, 0);
    const z = (s.rig.cam.anchorZ ?? s.rig.cam.z) - LANDBARS.ahead;
    assert.ok(Math.abs(rec.at.z - z) < 1e-6);
    assert.deepEqual([rec.at.x, rec.at.y, rec.at.z], rec.pos);
    assert.ok(rec.pos.every(Number.isFinite));
    s.heroLayer.centre.swap('sphere');
    assert.equal(ctx.land.bars, null, 'the hook is let go');
    s.layers.dispose();
  }
});

/** The line's strip: the height, the middle and the width of each sample's pair of points. */
const stripOf = (s) => {
  const mesh = s.heroLayer.object.children.at(-1).children[0];
  const at = mesh.geometry.attributes.position;
  return {
    mesh, count: at.count,
    points: Array.from({ length: at.count / 2 }, (_, i) => ({ y: at.array[i * 6 + 1], x: (at.array[i * 6] + at.array[i * 6 + 3]) / 2, wide: at.array[i * 6 + 3] - at.array[i * 6] })),
  };
};
const barsOn = (over = {}) => { const s = stack('webgl2', { centre: null, ...over }); s.step({ dt: 0 }); s.heroLayer.centre.swap('landbars'); return s; };
const traceOf = (f) => [{ l: Float32Array.from({ length: 256 }, (_, i) => f(i / 255)), r: new Float32Array(256), weight: 1 }];

await ok('the_river_line_carries_the_scope', () => {
  const s = barsOn();
  // a ramp, so every sample has its own value; the gain pushes the top past 1 (clamped)
  s.scope.traces = traceOf((x) => x - 0.5);
  s.scope.gain = 1.5;
  for (let i = 0; i < 30; i++) s.step({ live: true });
  const n = LANDBARS.samples;
  const { mesh, count, points } = stripOf(s);
  assert.equal(count, n * 2);
  assert.ok(mesh.visible);
  const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const step = Math.floor(256 / n);
  points.forEach(({ y }, i) => {
    const along = i / (n - 1);
    const w = Math.max(0, Math.min(1, s.scope.traces[0].l[i * step] * 1.5));
    const want = w * LANDBARS.river * smooth(0, 0.08, along) * (1 - smooth(0.85, 1, along)) + LANDBARS.lineLift;
    assert.ok(Math.abs(y - want) < 1e-5, `sample ${i}: ${y} vs ${want}`);
  });
  assert.ok(Math.max(...points.map((p) => p.y)) > 1, 'it rises');
  s.layers.dispose();
});

await ok('where_there_is_no_sound_the_river_shows_no_line', () => {
  const s = barsOn();
  // the first half of the trace is silent, the second sounds
  s.scope.traces = traceOf((x) => (x < 0.5 ? 0 : 0.6 * Math.sin(x * 90)));
  for (let i = 0; i < 40; i++) s.step({ live: true });
  const { mesh, points } = stripOf(s);
  assert.ok(mesh.visible);
  points.slice(0, 30).forEach((p, i) => assert.ok(p.wide < 1e-3, `sample ${i}: a line ${p.wide.toFixed(3)} wide with nothing in it`));
  assert.ok(Math.max(...points.slice(36, 52).map((p) => p.wide)) > 0.3, 'and a line where it sounds');
  // it is gone within two seconds of the music, whether the trace is silent or there is none
  for (const traces of [traceOf(() => 0), null]) {
    s.scope.traces = traceOf((x) => 0.6 * Math.sin(x * 90));
    for (let i = 0; i < 30; i++) s.step({ live: true });
    assert.ok(mesh.visible);
    s.scope.traces = traces;
    for (let i = 0; i < 60; i++) s.step({ live: true });
    assert.equal(mesh.visible, false, 'no sound, no line');
  }
  s.layers.dispose();
});

await ok('the_river_line_moves_with_the_sound_from_side_to_side_too', () => {
  const s = barsOn();
  const at = [];
  for (let i = 0; i < 30; i++) { s.scope.traces = traceOf((x) => 0.6 * Math.sin(x * 40 + i)); s.step({ live: true }); at.push(stripOf(s).points[20].x); }
  assert.ok(Math.max(...at.slice(10)) - Math.min(...at.slice(10)) > 0.5, `${at.slice(10).map((x) => x.toFixed(2))}`);
  s.layers.dispose();
});

await ok('a_ring_rises_by_its_band_against_what_that_band_has_been_and_lies_flat_without_it', () => {
  const lb = spy('landbars');
  try {
    const s = barsOn();
    const rings = () => lb.made[0].kind.probe().shared.uniforms.level.array;
    const bins = new Float32Array(64);
    const play = (seconds, live = { bins }) => { for (let i = 0; i < seconds * 30; i++) s.step({ live: true, frame: { live } }); };
    play(1);
    assert.equal(rings().length, LANDBARS.rings);
    assert.ok([...rings()].every((v) => v === 0), 'nothing heard, nothing lifted');
    bins.fill(0.7, 0, 6);
    play(0.2);
    const hit = rings()[0];
    assert.ok(hit > 0.6, `the lows lift the nearest ring (${hit.toFixed(2)})`);
    assert.ok([...rings()].slice(5).every((v) => v < 0.02), 'and no other');
    play(12);
    assert.ok(rings()[0] < hit * 0.8, `a sound that only stands lets the ground down again (${rings()[0].toFixed(2)} of ${hit.toFixed(2)})`);
    play(2, null);
    assert.ok([...rings()].every((v) => v < 0.01), 'no sound, flat ground');
    s.layers.dispose();
  } finally {
    lb.restore();
  }
});

/** Every node of a material's graph. */
const nodesOf = (...roots) => { const all = new Set(); const walk = (x) => { if (!x || all.has(x)) return; all.add(x); for (const c of x.getChildren?.() ?? []) walk(c); }; roots.forEach(walk); return all; };
await ok('the_bars_wear_the_scenes_colours', () => {
  const lb = spy('landbars');
  try {
    const s = barsOn();
    const { u } = s.layers.ctx;
    const line = nodesOf(stripOf(s).mesh.material.colorNode);
    const { vertex, colour } = lb.made[0].kind.probe().shared.bars.make();
    vertex(S.positionLocal);
    const ring = nodesOf(colour(S.vec4(0)));
    for (const [what, nodes] of [['line', line], ['rings', ring]]) for (const name of ['colA', 'colB', 'colAccent']) assert.ok(nodes.has(u[name]), `the ${what}: ${name}`);
    s.layers.dispose();
  } finally {
    lb.restore();
  }
});

// ------------------------------------------------------------------------------------------ made ahead
await ok('a_kind_warmed_on_the_real_host_is_built_and_compiled_on_its_stage_once_and_the_swap_compiles_nothing', () => {
  for (const kind of ['landbars']) {
    const compiled = [];
    const seed = 5;
    const s = stack('webgl2', { seed, centre: null, compiled });
    s.step({ dt: 0 });
    const ctx = s.layers.ctx;
    const c = s.heroLayer.centre;
    assert.equal(c.shown, 'sphere');
    c.prepare(kind);
    assert.equal(c.warm.name, kind);
    assert.equal(compiled.length, 1, `${kind}: compiled on its stage`);
    differ(compiled[0], ctx.scene, 'not the live scene');
    assert.equal(ctx.land.bars, null, `${kind}: the live land is untouched by the warm`);
    if (kind === 'landbars') {
      const spares = compiled[0].children[0].children.slice(0, 3);
      assert.equal(compiled[0].children[0].children.length, 4, 'three spare rings of the land, and the river line');
      const live = s.landLayer.object.children;
      spares.forEach((m, i) => { same(m.geometry, live[i].geometry); differ(m.material, live[i].material); });
    }
    c.prepare(kind);
    assert.equal(compiled.length, 1, 'asking again builds nothing');
    c.swap(kind);
    assert.equal(c.active, kind);
    assert.equal(compiled.length, 1, `${kind}: the swap compiles nothing`);
    s.layers.dispose();
  }
});

await ok('the_swap_takes_the_warmed_ring_materials_and_the_leave_puts_the_lands_own_back', async () => {
  const compiled = [];
  const s = stack('webgl2', { seed: 5, centre: null, compiled });
  s.step({ dt: 0 });
  const ctx = s.layers.ctx;
  const c = s.heroLayer.centre;
  const meshes = s.landLayer.object.children;
  const own = meshes.map((m) => m.material);
  let warms = 0;
  const real = ctx.land.warmBars;
  ctx.land.warmBars = (bars, hooks) => { warms++; return real(bars, hooks); };
  c.prepare('landbars');
  assert.equal(warms, 1, 'the twin wired the rings once');
  const spares = [];
  compiled[0].traverse((x) => { if (x.material) spares.push(x.material); });
  assert.equal(spares.length, 4);
  spares.length = 3;
  c.swap('landbars');
  s.step({ live: true });
  assert.equal(warms, 1, 'the swap wired nothing');
  meshes.forEach((m, i) => same(m.material, spares[i], `ring ${i} shows the warmed material`));
  disposed.clear();
  c.swap('sphere');
  s.step({ live: true });
  meshes.forEach((m, i) => same(m.material, own[i], `ring ${i} has its own material back`));
  for (const m of own) assert.ok(!disposed.has(m), 'the land\'s own materials were never freed');
  for (let i = 0; i < 8; i++) { await Promise.resolve(); s.step({ live: true }); }
  for (const m of spares) assert.ok(disposed.has(m), 'the warmed ones are freed with the last holder');
  s.layers.dispose();
});

await ok('a_warmed_landbars_take_keeps_the_spares_keys_so_the_draw_finds_the_twins_programs', async () => {
  // three's material cache key reads the material's keys: a taken twin must not add one to a spare the live stage
  // shows, or the first draw after the take misses the programs the twin compiled and builds them again
  const compiled = [];
  const s = stack('webgl2', { seed: 5, centre: null, compiled });
  s.step({ dt: 0 });
  const c = s.heroLayer.centre;
  const meshes = s.landLayer.object.children;
  c.prepare('landbars');
  const spares = [];
  compiled[0].traverse((x) => { if (x.material) spares.push(x.material); });
  spares.length = 3;
  const before = spares.map((m) => Object.keys(m).join());
  c.swap('landbars');
  s.step({ live: true });
  meshes.forEach((m, i) => same(m.material, spares[i], `ring ${i} shows the warmed material`));
  // a twin taken before its compile settled holds the spares' dispose back (not enumerable, so no key) until it settles
  spares.forEach((m, i) => assert.equal(Object.keys(m).join(), before[i], `ring ${i}: the take adds no key to the spare`));
  for (let i = 0; i < 8; i++) s.step({ live: true });
  spares.forEach((m, i) => assert.equal(Object.keys(m).join(), before[i], `ring ${i}: the keys are the same after the linger`));
  for (let i = 0; i < 8; i++) await Promise.resolve();
  assert.ok(spares.every((m) => !Object.hasOwn(m, 'dispose')), 'the hold is let go once the compile settled');
  s.layers.dispose();
});

await ok('a_dropped_warm_frees_only_its_own_materials_never_the_live_instances_nor_the_lands', async () => {
  const seed = 5;
  const compiled = [];
  const s = stack('webgl2', { seed, centre: null, compiled });
  s.step({ dt: 0 });
  const c = s.heroLayer.centre;
  const lands = s.landLayer.object.children;
  const mine = new Set();
  const note = (o) => o.traverse((x) => { if (x.material) mine.add(x.material); });
  // live: ribbon; warm: landbars, then dropped
  c.swap('ribbon');
  const liveKind = s.heroLayer.object.children.at(-1);
  disposed.clear();
  c.prepare('landbars');
  note(compiled[0]);
  const spareMaterials = new Set(mine);
  assert.equal(spareMaterials.size, 4, 'the twin has three spare ring materials and the river line\'s');
  for (const m of spareMaterials) assert.ok(!lands.some((r) => r.material === m), 'spares are not the land\'s own');
  disposeCount.clear();
  c.prepare(null);
  for (let i = 0; i < 8; i++) await Promise.resolve();
  assert.equal(disposed.size, 5, `exactly the twin's own are freed (three spares, the line's material and geometry), got ${[...disposed].map((o) => o.type)}`);
  for (const m of spareMaterials) assert.equal(disposeCount.get(m), 1, 'each spare freed once, by its owner');
  for (const m of lands) {
    assert.ok(!disposed.has(m.geometry), 'the land\'s geometry is not freed');
    assert.ok(!disposed.has(m.material), 'nor its materials');
  }
  const liveMesh = liveKind.children[0];
  assert.ok(!disposed.has(liveMesh.material) && !disposed.has(liveMesh.geometry), 'the live kind is not freed');
  s.layers.dispose();
});

await ok('the_live_land_hook_survives_a_warm_and_a_drop_of_landbars_on_a_world_jump', () => {
  const seed = 5;
  const sections = sectionOf(seed, 'landbars');
  const compiled = [];
  const s = stack('webgl2', { seed, centre: null, compiled });
  s.step({ dt: 0 });
  const ctx = s.layers.ctx;
  const c = s.heroLayer.centre;
  c.swap('landbars');
  const hook = ctx.land.bars;
  c.prepareWorld('ground', seed, sections);
  assert.equal(c.warm?.name, 'landbars', 'a landbars twin built for the jump, beside the live one');
  same(ctx.land.bars, hook);
  c.prepareWorld(null);
  assert.equal(c.warm, null);
  same(ctx.land.bars, hook, 'the twin\'s dispose did not reach the live hook');
  c.swap('sphere');
  assert.equal(ctx.land.bars, null);
  // and a warm with no live landbars leaves the land unhooked, then a drop too
  c.prepare('landbars');
  assert.equal(ctx.land.bars, null);
  c.prepare(null);
  assert.equal(ctx.land.bars, null);
  s.layers.dispose();
});

await ok('the_shared_spare_materials_are_freed_with_the_last_holder_only', async () => {
  const lb = spy('landbars');
  try {
    const seed = 5;
    const sections = sectionOf(seed, 'landbars');
    const s = stack('webgl2', { seed, centre: null, compiled: [] });
    s.step({ dt: 0 });
    const c = s.heroLayer.centre;
    c.swap('landbars');
    const live = lb.made.at(-1).kind;
    const spare = live.probe().shared.sets[0].rings[0].material;
    let freed = 0;
    spare.addEventListener('dispose', () => { freed++; });
    c.prepareWorld('ground', seed, sections);
    const twin = lb.made.at(-1).kind;
    differ(twin, live);
    same(twin.probe().shared, live.probe().shared, 'one record for both');
    c.prepareWorld(null);
    for (let i = 0; i < 5; i++) await Promise.resolve();
    assert.equal(freed, 0, 'the twin let go (its compile settled): the live one still wears it');
    c.swap('sphere');
    assert.equal(freed, 1, 'the last holder frees it, once');
    s.layers.dispose();

    // the other order: the live one leaves first while a twin still holds the materials
    const s2 = stack('webgl2', { seed, centre: null, compiled: [] });
    s2.step({ dt: 0 });
    const c2 = s2.heroLayer.centre;
    c2.swap('landbars');
    const spare2 = lb.made.at(-1).kind.probe().shared.sets[0].rings[0].material;
    differ(spare2, spare, 'a new feed has materials of its own');
    let freed2 = 0;
    spare2.addEventListener('dispose', () => { freed2++; });
    c2.prepareWorld('ground', seed, sections);
    c2.swap('sphere');
    assert.equal(freed2, 0, 'the live one left: the twin still holds the materials');
    c2.prepareWorld(null);
    for (let i = 0; i < 5; i++) await Promise.resolve();
    assert.equal(freed2, 1, 'the twin was last: freed once');
    s2.layers.dispose();
    assert.equal(freed2, 1, 'never twice');
  } finally {
    lb.restore();
  }
});

// ------------------------------------------------------------------- worlds with land hooks, jumps, swaps inside update
/** A stack whose world vertex hooks are spied: `outs.get(fn)` holds every node `fn` returned (the wrappers keep `orig`). */
function worldStack({ spyHooks = true, ...opts } = {}) {
  const compiled = [];
  const s = stack('webgl2', { compiled, centre: null, ...opts });
  const outs = new Map();
  const wraps = new Map();
  const world = s.layers.ctx.world;
  let cur = world.vertex;
  if (spyHooks) Object.defineProperty(world, 'vertex', {
    configurable: true,
    enumerable: true,
    get: () => cur,
    set: (fn) => {
      if (!wraps.has(fn)) {
        const set = new Set();
        outs.set(fn, set);
        const w = (node) => { const r = fn(node); set.add(r); return r; };
        w.orig = fn;
        wraps.set(fn, w);
      }
      cur = wraps.get(fn);
    },
  });
  s.outs = outs;
  s.compiled = compiled;
  s.hookNodes = () => outs.get(world.vertex.orig) ?? new Set();
  s.rings = () => s.landLayer.object.children;
  /** The nodes the kind's vertex hook was handed while wiring (what each spare ring was built over). */
  s.wired = [];
  /** The world hooks each set of spares was wired with. */
  s.hooksSeen = [];
  const ctx = s.layers.ctx;
  const real = ctx.land.warmBars;
  ctx.land.warmBars = (bars, hooks) => s.hooksSeen.push(hooks) && real({
    make: () => {
      const m = bars.make();
      return { colour: m.colour, vertex: (node) => { s.wired.push(node); return m.vertex(node); } };
    },
  }, hooks);
  return s;
}

const nodeOf = (m) => m.material.positionNode;

for (const world of ['grid', 'data']) {
  await ok(`${world}_to_${world}_a_rebuild_after_landbars_leaves_the_land_wired_with_the_worlds_hook`, () => {
    const s = worldStack({ world });
    s.layers.build(5, world);
    s.step({ dt: 0 });
    const ctx = s.layers.ctx;
    const hook = ctx.world.vertex;
    assert.ok(s.rings().every((m) => s.hookNodes().has(nodeOf(m))), 'the world\'s own wiring at first');
    s.heroLayer.centre.swap('landbars');
    s.step();
    assert.equal(s.heroLayer.centre.active, 'landbars');
    // the same kind of world again (a new song, or a still rebuilt): the layers build, then the world's body
    s.layers.build(9, world);
    s.director.state.sections = 0;
    s.step({ dt: 0 });
    s.heroLayer.centre.swap('sphere');
    s.step();
    assert.equal(ctx.land.bars, null);
    same(ctx.world.vertex.orig, hook.orig, 'the world makes its hook once');
    s.rings().forEach((m, i) => assert.ok(s.hookNodes().has(nodeOf(m)), `ring ${i} carries the ${world} hook after the rebuild`));
    s.layers.dispose();
  });
}

await ok('a_world_jump_with_a_landbars_pick_hands_the_live_land_spares_wired_with_the_next_worlds_hooks', () => {
  let seed2 = null;
  let sec = -1;
  for (let k = 1; k < 400 && seed2 === null; k++) {
    const at = sectionOf0(k, 'landbars', 'grid');
    if (at > 0 && centreAt(5, at, 'ground') === 'sphere') { seed2 = k; sec = at; }
  }
  assert.notEqual(seed2, null, 'a seed whose grid pick is landbars');
  const s = worldStack({ world: null, spyHooks: false });
  s.layers.build(5, 'ground');
  s.step({ dt: 0 });
  s.step();
  const ctx = s.layers.ctx;
  s.director.state.sections = sec;
  s.step();
  s.layers.prepare('grid', seed2);
  assert.equal(s.heroLayer.centre.warm?.name, 'landbars', 'a landbars twin for the next world');
  const warmed = s.wired.length;
  assert.equal(warmed, 3, 'its spares were wired once');
  same(s.hooksSeen[0].vertex, s.layers.ctx.land.hooks(true).vertex, 'with the next world\'s hooks, not the ground\'s');
  s.layers.build(seed2, 'grid');
  s.step({ dt: 0 });
  s.step();
  assert.equal(ctx.world.kind, 'grid');
  assert.equal(s.heroLayer.centre.active, 'landbars');
  assert.equal(s.wired.length, warmed, 'the jump wired no spares: the twin\'s were adopted');
  assert.equal(s.wired.length, 3);
  assert.equal(s.hooksSeen.length, 1, 'one set of spares');
  same(s.hooksSeen[0].vertex, ctx.world.vertex, 'wired with the grid world\'s vertex hook');
  same(s.hooksSeen[0].colour, ctx.world.colour, 'and its colour hook');
  const spares = new Set();
  s.rings().forEach((m, i) => { spares.add(m.material); assert.equal(m.material.positionNode !== undefined, true, `ring ${i}`); });
  assert.equal(spares.size, 3);
  s.layers.dispose();
});

for (const live of ['landbars', 'sphere']) {
  await ok(`the_next_world_warmed_while_${live}_is_live_is_adopted_at_the_jump_and_freed_never`, async () => {
    let seed2 = null;
    for (let k = 1; k < 400 && seed2 === null; k++) if (centreAt(k, 0, 'grid') === 'sphere') seed2 = k;
    const s = worldStack({ world: null, spyHooks: false });
    s.layers.build(5, 'ground');
    s.step({ dt: 0 });
    const lb = spy('landbars');
    if (live !== 'sphere') s.heroLayer.centre.swap(live);
    s.step();
    // every pair of bars hooks made from now on: the next world's warm must make none
    let pairs = 0;
    if (live === 'landbars') {
      const shared = lb.made.at(-1).kind.probe().shared;
      const make = shared.bars.make;
      shared.bars.make = () => { pairs++; return make(); };
    }
    const ctx = s.layers.ctx;
    let warmed = [];
    const real = ctx.land.warmWorld;
    ctx.land.warmWorld = (hooks, sd) => { const m = real(hooks, sd); warmed = m.map((x) => x.material); return m; };
    s.director.state.sections = 0;
    s.layers.prepare('grid', seed2);
    for (let i = 0; i < 4; i++) await Promise.resolve();
    assert.equal(warmed.length, 3);
    assert.equal(pairs, 0, 'the warm for the next world wired no bars hook into its rings');
    disposed.clear();
    s.layers.build(seed2, 'grid');
    s.step({ dt: 0 });
    s.rings().forEach((m, i) => same(m.material, warmed[i], `ring ${i} took the warmed material`));
    for (const m of warmed) assert.ok(!disposed.has(m), 'the warmed set was not freed');
    lb.restore();
    s.layers.dispose();
  });
}

await ok('a_swap_inside_update_never_draws_a_freed_spare_and_wires_nothing', async () => {
  const s = worldStack({ world: null, spyHooks: false });
  s.layers.build(5, 'ground');
  s.step({ dt: 0 });
  const own = s.rings().map((m) => m.material);
  s.heroLayer.centre.swap('landbars');
  s.step();
  s.step();
  const spares = s.rings().map((m) => m.material);
  spares.forEach((m, i) => differ(m, own[i], `ring ${i} shows a spare`));
  const wired = s.wired.length;
  disposed.clear();
  // the VJ's centre event leaves landbars inside the hero's update, after the land's update of the same frame
  s.step({ events: [{ type: 'vj-centre', name: 'sphere' }] });
  assert.equal(s.heroLayer.centre.active, 'sphere');
  s.rings().forEach((m, i) => {
    assert.ok(!disposed.has(m.material), `ring ${i} draws a material that is not freed`);
    same(m.material, own[i], `ring ${i} draws the land's own material`);
  });
  assert.equal(s.wired.length, wired, 'nothing is wired by the leave');
  // and the way in: a swap inside update shows the spares at once
  s.step({ events: [{ type: 'vj-centre', name: 'landbars' }] });
  s.rings().forEach((m, i) => assert.ok(!disposed.has(m.material) && m.material !== own[i], `ring ${i} draws a live spare`));
  s.layers.dispose();
});

for (const warm of [true, false]) {
  await ok(`a_fill_run_boundary_${warm ? 'warmed' : 'cold'}_while_landbars_shows_changes_only_the_kept_own_material`, async () => {
    const s = worldStack({ world: null, spyHooks: false });
    s.layers.build(5, 'ground');
    s.step({ dt: 0 });
    const ctx = s.layers.ctx;
    const own = s.rings().map((m) => m.material);
    s.heroLayer.centre.swap('landbars');
    s.step();
    const spares = s.rings().map((m) => m.material);
    const colourNodes = spares.map((m) => m.colorNode);
    const positionNodes = spares.map((m) => m.positionNode);
    // the fill kit's two calls at a run boundary: the pair's colour hook warmed one run ahead (or not), then taken
    let calls = 0;
    const pair = (node) => { calls++; return node; };
    let taken = [];
    if (warm) {
      const meshes = ctx.land.warmWorld({ vertex: ctx.world.vertex, colour: pair, post: ctx.world.post }, null);
      taken = meshes.map((m) => m.material);
      assert.equal(taken.length, 3);
    }
    ctx.world.colour = pair;
    disposed.clear();
    ctx.land.applyWorld();
    s.rings().forEach((m, i) => {
      same(m.material, spares[i], `ring ${i} still shows its spare`);
      assert.ok(!disposed.has(spares[i]), `ring ${i}: the spare on show is not freed`);
      same(spares[i].colorNode, colourNodes[i], `ring ${i}: the spare is not rewired`);
      same(spares[i].positionNode, positionNodes[i], `ring ${i}: the spare keeps the bars hook`);
    });
    assert.equal(calls, warm ? 3 : 3, 'the pair\'s colour hook went into the kept own materials only');
    s.step();
    for (let i = 0; i < 3; i++) assert.ok(!disposed.has(spares[i]), 'still alive a frame later');
    // the leave: the land's material is the current fill's, and nothing leaked
    s.step({ events: [{ type: 'vj-centre', name: 'sphere' }] });
    s.rings().forEach((m, i) => {
      if (warm) same(m.material, taken[i], `ring ${i} shows the warmed pair's material`);
      else same(m.material, own[i], `ring ${i} shows its own material, wired for the pair`);
      assert.ok(!disposed.has(m.material), `ring ${i}: not freed`);
    });
    if (warm) for (const m of own) assert.ok(disposed.has(m), 'the replaced own material was freed once, not leaked');
    assert.equal(ctx.land.bars, null);
    s.layers.dispose();
    for (let i = 0; i < 6; i++) await Promise.resolve();
    if (warm) for (const m of taken) assert.equal(disposeCount.get(m), 1, 'the taken pair material is freed once, with the land');
  });
}

for (const world of ['grid', 'data']) {
  await ok(`${world}_with_landbars_on_show_holds_the_fills_pair_and_lets_it_swap_at_the_leave`, () => {
    const s = worldStack({ world, spyHooks: false });
    s.layers.build(5, world);
    s.step({ dt: 0 });
    const ctx = s.layers.ctx;
    assert.equal(ctx.fill.busy(), false, 'idle with the land\'s own material on show');
    s.heroLayer.centre.swap('landbars');
    s.step();
    assert.equal(s.heroLayer.centre.active, 'landbars');
    assert.equal(ctx.fill.busy(), true, 'the spares on show read the pair on show: no swap, no warm of the next pair');
    s.heroLayer.centre.swap('sphere');
    s.step();
    assert.equal(ctx.fill.busy(), false, 'the swap and the warm run again at the leave');
    s.layers.dispose();
  });
}

for (const world of ['grid', 'data']) {
  await ok(`${world}_landbars_across_a_run_boundary_holds_the_pair_and_its_edge_and_swaps_at_the_leave`, () => {
    const s = worldStack({ world, spyHooks: false });
    s.layers.build(5, world);
    s.step({ dt: 0 });
    const ctx = s.layers.ctx;
    const kit = ctx.fill;
    for (let i = 0; i < 12; i++) s.step();
    s.heroLayer.centre.swap('landbars');
    s.step();
    assert.equal(s.heroLayer.centre.active, 'landbars');
    const colour0 = ctx.world.colour;
    const a0 = kit.surface.a;
    const b0 = kit.surface.b;
    const edge = kit.uniforms().edge;
    // a section change cuts the run short: the camera reaches the next run within a few seconds
    s.director.state.sections += 1;
    let i = 0;
    for (; i < 900 && kit.surface.a === a0 && kit.surface.b === b0; i++) s.step();
    assert.ok(i < 900, `the run moved (${a0},${b0} -> ${kit.surface.a},${kit.surface.b}) after ${i} frames`);
    for (let k = 0; k < 5; k++) s.step();
    const depth = Math.abs(s.rig.cam.z);
    assert.equal(ctx.world.colour, colour0, 'no swap while landbars shows: the spares keep the pair on show');
    assert.notEqual(edge.value, kit.surface.edge, 'the shared edge stays the pair on show\'s, not the new run\'s');
    assert.ok(edge.value <= depth, 'the held edge is behind the camera: the spares show the pair\'s second surface (the run on show) from here on');
    s.heroLayer.centre.swap('sphere');
    s.step();
    s.step();
    assert.notEqual(ctx.world.colour, colour0, 'the swap runs at the leave');
    assert.equal(edge.value, kit.surface.edge, 'and the edge follows the run again');
    s.layers.dispose();
  });
}

await ok('the_layers_tick_the_world_linger_while_the_ground_shows', () => {
  const compiled = [];
  const s = stack('webgl2', { compiled, centre: null, world: null });
  s.layers.build(5, 'sky');
  s.step({ dt: 0 });
  s.step();
  const ctx = s.layers.ctx;
  let freed = 0;
  const piece = { dispose() { freed++; } };
  const was = ctx.atmo.prepare;
  ctx.atmo.prepare = () => ({ root: new T.Group(), post: null, release: () => [piece] });
  s.layers.prepare('ground', 7);
  ctx.atmo.prepare = was;
  assert.ok(compiled.length > 0, 'the ground of seed 7 was made ahead and compiled');
  s.layers.build(7, 'ground');
  assert.equal(s.layers.ctx.world.kind, 'ground');
  for (let i = 1; i <= 3; i++) {
    s.step();
    assert.equal(freed, 0, `update ${i}: the taken twin's piece is kept`);
  }
  s.step();
  assert.equal(freed, 1, 'the fourth update on the ground frees it once');
  s.step();
  assert.equal(freed, 1);
  s.layers.dispose();
});

await ok('a_land_disposed_while_landbars_shows_frees_each_material_once', async () => {
  const s = worldStack({ world: null });
  s.layers.build(5, 'ground');
  s.step({ dt: 0 });
  const own = s.rings().map((m) => m.material);
  s.heroLayer.centre.swap('landbars');
  s.step();
  const spares = s.rings().map((m) => m.material);
  disposeCount.clear();
  s.layers.dispose();
  for (let i = 0; i < 6; i++) await Promise.resolve();
  for (const m of own) assert.equal(disposeCount.get(m), 1, 'the land\'s own material is freed once');
  for (const m of spares) assert.equal(disposeCount.get(m), 1, 'the spare is freed once');
});

await ok('a_twin_sharing_the_spare_set_after_a_budget_fit_shows_the_rings_current_grids', () => {
  const seed = 5;
  const s = worldStack({ world: null, spyHooks: false });
  s.layers.build(seed, 'ground');
  s.step({ dt: 0 });
  const c = s.heroLayer.centre;
  c.swap('landbars');
  const before = s.rings().map((m) => m.geometry);
  s.layers.ctx.land.fit(0.5);
  const now = s.rings().map((m) => m.geometry);
  now.forEach((g, i) => differ(g, before[i], 'the fit made the grids again'));
  c.prepareWorld('ground', seed, sectionOf(seed, 'landbars'));
  assert.equal(c.warm?.name, 'landbars');
  const meshes = s.compiled.at(-1).children[0].children.slice(0, 3);
  meshes.forEach((m, i) => same(m.geometry, now[i], `spare ${i} shows the ring's current grid`));
  s.layers.dispose();
});

await ok('motion_amp_is_full_at_full_and_calm_at_calm_still_and_reduced_motion', () => {
  const lb = spy('landbars');
  try {
    const amps = {};
    for (const motion of ['full', 'calm', 'still']) {
      const sl = stack('webgl2', { centre: 'landbars' });
      sl.step({ dt: 0, motion });
      for (let i = 0; i < 3; i++) sl.step({ live: true, motion });
      amps[motion] = lb.made.at(-1).kind.probe().shared.uniforms.amp.value;
      sl.layers.dispose();
    }
    assert.deepEqual([amps.full, amps.calm, amps.still], [1, 0.6, 0.6]);
    assert.equal(motionAmp({ calm: 0 }), 1);
    assert.equal(motionAmp({ calm: 1 }), 0.6);
  } finally {
    lb.restore();
  }
});

await ok('the_ring_reads_the_lows_near_and_the_highs_far', () => {
  assert.equal(ringBin(0), 0);
  assert.equal(ringBin(LANDBARS.rings - 1), 63);
  assert.ok(Math.abs(BIN_PER_RING * (LANDBARS.rings - 1) - 63) < 1e-9);
  let last = -1;
  for (let r = 0; r < LANDBARS.rings; r++) { assert.ok(ringBin(r) > last, `ring ${r} reads a higher bin`); last = ringBin(r); }
  assert.equal(ringBin(-3), 0);
  assert.equal(ringBin(500), 63);
});

await ok('a_fresh_build_of_the_same_seed_twice_is_the_same_for_both_kinds_and_the_seed_moves_it', () => {
  const run = (seed, kind) => {
    const k = spy(kind);
    try {
      const s = stack('webgl2', { seed, centre: kind });
      s.step({ dt: 0 });
      for (let i = 0; i < 12; i++) s.step({ live: true });
      const rec = JSON.stringify([s.layers.ctx.hero.pos, s.layers.ctx.hero.at.size, s.layers.ctx.hero.px]);
      const p = k.made.at(-1).kind.probe();
      const mark = [p.own.ring, [...p.place ? [p.place.x, p.place.y, p.place.z] : []]];
      s.layers.dispose();
      return JSON.stringify([rec, mark]);
    } finally {
      k.restore();
    }
  };
  for (const kind of ['landbars']) {
    const a = run(7, kind);
    assert.equal(run(7, kind), a, `${kind}: built twice, the same`);
    assert.notEqual(run(8, kind), a, `${kind}: the seed moves it`);
  }
});

// --------------------------------------------------------------------------------------- the world filter
await ok('landbars_is_not_picked_where_there_is_no_land_and_a_forced_word_still_shows_it', () => {
  for (const world of ['sky', 'space', 'underwater', 'tunnel']) {
    for (let seed = 1; seed <= 100; seed++) for (let k = 0; k < 40; k++) assert.notEqual(centreAt(seed, k, world), 'landbars');
  }
  const s = stack('webgl2', { centre: 'landbars', world: 'ground' });
  s.step({ dt: 0 });
  assert.equal(s.heroLayer.centre.active, 'landbars');
  s.layers.dispose();
});

console.log(`voidgarden-centre-bars: ${n} passed`);
