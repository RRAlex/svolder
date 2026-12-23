/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The ash atmosphere: snow's grey cousin. Dark flecks of ash fall through a brown-grey haze, the land is greyed, and
// embers drift up through the fall. The ash is one instanced draw of torn, turning flecks (tsl/atmo/fall.js
// `flakeMesh`), the embers a second (`emberMesh`, added on the picture, flickering). With the world effects
// (`ctx.atmo.wfx`) each ember has a wide soft glow; without them it is a small hard dot, so a phone still reaches ash
// with its embers. Both move at the Motion level.
//
//   createAsh()              the module `{ name, build(ctx, seed), update(ctx, frame, k), dispose(ctx), extras }`
//   ASH                      the numbers: counts, the boxes, the two grading looks (`looks.light`, `looks.dim`)
//   pickAshLook(seed)        'light' | 'dim': a visit's look, half and half, pure of the seed; the word `ash:light` or `ash:dim`
//                            (or `ctx.atmo.ashLook`, which a check sets) forces one; `ctx.atmo.look` says which is on
//   gradeAsh(env, k, look)   write the sky's and the land's light for the roll-in `k` over what the sky wrote this frame

import { ASKED } from '../../debug.js';
import { hashStr, mulberry } from '../../rng.js';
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
  /** The two grading looks, each `{ rows, albedo }`. `rows` are `[name, tint, amount, boost, floor]` as snow's. LIGHT: a light milky grey
   * with the hills near white (the floors about 0.6 of snow's, the albedo scaled up 4 times). DIM: a dusk grey a step under snow (the
   * floors about a third of LIGHT's, the albedo scaled up 1.8 times), the embers standing out. */
  looks: Object.freeze({
    light: Object.freeze({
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
      albedo: 3,
    }),
    dim: Object.freeze({
      rows: Object.freeze([
        ['horC', [0.88, 0.82, 0.76], 0.9, 1.1, 0.12],
        ['midC', [0.78, 0.73, 0.69], 0.9, 1.05, 0.112],
        ['zenC', [0.62, 0.59, 0.57], 0.9, 1, 0.087],
        ['skyB', [0.8, 0.75, 0.7], 0.9, 1.05, 0.106],
        ['sunC', [1, 0.82, 0.62], 0.5, 1, 0],
        ['ambC', [0.95, 0.9, 0.85], 0.9, 1.6, 0.105],
        ['lightC', [0.95, 0.9, 0.84], 0.6, 1.1, 0.088],
        ['light2C', [0.92, 0.88, 0.84], 0.6, 1.1, 0.08],
        ['albT', [1, 0.98, 0.96], 0.9, 1, 0],
        ['grassC', [0.98, 0.96, 0.94], 0.95, 1, 0.07],
        ['folC', [0.98, 0.96, 0.94], 0.9, 1, 0.053],
        ['wsC', [0.9, 0.88, 0.86], 0.35, 1, 0],
        ['wdC', [0.9, 0.88, 0.86], 0.35, 1, 0],
      ]),
      albedo: 0.8,
    }),
  }),
});

/** The share of ash visits that take the LIGHT look. */
export const LIGHT_SHARE = 0.5;

/** The look of the visit `seed`: `'light'` or `'dim'`, a pure function of the seed (the same track always gets the same ash). */
export function pickAshLook(seed) {
  return mulberry(hashStr(`ash:${seed}`))() < LIGHT_SHARE ? 'light' : 'dim';
}

/** The fog's tint, at unit brightness. */
const FOG = Object.freeze([1.045, 0.993, 0.94]);

export function gradeAsh(env, k, look = 'dim') {
  const { rows, albedo } = ASH.looks[look] ?? ASH.looks.dim;
  gradeColours(env, rows, k);
  env.albT.value.multiplyScalar(1 + albedo * k);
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
  let look = 'dim';
  return {
    name: 'ash',
    extras: true,

    build(ctx, seed) {
      const { atmo } = ctx;
      look = atmo.ashLook ?? ASKED?.ash ?? pickAshLook(seed);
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
        gradeAsh(env, k, look);
        parts.flecks.bright.value = 0.6 + 0.8 * Math.min(1, luma(env.horC.value) * 1.3);
      }
      parts.flecks.amount.value = k;
      parts.embers.amount.value = k;
      atmo.k = k;
      atmo.look = look;
    },

    dispose(ctx) {
      if (!parts) return;
      ctx.atmo.look = null;
      release(ctx.atmo, [parts.flecks.mesh, parts.embers.mesh]);
      parts = null;
    },
  };
}
