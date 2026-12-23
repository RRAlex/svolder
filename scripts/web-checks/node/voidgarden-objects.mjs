/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's objects layer (themes/voidgarden/layers/objects-plan.js and
// objects.js): things in the world that come and go at the music's moments. A seed picks two or
// three of five categories; an object starts at a section's change or a seeded roll on a downbeat
// and never on a clock (no events, nothing; the starts of one song are not a fixed bar count
// apart); it stays where it was placed (a flight changes its screen place, not its world place);
// it reads the beat's pulse and the loudness; the plan is pure and allocates nothing but its
// tables; the layer builds on both tiers, sheds whole at the effects rung and thins at the
// particles' rung; `obj:<name>` forces one in view. Run: node voidgarden-objects.mjs
import assert from 'node:assert/strict';
import {
  CATEGORIES, NAMES, OBJECTS, createObjectPlan as makePlan,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/objects-plan.js';
import { createLayers, ORDER } from '../../../bins/svolderd/web/themes/voidgarden/layers.js';
import { debugOf } from '../../../bins/svolderd/web/themes/voidgarden/debug.js';
import { createRig } from '../../../bins/svolderd/web/themes/voidgarden/motion.js';

const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
const T = await import(`${WEB}vendor/three.webgpu.js`);
const S = await import(`${WEB}vendor/three.tsl.js`);

import { vOf, swap, digestOf } from './fixtures/vj-parts.mjs';
import { createV } from '../../../bins/svolderd/web/themes/voidgarden/vj/state.js';
import { rankObjects } from '../../../bins/svolderd/web/themes/voidgarden/layers/objects-plan.js';

/** This harness steps the plan alone: no module takes an old kind and no new kind is ready (the old-path proof). */
const READY = [];
const createObjectPlan = (opts = {}) => makePlan({ takes: [], ready: [], ...opts }); // 0.43.0 3.3 hook
/** The kinds that draw today: the new kinds of the group modules are stubs until their lane fills them in. */
const STUBS = new Set(Object.values(CATEGORIES).flat().filter((k) => !READY.includes(k)
  && !['moon', 'planet', 'stars', 'blackhole', 'comet', 'fire', 'smoke', 'embers', 'lanterns', 'flock', 'kites', 'jellyfish',
    'lissajous', 'mobile', 'sculpture', 'bike', 'tower'].includes(k)));
const DRAWN = NAMES.filter((k) => !STUBS.has(k));

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('ok', name); };

const WORLD = {
  riverX: (z) => 8 * Math.sin(z / 60),
  half: () => 6,
  ground: (x, z) => (Math.abs(x - 8 * Math.sin(z / 60)) < 6 ? 0 : 3 + 0.4 * Math.sin(x / 9) + 0.3 * Math.sin(z / 13)),
};
const live = (loud = 0.5) => ({ running: true, silent: false, features: { l: 0.6, r: 0.5, loud } });

/** Run `plan` from rest at 30 steps a second, a beat every 60/bpm s, `script` the sections
 * `[time, name]`; `onFrame(out, t, cam)` after each step. */
function sim(plan, {
  seconds, bpm = 124, script = [], speed = 10, q = 1, calm = false, onFrame = null, loud = 0.5, moonUp = false,
}) {
  const dt = 1 / 30;
  const cam = { x: 0, y: 7, z: 0 };
  let nextBeat = 0;
  let beats = 0;
  const todo = [...script];
  for (let t = dt; t <= seconds + 1e-9; t += dt) {
    cam.z -= speed * dt;
    const events = [];
    if (t >= nextBeat) {
      events.push({ type: 'beat', beat: ++beats, bpm });
      nextBeat += 60 / bpm;
    }
    while (todo.length && todo[0][0] <= t) events.push({ type: 'section', section: todo.shift()[1] });
    plan.step({
      t, dt, cam, events, director: { beat: (t * bpm) / 60 }, live: live(loud), world: WORLD, q, calm, moonUp,
    });
    onFrame?.(plan.out, t, cam);
  }
  return cam;
}

const copy = (out) => JSON.stringify([
  Array.from(out.lights.pos.subarray(0, out.lights.n * 4)),
  Array.from(out.lights.size.subarray(0, out.lights.n)),
  Array.from(out.lights.lit.subarray(0, out.lights.n)),
  Array.from(out.puffs.pos.subarray(0, out.puffs.n * 4)),
  Array.from(out.puffs.size.subarray(0, out.puffs.n)),
  Array.from(out.puffs.lit.subarray(0, out.puffs.n)),
  Array.from(out.bodies.pos.subarray(0, out.bodies.n * 4)),
  Array.from(out.bodies.col.subarray(0, out.bodies.n * 4)),
  Array.from(out.glyphs.g0.subarray(0, out.glyphs.n * 4)),
  Array.from(out.glyphs.g2.subarray(0, out.glyphs.n * 4)),
  out.hole.on ? [out.hole.x, out.hole.y, out.hole.r] : [],
]);
const SECTIONS = [[10, 'build'], [30, 'drop'], [60, 'break'], [80, 'build'], [100, 'drop']];

ok('the kinds are the six groups (the light show joins the five), every name once', () => {
  assert.deepEqual(Object.keys(CATEGORIES), ['space', 'fire', 'flyers', 'art', 'film', 'lightshow']);
  assert.equal(new Set(NAMES).size, NAMES.length);
  for (const want of ['moon', 'planet', 'stars', 'blackhole', 'comet', 'fire', 'smoke', 'embers', 'lanterns',
    'flock', 'kites', 'jellyfish', 'lissajous', 'mobile', 'sculpture', 'bike', 'tower']) {
    assert.ok(NAMES.includes(want), want);
  }
});

ok('a seed has two or three categories, the same each time, and every category is reachable', () => {
  const seen = new Set();
  const counts = new Set();
  for (let s = 0; s < 120; s++) {
    const a = createObjectPlan();
    a.reset(s / 7);
    const b = createObjectPlan();
    b.reset(s / 7);
    assert.deepEqual(a.cats(), b.cats());
    assert.ok(a.cats().length === 2 || a.cats().length === 3);
    assert.equal(new Set(a.cats()).size, a.cats().length);
    counts.add(a.cats().length);
    for (const c of a.cats()) seen.add(c);
  }
  assert.equal(seen.size, 5);
  assert.equal(counts.size, 2);
  const x = createObjectPlan();
  const kinds = new Set();
  for (let s = 0; s < 40; s++) { x.reset(s / 7); kinds.add(JSON.stringify(x.cats())); }
  assert.ok(kinds.size > 5, 'worlds differ');
});

ok('nothing starts without a moment, and what starts is of the seed\'s categories', () => {
  const idle = createObjectPlan();
  idle.reset(4);
  const cam = { x: 0, y: 7, z: 0 };
  for (let i = 1; i <= 900; i++) {
    cam.z -= 0.3;
    idle.step({ t: i / 30, dt: 1 / 30, cam, events: [], director: { beat: i / 15 }, live: live(), world: WORLD, q: 1 });
    assert.equal(idle.out.lights.n, 0);
  }
  for (let s = 1; s < 25; s++) {
    const plan = createObjectPlan();
    plan.reset(s);
    const allowed = new Set(plan.cats().flatMap((c) => CATEGORIES[c]));
    sim(plan, {
      seconds: 120, script: SECTIONS,
      onFrame: () => { for (const k of plan.moments()) assert.ok(allowed.has(k), `${k} for seed ${s}`); },
    });
  }
});

ok('objects start on the music\'s moments, a few at a time, and not at a fixed bar count', () => {
  let anyStart = 0;
  const gaps = new Set();
  const starts = new Set();
  for (let s = 1; s < 40; s++) {
    const plan = createObjectPlan();
    plan.reset(s);
    const was = new Set();
    let max = 0;
    const at = [];
    sim(plan, {
      seconds: 200, script: SECTIONS,
      onFrame: (out, t) => {
        const now = plan.moments();
        max = Math.max(max, now.length);
        for (const k of now) if (!was.has(k)) { at.push(Math.round(t * 124 / 60 / 4)); }
        was.clear();
        for (const k of now) was.add(k);
      },
    });
    assert.ok(max <= OBJECTS.maxLive, `${max} alive`);
    anyStart += at.length;
    for (let i = 1; i < at.length; i++) gaps.add(at[i] - at[i - 1]);
    starts.add(at.join(','));
  }
  assert.ok(anyStart > 30, `${anyStart} starts over the seeds`);
  assert.ok(gaps.size >= 4, 'the gaps between starts vary');
  assert.ok(starts.size > 20, 'every song its own moments');
  // the same song with other sections starts elsewhere: the moments are the music's
  const run = (script) => {
    const plan = createObjectPlan();
    plan.reset(9);
    const log = [];
    sim(plan, { seconds: 120, script, onFrame: (o, t) => { if (plan.moments().length) log.push(Math.floor(t)); } });
    return log.join();
  };
  assert.ok(run(SECTIONS) !== run([[20, 'drop'], [45, 'break'], [70, 'build'], [90, 'drop']]));
});

const SKY = ['moon', 'planet', 'stars', 'blackhole', 'comet'];
const total = (out) => out.lights.n + out.puffs.n + out.bodies.n + out.glyphs.n;

ok('every kind draws inside its tables, finite, in the world, on a bending river', () => {
  for (const name of DRAWN) {
    const plan = createObjectPlan();
    plan.reset(3);
    plan.force(name);
    let drawn = 0;
    sim(plan, {
      seconds: 14, speed: 6,
      onFrame: (out) => {
        assert.ok(out.lights.n <= OBJECTS.lights && out.puffs.n <= OBJECTS.puffs
          && out.bodies.n <= OBJECTS.bodies && out.glyphs.n <= OBJECTS.glyphs, name);
        drawn = Math.max(drawn, total(out));
        const l = out.lights;
        for (let i = 0; i < l.n; i++) {
          for (let k = 0; k < 4; k++) assert.ok(Number.isFinite(l.pos[i * 4 + k]), `${name} pos`);
          assert.ok(l.size[i] > 0 && l.size[i] < 120, `${name} size ${l.size[i]}`);
          assert.ok(l.lit[i] > 0 && l.lit[i] <= 1, `${name} lit`);
        }
        for (let i = 0; i < out.puffs.n; i++) assert.ok(out.puffs.size[i] > 1 && out.puffs.size[i] < 12 && Number.isFinite(out.puffs.pos[i * 4 + 1]), 'puff');
        for (let i = 0; i < out.bodies.n; i++) {
          assert.ok(out.bodies.pos[i * 4 + 3] > 0, 'body');
          const len = Math.hypot(out.bodies.light[i * 4], out.bodies.light[i * 4 + 1], out.bodies.light[i * 4 + 2]);
          assert.ok(Math.abs(len - 1) < 1e-3 || out.bodies.light[i * 4 + 3] === 0 || len > 0, 'light dir');
        }
      },
    });
    assert.ok(drawn >= 2, `${name} draws (${drawn})`);
  }
});

ok('an object is where it was placed (a sky kind at a sky distance): the flight changes its screen place, not its world place', () => {
  for (const name of DRAWN) {
    // the bike's speed is the flight's (measured), so it has its own case
    if (name === 'bike') continue;
    const run = (dz) => {
      const plan = createObjectPlan();
      plan.reset(3);
      plan.force(name);
      const base = { events: [], director: { beat: 1.2 }, live: live(), world: WORLD, q: 1 };
      plan.step({ ...base, t: 1, dt: 1 / 30, cam: { x: 0, y: 7, z: 0 } });
      plan.step({ ...base, t: 2.5, dt: 1 / 30, cam: { x: 0, y: 7, z: dz } });
      const o = plan.out;
      // a sky kind's depth follows the camera: compare its depth from the camera
      const shift = SKY.includes(name) ? dz : 0;
      const pos = Array.from(o.lights.pos.subarray(0, o.lights.n * 4)).map((v, i) => (i % 4 === 2 ? v - shift : v));
      const bp = Array.from(o.bodies.pos.subarray(0, o.bodies.n * 4)).map((v, i) => (i % 4 === 2 ? v - shift : v));
      const pp = Array.from(o.puffs.pos.subarray(0, o.puffs.n * 4));
      return JSON.stringify([pos, bp, pp, Array.from(o.glyphs.g0.subarray(0, o.glyphs.n * 4))]);
    };
    assert.ok(run(-1) === run(-3), name);
    assert.ok(run(-1).length > 40, name);
  }
});

ok('a sky kind is at a fixed distance whatever the flight does; the others come from far ahead', () => {
  for (const name of DRAWN) {
    const plan = createObjectPlan();
    plan.reset(3);
    plan.force(name);
    const base = { events: [], director: { beat: 1.2 }, live: live(), world: WORLD, q: 1 };
    plan.step({ ...base, t: 1, dt: 1 / 30, cam: { x: 0, y: 7, z: 0 } });
    const a = plan.anchorOf(name);
    const ahead = -a.z;
    if (SKY.includes(name)) {
      assert.ok(ahead >= 160, `${name} sky ${ahead}`);
      plan.step({ ...base, t: 6, dt: 1 / 30, cam: { x: 0, y: 7, z: -80 } });
      assert.ok(Math.abs((-80 - a.z) - ahead) < 1e-6, `${name} keeps its distance`);
    } else if (name !== 'bike') {
      assert.ok(ahead >= 150 && ahead <= 200, `${name} spawns ${ahead} ahead`);
    }
  }
});

ok('the bike races the same way as the flight, a little faster, and overtakes it along the bank', () => {
  const W0 = { riverX: () => 0, half: () => 6, ground: () => 0 };
  for (const v of [8, 16]) {
    const plan = createObjectPlan();
    plan.reset(3);
    plan.force('bike');
    const rel = [];
    for (let f = 0; f < 30 * 14; f++) {
      const t = f / 30;
      const cam = { x: 0, y: 8, z: -v * t };
      plan.step({ t, dt: 1 / 30, cam, events: [], director: { beat: t * 2 }, live: live(), world: W0, q: 1 });
      const m = plan.anchorOf('bike');
      if (f > 5 && plan.moments().length) rel.push(cam.z - (m.z + m.vz * (t - m.born)));
    }
    assert.ok(plan.anchorOf('bike').vz < -v, 'faster than the flight, the same way');
    assert.ok(plan.anchorOf('bike').vz > -(v + 20), 'a little faster');
    assert.ok(rel[0] < 20 && rel[rel.length - 1] > 40, `it pulls ahead (${rel[0]} to ${rel[rel.length - 1]})`);
    // the trail streams back along the bank (toward the camera), wheels seen from the side
    plan.step({ t: 6, dt: 1 / 30, cam: { x: 0, y: 8, z: -v * 6 }, events: [], director: { beat: 1 }, live: live(), world: W0, q: 1 });
    const l = plan.out.lights;
    const m = plan.anchorOf('bike');
    const zh = m.z + m.vz * (6 - m.born);
    let behind = 0;
    for (let i = 0; i < l.n; i++) if (l.pos[i * 4 + 2] > zh + 1) behind++;
    assert.ok(behind > 40, `a trail behind it (${behind})`);
  }
});

ok('each kind stays on the screen for seconds: over half of its peak brightness for 4 s or more at 16 u/s', () => {
  const W0 = { riverX: () => 0, half: () => 6, ground: () => 0 };
  for (const v of [8, 16]) {
    for (const name of DRAWN) {
      const plan = createObjectPlan();
      plan.reset(3);
      plan.force(name);
      const sums = [];
      let peak = 0;
      for (let f = 0; f < 30 * 80; f++) {
        const t = f / 30;
        plan.step({ t, dt: 1 / 30, cam: { x: 0, y: 8, z: -v * t }, events: [], director: { beat: t * 2 }, live: live(), world: W0, q: 1 });
        if (f === 1) plan.force(null);
        let sum = 0;
        for (let i = 0; i < plan.out.lights.n; i++) sum += plan.out.lights.lit[i];
        for (let i = 0; i < plan.out.puffs.n; i++) sum += plan.out.puffs.lit[i];
        for (let i = 0; i < plan.out.bodies.n; i++) sum += plan.out.bodies.col[i * 4 + 3] * 4;
        for (let i = 0; i < plan.out.glyphs.n; i++) sum += plan.out.glyphs.g2[i * 4 + 1];
        sums.push(sum);
        peak = Math.max(peak, sum);
        if (f > 2 && plan.moments().length === 0) break;
      }
      // a second's mean: the blink and the beat's pulse are not the object coming and going
      const mean = sums.map((_, i) => {
        let acc = 0;
        let k = 0;
        for (let j = Math.max(0, i - 15); j <= Math.min(sums.length - 1, i + 15); j++) { acc += sums[j]; k++; }
        return acc / k;
      });
      peak = Math.max(...mean);
      const half = mean.filter((x) => x > 0.5 * peak).length / 30;
      assert.ok(half >= (v === 16 ? 4 : 6), `${name} at ${v} u/s: ${half.toFixed(1)} s`);
    }
  }
});

ok('an object fades in out of the haze and goes before the camera reaches it', () => {
  for (const name of DRAWN) {
    if (name === 'bike' || SKY.includes(name)) continue;
    const plan = createObjectPlan();
    plan.reset(3);
    plan.force(name);
    const base = { events: [], director: { beat: 1.2 }, live: live(), world: WORLD, q: 1 };
    plan.step({ ...base, t: 1, dt: 1 / 30, cam: { x: 0, y: 7, z: 0 } });
    assert.equal(total(plan.out), 0, `${name} starts unseen`);
    plan.step({ ...base, t: 3, dt: 1 / 30, cam: { x: 0, y: 7, z: -1 } });
    assert.ok(total(plan.out) > 0, `${name} is in`);
    // the camera has flown to the object's depth: it is gone and nothing is drawn of it
    const z = plan.anchorOf(name).z;
    plan.force(null);
    plan.step({ ...base, t: 3.1, dt: 1 / 30, cam: { x: 0, y: 7, z: z + 3 } });
    assert.ok(plan.moments().length === 0 && total(plan.out) === 0, `${name} goes near`);
  }
});

ok('it moves to the music: the beat\'s pulse and the loudness change what is drawn', () => {
  for (const name of DRAWN) {
    const sum = (beat, loud) => {
      const plan = createObjectPlan();
      plan.reset(3);
      plan.force(name);
      const base = { events: [], live: live(loud), world: WORLD, q: 1 };
      plan.step({ ...base, t: 1, dt: 1 / 30, cam: { x: 0, y: 7, z: 0 }, director: { beat } });
      plan.step({ ...base, events: [{ type: 'beat', beat: 10, bpm: 120 }], t: 2.5, dt: 1 / 30, cam: { x: 0, y: 7, z: -1 }, director: { beat } });
      return copy(plan.out);
    };
    assert.ok(sum(10.0, 0.5) !== sum(10.9, 0.5), `${name} on the beat`);
    if (name !== 'stars' && name !== 'lanterns' && name !== 'flock' && name !== 'smoke' && name !== 'embers') {
      assert.ok(sum(10.5, 0.1) !== sum(10.5, 0.9), `${name} on the loudness`);
    }
  }
});

ok('the pulse is the beat events\': with no event (silence, pause, mute) the free-running director clock moves nothing', () => {
  for (const name of DRAWN) {
    const sum = (phase) => {
      const plan = createObjectPlan();
      plan.reset(3);
      plan.force(name);
      const base = { events: [], live: live(0.5), world: WORLD, q: 1 };
      // a beat, then a stretch of free-running clock and no event
      plan.step({ ...base, events: [{ type: 'beat', beat: 1, bpm: 120 }], t: 1, dt: 1 / 30, cam: { x: 0, y: 7, z: 0 }, director: { beat: 1 } });
      for (let i = 1; i <= 90; i++) {
        plan.step({ ...base, t: 1 + i / 30, dt: 1 / 30, cam: { x: 0, y: 7, z: -i / 30 }, director: { beat: 1 + (i / 30) * 2 + phase } });
      }
      assert.equal(plan.draw.react.pulse, 0, `${name}: the pulse stays 0 without a beat event`);
      return copy(plan.out);
    };
    assert.equal(sum(0), sum(0.45), `${name} does not pump in silence`);
  }
});

ok('Still and reduced motion (light 0) start no pulse on a beat event, and a rewind of the clock ends it', () => {
  const pulseAt = (steps) => {
    const plan = createObjectPlan();
    plan.reset(3);
    plan.force('moon');
    const base = { events: [], live: live(0.5), world: WORLD, q: 1, dt: 1 / 30, cam: { x: 0, y: 7, z: 0 } };
    for (const s of steps) plan.step({ ...base, ...s });
    return plan.draw.react.pulse;
  };
  const beat = { events: [{ type: 'beat', beat: 10, bpm: 120 }], director: { beat: 10 } };
  assert.ok(pulseAt([{ t: 5, ...beat }]) > 0.5, 'a beat event pulses at full light');
  assert.ok(pulseAt([{ t: 5, ...beat, light: 0.5 }]) > 0.5, 'and in Calm');
  assert.equal(pulseAt([{ t: 5, ...beat, light: 0 }]), 0, 'no pulse at light 0');
  // a timewarp moves t back: a beat that is now in the future is no pulse
  assert.equal(pulseAt([{ t: 5, ...beat }, { t: 4.9, director: { beat: 9.8 } }]), 0, 'no pulse after a rewind');
});

ok('the plan is pure: the same seed and inputs give the same numbers, no clock and no random', () => {
  const rnd = Math.random;
  const now = Date.now;
  const perf = performance.now;
  Math.random = () => { throw new Error('Math.random'); };
  Date.now = () => { throw new Error('Date.now'); };
  performance.now = () => { throw new Error('performance.now'); };
  try {
    const log = [];
    for (let rep = 0; rep < 2; rep++) {
      const plan = createObjectPlan();
      plan.reset(6);
      let h = '';
      sim(plan, { seconds: 90, script: SECTIONS, onFrame: (out) => { h += copy(out).length + ','; } });
      for (const k of NAMES) { plan.force(k); }
      log.push(h);
    }
    assert.ok(log[0] === log[1], 'same run twice');
    assert.ok(log[0].length > 2000);
  } finally {
    Math.random = rnd;
    Date.now = now;
    performance.now = perf;
  }
});

ok('it is shed to the particles\' rung: fewer lights at a lower share, the table never overrun', () => {
  const total = (name, q) => {
    const plan = createObjectPlan();
    plan.reset(3);
    plan.force(name);
    const base = { events: [], live: live(), world: WORLD, director: { beat: 1.2 } };
    plan.step({ ...base, t: 1, dt: 1 / 30, cam: { x: 0, y: 7, z: 0 }, q });
    plan.step({ ...base, t: 2.5, dt: 1 / 30, cam: { x: 0, y: 7, z: -1 }, q });
    return plan.out.lights.n;
  };
  for (const name of DRAWN) assert.ok(total(name, 0.3) <= total(name, 1), name);
  let thinner = 0;
  for (const name of DRAWN) if (total(name, 0.3) < total(name, 1)) thinner++;
  assert.ok(thinner >= 12, `${thinner} kinds thin`);
});

ok('forcing keeps one kind in view and nothing else starts; none lets go', () => {
  const plan = createObjectPlan();
  plan.reset(2);
  plan.force('blackhole');
  let lit = 0;
  sim(plan, {
    seconds: 80, script: SECTIONS,
    onFrame: () => {
      assert.ok(plan.moments().every((k) => k === 'blackhole'));
      if (plan.moments().length) lit++;
    },
  });
  assert.ok(lit > 2000, 'in view nearly always');
  plan.force(null);
  // the one in view finishes its life and nothing starts after it (no moment, no object)
  const rest = { events: [], director: { beat: 1 }, live: live(), world: WORLD, q: 1 };
  for (let i = 0; i < 100 * 30; i++) plan.step({ ...rest, t: 100 + i / 30, dt: 1 / 30, cam: { x: 0, y: 7, z: -200 } });
  assert.deepEqual(plan.moments(), []);
  // a moving one starts again when it is gone
  const bike = createObjectPlan();
  bike.reset(2);
  bike.force('bike');
  let starts = 0;
  let was = false;
  sim(bike, { seconds: 60, onFrame: () => { const on = bike.moments().length > 0; if (on && !was) starts++; was = on; } });
  assert.ok(starts >= 3, `${starts}`);
});

/** One step of `name` forced on at `t` s, the camera still at z = 0 (and a second step to move the
 * clock on): the plan after it. */
function look(name, t, { q = 1, loud = 0.5, beat = 1.2, moonUp = false } = {}) {
  const plan = createObjectPlan();
  plan.reset(3);
  plan.force(name);
  const base = { events: [], director: { beat }, live: live(loud), world: WORLD, q, moonUp };
  plan.step({ ...base, t: 1, dt: 1 / 30, cam: { x: 0, y: 7, z: 0 } });
  plan.step({ ...base, t: 1 + t, dt: 1 / 30, cam: { x: 0, y: 7, z: 0 } });
  return plan;
}

ok('the black hole is a true black shadow and a lens: a body of style 2 under the disc, its place and radius for the post chain', () => {
  const p = look('blackhole', 6);
  assert.ok(p.out.hole.on && p.out.hole.r > 8, `hole ${p.out.hole.r}`);
  const shadow = [];
  for (let i = 0; i < p.out.bodies.n; i++) if (p.out.bodies.light[i * 4 + 3] === 2) shadow.push(i);
  assert.equal(shadow.length, 1);
  const i = shadow[0];
  assert.equal(p.out.bodies.col[i * 4], 0, 'black');
  assert.equal(p.out.bodies.col[i * 4 + 1], 0, 'no ambient');
  assert.ok(Math.abs(p.out.bodies.pos[i * 4 + 3] - p.out.hole.r / p.out.bodies.col[i * 4 + 3]) < 0.5 || p.out.bodies.pos[i * 4 + 3] >= p.out.hole.r, 'the shadow is the lens radius');
  assert.equal(Math.fround(p.out.hole.x), p.out.bodies.pos[i * 4]);
  // other kinds have no hole
  assert.equal(look('planet', 6).out.hole.on, false);
  assert.equal(look('blackhole', 0.01).out.hole.on, false, 'it grows from nothing');
});

ok('the moon and the planet are shaded bodies with a unit light; the planet\'s ring is in front of or behind its plane', () => {
  for (const name of ['moon', 'planet']) {
    const p = look(name, 6);
    assert.equal(p.out.bodies.n, 1, name);
    const L = Math.hypot(p.out.bodies.light[0], p.out.bodies.light[1], p.out.bodies.light[2]);
    assert.ok(Math.abs(L - 1) < 1e-3, `${name} light unit`);
    assert.equal(p.out.bodies.light[3], name === 'moon' ? 0 : 1);
  }
  const p = look('planet', 6);
  let front = 0;
  let back = 0;
  for (let i = 0; i < p.out.lights.n; i++) {
    if (p.out.lights.size[i] < 3 && p.out.lights.size[i] > 0) (p.out.lights.pos[i * 4 + 2] > p.out.bodies.pos[2] ? front++ : back++);
  }
  assert.ok(front > 8 && back > 8, `ring halves ${front}/${back}`);
});

ok('the moon is not started while the sky\'s own moon is up (and is when it is not)', () => {
  const run = (moonUp) => {
    let seen = 0;
    for (let s = 1; s < 60; s++) {
      const plan = createObjectPlan();
      plan.reset(s);
      if (!plan.cats().includes('space')) continue;
      sim(plan, { seconds: 150, script: SECTIONS, onFrame: () => { if (plan.moments().includes('moon')) seen++; }, moonUp });
    }
    return seen;
  };
  assert.equal(run(true), 0);
  assert.ok(run(false) > 0);
});

ok('smoke covers: 40 or more grey puffs of 2 to 9 units, drawn in the table that is normal-blended', () => {
  const p = look('smoke', 8);
  assert.ok(p.out.puffs.n >= 40, `${p.out.puffs.n} puffs`);
  let lo = 99;
  let hi = 0;
  for (let i = 0; i < p.out.puffs.n; i++) { lo = Math.min(lo, p.out.puffs.size[i]); hi = Math.max(hi, p.out.puffs.size[i]); }
  assert.ok(lo >= 2 && hi <= 9.5 && hi > 6, `sizes ${lo}-${hi}`);
  assert.equal(p.out.lights.n, 0, 'no additive light in a smoke');
});

ok('fire and embers are in a warm band whatever the cover (hue 4 to 5)', () => {
  for (const name of ['fire', 'embers']) {
    const p = look(name, 8);
    let warm = 0;
    for (let i = 0; i < p.out.lights.n; i++) if (p.out.lights.pos[i * 4 + 3] >= 3.9) warm++;
    assert.ok(warm >= p.out.lights.n - 1 && warm > 10, `${name} ${warm}/${p.out.lights.n}`);
  }
});

ok('the tower writes real text going up: about 64 glyphs of the atlas that rise a line at a time, varied', () => {
  const p = look('tower', 8);
  assert.ok(p.out.glyphs.n >= 40 && p.out.glyphs.n <= 64, `${p.out.glyphs.n} glyphs`);
  const cells = new Set();
  for (let i = 0; i < p.out.glyphs.n; i++) cells.add(p.out.glyphs.g1[i * 4] + ',' + p.out.glyphs.g1[i * 4 + 1]);
  assert.ok(cells.size >= 15, `${cells.size} different characters`);
  // the same plan a moment later: every line is higher
  const plan = createObjectPlan();
  plan.reset(3);
  plan.force('tower');
  // a beat event at each step keeps the pulse at its peak, so the same glyphs show in both
  const base = { events: [{ type: 'beat', beat: 1, bpm: 120 }], director: { beat: 1 }, live: live(), world: WORLD, q: 1 };
  plan.step({ ...base, t: 1, dt: 1 / 30, cam: { x: 0, y: 7, z: 0 } });
  const ys = (t) => {
    plan.step({ ...base, t, dt: 1 / 30, cam: { x: 0, y: 7, z: 0 } });
    return Array.from({ length: plan.out.glyphs.n }, (_, i) => `${plan.out.glyphs.g1[i * 4]}:${plan.out.glyphs.g0[i * 4 + 1].toFixed(3)}`);
  };
  const a = ys(8);
  const b = ys(8.2);
  let rose = 0;
  let fell = 0;
  const yOf = (e) => Number(e.split(':')[1]);
  for (let i = 0; i < Math.min(a.length, b.length); i++) { if (yOf(b[i]) > yOf(a[i])) rose++; else if (yOf(b[i]) < yOf(a[i])) fell++; }
  assert.ok(rose > 20 && fell === 0, `rose ${rose} fell ${fell}`);
  assert.ok(p.out.lights.n >= 60, 'the glass edges are dense dots');
});

ok('the jellyfish bell is a dome of rings, each smaller and higher than the one under it', () => {
  const p = look('jellyfish', 8, { q: 0.2 });
  const ys = new Map();
  for (let i = 0; i < p.out.lights.n; i++) {
    const y = Math.round(p.out.lights.pos[i * 4 + 1] * 100) / 100;
    ys.set(y, (ys.get(y) ?? 0) + 1);
  }
  const rings = [...ys.entries()].filter(([, c]) => c >= 6).sort((a, b) => a[0] - b[0]);
  assert.ok(rings.length >= 4, `${rings.length} rings`);
});

ok('a shed keeps the song\'s place: the moments go, the bars, section and rests stay', () => {
  const plan = createObjectPlan();
  plan.reset(5);
  sim(plan, { seconds: 40, script: SECTIONS });
  const { bar, section, first } = plan.state;
  assert.ok(bar > 5);
  plan.quiet();
  assert.deepEqual(plan.moments(), []);
  assert.equal(plan.state.bar, bar);
  assert.equal(plan.state.section, section);
  assert.equal(plan.state.first, first);
  assert.equal(plan.out.lights.n + plan.out.puffs.n + plan.out.bodies.n + plan.out.glyphs.n, 0);
});

ok('the debug word obj:<name> names a kind and the unknown ones are reported', () => {
  assert.equal(debugOf('?vg-debug=obj:comet').obj, 'comet');
  assert.deepEqual(debugOf('?vg-debug=obj:comet').unknown, []);
  assert.equal(debugOf('?vg-debug=obj:nope').obj, null);
  assert.deepEqual(debugOf('?vg-debug=obj:nope').unknown, ['obj:nope']);
  assert.equal(debugOf('?vg-debug').obj, null);
  assert.ok(debugOf('?vg-debug=noobjects').off.has('objects'));
  for (const name of NAMES) assert.equal(debugOf(`?vg-debug=obj:${name}`).obj, name);
});

function fakeGpu(tier) {
  const caps = { tier, compute: true, neighbours: tier === 'webgpu', timestamps: false, maxParticles: 40000 };
  return { T, S, tier, caps, renderer: { compute() {}, getDrawingBufferSize: (v) => v.set(1280, 800) }, render() {} };
}

for (const tier of ['webgl2', 'webgpu']) {
  ok(`the layer builds on ${tier}, draws its lights and sheds whole at the effects rung`, () => {
    assert.ok(ORDER.includes('objects') && ORDER.indexOf('objects') < ORDER.indexOf('post'), 'before the post chain');
    const layers = createLayers(fakeGpu(tier), { seed: 3 });
    const objects = layers.list.find((l) => l.name === 'objects');
    assert.ok(objects && objects.object);
    assert.equal(objects.group, 'effects');
    const rig = createRig({ seed: 3 });
    rig.step(1 / 30, {});
    let t = 0;
    const frame = (extra = {}) => {
      t += 1 / 30;
      rig.cam.z -= 0.4;
      rig.cam.lookZ = rig.cam.z - 45;
      return {
        t, dt: 1 / 30, cam: rig.cam, u: rig.u, budget: { q: 1 }, palette: null, seed: 3,
        director: { beat: t * 2 }, events: [], live: live(), ...extra,
      };
    };
    let beats = 0;
    // the section's change starts something, whatever the seed's roll; step on until one has
    const sections = ['build', 'drop', 'break', 'build', 'drop', 'break'];
    let peak = 0;
    for (let i = 0; i < 1500; i++) {
      const events = [];
      if (i % 15 === 0) events.push({ type: 'beat', beat: ++beats, bpm: 120 });
      if (i % 120 === 60) events.push({ type: 'section', section: sections[(i / 120 | 0) % 6] });
      layers.update(frame({ events }));
      peak = Math.max(peak, objects.probe().shown.lights);
    }
    assert.ok(peak > 0, 'lights are drawn');
    assert.ok(peak <= OBJECTS.lights);
    assert.equal(objects.object.visible, true);
    layers.update(frame({ budget: { q: 1, grit: false, bloom2: false } }));
    assert.equal(objects.object.visible, false, 'shed');
    assert.equal(objects.probe().shown.lights + objects.probe().shown.puffs + objects.probe().shown.bodies + objects.probe().shown.glyphs, 0);
    assert.equal(layers.ctx.lensHole.on, false);
    assert.equal(objects.probe().shown.shed, true);
    layers.update(frame({ budget: { q: 1, grit: true, bloom2: true } }));
    assert.equal(objects.object.visible, true, 'back when the rung is back');
    // the black hole's lens: the layer projects its place and radius for the post chain
    objects.probe().plan.force('blackhole');
    for (let i = 0; i < 200; i++) layers.update(frame());
    const lh = layers.ctx.lensHole;
    assert.ok(lh.on && lh.r > 0.01 && lh.r < 0.3 && lh.x > 0 && lh.x < 1 && lh.y > 0 && lh.y < 1, JSON.stringify(lh));
    // the space module draws the hole as its own quad (the sprite), not a plan body
    let holeQuad = 0;
    objects.object.traverse((c) => { if (c.name === 'blackhole-quad') holeQuad = c.count; });
    assert.ok(holeQuad >= 1, 'the hole sprite is drawn');
    objects.probe().plan.force('tower');
    for (let i = 0; i < 100; i++) layers.update(frame());
    // the film module draws the tower's screens (instanced panels), not the plan's glyphs
    assert.ok(objects.probe().groups.find((g) => g.kinds.includes('tvs')).probe().towerPanels >= 25 && layers.ctx.lensHole.on === false);
    layers.dispose();
  });
}

ok('the layer is off with the bisect switch of its name', () => {
  const layers = createLayers(fakeGpu('webgl2'), { seed: 3, off: new Set(['objects']) });
  assert.equal(layers.list.find((l) => l.name === 'objects').object.visible, false);
});


// the song's parts in the layers
const PINNED_SIMS = '96ace2a433f83441';
/** The plan over `seconds` with the VJ's `V` and `swaps(t)` its events of a step; returns the kinds that
 * were on, in the order they began. */
function partsSim(plan, { seconds = 120, V = null, swaps = () => [], moonUp = false } = {}) {
  const began = [];
  const seen = new Set();
  const dt = 1 / 30;
  const cam = { x: 0, y: 7, z: 0 };
  let beats = 0;
  let nextBeat = 0;
  const todo = [...SECTIONS];
  for (let t = dt; t <= seconds; t += dt) {
    cam.z -= 10 * dt;
    const events = [...swaps(t)];
    if (t >= nextBeat) {
      events.push({ type: 'beat', beat: ++beats, bpm: 124 });
      nextBeat += 60 / 124;
    }
    while (todo.length && todo[0][0] <= t) events.push({ type: 'section', section: todo.shift()[1] });
    plan.step({
      t, dt, cam, events, director: { beat: (t * 124) / 60 }, live: live(0.5), world: WORLD, q: 1, calm: false, moonUp, vj: V,
    });
    for (const k of plan.moments()) if (!seen.has(k)) { seen.add(k); began.push([k, t]); }
    for (const k of [...seen]) if (!plan.moments().includes(k)) seen.delete(k);
  }
  return began;
}

ok('the_objects_on_screen_at_once_are_capped_at_three', () => {
  let peak = 0;
  let over = 0;
  for (let s = 1; s < 41; s++) {
    const plan = createObjectPlan();
    plan.reset(s);
    sim(plan, {
      seconds: 240, script: SECTIONS,
      onFrame: () => {
        const n = plan.moments().length;
        peak = Math.max(peak, n);
        if (n > 3) over++;
      },
    });
  }
  assert.equal(OBJECTS.maxLive, 3);
  assert.equal(over, 0, 'never more than three at once');
  assert.equal(peak, 3, 'three do show together');
});

ok('a_swap_requested_inside_the_fade_of_a_full_sky_is_not_lost_to_the_modules_own_rolls', () => {
  let full = 0;
  let lost = 0;
  const filler = ['planet', 'stars', 'blackhole', 'comet', 'aurora', 'jellyfish'];
  for (let seed = 1; seed <= 40; seed++) {
    const plan = createObjectPlan();
    plan.reset(seed);
    const V = createV();
    const dt = 1 / 30;
    const cam = { x: 0, y: 7, z: 0 };
    let beat = 0;
    let swapped = false;
    let wasFull = false;
    let fireSeen = false;
    for (let t = dt; t <= 14; t += dt) {
      const events = [];
      if (t < 4) {
        const k = Math.floor(t / 0.5);
        if (t - k * 0.5 < dt && k < filler.length) events.push(swap('object', filler[k]));
      } else if (!swapped) {
        swapped = true;
        wasFull = plan.moments().length === OBJECTS.maxLive && !plan.moments().includes('fire');
        if (wasFull) full++;
        events.push(swap('object', 'fire'));
      } else {
        // a beat every step from the swap on: the bar rolls and the sections run all through the fade
        events.push({ type: 'beat', beat: beat++, bpm: 120 });
        events.push({ type: 'section', section: ['drop', 'build', 'break'][beat % 3] });
      }
      plan.step({ t, dt, cam, events, director: { beat: 0 }, live: live(0.5), world: WORLD, q: 1, calm: false, moonUp: false, vj: V });
      if (plan.moments().includes('fire')) fireSeen = true;
    }
    if (wasFull && !fireSeen) lost++;
  }
  assert.ok(full >= 20, `the sky was full at the swap in ${full} of 40 seeds`);
  assert.equal(lost, 0, 'every swap into a full sky starts its kind');
});

ok('empty_memory_picks_are_unchanged', () => {
  const sims = [];
  for (let seed = 1; seed <= 40; seed++) {
    const a = createObjectPlan();
    a.reset(seed);
    const b = createObjectPlan();
    b.reset(seed);
    const was = partsSim(a);
    sims.push(was);
    assert.deepEqual(was, partsSim(b, { V: createV() }), `seed ${seed}`);
  }
  // pinned from the code before the VJ (what began and when, 40 seeds x 120 s)
  assert.equal(digestOf(sims), PINNED_SIMS, 'the old object path changed');
  // the order's first is the roll's own pick
  for (let k = 0; k < 40; k++) {
    const kinds = ['moon', 'fire', 'kites', 'bike'];
    const weights = [1, 1.4, 0.8, 1.5];
    const u = (k + 0.5) / 40;
    let x = u * 4.7;
    let want = null;
    for (let i = 0; i < kinds.length && want === null; i++) {
      x -= weights[i];
      if (x <= 0) want = kinds[i];
    }
    const ranked = rankObjects({ kinds, weights, u, rnd: () => 0.3 });
    assert.equal(ranked[0], want ?? 'bike');
    assert.deepEqual([...ranked].sort(), [...kinds].sort());
  }
});

ok('fresh_takes_the_first_unseen', () => {
  const plan = createObjectPlan();
  plan.reset(5);
  const rest = vOf();
  const first = partsSim(plan, { V: rest, seconds: 40 })[0];
  const [, ranked] = rest.asked[0];
  assert.equal(first[0], ranked[0]);
  const plan2 = createObjectPlan();
  plan2.reset(5);
  const V = vOf({ shown: [['object', ranked[0]]] });
  const got = partsSim(plan2, { V, seconds: 40 })[0];
  assert.deepEqual(V.asked[0][1], ranked);
  assert.equal(got[0], ranked[1]);
  assert.deepEqual(V.log[0], ['object', ranked[1]]);
});

ok('swap_applies_until_the_next_pick', () => {
  const plan = createObjectPlan();
  plan.reset(5);
  const began = partsSim(plan, {
    V: createV(), seconds: 6, swaps: (t) => (t > 2 && t < 2.04 ? [swap('object', 'comet')] : []),
  });
  assert.ok(began.some(([k, t]) => k === 'comet' && t > 2 && t < 2.1), 'the comet began at the swap');
  // when the sky is full the oldest gives way; the moon is left to the sky's own moon
  const full = createObjectPlan();
  full.reset(5);
  partsSim(full, {
    V: createV(),
    seconds: 4,
    swaps: (t) => (t > 1 && t < 1.04 ? [swap('object', 'fire')] : t > 2 && t < 2.04 ? [swap('object', 'kites')]
      : t > 3 && t < 3.04 ? [swap('object', 'embers'), swap('object', 'bike')] : []),
  });
  assert.ok(full.moments().length <= OBJECTS.maxLive);
  const moon = createObjectPlan();
  moon.reset(5);
  const b2 = partsSim(moon, { V: createV(), seconds: 4, moonUp: true, swaps: () => [swap('object', 'moon')] });
  assert.ok(!b2.some(([k]) => k === 'moon'));
});

ok('a_swap_into_a_full_sky_fades_the_oldest_out_and_starts_the_kind_when_its_slot_frees', () => {
  const plan = createObjectPlan();
  plan.reset(5);
  const V = createV();
  const dt = 1 / 30;
  const cam = { x: 0, y: 7, z: 0 };
  const at = { planet: 1, stars: 2, blackhole: 3, fire: 5 };
  const ev = (t) => Object.entries(at).filter(([, w]) => t > w && t < w + dt).map(([k]) => swap('object', k));
  let oldest = null;
  let offAt = null;
  let fireAt = null;
  let shortened = null;
  for (let t = dt; t <= 40; t += dt) {
    plan.step({
      t, dt, cam, events: ev(t), director: { beat: 0 }, live: live(0.5), world: WORLD, q: 1, calm: false, moonUp: false, vj: V,
    });
    assert.ok(plan.moments().length <= OBJECTS.maxLive, 'never over maxLive');
    if (t > 5 && oldest === null) {
      oldest = 'planet';
      shortened = plan.anchorOf('planet').life;
      assert.ok(plan.moments().includes('planet'), 'the oldest is still there on the swap frame');
      assert.ok(!plan.moments().includes('fire'), 'the kind waits for the slot');
    }
    if (oldest && offAt === null && !plan.moments().includes('planet')) offAt = t;
    if (fireAt === null && plan.moments().includes('fire')) fireAt = t;
  }
  const a = plan.anchorOf('planet');
  assert.ok(shortened <= (5 - a.born) + 2.6 + dt, `life cut to a fade: ${shortened}`);
  assert.ok(offAt !== null && offAt >= a.born + shortened - 2 * dt, 'the oldest left at the end of its fade, not before');
  assert.ok(fireAt !== null && fireAt >= offAt, 'the swapped kind starts when the slot is free');
  assert.ok(fireAt - offAt < 0.2, 'and without a wait after it');
});

ok('no_vj_input_is_todays_behaviour', () => {
  const a = createObjectPlan();
  a.reset(8);
  const b = createObjectPlan();
  b.reset(8);
  assert.deepEqual(partsSim(a), partsSim(b, { V: null, swaps: () => [swap('object', 'comet')] }));
});

console.log(`voidgarden-objects: ${n} cases`);
