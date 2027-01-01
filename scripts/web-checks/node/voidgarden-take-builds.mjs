/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// How many programs the frame in which a scene changes has to write: none, for every world and every drawn place made ahead. Three's own renderer
// runs here over a context that draws nothing (fixtures/stub-gl.mjs), so what is counted is what it does and no model of it: each of these is
// tens of milliseconds in the middle of a frame, a jerk just when the picture changes. The browser's checks count the same way.
// Run: node voidgarden-take-builds.mjs [kinds, a comma between]
import assert from 'node:assert/strict';
import { stubCanvas, stubDocument } from './fixtures/stub-gl.mjs';
import { cases, n } from './tally.mjs';

const VG = '../../../bins/svolderd/web/themes/voidgarden/';
globalThis.document = stubDocument();
const word = (text) => { globalThis.location = { search: text ? `?vg-debug=${text}` : '' }; };
word('');
const { createGpu, isCompiling } = await import(`${VG}gpu.js`);
const { createLayers } = await import(`${VG}layers.js`);
const { createV } = await import(`${VG}vj/state.js`);
const { WORLD_KINDS } = await import(`${VG}worlds/index.js`);
const { PLACES, loadPlace } = await import(`${VG}proto/places.js`);

const { okLater: ok } = cases();
const rest = (ms = 0) => new Promise((resolve) => { setTimeout(resolve, ms); });
const [W, H] = [640, 400];

/** The renderer, and what is written for a frame while `counting` (a compile ahead goes on beside it, uncounted);
 * `saw` is told of the material of each program that is written, whoever asked for it. */
async function stage() {
  const gpu = await createGpu({ canvas: stubCanvas(W, H), forceWebGL: true });
  gpu.size(W, H);
  const at = { gpu, written: [], counting: false, saw: null };
  const nodes = gpu.renderer._nodes;
  const write = nodes._createNodeBuilderState.bind(nodes);
  nodes._createNodeBuilderState = (b) => {
    at.saw?.(b.material);
    if (at.counting) at.written.push(b.material ? `${b.object?.name || b.object?.type} in ${b.object?.parent?.name || b.object?.parent?.type}, ${b.material.name || b.material.type}, count ${b.object?.count}` : `compute ${b.compute?.name}`);
    return write(b);
  };
  at.during = (run) => { at.written = []; at.counting = true; try { run(); } finally { at.counting = false; } return at.written; };
  return at;
}

await ok('a_mesh_is_the_same_to_the_renderer_whatever_its_count_was_when_it_was_compiled', async () => {
  const at = await stage();
  const { gpu } = at;
  const { T, S } = gpu;
  const camera = new T.PerspectiveCamera();
  gpu.render(new T.Scene(), camera); // (the renderer's own last pass)
  const make = (count, material) => {
    const mesh = new T.Mesh(new T.BoxGeometry(1, 1, 1), material ?? new T.MeshBasicNodeMaterial());
    if (!material) mesh.material.colorNode = S.vec4(S.float(S.instanceIndex), 0, 0, 1);
    mesh.count = count;
    mesh.frustumCulled = false;
    return mesh;
  };
  for (const [compiled, drawn] of [[0, 1998], [0, 1], [1, 36], [36, 0], [36, 1], [36, 7]]) {
    const ahead = new T.Scene();
    const mesh = make(compiled);
    ahead.add(mesh);
    await gpu.compile(ahead, camera);
    const live = new T.Scene();
    live.add(mesh);
    mesh.count = drawn;
    assert.deepEqual(at.during(() => gpu.render(live, camera)), [], `compiled with ${compiled}, drawn with ${drawn}`);
    assert.equal(mesh.count, drawn, 'and its count is what it was');
    // another mesh of the same material and form is no other program either
    live.add(make(drawn + 3, mesh.material));
    assert.deepEqual(at.during(() => gpu.render(live, camera)), [], 'a second one of it');
  }
  // (what this counts with does count)
  const cold = new T.Scene();
  cold.add(make(5));
  assert.equal(at.during(() => gpu.render(cold, camera)).length, 1);
});

const asked = process.argv[2]?.split(',') ?? null;
const at = await stage();
const { gpu } = at;
const layers = createLayers(gpu, { seed: 7 });
const VJ = createV();
VJ.level = 1;
const U = {
  bass: 0.5, mid: 0.4, high: 0.3, l: 0.4, r: 0.4, width: 0.6, loud: 0.6, flux: 0.2, cent: 0.4, flat: 0.2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0,
  tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0, colRate: 1, volume: 0.5, light: 1,
};
let t = 3;
let beat = 0;
let seed = 7;
/** The page's frame 1/30 s on: the camera flies, a beat comes every half second. */
function frame() {
  t += 1 / 30;
  const z = -14 * t;
  const events = [];
  if (Math.floor(t * 2) !== beat) {
    beat = Math.floor(t * 2);
    events.push({ type: 'beat', beat, bpm: 120 }, { type: beat % 2 ? 'snare' : 'kick', amp: 1 });
  }
  return {
    t, dt: 1 / 30, cam: { x: 0, y: 7, z, lookX: 0, lookY: 6, lookZ: z - 34, fov: 55, roll: 0, aspect: W / H, dist: 1 }, budget: { grit: true, bloom2: true, q: 1, wfx: true },
    palette: ['#7fe0ff', '#ff7a4d'], seed, section: 'verse', events, vj: VJ, looping: true, u: { ...U, time: t, gt: t },
    director: { groove: { kick: events.length ? 1 : 0.2, snare: 0.2, hat: 0.1, energy: 0.7, bar: (t / 2) % 1, down: 0.1 }, beat, bpm: 120, hits: [3, 1, 0], section: 'verse', sections: 1 },
  };
}
const go = () => { layers.update(frame()); layers.draw(); };
const fly = async (frames) => { const all = []; for (let i = 0; i < frames; i++) { all.push(...at.during(go)); await rest(); } return all; };

// the page's first compile, its first picture and what is compiled behind it
layers.update(frame());
await gpu.compile(layers.ctx.scene, layers.ctx.camera);
go();
layers.ctx.drawn = true;
gpu.compile(layers.ctx.scene, layers.ctx.camera, layers.showAll);
layers.ctx.chain.warmLate();
await fly(30);

await ok('a_change_of_the_worlds_post_hook_writes_its_own_output_and_neither_composite_again', async () => {
  const chain = layers.list.find((l) => l.name === 'post').post;
  chain.setWorld(null);
  while (isCompiling(gpu.renderer)) { await fly(1); await rest(5); } // (what the page makes behind its first picture)
  const big = [chain.pipelines.full, chain.pipelines.lean].map((pipe) => pipe.outputNode);
  const all = [];
  at.saw = (material) => all.push(big.includes(material?.fragmentNode) ? 'composite' : material?.name);
  const darker = (by) => (picture) => picture.mul(by);
  const hooks = [['a hook', darker(0.9)], ['another', darker(0.8)], ['none', null], ['a third', darker(0.7)]];
  for (const [name, hook] of hooks) {
    all.length = 0;
    let ready = false;
    chain.warmWorld(hook).then(() => { ready = true; });
    while (!ready) { await fly(1); await rest(5); }
    assert.equal(all.filter((x) => x === 'composite').length, 0, `${name}, made ahead: ${all}`);
    assert.equal(all.filter((x) => x === 'RenderPipeline').length, hook ? 1 : 0, `${name}: its output (${all})`);
    const change = at.during(() => { chain.setWorld(hook); go(); });
    for (const variant of ['full', 'lean']) { chain.forceVariant(variant); change.push(...at.during(go)); }
    chain.forceVariant(null);
    assert.deepEqual(change, [], `${name}, taken: drawn with what is there, whichever composite draws it`);
  }
  at.saw = null;
  layers.ctx.chain.applyWorld();
  await fly(2);
});

/** Go to `kind`: what the frame of the change has to write, and the seconds after it. */
async function take(kind, next, { ahead = true } = {}) {
  if (ahead) layers.prepare(kind, next);
  await fly(2);
  while (layers.waiting(next, kind)) { await fly(1); await rest(5); }
  await fly(8); // (its pieces are made one a frame: a part of a second in the page)
  seed = next;
  const change = at.during(() => { layers.build(next, kind); go(); });
  return { change, after: await fly(45) };
}

const visits = [...WORLD_KINDS.flatMap((kind) => (kind === 'tunnel' ? [['tunnel', 'tube:land'], ['tunnel', 'tube:sponge']] : [[kind, '']])), ...Object.keys(PLACES).map((place) => [place, ''])]
  .filter(([kind]) => !asked || asked.includes(kind));
let next = 11;
for (const [kind, form] of visits) {
  await ok(`the_frame_that_goes_to_${form ? `${kind}_${form.slice(5)}` : kind}_writes_no_program_and_nor_does_the_visit`, async () => {
    if (Object.hasOwn(PLACES, kind)) await loadPlace(kind);
    word(form);
    // from another world, twice: another seed has another form, other colours, another weather (no scene follows one of its own kind)
    for (let i = 0; i < 2; i++) {
      if (layers.world === kind || kind === 'ground') assert.deepEqual((await take('ground', next++)).change, [], `back to the ground, ${next - 1}`);
      const { change, after } = await take(kind, next++);
      assert.equal(layers.world, kind);
      assert.deepEqual(change, [], `${kind} ${next - 1}: ${change.length} in the frame of the change`);
      assert.deepEqual(after, [], `${kind} ${next - 1}: ${after.length} in the seconds after it`);
    }
  });
}

if (!asked) {
  await ok('a_world_that_nothing_made_ahead_does_write_them_so_the_count_is_real', async () => {
    word('tube:land');
    await take('ground', next++);
    assert.ok((await take('tunnel', next++, { ahead: false })).change.length > 10);
  });
}

console.log(`voidgarden-take-builds: ${n} passed`);
process.exit(0);
