/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The ribbon's shape: one long band of cloth, cut lengthwise into five strands that lie edge to edge and are one band until they
// part. A form is a line through the air with a hint of which way the band's width lies; the dance (ribbon-dance.js) turns it,
// swings it, sends whips and turns down its length and parts the strands. Every point follows its place in the form on a spring
// that is softer toward the tail, so the band has weight: what the head does the tail does later and wider.
// Pure: numbers in, arrays written, nothing made per call. Units are the world's, about the spot the band hangs at
// (x across, y up, z toward the camera); the head flies ahead, the tail is nearest the camera.
//
//   SEG, STRANDS, HALF         the points along a strand, the strands, half a strand's width
//   FORMS                      the forms' names; `fan` is laid strand by strand, the others as one line
//   WHIPS, TURNS               how many whips and half turns can be on their way at once
//   createRibbon()             the arrays: `p` the strands' middle lines, `s` the unit vector across, `n` the face's, `w` half
//                              the width, `lit` how much of the light reaches each point past the other parts of the band
//   layRibbon(r, d, form, dt, snap)   writes the pose of the dance `d` in the pair of forms `form` (`{ a, b, k }`, the change from
//                              one to the other running from head to tail), `dt` seconds after the last; `snap` puts it there at once.
//                              `d.floor` is the height nothing of it goes under, `d.near` how big it is drawn
//   shadeRibbon(r, sun)        writes `lit` for light from the direction `sun` (`{ x, y, z }`)
//   boundsOf(r, out)           the box the band stands in

import { clamp, ease, springOver } from '../../num.js';

export const SEG = 112;
export const STRANDS = 5;
export const HALF = 0.27;
export const WHIPS = 6;
export const TURNS = 4;
const TAU = Math.PI * 2;
const PI = Math.PI;
const { sin, cos, exp, sqrt, abs, min, max } = Math;
const step = (a, b, x) => ease(clamp((x - a) / (b - a)));

/** A gift bow drawn with one line: a tail, the right loop, the left loop, the other tail. */
const BOW = Object.freeze([
  [4.6, -4.3, 1.8], [2.6, -2.6, 1.7], [0.5, -0.3, 1.2], [-2.6, 1.7, 1.7], [-6, 3.1, 1.3], [-8, 1.7, 0], [-6.4, -0.5, -1.2], [-2.8, -0.5, -0.9], [0, 0, -0.3],
  [2.8, -0.5, -0.9], [6.4, -0.5, -1.2], [8, 1.7, 0], [6, 3.1, 1.3], [2.6, 1.7, 1.7], [-0.5, -0.3, 1.2], [-2.6, -2.6, 1.7], [-4.6, -4.3, 1.8],
]);

// one point of a form, written by the functions below: the place, the hint for the width's direction, the turn about the line
const o = {
  x: 0, y: 0, z: 0, ux: 0, uy: 1, uz: 0, turn: 0,
};
/** The width lies along (`x`, `y`, `z`) as far as the line lets it. */
const across = (x, y, z) => { o.ux = x; o.uy = y; o.uz = z; };

const LINES = Object.freeze({
  // from far ahead on one side to close by on the other, waves running down it
  snake(s, d) {
    const w = TAU * (1.35 + 0.5 * d.tight) * s - d.phi;
    o.x = (0.5 - s) * 25;
    o.y = 2.5 * d.amp * sin(w) * (0.5 + 0.7 * s) + (0.5 - s) * 3.4;
    o.z = (s - 0.5) * 13 + 2.2 * d.amp * cos(w * 0.8);
    across(0.1, 1, 0.35);
    o.turn = 0.95 * sin(TAU * 1.15 * s - d.phi * 0.8);
  },
  // wound like a spring round a slanting line, small at the head, wide at the tail
  coil(s, d) {
    const a = TAU * (3.6 + 2.6 * d.tight) * s - d.phi;
    const r = (1.3 + 1.9 * s) * (0.55 + 0.45 * d.amp) * (1 - 0.45 * d.tight);
    const long = 1 - 0.35 * d.tight;
    o.x = (0.5 - s) * 21 * long; o.y = (0.5 - s) * 3 * long + r * cos(a); o.z = (s - 0.5) * 9 * long + r * sin(a);
    across(1, 0.1, -0.42);
  },
  // two great turns round the way itself: the flight goes through them
  loops(s, d) {
    const a = TAU * (2.35 + 1.2 * d.tight) * s - d.phi * 0.7;
    const r = (3.7 + 0.8 * s) * (0.75 + 0.25 * d.amp) * (1 - 0.4 * d.tight);
    o.x = r * 1.35 * cos(a); o.y = 0.4 + r * sin(a); o.z = (s - 0.5) * 21;
    across(0.12 * cos(a), 0.12 * sin(a), 1);
    o.turn = 0.35 * sin(a * 0.5 + d.phi);
  },
  // tied: three crossings, both ends free
  knot(s, d) {
    const a = 0.28 + (TAU - 0.56) * s + 0.12 * sin(d.phi);
    const r = 1.95 * (0.8 + 0.2 * d.amp) * (1 - 0.35 * d.tight);
    const end = max(step(0.13, 0, s), step(0.87, 1, s)) * (s < 0.5 ? 1 : -1);
    o.x = r * 1.25 * (sin(a) + 2 * sin(2 * a)) + end * 3.2;
    o.y = r * (cos(a) - 2 * cos(2 * a)) * 0.92 + 0.3 - abs(end) * 1.2;
    o.z = -r * 1.1 * sin(3 * a);
    // (flat toward the eye: across the line, in the picture)
    const tx = 1.25 * (cos(a) + 4 * cos(2 * a)); const ty = 0.92 * (-sin(a) + 4 * sin(2 * a));
    across(-ty, tx, 0.9);
    o.turn = 0.5 * sin(TAU * 2 * s - d.phi);
  },
  // a gift bow whose loops beat like wings
  bow(s, d) {
    const f = s * (BOW.length - 1);
    const i = min(BOW.length - 2, Math.floor(f));
    const t = f - i;
    const p0 = BOW[max(0, i - 1)]; const p1 = BOW[i]; const p2 = BOW[i + 1]; const p3 = BOW[min(BOW.length - 1, i + 2)];
    const c = (k) => 0.5 * (2 * p1[k] + (p2[k] - p0[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t * t + (3 * p1[k] - p0[k] - 3 * p2[k] + p3[k]) * t * t * t);
    const k = (0.72 + 0.28 * d.amp) * (1 - 0.35 * d.tight);
    const x = c(0); const y = c(1);
    const flap = (d.amp - 1) * 0.5 + 0.12 * sin(d.phi);
    const loop = clamp(abs(x) / 8) * (y > -1.2 ? 1 : 0);
    o.x = x * k; o.y = (y + abs(x) * flap * loop) * k + 0.5; o.z = c(2) * k * 1.3;
    across(0.1, 0.5, 1);
    o.turn = 0.3 * sin(TAU * s * 2 - d.phi);
  },
  // rolled up like a rose
  rose(s, d) {
    const a = TAU * (3.1 + 2.4 * d.tight) * (s ** 0.8) + d.phi * 0.5;
    const r = (0.35 + 4.9 * s) * (0.62 + 0.38 * d.amp) * (1 - 0.55 * d.tight);
    const h = (0.5 - s) * 1.6;
    // (seen from a little over it)
    o.x = r * 1.18 * cos(a); o.y = 0.4 + 0.62 * r * sin(a) + 0.8 * h; o.z = 0.78 * r * sin(a) - 0.6 * h;
    across(0.55 * cos(a), 0.78 + 0.34 * sin(a), -0.62 + 0.42 * sin(a));
  },
  // strands round a slanting line, together at its knots and wide between them
  cage(s, d) {
    o.x = (0.5 - s) * 23; o.y = (0.5 - s) * 3.2 + 1.1 * d.amp * sin(TAU * 0.8 * s - d.phi * 0.5); o.z = (s - 0.5) * 10;
    across(0, 1, 0.3);
    o.turn = 0.5 * sin(TAU * s - d.phi * 0.6);
  },
  // a ring with half a turn in it: its inside is its outside
  ring(s, d) {
    const a = TAU * s - PI * 0.4;
    const r = 4.5 * (0.72 + 0.28 * d.amp) * (1 - 0.4 * d.tight);
    o.x = r * 1.22 * cos(a); o.y = 0.5 + r * sin(a); o.z = r * 0.5 * sin(a + 0.8);
    across(0.5 * cos(a), 0.5 * sin(a), 1);
    o.turn = PI * 1.5 * s + d.phi * 0.5;
  },
  // laid in folds, one against the next
  folds(s, d) {
    const w = TAU * 3.5 * s;
    const long = 17 * (0.5 + 0.5 * d.amp) * (1 - 0.5 * d.tight);
    o.x = (0.5 - s) * long + 0.55 * sin(2 * w); o.y = 0.4 + 2.7 * (1.1 - 0.1 * d.amp) * sin(w - 0.4 * d.phi * step(0, 0.2, s)); o.z = (s - 0.5) * 7;
    across(0.45, 0.12, 1);
    o.turn = 0.16 * sin(w * 0.5 + d.phi);
  },
});
export const FORMS = Object.freeze([...Object.keys(LINES), 'fan']);

/** The strands of a form that is never one band: how far apart they stand of their own. */
const APART = Object.freeze({ cage: 1 });
/** The room the parted strands have in a form that bends sharply (1 elsewhere). */
const ROOM = Object.freeze({ folds: 0.45, rose: 0.6, coil: 0.75, knot: 0.8 });

const N = SEG * STRANDS;
export const createRibbon = () => ({
  p: new Float32Array(N * 3), s: new Float32Array(N * 3), n: new Float32Array(N * 3), w: new Float32Array(N), lit: new Float32Array(SEG).fill(1),
  // the middle line and the fan's blades on their springs: the places and how fast they move
  x: new Float32Array(SEG * 3), v: new Float32Array(SEG * 3), fx: new Float32Array(N * 3), fv: new Float32Array(N * 3),
});

// one line at work: the middle, the width's hint, the turn, then the frame
const cx = new Float32Array(SEG * 3);
const cu = new Float32Array(SEG * 3);
const ct = new Float32Array(SEG);
const side = new Float32Array(SEG * 3);
const face = new Float32Array(SEG * 3);
const line = new Float32Array(SEG * 3);
const flick = new Float32Array(SEG);

/** The share of the way to the second form at `s`: the change runs from the head to the tail. */
const reach = (k, s) => (k >= 1 ? 1 : step(0, 1, k * 1.6 - s * 0.6));

function lineOf(form, d) {
  const { a, k } = form;
  // (a still of the fan alone: every strand lies on its blade, so any line will do)
  const b = a === 'fan' && form.b === 'fan' ? 'snake' : form.b;
  for (let i = 0; i < SEG; i++) {
    const s = i / (SEG - 1);
    const at = i * 3;
    let g = reach(k, s);
    if (a === 'fan') g = 1; else if (b === 'fan') g = 0;
    let x = 0; let y = 0; let z = 0; let ux = 0; let uy = 0; let uz = 0; let turn = 0;
    if (g < 1) {
      LINES[a](s, d);
      const q = 1 - g;
      x += o.x * q; y += o.y * q; z += o.z * q; ux += o.ux * q; uy += o.uy * q; uz += o.uz * q; turn += o.turn * q; o.turn = 0;
    }
    if (g > 0) {
      LINES[b](s, d);
      x += o.x * g; y += o.y * g; z += o.z * g; ux += o.ux * g; uy += o.uy * g; uz += o.uz * g; turn += o.turn * g; o.turn = 0;
    }
    cx[at] = x; cx[at + 1] = y; cx[at + 2] = z;
    cu[at] = ux; cu[at + 1] = uy; cu[at + 2] = uz;
    ct[i] = turn;
  }
}

/** The whole band's turns: about its middle, by the dance's yaw, pitch and roll, and its size. */
const M = new Float32Array(9);
function turned(d) {
  const ca = cos(d.yaw); const sa = sin(d.yaw); const cb = cos(d.pitch); const sb = sin(d.pitch); const cc = cos(d.roll); const sc = sin(d.roll);
  M[0] = ca * cc + sa * sb * sc; M[1] = -ca * sc + sa * sb * cc; M[2] = sa * cb;
  M[3] = cb * sc; M[4] = cb * cc; M[5] = -sb;
  M[6] = -sa * cc + ca * sb * sc; M[7] = sa * sc + ca * sb * cc; M[8] = ca * cb;
}
const spin = (arr, at, k, up) => {
  const x = arr[at]; const y = arr[at + 1]; const z = arr[at + 2];
  arr[at] = (M[0] * x + M[1] * y + M[2] * z) * k; arr[at + 1] = (M[3] * x + M[4] * y + M[5] * z) * k + up; arr[at + 2] = (M[6] * x + M[7] * y + M[8] * z) * k;
};

/** The frame along the line `mid`: the width's direction and the face's, by the hint and the turn, never flipping from one point to the next. */
function frames(mid, hint, turnOf, outS, outN) {
  let px = 0; let py = 1; let pz = 0;
  for (let i = 0; i < SEG; i++) {
    const a = max(0, i - 1) * 3; const b = min(SEG - 1, i + 1) * 3; const at = i * 3;
    let tx = mid[b] - mid[a]; let ty = mid[b + 1] - mid[a + 1]; let tz = mid[b + 2] - mid[a + 2];
    let l = 1 / (sqrt(tx * tx + ty * ty + tz * tz) + 1e-6);
    tx *= l; ty *= l; tz *= l;
    let ux = hint[at]; let uy = hint[at + 1]; let uz = hint[at + 2];
    let q = ux * tx + uy * ty + uz * tz;
    ux -= q * tx; uy -= q * ty; uz -= q * tz;
    if (i > 0) {
      // the last point's direction carried along, so a hint that runs along the line for a while cannot turn the band over
      q = px * tx + py * ty + pz * tz;
      px -= q * tx; py -= q * ty; pz -= q * tz;
      if (ux * px + uy * py + uz * pz < 0) { ux = -ux; uy = -uy; uz = -uz; }
      ux = ux * 0.35 + px * 0.65; uy = uy * 0.35 + py * 0.65; uz = uz * 0.35 + pz * 0.65;
    }
    l = 1 / (sqrt(ux * ux + uy * uy + uz * uz) + 1e-6);
    ux *= l; uy *= l; uz *= l;
    px = ux; py = uy; pz = uz;
    const nx = ty * uz - tz * uy; const ny = tz * ux - tx * uz; const nz = tx * uy - ty * ux;
    const w = turnOf[i];
    const c = cos(w); const s = sin(w);
    outS[at] = ux * c + nx * s; outS[at + 1] = uy * c + ny * s; outS[at + 2] = uz * c + nz * s;
    outN[at] = nx * c - ux * s; outN[at + 1] = ny * c - uy * s; outN[at + 2] = nz * c - uz * s;
  }
}

/** The turns on their way down the band: each a half turn that has passed the points behind it. */
function turnsAt(d, s) {
  let w = d.over;
  for (let j = 0; j < TURNS; j++) if (d.turnAt[j] >= 0) w += PI * d.turnBy[j] * step(0, 0.34, d.turnAt[j] * 1.34 - s);
  return w;
}

/** The whips on their way: how far each throws the point at `s`, along the face and up. */
function whipAt(d, s, out) {
  out.x = 0; out.y = 0; out.z = 0;
  for (let j = 0; j < WHIPS; j++) {
    const at = d.whipAt[j];
    if (at < 0) continue;
    const q = (s - at) / (0.055 + 0.07 * (1 - s));
    if (q > 3 || q < -3.6) continue;
    // (a hump with a dip behind it, wilder toward the tail)
    const k = d.whipBy[j] * (exp(-q * q) - 0.55 * exp(-(q + 1.5) * (q + 1.5))) * (0.35 + 1.25 * s) * step(0, 0.05, s);
    out.x += k * d.whipX[j]; out.y += k * d.whipY[j]; out.z += k * 0.45;
  }
}
const kick = { x: 0, y: 0, z: 0 };

/** The fan: five blades from one hinge, each a wedge; `d.open` 0 shut to 1 a full half round. */
function bladeAt(k, s, d) {
  const span = 0.54 * clamp(d.open, 0.02, 1.25);
  const a = (k - 2) * span + d.fanLean + 0.1 * sin(d.phi + k);
  const r = (0.25 + 9.4 * s) * (0.55 + 0.45 * d.amp);
  o.x = r * sin(a) * 1.1; o.y = -3 + r * cos(a); o.z = 1.6 - 2.6 * s * s + 0.5 * sin(s * 5 - d.phi * 2 + k * 0.9) * s;
  o.ux = cos(a); o.uy = -sin(a); o.uz = 0;
  return max(0.05, r * Math.tan(min(span, 1.1) / 2) * 1.12);
}

/** The springs over `dt`, a point: softer toward the tail, and any step holds; `still` puts each point at its goal. */
const C = new Float32Array(SEG * 4);
function springs(dt, still) {
  if (still) C.fill(0);
  else for (let i = 0; i < SEG; i++) springOver(5 - 2.8 * (i / (SEG - 1)), 0.5, dt, C, i * 4);
}
/** The number `at` of `x` (its speed in `v`) on the spring of the point `i`, toward `g`. */
function follow(x, v, at, i, g) {
  const d = x[at] - g;
  const b = v[at];
  x[at] = g + d * C[i * 4] + b * C[i * 4 + 1];
  v[at] = d * C[i * 4 + 2] + b * C[i * 4 + 3];
}

export function layRibbon(r, d, form, dt, snap = false) {
  const { a: from, b: to } = form;
  const size = d.size * d.near;
  lineOf(form, d);
  turned(d);
  springs(max(0, dt), snap);
  const fans = (from === 'fan' ? 1 : 0) + (to === 'fan' ? 2 : 0);
  // the middle line on its springs, and the whips on their way down it
  for (let i = 0; i < SEG; i++) {
    const s = i / (SEG - 1);
    const at = i * 3;
    spin(cx, at, size, d.lift);
    spin(cu, at, 1, 0);
    ct[i] += turnsAt(d, s) + d.wring * (s - 0.5);
    whipAt(d, s, kick);
    for (let f = 0; f < 3; f++) follow(r.x, r.v, at + f, i, cx[at + f]);
    line[at] = r.x[at] + kick.x * size;
    // (it never goes into the ground: near it the band is laid along it)
    const over = r.x[at + 1] + kick.y * size - d.floor - 0.8;
    line[at + 1] = d.floor + 0.8 + (over < 1 ? exp(over - 1) : over);
    line[at + 2] = r.x[at + 2] + kick.z * size;
    flick[i] = kick.z;
  }
  frames(line, cu, ct, side, face);
  const k0 = ease(form.k);
  const own = (APART[from] ?? 0) * (1 - k0) + (APART[to] ?? 0) * k0;
  const parted = clamp(max(d.split, own), 0, 1.4);
  const room = d.room * ((ROOM[from] ?? 1) * (1 - k0) + (ROOM[to] ?? 1) * k0);
  for (let i = 0; i < SEG; i++) {
    const s = i / (SEG - 1);
    const at = i * 3;
    // it narrows to its two ends
    const taper = 0.62 + 0.38 * step(0, 0.1, s) * step(1, 0.9, s);
    const half = HALF * d.wide * taper * size * (1 + d.hems * d.level[Math.floor(s * (d.level.length - 1))]);
    // how the strands part: free at the tail when the snare cuts them, gathered at the knots of a cage
    const knots = 0.12 + 0.88 * abs(sin(TAU * s - d.phi * 0.35));
    const loose = step(0.04, 0.45, s);
    const gather = own * knots + (1 - own) * loose;
    const q = clamp(parted) * (own + (1 - own) * loose);
    const rad = parted * gather * room * size;
    const fan = fans === 0 ? 0 : fans === 3 ? 1 : fans === 2 ? reach(form.k, s) : 1 - reach(form.k, s);
    const twine = d.swirl + s * (2.2 + d.twirl);
    for (let k = 0; k < STRANDS; k++) {
      const j = (k * SEG + i) * 3;
      let sx = side[at]; let sy = side[at + 1]; let sz = side[at + 2];
      let nx = face[at]; let ny = face[at + 1]; let nz = face[at + 2];
      const lie = (k - 2) * 2 * half * (1 - q);
      let gx = line[at] + sx * lie; let gy = line[at + 1] + sy * lie; let gz = line[at + 2] + sz * lie;
      let hw = half * (1 + 0.5 * q);
      if (q > 0) {
        const a = (k * TAU) / STRANDS + twine;
        const ca = cos(a) * rad; const sa = sin(a) * rad;
        gx += sx * ca + nx * sa; gy += sy * ca + ny * sa; gz += sz * ca + nz * sa;
        // a strand lies round the middle, its face outward
        const b = ((((k * TAU) / STRANDS + PI) % PI) - PI / 2 + twine) * q;
        const cb = cos(b); const sb = sin(b);
        const mx = sx * cb + nx * sb; const my = sy * cb + ny * sb; const mz = sz * cb + nz * sb;
        nx = nx * cb - sx * sb; ny = ny * cb - sy * sb; nz = nz * cb - sz * sb;
        sx = mx; sy = my; sz = mz;
      }
      if (fan > 0) {
        const blade = bladeAt(k, s, d) * size;
        follow(r.fx, r.fv, j, i, o.x * size); follow(r.fx, r.fv, j + 1, i, o.y * size + d.lift); follow(r.fx, r.fv, j + 2, i, o.z * size + flick[i] * 1.6);
        gx += (r.fx[j] - gx) * fan; gy += (r.fx[j + 1] - gy) * fan; gz += (r.fx[j + 2] - gz) * fan;
        if (sx * o.ux + sy * o.uy + sz * o.uz < 0) { sx = -sx; sy = -sy; sz = -sz; }
        sx += (o.ux - sx) * fan; sy += (o.uy - sy) * fan; sz += (o.uz - sz) * fan;
        hw += (blade - hw) * fan;
      } else { r.fx[j] = gx; r.fx[j + 1] = gy; r.fx[j + 2] = gz; r.fv[j] = r.fv[j + 1] = r.fv[j + 2] = 0; }
      r.p[j] = gx; r.p[j + 1] = max(gy, d.floor); r.p[j + 2] = gz;
      r.s[j] = sx; r.s[j + 1] = sy; r.s[j + 2] = sz;
      r.n[j] = nx; r.n[j + 1] = ny; r.n[j + 2] = nz;
      r.w[k * SEG + i] = hw;
    }
  }
  if (parted > 0 || fans > 0) for (let k = 0; k < STRANDS; k++) square(r, k * SEG * 3, clamp(max(parted * 3, fans > 0 ? 1 : 0)));
}

/** The width and the face of one strand stand square to its own line, `by` 0 to 1 (while the band is one, all have the middle's). */
function square(r, from, by) {
  for (let i = 0; i < SEG; i++) {
    const at = from + i * 3; const a = from + max(0, i - 1) * 3; const b = from + min(SEG - 1, i + 1) * 3;
    let tx = r.p[b] - r.p[a]; let ty = r.p[b + 1] - r.p[a + 1]; let tz = r.p[b + 2] - r.p[a + 2];
    let l = 1 / (sqrt(tx * tx + ty * ty + tz * tz) + 1e-6);
    tx *= l; ty *= l; tz *= l;
    let sx = r.s[at]; let sy = r.s[at + 1]; let sz = r.s[at + 2];
    const q = (sx * tx + sy * ty + sz * tz) * by;
    sx -= q * tx; sy -= q * ty; sz -= q * tz;
    l = 1 / (sqrt(sx * sx + sy * sy + sz * sz) + 1e-6);
    sx *= l; sy *= l; sz *= l;
    r.s[at] = sx; r.s[at + 1] = sy; r.s[at + 2] = sz;
    const nx = ty * sz - tz * sy; const ny = tz * sx - tx * sz; const nz = tx * sy - ty * sx;
    r.n[at] += (nx - r.n[at]) * by; r.n[at + 1] += (ny - r.n[at + 1]) * by; r.n[at + 2] += (nz - r.n[at + 2]) * by;
  }
}

/** Every fourth point stands for the band where it shades itself. */
const EVERY = 4;
const few = Math.floor((SEG - 1) / EVERY) + 1;
const dark = new Float32Array(few);
export function shadeRibbon(r, sun) {
  const mid = 2 * SEG * 3;
  for (let i = 0; i < few; i++) {
    const a = mid + i * EVERY * 3;
    let lit = 1;
    for (let j = 0; j < few; j++) {
      if (abs(i - j) < 3) continue;
      const b = mid + j * EVERY * 3;
      const x = r.p[b] - r.p[a]; const y = r.p[b + 1] - r.p[a + 1]; const z = r.p[b + 2] - r.p[a + 2];
      const far = x * x + y * y + z * z;
      // what is close takes the sky's light away, what stands toward the sun takes the sun's
      if (far < 5) lit *= 1 - 0.16 * (1 - far / 5);
      const to = x * sun.x + y * sun.y + z * sun.z;
      if (to > 0.6) {
        const off = far - to * to;
        if (off < 1.6) lit *= 1 - 0.42 * (1 - off / 1.6) * (1 - clamp((to - 6) / 8));
      }
    }
    dark[i] = max(0.3, lit);
  }
  for (let i = 0; i < SEG; i++) {
    const f = min(few - 1.001, i / EVERY);
    const j = Math.floor(f);
    r.lit[i] = dark[j] + (dark[j + 1] - dark[j]) * (f - j);
  }
}

export function boundsOf(r, out) {
  out.x0 = out.y0 = out.z0 = Infinity;
  out.x1 = out.y1 = out.z1 = -Infinity;
  for (let k = 0; k < STRANDS; k++) {
    for (let i = 0; i < SEG; i += 3) {
      const at = (k * SEG + i) * 3;
      out.x0 = min(out.x0, r.p[at]); out.x1 = max(out.x1, r.p[at]);
      out.y0 = min(out.y0, r.p[at + 1]); out.y1 = max(out.y1, r.p[at + 1]);
      out.z0 = min(out.z0, r.p[at + 2]); out.z1 = max(out.z1, r.p[at + 2]);
    }
  }
  return out;
}
