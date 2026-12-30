/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The stair falls' builds as numbers: which one a visit gets and from what in the music, its proportions, and the shape of each as the flight
// and the checks read it. ./stairs.js and ./stairs-bodies.js draw the same shapes on the graphics card.
//
//   steps      giant steps of dark wet stone, water over every edge; the flight climbs them
//   well       a round shaft that goes down ahead of the flight: basins wind round its wall like a stair, the water falls into the deep
//   terraces   wide pools of still, lit water behind thin winding rims, hardly a step from one to the next
//   broken     the stairs in pieces that hang in the air over a deep sea, water falling off the end of each
//
//   planOf(r, forms, mood)       the numbers of a visit; `r` the seed's own
//   shareAt(P, name, z, s)       how much of the form `name` stands at `z` (the change is a front that comes from far ahead to the flight)
//   fieldAt(P, d, z, t)          how many steps down a place is, before it is cut into whole ones; `t` the share of the terraces there
//   groundAt(P, s, x, z)         the height the flight keeps its clearance over
//   pieceAt(P, id)               the piece `id` of the broken stairs
//   inPieces(P, s, x, y, z)      whether a place lies in or near one of them
//   bowl(T)                      the shape of a basin with its rim and the stone it hangs on; `sheet(T)` a fall's

import { hash2, noise } from './noise.js';
import { clamp, lerp, sst } from '../num.js';
import { ALL, geometryOf } from '../shapes.js';
import { sized } from './forms.js';

/** The builds, and what of each measure speaks for one: many loud hits are the falling steps, long bass notes with little on them are a well, a
 * quiet and rather slow song spreads out in still pools, a bright one with many hits breaks the stairs up. */
export const FORMS = Object.freeze({
  steps: { by: { loud: 0.9, dense: 0.7 } },
  well: { by: { hum: 0.7, dense: 0.3 } },
  terraces: { by: { loud: 0.1, tempo: 0.4 } },
  broken: { by: { bright: 0.7, dense: 0.7 } },
});
/** The proportions: `[from, to, measure, reason]`; the measure runs from the first number to the second. */
export const PROPORTIONS = Object.freeze({
  mouth: [20, 24, 'bass', 'a heavy bass opens the well'],
  turn: [11, 15.99, 'tempo', 'a fast song goes round in short steps'],
  pitch: [46, 58, 'loud', 'loud music stretches the well'],
  low: [2.6, 4, 'bass', 'bass makes the terraces deeper'],
  wind: [2.4, 3.6, 'tune', 'a clear tune winds the rims'],
  pieces: [0.45, 1, 'dense', 'many hits, many pieces'],
  spread: [0.75, 1.3, 'bright', 'bright sound lifts the pieces high'],
  heavy: [0.85, 1.35, 'bass', 'bass makes them large'],
});

export const DROP = 12;
export const LONG = 76;
export const RIM = 0.9;
/** How far a fall leans out from its rim to its foot, in the world's units: of a high step, of a terrace. */
export const LEAN = Object.freeze([5.6, 3]);
/** How many steps the land rises to the sides, how far the big and the small bends go, how much of them reaches the flight's own line. */
export const RISE = Object.freeze({ steps: [4.4, 1.15, 0.42, 0.25], terraces: [2.3, 0.62, 0.15, 0.4] });
/** How much higher over the terraces the flight keeps: their rims are seen from above. */
export const OVER = 2.6;
/** The well: the height of its axis, the radius of its wall, half the width of the land that rolls up into it, the clearance to its inner rim, and how high the flight may go in a visit that has it. */
export const WELL = Object.freeze({ axis: 15.5, radius: 38, half: 215, room: 3.2, roof: 26, count: 96, behind: 28 });
/** The broken stairs: one piece in so many units, how many are drawn, how many basins each has at the most, how near the lane the nearest reach,
 * the level of the sea under them. */
export const PIECE = Object.freeze({ step: 27, count: 15, basins: 6, lane: 17, sea: -31, behind: 1 });
/** A stroke's light goes down one step's worth of the well's basins in `well` seconds, and from basin to basin of a piece in `piece`. */
export const RUN = Object.freeze({ well: 0.42, piece: 0.075 });
/** The change of a visit: the front begins so far ahead and ends so far behind the flight, and is so wide. */
export const FRONT = Object.freeze({ comes: 330, past: 44, soft: 26 });
const NOWHERE = 1e6;

export function planOf(r, forms, mood) {
  const P = { off: Math.floor(r() * 400), milk: clamp((mood?.dense ?? 0.5) + 0.3 * (r() - 0.5)), warm: clamp(1 - (mood?.minor ?? 0.5) + 0.3 * (r() - 0.5)), way: r() < 0.5 ? -1 : 1, forms: forms ?? ['steps', 'steps'] };
  sized(PROPORTIONS, mood, r, P);
  P.turn = Math.floor(P.turn);
  return P;
}

/** Where the front stands: what is farther ahead (a smaller `z`) wears the second form. */
export const frontAt = (P, s) => {
  const form = P.forms[0] === P.forms[1] ? 0 : s.form;
  return form <= 0 ? -NOWHERE : form >= 1 ? NOWHERE : (s.ref ?? s.z) + FRONT.past - (FRONT.comes + FRONT.past) * (1 - form);
};
export function shareAt(P, name, z, s) {
  const [a, b] = P.forms;
  if (a === b) return name === a ? 1 : 0;
  if (name !== a && name !== b) return 0;
  const front = frontAt(P, s);
  const w = sst(front + FRONT.soft, front - FRONT.soft, z);
  return name === b ? w : 1 - w;
}

export function fieldAt(P, d, z, t = 0) {
  const a = Math.abs(d);
  const [side, big, small, own] = RISE.steps.map((v, i) => lerp(v, i === 1 || i === 2 ? RISE.terraces[i] * P.wind : RISE.terraces[i], t));
  const bend = big * (noise(d * 0.021 + P.off, z * 0.021) - 0.5) + small * (noise(d * 0.063 + P.off, z * 0.063 + 7) - 0.5);
  return z / LONG - side * sst(12, 125, a) + bend * sst(0, 26, a) + own * bend;
}
/** The part of a step its fall takes, at a place where the field climbs `slope` a unit. */
const partOf = (slope, t) => Math.min(Math.max(lerp(LEAN[0], LEAN[1], t) * slope, 0.05), 0.42);
/** How high a step is. */
export const highOf = (P, t) => lerp(DROP, P.low, t);

/** The steps and the terraces under a place. */
function stepsAt(P, s, d, z, t) {
  const n = fieldAt(P, d, z, t);
  const i = Math.floor(n);
  // the pool, the rim before the edge and the drop after it
  const w = partOf(Math.hypot(fieldAt(P, d + 1.5, z, t) - n, fieldAt(P, d, z + 1.5, t) - n) / 1.5, t);
  return (s.z / LONG - 0.6 - i - sst(1 - w, 1, n - i)) * highOf(P, t) + RIM * 1.6 + OVER * t;
}
/** The well's inner side under a place `d` beside the axis. */
const wellAt = (P, d) => { const r = P.mouth - WELL.room; return Math.abs(d) < r - 0.5 ? WELL.axis - Math.sqrt(r * r - d * d) : WELL.axis + 40; };

export function groundAt(P, s, x, z) {
  const d = x - P.line(z);
  const [well, broken] = [shareAt(P, 'well', z, s), shareAt(P, 'broken', z, s)];
  let y = 0;
  const land = 1 - well - broken;
  if (land > 0) y += stepsAt(P, s, d, z, shareAt(P, 'terraces', z, s)) * land;
  if (well > 0) y += wellAt(P, d) * well;
  if (broken > 0) y += PIECE.sea * broken;
  return y;
}

/** Half a basin's width and depth, how far one lies behind and over the next, for a piece of size 1. */
export const STEP = Object.freeze({ wide: 12, deep: 5.4, back: 8.2, up: 4.4 });

/** Where the basin `j` of a piece lies beside its lowest, `[x, y, z, the way it looks (x, z)]`: the stair winds by `curl` a step. */
export function basinAt(p, j, out = []) {
  const half = p.curl / 2;
  const far = p.back * p.size * (Math.abs(half) < 1e-4 ? j : Math.sin(half * j) / Math.sin(half));
  const turned = (a) => [p.ax * Math.cos(a) - p.az * Math.sin(a), p.az * Math.cos(a) + p.ax * Math.sin(a)];
  const [cx, cz] = turned(half * j);
  [out[3], out[4]] = turned(p.curl * j);
  [out[0], out[1], out[2]] = [-cx * far, j * p.up * p.size, -cz * far];
  return out;
}
/** A piece: where its lowest basin's end lies beside the flight (`x`, `y`, `z`), which way it goes down (`ax`, `az`), its size, how many basins it
 * has, how far each lies `up` and `back` of the last, how `wide` they are, how the stair winds and narrows, its own colour and beat. */
export function pieceAt(P, id, out = {}) {
  const h = (k) => hash2(id * 13 + k * 101, id * 7 + k * 17);
  const side = (id & 1 ? 1 : -1) * (h(1) < 0.16 ? -1 : 1);
  // four builds: a slab with a basin or two, a steep flight, a broad low one, a plain one
  const build = h(11) < 0.22 ? 0 : h(11) < 0.48 ? 1 : h(11) < 0.74 ? 2 : 3;
  const size = lerp(0.62, 1.5, h(2) * h(2)) * P.heavy * [1.3, 0.95, 0.95, 1][build];
  // it comes down toward the lane and the flight, so its falls are seen from the front
  const lean = lerp(0.3, 1.7, h(3));
  const turn = lean * side;
  out.ax = -Math.sin(turn);
  out.az = Math.cos(turn);
  out.size = size;
  out.side = side;
  out.basins = h(9) > P.pieces ? 0 : build === 0 ? 1 + Math.floor(h(4) * 1.99) : 3 + Math.floor(h(4) * 3.99);
  out.up = STEP.up * [1.5, 1.85, 0.6, 1][build];
  out.back = STEP.back * [1, 0.82, 1.14, 1][build];
  out.wide = [1.15, 0.8, 1.4, 1][build];
  // it winds as it goes up, but never back over the lane; and it narrows or widens on the way
  const last = Math.max(out.basins - 1, 1);
  out.curl = clamp(lerp(-0.22, 0.42, h(12)), (0.12 - lean) / last, (2.7 - lean) / last) * side;
  out.taper = lerp(-0.1, 0.07, h(13));
  // (the wide ones lie farther out, so that none of its corners reaches into the lane)
  const corner = size * (STEP.wide * out.wide * Math.abs(Math.cos(lean)) + STEP.deep * Math.abs(Math.sin(lean)));
  out.x = side * (Math.max(PIECE.lane + 7 * size, 11 + corner) + 40 * h(5) ** 1.7);
  out.y = -13 + 54 * P.spread * h(6) ** 1.25;
  out.z = -(id + 0.15 + 0.7 * h(7)) * PIECE.step;
  out.tone = h(8);
  out.id = id;
  return out;
}
const near = {};
const basin = [];
export function inPieces(P, s, x, y, z, room = 3) {
  if (shareAt(P, 'broken', z, s) < 0.02) return false;
  const first = Math.floor(-z / PIECE.step);
  for (let id = first - 4; id <= first + 4; id++) {
    const p = pieceAt(P, id, near);
    if (p.basins === 0) continue;
    for (let j = 0; j < p.basins; j++) {
      const [bx, by, bz, wx, wz] = basinAt(p, j, basin);
      const [dx, dy, dz] = [x - P.line(p.z) - p.x - bx, y - p.y - by, z - p.z - bz];
      if (Math.abs(dx * wx + dz * wz) < STEP.deep * p.size + room && Math.abs(dz * wx - dx * wz) < STEP.wide * p.size * p.wide * (1 + p.taper * j) + room && dy < 2 * p.size + room && dy > -14 * p.size) return true;
    }
  }
  return false;
}

const TAU = Math.PI * 2;
/** A basin seen as a ring of profiles: `position` the direction to its outline and the part of the way there, `bowl` how far it goes out past
 * the outline and up, how far down the stone it hangs on, and which part it is (0 the pool to 1 its shore, 2 the outside of the rim, 3 the foot of
 * the stone); `edge` its normal: outward across the outline (2), outward and up in the profile (2). */
export function bowl(T, around = 44) {
  // [part of the way out, out, up, down, part, normal out, normal up]
  const profile = [
    [0, 0, -0.42, 0, 0, 0, 1], [0.4, 0, -0.42, 0, 0.4, 0, 1], [0.7, 0, -0.42, 0, 0.7, 0, 1], [0.88, 0, -0.42, 0, 0.92, 0, 1], [0.93, 0, -0.42, 0, 1, -0.3, 0.95],
    [0.95, 0, -0.1, 0, 1.15, -0.85, 0.5], [0.97, 0, 0.32, 0, 1.3, -0.55, 0.84], [1, 0, 0.5, 0, 1.5, 0, 1], [1, 0.34, 0.42, 0, 1.65, 0.55, 0.84], [1, 0.62, 0.1, 0, 1.8, 0.92, 0.38],
    [1, 0.66, -0.5, 0, 2, 1, 0], [1, 0.4, -1.1, 0.04, 2.1, 0.98, -0.2], [1, 0.2, -1.4, 0.16, 2.25, 1, 0], [1, 0.1, -1.5, 0.3, 2.4, 1, 0], [1, 0, -1.5, 0.42, 2.5, 0.96, -0.25], [1, 0, -1.5, 0.56, 2.6, 0.86, -0.5], [1, 0, -1.5, 0.76, 2.8, 0.75, -0.65], [1, 0, -1.5, 1, 3, 0.6, -0.8],
  ];
  const [pos, own, nor, index] = [[], [], [], []];
  const n = 7; // how square the outline is
  for (const [part, out, up, down, at, no, nu] of profile) {
    for (let k = 0; k <= around; k++) {
      const a = (k / around) * TAU;
      const [c, s] = [Math.cos(a), Math.sin(a)];
      const r = (Math.abs(c) ** n + Math.abs(s) ** n) ** (-1 / n);
      const [gx, gy] = [Math.sign(c) * Math.abs(c * r) ** (n - 1), Math.sign(s) * Math.abs(s * r) ** (n - 1)];
      const g = Math.hypot(gx, gy);
      pos.push(c * r, s * r, part);
      own.push(out, up, down, at);
      nor.push(gx / g, gy / g, no, nu);
    }
  }
  const row = around + 1;
  for (let j = 0; j + 1 < profile.length; j++) for (let k = 0; k < around; k++) {
    const a = j * row + k;
    index.push(a, a + 1, a + row, a + 1, a + row + 1, a + row);
  }
  return geometryOf(T, { position: pos, bowl: [own, 4], edge: [nor, 4] }, index, ALL);
}
/** A falling sheet: across -1 to 1, down 0 to 1 (closer rows near the top, where it bends). */
export function sheet(T, across = 8, down = 20) {
  const pos = [];
  const index = [];
  for (let j = 0; j <= down; j++) for (let k = 0; k <= across; k++) pos.push((k / across) * 2 - 1, (j / down) ** 1.6, 0);
  for (let j = 0; j < down; j++) for (let k = 0; k < across; k++) {
    const a = j * (across + 1) + k;
    index.push(a, a + across + 1, a + 1, a + 1, a + across + 1, a + across + 2);
  }
  return geometryOf(T, { position: pos }, index, ALL);
}
