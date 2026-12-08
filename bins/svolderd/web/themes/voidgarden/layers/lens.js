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
//   spiralOf(sd)                   the spiral's look for a use's seed `sd` (0 to 1, the lens's `sd`): `{ arms
//                                  1 to 6, dir 1 / -1 (winding and spin turn together), tw (the radial
//                                  twist), w (the arm's half width, a share of a turn), spin }`; the shader
//                                  writes the same arithmetic
//   noisyOf(flat, flux)            how noisy and dense the music reads, 0 to 1
//   pickLens(input)                the lens of a seed, a section's number and the music:
//                                  `{ style, shape, pure, r }` or null for none
//   rankLenses(input)              the styles in the seeded order of a pick (first: `pickLens`'s), and
//                                  `lensOfStyle(input)` the lens of one of them: the VJ's fresh-first pick
//   prepareAhead(post, next, budget, off)  hands the chain the plan of the next pick while a lens can be drawn
//   lensPlanKey(plan)              a number per set of styles drawn at once (a style per slot, -1: none)
//   IKEDA_PURE_ALPHA, STRIPS_ALPHA the most opaque the pure black-and-white Ikeda and the side strips get
//   stayBars(style, section, u)    how many bars a lens of a style runs, `u` 0 to 1 the pick's draw
//   lensCount(input)               the most lenses a section of this music shows at once (1 to 3)
//   pickExtraLens(input)           the lens of slot 2 or 3 for its pick (never pure, never the sphere's)
//   createMotion(), seedMotion(m, rnd), stepMotion(m, dt, input)
//                                  a lens's motion: the beat's size bounce, the energy's faster drift
//                                  and turn, an accent's hop (seeded per pick; the motion level scales it)
//   createLens()                   `{ state, slots, next, reset(seed), want(n), force(style, shape),
//                                  step(dt, input) }`: the director; `state` (slot 1) and `slots`
//                                  (slots 2 and 3, two records) are what the shader reads; `next` is the
//                                  plan of the styles the lenses will draw when the next pick starts (a
//                                  style's number per slot, -1 none; all -1 while no pick is a bar away),
//                                  made on the bar before from the pick's own functions

import { hashStr, mulberry } from '../rng.js';
import { LOOKS } from './lens-looks.js'; // 0.44.0 5.3 hook

/** The styles: the number of each is its place (the shader's `lensStyle`). */
export const STYLES = Object.freeze([
  'ikeda', 'thermal', 'dither', 'glyphs', 'kaleidoscope', 'mirror', 'split', 'crt', 'sort', 'slit',
  'posterize', 'toon', 'halftone', 'fisheye', 'shatter',
  'trails', 'liquid', 'melt', 'rain', 'tear', 'voronoi', 'neon', 'infrared', 'tunnel', 'echo', 'mosaic',
  'ripple', 'emboss', 'duotone', 'swirl',
  ...LOOKS, // 0.44.0 5.3 hook (colorsplit, datamosh, vhs, prism)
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
]);

/** The shapes that sit on the sphere, and the ones that drift over the picture. */
const ON_SPHERE = new Set(['ring', 'sphere']);

/** The shapes drawn along the screen's edge, which take the thin sizes. */
const THIN = new Set(['strips', 'letterbox']);

const TAU = 6.28318530718;
const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);

const fract = (v) => v - Math.floor(v);

/** The spiral lens's look for the seed `sd` of one use: 1 to 6 arms, clockwise or counter-clockwise (the arms
 * wind and the spin turns that way), a twist, an arm width and a spin speed. */
export function spiralOf(sd) {
  return {
    arms: 1 + Math.floor(sd * 6),
    dir: fract(sd * 7.31) < 0.5 ? 1 : -1,
    tw: 0.7 + 0.8 * fract(sd * 13.7),
    w: 0.14 + 0.2 * fract(sd * 29.1),
    spin: 0.5 + 1.5 * fract(sd * 53.3),
  };
}

/** The signed distance of `shape` at (`x`, `y`) of the picture (0 to 1, y up), in screen heights. */
export function shapeSdf(shape, x, y, p) {
  const { cx, cy, r, rot = 0, ph = 0, sd = 0, asp = 1.6 } = p;
  const dx = (x - cx) * asp;
  const dy = y - cy;
  if (shape === 'strips') return Math.min(x, 1 - x) * asp - r;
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
    case 'band': return Math.abs(qy) - r * 0.45;
    case 'blob': {
      const a = Math.atan2(qy, qx);
      return len - r * (1 + 0.18 * Math.sin(5 * a + ph) + 0.1 * Math.sin(3 * a - ph * 1.7));
    }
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
      // arms wind out from the centre, a pitch apart; `spiralOf(sd)` varies them per use
      const sp = spiralOf(sd);
      const pitch = r * 0.9;
      const t = (len * sp.tw) / pitch - (sp.dir * sp.arms * Math.atan2(qy, qx)) / TAU - sp.dir * sp.spin * ph * 0.1;
      const f = t - Math.floor(t);
      return Math.max((Math.abs(f - 0.5) - sp.w) * pitch, len - r * 2.2);
    }
    case 'star': {
      const a = Math.atan2(qy, qx);
      return len - r * (0.5 + 0.6 * Math.abs(Math.cos(2.5 * a)));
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

/** How noisy and dense the music reads (0 to 1): the spectral flatness, with the flux's share. */
export const noisyOf = (flat, flux) => clamp(0.65 * clamp(flat) + 0.35 * clamp(flux * 2));

/** The weight of each style for a section of a music, so a noisy dense track draws the Ikeda and
 * the harsh ones, and a quiet one the soft ones. */
function styleWeights(section, noisy, energy) {
  const soft = 1 - noisy;
  const drop = section === 'drop' ? 1 : 0;
  const w = {
    ikeda: 0.2 + 14 * noisy * noisy + 6 * drop * noisy,
    thermal: 0.7 + 0.8 * soft,
    dither: 0.5 + 0.6 * noisy,
    glyphs: 0.6 + 0.5 * noisy,
    kaleidoscope: 0.7 + 0.9 * soft,
    mirror: 0.7 + 0.9 * soft,
    split: 0.5 + 0.8 * energy,
    crt: 0.5 + 0.5 * noisy,
    sort: 0.3 + 0.9 * energy * noisy,
    slit: 0.6 + 0.4 * soft,
    posterize: 0.6 + 0.6 * soft,
    toon: 0.6 + 0.4 * soft,
    halftone: 0.6 + 0.7 * soft,
    fisheye: 0.6 + 0.9 * soft,
    shatter: 0.3 + 0.9 * energy * noisy + 0.4 * drop,
    trails: 0.5 + 0.8 * energy,
    liquid: 0.7 + 0.6 * soft,
    melt: 0.4 + 0.6 * energy,
    rain: 0.4 + 0.8 * noisy,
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
    colorsplit: 0.5 + 0.8 * energy, // 0.44.0 5.3 hook
    datamosh: 0.4 + 0.8 * energy * noisy + 0.3 * drop, // 0.44.0 5.3 hook
    vhs: 0.5 + 0.5 * soft + 0.2 * noisy, // 0.44.0 5.3 hook
    prism: 0.5 + 0.7 * soft, // 0.44.0 5.3 hook
  };
  return STYLES.map((name) => w[name]);
}

/** The weight of each shape for a style: the Ikeda likes the ring and the side strips. */
function shapeWeights(style) {
  const base = [1, 1, 1, 1, 1, 1, 0.7, 0.5, 0.35, 0.7, 0.8, 0.7, 0.6, 0.5];
  if (style === 'ikeda') return [6, 0.6, 1, 1, 1.2, 0.8, 0.6, 1.8, 0.3, 0.5, 0.6, 1, 0.6, 1.4];
  if (style === 'fisheye') return [0.5, 3, 0.3, 1, 0.2, 1.5, 2, 0, 0, 0.2, 0.5, 0, 0.2, 0];
  if (style === 'kaleidoscope') return [1, 2, 1.2, 2, 0.4, 1.4, 1, 0.2, 1, 0.8, 1.6, 0.3, 0.8, 0.2];
  if (style === 'swirl') return [0.8, 2, 0.6, 1, 0.3, 1.2, 1.5, 0, 0, 0.3, 0.8, 0, 0.2, 0];
  if (style === 'tunnel') return [1.4, 2, 0.6, 1, 0.3, 1, 1.5, 0, 0.4, 0.4, 0.8, 0, 0.8, 0.3];
  return base;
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
 * The lens of the `index`-th pick of a seed: pure from the seed, the pick's number, the section and
 * the music (`noisy` from `noisyOf`, `energy` 0 to 1). Returns `{ style, shape, pure, r }` (the
 * names, whether the Ikeda is pure black and white, the shape's size in screen heights) or null for
 * a pick that runs no lens. The Ikeda goes pure black and white for a drop on a noisy track.
 */
export function pickLens({
  seed = 0, index = 0, section = 'build', noisy = 0.3, energy = 0.5,
}) {
  const rnd = mulberry(hashStr(`lens:${seed}:${index}`) ^ Math.imul(index + 1, 2654435761));
  const chance = (CHANCE[section] ?? CHANCE.build) * (0.6 + 0.8 * noisy);
  if (rnd() >= chance) return null;
  const style = STYLES[pickIndex(styleWeights(section, noisy, energy), rnd)];
  const shape = SHAPES[pickIndex(shapeWeights(style), rnd)];
  const pure = style === 'ikeda' && section === 'drop' && noisy > 0.55;
  const r = THIN.has(shape) ? 0.07 + 0.05 * rnd() : 0.16 + 0.14 * rnd();
  return { style, shape, pure, r };
}

/** The lens of the style `style` for the `index`-th pick (the shape and the size drawn for it from a
 * stream of its own): the VJ's choice among the ranked styles; today's pick keeps its own shape. */
export function lensOfStyle({
  seed = 0, index = 0, section = 'build', noisy = 0.3, style,
}) {
  const rnd = mulberry(hashStr(`lensalt:${seed}:${index}:${style}`));
  const shape = SHAPES[pickIndex(shapeWeights(style), rnd)];
  const pure = style === 'ikeda' && section === 'drop' && noisy > 0.55;
  const r = THIN.has(shape) ? 0.07 + 0.05 * rnd() : 0.16 + 0.14 * rnd();
  return { style, shape, pure, r };
}

/**
 * The styles in the seeded order of a pick, for the fresh-first choice: the first is `pickLens`'s
 * style, the others drawn by the style weights from a stream of their own. Empty where the pick runs
 * no lens.
 */
export function rankLenses({
  seed = 0, index = 0, section = 'build', noisy = 0.3, energy = 0.5,
}) {
  const first = pickLens({
    seed, index, section, noisy, energy,
  });
  if (!first) return [];
  const rnd = mulberry(hashStr(`lensrank:${seed}:${index}`));
  const weights = styleWeights(section, noisy, energy);
  const rest = STYLES.filter((s) => s !== first.style);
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

/** The most lenses a section of this music may show at once (slot 1 included): a calm section one, a
 * build one or two, a drop two or three (three for a dense, loud one), drawn once from `u` (0 to 1,
 * the section's seeded draw). */
export function lensCount({
  section = 'build', noisy = 0.3, energy = 0.5, u = 0.5,
}) {
  const dense = clamp(0.5 * energy + 0.5 * noisy);
  if (section === 'drop') return u < 0.15 + 0.7 * dense ? 3 : 2;
  if (section === 'build') return u < 0.25 + 0.5 * energy ? 2 : 1;
  return 1;
}

/** The lens of an extra slot (2 or 3) for its `index`-th pick: a style not in `avoid` (the styles already
 * on), a shape that is not the sphere's, the whole frame's or a pure Ikeda; pure from the seed, the slot,
 * the pick's number and the music. */
export function pickExtraLens({
  seed = 0, slot = 1, index = 0, section = 'build', noisy = 0.3, energy = 0.5, avoid = [],
}) {
  const rnd = mulberry(hashStr(`lensx:${seed}:${slot}:${index}`));
  const weights = styleWeights(section, noisy, energy).map((w, i) => (avoid.includes(STYLES[i]) ? 0 : w));
  weights[0] *= 0.4;
  const style = STYLES[pickIndex(weights, rnd)];
  const shapes = shapeWeights(style).map((w, i) => (EXTRA_NOT.has(SHAPES[i]) ? 0 : w));
  const shape = SHAPES[pickIndex(shapes, rnd)];
  const r = THIN.has(shape) ? 0.07 + 0.05 * rnd() : 0.14 + 0.12 * rnd();
  return { style, shape, pure: false, r };
}

/** The shapes an extra slot never takes: they would sit on the sphere under slot 1's ring or cover the
 * frame whole. */
const EXTRA_NOT = new Set(['ring', 'sphere', 'full']);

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

/** How long an extra slot rests between lenses, in bars: `[least, most]`. */
const EXTRA_REST = [1, 3];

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
  const state = {
    style: 1, shape: 8, amt: 0, pure: 0, r: 0.2, cx: 0.5, cy: 0.5, rot: 0, ph: 0, pulse: 0, sd: 0,
    on: false, name: null, shapeName: null,
  };
  const run = {
    seed: 0, index: 0, section: null, bars: 0, rest: 0, since: 0, age: 0, noisy: 0.3, dir: 1, a: 0, b: 0,
    c: 0, forced: null, anchor: null, r: 0.2, m: createMotion(), count: 1, want: 0, rung: 3, mi: { kick: 0, energy: 0.5, accent: 0, k: 1 },
  };
  // slots 2 and 3: each a lens of its own (state as the shader reads it), its run counted in bars
  const makeExtra = (slot) => ({
    slot,
    state: {
      style: 1, shape: 8, amt: 0, pure: 0, r: 0.2, cx: 0.5, cy: 0.5, rot: 0, ph: 0, pulse: 0, sd: 0,
      on: false, name: null, shapeName: null,
    },
    m: createMotion(), bars: 0, rest: 0, index: 0, age: 0, dir: 1, a: 0, b: 0, c: 0, r: 0.2,
  });
  const extras = [makeExtra(1), makeExtra(2)];

  /** A stream of its own for a pick and a salt, made only when a pick is made (never per frame). */
  const rngFor = (salt) => mulberry(hashStr(`${salt}:${run.seed}:${run.index}`) + 1);

  /** Start slot 1 on `pick`: its spins and offsets from `rnd`, its motion from `motion` (a stream of its own, so the
   * run lengths drawn from `rnd` after it stay as they were). */
  function setPick(pick, rnd, motion = rnd) {
    state.on = true;
    state.name = pick.style;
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
    seedMotion(run.m, motion);
  }

  /** The names of the styles on now, in every slot. */
  const styleNames = () => [state, extras[0].state, extras[1].state].filter((x) => x.on || x.amt > 0).map((x) => x.name);

  const shownByExtra = (name) => extras.some((x) => (x.state.on || x.state.amt > 0) && x.state.name === name);

  /** The lens slot 1 starts for `args`: the pick, the one a count asked for, the VJ's fresh style, cleared of the
   * styles `taken` (names) shows (`extrasShow(name)`: whether an extra slot shows it). Nothing is kept: the step's pick
   * and `predict` both ask it. */
  function slotOnePick(args, vj, taken, extrasShow) {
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
      seed: run.seed, slot: x.slot, index, section, noisy: run.noisy, energy, avoid: styleNames(),
    });
    const rnd = mulberry(hashStr(`lensx-run:${run.seed}:${x.slot}:${index}`) + 1);
    const st = x.state;
    st.on = true;
    st.name = pick.style;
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
    x.bars = Math.max(1, Math.round(stayBars(pick.style, section, rnd()) * 0.75));
    seedMotion(x.m, mulberry(hashStr(`lensx-motion:${run.seed}:${x.slot}:${index}`) + 1));
  }

  /** The extra slots on a bar's start: run out, rest, and start again while the count allows. */
  function stepExtras(section, energy) {
    for (const x of extras) {
      const wasOn = x.state.on;
      if (x.state.on) {
        if (--x.bars <= 0) {
          x.state.on = false;
          const [lo, hi] = EXTRA_REST;
          x.rest = run.want ? 0
            : Math.max(1, Math.round((lo + (hi - lo) * rngFor(`lensx-rest${x.slot}`)()) * (1.3 - 0.6 * run.noisy)));
        }
      }
      if (!x.state.on && (wasOn ? run.want > 0 : --x.rest <= 0)) {
        // a rung given up (the budget's `lenses`) stops new extras only: a running one finishes
        if ((run.want || run.count) > x.slot && x.slot < run.rung) pickExtra(x, section, energy);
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
    next[0] = shownAt(state, fade) ? state.style : -1;
    if (slotOn ? run.bars <= 1 && run.want > 0 : run.rest <= 1) {
      const pick = slotOnePick({
        seed: run.seed, index: run.index + (slotOn ? 1 : 0), section: run.section, noisy: run.noisy, energy,
      }, vj, gone, shownAhead);
      if (pick) {
        next[0] = STYLES.indexOf(pick.style);
        gone[0] = pick.style;
        any = true;
      }
    }
    for (let k = 0; k < 2; k++) {
      const x = extras[k];
      const st = x.state;
      next[x.slot] = shownAt(st, fade) ? st.style : -1;
      const starts = st.on ? x.bars <= 1 && run.want > 0 : x.rest <= 1;
      if (starts && (run.want || run.count) > x.slot && x.slot < run.rung) {
        const pick = pickExtraLens({
          seed: run.seed, slot: x.slot, index: x.index, section: run.section, noisy: run.noisy, energy, avoid: gone,
        });
        next[x.slot] = STYLES.indexOf(pick.style);
        gone[x.slot] = pick.style;
        any = true;
      }
    }
    if (!any) next.fill(-1);
  }

  /** The envelope of a slot: up in a tenth of a second, down in a third. */
  function envelope(st, live, dt) {
    const goal = live ? 1 : 0;
    st.amt += (goal - st.amt) * (1 - Math.exp(-dt * (goal > st.amt ? 14 : 7)));
    if (st.amt < 0.003 && !live) st.amt = 0;
  }

  return {
    state,
    next,
    /** A seed's start: nothing carried over. */
    reset(seed = 0) {
      Object.assign(run, {
        seed, index: 0, section: null, bars: 0, rest: 0, since: 0, age: 0, noisy: 0.3,
      });
      Object.assign(state, { amt: 0, on: false, pulse: 0, name: null, shapeName: null });
      run.count = 1;
      next.fill(-1);
      for (const x of extras) {
        Object.assign(x, { bars: 0, rest: 0, index: 0, age: 0 });
        Object.assign(x.state, { amt: 0, on: false, pulse: 0, name: null, shapeName: null });
      }
    },
    /** The lenses kept on at once (1 to 3; `debug.js`'s `lenses:<n>`), or 0 for the music's count. */
    want(n = 0) {
      run.want = n >= 1 ? Math.min(3, n) : 0;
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
     * (this step's, for the VJ's `vj-swap` of `lens`) and `rung` (the budget's `lenses` rung: no extra starts at a slot past it).
     */
    step(dt, {
      section = 'build', bpm = 120, energy = 0.5, flat = 0.2, flux = 0, entered = false, bar = false,
      calm = false, mute = false, kick = 0, sphere = null, vj = null, events = null, rung = 3,
    }) {
      run.rung = rung;
      const noisy = noisyOf(flat, flux);
      run.noisy += (noisy - run.noisy) * (1 - Math.exp(-dt * 0.4));
      const barS = 240 / Math.max(40, bpm);
      run.since += dt;
      const barNow = bar || run.since > barS * 1.25;
      if (barNow) run.since = 0;
      let began = false;
      if (!run.forced) {
        if (entered || run.section === null) {
          began = entered; // a seed's first step (no section yet) predicts nothing: its first pick comes on the first bar
          run.section = section;
          run.index++;
          state.on = false;
          run.bars = 0;
          run.rest = 0;
          run.count = lensCount({
            section: run.section, noisy: run.noisy, energy, u: rngFor('lens-count')(),
          });
          // a count that shrinks lets the extra lenses out within a bar
          for (const x of extras) if (x.slot >= run.count && x.bars > 1) x.bars = 1;
        }
        if (barNow) {
          const wasOn = state.on;
          if (state.on) {
            run.bars--;
            if (run.bars <= 0) {
              state.on = false;
              const [, [lo, hi]] = BARS[run.section] ?? BARS.build;
              run.rest = run.want ? 0 : Math.max(1, Math.round(
                (lo + (hi - lo) * rngFor('lens-rest')()) * (1.3 - 0.6 * run.noisy),
              ));
              run.index++;
            }
          }
          // a lens just run out is replaced at once only where a count is asked for
          if (!state.on && (wasOn ? run.want > 0 : --run.rest <= 0)) {
            const args = {
              seed: run.seed, index: run.index, section: run.section, noisy: run.noisy, energy,
            };
            const pick = slotOnePick(args, vj, styleNames(), shownByExtra);
            if (pick && vj) vj.seen('lens', pick.style);
            if (pick) {
              const rnd = rngFor('lens-run');
              setPick(pick, rnd, rngFor('lens-motion'));
              // a full frame covers the whole scene: one bar
              run.bars = pick.shape === 'full' ? 1 : stayBars(pick.style, run.section, rnd());
            } else {
              // no lens for this pick: look again in a bar or two, with the next pick
              run.index++;
              run.rest = 2;
            }
          }
        }
      }
      if (barNow || run.forced) {
        if (run.forced) run.count = run.want || 1;
        if (barNow) stepExtras(run.section ?? section, energy);
      }
      if (barNow || began) predict(energy, vj, !calm && !mute, Math.max(0, barS - run.since));
      else if (calm || mute) next.fill(-1);
      // the VJ's swap: the style it names, with its own shape, until the lens's next pick
      let swapped = false;
      if (vj && events && !run.forced) {
        for (const e of events) {
          if (e.type !== 'vj-swap' || e.cat !== 'lens' || !STYLES.includes(e.item)) continue;
          if (shownByExtra(e.item)) continue;
          const pick = lensOfStyle({
            seed: run.seed, index: run.index, section: run.section ?? section, noisy: run.noisy, style: e.item,
          });
          setPick(pick, rngFor('lens-run'), rngFor('lens-motion'));
          run.bars = pick.shape === 'full' ? 1 : stayBars(pick.style, run.section ?? section, rngFor('lens-run')());
          run.rest = 0;
          swapped = true;
        }
      }
      // a swap changes what runs and when the next pick comes: the plan is made again
      if (swapped) predict(energy, vj, !calm && !mute, Math.max(0, barS - run.since));
      const live = !calm && !mute;
      envelope(state, state.on && live, dt);
      // the motion: Full 1, Calm 0.5, Still and reduced motion 0 (the V's level)
      const k = vj ? clamp(vj.level ?? 1) : 1;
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
      state.rot = run.dir * run.m.sp * 0.35 * (0.5 + run.b) + run.c * 6.28 + run.m.jr;
      // the place: on the sphere for the ring and the sphere's own shape, else a drift that the
      // energy speeds and an accent hops
      if (ON_SPHERE.has(state.shapeName) && sphere) {
        state.cx = sphere.x;
        state.cy = sphere.y;
        if (state.shapeName === 'ring') run.r = Math.max(0.15, sphere.r * 1.75);
        else run.r = Math.max(0.05, sphere.r * 1.05);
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
        envelope(st, st.on && live, dt);
        stepMotion(x.m, dt, motion);
        x.age += dt;
        st.ph = x.age * 0.7 + x.a * 6.28;
        st.pulse = clamp(kick);
        st.rot = x.dir * x.m.sp * 0.35 * (0.5 + x.b) + x.c * 6.28 + x.m.jr;
        drift(st, x.m, x.a, x.b, x.dir);
        st.r = x.r * x.m.size;
      }
      return state;
    },
  };
}
