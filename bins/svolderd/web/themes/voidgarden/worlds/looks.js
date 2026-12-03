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
//   WATER_MOODS, waterLook(mood, palette, out)
//                                   the six moods of the sea and a mood's colours for a pair: `{ deep, light,
//                                   glow, fleck, absorb }` (sRGB triples; `absorb` is the rate each channel is lost
//                                   with the distance, small for the colours the mood keeps)
//   GRID_SCHEMES, gridLook(scheme, palette, out)
//                                   the six schemes of the grid and a scheme's `{ near, far, sun }`
//   GRID_HORIZONS                   the horizons: sun, planet, mountains, none
//   TUNNEL_STYLES, tunnelLook(palette, out)
//                                   the four styles of the tunnel; the tunnel's `{ a, b, c }` colours (the two of the
//                                   pair and the lamps' third, the pair turned a third of the circle)
//   askedWord(search, prefix, list) the `vg-debug` word `<prefix><name>` of the address (a name of `list`), or null:
//                                   the one parser of the words `underwater:`, `tunnel:`, `grid:` (a scheme) and
//                                   `horizon:`
//   linearOf(rgb, out)              sRGB 0 to 1 as the linear values a shader uniform takes, written into `out`
//   DEFAULT_PALETTE                 the pair a pick uses when the page has none

import { hashStr } from '../rng.js';

export const DEFAULT_PALETTE = Object.freeze(['#7fe0ff', '#ff7a4d']);

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);

export const palKey = (palette) => `${palette?.[0] ?? DEFAULT_PALETTE[0]}|${palette?.[1] ?? DEFAULT_PALETTE[1]}`;

export const pickOf = (seed, palette, salt, n) => hashStr(`${salt}\u0000${seed}\u0000${palKey(palette)}`) % n;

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
  const hp = (((h % 360) + 360) % 360) / 60;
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

export const WATER_MOODS = Object.freeze([
  Object.freeze({ name: 'teal', hue: 185 }),
  Object.freeze({ name: 'violet', hue: 272 }),
  Object.freeze({ name: 'amber', hue: 34 }),
  Object.freeze({ name: 'midnight', hue: 228 }),
  Object.freeze({ name: 'kelp', hue: 125 }),
  Object.freeze({ name: 'red', hue: 356 }),
]);

export function waterLook(mood, palette, out) {
  const m = WATER_MOODS[mood] ?? WATER_MOODS[0];
  out.deep ??= [0, 0, 0];
  out.light ??= [0, 0, 0];
  out.glow ??= [0, 0, 0];
  out.fleck ??= [0, 0, 0];
  out.absorb ??= [0, 0, 0];
  tinted(palette, 0, m.hue, 0.2, 0.8, 0.1, out.deep);
  tinted(palette, 1, m.hue, 0.2, 0.9, 0.72, out.light);
  tinted(palette, 1, m.hue + 38, 0.45, 1, 0.66, out.glow);
  tinted(palette, 0, m.hue - 32, 0.4, 1, 0.7, out.fleck);
  // a colour the mood keeps is lost slowly: the rate is high where the light colour is low
  const top = Math.max(out.light[0], out.light[1], out.light[2], 1e-3);
  for (let i = 0; i < 3; i++) out.absorb[i] = 0.2 + 1.7 * (1 - out.light[i] / top);
  return out;
}

export const MOOD_NAMES = Object.freeze(WATER_MOODS.map((m) => m.name));

// ---- the tunnel

export const TUNNEL_STYLES = Object.freeze(['rings', 'hex', 'veins', 'data']);

export function tunnelLook(palette, out) {
  out.a ??= [0, 0, 0];
  out.b ??= [0, 0, 0];
  out.c ??= [0, 0, 0];
  const [ha] = hslOf(palette?.[0] ?? DEFAULT_PALETTE[0]);
  const [hb] = hslOf(palette?.[1] ?? DEFAULT_PALETTE[1]);
  tinted(palette, 0, ha, 1, 1, 0.62, out.a);
  tinted(palette, 1, hb, 1, 1, 0.62, out.b);
  tinted(palette, 0, ha + 120, 0.2, 1, 0.64, out.c);
  return out;
}

// ---- the grid

export const GRID_SCHEMES = Object.freeze([
  Object.freeze({ name: 'synthwave', near: 322, far: 188, weight: 0.12 }),
  Object.freeze({ name: 'green', near: 128, far: 128, weight: 0.1 }),
  Object.freeze({ name: 'amber', near: 38, far: 26, weight: 0.1 }),
  Object.freeze({ name: 'ice', near: 200, far: 214, weight: 0.12, sat: 0.28 }),
  Object.freeze({ name: 'ultraviolet', near: 275, far: 296, weight: 0.12 }),
  Object.freeze({ name: 'palette', near: 0, far: 0, weight: 1 }),
]);
export const GRID_HORIZONS = Object.freeze(['sun', 'planet', 'mountains', 'none']);

export function gridLook(scheme, palette, out) {
  const s = GRID_SCHEMES[scheme] ?? GRID_SCHEMES[0];
  out.near ??= [0, 0, 0];
  out.far ??= [0, 0, 0];
  out.sun ??= [0, 0, 0];
  const sat = s.sat ?? 1;
  const own = s.name === 'palette';
  tinted(palette, 0, own ? 0 : s.near, s.weight, sat, own ? 0.6 : 0.62, out.near);
  tinted(palette, 1, own ? 0 : s.far, s.weight, sat, own ? 0.6 : 0.6, out.far);
  tinted(palette, 0, own ? 0 : s.near, own ? 1 : s.weight, sat, 0.66, out.sun);
  return out;
}

// ---- the address's words

export function askedWord(search, prefix, list) {
  const words = new URLSearchParams(search ?? '').get('vg-debug');
  if (!words) return null;
  for (const raw of words.split(',')) {
    const w = raw.trim().toLowerCase();
    if (w.startsWith(prefix) && list.includes(w.slice(prefix.length))) return w.slice(prefix.length);
  }
  return null;
}

export const isWord = (w, prefix, list) => w.startsWith(prefix) && list.includes(w.slice(prefix.length));

/** sRGB 0 to 1 as linear (the shaders' working space), written into `out` (which may be `rgb`). */
export function linearOf(rgb, out = [0, 0, 0]) {
  for (let i = 0; i < 3; i++) {
    const c = rgb[i];
    out[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }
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
