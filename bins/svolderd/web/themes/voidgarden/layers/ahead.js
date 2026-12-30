/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What a layer draws or computes for the first time some seconds in, compiled in the background before that: made on the frame
// that first asks for it, it holds that frame for as long as its shaders take (100 ms and more on WebGL2).
//
//   createAhead(ctx)                 for the passes drawn over the finished picture (flash, whip blur, veil, cover lens)
//     .ready(pass, draw, live)       whether `pass` may draw on this frame. On a live frame the first ask starts a compile of
//                                    `draw(pass)` as it stands (tsl/post.js `compileNow`: the renderer calls in it compile what they
//                                    would draw) and the answer is false until it has settled. True at once for a frame that is
//                                    not live (a still has no later frame to wait for) and where nothing compiles ahead (a fake).
//     .free(pass, dispose)           `dispose()` once no compile of the renderer can still read the pass
//   stageOver(ctx, own)             a context for something to be built and updated once on beside what is on show: its scene, terrain and land mirror are
//                                    scratch ones, and `own` with them (the reads that matter fall through to `ctx`), so nothing on show is touched.
//                                    `stage.live` false hands every one of them back to `ctx`
//   overCanvas(T, renderer, quad)    draws such a pass: no tone mapping or colour conversion (the picture is already display values), no clear (the canvas keeps
//                                    what the chain drew)
//   computeAhead(gpu, passes)        for compute passes: `tick(live)` each frame, `ready` once they are compiled, `making` while
//                                    they are: no frame may run one then (a pass half made throws). The compile starts on the
//                                    second live frame: the first picture does not wait for it.

import { afterCompiles } from '../gpu.js';

export function stageOver(ctx, own) {
  const scene = new ctx.T.Scene();
  if (ctx.scene.background?.clone) scene.background = ctx.scene.background.clone();
  const all = {
    scene, terrain: ctx.terrain ? Object.create(ctx.terrain) : null, land: ctx.land ? Object.create(ctx.land, { mirror: { value: null } }) : null, ...own,
  };
  const stage = Object.create(ctx);
  stage.live = true;
  for (const key of Object.keys(all)) {
    Object.defineProperty(stage, key, { get: () => (stage.live ? all[key] : ctx[key]), enumerable: true });
  }
  return stage;
}

export function overCanvas(T, renderer, quad) {
  const { autoClear, toneMapping, outputColorSpace } = renderer;
  renderer.autoClear = false;
  renderer.toneMapping = T.NoToneMapping;
  renderer.outputColorSpace = T.ColorManagement.workingColorSpace;
  quad.render(renderer);
  renderer.autoClear = autoClear;
  renderer.toneMapping = toneMapping;
  renderer.outputColorSpace = outputColorSpace;
}

export function createAhead(ctx) {
  const settled = new WeakMap();
  return {
    ready(pass, draw, live) {
      const compile = ctx.chain?.compile;
      if (!live || !compile) return true;
      if (!settled.has(pass)) {
        settled.set(pass, false);
        const done = () => { if (settled.has(pass)) settled.set(pass, true); };
        Promise.resolve(compile(() => {
          ctx.gpu.renderer.setRenderTarget(null);
          draw(pass);
        }, () => settled.has(pass))).then(done, done);
      }
      return settled.get(pass);
    },
    free(pass, dispose) {
      settled.delete(pass);
      afterCompiles(ctx.gpu.renderer, dispose);
    },
  };
}

export function computeAhead(gpu, passes) {
  let frames = 0;
  const ahead = {
    ready: typeof gpu?.compileCompute !== 'function' || passes.length === 0,
    making: false,
    tick(live) {
      if (ahead.ready || !live || ++frames !== 2) return;
      ahead.making = true;
      const done = () => { ahead.ready = true; ahead.making = false; };
      Promise.resolve(gpu.compileCompute(passes)).then(done, done);
    },
  };
  return ahead;
}
