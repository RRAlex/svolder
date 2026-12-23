/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The neon rain night atmosphere: a night sky, rain in the neon colours falling through the view, neon lamps whose light
// is smeared down into the rain, and (with the world effects, `ctx.atmo.wfx`) the wet ground's gloss: a post hook of its
// own that grades the picture cool and dark and runs coloured sheen down the lower picture. The rain and the lamps are
// one instanced draw each; the visit's seed sets which neon colours dominate and where the lamps stand. The body writes
// the sky dark and violet (the lights, the fog, the stars up, the sun down) each frame, so a phone with the effects shed
// still reads a rainy night. The sheen pulses on the beat events (`frame.events`), never on a free clock: nothing
// pulses in silence, and nothing at Motion Still or in reduced motion (the frame's level is 0), half as much in Calm.
// A noir-like hook that rolls into a visit at a section change is left out (a hook changed mid-visit would compile
// at once): a rolled neon rain is the body only.
//
//   createNeonRain()   the module `{ name, build(ctx, seed), update(ctx, frame, k), dispose(ctx), extras }`
//   sharesOf(seed)     the shares `[pink, cyan, pale]` of the neon colours of a visit (sum 1), seeded
//   NIGHT              the sky's night colours the body leans the lights toward

import { hashStr, mulberry } from '../../rng.js';
import { RAIN_MAX, rainAmount } from '../atmosphere-kinds.js';
import { rainMesh } from '../../tsl/atmosphere.js';
import { lampMesh, neonTint, wetHook } from '../../tsl/atmo/neonrain.js';

/** The night's colours (linear): the horizon's glow, the zenith, the mid sky, the ambient and the two lights. */
export const NIGHT = Object.freeze({
  horC: Object.freeze([0.2, 0.05, 0.3]),
  zenC: Object.freeze([0.012, 0.014, 0.05]),
  midC: Object.freeze([0.05, 0.03, 0.13]),
  skyB: Object.freeze([0.02, 0.02, 0.07]),
  ambC: Object.freeze([0.05, 0.06, 0.16]),
  lightC: Object.freeze([0.1, 0.5, 0.8]),
  light2C: Object.freeze([0.8, 0.15, 0.5]),
});

const NIGHT_KEYS = Object.freeze(Object.keys(NIGHT));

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

/** The Motion level a frame asks (the VJ's and the rig's, the lower). */
const levelOf = (frame) => Math.min(frame.vj?.level ?? 1, frame.u?.light ?? 1);

/** A colour taken `k` of the way to `r, g, b`. */
function lean(c, r, g, b, k) {
  c.r += (r - c.r) * k;
  c.g += (g - c.g) * k;
  c.b += (b - c.b) * k;
}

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
      const mix = ctx.S.uniform(new ctx.T.Vector3(shares[0], shares[1], shares[2]));
      const rain = rainMesh(ctx, {
        count: web ? 650 : 980, fullAt: RAIN_MAX, seedK, speed: 26, slant: 0.1, length: 1.3, width: 0.018, tintOf: (h) => neonTint(ctx.S, h, mix),
      });
      const lamps = lampMesh(ctx, { count: web ? 36 : 56, seedK, shares: mix });
      rain.mesh.name = 'atmo:neonrain:rain';
      lamps.mesh.name = 'atmo:neonrain:lamps';
      rain.mesh.material.name = rain.mesh.name;
      lamps.mesh.material.name = lamps.mesh.name;
      atmo.root.add(lamps.mesh, rain.mesh);
      parts = { rain, lamps, pulse: 0, settled: false };
      if (atmo.wfx && !atmo.rolled) {
        const made = atmo.hook('neonrain', () => {
          const hookParts = { amount: ctx.S.uniform(1), beat: ctx.S.uniform(0) };
          return { hook: wetHook(ctx, hookParts), parts: hookParts };
        });
        atmo.post = made.hook;
      }
    },

    update(ctx, frame, k) {
      if (!parts) return;
      const { env, atmo } = ctx;
      const level = levelOf(frame);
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
      }
      if (env) {
        for (let i = 0; i < NIGHT_KEYS.length; i++) {
          const to = NIGHT[NIGHT_KEYS[i]];
          lean(env[NIGHT_KEYS[i]].value, to[0], to[1], to[2], k * 0.85);
        }
        env.cloud.value = Math.max(env.cloud.value, 0.3 * k);
        env.stars.value = Math.max(env.stars.value, 0.75 * k);
        env.sunI.value *= 1 - 0.92 * k;
        env.fogD.value *= 1 + 0.5 * k;
        lean(env.fogT.value, 0.3, 0.12, 0.4, k);
        env.fogK.value = Math.max(env.fogK.value, 0.55 * k);
      }
      if (ctx.u?.dim) ctx.u.dim.value = Math.max(ctx.u.dim.value, 0.16 * k);
      atmo.k = k;
    },

    dispose(ctx) {
      if (!parts) return;
      const { atmo } = ctx;
      // a build made ahead (`atmo.held`) hands its frees to the world runtime, which defers them until the compile that
      // reads them has settled
      const held = atmo.held ?? null;
      for (const mesh of [parts.rain.mesh, parts.lamps.mesh]) {
        atmo.root.remove(mesh);
        if (held) held.push(mesh.geometry, mesh.material, mesh);
        else {
          mesh.geometry.dispose();
          mesh.material.dispose();
          mesh.dispose?.();
        }
      }
      if (atmo.post === atmo.hooked('neonrain')?.hook) atmo.post = atmo.identity;
      parts = null;
    },
  };
}
