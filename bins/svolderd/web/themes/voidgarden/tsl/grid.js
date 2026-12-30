/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The grid world's shader nodes (worlds/grid.js draws the land with them, worlds/fill/grid.js registers them as the
// world's surfaces and builds its set pieces from them).
//
//   GRID_SURFACES      `{ name: (ctx, uvw) => vec3 }`: the seven lattices the ground can show, each the ink (the colour
//                      the lines are drawn in, brightness folded in) of one pixel of the ground. `uvw` is what the
//                      world's colour hook hands: `{ zc, p, q, w, dist, tone, centre, cell, major, hit }` (`zc` the pixel's
//                      world z, `p` its world (x, z), `q` the same in cells, `w` a line's width in cells (about a
//                      pixel at any distance), `dist` the distance to the camera, `tone` the lines' colour at that
//                      distance, `bold` the bright lines' (`tone` when there is none), `centre` the world (x, z) the polar rings circle, `cell` a cell's edge in units, `major` the cells to a bright line,
//                      `hit` the beat ring's strength here)
//   wireMaterial(ctx, ink, shape)
//                      the material of a set piece: additive light, never written to depth, faded out toward the far
//                      end of the view, a pixel off every line dropped. `shape(S, local, world) -> float` is the line coverage (0 to 1) at a point of
//                      the piece (`local` its own position, `world` its place); `ink` is `{ near, far, high, glow }`: the
//                      colours close by, far off and toward the piece's top, and the beat's glow
//   gridLines(S, a, width, fw)
//                      a line at every whole number of `a`, `width` across (in the same units), 0 to 1; `fw` the distance one pixel
//                      spans in `a`, for an `a` whose `fwidth` jumps (an angle: see `wrapWidth` in atmo/edge.js)
//
// y convention: the lattices work on the ground plane (x across, z along the flight); a piece's `local` is y up.

import { lineCover, wrapWidth } from './atmo/edge.js';
import { hash21 } from './code-text.js';

const TAU = Math.PI * 2;

/** A line at every whole number of `a`, `width` across: 1 on the line, 0 off it. The edge is one pixel wide (`fwidth` of `a`,
 * which is smooth where its `fract` is not; `fw` where the caller knows it, as for an angle that wraps), the line never under
 * 1.5 pixels across (dimmer by what it lost), and where lines lie closer than two pixels they give way to their average so a
 * far lattice shades instead of shimmering. */
export const gridLines = (S, a, width, fw = null) => {
  const pixel = fw ?? S.fwidth(a);
  const d = S.abs(S.fract(a.add(0.5)).sub(0.5));
  const mean = S.clamp(width, 0, 1);
  return S.mix(lineCover(S, d, width.mul(0.5), pixel), mean, S.smoothstep(0.35, 0.7, pixel));
};

/** The bright line every `major` cells, inked in `bold`, over `minor`, inked in `tone`, both lit by the beat ring `hit`. */
function finish(S, uvw, minor, major) {
  const { float } = S;
  const lines = uvw.tone.mul(minor.mul(0.5)).mul(float(1).sub(major)).add((uvw.bold ?? uvw.tone).mul(major));
  return lines.mul(float(1).add(uvw.hit.mul(3)));
}

const majorSquare = (S, uvw) => {
  const qm = uvw.q.div(uvw.major);
  const wm = uvw.w.div(uvw.major);
  return S.max(gridLines(S, qm.x, wm), gridLines(S, qm.y, wm));
};

const square = (ctx, uvw) => {
  const { S } = ctx;
  const minor = S.max(gridLines(S, uvw.q.x, uvw.w), gridLines(S, uvw.q.y, uvw.w));
  return finish(S, uvw, minor, majorSquare(S, uvw));
};

const diamond = (ctx, uvw) => {
  const { S } = ctx;
  const r = S.vec2(uvw.q.x.add(uvw.q.y), uvw.q.x.sub(uvw.q.y)).mul(0.7071);
  const minor = S.max(gridLines(S, r.x, uvw.w), gridLines(S, r.y, uvw.w));
  return finish(S, uvw, minor, majorSquare(S, uvw));
};

const triangle = (ctx, uvw) => {
  const { S } = ctx;
  const { q, w } = uvw;
  const b = q.x.mul(-0.5).add(q.y.mul(0.866));
  const c = q.x.mul(-0.5).sub(q.y.mul(0.866));
  const minor = S.max(gridLines(S, q.x, w), S.max(gridLines(S, b, w), gridLines(S, c, w)));
  return finish(S, uvw, minor, majorSquare(S, uvw));
};

const nodes = (ctx, uvw) => {
  const { S } = ctx;
  const { q, w } = uvw;
  const sq = S.max(gridLines(S, q.x, w), gridLines(S, q.y, w));
  const f = S.fract(q.add(0.5)).sub(0.5);
  const dots = S.max(S.float(1).sub(S.smoothstep(0.09, w.mul(2).add(0.1), S.length(f))), sq.mul(0.3));
  return finish(S, uvw, dots, majorSquare(S, uvw));
};

/** Hexagons two cells across: the edge of the nearest hexagon of an offset pair of grids. */
const hex = (ctx, uvw) => {
  const { S } = ctx;
  const { vec2, float, mod, dot, abs, max, select } = S;
  const p = uvw.q.mul(0.5);
  const r = vec2(1, 1.7320508);
  const h = r.mul(0.5);
  const a = mod(p, r).sub(h);
  const b = mod(p.sub(h), r).sub(h);
  const gv = select(dot(a, a).lessThan(dot(b, b)), a, b);
  const g = abs(gv);
  const edge = float(0.5).sub(max(dot(g, vec2(0.5, 0.8660254)), g.x));
  const minor = lineCover(S, edge, uvw.w.mul(0.55), S.fwidth(edge));
  return finish(S, uvw, minor, majorSquare(S, uvw));
};

/** Rings and spokes round `uvw.centre` (the centre piece), a bright ring every `major` cells. */
const polar = (ctx, uvw) => {
  const { S } = ctx;
  const { length, atan, max, smoothstep } = S;
  const d = uvw.p.sub(uvw.centre);
  const rad = length(d).div(uvw.cell);
  const rings = gridLines(S, rad, uvw.w);
  const spokesN = 48;
  const turn = atan(d.y, d.x).div(TAU).mul(spokesN);
  const sw = uvw.w.div(rad.max(1)).mul(spokesN / TAU).min(0.3);
  const spokes = gridLines(S, turn, sw, wrapWidth(S, turn, spokesN)).mul(smoothstep(2, 6, rad)).mul(0.6);
  const major = gridLines(S, rad.div(uvw.major), uvw.w.div(uvw.major));
  return finish(S, uvw, max(rings, spokes), major);
};

/** Scanlines across the flight, each cut into segments: a segment may be missing, and a column of segments sits half a
 * line off the rest. */
const scanline = (ctx, uvw) => {
  const { S } = ctx;
  const { float, floor, step, max } = S;
  const seg = floor(uvw.q.x.div(5));
  const jitter = hash21(S, seg, float(1.3)).sub(0.5).mul(0.9);
  const row = floor(uvw.q.y.add(jitter).add(0.5));
  const keep = step(0.3, hash21(S, seg.add(row.mul(7)), float(4.1)));
  const minor = gridLines(S, uvw.q.y.add(jitter), uvw.w).mul(keep);
  const qm = uvw.q.y.div(uvw.major);
  const major = max(gridLines(S, qm, uvw.w.div(uvw.major)).mul(keep), float(0));
  return finish(S, uvw, minor, major);
};

export const GRID_SURFACES = Object.freeze({
  square, diamond, triangle, nodes, hex, polar, scanline,
});

/** The material of a set piece: additive lines in the grid's colours, hidden under the ground (depth tested), fading out
 * toward the far end of the view so a piece comes in without a pop. */
export function wireMaterial(ctx, ink, shape) {
  const { T, S } = ctx;
  const {
    float, mix, smoothstep, length, positionGeometry, positionWorld, cameraPosition,
  } = S;
  const material = new T.MeshBasicNodeMaterial();
  material.transparent = true;
  material.depthWrite = false;
  material.blending = T.AdditiveBlending;
  material.side = T.DoubleSide;
  // additive light does not depend on draw order: one pass for both faces, not a back and a front
  material.forceSinglePass = true;
  material.fog = false;
  const dist = length(positionWorld.sub(cameraPosition));
  const fade = float(1).sub(smoothstep(250, 380, dist));
  // the pattern is in the piece's own frame: the attribute, before the instance's matrix
  const lines = shape(S, positionGeometry, positionWorld);
  const tone = mix(mix(ink.near, ink.far, smoothstep(50, 260, dist)), ink.high, smoothstep(14, 62, positionWorld.y).mul(0.75));
  // the line coverage is the alpha (additive light is `rgb * alpha`), and a pixel off every line is dropped before it blends
  material.colorNode = tone.mul(float(1).add(ink.glow.mul(1.6))).mul(1.4);
  material.opacityNode = lines.mul(fade);
  material.alphaTest = 0.03;
  return material;
}
