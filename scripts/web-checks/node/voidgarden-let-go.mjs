/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What is let go while a compile ahead still makes it leaves nothing behind on the WebGL2 tier. A browser with KHR_parallel_shader_compile links programs
// beside the page, and three asks every frame whether one is done; of a deleted program that is never said, so a compile whose material went meanwhile
// would never end: what it made of a world already let go stays for good, and the compiles behind it wait. (The software renderer links in the call and
// has no such time.) Three's own renderer runs here over a context that draws nothing (fixtures/stub-gl.mjs) and links in `LINK_MS`.
// Run: node voidgarden-let-go.mjs
import assert from 'node:assert/strict';
import { stubCanvas, stubDocument } from './fixtures/stub-gl.mjs';
import { cases, n } from './tally.mjs';

const VG = '../../../bins/svolderd/web/themes/voidgarden/';
globalThis.document = stubDocument();
globalThis.location = { search: '' };
const { createGpu } = await import(`${VG}gpu.js`);

const LINK_MS = 40;
const { okLater: ok } = cases(process.argv[2]);
const rest = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** A renderer whose programs link beside the page; `links` says of each program when it began, and whether it was deleted before it was done. */
async function stage() {
  const canvas = stubCanvas(64, 64);
  const gl = canvas.getContext('webgl2');
  const links = new Map();
  const DONE = 0x91b1;
  gl.getExtension = (name) => (name === 'KHR_parallel_shader_compile' ? { COMPLETION_STATUS_KHR: DONE } : null);
  gl.linkProgram = (p) => links.set(p, { at: performance.now(), done: false, deleted: 0, early: false });
  gl.deleteProgram = (p) => {
    const link = links.get(p);
    link.deleted++;
    link.early ||= !link.done;
  };
  gl.getProgramParameter = (p, what) => {
    const link = links.get(p);
    if (what !== DONE) {
      if (link) link.done = true; // (any other question waits for the link)
      return true;
    }
    if (link.deleted) return null;
    link.done ||= performance.now() - link.at >= LINK_MS;
    return link.done;
  };
  const gpu = await createGpu({ canvas, forceWebGL: true });
  assert.ok(gpu.renderer.backend.parallel, 'the renderer links beside the page');
  gpu.render(new gpu.T.Scene(), new gpu.T.PerspectiveCamera()); // (the renderer's own last pass)
  return { gpu, links };
}

/** Resolves when a program is being linked that was not before. */
async function linking(links, before) {
  while (links.size === before) await rest(1);
}

/** Whether `running` ends within `ms`. */
const ends = (running, ms = 1500) => Promise.race([running.then(() => true), rest(ms).then(() => false)]);

let k = 0;
/** A scene of one mesh whose program no other has. */
function sceneOf({ T, S }) {
  const material = new T.MeshBasicNodeMaterial();
  material.colorNode = S.vec4(S.uv().x.mul(++k + 0.5), 0, 0, 1);
  const mesh = new T.Mesh(new T.BoxGeometry(1, 1, 1), material);
  mesh.frustumCulled = false;
  const scene = new T.Scene();
  scene.add(mesh);
  return { scene, free() { scene.remove(mesh); mesh.geometry.dispose(); material.dispose(); } };
}

await ok('a_compile_ends_and_leaves_nothing_when_its_mesh_is_let_go_while_the_program_links', async () => {
  const { gpu, links } = await stage();
  const camera = new gpu.T.PerspectiveCamera();
  const { memory } = gpu.renderer.info;
  const before = { geometries: memory.geometries, links: links.size };
  const world = sceneOf(gpu);
  const running = gpu.compile(world.scene, camera);
  await linking(links, before.links);
  world.free();
  const next = gpu.compile(sceneOf(gpu).scene, camera);
  assert.ok(await ends(running), 'the compile ends');
  assert.equal(memory.geometries, before.geometries, 'and frees again what it made of the mesh');
  assert.ok(await ends(next), 'the next compile gets its turn');
  await rest(0);
  const [gone] = [...links.values()].slice(before.links);
  assert.deepEqual([gone.deleted, gone.early], [1, false], 'its program is deleted once, after it was linked');
});

await ok('a_compute_pass_let_go_while_its_program_links_ends_its_compile_too', async () => {
  const { gpu, links } = await stage();
  const { S } = gpu;
  const buffer = S.instancedArray(8, 'vec4');
  const pass = S.Fn(() => { buffer.element(S.instanceIndex).assign(S.vec4(1)); })().compute(8);
  const before = links.size;
  const running = gpu.compileCompute([pass]);
  await linking(links, before);
  pass.dispose();
  assert.ok(await ends(running), 'the compile ends');
  await rest(0);
  const [gone] = [...links.values()].slice(before);
  assert.deepEqual([gone.deleted, gone.early], [1, false], 'its program is deleted once, after it was linked');
});

await ok('a_program_that_is_linked_is_deleted_at_once', async () => {
  const { gpu, links } = await stage();
  const before = links.size;
  const world = sceneOf(gpu);
  await gpu.compile(world.scene, new gpu.T.PerspectiveCamera());
  assert.deepEqual([...links.values()].slice(before).map((l) => l.deleted), [0]);
  world.free();
  assert.deepEqual([...links.values()].slice(before).map((l) => l.deleted), [1]);
});

await ok('a_mesh_made_again_while_the_first_ones_program_links_gets_a_program_of_its_own', async () => {
  const { gpu, links } = await stage();
  const camera = new gpu.T.PerspectiveCamera();
  const before = links.size;
  const first = sceneOf(gpu);
  k--;
  const second = sceneOf(gpu); // (the same code)
  const one = gpu.compile(first.scene, camera);
  await linking(links, before);
  first.free();
  const two = gpu.compile(second.scene, camera);
  assert.ok(await ends(one) && await ends(two));
  await rest(0);
  assert.deepEqual([...links.values()].slice(before).map((l) => l.deleted), [1, 0], 'the first is deleted, the second stands');
});

console.log(`voidgarden-let-go: ${n} passed`);
process.exit(0);
