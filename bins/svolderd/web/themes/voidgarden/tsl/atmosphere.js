/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The atmospheres' shading, written in TSL (layers/atmo/*.js build their draws from these). The module is handed
// the two vendored namespaces and the layers' shared `lib`, so evaluating it touches no GPU. Every draw here is one
// object: the rain is one instanced draw of quads that fall from a lattice wrapped round the camera, the cloud deck one
// dome in the backdrop, a lightning fork one instanced strip, the flash one screen quad, noir's tint one post hook.
//
//   rainMesh(ctx, options)        -> { mesh, amount }: `count` streaks (`tintOf(h)` a colour node of the drop's
//                                    hash `h`, `seedK` a number) that fall `speed` units a second through a box of
//                                    `radius` and `height` round the camera, leaning by `slant`; `amount` (a uniform,
//                                    0 to 1) is how many show and how bright, a drop at its full brightness from
//                                    `fullAt` (1 by default) on; a quieter fall has fewer and dimmer drops
//   cloudDeck(ctx, options)       -> { mesh, uniforms: { cover, lit, dark } }: a low ceiling of cloud on a dome in the
//                                    backdrop (a sphere that follows the camera)
//   forkMesh(ctx, segments)       -> { mesh, points, level }: a lightning fork of up to `segments` strips; `points` is
//                                    the table of segment ends the CPU writes (two vec4 a segment, w the width)
//                                    and `level` a uniform
//   flashQuad(ctx)                -> { mesh, level }: a screen quad that adds white by `level` (a uniform, 0 to 1),
//                                    brighter low on the screen
//   noirHook(ctx, parts)          -> `(colour, full) => node`: a picture's colour node in black and white that keeps the colours
//                                    near the palette's accent, hard shadows and grain; `parts` is `{ amount, grain }`
//                                    (uniform nodes, 0 to 1)
//   composeHook(world, atmo)      -> a post hook that draws the world's hook and then the atmosphere's on its colour
//                                    (handing it the picture `tex` only when the world has no hook);
//                                    one function for each pair, so a hook warmed for a pair is the one built for it

import { rainStretch, streakEdges, streakTail } from './atmo/edge.js'; // 0.46.0 2.4 hook

const SKY_DEPTH = 0.9999998;

/** The luminance weights of a colour (the display's). */
const LUMA = [0.2126, 0.7152, 0.0722];

/** The rain: a quad stretched along its fall, turned about its axis toward the camera. */
export function rainMesh(ctx, {
  count, radius = 18, height = 16, speed = 24, slant = 0.22, length = 1.1, width = 0.016,
  tint = [0.62, 0.72, 0.88], seedK = 0, tintOf = null, // 0.44.0 2.3 hook (a per-drop colour, a seed of its own)
  fullAt = 1,
}) {
  const { T, S, lib, u } = ctx;
  const {
    float, vec3, vec4, fract, floor, smoothstep, normalize, cross, length: len, positionGeometry, instanceIndex,
    cameraPosition, uniform,
  } = S;
  const amount = uniform(1);
  const id = float(instanceIndex);
  const h = (k) => lib.h11(id.add(k * 37.31).add(7.7 + seedK));
  const material = new T.MeshBasicNodeMaterial();
  const dir = normalize(vec3(slant, -1, slant * 0.35));
  const cam = cameraPosition;
  // the lattice is fixed in the world; each drop wraps into the box round the camera, so the camera flies through rain
  const wrap = (p, c, size) => fract(p.sub(c).div(size)).sub(0.5).mul(size).add(c);
  const fall = fract(h(1).add(u.time.mul(speed / height)));
  const x0 = wrap(h(2).mul(radius * 2), cam.x, radius * 2);
  const z0 = wrap(h(3).mul(radius * 2), cam.z, radius * 2);
  const y = cam.y.add(height * 0.3).sub(fall.mul(height));
  const head = vec3(x0.add(fall.mul(height * slant)), y, z0);
  const along = positionGeometry.y.add(0.5);
  const size = h(4).mul(0.5).add(0.75);
  const stretch = rainStretch(S, head, speed, slant); // 0.46.0 2.4 hook
  const at = head.sub(dir.mul(length).mul(size).mul(stretch).mul(along));
  const side = normalize(cross(dir, cam.sub(at)));
  const edges = streakEdges(S, at, size.mul(width), along, S.uv().x); // 0.46.0 2.4 hook
  material.positionNode = at.add(side.mul(positionGeometry.x.mul(edges.width))); // 0.46.0 2.4 hook
  const dist = len(vec3(x0.sub(cam.x), 0, z0.sub(cam.z)));
  const near = float(1).sub(smoothstep(radius * 0.55, radius, dist)).mul(smoothstep(0.6, 2.2, dist));
  const alive = S.step(h(5), amount);
  const tail = streakTail(S, along, S.varying(stretch, 'rainStretch')); // 0.46.0 2.4 hook (the stretch is the vertex's, not recomputed per fragment)
  material.colorNode = vec4(
    (tintOf ? tintOf(h) : vec3(...tint)).mul(near).mul(tail).mul(edges.cover).mul(alive).mul(S.min(amount.div(fullAt), 1).mul(0.55).add(0.1)).mul(u.fade), 1, // 0.46.0 2.4 hook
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
  return { mesh, amount };
}

/** The cloud deck: a ceiling of dark cloud seen in perspective, thickest overhead, thinning to the horizon. */
export function cloudDeck(ctx, { radius = 290, backLayer = 1 } = {}) {
  const { T, S, lib, u } = ctx;
  const {
    Fn, float, vec2, vec3, vec4, normalize, smoothstep, mix, positionLocal, cameraProjectionMatrix, modelViewMatrix,
    uniform, clamp,
  } = S;
  const cover = uniform(1);
  const lit = uniform(0);
  const dark = uniform(1);
  const material = new T.MeshBasicNodeMaterial();
  material.side = T.BackSide;
  material.transparent = true;
  material.depthTest = true;
  material.depthWrite = false;
  const clip = cameraProjectionMatrix.mul(modelViewMatrix.mul(vec4(positionLocal, 1)));
  material.vertexNode = vec4(clip.x, clip.y, clip.w.mul(SKY_DEPTH), clip.w);
  material.colorNode = Fn(() => {
    const d = normalize(positionLocal).toVar();
    const cp = d.xz.div(d.y.add(0.1)).mul(0.55).add(vec2(u.time.mul(0.03), u.time.mul(-0.02)));
    const p = vec3(cp.x, cp.y, u.time.mul(0.012));
    const n = lib.vn(p).mul(0.55).add(lib.vn(p.mul(2.1).add(vec3(7.3, 1.9, 4.1))).mul(0.3))
      .add(lib.vn(p.mul(4.3).add(vec3(2.7, 8.1, 3.3))).mul(0.15));
    const body = smoothstep(float(0.5).sub(cover.mul(0.22)), float(0.82), n);
    const up = smoothstep(0.02, 0.2, d.y);
    const rim = smoothstep(0.35, 0.8, n).mul(float(1).sub(smoothstep(0.7, 1, n)));
    const base = mix(vec3(0.045, 0.05, 0.07), vec3(0.11, 0.12, 0.15), rim).mul(dark);
    const rgb = base.add(vec3(0.5, 0.56, 0.72).mul(lit).mul(rim.mul(0.8).add(0.2)));
    return vec4(lib.frost(rgb, u.frost).mul(u.fade), clamp(body.mul(up).mul(cover).mul(0.94), 0, 1));
  })();
  const mesh = new T.Mesh(new T.SphereGeometry(radius, 32, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 12;
  mesh.layers.set(backLayer);
  return { mesh, uniforms: { cover, lit, dark } };
}

/** A lightning fork: strips from one end of a segment to the other, turned toward the camera about their axis. */
export function forkMesh(ctx, segments) {
  const { T, S, lib, u } = ctx;
  const {
    float, vec4, vec3, normalize, cross, positionGeometry, instanceIndex, cameraPosition, uniform, mix, smoothstep, uv,
    abs,
  } = S;
  const points = lib.table(segments * 8);
  const level = uniform(0);
  const material = new T.MeshBasicNodeMaterial();
  const i = S.int(instanceIndex).mul(8);
  const a = vec3(points.read(i), points.read(i.add(1)), points.read(i.add(2)));
  const b = vec3(points.read(i.add(4)), points.read(i.add(5)), points.read(i.add(6)));
  const wa = points.read(i.add(3));
  const wb = points.read(i.add(7));
  const t = positionGeometry.y.add(0.5);
  const axis = b.sub(a);
  const along = a.add(axis.mul(t));
  const side = normalize(cross(axis, cameraPosition.sub(along)));
  const w = mix(wa, wb, t);
  material.positionNode = along.add(side.mul(positionGeometry.x.mul(w)));
  const across = float(1).sub(abs(uv().x.mul(2).sub(1)));
  const core = across.mul(across);
  const live = S.step(0.0001, w);
  material.colorNode = vec4(
    mix(vec3(0.55, 0.65, 1), vec3(1, 1, 1), smoothstep(0.3, 0.9, across)).mul(core).mul(level).mul(live).mul(2.4)
      .mul(u.fade),
    1,
  );
  material.transparent = true;
  material.depthWrite = false;
  material.blending = T.AdditiveBlending;
  material.side = T.DoubleSide;
  const mesh = new T.InstancedMesh(new T.PlaneGeometry(1, 1), material, segments);
  const identity = new T.Matrix4();
  for (let k = 0; k < segments; k++) mesh.setMatrixAt(k, identity);
  mesh.instanceMatrix.needsUpdate = true;
  mesh.frustumCulled = false;
  return { mesh, points, level };
}

/** A screen quad that adds white (lightning's light on the whole picture), brighter low on the screen: `screenUV` is y
 * down, 0 at the top and 1 at the bottom, so the weight rises with y. */
export function flashQuad(ctx) {
  const { T, S } = ctx;
  const {
    vec3, vec4, positionGeometry, uniform, screenUV, mix,
  } = S;
  const level = uniform(0);
  const material = new T.MeshBasicNodeMaterial();
  material.vertexNode = vec4(positionGeometry.xy, 0, 1);
  const low = mix(S.float(0.55), S.float(1), screenUV.y);
  material.colorNode = vec4(vec3(0.82, 0.88, 1).mul(level).mul(low).mul(0.7), 1);
  material.transparent = true;
  material.depthTest = false;
  material.depthWrite = false;
  material.blending = T.AdditiveBlending;
  const mesh = new T.Mesh(new T.PlaneGeometry(2, 2), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1000;
  return { mesh, level };
}

/** Noir's tone of the brightness `x`: a steep curve in the shadows, and the lights spread up to white, so that what is bright keeps its shading. */
export const noirTone = (S, x) => S.clamp(S.min(x.sub(0.4).mul(1.55).add(0.4), x.sub(1).mul(0.89).add(1)), 0, 1);

/** The colour noir leaves on its grey: the part of a pixel's colour (`chroma`, the colour less its brightness) that points
 * the way of the accent's. It fades as the hue turns away, so a surface with several colours shows no edge where one ends. */
export const noirTint = (S, chroma, accent) => {
  const size = S.length(accent);
  const way = accent.div(S.max(size, 1e-4));
  const along = S.dot(chroma, way);
  const share = along.div(S.max(S.length(chroma), 1e-4));
  return way.mul(S.max(along, 0).mul(S.smoothstep(0.2, 0.9, share)).mul(S.smoothstep(0.02, 0.08, size)).mul(1.2));
};

/** The black and white of noir, with the palette's accent as its one colour. */
export function noirHook(ctx, { amount, grain }) {
  const { S, u } = ctx;
  const {
    vec2, vec3, vec4, float, dot, mix, clamp, pow, max, screenCoordinate, floor, fract,
  } = S;
  const weights = vec3(...LUMA);
  const hash = (p) => fract(S.sin(dot(p, vec2(12.9898, 78.233))).mul(43758.5453));
  return (colour, full) => {
    const seen = colour.rgb;
    const luma = dot(seen, weights);
    const accent = pow(max(u.colA, vec3(0)), vec3(1 / 2.2));
    const aChroma = accent.sub(dot(accent, weights));
    const pChroma = seen.sub(luma);
    const hard = noirTone(S, luma);
    const speck = hash(screenCoordinate.xy.add(floor(u.time.mul(24)).mul(vec2(17, 5)))).sub(0.5);
    const grey = clamp(hard.add(speck.mul(0.1).mul(grain).mul(float(1).sub(hard.sub(0.5).abs().mul(1.4)))), 0, 1);
    const noir = clamp(vec3(grey).add(noirTint(S, pChroma, aChroma)), 0, 1);
    const shown = mix(seen, noir, amount);
    return vec4(mix(shown, seen, clamp(full, 0, 1)), 1);
  };
}

/** One post hook for a world's hook and an atmosphere's: the world's picture first, the atmosphere's on its colour. */
export function composeHook(S, world, atmo, identity) {
  const { screenUV, vec4 } = S;
  return (tex, full) => {
    const base = world === identity ? vec4(tex.sample(screenUV).level(0).rgb, 1) : world(tex, full);
    // 0.44.0 2.3 hook (the atmosphere's hook may read the picture about a pixel, only when it is the one shown:
    // a world's own hook moves or wobbles it, and then the atmosphere's hook is handed null and works from the colour)
    return atmo(base, full, world === identity ? tex : null);
  };
}
