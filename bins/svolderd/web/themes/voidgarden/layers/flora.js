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
//   treesAround(terrain, seed, cam, forward, share, only, row, ask, lane, kept)
//                          -> `{ near, far, spires }`: the trees of the grids (all three, or the
//                          named ones), each `{ x, y, z, kind, size, turn, tint, snow }`; a `row` of
//                          the flora table plants that row everywhere (the `flora:` word); a spire
//                          also holds `look` (its form * 4 + its cover, flora-kinds.js `spireOf`) and
//                          `ask` (`{ form, cover }`, the `spire:` word's) forces either
//   keptCells()            what the cells hold, kept from one planting to the next (`kept`); PLANTED, the cells a frame works out
//   GRIDS                  the three grids: cells, spacing, how far ahead, reach, inner reach
//   kindsAhead(terrain, z, row)   the kinds the land plants from `z` on: what the page's first compile sees
//   SINK                   how far a trunk is sunk into the ground
//   crown(kind)            the grown shape of a leafy kind (`LEAFY`): its wood, its dark heart and its cards of leaves
//   lathe(kind), ribbons(kind), spireShape()   the other shapes' vertex data
//   floraLayer(ctx)        the layer factory

import { hashStr, mulberry, shuffle } from '../rng.js';
import { ASKED } from '../debug.js';
import { FLORA, floraRowOf, spireOf } from './flora-kinds.js';
import { WATER_LEVEL, hash2, noise2 } from './land.js';
import { shading } from './sky.js';
import { crystalDetail, crystalShade } from '../tsl/crystal.js';
import { faceNormal } from '../tsl/lib.js';
import { glintStep } from './beacons.js';
import { PACE, PACES } from '../flight-drive.js';
import { crownPlay } from '../tsl/pattern-things.js';
import { plays } from '../tsl/pattern.js';
import { clamp, frac as fr, mod, sst } from '../num.js';

/** Whether the flight's setting in force keeps its line clear of trees. */
const LANED = PACES[ASKED?.camera?.fly ?? PACE] != null;

const TAU = Math.PI * 2;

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
  shuffle(list, rng);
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
/** Half the lane a fast flight's line keeps (units), and the share of a tree's size its crown reaches out by. */
const LANE = 2.6;
const CROWN = 0.6;
/** Where the tree of the cell (cx, cy) of a grid of `sp` would stand, x and z, the cell's hash and how far its tree keeps from
 * the grid's rim: four numbers, written into `at` from `k`. */
function placeOf(cx, cy, sp, at, k) {
  at[k] = (cx + 0.1 + 0.8 * cellHash(cx, cy, 7)) * sp;
  at[k + 1] = (cy + 0.1 + 0.8 * cellHash(cx, cy, 26)) * sp;
  at[k + 2] = hash2(cx * 1.3 + 10, cy * 1.3 + 10);
  at[k + 3] = 16 * cellHash(cx, cy, 4);
}
/** The place of the cell in hand where none is kept. */
const PLACE = new Float64Array(4);

/** How many trees of a grid a frame look at the ground again when the land has drifted: each reads three heights. */
const RENEWED = 260;
/** How many new cells a frame works out at most: a new land's trees come over some frames, the near ones first. */
export const PLANTED = 1500;
/** How far the flight may come while the page's first compile runs. */
const COMING = 150;
/** No cell's column: what a kept place that holds none says. */
const NO_CELL = -0x80000000;

/** Whether a tree of `size` at (x, z) would stand in the flight's own line over `terrain` (`lane` false: none does). */
function laneOf(terrain, lane) {
  const line = lane ? terrain.flightX ?? terrain.riverX : null;
  return (x, z, size) => line !== null && Math.abs(x - line(z)) < LANE + CROWN * size;
}

/** What plants the near or the far grid (`name`) on `terrain`: the tree of the cell (cx, cy), at (qx, qz) with the hash `hh`, or null. */
function planter(name, terrain, row, lane) {
  const { ter, ter2 } = terrain.params;
  const inLane = laneOf(terrain, lane);
  return (cx, cy, qx, qz, hh) => {
    const blend = terrain.blendAt(qz);
    const forest = blend.c[3];
    const c0 = terrain.riverX(qz);
    const s0 = terrain.riverS(qz);
    const dw = Math.min(Math.abs(qx - c0 - s0), Math.abs(qx - c0 + s0));
    const g0 = terrain.groundX ? terrain.groundX(qz) : c0; // the flight line, where the river is off it
    const dg = g0 === c0 ? 1e9 : Math.abs(qx - g0);
    const dens = forest * sst(0.28, 0.62, noise2(qx * 0.017 + ter2[2] + 3,
      qz * 0.017 + ter2[2] + 3)
      + (forest - 0.5) * 0.4);
    if (hh > dens) return null;
    if (dw < ter[3] * 1.45 || dg < ter[3] * 1.45) return null;
    const pair = FLORA[row ?? (cellHash(cx, cy, 13) < blend.w ? blend.B.flora : blend.A.flora)].f;
    const kind = cellHash(cx, cy, 11) < pair[0] - 0.5 * sst(ter[3] * 5, ter[3] * 1.8, dw)
      ? pair[1] : pair[2];
    const h = terrain.height(qx, qz, HEIGHT_OCT);
    if (h < WATER_LEVEL + 0.3) return null;
    const hx = terrain.height(qx + SLOPE_STEP, qz, SLOPE_OCT);
    const hz = terrain.height(qx, qz + SLOPE_STEP, SLOPE_OCT);
    const ny = SLOPE_STEP / Math.hypot(h - hx, SLOPE_STEP, h - hz);
    if (ny < 0.8 || h > ter2[1] - 2) return null;
    const size = (1.8 + 2.6 * cellHash(cx, cy,
      3.1)) * (0.75 + 0.5 * dens) * pair[3] * sizeOf(kind);
    if (inLane(qx, qz, size)) return null;
    return {
      x: qx, y: h - (name === 'far' ? 0.2 : SINK), z: qz, kind, size, turn: hh * TAU,
      tint: cellHash(cx, cy, 2), snow: sst(ter2[1] - 9, ter2[1] - 2, h),
    };
  };
}

/** What plants the spires' grid on `terrain`: the spires of a cell (one, or a cluster of broken columns), or null. `ask` forces a look. */
function spirePlanter(terrain, lane, ask) {
  const { ter, ter2 } = terrain.params;
  const inLane = laneOf(terrain, lane);
  /** Whether (x, z) lies in the water or on its bank, or in the flight line where the river is off it. */
  const onBank = (x, z) => {
    const c = terrain.riverX(z);
    const s = terrain.riverS(z);
    const g = terrain.groundX ? terrain.groundX(z) : c;
    return Math.min(Math.abs(x - c - s), Math.abs(x - c + s)) < ter[3] * 2.6 || (g !== c && Math.abs(x - g) < ter[3] * 2.6);
  };
  return (cx, cy, qx, qz, hh) => {
    const blend = terrain.blendAt(qz);
    const spires = blend.c[1];
    if (hh > spires * 0.3 || onBank(qx, qz)) return null;
    const h = terrain.height(qx, qz, HEIGHT_OCT);
    if (h < WATER_LEVEL + 0.3) return null;
    const size = (9 + cellHash(cx, cy, 5) * 20) * (0.6 + 0.6 * spires);
    const world = cellHash(cx, cy, 13) < blend.w ? blend.B : blend.A;
    if (inLane(qx, qz, 0.4 * size)) return null;
    const pick = spireOf(world, ter2[1]);
    const form = ask?.form ?? pick.form;
    const look = form * 4 + (ask?.cover ?? pick.cover);
    const list = [{
      x: qx, y: h - 2, z: qz, kind: 7, size, turn: hh * TAU, tint: cellHash(cx, cy, 9), snow: 0,
      look,
    }];
    if (form !== 2) return list;
    // broken columns stand in a cluster of three to five, each its own size, turn and break
    const pieces = 3 + Math.floor(cellHash(cx, cy, 14) * 2.999);
    for (let p = 1; p < pieces; p++) {
      const ang = (p / pieces + 0.3 * cellHash(cx, cy, 15 + p)) * TAU + hh * TAU;
      const reach = size * (0.18 + 0.12 * cellHash(cx, cy, 20 + p));
      const px = qx + Math.cos(ang) * reach;
      const pz = qz + Math.sin(ang) * reach;
      const ph = terrain.height(px, pz, HEIGHT_OCT);
      if (ph < WATER_LEVEL + 0.3 || onBank(px, pz)) continue;
      list.push({
        x: px, y: ph - 2, z: pz, kind: 7, size: size * (0.45 + 0.5 * cellHash(cx, cy, 30 + p)),
        turn: cellHash(cx, cy, 40 + p) * TAU, tint: cellHash(cx, cy, 50 + p), snow: 0, look,
      });
    }
    return list;
  };
}

/** What plants the grid `name`: a tree, a list of spires or null for a cell. */
const planterOf = (name, terrain, row, lane, ask) => (name === 'spire' ? spirePlanter(terrain, lane, ask) : planter(name, terrain, row, lane));

/**
 * What the grids' cells hold, kept from one planting to the next: where a cell's tree would stand, its two
 * hashes, and the tree itself (a list in the spires' grid, null: none) once it was asked for. A cell belongs to the ground, not to the camera, so its tree
 * is the same as long as the land under it is; the camera brings a few cells a step. A grid is a square of cells that wraps
 * round, so the cells just left make room for the ones just come to. The land's slow drift moves all of them a little: they
 * are looked at again a few at a time (`renew`). `left` is how many new cells the plantings may still work out; `whole` turns
 * false when one had to leave some out.
 */
export function keptCells() {
  const grids = {};
  for (const name of Object.keys(GRIDS)) {
    const { n } = GRIDS[name];
    grids[name] = {
      n,
      cx: new Int32Array(n * n).fill(NO_CELL),
      cy: new Int32Array(n * n),
      at: new Float64Array(n * n * 4),
      tree: new Array(n * n),
      next: 0,
      owed: 0,
      land: null,
      drift: 0,
      row: null,
      lane: false,
      ask: null,
    };
  }
  return {
    left: Infinity,
    whole: true,
    /** The grid `name` over `terrain`: its trees are let go when the land is another one. When it has drifted they are owed a new
     * look and stand as they stood until `renew` takes it. */
    grid(name, terrain, row, lane, ask = null) {
      const grid = grids[name];
      const drift = terrain.morph?.key ?? 0;
      if (grid.land !== terrain || grid.row !== row || grid.lane !== lane || grid.ask !== ask) {
        grid.tree.fill(undefined);
        Object.assign(grid, { land: terrain, drift, row, lane, ask, owed: 0 });
      } else if (grid.drift !== drift) {
        grid.drift = drift;
        grid.owed = grid.tree.length;
      }
      return grid;
    },
    /** Look again at up to `count` of the trees the land's drift moved. Whether that was the last of the grid's. */
    renew(name, terrain, row, lane, count, ask = null) {
      const grid = this.grid(name, terrain, row, lane, ask);
      if (grid.owed === 0) return false;
      const treeOf = planterOf(name, terrain, row, lane, ask);
      const { at, tree } = grid;
      for (let left = count; left > 0 && grid.owed > 0; grid.owed--) {
        const slot = grid.next;
        grid.next = (slot + 1) % tree.length;
        if (tree[slot] === undefined) continue;
        tree[slot] = treeOf(grid.cx[slot], grid.cy[slot], at[slot * 4], at[slot * 4 + 1], at[slot * 4 + 2]);
        left--;
      }
      return grid.owed === 0;
    },
  };
}

/**
 * The trees of the three grids around the camera at `cam` (x, z) looking along `forward` (unit x,
 * z): for each cell in a fixed shuffled order, the first `share` of them (0 to 1, the budget's
 * thinning), the tree the cell holds if any. Near trees stand to 84 units, far ones from 70 to
 * 250, spires out to 330. A tree is dropped in the water or on its bank (within 1.45 river widths
 * of a channel), on steep ground (slope under 0.8) or above the snow line, and by the forest's
 * density at the cell. `row` (a row of the flora table, or null) plants that row's pair in every
 * world. `lane` keeps the flight line itself clear too, by the tree's own crown: where a river
 * splits round an island the line runs over the island, and the trees stand to both sides of it.
 * `kept` (`keptCells()`) keeps the cells' trees for the next call: the same trees, for the cost of the new cells, of which it may
 * bound the number (`left`, `whole`).
 */
export function treesAround(terrain, seed, cam, forward, share = 1, only = ['near', 'far',
  'spire'], row = null, ask = null, lane = false, kept = null) {
  const result = { near: [], far: [], spires: [] };
  for (const name of only) {
    const grid = GRIDS[name];
    const order = cellOrder(name);
    const count = Math.floor(order.length * clamp(name === 'spire' ? Math.max(share, 0.5) : share));
    const ox = Math.round((cam.x + forward.x * grid.ahead) / grid.snap) * grid.snap;
    const oz = Math.round((cam.z + forward.z * grid.ahead) / grid.snap) * grid.snap;
    const cells = kept?.grid(name, terrain, row, lane, ask) ?? null;
    const treeOf = planterOf(name, terrain, row, lane, ask);
    const baseX = Math.floor(ox / grid.sp + 0.5);
    const baseY = Math.floor(oz / grid.sp + 0.5);
    for (let index = 0; index < count; index++) {
      const [ci, cj] = order[index];
      const cx = baseX + ci;
      const cy = baseY + cj;
      let slot = 0;
      let at = PLACE;
      if (cells) {
        const { n } = cells;
        slot = mod(cx, n) + mod(cy, n) * n;
        at = cells.at;
      }
      if (!cells) {
        placeOf(cx, cy, grid.sp, at, 0);
      } else if (cells.cx[slot] !== cx || cells.cy[slot] !== cy) {
        cells.cx[slot] = cx;
        cells.cy[slot] = cy;
        cells.tree[slot] = undefined;
        placeOf(cx, cy, grid.sp, at, slot * 4);
      }
      const qx = at[slot * 4];
      const qz = at[slot * 4 + 1];
      const hh = at[slot * 4 + 2];
      const edge = at[slot * 4 + 3];
      const dxc = qx - cam.x;
      const dzc = qz - cam.z;
      const dc = Math.hypot(dxc, dzc);
      if (dc > grid.reach || dxc * forward.x + dzc * forward.z < -14) continue;
      if (name === 'far' ? dc < grid.inner + edge : name === 'near' && dc > grid.reach - edge) {
        continue;
      }
      let tree = cells?.tree[slot];
      if (tree === undefined) {
        if (cells) {
          if (kept.left <= 0) {
            kept.whole = false;
            continue;
          }
          kept.left--;
        }
        tree = treeOf(cx, cy, qx, qz, hh);
        if (cells) cells.tree[slot] = tree;
      }
      if (tree === null) continue;
      if (name === 'spire') {
        for (let p = 0; p < tree.length && result.spires.length < SPIRE_MAX; p++) result.spires.push(tree[p]);
      } else (name === 'far' ? result.far : result.near).push(tree);
    }
  }
  return result;
}

/** The kinds `terrain` plants from `z` on (the flight goes toward lower z), as far as the far trees stand and a slow first compile lets the flight come. */
export function kindsAhead(terrain, z, row = null) {
  const kinds = new Set();
  for (let far = 0; far <= GRIDS.far.reach + COMING; far += 10) {
    const { A, B, w } = terrain.blendAt(z - far);
    for (const [on, world] of [[w < 1, A], [w > 0, B]]) if (on) for (const kind of FLORA[row ?? world.flora].f.slice(1, 3)) kinds.add(kind);
  }
  return kinds;
}

const unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((c) => c / l); };
const crossed = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const along3 = (p, ...terms) => p.map((v, i) => terms.reduce((sum, [d, k]) => sum + d[i] * k, v));

/** The turned profiles of the kinds: (radius, height) per ring, rings from the foot up. */
const PROFILES = {
  5: [[0, 0], [0.2, 0.03], [0.3, 0.14], [0.27, 0.45], [0.14, 0.72], [0, 1], [0, 1], [0, 1]],
  // a mushroom: a stem (rings 0 to 3) under a wide cap
  8: [[0, 0], [0.12, 0], [0.1, 0.35], [0.14, 0.5], [0.95, 0.46], [0.8, 0.72], [0.4, 0.92], [0, 1]],
  // a lightpost: a thin pole (rings 0 to 4) under a lamp, a drop of light
  11: [[0, 0], [0.07, 0], [0.04, 0.12], [0.028, 0.78], [0.05, 0.81], [0.135, 0.875], [0.12, 0.945],
    [0, 1]],
  // a cactus: a fat column with a rounded top
  12: [[0, 0], [0.2, 0], [0.22, 0.12], [0.2, 0.45], [0.2, 0.75], [0.17, 0.9], [0.1, 0.98], [0, 1]],
};

/** How many of a turned kind's rings from the foot are its stem (`bark` 1); two where not named. */
const STEMS = Object.freeze({ 8: 4, 11: 5, 12: 0 });

/** The rings of a turned shape, the corners round one of a crystal, and those of a plant, which is round. */
export const LATHE = Object.freeze({ rings: 8, around: 6, round: 14 });
const aroundOf = (kind) => (kind === 5 ? LATHE.around : LATHE.round);

/** The way a shape looks at each of its corners: the mean of the faces that meet there, turned out from the axis. */
function smoothOf(position, index) {
  const out = new Array(position.length).fill(0);
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => index[i + k] * 3);
    const at = (k) => [position[k], position[k + 1], position[k + 2]];
    const [p, q, r] = [at(a), at(b), at(c)];
    const n = crossed(q.map((v, k) => v - p[k]), r.map((v, k) => v - p[k]));
    for (const k of [a, b, c]) for (let m = 0; m < 3; m++) out[k + m] += n[m];
  }
  for (let i = 0; i < out.length; i += 3) {
    const n = Math.hypot(out[i], out[i + 1], out[i + 2]);
    for (let m = 0; m < 3; m++) out[i + m] = n > 1e-9 ? out[i + m] / n : m === 1 ? 1 : 0;
  }
  return out;
}

/**
 * The turned shape of `kind` (5 crystal, 8 mushroom, 11 lightpost, 12 cactus): `{ position, bark, out }` as flat arrays, 8 rings of 6 corners (a crystal) or
 * 14; `bark` is 1 on the stem (a crystal's two lowest rings, a mushroom's stem, a lightpost's pole); `out` the way it looks at a corner (a crystal has
 * none: its faces are flat). A mushroom's cap is not quite round, a cactus is ribbed.
 */
export function lathe(kind) {
  const profile = PROFILES[kind] ?? PROFILES[5];
  const rng = mulberry(hashStr(`lathe:${kind}`));
  const around = aroundOf(kind);
  const position = [];
  const bark = [];
  for (let r = 0; r < LATHE.rings; r++) {
    const [radius, y] = profile[r];
    for (let a = 0; a < around; a++) {
      const lumpy = kind === 8 ? 0.95 + 0.1 * rng() : kind === 12 ? 1 - 0.17 * (a % 2) : 1;
      const angle = (a * TAU) / around;
      position.push(Math.cos(angle) * radius * lumpy, y, Math.sin(angle) * radius * lumpy);
      bark.push(r < (STEMS[kind] ?? 2) ? 1 : 0);
    }
  }
  return { position, bark, out: kind === 5 ? null : smoothOf(position, turnedIndex(LATHE.rings, around)) };
}

/** A ribbon's path at `t` for branch `b` of a bare tree, a palm, kelp, a cable or a cactus's arms: its centre and half-width. */
function ribbonPoint(kind, b, t, hh) {
  const a = b * 2.39996 + hh * TAU;
  const d = [Math.cos(a), Math.sin(a)];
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
    if (b < 0.5) return { p: [d[0] * 0.05 * t * t, t * 0.74, d[1] * 0.05 * t * t], // over the highest branch's foot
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
  const lean = [Math.cos(hh * TAU) * 0.24, Math.sin(hh * TAU) * 0.24];
  if (b < 0.5) return { p: [lean[0] * t * t, t, lean[1] * t * t], w: 0.045 * (1 - 0.3 * t) };
  return {
    p: [lean[0] + d[0] * t * 0.58, 1 + 0.16 * t - 0.55 * t * t, lean[1] + d[1] * t * 0.58],
    w: 0.11 * Math.sin(Math.PI * Math.min(t * 1.12, 1)) + 0.006,
  };
}

/** Branches a ribbon kind has and the steps along each. */
const RIBBONS = Object.freeze({ branches: 8, steps: 6 });

/**
 * The trunk of a bare tree and a palm: rings of `around` corners along the trunk's path, each `[t, wide]`, its place up the
 * path (under 0: below the foot) and its width against the path's own. The foot spreads into roots, from over the depth the
 * smallest tree is sunk to, that go on under the ground, so a slope never shows the trunk's end; the top closes among the
 * branches. `roots`: how much further every other corner of the foot reaches.
 */
export const TRUNK = Object.freeze({
  around: 8,
  rings: Object.freeze([[-0.22, 2.3], [0, 2], [0.12, 1.45], [0.24, 1.08], [0.55, 0.95], [0.88, 0.8], [1.02, 0.1]]),
  roots: 0.18,
});

/** The trunk of ribbon kind `k`: `{ position, bark, index }`, its corners counted from `start`. */
function trunkOf(k, hh, start) {
  const rng = mulberry(hashStr(`trunk:${k}`));
  const { around, rings } = TRUNK;
  const position = [];
  const bark = [];
  for (const [t, wide] of rings) {
    const { p, w } = ribbonPoint(k, 0, t, hh);
    const root = Math.max(0, 1 - Math.max(t, 0) / 0.24) * TRUNK.roots;
    for (let a = 0; a < around; a++) {
      const angle = (a * TAU) / around + t * 0.5;
      const r = w * wide * (0.9 + 0.2 * rng()) * (a % 2 ? 1 : 1 + root);
      position.push(p[0] + Math.cos(angle) * r, p[1], p[2] + Math.sin(angle) * r);
      // a bare tree's bark goes from the dark foot to the branches' own colour; a palm's is bark to the top
      bark.push(k === 3 ? Math.min(1, Math.max(0, 1 - t * 1.1)) : 1);
    }
  }
  return { position, bark, index: turnedIndex(rings.length, around).map((i) => i + start) };
}

/**
 * The ribbons of kind 3 (bare), 4 (palm), 9 (kelp strands), 10 (cable arcs) or
 * 12 (a cactus's arms): `{ position, index, bark }`, each branch two crossed strips along its path,
 * the width across a plane through the branch and the vertical. The trunk of the first two is a
 * round one (`TRUNK`); `bark` is 1 on it, falling to 0 up a bare tree's.
 */
export function ribbons(kind) {
  const hh = 0.37;
  const position = [];
  const bark = [];
  const index = [];
  for (let b = 0; b < RIBBONS.branches; b++) {
    if (b === 0 && (kind === 3 || kind === 4)) {
      const trunk = trunkOf(kind, hh, position.length / 3);
      position.push(...trunk.position);
      bark.push(...trunk.bark);
      index.push(...trunk.index);
      continue;
    }
    // a tree's branch is as wide at its foot as along it: its strips stand across the way it goes, not across its place, which
    // at the foot is the trunk's own axis and pinched it to a point
    const from = ribbonPoint(kind, b, 0, hh).p;
    const to = ribbonPoint(kind, b, 1, hh).p;
    const way = kind === 3 || kind === 4 ? [to[0] - from[0], to[2] - from[2]] : null;
    for (let plane = 0; plane < 2; plane++) {
      const start = position.length / 3;
      let any = false;
      for (let j = 0; j <= RIBBONS.steps; j++) {
        const t = j / RIBBONS.steps;
        const { p, w } = ribbonPoint(kind, b, t, hh);
        if (w <= 0) continue;
        any = true;
        const heading = way ?? (Math.hypot(p[0], p[2]) > 1e-3 ? [p[0], p[2]] : [1, 0]);
        const norm = Math.hypot(...heading);
        const side = plane === 0
          ? [-heading[1] / norm, 0, heading[0] / norm] : [0, 1, 0];
        const wide = w * (kind === 3 && b > 0 ? 1.6 : 1);
        for (const e of [-1, 1]) {
          position.push(p[0] + side[0] * wide * e, p[1] + side[1] * wide * e,
            p[2] + side[2] * wide * e);
          bark.push(0);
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

/** The kinds with leaves: a trunk, a dark heart that fills the crown, and what grows on it as cards whose leaves the shader cuts out. */
export const LEAFY = Object.freeze([0, 1, 2, 6]);

/** The twelve corners and twenty faces of a heart's ball. */
const BALL = (() => {
  const g = (1 + Math.sqrt(5)) / 2;
  const s = Math.hypot(1, g);
  const at = [[-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1]];
  return {
    at: at.map((p) => p.map((v) => v / s)),
    index: [0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8, 3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9,
      4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1],
  };
})();

/** How far a pine's boughs reach at a share `y` of its height. */
const boughReach = (y) => 0.35 * Math.max(1 - y, 0) ** 0.8 + 0.03;

/**
 * The grown shape of a leafy kind (0 pine, 1 cypress, 2 broadleaf, 6 willow), its height about 1: `{ position, index, bark, leaf, out, mid }`. `leaf` is
 * `(u, v, own, deep)` a corner: its place on its card (-1 to 1), the card's own number (0 to 1) and how far out in the crown it is (0 at the axis, 1
 * outermost; under 0: the heart, which nothing is cut out of); `out` the way the crown looks there, round as a whole, so no card is lit as a flat one;
 * `mid` the middle of the part the corner belongs to, about which it grows or goes (wood: itself).
 */
export function crown(kind) {
  const rng = mulberry(hashStr(`crown:${kind}`));
  const some = (a, b) => a + (b - a) * rng();
  const shape = { position: [], index: [], bark: [], leaf: [], out: [], mid: [] };
  const corner = (p, bark, leaf, out, mid = p) => {
    shape.position.push(...p);
    shape.mid.push(...mid);
    shape.bark.push(bark);
    shape.leaf.push(...leaf);
    shape.out.push(...unit(out));
    return shape.bark.length - 1;
  };
  /** Wood along a path of `[place, radius]`. */
  const wood = (path, around) => {
    const start = shape.bark.length;
    for (const [p, r] of path) {
      for (let a = 0; a < around; a++) {
        const d = [Math.cos((a * TAU) / around), 0, Math.sin((a * TAU) / around)];
        corner(along3(p, [d, r * some(0.85, 1.15)]), 1, [0, 0, 0, 1], d);
      }
    }
    shape.index.push(...turnedIndex(path.length, around).map((i) => i + start));
  };
  const heart = (c, r, middle) => {
    const start = shape.bark.length;
    for (const d of BALL.at) {
      const p = c.map((v, i) => v + d[i] * r[i]);
      corner(p, 0, [0, 0, 0, -1], p.map((v, i) => v - middle[i]), c);
    }
    shape.index.push(...BALL.index.map((i) => i + start));
  };
  /** A card at `p` along the axes `x` and `y`, `w` and `h` its half sizes; it is lit as a bulge of the crown, not as a plane. */
  const card = (p, x, y, w, h, out, deep) => {
    const own = rng();
    const at = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => corner(along3(p, [x, u * w], [y, v * h]), 0, [u, v, own, deep], along3(out, [x, 0.4 * u], [y, 0.4 * v]), p));
    shape.index.push(at[0], at[1], at[2], at[0], at[2], at[3]);
  };
  /** The parts from `from` on (`size` numbers of the index each) sorted: the outermost first, so what they hide is not made out. */
  const outerFirst = (from, size) => {
    const parts = [];
    for (let i = from; i < shape.index.length; i += size) parts.push(shape.index.slice(i, i + size));
    const off = (part) => { const m = shape.position.slice(part[0] * 3, part[0] * 3 + 3); return Math.hypot(m[0], (m[1] - 0.55) * 0.9, m[2]); };
    shape.index.length = from;
    for (const part of parts.sort((a, b) => off(b) - off(a))) shape.index.push(...part);
  };
  const anyWay = () => unit([some(-1, 1), some(-1, 1), some(-1, 1)]);
  /** Bunches of leaves all over the balls `lobes`, each `[middle, radii]`, but not where they lie in one another. */
  const bunches = (lobes, middle, count, size) => {
    for (const [c, r] of lobes) heart(c, r.map((v) => v * 0.62), middle);
    const first = shape.index.length;
    lobes.forEach(([c, r], which) => {
      const turn = some(0, TAU);
      for (let k = 0; k < count; k++) {
        const y = 1 - (2 * k + 1) / count;
        const round = Math.sqrt(1 - y * y);
        const d = [Math.cos(k * 2.39996 + turn) * round, y, Math.sin(k * 2.39996 + turn) * round];
        const p = c.map((v, i) => v + d[i] * r[i] * some(0.74, 0.96));
        const inside = lobes.some(([c2, r2], i) => i !== which && Math.hypot(...p.map((v, j) => (v - c2[j]) / r2[j])) < 0.66);
        if (inside || y < -0.72) continue;
        const n = unit(along3(d.map((v) => v * 0.75), [anyWay(), 0.8]));
        const x = unit(crossed(n, anyWay()));
        const wide = ((r[0] + r[1]) / 2) * size * some(0.8, 1.15);
        card(p, x, crossed(n, x), wide, wide, unit(along3(d.map((v) => v * 0.55), [unit(p.map((v, i) => v - middle[i])), 0.6])), clamp(Math.hypot(p[0], p[2]) * 1.1 + 0.45 * d[1] + 0.35, 0.15, 1));
      }
    });
    outerFirst(first, 6);
  };
  if (kind === 0) {
    wood([[[0, -0.1, 0], 0.045], [[0, 0.08, 0], 0.03], [[0.006, 0.5, 0], 0.02], [[0, 1, 0], 0.003]], 6);
    // its heart: a slender dark cone, so that the sky is seen between the boughs and not through the tree
    const start = shape.bark.length;
    for (const y of [0.13, 0.4, 0.68, 0.94]) {
      for (let a = 0; a < 6; a++) {
        const d = [Math.cos((a * TAU) / 6 + y * 3), 0, Math.sin((a * TAU) / 6 + y * 3)];
        corner(along3([0, y, 0], [d, boughReach(y) * 0.34]), 0, [0, 0, 0, -1], [d[0], 0.4, d[2]], [0, y, 0]);
      }
    }
    shape.index.push(...turnedIndex(4, 6).map((i) => i + start));
    // boughs in uneven tiers: each a roof with its ridge up, long and hanging below, short and rising at the top
    const tiers = [7, 7, 7, 6, 6, 6, 5, 5, 4, 4, 3];
    tiers.forEach((count, tier) => {
      const turn = tier * 2.39996;
      for (let b = 0; b < count; b++) {
        const y = 0.13 + 0.82 * (tier / (tiers.length - 1)) ** 0.94 + some(-0.028, 0.028);
        const a = turn + ((b + some(-0.22, 0.22)) * TAU) / count;
        const d = [Math.cos(a), 0, Math.sin(a)];
        const x = [-d[2], 0, d[0]];
        const long = boughReach(y) * some(0.74, 1.2);
        const sag = 0.5 * (1 - y) + 0.12 + some(-0.1, 0.1);
        const own = rng();
        const at = (t, u, w) => corner(along3([0, y + long * (0.14 * t - sag * t * t) - Math.abs(u) * w * 0.5, 0], [d, long * t], [x, u * w]), 0,
          [u, t * 2 - 1, own, t], [d[0] + x[0] * u * 0.6, 0.75, d[2] + x[2] * u * 0.6], [0, y, 0]);
        const foot = at(0, 0, 0);
        const rows = [[0.5, long * 0.52], [1.04, long * 0.44]].map(([t, w]) => [-1, 0, 1].map((u) => at(t, u, w)));
        shape.index.push(foot, rows[0][0], rows[0][1], foot, rows[0][1], rows[0][2]);
        for (const i of [0, 1]) shape.index.push(rows[0][i], rows[1][i], rows[0][i + 1], rows[0][i + 1], rows[1][i], rows[1][i + 1]);
      }
    });
  } else if (kind === 1) {
    const wide = (y) => 0.2 * Math.sin(Math.PI * clamp((y + 0.06) / 1.12) ** 0.72) ** 0.8;
    wood([[[0, -0.1, 0], 0.055], [[0, 0.16, 0], 0.035]], 6);
    for (const [y, h] of [[0.27, 0.2], [0.5, 0.24], [0.74, 0.22]]) heart([0, y, 0], [wide(y) * 0.8, h, wide(y) * 0.8], [0, y, 0]);
    // tufts that lie against it and rise, each a little out of the line
    const count = 40;
    for (let k = 0; k < count; k++) {
      const y = 0.12 + 0.8 * ((k + 0.5) / count) + some(-0.02, 0.02);
      const a = k * 2.39996;
      const d = [Math.cos(a), 0, Math.sin(a)];
      const yaw = some(-0.9, 0.9);
      const x = [-d[2] * Math.cos(yaw) + d[0] * Math.sin(yaw), 0, d[0] * Math.cos(yaw) + d[2] * Math.sin(yaw)];
      const up = unit([d[0] * some(-0.08, 0.3), 1, d[2] * some(-0.08, 0.3)]);
      card(along3([0, y, 0], [d, wide(y) * some(0.68, 1)]), x, up, some(0.06, 0.09), some(0.11, 0.16), unit([d[0], 0.35, d[2]]), clamp(0.35 + 0.65 * y));
    }
  } else if (kind === 2) {
    wood([[[0.02, -0.1, 0], 0.075], [[0, 0.06, 0], 0.048], [[-0.015, 0.3, 0.01], 0.036], [[0, 0.56, 0], 0.02]], 7);
    const middle = [0, 0.56, 0];
    const lobes = [[[0.02, 0.78, -0.01], [0.23, 0.2, 0.22]]];
    for (let k = 0; k < 6; k++) {
      const a = k * 2.39996 + 0.4;
      const far = some(0.2, 0.31);
      const r = some(0.155, 0.225);
      lobes.push([[Math.cos(a) * far, some(0.44, 0.7), Math.sin(a) * far], [r * 1.12, r * 0.9, r * 1.12]]);
    }
    for (const [c] of lobes.slice(1, 5)) wood([[[-0.01, 0.26, 0.005], 0.022], [along3(c, [[0, 1, 0], -0.04]), 0.01]], 3);
    bunches(lobes, middle, 12, 0.86);
  } else {
    wood([[[-0.02, -0.1, 0], 0.085], [[0, 0.06, 0], 0.055], [[0.02, 0.38, 0], 0.042], [[0, 0.72, 0], 0.022]], 7);
    const middle = [0, 0.7, 0];
    const lobes = [[[0, 0.86, 0], [0.24, 0.16, 0.23]]];
    for (let k = 0; k < 5; k++) {
      const a = k * 2.39996 + 1.1;
      const far = some(0.17, 0.25);
      lobes.push([[Math.cos(a) * far, some(0.72, 0.84), Math.sin(a) * far], [some(0.16, 0.2), some(0.12, 0.16), some(0.16, 0.2)]]);
    }
    bunches(lobes, middle, 9, 1);
    // its curtains: strips that go out over the crown's rim and hang, the outer ones lower
    const count = 20;
    for (let k = 0; k < count; k++) {
      const a = k * 2.39996;
      const d = [Math.cos(a), 0, Math.sin(a)];
      const yaw = some(-0.6, 0.6);
      const x = [-d[2] * Math.cos(yaw) + d[0] * Math.sin(yaw), 0, d[0] * Math.cos(yaw) + d[2] * Math.sin(yaw)];
      const far = some(0.24, 0.43);
      const top = 0.98 - far * 0.55 + some(-0.04, 0.04);
      const low = some(0.1, 0.36);
      const own = rng();
      const rows = [0, 0.42, 1].map((t) => [-1, 1].map((u) => corner(
        along3([0, top + (low - top) * t, 0], [d, far * (0.72 + 0.3 * Math.sin(Math.min(t * 2.2, 1) * Math.PI * 0.5) + 0.04 * t)], [x, u * 0.115]), 0,
        [u, t * 2 - 1, own, 2 + t], [d[0], 0.25, d[2]], along3([0, top, 0], [d, far]),
      )));
      for (const i of [0, 1]) shape.index.push(rows[i][0], rows[i + 1][0], rows[i][1], rows[i][1], rows[i + 1][0], rows[i + 1][1]);
    }
  }
  return shape;
}

/** The width of the rings the trees are sorted into, the nearest first, units. */
const RING = 5.5;
/** Within how many units a crown has all its cards, and from where on the fewest. */
const FULL_WITHIN = Object.freeze([6, 18]);
/** A leafy tree near the camera is a grown crown, further off a sprite. Between these distances (units) the crown grows out of the sprite's outline
 * (`crown`: none to whole), then the sprite goes inside it (`sprite`: whole to none), so none jumps. */
const NEARBY = Object.freeze({ crown: [18.5, 14.5], sprite: [15.5, 12.5] });
/** Half a far tree's sprite, in tree heights: a little under what it covers, so a tree far off stands a little taller than it grew. */
const FAR_UNIT = 0.75;
/** How far the trees' cable leans them at a whole hit: a tree of 10 units by about 18 degrees at its top. */
const LEAN = 0.45;
/** How many of a kind's trees the buffers hold. */
const NEAR_MAX = GRIDS.near.n * GRIDS.near.n;
const FAR_MAX = GRIDS.far.n * GRIDS.far.n;
const SPIRE_MAX = GRIDS.spire.n * GRIDS.spire.n;

/** The factory of the layer. */
export const floraLayer = (ctx) => {
  const { T, S, lib, sprites } = ctx;
  const u = ctx.u.to?.plants ?? ctx.u; // its cable's levels (layers.js)
  const sh = shading(ctx);
  const { env, hs2, fog, fogCol, sst: tsst } = sh;
  const {
    float, vec2, vec3, vec4, mix, sin, cos, max, abs, normalize, dot, length, pow,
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
  let fresh = true; // no wood stands on this land yet
  const GREY = vec3(0.5, 0.55, 0.6);
  const LUMA = vec3(0.2126, 0.7152, 0.0722);
  const played = plays('ground') ? crownPlay(ctx) : null;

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

  /** The height mist before a near thing, `sh.mistI` from one place on the way and not four. */
  const mistNear = (V, dist) => {
    const p = cameraPosition.add(V.mul(0.5));
    const band = exp(p.y.sub(env.mistY).div(env.mistH).pow2().negate());
    const patch = tsst(0.3, 0.75, sh.nd2(p.xz.mul(0.016).add(env.mistAt)).x);
    return S.min(float(1).sub(exp(band.mul(patch).mul(4).mul(dist).mul(0.0066).mul(env.mist).negate())), 0.8);
  };

  /** Three numbers from 0 to 1 of the cell `c`. */
  const threeOf = (c) => {
    const q = fract(vec3(c.x, c.y, c.x).mul(vec3(0.1031, 0.103, 0.0973))).toVar();
    q.addAssign(dot(q, q.yxz.add(33.33)));
    return fract(q.xxy.add(q.yzz).mul(q.zyx));
  };

  /** The leaves of a leafy kind's cards at `p` (`(u, v)` on the card, -1 to 1) of the card `own`: `(cover, one, vein)`: how much leaf there is (under a half:
   * none), the leaf's own number and how near its middle line. `px` is how much of the card a pixel holds: leaves smaller than a pixel or two run together
   * into the outline of the whole bunch, so that nothing crawls far off. `hang` is 1 on a willow's curtains. */
  const leavesOf = (kind) => Fn(([p, own, px, hang]) => {
    const { If, max: most, min: least } = S;
    const out = vec3(0, 0.5, 0).toVar();
    const seed = own.mul(91.7);
    /** What `side` of a middle line a comb of leaves covers: `s` counts them along it, `off` how far out, `long` how far each reaches. */
    const comb = (s, off, long, wide) => {
      const n = floor(s);
      const one = hs2(vec2(n.add(seed), n.mul(0.37).add(seed.mul(1.7)))).toVar();
      const reach = off.div(long.mul(one.mul(0.55).add(0.6))).toVar();
      const from = abs(fract(s).sub(0.5)).toVar();
      return vec3(select(reach.lessThan(1), wide.mul(float(1).sub(reach.mul(reach))).sub(from).mul(6).add(0.5), float(0)), one, from);
    };
    if (kind === 0) {
      // a bough: twigs to both sides of its rib, slanted to its tip, needled at their edges
      const t = p.y.mul(0.5).add(0.5).toVar();
      const u = abs(p.x).toVar();
      const wide = sin(pow(t, 0.62).mul(2.86)).mul(0.98).add(0.03).toVar();
      const s = t.mul(10).sub(u.mul(1.9)).add(select(p.x.greaterThan(0), float(0.5), float(0))).add(seed);
      const needles = abs(fract(u.mul(9)).sub(0.5)).mul(tsst(0.11, 0.03, px)).mul(0.34);
      const twig = comb(s, u, wide, float(0.56).sub(needles)).toVar();
      const rib = tsst(0.09, 0.05, u.add(t.mul(0.03)));
      const whole = tsst(0.1, -0.1, u.sub(wide.mul(hs2(vec2(floor(t.mul(5).add(seed)), seed)).mul(0.35).add(0.62))));
      const far = tsst(0.055, 0.12, px);
      out.assign(vec3(mix(most(twig.x, rib), whole, far), mix(twig.y, float(0.5), far), tsst(0.2, 0, twig.z)));
    } else if (kind === 1) {
      // a tuft: sprays that stand side by side, each to its own height
      const t = p.y.mul(0.5).add(0.5).toVar();
      const s = p.x.mul(2.6).add(sin(t.mul(3).add(seed)).mul(0.22)).add(seed);
      const one = hs2(vec2(floor(s), seed)).toVar();
      const tall = one.mul(0.45).add(0.58).mul(float(1).sub(p.x.mul(p.x).mul(0.45))).toVar();
      const up = t.div(tall).toVar();
      const scales = abs(fract(t.mul(8).add(one.mul(7))).sub(0.5)).mul(tsst(0.12, 0.03, px));
      const spray = float(0.62).sub(up.mul(up).mul(0.6)).sub(scales.mul(0.3)).sub(abs(fract(s).sub(0.5))).mul(5).add(0.5);
      const whole = tsst(0.08, -0.08, t.sub(float(0.86).sub(p.x.mul(p.x).mul(0.6)).add(one.sub(0.5).mul(0.2))));
      const far = tsst(0.07, 0.15, px);
      out.assign(vec3(mix(spray, whole, far).mul(tsst(1, 0.86, abs(p.x).sub(t.mul(-0.05)))), mix(one, float(0.5), far), scales));
    } else {
      // a bunch: leaves that lie this way and that over one another, thick in the middle and few at its rim
      const bunch = vec3(0, 0.5, 0).toVar();
      If(dot(p, p).lessThan(1.15).and(hang.lessThan(0.5)), () => {
        const far = tsst(0.055, 0.12, px).toVar();
        const best = vec3(0, 0.5, 0).toVar();
        // (two layers over one another, each leaf in a cell of its own: a pixel looks at two leaves)
        const layer = (turn, scale, shift) => {
          const q = vec2(p.x.mul(Math.cos(turn)).add(p.y.mul(Math.sin(turn))), p.y.mul(Math.cos(turn)).sub(p.x.mul(Math.sin(turn)))).mul(scale).toVar();
          const from = seed.add(shift);
          const c = floor(q.add(from)).toVar();
          const own3 = threeOf(c).toVar();
          const jump = own3.yz.sub(0.5).toVar();
          const home = c.add(0.5).sub(from).toVar();
          const d = q.sub(home).sub(jump.mul(0.24)).toVar();
          // (it points out from the bunch, more or less)
          const way = normalize(home.div(scale).add(jump.yx.mul(1.5)).add(1e-4)).toVar();
          const x = dot(d, way).mul(1.85).toVar();
          const y = abs(d.y.mul(way.x).sub(d.x.mul(way.y))).toVar();
          const leaf = float(1).sub(x.mul(x)).mul(kind === 6 ? 0.25 : 0.37).sub(y).mul(5).add(0.5);
          return vec4(leaf.mul(select(length(home).lessThan(own3.y.mul(0.34).add(0.7).mul(scale)), float(1), float(0))), own3.x, y, 0);
        };
        If(far.lessThan(1), () => {
          const top = layer(0.42, 2.3, 0).toVar();
          If(top.x.lessThan(0.5), () => { top.assign(layer(1.75, 2.7, 31.7)); });
          best.assign(vec3(top.x, top.y, tsst(0.07, 0.015, top.z)));
        });
        const whole = vec3(0, 0.5, 0).toVar();
        If(far.greaterThan(0), () => {
          const rim = sh.nd2(p.mul(3.4).add(seed)).x;
          whole.assign(vec3(tsst(0.12, -0.12, length(p).sub(rim.mul(0.6).add(0.5))), rim.mul(0.8).add(0.1), 0));
        });
        bunch.assign(mix(best, whole, far));
      });
      if (kind === 2) out.assign(bunch);
      else If(hang.greaterThan(0.5), () => {
        // a curtain: threads that hang side by side, each to its own length, small leaves to both sides
        const t = p.y.mul(0.5).add(0.5).toVar();
        const s = p.x.mul(2.5).add(sin(t.mul(4).add(seed)).mul(0.16)).add(seed).toVar();
        const one = hs2(vec2(floor(s), seed)).toVar();
        const x = fract(s).sub(0.5).toVar();
        const u = abs(x).toVar();
        const leaf = t.mul(15).add(u.mul(2.2)).add(select(x.greaterThan(0), float(0.5), float(0))).add(one.mul(9)).toVar();
        const n = hs2(vec2(floor(leaf), one.mul(71)));
        const reach = u.div(n.mul(0.2).add(0.3)).toVar();
        const near = most(float(0.44).mul(float(1).sub(reach.mul(reach))).sub(abs(fract(leaf).sub(0.5))).mul(5).add(0.5), tsst(0.07, 0.04, u));
        const far = tsst(0.06, 0.16, px);
        const ends = tsst(0.02, -0.02, t.sub(one.mul(0.5).add(0.5)));
        const threads = mix(near, tsst(0.44, 0.3, u.add(t.mul(0.08))), far).mul(ends);
        out.assign(vec3(threads, mix(n, one, far), tsst(0.1, 0, u)));
      }).Else(() => { out.assign(bunch); });
    }
    return vec3(least(out.x, 1), out.y, out.z);
  });

  /** One kind's mesh: its geometry, two buffers for the instances and a material. `spire` shapes
   * take the colour of rock. */
  function treeMesh(kind, shape, max2) {
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.BufferAttribute(new Float32Array(shape.position), 3));
    const corners = shape.position.length / 3;
    geometry.setAttribute('bark', new T.BufferAttribute(
      new Float32Array(shape.bark ?? new Array(corners).fill(0)), 1,
    ));
    const leafy = LEAFY.includes(kind);
    if (leafy) {
      geometry.setAttribute('leaf', new T.BufferAttribute(new Float32Array(shape.leaf), 4));
      geometry.setAttribute('mid', new T.BufferAttribute(new Float32Array(shape.mid), 3));
    }
    const round = Boolean(shape.out); // (the way it looks is the corners' own, not its flat faces')
    if (round) geometry.setAttribute('facing', new T.BufferAttribute(new Float32Array(shape.out), 3));
    const around = kind === 7 ? SPIRE.around : aroundOf(kind);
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
    // further off a crown is drawn with fewer and larger cards round a fuller heart: they shrink away one after another, so nothing jumps
    const grown = leafy ? (() => {
      const part = attribute('leaf', 'vec4');
      const mid = attribute('mid', 'vec3');
      const away = tsst(FULL_WITHIN[0], FULL_WITHIN[1], length(vec3(a.x, a.y, a.z).sub(cameraPosition)));
      const keep = float(1).sub(away.mul(1 - (kind === 0 ? 0.5 : 0.28)));
      const card = tsst(0, 0.1, keep.add(0.05).sub(part.z)).mul(away.mul(0.5).add(1));
      const there = tsst(NEARBY.crown[0], NEARBY.crown[1], length(vec3(a.x, a.y, a.z).sub(cameraPosition)));
      return mid.add(positionLocal.sub(mid).mul(select(part.w.lessThan(0), away.mul(0.5).add(1), card))).sub(vec3(0, 0.5, 0)).mul(there).add(vec3(0, 0.5, 0));
    })() : positionLocal;
    const local = kind === 7 ? spire.pos.mul(size) : grown.mul(size);
    const rotated = vec3(c.mul(local.x).add(s.mul(local.z)), local.y,
      c.mul(local.z).sub(s.mul(local.x)));
    const wind = sin(u.time.mul(1.1).add(a.x.mul(0.06)).add(a.z.mul(0.04)))
      .mul(u.bass.mul(0.1).add(0.05));
    const swayK = kind === 9 ? 3.5 : kind === 10 ? 0.3 : kind === 7 ? 0 : 1;
    const sway = vec3(wind.mul(0.8), 0, wind.mul(0.6)).mul(rotated.y).mul(rotated.y).mul(0.05 * swayK);
    // the trees' own cable leans them: more toward the top, a tall one by no more degrees than a middling one
    const bend = ctx.u.to?.trees?.bend;
    const lean = bend ? rotated.y.mul(rotated.y).div(rotated.y.abs().add(4)).mul(bend).mul(LEAN * Math.min(swayK, 1.5)) : null;
    const leaning = lean ? sway.add(vec3(lean.mul(0.8), 0, lean.mul(0.6))) : sway;
    // the crown breathes with the bass, bunch after bunch and tree after tree, and its leaves are never quite still; a pine's boughs dip and spring
    const leafV = leafy ? attribute('leaf', 'vec4') : null;
    const outV = round ? attribute('facing', 'vec3') : null;
    const outW = round ? vec3(c.mul(outV.x).add(s.mul(outV.z)), outV.y, c.mul(outV.z).sub(s.mul(outV.x))) : null;
    const breath = leafy ? (() => {
      const deep = max(leafV.w, 0).sub(select(leafV.w.greaterThan(1.5), float(2), float(0)));
      const wave = sin(u.time.mul(2.3).add(leafV.z.mul(9)).sub(a.x.mul(0.21)).sub(a.z.mul(0.16)));
      const stir = u.bass.mul(wave.mul(0.5).add(0.5)).mul(0.07).add(sin(u.time.mul(3.7).add(leafV.z.mul(50))).mul(0.006));
      return (kind === 0 ? vec3(0, -1, 0) : outW).mul(stir).mul(deep.mul(deep)).mul(size);
    })() : vec3(0);
    const world = vec3(a.x, a.y, a.z).add(rotated).add(leaning).add(breath);
    material.positionNode = world;
    const vW = varying(world, 'tW');
    // the height mist summed at the vertex (its noise is tens of units across, a tree a few)
    const toCam = world.sub(cameraPosition);
    // (a crown near by has little of it before it: one look half way does, and the whole haze, which only scales and adds to a colour so near, is made out
    // at the corners)
    const vMist = leafy ? null : varying(sh.mistI(toCam, length(toCam)), 'tMist');
    const haze = leafy ? (() => {
      const way = length(toCam).toVar();
      const mist = mistNear(toCam, way).toVar();
      const none = fog(vec3(0), toCam, way, world.y, mist).toVar();
      return { adds: varying(none, 'tHa'), keeps: varying(fog(vec3(1), toCam, way, world.y, mist).sub(none), 'tHk'), air: varying(fogCol(toCam.div(way)), 'tHc') };
    })() : null;
    // (a face's slope is taken from the place seen from the camera: far out, the world's own numbers are too coarse for one)
    const vE = varying(toCam, 'tE');
    const vBark = kind === 7 ? float(0) : varying(attribute('bark', 'float'), 'tB');
    const vT = kind === 7 ? varying(spireT, 'tT') : float(0);
    // a spire's smooth normal (turned with it) and the height of its foot
    const vN = kind === 7
      ? varying(vec3(c.mul(spire.nrm.x).add(s.mul(spire.nrm.z)), spire.nrm.y,
        c.mul(spire.nrm.z).sub(s.mul(spire.nrm.x))), 'tN')
      : vec3(0, 1, 0);
    const vFoot = kind === 7 ? varying(a.y, 'tFoot') : float(0);
    const vLeaf = leafy ? varying(leafV, 'tL') : null;
    const vOut = round ? varying(outW, 'tO') : null;
    const leaves = leafy ? leavesOf(kind) : null;
    const hv = b.y;
    const snow = b.z;
    material.colorNode = Fn(() => {
      // the crystal's fine banding fades by screen derivatives: made out here, in no branch
      // a tree's bands run along its own horizontal axis (from its turn), so they cross the flat faces of its short lens
      const crystalAxis = kind === 5 ? vec3(c, 0, s) : null;
      const crystalDetailK = kind === 5 ? crystalDetail(ctx, vW, crystalAxis) : null;
      // the leaves of a crown's cards: what is between them is not there
      const heart = leafy ? tsst(0, -0.5, vLeaf.w).toVar() : null;
      const wood = leafy ? tsst(0.45, 0.55, vBark).toVar() : null;
      const cut = leafy ? (() => {
        const slope = max(length(dFdx(vLeaf.xy)), length(dFdy(vLeaf.xy))).toVar();
        const found = leaves(vLeaf.xy, vLeaf.z, slope, tsst(1.4, 1.6, vLeaf.w)).toVar();
        // (the heart is thick with leaves too: it frays where it turns away, so it has no corners)
        const clump = float(0.5).toVar();
        S.If(heart.greaterThan(0.5), () => { clump.assign(sh.nd2(vec2(vW.x.add(vW.z.mul(0.7)), vW.y.sub(vW.z.mul(0.7))).mul(7)).x); });
        const facing = abs(dot(normalize(vOut), normalize(vE)));
        const thick = select(heart.greaterThan(0.5), facing.mul(2.2).sub(clump.mul(1.2)).add(0.1), wood);
        Discard(max(found.x, thick).lessThan(0.5));
        found.y.assign(mix(found.y, clump, heart));
        return found;
      })() : null;
      const V = vW.sub(cameraPosition);
      const dist = length(V);
      const vd = V.div(dist);
      let n = kind === 7 ? normalize(vN) : round ? normalize(vOut) : faceNormal(S, vE);
      if (leafy) {
        // every leaf lies its own way on the round of the crown
        const lie = vec3(cut.y, fract(cut.y.mul(57.31)), fract(cut.y.mul(311.7))).sub(0.5).mul(float(1).sub(wood)).mul(1.1);
        n = normalize(n.add(lie));
      }
      if (kind === 7) {
        // the rock's grain bumps the smooth normal along the face and up it
        const tan = normalize(vec3(n.z.negate(), 0, n.x).add(1e-4));
        const g = sh.nd2(vec2(dot(vec2(vW.x, vW.z), vec2(tan.x, tan.z)).mul(0.9), vW.y.mul(0.7)));
        n = normalize(n.sub(tan.mul(g.y).add(vec3(0, 1, 0).mul(g.z)).mul(0.12)));
      }
      if (!leafy) n = select(dot(n, vd).greaterThan(0), n.negate(), n);
      let albedo;
      // how much of the sky reaches a leaf: little in the heart, all of it at the tips
      const open = leafy ? mix(max(vLeaf.w.sub(tsst(1.4, 1.6, vLeaf.w).mul(1.5)), 0).mul(0.75).add(0.25), float(0.42), heart).toVar() : null;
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
        if (leafy) {
          // no two leaves alike: lighter ones and darker ones, the young ones at the tips toward the scene's second light
          const young = tsst(0.6, 1, cut.y).mul(open).mul(hv.mul(0.45).add(0.12));
          const own = mix(leaf, mix(env.lightC, env.light2C, hv).mul(length(leaf)).mul(0.9), young).mul(cut.y.mul(0.75).add(0.62)).mul(cut.z.mul(0.3).add(1));
          const grain = float(0.5).toVar();
          S.If(wood.greaterThan(0.5), () => { grain.assign(sh.nd2(vec2(vW.x.add(vW.z).mul(9), vW.y.mul(2.2))).x); });
          albedo = mix(mix(own, leaf.mul(cut.y.mul(1.3).add(0.2)), heart), BARK.mul(env.albT).mul(grain.mul(1.3).add(0.6)), wood);
        } else albedo = mix(leaf, BARK.mul(env.albT), vBark);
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
        // (the light goes a little way into a crown, so its shade begins softly)
        const dif = leafy ? max(dot(n, env.sunDir).mul(0.75).add(0.25), 0).mul(open) : max(dot(n, env.sunDir), 0);
        const lit = env.sunC.mul(env.sunI);
        const shade = open ?? float(1);
        col = albedo.mul(lit.mul(dif).mul(1.4).add(env.ambC.mul(n.y.mul(0.5).add(0.35)).mul(shade))
          .add(env.zenC.mul(0.9).add(env.horC.mul(0.5)).mul(n.y.mul(0.6).add(0.4)).mul(shade)));
        // (against the sun the thin outer leaves are lit through)
        const thru = leafy ? open.mul(open).mul(float(1).sub(max(heart, wood))).mul(2.2) : float(0.8);
        col = col.add((haze?.air ?? fogCol(vd)).mul(pow(float(1).sub(max(dot(n, vd.negate()), 0)), 3)).mul(0.25).mul(shade))
          .add(albedo.mul(lit).mul(pow(max(dot(vd, env.sunDir), 0), 4)).mul(thru));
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
      // (the light of the pattern comes from inside the crown: each leaf lets its own share of it through, the outermost least)
      const through = leafy ? cut.y.mul(1.1).add(0.3).mul(open.mul(-0.55).add(1.15)) : float(1);
      if (played && kind !== 7) col = played(col, hv, pow(float(1).sub(max(dot(n, vd.negate()), 0)), 2), float(1).sub(vBark).mul(through));
      if (kind === 7) {
        // haze pools at a spire's foot (a few units of it, more with the distance)
        col = mix(col, fogCol(vd).mul(1.15),
          tsst(5, 0, vW.y.sub(vFoot).sub(2)).mul(float(1).sub(exp(dist.mul(-0.012)))).mul(0.4));
      }
      return vec4(lib.frost(haze ? col.mul(haze.keeps).add(haze.adds) : fog(col, V, dist, vW.y, vMist), u.frost).mul(u.fade), 1);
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

  // the kinds: leafy ones, turned ones, ribbon ones (a cactus has two of them)
  const meshes = [];
  for (const kind of LEAFY) meshes.push(treeMesh(kind, crown(kind), NEAR_MAX));
  for (const kind of [5, 8, 11, 12]) meshes.push(treeMesh(kind, lathe(kind), NEAR_MAX));
  for (const kind of [3, 4, 9, 10, 12]) {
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
    const sizeNow = plants ? size : { element: (i) => {
      const at = where.element(i);
      return size.element(i).mul(tsst(NEARBY.sprite[1], NEARBY.sprite[0], length(at.xyz.sub(cameraPosition))));
    } };
    // it moves as the near ones do (`treeMesh`): the wind and the trees' cable lean it, more toward the top (`moved.x`, of its own height at the top), and its
    // crown swells with the bass, tree after tree (`moved.y`). Half of the lean is the quad's, so a leaning top stays on it
    const moved = plants ? null : (() => {
      const at = where.element(instanceIndex);
      const tall = size.element(instanceIndex).div(1.7);
      const V = at.xyz.sub(cameraPosition);
      const right = normalize(vec3(V.z.negate(), 0, V.x));
      const wind = sin(u.time.mul(1.1).add(at.x.mul(0.06)).add(at.z.mul(0.04))).mul(u.bass.mul(0.1).add(0.05));
      const bend = ctx.u.to?.trees?.bend;
      const push = bend ? wind.mul(0.05).add(bend.mul(LEAN).div(tall.add(4))) : wind.mul(0.05);
      const lean = push.mul(tall).mul(right.x.mul(0.8).add(right.z.mul(0.6)));
      const swell = sin(u.time.mul(2.3).sub(at.x.mul(0.21)).sub(at.z.mul(0.16))).mul(0.5).add(0.5).mul(u.bass).mul(0.06);
      return { lean, swell, by: right.mul(lean).mul(tall).mul(0.5) };
    })();
    const sprite = sprites.make({
      count: FAR_MAX, position: plants ? where : { element: (i) => ({ xyz: where.element(i).xyz.add(moved.by) }) }, size: sizeNow, mode: 'world', additive: false,
    });
    const vMoved = plants ? null : varying(vec2(moved.lean, moved.swell), 'tMoved');
    sprite.count = 0;
    sprite.visible = !plants;
    const kind = where.element(instanceIndex).w;
    const whatI = what.element(instanceIndex);
    const pc = vec2(uv().x.mul(2).sub(1), float(1).sub(uv().y.mul(2)));
    const k = (v) => abs(kind.sub(v)).lessThan(0.5);
    // (how much of its leaves one sees: none where they would be smaller than a few pixels)
    const fine = plants ? null : varying(tsst(105, 45, length(where.element(instanceIndex).xyz.sub(cameraPosition))), 'tFine');
    // the whole haze before a tree, worked out once for it: of a colour it keeps a share, takes a share of its light and adds its own (what it does to nothing,
    // to white, to red and to blue tells the three)
    const haze = (() => {
      const at = sprite.material.positionNode;
      const V = at.sub(cameraPosition);
      const dist = length(V);
      const mist = sh.mistI(V, dist).toVar();
      const over = (r, g, b) => fog(vec3(r, g, b), V, dist, at.y, mist).toVar();
      const [none, white, red, blue] = [over(0, 0, 0), over(1, 1, 1), over(1, 0, 0), over(0, 0, 1)];
      const grey = vec3(blue.x.sub(none.x).div(LUMA.z), red.y.sub(none.y).div(LUMA.x), red.z.sub(none.z).div(LUMA.x)).toVar();
      return { adds: varying(none, 'tFa'), keeps: varying(white.sub(none).sub(grey), 'tFk'), grey: varying(grey, 'tFg') };
    })();
    // the middles of a broad crown's balls, which lie otherwise in every tree: worked out at the corners
    const balls = plants ? null : [[[1, -0.27, 0.54], [2.3, 0.27, 0.58]], [[3.1, 0, 0.76], [4.7, 0.02, 0.5]]].map((two, i) => {
      const own = whatI.y.mul(37).add(whatI.z);
      return varying(vec4(...two.flatMap(([n, x, y]) => [sin(own.mul(n)).mul(0.1).add(x), sin(own.mul(n + 0.7)).mul(0.08).add(y)])), `tBall${i}`);
    });
    sprite.material.colorNode = Fn(() => {
      let shape;
      let leaf3 = null;
      let gap = null;
      let wood = null; // 1 on the trunk under a crown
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
        // (in the tree's own measure, as the near ones: the foot at 0, the top at 1; every one is grown by its own number)
        const { If } = S;
        const own = whatI.y.mul(37).add(whatI.z).toVar();
        const at2 = vec2(pc.x.mul(FAR_UNIT), float(0.45 * FAR_UNIT / 0.85).sub(pc.y.mul(FAR_UNIT))).toVar();
        const up2 = at2.y;
        const high = max(up2, 0);
        at2.x.addAssign(vMoved.x.mul(float(0.5).sub(high.mul(high))));
        at2.subAssign(at2.sub(vec2(0, 0.55)).mul(vMoved.y).mul(tsst(0.12, 0.45, up2)));
        const trunk = (wide, tall) => max(abs(at2.x).sub(wide), up2.sub(tall));
        // two layers of leaves over one another, each leaf in a cell of its own, lying its own way with its own number: they fray the tree's outline and catch
        // the light one by one; between them one sees into the dark of the crown
        const leafAt = (turn, scale, shift) => {
          const q = vec2(at2.x.mul(Math.cos(turn)).add(up2.mul(Math.sin(turn))), up2.mul(Math.cos(turn)).sub(at2.x.mul(Math.sin(turn)))).mul(scale).add(own).add(shift).toVar();
          const h = threeOf(floor(q)).toVar();
          const way = normalize(h.xy.sub(0.5).add(vec2(0.001, 0.03))).toVar();
          const d = fract(q).sub(0.5).sub(h.yz.sub(0.5).mul(0.24)).toVar();
          const x = dot(d, way).mul(1.85).toVar();
          return vec4(h, float(1).sub(x.mul(x)).mul(0.27).sub(abs(d.y.mul(way.x).sub(d.x.mul(way.y)))));
        };
        leaf3 = vec3(0.5).toVar();
        gap = float(0).toVar();
        // its smooth outline (`crown1`), by how much its leaves and lumps change that (`much`), and what has none of them (`stem`)
        const crown1 = float(9).toVar();
        const much = float(0).toVar();
        const stem = float(9).toVar();
        If(k(0), () => {
          // a pine's boughs in uneven steps, each side its own
          const step2 = up2.mul(8).add(own).add(select(pc.x.greaterThan(0), float(0.43), float(0))).toVar();
          const bough = hs2(vec2(floor(step2), select(pc.x.greaterThan(0), float(1), float(0)).add(own))).mul(0.5).add(0.68);
          crown1.assign(abs(at2.x).sub(pow(max(up2.oneMinus(), 0), 0.8).mul(0.37).add(0.03).mul(bough).mul(float(1.08).sub(fract(step2).mul(0.62))))
            .add(select(up2.lessThan(0.1), float(1), float(0))));
          much.assign(0.05);
          stem.assign(trunk(0.022, 0.2));
        }).ElseIf(k(1), () => {
          crown1.assign(abs(at2.x.add(sin(up2.mul(5).add(own)).mul(0.015))).sub(pow(max(sin(S.saturate(up2.add(0.06).div(1.12)).pow(0.72).mul(3.1416)), 0), 0.8).mul(0.21)));
          much.assign(0.09);
          stem.assign(trunk(0.03, 0.2));
        }).ElseIf(k(2), () => {
          // a broad crown of four balls that lie otherwise in every tree
          const ball = (middle, r) => length(at2.sub(middle).div(vec2(r, r * 0.85))).sub(1);
          crown1.assign(S.min(S.min(ball(balls[0].xy, 0.24), ball(balls[0].zw, 0.24)), S.min(ball(balls[1].xy, 0.27), ball(balls[1].zw, 0.26))));
          much.assign(0.5);
          stem.assign(trunk(0.035, 0.45));
        }).ElseIf(k(3), () => {
          // a bare tree: a fan of thinning, waving branches over a trunk that widens to its foot, turned by the tree's own number
          const c3 = vec2(pc.x, float(0.3).sub(pc.y));
          const far3 = length(c3);
          const turn3 = atan(c3.x, c3.y);
          const fan = abs(fract(turn3.mul(1.9).add(whatI.y.mul(5)).add(sin(far3.mul(6).add(whatI.y.mul(9))).mul(0.16))).sub(0.5))
            .mul(far3).mul(0.53).sub(far3.mul(-0.065).add(0.075));
          stem.assign(S.min(
            max(max(fan, abs(turn3).sub(1.05)), far3.sub(sin(turn3.mul(7).add(whatI.y.mul(20))).mul(0.12).add(1.05))),
            max(abs(pc.x).sub(pc.y.mul(0.05).add(0.05)), float(0.25).sub(pc.y)),
          ));
        }).ElseIf(k(4), () => {
          const c4 = pc.add(vec2(0, 0.5));
          const an = atan(c4.y, c4.x);
          stem.assign(S.min(
            length(c4).sub(pow(abs(cos(an.mul(3.5))), 6).mul(0.55).add(0.12)),
            max(abs(pc.x.add(pc.y.mul(pc.y).mul(0.1))).sub(0.05), c4.y.negate()),
          ));
        }).ElseIf(k(5), () => { stem.assign(abs(pc.x).mul(1.7).add(abs(pc.y)).sub(0.95)); }).Else(() => {
          // a willow's round top and the threads that hang from it, each to its own length: they wave, carry small leaves and end in a point
          const across = at2.x.add(sin(up2.mul(7).add(own)).mul(0.02)).mul(21).add(own).toVar();
          const thread = hs2(vec2(floor(across), own)).toVar();
          const from = thread.mul(0.46).add(0.1);
          const down = S.saturate(up2.sub(from).div(float(0.76).sub(from))); // (0 at its end, 1 where it leaves the crown)
          const leaves = abs(fract(up2.mul(19).add(thread.mul(9))).sub(0.5)).mul(0.36).mul(fine);
          crown1.assign(length(at2.sub(vec2(0, 0.72)).div(vec2(0.44, 0.34))).sub(1));
          much.assign(0.4);
          stem.assign(S.min(
            trunk(0.04, 0.6),
            max(max(abs(at2.x).sub(0.43), up2.sub(0.76)), abs(fract(across).sub(0.5)).add(leaves).sub(pow(down, 0.6).mul(0.5))),
          ));
        });
        // (the leaves are made out only where the tree is)
        If(crown1.lessThan(much), () => {
          const fray = float(0).toVar();
          If(fine.greaterThan(0), () => {
            const under = leafAt(1.75, 14.5, 31.7).toVar();
            const over = leafAt(0.42, 12.5, 0).toVar();
            under.assign(select(over.w.greaterThan(0), over, under));
            If(under.w.greaterThan(0), () => { leaf3.assign(under.xyz); }).Else(() => { gap.assign(fine); });
            fray.assign(leaf3.x.sub(0.6).mul(0.55).mul(fine).sub(gap.mul(0.35)));
          });
          crown1.subAssign(sh.nd2(at2.mul(9).add(own)).x.sub(0.5).add(fray).mul(much));
        });
        shape = S.min(crown1, stem);
        wood = select(crown1.greaterThan(0).and(crown1.lessThan(8)).and(abs(at2.x).lessThan(0.05)), float(1), float(0)).toVar();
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
      // round, as the near ones: light on the side the sun is, shade under the crown and in it
      const right = normalize(vec3(V.z.negate(), 0, V.x));
      const bulge = vec2(pc.x.mul(1.3), pc.y.add(0.25).mul(-1.2)).toVar();
      const round = right.mul(bulge.x).add(vec3(0, 1, 0).mul(bulge.y)).sub(normalize(V).mul(0.6));
      const turned = normalize(leaf3 ? round.add(leaf3.sub(0.5).mul(fine).mul(1.3)) : round);
      const clump = sh.nd2(pc.mul(5).add(whatI.y.mul(71))).x.toVar();
      const shade = clump.mul(0.8).add(0.6).mul(tsst(0.75, -0.35, pc.y).mul(0.65).add(0.35));
      const leafy = leaf3 ? mix(float(1), leaf3.y.mul(0.8).add(0.72).mul(gap.mul(-0.55).add(1)), fine) : float(1);
      // (as the near crowns: some of its leaves are young and take the scene's lights, and against the sun light comes through them)
      const young = leaf3 ? mix(albedo, mix(env.lightC, env.light2C, whatI.y).mul(length(albedo)).mul(0.9), mix(float(0.12), tsst(0.55, 1, leaf3.x).mul(0.45), fine).mul(select(k(3).or(k(5)), float(0), float(1)))) : albedo;
      const thru = pow(max(dot(normalize(V), env.sunDir), 0), 4).mul(leaf3 ? 1.1 : 0.5);
      let col = young.mul(leafy).mul(lit.mul(max(dot(turned, env.sunDir).mul(0.7).add(0.3), 0).mul(1.25).add(thru)).add(env.ambC.mul(0.6))
        .add(env.zenC.mul(0.9).add(env.horC.mul(0.5)).mul(0.7))).mul(shade);
      if (played) {
        // (as in the near crowns: more through the gaps than through the leaves, more in the middle than at the rim, none on the trunk)
        const through = leaf3
          ? mix(float(0.8), leaf3.y.mul(0.9).add(0.2).add(gap.mul(0.9)), fine).mul(clump.mul(1.1).add(0.35)).mul(tsst(1.25, 0.1, length(bulge)).mul(0.6).add(0.5)).mul(wood.oneMinus())
          : float(1);
        col = played(col, whatI.y, float(0.35), through);
      }
      return vec4(lib.frost(col.mul(haze.keeps).add(haze.grey.mul(dot(col, LUMA))).add(haze.adds), u.frost).mul(u.fade), 1);
    })();
    sprite.material.opacityNode = float(1);
    sprite.material.transparent = false;
    sprite.material.depthWrite = true;
    object.add(sprite);
    return {
      // (the material is kept: the sprite may wear the liquid ground's variant at the teardown)
      sprite, material: sprite.material, where, size, what, values: new Float32Array(FAR_MAX * 4), sizes: new Float32Array(FAR_MAX),
      params: new Float32Array(FAR_MAX * 4),
    };
  };
  const farSets = [makeFar(false), makeFar(true)];
  // what stands on the land, for the liquid ground to carry: each draw's mesh and the place its
  // instance stands on, `(x, foot, z)`, the foot being the land's height under it
  ctx.riders = [
    ...meshes.map((m) => {
      const a = m.where.element(instanceIndex);
      return { mesh: m.mesh, at: () => vec3(a.x, a.y.add(m.kind === 7 ? 2 : SINK), a.z) };
    }),
    ...farSets.map((set) => {
      const a = set.where.element(instanceIndex);
      // (a far sprite's centre is 0.45 of its size over its foot, its size buffer 1.7 of it)
      return { mesh: set.sprite, at: () => vec3(a.x, a.y.sub(set.size.element(instanceIndex).mul(0.45 / 1.7)).add(0.2), a.z) };
    }),
  ];
  let terrain = null;
  const cells = keptCells();
  let seeded = 0;
  const keys = { near: '', far: '', spire: '' };
  const rings = Array.from({ length: 48 }, () => []);
  // the trees that are sprites: the far grid's, and the near grid's leafy ones, seen where no crown is grown
  const nearby = [];
  let far = [];

  /** `trees` with the nearer ones first (in rings of some units), so that what stands behind is hidden before it is shaded. */
  const nearFirst = (trees, cam) => {
    if (trees.length < 2) return trees;
    for (const ring of rings) ring.length = 0;
    for (const t of trees) rings[Math.min(rings.length - 1, Math.floor(Math.hypot(t.x - cam.x, t.z - cam.z) / RING))].push(t);
    let n = 0;
    for (const ring of rings) for (const t of ring) trees[n++] = t;
    return trees;
  };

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
    build(seed, still = false) {
      seeded = seed;
      // a new land's trees come over some frames, the near ones first
      fresh = true;
      if (!still) {
        for (const m of meshes) m.mesh.count = 0;
        for (const set of farSets) set.sprite.count = 0;
        nearby.length = 0;
        far = [];
      }
      glint = 0;
      glintU.value = 0;
      terrain = ctx.land?.mirror ?? null;
      keys.near = keys.far = keys.spire = '';
    },
    update(frame) {
      sh.sync(frame);
      // nothing but a hat event raises the grove's glint: none in silence, pause or mute, none at Still
      glint = glintStep(glint, frame.dt ?? 0, frame.events ?? [], clamp(frame.u?.light ?? 1));
      glintU.value = glint;
      terrain = ctx.land?.mirror ?? terrain;
      if (!terrain) return;
      const { cam, budget } = frame;
      if (ctx.drawn === false) {
        // the first compile sees all this land will plant: the trees come over some frames, the first of them already drawn
        const kinds = kindsAhead(terrain, cam.z, forcedRow);
        for (const m of meshes) if (kinds.has(m.kind)) m.mesh.visible = true;
        if ([...kinds].some((kind) => kind >= 8)) farSets[1].sprite.visible = true;
      }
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
        const key = [Math.round(cam.x / snap), Math.round(cam.z / snap), sector, share, seeded].join(',');
        // the land's drift (land.js) moves the ground the trees stand on: a few of them a frame take its new lie, and the last
        // of them plants the grid again
        const drifted = cells.renew(name, terrain, forcedRow, LANED, frame.whole === true ? Infinity : RENEWED, ASKED?.spire ?? null);
        if (key !== keys[name] || drifted) {
          keys[name] = key;
          changed.push(name);
        }
      }
      if (!changed.length) return;
      cells.left = frame.looping === true ? PLANTED : Infinity;
      cells.whole = true;
      const found = treesAround(terrain, seeded, cam, forward, share, changed, forcedRow,
        ASKED?.spire ?? null, LANED, cells);
      if (!cells.whole) {
        // the rest comes with the next frame; a wood that stands is left as it is until its next one is whole
        for (const name of changed) keys[name] = '';
        if (!fresh) return;
      } else fresh = false;
      if (changed.includes('near')) {
        const byKind = new Map();
        nearby.length = 0;
        const reach = NEARBY.crown[0] + GRIDS.near.snap;
        for (const t of nearFirst(found.near, cam)) {
          const off = Math.hypot(t.x - cam.x, t.z - cam.z);
          const leafy = LEAFY.includes(t.kind);
          if (leafy) nearby.push(t); // (the camera may rise from it at any moment: which of the two is seen, the shader says)
          if (leafy && off > reach) continue;
          if (!byKind.has(t.kind)) byKind.set(t.kind, []);
          byKind.get(t.kind).push(t);
        }
        for (const m of meshes) if (m.kind !== 7) fill(m, byKind.get(m.kind) ?? []);
      }
      if (changed.includes('spire')) fill(spires, found.spires);
      if (changed.includes('far') || changed.includes('near')) {
        if (changed.includes('far')) far = nearFirst(found.far, cam);
        farSets.forEach((set, which) => {
          // set 0 holds the trees (kinds under 8), set 1 the other plants
          let n = 0;
          for (let i = 0; i < nearby.length + far.length && n < FAR_MAX; i++) {
            const t = i < nearby.length ? nearby[i] : far[i - nearby.length];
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
      farSets.forEach((set) => set.material.dispose());
    },
  };
};
