/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What the theme's layers ask of a graphics card, in plain node, with nothing drawn: enough to build the real layers and to have three write their programs.
//
//   bareGpu(T, S, tier, { caps, renderer, ...own })   -> the `gpu` of `createLayers`; `caps`, `renderer` and `own` are laid over it
//   writerOf(T, tier)   -> `write(mesh, { scene, camera, material })`: the program of a mesh on three's own shader builder for that renderer, `vertexShader`,
//                       `fragmentShader`, `uniforms` and `getBindings()` of what it returns

export const bareGpu = (T, S, tier, { caps, renderer, ...own } = {}) => ({
  T, S, tier, render() {}, compile: () => Promise.resolve(),
  caps: { tier, compute: true, neighbours: false, timestamps: false, maxParticles: 40000, ...caps },
  renderer: {
    autoClear: true, backend: { extensions: { has: () => true } }, compute() {}, render() {}, setClearColor() {}, setRenderTarget() {}, getRenderTarget: () => null,
    getDrawingBufferSize: (v) => v.set(1280, 720), getClearColor: (c) => c, getClearAlpha: () => 1, ...renderer,
  },
  ...own,
});

export function writerOf(T, tier) {
  const canvas = { width: 8, height: 8, style: {}, addEventListener() {}, removeEventListener() {}, getContext: () => null };
  const renderer = new T.WebGPURenderer({ canvas, forceWebGL: tier !== 'webgpu' });
  renderer._initialized = true;
  renderer._bindings = { getSharedBindGroup: (g) => g };
  if (tier === 'webgpu') {
    renderer.backend.device = { limits: {}, features: new Set() };
    renderer.backend.hasFeature = () => false;
    renderer.backend.capabilities = { getUniformBufferLimit: () => 65536 };
  }
  return (mesh, { scene = new T.Scene(), camera = new T.PerspectiveCamera(), material = mesh.material } = {}) => {
    const b = renderer.backend.createNodeBuilder(mesh, renderer);
    Object.assign(b, { scene, material, camera });
    b.context.material = material;
    b.build();
    return b;
  };
}
