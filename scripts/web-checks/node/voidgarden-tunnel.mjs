/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's tunnel world (themes/voidgarden/worlds/tunnel.js, tsl/tunnel.js and
// the `approach` move in vj/journey.js): the land's height field bent into a tube. The vertex function's JS mirror
// (`bendOf`) closes the tube and is the flight's floor, the flight over 60 s of every shot stays inside the tube's
// clearance on a real rig over real terrain, the approach journey hands the camera through continuously (rig, journey
// camera and the terrain swap), the world installs its flight line and height and puts them back, and nothing per
// frame allocates. The shader's twin of the bend is worked out on plain numbers beside it, and read back in the browser (voidgarden_worlds_tunnel.py).
// Run: node voidgarden-tunnel.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import v8 from 'node:v8';
import { runInNewContext } from 'node:vm';
import {
  TUBE, approachMove, bendOf, createAxis, createTunnel, pushAt, tubeFloor, tubePath, tubePhases,
} from '../../../bins/svolderd/web/themes/voidgarden/worlds/tunnel.js';
import {
  BEND, FORMS, FORM_MIN, RING, SHAPE, createShape, forkAt, forkCell, sectionScale, winCell,
} from '../../../bins/svolderd/web/themes/voidgarden/worlds/tunnel-shape.js';
import { WINDOW } from '../../../bins/svolderd/web/themes/voidgarden/worlds/fill-kit.js';
import { GRID_BARS } from '../../../bins/svolderd/web/themes/voidgarden/layers/lens.js';
import { createModules, createWorldRuntime, journeyBetween, moduleOf } from '../../../bins/svolderd/web/themes/voidgarden/worlds/index.js';
import {
  CLEAR, FLOOR_CLEAR, FLOOR_EASE, FLOOR_RATE, FLOOR_SLOPE, JOURNEYS, MOVES, createJourney, createJourneyCam,
} from '../../../bins/svolderd/web/themes/voidgarden/vj/journey.js';
import { createRig } from '../../../bins/svolderd/web/themes/voidgarden/motion.js';
import { createTimewarp } from '../../../bins/svolderd/web/themes/voidgarden/vj/timewarp.js';
import { createTerrain } from '../../../bins/svolderd/web/themes/voidgarden/layers/land.js';
import { cases, n } from './tally.mjs';
import { blockOf } from './fixtures/alloc-scan.mjs';

const { ok } = cases(process.argv[2]);

const ph = tubePhases(7);
const out = [0, 0, 0];

ok('the_two_halves_of_the_wall_meet_at_the_roof_whatever_land_lies_under_them', () => {
  const ph = tubePhases(5);
  const left = [0, 0, 0];
  const right = [0, 0, 0];
  for (let z = -10; z > -400; z -= 17) {
    bendOf(left, tubePath(z, ph) - Math.PI * TUBE.arc, 0, z, 20, ph);
    bendOf(right, tubePath(z, ph) + Math.PI * TUBE.arc, 25, z, 20, ph);
    assert.ok(Math.hypot(left[0] - right[0], left[1] - right[1]) < 1e-6, `z ${z}: ${Math.hypot(left[0] - right[0], left[1] - right[1]).toFixed(2)} units apart`);
  }
});

ok('the_bend_closes_the_tube_round_the_axis', () => {
  const axis = 40;
  // the floor is the lowest point, the roof the highest, the sides the widest
  bendOf(out, tubePath(-300, ph), 0, -300, axis, ph);
  assert.ok(Math.abs(out[1] - (axis - TUBE.b)) < TUBE.ribDepth + 1e-9, `floor ${out[1]}`);
  const floor = out[1];
  bendOf(out, tubePath(-300, ph) + Math.PI * TUBE.arc, 0, -300, axis, ph);
  assert.ok(out[1] > axis + TUBE.b - TUBE.ribDepth - 1e-9, 'the roof');
  const top = [...out];
  bendOf(out, tubePath(-300, ph) - Math.PI * TUBE.arc, 0, -300, axis, ph);
  assert.ok(Math.hypot(out[0] - top[0], out[1] - top[1]) < 1e-9, 'both ends of the circumference meet at the roof');
  bendOf(out, tubePath(-300, ph) + (Math.PI / 2) * TUBE.arc, 0, -300, axis, ph);
  assert.ok(Math.abs(out[0] - tubePath(-300, ph) - (TUBE.a - pushAt(0, -300))) < 1e-9, 'the side is a half width out');
  assert.ok(floor < axis && out[1] > floor, 'the floor lies under the axis');
  // past the circumference the wall stays at the roof (the ring's far vertices fold into the seam)
  bendOf(out, tubePath(-300, ph) + 200, 0, -300, axis, ph);
  assert.ok(Math.hypot(out[0] - top[0], out[1] - top[1]) < 1e-9, 'beyond the circumference: the roof');
  // z is the flight's
  assert.equal(bendOf(out, 5, 3, -123.5, axis, ph)[2], -123.5);
  // the land's height pushes the wall inward, never outward, by at most relief + rib
  for (const h of [0, 4, 9, 18, 60]) {
    for (let u = -40; u <= 40; u += 8) {
      const z = -77;
      bendOf(out, tubePath(z, ph) + u, h, z, axis, ph);
      const r = Math.hypot((out[0] - tubePath(z, ph)) / TUBE.a, (out[1] - axis) / TUBE.b);
      assert.ok(r <= 1 + 1e-9, `h ${h} u ${u}: outside the ellipse (${r})`);
      assert.ok(r >= 1 - (TUBE.relief + TUBE.ribDepth) / TUBE.b - 1e-9, `h ${h} u ${u}: pushed too far (${r})`);
    }
  }
  // higher land pushes further in at the same place
  bendOf(out, tubePath(0, ph) + 10, 0, 0, axis, ph);
  const low = Math.hypot(out[0] - tubePath(0, ph), out[1] - axis);
  bendOf(out, tubePath(0, ph) + 10, 20, 0, axis, ph);
  assert.ok(Math.hypot(out[0] - tubePath(0, ph), out[1] - axis) < low - 2, 'a hill bulges into the tube');
});

ok('the_flight_floor_is_the_bend_of_flat_ground', () => {
  const axis = 12;
  for (const z of [-5, -321.7, -2000.2]) {
    for (let u = -0.45 * Math.PI * TUBE.arc; u <= 0.45 * Math.PI * TUBE.arc; u += 3) {
      // flat ground at h = 0 with no rib (z on a rib's trough)
      const zt = Math.round(z / TUBE.ribEvery) * TUBE.ribEvery + TUBE.ribEvery / 2;
      bendOf(out, tubePath(zt, ph) + u, 0, zt, axis, ph);
      const floor = tubeFloor(out[0], zt, axis, ph);
      assert.ok(floor >= out[1] - 1e-6, `the flight's floor is never under the wall: ${floor} vs ${out[1]}`);
      assert.ok(floor - out[1] <= TUBE.relief + TUBE.ribDepth + 0.6, `and within the bulge's reach: ${floor - out[1]}`);
    }
  }
  // beyond the lower wall the height is the axis'
  assert.equal(tubeFloor(tubePath(3, ph) + TUBE.a * 2, 3, axis, ph), axis);
});

/** The seam the layers make over real terrain, with the tube's runtime on it. */
const tubeRun = (seed, kind = 'tunnel') => {
  const t = createTerrain(seed);
  const ctx = { scene: { add() {}, remove() {} }, terrain: { height: t.height, riverX: t.riverX, flightX: t.riverX, flightY: () => 0 } };
  const rt = createWorldRuntime(ctx);
  rt.select(kind);
  rt.build(seed);
  return { t, ctx, rt };
};

const wallBuf = [0, 0, 0];
/** The camera's distance from the axis over the real bent wall's at its angle (land height and rib included): < 1 inside. */
const wallShare = (land, o, read, phs) => {
  const { axisY, axisX } = read;
  const p = tubePath(o.z, phs) + axisX;
  const ang = Math.max(-Math.PI, Math.min(Math.PI, Math.atan2(o.x - p, -(o.y - axisY))));
  const x = p + ang * TUBE.arc;
  bendOf(wallBuf, x, land.height(x, o.z), o.z, axisY, phs, axisX);
  return Math.hypot(o.x - p, o.y - axisY) / Math.hypot(wallBuf[0] - p, wallBuf[1] - axisY);
};

const step = (rig, terrain, i, section, extra = {}) => rig.step(1 / 30, {
  motion: 'full', features: { loud: 0.45 }, cues: {},
  director: { section, groove: { energy: 0.4, bar: (i / 30) % 1, kick: 0 }, beat: i / 15 },
  events: [], aspect: 1.6, terrain, ...extra,
});

ok('the_camera_stays_inside_the_tube_for_60_s_on_every_section', () => {
  let worst = 0;
  let nearest = 9;
  for (const seed of [7, 8, 3, 12.34, 55.5]) {
    for (const section of ['intro', 'build', 'drop', 'break']) {
      const { t, ctx, rt } = tubeRun(seed);
      const mod = rt.module;
      const rig = createRig({ seed });
      for (let i = 0; i < 1800; i++) {
        // the drag's swing leans out, both ways, in the middle of the run
        const swing = i > 600 && i < 1200 ? { x: i % 400 < 200 ? 1 : -1, y: i % 300 < 150 ? 1 : -1 } : { x: 0, y: 0 };
        step(rig, ctx.terrain, i, section, { swing });
        const cam = rig.cam;
        rt.update({ cam, dt: 1 / 30, u: { light: 1 }, budget: {} });
        // the camera (its look-at point is only an aim: it may lie in the floor): inside the real wall, bulges and ribs in
        const r = wallShare(t, cam, mod.read(), tubePhases(seed));
        worst = Math.max(worst, r);
        assert.ok(r < 1, `seed ${seed} ${section} step ${i}: outside the tube (${r.toFixed(3)})`);
        // and over the floor the flight reads
        nearest = Math.min(nearest, cam.y - ctx.terrain.height(cam.x, cam.z));
      }
    }
  }
  assert.ok(nearest >= 1.3 - 1e-9, `the camera keeps the flight's own least clearance over the tube's floor, bulges included (${nearest.toFixed(2)})`);
  console.log(`   (worst share of the wall ${worst.toFixed(3)}, least height over the floor ${nearest.toFixed(2)})`);
});

ok('the_camera_stays_inside_the_tube_through_the_timewarp_moments', () => {
  let worst = 0;
  for (let sd = 1; sd <= 20; sd++) {
    const seed = sd * 3.3;
    const { t, ctx, rt } = tubeRun(seed);
    const phs = tubePhases(seed);
    const rig = createRig({ seed });
    const tw = createTimewarp();
    const u = { time: 0, gt: 0, light: 1 };
    for (const kind of ['bullet', 'rewind', 'planet']) {
      for (let rep = 0; rep < 3; rep++) {
        const base = sd * 1000 + rep * 300;
        for (let i = 0; i < 300; i++) {
          step(rig, ctx.terrain, base + i, 'drop');
          const on = i >= 120 && i < 240;
          const V = { moment: on ? { kind, age: (i - 120) / 30, dur: 4, seed: sd * 7 + rep, k: 1 } : { kind: null }, warp: { kind: null } };
          const o = tw.step(1 / 30, { cam: rig.cam, u, t: (base + i) / 30, V, events: [], director: null, terrain: ctx.terrain, gapS: 0 });
          rt.update({ cam: o.cam, dt: o.dt, u: { light: 1 }, budget: {} });
          if (!on) continue;
          const r = wallShare(t, o.cam, rt.module.read(), phs);
          worst = Math.max(worst, r);
          assert.ok(r < 1, `seed ${seed} ${kind} ${rep} step ${i}: outside the tube (${r.toFixed(3)})`);
        }
      }
    }
  }
  console.log(`   (bullet, rewind, planet: worst share of the wall ${worst.toFixed(3)})`);
});

ok('the_axis_follows_the_camera_and_never_far_from_it', () => {
  const a = createAxis();
  a.step(0, 30);
  assert.equal(a.axisY, 30 + TUBE.below * TUBE.b, 'the first step is at the camera');
  let prev = a.axisY;
  for (let i = 0; i < 90; i++) {
    a.step(1 / 30, 30 + Math.min(i, 40));
    assert.ok(Math.abs(a.held - (30 + Math.min(i, 40))) <= TUBE.hold + 1e-9, 'within the hold');
    assert.ok(a.axisY >= prev - 1e-9, 'it follows a rise');
    prev = a.axisY;
  }
  // slow: after a jump it eases, with `hold` as the bound
  const b = createAxis();
  b.step(0, 10);
  b.step(1 / 30, 50);
  assert.ok(b.held < 50 && b.held >= 50 - TUBE.hold - 1e-9);
});

ok('the_approach_move_is_still_at_both_ends_and_in_the_table', () => {
  assert.equal(MOVES.approach, approachMove, 'the journey table has the tunnel\'s move');
  const pose = () => ({ x: 1, y: 8, z: -500, lookX: 2, lookY: 5, lookZ: -534, fov: 55, roll: 0.01 });
  for (const k of [0, 1]) {
    const p = pose();
    approachMove(p, k, false, 3);
    assert.deepEqual(p, pose(), `no offset at k ${k}`);
  }
  const mid = pose();
  approachMove(mid, 0.5, false, 3);
  assert.ok(mid.z < -505 && mid.fov > 62 && mid.y < 8, 'in the middle the camera rushes on, dips and the lens opens');
  // no step of the move itself above half a unit in a 30th of a second at the longest journey length
  let worst = 0;
  let prev = null;
  for (let i = 0; i <= 240; i++) {
    const p = pose();
    approachMove(p, i / 240, false, 3);
    if (prev) worst = Math.max(worst, Math.hypot(p.x - prev.x, p.y - prev.y, p.z - prev.z) * (240 / 8) / 30);
    prev = p;
  }
  assert.ok(worst < 0.4, `the move's own step in 1/30 s: ${worst.toFixed(3)}`);
});

/** A flight from the ground of `seed` into a tunnel, or out of it (`reverse`), over `dur` seconds: what flies, the two lands and the journey. */
function approachOf(seed, reverse, dur, shot = null) {
  const gt = createTerrain(seed);
  const ground = { height: gt.height, riverX: gt.riverX, flightX: gt.riverX, flightY: () => 0 };
  const tube = tubeRun(seed + 1);
  const ends = [ground, tube.ctx.terrain];
  const [from, to] = reverse ? ends.reverse() : ends;
  return {
    rig: createRig({ seed, force: shot ? { shot } : null }), gt, tube, from, to, cam: createJourneyCam(),
    J: { kind: 'approach', from: 'ground', to: 'tunnel', reverse, age: 0, dur, k: 0, switched: false },
  };
}

ok('the_approach_journey_is_continuous_through_the_rig_and_the_terrain_swap', () => {
  assert.deepEqual(journeyBetween('ground', 'tunnel'), { kind: 'approach', reverse: false });
  assert.deepEqual(journeyBetween('tunnel', 'ground'), { kind: 'approach', reverse: true });
  for (const seed of [7, 8, 12.34]) {
    for (const reverse of [false, true]) {
      for (const dur of [8, 12]) {
        const {
          rig, tube, from, to, cam, J,
        } = approachOf(seed, reverse, dur);
        let terrain = from;
        let epoch = 0;
        let swap = false;
        let prev = null;
        let worst = 0;
        let cut = false; // (flying out the picture is cut at the change, and the camera with it: that one step is not counted)
        const follow = (rt) => rt.update({ cam: rig.cam, dt: 1 / 30, u: { light: 1 }, budget: {} });
        for (let i = 0; i < 90; i++) {
          step(rig, terrain, i, 'build');
          if (reverse) follow(tube.rt);
        }
        const steps = Math.round(dur * 30) + 60;
        for (let i = 0; i < steps; i++) {
          cut = swap && reverse;
          if (swap) { terrain = to; epoch++; swap = false; }
          J.age = i / 30;
          J.k = Math.min(1, J.age / dur);
          step(rig, terrain, 90 + i, 'build');
          if (terrain === tube.ctx.terrain) follow(tube.rt);
          const o = cam.pose(rig.cam, J.k < 1 ? J : { kind: null }, i / 30, epoch);
          if (J.k >= 0.5 && terrain === from) swap = true;
          if (cut) assert.ok(Math.abs(o.x - rig.cam.x) < 1e-6 && Math.abs(o.z - rig.cam.z) < 13, 'outside from the first frame on');
          if (prev && !cut) {
            worst = Math.max(worst, Math.hypot(o.x - prev.x, o.y - prev.y, o.z - prev.z),
              Math.hypot(o.lookX - prev.lookX, o.lookY - prev.lookY, o.lookZ - prev.lookZ));
          }
          prev = { x: o.x, y: o.y, z: o.z, lookX: o.lookX, lookY: o.lookY, lookZ: o.lookZ };
        }
        assert.ok(worst <= 2, `seed ${seed}${reverse ? ' reverse' : ''} ${dur} s: the camera stepped ${worst.toFixed(2)} u`);
      }
    }
  }
  // the runner's own camera path too
  const run = createJourney();
  let last = null;
  for (let i = 0; i < 300; i++) {
    const o = run.step(1 / 30, { from: 'ground', to: 'tunnel', cam: { x: 0, y: 6, z: -30 * (i / 30), lookX: 0, lookY: 4, lookZ: -30 * (i / 30) - 34, fov: 55, roll: 0 }, t: i / 30 });
    if (last) assert.ok(Math.hypot(o.cam.x - last.x, o.cam.y - last.y, o.cam.z - last.z) <= 2);
    last = { x: o.cam.x, y: o.cam.y, z: o.cam.z };
    if (o.done) break;
  }
});

/** The approach journey on real terrain, as the page runs it: `look(o, k, terrain, inTube)` sees each camera. */
const approachRuns = (look, shot = null) => {
  let runs = 0;
  for (let s = 1; s <= 30; s++) {
    for (const dur of [8, 12]) {
      for (const reverse of [false, true]) {
        runs++;
        const seed = s * 2.71;
        const {
          rig, gt, tube, from, to, cam, J,
        } = approachOf(seed, reverse, dur, shot);
        let terrain = from;
        let epoch = 0;
        let swap = false;
        const follow = (c) => tube.rt.update({ cam: c, dt: 1 / 30, u: { light: 1 }, budget: {} });
        for (let i = 0; i < 300 + s * 37; i++) {
          step(rig, terrain, i, 'build');
          if (reverse) follow(rig.cam);
        }
        for (let i = 0; i < Math.round(dur * 30) + 60; i++) {
          if (swap) { terrain = to; epoch++; swap = false; }
          J.age = i / 30;
          J.k = Math.min(1, J.age / dur);
          step(rig, terrain, 900 + i, 'build');
          if (J.k >= 0.5 && terrain === from) swap = true;
          const o = cam.pose(rig.cam, J.k < 1 ? J : { kind: null }, i / 30, epoch, terrain);
          const inTube = terrain === tube.ctx.terrain;
          if (inTube) follow(o);
          look({ o, k: J.k, inTube, tube, ground: gt, seed: seed + 1, label: `seed ${seed.toFixed(2)} ${dur} s${reverse ? ' reverse' : ''}` });
        }
      }
    }
  }
  return runs;
};

ok('the_camera_stays_inside_the_tube_through_the_approach_on_both_sides_of_the_cover', () => {
  let worst = 0;
  const runs = approachRuns(({ o, k, inTube, tube, seed, label }) => {
    if (!inTube || (k <= 0.54 && k >= 0.46)) return;
    const r = wallShare(tube.t, o, tube.rt.module.read(), tubePhases(seed));
    worst = Math.max(worst, r);
    assert.ok(r < 1, `${label} k ${k.toFixed(2)}: the camera is outside the bent wall (${r.toFixed(2)} of its radius)`);
  });
  console.log(`   (${runs} runs, worst share of the wall ${worst.toFixed(3)})`);
});

ok('the_camera_never_dips_under_the_ground_the_journey_leaves_it_over', () => {
  let worst = 0;
  approachRuns(({ o, inTube, ground, label, k }) => {
    if (inTube) return;
    const room = o.y - ground.height(o.x, o.z) - CLEAR;
    worst = Math.min(worst, room);
    assert.ok(room >= -1e-9, `${label} k ${k.toFixed(2)}: ${(-room + CLEAR).toFixed(1)} u under the ground's clearance line`);
  });
  console.log(`   (least room over the clearance line ${worst.toFixed(3)})`);
});

ok('a_forced_shot_never_takes_the_journey_camera_under_the_ground_after_the_start_ease', () => {
  // the picks must not hide the floor: each shot runs the approach, in both directions, with the rig well over the line
  let worst = 0;
  let runs = 0;
  for (const shot of ['skim', 'race', 'chase', 'track', 'handheld']) {
    runs += approachRuns(({ o, inTube, ground, label, k }) => {
      if (inTube || k < 0.05) return; // the start ease (FLOOR_EASE frames of the shortest journey)
      const room = o.y - ground.height(o.x, o.z) - CLEAR;
      worst = Math.min(worst, room);
      assert.ok(room >= -1e-9, `${shot} ${label} k ${k.toFixed(2)}: ${(-room + CLEAR).toFixed(1)} u under the ground's clearance line`);
    }, shot);
  }
  console.log(`   (${runs} runs, least room over the clearance line ${worst.toFixed(3)})`);
});

ok('every_journey_keeps_its_camera_over_the_land_both_ways_between_different_seeds', () => {
  const mods = createModules();
  const seamOf = (kind, seed, floorAt = null) => {
    const t = createTerrain(seed);
    const seam = { height: t.height, riverX: t.riverX, floorAt };
    const f = kind === 'ground' ? null : mods[kind].flight(seam);
    seam.flightX = f?.flightX ?? ((z) => seam.riverX(z));
    seam.flightY = f?.flightY ?? (() => 0);
    return seam;
  };
  let worst = Infinity;
  let runs = 0;
  for (const [kind, mod] of Object.entries(mods)) {
    if (!mod.journey) continue;
    const { from, kind: jk } = mod.journey;
    for (const reverse of [false, true]) {
      for (let s = 1; s <= 20; s++) {
        runs++;
        const a = reverse ? kind : from;
        const b = reverse ? from : kind;
        const first = seamOf(a, s);
        const second = seamOf(b, s * 7.31 + 0.5);
        const rig = createRig({ seed: s });
        const cam = createJourneyCam();
        const free = createJourneyCam();
        const dur = JOURNEYS[jk].dur;
        const J = { kind: jk, from, to: kind, reverse, age: 0, dur, k: 0, switched: false };
        let terrain = first;
        let epoch = 0;
        let last = null;
        const warm = 30 * (20 + (s % 7) * 9);
        for (let i = 0; i < warm; i++) step(rig, terrain, i, 'build');
        for (let i = 0; i < Math.round(dur * 30) + 60; i++) {
          J.k = Math.min(1, i / 30 / dur);
          if (J.k >= 0.5 && terrain === first) { terrain = second; epoch++; }
          step(rig, terrain, warm + i, 'build');
          const now = J.k < 1 ? J : { kind: null };
          const f = free.pose(rig.cam, now, i / 30, epoch, null);
          const fx = f.x;
          const fy = f.y;
          const fz = f.z;
          const o = cam.pose(rig.cam, now, i / 30, epoch, terrain);
          const was = last;
          last = { x: o.x, z: o.z };
          if (J.k >= 1) continue;
          // the floor's ease (vj/journey.js floorCap): in the FLOOR_EASE frames nearest an end the lift over the camera
          // with no floor is at most FLOOR_RATE a frame + FLOOR_SLOPE a unit it is held back from it
          const frames = 30 * dur * Math.min(J.k, 1 - J.k);
          const behind = was ? Math.hypot(fx - was.x, fz - was.z) : 0;
          const ease = frames < FLOOR_EASE ? FLOOR_RATE * frames + FLOOR_SLOPE * behind : Infinity;
          const line = terrain.height(o.x, o.z) + CLEAR;
          const room = o.y - (line > fy ? Math.min(line, fy + ease) : line);
          worst = Math.min(worst, room);
          assert.ok(room >= -1e-9, `${jk}${reverse ? ' reverse' : ''} seed ${s} k ${J.k.toFixed(2)}: ${(-room + CLEAR).toFixed(1)} u under the land`);
        }
      }
    }
  }
  assert.ok(runs >= 14, `every journey kind in the tree ran (${runs})`);
  // a world's own floor (the sky's sea level) holds the camera too
  const seam = seamOf('ground', 3, (x, z) => 90 + Math.sin(x * 0.01 + z * 0.02) * 5);
  const cam = createJourneyCam();
  const J = { kind: 'approach', from: 'ground', to: 'tunnel', reverse: false, age: 0, dur: 8, k: 0.3, switched: false };
  const rig = createRig({ seed: 3 });
  for (let i = 0; i < 60; i++) step(rig, seam, i, 'build');
  const o = cam.pose(rig.cam, J, 0, 0, seam);
  assert.ok(o.y >= seam.floorAt(o.x, o.z) + FLOOR_CLEAR - 1e-9, 'over the world\'s own floor');
  console.log(`   (${runs} runs, least room over the land line ${worst.toFixed(3)})`);
});

ok('a_world_tunnel_still_is_the_same_whatever_came_before', () => {
  const still = (rt, ctx, seed, t) => {
    rt.build(seed);
    const rig = createRig({ seed });
    for (let i = 0; i < t * 30; i++) step(rig, ctx.terrain, i, 'intro');
    rt.update({ cam: rig.cam, dt: 0, u: { light: 1 }, budget: {} });
    return { camY: rig.cam.y, camX: rig.cam.x, camZ: rig.cam.z, ...rt.module.read() };
  };
  const mk = () => {
    const t = createTerrain(7);
    const ctx = { scene: { add() {}, remove() {} }, terrain: { height: t.height, riverX: t.riverX, flightX: t.riverX, flightY: () => 0 } };
    const rt = createWorldRuntime(ctx);
    rt.select('tunnel');
    return { rt, ctx };
  };
  const a = mk();
  const fresh = still(a.rt, a.ctx, 7, 20);
  const b = mk();
  b.rt.build(7);
  b.rt.update({ cam: { x: 30, y: 45, z: -50 }, dt: 0, u: {}, budget: {} });
  const after = still(b.rt, b.ctx, 7, 20);
  const again = still(b.rt, b.ctx, 7, 20);
  assert.deepEqual({ ...after }, { ...fresh }, 'after a live frame');
  assert.deepEqual({ ...again }, { ...fresh }, 'twice in a row');
  // before the first update of a visit the flight reads the flat ground's floor
  const c = mk();
  c.rt.build(7);
  c.rt.update({ cam: { x: 30, y: 45, z: -50 }, dt: 0, u: {}, budget: {} });
  c.rt.build(7);
  assert.equal(c.ctx.terrain.height(5, -40), 0, 'a fresh visit has a fixed floor until its first update');
});

ok('the_world_installs_its_line_and_height_and_puts_them_back', () => {
  const t = createTerrain(7);
  const ctx = { scene: { add() {}, remove() {} }, terrain: { height: t.height, riverX: t.riverX, flightX: t.riverX, flightY: () => 0 } };
  const own = ctx.terrain.height;
  const rt = createWorldRuntime(ctx);
  rt.select('tunnel');
  rt.build(7);
  assert.notEqual(ctx.terrain.height, own, 'the flight reads the tube\'s floor');
  assert.equal(ctx.terrain.flightX(-100), tubePath(-100, tubePhases(7)), 'the tube\'s flight line');
  assert.equal(ctx.terrain.flightY(-100), 0);
  assert.deepEqual([...rt.off], ['river', 'flora', 'beacons', 'marks', 'objects']);
  rt.build(7);
  rt.select('ground');
  assert.equal(ctx.terrain.height, own, 'the land\'s height is back when the world is left');
  rt.select('tunnel');
  rt.build(9);
  rt.dispose();
  assert.equal(ctx.terrain.height, own, 'and after a dispose');
  rt.select('ground');
  rt.build(9);
  assert.equal(ctx.terrain.flightX(-100), ctx.terrain.riverX(-100), 'the ground flies the river again');
  assert.deepEqual(moduleOf('tunnel').journey, { from: 'ground', kind: 'approach' });
});

ok('the_tube_is_pure_and_nothing_per_frame_allocates', () => {
  const dir = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url);
  const world = readFileSync(new URL('worlds/tunnel.js', dir), 'utf8');
  const tsl = readFileSync(new URL('tsl/tunnel.js', dir), 'utf8');
  for (const [name, text] of [['worlds/tunnel.js', world], ['tsl/tunnel.js', tsl]]) {
    const code = text.replace(/\/\/.*$/gm, '');
    assert.ok(!/Math\.random|Date\.now|performance\.now|new Date/.test(code), `${name} is pure`);
  }
  // the bodies that run each frame: `update`, `createAxis().step`, `bendOf`, `tubeFloor`, `approachMove`
  const heads = ['update(ctx, frame)', 'step(dt, camY, relX = 0)', 'export function bendOf', 'export function tubeFloor',
    'export function approachMove'];
  for (const head of heads) {
    const b = blockOf(world, head);
    // a literal object or array, `new`, a closure: each allocates
    assert.ok(!/(\bnew\b|=>|\[[^\]]*\]\s*[,;)]|[=(:,]\s*\{)/.test(b.slice(1)), `${head} allocates: ${b}`);
  }
  // the heap does not grow either: 200k steps of the update and the bend
  const rt = tubeRun(7);
  const frame = { cam: { y: 8 }, dt: 1 / 30, u: { light: 1 }, budget: {} };
  const gc = () => { v8.setFlagsFromString('--expose-gc'); runInNewContext('gc')(); };
  gc();
  const before = process.memoryUsage().heapUsed;
  for (let i = 0; i < 200000; i++) {
    frame.cam.y = 8 + Math.sin(i * 0.01);
    rt.rt.update(frame);
    bendOf(out, i * 0.01, 3, -i, 20, ph);
  }
  gc();
  assert.ok(process.memoryUsage().heapUsed - before < 1e6, 'no per-step garbage');
});

// the camera roams the tube
const { TUBE_SHOTS } = await import('../../../bins/svolderd/web/themes/voidgarden/motion.js');

ok('the_camera_roams_the_cross_section_centred_on_the_axis_looking_down_the_tube', () => {
  const SECTIONS = ['intro', 'build', 'drop', 'break'];
  const stat = (xs) => {
    const m = xs.reduce((a, b) => a + b, 0) / xs.length;
    return { mean: m, sd: Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length), lo: Math.min(...xs), hi: Math.max(...xs) };
  };
  for (const seed of [7, 12.34, 55.5]) {
    const { t, ctx, rt } = tubeRun(seed);
    const phs = tubePhases(seed);
    const rig = createRig({ seed });
    const rx = [];
    const ry = [];
    let widest = 0;
    let worst = 0;
    // 8 minutes: every section several times, a peak now and then
    for (let i = 0; i < 30 * 480; i++) {
      const sec = SECTIONS[Math.floor(i / 600) % 4];
      rig.step(1 / 30, {
        motion: 'full', features: { loud: 0.2 + 0.5 * Math.sin(i / 700) ** 2, flux: 0.1 }, cues: {},
        director: { section: sec, sections: Math.floor(i / 600), groove: { energy: 0.4, bar: (i / 30) % 1, kick: 0 }, beat: i / 15 },
        events: i % 337 === 0 ? [{ type: 'peak' }] : [], aspect: 1.6, terrain: ctx.terrain,
      });
      rt.update({ cam: rig.cam, dt: 1 / 30, u: { light: 1 }, budget: {} });
      assert.ok(TUBE_SHOTS.includes(rig.shotName()), `${rig.shotName()} looks down the tube`);
      if (i < 30 * 8) continue;
      const c = rig.cam;
      const read = rt.module.read();
      rx.push(c.x - (tubePath(c.z, phs) + read.axisX));
      ry.push(c.y - read.axisY);
      // the view against the tube's axis (its direction along the flight line)
      const dx = c.lookX - c.x;
      const dy = c.lookY - c.y;
      const dz = c.lookZ - c.z;
      const ax = (tubePath(c.z - 1, phs) - tubePath(c.z + 1, phs)) / 2;
      const cos = (dx * ax + dz * -1) / (Math.hypot(dx, dy, dz) * Math.hypot(ax, 0, -1));
      worst = Math.max(worst, (Math.acos(Math.min(1, cos)) * 180) / Math.PI);
      widest = Math.max(widest, wallShare(t, c, read, phs));
    }
    const sx = stat(rx);
    const sy = stat(ry);
    assert.ok(Math.abs(sx.mean) < 2.5 && Math.abs(sy.mean) < 2.5, `seed ${seed}: centred on average (${sx.mean.toFixed(2)}, ${sy.mean.toFixed(2)})`);
    assert.ok(sx.sd > 5 && sy.sd > 3.5, `seed ${seed}: the spread covers the section (sd ${sx.sd.toFixed(1)}, ${sy.sd.toFixed(1)})`);
    assert.ok(sx.hi - sx.lo > 22 && sy.hi - sy.lo > 14, `seed ${seed}: ranges ${sx.lo.toFixed(0)}..${sx.hi.toFixed(0)}, ${sy.lo.toFixed(0)}..${sy.hi.toFixed(0)}`);
    assert.ok(worst <= 30, `seed ${seed}: the view stays within 30 degrees of the axis (${worst.toFixed(1)})`);
    assert.ok(widest < 1, `seed ${seed}: and inside the wall (${widest.toFixed(2)})`);
    console.log(`   (seed ${seed}: mean ${sx.mean.toFixed(2)}, ${sy.mean.toFixed(2)}; sd ${sx.sd.toFixed(1)}, ${sy.sd.toFixed(1)}; view at most ${worst.toFixed(1)} deg)`);
  }
});

ok('the_tubes_roam_is_the_motion_levels_share_and_the_axis_does_not_follow_it', () => {
  const run = (motion) => {
    const { ctx, rt } = tubeRun(9);
    const rig = createRig({ seed: 9, force: { shot: 'dutch' } });
    const ys = [];
    const rel = [];
    for (let i = 0; i < 30 * 120; i++) {
      step(rig, ctx.terrain, i, 'build', { motion });
      rt.update({ cam: rig.cam, dt: 1 / 30, u: { light: 1 }, budget: {} });
      if (i > 150) rel.push(rig.cam.y - rt.module.read().axisY);
      ys.push(rig.cam.y);
    }
    return Math.max(...rel) - Math.min(...rel);
  };
  const full = run('full');
  const calm = run('calm');
  const still = run('still');
  assert.ok(still < 3 && calm > still && full > calm * 1.3, `Still sits at the axis, Calm roams less than Full (${still.toFixed(1)}, ${calm.toFixed(1)}, ${full.toFixed(1)})`);
});

// ---------------------------------------------------------------- the shape: forms, curve, rings, streaks, windows, forks

const DT = 1 / 30;
const stepIn = (o = {}) => ({
  live: true, level: 1, events: null, loud: 0.5, bass: 0.6, camZ: 0, ...o,
});
const shapeOf = (seed = 7, form = null, win = null) => {
  const sh = createShape();
  sh.reset(seed);
  sh.force(form, win);
  return sh;
};
const count = (a) => a.reduce((n, v) => n + (v > 0 ? 1 : 0), 0);

ok('every_section_form_bends_inside_the_ellipse_and_round_is_todays_output_exactly', () => {
  const axis = 31;
  for (const [fi, form] of FORMS.entries()) {
    const sh = shapeOf(7, form);
    for (const z of [-300, -77, 5.5]) {
      for (let u = -Math.PI * TUBE.arc; u <= Math.PI * TUBE.arc; u += 3) {
        for (const h of [0, 9, 40]) {
          bendOf(out, tubePath(z, ph) + u, h, z, axis, ph, 0, sh);
          const r = Math.hypot((out[0] - tubePath(z, ph)) / TUBE.a, (out[1] - axis) / TUBE.b);
          assert.ok(r <= 1 + 1e-9, `${form}: outside the bounding ellipse (${r})`);
          assert.ok(r >= FORM_MIN[fi] - (TUBE.relief + TUBE.ribDepth) / TUBE.b - 1e-9, `${form}: pulled in too far (${r})`);
          if (form === 'round') {
            const was = [...bendOf(out, tubePath(z, ph) + u, h, z, axis, ph)];
            assert.deepEqual(bendOf(out, tubePath(z, ph) + u, h, z, axis, ph, 0, sh), was, 'round with a shape is the bare bend, bit for bit');
          }
        }
      }
    }
  }
  // the forms differ: the square's diagonal reaches the ellipse, its flat sits inside it
  const sq = shapeOf(7, 'square');
  assert.ok(sectionScale(sq.w, 0) < 0.85 && sectionScale(sq.w, Math.PI / 4) > 0.99);
  // the section closes at the roof for every form (both ends of the circumference meet)
  for (const form of FORMS) {
    const sh = shapeOf(7, form);
    bendOf(out, tubePath(-300, ph) + Math.PI * TUBE.arc, 0, -300, 0, ph, 0, sh);
    const a = [...out];
    bendOf(out, tubePath(-300, ph) - Math.PI * TUBE.arc, 0, -300, 0, ph, 0, sh);
    assert.ok(Math.hypot(out[0] - a[0], out[1] - a[1]) < 1e-9, `${form}: the roof closes`);
  }
});

// the wall's vertex function on plain numbers: the shader's own words, worked out here (what only a colour reads is a stand-in that does nothing)
const { read, words } = await import('./fixtures/tsl-numbers.mjs');
const { createTunnelNodes } = await import('../../../bins/svolderd/web/themes/voidgarden/tsl/tunnel.js');
const THREE = await import('../../../bins/svolderd/web/themes/voidgarden/vendor/three.webgpu.js');
/** `(x, h, z) => [x, y, z]`: where the shader puts a point of the land, in the phases `ph`, round an axis `axis` high, `off` to the side, in the shape `sh`. */
function shaderWall(ph, axis, off, sh) {
  const { float } = words;
  Object.getPrototypeOf(float(0)).oneMinus ??= function oneMinus() { return float(1).sub(this); };
  const none = new Proxy(function none() {}, { get: (_, key) => (key === Symbol.toPrimitive ? () => 0 : key === 'then' ? undefined : none), apply: () => none });
  const S = new Proxy({
    ...words, clamp: (x, a, b) => float(x).clamp(a, b), mod: (a, b) => a.mod(b),
    smoothstep: (a, b, x) => { const t = float(x).sub(a).div(float(b).sub(a)).clamp(0, 1); return t.mul(t).mul(float(3).sub(t.mul(2))); },
  }, { get: (known, key) => known[key] ?? none });
  const nodes = createTunnelNodes({ S, T: THREE, u: new Proxy({}, { get: () => none }) }, TUBE);
  nodes.setPhases(ph);
  nodes.setShape(sh);
  nodes.axisY.value = axis;
  nodes.axisX.value = off;
  return (x, h, z) => read(nodes.vertex(words.vec3(x, h, z)));
}

ok('the_shader_bends_the_wall_as_the_script_does_and_its_two_halves_meet_at_the_roof', () => {
  for (const [i, form] of FORMS.entries()) {
    const phases = tubePhases(5 + i);
    const sh = shapeOf(7, form);
    // a tube that turns twice, with three rings running through it
    Object.assign(sh, { bend0: 0.3, rampN: 2 });
    sh.rampZ.set([-60, -190]);
    sh.rampD.set([0.5, -0.6]);
    sh.ringZ.set([-40, -160, -300]);
    sh.ringE.set([1, 0.6, 0.3]);
    const at = shaderWall(phases, 24, 1.7, sh);
    const line = (z) => tubePath(z, phases, sh.bendAt(z)) + 1.7;
    for (let k = 0; k < 600; k++) {
      const z = -k * 0.71;
      const h = 14 * Math.abs(Math.sin(k * 7.7));
      const x = line(z) + Math.sin(k * 12.9) * Math.PI * 1.1 * TUBE.arc;
      const got = at(x, h, z);
      bendOf(out, x, h, z, 24, phases, 1.7, sh);
      assert.ok(Math.hypot(got[0] - out[0], got[1] - out[1], got[2] - out[2]) < 1e-6, `${form}: the point ${x.toFixed(1)}, ${h.toFixed(1)}, ${z.toFixed(1)} is at ${got.map((v) => v.toFixed(2))} in the shader, at ${[...out].map((v) => v.toFixed(2))} in the script`);
      const [left, right] = [at(line(z) - Math.PI * TUBE.arc, 0, z), at(line(z) + Math.PI * TUBE.arc, h, z)];
      assert.ok(Math.hypot(left[0] - right[0], left[1] - right[1]) < 1e-6, `${form}, z ${z.toFixed(1)}: ${Math.hypot(left[0] - right[0], left[1] - right[1]).toFixed(2)} units apart at the roof`);
    }
  }
});

ok('the_flight_floor_clears_the_cameras_roam_in_every_form_and_the_round_floor_is_unchanged', () => {
  const axis = 12;
  const z = 3;
  for (const form of FORMS) {
    const sh = shapeOf(7, form);
    // the roam's core: an ellipse of 44 % of the half width by 50 % of the half height round the axis (motion.js ROAM_X, ROAM_Y)
    for (let k = 0; k < 64; k++) {
      const th = (k / 64) * Math.PI * 2;
      for (const r of [0.6, 1]) {
        const x = tubePath(z, ph) + r * TUBE.a * 0.44 * Math.cos(th);
        const y = axis + r * TUBE.b * 0.5 * Math.sin(th);
        assert.ok(tubeFloor(x, z, axis, ph, 0, sh) < y, `${form}: the floor is under the camera's roam (${th.toFixed(2)})`);
        // and the camera is inside the real wall (flat ground, no rib: the least reach)
        const phi = Math.atan2(x - tubePath(z, ph), -(y - axis));
        const edge = Math.hypot(TUBE.a * sectionScale(sh.w, phi) * Math.sin(phi), TUBE.b * sectionScale(sh.w, phi) * Math.cos(phi));
        assert.ok(Math.hypot(x - tubePath(z, ph), y - axis) < edge - TUBE.ribDepth - 0.5, `${form}: inside the wall`);
      }
    }
  }
  // the flight's height reference is the round tube's in every form: the form shapes the wall only (a floor that rose with the
  // form lifted the camera, the axis followed it and the climb never ended)
  for (const form of FORMS) {
    const sh = shapeOf(7, form);
    for (let x = -40; x <= 40; x += 2.5) assert.equal(tubeFloor(x, z, axis, ph, 0, sh), tubeFloor(x, z, axis, ph), `${form}: the round floor`);
  }
  const round = shapeOf(7, 'round');
  for (let x = -40; x <= 40; x += 2.5) assert.equal(tubeFloor(x, z, axis, ph, 0, round), tubeFloor(x, z, axis, ph), 'round: the same floor');
});

/** The camera's distance from the axis over the shaped wall's at its angle (land height and rib in): < 1 inside. */
const shapedShare = (land, o, read, phs, sh) => {
  const { axisY, axisX } = read;
  const p = tubePath(o.z, phs, sh.bend) + axisX;
  const ang = Math.atan2(o.x - p, -(o.y - axisY));
  let best = null;
  for (let k = -200; k <= 200; k++) {
    const phi = (k / 200) * Math.PI;
    const x = p + phi * TUBE.arc;
    bendOf(wallBuf, x, land.height(x, o.z), o.z, axisY, phs, axisX, sh);
    const d = Math.abs(Math.atan2(wallBuf[0] - p, -(wallBuf[1] - axisY)) - ang);
    if (best === null || d < best.d) best = { d, r: Math.hypot(wallBuf[0] - p, wallBuf[1] - axisY) };
  }
  return Math.hypot(o.x - p, o.y - axisY) / best.r;
};

ok('the_flight_does_not_climb_in_any_section_form_and_stays_off_the_shaped_wall', () => {
  const climbOf = {};
  for (const form of FORMS) {
    let worst = 0;
    let climb = 0;
    for (const seed of [7, 3, 55.5]) {
      for (const section of ['drop', 'break']) {
        const { t, ctx, rt } = tubeRun(seed);
        const sh = ctx.terrain.shape;
        sh.force(form, null);
        const rig = createRig({ seed });
        let first = 0;
        for (let i = 0; i < 1800; i++) {
          step(rig, ctx.terrain, i, section);
          rt.update({ cam: rig.cam, dt: 1 / 30, u: { light: 1, loud: 0.45, bass: 0.5 }, budget: {}, events: [], cues: {} });
          if (i === 60) first = rig.cam.y;
          if (i > 30 && i % 6 === 0) worst = Math.max(worst, shapedShare(t, rig.cam, rt.module.read(), tubePhases(seed), sh));
        }
        climb = Math.max(climb, rig.cam.y - first);
      }
    }
    climbOf[form] = climb;
    assert.ok(worst < 0.8, `${form}: the camera's share of the shaped wall stays under 0.8 (${worst.toFixed(3)})`);
  }
  for (const form of FORMS) assert.ok(climbOf[form] <= climbOf.round + 1, `${form}: climbs ${climbOf[form].toFixed(1)} units over 58 s against the round tube's ${climbOf.round.toFixed(1)}`);
  console.log(`   (climb over 58 s: ${FORMS.map((f) => `${f} ${climbOf[f].toFixed(1)}`).join(', ')})`);
});

ok('a_morph_is_continuous_and_forms_change_only_on_phrase_boundaries_with_a_hold_on_empty_events', () => {
  let changes = 0;
  const probe = [0, 0, 0];
  for (let seed = 1; seed <= 24; seed++) {
    const sh = shapeOf(seed);
    const formOnly = { w: sh.w, bendAt: () => 0, ripple: () => 0 };
    const prev = [0, 0];
    const was = [1, 0, 0, 0];
    let lastPhrase = -1e9;
    let t = 0;
    let beat = 0;
    for (let i = 0; i < 30 * 150; i++) {
      t = i * DT;
      const events = [];
      if (i === 0) {
        events.push({ type: 'section', section: 'drop' }); // the grid counts from a section's entry, which is a boundary itself
        lastPhrase = 0;
      }
      if (i % 15 === 0) {
        events.push({ type: 'beat', beat, bpm: 120 });
        if (beat % 4 === 0 && beat > 0 && (beat / 4) % GRID_BARS === 0) lastPhrase = t;
        beat++;
      }
      sh.step(DT, stepIn({ events, camZ: -i * 3 }));
      bendOf(probe, 5, 0, -50, 0, ph, 0, formOnly); // the wall at one depth: the form's morph alone (the bend is a function of depth)
      if (i > 0) {
        assert.ok(Math.hypot(probe[0] - prev[0], probe[1] - prev[1]) < 0.4, `seed ${seed} step ${i}: a jump of the wall`);
        const moved = sh.w.some((v, k) => v !== was[k]);
        if (moved) {
          changes++;
          // a morph runs at most two bars (2 s each at 120 bpm) from its phrase boundary
          assert.ok(t - lastPhrase <= 4 + 2 * DT, `seed ${seed}: the form moved ${(t - lastPhrase).toFixed(2)} s after a boundary`);
        }
      }
      prev[0] = probe[0];
      prev[1] = probe[1];
      for (let k = 0; k < 4; k++) was[k] = sh.w[k];
      assert.ok(Math.abs(sh.w[0] + sh.w[1] + sh.w[2] + sh.w[3] - 1) < 1e-9, 'the weights sum to one');
    }
  }
  assert.ok(changes > 100, `forms did change (${changes} steps)`);
  // a section event is a boundary too
  const sec = shapeOf(3);
  let seen = false;
  for (let i = 0; i < 400 && !seen; i++) {
    sec.step(DT, stepIn({ events: i % 60 === 0 ? [{ type: 'section', section: 'drop' }] : null }));
    seen = sec.form !== 0;
  }
  assert.ok(seen, 'a section boundary changes the form');
  // the empty-events fixture holds its form, bend and openings
  const hold = shapeOf(7);
  for (let i = 0; i < 6000; i++) hold.step(DT, stepIn({ events: [], camZ: -i }));
  assert.deepEqual([...hold.w], [1, 0, 0, 0]);
  assert.equal(hold.bend, 0);
  assert.equal(hold.form, 0);
  assert.equal(count(hold.openK.slice(0, 2)), 0);
  // a forced form is held through every boundary
  const forced = shapeOf(7, 'hex');
  for (let i = 0; i < 30 * 200; i++) forced.step(DT, stepIn({ events: i % 15 === 0 ? [{ type: 'beat', beat: i / 15, bpm: 120 }] : null }));
  assert.deepEqual([...forced.w], [0, 0, 1, 0]);
});

ok('the_bend_and_the_forks_never_leave_the_land_rings_reach', () => {
  const sh = shapeOf(7);
  for (const bend of [0, 0.3, 0.7, 1]) {
    let top = 0;
    let span = 0;
    for (let z = 0; z > -2000; z -= 5) {
      const x = tubePath(z, ph, bend);
      top = Math.max(top, Math.abs(x));
      for (let k = 0; k <= 330; k += 30) span = Math.max(span, Math.abs(x - tubePath(z - k, ph, bend)));
    }
    assert.ok(top <= TUBE.wave1 + TUBE.wave2 + 1e-9, `bend ${bend}: the line stays within the two waves' reach (${top})`);
    // the ring's circumference (arc * 2 pi) plus the line's drift over the 330 units the wall shows stays inside the ring's 72 each side
    assert.ok(span + Math.PI * TUBE.arc <= 72 + 1e-9, `bend ${bend}: the line's drift ${span.toFixed(1)} keeps the circumference in reach`);
  }
  assert.equal(tubePath(-123, ph, 0), TUBE.wave1 * Math.sin(-123 * ((Math.PI * 2) / TUBE.len1) + ph.p1) + TUBE.wave2 * Math.sin(-123 * ((Math.PI * 2) / TUBE.len2) + ph.p2));
  assert.equal(BEND.amp + (TUBE.wave1 + TUBE.wave2) * (1 - BEND.shrink), TUBE.wave1 + TUBE.wave2, 'the bend takes the share the two waves give up');
  // the forks: a plan cell each, on a side wall, 2.25 to 6.75 phrases (4 bars of 64 units) apart, the same for the same seed
  const a = {};
  const b = {};
  let prevZ = null;
  for (let c = -40; c < 0; c++) {
    forkCell(7, c, a);
    forkCell(7, c, b);
    assert.deepEqual(a, b, 'pure');
    assert.ok(Math.abs(a.ang) >= 1.05 && Math.abs(a.ang) <= 1.4 && a.half > 0, 'on a side wall');
    if (prevZ !== null) assert.ok(a.z - prevZ >= 0.5 * SHAPE.forkCell - 1 && a.z - prevZ <= 1.5 * SHAPE.forkCell + 1, `spacing ${a.z - prevZ}`);
    prevZ = a.z;
  }
});

ok('a_turn_of_the_bend_never_moves_the_line_inside_the_fill_window', () => {
  let turns = 0;
  let farMoved = 0;
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const phs = tubePhases(seed);
    const sh = shapeOf(seed);
    // the line the placed pieces stand on: each depth's value when it first came into the window ahead, held while it is in it
    const placed = new Map();
    let camZ = 0;
    let beat = 0;
    for (let i = 0; i < 30 * 240; i++) {
      camZ -= 22 * DT;
      const events = i === 0 ? [{ type: 'section', section: 'drop' }] : [];
      if (i % 15 === 0) {
        events.push({ type: 'beat', beat, bpm: 120 });
        beat++;
      }
      const before = sh.rampN;
      const far = tubePath(camZ - BEND.lead - BEND.ramp, phs, sh.bendAt(camZ - BEND.lead - BEND.ramp));
      sh.step(DT, stepIn({ events, camZ }));
      if (sh.rampN > before) {
        turns++;
        // the turn step itself: the line over the whole window is what it was
        for (let key = Math.ceil((camZ - WINDOW.ahead) / 4); key <= Math.floor((camZ + WINDOW.behind) / 4); key++) {
          const z = key * 4;
          const was = placed.get(key);
          if (was !== undefined) assert.equal(tubePath(z, phs, sh.bendAt(z)), was, `seed ${seed}: the turn moved the line at ${z.toFixed(0)}`);
        }
        if (tubePath(camZ - BEND.lead - BEND.ramp, phs, sh.bendAt(camZ - BEND.lead - BEND.ramp)) !== far) farMoved++;
      }
      for (let key = Math.ceil((camZ - WINDOW.ahead) / 4); key <= Math.floor((camZ + WINDOW.behind) / 4); key++) {
        const z = key * 4;
        const x = tubePath(z, phs, sh.bendAt(z));
        if (!placed.has(key)) placed.set(key, x);
        else assert.equal(x, placed.get(key), `seed ${seed} step ${i}: the line at ${z.toFixed(0)} moved while in the window`);
      }
      for (const key of placed.keys()) if (key * 4 > camZ + WINDOW.behind + 40) placed.delete(key);
    }
    assert.ok(sh.bend0 + sh.rampD[0] + sh.rampD[1] >= 0 && sh.bend0 + sh.rampD[0] + sh.rampD[1] <= 1 + 1e-9, 'the bend stays 0 to 1');
  }
  assert.ok(turns >= 8, `turns happened (${turns})`);
  assert.equal(farMoved, turns, 'every turn changes the line beyond the window');
});

ok('a_kick_ring_a_wall_ripple_and_the_streaks_fire_only_on_events_and_never_while_silent_paused_or_muted', () => {
  const kick = () => [{ type: 'kick', amp: 0.9 }];
  const beat = (n) => [{ type: 'beat', beat: n, bpm: 120 }];
  // no events: nothing
  const quiet = shapeOf(7);
  for (let i = 0; i < 900; i++) quiet.step(DT, stepIn({ camZ: -i * 3 }));
  assert.equal(count(quiet.ringE), 0);
  assert.equal(count(quiet.streakOn), 0);
  assert.equal(quiet.ripple(0), 0);
  // a kick: a ring, a ripple under it, then it ends on its own in its life
  const sh = shapeOf(7);
  sh.step(DT, stepIn({ events: kick(), camZ: -50 }));
  assert.equal(count(sh.ringE), 1);
  const at = sh.ringZ.find((_, i) => sh.ringE[i] > 0);
  assert.ok(sh.ripple(at) > 0.2 && sh.ripple(at + 200) < 1e-6, 'the ripple lies under the ring');
  bendOf(out, tubePath(at, ph) + 4, 0, at, 0, ph, 0, sh);
  const rippled = out[1];
  bendOf(out, tubePath(at, ph) + 4, 0, at, 0, ph, 0, shapeOf(7));
  assert.notEqual(rippled, out[1], 'the wall moves under the ring');
  for (let i = 0; i < Math.ceil((RING.life + 0.1) / DT); i++) sh.step(DT, stepIn({ camZ: -50 }));
  assert.equal(count(sh.ringE), 0, 'the ring ended');
  // a hail of kicks and beats: at most three rings and 24 streaks alive
  const hail = shapeOf(7);
  let mostR = 0;
  let mostS = 0;
  for (let i = 0; i < 600; i++) {
    hail.step(DT, stepIn({ events: [...kick(), ...beat(i)], camZ: -i }));
    mostR = Math.max(mostR, count(hail.ringE));
    mostS = Math.max(mostS, count(hail.streakOn));
  }
  assert.equal(mostR, RING.max);
  assert.ok(mostS > 0 && mostS <= SHAPE.streaks, `streaks ${mostS}`);
  // a loud passage, then a pause, a mute, or the events emptied: they end
  for (const cut of [{ live: false }, { events: [] }, { events: null }]) {
    const s2 = shapeOf(7);
    for (let i = 0; i < 90; i++) s2.step(DT, stepIn({ events: [...kick(), ...beat(i)], camZ: -i * 3 }));
    assert.ok(count(s2.ringE) > 0 && count(s2.streakOn) > 0, 'a burst is on');
    for (let i = 0; i < 15; i++) s2.step(DT, stepIn({ ...cut, camZ: -270 - i * 3 }));
    if (cut.live === false) assert.equal(count(s2.ringE) + count(s2.streakOn), 0, 'a pause or a mute ends them within half a second');
    for (let i = 15; i < 30 * 5; i++) s2.step(DT, stepIn({ ...cut, camZ: -270 - i * 3 }));
    assert.equal(count(s2.ringE), 0, `${JSON.stringify(cut)}: the rings ended`);
    assert.equal(count(s2.streakOn), 0, `${JSON.stringify(cut)}: the streaks ended`);
  }
  // silent, paused or muted from the start: events launch nothing
  const mute = shapeOf(7);
  for (let i = 0; i < 120; i++) mute.step(DT, stepIn({ live: false, events: [...kick(), ...beat(i)] }));
  assert.equal(count(mute.ringE) + count(mute.streakOn), 0);
  // Still (level 0) launch none and take down what is on; Calm (0.5) launches half
  const still = shapeOf(7);
  still.step(DT, stepIn({ events: kick() }));
  assert.equal(count(still.ringE), 1);
  still.step(DT, stepIn({ level: 0 }));
  assert.equal(count(still.ringE), 0, 'Still takes the ring down');
  const launches = (level) => {
    const s3 = shapeOf(7);
    let n = 0;
    for (let i = 0; i < 20; i++) {
      s3.step(DT, stepIn({ level, events: kick() }));
      n += count(s3.ringE) > 0 && s3.ringE.some((e) => e > 0.97 * s3.ringE.reduce((m, v) => Math.max(m, v), 0)) ? 1 : 0;
      for (let k = 0; k < 40; k++) s3.step(DT, stepIn({ level }));
    }
    return n;
  };
  assert.equal(launches(1), 20);
  assert.equal(launches(0.5), 10);
  assert.equal(launches(0), 0);
  // the streaks run at the flight's speed times one plus the loudness
  const fast = shapeOf(7);
  for (let i = 0; i < 60; i++) fast.step(DT, stepIn({ camZ: -i * 100 * DT })); // 100 units a second
  fast.step(DT, stepIn({ events: beat(0), loud: 1, camZ: -60 * 100 * DT }));
  const v = fast.streakV.find((x, i) => fast.streakOn[i]);
  assert.ok(v > 100 * 2 * 0.8 && v < 100 * 2 * 1.2, `streak speed ${v}`);
});

ok('the_phrase_grid_counts_bars_from_the_sections_entry_as_the_lenses_do_and_waits_for_a_section', () => {
  const run = (sectionAt, beats) => {
    const sh = shapeOf(7);
    const at = [];
    let b = 0;
    for (let i = 0; i < beats * 15 + 1; i++) {
      const events = [];
      if (i === sectionAt) events.push({ type: 'section', section: 'drop' });
      if (i % 15 === 0) events.push({ type: 'beat', beat: b++, bpm: 120 });
      const was = sh.phrases;
      sh.step(DT, stepIn({ events, camZ: -i }));
      if (sh.phrases > was) at.push(b - 1);
    }
    return at;
  };
  // no section ever (a track that stays in intro): the GRID_BARSth bar start is the entry (beat 4 * (GRID_BARS - 1)), the grid follows it
  const e0 = 4 * (GRID_BARS - 1);
  assert.deepEqual(run(-1, 100), [e0, e0 + 4 + 4 * GRID_BARS, e0 + 4 + 8 * GRID_BARS], 'no section: the 8th bar start is the entry');
  assert.deepEqual(run(-1, 4 * (GRID_BARS - 1) - 1), [], 'fewer bar starts than the grid: nothing yet');
  // the entry is a boundary; the grid's bar 0 is the first bar start after it (beat 0 here), then every GRID_BARS bars
  assert.deepEqual(run(0, 100), [0, 4 * GRID_BARS, 8 * GRID_BARS, 12 * GRID_BARS], 'boundaries on the lenses\' grid');
  // a later section restarts the grid (here at beat 10: the bar start at beat 12 is bar 0)
  assert.deepEqual(run(150, 100), [10, 12 + 4 * GRID_BARS, 12 + 8 * GRID_BARS], 'the new entry restarts the count');
});

ok('windows_open_only_on_phrase_boundaries_stay_their_bars_and_the_words_force_them', () => {
  // forced on: always two windows ahead of the camera; off: none, even on a visit that has windows
  const on = shapeOf(7, null, 'on');
  on.step(DT, stepIn({ camZ: -3000 }));
  assert.equal(on.openK[0] + on.openK[1], 2);
  const cell = {};
  for (const s of [0, 1]) {
    winCell(7, s, cell);
    assert.equal(on.openZ[s], -3000 - SHAPE.winAt[0] - (SHAPE.winAt[1] - SHAPE.winAt[0]) * s, `window ${s}: ahead of the camera`);
    assert.equal(on.openAng[s], cell.ang, `window ${s}: its seeded angle`);
  }
  // the camera passes them: a pair ahead again
  for (let i = 1; i <= 400; i++) on.step(DT, stepIn({ camZ: -3000 - i * 1.5 }));
  assert.ok(on.openK[0] === 1 && on.openZ[0] <= -3000 - 400 * 1.5 + 60 && on.openZ[0] >= -3000 - 400 * 1.5 - SHAPE.winAt[0] - 1e-9, 'a new pair once passed');
  let seedWith = -1;
  for (let seed = 1; seed < 60 && seedWith < 0; seed++) if (shapeOf(seed).hasWindows) seedWith = seed;
  assert.ok(seedWith > 0, 'a third of visits have windows');
  let have = 0;
  for (let seed = 1; seed <= 60; seed++) have += shapeOf(seed).hasWindows ? 1 : 0;
  assert.ok(have >= 8 && have <= 32, `${have} of 60 visits have windows`);
  const run = (win, level = 1, bars = 160) => {
    const sh = shapeOf(seedWith, null, win);
    const opened = [];
    let beat = 0;
    let wasOpen = false;
    let most = 0;
    for (let i = 0; i < bars * 60; i++) {
      const events = [];
      if (i === 0) events.push({ type: 'section', section: 'drop' }); // the grid counts from a section's entry
      if (i % 15 === 0) events.push({ type: 'beat', beat: beat++, bpm: 120 });
      sh.step(DT, stepIn({ events, level, camZ: -i * 2 }));
      const open = sh.openK[0] > 0 || sh.openK[1] > 0;
      if (open && !wasOpen) opened.push(i * DT);
      wasOpen = open;
      most = Math.max(most, count(sh.openK.slice(0, 2)));
    }
    return { opened, most };
  };
  assert.equal(run('off').opened.length, 0);
  assert.equal(run(null, 0).opened.length, 0, 'Still: none');
  const sched = run(null);
  assert.ok(sched.opened.length >= 1 && sched.most <= SHAPE.windows, `opened ${sched.opened.length} times`);
  // each opens within a step of a phrase boundary (beat 32 k at 120 bpm: 16 s apart)
  for (const t of sched.opened) assert.ok(Math.abs(t / (GRID_BARS * 2) - Math.round(t / (GRID_BARS * 2))) < 0.04, `opened at ${t.toFixed(2)} s`);
});

ok('the_fork_opens_only_on_its_plan_cells_and_is_seeded_content_a_still_shows', () => {
  const cell = {};
  const got = {};
  let showing = 0;
  for (const level of [1, 0]) {
    for (let z = -6000; z < 200; z += 11) {
      const sh = shapeOf(7);
      sh.step(DT, stepIn({ level, camZ: z }));
      forkAt(7, z, got);
      assert.equal(sh.openK[2], got.on ? 1 : 0, `z ${z}: the fork's slot follows the plan`);
      if (got.on) {
        showing++;
        let hit = false;
        for (let c = Math.floor(z / SHAPE.forkCell) - 3; c <= Math.floor(z / SHAPE.forkCell) + 3; c++) if (forkCell(7, c, cell).z === sh.openZ[2]) hit = true;
        assert.ok(hit, `z ${z}: the fork is a plan cell's`);
        assert.ok(sh.openZ[2] <= z + 60 && sh.openZ[2] >= z - SHAPE.forkReach, 'ahead, within reach');
      }
    }
  }
  assert.ok(showing > 300, `the fork shows (${showing})`);
});

ok('the_fork_word_holds_a_fork_ahead_or_none_and_the_plan_is_untouched_without_it', () => {
  // `tubefork:on`: a fork SHAPE.forkPin units ahead of the camera at any depth, a new one once the camera has passed it
  for (const z of [-40, -777, -3123.5]) {
    const sh = createShape();
    sh.reset(7);
    sh.force(null, null, 'on');
    sh.step(DT, stepIn({ camZ: z }));
    assert.equal(sh.openK[2], 1);
    assert.equal(sh.openZ[2], z - SHAPE.forkPin, `z ${z}: forkPin ahead`);
    assert.ok(Math.abs(sh.openAng[2]) >= 1.05, 'on a side wall');
    for (let i = 1; i <= 400; i++) sh.step(DT, stepIn({ camZ: z - i * 1.5 }));
    assert.ok(sh.openK[2] === 1 && sh.openZ[2] <= z - 400 * 1.5 + 60 + 1e-9 && sh.openZ[2] >= z - 400 * 1.5 - SHAPE.forkPin - 1e-9, 'still one in view after the camera passed the first');
  }
  // `tubefork:off`: none, wherever the plan has one
  const got = {};
  let planned = 0;
  for (let z = -6000; z < 200; z += 11) {
    const off = createShape();
    off.reset(7);
    off.force(null, null, 'off');
    off.step(DT, stepIn({ camZ: z }));
    assert.equal(off.openK[2], 0, `z ${z}: no fork`);
    if (forkAt(7, z, got).on) planned++;
  }
  assert.ok(planned > 100, 'the plan has forks in view over the run');
  // without the word the plan decides, as before (the next case's pins)
  const plain = shapeOf(7);
  plain.step(DT, stepIn({ camZ: -3000 }));
  assert.equal(plain.openK[2], forkAt(7, -3000, got).on ? 1 : 0);
});

ok('the_shape_is_pure_deterministic_and_allocates_nothing_per_step', () => {
  const dir = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url);
  const src = readFileSync(new URL('worlds/tunnel-shape.js', dir), 'utf8').replace(/\/\/.*$/gm, '');
  assert.ok(!/Math\.random|Date\.now|performance\.now|new Date/.test(src), 'the shape is pure');
  // `step` and what it calls: no literal object or array, `new`, closure
  for (const head of ['step(dt, inp)', 'function launchRing', 'function launchStreaks', 'function onPhrase', 'function advance', 'function setWeights']) {
    assert.ok(!/(\bnew\b|=>|[=(,]\s*\[|[=(:,]\s*\{)/.test(blockOf(src, head).slice(1)), `${head} allocates`);
  }
  const run = () => {
    const sh = shapeOf(9);
    let beat = 0;
    for (let i = 0; i < 4000; i++) {
      const events = [];
      if (i % 15 === 0) events.push({ type: 'beat', beat: beat++, bpm: 124 }, { type: 'kick', amp: 0.7 });
      sh.step(DT, stepIn({ events, camZ: -i * 2.5 }));
    }
    return JSON.stringify([...sh.w, sh.bend, ...sh.ringE, ...sh.ringZ, ...sh.streakZ, ...sh.openK, ...sh.openZ]);
  };
  assert.equal(run(), run());
  const sh = shapeOf(7);
  const ev = [{ type: 'beat', beat: 0, bpm: 120 }, { type: 'kick', amp: 0.8 }];
  const inp = stepIn({ events: ev });
  const gc = () => { v8.setFlagsFromString('--expose-gc'); runInNewContext('gc')(); };
  gc();
  const before = process.memoryUsage().heapUsed;
  for (let i = 0; i < 200000; i++) {
    ev[0].beat = i;
    inp.camZ = -i;
    sh.step(DT, inp);
    sh.ripple(-i);
  }
  gc();
  assert.ok(process.memoryUsage().heapUsed - before < 1e6, 'no per-step garbage');
});

ok('the_world_steps_its_shape_from_the_frames_events_and_puts_it_on_the_seam', () => {
  const rt = tubeRun(7);
  const seam = rt.ctx.terrain;
  assert.ok(seam.shape, 'the shape is on the seam');
  const frame = {
    cam: { x: 0, y: 8, z: -100 }, dt: DT, u: { light: 1, loud: 0.6, bass: 0.7 }, budget: {}, events: [{ type: 'kick', amp: 1 }, { type: 'beat', beat: 1, bpm: 120 }], cues: {},
  };
  rt.rt.update(frame);
  assert.ok(count(seam.shape.ringE) === 1 && count(seam.shape.streakOn) > 0, 'a kick and a beat launch a ring and streaks');
  rt.rt.update({ ...frame, events: [], cues: { pause: true } });
  for (let i = 0; i < 40; i++) rt.rt.update({ ...frame, events: [], cues: { pause: true } });
  assert.equal(count(seam.shape.ringE) + count(seam.shape.streakOn), 0, 'a pause ends them');
  rt.rt.select('ground');
  assert.ok(!seam.shape, 'the seam lets go of the shape');
});

console.log(`voidgarden-tunnel: ${n} ok`);
