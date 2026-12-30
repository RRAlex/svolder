/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The underwater world's fill, in TSL (worlds/fill/underwater.js registers it, worlds/underwater.js wires it): the six
// surfaces of the seabed, the ice sheet over the camera, the materials of the set pieces and the two kinds of life.
//
//   SURFACES                      the surfaces in the order the schedule's indices follow: sand, rock, coral, ice, abyss,
//                                 waterline; `ICE`, `ABYSS`, `WATERLINE` their indices
//   surfaceFns(name)              `(ctx, uvw) -> vec3`: the seabed's colour before the water (`uvw`: `{ zc, P, dist, c }`, the
//                                 pixel's world z and position, its distance from the camera and the land's shaded colour)
//   waterColourWith(ctx, blend)   the land's colour hook of a pair's blend (`blend(uvw) -> vec3`, worlds/fill-kit.js
//                                 `blendSurfaces` of the pair): the seabed's colour seen through the water (`waterColour`);
//                                 one function for each pair, made once by the caller
//   iceCover(ctx)                 `(node, world, dist) -> node`: the surface's colour with the ice sheet over it, as far as
//                                 the bag's `amount.ice` says (a slab of pale blue with the light coming through its cracks)
//   pieceMaterial(ctx, kind)      the material of a set piece (`arch`, `pillar`, `vent`): shaded from above, the water's
//                                 colour and caustics on it, fading to the deep colour with the distance
//   shoalMaterial(ctx, cloud, place)
//                                 `{ material, turn, bass, flash }`: the glints of the shoals (the plan's two arrays), placed in the
//                                 vertex shader from the instance and the clock; `turn` (radians), `bass` and `flash` (0 to 1)
//                                 are uniforms the life writes
//   SHOALS, SHOAL_GLINTS, GLINTS  how many shoals, glints a shoal, glints in all (never more than `GLINTS_MAX`)
//   shadowMaterial(ctx)           the manta shadow's: a soft dark shape draped on the seabed (placed by the life's matrices)
//   VENT_HEIGHT                   the vent's chimney height
//
// Every function builds nodes once; nothing here runs per step.

import { FADE, deepOf, lifeColour, waterBag, waterColour } from './underwater.js';
import { sst as smooth } from '../num.js';

/** The vent's chimney height (units), the geometry's (worlds/fill/underwater.js) and the glow's reference. */
export const VENT_HEIGHT = 11;

export const SURFACES = Object.freeze(['sand', 'rock', 'coral', 'ice', 'abyss', 'waterline']);
export const ICE = SURFACES.indexOf('ice');
export const ABYSS = SURFACES.indexOf('abyss');
export const WATERLINE = SURFACES.indexOf('waterline');

/** The land's brightness as the seabed's relief: the surfaces keep the land's shading and change its colours. */
const reliefOf = (S, c, lo = 0.03, hi = 1.1) => S.clamp(S.dot(c, S.vec3(0.3, 0.59, 0.11)), lo, hi);

/** Value noise on the ground plane at `scale` (units a cell), `seed` shifting it. */
const flat = (ctx, P, scale, seed = 0) => ctx.lib.vn(ctx.S.vec3(P.x.mul(1 / scale), seed, P.z.mul(1 / scale)));

/** A thin bright line where the noise `n` crosses one half, `sharp` the line's narrowness. */
const crossing = (S, n, sharp) => S.exp(S.abs(n.sub(0.5)).mul(sharp).pow2().negate());

const sand = (ctx, { P, c }) => {
  const { S, lib } = ctx;
  const n = flat(ctx, P, 5.5);
  const ripple = S.sin(P.x.mul(1.3).add(P.z.mul(0.45)).add(n.mul(7))).mul(0.5).add(0.5);
  const grain = lib.vn(S.vec3(P.x.mul(2.4), 1.7, P.z.mul(2.4)));
  const bed = waterBag(S).bed.node;
  const tone = S.mix(bed, S.mix(bed, S.vec3(0.95), 0.2), ripple.mul(0.6).add(grain.mul(0.4)));
  return tone.mul(reliefOf(S, c).mul(1.1).add(0.12));
};

/** A colour with its hue drawn out: its least part taken off it, the largest kept. */
const deepened = (S, c) => { const low = S.min(c.x, S.min(c.y, c.z)).mul(0.6); const top = S.max(c.x, S.max(c.y, c.z)); return c.sub(low).mul(top.div(S.max(top.sub(low), 0.02))); };

const rock = (ctx, { P, c }) => {
  const { S, lib } = ctx;
  const plate = flat(ctx, P, 2.6, 0.5);
  const crack = crossing(S, plate, 18).add(crossing(S, flat(ctx, P, 1.1, 3.1), 22).mul(0.6));
  const own = waterBag(S).stone.node;
  const tone = S.mix(own.mul(0.55), own.mul(1.9), S.smoothstep(0.2, 0.8, flat(ctx, P, 7, 9.4)));
  // what grows on it covers it in patches of tufts, in its own colour (laid over a rock of another hue it would be grey): dark between
  // the tufts, thin and ragged at the edge
  const tuft = lib.vn(S.vec3(P.x.mul(1.7).sub(P.z.mul(0.9)), 2.2, P.z.mul(1.7).add(P.x.mul(0.9)))).toVar();
  const leaf = lib.vn(S.vec3(P.x.mul(4.3).add(P.z.mul(3.1)), P.x.sub(P.z).mul(0.7), P.z.mul(4.3).sub(P.x.mul(3.1)))).toVar();
  const moss = S.smoothstep(0.6, 0.78, flat(ctx, P, 3.3, 5.2).add(tuft.sub(0.5).mul(0.3)).add(leaf.sub(0.5).mul(0.16))).toVar();
  const shade = reliefOf(S, c).mul(1.2).add(0.1).toVar();
  const grown = deepened(S, waterBag(S).weed.node).mul(shade.mul(0.7).add(0.4)).mul(tuft.mul(tuft).mul(1.9).add(leaf.mul(0.9)).add(0.35));
  return S.mix(tone.mul(shade).mul(S.float(1).sub(S.min(crack, 1).mul(0.85))), grown, moss);
};

const coral = (ctx, { P, c }) => {
  const { S, lib } = ctx;
  const patch = S.smoothstep(0.46, 0.6, flat(ctx, P, 6, 2.2));
  const wob = lib.vn(S.vec3(P.x.mul(0.9), 4.4, P.z.mul(0.8))).mul(6);
  const branch = S.abs(S.sin(P.x.mul(2.2).add(wob))).mul(S.abs(S.sin(P.z.mul(2).sub(wob))));
  const hot = S.mix(S.mix(waterBag(S).glow.node, waterBag(S).bed.node, flat(ctx, P, 14, 7.7)), waterBag(S).weed.node, S.smoothstep(0.55, 0.66, flat(ctx, P, 9, 3.6))).mul(branch.mul(1.1).add(0.55));
  const base = waterBag(S).stone.node.mul(0.4).mul(reliefOf(S, c).add(0.2));
  return S.mix(base, hot.mul(reliefOf(S, c).mul(0.6).add(0.55)), patch);
};

const ice = (ctx, { P, c }) => {
  const { S } = ctx;
  const pale = S.mix(waterBag(S).light.node, S.vec3(0.95), 0.45);
  const slab = S.mix(S.mix(waterBag(S).mid.node, pale, 0.4), pale, flat(ctx, P, 6, 1.3));
  const seam = crossing(S, flat(ctx, P, 4.5, 6.1), 16);
  return slab.mul(reliefOf(S, c).mul(0.9).add(0.15)).add(waterBag(S).light.node.mul(seam).mul(0.9));
};

const abyss = (ctx, { P, c, dist }) => {
  const { S, u, lib } = ctx;
  // the camera's own light is all there is: a cone of it close by, and glints where the light finds a speck of the floor
  const cone = S.exp(dist.mul(-0.085));
  const speck = S.step(0.993, lib.h13(S.floor(P.mul(1.6)))).mul(S.exp(dist.mul(-0.03)));
  const lamp = S.mix(waterBag(S).light.node, S.vec3(0.8), 0.5);
  return c.mul(lamp).mul(cone).mul(1.6).add(waterBag(S).fleck.node.mul(speck).mul(1.4)).add(c.mul(0.03));
};

const waterline = (ctx, { P, c }) => {
  const { S, u } = ctx;
  const t = u.time;
  const a = S.sin(P.x.mul(0.9).add(t.mul(0.6)).add(S.sin(P.z.mul(0.6).add(t.mul(0.4))).mul(1.3)));
  const b = S.sin(P.z.mul(1.1).sub(t.mul(0.5)).add(S.sin(P.x.mul(0.7).sub(t.mul(0.35))).mul(1.2)));
  const web = S.pow(S.max(a.mul(b), 0), 2);
  const bed = S.mix(waterBag(S).bed.node, S.vec3(0.95), 0.15);
  return bed.mul(reliefOf(S, c).mul(1.1).add(0.3)).add(S.mix(waterBag(S).light.node, S.vec3(1), 0.4).mul(web).mul(0.9));
};

const FNS = { sand, rock, coral, ice, abyss, waterline };
export const surfaceFns = (name) => FNS[name];

/** The land's colour hook of a pair's `blend` (`(uvw) -> vec3`, the pair's surfaces blended per pixel): the seabed's colour,
 * seen through the water. */
export function waterColourWith(ctx, blend) {
  const { S } = ctx;
  // the land's colour and the distance are stacked before the blend, so both of its branches read the one variable
  return (colour) => S.Fn(() => {
    const c = colour.rgb.toVar();
    const P = S.positionWorld;
    const dist = S.length(P.sub(S.cameraPosition)).toVar();
    return waterColour(S, ctx.u, S.vec4(blend({ zc: P.z, P, dist, c }), 1));
  })();
}

export function iceCover(ctx) {
  const { S, lib } = ctx;
  const bag = waterBag(S);
  return (node, world, dist) => {
    const n = lib.vn(S.vec3(world.x.mul(0.09), 0, world.z.mul(0.09)));
    const fine = lib.vn(S.vec3(world.x.mul(0.31), 2.5, world.z.mul(0.31)));
    const crack = crossing(S, n, 20).add(crossing(S, fine, 26).mul(0.5));
    const slab = S.mix(bag.mid.node.mul(0.8), S.mix(bag.light.node, S.vec3(0.9), 0.3).mul(0.7), lib.vn(S.vec3(world.x.mul(0.04), 5.1, world.z.mul(0.04))));
    const lit = slab.add(bag.light.node.mul(S.min(crack, 1.4)).mul(1.6));
    return S.mix(node, lit.mul(S.exp(dist.mul(-0.004))), bag.amount.ice);
  };
}

// ---- the set pieces

/** What a piece shows: a colour from the shading of its normal (lit from the surface), its place and its height `h` above
 * the piece's own base (`positionGeometry.y`), before the water. */
const pieceColour = (ctx, kind) => {
  const { S, lib } = ctx;
  const u = ctx.u.to?.world ?? ctx.u; // its cable's levels (layers.js)
  const P = S.positionWorld;
  const lit = S.normalWorld.y.mul(0.5).add(0.5);
  const shade = lit.mul(0.8).add(0.25);
  if (kind === 'arch') {
    // sunlit stone with the reef growing on what faces up: the palette's colours in patches
    const grow = S.smoothstep(0.5, 0.68, lib.vn(P.mul(0.22))).mul(S.smoothstep(0.45, 0.8, S.normalWorld.y));
    const stone = waterBag(S).stone.node.mul(lib.vn(P.mul(0.35)).mul(0.6).add(0.6));
    return S.mix(stone.mul(shade), S.mix(waterBag(S).weed.node, waterBag(S).glow.node, lib.vn(P.mul(0.08))).mul(shade).mul(1.2), grow);
  }
  if (kind === 'pillar') {
    // fluted pale stone with a band every few units and weathering
    const band = S.smoothstep(0.82, 0.9, S.abs(S.sin(P.y.mul(0.62))));
    const wear = lib.vn(P.mul(0.4));
    const pale = S.mix(waterBag(S).bed.node, S.vec3(0.6), 0.55);
    const stone = S.mix(pale, S.mix(pale, waterBag(S).weed.node, 0.5).mul(0.5), S.smoothstep(0.4, 0.8, wear));
    return stone.mul(shade).mul(S.float(1).sub(band.mul(0.45)));
  }
  // a vent: dark chimney rock, glowing at the mouth, the glow pulsing with the bass
  const h = S.positionGeometry.y;
  const mouth = S.smoothstep(0.82, 0.98, h.div(VENT_HEIGHT));
  const pulse = u.bass.mul(1.4).add(0.6);
  const rockCol = S.vec3(0.07, 0.08, 0.1).mul(shade).add(S.vec3(0.1, 0.08, 0.06).mul(lib.vn(P.mul(0.7))).mul(shade));
  return rockCol.add(waterBag(S).fleck.node.mul(mouth).mul(pulse).mul(1.5));
};

export function pieceMaterial(ctx, kind) {
  const { T, S, lib, u } = ctx;
  const material = new T.MeshBasicNodeMaterial();
  material.side = T.DoubleSide;
  const water = waterColour(S, u, S.vec4(pieceColour(ctx, kind), 1));
  material.colorNode = S.vec4(lib.finish(water.rgb, u), 1);
  return material;
}

// ---- the life

/** A glint fades out as it comes near the eye (distances in units): none can fill the view. */
export const EYE = Object.freeze({ from: 1.5, to: 4 });
/** The same fade as `smoothstep(EYE.from, EYE.to, d)` in the shader, for the checks. */
export const eyeFade = (d) => smooth(EYE.from, EYE.to, d);

export const SHOALS = 6;
export const SHOAL_GLINTS = 40;
/** How many glints in all: the most the sea draws (a bound, 256). */
export const GLINTS = SHOALS * SHOAL_GLINTS;
export const GLINTS_MAX = 256;
/** The length along the flight the shoals wrap in (units): they sit from 0.9 of it ahead of the camera to 0.1 behind. */
const SHOAL_BOX_Z = 220;

/** The glints of the shoals: `GLINTS` camera-facing quads, each a place in a cloud (`cloud`: x, y, z, gate, the arrays the
 * life's plan filled) round its cloud's centre (`place`: lateral offset, phase along the flight, height, spin), the centre
 * drifting in a box that wraps along the flight (the bubbles' way: a function of the instance and the clock). `turn` swings
 * every cloud round its centre, the bass swells it, and `flash` (0 to 1, rolled on hat events) lights the glints whose gate it
 * passes, as the flecks do. A glint shrinks away at the wrap's ends, so none pops. Returns `{ material, turn, bass, flash }`. */
export function shoalMaterial(ctx, cloud, place) {
  const { T, S, lib, u } = ctx;
  const {
    float, vec3, vec4, sin, cos, mod, min, cross, normalize, smoothstep, mix, exp, uniform, instanceIndex, positionGeometry,
    cameraPosition, length,
  } = S;
  const turn = uniform(0);
  const bass = uniform(0);
  const flash = uniform(0);
  const cloudBuffer = lib.cpuBuffer(GLINTS, 'vec4');
  const placeBuffer = lib.cpuBuffer(GLINTS, 'vec4');
  lib.upload(cloudBuffer, cloud);
  lib.upload(placeBuffer, place);
  const a = cloudBuffer.element(instanceIndex);
  const b = placeBuffer.element(instanceIndex);
  const t = u.time;
  // the cloud turns about its centre; the bass swells it
  const ang = turn.mul(b.w);
  const swell = float(1).add(bass.mul(0.4));
  const rx = a.x.mul(cos(ang)).sub(a.z.mul(sin(ang)));
  const rz = a.x.mul(sin(ang)).add(a.z.mul(cos(ang)));
  // the centre: a lateral offset from the camera (the flight line), a place along the flight that wraps about the camera
  const along = mod(b.y.mul(SHOAL_BOX_Z).sub(cameraPosition.z), SHOAL_BOX_Z).sub(SHOAL_BOX_Z * 0.9);
  const edge = min(along.add(SHOAL_BOX_Z * 0.9), float(SHOAL_BOX_Z * 0.1).sub(along));
  const centre = vec3(
    cameraPosition.x.add(b.x).add(sin(t.mul(0.07).add(b.y.mul(6.28))).mul(2.5)),
    cameraPosition.y.add(b.z).add(sin(t.mul(0.1).add(b.y.mul(9))).mul(1.2)),
    cameraPosition.z.add(along),
  );
  const at = centre.add(vec3(rx, a.y, rz).mul(swell));
  const twinkle = sin(t.mul(a.w.mul(0.9).add(0.9)).add(a.w.mul(40))).mul(0.5).add(0.5);
  const lit = smoothstep(a.w.mul(0.8), a.w.mul(0.8).add(0.25), flash);
  const size = float(0.2).add(a.w.mul(0.16)).mul(float(1).add(lit.mul(1.4))).mul(smoothstep(0, 20, edge));
  // a quad turned to face the camera
  const to = normalize(at.sub(cameraPosition));
  const right = normalize(cross(to, vec3(0, 1, 0)));
  const up = cross(right, to);
  const g = positionGeometry;
  const material = new T.MeshBasicNodeMaterial();
  material.side = T.DoubleSide;
  material.transparent = true;
  material.depthWrite = false;
  material.blending = T.AdditiveBlending;
  material.positionNode = at.add(right.mul(g.x.mul(size))).add(up.mul(g.y.mul(size)));
  const bag = waterBag(S);
  const dist = length(at.sub(cameraPosition));
  const abyssLift = float(1).add(bag.amount.abyss.mul(3));
  const fog = exp(dist.mul(-0.011));
  const tone = mix(bag.glow.node, bag.fleck.node, lit.mul(0.7).add(a.w.mul(0.3)));
  const power = float(0.3).add(twinkle.mul(0.3)).add(lit.mul(2.2)).add(bass.mul(0.5));
  const disc = S.pow(float(1).sub(smoothstep(0, 1, length(g.xy).mul(2))), 2);
  material.colorNode = vec4(lib.finish(lifeColour(S, tone.mul(power).mul(abyssLift).mul(fog)), u), 1);
  material.opacityNode = disc.mul(smoothstep(EYE.from, EYE.to, dist));
  lib.freeWith(material, cloudBuffer, placeBuffer);
  return { material, turn, bass, flash };
}

/** The manta's shadow: a flat soft shape (the geometry's own, in the xz plane) draped on the seabed, dark, fading with the
 * distance and toward the middle of its length. */
export function shadowMaterial(ctx) {
  const { T, S, lib, u } = ctx;
  const {
    float, vec4, smoothstep, exp, positionGeometry, positionWorld, cameraPosition,
  } = S;
  const material = new T.MeshBasicNodeMaterial();
  material.side = T.DoubleSide;
  material.transparent = true;
  material.depthWrite = false;
  material.polygonOffset = true;
  material.polygonOffsetFactor = -2;
  material.polygonOffsetUnits = -2;
  const g = positionGeometry;
  const dist = S.length(positionWorld.sub(cameraPosition));
  const far = float(1).sub(smoothstep(FADE.from * 0.5, FADE.to, dist));
  material.colorNode = vec4(lib.finish(deepOf(S).mul(0.12), u), 1);
  material.opacityNode = far.mul(0.62).mul(exp(g.z.mul(g.z).mul(-0.01)).mul(0.4).add(0.6));
  return material;
}
