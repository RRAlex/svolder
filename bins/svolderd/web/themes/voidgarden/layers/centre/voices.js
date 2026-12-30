/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The lights a dancing centre piece burns with: the scene's three colours as voices, each full of colour (proto/lights.js), kept
// apart in hue, so a scene of one colour still gets three.
//
//   createVoices(T, S, u) -> { lights, tune(), hue(x) }   `lights` three colour uniforms; `tune()` reads the palette's roles
//                         (`u.colA`, `u.colB`, `u.colAccent`), once a frame; `hue(x)` a node: the three one after the other and
//                         round again at the node `x` (1 is once round), by short ways, as half of one and half of its opposite is grey

import { hueGap, hueTurn } from '../../palette.js';
import { setLch, voicesOf } from '../../proto/lights.js';

/** The least hue between two of them, in degrees. */
const APART = 80;

export function createVoices(T, S, u) {
  const { fract, mix, smoothstep, uniform } = S;
  const lights = [uniform(new T.Color()), uniform(new T.Color()), uniform(new T.Color())];
  const roles = [u.colA.value, u.colB.value, u.colAccent.value];
  const voices = lights.map((l) => l.value);
  const sets = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const [litA, litB, litC] = lights;
  return {
    lights,
    tune() {
      voicesOf(T, roles, voices, sets);
      const [a, b, c] = sets;
      if (hueGap(a[2], b[2]) < APART) b[2] = a[2] + (hueTurn(a[2], b[2]) < 0 ? -APART : APART);
      if (Math.min(hueGap(c[2], a[2]), hueGap(c[2], b[2])) < APART * 0.6) c[2] = 2 * a[2] - b[2] + (hueGap(2 * a[2] - b[2], b[2]) < APART ? 180 : 0);
      for (let i = 0; i < 3; i++) setLch(voices[i], sets[i][0], sets[i][1], sets[i][2]);
    },
    hue(x) {
      const f = fract(x).mul(3).toVar();
      return mix(mix(mix(litA, litB, smoothstep(0.86, 1, f)), litC, smoothstep(1.86, 2, f)), litA, smoothstep(2.86, 3, f));
    },
  };
}
