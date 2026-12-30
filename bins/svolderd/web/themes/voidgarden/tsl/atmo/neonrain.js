/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The neon rain night's shading, written in TSL (layers/atmo/neonrain.js builds its draws from these). The module is
// handed the two vendored namespaces and the layers' shared `lib`, so evaluating it touches no GPU. Two particle
// kinds, one instanced draw each: coloured rain streaks that fall through a box round the camera, and neon lamps (a
// glowing head with a smear of its light hung below it) wrapped round the camera on a lattice; plus one post hook, the
// wet ground's gloss.
//
//   NEON                              the three neon colours a night has on some visits (pink, cyan, pale violet), linear
//   neonTint(S, h, shares, colours)   -> a colour node: the colour, of three (nodes or triples), of the drop or lamp whose hash
//                                        function is `h` (the rain is the seam's `rainMesh` with this as its `tintOf`)
//   lampMesh(ctx, options)            -> { mesh, amount, ground }: `count` lamps in a lattice of `radius` round the camera,
//                                        each standing `3` to `11` units over the ground (`ground`, a uniform the layer
//                                        writes: the terrain under the camera) with its light smeared down to it
//   wetParts(ctx), wetHook(ctx, parts)
//                                     the wet ground: its nodes, and `(colour, full, tex) => node`: the picture with the lamps and the
//                                        sky mirrored in the pools (`screenUV` is y down: 0 at the top, 1 at the bottom)

import { uprightOf } from '../upright.js';
import { manyOf } from '../../shapes.js';

/** The neon colours: hot pink, cyan, pale violet (linear). */
export const NEON = Object.freeze([
  Object.freeze([1.0, 0.18, 0.55]), Object.freeze([0.12, 0.8, 1.0]), Object.freeze([0.62, 0.55, 1.0]),
]);

/** The luminance weights of a colour (the display's). */
const LUMA = [0.2126, 0.7152, 0.0722];

/** The neon colour of a hash `r` (0 to 1) for the shares `w` (a vec3 that sums to 1). */
export const neonTint = (S, h, w, colours = NEON) => pickColour(S, h(6), w, colours);
const pickColour = (S, r, w, colours) => {
  const { step } = S;
  const [one, two, three] = colours.map((c) => (Array.isArray(c) ? S.vec3(...c) : S.vec3(c)));
  const a = step(r, w.x);
  const b = step(r, w.x.add(w.y)).sub(a);
  const c = S.float(1).sub(a).sub(b);
  return one.mul(a).add(two.mul(b)).add(three.mul(c));
};

/** The lamps: a quad hung from the lamp's head, turned about the vertical toward the camera; its fragment is a glowing
 * head with a smear of its light down the quad. */
export function lampMesh(ctx, {
  count, seedK = 0, radius = 70, shares = null, colours = NEON,
}) {
  const { T, S, lib, u } = ctx;
  const {
    float, vec3, vec4, fract, smoothstep, normalize, cross, length: len, positionGeometry, instanceIndex,
    cameraPosition, uniform, uv, exp, abs, sin,
  } = S;
  const amount = uniform(1);
  const weights = shares ?? uniform(new T.Vector3(0.4, 0.4, 0.2));
  const id = float(instanceIndex);
  const h = (k) => lib.h11(id.add(k * 41.17).add(3.3 + seedK));
  const material = new T.MeshBasicNodeMaterial();
  const cam = cameraPosition;
  const span = radius * 2;
  const wrap = (p, c) => fract(p.sub(c).div(span)).sub(0.5).mul(span).add(c);
  const x0 = wrap(h(1).mul(span), cam.x);
  const z0 = wrap(h(2).mul(span), cam.z);
  const ground = uniform(0);
  const standing = h(3).mul(8).add(3);
  const head = vec3(x0, ground.add(standing), z0);
  const reach = standing.add(1);
  const glow = h(5).mul(0.7).add(0.7);
  const wide = glow.mul(4);
  const toCam = cam.sub(head);
  const side = normalize(cross(vec3(0, 1, 0), toCam));
  // y runs from two glows above the head down to `reach`; the light is gone at every edge of the card, near as a lamp may stand
  const above = glow.mul(2);
  const down = positionGeometry.y.add(0.5);
  const drop = float(1).sub(down).mul(reach.add(above));
  const at = head.sub(vec3(0, 1, 0).mul(drop.sub(above))).add(side.mul(positionGeometry.x.mul(wide)));
  material.positionNode = at;
  const dy = uv().y.oneMinus().mul(reach.add(above)).sub(above);
  const dx = uv().x.sub(0.5).mul(wide);
  const disc = exp(dx.mul(dx).add(dy.mul(dy)).div(glow.mul(glow)).mul(-2.2));
  const smear = exp(abs(dx).div(glow.mul(0.45)).negate()).mul(exp(dy.max(0).div(reach.mul(0.5)).negate()))
    .mul(smoothstep(float(0), glow.mul(0.5), dy))
    .mul(float(1).sub(smoothstep(reach.mul(0.6), reach, dy)))
    .mul(float(1).sub(smoothstep(0.5, 1, abs(uv().x.sub(0.5)).mul(2))));
  const flicker = sin(u.time.mul(h(6).mul(5).add(2)).add(h(7).mul(30))).mul(0.12).add(0.88);
  const dist = len(vec3(x0.sub(cam.x), 0, z0.sub(cam.z)));
  const seen = float(1).sub(smoothstep(radius * 0.7, radius, dist)).mul(smoothstep(3, 9, dist));
  const alive = S.step(h(8), amount);
  const tint = pickColour(S, h(9), weights, colours);
  material.colorNode = vec4(
    tint.mul(disc.mul(1.2).add(smear.mul(1.5))).mul(flicker).mul(seen).mul(alive).mul(u.fade), 1,
  );
  material.transparent = true;
  material.depthWrite = false;
  material.blending = T.AdditiveBlending;
  material.side = T.DoubleSide;
  const mesh = manyOf(T, new T.PlaneGeometry(1, 1), material, count);
  mesh.userData.ground = ground; // the checks read where the lamps stand
  return { mesh, amount, ground };
}

/** The nodes of the wet ground's look, for `wetHook`: the camera (its place over the ground and its three directions), the
 * strength, the beat, the gloss's colour and the lamps' three (`lights`). `aim(cam, ground)` writes the camera from a frame's. */
export function wetParts(ctx) {
  const { T, S } = ctx;
  const v = () => S.uniform(new T.Vector3());
  const parts = {
    amount: S.uniform(1), beat: S.uniform(0), gloss: S.uniform(new T.Color(0.05, 0.07, 0.16)), lights: NEON.map((c) => S.uniform(new T.Color(...c))), at: v(), ahead: v(), right: v(), up: v(), lens: S.uniform(new T.Vector2(1, 0.5)),
  };
  parts.aim = (cam, ground) => {
    const f = parts.ahead.value.set(cam.lookX - cam.x, (cam.lookY ?? cam.y) - cam.y, cam.lookZ - cam.z).normalize();
    const side = Math.max(Math.hypot(f.x, f.z), 1e-3);
    const r = parts.right.value.set(-f.z / side, 0, f.x / side);
    parts.up.value.set(-r.z * f.y, r.z * f.x - r.x * f.z, r.x * f.y);
    parts.at.value.set(cam.x, Math.max(cam.y - ground, 1), cam.z);
    const tall = Math.tan(((cam.fov ?? 55) * Math.PI) / 360);
    parts.lens.value.set(tall * (cam.aspect ?? 16 / 9), tall);
  };
  return parts;
}

/** The wet ground's gloss: what stands over the ground shows again in the pools on it, upside down and broken by the drops,
 * the more the lower the view meets the ground; and each bright saturated light of the picture runs down the screen (the
 * brighter of 5 taps above the pixel). Close by, where the view looks down into the ground and would mirror what is over the picture's
 * edge, the pools hold the lamps' own light, and each drop leaves a ring in them that catches it. The picture's own colours stay: the
 * pools carry the lamps' and the sky's. */
export function wetHook(ctx, {
  amount, beat, gloss, lights, at, ahead, right, up, lens,
}) {
  const { S, u } = ctx;
  const {
    vec2, vec3, vec4, float, dot, mix, smoothstep, clamp, max, min, screenUV, pow, length, sin, abs, floor, fract, step, Fn, If,
  } = S;
  const weights = vec3(...LUMA);
  const TAPS = 5;
  const STEP = 11; // pixels on a picture REFERENCE pixels tall; the offsets are fractions of the height, so the length is the same at any size
  const REFERENCE = 640;
  const DECAY = 0.955;
  const STREAK = [[0, 1], [0.07, 0.8], [0.16, 0.55]]; // how far over the mirrored place a light is taken from (heights of the picture), and what is left of it
  // the lamps' light in the pools close by, two colours by place, and the rings the drops leave there: one drop in a cell at a time, each at a place of its own
  const CELL = 1.7;
  const rings = (ground, pools, relief, reach) => {
    const close = float(1).sub(smoothstep(14, 60, reach));
    const cell = floor(ground.div(CELL)).toVar();
    const own = ctx.lib.h11(dot(cell, vec2(17.3, 91.7)));
    const age = u.time.mul(1.15).add(own.mul(19)).toVar();
    const turn = floor(age);
    const drop = vec2(ctx.lib.h11(turn.mul(3.7).add(own.mul(311))), ctx.lib.h11(turn.mul(5.9).add(own.mul(173)))).mul(0.5).add(0.25);
    const since = fract(age).toVar();
    const away = length(ground.div(CELL).sub(cell).sub(drop)).toVar();
    const ring = (wide) => smoothstep(0.045, 0, abs(away.sub(since.mul(wide))));
    const which = fract(own.mul(7.7).add(turn.mul(0.37)));
    const light = mix(mix(lights[0], lights[1], step(0.4, which)), lights[2], step(0.75, which));
    const lit = ring(0.25).add(ring(0.16).mul(0.6)).mul(float(1).sub(since)).mul(close).mul(pools.mul(0.7).add(0.3));
    const held = mix(lights[1], lights[0], smoothstep(0.4, 0.62, relief.x)).mul(pools.mul(pools)).mul(close.mul(0.8).add(0.2)).mul(0.1);
    return light.mul(lit).mul(0.55).add(held);
  };
  return (colour, full, tex) => {
    const upright = uprightOf(S, u.turned); // the ground's side of the picture, however the camera is turned
    const { uv } = upright;
    const seen = colour.rgb;
    const luma = dot(seen, weights);
    const graded = mix(vec3(luma), seen, 1.12).mul(mix(float(0.8), float(1.2), smoothstep(0.05, 0.6, luma)));
    // the lights above this pixel, smeared down: bright and saturated taps only, the brighter of them kept
    // (a world's own hook moves the picture, `tex` null: no smear and no pools then, the contrast and the gloss only)
    let smear = vec3(0);
    for (let i = 1; tex && i <= TAPS; i++) {
      const tap = tex.sample(screenUV.sub(upright.way(0, (i * STEP) / REFERENCE))).level(0).rgb;
      const lit = dot(tap, weights);
      const chroma = max(tap.r, max(tap.g, tap.b)).sub(min(tap.r, min(tap.g, tap.b)));
      const mask = smoothstep(0.3, 0.6, lit).mul(smoothstep(0.12, 0.3, chroma));
      smear = max(smear, tap.mul(mask).mul(DECAY ** (i * STEP)));
    }
    // where the view through this pixel meets level ground, and the way it goes on from there
    const across = vec2(uv.x.sub(0.5).mul(2).mul(lens.x), float(0.5).sub(uv.y).mul(2).mul(lens.y));
    const way = ahead.add(right.mul(across.x)).add(up.mul(across.y));
    // the ground's part of the picture (the sky has none: nothing is read for it)
    const wetGround = Fn(() => {
      const wetted = graded.toVar();
      const go = way.toVar();
      const down = smoothstep(0.006, 0.03, go.y.negate()).toVar();
      If(down.greaterThan(0), () => {
        const dip = max(go.y.negate(), 0.004).toVar();
        const reach = at.y.div(dip).toVar();
        const ground = at.xz.add(go.xz.mul(reach)).toVar();
        const steep = dip.div(length(go));
        const relief = ctx.shading.nd2(ground.mul(0.07).add(5));
        const small = ctx.shading.nd2(ground.mul(0.31).add(17));
        const fine = ctx.shading.nd2(ground.mul(0.9).add(vec2(0, u.time.mul(0.6))));
        const pools = smoothstep(0.3, 0.8, relief.x.mul(0.62).add(small.x.mul(0.38)).add(fine.x.sub(0.5).mul(0.16)));
        const near = float(1).sub(smoothstep(60, 190, reach));
        const broken = fine.yz.mul(0.03).mul(near).add(vec2(sin(ground.y.mul(3).add(u.time.mul(2))).mul(0.004), 0));
        const back = vec3(go.x, go.y.negate(), go.z);
        const depth = max(dot(back, ahead), 0.05);
        const mirrored = vec2(dot(back, right).div(depth).div(lens.x).mul(0.5).add(0.5), float(0.5).sub(dot(back, up).div(depth).div(lens.y).mul(0.5))).add(broken);
        const inside = smoothstep(0, 0.06, mirrored.y).mul(smoothstep(-0.02, 0.04, mirrored.x)).mul(smoothstep(1.02, 0.96, mirrored.x));
        const spread = vec2(0, float(0.012).add(fine.x.mul(0.02)));
        const read = (p) => tex.sample(clamp(upright.on(p), 0.002, 0.998)).level(0).rgb;
        const image = read(mirrored).mul(0.5).add(read(mirrored.sub(spread)).mul(0.3)).add(read(mirrored.add(spread)).mul(0.2));
        const shine = pow(float(1).sub(clamp(steep, 0, 1)), 3).mul(0.74).add(0.07);
        const wet = pools.mul(0.72).add(0.2).mul(shine).mul(inside).mul(down);
        // what is bright over the ground stands in it as a long broken streak, also where the view looks down into it: the way a wet street shines
        let streak = vec3(0);
        for (const [far, keeps] of STREAK) {
          const tap = read(mirrored.sub(vec2(0, float(far).add(fine.x.sub(0.5).mul(0.06)))));
          streak = max(streak, tap.mul(smoothstep(0.16, 0.6, max(tap.r, max(tap.g, tap.b)))).mul(keeps));
        }
        const film = pools.mul(0.8).add(0.2).mul(small.x.mul(0.8).add(0.4)).mul(inside).mul(down);
        wetted.assign(mix(graded.mul(float(1).sub(pools.mul(down).mul(0.16))), image, clamp(wet, 0, 0.85))
          .add(rings(ground, pools, relief, reach).mul(down).mul(beat.mul(0.8).add(1)))
          .add(streak.mul(film).mul(float(1).sub(clamp(wet, 0, 1))).mul(beat.mul(0.3).add(0.35))));
      });
      return wetted;
    });
    const wetted = tex ? wetGround() : graded;
    const low = smoothstep(0.5, 0.95, uv.y);
    const sheen = vec3(gloss).mul(low).mul(float(0.25).add(beat.mul(0.5)));
    const night = wetted.add(smear.mul(mix(float(0.2), float(0.45), smoothstep(0.42, 0.52, uv.y))).mul(float(1).add(beat.mul(0.5)))).add(sheen);
    return vec4(mix(seen, night, amount.mul(float(1).sub(clamp(full, 0, 1)))), 1);
  };
}
