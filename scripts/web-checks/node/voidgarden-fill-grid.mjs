/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the grid world's fill (themes/voidgarden/worlds/fill/grid.js, tsl/grid.js, the grid module's hooks): the
// seven lattice surfaces and their schedule, the five set pieces (their geometry keeps the flight's corridor free, the
// placer puts each one), the nodes life (the beat, the Motion level, no allocation), and the real world runtime's record:
// the fill is made ahead (prepare), a take builds nothing, a dropped prepare frees only its own build and a world jump
// into and out of the grid leaves nothing behind. All against the real worlds/index.js and the real kit.
// Run: node voidgarden-fill-grid.mjs [part of a case's name].
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  BAR_Z, CELL, CLEAR, fillCell, pieceNames, pieceWord, placePieces, runAt, surfaceAt, surfaceNames, surfaceWord,
} from '../../../bins/svolderd/web/themes/voidgarden/worlds/fill.js';
import { createFillKit } from '../../../bins/svolderd/web/themes/voidgarden/worlds/fill-kit.js';
import { createModules, createWorldRuntime } from '../../../bins/svolderd/web/themes/voidgarden/worlds/index.js';
import gridFill, { gridInk } from '../../../bins/svolderd/web/themes/voidgarden/worlds/fill/grid.js';
import { GRID_SURFACES, wireMaterial } from '../../../bins/svolderd/web/themes/voidgarden/tsl/grid.js';
import { debugOf } from '../../../bins/svolderd/web/themes/voidgarden/debug.js';
import { terrainNodes, createTerrain } from '../../../bins/svolderd/web/themes/voidgarden/layers/land.js';

const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
const T0 = await import(`${WEB}vendor/three.webgpu.js`);
const S = await import(`${WEB}vendor/three.tsl.js`);

let n = 0;
const only = process.argv[2];
const ok = async (name, fn) => {
  if (only && !name.includes(only)) return;
  await fn();
  n++;
  console.log('ok', name);
};
const read = (f) => readFileSync(new URL(WEB + f, import.meta.url), 'utf8');
const settle = () => new Promise((resolve) => { setImmediate(resolve); });

// ---------------------------------------------------------------- resources by owner: who made each, how often freed

let current = 0;
let seq = 0;
const owners = new Map();
const freed = new Map();
const countFree = (proto) => {
  const real = proto.dispose;
  proto.dispose = function counted(...args) {
    if (owners.has(this)) freed.set(this, (freed.get(this) ?? 0) + 1);
    return real.apply(this, args);
  };
};
class Mesh extends T0.InstancedMesh {
  constructor(...args) { super(...args); owners.set(this, current); }
}
countFree(T0.BufferGeometry.prototype);
countFree(T0.Material.prototype);
countFree(T0.InstancedMesh.prototype);
const T = { ...T0, InstancedMesh: Mesh };
const tagged = (make) => (...args) => { const r = make(...args); owners.set(r, current); return r; };
const spec = gridFill;
for (const k of Object.keys(spec.pieces)) {
  spec.pieces[k].geometry = tagged(spec.pieces[k].geometry);
  spec.pieces[k].material = tagged(spec.pieces[k].material);
}
const freedBy = (owner) => [...owners].filter(([r, o]) => o === owner && (freed.get(r) ?? 0) > 0).length;
const madeBy = (owner) => [...owners].filter(([, o]) => o === owner).length;
const overFreed = () => [...freed].filter(([r, k]) => k > 1 && owners.has(r)).length;

/** A context for the real runtime: real three and TSL, the land's nodes, a fake scene and renderer hooks. */
function makeCtx(seed = 7) {
  const ctx = { T, S, caps: { tier: 'webgl2' } };
  ctx.u = {};
  for (const k of ['bass', 'mid', 'high', 'frost', 'fade', 'time', 'loud', 'light']) ctx.u[k] = S.uniform(0);
  ctx.u.colA = S.uniform(new T.Color('#7fe0ff'));
  ctx.u.colB = S.uniform(new T.Color('#ff7a4d'));
  ctx.lib = { frost: (c) => c, finish: (c) => c };
  ctx.land = {
    nodes: terrainNodes(Object.assign(ctx, { gpu: {}, lib: { ...ctx.lib, uniformBlock: () => ({}) } })),
    mirror: createTerrain(seed),
    applyWorld() {},
    warmWorld() { return []; },
    releaseWorld() {},
  };
  ctx.lib = { frost: (c) => c, finish: (c) => c };
  ctx.atlas = new T.DataTexture(new Uint8Array(4), 1, 1);
  ctx.scene = new T.Scene();
  ctx.camera = {};
  ctx.chain = { applyWorld() {}, warmWorld() { return Promise.resolve(); }, releaseWorld() {} };
  const compiles = [];
  let gate = null;
  ctx.gpu = {
    compile: (scene) => {
      compiles.push(scene.children.map((c) => c.name));
      // three's compileAsync skips a hidden object: everything warmed ahead is visible while the compile runs
      let hidden = 0;
      scene.traverse((o) => { if (o.visible === false) hidden++; });
      ctx.hiddenAtCompile = Math.max(ctx.hiddenAtCompile ?? 0, hidden);
      return new Promise((resolve) => { gate = resolve; });
    },
  };
  ctx.terrain = { riverX: () => 0, height: () => 0 };
  ctx.compiles = compiles;
  ctx.finishCompile = () => gate?.();
  return ctx;
}
let clock = 0;
const frame = ({
  z = -50, loud = 0.5, energy = 0.5, sections = 0, dt = 1 / 30, events = [], level = 1, ts = 1,
} = {}) => ({
  t: 1,
  dt,
  cam: { x: 0, y: 6, z },
  events,
  vj: { level, journey: { kind: null } },
  u: { time: (clock += ts * dt), loud, light: 1 },
  director: { groove: { energy }, sections },
  budget: { wfx: true },
  wfx: true,
});

/** The real runtime with the real modules, its fill kit's builds counted by owner. */
function runtime(seed = 7) {
  const ctx = makeCtx(seed);
  const rt = createWorldRuntime(ctx, createModules());
  for (const name of ['prepare', 'build']) {
    const real = ctx.fill[name];
    ctx.fill[name] = (...args) => {
      current = ++seq;
      try { return real(...args); } finally { current = 0; }
    };
  }
  rt.select('ground');
  rt.build(1);
  return { ctx, rt };
}

// ---------------------------------------------------------------- the surfaces

await ok('the_grid_registers_seven_surfaces_the_old_four_first_and_each_is_a_node', () => {
  assert.deepEqual(surfaceNames('grid'), ['square', 'diamond', 'triangle', 'nodes', 'hex', 'polar', 'scanline']);
  assert.ok(surfaceNames('grid').length >= 4);
  const ctx = makeCtx();
  const uvw = {
    zc: S.float(-40), p: S.vec2(3, -40), q: S.vec2(1, -13), w: S.float(0.02), dist: S.float(40), tone: S.vec3(1, 0.5, 0.2),
    centre: S.vec2(0, -30), cell: S.float(3), major: S.float(5), hit: S.float(0),
  };
  for (const [name, fn] of Object.entries(GRID_SURFACES)) {
    const out = fn(ctx, uvw);
    assert.ok(out.isNode, `${name} is a node`);
  }
  assert.equal(surfaceWord('grid:hex')?.surface, 'hex');
  assert.equal(surfaceWord('grid:polar')?.world, 'grid');
  assert.equal(surfaceWord('grid:round'), null);
});

await ok('a_visit_is_never_one_surface_and_every_surface_shows_over_seeds', () => {
  const seen = new Set();
  for (let seed = 1; seed <= 40; seed++) {
    const first = new Set();
    for (let bar = 0; bar < 12; bar += 0.5) first.add(surfaceAt(seed, 'grid', bar * BAR_Z, 0).a);
    assert.ok(first.size >= 2, `seed ${seed}: 12 bars hold ${first.size} surface`);
    for (let bar = 0; bar < 60; bar += 1) seen.add(surfaceAt(seed, 'grid', bar * BAR_Z, 0).a);
  }
  assert.equal(seen.size, 7, 'every surface is picked');
  const run = runAt(3, 'grid', 0, 0, { a: 0, b: 0, end: 0 });
  assert.ok(run.end >= 2 * BAR_Z && run.end <= 6 * BAR_Z);
});

await ok('the_words_force_a_surface_and_a_piece_and_the_old_style_words_still_parse', () => {
  assert.deepEqual(debugOf('?vg-debug=world:grid,grid:hex,piece:canyon').unknown, []);
  assert.deepEqual(debugOf('?vg-debug=world:grid,grid:diamond').unknown, []);
  assert.deepEqual(debugOf('?vg-debug=world:grid,grid:synthwave').unknown, []);
  assert.deepEqual(debugOf('?vg-debug=world:grid,piece:nonesuch').unknown, ['piece:nonesuch']);
  assert.equal(debugOf('?vg-debug=world:grid,grid:polar').surface.surface, 'polar');
  for (const name of pieceNames('grid')) assert.equal(pieceWord(`piece:${name}`), name);
});

// ---------------------------------------------------------------- the pieces

await ok('the_five_pieces_are_one_instanced_draw_each_and_each_geometry_is_whole', () => {
  assert.deepEqual(pieceNames('grid'), ['canyon', 'room', 'pyramids', 'arch', 'mountains']);
  const ctx = makeCtx();
  for (const name of pieceNames('grid')) {
    const p = spec.pieces[name];
    const g = p.geometry(T0);
    const pos = g.getAttribute('position');
    assert.ok(pos.count >= 6 && pos.count % 3 === 0, `${name}: triangles (${pos.count})`);
    let bad = 0;
    for (const v of pos.array) if (!Number.isFinite(v)) bad++;
    assert.equal(bad, 0, `${name}: every coordinate finite`);
    const m = p.material(ctx);
    assert.ok(m.transparent && m.depthWrite === false, `${name}: additive light, no depth write`);
    assert.equal(m.blending, T0.AdditiveBlending);
    assert.ok(m.colorNode?.isNode);
    g.dispose();
    m.dispose();
  }
});

await ok('the_flight_s_corridor_stays_open_in_every_around_piece_at_the_smallest_scale', () => {
  // the camera is near the flight line, at most a few units off it, and the line moves up to ~17 units across a piece's length:
  // no vertex that low stands within CLEAR + that of the corridor
  const reach = CLEAR + 8;
  const low = (y) => y > -12 && y < 22;
  for (const name of ['canyon', 'room', 'pyramids', 'mountains']) {
    const p = spec.pieces[name];
    assert.equal(p.place, 'around');
    const g = p.geometry(T0);
    const a = g.getAttribute('position').array;
    let near = Infinity;
    for (let i = 0; i < a.length; i += 3) if (low(a[i + 1])) near = Math.min(near, Math.abs(a[i]));
    assert.ok(near * p.size[0] >= reach, `${name}: nearest low vertex ${near * p.size[0]} from the line`);
    g.dispose();
  }
  const arch = spec.pieces.arch;
  assert.ok(0.93 * arch.size[0] >= CLEAR + 2, 'the arch opens at least the camera\'s clearance');
  // nothing sits on the ground's own level through the corridor: the room's lintel is above the camera
  const room = spec.pieces.room.geometry(T0).getAttribute('position').array;
  let lowest = Infinity;
  for (let i = 0; i < room.length; i += 3) if (Math.abs(room[i]) < 20) lowest = Math.min(lowest, room[i + 1]);
  assert.ok(lowest >= 24, `the room's lintel is at ${lowest}`);
});

await ok('the_placer_puts_every_kind_over_seeds_on_the_line_and_a_forced_kind_alone', () => {
  const seen = {};
  const into = { kind: '', z: 0, x: 0, y: 0, rot: 0, scale: 1 };
  for (let seed = 1; seed <= 30; seed++) {
    for (const piece of placePieces(seed, 'grid', 0, 4000, 0.6)) {
      seen[piece.kind] = (seen[piece.kind] ?? 0) + 1;
      assert.equal(piece.x, 0);
      assert.equal(piece.y, 0);
      assert.equal(piece.rot, 0, 'faces the flight');
      assert.ok(piece.scale >= spec.pieces[piece.kind].size[0] && piece.scale <= spec.pieces[piece.kind].size[1]);
    }
  }
  assert.deepEqual(Object.keys(seen).sort(), [...pieceNames('grid')].sort());
  for (const name of pieceNames('grid')) {
    for (let c = 0; c < 200; c++) if (fillCell(into, 3, 'grid', c, 0.9, name)) assert.equal(into.kind, name);
  }
  // pure: the same cell, the same piece, whatever else is asked
  const a = placePieces(5, 'grid', 0, 2000, 0.5);
  const b = placePieces(5, 'grid', -500, 4000, 0.5).filter((p) => p.z >= 0 && p.z <= 2000 + CELL);
  assert.deepEqual(a.filter((p) => p.z < 2000), b.filter((p) => p.z < 2000));
});

await ok('a_piece_pattern_reads_the_geometry_and_not_the_instanced_position', () => {
  // `positionLocal` is the position after the instance's matrix (world space here): the patterns need the piece's own frame
  const ctx = makeCtx();
  let got = null;
  const m = wireMaterial(ctx, gridInk(ctx), (SS, local) => { got = local; return SS.float(1); });
  assert.equal(got, S.positionGeometry, 'the pattern gets the position attribute');
  assert.notEqual(got, S.positionLocal);
  assert.equal(m.forceSinglePass, true, 'additive light is one pass, not a back and a front');
  assert.ok(!/positionLocal/.test(read('tsl/grid.js').replace(/\/\/.*$/gm, '')), 'tsl/grid.js never reads positionLocal');
});

await ok('the_arch_legs_go_below_the_ground_and_each_ink_is_the_mount_own', () => {
  const g = spec.pieces.arch.geometry(T);
  g.computeBoundingBox();
  assert.ok(g.boundingBox.min.y < -0.1, `the half ring's legs go under the ground: ${g.boundingBox.min.y}`);
  const a = makeCtx();
  const b = makeCtx();
  a.fill = {};
  b.fill = {};
  assert.equal(gridInk(a), gridInk(a), 'one record to a mount');
  assert.notEqual(gridInk(a), gridInk(b), 'another mount has its own');
  const stage = Object.create(a);
  assert.equal(gridInk(stage), gridInk(a), 'a scratch stage reads its mount\'s record');
});

// ---------------------------------------------------------------- the life

/** A kit with the grid's fill built and its life's update in hand. */
function nodesLife(seedOf = 7) {
  const ctx = makeCtx();
  ctx.terrain = { height: (x) => x * 0, flightX: () => 0 };
  const kit = createFillKit(ctx);
  ctx.fill = kit;
  const mod = { name: 'grid', fill: spec };
  kit.build(mod, seedOf);
  const live = kit.live;
  const life = live.lives[0];
  return { ctx, kit, live, life };
}

await ok('the_nodes_are_one_pooled_instanced_draw_seeded_and_the_same_twice', () => {
  const a = nodesLife(7);
  const b = nodesLife(7);
  const c = nodesLife(8);
  const mesh = (x) => x.live.root.children.find((o) => o.name === 'fill-nodes');
  for (const x of [a, b, c]) {
    x.life.update(x.ctx, frame({ z: -400 }), x.live.kit);
    assert.ok(mesh(x), 'one mesh');
  }
  const read = (x) => Array.from(mesh(x).instanceMatrix.array.subarray(0, mesh(x).count * 16));
  assert.ok(mesh(a).count > 0 && mesh(a).count <= 28, `${mesh(a).count} nodes`);
  assert.deepEqual(read(a), read(b), 'the same seed, the same nodes');
  assert.notDeepEqual(read(a), read(c), 'another seed, other nodes');
  assert.equal(mesh(a).instanceMatrix.array.length, 28 * 16, 'sized once');
});

await ok('a_beat_swells_the_nodes_and_lights_the_pieces_and_still_mute_and_pause_hold_them_still', () => {
  const x = nodesLife(7);
  const ink = gridInk(x.ctx);
  const beat = (level) => frame({ z: -400, level, events: [{ type: 'beat', beat: 4 }] });
  x.life.update(x.ctx, frame({ z: -400 }), x.live.kit);
  assert.equal(ink.glow.value, 0, 'no beat, no glow');
  x.life.update(x.ctx, beat(1), x.live.kit);
  const full = ink.glow.value;
  assert.ok(full > 0.9, `a downbeat lights the lines: ${full}`);
  x.life.update(x.ctx, frame({ z: -400, dt: 0.5 }), x.live.kit);
  assert.ok(ink.glow.value < full * 0.5, 'it decays');
  x.life.update(x.ctx, beat(0.5), x.live.kit);
  assert.ok(ink.glow.value > 0 && ink.glow.value <= 0.5 + 1e-9, 'Calm halves it');
  for (const level of [0]) {
    x.life.update(x.ctx, beat(level), x.live.kit);
    assert.equal(ink.glow.value, 0, 'Still: none');
  }
  const f = beat(1);
  f.cues = { mute: true };
  x.life.update(x.ctx, f, x.live.kit);
  assert.equal(ink.glow.value, 0, 'muted: none');
  const g = beat(1);
  g.cues = { pause: true };
  x.life.update(x.ctx, g, x.live.kit);
  assert.equal(ink.glow.value, 0, 'paused: none');
  // an event that is not a beat does nothing
  x.life.update(x.ctx, frame({ z: -400, events: [{ type: 'snare' }] }), x.live.kit);
  assert.equal(ink.glow.value, 0);
});

await ok('nothing_in_a_step_allocates_and_nothing_drawn_is_random', () => {
  const body = (text, head) => {
    const at = text.indexOf(head);
    assert.ok(at > 0, head);
    let depth = 0;
    let started = false;
    for (let i = text.indexOf('{', at); i < text.length; i++) {
      if (text[i] === '{') { depth++; started = true; }
      if (text[i] === '}') depth--;
      if (started && depth === 0) return text.slice(at, i + 1).replace(/\/\/.*$/gm, '');
    }
    return '';
  };
  const fillSrc = read('worlds/fill/grid.js');
  const step = body(fillSrc, '    update(ctx, frame) {');
  assert.ok(step.length > 400);
  assert.ok(!/\bnew\b|=>|[=(,]\s*\[|[=(,]\s*\{|function\b|`|\.map\(|\.filter\(|\bfor\s*\([^;)]*\bof\b/.test(step), `the life's step allocates:\n${step}`);
  const node = body(fillSrc, 'const node = (z) => {');
  assert.ok(!/\bnew\b|=>|\[|\{\s*\w+:/.test(node.slice(node.indexOf('{') + 1)));
  const gridSrc = read('worlds/grid.js');
  const update = body(gridSrc, '    update(ctx, frame) {');
  assert.ok(!/\bnew\b|=>|[=(,]\s*\[|[=(,]\s*\{|function\b|\bfor\s*\([^;)]*\bof\b/.test(update), 'the world\'s step allocates');
  for (const f of ['worlds/fill/grid.js', 'tsl/grid.js', 'worlds/grid.js']) {
    assert.ok(!/Math\.random|Date\.now|performance\.now/.test(read(f)), `${f}: nothing random or timed`);
  }
  // the scan catches an allocation and an iterator
  assert.ok(/\bfor\s*\([^;)]*\bof\b/.test('for (const e of events) {}'));
  assert.ok(/[=(,]\s*\{/.test('x = { a: 1 }'));
});

// ---------------------------------------------------------------- the real runtime's record

const WF = () => frame({ z: -50 });

/** Updates a number of frames through the runtime. */
const run = (rt, count, z0 = -50) => { for (let i = 0; i < count; i++) rt.update(frame({ z: z0 - i * 4 })); };

await ok('the_fill_is_made_ahead_through_the_real_record_and_the_compile_sees_it', async () => {
  const { ctx, rt } = runtime();
  const before = seq;
  rt.prepare('grid', 7, WF());
  assert.equal(seq, before + 1, 'one prepare through the kit');
  const names = ctx.compiles[0];
  assert.ok(names.includes('fill'), `the compile sees the fill root: ${names}`);
  assert.equal(ctx.hiddenAtCompile ?? 0, 0, 'nothing in the compiled scene is hidden (the compile skips it)');
  assert.equal(ctx.scene.children.length, 0, 'nothing in the live scene');
  const made = madeBy(before + 1);
  assert.ok(made >= 10, `the prepared build made its pieces: ${made}`);
  ctx.finishCompile();
  await settle();
  rt.dispose();
});

await ok('a_take_adopts_the_prepared_fill_with_zero_builds_and_leaving_frees_it_once', async () => {
  const { ctx, rt } = runtime();
  rt.prepare('grid', 7, WF());
  const prepared = seq;
  const made = madeBy(prepared);
  ctx.finishCompile();
  await settle();
  const buildsBefore = [...owners.keys()].length;
  rt.select('grid');
  rt.build(7);
  assert.equal([...owners.keys()].length, buildsBefore, 'builds at the take: 0');
  assert.equal(ctx.fill.live.seed, 7);
  assert.equal(ctx.scene.children.filter((o) => o.name === 'fill').length, 1, 'the prepared root is the live one');
  assert.ok(ctx.world.fillWire && typeof ctx.world.fillWire.colour === 'function', 'the world wired the pairs');
  run(rt, 8);
  assert.equal(freedBy(prepared), 0, 'nothing of it freed while it is live');
  const nodes = ctx.fill.live.root.children.find((o) => o.name === 'fill-nodes');
  assert.ok(nodes && nodes.count > 0, 'the nodes draw');
  rt.update(frame({ z: -120, events: [{ type: 'beat', beat: 4 }] }));
  assert.ok(gridInk(ctx).glow.value > 0.5, 'a beat lit the lines');
  rt.select('ground');
  assert.equal(freedBy(prepared), made, 'leaving frees all of it');
  assert.equal(overFreed(), 0, 'each resource once');
  assert.equal(ctx.scene.children.filter((o) => o.name === 'fill').length, 0);
  assert.equal(gridInk(ctx).glow.value, 0, 'the glow is put back');
  rt.dispose();
});

await ok('a_dropped_prepare_frees_only_its_own_build_late_and_never_the_live_fill', async () => {
  const { ctx, rt } = runtime();
  rt.select('grid');
  rt.build(5);
  run(rt, 6);
  const live = seq;
  const liveMade = madeBy(live);
  assert.ok(liveMade >= 10);
  // the next world, with a fill of its own, is made ahead and dropped
  rt.prepare('tunnel', 6, WF());
  const other = seq;
  rt.prepare(null);
  assert.equal(freedBy(live), 0, 'the live fill is untouched');
  ctx.finishCompile();
  await settle();
  assert.equal(freedBy(live), 0, 'and after the compile');
  assert.equal(overFreed(), 0);
  // the other way: the grid made ahead beside a world with no fill, then dropped before it is taken
  rt.select('ground');
  rt.build(1);
  rt.prepare('grid', 9, WF());
  const mine = seq;
  const made = madeBy(mine);
  assert.ok(made >= 10);
  rt.prepare(null);
  assert.equal(freedBy(mine), 0, 'its resources wait for the compile that reads them');
  ctx.finishCompile();
  await settle();
  assert.equal(freedBy(mine), made, 'then exactly its own are freed');
  assert.equal(overFreed(), 0, 'each resource once');
  assert.ok(other > live);
  // a grid made ahead and dropped never lit the lines, so it leaves the mount's glow alone (the live record is shared with the stage)
  rt.select('ground');
  rt.build(1);
  rt.prepare('grid', 9, WF());
  gridInk(ctx).glow.value = 0.7;
  rt.prepare(null);
  ctx.finishCompile();
  await settle();
  assert.equal(gridInk(ctx).glow.value, 0.7, 'a dropped prepare leaves the glow alone');
  rt.dispose();
});

await ok('a_world_jump_into_and_out_of_the_grid_leaves_nothing_and_a_cold_take_builds_its_own', async () => {
  const { ctx, rt } = runtime();
  for (const via of ['ground', 'tunnel', 'ground']) {
    // into the grid cold (nothing made ahead), a few frames, out to `via`
    rt.select('grid');
    rt.build(3);
    const mine = seq;
    run(rt, 10);
    assert.ok(ctx.fill.live && ctx.fill.live.world === 'grid');
    assert.equal(ctx.world.kind, 'grid');
    rt.select(via);
    rt.build(4);
    assert.equal(ctx.world.kind, via);
    assert.equal(freedBy(mine), madeBy(mine), `out to ${via}: all of the grid's build is freed`);
    assert.equal(ctx.scene.children.filter((o) => o.name === 'fill-nodes').length, 0);
  }
  assert.equal(overFreed(), 0);
  // another seed taken after a prepare: its own build, the prepared one freed once its compile settled
  rt.select('ground');
  rt.build(1);
  rt.prepare('grid', 7, WF());
  const prepared = seq;
  rt.select('grid');
  rt.build(8);
  assert.equal(ctx.fill.live.seed, 8);
  assert.equal(freedBy(prepared), 0, 'not under its compile');
  ctx.finishCompile();
  await settle();
  run(rt, 6);
  assert.equal(freedBy(prepared), madeBy(prepared));
  rt.dispose();
});

await ok('the_colour_hook_is_wired_per_pair_and_a_pair_s_hook_is_the_same_function', () => {
  const { ctx, rt } = runtime();
  rt.select('grid');
  rt.build(7);
  const first = ctx.world.colour;
  assert.notEqual(first, undefined);
  const lit = first(S.vec4(0.2, 0.3, 0.4, 1));
  assert.ok(lit.isNode);
  const wire = ctx.world.fillWire;
  const pair = ctx.fill.initialPair('grid', 7);
  assert.equal(wire.colour(pair.a, pair.b), first, 'the kit asks the same function for the same pair');
  assert.notEqual(wire.colour(0, 4), wire.colour(4, 0));
  for (const surface of surfaceNames('grid')) {
    const i = surfaceNames('grid').indexOf(surface);
    assert.ok(wire.colour(i, (i + 1) % 7)(S.vec4(0.1, 0.1, 0.1, 1)).isNode, surface);
  }
  rt.dispose();
});

await ok('a_still_is_the_same_twice_the_pieces_and_the_nodes_of_a_fresh_build_equal_a_second_one', () => {
  const draw = () => {
    const { ctx, rt } = runtime();
    rt.select('grid');
    rt.build(7);
    rt.update(frame({ z: -300 }));
    const mats = [];
    for (const m of ctx.fill.live.root.children) mats.push([m.name, m.count, Array.from(m.instanceMatrix.array.subarray(0, m.count * 16))]);
    rt.dispose();
    return mats;
  };
  assert.deepEqual(draw(), draw());
});

console.log(`${n} ok`);
