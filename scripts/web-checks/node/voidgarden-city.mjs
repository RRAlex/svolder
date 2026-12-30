/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's city (themes/voidgarden/layers/city-plan.js and layers/city.js): the share of the
// visits that carry it, the towers' places (on dry ground also after the land drifts, clear of the flight's lane), the
// sinking before the camera, what the music lights and the layer's meshes, still and live. Run: node voidgarden-city.mjs
import assert from 'node:assert/strict';
import { cases, n } from './tally.mjs';

const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
const {
  CITY_SHARE, CELL, DRY, FORMS, LANE, LAYOUTS, MAST, NEAR, NEAR_CELLS, STEEP, TOWERS_MIN, createCityMusic, footOf, pickCity,
  settleCity, sinkOf, towersOf,
} = await import(`${WEB}layers/city-plan.js`);
const { cityLayer } = await import(`${WEB}layers/city.js`);
const { createTerrain, archOfWord } = await import(`${WEB}layers/land.js`);
const { formGeometry } = await import(`${WEB}tsl/city.js`);
const T = await import(`${WEB}vendor/three.webgpu.js`);
const S = await import(`${WEB}vendor/three.tsl.js`);
const { debugOf } = await import(`${WEB}debug.js`);
const { createRig } = await import(`${WEB}motion.js`);
const { createLib } = await import(`${WEB}tsl/lib.js`);
const { createSandstorm } = await import(`${WEB}layers/atmo/sandstorm.js`);
const { apronOf } = await import(`${WEB}layers/city-plan.js`);

const { ok, okLater } = cases(process.argv[2]);

const envOf = (t, kind = 'ground') => ({
  kind, heightAt: (x, z, oct = 3) => t.height(x, z, oct), riverX: t.riverX, riverS: t.riverS, flightX: t.flightX, seaAt: () => 3,
});

ok('a city shows in a share of the visits of three worlds, never in the others, and the word holds it', () => {
  for (const [kind, share] of Object.entries(CITY_SHARE)) {
    const on = Array.from({ length: 600 }, (_, s) => pickCity(s, kind).on).filter(Boolean).length / 600;
    assert.ok(Math.abs(on - share) < 0.07 && on < 0.75, `${kind}: ${on}`);
    assert.deepEqual(new Set(Array.from({ length: 300 }, (_, s) => pickCity(s, kind).layout)), new Set(LAYOUTS));
    assert.ok(Array.from({ length: 50 }, (_, s) => s).every((s) => pickCity(s, kind, 'on').on && !pickCity(s, kind, 'off').on));
    assert.equal(pickCity(5, kind, 'spires').layout, 'spires');
  }
  for (let s = 0; s < 100; s++) assert.equal(pickCity(s, 'mirror').on, pickCity(s, 'ground').on, `seed ${s}: the mirror shows the ground's city`);
  for (const kind of ['space', 'tunnel', 'data', 'grid', 'underwater']) assert.equal(pickCity(3, kind, 'on').on, false, kind);
});

/** A corner of `w`'s footprint, `[x, z]`. */
const cornerOf = (w) => [
  w.x - 0.5 * w.w * Math.cos(w.turn) - 0.5 * w.d * Math.sin(w.turn),
  w.z + 0.5 * w.w * Math.sin(w.turn) - 0.5 * w.d * Math.cos(w.turn),
];
/** The footprint of `w` as points: its turned corners, edge middles and centre. */
const pointsOf = (w) => [-0.5, 0, 0.5].flatMap((u) => [-0.5, 0, 0.5].map((v) => [
  w.x + u * w.w * Math.cos(w.turn) + v * w.d * Math.sin(w.turn),
  w.z - u * w.w * Math.sin(w.turn) + v * w.d * Math.cos(w.turn),
]));

await okLater('no tower stands in water, on a steep wall, in the flight lane or in another of its cell, on land of many seeds', () => {
  let total = 0;
  for (let seed = 1; seed <= 24; seed++) {
    const t = createTerrain(seed);
    const city = pickCity(seed, 'ground', 'on');
    for (let c = 0; c < 20; c++) {
      const cell = towersOf(city, c, envOf(t));
      for (const w of cell) {
        total++;
        for (const [x, z] of pointsOf(w)) assert.ok(t.height(x, z, 6) >= DRY, `seed ${seed} cell ${c}: in water`);
        const g = footOf(envOf(t), w);
        assert.ok(g.hi - g.lo <= STEEP, `seed ${seed} cell ${c}: too steep`);
        assert.ok(Math.abs(w.x - t.flightX(w.z)) >= LANE.land + Math.max(w.w, w.d) / 2 - 1e-9, `seed ${seed} cell ${c}: a wall in the lane`);
        assert.ok(w.base < g.lo, `seed ${seed} cell ${c}: floating`);
        assert.ok(w.z <= -c * CELL && w.z >= -(c + 1) * CELL, 'in its cell');
        assert.equal(Math.round(w.seed * 4096), w.seed * 4096, 'the shader can round the seed back');
        for (const o of cell) {
          if (o !== w) assert.ok(Math.hypot(o.x - w.x, o.z - w.z) >= (Math.max(o.w, o.d) + Math.max(w.w, w.d)) / 2, `seed ${seed} cell ${c}: two in one`);
        }
      }
    }
  }
  assert.ok(total > 800, `the check saw towers: ${total}`);
});

await okLater('the camera of the real rig is never inside a tower: they give way as it comes', () => {
  let near = 0;
  for (let seed = 1; seed <= 120; seed++) {
    const t = createTerrain(seed);
    const city = pickCity(seed, 'ground', 'on');
    const cells = new Map();
    const rig = createRig({ seed });
    const input = {
      motion: 'full', features: { loud: 0.5 }, cues: {}, director: { seed, section: 'groove' }, events: [], aspect: 16 / 9,
      terrain: { riverX: t.riverX, flightX: t.flightX, height: t.height },
    };
    for (let i = 0; i < 1800; i++) {
      rig.step(1 / 30, input);
      const cam = rig.cam;
      const first = Math.floor(-cam.z / CELL) - 1;
      for (let c = first; c < first + 6; c++) {
        if (!cells.has(c)) cells.set(c, towersOf(city, c, envOf(t)));
        for (const w of cells.get(c)) {
          const dx = cam.x - w.x;
          const dz = cam.z - w.z;
          const u = dx * Math.cos(w.turn) - dz * Math.sin(w.turn);
          const v = dx * Math.sin(w.turn) + dz * Math.cos(w.turn);
          if (Math.abs(u) > w.w / 2 + 1 || Math.abs(v) > w.d / 2 + 1) continue;
          if (cam.y < w.base + w.h) near++;
          const top = w.base + w.h * MAST * sinkOf(cam, w);
          assert.ok(cam.y > top, `seed ${seed} step ${i}: inside a tower (eye ${cam.y.toFixed(1)}, top ${top.toFixed(1)})`);
        }
      }
    }
  }
  assert.ok(near > 0, 'the flight did meet towers');
  const far = { x: 0, base: 0, z: 0, w: 2, d: 2, h: 10 };
  assert.equal(sinkOf({ x: 40, y: 2, z: 0 }, far), 1, 'a far tower is whole');
});

await okLater('a tower in the camera\'s path gives way from far ahead, over 20 units and more; one beside the path stands', () => {
  const t = { x: 0, base: 0, z: 0, w: 2.4, d: 2.4, h: 14 };
  const at = (z, x = 0) => sinkOf({ x, y: 3, z }, t);
  assert.ok(at(30) < 0.95, `30 units ahead it has begun: ${at(30).toFixed(2)}`);
  let from = 0;
  let to = 0;
  for (let z = 80; z > 0; z -= 0.25) {
    if (at(z) > 0.9) from = z;
    if (at(z) > 0.25) to = z;
  }
  // 20 units are 1.5 s at the cruise's 13 a second
  assert.ok(from - to >= 20, `the fall takes ${(from - to).toFixed(1)} units`);
  assert.equal(at(0, LANE.land), 1, 'abreast at the lane\'s edge');
  assert.equal(at(20, LANE.land), 1, 'ahead at the lane\'s edge');
});

await okLater('a window column runs on through every segment of a tower: one width a face', () => {
  // the one form with segments (the others' blocks each have their own width)
  const g = formGeometry(T, 'twisted');
  const q = g.getAttribute('aQ').array;
  const e = g.getAttribute('aE').array;
  const widths = new Map();
  for (let i = 0; i < q.length / 3; i++) {
    if (q[i * 3 + 1] < 0) continue;
    const face = q[i * 3 + 2];
    if (!widths.has(face)) widths.set(face, new Set());
    // an unequal footprint, as the shader measures the face
    widths.get(face).add(Math.round(Math.hypot(e[i * 2] * 2.4, e[i * 2 + 1] * 1.7) * 1000));
  }
  assert.equal(widths.size, 4);
  for (const [face, set] of widths) assert.equal(set.size, 1, `face ${face}: ${set.size} widths`);
});

await okLater('a visit with fewer than 10 towers near the path is no city visit: another layout, else none; ctx.city says it', () => {
  const landOf = (seed) => createTerrain(seed, { forceArch: archOfWord('delta') });
  const near = (city, t) => {
    let count = 0;
    for (let c = 0; c < NEAR_CELLS; c++) {
      count += towersOf(city, c, envOf(t)).filter((w) => Math.abs(w.x - t.flightX(w.z)) <= NEAR).length;
    }
    return count;
  };
  let none = null;
  let some = null;
  let repicked = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const t = landOf(seed);
    const drawn = pickCity(seed, 'ground', 'on');
    const { city } = settleCity(drawn, envOf(t));
    if (city.on) {
      assert.ok(near(city, t) >= TOWERS_MIN, `seed ${seed}: ${near(city, t)} towers`);
      if (city.layout !== drawn.layout) repicked++;
      some ??= seed;
    } else {
      for (const layout of LAYOUTS) assert.ok(near({ ...drawn, layout }, t) < TOWERS_MIN, `seed ${seed}: ${layout} had enough`);
      none ??= seed;
    }
    const named = settleCity(pickCity(seed, 'ground', 'spires'), envOf(t)).city;
    assert.ok(!named.on || named.layout === 'spires', 'a named layout is held');
  }
  assert.ok(some !== null && none !== null && repicked > 0, `${some} ${none} ${repicked}`);
  const ctx = layerCtx(none, { land: { mirror: landOf(none) }, terrain: { flightX: landOf(none).flightX, height: landOf(none).height } });
  const layer = cityLayer(ctx, { asked: 'on' });
  layer.build(none, true);
  assert.ok(!layer.state.on && !('city' in ctx), 'no city visit');
  ctx.land = { mirror: landOf(some) };
  ctx.terrain = { flightX: landOf(some).flightX, height: landOf(some).height };
  layer.build(some, true);
  assert.equal(ctx.city, true);
  const off = cityLayer(ctx, { asked: 'off' });
  off.build(some, true);
  assert.ok(!('city' in ctx), 'absent in a visit without one');
  layer.dispose();
  assert.ok(!('city' in ctx));
});

await okLater('the towers of a cell are a pure function of the seed, and vary in form, size and finish along the flight', () => {
  const t = createTerrain(7);
  const city = pickCity(7, 'sky', 'on');
  const env = envOf(t, 'sky');
  assert.deepEqual(towersOf(city, 4, env), towersOf(city, 4, env));
  const all = Array.from({ length: 70 }, (_, c) => towersOf(city, c, env)).flat();
  assert.equal(new Set(all.map((w) => w.form)).size, FORMS.length);
  assert.equal(new Set(all.map((w) => w.style)).size, 3);
  assert.ok(Math.max(...all.map((w) => w.h)) > 1.5 * Math.min(...all.map((w) => w.h)));
  assert.ok(all.every((w) => Math.abs(w.x - t.flightX(w.z)) >= LANE.sky - 1e-9 && w.base < 0));
});

await okLater('the music: a beat starts a wave, a hat blinks, a drop lights and lets go; silence, Still and pause light nothing', () => {
  const m = createCityMusic();
  m.reset(3);
  const beat = [{ type: 'beat', beat: 1 }];
  const loud = { level: 1, silent: false, bass: 0.8 };
  m.step(0.02, { ...loud, events: beat });
  assert.equal(m.state.waves.filter((w) => w.k > 0).length, 1);
  m.step(0.02, { ...loud, events: [{ type: 'hat' }, { type: 'section', section: 'drop' }] });
  assert.ok(m.state.hat > 0.8 && m.state.drop > 0.9 && m.state.bass > 0);
  for (let i = 0; i < 200; i++) m.step(0.05, { ...loud, events: [] });
  assert.ok(m.state.drop < 0.01 && m.state.hat < 0.01);
  const all = [...beat, { type: 'hat' }, { type: 'section', section: 'drop' }];
  for (const quiet of [{ level: 0 }, { silent: true }]) {
    m.step(0.02, { ...loud, events: all });
    m.step(0.02, { ...loud, ...quiet, events: all });
    assert.deepEqual([m.state.drop, m.state.hat, m.state.bass, m.state.live, ...m.state.waves.map((w) => w.k)], [0, 0, 0, 0, 0, 0]);
  }
});

/** What the layer reads of the scene, on the terrain of `seed`. */
function layerCtx(seed = 9, more = {}) {
  const U = (v) => S.uniform(v);
  const env = { sunDir: U(new T.Vector3(0, 1, 0)), sunC: U(new T.Color(1, 1, 1)), sunI: U(1) };
  const terrain = createTerrain(seed);
  return {
    T, S, gpu: {}, world: { kind: 'ground' }, land: { mirror: terrain }, ...more,
    terrain: { flightX: terrain.flightX, height: terrain.height },
    u: { time: U(0), fade: U(1), frost: U(0), colA: U(new T.Color(1, 0, 0)), colB: U(new T.Color(0, 1, 0)), colAccent: U(new T.Color(0, 0, 1)), colBase: U(new T.Color(0, 0, 0)) },
    lib: { vn: () => S.float(0), frost: (c) => c },
    shading: { env, fog: (c) => c, fogCol: () => S.vec3(0), skyBase: () => S.vec3(0), sst: (a, b, x) => S.smoothstep(a, b, x) },
  };
}

await okLater('the layer makes nothing without a city, makes and frees its meshes with one, and a still is whole at once', () => {
  const ctx = layerCtx();
  const frame = (z) => ({ dt: 0, camera: { position: { x: 0, y: 8, z } }, budget: { wfx: true, water: 1 }, events: [], u: { loud: 0.5 } });
  const off = cityLayer(ctx, { asked: 'off' });
  off.build(9, true);
  off.update(frame(0));
  assert.equal(off.state.built, 0);
  assert.equal(off.object.children.length, 0);
  const layer = cityLayer(ctx, { asked: 'downtown' });
  layer.build(9, true);
  layer.update(frame(0));
  const group = layer.object.children[0];
  assert.ok(group && layer.state.ready && layer.state.towers > 20);
  const meshes = group.children;
  assert.equal(meshes.length, FORMS.length * 2 + 1, 'each form and its reflection, and the ground round the feet');
  const count = () => meshes.filter((c) => c.renderOrder === 0).reduce((a, c) => a + c.count, 0);
  assert.equal(count(), layer.state.towers);
  assert.equal(group.position.y, -0, 'a still has risen');
  assert.ok(layer.state.reflecting);
  const first = count();
  layer.update(frame(-5 * CELL));
  assert.notEqual(layer.state.cell, -1);
  assert.ok(count() !== 0 && first !== 0);
  layer.update({ ...frame(-5 * CELL), budget: { wfx: false, water: 0 } });
  assert.equal(layer.object.visible, true, 'the word holds it against the budget');
  const free = cityLayer(ctx, { asked: null });
  let seed = 0;
  while (!pickCity(seed, 'ground').on) seed++;
  free.build(seed, true);
  free.update({ ...frame(0), budget: { wfx: false, water: 1 } });
  assert.equal(free.object.visible, false, 'the budget sheds it whole');
  let freed = 0;
  for (const g of new Set(meshes.map((c) => c.geometry))) g.addEventListener('dispose', () => freed++);
  layer.dispose();
  assert.equal(layer.object.children.length, 0);
  assert.equal(freed, FORMS.length + 1);
});

/** A live layer whose compiles the case settles itself. */
function liveLayer(asked = 'downtown', seed = 9) {
  const compiles = [];
  const gpu = {
    // what a compile finds in the live scene while it starts, and that it is out again before a draw
    compile: (scene, camera, show) => new Promise((resolve) => {
      show(true);
      const group = scene.children.flatMap((o) => o.children).find((o) => o.isGroup);
      assert.ok(group && group.parent.visible, 'the build stands in the live scene, on show, as its compile starts');
      show(false);
      compiles.push({ group, resolve });
    }),
  };
  const ctx = layerCtx(seed, { gpu, camera: {}, scene: new T.Scene() });
  const layer = cityLayer(ctx, { asked });
  ctx.scene.add(layer.object);
  const settle = async () => {
    for (const c of compiles) c.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const frame = (over = {}) => ({
    dt: 0.05, camera: { position: { x: 0, y: 8, z: 0 } }, budget: { wfx: true, water: 1 }, events: [], u: { loud: 0.5, bass: 0.8 }, cues: {}, ...over,
  });
  return { ctx, layer, compiles, settle, frame };
}
const meshesOf = (layer) => layer.object.children[0]?.children ?? [];
const reflections = (layer) => meshesOf(layer).filter((m) => m.renderOrder === 20);

await okLater('live: nothing before the first draw, the meshes join when compiled, the reflections stay visible and are shed by count', async () => {
  const { ctx, layer, compiles, settle, frame } = liveLayer('downtown', 2);
  ctx.drawn = false;
  layer.build(9);
  layer.update(frame());
  assert.equal(compiles.length, 0, 'the first picture does not wait for the city');
  ctx.drawn = true;
  layer.update(frame());
  assert.equal(compiles.length, 1);
  assert.equal(layer.object.children.length, 0, 'not in the scene before the compile settles');
  await settle();
  assert.equal(layer.object.children.length, 1);
  assert.ok(reflections(layer).length === FORMS.length && reflections(layer).every((m) => m.visible && m.count === 0), 'rising: none yet');
  for (let i = 0; i < 60; i++) layer.update(frame());
  const drawn = () => reflections(layer).reduce((n, m) => n + m.count, 0);
  const wet = layer.towers().filter((t) => t.wet).length;
  assert.ok(layer.state.reflecting && wet > 0 && drawn() === wet, `${drawn()} reflections, ${wet} towers by water`);
  layer.update(frame({ budget: { wfx: true, water: 0.5 } }));
  assert.ok(!layer.state.reflecting && reflections(layer).every((m) => m.visible && m.count === 0), 'low water sheds them');
  let freed = 0;
  const materials = new Set(meshesOf(layer).map((m) => m.material));
  for (const m of materials) m.addEventListener('dispose', () => freed++);
  layer.dispose();
  assert.equal(freed, materials.size);
});

await okLater('a city with no water before it draws no reflection', async () => {
  const { layer, settle, frame } = liveLayer('downtown', 18);
  layer.build(18);
  layer.update(frame());
  await settle();
  for (let i = 0; i < 60; i++) layer.update(frame());
  assert.ok(layer.state.towers > 40, `${layer.state.towers} towers`);
  assert.equal(reflections(layer).reduce((n, m) => n + m.count, 0), 0);
  layer.dispose();
});

await okLater('live: the beat events reach the windows; silence, mute and pause put them out', async () => {
  const { layer, settle, frame } = liveLayer();
  layer.build(9);
  layer.update(frame());
  await settle();
  // the uniforms are private: the materials' graphs hold them, so read them off the music through the frame
  const lit = () => [layer.music().drop, ...layer.music().waves.map((w) => w.k)].some((v) => v > 0);
  const events = [{ type: 'beat', beat: 1 }, { type: 'section', section: 'drop' }];
  for (const quiet of [{ u: { loud: 0.01 } }, { cues: { mute: true } }, { cues: { pause: true } }]) {
    layer.update(frame({ events }));
    assert.ok(lit(), 'a loud beat lights');
    layer.update(frame({ events, ...quiet }));
    assert.ok(!lit(), JSON.stringify(quiet));
  }
  layer.dispose();
});

await okLater('a world dropped mid-compile is freed when its compile settles; a prepared city is taken whole', async () => {
  const { ctx, layer, compiles, settle, frame } = liveLayer();
  layer.build(9);
  layer.update(frame());
  const geometries = new Set(compiles[0].group.children.map((m) => m.geometry));
  let freed = 0;
  for (const g of geometries) g.addEventListener('dispose', () => freed++);
  ctx.world = { kind: 'sky' };
  layer.build(9);
  assert.equal(freed, 0, 'the running compile still reads them');
  await settle();
  assert.equal(freed, geometries.size);
  assert.equal(layer.object.children.length, 0);
  compiles.length = 0;
  // the next world made ahead while this one shows
  layer.prepare('ground', 9);
  assert.equal(compiles.length, 1);
  assert.ok(layer.waiting());
  await settle();
  assert.ok(!layer.waiting());
  ctx.world = { kind: 'ground' };
  layer.build(9);
  layer.update(frame());
  assert.ok(layer.state.ready && layer.object.children[0].position.y === -0, 'whole at once');
  assert.equal(compiles.length, 1, 'nothing made at the take');
  // the mirror shows the same meshes
  const group = layer.object.children[0];
  ctx.world = { kind: 'mirror' };
  layer.build(9);
  layer.update(frame());
  assert.equal(layer.object.children[0], group);
  assert.equal(compiles.length, 1);
  layer.dispose();
});

await okLater('the standing towers follow the land\'s drift: none floats and none stands in water', () => {
  let moved = 0;
  let sunk = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const terrain = createTerrain(seed);
    const layer = cityLayer(layerCtx(seed, { land: { mirror: terrain }, terrain: { flightX: terrain.flightX, height: terrain.height } }), { asked: 'downtown' });
    layer.build(seed, true);
    const frame = { dt: 0, camera: { position: { x: 0, y: 8, z: 0 } }, budget: { wfx: true, water: 1 }, events: [], u: { loud: 0.5 } };
    layer.update(frame);
    for (const drift of [[1, 0, 0, 0], [0, 1, 0, 0]]) {
      const was = layer.towers().map((w) => w.base);
      terrain.setMorph(drift);
      layer.update(frame);
      layer.towers().forEach((w, i) => {
        if (Math.abs(w.base - was[i]) > 0.3) moved++;
        if (w.h === 0) { sunk++; return; }
        const g = footOf(envOf(terrain), w);
        assert.ok(w.base < g.lo && g.lo >= DRY, `seed ${seed} drift ${drift}: ${w.base.toFixed(2)} over ${g.lo.toFixed(2)}`);
      });
    }
    layer.dispose();
  }
  assert.ok(moved > 0 && sunk > 0, `the drift did move the towers: ${moved} moved, ${sunk} under`);
});

await okLater('who looks further ahead than the city stands costs two cells a frame, and changes no tower that stands', () => {
  const frameAt = (z) => ({ dt: 0.016, camera: { position: { x: 0, y: 8, z } }, budget: { wfx: true, water: 1 }, events: [], u: { loud: 0.5 } });
  const visit = (seed, looks) => {
    const terrain = createTerrain(seed);
    let asked = 0;
    const height = (...a) => { asked++; return terrain.height(...a); };
    const ctx = layerCtx(seed, { land: { mirror: { ...terrain, height, get morph() { return terrain.morph; } } }, terrain: { flightX: terrain.flightX, height } });
    const layer = cityLayer(ctx, { asked: 'downtown' });
    layer.build(seed);
    layer.update(frameAt(0));
    const gaps = [];
    let most = 0;
    let looked = 0;
    for (let i = 1; i <= 160; i++) {
      const z = -i * 0.4;
      if (i === 90) terrain.setMorph([0.5, 0.2, 0.3, 0.1]);
      asked = 0;
      if (looks) ctx.cityAhead(z - 420);
      layer.update(frameAt(z));
      most = Math.max(most, asked);
      if (looks && (i === 80 || i === 150)) {
        asked = 0;
        for (let d = 20; d <= 420; d += 5) gaps.push(ctx.cityGap(terrain.riverX(z - d) + 6, z - d));
        looked = Math.max(looked, asked);
      }
    }
    const towers = layer.towers().map((t) => [t.x, t.z, t.base, t.h, t.w]);
    layer.dispose();
    return { towers, gaps, most, looked };
  };
  for (const seed of [2, 9]) {
    const plain = visit(seed, false);
    const asks = visit(seed, true);
    assert.deepEqual(asks.towers, plain.towers, `seed ${seed}: the towers that stand`);
    assert.ok(asks.gaps.some(Number.isFinite), `seed ${seed}: towers are found far ahead`);
    assert.ok(asks.looked < 200, `seed ${seed}: a look asks the land ${asks.looked} times`);
    assert.ok(asks.most < plain.most + 1200, `seed ${seed}: ${asks.most} heights in a frame, ${plain.most} without a look ahead`);
  }
});

await okLater('each tower on land has a ground level, and light and shade round its feet on the ground itself', () => {
  const terrain = createTerrain(9);
  const layer = cityLayer(layerCtx(9, { land: { mirror: terrain }, terrain: { flightX: terrain.flightX, height: terrain.height } }), { asked: 'downtown' });
  layer.build(9, true);
  layer.update({ dt: 0, camera: { position: { x: 0, y: 8, z: 0 } }, budget: { wfx: true, water: 1 }, events: [], u: { loud: 0.5 } });
  const meshes = layer.object.children[0].children;
  const apron = meshes.find((m) => m.renderOrder === 18);
  assert.equal(apron.count, layer.towers().filter((w) => w.h > 0).length);
  const heights = apron.geometry.getAttribute('aH0').data.array;
  const w = layer.towers().find((t) => t.h > 0);
  const want = apronOf(envOf(terrain), w);
  assert.deepEqual(Array.from(heights.slice(0, want.length)), Array.from(want));
  const g = footOf(envOf(terrain), w);
  assert.ok(want.slice(0, 8).every((h) => h > g.lo - 1 && h < g.hi + 1), 'the inner ring lies under the walls');
  const ground = meshes.find((m) => m.renderOrder === 0 && m.count > 0).geometry.getAttribute('aGround');
  assert.ok(ground.array[0] >= 0);
  layer.dispose();
});

await okLater('the next ground\'s towers are worked out ahead a cell a piece, and its build asks the land nothing more', () => {
  const next = createTerrain(9);
  let asked = 0;
  const counted = Object.assign(Object.create(next), { height: (...a) => { asked++; return next.height(...a); } });
  const old = createTerrain(4);
  const ctx = layerCtx(4, { land: { mirror: old, coming: (seed) => (seed === 9 ? counted : null) } });
  const layer = cityLayer(ctx, { asked: 'downtown' });
  layer.build(4, true);
  assert.deepEqual(layer.ahead(9, 'space'), [], 'space has no land to stand on');
  const pieces = layer.ahead(9, 'ground');
  assert.ok(pieces.length >= 20, `${pieces.length} pieces`);
  for (const piece of pieces) {
    asked = 0;
    piece();
    assert.ok(asked > 0, 'a piece works on the land ahead');
  }
  const take = (land) => {
    ctx.land = { mirror: land };
    ctx.terrain = { flightX: (z) => land.groundX(z), height: land.height };
    asked = 0;
    layer.build(9, true);
    return layer.towers();
  };
  const made = take(counted);
  assert.equal(asked, 0, 'the build takes what is there');
  assert.ok(made.length > 0);
  assert.deepEqual(made, take(counted), 'and it is the city the build makes by itself');
  assert.ok(asked > 0, 'what was made ahead is taken once');
  layer.dispose();
});

await okLater('on every ground, folded too, no more than a cell is left for the build, whatever plan the city ends on', () => {
  const plans = new Set();
  let folded = 0;
  let none = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const next = createTerrain(seed);
    let asked = 0;
    const counted = Object.assign(Object.create(next), { height: (...a) => { asked++; return next.height(...a); } });
    const grand = seed % 4 === 0;
    const fold = { visit: false, asked: false, takes: () => grand };
    const ctx = layerCtx(4, { land: { mirror: createTerrain(4), coming: () => counted }, fold });
    const layer = cityLayer(ctx, {});
    layer.build(4, true);
    const pieces = layer.ahead(seed, 'ground');
    for (const piece of pieces) piece();
    ctx.land = { mirror: counted };
    ctx.terrain = { flightX: (z) => counted.groundX(z), height: counted.height };
    fold.visit = grand;
    asked = 0;
    layer.build(seed, true);
    assert.equal(asked, 0, `seed ${seed}: the build asks the land ${asked} times`);
    if (pieces.length) {
      if (layer.state.on) plans.add(layer.state.layout); else none++;
      folded += grand ? 1 : 0;
    }
    layer.dispose();
  }
  assert.ok(plans.size >= 3 && folded > 0 && none > 0, `${[...plans]}, ${folded} folded, ${none} without room`);
});

await okLater('no tower stands where a beacon does', () => {
  const terrain = createTerrain(7);
  const over = { land: { mirror: terrain }, terrain: { flightX: terrain.flightX, height: terrain.height } };
  const frame = { dt: 0, camera: { position: { x: 0, y: 8, z: 0 } }, budget: { wfx: true, water: 1 }, events: [], u: { loud: 0.5 } };
  const plain = cityLayer(layerCtx(7, over), { asked: 'downtown' });
  plain.build(7, true);
  plain.update(frame);
  const [a, b] = plain.towers().filter((w) => w.h > 0);
  const ctx = layerCtx(7, over);
  // one at a tower's axis, one just inside a turned footprint
  ctx.beacons = { members: [{ x: a.x, z: a.z }, { x: cornerOf(b)[0], z: cornerOf(b)[1] }] };
  const layer = cityLayer(ctx, { asked: 'downtown' });
  layer.build(7, true);
  layer.update(frame);
  assert.equal(layer.state.towers, plain.state.towers - 2);
  assert.ok(ctx.cityGap(a.x, a.z) > 0, 'what rises between the towers does not keep off a tower that is not there');
  plain.dispose();
  layer.dispose();
});

await okLater('in a city the sandstorm\'s heat only trembles', () => {
  const ctx = layerCtx(1, { caps: { tier: 'webgl2', compute: false, maxParticles: 40000 }, gpu: { tier: 'webgl2' } });
  ctx.lib = createLib(T, S, 'webgl2');
  const made = {};
  ctx.atmo = {
    root: new T.Group(), wfx: true, rolled: false,
    hook: (name, make) => Object.assign(made, make()), hooked: () => made,
  };
  const storm = createSandstorm();
  storm.build(ctx, 1);
  const frame = { dt: 0.05, t: 0 };
  storm.update({ ...ctx, env: null }, frame, 1);
  const open = made.parts.amount.value;
  storm.update({ ...ctx, env: null, city: true }, frame, 1);
  assert.equal(open, 1);
  assert.ok(made.parts.amount.value <= 0.3 && made.parts.amount.value > 0);
});

await okLater('the address words are known', () => {
  const d = debugOf('?vg-debug=city:avenue');
  assert.equal(d.city, 'avenue');
  assert.deepEqual(d.unknown, []);
});

console.log(`${n} ok`);
