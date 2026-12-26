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
//   computeAhead(gpu, passes)        for compute passes: `tick(live)` each frame, `ready` once they are compiled, `making` while
//                                    they are: no frame may run one then (a pass half made throws). The compile starts on the
//                                    second live frame: the first picture does not wait for it.

import { afterCompiles } from '../gpu.js';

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
