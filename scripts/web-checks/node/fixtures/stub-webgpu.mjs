/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// A WebGPU device that takes every call and draws nothing, so that three's own renderer runs on its WebGPU side in
// plain node: for what it asks of a card, its programs and textures. (`stub-gl.mjs` is the same for WebGL2.)
//
//   stubWebGpu()   -> `{ canvas(w, h), programs, textures, bytes(), remove() }`: the page's `navigator.gpu` until then
//     programs     every draw's program asked for, `{ label, formats, depth, ahead }`: its target's formats (one with
//                  none is refused, as a browser does), and whether a compile ahead asked for it or a draw
//     textures     a Set of those not destroyed yet, `{ format, width, height, bytes }`; `bytes()` is their sum

const CLASSES = [
  'ImageBitmap', 'HTMLImageElement', 'HTMLCanvasElement', 'OffscreenCanvas', 'VideoFrame', 'HTMLVideoElement',
  'GPURenderBundleEncoder',
];
for (const name of CLASSES) globalThis[name] ??= class {};
globalThis.self ??= globalThis;
globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 0);
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);
for (const name of ['GPUBufferUsage', 'GPUTextureUsage', 'GPUMapMode']) {
  globalThis[name] ??= new Proxy({}, { get: (_, key) => (typeof key === 'string' ? 1 : undefined) });
}

/** An object of the device: what isn't in `own` is a call that gives another one. */
const thing = (own = {}) => new Proxy(own, {
  get(t, key) {
    if (!(key in t) && typeof key === 'string' && key !== 'then') t[key] = () => thing();
    return t[key];
  },
});

const PIXEL_BYTES = {
  rgba8unorm: 4, bgra8unorm: 4, rgba16float: 8, depth24plus: 4, depth32float: 4,
};

export function stubWebGpu() {
  const programs = [];
  const textures = new Set();
  const program = (d, ahead) => {
    const formats = Array.from(d.fragment.targets, (to) => to.format);
    programs.push({
      label: d.label, formats, depth: d.depthStencil?.format ?? null, ahead,
    });
    if (formats.includes(undefined)) throw new TypeError("Failed to read the 'format' property");
    return thing();
  };
  const device = thing({
    features: new Set(['core-features-and-limits']),
    limits: { maxUniformBufferBindingSize: 65536 },
    lost: new Promise(() => {}),
    queue: thing(),
    popErrorScope: async () => null,
    createBuffer({ size }) {
      const held = new ArrayBuffer(size);
      return thing({ size, getMappedRange: () => held, mapAsync: async () => {} });
    },
    createTexture({ format, size }) {
      const [width, height] = [size.width ?? size[0], size.height ?? size[1] ?? 1];
      const bytes = width * height * (PIXEL_BYTES[format] ?? 4);
      const texture = thing({
        format, width, height, bytes, destroy() { textures.delete(texture); },
      });
      textures.add(texture);
      return texture;
    },
    createRenderPipeline: (d) => program(d, false),
    createRenderPipelineAsync: async (d) => program(d, true),
    createComputePipelineAsync: async () => thing(),
  });
  const was = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const adapter = {
    features: new Set(), limits: {}, info: {}, requestDevice: async () => device,
  };
  const gpu = { requestAdapter: async () => adapter, getPreferredCanvasFormat: () => 'bgra8unorm' };
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', gpu }, configurable: true });
  return {
    programs,
    textures,
    bytes: () => [...textures].reduce((sum, { bytes }) => sum + bytes, 0),
    canvas(width, height) {
      const shown = thing({ format: 'bgra8unorm', width, height });
      const context = thing({ getCurrentTexture: () => shown });
      const getContext = (kind) => (kind === 'webgpu' ? context : null);
      return {
        width, height, style: {}, addEventListener() {}, removeEventListener() {}, getContext,
      };
    },
    remove() {
      if (was) Object.defineProperty(globalThis, 'navigator', was);
      else delete globalThis.navigator;
    },
  };
}
