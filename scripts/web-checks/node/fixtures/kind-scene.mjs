/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// A drawn kind of scene (themes/voidgarden/proto/kind-*.js) flown and drawn in plain node: the real light, world runtime, flight
// rig and kind, on the stage and to the track of flown-scene.mjs.
//
//   sceneOf(word, seed, { palette, sky, words })   -> `{ ctx, worlds, rig, frame, build(seed), fly(seconds, options), draw(width, height), T, S }`; `words` are more of the
//                                           address's debug words, as `,form:ruin@0` (they are read once a run)

import { flierOf, loudAt, painterOf, stageOf, trackAt } from './flown-scene.mjs';

const NOTHING = Object.freeze({ bass: 0, mid: 0, high: 0, l: 0, r: 0, width: 0, loud: 0, flux: 0, cent: 0, flat: 0 });
const NO_BINS = new Float32Array(64);
const VOICE = Object.freeze({ step: 1.31, narrow: 8, tall: 0.7 });

function musicAt(t, dt) {
  const track = trackAt(t, dt);
  return { ...track, bins: Float32Array.from({ length: 64 }, (_, i) => Math.min(1, loudAt(track, i / 63, i, VOICE))) };
}

export async function sceneOf(word, seed, { palette = null, sky = null, words = '' } = {}) {
  const { load, T, S, lib, ctx, worlds: createWorlds, createRig, hexesOf } = await stageOf(`?vg-debug=world:${word}${words}`);
  const { hostOf } = await load('proto/kinds.js');
  ctx.scene.background = new T.Color('#030406');
  const seam = {
    height: () => 0, rankHeight: () => 0, riverX: () => 0, ground: { flightX: () => 0, flightY: () => 0, groundY: () => 0 },
  };
  ctx.terrain = seam;
  const worlds = createWorlds();
  const scene = {
    T, S, ctx, lib, worlds, rig: null, t: 0, frame: null, force: null, hexes: palette ?? hexesOf(null, `seed ${seed}`),
    /** Build the world for `next`: the kind the word asks for, or the world or place `kind`. */
    build(next, kind = hostOf(word)) {
      worlds.select(kind);
      ctx.shading.reset(next);
      if (sky) ctx.holdSky(sky);
      worlds.build(next);
      scene.rig = createRig({ seed: next, force: scene.force });
      scene.t = 0;
      scene.seed = next;
      lib.setUniforms(ctx.u, { colRate: 1 }, scene.hexes, '');
    },
    draw: painterOf(ctx, (width) => Math.max(1, Math.round(width / 160))),
  };
  // the hero where its layer puts it in a tube
  const hero = (cam) => [seam.flightX(cam.z - 23), cam.anchorY - 1, cam.z - 23];
  scene.fly = flierOf(scene, { seam, musicAt, hero, quiet: NOTHING, live: (m, silent) => ({ bins: silent ? NO_BINS : m.bins }) });
  scene.build(seed);
  return scene;
}
