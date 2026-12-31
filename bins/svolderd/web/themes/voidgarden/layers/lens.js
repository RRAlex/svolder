/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The lenses: a style (how the picture is drawn) inside a shape (where), one at a time, chosen per
// section from the track's seed and its music (up to three at once), and drawn by the post chain's
// composite (tsl/lens.js).
// This is the pure half, imported by the node checks: the style and shape names (their numbers are
// the shader's), the shapes' signed distances (the shader's own, written twice), the pick of a
// lens from a seed and the music, and the director that runs the lenses.
//
//   STYLES, SHAPES                 the names; a style's or a shape's number is its place here
//   shapeSdf(shape, x, y, p)       the signed distance (screen heights, negative inside) of a shape at
//                                  the picture's point `x, y` (0 to 1 each, y up) with `p`: `{ cx, cy,
//                                  r, rot, ph, sd, asp }`
//   fitShape(out, shape, r, sd)    how wide a shape's narrowest usual part is and how far it reaches (`out.narrow`, `out.far`)
//   spiralOf(sd)                   the spiral's look for a use's seed `sd` (0 to 1, the lens's `sd`): `{ arms
//                                  1 to 6, dir 1 / -1 (the sense of the turn), tw (how closely the arms wind
//                                  at most), w (the arm's half width, a share of its period when wound),
//                                  speed, half, psi (the turn: see `shapeSdf`) }`; the shader writes the same
//                                  arithmetic
//   noisyOf(flat, flux)            how noisy and dense the music reads, 0 to 1
//   pickLens(input)                the lens of a seed, a section's number and the music:
//                                  `{ style, shape, pure, r }` or null for none
//   rankLenses(input)              the styles in the seeded order of a pick (first: `pickLens`'s), and
//                                  `lensOfStyle(input)` the lens of one of them: the VJ's fresh-first pick
//   prepareAhead(post, next, budget, off)  hands the chain the plan of the next pick while a lens can be drawn
//   lensPlanKey(plan)              a number per set of styles drawn at once (a style per slot, -1: none)
//   IKEDA_PURE_ALPHA, STRIPS_ALPHA the most opaque the pure black-and-white Ikeda and the side strips get
//   stayBars(style, section, u)    how many bars a lens of a style runs, `u` 0 to 1 the pick's draw
//   lensCount(input)               the most lenses a section of this music shows at once (1 or 2: one main, one accent)
//   plainShapeWeights(style)       the weight of each shape for a style (before the flower's and the strips' scales)
//   drawShape(weights, rnd, bar)   the shape number a draw gives: a draw that lands on a barred one goes to the next of a seeded order
//   FLOWER_WEIGHT, STRIPS_WEIGHT   the shares of the flower (`star`) and the side strips against the other shapes
//   KALEIDO_WEIGHT                 the share of the kaleidoscope and the mirror against the other styles
//   FLAT_WORLDS, detailOf(kind), FLAT_KALEIDO  the flat colour-blend worlds, how detailed the scene of a world kind is (0 or 1), and the
//                                  share of the kaleidoscope's and the mirror's weight a flat backdrop keeps
//   GRID_BARS                      the grid a lens enters and leaves on, in bars from its section's entry
//   onGridBars, restBars, runBars  a run's and a rest's length on the grid (a rest may be no steps at all)
//   pickExtraLens(input)           the lens of slot 2 or 3 for its pick (never pure, never the sphere's)
//   createMotion(), seedMotion(m, rnd), stepMotion(m, dt, input)
//                                  a lens's motion: the beat's size bounce, the energy's faster drift
//                                  and turn, an accent's hop (seeded per pick; the motion level scales it)
//   createLens()                   `{ state, slots, next, reset(seed), want(n), force(style, shape),
//                                  step(dt, input) }`: the director; `state` (slot 1) and `slots`
//                                  (slots 2 and 3, two records) are what the shader reads; `next` is the
//                                  plan of the styles the lenses will draw when the next pick starts (a
//                                  style's number per slot, -1 none; all -1 while no pick is a bar away),
//                                  made on the bar before from the pick's own functions; each slot's state also
//                                  carries `form` (layers/lens-forms.js: the outline the soft shapes draw, its
//                                  morph on the beats), `axes` (the kaleidoscope's 1 to 6: drawn at a section's entry
//                                  and a pick's start, eased over a beat), `axesGoal` and `fold` (0 to 1: how far the
//                                  picture is folded, 0 while the axes change) and `tiles` (layers/lens-mosaic.js: what the music does to the mosaic's
//                                  tiles) and `panes` (layers/lens-panes.js: the same for the panes of `voronoi`); `holdMorph(on)` keeps the forms morphing with no beat (`formmorph:1`)

import { hashStr, mulberry } from '../rng.js';
import { LOOKS } from './lens-looks.js';
import { LENS_W, bandsSdf } from './bands.js';
import { barOf, barSdf } from './lens-print.js';
import { TEXT_STYLES } from './glyph-lens.js';
import { TUNING as CADENCE, createBurst, isGlitchStyle } from '../vj/cadence.js';
import { DROP, within } from '../vj/drop-room.js';
import { createLensPlay } from './lens-rhythm.js';
import {
  FORM_FLOATS, FORM_SHAPES, createForm, formFill, formOutline, holdForm, outlineR, rv, startForm, stepForm,
} from './lens-forms.js';
import { densityOf } from '../vj/surprise.js';
import { createTiles, stepTiles } from './lens-mosaic.js';
import { createPanes, stepPanes } from './lens-panes.js';
import { clamp, frac as fract, near as nearTo } from '../num.js';

/** The styles: the number of each is its place (the shader's `lensStyle`). */
export const STYLES = Object.freeze([
  'ikeda', 'thermal', 'dither', 'type',
  'kaleidoscope', 'mirror', 'split', 'crt', 'sort', 'slit',
  'posterize', 'toon', 'halftone', 'fisheye', 'shatter',
  'trails', 'liquid', 'melt', 'ascii', 'tear', 'voronoi', 'neon', 'infrared', 'tunnel', 'echo', 'mosaic',
  'ripple', 'emboss', 'duotone', 'swirl',
  ...LOOKS, // colorsplit, datamosh, vhs, prism
]);

/**
 * A number for the lenses drawn at once: a style's number per slot (`STYLES`), -1 for a slot not drawn. Equal sets
 * give equal numbers and no two sets share one for up to 63 styles (the post chain keys its lens composites by it).
 */
export function lensPlanKey(plan) {
  let key = 0;
  for (let i = 0; i < plan.length; i++) key = key * 64 + plan[i] + 1;
  return key;
}

/**
 * Hand `post` the plan of the next pick (`next`, a style per slot) to build and compile, only while a lens can be drawn
 * (not at the budget's grit step, not with the lens switched off: the chain then draws none) and only until the plan
 * is compiled, so a frame asks at most once more after it is ready.
 */
export function prepareAhead(post, next, budget, off) {
  if (next[0] < 0 && next[1] < 0 && next[2] < 0) return;
  if (budget?.grit === false || off.has('lens') || post.lensReady(next)) return;
  post.prepareLens(next);
}

/** The most opaque the harsh pure black-and-white Ikeda and the side strips' barcode may be, whatever
 * the amount (a look run: only these are too much when opaque). The tinted Ikeda stays at 0.88. */
export const IKEDA_PURE_ALPHA = 0.5;
export const STRIPS_ALPHA = 0.5;

/** The shapes: the number of each is its place (the shader's `lensShape`). */
export const SHAPES = Object.freeze([
  'ring', 'circle', 'triangle', 'hexagon', 'band', 'blob', 'sphere', 'strips', 'full',
  'spiral', 'star', 'diagonal', 'concentric', 'letterbox',
  'ink', 'leaf', 'shards', 'smoke', 'arms',
]);

/** The shapes that sit on the sphere, and the ones that drift over the picture. */
const ON_SPHERE = new Set(['ring', 'sphere']);

/** The shapes drawn along the screen's edge, which take the thin sizes. */
const THIN = new Set(['strips', 'letterbox']);

const TAU = 6.28318530718;

/** No shape barred from a draw. */
const NO_SHAPES = Object.freeze([]);

/** The spiral lens's look for the seed `sd` of one use: 1 to 6 arms, the sense of its turn, how closely the arms
 * wind, an arm width, and the turn: its top speed (the arm's periods per unit of the lens's phase), the time
 * between two reversals (phase units) and the offset of its second wave. */
export function spiralOf(sd) {
  return {
    arms: 1 + Math.floor(sd * 6),
    dir: fract(sd * 7.31) < 0.5 ? 1 : -1,
    tw: 0.8 + 0.5 * fract(sd * 13.7),
    w: 0.11 + 0.13 * fract(sd * 29.1),
    speed: 0.42 + 0.12 * fract(sd * 53.3),
    half: 3.8 + 0.8 * fract(sd * 97.1),
    psi: TAU * fract(sd * 71.9),
  };
}

/** The second wave of the spiral's turn: its share against the first, and its rate. */
const SWAY = 0.15;
const SWAY_RATE = 1.7;

/** How much of the arm's width the spiral's turn rate is taken over, for the arm's width at an elbow. */
const ELBOW = 0.8;

/** The spiral's hub: the radius, in the lens's size, per arm, of the solid disc where the arms meet. */
const HUB = 0.04;

const FORM_OUT = new Float32Array(FORM_FLOATS);
const FORM_DRIVE = {
  ph: 0, grow: 0.3, wph: 0, sph: 0, kick: 0, bass: 0.3, energy: 0.5,
};

/** The outline's radius of a form `shape` at the angle `a`: the record `p.form` when the use has one (its morph
 * included), else the form of the use's seed `p.sd` and phase `p.ph` at rest. */
function formRadius(shape, a, p) {
  if (p.form?.on) return formOutline(p.form, a);
  FORM_DRIVE.ph = p.ph ?? 0;
  formFill(shape, p.sd ?? 0, FORM_DRIVE, FORM_OUT);
  return outlineR(a, FORM_OUT);
}

/** The signed distance of `shape` at (`x`, `y`) of the picture (0 to 1, y up), in screen heights. */
export function shapeSdf(shape, x, y, p) {
  const { cx, cy, r, rot = 0, ph = 0, sd = 0, asp = 1.6 } = p;
  const dx = (x - cx) * asp;
  const dy = y - cy;
  if (shape === 'strips') return bandsSdf(x, y, p);
  if (shape === 'full') return -1;
  if (shape === 'letterbox') return Math.min(y, 1 - y) - r * 1.4;
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  const qx = c * dx + s * dy;
  const qy = -s * dx + c * dy;
  const len = Math.hypot(qx, qy);
  switch (shape) {
    case 'ring': return Math.abs(Math.hypot(dx, dy) - r) - r * 0.3;
    case 'circle': case 'sphere': return Math.hypot(dx, dy) - r;
    case 'band': return barSdf(qx, qy, r, sd, ph);
    case 'blob': case 'star': case 'ink': case 'leaf': case 'shards': case 'smoke': case 'arms':
      return len - r * formRadius(shape, Math.atan2(qy, qx), p);
    case 'triangle': {
      const k = Math.sqrt(3);
      let px = Math.abs(qx) - r;
      let py = qy + r / k;
      if (px + k * py > 0) {
        const nx = (px - k * py) / 2;
        py = (-k * px - py) / 2;
        px = nx;
      }
      px -= clamp(px, -2 * r, 0);
      return -Math.hypot(px, py) * Math.sign(py || 1);
    }
    case 'hexagon': {
      const kx = -0.866025404;
      const ky = 0.5;
      const kz = 0.577350269;
      let px = Math.abs(qx);
      let py = Math.abs(qy);
      const m = 2 * Math.min(kx * px + ky * py, 0);
      px -= m * kx;
      py -= m * ky;
      px -= clamp(px, -kz * r, kz * r);
      py -= r;
      return Math.hypot(px, py) * Math.sign(py || 1);
    }
    case 'spiral': {
      // The turn flows out along the arms: an arm points where the centre pointed `lag` phase units per pitch
      // ago. The turn speeds up, slows and reverses (two sines), so a reversal travels outward: the arms bend
      // into an S, then wind the other way. `t` counts the arms' periods and `grad` is how fast it changes:
      // the arm is `half` of a period either side of its middle, `half` in step with `grad`, so it keeps its
      // width in screen heights, and tapers into the hub where its period grows too short for it. `grad` takes
      // the turn's rate over the arm's own width, so the arm does not pinch at an elbow. The gradient of
      // `|f - 0.5| - half`, the half width's own change included, makes it a distance: the edge stays clean.
      const sp = spiralOf(sd);
      const pitch = r * 0.9;
      const lag = sp.tw / sp.speed;
      const om = Math.PI / sp.half;
      const x = ph - (lag * len) / pitch;
      const amp = (sp.dir * sp.speed) / (1 + SWAY);
      const turned = -amp * (Math.cos(om * x) / om + (SWAY * Math.cos(SWAY_RATE * om * x + sp.psi)) / (SWAY_RATE * om));
      const rate = amp * (Math.sin(om * x) + SWAY * Math.sin(SWAY_RATE * om * x + sp.psi));
      const t = (sp.arms * Math.atan2(qy, qx)) / TAU - turned;
      const f = t - Math.floor(t);
      const reach = Math.max(len, 1e-4);
      const step = lag / pitch;
      const out = rate * step;
      const round = sp.arms / (TAU * reach);
      // the half width in periods, and how it changes with the distance from the centre
      const wide = (sp.w * pitch) / sp.tw;
      const drate = amp * om * (Math.cos(om * x) + SWAY * SWAY_RATE * Math.cos(SWAY_RATE * om * x + sp.psi));
      const ddrate = -amp * om * om
        * (Math.sin(om * x) + SWAY * SWAY_RATE * SWAY_RATE * Math.sin(SWAY_RATE * om * x + sp.psi));
      const over = wide * step * ELBOW;
      const near = drate * over;
      const grad = Math.hypot(rate * step, near * step, round);
      const thin = wide * grad < sp.w;
      const dgrad = (-(rate + ddrate * over * over) * drate * step ** 3 - (round * round) / reach) / grad;
      const radial = (f < 0.5 ? -out : out) - (thin ? wide * dgrad : 0);
      const arm = (Math.abs(f - 0.5) - (thin ? wide * grad : sp.w)) / Math.hypot(radial, round);
      return Math.max(Math.min(arm, len - r * HUB * sp.arms), len - r * 2.2);
    }
    case 'diagonal': {
      const w = r * 0.9;
      const u = (qx + qy) * 0.70710678;
      return Math.max(Math.abs(u - w * Math.floor(u / w) - w * 0.5) - w * 0.22, len - r * 4);
    }
    case 'concentric': {
      const w = r * 0.9;
      return Math.max(Math.abs(len - w * Math.floor(len / w) - w * 0.5) - w * 0.2, len - r * 2.7);
    }
    default: return 1;
  }
}

/** How wide a bar of each of its forms (layers/lens-print.js `BARS`) is, in half widths. */
const BAR_WIDE = Object.freeze([2, 1.2, 0.8, 1.5, 1.7]);

/**
 * How wide the narrowest usual part of `shape` is, and how far it reaches from its centre, both in screen heights, for the size `r` and a use's
 * seed `sd`: `out.narrow`, `out.far` (what is laid out in a lens goes by them: the mosaic's tiles, the panes).
 */
export function fitShape(out, shape, r, sd) {
  let narrow = 1;
  let far = 1.5;
  switch (shape) {
    case 'ring': narrow = 0.6; far = 1.3; break;
    case 'circle': case 'sphere': narrow = 2; far = 1; break;
    case 'hexagon': narrow = 2; far = 1.16; break;
    case 'triangle': narrow = 1.15; far = 1.16; break;
    case 'band': { const bar = barOf(sd); narrow = BAR_WIDE[bar.form] * bar.half; far = bar.reach; break; }
    case 'spiral': { const sp = spiralOf(sd); narrow = (1.8 * sp.w) / sp.tw; far = 2.2; break; }
    case 'diagonal': narrow = 0.4; far = 4; break;
    case 'concentric': narrow = 0.36; far = 2.7; break;
    case 'strips': narrow = LENS_W; far = Infinity; break;
    case 'letterbox': narrow = 1.4; far = Infinity; break;
    case 'full': narrow = 1 / r; far = Infinity; break;
    case 'blob': narrow = 1.7; break;
    case 'leaf': narrow = 1.15; break;
    case 'smoke': narrow = 1.4; break;
    case 'arms': narrow = 0.34; break; // (an arm's)
    default: break; // the flower, the ink, the shards: about their size
  }
  out.narrow = narrow * r;
  out.far = far * r;
}

/** How noisy and dense the music reads (0 to 1): the spectral flatness, with the flux's share. */
export const noisyOf = (flat, flux) => clamp(0.65 * clamp(flat) + 0.35 * clamp(flux * 2));

/** The kaleidoscope's and the mirror's weight against the other styles: the liked looks come more often (they come
 * in more of the scenes than the 8-bar grid would otherwise leave them). */
export const KALEIDO_WEIGHT = 1.5;

/** The world kinds whose backdrop is a flat colour blend (the cloud sea, the nebula): the kaleidoscope and the mirror are
 * rare there; every other world (the ground, the sea, the tunnel, the grid, the glyph land, the mirrored land) has terrain or a
 * complex background for them to fold. */
export const FLAT_WORLDS = Object.freeze(['sky', 'space']);

/** How detailed the scene is, 0 or 1, from the kind of the world on show (none: the ground, detailed). */
export const detailOf = (kind) => (FLAT_WORLDS.includes(kind) ? 0 : 1);

/** The share of the kaleidoscope's and the mirror's weight a flat backdrop keeps (a detailed scene keeps all of it). */
export const FLAT_KALEIDO = 0.12;

/** The weight of each style for a section of a music, so a noisy dense track draws the Ikeda and
 * the harsh ones, and a quiet one the soft ones. */
function styleWeights(section, noisy, energy, detail = 1) {
  const soft = 1 - noisy;
  const fold = KALEIDO_WEIGHT * (FLAT_KALEIDO + (1 - FLAT_KALEIDO) * clamp(detail));
  const drop = section === 'drop' ? 1 : 0;
  const w = {
    ikeda: 0.2 + 14 * noisy * noisy + 6 * drop * noisy,
    thermal: 0.7 + 0.8 * soft,
    dither: 0.35 + 0.3 * noisy,
    type: 0.6 + 0.5 * noisy,
    kaleidoscope: fold * (0.7 + 0.9 * soft),
    mirror: fold * (0.7 + 0.9 * soft),
    split: 0.5 + 0.8 * energy,
    crt: 0.5 + 0.5 * noisy,
    sort: 0.3 + 0.9 * energy * noisy,
    slit: 0.6 + 0.4 * soft,
    posterize: 0.6 + 0.6 * soft,
    toon: 0.6 * (0.6 + 0.4 * soft),
    halftone: 0.4 + 0.35 * soft,
    fisheye: 0.6 + 0.9 * soft,
    shatter: 0.3 + 0.9 * energy * noisy + 0.4 * drop,
    trails: 0.5 + 0.8 * energy,
    liquid: 0.7 + 0.6 * soft,
    melt: 0.4 + 0.6 * energy,
    ascii: 0.4 + 0.8 * noisy,
    tear: 0.4 + 0.9 * noisy * energy + 0.3 * drop,
    voronoi: 0.6 + 0.5 * soft,
    neon: 0.7 + 0.4 * noisy,
    infrared: 0.5 + 0.5 * soft,
    tunnel: 0.4 + 0.9 * energy + 0.4 * drop,
    echo: 0.6 + 0.6 * energy,
    mosaic: 0.5 + 0.5 * noisy,
    ripple: 0.6 + 0.8 * soft,
    emboss: 0.5 + 0.4 * soft,
    duotone: 0.6 + 0.4 * soft,
    swirl: 0.5 + 0.7 * soft,
    colorsplit: 0.5 + 0.8 * energy,
    datamosh: 0.4 + 0.8 * energy * noisy + 0.3 * drop,
    vhs: 0.5 + 0.5 * soft + 0.2 * noisy,
    prism: 0.5 + 0.7 * soft,
  };
  // the glitch family (the noisy blocks, the CRT lines, the tear, the sort) is picked rarely, and follows the snare
  return STYLES.map((name) => (isGlitchStyle(name) ? w[name] * CADENCE.lensWeight : w[name]));
}

/** The flower's weight against the other shapes, and the side strips': tuned on the share of 32-bar scenes that show one
 * (the flower in about one in six, the strips in about half as many as before the 8-bar grid; the numbers multiply the
 * shape's plain weight in every style). */
export const FLOWER_WEIGHT = 0.65;
export const STRIPS_WEIGHT = 1.35;
const STAR = 10;
const STRIPS = 7;

/** The weight of each shape for a style, with the flower's and the strips' scaled. */
function shapeWeights(style) {
  const w = plainShapeWeights(style).slice();
  w[STAR] *= FLOWER_WEIGHT;
  w[STRIPS] *= STRIPS_WEIGHT;
  return w;
}

/**
 * The shape drawn from the weights `w` by `rnd`. Every weight stays what it is: only when the draw lands on a shape of `bar`
 * (the shape numbers that must not come again, a form on show or shown last) is the next one taken, the next of the order a
 * draw of `rnd` seeds among the shapes that have a weight and are not barred. Nothing is barred: the plain draw.
 */
export function drawShape(w, rnd, bar) {
  const i = pickIndex(w, rnd);
  if (!bar.includes(i)) return i;
  const key = rnd();
  const at = rv(key, i);
  let best = -1;
  let bestAt = 2;
  let low = -1;
  let lowAt = 2;
  for (let j = 0; j < w.length; j++) {
    if (!(w[j] > 0) || bar.includes(j)) continue;
    const v = rv(key, j);
    if (v > at && v < bestAt) { best = j; bestAt = v; }
    if (v < lowAt) { low = j; lowAt = v; }
  }
  return best >= 0 ? best : low >= 0 ? low : i;
}

/** The weight of each shape for a style: the Ikeda likes the ring and the side strips. */
export function plainShapeWeights(style) {
  const base = [1, 1, 1, 1, 1, 1, 0.7, 0.5, 0.35, 0.7, 0.8, 0.7, 0.6, 0.5, 0.9, 0.9, 0.8, 0.9, 0.8];
  if (style === 'ikeda') return [6, 0.6, 1, 1, 1.2, 0.8, 0.6, 1.8, 0.3, 0.5, 0.6, 1, 0.6, 1.4, 0.2, 0.2, 0.2, 0.2, 0.2];
  if (style === 'type') return [0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]; // the block sits in the middle, so the whole frame holds it
  if (style === 'fisheye') return [0.5, 3, 0.3, 1, 0.2, 1.5, 2, 0, 0, 0.2, 0.5, 0, 0.2, 0, 1, 1.5, 0.2, 1, 0.2];
  if (style === 'kaleidoscope') return [1, 2, 1.2, 2, 0.4, 1.4, 1, 0.2, 1, 0.8, 1.6, 0.3, 0.8, 0.2, 1, 1, 1, 1, 1.2];
  if (style === 'swirl') return [0.8, 2, 0.6, 1, 0.3, 1.2, 1.5, 0, 0, 0.3, 0.8, 0, 0.2, 0, 1, 1.4, 0.3, 1, 0.3];
  if (style === 'tunnel') return [1.4, 2, 0.6, 1, 0.3, 1, 1.5, 0, 0.4, 0.4, 0.8, 0, 0.8, 0.3, 0.7, 1, 0.5, 0.8, 0.6];
  return base;
}

/** The two text styles take turns: a draw that lands on the text style shown last takes the other one (every style keeps
 * its weight, and no other draw moves); where `weights` has the other at 0 (an extra's avoid list) the draw is made again
 * among the rest. */
function turnOfText(i, lastText, weights, rnd) {
  if (lastText === null || STYLES[i] !== lastText) return i;
  const other = STYLES.indexOf(TEXT_STYLES.find((t) => t !== lastText));
  if (weights[other] > 0) return other;
  const rest = weights.slice();
  rest[i] = 0;
  return pickIndex(rest, rnd);
}

const pickIndex = (weights, rnd) => {
  let total = 0;
  for (const w of weights) total += w;
  let at = rnd() * total;
  for (let i = 0; i < weights.length; i++) {
    at -= weights[i];
    if (at < 0) return i;
  }
  return weights.length - 1;
};

/** How likely a section runs a lens at all (a quiet track, a quieter section: less). */
const CHANCE = { intro: 0.4, build: 0.7, drop: 1, break: 0.5 };

/**
 * The lens of the `index`-th pick of a seed: pure from the seed, the pick's number, the section, the text style shown
 * last (`lastText`, the rotation of the two text styles) and the music (`noisy` from `noisyOf`, `energy` 0 to 1). Returns `{ style, shape, pure, r }` (the
 * names, whether the Ikeda is pure black and white, the shape's size in screen heights) or null for
 * a pick that runs no lens. The Ikeda goes pure black and white for a drop on a noisy track.
 */
export function pickLens({
  seed = 0, index = 0, section = 'build', noisy = 0.3, energy = 0.5, detail = 1, lastText = null, bar = NO_SHAPES,
}) {
  const rnd = mulberry(hashStr(`lens:${seed}:${index}`) ^ Math.imul(index + 1, 2654435761));
  const chance = (CHANCE[section] ?? CHANCE.build) * (0.6 + 0.8 * noisy);
  if (rnd() >= chance) return null;
  const weights = styleWeights(section, noisy, energy, detail);
  return shapedLens(STYLES[turnOfText(pickIndex(weights, rnd), lastText, weights, rnd)], section, noisy, bar, rnd);
}

/** A lens of the style `style`: its shape and its size are drawn from `rnd`. */
function shapedLens(style, section, noisy, bar, rnd) {
  const shape = SHAPES[drawShape(shapeWeights(style), rnd, bar)];
  const pure = style === 'ikeda' && section === 'drop' && noisy > 0.55;
  const r = THIN.has(shape) ? 0.07 + 0.05 * rnd() : 0.16 + 0.14 * rnd();
  return { style, shape, pure, r };
}

/** The lens of the style `style` for the `index`-th pick (the shape and the size drawn for it from a
 * stream of its own): the VJ's choice among the ranked styles; today's pick keeps its own shape. */
export function lensOfStyle({
  seed = 0, index = 0, section = 'build', noisy = 0.3, style, bar = NO_SHAPES,
}) {
  return shapedLens(style, section, noisy, bar, mulberry(hashStr(`lensalt:${seed}:${index}:${style}`)));
}

/**
 * The styles in the seeded order of a pick, for the fresh-first choice: the first is `pickLens`'s
 * style, the others drawn by the style weights from a stream of their own. Empty where the pick runs
 * no lens.
 */
export function rankLenses({
  seed = 0, index = 0, section = 'build', noisy = 0.3, energy = 0.5, detail = 1, lastText = null, bar = NO_SHAPES,
}) {
  const first = pickLens({
    seed, index, section, noisy, energy, detail, lastText, bar,
  });
  if (!first) return [];
  const rnd = mulberry(hashStr(`lensrank:${seed}:${index}`));
  const weights = styleWeights(section, noisy, energy, detail);
  const rest = STYLES.filter((s) => s !== first.style && s !== lastText);
  const ranked = [first.style];
  while (rest.length) {
    const w = rest.map((s) => weights[STYLES.indexOf(s)]);
    ranked.push(rest.splice(pickIndex(w, rnd), 1)[0]);
  }
  return ranked;
}

/** How long a lens runs and rests, in bars, by section: `[run, rest]`, each `[least, most]`. */
const BARS = {
  intro: [[4, 8], [3, 8]],
  build: [[4, 8], [1, 4]],
  drop: [[2, 6], [1, 2]],
  break: [[4, 8], [2, 6]],
};

/** How far a build's tension (0 to 1) tightens a lens's size. */
const TENSION_TIGHT = 0.3;

/** The toon style's stay against the others' (a look run: a bit too busy): about half. */
const TOON_STAY = 0.5;

/** How many bars a lens of `style` runs in `section`, `u` (0 to 1) the pick's draw; at least one. */
export function stayBars(style, section, u) {
  const [lo, hi] = (BARS[section] ?? BARS.build)[0];
  const bars = lo + (hi - lo) * u;
  return Math.max(1, Math.round(style === 'toon' ? bars * TOON_STAY : bars));
}

/** Where a slot's envelope heads (0 to 1): 0 for a lens that is off, in Calm or muted (`live` false), or under a main
 * moment (`mainBusy`) or, for an extra lens, a hit (`accentBusy`); a glitch style under a live VJ follows the snare's
 * `burst`; else 1. */
function goalOf(st, live, mainBusy, accentBusy, vj, k, burst) {
  if (!live || !st.on || mainBusy || accentBusy) return 0;
  if (vj && isGlitchStyle(st.name)) return k > 0 ? burst : 0;
  return 1;
}

/** The grid a lens enters and leaves on: bars from its section's entry (a section's entry is bar 0). */
export const GRID_BARS = CADENCE.gridBars;

/** The picks tried at a grid bar before the next one: a pick can be "no lens" (a section's chance), and the next grid bar is
 * a whole step away. Only a section that mostly has a lens (build, drop) retries; an intro or a break draws once, so its
 * chance keeps its meaning. */
const gridTries = (section) => ((CHANCE[section] ?? CHANCE.build) >= 0.7 ? 3 : 1);

/** `bars` (a run's or a rest's length) on the grid: whole steps of `GRID_BARS`, at least one, and one more with the
 * chance `0.25` of `u` (0 to 1, a seeded draw): so a lens runs 8 bars or sometimes 16, and rests the same. */
export function onGridBars(bars, u) {
  return GRID_BARS * Math.max(1, Math.round(bars / GRID_BARS) + (u < 0.25 ? 1 : 0));
}

/** A rest on the grid: whole steps of `GRID_BARS`, none at all for a short one (the next lens then takes over on the grid
 * bar the last one leaves on). `bars` is the rest's length before the grid; a seeded draw `u` (0 to 1) rounds it up or
 * down, so the rests keep their average. */
export function restBars(bars, u) {
  return GRID_BARS * Math.floor(bars / GRID_BARS + u);
}

/** How many bars a lens of `style` runs in `section` (`u` 0 to 1 the pick's draw, `scale` shortens it) on the grid: 8, or
 * 16 on a seeded draw of `u`. The toon, the busiest style, is always the one step of 8. */
export function runBars(style, section, u, scale = 1) {
  return onGridBars(stayBars(style, section, u) * scale, style === 'toon' ? 1 : (u * 7.7) % 1);
}

/** The most lenses a section of this music may show at once (slot 1 included): one main and at most one accent. A calm
 * section and a breakdown one, a build one or two, a drop two (one for a sparse, quiet one), drawn once from `u` (0 to 1,
 * the section's seeded draw). */
export function lensCount({
  section = 'build', noisy = 0.3, energy = 0.5, u = 0.5,
}) {
  const dense = clamp(0.5 * energy + 0.5 * noisy);
  if (section === 'drop') return u < 0.25 + 0.7 * dense ? 2 : 1;
  if (section === 'build') return u < 0.25 + 0.5 * energy ? 2 : 1;
  return 1;
}

/** The lens of an extra slot (2 or 3) for its `index`-th pick: a style not in `avoid` (the styles already
 * on), a shape that is not the sphere's, the whole frame's or a pure Ikeda; pure from the seed, the slot,
 * the pick's number, the text style shown last (`lastText`) and the music. */
export function pickExtraLens({
  seed = 0, slot = 1, index = 0, section = 'build', noisy = 0.3, energy = 0.5, avoid = [], detail = 1, lastText = null, bar = NO_SHAPES,
}) {
  const rnd = mulberry(hashStr(`lensx:${seed}:${slot}:${index}`));
  const weights = styleWeights(section, noisy, energy, detail).map((w, i) => (avoid.includes(STYLES[i]) ? 0 : w));
  weights[0] *= 0.4;
  // a style whose only shape an extra never takes (the type: the whole frame) is not drawn in an extra slot
  for (let i = 0; i < STYLES.length; i++) if (!EXTRA_STYLES[i]) weights[i] = 0;
  const style = STYLES[turnOfText(pickIndex(weights, rnd), lastText, weights, rnd)];
  const shapes = shapeWeights(style).map((w, i) => (EXTRA_NOT.has(SHAPES[i]) ? 0 : w));
  const shape = SHAPES[drawShape(shapes, rnd, bar)];
  const r = THIN.has(shape) ? 0.07 + 0.05 * rnd() : 0.14 + 0.12 * rnd();
  return { style, shape, pure: false, r };
}

/** The shapes an extra slot never takes: they would sit on the sphere under slot 1's ring or cover the
 * frame whole. */
const EXTRA_NOT = new Set(['ring', 'sphere', 'full']);

/** Per style number: whether an extra slot can draw it (the style has a shape with a weight that the extras take; the type has
 * only the whole frame, so it is slot 1's alone). */
const EXTRA_STYLES = Object.freeze(STYLES.map((style) => plainShapeWeights(style).some((w, j) => w > 0 && !EXTRA_NOT.has(SHAPES[j]))));

/** How much of the seeded motion's reach the energy and the beat give: see `stepMotion`. */
const ACCENT_DECAY = 3.5;

/** A lens's motion record: the phases and offsets `stepMotion` moves, with the amplitudes `seedMotion` draws. */
export function createMotion() {
  return {
    pulse: 0.15, travel: 2, spin: 2, hop: 0.1, turn: 1, ang: 0, dir: 1,
    tp: 0, sp: 0, jumps: 0, jx: 0, jy: 0, jr: 0, js: 0, size: 1,
  };
}

/** Draw a lens's motion amplitudes from `rnd` (seeded per pick, so per lens and per song) and start it over:
 * `pulse` the size's bounce on a beat, `travel` and `spin` how much the energy speeds the drift and the turn,
 * `hop` and `turn` the jump of an accent, `ang` its first direction, `dir` the spin's. */
export function seedMotion(m, rnd) {
  m.pulse = 0.1 + 0.2 * rnd();
  m.travel = 1.2 + 2.3 * rnd();
  m.spin = 1.2 + 2.8 * rnd();
  m.hop = 0.07 + 0.11 * rnd();
  m.turn = 0.6 + 1.4 * rnd();
  m.ang = TAU * rnd();
  m.dir = rnd() < 0.5 ? -1 : 1;
  m.tp = 0;
  m.sp = 0;
  m.jumps = 0;
  m.jx = 0;
  m.jy = 0;
  m.jr = 0;
  m.js = 0;
  m.size = 1;
  return m;
}

/**
 * Move a lens's motion `dt` seconds on (nothing allocates). `input`: `kick` (0 to 1, the beat's hit),
 * `energy` (0 to 1), `accent` (the amplitude of a `vj-accent` in this step, 0 for none), `k` (the motion
 * level: 1 Full, 0.5 Calm halves everything new, 0 Still adds none). Writes `m.size` (the shape's size
 * factor: a bounce on every beat), `m.tp` and `m.sp` (the drift's and the turn's phases, which run faster
 * with the energy), and the jump of an accent: `m.jx`, `m.jy` (a hop of the centre in the picture's
 * heights, in a direction that turns by the golden angle each time), `m.jr` (a spin kick) and `m.js` (a
 * size burst), all dying away in about half a second.
 */
export function stepMotion(m, dt, {
  kick = 0, energy = 0.5, accent = 0, k = 1,
}) {
  const e = clamp(energy) * k;
  m.tp += dt * (1 + m.travel * e);
  m.sp += dt * (1 + m.spin * e);
  if (accent > 0 && k > 0) {
    const a = clamp(accent);
    const ang = m.ang + m.jumps * 2.39996323;
    m.jumps++;
    m.jx += Math.cos(ang) * m.hop * a * k;
    m.jy += Math.sin(ang) * m.hop * a * k;
    m.jr += m.dir * m.turn * a * k;
    m.js += 0.3 * a * k;
  }
  const f = Math.exp(-dt * ACCENT_DECAY);
  m.jx *= f;
  m.jy *= f;
  m.jr *= f;
  m.js *= f;
  m.size = Math.min(1.6, 1 + m.pulse * clamp(kick) * k + m.js);
  return m;
}

/** Put a lens's centre on its drift: a slow wander (its phase `m.tp` runs faster with the energy) plus the
 * hop of an accent, kept in the picture. */
function drift(st, m, a, b, dir) {
  st.cx = clamp(0.5 + 0.22 * Math.sin(m.tp * 0.17 * dir + a * 6.28) + m.jx, 0.08, 0.92);
  st.cy = clamp(0.5 + 0.16 * Math.sin(m.tp * 0.23 + b * 6.28) + m.jy, 0.08, 0.92);
}

/** A lens's angle: its own start, a turn that runs faster with the energy, and an accent's kick. The spiral
 * turns by its own arms (`shapeSdf`), so it takes no steady turn: that would hide its reversals. */
function turnOf(st, m, b, c, dir) {
  const steady = st.shapeName === 'spiral' ? 0 : dir * m.sp * 0.35 * (0.5 + b);
  return steady + c * 6.28 + m.jr;
}

/** How fast the lenses' measure of the music's density follows it (e-folds a second: about a bar). */
const DENSE_RATE = 0.8;

/** How long an extra slot rests between lenses, in bars: `[least, most]`. */
const EXTRA_REST = [1, 3];

/** What a lens tells the shader, with none on show. */
const atRest = () => ({
  style: 1, shape: 8, amt: 0, pure: 0, r: 0.2, cx: 0.5, cy: 0.5, rot: 0, ph: 0, pulse: 0, sd: 0,
  on: false, name: null, shapeName: null, form: createForm(), axes: 1, axesGoal: 1, fold: 1, tiles: createTiles(), panes: createPanes(), narrow: 1, far: Infinity,
});

/**
 * The director: slot 1 runs one lens after another, the extra slots follow the music's count (`lensCount`).
 * A section's entry starts a new run of picks; a lens runs for a few bars, rests for a few, and the next pick follows, each starting and stopping on a bar's start
 * (the `bar` input; a bar and a quarter of seconds stands in when none arrives). A full-frame lens
 * lasts one bar. It is off in Calm and while muted or paused. `force` keeps one style and shape on
 * (the debug switch). `state` is read by the shader: `{ style, shape, amt, pure, r, cx, cy, rot, ph,
 * pulse, sd }` (the numbers of STYLES and SHAPES; `cx`, `cy` the shape's centre in the picture, y up,
 * for the shapes that are not on the sphere).
 */
export function createLens() {
  const state = atRest();
  const run = {
    seed: 0, index: 0, section: null, bars: 0, rest: 0, since: 0, age: 0, noisy: 0.3, dir: 1, a: 0, b: 0,
    c: 0, forced: null, anchor: null, r: 0.2, m: createMotion(), count: 1, want: 0, rung: 3, mi: { kick: 0, energy: 0.5, accent: 0, k: 1 },
    gridBar: -1, pending: null, burst: createBurst(), restPlan: 0, detail: 1, axes: 1, lastForm: null, lastForm2: null, formRnd: null, morphClock: false,
    fd: {
      ph: 0, kick: 0, bass: 0.3, mid: 0.3, energy: 0.5,
    },
    bar: [],
    lastText: null,
    dense: null, loudIn: { flux: 0 }, hitsIn: { energy: 0.5, kick: 0 },
  };
  // slots 2 and 3: each a lens of its own (state as the shader reads it), its run counted in bars
  const makeExtra = (slot) => ({
    slot,
    state: atRest(),
    m: createMotion(), bars: 0, rest: 0, restPlan: 0, index: 0, age: 0, dir: 1, a: 0, b: 0, c: 0, r: 0.2,
    lastForm: null, lastForm2: null, formRnd: null, bar: [],
  });
  const extras = [makeExtra(1), makeExtra(2)];
  // the passages in which the lens plays the beat (layers/lens-rhythm.js)
  const beatPlay = createLensPlay({
    STYLES, SHAPES, FORM_SHAPES, startForm, fitShape,
  });
  let hushed = false;
  let clearedFor = 0; // the drop (vj/drop-room.js) the lenses made way for

  /** A rest on the grid, in bars, drawn from `u` (0 to 1) in `range` (`[least, most]`), shorter for a noisy track; the draw
   * is made when a run starts, so the plan knows whether the next lens follows at once. */
  const restOf = (u, range) => restBars((range[0] + (range[1] - range[0]) * u) * (1.3 - 0.6 * run.noisy), (u * 9.1) % 1);

  /** A stream of its own for a pick and a salt, made only when a pick is made (never per frame). */
  const rngFor = (salt) => mulberry(hashStr(`${salt}:${run.seed}:${run.index}`) + 1);

  /** The axes of the kaleidoscope for a slot (0 the main one): the section's draw, each slot a different one of the six. */
  const axesOf = (slot) => 1 + ((run.axes - 1 + 2 * slot) % 6);

  /** The form a slot draws now (the end a morph is heading to), or null: a form record that is not on, or a lens that is
   * hidden, shows nothing. `drawnFrom` is the end a morph in flight is leaving, else null. */
  const drawnForm = (st) => (st.form.on && (st.on || st.amt > 0) ? shownForm(st.form) : null);
  const drawnFrom = (st) => (st.form.on && (st.on || st.amt > 0) && st.form.morphing ? st.form.shapeA : null);

  /** What a record `rec` (the run's, or an extra's) drew last: the form shown, and while a morph was in flight the one it was
   * leaving too (a lens that ends mid-morph showed both). */
  function noteForm(rec, f) {
    rec.lastForm = shownForm(f);
    rec.lastForm2 = f.morphing ? f.shapeA : null;
  }

  /** The shape numbers a pick of a slot must not draw (`out`, filled in place): the forms the record `rec` drew last (both ends
   * of a morph that was in flight) and the forms the other two slots (`a`, `b`: states) show now, both ends of theirs too, so no
   * form comes twice in a row, nor on two slots. */
  function barOf(out, rec, a, b) {
    out.length = 0;
    if (rec.lastForm !== null) out.push(SHAPES.indexOf(rec.lastForm));
    if (rec.lastForm2 !== null) out.push(SHAPES.indexOf(rec.lastForm2));
    for (const st of [a, b]) {
      const f = drawnForm(st);
      if (f !== null) out.push(SHAPES.indexOf(f));
      const g = drawnFrom(st);
      if (g !== null) out.push(SHAPES.indexOf(g));
    }
    return out;
  }

  /** The other extra slot. */
  const otherExtra = (x) => (x === extras[0] ? extras[1] : extras[0]);

  /** Where the kaleidoscope's axes are at a pick's start: the slot's, at once (the lens fades in with them). */
  function latchAxes(st, slot) {
    st.axesGoal = axesOf(slot);
    st.axes = st.axesGoal;
    st.fold = 1;
  }

  /** The axes of a slot ease to their goal over a beat: the fold goes down, the axes change at 0, the fold comes up. */
  function easeAxes(st, dt, bpm) {
    const rate = Math.max(40, bpm) / 30;
    if (st.axes !== st.axesGoal) {
      st.fold -= dt * rate;
      if (st.fold <= 0) {
        st.fold = 0;
        st.axes = st.axesGoal;
      }
    } else if (st.fold < 1) {
      st.fold = Math.min(1, st.fold + dt * rate);
    }
  }

  /** Start the form record of a slot on `shape` (a name; a shape the outline does not draw leaves it off). `rnd` is a
   * stream of the pick's own, made once for the pick. */
  function startFormOf(st, shape, rnd) {
    const form = FORM_SHAPES.includes(shape) ? shape : null;
    startForm(st.form, form, st.sd, 8 + Math.floor(rnd() * 17));
  }

  /** The form a slot shows now (the end a morph is heading to), kept as the one the next pick must not repeat. */
  const shownForm = (f) => (f.morphing ? f.shapeB : f.shapeA);

  /** Start slot 1 on `pick`: its spins and offsets from `rnd`, its motion from `motion` (a stream of its own, so the
   * run lengths drawn from `rnd` after it stay as they were). */
  function setPick(pick, rnd, motion = rnd) {
    state.on = true;
    // a glitch lens that takes over from another on the same bar starts with no strength: it is shown only with a snare
    if (isGlitchStyle(pick.style)) state.amt = 0;
    state.name = pick.style;
    if (TEXT_STYLES.includes(pick.style)) run.lastText = pick.style;
    state.shapeName = pick.shape;
    state.style = STYLES.indexOf(pick.style);
    state.shape = SHAPES.indexOf(pick.shape);
    state.pure = pick.pure ? 1 : 0;
    state.r = pick.r;
    run.r = pick.r;
    run.age = 0;
    run.dir = rnd() < 0.5 ? -1 : 1;
    run.a = rnd();
    run.b = rnd();
    run.c = rnd();
    state.sd = rnd();
    fitShape(state, pick.shape, pick.r, state.sd);
    seedMotion(run.m, motion);
    run.formRnd = rngFor('lens-form');
    startFormOf(state, pick.shape, run.formRnd);
    if (state.form.on) noteForm(run, state.form);
    latchAxes(state, 0);
  }

  /** The names of the styles on now, in every slot. */
  const styleNames = () => [state, extras[0].state, extras[1].state].filter((x) => x.on || x.amt > 0).map((x) => x.name);

  const shownByExtra = (name) => extras.some((x) => (x.state.on || x.state.amt > 0) && x.state.name === name);

  /** The lens slot 1 starts for `args`: the pick, the one a count asked for, the VJ's fresh style, cleared of the
   * styles `taken` (names) shows (`extrasShow(name)`: whether an extra slot shows it). Nothing is kept: the step's pick
   * and `predict` both ask it. */
  function slotOnePick(args0, vj, taken, extrasShow, last = run.lastText) {
    const args = { ...args0, lastText: last };
    let from = args; // what the pick came from (the count's fallback draws from another section and number)
    let pick = pickLens(args);
    // a count asked for keeps the first lens on too
    for (let tries = 1; !pick && run.want && tries < 12; tries++) {
      const alt = { ...args, section: 'drop', index: args.index + tries };
      pick = pickLens(alt);
      if (pick) from = alt;
    }
    if (pick && vj) {
      const ranked = rankLenses(from);
      const style = ranked.length ? vj.fresh('lens', ranked) : pick.style;
      if (style !== pick.style) pick = lensOfStyle({ ...from, style });
    }
    if (pick && extrasShow(pick.style)) {
      const style = rankLenses(from).find((x) => !taken.includes(x));
      if (style) pick = lensOfStyle({ ...from, style });
    }
    return pick;
  }

  /** Start the extra slot `x` on a lens (a pick, never per frame). */
  function pickExtra(x, section, energy) {
    const index = x.index++;
    const pick = pickExtraLens({
      seed: run.seed, slot: x.slot, index, section, noisy: run.noisy, energy, avoid: styleNames(), detail: run.detail, lastText: run.lastText, bar: barOf(x.bar, x, state, otherExtra(x).state),
    });
    const rnd = mulberry(hashStr(`lensx-run:${run.seed}:${x.slot}:${index}`) + 1);
    const st = x.state;
    st.on = true;
    if (isGlitchStyle(pick.style)) st.amt = 0;
    st.name = pick.style;
    if (TEXT_STYLES.includes(pick.style)) run.lastText = pick.style;
    st.shapeName = pick.shape;
    st.style = STYLES.indexOf(pick.style);
    st.shape = SHAPES.indexOf(pick.shape);
    st.pure = 0;
    st.r = pick.r;
    x.r = pick.r;
    x.age = 0;
    x.dir = rnd() < 0.5 ? -1 : 1;
    x.a = rnd();
    x.b = rnd();
    x.c = rnd();
    st.sd = rnd();
    fitShape(st, pick.shape, pick.r, st.sd);
    x.formRnd = mulberry(hashStr(`lensx-form:${run.seed}:${x.slot}:${index}`) + 1);
    startFormOf(st, pick.shape, x.formRnd);
    if (st.form.on) noteForm(x, st.form);
    latchAxes(st, x.slot);
    const u = rnd();
    x.bars = runBars(pick.style, section, u, 0.75);
    x.restPlan = restOf(rngFor(`lensx-rest${x.slot}`)(), EXTRA_REST);
    seedMotion(x.m, mulberry(hashStr(`lensx-motion:${run.seed}:${x.slot}:${index}`) + 1));
  }

  /** The extra slots on a bar's start: run out, rest, and start again while the count allows. */
  function stepExtras(section, energy, onGrid) {
    for (const x of extras) {
      const wasOn = x.state.on;
      if (x.state.on) {
        if (--x.bars <= 0) {
          x.state.on = false;
          x.rest = run.want ? 0 : x.restPlan;
        }
      }
      if (!x.state.on && (wasOn ? run.want > 0 || x.rest <= 0 : --x.rest <= 0)) {
        // a rung given up (the budget's `lenses`) stops new extras only: a running one finishes; a lens starts on the grid
        if ((run.want || run.count) > x.slot && x.slot < run.rung && (run.want || onGrid)) pickExtra(x, section, energy);
        else x.rest = 1;
      }
    }
  }

  // the plan of the next pick, and the names of the styles on at that bar (scratch of `predict`)
  const next = new Int8Array(3).fill(-1);
  const gone = [null, null, null];
  /** Whether a slot's lens is still drawn after the envelope has fallen by `fade` (the envelope's own floor). */
  const shownAt = (st, fade) => st.on || st.amt * fade >= 0.003;
  const shownAhead = (name) => gone[1] === name || gone[2] === name;

  /**
   * Write `next`: when a slot starts a lens at the coming bar, the styles every slot then draws (a running lens
   * keeps its style, one that rests draws none); else all -1. It asks the pick's own functions, in the step's
   * order, with the music as it is now and the styles on after this bar (the ones running or still fading at the
   * bar, `wait` seconds on). Made on a bar's start
   * and on a section's entry, never per frame. A section that begins on the pick's own bar, the music's drift
   * across the bar and the VJ's own choice may change the pick: that bar then draws what it always did.
   */
  function predict(energy, vj, live, wait) {
    next.fill(-1);
    if (!live || run.forced || run.section === null) return;
    const slotOn = state.on;
    const fade = Math.exp(-7 * wait); // the envelope's fall to the coming bar
    gone[0] = shownAt(state, fade) ? state.name : null;
    gone[1] = shownAt(extras[0].state, fade) ? extras[0].state.name : null;
    gone[2] = shownAt(extras[1].state, fade) ? extras[1].state.name : null;
    let any = false;
    let last = run.lastText;
    next[0] = shownAt(state, fade) ? state.style : -1;
    const nextOnGrid = (run.gridBar + 1) % GRID_BARS === 0;
    if (slotOn ? run.bars <= 1 && (run.want > 0 || (run.restPlan <= 0 && nextOnGrid)) : run.rest <= 1 && (run.want || nextOnGrid)) {
      let pick = null;
      for (let tries = 0; !pick && tries < (run.want ? 1 : gridTries(run.section)); tries++) {
        pick = slotOnePick({
          seed: run.seed, index: run.index + (slotOn ? 1 : 0) + tries, section: run.section, noisy: run.noisy, energy, detail: run.detail, bar: barOf(run.bar, run, extras[0].state, extras[1].state),
        }, vj, gone, shownAhead, last);
      }
      if (pick) {
        if (TEXT_STYLES.includes(pick.style)) last = pick.style;
        next[0] = STYLES.indexOf(pick.style);
        gone[0] = pick.style;
        any = true;
      }
    }
    for (let k = 0; k < 2; k++) {
      const x = extras[k];
      const st = x.state;
      next[x.slot] = shownAt(st, fade) ? st.style : -1;
      const starts = st.on ? x.bars <= 1 && (run.want > 0 || (x.restPlan <= 0 && nextOnGrid)) : x.rest <= 1 && (run.want || nextOnGrid);
      if (starts && (run.want || run.count) > x.slot && x.slot < run.rung) {
        const pick = pickExtraLens({
          seed: run.seed, slot: x.slot, index: x.index, section: run.section, noisy: run.noisy, energy, avoid: gone, detail: run.detail, lastText: last, bar: barOf(x.bar, x, state, otherExtra(x).state),
        });
        next[x.slot] = STYLES.indexOf(pick.style);
        if (TEXT_STYLES.includes(pick.style)) last = pick.style;
        gone[x.slot] = pick.style;
        any = true;
      }
    }
    if (!any) next.fill(-1);
  }

  /** The envelope of a slot toward `goal` (0 to 1): up in a tenth of a second, down in a third. */
  function envelope(st, goal, dt) {
    st.amt += (goal - st.amt) * (1 - Math.exp(-dt * (goal > st.amt ? 14 : 7)));
    if (st.amt < 0.003 && goal === 0) st.amt = 0;
  }

  /** The lenses make way for a passage: what runs leaves, and nothing starts until it is over. */
  function makeWay() {
    state.on = false;
    run.bars = 0;
    run.rest = 0;
    run.pending = null;
    for (const x of extras) {
      x.state.on = false;
      x.bars = 0;
      x.rest = 1;
    }
  }

  /** The voice of a passage that is the lens's, or null. */
  const voiceOfLens = (rhythm) => {
    if (!rhythm?.on) return null;
    for (const v of rhythm.voices) if (v.lead === 'lens') return v;
    return null;
  };

  return {
    state,
    next,
    /** The styles the coming passage draws, for the chain to compile ahead. */
    ahead: beatPlay.plans,
    /** A seed's start: nothing carried over. */
    reset(seed = 0) {
      Object.assign(run, {
        seed, index: 0, lastText: null, section: null, bars: 0, rest: 0, restPlan: 0, since: 0, age: 0, noisy: 0.3, gridBar: -1, pending: null,
        lastForm: null, lastForm2: null, formRnd: null, detail: 1, dense: null,
      });
      run.axes = 1 + Math.floor(mulberry(hashStr(`lens-axes0:${seed}`))() * 6);
      latchAxes(state, 0);
      state.form.on = false;
      state.tiles.on = false;
      state.panes.on = false;
      run.burst.reset();
      Object.assign(state, { amt: 0, on: false, pulse: 0, name: null, shapeName: null });
      run.count = 1;
      next.fill(-1);
      for (const x of extras) {
        Object.assign(x, {
          bars: 0, rest: 0, index: 0, age: 0, lastForm: null, lastForm2: null, formRnd: null,
        });
        x.state.form.on = false;
        x.state.tiles.on = false;
        x.state.panes.on = false;
        latchAxes(x.state, x.slot);
        Object.assign(x.state, { amt: 0, on: false, pulse: 0, name: null, shapeName: null });
      }
    },
    /** The lenses kept on at once (1 to 3; `debug.js`'s `lenses:<n>`), or 0 for the music's count. */
    want(n = 0) {
      run.want = n >= 1 ? Math.min(3, n) : 0;
    },
    /** Keep the forms morphing by the time `t` of the step alone (`holdForm`; the debug word `formmorph:1`): a still has no beat
     * events to advance a morph and no history. */
    holdMorph(on = false) {
      run.morphClock = on;
    },
    /** The rung the post chain draws the extra slots at: the budget's `rung` (the slots drawn at once, 3, 2, 1), or
     * more while an extra lens is still running or fading out, so a rung given up applies at the next start. */
    drawRung(rung = 3) {
      let r = rung;
      for (const x of extras) if (x.state.on || x.state.amt > 0) r = Math.max(r, x.slot + 1);
      return r;
    },
    /** The lens states of slots 2 and 3 (the same records every frame). */
    slots: [extras[0].state, extras[1].state],
    /** Keep `style` and `shape` (names) on, with the Ikeda pure black and white when `pure`, the
     * drifting shapes at `anchor` (`{ x, y }`, y up) when given; `null`, `null` to let the music
     * choose again. */
    force(style, shape, pure = false, anchor = null) {
      const was = run.forced;
      next.fill(-1);
      run.forced = style || shape ? { style: style ?? 'ikeda', shape: shape ?? 'ring' } : null;
      if (was && !run.forced) {
        // released: the lens runs out in a bar or two, then the music chooses
        run.bars = 2;
        run.section = 'build';
        run.anchor = null;
      }
      if (run.forced) {
        const j = SHAPES.indexOf(run.forced.shape);
        if (STYLES.indexOf(run.forced.style) < 0 || j < 0) {
          run.forced = null;
          return;
        }
        run.anchor = anchor;
        setPick({
          style: run.forced.style, shape: run.forced.shape, pure, r: j === 7 || j === 13 ? 0.09 : 0.22,
        }, mulberry(7));
        run.bars = Infinity;
      }
    },
    /**
     * Move on `dt` seconds. `input`: `section`, `bpm`, `energy`, `flat`, `flux` (the music),
     * `entered` (a section's entry in these frames), `bar` (a bar starts in these frames), `calm`,
     * `mute` (muted or paused), `kick` (0 to 1, the beat's hit), `sphere`: `{ x, y, r }` the
     * sphere's place in the picture (y up, r in screen heights) or null, `vj` (the live VJ's state: a
     * build's tension tightens the shape, its fresh-first choice and swaps pick the style) and `events`
     * (this step's, for the VJ's `vj-swap` of `lens`; the forms read the `kick` and `beat` events) and `rung` (the budget's `lenses` rung: no
     * extra starts at a slot past it), `bass` (0 to 1: the drop's wobble), `mid` (0 to 1: the forms' breathing), `detail` (0 or 1, `detailOf` the world on show) and `t` (the frame's time, for `holdMorph` only),
     * `hits` (the events the mosaic's tiles and the panes answer: the song's own kicks and snares, also while `events` are a cable's), `height` the
     * picture's in pixels (what is laid in whole pixels goes by it; 0: not known),
     * `rhythm` (vj/rhythm.js's `out`, or null: none): its passages take the lenses over, in a picture `aspect` times as wide as tall.
     */
    step(dt, {
      rhythm = null, aspect = 1.6,
      section = 'build', bpm = 120, energy = 0.5, flat = 0.2, flux = 0, entered = false, bar = false,
      calm = false, mute = false, kick = 0, sphere = null, vj = null, events = null, hits = events, height = 0, rung = 3, bass = 0.3, mid = 0.3, detail = 1, t = 0, main = false,
    }) {
      run.rung = rung;
      run.detail = detail;
      const noisy = noisyOf(flat, flux);
      run.noisy += (noisy - run.noisy) * nearTo(dt, 0.4);
      const barS = 240 / Math.max(40, bpm);
      run.since += dt;
      const barNow = bar || run.since > barS * 1.25;
      if (barNow) run.since = 0;
      let began = false;
      // the passage and the clean bars after it are the rhythm's
      const hush = rhythm !== null && rhythm.hush && !run.forced;
      if (rhythm !== null) beatPlay.ready(rhythm, detail, rung, vj);
      if (hush && !hushed) makeWay();
      else if (!hush && hushed) beatPlay.stop();
      hushed = hush;
      // a drop's first bars are the scene's: the lenses are gone on its hit, and the bar they may come back on is the first of their grid
      const room = vj?.room ?? null;
      const kept = room !== null && room.alone && !run.forced;
      if (kept && room.no !== clearedFor) {
        clearedFor = room.no;
        makeWay();
        state.amt = 0;
        for (const x of extras) x.state.amt = 0;
      }
      if (!run.forced) {
        if (entered || run.section === null) {
          began = entered; // a seed's first step (no section yet) predicts nothing: its first pick comes on the first bar
          run.section = section;
          run.index++;
          state.on = false;
          run.bars = 0;
          run.rest = 0;
          // a section's entry draws the kaleidoscope's axes: a lens on eases to them, a pick after takes them at its start
          if (entered) {
            run.axes = 1 + Math.floor(rngFor('lens-axes')() * 6);
            state.axesGoal = axesOf(0);
            for (const x of extras) x.state.axesGoal = axesOf(x.slot);
          }
          run.gridBar = -1; // the entry is the grid's bar 0: the first bar start from here is on it
          run.pending = null;
          run.count = lensCount({
            section: run.section, noisy: run.noisy, energy, u: rngFor('lens-count')(),
          });
          // a count that shrinks (a breakdown) lets the extra lenses out at once: the scene and one accent are what is left
          for (const x of extras) {
            if (x.slot < run.count || !x.state.on) continue;
            x.state.on = false;
            x.bars = 0;
            x.rest = GRID_BARS;
          }
        }
        if (barNow) {
          run.gridBar++;
          const wasOn = state.on;
          if (state.on) {
            run.bars--;
            if (run.bars <= 0) {
              state.on = false;
              run.rest = run.want ? 0 : run.restPlan;
              run.index++;
            }
          }
          // a lens just run out is replaced at once only where a count is asked for; a lens starts on the grid
          if (!hush && !kept && !state.on && (wasOn ? run.want > 0 || run.rest <= 0 : --run.rest <= 0) && (run.want || run.gridBar % GRID_BARS === 0)) {
            const args = {
              seed: run.seed, index: run.index, section: run.section, noisy: run.noisy, energy, detail: run.detail, bar: barOf(run.bar, run, extras[0].state, extras[1].state),
            };
            let pick = slotOnePick(args, vj, styleNames(), shownByExtra);
            // no lens for this pick: the next picks are tried at once (the next grid bar is a step away)
            for (let tries = 1; !pick && !run.want && tries < gridTries(run.section); tries++) {
              run.index++;
              args.index = run.index;
              pick = slotOnePick(args, vj, styleNames(), shownByExtra);
            }
            if (pick && vj) vj.seen('lens', pick.style);
            if (pick) {
              const rnd = rngFor('lens-run');
              setPick(pick, rnd, rngFor('lens-motion'));
              // a lens that takes over on the bar the last one leaves fades in from nothing: style, shape and place never swap at full strength
              if (wasOn) state.amt = 0;
              // a full frame covers the whole scene: one bar
              const u = rnd();
              run.bars = pick.shape === 'full' ? 1 : runBars(pick.style, run.section, u);
              run.restPlan = restOf(rngFor('lens-rest')(), (BARS[run.section] ?? BARS.build)[1]);
            } else {
              // no lens for these picks: look again with the next pick, on the grid
              run.index++;
              run.rest = GRID_BARS;
            }
          }
        }
      }
      if (barNow || run.forced) {
        if (run.forced) run.count = run.want || 1;
        if (barNow && !hush && !kept) stepExtras(run.section ?? section, energy, run.gridBar % GRID_BARS === 0);
      }
      if (kept) run.gridBar = -1;
      if (hush || (kept && !within(room.beat, DROP.alone - 4))) next.fill(-1);
      else if (barNow || began) predict(energy, vj, !calm && !mute, Math.max(0, barS - run.since));
      else if (calm || mute) next.fill(-1);
      // the VJ's swap: the style it names, with its own shape, until the lens's next pick; it enters on the grid, so
      // one that arrives between two grid bars waits for the next
      let swapped = false;
      if (vj && !run.forced) {
        if (events) {
          for (const e of events) {
            if (hush || e.type !== 'vj-swap' || e.cat !== 'lens' || !STYLES.includes(e.item)) continue;
            run.pending = e.item;
          }
        }
        if (run.pending !== null && barNow && run.gridBar % GRID_BARS === 0) {
          // checked here, when the swap applies: an extra may have taken the style since, or it may be the text style
          // shown last
          if (shownByExtra(run.pending) || run.pending === run.lastText) run.pending = null;
        }
        if (run.pending !== null && barNow && run.gridBar % GRID_BARS === 0) {
          const pick = lensOfStyle({
            seed: run.seed, index: run.index, section: run.section ?? section, noisy: run.noisy, style: run.pending, bar: barOf(run.bar, run, extras[0].state, extras[1].state),
          });
          run.pending = null;
          setPick(pick, rngFor('lens-run'), rngFor('lens-motion'));
          const u = rngFor('lens-run')();
          run.bars = pick.shape === 'full' ? 1 : runBars(pick.style, run.section ?? section, u);
          run.restPlan = restOf(rngFor('lens-rest')(), (BARS[run.section ?? section] ?? BARS.build)[1]);
          run.rest = 0;
          swapped = true;
        }
      }
      // a swap changes what runs and when the next pick comes: the plan is made again
      if (swapped) predict(energy, vj, !calm && !mute, Math.max(0, barS - run.since));
      const live = !calm && !mute;
      // the motion: Full 1, Calm 0.5, Still 0 (the V's level)
      const k = vj ? clamp(vj.level ?? 1) : 1;
      // the glitch family follows the snare: its burst rises on a hit and falls away, and the lens is on only with it
      let snare = 0;
      if (events) for (const e of events) if (e.type === 'snare') snare = Math.max(snare, e.amp ?? 1);
      const burst = run.burst.step(dt, live && k > 0 ? snare : 0);
      // the focus: a moment, a warp or a journey is the main thing on screen, so the lenses give way to it; a hit is the
      // accent, so the extra lenses do
      const mainBusy = main || (vj ? Boolean(vj.moment?.kind || vj.warp?.kind || vj.journey?.kind) : false); // main: the cover hangs in the air
      const accentBusy = vj ? Boolean(vj.hit?.kind) : false;
      envelope(state, goalOf(state, live, mainBusy, false, vj, k, burst), dt);
      if (run.forced && !vj && dt === 0) state.amt = 1; // a still (no VJ, no time) shows a lens a debug word holds
      let accent = 0;
      if (events) for (const e of events) if (e.type === 'vj-accent') accent = Math.max(accent, e.amp ?? 0);
      const motion = run.mi;
      motion.kick = kick;
      motion.energy = energy;
      motion.accent = accent;
      motion.k = k;
      stepMotion(run.m, dt, motion);
      run.age += dt;
      state.ph = run.age * 0.7 + run.a * 6.28;
      state.pulse = clamp(kick);
      const fd = run.fd;
      fd.ph = state.ph;
      fd.kick = clamp(kick);
      fd.bass = clamp(bass);
      fd.mid = clamp(mid);
      fd.energy = clamp(energy);
      const kf = live ? k : 0;
      const held = run.morphClock && live;
      // a slot that is not drawn has no form that moves and none that counts as shown
      if (state.on || state.amt > 0) {
        if (held) holdForm(state.form, t, fd);
        else stepForm(state.form, dt, fd, events, kf, run.formRnd, drawnForm(extras[0].state), drawnForm(extras[1].state));
        if (state.form.on) noteForm(run, state.form);
        easeAxes(state, dt, bpm);
      }
      state.rot = turnOf(state, run.m, run.b, run.c, run.dir);
      // the place: on the sphere for the ring and the sphere's own shape, else a drift that the
      // energy speeds and an accent hops
      if (ON_SPHERE.has(state.shapeName) && sphere) {
        state.cx = sphere.x;
        state.cy = sphere.y;
        if (state.shapeName === 'ring') run.r = Math.max(0.15, sphere.r * 1.75);
        else run.r = Math.max(0.05, sphere.r * 1.05);
        fitShape(state, state.shapeName, run.r, state.sd);
      } else if (run.anchor) {
        state.cx = run.anchor.x;
        state.cy = run.anchor.y;
      } else {
        drift(state, run.m, run.a, run.b, run.dir);
      }
      // a build's tension tightens the shape (Calm has no lens, Still none); the beat bounces its size
      state.r = run.r * run.m.size
        * (1 - TENSION_TIGHT * (vj && vj.part === 'build' ? clamp(vj.tension) * clamp(vj.level ?? 1) : 0));
      // the extra slots: the same motion, each its own
      for (const x of extras) {
        const st = x.state;
        envelope(st, goalOf(st, live, mainBusy, accentBusy, vj, k, burst), dt);
        stepMotion(x.m, dt, motion);
        x.age += dt;
        st.ph = x.age * 0.7 + x.a * 6.28;
        st.pulse = clamp(kick);
        fd.ph = st.ph;
        if (st.on || st.amt > 0) {
          if (held) holdForm(st.form, t, fd);
          else stepForm(st.form, dt, fd, events, kf, x.formRnd, drawnForm(state), drawnForm(otherExtra(x).state));
          if (st.form.on) noteForm(x, st.form);
          easeAxes(st, dt, bpm);
        }
        st.rot = turnOf(st, x.m, x.b, x.c, x.dir);
        drift(st, x.m, x.a, x.b, x.dir);
        st.r = x.r * x.m.size;
      }
      // the lens's own voice in a passage, over what the director left (nothing: it made way)
      const voice = hush && !kept ? voiceOfLens(rhythm) : null;
      if (voice !== null && voice.n >= 0 && live && k > 0) beatPlay.play(state, extras[0].state, voice, dt, run.rung, aspect);
      // the mosaic's tiles and the cells' panes, whoever put the lens on: how dense the music is, over the last bar or so, says how fine they are
      run.loudIn.flux = flux;
      run.hitsIn.energy = energy;
      run.hitsIn.kick = clamp(kick);
      const dense = densityOf(run.loudIn, run.hitsIn);
      if (Number.isFinite(dense)) run.dense = run.dense === null ? dense : run.dense + (dense - run.dense) * nearTo(dt, DENSE_RATE);
      stepTiles(state.tiles, state, dt, run.dense, bar, bpm, hits, live ? k : 0, aspect, height);
      stepPanes(state.panes, state, dt, run.dense, bar, bpm, hits, live ? k : 0, aspect, energy);
      for (const x of extras) {
        stepTiles(x.state.tiles, x.state, dt, run.dense, bar, bpm, hits, live ? k : 0, aspect, height);
        stepPanes(x.state.panes, x.state, dt, run.dense, bar, bpm, hits, live ? k : 0, aspect, energy);
      }
      return state;
    },
  };
}
