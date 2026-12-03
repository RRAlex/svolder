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

console.log(`${n} cases`);
