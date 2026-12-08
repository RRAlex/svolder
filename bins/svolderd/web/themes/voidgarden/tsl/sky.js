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
//   cloudsea, cloudcanyon, nightsea, lowsun
//                             `(ctx, w) -> vec3`: the lit sea in that style, fogged. `w` is the pixel's bag of nodes
//                             `{ p, V, dist, vd, nrm, slope, body0, alb, wall, sun, sky, amb, flash, rim }`: `p` the world
//                             position, `V`/`dist`/`vd` the view vector, its length and direction, `nrm`/`slope` the
//                             billow's normal and gradient, `body0` its height, `alb` the cloud's albedo, `wall` the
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

export const SEA_GREY = 0.6;
export const CANYON = Object.freeze({
  half: 24, wall: 22, height: 26, floor: 0.5,
});
export const SURFACES = Object.freeze(['cloudsea', 'cloudcanyon', 'nightsea', 'lowsun']);

/** Where a piece fades into what lies behind it, by the pixel's distance from the camera (units): whole at `from`, gone at
 * `to`, both taken in by the piece's own `extent`, so its nearest side is already at the rim when its cell comes into the
 * window (the window's far end is 384 ahead). */
export const FAR = Object.freeze({ from: 250, to: 370 });

const smooth = (lo, hi, v) => {
  const x = Math.min(Math.max((v - lo) / (hi - lo), 0), 1);
  return x * x * (3 - 2 * x);
};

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

/** The light's sum on a billow, the sea's own: `sunK`, `ambK` and `skyK` weigh the sun, ambient and sky terms. */
function lit(ctx, w, {
  light = null, sunK = 1.5, ambK = 1.6, skyK = 1.4, shade = null, glint = 0.45,
} = {}) {
  const { S } = ctx;
  const { float, mix, dot, max, pow } = S;
  const sh = ctx.shading;
  const dir = light ?? sh.env.sunDir;
  const wrap = dot(w.nrm, dir).mul(0.5).add(0.5);
  const dif = wrap.mul(wrap);
  let ao = mix(float(0.62), float(1), sh.sst(-1, 12, w.p.y)).mul(w.body0.mul(0.3).add(0.85));
  if (shade) ao = ao.mul(shade);
  const sun = w.sun;
  return w.alb.mul(sun.mul(dif).mul(sunK).add(w.amb.mul(w.nrm.y.mul(0.4).add(0.7)).mul(ambK)).add(w.sky.mul(skyK)))
    .mul(ao)
    .add(w.alb.mul(sun).mul(pow(max(dot(w.vd, dir), 0), 5)).mul(glint))
    .mul(ctx.u.loud.mul(0.25).add(1));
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

/** A night sea: deep blue cloud lit by a moon, silver at the edges that face it. */
export const nightsea = (ctx, w) => {
  const { S } = ctx;
  const { vec3, mix, normalize, dot, max, pow } = S;
  const moon = normalize(vec3(MOON[0], MOON[1], MOON[2]));
  const moonC = mix(vec3(0.62, 0.7, 1), w.sky.mul(1.6).add(0.25), 0.25);
  const blue = vec3(0.5, 0.58, 0.92);
  const w2 = { ...w, alb: w.alb.mul(blue), sun: moonC.mul(0.62) };
  const col = lit(ctx, w2, { light: moon, ambK: 0.7, skyK: 0.55, glint: 0.2 })
    .add(moonC.mul(pow(max(dot(w.vd, moon), 0), 9)).mul(0.5).mul(w.body0.mul(0.4).add(0.6)));
  return finish(ctx, w, col, vec3(0.34, 0.4, 0.62));
};

/** The sea under a low sun: grazing light, long shade, gold on the billows that face it and lilac in their shade. */
export const lowsun = (ctx, w) => {
  const { S } = ctx;
  const { float, vec3, mix, normalize, dot, max, pow } = S;
  const env = ctx.shading.env;
  const low = normalize(vec3(env.sunDir.x, 0.1, env.sunDir.z));
  const nrm = normalize(vec3(w.slope.x.mul(-4.2), 1, w.slope.y.mul(-4.2)));
  const gold = mix(w.sun, vec3(1.25, 0.86, 0.5), 0.7).mul(1.6);
  const w2 = { ...w, nrm, sun: gold, amb: w.amb.mul(vec3(0.78, 0.82, 1.12)) };
  let col = lit(ctx, w2, { light: low, sunK: 2.1, ambK: 1.3, skyK: 1.1 });
  const face = max(dot(nrm, low), 0);
  col = col.add(gold.mul(pow(face, 2)).mul(0.28).mul(w.alb))
    .add(gold.mul(pow(max(dot(w.vd, low), 0), 4)).mul(0.3).mul(float(1).sub(w.nrm.y.mul(0.3))));
  return finish(ctx, w, col, vec3(0.9, 0.82, 0.88));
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

/** The shared sunlit shading of a piece's body: albedo `alb` by the normal `nrm` at `p`; it fades into what lies behind it
 * (`behind`) toward the window's far end (`far` is that share). */
function bodyLight(ctx, alb, nrm, p, {
  ambK = 1.5, skyK = 1.3, sunK = 1.4, extent = 20,
} = {}) {
  const { S } = ctx;
  const {
    float, vec3, mix, dot, max, pow, cameraPosition,
  } = S;
  const sh = ctx.shading;
  const { env } = sh;
  const lumaW = vec3(0.299, 0.587, 0.114);
  const greyed = (c) => mix(vec3(dot(c, lumaW)), c, 1 - SEA_GREY);
  const wrap = dot(nrm, env.sunDir).mul(0.5).add(0.5);
  const dif = wrap.mul(wrap);
  const sun = env.sunC.mul(env.sunI);
  const sky = greyed(env.zenC.mul(0.9).add(env.horC.mul(0.5)));
  const V = p.sub(cameraPosition);
  const dist = S.length(V);
  const vd = V.div(dist);
  const col = alb.mul(sun.mul(dif).mul(sunK).add(greyed(env.ambC).mul(nrm.y.mul(0.4).add(0.7)).mul(ambK)).add(sky.mul(skyK)))
    .add(alb.mul(sun).mul(pow(max(dot(vd, env.sunDir), 0), 5)).mul(0.3))
    .mul(ctx.u.loud.mul(0.2).add(1))
    .toVar();
  col.assign(sh.fog(col, V, dist, p.y, float(0)));
  const far = farOf(ctx, dist, extent);
  col.assign(mix(col, behind(ctx, vd), far));
  return { col, far };
}

/** A cloud body: white, tinted by the palette in the shade, billowing by the world position; the storms' flash glows in it. */
export function cloudMass(ctx, {
  vein = false, glow = 0.5, dark = 0, scaleK = 0.11, extent = 20,
} = {}) {
  const { T, S, lib, u } = ctx;
  const {
    Fn, float, vec3, vec4, mix, normalWorld, positionWorld, normalize, attribute,
  } = S;
  const sh = ctx.shading;
  const flash = flashOf(ctx);
  const material = new T.MeshBasicNodeMaterial();
  material.colorNode = Fn(() => {
    const p = positionWorld;
    const n = lib.vn(vec3(p.x.mul(scaleK), p.y.mul(scaleK), p.z.mul(scaleK)).add(vec3(0, u.time.mul(0.02), 0)));
    const n2 = lib.vn(vec3(p.x.mul(scaleK * 3.1), p.y.mul(scaleK * 3.1), p.z.mul(scaleK * 3.1)).add(7));
    const nrm = normalize(normalWorld.add(vec3(n.sub(0.5), n2.sub(0.5).mul(0.6), n2.sub(0.5)).mul(0.5)));
    const alb = mix(vec3(1, 1, 1), sh.env.albT, 0.16).mul(1 - 0.7 * dark).mul(n.mul(0.35).add(0.8));
    const lighted = bodyLight(ctx, alb, nrm, p, { extent });
    const keep = float(1).sub(lighted.far);
    const inner = flash.mul(glow).mul(n.mul(0.6).add(0.55)).mul(keep);
    const col = lighted.col.add(vec3(0.72, 0.8, 1).mul(inner));
    if (!vein) return vec4(lib.frost(col, u.frost).mul(u.fade), 1);
    const v = attribute('vein', 'float');
    S.If(v.greaterThan(0.5).and(flash.lessThan(0.03)), () => { S.Discard(); });
    const bolt = vec3(1, 0.97, 0.9).mul(flash.mul(2.4)).mul(v).mul(keep);
    return vec4(lib.frost(col.add(bolt), u.frost).mul(u.fade), 1);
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
    const tint = mix(env.sunC.mul(1.1).add(0.3), vec3(1, 0.92, 0.78), 0.4);
    return vec4(tint.mul(u.fade), a.mul(near).mul(0.34).mul(env.sunI.mul(0.25).add(0.45)));
  })();
  return material;
}
