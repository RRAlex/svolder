/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The type lens in TSL (the `type` style of tsl/lens.js): the track's title or artist set large over the dimmed picture,
// a few words on up to three lines (layers/glyph-lens.js picks the words and the lines), an editorial poster look in the
// palette's roles: the first line lit, the second the accent, the third the secondary, a thin rule above the block. A
// kick pops the type, a snare or a drop cuts it: rows of the type slip sideways and fade back. The letters are the marks
// layer's signed-distance atlas, with soft edges (never under a pixel and a half).
//
//   createGlyphUniforms(T, S, atlas)  `{ atlas, data, n, kick, cut, cutSeed, role, set(feed) }`: the uniforms of
//                                     both text styles (`feed` from createGlyphFeed().state / .text); `data` is one array:
//                                     the shown cells, the lines (`TYPE.layAt`) and the ASCII ramps (`TYPE.rampAt`)
//   smoothDist(S, G, idx, f)          the glyph's distance read as a cubic B-spline (four bilinear taps)
//   typeStyle(env)                    writes the style into `env.lc` and `env.sa`: `S`, `lib`, `u`, `G` (the uniforms), `sp`
//                                     (the pixel, y down), `res`, `toned`, `lc`, `sa`, `ink`, `white`
//
// y convention: `sp` is y down (0 at the top of the picture); a line's `y` is the fraction from the top; the atlas rows
// run up, so a letter's own y is flipped.

import { TYPE } from '../layers/glyph-lens.js';
import { ATLAS } from '../layers/marks-plan.js';
import { RAMP_CELLS, WINDOW } from './lens-ascii.js';
import { rampEdge } from './atmo/edge.js';

/** A cell's width over its height. */
const CELL_W = 0.62;

/**
 * The glyph's distance in the atlas cell `idx` at `f` (vec2, 0 to 1 across the cell, y up), read as a cubic B-spline of
 * the texels (four bilinear taps): the atlas is 48 px a cell and a letter here is drawn several times larger, where a
 * plain bilinear read shows its texel steps along a curve. The spline's weights sum to one, so a distance keeps its
 * level and only its steps are smoothed.
 */
export function smoothDist(S, G, idx, f) {
  const { float, vec2, floor, fract, mod } = S;
  if (!G.atlas) return float(0);
  const cols = ATLAS.cols;
  const col = mod(idx, cols);
  const row = floor(idx.div(cols));
  // the point in texels, then the spline's four weights across and down
  const x = col.mul(ATLAS.cell).add(float(0.5).add(f.x.sub(0.5).mul(WINDOW[0])).mul(ATLAS.cell));
  const y = float(ATLAS.rows - 1).sub(row).mul(ATLAS.cell).add(float(0.5).add(f.y.sub(0.5).mul(WINDOW[1])).mul(ATLAS.cell));
  const c = vec2(x, y).sub(0.5);
  const i = floor(c);
  const a = fract(c);
  const a2 = a.mul(a);
  const a3 = a2.mul(a);
  const w0 = float(1).sub(a).pow(3).div(6);
  const w1 = a3.mul(3).sub(a2.mul(6)).add(4).div(6);
  const w2 = a3.mul(-3).add(a2.mul(3)).add(a.mul(3)).add(1).div(6);
  const w3 = a3.div(6);
  const g0 = w0.add(w1);
  const g1 = w2.add(w3);
  const h0 = w1.div(g0).sub(1);
  const h1 = w3.div(g1).add(1);
  const size = vec2(ATLAS.cols * ATLAS.cell, ATLAS.rows * ATLAS.cell);
  const at = (hx, hy) => S.texture(G.atlas, vec2(i.x.add(0.5).add(hx), i.y.add(0.5).add(hy)).div(size)).r;
  const top = g0.x.mul(at(h0.x, h0.y)).add(g1.x.mul(at(h1.x, h0.y)));
  const bottom = g0.x.mul(at(h0.x, h1.y)).add(g1.x.mul(at(h1.x, h1.y)));
  return g0.y.mul(top).add(g1.y.mul(bottom));
}

export function createGlyphUniforms(T, S, atlas = null) {
  const { uniform, uniformArray } = S;
  const data = uniformArray(new Array(TYPE.rampAt + RAMP_CELLS.length).fill(-1), 'float');
  for (let i = 0; i < RAMP_CELLS.length; i++) data.array[TYPE.rampAt + i] = RAMP_CELLS[i];
  const g = {
    atlas,
    data,
    n: uniform(0),
    kick: uniform(0),
    cut: uniform(0),
    cutSeed: uniform(0),
    role: uniform(0),
    /** Copy a feed's state and cells in (the node's `array` is read each frame). */
    set(state, cells) {
      g.n.value = state.n;
      g.kick.value = state.kick;
      g.cut.value = state.cut;
      g.cutSeed.value = state.cutSeed;
      g.role.value = state.role;
      for (let i = 0; i < TYPE.textMax; i++) data.array[i] = cells[i];
      for (let i = 0; i < state.lay.length; i++) data.array[TYPE.layAt + i] = state.lay[i];
    },
  };
  return g;
}

export function typeStyle(env) {
  const {
    S, u, G, sp, res, toned, lc, sa, ink, white, lib,
  } = env;
  const {
    vec2, vec3, float, mix, floor, fract, step, smoothstep, If, min, max, abs,
  } = S;
  const asp = res.x.div(res.y);
  const pos = sp.div(res);
  const cover = float(0).toVar();
  const tint = vec3(0, 0, 0).toVar();
  const lit = mix(u.colA, white, 0.3).mul(1.15);
  const roles = [lit, u.colAccent, u.colB];
  const kick = float(1).add(G.kick.mul(0.1));

  // the cut: rows of the type slip sideways, fading back with the cut
  const band = floor(pos.y.mul(36));
  const slipOn = step(0.55, lib.h13(vec3(band, G.cutSeed, 4.3)));
  const slip = lib.h13(vec3(band, G.cutSeed, 8.1)).sub(0.5).mul(0.16).mul(slipOn).mul(G.cut);

  let blockLeft = null;
  for (let k = 0; k < TYPE.lines; k++) {
    const at = k * TYPE.per;
    const len = G.data.element(TYPE.layAt + at + 1);
    const hmax = G.data.element(TYPE.layAt + at + 4);
    const wide = G.data.element(TYPE.layAt + at + 5);
    const align = G.data.element(TYPE.layAt + at + 6);
    const x0 = G.data.element(TYPE.layAt + at + 2);
    const cy = G.data.element(TYPE.layAt + at + 3);
    const h = min(hmax, wide.mul(asp).div(max(len, 1).mul(CELL_W))).mul(kick);
    const cw = h.mul(CELL_W).div(asp);
    const span = cw.mul(len);
    const left = x0.sub(align.mul(span));
    if (k === 0) blockLeft = { left, span, top: cy.sub(h.mul(0.62)) };
    If(len.greaterThan(0.5), () => {
      const lx = pos.x.sub(slip).sub(left).div(cw);
      const ly = pos.y.sub(cy.sub(h.mul(0.5))).div(h);
      const inside = step(0, lx).mul(step(lx, len)).mul(step(0, ly)).mul(step(ly, 1));
      If(inside.greaterThan(0.5), () => {
        const ch = G.data.element(S.int(floor(lx).add(G.data.element(TYPE.layAt + at))));
        const f = vec2(fract(lx), float(1).sub(ly));
        const d = smoothDist(S, G, max(ch, 0), f);
        const fw = S.fwidth(d);
        const c = rampEdge(S, d, float(0.4), float(0.05), fw).mul(step(-0.5, ch));
        cover.assign(max(cover, c));
        tint.assign(mix(tint, roles[k], c));
      });
    });
  }

  // a thin rule above the block, in the secondary colour, as long as the first line
  const rule = float(1).sub(smoothstep(0, 1.5, abs(pos.y.sub(blockLeft.top)).mul(res.y)));
  const onRule = step(blockLeft.left, pos.x).mul(step(pos.x, blockLeft.left.add(blockLeft.span)))
    .mul(step(0.5, G.n));
  // the picture is dimmed under the type, more where the type is
  const dim = toned.mul(0.42).add(ink);
  const under = mix(dim, toned.mul(0.22).add(u.colBase.mul(0.35)), cover.mul(0.6));
  const out = mix(under, tint.mul(1.1), cover.mul(0.96));
  lc.assign(mix(out, u.colB.mul(0.9), rule.mul(onRule).mul(0.8)));
  sa.assign(0.96);
}
