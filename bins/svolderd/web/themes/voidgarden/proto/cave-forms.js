/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The cave's four forms (kind-cave.js draws them): their numbers, what the song sets of them when a visit is made, and the solid shapes that only
// one of them has. Pure of the GPU: shapes and numbers.
//
//   FORMS          the forms with the music that brings each (./forms.js)
//     river        flowstone over a slow river of light
//     ice          a tunnel the melt has cut through a glacier: hollow after hollow in blue ice, the day behind it, the river under a frozen skin
//     hall         great round halls, each with a hole to the sky, a shaft of day on a green island in a lake, plants that hang in through the hole
//     crystals     giant crystals that grow across the cave from wall to wall, the flight between them
//   ICE, HALL, GIANT, GEM      their numbers, units
//   PROPORTIONS    what the song sets, `[from, to, measure, reason]`
//   sizesOf(mood, random)      the visit's own, one number for each of them
//   giantOf(rnd, id, size)     the crystal `id`: where it passes the flight, which way it goes, how long and thick it is (the shader's numbers)
//   inGiant(rnd, size, x, y, z)   whether a place of the room lies in one of them
//   shapes(kit)    `{ gem(), strand() }`: the shapes

import { lerp, smooth } from '../num.js';
import { ALL, geometryOf } from '../shapes.js';
import { sized } from './forms.js';

export const FORMS = Object.freeze({
  river: Object.freeze({ by: Object.freeze({ hum: 0.6, loud: 0.8 }) }),
  ice: Object.freeze({ by: Object.freeze({ bright: 0.9, dense: 0.4 }) }),
  hall: Object.freeze({ by: Object.freeze({ dense: 0.2, tune: 0.8 }) }),
  crystals: Object.freeze({ by: Object.freeze({ dense: 0.9, tempo: 0.7 }) }),
});

/** The ice: half its width and height (and what the noise adds), a hollow's length, how deep it is. */
export const ICE = Object.freeze({ wide: 17, high: 13.5, more: 7, cup: 6.2, deep: 2.6 });
/** The halls: from one middle to the next, half the length of one, the throat between them, how far the hole's middle lies beside the flight, half the width
 * of the narrow holes. */
export const HALL = Object.freeze({ step: 236, long: 104, wide: 17, high: 16, aside: 17, island: 6.4, narrow: 6.5 });
/** The giant crystals: one in so many units, how many are drawn, how far behind the camera the first is, how near the flight they pass at the least, how far their roots
 * may reach, and how many grow from one foot: the giant, `beside` two along it, the rest small ones round it. */
export const GIANT = Object.freeze({ step: 13.5, count: 19, behind: 2, clear: 11, root: 64, each: 15, beside: 2 });
/** A crystal's faces in units of its width, each `[x, y, z, d]`: six sides, and six over them that make the point (y 0 there); its other end is the same, turned over. */
const SIX = [0, 1, 2, 3, 4, 5].map((k) => [Math.cos((k * Math.PI) / 3 + 0.2), Math.sin((k * Math.PI) / 3 + 0.2)]);
export const GEM = Object.freeze({
  sides: Object.freeze(SIX.map(([x, z], k) => [x, 0, z, [1, 0.82, 1.03, 0.76, 0.97, 0.88][k]])),
  tips: Object.freeze(SIX.map(([x, z], k) => [x * 0.86, 0.5103, z * 0.86, [0, -0.17, -0.02, -0.13, 0.03, -0.08][k]])),
});

export const PROPORTIONS = Object.freeze({
  wide: [0.88, 1.2, 'bass', 'heavy bass needs a wide cave'],
  high: [0.86, 1.22, 'bright', 'bright sound lifts the roof'],
  thick: [0.78, 1.4, 'bass', 'low notes grow thick crystals'],
  many: [0.55, 1, 'dense', 'many hits, much stone and ice hanging'],
  hole: [15, 23, 'loud', 'loud music opens the roof wide'],
  thin: [0.62, 1.12, 'loud', 'loud music lets more day through the ice'],
  green: [0.45, 1, 'tune', 'a clear tune makes things grow'],
});

const TAU = Math.PI * 2;

export function sizesOf(mood, random = null) {
  return sized(PROPORTIONS, mood, random);
}

/** The openings over the flight at `z` in the halls, each `[z, x, half its width, how much of its light has come, its number]`: the wide one of the hall it is in or
 * comes to, and the next two of the narrow ones between them, on one side and then the other. Each comes up out of the dark and is out before another takes its place. */
export function hallHoles(rnd, z, wide) {
  const { step, aside, narrow } = HALL;
  const every = step / 2;
  const one = (at, x, width, id, behind, ahead) => [at, x, width, smooth((z - at + behind) / 22) * smooth((ahead - z + at) / 40), id];
  const id = Math.floor((z + 40) / step);
  const next = Math.floor((z + 24) / every - 0.5);
  return [
    one(id * step, (rnd(id, 21) > 0.5 ? 1 : -1) * aside, wide, id, 40, step - 40),
    ...[next, next - 1].map((n) => one((n + 0.5) * every, (n & 1 ? 1 : -1) * (8 + 15 * rnd(n, 24)), narrow, n, 24, every * 2 - 24)),
  ];
}

/** `{ a, d, r, l, m, tz }`: it lies at the angle `a` across the flight, `d` units from its middle where it is nearest, is `r` thick, its foot is `m` units from there and its point `l`
 * the other way (`flip` which); `tz` how much it goes along the flight. */
export function giantOf(rnd, id, size) {
  const [h1, h2, h3, h4, h5] = [71, 72, 73, 74, 75].map((k) => rnd(id, k));
  const r = (1.2 + 2.2 * h1 * h1) * size.thick;
  const side = h2 > 0.5 ? 1 : -1;
  // steep ones first, one in four nearly level over or under the flight
  const lean = h3 > 0.24 ? lerp(0.62, 1.34, h3) : lerp(-0.1, 0.38, h3 / 0.24);
  return { a: side * lean, d: (h4 > 0.42 ? 1 : -1) * (GIANT.clear + r + 7 * h5 * h5), r, l: 9 + 30 * rnd(id, 76), m: GIANT.root, flip: (rnd(id, 80) > 0.36 ? 1 : -1) * (Math.sin(side * lean) > 0 ? 1 : -1), tz: (rnd(id, 78) - 0.5) * 0.7 };
}
export function inGiant(rnd, size, x, y, z, room = 0) {
  const at = Math.round(z / GIANT.step);
  for (let id = at - 2; id <= at + 2; id++) {
    const g = giantOf(rnd, id, size);
    const [c, s] = [Math.cos(g.a), Math.sin(g.a)];
    const dz = z - id * GIANT.step;
    const long = Math.hypot(1, g.tz);
    const t = (x * c + y * s + dz * g.tz) / long;
    if (t * g.flip < -g.m || t * g.flip > g.l) continue;
    const [px, py, pz] = [x + s * g.d - (c * t) / long, y - c * g.d - (s * t) / long, dz - (g.tz * t) / long];
    if (Math.hypot(px, py, pz) < g.r * 1.5 + room) return true;
  }
  return false;
}

export function shapes({ T, bound, merge }) {
  return {
    /** The crystal `GEM` describes: its corners in widths from the end each belongs to, `part` 1 at the far end and 0 at the near one. */
    gem() {
      const L = 12;
      const planes = [
        ...GEM.sides, ...GEM.tips.map(([x, y, z, d]) => [x, y, z, d + y * L]), ...GEM.tips.map(([x, y, z, d]) => [x, -y, z, d]),
      ];
      const position = [];
      const part = [];
      const index = [];
      for (const [i, p] of planes.entries()) {
        const corners = [];
        for (let j = 0; j < planes.length; j++) {
          for (let k = j + 1; k < planes.length; k++) {
            if (j === i || k === i) continue;
            const [q, r] = [planes[j], planes[k]];
            const c = [q[1] * r[2] - q[2] * r[1], q[2] * r[0] - q[0] * r[2], q[0] * r[1] - q[1] * r[0]];
            const det = p[0] * c[0] + p[1] * c[1] + p[2] * c[2];
            if (Math.abs(det) < 1e-6) continue;
            const u = [r[1] * p[2] - r[2] * p[1], r[2] * p[0] - r[0] * p[2], r[0] * p[1] - r[1] * p[0]];
            const v = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
            const at = [0, 1, 2].map((m) => (p[3] * c[m] + q[3] * u[m] + r[3] * v[m]) / det);
            if (planes.some((o) => o[0] * at[0] + o[1] * at[1] + o[2] * at[2] > o[3] + 1e-6)) continue;
            if (!corners.some((o) => Math.hypot(o[0] - at[0], o[1] - at[1], o[2] - at[2]) < 1e-5)) corners.push(at);
          }
        }
        if (corners.length < 3) continue;
        const mid = [0, 1, 2].map((m) => corners.reduce((sum, o) => sum + o[m], 0) / corners.length);
        const s = p[1] ** 2 > 0.9 ? [1, 0, 0] : [-p[2], 0, p[0]];
        const w = [p[1] * s[2] - p[2] * s[1], p[2] * s[0] - p[0] * s[2], p[0] * s[1] - p[1] * s[0]];
        const turn = (o) => { const d = o.map((x, m) => x - mid[m]); return Math.atan2(d[0] * w[0] + d[1] * w[1] + d[2] * w[2], d[0] * s[0] + d[1] * s[1] + d[2] * s[2]); };
        corners.sort((x, y) => turn(x) - turn(y));
        const first = position.length / 3;
        for (const o of corners) { const far = o[1] > L / 2; position.push(o[0], far ? o[1] - L : o[1], o[2]); part.push(far ? 1 : 0); }
        for (let k = 1; k + 1 < corners.length; k++) index.push(first, first + k, first + k + 1);
      }
      return geometryOf(T, { position, part }, index, ALL);
    },
    /** A strand of leaves of one unit's length along y, `pairs` of them; `part` a leaf's own number, its stem's is 0. */
    strand(pairs = 11) {
      const parts = [];
      const stem = new T.PlaneGeometry(0.022, 1, 1, 10);
      stem.translate(0, 0.5, 0);
      parts.push([stem, 0]);
      for (let i = 0; i < pairs * 2; i++) {
        const y = (Math.floor(i / 2) + 0.35 + (i % 2) * 0.4) / pairs;
        const side = i % 2 ? 1 : -1;
        const long = (0.1 + 0.05 * Math.sin(i * 2.3)) * (1 - 0.45 * y);
        // a leaf folded along its middle, its point hanging
        const g = new T.BufferGeometry();
        const w = long * 0.3;
        const p = [[0, y, 0], [side * long * 0.45, y + 0.012, w], [side * long * 0.5, y - 0.004, 0], [side * long * 0.45, y + 0.012, -w], [side * long, y - 0.03, 0]];
        const tri = [[0, 1, 2], [0, 2, 3], [1, 4, 2], [2, 4, 3]];
        g.setAttribute('position', new T.BufferAttribute(Float32Array.from(tri.flat().flatMap((k) => p[k])), 3));
        g.computeVertexNormals();
        parts.push([g, 1 + i]);
      }
      return bound(merge(parts));
    },
  };
}
