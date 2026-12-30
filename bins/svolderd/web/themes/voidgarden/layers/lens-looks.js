/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The four look lenses: colour split, datamosh, VHS and prism. This is the pure half (the names and the numbers
// the shader in tsl/lens-looks.js reads, so each is written once), imported by the node checks.
//
//   LOOKS                    the style names, in the order they follow the older styles in `STYLES`
//   SPLIT, MOSH, VHS, PRISM  the numbers of each look (offsets in screen heights unless said)
//   prismCopies(sd)          how many refracted copies a prism lens of the use's seed `sd` draws (3 to 6)
//   prismTint(k, n, c)       the weight of colour channel `c` (0 red, 1 green, 2 blue) in copy `k` of `n`: a rainbow
//                            walked once round the copies, so the weights of a channel sum to `n / 2`
//   moshFx(budget, off)      whether a datamosh lens reads the chain's kept previous picture: while the chain keeps it
//                            (the grit step and the bisect's `mosh` decide), else it draws a one-tap smear of this frame

import { frac as fract } from '../num.js';

export const LOOKS = Object.freeze(['colorsplit', 'datamosh', 'vhs', 'prism']);

const TAU = 6.28318530718;

/** Colour split: the three channels drift apart on three directions 120 degrees apart that start at the line out from
 * the lens's centre, so the picture splits outward and the further from the centre the wider (`radial`); the beat
 * adds to the distance and turns the directions (`turn`). The older `split` style is one line across the lens. */
export const SPLIT = Object.freeze({ base: 0.004, beat: 0.03, turn: 0.9, drift: 0.35, radial: 1.6 });

/** Datamosh: blocks of `block` pixels that hold (the previous picture at the block's centre, frozen) with a share
 * `hold` that a kick raises by `holdKick`, redrawn `hz` times a second; the rest smeared along a seeded direction by
 * how much the picture changed (`act` scales the change, `smear` the reach). Without the previous picture (`cheap`):
 * the held blocks are the picture's own, and the smear is a displaced copy of the current frame. */
export const MOSH = Object.freeze({
  block: 22, hz: 5, hold: 0.16, holdKick: 0.5, act: 5, smear: 0.1, smearBase: 0.004, cheap: 0.035,
});

/** VHS: tracking wobble (`wobF` rows' worth of sine, `wob` wide), a new jitter of the rows `hz` times a second, a
 * rolling band (`bandH` of the lens's height tall, climbing `roll` lens heights a second, so one rolls through the
 * lens wherever it is) with its own tear and static, the colour bled
 * `bleed` sideways, the bottom `head` of the picture dragged by the head switch. */
export const VHS = Object.freeze({
  hz: 24, jitter: 0.009, wob: 0.004, wobF: 55, wobS: 2.6, roll: 0.2, bandH: 0.12, tear: 0.02, bleed: 0.01,
  head: 0.05, headShift: 0.02, static: 0.6, soft: 0.85,
});

/** Prism: 3 to 6 copies at `reach` from the middle, each further out by `spread`, the beat widening them; `seedMul`
 * turns a use's seed into the count. The shader samples exactly the copies drawn (three always, the rest behind a test). */
export const PRISM = Object.freeze({ min: 3, max: 6, reach: 0.016, spread: 0.18, beat: 0.5, keep: 0.2, seedMul: 5.37 });

/** The copies of a prism lens for the seed `sd` of one use (0 to 1). */
export function prismCopies(sd) {
  const n = PRISM.min + Math.floor(fract(sd * PRISM.seedMul) * (PRISM.max - PRISM.min + 1));
  return Math.min(PRISM.max, n);
}

/** The weight of channel `c` in copy `k` of `n`. */
export function prismTint(k, n, c) {
  return 0.5 + 0.5 * Math.cos(TAU * (k / n - c / 3));
}

/** Whether datamosh reads the chain's kept previous picture: the chain keeps it every frame while the grit step is on and
 * the bisect has not turned `mosh` off (`off`, a Set of effect names). It is the chain's own half-size copy, made for
 * the mosh accent and the trails and echo styles whether or not a datamosh shows. */
export function moshFx(budget, off) {
  return Boolean(budget?.grit ?? true) && !off?.has('mosh');
}
