/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the objects layer's film group (themes/voidgarden/layers/objects/film.js): the bike with its
// light wall (continuous quads standing behind it, fading by age), the terminal-screen tower (four faces of three or four columns
// of screens under a glass top, whose text streams from the marks atlas, the track's title across one row), a retro car on a neon
// road and floating TV sets that show a copy of the held frame. Run: node voidgarden-objects-film.mjs
import assert from 'node:assert/strict';
import * as FILM from '../../../bins/svolderd/web/themes/voidgarden/layers/objects/film.js';
import {
  CATEGORIES, NAMES, OBJECTS, READY, createObjectPlan,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/objects-plan.js';
import { CHARS, ATLAS, titleGlyphs } from '../../../bins/svolderd/web/themes/voidgarden/layers/marks-plan.js';
import { createLayers } from '../../../bins/svolderd/web/themes/voidgarden/layers.js';
import { debugOf } from '../../../bins/svolderd/web/themes/voidgarden/debug.js';
import { createRig } from '../../../bins/svolderd/web/themes/voidgarden/motion.js';

const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
const T = await import(`${WEB}vendor/three.webgpu.js`);
const S = await import(`${WEB}vendor/three.tsl.js`);

let n = 0;
let failed = 0;
const ok = (name, fn) => {
  try {
    fn();
    n++;
    console.log('ok', name);
  } catch (e) {
    failed++;
    console.log('FAIL', name, '-', String(e.message).split('\n')[0]);
  }
};

function fakeGpu(tier) {
  const caps = { tier, compute: true, neighbours: tier === 'webgpu', timestamps: false, maxParticles: 40000 };
  return { T, S, tier, caps, renderer: { compute() {}, getDrawingBufferSize: (v) => v.set(1280, 800) }, render() {} };
}
const live = (loud = 0.5) => ({ running: true, silent: false, features: { l: 0.6, r: 0.5, loud } });

/** The layers of seed 3 with the objects layer's film group (index 4), a frame driver and a fake held pair. */
function rig({ tier = 'webgl2', kind, seed = 3 } = {}) {
  const layers = createLayers(fakeGpu(tier), { seed });
  const objects = layers.list.find((l) => l.name === 'objects');
  const film = objects.probe().groups[4];
  const held = [{ texture: new T.Texture(), width: 8, height: 8 }, { texture: new T.Texture(), width: 8, height: 8 }];
  held.want = false;
  held.got = false;
  held.requests = 0;
  held.answer = true;
  held.manual = false;
  held.capture = () => true;
  layers.ctx.held = held;
  if (kind) objects.probe().plan.force(kind);
  const r = createRig({ seed });
  r.step(1 / 30, {});
  let t = 0;
  const api = {
    layers, objects, film, held, plan: objects.probe().plan, out: objects.probe().plan.out, probe: film.probe(),
    /** One frame; `extra` overrides frame keys (`level` sets the rig's light level). */
    frame(extra = {}) {
      t += 1 / 30;
      r.cam.z -= 0.35;
      r.cam.lookZ = r.cam.z - 45;
      const { level, ...rest } = extra;
      const u = level === undefined ? r.u : { ...r.u, light: level };
      layers.update({
        t, dt: 1 / 30, cam: r.cam, u, budget: { q: 1 }, palette: null, seed, director: { beat: t * 2 }, events: [],
        live: live(), ...rest,
      });
      // the post chain answers a request for a copy (the real one runs inside its render)
      if (held.want && !held.manual) {
        held.want = false;
        held.got = held.answer;
        held.requests++;
      }
      return t;
    },
    run(frames, extra) { for (let i = 0; i < frames; i++) api.frame(extra); },
    get t() { return t; },
    cam: r.cam,
  };
  return api;
}
const copyCells = (p) => Float32Array.from(p.cells);

// ---- the contract

ok('the film group: car and tvs ready, the bike and the tower taken, every name in the plan', () => {
  assert.deepEqual([...FILM.KINDS], ['car', 'tvs']);
  assert.deepEqual([...FILM.READY].sort(), ['car', 'tvs']);
  assert.deepEqual([...FILM.TAKES].sort(), ['bike', 'tower']);
  for (const k of [...FILM.KINDS, ...FILM.TAKES]) assert.ok(CATEGORIES.film.includes(k) && NAMES.includes(k), k);
  for (const k of FILM.KINDS) assert.ok(READY.includes(k), `${k} is picked by the music`);
  for (const k of FILM.KINDS) assert.equal(debugOf(`?vg-debug=obj:${k}`).obj, k);
  assert.ok(FILM.TRAITS.moving.includes('car'));
});

// ---- the bike's light wall

ok('wall segments are continuous quads: foot and top share x and z, neighbours share their edge vertices', () => {
  const nSt = FILM.WALL.samples;
  const out = { pos: new Float32Array(nSt * 6), alpha: new Float32Array(nSt * 2) };
  FILM.wallStrip(out, {
    zh: -50, len: 60, pathX: (z) => 3 * Math.sin(z / 20), groundY: (x, z) => 0.2 * Math.cos(z / 7), height: 1.7,
  });
  for (let j = 0; j < nSt; j++) {
    const f = j * 6;
    assert.equal(out.pos[f], out.pos[f + 3], 'thin: the foot and the top are one x');
    assert.equal(out.pos[f + 2], out.pos[f + 5], 'and one z');
    assert.ok(out.pos[f + 4] > out.pos[f + 1], 'the top is above the foot');
    if (j) assert.ok(out.pos[f + 2] > out.pos[f - 4], 'stations step back along the path');
  }
  const idx = FILM.wallIndex(nSt);
  assert.equal(idx.length, 6 * (nSt - 1));
  for (let j = 0; j < nSt - 1; j++) {
    const quad = new Set(idx.slice(j * 6, j * 6 + 6));
    assert.deepEqual([...quad].sort((a, b) => a - b), [2 * j, 2 * j + 1, 2 * j + 2, 2 * j + 3]);
  }
  assert.ok(Math.max(...idx) < nSt * 2);
});

ok('the wall fades by age: 1 at the bike, 0 at the far end, never rising', () => {
  const nSt = FILM.WALL.samples;
  const out = { pos: new Float32Array(nSt * 6), alpha: new Float32Array(nSt * 2) };
  FILM.wallStrip(out, { zh: 0, len: 50, pathX: () => 0, groundY: () => 0 });
  assert.equal(out.alpha[0], 1);
  assert.equal(out.alpha[nSt * 2 - 1], 0);
  for (let j = 1; j < nSt * 2; j++) assert.ok(out.alpha[j] <= out.alpha[j - 1] + 1e-9, `rises at ${j}`);
});

ok('the bike rides beside the world\'s flight line where it leaves the river (a terrain with its own flightX)', () => {
  const wall = (shift) => {
    const g = rig({ kind: 'bike' });
    const land = g.layers.ctx.land.mirror;
    if (shift) land.flightX = (z) => land.riverX(z) + shift;
    g.run(90);
    const xs = Array.from({ length: FILM.WALL.samples }, (_, j) => g.probe.wallPos[j * 6]);
    g.layers.dispose();
    return xs;
  };
  const river = wall(0);
  const line = wall(100);
  for (let j = 0; j < river.length; j++) assert.ok(Math.abs(line[j] - river[j] - 100) < 1e-3, `sample ${j}: ${line[j] - river[j]}`);
});

ok('in the layer the wall stands behind the bike on its path, continuous, and is shown with it', () => {
  const g = rig({ kind: 'bike' });
  g.run(90);
  const m = g.plan.anchorOf('bike');
  assert.equal(g.probe.wallVisible, true);
  const zh = g.probe.wallPos[2];
  for (let j = 0; j < FILM.WALL.samples; j++) {
    const z = g.probe.wallPos[j * 6 + 2];
    assert.ok(z >= zh - 1e-6, 'behind the bike (it goes toward -z)');
    if (j) {
      const dz = (g.probe.wallPos[(FILM.WALL.samples - 1) * 6 + 2] - zh) / (FILM.WALL.samples - 1);
      assert.ok(Math.abs(g.probe.wallPos[j * 6] - g.probe.wallPos[(j - 1) * 6]) < 1.2 * dz + 0.3, 'the path has no jump');
      assert.ok(Math.abs(z - g.probe.wallPos[(j - 1) * 6 + 2] - (g.probe.wallPos[(FILM.WALL.samples - 1) * 6 + 2] - zh) / (FILM.WALL.samples - 1)) < 1e-3, 'even steps');
    }
  }
  assert.ok(g.probe.wallPos[(FILM.WALL.samples - 1) * 6 + 2] - zh > 30, 'a long trail');
  assert.ok(m.on);
  assert.ok(g.out.lights.n > 20 && g.out.lights.n <= OBJECTS.lights, 'the bike is lights too');
  g.layers.dispose();
});

ok('the wall hides when the bike is not showing', () => {
  const g = rig({ kind: 'bike' });
  g.run(90);
  assert.equal(g.probe.wallVisible, true);
  g.plan.force(null);
  g.plan.quiet();
  g.run(2);
  assert.equal(g.probe.wallVisible, false);
  g.layers.dispose();
});

ok('the wall reads from the default camera: it weaves across the view and stands 4 to 5 units high, the bike twice as big', () => {
  for (const seed of [3, 11, 29]) {
    const g = rig({ kind: 'bike', seed });
    g.run(90);
    const n = FILM.WALL.samples;
    const p = g.probe.wallPos;
    let slope = 0;
    let lo = 1e9;
    let hi = -1e9;
    for (let j = 0; j < n; j++) {
      lo = Math.min(lo, p[j * 6]);
      hi = Math.max(hi, p[j * 6]);
      if (j) slope += Math.abs(p[j * 6] - p[(j - 1) * 6]) / (p[j * 6 + 2] - p[(j - 1) * 6 + 2]);
    }
    assert.ok(hi - lo > 5, `seed ${seed}: the sheet crosses ${hi - lo} units of the view`);
    assert.ok(slope / (n - 1) > 0.25, `seed ${seed}: mean slope ${slope / (n - 1)} (edge-on is 0)`);
    const h = p[4] - p[1];
    assert.ok(h >= 4 && h <= 5.6, `the sheet is ${h} high at the bike`);
    let zlo = 1e9;
    let zhi = -1e9;
    for (let i = 0; i < g.out.lights.n; i++) {
      zlo = Math.min(zlo, g.out.lights.pos[i * 4 + 2]);
      zhi = Math.max(zhi, g.out.lights.pos[i * 4 + 2]);
    }
    assert.ok(zhi - zlo > 9, `the bike's lights span ${zhi - zlo} units (a small bike: 5)`);
    g.layers.dispose();
  }
});

ok('the wall stands: past its first stretch its height, length and path do not move with the beat, loudness or Motion level', () => {
  const shape = (level, loud) => {
    const g = rig({ kind: 'bike' });
    g.run(90, { level, live: live(loud) });
    const out = Array.from(g.probe.wallPos);
    g.layers.dispose();
    return out;
  };
  const full = shape(1, 0.2);
  for (const [level, loud] of [[0.5, 0.2], [1, 0.95], [0.5, 0.95], [0, 0.5]]) {
    const other = shape(level, loud);
    const from = 8; // the first stretch is the first 15 % of 40 stations: 6
    for (let j = from; j < FILM.WALL.samples; j++) {
      for (let c = 0; c < 6; c++) {
        assert.ok(Math.abs(other[j * 6 + c] - full[j * 6 + c]) < 1e-6, `level ${level} loud ${loud}: station ${j} coordinate ${c}`);
      }
    }
  }
});

// ---- the terminal tower

ok('the tower has four faces of three or four columns by five to nine lines, both column counts over the seeds', () => {
  const cols = new Set();
  const rows = new Set();
  for (let k = 1; k <= 80; k++) {
    const l = FILM.towerLayout(k * 7919);
    assert.equal(l.faces, 4);
    assert.ok(l.cols === 3 || l.cols === 4, `${l.cols}`);
    assert.ok(l.rows >= 5 && l.rows <= 9, `${l.rows}`);
    cols.add(l.cols);
    rows.add(l.rows);
  }
  assert.deepEqual([...cols].sort(), [3, 4]);
  assert.ok(rows.size >= 4, 'the lines vary');
});

ok('text streams from the marks atlas: every cell is a CHARS index or blank, about a fifth blank, pure of the seed', () => {
  let blank = 0;
  let all = 0;
  for (let p = 0; p < 54; p++) {
    for (let line = -3; line < 60; line++) {
      for (let ch = 0; ch < FILM.TOWER.textCols; ch++) {
        const c = FILM.screenCell(4242, p, line, ch);
        assert.ok(Number.isInteger(c) && c >= -1 && c < CHARS.length, `${c}`);
        assert.equal(c, FILM.screenCell(4242, p, line, ch));
        if (c < 0) blank++;
        all++;
      }
    }
  }
  assert.ok(blank / all > 0.15 && blank / all < 0.25, `${blank / all}`);
  assert.ok(CHARS.length <= ATLAS.cols * ATLAS.rows, 'every index is a cell of the atlas');
  assert.notEqual(FILM.screenCell(1, 3, 5, 2) + FILM.screenCell(1, 3, 6, 2) + FILM.screenCell(1, 3, 7, 2),
    3 * FILM.screenCell(1, 3, 5, 2));
});

ok('the screens stream: the layer writes valid cells and they change as the lines go up', () => {
  const g = rig({ kind: 'tower' });
  g.run(30);
  const first = copyCells(g.probe);
  const panels = g.probe.towerPanels;
  assert.ok(panels >= 60 && panels <= 144, `${panels}`);
  assert.ok(g.probe.towerCols === 3 || g.probe.towerCols === 4);
  for (let i = 0; i < panels * FILM.TOWER.textCols * FILM.TOWER.slots; i++) {
    assert.ok(first[i] >= -1 && first[i] < CHARS.length && Number.isInteger(first[i]));
  }
  g.run(90);
  const later = copyCells(g.probe);
  let changed = 0;
  for (let i = 0; i < panels * FILM.TOWER.textCols * FILM.TOWER.slots; i++) if (first[i] !== later[i]) changed++;
  assert.ok(changed > panels * 5, `only ${changed} cells changed`);
  g.layers.dispose();
});

ok('the tower has four faces of screens, each streaming on its own, and a glass top over them', () => {
  const g = rig({ kind: 'tower' });
  g.run(30);
  const { towerCols: cols, towerRows: rows, towerFaces: faces, towerPanels: panels } = g.probe;
  assert.equal(faces, 4);
  assert.equal(panels, 4 * cols * rows);
  // every face's screens run at paces and places of their own: the phases of one face are not the next face's
  const per = cols * rows;
  for (let f = 1; f < 4; f++) {
    let same = 0;
    for (let q = 0; q < per; q++) if (g.probe.phase[q] === g.probe.phase[f * per + q]) same++;
    assert.ok(same < per * 0.2, `face ${f} streams as face 0 (${same} of ${per})`);
  }
  const top = g.probe.tower.topMesh;
  assert.equal(top.visible, true, 'the glass top shows');
  assert.equal(top.geometry.type, 'PlaneGeometry', 'a flat pane, not a roof or a frustum');
  const ys = top.geometry.attributes.position.array.filter((_, i) => i % 3 === 1);
  assert.ok(ys.every((y) => Math.abs(y - ys[0]) < 1e-6), 'the pane is level');
  assert.ok(top.material.transparent && top.material.opacityNode, 'translucent');
  assert.equal(top.material.depthWrite, false, 'clear: it writes no depth');
  assert.equal(g.probe.tower.capMesh, undefined, 'no geometric ceiling is left');
  g.layers.dispose();
});

ok('Calm streams at about half the pace of Full, Still not at all', () => {
  const gained = (level) => {
    const g = rig({ kind: 'tower' });
    g.run(30, { level });
    const a = Float32Array.from(g.probe.phase);
    g.run(150, { level });
    let c = 0;
    for (let i = 0; i < g.probe.towerPanels; i++) c += g.probe.phase[i] - a[i];
    g.layers.dispose();
    return c;
  };
  const full = gained(1);
  const calm = gained(0.5);
  const still = gained(0);
  assert.equal(still, 0);
  assert.ok(full > 10, `${full}`);
  assert.ok(Math.abs(calm / full - 0.5) < 0.05, `calm ${calm} full ${full}`);
});

const TITLE = { headline: 'Hello World 99', artist: 'Nobody' };
const decode = (g) => {
  let s = '';
  const gl = g.out.glyphs;
  const order = Array.from({ length: gl.n }, (_, i) => i).sort((a, b) => gl.g0[a * 4] - gl.g0[b * 4]);
  for (const i of order) {
    const col = Math.round(gl.g1[i * 4] * ATLAS.cols);
    const row = Math.round((1 - gl.g1[i * 4 + 1]) * ATLAS.rows) - 1;
    s += CHARS[row * ATLAS.cols + col];
  }
  return s;
};

ok('a vj-title while the tower shows writes the title across one row of it, 4 to 6 s, then it is gone', () => {
  const g = rig({ kind: 'tower' });
  g.run(60);
  assert.equal(g.out.glyphs.n, 0, 'no title before the event');
  g.frame({ events: [{ type: 'vj-title' }], track: TITLE });
  g.run(10);
  const cells = new Uint8Array(24);
  const want = titleGlyphs(TITLE.headline, cells);
  const text = [...cells.subarray(0, want)].map((c) => (c === 255 ? '' : CHARS[c])).join('');
  assert.equal(g.out.glyphs.n, text.length);
  assert.equal(decode(g), text);
  const ys = new Set(Array.from({ length: g.out.glyphs.n }, (_, i) => g.out.glyphs.g0[i * 4 + 1]));
  assert.equal(ys.size, 1, 'one row');
  assert.equal(g.probe.titleOn, true);
  const m = g.plan.anchorOf('tower');
  for (let i = 0; i < g.out.glyphs.n; i++) {
    assert.ok(Math.abs(g.out.glyphs.g0[i * 4] - m.x) < FILM.TOWER.panelW * 3.2, 'inside the tower\'s width');
    assert.ok(Math.abs(g.out.glyphs.g0[i * 4 + 2] - (m.z + (g.probe.towerCols * FILM.TOWER.panelW) / 2)) < 1, 'on the front face');
  }
  g.run(3 * 30);
  assert.ok(g.out.glyphs.n > 0, 'still there after 3.4 s');
  g.run(3 * 30);
  assert.equal(g.out.glyphs.n, 0, 'gone after 6.4 s');
  assert.equal(g.probe.titleOn, false);
  g.layers.dispose();
});

ok('no title when no tower is showing, or at Still', () => {
  const g = rig({ kind: 'car' });
  g.run(40);
  g.frame({ events: [{ type: 'vj-title' }], track: TITLE });
  g.run(10);
  assert.equal(g.out.glyphs.n, 0);
  const s = rig({ kind: 'tower' });
  s.run(60, { level: 0 });
  s.frame({ level: 0, events: [{ type: 'vj-title' }], track: TITLE });
  s.run(10, { level: 0 });
  assert.equal(s.out.glyphs.n, 0, 'Still');
  const e = rig({ kind: 'tower' });
  e.run(60);
  e.frame({ events: [{ type: 'vj-title' }], track: { headline: '!!!', artist: '' } });
  e.run(5);
  assert.equal(e.out.glyphs.n, 0, 'nothing to write');
  for (const x of [g, s, e]) x.layers.dispose();
});

// ---- the car and the TVs

ok('the car and its road: lights along a neon road, within the table, nothing non-finite', () => {
  const g = rig({ kind: 'car' });
  let peak = 0;
  for (let i = 0; i < 300; i++) {
    g.frame();
    peak = Math.max(peak, g.out.lights.n);
    for (let k = 0; k < g.out.lights.n * 4; k++) assert.ok(Number.isFinite(g.out.lights.pos[k]), `light ${k}`);
  }
  assert.ok(peak >= 60, `${peak}`);
  assert.ok(peak <= OBJECTS.lights / 3, `three kinds must fit the table: ${peak}`);
  const m = g.plan.anchorOf('car');
  const xs = [];
  for (let i = 0; i < g.out.lights.n; i++) xs.push(g.out.lights.pos[i * 4]);
  assert.ok(xs.some((x) => x < m.x - 3) && xs.some((x) => x > m.x + 3), 'a road with two edges');
  g.layers.dispose();
});

ok('every film kind keeps within a third of the light table, at full budget', () => {
  for (const kind of ['bike', 'tower', 'car', 'tvs']) {
    const g = rig({ kind });
    let peak = 0;
    for (let i = 0; i < 360; i++) {
      g.frame();
      peak = Math.max(peak, g.out.lights.n);
    }
    assert.ok(peak <= OBJECTS.lights / 3, `${kind} ${peak}`);
    g.layers.dispose();
  }
});

ok('the TV sets show nothing while there is no copy of the held frame', () => {
  const g = rig({ kind: 'tvs' });
  g.held.answer = false; // the chain has not drawn yet: capture() answers false
  g.run(120);
  assert.equal(g.probe.tvShown, 0);
  assert.equal(g.out.lights.n, 0);
  g.held.answer = true;
  g.run(10);
  assert.equal(g.probe.tvShown, FILM.TVS.count);
  assert.ok(g.out.lights.n > 0 && g.out.lights.n <= OBJECTS.lights / 3);
  const none = rig({ kind: 'tvs' });
  none.layers.ctx.held = null;
  none.run(60);
  assert.equal(none.probe.tvShown, 0, 'no held targets at all');
  for (const x of [g, none]) x.layers.dispose();
});

ok('the TV sets copy the held frame every few seconds, never while a stage of the VJ holds it, once at Still', () => {
  const g = rig({ kind: 'tvs' });
  g.run(12);
  assert.equal(g.held.requests, 1, 'the first copy');
  g.run(5 * 30);
  const after = g.held.requests;
  assert.ok(after >= 2 && after <= 4, `${after} copies in 5 s`);
  g.run(5 * 30, { vj: { level: 1, drift: { on: true }, moment: { kind: null }, hit: { kind: null }, warp: { kind: null }, journey: {} } });
  assert.equal(g.held.requests, after, 'a drift in force: held[0] is the stage\'s');
  g.run(5 * 30, { vj: { level: 1, drift: { on: false }, moment: { kind: 'screens' }, hit: { kind: null }, warp: { kind: null }, journey: {} } });
  assert.equal(g.held.requests, after, 'a moment in force');
  const s = rig({ kind: 'tvs' });
  s.run(12, { level: 0 });
  assert.equal(s.held.requests, 1);
  s.run(10 * 30, { level: 0 });
  assert.equal(s.held.requests, 1, 'Still keeps the picture it has');
  assert.equal(s.probe.tvShown, FILM.TVS.count);
  for (const x of [g, s]) x.layers.dispose();
});

ok('tvPose: pure, four sets spread over the bank, the bob is 0 at Still', () => {
  const a = new Float32Array(4);
  const b = new Float32Array(4);
  FILM.tvPose(99, 2, 5.5, 1, a);
  FILM.tvPose(99, 2, 5.5, 1, b);
  assert.deepEqual(a, b);
  const c = new Float32Array(4);
  FILM.tvPose(99, 2, 7.1, 0, c);
  FILM.tvPose(99, 2, 9.9, 0, b);
  assert.deepEqual(c, b, 'no bob at Still');
  const heights = new Set();
  for (let i = 0; i < FILM.TVS.count; i++) {
    FILM.tvPose(99, i, 3, 1, a);
    heights.add(a[1].toFixed(2));
    assert.ok(a[1] > 3.5 && a[1] < 15);
  }
  assert.equal(heights.size, FILM.TVS.count);
});

// ---- the layer

for (const tier of ['webgl2', 'webgpu']) {
  ok(`every film kind builds and draws on ${tier}, and the group sheds with the layer`, () => {
    for (const kind of ['bike', 'tower', 'car', 'tvs']) {
      const g = rig({ tier, kind });
      g.run(150);
      assert.ok(g.objects.object.children.length >= 3);
      assert.ok(g.objects.probe().shown.lights > 0 || kind === 'tower', kind);
      g.frame({ budget: { q: 1, grit: false, bloom2: false } });
      assert.equal(g.objects.object.visible, false, `${kind} shed`);
      g.frame();
      assert.equal(g.objects.object.visible, true);
      g.layers.dispose();
    }
  });
}

ok('the same seed gives the same cells, lights and wall', () => {
  const a = rig({ kind: 'tower' });
  const b = rig({ kind: 'tower' });
  a.run(200);
  b.run(200);
  assert.deepEqual(copyCells(a.probe), copyCells(b.probe));
  assert.deepEqual(Array.from(a.out.lights.pos.subarray(0, a.out.lights.n * 4)), Array.from(b.out.lights.pos.subarray(0, b.out.lights.n * 4)));
  const c = rig({ kind: 'bike' });
  const d = rig({ kind: 'bike' });
  c.run(100);
  d.run(100);
  assert.deepEqual(Array.from(c.probe.wallPos), Array.from(d.probe.wallPos));
  for (const x of [a, b, c, d]) x.layers.dispose();
});

ok('an unanswered ask for a copy is dropped (post hidden), never left to land on a later frame, in or out of a drift', () => {
  const g = rig({ kind: 'tvs' });
  g.held.manual = true; // the post chain does not run
  g.run(3);
  assert.equal(g.held.want, true, 'asked');
  const busy = { vj: { level: 1, drift: { on: true }, moment: { kind: null }, hit: { kind: null }, warp: { kind: null }, journey: {} } };
  g.frame(busy);
  assert.equal(g.held.want, false, 'the ask did not survive into a drift frame');
  g.held.manual = false;
  g.run(5, busy);
  assert.equal(g.held.want, false);
  assert.equal(g.held.requests, 0, 'nothing was copied during the drift');
  const h = rig({ kind: 'tvs' });
  h.held.manual = true;
  h.run(3);
  h.plan.force(null);
  h.plan.quiet();
  h.run(3);
  assert.equal(h.held.want, false, 'the TV sets fading out withdraw it too');
  for (const x of [g, h]) x.layers.dispose();
});

ok('a track\'s title shows on the tower alone while a tower is up, and as the marks layer\'s own form otherwise', () => {
  const marksShown = (g) => g.layers.list.find((l) => l.name === 'marks').probe().shown;
  const marksGlyphs = (g) => marksShown(g).glyphs;
  const t = rig({ kind: 'tower' });
  t.run(60);
  t.frame({ events: [{ type: 'vj-title' }], track: TITLE });
  t.run(10);
  assert.equal(t.probe.titleOn, true);
  assert.equal(marksGlyphs(t) + marksShown(t).lights, 0, 'the marks layer\'s title (lights or glyphs) stood down');
  const c = rig({ kind: 'car' });
  c.run(60);
  c.frame({ events: [{ type: 'vj-title' }], track: TITLE });
  c.run(10);
  assert.ok(marksGlyphs(c) > 0 || c.layers.list.find((l) => l.name === 'marks').probe().shown.lights > 0, 'no tower: the marks form shows');
  for (const x of [t, c]) x.layers.dispose();
});

ok('the tower\'s title flag is cleared when the objects layer is switched off, so the marks layer shows the title', () => {
  const t = rig({ kind: 'tower' });
  t.run(60);
  assert.equal(t.layers.ctx.towerTitle, true, 'a tower is up');
  t.layers.setOff(['objects']);
  t.frame({ events: [{ type: 'vj-title' }], track: TITLE });
  t.run(10);
  assert.equal(t.layers.ctx.towerTitle, false, 'the flag went with the layer');
  const marks = t.layers.list.find((l) => l.name === 'marks').probe().shown;
  assert.ok(marks.glyphs + marks.lights > 0, 'the marks layer\'s own title shows');
  t.layers.dispose();
});

ok('the title row is dimmed in the frame the title starts', () => {
  const g = rig({ kind: 'tower' });
  g.run(60);
  g.frame({ events: [{ type: 'vj-title' }], track: TITLE });
  const row = g.probe.tower.titleRow;
  const cols = g.probe.towerCols;
  let on = 0;
  let off = 0;
  for (let p = 0; p < g.probe.towerPanels; p++) {
    if (p < cols * g.probe.towerRows && Math.floor(p / cols) === row) on += g.probe.panels[p * 4 + 1];
    else off += g.probe.panels[p * 4 + 1];
  }
  on /= cols;
  off /= g.probe.towerPanels - cols;
  assert.ok(on < off * 0.6, `title row ${on} others ${off}`);
  g.layers.dispose();
});

ok('the TV materials exist from the first update, drawn with count 0 until a set shows', () => {
  const g = rig({});
  g.frame();
  const tv = g.probe.tv;
  assert.ok(tv.screenMesh && tv.bodyMesh, 'made at the mount, not at the first set');
  assert.equal(tv.screenMesh.count, 0);
  assert.equal(tv.bodyMesh.count, 0);
  assert.equal(g.probe.tvShown, 0);
  g.layers.dispose();
});

for (const tier of ['webgl2', 'webgpu']) {
  ok(`the layer's tables are disposed with it on ${tier} (the two WebGL2 float textures)`, () => {
    const g = rig({ tier, kind: 'tower' });
    g.run(5);
    const tables = g.probe.tables;
    assert.equal(tables.length, 2);
    let disposed = 0;
    for (const tb of tables) if (tb.texture) tb.texture.addEventListener('dispose', () => disposed++);
    g.layers.dispose();
    assert.equal(disposed, tier === 'webgl2' ? 2 : 0);
  });
}

ok('Calm halves the car\'s speed, the road\'s chase and the TV sets\' flicker; Still stops them', () => {
  const run = (kind, level, frames) => {
    const g = rig({ kind });
    g.run(frames, { level });
    const p = g.probe;
    const got = { dist: p.car.dist, chase: p.car.chase, flick: p.tv.flick, blink: p.tv.blink };
    g.layers.dispose();
    return got;
  };
  const full = run('car', 1, 120);
  const calm = run('car', 0.5, 120);
  const still = run('car', 0, 120);
  assert.ok(full.dist > 10 && full.chase > 10, JSON.stringify(full));
  assert.ok(Math.abs(calm.dist / full.dist - 0.5) < 0.05 && Math.abs(calm.chase / full.chase - 0.5) < 0.05, `${calm.dist} ${full.dist}`);
  assert.equal(still.dist, 0);
  assert.equal(still.chase, 0);
  const tf = run('tvs', 1, 120);
  const tc = run('tvs', 0.5, 120);
  assert.ok(tf.flick > 10 && Math.abs(tc.flick / tf.flick - 0.5) < 0.05 && Math.abs(tc.blink / tf.blink - 0.5) < 0.05, `${tc.flick} ${tf.flick}`);
  assert.equal(run('tvs', 0, 120).flick, 0);
});

ok('the car reads at the default camera: wide and tall enough (about 7 units across, 3.5 and over high)', () => {
  const g = rig({ kind: 'car' });
  g.run(120);
  const m = g.plan.anchorOf('car');
  const zc = g.probe.car.zc;
  let xlo = 1e9;
  let xhi = -1e9;
  let ylo = 1e9;
  let yhi = -1e9;
  for (let i = 0; i < g.out.lights.n; i++) {
    const [x, y, z] = [g.out.lights.pos[i * 4], g.out.lights.pos[i * 4 + 1], g.out.lights.pos[i * 4 + 2]];
    if (Math.abs(z - zc) > 1 || Math.abs(x - m.x) > 4) continue;
    xlo = Math.min(xlo, x);
    xhi = Math.max(xhi, x);
    ylo = Math.min(ylo, y);
    yhi = Math.max(yhi, y);
  }
  assert.ok(xhi - xlo > 6, `${xhi - xlo} across`);
  assert.ok(yhi - ylo > 3.5, `${yhi - ylo} high`);
  g.layers.dispose();
});

import { scanModule } from './fixtures/alloc-scan.mjs';
const FILM_SRC = (await import('node:fs')).readFileSync(new URL(`${WEB}layers/objects/film.js`, import.meta.url), 'utf8');

ok('the film module writes no field of the plan\'s anchor', () => {
  assert.ok(!/\bm\.(size|x|y|z|vz|k|born|side|on)\s*=[^=]/.test(FILM_SRC), 'an assignment to a field of the anchor');
});

// the shared scan (fixtures/alloc-scan.mjs): the factory's step functions (not the mount's `build` and `makeTvs`)
// and the helpers they call every step
const HELPERS = ['wallStrip', 'tvPose', 'screenCell', 'streamSpeed', 'levelOf', 'pathX', 'groundAt', 'strip', 'smooth', 'clamp'];
const SKIP = ['build', 'makeTvs'];
export const stepLiterals = (src) => scanModule(src, HELPERS, { skip: SKIP });

ok('nothing is created per step: the step bodies and the helpers they call hold no literal, new, closure, spread or copy', () => {
  assert.deepEqual(stepLiterals(FILM_SRC), []);
  const red = (from, to, what) => {
    assert.ok(FILM_SRC.includes(from), `${what}: the text is there`);
    assert.ok(stepLiterals(FILM_SRC.replace(from, to)).length > 0, `red on ${what}`);
  };
  red('wallStrip(wallOut, wallSpec);', 'wallStrip(wallOut, { zh });', 'an object literal in bikeStep');
  red('function hideRest(show) {', 'function hideRest(show) {\n    const f = () => 1;', 'a closure in hideRest');
  red('  return n;\n}\n\n/** The triangles', '  return { n };\n}\n\n/** The triangles', 'a returned literal in wallStrip');
  red('0.5 + 0.9 * hx(k, panel, 33)', '[0.5][0] + 0.9 * hx(k, panel, 33)', 'an array literal in streamSpeed');
  red('hx(k, i, 71) * TAU;', '[hx(k, i, 71)].map((v) => v)[0] * TAU;', 'a map in tvPose');
  red('frame.vj?.level ?? 1,', 'frame.vj?.level ?? [1][0],', 'a literal after ?? in levelOf');
  red('const f = i / n;', 'const f = `${i}` / n;', 'a template string in strip');
  red('return Math.floor(hx(k, panel * 977 + line, ch + 17) * CHARS.length);', 'return Math.floor(Array.from([hx(k, panel * 977 + line, ch + 17)])[0] * CHARS.length);', 'Array.from in screenCell');
  red('+ WALL.sway * Math.sin(', '+ WALL.sway * ({ a: 1 }).a * Math.sin(', 'a literal in pathX');
});

console.log(`voidgarden-objects-film: ${n} cases${failed ? `, ${failed} FAILED` : ''}`);
if (failed) process.exit(1);
