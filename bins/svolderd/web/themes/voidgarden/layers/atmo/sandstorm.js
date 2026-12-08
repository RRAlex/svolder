/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The sandstorm atmosphere: the whole picture gone warm orange, dust blowing sideways and a short sight. The dust is
// one instanced draw of streaks stretched along the wind as it lies on the screen (tsl/atmo/fall.js `dustMesh`); the
// light is the sky and the land graded to a warm dusty orange (a night lifted to it), the fog thick and orange so the far
// land is lost a short way off. The dust and the grading do not wait for the world effects, so a phone reaches them. With
// the effects on (`ctx.atmo.wfx`) a post hook of its own (tsl/atmo/fall.js `shimmerHook`, one more pass that exists only
// while the sandstorm shows) shimmers the lower part of the picture sideways, as heat does; it reads the picture's texture
// and does nothing where a world's own hook has taken it. A sandstorm that rolls into a visit at a section change has the
// body only (a hook changed mid-visit would compile at once). The dust blows at the Motion level.
//
//   createSandstorm()        the module `{ name, build(ctx, seed), update(ctx, frame, k), dispose(ctx), extras }`
//   SAND                     the numbers: counts, the box, the wind, the grading rows
//   gradeSand(env, k)        write the sky's and the land's light for the roll-in `k` over what the sky wrote this frame

import { dustMesh, shimmerHook } from '../../tsl/atmo/fall.js';
import {
  countOf, fogTo, gradeColours, luma, release, seedNumber, windOf,
} from './drift.js';

export const SAND = Object.freeze({
  count: [1800, 1100],
  box: Object.freeze({ radius: 26, height: 14 }),
  speed: 22,
  /** `[name, tint, amount, boost, floor]` as snow's: the floors lift a night to a warm dusty orange. */
  rows: Object.freeze([
    ['horC', [1, 0.58, 0.24], 0.95, 1.1, 0.5],
    ['midC', [0.96, 0.54, 0.22], 0.95, 1.1, 0.42],
    ['zenC', [0.85, 0.46, 0.2], 0.95, 1.2, 0.34],
    ['skyB', [0.96, 0.56, 0.24], 0.95, 1.1, 0.46],
    ['sunC', [1, 0.7, 0.36], 0.7, 1, 0],
    ['ambC', [1, 0.58, 0.28], 0.9, 1.8, 0.35],
    ['lightC', [1, 0.66, 0.34], 0.7, 1.1, 0.3],
    ['light2C', [0.96, 0.6, 0.3], 0.7, 1.1, 0.26],
    ['albT', [1.2, 0.95, 0.62], 0.85, 1, 0],
    ['grassC', [1.25, 0.92, 0.5], 0.85, 1.1, 0.26],
    ['folC', [1.2, 0.88, 0.5], 0.8, 1, 0.2],
  ]),
  /** How much the albedo is scaled up at full roll-in (the dark ground reads as sand). */
  albedo: 3,
});

/** The fog's tint, at unit brightness. */
const FOG = Object.freeze([1.41, 0.93, 0.48]);

export function gradeSand(env, k) {
  gradeColours(env, SAND.rows, k);
  env.albT.value.multiplyScalar(1 + SAND.albedo * k);
  env.cloud.value *= 1 - k;
  env.stars.value *= 1 - k;
  env.sunI.value *= 1 - 0.2 * k;
  env.glowI.value *= 1 + 0.3 * k;
  env.fogD.value *= 1 + 8 * k;
  env.mist.value = Math.max(env.mist.value, 0.35 * k);
  fogTo(env, FOG, k);
  env.fogK.value = Math.max(env.fogK.value, 0.8 * k);
  env.exposure.value *= 1 + 0.12 * k;
}

export function createSandstorm() {
  let parts = null;
  return {
    name: 'sandstorm',
    extras: true,

    build(ctx, seed) {
      const { atmo } = ctx;
      const dust = dustMesh(ctx, {
        count: countOf(ctx, SAND.count[0], SAND.count[1]),
        ...SAND.box,
        wind: windOf('sandstorm', seed, SAND.speed, 0.12),
        tint: [1, 0.6, 0.28],
        seed: seedNumber('sandstorm', seed),
      });
      dust.mesh.name = 'atmo:sandstorm:dust';
      dust.mesh.material.name = dust.mesh.name;
      atmo.root.add(dust.mesh);
      parts = { dust };
      if (atmo.wfx && !atmo.rolled) {
        const made = atmo.hook('sandstorm', () => {
          const hookParts = { amount: ctx.S.uniform(1) };
          return { hook: shimmerHook(ctx, hookParts), parts: hookParts };
        });
        atmo.post = made.hook;
      }
    },

    update(ctx, frame, k) {
      if (!parts) return;
      const { env, atmo } = ctx;
      if (env) {
        gradeSand(env, k);
        parts.dust.bright.value = 0.6 + 0.6 * Math.min(1, luma(env.horC.value) * 1.3);
      }
      parts.dust.amount.value = k;
      const made = atmo.hooked('sandstorm');
      if (made) made.parts.amount.value = k;
      atmo.k = k;
    },

    dispose(ctx) {
      if (!parts) return;
      if (ctx.atmo.post === ctx.atmo.hooked('sandstorm')?.hook) ctx.atmo.post = ctx.atmo.identity;
      release(ctx.atmo, [parts.dust.mesh]);
      parts = null;
    },
  };
}
