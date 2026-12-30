/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The set pieces of the tunnel, laid out as segments on its wall (../../tsl/tunnel-bodies.js draws them in what the wall is made of). Each is a
// row of cells: the hits run through its segments by their places on the wall (../tunnel-row.js):
//
//   chamber   two arches of blocks round the wall, a line of lamps under each. The spectrum lies round them, the bass at the floor: a block
//             stands out as far as its band is loud. A kick goes from the one arch to the other, a snare climbs their lamps
//   gate      two rings of blocks that turn against each other by a step on every beat, and take turns on the kicks
//   fan       a ring of blades that turns with the bass, each as long as its band is loud; a hit runs from their feet to their tips
//   catwalk   light tubes across the roof from wall to wall: every other one is a kick's, and they light one behind the other; along the rest a
//             snare closes from both walls to the middle
//   branch    a loudspeaker on either side wall: rings that turn against each other on the beat, thrown out by the bass, a dome in the middle. A kick
//             goes through them from the middle out
//   rail      not a piece of the kit's but a cell of the lamps that lie along the wall (./tunnel.js `rails`)
//
// All of them follow the section and stay out of the camera's way: low on the floor, no higher than `REACH` on the sides and under the roof.
//
//   segment(...)       one loft into a list; `layout(T, build)` the geometry of a list; PIECES the five lists, RAIL the lamp's

import { FORM, PART, ROUND } from '../../tsl/tunnel-bodies.js';

const TAU = Math.PI * 2;
/** The highest a body stands off the wall at rest and at its loudest (units), and at the floor. */
export const REACH = Object.freeze({ rest: 9, loud: 13.5, floor: 3.4 });

const spin = (i, n) => { const x = Math.sin(i * 127.1 + n * 311.7) * 43758.5453; return x - Math.floor(x); };

/** The corners round a section, as shares of the way round it: those of a box and those of six sides are among them, so few are enough for both,
 * and for a round one. (Every corner hands its whole make on to the pixels: many of them on small bodies cost more than the pixels do.) */
export const CORNERS = Object.freeze([0, 22.5, 45, 60, 90, 120, 135, 157.5, 180, 202.5, 225, 240, 270, 300, 315, 337.5, 360].map((a) => a / 360));
const even = (n) => Array.from({ length: n + 1 }, (_, k) => k / n);

/** Rows of a loft `len` long: its caps, an edge broken by `bevel`, and `inner` rows between. */
function rowsOf(len, bevel, inner) {
  const b = Math.min(0.3, bevel / Math.max(len, 1e-3));
  const rows = [[0, 0, -1], [0, 0.8, -1], [b, 1, 0]];
  for (let i = 1; i <= inner; i++) rows.push([b + ((1 - 2 * b) * i) / (inner + 1), 1, 0]);
  rows.push([1 - b, 1, 0], [1, 0.8, 1], [1, 0, 1]);
  return rows;
}

/** Add a segment to `list`: `form`, its `seat` and `way` (as the material reads them), `len` its length in units for the broken edge, `sides` as many
 * corners round it (CORNERS with none). */
export function segment(list, { form, seat, way, len = way[0], part = PART.body, group = 0, own = 0, sides = 0, inner = 4, bevel = 0.28 }) {
  list.push({ form, seat, way: [...way, FORM[form]], rows: rowsOf(len, bevel, inner), part, group, own, round: sides ? even(sides) : CORNERS });
}

/** The forms whose way round the section, seen along them, runs left (tsl/tunnel-bodies.js). */
const LEFT = ['rim', 'rail'];

/** One indexed geometry of all the segments of a list. */
export function layout(T, build) {
  const list = [];
  build(list);
  const data = { position: [], uv: [], seat: [], way: [], own: [] };
  const index = [];
  let base = 0;
  for (const s of list) {
    for (const [x, r, cap] of s.rows) {
      for (const turn of s.round) {
        data.position.push(x, turn * TAU, r);
        data.uv.push(s.part, cap);
        data.seat.push(...s.seat);
        data.way.push(...s.way);
        data.own.push(s.own, s.group);
      }
    }
    const w = s.round.length;
    const [one, two] = LEFT.includes(s.form) ? [1, 0] : [0, 1]; // (its corners run so that its outside is its front)
    for (let j = 0; j < s.rows.length - 1; j++) {
      for (let k = 0; k < w - 1; k++) {
        const a = base + j * w + k;
        if (j > 0) index.push(a + one, a + w, a + two);
        if (j < s.rows.length - 2) index.push(a + 1, a + w + one, a + w + two);
      }
    }
    base += s.rows.length * w;
  }
  const g = new T.BufferGeometry();
  for (const [name, size] of [['position', 3], ['uv', 2], ['seat', 4], ['way', 4], ['own', 2]]) g.setAttribute(name, new T.Float32BufferAttribute(data[name], size));
  g.setIndex(index);
  return g;
}

const around = (n, f) => { for (let i = 0; i < n; i++) f(i, ((i + 0.5) / n) * TAU - Math.PI); };

export const PIECES = Object.freeze({
  chamber(list) {
    const n = 18;
    const long = (TAU * ROUND) / n;
    // (the nearer first: what it hides is not drawn)
    [7, -7].forEach((z, arch) => {
      around(n, (i, phi) => {
        segment(list, { form: 'arc', seat: [phi, 3.4, z, 0], way: [long * 0.86, arch ? 4 : 2.6, arch ? 5.2 : 4], group: arch, own: spin(i, arch), inner: 3 });
      });
      // its line of lamps, a tube along the front of every two blocks
      around(n / 2, (i, phi) => {
        segment(list, { form: 'arc', seat: [phi, 4.4, z + (arch ? 2.3 : 1.7), 0], way: [long * 1.7, 0.55, 0.55], part: PART.lamp, group: arch, own: spin(i, arch + 7), sides: 8, inner: 4, bevel: 0.15 });
      });
    });
  },
  gate(list) {
    const n = 10;
    const long = (TAU * ROUND) / n;
    [-1, 1].forEach((way, r) => {
      around(n, (i, phi) => {
        segment(list, { form: 'arc', seat: [phi, 3.6, way * 2.7, way], way: [long * 0.7, 4.2, 5.4], group: i, own: spin(i, 20 + r) });
        segment(list, { form: 'arc', seat: [phi, 6.9, way * 2.7, way], way: [long * 0.44, 1.1, 0.9], part: PART.lamp, group: i, own: spin(i, 24 + r), sides: 8, inner: 3, bevel: 0.2 });
        segment(list, { form: 'arc', seat: [phi + TAU / n / 2, 2.6, way * 2.7, way], way: [long * 0.34, 1.7, 3], group: i, own: spin(i, 28 + r), inner: 1 });
      });
    });
  },
  fan(list) {
    const n = 14;
    const long = (TAU * ROUND) / n;
    around(n, (i, phi) => {
      segment(list, { form: 'spike', seat: [phi, 0.8, 0, 0.22], way: [8, 5.4, 1.1], group: i, own: spin(i, 40), inner: 6 });
      segment(list, { form: 'arc', seat: [phi, 2.2, 3.4, 0], way: [long * 0.92, 1.6, 4], group: i, own: spin(i, 41), inner: 2 });
      segment(list, { form: 'arc', seat: [phi, 2.2, -3.4, 0], way: [long * 0.92, 1.6, 4], group: i, own: spin(i, 42), inner: 2 });
    });
  },
  catwalk(list) {
    for (let i = 0; i < 9; i++) {
      const z = -20 + 5 * i;
      const wide = i % 2 ? 2.42 : 2.26;
      const seat = [-wide, wide, z, z];
      segment(list, { form: 'strand', seat, way: [0.5, 0.96, i % 2 ? 0.3 : 0.45], len: 50, part: PART.lamp, group: i, own: spin(i, 50), sides: 8, inner: 14, bevel: 0.1 });
      // its holders: one at either wall, two on the way across
      for (const at of [0.025, 0.33, 0.67, 0.975]) {
        const end = at < 0.1 || at > 0.9;
        segment(list, { form: 'strand', seat, way: [at, end ? 0.045 : 0.014, (i % 2 ? 0.3 : 0.45) + (end ? 0.3 : 0.12)], len: end ? 2.3 : 0.7, group: i, own: spin(i, 60), inner: 1, bevel: 0.12 });
      }
    }
  },
  branch(list) {
    for (const side of [-1.42, 1.42]) {
      segment(list, { form: 'dish', seat: [side, 2.2, 0, 0], way: [2.3, 0, 0.6], len: 0.6, part: PART.floor, group: 0, own: 0.3, sides: 32, inner: 1 });
      for (let r = 0; r < 4; r++) {
        const R = 3.5 + 1.9 * r;
        const n = 3 + 2 * r;
        for (let i = 0; i < n; i++) segment(list, { form: 'rim', seat: [side, 2.2 + 1.15 * r, 0, (i / n) * TAU], way: [R, ((R * TAU) / n) * 0.9, 1.35], len: ((R * TAU) / n) * 0.9, group: r, own: spin(i, 70 + r), inner: Math.max(2, 7 - 2 * r) });
      }
      for (let i = 0; i < 12; i++) segment(list, { form: 'rim', seat: [side, 6.3, 0, ((i + 0.5) / 12) * TAU], way: [11, 4.4, 0.42], len: 4.4, part: PART.lamp, group: 4, own: spin(i, 80), sides: 8, inner: 2, bevel: 0.12 });
    }
  },
});
/** One cell of the lamps along the wall, on both sides: a tube of light in a flat holder. */
export const RAIL = (list) => {
  for (const side of [-1, 1]) {
    segment(list, { form: 'rail', seat: [side, 1, 0, 0], way: [5, 0.95, 0.8], part: PART.lamp, own: 0.4, sides: 8, inner: 1, bevel: 0.3 });
    segment(list, { form: 'rail', seat: [side, 0.45, 0, 0], way: [7.2, 2.3, 1], own: 0.4, inner: 1, bevel: 0.3 });
  }
};
export const FORMS = Object.freeze({ chamber: ['arc'], gate: ['arc'], fan: ['spike', 'arc'], catwalk: ['strand'], branch: ['dish', 'rim'], rail: ['rail'] });
