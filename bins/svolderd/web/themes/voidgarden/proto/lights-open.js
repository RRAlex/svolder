/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Where light stands in the open places: the eight worlds that are not drawn ones (worlds/index.js), each with ideas of its own out of what it is. In the land it is rays out of
// the ground beside the way, lines of light along the lie of the hills, arcs from side to side and curtains high above; over the clouds beams break through them; in space
// it draws constellations and opens sails; under water it stabs down from the surface and grows as ribbons from the bed; a tunnel has hoops and rails on its own wall and lit panes in it.
// The forms and the names they ask for are those of the drawn places (./lights-places.js), so one set of rules moves them all (./lights-forms.js), and one set of
// materials draws them (../layers/stand-lights.js): what differs here is numbers.
//
//   OPEN_PLACES          the worlds by name
//   openSites            `{ [name]: (host) => ({ bars, frames, panels }) }`; `host.open` is how the world lies:
//     `{ line(z), height(x, z), wall(out, z, phi, inset), axisY() }`: the flight's line, the ground under a place, a tunnel's wall at the angle `phi` round it (0 below)
//                        or null, the height of the way
//   drawTo(d), reachNow()   how far ahead the form being drawn has places for (./lights-forms.js tells it)
//   rising, fountain, standing, cloth, RAY, LINE, VEIL   how rays, sheets and curtains stand along a way, and what they are made of, for the drawn places that have nothing of their own
//   What a style says besides the numbers of ./lights-forms.js: `soft` 0 a hard line to 1 a beam of haze; of a sheet `curl` how far it bends over, `sway` how it moves, `twist` its turn from foot to
//   top, `cup` how it is hollow, `taper` 1 for a blade, `hang` 1 for one that hangs, `join` 1 where the sheets of a row are one cloth

import { clamp, lerp, mod, sst } from '../num.js';

const TAU = Math.PI * 2;
const firstOf = (z, step, off = 0) => Math.floor((z - off) / step);
let reach = Infinity;
/** How far ahead the form being drawn has places for, metres: what lies farther is not there yet. */
export const drawTo = (d) => { reach = d; };
export const reachNow = () => reach;
/** What is seen of a thing at `z`: it comes out of the haze at `far`, or where the form begins, and is gone again by `near`, where the next one takes its number. */
const seen = (s, z, far, near = 0) => { const f = Math.min(far, reach); return sst(f, f * 0.62, s.z - z) * (near ? sst(near, near + Math.min(9, near * 1.2), s.z - z) : 1); };
const unit = (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); };

/** A leaf of a flower at the foot `c`: the `i`-th of `n`, open by `open`, `long` and `wide` its half size, `lean` which way the whole flower looks. */
const leafAt = (c, i, n, { long, wide, open, turn = 0, ring = 0.8, tip = [0, 1, 0] }) => {
  const a = (i / n) * TAU + turn;
  const up = unit(tip);
  const e1 = unit(Math.abs(up[1]) > 0.9 ? [1, 0, 0] : [up[2], 0, -up[0]]);
  const e2 = [up[1] * e1[2] - up[2] * e1[1], up[2] * e1[0] - up[0] * e1[2], up[0] * e1[1] - up[1] * e1[0]];
  const out = [0, 1, 2].map((k) => e1[k] * Math.cos(a) + e2[k] * Math.sin(a));
  const side = [0, 1, 2].map((k) => e2[k] * Math.cos(a) - e1[k] * Math.sin(a));
  const [q, w] = [Math.sin(open * 1.35), Math.cos(open * 1.35)];
  const way = [0, 1, 2].map((k) => out[k] * q + up[k] * w);
  return { c: [0, 1, 2].map((k) => c[k] + out[k] * ring + way[k] * long), x: side.map((v) => v * wide), y: way.map((v) => v * long) };
};

/** Lines of light that lie on the ground across the way, a list of the pieces of each. The ground does not move: a line is measured once. */
function ridges(host, { step, wide, pieces, lift = 0.35, far = 200, amp = 1 }) {
  const kept = new Map();
  const { open, at } = host;
  const make = (m) => {
    const z0 = m * step;
    const n1 = host.kit.rndJs(m, 31) * TAU;
    // (it wanders a little up and down the way, so that it is a line of the land and not of a ruler)
    const p = (i) => { const x = lerp(-wide, wide, i / (pieces * 2)); const z = z0 + amp * step * 0.35 * Math.sin(x * 0.045 + n1); const X = open.line(z0) + x; return [X, open.height(X, z) + lift, z]; };
    const pts = Array.from({ length: pieces * 2 + 1 }, (_, i) => p(i));
    return Array.from({ length: pieces }, (_, i) => {
      const [a, q, b] = [pts[i * 2], pts[i * 2 + 1], pts[i * 2 + 2]];
      return { no: -m, a, b, bow: [0, 1, 2].map((e) => q[e] - (a[e] + b[e]) / 2), own: i * 0.13 + m * 0.37, part: i / pieces, span: 1 / pieces };
    });
  };
  const level = (i) => {
    const m = firstOf(at.s.z - 6, step) - i;
    let line = kept.get(m);
    if (!line) { line = make(m); kept.set(m, line); if (kept.size > 60) kept.delete(kept.keys().next().value); }
    const k = seen(at.s, m * step, far);
    for (const p of line) p.k = k;
    return line;
  };
  level.each = 1;
  return level;
}

/** Rays that rise at both sides of the way: `[near, wide]` how far off it, `[long, more]` how high. */
export const rising = (host, { step, off: [near, wide], high: [long, more], lean = 0.24, sway = 0.12, r, far, sink = 0.5, dip = 1 }) => (k, side) => {
  const { at, open, kit } = host;
  const off = side > 0 ? step / 2 : 0;
  const m = firstOf(at.s.z - 7, step, -off) - k;
  const z = m * step - off;
  const id = side > 0 ? 40 : 50;
  const x = open.line(z) + side * (near + wide * kit.rndJs(m, id));
  const y = open.height(x, z) - sink;
  const l = long + more * kit.rndJs(m, id + 1);
  const a = lean * (0.4 + kit.rndJs(m, id + 2)) + sway * Math.sin(at.s.t * 0.6 + m * 1.7 + side);
  return { no: -m, a: [x, y, z], b: [x + side * l * a, y + l * dip, z - l * 0.08], own: kit.rndJs(m, id + 3), r, k: seen(at.s, z, far, 7) };
};

/** Rays from one foot beside the way, one side after the other. */
export const fountain = (host, { step, off, wide, r, far, near = 0.03, sink = 0.6 }) => (j) => {
  const { at, open, kit } = host;
  const m = firstOf(at.s.z - 12, step) - j;
  const z = m * step;
  const x = open.line(z) + (mod(m, 2) ? 1 : -1) * (off + 10 * kit.rndJs(m, 60));
  const a = 0.25 * Math.sin(at.s.t * 0.35 + m);
  return { no: -m, c: [x, open.height(x, z) - sink, z], u: [Math.cos(a), 0, Math.sin(a)], w: wide * (0.8 + 0.4 * kit.rndJs(m, 61)), h: 0.3, top: 'round', near, r, k: seen(at.s, z, far, 12) };
};

/** The nested ones lie so far one behind the other, metres. */
const NEST = 24;
/** Openings one behind the other on the way itself; `behind`: how far past the eye the first may be, where more of it lies beyond. */
const ahead = (host, { step, far, behind = -9, more }) => (j) => {
  const { at } = host;
  const m = firstOf(at.s.z + behind, step) - j;
  const z = m * step;
  return { no: -m, u: [1, 0, 0], k: seen(at.s, z, far), ...more(z, m) };
};

/** Sheets that stand or hang at both sides of the way. */
export const standing = (host, { step, off: [near, wide], w, high: [h, more], turn = 0.5, lift = -0.6, far, lean = 0 }) => (k, side) => {
  const { at, open, kit } = host;
  const off = side > 0 ? step / 2 : 0;
  const m = firstOf(at.s.z - 9, step, -off) - Math.floor(k);
  const z = m * step - off;
  const id = side > 0 ? 70 : 80;
  const x = open.line(z) + side * (near + wide * kit.rndJs(m, id));
  const a = turn * (0.6 + 0.8 * kit.rndJs(m, id + 1));
  return { no: -m, c: [x, open.height(x, z) + lift, z], u: [Math.cos(a), 0, Math.sin(a) * side], up: unit([-side * lean, 1, 0]), w: w * (0.8 + 0.4 * kit.rndJs(m, id + 2)), h: h + more * kit.rndJs(m, id + 3), k: seen(at.s, z, far, 9) };
};

/** Long cloths that hang across the way high over it, one behind the other: `step` apart, `lift` over the ground under the flight. */
export const cloth = (host, { step, lift, h, w, far }) => Object.assign((d, j) => {
  const { at, open } = host;
  const m = firstOf(at.s.z - 10, step) - j;
  const z0 = m * step;
  const side = mod(m, 2) ? 1 : -1;
  const x = side * (d - w * 11);
  const bend = (v) => 13 * Math.sin(v * 0.055 + m * 2) + side * v * 0.16;
  const l = Math.hypot(1, bend(x + 0.5) - bend(x - 0.5));
  return { no: -m, c: [open.line(z0) + x, open.height(open.line(z0), z0) + lift, z0 + bend(x)], u: [side / l, 0, (side * (bend(x + 0.5) - bend(x - 0.5))) / l], out: [0, 0, 1], w, h, k: seen(at.s, z0, far, 10) };
}, { step });

export const RAY = Object.freeze({ stroke: 'ray', soft: 0.85, r: 1, glow: 3, shine: 1.7, reach: 18, throw: 3, much: 60, dark: 0.32, part: 0.42, crowd: 1.6, bursts: 1, mixed: 1 });
export const LINE = Object.freeze({ stroke: 'ray', soft: 0, r: 0.16, glow: 1.7, shine: 2.1, reach: 13, throw: 2.8, much: 14, dark: 0.32, part: 0.4, crowd: 1.6, mixed: 1 });
export const VEIL = Object.freeze({ sheet: 'veil', outline: 'square', wash: 1.25, reach: 18, throw: 3, much: 90, dark: 0.32, part: 0.45, crowd: 1.5, mixed: 1, thick: 0.05, curl: 0.12, sway: 0.1, twist: 0.3, cup: 0.4, taper: 0, hang: 0, join: 0 });

export const openSites = {
  ground(host) {
    const { open } = host;
    return {
      bars: {
        style: RAY, forms: ['row', 'stair', 'fan'], styles: { stair: LINE, fan: { ...RAY, r: 0.75, soft: 0.7 } },
        post: rising(host, { step: 17, off: [13, 22], high: [44, 30], r: 1.15, far: 210 }),
        level: ridges(host, { step: 15, wide: 84, pieces: 7 }),
        open: fountain(host, { step: 30, off: 15, wide: 40, r: 0.75, far: 210 }),
      },
      frames: {
        style: { ...LINE, r: 0.3, glow: 2.4 }, forms: ['nave'], count: 5,
        open: ahead(host, { step: 38, far: 210, more: (z, m) => ({ c: [open.line(z), open.height(open.line(z), z) - 6, z], w: 40 + 7 * Math.sin(m * 2.1), h: 0.4, top: 'round', squash: 0.86, inner: 1 }) }),
      },
      panels: {
        style: { ...VEIL, hang: 1, join: 1, curl: 0.05, sway: 0.16, twist: 0, cup: 0, reach: 30, wash: 2.1, air: 0.4 }, forms: ['screen', 'row', 'leaves'], leaves: 3,
        styles: { row: { ...VEIL, taper: 1, curl: 0.34, sway: 0.1, twist: 0.7 }, leaves: { ...VEIL, taper: 1, curl: 0.3, sway: 0.05, twist: 0.15, cup: 0.7 } },
        along: cloth(host, { step: 58, lift: 22, h: 30, w: 6.4, far: 220 }),
        stand: standing(host, { step: 21, off: [11, 11], w: 2.4, high: [15, 9], far: 200, lean: 0.1 }),
        leaf: (i, n, opened, j) => {
          const m = firstOf(host.at.s.z - 14, 44) - j;
          const z = m * 44;
          const x = open.line(z) + (mod(m, 2) ? 1 : -1) * 19;
          return { ...leafAt([x, open.height(x, z) - 0.4, z], i, n, { long: 11, wide: 3.2, open: opened * 0.8, turn: m, ring: 0.7 }), k: seen(host.at.s, z, 200, 14) };
        },
      },
    };
  },

  sky(host) {
    const { open } = host;
    return {
      bars: {
        style: { ...RAY, r: 1.9, soft: 1, glow: 4 }, forms: ['row', 'fan'],
        post: rising(host, { step: 19, off: [8, 13], high: [62, 34], r: 1.6, far: 250, sink: 5, lean: 0.4 }),
        open: fountain(host, { step: 36, off: 9, wide: 52, r: 1, far: 240, sink: 3 }),
      },
      frames: {
        style: { ...LINE, r: 0.34, glow: 3.4, soft: 0.25 }, forms: ['nave', 'nest'], slack: NEST + 6,
        open: (j, form) => ahead(host, { step: form === 'nest' ? 90 : 40, far: 240, behind: form === 'nest' ? NEST : -9, more: (z, m) => ({ c: [open.line(z), open.height(open.line(z), z) + 15, z], w: 21 + 4 * Math.sin(m * 1.3), h: 21 + 4 * Math.sin(m * 1.3), top: 'circle', inner: 1, deep: 7 }) })(j),
      },
      panels: {
        style: { ...VEIL, hang: 1, join: 1, curl: 0.04, sway: 0.2, twist: 0, cup: 0, reach: 34, wash: 2.1, air: 0.4 }, forms: ['screen'],
        along: cloth(host, { step: 66, lift: 20, h: 36, w: 7, far: 250 }),
      },
    };
  },

  space(host) {
    const { at, open, kit } = host;
    const kept = new Map();
    // the stars of one constellation: a walk round a place off the way, its lines from star to star
    const stars = (m) => {
      const z0 = m * 24;
      const a0 = m * 2.399 + kit.rndJs(m, 90);
      const far = 21 + 9 * kit.rndJs(m, 91);
      const mid = [Math.cos(a0) * far, Math.sin(a0) * far * 0.8];
      const pts = Array.from({ length: 7 }, (_, i) => { const a = i * 1.15 + a0; const r = 9 + 11 * kit.rndJs(m, 92 + i); return [open.line(z0) + mid[0] + Math.cos(a) * r, open.axisY(z0) + mid[1] - 6 + Math.sin(a) * r, z0 + 9 * (kit.rndJs(m, 100 + i) - 0.5)]; });
      return pts.slice(1).map((b, i) => ({ no: -m, a: pts[i], b, own: i * 0.17 + m * 0.31, part: i / 6, span: 1 / 6 }));
    };
    const level = (i) => {
      const m = firstOf(at.s.z - 10, 24) - i;
      let line = kept.get(m);
      if (!line) { line = stars(m); kept.set(m, line); if (kept.size > 60) kept.delete(kept.keys().next().value); }
      const k = seen(at.s, m * 24, 230, 10);
      for (const p of line) p.k = k;
      return line;
    };
    level.each = 1;
    return {
      bars: { style: { ...LINE, r: 0.26, glow: 2.6, knot: 1, air: 0.35 }, forms: ['stair'], level },
      frames: {
        style: { ...LINE, r: 0.26, glow: 2.6, air: 0.5 }, forms: ['nave', 'nest'], slack: NEST + 6,
        open: (j, form) => ahead(host, { step: form === 'nest' ? 80 : 30, far: 230, behind: form === 'nest' ? NEST : -9, more: (z, m) => ({ c: [open.line(z), open.axisY(z) - 1, z], w: 20, h: 20, top: 'oval', power: 2 + 1.6 * kit.rndJs(m, 110), turn: 0, inner: 1, deep: 6 }) })(j),
      },
      panels: {
        style: { ...VEIL, taper: 1, curl: 0.26, sway: 0.04, twist: 0.1, cup: 0.8, reach: 26, air: 0.6 }, forms: ['leaves', 'row'], leaves: 3, styles: { row: { ...VEIL, taper: 0, curl: 0.3, sway: 0.03, twist: 0.5, cup: 0.9, reach: 24 } },
        leaf: (i, n, opened, j) => {
          const m = firstOf(at.s.z - 22, 54) - j;
          const z = m * 54;
          const side = mod(m, 2) ? 1 : -1;
          return { ...leafAt([open.line(z) + side * 15, open.axisY(z) - 9 + 6 * Math.sin(m * 1.9), z], i, n, { long: 12, wide: 3.8, open: opened, turn: m + at.s.t * 0.05, ring: 1.4, tip: [-side * 0.7, 0.1, 0.7] }), k: seen(at.s, z, 220, 22) };
        },
        stand: (k, side) => { const p = standing(host, { step: 28, off: [12, 9], w: 4.4, high: [18, 8], far: 220 })(k, side); return { ...p, c: [p.c[0], open.axisY(p.c[2]) - 19 + 8 * Math.sin(p.no * 2.3 + side), p.c[2]] }; },
      },
    };
  },

  underwater(host) {
    const { at, open } = host;
    const shaft = rising(host, { step: 14, off: [5, 15], high: [50, 0], r: 1.7, far: 170, sink: -46, dip: -1, lean: 0.16, sway: 0.09 });
    return {
      bars: {
        style: { ...RAY, r: 1.7, soft: 1, glow: 3.4, shine: 2.4, part: 0.5 }, forms: ['row', 'fan'],
        post: shaft,
        open: fountain(host, { step: 24, off: 8, wide: 24, r: 0.7, far: 160 }),
      },
      frames: null,
      panels: {
        style: { ...VEIL, taper: 1, curl: 0.3, sway: 0.3, twist: 1.6, cup: 0.3, wash: 1.2 }, forms: ['row', 'leaves'], leaves: 3, styles: { leaves: { ...VEIL, taper: 1, curl: 0.42, sway: 0.16, twist: 0.3, cup: 0.6 } },
        stand: standing(host, { step: 15, off: [6, 13], w: 1.7, high: [15, 11], far: 150 }),
        leaf: (i, n, opened, j) => {
          const m = firstOf(at.s.z - 10, 30) - j;
          const z = m * 30;
          const x = open.line(z) + (mod(m, 2) ? 1 : -1) * 10;
          return { ...leafAt([x, open.height(x, z), z], i, n, { long: 14, wide: 3.1, open: opened * 0.75, turn: m, ring: 0.8 }), k: seen(at.s, z, 150, 10) };
        },
      },
    };
  },

  tunnel(host) {
    const { at, open, kit } = host;
    if (!open.wall) return { bars: null, frames: null, panels: null };
    // (the narrow corridor has the same at its own size)
    const q = open.narrow ? 0.3 : 1;
    const small = (style) => ({ ...style, r: style.r * q, glow: style.glow * lerp(q, 1, 0.12), reach: style.reach * lerp(q, 1, 0.3), much: style.much * q * q });
    const far = 175 * lerp(q, 1, 0.2);
    const p = (z, phi, inset = 1.1) => open.wall([0, 0, 0], z, phi, inset * q);
    const hoop = (step) => (j) => {
      const m = firstOf(at.s.z - 6 * q, step * q) - j;
      const z = m * step * q;
      return { no: -m, k: seen(at.s, z, far), cuts: 12, inner: 1, curve: (t) => p(z + 3 * q * Math.sin(m) * Math.cos(t * TAU), (t - 0.5) * TAU) };
    };
    // rails that run along the wall and bend with it
    const level = (i) => {
      const long = 13 * q;
      const m = firstOf(at.s.z + 4 * q, long) - i;
      const z = m * long;
      return [0, 1, 2, 3, 4, 5].map((e) => {
        const phi = (e / 6) * TAU + 0.52;
        const [a, c, b] = [p(z, phi), p(z - long * 0.46, phi), p(z - long * 0.92, phi)];
        return { no: -m, a, b, bow: [0, 1, 2].map((x) => c[x] - (a[x] + b[x]) / 2), own: e * 0.17 + m * 0.41, k: seen(at.s, z, far) };
      });
    };
    level.each = 1;
    const stand = (k, side) => {
      const step = 14 * q;
      const off = side > 0 ? step / 2 : 0;
      const m = firstOf(at.s.z - 8 * q, step, -off) - Math.floor(k);
      const z = m * step - off;
      const phi = 0.95 + 0.3 * kit.rndJs(m, 120);
      const [foot, tip] = [p(z, side * phi, 1.6), p(z, side * (phi + 0.95), 1.6)];
      const way = [0, 1, 2].map((e) => tip[e] - foot[e]);
      return { no: -m, c: foot, u: [0, 0, -side], up: unit(way), w: 3.4 * q, h: Math.hypot(...way), k: seen(at.s, z, far, 8 * q) };
    };
    return {
      bars: { style: small({ ...LINE, r: 0.17, much: 20 }), forms: ['stair', 'ring'], level, open: hoop(22) },
      frames: { style: small({ ...LINE, r: 0.22, glow: 2, much: 24 }), forms: ['nave'], count: 8, open: hoop(17) },
      panels: { style: { ...VEIL, curl: 0, bow: -0.22, sway: 0.03, twist: 0, cup: 0, wash: 1.4, thick: 0.15, reach: 14 * lerp(q, 1, 0.3), much: 90 * q * q }, forms: ['row', 'stair'], stand },
    };
  },

  grid(host) {
    const { open, at } = host;
    return {
      bars: {
        style: { ...LINE, r: 0.24, glow: 2.2 }, forms: ['row', 'stair'], styles: { stair: { ...LINE, r: 0.18 } },
        post: rising(host, { step: 18, off: [12, 14], high: [17, 15], r: 0.24, far: 200, lean: 0, sway: 0 }),
        level: ridges(host, { step: 14, wide: 90, pieces: 7, amp: 0, lift: 0.4 }),
      },
      frames: {
        style: { ...LINE, r: 0.24, glow: 2.2 }, forms: ['nave', 'nest'], slack: NEST + 6,
        open: (j, form) => ahead(host, { step: form === 'nest' ? 76 : 27, far: 200, behind: form === 'nest' ? NEST : -9, more: (z) => ({ c: [open.line(z), open.height(open.line(z), z) - 0.4, z], w: 17, h: 21, top: 'flat', inner: 1, deep: 5, k: seen(at.s, z, 200), closed: true }) })(j),
      },
      panels: null,
    };
  },

  mirror(host) {
    const { open } = host;
    return {
      bars: { style: { ...RAY, r: 0.8, soft: 0.75 }, forms: ['fan', 'row'], open: fountain(host, { step: 40, off: 14, wide: 32, r: 0.8, far: 210 }), post: rising(host, { step: 25, off: [12, 16], high: [30, 22], r: 0.9, far: 200, lean: 0.4 }) },
      frames: {
        style: { ...LINE, r: 0.26, glow: 2.4 }, forms: ['nave'], count: 6,
        open: ahead(host, { step: 32, far: 210, more: (z, m) => ({ c: [open.line(z), open.height(open.line(z), z) - 1, z], w: 21 + 5 * Math.sin(m * 1.7), h: 0.4, top: mod(m, 2) ? 'round' : 'pointed', point: 1.5, inner: 1 }) }),
      },
      panels: { style: { ...VEIL, taper: 1, curl: 0.12, sway: 0.05, twist: 1.1, cup: 0.4 }, forms: ['row', 'stair'], stand: standing(host, { step: 19, off: [10, 9], w: 2.6, high: [16, 9], far: 200 }) },
    };
  },

  data(host) {
    const { open, at } = host;
    return {
      bars: {
        style: { ...LINE, r: 0.3, glow: 2, knot: 2 }, forms: ['row', 'stair'], styles: { stair: { ...LINE, r: 0.18, knot: 2 } },
        post: rising(host, { step: 16, off: [10, 15], high: [18, 20], r: 0.3, far: 190, lean: 0, sway: 0 }),
        level: ridges(host, { step: 13, wide: 80, pieces: 7, amp: 0, lift: 0.5 }),
      },
      frames: null,
      panels: {
        style: { ...VEIL, curl: 0, sway: 0.015, twist: 0, cup: 0.5, lines: 1, wash: 1.3 }, forms: ['row', 'stair'],
        stand: (k, side) => { const q = standing(host, { step: 20, off: [11, 8], w: 4.2, high: [11, 6], far: 190, lift: 0.6, turn: 0.35 })(k, side); return { ...q, k: q.k * clamp(at.s.z - q.c[2]) }; },
      },
    };
  },
};

export const OPEN_PLACES = Object.freeze(Object.keys(openSites));
