/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The data world's looks in TSL: the six ground surfaces and the materials of the four set pieces. A surface is
// `(ctx, uvw) -> colour` for the data world's colour hook (worlds/data.js builds `uvw`: `p` the ground point's (x, z), `dist`
// the distance to the camera, `y` the land's height, `land` the land's lit colour, `U` the world's uniforms `{ flow, cell }`,
// `cols` the code's three colours); the hook lays the result over the dark ground and shades it with the distance and the
// music. A piece material is additive glass, double sided, with no depth write, faded in and out by the distance, its
// pattern a function of the piece's own coordinates (the pool is packed: nothing here depends on the instance).
//
//   STREAM                      the land's streams (lane width, segment length, odds, sizes, speed)
//   streamsOf(style)            the three code surfaces: 0 rain (lines of code run toward the camera), 1 ledger (rows of
//                               words scroll sideways), 2 static (cells flicker on and off)
//   ascii(ctx, uvw)             the land shaded in text: a character of a ramp from a dot to a block for the land's light
//   hexdump(ctx, uvw)           rows of a memory dump: an address, sixteen bytes, their letters; one byte in a row lit
//   circuits(ctx, uvw)          traces at right angles over the ground, pads at their joints, chips, light running along them
//   burstOf(ctx)                the uniform the beat lights the pieces' text with (the world's life writes it)
//   roomMaterial, windowMaterial, bridgeMaterial, towerMaterial   the pieces' materials
//
// y convention: a glyph lies on the ground upright for a camera looking toward -z (its top toward -z, the atlas's rows
// count from the bottom): `f.y` is `1 - fract(z / size)`. Nothing here reads `screenUV`.

import { ATLAS, CHARS } from '../layers/marks-plan.js';
import { codeCell, hash21, inkOf } from './code-text.js';
import {
  aaBelow, aaStep, MIN_PX, rampEdge,
} from './atmo/edge.js';
import { gridLines } from './grid.js';

export const STREAM = Object.freeze({
  lane: 14, seg: 110, present: 0.3, sizes: Object.freeze([0.3, 0.5, 0.95]), speed: Object.freeze([0.8, 2.6]),
});

/** The atlas's characters from lightest to densest, by cell index. */
export const RAMP = Object.freeze(['·', '.', ':', '-', '/', '7', '8', '#'].map((c) => CHARS.indexOf(c)));

const softOf = (S, dist) => S.clamp(dist.mul(0.004), 0, 0.3);

/** The coverage 0 to 1 of atlas cell `idx` (a float) at `f` (0 to 1 across the cell, y up). */
function glyph(S, atlas, idx, f, soft) {
  const { float, vec2, mod, floor } = S;
  const c = mod(idx, ATLAS.cols);
  const r = floor(idx.div(ATLAS.cols));
  const at = vec2(c.add(f.x).div(ATLAS.cols), float(ATLAS.rows - 1).sub(r).add(f.y).div(ATLAS.rows));
  const d = S.texture(atlas, at).r;
  // the ramp is the soft one the distance asks for, never under a pixel and a half of the field's slope
  return rampEdge(S, d, float(0.5).sub(soft.mul(0.175)), soft.mul(0.275).add(0.04), S.fwidth(d));
}

/** The code surfaces: the lines of characters the data world always had, a lane's segment holding one stream at a size
 * of its own, coloured by token. `style` is 0 rain, 1 ledger or 2 static. */
export const streamsOf = (style) => (ctx, uvw) => {
  const { S, u, atlas } = ctx;
  const {
    U, p, dist, cols,
  } = uvw;
  const {
    float, vec2, floor, fract, mod, pow, select, step,
  } = S;
  // the streams: a lane's segment holds one (sparsely), at a size of its own
  const laneId = floor(p.x.div(STREAM.lane));
  const offset = hash21(S, laneId, float(3.3)).mul(STREAM.seg);
  const segId = floor(p.y.add(offset).div(STREAM.seg));
  const key = hash21(S, laneId.add(segId.mul(7.7)), float(1.9));
  const present = step(key, STREAM.present);
  const sizeClass = floor(hash21(S, laneId, segId.add(5)).mul(3));
  const size = select(sizeClass.lessThan(0.5), float(STREAM.sizes[0]), select(sizeClass.lessThan(1.5), float(STREAM.sizes[1]),
    float(STREAM.sizes[2]))).mul(U.cell);
  const q = vec2(p.x.sub(laneId.mul(STREAM.lane)).div(size), p.y.div(size));
  // every style scrolls the lines; the ledger also slides each line sideways its own way, the static rolls them slower
  const speed = hash21(S, laneId.add(segId), float(8.8)).mul(STREAM.speed[1] - STREAM.speed[0]).add(STREAM.speed[0]);
  const roll = q.y.sub(U.flow.mul(speed).mul(style < 2 ? 1 : 0.4));
  const rowId = floor(roll).add(laneId.mul(131)).add(segId.mul(17));
  const dir = hash21(S, rowId, float(313)).sub(0.5).mul(2);
  const qx = style === 1 ? q.x.sub(U.flow.mul(0.9).mul(dir)) : q.x;
  const id = vec2(mod(floor(qx), floor(float(STREAM.lane).div(size))), rowId);
  const f = vec2(fract(qx), float(1).sub(fract(roll)));
  const tick = floor(U.flow.mul(style === 2 ? 1.6 : 0.25).add(hash21(S, id.x, id.y).mul(30)));
  const g = codeCell(S, atlas, id, f, style === 2 ? tick : float(0), softOf(S, dist));
  const tone = inkOf(S, g.kind, cols);
  // each style's own light: rain a bright head with the lines behind it fading, ledger words lit or dark, static cells on and off
  let lit;
  if (style === 0) {
    const head = fract(U.flow.mul(0.2).mul(speed).add(key).sub(rowId.div(20)));
    lit = pow(float(1).sub(head), float(3)).mul(0.9).add(0.1);
  } else if (style === 1) {
    lit = step(0.28, hash21(S, floor(id.x.div(5)).add(laneId.mul(7)), rowId)).mul(0.85).add(0.15);
  } else {
    lit = step(0.55, hash21(S, id.x.add(tick.mul(7)), rowId)).mul(0.9).add(0.1);
  }
  const panel = u.colB.mul(0.02).mul(present);
  return tone.mul(g.cover).mul(lit).mul(present).add(panel);
};

/** The land shaded in text: each cell is a character from the ramp by the land's own light (and its height), so the
 * terraces read as bands of denser characters; a slow shimmer turns the cells over. */
export const ascii = (ctx, uvw) => {
  const { S, u, atlas } = ctx;
  const {
    U, p, dist, y, land,
  } = uvw;
  const {
    float, vec2, vec3, floor, fract, mix, select, sin, clamp, smoothstep, dot,
  } = S;
  const size = U.cell.mul(0.8);
  const q = vec2(p.x.div(size), p.y.div(size));
  const id = floor(q);
  const f = vec2(fract(q.x), float(1).sub(fract(q.y)));
  const h = hash21(S, id.x, id.y);
  const lum = dot(land, vec3(0.3, 0.59, 0.11));
  const shimmer = sin(U.flow.mul(0.9).add(h.mul(6.2832))).mul(0.05);
  const level = clamp(lum.mul(10).add(smoothstep(0, 9, y).mul(0.45)).add(h.sub(0.5).mul(0.4)).add(shimmer).add(0.1), 0, 0.999);
  const step = floor(level.mul(RAMP.length));
  let idx = float(RAMP[RAMP.length - 1]);
  for (let i = RAMP.length - 2; i >= 0; i--) idx = select(step.lessThan(i + 0.5), float(RAMP[i]), idx);
  const cover = glyph(S, atlas, idx, f, softOf(S, dist));
  const tone = mix(u.colA, u.colB, smoothstep(0.35, 1, level));
  return tone.mul(cover).mul(level.mul(0.9).add(0.3));
};

/** A hexadecimal memory dump: rows scroll toward the camera; each row is an eight-digit address, sixteen bytes of two digits
 * (a third of them zero, dim), then the bytes as letters; some rows are blank, a few bytes change, and one byte in a few
 * rows is lit. 76 character cells a line, tiled across the ground. */
export const hexdump = (ctx, uvw) => {
  const { S, atlas } = ctx;
  const u = ctx.u.to?.world ?? ctx.u; // its cable's levels (layers.js)
  const { U, p, dist } = uvw;
  const {
    float, vec2, vec3, floor, fract, mix, mod, pow, select, step, abs,
  } = S;
  const rowH = U.cell.mul(0.9);
  const dw = rowH.mul(0.6);
  const rq = p.y.div(rowH).sub(U.flow.mul(0.6));
  const row = floor(rq);
  const cq = p.x.div(dw);
  const cx = floor(cq);
  const ci = mod(cx, 76);
  const blk = floor(cx.div(76));
  const f = vec2(fract(cq), float(1).sub(fract(rq)));
  const rk = row.add(blk.mul(37));
  const tick = floor(U.flow.mul(0.4));
  const inAddr = ci.lessThan(8);
  const j = ci.sub(10);
  const bi = floor(j.div(3));
  const pos = j.sub(bi.mul(3));
  const inByte = ci.greaterThanEqual(10).and(ci.lessThan(58)).and(pos.lessThan(1.5));
  const inText = ci.greaterThanEqual(60);
  const which = select(inText, ci.sub(60), bi);
  // the byte: zero a third of the time, a few change as the dump runs
  const bk = which.add(blk.mul(17));
  const live = step(0.3, hash21(S, bk, rk.add(0.5)));
  const change = step(0.88, hash21(S, which.add(blk.mul(5)), rk.add(2.1)));
  const value = floor(hash21(S, bk, rk.mul(1.3).add(change.mul(tick))).mul(255).add(1)).mul(live);
  const digit = select(pos.lessThan(0.5), floor(value.div(16)), mod(value, 16));
  const addr = floor(mod(floor(abs(row).mul(16).div(pow(float(16), float(7).sub(ci)))), 16));
  const letter = select(value.lessThan(0.5), float(CHARS.indexOf('.')), select(hash21(S, which.add(blk), rk.add(9)).greaterThan(0.45),
    mod(value, 26).add(10), mod(value, 10)));
  const idx = select(inAddr, addr, select(inByte, digit, letter));
  const shown = select(inAddr.or(inByte).or(inText), float(1), float(0));
  const live2 = step(0.16, hash21(S, row, blk.add(4.4)));
  const cover = glyph(S, atlas, idx, f, softOf(S, dist));
  const pale = vec3(0.8, 0.9, 1).mul(0.55);
  const tone = select(inAddr, u.colB.mul(0.8), select(inByte, mix(u.colA.mul(0.3), u.colA, step(0.5, value)), pale));
  // the lit byte of a row (a tenth of the rows), in its digits and its letter
  const hot = step(0.9, hash21(S, row, float(1.7))).mul(step(abs(which.sub(floor(hash21(S, row, float(2.9)).mul(16)))), 0.5))
    .mul(select(inAddr, float(0), float(1)));
  const lit = hot.mul(u.bass.mul(1.2).add(1.1)).add(1);
  return tone.mul(cover).mul(shown).mul(live2).mul(lit);
};

/** Circuit traces: a lattice of cells, each edge a trace with the odds 0.52, a pad at some joints, a chip in some cells; lights
 * of its own speed run along the traces (louder with the bass). */
export const circuits = (ctx, uvw) => {
  const { S } = ctx;
  const u = ctx.u.to?.world ?? ctx.u; // its cable's levels (layers.js)
  const { U, p } = uvw;
  const {
    float, vec2, floor, fract, step, smoothstep, exp, length,
  } = S;
  const s = U.cell.mul(2.4);
  const q = vec2(p.x.div(s), p.y.div(s));
  const id = floor(q);
  const f = fract(q);
  // a trace is never under a pixel and a half across, on either axis (a trace along x is as wide as a pixel spans in q.y): its
  // width is a share of a cell, widened to that and dimmed by the share it lost, so its light is the unwidened trace's
  const wx = S.max(float(0.05), S.fwidth(q.x).mul(MIN_PX * 0.8));
  const wy = S.max(float(0.05), S.fwidth(q.y).mul(MIN_PX * 0.8));
  const edgeH = (ix, iz) => step(hash21(S, ix.add(0.37), iz), 0.52);
  const edgeV = (ix, iz) => step(hash21(S, ix, iz.add(0.71)), 0.52);
  const trace = (d, w) => float(1).sub(smoothstep(w.mul(0.45), w, d)).mul(float(0.05).div(w));
  // a light on an edge: a head per edge at the edge's own speed, a tail behind it
  const lamp = (ix, iz, along, k) => {
    const speed = hash21(S, ix.add(k), iz).mul(0.4).add(0.2);
    const head = fract(U.flow.mul(speed).add(hash21(S, iz.add(k), ix)));
    const behind = fract(head.sub(along));
    return exp(behind.mul(-9)).mul(step(0.55, hash21(S, ix.add(k * 3.1), iz.add(2.2))));
  };
  const up = id.y.add(1);
  const right = id.x.add(1);
  const run = u.bass.mul(1.6).add(1.4);
  const hb = edgeH(id.x, id.y);
  const ht = edgeH(id.x, up);
  const vl = edgeV(id.x, id.y);
  const vr = edgeV(right, id.y);
  const dB = f.y;
  const dT = float(1).sub(f.y);
  const dL = f.x;
  const dR = float(1).sub(f.x);
  const lines = hb.mul(trace(dB, wy)).mul(lamp(id.x, id.y, f.x, 0).mul(run).add(0.22))
    .add(ht.mul(trace(dT, wy)).mul(lamp(id.x, up, f.x, 0).mul(run).add(0.22)))
    .add(vl.mul(trace(dL, wx)).mul(lamp(id.x, id.y, f.y, 5).mul(run).add(0.22)))
    .add(vr.mul(trace(dR, wx)).mul(lamp(right, id.y, f.y, 5).mul(run).add(0.22)));
  // pads at the joints (a ring with a hole), a chip body in some cells
  const near = vec2(floor(f.x.add(0.5)), floor(f.y.add(0.5)));
  const dn = length(f.sub(near));
  const joint = id.add(near);
  const padOn = step(hash21(S, joint.x, joint.y.add(8.3)), 0.5);
  const pad = float(1).sub(smoothstep(0.1, 0.14, dn)).sub(float(1).sub(smoothstep(0.04, 0.06, dn))).mul(padOn);
  const chipOn = step(0.92, hash21(S, id.x.add(3.9), id.y.add(1.1)));
  const inside = step(0.24, f.x).mul(step(f.x, 0.76)).mul(step(0.24, f.y)).mul(step(f.y, 0.76));
  const chip = chipOn.mul(inside.mul(0.2).add(inside.mul(float(1).sub(smoothstep(0.02, 0.05, length(f.sub(0.5).abs().sub(0.2))))).mul(0.5)));
  return u.colA.mul(lines.mul(0.8)).add(u.colB.mul(pad.mul(1.1).add(chip)));
};

// ------------------------------------------------------------------------------------------------------ the pieces

const BURSTS = new WeakMap();

/** The uniform the beat lights the pieces' text with: one for the page (both builds of a world share it). */
export function burstOf(ctx) {
  let b = BURSTS.get(ctx.u);
  if (!b) {
    b = ctx.S.uniform(0);
    BURSTS.set(ctx.u, b);
  }
  return b;
}

/** An additive glass material whose colour `make(parts)` computes: `parts` has `loc` the piece's own coordinates, `n` its face's
 * normal, `dist` the distance to the camera and `cols`; the result is faded out near the camera and toward the far end. */
function shell(ctx, make) {
  const { T, S, u, lib } = ctx;
  const {
    float, vec4, length, smoothstep, mix, cameraPosition, positionWorld, positionGeometry, normalGeometry, varying,
  } = S;
  const material = new T.MeshBasicNodeMaterial();
  material.transparent = true;
  material.depthWrite = false;
  material.side = T.DoubleSide;
  // additive with no depth write is order free: one pass, not a back and a front one
  material.forceSinglePass = true;
  material.blending = T.AdditiveBlending;
  const dist = length(positionWorld.sub(cameraPosition));
  const fade = smoothstep(5, 18, dist).mul(float(1).sub(smoothstep(160, 320, dist)));
  const loc = varying(positionGeometry, 'dpLoc');
  const n = varying(normalGeometry, 'dpN');
  const cols = { a: u.colA, b: u.colB, c: mix(u.colA.zxy, u.colB.yzx, 0.5) };
  const ink = make({
    loc, n, dist, cols, burst: burstOf(ctx),
  }).mul(fade);
  material.colorNode = vec4(lib ? lib.finish(ink, u) : ink, 1);
  return material;
}

/** A screen's text: `cc` the cell coordinates (x across, y up) of the screen's inside, `scroll` how far the lines have run,
 * `key` a number of the screen. */
function screenText(ctx, cc, scroll, key, burst, cols, cells) {
  const { S, atlas } = ctx;
  const {
    float, vec2, floor, fract, step,
  } = S;
  const up = cc.y.sub(scroll);
  const line = floor(up);
  const col = floor(cc.x);
  const id = vec2(col, line.add(key.mul(7)));
  const f = vec2(fract(cc.x), fract(up));
  const g = codeCell(S, atlas, id, f, floor(scroll.mul(0.3)), float(0.04), { min: 3, max: cells, comment: 0.12 });
  const flash = burst.mul(step(0.5, hash21(S, col.add(line), key.add(3.3))));
  return inkOf(S, g.kind, cols).mul(g.cover).mul(flash.mul(1.4).add(0.85));
}

/** The terminal room: an open-ended hall, screens on both walls and the ceiling in frames, a dim floor grid; the screens run text and
 * light more cells on a beat. Faces are told by their normals: walls +-x (coordinates z, y), ceiling and floor +-y (x, z). */
export function roomMaterial(ctx) {
  const { S, u } = ctx;
  const {
    float, vec2, floor, fract, abs, step, mix, select, max,
  } = S;
  return shell(ctx, ({ loc, n, cols, burst }) => {
    const wall = step(0.5, abs(n.x));
    const pc = select(wall.greaterThan(0.5), vec2(loc.z, loc.y), vec2(loc.x, loc.z));
    const grid = pc.div(vec2(0.6, 0.5));
    const cs = floor(grid);
    const sf = fract(grid);
    // the frame's and the screens' edges are one pixel wide: `fwidth` of the grid (smooth where its `fract` is not)
    const gw = S.fwidth(grid);
    const inside = (x, y, a, b) => aaStep(S, a, x, gw.x).mul(aaBelow(S, 1 - a, x, gw.x))
      .mul(aaStep(S, b, y, gw.y)).mul(aaBelow(S, 1 - b, y, gw.y));
    const inner = inside(sf.x, sf.y, 0.08, 0.1);
    const frame = inside(sf.x, sf.y, 0.03, 0.04).sub(inner);
    const sp = sf.sub(vec2(0.08, 0.1)).div(vec2(0.84, 0.8));
    const key = cs.x.add(cs.y.mul(5)).add(wall.mul(11));
    const on = step(0.18, hash21(S, cs.x, cs.y.add(wall.mul(7))));
    const speed = hash21(S, key, float(1.4)).mul(0.9).add(0.6);
    const text = screenText(ctx, vec2(sp.x.mul(11), sp.y.mul(8)), u.time.mul(speed), key, burst, cols, 11);
    const screens = text.mul(inner).mul(on).add(mix(cols.a, cols.b, 0.5).mul(inner.mul(on).mul(0.05)))
      .add(cols.b.mul(frame.mul(0.5)));
    // the floor's lines: 0.06 of a cell wide, both edges filtered
    const floorGrid = max(gridLines(S, loc.x.mul(3).add(0.03), float(0.06)), gridLines(S, loc.z.mul(3).add(0.03), float(0.06)));
    const floorInk = cols.a.mul(floorGrid.mul(0.18).add(0.03));
    return select(n.y.greaterThan(0.5), floorInk, screens);
  });
}

/** A floating terminal window: a title bar, a frame, lines of text scrolling, a block cursor that lights on the beat. */
export function windowMaterial(ctx) {
  const { S, u } = ctx;
  const {
    float, vec2, mix, max, abs,
  } = S;
  return shell(ctx, ({ loc, cols, burst }) => {
    const x = loc.x.mul(0.5).add(0.5);
    const y = loc.y.div(1.24).add(0.5);
    const box = (x0, x1, y0, y1) => aaStep(S, x0, x).mul(aaBelow(S, x1, x)).mul(aaStep(S, y0, y)).mul(aaBelow(S, y1, y));
    const bar = aaStep(S, 0.9, y);
    const border = float(1).sub(box(0.02, 0.98, 0.015, 0.985));
    const body = box(0.04, 0.96, 0.05, 0.87);
    const sp = vec2(x.sub(0.04).div(0.92), y.sub(0.05).div(0.82));
    const text = screenText(ctx, vec2(sp.x.mul(26), sp.y.mul(9)), u.time.mul(0.7), float(1), burst, cols, 24);
    // the cursor: a block after the last line, lit by the beat
    const cur = box(0.04, 0.1, 0.05, 0.14).mul(burst.mul(0.8).add(0.35));
    const dot = (at) => aaBelow(S, 0.012, abs(x.sub(at)));
    const dots = max(dot(0.06), max(dot(0.1), dot(0.14))).mul(bar);
    return text.mul(body).mul(1.5).add(cols.b.mul(bar.mul(0.4).add(border.mul(1.1)))).add(cols.a.mul(cur.mul(1.2)))
      .add(mix(cols.a, cols.b, 0.5).mul(body.mul(0.04))).add(dots.mul(0.4));
  });
}

/** A bridge of text: a deck over the flight with running lines along it, lit edges, and pillars with light climbing them. */
export function bridgeMaterial(ctx) {
  const { S, u } = ctx;
  const {
    float, vec2, floor, fract, step, abs, select, smoothstep,
  } = S;
  return shell(ctx, ({ loc, n, cols, burst }) => {
    const deck = step(1.1, loc.y);
    const faceUp = step(0.5, abs(n.y));
    // the deck's top and bottom: lines of code running along it
    const cc = vec2(loc.x.div(0.07).add(u.time.mul(2.2)), loc.z.div(0.085).add(3));
    const id = vec2(floor(cc.x), floor(cc.y));
    const f = vec2(fract(cc.x), fract(cc.y));
    const g = codeCell(S, ctx.atlas, id, f, floor(u.time.mul(0.4)), float(0.04), { min: 6, max: 40, comment: 0.1 });
    const flash = burst.mul(step(0.5, hash21(S, id.x, id.y)));
    const text = inkOf(S, g.kind, cols).mul(g.cover).mul(flash.mul(1.2).add(0.9)).mul(faceUp);
    const edge = float(1).sub(smoothstep(0.01, 0.035, float(0.25).sub(abs(loc.z)))).mul(deck);
    const side = deck.mul(float(1).sub(faceUp)).mul(cols.a).mul(0.35);
    // the pillars: a glow with a light climbing
    const climb = fract(loc.y.mul(0.9).sub(u.time.mul(0.5)));
    const pillar = float(1).sub(deck).mul(climb.mul(climb).mul(climb).mul(1.1).add(0.12));
    return select(deck.greaterThan(0.5), text.add(cols.b.mul(edge.mul(0.6))).add(side), cols.a.mul(pillar));
  });
}

/** A server tower: racks of small lights in rows, each row at its own rate, a sweep climbing the tower, a beacon on top. */
export function towerMaterial(ctx) {
  const { S, u } = ctx;
  const {
    float, floor, fract, step, abs, select, mix, exp, sin, smoothstep,
  } = S;
  return shell(ctx, ({ loc, n, cols, burst }) => {
    const sideX = step(0.5, abs(n.x));
    const across = select(sideX.greaterThan(0.5), loc.z, loc.x).add(0.5);
    const above = step(0, loc.y);
    const ry = loc.y.div(0.14);
    const rid = floor(ry);
    const rf = fract(ry);
    const lq = across.mul(8);
    const lid = floor(lq);
    const lf = fract(lq);
    const rate = hash21(S, rid, float(2.2)).mul(2.5).add(0.5);
    const tick = floor(u.time.mul(rate).add(hash21(S, rid, lid).mul(9)));
    const lit = step(0.5, hash21(S, lid.add(rid.mul(8.3)), tick)).mul(0.8).add(burst.mul(0.5)).add(0.1);
    const lamp = step(0.2, lf).mul(step(lf, 0.8)).mul(step(0.3, rf)).mul(step(rf, 0.7));
    const tone = mix(cols.a, cols.b, step(0.6, hash21(S, rid, float(7.7))));
    const sweep = exp(abs(fract(u.time.mul(0.12)).mul(7).sub(loc.y)).mul(-1.6)).mul(0.5);
    const racks = tone.mul(lamp).mul(lit).mul(above).mul(step(loc.y, 6)).add(cols.a.mul(sweep).mul(0.15).mul(above));
    const beacon = cols.b.mul(step(6, loc.y)).mul(sin(u.time.mul(3)).mul(0.5).add(0.55)).mul(1.4);
    const top = cols.a.mul(0.05).mul(smoothstep(0.4, 0.6, abs(n.y)));
    return racks.add(beacon).add(top);
  });
}
