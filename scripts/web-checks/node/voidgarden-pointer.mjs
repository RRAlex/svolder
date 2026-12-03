/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's pointer (themes/voidgarden/pointer.js, the rig's swing and flood in
// motion.js, the flood's light in tsl/post.js and layers/sky.js, the cursor rule in style.css): the
// mouse's follow (the mouse only, none from touch or pen, none while a drag is on), the drag's swing
// (bounded to 40 and 15 degrees, a spring back over 1.2 s that is a function of the time since the
// release, half in Calm, none in Still), the click against the drag (250 ms and 6 px), the flood
// (Full always, no limiter; Calm the soft glow, Still nothing), a
// seed's frame that no pointer reaches, and the cursor hidden only under `vg-dim`. A jsdom page for
// the canvas's events (apt `node-jsdom`). Run: node voidgarden-pointer.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { page as domPage } from './dom.mjs';
import { SWING_PIVOT, createRig } from '../../../bins/svolderd/web/themes/voidgarden/motion.js';
import {
  CLICK, FLOOD, SWING, createFlood, createPointer, createSwing, listen, swingScale,
} from '../../../bins/svolderd/web/themes/voidgarden/pointer.js';
import { levelsOf } from '../../../bins/svolderd/web/themes/voidgarden/tsl/post.js';

let n = 0;
/** The old flight, no shots: the swing's own cases read the drag alone. */
const PLAIN = { shot: 'plain' };
const ok = async (name, fn) => { await fn(); n++; console.log('ok', name); };
const near = (got, want, eps, what) =>
  assert.ok(Math.abs(got - want) <= eps, `${what}: ${got} is not within ${eps} of ${want}`);

const BOX = { left: 0, top: 0, width: 800, height: 400 };
const mouse = (clientX, clientY, extra = {}) => ({
  pointerId: 1, pointerType: 'mouse', button: 0, clientX, clientY, ...extra,
});

/** A controller on a clock the case moves and a Motion level it sets. */
function make({ motion = 'full' } = {}) {
  const s = { now: 0, motion };
  const pointer = createPointer({ now: () => s.now, motion: () => s.motion, size: () => BOX });
  return { s, pointer };
}

/** A press and its release `ms` later at `to` pixels from it. */
function press(c, { ms = 100, to = 0, event = mouse } = {}) {
  c.pointer.down(event(400, 200));
  if (to) c.pointer.move(event(400 + to, 200));
  c.s.now += ms;
  c.pointer.up(event(400 + to, 200));
}

await ok('the_mouse_follow_is_the_pointers_place_from_the_canvas_centre_the_mouse_only', async () => {
  const c = make();
  c.pointer.move(mouse(400, 200));
  assert.deepEqual(c.pointer.step(0.016).mouse, { x: 0, y: 0 });
  c.pointer.move(mouse(800, 0));
  assert.deepEqual(c.pointer.step(0.016).mouse, { x: 1, y: 1 }, 'right and up are plus');
  c.pointer.move(mouse(200, 300));
  assert.deepEqual(c.pointer.step(0.016).mouse, { x: -0.5, y: -0.5 });
  c.pointer.move(mouse(5000, -5000));
  assert.deepEqual(c.pointer.step(0.016).mouse, { x: 1, y: 1 }, 'cut to the unit square');
  c.pointer.leave(mouse(0, 0));
  assert.deepEqual(c.pointer.step(0.016).mouse, { x: 0, y: 0 }, 'out of the canvas (or on the chrome): none');
  for (const pointerType of ['touch', 'pen']) {
    c.pointer.move(mouse(800, 0, { pointerType }));
    assert.deepEqual(c.pointer.step(0.016).mouse, { x: 0, y: 0 }, `${pointerType} gives no follow`);
  }
  c.pointer.move(mouse(600, 100));
  c.pointer.down(mouse(600, 100));
  c.pointer.move(mouse(700, 100));
  assert.deepEqual(c.pointer.step(0.016).mouse, { x: 0, y: 0 }, 'a drag on: the swing alone moves the camera');
  c.pointer.up(mouse(700, 100));
});

await ok('a_mouse_that_the_canvas_does_not_get_gives_none_the_chrome_is_other_elements', async () => {
  const p = domPage('<div id="vg"><canvas id="c"></canvas><button id="chrome">x</button></div>');
  const canvas = p.document.getElementById('c');
  canvas.getBoundingClientRect = () => BOX;
  const c = make();
  const control = new p.window.AbortController();
  listen(canvas, c.pointer, control.signal);
  const send = (el, type, init = {}) => {
    const e = new p.window.MouseEvent(type, { bubbles: true, clientX: 0, clientY: 0, ...init });
    for (const [k, v] of Object.entries({ pointerId: 1, pointerType: 'mouse', ...init })) {
      Object.defineProperty(e, k, { value: v });
    }
    el.dispatchEvent(e);
  };
  send(canvas, 'pointermove', { clientX: 600, clientY: 100 });
  near(c.pointer.step(0.016).mouse.x, 0.5, 1e-9, 'a move on the canvas');
  send(p.document.getElementById('chrome'), 'pointermove', { clientX: 700, clientY: 100 });
  near(c.pointer.step(0.016).mouse.x, 0.5, 1e-9, 'a move on the chrome does not reach the scene');
  send(canvas, 'pointerleave');
  assert.deepEqual(c.pointer.step(0.016).mouse, { x: 0, y: 0 }, 'the pointer left the canvas');
  send(p.document.getElementById('chrome'), 'pointerdown', { clientX: 400, clientY: 200 });
  assert.equal(c.pointer.state().pressed, false, 'a press on the chrome is not the scene\'s');
  send(canvas, 'pointerdown', { clientX: 400, clientY: 200 });
  assert.equal(c.pointer.state().pressed, true);
  send(canvas, 'pointercancel');
  assert.equal(c.pointer.state().pressed, false);
  control.abort();
  send(canvas, 'pointerdown', { clientX: 400, clientY: 200 });
  assert.equal(c.pointer.state().pressed, false, 'unmounted: no listener');
});

await ok('the_click_window_reads_the_events_own_time_not_the_handling_clock', async () => {
  const flooded = (c) => c.pointer.step(0.05).flood > 0;
  // a long frame: the handler runs 900 ms late, the press and release were 100 ms apart
  const c = make();
  c.pointer.down(mouse(400, 200, { timeStamp: 1000 }));
  c.s.now += 900;
  c.pointer.up(mouse(400, 200, { timeStamp: 1100 }));
  assert.equal(flooded(c), true, 'quick on the input\'s clock, late on the handler\'s: a click');
  const slow = make();
  slow.pointer.down(mouse(400, 200, { timeStamp: 1000 }));
  slow.pointer.up(mouse(400, 200, { timeStamp: 1000 + CLICK.ms + 1 }));
  assert.equal(flooded(slow), false, 'slow on the input\'s clock, instant on the handler\'s: no click');
});

await ok('an_already_aborted_signal_binds_nothing', async () => {
  const p = domPage('<canvas id="c"></canvas>');
  const canvas = p.document.getElementById('c');
  const c = make();
  const control = new p.window.AbortController();
  control.abort();
  listen(canvas, c.pointer, control.signal);
  const e = new p.window.MouseEvent('pointerdown', { bubbles: true });
  Object.defineProperty(e, 'pointerId', { value: 1 });
  Object.defineProperty(e, 'pointerType', { value: 'mouse' });
  canvas.dispatchEvent(e);
  assert.equal(c.pointer.state().pressed, false, 'no listener leaked');
});

await ok('the_drag_swings_within_the_range_and_the_rig_turns_it_to_40_and_15_degrees_at_most', async () => {
  const c = make();
  c.pointer.down(mouse(400, 200));
  for (let i = 1; i <= 120; i++) {
    c.pointer.move(mouse(400 + i * 40, 200 + i * 20));
    const { swing } = c.pointer.step(0.016);
    assert.ok(Math.abs(swing.x) <= 1 && Math.abs(swing.y) <= 1, 'the offset stays in the unit range');
  }
  assert.ok(c.pointer.state().x > 0.99 && c.pointer.state().y > 0.99, 'a long drag reaches the range');
  // the rig: the camera round a pivot on the view line, the same seed and input with and without
  const spin = (swing, motion = 'full', terrain = undefined) => {
    const rig = createRig({ seed: 5, force: PLAIN });
    for (let i = 0; i < 90; i++) rig.step(1 / 30, { motion, aspect: 1.6, swing, terrain });
    return { cam: { ...rig.cam }, u: { ...rig.u } };
  };
  const base = spin(null);
  const angles = (cam, from = base) => {
    const dx = from.cam.lookX - from.cam.x;
    const dy = from.cam.lookY - from.cam.y;
    const dz = from.cam.lookZ - from.cam.z;
    const len = Math.hypot(dx, dy, dz);
    const pv = [from.cam.x + (dx / len) * SWING_PIVOT, from.cam.y + (dy / len) * SWING_PIVOT,
      from.cam.z + (dz / len) * SWING_PIVOT];
    const a = [from.cam.x - pv[0], from.cam.y - pv[1], from.cam.z - pv[2]];
    const b = [cam.x - pv[0], cam.y - pv[1], cam.z - pv[2]];
    const yawOf = (v) => Math.atan2(v[0], v[2]);
    const elOf = (v) => Math.asin(v[1] / Math.hypot(...v));
    return {
      yaw: ((yawOf(b) - yawOf(a)) * 180) / Math.PI,
      pitch: ((elOf(b) - elOf(a)) * 180) / Math.PI,
      r: Math.hypot(...b) / Math.hypot(...a),
    };
  };
  const right = angles(spin({ x: 1, y: 0 }).cam);
  assert.ok(right.yaw < -20 && right.yaw >= -40.001, `a drag to the right turns the camera left, up to 40 deg (${right.yaw})`);
  near(right.r, 1, 1e-6, 'a turn round the pivot keeps the distance');
  const left = angles(spin({ x: -1, y: 0 }).cam);
  assert.ok(left.yaw > 20 && left.yaw <= 40.001, `and a drag to the left the other way (${left.yaw})`);
  const down = angles(spin({ x: 0, y: 1 }).cam);
  assert.ok(down.pitch > 5 && down.pitch <= 15.001, `a drag down raises the camera, up to 15 deg (${down.pitch})`);
  const over = angles(spin({ x: 9, y: 9 }).cam);
  assert.ok(Math.abs(over.yaw) <= 40.001 && Math.abs(over.pitch) <= 15.001, 'more than the range is cut');
  assert.deepEqual(spin({ x: 0, y: 0 }).cam, base.cam, 'no offset, the very same camera');
  const half = angles(spin({ x: 1, y: 0 }, 'calm').cam, spin(null, 'calm'));
  near(half.yaw, right.yaw / 2, 0.05, 'Calm keeps half the range');
  assert.deepEqual(spin({ x: 1, y: 1 }, 'still').cam, spin(null, 'still').cam, 'Still: no swing');
  // the ground: the camera keeps its clearance when a swing would put it under
  const hill = { riverX: () => 0, height: () => 9 };
  const low = spin({ x: 0, y: -1 }, 'full', hill);
  assert.ok(low.cam.y >= 9 + 1.3 - 1e-9, `above a hill (${low.cam.y})`);
  // the hero keeps to the flight's own place
  const swung = spin({ x: 1, y: 1 }).cam;
  near(swung.anchorZ, base.cam.anchorZ, 1e-9, 'the anchor is the unswung z');
  near(swung.anchorY, base.cam.anchorY, 1e-9, 'the anchor is the unswung height');
  assert.ok(Math.abs(swung.z - base.cam.z) > 1, 'while the camera itself moved');
});

await ok('the_swing_springs_back_over_1_2_s_as_a_function_of_the_time_since_the_release', async () => {
  const run = (steps) => {
    const w = createSwing();
    w.press();
    w.drag(0.8, -0.5);
    for (let i = 0; i < 90; i++) w.step(1 / 30);
    const at = { x: w.x, y: w.y };
    w.release();
    const out = [];
    let t = 0;
    for (const dt of steps) { t += dt; w.step(dt); out.push([t, w.x, w.y]); }
    return { at, out, w };
  };
  const fine = run(Array(240).fill(1 / 120));
  const coarse = run(Array(24).fill(1 / 12));
  assert.ok(fine.at.x > 0.7, 'held, it came to the drag');
  const at = (r, t) => r.out.find(([tt]) => Math.abs(tt - t) < 1e-9);
  for (const t of [0.25, 0.5, 1.0]) {
    near(at(fine, t)[1], at(coarse, t)[1], 1e-9, `x at ${t} s, 120 or 12 steps a second`);
    near(at(fine, t)[2], at(coarse, t)[2], 1e-9, `y at ${t} s`);
  }
  let last = Infinity;
  for (const [, x] of fine.out) { assert.ok(x <= last + 1e-12, 'never back out'); last = x; }
  const [, x12, y12] = at(fine, 1.2);
  assert.ok(Math.abs(x12) < 1e-9 && Math.abs(y12) < 1e-9, 'at rest after 1.2 s');
  assert.equal(SWING.back, 1.2);
  const mid = at(fine, 0.6)[1];
  assert.ok(mid > 0.05 * fine.at.x && mid < 0.95 * fine.at.x, `eased, not a jump (${mid})`);
});

await ok('a_press_is_a_click_within_250_ms_and_6_px_and_a_drag_otherwise', async () => {
  const flooded = (c) => c.pointer.step(0.05).flood > 0;
  for (const [what, opts, click] of [
    ['quick and still', { ms: 100, to: 0 }, true],
    ['just inside the time and the distance', { ms: CLICK.ms, to: CLICK.px - 1 }, true],
    ['too slow', { ms: CLICK.ms + 1, to: 0 }, false],
    ['moved 6 px', { ms: 100, to: CLICK.px }, false],
    ['a real drag', { ms: 100, to: 200 }, false],
  ]) {
    const c = make();
    press(c, opts);
    assert.equal(flooded(c), click, what);
  }
  const rb = make();
  rb.pointer.down(mouse(400, 200, { button: 2 }));
  rb.s.now += 50;
  rb.pointer.up(mouse(400, 200, { button: 2 }));
  assert.equal(flooded(rb), false, 'a right button is no click');
  for (const pointerType of ['touch', 'pen']) {
    const c = make();
    press(c, { event: (x, y) => mouse(x, y, { pointerType }) });
    assert.equal(flooded(c), false, `a ${pointerType} tap wakes the chrome and floods nothing`);
    
  }
  const t = make();
  t.pointer.down(mouse(400, 200, { pointerType: 'touch' }));
  t.pointer.move(mouse(560, 230, { pointerType: 'touch' }));
  for (let i = 0; i < 30; i++) t.pointer.step(0.016);
  assert.ok(t.pointer.state().x > 0.2 && t.pointer.state().y > 0, 'a finger\'s drag swings it');
  t.pointer.up(mouse(560, 230, { pointerType: 'touch' }));
  const tap = make();
  tap.pointer.down(mouse(400, 200, { pointerType: 'touch' }));
  tap.pointer.up(mouse(400, 200, { pointerType: 'touch' }));
  for (let i = 0; i < 10; i++) tap.pointer.step(0.016);
  assert.equal(tap.pointer.state().x, 0, 'a tap swings nothing');
  // two fingers are no swing
  const two = make();
  two.pointer.down(mouse(400, 200, { pointerType: 'touch', pointerId: 1 }));
  two.pointer.down(mouse(300, 200, { pointerType: 'touch', pointerId: 2 }));
  two.pointer.move(mouse(700, 200, { pointerType: 'touch', pointerId: 1 }));
  for (let i = 0; i < 30; i++) two.pointer.step(0.016);
  assert.ok(Math.abs(two.pointer.state().x) < 0.05, 'the second finger lets the swing go');
});

await ok('a_click_on_full_always_floods_however_fast_they_come', async () => {
  const c = make();
  const peaks = [];
  for (let i = 0; i < 8; i++) {
    c.s.now += 100;
    press(c, { ms: 50 });
    let peak = 0;
    for (let k = 0; k < 10; k++) peak = Math.max(peak, c.pointer.step(0.02).flood);
    peaks.push(peak);
  }
  assert.ok(peaks.every((p) => p > 0.9), `every click is a full flood (${peaks})`);
  assert.equal(c.pointer.state().clicks, 8);
});

await ok('the_flood_rises_fast_eases_out_over_1_5_s_and_is_a_function_of_the_time_since_the_click', async () => {
  const levels = (dt) => {
    const f = createFlood();
    f.fire(1);
    const out = [];
    let t = 0;
    while (t < 2 - 1e-9) { t += dt; out.push([Math.round(t * 1000) / 1000, f.step(dt)]); }
    return out;
  };
  const a = levels(1 / 100);
  const b = levels(1 / 25);
  for (const t of [0.12, 0.4, 0.8, 1.2]) {
    near(a.find(([tt]) => tt === t)[1], b.find(([tt]) => tt === t)[1], 1e-9, `level at ${t} s`);
  }
  assert.ok(a.find(([t]) => t === 0.12)[1] > 0.9, 'it is up within the rise');
  assert.ok(a.find(([t]) => t === 0.8)[1] < 0.5, 'and eased down by the middle');
  assert.equal(a.find(([t]) => t === 1.5)[1], 0, 'gone at 1.5 s');
  assert.equal(a.at(-1)[1], 0);
  let last = 0;
  let falling = false;
  for (const [, v] of a) {
    if (v < last - 1e-12) falling = true;
    if (falling) assert.ok(v <= last + 1e-12, 'once it falls it never rises');
    last = v;
  }
  assert.ok(a.every(([, v]) => v >= 0 && v <= 1));
});

await ok('calm_gives_the_soft_glow_and_still_gives_nothing', async () => {
  const calm = make({ motion: 'calm' });
  press(calm);
  let peak = 0;
  for (let k = 0; k < 30; k++) peak = Math.max(peak, calm.pointer.step(0.02).flood);
  assert.ok(peak > 0.1 && peak <= FLOOD.soft + 1e-9, `Calm: the soft glow (${peak})`);
  const still = make({ motion: 'still' });
  press(still);
  still.pointer.down(mouse(400, 200));
  still.pointer.move(mouse(700, 300));
  let max = 0;
  for (let k = 0; k < 30; k++) max = Math.max(max, still.pointer.step(0.02).flood, Math.abs(still.pointer.step(0.02).swing.x));
  assert.equal(max, 0, 'Still: no flood and no drag');
  assert.deepEqual([swingScale('full'), swingScale('calm'), swingScale('still')], [1, 0.5, 0]);
  // the level the rig is given reaches the light, and a rig with none has none
  const rig = createRig({ seed: 1 });
  rig.step(0.03, { flood: 0.7 });
  near(rig.u.flood, 0.7, 1e-12, 'u.flood');
  rig.step(0.03, {});
  assert.equal(rig.u.flood, 0, 'no flood given, none');
});

await ok('the_flood_lifts_the_bloom_the_streaks_and_the_exposure_and_nothing_else_moves', async () => {
  const input = (flood) => levelsOf({
    u: { loud: 0.4, bass: 0.3, flood },
    groove: { kick: 0, energy: 0.3, down: 0 },
    mix: { bg: 0.8, exposure: 1, lift: 0.04 },
    accents: { barcode: 0, mosh: 0, vhs: 0, sort: 0, flare: 0, ca: 0 },
    signal: { vhs: 0, block: 0, sort: 0 },
    budget: { grit: true, bloom2: true },
  });
  const off = input(0);
  const on = input(1);
  assert.ok(on.strengths.bloom > off.strengths.bloom + 0.5);
  assert.ok(on.strengths.anamorphic > off.strengths.anamorphic + 0.2);
  assert.ok(on.exposure > off.exposure * 1.2);
  for (const k of ['chroma', 'vhs', 'mosh', 'sort', 'barcode', 'grain', 'dither']) {
    assert.equal(on.strengths[k], off.strengths[k], `${k} is the same`);
  }
  assert.deepEqual(input(undefined), off, 'a rig with no flood field reads as none');
});

await ok('live_input_never_enters_a_seeds_frame_the_rig_with_no_pointer_is_the_rig_with_a_resting_one', async () => {
  const run = (extra) => {
    const rig = createRig({ seed: 9 });
    for (let i = 0; i < 120; i++) rig.step(1 / 30, { motion: 'full', aspect: 1.6, ...extra });
    return { cam: { ...rig.cam }, u: { ...rig.u } };
  };
  assert.deepEqual(run({}), run({ mouse: { x: 0, y: 0 }, swing: { x: 0, y: 0 }, flood: 0 }));
  assert.notDeepEqual(run({ mouse: { x: 1, y: 0.5 } }).cam, run({}).cam, 'the follow moves the camera');
  const src = readFileSync(new URL('../../../bins/svolderd/web/themes/voidgarden/scene-wire.js', import.meta.url), 'utf8');
  const frameFor = src.slice(src.indexOf('async function frameFor'), src.indexOf('return {\n    loop,'));
  assert.ok(frameFor.length > 500 && !/pointer|swing|flood|mouse/.test(frameFor), 'frameFor reads no pointer');
});

await ok('a_full_swing_keeps_the_flights_clearance_over_the_real_terrain_seeds_1_to_40', async () => {
  const { createTerrain } = await import('../../../bins/svolderd/web/themes/voidgarden/layers/land.js');
  const swings = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];
  const ring = [[3, 0], [-3, 0], [0, 3], [0, -3], [2.1, 2.1], [-2.1, -2.1], [2.1, -2.1], [-2.1, 2.1]];
  const worst = { wall: -99, occl: -99, under: 99 };
  let moved = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const terrain = createTerrain(seed);
    const rig = createRig({ seed, force: PLAIN });
    const rest = createRig({ seed, force: PLAIN });
    for (let i = 0; i < 30 * 60; i++) {
      const [sx, sy] = swings[Math.floor(i / 45) % swings.length];
      rig.step(1 / 30, {
        motion: 'full', aspect: 1.6, swing: { x: sx, y: sy }, terrain, features: { loud: 0.6 }, cues: { volume: 0.5 },
      });
      rest.step(1 / 30, { motion: 'full', aspect: 1.6, terrain, features: { loud: 0.6 }, cues: { volume: 0.5 } });
      if (Math.hypot(rig.cam.x - rest.cam.x, rig.cam.z - rest.cam.z) > 3) moved++;
      const c = rig.cam;
      assert.ok(Number.isFinite(c.x + c.y + c.z + c.lookX + c.lookY + c.lookZ), `finite, seed ${seed}`);
      worst.under = Math.min(worst.under, c.y - Math.max(terrain.height(c.x, c.z), 0));
      for (const [ox, oz] of ring) {
        worst.wall = Math.max(worst.wall, Math.max(terrain.height(c.x + ox, c.z + oz), 0) - c.y);
      }
      // the hero (size 2) on its anchor: rock over the line from the camera
      const az = c.anchorZ - 23;
      const hx = (terrain.flightX ?? terrain.riverX)(az);
      const hy = Math.max(Math.max(terrain.height(hx, az), 0) + 4.1, c.anchorY * 0.35 + 4.1) + 0.6;
      for (let k = 1; k < 20; k++) {
        const t = k / 20;
        const o = Math.max(terrain.height(c.x + (hx - c.x) * t, c.z + (az - c.z) * t), 0) - (c.y + (hy - c.y) * t);
        worst.occl = Math.max(worst.occl, o);
      }
    }
  }
  assert.ok(moved > 1000, `the swing still moves the camera: ${moved} frames`);
  if (process.env.VG_NUMBERS) console.log(JSON.stringify(worst), moved);
  assert.ok(worst.under >= 1.3 - 1e-6, `never under the ground: ${worst.under}`);
  assert.ok(worst.wall <= 0.5, `no ground above the camera within 3 units: ${worst.wall}`);
  assert.ok(worst.occl <= 2.5, `the hero is not behind more rock than at rest: ${worst.occl}`);
});

await ok('the_cursor_is_hidden_over_the_scene_its_still_the_hud_and_the_unpinned_panel_only_under_vg_dim', async () => {
  const css = readFileSync(new URL('../../../bins/svolderd/web/themes/voidgarden/style.css', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => /cursor:\s*none/.test(m[2]));
  assert.equal(rules.length, 1, 'one rule hides the cursor');
  const sel = rules[0][1].trim().replace(/\s+/g, ' ');
  assert.equal(
    sel,
    '#voidgarden.vg-dim :is(#vg-scene, #vg-still, #vg-hud, #vg-hud *), '
      + '#voidgarden.vg-dim:not([data-pinned="1"]) :is(#vg-panel, #vg-panel *)',
    'under vg-dim: the scene, its still, the HUD and the unpinned panel',
  );
  assert.ok(sel.split(/,\s*(?=#voidgarden)/).every((part) => part.includes('.vg-dim')), 'every part is under vg-dim');
  assert.ok(!/vg-dash|vg-menu|vg-sheet|vg-list/.test(sel), 'never over the dash, a menu, a list or the sheet');
  assert.match(css, /#vg-scene\s*\{[^}]*touch-action:\s*none/, 'a finger\'s drag is the scene\'s');
});

console.log(`voidgarden-pointer: ${n} ok`);
process.exit(0);
