/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's stills repeating: a still of a seed gets the same land cache windows whatever frame the
// cache drew before it (the first frame of another seed starts the windows from rest), and keeps no tile of that frame; and a
// visit's first frame has the same light, sky and far colour whatever scene stood before it. Run:
// node voidgarden-still-repeat.mjs
import assert from 'node:assert/strict';
import { flight, recordedCache } from './fixtures/land-rigs.mjs';
import { createTerrain } from '../../../bins/svolderd/web/themes/voidgarden/layers/land.js';
import { shading } from '../../../bins/svolderd/web/themes/voidgarden/layers/sky.js';
import { createLib } from '../../../bins/svolderd/web/themes/voidgarden/tsl/lib.js';
import { createLayers } from '../../../bins/svolderd/web/themes/voidgarden/layers.js';
import { surfaceNames } from '../../../bins/svolderd/web/themes/voidgarden/worlds/fill.js';
import { waterBag } from '../../../bins/svolderd/web/themes/voidgarden/tsl/underwater.js';
import { cases, n } from './tally.mjs';

const { ok } = cases(process.argv[2]);
const S = await import('../../../bins/svolderd/web/themes/voidgarden/vendor/three.tsl.js');
const T = await import('../../../bins/svolderd/web/themes/voidgarden/vendor/three.webgpu.js');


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

ok("a visit's first frame is lit the same whatever scene was lit before it, and the next one at the same time too", () => {
  const PALETTE = ['#7fe0ff', '#ff7a4d', '#ffd24d', '#0b1a1f', '#c04dff'];
  const scene = () => {
    const lib = createLib(T, S, 'webgpu');
    const ctx = {
      T, S, lib, u: lib.uniformBlock(), caps: { tier: 'webgpu' }, world: { kind: 'sky' }, terrain: createTerrain(3),
    };
    const sh = shading(ctx);
    return {
      lit(seed, frames) {
        sh.reset(seed);
        for (let i = 0; i < frames; i++) {
          const u = {
            time: 3, loud: 0.3, mid: 0.2, colRate: 1, light: 1,
          };
          lib.setUniforms(ctx.u, u, PALETTE);
          sh.sync({
            t: 3, dt: 0, cam: { x: 0, y: 9, z: -100 }, u, section: 'groove', events: null,
          });
        }
        return Object.fromEntries(Object.entries(sh.env).filter(([, node]) => node?.value !== undefined)
          .map(([key, { value }]) => [key, (value?.toArray?.() ?? [value]).map((x) => Math.round(x * 1e4) / 1e4)]));
      },
    };
  };
  for (let seed = 1; seed <= 40; seed++) {
    const first = scene().lit(seed, 1);
    const used = scene();
    used.lit(seed + 1, 3);
    assert.deepEqual(used.lit(seed, 1), first, `seed ${seed}: after another scene`);
    assert.deepEqual(scene().lit(seed, 4), first, `seed ${seed}: drawn again at the same time`);
  }
});

ok('a still is built for a page that has heard no song, whatever was played before it', () => {
  const caps = { tier: 'webgl2', compute: true, neighbours: false, timestamps: false, maxParticles: 40000 };
  const gpu = { T, S, tier: 'webgl2', caps, renderer: { compute() {}, getDrawingBufferSize: (v) => v.set(1280, 800) }, render() {} };
  const layers = createLayers(gpu, { seed: 1, kind: 'ground' });
  const { score } = layers.ctx;
  const heard = () => [score.part, score.bar, score.drop.no, score.heard.sure, score.kicks.filter((h) => h.n >= 0).length];
  const fresh = heard();
  const song = (from) => {
    for (let i = 1; i <= 40 * 60; i++) {
      const t = from + i / 60;
      score.step({
        t, dt: 1 / 60, events: i % 30 === 0 ? [{ type: 'kick', amp: 1 }] : [], section: 'groove', director: { section: 'groove', bpm: 120, seed: 1 },
        u: { time: t, light: 1 }, live: { raw: { bass: 0.6, mid: 0.4, treb: 0.3, cent: 0.4, l: 0.4, r: 0.4 } }, vj: null,
      });
    }
  };
  song(0);
  assert.notDeepEqual(heard(), fresh, 'the song was heard');
  layers.build(7);
  assert.deepEqual(heard(), fresh);
  // (a scene of the live page keeps the song)
  song(40);
  const now = heard();
  layers.build(8, 'ground');
  assert.deepEqual(heard(), now);
});

ok('a still made while the first compile still runs keeps every effect it asked for when that compile ends', () => {
  const caps = {
    tier: 'webgl2', compute: true, neighbours: false, timestamps: false, maxParticles: 40000,
  };
  const gpu = {
    T, S, tier: 'webgl2', caps, renderer: { compute() {}, getDrawingBufferSize: (v) => v.set(1280, 800) }, render() {},
  };
  const layers = createLayers(gpu, { seed: 1, kind: 'ground' });
  layers.setOff(layers.list.map((l) => l.name).filter((name) => !['sky', 'atmosphere', 'hero'].includes(name)));
  const still = (seed) => {
    layers.build(seed);
    layers.update({
      t: 20, dt: 0, whole: true, cam: { x: 0, y: 9, z: -100, lookX: 0, lookY: 4, lookZ: -134, fov: 60, roll: 0 },
      u: { time: 20, loud: 0.3, colRate: 1, fade: 1 }, budget: { wfx: true, q: 1, hero: 1, sky: 1 }, palette: ['#7fe0ff', '#ff7a4d', '#ffd24d', '#0b1a1f', '#c04dff'],
      seed, events: [], director: { seed, section: 'groove' }, section: 'groove', cues: {},
    });
  };
  const shown = () => {
    const out = [];
    layers.ctx.scene.traverse((o) => { if (o.isMesh || o.isSprite) out.push(o.visible); });
    return out;
  };
  let effects = 0;
  let halos = 0;
  for (let seed = 1; seed <= 60; seed++) {
    layers.ctx.skyWarm(false);
    still(seed);
    const alone = shown();
    layers.ctx.skyWarm(true);
    still(seed);
    layers.ctx.skyWarm(false);
    assert.deepEqual(shown(), alone, `seed ${seed} (${layers.ctx.atmo?.name}): the same things are on show`);
    if (layers.list[0].object.children?.some((o) => o.renderOrder > 0 && o.visible) || layers.ctx.env.sun2?.value > 0.01) effects++;
    if (layers.ctx.atmo?.name === 'blacklight') halos++;
  }
  assert.ok(effects > 0 && halos > 0, `both kinds were met (${effects} effects of the sky, ${halos} halos)`);
  layers.dispose();
});

ok("every layer of a still has the centre's place: the land's light from it is in the first picture", () => {
  const caps = {
    tier: 'webgl2', compute: true, neighbours: false, timestamps: false, maxParticles: 40000,
  };
  const gpu = {
    T, S, tier: 'webgl2', caps, renderer: { compute() {}, getDrawingBufferSize: (v) => v.set(1280, 800) }, render() {},
  };
  const layers = createLayers(gpu, { seed: 21, kind: 'ground' });
  const names = ['land', 'river', 'beacons'];
  layers.setOff(layers.list.map((l) => l.name).filter((name) => ![...names, 'hero'].includes(name)));
  const seen = {};
  const times = {};
  for (const layer of layers.list) {
    if (!names.includes(layer.name)) continue;
    const { name } = layer;
    layer.update = () => { seen[name] = layers.ctx.hero !== null; times[name] = (times[name] ?? 0) + 1; };
  }
  const frame = (whole) => ({
    t: 3, dt: 0, ...(whole ? { whole: true } : null), cam: { x: 0, y: 9, z: -100, lookX: 0, lookY: 4, lookZ: -134, fov: 60, roll: 0 },
    u: { time: 3, loud: 0.3, colRate: 1, fade: 1 }, budget: { wfx: false, q: 1, hero: 1 }, palette: ['#7fe0ff', '#ff7a4d', '#ffd24d', '#0b1a1f', '#c04dff'],
    seed: 21, events: [], director: { seed: 21, section: 'groove' }, section: 'groove', cues: {},
  });
  for (const seed of [21, 22]) {
    layers.build(seed);
    layers.update(frame(true));
    for (const name of names) assert.equal(seen[name], true, `seed ${seed}: the ${name} knows where the centre stands`);
  }
  // a live frame is updated once: the one after it brings what it lacks
  layers.build(23, 'ground');
  for (const name of names) times[name] = 0;
  layers.update(frame(false));
  for (const name of names) assert.equal(times[name], 1, `a live frame updates the ${name} once`);
  layers.dispose();
});

ok('a live frame after a still eases again: the world is not handed the still\'s word for a whole frame', () => {
  const caps = {
    tier: 'webgl2', compute: true, neighbours: false, timestamps: false, maxParticles: 40000,
  };
  const gpu = {
    T, S, tier: 'webgl2', caps, renderer: { compute() {}, getDrawingBufferSize: (v) => v.set(1280, 800) }, render() {},
  };
  const layers = createLayers(gpu, { seed: 21, kind: 'ground' });
  layers.setOff(layers.list.map((l) => l.name));
  const frame = (over) => ({
    t: 3, dt: 0, cam: { x: 0, y: 4, z: -100, lookX: 0, lookY: 3, lookZ: -130, fov: 60, roll: 0 }, u: { time: 3, loud: 0.3, colRate: 1, fade: 1 },
    budget: { wfx: true, q: 1 }, palette: ['#7fe0ff', '#ff7a4d', '#ffd24d', '#0b1a1f', '#c04dff'], seed: 21, events: [], director: { seed: 21, section: 'groove' }, section: 'groove', cues: {}, ...over,
  });
  layers.build(21, 'underwater');
  const { fill } = layers.ctx;
  const { abyss } = waterBag(S).amount;
  const run = (name) => { const at = surfaceNames('underwater').indexOf(name); fill.update = () => { Object.assign(fill.surface, { a: at, b: at, mix: 0 }); }; };
  run('sand');
  layers.update(frame({ whole: true }));
  assert.equal(abyss.value, 0);
  run('abyss');
  layers.update(frame({ dt: 1 / 60, looping: true }));
  assert.ok(abyss.value > 0 && abyss.value < 0.1, `one picture later the dark is up to ${abyss.value}`);
  layers.update(frame({ whole: true }));
  assert.equal(abyss.value, 1, 'a still has it whole');
  layers.dispose();
});

console.log(`${n} cases`);
