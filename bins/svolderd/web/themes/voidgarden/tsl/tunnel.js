/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The tunnel's shader nodes: the vertex hook that bends the land ring into the tube and the colour hook that dresses
// its walls. The vertex function is the twin of `bendOf` in worlds/tunnel.js (same constants, same order of
// operations; the checks read it back against that mirror).
//
//   createTunnelNodes(ctx, TUBE) -> { vertex(node), colour(node), setPhases({ p1, p2 }), setShape(shape), setWired(on), axisY, axisX, extras, light, lamp, tri, colourOf(style), colourWith(surface) }
//     (and, 0.44.0 4.3 hook, mouthK and mouthZ: the cave mouth's daylight uniforms)
//     vertex   the ring's flat world position (vec3: x across, the land's height, z along) to its place on the wall
//     colour   the land's shaded colour (vec4) to the wall's: the land's own detail and art modes lit by the tube's
//              palette, a glow at each rib, a lane down the floor, a strip along the roof, the far end falling
//              into the dark. y is up in the world: the floor is the lowest point of the ellipse (the bend subtracts b cos phi)
//     axisY    the uniform of the axis' height, `axisX` the centre's offset across from the flight line; `extras` 0 or 1 (the budget's `wfx`: the beat's pulse in the lights),
//              `light` 0 to 1 (Motion: Still and reduced stop the pulse)
// The wall's look is a surface (`SURFACES`, the order of `SURFACE_ORDER`): neon rings, hex panels, organic veins, a data wall of
// scrolling code, carved stone with glowing inlays, metal panels with vents, a crystal geode, an LED wall
// showing the spectrum, ice, a glass tube (sky and land seen outside), a liquid tube (water caustics, and the walls
// wobble with the bass in the vertex function). A surface is `(ctx, uvw) -> colour` over the wall's coordinates (`zc` along
// the flight in units, `sc` round the wall in units, `ang`, `round` 0 floor to 1 roof, `pulse`, `lamp` the lamps' colour,
// `tint`, `tri` a third colour turned from the palette's two, `P` the pixel's world position) and is inked on the wall;
// `colourOf(style)` is the hook of one surface alone (the first four, a style's index), each made once.
// `colourWith(surface)` (the last six kept) is a hook of a fill surface function (the fill's blend of two): `surface(ctx, uvw)`.
// The hooks are made once and stay the same functions for every build, so the land wires them once for a visit.

import { codeCell, colourUniform, hash21, inkOf } from './code-text.js';
import { BLEND } from '../worlds/fill.js';
import { REACH } from '../worlds/cave-mouth.js'; // 0.44.0 4.3 hook
import { BEND, RING, SECTION } from '../worlds/tunnel-shape.js';

const TAU = Math.PI * 2;
const sq = (x) => x.mul(x);

/** The names of the fill's surfaces in the order the schedule indexes them: the first four styles, then the other seven. */
export const SURFACE_ORDER = Object.freeze([
  'rings', 'hex', 'veins', 'data', 'carved', 'vents', 'geode', 'led', 'ice', 'glass', 'liquid',
]);
export const LIQUID = SURFACE_ORDER.indexOf('liquid');

/** Neon rings round the tube every 5 units (a thick one every fourth), a pulse running down them, faint spokes. */
const rings = (ctx, zc, ang, pulse) => {
  const { S, u } = ctx;
  const {
    float, floor, fract, mod, step, exp, abs, pow, max, sin,
  } = S;
  const fz = abs(fract(zc.div(5).add(0.5)).sub(0.5));
  const k = floor(zc.div(5).add(0.5));
  const big = step(3.5, mod(k, 4));
  const line = exp(sq(fz.mul(5).div(float(0.14).add(big.mul(0.12)))).negate());
  const run = pow(max(sin(zc.mul(0.09).sub(u.time.mul(2.4))), 0), 2).mul(0.55).add(0.45);
  const fs = abs(fract(ang.div(TAU).mul(28).add(0.5)).sub(0.5));
  const spoke = exp(sq(fs.div(0.06)).negate()).mul(0.2);
  return line.mul(big.mul(0.6).add(0.7)).mul(run.add(pulse.mul(0.5))).add(spoke);
};

/** Hex panels (6 units): bright edges, panels that light on their own count, the beat in them. */
const hexes = (ctx, zc, sc, pulse) => {
  const { S, u } = ctx;
  const {
    float, vec2, floor, fract, mod, select, step, abs, max,
  } = S;
  const p = vec2(zc, sc).div(6);
  const s2 = vec2(1, 1.7320508);
  const a = mod(p, s2).sub(s2.mul(0.5));
  const b = mod(p.sub(s2.mul(0.5)), s2).sub(s2.mul(0.5));
  const gv = select(a.dot(a).lessThan(b.dot(b)), a, b);
  // the cell's centre in half units, a whole number (a float difference would make the hash noise)
  const id = floor(p.sub(gv).mul(2).add(0.5));
  const q = abs(gv);
  const edge = float(0.5).sub(max(q.dot(vec2(0.5, 0.8660254)), q.x));
  const line = float(1).sub(S.smoothstep(0.02, 0.07, edge));
  const h = hash21(S, id.x, id.y);
  const on = step(0.8, fract(h.add(floor(u.time.mul(0.35).add(h.mul(5))).mul(0.37))));
  return line.mul(0.85).add(on.mul(pulse.mul(0.5).add(0.45))).add(h.mul(0.06));
};

/** The nearest two distances and the nearest point's number (0 to 1) of a jittered cell field at `p` (a vec2 in cells). */
const cells = (ctx, p, drift = null) => {
  const { S } = ctx;
  const {
    float, vec2, floor, fract, length, min, max, select,
  } = S;
  const i = floor(p);
  const f = fract(p);
  let f1 = float(8);
  let f2 = float(8);
  let id = float(0);
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const c = i.add(vec2(dx, dy));
      const jit = vec2(hash21(S, c.x, c.y), hash21(S, c.y.add(17.3), c.x.add(5.1)));
      const move = drift ? drift(jit) : jit.mul(0.5).add(0.25);
      const d = length(vec2(dx, dy).add(move).sub(f));
      id = select(d.lessThan(f1), hash21(S, c.x.add(3.3), c.y.add(8.8)), id);
      f2 = min(f2, max(d, f1));
      f1 = min(f1, d);
    }
  }
  return { f1, f2, id };
};

/** Organic veins: the edges of a drifting cellular field (where the two nearest points are near equal). */
const veins = (ctx, zc, sc, pulse) => {
  const { S, u } = ctx;
  const { vec2, sin } = S;
  const p0 = vec2(zc, sc).div(9);
  const p = p0.add(sin(p0.yx.mul(1.3).add(u.time.mul(0.2))).mul(0.35));
  const { f1, f2 } = cells(ctx, p, (jit) => jit.mul(0.5).add(sin(u.time.mul(0.3).add(jit.mul(TAU))).mul(0.25).add(0.25)));
  const vein = S.float(1).sub(S.smoothstep(0, 0.12, f2.sub(f1)));
  return vein.mul(pulse.mul(0.6).add(0.6));
};

/** A data wall: streams of code running along the tube (each round-the-wall column its own speed and way). */
const data = (ctx, zc, sc, pulse) => {
  const { S, u } = ctx;
  const {
    float, vec2, floor, fract, mod, select, step,
  } = S;
  if (!ctx.atlas) return { value: float(0), kind: float(3) };
  const q = sc.div(1.7);
  const col = floor(q);
  const speed = hash21(S, col, float(4.4)).mul(1.6).add(0.6);
  const way = select(hash21(S, col, float(9.1)).lessThan(0.5), float(1), float(-1));
  const run = zc.div(1.7).add(u.time.mul(speed).mul(way));
  const cell = floor(run);
  const f = vec2(fract(run), float(1).sub(fract(q)));
  // a line is 40 cells along the tube, then another line of the column (the cell counts from the line's start)
  const g = codeCell(S, ctx.atlas, vec2(mod(cell, 40), col.add(floor(cell.div(40)).mul(131))), f, floor(u.time.mul(0.6)), float(0.05),
    { min: 5, max: 26 });
  const live = step(0.4, hash21(S, col, float(2.9)));
  return { value: g.cover.mul(live).mul(pulse.mul(0.5).add(0.85)), kind: g.kind };
};

// ---- the surfaces: `(ctx, uvw) -> colour`, `uvw` = { zc, sc, ang, round, pulse, lamp, tint, tri, P } (the wall's coordinates,
// the lamps' colour, the wall's tint, the third colour, the pixel's world position)

const inkMix = (S, w) => S.mix(w.lamp, w.tint, 0.35);

const ringsSurface = (ctx, w) => inkMix(ctx.S, w).mul(rings(ctx, w.zc, w.ang, w.pulse));
const hexSurface = (ctx, w) => inkMix(ctx.S, w).mul(hexes(ctx, w.zc, w.sc, w.pulse));
const veinsSurface = (ctx, w) => inkMix(ctx.S, w).mul(veins(ctx, w.zc, w.sc, w.pulse));
const dataSurface = (ctx, w) => {
  if (!ctx.atlas) return ringsSurface(ctx, w);
  const dg = data(ctx, w.zc, w.sc, w.pulse);
  return inkOf(ctx.S, dg.kind, { a: ctx.u.colA, b: ctx.u.colB, c: w.tri }).mul(dg.value);
};

/** Carved stone: courses of blocks laid in bond, chiselled edges, and runes inlaid in some blocks that glow with the beat. */
const carved = (ctx, w) => {
  const { S, u } = ctx;
  const {
    vec2, float, floor, fract, mod, min, smoothstep, step, sin, abs,
  } = S;
  const q = w.sc.div(4.5);
  const row = floor(q);
  const x = w.zc.div(9).add(mod(row, 2).mul(0.5));
  const f = vec2(fract(x), fract(q));
  const h = hash21(S, floor(x).add(row.mul(17)), row.add(3.1));
  const edge = min(min(f.x, float(1).sub(f.x)).mul(9), min(f.y, float(1).sub(f.y)).mul(4.5));
  const face = smoothstep(0.05, 0.9, edge);
  const grain = hash21(S, floor(w.zc.mul(2.3)), floor(w.sc.mul(2.3))).mul(0.12);
  const stone = w.tint.mul(float(0.3).add(h.mul(0.34)).add(grain)).mul(face);
  // a rune: a wavy line across the block's face, the block's own wave count, lit by the beat
  const line = abs(f.y.sub(0.5).sub(sin(f.x.mul(TAU).mul(floor(h.mul(3)).add(1))).mul(0.2)));
  const rune = float(1).sub(smoothstep(0.03, 0.09, line)).mul(smoothstep(0.3, 0.7, edge)).mul(step(0.74, h));
  const glow = w.lamp.mul(rune).mul(w.pulse.mul(1.2).add(0.75).add(sin(u.time.mul(1.7).add(h.mul(30))).mul(0.2)));
  return stone.add(glow);
};

/** Metal panels (8 by 6 units) with bevelled edges and rivets; every other panel is a vent whose slats show a glow behind. */
const vents = (ctx, w) => {
  const { S, u } = ctx;
  const {
    vec2, float, floor, fract, min, smoothstep, step, sin, length, mix, clamp,
  } = S;
  const px = w.zc.div(8);
  const py = w.sc.div(6);
  const f = vec2(fract(px), fract(py));
  const e = vec2(min(f.x, float(1).sub(f.x)).mul(8), min(f.y, float(1).sub(f.y)).mul(6));
  const edge = min(e.x, e.y);
  const h = hash21(S, floor(px), floor(py).add(9.7));
  const brushed = hash21(S, floor(w.sc.mul(4)), float(1.7));
  const metal = w.tint.mul(brushed.mul(0.16).add(0.24));
  const bevel = float(1).sub(smoothstep(0, 0.45, edge));
  const rivet = float(1).sub(smoothstep(0.32, 0.55, length(e.sub(0.95))));
  const inner = smoothstep(1.1, 1.6, edge);
  const slot = step(0.5, fract(f.y.mul(7))).mul(inner).mul(step(0.5, h));
  const flick = sin(u.time.mul(3).add(h.mul(40))).mul(0.3).add(0.7);
  const behind = w.lamp.mul(w.pulse.mul(1.1).add(0.45)).mul(flick);
  const body = mix(metal, w.tint.mul(0.1), slot);
  return body.add(w.tint.mul(bevel).mul(0.38)).add(clamp(rivet, 0, 1).mul(0.45)).add(behind.mul(slot));
};

/** A crystal geode: facets, each its own colour from the palette and the third, bright edges, glints that come and go. */
const geode = (ctx, w) => {
  const { S, u } = ctx;
  const {
    vec2, float, floor, fract, smoothstep, step, mix, pow, sin,
  } = S;
  const { f1, f2, id } = cells(ctx, vec2(w.zc, w.sc).div(6));
  const hue = mix(mix(u.colA, u.colB, id), w.tri, step(0.7, fract(id.mul(7))));
  const shade = float(1).sub(smoothstep(0, 0.8, f1)).mul(0.5).add(0.12);
  const edge = float(1).sub(smoothstep(0, 0.1, f2.sub(f1)));
  const tw = pow(sin(u.time.mul(2.1).add(id.mul(60))).mul(0.5).add(0.5), 12);
  const spark = step(0.55, fract(id.mul(13))).mul(tw);
  return hue.mul(shade).add(w.lamp.mul(edge).mul(w.pulse.mul(0.6).add(0.55))).add(float(0.9).mul(spark));
};

/** An LED wall showing the spectrum: columns every 1.3 units along the tube each a band of the spectrum, bars rising from the
 * floor up both walls in rows of round dots, a bright dot at the peak. */
const led = (ctx, w) => {
  const { S, u } = ctx;
  const {
    vec2, float, floor, fract, smoothstep, step, length, mix, clamp, max, int,
  } = S;
  const col = floor(w.zc.div(1.3));
  const k = fract(col.div(32));
  const rows = 40;
  const r = floor(w.round.mul(rows));
  const f = vec2(fract(w.zc.div(1.3)), fract(w.round.mul(rows)));
  const band = mix(mix(u.bass, u.mid, smoothstep(0.2, 0.6, k)), u.high, smoothstep(0.55, 0.95, k));
  const spec = ctx.audio?.spectrum ? ctx.audio.spectrum(int(floor(k.mul(32).mul(2)))) : float(0);
  const jitter = hash21(S, col, float(6.1)).mul(0.3).add(0.85);
  const level = clamp(max(band.mul(0.95), spec.mul(1.7)).mul(jitter).add(0.08), 0, 1).mul(0.9);
  const at = r.add(0.5).div(rows);
  const on = step(at, level);
  const peak = step(at.sub(1 / rows), level).mul(float(1).sub(on));
  const dot = float(1).sub(smoothstep(0.26, 0.4, length(f.sub(0.5))));
  const hue = mix(u.colB, u.colA, at.mul(1.2));
  const lit = hue.mul(on.mul(0.95).add(peak.mul(1.4))).add(w.tri.mul(peak).mul(0.5));
  return dot.mul(lit.add(w.tint.mul(0.05)));
};

/** Ice: frosted pale walls, cracks that hold a faint glow, glints. */
const ice = (ctx, w) => {
  const { S, u } = ctx;
  const {
    vec2, vec3, float, floor, fract, smoothstep, step, sin, mix,
  } = S;
  const pale = mix(vec3(0.62, 0.84, 0.98), u.colA, 0.25);
  const n = sin(w.zc.mul(0.31).add(sin(w.sc.mul(0.23)).mul(2.1))).mul(0.5).add(0.5)
    .mul(sin(w.sc.mul(0.37).sub(w.zc.mul(0.17)).add(1.3)).mul(0.5).add(0.5));
  const { f1, f2 } = cells(ctx, vec2(w.zc, w.sc).div(8));
  const crack = float(1).sub(smoothstep(0, 0.07, f2.sub(f1)));
  const glint = step(0.985, fract(hash21(S, floor(w.zc.mul(1.7)), floor(w.sc.mul(1.7))).add(floor(u.time.mul(2)).mul(0.37))));
  return pale.mul(n.mul(0.24).add(0.2)).add(mix(pale, w.lamp, 0.5).mul(crack).mul(w.pulse.mul(0.5).add(0.55))).add(glint.mul(0.8));
};

/** The outside seen through the wall at world position `P` from the camera: the sky above the horizon, the land below it
 * (a glass tube's view, and a window's), `lamp` the lamps' colour in the land's grid. */
export const outsideOf = (ctx, P, lamp) => {
  const { S, u } = ctx;
  const {
    vec3, float, fract, smoothstep, sin, abs, pow, clamp, mix, normalize, cameraPosition,
  } = S;
  const rd = normalize(P.sub(cameraPosition));
  const up = clamp(rd.y, 0, 1);
  const down = clamp(rd.y.negate(), 0, 1);
  const horizon = mix(u.colB, u.colA, 0.35).mul(0.55);
  const sky = mix(horizon, u.colA.mul(0.06), pow(up, 0.45));
  const cloud = smoothstep(0.55, 1, sin(rd.x.mul(14).add(sin(rd.z.mul(9)).mul(2)).add(u.time.mul(0.04))).mul(0.5).add(0.5))
    .mul(smoothstep(0.05, 0.35, up)).mul(float(1).sub(smoothstep(0.35, 0.7, up)));
  const far = mix(horizon.mul(0.45), u.colA.mul(0.03), smoothstep(0, 0.5, down));
  const gz = rd.z.div(down.add(0.06));
  const gx = rd.x.div(down.add(0.06));
  const field = float(1).sub(smoothstep(0.02, 0.1, abs(fract(gz.mul(0.8).add(P.z.mul(0.01))).sub(0.5)))).mul(smoothstep(0.1, 0.4, down))
    .add(float(1).sub(smoothstep(0.02, 0.1, abs(fract(gx.mul(0.7)).sub(0.5)))).mul(smoothstep(0.1, 0.4, down)).mul(0.5));
  return mix(sky.add(vec3(0.7, 0.8, 0.9).mul(cloud).mul(0.12)), far.add(lamp.mul(field).mul(0.07)), smoothstep(-0.02, 0.02, rd.y.negate()));
};

/** A glass tube: the outside (`outsideOf`) seen from inside through struts that run along it and ring it every 12 units, with
 * a streak of glint. */
const glass = (ctx, w) => {
  const { S, u } = ctx;
  const {
    float, fract, smoothstep, sin, abs, pow, max, mix,
  } = S;
  const outside = outsideOf(ctx, w.P, w.lamp);
  const ring = float(1).sub(smoothstep(0.1, 0.35, abs(fract(w.zc.div(12).add(0.5)).sub(0.5)).mul(12)));
  const mullion = float(1).sub(smoothstep(0.03, 0.09, abs(fract(w.ang.div(Math.PI / 6).add(0.5)).sub(0.5))));
  const strut = max(ring, mullion);
  const glint = pow(max(sin(w.zc.mul(0.07).add(w.ang.mul(2.5)).add(u.time.mul(0.2))), 0), 30).mul(0.15);
  return mix(outside, w.tint.mul(0.28).add(w.lamp.mul(0.05)), strut).add(glint);
};

/** A liquid tube: water-coloured walls crossed by caustics that quicken with the bass (the walls' wobble is the vertex part). */
const liquid = (ctx, w) => {
  const { S, u } = ctx;
  const {
    vec2, float, sin, abs, pow, max, mix,
  } = S;
  const p = vec2(w.zc, w.sc).mul(u.bass.mul(0.1).add(1)).mul(0.18);
  const t = u.time;
  const a = sin(p.x.mul(3.1).add(sin(p.y.mul(2.3).add(t.mul(0.9))).mul(1.6)).add(t.mul(0.7)));
  const b = sin(p.y.mul(3.7).add(sin(p.x.mul(2.7).sub(t.mul(0.8))).mul(1.4)).sub(t.mul(0.6)));
  const caustic = pow(max(float(1).sub(abs(sin(a.add(b).mul(1.8)))), 0), 3);
  const body = mix(u.colB.mul(0.1), u.colA.mul(0.28), a.mul(0.5).add(0.5));
  return body.add(mix(w.lamp, S.vec3(0.8, 0.95, 1), 0.4).mul(caustic).mul(w.pulse.mul(1.2).add(0.6)));
};

export const SURFACES = Object.freeze({
  rings: ringsSurface,
  hex: hexSurface,
  veins: veinsSurface,
  data: dataSurface,
  carved,
  vents,
  geode,
  led,
  ice,
  glass,
  liquid,
});


/** The section's reach (0 to 1 of the ellipse) at the angle `phi` round the wall (0 the floor, pi the roof) for the form weights
 * `formW` (a vec4 node: round, square, hex, flower): the forms' reaches times their weights (worlds/tunnel-shape.js
 * `sectionScale`). The wall's vertex function and the set pieces that follow the section (fill/tunnel.js) read it. */
export const reachOf = (S, formW, phi) => {
  const { float, cos } = S;
  const c4 = cos(phi.mul(4));
  const c6 = cos(phi.mul(6));
  return formW.x
    .add(formW.y.mul(float(SECTION.square.mean).sub(c4.mul(SECTION.square.swing))))
    .add(formW.z.mul(float(SECTION.hex.mean).sub(c6.mul(SECTION.hex.swing))))
    .add(formW.w.mul(float(SECTION.flower.mean).add(c6.mul(SECTION.flower.swing))));
};

const WOBBLE = 1.5;
/** How far the highs (0 to 1) turn the lamps' and the rims' colour toward the accent. */
const HIGH_LEAN = 0.5;
const AXES = ['x', 'y', 'z'];

/** The two uniforms that quiet the tunnel's lights, one pair for a mount (keyed on its uniform block, which every world made ahead inherits): `extras` (0 when the budget sheds the effects) and
 * `light` (0 to 1, Motion: Still and reduced stop the pulse). The wall's nodes and the fill's pieces and openings read the same pair. */
const LIGHTS = new WeakMap();
export const lightsOf = (ctx) => {
  let pair = LIGHTS.get(ctx.u);
  if (!pair) LIGHTS.set(ctx.u, (pair = { extras: ctx.S.uniform(1), light: ctx.S.uniform(1) }));
  return pair;
};

export function createTunnelNodes(ctx, TUBE) {
  const { S, u } = ctx;
  const {
    float, vec3, vec4, uniform, sin, cos, clamp, smoothstep, mix, atan, abs, length, exp, dot, select,
    cameraPosition, positionWorld,
  } = S;
  const axisY = uniform(0);
  const axisX = uniform(0);
  const p1 = uniform(0);
  const p2 = uniform(0);
  const { extras, light } = lightsOf(ctx);
  const lamp = uniform(0);
  const mouthK = uniform(0); // 0.44.0 4.3 hook: the cave mouth's daylight (0 to 1) and the world z of the entry it comes in at
  const mouthZ = uniform(0); // 0.44.0 4.3 hook
  const wired = uniform(0);
  const tri = colourUniform(S, [0.5, 1, 0.5]);
  // the shape (worlds/tunnel-shape.js): the form's weights, the bend, the kick rings (depth, envelope). The openings (windows, the
  // fork) are not the wall's: they are patches of their own (`windowMaterial`, `forkMaterial`)
  const formW = uniform(new ctx.T.Vector4(1, 0, 0, 0));
  // the bend as a function of depth (shape.bendAt): the value before every turn, then each turn's start depth and change
  const bendP = uniform(new ctx.T.Vector4());
  const bendQ = uniform(new ctx.T.Vector4());
  const ringZ = uniform(new ctx.T.Vector4());
  const ringE = uniform(new ctx.T.Vector4());
  const accent = u.colAccent ?? mix(u.colA, u.colB, 0.5);

  const bendAt = (z) => bendP.x
    .add(bendP.z.mul(smoothstep(0, 1, bendP.y.sub(z).div(BEND.ramp))))
    .add(bendQ.y.mul(smoothstep(0, 1, bendQ.x.sub(z).div(BEND.ramp))));
  const pathAt = (z) => {
    const b = bendAt(z);
    const keep = float(1).sub(b.mul(BEND.shrink));
    return sin(z.mul(TAU / TUBE.len1).add(p1)).mul(keep.mul(TUBE.wave1))
      .add(sin(z.mul(TAU / TUBE.len2).add(p2)).mul(keep.mul(TUBE.wave2)))
      .add(b.mul(BEND.amp).mul(sin(z.mul(TAU / BEND.len).add(p1).add(p2.mul(2)))));
  };
  const ribAt = (z) => {
    const c = cos(z.mul(TAU / TUBE.ribEvery)).mul(0.5).add(0.5);
    return c.mul(c).mul(c);
  };


  // the liquid surface's wobble: the walls' push breathes with the bass where the run on show (or the next) is the liquid
  // surface, only with the world's effects and Motion on; zero elsewhere, so the vertex function is `bendOf`'s twin
  const run = ctx.fill?.uniforms?.() ?? null;
  const wobble = (z, phi) => {
    if (!run) return float(0);
    const k = smoothstep(run.edge.sub(BLEND / 2), run.edge.add(BLEND / 2), abs(z));
    const here = select(run.a.equal(LIQUID), float(1), float(0));
    const next = select(run.b.equal(LIQUID), float(1), float(0));
    const swell = sin(z.mul(0.31).add(phi.mul(3)).sub(u.time.mul(2.2)));
    return mix(here, next, k).mul(wired).mul(extras).mul(light).mul(swell).mul(u.bass.mul(1.1).add(0.35)).mul(WOBBLE);
  };

  // the kick rings' ripple (units): each ring's envelope in a bump along the flight
  const ripple = (z) => {
    let r = float(0);
    for (let i = 0; i < RING.max; i++) {
      const x = z.sub(ringZ[AXES[i]]).div(RING.width);
      r = r.add(ringE[AXES[i]].mul(exp(x.mul(x).negate())));
    }
    return r.mul(RING.ripple * TUBE.b);
  };

  const reach = (phi) => reachOf(S, formW, phi);

  const vertex = (p) => {
    const path = pathAt(p.z).add(axisX);
    const phi = clamp(p.x.sub(path).div(TUBE.arc), -Math.PI, Math.PI);
    const d = smoothstep(0, TUBE.reliefAt, p.y).mul(TUBE.relief).add(ribAt(p.z).mul(TUBE.ribDepth)).add(wobble(p.z, phi)).add(ripple(p.z));
    const s = reach(phi);
    return vec3(
      path.add(sin(phi).mul(d.negate().add(s.mul(TUBE.a)))),
      axisY.sub(cos(phi).mul(d.negate().add(s.mul(TUBE.b)))),
      p.z,
    );
  };

  const makeColour = (which, surface = null) => (node) => {
    const P = positionWorld;
    const ex = P.x.sub(pathAt(P.z)).sub(axisX).div(TUBE.a);
    const ey = axisY.sub(P.y).div(TUBE.b);
    // 0 on the floor to pi at the roof, whichever side
    const ang = atan(ex, ey);
    const round = abs(ang).div(Math.PI);
    const pulse = extras.mul(light).mul(u.bass.mul(0.8).add(u.loud.mul(0.5)));
    const lum = clamp(dot(node.rgb, vec3(0.3333)), 0, 0.6);
    const tint = mix(u.colA, u.colB, smoothstep(0.35, 1, round));
    // the lamps' colour wanders between the palette's two and the third with the music
    const wander = sin(lamp).mul(0.5).add(0.5);
    const lampCol0 = mix(mix(u.colA, u.colB, wander), tri.node, sin(lamp.mul(0.63).add(1.3)).mul(0.5).add(0.5).mul(0.7));
    // the highs lean the lamps' colour to the accent
    const lampCol = mix(lampCol0, accent, u.high.mul(HIGH_LEAN));
    // lit from the floor: the lamps are the lane and the ribs, the roof is dark
    const lit0 = mix(float(1), float(0.04), smoothstep(0.08, 0.65, round));
    // the land's detail (its brightness, capped, so the land's sun is not the tube's) in the tube's own two colours
    const wall = mix(node.rgb.mul(0.1), tint.mul(lum.mul(0.7).add(0.05)), 0.8).mul(lit0).mul(0.5);
    const dist = length(P.sub(cameraPosition));
    // a rib seen from close by fills the view: the ribs fade out as they come near
    const rib = ribAt(P.z).mul(smoothstep(4, 22, dist));
    const rib2 = rib.mul(rib);
    const rib4 = rib2.mul(rib2);
    const ribGlow = lampCol.mul(rib4.mul(rib4).mul(float(0.4).add(pulse.mul(0.8))));
    const lane = exp(abs(P.x.sub(pathAt(P.z)).sub(axisX)).div(0.7).pow(2).negate())
      .mul(smoothstep(0.55, 0.95, ey)).mul(float(0.3).add(pulse.mul(0.6)));
    const roof = exp(abs(ex).div(0.045).pow(2).negate()).mul(smoothstep(-0.55, -0.95, ey)).mul(0.3);
    // the wall's pattern (the four styles), faded out toward the dark far end and near the camera, brighter near the lamps' side
    const sc = ang.mul(26);
    const near = smoothstep(2, 10, dist);
    // only the visit's style is in this graph: each style has a hook of its own, made when first asked for
    const style = which;
    const uvw = {
      zc: P.z, sc, ang, round, pulse, lamp: lampCol, tint, tri: tri.node, P,
    };
    // the style's surface (or the fill's own blend of two), the same functions: a surface gives its colour for the wall's coordinates
    const patInk = surface ? surface(ctx, uvw) : SURFACES[SURFACE_ORDER[style]](ctx, uvw);
    const ink = patInk.mul(near).mul(float(0.55).add(round.mul(0.25)));
    const lit0w = wall.add(ribGlow).add(lampCol.mul(lane.mul(0.8))).add(u.colA.mul(roof)).add(ink);
    // the kick rings: a band of the accent colour round the tube at each ring's depth
    let ringsLit = float(0);
    for (let i = 0; i < RING.max; i++) {
      const x = P.z.sub(ringZ[AXES[i]]).div(RING.width * 0.55);
      ringsLit = ringsLit.add(ringE[AXES[i]].mul(exp(x.mul(x).negate())));
    }
    const withRings = lit0w.add(accent.mul(ringsLit).mul(2.2));
    const lit = withRings;
    const far = smoothstep(40, 330, dist);
    // 0.44.0 4.3 hook: daylight from the cave mouth behind the entry, on the wall's own rock after the surface's colour: the wall turns toward
    // warm sunlit stone (the land's own detail, `lum`), a seventh of the surface's colour showing through; full over the first half of `REACH`
    // past the entry, gone `REACH` units in
    const day = float(1).sub(smoothstep(REACH * 0.5, REACH, mouthZ.sub(P.z))).mul(mouthK);
    const stone = vec3(1, 0.72, 0.42).mul(lum.mul(2.4).add(0.6));
    const far0 = mix(lit, u.colA.mul(0.035), far);
    const out = mix(far0, stone.add(far0.mul(0.15)), day);
    return vec4(out.mul(u.fade), 1);
  };

  const hooks = [];
  const surfaceHooks = new Map();
  /** The colour hook of wall style `which` (0 to 3, worlds/looks.js `TUNNEL_STYLES`): one function for each, made once. */
  const colourOf = (which) => (hooks[which] ??= makeColour(which));

  /** The colour hook of a fill surface function `(ctx, uvw) => colour` (worlds/fill.js): one function for each, made once. */
  const colourWith = (surface) => {
    let hook = surfaceHooks.get(surface);
    if (hook) {
      surfaceHooks.delete(surface);
    } else {
      hook = makeColour(0, surface);
      if (surfaceHooks.size >= 6) surfaceHooks.delete(surfaceHooks.keys().next().value);
    }
    surfaceHooks.set(surface, hook);
    return hook;
  };

  // the uniforms the vertex function reads, for the checks
  vertex.uniforms = {
    axisY, axisX, p1, p2, formW, bendP, bendQ, ringZ, ringE,
  };

  return {
    vertex,
    colour: colourOf(0),
    colourOf,
    colourWith,
    axisY,
    axisX,
    extras,
    light,
    lamp,
    mouthK,
    mouthZ,
    tri,
    /** 1 when the build wires the kit's surfaces (the liquid's wobble reads the kit's run), else 0. */
    setWired(on) {
      wired.value = on ? 1 : 0;
    },
    setPhases(ph) {
      p1.value = ph.p1;
      p2.value = ph.p2;
    },
    /** Write the live shape (worlds/tunnel-shape.js `createShape`) into the uniforms: the form's weights, the bend and the rings. */
    setShape(shape) {
      formW.value.set(shape.w[0], shape.w[1], shape.w[2], shape.w[3]);
      bendP.value.set(shape.bend0, shape.rampZ[0], shape.rampD[0], 0);
      bendQ.value.set(shape.rampZ[1], shape.rampD[1], 0, 0);
      ringZ.value.set(shape.ringZ[0], shape.ringZ[1], shape.ringZ[2], 0);
      ringE.value.set(shape.ringE[0], shape.ringE[1], shape.ringE[2], 0);
    },
  };
}

// ---- the openings: patches of their own, drawn only while an opening shows (worlds/fill/tunnel.js `openings`)

/** The depth of a side bore (units) before its far end glows. */
export const BORE = 70;

/** The material of a window's patch (a grid whose `uv` runs -1 to 1 over it): the outside (`outsideOf`) seen through it, a lit rim
 * at its edge, the lamps' colour leaning to the accent with the highs. */
export function windowMaterial(ctx) {
  const { S, T, u } = ctx;
  const {
    float, vec4, uv, abs, max, exp, mix, smoothstep, length, positionWorld, cameraPosition,
  } = S;
  const m = new T.MeshBasicNodeMaterial();
  m.side = T.DoubleSide; // the patch is seen from inside the tube whichever way its grid winds
  const P = positionWorld;
  const accent = u.colAccent ?? mix(u.colA, u.colB, 0.5);
  const lamp = mix(mix(u.colA, u.colB, 0.5), accent, u.high.mul(HIGH_LEAN));
  const lights = lightsOf(ctx);
  const pulse = lights.light.mul(lights.extras).mul(u.bass.mul(0.8).add(u.loud.mul(0.5)));
  const q = max(abs(uv().x), abs(uv().y));
  const e = q.sub(0.97).div(0.035);
  const rim = exp(e.mul(e).negate());
  // the pane: the outside seen through it, darker toward its edges, behind a cross of dark mullions
  const bar = max(float(1).sub(smoothstep(0.015, 0.05, abs(uv().x))), float(1).sub(smoothstep(0.02, 0.06, abs(uv().y))));
  const outside = outsideOf(ctx, P, lamp).mul(1.5).mul(float(1).sub(q.mul(q).mul(0.4))).add(mix(u.colA, u.colB, 0.5).mul(0.08));
  const pane = mix(outside, u.colA.mul(0.05), bar.mul(0.85));
  const rimCol = mix(lamp, accent, 0.5).mul(float(0.7).add(pulse.mul(0.8))).mul(2.2);
  const far = smoothstep(40, 330, length(P.sub(cameraPosition)));
  m.colorNode = vec4(mix(pane.add(rimCol.mul(rim)), u.colA.mul(0.035), far).mul(u.fade), 1);
  return m;
}

/** The material of the fork's patch (a disc grid): a side bore cast by ray from the camera, so it has real depth. The bore is an
 * elliptic cylinder of half sizes `size` (x along the flight, y across the wall, units) round the axis `down` (unit, out of the
 * tube) through the wall point `at`, `across` the unit tangent of the wall there; its walls carry rings of the accent colour that
 * run down it with the lamps' phase `lamp` (the music's, not a clock), the far end glows. Returns `{ material, at, across, down,
 * size, lamp }` (uniforms the life writes). */
export function forkMaterial(ctx) {
  const { S, T, u } = ctx;
  const {
    float, vec2, vec4, uniform, sin, exp, max, pow, mix, dot, sqrt, normalize, length, smoothstep, positionWorld, cameraPosition,
  } = S;
  const m = new T.MeshBasicNodeMaterial();
  m.side = T.DoubleSide;
  const at = uniform(new T.Vector3());
  const across = uniform(new T.Vector3(1, 0, 0));
  const down = uniform(new T.Vector3(0, -1, 0));
  const size = uniform(new T.Vector2(15, 15));
  const lamp = uniform(0);
  const P = positionWorld;
  const accent = u.colAccent ?? mix(u.colA, u.colB, 0.5);
  const lampCol = mix(mix(u.colA, u.colB, 0.5), accent, u.high.mul(HIGH_LEAN));
  const lights = lightsOf(ctx);
  const pulse = lights.light.mul(lights.extras).mul(u.bass.mul(0.8).add(u.loud.mul(0.5)));
  // the fragment and the ray, in the bore's coordinates (the section's unit circle, the depth in units)
  const rel = P.sub(at);
  const p = vec2(rel.z.div(max(size.x, 1e-3)), dot(rel, across).div(max(size.y, 1e-3)));
  const rd = normalize(P.sub(cameraPosition));
  const r = vec2(rd.z.div(max(size.x, 1e-3)), dot(rd, across).div(max(size.y, 1e-3)));
  const into = max(dot(rd, down), 0.02);
  const a = max(dot(r, r), 1e-5);
  const b = dot(p, r);
  const c = dot(p, p).sub(1);
  const hit = sqrt(max(b.mul(b).sub(a.mul(c)), 0)).sub(b).div(a);
  const depth = hit.mul(into);
  const rings = pow(max(sin(depth.mul(0.42).sub(lamp.mul(2.2))), 0), 4).mul(exp(depth.mul(-0.025)));
  const end = smoothstep(BORE * 0.8, BORE * 1.3, depth);
  const bore = u.colB.mul(0.05).add(accent.mul(rings).mul(0.9)).add(mix(u.colB, accent, 0.4).mul(end).mul(0.9));
  const e = length(p).sub(0.96).div(0.05);
  const rimCol = mix(lampCol, accent, 0.5).mul(float(0.7).add(pulse.mul(0.8))).mul(2.2);
  const far = smoothstep(40, 330, length(P.sub(cameraPosition)));
  m.colorNode = vec4(mix(bore.add(rimCol.mul(exp(e.mul(e).negate()))), u.colA.mul(0.035), far).mul(u.fade), 1);
  return { material: m, at, across, down, size, lamp };
}
