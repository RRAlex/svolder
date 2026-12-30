/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the visits Void Garden's city, liquid blobs and melting ground share (themes/voidgarden/layers/city.js,
// liquid.js, melt.js): the real layer list and the camera of the real rig over 200 visits to the ground and the mirror, each
// with a drop in it. No ground melts in a city visit, no cluster is up while the ground is molten, and no drop of a cluster
// is inside a tower. The blobs are forced by their word, the city and the melts are drawn.
// Run: node voidgarden-shared-visits.mjs
import assert from 'node:assert/strict';
import { bareGpu } from './fixtures/bare-gpu.mjs';

// the words are read as the modules load
globalThis.location = { search: '?vg-debug=blobs:on' };
const WEB = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url);
const T = await import(new URL('vendor/three.webgpu.js', WEB).href);
const S = await import(new URL('vendor/three.tsl.js', WEB).href);
const { aimCamera, createLayers } = await import(new URL('layers.js', WEB).href);
const { createRig } = await import(new URL('motion.js', WEB).href);
const { MAST } = await import(new URL('layers/city-plan.js', WEB).href);

const VISITS = 200;
const DT = 1 / 15;
const BPM = 128;
/** The beats of a visit, and the one its drop is on. */
const BEATS = 56;
const DROP = 24;
/** The seconds the director warns of a drop (director.js); every third visit's comes without a warning. */
const WARNS_S = 3.5;

const layers = createLayers(bareGpu(T, S, 'webgpu'), { seed: 0 });
const { ctx } = layers;
const [land, melt, liquid, city] = ['land', 'melt', 'liquid', 'city'].map((name) => layers.list.find((l) => l.name === name));

/** How far the ball `b` is from the walls of the tower `w` (negative: inside; a ball over its mast is clear). */
function gapOf(b, w) {
  if (b.y - b.w > w.base + w.h * MAST) return Infinity;
  const dx = b.x - w.x;
  const dz = b.z - w.z;
  const u = Math.abs(dx * Math.cos(w.turn) - dz * Math.sin(w.turn)) - w.w / 2;
  const v = Math.abs(dx * Math.sin(w.turn) + dz * Math.cos(w.turn)) - w.d / 2;
  return Math.hypot(Math.max(u, 0), Math.max(v, 0)) + Math.min(0, Math.max(u, v)) - b.w;
}

/** The events of the beat `n`: a kick on each, a snare on every second, the drop's section on its own. */
function eventsOf(n) {
  const out = [{ type: 'beat', beat: n, bpm: BPM }, { type: 'kick', amp: 1 }];
  if (n % 2) out.push({ type: 'snare', amp: 1 });
  if (n === DROP) out.push({ type: 'section', section: 'drop' });
  return out;
}

const seen = {
  cities: 0, melts: 0, risings: 0, inCity: 0, cutShort: 0, gaveWay: 0, nearest: Infinity,
};
const NONE = [];
let t = 0;
let beats = 0; // of the track: the visits go on from one another
for (let visit = 1; visit <= VISITS; visit++) {
  const kind = visit % 4 === 0 ? 'mirror' : 'ground';
  layers.build(visit, kind);
  if (ctx.city) seen.cities++;
  const rig = createRig({ seed: visit });
  const director = {
    seed: visit, beat: beats, bpm: BPM, section: 'build', pending: null, groove: { energy: visit % 5 ? 0.9 : 0.5 },
  };
  for (let at = 0; at < BEATS; at += (DT * BPM) / 60) {
    t += DT;
    const due = Math.floor(at + (DT * BPM) / 60);
    const events = due > Math.floor(at) ? eventsOf(due) : NONE;
    director.beat = beats + at + (DT * BPM) / 60;
    if (due >= DROP) director.section = 'drop';
    director.pending = visit % 3 && due < DROP && ((DROP - at) * 60) / BPM < WARNS_S ? 'drop' : null;
    const loud = due < DROP ? 0.4 : 0.8;
    rig.step(DT, { motion: 'full', features: { loud, bass: loud }, cues: {}, director, events, aspect: 16 / 9, terrain: ctx.terrain });
    aimCamera(ctx.camera, rig.cam);
    ctx.u.bass.value = loud;
    const frame = {
      t, dt: DT, cam: rig.cam, camera: ctx.camera, caps: ctx.caps, u: { ...rig.u, light: 1, loud, bass: loud }, events, director,
      section: director.section, cues: {}, looping: true, seed: visit, live: { silent: false },
      budget: { wfx: true, vjfx: true, water: 1, rings: 1 },
    };
    const was = { age: ctx.liquid.age, molten: ctx.melt.lifting };
    for (const layer of [land, melt, liquid, city]) layer.update(frame);
    // the passes' compiles settle
    for (let k = 0; k < 4; k++) await null;
    const { age, count } = ctx.liquid;
    const where = `visit ${visit} (${kind}) at beat ${at.toFixed(1)}`;
    if (ctx.melt.lifting) {
      if (!was.molten) seen.melts++;
      assert.notEqual(ctx.city, true, `${where}: the ground melts in a city`);
      assert.ok(age < 0 && count === 0, `${where}: a cluster ${age.toFixed(1)} s old over molten ground`);
    }
    if (age >= 0 && was.age < 0) {
      seen.risings++;
      if (ctx.city) seen.inCity++;
    }
    if (age < 0 && was.age >= 0 && ctx.melt.coming) seen.gaveWay++;
    if (age < 0 && was.age >= 0 && was.age < 15 && ctx.city) seen.cutShort++;
    if (!ctx.city || count === 0) continue;
    for (const w of city.towers()) {
      for (const b of ctx.liquid.uniforms.balls.array) {
        if (b.y < -900) continue;
        const gap = gapOf(b, w);
        assert.ok(gap > 0, `${where}: a drop of the cluster ${(-gap).toFixed(1)} units inside a tower`);
        seen.nearest = Math.min(seen.nearest, gap);
      }
    }
  }
  beats += BEATS;
}
console.log('   ', JSON.stringify(seen));
// the three did meet
assert.ok(seen.cities >= 20 && seen.melts >= 20 && seen.risings >= 65, 'every one of them showed');
assert.ok(seen.inCity >= 10, `risings between towers: ${seen.inCity}`);
// a rising between towers picks a path it can fly to its end, unless the flight speeds up on the way: about one in seven
assert.ok(seen.cutShort <= seen.inCity * 0.2, `risings a tower cut short: ${seen.cutShort} of ${seen.inCity}`);
assert.ok(seen.gaveWay >= 10, `clusters that went under for a melt: ${seen.gaveWay}`);
assert.ok(seen.nearest < 5, `towers near a cluster: ${seen.nearest}`);
console.log('ok 200 visits: no melt in a city, no cluster on molten ground, none through a tower');
