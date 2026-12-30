/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The printed looks of the lenses (posterize, dither, halftone, and the toon's levels) and the bar they and every other
// style may be drawn in. This is the pure half, the shader's twin is tsl/lens-print.js: the same arithmetic on numbers.
//
//   PRINT                         every number of the printed looks
//   printLight(near, mean, dev)   how light a point prints, 0 to 1, from the roots of the scene's light: at it, and the mean and the
//                                 mean deviation over the lens. Levelled to the lens, a night and a fog spread over the inks too
//   DITHERS, ditherOf(sd)         the dither's patterns, and the one of a use's seed
//   halftoneOf(sd)                `{ cell, turn, dot, paper }` of a use's seed: the dots' size (px at 800 px of height), the
//                                 first plate's angle, the dots' form (`DOTS`) and whether it is dark ink on coloured paper
//   inksOf(sd)                    the order the palette's three lit colours are printed in, dark to light (0 lit, 1
//                                 secondary, 2 accent)
//   BARS, barOf(sd)               the bar's five forms, and `{ form, half, reach }` of a use's seed (shares of the lens's size)
//   barSdf(qx, qy, r, sd, ph)     the signed distance to it (heights), in the lens's turned frame

import { clamp, frac as fract } from '../num.js';

export const PRINT = Object.freeze({
  // the light: how fast the inks fill from black, the share the lens's own levels take of it, how far one deviation from the
  // lens's mean reaches, the deviation added so that a bare field's grain does not count as contrast, and where the mean itself
  // prints: low over a bare field, in the middle over a scene
  fill: 2.4, share: 0.72, reach: 0.3, floor: 0.035, bare: 0.12, middle: 0.52,
  // the taps the lens is levelled by: how many, how far out (of its size, and at most, in heights); the near taps' reach (px)
  taps: 10, spread: 1.15, wide: 0.36, near: 2.2,
  // the poster's steps of ink, and how soft a step's edge is (a share of a step)
  steps: 5, soft: 0.07,
  // the dither's steps, its cell (px, least and how many more) and its lines' pitch (px, least and how many more)
  ditherSteps: 3, cell: [2, 3], pitch: [5, 5],
  // the halftone's cell (px, least and how much more), the angle between its two plates and the share printed on coloured paper
  dots: [6, 8], plates: 0.52, paper: 0.3,
});

/** The light a point prints with, 0 to 1. */
export function printLight(near, mean, dev) {
  const own = PRINT.bare + (dev / (dev + PRINT.floor)) * (PRINT.middle - PRINT.bare) * 1.25 + ((near - mean) / (dev + PRINT.floor)) * PRINT.reach;
  return clamp((1 - Math.exp(-PRINT.fill * near)) * (1 - PRINT.share) + own * PRINT.share, 0, 1);
}

/** The places a lens is levelled by, `[x, y]` in shares of the reach: a sunflower's seeds, even over the disc. */
export const PRINT_TAPS = Object.freeze(Array.from({ length: PRINT.taps }, (_, i) => {
  const far = Math.sqrt((i + 0.5) / PRINT.taps);
  return Object.freeze([Math.cos(i * 2.39996) * far, Math.sin(i * 2.39996) * far]);
}));

export const DITHERS = Object.freeze(['matrix', 'engraved', 'woven', 'grain', 'grooves']);
export const ditherOf = (sd) => Math.floor(fract(sd * 9.17) * DITHERS.length);

export const DOTS = Object.freeze(['round', 'diamond', 'line']);
export const halftoneOf = (sd) => ({
  cell: PRINT.dots[0] + PRINT.dots[1] * fract(sd * 17.3),
  turn: fract(sd * 6.1) * 1.5708,
  dot: Math.floor(fract(sd * 12.7) * DOTS.length),
  paper: fract(sd * 3.7) < PRINT.paper,
});

/** The three orders of the inks, picked by the seed. */
const ORDERS = Object.freeze([[1, 0, 2], [0, 2, 1], [2, 1, 0]]);
export const inksOf = (sd) => ORDERS[Math.floor(fract(sd * 5.7) * 3)];

export const BARS = Object.freeze(['blade', 'ribbon', 'pair', 'broken', 'arc']);
/** The bar's half width and half length, shares of the lens's size: the least, and how much more a seed may take. */
export const BAR = Object.freeze({ half: [0.2, 0.2], reach: [2.4, 2] });

export const barOf = (sd) => ({
  form: Math.floor(fract(sd * 11.3) * BARS.length),
  half: BAR.half[0] + BAR.half[1] * fract(sd * 23.9),
  reach: BAR.reach[0] + BAR.reach[1] * fract(sd * 41.7),
});

export function barSdf(qx, qy, r, sd, ph) {
  const bar = barOf(sd);
  const w = r * bar.half;
  const L = r * bar.reach;
  const ends = Math.abs(qx) - L;
  switch (bar.form) {
    // a blade: thickest in the middle, a point at each end
    case 0: return Math.abs(qy) - w * 1.35 * (1 - (qx / L) ** 2);
    // a ribbon: a slow wave runs along it
    case 1: return Math.max(Math.abs(qy - w * 1.4 * Math.sin((qx / r) * 2.2 + ph * 0.8)) * 0.8 - w * 0.6, ends);
    // two thin bars side by side
    case 2: return Math.max(Math.abs(Math.abs(qy) - w) - w * 0.4, ends);
    // a broken bar: pieces of their own heights, drifting along it
    case 3: {
      const x = qx / (w * 3.4) + ph * 0.12;
      const tall = 0.45 + 0.65 * fract(Math.floor(x) * 0.61803399 + sd);
      return Math.max(Math.abs(qy) - w * tall, (Math.abs(fract(x) - 0.5) - 0.4) * w * 3.4, ends);
    }
    // an arc
    default: return Math.max((Math.abs(qy + (qx / L) ** 2 * L * 0.42 - L * 0.14) - w * 0.85) * 0.82, ends);
  }
}
