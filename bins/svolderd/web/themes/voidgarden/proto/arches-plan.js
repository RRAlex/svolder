/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What the arches (./arches.js) are built of and where each stone lies: pure numbers, no three, no clock.
//
// There are four builds of one place (`FORMS`):
//   nave    a drowned hall without a roof: great arches in a row, two or three tiers of arcade along both sides
//   ruin    what is left of a taller one: single leaning arches, a few wall pieces, stones in the grass, the sky open
//   arena   round theatres one after another, each with a gate, tiers of arcade all round a lake and a stone wheel in its middle
//   sunk    the nave under water to the springing of its arches: rows of half rounds that the water makes whole
//
// All four are laid of the same stones, so one can become another stone by stone. The way ahead is cut in cells of one stride; `lay`
// gives a cell's stones for a form: `GREATS` large ones, `SMALLS` small ones and `PANELS` pieces of wall, each a row of numbers.
//
//   pairOf(names)            the numbers of a visit's two builds
//   proportions(mood, r)     the numbers a build is drawn from, each with what in the music sets it (`TABLE`)
//   lay(P, form, n, out)     the stones of cell `n`: rows of `ROW` numbers in `out.greats`, `out.smalls`, `out.panels`; `out.strings` and `out.fires`
//   ground(P, W, d, z)       the ground's height `d` across from the flight line, `W` the weights of the forms (`weights(P, at)`)

import { hash2, noise } from './noise.js';
import { clamp, lerp, mod, sst } from '../num.js';
import { sized } from './forms.js';

export const [NAVE, RUIN, ARENA, SUNK] = [0, 1, 2, 3];

export const CELLS = 9;
export const GREATS = 48;
const RING = 19;
const TOPS = 4;
/** The pieces of wall a cell has, both sides together; the loose stones beside them. */
export const PANELS = 24;
const LOOSE = 24;
export const SMALLS = PANELS * (RING + TOPS) + LOOSE;
/** A row: place and own number, turn (a quaternion), half sizes and kind. A piece of wall: place and own number, turn, half width, height,
 * springing height of its opening, radius of it, and the heights its broken edge runs through at its two ends. */
export const ROW = 12;
export const WALL_ROW = 16;
export const STRINGS = 2;
/** From the flight line to the water's edge. */
export const QUAY = 15.5;

/** Every number a listener's ear sets, and what it hears: `[from, to, measure]`, the measure's name of the song's mood (0 to 1); a minus runs it the other way. */
export const TABLE = Object.freeze({
  stride: [42, 56, 'bass'], // heavy: wider steps
  half: [21, 25, 'bass'], // heavy: wider arches
  high: [13, 21, 'bright'], // bright: taller piers
  point: [1.02, 1.42, 'minor'], // minor: pointed; major: round
  bays: [2, 4, 'dense'], // busy drums: more, narrower arcades
  tiers: [2, 3, 'loud'], // loud: a third tier
  broken: [0.55, 0.05, 'dense'], // sparse: more has fallen
  moss: [1, 0, 'tempo'], // slow: overgrown, and the water lies still
  warm: [1, 0, 'minor'], // major: warm stone
  wheel: [23.5, 28, 'bright'], // bright: the arena's wheel stands higher
  rise: [0.4, 3.4, 'bright'], // bright: sunken arches stand further out of the water
});

/** The builds, and the music each is for (./forms.js). */
export const FORMS = Object.freeze({
  nave: { by: { loud: 1, dense: 0.8 } }, // the whole one: full and loud
  ruin: { by: { dense: 0, loud: 0.15, minor: 0.9 } }, // bare, quiet, minor: much has fallen
  arena: { by: { tempo: 1, dense: 1 } }, // fast, and drums that go round
  sunk: { by: { bass: 1, tempo: 0 } }, // deep and slow
});

const { abs, cos, sin, sqrt, floor, round, min, max, PI, acos, hypot } = Math;

const ORDER = Object.keys(FORMS);
export const pairOf = (names) => names.map((name) => ORDER.indexOf(name));

export function proportions(mood, r) {
  const P = sized(TABLE, mood, r, {}, { loose: 0.16, wild: true });
  P.bays = round(P.bays);
  P.tiers = P.tiers > 2.55 ? 3 : 2;
  // round, or well pointed: nothing between
  P.point = P.point < 1.16 ? 1.02 : 1.2 + 0.7 * (P.point - 1.16);
  P.wall = P.half + 14 + 2 * r();
  return P;
}

/** What follows from the proportions: the arena's round, the arcades' heights, how deep the nave sinks. */
export function finishPlan(P) {
  P.turn = 3 * P.stride; // from gate to gate
  P.round = 1.5 * P.stride - 5; // an arena's radius
  P.gate = 0.36; // the angle a gate takes at each end
  P.bay = P.stride / P.bays;
  P.sink = P.high - P.rise; // the springing of the great arches comes to stand just over the water
  // the lower arcade of a nave that sinks springs where the great arches do
  P.low = clamp(P.high - 2.2, 8.4, 13.5);
  return P;
}

export const own = (P, n, k) => hash2(n * 7 + k * 131, P.off + k * 17 + 11);

/** The great arch of cell `n` in the nave: its half span, springing height, the radius of its arcs, how much of it fell and from which side. */
export function archOf(P, n) {
  const h = own(P, n, 1);
  const a = P.half + 1.2 * (h - 0.5);
  const fell = own(P, n, 3);
  return { a, hs: P.high + 2.4 * (own(P, n, 2) - 0.5), rho: a * P.point, brk: fell < P.broken ? 0.16 + 0.3 * own(P, n, 4) : 0, side: h > 0.5 ? 1 : -1 };
}

// ------------------------------------------------------------------ rows
/** Writes a stone: its place, its own axes (unit vectors: across the ring, along it, through it), its half sizes, its kind. */
function put(out, i, x, y, z, ex, ey, ez, hx, hy, hz, self, kind) {
  const o = i * ROW;
  out[o] = x; out[o + 1] = y; out[o + 2] = z; out[o + 3] = self;
  quat(out, o + 4, ex, ey, ez);
  out[o + 8] = hx; out[o + 9] = hy; out[o + 10] = hz; out[o + 11] = kind;
}
function quat(out, o, a, b, c) {
  const t = a[0] + b[1] + c[2];
  let x; let y; let z; let w;
  if (t > 0) { const s = sqrt(t + 1) * 2; w = s / 4; x = (b[2] - c[1]) / s; y = (c[0] - a[2]) / s; z = (a[1] - b[0]) / s; } else if (a[0] > b[1] && a[0] > c[2]) {
    const s = sqrt(max(1 + a[0] - b[1] - c[2], 1e-9)) * 2; w = (b[2] - c[1]) / s; x = s / 4; y = (b[0] + a[1]) / s; z = (c[0] + a[2]) / s;
  } else if (b[1] > c[2]) { const s = sqrt(max(1 + b[1] - a[0] - c[2], 1e-9)) * 2; w = (c[0] - a[2]) / s; x = (b[0] + a[1]) / s; y = s / 4; z = (c[1] + b[2]) / s; } else {
    const s = sqrt(max(1 + c[2] - a[0] - b[1], 1e-9)) * 2; w = (a[1] - b[0]) / s; x = (c[0] + a[2]) / s; y = (c[1] + b[2]) / s; z = s / 4;
  }
  const l = 1 / (hypot(x, y, z, w) || 1);
  out[o] = x * l; out[o + 1] = y * l; out[o + 2] = z * l; out[o + 3] = w * l;
}
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = 1 / (hypot(a[0], a[1], a[2]) || 1); return [a[0] * l, a[1] * l, a[2] * l]; };

/** A stone that lies where it fell, `y` its middle. */
function fallen(out, i, x, y, z, hx, hy, hz, a, b, kind) {
  const w = a * 6.283;
  const ex = unit([cos(w), (b - 0.5) * 0.9, sin(w)]);
  const ez = unit(cross(ex, [(a - 0.5) * 0.8, 1, (b - 0.5) * 0.8]));
  put(out, i, x, y, z, ex, cross(ez, ex), ez, hx, hy, hz, a, kind);
}
/** A stone out of sight: under the ground of its place, its size kept, so it can rise. */
const hidden = (out, i, x, z, self, kind) => put(out, i, x, -9 - 4 * self, z, [1, 0, 0], [0, 1, 0], [0, 0, 1], 1, 1, 1, self, kind);

/** The curve of an arch at `t` (-1 to 1 from foot to foot over its top): across, up, and the outward direction there. */
function curve(t, a, hs, rho, to) {
  const top = acos(clamp((rho - a) / rho, -1, 1));
  const whole = hs + rho * top;
  const s = t < 0 ? -1 : 1;
  const up = (1 - abs(t)) * whole;
  const arc = max(up - hs, 0) / rho;
  to.s = s; to.up = up; to.whole = whole;
  to.c = cos(arc) * s; to.n = sin(arc);
  to.u = s * (up < hs ? a : a - rho + cos(arc) * rho);
  to.v = up < hs ? up : hs + sin(arc) * rho;
  return to;
}
const at = {};

/** A great arch of 43 stones in the plane that `u` (a level unit vector) and the height span. `keep(t, i)`: 0 a stone of it that fell. */
function greatArch(P, out, line, { n, d, z, a, hs, rho, u = [1, 0, 0], thick = 2.1, deep = 2.9, keep = null, lean = 0, foot = QUAY + 2 }) {
  const NB = 43;
  const through = [-u[2], 0, u[0]];
  for (let i = 0; i < NB; i++) {
    const o = own(P, n * 53 + i, 6);
    const o2 = own(P, n * 53 + i, 7);
    const t = ((i + 0.5) / NB) * 2 - 1;
    curve(t, a, hs, rho, at);
    const proud = 0.34 * sst(3.4, 2.6, at.up) + 0.24 * sst(1.5, 0.9, abs(at.up - hs)) + (abs(t) < 0.02 ? 0.26 : 0);
    const h = [thick * (1 + proud), (at.whole / NB) * 0.97, deep * (1 + proud)];
    if (keep && !keep(t, o, at)) {
      const side = at.s;
      const zz = z + (o - 0.5) * 24;
      fallen(out, i, line(zz) + d + side * (foot + 9 * o2), 1.4 + 0.7 * o, zz, h[0] * (0.62 + 0.3 * o2), h[1] * (0.62 + 0.3 * o2), h[2] * (0.62 + 0.3 * o2), o, o2, 0);
      continue;
    }
    // (each half leans in or out over its own foot)
    const l = lean * at.s;
    const du = at.u + l * at.v;
    const zz = z + u[2] * du;
    const ex = unit([u[0] * at.c, at.n, u[2] * at.c]);
    put(out, i, line(zz) + d + u[0] * du, at.v, zz, ex, cross(through, ex), through, h[0], h[1], h[2], o, 0);
  }
}

/** A bay of arcade: its piece of wall, the stones round its opening and the course on it. `cut` the heights (shares of its own) its
 * broken edge runs through at its two ends, 1.2 and more: whole. */
function bay(P, out, j, line, id, { d, y, z, u, w, h, hs, r, cut = [2, 2], deep = 1.75, tag = 1 }) {
  const through = [-u[2], 0, u[0]];
  const base = j * (RING + TOPS);
  const o0 = j * WALL_ROW;
  const W = out.panels;
  const self = hash2(id, P.off + 71);
  W[o0] = line(z) + d; W[o0 + 1] = y; W[o0 + 2] = z; W[o0 + 3] = self;
  quat(W, o0 + 4, u, [0, 1, 0], through);
  W[o0 + 8] = w / 2; W[o0 + 9] = h; W[o0 + 10] = hs; W[o0 + 11] = r;
  W[o0 + 12] = cut[0] * h; W[o0 + 13] = cut[1] * h; W[o0 + 14] = 1; W[o0 + 15] = 0;
  const whole = hs + (r * PI) / 2;
  const edge = (du) => h * lerp(cut[0], cut[1], clamp(du / w + 0.5));
  for (let i = 0; i < RING + TOPS; i++) {
    const a = hash2(id * 31 + i, P.off + 5);
    const b = hash2(id * 31 + i, P.off + 6);
    let du; let v; let ex; let ey; let hx; let hy; let hz; let s0 = 1;
    if (i < RING) {
      const t = ((i + 0.5) / RING) * 2 - 1;
      const s = t < 0 ? -1 : 1;
      s0 = s;
      const up = (1 - abs(t)) * whole;
      const arc = max(up - hs, 0) / r;
      du = s * cos(arc) * r; v = up < hs ? up : hs + sin(arc) * r;
      const proud = 0.4 * sst(1.5, 0.8, abs(up - hs)) + 0.35 * sst(1.6, 1, up);
      ex = [u[0] * cos(arc) * s, sin(arc), u[2] * cos(arc) * s];
      ey = cross(through, ex);
      hx = 1.05 + 0.6 * proud; hy = (whole / RING) * 0.97; hz = deep * (1 + proud);
    } else {
      const k = i - RING;
      du = (k - 1.5) * (w / TOPS); v = h - 0.9 + (a - 0.5) * 0.12;
      ex = u; ey = [0, 1, 0];
      hx = (w / TOPS / 2) * 0.985; hy = 0.78 + 0.12 * a; hz = deep * 1.26 + 0.25 * b;
    }
    if (v + 0.6 > edge(du) + 0.8 * (a - 0.7) || (i < RING && edge(s0 * r) < h * 0.62 && v > hs * 0.98 && edge(-s0 * r) < h * 0.62)) {
      // it lies at the wall's foot
      const zz = z + u[2] * du + (b - 0.5) * 9;
      const off = (d > 0 ? -1 : 1) * abs(through[0]) * (3 + 7 * a);
      const size = 0.6 + 0.35 * b;
      if (a > 0.55 && y < 6) fallen(out.smalls, base + i, line(zz) + d + u[0] * du + off, 1.5 + 0.5 * b, zz, hx * size, hy * size, hz * size, a, b, tag);
      else hidden(out.smalls, base + i, line(zz) + d, zz, a, tag);
      continue;
    }
    const zz = z + u[2] * du;
    put(out.smalls, base + i, line(zz) + d + u[0] * du, y + v, zz, ex, ey, through, hx, hy, hz, a, tag);
  }
}
/** A bay that is not there. */
function noBay(P, out, j, line, id, d, z) {
  bay(P, out, j, line, id, { d, y: -44, z, u: [0, 0, 1], w: 14, h: 18, hs: 9, r: 5 });
}

const string = (out, k, a, b, sag, kind) => { out.strings[k] = [...a, sag, ...b, kind]; };
const loose = (P, out, line, n, place) => {
  for (let i = 0; i < LOOSE; i++) {
    const a = own(P, n * 37 + i, 8); const b = own(P, n * 37 + i, 9); const c = own(P, n * 37 + i, 10);
    const q = place?.(i, a, b, c) ?? null;
    const o = PANELS * (RING + TOPS) + i;
    if (!q) hidden(out.smalls, o, line(n * P.stride) + (a > 0.5 ? 26 : -26), n * P.stride, a, 1); else fallen(out.smalls, o, line(q[2]) + q[0], q[1], q[2], q[3] * (0.8 + 0.5 * b), q[3] * (0.5 + 0.3 * c), q[3] * (0.7 + 0.5 * a), b, c, 1);
  }
};
const pier = (out, i, x, y, z, hx, hy, hz, self, w) => put(out, i, x, y, z, [cos(w), 0, sin(w)], [0, 1, 0], [-sin(w), 0, cos(w)], hx, hy, hz, self, 0);

// ------------------------------------------------------------------ the four builds
function nave(P, line, n, out, sink) {
  const z = n * P.stride;
  const A = archOf(P, n);
  const gone = A.side * 0.12;
  greatArch(P, out.greats, line, { n, d: 0, z, a: A.a, hs: A.hs - sink, rho: A.rho, keep: A.brk && !sink ? (t, o) => abs(t - gone) >= A.brk + 0.05 * o : A.brk ? (t, o) => abs(t - gone) >= 0.5 * A.brk + 0.05 * o : null });
  for (let i = 43; i < GREATS; i++) hidden(out.greats, i, line(z), z, own(P, n * 53 + i, 6), 0);
  const w = P.bay;
  const r = min(w * 0.36, 6.2);
  const tier = [{ y: 1.1, hs: P.low, h: P.low + r + 3.2 }];
  tier.push({ y: tier[0].y + tier[0].h + 0.2, hs: 4.4, h: 4.4 + r + 3.1 });
  tier.push({ y: tier[1].y + tier[1].h + 0.2, hs: 3.4, h: 3.4 + r * 0.86 + 2.6, r: r * 0.86 });
  let j = 0;
  for (const s of [-1, 1]) {
    for (let k = 0; k < PANELS / 2; k++, j++) {
      const b = k % P.bays;
      const t = floor(k / P.bays);
      const zz = z + (b + 0.5 - P.bays / 2) * w;
      const id = (n * P.bays + b) * 8 + t * 2 + (s > 0 ? 1 : 0);
      if (t >= P.tiers) { noBay(P, out, j, line, id, s * P.wall, zz); continue; }
      const T = tier[t];
      // the top tier is worn down here and there
      const rag = (e) => 1.55 - (t === P.tiers - 1 ? (1.1 + P.broken) * noise((n * P.bays + b + e) * 0.37 + P.off, s * 7 + 3) : 0);
      bay(P, out, j, line, id, { d: s * P.wall, y: T.y - sink, z: zz, u: [0, 0, 1], w, h: T.h, hs: T.hs, r: T.r ?? r, cut: [rag(0), rag(1)] });
    }
  }
  return tier;
}

function buildNave(P, line, n, out) {
  const tier = nave(P, line, n, out, 0);
  loose(P, out, line, n);
  const top = tier[P.tiers - 1].y + tier[P.tiers - 1].h;
  const h = own(P, n, 12);
  const z = (n - 0.5) * P.stride;
  const skew = (h - 0.5) * 13;
  const span = P.wall - 2;
  // a bridge over every second bay of the hall, from wall to wall
  string(out, 0, [line(z) - span, top + 1, z - skew / 2], [line(z) + span, top + 1, z + skew / 2], 4.5 + 3 * h, mod(n, 2) === 0 ? 1 : 0);
  string(out, 1, [line(z), top, z], [line(z), top, z], 0, 0);
  out.fires = [QUAY + 3.7, 3.4, n * P.stride + 4.6, 1];
}

function buildSunk(P, line, n, out) {
  const { sink } = P;
  const z = n * P.stride;
  const A = archOf(P, n);
  const gone = A.side * 0.16;
  greatArch(P, out.greats, line, { n, d: 0, z, a: A.a, hs: A.hs - sink, rho: A.rho, keep: A.brk ? (t, o) => abs(t - gone) >= 0.55 * A.brk + 0.05 * o : null });
  for (let i = 43; i < GREATS; i++) hidden(out.greats, i, line(z), z, own(P, n * 53 + i, 6), 0);
  // rows of arcade out to the horizon, each to its springing in the water: bare rings, hardly any wall left on them
  const across = 2;
  const w = P.stride / across;
  const r = w * 0.36;
  let j = 0;
  for (const s of [-1, 1]) {
    for (let k = 0; k < PANELS / 2; k++, j++) {
      const b = k % across;
      const row = floor(k / across);
      const zz = z + (b + 0.5 - across / 2) * w;
      const id = (n * across + b) * 8 + row * 2 + (s > 0 ? 1 : 0);
      const lost = noise((n * across + b) * 0.41 + P.off + row * 9, s * 5 + row * 3);
      if (row > 4 || lost < 0.3 + 0.05 * row) { noBay(P, out, j, line, id, s * P.wall, zz); continue; }
      const rag = (e) => 1.04 - 0.62 * noise((n * across + b + e) * 0.63 + P.off + row * 5, s * 7 + 31);
      bay(P, out, j, line, id, { d: s * (P.wall + 3 + row * 30), y: -5.4 + 2.4 * lost, z: zz, u: [0, 0, 1], w, h: 5.8 + r + 2.6, hs: 5.8, r, cut: [rag(0), rag(1)], deep: 2.1 });
    }
  }
  loose(P, out, line, n);
  string(out, 0, [line(z), 0, z], [line(z), 0, z], 0, 0);
  string(out, 1, [line(z), 0, z], [line(z), 0, z], 0, 0);
  out.fires = [QUAY + 5.5, 1.1, n * P.stride + 5.5, 1];
}

/** The cell's place in its arena: 0 the gate, 1 and 2 the halves; and the middle of the arena it is part of. */
export const arenaOf = (P, n) => {
  const k = mod(-n, 3); // (a visit begins under a gate, with the whole round before it)
  return { k, z0: (n + k) * P.stride };
};
function buildArena(P, line, n, out) {
  const { k, z0 } = arenaOf(P, n);
  const zc = z0 - P.turn / 2; // the middle of the round this cell belongs to
  const m = floor(z0 / P.stride);
  const R = P.round;
  const z = n * P.stride;
  if (k === 0) {
    // the gate between two rounds: one heavy arch, low and wide, so that the round behind it shows over its shoulders
    greatArch(P, out.greats, line, { n, d: 0, z, a: 26.5, hs: 1.5, rho: 26.8, thick: 2.2, deep: 4.2 });
    for (let i = 43; i < GREATS; i++) hidden(out.greats, i, line(z), z, own(P, n * 53 + i, 6), 0);
  } else if (k === 1) {
    // the wheel that stands in the lake: all its stones in one ring, the flight goes through
    const rho = P.wheel;
    const cy = rho - 10;
    const gap = own(P, m, 21) < 0.5 ? own(P, m, 22) * 6.283 : null;
    for (let i = 0; i < GREATS; i++) {
      const o = own(P, n * 53 + i, 6);
      const a = ((i + 0.5) / GREATS) * 2 * PI;
      const ex = [cos(a), sin(a), 0];
      const big = i % 6 === 0 ? 0.3 : 0;
      const out0 = gap !== null && abs(mod(a - gap + PI, 2 * PI) - PI) < 0.22 ? 1 : 0;
      put(out.greats, i, line(zc) + cos(a) * rho * (1 + 0.1 * out0), cy + sin(a) * rho * (1 + 0.1 * out0), zc, ex, [-ex[1], ex[0], 0], [0, 0, 1], 2.1 * (1 + big), ((PI * rho) / GREATS) * 0.97, 2.6 * (1 + big), o, 0);
    }
  } else {
    // a ring of standing stones round it
    const N = 12;
    for (let i = 0; i < GREATS; i++) {
      const o = own(P, n * 53 + i, 6);
      const s = i % N;
      const up = floor(i / N);
      const a = ((s + 0.5) / N) * 2 * PI;
      const tall = 2 + floor(3 * own(P, m * 13 + s, 23));
      const x = Math.sign(cos(a)) * max(abs(cos(a)) * R * 0.62, 23);
      const zz = zc + sin(a) * R * 0.62;
      if (up >= tall) hidden(out.greats, i, line(zz) + x, zz, o, 0);
      else pier(out.greats, i, line(zz) + x, up * 4.1 + 1.2, zz, 1.9 - 0.16 * up, 2.05, 1.7 - 0.12 * up, o, a + 0.1 * (o - 0.5));
    }
  }
  // the tiers of arcade all round, stepped down on the side where the upper ones fell
  const all = max(6, round(((PI - 2 * P.gate) * R) / 15.4));
  const per = 4;
  const nb = min(all, per * 3);
  const step = (PI - 2 * P.gate) / nb;
  const w = 2 * R * sin(step / 2) * 1.02;
  const r = min(w * 0.35, 6);
  const tier = [{ y: 1.6, hs: 8.6, h: 8.6 + r + 3 }, { hs: 5, h: 5 + r + 2.8 }, { hs: 3.8, h: 3.8 + r * 0.9 + 2.8, r: r * 0.9 }];
  tier[1].y = tier[0].y + tier[0].h + 0.2;
  tier[2].y = tier[1].y + tier[1].h + 0.2;
  let j = 0;
  for (const s of [-1, 1]) {
    for (let q = 0; q < PANELS / 2; q++, j++) {
      const b = (q % per) + per * k;
      const t = floor(q / per);
      const id = (m * 16 + b) * 8 + t * 2 + (s > 0 ? 1 : 0) + 5000;
      // from the gate of `z0` round to the next one ahead
      const f = P.gate + (b + 0.5) * step;
      const d = s * R * sin(f);
      const zz = zc + R * cos(f);
      if (b >= nb) { noBay(P, out, j, line, id, d, zz); continue; }
      const T = tier[t];
      // how many tiers stand here: a slow wave round the arena
      const left = (e) => {
        const g = f + (e - 0.5) * step;
        const v = noise(g * 1.15 + P.off + m * 3.7, s * 4 + m * 1.3);
        // the rim rises from the gates to the far sides like a bowl's
        const bowl = 0.35 + (P.tiers + 0.4) * sst(P.gate, P.gate + 0.75, min(g, PI - g));
        return clamp(bowl - (P.tiers - 0.9 + 1.6 * P.broken) * sst(0.42, 0.8, v) * sst(0.6, 1.2, min(g, PI - g)) - t, 0, 2);
      };
      const cut = [left(0) * 1.05, left(1) * 1.05];
      if (max(cut[0], cut[1]) < 0.12) { noBay(P, out, j, line, id, d, zz); continue; }
      const u = unit([s * cos(f), 0, -sin(f)]);
      bay(P, out, j, line, id, { d, y: T.y, z: zz, u, w, h: T.h, hs: T.hs, r: T.r ?? r, cut, deep: 2 });
    }
  }
  loose(P, out, line, n, (i, a, b, c) => {
    if (i > 13) return null;
    const f = P.gate + (PI - 2 * P.gate) * ((k + a) / 3);
    return [(i % 2 ? 1 : -1) * (R - 3.5 - 5 * b) * sin(f), 2 + 0.4 * c, zc + (R - 3.5 - 5 * b) * cos(f), 1 + 0.7 * c];
  });
  // lines of lamps from the wheel's top to the rim
  const top = tier[1].y + tier[1].h + 2;
  for (let q = 0; q < STRINGS; q++) {
    const s = q ? 1 : -1;
    const f = P.gate + (PI - 2 * P.gate) * ((k + 0.5) / 3);
    const zz = zc + (R - 1) * cos(f);
    string(out, q, [line(zc), 2 * P.wheel - 9.5, zc], [line(zz) + s * (R - 1) * sin(f), top, zz], 5 + 2 * own(P, n, 24 + q), 0.5);
  }
  const f = k === 0 ? null : (PI * (k === 1 ? 0.33 : 0.67));
  out.fires = k === 0 ? [QUAY + 3.9, 3.4, n * P.stride + 6, 1] : [(R - 5.5) * sin(f), 3.4, zc + (R - 5.5) * cos(f), 1.25];
}

function buildRuin(P, line, n, out) {
  const z = n * P.stride + (own(P, n, 30) - 0.5) * 0.3 * P.stride;
  const kind = own(P, n, 31);
  const h = own(P, n, 32);
  const side = own(P, n, 33) < 0.5 ? -1 : 1;
  const yaw = (own(P, n, 34) - 0.5) * 0.5;
  const u = [cos(yaw), 0, sin(yaw)];
  const a = P.half + 3 + 3 * h;
  const gone = clamp((P.broken - 0.05) / 0.5); // how much has fallen
  const tall = { a, hs: P.high + 9 + 9 * h, rho: a * max(P.point, 1.18) };
  const d = side * 2 * h;
  if (kind < 0.72 - 0.5 * gone) {
    // one still stands, bitten into
    const from = side * (0.2 + 0.3 * h);
    const bite = 0.1 + 0.18 * own(P, n, 35);
    greatArch(P, out.greats, line, { n, d, z, u, ...tall, thick: 2.3, deep: 2.6, lean: 0.012 * (h - 0.5), foot: 21, keep: (t, o) => abs(t - from) > bite + 0.04 * (o - 0.5) });
  } else if (kind < 0.96 - 0.28 * gone) {
    // half of one, its curve reaching over the water, and a stump across from it
    const reach = 0.02 + 0.2 * h;
    const stump = 0.62 + 0.22 * own(P, n, 36);
    greatArch(P, out.greats, line, { n, d, z, u, ...tall, thick: 2.4, deep: 2.7, lean: -0.03 * h, foot: 21, keep: (t, o) => (t * side > 0 ? t * side > reach + 0.03 * o : -t * side > stump + 0.05 * o) });
  } else {
    // two stumps
    greatArch(P, out.greats, line, { n, d, z, u, ...tall, thick: 2.5, deep: 2.9, foot: 21, keep: (t, o) => abs(t) > (t * side > 0 ? 0.55 : 0.74) + 0.05 * o });
  }
  for (let i = 43; i < GREATS; i++) {
    const o = own(P, n * 53 + i, 6);
    const zz = z + (o - 0.5) * 30;
    fallen(out.greats, i, line(zz) - side * (23 + 16 * own(P, n * 53 + i, 7)), 1.4 + o, zz, 2.2, 1.6, 2.4, o, own(P, n * 53 + i, 9), 0);
  }
  // pieces of wall, each its own way round
  const w = 13 + 3 * own(P, n, 37);
  const r = w * 0.35;
  let j = 0;
  for (const s of [-1, 1]) {
    const here = own(P, n * 2 + s, 40);
    const wide = here < 0.1 + 0.36 * gone ? 0 : here < 0.45 + 0.36 * gone ? 2 : 3;
    const high = own(P, n * 2 + s, 41) < 0.7 - 0.45 * gone ? 3 : 2;
    const turn = (own(P, n * 2 + s, 42) - 0.5) * 1.3;
    const dc = s * (P.half + 17 + 22 * own(P, n * 2 + s, 43));
    const zc = z + (own(P, n * 2 + s, 44) - 0.5) * 20;
    const uw = [sin(turn), 0, cos(turn)];
    const lean = own(P, n * 2 + s, 45);
    let y = 1;
    for (let q = 0; q < PANELS / 2; q++, j++) {
      const b = q % 4;
      const t = floor(q / 4);
      const id = (n * 4 + b) * 8 + t * 2 + (s > 0 ? 1 : 0) + 9000;
      if (b >= wide || t >= high) { noBay(P, out, j, line, id, dc, zc); continue; }
      const du = (b - (wide - 1) / 2) * w;
      const hs = t === 0 ? 10 + 3 * lean : 6;
      const hh = hs + r + 3;
      y = t === 0 ? 0.6 : t === 1 ? 0.8 + 10 + 3 * lean + r + 3 : 1 + 10 + 3 * lean + 6 + 2 * r + 6;
      // what stands of it: high at one end, nothing at the other
      const edge = (e) => {
        const x = (b + e) / wide;
        return (high * (0.25 + 1.05 * (lean > 0.5 ? x : 1 - x)) + 0.5 * (noise(id * 0.13 + e * 0.9, P.off) - 0.5) - t) * 1.05;
      };
      const cut = [edge(0), edge(1)];
      if (max(cut[0], cut[1]) < 0.12) { noBay(P, out, j, line, id, dc, zc); continue; }
      bay(P, out, j, line, id, { d: dc + uw[0] * du, y, z: zc + uw[2] * du, u: uw, w, h: hh, hs, r, cut: [clamp(cut[0], 0, 2), clamp(cut[1], 0, 2)], deep: 1.9 });
    }
  }
  loose(P, out, line, n, (i, q, b, c) => [(i % 2 ? 1 : -1) * (21 + 34 * b), 0.9 + 0.7 * c, (n + q - 0.5) * P.stride, 0.7 + 1.3 * c * c]);
  string(out, 0, [line(z), 0, z], [line(z), 0, z], 0, 0);
  string(out, 1, [line(z), 0, z], [line(z), 0, z], 0, 0);
  // a fire in one cell of three
  out.fires = [22 + 3 * h, 3.2, z + 7, own(P, n, 46) < 0.4 ? 1.2 : 0];
}

const BUILDS = Object.freeze([buildNave, buildRuin, buildArena, buildSunk]);
export const sheet = () => ({
  greats: new Float32Array(GREATS * ROW), smalls: new Float32Array(SMALLS * ROW), panels: new Float32Array(PANELS * WALL_ROW), strings: [], fires: [0, 0, 0, 0],
});
const straight = () => 0;
/** Lays the cell `n` of a form: every place across from the flight line, which the drawing adds (so a cell laid ahead fits the flight it is shown in). */
export function lay(P, form, n, out) {
  BUILDS[form](P, straight, n, out);
  return out;
}

// ------------------------------------------------------------------ the ground
/** How much of each form the ground has: `{ ruin, arena, sink }` for the way `k` (0 to 1) from the first form to the second. */
export function weights(P, k, to = {}) {
  const part = (f) => (P.pair[0] === f ? 1 - k : 0) + (P.pair[1] === f ? k : 0);
  to.ruin = part(RUIN);
  to.arena = part(ARENA);
  to.sink = part(SUNK) * P.sink;
  return to;
}
/** The z from the middle of the round that a place lies in. */
const fromMiddle = (P, z) => {
  const t = P.turn;
  const z0 = arenaOf(P, 0).z0;
  return mod(z - z0, t) - t / 2;
};
/** The water's edge on the side `s` at `z`. */
export function edge(P, W, s, z) {
  let q = QUAY;
  if (W.ruin > 0) q += W.ruin * (15 * noise(z * 0.021 + P.off, s * 9 + 40) + 5 * noise(z * 0.083 + P.off, s * 9 + 60));
  if (W.arena > 0) {
    const r = P.round - 10;
    const m = fromMiddle(P, z);
    q += W.arena * max(sqrt(max(r * r - m * m, 0)) - QUAY, 0);
  }
  return q;
}
export function ground(P, W, d, z) {
  const a = abs(d);
  const s = d < 0 ? -1 : 1;
  const u = a - edge(P, W, s, z);
  let h = 3.7 * sst(-0.8, 0.4, u) - 2.4;
  if (W.ruin > 0) h = lerp(h, (3.3 + 2.4 * noise(d * 0.06 + P.off, z * 0.06)) * sst(-8, 7, u) - 2.6, W.ruin);
  h += 0.62 * W.arena * (sst(2.3, 2.5, u) + sst(4.5, 4.7, u) + sst(6.7, 6.9, u));
  h += 0.5 * noise(d * 0.2 + P.off, z * 0.2) * sst(0, 3, u);
  const far = 46 + W.arena * (P.round - 30) + W.sink * 6;
  h += sst(far, far + 84, a) * (10 + 34 * noise(d * 0.022 + P.off, z * 0.022)) * (1 - 0.5 * W.ruin);
  return h - W.sink;
}
