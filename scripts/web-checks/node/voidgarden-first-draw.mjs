/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The page's first picture has no program to write for what stands in the scene: what the first draws show was in sight of the compile before them. That
// compile reads the scene once, after one update; what comes into sight between that update and the first draw (a mesh shown only once something of
// its kind is planted) is written and linked in the middle of the draw, and the picture stops as a visit begins. The land differs by the seed, so
// many are asked for what is in sight; one is drawn by three's own renderer over a context that draws nothing (fixtures/stub-gl.mjs) and counted.
// Run: node voidgarden-first-draw.mjs [seeds, a comma between]
import assert from 'node:assert/strict';
import { stubCanvas, stubDocument } from './fixtures/stub-gl.mjs';
import { cases, n } from './tally.mjs';

const VG = '../../../bins/svolderd/web/themes/voidgarden/';
globalThis.document = stubDocument();
globalThis.location = { search: '' };
const { createGpu } = await import(`${VG}gpu.js`);
const { createLayers } = await import(`${VG}layers.js`);
const { createV } = await import(`${VG}vj/state.js`);

const { okLater: ok } = cases();
const [W, H] = [640, 400];
const SEEDS = process.argv[2]?.split(',').map(Number) ?? Array.from({ length: 24 }, (_, i) => i * 7.31 + 1);
/** The one that is drawn: its land plants more than trees. */
const DRAWN = 21;
/** How long the first compile takes, seconds: the flight goes on under it, and the first draw shows the land from there. */
const COMPILED_IN = [0.03, 1, 4];

const U = {
  bass: 0.5, mid: 0.4, high: 0.3, l: 0.4, r: 0.4, width: 0.6, loud: 0.6, flux: 0.2, cent: 0.4, flat: 0.2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0,
  tear: 0, tearY: 0, fade: 1, calm: 0, colRate: 1, volume: 0.5, light: 1,
};
const VJ = createV();
VJ.level = 1;
const frameAt = (seed, t) => {
  const z = -14 * t;
  return {
    t, dt: 1 / 30, cam: { x: 0, y: 7, z, lookX: 0, lookY: 6, lookZ: z - 34, fov: 55, roll: 0, aspect: W / H, dist: 1 }, budget: { grit: true, bloom2: true, q: 1, wfx: true },
    palette: ['#7fe0ff', '#ff7a4d'], seed, section: 'verse', events: [], vj: VJ, looping: true, u: { ...U, seed, time: t, gt: t },
    director: { groove: { kick: 0.2, snare: 0.2, hat: 0.1, energy: 0.7, bar: (t / 2) % 1, down: 0.1 }, beat: 0, bpm: 120, hits: [3, 1, 0], section: 'verse', sections: 1 },
  };
};

/** The page on `seed` up to its first compile. */
async function pageOn(seed) {
  const gpu = await createGpu({ canvas: stubCanvas(W, H), forceWebGL: true });
  gpu.size(W, H);
  const layers = createLayers(gpu, { seed });
  layers.ctx.drawn = false;
  layers.update(frameAt(seed, 0.1));
  return { gpu, layers };
}

/** What the renderer would draw of the scene as it stands, each object with its material: the same questions as three's own list of it. */
function inSight({ gpu, layers }) {
  const { T } = gpu;
  const { scene, camera } = layers.ctx;
  scene.updateMatrixWorld();
  const frustum = new T.Frustum().setFromProjectionMatrix(new T.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const found = new Map();
  scene.traverseVisible((o) => {
    if (!o.material?.visible || !o.layers.test(camera.layers)) return;
    if (o.frustumCulled && !(o.isSprite ? frustum.intersectsSprite(o) : frustum.intersectsObject(o))) return;
    const layer = layers.list.find((l) => { let up = o; while (up && up !== l.object) up = up.parent; return Boolean(up); });
    found.set(`${o.id} ${o.material.id}`, `${layer?.name ?? '?'}: ${o.name || o.type}, ${o.material.name || o.material.type}`);
  });
  return found;
}

const late = new Map(COMPILED_IN.map((later) => [later, []]));
for (const seed of SEEDS) {
  const page = await pageOn(seed);
  const compiled = inSight(page);
  assert.ok(compiled.size > 30, `${compiled.size} things are compiled`);
  for (const later of COMPILED_IN) {
    const found = new Set();
    for (let i = 0; i < 3; i++) {
      page.layers.update(frameAt(seed, 0.1 + later + i / 30));
      for (const [key, what] of inSight(page)) if (!compiled.has(key)) found.add(what);
    }
    if (found.size) late.get(later).push(`seed ${seed.toFixed(2)}: ${[...found].join('; ')}`);
  }
  page.layers.dispose();
}
for (const [later, bad] of late) {
  await ok(`nothing_new_is_in_sight_of_the_first_draws_after_a_compile_of_${later}_s`, () => {
    assert.equal(bad.length, 0, `${bad.length} of ${SEEDS.length} seeds:\n${bad.join('\n')}`);
  });
}

await ok('the_first_draw_writes_no_program_of_the_scene', async () => {
  const page = await pageOn(DRAWN);
  const { gpu, layers } = page;
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  const nodes = gpu.renderer._nodes;
  const write = nodes._createNodeBuilderState.bind(nodes);
  const written = [];
  nodes._createNodeBuilderState = (b) => {
    let top = b.object;
    while (top?.parent) top = top.parent;
    if (top === layers.ctx.scene) written.push(`${b.object.name || b.object.type}, ${b.material.name || b.material.type}, count ${b.object.count}`);
    return write(b);
  };
  layers.update(frameAt(DRAWN, 1.1));
  layers.draw();
  assert.deepEqual(written, []);
});

console.log(`voidgarden-first-draw: ${n} passed`);
process.exit(0);
