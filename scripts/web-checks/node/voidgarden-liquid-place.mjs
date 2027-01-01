/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for where Void Garden's liquid blobs rise (themes/voidgarden/layers/liquid.js): the real land, the real
// centre piece and the camera of the real rig over visits to the ground, the blobs forced by their word. A rising keeps
// off the centre piece on screen but for moments, stays in the picture, is cut by a bank for moments only, lasts long
// enough to be seen, and enough visits have one, in a drop too; a forced still does the same.
// Run: node voidgarden-liquid-place.mjs
import assert from 'node:assert/strict';
import { bareGpu } from './fixtures/bare-gpu.mjs';

// the word is read as the modules load
globalThis.location = { search: '?vg-debug=blobs:on' };
const WEB = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url);
const T = await import(new URL('vendor/three.webgpu.js', WEB).href);
const S = await import(new URL('vendor/three.tsl.js', WEB).href);
const { aimCamera, createLayers } = await import(new URL('layers.js', WEB).href);
const { createRig } = await import(new URL('motion.js', WEB).href);
const { createDirector } = await import(new URL('director.js', WEB).href);
const { formOf } = await import(new URL('layers/land.js', WEB).href);
const { Features } = await import(new URL('features.js', WEB).href);

/** The visits flown, and the ones of them the frame and the centre piece are held on. */
const VISITS = 70;
const FIRST = 20;
/** Of those visits, how many had a rising with the place picked beside the centre piece alone: three fifths of it stay
 * (a camera on its way over to another shot leaves fewer places in the picture). */
const ROSE_BEFORE = 22;
/** A rising is seen when it lasts this long, seconds: half the life of one in a rush (9.4 s). */
const LEAST_S = 5;
/** The shares of the pictures of a cluster in which a bank may cut it (a rush passes several times the banks of a slow
 * flight) and in which it may touch the centre piece, and of the risings that may give way before they were seen. */
const CUT = 0.06;
const MEETS = 0.03;
const SHORT = 0.2;
/** The river visits flown through a drop, where the flight is fast, and how many of them must have a rising. */
const RUSH_VISITS = 40;
const RUSH_ROSE = 22;
/** In a drop the camera passes the banks and the centre piece faster: the shares of a cluster's pictures in which they
 * may touch it. */
const RUSH_CUT = 0.1;
const RUSH_MEETS = 0.012;
const DT = 1 / 15;
const BPM = 128;
const BEATS = 56;

const layers = createLayers(bareGpu(T, S, 'webgpu'), { seed: 0 });
const { ctx } = layers;
const used = ['land', 'melt', 'hero', 'liquid', 'city'].map((name) => layers.list.find((l) => l.name === name));
const v = new T.Vector3();

/** What the picture shows of the cluster: whether a drop meets the centre piece's body, its core is outside the frame, or
 * a drop or the core is deep in a bank. */
function look(camera) {
  const e = camera.projectionMatrix.elements;
  const aspect = e[5] / e[0];
  const balls = ctx.liquid.uniforms.balls.array;
  const hero = ctx.hero?.at;
  let meets = false;
  if (hero?.size > 0.01) {
    const d = v.set(hero.x, hero.y, hero.z).distanceTo(camera.position);
    v.project(camera);
    const [hx, hy, r] = [v.x, v.y, (hero.size * e[5]) / d];
    for (const b of balls) {
      if (b.y <= 0) continue;
      const far = v.set(b.x, b.y, b.z).distanceTo(camera.position);
      v.project(camera);
      if (v.z < 1 && Math.hypot((v.x - hx) * aspect, v.y - hy) < r + (b.w * e[5]) / far) meets = true;
    }
  }
  v.set(balls[0].x, balls[0].y, balls[0].z).project(camera);
  const out = v.z >= 1 || Math.abs(v.x) > 1 || Math.abs(v.y) > 1;
  // the neck and the drip (1 to 4) stand in the river
  const cut = balls.some((b, i) => (i === 0 || i >= 5) && b.y > 0.5 && b.w > 0.3
    && ctx.land.mirror.height(b.x, b.z) > Math.max(0, b.y - b.w * 0.6));
  return { meets, out, cut };
}

async function visit(seed, section = 'build') {
  layers.build(seed, 'ground');
  const rig = createRig({ seed });
  const groove = { kick: 0, snare: 0, hat: 0, energy: 0.9, bar: 0, down: 0 };
  const director = { seed, beat: 0, bpm: BPM, section, pending: null, groove };
  const seen = {
    rose: false, meets: 0, out: 0, cut: 0, frames: 0, whole: 0, short: [],
  };
  let t = 0;
  let from = null; // the second the rising on show began at
  for (let at = 0; at < BEATS; at += (DT * BPM) / 60) {
    t += DT;
    const due = Math.floor(at + (DT * BPM) / 60);
    const events = due > Math.floor(at)
      ? [{ type: 'beat', beat: due, bpm: BPM }, { type: 'kick', amp: 1 }, ...(due % 2 ? [{ type: 'snare', amp: 1 }] : [])] : [];
    director.beat = at;
    const loud = 0.6;
    rig.step(DT, { motion: 'full', features: { loud, bass: loud }, cues: {}, director, events, aspect: 16 / 9, terrain: ctx.terrain });
    aimCamera(ctx.camera, rig.cam);
    ctx.u.bass.value = loud;
    const frame = {
      t, dt: DT, cam: rig.cam, camera: ctx.camera, caps: ctx.caps, u: { ...rig.u, light: 1, loud, bass: loud }, events, director,
      section: director.section, cues: {}, looping: true, seed, live: { silent: false },
      budget: { wfx: true, vjfx: true, water: 1, rings: 1 },
    };
    for (const layer of used) layer.update(frame);
    // the passes' compiles settle
    for (let k = 0; k < 4; k++) await null;
    const { age, count } = ctx.liquid;
    if (age >= 0) from ??= t;
    else if (from !== null) {
      if (t - from < LEAST_S) seen.short.push(+(t - from).toFixed(1));
      else seen.whole++;
      from = null;
    }
    // while the body is out of the water
    if (age < 1.5 || age > 14 || count === 0) continue;
    seen.rose = true;
    // (in a drop a centre piece may be changing its size)
    assert.ok(section !== 'build' || ctx.hero.at.size > 1, `the centre piece is there: ${ctx.hero.at.size}`);
    seen.frames++;
    const now = look(ctx.camera);
    for (const k of ['meets', 'out', 'cut']) if (now[k]) seen[k]++;
  }
  if (from !== null && t - from >= LEAST_S) seen.whole++;
  return seen;
}

/** A still of `seed` at `t` seconds, as scene-wire.js makes one. */
function still(seed, t) {
  const probe = createRig({ seed });
  const director = createDirector();
  director.state.seed = seed;
  const values = new Features().values;
  layers.build(seed);
  for (let i = 0; i < Math.round(t * 30); i++) {
    probe.step(1 / 30, {
      motion: 'full', features: values, cues: {}, director: director.state, events: [], aspect: 16 / 9, terrain: ctx.terrain,
    });
  }
  aimCamera(ctx.camera, probe.cam);
  const frame = {
    t, dt: 0, whole: true, cam: probe.cam, camera: ctx.camera, caps: ctx.caps, u: { ...probe.u, colRate: 1 }, seed, events: [],
    budget: { wfx: true, vjfx: true, water: 1, rings: 1 }, director: director.state, section: director.state.section, cues: {},
  };
  for (const layer of used) layer.update(frame);
  return ctx.liquid.age >= 0 && ctx.liquid.count > 0 ? look(ctx.camera) : null;
}

const risings = [];
for (let seed = 1; seed <= VISITS; seed++) {
  const seen = await visit(seed);
  if (seen.rose) risings.push({ seed, ...seen });
}
const first = risings.slice(0, FIRST);
const list = (of, key) => of.filter((r) => r[key] > 0).map((r) => r.seed);
const whole = risings.reduce((sum, r) => sum + r.whole, 0);
const short = risings.flatMap((r) => r.short);
const cut = risings.reduce((sum, r) => sum + r.cut, 0);
const pictures = risings.reduce((sum, r) => sum + r.frames, 0);
console.log('   ', JSON.stringify({
  rose: risings.length, meets: list(first, 'meets'), out: list(first, 'out'), cut: list(risings, 'cut'), cutPictures: cut, pictures, whole, short,
}));
assert.ok(risings.length >= Math.ceil(ROSE_BEFORE * 0.6), `visits with a rising: ${risings.length}`);
assert.deepEqual(list(first, 'out'), [], 'a cluster leaves the picture');
assert.ok(cut <= pictures * CUT, `pictures in which a bank cuts a cluster: ${cut} of ${pictures}, in the visits ${list(risings, 'cut')}`);
const meets = risings.reduce((sum, r) => sum + r.meets, 0);
const crossed = `pictures in which a cluster crosses the centre piece: ${meets} of ${pictures}`;
assert.ok(meets <= pictures * MEETS, `${crossed}, in the visits ${list(risings, 'meets')}`);
assert.ok(short.length <= (whole + short.length) * SHORT, `risings that end within ${LEAST_S} s: ${short} beside ${whole} longer ones`);
console.log(`ok ${VISITS} visits: risings beside the centre piece, in the picture, off the banks, long enough to be seen`);

const rush = [];
let cruised = 0;
for (let seed = 1; cruised < RUSH_VISITS; seed++) {
  if (!['follow', 'lake'].includes(formOf(seed).name)) continue;
  cruised++;
  const seen = await visit(seed, 'drop');
  if (seen.rose) rush.push({ seed, ...seen });
}
const total = (key) => rush.reduce((sum, r) => sum + r[key], 0);
const sums = { meetPictures: total('meets'), out: total('out'), cutPictures: total('cut'), pictures: total('frames') };
console.log('   ', JSON.stringify({ rose: rush.length, ...sums }));
assert.ok(rush.length >= RUSH_ROSE, `river visits with a rising in a drop: ${rush.length} of ${RUSH_VISITS}`);
assert.equal(total('out'), 0, 'in a drop a cluster leaves the picture');
const of = (key) => `${total(key)} of ${total('frames')}`;
assert.ok(total('cut') <= total('frames') * RUSH_CUT, `in a drop a bank cuts a cluster: ${of('cut')}`);
assert.ok(total('meets') <= total('frames') * RUSH_MEETS, `in a drop a cluster meets the centre piece: ${of('meets')}`);
console.log(`ok ${RUSH_VISITS} river visits in a drop: a rising in most`);

const stills = [2, 4, 5, 11, 13, 19, 22, 30, 36, 38, 48, 53, 57].map((seed) => [seed, still(seed, 17.5)]);
const wrong = stills.filter(([, s]) => s && (s.meets || s.out || s.cut)).map(([seed, s]) => `${seed}:${JSON.stringify(s)}`);
assert.deepEqual(wrong, [], 'forced stills');
assert.ok(stills.filter(([, s]) => s).length >= 6, 'stills still show a cluster');
console.log('ok forced stills: beside the centre piece, in the picture, off the banks');
