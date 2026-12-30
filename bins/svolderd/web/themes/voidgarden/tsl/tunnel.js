/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The tunnel's shader nodes: the vertex hook that bends the land ring into the tube and the colour hook that dresses
// its walls. The vertex function is the twin of `bendOf` in worlds/tunnel.js (same constants, same order of
// operations; the checks read it back against that mirror).
//
//   createTunnelNodes(ctx, TUBE) -> { vertex(node), colour(node), setPhases({ p1, p2 }), setShape(shape), setWired(on), axisY, axisX, extras, light, lamp, tri, colourOf(style), colourWith(surface) }
// (and,  mouthK and mouthZ: the cave mouth's daylight uniforms)
//     vertex   the ring's flat world position (vec3: x across, the land's height, z along) to its place on the wall
//     colour   the land's shaded colour (vec4) to the wall's: the land's own detail and art modes lit by the tube's
//              palette, a glow at each rib, a lane down the floor, a strip along the roof, the far end falling
//              into the dark. y is up in the world: the floor is the lowest point of the ellipse (the bend subtracts b cos phi)
//     axisY    the uniform of the axis' height, `axisX` the centre's offset across from the flight line; `extras` 0 or 1 (the budget's `wfx`: the beat's pulse in the lights),
//              `light` 0 to 1 (Motion: Still stops the pulse)
// The wall's look is a surface (`SURFACES`, the order of `SURFACE_ORDER`; what each is made of is in ./tunnel-walls.js): neon hoops, six-sided
// glass tiles, living tissue, a wall of screens, carved stone with light in its joints, steel plates with vents, a crystal geode, an LED wall
// showing the spectrum, ice, a glass tube (sky and land seen outside), a liquid tube (water caustics, and the walls
// wobble with the bass in the vertex function), bookshelves (the wall stands back behind them; `wallOf` is what they stand on). A surface is
// `(ctx, uvw) -> colour` over the wall's coordinates and is inked on the wall;
// `colourOf(style)` is the hook of one surface alone (the first four, a style's index), each made once.
// `colourWith(surface)` (the last six kept) is a hook of a fill surface function (the fill's blend of two): `surface(ctx, uvw)`.
// The hooks are made once and stay the same functions for every build, so the land wires them once for a visit.

import { colourUniform, hash21 } from './code-text.js';
import { rowOf } from './tunnel-row.js';
import * as walls from './tunnel-walls.js';
import { BLEND } from '../worlds/fill.js';
import { REACH } from '../worlds/cave-mouth.js';
import { ROW } from '../worlds/tunnel-row.js';
import { BEND, RING, SECTION } from '../worlds/tunnel-shape.js';

const TAU = Math.PI * 2;
/** The names of the fill's surfaces in the order the schedule indexes them: the first four styles, then the other eight. */
export const SURFACE_ORDER = Object.freeze([
  'rings', 'hex', 'veins', 'data', 'carved', 'vents', 'geode', 'led', 'ice', 'glass', 'liquid', 'books',
]);
export const LIQUID = SURFACE_ORDER.indexOf('liquid');
export const BOOKS = SURFACE_ORDER.indexOf('books');

/** The bookshelves round the tube: `rows` of them, each along the flight; a book's place on its shelf (`book` units), how far the shelves
 * reach out behind the wall's own line (`deep`), and how far ahead of the camera and behind it the solid books stand (units). */
export const SHELVES = Object.freeze({ rows: 18, book: 2.7, deep: 4.4, ahead: 290, behind: 8 });
/** The number `k` of book `id` on shelf `row`, 0 to 1. */
export const bookHash = (S, id, row, k) => hash21(S, S.mod(id, 389), row.add(k * 23 + 3));
/** The leather of a book: series of a few in the track's three colours, dark hides and pale ones between them. */
export const shelfHide = (S, u, id, row) => {
  const { vec3, mix, step, floor } = S;
  const series = bookHash(S, floor(id.div(4)), row, 1);
  const own = bookHash(S, id, row, 2);
  const dark = mix(vec3(0.17, 0.07, 0.04), vec3(0.07, 0.045, 0.035), own);
  const dyed = mix(mix(mix(dark, u.colB.mul(0.42), step(0.3, series)), u.colA.mul(0.42), step(0.56, series)), (u.colAccent ?? u.colA).mul(0.42), step(0.8, series));
  const c = mix(dyed, vec3(0.5, 0.42, 0.3), step(0.9, own));
  return c.mul(own.mul(0.5).add(0.7));
};
/** The colour of the light under the boards of shelf `row` at depth `z`: every shelf one of the three, a stretch of the next after a while. */
export const shelfLight = (S, u, row, z) => {
  const { mix, step, floor, mod, sin } = S;
  const k = mod(row.add(floor(sin(z.mul(0.011).add(row.mul(1.7))).add(1).mul(1.5))), 3);
  return mix(mix(u.colA, u.colB, step(0.5, k)), u.colAccent ?? u.colA, step(1.5, k));
};

/** The visit's wall colour at depth `z`: a stretch of its first two colours, `k` (0 to 1) from the one to the other, then a stretch of
 * the third. The tube's walls and the sponge's are the same visit's; the sponge is dim all over, where a gold goes brown, so its
 * stretches (`dim`) turn the first two round instead, and the two never mix: `k` picks a face's colour, the second a good deal darker. */
export function wallTint(ctx, k, z, dim = false) {
  const { S, lib } = ctx;
  const own = lib.own('wall');
  const next = S.smoothstep(0.42, 0.62, S.sin(z.mul(0.034)).mul(0.5).add(0.5));
  if (dim) return S.mix(own.main, own.second.mul(0.7), S.step(0.5, S.mix(k, S.float(1).sub(k), S.step(0.5, next))));
  return S.mix(S.mix(own.main, own.second, k), own.accent, next.mul(0.85));
}

/** The outside seen through the wall at world position `P` from the camera: the sky above the horizon, the land below it
 * (a glass tube's view, and a window's), `lamp` the lamps' colour in the land's grid. */
export const outsideOf = (ctx, P, lamp) => {
  const { S } = ctx;
  const u = ctx.u.to?.world ?? ctx.u; // its cable's levels (layers.js)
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

/** The back of the bookshelves (the books themselves are solids of their own, worlds/fill/tunnel-books.js): dark panels, washed by the light
 * under the board above; past the last solid book the same books painted, with the same numbers. */
const books = (ctx, w) => {
  const { S } = ctx;
  const u = ctx.u.to?.world ?? ctx.u; // its cable's levels (layers.js)
  const { float, floor, fract, abs, smoothstep, step, mix, exp, length, cameraPosition } = S;
  const q = w.ang.div(TAU).add(0.5).mul(SHELVES.rows);
  const row = floor(q);
  // 0 at the board under it, 1 at the one above, on either side
  const up = mix(float(1).sub(fract(q)), fract(q), step(0, w.ang));
  const id = floor(w.zc.div(SHELVES.book));
  const solid = float(1).sub(smoothstep(SHELVES.ahead - 60, SHELVES.ahead, length(w.P.sub(cameraPosition))));
  const strip = shelfLight(S, u, row, w.zc);
  const wood = w.tint.mul(0.05).add(0.004);
  const wash = strip.mul(exp(float(1).sub(up).mul(-3.2))).mul(0.16);
  const back = shelfHide(S, u, id, row).mul(smoothstep(0.98, 0.72, up)).mul(smoothstep(0.02, 0.12, up)).mul(smoothstep(0.5, 0.34, abs(fract(w.zc.div(SHELVES.book)).sub(0.5))));
  return mix(back.mul(0.55).add(strip.mul(smoothstep(0.93, 0.99, up)).mul(0.7)), wood.add(wash), solid);
};

/** Without the letters' atlas the wall of screens is the hoops. */
const dataSurface = (ctx, w) => (ctx.atlas ? walls.data(ctx, w) : walls.rings(ctx, w));

export const SURFACES = Object.freeze({
  rings: walls.rings,
  hex: walls.hexes,
  veins: walls.veins,
  data: dataSurface,
  carved: walls.carved,
  vents: walls.vents,
  geode: walls.geode,
  led: walls.led,
  ice: walls.ice,
  glass: walls.glassWith(outsideOf),
  liquid: walls.liquid,
  books,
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
 * `light` (0 to 1, Motion: Still stops the pulse). The wall's nodes and the fill's pieces and openings read the same pair. */
const LIGHTS = new WeakMap();
export const lightsOf = (ctx) => {
  let pair = LIGHTS.get(ctx.u);
  if (!pair) LIGHTS.set(ctx.u, (pair = { extras: ctx.S.uniform(1), light: ctx.S.uniform(1) }));
  return pair;
};

/** The tube's wall as shader functions, one set for a mount (keyed like `lightsOf`): the uniforms the world writes, and
 *   pathAt(z), ribAt(z), ripple(z), reach(phi)   the flight line across, a rib's height, the kick rings' push, the section
 *   booked(z, phi)   how much of the wall is bookshelves there (0 to 1): none where an opening shows
 *   air(u), far(dist)   the colour the far end of everything fades into, and how far it has at `dist` units
 *   at(z, phi)       a place on the wall as the shelves stand on it: smooth, without the land's relief and the ribs */
const WALLS = new WeakMap();
export const wallOf = (ctx, TUBE) => {
  const kept = WALLS.get(ctx.u);
  if (kept) return kept;
  const { S, T } = ctx;
  const {
    float, vec3, uniform, sin, cos, abs, exp, smoothstep, mix, select, max, mod, step,
  } = S;
  const four = (...v) => uniform(new T.Vector4(...v));
  // the shape (worlds/tunnel-shape.js): the form's weights, the bend, the kick rings (depth, envelope), the openings (depth, angle and half
  // sizes; the openings themselves are patches of their own, `windowMaterial` and `forkMaterial`)
  const W = {
    axisY: uniform(0), axisX: uniform(0), p1: uniform(0), p2: uniform(0), wired: uniform(0), formW: four(1, 0, 0, 0),
    // the bend as a function of depth (shape.bendAt): the value before every turn, then each turn's start depth and change
    bendP: four(), bendQ: four(), ringZ: four(), ringE: four(),
    // the light of the tunnel's end in the air: its colour, and how much of the plain dark it takes the place of (worlds/fill/tunnel-end.js)
    haze: four(0, 0, 0, 0),
    // two lamps on the flight, before the camera and further on
    lampA: uniform(new T.Vector3(0, 0, -26)), lampB: uniform(new T.Vector3(0, 0, -90)),
    open: [four(0, 0, 0, 0), four(0, 0, 0, 0), four(0, 0, 0, 0)],
  };
  const bendAt = (z) => W.bendP.x
    .add(W.bendP.z.mul(smoothstep(0, 1, W.bendP.y.sub(z).div(BEND.ramp))))
    .add(W.bendQ.y.mul(smoothstep(0, 1, W.bendQ.x.sub(z).div(BEND.ramp))));
  W.pathAt = (z) => {
    const b = bendAt(z);
    const keep = float(1).sub(b.mul(BEND.shrink));
    return sin(z.mul(TAU / TUBE.len1).add(W.p1)).mul(keep.mul(TUBE.wave1))
      .add(sin(z.mul(TAU / TUBE.len2).add(W.p2)).mul(keep.mul(TUBE.wave2)))
      .add(b.mul(BEND.amp).mul(sin(z.mul(TAU / BEND.len).add(W.p1).add(W.p2.mul(2)))));
  };
  W.ribAt = (z) => {
    const c = cos(z.mul(TAU / TUBE.ribEvery)).mul(0.5).add(0.5);
    return c.mul(c).mul(c);
  };
  // the kick rings' ripple (units): each ring's envelope in a bump along the flight
  W.ripple = (z) => {
    let r = float(0);
    for (let i = 0; i < RING.max; i++) {
      const x = z.sub(W.ringZ[AXES[i]]).div(RING.width);
      r = r.add(W.ringE[AXES[i]].mul(exp(x.mul(x).negate())));
    }
    return r.mul(RING.ripple * TUBE.b);
  };
  W.reach = (phi) => reachOf(S, W.formW, phi);
  /** What the far end of everything in the tube fades into, and how much of it lies over a thing `dist` units away: it is thicker before an end. */
  W.air = (u) => u.colA.mul(0.035).mul(W.haze.w.oneMinus()).add(W.haze.xyz);
  W.far = (dist) => smoothstep(40, W.haze.w.mul(-125).add(330), dist);
  // how much of the run on show (or the next) is the surface `index` at depth `z`
  const run = ctx.fill?.uniforms?.() ?? null;
  W.shareOf = (index, z) => {
    if (!run) return float(0);
    const k = smoothstep(run.edge.sub(BLEND / 2), run.edge.add(BLEND / 2), abs(z));
    return mix(select(run.a.equal(index), float(1), float(0)), select(run.b.equal(index), float(1), float(0)), k).mul(W.wired);
  };
  W.booked = (z, phi) => {
    let shut = float(1);
    for (const o of W.open) {
      const turn = abs(mod(phi.sub(o.y).add(Math.PI), TAU).sub(Math.PI));
      const q = max(abs(z.sub(o.x)).sub(o.z), turn.sub(o.w).mul(26));
      shut = shut.mul(mix(float(1), smoothstep(1, 6, q), step(0.01, o.z)));
    }
    return W.shareOf(BOOKS, z).mul(shut);
  };
  W.at = (z, phi) => {
    const s = W.reach(phi);
    const out = W.booked(z, phi).mul(SHELVES.deep).sub(W.ripple(z));
    return vec3(
      W.pathAt(z).add(W.axisX).add(sin(phi).mul(s.mul(TUBE.a).add(out))),
      W.axisY.sub(cos(phi).mul(s.mul(TUBE.b).add(out))),
      z,
    );
  };
  WALLS.set(ctx.u, W);
  return W;
};

export function createTunnelNodes(ctx, TUBE) {
  const { S } = ctx;
  const u = ctx.u.to?.world ?? ctx.u; // its cable's levels (layers.js)
  const {
    float, vec2, vec3, vec4, uniform, sin, cos, clamp, smoothstep, mix, atan, abs, length, exp, dot, floor, fract, max, normalize, select,
    cameraPosition, positionWorld,
  } = S;
  const wallN = wallOf(ctx, TUBE);
  const row = rowOf(ctx);
  const {
    axisY, axisX, p1, p2, wired, formW, bendP, bendQ, ringZ, ringE, pathAt, ribAt, ripple, reach,
  } = wallN;
  const { extras, light } = lightsOf(ctx);
  const lamp = uniform(0);
  const mouthK = uniform(0); // the cave mouth's daylight (0 to 1) and the world z of the entry it comes in at
  const mouthZ = uniform(0);
  const tri = colourUniform(S, [0.5, 1, 0.5]);
  const accent = u.colAccent ?? mix(u.colA, u.colB, 0.5);

  // the liquid surface's wobble: the walls' push breathes with the bass where the run on show (or the next) is the liquid
  // surface, only with the world's effects and Motion on; zero elsewhere, so the vertex function is `bendOf`'s twin
  const wobble = (z, phi) => {
    const swell = sin(z.mul(0.31).add(phi.mul(3)).sub(u.time.mul(2.2)));
    return wallN.shareOf(LIQUID, z).mul(extras).mul(light).mul(swell).mul(u.bass.mul(1.1).add(0.35)).mul(WOBBLE);
  };

  const vertex = (p) => {
    const path = pathAt(p.z).add(axisX);
    const phi = clamp(p.x.sub(path).div(TUBE.arc), -Math.PI, Math.PI);
    // behind the bookshelves the wall is smooth and stands back by their depth (zero elsewhere, so the function is `bendOf`'s twin)
    const shelved = wallN.booked(p.z, phi);
    const meets = smoothstep(TUBE.meets[1], TUBE.meets[0], abs(phi));
    const own = smoothstep(0, TUBE.reliefAt, p.y).mul(TUBE.relief).mul(meets).add(ribAt(p.z).mul(TUBE.ribDepth));
    const d = own.mul(float(1).sub(shelved)).add(wobble(p.z, phi)).add(ripple(p.z)).sub(shelved.mul(SHELVES.deep));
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
    const tint = wallTint(ctx, smoothstep(0.35, 1, round), P.z);
    // the lamps' colour wanders between the palette's two and the third with the music
    const wander = sin(lamp).mul(0.5).add(0.5);
    const lampCol0 = mix(mix(u.colA, u.colB, wander), tri.node, sin(lamp.mul(0.63).add(1.3)).mul(0.5).add(0.5).mul(0.7));
    // the highs lean the lamps' colour to the accent
    const lampCol = mix(lampCol0, accent, u.high.mul(HIGH_LEAN));
    // a breath of the land's detail (its brightness, capped, so the land's sun is not the tube's) in the tube's own two colours, darker to the roof
    const wall = tint.mul(lum.mul(0.1).add(0.03)).mul(mix(float(1), float(0.04), smoothstep(0.08, 0.65, round)));
    const dist = length(P.sub(cameraPosition));
    const near = smoothstep(2, 10, dist);
    // the row: how lit the cell at a place is by the kicks and by the snares
    const awake = light.mul(extras.mul(0.4).add(0.6));
    const litAt = (z, at, up = float(0)) => row.at(z, at, up).mul(awake);
    // the way in from the wall and the way round it, and the lamps that fly along
    const inward = normalize(vec3(ex.div(-TUBE.a), ey.div(TUBE.b), 0));
    const across = normalize(vec3(ey.mul(TUBE.a), ex.mul(TUBE.b), 0));
    const pale = (c) => mix(c, vec3(1), 0.35);
    const shine = walls.shineOf(S, {
      P, dist, inward, across, air: mix(u.colA, u.colB, 0.5).mul(0.16).add(0.03),
      lamps: [{ at: wallN.lampA, colour: pale(u.colA).mul(2.1), reach: 22 }, { at: wallN.lampB, colour: pale(u.colB).mul(2.6), reach: 40 }],
    });
    // only the visit's style is in this graph: each style has a hook of its own, made when first asked for
    const style = which;
    const uvw = {
      zc: P.z, sc: ang.mul(walls.SC), ang, round, pulse, lamp: lampCol, tint, tri: tri.node, accent, P, dist, lit: litAt, shine, turn: row.way.z,
    };
    // the style's surface (or the fill's own blend of two), the same functions: a surface gives its colour for the wall's coordinates
    const patInk = surface ? surface(ctx, uvw) : SURFACES[SURFACE_ORDER[style]](ctx, uvw);
    const lit0 = wall.add(patInk.mul(near));
    // the rib: a steel hoop with a lamp round it (one seen from close by fills the view: it goes as it comes near)
    const ribZ = floor(P.z.div(TUBE.ribEvery).add(0.5)).mul(TUBE.ribEvery);
    const offRib = P.z.sub(ribZ);
    const bright = walls.deep(S, lampCol);
    const ribHit = litAt(ribZ.sub(1), ang).x.mul(1.5).add(pulse.mul(0.15)).add(0.12);
    const hoop = smoothstep(1.5, 1.3, abs(offRib));
    const steel = shine({ alb: tint.mul(0.12).add(0.03), gz: offRib.mul(-0.55), rough: 0.25, mirror: 0.7 });
    const ribGlow = bright.mul(smoothstep(0.42, 0.16, abs(offRib)).add(exp(abs(offRib).mul(-0.55)).mul(0.24))).add(vec3(smoothstep(0.2, 0, abs(offRib)).mul(0.35))).mul(ribHit).mul(smoothstep(4, 22, dist));
    const lit1 = mix(lit0, steel, hoop).add(ribGlow);
    // a rail down the floor and one along the roof, where the wall's two halves meet: a lamp in each cell of the row
    const beside = P.x.sub(pathAt(P.z)).sub(axisX);
    const inCell = fract(P.z.div(ROW.unit)).sub(0.5).mul(ROW.unit);
    const bulb = length(vec2(max(abs(inCell).sub(2.4), 0), beside));
    const rail = smoothstep(1.35, 1.15, abs(beside)).mul(smoothstep(0.2, 0.5, abs(ey)));
    const railHit = litAt(P.z, select(ey.greaterThan(0), float(0), float(Math.PI)));
    const railInk = bright.mul(railHit.x.mul(2.2).add(pulse.mul(0.15)).add(0.2)).add(accent.mul(railHit.y).mul(1.1));
    const railBody = shine({ alb: tint.mul(0.1).add(0.03), gs: beside.mul(select(ey.greaterThan(0), float(1), float(-1))).mul(0.7), rough: 0.28, mirror: 0.7 });
    const lane = mix(lit1, railBody, rail)
      .add(railInk.mul(smoothstep(0.5, 0.2, bulb).add(smoothstep(0.24, 0, bulb).mul(0.6)).add(exp(bulb.mul(-0.8)).mul(0.16)).mul(smoothstep(0.2, 0.5, abs(ey))).mul(near)));
    // the kick rings' push on the wall takes a breath of the accent colour with it
    let ringsLit = float(0);
    for (let i = 0; i < RING.max; i++) {
      const x = P.z.sub(ringZ[AXES[i]]).div(RING.width * 0.55);
      ringsLit = ringsLit.add(ringE[AXES[i]].mul(exp(x.mul(x).negate())));
    }
    const lit = lane.add(accent.mul(ringsLit).mul(0.3));
    const far = wallN.far(dist);
    // daylight from the cave mouth behind the entry, on the wall's own rock after the surface's colour: the wall turns toward
    // warm sunlit stone (the land's own detail, `lum`), a seventh of the surface's colour showing through; full over the first half of `REACH`
    // past the entry, gone `REACH` units in
    const day = float(1).sub(smoothstep(REACH * 0.5, REACH, mouthZ.sub(P.z))).mul(mouthK);
    const stone = ctx.lib.own('stone').accent.mul(lum.mul(2.4).add(0.6));
    const far0 = mix(lit, wallN.air(u), far);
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
    /** The hits as they stand in the row (worlds/tunnel-row.js `createRow`), and the two lamps on the flight: `x`, `y` and depth of each. */
    setRow(live, xa, za, xb, zb, y) {
      live.write(row);
      wallN.lampA.value.set(xa, y, za);
      wallN.lampB.value.set(xb, y, zb);
    },
    /** Write the live shape (worlds/tunnel-shape.js `createShape`) into the uniforms: the form's weights, the bend and the rings. */
    setShape(shape) {
      formW.value.set(shape.w[0], shape.w[1], shape.w[2], shape.w[3]);
      bendP.value.set(shape.bend0, shape.rampZ[0], shape.rampD[0], 0);
      bendQ.value.set(shape.rampZ[1], shape.rampD[1], 0, 0);
      ringZ.value.set(shape.ringZ[0], shape.ringZ[1], shape.ringZ[2], 0);
      ringE.value.set(shape.ringE[0], shape.ringE[1], shape.ringE[2], 0);
      for (let i = 0; i < 3; i++) {
        const k = shape.openK[i];
        wallN.open[i].value.set(shape.openZ[i], shape.openAng[i], shape.openLen[i] * k, shape.openHalf[i] * k);
      }
    },
  };
}

// ---- the openings: patches of their own, drawn only while an opening shows (worlds/fill/tunnel.js `openings`)

/** The depth of a side bore (units) before its far end glows. */
export const BORE = 70;

/** The lamps as a hole in the wall shows them: the accent, their colour, which leans to it with the highs, and how they pulse with the music. */
function lampsOf(ctx, u) {
  const { mix } = ctx.S;
  const accent = u.colAccent ?? mix(u.colA, u.colB, 0.5);
  const { light, extras } = lightsOf(ctx);
  return { accent, lamp: mix(mix(u.colA, u.colB, 0.5), accent, u.high.mul(HIGH_LEAN)), pulse: light.mul(extras).mul(u.bass.mul(0.8).add(u.loud.mul(0.5))) };
}

/** The material of a window's patch (a grid whose `uv` runs -1 to 1 over it): the outside (`outsideOf`) seen through it, a lit rim
 * at its edge, the lamps' colour leaning to the accent with the highs. */
export function windowMaterial(ctx) {
  const { S, T } = ctx;
  const u = ctx.u.to?.world ?? ctx.u; // its cable's levels (layers.js)
  const {
    float, vec4, uv, abs, max, exp, mix, smoothstep, length, positionWorld, cameraPosition,
  } = S;
  const m = new T.MeshBasicNodeMaterial();
  m.side = T.DoubleSide; // the patch is seen from inside the tube whichever way its grid winds
  const P = positionWorld;
  const { accent, lamp, pulse } = lampsOf(ctx, u);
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
  const { S, T } = ctx;
  const u = ctx.u.to?.world ?? ctx.u; // its cable's levels (layers.js)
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
  const { accent, lamp: lampCol, pulse } = lampsOf(ctx, u);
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
