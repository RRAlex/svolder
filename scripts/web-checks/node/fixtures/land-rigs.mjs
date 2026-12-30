/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The land in plain node: its cache on a renderer that records what it is asked, and what a camera has over the ground.
//
//   recordedCache(tier, write)   -> `{ cache, order, renderer }`; `flight(terrain, z, yaw)` a frame for its update
//   overGround(worst, cam, terrain)   the worst so far of a camera's way: `under` its height over the ground at the least, `wall` the ground above it within 3 units and
//                                `occl` rock over the line from it to the centre piece (size 2) on its anchor, at the most

import assert from 'node:assert/strict';
import * as T from '../../../../bins/svolderd/web/themes/voidgarden/vendor/three.webgpu.js';
import * as S from '../../../../bins/svolderd/web/themes/voidgarden/vendor/three.tsl.js';
import { terrainNodes } from '../../../../bins/svolderd/web/themes/voidgarden/layers/land.js';
import { shading } from '../../../../bins/svolderd/web/themes/voidgarden/layers/sky.js';
import { createLandCache } from '../../../../bins/svolderd/web/themes/voidgarden/layers/land-cache.js';

/** A cache on a recording renderer of `tier`: each pass is `pass <width>x<height>`, each flush
 * `flush`. */
export function recordedCache(tier, write = null) {
  const order = [];
  let target = null;
  const renderer = {
    autoClear: true,
    backend: tier === 'webgl2' ? { gl: { flush: () => order.push('flush') } } : {},
    getRenderTarget: () => target,
    setRenderTarget: (rt) => { target = rt; },
    render: () => {
      assert.equal(renderer.autoClear, false, 'a tile never clears its target');
      order.push(`pass ${target.viewport.z}x${target.viewport.w}`);
    },
  };
  const ctx = { T, S, gpu: { renderer }, caps: { tier, floatTargets: true } };
  ctx.lib = { uniformBlock: () => ({}) };
  ctx.u = {};
  const sh = shading(ctx);
  const nodes = terrainNodes(ctx);
  return { cache: createLandCache(ctx, nodes, sh, write), order, renderer };
}
/** A frame of a flight along the river at `z`, turned by `yaw`. */
export const flight = (t, z, yaw = 0) => ({
  cam: { x: t.riverX(z), y: 9, z, lookX: t.riverX(z) + Math.sin(yaw) * 34, lookY: 4, lookZ: z - Math.cos(yaw) * 34 },
});

const RING = [[3, 0], [-3, 0], [0, 3], [0, -3], [2.1, 2.1], [-2.1, -2.1], [2.1, -2.1], [-2.1, 2.1]];
export function overGround(worst, c, terrain) {
  worst.under = Math.min(worst.under, c.y - Math.max(terrain.height(c.x, c.z), 0));
  for (const [ox, oz] of RING) worst.wall = Math.max(worst.wall, Math.max(terrain.height(c.x + ox, c.z + oz), 0) - c.y);
  const az = c.anchorZ - 23;
  const hx = (terrain.flightX ?? terrain.riverX)(az);
  const hy = Math.max(Math.max(terrain.height(hx, az), 0) + 4.1, c.anchorY * 0.35 + 4.1) + 0.6;
  for (let k = 1; k < 20; k++) {
    const t = k / 20;
    worst.occl = Math.max(worst.occl, Math.max(terrain.height(c.x + (hx - c.x) * t, c.z + (az - c.z) * t), 0) - (c.y + (hy - c.y) * t));
  }
}
