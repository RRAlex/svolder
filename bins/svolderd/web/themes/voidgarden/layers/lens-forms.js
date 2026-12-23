/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The lens forms: the soft shapes of the lenses, all one outline. The outline is a polar radius of the angle `a`,
// a sum of terms (a lobed term, a cosine, three sines that read as noise, a triangle wave), and a form is a point
// in the space of that formula's numbers, so any form morphs into any other: the radius of the form it leaves and
// the radius of the form it reaches are mixed. The shader (tsl/lens-forms.js) writes the same arithmetic.
//
//   FORM_SHAPES                the shapes drawn by the outline, by name (their numbers are layers/lens.js SHAPES)
//   FORM_FLOATS                the numbers of one outline: five groups of four
//                                0-3 `n1` lobes, `a1` their depth, `pw` the lobes' curve (under 1: round lobes and
//                                    sharp notches, over 1: narrow lobes), `ph1` the lobes' turn; `a1` under 0 cuts in and leaves points
//                                4-7 `n2` cosine folds, `a2` its depth, `ph2` its turn, `base` the radius it grows from
//                                8-11 `an` the noise's depth, `nph` its phase, `af` the triangle wave's depth,
//                                    `fn` its teeth
//                                12-15 `sym` 1 for an outline mirrored about its axis, `soft` the edge's softness (screen
//                                    heights), `cw` the half angle of a cone-shaped tip, `cn` its length (a point)
//                                16-19 `hd` the depth of the hashed teeth (a radius drawn for each of the `fn` teeth, mixed
//                                    from one to the next), `hs` their seed, `hk` their smoothness (0 linear, 1 eased: lumps),
//                                    `hp` 1 for straight facets between the teeth's points (broken glass), 0 for the mix
//   outlineR(a, f, o)          the radius (in the shape's size) at the angle `a` of the outline in `f` from `o`
//   formFill(shape, sd, d, out, o)  writes the outline of the form `shape` (a name) for a use's seed `sd` (0 to 1) and the
//                                drivers `d` (`ph`, `grow`, `wph`, `sph`, `kick`, `bass`, `energy`) into `out` from `o`
//   createForm()               a lens slot's form record
//   startForm(f, shape, sd, at)  starts the record on a form (`shape` a name, `at` the pick's start in beats)
//   stepForm(f, dt, d, events, k, rnd)  moves the record on: the growth of the ink on a kick, the morph on the beats
//   holdForm(f, t, d)          the record at the time `t` (seconds) alone, for the word `formmorph:1` (a still has no beat events and no
//                              history): one form for `HOLD_PERIOD` seconds, a morph to the next in the middle of it
//   formOutline(f, a)          the outline's radius of the record at `a`: the mix of the two ends
//   INK_KICK, INK_DECAY        the ink's growth on a kick and its fall a second
//   MORPH_BEATS                a morph's length in beats, `[least, most]` (one bar to two)

export const FORM_SHAPES = Object.freeze(['star', 'blob', 'ink', 'leaf', 'shards', 'smoke', 'arms']);
export const FORM_FLOATS = 20;
export const MORPH_BEATS = Object.freeze([4, 8]);
export const HOLD_PERIOD = 12;
/** The ink's growth (0 to 1) on a kick, and its fall a second: a kick a beat at 120 bpm pulses it between 0.6 and 0.72 after
 * a quarter minute; a kick a bar lets it settle low. My numbers: the ink must be seen growing on kicks and never sit full. */
export const INK_KICK = 0.1;
export const INK_DECAY = 0.3;

const TAU = 6.28318530718;
const fract = (v) => v - Math.floor(v);
const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);

const mix32 = (x0) => {
  let x = Math.imul(x0 ^ (x0 >>> 16), 2246822507);
  x = Math.imul(x ^ (x >>> 13), 3266489909);
  return (x ^ (x >>> 16)) >>> 0;
};
/** The `i`-th draw (0 to 1) of a use's seed `sd`. */
export const rv = (sd, i) => mix32((Math.floor(clamp(sd) * 4294967295) ^ Math.imul(i + 1, 2654435761)) >>> 0) / 4294967296;

/** A hash of a number (0 to 1) with no sine: the arithmetic is the shader's, small numbers only. */
export function hash1(p) {
  const x = fract(p * 0.1031);
  const y = x * (x + 33.33);
  return fract(y * (y + y));
}

/** `x` modulo `n` (the sign of `n`). */
const wrap = (x, n) => x - n * Math.floor(x / n);

/** The radius of the outline in `f` (from `o`) at the angle `a` (radians, from `atan2`). */
export function outlineR(a, f, o = 0) {
  const sym = f[o + 12] > 0.5;
  const as = sym ? Math.abs(a) : a;
  const lobe = Math.pow(Math.max(Math.abs(Math.cos(0.5 * f[o] * as + f[o + 3])), 1e-4), f[o + 2]);
  const tri = Math.abs(fract((as * f[o + 11]) / TAU) - 0.5) * 2;
  const nph = f[o + 9];
  // the hashed teeth: the radius drawn for the tooth the angle is in and the next one, mixed by how far it is across
  const t = ((as + (sym ? 0 : 3.14159265359)) * f[o + 11]) / TAU;
  const ti = Math.floor(t);
  const fr = t - ti;
  const w = fr + f[o + 18] * (fr * fr * (3 - 2 * fr) - fr);
  const h0 = hash1(wrap(ti, f[o + 11]) + f[o + 17]);
  const h1 = hash1(wrap(ti + 1, f[o + 11]) + f[o + 17]);
  const cone = Math.max(1 - Math.abs(a) / Math.max(f[o + 14], 1e-3), 0);
  const lump = f[o + 16] * (h0 * h0 + (h1 * h1 - h0 * h0) * w - 0.33);
  let poly = 0;
  if (f[o + 19] > 0) { // the straight line from one tooth's point to the next, at this angle
    const v0 = Math.max(f[o + 7] + f[o + 16] * (h0 * h0 - 0.33), 0.15);
    const v1 = Math.max(f[o + 7] + f[o + 16] * (h1 * h1 - 0.33), 0.15);
    const dl = TAU / f[o + 11];
    const ph = fr * dl;
    poly = (v0 * v1 * Math.sin(dl)) / Math.max(v0 * Math.sin(dl - ph) + v1 * Math.sin(ph), 1e-3);
  }
  const r = f[o + 7] + (poly - f[o + 7]) * f[o + 19]
    + f[o + 15] * cone * cone
    + lump * (1 - f[o + 19])
    + f[o + 1] * lobe
    + f[o + 5] * Math.cos(f[o + 4] * as + f[o + 6])
    + f[o + 8] * (0.5 * Math.sin(3 * as + nph) + 0.3 * Math.sin(5 * as + 1.7 * nph) + 0.2 * Math.sin(8 * as + 2.9 * nph))
    + f[o + 10] * (tri - 0.5);
  return Math.max(r, 0.12);
}

/** Write the outline of the form `shape` into `out` (from `o`): the form's numbers drawn from the use's seed `sd`, scaled by
 * the drivers `d`. Nothing allocates. */
export function formFill(shape, sd, d, out, o = 0) {
  out.fill(0, o, o + FORM_FLOATS);
  out[o + 2] = 1;
  out[o + 4] = 2;
  out[o + 7] = 1;
  out[o + 11] = 1;
  const mid = (d.mid ?? 0.3) - 0.3; // the mids' lift over their rest, 0 at rest
  switch (shape) {
    case 'star': { // the flower: 3 to 12 petals, an inner curve from round to sharp, breathing with the mids
      out[o] = 3 + Math.floor(rv(sd, 0) * 10);
      out[o + 1] = (0.4 + 0.3 * rv(sd, 2)) * (1 + 0.12 * Math.sin(d.ph * 1.1) + 0.15 * d.kick + 0.4 * mid);
      out[o + 2] = 0.55 + 1.35 * rv(sd, 1);
      out[o + 7] = 0.42 + 0.14 * rv(sd, 3);
      break;
    }
    case 'blob': { // the soft blob: two slow waves and a little noise, turning on the phase, the waves deeper with the mids
      out[o + 4] = 4 + Math.floor(rv(sd, 0) * 3);
      out[o + 5] = 0.18 * (0.7 + 0.6 * rv(sd, 1)) * (1 + 0.6 * mid);
      out[o + 6] = d.ph - 1.5707963;
      out[o + 7] = 1;
      out[o + 8] = 0.2 * (0.7 + 0.6 * rv(sd, 2));
      out[o + 9] = -1.7 * d.ph;
      break;
    }
    case 'ink': { // a Rorschach blot: mirrored about its axis, big uneven round lumps, bigger and more ragged where it has grown
      out[o + 7] = 0.45 + 0.25 * d.grow;
      out[o + 8] = 0.06 + 0.12 * d.grow;
      out[o + 9] = TAU * rv(sd, 6) + 0.12 * d.sph;
      out[o + 11] = 12 + 2 * Math.floor(rv(sd, 0) * 3);
      out[o + 12] = 1;
      out[o + 13] = 0.012;
      out[o + 16] = (0.5 + 0.4 * d.grow) * (0.85 + 0.3 * rv(sd, 1));
      out[o + 17] = 20 * rv(sd, 2);
      out[o + 18] = 1;
      break;
    }
    case 'leaf': { // a leaf: two pointed tips on one axis, mirrored about both, its width wobbling with the bass
      const wob = (0.02 + 0.1 * d.bass) * Math.sin(d.wph);
      const len = (1.35 + 0.1 * rv(sd, 1)) * (1 - 0.3 * wob); // the radius at the tips
      const wid = (0.58 + 0.08 * rv(sd, 0)) * (1 + wob); // the radius across
      const edge = 1.35; // how hard the sides pull in from the tips: the tips' corner
      out[o] = 2;
      out[o + 1] = -edge; // edge |sin a| off the radius: a corner at both tips
      out[o + 3] = 1.5707963;
      out[o + 5] = (len - wid - edge) / 2;
      out[o + 7] = (len + wid + edge) / 2;
      out[o + 12] = 1;
      break;
    }
    case 'shards': { // cracked glass: straight broken facets, a radius for each, flexing on the kick and the mids
      out[o + 7] = 0.68;
      out[o + 11] = 5 + Math.floor(rv(sd, 4) * 4);
      out[o + 16] = (0.8 + 0.2 * rv(sd, 1)) * (1 + 0.2 * d.kick + 0.4 * mid);
      out[o + 17] = 20 * rv(sd, 2);
      out[o + 19] = 1;
      break;
    }
    case 'smoke': { // a cloud edge drifting: round soft lumps and noise, its phase moving with the energy
      out[o + 4] = 2;
      out[o + 5] = 0.1;
      out[o + 6] = d.sph * 0.7;
      out[o + 7] = 0.8 + 0.06 * rv(sd, 0);
      out[o + 8] = 0.2 * (0.8 + 0.4 * rv(sd, 1));
      out[o + 9] = TAU * rv(sd, 2) + d.sph;
      out[o + 11] = 6 + Math.floor(rv(sd, 3) * 4);
      out[o + 13] = 0.05;
      out[o + 16] = 0.4 * (0.85 + 0.3 * rv(sd, 4));
      out[o + 17] = 20 * rv(sd, 5);
      out[o + 18] = 1;
      break;
    }
    case 'arms': { // an N-armed star, its arms flexing on the kick and the mids
      out[o + 7] = 0.65;
      out[o + 10] = 0.9 * (1 + 0.2 * d.kick + 0.4 * mid);
      out[o + 11] = 3 + Math.floor(rv(sd, 0) * 7);
      break;
    }
    default: break;
  }
}

/** A lens slot's form record: the outline at each end of a morph (`a`, `b`), their forms and seeds, the morph's mix `m`
 * (eased toward `goal`, which the beats advance) and the drivers' state. */
export function createForm() {
  return {
    on: false, shape0: 'star', sd0: 0, a: new Float32Array(FORM_FLOATS), b: new Float32Array(FORM_FLOATS), shapeA: 'star', shapeB: 'star', sdA: 0, sdB: 0,
    m: 0, goal: 0, morphing: false, mBeats: 0, total: 4, beats: 0, nextAt: 16, count: 0, grow: 0, wph: 0, sph: 0, axes: 1,
    d: {
      ph: 0, grow: 0, wph: 0, sph: 0, kick: 0, bass: 0.3, energy: 0.5, mid: 0.3,
    },
  };
}

/** Start the record on the form `shape` (a name, or null for a shape the outline does not draw) with the use's seed `sd`;
 * the next morph comes after `after` beats. */
export function startForm(f, shape, sd, after) {
  f.on = shape !== null;
  f.shape0 = shape ?? 'star';
  f.sd0 = sd;
  f.shapeA = shape ?? 'star';
  f.shapeB = f.shapeA;
  f.sdA = sd;
  f.sdB = sd;
  f.m = 0;
  f.goal = 0;
  f.morphing = false;
  f.mBeats = 0;
  f.beats = 0;
  f.nextAt = after;
  f.count = 0;
  f.grow = 0.3;
  f.wph = 0;
  f.sph = 0;
  f.d.grow = f.grow;
  f.d.wph = 0;
  f.d.sph = 0;
  if (f.on) formFill(f.shapeA, sd, f.d, f.a);
  f.b.set(f.a);
}

/** The form after `shape` (never `shape` itself, nor `bar1` or `bar2`, the forms the other slots show) drawn from `u` (0 to 1). */
export function nextForm(shape, u, bar1 = null, bar2 = null) {
  let free = 0;
  for (let k = 0; k < FORM_SHAPES.length; k++) {
    const n = FORM_SHAPES[k];
    if (n !== shape && n !== bar1 && n !== bar2) free++;
  }
  let j = Math.min(free - 1, Math.floor(u * free));
  for (let k = 0; k < FORM_SHAPES.length; k++) {
    const n = FORM_SHAPES[k];
    if (n === shape || n === bar1 || n === bar2) continue;
    if (j-- === 0) return n;
  }
  return shape;
}

/**
 * Move the record `f` on `dt` seconds (nothing allocates). `d`: `ph` (the lens's phase), `kick`, `bass`, `energy` (0 to 1);
 * `events` this step's; `k` the motion level (0: the drivers hold, nothing grows). A kick grows the ink; a beat advances a
 * morph (a morph runs one or two bars of beats) and counts toward the next. `rnd` draws a number 0 to 1 (a stream of the
 * pick's own). With no beat the morph holds where it is: the mix eases toward what the beats have reached, no further.
 */
export function stepForm(f, dt, d, events, k, rnd, bar1 = null, bar2 = null) {
  if (!f.on) return;
  const dr = f.d;
  f.wph += dt * (4 + 6 * d.bass) * k;
  f.sph += dt * (0.25 + 0.5 * d.energy + 0.4 * (d.mid ?? 0.3)) * k;
  f.grow *= Math.exp(-dt * INK_DECAY);
  if (events && k > 0) {
    for (const e of events) {
      if (e.type === 'kick') f.grow = Math.min(1, f.grow + INK_KICK * (e.amp ?? 1));
      else if (e.type === 'beat') {
        f.beats++;
        if (f.morphing) {
          f.mBeats++;
          f.goal = Math.min(1, f.mBeats / f.total);
        } else if (f.beats >= f.nextAt) {
          f.morphing = true;
          f.shapeB = nextForm(f.shapeA, rnd(), bar1, bar2);
          f.sdB = rnd();
          f.total = MORPH_BEATS[0] + Math.floor(rnd() * (MORPH_BEATS[1] - MORPH_BEATS[0] + 1));
          f.mBeats = 0;
          f.goal = 0;
        }
      }
    }
  }
  f.m += (f.goal - f.m) * (1 - Math.exp(-dt * 8));
  if (f.morphing && f.goal >= 1 && f.m > 0.995) {
    f.shapeA = f.shapeB;
    f.sdA = f.sdB;
    f.m = 0;
    f.goal = 0;
    f.morphing = false;
    f.beats = 0;
    f.count++;
    f.nextAt = 12 + Math.floor(rnd() * 21);
  }
  dr.ph = d.ph;
  dr.grow = f.grow;
  dr.wph = f.wph;
  dr.sph = f.sph;
  dr.kick = d.kick * k;
  dr.bass = d.bass;
  dr.energy = d.energy;
  dr.mid = d.mid ?? 0.3;
  formFill(f.shapeA, f.sdA, dr, f.a);
  if (f.morphing) formFill(f.shapeB, f.sdB, dr, f.b);
  else f.b.set(f.a);
}

/** Put the record at the time `t` (seconds) and nothing else (`d`: `ph`, `kick`, `bass`, `energy`): the form it started on,
 * then each `HOLD_PERIOD` the next one (drawn from the use's seed), morphing from a quarter of the period to two thirds. */
export function holdForm(f, t, d) {
  if (!f.on) return;
  const k = Math.max(0, Math.floor(t / HOLD_PERIOD));
  const u = t / HOLD_PERIOD - k;
  let shape = f.shape0;
  let sd = f.sd0;
  for (let i = 0; i < k; i++) {
    shape = nextForm(shape, rv(f.sd0, 20 + i));
    sd = rv(f.sd0, 60 + i);
  }
  const x = clamp((u - 0.25) / 0.4);
  f.shapeA = shape;
  f.sdA = sd;
  f.shapeB = nextForm(shape, rv(f.sd0, 20 + k));
  f.sdB = rv(f.sd0, 60 + k);
  f.m = x * x * (3 - 2 * x);
  f.morphing = f.m > 0 && f.m < 1;
  f.goal = f.m;
  const dr = f.d;
  dr.ph = d.ph;
  dr.grow = 0.4;
  dr.wph = t * 6;
  dr.sph = t * 0.4;
  dr.kick = d.kick;
  dr.bass = d.bass;
  dr.energy = d.energy;
  dr.mid = d.mid ?? 0.3;
  formFill(f.shapeA, f.sdA, dr, f.a);
  if (f.m > 0) formFill(f.shapeB, f.sdB, dr, f.b);
  else f.b.set(f.a);
}

/** The outline's radius of the record at the angle `a`: the two ends mixed by the morph. */
export function formOutline(f, a) {
  const ra = outlineR(a, f.a);
  return f.m > 0 ? ra + (outlineR(a, f.b) - ra) * f.m : ra;
}
