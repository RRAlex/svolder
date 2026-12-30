/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The side bands in TSL (layers/bands.js has the forms): the rectangles come in as uniforms, the mask is their union,
// and threads of light run in it. Drawn in the post composite by the barcode accent, and as the `strips` lens shape's distance.
//
//   createBandsUniforms(T, S)   `{ accent, lens, ink }`: vec4 arrays of two rectangles for the accent, two for each lens slot; `ink` 1
//                               is a passage's cue: its threads stand whole
//   writeBands(U, out)          copies layers/bands.js's `out` into them
//   bandsSd(S, suv, asp, rects, base)  the signed distance (heights, y up) to rectangles `2 base` and `2 base + 1`
//   createThreads(parts)        what the strips hold: threads of light in the scene's two colours, no box and nothing dark
//   createStrips(parts)         the accent: `strips(toned, amount, suv)`

import { STRIPS_ALPHA } from '../layers/lens.js';
import { BARCODE_W } from '../layers/bands.js';

export function createBandsUniforms(T, S) {
  // plain uniforms, not arrays: an array takes a uniform buffer of its own, and the composite is at the fragment stage's limit
  // (the plain strips, a full-height one at each side, stand until a frame's rectangles are written)
  const make = (n) => Array.from({ length: n }, (_, i) => S.uniform(new T.Vector4(i % 2, 0.5, BARCODE_W / 2, 0.5)));
  return { accent: make(2), lens: make(6), ink: S.uniform(0) };
}

export function writeBands(U, out) {
  U.ink.value = out.ink ?? 0;
  for (let i = 0; i < 2; i++) U.accent[i].value.set(out.accent[i * 4], out.accent[i * 4 + 1], out.accent[i * 4 + 2], out.accent[i * 4 + 3]);
  for (let i = 0; i < 6; i++) U.lens[i].value.set(out.lens[i * 4], out.lens[i * 4 + 1], out.lens[i * 4 + 2], out.lens[i * 4 + 3]);
}

/** `(k) => rectangle` `k` (0 or 1) of slot `base` in `rects`. */
const rectOf = (S, rects, base) => (k) => {
  if (typeof base === 'number') return rects[base * 2 + k];
  let r = rects[rects.length - 2 + k];
  for (let i = rects.length / 2 - 2; i >= 0; i--) r = S.select(base.equal(i), rects[i * 2 + k], r);
  return r;
};

/** How far the point lies in from the nearer end (up or down) of the rectangle over it, in heights: 0 at the end; the larger where both lie over it. */
export function bandsEnd(S, suv, asp, rects, base) {
  const { float, abs, max, select } = S;
  const at = rectOf(S, rects, base);
  const one = (r) => {
    const x0 = r.x.mul(asp).add(float(1).sub(r.x.mul(2)).mul(r.z));
    const y0 = r.y.add(float(1).sub(r.y.mul(2)).mul(r.w));
    return select(abs(suv.x.mul(asp).sub(x0)).lessThan(r.z), max(r.w.sub(abs(float(1).sub(suv.y).sub(y0))), 0), float(0));
  };
  return max(one(at(0)), one(at(1)));
}

/** The signed distance (heights, y up) to the two rectangles of slot `base` (a number, or a loop index node) in `rects`
 * (createBandsUniforms' lists). screenUV is y-down: the distance is taken with y up (`1 - suv.y`), as the anchors are. */
export function bandsSd(S, suv, asp, rects, base) {
  const { float, vec2, min, max, abs, length } = S;
  const X = suv.x.mul(asp);
  const Y = float(1).sub(suv.y);
  const at = rectOf(S, rects, base);
  const one = (r) => {
    const x0 = r.x.mul(asp).add(float(1).sub(r.x.mul(2)).mul(r.z));
    const y0 = r.y.add(float(1).sub(r.y.mul(2)).mul(r.w));
    const q = vec2(abs(X.sub(x0)).sub(r.z), abs(Y.sub(y0)).sub(r.w));
    return length(max(q, vec2(0, 0))).add(min(max(q.x, q.y), 0));
  };
  return min(one(at(0)), one(at(1)));
}

/** The threads: their pitch (px), how far a column's end stands in from its rectangle's (heights: its own part, and what a silent band takes), the
 * lengths of a run of light (heights) and its speeds (heights a second), each the least and how much more. */
const THREAD = Object.freeze({ pitch: 5.5, torn: 0.07, quiet: 0.1, run: [0.12, 0.36], speed: [0.12, 0.5] });
/** How strongly the threads stand over the picture: the accent alone, and a passage's cue, which has to read in a sixteenth (`STRIPS_ALPHA` of it). */
const SHOWN = Object.freeze({ accent: 1.7, passage: 2 });

/** `parts`: `S`, `lib`, `u`, `px`, `res`. Gives `(seed, sp, end, side, pulse, full) => [light, share]` at the pixel `sp`, `end` in from the
 * rectangle's end (`bandsEnd`) and `side` from its edge: threads of light in the scene's two colours that run up and down it, thick and thin as a code's
 * bars, with a bright head and a long tail, and the share of the picture they take. Every group of them is one band's, bass, mids or highs, and stands
 * as tall as that band is loud; `full` 1 (a passage's cue) stands whole and lit all along. */
export function createThreads({ S, lib, u, px, res }) {
  const { vec3, float, max, mix, step, smoothstep, floor, fract, exp, pow, abs, select } = S;
  const vivid = (c) => c.div(max(max(c.x, max(c.y, c.z)), 0.12));
  return (seed, sp, end, side, pulse, full = float(0)) => {
    const q = sp.x.div(px.mul(THREAD.pitch)).toVar();
    const id = floor(q).toVar();
    const h = (a, b) => lib.h11(id.mul(a).add(seed.mul(b)));
    const own = h(0.71, 17).toVar();
    const wide = h(1.93, 31).toVar();
    const lead = h(0.37, 7).toVar();
    const which = lib.h11(floor(id.div(5)).mul(1.37).add(seed.mul(23))).toVar();
    const level = select(which.lessThan(0.4), u.bass, select(which.lessThan(0.72), u.mid, u.high)).clamp(0, 1).max(full).toVar();
    const stands = smoothstep(0, 0.05, end.add(full.mul(0.05)).sub(own.mul(THREAD.torn).mul(full.oneMinus())).sub(level.oneMinus().mul(THREAD.quiet)));
    // across: a hair or a bar; along: a run of light, its head sharp and its tail long, with a code's ticks in it
    const x = abs(fract(q).sub(0.5)).div(wide.mul(wide).mul(0.42).add(0.13));
    const line = exp(x.mul(x).negate()).mul(step(0.2, h(2.61, 41)));
    const long = own.mul(THREAD.run[1]).add(THREAD.run[0]);
    const y = sp.y.div(res.y).mul(step(0.5, lead).mul(2).sub(1)).add(u.time.mul(lead.mul(THREAD.speed[1]).add(THREAD.speed[0]))).toVar();
    const s = fract(y.div(long).add(own.mul(7))).toVar();
    const tail = pow(s, 2).mul(smoothstep(1, 0.97, s)).toVar();
    const tick = step(0.36, lib.h11(floor(y.mul(150)).add(id.mul(3.7)))).mul(0.5).add(0.5);
    const lit = mix(tail.mul(tick).add(0.1), tail.mul(0.5).add(0.5), full);
    const hue = mix(vivid(u.colA), vivid(u.colB), step(0.55, which.mul(3.7).fract()));
    const share = lit.mul(line).mul(stands).mul(smoothstep(0, 0.012, side.add(full.mul(0.012)))).mul(float(0.85).add(pulse.mul(0.5)).add(level.mul(0.35)));
    return [mix(hue, vec3(1), pow(tail, 6).mul(0.65)), share.clamp(0, 1)];
  };
}

/** `parts`: `S`, `res`, `threads` (createThreads'), `barSeed`, `U` (createBandsUniforms'). */
export function createStrips({ S, res, threads, barSeed, U }) {
  const { float, mix, smoothstep, If } = S;
  return function strips(toned, amount, suv = S.screenUV) {
    const asp = res.x.div(res.y);
    const aa = float(1.5).div(res.y);
    const sd = bandsSd(S, suv, asp, U.accent, 0).toVar();
    const mask = float(1).sub(smoothstep(aa.negate(), aa, sd));
    If(sd.lessThan(aa), () => {
      // light over the picture, which stays as it is between the threads
      const [light, share] = threads(barSeed, suv.mul(res), bandsEnd(S, suv, asp, U.accent, 0), sd.negate(), float(0.5), U.ink);
      toned.assign(mix(toned, light, share.mul(mix(float(SHOWN.accent), float(SHOWN.passage), U.ink)).mul(mask.mul(amount.min(1)).mul(STRIPS_ALPHA)).min(1)));
    });
  };
}
