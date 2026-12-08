/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The neon rain night's shading, written in TSL (layers/atmo/neonrain.js builds its draws from these). The module is
// handed the two vendored namespaces and the layers' shared `lib`, so evaluating it touches no GPU. Two particle
// kinds, one instanced draw each: coloured rain streaks that fall through a box round the camera, and neon lamps (a
// glowing head with a smear of its light hung below it) wrapped round the camera on a lattice; plus one post hook, the
// wet ground's gloss.
//
//   NEON                              the three neon colours (pink, cyan, pale violet), linear
//   neonTint(S, h, shares)            -> a colour node: the neon colour of the drop or lamp whose hash function is `h`
//                                        (the rain is the seam's `rainMesh` with this as its `tintOf`)
//   lampMesh(ctx, options)            -> { mesh, amount, ground }: `count` lamps in a lattice of `radius` round the camera,
//                                        each standing `3` to `11` units over the ground (`ground`, a uniform the layer
//                                        writes: the terrain under the camera) with its light smeared down to it
//   wetHook(ctx, parts)               -> `(colour, full, tex) => node`: the picture graded for a night of rain, and the wet
//                                        ground's gloss: the bright saturated lights of the picture (`tex`) run down the
//                                        screen as the brighter of 9 taps above each pixel, each decaying 0.955 a pixel,
//                                        weighted 0.55 below the horizon and 0.2 above (`screenUV` is y down: 0 at the top,
//                                        1 at the bottom, so the wet half is where y is large); `parts` is `{ amount, beat }`
//                                        (uniform nodes, 0 to 1)

/** The neon colours: hot pink, cyan, pale violet (linear). */
export const NEON = Object.freeze([
  Object.freeze([1.0, 0.18, 0.55]), Object.freeze([0.12, 0.8, 1.0]), Object.freeze([0.62, 0.55, 1.0]),
]);

/** The luminance weights of a colour (the display's). */
const LUMA = [0.2126, 0.7152, 0.0722];

/** The neon colour of a hash `r` (0 to 1) for the shares `w` (a vec3 that sums to 1). */
export const neonTint = (S, h, w) => pickColour(S, h(6), w);
const pickColour = (S, r, w) => {
  const { vec3, step } = S;
  const a = step(r, w.x);
  const b = step(r, w.x.add(w.y)).sub(a);
  const c = S.float(1).sub(a).sub(b);
  return vec3(...NEON[0]).mul(a).add(vec3(...NEON[1]).mul(b)).add(vec3(...NEON[2]).mul(c));
};

/** The lamps: a quad hung from the lamp's head, turned about the vertical toward the camera; its fragment is a glowing
 * head with a smear of its light down the quad. */
export function lampMesh(ctx, {
  count, seedK = 0, radius = 70, shares = null,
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
  // y runs from the head (0) down to `reach`
  const down = positionGeometry.y.add(0.5);
  const drop = float(1).sub(down).mul(reach.add(glow));
  const at = head.sub(vec3(0, 1, 0).mul(drop.sub(glow))).add(side.mul(positionGeometry.x.mul(wide)));
  material.positionNode = at;
  const dy = uv().y.oneMinus().mul(reach.add(glow)).sub(glow);
  const dx = uv().x.sub(0.5).mul(wide);
  const disc = exp(dx.mul(dx).add(dy.mul(dy)).div(glow.mul(glow)).mul(-2.2));
  const smear = exp(abs(dx).div(glow.mul(0.45)).negate()).mul(exp(dy.max(0).div(reach.mul(0.5)).negate()))
    .mul(smoothstep(float(0), glow.mul(0.5), dy));
  const flicker = sin(u.time.mul(h(6).mul(5).add(2)).add(h(7).mul(30))).mul(0.12).add(0.88);
  const dist = len(vec3(x0.sub(cam.x), 0, z0.sub(cam.z)));
  const seen = float(1).sub(smoothstep(radius * 0.7, radius, dist)).mul(smoothstep(3, 9, dist));
  const alive = S.step(h(8), amount);
  const tint = pickColour(S, h(9), weights);
  material.colorNode = vec4(
    tint.mul(disc.mul(1.2).add(smear.mul(1.5))).mul(flicker).mul(seen).mul(alive).mul(u.fade), 1,
  );
  material.transparent = true;
  material.depthWrite = false;
  material.blending = T.AdditiveBlending;
  material.side = T.DoubleSide;
  const mesh = new T.InstancedMesh(new T.PlaneGeometry(1, 1), material, count);
  const identity = new T.Matrix4();
  for (let i = 0; i < count; i++) mesh.setMatrixAt(i, identity);
  mesh.instanceMatrix.needsUpdate = true;
  mesh.frustumCulled = false;
  mesh.userData.ground = ground; // the checks read where the lamps stand
  return { mesh, amount, ground };
}

/** The picture of a rainy night: a cool dark grade with the highlights pushed, and the wet ground's gloss: each bright
 * saturated light of the picture runs down the screen (the brighter of 9 taps above the pixel, every 6 px, decaying 0.955 a
 * pixel), weighted 0.55 on the wet half and 0.2 above, plus a faint cool gloss on the ground itself. */
export function wetHook(ctx, { amount, beat }) {
  const { S } = ctx;
  const {
    vec2, vec3, vec4, float, dot, mix, smoothstep, clamp, max, min, screenUV,
  } = S;
  const weights = vec3(...LUMA);
  const TAPS = 9;
  const STEP = 6; // pixels on a picture REFERENCE pixels tall; the offsets are fractions of the height, so the length is the same at any size
  const REFERENCE = 640;
  const DECAY = 0.955;
  return (colour, full, tex) => {
    const seen = colour.rgb;
    const luma = dot(seen, weights);
    const grade = mix(vec3(luma), seen, 1.25).mul(vec3(0.82, 0.88, 1.12));
    const graded = grade.mul(mix(float(0.7), float(1.3), smoothstep(0.05, 0.7, luma)));
    // the lights above this pixel, smeared down: bright and saturated taps only, the brighter of them kept
    // (a world's own hook moves the picture, `tex` null: no smear then, the grade and the gloss only)
    let smear = vec3(0);
    for (let i = 1; tex && i <= TAPS; i++) {
      const tap = tex.sample(screenUV.sub(vec2(0, (i * STEP) / REFERENCE))).level(0).rgb;
      const lit = dot(tap, weights);
      const chroma = max(tap.r, max(tap.g, tap.b)).sub(min(tap.r, min(tap.g, tap.b)));
      const mask = smoothstep(0.3, 0.6, lit).mul(smoothstep(0.12, 0.3, chroma));
      smear = max(smear, tap.mul(mask).mul(DECAY ** (i * STEP)));
    }
    // y is down: the wet half is the lower one
    const wet = mix(float(0.2), float(0.55), smoothstep(0.42, 0.52, screenUV.y));
    const low = smoothstep(0.5, 0.95, screenUV.y);
    const gloss = vec3(0.05, 0.07, 0.16).mul(low).mul(float(0.6).add(beat.mul(0.6)));
    const night = graded.add(smear.mul(wet).mul(float(1.1).add(beat.mul(0.5)))).add(gloss);
    return vec4(mix(seen, night, amount.mul(float(1).sub(clamp(full, 0, 1)))), 1);
  };
}
