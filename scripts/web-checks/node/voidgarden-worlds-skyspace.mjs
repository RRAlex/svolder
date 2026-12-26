// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later
// Node harness for Void Garden's sky and space worlds (0.43.0 task 2.5: themes/voidgarden/worlds/{sky,space,field}.js
// and the `climb` / `climb-further` moves in vj/journey.js): the climb is a real continuous move (a lift past the
// hills with the gaze going up, nothing at either end, the camera and its look-at point never step over 2 units in a
// 30th of a second, on a real rig across the terrain swap too); the sky's flight line keeps the camera over the
// cloud sea drawn from the land's height field; the space's flight line is its own, seeded; the wrapped field of
// stars and puffs is pure and continuous; a world's bodies are made in `build` and freed in `dispose` (the scene's
// children come back to what they were), its extras (the second nebula, the puffs, the dust) only when `wfx` is on,
// read once; the sky world's land stays hidden and the space world hides the sky layer too (it writes the light
// itself); nothing allocates in a step (a source scan of the step's body, proved able to fail). Run: node voidgarden-worlds-skyspace.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRig } from '../../../bins/svolderd/web/themes/voidgarden/motion.js';
import { createTerrain } from '../../../bins/svolderd/web/themes/voidgarden/layers/land.js';
import { MODULES, createModules, createWorldRuntime } from '../../../bins/svolderd/web/themes/voidgarden/worlds/index.js';
import {
  JOURNEYS, MOVES, createJourney, createJourneyCam,
} from '../../../bins/svolderd/web/themes/voidgarden/vj/journey.js';
import { SEA, seaLevel, greyOf } from '../../../bins/svolderd/web/themes/voidgarden/worlds/sky.js';
import { STARS, ranges } from '../../../bins/svolderd/web/themes/voidgarden/worlds/space.js';
import { wrapAt, edgeFade } from '../../../bins/svolderd/web/themes/voidgarden/worlds/field.js';

const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
const T = await import(`${WEB}vendor/three.webgpu.js`);
const S = await import(`${WEB}vendor/three.tsl.js`);
const { createLib } = await import(`${WEB}tsl/lib.js`);
const { shading } = await import(`${WEB}layers/sky.js`);

let n = 0;
const only = process.argv[2];
const ok = (name, fn) => {
  if (only && !name.includes(only)) return;
  fn();
  n++;
  console.log('ok', name);
};

/** A camera path moving at `speed` units a second along z, as the rig's `cam` is. */
const camAt = (t, speed = 30) => ({
  x: Math.sin(t) * 2, y: 4 + Math.sin(t * 0.7), z: -speed * t, lookX: 0, lookY: 3, lookZ: -speed * t - 34, roll: 0.01, fov: 55,
});
const dist = (a, b, keys) => Math.hypot(...keys.map((k) => a[k] - b[k]));

ok('the_climb_is_a_lift_with_the_gaze_going_up_and_nothing_at_either_end', () => {
  for (const [kind, lift, pitch] of [['climb', 18, 0.3], ['climb-further', 40, 0.5]]) {
    for (const reverse of [false, true]) {
      const base = camAt(1);
      for (const k of [0, 1]) {
        const p = { ...base };
        MOVES[kind](p, k, reverse, 3);
        assert.deepEqual(p, base, `${kind} k ${k}: the move is nothing at the ends`);
      }
      const mid = { ...base };
      MOVES[kind](mid, 0.5, reverse, 3);
      assert.ok(mid.y - base.y >= lift, `${kind}: lifts ${(mid.y - base.y).toFixed(1)} u at the middle`);
      const was = Math.atan2(base.lookY - base.y, 34);
      const is = Math.atan2(mid.lookY - mid.y, 34);
      assert.ok(is - was >= pitch, `${kind}: the gaze goes up ${(is - was).toFixed(2)} rad`);
      assert.equal(mid.z, base.z, `${kind}: the camera stays on its line`);
    }
    const a = { ...camAt(1) };
    const b = { ...camAt(1) };
    MOVES[kind](a, 0.3, false, 3);
    MOVES[kind](b, 0.3, true, 3);
    assert.ok(Math.abs(a.y - b.y) < 1e-9, `${kind}: the way back lifts the same`);
  }
  assert.ok(JOURNEYS.climb.dur >= 5 && JOURNEYS['climb-further'].dur >= 5, 'a climb is slow enough to be a move');
});

ok('the_climb_is_continuous_a_30th_at_a_time_both_ways_and_so_is_the_gaze', () => {
  for (const [kind, from, to] of [['climb', 'ground', 'sky'], ['climb-further', 'sky', 'space']]) {
    for (const [a, b] of [[from, to], [to, from]]) {
      const run = createJourney();
      let prev = null;
      let top = 0;
      for (let i = 0; i < 30 * 12; i++) {
        const out = run.step(1 / 30, { from: a, to: b, cam: camAt(i / 30), t: i / 30 });
        assert.equal(out.kind, kind);
        if (prev) {
          assert.ok(dist(out.cam, prev, ['x', 'y', 'z']) <= 2, `${a}>${b}: the camera stepped`);
          assert.ok(dist(out.cam, prev, ['lookX', 'lookY', 'lookZ']) <= 2, `${a}>${b}: the look-at point stepped`);
        }
        top = Math.max(top, out.cam.y);
        prev = { ...out.cam };
        if (out.done) break;
      }
      assert.ok(top > 15, `${a}>${b}: it climbed (top ${top.toFixed(1)})`);
    }
  }
});

/** The sky's and the space's flight lines on a terrain, as the runtime installs them. */
function worldSeam(kind, seed) {
  const t = createTerrain(seed);
  const seam = { height: t.height, riverX: t.riverX, ground: { flightX: t.groundX, flightY: () => 0, groundY: t.groundY } };
  const f = createModules()[kind].flight(seam);
  seam.flightX = f?.flightX ?? seam.ground.flightX;
  seam.flightY = f?.flightY ?? (() => 0);
  seam.floorAt = f?.floorAt ?? null;
  return seam;
}
const rigStep = (rig, terrain, i) => rig.step(1 / 30, {
  motion: 'full', features: { loud: 0.4 }, cues: {},
  director: { section: 'build', groove: { energy: 0.3, bar: 0, kick: 0 }, beat: i / 15 },
  events: [], aspect: 1.6, terrain,
});

ok('the_sky_flight_keeps_the_camera_over_the_cloud_sea_of_the_land_s_height_field', () => {
  assert.ok(SEA.lift > 0 && SEA.follow > 0 && SEA.follow < 1);
  assert.equal(seaLevel(-5, 0.5), SEA.puff * 0.5, 'the sea does not follow the river bed down');
  assert.ok(Math.abs(seaLevel(0.1, 0) - SEA.follow * 0.1) < 2e-3, 'the sea follows the foot of a hill');
  assert.ok(seaLevel(10, 0) > seaLevel(5, 0) && seaLevel(10, 0) > 4, 'and the hills');
  assert.ok(seaLevel(500, 1) <= SEA.cap + SEA.puff + 1e-9, 'a cliff is a swell, not a wall');
  let worst = Infinity;
  for (const seed of [7, 8, 3, 12.34, 55.5]) {
    const seam = worldSeam('sky', seed);
    const rig = createRig({ seed });
    for (let i = 0; i < 30 * 70; i++) {
      rigStep(rig, seam, i);
      if (i < 30 * 10) continue;
      const c = rig.cam;
      let top = 0;
      for (let dx = -8; dx <= 8; dx += 4) {
        for (let dz = -8; dz <= 8; dz += 4) top = Math.max(top, seaLevel(seam.height(c.x + dx, c.z + dz, 3), 1));
      }
      worst = Math.min(worst, c.y - top);
    }
  }
  assert.ok(worst >= 2, `the camera is ${worst.toFixed(2)} u over the highest billow under it at the closest`);
});

ok('the_space_flight_is_its_own_line_seeded_and_smooth', () => {
  const a = worldSeam('space', 7);
  const b = worldSeam('space', 8);
  let differs = false;
  let wiggle = 0;
  for (let z = 0; z > -4000; z -= 5) {
    assert.ok(Number.isFinite(a.flightX(z)) && Number.isFinite(a.flightY(z)));
    if (a.flightX(z) !== b.flightX(z) || a.flightY(z) !== b.flightY(z)) differs = true;
    wiggle = Math.max(wiggle, Math.abs(a.flightX(z - 10) - 2 * a.flightX(z - 5) + a.flightX(z)));
    assert.ok(a.flightY(z) >= 8, 'the camera floats clear of the ground it does not have');
  }
  assert.ok(differs, 'a seed has its own line');
  assert.ok(wiggle < 1.5, `the line bends gently (${wiggle.toFixed(2)})`);
  const again = worldSeam('space', 7);
  assert.equal(again.flightX(-300), a.flightX(-300), 'the same seed, the same line');
  const rig = createRig({ seed: 7 });
  let top = 0;
  for (let i = 0; i < 30 * 40; i++) {
    rigStep(rig, a, i);
    top = Math.max(top, rig.cam.y);
  }
  assert.ok(top > 15, `the rig floats high over the flight line (${top.toFixed(1)})`);
});

ok('the_camera_is_continuous_through_the_climb_s_terrain_swap_on_a_real_rig', () => {
  for (const [kind, from, to] of [['climb', 'ground', 'sky'], ['climb-further', 'sky', 'space']]) {
    for (const reverse of [false, true]) {
      for (const dur of [JOURNEYS[kind].dur, JOURNEYS[kind].dur * 1.5]) {
        const groundSeam = (seed) => {
          const t = createTerrain(seed);
          return {
            height: t.height, riverX: t.riverX, flightX: t.riverX, flightY: () => 0,
          };
        };
        const seamOfKind = (k, seed) => (k === 'ground' ? groundSeam(seed) : worldSeam(k, seed));
        const rig = createRig({ seed: 7 });
        const first = seamOfKind(reverse ? to : from, 7);
        const second = seamOfKind(reverse ? from : to, 7);
        const cam = createJourneyCam();
        const J = {
          kind, from, to, reverse, age: 0, dur, k: 0, switched: false,
        };
        let terrain = first;
        let epoch = 0;
        let swap = false;
        let prev = null;
        let worst = 0;
        for (let i = 0; i < 90; i++) rigStep(rig, terrain, i);
        for (let i = 0; i < Math.round(dur * 30) + 60; i++) {
          if (swap) { terrain = second; epoch++; swap = false; }
          J.age = i / 30;
          J.k = Math.min(1, J.age / dur);
          rigStep(rig, terrain, 90 + i);
          const out = cam.pose(rig.cam, J.k < 1 ? J : { kind: null }, i / 30, epoch);
          if (J.k >= 0.5 && terrain === first) swap = true;
          if (prev) {
            worst = Math.max(worst, dist(out, prev, ['x', 'y', 'z']), dist(out, prev, ['lookX', 'lookY', 'lookZ']));
          }
          prev = { ...out };
        }
        assert.ok(worst <= 2, `${kind}${reverse ? ' reversed' : ''} ${dur} s: the camera stepped ${worst.toFixed(2)} u`);
      }
    }
  }
});

ok('the_sky_flight_exposes_the_sea_as_its_floor_and_the_others_have_none', () => {
  for (let seed = 1; seed <= 6; seed++) {
    const seam = worldSeam('sky', seed);
    assert.equal(typeof seam.floorAt, 'function', 'the sky has a floor');
    for (let z = -400; z < 400; z += 37) {
      const x = seam.flightX(z) + 11;
      assert.equal(seam.floorAt(x, z), seaLevel(seam.height(x, z, 3), 1), `seed ${seed} z ${z}: the floor is the sea's top`);
    }
    assert.equal(worldSeam('space', seed).floorAt, null, 'space has no floor of its own');
  }
});

ok('the_sea_s_sky_and_ambient_light_are_pulled_toward_grey_and_the_shader_uses_it', () => {
  assert.ok(SEA.grey >= 0.5 && SEA.grey <= 0.7, 'about 0.6');
  const teal = [0.1, 0.9, 0.7];
  const g = greyOf(teal, SEA.grey);
  const luma = (c) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
  assert.ok(Math.abs(luma(g) - luma(teal)) < 1e-9, 'the brightness stays');
  const spread = (c) => Math.max(...c) - Math.min(...c);
  assert.ok(Math.abs(spread(g) - spread(teal) * (1 - SEA.grey)) < 1e-9, 'the tint shrinks to its share');
  assert.deepEqual(greyOf(teal, 0), teal);
  const src = readFileSync(new URL(`${WEB}worlds/sky.js`, import.meta.url), 'utf8');
  assert.ok(/const sky = greyed\(/.test(src) && /greyed\(env\.ambC\)/.test(src), 'the shader greys both terms');
});

// The camera over the land and over the sea through a climb between two different seeds, both ways (journey.js:
// `pose(cam, J, t, epoch, seam)` with `seam.floorAt`).
ok('the_camera_stays_over_the_land_and_the_sea_through_a_climb_between_two_seeds', () => {
  const groundSeam = (seed) => {
    const t = createTerrain(seed);
    return { height: t.height, riverX: t.riverX, flightX: t.groundX, flightY: () => 0, groundY: t.groundY, floorAt: null };
  };
  const seamOfKind = (k, seed) => (k === 'ground' ? groundSeam(seed) : worldSeam(k, seed));
  // under the camera's own place: the land as it is drawn (five octaves), the sea from its three
  const over = (seam, c) => c.y - (seam.floorAt ? seaLevel(seam.height(c.x, c.z, 3), 1) : seam.height(c.x, c.z));
  let worst = Infinity;
  for (const motion of ['full', 'calm']) {
    for (const reverse of [false, true]) {
      for (let s = 1; s <= 30; s++) {
        const dur = JOURNEYS.climb.dur * (motion === 'calm' ? 1.5 : 1);
        const first = seamOfKind(reverse ? 'sky' : 'ground', s);
        const second = seamOfKind(reverse ? 'ground' : 'sky', s * 7.31 + 0.5);
        const rig = createRig({ seed: s });
        const cam = createJourneyCam();
        const J = { kind: 'climb', from: 'ground', to: 'sky', reverse, age: 0, dur, k: 0, switched: false };
        let terrain = first;
        let epoch = 0;
        for (let i = 0; i < 30 * (20 + (s % 7) * 9); i++) rigStep(rig, terrain, i);
        for (let i = 0; i < Math.round(dur * 30) + 90; i++) {
          J.k = Math.min(1, i / 30 / dur);
          if (J.k >= 0.5 && terrain === first) { terrain = second; epoch++; }
          rigStep(rig, terrain, 1000 + i);
          const o = cam.pose(rig.cam, J.k < 1 ? J : { kind: null }, i / 30, epoch, terrain);
          worst = Math.min(worst, over(terrain, o));
        }
      }
    }
  }
  assert.ok(worst >= 1, `the camera is ${worst.toFixed(2)} u over the land or the sea at the closest`);
});

ok('the_wrapped_field_is_pure_inside_its_box_and_moves_with_the_camera', () => {
  const box = 80;
  for (let h = 0; h < 1; h += 0.037) {
    for (let cam = -500; cam < 500; cam += 13.7) {
      const r = wrapAt(h, cam, box);
      assert.ok(r >= -box / 2 - 1e-9 && r <= box / 2 + 1e-9, `${h} ${cam}: ${r} is inside the box`);
      assert.equal(r, wrapAt(h, cam, box), 'pure');
      // moving the camera by d moves the star by -d (until it wraps)
      const d = 0.5;
      const step = wrapAt(h, cam + d, box) - r;
      assert.ok(Math.abs(step + d) < 1e-6 || Math.abs(Math.abs(step) - (box - d)) < 1e-6, `${h} ${cam}: moved by ${step}`);
    }
  }
  assert.equal(edgeFade(0, 40), 1, 'the middle is whole');
  assert.equal(edgeFade(40, 40), 0, 'the wrap edge is hidden, so a wrap never pops');
  assert.ok(edgeFade(20, 40) > 0.99 && edgeFade(39, 40) < 0.5);
  for (let r = 0; r < 40; r += 0.5) assert.ok(edgeFade(r + 0.5, 40) <= edgeFade(r, 40) + 1e-12, 'the fade only falls outward');
});

ok('the_star_field_has_depth_layers_that_stream_at_their_own_speed', () => {
  assert.ok(STARS.length >= 3, 'near, middle and far layers');
  const r = ranges();
  for (let i = 1; i < STARS.length; i++) {
    assert.ok(STARS[i].box > STARS[i - 1].box, 'each layer is deeper than the one before');
    assert.ok(STARS[i].count >= STARS[i - 1].count, 'and has more stars');
    assert.ok(STARS[i].size <= STARS[i - 1].size, 'and they are smaller');
  }
  // a camera at 12 u/s: the nearest layer wraps in seconds, the farthest in minutes
  assert.ok(STARS[0].box / 12 < 8 && STARS.at(-1).box / 12 > 20);
  assert.ok(STARS.at(-1).box / 2 < 400, 'inside the far plane');
  assert.equal(r.total, STARS.reduce((s, l) => s + l.count, 0));
  assert.ok(r.total >= 2000, `a bit more of everything: ${r.total} stars`);
});

/** A context of the real namespaces with fakes where the layers would be: enough to build a world's bodies. */
function context() {
  const l = createLib(T, S, 'webgl2');
  const u = l.uniformBlock();
  const calls = { shading: 0, land: 0 };
  const ctx = {
    T, S, gpu: {}, caps: { tier: 'webgl2', floatTargets: true }, lib: l, u, scene: new T.Scene(),
    world: { kind: 'x', vertex: (x) => x, colour: (x) => x, post: (x) => x },
  };
  const sh = shading(ctx);
  const sync = sh.sync;
  sh.sync = (f) => { calls.shading++; return sync(f); };
  ctx.land = {
    nodes: { height: () => (x, z) => x.mul(0.1).sin().mul(z.mul(0.1).cos()).mul(8) },
    sync: () => { calls.land++; },
  };
  return { ctx, calls };
}
const frameOf = (t, wfx) => ({
  cam: {
    x: 0, y: 12, z: -t * 10, lookX: 0, lookY: 6, lookZ: -t * 10 - 34, roll: 0, fov: 55, aspect: 1.6,
  },
  u: { time: t, loud: 0.4, bass: 0.3, mid: 0.2, high: 0.2 },
  events: [], section: 'build', wfx, budget: { wfx },
  dt: 1 / 30,
});

ok('a_world_builds_its_bodies_in_the_scene_and_frees_them_leaving_nothing', () => {
  for (const kind of ['sky', 'space']) {
    const { ctx } = context();
    const rt = createWorldRuntime(ctx);
    const before = ctx.scene.children.length;
    rt.select(kind);
    rt.build(7);
    const added = ctx.scene.children.length - before;
    assert.ok(added >= 1, `${kind}: its body is in the scene`);
    for (const c of ctx.scene.children.slice(before)) {
      assert.equal(c.frustumCulled, false, `${kind}: a world's body is never culled (it follows the camera)`);
    }
    rt.update(frameOf(0, true));
    rt.build(7);
    assert.equal(ctx.scene.children.length - before, added, `${kind}: a second build frees the first`);
    rt.select('ground');
    assert.equal(ctx.scene.children.length, before, `${kind}: leaving frees the bodies`);
  }
});

/** Run the body of the material's colour (its own `Fn`) as the compile does, now: whether it has one. */
function buildColour(material) {
  const body = material.colorNode.shaderNode?.jsFunc;
  if (!body) return false;
  S.setCurrentStack(S.stack());
  try { body({}); } finally { S.setCurrentStack(null); }
  return true;
}

ok('a_shader_built_after_its_visit_is_left_still_has_what_it_reads', () => {
  for (const kind of ['sky', 'space']) {
    const { ctx } = context();
    // the numbers the shader is given (a visit's own look is among them); the body of an `If` is built later still: here at once
    let given = [];
    const vec3 = (...a) => { if (a.every((x) => typeof x === 'number')) given.push(a); return S.vec3(...a); };
    ctx.S = { ...S, vec3, If: (_, then) => then() };
    const rt = createWorldRuntime(ctx);
    rt.select(kind);
    rt.build(7);
    const drawn = [];
    ctx.scene.traverse((o) => { if (o.material?.colorNode) drawn.push(o.material); });
    given = [];
    assert.ok(drawn.filter(buildColour).length >= 1, `${kind}: a colour was built`);
    const now = given;
    rt.select('ground');
    given = [];
    assert.ok(drawn.filter(buildColour).length >= 1, `${kind}: and again with the world let go`);
    assert.deepEqual(given, now, `${kind}: the same numbers`);
    rt.select(kind);
    rt.build(8);
    given = [];
    drawn.filter(buildColour);
    assert.deepEqual(given, now, `${kind}: and with the next visit's on show`);
  }
});

ok('the_extras_exist_only_with_wfx_read_once_and_are_freed', () => {
  for (const kind of ['sky', 'space']) {
    const counts = {};
    for (const wfx of [false, true]) {
      const { ctx } = context();
      const rt = createWorldRuntime(ctx);
      rt.select(kind);
      rt.build(3);
      const body = ctx.scene.children.length;
      rt.update(frameOf(0, wfx));
      rt.update(frameOf(1, !wfx));
      counts[wfx] = ctx.scene.children.length;
      if (!wfx) assert.equal(counts[false], body, `${kind}: wfx off makes no extra, and a later change is not read`);
      rt.select('ground');
      assert.equal(ctx.scene.children.length, 0, `${kind}: the extras are freed too`);
    }
    assert.ok(counts[true] > counts[false], `${kind}: wfx on makes an extra of its own`);
  }
});

ok('the_sky_leaves_the_land_hidden_and_syncs_the_land_and_the_space_hides_the_sky_and_syncs_the_light', () => {
  assert.ok(MODULES.sky.off.includes('land') && MODULES.sky.off.includes('river') && MODULES.sky.off.includes('flora'));
  assert.ok(!MODULES.sky.off.includes('sky'), 'the sky world keeps the sky layer');
  assert.deepEqual([...MODULES.space.off].sort(), ['flora', 'land', 'river', 'sky']);
  for (const [kind, who] of [['sky', 'land'], ['space', 'shading']]) {
    const { ctx, calls } = context();
    const rt = createWorldRuntime(ctx);
    rt.select(kind);
    rt.build(3);
    rt.update(frameOf(0, true));
    assert.equal(calls[who], 1, `${kind}: its update writes the ${who}'s numbers once`);
  }
  const { ctx, calls } = context();
  const rt = createWorldRuntime(ctx);
  rt.select('sky');
  rt.build(3);
  rt.update(frameOf(0, true));
  assert.equal(calls.shading, 0, 'the sky layer is up and writes the light itself in the sky world');
});

ok('a_world_is_seeded_and_the_same_seed_makes_the_same_world', () => {
  const look = (kind, seed) => {
    const { ctx } = context();
    const rt = createWorldRuntime(ctx);
    rt.select(kind);
    rt.build(seed);
    rt.update(frameOf(0, true));
    return JSON.stringify(rt.module.look?.() ?? null);
  };
  for (const kind of ['sky', 'space']) {
    assert.equal(look(kind, 7), look(kind, 7), `${kind}: the same seed, the same look`);
    assert.notEqual(look(kind, 7), look(kind, 8), `${kind}: another seed, another look`);
    assert.notEqual(look(kind, 7), 'null', `${kind}: the module can say how it looks`);
  }
});

/** The body of the method `update` in `source`, by its braces. */
function stepBody(source) {
  const at = source.search(/\n\s{4}update\(ctx, f\) \{/);
  assert.ok(at >= 0, 'the module has an update method');
  const open = source.indexOf('{', at);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) return source.slice(open, i + 1);
  }
  throw new Error('the update method does not close');
}
/** What a step must not write: an object or array literal, a closure, a `new`, a template string. */
const ALLOCATES = /[=(,:?]\s*[{[]|\bnew\b|=>|\bfunction\b|`|\.\.\./;

ok('nothing_allocates_in_a_world_step_by_a_source_scan_that_can_fail', () => {
  for (const kind of ['sky', 'space']) {
    const body = stepBody(readFileSync(new URL(`${WEB}worlds/${kind}.js`, import.meta.url), 'utf8'));
    assert.ok(body.length > 80, `${kind}: found its step`);
    assert.ok(!ALLOCATES.test(body), `${kind}: its update writes no literal, closure or new: ${ALLOCATES.exec(body)?.[0]}`);
  }
  // the guard sees each way to allocate in a step
  for (const bad of ['x = { a: 1 };', 'f({ a: 1 });', 'x = [1, 2];', 'new T.Vector3();', 'list.map((v) => v);', 'x = `a${b}`;', 'g(...a);']) {
    const body = stepBody(`\n    update(ctx, f) { ${bad} }`);
    assert.ok(ALLOCATES.test(body), `the scan sees: ${bad}`);
  }
  assert.ok(!ALLOCATES.test('{ for (let i = 0; i < domes.length; i++) domes[i].position.set(c.x, c.y, c.z); }'));
});

console.log(`${n} ok`);
