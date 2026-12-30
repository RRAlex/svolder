/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// A few quads that face the camera, each with its own numbers: the black holes, the eclipses and the planets.
//
//   createQuads(ctx, name, order)  `{ material, object, rows, own, upload(n), dispose() }` for two of them: `rows`, the numbers of each by fours
//                          (`rows[0]`: the place and the width, world units), `own` the other three rows as the fragment's vec4s (`name` with B, C, D),
//                          `upload(n)` when `n` of them are to be drawn. Its colour, opacity and blending are the caller's
//   layOver(T, material)   premultiplied: the colour is added, what is behind is dimmed by the opacity

const QUADS = 2;

export function layOver(T, material) {
  material.blending = T.CustomBlending;
  material.blendSrc = T.OneFactor;
  material.blendDst = T.OneMinusSrcAlphaFactor;
  material.blendSrcAlpha = T.ZeroFactor;
  material.blendDstAlpha = T.OneFactor;
}

export function createQuads(ctx, name, order = 1) {
  const { T, S, lib } = ctx;
  const rows = Array.from({ length: 4 }, () => new Float32Array(QUADS * 4));
  const held = rows.map(() => lib.cpuBuffer(QUADS, 'vec4'));
  const material = new T.SpriteNodeMaterial();
  material.positionNode = held[0].element(S.instanceIndex).xyz;
  material.scaleNode = S.vec2(held[0].element(S.instanceIndex).w);
  material.transparent = true;
  material.depthWrite = false;
  const object = new T.Sprite(material);
  object.count = 0;
  object.frustumCulled = false;
  object.renderOrder = order;
  return {
    material,
    object,
    rows,
    own: ['B', 'C', 'D'].map((letter, i) => S.varying(held[i + 1].element(S.instanceIndex), `${name}${letter}`)),
    upload(n) {
      object.count = n;
      if (n > 0) for (let i = 0; i < 4; i++) lib.upload(held[i], rows[i]);
    },
    dispose() { material.dispose(); },
  };
}
