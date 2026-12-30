/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The sky world's look, in TSL: the four surfaces of the cloud sea and the materials of its set pieces. Everything
// here is a function of nodes the sky world (worlds/sky.js) and its fill (worlds/fill/sky.js) hand in; nothing is shared
// with the land's shader.
//
//   SEA_GREY                  how far the sea's sky and ambient light are pulled to grey (the world's `SEA.grey`)
//   CANYON                    the cloud canyon's numbers: `half` the lane's half-width kept clear along the flight line
//                             (units), `wall` the width of the wall's foot, `height` its top above the sea, `floor` the share of
//                             the swell the lane keeps
//   SURFACES                  the surface names, in the order the fill registers them (the schedule's indices)
//   canyonWallAt(dx)          the wall's share (0 in the lane, 1 on the top) at `dx` units across from the flight line
//                             (the vertex stage's own sum, in JS)
//   flashOf(ctx)              the lightning's uniform (0 to 1), one for the kit: the storms' glow, the sea's lift
//   heapsAt(ctx, sheet, at)   how high the cloud stands there and toward the sun, for the vertex stage
//   billows(ctx, sheet, at, vd, round)   the sheet of cloud (tsl/cloud-sheet.js) as a sea: `{ slope, small, nrm, body0, open }`
//   cloudsea, cloudcanyon, nightsea, lowsun
//                             `(ctx, w) -> vec3`: the lit sea in that style, fogged. `w` is the pixel's bag of nodes
//                             `{ p, V, dist, vd, nrm, slope, body0, small, open, alb, wall, sun, sky, amb, flash, rim }`: `p` the world
//                             position, `V`/`dist`/`vd` the view vector, its length and direction, `nrm`/`slope` the
//                             billow's normal and gradient, `body0` its height, `small` that of the smallest heads, `open` how little cloud lies between it and the sun, `alb` the cloud's albedo, `wall` the
//                             canyon's share at the pixel (0 outside a canyon), `sun`/`sky`/`amb` the light's colours
//                             (the sky and ambient already pulled to grey), `rim` the distance the sea ends at
//   canyonShareAt(pair, z)    the canyon's share at world `z` from the kit's numbers (`{ a, b, c, edge, edge2 }`), in JS
//   pairShares(S, pair, z)    the shares of the three surfaces on show at world `z`: `a` before the run's end `edge`, `b` up to the
//                             next run's end `edge2`, `c` after it, each change blended over `BLEND` units
//   blendPair(ctx, w, pair, fns)
//                             the surfaces on show blended by those shares per pixel; `pair` is the kit's uniforms, so a
//                             pair's change is a number, never a new program
//   cloudMass(ctx, opts)      the material of a cloud body (pillars, anvils, the far storm); `opts.vein` makes the glowing
//                             vein of its geometry show with the lightning, `opts.glow` the share of the flash lighting it
//   rockMaterial(ctx)         the island's rock: strata, a mossy top, lit by the sky's sun
//   haloMaterial(ctx)         the luminous rings (additive)
//   raysMaterial(ctx)         the shafts of light through the cloud (additive)
//
// y convention: world y is up; the pieces' geometry is authored facing +z (the flight is toward -z), a ring or a quad in
// the XY plane, a shaft standing on y = 0.

import { BLEND } from '../worlds/fill.js';
import { SHEET, sheetReader } from './cloud-sheet.js';
import { sst as smooth } from '../num.js';

export const SEA_GREY = 0.6;
export const CANYON = Object.freeze({
  half: 24, wall: 22, height: 26, floor: 0.5,
});
export const SURFACES = Object.freeze(['cloudsea', 'cloudcanyon', 'nightsea', 'lowsun']);

/** Where a piece fades into what lies behind it, by the pixel's distance from the camera (units): whole at `from`, gone at
 * `to`, both taken in by the piece's own `extent`, so its nearest side is already at the rim when its cell comes into the
 * window (the window's far end is 384 ahead). */
export const FAR = Object.freeze({ from: 250, to: 370 });

/** The wall's share at `dx` units across from the flight line: 0 in the lane, 1 over the wall's top. */
export const canyonWallAt = (dx) => smooth(CANYON.half, CANYON.half + CANYON.wall, Math.abs(dx));

const FLASHES = new WeakMap();

/** The lightning's uniform for `ctx`'s kit (made once; a world made ahead and the live one share it). */
export function flashOf(ctx) {
  const key = ctx.fill ?? ctx;
  let flash = FLASHES.get(key);
  if (!flash) {
    flash = ctx.S.uniform(0);
    FLASHES.set(key, flash);
  }
  return flash;
}

const LUMA = [0.299, 0.587, 0.114];
/** The most a sun shines on the sea, as luma: its colour is the scene's own, pale or deep. */
const SUN = 0.75;
/** The most the sky and the air light the sea's shade, as luma. */
const AIR = 0.3;
/** How high a heap of the sea stands, in heaps: the nearer the view is to level, the more a heap hides of what lies behind it (up to `most`). */
const STANDS = Object.freeze({ high: 0.34, most: 1.1 });

/** How high the sea's heaps stand round the sheet's place `at`, and a little way toward the sun: broad enough for the vertex stage to say. */
export function heapsAt(ctx, sheet, at) {
  const { vec2, max, length } = ctx.S;
  const dir = ctx.shading.env.sunDir.xz;
  return vec2(sheet(at, 3).x, sheet(at.add(dir.div(max(length(dir), 0.01)).mul(SHEET.far)), 3).x);
}

/** The sheet of cloud lying as a sea, at its place `at0`, seen along `vd`, its heaps round there `round` (`heapsAt`): the billows' gradient `slope`, their normal `nrm`, their height `body0` (0 to 1), the smallest of them `small` and `open`, how little of the
 * heaps next to it stands between it and the sun. */
export function billows(ctx, sheet, at0, vd, round) {
  const { S } = ctx;
  const {
    float, vec2, vec3, max, min, length, normalize,
  } = S;
  const { sst } = ctx.shading;
  // where the eye meets the heap that stands in front of `at0`
  const level = length(vd.xz);
  const over = min(level.div(max(vd.y.abs(), 0.05)).mul(STANDS.high), STANDS.most);
  const at = at0.sub(vd.xz.div(max(level, 0.01)).mul(over).mul(round.x.sub(0.3))).toVar();
  const big = sheet(at).toVar();
  // the same sheet once more, turned and over four times as fine
  const fine = sheet(vec2(at.x.mul(4).add(at.y.mul(2)), at.y.mul(4).sub(at.x.mul(2)))).toVar();
  // (between the heaps lies lower cloud, small and flat)
  const hollow = float(1).sub(sst(0.08, 0.5, big.x)).toVar();
  const lean = big.yz.sub(0.5).add(vec2(fine.y.mul(2).sub(fine.z).sub(0.5), fine.y.add(fine.z.mul(2)).sub(1.5)).mul(hollow.mul(0.36).add(0.24))).toVar();
  const slope = lean.mul(-0.9).toVar();
  return {
    slope,
    small: fine.x,
    nrm: normalize(vec3(slope.x.mul(-2.4), 1, slope.y.mul(-2.4))).toVar(),
    body0: big.x.mul(0.72).add(fine.x.mul(hollow.mul(0.3).add(0.28))).toVar(),
    open: float(1).sub(sst(0.02, 0.34, round.y.sub(big.x)).mul(0.65)).toVar(),
  };
}

/** The colour of cloud in its own shade: the scene's second colour, deep down in the creases (`crease` 0) nearly dark, higher up lighter and with some of the first in it. */
const shadeOf = (ctx, crease) => {
  const { S, u } = ctx;
  return S.mix(u.colB.mul(0.32).add(u.colBase.mul(0.3)).add(0.03), u.colB.mul(0.5).add(u.colA.mul(0.12)).add(0.07), crease);
};

/** A sun's light `c`, a pale colour held to the brightness of a deep one: the sea would lie white under it. */
const held = (S, c) => c.mul(S.min(S.float(SUN).div(S.max(S.dot(c, S.vec3(...LUMA)), 0.01)), 1));

/** The light's sum on a billow, the sea's own: `sunK`, `ambK` and `skyK` weigh the sun, ambient and sky terms. What the sun does not reach has the
 * colour `under` (the scene's own shade), by the ambient's and the sky's light. */
function lit(ctx, w, {
  light = null, sunK = 1.5, ambK = 1.6, skyK = 1.4, shade = null, glint = 0.45, under = null,
} = {}) {
  const { S } = ctx;
  const {
    float, vec3, mix, dot, max, min, pow, length,
  } = S;
  const sh = ctx.shading;
  const dir = light ?? sh.env.sunDir;
  const crease = sh.sst(0, 0.8, w.body0);
  // the side of a heap that faces the sun, as steep as cloud stands: the sheet's own lean, not the flat sea's
  const flat = dir.xz.div(max(length(dir.xz), 0.01));
  const facing = sh.sst(-0.15, 1.15, dot(w.slope, flat).mul(-1.5).add(0.5));
  const dif = sh.sst(0.12, 0.95, facing.mul(0.75).add(dot(w.nrm, dir).mul(0.25))).mul(w.open);
  let ao = mix(float(0.62), float(1), sh.sst(-1, 12, w.p.y));
  if (shade) ao = ao.mul(shade);
  const sun = held(S, w.sun).toVar();
  // (under a pale sky the shade is still shade)
  const air = min(dot(w.amb.mul(w.nrm.y.mul(0.4).add(0.7)).mul(ambK).add(w.sky.mul(skyK)), vec3(...LUMA)), AIR);
  return w.alb.mul(sun).mul(dif.mul(crease.mul(0.5).add(0.5))).mul(sunK)
    .add((under ? under(crease) : shadeOf(ctx, crease)).mul(air).mul(facing.mul(0.8).add(0.8)).mul(w.small.mul(0.9).add(0.55)))
    .add(w.alb.mul(air).mul(crease).mul(0.14))
    .mul(ao)
    .add(w.alb.mul(sun).mul(pow(max(dot(w.vd, dir), 0), 5)).mul(glint).mul(float(1).sub(crease.mul(0.6))))
    .mul((ctx.u.to?.sky ?? ctx.u).loud.mul(0.25).add(1));
}

/** Fog, the sea's rim blending into the sky's horizon, and the storms' flash lifting the clouds. `dim` (a vec3) is a tint that
 * holds near the camera and gives way to the sky's own colour toward the rim, so a darker sea still meets the horizon. */
function finish(ctx, w, col0, dim = null) {
  const { S } = ctx;
  const { float, vec3, mix } = S;
  const sh = ctx.shading;
  const col = col0.toVar();
  col.assign(sh.fog(col, w.V, w.dist, w.p.y, float(0)));
  col.assign(mix(col, sh.fogCol(w.vd).mul(1.3).add(w.sun.mul(0.03)), sh.sst(w.rim * 0.7, w.rim * 1.05, w.dist)));
  if (dim) col.assign(col.mul(mix(dim, vec3(1, 1, 1), sh.sst(w.rim * 0.25, w.rim * 0.95, w.dist))));
  return col.add(vec3(0.7, 0.78, 1).mul(w.flash).mul(w.body0.mul(0.5).add(0.25)).mul(0.22));
}

/** Today's sea: white cloud, lit by the sun, the tint of the palette in the shade. */
export const cloudsea = (ctx, w) => finish(ctx, w, lit(ctx, w));

/** The sea split into walls: the lane along the flight lies in shade under the wall's tops, which stay lit and warm. */
export const cloudcanyon = (ctx, w) => {
  const { S } = ctx;
  const { float, vec3, mix, pow } = S;
  const sh = ctx.shading;
  const top = sh.sst(0, 0.85, w.wall);
  // the lane is in shade (cool, a little darker, thickening toward its floor) and the tops catch the sun
  const shade = mix(float(0.5), float(1), top);
  let col = lit(ctx, w, { shade, ambK: 1.9 });
  col = mix(col.mul(vec3(0.74, 0.84, 1.08)), col, sh.sst(0, 0.7, w.wall));
  col = col.add(w.sun.mul(pow(top, 5)).mul(0.22).mul(w.alb));
  return finish(ctx, w, col);
};

const MOON = [-0.3, 0.5, -0.8];

/** A night sea: deep cloud in one colour, lit by a moon, silver at the edges that face it. */
export const nightsea = (ctx, w) => {
  const { S } = ctx;
  const { vec3, mix, normalize, dot, max, pow } = S;
  const moon = normalize(vec3(MOON[0], MOON[1], MOON[2]));
  const own = ctx.lib.own('night');
  const moonC = mix(own.accent.mul(1.2), w.sky.mul(1.6).add(0.25), 0.25);
  const blue = own.main.mul(1.5);
  const w2 = { ...w, alb: w.alb.mul(blue), sun: moonC.mul(1.3) };
  // (`finish` dims the near sea by the second colour once more)
  const under = (crease) => mix(own.second.mul(0.5).add(0.07), own.second.mul(0.5).add(0.5), crease);
  const col = lit(ctx, w2, {
    light: moon, ambK: 0.7, skyK: 0.55, glint: 0.2, under,
  })
    .add(moonC.mul(pow(max(dot(w.vd, moon), 0), 9)).mul(0.5).mul(w.body0.mul(0.4).add(0.6)));
  return finish(ctx, w, col, own.second.mul(1.8));
};

/** The sea under a low sun: grazing light, long shade, one colour on the billows that face it and another in their shade. */
export const lowsun = (ctx, w) => {
  const { S } = ctx;
  const { float, vec3, mix, normalize, dot, max, pow } = S;
  const env = ctx.shading.env;
  const low = normalize(vec3(env.sunDir.x, 0.1, env.sunDir.z));
  const nrm = normalize(vec3(w.slope.x.mul(-4.2), 1, w.slope.y.mul(-4.2)));
  const own = ctx.lib.own('low');
  const gold = held(S, mix(w.sun, own.accent.mul(1.35), 0.7).mul(1.6).toVar()).toVar();
  const w2 = { ...w, nrm, sun: gold, amb: w.amb.mul(own.second.mul(1.25)) };
  const under = (crease) => mix(own.second.mul(0.9).add(0.12), own.second.mul(0.6).add(0.75), crease);
  let col = lit(ctx, w2, {
    light: low, sunK: 1.3, ambK: 1.3, skyK: 1.1, glint: 0.18, under,
  });
  const face = max(dot(nrm, low), 0);
  col = col.add(gold.mul(pow(face, 2)).mul(0.2).mul(w.alb))
    .add(gold.mul(pow(max(dot(w.vd, low), 0), 4)).mul(0.14).mul(float(1).sub(w.nrm.y.mul(0.3))));
  return finish(ctx, w, col, own.second.mul(1.2));
};

/** The share of each of the three surfaces on show at world distance `|z|` along the flight: `a` before the run's end `edge`, `b`
 * from there to the next run's end `edge2`, `c` after it, each change blended over `BLEND` units. The shares sum to 1:
 * `{ wa, wb, wc }` (nodes). */
export function pairShares(S, pair, z) {
  const k1 = S.smoothstep(pair.edge.sub(BLEND / 2), pair.edge.add(BLEND / 2), S.abs(z));
  const k2 = S.smoothstep(pair.edge2.sub(BLEND / 2), pair.edge2.add(BLEND / 2), S.abs(z));
  return {
    wa: S.float(1).sub(k1).mul(S.float(1).sub(k2)),
    wb: k1.mul(S.float(1).sub(k2)),
    wc: k2,
  };
}

/** The canyon's share (0 to 1) at world `z`, from the numbers of the kit's surfaces on show (`{ a, b, c, edge, edge2 }`): what
 * `pairShares` gives the surface `cloudcanyon` there (the vertex stage's own sum, in JS). */
export function canyonShareAt(pair, z) {
  const at = SURFACES.indexOf('cloudcanyon');
  const d = Math.abs(z);
  const k1 = smooth(pair.edge - BLEND / 2, pair.edge + BLEND / 2, d);
  const k2 = smooth(pair.edge2 - BLEND / 2, pair.edge2 + BLEND / 2, d);
  return (1 - k1) * (1 - k2) * (pair.a === at ? 1 : 0) + k1 * (1 - k2) * (pair.b === at ? 1 : 0) + k2 * (pair.c === at ? 1 : 0);
}

/** The surfaces on show: the kit's three (`pair.a`, `pair.b`, `pair.c`, indices) blended by `pairShares` at the pixel's z, so a
 * change of run is a number, never a new program. Each surface is in the graph once, and evaluated only where its share is above
 * 0. */
export function blendPair(ctx, w, pair, fns) {
  const { S } = ctx;
  const {
    Fn, vec3, float, abs, step, If,
  } = S;
  return Fn(() => {
    const { wa, wb, wc } = pairShares(S, pair, w.p.z);
    const out = vec3(0).toVar();
    fns.forEach((fn, i) => {
      const on = (idx) => float(1).sub(step(0.5, abs(idx.sub(i))));
      const share = wa.mul(on(pair.a)).add(wb.mul(on(pair.b))).add(wc.mul(on(pair.c))).toVar();
      If(share.greaterThan(0.001), () => { out.addAssign(fn(ctx, w).mul(share)); });
    });
    return out;
  })();
}

/** The sea's rim colour in direction `vd`: what the sea fades into at its far edge. */
export const rimColour = (ctx, vd) => ctx.shading.fogCol(vd).mul(1.3).add(ctx.shading.env.sunC.mul(ctx.shading.env.sunI).mul(0.03));

/** What lies behind a piece seen along `vd`: the sky dome's base above the horizon, the sea's rim colour below it. */
export const behind = (ctx, vd) => ctx.S.mix(rimColour(ctx, vd), ctx.shading.skyBase(vd), ctx.shading.sst(0, 0.04, vd.y));

/** The share of a piece lost to the rim at distance `dist` (0 near, 1 at the window's far end), `extent` units of the piece's own size taken in. */
const farOf = (ctx, dist, extent) => ctx.shading.sst(FAR.from - extent, FAR.to - extent, dist);

/** The sun's and the air's light on what stands in the sky world. */
function lights(ctx) {
  const { S } = ctx;
  const { env } = ctx.shading;
  const greyed = (c) => S.mix(S.vec3(S.dot(c, S.vec3(...LUMA))), c, 1 - SEA_GREY);
  return { sun: env.sunC.mul(env.sunI), sky: greyed(env.zenC.mul(0.9).add(env.horC.mul(0.5))), amb: greyed(env.ambC) };
}

/** A piece's lit colour `col0` at `p` in the world's air; it fades into what lies behind it (`behind`) toward the window's far end (`far` is that share). */
function inAir(ctx, col0, p, extent) {
  const { S } = ctx;
  const sh = ctx.shading;
  const V = p.sub(S.cameraPosition);
  const dist = S.length(V);
  const vd = V.div(dist);
  const col = col0(vd).mul((ctx.u.to?.sky ?? ctx.u).loud.mul(0.2).add(1)).toVar();
  col.assign(sh.fog(col, V, dist, p.y, S.float(0)));
  const far = farOf(ctx, dist, extent);
  col.assign(S.mix(col, behind(ctx, vd), far));
  return { col, far };
}

/** The light on a rock body: albedo `alb` by the normal `nrm` at `p`. */
function bodyLight(ctx, alb, nrm, p, {
  ambK = 1.5, skyK = 1.3, sunK = 1.4, extent = 20,
} = {}) {
  const { dot, max, pow } = ctx.S;
  const dir = ctx.shading.env.sunDir;
  const { sun, sky, amb } = lights(ctx);
  const wrap = dot(nrm, dir).mul(0.5).add(0.5);
  return inAir(ctx, (vd) => alb.mul(sun.mul(wrap.mul(wrap)).mul(sunK).add(amb.mul(nrm.y.mul(0.4).add(0.7)).mul(ambK)).add(sky.mul(skyK)))
    .add(alb.mul(sun).mul(pow(max(dot(vd, dir), 0), 5)).mul(0.3)), p, extent);
}

/** The light on a cloud body: the sun on the heads that face it, the scene's second colour in their shade (`crease` 0 deep between them, 1 on top of them; `open` how
 * little cloud lies toward the sun; `thin` 1 at its frayed edge, which the sun behind it lights through; `small` the smallest heads); `dark` a storm's. */
function massLight(ctx, {
  crease, open, thin, small, dark, extent,
}, nrm, p) {
  const { S } = ctx;
  const {
    vec3, mix, dot, max, pow,
  } = S;
  const sh = ctx.shading;
  const dir = sh.env.sunDir;
  const { sun, sky, amb } = lights(ctx);
  const alb = mix(vec3(1), sh.env.albT, 0.2);
  const dif = sh.sst(0.2, 0.95, dot(nrm, dir).mul(0.5).add(0.5)).mul(open).mul(crease.mul(0.5).add(0.5));
  const air = dot(amb.mul(nrm.y.mul(0.4).add(0.7)).mul(1.5).add(sky.mul(1.3)), vec3(...LUMA));
  return inAir(ctx, (vd) => alb.mul(sun).mul(dif.mul(1.5).add(pow(max(dot(vd, dir), 0), 4).mul(thin).mul(0.8)))
    .add(shadeOf(ctx, crease.mul(nrm.y.mul(0.3).add(0.7))).mul(air).mul(nrm.y.mul(0.6).add(0.95)).mul(small.mul(0.9).add(0.6)))
    .add(alb.mul(air).mul(crease).mul(0.1))
    .mul(1 - 0.7 * dark), p, extent);
}

/** A cloud body's look at a place `q` of its card (worlds/fill/sky.js `blobsGeometry`): `{ col, seen }`. The bulges `blobs` run together, worn and torn at the edge
 * by the sheet of cloud (`heap` heaps a unit, the body `scale` units a unit of its card, `own` its own place on the sheet), which boils up through them. The sun lights
 * the side that faces it, heads and all; the shade is the scene's second colour. `toEye` is the way to the eye over the ground, `p` the place in the world; `cut(seen)` may end
 * the pixel before its light is worked out. */
export function massLook(ctx, { blobs, heap, dark, extent }, {
  q, scale, own, toEye, p, clock, cut = null,
}) {
  const { T, S } = ctx;
  const {
    float, vec2, vec3, max, min, dot, normalize,
  } = S;
  const sh = ctx.shading;
  const sheet = ctx.cloudSheet ?? sheetReader(T, S);
  const at = vec2(q.x, q.y.negate()).mul(scale).mul(heap).add(vec2(own, own.mul(1.7).add(clock.mul(0.05)))).toVar();
  const big = sheet(at).toVar();
  const fine = sheet(vec2(at.x.mul(4).add(at.y.mul(2)), at.y.mul(4).sub(at.x.mul(2)))).toVar();
  const lean = vec2(big.y.sub(0.5), float(0.5).sub(big.z)).add(vec2(fine.y.mul(2).sub(fine.z).sub(0.5), float(1.5).sub(fine.y).sub(fine.z.mul(2))).mul(0.22)).toVar();
  // the bulges as one body: how deep it is here, and which way it faces
  const bulk = float(0).toVar();
  const face = vec2(0, 0).toVar();
  const put = q.add(lean.mul(0.35)).toVar();
  for (const [x, y, , rx, ry] of blobs) {
    const e = put.sub(vec2(x, y)).div(vec2(rx, ry)).toVar();
    const h = max(float(1.35).sub(dot(e, e)), 0).toVar();
    bulk.addAssign(h);
    face.addAssign(e.mul(h));
  }
  const worn = big.x.sub(0.5).mul(1.1).add(fine.x.sub(0.5).mul(0.4)).mul(sh.sst(0, 0.3, bulk));
  const thick = min(bulk, 1.4).mul(0.62).add(worn).toVar();
  // (its foot comes away into the sea it stands in)
  const seen = sh.sst(0.28, 0.6, thick).mul(sh.sst(-0.15, 0.45, q.y.add(big.x.sub(0.5).mul(0.4)))).toVar();
  cut?.(seen);
  const turn = face.div(max(bulk, 0.2)).mul(0.95).add(lean.mul(1.15)).toVar();
  const nrm = normalize(vec3(toEye.y, 0, toEye.x.negate()).mul(turn.x).add(vec3(toEye.x, 0, toEye.y).mul(0.5)).add(vec3(0, 1, 0).mul(turn.y))).toVar();
  const crease = sh.sst(0.1, 0.8, big.x.mul(0.65).add(fine.x.mul(0.35))).mul(sh.sst(-0.4, 2.4, q.y).mul(0.55).add(0.45)).toVar();
  const lighted = massLight(ctx, {
    crease, open: big.w.mul(0.45).add(0.55), thin: float(1).sub(sh.sst(0.45, 0.95, thick)), small: fine.x, dark, extent,
  }, nrm, p);
  return { ...lighted, seen, crease };
}

/** A cloud body on a card that turns to the eye about its own upright and bulges toward it. With `vein` the storm's bolt stands on it; its flash glows in the cloud. */
export function cloudMass(ctx, {
  blobs, vein = false, glow = 0.5, dark = 0, heap = 0.1, extent = 20,
} = {}) {
  const { T, S, lib, u } = ctx;
  const {
    Fn, If, Discard, float, vec3, vec4, max, length, positionWorld, positionGeometry, attribute, varying, cameraPosition, fract,
  } = S;
  const sh = ctx.shading;
  const flash = flashOf(ctx);
  const material = new T.MeshBasicNodeMaterial();
  material.transparent = true;
  material.side = T.DoubleSide;
  material.forceSinglePass = true;
  const M = S.referenceAttribute('instanceMatrix', 'mat4');
  const size = length(M.element(1).xyz);
  const stands = M.element(3).xyz;
  const from = cameraPosition.sub(stands).xz;
  const near = from.div(max(length(from), 0.01));
  const { x, y, z } = positionGeometry;
  material.positionNode = stands.add(vec3(near.y.mul(x).add(near.x.mul(z)), y, near.y.mul(z).sub(near.x.mul(x))).mul(size));
  const toEye = varying(near, 'cloudToEye');
  const scale = varying(size, 'cloudSize');
  const own = varying(fract(stands.z.mul(0.137)).mul(8), 'cloudOwn');
  material.colorNode = Fn(() => {
    const p = positionWorld;
    const v = vein ? attribute('vein', 'float') : null;
    // what is not seen is left before its light is worked out
    const cut = (seen) => {
      // (and at the window's far end there is none of it: what lies behind it is more than one colour)
      const dist = length(p.sub(cameraPosition)).toVar();
      seen.mulAssign(sh.sst(5, 16, dist).mul(sh.sst(1, 0.4, farOf(ctx, dist, extent))));
      if (v) {
        If(v.greaterThan(0.5).and(flash.lessThan(0.03)), () => { Discard(); });
        seen.assign(max(seen, v));
      }
      If(seen.lessThan(0.02), () => { Discard(); });
    };
    const look = massLook(ctx, {
      blobs, heap, dark, extent,
    }, {
      q: positionGeometry.xy.toVar(), scale, own, toEye, p, clock: u.time, cut,
    });
    const keep = float(1).sub(look.far);
    const col = look.col.add(vec3(0.72, 0.8, 1).mul(flash.mul(glow).mul(look.crease.mul(0.6).add(0.55)).mul(keep)));
    if (v) col.addAssign(vec3(1, 0.97, 0.9).mul(flash.mul(2.4)).mul(v).mul(keep));
    return vec4(lib.frost(col, u.frost).mul(u.fade), look.seen);
  })();
  return material;
}

/** The island's rock: grey-brown strata that run across it, a mossy cap on the faces that look up. */
export function rockMaterial(ctx) {
  const { T, S, lib, u } = ctx;
  const {
    Fn, float, vec3, vec4, mix, normalWorld, positionWorld, sin,
  } = S;
  const sh = ctx.shading;
  const { env } = sh;
  const material = new T.MeshBasicNodeMaterial();
  material.colorNode = Fn(() => {
    const p = positionWorld;
    const nrm = normalWorld;
    const band = sin(p.y.mul(1.7).add(lib.vn(vec3(p.x.mul(0.2), p.y.mul(0.05), p.z.mul(0.2))).mul(5))).mul(0.5).add(0.5);
    const rock = mix(vec3(0.3, 0.27, 0.26), vec3(0.5, 0.44, 0.4), band).mul(mix(vec3(1, 1, 1), env.albT, 0.2));
    const cap = sh.sst(0.55, 0.85, nrm.y);
    const moss = mix(env.grassC.mul(0.9), vec3(0.62, 0.7, 0.5), 0.35);
    const alb = mix(rock, moss, cap);
    const lighted = bodyLight(ctx, alb, nrm, p, {
      ambK: 1.2, skyK: 1.1, sunK: 1.5, extent: 20,
    });
    return vec4(lib.frost(lighted.col, u.frost).mul(u.fade), float(1));
  })();
  return material;
}

/** Two thin rings and a haze between them in the sun's and the sky's colours, additive, never drawn right on the camera. */
export function haloMaterial(ctx) {
  const { T, S, u } = ctx;
  const {
    Fn, float, vec3, vec4, mix, length, abs, positionGeometry, positionWorld, cameraPosition,
  } = S;
  const sh = ctx.shading;
  const { env } = sh;
  const material = new T.MeshBasicNodeMaterial();
  material.transparent = true;
  material.depthWrite = false;
  material.side = T.DoubleSide;
  material.blending = T.AdditiveBlending;
  material.forceSinglePass = true;
  material.colorNode = Fn(() => {
    const r = length(positionGeometry.xy);
    const ring = (at, wid) => float(1).sub(sh.sst(0, wid, abs(r.sub(at))));
    const haze = sh.sst(0.3, 1, r).mul(float(1).sub(sh.sst(0.92, 1, r))).mul(0.12);
    const a = ring(0.94, 0.045).add(ring(0.62, 0.025).mul(0.55)).add(haze);
    const tint = mix(env.sunC.mul(1.2).add(0.35), env.zenC.mul(1.5).add(0.3), sh.sst(0.55, 1, r));
    const dist = length(positionWorld.sub(cameraPosition));
    const near = sh.sst(14, 50, dist).mul(float(1).sub(farOf(ctx, dist, 0)));
    return vec4(vec3(tint).mul(u.fade), a.mul(near).mul(0.5).mul(env.sunI.mul(0.3).add(0.5)));
  })();
  return material;
}

/** A shaft of light: bright where it stands on the cloud, gone toward its top, soft at its edges (the geometry's `uv`). */
export function raysMaterial(ctx) {
  const { T, S, lib, u } = ctx;
  const {
    Fn, float, vec3, vec4, mix, abs, uv, positionWorld, cameraPosition, length,
  } = S;
  const sh = ctx.shading;
  const { env } = sh;
  const material = new T.MeshBasicNodeMaterial();
  material.transparent = true;
  material.depthWrite = false;
  material.side = T.DoubleSide;
  material.blending = T.AdditiveBlending;
  material.forceSinglePass = true;
  material.colorNode = Fn(() => {
    const c = uv();
    const across = float(1).sub(sh.sst(0.15, 1, abs(c.x.sub(0.5)).mul(2)));
    const along = float(1).sub(sh.sst(0, 1, c.y));
    const dust = lib.vn(vec3(positionWorld.x.mul(0.05), positionWorld.y.mul(0.09), positionWorld.z.mul(0.05)).add(vec3(0, u.time.mul(0.05), 0)));
    const a = across.mul(along.mul(along)).mul(dust.mul(0.7).add(0.45));
    const dist = length(positionWorld.sub(cameraPosition));
    const near = sh.sst(12, 46, dist).mul(float(1).sub(farOf(ctx, dist, 0)));
    const tint = mix(env.sunC.mul(1.1).add(0.3), ctx.lib.own('low').accent, 0.4);
    return vec4(tint.mul(u.fade), a.mul(near).mul(0.34).mul(env.sunI.mul(0.25).add(0.45)));
  })();
  return material;
}
