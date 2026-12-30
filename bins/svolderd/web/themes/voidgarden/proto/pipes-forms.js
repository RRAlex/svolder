/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The stone organ's builds as numbers: which one a visit gets and from what in the music, its proportions, and the shape of
// each as the flight and the checks read it. ./pipes.js draws the same shapes on the graphics card.
//
//   cliffs     ranks of columns that climb to cliffs on both sides
//   theatre    round valleys one after another, their steps wound into one spiral from a pool up to the rim
//   floating   whole organs of long columns torn loose, in the air over a wet causeway
//   cave       a high nave of columns, more of them hanging from its roof, and rifts in it where the day falls in
//
// The measures of the music are the song's character when the place is made (./mood.js), each 0 to 1.

import { hash2, noise } from './noise.js';
import { clamp, frac, lerp, mod, sst } from '../num.js';
import { sized } from './forms.js';

/** The builds, and what of each measure speaks for one: the full and loud song has the cliffs, a clear and running tune winds up the theatre,
 * a sparse and bright one floats, one of long bass notes and little light goes under ground. */
export const FORMS = Object.freeze({
  cliffs: { by: { loud: 1, dense: 1 } },
  theatre: { by: { tune: 1, tempo: 1 } },
  floating: { by: { dense: 0, bright: 1 } },
  cave: { by: { hum: 1, bright: 0 } },
});

/** The proportions: `[from, to, measure, reason]`; the measure runs from the first number to the second. */
export const PROPORTIONS = Object.freeze({
  thick: [0.86, 1.42, 'bass', 'low notes have thick pipes'],
  tall: [0.8, 1.3, 'loud', 'loud is high'],
  apart: [1.22, 0.84, 'dense', 'many hits stand close together'],
  broken: [0.6, 1.5, 'bright', 'bright is jagged, dull is worn'],
  wet: [0.35, 0.85, 'hum', 'long bass notes stand like water'],
  open: [1.3, 0.72, 'minor', 'major lets the day in, minor shuts it out'],
});

/** The numbers of a visit: `forms` its two builds, `mood` the song's character; the seed's numbers `r` bend each proportion a little. */
export function planOf(r, forms, mood) {
  const P = { off: Math.floor(r() * 400), rust: clamp((mood?.dense ?? 0.5) + 0.3 * (r() - 0.5)), side: r() < 0.5 ? -1 : 1, forms, mood, notes: [] };
  sized(PROPORTIONS, mood, r, P);
  P.frost = mood.bright + 0.3 * (r() - 0.5) > 0.6 ? 1 : 0;
  return P;
}

export const R = 1.55;
/** The cliffs: how high a rank is, and how wide the floor beside the flight. */
export const STEP = 13;
/** The theatre: from one middle to the next, how far it lies beside the flight, its pool, a step's width and height, how many; the organ in its
 * middle (half its width, its height); the way through: half its width, how far out the steps beside it are whole again, and how high it may lie. */
export const BOWL = Object.freeze({ apart: 262, aside: 31, pool: 24, wide: 9.2, high: 3.1, steps: 9, low: -0.6, organ: 9.5, stands: 31, way: 7, clear: 30, from: 1.2, to: 15 });
/** The floating organs: one in so many units of the way, how many are drawn, the first of them behind the camera, the first ones with worn edges, those from `far` on of columns twice as
 * thick, those the water mirrors, how far one reaches from its middle for its columns' size, and how long it is for its width. */
export const ISLE = Object.freeze({ apart: 21, slots: 22, behind: 2, fine: 5, far: 12, seen: 14, reach: 42, long: 1.75 });
/** The cave: half its width, the roof over the way and how far it comes down to the sides, a rift in so many units, half its width, how it lies across. */
export const NAVE = Object.freeze({ wide: 28, roof: 45, fall: 27, rift: 86, open: 6.5, slant: 0.42 });
/** Half the nave's width for `P`: thick columns stand a little further apart. */
export const naveOf = (P) => NAVE.wide * (0.62 + 0.38 * P.thick);

const TAU = Math.PI * 2;
/** Round arches along `u`, one a unit: 0 at their foot, 1 at the top. */
const arc = (u) => Math.abs(2 * frac(u) - 1);
/** A rank's height in steps: the first stands knee high, the next ones full. */
const rankOf = (t) => {
  const i = Math.floor(t);
  const w = i + sst(0.36, 0.6, t - i);
  return [w < 1 ? w * 0.55 : w - 0.45, Math.min(1, w)];
};

function cliffs(P, x, z) {
  const d = x - P.line(z);
  const a = Math.abs(d + 5 * (noise(z * 0.03 + P.off, 3.5) - 0.5));
  const n = noise(d * 0.017 + P.off, z * 0.017);
  const m = noise(d * 0.05 + P.off, z * 0.05 + 9);
  const [rank, first] = rankOf((sst(11, 60 + 30 * n, a) * (20 + 62 * n + 10 * m) * P.tall) / STEP);
  return -1 + 2.3 * m + STEP * rank + 5 * first * arc((z + 0.6 * a) / 31 + 1.7 * n);
}

/** The bowls' numbers for `P`: `[apart, aside, dir, a step's width, the rim's distance]`. */
export const bowlOf = (P) => {
  const wide = BOWL.wide * (0.8 + 0.2 * P.thick);
  return [BOWL.apart * (0.55 + 0.45 * P.apart), BOWL.aside, P.side, wide, BOWL.pool + BOWL.steps * wide];
};

function theatre(P, x, z) {
  const [apart, aside, dir, wide, rim] = bowlOf(P);
  const at = -z / apart;
  const c = Math.floor(at);
  const m = noise(x * 0.05 + P.off, z * 0.05 + 9);
  let h = 1e9;
  let way = 0;
  for (const i of [c, c + (at - c < 0.5 ? -1 : 1)]) {
    const zc = -(i + 0.5) * apart;
    const dx = x - P.line(zc) - aside * dir * (i % 2 === 0 ? 1 : -1);
    const dz = z - zc;
    const r = Math.hypot(dx, dz);
    const turn = (Math.atan2(dz, dx) / TAU) * dir;
    const t = (r - BOWL.pool) / wide - turn;
    const k = Math.min(Math.floor(t), BOWL.steps);
    let e;
    if (r < BOWL.pool) {
      const q = r / BOWL.organ;
      e = BOWL.low - 1.5 + 1.2 * m + (q < 1 ? (BOWL.stands * (1 - 0.62 * q * q) + 4 * arc(turn * 3 + q)) * P.tall : 0);
    } else {
      // a step: its front row a little higher; behind the last one the rim, a crown that falls away
      const out = k < BOWL.steps ? 0 : 1;
      const f = out ? 1 - 0.75 * sst(0, 4, t - k) : sst(0.36, 0.3, t - k);
      e = BOWL.low + (BOWL.high * (k + turn + 1) + f * (out ? 3 + 8 * arc(turn * 9) : 0.9)) * P.tall + (out ? 4 : 0.3) * m;
    }
    if (e < h) {
      h = e;
      way = lerp(BOWL.from, BOWL.to, sst(BOWL.pool, rim, r));
    }
  }
  const d = Math.abs(x - P.line(z)) + 2.5 * (m - 0.5);
  return lerp(Math.min(h, way + 0.8 * m), h, sst(BOWL.way, BOWL.clear, d));
}

function causeway(P, x, z) {
  const d = x - P.line(z);
  const n = noise(x * 0.027 + P.off, z * 0.021);
  const m = noise(x * 0.06 + P.off, z * 0.06 + 9);
  return -3.4 + 4.4 * sst(0.3, 0.66, n + 0.22 * sst(22, 3, Math.abs(d))) + 1.9 * m;
}

/** The nave's line across: how far from its middle a place is. */
const across = (P, x, z) => Math.abs(x - P.line(z) + 8 * (noise(z * 0.021 + P.off, 7.5) - 0.5));
function nave(P, x, z) {
  const a = across(P, x, z);
  const m = noise(x * 0.055 + P.off, z * 0.055 + 9);
  const n = noise(x * 0.09 + P.off, z * 0.032 + 40);
  const w = naveOf(P);
  const [rank, first] = rankOf((sst(w - 9, w + 6, a + 7 * (n - 0.5)) * 66) / STEP);
  return -2 + 2.6 * m + STEP * rank + 4 * first * arc(z / 27 + 1.3 * n);
}
/** The roof's level over a place, without what each column adds. */
export function roofOf(P, x, z) {
  const q = across(P, x, z) / naveOf(P);
  return NAVE.roof * (0.55 + 0.45 * P.tall) - NAVE.fall * Math.min(q, 1.5) ** 2.2 - 3.4 * arc(z / 23 + 0.2 * q);
}

const SHAPES = { cliffs, theatre, floating: causeway, cave: nave };

/** The columns' tops over a place in the build `name`, without what each column adds of its own. */
export const standOf = (P, name, x, z) => SHAPES[name](P, x, z);

/** One floating organ: `{ over, x, y, z, size, yaw, up, down, tilt, own }`: its middle, its columns' size, its turn, how far its columns stand up and hang
 * down from the middle's level, its lean and its own number; `over` whether it is over the way. The same for every frame; those over the way hang high. */
export function isleOf(P, c) {
  P.isles ??= new Map();
  let e = P.isles.get(c);
  if (e) return e;
  const h = (k) => hash2(c * 17 + k * 101 + P.off, k * 31 + 7);
  const apart = ISLE.apart * P.apart;
  const over = mod(c, 5) === 2;
  const size = P.thick * lerp(0.62, 1.12, h(1) ** 1.3) * (over ? 0.9 : 1);
  const wide = 15 * size;
  const z = -(c + 0.5 + 0.5 * (h(2) - 0.5)) * apart;
  const side = (mod(c, 2) ? 1 : -1) * P.side;
  const yaw = lerp(-0.7, 0.7, h(3));
  const reach = wide * (1 + (ISLE.long - 1) * Math.abs(Math.sin(yaw)));
  const d = over ? side * 9 * h(4) : side * (reach + 11 + 62 * h(4) ** 1.7);
  const up = lerp(9, 24, h(5)) * P.tall;
  const down = lerp(10, 25, h(6)) * P.tall;
  const y = over ? 40 + down + 14 * h(7) : lerp(4, 17, h(7)) + down * 0.86 + Math.max(0, Math.abs(d) - 42) * 0.32;
  e = { over, x: P.line(z) + d, y, z, size, yaw, up, down, tilt: [0.16 * (h(8) - 0.5), 0.16 * (h(9) - 0.5)], own: h(10), wide };
  P.isles.set(c, e);
  return e;
}
/** The first organ that is drawn, for a camera at `z`. */
export const firstIsle = (P, z) => Math.floor(-z / (ISLE.apart * P.apart)) - ISLE.behind;

/** Whether something of the build `name` other than what stands on the ground is within `room` of a place. */
export function hangs(P, name, s, x, y, z, room) {
  if (name === 'cave') return y > roofOf(P, x, z) - 7.5 - room;
  if (name !== 'floating') return false;
  const c = Math.floor(-z / (ISLE.apart * P.apart));
  for (let i = c - 3; i <= c + 3; i++) {
    const e = isleOf(P, i);
    if (y > e.y + e.up + 6 + room || y < e.y - e.down - 7 - room) continue;
    const [sn, cs] = [Math.sin(e.yaw), Math.cos(e.yaw)];
    const [dx, dz] = [x - e.x, z - e.z];
    const a = (dx * cs - dz * sn) / (e.wide + 4 + room);
    const b = (dx * sn + dz * cs) / (e.wide * ISLE.long + 4 + room);
    if (a * a + b * b < 1) return true;
  }
  return false;
}
