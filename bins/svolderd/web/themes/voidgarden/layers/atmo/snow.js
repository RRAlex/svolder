/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The snow atmosphere: slow flakes falling through thick fog, the land gone white, the sun a pale disc in the haze.
// The flakes are one instanced draw (tsl/atmo/fall.js `flakeMesh`: round soft discs in a box that wraps round the
// camera, swaying as they fall); the rest is the light: the sky written into a pale overcast haze, the albedo scaled up
// and its hue taken to a cold white so the land reads as snow, the fog thick and cold, the sun kept as a pale disc with
// a wide glow. The flakes fall at the Motion level (Still holds them in the air). No part of it waits for the world
// effects, so a phone reaches it whole.
//
//   createSnow()             the module `{ name, build(ctx, seed), update(ctx, frame, k), dispose(ctx), extras }`
//   SNOW                     the numbers: counts, the box, the grading rows
//   gradeSnow(env, k)        write the sky's and the land's light for the roll-in `k` over what the sky wrote this frame

import { flakeMesh } from '../../tsl/atmo/fall.js';
import {
  countOf, fogTo, gradeColours, luma, release, seedNumber, windOf,
} from './drift.js';

export const SNOW = Object.freeze({
  count: [3200, 2000],
  box: Object.freeze({ radius: 24, height: 20 }),
  fall: 1.5,
  size: [0.05, 0.17],
  /** Sky and light: `[name, tint, amount, boost, floor]`, the tint taken at the colour's own brightness times the boost
   * and at least the floor (a night is lifted to a pale haze); the cold is in the sky and the fog, the land's tints are
   * near neutral (they multiply, so a cold tint on each would read blue). */
  rows: Object.freeze([
    ['horC', [0.8, 0.83, 0.88], 0.9, 1.1, 0.55],
    ['midC', [0.68, 0.72, 0.8], 0.9, 1.1, 0.48],
    ['zenC', [0.55, 0.6, 0.7], 0.9, 1.05, 0.4],
    ['skyB', [0.74, 0.78, 0.84], 0.9, 1.05, 0.5],
    ['sunC', [1, 0.96, 0.88], 0.55, 1, 0],
    ['ambC', [0.95, 0.97, 1], 0.9, 2.4, 0.4],
    ['lightC', [0.97, 0.98, 1], 0.6, 1.2, 0.35],
    ['light2C', [0.97, 0.98, 1], 0.6, 1.2, 0.3],
    ['albT', [1, 1, 1.02], 0.9, 1, 0],
    ['grassC', [1, 1, 1.02], 0.9, 1.1, 0.3],
    ['folC', [1, 1, 1.02], 0.7, 1, 0.2],
  ]),
  /** How much the albedo is scaled up (the land's dark rock and grass read as snow) at full roll-in. */
  albedo: 6,
});

/** The fog's tint, at unit brightness (the sky takes the fog's colour at the sky's own brightness). */
const FOG = Object.freeze([0.96, 1.005, 1.07]);

export function gradeSnow(env, k) {
  gradeColours(env, SNOW.rows, k);
  env.albT.value.multiplyScalar(1 + SNOW.albedo * k);
  env.cloud.value = Math.max(env.cloud.value, 0.3 * k);
  env.stars.value *= 1 - k;
  env.sunI.value *= 1 - 0.2 * k;
  env.glowI.value *= 1 + 0.55 * k;
  env.fogD.value *= 1 + 2.2 * k;
  env.mist.value = Math.max(env.mist.value, 0.5 * k);
  fogTo(env, FOG, k);
  env.fogK.value = Math.max(env.fogK.value, 0.55 * k);
  env.exposure.value *= 1 + 0.25 * k;
}

export function createSnow() {
  let parts = null;
  return {
    name: 'snow',
    extras: false,

    build(ctx, seed) {
      const { atmo } = ctx;
      const flakes = flakeMesh(ctx, {
        count: countOf(ctx, SNOW.count[0], SNOW.count[1]),
        ...SNOW.box,
        fall: SNOW.fall,
        size: SNOW.size,
        wind: windOf('snow', seed, 0.9, 0.35),
        sway: 0.7,
        seed: seedNumber('snow', seed),
      });
      atmo.root.add(flakes.mesh);
      parts = { flakes };
    },

    update(ctx, frame, k) {
      if (!parts) return;
      const { env, atmo } = ctx;
      if (env) {
        gradeSnow(env, k);
        parts.flakes.bright.value = 0.55 + 0.6 * Math.min(1, luma(env.horC.value) * 1.3);
      }
      parts.flakes.amount.value = k;
      atmo.k = k;
    },

    dispose(ctx) {
      if (!parts) return;
      release(ctx.atmo, [parts.flakes.mesh]);
      parts = null;
    },
  };
}
