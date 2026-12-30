/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The glass body's shape: 32 strips of glass laid out as a form, and what a pose (slab-dance.js) makes of them. A strip is a
// thick bar cut into 14 pieces along its length, so it can bend and wring; the strips of a sheet touch while it is closed and
// are single blades when it opens. Pure: numbers in, arrays written, nothing made per call.
//
//   COLS, ROWS, MOST       the strips, the pieces of one, the most bodies a form is made of
//   FORMS                  the names; CAST how many bodies each has
//   bodyOf(form, j)        the body strip `j` belongs to
//   createShape()          the arrays a form is written into: `p` the strips' middle lines, `r` the unit vector across them, `w` half
//                          their width, `wu` a strip's place across its own body (0 to 1), `wd` its share of the body's width,
//                          `open` how far it stands free of its neighbours (0 to 1)
//   layForm(form, d, out)  writes `form` in the pose of the dance `d` (canonical size: a pane is 1 high)
//   blendShapes(a, b, k, out)   strip after strip from `a` to `b`, over an arc
//   restBounds(form)       the box of a form standing still: what the record is told, whatever the dance does

import { clamp, ease } from '../../num.js';

export const COLS = 32;
export const ROWS = 14;
export const MOST = 8;
const STEP = ROWS + 1;
const TAU = Math.PI * 2;

/** The pose's numbers, in the order of a body's row in `d.x` (slab-dance.js moves them; these are read here). */
export const POSE = Object.freeze([
  'turn', 'twist', 'lean', 'side', 'bend', 'arch', 'fold', 'louvre', 'gap', 'hop', 'tall', 'wide', 'sky', 'tumble', 'fan', 'swell',
]);
export const AT = Object.freeze(Object.fromEntries(POSE.map((name, i) => [name, i])));
export const N = POSE.length;
/** The ones that reach the head of a body later than its foot, each with its row of lags. */
export const LATE = Object.freeze([AT.turn, AT.lean, AT.side]);
export const LAGS = 5;

/** How the bodies of a form stand: `n` of them, `w` wide and `h` high, `curl` radians round, `snake` the swing of a wavy sheet's heading
 * over `waves` waves, `ruled` for straight strips between two turned rims, `line` for a form that stands on the flight line. */
const STANDS = Object.freeze({
  pane: { n: 1, w: 0.8, h: 1 },
  strip: { n: 1, w: 2.3, h: 0.36, snake: 0.5, waves: 1.5 },
  ribbon: { n: 1, w: 2.5, h: 0.7, snake: 1.25, waves: 1 },
  ring: { n: 1, line: true },
  shards: { n: 6 },
  ground: { n: 1, w: 3, h: 0.72, apart: 0.55, line: true, curl: -0.9 },
  pair: { n: 2, w: 0.5, h: 1.05, line: true },
  row: { n: 4, w: 0.42, h: 1, line: true },
  circle: { n: 8, w: 0.46, h: 0.86, line: true },
  tower: { n: 1, w: 1.5, h: 1.35, curl: TAU, ruled: true },
  helix: { n: 1, line: false },
});
export const FORMS = Object.freeze(Object.keys(STANDS));
export const CAST = Object.freeze(Object.fromEntries(FORMS.map((f) => [f, STANDS[f].n])));
export const onLine = (form) => STANDS[form].line === true;

/** The six shards: place across, place in depth, width, height, lean. */
const SHARD = Object.freeze([
  [-0.78, 0.3, 0.2, 0.62, -0.22], [-0.42, -0.25, 0.24, 1.0, -0.1], [-0.06, 0.12, 0.2, 0.78, 0.05],
  [0.26, -0.3, 0.26, 1.18, 0.08], [0.6, 0.2, 0.2, 0.84, 0.2], [0.95, -0.1, 0.18, 0.56, 0.32],
]);

export const bodyOf = (form, j) => Math.floor((j * CAST[form]) / COLS);

export const createShape = () => ({
  p: new Float32Array(COLS * STEP * 3), r: new Float32Array(COLS * STEP * 3), w: new Float32Array(COLS), wu: new Float32Array(COLS),
  wd: new Float32Array(COLS), open: new Float32Array(COLS),
});

// one body's stand, written by `standOf`
const st = {
  x: 0, z: 0, yaw: 0, w: 1, h: 1, curl: 0, snake: 0, waves: 1, ruled: false, apart: 0, lean: 0,
};
function standOf(form, b) {
  const s = STANDS[form];
  st.x = 0; st.z = 0; st.yaw = 0; st.lean = 0;
  st.w = s.w ?? 1; st.h = s.h ?? 1; st.curl = s.curl ?? 0; st.snake = s.snake ?? 0; st.waves = s.waves ?? 1; st.ruled = s.ruled === true; st.apart = s.apart ?? 0;
  if (form === 'pair') { st.x = b ? 0.72 : -0.72; st.yaw = b ? -0.42 : 0.42; } else if (form === 'row') {
    st.x = (b - 1.5) * 0.66; st.z = (1.5 - b) * 0.24; st.yaw = -0.34; st.h = b % 2 ? 1.12 : 0.92;
  } else if (form === 'circle') {
    const a = ((b + 0.5) / s.n) * TAU;
    st.x = Math.sin(a) * 1.02; st.z = Math.cos(a) * 1.02; st.yaw = a;
  } else if (form === 'shards') {
    const [x, z, w, h, lean] = SHARD[b];
    st.x = x; st.z = z; st.w = w; st.h = h; st.lean = lean; st.yaw = -lean;
  }
}

// what one sheet's strips are at along its width, and its middle line and turn at each height
const across = { x: new Float32Array(COLS), z: new Float32Array(COLS), a: new Float32Array(COLS) };
const spine = {
  x: new Float32Array(STEP), y: new Float32Array(STEP), z: new Float32Array(STEP), c: new Float32Array(STEP), s: new Float32Array(STEP), fx: new Float32Array(STEP), fz: new Float32Array(STEP), k: new Float32Array(STEP),
};

/** The late number `n` (its place in `LATE`) of body `b` at the height `v`. */
function lateAt(d, n, b, v) {
  const f = v * (LAGS - 1);
  const i = Math.min(LAGS - 2, Math.floor(f));
  const at = (n * MOST + b) * LAGS + i;
  return d.lag[at] + (d.lag[at + 1] - d.lag[at]) * (f - i);
}

/** A run of light up or across a body: how near the place `v` is to where the bump of age `age` has come. */
const bump = (v, age, speed, width) => {
  if (age < 0 || age > 2) return 0;
  const x = (v - (age * speed - width)) / width;
  return Math.exp(-x * x);
};

function sheet(form, b, first, m, d, out) {
  standOf(form, b);
  const q = b * N;
  const X = d.x;
  const wide = st.w * Math.max(0.02, X[q + AT.wide]);
  const tall = st.h * Math.max(0.02, X[q + AT.tall]);
  const gap = Math.max(0, X[q + AT.gap]) + st.apart;
  const cw = wide / m;
  const fold = X[q + AT.fold];
  const panels = m >= 16 ? 8 : m >= 8 ? 4 : 2;
  let x = 0; let z = 0; let mx = 0; let mz = 0;
  for (let j = 0; j < m; j++) {
    const p = (j + 0.5) / m;
    let a = st.curl * (p - 0.5) + fold * (Math.floor(p * panels) % 2 ? 1 : -1);
    if (st.snake) a += st.snake * Math.sin(TAU * (p * st.waves - d.crawl));
    a += d.cross * 1.3 * Math.cos(TAU * (p - d.crossAt * 1.6)) * bump(p, d.crossAt, 1.6, 0.3);
    const step = cw * (1 + gap);
    const c = Math.cos(a) * step;
    const s = Math.sin(a) * step;
    across.x[j] = x + c / 2; across.z[j] = z + s / 2; across.a[j] = a;
    x += c; z += s; mx += across.x[j]; mz += across.z[j];
  }
  mx /= m; mz /= m;

  const dy = tall / ROWS;
  let sx = 0; let sy = 0; let sz = 0;
  const twist = X[q + AT.twist];
  for (let i = 0; i <= ROWS; i++) {
    const v = i / ROWS;
    const fz = lateAt(d, 2, b, v) + X[q + AT.bend] * (v - 0.12) + st.lean;
    const fx = lateAt(d, 1, b, v) + X[q + AT.arch] * v;
    const turn = lateAt(d, 0, b, v);
    let c = Math.cos(turn + (st.ruled ? 0 : twist * (v - 0.5)));
    let s = Math.sin(turn + (st.ruled ? 0 : twist * (v - 0.5)));
    if (st.ruled) {
      const h = twist / 2;
      const a = Math.cos(h); // a strip is straight between its foot, turned back by half the wring, and its head, turned on by half
      const e = (2 * v - 1) * Math.sin(h);
      const c0 = c * a - s * e;
      s = s * a + c * e;
      c = c0;
    }
    const near = d.run * bump(v, d.runAt, 2.1, 0.2);
    spine.x[i] = sx + near * 0.05 * tall; spine.y[i] = sy; spine.z[i] = sz + near * 0.14 * tall;
    spine.c[i] = c; spine.s[i] = s; spine.fx[i] = fx; spine.fz[i] = fz;
    spine.k[i] = 1 + near * 0.4 + X[q + AT.swell] * Math.sin(Math.PI * v);
    sx += Math.sin(fz) * dy; sy += Math.cos(fz) * Math.cos(fx) * dy; sz += Math.sin(fx) * dy;
  }

  const sky = clamp(X[q + AT.sky], 0, 1.1);
  const fan = X[q + AT.fan];
  const tc = Math.cos(X[q + AT.tumble]);
  const ts = Math.sin(X[q + AT.tumble]);
  const yaw = st.yaw + (form === 'circle' ? d.orbit : 0);
  const yc = Math.cos(yaw);
  const ys = Math.sin(yaw);
  let bx = st.x; let bz = st.z;
  if (form === 'circle') { bx = Math.sin(yaw) * 1.02; bz = Math.cos(yaw) * 1.02; }
  const hop = X[q + AT.hop];
  const mid = tall / 2;
  for (let j = 0; j < m; j++) {
    const g = first + j;
    const p = (j + 0.5) / m;
    const l = d.louvre[g];
    const ax = across.x[j] - mx;
    const az = across.z[j] - mz;
    const ra = across.a[j] + l;
    const rc = Math.cos(ra);
    const rs = Math.sin(ra);
    const reach = Math.max(0.05, 1 + sky * (0.12 + 1.15 * d.level[g] - 1));
    const fa = (p - 0.5) * fan;
    const fc = Math.cos(fa);
    const fs = Math.sin(fa);
    for (let i = 0; i <= ROWS; i++) {
      const f = i * Math.min(1, reach);
      const i0 = Math.min(ROWS - 1, Math.floor(f));
      const t = f - i0;
      const c = spine.c[i0] + (spine.c[i0 + 1] - spine.c[i0]) * t;
      const s = spine.s[i0] + (spine.s[i0 + 1] - spine.s[i0]) * t;
      const k = spine.k[i0] + (spine.k[i0 + 1] - spine.k[i0]) * t;
      const cz = Math.cos(spine.fz[i0]);
      const sn = Math.sin(spine.fz[i0]);
      const cx = Math.cos(spine.fx[i0]);
      const sf = Math.sin(spine.fx[i0]);
      // the cross-section turned, scaled, and tilted with the middle line
      const ox = (ax * c + az * s) * k;
      const oz = (az * c - ax * s) * k;
      let px = spine.x[i0] + (spine.x[i0 + 1] - spine.x[i0]) * t + ox * cz;
      let py = (spine.y[i0] + (spine.y[i0 + 1] - spine.y[i0]) * t) * Math.max(1, reach) - ox * sn - oz * sf;
      let pz = spine.z[i0] + (spine.z[i0 + 1] - spine.z[i0]) * t + oz * cx;
      let rx = rc * c + rs * s;
      let rz = rs * c - rc * s;
      let ry = -rx * sn - rz * sf;
      rx *= cz; rz *= cx;
      if (fan !== 0) {
        const fx = px * (1 - 0.75 * Math.min(1, Math.abs(fan)));
        px = fx * fc + py * fs; py = py * fc - fx * fs;
        const r0 = rx;
        rx = r0 * fc + ry * fs; ry = ry * fc - r0 * fs;
      }
      if (ts !== 0) {
        const y0 = py - mid;
        py = mid + y0 * tc - pz * ts; pz = y0 * ts + pz * tc;
        const r0 = ry;
        ry = r0 * tc - rz * ts; rz = r0 * ts + rz * tc;
      }
      const at = (g * STEP + i) * 3;
      out.p[at] = bx + px * yc + pz * ys; out.p[at + 1] = py + hop; out.p[at + 2] = bz + pz * yc - px * ys;
      const len = Math.hypot(rx, ry, rz) || 1;
      out.r[at] = (rx * yc + rz * ys) / len; out.r[at + 1] = ry / len; out.r[at + 2] = (rz * yc - rx * ys) / len;
    }
    const free = clamp(gap * 5 + Math.abs(Math.sin(l)) * 2.5 + sky * 1.2 + Math.abs(fan) * 2, 0, 1);
    out.open[g] = free;
    out.w[g] = (cw / 2) * (1 - 0.12 * Math.min(1, free * 7));
    out.wu[g] = p;
    out.wd[g] = 1 / m;
  }
}

/** Strips standing outward on a ring that faces the camera. A wring opens it like an iris, a bend like a flower. */
function ring(d, out) {
  const X = d.x;
  const tall = Math.max(0.02, X[AT.tall]);
  const r0 = 0.42 * (0.4 + 0.6 * X[AT.wide]) * (1 + 0.5 * Math.max(0, X[AT.gap]));
  const cy = 0.86;
  const tilt = lateAt(d, 1, 0, 0.5) + X[AT.lean] * 0.5;
  const side = lateAt(d, 2, 0, 0.5);
  const tc = Math.cos(tilt); const ts = Math.sin(tilt);
  const sc = Math.cos(side); const ss = Math.sin(side);
  for (let j = 0; j < COLS; j++) {
    const l = d.louvre[j] + X[AT.fold] * (j % 2 ? 1 : -1);
    const reach = (0.42 * tall) * Math.max(0.05, 1 + clamp(X[AT.sky], 0, 1.1) * (0.2 + 1.3 * d.level[j] - 1));
    for (let i = 0; i <= ROWS; i++) {
      const v = i / ROWS;
      // (the head follows the foot: a strip bends as the ring turns; what runs out from the middle lifts it)
      const a = ((j + 0.5) / COLS) * TAU + lateAt(d, 0, 0, v) + X[AT.twist] * v * 0.6;
      const cone = X[AT.bend] * v + X[AT.arch] * v * v;
      const near = d.run * bump(v, d.runAt, 2.1, 0.25);
      const rad = r0 + reach * v * Math.cos(cone);
      const c = Math.cos(a); const s = Math.sin(a);
      const x = s * rad;
      const y = c * rad;
      const z = reach * v * Math.sin(cone) + near * 0.16;
      // across: along the ring, turned about the strip's own length
      const lc = Math.cos(l); const ls = Math.sin(l);
      const rx = c * lc; const ry = -s * lc; const rz = -ls;
      const at = (j * STEP + i) * 3;
      const y1 = y * tc - z * ts; const z1 = y * ts + z * tc;
      out.p[at] = x * sc + z1 * ss; out.p[at + 1] = cy + X[AT.hop] + y1; out.p[at + 2] = z1 * sc - x * ss;
      const ry1 = ry * tc - rz * ts; const rz1 = ry * ts + rz * tc;
      out.r[at] = rx * sc + rz1 * ss; out.r[at + 1] = ry1; out.r[at + 2] = rz1 * sc - rx * ss;
    }
    out.w[j] = (Math.PI * (r0 + 0.12)) / COLS * 0.86;
    out.wu[j] = (j + 0.5) / COLS;
    out.wd[j] = 1 / COLS;
    out.open[j] = 1;
  }
}

/** Blades through one upright axis, each turned on from the one below: a stair that winds and unwinds. */
function helix(d, out) {
  const X = d.x;
  const tall = 1.4 * Math.max(0.02, X[AT.tall]);
  const wide = 0.42 * Math.max(0.02, X[AT.wide]) * (1 + 0.4 * Math.max(0, X[AT.gap]));
  const wind = 3.6 + X[AT.twist] * 2.4 + X[AT.fold] * 1.2;
  for (let j = 0; j < COLS; j++) {
    const v = (j + 0.5) / COLS;
    const a = lateAt(d, 0, 0, v) + wind * (v - 0.5);
    const c = Math.cos(a); const s = Math.sin(a);
    const near = d.run * bump(v, d.runAt, 2.1, 0.2);
    const reach = wide * Math.max(0.05, 1 + clamp(X[AT.sky], 0, 1.1) * (0.25 + 1.25 * d.level[j] - 1)) * (1 + 0.55 * near + X[AT.swell] * Math.sin(Math.PI * v));
    const l = 0.35 + d.louvre[j];
    const lc = Math.cos(l); const ls = Math.sin(l);
    const bx = Math.sin(lateAt(d, 2, 0, v) + X[AT.bend] * v) * v * tall;
    const bz = Math.sin(lateAt(d, 1, 0, v) + X[AT.arch] * v) * v * tall;
    for (let i = 0; i <= ROWS; i++) {
      const u = (i / ROWS) * 2 - 1;
      const droop = X[AT.fan] * u * u * 0.3;
      const at = (j * STEP + i) * 3;
      out.p[at] = bx + c * reach * u; out.p[at + 1] = v * tall + X[AT.hop] - droop * reach; out.p[at + 2] = bz - s * reach * u;
      out.r[at] = s * ls; out.r[at + 1] = -lc; out.r[at + 2] = c * ls;
    }
    out.w[j] = (tall / COLS) * 0.4;
    out.wu[j] = v;
    out.wd[j] = 1 / COLS;
    out.open[j] = 1;
  }
}

const mids = [0, 0, 0];
/** The body broken by `d.scatter` into plates of `PLATE` strips: each flies its own way and turns as it flies. */
export const PLATE = 4;
function fling(d, out) {
  const k = d.scatter;
  for (let j = 0; j < COLS; j++) {
    const own = Math.floor(j / PLATE);
    const mid = ((own * PLATE + (PLATE >> 1)) * STEP + (ROWS >> 1)) * 3;
    if (j % PLATE === 0) { mids[0] = out.p[mid]; mids[1] = out.p[mid + 1]; mids[2] = out.p[mid + 2]; }
    const [mx, my, mz] = mids;
    const dx = d.away[own * 3] * k; const dy = d.away[own * 3 + 1] * k; const dz = d.away[own * 3 + 2] * k;
    const a = d.spin[own] * k;
    const c = Math.cos(a); const s = Math.sin(a);
    const b = d.spin[own + 9] * k * 0.6;
    const bc = Math.cos(b); const bs = Math.sin(b);
    // a plate is flat and short, whatever the body was in when it broke
    const foot = j * STEP * 3;
    const head = foot + ROWS * 3;
    const ux = out.p[head] - out.p[foot]; const uy = out.p[head + 1] - out.p[foot + 1]; const uz = out.p[head + 2] - out.p[foot + 2];
    const cx = (out.p[head] + out.p[foot]) / 2; const cy = (out.p[head + 1] + out.p[foot + 1]) / 2; const cz = (out.p[head + 2] + out.p[foot + 2]) / 2;
    const flat = Math.min(1, k * 3);
    const short = 1 - 0.4 * flat;
    for (let i = 0; i <= ROWS; i++) {
      const at = (j * STEP + i) * 3;
      const v = i / ROWS - 0.5;
      let x = (out.p[at] + (cx + ux * v - out.p[at]) * flat - mx) * short;
      let y = (out.p[at + 1] + (cy + uy * v - out.p[at + 1]) * flat - my) * short;
      let z = (out.p[at + 2] + (cz + uz * v - out.p[at + 2]) * flat - mz) * short;
      let t = x * c - y * s; y = x * s + y * c; x = t;
      t = x * bc + z * bs; z = z * bc - x * bs; x = t;
      out.p[at] = mx + dx + x; out.p[at + 1] = my + dy + y; out.p[at + 2] = mz + dz + z;
      x = out.r[at]; y = out.r[at + 1]; z = out.r[at + 2];
      t = x * c - y * s; y = x * s + y * c; x = t;
      t = x * bc + z * bs; z = z * bc - x * bs; x = t;
      out.r[at] = x; out.r[at + 1] = y; out.r[at + 2] = z;
    }
  }
}

export function layForm(form, d, out) {
  if (form === 'ring') ring(d, out);
  else if (form === 'helix') helix(d, out);
  else {
    const n = CAST[form];
    let first = 0;
    for (let b = 0; b < n; b++) {
      let last = first;
      while (last < COLS && bodyOf(form, last) === b) last++;
      sheet(form, b, first, last - first, d, out);
      first = last;
    }
  }
  if (d.scatter > 0) fling(d, out);
  return out;
}

export function blendShapes(a, b, k, out) {
  for (let j = 0; j < COLS; j++) {
    const late = ((j * 13) % COLS) / COLS;
    const x = Math.min(1, Math.max(0, k * 1.7 - 0.7 * late));
    const e = ease(x);
    const rise = Math.sin(Math.PI * x) * 0.16;
    for (let at = j * STEP * 3; at < (j + 1) * STEP * 3; at += 3) {
      out.p[at] = a.p[at] + (b.p[at] - a.p[at]) * e;
      out.p[at + 1] = a.p[at + 1] + (b.p[at + 1] - a.p[at + 1]) * e + rise;
      out.p[at + 2] = a.p[at + 2] + (b.p[at + 2] - a.p[at + 2]) * e + rise;
      let x0 = a.r[at] + (b.r[at] - a.r[at]) * e;
      const y0 = a.r[at + 1] + (b.r[at + 1] - a.r[at + 1]) * e;
      const z0 = a.r[at + 2] + (b.r[at + 2] - a.r[at + 2]) * e;
      let len = Math.hypot(x0, y0, z0);
      if (len < 1e-3) { x0 = 1; len = Math.hypot(x0, y0, z0); }
      out.r[at] = x0 / len; out.r[at + 1] = y0 / len; out.r[at + 2] = z0 / len;
    }
    out.w[j] = a.w[j] + (b.w[j] - a.w[j]) * e;
    out.wu[j] = a.wu[j] + (b.wu[j] - a.wu[j]) * e;
    out.wd[j] = a.wd[j] + (b.wd[j] - a.wd[j]) * e;
    out.open[j] = Math.max(a.open[j] + (b.open[j] - a.open[j]) * e, Math.min(1, 6 * x * (1 - x)));
  }
  return out;
}

/** A dance that stands still, for the forms' own boxes. */
export function standing() {
  const x = new Float32Array(N * MOST);
  for (let b = 0; b < MOST; b++) { x[b * N + AT.tall] = 1; x[b * N + AT.wide] = 1; }
  return {
    x, lag: new Float32Array(LATE.length * MOST * LAGS), louvre: new Float32Array(COLS), level: new Float32Array(COLS).fill(0.5), crawl: 0, cross: 0, crossAt: 9, run: 0, runAt: 9, orbit: 0, scatter: 0, away: new Float32Array(COLS * 3), spin: new Float32Array(COLS),
  };
}

const boxes = {};
export function restBounds(form) {
  if (boxes[form]) return boxes[form];
  const { p } = layForm(form, standing(), createShape());
  const box = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, z0: Infinity, z1: -Infinity };
  for (let at = 0; at < p.length; at += 3) {
    box.x0 = Math.min(box.x0, p[at]); box.x1 = Math.max(box.x1, p[at]);
    box.y0 = Math.min(box.y0, p[at + 1]); box.y1 = Math.max(box.y1, p[at + 1]);
    box.z0 = Math.min(box.z0, p[at + 2]); box.z1 = Math.max(box.z1, p[at + 2]);
  }
  boxes[form] = Object.freeze(box);
  return box;
}
