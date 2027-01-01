// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later
// Node harness: `createLayers`' `wfx` option (the budget's word, scene-wire.js hands it to `makeLayers`) reaches the
// atmosphere's record before any update, and a phone's first frame makes no glass on the monolith (none made, so none
// freed when the first frame sheds it); the layers a page's first worlds hide are made ready beside the picture (`layers/unseen.js`). Run: node voidgarden-layers-wfx.mjs; `VG_THEME` points at another copy of the theme.
import assert from 'node:assert/strict';
import { bareGpu } from './fixtures/bare-gpu.mjs';

const WEB = process.env.VG_THEME ?? new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const load = (path) => import(`${WEB}${path}`);
const T = await load('vendor/three.webgpu.js');
const S = await load('vendor/three.tsl.js');
const host = await load('layers/centre-host.js');
const { createLayers } = await load('layers.js');
const { createRig } = await load('motion.js');
const { createDirector } = await load('director.js');

let failed = 0;
const ok = (name, fn) => {
  try { fn(); console.log('ok', name); } catch (e) { failed++; console.log('FAIL', name, '-', e.message); }
};

const okAsync = async (name, fn) => {
  try { await fn(); console.log('ok', name); } catch (e) { failed++; console.log('FAIL', name, '-', e.message); }
};

const fakeGpu = (tier) => bareGpu(T, S, tier);

/** A weak machine's first frame of the seed 5. */
function firstFrame(layers) {
  const rig = createRig({ seed: 5 });
  const director = createDirector();
  director.state.seed = 5;
  rig.step(0, { motion: 'full', features: {}, cues: {}, director: director.state, events: [], aspect: 1.6, terrain: layers.ctx.terrain ?? undefined });
  layers.update({ t: 0, dt: 0, cam: rig.cam, u: { ...rig.u }, budget: { q: 1, wfx: false }, palette: null, seed: 5, director: director.state, events: [] });
}

const REAL = { ...host.FACTORIES };
const made = [];
host.FACTORIES.monolith = (ctx) => { const k = REAL.monolith(ctx); made.push(k); return k; };

ok('createLayers_wfx_false_reaches_the_atmosphere_record_before_any_update', () => {
  const layers = createLayers(fakeGpu('webgl2'), { seed: 5, wfx: false });
  assert.equal(layers.ctx.budgetWfx, false);
  assert.equal(layers.ctx.atmo.wfx, false);
  const on = createLayers(fakeGpu('webgl2'), { seed: 5 });
  assert.equal(on.ctx.atmo.wfx, true, 'the default is the full word');
});

ok('behind_its_first_picture_a_phone_makes_no_composite_for_a_worlds_hook', () => {
  for (const wfx of [true, false]) {
    const { ctx, list } = createLayers(fakeGpu('webgpu'), { seed: 5, wfx });
    const asked = [];
    list.find((l) => l.name === 'post').post.warmLate = (hooks) => { asked.push(hooks); };
    ctx.chain.warmLate();
    assert.deepEqual(asked, [wfx]);
  }
});

ok('a_phone_first_frame_makes_no_glass_on_the_monolith', () => {
  const disposed = [];
  const was = T.Material.prototype.dispose;
  T.Material.prototype.dispose = function dispose() { disposed.push(this); return was.call(this); };
  try {
    const layers = createLayers(fakeGpu('webgl2'), { seed: 5, centre: 'monolith', wfx: false });
    firstFrame(layers);
    const m = made.at(-1).probe();
    assert.equal(m.wears, 'opaque');
    const glassFreed = disposed.filter((mat) => mat.transparent && mat.depthWrite === false).length;
    assert.equal(glassFreed, 0, `no glass made and shed on the first frame (${glassFreed} freed)`);
  } finally {
    T.Material.prototype.dispose = was;
  }
});

ok('the_next_scenes_pieces_are_made_one_a_frame_and_none_in_the_frame_that_prepares_it', () => {
  const layers = createLayers(fakeGpu('webgl2'), { seed: 5 });
  const rig = createRig({ seed: 5 });
  const director = createDirector();
  director.state.seed = 5;
  let t = 0;
  const step = () => {
    t += 1 / 30;
    rig.step(1 / 30, { motion: 'full', features: {}, cues: {}, director: director.state, events: [], aspect: 1.6, terrain: layers.ctx.terrain ?? undefined });
    layers.update({ t, dt: 1 / 30, looping: true, cam: rig.cam, u: { ...rig.u }, budget: { q: 1 }, palette: null, seed: 5, director: director.state, events: [] });
  };
  step();
  let done = 0;
  for (const layer of layers.list) if (layer.ahead) layer.ahead = () => (layer.name === 'hero' ? [1, 2, 3].map(() => () => { done += 1; }) : []);
  layers.prepare('garden', 9);
  const seen = [];
  for (let i = 0; i < 5; i++) { step(); seen.push(done); }
  assert.deepEqual(seen, [0, 1, 2, 3, 3]);
});

const { createUnseen, UNSEEN } = await load('layers/unseen.js');
const { ORDER } = await load('layers.js');
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

/** The objects a compile of `scene` finds with what `show` shows it, all put back as they were after. */
function seenIn(scene, show) {
  const before = [];
  scene.traverse((o) => before.push(o.visible));
  show(true);
  const shown = [];
  scene.traverseVisible((o) => { if (o.material) shown.push(o); });
  show(false);
  const after = [];
  scene.traverse((o) => after.push(o.visible));
  assert.deepEqual(after, before, 'all as it was before a draw');
  return shown;
}

await okAsync('what_the_first_worlds_hide_is_made_ready_one_layer_at_a_time_and_never_twice', async () => {
  for (const name of UNSEEN) assert.ok(ORDER.includes(name), `${name} is a layer`);
  const log = [];
  let running = 0;
  const compile = (scene, camera, show) => {
    assert.equal(++running, 1, 'one at a time');
    const shown = seenIn(scene, show);
    assert.equal(shown.length, 1, 'one object a compile');
    log.push(shown[0].name);
    return Promise.resolve().then(() => { running--; });
  };
  const compileCompute = (passes) => {
    assert.equal(++running, 1, 'one at a time');
    log.push(`computes ${passes}`);
    return Promise.resolve().then(() => { running--; });
  };
  const live = new T.Scene();
  const layerOf = (name) => {
    const object = new T.Group();
    const group = new T.Group();
    const [one, two, spare] = ['one', 'two', 'spare'].map((which) => {
      const mesh = new T.Mesh();
      mesh.name = `${name} ${which}`;
      return mesh;
    });
    spare.visible = false;
    group.add(two, spare);
    object.add(one, group);
    live.add(object);
    object.visible = name === 'hero';
    return { name, object, spare, ...(name === 'beacons' ? { unseenPasses: () => ['bodies'] } : {}), unseenDraws: () => (name === 'land' ? [() => log.push('a tile'), () => log.push('a cell')] : []), unseenDone: () => log.push(`${name} done`) };
  };
  let rests = 0;
  const list = ['sky', 'land', 'river', 'flora', 'beacons', 'marks', 'hero'].map(layerOf);
  const ctx = { T, scene: live, camera: {}, gpu: { compile, compileCompute }, air: { compile: (draw, wanted) => Promise.resolve().then(() => { if (wanted()) draw(); }) } };
  const unseen = createUnseen(ctx, list, () => { rests++; return Promise.resolve(); });
  const off = new Set(['land', 'river', 'flora', 'beacons', 'marks']);
  const waits = (name) => off.has(name);
  const update = (layer) => {
    log.push(`${layer.name} updates`);
    if (layer.name === 'river') throw new Error('not without its land');
  };
  const offOf = (kind) => ({ ground: [], cave: ['sky', 'land', 'river', 'flora', 'beacons', 'marks'], waves: ['land', 'river', 'flora', 'beacons', 'marks'], space: ['sky', 'land', 'river', 'flora'] })[kind];
  const away = (kinds) => unseen.leaveOut(kinds, 'cave', offOf, new Set()).join(' ');
  assert.equal(away(['ground', 'cave', 'space']), 'ground', 'the one that needs the least of what is not made stays');
  assert.equal(away(['ground', 'cave', 'space', 'waves']), 'ground space', 'a drawn land needs next to nothing');
  unseen.saw('hero');
  unseen.saw('marks');
  await unseen.next(waits, update);
  assert.deepEqual(log.splice(0), ['a tile', 'a cell', 'land updates', 'land done', 'land one', 'land two', 'land spare'], 'the land first');
  assert.equal(rests, 6, 'a rest after each');
  await unseen.next(waits, update);
  assert.deepEqual(log.splice(0), ['river updates', 'river done'], 'one that cannot be made ahead stops nothing');
  await unseen.next(waits, update);
  assert.deepEqual(log.splice(0), ['flora updates', 'flora done', 'flora one', 'flora two', 'flora spare'], 'the plants this seed has none of too');
  assert.equal(list[3].spare.visible, false);
  const last = unseen.next(waits, update);
  off.clear();
  await last;
  assert.deepEqual(log.splice(0), ['computes bodies', 'beacons done'], 'a layer the world shows meanwhile is left to its own frame');
  assert.equal(unseen.next(() => true, update)?.constructor, Promise, 'the sky was never drawn');
  await settle();
  assert.equal(unseen.next(() => true, update), null, 'then none is left');
  assert.equal(away(['ground', 'cave', 'space', 'waves']), '', 'all made: a change goes anywhere');
  assert.equal(list[1].object.children.length, 2, 'the layer keeps its objects');
  assert.equal(list[1].object.children[0].parent, list[1].object);
});

await okAsync('a_page_that_opens_in_a_cave_makes_the_land_ready_and_the_cave_stays_as_it_is', async () => {
  const gpu = fakeGpu('webgl2');
  const compiled = [];
  gpu.compile = (scene, camera, show) => { if (show) compiled.push(seenIn(scene, show).length); return Promise.resolve(); };
  const layers = createLayers(gpu, { seed: 5, kind: 'space' });
  layers.ctx.air ??= {};
  layers.ctx.air.compile = (draw, wanted) => Promise.resolve().then(() => { if (wanted()) draw(); });
  assert.equal(layers.unseen(), null, 'not before a first frame');
  firstFrame(layers);
  const hidden = layers.list.filter((l) => l.object && UNSEEN.includes(l.name) && layers.hiddenByWorld.includes(l.name));
  assert.ok(hidden.length >= 4, `space hides ${hidden.map((l) => l.name)}`);
  assert.ok(layers.leaveOut([]).includes('ground') && !layers.leaveOut([]).includes('sky'), `away from ${layers.leaveOut([])}`);
  let made = 0;
  const timer = globalThis.setTimeout;
  globalThis.setTimeout = (fn) => timer(fn, 0);
  try {
    for (let one = layers.unseen(); one; one = layers.unseen()) { await one; made++; }
  } finally {
    globalThis.setTimeout = timer;
  }
  assert.equal(made, hidden.length);
  assert.deepEqual(layers.leaveOut([]), [], 'and the next scene may be any');
  assert.ok(compiled.length >= 24 && compiled.every((n) => n === 1), `${compiled.length} compiled, one at a time`);
  assert.ok(hidden.every((l) => !l.object.visible), 'they stay hidden');
  assert.equal(layers.world, 'space');
  layers.dispose();
});

console.log(failed ? `FAILED ${failed}` : 'all ok');
process.exit(failed ? 1 : 0);
