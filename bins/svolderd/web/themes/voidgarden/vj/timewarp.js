/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The camera's time: a ring of the last 8 s of camera poses (30 a second), bullet time, stutter,
// rewind, the planet pull and the warps' camera. The live camera is integrated from the feed, so
// rewind and stutter replay the ring, not a closed form of the time. Pure: no DOM, no clock, and the
// only randomness is the moment's own seed (rng.js).
//
//   createTimewarp()   `cam` and `u` (preallocated copies of the rig's camera and uniforms), `ring`
//                      (the Float64Array of poses), `size` (the poses held) and
//                      `step(dt, { cam, u, t, V, events, director, terrain, gapS })` -> `{ cam, u, t, dt }`:
//                      what the layers are handed this draw. The object returned is the same each step.
//                      With a neutral `V` (or none, or Motion Still) the copies equal the rig's field for
//                      field and `t` and `dt` pass through. `events` are the step's: a `beat` event on an
//                      even beat of the bar phase (`director.beat`, `director.bpm`) ends a half bar; a
//                      `reseed` event empties the ring. `terrain` (`height(x, z)`) keeps the swing and the
//                      dolly 1.3 above the ground. `gapS`: the page-clock seconds since the last step
//                      (0 when unknown or the page was not away); a gap or a `dt` over 1 s empties the ring and ends a camera
//                      moment on the live pose.
//   RING_S, RING_HZ    the ring's length (s) and its pose rate (a second)
//   SWING_PIVOT        the bullet's fallback pivot, units ahead along the view
//   pickPivot, streakPeak   the bullet's subject and the streaks' amplitude over the warp (pure)
//   `step`'s `subjects`: `{ hero, lights, beacons }` the sculpture, the shown objects' lights, the beacon bases
//
// A pose is x, y, z, the look point, fov, roll, then the ring clock, `t`, `u.time` and `u.gt` at it, and the flight's anchor
// (`anchorY`, `anchorZ`), which the drawn places and the centre piece are set by.
// The ring records the live camera on every step except while a rewind replays it; a rewind's cut, a
// gap and a reseed empty it. A stutter or a rewind that begins with under half a second in the ring is
// the live pose for the whole moment. The moments follow `V.moment` (`kind`, `age`, `dur`, `seed`, `k`)
// and the warps `V.warp` (`kind`, `age`, `dur`, `switchAt`, `seed`, `k`); when `V.moment` clears, the
// next step is the live pose, a cut (the conductor ends a moment on a downbeat). `k` (the strength; Calm
// sets 0.5; none set is 1) scales the swing, the climb, the punch, the dolly, the roll and the rewind's speed: the one
// owner of Calm's halving.
//   bullet    `t`, `u.time`, `u.gt` stay at their first values and `dt` is 0 while the camera swings
//             180 to 270 degrees round a subject (`pickPivot`), the point SWING_PIVOT ahead without one;
//             in a drawn place (`terrain.place`) to one side, across to the other and home, nearer on the way, at the most
//             PLACE_SWING_DEG, less in a wide picture (PLACE_EDGE_DEG), and as far as there is room (`terrain.blocked`, `terrain.tube`, the land's height): such a place
//             is made ahead of the flight only, and there is nothing to look back at
//   stutter   `dt` 0; on each half bar (every second beat of the bar phase) the pose and the times jump
//             back to the start of the last whole half bar and play on from there
//   rewind    the ring played backwards at 2 to 4 times (at most the ring's span over the moment's
//             length), `t` running back, `dt` 0
//   planet    a climb to 80 to 120 units looking down
//   rise      a quick climb to 36 to 56 units, the view tipped down onto the land below and the lens opened, held, and
//             let back down over a bar (or half the moment, if that is less)
//   crash     (a hit, `V.hit`) a fast push onto `subjects.hero` (the centre record's place): the camera moves a share of
//             the way to it and the lens narrows, in over a fifth of the hit and out over its rest; never nearer than
//             `CRASH_NEAR` units and never under the ground
//   streaks   the fov punches +20 degrees into the switch; portal: a dolly forward through the ring;
//             fold: a roll, its side from `V.warp.seed`, peaking at `switchAt`

import { mulberry } from '../rng.js';
import { MOUTH } from '../worlds/cave-mouth.js'; // the import of the line below
import { clamp as clamp01, smooth } from '../num.js';

export const RING_S = 8;
export const RING_HZ = 30;
export const SWING_PIVOT = 24;
/** The bullet's swing: degrees, the nearest subject it may circle (units) and the nearest it may be (units). */
export const SWING_DEG = Object.freeze([180, 270]);
export const SUBJECT_REACH = 70;
export const SUBJECT_MIN = 6;
/** The bullet in a drawn place, which is made ahead of the flight only: the widest it swings to either side (degrees), how far
 * from straight ahead the picture's side edge may look then, the steps it is narrowed by where something stands in the way, and
 * how much nearer it comes on the way (a share of the distance). */
export const PLACE_SWING_DEG = 55;
export const PLACE_EDGE_DEG = 80;
const PLACE_SWING_STEP = 5;
const PLACE_CLOSER = 0.35;

/**
 * The point a bullet circles: the nearest of the sculpture (`subjects.hero`, `{ x, y, z }` with a size
 * `hs`), the shown objects' lights (`subjects.lights`, `{ pos, n }`, 4 floats a light) and the beacon bases
 * (`subjects.beacons`, members with `x`, `z` and `y` or the ground) that lies between SUBJECT_MIN and
 * SUBJECT_REACH from the camera (`cx`, `cy`, `cz`); with none, the point SWING_PIVOT ahead along (`fx`, `fz`).
 * Writes `{ x, y, z, subject }` into `out` (`subject` false for the fallback) and returns it.
 */
export function pickPivot(cx, cy, cz, fx, fz, subjects, terrain, out) {
  let best = SUBJECT_REACH * SUBJECT_REACH;
  let found = false;
  const min2 = SUBJECT_MIN * SUBJECT_MIN;
  const test = (x, y, z) => {
    const d2 = (x - cx) * (x - cx) + (y - cy) * (y - cy) + (z - cz) * (z - cz);
    if (d2 < min2 || d2 >= best) return;
    best = d2; found = true;
    out.x = x; out.y = y; out.z = z;
  };
  const hero = subjects?.hero;
  if (hero && hero.hs > 0.05) test(hero.x, hero.y, hero.z);
  const lights = subjects?.lights;
  if (lights) for (let i = 0; i < lights.n; i++) test(lights.pos[i * 4], lights.pos[i * 4 + 1], lights.pos[i * 4 + 2]);
  const bs = subjects?.beacons;
  if (bs) {
    for (let i = 0; i < bs.length; i++) {
      const m = bs[i];
      test(m.x, Number.isFinite(m.y) ? m.y : Math.max(terrain ? terrain.height(m.x, m.z) : 0, 0), m.z);
    }
  }
  out.subject = found;
  if (!found) {
    const len = Math.hypot(fx, fz) || 1;
    out.x = cx + (fx / len) * SWING_PIVOT;
    out.z = cz + (fz / len) * SWING_PIVOT;
    out.y = NaN;
  }
  return out;
}

/** The streaks' amplitude (0 to 1): a fast rise to the switch (the square of the way there), then an eased
 * return over the rest of the warp (`dur`), a half cosine, so the pull lets go over about a bar. */
export function streakPeak(age, dur, switchAt) {
  if (!(age > 0) || age >= dur) return 0;
  const sw = Math.max(switchAt, 1e-3);
  if (age < sw) return (age / sw) * (age / sw);
  return 0.5 + 0.5 * Math.cos(Math.PI * clamp01((age - sw) / Math.max(dur - sw, 1e-3)));
}

/** Floats a pose takes in the ring (pose 0 to 7, ring clock 8, t 9, u.time 10, u.gt 11, the flight's anchor 12 and 13). */
const STRIDE = 14;
const SLOTS = RING_S * RING_HZ;
/** A step this long (s) empties the ring. */
const GAP_S = 1;
/** Poses the ring needs before a stutter or a rewind replays it (half a second). */
const MIN_POSES = RING_HZ / 2;
const PUNCH_FOV = 20;
const DOLLY = 22;
const FOLD_ROLL = 0.45;
/** The camera's least height over the ground during a swing or a dolly. */
const GROUND_CLEAR = 1.3;
/** The rise: the share of the moment its climb takes, the lens' opening (degrees) and the least of a bar's length it
 * comes back over (seconds). */
const RISE_UP = 0.3;
const RISE_FOV = 14;
const RISE_BACK = Object.freeze([1.2, 4]);
/** The places where it looks for what hangs over the way (the ring of rocks: a flight high up goes through its arches); how far under that it stops, and in what
 * steps it looks, units. */
const RISE_LOOKS = Object.freeze(['whirl']);
const RISE_UNDER = 3;
/** The crash: the share of the way to the centre piece the camera pushes, the lens' narrowing (degrees), the nearest it
 * comes (units) and the shares of the hit its push in and out take. */
const CRASH_PUSH = 0.6;
const CRASH_FOV = 12;
const CRASH_NEAR = 7;
const CRASH_IN = 0.2;
const CRASH_OUT = 0.8;

/** `from`'s fields copied into `to` (the same keys each time: nothing is allocated). */
function copy(from, to) {
  for (const key in from) to[key] = from[key];
  return to;
}

const isCamera = (kind) => kind === 'bullet' || kind === 'stutter' || kind === 'rewind' || kind === 'planet' || kind === 'rise';

export function createTimewarp() {
  const cam = {};
  const u = {};
  const out = {
    cam, u, t: 0, dt: 0,
  };
  const ring = new Float64Array(SLOTS * STRIDE);
  const at = new Float64Array(STRIDE); // a pose read from the ring
  const start = new Float64Array(STRIDE); // a moment's first live pose and times
  const ev = {
    head: 0, size: 0, clock: 0, acc: 0, evenAt: 0, evens: 0, bpm: 120,
  };
  // the moment in force: its kind, the last age seen, its seeded numbers and its replay position
  const act = {
    kind: null, lastAge: 0, swing: 0, dir: 1, speed: 1, top: 0, rp: 0, loopStart: 0, pivotX: 0, pivotY: NaN, pivotZ: 0, pass: false, clear: NaN,
    first: 0, second: 0, place: false,
    wKind: null, wSeed: NaN, wAge: 0, side: 1,
  };
  const pivot = { x: 0, y: 0, z: 0, subject: false };

  /** The pose at ring clock `r`, between the two poses either side of it, into `at`. */
  function sampleAt(r) {
    const newest = (ev.head + SLOTS - 1) % SLOTS;
    let found = -1;
    for (let k = 0; k < ev.size; k++) {
      const idx = (newest - k + SLOTS) % SLOTS;
      if (ring[idx * STRIDE + 8] <= r) { found = k; break; }
    }
    if (found < 0) found = ev.size - 1;
    const a = ((newest - found + SLOTS) % SLOTS) * STRIDE;
    if (found === 0 || ring[a + 8] >= r) {
      for (let i = 0; i < STRIDE; i++) at[i] = ring[a + i];
      return;
    }
    const b = ((newest - found + 1 + SLOTS) % SLOTS) * STRIDE;
    const w = clamp01((r - ring[a + 8]) / (ring[b + 8] - ring[a + 8]));
    for (let i = 0; i < STRIDE; i++) at[i] = ring[a + i] + (ring[b + i] - ring[a + i]) * w;
    // the roll along the shortest arc: a barrel's turn ends with a drop of a whole turn
    at[7] = ring[a + 7] + (ring[b + 7] - ring[a + 7] - 2 * Math.PI * Math.round((ring[b + 7] - ring[a + 7]) / (2 * Math.PI))) * w;
  }

  const newestClock = () => ring[((ev.head + SLOTS - 1) % SLOTS) * STRIDE + 8];
  const oldestClock = () => ring[((ev.head + SLOTS - ev.size) % SLOTS) * STRIDE + 8];

  function empty() {
    ev.size = 0; ev.head = 0; ev.evens = 0; ev.acc = 1 / RING_HZ;
  }

  function record(c, k, t) {
    const a = ev.head * STRIDE;
    ring[a] = c.x; ring[a + 1] = c.y; ring[a + 2] = c.z;
    ring[a + 3] = c.lookX; ring[a + 4] = c.lookY; ring[a + 5] = c.lookZ;
    ring[a + 6] = c.fov; ring[a + 7] = c.roll;
    ring[a + 8] = ev.clock; ring[a + 9] = t; ring[a + 10] = k.time; ring[a + 11] = k.gt;
    ring[a + 12] = c.anchorY ?? c.y; ring[a + 13] = c.anchorZ ?? c.z;
    ev.head = (ev.head + 1) % SLOTS;
    if (ev.size < SLOTS) ev.size++;
  }

  /** The flight's place at a kept pose: a drawn place and the centre piece are set by it, not by the camera. Left at the live
   * flight's, which goes on meanwhile, they would run away ahead of the camera. */
  function anchor(pose) {
    cam.anchorY = pose[12];
    cam.anchorZ = pose[13];
  }

  /** A pose read from the ring, into the output (and the times). */
  function play(withTimes) {
    cam.x = at[0]; cam.y = at[1]; cam.z = at[2];
    cam.lookX = at[3]; cam.lookY = at[4]; cam.lookZ = at[5];
    cam.fov = at[6]; cam.roll = at[7];
    anchor(at);
    if (withTimes) {
      out.t = at[9]; u.time = at[10]; u.gt = at[11];
    }
  }

  function begin(V, input, calmF, kind) {
    act.kind = kind;
    const r = mulberry(Math.floor(V.moment.seed * 4096) + 17);
    act.pass = (kind === 'rewind' || kind === 'stutter') && ev.size < MIN_POSES;
    // a tunnel or a room is built round the camera's height: a climb would carry both away, so the flight goes on as it is (a rise in a drawn room ends under its ceiling)
    if (input.terrain?.tube && (kind === 'planet' || (kind === 'rise' && !input.terrain.place))) act.pass = true;
    const c = input.cam;
    start[0] = c.x; start[1] = c.y; start[2] = c.z;
    start[3] = c.lookX; start[4] = c.lookY; start[5] = c.lookZ;
    start[6] = c.fov; start[7] = c.roll;
    start[9] = input.t; start[10] = input.u.time; start[11] = input.u.gt;
    start[12] = c.anchorY ?? c.y; start[13] = c.anchorZ ?? c.z;
    if (kind === 'bullet') {
      act.swing = ((SWING_DEG[0] + (SWING_DEG[1] - SWING_DEG[0]) * r()) * Math.PI / 180) * calmF;
      act.dir = r() < 0.5 ? -1 : 1;
      const place = Boolean(input.terrain?.place);
      // what a place or a tunnel hides (the beacons, the objects) is no subject there
      const subjects = place || input.terrain?.tube ? { hero: input.subjects?.hero } : input.subjects;
      pickPivot(c.x, c.y, c.z, c.lookX - c.x, c.lookZ - c.z, subjects, input.terrain, pivot);
      act.pivotX = pivot.x;
      act.pivotY = pivot.subject ? pivot.y : NaN;
      act.pivotZ = pivot.z;
      act.first = place ? roomFor(act.dir, c.aspect || 1) * calmF : 0;
      act.second = place ? roomFor(-act.dir, c.aspect || 1) * calmF : 0;
      act.place = place;
    } else if (kind === 'rewind') {
      const span = ev.size ? newestClock() - oldestClock() : 0;
      act.speed = Math.min((2 + 2 * r()) * calmF, span / Math.max(V.moment.dur, 1e-3));
      act.rp = ev.size ? newestClock() : 0;
    } else if (kind === 'stutter') {
      act.rp = ev.size ? newestClock() : 0;
      // the last whole half bar: two beats long, ending where the current half bar began
      const spb = 60 / (input.director?.bpm > 0 ? input.director.bpm : ev.bpm);
      const d = input.director;
      const since = d && Number.isFinite(d.beat)
        ? (d.beat - 2 * Math.floor(d.beat / 2)) * spb
        : (ev.evens > 0 ? ev.clock - ev.evenAt : 0);
      act.loopStart = ev.size ? Math.max(newestClock() - since - 2 * spb, oldestClock()) : 0;
    } else {
      act.top = kind === 'rise' ? 36 + 20 * r() : 80 + 40 * r();
      // a room has a ceiling
      if (kind === 'rise' && input.terrain?.place && input.terrain.tube) act.top = Math.min(act.top, input.terrain.tube.b);
    }
  }

  let terrain = null;
  /** The least height at (x, z): GROUND_CLEAR over the land, never under 0; -Infinity without land. */
  const floorAt = (x, z) => (terrain ? Math.max(terrain.height(x, z), 0) + GROUND_CLEAR : -Infinity);

  const spot = { x: 0, z: 0 };
  /** The place `th` round the pivot from where the bullet began, `near` of the way to it. */
  function round(th, near) {
    const dx = (start[0] - act.pivotX) * (1 - near);
    const dz = (start[2] - act.pivotZ) * (1 - near);
    const cs = Math.cos(th);
    const sn = Math.sin(th);
    spot.x = act.pivotX + dx * cs - dz * sn;
    spot.z = act.pivotZ + dx * sn + dz * cs;
    return spot;
  }

  /** Whether a drawn place has room for the camera there, at the height the bullet began at. */
  function free(x, z) {
    if (terrain.blocked?.(x, start[1], z) || start[1] < floorAt(x, z)) return false;
    const hold = terrain.tube?.holdX;
    return !(hold > 0) || Math.abs(x - (terrain.flightX?.(z) ?? start[0])) <= hold;
  }

  /** The widest swing (radians) to `side` (1 or -1) with room all the way out and home, seen `wide` (the picture's width by its height). */
  function roomFor(side, wide) {
    const half = Math.atan(Math.tan(start[6] * Math.PI / 360) * wide) * 180 / Math.PI;
    for (let deg = Math.min(PLACE_SWING_DEG, PLACE_EDGE_DEG - half); deg > 0; deg -= PLACE_SWING_STEP) {
      const most = deg * Math.PI / 180;
      let fits = true;
      for (let i = 1; fits && i < 12; i++) {
        const w = Math.sin(Math.PI * i / 12);
        const at = round(side * most * w, PLACE_CLOSER * w);
        fits = free(at.x, at.z);
      }
      if (fits) return most;
    }
    return 0;
  }

  function swing(V) {
    const e = smooth(V.moment.age / Math.max(V.moment.dur, 1e-3));
    const w = Math.sin(2 * Math.PI * e);
    const at = act.place
      ? round(act.dir * (w > 0 ? act.first : act.second) * w, PLACE_CLOSER * Math.abs(w) * (V.moment.k ?? 1))
      : round(act.dir * act.swing * e, 0);
    cam.x = at.x;
    cam.z = at.z;
    cam.y = Math.max(start[1], floorAt(cam.x, cam.z));
    cam.lookX = act.pivotX;
    cam.lookY = Number.isFinite(act.pivotY) ? act.pivotY : start[4];
    cam.lookZ = act.pivotZ;
    anchor(start);
    out.t = start[9];
    u.time = start[10];
    u.gt = start[11];
    out.dt = 0;
  }

  function climb(V, input, calmF) {
    const e = smooth(V.moment.age / Math.max(V.moment.dur * 0.4, 1e-3));
    const c = input.cam;
    const h = c.y + (act.top - start[1]) * calmF * e;
    cam.y = h;
    cam.lookX = c.lookX + (c.x - c.lookX) * e;
    cam.lookY = c.lookY * (1 - e);
    cam.lookZ = c.lookZ + (c.z - 4 - c.lookZ) * e;
  }

  /** The rise: the camera climbs `act.top` units over the first `RISE_UP` of the moment, the view tipping down onto the land
   * ahead and the lens opening, and comes back over a bar. Over a drawn place it looks as far ahead as it is high (its lower edge
   * stays ahead of the camera: behind it nothing is made); in a place of `RISE_LOOKS` it stops short below what hangs over the way. */
  function rise(V, input, calmF) {
    const c = input.cam;
    // (looked at once, as it begins: the way up is one soft curve, whatever hangs over it)
    if (act.clear !== act.top) {
      for (let up = 0; RISE_LOOKS.includes(terrain?.place) && terrain.blocked && up < act.top + RISE_UNDER; up += RISE_UNDER) {
        if (terrain.blocked(c.x, c.y + up, c.z)) act.top = Math.max(0, up - 2 * RISE_UNDER);
      }
      act.clear = act.top;
    }
    const dur = Math.max(V.moment.dur, 1e-3);
    const bpm = input.director?.bpm > 30 ? input.director.bpm : ev.bpm;
    const back = Math.min(dur * 0.5, Math.min(Math.max(240 / bpm, RISE_BACK[0]), RISE_BACK[1]));
    const e = smooth(V.moment.age / (dur * RISE_UP)) * (1 - smooth((V.moment.age - (dur - back)) / back));
    const ahead = terrain?.place ? Math.max(20, act.top + c.y) : 20;
    cam.y = c.y + act.top * calmF * e;
    cam.lookY = c.lookY * (1 - e * calmF);
    cam.lookZ = c.lookZ + (c.z - ahead - c.lookZ) * e * calmF;
    cam.fov = c.fov + RISE_FOV * calmF * e;
  }

  /** The crash: a push onto the centre record's place (`subjects.hero`), by the hit's strength `k`. */
  function crash(V, input) {
    const hero = input.subjects?.hero;
    if (!hero || !(hero.hs > 0.05) || (MOUTH.planted && !MOUTH.entered && V.journey?.kind === 'approach' && !V.journey.reverse)) return; // no push while the camera is steered into the cave mouth (the push would end in the rock)
    const p = V.hit.dur > 0 ? V.hit.age / V.hit.dur : 1;
    const e = Math.min(smooth(p / CRASH_IN), smooth((1 - p) / CRASH_OUT)) * (V.hit.k ?? 1);
    if (!(e > 0)) return;
    const dx = hero.x - cam.x;
    const dy = hero.y - cam.y;
    const dz = hero.z - cam.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 1e-3) return;
    const step = Math.min(dist * CRASH_PUSH * e, Math.max(0, dist - CRASH_NEAR)) / dist;
    cam.x += dx * step; cam.y += dy * step; cam.z += dz * step;
    cam.lookX += (hero.x - cam.lookX) * e;
    cam.lookY += (hero.y - cam.lookY) * e;
    cam.lookZ += (hero.z - cam.lookZ) * e;
    const lift = floorAt(cam.x, cam.z) - cam.y;
    if (lift > 0) cam.y += lift;
    cam.fov = Math.max(cam.fov - CRASH_FOV * e, 14);
  }

  /** The warps' camera on the live pose: `p` rises to 1 at the switch and falls away after it. */
  function warp(W, calmF) {
    if (W.kind !== act.wKind || W.seed !== act.wSeed || W.age + 1e-9 < act.wAge) {
      const seed = Number.isFinite(W.seed) ? W.seed : 0;
      const f = seed * 0.37;
      act.side = Math.cos((f - Math.floor(f)) * 2 * Math.PI) >= 0 ? 1 : -1;
      act.wKind = W.kind; act.wSeed = W.seed;
    }
    act.wAge = W.age;
    const sw = W.switchAt > 0 ? W.switchAt : W.dur * 0.5;
    const p = W.kind === 'streaks' ? streakPeak(W.age, W.dur, sw)
      : W.age < sw ? (W.age / sw) * (W.age / sw) : Math.exp(-(W.age - sw) * 6);
    if (W.kind === 'streaks') {
      cam.fov += PUNCH_FOV * calmF * p;
    } else if (W.kind === 'portal') {
      const fx = cam.lookX - cam.x;
      const fy = cam.lookY - cam.y;
      const fz = cam.lookZ - cam.z;
      const len = Math.hypot(fx, fy, fz) || 1;
      const d = (DOLLY * calmF * p) / len;
      cam.x += fx * d; cam.y += fy * d; cam.z += fz * d;
      cam.lookX += fx * d; cam.lookY += fy * d; cam.lookZ += fz * d;
      const lift = floorAt(cam.x, cam.z) - cam.y;
      if (lift > 0) { cam.y += lift; cam.lookY += lift; }
    } else if (W.kind === 'fold') {
      const after = Math.max(W.dur - sw, 1e-3);
      const bump = W.age < sw ? Math.sin((Math.PI / 2) * (W.age / sw)) : Math.cos((Math.PI / 2) * clamp01((W.age - sw) / after));
      cam.roll += act.side * FOLD_ROLL * calmF * bump;
    }
  }

  return {
    cam,
    u,
    ring,
    get size() { return ev.size; },
    step(dt, input) {
      copy(input.cam, cam);
      copy(input.u, u);
      out.t = input.t;
      out.dt = dt;
      terrain = input.terrain ?? null;
      const V = input.V;
      const live = V && V.level > 0;
      const kind = live ? V.moment.kind : null;
      const rewinding = act.kind === 'rewind' && kind === 'rewind';
      // a rewind's cut: the ring it replayed is spent
      if (act.kind === 'rewind' && !rewinding) empty();
      ev.clock += dt;
      ev.acc += dt;
      const gap = dt > GAP_S || input.gapS > GAP_S;
      if (gap) {
        empty();
        act.kind = isCamera(kind) ? kind : null;
        act.pass = true;
        act.lastAge = live ? V.moment.age : 0;
      }
      let half = false;
      const events = input.events;
      if (events) {
        const d = input.director;
        for (let i = 0; i < events.length; i++) {
          const e = events[i];
          if (e.type === 'reseed') {
            empty();
            act.pass = true;
          } else if (e.type === 'beat') {
            if (e.bpm > 0) ev.bpm = e.bpm;
            const even = d && Number.isFinite(d.beat) ? Math.round(d.beat) % 2 === 0 : e.beat % 2 === 0;
            if (even) {
              ev.evenAt = ev.clock; ev.evens++;
              half = true;
            }
          }
        }
      }
      // the live camera is recorded at 30 a second, except while a rewind replays the ring
      if (ev.acc >= 1 / RING_HZ - 1e-6) {
        ev.acc -= 1 / RING_HZ;
        if (ev.acc > 1 / RING_HZ) ev.acc = 0;
        if (!rewinding || act.pass) record(input.cam, input.u, input.t);
      }
      if (!live) {
        act.kind = null;
        return out;
      }
      const calmF = V.moment.k ?? 1;
      // the blur reads the rig's whip and race: a camera moment that holds the pose has no turn or streaks of its own
      if (isCamera(kind)) { u.whip = 0; u.race = 0; }
      if (!isCamera(kind)) {
        act.kind = null;
        if (V.hit.kind === 'crash') crash(V, input);
        if (V.warp.kind) warp(V.warp, V.warp.k ?? 1);
        return out;
      }
      if (!gap && (kind !== act.kind || V.moment.age + 1e-9 < act.lastAge)) begin(V, input, calmF, kind);
      act.lastAge = V.moment.age;
      if (act.pass) return out;
      if (kind === 'bullet') {
        swing(V);
      } else if (kind === 'planet') {
        climb(V, input, calmF);
      } else if (kind === 'rise') {
        rise(V, input, calmF);
      } else if (ev.size > 0) {
        if (kind === 'rewind') {
          act.rp = Math.max(act.rp - act.speed * dt, oldestClock());
        } else if (half) {
          act.rp = act.loopStart;
        } else {
          act.rp = Math.min(act.rp + dt, newestClock());
        }
        out.dt = 0;
        sampleAt(act.rp);
        play(true);
      }
      if (V.hit.kind === 'crash') crash(V, input); // a crash lands on the moment's pose too
      return out;
    },
  };
}
