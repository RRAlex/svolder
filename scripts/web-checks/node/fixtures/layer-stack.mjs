/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The page's own layers with its camera rig and director on a card that draws nothing, a step at a time.
//
//   cardOf(tier, compile)   the `gpu` of `createLayers`; `compile(scene, camera)` when the case has one
//   stackOf(tier, { seed, centre, world, compile, light, more })   -> `{ gpu, layers, rig, director, t, heroLayer, step(over) }`. A step is a 30th of a second or `over.dt`,
//                    with `over.events`, `over.live` (the loops) and `over.motion`; `light(over)` is laid over the rig's numbers and `more(over)` over the layers' frame

import * as T from '../../../../bins/svolderd/web/themes/voidgarden/vendor/three.webgpu.js';
import * as S from '../../../../bins/svolderd/web/themes/voidgarden/vendor/three.tsl.js';
import { createLayers } from '../../../../bins/svolderd/web/themes/voidgarden/layers.js';
import { createRig } from '../../../../bins/svolderd/web/themes/voidgarden/motion.js';
import { createDirector } from '../../../../bins/svolderd/web/themes/voidgarden/director.js';

export const cardOf = (tier, compile) => ({
  T, S, tier, compile, render() {},
  caps: { tier, compute: true, neighbours: tier === 'webgpu', timestamps: false, maxParticles: tier === 'webgpu' ? 160000 : 40000 },
  renderer: { compute() {}, getDrawingBufferSize: (v) => v.set(1280, 800) },
});

export function stackOf(tier, {
  seed = 5, centre = null, world = null, compile, light = null, more = null,
} = {}) {
  const gpu = cardOf(tier, compile);
  const layers = createLayers(gpu, { seed, centre, world });
  const rig = createRig({ seed });
  const director = createDirector();
  director.state.seed = seed;
  const api = {
    gpu, layers, rig, director, t: 0,
    heroLayer: layers.list.find((l) => l.name === 'hero'),
    step(over = {}) {
      const dt = over.dt ?? 1 / 30;
      api.t += dt;
      rig.step(dt, {
        motion: over.motion ?? 'full', features: {}, cues: {}, director: director.state, events: [], aspect: 1.6, terrain: layers.ctx.terrain ?? undefined,
      });
      layers.update({
        t: api.t, dt, cam: rig.cam, u: { ...rig.u, ...light?.(over) }, budget: { q: 1 }, palette: null, seed, director: director.state,
        events: over.events ?? [], looping: over.live, ...more?.(over),
      });
    },
  };
  return api;
}
