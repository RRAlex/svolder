/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The objects layer's flyers group: the drone show, fireflies, manta rays, paper planes and hot-air balloons (task
// 3.3; the birds are the `flock` kind, redrawn there).
// Kinds listed in `KINDS` are known to the plan (their names parse as `?vg-debug=obj:<name>` and a forced one
// starts) but are not picked by the music until they are in `READY`: a kind that draws nothing is never started
// on its own. The module's contract (objects.js builds and steps every group the same way):
//
//   KINDS                 the group's kinds that this module draws, names in objects-plan.js's CATEGORIES
//   READY                 the kinds of `KINDS` that draw something now
//   TAKES                 the plan's old kinds (flock, bike, tower, comet, planet, blackhole ...) this module draws
//                         itself through `out.put` and `out.moment(kind)`: the plan then writes nothing for them
//   TRAITS                `{ life, size, sky, moving }` for the plan: a kind's life in seconds, its size
//                         factor, the depth of a kind in the sky (it follows the camera) and the kinds that
//                         move across the world on their own
//   createFlyers()  `{ kinds, build(ctx), update(frame, out) }`: `build` makes what the module draws (it may
//                         return a three object for the group) once for a mount; `update` runs after the plan's step
//                         each frame and writes into the plan's tables through `out` (`out.put.light / puff /
//                         body / glyph`, `out.moment(kind)` the piece of a kind (`on`, `born`, `life`, `x`, `y`,
//                         `z`, `size`, `side`, `k`), `out.vis(kind)` its fade and reach 0 to 1, `out.react`
//                         `{ pulse, loud }`, `out.t`, `out.cam`, `out.qs` the budget's share of the count)

import { hx } from '../marks-plan.js';

export const KINDS = Object.freeze(['drones', 'fireflies', 'mantas', 'paperplanes', 'balloons']);
export const READY = Object.freeze(['drones', 'fireflies', 'mantas', 'paperplanes', 'balloons']);
/** The flock is the plan's old kind: its birds are drawn here, with flapping wings. */
export const TAKES = Object.freeze(['flock']);
export const TRAITS = Object.freeze({
  life: Object.freeze({ drones: 28, fireflies: 26, mantas: 26, paperplanes: 20, balloons: 30 }),
  size: Object.freeze({
    drones: 2, fireflies: 1.6, mantas: 1.8, paperplanes: 1.8, balloons: 2,
  }),
  sky: Object.freeze({ drones: 150 }),
  moving: Object.freeze(['paperplanes']),
});

const TAU = Math.PI * 2;
const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const mixn = (a, b, w) => a + (b - a) * w;

// ---- the drone show: the shapes a drone takes (unit coordinates, x right and y up, z toward the camera)

/** The digits the show writes on a beat: five columns by seven rows, a row of five characters each. */
const DIGITS = Object.freeze([
  '01110 10001 10011 10101 11001 10001 01110', '00100 01100 00100 00100 00100 00100 01110',
  '01110 10001 00001 00110 01000 10000 11111', '11110 00001 00001 01110 00001 00001 11110',
  '00010 00110 01010 10010 11111 00010 00010', '11111 10000 11110 00001 00001 10001 01110',
  '00110 01000 10000 11110 10001 10001 01110', '11111 00001 00010 00100 01000 01000 01000',
  '01110 10001 10001 01110 10001 10001 01110', '01110 10001 10001 01111 00001 00010 01100',
].map((s) => {
  const pts = [];
  s.split(' ').forEach((row, y) => {
    for (let x = 0; x < 5; x++) if (row[x] === '1') pts.push((x - 2) * 0.34, (3 - y) * 0.3);
  });
  return Float64Array.from(pts);
}));

/** How many shapes there are, and the shape of the one holding the digit. */
export const SHAPES = 7;
const GLYPH_SHAPE = 6;
/** The scattered band the swarm flies in from (not a shape the show picks). */
const SCATTER = 7;
/** The chance a change of shape is the digit, the beats it is held (a bar), the swarm's scale (units), the height of its
 * centre over the camera as a share of its distance, and a drone's light (size). */
export const DIGIT_CHANCE = 0.12;
export const HOLD_DIGIT = 4;
const SIZE = 11;
const LIFT = 0.17;
const DRONE_LIGHT = 1.5;

/** The beats the show holds `shape` for when it takes it at `beat`: a bar for the digit, else four to eight (ten to fourteen at Calm). */
export const holdBeats = (shape, k, beat, calm) => (shape === GLYPH_SHAPE ? HOLD_DIGIT
  : 4 + Math.floor(hx(k, beat + 9, 33) * 5) + (calm ? 6 : 0));

/** The shape after `cur` (-1 at the start) at beat `beat` of the show `k`: another shape, never the one it holds, the digit
 * only now and then (and never first, never twice running). Pure and seeded. */
export function pickShape(k, beat, cur) {
  if (cur >= 0 && cur !== GLYPH_SHAPE && hx(k, beat + 11, 34) < DIGIT_CHANCE) return GLYPH_SHAPE;
  const held = cur >= 0 && cur < GLYPH_SHAPE;
  const next = Math.floor(hx(k, beat + 7, 32) * (GLYPH_SHAPE - (held ? 1 : 0)));
  return held && next >= cur ? next + 1 : next;
}
const target = { x: 0, y: 0, z: 0 };
/** The shape's point for a check (the reused `target`). */
export const droneShape = (shape, i, n, a, digit) => { shapeAt(shape, i, n, a, digit); return target; };

/** Where drone `i` of `n` sits in `shape` at time `a` (written into `target`; `digit` for the glyph). */
function shapeAt(shape, i, n, a, digit, k = 1) {
  const f = i / n;
  if (shape === SCATTER) {
    // the launch band: wide and low, a different place for each drone
    target.x = (hx(k, i, 8) * 2 - 1) * 3;
    target.y = -0.9 - hx(k, i, 9) * 0.5;
    target.z = (hx(k, i, 10) - 0.5) * 2;
    return;
  }
  switch (shape) {
    case 0: {
      // two rings, the inner one turning against the outer
      const inner = i % 2;
      const ang = f * TAU * 2 + (inner ? -a : a) * 0.4;
      const r = inner ? 0.5 : 1;
      target.x = Math.cos(ang) * r;
      target.y = Math.sin(ang) * r;
      target.z = 0;
      break;
    }
    case 1: {
      // a five-pointed star's outline
      const per = n / 5;
      const e = Math.floor(i / per);
      const w = (i - e * per) / per;
      const a0 = ((e * 2) % 5) * (TAU / 5) + Math.PI / 2;
      const a1 = (((e + 1) * 2) % 5) * (TAU / 5) + Math.PI / 2;
      target.x = mixn(Math.cos(a0), Math.cos(a1), w);
      target.y = mixn(Math.sin(a0), Math.sin(a1), w);
      target.z = 0;
      break;
    }
    case 2: {
      // a heart
      const ang = f * TAU;
      const s = Math.sin(ang);
      target.x = 16 * s * s * s / 17;
      target.y = (13 * Math.cos(ang) - 5 * Math.cos(2 * ang) - 2 * Math.cos(3 * ang) - Math.cos(4 * ang)) / 17;
      target.z = 0;
      break;
    }
    case 3: {
      // a wave: a band of drones in a sine
      const x = f * 2 - 1;
      target.x = x * 1.15;
      target.y = Math.sin(x * 5 + a * 1.4) * 0.35 + ((i % 3) - 1) * 0.16;
      target.z = 0;
      break;
    }
    case 4: {
      // a turning sphere
      const c = 1 - 2 * ((i + 0.5) / n);
      const r = Math.sqrt(1 - c * c);
      const ang = i * 2.39996 + a * 0.5;
      target.x = r * Math.cos(ang);
      target.y = c;
      target.z = r * Math.sin(ang);
      break;
    }
    case 5: {
      // a spiral
      const ang = f * TAU * 2.5 + a * 0.3;
      const r = 0.15 + f * 0.85;
      target.x = Math.cos(ang) * r;
      target.y = Math.sin(ang) * r;
      target.z = 0;
      break;
    }
    default: {
      // the digit: a drone to a lit pixel, the rest doubled up
      const px = DIGITS[digit];
      const j = (i % (px.length / 2)) * 2;
      target.x = px[j] * 1.5;
      target.y = px[j + 1] * 1.5;
      target.z = 0;
    }
  }
}

/** A drone's steady light in Still and reduced motion. */
const STILL_LIT = 0.6;

/** The birds of the flock: a V, so many wings. */
const WING_LIGHTS = 3;
/** A balloon's gores in turn: the palette's two colours and a white stripe. */
const GORE_HUES = Object.freeze([0.05, 0.9, 1.5]);

/** The group's drawing for one mount. */
export const createFlyers = () => {
  // the show's state (reset when a drone show starts): the shape held, the one before, the digit written,
  // when it changed, and the beat it changes at (seeded, so it is never a fixed bar count)
  const show = {
    born: -1, cur: 0, prev: 0, digit: 1, prevDigit: 1, at: 0, due: 0, depth: 150, side: 0,
  };

  function drones(m, a, vis, out, calm, frame) {
    const cam = out.cam;
    if (show.born !== m.born) {
      show.born = m.born;
      show.cur = pickShape(m.k, 0, -1);
      // the swarm flies in from a scattered band to the first shape
      show.prev = SCATTER;
      show.digit = 1;
      show.prevDigit = 1;
      show.at = a;
      show.due = 0;
      // where it hangs: ahead of the camera (the plan keeps a sky kind at its depth) and to one side as it started, kept there
      // (a sky fixture, like the moon)
      show.depth = TRAITS.sky.drones;
      show.side = cam ? m.x - cam.x : 0;
    }
    // the shape changes on the beat events, at a seeded count of beats; with none (silence, a pause, a mute) or in
    // Still it is held
    const ev = frame.events;
    if ((frame.u?.light ?? 1) > 0 && ev) {
      for (let i = 0; i < ev.length; i++) {
        const e = ev[i];
        if (e.type !== 'beat') continue;
        if (show.due === 0) show.due = e.beat + 4;
        if (e.beat >= show.due) change(m, a, e.beat, calm);
      }
    }
    const r = out.react;
    const n = out.cnt(44, 16);
    const rate = calm ? 0.5 : 1;
    const yaw = Math.sin(a * 0.15) * 0.45;
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    const S = SIZE * (1 + 0.04 * r.pulse);
    const since = a - show.at;
    // the swarm hangs well above the horizon: the camera's height plus a share of its distance, so its lowest drone is
    // never near the ground whatever the land is
    const cx = (cam ? cam.x : m.x) + show.side;
    const cz = (cam ? cam.z : m.z + 150) - show.depth;
    const top = (cam ? cam.y : m.y) + show.depth * LIFT + SIZE * 1.3;
    for (let i = 0; i < n; i++) {
      const w = smooth(0, show.prev === SCATTER ? 2.4 : 1.6, since * rate - 0.7 * hx(m.k, i, 3));
      let x = 0;
      let y = 0;
      let z = 0;
      shapeAt(show.prev, i, n, a * rate, show.prevDigit, m.k);
      if (w < 1) {
        x = target.x * (1 - w);
        y = target.y * (1 - w);
        z = target.z * (1 - w);
      }
      shapeAt(show.cur, i, n, a * rate, show.digit, m.k);
      x += target.x * w;
      y += target.y * w;
      z += target.z * w;
      // a drone in flight between shapes swings out a little; one in place hovers
      const arc = Math.sin(Math.PI * w) * 0.15 * (hx(m.k, i, 4) - 0.5);
      const hover = 0.05 * Math.sin(a * 1.1 + i * 1.7);
      const px = (x + arc + hover) * S;
      const py = (y + 0.04 * Math.sin(a * 1.3 + i)) * S;
      const wx = cx + px * cy + z * S * sy;
      const wy = top + py;
      const wz = cz - px * sy + z * S * cy;
      // each drone's own light blinks (a sharp pulse of its own period); the ones in flight burn steady and white
      // (in Still, light 0, the lights hold a steady brightness and there is no wake; Calm blinks at half the rate)
      const still = (frame.u?.light ?? 1) <= 0;
      const flying = w > 0.02 && w < 0.98;
      const period = 0.9 + 1.5 * hx(m.k, i, 6);
      const blink = Math.max(0, Math.sin(a * rate * TAU / period + i * 2.3)) ** 3;
      const lit = still ? STILL_LIT : (flying ? 0.95 : 0.22 + 0.78 * blink);
      const hue = flying ? 1.7 : (i % 5 === 0 ? 1.45 : (i % 2) * 0.9 + 0.05 * (i % 3));
      out.put.light(wx, wy, wz, hue, DRONE_LIGHT, vis * Math.min(1, lit + 0.25 * r.pulse));
      // the swarm's wake: a dimmer light behind one that is flying
      if (flying && !still) {
        out.put.light(wx, wy - 0.5, wz, hue, DRONE_LIGHT * 0.6, vis * 0.35);
      }
    }
  }

  function change(m, a, beat, calm) {
    show.prev = show.cur;
    show.prevDigit = show.digit;
    show.cur = pickShape(m.k, beat, show.cur);
    show.digit = Math.max(0, beat) % 10;
    show.at = a;
    show.due = beat + holdBeats(show.cur, m.k, beat, calm);
  }

  function birds(m, a0, vis, out, calm) {
    const r = out.react;
    const a = calm ? a0 * 0.5 : a0;
    const cx = m.x + 22 * Math.sin(a * 0.27 + m.ph);
    const cy = m.y + 5 * Math.sin(a * 0.4);
    const cz = m.z + 18 * Math.cos(a * 0.23);
    // the heading of the circling path
    const vx = 22 * 0.27 * Math.cos(a * 0.27 + m.ph);
    const vz = -18 * 0.23 * Math.sin(a * 0.23);
    const hl = Math.hypot(vx, vz) || 1;
    const hxn = vx / hl;
    const hzn = vz / hl;
    // the wings spread across the heading
    const lx = -hzn;
    const lz = hxn;
    const n = out.cnt(12, 5);
    for (let i = 0; i < n; i++) {
      // a V: the lead at the front, the rest in pairs behind it
      const row = (i + 1) >> 1;
      const side = i === 0 ? 0 : (i & 1 ? 1 : -1);
      const jit = hx(m.k, i, 1) - 0.5;
      const bx = cx + lx * side * row * 6.4 - hxn * row * 5.6 + jit * 2.4;
      const bz = cz + lz * side * row * 6.4 - hzn * row * 5.6 + jit * 2.4;
      const by = cy + Math.sin(a * 0.9 + i * 0.8) * 1.4 - row * 0.4;
      const ph = a * (5.5 + 1.5 * hx(m.k, i, 3)) + i * 1.9;
      const flap = Math.sin(ph) + 0.25 * Math.sin(2 * ph);
      const lit = vis * 0.9 * (0.75 + 0.35 * r.pulse);
      out.put.light(bx, by, bz, 1, 1.6, lit);
      out.put.light(bx + hxn * 1.4, by + 0.1, bz + hzn * 1.4, 1, 1.0, lit * 0.8);
      for (let s = -1; s <= 1; s += 2) {
        for (let w = 1; w <= WING_LIGHTS; w++) {
          // a wing bends: the tip lags the root in the stroke and sweeps back
          const lag = Math.sin(ph - w * 0.55) + 0.25 * Math.sin(2 * (ph - w * 0.55));
          const sp = w * 1.24;
          out.put.light(bx + lx * s * sp - hxn * w * w * 0.14, by + lag * w * 0.64 + (w === 1 ? flap * 0.2 : 0),
            bz + lz * s * sp - hzn * w * w * 0.14, 1, 1.15 - w * 0.12, lit * (1 - 0.15 * w));
        }
      }
    }
  }

  function fireflies(m, a, vis, out, calm) {
    const r = out.react;
    const n = out.cnt(40, 12);
    const slow = calm ? 0.6 : 1;
    for (let i = 0; i < n; i++) {
      const ph = hx(m.k, i, 1) * TAU;
      const x = m.x + (hx(m.k, i, 2) - 0.5) * 50 + Math.sin(a * 0.31 * slow + ph) * 3.5;
      const y = m.y + 0.8 + hx(m.k, i, 3) * 14 + Math.sin(a * 0.5 * slow + ph * 2) * 1.6;
      const z = m.z + (hx(m.k, i, 4) - 0.5) * 36 + Math.cos(a * 0.27 * slow + ph) * 3;
      // each blinks on its own period
      const blink = Math.max(0, Math.sin(a * (0.7 + 1.1 * hx(m.k, i, 5)) * slow + ph)) ** 3;
      const lit = blink * (0.85 + (i % 3 === 0 ? 0.4 * r.pulse : 0.15));
      out.put.light(x, y, z, 4.75, 2.8, vis * lit);
      out.put.light(x, y, z, 4.95, 1.1, vis * lit * 0.85);
    }
  }

  function mantas(m, a, vis, out, calm) {
    const r = out.react;
    const count = out.qs > 0.6 ? 2 : 1;
    const beat = (calm ? 0.55 : 0.8) + 0.4 * r.loud;
    for (let j = 0; j < count; j++) {
      const k = m.k + j * 17;
      const dir = (j ? -1 : 1) * m.side;
      // a long slow glide that turns, so it is never a straight crossing
      const px = m.x + Math.sin(a * 0.11 + j * 2) * 18;
      const py = m.y + 11 + j * 5 + Math.sin(a * 0.3 + j) * 1.6;
      const pz = m.z + j * 14 + Math.cos(a * 0.09 + j) * 8;
      const hxn = dir * Math.cos(a * 0.11 + j * 2 + 0.4);
      const hzn = -0.35 + 0.2 * Math.sin(a * 0.2 + j);
      const hl = Math.hypot(hxn, hzn);
      const fx = hxn / hl;
      const fz = hzn / hl;
      const lx = -fz;
      const lz = fx;
      const body = 1 + 0.06 * r.pulse;
      // the spine: nose, back, base of the tail, the tail's tip
      out.put.light(px + fx * 4.8, py, pz + fz * 4.8, 0.25, 1.8 * body, vis * 0.9);
      out.put.light(px + fx * 1.6, py + 0.3, pz + fz * 1.6, 0.2, 2.8 * body, vis * 0.85);
      out.put.light(px - fx * 2.6, py, pz - fz * 2.6, 0.25, 2, vis * 0.7);
      for (let t = 1; t <= 4; t++) {
        out.put.light(px - fx * (4.4 + t * 2.4), py + Math.sin(a * 1.6 - t) * 0.4 * t, pz - fz * (4.4 + t * 2.4), 0.3,
          1 * (1 - t * 0.15), vis * (0.6 - t * 0.1));
      }
      // the wings: a front edge and a trailing edge, the flap travelling out to the tips
      for (let s = -1; s <= 1; s += 2) {
        for (let w = 1; w <= 5; w++) {
          const flap = Math.sin(a * beat * 1.7 - w * 0.6 + k) * 0.64 * w;
          const out1 = w * 2.1;
          const back = w * w * 0.22;
          out.put.light(px + lx * s * out1 + fx * (2.8 - back), py + flap, pz + lz * s * out1 + fz * (2.8 - back),
            0.25, 1.2, vis * (0.8 - w * 0.07));
          out.put.light(px + lx * s * out1 * 0.92 - fx * (1.2 + back), py + flap * 0.9 - 0.1,
            pz + lz * s * out1 * 0.92 - fz * (1.2 + back), 0.5, 1, vis * (0.55 - w * 0.06));
        }
      }
    }
  }

  function paperplanes(m, a, vis, out, calm) {
    const r = out.react;
    const speed = calm ? 0.6 : 1;
    // the planes cross from the bank toward the river and away from the camera
    const dxn = -m.side * 0.82;
    const dzn = -0.57;
    const lx = -dzn;
    const lz = dxn;
    for (let j = 0; j < 3; j++) {
      const k = m.k + j * 19;
      const t = a * speed + j * 1.6;
      const bank = Math.sin(t * 0.7 + j) * 0.55;
      const cb = Math.cos(bank);
      const sb = Math.sin(bank);
      const px = m.x - dxn * 26 + dxn * t * 4.4 + lx * (j - 1) * 9;
      const py = m.y + 18 + j * 4 + Math.sin(t * 0.55 + hx(k, 1, 1) * 6) * 2.3;
      const pz = m.z - dzn * 13 + dzn * t * 4.4 + lz * (j - 1) * 9;
      const lit = vis * (0.75 + 0.3 * r.loud);
      // nose, the wings' tips (rolled by the bank), the keel and the tail
      out.put.light(px + dxn * 3.8, py, pz + dzn * 3.8, 1.1, 1.0, lit);
      for (let s = -1; s <= 1; s += 2) {
        const tipx = px - dxn * 2.2 + lx * s * 3 * cb;
        const tipz = pz - dzn * 2.2 + lz * s * 3 * cb;
        const tipy = py + 0.7 + s * sb * 3;
        out.put.light(tipx, tipy, tipz, 1, 0.9, lit);
        for (let e = 1; e <= 3; e++) {
          const f = e / 4;
          out.put.light(mixn(px + dxn * 3.8, tipx, f), mixn(py, tipy, f), mixn(pz + dzn * 3.8, tipz, f), 1, 0.6, lit * 0.8);
        }
        out.put.light(mixn(tipx, px - dxn * 2.4, 0.5), mixn(tipy, py - 0.9, 0.5), mixn(tipz, pz - dzn * 2.4, 0.5), 1, 0.56, lit * 0.6);
      }
      out.put.light(px - dxn * 2, py - 0.9, pz - dzn * 2, 0.9, 0.8, lit * 0.8);
      out.put.light(px - dxn * 0.2, py - 0.6, pz - dzn * 0.2, 0.9, 0.6, lit * 0.7);
    }
  }

  function balloons(m, a, vis, out, calm) {
    const r = out.react;
    const count = out.qs > 0.6 ? 2 : 1;
    const seg = out.cnt(8, 6);
    const RINGS = 5;
    for (let j = 0; j < count; j++) {
      const k = m.k + j * 23;
      const R = 4.2 + 0.8 * j;
      const cx = m.x + (j * 24 - 12) + Math.sin(a * 0.12 + j) * 2.5;
      const cy = m.y + 20 + j * 6 + a * (calm ? 0.12 : 0.2) + Math.sin(a * 0.4 + j * 3) * 0.6;
      const cz = m.z + j * 12;
      const lit = vis * 0.85;
      for (let ring = 0; ring < RINGS; ring++) {
        const th = Math.PI * (0.12 + 0.78 * (ring / (RINGS - 1)));
        const rr = Math.sin(th) * R;
        const y = cy - Math.cos(th) * R * 1.15;
        for (let sgi = 0; sgi < seg; sgi++) {
          const ang = (sgi / seg) * TAU + a * 0.05 + hx(k, 1, 1) * TAU;
          // coloured gores: the palette's two colours and a white stripe in turn
          const hue = GORE_HUES[(sgi + j) % 3];
          out.put.light(cx + Math.cos(ang) * rr, y, cz + Math.sin(ang) * rr, hue, 1.3, lit * (0.7 + 0.3 * Math.cos(ang - 0.9)));
        }
      }
      // the basket under its ropes, and the burner's flare on the beat
      const by = cy - R * 1.9 - 2.4;
      out.put.light(cx, by, cz, 4.1, 0.9, lit * 0.8);
      for (let p = 1; p <= 3; p++) {
        out.put.light(cx + (p % 2 ? 0.5 : -0.5) * p * 0.3, mixn(by, cy - R * 1.2, p / 4), cz, 0.5, 0.3, lit * 0.5);
      }
      out.put.light(cx, cy - R * 1.3, cz, 4.55, 2.4 + 2 * r.pulse, vis * (0.25 + 0.55 * r.pulse));
    }
  }

  return {
    kinds: KINDS,
    build() { return null; },
    update(frame, out) {
      const calm = (frame.u?.calm ?? 0) > 0.5;
      const f = out.vis('flock');
      if (f > 0.001) {
        out.size('flock');
        birds(out.moment('flock'), out.t - out.moment('flock').born, f, out, calm);
        out.size(null);
      }
      for (const kind of KINDS) {
        const vis = out.vis(kind);
        if (vis <= 0.001) continue;
        const m = out.moment(kind);
        const a = out.t - m.born;
        out.size(kind);
        if (kind === 'drones') drones(m, a, vis, out, calm, frame);
        else if (kind === 'fireflies') fireflies(m, a, vis, out, calm);
        else if (kind === 'mantas') mantas(m, a, vis, out, calm);
        else if (kind === 'paperplanes') paperplanes(m, a, vis, out, calm);
        else balloons(m, a, vis, out, calm);
        out.size(null);
      }
    },
  };
};
