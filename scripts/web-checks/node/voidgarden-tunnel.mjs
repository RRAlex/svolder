/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's tunnel world (0.43.0 task 2.7: themes/voidgarden/worlds/tunnel.js, tsl/tunnel.js and
// the `approach` move in vj/journey.js): the land's height field bent into a tube. The vertex function's JS mirror
// (`bendOf`) closes the tube and is the flight's floor, the flight over 60 s of every shot stays inside the tube's
// clearance on a real rig over real terrain, the approach journey hands the camera through continuously (rig, journey
// camera and the terrain swap), the world installs its flight line and height and puts them back, and nothing per
// frame allocates. The shader's twin of the bend is read back in the browser (voidgarden_worlds_tunnel.py).
// Run: node voidgarden-tunnel.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import v8 from 'node:v8';
import { runInNewContext } from 'node:vm';
import {
  TUBE, approachMove, bendOf, createAxis, createTunnel, pushAt, tubeFloor, tubePath, tubePhases,
} from '../../../bins/svolderd/web/themes/voidgarden/worlds/tunnel.js';
import { createModules, createWorldRuntime, journeyBetween, moduleOf } from '../../../bins/svolderd/web/themes/voidgarden/worlds/index.js';
import {
  CLEAR, FLOOR_CLEAR, FLOOR_EASE, FLOOR_RATE, FLOOR_SLOPE, JOURNEYS, MOVES, createJourney, createJourneyCam,
} from '../../../bins/svolderd/web/themes/voidgarden/vj/journey.js';
import { createRig } from '../../../bins/svolderd/web/themes/voidgarden/motion.js';
import { createTimewarp } from '../../../bins/svolderd/web/themes/voidgarden/vj/timewarp.js';
import { createTerrain } from '../../../bins/svolderd/web/themes/voidgarden/layers/land.js';

let n = 0;
const only = process.argv[2];
const ok = (name, fn) => {
  if (only && !name.includes(only)) return;
  fn();
  n++;
  console.log('ok', name);
};

const ph = tubePhases(7);
const out = [0, 0, 0];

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

ok('the_approach_journey_is_continuous_through_the_rig_and_the_terrain_swap', () => {
  assert.deepEqual(journeyBetween('ground', 'tunnel'), { kind: 'approach', reverse: false });
  assert.deepEqual(journeyBetween('tunnel', 'ground'), { kind: 'approach', reverse: true });
  for (const seed of [7, 8, 12.34]) {
    for (const reverse of [false, true]) {
      for (const dur of [8, 12]) {
        const rig = createRig({ seed });
        const gt = createTerrain(seed);
        const ground = { height: gt.height, riverX: gt.riverX, flightX: gt.riverX, flightY: () => 0 };
        const tube = tubeRun(seed + 1);
        const from = reverse ? tube.ctx.terrain : ground;
        const to = reverse ? ground : tube.ctx.terrain;
        const cam = createJourneyCam();
        const J = { kind: 'approach', from: 'ground', to: 'tunnel', reverse, age: 0, dur, k: 0, switched: false };
        let terrain = from;
        let epoch = 0;
        let swap = false;
        let prev = null;
        let worst = 0;
        const follow = (rt) => rt.update({ cam: rig.cam, dt: 1 / 30, u: { light: 1 }, budget: {} });
        for (let i = 0; i < 90; i++) {
          step(rig, terrain, i, 'build');
          if (reverse) follow(tube.rt);
        }
        const steps = Math.round(dur * 30) + 60;
        for (let i = 0; i < steps; i++) {
          if (swap) { terrain = to; epoch++; swap = false; }
          J.age = i / 30;
          J.k = Math.min(1, J.age / dur);
          step(rig, terrain, 90 + i, 'build');
          if (terrain === tube.ctx.terrain) follow(tube.rt);
          const o = cam.pose(rig.cam, J.k < 1 ? J : { kind: null }, i / 30, epoch);
          if (J.k >= 0.5 && terrain === from) swap = true;
          if (prev) {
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
        const rig = createRig({ seed, force: shot ? { shot } : null });
        const gt = createTerrain(seed);
        const ground = { height: gt.height, riverX: gt.riverX, flightX: gt.riverX, flightY: () => 0 };
        const tube = tubeRun(seed + 1);
        const from = reverse ? tube.ctx.terrain : ground;
        const to = reverse ? ground : tube.ctx.terrain;
        const cam = createJourneyCam();
        const J = { kind: 'approach', from: 'ground', to: 'tunnel', reverse, age: 0, dur, k: 0, switched: false };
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
  const body = (src, head) => {
    const at = src.indexOf(head);
    assert.ok(at >= 0, head);
    let depth = 0;
    for (let i = src.indexOf('{', at); i < src.length; i++) {
      if (src[i] === '{') depth++;
      if (src[i] === '}' && --depth === 0) return src.slice(at, i + 1).replace(/\/\/.*$/gm, '');
    }
    return '';
  };
  const heads = ['update(ctx, frame)', 'step(dt, camY, relX = 0)', 'export function bendOf', 'export function tubeFloor',
    'export function approachMove'];
  for (const head of heads) {
    const b = body(world, head);
    // a literal object or array, `new`, a closure: each allocates
    assert.ok(!/(\bnew\b|=>|\[[^\]]*\]\s*[,;)]|[=(:,]\s*\{)/.test(b.replace(/^[^{]*\{/, '')), `${head} allocates: ${b}`);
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

// 0.43.0 L2.4: the camera roams the tube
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

console.log(`voidgarden-tunnel: ${n} ok`);
