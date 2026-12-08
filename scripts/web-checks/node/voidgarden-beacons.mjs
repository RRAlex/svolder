// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later
// Node harness for the beacons' range and kinds of the theme Void Garden (themes/voidgarden/layers/
// beacons.js, layers/beacon-kinds.js, the `beacon:<kind>` word in debug.js): ten kinds in all (the
// old six packed as before, four new ones), the whole beam moving over a bigger range than it did
// (base and top, at least 3x the old span over a song), the new kinds' placement, their drives (laser
// fan, strobe, arc apex, spotlight sweep), the forced word. Run: node voidgarden-beacons.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  BEACON, BITS, BEAM, LEGACY_BEAM, STROBE, cellsAt, packInts, packStatic, placeBeacons,
  worldKinds, kindsFor, pillarBeam, obeliskBeam, laserDir, arcApex, spotDir, strobeOn,
  strobeLit, strobeLive, STROBE_LIVE_S, worldOf, needsPlace,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/beacons.js';
import {
  ALL_KINDS, NEW_KINDS, KIND_NAMES, kindOfName, KIND_WORDS, BEACON_KINDS, beaconKindOf,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/beacon-kinds.js';
import { debugOf } from '../../../bins/svolderd/web/themes/voidgarden/debug.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('ok', name); };
const hills = {
  height: (x, z) => 3 + 0.08 * x + 1.5 * Math.sin(z / 6) + 0.8 * Math.cos(x / 5),
  riverX: (z) => 4 * Math.sin(z / 40),
};
const clamp = (v) => Math.min(1, Math.max(0, v));

ok('ten kinds: the old six keep their ids, the four new ones are 6, 8, 9, 10 (7 is the empty slot)', () => {
  assert.deepEqual([...ALL_KINDS], [0, 1, 2, 3, 4, 5, 6, 8, 9, 10]);
  assert.deepEqual([...NEW_KINDS], [6, 8, 9, 10]);
  assert.equal(Object.keys(KIND_NAMES).length, 10);
  for (const id of ALL_KINDS) assert.equal(kindOfName(KIND_NAMES[id]), id);
  assert.equal(kindOfName('nonsense'), null);
  assert.deepEqual(KIND_NAMES[6], 'lasers');
  assert.deepEqual([KIND_NAMES[8], KIND_NAMES[9], KIND_NAMES[10]], ['towers', 'arcs', 'spots']);
});

ok('clusters stand by the flight line where the river is off it (the river\'s walls and wet flag stay on the river)', () => {
  const off = { height: hills.height, riverX: () => 220, flightX: () => 0 };
  for (const seed of [1, 3, 7, 11]) {
    const ms = placeBeacons({ seed, cells: cellsAt(-300), terrain: off, kinds: [0, 1, 2, 3] });
    assert.ok(ms.length > 0);
    for (const m of ms) assert.ok(Math.abs(m.x) < 90, `seed ${seed}: a member at ${m.x} (the flight line is 0, the river 220)`);
  }
  const walls = placeBeacons({ seed: 3, cells: cellsAt(-300), terrain: off, kinds: [4], near: { z: -300, kind: 4 } });
  assert.ok(walls.length > 0 && walls.every((m) => Math.abs(m.x - 220) < 20), 'the river walls line the river');
});

ok('instance data of the old kinds is unchanged: placement and packed arrays match the base digest', () => {
  const h = createHash('sha256');
  for (const kinds of [[3, 5, 0, 2], [1, 4, 2, 3], [0, 1, 2, 3, 4, 5]]) {
    for (const seed of [1, 7, 23, 99]) {
      const ms = placeBeacons({ seed, cells: cellsAt(-300), terrain: hills, kinds });
      h.update(JSON.stringify(ms));
      const p = packStatic(ms, 4);
      h.update(Buffer.from(p.a.buffer));
      h.update(Buffer.from(p.b.buffer));
    }
  }
  assert.equal(h.digest('hex'), 'e79ef60946fab61db97f7db8968c5b27fd884fdc51759ef7f08ae87ca1d27ca2');
});

ok('a new kind packs its id in the low 3 bits plus the high bit; no old field moves; an empty slot is 7', () => {
  assert.equal(BITS.kindHi, 23);
  for (const kind of NEW_KINDS) {
    const m = { kind, lm: 2, wet: 1, w: 0.7, j: 5, n: 9 };
    const p = packInts(m);
    assert.ok(Number.isInteger(p) && p < 2 ** 24, 'exact in a float32');
    const bits = (s, w) => Math.floor(p / 2 ** s) % 2 ** w;
    assert.equal(bits(BITS.kind, 3) + bits(BITS.kindHi, 1) * 8, kind);
    assert.ok(kind !== 7, 'no kind takes the empty id');
    assert.equal(bits(BITS.lm, 2), 2);
    assert.equal(bits(BITS.wet, 1), 1);
    assert.equal(bits(BITS.j, 6), 5);
    assert.equal(bits(BITS.n, 6), 9);
  }
  // as the shader decodes it, an old kind is unchanged (high bit 0)
  for (const kind of [0, 1, 2, 3, 4, 5]) {
    assert.equal(packInts({ kind, lm: 0, wet: 0, w: 0, j: 0, n: 1 }) < 2 ** 23, true);
  }
  const p = packStatic([], 2);
  assert.equal(p.b[0], 7);
});

ok('every new kind places members on the terrain, deterministically, within the pool and with its look', () => {
  for (const kind of NEW_KINDS) {
    let any = 0;
    for (const seed of [1, 2, 3, 7, 23]) {
      const args = { seed, cells: cellsAt(-300), terrain: hills, kinds: [kind], near: { z: -300, kind } };
      const a = placeBeacons(args);
      assert.deepEqual(a, placeBeacons(args));
      assert.ok(a.length <= BEACON.members);
      for (const m of a) {
        assert.equal(m.kind, kind);
        assert.equal(m.y, Math.max(hills.height(m.x, m.z), 0));
        assert.ok(m.j < m.n);
        assert.ok(m.shape >= 0);
      }
      any += a.length;
    }
    assert.ok(any > 10, `kind ${kind} stands somewhere (${any})`);
  }
  const arcs = placeBeacons({ seed: 3, cells: cellsAt(-300), terrain: hills, kinds: [9], near: { z: -300, kind: 9 } });
  for (const m of arcs) assert.ok(m.h >= 14 && m.h <= 32, `an arc spans ${m.h}`);
  const towers = placeBeacons({
    seed: 3, cells: cellsAt(-300), terrain: hills, kinds: [8], near: { z: -300, kind: 8 },
  });
  for (const m of towers) assert.ok(m.h >= 9, `a tower stands ${m.h}`);
});

ok('a world draws four of the ten kinds: world 0 is the sculpted four; the new kinds come in other worlds', () => {
  assert.deepEqual(worldKinds(5, 0), [3, 5, 0, 2]);
  const seen = new Set();
  for (let seed = 1; seed <= 60; seed++) {
    for (const world of [1, 2, 3]) {
      const ks = worldKinds(seed, world);
      assert.equal(ks.length, 4);
      assert.equal(new Set(ks).size, 4);
      for (const k of ks) { assert.ok(ALL_KINDS.includes(k)); seen.add(k); }
      assert.deepEqual(ks, worldKinds(seed, world));
    }
  }
  for (const k of ALL_KINDS) assert.ok(seen.has(k), `kind ${k} is drawn`);
});

/** A song: 300 s of energy, kick, mid and surge, 20 samples a second (calm intro, builds, drops). */
function song() {
  const out = [];
  for (let i = 0; i < 6000; i++) {
    const t = i / 20;
    const sec = t < 40 ? 'intro' : (Math.floor(t / 30) % 2 ? 'drop' : 'build');
    const E = sec === 'intro' ? 0.12 : sec === 'build' ? 0.5 + 0.2 * Math.sin(t / 3) : 0.95;
    const kick = sec === 'intro' ? 0.05 : (i % 10 < 3 ? 1 : 0.15);
    const mid = sec === 'drop' ? 0.9 : sec === 'build' ? 0.45 + 0.4 * Math.sin(t / 7) : 0.08;
    out.push({ t, E, on: kick, mid: clamp(mid), F: i % 200 === 0 ? 0.6 : 0, wob: 0.5 + 0.5 * Math.sin(t * 0.4) });
  }
  return out;
}
const spanOf = (xs) => Math.max(...xs) - Math.min(...xs);

ok('the pillars\' beam spans at least 3x the old base-to-top range over a song, and its base moves', () => {
  const s = song();
  const was = s.map((d) => LEGACY_BEAM.pillar(d.on));
  const now = s.map((d) => pillarBeam(d));
  const lens = now.map((b) => b.y1 - b.y0);
  assert.ok(spanOf(lens) >= 3 * spanOf(was), `${spanOf(lens)} against ${spanOf(was)}`);
  assert.ok(Math.max(...lens) / Math.min(...lens) >= 3 * (Math.max(...was) / Math.min(...was)) * 0.9);
  const bases = now.map((b) => b.y0);
  assert.ok(spanOf(bases) >= 25, `the base itself moves over ${spanOf(bases)} units`);
  for (const b of now) assert.ok(b.y1 > b.y0 && b.y0 >= 0);
  // the top comes down as well as up: it is not only the top that moves
  const tops = now.map((b) => b.y1);
  assert.ok(Math.min(...tops) < 60 && Math.max(...tops) > 200, `${Math.min(...tops)}..${Math.max(...tops)}`);
  assert.equal(BEAM.pillar.max > BEAM.pillar.min, true);
});

ok('the obelisks\' beam spans at least 3x the old range over a song, base and top', () => {
  const s = song();
  const was = s.map((d) => LEGACY_BEAM.obelisk(d.mid));
  const now = s.map((d) => obeliskBeam({ sw: d.mid, E: d.E }));
  const lens = now.map((b) => b.y1 - b.y0);
  assert.ok(spanOf(lens) >= 3 * spanOf(was), `${spanOf(lens)} against ${spanOf(was)}`);
  assert.ok(spanOf(now.map((b) => b.y0)) > 5);
});

ok('the beam drives are monotone in the music: louder is never shorter', () => {
  let last = -1;
  for (let E = 0; E <= 1.0001; E += 0.05) {
    const b = pillarBeam({ on: 0, E, F: 0, wob: 0.5 });
    assert.ok(b.y1 - b.y0 >= last);
    last = b.y1 - b.y0;
  }
  last = -1;
  for (let on = 0; on <= 1.0001; on += 0.05) {
    const b = pillarBeam({ on, E: 0.4, F: 0, wob: 0.5 });
    assert.ok(b.y1 - b.y0 >= last);
    last = b.y1 - b.y0;
  }
});

ok('crowd lasers sweep the fan across the crowd and drop low in quiet music, rising on the kick', () => {
  const s = song();
  const els = [];
  const yaws = [];
  for (const d of s) {
    const l = laserDir({ t: d.t, E: d.E, on: d.on, j: 2, ph: 1.1, rot: 0.4, side: 1 });
    els.push(l.el);
    yaws.push(l.yaw);
    assert.ok(Math.abs(Math.hypot(...l.dir) - 1) < 1e-9);
    assert.ok(l.len > 0);
  }
  assert.ok(Math.min(...els) < 0.15, `low: ${Math.min(...els)}`);
  assert.ok(Math.max(...els) > 0.8, `high: ${Math.max(...els)}`);
  assert.ok(spanOf(yaws) > 1.4, `the fan sweeps ${spanOf(yaws)} rad`);
  const a = laserDir({ t: 5, E: 0.5, on: 0, j: 0, ph: 0, rot: 0, side: 1 });
  const b = laserDir({ t: 5, E: 0.5, on: 0, j: 0, ph: 0, rot: 0, side: -1 });
  assert.notEqual(a.yaw, b.yaw, 'the second laser of a member sweeps the other way');
});

ok('strobing towers flash on a 16th grid with a short duty', () => {
  assert.equal(STROBE.rate, 4);
  assert.ok(STROBE.duty <= 0.3);
  let on = 0;
  let steps = 0;
  for (let beat = 0; beat < 64; beat += 1 / 1000) {
    steps++;
    if (strobeOn(beat, 0, 0)) on++;
  }
  near(on / steps, STROBE.duty, 0.02);
  let edges = 0;
  let was = false;
  for (let beat = 0; beat < 8; beat += 1 / 256) {
    const v = strobeOn(beat, 1, 2);
    if (v && !was) edges++;
    was = v;
  }
  assert.equal(edges, 8 * STROBE.rate, 'a flash per 16th');
});

function near(got, want, eps) { assert.ok(Math.abs(got - want) <= eps, `${got} is not within ${eps} of ${want}`); }

ok('arcs rise and fall with the music: the apex covers a 5x range of heights', () => {
  const s = song();
  const apexes = s.map((d) => arcApex(24, { E: d.E, on: d.on, F: d.F }));
  assert.ok(Math.max(...apexes) / Math.min(...apexes) >= 5, `${Math.min(...apexes)}..${Math.max(...apexes)}`);
  assert.ok(Math.min(...apexes) > 3);
  assert.ok(arcApex(30, { E: 0.5, on: 0.5, F: 0 }) > arcApex(14, { E: 0.5, on: 0.5, F: 0 }));
});

ok('spotlights wander the sky: elevation and bearing both cover a wide range, the pair crossing', () => {
  const els = [];
  const yaws = [];
  for (let t = 0; t < 600; t += 0.25) {
    const d = spotDir({ t, E: 0.6, ph: 2, slot: 0 });
    els.push(d.el);
    yaws.push(d.yaw);
    assert.ok(Math.abs(Math.hypot(...d.dir) - 1) < 1e-9);
  }
  assert.ok(spanOf(els) > 0.7, `elevation ${spanOf(els)}`);
  assert.ok(spanOf(yaws) > 4, `bearing ${spanOf(yaws)}`);
  const a = spotDir({ t: 10, E: 0.6, ph: 2, slot: 0 });
  const b = spotDir({ t: 10, E: 0.6, ph: 2, slot: 1 });
  assert.notDeepEqual(a.dir, b.dir);
});

ok('the beacon: word forces a kind; unknown kinds are unknown words', () => {
  for (const id of ALL_KINDS) {
    const d = debugOf(`?vg-debug=beacon:${KIND_NAMES[id]}`);
    assert.equal(d.beacon, KIND_NAMES[id]);
    assert.deepEqual(d.unknown, []);
    assert.deepEqual(kindsFor(d.beacon, 7, 1), [id]);
  }
  assert.deepEqual(debugOf('?vg-debug=beacon:nope').unknown, ['beacon:nope']);
  assert.equal(debugOf('?vg-debug=nosky').beacon, null);
  assert.deepEqual(kindsFor(null, 7, 1), worldKinds(7, 1));
});

ok('beacon-kinds exports BEACON_KINDS and beaconKindOf (-1 for an unknown name)', () => {
  assert.deepEqual([...BEACON_KINDS], [...KIND_WORDS]);
  assert.equal(BEACON_KINDS.length, 10);
  for (const id of ALL_KINDS) assert.equal(beaconKindOf(KIND_NAMES[id]), id);
  assert.equal(beaconKindOf('towers'), 8);
  assert.equal(beaconKindOf('nope'), -1);
});

ok('the live scene places the world on show: a world change re-places, a still is world 0', () => {
  assert.equal(worldOf({}), 0);
  assert.equal(worldOf({ director: {} }), 0);
  assert.equal(worldOf({ director: { world: 3 } }), 3);
  const placed = { seed: 7, first: 4, terrain: hills, world: 0 };
  const now = { seed: 7, first: 4, terrain: hills, world: 0 };
  assert.equal(needsPlace(placed, now), false);
  assert.equal(needsPlace(placed, { ...now, world: 2 }), true);
  assert.equal(needsPlace(placed, { ...now, seed: 8 }), true);
  // the kinds follow the world: some world of the seed draws the new kinds, never only world 0's four
  const seen = new Set();
  for (let w = 0; w < 12; w++) for (const k of kindsFor(null, 7, w)) seen.add(k);
  for (const k of NEW_KINDS) assert.ok(seen.has(k), `kind ${k} shows in some world`);
  assert.notDeepEqual(kindsFor(null, 7, 1), kindsFor(null, 7, 0));
});

ok('calm towers hold a steady level (no 8 Hz blink); full ones strobe', () => {
  const calm = new Set();
  const full = new Set();
  for (let beat = 0; beat < 8; beat += 1 / 64) {
    calm.add(strobeLit(beat, 1, 2, 0.2));
    full.add(strobeLit(beat, 1, 2, 1));
  }
  assert.equal(calm.size, 1);
  assert.equal([...calm][0], STROBE.duty);
  assert.deepEqual([...full].sort(), [0, 1]);
});

ok('the strobe follows the beat events: paused, muted or silent (no beat events) the towers hold a steady level', () => {
  const st = { since: STROBE_LIVE_S };
  assert.equal(strobeLive(st, 1 / 60, []), false, 'no event yet: not live');
  assert.equal(strobeLive(st, 1 / 60, [{ type: 'kick' }, { type: 'beat', beat: 1 }]), true);
  let live = true;
  // the free-running clock keeps going but no beat event comes: 2 s later the strobe is off
  for (let i = 0; i < 120; i++) live = strobeLive(st, 1 / 60, []);
  assert.equal(live, false, 'silence, pause and mute stop the strobe');
  const lit = new Set();
  for (let beat = 0; beat < 8; beat += 1 / 64) lit.add(strobeLit(beat, 1, 2, 1, live));
  assert.deepEqual([...lit], [STROBE.duty], 'a steady level, no blink');
  const full = new Set();
  for (let beat = 0; beat < 8; beat += 1 / 64) full.add(strobeLit(beat, 1, 2, 1, true));
  assert.deepEqual([...full].sort(), [0, 1]);
  // a beat per second at 60 bpm keeps it live
  const s2 = { since: STROBE_LIVE_S };
  let always = true;
  for (let i = 0; i < 300; i++) always = strobeLive(s2, 1 / 60, i % 60 === 0 ? [{ type: 'beat' }] : []) && always;
  assert.equal(always, true);
  // both tower shaders gate on it, and the layer feeds it from the frame's events, not from director.beat
  const code = readFileSync(new URL('../../../bins/svolderd/web/themes/voidgarden/layers/beacons.js', import.meta.url), 'utf8');
  assert.equal((code.match(/bu\.lv\.lessThan\(0\.5\)/g) ?? []).length, 2, 'the lamp and the beam gate on the live uniform');
  assert.match(code, /bu\.lv\.value = strobeLive\(strobe, dt, events\)/);
});

ok('crowd lasers are centred on the flight line: the fan aims ahead toward the river, not a random bearing', () => {
  const ms = [];
  for (const seed of [1, 3, 7, 11, 23]) {
    for (const z of [-300, -900]) {
      ms.push(...placeBeacons({ seed, cells: cellsAt(z), terrain: hills, kinds: [6], near: { z, kind: 6 } }));
    }
  }
  assert.ok(ms.length > 20);
  for (const m of ms) {
    const dx = hills.riverX(m.z - 40) - m.x;
    const want = Math.atan2(-40, dx);
    const d = Math.atan2(Math.sin(m.rot - want), Math.cos(m.rot - want));
    assert.ok(Math.abs(d) < 1e-6, `bearing ${m.rot} vs ${want}`);
    assert.ok(Math.sin(m.rot) < 0, 'it aims ahead (-z)');
  }
});

ok('the beacons code stays pure: no Math.random, Date.now or performance.now', () => {
  for (const f of ['layers/beacons.js', 'layers/beacon-kinds.js']) {
    const text = readFileSync(new URL(`../../../bins/svolderd/web/themes/voidgarden/${f}`, import.meta.url), 'utf8');
    assert.ok(!/Math\.random|Date\.now|performance\.now/.test(text), f);
  }
});

// ------------------------------------------------------------------ the layer under the real layers
// The real layers (layers.js) on a stand-in GPU: the world's build runs after the layers' and sets the
// flight line and the ground (the grid's and the data's squash) on `ctx.terrain`, which the placement reads.
const VG = '../../../bins/svolderd/web/themes/voidgarden/';
const T = await import(`${VG}vendor/three.webgpu.js`);
const S = await import(`${VG}vendor/three.tsl.js`);
const { createLayers } = await import(`${VG}layers.js`);
const { createRig } = await import(`${VG}motion.js`);
const { createDirector } = await import(`${VG}director.js`);
const { Features } = await import(`${VG}features.js`);
const { WORLD_KINDS } = await import(`${VG}worlds/index.js`);
const { createV } = await import(`${VG}vj/state.js`);

const standIn = () => ({
  T, S, tier: 'webgl2',
  caps: { tier: 'webgl2', compute: true, neighbours: false, timestamps: false, maxParticles: 40000 },
  renderer: { compute() {}, getDrawingBufferSize: (v) => v.set(1280, 800) },
  render() {},
});
const beaconsOf = (layers) => layers.list.find((l) => l.name === 'beacons');
/** One frame at `seed` and `t` s as a still makes it (scene-wire.js `frameFor`): the layers built with no kind, a
 * rig from rest stepped 30 a second over the terrain, one update. The members placed and the camera. */
function stillOf(layers, seed, t = 20) {
  const rig = createRig({ seed });
  const director = createDirector();
  director.state.seed = seed;
  const features = new Features().values;
  layers.build(seed);
  for (let i = 0; i < Math.round(t * 30); i++) {
    rig.step(1 / 30, {
      motion: 'full', features, cues: {}, director: director.state, events: [], aspect: 16 / 9, terrain: layers.ctx.terrain,
    });
  }
  layers.update({
    t, dt: 0, cam: rig.cam, u: { ...rig.u, colRate: 1 }, budget: { q: 1, wfx: true }, palette: null, seed,
    events: [], director: director.state, section: director.state.section, cues: {},
  });
  return { members: JSON.stringify(beaconsOf(layers).state.members), cam: rig.cam };
}
/** The clusters of `seed` at the camera `cam` on the world on show (its flight line and ground on `ctx.terrain`). */
const onShow = (layers, seed, cam) => {
  const kinds = beaconsOf(layers).state.kinds;
  return JSON.stringify(placeBeacons({
    seed, cells: cellsAt(cam.z), terrain: layers.ctx.terrain, kinds, near: { z: -BEACON.near, kind: kinds[0] },
  }));
};

ok('a still places the beacons on the world on show whatever was built before it (every world kind)', () => {
  for (const kind of WORLD_KINDS) {
    const world = kind === 'ground' ? null : kind;
    const fresh = {};
    for (const seed of [5, 7]) {
      const layers = createLayers(standIn(), { seed, world });
      fresh[seed] = stillOf(layers, seed).members;
      layers.dispose();
    }
    const layers = createLayers(standIn(), { seed: 1, world });
    const hidden = layers.hiddenByWorld.includes('beacons');
    for (const seed of [5, 7, 7, 5]) {
      const got = stillOf(layers, seed);
      assert.equal(got.members, fresh[seed], `${kind}: seed ${seed}'s still equals a fresh one's`);
      // a world that hides the beacons does not update them: none is placed
      if (!hidden) assert.equal(got.members, onShow(layers, seed, got.cam), `${kind}: seed ${seed} on the world's flight line and ground`);
    }
    layers.dispose();
  }
});

ok('the live scene places the beacons on the new world\'s line, and a new track that keeps the set\'s world 0 follows it (a new track out of the grid)', () => {
  const layers = createLayers(standIn(), { seed: 3, kind: 'grid' });
  const rig = createRig({ seed: 3 });
  const director = createDirector();
  director.state.seed = 3;
  const features = new Features().values;
  const frame = (seed) => ({
    t: 10, dt: 1 / 30, cam: rig.cam, u: { ...rig.u }, budget: { q: 1, wfx: true }, palette: null, seed,
    events: [], director: director.state, section: director.state.section, cues: {},
  });
  for (let i = 0; i < 300; i++) {
    rig.step(1 / 30, {
      motion: 'full', features, cues: {}, director: director.state, events: [], aspect: 16 / 9, terrain: layers.ctx.terrain,
    });
  }
  layers.update(frame(3));
  assert.equal(JSON.stringify(beaconsOf(layers).state.members), onShow(layers, 3, rig.cam), 'the grid\'s flight line and ground');
  const gridLine = onShow(layers, 4, rig.cam);
  // a new track: its first world is the ground, world 0 of its set as the grid's was; the flight goes on in the same cell
  director.state.seed = 4;
  layers.build(4, 'ground');
  layers.update(frame(4));
  const ground = onShow(layers, 4, rig.cam);
  assert.notEqual(ground, gridLine, 'the two worlds place seed 4 apart (the case can tell them)');
  assert.equal(JSON.stringify(beaconsOf(layers).state.members), ground, 'the ground\'s flight line, not the grid\'s');
  layers.dispose();
});

ok('the beacons stand on the ground as a dissolve into the grid and a glyph rise into the data ease it, at every step to the end', () => {
  for (const [kind, journey] of [['grid', 'dissolve'], ['data', 'glyph-rise']]) {
    const layers = createLayers(standIn(), { seed: 4, kind });
    const rig = createRig({ seed: 4 });
    const director = createDirector();
    director.state.seed = 4;
    const features = new Features().values;
    for (let i = 0; i < 300; i++) {
      rig.step(1 / 30, {
        motion: 'full', features, cues: {}, director: director.state, events: [], aspect: 16 / 9, terrain: layers.ctx.terrain,
      });
    }
    const V = createV();
    let worst = 0;
    let before = null;
    for (let k = 0.5; k < 1.0001; k += 0.01) {
      Object.assign(V.journey, { kind: journey, k, reverse: false });
      layers.update({
        t: 10, dt: 1 / 30, cam: rig.cam, u: { ...rig.u }, budget: { q: 1, wfx: true }, palette: null, seed: 4,
        events: [], director: director.state, section: director.state.section, cues: {}, vj: V,
      });
      const have = beaconsOf(layers).state.members;
      const want = JSON.parse(onShow(layers, 4, rig.cam));
      assert.equal(have.length, want.length, `${kind} k ${k}: the same members`);
      let sum = 0;
      for (let i = 0; i < have.length; i++) sum += Math.abs(have[i].y - want[i].y);
      worst = Math.max(worst, sum / have.length);
      // the places are the settled ground's, so the clusters stay put while the ground eases (a step under a unit sideways), and the heights follow it in fine stairs
      if (before) {
        for (let i = 0; i < have.length; i++) {
          const sideways = Math.hypot(have[i].x - before[i].x, have[i].z - before[i].z);
          assert.ok(sideways < 1, `${kind} k ${k}: member ${i} moved ${sideways} sideways`);
          assert.ok(Math.abs(have[i].y - before[i].y) < 1, `${kind} k ${k}: member ${i} jumped ${have[i].y - before[i].y} high`);
        }
      }
      before = have.map((m) => ({ x: m.x, z: m.z, y: m.y }));
      // the land's own slow drift moves the ground a hair a frame: the end is the ground's own to a fifth of a unit (the data's terraces widen it)
      if (k > 0.999) for (let i = 0; i < have.length; i++) assert.ok(Math.abs(have[i].y - want[i].y) < 0.2, `${kind}: at the journey's end the ground's own ${i} ${have[i].y} ${want[i].y}`);
    }
    // the unflattened ground is 8 to 15 units off the finished one; a step of the ease is far under it
    assert.ok(worst < 1.5, `${kind}: the beacons follow the ground (mean height error ${worst})`);
    layers.dispose();
  }
});

ok('a still after a live world of another kind (the page\'s real order) places the beacons as a fresh still does', () => {
  const fresh = createLayers(standIn(), { seed: 5 });
  const want = stillOf(fresh, 5).members;
  fresh.dispose();
  for (const kind of ['space', 'grid', 'data']) {
    const layers = createLayers(standIn(), { seed: 1 });
    layers.build(1, kind);
    const rig = createRig({ seed: 1 });
    const director = createDirector();
    director.state.seed = 1;
    layers.update({
      t: 1, dt: 1 / 30, cam: rig.cam, u: { ...rig.u }, budget: { q: 1, wfx: true }, palette: null, seed: 1,
      events: [], director: director.state, section: director.state.section, cues: {},
    });
    assert.equal(stillOf(layers, 5).members, want, `a still after a live ${kind} equals a fresh one`);
    layers.dispose();
  }
});

console.log(`${n} cases`);
