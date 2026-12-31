/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the smooth relief under Void Garden's land (themes/voidgarden/layers/land-cache.js): the low height a pixel's
// occlusion is measured against, kept at the corners of the land's rings in a texture each and drawn only where the flight brings new
// corners. On a renderer that writes down what it is asked, every corner of every ring always reads the number of its own place, land
// and drift, however the camera flies, turns, jumps or stands; a flight draws a few narrow strips and a still camera nothing. On three's
// own shader builders a ring's corners do not work the terrain's noise out themselves, but where a float texture cannot be drawn into
// they do, as the picture has to be the same there. Run: node voidgarden-land-relief.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { bareGpu, writerOf } from './fixtures/bare-gpu.mjs';
import { cases, n } from './tally.mjs';

const ROOT = process.env.VOIDGARDEN ?? '../../../bins/svolderd/web/themes/voidgarden';
const T = await import(`${ROOT}/vendor/three.webgpu.js`);
const S = await import(`${ROOT}/vendor/three.tsl.js`);
const { createLayers } = await import(`${ROOT}/layers.js`);
const { ok } = cases(process.argv[2]);

/** The first factor of the terrain's lattice hash (layers/land.js `lattice`): in a program's text, the terrain's noise is worked out there. */
const NOISE = /524114809u|0x1f3d5b79/i;

for (const tier of ['webgl2', 'webgpu']) {
  const programs = (caps, extensions = true) => {
    const gpu = bareGpu(T, S, tier, { caps: { compute: tier === 'webgpu', floatTargets: true, ...caps }, renderer: { backend: { extensions: { has: () => extensions } } } });
    const { ctx } = createLayers(gpu, { seed: 0 });
    ctx.land.cache.ensure();
    const write = writerOf(T, tier);
    return ctx.land.parked().map((mesh) => write(mesh, ctx).vertexShader);
  };
  ok(`${tier}: no ring works the terrain's noise out at its corners`, () => {
    for (const [i, text] of programs().entries()) assert.ok(!NOISE.test(text), `ring ${i}: ${text.length} letters`);
  });
  ok(`${tier}: a page that cannot draw into a float texture works it out at the corners`, () => {
    for (const [i, text] of programs({ floatTargets: false }, false).entries()) assert.match(text, NOISE, `ring ${i}`);
  });
}

const { SIDE, STRIP, createRelief, follow } = await import(`${ROOT}/layers/land-cache.js`);
const { SEGMENT, createTerrain, terrainNodes } = await import(`${ROOT}/layers/land.js`);
const { shading } = await import(`${ROOT}/layers/sky.js`);
const mod = (a, b) => ((a % b) + b) % b;

ok('the kept square follows the wanted one: all of it is held, no two of its corners share a place, and what is drawn is what was missing', () => {
  const kept = { on: false, x0: 0, x1: 0, z0: 0, z1: 0 };
  const rects = [];
  const cells = new Map();
  const spot = (x, z) => mod(z, SIDE) * SIDE + mod(x, SIDE);
  const half = 180;
  let [x, z, seed] = [0, 0, 7];
  const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 2 ** 32; };
  for (let f = 0; f < 700; f++) {
    // (a flight that sways and turns round; a jump now and then)
    z -= f % 300 < 220 ? 2 * Math.round(rnd() * 3) : -2 * Math.round(rnd() * 9);
    x += 2 * Math.round((rnd() - 0.5) * 8);
    if (f % 137 === 136) { x += 2 * Math.round((rnd() - 0.5) * 900); z -= 2 * Math.round(rnd() * 900); }
    const want = { x0: x - half, x1: x + half + 1, z0: z - half, z1: z + half + 1 };
    const count = follow(kept, want, rects);
    for (let i = 0; i < count; i++) {
      const r = rects[i];
      assert.ok(r.x1 > r.x0 && r.z1 > r.z0 && r.x1 - r.x0 <= SIDE && r.z1 - r.z0 <= SIDE, `frame ${f}: ${JSON.stringify(r)}`);
      for (let gz = r.z0; gz < r.z1; gz++) for (let gx = r.x0; gx < r.x1; gx++) cells.set(spot(gx, gz), gx * 1e7 + gz);
    }
    assert.ok(kept.x1 - kept.x0 <= SIDE && kept.z1 - kept.z0 <= SIDE);
    if (f % 7 && !count) continue;
    for (let gz = want.z0; gz < want.z1; gz += 3) for (let gx = want.x0; gx < want.x1; gx += 3) assert.equal(cells.get(spot(gx, gz)), gx * 1e7 + gz, `frame ${f}: corner ${gx}, ${gz}`);
    for (const [gx, gz] of [[want.x0, want.z0], [want.x1 - 1, want.z0], [want.x0, want.z1 - 1], [want.x1 - 1, want.z1 - 1]]) assert.equal(cells.get(spot(gx, gz)), gx * 1e7 + gz, `frame ${f}: the corner of the square`);
  }
});

/** The relief on a renderer that keeps, for every place of its textures, what was drawn there: the corner, by the numbers the drawing had, and `stamp` (the land and its drift). */
function recorded(tier = 'webgpu') {
  const log = { passes: 0, corners: 0, flushes: 0, stamp: '', eye: null, far: 0 };
  const held = new Map();
  let target = null;
  const renderer = {
    autoClear: true,
    backend: tier === 'webgl2' ? { gl: { flush: () => { log.flushes++; } } } : {},
    getRenderTarget: () => target,
    setRenderTarget: (rt) => { target = rt; },
    render() {
      assert.equal(renderer.autoClear, false, 'a strip never clears its texture');
      const { x: vx, y: vy, z: vw, w: vh } = target.viewport;
      assert.ok(vx >= 0 && vy >= 0 && vw > 0 && vh > 0 && vx + vw <= SIDE && vy + vh <= SIDE, `viewport ${vx} ${vy} ${vw} ${vh}`);
      if (!held.has(target)) held.set(target, new Array(SIDE * SIDE));
      const cells = held.get(target);
      const { first, middle, centre, step } = relief.pen;
      for (let y = vy; y < vy + vh; y++) {
        for (let x = vx; x < vx + vw; x++) {
          const gx = first.value.x + mod(x - first.value.x, SIDE);
          const gz = first.value.y + mod(y - first.value.y, SIDE);
          cells[y * SIDE + x] = [(gx - middle.value.x) * step.value + centre.value.x, (gz - middle.value.y) * step.value + centre.value.y, log.stamp, log.eye];
        }
      }
      log.passes++;
      log.corners += vw * vh;
    },
  };
  const ctx = { T, S, gpu: { renderer }, caps: { tier, floatTargets: true }, lib: { uniformBlock: () => ({}) }, u: {} };
  shading(ctx);
  const relief = createRelief(ctx, terrainNodes(ctx), 3);
  /** Every corner of every ring reads the number of its own place, drawn for the land as it is. */
  const right = (rings, what, every = 5) => rings.forEach((r, i) => {
    const cells = held.get(relief.target(i));
    const { per, at } = relief.corner(i);
    const half = Math.round(r.half / r.sp);
    for (let b = -half; b <= half; b += every) {
      for (let a = -half; a <= half; a += every) {
        const u = mod(Math.floor(a * r.sp * per.value + 0.5) + at.value.x, SIDE);
        const v = mod(Math.floor(b * r.sp * per.value + 0.5) + at.value.y, SIDE);
        const [x, z, stamp, eye] = cells[v * SIDE + u] ?? [NaN, NaN, 'nothing'];
        if (eye !== null) log.far = Math.max(log.far, Math.abs(z - eye)); // how far off the camera was as it was drawn
        assert.ok(Math.abs(x - (r.cx + a * r.sp)) < 1e-6 && Math.abs(z - (r.cz + b * r.sp)) < 1e-6 && stamp === log.stamp,
          `${what}: ring ${i}, corner ${a} ${b} at ${r.cx + a * r.sp} ${r.cz + b * r.sp} reads ${x} ${z} of ${stamp}`);
      }
    }
  });
  return { relief, log, right, renderer };
}

/** The land's rings (layers/land.js) for a camera at (x, z) looking along `yaw`, at the budget's share of the corners. */
const ringsAt = (x, z, yaw = 0, share = 1) => [[360, 0.4], [300, 1.2], [210, 4]].map(([side, wide]) => {
  const count = 2 * Math.round((side * Math.sqrt(share)) / 2);
  const sp = (wide * side) / count;
  const half = (count * sp) / 2;
  const by = sp * 2;
  return { sp, half, cx: Math.round((x + Math.sin(yaw) * half * 0.6) / by) * by, cz: Math.round((z - Math.cos(yaw) * half * 0.6) / by) * by };
});

ok('in flight every corner reads its own place; a few narrow strips are drawn, and a still camera draws none', () => {
  for (const tier of ['webgl2', 'webgpu']) {
    const { relief, log, right, renderer } = recorded(tier);
    const land = createTerrain(7);
    log.stamp = 'a';
    let rings = ringsAt(3, -100);
    relief.update(land, rings);
    right(rings, 'the first frame');
    const cold = log.corners;
    const all = rings.reduce((sum, r) => sum + (2 * Math.round(r.half / r.sp) + 1) ** 2, 0);
    assert.equal(cold, all, 'the first frame draws every corner once');
    let most = 0;
    for (let f = 1; f <= 900; f++) {
      const before = log.passes;
      rings = ringsAt(3 + 20 * Math.sin(f / 90), -100 - f * 0.6, 0.5 * Math.sin(f / 60));
      relief.update(land, rings);
      most = Math.max(most, log.passes - before);
      if (f % 45 === 0) right(rings, `frame ${f}`);
    }
    assert.ok((log.corners - cold) / 900 < all / 12, `${Math.round((log.corners - cold) / 900)} corners a frame of ${all}`);
    assert.ok(most <= 12, `${most} passes in one frame`);
    assert.ok(log.passes / 900 < 1.5, `${log.passes} passes in 900 frames`);
    const before = log.passes;
    for (let f = 0; f < 10; f++) relief.update(land, rings);
    assert.equal(log.passes, before, 'a still camera draws nothing');
    relief.update(createTerrain(7), rings);
    assert.equal(log.passes, before, 'nor does the same land made again');
    assert.equal(log.flushes, tier === 'webgl2' ? log.passes : 0);
    assert.equal(renderer.autoClear, true);
    assert.equal(renderer.getRenderTarget(), null);
  }
});

ok('another land, a step of its drift, a jump, another share of the corners and a forgotten texture are drawn whole at once', () => {
  const { relief, log, right } = recorded();
  const land = createTerrain(7);
  const whole = (what, rings, of) => {
    const before = log.corners;
    relief.update(of, rings);
    right(rings, what);
    assert.equal(log.corners - before, rings.reduce((sum, r) => sum + (2 * Math.round(r.half / r.sp) + 1) ** 2, 0), what);
  };
  log.stamp = 'a';
  whole('first', ringsAt(0, -100), land);
  log.stamp = 'a, drifted';
  land.setMorph([0.25, 0, 0, 0]);
  whole('a drift', ringsAt(0, -101), land);
  whole('a jump', ringsAt(0, -40000), land);
  log.stamp = 'b';
  const next = createTerrain(8);
  whole('another land', ringsAt(0, -40000), next);
  whole('fewer corners', ringsAt(0, -40000, 0, 0.55), next);
  relief.forget();
  log.stamp = 'b again';
  whole('forgotten', ringsAt(0, -40000, 0, 0.55), next);
});

ok('a strip is drawn ahead, so not every step of a ring draws one', () => {
  const { relief, log } = recorded();
  const land = createTerrain(7);
  relief.update(land, ringsAt(0, -100));
  const before = log.passes;
  let with0 = 0;
  for (let f = 1; f <= 200; f++) {
    const was = log.passes;
    relief.update(land, ringsAt(0, -100 - f * 0.8));
    if (log.passes === was) with0++;
  }
  assert.ok(STRIP >= 16 && with0 > 150, `${with0} of 200 frames drew nothing, ${log.passes - before} passes`);
});

ok('no corner a ring reads was drawn from further off than the land knows its next change of world, at every share of the corners', () => {
  // the drawing's numbers hold the change of world nearest the camera: they are right to half a world away, less half a blend
  const known = SEGMENT / 2 - 50;
  for (const share of [1, 0.75, 0.55, 0.4]) {
    const { relief, log, right } = recorded();
    const land = createTerrain(8);
    log.stamp = 'a';
    for (let f = 0; f < 900; f++) {
      log.eye = -100 - f * 3.3;
      const rings = ringsAt(20 * Math.sin(f / 60), log.eye, 0.4 * Math.sin(f / 90), share);
      relief.update(land, rings);
      if (f % 6 === 0) right(rings, `share ${share}, frame ${f}`, 9);
    }
    assert.ok(log.far < known, `share ${share}: a corner ${log.far.toFixed(1)} units off, known to ${known}`);
  }
});

console.log(`voidgarden-land-relief: ${n} ok`);
