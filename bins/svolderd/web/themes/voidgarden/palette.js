/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The scene's colours, one palette science in OKLab / OKLCH (lightness L 0-1, chroma C, hue h in degrees).
// From a cover: a k-means of up to five clusters over a sample of its pixels in OKLab, each pixel weighted
// by its chroma (so a cluster's weight is area times chroma). The dominant cluster's hue is the BASE role
// (very dark, L 0.12-0.25); the SECONDARY is a neighbour 20-40 degrees away, or, under the split harmony,
// 150 degrees away; the ACCENT is the strongest other colour of the cover, or a split-complement of the base
// for a cover with one colour. 60-30-10: base, secondary, accent. Without a cover (none, grey, empty, failed)
// the same rules run on one colour the seed picks. Everything is clamped into the sRGB gamut by shrinking
// chroma, so no value is NaN or off the palette.
// Pure: no canvas (the page hands in the downsample's RGBA bytes), no randomness beyond the seeded `rng.js`.
// The k-means runs once per cover, over scratch arrays made once; no step of it allocates.
//
//   clustersOf(pixels)                 [{ L, C, h, w }] by weight (shares of 1), or null for a grey or empty cover
//   paletteOf(clusters, seed, harmony) { base, secondary, accent }: OKLCH triples [L, C, h]
//   harmonyFor(section)                'split' on a drop, else 'analogous'
//   hexesOf(clusters, seed)            the five hex colours the scene reads (see HEX)
//   palette(pixels, { title, artist }) hexesOf for a cover and a track
//   fromCover(pixels) / seeded(title, artist)   the cover's colours or null / the track's seeded colours
//   spanOf(hexes)                      `[lit, accent]`: the two colours of widest hue a panel spreads three traces over
//   PALETTES                           sixteen seeded sets, the scene's first before any track
//   oklchHex(L, C, h)                  a gamut-fitted `#rrggbb`; oklchLinear(L, C, h, out) the same as linear sRGB
//   oklchOf(hex)                       the `[L, C, h]` of `#rrggbb`; hueGap(a, b) degrees between two hues, 0 to 180
//   clean(L, C, h)                     `[L, C, h]` with no khaki: a dim yellow leaves for the reds or the greens
//   PAL_WORDS, forcedPalette(kind)     the debug word `pal:<kind>`: the colours of a made-up cover (dark, mono, colour, none)

import { hashStr, mulberry } from './rng.js';

/** The role lightness: the base is very dark (the spec's range), the others are the scene's light. */
export const BASE_L = Object.freeze([0.12, 0.25]);
export const SECONDARY_L = 0.7;
export const ACCENT_L = 0.8;
/** The base hue lifted to the scene's light (`u.colA`). */
export const LIT_L = 0.76;
/** Chroma bounds of the lit roles and the base. */
export const LIT_C = Object.freeze([0.11, 0.2]);
export const ACCENT_C = Object.freeze([0.13, 0.24]);
export const BASE_C_MAX = 0.1;
/** The secondary's hue offset from the base, degrees, under the analogous harmony; and under the split one. */
export const SECONDARY_OFFSET = Object.freeze([20, 40]);
export const SPLIT_OFFSET = 150;

/** The indexes of the hex colours the scene reads. */
export const HEX = Object.freeze({ lit: 0, secondary: 1, accent: 2, base: 3, split: 4 });

/** A cover whose mean chroma is under this is grey (no colour to take). */
const GREY_BELOW = 0.02;
/** At most this many pixels are read (a larger cover is sampled evenly); at most this many clusters are made. */
const MAX_POINTS = 4096;
const K = 5;
/** Chroma under which a pixel is neutral grey: below the smallest chroma a screen shows as a tint (a few 8-bit steps). */
const ACHROMATIC = 0.004;
const GOLDEN = 0.6180339887;
const ROUNDS = 10;
/** Clusters closer than this in OKLab merge; lighter than this share of the weight are dropped. */
const MERGE_DE = 0.05;
const MIN_SHARE = 0.02;
/** Another colour is an accent only when its hue is this far (degrees) from the base. */
const ACCENT_GAP = 60;
/** Lightness counts this much in the clustering distance next to the colour plane: a dark and a light shade of one hue are one colour to the eye, so L weighs less than the two chroma axes. */
const L_SCALE = 0.6;

const TAU = Math.PI * 2;
const DEG = 180 / Math.PI;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const finite = (v, d) => (Number.isFinite(v) ? v : d);
const wrap = (h) => ((h % 360) + 360) % 360;

// scratch made once (the k-means and the sampling read and write these in place)
const LIN = new Float32Array(256).map((_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
const pL = new Float32Array(MAX_POINTS);
const pA = new Float32Array(MAX_POINTS);
const pB = new Float32Array(MAX_POINTS);
const pW = new Float32Array(MAX_POINTS);
const pK = new Uint8Array(MAX_POINTS);
const cL = new Float64Array(K);
const cA = new Float64Array(K);
const cB = new Float64Array(K);
const sL = new Float64Array(K);
const sA = new Float64Array(K);
const sB = new Float64Array(K);
const sW = new Float64Array(K);

/** Linear sRGB (0-1) to OKLab, written into `out` (3 numbers). */
function linearToLab(r, g, b, out) {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  out[0] = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  out[1] = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  out[2] = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
}
const lab = new Float64Array(3);

/** OKLab to linear sRGB, written into `out` (may be outside 0-1). */
function labToLinear(L, a, b, out) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  out[0] = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  out[1] = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  out[2] = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
}
const lin = new Float64Array(3);
const inGamut = (v) => v[0] >= -1e-4 && v[0] <= 1.0001 && v[1] >= -1e-4 && v[1] <= 1.0001 && v[2] >= -1e-4 && v[2] <= 1.0001;

/** The largest chroma at or under `c` that `L` and `h` hold inside the sRGB gamut (by bisection). */
function fitChroma(L, c, h) {
  const hr = h / DEG;
  const ca = Math.cos(hr);
  const sa = Math.sin(hr);
  labToLinear(L, c * ca, c * sa, lin);
  if (inGamut(lin)) return c;
  let lo = 0;
  let hi = c;
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) / 2;
    labToLinear(L, mid * ca, mid * sa, lin);
    if (inGamut(lin)) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** An OKLCH triple with its chroma fitted into the gamut and every number finite. */
function fitted(L, C, h) {
  const l = clamp(finite(L, 0.5), 0, 1);
  const hue = wrap(finite(h, 0));
  return [l, fitChroma(l, clamp(finite(C, 0), 0, 0.4), hue), hue];
}

/** Linear sRGB (0-1) of an OKLCH colour, its chroma fitted into the sRGB gamut, written into `out`. */
export function oklchLinear(L, C, h, out = [0, 0, 0]) {
  const [l, c, hue] = fitted(L, C, h);
  labToLinear(l, c * Math.cos(hue / DEG), c * Math.sin(hue / DEG), lin);
  for (let i = 0; i < 3; i++) out[i] = clamp(lin[i], 0, 1);
  return out;
}

/** The OKLCH `[L, C, h]` of `#rrggbb`. */
export function oklchOf(hex) {
  const v = [1, 3, 5].map((i) => LIN[parseInt(hex.slice(i, i + 2), 16)]);
  linearToLab(v[0], v[1], v[2], lab);
  return [lab[0], Math.hypot(lab[1], lab[2]), wrap(Math.atan2(lab[2], lab[1]) * DEG)];
}

/** The degrees between two hues, 0 to 180. */
export const hueGap = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

/** Yellow to olive hues are khaki when dim: they keep this lightness. */
const MUD = Object.freeze({ from: 70, to: 130, L: 0.83 });
/** Under this lightness no yellow is clean: these hues are folded out of the span. */
const DIM = Object.freeze({ L: 0.6, from: 45, half: 88, to: 130 });

/** `[L, C, h]` without mud: a light yellow keeps the lightness it is clean at, a dim one leaves the hues that go khaki, the
 * warm half into the reds and the other into the greens. */
export function clean(L, C, h) {
  if (C < 0.045) return [L, C, h];
  if (L < DIM.L && h > DIM.from && h < DIM.to) return [L, C, h < DIM.half ? DIM.from - (h - DIM.from) / 2 : DIM.to + (DIM.to - h) / 2];
  if (L < MUD.L && h > MUD.from && h < MUD.to) return [MUD.L, C, h];
  return [L, C, h];
}

/** `#rrggbb` of an OKLCH colour, its chroma fitted into the sRGB gamut. */
export function oklchHex(L, C, h) {
  const [l, c, hue] = fitted(L, C, h);
  const hr = hue / DEG;
  labToLinear(l, c * Math.cos(hr), c * Math.sin(hr), lin);
  let out = '#';
  for (let i = 0; i < 3; i++) {
    const v = clamp(lin[i], 0, 1);
    const s = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
    out += Math.round(clamp(s, 0, 1) * 255).toString(16).padStart(2, '0');
  }
  return out;
}

/**
 * The colour clusters of `pixels` (RGBA bytes, 32x32 or any size, a large one is stepped over): up to five, by
 * weight, each `{ L, C, h, w }` (w a share of 1, the weight being area times chroma); null for a grey, empty or
 * transparent cover.
 */
export function clustersOf(pixels) {
  if (!pixels || pixels.length < 4) return null;
  const n = Math.floor(pixels.length / 4);
  const samples = Math.min(n, MAX_POINTS);
  let count = 0;
  let seen = 0;
  let total = 0;
  for (let j = 0; j < samples; j++) {
    // one sample from each of `samples` equal spans of the cover, jittered by the golden ratio so no image width aliases with the stride
    const o = Math.floor((j + ((j * GOLDEN) % 1)) * n / samples) * 4;
    if (pixels[o + 3] < 128) continue;
    seen++;
    linearToLab(LIN[pixels[o] & 255], LIN[pixels[o + 1] & 255], LIN[pixels[o + 2] & 255], lab);
    const c = Math.hypot(lab[1], lab[2]);
    total += c;
    if (c < ACHROMATIC) continue; // a pixel this grey has no hue to cluster
    pL[count] = lab[0];
    pA[count] = lab[1];
    pB[count] = lab[2];
    pW[count] = c;
    count++;
  }
  if (count === 0 || seen === 0 || total / seen < GREY_BELOW) return null;

  // the seeds: the heaviest point, then each time the point farthest (weight times squared distance) from the
  // seeds so far, so no random start is needed
  let heaviest = 0;
  for (let i = 1; i < count; i++) if (pW[i] > pW[heaviest]) heaviest = i;
  let k = 0;
  cL[0] = pL[heaviest];
  cA[0] = pA[heaviest];
  cB[0] = pB[heaviest];
  k = 1;
  while (k < K) {
    let best = -1;
    let bestD = 0;
    for (let i = 0; i < count; i++) {
      let near = Infinity;
      for (let j = 0; j < k; j++) {
        const d = ((pL[i] - cL[j]) * L_SCALE) ** 2 + (pA[i] - cA[j]) ** 2 + (pB[i] - cB[j]) ** 2;
        if (d < near) near = d;
      }
      const score = pW[i] * near;
      if (score > bestD) {
        bestD = score;
        best = i;
      }
    }
    if (best < 0) break;
    cL[k] = pL[best];
    cA[k] = pA[best];
    cB[k] = pB[best];
    k++;
  }
  for (let round = 0; round < ROUNDS; round++) {
    sL.fill(0);
    sA.fill(0);
    sB.fill(0);
    sW.fill(0);
    for (let i = 0; i < count; i++) {
      let best = 0;
      let bestD = Infinity;
      for (let j = 0; j < k; j++) {
        const d = ((pL[i] - cL[j]) * L_SCALE) ** 2 + (pA[i] - cA[j]) ** 2 + (pB[i] - cB[j]) ** 2;
        if (d < bestD) {
          bestD = d;
          best = j;
        }
      }
      pK[i] = best;
      sL[best] += pL[i] * pW[i];
      sA[best] += pA[i] * pW[i];
      sB[best] += pB[i] * pW[i];
      sW[best] += pW[i];
    }
    for (let j = 0; j < k; j++) {
      if (sW[j] > 0) {
        cL[j] = sL[j] / sW[j];
        cA[j] = sA[j] / sW[j];
        cB[j] = sB[j] / sW[j];
      }
    }
  }

  // once per cover: the clusters, light ones dropped and near ones merged
  let sum = 0;
  for (let j = 0; j < k; j++) sum += sW[j];
  const out = [];
  for (let j = 0; j < k; j++) {
    if (sW[j] / sum >= MIN_SHARE) out.push({ L: cL[j], a: cA[j], b: cB[j], w: sW[j] });
  }
  out.sort((p, q) => q.w - p.w);
  for (let i = 0; i < out.length; i++) {
    for (let j = out.length - 1; j > i; j--) {
      const d = Math.hypot(out[i].L - out[j].L, out[i].a - out[j].a, out[i].b - out[j].b);
      if (d < MERGE_DE) {
        const w = out[i].w + out[j].w;
        out[i].L = (out[i].L * out[i].w + out[j].L * out[j].w) / w;
        out[i].a = (out[i].a * out[i].w + out[j].a * out[j].w) / w;
        out[i].b = (out[i].b * out[i].w + out[j].b * out[j].w) / w;
        out[i].w = w;
        out.splice(j, 1);
      }
    }
  }
  out.sort((p, q) => q.w - p.w);
  return out.map((c) => ({ L: c.L, C: Math.hypot(c.a, c.b), h: wrap(Math.atan2(c.b, c.a) * DEG), w: c.w / sum }));
}

/** The one colour a seed picks when there is no cover: a hue anywhere, a chroma and a lightness in a good range. */
function seededClusters(seed) {
  const r = mulberry(hashStr(`palette:${seed}`));
  return [{ L: 0.62 + r() * 0.1, C: 0.12 + r() * 0.08, h: r() * 360, w: 1 }];
}

/** The harmony the music calls for: a drop is split-complementary, anything else analogous. */
export function harmonyFor(section) {
  return section === 'drop' ? 'split' : 'analogous';
}

/**
 * The three roles as OKLCH triples `[L, C, h]` for a cover's `clusters` (clustersOf, null for none) and a `seed`
 * (a number or text; it picks the palette when there are no clusters and the sides of the offsets). `harmony` is
 * 'analogous' (the secondary 20-40 degrees from the base) or 'split' (the secondary 150 degrees from it, the
 * accent 150 on the other side when the cover has no other colour).
 */
export function paletteOf(clusters, seed, harmony = 'analogous') {
  const list = Array.isArray(clusters) && clusters.length > 0 ? clusters : seededClusters(seed);
  const r = mulberry(hashStr(`harmony:${seed}`));
  const dom = list[0];
  const domH = wrap(finite(dom.h, 0));
  const domC = clamp(finite(dom.C, 0.12), 0, 0.4);
  const baseL = BASE_L[0] + (BASE_L[1] - BASE_L[0]) * clamp(finite(dom.L, 0.5), 0, 1);
  // 0.7 of the cover's chroma, at most BASE_C_MAX: a very dark base keeps its hue but little colour, so it stays inside the gamut at L 0.12-0.25
  const base = fitted(baseL, Math.min(domC * 0.7, BASE_C_MAX), domH);

  // the side the offsets lean to: toward the cover's second colour, else the seed's pick
  let side = r() < 0.5 ? -1 : 1;
  const spread = SECONDARY_OFFSET[0] + (SECONDARY_OFFSET[1] - SECONDARY_OFFSET[0]) * r();
  const signed = (h) => ((h - domH + 540) % 360) - 180;
  let accentC = null;
  for (let i = 1; i < list.length; i++) {
    const gap = Math.abs(signed(wrap(finite(list[i].h, 0))));
    if (gap > ACCENT_GAP && (accentC === null || list[i].C > accentC.C)) accentC = list[i];
  }
  if (list.length > 1) {
    const g = signed(wrap(finite(list[1].h, 0)));
    if (Math.abs(g) > 1) side = g < 0 ? -1 : 1;
  }
  const split = harmony === 'split';
  const secondaryH = split ? domH + side * SPLIT_OFFSET : domH + side * spread;
  const secondary = fitted(SECONDARY_L, clamp(domC, LIT_C[0], LIT_C[1]), secondaryH);
  const accentH = accentC ? wrap(finite(accentC.h, 0)) : domH - side * SPLIT_OFFSET;
  const accent = fitted(ACCENT_L, clamp(accentC ? accentC.C : domC, ACCENT_C[0], ACCENT_C[1]), accentH);
  return { base, secondary, accent };
}

const hexOf = ([L, C, h]) => oklchHex(L, C, h);

/**
 * The five hex colours the scene reads, for a cover's `clusters` and a `seed`: `[lit, secondary, accent, base,
 * secondarySplit]` (HEX). `lit` is the base's hue at the scene's light (`u.colA`), `secondary` the analogous
 * neighbour (`u.colB`), `accent` the accent role, `base` the very dark base, `secondarySplit` the secondary the
 * drops' split harmony uses instead of `secondary`.
 */
export function hexesOf(clusters, seed) {
  const a = paletteOf(clusters, seed, 'analogous');
  const s = paletteOf(clusters, seed, 'split');
  const list = Array.isArray(clusters) && clusters.length > 0 ? clusters : seededClusters(seed);
  // the lit colour keeps the cover's own chroma (inside the lit range), as the secondary does, not the dull dark base's
  const lit = fitted(LIT_L, clamp(clamp(finite(list[0].C, 0.12), 0, 0.4), LIT_C[0], LIT_C[1]), a.base[2]);
  return [hexOf(lit), hexOf(a.secondary), hexOf(a.accent), hexOf(a.base), hexOf(s.secondary)];
}

/** The seed a track's text makes. */
const trackSeed = (title, artist) => `${title ?? ''}\u0000${artist ?? ''}`;

/** The colours the track's title and artist pick (a cover-less palette). */
export function seeded(title, artist) {
  return hexesOf(null, trackSeed(title, artist));
}

/** The colours of `pixels` (RGBA bytes), or null when the cover is grey, empty or transparent. */
export function fromCover(pixels) {
  const clusters = clustersOf(pixels);
  return clusters ? hexesOf(clusters, 'cover') : null;
}

/** The colours for a track: its cover's when it has colour, else the ones its title and artist pick. */
export function palette(pixels, { title = '', artist = '' } = {}) {
  const clusters = clustersOf(pixels);
  return hexesOf(clusters, trackSeed(title, artist));
}

/** Sixteen sets, one base hue every 22.5 degrees: the scene's first colours, before a track. */
/* L 0.66 and C 0.16 are the middle of the seeded colour's range (L 0.62-0.72, C 0.12-0.20); the +8 degrees turn the sixteen hues off the axes so no set sits on a pure primary. */
export const PALETTES = Object.freeze(
  Array.from({ length: 16 }, (_, i) => Object.freeze(hexesOf([{ L: 0.66, C: 0.16, h: i * 22.5 + 8, w: 1 }], `palette-${i}`))),
);

const spans = new WeakMap();
/** `[lit, accent]` of a set of hexes (one array per set, made once): the pair a panel's three traces run between, a
 * wider hue spread than the analogous secondary gives. A set without an accent is returned as it is. */
export function spanOf(hexes) {
  if (!Array.isArray(hexes) || hexes.length < 3) return hexes;
  let span = spans.get(hexes);
  if (!span) {
    span = Object.freeze([hexes[HEX.lit], hexes[HEX.accent]]);
    spans.set(hexes, span);
  }
  return span;
}

/** The made-up covers the debug word `pal:<kind>` stands for: a dark one, one colour, and a colourful one. */
export const PAL_WORDS = Object.freeze(['dark', 'mono', 'colour', 'none']);

/** The 32x32 RGBA bytes of a made-up cover (`dark`, `mono`, `colour`), null for `none` or any other word. */
function debugCover(kind) {
  const out = new Uint8ClampedArray(32 * 32 * 4);
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      let c;
      if (kind === 'dark') c = x < 22 ? [14, 16, 44] : [150, 40, 60];
      else if (kind === 'mono') c = [200, 50, 60];
      else if (kind === 'colour') c = x < 12 ? [40, 90, 200] : x < 22 ? [235, 190, 50] : [210, 60, 150];
      else return null;
      out.set([c[0], c[1], c[2], 255], (y * 32 + x) * 4);
    }
  }
  return out;
}

/** The colours of the made-up cover `kind`, or null for a word that is none of PAL_WORDS (nothing forced);
 * `none` is the seeded palette of `seed`. */
export function forcedPalette(kind, seed = '') {
  if (!PAL_WORDS.includes(kind)) return null;
  return hexesOf(clustersOf(debugCover(kind)), seed);
}
