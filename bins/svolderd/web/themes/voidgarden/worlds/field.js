/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// A field of sprites that wraps round the camera, for the worlds that float in it (the space's stars and dust, the
// sky's puffs of cloud). Each instance has a fixed place in a box (a hash of its index and the field's seed);
// the box wraps round the camera, so the field streams past as the camera flies, never ends, and costs the same
// count of sprites wherever it is. The depth parallax is the camera moving through boxes of different sizes: a
// near field streams past in seconds, a far one hardly moves. An instance fades toward the box's walls, so the
// wrap never pops. Nothing is stored: the position is computed in the vertex stage, nothing per frame allocates.
//
//   wrapAt(h, cam, box)       the instance's coordinate (-box/2 to box/2) along one axis: its hash `h` (0 to 1) and
//                             the camera's `cam` on that axis (the TSL does the same sum)
//   edgeFade(r, half)         the fade of a coordinate `r` in a box of half-width `half`: 1 over the middle,
//                             0 at the wall
//   createField(ctx, options) -> `{ object, seed(v), dispose() }` a Sprite object (`count` instances):
//                             `count`, `box` `[x, y, z]`, `salt`, `mode` 'px' (point size in pixels) or 'world'
//                             (billboard in units), `size` `[min, max]`, `wrapY` (false: y is a band `yBand` `[a, b]`
//                             of world heights), `colour(h)` a node of a hash, `alpha`, `twinkle` (0 to 1: how far
//                             the brightness swings), `near` `[a, b]` (world units: faded to nothing nearer
//                             than `a`, whole from `b`), `additive`
//   addBody(ctx, object), removeBody(ctx, object)
//                             put a world's object in the scene's backdrop (drawn with the land at the budget's
//                             share of the resolution), and take it out

import { BACK_LAYER } from '../tsl/post.js';

const clamp = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

export const wrapAt = (h, cam, box) => {
  const f = h - cam / box;
  return (f - Math.floor(f) - 0.5) * box;
};

export const edgeFade = (r, half) => {
  const x = clamp((1 - Math.abs(r) / half) / 0.2);
  return x * x * (3 - 2 * x);
};

export function addBody(ctx, object) {
  object.traverse((o) => {
    o.layers.set(BACK_LAYER);
    o.frustumCulled = false;
  });
  ctx.scene.add(object);
}

export function removeBody(ctx, object) {
  ctx.scene.remove(object);
  object.traverse((o) => {
    o.geometry?.dispose();
    o.material?.dispose();
  });
}

export function createField(ctx, {
  count, box, salt = 0, mode = 'px', size, wrapY = true, yBand = [0, 0], colour, alpha = 1, twinkle = 0,
  near = null, additive = true,
}) {
  const { T, S, lib, u } = ctx;
  const {
    float, vec2, vec3, vec4, fract, sin, mix, max, abs, smoothstep, length, cameraPosition, instanceIndex,
  } = S;
  const seedU = S.uniform(0);
  const i = float(instanceIndex);
  const hash = (k) => lib.h11(i.add(seedU.mul(37.1)).add(k * 101.3 + salt * 17.7));
  const [bx, by, bz] = box;
  const rx = fract(hash(0).sub(cameraPosition.x.div(bx))).sub(0.5).mul(bx);
  const rz = fract(hash(2).sub(cameraPosition.z.div(bz))).sub(0.5).mul(bz);
  const ry = wrapY
    ? fract(hash(1).sub(cameraPosition.y.div(by))).sub(0.5).mul(by)
    : hash(1).mul(yBand[1] - yBand[0]).add(yBand[0]).sub(cameraPosition.y);
  let edge = max(abs(rx).div(bx * 0.5), abs(rz).div(bz * 0.5));
  if (wrapY) edge = max(edge, abs(ry).div(by * 0.5));
  const fade = smoothstep(0, 0.2, float(1).sub(edge));
  const rel = vec3(rx, ry, rz);
  const grain = hash(3);
  const dim = grain.mul(grain).mul(0.85).add(0.15);
  const tw = mix(float(1), sin(u.time.mul(hash(5).mul(2).add(1)).add(hash(5).mul(60))).mul(0.3).add(0.7), twinkle);
  let opacity = fade.mul(dim).mul(tw).mul(alpha);
  if (near) opacity = opacity.mul(smoothstep(near[0], near[1], length(rel)));
  const pitch = hash(4);
  const width = hash(6).mul(hash(6)).mul(size[1] - size[0]).add(size[0]);
  const material = mode === 'px' ? new T.PointsNodeMaterial() : new T.SpriteNodeMaterial();
  material.positionNode = cameraPosition.add(rel);
  if (mode === 'px') {
    material.sizeNode = width;
    material.sizeAttenuation = false;
  } else {
    material.scaleNode = vec2(width);
  }
  material.colorNode = vec4(colour(pitch), 1);
  material.opacityNode = opacity.mul(lib.spr());
  material.transparent = true;
  material.depthWrite = false;
  material.blending = additive ? T.AdditiveBlending : T.NormalBlending;
  const object = new T.Sprite(material);
  object.count = count;
  object.frustumCulled = false;
  return {
    object,
    /** The field's own seed: a value that moves every instance. */
    seed(v) { seedU.value = v; },
    dispose() {
      material.dispose();
    },
  };
}
