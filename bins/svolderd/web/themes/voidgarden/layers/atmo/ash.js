/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The ash atmosphere: snow's grey cousin. Dark flecks of ash fall through a brown-grey haze, the land is greyed, and
// embers drift up through the fall. The ash is one instanced draw of torn, turning flecks (tsl/atmo/fall.js
// `flakeMesh`), the embers a second (`emberMesh`, added on the picture, flickering). With the world effects
// (`ctx.atmo.wfx`) each ember has a wide soft glow; without them it is a small hard dot, so a phone still reaches ash
// with its embers. Both move at the Motion level.
//
//   createAsh()              the module `{ name, build(ctx, seed), update(ctx, frame, k), dispose(ctx), extras }`
//   ASH                      the numbers: counts, the boxes, the grading rows
//   gradeAsh(env, k)         write the sky's and the land's light for the roll-in `k` over what the sky wrote this frame

import { emberMesh, flakeMesh } from '../../tsl/atmo/fall.js';
import {
  countOf, fogTo, gradeColours, luma, release, seedNumber, windOf,
} from './drift.js';

export const ASH = Object.freeze({
  count: [1800, 1200],
  embers: [300, 160],
  box: Object.freeze({ radius: 22, height: 18 }),
  emberBox: Object.freeze({ radius: 15, height: 12 }),
  fall: 0.9,
  /** `[name, tint, amount, boost, floor]` as snow's: the floors are about 0.6 of snow's, so the picture goes to a mid grey. */
  rows: Object.freeze([
    ['horC', [0.88, 0.82, 0.76], 0.9, 1.1, 0.34],
    ['midC', [0.78, 0.73, 0.69], 0.9, 1.05, 0.28],
    ['zenC', [0.62, 0.59, 0.57], 0.9, 1, 0.22],
    ['skyB', [0.8, 0.75, 0.7], 0.9, 1.05, 0.3],
    ['sunC', [1, 0.82, 0.62], 0.5, 1, 0],
    ['ambC', [0.95, 0.9, 0.85], 0.9, 1.6, 0.24],
    ['lightC', [0.95, 0.9, 0.84], 0.6, 1.1, 0.2],
    ['light2C', [0.92, 0.88, 0.84], 0.6, 1.1, 0.18],
    ['albT', [1, 0.98, 0.96], 0.9, 1, 0],
    ['grassC', [0.98, 0.96, 0.94], 0.95, 1, 0.16],
    ['folC', [0.98, 0.96, 0.94], 0.9, 1, 0.12],
    ['wsC', [0.9, 0.88, 0.86], 0.35, 1, 0],
    ['wdC', [0.9, 0.88, 0.86], 0.35, 1, 0],
  ]),
  /** How much the albedo is scaled up at full roll-in (the grey ground reads as a covering of ash). */
  albedo: 3,
});

/** The fog's tint, at unit brightness. */
const FOG = Object.freeze([1.045, 0.993, 0.94]);

export function gradeAsh(env, k) {
  gradeColours(env, ASH.rows, k);
  env.albT.value.multiplyScalar(1 + ASH.albedo * k);
  env.cloud.value = Math.max(env.cloud.value, 0.5 * k);
  env.stars.value *= 1 - k;
  env.sunI.value *= 1 - 0.45 * k;
  env.glowI.value *= 1 + 0.2 * k;
  env.fogD.value *= 1 + 1.5 * k;
  env.mist.value = Math.max(env.mist.value, 0.4 * k);
  fogTo(env, FOG, k);
  env.fogK.value = Math.max(env.fogK.value, 0.55 * k);
}

export function createAsh() {
  let parts = null;
  return {
    name: 'ash',
    extras: true,

    build(ctx, seed) {
      const { atmo } = ctx;
      const wind = windOf('ash', seed, 0.5, 0.4);
      const flecks = flakeMesh(ctx, {
        count: countOf(ctx, ASH.count[0], ASH.count[1]),
        ...ASH.box,
        fall: ASH.fall,
        size: [0.04, 0.13],
        wind,
        sway: 0.5,
        tint: [0.3, 0.29, 0.28],
        ragged: true,
        alpha: 0.85,
        seed: seedNumber('ash', seed),
      });
      const embers = emberMesh(ctx, {
        count: countOf(ctx, ASH.embers[0], ASH.embers[1]),
        ...ASH.emberBox,
        wind: [wind[0] * 1.5, wind[1] * 1.5],
        size: [0.075, 0.18],
        glow: atmo.wfx === true,
        seed: seedNumber('embers', seed),
        salt: 5,
      });
      atmo.root.add(flecks.mesh, embers.mesh);
      parts = { flecks, embers };
    },

    update(ctx, frame, k) {
      if (!parts) return;
      const { env, atmo } = ctx;
      if (env) {
        gradeAsh(env, k);
        parts.flecks.bright.value = 0.6 + 0.8 * Math.min(1, luma(env.horC.value) * 1.3);
      }
      parts.flecks.amount.value = k;
      parts.embers.amount.value = k;
      atmo.k = k;
    },

    dispose(ctx) {
      if (!parts) return;
      release(ctx.atmo, [parts.flecks.mesh, parts.embers.mesh]);
      parts = null;
    },
  };
}
