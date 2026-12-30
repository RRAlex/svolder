/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The sandstorm atmosphere: dust blowing sideways through the scene's own light. The dust takes three colours of the scene's
// set (`ctx.lib.tones`; sand's own on some visits): one where the sun shines through it, one for the dust in the middle
// distance and a deep one in the shade, so the land goes from its own colours near the camera through the dust to a dark
// outline before the sky. The storm thins and thickens over half a minute (`gustAt`), banks of dust travel over the land
// with the wind (the sky's height mist, taller and faster), and the picture opens between them. The scene's light goes at most
// a third of the way to the dust's colours (`GRADE`); the sun stays, and the shaded sides are darkened so the land keeps its
// shape. The dust is one instanced draw of streaks stretched along the wind as it lies on the screen (tsl/atmo/fall.js
// `dustMesh`). The dust and the light do not wait for the world effects, so a phone reaches them. With the effects on
// (`ctx.atmo.wfx`) a post hook of its own (tsl/atmo/fall.js `shimmerHook`, one more pass that exists only while the sandstorm
// shows) shimmers the lower part of the picture sideways, as heat does; it reads the picture's texture and does nothing where a
// world's own hook has taken it. A sandstorm that rolls into a visit at a section change has the body only (a hook changed
// mid-visit would compile at once). In a city visit (`ctx.city`) the shimmer is a quarter. The dust blows at the Motion level.
//
//   createSandstorm()        the module `{ name, build(ctx, seed), update(ctx, frame, k), dispose(ctx), extras }`
//   SAND                     the numbers: counts, the box, the wind, the dust's colours as `tones` asks for them
//   gradeSand(env, dust, k, gust, low)
//                            write the sky's and the land's light for the roll-in `k` and the storm's thickness `gust` (0 to 1) over
//                            what the sky wrote this frame; `dust` the three colours `{ light, mid, shade }`, `low` the least
//                            light of the air over the horizon

import { dustMesh, shimmerHook } from '../../tsl/atmo/fall.js';
import {
  GRADE, airTo, countOf, gustAt, lean, lift, lowOf, release, seedNumber, windOf,
} from './drift.js';
import { luma } from '../../palette.js';

export const SAND = Object.freeze({
  count: [1800, 1100],
  box: Object.freeze({ radius: 26, height: 14 }),
  speed: 22,
  /** The dust in the middle distance (`main`), in the shade (`second`) and where the light comes through (`accent`): of the scene's
   * set, or rust, slate and rose. A gold goes to the light, never to the wide areas, where it is brown. */
  tones: Object.freeze({
    natural: Object.freeze({ main: [0.62, 0.13, 42], second: [0.42, 0.08, 262], accent: [0.86, 0.1, 28], dark: [0.17, 0.04, 280] }),
    share: 0.34,
    levels: Object.freeze({ main: [0.62, 0.15], second: [0.42, 0.11], accent: [0.86, 0.12], dark: [0.17, 0.05] }),
    vivid: 0.55,
    dim: true,
  }),
  /** How much of the fog's colour is the dust's, and how much thicker the fog is, thin and thick. */
  fog: 0.72,
  thick: Object.freeze([1, 3.6]),
  /** The height of the banks of dust, and how much of the mist they are. */
  bank: Object.freeze({ height: 8, mist: 0.62, speed: 0.11 }),
  /** The share of the heat shimmer kept in a city visit. */
  cityShimmer: 0.25,
});

export function gradeSand(env, dust, k, gust = 0.5, low = 0.1) {
  const a = GRADE * k;
  lean(env.horC.value, dust.light, a, 1 - 0.1 * k);
  lean(env.midC.value, dust.mid, a, 1 - 0.15 * k);
  lean(env.zenC.value, dust.shade, a, 1);
  lean(env.skyB.value, dust.shade, a, 1 - 0.25 * k);
  // dust holds the light: at night too the air toward the horizon glows
  lift(env.horC.value, dust.light, low * (0.7 + 0.6 * gust) * k);
  lift(env.midC.value, dust.mid, low * 0.35 * k);
  lean(env.sunC.value, dust.light, a);
  // the shaded sides are the shade's: darker than in clear air, so the lit ones stand out
  lean(env.ambC.value, dust.shade, a, 1 - 0.25 * k);
  for (const name of ['albT', 'grassC', 'folC']) lean(env[name].value, dust.mid, a, 1 + 0.25 * k);
  airTo(env, dust.shade, dust.light, dust.mid, k);
  env.fogK.value = Math.max(env.fogK.value, SAND.fog * k);
  env.midK.value += (0.5 - env.midK.value) * k;
  env.cloud.value *= 1 - 0.6 * k;
  env.stars.value *= 1 - k;
  env.sunI.value = Math.max(env.sunI.value, 0.75 * k);
  env.glowI.value *= 1 - 0.35 * k;
  env.fogD.value *= 1 + (SAND.thick[0] + (SAND.thick[1] - SAND.thick[0]) * gust) * k;
  env.mist.value += (SAND.bank.mist * (0.5 + 0.5 * gust) - env.mist.value) * k;
  env.mistH.value += (SAND.bank.height - env.mistH.value) * k;
}

/** The visit's own colours, which `set(key, spec)` makes, and how low its light is, for the atmosphere on show and for the sight of it out of the passage before (./ahead.js). */
export const sandOf = (set, seed) => ({ tones: set(`sand:${seed}`, SAND.tones), low: lowOf('sandstorm', seed, 0.05, 0.17) });

export function createSandstorm() {
  let parts = null;
  return {
    name: 'sandstorm',
    extras: true,

    build(ctx, seed) {
      const { atmo } = ctx;
      const { tones, low } = sandOf(ctx.lib.tones, seed);
      const wind = windOf('sandstorm', seed, SAND.speed, 0.12);
      const dust = dustMesh(ctx, {
        count: countOf(ctx, SAND.count[0], SAND.count[1]),
        ...SAND.box,
        wind,
        tint: tones.accent,
        seed: seedNumber('sandstorm', seed),
      });
      dust.mesh.name = 'atmo:sandstorm:dust';
      dust.mesh.material.name = dust.mesh.name;
      dust.mesh.material.addEventListener?.('dispose', tones.drop);
      atmo.root.add(dust.mesh);
      parts = {
        dust, wind, seed, age: 0, low, colours: { light: tones.accent.value, mid: tones.main.value, shade: tones.second.value },
      };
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
      const gust = gustAt(frame.u?.time ?? 0, parts.seed);
      parts.age += frame.dt ?? 0;
      if (env) {
        gradeSand(env, parts.colours, k, gust, parts.low);
        const run = SAND.bank.speed * parts.age / SAND.speed;
        env.mistAt.value.x -= parts.wind[0] * run;
        env.mistAt.value.y -= parts.wind[1] * run;
        const speed = Math.hypot(parts.wind[0], parts.wind[1]) || 1;
        env.lay.value.set(0, k, parts.wind[0] / speed, parts.wind[1] / speed);
        parts.dust.bright.value = 0.8 + 0.8 * Math.min(1, luma(env.horC.value) * 1.6);
      }
      parts.dust.amount.value = k * (0.5 + 0.5 * gust);
      const made = atmo.hooked('sandstorm');
      // in a city the towers' straight walls would bend into waves: the heat only trembles there
      if (made) made.parts.amount.value = k * (ctx.city === true ? SAND.cityShimmer : 1);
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
