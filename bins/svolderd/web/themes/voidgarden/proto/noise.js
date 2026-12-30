/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The lattice noise of the ground, on the processor: what the terrain (layers/land.js), the drawn lands' own heights and the tables read. The shaders'
// twins are `lattice` (layers/land.js) and `noiseOf` (tsl/lib.js). It imports nothing, so any module may take it from here.
//
//   hash2(ix, iy)              the integer lattice hash of two integers, in [0, 1) with 24 bits: all in 32-bit integer arithmetic, so a GPU computes the
//                              same bits, on every tier and device
//   noise2(x, y, out, hash)    noise with its slope over the lattice `hash`: `out` gets [value, d/dx, d/dy]; returns the value
//   noise(x, y)                the value alone

import { churn } from '../rng.js';

export const hash2 = (ix, iy) => (churn((Math.imul(ix | 0, 0x1f3d5b79) + Math.imul(iy | 0, 0x2a6e4c0b) + 0x6b43a9b5) | 0) >>> 8) / 16777216;

const unread = [0, 0, 0];

export function noise2(x, y, out = unread, hash = hash2) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const a = hash(ix, iy);
  const b = hash(ix + 1, iy);
  const c = hash(ix, iy + 1);
  const d = hash(ix + 1, iy + 1);
  const k = a - b - c + d;
  out[1] = 30 * fx * fx * (fx * (fx - 2) + 1) * (b - a + k * uy);
  out[2] = 30 * fy * fy * (fy * (fy - 2) + 1) * (c - a + k * ux);
  out[0] = a + (b - a) * ux + (c - a) * uy + k * ux * uy;
  return out[0];
}

export const noise = (x, y) => noise2(x, y);
