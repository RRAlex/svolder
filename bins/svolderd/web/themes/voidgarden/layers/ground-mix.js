/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The ground mix: a slow noise mask that lays a lattice (the grid world's lines, the land's wireframe, contour lines
// or glyph field) over patches of the ground and leaves the rest as the land's own surface. Scale, threshold and drift
// are drawn per world and per visit (`drawMix`), so a visit is mostly lattice with islands of ground, or mostly ground
// with veins of lattice, never a fixed half. The mask is a function of the place, the scene's seconds `t` and the bass
// level only (`maskAt`, mirrored one for one by `maskNode`), so a still is a pure function of the seed and `t`.
//
//   MIX_KINDS   `{ kind: { scale: [lo, hi], thr: [lo, hi] } }`: the noise's frequency (cycles a unit) and the
//               threshold on its 0..1 value, per kind of ground (`grid` the grid world, `wire`, `contour`, `glyph`)
//   drawMix(rng, kind)        `[scale, thr, vx, vz]` of one visit: the frequency, the threshold, the drift in units a second
//   maskAt(noise, x, z, t, g, bass)
//                             the lattice's weight at (x, z), 0 (open ground) to 1 (lattice); `noise(x, y)` is the land's
//                             value noise (layers/land.js `noise2`); the bass opens the ground (threshold down by `BREATHE`)
//   maskNode(S, nd2, p, t, g, bass)
//                             the same in TSL: `p` a vec2 node (world x, z), `g` a vec4 node, `nd2` the land's TSL noise
//
// y convention: x across, z along the flight (a ground plane); nothing here reads the screen.

/** The noise's frequency (cycles a unit) and threshold range per kind of ground. */
export const MIX_KINDS = Object.freeze({
  grid: Object.freeze({ scale: Object.freeze([0.010, 0.024]), thr: Object.freeze([0.30, 0.70]) }),
  wire: Object.freeze({ scale: Object.freeze([0.016, 0.034]), thr: Object.freeze([0.31, 0.69]) }),
  contour: Object.freeze({ scale: Object.freeze([0.022, 0.046]), thr: Object.freeze([0.26, 0.65]) }),
  glyph: Object.freeze({ scale: Object.freeze([0.030, 0.060]), thr: Object.freeze([0.34, 0.74]) }),
});

/** The mask's edge half width on the noise's value, the bass's reach on the threshold, the drift's speed range (units a second). */
export const SOFT = 0.07;
export const BREATHE = 0.08;
export const DRIFT = Object.freeze([0.8, 2.2]);

const TAU = Math.PI * 2;
const sst = (a, b, x) => {
  const k = x < a ? 0 : x > b ? 1 : (x - a) / (b - a);
  return k * k * (3 - 2 * k);
};

/** `[scale, thr, vx, vz]` of one visit of a `kind` of ground, from the stream `rng`. */
export function drawMix(rng, kind) {
  const K = MIX_KINDS[kind];
  const scale = K.scale[0] + rng() * (K.scale[1] - K.scale[0]);
  const thr = K.thr[0] + rng() * (K.thr[1] - K.thr[0]);
  const speed = DRIFT[0] + rng() * (DRIFT[1] - DRIFT[0]);
  const angle = rng() * TAU;
  return [scale, thr, speed * Math.cos(angle), speed * Math.sin(angle)];
}

/** The lattice's weight at (x, z) at the scene's seconds `t` with the bass at `bass` (0 to 1), 0 to 1. */
export function maskAt(noise, x, z, t, g, bass = 0) {
  const [scale, thr, vx, vz] = g;
  const a = noise((x + vx * t) * scale, (z + vz * t) * scale);
  const b = noise((x - vx * t * 0.6) * scale * 2.3 + 17.3, (z - vz * t * 0.6) * scale * 2.3 + 31.7);
  const n = a * 0.65 + b * 0.35;
  const at = thr - bass * BREATHE;
  return 1 - sst(at - SOFT, at + SOFT, n);
}

/** `maskAt` in TSL. */
export function maskNode(S, nd2, p, t, g, bass) {
  const { vec2, smoothstep, float } = S;
  const drift = vec2(g.z, g.w).mul(t);
  const a = nd2(p.add(drift).mul(g.x)).x;
  const b = nd2(p.sub(drift.mul(0.6)).mul(g.x.mul(2.3)).add(vec2(17.3, 31.7))).x;
  const n = a.mul(0.65).add(b.mul(0.35));
  const at = g.y.sub(bass.mul(BREATHE));
  return float(1).sub(smoothstep(at.sub(SOFT), at.add(SOFT), n));
}
