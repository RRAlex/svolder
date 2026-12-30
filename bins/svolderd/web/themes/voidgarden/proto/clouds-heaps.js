/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The towers of cloud (./clouds.js): three shapes, worked out once a page. Each is a heap of balls: large ones up a stem, smaller ones
// crowded on those, and again on these, seen from the outside. A shape is a sheet round the stem (`AROUND` by `UP`), its place the
// outermost ball that a ray from the stem meets, so it has the round heads and the sharp creases of a real heap.
//
//   heapSteps()   works them out in steps small enough for a frame
//   HEAPS         `[{ place, side }]`: `place` three numbers a vertex (1 wide at the foot, `tall` high), `side` four: its normal and
//                 how far out it lies (0 in a crease to 1 on a crown)
//   heapIndex(by) the triangles of the sheet, every `by`-th row and column

import { mulberry } from '../rng.js';

export const AROUND = 112;
export const UP = 88;
/** The share of the rows that close the top. */
const CAP = 0.36;

/** Of each shape: its height, the stem's radius from foot to top, how many balls up the stem, what spreads at its top (0 none). */
const SHAPES = Object.freeze([
  Object.freeze({ seed: 5, tall: 2.5, widths: [1, 0.86, 0.95, 0.72, 0.62, 0.42], wander: 0.2, spread: 0 }),
  Object.freeze({ seed: 23, tall: 1.7, widths: [1.05, 1.1, 0.88, 0.7, 0.5], wander: 0.3, spread: 0 }),
  Object.freeze({ seed: 41, tall: 2.7, widths: [0.95, 0.78, 0.7, 0.66, 0.74, 0.66], wander: 0.12, spread: 1.18 }),
]);

export const HEAPS = [];

/** The balls of a shape, flat: x, y, z, radius squared. */
function ballsOf({ seed, tall, widths, wander, spread }) {
  const r = mulberry(seed * 7919);
  const out = [];
  const add = (x, y, z, q) => { out.push(x, y, z, q * q); return [x, y, z, q]; };
  const crowd = ([x, y, z, q], n, from, to, deep) => {
    for (let i = 0; i < n; i++) {
      const a = r() * Math.PI * 2;
      const u = -0.35 + 1.3 * r();
      const h = Math.sqrt(Math.max(0, 1 - Math.min(1, u) ** 2));
      const k = q * (from + (to - from) * r());
      const o = q * (0.86 + 0.16 * r());
      const b = add(x + Math.cos(a) * h * o, y + Math.min(1, u) * o, z + Math.sin(a) * h * o, k);
      if (deep > 0) crowd(b, 6, 0.34, 0.52, deep - 1);
    }
  };
  const n = widths.length;
  for (let i = 0; i < n; i++) {
    const w = widths[i];
    const y = (i / (n - 1)) * (tall - widths[n - 1]);
    crowd(add((r() - 0.5) * wander, y, (r() - 0.5) * wander, w * 0.8), 9, 0.34, 0.5, 1);
  }
  if (spread) {
    // the top runs out flat under the still air above it
    const y = tall - widths[n - 1] * 0.7;
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2 + r() * 0.3;
      const o = spread * (0.5 + 0.5 * r());
      crowd(add(Math.cos(a) * o * 0.72, y + 0.06 * r(), Math.sin(a) * o * 0.72, 0.3), 4, 0.4, 0.6, 0);
      crowd(add(Math.cos(a) * o * 0.4, y - 0.03, Math.sin(a) * o * 0.4, 0.34), 3, 0.4, 0.55, 0);
    }
  }
  return Float64Array.from(out);
}

function* bake(shape) {
  const balls = ballsOf(shape);
  const N = AROUND * UP;
  const far = new Float32Array(N);
  const row = new Float64Array(balls.length);
  const origin = new Float32Array(UP);
  const dir = new Float32Array(N * 3);
  const neck = shape.tall - shape.widths[shape.widths.length - 1] * 0.9;
  const side = Math.round(UP * (1 - CAP));
  for (let j = 0; j < UP; j++) {
    const cap = j >= side;
    const up = cap ? ((j - side) / (UP - 1 - side)) * Math.PI * 0.5 : 0;
    origin[j] = cap ? neck : -0.35 + (neck + 0.35) * (j / side);
    // (level rays meet only the balls at their own height)
    let near = 0;
    for (let b = 0; b < balls.length; b += 4) if (cap || (origin[j] - balls[b + 1]) ** 2 < balls[b + 3]) { for (let c = 0; c < 4; c++) row[near + c] = balls[b + c]; near += 4; }
    for (let i = 0; i < AROUND; i++) {
      const a = (i / (AROUND - 1)) * Math.PI * 2;
      const dx = Math.cos(a) * Math.cos(up); const dy = Math.sin(up); const dz = Math.sin(a) * Math.cos(up);
      const k = j * AROUND + i;
      dir[k * 3] = dx; dir[k * 3 + 1] = dy; dir[k * 3 + 2] = dz;
      let best = 0.12;
      for (let b = 0; b < near; b += 4) {
        const y = origin[j] - row[b + 1];
        const m = -row[b] * dx + y * dy - row[b + 2] * dz;
        const c = row[b] * row[b] + y * y + row[b + 2] * row[b + 2] - row[b + 3];
        const q = m * m - c;
        if (q > 0) { const t = Math.sqrt(q) - m; if (t > best) best = t; }
      }
      far[k] = best;
    }
    if (cap || j % 4 === 3) yield;
  }
  // no ledge is steeper than the sheet can show: each row a little of its neighbours
  const at = (i, j) => Math.min(UP - 1, Math.max(0, j)) * AROUND + ((i % (AROUND - 1)) + AROUND - 1) % (AROUND - 1);
  const ease = (from, w) => {
    const out = new Float32Array(N);
    for (let j = 0; j < UP; j++) for (let i = 0; i < AROUND; i++) out[j * AROUND + i] = from[at(i, j)] * (1 - 4 * w) + w * (from[at(i - 1, j)] + from[at(i + 1, j)] + from[at(i, j - 1)] + from[at(i, j + 1)]);
    return out;
  };
  const body = ease(far, 0.1);
  let mean = body;
  for (let k = 0; k < 14; k++) { mean = ease(mean, 0.2); if (k % 5 === 4) yield; }
  yield;
  const place = new Float32Array(N * 3);
  for (let k = 0; k < N; k++) for (let c = 0; c < 3; c++) place[k * 3 + c] = dir[k * 3 + c] * body[k] + (c === 1 ? origin[Math.floor(k / AROUND)] : 0);
  const out = new Float32Array(N * 4);
  for (let j = 0; j < UP; j++) {
    for (let i = 0; i < AROUND; i++) {
      const a = at(i + 1, j) * 3; const b = at(i - 1, j) * 3; const c = at(i, j + 1) * 3; const d = at(i, j - 1) * 3;
      const [ux, uy, uz] = [place[a] - place[b], place[a + 1] - place[b + 1], place[a + 2] - place[b + 2]];
      const [vx, vy, vz] = [place[c] - place[d], place[c + 1] - place[d + 1], place[c + 2] - place[d + 2]];
      let [x, y, z] = [vy * uz - vz * uy, vz * ux - vx * uz, vx * uy - vy * ux];
      const l = Math.hypot(x, y, z);
      if (l < 1e-9) [x, y, z] = [0, 1, 0]; else { x /= l; y /= l; z /= l; }
      const k = j * AROUND + i;
      out[k * 4] = x; out[k * 4 + 1] = y; out[k * 4 + 2] = z;
      out[k * 4 + 3] = Math.min(1, Math.max(0, 0.5 + (body[k] - mean[k]) * 4.2));
    }
  }
  HEAPS.push({ place, side: out, tall: shape.tall });
}

export function* heapSteps() {
  while (HEAPS.length < SHAPES.length) yield* bake(SHAPES[HEAPS.length]);
}

export function heapIndex(by) {
  const cols = [];
  const rows = [];
  for (let i = 0; i < AROUND - 1; i += by) cols.push(i);
  cols.push(AROUND - 1);
  for (let j = 0; j < UP - 1; j += by) rows.push(j);
  rows.push(UP - 1);
  const out = [];
  for (let j = 0; j < rows.length - 1; j++) {
    for (let i = 0; i < cols.length - 1; i++) {
      const a = rows[j] * AROUND + cols[i]; const b = rows[j] * AROUND + cols[i + 1];
      const c = rows[j + 1] * AROUND + cols[i]; const d = rows[j + 1] * AROUND + cols[i + 1];
      out.push(a, c, b, b, c, d);
    }
  }
  return Uint32Array.from(out);
}
