/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's stills repeating: a still of a seed gets the same land cache windows whatever frame the
// cache drew before it (the first frame of another seed starts the windows from rest), and keeps no tile of that frame. Run:
// node voidgarden-still-repeat.mjs
import assert from 'node:assert/strict';
import { createTerrain, terrainNodes } from '../../../bins/svolderd/web/themes/voidgarden/layers/land.js';
import { shading } from '../../../bins/svolderd/web/themes/voidgarden/layers/sky.js';
import { createLandCache } from '../../../bins/svolderd/web/themes/voidgarden/layers/land-cache.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('ok', name); };
const S = await import('../../../bins/svolderd/web/themes/voidgarden/vendor/three.tsl.js');
const T = await import('../../../bins/svolderd/web/themes/voidgarden/vendor/three.webgpu.js');

/** A cache on a recording renderer of `tier`: each pass is `pass <width>x<height>`, each flush
 * `flush`. */
function recordedCache(tier, write = null) {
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
const flight = (t, z, yaw = 0) => ({
  cam: { x: t.riverX(z), y: 9, z, lookX: t.riverX(z) + Math.sin(yaw) * 34, lookY: 4, lookZ: z - Math.cos(yaw) * 34 },
});

ok('a still of a seed starts the windows from rest, whichever seed the cache drew before it', () => {
  for (const tier of ['webgl2', 'webgpu']) {
    const windows = (cache) => cache.levels.map((L) => [L.cx, L.cz, JSON.stringify(L.shown)]);
    const t = createTerrain(3);
    // the still's frame: no time step, the same second for every seed, the camera a few units from the one before it
    const at = (yaw) => ({ ...flight(t, -100, yaw), dt: 0, t: 20 });
    const fresh = recordedCache(tier).cache;
    fresh.update(at(0.6), t);
    const used = recordedCache(tier).cache;
    const other = createTerrain(7);
    used.update(at(-0.6), other);
    used.update(at(-0.6), other);
    used.update(at(0.6), t);
    assert.deepEqual(windows(used), windows(fresh), `${tier}: the windows of a still after another seed's still`);
  }
});

ok('a still draws its whole windows, so what lies past the coarsest one never shows a tile of the still before', () => {
  for (const tier of ['webgl2', 'webgpu']) {
    const t = createTerrain(3);
    const at = (whole) => ({ ...flight(t, -100, 0.6), dt: 0, t: 20, ...(whole ? { whole: true } : null) });
    const { cache } = recordedCache(tier);
    cache.update(at(true), createTerrain(7));
    cache.update(at(true), t);
    assert.equal(cache.settled(), true, `${tier}: nothing is left to draw`);
    for (const L of cache.levels) assert.ok(L.kon.every((on) => on === 1), `${tier} level ${L.k}: every slot is this seed's`);
    // a live frame of a new seed keeps its few tiles a frame: the ring comes in over the next frames
    const live = recordedCache(tier).cache;
    live.update(at(false), t);
    assert.equal(live.settled(), false, `${tier}: a live frame does not draw the ring at once`);
  }
});

console.log(`${n} cases`);
