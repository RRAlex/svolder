// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later
// Node harness for the lights that become the cover (themes/voidgarden/layers/cover-lights*.js): the share of visits, what
// becomes of a white, a black and a portrait cover, the shapes and the panes of glass cut along them (they tile the picture,
// and their mesh fits its store), the table of the lights (every light of the picture starts somewhere and lands in a window or
// as a star, left to right as it lay), the lamps that light the land, the windows against the facade's own grid, the clock, and
// the layer in the real layer list: no cover is never shown, the scene's light goes down and comes back, and nothing is left behind.
// Run: node voidgarden-cover-lights.mjs
import assert from 'node:assert/strict';
import { bareGpu } from './fixtures/bare-gpu.mjs';
import { cases, n } from './tally.mjs';

globalThis.location = { search: '?vg-debug=city:downtown' };
const WEB = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url);
const P = await import(new URL('layers/cover-lights-plan.js', WEB).href);
const G = await import(new URL('layers/cover-glass-plan.js', WEB).href);
const T = await import(new URL('vendor/three.webgpu.js', WEB).href);
const S = await import(new URL('vendor/three.tsl.js', WEB).href);
const { formGeometry } = await import(new URL('tsl/city.js', WEB).href);
const { poseUniforms } = await import(new URL('tsl/cover-lights.js', WEB).href);
const { createCoverGlassNodes } = await import(new URL('tsl/cover-glass.js', WEB).href);
const { FORMS } = await import(new URL('layers/city-plan.js', WEB).href);
const { createV } = await import(new URL('vj/state.js', WEB).href);

const { ok } = cases(process.argv[2]);

/** A cover `cols` by `rows` from `paint(x, y)` (x, y in 0..1) as RGBA bytes. */
const cover = (cols, rows, paint) => {
  const data = new Uint8ClampedArray(cols * rows * 4);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) data.set([...paint((x + 0.5) / cols, (y + 0.5) / rows), 255], (y * cols + x) * 4);
  }
  return data;
};
const luma = (c, i) => 0.2126 * c[i * 3] + 0.7152 * c[i * 3 + 1] + 0.0722 * c[i * 3 + 2];
const meanOf = (look) => {
  let sum = 0;
  for (let i = 0; i < look.cols * look.rows; i++) sum += luma(look.color, i);
  return sum / (look.cols * look.rows);
};
const disc = (bg, fg) => (x, y) => (Math.hypot(x - 0.5, y - 0.5) < 0.28 ? fg : bg);

ok('one visit in eight of the open-sky worlds, none of the others', () => {
  let n = 0;
  for (let s = 0; s < 4000; s++) n += P.lightsVisit(s, 'ground') ? 1 : 0;
  assert.ok(Math.abs(n / 4000 - 1 / 8) < 0.02, `${n / 4000}`);
  for (const kind of ['tunnel', 'underwater', 'grid']) for (let s = 0; s < 200; s++) assert.equal(P.lightsVisit(s, kind), false);
});

ok('the words', () => {
  for (const w of ['coverlights:on', 'coverlights:off', 'coverlights:4.5']) assert.ok(P.isLightsWord(w), w);
  for (const w of ['coverlights', 'coverlights:x', 'melt:on']) assert.ok(!P.isLightsWord(w), w);
  assert.equal(P.lightsWord('?vg-debug=world:ground,coverlights:3'), '3');
});

ok('a white cover is held under white, a dark one is raised, and both keep their shape', () => {
  const white = P.analyse(cover(64, 64, disc([255, 255, 255], [225, 215, 235])), 64, 64);
  assert.ok(meanOf(white) < 0.45, `white mean ${meanOf(white)}`);
  const middle = 32 * 64 + 32;
  assert.ok(luma(white.color, 0) - luma(white.color, middle) > 0.05, 'the white cover lost its disc');
  const black = P.analyse(cover(64, 64, disc([0, 0, 0], [60, 20, 30])), 64, 64);
  assert.ok(black.gain > 3, `gain ${black.gain}`);
  assert.ok(luma(black.color, middle) > 4 * luma(black.color, 0), 'the black cover lost its disc');
  assert.ok(luma(black.color, 0) < 0.02, 'black stays black');
});

ok('a portrait cover keeps its shape', () => {
  assert.deepEqual(P.gridOf(1), [112, 112]);
  assert.deepEqual(P.gridOf(0.75), [84, 112]);
  assert.deepEqual(P.gridOf(1.5), [112, 75]);
});

ok('the shards follow the picture\'s own edges', () => {
  const look = P.analyse(cover(64, 64, disc([20, 40, 200], [240, 180, 20])), 64, 64);
  const inside = new Set();
  const outside = new Set();
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) (Math.hypot((x + 0.5) / 64 - 0.5, (y + 0.5) / 64 - 0.5) < 0.28 ? inside : outside).add(look.shard[y * 64 + x]);
  }
  assert.equal([...inside].filter((k) => outside.has(k)).length, 0, 'a shard holds both colours');
  assert.ok(inside.size + outside.size > 15, `${inside.size + outside.size} shards`);
});

const forms = FORMS.map((name) => {
  const g = formGeometry(T, name);
  return P.quadsOf(g.getAttribute('position').array, g.getAttribute('normal').array, g.getAttribute('aQ').array, g.getAttribute('aE').array);
});

ok('a window lies on the facade\'s own grid', () => {
  const tower = { x: 10, base: -1, z: -60, w: 2, d: 2, h: 8, turn: 0, form: 0, style: 0 };
  for (let i = 0; i < 300; i++) {
    const w = P.windowOn(tower, forms, (i * 0.37) % 1, (i * 0.61) % 1, (i * 0.17) % 1, {});
    // the slab tapers from half width 1 to 0.94 of it
    assert.ok(Math.abs(Math.max(Math.abs(w.x - 10), Math.abs(w.z + 60)) - 1) < 0.2, `${w.x} ${w.z}`);
    const rows = Math.floor(8 / 0.5);
    const gy = ((w.y + 1) / 8) * rows;
    assert.ok(Math.abs(gy - Math.floor(gy) - 0.49) < 0.02, `row ${gy}`);
  }
});

const towers = [];
for (let i = 0; i < 60; i++) towers.push({ x: (i % 2 ? 1 : -1) * (12 + (i % 5) * 3), base: -1, z: -i * 5, w: 2, d: 2, h: 6 + (i % 7), turn: 0.2, form: i % 6, style: i % 3 });
const cam = { x: 0, y: 4, z: 0 };
const look = P.analyse(cover(64, 64, disc([20, 40, 200], [240, 180, 20])), 64, 64);
const data = new Float32Array((64 * 64 + 100) * P.STRIDE);
const moves = P.movesOf(look, 3);
const from = { cam, towers, forms, dust: 100, count: 40 };

ok('the panes tile the picture along its shapes', () => {
  for (const [cols, rows] of [[64, 64], [84, 112], [112, 75]]) {
    const one = P.analyse(cover(cols, rows, disc([20, 40, 200], [240, 180, 20])), cols, rows);
    const panes = G.cutShapes(one.shard, one.shards.length, cols, rows, one.tone);
    assert.equal(panes.length, one.shards.length);
    let area = 0;
    for (const loops of panes) {
      for (const p of loops) {
        for (let i = 0; i < p.length; i++) {
          const q = p[(i + 1) % p.length];
          area += (p[i][0] * q[1] - q[0] * p[i][1]) / 2;
          assert.ok(Math.abs(p[i][0]) <= cols / rows + 1e-6 && Math.abs(p[i][1]) <= 1 + 1e-6, 'a cut leaves the picture');
        }
      }
    }
    assert.ok(Math.abs(area / ((4 * cols) / rows) - 1) < 0.01, `${cols}x${rows}: the panes cover ${area / ((4 * cols) / rows)}`);
  }
});

ok('the glass fits its store, whole and closed', () => {
  const panes = G.cutShapes(look.shard, look.shards.length, 64, 64, look.tone);
  const room = G.glassRoom();
  const mesh = G.glassMesh(T, panes.map((loops, k) => ({ loops, move: moves[k] })), room);
  assert.ok(mesh, 'it does not fit');
  assert.ok(mesh.vertices <= G.GLASS.vertices && mesh.indices <= G.GLASS.indices && mesh.indices % 3 === 0);
  for (let i = 0; i < mesh.vertices * G.GLASS_STRIDE; i++) assert.ok(Number.isFinite(room.data[i]), `value ${i}`);
  for (let i = 0; i < mesh.indices; i++) assert.ok(room.index[i] < mesh.vertices, `index ${i}`);
});

ok('the glass reads the cover and its relief in two slots, made before either picture is there', () => {
  const pose = poseUniforms(T, S);
  const taken = [];
  const watched = { ...S, texture: (...x) => { const n = S.texture(...x); taken.push(n); return n; } };
  const glass = createCoverGlassNodes({ T, S: watched }, pose);
  assert.equal(taken.length, 2);
  const slots = () => new Set(taken.map((n) => n.getUniformHash({}))).size;
  assert.equal(slots(), 2);
  for (const n of taken) assert.ok(n.value.minFilter === T.LinearFilter && n.value.magFilter === T.LinearFilter, 'filtered as the pictures are');
  const picture = new T.Texture();
  glass.setCover(picture, null);
  assert.equal(slots(), 2);
  glass.setCover(null, null);
  assert.equal(slots(), 2);
  glass.dispose();
});
ok('a cover of noise still makes panes that fit', () => {
  const noisy = P.analyse(cover(112, 112, (x, y) => [0, 1, 2].map((k) => 255 * Math.abs(Math.sin((x * 991 + y * 577) * (k + 3) * 13.7)))), 112, 112);
  const panes = G.cutShapes(noisy.shard, noisy.shards.length, 112, 112, noisy.tone);
  const flies = P.movesOf(noisy, 1);
  assert.ok(G.glassMesh(T, panes.map((loops, k) => ({ loops, move: flies[k] })), G.glassRoom()), 'it does not fit');
});

ok('every light of the picture has a seat of its own, a home and a shard', () => {
  const n = P.seat(data, look, moves, from);
  assert.equal(n, 64 * 64 + 100);
  const seats = new Set();
  let windows = 0;
  let passing = 0;
  for (let i = 0; i < n; i++) {
    const o = i * P.STRIDE;
    assert.ok(data[o + 3] === 1 || data[o + 3] === 2, 'no home');
    if (data[o + 3] === 1) windows++;
    if (data[o + 11] !== 1) continue;
    seats.add(`${data[o + 4]} ${data[o + 5]}`);
    assert.ok(data[o + 7] >= 0 && data[o + 7] + P.LIGHTS.fly <= P.LIGHTS.gather + 0.05, `a light arrives at ${data[o + 7] + P.LIGHTS.fly}`);
    assert.ok([0, 1, 2].includes(data[o + 23]), 'no band');
    if (data[o + 18] > 20) passing++;
  }
  assert.equal(seats.size, 64 * 64);
  assert.ok(windows > n / 3, `${windows} homes in windows`);
  assert.ok(passing > 300 && passing < 2800, `${passing} lights pass the camera`);
  const again = new Float32Array(data.length);
  P.seat(again, look, P.movesOf(look, 3), from);
  assert.deepEqual(again, data);
});

ok('those that run ahead have homes too, and are marked', () => {
  const few = new Float32Array(40 * P.STRIDE);
  assert.equal(P.leadersOf(few, look, from), 40);
  for (let i = 0; i < 40; i++) {
    assert.equal(few[i * P.STRIDE + 11], -1);
    assert.ok(few[i * P.STRIDE + 3] > 0);
  }
});

ok('every light lands: in a window far enough ahead, on the ground, or as a star', () => {
  const n = 64 * 64 + 100;
  P.land(data, n, { cam, towers, forms });
  let windows = 0;
  let picture = 0;
  const order = [0, 0];
  const lots = new Map();
  for (let i = 0; i < n; i++) {
    const o = i * P.STRIDE;
    if (data[o + 11] !== 1) {
      assert.equal(data[o + 15], 0, 'a spark lands');
      continue;
    }
    picture++;
    order[data[o + 4] < 0 ? 0 : 1] += data[o + 27];
    if (data[o + 15] === 1) {
      windows++;
      assert.ok(data[o + 14] < cam.z - 32, `a window at ${data[o + 14]}`);
      const near = towers.reduce((p, q) => (Math.hypot(q.x - data[o + 12], q.z - data[o + 14]) < Math.hypot(p.x - data[o + 12], p.z - data[o + 14]) ? q : p));
      lots.set(near, (lots.get(near) ?? 0) + 1);
    } else {
      const kind = data[o + 15];
      assert.ok(kind === 2 || kind === 3, `${kind}`);
      assert.ok(data[o + 13] > 0, 'a star under the horizon, or a drop under the water');
      if (kind === 3) assert.ok(data[o + 14] <= cam.z - 30 && data[o + 14] > cam.z - 120, `a drop at ${data[o + 14]}`);
    }
  }
  assert.ok(windows > picture / 2, `${windows}`);
  assert.ok(order[0] < order[1] * 0.6, `the rain does not go from side to side: ${order}`);
  assert.ok(Math.max(...lots.values()) < windows * 0.25, `one tower takes ${Math.max(...lots.values())} of ${windows}`);
  // two towers are no city: they take what they have windows for, and the rest rains on the land, as high as it stands there
  P.land(data, n, { cam, towers: towers.slice(12, 14), forms, ground: (x) => (x > 0 ? 5 : -3) });
  const kinds = [0, 0, 0, 0];
  for (let i = 0; i < n; i++) {
    const o = i * P.STRIDE;
    kinds[data[o + 15]]++;
    if (data[o + 15] === 3) assert.ok(Math.abs(data[o + 13] - (data[o + 12] > 0 ? 5.06 : 0.06)) < 1e-4, `${data[o + 13]}`);
  }
  assert.ok(kinds[3] > picture * 0.7 && kinds[2] > 20 && kinds[2] < picture * 0.15, `${kinds}`);
  let few = 0;
  for (let i = 0; i < n; i++) few += data[i * P.STRIDE + 15] === 1 ? 1 : 0;
  assert.ok(few > 40 && few < 400, `${few} lights in two towers`);
  P.land(data, n, { cam, towers: [], forms });
  for (let i = 0; i < n; i++) assert.ok(data[i * P.STRIDE + 11] === 1 ? data[i * P.STRIDE + 15] >= 2 : data[i * P.STRIDE + 15] === 0);
});

ok('the lamps: dark at first, the picture\'s light while it hangs, and with the lights to the end', () => {
  const lamps = P.lampsOf(look, moves, 8);
  assert.equal(lamps.length, 8);
  P.land(data, 64 * 64 + 100, { cam, towers, forms });
  P.restLamps(lamps, data, 64 * 64 + 100);
  const pose = { origin: { x: 0, y: 4, z: -26 }, right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 }, out: { x: 0, y: 0, z: 1 }, half: 10 };
  const out = new Float32Array(64);
  const light = (at) => {
    P.lampsAt(lamps, P.heldLights(at, {}), pose, out);
    let sum = 0;
    for (let i = 0; i < 8; i++) {
      for (let j = 0; j < 7; j++) assert.ok(Number.isFinite(out[i * 8 + j]), `${at}: lamp ${i} ${j}`);
      sum += out[i * 8 + 4] + out[i * 8 + 5] + out[i * 8 + 6];
    }
    return sum;
  };
  const hangs = light(5);
  assert.ok(light(0.2) < hangs * 0.02, 'light before the lights');
  assert.ok(hangs > 0.1, `${hangs}`);
  assert.ok(light(P.HELD_DROP + P.LIGHTS.end) < hangs * 0.05, 'light after the end');
  // no jump at the burst
  assert.ok(Math.abs(light(P.HELD_DROP + 0.001) / light(P.HELD_DROP - 0.001) - 1) < 0.2);
});

ok('the clock: a build gathers, the drop bursts, once', () => {
  const c = P.createLights();
  const DT = 0.1;
  let beat = 0;
  const run = (s, input = {}) => {
    for (let t = 0; t < s - 1e-9; t += DT) {
      beat += DT * 2;
      c.step({ dt: DT, beat, ok: true, ...input });
    }
    return c.state;
  };
  assert.equal(run(3).phase, 'idle');
  c.step({ dt: DT, beat, part: 'drop', ok: true });
  assert.equal(c.state.phase, 'idle', 'it began on the drop itself');
  c.step({ dt: DT, beat, part: 'build', ok: true });
  assert.equal(run(2).phase, 'gather');
  assert.equal(run(2).phase, 'hang');
  c.step({ dt: DT, beat, part: 'drop', ok: true });
  assert.equal(c.state.phase, 'burst');
  assert.equal(c.state.soft, false);
  assert.equal(run(P.LIGHTS.end + 0.5).phase, 'done');
  c.step({ dt: DT, beat, part: 'build', ok: true });
  assert.equal(c.state.phase, 'done', 'twice in a visit');
  // no drop: it goes by itself; a change of world sends it apart softly; a pause holds it
  c.cut();
  c.step({ dt: DT, beat, part: 'build', ok: true });
  assert.equal(run(P.LIGHTS.gather + P.LIGHTS.hangMost + 2.5).phase, 'burst');
  c.cut();
  c.step({ dt: DT, beat, pending: 'drop', ok: true });
  run(1);
  const at = c.state.t;
  assert.equal(run(2, { hold: true }).t, at);
  c.step({ dt: DT, beat, abort: true, ok: false });
  assert.equal(c.state.phase, 'burst');
  assert.equal(c.state.soft, true);
});

/** Bar after bar of a song without a build, on its phrase grid from `grid` on: the state when `bars` have gone by. */
function goesOn(c, bars, { grid = 0, bpm = 120, ...input } = {}, seen = null) {
  const DT = 1 / 60;
  let beat = 0.01;
  c.step({ dt: DT, beat, grid, ok: true, ...input });
  while (beat < bars * 4 - 1e-9) {
    beat += (DT * bpm) / 60;
    c.step({ dt: DT, beat, grid: grid + Math.floor(beat / 4), ok: true, goes: true, ...input });
    seen?.(c.state, beat / 4);
  }
  return c.state;
}

ok('a song without a build: a phrase line gathers it, half a phrase later it bursts', () => {
  for (const bpm of [84, 100, 128, 174]) {
    const c = P.createLights();
    let from = null;
    let burst = null;
    goesOn(c, 24, { bpm }, (state, bar) => {
      if (from === null && state.phase !== 'idle') from = bar;
      if (burst === null && state.phase === 'burst') burst = bar;
      if (state.phase === 'burst') assert.equal(state.soft, false);
    });
    assert.ok(Math.abs(from - 8) < 0.05, `${bpm}: it began at bar ${from}`);
    assert.ok(Math.abs(burst - 12) < 0.05, `${bpm}: it burst at bar ${burst}`);
    assert.equal(c.state.phase, 'done', 'once a visit');
  }
  // very slow music: the picture hangs no longer than it may
  const slow = P.createLights();
  let burst = null;
  goesOn(slow, 24, { bpm: 60 }, (state, bar) => { if (burst === null && state.phase === 'burst') burst = bar; });
  assert.ok(Math.abs(burst - 11) < 0.05, `${burst}`);
});

ok('a phrase line gathers it only where the song goes on', () => {
  assert.equal(goesOn(P.createLights(), 24, { goes: false }).phase, 'idle', 'a breakdown, or a scene about to end');
  assert.equal(goesOn(P.createLights(), 24, { ok: false }).phase, 'idle');
  assert.equal(goesOn(P.createLights(), 24, { hold: true }).phase, 'idle');
  // no grid is known: it waits for a build
  const c = P.createLights();
  for (let beat = 0; beat < 96; beat += 0.1) c.step({ dt: 0.05, beat, ok: true, goes: true });
  assert.equal(c.state.phase, 'idle');
  // a drop is coming by the time the half phrase is over: it waits for that
  const d = P.createLights();
  goesOn(d, 11);
  assert.equal(d.state.phase, 'hang');
  d.step({ dt: 1 / 60, beat: 48.01, grid: 12, pending: 'drop', ok: true });
  assert.equal(d.state.phase, 'hang');
  d.step({ dt: 1 / 60, beat: 50, grid: 12, part: 'drop', ok: true });
  assert.equal(d.state.phase, 'burst');
});

ok('a drop that comes early waits for the picture', () => {
  const c = P.createLights();
  c.step({ dt: 0.1, beat: 0, part: 'build' });
  c.step({ dt: 0.1, beat: 0.2, part: 'drop' });
  assert.equal(c.state.phase, 'gather');
  let beat = 0.2;
  for (let t = 0; t < 7 && c.state.phase !== 'burst'; t += 0.1) c.step({ dt: 0.1, beat: (beat += 0.2) });
  assert.equal(c.state.phase, 'burst');
  assert.ok(c.state.t >= P.LIGHTS.gather + P.LIGHTS.hangLeast, `${c.state.t}`);
});

ok('the scene\'s light goes down and comes back, never past its own', () => {
  const s = {};
  let least = 1;
  for (let t = 0; t < P.HELD_DROP + P.LIGHTS.end; t += 0.05) {
    const d = P.dimOf(P.heldLights(t, s));
    assert.ok(d <= 1 && d >= 1 - P.LIGHTS.dim - 1e-9, `${d}`);
    least = Math.min(least, d);
  }
  assert.ok(least < 0.4);
  assert.equal(P.dimOf(P.heldLights(P.HELD_DROP + 2, s)), 1);
});

// the layer in the real list
let compiles = 0;
const gpu = bareGpu(T, S, 'webgpu', { compile: () => { compiles++; return Promise.resolve(); } });
const pixels = cover(112, 112, disc([20, 40, 200], [240, 180, 20]));
globalThis.document = {
  // (the marks' atlas draws on a canvas too: every call it does not read does nothing)
  createElement: () => ({
    width: 0,
    height: 0,
    getContext: () => new Proxy({
      getImageData: (x, y, w, h) => ({ data: w * h * 4 > pixels.length ? new Uint8ClampedArray(w * h * 4) : pixels.slice(0, w * h * 4) }),
      measureText: () => ({ width: 1 }),
    }, { get: (o, k) => o[k] ?? (() => {}), set: () => true }),
  }),
};
const { aimCamera, createLayers } = await import(new URL('layers.js', WEB).href);
const { createRig } = await import(new URL('motion.js', WEB).href);
const layers = createLayers(gpu, { seed: 0 });
const { ctx } = layers;
const layer = layers.list.find((l) => l.name === 'coverlights');

const DT = 1 / 20;
/** A visit of `seed`: 40 s of a track with a build at 6 s and a drop at 13 s, or, with `phrases(bar)` (what the song seam tells of that
 * bar), of one that only goes on; `art` the cover. */
async function visit(seed, art, extra = {}, phrases = null) {
  const rig = createRig({ seed });
  const director = { section: 'intro', beat: 0, bpm: 120, pending: null, seed, sections: 0, hits: [0, 0, 0], groove: { energy: 0.5 }, morph: 0, state: {} };
  ctx.coverArt = art;
  layers.build(seed, 'ground');
  ctx.drawn = true;
  const seen = { up: 0, least: 1, phases: new Set(), at: {} };
  for (let i = 0; i < 40 / DT; i++) {
    const t = i * DT;
    director.beat += DT * 2;
    rig.step(DT, { motion: 'full', features: {}, cues: {}, director, events: [], aspect: 1.6, terrain: ctx.terrain ?? undefined });
    const events = [];
    if (!phrases && i === Math.round(6 / DT)) events.push({ type: 'vj-part', part: 'build' });
    if (!phrases && i === Math.round(13 / DT)) events.push({ type: 'vj-part', part: 'drop' });
    aimCamera(ctx.camera, rig.cam);
    layers.update({
      t, dt: DT, looping: true, cam: rig.cam, u: { ...rig.u, fade: 1, light: 1 }, budget: { vjfx: true, wfx: true, water: 1 },
      seed, director, events, cues: {}, section: director.section, ...extra, ...(phrases && { vj: phrases(Math.floor(director.beat / 4)) }),
    });
    if (i < 2) await null;
    await null;
    const p = layer.probe();
    seen.phases.add(p.state.phase);
    seen.at[p.state.phase] ??= director.beat / 4;
    if (p.up) seen.up++;
    seen.least = Math.min(seed === -1 ? 1 : seen.least, ctx.u.fade.value);
    if (i === Math.round(9 / DT)) { seen.lights = p.up ? p.lights : 0; seen.panes = p.panes; }
  }
  return seen;
}

const SHARE = 400;
const chosen = [];
for (let s = 1; s < SHARE; s++) if (P.lightsVisit(s, 'ground')) chosen.push(s);
let ran = null;
let quiet = null;
for (const seed of chosen) {
  const got = await visit(seed, { width: 512, height: 512 });
  if (got.up > 0) { ran = seed; quiet = got; break; }
}
ok('a chosen visit shows it on a build and lets the scene back after the drop', () => {
  assert.ok(ran !== null, 'no chosen visit showed it');
  assert.ok(quiet.phases.has('burst') && quiet.phases.has('done'), [...quiet.phases].join());
  assert.ok(quiet.lights > 12000, `${quiet.lights}`);
  assert.ok(quiet.panes > 10, `${quiet.panes} panes`);
  assert.ok(quiet.least < 0.45, `${quiet.least}`);
  assert.equal(ctx.u.fade.value, 1);
  assert.equal(ctx.coverLights.up, false);
  assert.equal(ctx.air?.light ?? null, null, 'the light on the land stays');
});

// a song with no build: the seam's bars in the phrase from `grid` on, and the scene's bars left, as vj/conductor.js tells them
const flowing = (grid, left, part = 'groove') => {
  const V = createV();
  return (bar) => Object.assign(V, { part, sceneGrid: grid + bar, sceneLeft: left - bar, level: 1 });
};
const art = { width: 512, height: 512 };
const line = await visit(ran, art, {}, flowing(0, 20));
const young = await visit(ran, art, {}, flowing(5, 24));
const late = await visit(ran, art, {}, flowing(0, 15));
const rests = await visit(ran, art, {}, flowing(0, 20, 'break'));
ok('a chosen visit of a song without a build shows it from a phrase line on, once the scene stands and while it lasts', () => {
  assert.ok(Math.abs(line.at.gather - 8) < 0.2 && Math.abs(line.at.burst - 12) < 0.2, JSON.stringify(line.at));
  assert.ok(line.phases.has('done') && line.up > 100, [...line.phases].join());
  // the line at the visit's bar 3 is too early
  assert.ok(Math.abs(young.at.gather - 11) < 0.2, JSON.stringify(young.at));
  assert.equal(late.up, 0, 'the scene ends too soon for all of it');
  assert.equal(rests.up, 0, 'not in a breakdown');
});

Object.defineProperty(ctx.fold, 'visit', { configurable: true, get: () => true });
const folding = await visit(ran, { width: 512, height: 512 });
Object.defineProperty(ctx.fold, 'visit', { configurable: true, get: () => false });
ok('never in a visit whose ground folds', () => assert.equal(folding.up, 0));

const bare = await visit(ran, null);
const other = await visit([...Array(200).keys()].find((s) => s > 0 && !P.lightsVisit(s, 'ground')), { width: 512, height: 512 });
ok('no cover, or a visit not chosen: never', () => {
  assert.equal(bare.up, 0);
  assert.equal(other.up, 0);
  assert.equal(layer.probe().ready, false, 'the store of a visit that does not show it stays');
});

layers.dispose();
console.log(`${n} passed`);
