/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The bodies of the record (./grooves.js): the disc's sheet, the arm with its needle, the diamond that rides in the canyon, the pieces of
// the broken one. They are the same in every visit, so a page shapes each once; what differs is worked out as they are drawn.

import { all } from './kit.js';
import { EDGE, GAP, HEAD, LABEL_R, RC, RIDGES } from './grooves-forms.js';
import { hash2, noise } from './noise.js';
import { clamp, sst } from '../num.js';
import { ALL, geometryOf, gridOf } from '../shapes.js';

/** How many places round the disc its sound is kept at. */
export const TURNS = 1024;
/** On which side of the flight's groove the arm's needle runs, and how far. */
export const HEAD_R = 21;

/** The disc's sheet, `(turn ahead, distance from the middle)`: the same in every visit, so a page lays it once. */
export const FINE = (2 * Math.PI) / TURNS;
let sheet = null;
export function discOf(T) {
  if (!sheet) {
    const cols = [];
    const profile = [0, 0.045, 0.09, 0.13, 0.18, 0.3, 0.5, 0.7, 0.82, 0.87, 0.91, 0.955];
    for (const r of [4, 20, 38, 52, LABEL_R - 6, LABEL_R - 4, LABEL_R - 2.6, LABEL_R - 1.4]) cols.push(r);
    for (let i = 0; i < RIDGES; i++) for (const f of profile) if (Math.abs(LABEL_R + i * GAP - RC) < 76 || profile.indexOf(f) % 2 === 0) cols.push(LABEL_R + (i + f) * GAP);
    cols.push(EDGE, EDGE + 1, EDGE + 1.8, EDGE + 2.8, EDGE + 4.4, EDGE + 7, EDGE + 11, EDGE + 15);
    const rows = [];
    for (let i = -28; i < 150; i++) rows.push(i * FINE);
    for (let i = 50; i < 180; i++) rows.push(i * FINE * 3);
    const g = gridOf(T, Float32Array.from(cols), Float32Array.from(rows));
    sheet = { position: g.attributes.position.array, index: g.index.array };
  }
  return geometryOf(T, { position: sheet.position }, sheet.index, ALL);
}

/** The cutting head's place from the disc's middle. */
export const headOf = (side) => ({ headX: -side * Math.cos(HEAD) * (RC + HEAD_R), headZ: -Math.sin(HEAD) * (RC + HEAD_R) });

/** The arm's geometry data for either side, the same in every visit: a page shapes it once. */
const arms = new Map();
export function* armSteps(T, side) {
  if (arms.has(side)) return;
  const { headX, headZ } = headOf(side);
  const O = (x, y, z) => [headX + side * x, y, headZ + z];
  const way = [O(-7, 9.4, -9), O(-20, 14.6, -26), O(-46, 20.5, -44), O(-86, 24, -58), O(-128, 25, -66)];
  const collar = (t, at, w) => sst(w, w * 0.72, Math.abs(t - at));
  const bodies = [
    () => loft(T, way, (t) => { const q = 0.85 + 0.75 * t + 0.42 * (collar(t, 0.035, 0.012) + collar(t, 0.06, 0.004) + collar(t, 0.5, 0.006) + collar(t, 0.97, 0.02)); return [q, q, 2]; }, 220, 26, (t) => (Math.abs(t - 0.06) < 0.003 ? 3 : 0)),
    () => loft(T, [O(3.4, 7.1, 4.6), O(0.6, 7.8, 0.8), O(-3, 8.6, -3.8), O(-7.6, 9.6, -9.8)], (t) => [Math.min(2.7, 0.7 + 9 * t) * (1 - 0.5 * sst(0.62, 1, t)), 0.52, 4.5], 60, 28, (t) => (t > 0.05 && t < 0.085 ? 2 : 1)),
    () => loft(T, [O(0.9, 7.6, 1.4), O(1.1, 5.2, 1.8), O(1.2, 2.9, 1.9)], (t) => [2.05 - 0.5 * sst(0.55, 1, t), 1.75 - 0.35 * sst(0.55, 1, t), 5.5], 34, 28, (t) => (t > 0.5 && t < 0.62 ? 2 : 1)),
    () => loft(T, [O(1.2, 3, 2.2), O(1.7, 1.9, 3), O(2.1, 0.55, 3.7)], (t) => { const q = 0.42 * (1 - t) + 0.07; return [q, q, 2]; }, 14, 10, () => 3),
    ...[-1, -0.35, 0.35, 1].map((k) => () => loft(T, [O(-1.4 + k * 0.6, 6.8, -1.2 + k * 1.1), O(-3.2 + k * 0.5, 6.1 - Math.abs(k) * 0.5, -3.4 + k * 0.9), O(-5.4, 7.4, -6.6 + k * 0.5)], () => [0.13, 0.13, 2], 14, 6, () => (k < 0 ? 2 : 3))),
    () => loft(T, [O(-128, -26, -66), O(-128, 14, -66), O(-128, 31, -66)], (t) => { const q = 5.4 + 1.6 * sst(0.66, 0.6, t) + 0.7 * collar(t, 0.72, 0.02) - 3 * sst(0.965, 1, t); return [q, q, 3]; }, 60, 36, (t) => (Math.abs(t - 0.72) < 0.012 ? 2 : 0)),
    () => loft(T, [O(-128, 25, -66), O(-141, 25.6, -68.6), O(-156, 26, -71.6)], (t) => { const q = t < 0.36 ? 1.7 : (6.2 + 0.3 * Math.sign(Math.sin(t * 90))) * Math.min(1, Math.sqrt(Math.max(0, (1.001 - t) * 14))) * sst(0.355, 0.4, t); return [Math.max(q, 0.05), Math.max(q, 0.05), 2]; }, 90, 40, (t) => (t < 0.36 ? 0 : 1)),
  ];
  const parts = [];
  for (const body of bodies) {
    parts.push(body());
    yield;
  }
  arms.set(side, join(parts));
}

export function armOf(T, side) {
  all(armSteps(T, side));
  return bodyOf(T, arms.get(side));
}

/** A body along the points `path` (relative to the disc's middle): `section(t)` its half width, its half height and its squareness
 * (2 round, 5 a box with soft edges), `kind(t)` its stuff (`aK`); both ends are closed. */
function loft(T, path, section, n, sides, kind) {
  const curve = new T.CatmullRomCurve3(path.map((p) => new T.Vector3(...p)));
  const pos = [];
  const at = [];
  const of = [];
  const index = [];
  const up = Math.abs(curve.getTangent(0.5).y) > 0.8 ? new T.Vector3(0, 0, 1) : new T.Vector3(0, 1, 0);
  const ring = sides + 1;
  for (let i = -1; i <= n + 1; i++) {
    const t = clamp(i / n);
    const p = curve.getPoint(t);
    const d = curve.getTangent(t);
    const a = new T.Vector3().crossVectors(up, d).normalize();
    const b = new T.Vector3().crossVectors(d, a).normalize();
    const [rx, ry, e] = i < 0 || i > n ? [0.001, 0.001, 2] : section(t);
    for (let k = 0; k <= sides; k++) {
      const w = (k / sides) * Math.PI * 2;
      const [cw, sw] = [Math.cos(w), Math.sin(w)];
      const q = (Math.abs(cw) ** e + Math.abs(sw) ** e) ** (-1 / e);
      const c = a.clone().multiplyScalar(cw * q * rx).addScaledVector(b, sw * q * ry);
      pos.push(p.x + c.x, p.y + c.y, p.z + c.z);
      at.push(t);
      of.push(kind(t));
      if (i <= n && k < sides) {
        const j = (i + 1) * ring + k;
        index.push(j, j + ring, j + 1, j + 1, j + ring, j + ring + 1);
      }
    }
  }
  const g = geometryOf(T, { position: pos }, index);
  g.computeVertexNormals();
  // the seam's two edges are one
  const nor = g.attributes.normal;
  for (let i = 0; i < n + 3; i++) {
    const [p, q] = [i * ring, i * ring + sides];
    const v = new T.Vector3(nor.getX(p) + nor.getX(q), nor.getY(p) + nor.getY(q), nor.getZ(p) + nor.getZ(q)).normalize();
    nor.setXYZ(p, v.x, v.y, v.z);
    nor.setXYZ(q, v.x, v.y, v.z);
  }
  return { pos, nor: nor.array, at, of, index };
}

/** The bodies `parts` as one. */
function join(parts) {
  const size = (key) => parts.reduce((n, p) => n + p[key].length, 0);
  const out = { pos: new Float32Array(size('pos')), nor: new Float32Array(size('nor')), at: new Float32Array(size('at')), of: new Float32Array(size('of')), index: new Uint32Array(size('index')) };
  let from = 0;
  let k = 0;
  for (const p of parts) {
    out.pos.set(p.pos, from * 3);
    out.nor.set(p.nor, from * 3);
    out.at.set(p.at, from);
    out.of.set(p.of, from);
    for (const v of p.index) out.index[k++] = v + from;
    from += p.at.length;
  }
  return out;
}

/** The diamond of the canyon's needle, its foot at the origin: a cut stone with a worn tip, its collar, and the rod that holds it, which goes up
 * and away ahead. `aK` as the arm's; 4 the stone. */
let gem = null;
export function gemOf(T) {
  if (!gem) {
    const rod = [
      loft(T, [[0, 15.5, 0], [0, 19, 0], [0, 22.5, -0.6]], (t) => { const q = 6.6 - 1.3 * sst(0.45, 0.6, t) + 0.35 * sst(0.1, 0, Math.abs(t - 0.3)); return [q, q, 2.4]; }, 26, 30, (t) => (t > 0.2 && t < 0.36 ? 2 : 3)),
      loft(T, [[0, 21, 0.6], [2, 27, -14], [5, 38, -46], [9, 52, -96], [14, 66, -160]], (t) => { const q = 3.2 + 2.6 * t + 0.6 * sst(0.012, 0.006, Math.abs(t - 0.16)); return [q, q * 0.86, 2.3]; }, 110, 22, (t) => (Math.abs(t - 0.16) < 0.006 ? 2 : 0)),
    ];
    // the stone: flat faces, each with a normal of its own
    const rings = [[0.3, 0.5], [1.3, 1.1], [7.5, 5.4], [12.5, 7.3], [15, 7.6], [17.4, 5.6]];
    const sides = 8;
    const pos = [];
    const nor = [];
    const index = [];
    const at = (k, s) => { const w = ((s + (k % 2) * 0.5) / sides) * Math.PI * 2; return new T.Vector3(Math.cos(w) * rings[k][1], rings[k][0], Math.sin(w) * rings[k][1]); };
    const face = (a, b, c) => {
      const n = new T.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a)).normalize();
      if (n.x * (a.x + b.x + c.x) + n.z * (a.z + b.z + c.z) + n.y * (a.y + b.y + c.y - 27) < 0) n.negate();
      for (const p of [a, b, c]) { index.push(pos.length / 3); pos.push(p.x, p.y, p.z); nor.push(n.x, n.y, n.z); }
    };
    for (let k = 0; k < rings.length - 1; k++) {
      for (let s = 0; s < sides; s++) {
        const o = k % 2;
        face(at(k, s), at(k, s + 1), at(k + 1, s + o));
        face(at(k, s + 1 - o), at(k + 1, s), at(k + 1, s + 1));
      }
    }
    const n = pos.length / 3;
    gem = join([...rod, { pos, nor, at: new Array(n).fill(0.5), of: new Array(n).fill(4), index }]);
  }
  return bodyOf(T, gem);
}

function bodyOf(T, { pos, nor, at, of, index }) {
  return geometryOf(T, { position: pos, normal: nor, aT: at, aK: of }, index);
}

/** The pieces: a net of cells over `(turn, distance)`, longer across the grooves than along them as a record breaks, their borders jagged. A border is a
 * function of its place, so two neighbours share theirs and the record is whole while they lie together. */
export const BREAK = Object.freeze({ around: 140, across: 0.6, few: 33, many: 22, gone: 0.24, step: 2.6, thick: 2.3 });
const heaps = new Map();
export function* shardSteps(many) {
  if (heaps.has(many)) return;
  const size = many ? BREAK.many : BREAK.few;
  const span = Math.PI * 2 * BREAK.around;
  const [low, high] = [10 * BREAK.across, EDGE * BREAK.across];
  const sites = [];
  const rows = Math.round((high - low) / size);
  const cols = Math.round(span / size);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const h = (k) => hash2(i * 7 + k * 31 + (many ? 500 : 0), j * 11 + k);
      if (h(1) < BREAK.gone) continue;
      sites.push([((i + 0.5 * (j % 2) + 0.9 * (h(2) - 0.5)) / cols) * span, low + ((j + 0.5 + 0.8 * (h(3) - 0.5)) / rows) * (high - low)]);
    }
  }
  yield;
  const pos = [];
  const nor = [];
  const shard = [];
  const index = [];
  const jag = (x, y) => [(noise(x * 0.3, y * 0.3) - 0.5) * 3 + (noise(x * 1.1 + 50, y * 1.1) - 0.5) * 1.5, (noise(x * 0.3 + 90, y * 0.3) - 0.5) * 3 + (noise(x * 1.1, y * 1.1 + 70) - 0.5) * 1.5];
  for (let id = 0; id < sites.length; id++) {
    const [a0, b0] = sites[id];
    const far0 = size * 2.6;
    let poly = [[-far0, low - b0], [far0, low - b0], [far0, high - b0], [-far0, high - b0]].map(([x, y]) => [x, clamp(y, -far0, far0)]);
    for (const [a1, b1] of sites) {
      let da = a1 - a0;
      da -= span * Math.round(da / span);
      const db = b1 - b0;
      const far = da * da + db * db;
      if (far === 0 || far > (far0 * 2) ** 2) continue;
      const out = [];
      for (let k = 0; k < poly.length; k++) {
        const p = poly[k];
        const q = poly[(k + 1) % poly.length];
        const sp = p[0] * da + p[1] * db - far / 2;
        const sq = q[0] * da + q[1] * db - far / 2;
        if (sp <= 0) out.push(p);
        if (sp * sq < 0) { const t = sp / (sp - sq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
      }
      poly = out;
    }
    // round the border in steps of a hand, on the disc
    const rim = [];
    for (let k = 0; k < poly.length; k++) {
      const p = poly[k];
      const q = poly[(k + 1) % poly.length];
      const [r0, r1] = [(p[1] + b0) / BREAK.across, (q[1] + b0) / BREAK.across];
      const long = Math.hypot(((q[0] - p[0]) / BREAK.around) * 0.5 * (r0 + r1), r1 - r0);
      const n = Math.max(1, Math.round(long / BREAK.step));
      for (let i = 0; i < n; i++) {
        const t = i / n;
        const turn = (a0 + p[0] + (q[0] - p[0]) * t) / BREAK.around;
        const r = r0 + (r1 - r0) * t;
        const [x, z] = [Math.cos(turn) * r, Math.sin(turn) * r];
        const edge = sst(0, 6, Math.min(r - low / BREAK.across, EDGE - r));
        const [jx, jz] = jag(x, z);
        rim.push([x + jx * edge, z + jz * edge]);
      }
    }
    if (rim.length < 5) continue;
    const c = rim.reduce((s, p) => [s[0] + p[0] / rim.length, s[1] + p[1] / rim.length], [0, 0]);
    const first = pos.length / 3;
    const put = (x, y, z, nx, ny, nz) => { pos.push(x, y, z); nor.push(nx, ny, nz); shard.push(c[0], c[1], id); };
    const T0 = -BREAK.thick;
    // the face, its worn edge, the break with its shells, the back
    const levels = [[0.5, 0, 1], [0.86, 0, 1], [0.975, 0, 1], [0.99, -0.07, 0.5], [1, -0.4, 0], [1.012, T0 * 0.5, 0], [0.996, T0 * 0.82, 0], [0.975, T0, -0.6], [0.9, T0, -1]];
    put(c[0], 0, c[1], 0, 1, 0);
    for (const [s, y, up] of levels) {
      for (let k = 0; k < rim.length; k++) {
        const [px, pz] = rim[k];
        const [ax, az] = rim[(k + rim.length - 1) % rim.length];
        const [bx, bz] = rim[(k + 1) % rim.length];
        const l = Math.hypot(bx - ax, bz - az) || 1;
        let [ox, oz] = [(bz - az) / l, -(bx - ax) / l];
        if (ox * (px - c[0]) + oz * (pz - c[1]) < 0) { ox = -ox; oz = -oz; }
        const w = up === 0 ? 0.5 * (hash2(k * 3 + id, Math.round(y * 9)) - 0.5) : 0;
        const side = Math.sqrt(1 - up * up);
        put(c[0] + (px - c[0]) * s + ox * w, y, c[1] + (pz - c[1]) * s + oz * w, ox * side, up + w * 1.2, oz * side);
      }
    }
    put(c[0], T0, c[1], 0, -1, 0);
    const n = rim.length;
    for (let k = 0; k < n; k++) index.push(first, first + 1 + k, first + 1 + ((k + 1) % n));
    for (let j = 0; j < levels.length - 1; j++) {
      for (let k = 0; k < n; k++) {
        const a = first + 1 + j * n + k;
        const b = first + 1 + j * n + ((k + 1) % n);
        index.push(a, a + n, b, b, a + n, b + n);
      }
    }
    const last = first + 1 + levels.length * n;
    for (let k = 0; k < n; k++) index.push(last, last - n + ((k + 1) % n), last - n + k);
    if (id % 12 === 11) yield;
  }
  heaps.set(many, { pos: Float32Array.from(pos), nor: Float32Array.from(nor), shard: Float32Array.from(shard), index: Uint32Array.from(index) });
}
export function shardsOf(T, many) {
  all(shardSteps(many));
  const { pos, nor, shard, index } = heaps.get(many);
  return geometryOf(T, { position: pos, normal: nor, aShard: [shard, 3] }, index);
}
