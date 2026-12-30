/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Which of the scene's colours one thing wears (a gas, a sea, a grid's lines, a fire). The scene has a set of three or four
// colours that work together and a dark (palette.js); a thing is a shape and a contrast, and takes roles of that set: a main
// colour, a second, a bright accent and a dark, in OKLCH. The same key and scene give the same roles; another visit (another
// key) gives others, and over a long visit the roles pass slowly round. Pure: seeded hashes only, no clock, no GPU
// (tsl/lib.js `tones` holds the live ones and moves them with the scene's colours, its chords and its waves).
//
//   ROLES                            the four roles in the order of every set: main, second, accent, dark
//   LEVELS                           each role's lightness and chroma, unless a thing asks for its own
//   tonesOf(scene, key, k, spec)     -> four `[L, C, h]`. `scene`: the scene's hexes `[light, second, accent, dark, spark]`;
//                                    `key`: text, one per thing and visit; `k`: which arrangement of the visit (0, 1, 2..)
//                                    spec `{ lead, levels, natural, share, hold }`: `lead` the scene's colour (0, 1, 2) that is
//                                    always this thing's main one, for things that must differ from what they touch;
//                                    `levels` other lightness and chroma by role; `natural` the thing's own known colours
//                                    (`{ main, second, accent, dark }` as `[L, C, h]`), asked for on `share` of the visits
//                                    (NATURAL) and worn unless the scene leads with that hue; `hold` keeps the visit's first arrangement; `own`, by role, how far the
//                                    lightness goes toward the scene's colour's own; `vivid` the least share of the
//                                    level's chroma, for a thing that glows in a scene of pale colours; `dim`: its wide
//                                    areas are dark, so a gold (brown there) goes to the accent; `off`: the scene's
//                                    colour (0, 1, 2) it starts on most visits, turning with the parts like the rest: 2 for
//                                    what stands before the sky, whose horizon and height take the other two; `beside`: gives
//                                    the hue of the wide area this one lies against, and on most visits its main colour is
//                                    the one of the scene's farthest from it; `wide`: its main and second colour both fill
//                                    the picture, so on most visits the second is the scene's farthest from the main. In a
//                                    scene whose colours all lie close, both rules often take one from across the wheel
//   stepOf(time, key, out)           -> `{ k, m }`: the arrangement on show at scene time `time` (s) and how far it has
//                                    passed into the next (0 for most of `PERIOD`, then up to 1)
//   THINGS                          the `tonesOf` spec of each thing that stands as long as the page does, by name
//   TURNS, passed(t, i)              the arrangement of each part of a song, and how far role `i` has passed `t` seconds into a new one
//   mixTones(a, b, m, out)           two sets mixed (`m` one number or one for each role): each hue the short way round, far ones through the dark, never through grey

import { clean, hueGap, hueTurn, MUD, oklchOf, wrap } from './palette.js';
import { hashStr, mulberry } from './rng.js';
import { clamp, smooth } from './num.js';

export const ROLES = Object.freeze(['main', 'second', 'accent', 'dark']);

export const LEVELS = Object.freeze({
  main: Object.freeze([0.66, 0.19]), second: Object.freeze([0.6, 0.18]), accent: Object.freeze([0.86, 0.12]), dark: Object.freeze([0.16, 0.06]),
});

/** The share of visits a thing with colours of its own (fire, lava, a moon) asks for them; it wears them on about one visit in
 * three, because a scene that leads with that hue already gets another (`SAME`). */
export const NATURAL = 0.42;
/** The seconds from one arrangement of a visit to the next, and the part of them (at the end) the passing takes. */
export const PERIOD = 150;
export const PASSING = 0.2;
/** The arrangement of each part of a song, added to the visit's: neighbours differ, and a part that returns has its own again. */
export const TURNS = Object.freeze({
  groove: 0, build: 1, drop: 2, break: 5, intro: 3, newtrack: 3,
});
/** At a new part the roles pass one after the other: the seconds between their starts, and what each takes. */
export const TAKING = Object.freeze({ apart: 1.1, takes: 1.8 });
/** How far the `i`-th role has passed `t` seconds after the part began, 0 to 1. */
export function passed(t, i) {
  return smooth((t - i * TAKING.apart) / TAKING.takes);
}

const set = (natural, levels = {}, spec = {}) => Object.freeze({ natural: Object.freeze(natural), levels: Object.freeze(levels), vivid: 0.6, ...spec });
/** The things that stand in a page as long as it is mounted, and the colours each has by nature: roles of the scene's set on most
 * visits, their own on one in three (tsl/lib.js `own(name)`). `heat`: lava, cracks in the ground, flames and sparks (`main` the
 * deep glow, `accent` the hottest). `moon`: the great moon and its light. `hole`: the disc round a black hole. `ringed`: a planet's
 * rings (`accent`) and air (`second`). `stone`: rock in daylight. `ice`: ice walls. `leak`: the light leaks. `night`: a cloud sea by moonlight.
 * `low`: a cloud sea under a low sun (`accent` the light, `second` the shade). `thermal`: the heat camera's ramp. `wall`: a tunnel's
 * walls, floor (`main`), roof (`second`) and the stretches between (`accent`); it has no colours by nature. */
export const THINGS = Object.freeze({
  heat: set({ main: [0.66, 0.22, 40], second: [0.5, 0.19, 28], accent: [0.9, 0.12, 85], dark: [0.14, 0.03, 40] },
    { main: [0.64, 0.21], second: [0.46, 0.18], accent: [0.9, 0.12], dark: [0.14, 0.04] }),
  moon: set({ main: [0.52, 0.19, 30], second: [0.36, 0.14, 25], accent: [0.64, 0.19, 36], dark: [0.14, 0.03, 30] },
    { main: [0.6, 0.17], second: [0.42, 0.14], accent: [0.76, 0.14], dark: [0.14, 0.04] }, { own: Object.freeze([0.2, 0.2, 0.1, 0]), off: 2 }),
  hole: set({ main: [0.7, 0.2, 48], second: [0.52, 0.19, 32], accent: [0.94, 0.05, 80], dark: [0.12, 0.03, 40] },
    { main: [0.68, 0.19], second: [0.52, 0.19], accent: [0.93, 0.07], dark: [0.12, 0.04] }),
  ringed: set({ main: [0.7, 0.1, 240], second: [0.78, 0.1, 235], accent: [0.9, 0.06, 85], dark: [0.2, 0.03, 240] },
    { main: [0.66, 0.14], second: [0.76, 0.13], accent: [0.88, 0.1], dark: [0.2, 0.05] }),
  stone: set({ main: [0.62, 0.05, 75], second: [0.48, 0.04, 65], accent: [0.86, 0.1, 72], dark: [0.24, 0.02, 60] },
    { main: [0.6, 0.06], second: [0.46, 0.06], accent: [0.86, 0.09], dark: [0.24, 0.03] }, { vivid: 0.2 }),
  ice: set({ main: [0.84, 0.08, 230], second: [0.64, 0.12, 250], accent: [0.95, 0.03, 210], dark: [0.3, 0.05, 250] },
    { main: [0.8, 0.12], second: [0.6, 0.15], accent: [0.94, 0.05], dark: [0.3, 0.06] }, { own: Object.freeze([0.1, 0.1, 0.1, 0]), vivid: 0.6, wide: true }),
  leak: set({ main: [0.74, 0.18, 52], second: [0.68, 0.2, 20], accent: [0.9, 0.1, 85], dark: [0.16, 0.04, 40] }),
  night: set({ main: [0.68, 0.09, 275], second: [0.5, 0.08, 270], accent: [0.8, 0.07, 265], dark: [0.2, 0.05, 275] },
    { main: [0.68, 0.1], second: [0.5, 0.09], accent: [0.82, 0.08], dark: [0.2, 0.05] }, { own: Object.freeze([0.1, 0.1, 0.1, 0]), vivid: 0.3 }),
  low: set({ main: [0.8, 0.13, 70], second: [0.86, 0.04, 310], accent: [0.88, 0.12, 78], dark: [0.2, 0.04, 300] },
    { main: [0.78, 0.14], second: [0.85, 0.06], accent: [0.87, 0.12], dark: [0.2, 0.05] }, { own: Object.freeze([0.1, 0, 0.1, 0]), vivid: 0.4 }),
  thermal: set({ main: [0.66, 0.21, 40], second: [0.4, 0.2, 325], accent: [0.88, 0.17, 92], dark: [0.13, 0.08, 285] },
    { main: [0.66, 0.2], second: [0.42, 0.18], accent: [0.88, 0.14], dark: [0.13, 0.06] }, { own: Object.freeze([0.1, 0.1, 0.1, 0]) }),
  wall: Object.freeze({
    levels: Object.freeze({ main: Object.freeze([0.64, 0.2]), second: Object.freeze([0.58, 0.2]), accent: Object.freeze([0.82, 0.16]), dark: LEVELS.dark }), vivid: 0.6, dim: true, wide: true,
  }),
});

/** How far each role goes from its own lightness toward that of the colour it takes: the accent stays the light, the dark dark. */
const OWN_L = Object.freeze([0.45, 0.45, 0.25, 0]);
/** The main and the second colour touch: at least this far apart in lightness. */
const APART_L = 0.07;
/** The share of visits a thing wears one colour, light and deep, with a spark of another. */
const ALONE = 0.08;
/** A thing keeps its known colours off a scene that leads with that hue already (degrees): it would add nothing to it. */
const SAME = 40;
/** The share of visits a thing that stands before another (`off`) starts on the colour the other has least of. */
const OFF = 0.75;
/** The share of visits a thing stands off the hue it lies against (`beside`), and its two big areas off each other (`wide`). */
const APART = 0.85;
/** Where a scene has no colour that far away (`NEAR` degrees), the share of visits the area takes one from across the wheel. */
const NEAR = 60;
const ACROSS = 0.6;
/** The hues that go brown or olive when they are dim (degrees). */
const GOLD = Object.freeze([42, 126]);
const golden = ([, , h]) => h > GOLD[0] && h < GOLD[1];

export function tonesOf(scene, key, k = 0, {
  lead = null, levels = LEVELS, natural = null, share = NATURAL, hold = false, own: follow = OWN_L, vivid = 0, dim = false, off = null, beside = null, wide = false,
} = {}) {
  const visit = mulberry(hashStr(`tones:${key}`));
  const start = lead ?? (off !== null && visit() < OFF ? off : Math.floor(visit() * 3));
  const known = natural !== null && visit() < share;
  const led = oklchOf(scene[0]);
  if (known && (share >= 1 || led[1] < 0.04 || natural.main[1] < 0.04 || hueGap(led[2], natural.main[2]) > SAME)) {
    const lean = (mulberry(hashStr(`tones:${key}:own`))() - 0.5) * 16;
    return ROLES.map((role) => {
      const [L, C, h] = natural[role];
      return [L, C, wrap(h + lean)];
    });
  }
  const step = hold ? 0 : k;
  const r = mulberry(hashStr(`tones:${key}:${step}`));
  const own = [0, 1, 2].map((i) => oklchOf(scene[i] ?? scene[0]));
  const spark = scene[4] ? oklchOf(scene[4]) : own[2];
  const at = lead ?? (start + step) % 3;
  const others = [own[(at + 1) % 3], own[(at + 2) % 3]];
  if (r() < 0.5) others.reverse();
  const alone = hold !== true && lead === null && mulberry(hashStr(`tones:${key}:alone`))() < ALONE;
  // the lights take the colour that is left, or now and then the scene's small lights' own
  const picked = [own[at], alone ? own[at] : others[0], r() < 0.3 ? spark : others[alone ? 0 : 1], oklchOf(scene[3] ?? scene[0])];
  const across = (c, hue, why) => {
    const x = mulberry(hashStr(`tones:${key}:across:${why}`));
    if (hueGap(c[2], hue) >= NEAR || x() >= ACROSS) return c;
    let h = wrap(hue + 180 + (x() - 0.5) * 50);
    if (dim && golden([0, 0, h])) h = h < (GOLD[0] + GOLD[1]) / 2 ? GOLD[0] - 8 : GOLD[1] + 8;
    return [c[0], Math.max(c[1], 0.12), h];
  };
  if (beside && !alone && mulberry(hashStr(`tones:${key}:beside`))() < APART) {
    const hue = beside();
    let far = picked[0];
    for (const c of [...own, spark]) {
      if (c[1] > 0.04 && !(dim && golden(c)) && hueGap(c[2], hue) > hueGap(far[2], hue) + 10) far = c;
    }
    if (far === picked[1]) picked[1] = picked[0];
    picked[0] = across(far, hue, 'beside');
  }
  // where the wide areas are dim a gold goes brown: it changes places with the small lights, and a main gold with any other colour
  // of the scene's when those are gold too
  if (dim) {
    const free = (c) => !golden(c) && c[1] > 0.04;
    if (golden(picked[0])) {
      const to = free(picked[2]) ? 2 : free(picked[1]) ? 1 : -1;
      if (to > 0) [picked[0], picked[to]] = [picked[to], picked[0]];
      else if (free(spark)) picked[0] = spark;
    }
    if (golden(picked[1]) && !golden(picked[2])) [picked[1], picked[2]] = [picked[2], picked[1]];
  }
  if (wide && !alone && mulberry(hashStr(`tones:${key}:wide`))() < APART) {
    let far = picked[1];
    for (const c of [picked[2], ...own, spark]) {
      if (c[1] > 0.04 && !(dim && golden(c)) && hueGap(c[2], picked[0][2]) > hueGap(far[2], picked[0][2]) + 10) far = c;
    }
    if (far === picked[2]) picked[2] = picked[1];
    picked[1] = across(far, picked[0][2], 'wide');
  }
  // each visit is a little lighter or deeper, stronger or paler than the last
  const tilt = [(visit() - 0.5) * 0.12, 0.8 + visit() * 0.4];
  const out = ROLES.map((role, i) => {
    const [L, C] = levels[role] ?? LEVELS[role];
    const [l, c, h] = picked[i];
    return clean(L + (l - L) * follow[i] + (i < 2 ? tilt[0] : 0), Math.min(C * tilt[1], Math.max(c * 1.25, C * (i === 3 ? 0.7 : vivid), 0.015)), h);
  });
  // two areas that touch differ in light too: the second goes darker, or the main one beside a yellow, which would go khaki
  const yellow = (t) => t[2] > MUD.from && t[2] < MUD.to;
  // one colour light and deep: a yellow's deep is an orange
  if (alone) out[1] = yellow(out[0]) ? [0.68, out[0][1], 55] : clean(Math.max(out[0][0] - 0.2, 0.38), out[0][1], out[0][2]);
  else if (Math.abs(out[0][0] - out[1][0]) < APART_L) {
    const low = yellow(out[1]) ? 0 : 1;
    if (yellow(out[low])) out[1] = [0.68, out[1][1], 55]; // both yellow: the second is its orange
    else out[low] = clean(out[1 - low][0] - APART_L, out[low][1], out[low][2]);
  }
  return out;
}

export function stepOf(time, key, out = { k: 0, m: 0 }) {
  const at = Math.max(0, Number.isFinite(time) ? time : 0) / PERIOD + (hashStr(`turn:${key}`) % 1000) / 1000;
  out.k = Math.floor(at);
  out.m = smooth((at - out.k - (1 - PASSING)) / PASSING);
  return out;
}

export function mixTones(a, b, amount, out) {
  for (let i = 0; i < ROLES.length; i++) {
    const m = typeof amount === 'number' ? amount : amount[i];
    const p = a[i];
    const q = b[i];
    const o = out[i];
    const gap = hueGap(p[2], q[2]);
    // hues far apart: half of the way each colour goes dark and the other comes out of it, so nothing passes through a third hue
    const far = clamp((gap - 70) / 50);
    const dip = far * 4 * m * (1 - m);
    const w = m + (smooth((m - 0.4) / 0.2) - m) * far;
    o[0] = (p[0] + (q[0] - p[0]) * w) * (1 - 0.72 * dip);
    o[1] = (p[1] + (q[1] - p[1]) * w) * (1 - 0.35 * dip);
    o[2] = wrap(p[2] + hueTurn(p[2], q[2]) * w);
  }
  return out;
}
