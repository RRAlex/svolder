// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later
// Node harness for the sky world's fill (themes/voidgarden/worlds/fill/sky.js, tsl/sky.js, worlds/sky.js): four surfaces of the
// cloud sea, six set pieces and the lightning that lives in the clouds. The real three.js and TSL build the geometry and the
// material graphs here (no renderer); the world record is the real worlds/index.js and the kit the real fill kit, so the cases
// on the made-ahead hand-over run the code that ships. Run: node voidgarden-fill-sky.mjs [part of a case's name].
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  fillOf, pieceNames, pieceWord, placePieces, surfaceNames, surfaceWord, registerFill,
} from '../../../bins/svolderd/web/themes/voidgarden/worlds/fill.js';
import { BLEND } from '../../../bins/svolderd/web/themes/voidgarden/worlds/fill.js';
import { createWorldRuntime, moduleOf } from '../../../bins/svolderd/web/themes/voidgarden/worlds/index.js';
import {
  EASE, REVEAL, SEE, createSky, reachEase, seaLevel,
} from '../../../bins/svolderd/web/themes/voidgarden/worlds/sky.js';
import fill, { blobsGeometry, flashStep, islandGeometry, pulseAt } from '../../../bins/svolderd/web/themes/voidgarden/worlds/fill/sky.js';
import * as sky from '../../../bins/svolderd/web/themes/voidgarden/tsl/sky.js';
import { debugOf } from '../../../bins/svolderd/web/themes/voidgarden/debug.js';
import { cases, n } from './tally.mjs';
import { blockOf } from './fixtures/alloc-scan.mjs';
import { read, words } from './fixtures/tsl-numbers.mjs';

const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
const T = await import(`${WEB}vendor/three.webgpu.js`);
const S = await import(`${WEB}vendor/three.tsl.js`);
const { createLib } = await import(`${WEB}tsl/lib.js`);
const { shading } = await import(`${WEB}layers/sky.js`);

const {
  CANYON, FAR, SURFACES, canyonWallAt, flashOf,
} = sky;
const { ok, okLater } = cases(process.argv[2]);
const settle = () => new Promise((resolve) => { setImmediate(resolve); });
const src = (f) => readFileSync(new URL(WEB + f, import.meta.url), 'utf8');

/** A context of the real namespaces with fakes where the layers and the renderer would be. */
function context() {
  const l = createLib(T, S, 'webgl2');
  const u = l.uniformBlock();
  const gate = {};
  const pending = new Promise((resolve) => { gate.open = resolve; });
  // what the world asks of the layers and the renderer, and what each compile saw (a compile skips a hidden object)
  const calls = {
    apply: 0, warm: 0, compile: 0, seen: [],
  };
  const ctx = {
    T, S,
    gpu: {
      compile: (scene) => {
        calls.compile++;
        const seen = [];
        scene.traverse((o) => { if (o.isInstancedMesh) seen.push(o.visible); });
        calls.seen.push(seen);
        return pending;
      },
    },
    caps: { tier: 'webgl2', floatTargets: true }, lib: l, u, scene: new T.Scene(), camera: {},
    world: { kind: 'x', vertex: (x) => x, colour: (x) => x, post: (x) => x },
    terrain: {
      riverX: () => 0, height: () => 0, flightX: () => 0, ground: { flightX: () => 0, flightY: () => 0, groundY: () => 0 },
    },
    chain: { applyWorld() { calls.apply++; }, warmWorld() { calls.warm++; return Promise.resolve(); }, releaseWorld() {} },
  };
  shading(ctx);
  ctx.land = {
    nodes: { height: () => (x, z) => x.mul(0.1).sin().mul(z.mul(0.1).cos()).mul(8) },
    sync() {}, applyWorld() { calls.apply++; }, warmWorld() { calls.warm++; return []; }, releaseWorld() {},
  };
  return { ctx, gate, calls };
}
const frameOf = ({
  z = 0, t = 3, loud = 0.5, energy = 0.5, events = [], dt = 1 / 30, level = 1, cues = {}, wfx = true, sections = 0,
} = {}) => ({
  cam: {
    x: 0, y: 15, z, lookX: 0, lookY: 9, lookZ: z - 34, roll: 0, fov: 55, aspect: 1.6,
  },
  u: { time: t, loud, bass: 0.3, mid: 0.2, high: 0.2, light: level },
  vj: { level },
  events, cues, section: 'build', wfx, budget: { wfx }, director: { groove: { energy }, sections }, dt,
});

// ---------------------------------------------------------------- the registration and the words

ok('the_sky_registers_four_surfaces_and_six_pieces_with_their_own_words', () => {
  assert.deepEqual([...surfaceNames('sky')], ['cloudsea', 'cloudcanyon', 'nightsea', 'lowsun']);
  assert.deepEqual([...surfaceNames('sky')], [...SURFACES], 'the shader and the registry agree on the order');
  assert.deepEqual([...pieceNames('sky')], ['skyisle', 'cloudpillar', 'cloudanvil', 'farstorm', 'skyhalo', 'sunrays']);
  for (const s of surfaceNames('sky')) assert.deepEqual(surfaceWord(`sky:${s}`), { world: 'sky', surface: s });
  for (const p of pieceNames('sky')) assert.equal(pieceWord(`piece:${p}`), p);
  // no word is a sky mood's (`sky:night`) or another world's piece
  for (const w of ['sky:night', 'sky:storm', 'sky:dusk']) assert.equal(surfaceWord(w), null, `${w} stays a mood`);
  assert.equal(moduleOf('sky').fill, fill, 'the world exposes its fill');
  const d = debugOf('?vg-debug=world:sky,sky:cloudcanyon');
  assert.deepEqual(d.surface, { world: 'sky', surface: 'cloudcanyon' });
  assert.equal(debugOf('?vg-debug=world:sky,piece:farstorm').piece, 'farstorm');
});

ok('the_sky_pieces_are_one_instanced_draw_each_with_their_sides_and_anchors', () => {
  const spec = fillOf('sky');
  for (const [name, p] of Object.entries(spec.pieces)) {
    assert.equal(typeof p.geometry, 'function', name);
    assert.equal(typeof p.material, 'function', name);
    assert.ok(p.weight > 0 && p.radius > 0 && p.size[0] <= p.size[1], name);
  }
  assert.equal(spec.pieces.skyhalo.extras, true, 'the additive rings are effects');
  assert.equal(spec.pieces.sunrays.extras, true, 'and so are the shafts');
  assert.equal(spec.pieces.skyisle.extras ?? false, false);
  // the left and the right of the flight both get a column of cloud
  assert.ok(spec.pieces.cloudpillar.arc[1] < 1 && spec.pieces.cloudanvil.arc[0] > 3);
  const seen = { l: 0, r: 0 };
  for (let seed = 0; seed < 40; seed++) {
    for (const p of placePieces(seed, 'sky', -3000, 1000, 1)) {
      if (p.kind === 'cloudpillar') seen.r += p.x > 0 ? 1 : 0;
      if (p.kind === 'cloudanvil') seen.l += p.x < 0 ? 1 : 0;
    }
  }
  assert.ok(seen.l > 20 && seen.r > 20, `both sides get one (${seen.l}, ${seen.r})`);
  // every piece clears the camera by the placer's rule
  for (const p of placePieces(3, 'sky', -4000, 2000, 1)) assert.ok(Math.hypot(p.x, p.y) >= 12, p.kind);
});

ok('the_geometry_is_valid_and_seeded_by_place_alone', () => {
  const spec = fillOf('sky');
  for (const [name, p] of Object.entries(spec.pieces)) {
    const a = p.geometry(T);
    const b = p.geometry(T);
    const pa = a.attributes.position.array;
    assert.ok(pa.length >= 12 && pa.every(Number.isFinite), `${name}: finite vertices`);
    assert.deepEqual(Array.from(pa), Array.from(b.attributes.position.array), `${name}: a rebuild is the same shape`);
    assert.notEqual(a, b, `${name}: every call makes a new geometry`);
    a.dispose();
    b.dispose();
  }
  const island = islandGeometry(T);
  island.computeBoundingBox();
  assert.ok(island.boundingBox.max.y < 0.3 && island.boundingBox.min.y < -0.9, 'a plateau on a hanging cone');
  const storm = fillOf('sky').pieces.farstorm.geometry(T);
  const veins = storm.attributes.vein.array;
  assert.ok(veins.some((v) => v === 1) && veins.some((v) => v === 0), 'the storm carries a vein of its own');
  assert.equal(fillOf('sky').pieces.cloudpillar.geometry(T).attributes.vein.array.every((v) => v === 0), true);
  assert.ok(blobsGeometry(T, [[0, 0, 0, 1, 1, 1]]).index.count > 0);
});

// ---------------------------------------------------------------- the canyon's numbers

ok('the_canyon_wall_rises_from_a_clear_lane_to_its_top_and_is_the_same_each_side', () => {
  assert.equal(canyonWallAt(0), 0);
  assert.equal(canyonWallAt(CANYON.half), 0, 'the lane is clear');
  assert.equal(canyonWallAt(CANYON.half + CANYON.wall), 1);
  assert.equal(canyonWallAt(500), 1);
  let last = 0;
  for (let d = 0; d < 80; d += 0.5) {
    const v = canyonWallAt(d);
    assert.ok(v >= last - 1e-12, 'it only rises outward');
    assert.equal(v, canyonWallAt(-d), 'the same on both sides');
    last = v;
  }
  assert.ok(CANYON.height > 20 && CANYON.half >= 20, 'walls taller than the camera at 11 to 14 units, a lane it flies in');
});

// ---------------------------------------------------------------- the lightning

ok('the_lightning_is_pure_seeded_and_rolls_on_snares_never_on_a_clock_over_silence', () => {
  for (let seed = 0; seed < 5; seed++) {
    let lit = 0;
    for (let t = 0; t < 120; t += 0.05) {
      const v = pulseAt(seed, t);
      assert.ok(v >= 0 && v <= 1, 'a unit value');
      assert.equal(v, pulseAt(seed, t), 'pure');
      if (v > 0.3) lit++;
    }
    assert.ok(lit > 10, `seed ${seed}: pulses over two minutes (${lit})`);
  }
  assert.notDeepEqual(
    Array.from({ length: 200 }, (_, i) => pulseAt(1, i * 0.1)), Array.from({ length: 200 }, (_, i) => pulseAt(2, i * 0.1)), 'another seed, other pulses',
  );
  const run = (loud, snares, level, steps = 600) => {
    const s = { flash: 0, count: 0 };
    let peak = 0;
    for (let i = 0; i < steps; i++) peak = Math.max(peak, flashStep(s, 1 / 30, i % 6 === 0 ? snares : 0, level, loud, 7, 50 + i / 30));
    return peak;
  };
  assert.equal(run(0, 0, 1), 0, 'silence over a clock: nothing');
  assert.equal(run(0.02, 0, 1), 0, 'a whisper: nothing');
  assert.ok(run(0.6, 0, 1) > 0.4, 'a loud passage lets the seeded pulses through');
  assert.ok(run(0, 1, 1) > 0.6, 'a snare rolls a flash');
  assert.equal(run(0.8, 1, 0), 0, 'Motion Still holds it dark');
  assert.equal(run(0.8, 1, 0.5), run(0.8, 1, 1), 'the state is the same at every level (the level scales what is written, not what decays)');
  const decay = { flash: 1, count: 0 };
  flashStep(decay, 0.2, 0, 1, 0, 7, 0);
  assert.ok(decay.flash < 0.25, 'it decays quickly');
});

ok('the_lightning_life_follows_snare_events_and_holds_for_mute_pause_and_still', () => {
  const { ctx } = context();
  const rt = createWorldRuntime(ctx, { ground: moduleOf('ground'), sky: createSky() });
  rt.select('sky');
  rt.build(7);
  const flash = flashOf(ctx);
  let peak = 0;
  for (let i = 0; i < 90; i++) {
    rt.update(frameOf({ z: -i, t: 20 + i / 30, loud: 0, events: i % 4 === 0 ? [{ type: 'snare' }] : [] }));
    peak = Math.max(peak, flash.value);
  }
  assert.ok(peak > 0.5, `snares light the clouds (${peak})`);
  for (const [name, extra] of [['mute', { cues: { mute: true } }], ['pause', { cues: { pause: true } }], ['still', { level: 0 }]]) {
    let held = 0;
    for (let i = 0; i < 90; i++) {
      rt.update(frameOf({ z: -100 - i, t: 40 + i / 30, loud: 0.8, events: [{ type: 'snare' }, { type: 'peak' }], ...extra }));
      held = Math.max(held, flash.value);
    }
    assert.equal(held, 0, `${name}: nothing launches`);
  }
  rt.select('ground');
  assert.equal(flash.value, 0, 'leaving puts it out');
});

ok('leaving_the_sky_with_the_flash_lit_puts_it_out', () => {
  const { ctx } = context();
  const rt = createWorldRuntime(ctx, { ground: moduleOf('ground'), sky: createSky() });
  rt.select('sky');
  rt.build(7);
  const flash = flashOf(ctx);
  for (let i = 0; i < 40 && flash.value < 0.4; i++) rt.update(frameOf({ z: -i, t: 20 + i / 30, loud: 0, events: [{ type: 'snare' }] }));
  assert.ok(flash.value > 0.4, `a snare lit the clouds just before the world goes (${flash.value})`);
  rt.select('ground');
  assert.equal(flash.value, 0, 'the flash is out when the world is');
});

ok('a_held_time_shows_no_lightning_and_the_flash_goes_on_once_time_runs', () => {
  const { ctx } = context();
  const rt = createWorldRuntime(ctx, { ground: moduleOf('ground'), sky: createSky() });
  rt.select('sky');
  rt.build(7);
  const flash = flashOf(ctx);
  let i = 0;
  for (; i < 40 && flash.value < 0.4; i++) rt.update(frameOf({ z: -i, t: 20 + i / 30, loud: 0, events: [{ type: 'snare' }] }));
  const lit = flash.value;
  assert.ok(lit > 0.4, `a snare lit the clouds (${lit})`);
  for (let k = 0; k < 60; k++) {
    rt.update(frameOf({ z: -i, t: 20 + i / 30, loud: 0, dt: 0 }));
    assert.equal(flash.value, 0, 'a stutter holds no flash on the screen');
  }
  rt.update(frameOf({ z: -i, t: 20 + i / 30, loud: 0 }));
  assert.ok(flash.value > 0 && flash.value < lit, `what was left of it falls away (${flash.value})`);
});

ok('calm_gives_half_the_light_of_full_at_any_frame_rate', () => {
  const peak = (level, dt) => {
    const { ctx } = context();
    const rt = createWorldRuntime(ctx, { ground: moduleOf('ground'), sky: createSky() });
    rt.select('sky');
    rt.build(9);
    const flash = flashOf(ctx);
    let top = 0;
    for (let i = 0; i < 60 / dt / 6; i++) {
      rt.update(frameOf({
        z: -i, t: 20 + i * dt, dt, level, loud: 0, events: i % 5 === 0 ? [{ type: 'snare' }] : [],
      }));
      top = Math.max(top, flash.value);
    }
    return top;
  };
  for (const dt of [1 / 30, 1 / 60]) {
    const full = peak(1, dt);
    const calm = peak(0.5, dt);
    assert.ok(full > 0.5, `Full lights the clouds at ${Math.round(1 / dt)} fps (${full})`);
    assert.ok(Math.abs(calm - full / 2) < 1e-9, `Calm is half of Full at ${Math.round(1 / dt)} fps (${calm} of ${full})`);
  }
});

ok('nothing_allocates_in_the_lightning_step_or_the_world_step_and_no_hook_is_set_by_assignment_on_a_foreign_object', () => {
  const ALLOCATES = /[=(,:?]\s*[{[]|\bnew\b|=>|\bfunction\b|`|\.\.\./;
  const file = src('worlds/fill/sky.js');
  for (const [name, head] of [['the lightning update', '    update(ctx, frame, kit)'], ['flashStep', 'export function flashStep(']]) {
    const b = blockOf(file, head);
    assert.ok(b.length > 80, name);
    assert.ok(!ALLOCATES.test(b), `${name}: ${ALLOCATES.exec(b)?.[0]}`);
  }
  assert.ok(!/ctx\.world\./.test(file), 'a life of this fill sets no world hook');
  assert.ok(!/Math\.random|Date\.now|performance\.now/.test(file + src('tsl/sky.js')), 'pure and seeded');
});

// ---------------------------------------------------------------- the world's own material

ok('the_sea_builds_with_the_kit_and_without_and_the_shader_holds_all_four_in_one_material', () => {
  for (const withKit of [true, false]) {
    const { ctx } = context();
    const rt = createWorldRuntime(ctx, { ground: moduleOf('ground'), sky: createSky() });
    if (!withKit) ctx.fill = undefined;
    rt.select('sky');
    rt.build(3);
    const sea = ctx.scene.children.find((c) => c.isMesh && c.material?.positionNode);
    assert.ok(sea, 'the sea is in the scene');
    assert.ok(sea.material.colorNode, 'with its colour');
    rt.select('ground');
    assert.equal(ctx.scene.children.length, 0, 'and leaves nothing');
  }
});

// ---------------------------------------------------------------- the hand-over of the fill

/** The runtime over the real sky module plus a twin of it named `sky2` (the same fill), counting what each build makes and frees. */
function rig() {
  const { ctx, gate, calls } = context();
  const made = { geometry: [], material: [], ctxs: [] };
  const freed = { geometry: {}, material: {}, mesh: {} };
  let owner = 'none';
  const orig = {};
  const tag = (kind, o) => {
    made[kind].push(o);
    o.owner = owner;
    const d = o.dispose.bind(o);
    o.dispose = () => { freed[kind][o.owner] = (freed[kind][o.owner] ?? 0) + 1; d(); };
    return o;
  };
  const spec = fillOf('sky');
  for (const [k, p] of Object.entries(spec.pieces)) {
    orig[k] = { geometry: p.geometry, material: p.material };
    p.geometry = (TT) => tag('geometry', orig[k].geometry(TT));
    p.material = (c) => { made.ctxs.push(c); return tag('material', orig[k].material(c)); };
  }
  // a mesh is freed by its geometry's owner
  const meshDispose = T.InstancedMesh.prototype.dispose;
  T.InstancedMesh.prototype.dispose = function dispose() {
    const o = this.geometry.owner ?? 'none';
    freed.mesh[o] = (freed.mesh[o] ?? 0) + 1;
    meshDispose.call(this);
  };
  const sky = createSky();
  const sky2 = Object.freeze({ ...createSky(), name: 'sky2', fill: spec });
  registerFill('sky2', spec);
  const rt = createWorldRuntime(ctx, { ground: moduleOf('ground'), sky, sky2 });
  rt.select('ground');
  rt.build(1);
  return {
    ctx, gate, calls, rt, made, freed, setOwner: (o) => { owner = o; },
    restore() {
      for (const [k, p] of Object.entries(spec.pieces)) Object.assign(p, orig[k]);
      T.InstancedMesh.prototype.dispose = meshDispose;
    },
  };
}

await okLater('a_world_made_ahead_has_its_fill_prepared_and_the_take_builds_nothing', async () => {
  const r = rig();
  try {
    r.setOwner('ahead');
    r.rt.prepare('sky', 11, frameOf());
    assert.equal(r.made.geometry.length, 6, 'one geometry per kind, built on the stage at the prepare');
    assert.equal(r.made.material.length, 6);
    const prepared = r.ctx.fill.live;
    assert.equal(prepared, null, 'nothing is live yet');
    r.gate.open();
    await settle();
    r.setOwner('take');
    r.rt.select('sky');
    r.rt.build(11);
    assert.equal(r.made.geometry.length, 6, 'builds at the take: 0');
    assert.equal(r.made.material.length, 6);
    const live = r.ctx.fill.live;
    assert.equal(live.meshes.length, 6, 'one instanced mesh per kind');
    assert.equal(live.root.parent, r.ctx.scene, 'the prepared root is the live one');
    assert.deepEqual(r.freed, { geometry: {}, material: {}, mesh: {} }, 'nothing freed at the take');
    assert.ok(r.calls.seen.some((v) => v.length === 6), 'the prepare compiled the six kinds');
    assert.ok(r.calls.seen.every((v) => v.every(Boolean)), 'each compile saw its meshes visible (a compile skips a hidden one)');
    for (let i = 0; i < 8; i++) r.rt.update(frameOf({ z: -i * 3 }));
    assert.deepEqual(r.freed, { geometry: {}, material: {}, mesh: {} }, 'nor in the lingering updates');
    assert.ok(live.meshes.reduce((a, m) => a + m.count, 0) > 0, 'it draws');
    for (const m of live.meshes) assert.equal(m.layers.mask & 2, 2, 'in the backdrop layer with the sea');
    assert.equal(live.root.frustumCulled, false);
    // the lightning of the taken fill lights the flash the live sea reads, and the pieces made ahead read the same one
    const flash = flashOf(r.ctx);
    for (const c of r.made.ctxs) assert.equal(flashOf(c), flash, 'a piece made ahead and the live sea read one flash');
    let peak = 0;
    for (let i = 0; i < 60; i++) {
      r.rt.update(frameOf({ z: -30 - i, t: 20 + i / 30, loud: 0, events: i % 4 === 0 ? [{ type: 'snare' }] : [] }));
      peak = Math.max(peak, flash.value);
    }
    assert.ok(peak > 0.5, `snares light the taken fill's clouds (${peak})`);
    r.rt.select('ground');
    assert.equal(Object.keys(r.freed.geometry).length, 1, 'leaving frees it, once');
    assert.equal(r.freed.geometry.ahead, 6);
    assert.equal(r.freed.mesh.ahead, 6, 'and its six meshes');
    assert.equal(flash.value, 0, 'leaving puts the light out');
  } finally {
    r.restore();
  }
});

await okLater('a_dropped_prepare_frees_only_its_own_build_counted_by_owner', async () => {
  const r = rig();
  try {
    r.setOwner('live');
    r.rt.select('sky');
    r.rt.build(5);
    r.rt.update(frameOf({ z: -300 }));
    assert.equal(r.made.geometry.length, 6);
    r.setOwner('dropped');
    r.rt.prepare('sky2', 6, frameOf({ z: -300 }));
    assert.equal(r.made.geometry.length, 12, 'the twin built its own six');
    r.rt.prepare(null);
    assert.deepEqual(r.freed.geometry, {}, 'its geometry waits for the compile');
    r.gate.open();
    await settle();
    assert.equal(r.freed.geometry.dropped, 6, 'then the dropped build frees its own six');
    assert.equal(r.freed.material.dropped, 6);
    assert.equal(r.freed.mesh.dropped, 6, 'and its six meshes');
    assert.equal(r.freed.geometry.live, undefined, 'the live build kept all of its own');
    assert.equal(r.freed.material.live, undefined);
    assert.equal(r.freed.mesh.live, undefined);
    r.rt.update(frameOf({ z: -600 }));
    const live = r.ctx.fill.live;
    assert.ok(live.meshes.every((m) => m.parent === live.root) && live.root.parent === r.ctx.scene, 'still drawing in the live scene');
  } finally {
    r.restore();
  }
});

await okLater('a_world_jump_into_and_out_of_the_sky_leaves_no_leak_and_always_a_fill_on_show', async () => {
  const r = rig();
  try {
    r.setOwner('jump');
    for (let i = 0; i < 4; i++) {
      r.rt.select('sky');
      r.rt.build(20 + i);
      for (let k = 0; k < 3; k++) r.rt.update(frameOf({ z: -k * 10 }));
      assert.ok(r.ctx.fill.live && r.ctx.fill.live.meshes.length === 6, `into the sky ${i}: its fill is on show`);
      assert.equal(r.ctx.fill.live.world, 'sky');
      r.rt.select('ground');
      r.rt.build(30 + i);
      assert.equal(r.ctx.fill.live, null, `out of it ${i}: no fill`);
      assert.equal(r.ctx.scene.children.length, 0, 'nothing left in the scene');
    }
    assert.equal(r.made.geometry.length, 24, 'four visits, six kinds each');
    assert.equal(r.freed.geometry.jump, 24, 'every geometry freed');
    assert.equal(r.freed.material.jump, 24);
    // sky -> sky2 -> sky: the surface uniforms are the kit's, held by the new world's build
    r.rt.select('sky');
    r.rt.build(40);
    r.rt.select('sky2');
    r.rt.build(41);
    assert.equal(r.ctx.fill.live.world, 'sky2');
    r.rt.select('sky');
    r.rt.build(42);
    assert.equal(r.ctx.fill.live.world, 'sky');
  } finally {
    r.restore();
  }
});

await okLater('a_prepare_of_the_sky_beside_a_live_sky_world_leaves_the_pair_of_the_live_one', async () => {
  const r = rig();
  try {
    r.rt.select('sky');
    r.rt.build(5);
    for (let i = 0; i < 4; i++) r.rt.update(frameOf({ z: -i * 20 }));
    const u = r.ctx.fill.uniforms();
    const before = [u.a.value, u.b.value, u.edge.value];
    r.rt.prepare('sky2', 6, frameOf({ z: -80 }));
    assert.deepEqual([u.a.value, u.b.value, u.edge.value], before, 'the stage build bakes nothing of its own into the live pair');
    r.rt.prepare(null);
  } finally {
    r.restore();
  }
});

ok('a_visit_with_no_fill_built_shows_the_cloud_sea_whatever_the_last_pair_was', () => {
  const { ctx } = context();
  const rt = createWorldRuntime(ctx, { ground: moduleOf('ground'), sky: createSky() });
  rt.select('sky');
  rt.build(5);
  const u = ctx.fill.uniforms();
  u.a.value = 3;
  u.b.value = 2;
  ctx.fill.free();
  rt.update(frameOf());
  assert.deepEqual([u.a.value, u.b.value], [0, 0]);
});

/** Fly the live sky `seconds` at `speed` units a second, handing each frame's world pair (and the module's reach) to `each`. */
function fly(r, sky, seconds, speed, each, from = 0) {
  const dt = 1 / 30;
  for (let i = 0; i < seconds * 30; i++) {
    const t = from + i * dt;
    r.rt.update(frameOf({
      z: -speed * t, t, dt, energy: 0.5, loud: 0.5, sections: Math.floor(t / 27),
    }));
    each(r.ctx.fill.surface, sky, speed * t);
  }
}

await okLater('a_swap_over_a_long_flight_is_three_numbers_never_a_rewire_a_compile_or_a_new_material', async () => {
  const r = rig();
  try {
    r.rt.select('sky');
    r.rt.build(6);
    r.rt.update(frameOf());
    const sea = () => r.ctx.scene.children.find((c) => c.isMesh && c.material?.positionNode);
    const before = {
      material: sea().material, made: r.made.material.length, calls: { ...r.calls, seen: r.calls.seen.length },
    };
    const keys = new Set();
    let last = '';
    let swaps = 0;
    fly(r, null, 160, 25, (s) => {
      const key = `${s.a}:${s.b}`;
      if (key !== last) { swaps++; keys.add(key); last = key; }
      assert.equal(sea().material, before.material, 'the sea keeps its one material');
    });
    assert.ok(swaps >= 3, `the flight crossed several pairs (${swaps})`);
    assert.equal(r.made.material.length, before.made, 'no piece material was made after the build');
    assert.equal(r.calls.apply, before.calls.apply, 'the land is never re-applied');
    assert.equal(r.calls.warm, before.calls.warm, 'nor warmed');
    assert.equal(r.calls.compile, before.calls.compile, 'nothing compiles');
    assert.ok(!r.ctx.world.fillWire, 'the sea wires nothing into the land');
  } finally {
    r.restore();
  }
});

await okLater('a_world_made_ahead_with_the_effects_off_gets_its_late_extras_in_the_backdrop_layer', async () => {
  const r = rig();
  try {
    r.setOwner('ahead');
    r.rt.prepare('sky', 12, frameOf({ wfx: false }));
    r.gate.open();
    await settle();
    r.rt.select('sky');
    r.rt.build(12);
    const live = r.ctx.fill.live;
    assert.equal(live.meshes.filter(Boolean).length, 4, 'the four opaque kinds are there, the two effects kinds are not');
    for (const m of live.root.children) assert.equal(m.layers.mask, 2, 'the kinds there are in the backdrop layer');
    for (let i = 0; i < 12; i++) {
      r.rt.update(frameOf({ z: -i * 3, wfx: true }));
      await settle();
    }
    assert.equal(live.root.children.length, 6, 'the effects kinds arrive, compiled on a scratch scene');
    for (const m of live.root.children) assert.equal(m.layers.mask, 2, `${m.name}: every kit child ends in the backdrop layer`);
  } finally {
    r.restore();
  }
});

ok('the_sea_shows_the_run_on_show_and_a_little_past_it_and_eases_to_a_change_of_where_that_ends', () => {
  assert.ok(SEE >= 60 && SEE < 128, `past the run's end by less than the shortest next run (${SEE})`);
  let now = 500;
  for (let i = 0; i < 80; i++) {
    const next = reachEase(now, 300, 1 / 30);
    assert.ok(next < now && next >= 300 - 1e-9, 'it closes in on the new end without crossing it');
    now = next;
  }
  assert.ok(Math.abs(now - 300) < 1, 'and gets there');
  // the same time takes the same way at any frame rate
  const through = (dt) => { let v = 500; for (let i = 0; i < Math.round(1 / dt); i++) v = reachEase(v, 300, dt); return v; };
  assert.ok(Math.abs(through(1 / 30) - through(1 / 120)) < 1e-6, 'the ease is a share of a second, not of a frame');
  assert.ok(EASE > 0);
  // outward it grows by no more than a front's share of its 40-unit rim a frame, whatever the frame rate
  for (const dt of [1 / 30, 1 / 120]) {
    let v = 300;
    for (let i = 0; i < Math.round(1 / dt); i++) {
      const next = reachEase(v, 700, dt);
      assert.ok(next - v <= REVEAL * dt + 1e-9 && next > v, `outward at most ${REVEAL} a second (${next - v})`);
      v = next;
    }
  }
  const { ctx } = context();
  const sky = createSky();
  const rt = createWorldRuntime(ctx, { ground: moduleOf('ground'), sky });
  rt.select('sky');
  rt.build(3);
  assert.equal(sky.reach(), 1e5, 'before its first frame the sea is whole');
  rt.update(frameOf());
  assert.equal(sky.reach(), ctx.fill.uniforms().edge2.value + SEE, 'the first frame sets the end at once');
  rt.select('ground');
  assert.equal(sky.reach(), null);
});

/** The share each surface has at world distance `d` along the flight (index 4: the rim colour that covers the sea past its
 * reach), as the sea's shader blends them: `a` before `edge`, `b` between it and `edge2`, `c` after (a kit that offers no `c`
 * is the two-surface model: `b` after `edge`). */
function shareAt(s, reach, d, out) {
  const sm = (e0, e1, x) => { const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1); return t * t * (3 - 2 * t); };
  const three = s.c !== undefined && s.edge2 !== undefined;
  const k1 = sm(s.edge - BLEND / 2, s.edge + BLEND / 2, d);
  const k2 = three ? sm(s.edge2 - BLEND / 2, s.edge2 + BLEND / 2, d) : 0;
  const vis = 1 - sm(reach - 40, reach, d);
  out.fill(0);
  out[s.a] += (1 - k1) * (1 - k2) * vis;
  out[s.b] += k1 * (1 - k2) * vis;
  out[three ? s.c : s.b] += k2 * vis;
  out[4] = 1 - vis;
}

ok('the_surface_at_a_world_z_in_view_never_changes_in_one_frame_at_a_crossing_a_cut_or_a_rewind', () => {
  const seen = {
    crossings: 0, cuts: 0, popCross: 0, popCut: 0, worst: 0, rewinds: 0, popRewind: 0, crossedBack: 0,
  };
  const was = new Float64Array(5);
  const now = new Float64Array(5);
  // the surfaces on show as the shader reads them: the kit's uniforms
  const read = (ctx, mod) => {
    const u = ctx.fill.uniforms();
    return {
      a: u.a.value, b: u.b.value, c: u.c.value, edge: u.edge.value, edge2: u.edge2.value, reach: mod.reach(),
    };
  };
  /** The largest share change at a fixed world z in view between two frames (the camera at world distance `z`). */
  const worstOf = (prev, at, z) => {
    let worst = 0;
    for (let d = Math.ceil(z / 4) * 4; d <= z + 330; d += 4) {
      shareAt(prev, prev.reach, d, was);
      shareAt(at, at.reach, d, now);
      for (let i = 0; i < 5; i++) worst = Math.max(worst, Math.abs(was[i] - now[i]));
    }
    seen.worst = Math.max(seen.worst, worst);
    return worst;
  };
  const sky0 = (seed) => {
    const { ctx } = context();
    const sky = createSky();
    const rt = createWorldRuntime(ctx, { ground: moduleOf('ground'), sky });
    rt.select('sky');
    rt.build(seed);
    return { ctx, sky, rt };
  };
  for (const speed of [10, 20, 35]) {
    for (let seed = 1; seed <= 6; seed++) {
      const { ctx, sky, rt } = sky0(seed);
      let prev = null;
      let moving = false;
      fly({ rt, ctx }, sky, 120, speed, (s, mod, z) => {
        const at = read(ctx, mod);
        if (prev) {
          const pair = prev.a !== at.a || prev.b !== at.b || prev.c !== at.c;
          const moved = prev.edge !== at.edge || prev.edge2 !== at.edge2;
          if (pair) seen.crossings++;
          else if (moved && !moving) seen.cuts++;
          moving = moved && !pair;
          if ((pair || moved) && worstOf(prev, at, z) >= 0.4) { if (pair) seen.popCross++; else seen.popCut++; }
        }
        prev = at;
      });
    }
  }
  // a rewind (the timewarp replays the camera backwards with no time passing): the far sea keeps its surfaces
  for (let seed = 1; seed <= 24; seed++) {
    const { ctx, sky, rt } = sky0(seed);
    let z = 0;
    let start = null; // where the run on show began (the edge the camera last crossed)
    let before = null;
    fly({ rt, ctx }, sky, 14, 35, (s, mod, zz) => {
      z = zz;
      const at = read(ctx, mod);
      if (before && before.a !== at.a) start = before.edge;
      before = at;
    });
    let prev = read(ctx, sky);
    let back = false;
    for (let i = 0; i < 78; i++) {
      z -= 105 / 30;
      if (start !== null && z < start) back = true;
      rt.update(frameOf({ z: -z, t: 20, dt: 0 }));
      const at = read(ctx, sky);
      if (prev.a !== at.a || prev.b !== at.b || prev.c !== at.c || prev.edge !== at.edge) {
        seen.rewinds++;
        if (worstOf(prev, at, z) >= 0.4) seen.popRewind++;
      }
      prev = at;
    }
    if (back) seen.crossedBack++;
  }
  console.log(`  ${seen.crossings} crossings (the pair changed) and ${seen.cuts} cuts (an edge moved with the same pair), 6 seeds x 120 s at 10, 20 and 35 u/s, and ${seen.rewinds} frames of a rewind that changed something: ${seen.popCross} crossing, ${seen.popCut} cut and ${seen.popRewind} rewind frames turn a surface in view (worst share change ${seen.worst.toFixed(2)}; ${seen.crossedBack} of 24 rewinds crossed back over a run's start)`);
  assert.ok(seen.crossings >= 30 && seen.cuts >= 15, `enough of both to mean it (${seen.crossings}, ${seen.cuts})`);
  assert.equal(seen.popCross, 0, 'no crossing turns a surface in view in one frame');
  assert.equal(seen.popCut, 0, 'and no cut does');
  assert.equal(seen.popRewind, 0, 'and no rewind does');
  assert.ok(seen.crossedBack >= 12, `the rewinds cross back over a run's start (${seen.crossedBack} of 24)`);
});

ok('a_floor_piece_in_the_canyon_stands_on_the_canyon_floor_and_the_lane_and_walls_differ_from_the_sea', () => {
  const wasLocation = globalThis.location;
  const placed = (surface) => {
    globalThis.location = { search: `?vg-debug=world:sky,sky:${surface}` };
    const { ctx } = context();
    const rt = createWorldRuntime(ctx, { ground: moduleOf('ground'), sky: createSky() });
    rt.select('sky');
    rt.build(7);
    const out = new Map();
    for (let i = 0; i < 40; i++) {
      rt.update(frameOf({ z: -40 * i, t: i }));
      const live = ctx.fill.live;
      for (let slot = 0; slot < live.kit.view.slots; slot++) {
        const k = live.kit.view.kind[slot];
        if (k < 0 || fill.pieces[live.kit.view.names[k]].anchor !== 'floor') continue;
        const o = slot * 5;
        out.set(live.kit.view.cell[slot], {
          x: live.kit.view.at[o], y: live.kit.view.at[o + 1], z: live.kit.view.at[o + 2], floor: ctx.terrain.floorAt,
        });
      }
    }
    return { out, floorAt: ctx.terrain.floorAt, lane: ctx.terrain.flightX };
  };
  try {
    const sea = placed('cloudsea');
    const canyon = placed('cloudcanyon');
    // the lane is sunk and the walls rise, by the vertex stage's own numbers
    const flat = seaLevel(0, 1);
    const at = { x: 0, z: -200 };
    assert.ok(Math.abs(canyon.floorAt(canyon.lane(at.z), at.z) - flat * (1 - CANYON.floor)) < 1e-9, 'the lane keeps its share of the swell');
    assert.ok(Math.abs(canyon.floorAt(canyon.lane(at.z) + CANYON.half + CANYON.wall + 3, at.z) - (flat + CANYON.height)) < 1e-9, 'a wall top stands its height over the sea');
    assert.ok(Math.abs(sea.floorAt(canyon.lane(at.z), at.z) - flat) < 1e-9, 'a sea without a canyon is the swell');
    let compared = 0;
    for (const [cell, p] of canyon.out) {
      const q = sea.out.get(cell);
      if (!q) continue;
      const wall = canyonWallAt(p.x - canyon.lane(p.z));
      const want = flat * (1 - CANYON.floor * (1 - wall)) + wall * CANYON.height - flat;
      assert.ok(Math.abs((p.y - q.y) - want) < 1e-3, `cell ${cell}: the piece stands ${p.y - q.y} off the sea's level, the canyon's floor is ${want}`);
      if (Math.abs(want) > 0.5) compared++;
    }
    assert.ok(compared >= 3, `enough floor pieces stood in the canyon to mean it (${compared})`);
  } finally {
    globalThis.location = wasLocation;
  }
});

ok('a_floor_piece_follows_the_floor_when_the_surfaces_on_show_change', () => {
  let checked = 0;
  let off = 0;
  for (let seed = 1; seed <= 8; seed++) {
    const { ctx } = context();
    const sky = createSky();
    const rt = createWorldRuntime(ctx, { ground: moduleOf('ground'), sky });
    rt.select('sky');
    rt.build(seed);
    fly({ rt, ctx }, sky, 90, 30, () => {
      const live = ctx.fill.live;
      const view = live.kit.view;
      for (let slot = 0; slot < view.slots; slot++) {
        const k = view.kind[slot];
        if (k < 0 || fill.pieces[view.names[k]].anchor !== 'floor' || view.cell[slot] < view.lo || view.cell[slot] > view.hi) continue;
        const o = slot * 5;
        checked++;
        if (Math.abs(view.at[o + 1] - (ctx.terrain.floorAt(view.at[o], view.at[o + 2]) + live.off[slot])) > 1e-3) off++;
      }
    });
  }
  assert.ok(checked > 200, `enough floor pieces looked at (${checked})`);
  assert.equal(off, 0, 'every floor piece in the window stands on the floor as it is drawn now');
});

ok('a_piece_at_the_far_end_of_the_window_is_what_is_behind_it_and_the_storm_takes_its_size_in', () => {
  assert.ok(FAR.from >= 200 && FAR.to <= 384, 'the fade is inside the window the kit places a cell in (384 ahead)');
  const spec = fillOf('sky');
  const storm = spec.pieces.farstorm;
  const { ctx } = context();
  for (const [name, piece] of Object.entries(spec.pieces)) {
    const m = piece.material(ctx);
    assert.ok(m.colorNode, name);
    if (piece.extras) {
      assert.equal(m.forceSinglePass, true, `${name}: additive, no depth write: one draw`);
      assert.equal(m.transparent, true, name);
    }
    m.dispose();
  }
  assert.ok(storm.size[1] * storm.radius > 60, 'the storm is large');
  assert.match(src('worlds/fill/sky.js'), /farstorm[\s\S]{0,260}extent: 80/, 'its fade takes its size in');
});

/** The cloud's own shader text over plain numbers: the sun on the right, low, white; the scene's second colour green, its first red. */
async function daylight() {
  const { bakeSheet, sheetAt } = await import(`${WEB}tsl/cloud-sheet.js`);
  const data = bakeSheet();
  const at = [0, 0, 0, 0];
  const { vec3, vec4, float } = words;
  const env = { sunDir: words.normalize(vec3(0.85, 0.45, 0.3)), sunC: vec3(1, 1, 1), sunI: float(1), zenC: vec3(0.1, 0.1, 0.1), horC: vec3(0.2, 0.2, 0.2), ambC: vec3(0.1, 0.1, 0.1), albT: vec3(1, 1, 1) };
  const sst = (a, b, x) => { const t = Math.min(1, Math.max(0, (read(x)[0] - a) / (b - a))); return float(t * t * (3 - 2 * t)); };
  const air = () => vec3(0, 0, 0);
  const u = { colA: vec3(0.6, 0.1, 0.1), colB: vec3(0.1, 0.8, 0.2), colBase: vec3(0.02, 0.02, 0.02), loud: float(0.3) };
  return {
    S: words, u, shading: { env, sst, fog: (c) => c, fogCol: air, skyBase: air }, cloudSheet: (p) => { const [x, y] = read(p); return vec4(...sheetAt(data, x, y, at)); },
  };
}
const lumaOf = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const meanOf = (l) => l.reduce((a, b) => a + b, 0) / l.length;

await okLater('a_cloud_body_is_lit_from_the_suns_side_has_the_second_colour_in_its_shade_and_a_torn_edge', async () => {
  const ctx = await daylight();
  const { vec2, vec3, float } = words;
  const blobs = [[0, 1, 0, 1, 1, 1], [0, 2.2, 0, 0.8, 0.8, 0.8]];
  const look = (x, y, own = 1) => {
    const l = sky.massLook(ctx, {
      blobs, heap: 0.1, dark: 0, extent: 20,
    }, {
      q: vec2(x, y), scale: float(12), own: float(own), toEye: vec2(0, 1), p: vec3(0, 5, -60), clock: float(0),
    });
    return { col: read(l.col), seen: read(l.seen)[0] };
  };
  const rows = Array.from({ length: 40 }, (_, i) => 0.6 + i * 0.05);
  const [left, right] = [-0.55, 0.55].map((x) => rows.map((y) => look(x, y)));
  assert.ok(meanOf(right.map((l) => lumaOf(l.col))) > 1.6 * meanOf(left.map((l) => lumaOf(l.col))), 'its two sides are one light');
  const shade = left.map((l) => l.col).sort((a, b) => lumaOf(a) - lumaOf(b))[4];
  assert.ok(shade[1] > 1.5 * shade[0] && shade[1] > 1.5 * shade[2], `its shade is grey (${shade.map((v) => v.toFixed(2))})`);
  // whole in the middle, nothing well outside, and between them no line: where the cloud ends changes from height to height
  assert.ok(rows.every((y) => look(0, y).seen > 0.95) && rows.every((y) => look(1.9, y).seen < 0.02));
  const ends = rows.map((y) => { let x = 0.3; while (look(x, y).seen > 0.5) x += 0.01; return x; });
  const bends = ends.slice(2).map((x, i) => Math.abs(x - 2 * ends[i + 1] + ends[i]));
  assert.ok(meanOf(bends) > 0.02, `a smooth outline (${meanOf(bends).toFixed(3)})`);
  assert.ok(rows.some((y) => Math.abs(look(0.8, y).seen - look(0.8, y, 4).seen) > 0.5), 'every one is the same cloud');
});

await okLater('the_sea_lies_in_heaps_lit_from_one_side_with_the_second_colour_under_them', async () => {
  const ctx = await daylight();
  const { vec2, vec3, float } = words;
  const seen = [];
  for (let i = 0; i < 900; i++) {
    const at = vec2((i % 30) * 0.13, Math.floor(i / 30) * 0.13);
    const vd = words.normalize(vec3(0.1, -0.4, -1));
    const heaps = sky.billows(ctx, ctx.cloudSheet, at, vd, sky.heapsAt(ctx, ctx.cloudSheet, at));
    const w = {
      ...heaps, p: vec3(0, 8, -60), V: vd.mul(60), dist: float(60), vd, alb: vec3(1, 1, 1), wall: float(0), sun: vec3(1, 1, 1), sky: vec3(0.15, 0.15, 0.15), amb: vec3(0.1, 0.1, 0.1),
      flash: float(0), rim: 330,
    };
    seen.push({ high: read(heaps.body0)[0], lean: read(heaps.slope)[0], col: read(sky.cloudsea(ctx, w)) });
  }
  const by = (key) => [...seen].sort((a, b) => a[key] - b[key]);
  const light = (l) => meanOf(l.map((s) => lumaOf(s.col)));
  const [low, high] = [by('high').slice(0, 90), by('high').slice(-90)];
  assert.ok(light(high) > 1.5 * light(low), `the deep of it is as light as its heaps (${light(low).toFixed(2)}, ${light(high).toFixed(2)})`);
  assert.ok(light(by('lean').slice(0, 200)) > 1.25 * light(by('lean').slice(-200)), 'both sides of a heap are one light');
  const green = (l) => meanOf(l.map((s) => s.col[1] / Math.max(s.col[0], 1e-3)));
  assert.ok(green(low) > 1.4 && green(high) < 1.35, `one colour, high and low (${green(low).toFixed(2)}, ${green(high).toFixed(2)})`);
});

await okLater('a_low_sun_of_a_pale_colour_is_not_much_brighter_than_one_of_a_deep_colour', async () => {
  const ctx = await daylight();
  const { vec2, vec3, float } = words;
  const lightBy = (accent) => {
    const own = { main: vec3(0.3, 0.2, 0.2), second: vec3(0.3, 0.15, 0.2), accent: vec3(...accent), dark: vec3(0.05, 0.05, 0.05) };
    const c = { ...ctx, lib: { ...ctx.lib, own: () => own } };
    const seen = [];
    for (let i = 0; i < 400; i++) {
      const at = vec2((i % 20) * 0.19, Math.floor(i / 20) * 0.19);
      const vd = words.normalize(vec3(0.1, -0.4, -1));
      const w = {
        ...sky.billows(c, c.cloudSheet, at, vd, sky.heapsAt(c, c.cloudSheet, at)), p: vec3(0, 8, -60), V: vd.mul(60), dist: float(60), vd, alb: vec3(1, 1, 1), wall: float(0),
        sun: vec3(1, 0.9, 0.8), sky: vec3(0.15, 0.15, 0.15), amb: vec3(0.1, 0.1, 0.1), flash: float(0), rim: 330,
      };
      seen.push(lumaOf(read(sky.lowsun(c, w))));
    }
    return meanOf(seen);
  };
  const [deep, pale] = [lightBy([0.05, 0.4, 0.35]), lightBy([1, 0.6, 0.35])];
  assert.ok(pale < 1.2 * deep, `the pale one lights the sea ${(pale / deep).toFixed(2)} times as bright`);
});

console.log(`${n} ok`);
