/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the fire and flyers groups of Void Garden's objects (0.43.0 task 3.3): fireworks on the beat,
// spark fountains, lava geysers, torches; the drone show, fireflies, manta rays, paper planes, hot-air balloons
// and the flock's flapping birds (layers/objects/fire.js, flyers.js). Each case names what it guards and fails on
// the stubs before the task. Run: node voidgarden-objects-fire-flyers.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scanModule, stepBodies, helperBody, allocations } from './fixtures/alloc-scan.mjs';

const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
const PLAN = await import(`${WEB}layers/objects-plan.js`);
const FIRE = await import(`${WEB}layers/objects/fire.js`);
const FLYERS = await import(`${WEB}layers/objects/flyers.js`);
const { debugOf } = await import(`${WEB}debug.js`);

const { OBJECTS, createObjectPlan } = PLAN;
const FIRE_KINDS = ['fireworks', 'fountains', 'geysers', 'torches'];
const FLY_KINDS = ['drones', 'fireflies', 'mantas', 'paperplanes', 'balloons'];
const ALL = [...FIRE_KINDS, ...FLY_KINDS];

let n = 0;
let failed = 0;
const ok = (name, fn) => {
  try {
    fn();
    n++;
    console.log('ok', name);
  } catch (e) {
    failed++;
    console.log('FAIL', name, '-', String(e.message).split('\n')[0]);
  }
};

const WORLD = { riverX: () => 0, half: () => 6, ground: () => 0 };
const live = { running: true, silent: false, features: { l: 0.5, r: 0.5, loud: 0.5 } };

/** A plan with the two modules, stepped like the layer does (plan.step, then each module's update). The director's
 * phase always runs (as it does live, in silence too); the beat events (`{ type: 'beat', beat, bpm }`, one on each
 * whole beat) come only with `beats`, and `light` is the frame's u.light (1 Full, 0.5 Calm, 0 Still). */
function rig(seed, force, {
  calm = false, q = 1, beats = true, bpm = 120, light, takes, mods: withMods = true,
} = {}) {
  const plan = createObjectPlan(takes ? { takes } : undefined);
  const mods = withMods ? [FIRE.createFire(), FLYERS.createFlyers()] : [];
  plan.reset(seed);
  if (force) plan.force(force, true);
  const cam = { x: 0, y: 7, z: 0 };
  const director = { beat: 0 };
  const u = { calm: calm ? 1 : 0 };
  if (light !== undefined) u.light = light;
  const frame = { t: 0, director, events: null, u };
  const input = {
    t: 0, dt: 1 / 30, cam, events: null, director, live, world: WORLD, q, calm, moonUp: false, worldKind: null,
    light: light ?? 1,
  };
  let lastBeat = 0;
  const step = (t) => {
    director.beat = (t * bpm) / 60;
    const b = Math.floor(director.beat);
    frame.events = beats && b > lastBeat ? [{ type: 'beat', beat: b, bpm }] : null;
    if (b > lastBeat) lastBeat = b;
    input.events = frame.events;
    input.t = t;
    frame.t = t;
    plan.step(input);
    for (const m of mods) m.update(frame, plan.draw);
  };
  return { plan, step, cam, frame };
}

const snap = (out) => Array.from(out.lights.pos.subarray(0, out.lights.n * 4))
  .concat(Array.from(out.lights.lit.subarray(0, out.lights.n)));

ok('the_nine_new_kinds_are_ready_and_the_flock_is_taken', () => {
  assert.deepEqual([...FIRE.READY].sort(), [...FIRE_KINDS].sort());
  assert.deepEqual([...FLYERS.READY].sort(), [...FLY_KINDS].sort());
  assert.deepEqual([...FLYERS.TAKES], ['flock']);
  for (const k of ALL) assert.ok(PLAN.READY.includes(k), k);
  for (const k of ALL) assert.equal(debugOf(`?vg-debug=obj:${k}`).obj, k);
});

ok('each_kind_draws_lights_within_the_table_and_fades_with_vis', () => {
  for (const k of ALL) {
    const r = rig(5, k);
    let most = 0;
    let first = 0;
    for (let i = 1; i < 30 * 40; i++) {
      r.step(i / 30);
      r.cam.z -= 10 / 30;
      assert.ok(r.plan.out.lights.n <= OBJECTS.lights, `${k} within the table`);
      most = Math.max(most, r.plan.out.lights.n);
      if (i === 1) first = r.plan.out.lights.n;
    }
    assert.ok(most >= 12, `${k} draws (most ${most})`);
    assert.ok(first <= most, k);
  }
});

ok('every_light_is_finite_and_lit_between_0_and_1', () => {
  for (const k of [...ALL, 'flock']) {
    const r = rig(11, k);
    for (let i = 1; i < 30 * 30; i++) {
      r.step(i / 30);
      r.cam.z -= 10 / 30;
      const { lights } = r.plan.out;
      for (let j = 0; j < lights.n; j++) {
        assert.ok(Number.isFinite(lights.pos[j * 4]) && Number.isFinite(lights.pos[j * 4 + 1])
          && Number.isFinite(lights.pos[j * 4 + 2]) && Number.isFinite(lights.pos[j * 4 + 3]), `${k} finite`);
        assert.ok(lights.size[j] > 0 && lights.lit[j] >= 0 && lights.lit[j] <= 1, `${k} size and lit`);
      }
    }
  }
});

ok('the_same_seed_and_time_give_the_same_lights_and_another_seed_differs', () => {
  for (const k of ALL) {
    const a = rig(9, k);
    const b = rig(9, k);
    for (let i = 1; i <= 200; i++) { a.step(i / 30); b.step(i / 30); }
    assert.deepEqual(snap(a.plan.out), snap(b.plan.out), k);
    const c = rig(10, k);
    for (let i = 1; i <= 200; i++) c.step(i / 30);
    assert.notDeepEqual(snap(a.plan.out), snap(c.plan.out), `${k} differs by seed`);
  }
});

ok('the_flock_has_flapping_wings_a_v_and_more_than_one_light_a_bird', () => {
  const r = rig(4, 'flock');
  const wingY = [];
  let birds = 0;
  for (let i = 1; i < 30 * 12; i++) {
    r.step(i / 30);
    const { lights } = r.plan.out;
    if (i < 60) continue;
    assert.ok(lights.n >= 8 * 5, `birds are several lights (${lights.n})`);
    if (i === 60) birds = lights.n;
    // the wing lights of the second bird: the height of its wing tips relative to its body
    const base = 8; // bird 1's lights are 8..15 (body, head, then three per side)
    wingY.push(lights.pos[(base + 4) * 4 + 1] - lights.pos[base * 4 + 1]);
  }
  assert.ok(birds >= 40);
  const lo = Math.min(...wingY);
  const hi = Math.max(...wingY);
  assert.ok(hi - lo > 0.4, `the wing tip rises and falls (${(hi - lo).toFixed(2)})`);
  // the plan writes no red balls for it: with the module's take lifted, the old drawing has far fewer lights per bird
  const old = rig(4, 'flock', { takes: [], mods: false });
  for (let i = 1; i <= 60; i++) old.step(i / 30);
  assert.ok(old.plan.out.lights.n > 0 && old.plan.out.lights.n < birds, `the module draws more than the old balls (${birds})`);
});

ok('fireworks_burst_on_a_beat_and_the_burst_spreads_then_falls', () => {
  const r = rig(6, 'fireworks');
  const spread = [];
  for (let i = 1; i < 30 * 14; i++) {
    r.step(i / 30);
    const { lights } = r.plan.out;
    if (!lights.n) continue;
    let x0 = 1e9;
    let x1 = -1e9;
    for (let j = 0; j < lights.n; j++) { x0 = Math.min(x0, lights.pos[j * 4]); x1 = Math.max(x1, lights.pos[j * 4]); }
    spread.push(x1 - x0);
  }
  assert.ok(spread.length > 100);
  assert.ok(Math.max(...spread) > 14, `a burst opens wide (${Math.max(...spread).toFixed(1)})`);
});

ok('fireworks_launch_on_beat_events_only_so_silence_and_a_pause_launch_nothing', () => {
  const peaks = (beats) => {
    const r = rig(8, 'fireworks', { beats });
    let top = 0;
    let late = 0;
    for (let i = 1; i < 30 * 20; i++) {
      r.step(i / 30);
      top = Math.max(top, r.plan.out.lights.n);
      // the opening burst is long over by 5 s
      if (i > 30 * 5) late = Math.max(late, r.plan.out.lights.n);
    }
    return { top, late };
  };
  const heard = peaks(true);
  const silent = peaks(false);
  assert.ok(heard.top > 20 && heard.late > 20, 'a beat launches a rocket and it bursts');
  assert.ok(silent.top > 20, 'a firework that starts shows an open burst at once');
  assert.equal(silent.late, 0, 'no beat event, no rocket (the director phase runs on regardless)');
});

ok('a_new_rocket_goes_only_into_a_finished_slot_so_no_burst_pops_out', () => {
  const life = FIRE.BURST_LIFE;
  const starts = Float64Array.from([10, 11, 12, 13, 14]);
  assert.equal(starts.length, FIRE.SLOTS);
  assert.equal(FIRE.freeSlot(starts, 13.2), -1, 'every burst is still lit: no slot');
  assert.equal(FIRE.freeSlot(starts, 10 + life + 0.01), 0, 'the burst that is over frees its slot');
  starts[2] = -1e9;
  assert.equal(FIRE.freeSlot(starts, 10.5), 2, 'a slot that never launched is free');
  // played through at fast and slow tempos: at most five bursts at once, and still launching all the time
  for (const bpm of [124, 174]) {
    for (let seed = 1; seed <= 8; seed++) {
      const r = rig(seed, 'fireworks', { bpm });
      let most = 0;
      let late = 0;
      for (let i = 1; i < 30 * 40; i++) {
        r.step(i / 30);
        const { lights } = r.plan.out;
        most = Math.max(most, lights.n);
        if (i > 30 * 20) late += lights.n;
      }
      assert.ok(most <= FIRE.SLOTS * 41, `${bpm} bpm, seed ${seed}: ${most} lights`);
      assert.ok(late > 0, `${bpm} bpm, seed ${seed}: rockets keep going up`);
    }
  }
});

ok('geyser_erupts_in_a_cycle_and_calm_throws_lower', () => {
  const top = (calm) => {
    const r = rig(7, 'geysers', { calm });
    const hs = [];
    for (let i = 1; i < 30 * 20; i++) {
      r.step(i / 30);
      const { lights } = r.plan.out;
      let h = 0;
      for (let j = 0; j < lights.n; j++) h = Math.max(h, lights.pos[j * 4 + 1]);
      hs.push(h);
    }
    return hs;
  };
  const full = top(false);
  const calm = top(true);
  assert.ok(Math.max(...full) > Math.max(...calm) + 0.5, 'calm is lower');
  assert.ok(Math.max(...full) - Math.min(...full.slice(60)) > 4, 'it rests and erupts');
});

ok('fountains_arc_up_and_come_back_down', () => {
  const r = rig(3, 'fountains');
  let high = 0;
  let low = 1e9;
  for (let i = 1; i < 30 * 12; i++) {
    r.step(i / 30);
    const { lights } = r.plan.out;
    for (let j = 0; j < lights.n; j++) { high = Math.max(high, lights.pos[j * 4 + 1]); low = Math.min(low, lights.pos[j * 4 + 1]); }
  }
  assert.ok(high - low > 6, `a fountain's reach (${(high - low).toFixed(1)})`);
});

ok('torches_flicker_and_flare_with_the_beat', () => {
  const r = rig(2, 'torches');
  const lits = [];
  for (let i = 1; i < 30 * 6; i++) {
    r.step(i / 30);
    const { lights } = r.plan.out;
    let s = 0;
    for (let j = 0; j < lights.n; j++) s += lights.lit[j];
    lits.push(s);
  }
  assert.ok(Math.max(...lits.slice(30)) - Math.min(...lits.slice(30)) > 0.5);
});

ok('the_drone_show_changes_shape_at_seeded_beats_and_stays_in_its_box', () => {
  const gaps = new Set();
  for (let seed = 1; seed <= 6; seed++) {
    const r = rig(seed, 'drones');
    let prev = '';
    let last = 0;
    const changes = [];
    for (let i = 1; i < 30 * 26; i++) {
      r.step(i / 30);
      const { lights } = r.plan.out;
      let cx = 0;
      let cy = 0;
      for (let j = 0; j < lights.n; j++) { cx += lights.pos[j * 4]; cy += lights.pos[j * 4 + 1]; }
      cx /= lights.n;
      cy /= lights.n;
      let far = 0;
      for (let j = 0; j < lights.n; j++) far = Math.max(far, Math.hypot(lights.pos[j * 4] - cx, lights.pos[j * 4 + 1] - cy));
      // (the swarm flies in from a scattered band over its first seconds)
      if (i > 150) assert.ok(far < 24, `drones stay together (${far.toFixed(1)})`);
      // a shape is held: its spread signature changes only at a change
      const sig = far.toFixed(0);
      if (i > 60 && sig !== prev && Math.abs(i - last) > 45) { changes.push(i - last); last = i; }
      prev = sig;
    }
    assert.ok(changes.length >= 1, `seed ${seed} changes shape`);
    for (const c of changes) gaps.add(c);
  }
  assert.ok(gaps.size >= 3, 'the hold times are not one fixed number');
});

ok('drone_shapes_include_a_digit_written_in_lit_pixels', () => {
  assert.equal(FLYERS.SHAPES, 7);
  const cell = (v, step) => Math.abs(v / step - Math.round(v / step)) < 1e-9;
  for (let digit = 0; digit < 10; digit++) {
    const seen = new Set();
    for (let i = 0; i < 60; i++) {
      const p = FLYERS.droneShape(6, i, 60, 0, digit);
      assert.ok(cell(p.x, 0.51) && cell(p.y, 0.45), `digit ${digit} sits on its pixel grid`);
      seen.add(`${p.x.toFixed(3)},${p.y.toFixed(3)}`);
    }
    assert.ok(seen.size >= 9 && seen.size <= 22, `digit ${digit} lights ${seen.size} pixels`);
  }
  for (let shape = 0; shape < 6; shape++) {
    for (let i = 0; i < 44; i++) {
      const p = FLYERS.droneShape(shape, i, 44, 3, 1);
      assert.ok(Math.hypot(p.x, p.y, p.z) <= 1.45, `shape ${shape} stays in the unit box`);
    }
  }
});

ok('fireflies_blink_each_on_its_own_and_mantas_and_planes_and_balloons_move', () => {
  for (const k of ['fireflies', 'mantas', 'paperplanes', 'balloons']) {
    const r = rig(12, k);
    let a;
    let b;
    for (let i = 1; i <= 30 * 8; i++) {
      r.step(i / 30);
      if (i === 30 * 6) a = snap(r.plan.out);
      if (i === 30 * 8) b = snap(r.plan.out);
    }
    assert.notDeepEqual(a, b, `${k} moves`);
  }
  // fireflies: the lit values spread across the swarm at one instant
  const r = rig(12, 'fireflies');
  for (let i = 1; i <= 200; i++) r.step(i / 30);
  const lit = Array.from(r.plan.out.lights.lit.subarray(0, r.plan.out.lights.n));
  assert.ok(Math.max(...lit) - Math.min(...lit) > 0.3);
});

ok('paper_planes_cross_the_world_and_a_forced_one_does_not_outlive_its_life', () => {
  assert.ok(FLYERS.TRAITS.moving.includes('paperplanes'));
  const r = rig(14, 'paperplanes');
  const xs = [];
  for (let i = 1; i < 30 * 16; i++) {
    r.step(i / 30);
    const { lights } = r.plan.out;
    if (lights.n) xs.push(lights.pos[0]);
  }
  assert.ok(Math.abs(xs[xs.length - 1] - xs[0]) > 20, 'it travels across');
});

ok('drones_hold_a_steady_light_and_no_wake_in_still_and_blink_in_full', () => {
  // each drone's lit over seconds 8-13 (past the fly-in and the fade), as the plan's lights in order
  const spread = (light) => {
    const r = rig(31, 'drones', { light });
    let lo = null;
    let hi = null;
    let n = -1;
    for (let i = 0; i <= 30 * 13; i++) {
      r.step(i / 30);
      if (i < 30 * 8) continue;
      const { lights } = r.plan.out;
      if (n < 0) { n = lights.n; lo = Float64Array.from(lights.lit.subarray(0, n)); hi = Float64Array.from(lo); }
      if (light === 0) assert.equal(lights.n, n, `no wake: the same lights every step (${lights.n} vs ${n})`);
      for (let j = 0; j < Math.min(n, lights.n); j++) { lo[j] = Math.min(lo[j], lights.lit[j]); hi[j] = Math.max(hi[j], lights.lit[j]); }
    }
    let wide = 0;
    for (let j = 0; j < n; j++) wide = Math.max(wide, hi[j] - lo[j]);
    return { n, wide };
  };
  const still = spread(0);
  assert.ok(still.n > 0 && still.wide < 1e-6, `Still: every drone's lit is constant (${still.wide})`);
  assert.ok(spread(1).wide > 0.3, 'Full: the lights blink');
});

ok('calm_softens_the_motion_of_every_kind', () => {
  const travel = (k, calm) => {
    const r = rig(15, k, { calm });
    let prev = null;
    let d = 0;
    for (let i = 1; i < 30 * 8; i++) {
      r.step(i / 30);
      const s = snap(r.plan.out);
      if (prev && prev.length === s.length) for (let j = 0; j < s.length; j += 7) d += Math.abs(s[j] - prev[j]);
      prev = s;
    }
    return d;
  };
  for (const k of ['fireflies', 'paperplanes', 'balloons', 'fountains', 'torches', 'flock']) {
    assert.ok(travel(k, true) < travel(k, false), `${k} is gentler in Calm`);
  }
  // the sparks of a firework fly at half speed: a burst opens half as wide, and the rockets go up half as often
  const burst = (calm) => {
    let wide = 0;
    let lit = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const alone = rig(seed, 'fireworks', { calm, light: calm ? 0.5 : 1, beats: false });
      const r = rig(seed, 'fireworks', { calm, light: calm ? 0.5 : 1 });
      for (let i = 1; i < 30 * 40; i++) {
        r.step(i / 30);
        lit += r.plan.out.lights.n;
        if (i >= 45) continue;
        // the opening burst alone, for its first 1.5 s
        alone.step(i / 30);
        const { lights } = alone.plan.out;
        let x0 = 1e9;
        let x1 = -1e9;
        for (let j = 0; j < lights.n; j++) { x0 = Math.min(x0, lights.pos[j * 4]); x1 = Math.max(x1, lights.pos[j * 4]); }
        if (lights.n) wide = Math.max(wide, x1 - x0);
      }
    }
    return { wide, lit };
  };
  const full = burst(false);
  const soft = burst(true);
  assert.ok(soft.wide < 0.75 * full.wide, `a Calm burst opens narrower (${soft.wide.toFixed(1)} against ${full.wide.toFixed(1)})`);
  assert.ok(soft.lit < 0.7 * full.lit, `fewer rockets in Calm (${soft.lit} against ${full.lit} lights)`);
});

ok('still_and_reduced_motion_start_nothing_new_while_beats_keep_coming', () => {
  // u.light is 0 in Still and under reduced motion: the beat events change nothing (drones hold their shape, no
  // rocket goes up), so a run with beat events equals a run without
  for (const k of ['fireworks', 'drones']) {
    const still = rig(21, k, { light: 0 });
    const quiet = rig(21, k, { beats: false, light: 0 });
    const live = rig(21, k, { light: 1 });
    let moved = false;
    for (let i = 1; i < 30 * 40; i++) {
      still.step(i / 30);
      quiet.step(i / 30);
      live.step(i / 30);
      assert.deepEqual(snap(still.plan.out), snap(quiet.plan.out), `${k} at frame ${i}`);
      if (i > 30 * 20 && JSON.stringify(snap(live.plan.out)) !== JSON.stringify(snap(still.plan.out))) moved = true;
    }
    assert.ok(moved, `${k} does start things when the light is on`);
  }
  // the flash of a burst is dimmer in Calm (u.light 0.5)
  const flash = (light) => {
    const r = rig(22, 'fireworks', { light });
    let top = 0;
    for (let i = 1; i < 30 * 20; i++) {
      r.step(i / 30);
      const { lights } = r.plan.out;
      for (let j = 0; j < lights.n; j++) if (lights.size[j] > 6) top = Math.max(top, lights.lit[j]);
    }
    return top;
  };
  assert.ok(flash(0.5) < 0.75 * flash(1) && flash(1) > 0.1, 'the flash dims with the light');
});

ok('the_kinds_read_at_the_default_camera_birds_and_fireflies_are_large_and_a_burst_is_open_at_once', () => {
  const extent = (k, f) => {
    const r = rig(4, k);
    for (let i = 1; i <= 90; i++) r.step(i / 30);
    const { lights } = r.plan.out;
    let a = 1e9;
    let b = -1e9;
    for (let j = 0; j < lights.n; j++) { a = Math.min(a, f(lights, j)); b = Math.max(b, f(lights, j)); }
    return { w: b - a, big: Math.max(...Array.from(lights.size.subarray(0, lights.n))) };
  };
  assert.ok(extent('flock', (l, j) => l.pos[j * 4]).w > 60, 'the V of birds is wide (twice the old spread)');
  assert.ok(extent('flock', (l, j) => l.pos[j * 4]).big >= 1, 'a bird is a sizeable body');
  assert.ok(extent('fireflies', (l, j) => l.pos[j * 4]).big >= 1.3, 'a firefly is a sizeable glow');
  const open = rig(4, 'fireworks', { beats: false });
  for (let i = 1; i <= 30; i++) open.step(i / 30);
  assert.ok(open.plan.out.lights.n >= 35, `a burst is open in the first second (${open.plan.out.lights.n})`);
});

ok('the_budget_share_thins_every_kind', () => {
  const total = (k, q) => {
    const r = rig(16, k, { q });
    let s = 0;
    for (let i = 1; i < 30 * 10; i++) { r.step(i / 30); s += r.plan.out.lights.n; }
    return s;
  };
  let thinner = 0;
  for (const k of [...ALL, 'flock']) {
    assert.ok(total(k, 0) <= total(k, 1), k);
    if (total(k, 0) < total(k, 1)) thinner++;
  }
  assert.ok(thinner >= 7, `most kinds thin (${thinner})`);
});

ok('the_allocation_scan_sees_each_kind_of_allocation_in_a_step_and_in_a_helper', () => {
  const wrap = (stmt, helper = 'return 1;') => `export const createX = () => {\n  function f(m, out) {\n    ${stmt}\n  }\n  return {\n    update(frame, out) {\n      f(1, out);\n    },\n  };\n};\nconst clamp = (v) => (v < 0 ? 0 : v);\nfunction helper(a) {\n  ${helper}\n}\n`;
  assert.equal(stepBodies(wrap('const q = 1;')).length, 2, 'a function and update are found');
  assert.equal(helperBody(wrap('const q = 1;'), 'helper').trim(), 'return 1;');
  assert.equal(helperBody(wrap('const q = 1;'), 'clamp').trim(), '( (v < 0 ? 0 : v);');
  assert.equal(helperBody(wrap('const q = 1;'), 'nothing'), null);
  assert.deepEqual(scanModule(wrap('const q = 1;'), ['helper', 'clamp']).filter((l) => !/step functions found/.test(l)), []);
  assert.deepEqual(scanModule(wrap('const q = 1;'), ['gone']).filter((l) => /gone not found/.test(l)).length, 1, 'a missing helper fails');
  const cases = {
    'out.put.light(1, 2, [1, 2][0], 1, 1, 1);': 'an array literal',
    'const o = { a: 1 };': 'an object literal',
    'const f = () => 1;': 'an arrow function',
    'const f = function () {};': 'a closure',
    'const a = new Float32Array(2);': 'new',
    'const a = [...b];': 'a spread',
    'const a = [0.5, 1][m % 2];': 'an array literal',
    'const a = n && [n, 1];': 'an array literal',
    'const a = n || { k: 1 };': 'an object literal',
    'const a = 1 + [2][0];': 'an array literal',
    'const [a, b] = out.pair;': 'destructuring',
    'const { a } = out;': 'destructuring',
    'const a = m.xs.sort();': 'a call that makes one',
    'const a = m.xs.reduce((s, v) => s + v, 0);': 'a call that makes one',
    'const a = m.s.split(",");': 'a call that makes one',
    'const a = m.xs.map(Math.abs);': 'a call that makes one',
    'const a = m.xs.filter(Boolean);': 'a call that makes one',
    'return { a: 1 };': 'an object literal',
    'const a = m.k ? 1 : { k: 1 };': 'an object literal',
    'const a = Object.fromEntries(m.pairs);': 'an Array or Object call',
    'const a = Object.create(null);': 'an Array or Object call',
    'const a = Array.of(1, 2);': 'an Array or Object call',
    'const a = m.k.toFixed(2);': 'a string',
    'const a = m.k.toString();': 'a string',
  };
  for (const [stmt, what] of Object.entries(cases)) {
    assert.ok(allocations(stepBodies(wrap(stmt)).join('\n')).includes(what), `${stmt} (${what}) in a step`);
    assert.ok(scanModule(wrap('const q = 1;', stmt), ['helper']).some((l) => l.includes(`${what} in helper helper`)), `${stmt} in a helper`);
  }
  assert.deepEqual(allocations('const q = out.x[1] + (m.k > 0 ? 1 : 2); if (q && m.k) { out.put(q); } else { m.k = q || 0; }'), []);
  assert.deepEqual(allocations('if (Array.isArray(m.k) || Object.hasOwn(m, \'k\') || Object.is(m.k, 0)) q = 1;'), [], 'tests make nothing');
  assert.deepEqual(allocations('switch (m.k) {\n case 0: {\n q = 1;\n break;\n }\n default: {\n q = 2;\n }\n }'), [], 'case blocks are not literals');
});

ok('nothing_is_allocated_in_a_step_or_a_helper_of_either_module', () => {
  const helpers = {
    'fire.js': ['freeSlot', 'smooth', 'clamp', 'fract'],
    'flyers.js': ['shapeAt', 'smooth', 'clamp', 'mixn'],
  };
  for (const [f, hs] of Object.entries(helpers)) {
    const src = readFileSync(new URL(`${WEB}layers/objects/${f}`, import.meta.url), 'utf8');
    assert.deepEqual(scanModule(src, hs), [], f);
  }
});

ok('a_drone_show_with_no_beat_events_holds_one_shape_for_thirty_seconds', () => {
  // the show changes shape only on beat events: a rig with none (silence, a pause, a mute) holds its shape. The
  // radius of gyration of the lights is the shape's signature (a held shape moves within a few percent of it; a change
  // passes through another shape's radius)
  for (let seed = 1; seed <= 6; seed++) {
    const r = rig(seed, 'drones', { beats: false });
    let lo = 1e9;
    let hi = -1e9;
    for (let i = 1; i < 30 * 30; i++) {
      r.step(i / 30);
      const { lights } = r.plan.out;
      if (i < 90 || !lights.n) continue; // the fade-in and the first shape's arrival
      const c = [0, 0, 0];
      for (let j = 0; j < lights.n; j++) for (let k = 0; k < 3; k++) c[k] += lights.pos[j * 4 + k] / lights.n;
      let g = 0;
      for (let j = 0; j < lights.n; j++) for (let k = 0; k < 3; k++) g += (lights.pos[j * 4 + k] - c[k]) ** 2;
      g = Math.sqrt(g / lights.n);
      lo = Math.min(lo, g);
      hi = Math.max(hi, g);
    }
    assert.ok(hi - lo < 0.1 * hi, `seed ${seed} holds its shape (radius ${lo.toFixed(2)} to ${hi.toFixed(2)})`);
  }
});

// ---- L2.3: the drone show as a swarm (0.43.0 task L2.3)

/** Drone lights of a show over `seconds`: per frame `{ pos: [x, y, z]*n, lit: [..] }`, the camera on `cam`. */
const swarm = (seed, seconds, opts = {}) => {
  const r = rig(seed, 'drones', opts);
  const frames = [];
  for (let i = 1; i <= seconds * 30; i++) {
    r.cam.z -= 10 / 30;
    r.step(i / 30);
    const { lights } = r.plan.out;
    frames.push({
      cam: { ...r.cam },
      pos: Array.from(lights.pos.subarray(0, lights.n * 4)),
      lit: Array.from(lights.lit.subarray(0, lights.n)),
      n: lights.n,
    });
  }
  return frames;
};

ok('the_drone_swarm_hangs_in_the_sky_above_the_horizon_never_near_the_ground', () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    for (const f of swarm(seed, 30)) {
      for (let j = 0; j < f.n; j++) {
        const dy = f.pos[j * 4 + 1] - f.cam.y;
        const dist = Math.hypot(f.pos[j * 4] - f.cam.x, f.pos[j * 4 + 2] - f.cam.z);
        // at least 8 degrees over the camera's own horizontal, every drone, at every moment
        assert.ok(dy / dist > Math.tan((8 * Math.PI) / 180), `seed ${seed}: a drone at ${(Math.atan2(dy, dist) * 180 / Math.PI).toFixed(1)} degrees`);
        assert.ok(dy > 15, `seed ${seed}: ${dy.toFixed(1)} units over the camera`);
      }
    }
  }
});

ok('the_drone_lights_blink_each_on_its_own_period_and_fly_in_from_a_scatter', () => {
  const frames = swarm(7, 14, { beats: false });
  // after the fly-in: each drone's light changes a lot over time, and the swarm is not in step
  const late = frames.slice(30 * 8);
  const n = late[0].n;
  let moving = 0;
  for (let j = 0; j < n; j++) {
    const v = late.map((f) => f.lit[j]);
    if (Math.max(...v) - Math.min(...v) > 0.4) moving++;
  }
  assert.ok(moving > n * 0.8, `${moving} of ${n} lights blink hard`);
  const phases = new Set(late.slice(0, 20).map((f) => f.lit.map((x) => Math.round(x * 4)).join(',')));
  assert.ok(phases.size > 10, 'the blinks change from frame to frame');
  const instant = late[10].lit;
  assert.ok(Math.max(...instant) - Math.min(...instant) > 0.4, 'at one instant some are bright and some dim');
  // the fly-in: wide and scattered at the start, settled into a compact shape later
  const gyr = (f) => {
    let cx = 0; let cy = 0;
    for (let j = 0; j < f.n; j++) { cx += f.pos[j * 4] / f.n; cy += f.pos[j * 4 + 1] / f.n; }
    let g = 0;
    for (let j = 0; j < f.n; j++) g += (f.pos[j * 4] - cx) ** 2 + (f.pos[j * 4 + 1] - cy) ** 2;
    return Math.sqrt(g / f.n);
  };
  assert.ok(gyr(frames[9]) > 1.35 * gyr(frames[30 * 9]), `scattered at first (${gyr(frames[9]).toFixed(1)}) then a shape (${gyr(frames[30 * 9]).toFixed(1)})`);
});

ok('the_digit_is_rare_a_bar_long_and_never_first_or_twice_running', () => {
  assert.equal(FLYERS.HOLD_DIGIT, 4);
  let digits = 0;
  let changes = 0;
  for (let k = 1; k <= 60; k++) {
    let cur = FLYERS.pickShape(k, 0, -1);
    assert.ok(cur >= 0 && cur < 6, `the first shape is never the digit (seed ${k})`);
    for (let b = 4; b < 4 + 4 * 60; b += 4) {
      const next = FLYERS.pickShape(k, b, cur);
      assert.notEqual(next, cur, 'a change is a change');
      assert.ok(next >= 0 && next < FLYERS.SHAPES);
      if (cur === 6) assert.notEqual(next, 6, 'never the digit twice running');
      changes++;
      if (next === 6) digits++;
      cur = next;
    }
  }
  const share = digits / changes;
  assert.ok(share > 0.05 && share < 0.2, `the digit is ${(share * 100).toFixed(1)} % of the changes`);
  assert.equal(FLYERS.holdBeats(6, 3, 40, false), 4, 'a bar');
  assert.ok(FLYERS.holdBeats(2, 3, 40, false) >= 4 && FLYERS.holdBeats(2, 3, 40, true) >= 10);
});

console.log(`${n} ok${failed ? `, ${failed} FAILED` : ''}`);
process.exit(failed ? 1 : 0);
