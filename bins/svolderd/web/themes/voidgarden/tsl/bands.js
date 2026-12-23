/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The side bands in TSL (layers/bands.js has the forms): the rectangles come in as uniforms, the mask is their union,
// and the Ikeda field fills it. Drawn in the post composite by the barcode accent, and as the `strips` lens shape's distance.
//
//   createBandsUniforms(T, S)   `{ accent, lens }`: vec4 arrays of two rectangles for the accent, two for each lens slot
//   writeBands(U, out)          copies layers/bands.js's `out` into them
//   bandsSd(S, suv, asp, rects, base)  the signed distance (heights, y up) to rectangles `2 base` and `2 base + 1`
//   createStrips(parts)         the accent: `strips(toned, amount, suv)`

import { STRIPS_ALPHA } from '../layers/lens.js';
import { BARCODE_W } from '../layers/bands.js';

export function createBandsUniforms(T, S) {
  // plain uniforms, not arrays: an array takes a uniform buffer of its own, and the composite is at the fragment stage's limit
  // (the plain strips, a full-height one at each side, stand until a frame's rectangles are written)
  const make = (n) => Array.from({ length: n }, (_, i) => S.uniform(new T.Vector4(i % 2, 0.5, BARCODE_W / 2, 0.5)));
  return { accent: make(2), lens: make(6) };
}

export function writeBands(U, out) {
  for (let i = 0; i < 2; i++) U.accent[i].value.set(out.accent[i * 4], out.accent[i * 4 + 1], out.accent[i * 4 + 2], out.accent[i * 4 + 3]);
  for (let i = 0; i < 6; i++) U.lens[i].value.set(out.lens[i * 4], out.lens[i * 4 + 1], out.lens[i * 4 + 2], out.lens[i * 4 + 3]);
}

/** The signed distance (heights, y up) to the two rectangles of slot `base` (a number, or a loop index node) in `rects`
 * (createBandsUniforms' lists). screenUV is y-down: the distance is taken with y up (`1 - suv.y`), as the anchors are. */
export function bandsSd(S, suv, asp, rects, base) {
  const { float, vec2, min, max, abs, length, select } = S;
  const X = suv.x.mul(asp);
  const Y = float(1).sub(suv.y);
  const at = (k) => {
    if (typeof base === 'number') return rects[base * 2 + k];
    let r = rects[rects.length - 2 + k];
    for (let i = rects.length / 2 - 2; i >= 0; i--) r = select(base.equal(i), rects[i * 2 + k], r);
    return r;
  };
  const one = (r) => {
    const x0 = r.x.mul(asp).add(float(1).sub(r.x.mul(2)).mul(r.z));
    const y0 = r.y.add(float(1).sub(r.y.mul(2)).mul(r.w));
    const q = vec2(abs(X.sub(x0)).sub(r.z), abs(Y.sub(y0)).sub(r.w));
    return length(max(q, vec2(0, 0))).add(min(max(q.x, q.y), 0));
  };
  return min(one(at(0)), one(at(1)));
}

/** `parts`: `S`, `res`, `ikeda` (the lens's Ikeda field), `barSeed`, `U` (createBandsUniforms'). */
export function createStrips({ S, res, ikeda, barSeed, U }) {
  const { float, vec3, mix, smoothstep } = S;
  return function strips(toned, amount, suv = S.screenUV) {
    const asp = res.x.div(res.y);
    const aa = float(1.5).div(res.y);
    const sd = bandsSd(S, suv, asp, U.accent, 0);
    const mask = float(1).sub(smoothstep(aa.negate(), aa, sd));
    const v = ikeda(barSeed, suv.mul(res));
    toned.assign(mix(toned, vec3(v), mask.mul(amount.min(1)).mul(STRIPS_ALPHA)));
  };
}
