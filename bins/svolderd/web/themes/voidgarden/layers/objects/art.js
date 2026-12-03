/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The objects layer's art group: gyroscope rings, the monolith, wireframe polyhedra, ribbon dancers and speaker
// stacks (task 3.4).
// Kinds listed in `KINDS` are known to the plan (their names parse as `?vg-debug=obj:<name>` and a forced one
// starts) but are not picked by the music until they are in `READY`: a kind that draws nothing is never started
// on its own. The module's contract (objects.js builds and steps every group the same way):
//
//   KINDS                 the group's kinds that this module draws, names in objects-plan.js's CATEGORIES
//   READY                 the kinds of `KINDS` that draw something now
//   TAKES                 the plan's old kinds (flock, bike, tower, comet, planet, blackhole ...) this module draws
//                         itself through `out.put` and `out.moment(kind)`: the plan then writes nothing for them
//   TRAITS                `{ life, size, sky, moving }` for the plan: a kind's life in seconds, its size
//                         factor, the depth of a kind in the sky (it follows the camera) and the kinds that
//                         move across the world on their own
//   createArt()            `{ kinds, build(ctx), update(frame, out) }`: `build` makes what the module draws (it may
//                         return a three object for the group) once for a mount; `update` runs after the plan's step
//                         each frame and writes into the plan's tables through `out` (`out.put.light / puff /
//                         body / glyph`, `out.moment(kind)` the piece of a kind (`on`, `born`, `life`, `x`, `y`,
//                         `z`, `size`, `side`, `k`), `out.vis(kind)` its fade and reach 0 to 1, `out.react`
//                         `{ pulse, loud }`, `out.t`, `out.cam`, `out.qs` the budget's share of the count)

import { hx } from '../marks-plan.js';

export const KINDS = Object.freeze(['gyroscope', 'monolith', 'polyhedra', 'dancers', 'speakers']);
export const READY = Object.freeze([...KINDS]);
export const TAKES = Object.freeze([]);
export const TRAITS = Object.freeze({
  life: Object.freeze({ gyroscope: 24, monolith: 26, polyhedra: 24, dancers: 24, speakers: 26 }),
  size: Object.freeze({
    gyroscope: 3.4, monolith: 3.4, polyhedra: 3.4, dancers: 3.4, speakers: 3.4,
  }),
  sky: Object.freeze({}),
  moving: Object.freeze([]),
});

const TAU = Math.PI * 2;
/** How big each kind's drawing is, as a factor on its units (they stand 150 to 200 units off): from the stills. */
export const GROW = Object.freeze({ gyroscope: 2.2, monolith: 2.4, polyhedra: 2.4, dancers: 2.2, speakers: 2.4 });
function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** The beat kick's decay rate, per second: a beat's push is gone in about half a second. */
export const KICK_RATE = 8;

// ---- the wireframe solids: vertices (xyz) and edges (index pairs), unit radius, built once

const unit = (v) => {
  for (let i = 0; i < v.length; i += 3) {
    const l = Math.hypot(v[i], v[i + 1], v[i + 2]);
    v[i] /= l;
    v[i + 1] /= l;
    v[i + 2] /= l;
  }
  return v;
};
const PHI = (1 + Math.sqrt(5)) / 2;
/** The edges of a solid: every vertex pair at the shortest distance. */
function edgesOf(v) {
  let least = Infinity;
  const n = v.length / 3;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      least = Math.min(least, Math.hypot(v[i * 3] - v[j * 3], v[i * 3 + 1] - v[j * 3 + 1], v[i * 3 + 2] - v[j * 3 + 2]));
    }
  }
  const e = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const d = Math.hypot(v[i * 3] - v[j * 3], v[i * 3 + 1] - v[j * 3 + 1], v[i * 3 + 2] - v[j * 3 + 2]);
      if (d < least * 1.01) e.push(i, j);
    }
  }
  return Uint8Array.from(e);
}
const SOLIDS = Object.freeze([
  // tetrahedron, cube, octahedron, icosahedron
  [1, 1, 1, 1, -1, -1, -1, 1, -1, -1, -1, 1],
  [-1, -1, -1, 1, -1, -1, -1, 1, -1, 1, 1, -1, -1, -1, 1, 1, -1, 1, -1, 1, 1, 1, 1, 1],
  [1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1],
  [-1, PHI, 0, 1, PHI, 0, -1, -PHI, 0, 1, -PHI, 0, 0, -1, PHI, 0, 1, PHI, 0, -1, -PHI, 0, 1, -PHI,
    PHI, 0, -1, PHI, 0, 1, -PHI, 0, -1, -PHI, 0, 1],
].map((v) => {
  const verts = Float32Array.from(unit(v));
  return Object.freeze({ verts, edges: edgesOf(verts), spin: new Float32Array(verts.length) });
}));

/** The solids' edge counts (4, 6, 12 and 30 edges' worth of lines), for the harness. */
export const SOLID_EDGES = Object.freeze(SOLIDS.map((s) => s.edges.length / 2));

// ---- one solid, rotated about y then x, drawn as lights along its edges

/** Light the edges of solid `s` at (cx, cy, cz), radius `R`, turned by `ay` (about y) and `ax` (about x). */
function wire(put, s, cx, cy, cz, R, ay, ax, hue, size, lit, per) {
  const sy = Math.sin(ay);
  const cyy = Math.cos(ay);
  const sx = Math.sin(ax);
  const cxx = Math.cos(ax);
  const verts = s.verts;
  const edges = s.edges;
  const spin = s.spin;
  for (let i = 0; i < verts.length; i += 3) {
    const x = verts[i] * cyy + verts[i + 2] * sy;
    const z0 = -verts[i] * sy + verts[i + 2] * cyy;
    const y = verts[i + 1] * cxx - z0 * sx;
    const z = verts[i + 1] * sx + z0 * cxx;
    spin[i] = x;
    spin[i + 1] = y;
    spin[i + 2] = z;
    put.light(cx + x * R, cy + y * R, cz + z * R, hue + 0.9, size * 1.5, lit);
  }
  for (let e = 0; e < edges.length; e += 2) {
    const a = edges[e] * 3;
    const b = edges[e + 1] * 3;
    for (let p = 1; p <= per; p++) {
      const f = p / (per + 1);
      put.light(cx + (spin[a] + (spin[b] - spin[a]) * f) * R, cy + (spin[a + 1] + (spin[b + 1] - spin[a + 1]) * f) * R,
        cz + (spin[a + 2] + (spin[b + 2] - spin[a + 2]) * f) * R, hue, size, lit * 0.8);
    }
  }
}

// ---- the five kinds: `(put, m, v, st, cnt)` with `st` = { clock, level, pump, qs }

/** Three nested rings turning about different axes, the beat pushing them out. */
function gyroscope(put, m, v, st, cnt) {
  const cx = m.x;
  const g = GROW.gyroscope;
  const cy = m.y + 10.5 * g;
  const cz = m.z;
  const per = cnt(26, 12);
  const q = hx(7, m.k, 1) * TAU;
  for (let r = 0; r < 3; r++) {
    const R = (7.2 - r * 1.7 + 0.7 * st.pump) * g;
    const ax = st.clock * (0.55 + 0.3 * r) * (r === 1 ? -1 : 1) + q + r * 1.1;
    const ay = st.clock * (0.35 + 0.22 * r) + r * 2.1;
    const sa = Math.sin(ax);
    const ca = Math.cos(ax);
    const sb = Math.sin(ay);
    const cb = Math.cos(ay);
    for (let i = 0; i < per; i++) {
      const th = (i / per) * TAU;
      const px = R * Math.cos(th);
      const py0 = R * Math.sin(th);
      // turn the ring's plane about x then y
      const py = py0 * ca;
      const pz0 = py0 * sa;
      put.light(cx + px * cb + pz0 * sb, cy + py, cz - px * sb + pz0 * cb, 0.15 + 0.4 * r, 0.55, v * (0.55 + 0.35 * st.pump));
    }
  }
  put.light(cx, cy, cz, 1.8, 1.1 + 0.5 * st.pump, v * 0.9);
}

/** A tall dark slab outlined in light (1 : 4 : 9), a band of light rising its face. */
function monolith(put, m, v, st, cnt) {
  const H = 13.5 * GROW.monolith;
  const W = 3 * GROW.monolith;
  const n = cnt(14, 7);
  const rise = (st.clock * 0.22 + hx(7, m.k, 2)) % 1;
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    const band = Math.max(0, 1 - Math.abs(f - rise) * 6);
    const lit = v * (0.38 + 0.6 * band * (0.6 + 0.4 * st.pump));
    put.light(m.x - W / 2, m.y + f * H, m.z, 1.5, 0.5 + 0.35 * band, lit);
    put.light(m.x + W / 2, m.y + f * H, m.z, 1.5, 0.5 + 0.35 * band, lit);
  }
  const k = cnt(6, 3);
  for (let i = 1; i < k; i++) {
    const x = m.x - W / 2 + (i / k) * W;
    put.light(x, m.y + H, m.z, 1.5, 0.5, v * 0.5);
    put.light(x, m.y + 0.2, m.z, 1.5, 0.5, v * 0.35);
  }
  put.light(m.x, m.y + rise * H, m.z, 1.2, 0.9 + 0.5 * st.pump, v * 0.5);
}

/** An outer solid and a smaller one turning against it, the beat breathing them. */
function polyhedra(put, m, v, st, cnt) {
  const per = cnt(3, 2);
  const a = SOLIDS[Math.floor(hx(7, m.k, 3) * 4) % 4];
  const b = SOLIDS[(Math.floor(hx(7, m.k, 3) * 4) + 1 + Math.floor(hx(7, m.k, 4) * 3)) % 4];
  const breathe = 1 + 0.14 * st.pump;
  const g = GROW.polyhedra;
  const cy = m.y + 11.5 * g;
  wire(put, a, m.x, cy, m.z, 6.4 * g * breathe, st.clock * 0.45, st.clock * 0.31, 0.2, 0.5, v * 0.85, per);
  wire(put, b, m.x, cy, m.z, 3.3 * g * breathe, -st.clock * 0.7, st.clock * 0.52 + 1, 0.75, 0.45, v * 0.85, per);
}

/** Three ribbon dancers: a bright head tracing a loop in the air with a ribbon of fading light behind it. */
function dancers(put, m, v, st, cnt) {
  const n = cnt(22, 10);
  const g = GROW.dancers;
  for (let d = 0; d < 3; d++) {
    const bx = m.x + (d - 1) * 8 * g;
    const ph = hx(7, m.k, 10 + d) * TAU;
    const A = (3.2 + 1.4 * st.pump) * g;
    for (let i = 0; i < n; i++) {
      const s = i / n;
      const u = st.clock * 1.25 - s * 1.7 + ph;
      put.light(bx + A * Math.sin(2 * u), m.y + (6.2 + 3.6 * Math.sin(3 * u + d) * (1 + 0.15 * st.pump)) * g,
        m.z + 2.2 * g * Math.cos(2 * u + ph), 0.1 + 0.4 * d + 0.5 * s, 0.7 * (1.1 - 0.6 * s), v * (1 - s) ** 1.1 * 0.9);
    }
    put.light(bx, m.y + 0.3, m.z, 1.4, 0.8, v * 0.35);
  }
}

/** A cabinet's outline lights: the corners and the middle of each side, as fractions of its width and height. */
const CAB = Object.freeze([0, 0, 1, 0, 0, 1, 1, 1, 0.5, 0, 0.5, 1, 0, 0.5, 1, 0.5]);

/** Two stacks of three cabinets, each woofer a ring that pumps with the bass. */
function speakers(put, m, v, st, cnt) {
  const w = 4.2 * GROW.speakers;
  const h = 3.4 * GROW.speakers;
  const ring = cnt(8, 6);
  for (let side = -1; side <= 1; side += 2) {
    const sx = m.x + side * 7 * GROW.speakers;
    for (let j = 0; j < 3; j++) {
      const y0 = m.y + j * h + 0.1 + 0.12 * st.pump * (j + 1);
      for (let c = 0; c < 16; c += 2) put.light(sx + (CAB[c] - 0.5) * w, y0 + CAB[c + 1] * h, m.z, 1.5, 0.42, v * 0.5);
      const R = (j === 0 ? 1.15 : 0.85) * GROW.speakers * (1 + 0.38 * st.pump);
      const cy = y0 + h * (j === 2 ? 0.45 : 0.5);
      for (let i = 0; i < ring; i++) {
        const th = (i / ring) * TAU;
        put.light(sx + R * Math.cos(th), cy + R * Math.sin(th), m.z + 0.05, 0.3 + 0.2 * j, 0.4, v * (0.5 + 0.45 * st.pump));
      }
      put.light(sx, cy, m.z + 0.05, 1.7, 0.7 + 0.8 * st.pump, v * (0.5 + 0.45 * st.pump));
    }
  }
}

const DRAWS = { gyroscope, monolith, polyhedra, dancers, speakers };

/** The group's drawing for one mount: its clock runs at the motion level (Calm half, Still stopped). */
export const createArt = () => {
  const st = {
    clock: 0, level: 1, pump: 0, kick: 0, qs: 1,
  };
  return {
    kinds: KINDS,
    build() { return null; },
    update(frame, out) {
      st.level = clamp01(frame.u?.light ?? 1);
      st.clock += Math.min(0.1, frame.dt ?? 0) * st.level;
      st.qs = out.qs;
      // the pump is the beat EVENTS' kick (none in silence, pause or mute) and the live bass
      const dt = Math.min(0.1, frame.dt ?? 0);
      const ev = frame.events;
      st.kick *= Math.exp(-dt * KICK_RATE);
      if (ev) for (let i = 0; i < ev.length; i++) if (ev[i].type === 'beat') st.kick = 1;
      st.pump = st.level * clamp01(0.6 * st.kick + 0.4 * clamp01(frame.u?.bass ?? 0));
      for (let i = 0; i < KINDS.length; i++) {
        const k = KINDS[i];
        const m = out.moment(k);
        const v = out.vis(k);
        if (!m.on || v < 0.01) continue;
        out.size(k);
        DRAWS[k](out.put, m, v, st, out.cnt);
      }
      out.size(null);
    },
  };
};
