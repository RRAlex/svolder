/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The liquid blobs' pure logic: which visits have them, what one rising looks like and where every drop of it is at an
// age. No clock, no DOM, seeded hashes only.
//
//   FINISHES, FORMS, LIQUID      the looks, the arrangements and the numbers
//   pickLiquid(seed, kind, wet)  -> `{ shown, size, side, count, offset, finishes, forms, phase }`: a visit's own choices;
//                                `wet`: the world has a river
//   episodeOf(pick, n, out)      -> `{ finish, form, next }` of the n-th rising: finish and forms change from one to the next
//   riseOf(age)                  0 (under water) to 1 (risen), at the start and the end of a rising's life
//   leadOf(age, near, far)           how far ahead of the camera the cluster is at `age`, ending `near` ahead
//   hit(s, v, most),             a hit's answer: a critically damped spring `{ x, v }` at rest 0 that each hit pushes on
//   settle(s, w, dt)             from where it is (`v`: the push), so it never restarts; the push grows weaker as the
//                                answer nears `most`, so hits in quick succession add up to no more than that
//   marginOf(k, bass)            how far the surface can stand outside the balls' own box at smoothing `k`
//   liftOf(age, i)               the height drop `i` is thrown to by a drop of the music at `age` seconds after it
//   shapeOf(pick, ep, o, out)    writes the balls `[x, y, z, r]` (metres about the anchor on the water) into `out`
//   ripplesOf(pick, age, out)    writes the rings on the water `[dx, dz, ageOfRing, strength]` into `out`; -> how many

import { hashStr, mulberry } from '../rng.js';
import { clamp, sst as smooth } from '../num.js';

export const FINISHES = Object.freeze(['chrome', 'oil', 'glass']);
export const FORMS = Object.freeze(['bloom', 'halo', 'column', 'twins']);

export const LIQUID = Object.freeze({
  /** The share of the visits of a world with a river that carry the blobs. */
  share: 0.58,
  /** How long one rising lasts, how long it takes to come up and to go back, seconds. */
  life: 16,
  up: 3.2,
  down: 2.8,
  /** A new rising may begin on a beat whose number is a multiple of this. */
  phrase: 16,
  /** How far ahead of the camera the cluster starts and ends. */
  far: 36,
  near: 19,
  /** Balls: one core, the neck's three, one falling drip, then the satellites. */
  fixed: 5,
  satellites: Object.freeze({ webgpu: 8, webgl2: 6 }),
  most: 13,
});

const TAU = Math.PI * 2;

export function pickLiquid(seed, kind, wet = true, tier = 'webgpu') {
  const r = mulberry(hashStr(`liquid:${seed}\u0000${kind}`));
  const u = r();
  const shown = wet && (kind === 'ground' || kind === 'mirror') && u < LIQUID.share;
  const sats = LIQUID.satellites[tier] ?? LIQUID.satellites.webgl2;
  const count = sats - Math.floor(r() * 3);
  return {
    shown,
    size: 2.3 + r() * 0.7,
    side: r() < 0.5 ? -1 : 1,
    offset: 3.2 + r() * 1.8,
    count,
    finishes: Math.floor(r() * FINISHES.length),
    forms: Math.floor(r() * FORMS.length),
    phase: r() * TAU,
    ...dropsOf(Math.floor(r() * 1e6)),
  };
}

/** Every satellite's own size and reach (0 to 1), drawn once a visit. */
function dropsOf(seed) {
  const sizes = new Float32Array(LIQUID.most);
  const reaches = new Float32Array(LIQUID.most);
  for (let i = 0; i < LIQUID.most; i++) {
    const r = mulberry(seed + i * 97);
    sizes[i] = r();
    reaches[i] = r();
  }
  return { sizes, reaches };
}

export function episodeOf(pick, n, out = {}) {
  const form = (pick.forms + n) % FORMS.length;
  out.finish = (pick.finishes + n) % FINISHES.length;
  out.form = form;
  out.next = (form + 1 + (n % 3)) % FORMS.length;
  return out;
}

export const riseOf = (age) => smooth(0, LIQUID.up, age) * (1 - smooth(LIQUID.life - LIQUID.down, LIQUID.life, age));

export const leadOf = (age, near = LIQUID.near, far = LIQUID.far) => far + (near - far) * clamp(age / LIQUID.life);

export function hit(s, v, most = Infinity) {
  s.v = Math.max(s.v, v * clamp(1 - s.x / most));
}

export function settle(s, w, dt) {
  const e = Math.exp(-w * dt);
  const c = s.v + w * s.x;
  s.x = (s.x + c * dt) * e;
  s.v = (s.v - w * c * dt) * e;
}

export const marginOf = (k, bass) => k * (0.3 + 0.3 * bass) + 0.3;

/** The smoothing a ball of radius `r` takes part with: none at radius 0, so a ball that goes leaves no step behind. */
export const smoothingOf = (k, r) => Math.max(Math.min(k, r * 2.5), 1e-3);

export function liftOf(age, i) {
  const a = age - (i % 5) * 0.05;
  if (a <= 0) return 0;
  const v = 9 + (i % 3) * 2.2;
  return Math.max(0, v * a - 7.5 * a * a);
}

const at = [0, 0, 0];

/** Satellite `i` of `n` in the arrangement `form`, a unit place about the core at time `t`. */
function placeOf(form, i, n, t, phase, out) {
  const k = (i + 0.5) / n;
  if (form === 0) { // bloom: a slowly turning shell
    const th = i * 2.39996 + t * 0.55 + phase;
    const ph = Math.acos(1 - 2 * k) + Math.sin(t * 0.7 + i) * 0.35;
    out[0] = Math.sin(ph) * Math.cos(th);
    out[1] = Math.cos(ph) * 0.85;
    out[2] = Math.sin(ph) * Math.sin(th);
  } else if (form === 1) { // halo: a tilted ring of drops
    const th = TAU * k + t * 0.8 + phase;
    out[0] = Math.cos(th) * 1.25;
    out[1] = Math.sin(th) * 0.45 + Math.sin(th * 2 + t) * 0.12;
    out[2] = Math.sin(th) * 1.05;
  } else if (form === 2) { // column: a climbing helix
    const th = k * TAU * 2 + t * 1.1 + phase;
    out[0] = Math.cos(th) * (0.75 - 0.3 * k);
    out[1] = -0.55 + 2.1 * k;
    out[2] = Math.sin(th) * (0.75 - 0.3 * k);
  } else { // twins: two bodies orbiting one another
    const half = i % 2 ? 1 : -1;
    const turn = t * 0.65 + phase;
    const th = i * 2.1 + t * 1.3;
    out[0] = half * Math.cos(turn) * 1.15 + Math.cos(th) * 0.45;
    out[1] = half * 0.25 + Math.sin(th * 0.8) * 0.45;
    out[2] = half * Math.sin(turn) * 1.15 + Math.sin(th) * 0.45;
  }
  return out;
}

const a = [0, 0, 0];
const b = [0, 0, 0];

/** Ball `n` of `out`. */
function put(out, n, x, y, z, r) {
  out[n * 4] = x;
  out[n * 4 + 1] = y;
  out[n * 4 + 2] = z;
  out[n * 4 + 3] = r;
}

/** How long one drip takes to fall, and how many fall whole while the body is up. */
const DRIP = 2.5;
const DRIPS = Math.floor((LIQUID.life - LIQUID.up - LIQUID.down) / DRIP);

/**
 * The balls of rising `ep` (`episodeOf`'s) into `out` (`Float32Array` of 4 per ball, at least `LIQUID.most`). `o`:
 * `{ age, t, bass, split, squeeze, lift, low }` (`bass` 0 to 1, the level; `split` and `squeeze` 0 to about 1, a snare's
 * and a kick's answer; `lift` seconds since a drop, or a negative number for none; `low` the body's height, 1 when not
 * given). -> how many balls are in use; the rest are zeroed.
 */
export function shapeOf(pick, ep, o, out) {
  const S = pick.size;
  const age = o.age;
  const t = o.t;
  const up = riseOf(age);
  const H = S * 2.2 * (o.low ?? 1);
  const morph = smooth(0.45, 0.62, age / LIQUID.life);
  const throwAt = o.lift >= 0 ? o.lift : -1;
  const coreY = -1.6 * S + (H + 1.6 * S) * up + Math.sin(t * 1.3 + pick.phase) * 0.25 * up
    + (throwAt >= 0 ? liftOf(throwAt, 0) * 0.35 * up : 0);
  const pull = 1 - 0.45 * o.bass + 0.8 * o.split;
  put(out, 0, 0, coreY, 0, S * (1 + 0.12 * o.squeeze + 0.1 * o.bass) * (0.5 + 0.5 * up));
  // the neck: from the water to the body, thinning as the body climbs away (it pinches off) and back as it returns
  const stretch = clamp(coreY / H, 0, 1.4);
  const neck = S * 0.62 * (1 - smooth(0.45, 1.02, stretch)) * (coreY > -S ? 1 : 0);
  for (let i = 0; i < 3; i++) {
    const f = 0.06 + i * 0.3;
    put(out, 1 + i, Math.sin(t * 1.9 + i * 2) * 0.12 * S, Math.max(0, coreY) * f, Math.cos(t * 1.6 + i) * 0.12 * S,
      i === 0 ? neck * 1.5 : neck * (1 - 0.18 * i));
  }
  // drops fall from the body into the river one after another: each grows out of the body and is gone under the water,
  // and the last one is down before the body sinks
  const since = age - LIQUID.up;
  const turn = Math.floor(since / DRIP);
  const d = since / DRIP - turn;
  const falls = turn >= 0 && turn < DRIPS;
  const dripY = coreY - S * 0.7 - d * d * Math.max(0, coreY - S * 0.7);
  put(out, 4, Math.cos(pick.phase) * S * 0.9, dripY, Math.sin(pick.phase) * S * 0.9,
    falls ? S * 0.28 * (1 - 0.3 * d) * smooth(0, 0.25, d) * (1 - smooth(0.85, 1, d)) : 0);
  let n = LIQUID.fixed;
  const sats = pick.count;
  for (let i = 0; i < sats; i++) {
    placeOf(ep.form, i, sats, t, pick.phase, a);
    placeOf(ep.next, i, sats, t, pick.phase, b);
    const size = S * (0.32 + pick.sizes[i] * 0.34);
    const reach = S * (1.4 + pick.reaches[i] * 0.55) * pull * (0.2 + 0.8 * up);
    for (let c = 0; c < 3; c++) at[c] = a[c] + (b[c] - a[c]) * morph;
    const lift = throwAt >= 0 ? liftOf(throwAt, i + 1) * up : 0;
    put(out, n++, at[0] * reach, coreY + at[1] * reach + lift, at[2] * reach, size * (1 + 0.15 * o.squeeze) * (0.35 + 0.65 * up));
  }
  for (let i = n * 4; i < out.length; i++) out[i] = 0;
  return n;
}

const HERE = Object.freeze([0, 0]);

/** Ring `n` of `out`, when its age is in a ring's life and a slot is free. -> the rings written now. */
function ring(out, n, dx, dz, age, strength) {
  if (age < 0 || age > 3.5 || n >= 4) return n;
  put(out, n, dx, dz, age, strength);
  return n + 1;
}

/**
 * The rings on the water at `age` of a rising into `out` (4 per ring, 4 rings): where it came up, where its drips land
 * and where it goes back. `left` is the place it came up, about the cluster's foot now (the foot travels on; the rings it
 * left stay). -> how many.
 */
export function ripplesOf(pick, age, out, left = HERE) {
  out.fill(0);
  let n = ring(out, 0, left[0], left[1], age - 0.5, 1);
  n = ring(out, n, left[0], left[1], age - 1.5, 0.7);
  n = ring(out, n, 0, 0, age - (LIQUID.life - LIQUID.down * 0.6), 1);
  const landed = Math.min(DRIPS, Math.floor((age - LIQUID.up) / DRIP));
  if (landed >= 1) {
    const S = pick.size;
    n = ring(out, n, Math.cos(pick.phase) * S * 0.9, Math.sin(pick.phase) * S * 0.9, age - LIQUID.up - landed * DRIP, 0.55);
  }
  return n;
}
