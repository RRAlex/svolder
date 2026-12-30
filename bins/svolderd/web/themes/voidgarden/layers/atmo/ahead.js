/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The light of an atmosphere over a scene that is not on show yet: what the atmosphere `name` of the visit `seed` will do to the sky and the
// land there, for the tunnel's end, which shows the scene the flight comes out into (worlds/fill/tunnel-end.js). Each kind's own rule
// (its `grade...`) in the colours it will have made of that scene's set; the fall, the rain and the passes of an atmosphere are not part of it.
//
//   airAhead(ctx, name, { seed, hexes })   `(env, frame, k) => void`, which writes over the light `env` (layers/sky.js `coming`), `k` 0 to 1 how
//                                          much of it is there; null for an atmosphere that leaves the light alone. One whose pass gives the
//                                          picture inks of its own (the blacklight) has them as `inks`

import { ASKED } from '../../debug.js';
import { ashOf, gradeAsh, pickAshLook } from './ash.js';
import { createInks, faceOf, glowLights } from './blacklight.js';
import { gustAt } from './drift.js';
import { gradeNight, nightOf } from './neonrain.js';
import { greyLights } from './noir.js';
import { gradeSand, sandOf } from './sandstorm.js';
import { gradeSnow, snowOf } from './snow.js';
import { gradeStorm, stormOf } from './storm.js';

const gust = (frame, seed) => gustAt(frame.u?.time ?? 0, seed);

const AIRS = {
  noir: () => (env, frame, k) => greyLights(env, k),
  storm(set, seed) {
    const { tones, low } = stormOf(set, seed);
    return (env, frame, k) => {
      env.cloud.value = Math.max(env.cloud.value, 0.6 * k);
      gradeStorm(env, tones, k, low);
    };
  },
  neonrain(set, seed) {
    const { tones, low } = nightOf(set, seed);
    return (env, frame, k) => gradeNight(env, tones, k, low);
  },
  blacklight(set, seed, { hexes, T }) {
    const inks = createInks(T, seed);
    inks.move(hexes, 1, { palShift: 0 });
    return Object.assign((env, frame, k) => glowLights(env, inks.ink, faceOf(seed), k), { inks: inks.ink });
  },
  snow(set, seed) {
    const { tones } = snowOf(set, seed);
    const look = { light: tones.accent, sky: tones.main, shade: tones.second };
    return (env, frame, k) => gradeSnow(env, look, k, gust(frame, seed));
  },
  ash(set, seed, { own }) {
    const { tones } = ashOf(set, seed);
    const heat = own('heat');
    const fire = { fire: heat.main, hot: heat.accent, shade: tones.second, haze: tones.main };
    const look = ASKED?.ash ?? pickAshLook(seed);
    return (env, frame, k) => gradeAsh(env, fire, k, look, gust(frame, seed));
  },
  sandstorm(set, seed) {
    const { tones, low } = sandOf(set, seed);
    const dust = { light: tones.accent, mid: tones.main, shade: tones.second };
    return (env, frame, k) => gradeSand(env, dust, k, gust(frame, seed), low);
  },
};

export function airAhead(ctx, name, { seed, hexes }) {
  if (!Object.hasOwn(AIRS, name) || !ctx.lib?.tonesFor) return null;
  return AIRS[name]((key, spec) => ctx.lib.tonesFor(hexes, key, spec), seed, { hexes, T: ctx.T, own: (thing) => ctx.lib.ownFor(hexes, thing, seed) });
}
