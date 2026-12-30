/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The snow atmosphere: snow falling through the scene's own light, over a white land with coloured shade. Snow is what lies on
// the ground and falls (the land's albedo is whitened); the light on it is the scene's: warm on the lit sides and cool in the
// shade, or the other way round, by the scene's set (`ctx.lib.tones`; the sun's yellow and the sky's blue on some visits). The
// scene's sky goes at most a third of the way to those colours. The snowfall thins and thickens (`gustAt`), and drifts of it
// hang low over the land. One instanced draw of flakes (tsl/atmo/fall.js `flakeMesh`), nothing else, so a phone reaches it whole.
//
//   createSnow()             the module `{ name, build(ctx, seed), update(ctx, frame, k), dispose(ctx), extras }`
//   SNOW                     the numbers: counts, the box, the light's colours as `tones` asks for them, the whitening
//   gradeSnow(env, look, k, gust)
//                            write the sky's and the land's light for the roll-in `k` and the snowfall's thickness `gust` over what
//                            the sky wrote this frame; `look` the colours `{ light, sky, shade }`

import { flakeMesh } from '../../tsl/atmo/fall.js';
import {
  GRADE, airTo, countOf, gustAt, lean, lift, raise, release, sameHue, seedNumber, tintTo, windOf,
} from './drift.js';
import { luma } from '../../palette.js';

export const SNOW = Object.freeze({
  count: [3200, 2000],
  box: Object.freeze({ radius: 24, height: 20 }),
  fall: 1.5,
  size: [0.05, 0.17],
  tones: Object.freeze({
    natural: Object.freeze({ main: [0.78, 0.05, 240], second: [0.56, 0.12, 262], accent: [0.92, 0.09, 72], dark: [0.24, 0.05, 265] }),
    share: 0.34,
    levels: Object.freeze({ main: [0.78, 0.08], second: [0.56, 0.14], accent: [0.91, 0.1], dark: [0.24, 0.05] }),
    vivid: 0.55,
  }),
  /** The snow on things: `[name, amount, floor]`, how far each goes to white and how light it is at least. The trees keep their dark. */
  lies: Object.freeze([['albT', 0.85, 0.95], ['grassC', 0.92, 0.42], ['folC', 0.5, 0.05]]),
  /** How much the albedo is scaled up at full roll-in. */
  albedo: 0.9,
});

const WHITE = Object.freeze([1, 0.99, 0.97]);

export function gradeSnow(env, look, k, gust = 0.5) {
  const a = GRADE * k;
  lean(env.horC.value, look.light, a, 1);
  lean(env.midC.value, look.sky, a, 1 - 0.1 * k);
  lean(env.zenC.value, look.shade, a, 1 - 0.1 * k);
  lean(env.skyB.value, look.shade, a, 1 - 0.15 * k);
  lean(env.sunC.value, look.light, a);
  // a night's snow is lit by the sky it lies under
  lift(env.horC.value, look.light, 0.1 * k);
  if (sameHue(look.shade, env.sunC.value)) raise(env.ambC.value, 0.07 * k); // the shade never takes the sun's hue
  else {
    lean(env.ambC.value, look.shade, a, 1 + 0.1 * k);
    lift(env.ambC.value, look.shade, 0.07 * k);
  }
  for (const [name, amount, floor] of SNOW.lies) tintTo(env[name].value, WHITE, amount * k, 1, floor);
  env.albT.value.multiplyScalar(1 + SNOW.albedo * k);
  airTo(env, look.shade, look.light, look.sky, k);
  env.fogK.value = Math.max(env.fogK.value, 0.55 * k);
  env.midK.value += (0.3 - env.midK.value) * k;
  env.cloud.value = Math.max(env.cloud.value, 0.3 * k);
  env.stars.value *= 1 - k;
  env.sunI.value = Math.max(env.sunI.value * (1 - 0.1 * k), 0.7 * k);
  env.fogD.value *= 1 + (0.4 + 2 * gust) * k;
  env.mist.value += (0.35 + 0.5 * gust - env.mist.value) * k;
  env.mistH.value += (4 - env.mistH.value) * k;
}

/** The visit's own colours, which `set(key, spec)` makes, for the atmosphere on show and for the sight of it out of the passage before (./ahead.js). */
export const snowOf = (set, seed) => ({ tones: set(`snow:${seed}`, SNOW.tones) });

export function createSnow() {
  let parts = null;
  return {
    name: 'snow',
    extras: false,

    build(ctx, seed) {
      const { atmo } = ctx;
      const { tones } = snowOf(ctx.lib.tones, seed);
      const flakes = flakeMesh(ctx, {
        count: countOf(ctx, SNOW.count[0], SNOW.count[1]),
        ...SNOW.box,
        fall: SNOW.fall,
        size: SNOW.size,
        wind: windOf('snow', seed, 0.9, 0.35),
        sway: 0.7,
        seed: seedNumber('snow', seed),
      });
      flakes.mesh.material.addEventListener?.('dispose', tones.drop);
      atmo.root.add(flakes.mesh);
      parts = { flakes, seed, colours: { light: tones.accent.value, sky: tones.main.value, shade: tones.second.value } };
    },

    update(ctx, frame, k) {
      if (!parts) return;
      const { env, atmo } = ctx;
      const gust = gustAt(frame.u?.time ?? 0, parts.seed);
      if (env) {
        gradeSnow(env, parts.colours, k, gust);
        parts.flakes.bright.value = 0.6 + 0.6 * Math.min(1, luma(env.horC.value) * 1.3);
      }
      parts.flakes.amount.value = k * (0.45 + 0.55 * gust);
      atmo.k = k;
    },

    dispose(ctx) {
      if (!parts) return;
      release(ctx.atmo, [parts.flakes.mesh]);
      parts = null;
    },
  };
}
