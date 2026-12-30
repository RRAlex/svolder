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
  strobeLit, strobeLive, STROBE_LIVE_S, worldOf, needsPlace, CRYSTAL, GROW, GLINT, HALO, CLIMB, crystalFormOf, growthOf, glintStep,
  chimneyLamps, chimneyTheta, climbLevel, chimneyTopOf, SPARK_VIEW, hazeOf, haloHalf, skyOpen, beamPlace,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/beacons.js';
import { crystalSource } from '../../../bins/svolderd/web/themes/voidgarden/crystals.js';
import {
  ALL_KINDS, NEW_KINDS, KIND_NAMES, kindOfName, KIND_WORDS, BEACON_KINDS, beaconKindOf, CRYSTAL_FORMS, CHIMNEY_FORMS, airReading,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/beacon-kinds.js';
import { debugOf } from '../../../bins/svolderd/web/themes/voidgarden/debug.js';
import { bareGpu } from './fixtures/bare-gpu.mjs';
import { cases, n } from './tally.mjs';

const { ok } = cases(process.argv[2]);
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

ok('instance data of the kinds the crystal and chimney work leaves alone (stones, obelisks, lighthouse, runway) is unchanged: placement and packed arrays match the base digest', () => {
  const h = createHash('sha256');
  for (const kinds of [[3, 5, 0, 2], [1, 4, 2, 3], [0, 1, 2, 3, 4, 5]]) {
    for (const seed of [1, 7, 23, 99]) {
      // the pillars (0) and masts (1) are new; the other kinds' members are the base's, bar the crystal form field
      const ms = placeBeacons({ seed, cells: cellsAt(-300), terrain: hills, kinds }).filter((m) => m.kind !== 0 && m.kind !== 1).map(({ cf, stone, ...m }) => m);
      h.update(JSON.stringify(ms));
      const p = packStatic(ms, 4);
      h.update(Buffer.from(p.a.buffer));
      h.update(Buffer.from(p.b.buffer));
    }
  }
  assert.equal(h.digest('hex'), '7ba2397c21c9a2716a625a153bff5fab6621c6e999cfa1ff494e1729d7e01f10');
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
  assert.match(code, /const flashAt = \(f\) => \[\s+select\(bu\.am\.lessThan\(1\)\.or\(bu\.lv\.lessThan\(0\.5\)\)/, 'the flash gates on the live uniform');
  assert.equal((code.match(/= flashAt\(f\);/g) ?? []).length, 2, 'the lamp and the beam take it from there');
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

const standIn = () => bareGpu(T, S, 'webgl2');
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
    seed, cells: cellsAt(cam.z), terrain: layers.ctx.terrain, kinds, near: { z: -BEACON.near, kind: kinds[0] }, open: skyOpen(layers.ctx.world?.kind), stone: crystalSource(seed, layers.ctx.world?.kind ?? 'ground', kinds.includes(0)) !== 'beacons',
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

ok('the beams\' air is this frame\'s, not the last one\'s: a repeat of a still reads the same air as the first (the air\'s layer updates after the beacons\')', () => {
  const layers = createLayers(standIn(), { seed: 7 });
  const bl = beaconsOf(layers);
  const air = () => layers.ctx.air.uniforms.density.value * layers.ctx.air.uniforms.level.value;
  const read = [];
  for (let i = 0; i < 3; i++) {
    stillOf(layers, 7);
    read.push([bl.state.air, air()]);
  }
  assert.ok(read[0][1] > 0.001, `the air stands at the still (${read[0][1]})`);
  for (const [seen, now] of read) assert.equal(seen, now, `the beams read the air this update left (${seen} vs ${now})`);
  assert.deepEqual(read[0], read[2], 'the first draw and a repeat read the same air');
  layers.dispose();
});

ok('the crystals bend the frame copy where the budget allows (wfx), the sky\'s colour where it does not: the body wears the glass variant (drawn after the opaque scene) or the plain one, and the swap frees what it let go', () => {
  const layers = createLayers(standIn(), { seed: 5 });
  const bl = beaconsOf(layers);
  const bodies = bl.object.children.find((c) => c.isInstancedMesh && c.material.isMeshBasicNodeMaterial && c.count !== undefined);
  assert.ok(bodies, 'the body mesh');
  const glass = bodies.material;
  assert.equal(glass.transparent, true, 'the glass variant is drawn after the opaque scene, so its frame copy holds what stands behind');
  assert.equal(glass.forceSinglePass, true, 'in one pass: a double-sided transparent material would make a second pipeline at its first draw');
  stillOf(layers, 5);
  const upd = (wfx) => layers.update({ t: 20, dt: 0, cam: { x: 0, y: 5, z: 0, lookX: 0, lookY: 5, lookZ: -40, fov: 55, roll: 0, aspect: 1.6, dist: 1 }, u: { colRate: 1 }, budget: { q: 1, wfx }, palette: null, seed: 5, events: [], director: createDirector().state, section: 'build', cues: {} });
  upd(false);
  const plain = bodies.material;
  assert.notEqual(plain, glass, 'no wfx: the plain variant');
  assert.equal(plain.transparent, false);
  upd(true);
  assert.notEqual(bodies.material, plain, 'wfx back: the glass variant again');
  assert.ok(bodies.material === glass, 'the glass variant is the one kept, not made again (a new material compiles at its first draw)');
  assert.equal(bodies.material.transparent, true);
  upd(false);
  assert.ok(bodies.material === plain, 'and the plain one too');
  layers.dispose();
});

ok('the variant not worn is compiled ahead once, as a visible parked body with no instances: a wfx flip makes no material and no compile', () => {
  const compiles = [];
  const gpu = { ...standIn(), compile: (scene, camera) => { compiles.push({ scene, camera }); return Promise.resolve(); } };
  const layers = createLayers(gpu, { seed: 5 });
  const bl = beaconsOf(layers);
  const bodies = bl.object.children.find((c) => c.isInstancedMesh && c.material.isMeshBasicNodeMaterial && c.count !== undefined);
  const glass = bodies.material;
  stillOf(layers, 5);
  const upd = (wfx) => layers.update({ t: 20, dt: 0, cam: { x: 0, y: 5, z: 0, lookX: 0, lookY: 5, lookZ: -40, fov: 55, roll: 0, aspect: 1.6, dist: 1 }, u: { colRate: 1 }, budget: { q: 1, wfx }, palette: null, seed: 5, events: [], director: createDirector().state, section: 'build', cues: {} });
  upd(true);
  assert.equal(compiles.length, 1, 'one compile ahead');
  const parked = compiles[0].scene.children;
  assert.equal(parked.length, 1);
  assert.equal(compiles[0].scene.name, 'vg-beacons-parked');
  assert.ok(parked[0].isInstancedMesh && parked[0].count === 0, 'no instances');
  assert.equal(parked[0].visible, true, 'visible (a hidden object is not compiled)');
  assert.notEqual(parked[0].material, glass, 'the variant not worn');
  const plain = parked[0].material;
  upd(false);
  upd(true);
  upd(false);
  upd(true);
  assert.equal(compiles.length, 1, 'the flips compile nothing more');
  assert.ok(bodies.material === glass, 'the flips keep the glass variant');
  assert.notEqual(bodies.material, plain);
  layers.dispose();
});

// A beam whose ends are not equally wide is a trapezoid drawn as two triangles. A value is linear inside each triangle,
// so `uv.x` bends where the two meet; the distance from the axis is one straight ramp over the whole quad.
ok('a beam wider at one end: the light\'s place across it is the distance from the axis at every point, over both of the quad\'s triangles', () => {
  // the quad's corners: `side` is positionGeometry.x, `t` the way along; the two triangles share the diagonal
  const [a, b, c, d] = [[-0.5, 0], [0.5, 0], [-0.5, 1], [0.5, 1]];
  const triangles = [[a, c, b], [c, d, b]];
  const [start, end] = [2, 14]; // the quad's width in units at the two ends
  const quadAt = (t) => start + (end - start) * t;
  // a stand-in for the nodes: a node is a number as a function of the corner it is read at
  const node = (of) => ({ of, mul: (o) => node((...k) => of(...k) * o.of(...k)), div: (o) => node((...k) => of(...k) / o.of(...k)), add: (n) => node((...k) => of(...k) + n) });
  const side = node((x) => x);
  const quad = node((_, t) => quadAt(t));
  let points = 0;
  for (const tri of triangles) {
    for (const [p, q] of [[0.2, 0.3], [0.5, 0.25], [1 / 3, 1 / 3], [0.1, 0.8], [0.7, 0.1]]) {
      const weights = [p, q, 1 - p - q];
      const mixed = (of) => weights.reduce((sum, w, i) => sum + w * of(...tri[i]), 0);
      // the point, in units from the axis, and the quad's width handed to it: both straight inside the triangle
      const offset = mixed((x, t) => x * quadAt(t));
      const drawn = mixed((_, t) => quadAt(t));
      const interpolated = { varying: (n) => node(() => mixed(n.of)) };
      const u = beamPlace(interpolated, side, quad, node(() => drawn)).of();
      assert.ok(Math.abs((u - 0.5) * drawn - offset) < 1e-9, `${tri}: ${(u - 0.5) * drawn} against ${offset}`);
      points++;
    }
  }
  assert.equal(points, 10);
});

ok('every beam reads its place across from the distance to the axis, with no word in the address', () => {
  const layers = createLayers(standIn(), { seed: 5 });
  const beams = beaconsOf(layers).object.children.find((o) => o.isInstancedMesh && o.geometry.type === 'PlaneGeometry' && o.material.blending === T.AdditiveBlending && o.material.isMeshBasicNodeMaterial);
  assert.ok(beams, 'the beams\' mesh');
  const names = new Set();
  beams.material.colorNode.traverse((node) => { if (node.name) names.add(node.name); });
  assert.ok(names.has('beamShape'), 'the walk reaches the beam\'s varyings');
  assert.ok(names.has('beamAcross'), `${[...names]}`);
  layers.dispose();
});

const C = await import(`${VG}tsl/crystal.js`);
ok('the crystal module: crystalShade(ctx, opts) keeps its signature (4.4 builds on it); the bend is made in view space; the fine bands fade by what a pixel resolves', () => {
  assert.equal(C.crystalShade.length, 2, 'two parameters: ctx and opts');
  const text = readFileSync(new URL(`${VG}tsl/crystal.js`, import.meta.url), 'utf8');
  assert.ok(/cameraViewMatrix/.test(text) && /export function crystalBend/.test(text), 'the bend turns the normal into view space');
  assert.ok(/dFdx/.test(text) && /export function crystalDetail/.test(text), 'the bands fade by their screen rate');
  assert.ok(!/vec3\(0\.7, 0\.8, 0\.9\)/.test(text), 'no fixed colour in the glass cast');
  // the node graphs build: with and without the frame copy, a tilted axis
  const ctx = { S, lib: { h13: (v) => v.x }, shading: { skyBase: (v) => v, env: { sunDir: S.vec3(0, 1, 0), sunC: S.vec3(1, 1, 1), sunI: S.float(1) } } };
  const base = { pos: S.vec3(1, 2, 3), normal: S.vec3(0, 1, 0), view: S.vec3(0, 0, -1), tint: S.vec3(1, 0.5, 0.2) };
  assert.ok(C.crystalShade(ctx, base));
  assert.ok(C.crystalShade(ctx, { ...base, seen: () => S.vec3(0.5), axis: S.vec3(0, 0.8, 0.6), detail: S.float(0.5) }));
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
          assert.ok(Math.abs(have[i].y - before[i].y) < 1, `${kind} k ${k}: member ${i} (kind ${have[i].kind} cf ${have[i].cf} j ${have[i].j}) jumped ${have[i].y - before[i].y} high`);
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

// ------------------------------------------------------------------ the crystals and the chimneys
const placed = (seed, kind, extra = {}) => placeBeacons({
  seed, cells: cellsAt(-300), terrain: hills, kinds: [kind], near: { z: -300, kind }, ...extra,
});

ok('the pillars take one of three crystal forms (cluster 3 to 7, one spire, shards 5 to 9) and the masts one of three silhouettes, over 200 seeds, the same seed the same pick', () => {
  assert.deepEqual([...CRYSTAL_FORMS], ['cluster', 'spire', 'shards']);
  assert.deepEqual([...CHIMNEY_FORMS], ['slim', 'stacked', 'twisted']);
  const forms = [0, 0, 0];
  const sil = [0, 0, 0];
  let clusters = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const a = placed(seed, 0);
    assert.deepEqual(a, placed(seed, 0), `seed ${seed}: the same seed places the same crystals`);
    const byCell = new Map();
    for (const m of a) byCell.set(`${m.cx}|${m.cz}`, [...(byCell.get(`${m.cx}|${m.cz}`) ?? []), m]);
    for (const group of byCell.values()) {
      const { cf } = group[0];
      assert.ok(group.every((m) => m.cf === cf && m.kind === 0), 'one form a cluster');
      forms[cf]++;
      clusters++;
      if (cf === 0) assert.ok(group.length >= CRYSTAL.cluster[0] && group.length <= CRYSTAL.cluster[1], `cluster of ${group.length}`);
      if (cf === 1) assert.equal(group.length, 1);
      if (cf === 2) assert.ok(group.length >= CRYSTAL.shards[0] && group.length <= CRYSTAL.shards[1], `shards ${group.length}`);
      assert.ok(group.every((m) => m.shape >> 2 === cf), 'the form rides in the shape field');
      assert.ok(group.every((m) => Number.isFinite(m.h) && m.h > 0.9 && m.w > 0.25), 'a crystal has its own size and height');
    }
    for (const m of placed(seed, 1)) sil[m.shape]++;
  }
  assert.ok(forms.every((c) => c > 0) && sil.every((c) => c > 0), `all six appear: ${forms} / ${sil}`);
  // the weights hold within a few points over the 200 seeds' clusters
  for (let f = 0; f < 3; f++) assert.ok(Math.abs(forms[f] / clusters - CRYSTAL.weights[f]) < 0.08, `form ${f}: ${forms[f] / clusters}`);
});

ok('the shards need open sky: no shards where it is closed, the weights split over the other two; the words force a form or a silhouette', () => {
  assert.deepEqual(['ground', 'mirror', 'sky'].map(skyOpen), [true, true, true]);
  assert.deepEqual(['grid', 'data', 'tunnel', 'underwater', 'space'].map(skyOpen), [false, false, false, false, false]);
  assert.equal(skyOpen(null), true);
  let closedShards = 0;
  let closedClusters = 0;
  for (let seed = 1; seed <= 200; seed++) {
    for (const m of placed(seed, 0, { open: false })) {
      if (m.cf === 2) closedShards++;
      if (m.cf === 0 && m.j === 0) closedClusters++;
    }
  }
  assert.equal(closedShards, 0);
  assert.ok(closedClusters > 0);
  for (let f = 0; f < 3; f++) {
    for (const m of placed(5, 0, { crystalform: CRYSTAL_FORMS[f] })) assert.equal(m.cf, f);
  }
  for (let f = 0; f < 3; f++) for (const m of placed(5, 1, { chimney: CHIMNEY_FORMS[f] })) assert.equal(m.shape, f);
  assert.equal(crystalFormOf(0.99, true), 2);
  assert.equal(crystalFormOf(0.99, false), 1);
});

ok('the crystals grow as the camera closes in: nothing beyond the far distance, whole inside the near one, never shrinking as it nears', () => {
  assert.equal(growthOf(GROW.far + 1), 0);
  assert.equal(growthOf(GROW.near), 1);
  assert.equal(growthOf(0), 1);
  let last = -1;
  for (let d = GROW.far + 20; d >= 0; d -= 5) {
    const g = growthOf(d, 0.4);
    assert.ok(g >= last - 1e-12 && g >= 0 && g <= 1, `growth at ${d}`);
    last = g;
  }
  // a member's own stagger starts it earlier or later
  assert.ok(growthOf(GROW.far + 10, 1) > growthOf(GROW.far + 10, 0));
  // the band is in view: a crystal is whole by 40 units and grows no earlier than 130 (a 5-unit crystal at 230 is 15-25 px)
  assert.ok(GROW.near <= 40 && GROW.far + GROW.spread <= 130 && growthOf(135) === 0, 'the growth shows');
});

ok('the beam and the lamp of a pillar stand off the growth: the far beams stay (the fog fades them), only the crystal\'s size grows', () => {
  const text = readFileSync(new URL(`${VG}layers/beacons.js`, import.meta.url), 'utf8');
  assert.ok(!/pc\.grow/.test(text), 'the lamp and the beam never read pc.grow');
  assert.ok(/const size = swell\.mul\(2\.1\)\.mul\(r\.w\)\.mul\(grow\)/.test(text), 'the crystal\'s size grows');
});

ok('the facets glint on hat events only: none in silence, on a kick or a beat alone, at Still, and they decay', () => {
  assert.equal(glintStep(0, 0.033, [], 1), 0, 'silence');
  assert.equal(glintStep(0, 0.033, [{ type: 'kick' }, { type: 'beat' }, { type: 'snare' }, { type: 'peak' }], 1), 0, 'other hits');
  assert.equal(glintStep(0, 0.033, [{ type: 'hat' }], 0), 0, 'Still');
  assert.equal(glintStep(0.7, 0.033, [{ type: 'hat' }], 0), 0, 'Still drops what is lit');
  assert.equal(glintStep(0, 0.033, [{ type: 'hat' }], 1), 1);
  assert.equal(glintStep(0, 0.033, [{ type: 'hat' }], 0.5), 0.5, 'Calm lights half as much');
  let g = 1;
  for (let i = 0; i < 90; i++) g = glintStep(g, 1 / 30, [], 1);
  assert.ok(g < 0.001, `decays to ${g}`);
  assert.ok(glintStep(1, 1 / 30, [], 1) < 1 && Math.abs(glintStep(1, 1 / 30, [], 1) - Math.exp(-GLINT.rate / 30)) < 1e-12);
});

ok('the layer\'s glint envelope is raised by a hat event alone, stays 0 with no events, and the crystal words keep the pillars on', () => {
  const layers = createLayers(standIn(), { seed: 5 });
  const bl = beaconsOf(layers);
  const rig = createRig({ seed: 5 });
  const director = createDirector();
  director.state.seed = 5;
  layers.build(5);
  const run = (events, light = 1) => {
    layers.update({
      t: 3, dt: 1 / 30, cam: rig.cam, u: { ...rig.u, light }, budget: { q: 1, wfx: true }, palette: null, seed: 5,
      events, director: director.state, section: director.state.section, cues: {},
    });
    return bl.state.glint;
  };
  assert.equal(run([]), 0);
  assert.equal(run([{ type: 'kick' }, { type: 'beat' }]), 0);
  assert.equal(run([{ type: 'hat' }], 0), 0, 'Still');
  assert.equal(run([{ type: 'hat' }]), 1);
  assert.ok(run([]) < 1 && run([]) > 0);
  layers.dispose();
});

ok('no two chimneys have evenly spaced lamps: the gaps differ by at least 30 % of their mean, in every mast and tower of 200 seeds; the last lamp is at the top', () => {
  let worst = Infinity;
  const check = (theta) => {
    const f = chimneyLamps(theta);
    assert.equal(f[3], 1);
    for (let k = 1; k < 4; k++) assert.ok(f[k] > f[k - 1] && f[0] > 0.05, `ordered ${f}`);
    const gaps = [f[0], f[1] - f[0], f[2] - f[1], f[3] - f[2]];
    const spread = (Math.max(...gaps) - Math.min(...gaps)) / (gaps.reduce((a, b) => a + b) / 4);
    worst = Math.min(worst, spread);
    assert.ok(spread >= 0.3, `spread ${spread} at theta ${theta}`);
  };
  for (let seed = 1; seed <= 200; seed++) {
    for (const kind of [1, 8]) for (const m of placed(seed, kind)) check(chimneyTheta(m.ph, m.j, kind === 8 ? 1 : 0));
  }
  for (let t = 0; t < 40; t++) check(t * 0.37);
  assert.ok(worst >= 0.3, `worst ${worst}`);
});

ok('the chimneys\' light climbs with the bass and falls without it: each lamp lights later than the one below, monotone in the bass', () => {
  for (let k = 0; k < 4; k++) {
    assert.equal(climbLevel(0, k), 0, `lamp ${k} dark in silence`);
    assert.equal(climbLevel(1, k), 1, `lamp ${k} lit at full bass`);
    let last = -1;
    for (let b = 0; b <= 1.0001; b += 0.02) {
      const l = climbLevel(b, k);
      assert.ok(l >= last - 1e-12, 'louder is never darker');
      last = l;
    }
  }
  for (let b = 0; b <= 1; b += 0.02) for (let k = 1; k < 4; k++) assert.ok(climbLevel(b, k) <= climbLevel(b, k - 1) + 1e-12, 'the lower lamp is lit first');
  // the count of lit lamps (above half) rises 0 to 4 with the bass
  const lit = (b) => [0, 1, 2, 3].filter((k) => climbLevel(b, k) > 0.5).length;
  assert.deepEqual([0, 0.2, 0.4, 0.6, 0.8].map(lit), [0, 1, 2, 3, 4]);
  assert.ok(CLIMB.first + CLIMB.step * 3 + CLIMB.width <= 1);
});

ok('the chimney bursts leave the top of the nearest mast in the view cone within 100 units, and nothing when none does (the hero takes the burst)', () => {
  const cam = { x: 0, y: 5, z: 0, lookX: 0, lookY: 5, lookZ: -40, fov: 55 };
  const mast = (x, z, h = 8) => ({ kind: 1, x, y: 3, z, h });
  assert.equal(chimneyTopOf([], cam), null);
  assert.equal(chimneyTopOf([{ kind: 0, x: 0, y: 0, z: -50, h: 0 }], cam), null, 'pillars are not chimneys');
  assert.equal(chimneyTopOf([mast(0, 60)], cam), null, 'behind');
  assert.equal(chimneyTopOf([mast(0, -5)], cam), null, 'too near');
  assert.equal(chimneyTopOf([mast(0, -400)], cam), null, 'too far');
  assert.equal(chimneyTopOf([mast(0, -SPARK_VIEW.reach - 5)], cam), null, 'past the reach of the sparks');
  assert.deepEqual({ ...chimneyTopOf([mast(0, -97)], cam) }, { x: 0, y: 11, z: -97 }, 'inside the reach');
  // a mast ahead in the half plane but off to the side is not in view: 22 degrees is inside 0.8 x 27.5, 40 is not
  const side = (deg, d = 60) => mast(d * Math.sin(deg * Math.PI / 180), -d * Math.cos(deg * Math.PI / 180));
  assert.ok(chimneyTopOf([side(20)], cam), 'inside the cone');
  assert.equal(chimneyTopOf([side(40)], cam), null, 'ahead of the camera but outside the view cone');
  assert.equal(chimneyTopOf([side(-40)], cam), null, 'either side');
  assert.deepEqual({ ...chimneyTopOf([mast(3, -90), mast(2, -50, 9)], cam) }, { x: 2, y: 12, z: -50 });
  // a wider lens takes a wider cone
  assert.ok(chimneyTopOf([side(40)], { ...cam, fov: 110 }), 'a wide lens sees it');
});

ok('a beam stands in haze: the halo grows with the air\'s thickness and opens along the beam, with no hard edge (a smooth bell)', () => {
  assert.ok(hazeOf({ fogD: 0.005, air: 0, mist: 0.3 }) < hazeOf({ fogD: 0.02, air: 0.01, mist: 0.8 }));
  assert.ok(hazeOf({ air: 0.003 }) < hazeOf({ air: 0.012 }), 'the post haze\'s density thickens it');
  assert.equal(hazeOf({ fogD: 0, air: 0, mist: 0 }), 0.25);
  assert.equal(hazeOf({ fogD: 1, air: 9, mist: 9 }), 1.5);
  assert.equal(hazeOf({ fogD: 0.005, haze: 1, mist: 0.3 }), hazeOf({ fogD: 0.005, mist: 0.3 }), 'the frame\'s status cue (u.haze) is not the air');
  const ctx = { air: { uniforms: { density: { value: 0.01 }, level: { value: 0.5 } } }, env: { fogD: { value: 0.02 }, mist: { value: 0.6 } } };
  assert.deepEqual({ ...airReading(ctx) }, { fogD: 0.02, air: 0.005, mist: 0.6 });
  assert.equal(airReading({ air: { uniforms: { density: { value: 0.01 }, level: { value: 0 } } } }).air, 0, 'haze off, no air');
  const hz = 1;
  assert.ok(haloHalf(hz, 1) > haloHalf(hz, 0) * 3, 'a cone');
  assert.ok(haloHalf(2, 0.5) > haloHalf(1, 0.5), 'thicker air, wider halo');
  // the profile across: exp(-2 x^2) of the half width, a bell that has fallen below 1/1000 by 2 half widths
  assert.ok(Math.exp(-2 * 4) < 1e-3 && HALO.share > 0 && HALO.share < 0.5);
  let last = 1;
  for (let x = 0; x <= 2; x += 0.1) {
    const v = Math.exp(-2 * x * x);
    assert.ok(v <= last, 'falls smoothly');
    last = v;
  }
});

ok('the beams\' material carries the haze term and the lasers\' sprites open into a cone (the source reads the haze, draws no hard quad)', () => {
  const root = new URL(`${VG}layers/`, import.meta.url);
  const text = readFileSync(new URL('beacons.js', root), 'utf8');
  assert.ok(/bu\.air/.test(text) && /env\.fogD/.test(text) && /env\.mist/.test(text) && /HALO/.test(text), 'the beam material is fed by the air');
  assert.ok(!/u\.haze/.test(text), 'not by the frame\'s status cue');
  const light = readFileSync(new URL('objects/lightshow.js', root), 'utf8');
  assert.ok(/st\.haze/.test(light) && /haze \* \(0\.5/.test(light));
  assert.ok(!/u\?*\.haze/.test(light), 'the lasers\' haze is the air\'s too');
});

ok('the debug words: crystalform:<form> and chimney:<silhouette> parse (the lists only), an unknown one is an unknown word', () => {
  for (const f of CRYSTAL_FORMS) assert.equal(debugOf(`?vg-debug=world:ground,crystalform:${f}`).crystalform, f);
  for (const f of CHIMNEY_FORMS) assert.equal(debugOf(`?vg-debug=chimney:${f}`).chimney, f);
  assert.equal(debugOf('?vg-debug=crystalform:ball').crystalform, null);
  assert.deepEqual(debugOf('?vg-debug=crystalform:ball,chimney:tall').unknown, ['crystalform:ball', 'chimney:tall']);
  assert.deepEqual(debugOf('?vg-debug=crystalform:spire').unknown, []);
});

console.log(`${n} cases`);
