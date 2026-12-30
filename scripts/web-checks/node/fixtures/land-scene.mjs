/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// A drawn land (themes/voidgarden/proto/) flown and drawn in plain node: the real sky, terrain mirror, world runtime, flight
// rig and land modules, on the stage and to the track of flown-scene.mjs.
//
//   sceneOf(word, seed, { palette, sky, program })   -> `{ ctx, worlds, rig, frame, build(seed), fly(seconds, options), draw(width, height), T, S }`

import { flierOf, loudAt, painterOf, stageOf, trackAt } from './flown-scene.mjs';

const VOICE = Object.freeze({ step: 0.31, narrow: 14, tall: 0.75 });

function musicAt(t, dt) {
  const track = trackAt(t, dt);
  if (track.halves) track.events.push({ type: 'hat', amp: 0.7 });
  const left = new Float32Array(240);
  const right = new Float32Array(240);
  for (let i = 0; i < 240; i++) {
    const v = loudAt(track, i / 239, i, VOICE);
    left[i] = Math.min(1, v);
    right[i] = Math.min(1, v * 0.92);
  }
  return { ...track, left, right, bins: Float32Array.from({ length: 64 }, (_, i) => Math.max(...left.slice(Math.min(239, i * 4), Math.min(239, i * 4) + 4))) };
}

export async function sceneOf(word, seed, { palette = null, sky = null, program = null } = {}) {
  const { load, T, S, lib, ctx, worlds: createWorlds, createRig, hexesOf } = await stageOf(`?vg-debug=land:${word}`);
  const { skyLayer } = await load('layers/sky.js');
  const { createTerrain, terrainNodes } = await load('layers/land.js');
  const skyL = skyLayer(ctx);
  ctx.scene.add(skyL.object);
  let terrain = createTerrain(seed);
  const seam = {
    height: (x, z, oct) => terrain.height(x, z, oct), rankHeight: (x, z, oct) => terrain.height(x, z, oct), riverX: (z) => terrain.riverX(z),
    ground: { flightX: (z) => terrain.groundX(z), flightY: () => 0, groundY: (z) => terrain.groundY(z) },
  };
  ctx.terrain = seam;
  const nodes = terrainNodes(ctx);
  ctx.land = {
    nodes, get mirror() { return terrain; }, applyWorld() {}, releaseWorld() {},
    sync() { nodes.W.riv.value.set(...terrain.params.riv); nodes.W.ter.value.set(...terrain.params.ter); nodes.W.ter2.value.set(...terrain.params.ter2); },
  };
  const worlds = createWorlds();
  const scene = {
    T, S, ctx, lib, skyL, worlds, rig: null, t: 0, frame: null, force: null, hexes: palette ?? hexesOf(null, `seed ${seed}`),
    /** Build the world for `next`: the land the word asks for, or the place `kind`. */
    build(next, kind = 'ground') {
      terrain = createTerrain(next);
      worlds.select(kind);
      skyL.build(next);
      if (sky || program) ctx.holdSky(sky ?? 'dusk', program);
      worlds.build(next);
      scene.rig = createRig({ seed: next, force: scene.force });
      scene.t = 0;
      scene.seed = next;
      lib.setUniforms(ctx.u, { colRate: 1 }, scene.hexes, '');
    },
    draw: painterOf(ctx, () => 4),
  };
  // the hero where its layer puts it at rest
  const hero = (cam) => {
    const z = cam.z - 23;
    const x = (seam.flightX ?? seam.riverX)(z);
    return [x, Math.max(Math.max(seam.height(x, z), 0) + 4.1, cam.y * 0.35 + 4.1), z];
  };
  scene.fly = flierOf(scene, { seam, musicAt, hero, quiet: {}, live: (m) => ({ bins: m.bins, bands: m }), after: (frame) => skyL.update(frame) });
  scene.build(seed);
  return scene;
}
