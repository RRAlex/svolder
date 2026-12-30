/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The GPU time Void Garden reads on the WebGPU tier is the whole frame's, also when a draw copies the picture made so far (glass,
// a lens over the scene): the engine ends the pass for the copy and goes on in a second one. The engine's own backend and timer
// run here over a made-up device whose passes take the time they are given.
// Run: node voidgarden-gpu-time.mjs
import assert from 'node:assert/strict';
import { cases, n } from './tally.mjs';

globalThis.GPUBufferUsage ??= { MAP_READ: 1, COPY_SRC: 4, COPY_DST: 8, QUERY_RESOLVE: 512 };
globalThis.GPUMapMode ??= { READ: 1 };
const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
const T = await import(`${WEB}vendor/three.webgpu.js`);
const { timeWholePasses } = await import(`${WEB}gpu.js`);

const { okLater: ok } = cases(process.argv[2]);

/** The engine's backend over a device that only keeps time: `spend(ms)` is work in the open pass. */
function stage({ whole }) {
  let clock = 0n;
  const queries = new BigUint64Array(4096);
  const buffer = () => ({ mapState: 'unmapped', async mapAsync() { this.mapState = 'mapped'; }, getMappedRange: (from, bytes) => queries.slice(0, bytes / 8).buffer, unmap() { this.mapState = 'unmapped'; } });
  const encoder = () => ({
    beginRenderPass({ timestampWrites: at }) {
      const { beginningOfPassWriteIndex: first, endOfPassWriteIndex: last } = at;
      queries[first] = clock;
      return { end() { queries[last] = clock; } };
    },
    copyTextureToTexture() {},
    resolveQuerySet() {},
    copyBufferToBuffer() {},
    finish: () => null,
  });
  const device = { createQuerySet: () => ({}), createBuffer: buffer, createCommandEncoder: encoder, queue: { submit() {} } };
  const backend = new T.WebGPUBackend({ trackTimestamp: true });
  backend.device = device;
  backend.renderer = { info: { frame: 1, render: { frameCalls: 0, timestamp: 0 }, compute: { frameCalls: 0 } }, backend };
  if (whole) timeWholePasses(backend.renderer);
  const picture = { format: 'rgba16float', mipLevelCount: 1 };
  const copy = { generateMipmaps: false };
  backend.get(copy).texture = picture;
  let made = 0;
  return {
    backend,
    spend(ms) { clock += BigInt(Math.round(ms * 1e6)); },
    begin() {
      const texture = {};
      backend.get(texture).texture = picture;
      const context = { id: ++made, renderTarget: {}, textures: [texture], depth: false, stencil: false, viewport: null, scissor: null };
      backend.renderer.info.render.frameCalls++;
      backend.updateTimeStampUID(context);
      const descriptor = { colorAttachments: [{ loadOp: 'clear' }] };
      backend.initTimestampQuery('render', backend.getTimestampUID(context), descriptor);
      const data = backend.get(context);
      Object.assign(data, { descriptor, encoder: encoder() });
      data.currentPass = data.encoder.beginRenderPass(descriptor);
      return context;
    },
    copy(context) { backend.copyFramebufferToTexture(copy, context, { x: 0, y: 0, z: 1, w: 1 }); },
    end(context) { backend.get(context).currentPass.end(); },
    read: () => backend.resolveTimestampsAsync('render'),
    next() { backend.renderer.info.frame++; backend.renderer.info.render.frameCalls = 0; },
  };
}

/** A frame: 6 ms of scene, a copy, `after` ms of glass, then a pass of 2 ms. */
function frame(s, after, copies = 1) {
  const scene = s.begin();
  s.spend(6);
  for (let i = 0; i < copies; i++) {
    s.copy(scene);
    s.spend(after);
  }
  s.end(scene);
  const post = s.begin();
  s.spend(2);
  s.end(post);
}
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-3, `${a} ms read, ${b} spent`);

await ok('the engine alone forgets what a pass spent before its copy (this file is not needed once it does not)', async () => {
  const s = stage({ whole: false });
  frame(s, 1);
  near(await s.read(), 3);
});

await ok('a pass that copies the picture is read whole, before the copy and after it', async () => {
  const s = stage({ whole: true });
  frame(s, 1);
  near(await s.read(), 9);
});

await ok('each copy of a pass adds its part, and a frame without one is read as before', async () => {
  const s = stage({ whole: true });
  frame(s, 1, 3);
  near(await s.read(), 11);
  s.next();
  const plain = s.begin();
  s.spend(5);
  s.end(plain);
  near(await s.read(), 5);
});

await ok('a picture drawn in the middle of a pass keeps its own time', async () => {
  const s = stage({ whole: true });
  const scene = s.begin();
  s.spend(4);
  const inner = s.begin(); // a target the scene's own draw fills first
  s.end(inner);
  s.copy(scene);
  s.spend(3);
  s.end(scene);
  near(await s.read(), 7);
  assert.deepEqual([...s.backend.timestampQueryPool.render.timestamps.values()].map((ms) => Math.round(ms)).sort(), [0, 3, 4]);
});

await ok('the read answers for the last frame only, however many were drawn since', async () => {
  const s = stage({ whole: true });
  for (const after of [9, 1, 4]) {
    s.next();
    frame(s, after);
  }
  near(await s.read(), 12);
});

await ok('a copy outside a pass and a renderer without timers are left as they are', async () => {
  const s = stage({ whole: true });
  const context = s.begin();
  s.spend(1);
  s.end(context);
  s.backend.get(context).currentPass = null;
  s.copy(context);
  near(await s.read(), 1);
  const bare = { backend: {} };
  timeWholePasses(bare);
  assert.deepEqual(bare, { backend: {} });
});

console.log(`${n} cases`);
