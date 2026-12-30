/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// `overLand(T, S, seed)`: what a world or its fill is built in, with the real three.js: the uniforms, the colours, the land's own nodes and its mirror, an
// atlas and an empty scene.
import { createTerrain, terrainNodes } from '../../../../bins/svolderd/web/themes/voidgarden/layers/land.js';

export function overLand(T, S, seed) {
  const ctx = { T, S, caps: { tier: 'webgl2' } };
  ctx.u = {};
  for (const k of ['bass', 'mid', 'high', 'frost', 'fade', 'time', 'loud', 'light']) ctx.u[k] = S.uniform(0);
  ctx.u.colA = S.uniform(new T.Color('#7fe0ff'));
  ctx.u.colB = S.uniform(new T.Color('#ff7a4d'));
  const tones = () => ({ main: S.uniform(new T.Color('#ff7a4d')), second: S.uniform(new T.Color('#7fe0ff')), accent: S.uniform(new T.Color('#ffe08a')), dark: S.uniform(new T.Color('#101428')), drop() {} });
  const lib = { frost: (c) => c, finish: (c) => c, tones, own: tones };
  ctx.land = { nodes: terrainNodes(Object.assign(ctx, { gpu: {}, lib: { ...lib, uniformBlock: () => ({}) } })), mirror: createTerrain(seed) };
  ctx.lib = lib;
  ctx.atlas = new T.DataTexture(new Uint8Array(4), 1, 1);
  ctx.scene = new T.Scene();
  return ctx;
}
