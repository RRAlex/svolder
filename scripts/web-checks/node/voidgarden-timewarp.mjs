/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the timewarp (0.43.0 task 1.6, themes/voidgarden/vj/timewarp.js): the ring of camera
// poses, bullet time, stutter, rewind, the planet pull and the warps' camera. Steps are fed a live
// camera that flies on, the beat events of a 120 bpm song (vj-songs.mjs's beat timing) and a `V`.
// Run: node voidgarden-timewarp.mjs
import assert from 'node:assert/strict';
import { createV } from '../../../bins/svolderd/web/themes/voidgarden/vj/state.js';
import {
  createTimewarp, RING_S, RING_HZ, SWING_PIVOT, SWING_DEG, SUBJECT_REACH, SUBJECT_MIN, pickPivot, streakPeak,
} from '../../../bins/svolderd/web/themes/voidgarden/vj/timewarp.js';
import { songOf } from './fixtures/vj-songs.mjs';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('ok', name); };

const DT = 1 / 30;
const BPM = songOf('flat', { seed: 3, bpm: 120 }).bpm;
const BEAT = 60 / BPM;

/** A rig's camera and uniforms at scene time `t`: the flight goes on, the camera never stands still. */
function live(t) {
  return {
    cam: {
      x: 0.3 * Math.sin(t), y: 6 + 0.2 * Math.sin(t * 0.7), z: -8 * t, lookX: 0.1 * t, lookY: 3.6, lookZ: -8 * t - 34,
      fov: 55, roll: 0.01 * Math.sin(t), aspect: 1.6, dist: 1, anchorY: 6, anchorZ: -8 * t,
    },
    u: { time: t, gt: t * 1.1, bass: 0.4, loud: 0.5, whip: 0, race: 0 },
  };
}

/** A driver: steps `tw` at 30 a second, a beat event every BEAT seconds (the beat number counts). */
function drive(V) {
  const tw = createTimewarp();
  const s = { tw, V, t: 0, beat: 0, nextBeat: BEAT, log: [], terrain: undefined, gapS: 0, t0: 0 };
  const director = { beat: 0, bpm: BPM };
  s.step = (events = null, dt = DT, gapS = s.gapS) => {
    s.t += dt;
    director.beat = s.t / BEAT;
    const ev = events ?? [];
    if (!events && s.t >= s.nextBeat - 1e-9) {
      s.beat++;
      s.nextBeat += BEAT;
      ev.push({ type: 'beat', beat: s.beat, bpm: BPM });
    }
    const { cam, u } = live(s.t + s.t0);
    const out = tw.step(dt, {
      cam, u, t: s.t + s.t0, V, events: ev, director, terrain: s.terrain, gapS,
    });
    const row = {
      t: s.t + s.t0, live: cam, liveU: u, beat: ev.some((e) => e.type === 'beat'),
      cam: { ...out.cam }, u: { ...out.u }, outT: out.t, dt: out.dt,
    };
    s.log.push(row);
    return row;
  };
  s.run = (seconds) => { for (let i = 0; i < Math.round(seconds / DT); i++) s.step(); };
  return s;
}

/** Start a moment on `V`: kind, length, a seed; its age counts up with `age(s, dt)`. */
const begin = (V, kind, dur = 4, seed = 7) => {
  V.moment.kind = kind; V.moment.age = 0; V.moment.dur = dur; V.moment.k = 1; V.moment.seed = seed;
};
const stepAged = (s, field = 'moment') => {
  s.V[field].age += DT;
  return s.step();
};
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b}`);
const POSE = ['x', 'y', 'z', 'lookX', 'lookY', 'lookZ', 'fov', 'roll'];
const poseOf = (c) => POSE.map((k) => c[k]);
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

await ok('constants', () => {
  assert.equal(RING_S, 8);
  assert.equal(RING_HZ, 30);
  assert.equal(SWING_PIVOT, 24);
});

await ok('neutral_is_identity', () => {
  const V = createV();
  const s = drive(V);
  for (let i = 0; i < 90; i++) {
    const row = s.step();
    assert.deepEqual(row.cam, row.live);
    assert.deepEqual(row.u, row.liveU);
    assert.equal(row.outT, row.t);
    assert.equal(row.dt, DT);
  }
  // no V at all is neutral too; Still (level 0) holds every moment off
  const tw = createTimewarp();
  const { cam, u } = live(1);
  assert.deepEqual(tw.step(DT, { cam, u, t: 1 }).cam, cam);
  const still = createV();
  still.level = 0;
  begin(still, 'bullet');
  const st = drive(still);
  st.run(1);
  assert.deepEqual(st.log.at(-1).cam, st.log.at(-1).live);
});

await ok('bullet_freezes_t_not_the_camera', () => {
  const V = createV();
  const s = drive(V);
  s.run(2);
  begin(V, 'bullet', 4);
  const first = stepAged(s);
  const t0 = first.outT;
  const rows = [first];
  for (let i = 0; i < 120; i++) rows.push(stepAged(s));
  for (const row of rows) {
    assert.equal(row.outT, t0, 't is frozen');
    assert.equal(row.u.time, rows[0].u.time, 'u.time is frozen');
    assert.equal(row.u.gt, rows[0].u.gt, 'u.gt is frozen');
    assert.equal(row.dt, 0, 'the layers are handed no time');
  }
  assert.ok(rows.at(-1).t > t0 + 2, 'the rig\'s own time went on');
  // the camera swings: round the pivot, SWING_PIVOT ahead (no subject in reach), 180 to 270 degrees
  const pivot = { x: 0, y: 0, z: 0 };
  const start = s.log[s.log.length - rows.length - 1].live;
  const fwd = { x: start.lookX - start.x, y: start.lookY - start.y, z: start.lookZ - start.z };
  const len = Math.hypot(fwd.x, fwd.y, fwd.z);
  pivot.x = start.x + (fwd.x / len) * SWING_PIVOT;
  pivot.z = start.z + (fwd.z / len) * SWING_PIVOT;
  const ang = (c) => Math.atan2(c.x - pivot.x, c.z - pivot.z);
  let total = 0;
  for (let i = 1; i < rows.length; i++) {
    let d = ang(rows[i].cam) - ang(rows[i - 1].cam);
    d = Math.atan2(Math.sin(d), Math.cos(d));
    total += d;
    near(Math.hypot(rows[i].cam.x - pivot.x, rows[i].cam.z - pivot.z), Math.hypot(start.x - pivot.x, start.z - pivot.z), 0.5, 'orbit radius');
  }
  const deg = Math.abs(total) * 180 / Math.PI;
  assert.ok(deg >= 175 && deg <= 275, `swing ${deg}`);
  // a different seed picks a different angle
  const V2 = createV();
  const s2 = drive(V2);
  s2.run(2);
  begin(V2, 'bullet', 4, 99);
  const r2 = [];
  for (let i = 0; i < 100; i++) r2.push(stepAged(s2));
  assert.notEqual(Math.round(r2.at(-1).cam.x * 100), Math.round(rows.at(-1).cam.x * 100));
});

await ok('stutter_repeats_half_a_bar_on_beats', () => {
  const V = createV();
  const s = drive(V);
  s.run(5);
  begin(V, 'stutter', 4);
  const beatRows = [];
  const rows = [];
  for (let i = 0; i < 100; i++) {
    const row = stepAged(s);
    rows.push(row);
    if (row.beat) beatRows.push(row);
  }
  assert.ok(beatRows.length >= 6, `beats ${beatRows.length}`);
  // the jumps back come on every second beat (a half bar), to the same pose and time
  const jumps = rows.filter((row, i) => i > 0 && row.outT < rows[i - 1].outT - 0.2);
  assert.ok(jumps.length >= 2, `jumps ${jumps.length}`);
  for (const row of jumps.slice(1)) {
    assert.deepEqual(poseOf(row.cam), poseOf(jumps[0].cam), 'the pose jumps back to the same start');
    near(row.outT, jumps[0].outT, 1e-3, 't jumps back to the same start');
  }
  for (let i = 1; i < jumps.length; i++) near(jumps[i].t - jumps[i - 1].t, 2 * BEAT, DT + 1e-6, 'a jump every half bar');
  // what plays between two jumps is a half bar long
  const a0 = rows.indexOf(jumps[0]);
  const a1 = rows.indexOf(jumps[1]);
  near(rows[a1 - 1].outT - jumps[0].outT, 2 * BEAT, 2 * DT, 'the loop is two beats long');
  // the layers are handed no time while it repeats
  for (const row of rows.slice(a0)) assert.equal(row.dt, 0, 'dt 0 in stutter');
});

await ok('rewind_retraces_the_path', () => {
  const V = createV();
  const s = drive(V);
  s.run(8);
  const recorded = s.log.slice();
  begin(V, 'rewind', 3, 11);
  const rows = [];
  for (let i = 0; i < 40; i++) rows.push(stepAged(s));
  for (const row of rows) {
    // the pose is the one the live camera had at the time the rewind hands the layers
    const was = dist(row.cam, live(row.outT).cam);
    assert.ok(was <= 0.1, `off the recorded path by ${was}`);
    assert.ok(row.outT <= recorded.at(-1).t, 'in the past');
  }
  // it goes backwards, faster than real time (2 to 4x), with t running back and no negative dt
  for (let i = 1; i < rows.length; i++) {
    assert.ok(rows[i].outT <= rows[i - 1].outT + 1e-6, 't runs back');
    assert.equal(rows[i].dt, 0, 'dt 0 in rewind');
  }
  const speed = (rows[0].outT - rows.at(-1).outT) / (DT * (rows.length - 1));
  assert.ok(speed >= 1.8 && speed <= 4.2, `speed ${speed}`);
});

await ok('rewind_never_hands_negative_dt', () => {
  const V = createV();
  const s = drive(V);
  s.run(3);
  begin(V, 'rewind', 8, 5);
  for (let i = 0; i < 240; i++) {
    const row = stepAged(s);
    assert.ok(row.dt >= 0, `dt ${row.dt}`);
    assert.ok(Number.isFinite(row.outT) && Number.isFinite(row.cam.x));
  }
  assert.equal(s.log.at(-1).dt, 0);
});

await ok('planet_climbs_and_looks_down', () => {
  const V = createV();
  const s = drive(V);
  s.run(2);
  begin(V, 'planet', 5, 4);
  let top = 0;
  for (let i = 0; i < 100; i++) {
    const row = stepAged(s);
    top = Math.max(top, row.cam.y);
    assert.ok(row.cam.lookY < row.cam.y);
  }
  assert.ok(top >= 80 && top <= 120.5, `peak ${top}`);
  const last = s.log.at(-1);
  assert.ok(last.cam.y - last.cam.lookY > 60, 'looking down');
});

await ok('the_warps_move_the_camera', () => {
  for (const kind of ['streaks', 'portal', 'fold']) {
    const V = createV();
    const s = drive(V);
    s.run(2);
    V.warp.kind = kind; V.warp.age = 0; V.warp.dur = 1.6; V.warp.switchAt = 0.8; V.warp.k = 1; V.warp.switched = false;
    let fov = 0; let fwd = 0; let roll = 0;
    for (let i = 0; i < 48; i++) {
      const row = stepAged(s, 'warp');
      fov = Math.max(fov, row.cam.fov - row.live.fov);
      fwd = Math.max(fwd, dist(row.cam, row.live));
      roll = Math.max(roll, Math.abs(row.cam.roll - row.live.roll));
    }
    if (kind === 'streaks') near(fov, 20, 1.5, 'the fov punch');
    else assert.ok(fov < 0.01);
    if (kind === 'portal') assert.ok(fwd > 8, `dolly ${fwd}`); else assert.ok(fwd < 0.01);
    if (kind === 'fold') assert.ok(roll > 0.2, `roll ${roll}`); else assert.ok(roll < 0.005);
  }
});

await ok('ring_is_preallocated', () => {
  const V = createV();
  const tw = createTimewarp();
  const { cam, u } = live(0);
  const first = tw.step(DT, { cam, u, t: 0, V, events: [] });
  const outCam = first.cam;
  const outU = first.u;
  for (const kind of ['bullet', 'stutter', 'rewind', 'planet', null]) {
    if (kind) begin(V, kind, 2, 3); else V.moment.kind = null;
    for (let i = 1; i <= 90; i++) {
      V.moment.age += DT;
      const l = live(i * DT + 10);
      const out = tw.step(DT, { cam: l.cam, u: l.u, t: i * DT + 10, V, events: i % 15 === 0 ? [{ type: 'beat', beat: i, bpm: BPM }] : [] });
      assert.equal(out, first);
      assert.equal(out.cam, outCam);
      assert.equal(out.u, outU);
      assert.equal(tw.cam, outCam);
    }
  }
  assert.equal(RING_S * RING_HZ, 240);
  assert.equal(tw.ring.length % (RING_S * RING_HZ), 0);
  assert.ok(tw.ring instanceof Float64Array);
  const buf = tw.ring.buffer;
  tw.step(DT, { cam, u, t: 99, V, events: [] });
  assert.equal(tw.ring.buffer, buf);
});

await ok('a_gap_empties_the_ring', () => {
  const V = createV();
  const s = drive(V);
  s.run(4);
  assert.ok(s.tw.size > 100, `samples ${s.tw.size}`);
  s.step([], 1.5);
  assert.ok(s.tw.size <= 1, `emptied ${s.tw.size}`);
  // a rewind with nothing behind it hands the live pose
  begin(V, 'rewind', 3);
  const row = stepAged(s);
  assert.deepEqual(row.cam, row.live);
  // and the ring fills again
  s.run(1);
  assert.ok(s.tw.size >= 29);
  assert.ok(s.tw.size <= RING_S * RING_HZ);
});

await ok('the_ring_holds_8_seconds', () => {
  const V = createV();
  const s = drive(V);
  s.run(20);
  assert.equal(s.tw.size, RING_S * RING_HZ);
});

await ok('ends_on_the_live_pose', () => {
  for (const kind of ['bullet', 'stutter', 'rewind', 'planet']) {
    const V = createV();
    const s = drive(V);
    s.run(5);
    begin(V, kind, 3, 8);
    for (let i = 0; i < 60; i++) stepAged(s);
    V.moment.kind = null;
    const row = s.step();
    assert.deepEqual(row.cam, row.live, kind);
    assert.deepEqual(row.u, row.liveU, kind);
    assert.equal(row.outT, row.t, kind);
    assert.equal(row.dt, DT, kind);
  }
  const V = createV();
  const s = drive(V);
  V.warp.kind = 'portal'; V.warp.age = 0; V.warp.dur = 1; V.warp.switchAt = 0.5;
  for (let i = 0; i < 20; i++) stepAged(s, 'warp');
  V.warp.kind = null;
  const row = s.step();
  assert.deepEqual(row.cam, row.live);
});

await ok('calm_halves', () => {
  const swing = (level) => {
    const V = createV();
    V.level = level;
    const s = drive(V);
    s.run(2);
    begin(V, 'bullet', 4, 7);
    V.moment.k = level;
    const rows = [];
    for (let i = 0; i < 30; i++) rows.push(stepAged(s)); // early in the swing, before a chord wraps
    const start = s.log[s.log.length - rows.length - 1].live;
    return dist(rows.at(-1).cam, start);
  };
  const full = swing(1);
  const calm = swing(0.5);
  assert.ok(calm < full * 0.85 && calm > 0, `full ${full} calm ${calm}`);
  const climb = (level) => {
    const V = createV();
    V.level = level;
    const s = drive(V);
    s.run(2);
    begin(V, 'planet', 5, 4);
    V.moment.k = level;
    let top = 0;
    for (let i = 0; i < 100; i++) top = Math.max(top, stepAged(s).cam.y);
    return top - 6;
  };
  near(climb(0.5), climb(1) / 2, 2, 'the climb halves');
  const rate = (level) => {
    const V = createV();
    V.level = level;
    const s = drive(V);
    s.run(6);
    begin(V, 'rewind', 3, 11);
    V.moment.k = level;
    const a = stepAged(s);
    for (let i = 0; i < 20; i++) stepAged(s);
    return a.outT - s.log.at(-1).outT;
  };
  assert.ok(rate(0.5) < rate(1) * 0.7);
});

await ok('rewinds_never_run_forward', () => {
  for (const dur of [4, 8]) {
    const V = createV();
    const s = drive(V);
    s.run(12);
    begin(V, 'rewind', dur, 11);
    let prev = Infinity;
    for (let i = 0; i < Math.round(dur / DT); i++) {
      const row = stepAged(s);
      assert.ok(row.outT <= prev + 1e-6, `${dur} s rewind: t rose to ${row.outT} from ${prev} at ${i}`);
      prev = row.outT;
    }
    // it is not a live pose: it went back at least a second
    assert.ok(s.log.at(-1).t - prev > 1, `back ${s.log.at(-1).t - prev}`);
  }
});

await ok('the_ring_is_emptied_at_a_rewinds_cut', () => {
  const V = createV();
  const s = drive(V);
  s.run(10);
  begin(V, 'rewind', 3, 11);
  for (let i = 0; i < 30; i++) stepAged(s);
  V.moment.kind = null;
  s.step();
  assert.ok(s.tw.size <= 1, `size ${s.tw.size}`);
});

await ok('a_reseed_empties_the_ring', () => {
  const V = createV();
  const s = drive(V);
  s.run(5);
  assert.ok(s.tw.size > 100);
  s.step([{ type: 'reseed', seed: 3 }]);
  assert.ok(s.tw.size <= 1, `size ${s.tw.size}`);
  begin(V, 'rewind', 3);
  assert.deepEqual(stepAged(s).cam, s.log.at(-1).live, 'nothing old to rewind');
});

await ok('the_page_gap_empties_the_ring_and_ends_a_camera_moment', () => {
  // the page caps dt (0.1 s) and hands the real gap as gapS
  const V = createV();
  const s = drive(V);
  s.run(5);
  begin(V, 'bullet', 4, 7);
  for (let i = 0; i < 20; i++) stepAged(s);
  assert.notDeepEqual(s.log.at(-1).cam, s.log.at(-1).live);
  V.moment.age += 0.1;
  const row = s.step(null, 0.1, 30);
  assert.ok(s.tw.size <= 1, `size ${s.tw.size}`);
  assert.deepEqual(row.cam, row.live, 'live pose after the gap');
  assert.equal(row.dt, 0.1);
  // the moment stays off until a new one begins
  assert.deepEqual(stepAged(s).cam, s.log.at(-1).live);
  begin(V, 'bullet', 4, 7);
  s.run(1);
  stepAged(s);
  assert.notDeepEqual(s.log.at(-1).cam, s.log.at(-1).live);
});

await ok('fold_side_follows_the_seed_whenever_first_seen', () => {
  const roll = (seed) => {
    const V = createV();
    const s = drive(V);
    s.run(2);
    V.warp.kind = 'fold'; V.warp.age = 0.2; V.warp.dur = 1.6; V.warp.switchAt = 0.8; V.warp.k = 1; V.warp.seed = seed;
    let best = 0;
    for (let i = 0; i < 40; i++) {
      const row = stepAged(s, 'warp');
      const d = row.cam.roll - row.live.roll;
      if (Math.abs(d) > Math.abs(best)) best = d;
    }
    return best;
  };
  // sign(cos(fract(seed * 0.37) * 2pi)): seed 1 -> fract .37 (-), seed 2 -> .74 (+)... one of each
  const a = roll(1);
  const b = roll(2.5);
  assert.ok(Math.abs(a) > 0.2 && Math.abs(b) > 0.2);
  assert.ok(Math.sign(a) !== Math.sign(b), `${a} ${b}`);
  assert.equal(Math.sign(roll(1)), Math.sign(a), 'the same seed rolls the same way');
  // it peaks at switchAt
  const V = createV();
  const s = drive(V);
  s.run(2);
  V.warp.kind = 'fold'; V.warp.age = 0; V.warp.dur = 2; V.warp.switchAt = 0.5; V.warp.k = 1; V.warp.seed = 1;
  let peakAt = 0; let peak = 0;
  for (let i = 0; i < 60; i++) {
    const row = stepAged(s, 'warp');
    const d = Math.abs(row.cam.roll - row.live.roll);
    if (d > peak) { peak = d; peakAt = V.warp.age; }
  }
  near(peakAt, 0.5, 0.1, 'the roll peaks at switchAt');
});

await ok('the_camera_stays_above_the_land', () => {
  const hill = { height: () => 20 };
  const V = createV();
  const s = drive(V);
  s.terrain = hill;
  s.run(2);
  begin(V, 'bullet', 4, 7);
  for (let i = 0; i < 120; i++) assert.ok(stepAged(s).cam.y >= 21.3 - 1e-9, 'bullet above the hill');
  const W = createV();
  const w = drive(W);
  w.terrain = { height: () => 7 };
  w.run(2);
  W.warp.kind = 'portal'; W.warp.age = 0; W.warp.dur = 1.6; W.warp.switchAt = 0.8; W.warp.k = 1;
  for (let i = 0; i < 48; i++) assert.ok(stepAged(w, 'warp').cam.y >= 8.3 - 1e-9, 'dolly above the land');
});

await ok('long_sessions_keep_the_rewind_even', () => {
  const V = createV();
  const s = drive(V);
  s.t0 = 72000;
  s.run(8);
  begin(V, 'rewind', 3, 11);
  const rows = [];
  for (let i = 0; i < 60; i++) rows.push(stepAged(s));
  const steps = [];
  for (let i = 1; i < rows.length; i++) steps.push(rows[i - 1].outT - rows[i].outT);
  const mean = steps.reduce((x, y) => x + y, 0) / steps.length;
  for (const d of steps) assert.ok(Math.abs(d - mean) < mean * 0.02, `step ${d} vs ${mean}`);
});

await ok('a_short_ring_passes_the_rewind_through', () => {
  for (const kind of ['rewind', 'stutter']) {
    const V = createV();
    const s = drive(V);
    s.run(0.3);
    begin(V, kind, 4, 5);
    for (let i = 0; i < 100; i++) {
      const row = stepAged(s);
      assert.deepEqual(row.cam, row.live, `${kind} stays live with a short ring`);
      assert.equal(row.outT, row.t);
    }
  }
});

await ok('k_is_the_one_owner_of_calm', () => {
  const swing = (level, k) => {
    const V = createV();
    V.level = level;
    const s = drive(V);
    s.run(2);
    begin(V, 'bullet', 4, 7);
    V.moment.k = k;
    for (let i = 0; i < 30; i++) stepAged(s);
    return dist(s.log.at(-1).cam, s.log.at(-31).live);
  };
  near(swing(0.5, 1), swing(1, 1), 1e-9, 'the level alone does not halve it');
  assert.ok(swing(0.5, 0.5) < swing(1, 1) * 0.85, 'k halves it');
});

await ok('bullet_pivot_is_the_nearest_subject_in_reach', () => {
  const out = {};
  const hero = { x: 20, y: 9, z: -30, hs: 3 };
  const lights = { n: 2, pos: new Float32Array([5, 2, -12, 1, -40, 3, -40, 1]) };
  const beacons = [{ x: 0, z: -26 }, { x: 3, y: 4, z: -50 }];
  // the nearest of all: the light at 12.4 u beats the beacon at 26 u and the sculpture at 36 u
  pickPivot(0, 6, 0, 0, -1, { hero, lights, beacons }, null, out);
  assert.deepEqual([out.subject, out.x, out.y, out.z], [true, 5, 2, -12]);
  // without the light: the beacon base (its ground is the terrain's height, 0 on flat land)
  pickPivot(0, 6, 0, 0, -1, { hero, beacons }, { height: () => 1.5 }, out);
  assert.deepEqual([out.subject, out.x, out.y, out.z], [true, 0, 1.5, -26]);
  // the sculpture, once it is the nearest
  pickPivot(0, 6, 0, 0, -1, { hero: { x: 4, y: 7, z: -9, hs: 2 }, beacons }, null, out);
  assert.deepEqual([out.subject, out.x, out.z], [true, 4, -9]);
  // a sculpture that is not shown (hs 0), a subject too near and one out of reach are no subjects: the old pivot
  pickPivot(0, 0, 0, 0, -1, { hero: { x: 4, y: 7, z: -9, hs: 0 }, beacons: [{ x: 1, z: -2 }, { x: 0, z: -(SUBJECT_REACH + 10) }] }, null, out);
  assert.equal(out.subject, false);
  assert.deepEqual([out.x, out.z], [0, -SWING_PIVOT]);
  pickPivot(0, 6, 0, 3, -4, null, null, out);
  assert.equal(out.subject, false);
  near(Math.hypot(out.x, out.z), SWING_PIVOT, 1e-9, 'the old pivot is 24 u ahead');
  assert.ok(SUBJECT_MIN > 1 && SUBJECT_REACH > SWING_PIVOT);
});

await ok('bullet_circles_the_subject_180_to_270_degrees', () => {
  const subjects = { hero: { x: 6, y: 10, z: -20, hs: 4 } };
  const swings = new Set();
  for (const seed of [3, 7, 11, 19, 23]) {
    const V = createV();
    const tw = createTimewarp();
    const l0 = live(3);
    V.moment.kind = 'bullet'; V.moment.dur = 4; V.moment.k = 1; V.moment.seed = seed; V.moment.age = 0;
    V.level = 1;
    let prev = null;
    let total = 0;
    for (let i = 0; i <= 120; i++) {
      V.moment.age = i * DT;
      const out = tw.step(DT, { cam: l0.cam, u: l0.u, t: 3, V, events: [], subjects });
      const a = Math.atan2(out.cam.x - subjects.hero.x, out.cam.z - subjects.hero.z);
      if (prev !== null) total += Math.atan2(Math.sin(a - prev), Math.cos(a - prev));
      prev = a;
      near(Math.hypot(out.cam.x - subjects.hero.x, out.cam.z - subjects.hero.z), Math.hypot(l0.cam.x - subjects.hero.x, l0.cam.z - subjects.hero.z), 0.5, 'orbit radius');
      near(out.cam.lookX, subjects.hero.x, 1e-9, 'looking at the subject');
      near(out.cam.lookY, subjects.hero.y, 1e-9);
    }
    const deg = Math.abs(total) * 180 / Math.PI;
    assert.ok(deg >= SWING_DEG[0] - 1 && deg <= SWING_DEG[1] + 1, `swing ${deg}`);
    swings.add(Math.round(deg));
  }
  assert.ok(swings.size >= 3, 'the angle varies with the seed');
});

await ok('streaks_let_go_over_the_rest_of_the_warp', () => {
  const dur = 3;
  const sw = 1;
  assert.equal(streakPeak(0, dur, sw), 0);
  assert.equal(streakPeak(sw, dur, sw), 1);
  assert.equal(streakPeak(dur, dur, sw), 0);
  // fast in: a quarter of the rise is a small share (the square)
  assert.ok(streakPeak(0.5 * sw, dur, sw) <= 0.25 + 1e-9);
  // slow out: it eases down without a step, half way through the rest at one half
  let last = 1;
  let maxStep = 0;
  for (let age = sw; age < dur; age += DT) {
    const p = streakPeak(age, dur, sw);
    assert.ok(p <= last + 1e-12, 'never rises again');
    maxStep = Math.max(maxStep, last - p);
    last = p;
  }
  assert.ok(maxStep < 0.06, `no jump back in (largest step ${maxStep})`);
  near(streakPeak(sw + 0.5 * (dur - sw), dur, sw), 0.5, 1e-9);
  // the camera's fov punch follows the same curve
  const V = createV();
  const s = drive(V);
  s.run(2);
  V.warp.kind = 'streaks'; V.warp.age = 0; V.warp.dur = dur; V.warp.switchAt = sw; V.warp.k = 1; V.warp.switched = false;
  const fovs = [];
  for (let i = 0; i < Math.round(dur / DT); i++) { const row = stepAged(s, 'warp'); fovs.push(row.cam.fov - row.live.fov); }
  const peakI = fovs.indexOf(Math.max(...fovs));
  near(peakI * DT, sw, 2 * DT, 'the punch peaks at the switch');
  assert.ok(fovs[peakI + Math.round(0.5 * (dur - sw) / DT)] > 8, 'still pulling half way out (the old release was gone in a quarter of a second)');
});

console.log(`voidgarden-timewarp: ${n} ok`);
