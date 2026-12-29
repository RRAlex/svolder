/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// A program compiled ahead on the WebGL2 tier while frames write others that read its buffers is the program it is with no frame beside it. Three keeps
// the name a program gives a buffer on the buffer's node and reads it back at the end of a build that pauses for frames, so another program written in
// a pause can leave its own name there: `nodeAttribute10 undeclared`, and what the program draws is missing. Three's own renderer runs here over a
// context that draws nothing (fixtures/stub-gl.mjs), with a pause at every step of a compile and a frame in each.
// Run: node voidgarden-own-names.mjs
import assert from 'node:assert/strict';
import { stubCanvas, stubDocument } from './fixtures/stub-gl.mjs';

const VG = '../../../bins/svolderd/web/themes/voidgarden/';
globalThis.document = stubDocument();
globalThis.location = { search: '' };
const { createGpu } = await import(`${VG}gpu.js`);

const ROUNDS = 30;
const N = 8;
let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('ok', name); };

const gpu = await createGpu({ canvas: stubCanvas(64, 64), forceWebGL: true });
const { T, S } = gpu;
const camera = new T.PerspectiveCamera();
gpu.render(new T.Scene(), camera); // (the renderer's own last pass)

/** Every program written, by the name of what it is for. */
const written = [];
const nodes = gpu.renderer._nodes;
const write = nodes._createNodeBuilderState.bind(nodes);
nodes._createNodeBuilderState = (b) => {
  const state = write(b);
  written.push({ name: b.material?.name ?? b.compute.name, code: state.vertexShader || state.computeShader });
  return state;
};
const codeOf = (name) => written.findLast((p) => p.name === name).code;

const buffers = () => [S.instancedArray(N, 'vec4'), S.instancedArray(N, 'vec4')];
const sum = (count) => { let s = S.float(0); for (let k = 0; k < count; k++) s = s.add(S.uniform(k)); return s; };
/** A mesh that stands where the buffers say; `uniforms` of them come first, so the buffers' names count on from there. */
function meshOf([a, b], name, uniforms) {
  const material = new T.MeshBasicNodeMaterial();
  material.name = name;
  material.positionNode = S.positionLocal.add(sum(uniforms)).add(a.element(S.instanceIndex).xyz).add(b.element(S.instanceIndex).xyz);
  material.colorNode = S.varying(b.element(S.instanceIndex));
  const mesh = new T.Mesh(new T.PlaneGeometry(1, 1), material);
  mesh.count = N;
  mesh.frustumCulled = false;
  const scene = new T.Scene();
  scene.add(mesh);
  return scene;
}
/** A pass that moves the buffers on, `uniforms` of them named first. */
const passOf = ([a, b], name, uniforms) => S.Fn(() => {
  const i = S.instanceIndex;
  const by = sum(uniforms).toVar();
  a.element(i).assign(a.element(i).add(by));
  b.element(i).assign(b.element(i).add(a.element(i)));
})().compute(N).setName(name);

/** Run `compile` with a pause at every step of it; `frame(k)` in each pause. The number of frames. */
async function amongFrames(compile, frame) {
  const clock = performance.now;
  let skipped = 0;
  let live = true;
  let frames = 0;
  const draw = () => {
    if (!live) return;
    frame(frames++);
    requestAnimationFrame(draw);
  };
  performance.now = () => clock.call(performance) + (skipped += 20);
  try {
    requestAnimationFrame(draw);
    await compile();
  } finally {
    live = false;
    delete performance.now;
  }
  return frames;
}

const AHEAD = {
  mesh: { make: (own, name) => { const scene = meshOf(own, name, 2); return () => gpu.compile(scene, camera); } },
  pass: { make: (own, name) => { const pass = passOf(own, name, 2); return () => gpu.compileCompute([pass]); } },
};
const BESIDE = {
  mesh: (own, name, uniforms) => gpu.render(meshOf(own, name, uniforms), camera),
  pass: (own, name, uniforms) => gpu.renderer.compute(passOf(own, name, uniforms)),
};
for (const [ahead, { make }] of Object.entries(AHEAD)) {
  for (const [beside, put] of Object.entries(BESIDE)) {
    await ok(`a_${ahead}_compiled_while_frames_write_a_${beside}_on_its_buffers_is_the_same_program`, async () => {
      await make(buffers(), 'ahead')();
      const alone = codeOf('ahead');
      assert.match(alone, /\/\/ transforms\n\t\w+ = nodeAttribute\d+;/, 'it names its buffers at the end of its build');
      let frames = 0;
      const changed = [];
      for (let i = 0; i < ROUNDS; i++) {
        const own = buffers();
        frames += await amongFrames(make(own, 'ahead'), (k) => put(own, 'beside', 3 + ((i + k) % 5)));
        if (codeOf('ahead') !== alone) changed.push(i);
      }
      assert.ok(frames >= ROUNDS, `${frames} frames came between`);
      assert.equal(changed.length, 0, `${changed.length} of ${ROUNDS} compiles came out as another program`);
    });
  }
}

console.log(`voidgarden-own-names: ${n} passed`);
process.exit(0);
