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
//   hexesOf(clusters, seed)            the six hex colours the scene reads (see HEX)
//   sceneColours(clusters, seed, n, context)
//                                      the colours of the track's n-th scene: a set drafted for it alone, turned to the cover and far from
//                                      the scenes before; `context(i)` what scene i began in, `{ loud, land }` (0 to 1, a kind of world), or null
//   scenesOf(clusters, seed, n, context)
//                                      the same for scenes 0 to n, each `{ hexes, from, way }`: the idea and the way of using colour behind it
//   leadHue(hexes), leadsApart(a, b)   a set's lead hue, and whether two scenes' leads are clearly apart
//   palette(pixels, { title, artist }) hexesOf for a cover and a track
//   fromCover(pixels) / seeded(title, artist)   the cover's colours or null / the track's seeded colours
//   spanOf(hexes)                      `[lit, accent]`: the two colours of widest hue a panel spreads three traces over
//   PALETTES                           sixteen seeded sets, the scene's first before any track
//   oklchHex(L, C, h)                  a gamut-fitted `#rrggbb`; oklchLinear(L, C, h, out) the same as linear sRGB
//   oklchOf(hex)                       the `[L, C, h]` of `#rrggbb`; hueGap(a, b) degrees between two hues, 0 to 180, hueTurn(a, b) the way from one
//                                      to the other with its sign, wrap(h) a hue as 0 to 360
//   linear(v), luma(c), linearToLab(r, g, b, out)   a channel of sRGB as linear, a linear colour's brightness, a linear colour in OKLab
//   clean(L, C, h)                     `[L, C, h]` with no khaki: a dim yellow leaves for the reds or the greens
//   PAL_WORDS, forcedPalette(kind)     the debug word `pal:<kind>`: the colours of a made-up cover (dark, mono, colour, none)

import { KINDS, WAYS } from './colour-sets.js';
import { hashStr, mulberry } from './rng.js';
import { clamp, mod } from './num.js';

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
export const HEX = Object.freeze({
  lit: 0, secondary: 1, accent: 2, base: 3, split: 4, spark: 5,
});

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
const finite = (v, d) => (Number.isFinite(v) ? v : d);
/** A hue as an angle from 0 to 360. */
export const wrap = (h) => mod(h, 360);
/** The way from the hue `a` to `b` round the wheel, degrees: the shorter one, less than nothing the other way round. */
export const hueTurn = (a, b) => ((b - a + 540) % 360) - 180;
/** The brightness of a linear colour `{ r, g, b }`. */
export const luma = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
/** A channel of sRGB, 0 to 1, as linear. */
export const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

// scratch made once (the k-means and the sampling read and write these in place)
const LIN = new Float32Array(256).map((_, i) => linear(i / 255));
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
export function linearToLab(r, g, b, out) {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  out[0] = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  out[1] = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  out[2] = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return out;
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
  const signed = (h) => hueTurn(domH, h);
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
 * The six hex colours the scene reads, for a cover's `clusters` and a `seed`: `[lit, secondary, accent, base,
 * secondarySplit, spark]` (HEX). `lit` is the base's hue at the scene's light (`u.colA`), `secondary` the analogous
 * neighbour (`u.colB`), `accent` the accent role, `base` the very dark base, `secondarySplit` the secondary the
 * drops' split harmony uses instead of `secondary`, `spark` the small lights: a pale of the hue between the accent and the light.
 */
export function hexesOf(clusters, seed) {
  const a = paletteOf(clusters, seed, 'analogous');
  const s = paletteOf(clusters, seed, 'split');
  const list = Array.isArray(clusters) && clusters.length > 0 ? clusters : seededClusters(seed);
  // the lit colour keeps the cover's own chroma (inside the lit range), as the secondary does, not the dull dark base's
  const lit = fitted(LIT_L, clamp(clamp(finite(list[0].C, 0.12), 0, 0.4), LIT_C[0], LIT_C[1]), a.base[2]);
  const spark = fitted(0.92, 0.07, a.accent[2] + hueTurn(a.accent[2], lit[2]) * 0.35);
  return [hexOf(lit), hexOf(a.secondary), hexOf(a.accent), hexOf(a.base), hexOf(s.secondary), hexOf(spark)];
}

/** A cluster under this chroma lends no hue (its hue is noise). */
const LEAD_C = 0.04;
/** Two scenes in a row have lead hues at least this far apart, degrees. */
export const LEAD_APART = 45;
/** Yellow to olive hues are khaki when dim: in every set but the cover as it is, they keep this lightness. */
export const MUD = Object.freeze({ from: 70, to: 130, L: 0.83 });
/** Under this lightness no yellow is clean: these hues are folded out of the span. */
const DIM = Object.freeze({ L: 0.6, from: 45, half: 88, to: 130 });
/** A set's two widest colours stand at least this far apart in lightness, so areas that touch differ in light too. */
const STEP_L = 0.08;
/** The share of scenes with a daring set no kind gives, with the cover's own colours, and the share that goes against its context. */
const DARING = 1 / 8;
const COVERS_OWN = 1 / 6;
const AGAINST = 1 / 7;
/** The drafts a scene picks from: the one farthest from the scenes before, with a little chance. */
const DRAFTS = 10;
/** The scenes a set is held against, and the scenes one family of hues stays away for after it was worn. */
const PAST = 10;
const NEAR_AWAY = 5;
/** Under this spread, degrees, a set is one family of hues. */
const NARROW = 75;
/** How much each of a set's four colours counts for how far two sets stand apart. */
const WEIGH = Object.freeze([0.4, 0.28, 0.18, 0.14]);

export const hueGap = (a, b) => Math.abs(hueTurn(b, a));

/** The OKLab `[L, a, b]` of `#rrggbb`. */
function labOfHex(hex) {
  const v = [1, 3, 5].map((i) => LIN[parseInt(hex.slice(i, i + 2), 16)]);
  linearToLab(v[0], v[1], v[2], lab);
  return [lab[0], lab[1], lab[2]];
}

/** The OKLCH `[L, C, h]` of `#rrggbb`. */
export function oklchOf(hex) {
  const [L, a, b] = labOfHex(hex);
  return [L, Math.hypot(a, b), wrap(Math.atan2(b, a) * DEG)];
}

/** The hue of a set's lead (lit) colour, degrees. */
export function leadHue(hexes) {
  const [, a, b] = labOfHex(hexes[HEX.lit]);
  return wrap(Math.atan2(b, a) * DEG);
}

/** Whether two sets lead with clearly different hues. */
export const leadsApart = (a, b) => hueGap(leadHue(a), leadHue(b)) >= LEAD_APART - 2;

let cusps = null;
/** The lightness at which the hue `h` is at its strongest in the sRGB gamut (a yellow is light there, a blue dark). */
function cuspOf(h) {
  if (!cusps) {
    cusps = Array.from({ length: 36 }, (_, i) => {
      let best = 0.5;
      let most = 0;
      for (let L = 0.4; L < 0.98; L += 0.02) {
        const C = fitChroma(L, 0.4, i * 10);
        if (C > most) {
          most = C;
          best = L;
        }
      }
      return best;
    });
  }
  const at = wrap(h) / 10;
  const i = Math.floor(at);
  return cusps[i % 36] + (cusps[(i + 1) % 36] - cusps[i % 36]) * (at - i);
}

/** `[L, C, h]` without mud: a light yellow keeps the lightness it is clean at, a dim one leaves the hues that go khaki, the warm half
 * into the reds and the other into the greens. */
export function clean(L, C, h) {
  if (C < 0.045) return [L, C, h];
  if (L < DIM.L && h > DIM.from && h < DIM.to) return [L, C, h < DIM.half ? DIM.from - (h - DIM.from) / 2 : DIM.to + (DIM.to - h) / 2];
  if (L < MUD.L && h > MUD.from && h < MUD.to) return [MUD.L, C, h];
  return [L, C, h];
}

/** A colour turned by `by` degrees: it keeps its place against the strongest its hue can be, so a neon stays neon at any hue. */
function turnedTo([L, C, h], by) {
  const hue = wrap(h + by);
  return [clamp(L + (cuspOf(hue) - cuspOf(h)) * 0.75 * clamp(C / 0.1), 0.45, 0.97), C, hue];
}

/** The hues a cover gives, the strongest colour first: its clusters with a hue of their own, or the seed's one colour. */
function huesOf(clusters, seed) {
  const list = Array.isArray(clusters) && clusters.length > 0 ? clusters : seededClusters(seed);
  const own = [wrap(finite(list[0].h, 0))];
  for (const c of list.slice(1)) if (c.C >= LEAD_C && own.every((h) => hueGap(c.h, h) >= 25)) own.push(wrap(c.h));
  return own;
}

const pickBy = (list, weight, u) => {
  let at = u * list.reduce((sum, x) => sum + weight(x), 0);
  return list.find((x) => (at -= weight(x)) < 0) ?? list[list.length - 1];
};

/** How far apart the coloured ones of a set's first three stand, degrees. */
export function spreadOf(set) {
  let most = 0;
  for (let i = 0; i < 3; i++) for (let j = 0; j < i; j++) if (set[i][1] > 0.045 && set[j][1] > 0.045) most = Math.max(most, hueGap(set[i][2], set[j][2]));
  return most;
}

/** How far two sets stand apart: their colours, role by role, in OKLab with the hue counting most. */
export function setGap(p, q) {
  let sum = 0;
  for (let i = 0; i < 4; i++) {
    const turn = ((p[i][2] - q[i][2]) * Math.PI) / 180;
    const chroma = p[i][1] ** 2 + q[i][1] ** 2 - 2 * p[i][1] * q[i][1] * Math.cos(turn);
    sum += WEIGH[i] * Math.sqrt((p[i][0] - q[i][0]) ** 2 + 5 * Math.max(0, chroma));
  }
  return sum;
}

/** The four colours and the dark an idea gives: a kind of set turned to one of the cover's hues, the cover's own hues with others
 * across from them, or (`daring`) hues at any distance. Everything is moved a little, so no two are the same. */
function ideaOf(from, list, own, kind, r) {
  const about = (x) => (r() - 0.5) * 2 * x;
  if (from === 'kind') {
    const { colours, dark, turn } = KINDS[kind];
    const free = turn === 180;
    const members = colours.filter((c) => c[1] >= 0.07);
    const met = members[Math.floor(r() * members.length)];
    const hue = own[r() < 0.7 ? 0 : Math.floor(r() * own.length)];
    // now and then a free set does not meet the cover at all
    const by = free && r() < 0.2 ? r() * 360 : clamp(hueTurn(met[2], hue), -turn, turn);
    const set = colours.map(([L, C, h]) => turnedTo([L + about(0.05), C * (1 + about(0.18)), h], by + about(free ? 14 : 8)));
    return { set, dark: [dark[0] + about(0.02), dark[1], dark[2] + by] };
  }
  const first = own[0];
  const hues = from === 'cover' ? own.slice(0, 3) : [r() < 0.5 ? first : r() * 360];
  while (hues.length < 4) {
    const last = hues[hues.length - 1];
    hues.push(wrap(last + (r() < 0.5 ? 1 : -1) * (from === 'cover' ? 100 + r() * 80 : 45 + r() * 135)));
  }
  const strong = from === 'cover' ? clamp(finite(list[0].C, 0.12) * 1.3, 0.1, 0.22) : 0.14 + r() * 0.12;
  const set = hues.map((h, i) => {
    const L = cuspOf(h) * 0.6 + (0.52 + r() * 0.42) * 0.4;
    return [i === 3 ? Math.max(L, 0.8) : L, strong * (0.8 + r() * 0.4), h + about(6)];
  });
  return { set, dark: [0.1 + r() * 0.07, 0.04 + r() * 0.03, wrap(hues[Math.floor(r() * 3)] + 180 * r())] };
}

/** One draft for a scene: an idea, which of its colours leads, and a way of using colour. */
function draftOf(from, list, own, context, r) {
  const loud = clamp(finite(context?.loud, 0.5)) * 2 - 1;
  const kind = pickBy(KINDS.map((_, k) => k), (k) => Math.exp(0.9 * KINDS[k].feel * loud), r());
  const { set, dark } = ideaOf(from, list, own, kind, r);
  const way = pickBy(WAYS, (w) => Math.exp(1.1 * w.feel * loud) * (w.lands.includes(context?.land) ? 1.9 : 1), r());
  const lead = Math.floor(r() * 3);
  let four = [set[lead], set[(lead + 1) % 3], set[(lead + 2) % 3], set[3]];
  if (way.run) {
    const step = (r() < 0.5 ? 1 : -1) * (42 + r() * 38);
    four = four.map(([L, C], i) => turnedTo([L, Math.max(C, 0.1), four[0][2]], step * i));
  }
  four = four.map(([L, C, h], i) => {
    const [l, c] = way.use[i];
    return clean(clamp(L + l, 0.36, 0.97), Math.max(C * c, i === 3 ? way.lights : 0.012), wrap(h));
  });
  const [a, b] = four;
  if (Math.abs(a[0] - b[0]) < STEP_L) {
    // the darker of the two goes darker, a yellow only as far as it is not khaki, and the other lighter for the rest
    const [low, high] = a[0] < b[0] ? [a, b] : [b, a];
    const [L, C, h] = clean(high[0] - STEP_L, low[1], low[2]);
    [low[0], low[1], low[2]] = [Math.max(L, 0.36), C, h];
    high[0] = Math.max(high[0], low[0] + STEP_L);
  }
  return {
    set: four, dark: [clamp(dark[0] + way.dark, 0.06, 0.25), dark[1], wrap(dark[2])], from: from === 'kind' ? KINDS[kind].name : from, way: way.name,
  };
}

/** The six hexes of a draft. The drop's other light is whichever of the two others stands farther from the lead, or across the wheel. */
function hexesOfDraft({ set: [a, b, c, spark], dark }) {
  const far = hueGap(b[2], a[2]) >= hueGap(c[2], a[2]) ? b : c;
  const split = hueGap(far[2], a[2]) > 60 ? [clamp(far[0], 0.6, 0.86), Math.max(far[1], 0.1), far[2]] : [SECONDARY_L, 0.16, a[2] + SPLIT_OFFSET];
  return [a, b, c, dark, split, spark].map((t) => oklchHex(...t));
}

/** Scene `i`'s draft after the scenes `run`: of several, the one that stands farthest from the last ones, a little chance added. */
function nextOf(run, clusters, seed, i, context) {
  const r = mulberry(hashStr(`colouring:${seed}:${i}`));
  const list = Array.isArray(clusters) && clusters.length > 0 ? clusters : seededClusters(seed);
  const own = huesOf(clusters, seed);
  const u = r();
  const from = u < DARING ? 'daring' : u < DARING + COVERS_OWN ? 'cover' : 'kind';
  const about = r() < AGAINST ? { ...context, loud: 1 - clamp(finite(context?.loud, 0.5)) } : context;
  const past = run.slice(-PAST).reverse();
  let best = null;
  for (let d = 0; d < DRAFTS * 4 && (d < DRAFTS || best === null || best.score < 0); d++) {
    const draft = draftOf(from, list, own, about, r);
    const { set } = draft;
    draft.near = spreadOf(set) < NARROW;
    draft.score = r() * 0.08 + Math.min(0.5, ...past.map((p, j) => setGap(set, p.set) + 0.015 * j));
    past.forEach((p, j) => {
      const gap = hueGap(set[0][2], p.set[0][2]);
      if (j === 0 && gap < LEAD_APART + 5) draft.score -= 1; // two in a row never lead alike
      else if (gap < 35 && j < 7) draft.score -= 0.05;
      if (p.way === draft.way && j < 3) draft.score -= 0.06;
      if (p.from === draft.from && from === 'kind' && j < 6) draft.score -= 0.05;
      if (p.near && draft.near && j < NEAR_AWAY) draft.score -= 1; // one family of hues is one look among many
    });
    // the first scene leads with the cover's colour, and shows another beside it
    if (i === 0) draft.score -= (hueGap(set[0][2], own[0]) < 14 ? 0 : 1) + (draft.near ? 1 : 0);
    if (best === null || draft.score > best.score) best = draft;
  }
  best.hexes = hexesOfDraft(best);
  return best;
}

/** The last track's scenes, kept because each one is drafted against those before it. */
const kept = { key: '', run: [], asked: [] };

export function scenesOf(clusters, seed, n = 0, context = null) {
  const key = `${seed}|${JSON.stringify(clusters ?? null)}`;
  if (kept.key !== key) Object.assign(kept, { key, run: [], asked: [] });
  for (let i = 0; i <= n; i++) {
    const c = context?.(i) ?? null;
    const asked = c ? `${c.loud}|${c.land}` : '';
    if (kept.asked[i] !== asked) {
      kept.run.length = Math.min(kept.run.length, i);
      kept.asked.length = Math.min(kept.asked.length, i);
    }
    if (kept.run.length > i) continue;
    kept.run.push(nextOf(kept.run, clusters, seed, i, c));
    kept.asked.push(asked);
  }
  return kept.run.slice(0, n + 1);
}

/** The colours of the n-th scene. Pure: the same track, scene and contexts give the same. */
export const sceneColours = (clusters, seed, n = 0, context = null) => scenesOf(clusters, seed, Math.max(0, n), context)[Math.max(0, n)].hexes;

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

/** The colours for a track's `scene`-th scene (`context` as in `sceneColours`); with none named, a still's: the cover's own as it is
 * when it has colour, else the ones its title and artist pick. */
export function palette(pixels, { title = '', artist = '' } = {}, scene = null, context = null) {
  const seed = trackSeed(title, artist);
  const clusters = clustersOf(pixels);
  return scene === null ? hexesOf(clusters, seed) : sceneColours(clusters, seed, scene, context);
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
export function forcedPalette(kind, seed = '', scene = null, context = null) {
  if (!PAL_WORDS.includes(kind)) return null;
  const clusters = clustersOf(debugCover(kind));
  return scene === null ? hexesOf(clusters, seed) : sceneColours(clusters, seed, scene, context);
}
