/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The land types made of cells: crater field, crystal, coral, lava fields, salt flats, stepped city
// grid, voxel (a jittered cell grid, one feature per cell) and ribbon ridges (warped sine ridges).
// One term serves all eight: the weights `e` = [crater, crystal, coral, lava] and
// `f` = [salt, city, voxel, ribbon] of the blended world pick the cell size and the profiles, so
// the ground pays for one gated block of seven lattice hashes and a few dozen operations however
// many of these types are in play, and a flip between two worlds crossfades by the weights.
//
//   CELL_SIZES                       the cell's size per weight (crater, crystal, coral, lava, salt,
//                                    city, voxel), units
//   CELL_CLEAR                       the distances from the flight line (the camera's) over which
//                                    the cells fade in, units
//   cellShapes(h, x, z, dx, wall, sz, e, f, hash, noise)   the JS mirror: the height `h` shaped
//                                    (`dx` the distance from the flight line)
//   cellNodes(S, { nd2, lattice })   -> `(h, x, z, dx, wall, sz, e, f) => void`, the same on nodes:
//                                    `h` a var node it assigns
//
// Every feature lies inside its cell (the profiles are flat again by 0.85 of a radius of 0.42 cells,
// the centre jittered by 0.1), so no cell edge cuts one. Cell sizes are not multiples of a half
// (the cache's texel centres land on halves).

/** The cell size of each of the seven cell weights, units. */
export const CELL_SIZES = Object.freeze([71.3, 12.7, 9.3, 33.7, 25.9, 7.7, 3.1]);

/** No cell stands within the first of these distances of the flight line, where the camera passes
 * (the river's channel may lie off it); they fade in up to the second, units. */
export const CELL_CLEAR = Object.freeze([10, 22]);

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const sst = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** The low ground the crystal's cones and the coral's domes stand on: its height for each, and
 * how far the land is pressed toward it. */
const BASE = Object.freeze([1.2, 0.6, 0.7]);
/** The cell's feature reaches 0.85 of this many cells from its centre. */
const RADIUS = 0.42;

/** The height `hIn` at (x, z) shaped by the cell weights (the CPU's mirror of `cellNodes`). */
export function cellShapes(hIn, x, z, dx, wallIn, sz, e, f, hash, noise) {
  const wc = e[0] + e[1] + e[2] + e[3] + f[0] + f[1] + f[2];
  if (wc + f[3] <= 0.01) return hIn;
  let h = hIn;
  const wall = wallIn * sst(CELL_CLEAR[0], CELL_CLEAR[1], Math.abs(dx));
  const cs = Math.max((e[0] * CELL_SIZES[0] + e[1] * CELL_SIZES[1] + e[2] * CELL_SIZES[2]
    + e[3] * CELL_SIZES[3] + f[0] * CELL_SIZES[4] + f[1] * CELL_SIZES[5] + f[2] * CELL_SIZES[6])
    / Math.max(wc, 1e-4), 1);
  const u = x / cs + sz * 0.37;
  const v = z / cs + sz * 0.53;
  const ix = Math.floor(u);
  const iy = Math.floor(v);
  const k1 = Math.floor(sz * 3);
  const k2 = Math.floor(sz * 5);
  const h1 = hash(ix + k1, iy + k2);
  const h2 = hash(ix + k1 + 57, iy + k2 + 91);
  const h3 = hash(ix + k1 + 113, iy + k2 + 29);
  const fx = u - ix;
  const fy = v - iy;
  const r = Math.hypot(fx - 0.5 - (h2 - 0.5) * 0.2, fy - 0.5 - (h3 - 0.5) * 0.2) / RADIUS;
  const box = Math.max(Math.abs(fx - 0.5), Math.abs(fy - 0.5));
  // the shared noise sample: the voxel cell's centre, or the ribbons' warp
  const vw = f[2] / Math.max(f[2] + f[3], 1e-4);
  const nq = noise(lerp(x * 0.006, (ix + 0.5 - sz * 0.37) * cs * 0.011, vw) + sz + 170,
    lerp(z * 0.006, (iy + 0.5 - sz * 0.53) * cs * 0.011, vw) + sz + 170);
  const w = (i) => i * wall;
  // crater: a bowl with a raised rim, on ground pressed flat
  const bowl = -6 * (1 - sst(0, 0.6, r)) + 3.2 * sst(0.4, 0.62, r) * (1 - sst(0.62, 0.85, r));
  h = lerp(h, lerp(h, 1.5, 0.3) + bowl, w(e[0]));
  // crystal: a cone per cell where the cell's hash is high, on ground pressed low
  const cone = clamp(1 - r / 0.92, 0, 1);
  const spike = h1 > 0.05 ? (12 + 26 * ((h1 - 0.05) / 0.95)) * cone * Math.sqrt(cone) : 0;
  h = lerp(h, lerp(h, BASE[0], BASE[2]) + spike, w(e[1]));
  // coral: a ribbed dome per cell, on a low reef floor
  const dome = Math.sqrt(clamp(1 - (r / 0.9) * (r / 0.9), 0, 1));
  const coral = h1 > 0.1 ? (4 + 9 * h1) * dome * (1 + 0.12 * Math.sin(r * 22)) : 0;
  h = lerp(h, lerp(h, BASE[1], BASE[2]) + coral, w(e[2]));
  // lava: flat plates, each at a height of its own, cracks between
  h = lerp(h, lerp(h, 2 + 1.4 * h1, 0.8) - 2.6 * sst(0.6, 0.85, r), w(e[3]));
  // salt: a flat pan with a low rim round each polygon
  h = lerp(h, lerp(h, 0.8, 0.93) + 0.9 * sst(0.5, 0.85, r), w(f[0]));
  // city: a block per cell at one of six heights, streets between
  const top = 1.5 + Math.floor(h1 * 6) * 3 * (h1 >= 0.2 ? 1 : 0);
  h = lerp(h, box < 0.4 ? top : -1.2, w(f[1]));
  // voxel: a column per cell, its top from the noise at the cell's centre
  h = lerp(h, 1.4 * Math.floor(Math.max((nq - 0.3) * 22, 0)), w(f[2]));
  // ribbons: sine ridges along a direction, warped by the noise
  const rib = 1 - Math.abs(Math.sin(Math.PI * ((x * 0.8 - z * 0.6) * 0.03 + 2.2 * nq)));
  h = lerp(h, 0.5 + 10 * rib * rib * rib * (0.5 + nq), w(f[3]));
  return h;
}

/** `cellShapes` in TSL: the function that assigns the shaped height to the var node `h`. */
export function cellNodes(S, { nd2, lattice }) {
  const {
    float, vec2, mix, floor, sqrt, abs, max, step, sin, length,
  } = S;
  const sstN = (a, b, x) => {
    const t = x.sub(a).div(b - a).clamp(0, 1);
    return t.mul(t).mul(float(3).sub(t.mul(2)));
  };
  const at = (px, py) => nd2(vec2(px, py)).x;
  return (h, x, z, dx, wallIn, sz, e, f) => {
    const wall = wallIn.mul(sstN(CELL_CLEAR[0], CELL_CLEAR[1], abs(dx))).toVar();
    const wc = e.x.add(e.y).add(e.z).add(e.w).add(f.x).add(f.y).add(f.z);
    const cs = e.x.mul(CELL_SIZES[0]).add(e.y.mul(CELL_SIZES[1])).add(e.z.mul(CELL_SIZES[2]))
      .add(e.w.mul(CELL_SIZES[3])).add(f.x.mul(CELL_SIZES[4])).add(f.y.mul(CELL_SIZES[5]))
      .add(f.z.mul(CELL_SIZES[6])).div(max(wc, 1e-4)).max(1).toVar();
    const u = x.div(cs).add(sz.mul(0.37));
    const v = z.div(cs).add(sz.mul(0.53));
    const ix = floor(u).toVar();
    const iy = floor(v).toVar();
    const k1 = floor(sz.mul(3));
    const k2 = floor(sz.mul(5));
    const h1 = lattice(ix.add(k1), iy.add(k2)).toVar();
    const h2 = lattice(ix.add(k1).add(57), iy.add(k2).add(91));
    const h3 = lattice(ix.add(k1).add(113), iy.add(k2).add(29));
    const fx = u.sub(ix);
    const fy = v.sub(iy);
    const r = length(vec2(fx.sub(0.5).sub(h2.sub(0.5).mul(0.2)), fy.sub(0.5).sub(h3.sub(0.5).mul(0.2))))
      .div(RADIUS).toVar();
    const box = max(abs(fx.sub(0.5)), abs(fy.sub(0.5)));
    const vw = f.z.div(max(f.z.add(f.w), 1e-4));
    const nq = at(
      mix(x.mul(0.006), ix.add(0.5).sub(sz.mul(0.37)).mul(cs).mul(0.011), vw).add(sz).add(170),
      mix(z.mul(0.006), iy.add(0.5).sub(sz.mul(0.53)).mul(cs).mul(0.011), vw).add(sz).add(170),
    ).toVar();
    const bowl = float(-6).mul(float(1).sub(sstN(0, 0.6, r)))
      .add(sstN(0.4, 0.62, r).mul(3.2).mul(float(1).sub(sstN(0.62, 0.85, r))));
    h.assign(mix(h, mix(h, 1.5, 0.3).add(bowl), e.x.mul(wall)));
    const cone = float(1).sub(r.div(0.92)).clamp(0, 1);
    const spike = float(12).add(h1.sub(0.05).div(0.95).mul(26)).mul(cone).mul(sqrt(cone))
      .mul(step(0.05, h1));
    h.assign(mix(h, mix(h, BASE[0], BASE[2]).add(spike), e.y.mul(wall)));
    const dome = sqrt(float(1).sub(r.div(0.9).mul(r.div(0.9))).clamp(0, 1));
    const coral = float(4).add(h1.mul(9)).mul(dome).mul(float(1).add(sin(r.mul(22)).mul(0.12)))
      .mul(step(0.1, h1));
    h.assign(mix(h, mix(h, BASE[1], BASE[2]).add(coral), e.z.mul(wall)));
    h.assign(mix(h, mix(h, h1.mul(1.4).add(2), 0.8).sub(sstN(0.6, 0.85, r).mul(2.6)), e.w.mul(wall)));
    h.assign(mix(h, mix(h, 0.8, 0.93).add(sstN(0.5, 0.85, r).mul(0.9)), f.x.mul(wall)));
    const top = floor(h1.mul(6)).mul(3).mul(step(0.2, h1)).add(1.5);
    h.assign(mix(h, mix(top, float(-1.2), step(0.4, box)), f.y.mul(wall)));
    h.assign(mix(h, floor(max(nq.sub(0.3).mul(22), 0)).mul(1.4), f.z.mul(wall)));
    const rib = float(1).sub(abs(sin(x.mul(0.8).sub(z.mul(0.6)).mul(0.03).add(nq.mul(2.2)).mul(Math.PI))));
    h.assign(mix(h, rib.mul(rib).mul(rib).mul(nq.add(0.5)).mul(10).add(0.5), f.w.mul(wall)));
  };
}
