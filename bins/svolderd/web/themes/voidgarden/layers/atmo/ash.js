/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The ash atmosphere: something burns beyond the hills. Dark flecks of ash fall through the scene's own sky, ash lies grey on
// the land, the fire's light glows low on the horizon and in the haze toward it, the shade stays cold, and embers drift up through
// the fall. The fire takes the colours the page's flames and lava have on this visit (`ctx.lib.own('heat')`: its own on one in
// three, else the scene's), the shade another of the scene's set (`ctx.lib.tones`). The scene's light goes at most a third of the way to
// them. The ash is one instanced draw of torn, turning flecks (tsl/atmo/fall.js
// `flakeMesh`), the embers a second (`emberMesh`, added on the picture, flickering). With the world effects
// (`ctx.atmo.wfx`) each ember has a wide soft glow; without them it is a small hard dot, so a phone still reaches ash
// with its embers. Both move at the Motion level.
//
//   createAsh()              the module `{ name, build(ctx, seed), update(ctx, frame, k), dispose(ctx), extras }`
//   ASH                      the numbers: counts, the boxes, the shade's colours, the two looks (`looks.light`: a pale fall by day;
//                            `looks.dim`: a dark land and the fire)
//   pickAshLook(seed)        'light' | 'dim': a visit's look, half and half, pure of the seed; the word `ash:light` or `ash:dim`
//                            (or `ctx.atmo.ashLook`, which a check sets) forces one; `ctx.atmo.look` says which is on
//   gradeAsh(env, fire, k, look, gust)
//                            write the sky's and the land's light for the roll-in `k` over what the sky wrote this frame; `fire` the
//                            colours `{ fire, hot, shade, haze }`, `gust` how thick the fall is

import { ASKED } from '../../debug.js';
import { hashStr, mulberry } from '../../rng.js';
import { emberMesh, flakeMesh } from '../../tsl/atmo/fall.js';
import {
  GRADE, airTo, countOf, gustAt, lean, raise, release, sameHue, seedNumber, tintTo, windOf,
} from './drift.js';
import { luma } from '../../palette.js';

export const ASH = Object.freeze({
  count: [1800, 1200],
  embers: [300, 160],
  box: Object.freeze({ radius: 22, height: 18 }),
  emberBox: Object.freeze({ radius: 15, height: 12 }),
  fall: 0.9,
  tones: Object.freeze({
    levels: Object.freeze({ main: [0.6, 0.07], second: [0.44, 0.1], accent: [0.84, 0.1], dark: [0.18, 0.04] }), vivid: 0.4,
  }),
  /** `day` the sky's strength, `sun` the sun's least and its share, `lies` how far the ash greys the land and how light it is at
   * least (the trees stay dark), `glow` how much of the fire is in the middle distance, `hot` how much of the fire the sun takes, `low` the least light of
   * each part of the sky and of the shade, in the scene's own colours (LIGHT is a bright day under any sky). */
  looks: Object.freeze({
    light: Object.freeze({
      day: 0.95, sun: [0.75, 0.9], hot: 0.4, lies: Object.freeze([['albT', 0.45, 0.9], ['grassC', 0.5, 0.24], ['folC', 0.4, 0.035]]), albedo: 0.7, glow: 0.35,
      low: Object.freeze([['horC', 0.34], ['midC', 0.21], ['zenC', 0.08], ['skyB', 0.21], ['ambC', 0.17]]),
    }),
    dim: Object.freeze({
      day: 0.55, sun: [0.6, 0.8], hot: 1, lies: Object.freeze([['albT', 0.65, 0.6], ['grassC', 0.75, 0.08], ['folC', 0.5, 0.02]]), albedo: 0.2, glow: 0.5,
      low: Object.freeze([['horC', 0.1], ['ambC', 0.045]]),
    }),
  }),
});

const GREY = Object.freeze([0.97, 0.98, 1]);

/** The share of ash visits that take the LIGHT look. */
export const LIGHT_SHARE = 0.5;

/** The look of the visit `seed`: `'light'` or `'dim'`, a pure function of the seed (the same track always gets the same ash). */
export function pickAshLook(seed) {
  return mulberry(hashStr(`ash:${seed}`))() < LIGHT_SHARE ? 'light' : 'dim';
}

const sky = { r: 0, g: 0, b: 0 };

export function gradeAsh(env, fire, k, look = 'dim', gust = 0.5) {
  const L = ASH.looks[look] ?? ASH.looks.dim;
  const a = GRADE * k;
  const day = 1 + (L.day - 1) * k;
  lean(env.sunC.value, fire.hot, a * L.hot);
  // the haze away from the fire: the scene's own sky, or the first of its colours that has not the fire's hue
  const away = [Object.assign(sky, { r: env.skyB.value.r, g: env.skyB.value.g, b: env.skyB.value.b }), env.midT.value, fire.shade].find((c) => !sameHue(c, fire.fire)) ?? fire.shade;
  lean(env.horC.value, fire.fire, a, day);
  lean(env.midC.value, fire.haze, a, day * day);
  lean(env.zenC.value, fire.shade, a, day * (1 - 0.3 * k));
  lean(env.skyB.value, fire.shade, a, day * (1 - 0.2 * k));
  if (!sameHue(fire.shade, env.sunC.value)) lean(env.ambC.value, fire.shade, a, 1 - 0.1 * k);
  for (const [name, floor] of L.low) raise(env[name].value, floor * k);
  for (const [name, amount, floor] of L.lies) tintTo(env[name].value, GREY, amount * k, 1, floor);
  env.albT.value.multiplyScalar(1 + L.albedo * k);
  airTo(env, away, fire.fire, fire.fire, k);
  env.fogK.value = Math.max(env.fogK.value, 0.6 * k);
  env.midK.value += (L.glow - env.midK.value) * k;
  env.cloud.value = Math.max(env.cloud.value, 0.4 * k);
  env.stars.value *= 1 - k;
  env.sunI.value += (Math.max(L.sun[0], env.sunI.value * L.sun[1]) - env.sunI.value) * k;
  env.fogD.value *= 1 + (0.3 + 1.6 * gust) * k;
  env.mist.value += (0.3 + 0.4 * gust - env.mist.value) * k;
  env.mistH.value += (5 - env.mistH.value) * k;
}

/** The visit's own colours, which `set(key, spec)` makes, for the atmosphere on show and for the sight of it out of the passage before (./ahead.js). */
export const ashOf = (set, seed) => ({ tones: set(`ash:${seed}`, ASH.tones) });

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
      const { tones } = ashOf(ctx.lib.tones, seed);
      const heat = ctx.lib.own('heat');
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
        tint: heat.main,
        seed: seedNumber('embers', seed),
        salt: 5,
      });
      flecks.mesh.material.addEventListener?.('dispose', tones.drop);
      atmo.root.add(flecks.mesh, embers.mesh);
      parts = {
        flecks, embers, seed, colours: { fire: heat.main.value, hot: heat.accent.value, shade: tones.second.value, haze: tones.main.value },
      };
    },

    update(ctx, frame, k) {
      if (!parts) return;
      const { env, atmo } = ctx;
      if (env) {
        const gust = gustAt(frame.u?.time ?? 0, parts.seed);
        gradeAsh(env, parts.colours, k, look, gust);
        env.lay.value.x = k;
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
