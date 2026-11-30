/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The lenses: a style (how the picture is drawn) inside a shape (where), one at a time, chosen per
// section from the track's seed and its music, and drawn by the post chain's composite (tsl/lens.js).
// This is the pure half, imported by the node checks: the style and shape names (their numbers are
// the shader's), the shapes' signed distances (the shader's own, written twice), the pick of a
// lens from a seed and the music, and the director that runs one lens at a time.
//
//   STYLES, SHAPES                 the names; a style's or a shape's number is its place here
//   shapeSdf(shape, x, y, p)       the signed distance (screen heights, negative inside) of a shape at
//                                  the picture's point `x, y` (0 to 1 each, y up) with `p`: `{ cx, cy,
//                                  r, rot, ph, asp }`
//   noisyOf(flat, flux)            how noisy and dense the music reads, 0 to 1
//   pickLens(input)                the lens of a seed, a section's number and the music:
//                                  `{ style, shape, pure, r }` or null for none
//   IKEDA_PURE_ALPHA, STRIPS_ALPHA the most opaque the pure black-and-white Ikeda and the side strips get
//   stayBars(style, section, u)    how many bars a lens of a style runs, `u` 0 to 1 the pick's draw
//   createLens()                   `{ state, reset(seed), force(style, shape), step(input) }`: the
//                                  director; `state` is what the shader reads

import { hashStr, mulberry } from '../rng.js';

/** The styles: the number of each is its place (the shader's `lensStyle`). */
export const STYLES = Object.freeze([
  'ikeda', 'thermal', 'dither', 'glyphs', 'kaleidoscope', 'mirror', 'split', 'crt', 'sort', 'slit',
  'posterize', 'toon', 'halftone', 'fisheye', 'shatter',
]);

/** The most opaque the harsh pure black-and-white Ikeda and the side strips' barcode may be, whatever
 * the amount (a look run: only these are too much when opaque). The tinted Ikeda stays at 0.88. */
export const IKEDA_PURE_ALPHA = 0.5;
export const STRIPS_ALPHA = 0.5;

/** The shapes: the number of each is its place (the shader's `lensShape`). */
export const SHAPES = Object.freeze([
  'ring', 'circle', 'triangle', 'hexagon', 'band', 'blob', 'sphere', 'strips', 'full',
]);

/** The shapes that sit on the sphere, and the ones that drift over the picture. */
const ON_SPHERE = new Set(['ring', 'sphere']);

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);

/** The signed distance of `shape` at (`x`, `y`) of the picture (0 to 1, y up), in screen heights. */
export function shapeSdf(shape, x, y, p) {
  const { cx, cy, r, rot = 0, ph = 0, asp = 1.6 } = p;
  const dx = (x - cx) * asp;
  const dy = y - cy;
  if (shape === 'strips') return Math.min(x, 1 - x) * asp - r;
  if (shape === 'full') return -1;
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
    ikeda: 0.1 + 7 * noisy * noisy + 3 * drop * noisy,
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
  };
  return STYLES.map((name) => w[name]);
}

/** The weight of each shape for a style: the Ikeda likes the ring and the side strips. */
function shapeWeights(style) {
  const base = [1, 1, 1, 1, 1, 1, 0.7, 0.5, 0.35];
  if (style === 'ikeda') return [4, 0.6, 1, 1, 1.2, 0.8, 0.6, 1.8, 0.3];
  if (style === 'fisheye') return [0.5, 3, 0.3, 1, 0.2, 1.5, 2, 0, 0];
  if (style === 'kaleidoscope') return [1, 2, 1.2, 2, 0.4, 1.4, 1, 0.2, 1];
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
const CHANCE = { intro: 0.3, build: 0.55, drop: 0.95, break: 0.4 };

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
  const r = shape === 'strips' ? 0.07 + 0.05 * rnd() : 0.16 + 0.14 * rnd();
  return { style, shape, pure, r };
}

/** How long a lens runs and rests, in bars, by section: `[run, rest]`, each `[least, most]`. */
const BARS = {
  intro: [[4, 8], [4, 10]],
  build: [[4, 8], [2, 6]],
  drop: [[2, 6], [1, 3]],
  break: [[4, 8], [3, 8]],
};

/** The toon style's stay against the others' (a look run: a bit too busy): about half. */
const TOON_STAY = 0.5;

/** How many bars a lens of `style` runs in `section`, `u` (0 to 1) the pick's draw; at least one. */
export function stayBars(style, section, u) {
  const [lo, hi] = (BARS[section] ?? BARS.build)[0];
  const bars = lo + (hi - lo) * u;
  return Math.max(1, Math.round(style === 'toon' ? bars * TOON_STAY : bars));
}

/**
 * The director: one lens at a time. A section's entry starts a new run of picks; a lens runs for a
 * few bars, rests for a few, and the next pick follows, each starting and stopping on a bar's start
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
    c: 0, forced: null, anchor: null,
  };

  /** A stream of its own for a pick and a salt, made only when a pick is made (never per frame). */
  const rngFor = (salt) => mulberry(hashStr(`${salt}:${run.seed}:${run.index}`) + 1);

  function setPick(pick, rnd) {
    state.on = true;
    state.name = pick.style;
    state.shapeName = pick.shape;
    state.style = STYLES.indexOf(pick.style);
    state.shape = SHAPES.indexOf(pick.shape);
    state.pure = pick.pure ? 1 : 0;
    state.r = pick.r;
    run.age = 0;
    run.dir = rnd() < 0.5 ? -1 : 1;
    run.a = rnd();
    run.b = rnd();
    run.c = rnd();
    state.sd = rnd();
  }

  return {
    state,
    /** A seed's start: nothing carried over. */
    reset(seed = 0) {
      Object.assign(run, {
        seed, index: 0, section: null, bars: 0, rest: 0, since: 0, age: 0, noisy: 0.3,
      });
      Object.assign(state, { amt: 0, on: false, pulse: 0, name: null, shapeName: null });
    },
    /** Keep `style` and `shape` (names) on, with the Ikeda pure black and white when `pure`, the
     * drifting shapes at `anchor` (`{ x, y }`, y up) when given; `null`, `null` to let the music
     * choose again. */
    force(style, shape, pure = false, anchor = null) {
      const was = run.forced;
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
          style: run.forced.style, shape: run.forced.shape, pure, r: j === 7 ? 0.09 : 0.22,
        }, mulberry(7));
        run.bars = Infinity;
      }
    },
    /**
     * Move on `dt` seconds. `input`: `section`, `bpm`, `energy`, `flat`, `flux` (the music),
     * `entered` (a section's entry in these frames), `bar` (a bar starts in these frames), `calm`,
     * `mute` (muted or paused), `kick` (0 to 1, the beat's hit), `sphere`: `{ x, y, r }` the
     * sphere's place in the picture (y up, r in screen heights) or null.
     */
    step(dt, {
      section = 'build', bpm = 120, energy = 0.5, flat = 0.2, flux = 0, entered = false, bar = false,
      calm = false, mute = false, kick = 0, sphere = null,
    }) {
      const noisy = noisyOf(flat, flux);
      run.noisy += (noisy - run.noisy) * (1 - Math.exp(-dt * 0.4));
      const barS = 240 / Math.max(40, bpm);
      run.since += dt;
      const barNow = bar || run.since > barS * 1.25;
      if (barNow) run.since = 0;
      if (!run.forced) {
        if (entered || run.section === null) {
          run.section = section;
          run.index++;
          state.on = false;
          run.bars = 0;
          run.rest = 0;
        }
        if (barNow) {
          if (state.on) {
            run.bars--;
            if (run.bars <= 0) {
              state.on = false;
              const [, [lo, hi]] = BARS[run.section] ?? BARS.build;
              run.rest = Math.max(1, Math.round(
                (lo + (hi - lo) * rngFor('lens-rest')()) * (1.3 - 0.6 * run.noisy),
              ));
              run.index++;
            }
          } else if (--run.rest <= 0) {
            const pick = pickLens({
              seed: run.seed, index: run.index, section: run.section, noisy: run.noisy, energy,
            });
            if (pick) {
              const rnd = rngFor('lens-run');
              setPick(pick, rnd);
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
      const live = state.on && !calm && !mute;
      // the envelope: up in a tenth of a second, down in a third
      const goal = live ? 1 : 0;
      state.amt += (goal - state.amt) * (1 - Math.exp(-dt * (goal > state.amt ? 14 : 7)));
      if (state.amt < 0.003 && !live) state.amt = 0;
      run.age += dt;
      state.ph = run.age * 0.7 + run.a * 6.28;
      state.pulse = clamp(kick);
      state.rot = (run.dir * run.age * 0.35 * (0.5 + run.b)) + run.c * 6.28;
      // the place: on the sphere for the ring and the sphere's own shape, else a slow drift
      if (ON_SPHERE.has(state.shapeName) && sphere) {
        state.cx = sphere.x;
        state.cy = sphere.y;
        if (state.shapeName === 'ring') state.r = Math.max(0.15, sphere.r * 1.75);
        else state.r = Math.max(0.05, sphere.r * 1.05);
      } else if (run.anchor) {
        state.cx = run.anchor.x;
        state.cy = run.anchor.y;
      } else {
        state.cx = 0.5 + 0.22 * Math.sin(run.age * 0.17 * run.dir + run.a * 6.28);
        state.cy = 0.5 + 0.16 * Math.sin(run.age * 0.23 + run.b * 6.28);
      }
      return state;
    },
  };
}
