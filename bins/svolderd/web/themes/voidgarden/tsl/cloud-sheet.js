/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The sheet of cloud: one picture, `SHEET.size` texels a side, of heaped cloud that joins itself at its edges, worked out once a page. Everything
// that shows cloud near the eye reads it (the cover of a flight, tsl/hits.js; the sky world's sea and its towers, tsl/sky.js), at two sizes laid over
// each other: round heads on round heads, down to a few pixels, for two texture reads where the sums would be thousands a pixel.
//
//   SHEET             `size` its texels a side, `cells` how many heaps lie along a side (a place of the sheet is counted in heaps), `thick` what its
//                     red stands for at 1, `lean` what a half of its green and blue does, `key` the way to the light of its alpha (x right, y down)
//   bakeSheet()       the sheet's bytes, four a texel: how thick the cloud is, which way its skin leans (two), and how open it lies to the
//                     light at `key` (1: no cloud between). `for (const _ of bakeSteps(out))` does the same in steps of a few milliseconds
//   sheetAt(data, x, y, out)   the four numbers at a place, between texels, in JS (the checks read the cloud with it)
//   sheetOf(T)        the sheet's texture, one a page: `{ texture, grow(), whole() }`. `grow` does one step of the work, a frame's share of it, and
//                     says whether it is whole (before that it is empty: no cloud), `whole` finishes it at once
//   sheetReader(T, S)   `(place, level) => vec4 { thick, leanX, leanY, open }`, a node that reads that texture; with no `level` the pixel's own (then
//                     never under a branch of the shader)

const HEADS = Object.freeze([{ high: 0.36, lean: 1.15 }, { high: 0.2, lean: 0.7 }, { high: 0.12, lean: 0.42 }]);
export const SHEET = Object.freeze({
  size: 512, cells: 8, thick: 1.7, lean: 0.5, key: Object.freeze([0.6, -0.8]), far: 0.42,
});

const LATTICE = 64;
/** Two random numbers a lattice point, `LATTICE` points a side: every count of cells above divides it. */
function randoms() {
  const out = new Float32Array(LATTICE * LATTICE * 2);
  let s = 0x2f6e2b1;
  for (let i = 0; i < out.length; i++) {
    s = Math.imul(s ^ (s >>> 15), s | 1);
    s ^= s + Math.imul(s ^ (s >>> 7), s | 61);
    out[i] = ((s ^ (s >>> 14)) >>> 0) / 4294967296;
    s = (s + 0x6d2b79f5) | 0;
  }
  return out;
}

/** (every count of cells is a power of two) */
const wrap = (i, n) => i & (n - 1);

/** The heaps themselves: smooth noise with its slope into `out`, `n` cells before it repeats. */
function heap(R, x, y, n, salt, out) {
  const [ix, iy] = [Math.floor(x), Math.floor(y)];
  const [fx, fy] = [x - ix, y - iy];
  const at = (i, j) => R[(((wrap(iy + j, n) + salt) % LATTICE) * LATTICE + ((wrap(ix + i, n) + salt * 3) % LATTICE)) * 2];
  const [a, b, c, d] = [at(0, 0), at(1, 0), at(0, 1), at(1, 1)];
  const ease = (f) => f * f * f * (f * (f * 6 - 15) + 10);
  const slope = (f) => 30 * f * f * (f * (f - 2) + 1);
  const [u, v] = [ease(fx), ease(fy)];
  const k = a - b - c + d;
  out[0] = a + (b - a) * u + (c - a) * v + k * u * v;
  out[1] = slope(fx) * (b - a + k * v);
  out[2] = slope(fy) * (c - a + k * u);
}

/** Round heads, one a cell, each at a place of its own: into `out` the sum of what stands here, leaning away from each one's middle. */
function heads(R, x, y, n, salt, out) {
  const [ix, iy] = [Math.floor(x - 0.5), Math.floor(y - 0.5)];
  out[0] = 0; out[1] = 0; out[2] = 0;
  for (let j = 0; j < 2; j++) {
    for (let i = 0; i < 2; i++) {
      const at = (((wrap(iy + j, n) + salt) % LATTICE) * LATTICE + ((wrap(ix + i, n) + salt * 5) % LATTICE)) * 2;
      const dx = x - ix - i - 0.5 - (R[at] - 0.5) * 0.6;
      const dy = y - iy - j - 0.5 - (R[at + 1] - 0.5) * 0.6;
      const h = 1 - 1.9 * (dx * dx + dy * dy);
      if (h <= 0) continue;
      const g = h * h * h;
      out[0] += g; out[1] += g * dx; out[2] += g * dy;
    }
  }
}

const byte = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));

export function* bakeSteps(out) {
  const { size, cells, thick, lean, key, far } = SHEET;
  const R = randoms();
  const one = [0, 0, 0];
  const big = new Float32Array(size * size * 3);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [px, py] = [(x / size) * cells, (y / size) * cells];
      const o = (y * size + x) * 3;
      heap(R, px, py, cells, 0, one);
      const [v, sx, sy] = one;
      // (the second one turned and a little over twice as fine: whole numbers, so that it joins too)
      heap(R, 2 * px + py, 2 * py - px, cells, 11, one);
      big[o] = v * 0.78 + one[0] * 0.22;
      big[o + 1] = sx * 0.78 + (2 * one[1] - one[2]) * 0.22;
      big[o + 2] = sy * 0.78 + (one[1] + 2 * one[2]) * 0.22;
    }
    if (y % 32 === 31) yield;
  }
  const [ox, oy] = key.map((k) => Math.round((k * far * size) / cells));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const at = y * size + x;
      let [px, py] = [(x / size) * cells * 2, (y / size) * cells * 2];
      let [high, lx, ly] = [0, -big[at * 3 + 1] * 0.5, -big[at * 3 + 2] * 0.5];
      let [c, s] = [1, 0]; // how far the finer heads are turned
      for (let i = 0; i < HEADS.length; i++) {
        heads(R, px, py, cells * 2, 7 + i * 13, one);
        high += one[0] * HEADS[i].high;
        lx += (c * one[1] - s * one[2]) * HEADS[i].lean;
        ly += (s * one[1] + c * one[2]) * HEADS[i].lean;
        // each finer lot turned, and pushed aside by the one it sits on
        [px, py] = [2 * px + py + one[1] * 0.5 + 0.31, 2 * py - px + one[2] * 0.5 + 0.17];
        [c, s] = [(2 * c - s) / Math.sqrt(5), (2 * s + c) / Math.sqrt(5)];
      }
      const toward = big[(wrap(y + oy, size) * size + wrap(x + ox, size)) * 3] - big[at * 3];
      const t = Math.min(1, Math.max(0, (toward + 0.12) / 0.42));
      out[at * 4] = byte((big[at * 3] * 1.1 + high * 0.8) / thick);
      out[at * 4 + 1] = byte(0.5 + lx * lean);
      out[at * 4 + 2] = byte(0.5 + ly * lean);
      out[at * 4 + 3] = byte(1 - t * t * (3 - 2 * t));
    }
    if (y % 8 === 7) yield;
  }
}

export function bakeSheet() {
  const out = new Uint8Array(SHEET.size * SHEET.size * 4);
  for (const _ of bakeSteps(out)); // eslint-disable-line no-unused-vars, no-empty
  return out;
}

export function sheetAt(data, x, y, out) {
  const { size, cells } = SHEET;
  const [u, v] = [(x / cells) * size - 0.5, (y / cells) * size - 0.5];
  const [i, j] = [Math.floor(u), Math.floor(v)];
  const [f, g] = [u - i, v - j];
  for (let k = 0; k < 4; k++) {
    const at = (a, b) => data[(wrap(b, size) * size + wrap(a, size)) * 4 + k];
    out[k] = ((at(i, j) * (1 - f) + at(i + 1, j) * f) * (1 - g) + (at(i, j + 1) * (1 - f) + at(i + 1, j + 1) * f) * g) / 255;
  }
  return out;
}

const SHEETS = new WeakMap();
export function sheetOf(T) {
  let sheet = SHEETS.get(T);
  if (sheet) return sheet;
  const { size } = SHEET;
  const data = new Uint8Array(size * size * 4);
  const texture = new T.DataTexture(data, size, size, T.RGBAFormat, T.UnsignedByteType);
  texture.wrapS = T.RepeatWrapping;
  texture.wrapT = T.RepeatWrapping;
  texture.magFilter = T.LinearFilter;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 2;
  texture.needsUpdate = true;
  let steps = bakeSteps(data);
  const grow = () => {
    if (steps?.next().done) {
      steps = null;
      texture.needsUpdate = true;
    }
    return !steps;
  };
  sheet = { texture, grow, whole() { while (!grow()); } };
  SHEETS.set(T, sheet);
  return sheet;
}

export function sheetReader(T, S) {
  const { texture } = sheetOf(T);
  return (place, level = null) => {
    const read = S.texture(texture, place.div(SHEET.cells));
    return level === null ? read : read.level(level);
  };
}
