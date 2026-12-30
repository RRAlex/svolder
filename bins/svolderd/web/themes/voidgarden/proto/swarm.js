/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// A swarm that is one body: the fish of the sea (./sea-play.js), the seeds of the garden (./garden-play.js). Every one of them has a place in each
// figure, a pure function of its number and of the play's clocks, so time that is held or runs back takes the swarm along. No three, no DOM.
//
// Places are told in the flight's own room: `x` across from its line, `y` up from it, `ahead` of the camera, units.
//
//   createSwarm({ count, seed, least, figures })   `least` how near to the camera one may come; `figures` more of a place's own, as those below
//     step(weights, q)   `weights` `{ name: how much }`, their sum is what is shown. `q`, all of it read, none kept:
//       t        the swarm's own clock, seconds of flow          age     seconds since the drop's hit
//       into     beats since the figure on show was whole        way     -1 or 1, the drop's side
//       at       the ball's middle `[x, y, ahead]`               ball    its radius
//       wide     how much room there is to the sides, 1 all      eye     where the camera is `[x, y]` in the room
//       side, low, high   no place is further across, lower, higher than these
//       z        the camera's place along the way                pace    how fast `t` runs now
//     table      eight numbers for each: `[x, y, -ahead, size]`, `[heading x, y, z, its own number]`, for a texture 2 wide and `count` high
//   FIGURES      ball      a tight ball that turns on itself
//                burst     it goes off from the ball's middle, fast and then slower
//                ring      three rings round the flight, each turning against the next
//                streams   two streams beside the flight that run on ahead and wind
//                wall      a wall across the way that opens in its middle as it comes near
//                spiral    three arms wound round the way like a screw
//                wheel     a wheel of curved arms that turns ahead, its middle open
//                flock     three flocks that sweep from side to side and turn as one

import { hashStr, mulberry } from '../rng.js';
import { clamp, sst as smooth } from '../num.js';

const TAU = Math.PI * 2;
const GOLD = Math.PI * (3 - Math.sqrt(5));
const { sin, cos, sqrt, exp, abs, floor, hypot } = Math;

/** `me` one of the swarm: `i` and `u` its number (`u` 0 to 1), `no` its third of the swarm and `v` where it is in it (0 to 1), `a`, `b`, `c` its own
 * three (0 to 1), `[dx, dy, dz]` its own direction. Each writes `[x, y, ahead, size]`. */
export const FIGURES = Object.freeze({
  ball(me, q, out) {
    // every one goes round an axis of its own, all of them the same way about
    const r = q.ball * (0.5 + 0.5 * sqrt(me.b));
    const turn = me.a * TAU + q.t * (1.1 + 0.5 * me.c);
    const tilt = (me.c - 0.5) * 2.2;
    out[0] = q.at[0] + cos(turn) * cos(tilt) * r;
    out[1] = q.at[1] + (sin(tilt) * 0.9 + 0.12 * sin(turn * 2)) * r;
    out[2] = q.at[2] + sin(turn) * cos(tilt) * r;
    out[3] = 1;
  },
  burst(me, q, out) {
    const go = 1 - exp(-3.1 * q.age);
    // (it stops growing in the end: the next figure is in reach however late the burst came)
    const r = q.ball * (0.5 + 0.5 * sqrt(me.b)) + go * (9 + 17 * me.b) + 1.1 * Math.min(q.age, 8);
    const turn = 0.5 * go * q.way;
    const x = me.dx * cos(turn) - me.dy * sin(turn);
    const y = me.dy * cos(turn) + me.dx * sin(turn);
    out[0] = q.at[0] + x * r * q.wide;
    out[1] = q.at[1] + y * r * 0.8;
    out[2] = q.at[2] + me.dz * r * 0.9;
    out[3] = 1;
  },
  ring(me, q, out) {
    const { no } = me;
    const turn = me.v * TAU + q.t * 0.62 * (no === 1 ? -1 : 1) * q.way;
    const r = (8.8 + 2.2 * (me.b - 0.5) + 0.5 * sin(turn * 5 + q.t * 2)) * (0.72 + 0.28 * q.wide) + no * 0.7;
    out[0] = q.eye[0] * 0.8 + cos(turn) * r;
    out[1] = q.eye[1] * 0.8 + 0.5 + sin(turn) * r * 0.92;
    out[2] = 17 + no * 15 + 1.6 * sin(turn * 2 + q.t) + 3 * (me.c - 0.5);
    out[3] = 1;
  },
  streams(me, q, out) {
    const s = me.i % 2 ? 1 : -1;
    const run = me.i * 0.618034 + q.t * 0.075;
    const far = run - floor(run);
    out[2] = -7 + 88 * far;
    const wave = out[2] * 0.075 - q.t * 0.55;
    const spread = 0.5 + 1.5 * me.b;
    out[0] = q.eye[0] * exp(-far * 2.4) + s * ((8.2 + 2.6 * sin(wave)) * (0.7 + 0.3 * q.wide) + spread * cos(me.a * TAU + wave * 2));
    out[1] = q.eye[1] * exp(-far * 2.4) + 1 + 3.4 * cos(wave * 0.8 + s * 1.1) + spread * sin(me.a * TAU + wave * 2);
    // (they come from behind the flight and are gone far ahead)
    out[3] = smooth(0, 0.05, far) * smooth(1, 0.86, far);
  },
  wall(me, q, out) {
    // rows and columns, every other row half a step on
    const row = floor(me.u * 13);
    const col = ((me.i * 0.618034) % 1) * 2 - 1;
    const x = (col * 21 + (row % 2 ? 0.7 : 0)) * (0.35 + 0.65 * q.wide);
    const y = (row - 6) * 1.9 + 0.7 * (me.b - 0.5);
    const r = hypot(x, y) + 1e-3;
    // what stands where the hole comes is drawn together round it, the outer ones keep their places
    const near = clamp(q.into / 4);
    const hole = 7.4 * smooth(0.05, 0.6, near);
    const open = r < 20 ? (hole + r * (1 - hole / 20)) / r : 1;
    out[0] = q.eye[0] * 0.9 + x * open;
    out[1] = q.eye[1] * 0.9 + 0.6 + y * open;
    out[2] = 35 - 18 * near + 1.3 * sin(r * 0.55 - q.t * 2.6);
    out[3] = 1;
  },
  spiral(me, q, out) {
    const turn = (me.v * 1.9 + me.no / 3) * TAU + q.t * 0.85;
    const r = (7.6 + 6.4 * me.v + 1.9 * (me.b - 0.5)) * (0.72 + 0.28 * q.wide);
    out[0] = q.eye[0] * 0.8 * (1 - me.v) + cos(turn) * r * q.way;
    out[1] = q.eye[1] * 0.8 * (1 - me.v) + 0.5 + sin(turn) * r * 0.9;
    out[2] = 9 + 66 * me.v;
    out[3] = 1;
  },
  wheel(me, q, out) {
    const arm = (me.i % 5) / 5;
    const v = sqrt(me.u);
    const turn = (arm + v * 0.42) * TAU + q.t * 0.5 * q.way + (me.a - 0.5) * 0.34;
    const r = 6.4 + 15 * v * q.wide;
    out[0] = q.eye[0] * 0.6 + cos(turn) * r;
    out[1] = q.eye[1] * 0.6 + 2 + sin(turn) * r * 0.72;
    out[2] = 33 + 9 * sin(turn - q.t * 0.4) * v + 2 * (me.c - 0.5);
    out[3] = 1;
  },
  flock(me, q, out) {
    const { no } = me;
    const p = q.t * 0.42 + no * 2.1;
    // where the flock is, and where it was a little earlier for those at its end
    const late = p - 0.34 * me.a;
    const long = 5.2;
    out[0] = 12.5 * sin(late) * q.way * (0.5 + 0.5 * q.wide) + (me.b - 0.5) * long * 0.9;
    out[1] = 3.4 + 3.6 * sin(late * 1.7 + no) + (me.c - 0.5) * long * (0.45 + 0.25 * sin(p * 2));
    out[2] = 34 + 13 * cos(late * 0.8 + no) + me.dz * long * 0.6;
    out[3] = 1;
  },
});

/** Seconds on, for what is headed for. */
const SOON = 0.06;

export function createSwarm({ count, seed = 0, least = 5, figures = {} }) {
  const all = { ...FIGURES, ...figures };
  const random = mulberry(hashStr(`swarm:${seed}`));
  const swarm = Array.from({ length: count }, (_, i) => {
    const y = 1 - ((i + 0.5) * 2) / count;
    const r = sqrt(1 - y * y);
    const no = floor((i * 3) / count);
    return { i, u: (i + 0.5) / count, no, v: ((i + 0.5) * 3) / count - no, a: random(), b: random(), c: random(), dx: cos(i * GOLD) * r, dy: y, dz: sin(i * GOLD) * r };
  });
  const table = new Float32Array(count * 8);
  const one = [0, 0, 0, 0];
  const now = [0, 0, 0, 0];
  const soon = [0, 0, 0, 0];
  const on = [];
  const place = (me, q, out) => {
    out.fill(0);
    // (one that is not there in a figure that counts is not seen at all: it may be on its way from one end of it to the other)
    let size = 0;
    let there = 1;
    for (const [figure, w] of on) {
      figure(me, q, one);
      for (let k = 0; k < 3; k++) out[k] += w * one[k];
      size += w * one[3];
      there *= 1 - clamp(w * 5) * (1 - clamp(one[3] * 3));
    }
    out[3] = size * there;
    out[0] = q.side * Math.tanh(out[0] / q.side);
    out[1] = Math.max(q.low + 0.6 * exp((out[1] - q.low - 0.6) / 1.5) * (out[1] < q.low + 0.6 ? 1 : 0), Math.min(out[1], q.high));
    // nothing comes near the camera: what would is led round it
    const near = smooth(18, 8, out[2]) * smooth(-14, -5, out[2]);
    if (near > 0) {
      let [x, y] = [out[0] - q.eye[0], out[1] - q.eye[1]];
      let r = hypot(x, y);
      if (r < 0.01) { x = 0.01 * cos(me.a * TAU); y = 0.01 * sin(me.a * TAU); r = 0.01; }
      const to = (r ** 4 + (least * near) ** 4) ** 0.25;
      out[0] = q.eye[0] + (x * to) / r;
      out[1] = q.eye[1] + (y * to) / r;
      // (what would go right through the camera changes sides there: it is not seen while it does)
      out[3] *= 1 - near * (1 - smooth(0.3, 1, r / least));
    }
    return out;
  };
  const later = {};
  const self = { table, count };
  self.step = (weights, q) => {
    on.length = 0;
    for (const name of Object.keys(weights)) if (abs(weights[name]) > 1e-4) on.push([all[name], weights[name]]);
    Object.assign(later, q, { t: q.t + SOON * q.pace, age: q.age + SOON, into: q.into + SOON * 2 });
    for (const me of swarm) {
      place(me, q, now);
      place(me, later, soon);
      const [x, y, z] = [soon[0] - now[0], soon[1] - now[1], now[2] - soon[2]];
      const l = hypot(x, y, z) || 1;
      table.set([now[0], now[1], -now[2], Math.max(now[3], 0), x / l, y / l, l === 1 ? -1 : z / l, me.a], me.i * 8);
    }
    return self;
  };
  return self;
}
