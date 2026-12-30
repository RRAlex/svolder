/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the tunnel's cave mouth (themes/voidgarden/worlds/cave-mouth.js, the `approach` move in worlds/tunnel.js, the
// daylight in tsl/tunnel.js): the approach journey flies into an opening in a hillside. It runs the journey as the page runs it
// (the rig over real terrain, the journey camera, the world's switch to the real tunnel runtime) and asserts that the hillside
// stands on the flight line ahead where the rush points, the camera passes inside the opening's rim and never through rock, the
// cover peaks while the camera is in the bore, the first metres' light is full at the entry and nothing past its reach, the same
// seed gives the same hillside, the layer draws one mesh in the journey's first half only, and nothing per step allocates.
// Run: node voidgarden-cave-mouth.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import v8 from 'node:v8';
import { runInNewContext } from 'node:vm';
import {
  AROUND, BORE, IN_AT, IN_DEPTH, MOUTH, PLAN_UNTIL, REACH, ROWS, SWITCH, daylightAt, fillShape, inRock, planMouth, resetMouth,
  rimAt, shapeIndex, shapeOf, steerMouth,
} from '../../../bins/svolderd/web/themes/voidgarden/worlds/cave-mouth.js';
import { approachMove, createTunnel } from '../../../bins/svolderd/web/themes/voidgarden/worlds/tunnel.js';
import { createWorldRuntime } from '../../../bins/svolderd/web/themes/voidgarden/worlds/index.js';
import { COVERS, JOURNEYS, MOVES, coverOf, createJourneyCam } from '../../../bins/svolderd/web/themes/voidgarden/vj/journey.js';
import { createRig } from '../../../bins/svolderd/web/themes/voidgarden/motion.js';
import { createTerrain } from '../../../bins/svolderd/web/themes/voidgarden/layers/land.js';
import { createLayers } from '../../../bins/svolderd/web/themes/voidgarden/layers.js';
import { createTimewarp } from '../../../bins/svolderd/web/themes/voidgarden/vj/timewarp.js';
import { createV } from '../../../bins/svolderd/web/themes/voidgarden/vj/state.js';
import { bareGpu } from './fixtures/bare-gpu.mjs';
import { helperBody, allocations, stepBodies } from './fixtures/alloc-scan.mjs';
import { cases, n } from './tally.mjs';

const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
const T = await import(`${WEB}vendor/three.webgpu.js`);
const S = await import(`${WEB}vendor/three.tsl.js`);

const { ok } = cases(process.argv[2]);

/** The journey as the page hands it to the rig: it owns the camera, no shot changes while it runs. */
const step = (rig, terrain, i, section = 'build', journey = null) => rig.step(1 / 30, {
  motion: 'full', features: { loud: 0.45 }, cues: {},
  director: { section, groove: { energy: 0.4, bar: (i / 30) % 1, kick: 0 }, beat: i / 15 },
  events: [], aspect: 1.6, terrain, vj: { ...createV(), journey: journey ?? { kind: null } },
});

const tubeRun = (seed) => {
  const t = createTerrain(seed);
  const ctx = { scene: { add() {}, remove() {} }, terrain: { height: t.height, riverX: t.riverX, flightX: t.riverX, flightY: () => 0 } };
  const rt = createWorldRuntime(ctx);
  rt.select('tunnel');
  rt.build(seed);
  return { t, ctx, rt };
};

/** One approach as the page runs it: the ground's rig and terrain until the world's switch, then the real tunnel runtime. `look`
 * sees every camera: `{ o, k, i, entered, rig, ground }`. */
function approach(seed, dur, look, { warm = 400, form = 0 } = {}) {
  const gt = createTerrain(seed);
  const ground = { height: gt.height, riverX: gt.riverX, flightX: gt.riverX, flightY: () => 0 };
  const tube = tubeRun(seed + 1);
  resetMouth();
  MOUTH.terrain = ground;
  shapeOf(seed, MOUTH.shape);
  MOUTH.shape.form = form; // the sponge corridor's section the opening is cut in
  const rig = createRig({ seed });
  for (let i = 0; i < warm; i++) step(rig, ground, i);
  const cam = createJourneyCam();
  const J = { kind: 'approach', from: 'ground', to: 'tunnel', reverse: false, age: 0, dur, k: 0, switched: false };
  let terrain = ground;
  let epoch = 0;
  let swap = false;
  const start = { x: rig.cam.x, y: rig.cam.y, z: rig.cam.z, lookX: rig.cam.lookX, lookZ: rig.cam.lookZ };
  const total = Math.round(dur * 30) + 30;
  for (let i = 0; i < total; i++) {
    if (swap) {
      terrain = tube.ctx.terrain;
      epoch++;
      swap = false;
      tube.rt.build(seed + 1); // the real build of the journey's tunnel
    }
    J.age = i / 30;
    J.k = Math.min(1, J.age / dur);
    const jn = J.k < 1 ? J : { kind: null };
    step(rig, terrain, warm + i, 'build', jn);
    const o = cam.pose(rig.cam, jn, i / 30, epoch, terrain);
    if (terrain === tube.ctx.terrain) tube.rt.update({ cam: o, dt: 1 / 30, u: { light: 1 }, budget: {}, vj: { journey: jn } });
    if (J.k >= SWITCH && terrain === ground) swap = true;
    look({ o, k: J.k, i, entered: MOUTH.entered, rig, ground, start, tube, J: jn });
  }
  return { ground, tube, start };
}

const SEEDS = [3, 7, 8, 12.34, 21.5, 55.5, 90.1, 2.71];

ok('the_hillside_stands_on_the_flight_line_ahead_and_the_opening_is_where_the_rush_points', () => {
  let worst = 0;
  const moves = [];
  for (const seed of SEEDS) {
    for (const dur of [8, 12]) {
      let first = null;
      let later = null;
      const trail = [];
      approach(seed, dur, ({ o, i, k, start, ground }) => {
        if (i === 0) {
          first = {
            planted: MOUTH.planted, pole: [MOUTH.x, MOUTH.y, MOUTH.z], ez: MOUTH.ez, line: ground.flightX(MOUTH.ez), start, o,
          };
        }
        // a fifth of the way: the camera is on its way to the bore's axis (across and up), under half of what it was away
        const off = Math.hypot(o.x - MOUTH.ex, o.y - MOUTH.ey);
        if (i === 0) trail.push(off);
        if (later === null && k >= 0.2) later = off / Math.max(trail[0], 4);
      });
      moves.push(later);
      assert.ok(later < 0.6, `seed ${seed} ${dur} s: a fifth in, the camera is still ${(later * 100).toFixed(0)} % of its first distance off the bore's axis`);
      assert.ok(first.planted, `seed ${seed}: planted at the first frame`);
      const ahead = first.start.z - first.pole[2];
      assert.ok(ahead > 25 && ahead < 140, `seed ${seed}: the pole is ${ahead.toFixed(1)} units ahead`);
      assert.ok(Math.abs(first.pole[0] - first.line) < 12.001, `seed ${seed}: on the flight line (within the blend toward the heading)`);
      // the rig's heading at the start against the direction to the pole (across the flight, the flat plane)
      const h0 = Math.atan2(first.start.lookX - first.start.x, -(first.start.lookZ - first.start.z));
      const h1 = Math.atan2(first.pole[0] - first.start.x, -(first.pole[2] - first.start.z));
      const off = Math.abs(h0 - h1) * (180 / Math.PI);
      worst = Math.max(worst, off);
      assert.ok(off < 25, `seed ${seed} ${dur} s: the opening is ${off.toFixed(1)} deg off the heading (in view at the start)`);
    }
  }
  moves.sort((a, b) => a - b);
  console.log(`   (the opening at most ${worst.toFixed(1)} deg off the heading at the start; a fifth in the camera is ${(moves[moves.length - 1] * 100).toFixed(0)} % at most of its first distance off the axis, ${SEEDS.length * 2} runs)`);
});

ok('the_camera_passes_inside_the_rim_and_never_through_rock', () => {
  let least = Infinity;
  let runs = 0;
  const ring = [[0, 0], [1.2, 0], [-1.2, 0], [0, 1.2], [0, -1.2], [0.85, 0.85], [-0.85, 0.85], [0.85, -0.85], [-0.85, -0.85]];
  for (const seed of SEEDS) {
    for (const dur of [8, 12]) {
      for (const warm of [300, 777]) {
        runs++;
        let inside = null;
        approach(seed, dur, ({ o, k, entered }) => {
          if (entered) return;
          for (const [dx, dy] of ring) {
            assert.ok(!inRock(MOUTH.shape, o.x + dx - MOUTH.x, o.y + dy - MOUTH.y, o.z - MOUTH.z),
              `seed ${seed} k ${k.toFixed(3)}: the camera is in the rock at ${(o.z - MOUTH.z).toFixed(1)} from the pole plane`);
          }
          // the radius of the rim at the camera's angle, over the camera's distance from the axis, once it is level with the plane
          if (o.z < MOUTH.z) {
            const th = Math.atan2(o.y - MOUTH.y, o.x - MOUTH.x);
            const room = rimAt(MOUTH.shape, th) - Math.hypot(o.x - MOUTH.x, o.y - MOUTH.y);
            least = Math.min(least, room);
          }
          if (o.z <= MOUTH.z - IN_DEPTH / 2) inside = k;
        });
        assert.ok(inside !== null && inside <= SWITCH, `seed ${seed}: the camera is in the bore by the switch (${inside})`);
      }
    }
  }
  assert.ok(least > 1.5, `the least room inside the rim ${least.toFixed(2)}`);
  console.log(`   (${runs} runs, the least room inside the rim ${least.toFixed(2)} units)`);
});

ok('the_camera_passes_inside_a_sponge_opening_and_ends_in_the_bore', () => {
  // the opening cut as the corridor's square, hex or flower: the camera keeps its room inside the rim, never meets rock, and is in the bore by the switch
  let least = Infinity;
  const ring = [[0, 0], [1.2, 0], [-1.2, 0], [0, 1.2], [0, -1.2], [0.85, 0.85], [-0.85, 0.85], [0.85, -0.85], [-0.85, -0.85]];
  for (const form of [1, 2, 3]) {
    for (const seed of SEEDS) {
      let inside = null;
      approach(seed, 8, ({ o, k, entered }) => {
        if (entered) return;
        for (const [dx, dy] of ring) {
          assert.ok(!inRock(MOUTH.shape, o.x + dx - MOUTH.x, o.y + dy - MOUTH.y, o.z - MOUTH.z), `form ${form} seed ${seed} k ${k.toFixed(3)}: in the rock`);
        }
        if (o.z < MOUTH.z) {
          const th = Math.atan2(o.y - MOUTH.y, o.x - MOUTH.x);
          least = Math.min(least, rimAt(MOUTH.shape, th) - Math.hypot(o.x - MOUTH.x, o.y - MOUTH.y));
        }
        if (o.z <= MOUTH.z - IN_DEPTH / 2) inside = k;
      }, { form });
      assert.ok(inside !== null && inside <= SWITCH, `form ${form} seed ${seed}: in the bore by the switch (${inside})`);
    }
  }
  assert.ok(least > 1.0, `the least room inside a sponge opening's rim ${least.toFixed(2)}`);
  console.log(`   (the least room inside a sponge opening's rim ${least.toFixed(2)} units over three forms)`);
});

ok('the_cover_peaks_while_the_opening_covers_the_view', () => {
  assert.deepEqual([COVERS.approach.r, COVERS.approach.g, COVERS.approach.b], [0.02, 0.02, 0.03], 'the cover stays dark');
  assert.ok(COVERS.approach.from > 0.18 && COVERS.approach.from < 0.46, 'it rises late, so the hillside shows first');
  const c = {};
  for (const seed of SEEDS) {
    let seen = 0;
    approach(seed, 8, ({ o, k, entered }) => {
      if (entered) return;
      coverOf({ kind: 'approach', k }, c);
      if (c.strength >= 0.999) {
        seen++;
        // full cover: the camera is already in the bore, the opening's rim beyond the lens
        assert.ok(o.z <= MOUTH.z - IN_DEPTH / 2, `seed ${seed} k ${k.toFixed(3)}: the cover is full with the camera ${(o.z - MOUTH.z).toFixed(1)} from the plane`);
      }
      // the opening fills the view (its rim wider than the lens' half height) before the cover is full
      if (k >= 0.44 && k <= 0.5) {
        const d = MOUTH.z - o.z;
        const half = Math.atan2(MOUTH.shape.R * 0.7, Math.max(d, 1e-6));
        assert.ok(d <= 0 || half > (33 * Math.PI) / 180, `seed ${seed} k ${k.toFixed(3)}: the rim spans only ${(half * 360 / Math.PI).toFixed(0)} deg (the lens is 67 deg tall there)`);
      }
    });
    assert.ok(seen >= 4, `seed ${seed}: the cover is full on ${seen} steps`);
  }
});

ok('the_camera_is_continuous_through_the_approach_and_the_switch', () => {
  // the step of the place, and the turn of the view (the point looked at may slide far ahead along the view with no turn at all)
  let worst = 0;
  let turn = 0;
  for (const seed of SEEDS) {
    for (const [dur, warm] of [[8, 400], [12, 400], [8, 625], [8, 700]]) { // (from more than one place along the river)
      let prev = null;
      approach(seed, dur, ({ o }) => {
        const len = Math.hypot(o.lookX - o.x, o.lookY - o.y, o.lookZ - o.z);
        const now = { x: o.x, y: o.y, z: o.z, dx: (o.lookX - o.x) / len, dy: (o.lookY - o.y) / len, dz: (o.lookZ - o.z) / len };
        if (prev) {
          worst = Math.max(worst, Math.hypot(now.x - prev.x, now.y - prev.y, now.z - prev.z));
          turn = Math.max(turn, (2 * Math.asin(Math.min(1, Math.hypot(now.dx - prev.dx, now.dy - prev.dy, now.dz - prev.dz) / 2)) * 180) / Math.PI);
        }
        prev = now;
      }, { warm });
    }
  }
  assert.ok(worst <= 2, `the camera stepped ${worst.toFixed(2)} units in a 30th of a second`);
  assert.ok(turn <= 2, `the view turned ${turn.toFixed(2)} degrees in a 30th of a second`);
  console.log(`   (the longest step ${worst.toFixed(2)} units, the largest turn ${turn.toFixed(2)} degrees)`);
});

ok('the_moves_table_and_the_reverse_are_as_before', () => {
  assert.equal(MOVES.approach, approachMove);
  assert.equal(JOURNEYS.approach.dur, 8);
  // the reverse (tunnel -> ground) never steers: no mouth, the same offsets as without the cave mouth
  resetMouth();
  MOUTH.terrain = { height: () => 0, flightX: () => 0 };
  const pose = () => ({ x: 1, y: 8, z: -500, lookX: 2, lookY: 5, lookZ: -534, fov: 55, roll: 0 });
  const a = pose();
  approachMove(a, 0.3, true, 3);
  assert.equal(MOUTH.planted, false, 'a reverse plans nothing');
  assert.ok(a.z < -503 && a.fov > 55);
  // forward, with the mouth gone (no terrain): the rush as before
  MOUTH.terrain = null;
  const b = pose();
  approachMove(b, 0.3, false, 3);
  assert.ok(b.z < -503 && b.fov > 55, 'no terrain: the plain rush');
  resetMouth();
});

ok('the_first_metres_light_is_full_at_the_entry_and_zero_past_its_reach', () => {
  assert.equal(daylightAt(0), 1);
  assert.equal(daylightAt(-10), 1, 'behind the entry (outside) it stays full');
  assert.equal(daylightAt(REACH), 0);
  assert.equal(daylightAt(REACH + 40), 0);
  let prev = 1;
  for (let d = 0; d <= REACH; d += 1) {
    const w = daylightAt(d);
    assert.ok(w <= prev + 1e-12, 'falls with the distance');
    prev = w;
  }
  assert.ok(REACH >= 30 && REACH <= 90, 'the first 30 to 90 units');
  assert.equal(daylightAt(REACH * 0.5), 1, 'full over the first half of the reach');
  // the tunnel's uniforms through a real approach: lit from the switch, eased out by the journey's end, nothing outside a journey
  const t = createTerrain(5);
  const ground = { height: t.height, riverX: t.riverX, flightX: t.riverX, flightY: () => 0 };
  const u = new Proxy({}, { get: (o, key) => (key in o ? o[key] : (o[key] = S.uniform(0))) });
  const ctx = { T, S, u, terrain: { ...ground }, world: {}, scene: { add() {}, remove() {} } };
  const mod = createTunnel();
  resetMouth();
  MOUTH.terrain = ground;
  shapeOf(5, MOUTH.shape);
  const pose = { x: 0, y: 9, z: -200, lookX: 0, lookY: 8, lookZ: -234, fov: 55, roll: 0 };
  steerMouth(pose, 0, 0);
  mod.build(ctx, 6); // the real build of the journey's tunnel
  assert.equal(MOUTH.entered, true);
  const frame = (k) => ({
    cam: { x: 0, y: 9, z: MOUTH.ez - 2 }, dt: 1 / 30, u: { light: 1 }, budget: {}, vj: { journey: k === null ? { kind: null } : { kind: 'approach', reverse: false, k } },
  });
  mod.update(ctx, frame(null));
  assert.equal(mod.probe().mouth.k, 0, 'no journey: no daylight');
  mod.update(ctx, frame(0.5));
  assert.equal(mod.probe().mouth.k, 1, 'full at the switch');
  assert.equal(mod.probe().mouth.z, MOUTH.z, 'the entry is where the camera went in');
  mod.update(ctx, frame(0.62));
  assert.equal(mod.probe().mouth.k, 1, 'full until the cover has lifted (k 0.64)');
  mod.update(ctx, frame(0.82));
  const mid = mod.probe().mouth.k;
  assert.ok(mid > 0.3 && mid < 0.7, `half way: ${mid}`);
  mod.update(ctx, frame(1));
  assert.equal(mod.probe().mouth.k, 0, 'gone at the journey\'s end');
  mod.update(ctx, { ...frame(0.6), vj: { journey: { kind: 'approach', reverse: true, k: 0.6 } } });
  assert.equal(mod.probe().mouth.k, 0, 'a reverse has none');
  mod.dispose(ctx);
  // a tunnel built with no approach under way is dark at its start (nothing planted)
  resetMouth();
  const cold = createTunnel();
  cold.build(ctx, 6);
  assert.equal(MOUTH.entered, false);
  cold.update(ctx, frame(0.5));
  assert.equal(cold.probe().mouth.k, 0, 'a tunnel not entered by the mouth has no daylight');
  cold.dispose(ctx);
  // a world made ahead (a stage) neither ends the way in nor takes its light
  resetMouth();
  MOUTH.terrain = ground;
  steerMouth({ ...pose }, 0, 0);
  const stage = Object.create(ctx);
  stage.live = true;
  const ahead = createTunnel();
  ahead.build(stage, 6);
  assert.equal(MOUTH.entered, false, 'a stage build leaves the journey\'s way in alone');
  ahead.dispose(stage);
  resetMouth();
});

ok('the_same_seed_gives_the_same_hillside', () => {
  const make = (seed) => {
    const p = new Float32Array(ROWS * AROUND * 3);
    const c = new Float32Array(ROWS * AROUND * 2);
    fillShape(shapeOf(seed), p, c);
    return { p, c };
  };
  for (const seed of SEEDS) {
    const a = make(seed);
    const b = make(seed);
    assert.deepEqual(a.p, b.p);
    assert.deepEqual(a.c, b.c);
    for (const v of a.p) assert.ok(Number.isFinite(v));
  }
  const x = make(7);
  const y = make(8);
  assert.notDeepEqual(x.p, y.p, 'another seed, another hillside');
  assert.notDeepEqual(shapeOf(7), shapeOf(8));
  // the pole is at the origin: the rim's own place, the bore behind it, the face in front curving back
  const R = shapeOf(7).R;
  for (let j = 0; j < AROUND; j++) {
    const o = ((1 + 5) * AROUND + j) * 3; // the rim row
    const rho = Math.hypot(x.p[o], x.p[o + 1]);
    assert.ok(rho >= 0.7 * R - 1e-6 && rho <= 1.3 * R + 1e-6, `rim ${rho}`);
    assert.ok(x.p[o + 2] <= 1e-6, 'the rim is at or behind the pole plane');
    const cap = j * 3;
    assert.ok(x.p[cap + 2] < -BORE + 1e-6, 'the bore ends at its cap');
  }
  const idx = shapeIndex();
  assert.equal(idx.length, (ROWS - 1) * AROUND * 6);
  assert.equal(shapeIndex(), idx, 'one index for every seed');
  // the layer holds it: built for a seed, rebuilt for another, back again (no new buffer, the same bytes)
  const layers = createLayers(bareGpu(T, S, 'webgl2'), { seed: 7 });
  const layer = layers.list.find((l) => l.name === 'cavemouth');
  const mesh = layer.object.children[0];
  const pos = mesh.geometry.attributes.position;
  const buffer = pos.array;
  assert.deepEqual(pos.array, x.p, 'the layer holds the seed\'s hillside');
  layers.build(8);
  assert.deepEqual(pos.array, y.p);
  layers.build(7);
  assert.deepEqual(pos.array, x.p);
  assert.equal(pos.array, buffer, 'the same array');
  layers.dispose();
});

ok('the_layer_draws_one_mesh_in_the_first_half_only_and_stays_compiled', () => {
  const layers = createLayers(bareGpu(T, S, 'webgl2'), { seed: 7 });
  const layer = layers.list.find((l) => l.name === 'cavemouth');
  const mesh = layer.object.children[0];
  const rig = createRig({ seed: 7 });
  step(rig, layers.ctx.terrain, 0);
  let t = 0;
  const V = createV();
  V.level = 1;
  const frame = (journey) => {
    t += 1 / 30;
    V.journey.kind = journey ? journey.kind : null;
    V.journey.k = journey ? journey.k : 0;
    V.journey.reverse = journey ? journey.reverse : false;
    return {
      t, dt: 1 / 30, cam: rig.cam, u: rig.u, budget: { q: 1 }, palette: null, seed: 7, director: { beat: t * 2 }, events: [],
      vj: V,
    };
  };
  // "shown" is drawn: the mesh and its group are visible (three's project() skips a hidden one, in the compile too), count says whether it draws
  const material0 = mesh.material;
  const geometry0 = mesh.geometry;
  const drawn = (want, why) => {
    assert.equal(mesh.count, want, why);
    assert.ok(mesh.visible && layer.object.visible, `${why}: the mesh and its group are visible`);
  };
  drawn(0, 'at rest nothing is drawn');
  layers.update(frame({ kind: 'approach', reverse: false, k: 0.1 }));
  drawn(0, 'not planted: nothing drawn');
  // the move plants it (as the page's journey camera does before the layers' update)
  const pose = { ...rig.cam };
  steerMouth(pose, 0.1, t);
  layers.update(frame({ kind: 'approach', reverse: false, k: 0.1 }));
  drawn(1, 'planted: one draw');
  assert.ok(layer.probe().appear > 0 && layer.probe().appear < 1, 'coming out of the haze');
  assert.deepEqual([layer.probe().at.x, layer.probe().at.y, layer.probe().at.z], [MOUTH.x, MOUTH.y, MOUTH.z]);
  layers.update(frame({ kind: 'approach', reverse: false, k: 0.4 }));
  assert.equal(layer.probe().appear, 1);
  assert.equal(mesh.count, 1);
  // a world change builds the layers under the journey: the plan and the hill stay
  layers.build(9);
  assert.equal(MOUTH.planted, true);
  assert.equal(layer.probe().seed, 7, 'the hill of the visit that flew into it');
  layers.update(frame({ kind: 'approach', reverse: false, k: 0.52 }));
  drawn(1, 'drawn until the tunnel takes over');
  MOUTH.entered = true;
  layers.update(frame({ kind: 'approach', reverse: false, k: 0.55 }));
  drawn(0, 'the tunnel took over (entered)');
  layers.update(frame({ kind: 'approach', reverse: false, k: 1 }));
  drawn(0, 'the journey\'s end');
  layers.update(frame(null));
  drawn(0, 'no journey');
  assert.equal(MOUTH.planted, false, 'the journey ended: the plan is forgotten');
  assert.equal(MOUTH.entered, false);
  // a reverse (tunnel -> ground) and any other journey draw nothing
  layers.update(frame({ kind: 'approach', reverse: true, k: 0.2 }));
  drawn(0, 'a reverse');
  layers.update(frame({ kind: 'climb', reverse: false, k: 0.2 }));
  drawn(0, 'another kind');
  // a second approach: the same mesh, material and geometry (nothing is made again per journey)
  steerMouth({ ...rig.cam }, 0.1, t);
  layers.update(frame({ kind: 'approach', reverse: false, k: 0.2 }));
  drawn(1, 'the second approach draws');
  assert.equal(mesh.material, material0, 'the same material across two approaches');
  assert.equal(mesh.geometry, geometry0, 'the same geometry across two approaches');
  layers.update(frame(null));
  layers.build(7);
  layers.dispose();
});

ok('the_plan_follows_the_rig_until_it_is_planted_and_is_pure', () => {
  const run = (seed) => {
    resetMouth();
    const gt = createTerrain(seed);
    MOUTH.terrain = { height: gt.height, riverX: gt.riverX, flightX: gt.riverX };
    shapeOf(seed, MOUTH.shape);
    const rig = createRig({ seed });
    for (let i = 0; i < 300; i++) step(rig, MOUTH.terrain, i);
    const seen = [];
    for (let i = 0; i < 60; i++) {
      step(rig, MOUTH.terrain, 300 + i);
      const k = i / 240;
      const pose = { ...rig.cam };
      steerMouth(pose, k, i / 30);
      seen.push([k, MOUTH.z, MOUTH.planted]);
    }
    return { seen, pole: [MOUTH.x, MOUTH.y, MOUTH.z], floor: MOUTH.floor };
  };
  const a = run(7);
  const b = run(7);
  assert.deepEqual(a, b, 'the same seed and path give the same plan');
  // while k is under PLAN_UNTIL it moves with the rig's measured speed; after, it is planted
  const frozen = a.seen.filter(([k]) => k >= PLAN_UNTIL).map(([, z]) => z);
  assert.ok(frozen.length > 5);
  assert.ok(frozen.every((z) => z === frozen[0]), 'planted from PLAN_UNTIL on');
  assert.ok(a.seen.every(([, , p]) => p), 'planted at once');
  assert.ok(a.floor >= 0.4, 'the floor is the terrain\'s highest over the patch');
  // a pose handed in is the unmoved rig: the same pose and k give the same camera
  resetMouth();
  const gt = createTerrain(4);
  MOUTH.terrain = { height: gt.height, riverX: gt.riverX, flightX: gt.riverX };
  shapeOf(4, MOUTH.shape);
  const pose = () => ({ x: 1, y: 9, z: -300, lookX: 1, lookY: 8, lookZ: -334, fov: 55, roll: 0 });
  const p1 = pose();
  const p2 = pose();
  approachMove(p1, 0.3, false, 2);
  approachMove(p2, 0.3, false, 2);
  assert.deepEqual(p1, p2);
  resetMouth();
});

ok('the_rigs_speed_and_the_journeys_length_are_taken_up_as_fast_at_30_60_and_144_pictures_a_second', () => {
  const got = [30, 60, 144].map((rate) => {
    resetMouth();
    MOUTH.terrain = { height: () => 0, riverX: () => 0, flightX: () => 0 };
    shapeOf(4, MOUTH.shape);
    const at = (f) => planMouth({ x: 0, y: 9, z: (-28 * f) / rate, lookX: 0, lookY: 8, lookZ: (-28 * f) / rate - 34, fov: 55, roll: 0 }, f / rate / 12, f / rate);
    for (let f = 0; f <= rate / 6; f++) at(f);
    const now = [MOUTH.speed, MOUTH.span];
    for (let i = 0; i < 5; i++) at(rate / 6);
    assert.deepEqual([MOUTH.speed, MOUTH.span], now, 'a picture without time leaves them');
    return now;
  });
  for (const [speed, span] of got) assert.ok(Math.abs(speed - got[1][0]) < 0.01 && Math.abs(span - got[1][1]) < 0.01, `a sixth of a second into it: ${got}`);
  assert.ok(got[1][0] > 27 && got[1][1] > 11, `${got[1]}`);
  resetMouth();
});

ok('nothing_per_step_allocates', () => {
  const src = readFileSync(new URL(`${WEB}worlds/cave-mouth.js`, import.meta.url), 'utf8');
  const num = readFileSync(new URL(`${WEB}num.js`, import.meta.url), 'utf8');
  for (const [text, name] of [...['planMouth', 'steerMouth', 'floorOver', 'daylightAt'].map((x) => [src, x]), [num, 'sst'], [num, 'clamp']]) {
    const body = helperBody(text, name);
    assert.ok(body !== null, `${name} found`);
    assert.deepEqual(allocations(body), [], `${name} allocates`);
  }
  const steps = stepBodies(src, { top: false, skip: [] }).filter((b) => /sh\.sync|mesh\.count/.test(b));
  assert.ok(steps.length >= 1, 'the layer\'s update is found');
  for (const b of steps) assert.deepEqual(allocations(b), [], 'the layer\'s update allocates');
  // the move's own body
  const tun = readFileSync(new URL(`${WEB}worlds/tunnel.js`, import.meta.url), 'utf8');
  const at = tun.indexOf('export function approachMove');
  const end = tun.indexOf('\n}\n', at);
  assert.deepEqual(allocations(tun.slice(at, end).replace(/^[^{]*\{/, '')), [], 'approachMove allocates');
  // the heap does not grow either
  resetMouth();
  const gt = createTerrain(9);
  MOUTH.terrain = { height: gt.height, riverX: gt.riverX, flightX: gt.riverX };
  shapeOf(9, MOUTH.shape);
  const pose = { x: 0, y: 9, z: -300, lookX: 0, lookY: 8, lookZ: -334, fov: 55, roll: 0 };
  const gc = () => { v8.setFlagsFromString('--expose-gc'); runInNewContext('gc')(); };
  gc();
  const before = process.memoryUsage().heapUsed;
  for (let i = 0; i < 200000; i++) {
    pose.z = -300 - (i % 400) * 0.1;
    pose.x = 0;
    pose.y = 9;
    steerMouth(pose, (i % 400) / 800, i / 30);
    daylightAt(i % 100);
    if (i % 400 === 399) { MOUTH.planted = false; MOUTH.lastT = null; }
  }
  gc();
  assert.ok(process.memoryUsage().heapUsed - before < 1e6, 'no per-step garbage');
  resetMouth();
});

const smoothOld = (a, b, v) => { const x = v < a ? 0 : v > b ? 1 : (v - a) / (b - a); return x * x * (3 - 2 * x); };

ok('the_way_out_has_no_long_cover_and_every_other_kind_is_unchanged', () => {
  const old = (k) => smoothOld(0.18, 0.46, k) * (1 - smoothOld(0.54, 0.82, k));
  const out = {};
  for (const kind of Object.keys(COVERS)) {
    for (const reverse of [false, true]) {
      for (let i = 0; i <= 1000; i++) {
        const k = i / 1000;
        coverOf({ kind, k, reverse }, out);
        if (kind === 'approach') continue;
        assert.ok(Math.abs(out.strength - old(k)) < 1e-12, `${kind}${reverse ? ' reverse' : ''} at k ${k}: ${out.strength} against the old ${old(k)}`);
      }
    }
  }
  // flying out is covered for a moment at the most, and not at all once its pass stands ready (voidgarden-way-out.mjs)
  coverOf({ kind: 'approach', k: 0.42, reverse: true }, out);
  assert.equal(out.strength, 0);
  coverOf({ kind: 'approach', k: 0.5, reverse: true, clear: true }, out);
  assert.equal(out.strength, 0);
  // the forward approach has its own timing
  coverOf({ kind: 'approach', k: 0.25, reverse: false }, out);
  assert.equal(out.strength, 0);
  coverOf({ kind: 'approach', k: 0.5, reverse: false }, out);
  assert.ok(out.strength > 0.99);
});

ok('a_crash_during_the_approach_keeps_the_camera_out_of_the_rock_and_elsewhere_still_pushes', () => {
  const crashStep = (tw, cam, hero, journey, seed) => {
    const V = createV();
    V.level = 1;
    Object.assign(V.hit, { kind: 'crash', age: 2, dur: 4, k: 1, seed });
    Object.assign(V.journey, journey);
    const o = tw.step(1 / 30, { cam: { ...cam }, u: {}, t: 3, V, events: [], director: {}, terrain: null, subjects: { hero }, gapS: 0 });
    return { ...o.cam };
  };
  let pushed = 0;
  for (const k0 of [0.4, 0.44, 0.48]) {
    for (const seed of SEEDS) {
      let rock = 0;
      let moved = null;
      approach(seed, 8, ({ o, k, entered, ground }) => {
        if (entered || !(k >= k0 && k < k0 + 1 / 240)) return;
        const hz = o.z - 23;
        const hero = { x: ground.flightX(hz), y: ground.height(ground.flightX(hz), hz) + 3, z: hz, hs: 1 };
        const tw = createTimewarp();
        const c = crashStep(tw, o, hero, { kind: 'approach', k, reverse: false }, seed);
        if (inRock(MOUTH.shape, c.x - MOUTH.x, c.y - MOUTH.y, c.z - MOUTH.z)) rock++;
        assert.equal(c.z, o.z, `seed ${seed} k ${k0}: no push while the camera is steered into the mouth`);
        // the same crash outside the mouth's approach (a reverse, another kind) pushes as before
        const away = crashStep(createTimewarp(), o, hero, { kind: 'approach', k, reverse: true }, seed);
        const other = crashStep(createTimewarp(), o, hero, { kind: 'climb', k, reverse: false }, seed);
        moved = Math.hypot(away.x - o.x, away.y - o.y, away.z - o.z) + Math.hypot(other.x - o.x, other.y - o.y, other.z - o.z);
      });
      assert.equal(rock, 0, `seed ${seed}: a crash at k ${k0} put the camera in rock`);
      assert.ok(moved > 1, `seed ${seed} k ${k0}: a crash outside the mouth's approach still pushes (${moved})`);
      pushed++;
    }
  }
  // the gate lets go: a frame after the tunnel takes over, the same crash pushes again
  let after = 0;
  for (const seed of SEEDS) {
    let moved = null;
    approach(seed, 8, ({ o, k, entered }) => {
      if (!entered || moved !== null) return;
      const hero = { x: o.x, y: o.y, z: o.z - 23, hs: 1 };
      const c = crashStep(createTimewarp(), o, hero, { kind: 'approach', k, reverse: false }, seed);
      moved = Math.hypot(c.x - o.x, c.y - o.y, c.z - o.z);
    });
    assert.ok(moved > 1, `seed ${seed}: a crash a frame after the tunnel took over still pushes (${moved})`);
    after++;
  }
  console.log(`   (${pushed} crashes at the peak: none in rock; the reverse and another kind pushed as before;`
    + ` ${after} after the take-over pushed)`);
});

ok('the_corridors_light_falls_out_of_the_opening_through_the_haze_played_by_the_bass_in_the_scenes_colours', () => {
  const src = readFileSync(new URL(`${WEB}worlds/cave-mouth.js`, import.meta.url), 'utf8');
  const haze = src.indexOf('col = mix(fogCol(vd).mul(1.1), col, U.appear);');
  const glow = /col = col\.add\(inC\.mul\(within\)\.add\(outC\.mul\(round\)\)\.mul\((u\.bass[^;]*)\);/.exec(src);
  assert.ok(haze > 0 && glow && glow.index > haze, 'the light is not laid over the haze');
  assert.ok(/U\.appear\.mul\(0\.3\)\.add\(0\.5\)/.test(glow[1]), 'the light waits for the hill');
  const colours = src.slice(haze, glow.index);
  for (const c of ['colA', 'colB', 'colAccent']) assert.ok(colours.includes(`vivid(u.${c})`), `no ${c} in it`);
  assert.ok(!/vec3\(/.test(colours), 'a colour of its own');
});

console.log(`voidgarden-cave-mouth: ${n} ok`);
