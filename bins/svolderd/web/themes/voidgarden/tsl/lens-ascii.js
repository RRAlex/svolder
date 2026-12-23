/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The ASCII lens in TSL (the `ascii` style of tsl/lens.js): the scene as a grid of small characters of the marks layer's
// atlas, the heavier ones where the picture is bright. Each cell reads the picture at its centre; its character comes
// from a ramp (a use picks one of three from its seed) by that brightness, its colour from the picture's own colour
// mixed with the palette over a dark ground of the picture and the palette's base. A use has its own cell size, and the
// grid drifts, breathes and shimmers while shown; a kick lifts the brightness.
//
//   RAMPS, RAMP_N       the ramps as strings of atlas characters (a space is a blank cell), light to dark ink, and the
//                       cells of each
//   RAMP_CELLS          the ramps as atlas cell numbers, `RAMP_N` a ramp, -1 for a blank
//   INK                 the ink of each ramp character, a number that rises with the glyph's weight
//   rampIndex(level, n) the place in a ramp of `n` cells for a brightness 0 to 1 (the shader's own arithmetic)
//   atlasDist(S, G, idx, f)  the glyph's distance in the atlas cell `idx` (a node) at `f` (vec2, 0 to 1 across the
//                       cell, y up), read in a window of the cell
//   asciiStyle(env)     writes the style into `env.lc` and `env.sa`: `S`, `lib`, `u`, `G`, `P` (the lens's pulse), `seed`,
//                       `sp` (the pixel, y down), `res`, `px`, `tcb`, `lc`, `sa`
//
// y convention: `sp` and the picture's uv are y down; the atlas rows run up, so a cell's own y is flipped.

import { ATLAS, CHARS } from '../layers/marks-plan.js';
import { TYPE } from '../layers/glyph-lens.js';
import { rampEdge } from './atmo/edge.js';

export const RAMPS = Object.freeze([' ·.:-/1T#B', ' .:-/IXH8W', ' ·:/I#08WM']);
export const RAMP_N = 10;
export const RAMP_CELLS = RAMPS.flatMap((r) => [...r].map((c) => (c === ' ' ? -1 : CHARS.indexOf(c))));

/** How much ink a glyph of the face carries (a coarse weight: a dot is light, a W heavy). */
export const INK = Object.freeze({
  ' ': 0, '·': 1, '.': 1.5, ':': 2.5, '-': 3, '/': 3.5, '1': 4.5, I: 5, T: 5.2, H: 6.2, X: 6, '#': 7, 0: 7.2, 8: 7.5, B: 7.8,
  W: 8.5, M: 8.7,
});

/** The cells' size in the reference pixel (`px`), least and most, by the use's seed. */
const CELL = [5, 9];
/** A cell's height over its width. */
const TALL = 1.7;

export const rampIndex = (level, n = RAMP_N) => Math.min(n - 1, Math.max(0, Math.floor(level * n)));

/** The glyph's window in its atlas cell (the face's own margins around a letter). */
export const WINDOW = [0.52, 0.64];

export function atlasDist(S, G, idx, f) {
  const { float, vec2, floor, mod } = S;
  if (!G.atlas) return float(0);
  const col = mod(idx, ATLAS.cols);
  const row = floor(idx.div(ATLAS.cols));
  return S.texture(G.atlas, vec2(
    col.add(float(0.5).add(f.x.sub(0.5).mul(WINDOW[0]))).div(ATLAS.cols),
    float(ATLAS.rows - 1).sub(row).add(float(0.5).add(f.y.sub(0.5).mul(WINDOW[1]))).div(ATLAS.rows),
  )).r;
}

export function asciiStyle(env) {
  const {
    S, lib, u, G, P, seed, sp, res, px, tcb, lc, sa,
  } = env;
  const {
    vec2, vec3, float, mix, floor, fract, clamp, sin, cos, select, max, sqrt,
  } = S;
  const t = u.time;
  const w = px.mul(float(CELL[0]).add(fract(seed.mul(7.31)).mul(CELL[1] - CELL[0])));
  const cs = vec2(w, w.mul(TALL));
  // the grid drifts along a seeded direction, slowly
  const dir = fract(seed.mul(3.7)).mul(6.2831853);
  const drift = vec2(cos(dir), sin(dir)).mul(t).mul(w).mul(0.9);
  const spd = sp.add(drift);
  const cell = floor(spd.div(cs));
  const centre = cell.add(0.5).mul(cs).sub(drift).div(res);
  const at = vec2(S.clamp(centre.x, 0, 1), S.clamp(centre.y, 0, 1));
  const cc = tcb(at);
  const lv = sqrt(S.dot(cc, vec3(0.2126, 0.7152, 0.0722))).mul(1.15);
  // breathing, shimmer and the kick's lift
  const breath = sin(t.mul(0.7).add(seed.mul(6.28))).mul(0.07);
  const shimmer = lib.h13(vec3(cell, floor(t.mul(4)))).sub(0.5).mul(0.1);
  const level = clamp(lv.mul(0.88).add(breath).add(shimmer).add(P.pulse.mul(0.15)), 0, 0.999);
  const which = floor(fract(seed.mul(11.3)).mul(3));
  const slot = which.mul(RAMP_N).add(floor(level.mul(RAMP_N))).add(TYPE.rampAt);
  const idx = G.data.element(S.int(slot));
  const blank = idx.lessThan(-0.5);
  const f = vec2(fract(spd.x.div(cs.x)), float(1).sub(fract(spd.y.div(cs.y))));
  const d = atlasDist(S, G, max(idx, 0), f);
  const fw = S.fwidth(d);
  const cover = select(blank, float(0), rampEdge(S, d, float(0.47), float(0.05), fw));
  // the picture's colour, lifted, mixed with the palette per cell
  const pal = mix(u.colA, u.colAccent, lib.h13(vec3(cell, 5.5)));
  const tint = mix(cc.mul(1.5).add(0.04), pal, 0.38).mul(float(0.55).add(level.mul(0.8)));
  const ground = mix(cc.mul(0.14), u.colBase.mul(0.5), 0.5);
  lc.assign(mix(ground, tint, cover));
  sa.assign(0.96);
}
