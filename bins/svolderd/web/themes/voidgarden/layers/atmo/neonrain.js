/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The neon rain night atmosphere: a night sky, rain in the lamps' colours falling through the view, lamps whose light
// is smeared down into the rain, and (with the world effects, `ctx.atmo.wfx`) the wet ground: a post hook of its own that mirrors
// the lamps and the sky in pools on the ground. The rain and the lamps are one instanced draw each; their three colours are of
// the scene's set (`ctx.lib.tones`; pink, cyan and violet on some visits), the visit's seed sets which of them leads and where the
// lamps stand. The body darkens the sky and leans it a third of the way to the lamps' colours each frame (`gradeNight`), so a
// phone with the effects shed still reads a rainy night. The pools' sheen pulses on the beat events (`frame.events`), never on a
// free clock: nothing pulses in silence, and nothing at Motion Still (the frame's level is 0), half as much
// in Calm. A hook that rolls into a visit at a section change is left out (a hook changed mid-visit would compile
// at once): a rolled neon rain is the body only.
//
//   createNeonRain()   the module `{ name, build(ctx, seed), update(ctx, frame, k), dispose(ctx), extras }`
//   sharesOf(seed)     the shares of the three lamp colours of a visit (sum 1), seeded
//   LAMPS              the lamps' colours, as `tones` asks for them
//   gradeNight(env, lamps, k, low)   the night's light over what the sky wrote this frame; `low` the least light at the horizon

import { hashStr, mulberry } from '../../rng.js';
import { RAIN_MAX, rainAmount } from '../atmosphere-kinds.js';
import { rainMesh } from '../../tsl/atmosphere.js';
import {
  lampMesh, neonTint, wetHook, wetParts,
} from '../../tsl/atmo/neonrain.js';
import {
  GRADE, airTo, hold, lean, lift, lowOf, release,
} from './drift.js';
import { frameLevel } from '../marks.js';

/** The three colours the lamps and the drops take: of the scene's set, or pink, cyan and pale violet. */
export const LAMPS = Object.freeze({
  natural: Object.freeze({ main: [0.66, 0.24, 0], second: [0.8, 0.14, 215], accent: [0.72, 0.13, 292], dark: [0.15, 0.06, 285] }),
  share: 0.25,
  levels: Object.freeze({ main: [0.68, 0.22], second: [0.66, 0.2], accent: [0.84, 0.15], dark: [0.15, 0.06] }),
  vivid: 0.75,
});

/** The night over the light the sky wrote this frame, for the roll-in `k`: darker, the scene's own hues a third of the way to the
 * lamps' (`{ main, second, accent, dark }`), one where the street is lit and another overhead; the lamps' light keeps the land's
 * shape in the dark, and what is left of the moon rakes over it. */
export function gradeNight(env, lamps, k, low = 0.08) {
  const a = GRADE * k;
  lean(env.horC.value, lamps.main, a, 1 - 0.3 * k);
  lean(env.midC.value, lamps.second, a, 1 - 0.5 * k);
  lean(env.zenC.value, lamps.dark, a, 1 - 0.55 * k);
  lean(env.skyB.value, lamps.second, a, 1 - 0.35 * k);
  lean(env.ambC.value, lamps.second, a, 1 - 0.3 * k);
  lean(env.sunC.value, lamps.accent, a);
  hold(env.horC.value, 0.24, k);
  hold(env.midC.value, 0.1, k);
  hold(env.zenC.value, 0.04, k);
  hold(env.skyB.value, 0.15, k);
  hold(env.ambC.value, 0.12, k);
  lift(env.horC.value, lamps.main, low * k);
  lift(env.ambC.value, lamps.second, 0.035 * k);
  env.albT.value.multiplyScalar(1 - 0.2 * k);
  airTo(env, lamps.second, lamps.main, lamps.accent, k);
  env.fogK.value = Math.max(env.fogK.value, 0.5 * k);
  env.midK.value += (0.42 - env.midK.value) * k;
  env.cloud.value = Math.max(env.cloud.value, 0.3 * k);
  env.stars.value = Math.max(env.stars.value, 0.5 * k);
  env.sunI.value += (Math.min(0.6 + 0.55 * env.rake.value, Math.max(0.45, env.sunI.value * (0.55 + 0.35 * env.rake.value))) - env.sunI.value) * k;
  env.glowI.value *= 1 - 0.4 * k;
  env.fogD.value *= 1 + 0.4 * k;
}

/** The shares of the three neon colours for a visit: each between 0.15 and 0.6 before the sum is taken to 1. */
export function sharesOf(seed) {
  const rng = mulberry(hashStr(`neon:shares:${seed}`));
  const a = 0.15 + rng() * 0.45;
  const b = 0.15 + rng() * 0.45;
  const c = 0.1 + rng() * 0.3;
  const sum = a + b + c;
  return [a / sum, b / sum, c / sum];
}

/** The seed's own offset for the particles' hashes (a number a graph adds to its instance hashes). */
const seedKOf = (seed) => (hashStr(`neon:k:${seed}`) % 9973) / 7.3;

/** The visit's own colours, which `set(key, spec)` makes, and how low its light is, for the atmosphere on show and for the sight of it out of the passage before (./ahead.js). */
export const nightOf = (set, seed) => ({ tones: set(`neon:${seed}`, LAMPS), low: lowOf('neonrain', seed, 0.04, 0.12) });

export function createNeonRain() {
  let parts = null;
  return {
    name: 'neonrain',
    extras: true,

    build(ctx, seed) {
      const { atmo } = ctx;
      const web = ctx.gpu?.tier === 'webgl2';
      const seedK = seedKOf(seed);
      const shares = sharesOf(seed);
      const { tones, low } = nightOf(ctx.lib.tones, seed);
      const colours = [tones.main, tones.second, tones.accent];
      const mix = ctx.S.uniform(new ctx.T.Vector3(shares[0], shares[1], shares[2]));
      const rain = rainMesh(ctx, {
        count: web ? 650 : 980, fullAt: RAIN_MAX, seedK, speed: 26, slant: 0.1, length: 1.3, width: 0.018, tintOf: (h) => neonTint(ctx.S, h, mix, colours),
      });
      const lamps = lampMesh(ctx, { count: web ? 36 : 56, seedK, shares: mix, colours });
      lamps.mesh.material.addEventListener?.('dispose', tones.drop);
      rain.mesh.name = 'atmo:neonrain:rain';
      lamps.mesh.name = 'atmo:neonrain:lamps';
      rain.mesh.material.name = rain.mesh.name;
      lamps.mesh.material.name = lamps.mesh.name;
      atmo.root.add(lamps.mesh, rain.mesh);
      parts = {
        rain, lamps, pulse: 0, settled: false, low, colours: { main: tones.main.value, second: tones.second.value, accent: tones.accent.value, dark: tones.dark.value },
      };
      if (atmo.wfx && !atmo.rolled) {
        const made = atmo.hook('neonrain', () => {
          const hookParts = wetParts(ctx);
          return { hook: wetHook(ctx, hookParts), parts: hookParts };
        });
        atmo.post = made.hook;
      }
    },

    update(ctx, frame, k) {
      if (!parts) return;
      const { env, atmo } = ctx;
      const level = frameLevel(frame);
      const events = frame.events;
      parts.pulse *= Math.exp(-(frame.dt ?? 0) * 3.5);
      if (events) {
        for (let i = 0; i < events.length; i++) if (events[i].type === 'beat') parts.pulse = Math.min(1, level);
      }
      const loud = frame.u?.loud ?? 0;
      parts.rain.amount.value = rainAmount(k, loud);
      parts.lamps.amount.value = k;
      // the lamps stand on the ground the land shows under the camera (a world's squashed land included; eased: a number, no allocation)
      const land = ctx.land?.mirror ?? ctx.terrain;
      const under = land?.height?.(frame.cam.x, frame.cam.z);
      const ground = Number.isFinite(under) ? under : frame.cam.y - 8;
      parts.lamps.ground.value += (ground - parts.lamps.ground.value) * (parts.settled ? 0.1 : 1);
      parts.settled = true;
      const made = atmo.hooked('neonrain');
      if (made) {
        made.parts.amount.value = k;
        made.parts.beat.value = parts.pulse;
        made.parts.gloss.value.copy(parts.colours.second).multiplyScalar(0.16);
        made.parts.lights[0].value.copy(parts.colours.main);
        made.parts.lights[1].value.copy(parts.colours.second);
        made.parts.lights[2].value.copy(parts.colours.accent);
        made.parts.aim(frame.cam, parts.lamps.ground.value);
      }
      if (env) {
        gradeNight(env, parts.colours, k, parts.low);
      }
      if (ctx.u?.dim) ctx.u.dim.value = Math.max(ctx.u.dim.value, 0.06 * k);
      atmo.k = k;
    },

    dispose(ctx) {
      if (!parts) return;
      const { atmo } = ctx;
      release(atmo, [parts.rain.mesh, parts.lamps.mesh]);
      if (atmo.post === atmo.hooked('neonrain')?.hook) atmo.post = atmo.identity;
      parts = null;
    },
  };
}
