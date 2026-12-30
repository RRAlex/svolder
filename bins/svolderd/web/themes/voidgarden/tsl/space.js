/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The space world's shader nodes: the four nebula moods (the world's fill surfaces) and the materials of its set pieces and
// life. Each takes the context (`ctx.T`, `ctx.S`, `ctx.lib`, `ctx.u`) and makes new nodes and materials on every call, so a
// world made ahead and the live one hold their own.
//
//   MOODS                    the mood names in the order of the fill's surfaces
//   gasTones(ctx, seed)      the matching set of colours each mood wears on the visit `seed`, by name
//   moodOf(ctx, name, w)     the colour (vec3) of the nebula mood `name` for the dome's direction: `w` holds the nodes the
//                            dome computed once (`n` the noise, `dens` its density, `patch`, `hue`, `band`, `bandN`,
//                            `hueBias` a number of the seed) and `tones` (gasTones); the dome mixes the moods by their weights
//   (the pieces read their own shape's coordinates through `positionGeometry`: on an instanced mesh `positionLocal` is already
//   the instance's place)
//   planetMaterial, beltMaterial, stationMaterial, ringMaterial
//                            the set pieces' materials: lit from one sun direction, faded out toward the far plane
//   cometMaterial            the comets' additive streak: head x = 0, tail toward -x (x from 0 to -1)
//   streakMaterial(ctx, k)   the hyperspace lines: `k` a uniform 0 to 1, how far the stars have stretched; every line's
//                            place is a hash of its instance index in a box that wraps round the camera

import { sst as smooth } from '../num.js';

/** The mood names, in the order of the fill's surfaces. */
export const MOODS = Object.freeze(['veil', 'ember', 'glacier', 'viridian']);

/** The direction the pieces are lit from (towards the light, normalised). */
const SUN = Object.freeze([0.78, 0.36, 0.28]);
const SUN_LEN = Math.hypot(...SUN);

/**
 * How far each kind is drawn: whole inside `near`, gone at `far` (units from the camera; the far plane is 400). The kit
 * places a piece when its near edge is 384 ahead, so each kind's `far` leaves room for its own extent: it arrives
 * already gone and fades in as it comes.
 */
export const FADE = Object.freeze({
  planet: [220, 330], belt: [215, 315], station: [220, 330], ring: [150, 264],
});

/**
 * The camera's gap. The belt and the ring plane are placed 25 to 80 s before the camera reaches them, and the camera's
 * height and side wander in between, so a piece draws round where the camera WAS. In the vertex stage the pieces part
 * round the camera's position now, within `zFull` units along the flight of the camera (eased out to `zEnd`):
 *  - a belt ROCK moves as a whole (one push, from its centre, for every vertex of it) so its near side is held at least
 *    `clear` units from the camera across the flight; a rock already clear barely moves (`rockKnee` rounds the corner);
 *  - the ring plane lies at least `clear` below the camera, vertex by vertex (`knee` rounds the corner).
 * The arithmetic is written once, over an algebra `A` (below): the checks run it on numbers (`partBelt`, `partRing`)
 * and the materials run it on nodes (`nodeAlgebra`), so the two cannot differ.
 */
export const PART = Object.freeze({
  clear: 13, rockKnee: 2, zFull: 48, zEnd: 120, knee: 4,
});

/** The algebra of numbers: the twin the checks run. */
export const NUMBERS = Object.freeze({
  add: (a, b) => a + b,
  sub: (a, b) => a - b,
  mul: (a, b) => a * b,
  div: (a, b) => a / b,
  sqrt: Math.sqrt,
  abs: Math.abs,
  max: Math.max,
  gt: (a, b) => a > b,
  sel: (c, a, b) => (c ? a : b),
  sstep: smooth,
});

/** The algebra of nodes over the TSL namespace `S`: the same steps, built into a material. */
export const nodeAlgebra = (S) => Object.freeze({
  add: S.add,
  sub: S.sub,
  mul: S.mul,
  div: S.div,
  sqrt: S.sqrt,
  abs: S.abs,
  max: S.max,
  gt: S.greaterThan,
  sel: S.select,
  sstep: S.smoothstep,
});

/** `e` for e > 0, rounded over `k` at 0: a soft max(e, 0). */
const soft = (A, e, k) => A.mul(0.5, A.add(e, A.sqrt(A.add(A.mul(e, e), k * k))));

/** 1 within `zFull` of the camera along the flight, easing to 0 at `zEnd`. */
const ease = (A, dz) => A.sub(1, A.sstep(PART.zFull, PART.zEnd, A.abs(dz)));

/**
 * A belt rock's push (x, y): `rx`, `ry` the rock's centre relative to the camera across the flight, `reach` the rock's
 * radius (world), `dz` its centre's distance from the camera along the flight. Directed from the camera's line outward
 * (straight up when the centre is on it); zero for a rock whose near side is already `clear` away.
 */
export function rockPush(A, rx, ry, reach, dz) {
  const r = A.sqrt(A.add(A.mul(rx, rx), A.mul(ry, ry)));
  const near = A.sub(r, reach);
  const push = A.mul(soft(A, A.sub(PART.clear, near), PART.rockKnee), ease(A, dz));
  const on = A.gt(r, 1e-3);
  const safe = A.max(r, 1e-3);
  return [A.mul(A.sel(on, A.div(rx, safe), 0), push), A.mul(A.sel(on, A.div(ry, safe), 1), push)];
}

/** A ring plane vertex's moved y: `py` its y, `dz` its distance from the camera along the flight, `cy` the camera's y. */
export function ringY(A, py, dz, cy) {
  const e = A.sub(A.sub(cy, PART.clear), py);
  const down = soft(A, e, PART.knee);
  return A.add(py, A.mul(A.sub(A.sub(A.sub(cy, PART.clear), down), py), ease(A, dz)));
}

/**
 * A belt vertex (px, py, pz) of a rock centred (qx, qy, qz) with the world radius `reach`, parted round the camera
 * (cx, cy, cz): the moved x and y, in `out[0]`, `out[1]`. Every vertex of one rock moves by the same push.
 */
export function partBelt(px, py, pz, qx, qy, qz, reach, cx, cy, cz, out) {
  const [ux, uy] = rockPush(NUMBERS, qx - cx, qy - cy, reach, qz - cz);
  out[0] = px + ux;
  out[1] = py + uy;
  return out;
}

/** A ring plane vertex's moved y: never nearer than `clear` below the camera's y, within the camera's gap along the flight. */
export function partRing(py, pz, cy, cz) {
  return ringY(NUMBERS, py, pz - cz, cy);
}

/** A piece's fade toward the far end: 1 near the camera, 0 at the kind's `far`. */
const farFade = (S, kind) => S.float(1).sub(S.smoothstep(FADE[kind][0], FADE[kind][1], S.length(S.positionWorld.sub(S.cameraPosition))));

/** The diffuse of the sun on a world-space normal: a soft terminator. */
const sunLit = (S, n) => S.smoothstep(-0.2, 0.75, S.dot(n, S.vec3(SUN[0] / SUN_LEN, SUN[1] / SUN_LEN, SUN[2] / SUN_LEN)));

/** The gas's own lightness by role: a full main and second, a bright accent for the thickest of it, a dark for the depths. */
export const GAS_LEVELS = Object.freeze({
  main: Object.freeze([0.68, 0.2]), second: Object.freeze([0.63, 0.19]), accent: Object.freeze([0.88, 0.11]), dark: Object.freeze([0.2, 0.09]),
});

/** The same colours where the gas is thin: low and full, a yellow deepening to red or green and never to brown. */
const THIN = Object.freeze({
  levels: Object.freeze({
    main: Object.freeze([0.42, 0.17]), second: Object.freeze([0.38, 0.17]), accent: GAS_LEVELS.accent, dark: GAS_LEVELS.dark,
  }),
  own: Object.freeze([0, 0, 0, 0]),
  vivid: 0.7,
});
/** The matching set each mood of the visit `seed` wears, by name (tsl/lib.js `tones`); the caller drops them. */
export const gasTones = (ctx, seed) => Object.fromEntries(MOODS.map((m) => {
  const key = `gas:${m}:${seed}`;
  const thick = ctx.lib.tones(key, { levels: GAS_LEVELS, vivid: 0.7 }); // a pale scene's gas is strong all the same
  const thin = ctx.lib.tones(key, THIN);
  return [m, {
    ...thick,
    thinMain: thin.main,
    thinSecond: thin.second,
    drop() {
      thick.drop();
      thin.drop();
    },
  }];
}));

/** The mood `name`: the nebula's colour before the world's glow, the music and the frost. A mood is a shape and a
 * contrast; its colours are the set `w.tones[name]`: the main one leads, the second holds about a third of the sky, a dark
 * lane lies where they meet, and the accent is the light of the thickest gas. */
export function moodOf(ctx, name, w) {
  const { S } = ctx;
  const {
    vec3, float, mix, smoothstep, sin, abs, pow, clamp, exp,
  } = S;
  const {
    main, second, accent, dark, thinMain, thinSecond,
  } = w.tones[name];
  // where the two big colours stand: the slow field `hue`, its border frayed by the gas itself
  const field = w.hue.add(w.n.sub(0.5).mul(0.55)).add(w.hueBias).toVar();
  const share = smoothstep(0.4, 0.78, field).toVar();
  const lane = float(1).sub(exp(field.sub(0.59).div(0.13).pow2().negate()).mul(0.45));
  // clouds of the third colour, away from the second's places
  const third = smoothstep(0.5, 0.78, w.bandN.mul(0.62).add(float(1).sub(w.hue).mul(0.46))).toVar();
  // the gas of the two colours, `part` of the second, at the thickness `x`: thin gas is the deeper one, so nothing fades through grey
  const gas = (part, x) => mix(
    mix(mix(thinMain, thinSecond, part), mix(main, second, part), smoothstep(0.1, 0.8, x)),
    accent.mul(0.72),
    third.mul(smoothstep(0.12, 0.6, x)).mul(0.85),
  ).mul(pow(x, 0.85));
  if (name === 'ember') {
    // hot filaments: the ridges of the noise glow from a deep colour to a pale core, in a thin smoke of the other colour
    const ridge = pow(float(1).sub(abs(w.n.mul(2).sub(1))), 5);
    const heat = w.dens.mul(0.5).add(ridge.mul(0.75).mul(w.patch.mul(0.6).add(0.4))).toVar();
    const low = dark.mul(0.35).add(gas(share, smoothstep(0, 0.6, heat)));
    const high = mix(accent, mix(accent, vec3(1), 0.55), smoothstep(0.85, 1.25, heat));
    return mix(low, high, smoothstep(0.45, 0.95, heat)).mul(0.95).add(mix(second, main, share).mul(w.dens).mul(0.12));
  }
  if (name === 'glacier') {
    // wide soft clouds with a bright, thin band across
    const cloud = smoothstep(0.38, 0.85, w.n).toVar();
    const body = dark.mul(0.45).add(gas(share, cloud).mul(lane).mul(w.patch.mul(0.5).add(0.55)));
    const light = mix(accent, vec3(1), 0.25).mul(pow(cloud, 3)).mul(0.34);
    const arm = mix(accent, second, 0.2).mul(w.band).mul(w.bandN.mul(0.8).add(0.2)).mul(0.75);
    return body.add(light).add(arm);
  }
  if (name === 'viridian') {
    // ribbons: the noise turned into bands that swirl, one colour and then the other with the dark between, a pale core
    const phase = w.n.mul(15).add(w.hue.mul(6)).add(w.patch.mul(3)).toVar();
    const ribbon = pow(sin(phase).mul(0.5).add(0.5), 3).mul(clamp(w.dens.mul(1.3).add(0.15), 0, 1)).toVar();
    const turn = smoothstep(0.1, 0.45, sin(phase.mul(0.5).add(Math.PI / 4)).negate());
    const body = dark.mul(0.35).add(gas(turn, ribbon));
    const core = mix(accent, vec3(1), 0.3).mul(pow(ribbon, 3)).mul(0.36);
    return body.add(core).add(mix(second, main, w.hue).mul(w.dens).mul(0.16));
  }
  // veil: one soft curtain of gas, lit where it is thickest, with the band of the galaxy across it
  const core = gas(share, w.dens.mul(0.92).add(w.patch.mul(w.n).mul(0.14))).mul(lane).mul(0.95).add(mix(accent, vec3(1), 0.2).mul(pow(w.dens, 3)).mul(0.36));
  const arm = mix(second, main, w.bandN).mul(w.band).mul(w.bandN.mul(0.75).add(0.25)).mul(0.5);
  return dark.mul(0.3).add(core).add(arm);
}

/** What the bodies take their colours by (`lib.tones`): the planet's bands, storm and rim, the ring's inner and outer dust,
 * the belt's rock and the light at its edge, the station's panels, windows and edge. Rock, ice and gas giants wear
 * their natural colours on one visit in three. */
const BODIES = Object.freeze({
  planet: Object.freeze({
    levels: Object.freeze({ main: [0.74, 0.12], second: [0.44, 0.12], accent: [0.9, 0.09], dark: [0.2, 0.06] }),
    natural: Object.freeze({ main: [0.86, 0.07, 80], second: [0.52, 0.09, 45], accent: [0.93, 0.05, 90], dark: [0.24, 0.05, 30] }),
  }),
  belt: Object.freeze({
    levels: Object.freeze({ main: [0.42, 0.05], second: [0.7, 0.14], accent: [0.8, 0.14], dark: [0.2, 0.03] }),
    natural: Object.freeze({ main: [0.45, 0.02, 60], second: [0.76, 0.12, 60], accent: [0.8, 0.1, 80], dark: [0.2, 0.01, 60] }),
  }),
  station: Object.freeze({ levels: Object.freeze({ main: [0.38, 0.1], second: [0.8, 0.12], accent: [0.86, 0.15], dark: [0.28, 0.03] }), vivid: 0.4 }),
});
const bodyTones = (ctx, name, seed, material) => ctx.lib.tones(`${name}:${seed}`, BODIES[name], material);

/** A banded giant lit from one side, with a rim of light at the limb and a storm that turns with the instance. */
export function planetMaterial(ctx, seed) {
  const {
    T, S, lib, u,
  } = ctx;
  const {
    float, vec3, vec4, mix, sin, smoothstep, dot, normalize, pow, clamp, positionGeometry, positionWorld, normalWorld, cameraPosition,
  } = S;
  const material = new T.MeshBasicNodeMaterial();
  material.transparent = true;
  material.depthWrite = true;
  const p = normalize(positionGeometry);
  const warp = lib.vn(p.mul(2.3).add(vec3(3.1, 1.7, 5.3)));
  const bands = sin(p.y.mul(11).add(warp.mul(3.2))).mul(0.5).add(0.5);
  const fine = lib.vn(vec3(p.x.mul(1.5), p.y.mul(24), p.z.mul(1.5)));
  const own = bodyTones(ctx, 'planet', seed, material);
  // the bands' colour turns slowly from the equator to the poles
  const lightBand = mix(own.main, own.accent, smoothstep(0.25, 0.95, p.y.abs()).mul(0.6));
  const darkBand = mix(own.second, own.dark, fine.mul(0.35));
  const base = mix(lightBand, darkBand, smoothstep(0.38, 0.62, bands.add(fine.mul(0.45).sub(0.22))));
  const spot = smoothstep(0.93, 0.99, dot(p, normalize(vec3(0.55, -0.25, 0.8))));
  const surface = mix(base, own.accent, spot.mul(0.7));
  const lit = sunLit(S, normalWorld);
  const view = normalize(cameraPosition.sub(positionWorld));
  const rim = pow(float(1).sub(clamp(dot(normalWorld, view), 0, 1)), 3);
  const col = surface.mul(lit.mul(0.95).add(0.035)).add(mix(own.accent, vec3(1), 0.2).mul(rim).mul(lit.mul(0.8).add(0.12)).mul(0.65));
  material.colorNode = vec4(lib.frost(col, u.frost).mul(u.fade), 1);
  material.opacityNode = farFade(S, 'planet');
  return material;
}

/** Dark rock lit from one side, a faint rim of light. Faceted normals come from the geometry. */
export function beltMaterial(ctx, seed) {
  const {
    T, S, lib, u,
  } = ctx;
  const {
    float, vec3, vec4, mix, smoothstep, dot, normalize, pow, clamp, positionWorld, positionLocal, normalWorld, cameraPosition, length,
  } = S;
  const material = new T.MeshBasicNodeMaterial();
  material.transparent = true;
  material.depthWrite = true;
  const grain = lib.vn(positionWorld.mul(0.9)).mul(0.8).add(0.6);
  const own = bodyTones(ctx, 'belt', seed, material);
  const rock = own.main.mul(grain);
  const lit = sunLit(S, normalWorld);
  const view = normalize(cameraPosition.sub(positionWorld));
  const rim = pow(float(1).sub(clamp(dot(normalWorld, view), 0, 1)), 2);
  const col = rock.mul(lit.mul(1.5).add(0.05)).add(own.second.mul(rim).mul(smoothstep(0, 1, lit)).mul(0.18));
  material.colorNode = vec4(lib.frost(col, u.frost).mul(u.fade), 1);
  material.opacityNode = farFade(S, 'belt');
  // the camera's gap (see PART): on an instanced mesh `positionLocal` is already the instance's place, and the rock's
  // centre goes through the instance's matrix (a turn about the vertical and one scale)
  const m = S.referenceAttribute('instanceMatrix', 'mat4');
  const stone = S.attribute('rock', 'vec4');
  const centre = m.mul(S.vec4(stone.xyz, 1)).xyz;
  const rel = centre.sub(cameraPosition);
  const reach = stone.w.mul(length(m.mul(S.vec4(1, 0, 0, 0)).xyz));
  const [ux, uy] = rockPush(nodeAlgebra(S), rel.x, rel.y, reach, rel.z);
  material.positionNode = positionLocal.add(S.vec3(ux, uy, 0));
  return material;
}

/** A station: a ring with chasing window lights, a hub, spokes, a spine and panels (the geometry's `part` 0 to 3). */
export function stationMaterial(ctx, seed) {
  const {
    T, S, lib,
  } = ctx;
  const u = ctx.u.to?.world ?? ctx.u; // its cable's levels (layers.js)
  const {
    float, vec3, vec4, mix, smoothstep, dot, normalize, pow, clamp, fract, step, sin, atan, positionGeometry, positionWorld, normalWorld,
    cameraPosition, attribute,
  } = S;
  const material = new T.MeshBasicNodeMaterial();
  material.transparent = true;
  material.depthWrite = true;
  const part = attribute('part', 'float');
  const hull = vec3(0.1, 0.11, 0.14);
  const own = bodyTones(ctx, 'station', seed, material);
  const panel = own.main.mul(fract(positionGeometry.x.mul(9)).sub(0.5).abs().mul(2).pow(0.3).mul(0.5).add(0.5));
  const base = S.select(part.lessThan(0.5), hull, S.select(part.lessThan(1.5), hull.mul(1.25), S.select(part.lessThan(2.5), panel, hull.mul(0.9))));
  const lit = sunLit(S, normalWorld);
  const view = normalize(cameraPosition.sub(positionWorld));
  const rim = pow(float(1).sub(clamp(dot(normalWorld, view), 0, 1)), 2);
  // windows on the ring, chasing round it slowly; a few blink with the bass
  const ang = atan(positionGeometry.y, positionGeometry.x).div(Math.PI * 2).add(0.5);
  const cell = fract(ang.mul(48).add(u.time.mul(0.05)));
  const run = step(0.32, cell).mul(step(cell, 0.62));
  const lane = step(positionGeometry.z.abs(), 0.045);
  const blink = sin(positionWorld.x.mul(0.37).add(u.time.mul(2.1))).mul(0.5).add(0.5);
  const windows = run.mul(lane).mul(step(part, 0.5)).mul(mix(float(0.55), float(1), blink.mul(u.bass))).mul(smoothstep(0, 1, lib.vn(vec3(ang.mul(48).floor(), 1, 2))).mul(0.8).add(0.35));
  // the windows of one stretch of the ring are another colour than the next
  const glow = mix(own.accent, own.second, step(0.5, lib.vn(vec3(ang.mul(6).floor(), 4, 9)))).mul(windows).mul(1.5);
  const col = base.mul(lit.mul(1.4).add(0.07)).add(mix(own.second, vec3(1), 0.3).mul(rim).mul(lit).mul(0.3)).add(glow);
  material.colorNode = vec4(lib.frost(col, u.frost).mul(u.fade), 1);
  material.opacityNode = farFade(S, 'station');
  return material;
}

/** A broad ring seen from just above: dust lanes and gaps by radius (`positionGeometry` xz, 0 to 1), faded at both edges. */
export function ringMaterial(ctx, seed) {
  const {
    T, S, lib, u,
  } = ctx;
  const {
    float, vec3, vec4, mix, smoothstep, length, positionGeometry, positionLocal, positionWorld, cameraPosition,
  } = S;
  const material = new T.MeshBasicNodeMaterial();
  material.transparent = true;
  material.depthWrite = false;
  material.side = T.DoubleSide;
  const r = length(positionGeometry.xz);
  const lane = lib.vn(vec3(r.mul(46), 3.7, 0)).mul(0.65).add(lib.vn(vec3(r.mul(130), 1.1, 5)).mul(0.35));
  const gap = smoothstep(0.32, 0.42, lane).mul(float(1).sub(smoothstep(0.7, 0.92, lane)));
  const edge = smoothstep(0.3, 0.38, r).mul(float(1).sub(smoothstep(0.86, 1, r)));
  const sparkle = lib.vn(positionWorld.mul(1.7)).mul(0.5).add(0.5);
  const own = bodyTones(ctx, 'planet', seed, material);
  // from one colour inside to another outside, a few lanes in the third
  const dust = mix(mix(own.main, own.second.mul(1.6), smoothstep(0.35, 0.85, r)), own.accent, smoothstep(0.6, 0.72, lib.vn(vec3(r.mul(17), 9.2, 2)))).mul(lane.mul(0.8).add(0.35)).mul(sparkle.mul(0.5).add(0.6));
  material.colorNode = vec4(lib.frost(dust.mul(0.85), u.frost).mul(u.fade), 1);
  // the camera's gap (see PART)
  const moved = ringY(nodeAlgebra(S), positionLocal.y, positionLocal.z.sub(cameraPosition.z), cameraPosition.y);
  material.positionNode = vec3(positionLocal.x, moved, positionLocal.z);
  const dist = length(positionWorld.sub(cameraPosition));
  material.opacityNode = gap.mul(edge).mul(0.6).mul(S.float(1).sub(smoothstep(FADE.ring[0], FADE.ring[1], dist)));
  return material;
}

/** A comet: a white-hot head and a tail of the palette's light that thins to nothing (`x` 0 at the head to -1 at the tail). */
export function cometMaterial(ctx) {
  const {
    T, S, u,
  } = ctx;
  const {
    float, vec3, vec4, mix, smoothstep, dot, normalize, pow, clamp, positionGeometry, positionWorld, normalWorld, cameraPosition, attribute,
  } = S;
  const material = new T.MeshBasicNodeMaterial();
  material.transparent = true;
  material.depthWrite = false;
  material.blending = T.AdditiveBlending;
  const part = attribute('part', 'float');
  const t = clamp(positionGeometry.x.negate(), 0, 1);
  const view = normalize(cameraPosition.sub(positionWorld));
  const soft = pow(clamp(dot(normalWorld, view).abs(), 0, 1), 1.4);
  // white at the head, then one colour, then the other
  const tail = mix(vec3(1), mix(u.colA, u.colB, smoothstep(0.3, 0.9, t)), smoothstep(0, 0.35, t)).mul(pow(float(1).sub(t), 1.6)).mul(soft).mul(0.9);
  const head = vec3(1).mul(2.2);
  material.colorNode = vec4(S.select(part.greaterThan(0.5), head, tail), 1);
  material.opacityNode = S.select(part.greaterThan(0.5), float(1), float(0.85));
  return material;
}

/** Stars stretched into lines along the flight: `k` (a uniform, 0 to 1) is how far they have stretched. */
export function streakMaterial(ctx, k) {
  const {
    T, S, lib, u,
  } = ctx;
  const {
    float, vec3, vec4, fract, mix, smoothstep, abs, normalize, cross, length, cos, sin, sqrt, pow, cameraPosition, instanceIndex, positionGeometry,
  } = S;
  const i = float(instanceIndex);
  const hash = (n) => lib.h11(i.add(n * 101.3 + 7.7));
  const BOX = 260;
  const rz = fract(hash(0).sub(cameraPosition.z.div(BOX))).sub(0.5).mul(BOX);
  const ang = hash(1).mul(Math.PI * 2);
  const rad = sqrt(hash(2)).mul(55).add(5);
  const rel = vec3(cos(ang).mul(rad), sin(ang).mul(rad).mul(0.7), rz);
  const p = cameraPosition.add(rel);
  const long = pow(k, 1.1).mul(hash(3).mul(hash(3)).mul(70).add(6));
  const side = normalize(cross(vec3(0, 0, 1), cameraPosition.sub(p)));
  const width = hash(4).mul(0.16).add(0.1);
  const material = new T.MeshBasicNodeMaterial();
  material.transparent = true;
  material.depthWrite = false;
  material.side = T.DoubleSide;
  material.blending = T.AdditiveBlending;
  material.positionNode = p.add(vec3(0, 0, 1).mul(positionGeometry.y).mul(long).mul(2)).add(side.mul(positionGeometry.x).mul(width));
  const ends = pow(float(1).sub(abs(positionGeometry.y).mul(2)), 1.5);
  const away = float(1).sub(abs(rz).div(BOX * 0.5));
  const near = smoothstep(4, 14, length(rel));
  material.colorNode = vec4(mix(vec3(1), mix(u.colA, u.colB, hash(5)), 0.55).mul(1.4), 1);
  material.opacityNode = pow(k, 0.7).mul(ends).mul(smoothstep(0, 0.2, away)).mul(near);
  return material;
}
