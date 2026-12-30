/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The looks of the abstract worlds: what a visit to the underwater, tunnel, grid and data worlds (and the journeys'
// cover) picks from the seed and the track's palette. Pure: no DOM, no clock, no GPU; the seeded hash only.
//
//   palKey(palette)                 the pair's text (`'#aaa|#bbb'`), the palette's part of a pick; a missing pair
//                                   is the page's first pair
//   pickOf(seed, palette, salt, n)  an index 0 to n-1: the same for the same seed and pair, and spread over seeds
//   rgbOf(hex), hslOf(hex)          a hex colour as sRGB 0 to 1 and as `[hue 0-360, saturation, lightness]`
//   tinted(palette, which, hue, weight, sat, light, out)
//                                   a colour of the pair's `which`-th colour turned toward the hue `hue` (degrees)
//                                   by `1 - weight`: `weight` 0 is the mood's hue, 1 the palette's own; the
//                                   saturation is the palette colour's times `sat` (at most 1), the lightness
//                                   `light`; sRGB 0 to 1 written into `out` (3 numbers) and returned
//   WATER_MOODS                     the moods of the sea, ways to light the water, each `{ name, spec }` (`spec` for `lib.tones`)
//   SEABED                          the `lib.tones` spec of the seabed's colours
//   waterLook(name, water, life, bed, out)
//                                   a mood's colours from the live tones of the visit (its water's, its life's, its seabed's), linear,
//                                   written into `out`: `{ deep, mid, light, glow, fleck, weed, bed, stone, absorb }` (`absorb` is
//                                   the rate each channel is lost with the distance, small for what the light has most of)
//   visitPick(ctx, cat, names, seed, prefix, by)
//                                   the name of `names` a visit shows: the one the address asks for (`<prefix><name>`), else the
//                                   one of the seed's own order the page showed longest ago (`ctx.recall`, vj/memory.js
//                                   `recaller`; a visit made ahead and its take agree), else (a still) the first of that order.
//                                   `by` `{ row, measure }`: once the song is known, the one its `measure` calls for (by-ear.js)
//   SEA_BY_SOUND, GRID_BY_DRUMS     the sea's moods from a dull sound to a bright one, the grid's schemes from few drums to many
//   LINES                           the `lib.tones` spec of the grid's lines and of what is built of wire on it
//   GRID_SCHEMES                    the ways the grid shares out its colours, each `{ name, spec }` (`spec` for `lib.tones`)
//   gridLook(name, tones, out)      a scheme's colours from the live `tones` of the visit, linear, written into `out`: `near`, `mid`
//                                   and `far` (the lines by distance), `bold` (the bright lines), `sun` (the horizon's light), and
//                                   two numbers: `fill` (1: the ground glows and the lines are dark), `block` (1: each block of cells a colour)
//   GRID_HORIZONS                   the horizons: sun, planet, mountains, none
//   TUNNEL_STYLES, tunnelLook(palette, out)
//                                   the four styles of the tunnel; the tunnel's `{ a, b, c }` colours (the first two of
//                                   the scene's and, for the lamps' third, its accent)
//   askedWord(search, prefix, list) the `vg-debug` word `<prefix><name>` of the address (a name of `list`), or null:
//                                   the one parser of the words `underwater:`, `tunnel:`, `grid:` (a scheme) and
//                                   `horizon:`
//   linearOf(rgb, out)              sRGB 0 to 1 as the linear values a shader uniform takes, written into `out`
//   DEFAULT_PALETTE                 the pair a pick uses when the page has none

import { hashStr, mulberry, shuffle } from '../rng.js';
import { clamp } from '../num.js';
import { askedWords } from '../address.js';
import { along, heardOf } from '../by-ear.js';
import { hueGap, linear, oklchOf, wrap } from '../palette.js';

export const DEFAULT_PALETTE = Object.freeze(['#7fe0ff', '#ff7a4d']);

export const palKey = (palette) => `${palette?.[0] ?? DEFAULT_PALETTE[0]}|${palette?.[1] ?? DEFAULT_PALETTE[1]}`;

export const pickOf = (seed, palette, salt, n) => hashStr(`${salt}\u0000${seed}\u0000${palKey(palette)}`) % n;

export function visitPick(ctx, cat, names, seed, prefix, by = null) {
  const asked = askedWord(globalThis.location?.search, prefix, names);
  if (asked) return asked;
  const r = mulberry(hashStr(`${cat}\u0000${seed}`));
  const order = shuffle([...names], r);
  if (ctx.still === true || !ctx.recall) return order[0];
  const heard = by ? heardOf(ctx.score, seed) : null;
  return ctx.recall(cat, order, seed, ctx.world?.kind === 'prepared', heard ? along(by.row, heard[by.measure]) : null) || order[0];
}

export function rgbOf(hex) {
  const v = parseInt(hex.slice(1, 7), 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

export function hslOf(hex) {
  const [r, g, b] = rgbOf(hex);
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  const d = mx - mn;
  if (d < 1e-6) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  let h;
  if (mx === r) h = ((g - b) / d + 6) % 6;
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

/** HSL (hue in degrees) to sRGB, written into `out`. */
function fromHsl(h, s, l, out) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = wrap(h) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r = 0;
  let g = 0;
  let b = 0;
  if (hp < 1) { r = c; g = x; } else if (hp < 2) { r = x; g = c; } else if (hp < 3) { g = c; b = x; } else if (hp < 4) { g = x; b = c; } else if (hp < 5) { r = x; b = c; } else { r = c; b = x; }
  const m = l - c / 2;
  out[0] = r + m;
  out[1] = g + m;
  out[2] = b + m;
  return out;
}

/** The hue `from` turned toward `to` by the share `w` along the short way (degrees). */
const turn = (from, to, w) => from + ((((to - from) % 360) + 540) % 360 - 180) * w;

export function tinted(palette, which, hue, weight, sat, light, out) {
  const [ph, ps] = hslOf(palette?.[which] ?? DEFAULT_PALETTE[which]);
  return fromHsl(turn(hue, ph, weight), clamp(ps * sat), light, out);
}

// ---- the sea

/** How light and strong the water's colours are: the deep water, the water toward the light, the light, the dark. */
const SEA = Object.freeze({
  main: Object.freeze([0.4, 0.16]), second: Object.freeze([0.56, 0.18]), accent: Object.freeze([0.88, 0.15]), dark: Object.freeze([0.17, 0.07]),
});
/** The water stays dark and the light light, whatever the scene's colours are. */
const STAY = Object.freeze([0.15, 0.2, 0.2, 0]);
const sea = (name, spec = {}) => Object.freeze({ name, spec: Object.freeze({ levels: SEA, own: STAY, vivid: 0.7, dim: true, wide: true, ...spec }) });
export const WATER_MOODS = Object.freeze([
  sea('layers'), // three waters: one colour in the deep, another toward the surface, the third in the light
  sea('shafts'), // a dark sea and strong beams
  sea('bloom'), // black water, all the light in what lives there
  sea('milk', { levels: { main: Object.freeze([0.42, 0.14]), second: Object.freeze([0.68, 0.14]), accent: Object.freeze([0.93, 0.07]), dark: SEA.dark } }), // pale, thick water
  sea('ink'), // one colour, light and deep, and a spark of another
  sea('lagoon', { share: 1, natural: Object.freeze({ // the sea everyone knows
    main: Object.freeze([0.36, 0.075, 225]), second: Object.freeze([0.55, 0.1, 190]), accent: Object.freeze([0.92, 0.09, 165]), dark: Object.freeze([0.16, 0.04, 240]),
  }) }),
]);
/** The seabed's sand and stone, and what grows: their own colours on one visit in three, else roles of the scene's. */
export const SEABED = Object.freeze({
  levels: Object.freeze({
    main: Object.freeze([0.74, 0.15]), second: Object.freeze([0.56, 0.15]), accent: Object.freeze([0.86, 0.14]), dark: Object.freeze([0.26, 0.07]),
  }),
  own: Object.freeze([0.2, 0.2, 0.2, 0]),
  vivid: 0.9, // (the water takes the red first and then the rest: a pale floor would be a grey one)
  dim: true,
  off: 1,
  natural: Object.freeze({
    main: Object.freeze([0.82, 0.09, 82]), second: Object.freeze([0.66, 0.1, 62]), accent: Object.freeze([0.75, 0.16, 150]), dark: Object.freeze([0.3, 0.04, 60]),
  }),
});

/** `out[key]` = the three Color `c` (linear) times `gain`, `k` of the way to `d`. */
const put = (out, key, c, gain = 1, d = c, k = 0) => {
  const v = out[key] ??= [0, 0, 0];
  v[0] = (c.r + (d.r - c.r) * k) * gain;
  v[1] = (c.g + (d.g - c.g) * k) * gain;
  v[2] = (c.b + (d.b - c.b) * k) * gain;
};

export function waterLook(name, water, life, bed, out) {
  const [deep, mid, light, dark] = [water.main.value, water.second.value, water.accent.value, water.dark.value];
  put(out, 'deep', deep);
  put(out, 'mid', mid);
  put(out, 'light', light);
  put(out, 'glow', life.main.value);
  put(out, 'fleck', life.accent.value);
  put(out, 'weed', bed.accent.value, 0.7);
  put(out, 'bed', bed.main.value);
  put(out, 'stone', bed.second.value);
  if (name === 'shafts') {
    put(out, 'deep', dark, 1.6, deep, 0.35);
    put(out, 'mid', dark, 1.6, mid, 0.5);
    put(out, 'light', light, 1.25);
  } else if (name === 'bloom') {
    put(out, 'deep', dark, 1.2, deep, 0.2);
    put(out, 'mid', dark, 1.2, mid, 0.5);
    put(out, 'light', light, 0.6);
    put(out, 'glow', life.main.value, 1.8);
    put(out, 'fleck', life.accent.value, 1.6);
    put(out, 'weed', life.second.value, 1.3);
  } else if (name === 'ink') {
    put(out, 'mid', deep, 1.9);
    put(out, 'light', deep, 6, WHITE, 0.12);
    put(out, 'weed', deep, 3);
    put(out, 'fleck', light);
  }
  // the channels the light has least of are lost first with the distance, but never so fast that one hue is left
  const absorb = out.absorb ??= [0, 0, 0];
  const top = Math.max(out.light[0], out.light[1], out.light[2], 1e-3);
  for (let i = 0; i < 3; i++) absorb[i] = 0.4 + 0.8 * (1 - out.light[i] / top);
  return out;
}

export const MOOD_NAMES = Object.freeze(WATER_MOODS.map((m) => m.name));
/** From the black water to the pale one. */
export const SEA_BY_SOUND = Object.freeze({ measure: 'bright', row: Object.freeze(['bloom', 'shafts', 'ink', 'layers', 'lagoon', 'milk']) });

// ---- the tunnel

export const TUNNEL_STYLES = Object.freeze(['rings', 'hex', 'veins', 'data']);
/** The chroma (OKLCH) from which a colour is one, and no grey. */
const COLOURED = 0.1;

export function tunnelLook(palette, out) {
  out.a ??= [0, 0, 0];
  out.b ??= [0, 0, 0];
  out.c ??= [0, 0, 0];
  const [ha] = hslOf(palette?.[0] ?? DEFAULT_PALETTE[0]);
  const [hb] = hslOf(palette?.[1] ?? DEFAULT_PALETTE[1]);
  // the third is the accent or the small lights' colour, whichever stands clearly farther from the first two (the hue of what is nearly grey counts for little)
  const apart = (hex) => Math.min(hueGap(hslOf(hex)[0], ha), hueGap(hslOf(hex)[0], hb)) * clamp(oklchOf(hex)[1] / COLOURED);
  const third = [2, 5].filter((i) => palette?.[i]).reduce((x, y) => (apart(palette[y]) > apart(palette[x]) + 18 ? y : x), palette?.[2] ? 2 : 1);
  const [hc] = hslOf(palette?.[third] ?? DEFAULT_PALETTE[1]);
  tinted(palette, 0, ha, 1, 1, 0.62, out.a);
  tinted(palette, 1, hb, 1, 1, 0.62, out.b);
  tinted(palette, third, hc, 1, 1, 0.64, out.c);
  return out;
}

// ---- the grid

/** How light and strong the grid's lines are. */
const LINE_LEVELS = Object.freeze({
  main: Object.freeze([0.68, 0.25]), second: Object.freeze([0.62, 0.25]), accent: Object.freeze([0.82, 0.18]), dark: Object.freeze([0.14, 0.05]),
});
export const LINES = Object.freeze({
  levels: LINE_LEVELS, vivid: 0.6, own: Object.freeze([0.25, 0.25, 0.2, 0]), off: 2,
});
/** The grid everyone knows: pink near, cyan far, a yellow sun, on half of its visits; the scene's own colours laid out the same way on the others. */
const KNOWN = Object.freeze({
  levels: LINE_LEVELS,
  vivid: 0.6,
  off: 2,
  share: 0.5,
  natural: Object.freeze({
    main: Object.freeze([0.7, 0.26, 348]), second: Object.freeze([0.82, 0.14, 205]), accent: Object.freeze([0.87, 0.16, 85]), dark: Object.freeze([0.14, 0.06, 290]),
  }),
});
const scheme = (name, spec = LINES) => Object.freeze({ name, spec });
export const GRID_SCHEMES = Object.freeze([
  scheme('split'), // one colour near, another far, the third in the bright lines
  scheme('duo'), // the fine lines one colour, the bright ones another
  scheme('run'), // three colours, near to far
  scheme('patch'), // each block of cells one of three colours
  scheme('glow'), // dark lines on a ground that glows
  scheme('pale'), // almost white, the bright lines strong
  scheme('single'), // one colour, light and deep, under a sun of another
  scheme('synthwave', KNOWN),
]);
/** From one colour, light and deep, to three and to blocks of them: the more is hit, the more the floor is broken up. */
export const GRID_BY_DRUMS = Object.freeze({
  measure: 'dense', row: Object.freeze(['single', 'pale', 'glow', 'duo', 'split', 'synthwave', 'run', 'patch']),
});
export const GRID_HORIZONS = Object.freeze(['sun', 'planet', 'mountains', 'none']);

/** `out` = `a` with `k` of `b` (three Colors, linear), times `gain`. */
const blend = (out, a, b, k, gain = 1) => {
  out[0] = (a.r + (b.r - a.r) * k) * gain;
  out[1] = (a.g + (b.g - a.g) * k) * gain;
  out[2] = (a.b + (b.b - a.b) * k) * gain;
};
const WHITE = Object.freeze({ r: 0.92, g: 0.92, b: 0.92 });

export function gridLook(name, tones, out) {
  const main = tones.main.value;
  const second = tones.second.value;
  const accent = tones.accent.value;
  for (const key of ['near', 'mid', 'far', 'bold', 'sun']) out[key] ??= [0, 0, 0];
  out.fill = name === 'glow' ? 1 : 0;
  out.block = name === 'patch' ? 1 : 0;
  blend(out.near, main, main, 0);
  blend(out.mid, main, main, 0);
  blend(out.far, second, second, 0);
  blend(out.bold, accent, accent, 0);
  blend(out.sun, accent, main, 0.25);
  if (name === 'duo') {
    blend(out.far, main, main, 0, 0.75);
    blend(out.bold, second, second, 0, 1.15);
  } else if (name === 'run') {
    blend(out.mid, accent, accent, 0, 0.85);
    blend(out.bold, main, accent, 0.35);
    blend(out.sun, second, accent, 0.4);
  } else if (name === 'patch') {
    blend(out.sun, second, accent, 0.3);
  } else if (name === 'glow') {
    blend(out.bold, second, second, 0);
  } else if (name === 'pale') {
    blend(out.near, accent, WHITE, 0.75, 0.8);
    blend(out.mid, accent, WHITE, 0.6, 0.7);
    blend(out.far, second, WHITE, 0.35, 0.8);
    blend(out.bold, main, main, 0, 1.2);
    blend(out.sun, main, main, 0);
  } else if (name === 'single') {
    blend(out.far, main, main, 0, 0.5);
    blend(out.bold, main, WHITE, 0.45);
    blend(out.sun, accent, accent, 0);
  } else if (name === 'synthwave') {
    blend(out.bold, main, WHITE, 0.3);
    blend(out.sun, accent, main, 0.15);
  }
  return out;
}

export function askedWord(search, prefix, list) {
  return askedWords(search).find((w) => w.startsWith(prefix) && list.includes(w.slice(prefix.length)))?.slice(prefix.length) ?? null;
}

export const isWord = (w, prefix, list) => w.startsWith(prefix) && list.includes(w.slice(prefix.length));

/** sRGB 0 to 1 as linear (the shaders' working space), written into `out` (which may be `rgb`). */
export function linearOf(rgb, out = [0, 0, 0]) {
  for (let i = 0; i < 3; i++) out[i] = linear(rgb[i]);
  return out;
}

const held = ['', ''];

/** The palette pair of a frame, or of the uniform block's eased pair when the frame has none. */
export function palOf(frame, u) {
  if (frame?.palette) return frame.palette;
  const a = u?.baseA?.getHexString?.();
  const b = u?.baseB?.getHexString?.();
  if (typeof a !== 'string' || typeof b !== 'string') return DEFAULT_PALETTE;
  held[0] = `#${a}`;
  held[1] = `#${b}`;
  return held;
}
