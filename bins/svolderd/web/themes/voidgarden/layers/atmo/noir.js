/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The noir atmosphere: black and white that keeps only the palette's accent colour, hard shadows and grain. The body
// takes the colour out of the sky's and the land's light each frame (the lights are written grey, the palette's second
// colour grey, the accent `u.colA` left alone), so a phone with the world effects off still reads black and white. With
// the effects on (`ctx.atmo.wfx`) a post hook of its own (tsl/atmosphere.js `noirHook`, one more pass that exists only
// while noir shows) takes the colour out of everything that is left and keeps the pixels near the accent's hue, crushes
// the shadows and adds grain. A noir that rolls into a visit at a section change has the body only (a hook changed
// mid-visit would compile at once).
//
//   createNoir()    the module `{ name, build(ctx, seed), update(ctx, frame, k), dispose(ctx), extras }`
//   LIGHTS          the names of the sky's colours (`ctx.env`) written grey

import { noirHook } from '../../tsl/atmosphere.js';

export const LIGHTS = Object.freeze([
  'sunC', 'horC', 'midC', 'zenC', 'skyB', 'ambC', 'lightC', 'light2C', 'albT', 'grassC', 'folC', 'wsC', 'wdC',
]);

/** A colour taken `k` of the way to its own grey, its blacks pulled down by `deep`. */
function grey(c, k, deep) {
  const l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  const g = l * (1 - deep);
  c.r += (g - c.r) * k;
  c.g += (g - c.g) * k;
  c.b += (g - c.b) * k;
}

export function createNoir() {
  let on = false;
  return {
    name: 'noir',
    extras: true,

    build(ctx) {
      const { atmo } = ctx;
      on = true;
      if (atmo.wfx && !atmo.rolled) {
        const made = atmo.hook('noir', () => {
          const parts = { amount: ctx.S.uniform(1), grain: ctx.S.uniform(1) };
          return { hook: noirHook(ctx, parts), parts };
        });
        atmo.post = made.hook;
      }
    },

    update(ctx, frame, k) {
      if (!on) return;
      const { env, u, atmo } = ctx;
      const made = atmo.hooked('noir');
      if (made) {
        made.parts.amount.value = k;
        made.parts.grain.value = atmo.wfx ? 1 : 0;
      }
      if (env) {
        for (let i = 0; i < LIGHTS.length; i++) grey(env[LIGHTS[i]].value, k, 0.08 * k);
        env.ambC.value.multiplyScalar(1 - 0.35 * k);
        env.exposure.value *= 1 - 0.08 * k;
      }
      if (u) grey(u.colB.value, k, 0);
      atmo.k = k;
    },

    dispose(ctx) {
      on = false;
      if (ctx.atmo.post === ctx.atmo.hooked('noir')?.hook) ctx.atmo.post = ctx.atmo.identity;
    },
  };
}
