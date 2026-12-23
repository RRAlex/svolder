/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The scene's flora layer: seven kinds of tree (pine, cypress, broadleaf, bare, palm, crystal,
// willow), five other plants (mushroom, kelp, cable, lightpost, cactus: flora-kinds.js's `KINDS`),
// rock spires, and the far trees as sprites. A world names two kinds (a share of one and
// the shore kind that takes over near the water) and a size; the cells around the camera are
// walked on the CPU, each cell's tree is kept or dropped by the forest's density, the distance to
// the water, the slope and the height, and stands on the terrain's mirror (so a base is where the
// land is, never a GPU readback). A kind is one instanced mesh read from two buffers (where, how
// big and which colour); the shapes are turned profiles and ribbons made once. The placement is a
// pure function of the seed and the camera's cell, so the same frame is the same trees.
//
//   treesAround(terrain, seed, cam, forward, share, only, row, ask)
//                          -> `{ near, far, spires }`: the trees of the grids (all three, or the
//                          named ones), each `{ x, y, z, kind, size, turn, tint, snow }`; a `row` of
//                          the flora table plants that row everywhere (the `flora:` word); a spire
//                          also holds `look` (its form * 4 + its cover, flora-kinds.js `spireOf`) and
//                          `ask` (`{ form, cover }`, the `spire:` word's) forces either
//   GRIDS                  the three grids: cells, spacing, how far ahead, reach, inner reach
//   SINK                   how far a trunk is sunk into the ground
//   lathe(kind), ribbons(kind), spireShape()   the shapes' vertex data
//   floraLayer(ctx)        the layer factory

import { hashStr, mulberry } from '../rng.js';
import { ASKED } from '../debug.js';
import { FLORA, floraRowOf, spireOf } from './flora-kinds.js';
import { WATER_LEVEL, hash2, noise2 } from './land.js';
import { shading } from './sky.js';
import { crystalDetail, crystalShade } from '../tsl/crystal.js';
import { glintStep } from './beacons.js';

const TAU = Math.PI * 2;
const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const sst = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** How far a tree's foot is sunk into the ground, units. */
export const SINK = 0.25;

/** The three grids of cells: `n` by `n` cells of `sp` units around a centre `ahead` in front of
 * the camera, a tree kept within `reach` and (far trees) beyond `inner`. */
export const GRIDS = Object.freeze({
  near: { n: 72, sp: 2, ahead: 36, reach: 84, inner: 0, snap: 4 },
  far: { n: 96, sp: 3.6, ahead: 150, reach: 250, inner: 70, snap: 12 },
  spire: { n: 26, sp: 24, ahead: 170, reach: 330, inner: 0, snap: 24 },
});

/** The octaves of noise a tree's ground is read at, and the steps the slope is read over. */
const HEIGHT_OCT = 4;
const SLOPE_OCT = 3;
const SLOPE_STEP = 1.5;

/** The cell offsets of a grid in a fixed shuffled order: a smaller share of cells thins the
 * forest evenly. */
const orders = new Map();
function cellOrder(name) {
  if (orders.has(name)) return orders.get(name);
  const { n } = GRIDS[name];
  const rng = mulberry(hashStr(`flora:cells:${name}`));
  const list = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) list.push([i - n / 2, j - n / 2]);
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  orders.set(name, list);
  return list;
}

/** The hash of a cell with an offset (the same hashes the cells' trees are drawn from). */
const cellHash = (cx, cy, dx, dy = dx) => hash2(cx + dx, cy + dy);

/** A kind's size factor. */
const SIZES = Object.freeze({
  3: 1.15, 4: 1.3, 5: 0.85, 8: 0.85, 9: 1.1, 10: 0.9, 11: 0.8, 12: 0.8,
});
const sizeOf = (kind) => SIZES[kind] ?? 1;

/**
 * The trees of the three grids around the camera at `cam` (x, z) looking along `forward` (unit x,
 * z): for each cell in a fixed shuffled order, the first `share` of them (0 to 1, the budget's
 * thinning), the tree the cell holds if any. Near trees stand to 84 units, far ones from 70 to
 * 250, spires out to 330. A tree is dropped in the water or on its bank (within 1.45 river widths
 * of a channel), on steep ground (slope under 0.8) or above the snow line, and by the forest's
 * density at the cell. `row` (a row of the flora table, or null) plants that row's pair in every
 * world.
 */
export function treesAround(terrain, seed, cam, forward, share = 1, only = ['near', 'far',
  'spire'], row = null, ask = null) {
  const { ter, ter2 } = terrain.params;
  const result = { near: [], far: [], spires: [] };
  for (const name of only) {
    const grid = GRIDS[name];
    const order = cellOrder(name);
    const count = Math.floor(order.length * clamp(name === 'spire' ? Math.max(share, 0.5) : share));
    const ox = Math.round((cam.x + forward.x * grid.ahead) / grid.snap) * grid.snap;
    const oz = Math.round((cam.z + forward.z * grid.ahead) / grid.snap) * grid.snap;
    for (let index = 0; index < count; index++) {
      const [ci, cj] = order[index];
      const cx = Math.floor(ox / grid.sp + 0.5) + ci;
      const cy = Math.floor(oz / grid.sp + 0.5) + cj;
      const qx = (cx + 0.1 + 0.8 * cellHash(cx, cy, 7)) * grid.sp;
      const qz = (cy + 0.1 + 0.8 * cellHash(cx, cy, 26)) * grid.sp;
      const hh = hash2(cx * 1.3 + 10, cy * 1.3 + 10);
      const dxc = qx - cam.x;
      const dzc = qz - cam.z;
      const dc = Math.hypot(dxc, dzc);
      if (dc > grid.reach || dxc * forward.x + dzc * forward.z < -14) continue;
      const edge = 16 * cellHash(cx, cy, 4);
      if (name === 'far' ? dc < grid.inner + edge : name === 'near' && dc > grid.reach - edge) {
        continue;
      }
      const blend = terrain.blendAt(qz);
      const forest = blend.c[3];
      const spires = blend.c[1];
      const c0 = terrain.riverX(qz);
      const s0 = terrain.riverS(qz);
      const dw = Math.min(Math.abs(qx - c0 - s0), Math.abs(qx - c0 + s0));
      const g0 = terrain.groundX ? terrain.groundX(qz) : c0; // 0.43.0 2.2a hook: the flight line, where the river is off it
      const dg = g0 === c0 ? 1e9 : Math.abs(qx - g0); // 0.43.0 2.2a hook
      if (name === 'spire') {
        if (hh > spires * 0.3 || dw < ter[3] * 2.6 || dg < ter[3] * 2.6) continue; // 0.43.0 2.2a hook
        const h = terrain.height(qx, qz, HEIGHT_OCT);
        if (h < WATER_LEVEL + 0.3) continue;
        const size = (9 + cellHash(cx, cy, 5) * 20) * (0.6 + 0.6 * spires);
        const world = cellHash(cx, cy, 13) < blend.w ? blend.B : blend.A;
        const pick = spireOf(world, ter2[1]);
        const form = ask?.form ?? pick.form;
        const look = form * 4 + (ask?.cover ?? pick.cover);
        if (result.spires.length >= SPIRE_MAX) continue;
        result.spires.push({
          x: qx, y: h - 2, z: qz, kind: 7, size, turn: hh * TAU, tint: cellHash(cx, cy, 9), snow: 0,
          look,
        });
        if (form !== 2) continue;
        // broken columns stand in a cluster of three to five, each its own size, turn and break
        const pieces = 3 + Math.floor(cellHash(cx, cy, 14) * 2.999);
        for (let p = 1; p < pieces && result.spires.length < SPIRE_MAX; p++) {
          const ang = (p / pieces + 0.3 * cellHash(cx, cy, 15 + p)) * TAU + hh * TAU;
          const reach = size * (0.18 + 0.12 * cellHash(cx, cy, 20 + p));
          const px = qx + Math.cos(ang) * reach;
          const pz = qz + Math.sin(ang) * reach;
          const ph = terrain.height(px, pz, HEIGHT_OCT);
          const pc = terrain.riverX(pz);
          const ps = terrain.riverS(pz);
          const pg = terrain.groundX ? terrain.groundX(pz) : pc;
          if (ph < WATER_LEVEL + 0.3
            || Math.min(Math.abs(px - pc - ps), Math.abs(px - pc + ps)) < ter[3] * 2.6
            || (pg !== pc && Math.abs(px - pg) < ter[3] * 2.6)) continue;
          result.spires.push({
            x: px, y: ph - 2, z: pz, kind: 7, size: size * (0.45 + 0.5 * cellHash(cx, cy, 30 + p)),
            turn: cellHash(cx, cy, 40 + p) * TAU, tint: cellHash(cx, cy, 50 + p), snow: 0, look,
          });
        }
        continue;
      }
      const dens = forest * sst(0.28, 0.62, noise2(qx * 0.017 + ter2[2] + 3,
        qz * 0.017 + ter2[2] + 3)
        + (forest - 0.5) * 0.4);
      if (hh > dens) continue;
      if (dw < ter[3] * 1.45 || dg < ter[3] * 1.45) continue; // 0.43.0 2.2a hook
      const pair = FLORA[row ?? (cellHash(cx, cy, 13) < blend.w ? blend.B.flora : blend.A.flora)].f;
      const kind = cellHash(cx, cy, 11) < pair[0] - 0.5 * sst(ter[3] * 5, ter[3] * 1.8, dw)
        ? pair[1] : pair[2];
      const h = terrain.height(qx, qz, HEIGHT_OCT);
      if (h < WATER_LEVEL + 0.3) continue;
      const hx = terrain.height(qx + SLOPE_STEP, qz, SLOPE_OCT);
      const hz = terrain.height(qx, qz + SLOPE_STEP, SLOPE_OCT);
      const ny = SLOPE_STEP / Math.hypot(h - hx, SLOPE_STEP, h - hz);
      if (ny < 0.8 || h > ter2[1] - 2) continue;
      const size = (1.8 + 2.6 * cellHash(cx, cy,
        3.1)) * (0.75 + 0.5 * dens) * pair[3] * sizeOf(kind);
      (name === 'far' ? result.far : result.near).push({
        x: qx, y: h - (name === 'far' ? 0.2 : SINK), z: qz, kind, size, turn: hh * TAU,
        tint: cellHash(cx, cy, 2), snow: sst(ter2[1] - 9, ter2[1] - 2, h),
      });
    }
  }
  return result;
}

/** The turned profiles of the kinds: (radius, height) per ring, rings from the foot up. */
const PROFILES = {
  0: [[0, 0.06], [0.16, 0.06], [0.14, 0.42], [0.42, 0.1], [0.36, 0.32], [0.66, 0.08], [0.6, 0.21],
    [1, 0]],
  1: [[0, 0.05], [0.1, 0.05], [0.1, 0.15], [0.3, 0.23], [0.55, 0.24], [0.76, 0.17], [0.92, 0.08],
    [1.04, 0]],
  2: [[0, 0.07], [0.3, 0.06], [0.28, 0.24], [0.4, 0.46], [0.58, 0.52], [0.76, 0.44], [0.9, 0.24],
    [0.96, 0]],
  5: [[0, 0], [0.03, 0.2], [0.14, 0.3], [0.45, 0.27], [0.72, 0.14], [1, 0], [1, 0], [1, 0]],
  6: [[0, 0.08], [0.42, 0.07], [0.4, 0.24], [0.6, 0.4], [0.82, 0.42], [0.96, 0.32], [1.04, 0.15],
    [1.08, 0]],
  // a mushroom: a stem (rings 0 to 3) under a wide cap
  8: [[0, 0], [0.12, 0], [0.1, 0.35], [0.14, 0.5], [0.95, 0.46], [0.8, 0.72], [0.4, 0.92], [0, 1]],
  // a lightpost: a thin pole (rings 0 to 4) under a lamp head
  11: [[0, 0], [0.06, 0], [0.045, 0.3], [0.04, 0.8], [0.05, 0.86], [0.22, 0.88], [0.2, 0.99],
    [0, 1]],
  // a cactus: a fat column with a rounded top
  12: [[0, 0], [0.2, 0], [0.22, 0.12], [0.2, 0.45], [0.2, 0.75], [0.17, 0.9], [0.1, 0.98], [0, 1]],
};

/** How many of a turned kind's rings from the foot are its stem (`bark` 1); two where not named. */
const STEMS = Object.freeze({ 8: 4, 11: 5, 12: 0 });

/** The rings, around, and the foot count of a turned shape. */
export const LATHE = Object.freeze({ rings: 8, around: 6 });

/**
 * The turned shape of tree `kind` (0 pine, 1 cypress, 2 broadleaf, 5 crystal, 6 willow's crown, 8
 * mushroom, 11 lightpost, 12 cactus): `{ position, bark }` as flat arrays, 8 rings of 6 corners,
 * each ring's corners at 60 degree steps, with a little roughness on the round crowns; `bark` is 1
 * on the trunk's two rings (a mushroom's stem, a lightpost's pole).
 */
export function lathe(kind) {
  const profile = PROFILES[kind] ?? PROFILES[0];
  const rng = mulberry(hashStr(`lathe:${kind}`));
  const rough = kind === 2 || kind === 6;
  const position = [];
  const bark = [];
  for (let r = 0; r < LATHE.rings; r++) {
    const [radius, y] = profile[r];
    for (let a = 0; a < LATHE.around; a++) {
      const lumpy = rough ? 0.8 + 0.45 * rng() : 1;
      const angle = (a * TAU) / LATHE.around;
      position.push(Math.cos(angle) * radius * lumpy, y, Math.sin(angle) * radius * lumpy);
      bark.push(r < (STEMS[kind] ?? 2) ? 1 : 0);
    }
  }
  return { position, bark };
}

/** A ribbon's path at `t` for branch `b` of a bare tree, a palm or a willow's drapes: its centre
 * and half-width. */
function ribbonPoint(kind, b, t, hh) {
  const a = b * 2.39996 + hh * TAU;
  const d = [Math.cos(a), Math.sin(a)];
  const fr = (v) => v - Math.floor(v);
  if (kind === 9) {
    // kelp: a strand from a ring round the foot, rising with a slow S
    const r0 = 0.12 + 0.22 * fr(b * 0.618);
    const len = 0.7 + 0.3 * fr(b * 0.37 + 0.2);
    const bend = 0.16 * Math.sin(t * 4.2 + b * 1.7);
    return {
      p: [d[0] * (r0 + 0.1 * t) + d[1] * bend, t * len, d[1] * (r0 + 0.1 * t) - d[0] * bend],
      w: 0.05 * (1 - 0.75 * t) + 0.004,
    };
  }
  if (kind === 10) {
    // a cable: an arc from near the foot up and over to the ground again
    const reach = 0.5 + 0.45 * fr(b * 0.618);
    const rise = 0.45 + 0.5 * fr(b * 0.37 + 0.4);
    return {
      p: [d[0] * reach * t + 0.04 * d[0], rise * Math.sin(Math.PI * t) ** 0.8,
        d[1] * reach * t + 0.04 * d[1]],
      w: 0.03,
    };
  }
  if (kind === 12) {
    // a cactus arm (two of the branches): out from the column, then up
    if (b > 1.5) return { p: [0, 0, 0], w: 0 };
    const side = b < 0.5 ? -1 : 1;
    const y0 = b < 0.5 ? 0.38 : 0.28;
    const out = Math.min(t * 2.2, 1);
    const up = Math.max(t - 0.45, 0) / 0.55;
    return {
      p: [side * (0.15 + 0.42 * out), y0 + 0.4 * up * (b < 0.5 ? 1 : 0.85), 0.02 * side * t],
      w: 0.085 * (1 - 0.35 * up),
    };
  }
  if (kind < 3.5) {
    if (b < 0.5) return { p: [d[0] * 0.05 * t * t, t * 0.66, d[1] * 0.05 * t * t],
      w: 0.065 * (1 - 0.5 * t) };
    const y0 = 0.24 + 0.46 * fr(b * 0.618 + hh);
    const el = 0.45 + 0.5 * fr(b * 0.37 + hh * 3);
    const len = 0.34 + 0.26 * fr(b * 0.71 + hh * 7);
    const sway = 0.06 * Math.sin(t * 5 + b);
    return {
      p: [
        d[0] * t * len * (1 - 0.35 * el) + d[1] * sway,
        y0 + t * len * (0.35 + 0.8 * el) - t * t * 0.1,
        d[1] * t * len * (1 - 0.35 * el) - d[0] * sway,
      ],
      w: 0.032 * (1 - 0.8 * t),
    };
  }
  if (kind < 4.5) {
    const lean = [Math.cos(hh * TAU) * 0.24, Math.sin(hh * TAU) * 0.24];
    if (b < 0.5) return { p: [lean[0] * t * t, t, lean[1] * t * t], w: 0.045 * (1 - 0.3 * t) };
    return {
      p: [lean[0] + d[0] * t * 0.58, 1 + 0.16 * t - 0.55 * t * t, lean[1] + d[1] * t * 0.58],
      w: 0.11 * Math.sin(Math.PI * Math.min(t * 1.12, 1)) + 0.006,
    };
  }
  if (b < 0.5) return { p: [0, 0, 0], w: 0 };
  return {
    p: [
      d[0] * (0.4 + 0.04 * Math.sin(b * 3.1) + 0.06 * Math.sin(t * Math.PI)), 0.86 - 0.5 * t,
      d[1] * (0.4 + 0.04 * Math.sin(b * 3.1) + 0.06 * Math.sin(t * Math.PI)),
    ],
    w: 0.026 * (1 - 0.5 * t),
  };
}

/** Branches a ribbon kind has and the steps along each. */
const RIBBONS = Object.freeze({ branches: 8, steps: 6 });

/**
 * The ribbons of kind 3 (bare), 4 (palm), 6 (willow drapes), 9 (kelp strands), 10 (cable arcs) or
 * 12 (a cactus's arms): `{ position, index, bark }`, each branch two crossed strips along its path,
 * the width across a plane through the branch and the vertical; `bark` is 1 on the trunk (of the
 * first three).
 */
export function ribbons(kind) {
  const hh = 0.37;
  const position = [];
  const bark = [];
  const index = [];
  const k = kind === 6 ? 5 : kind;
  for (let b = 0; b < RIBBONS.branches; b++) {
    for (let plane = 0; plane < 2; plane++) {
      const start = position.length / 3;
      let any = false;
      for (let j = 0; j <= RIBBONS.steps; j++) {
        const t = j / RIBBONS.steps;
        const { p, w } = ribbonPoint(k, b, t, hh);
        if (w <= 0) continue;
        any = true;
        const heading = Math.hypot(p[0], p[2]) > 1e-3 ? [p[0], p[2]] : [1, 0];
        const norm = Math.hypot(...heading);
        const side = plane === 0
          ? [-heading[1] / norm, 0, heading[0] / norm] : [0, 1, 0];
        const wide = w * (k === 3 && b > 0 ? 1.6 : 1);
        for (const e of [-1, 1]) {
          position.push(p[0] + side[0] * wide * e, p[1] + side[1] * wide * e,
            p[2] + side[2] * wide * e);
          bark.push(b === 0 && kind < 8 ? 1 : 0);
        }
      }
      if (!any) continue;
      for (let j = 0; j < RIBBONS.steps; j++) {
        const a = start + j * 2;
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
  }
  return { position, index, bark };
}

/** The rings and corners of the rock spire's shape. */
export const SPIRE = Object.freeze({ rings: 10, around: 8 });

/**
 * A rock spire's grid: 10 rings of 8 corners. Each corner holds its direction round the axis (x, z,
 * a unit circle) and its ring's height from 0 to 1 (y); `bark` is the corner's id (ring * 8 + corner),
 * what the vertex shader seeds each corner's crag from. The shader turns it into a needle, a leaning
 * slab or a broken column (the instance's `look`) and scales it by the spire's size.
 */
export function spireShape() {
  const position = [];
  const bark = [];
  for (let r = 0; r < SPIRE.rings; r++) {
    for (let a = 0; a < SPIRE.around; a++) {
      const angle = (a * TAU) / SPIRE.around;
      position.push(Math.cos(angle), r / (SPIRE.rings - 1), Math.sin(angle));
      bark.push(r * SPIRE.around + a);
    }
  }
  return { position, bark };
}

/** Index of a turned shape of `rings` by `around` corners (closed around). */
function turnedIndex(rings, around) {
  const index = [];
  for (let r = 0; r < rings - 1; r++) {
    for (let a = 0; a < around; a++) {
      const i0 = r * around + a;
      const i1 = r * around + ((a + 1) % around);
      index.push(i0, i0 + around, i1, i1, i0 + around, i1 + around);
    }
  }
  return index;
}

/** How many of a kind's trees the buffers hold. */
const NEAR_MAX = GRIDS.near.n * GRIDS.near.n;
const FAR_MAX = GRIDS.far.n * GRIDS.far.n;
const SPIRE_MAX = GRIDS.spire.n * GRIDS.spire.n;

/** The factory of the layer. */
export const floraLayer = (ctx) => {
  const { T, S, lib, u, sprites } = ctx;
  const sh = shading(ctx);
  const { env, hs2, fog, fogCol, sst: tsst } = sh;
  const {
    float, vec2, vec3, vec4, mix, sin, cos, max, abs, normalize, dot, cross, length, pow,
    select, atan, fract, floor, exp, Fn, Discard, uv, positionLocal, instanceIndex, varying,
    dFdx, dFdy, cameraPosition, attribute,
  } = S;

  // the row the address forces (`flora:<word>`), or null
  const forcedRow = ASKED?.flora ? floraRowOf(ASKED.flora) : null;
  const object = new T.Group();
  const BARK = vec3(0.05, 0.04, 0.033);
  // the grove's glints: the hat events' decaying envelope (`glintStep`), written each frame
  const glintU = S.uniform(0);
  let glint = 0;
  const GREY = vec3(0.5, 0.55, 0.6);

  /** The spire's corner `id` (ring * 8 + corner) at ring fraction `t`, as `{ pos, nrm }` in the spire's
   * own unit (1 = its size). `dir` is the corner's direction round the axis, `form` 0 needle, 1 slab,
   * 2 broken column, `seed` the instance's. A needle is a stepped, kinked horn: each ring has its own
   * radius step (a ledge) and its own sideways kink. A slab and a column rise to ring 7, then ring 8
   * is cut by a slanted plane (a height from the corner's offset across the cut, a little jagged) and
   * ring 9 closes it on that plane; a slab is wide and thin and leans out of its plane (on z). */
  const spireLocal = (id, t, dir, form, seed) => {
    const ring = floor(id.mul(0.125));
    const isN = form.lessThan(0.5);
    const isC = form.greaterThan(1.5);
    const broken = form.greaterThan(0.5);
    const cut = ring.greaterThan(7.5);
    const top = ring.greaterThan(8.5);
    const r1 = hs2(vec2(seed, 1.7));
    const r2 = hs2(vec2(seed, 5.3));
    const r3 = hs2(vec2(seed, 9.1));
    const crag = hs2(vec2(id.mul(0.731).add(seed), id.mul(0.217).add(seed.mul(1.9)))).mul(0.3)
      .add(0.85);
    const ringRoll = (k) => hs2(vec2(ring.mul(1.93).add(seed.mul(3.1)).add(k), seed.mul(0.7).add(k)));
    const wob = ringRoll(0).sub(0.5);
    // a broken form's rings 8 and 9 sit at 0.9 of its height, the cut's plane
    const hf = select(broken, select(cut, float(0.9), ring.mul(0.1)), t);
    const step = ringRoll(11).mul(0.4).add(0.8);
    const needle = pow(float(1).sub(t), 1.35).mul(0.1).add(0.0005).mul(step);
    const slab = float(1).sub(pow(hf, 12)).mul(0.15);
    const column = float(1).sub(hf.mul(0.12)).mul(0.085);
    const rad = select(isN, needle, select(top, float(0.0005), select(isC, column, slab))).mul(crag);
    const high = select(isN, float(1), select(isC, r2.mul(0.45).add(0.4), r2.mul(0.2).add(0.62)));
    const wide = select(broken.and(isC.not()), float(1.9), float(1));
    const thin = select(broken.and(isC.not()), float(0.45), float(1));
    const side = select(r3.lessThan(0.5), float(-1), float(1));
    const body = ring.greaterThan(0.5).and(top.not());
    const jag = select(body, ringRoll(7).sub(0.5).mul(0.04), float(0));
    // the cut: ring 8's height follows its corner's offset across the slanted plane, with a jagged edge
    const xoff = dir.x.mul(rad).mul(wide);
    const kCut = select(isC, float(0.7), float(0.3));
    const cutY = select(cut.and(top.not()),
      xoff.mul(kCut).negate().add(hs2(vec2(id, seed)).sub(0.5).mul(0.05)), float(0));
    const leanX = select(isN, r1.sub(0.5).mul(0.22).mul(t),
      select(isC, r1.sub(0.5).mul(0.1).mul(hf), float(0)));
    const leanZ = select(isN.or(isC), float(0),
      r1.mul(0.12).add(0.1).mul(side).mul(pow(hf, 1.4)));
    const kinkX = select(isN, ringRoll(3).sub(0.5).mul(0.08).mul(t), float(0));
    const kinkZ = select(isN, ringRoll(5).sub(0.5).mul(0.08).mul(t), float(0));
    const pos = vec3(dir.x.mul(rad).mul(wide).add(leanX).add(kinkX).add(wob.mul(0.04).mul(t)),
      hf.mul(high).add(jag).add(cutY).sub(0.07),
      dir.y.mul(rad).mul(thin).add(leanZ).add(kinkZ).add(wob.mul(0.03).mul(t)));
    // the smooth outward normal: the corner's direction (flattened by the slab's width), tilted up by
    // the taper; the cut's ring faces up the plane
    const slope = select(top, float(6), select(isC, float(0.1), float(0.22)));
    const nrm = vec3(dir.x.div(wide), slope, dir.y.div(thin));
    return { pos, nrm };
  };

  /** A spire's rock: the dark stone's two tones by the spire's tint, bands of strata that wander with
   * the height, cracks (vertical joints along the face plus bedding cracks on the strata's crests,
   * their width the screen's pixel, gone past 140 units) darkening the stone, then moss (`cover` 1) or
   * frost (2) on the faces turned up, thinner in the cracks; `t` the height up the spire, `vW` the
   * world position, `n` the smooth normal. The moss takes the world's foliage colour, the frost the
   * ground's snow. */
  const spireAlbedo = (vW, n, tint, t, cover, dist) => {
    const rock = mix(vec3(0.05, 0.045, 0.04), vec3(0.15, 0.13, 0.115), tint).mul(env.albT).toVar();
    const wander = sh.nd2(vec2(vW.x.add(vW.z).mul(0.07), vW.y.mul(0.05))).x;
    const band = sin(vW.y.mul(1.3).add(wander.mul(5)).add(tint.mul(40)));
    const along = dot(vec2(vW.x, vW.z), normalize(vec2(n.z.negate(), n.x).add(1e-4)));
    const crackN = sh.nd2(vec2(along.mul(0.5), vW.y.mul(0.12))).x;
    const wJoint = abs(dFdx(crackN)).add(abs(dFdy(crackN))).mul(1.5).add(0.004);
    const joint = float(1).sub(tsst(0, wJoint, abs(crackN.sub(0.5))));
    const wBed = abs(dFdx(band)).add(abs(dFdy(band))).mul(1.5).add(0.02);
    const bedMask = tsst(0.45, 0.6, sh.nd2(vec2(along.mul(0.3), vW.y.mul(0.2))).x);
    const bed = float(1).sub(tsst(0, wBed, float(1).sub(abs(band)))).mul(bedMask);
    const crack = max(joint, bed).mul(tsst(140, 100, dist));
    rock.assign(rock.mul(band.mul(0.28).add(1)).mul(float(1).sub(crack.mul(0.6))));
    const patch = sh.nd2(vec2(vW.x.mul(0.35), vW.z.mul(0.35))).x.sub(0.5);
    const up = n.y.add(patch.mul(0.8));
    const open = float(1).sub(crack.mul(0.8));
    const moss = tsst(0, 0.55, up.add(tsst(0.6, 0, t).mul(0.5))).mul(open)
      .mul(select(abs(cover.sub(1)).lessThan(0.5), float(1), float(0)));
    // frost lies on the faces turned up as the ground's snow does, a capped dusting on the steep ones
    const lie = max(tsst(0.45, 0.8, n.y.add(patch.mul(0.25))),
      tsst(0.1, 0.5, up.add(t.mul(0.35))).mul(0.3));
    const frost = lie.mul(open).mul(select(cover.greaterThan(1.5), float(1), float(0)));
    const mossC = env.folC.mul(tint.mul(0.4).add(0.7)).add(env.horC.mul(0.06));
    const frostC = vec3(0.62, 0.66, 0.72);
    return mix(mix(rock, mossC, moss), frostC, frost);
  };

  /** One kind's mesh: its geometry, two buffers for the instances and a material. `spire` shapes
   * take the colour of rock. */
  function treeMesh(kind, shape, max2) {
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.BufferAttribute(new Float32Array(shape.position), 3));
    const corners = shape.position.length / 3;
    geometry.setAttribute('bark', new T.BufferAttribute(
      new Float32Array(shape.bark ?? new Array(corners).fill(0)), 1,
    ));
    const around = kind === 7 ? SPIRE.around : LATHE.around;
    geometry.setIndex(shape.index ?? turnedIndex(corners / around, around));
    geometry.boundingSphere = new T.Sphere(new T.Vector3(), 1e5);
    const where = lib.cpuBuffer(max2, 'vec4');
    const what = lib.cpuBuffer(max2, 'vec4');
    const material = new T.MeshBasicNodeMaterial();
    material.side = T.DoubleSide;
    const a = where.element(instanceIndex);
    const b = what.element(instanceIndex);
    const turn = a.w;
    const size = b.x;
    const c = cos(turn);
    const s = sin(turn);
    // a spire's corners are turned into its form's crag in the shader (the instance's look, b.z)
    const spireLook = b.z;
    const spireForm = floor(spireLook.mul(0.25));
    const spireSeed = b.y.mul(97.31).add(a.x.mul(0.013)).add(a.z.mul(0.017));
    const spireT = positionLocal.y;
    const spire = kind === 7
      ? spireLocal(attribute('bark', 'float'), spireT, vec2(positionLocal.x, positionLocal.z),
        spireForm, spireSeed)
      : null;
    const local = kind === 7 ? spire.pos.mul(size) : positionLocal.mul(size);
    const rotated = vec3(c.mul(local.x).add(s.mul(local.z)), local.y,
      c.mul(local.z).sub(s.mul(local.x)));
    const wind = sin(u.time.mul(1.1).add(a.x.mul(0.06)).add(a.z.mul(0.04)))
      .mul(u.bass.mul(0.1).add(0.05));
    const swayK = kind === 9 ? 3.5 : kind === 10 ? 0.3 : kind === 7 ? 0 : 1;
    const sway = vec3(wind.mul(0.8), 0, wind.mul(0.6)).mul(rotated.y).mul(rotated.y).mul(0.05 * swayK);
    const world = vec3(a.x, a.y, a.z).add(rotated).add(sway);
    material.positionNode = world;
    const vW = varying(world, 'tW');
    // the height mist summed at the vertex (its noise is tens of units across, a tree a few)
    const toCam = world.sub(cameraPosition);
    const vMist = varying(sh.mistI(toCam, length(toCam)), 'tMist');
    const vBark = kind === 7 ? float(0) : varying(attribute('bark', 'float'), 'tB');
    const vT = kind === 7 ? varying(spireT, 'tT') : float(0);
    // a spire's smooth normal (turned with it) and the height of its foot
    const vN = kind === 7
      ? varying(vec3(c.mul(spire.nrm.x).add(s.mul(spire.nrm.z)), spire.nrm.y,
        c.mul(spire.nrm.z).sub(s.mul(spire.nrm.x))), 'tN')
      : vec3(0, 1, 0);
    const vFoot = kind === 7 ? varying(a.y, 'tFoot') : float(0);
    const hv = b.y;
    const snow = b.z;
    material.colorNode = Fn(() => {
      // the crystal's fine banding fades by screen derivatives: made out here, in no branch
      // a tree's bands run along its own horizontal axis (from its turn), so they cross the flat faces of its short lens
      const crystalAxis = kind === 5 ? vec3(c, 0, s) : null;
      const crystalDetailK = kind === 5 ? crystalDetail(ctx, vW, crystalAxis) : null;
      const V = vW.sub(cameraPosition);
      const dist = length(V);
      const vd = V.div(dist);
      let n = kind === 7 ? normalize(vN) : normalize(cross(dFdx(vW), dFdy(vW)));
      if (kind === 7) {
        // the rock's grain bumps the smooth normal along the face and up it
        const tan = normalize(vec3(n.z.negate(), 0, n.x).add(1e-4));
        const g = sh.nd2(vec2(dot(vec2(vW.x, vW.z), vec2(tan.x, tan.z)).mul(0.9), vW.y.mul(0.7)));
        n = normalize(n.sub(tan.mul(g.y).add(vec3(0, 1, 0).mul(g.z)).mul(0.12)));
      }
      n = select(dot(n, vd).greaterThan(0), n.negate(), n);
      let albedo;
      if (kind === 7) {
        albedo = spireAlbedo(vW, n, hv, vT, spireLook.sub(spireForm.mul(4)), dist);
      } else if (kind === 8) {
        // a mushroom: a pale stem, a cap in the lights' colours
        albedo = mix(mix(env.lightC, env.light2C, hv).mul(0.3), vec3(0.42, 0.4, 0.34).mul(env.albT),
          vBark);
      } else if (kind === 9) {
        albedo = mix(env.wdC.mul(1.5), env.folC.mul(0.8), hv.mul(0.7));
      } else if (kind === 10) {
        albedo = BARK.mul(env.albT).mul(1.6);
      } else if (kind === 11) {
        albedo = mix(env.lightC.mul(0.55), vec3(0.06, 0.06, 0.07).mul(env.albT), vBark);
      } else if (kind === 12) {
        albedo = mix(env.folC.mul(vec3(0.7, 1, 0.8)).mul(hv.mul(0.5).add(0.5)), GREY, snow.mul(0.55));
      } else if (kind === 3) {
        albedo = mix(BARK.mul(env.albT).mul(2.2).mul(hv.mul(0.4).add(0.8)), BARK.mul(env.albT),
          vBark);
      } else {
        const leaf = mix(env.folC.mul(hv.mul(0.6).add(0.55)), GREY, snow.mul(0.55));
        albedo = mix(leaf, BARK.mul(env.albT), vBark);
      }
      let col;
      if (kind === 5) {
        // a grove crystal is shaded as 4.3's crystals (tsl/crystal.js, the plain variant: the sky along the bent ray), tinted
        // by the palette's two lights (the instance's own mix of them); only the hat events' glints flash it
        col = crystalShade(ctx, {
          pos: vW, normal: n, view: vd, tint: mix(env.lightC, env.light2C, hv),
          glow: u.high.mul(0.6).add(0.5), glint: glintU, seed: hv.mul(37), sh, detail: crystalDetailK, axis: crystalAxis,
        });
      } else {
        const dif = max(dot(n, env.sunDir), 0);
        const lit = env.sunC.mul(env.sunI);
        col = albedo.mul(lit.mul(dif).mul(1.4).add(env.ambC.mul(n.y.mul(0.5).add(0.35)))
          .add(env.zenC.mul(0.9).add(env.horC.mul(0.5)).mul(n.y.mul(0.6).add(0.4))));
        col = col.add(fogCol(vd).mul(pow(float(1).sub(max(dot(n, vd.negate()), 0)), 3)).mul(0.25))
          .add(albedo.mul(lit).mul(pow(max(dot(vd, env.sunDir), 0), 4)).mul(0.8));
        if (kind === 8 || kind === 11) {
          // crystals, caps and lamps glow with the highs (a stem and a pole stay lit by the sun)
          const rim = pow(float(1).sub(max(dot(n, vd.negate()), 0)), 2);
          const glow = albedo.mul(u.high.mul(1.6).add(u.peak).add(1.1)).mul(rim.mul(0.9).add(0.35))
            .mul(kind === 11 ? 2.2 : 1);
          col = mix(col, col.mul(0.4).add(glow), float(1).sub(vBark));
        }
      }
      if (kind === 10) {
        // light running along the cable, a pulse a tree, faster with the mids
        const run = tsst(0.7, 1, fract(vW.x.add(vW.y).add(vW.z).mul(0.35).sub(u.time.mul(0.7))
          .add(hv.mul(9))));
        col = col.add(env.light2C.mul(run).mul(u.mid.mul(1.2).add(0.7)));
      }
      if (kind === 7) {
        // haze pools at a spire's foot (a few units of it, more with the distance)
        col = mix(col, fogCol(vd).mul(1.15),
          tsst(5, 0, vW.y.sub(vFoot).sub(2)).mul(float(1).sub(exp(dist.mul(-0.012)))).mul(0.4));
      }
      return vec4(lib.frost(fog(col, V, dist, vW.y, vMist), u.frost).mul(u.fade), 1);
    })();
    const mesh = new T.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.count = 0;
    // the plants past the trees draw (and compile) only while a world plants them
    mesh.visible = kind < 8;
    object.add(mesh);
    return {
      kind, mesh, where, what, geometry, material, max: max2, values: new Float32Array(max2 * 4),
      params: new Float32Array(max2 * 4),
    };
  }

  // the kinds: turned ones, ribbon ones (a willow has both)
  const meshes = [];
  for (const kind of [0, 1, 2, 5, 6, 8, 11, 12]) meshes.push(treeMesh(kind, lathe(kind), NEAR_MAX));
  for (const kind of [3, 4, 6, 9, 10, 12]) {
    const m = treeMesh(kind, ribbons(kind), NEAR_MAX);
    m.ribbon = true;
    meshes.push(m);
  }
  const spires = treeMesh(7, spireShape(), SPIRE_MAX);
  meshes.push(spires);

  // the far trees: sprites with a silhouette per kind. The seven trees' silhouettes are one mesh; the
  // other plants' (kinds 8 and up) are a mesh of their own, drawn only while a world plants them, so the
  // trees' sprite shader holds none of their shapes
  const makeFar = (plants) => {
    const where = lib.cpuBuffer(FAR_MAX, 'vec4');
    const size = lib.cpuBuffer(FAR_MAX, 'float');
    const what = lib.cpuBuffer(FAR_MAX, 'vec4');
    const sprite = sprites.make({
      count: FAR_MAX, position: where, size, mode: 'world', additive: false,
    });
    sprite.count = 0;
    sprite.visible = !plants;
    const kind = where.element(instanceIndex).w;
    const whatI = what.element(instanceIndex);
    const pc = vec2(uv().x.mul(2).sub(1), float(1).sub(uv().y.mul(2)));
    const k = (v) => abs(kind.sub(v)).lessThan(0.5);
    sprite.material.colorNode = Fn(() => {
      let shape;
      if (plants) {
        // y runs down the sprite: the top of a plant is at -1
        const box = (cx, cy, hx, hy) => max(abs(pc.x.sub(cx)).sub(hx), abs(pc.y.sub(cy)).sub(hy));
        const mushroom = S.min(
          max(length(pc.mul(vec2(1, 1.5))).sub(0.95), pc.y.sub(0.05)), box(0, 0.5, 0.14, 0.5),
        );
        const kelp = max(fract(pc.x.mul(2.5).add(sin(pc.y.mul(4)).mul(0.25)).add(0.5)).sub(0.35),
          length(pc.mul(vec2(0.8, 0.95))).sub(0.95));
        const cable = max(abs(length(pc.sub(vec2(0, 0.9))).sub(0.8)).sub(0.07), pc.y.sub(0.95));
        const lamp = S.min(
          box(0, 0.22, 0.06, 0.78), length(pc.sub(vec2(0, -0.62)).mul(vec2(1, 1.4))).sub(0.3),
        );
        const cactus = S.min(
          S.min(box(0, 0.1, 0.17, 0.9), S.min(box(-0.4, 0.25, 0.25, 0.08), box(-0.57, -0.05, 0.08, 0.3))),
          S.min(box(0.4, 0, 0.25, 0.08), box(0.57, -0.25, 0.08, 0.3)),
        );
        shape = select(k(12), cactus, select(k(11), lamp, select(k(10), cable,
          select(k(9), kelp, mushroom))));
      } else {
        const pine = abs(pc.x).sub(pc.y.add(1).mul(0.42));
        const cypress = abs(pc.x).sub(pc.y.add(1).mul(0.24)).sub(0.04);
        const round = length(pc.mul(vec2(1, 1.15))).sub(0.85);
        const c3 = pc.add(vec2(0, 0.3));
        const bareBody = length(c3.mul(vec2(1, 1.2))).sub(0.75);
        const bare = S.min(
          select(hs2(floor(pc.mul(5))).lessThan(0.5), max(bareBody, 0.01), bareBody),
          max(abs(pc.x).sub(0.06), pc.y.negate()),
        );
        const c4 = pc.add(vec2(0, 0.5));
        const an = atan(c4.y, c4.x);
        const palm = S.min(
          length(c4).sub(pow(abs(cos(an.mul(3.5))), 6).mul(0.55).add(0.12)),
          max(abs(pc.x.add(pc.y.mul(pc.y).mul(0.1))).sub(0.05), c4.y.negate()),
        );
        const crystal = abs(pc.x).mul(1.7).add(abs(pc.y)).sub(0.95);
        const willowBody = length(pc.add(vec2(0, 0.15)).mul(vec2(1, 1.25))).sub(0.85);
        const willow = select(
          pc.y.greaterThan(0.1).and(fract(pc.x.mul(4)).lessThan(0.35)), float(1), willowBody,
        );
        shape = willow;
        shape = select(k(5), crystal, shape);
        shape = select(k(4), palm, shape);
        shape = select(k(3), bare, shape);
        shape = select(k(2), round, shape);
        shape = select(k(1), cypress, shape);
        shape = select(k(0), pine, shape);
      }
      Discard(shape.greaterThan(0));
      const albedo = plants
        ? select(
          k(8).or(k(11)), env.light2C.mul(0.3),
          select(
            k(10), BARK.mul(env.albT).mul(2.2),
            mix(env.folC.mul(whatI.y.mul(0.6).add(0.55)), GREY, whatI.z.mul(0.55)),
          ),
        )
        : select(
          k(5), mix(env.lightC, env.light2C, whatI.y).mul(0.3),
          select(
            k(3), BARK.mul(env.albT).mul(2.2),
            mix(env.folC.mul(whatI.y.mul(0.6).add(0.55)), GREY, whatI.z.mul(0.55)),
          ),
        );
      const at = sprite.material.positionNode;
      const V = at.sub(cameraPosition);
      const dist = length(V);
      const lit = env.sunC.mul(env.sunI);
      const col = albedo.mul(lit.mul(0.4).add(env.ambC.mul(0.6))
        .add(env.zenC.mul(0.9).add(env.horC.mul(0.5)).mul(0.7)));
      return vec4(lib.frost(fog(col, V, dist, at.y), u.frost).mul(u.fade), 1);
    })();
    sprite.material.opacityNode = float(1);
    sprite.material.transparent = false;
    sprite.material.depthWrite = true;
    object.add(sprite);
    return {
      sprite, where, size, what, values: new Float32Array(FAR_MAX * 4), sizes: new Float32Array(FAR_MAX),
      params: new Float32Array(FAR_MAX * 4),
    };
  };
  const farSets = [makeFar(false), makeFar(true)];
  // a second compile after the first draw (scene-wire.js) shows the other plants' meshes and far sprites for it, with no
  // instance, so the first world that plants one draws what that compile made rather than building it at its first
  // frame; the first compile does not carry them
  ctx.plantsWarm = (on) => { // 0.44.0 H6 hook
    for (const m of meshes) if (m.kind >= 8) m.mesh.visible = on || m.mesh.count > 0; // 0.44.0 H6 hook
    farSets[1].sprite.visible = on || farSets[1].sprite.count > 0; // 0.44.0 H6 hook
  }; // 0.44.0 H6 hook

  let terrain = null;
  let seeded = 0;
  const keys = { near: '', far: '', spire: '' };

  /** Fill an instance buffer pair with `trees` and set the mesh's count. */
  function fill(m, trees) {
    const n = Math.min(trees.length, m.max);
    if (n === 0 && m.mesh.count === 0) return;
    const { values, params } = m;
    for (let i = 0, k = 0; i < n; i++, k += 4) {
      const t = trees[i];
      values[k] = t.x;
      values[k + 1] = t.y;
      values[k + 2] = t.z;
      values[k + 3] = t.turn;
      params[k] = t.size;
      params[k + 1] = t.tint;
      params[k + 2] = t.look ?? t.snow;
      params[k + 3] = t.kind;
    }
    lib.upload(m.where, m.values);
    lib.upload(m.what, m.params);
    m.mesh.count = n;
    if (m.kind >= 8) m.mesh.visible = n > 0;
  }

  return {
    name: 'flora',
    group: 'base',
    object,
    /** The grove's glint envelope now (0 to 1). */
    glintNow: () => glint,
    build(seed) {
      seeded = seed;
      glint = 0;
      glintU.value = 0;
      terrain = ctx.land?.mirror ?? null;
      keys.near = keys.far = keys.spire = '';
    },
    update(frame) {
      sh.sync(frame);
      // nothing but a hat event raises the grove's glint: none in silence, pause or mute, none at Still or in reduced motion
      glint = glintStep(glint, frame.dt ?? 0, frame.events ?? [], clamp(frame.u?.light ?? 1));
      glintU.value = glint;
      terrain = ctx.land?.mirror ?? terrain;
      if (!terrain) return;
      const { cam, budget } = frame;
      let fx = cam.lookX - cam.x;
      let fz = cam.lookZ - cam.z;
      // the heading in 15 degree sectors: the cells ahead do not shift with every nudge
      const sector = Math.round(Math.atan2(fz, fx) / (Math.PI / 12));
      fx = Math.cos(sector * (Math.PI / 12));
      fz = Math.sin(sector * (Math.PI / 12));
      const share = clamp(budget?.flora ?? 1, 0.25, 1);
      const forward = { x: fx, z: fz };
      const changed = [];
      for (const name of ['near', 'far', 'spire']) {
        const snap = GRIDS[name].snap;
        // the land's drift (land.js) moves the ground the near and far trees stand on: they are
        // placed again every other step of it (the spires stand on high ground the drift barely moves)
        const cell = [Math.round(cam.x / snap), Math.round(cam.z / snap), sector, share, seeded,
          name === 'spire' ? 0 : (terrain.morph?.n ?? 0) >> 1];
        const key = cell.join(',');
        if (key !== keys[name]) {
          keys[name] = key;
          changed.push(name);
        }
      }
      if (!changed.length) return;
      const found = treesAround(terrain, seeded, cam, forward, share, changed, forcedRow,
        ASKED?.spire ?? null);
      if (changed.includes('near')) {
        const byKind = new Map();
        for (const t of found.near) {
          if (!byKind.has(t.kind)) byKind.set(t.kind, []);
          byKind.get(t.kind).push(t);
        }
        for (const m of meshes) if (m.kind !== 7) fill(m, byKind.get(m.kind) ?? []);
      }
      if (changed.includes('spire')) fill(spires, found.spires);
      if (changed.includes('far')) {
        farSets.forEach((set, which) => {
          // set 0 holds the trees (kinds under 8), set 1 the other plants
          let n = 0;
          for (let i = 0; i < found.far.length && n < FAR_MAX; i++) {
            const t = found.far[i];
            if ((t.kind >= 8 ? 1 : 0) !== which) continue;
            const k = n * 4;
            set.values[k] = t.x;
            set.values[k + 1] = t.y + t.size * 0.45;
            set.values[k + 2] = t.z;
            set.values[k + 3] = t.kind;
            set.sizes[n] = t.size * 1.7;
            set.params[k] = 0;
            set.params[k + 1] = t.tint;
            set.params[k + 2] = t.snow;
            set.params[k + 3] = 0;
            n++;
          }
          if (n === 0 && set.sprite.count === 0) return;
          lib.upload(set.where, set.values);
          lib.upload(set.size, set.sizes);
          lib.upload(set.what, set.params);
          set.sprite.count = n;
          if (which) set.sprite.visible = n > 0;
        });
      }
    },
    dispose() {
      for (const m of meshes) {
        m.geometry.dispose();
        m.material.dispose();
      }
      farSets.forEach((set) => set.sprite.material.dispose());
    },
  };
};
