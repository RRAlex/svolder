/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// How the three great things on top of the scene are built (../layers/arc.js calls it, ./arc-pieces.js draws the pieces): the arches of the bass, the columns of the snare and
// the stones of the bar. Each has several builds, made of what the place is made of or of light that has a body; the place says which three (`BUILDS`), the music which of
// them comes first (../layers/arc.js).
//
//   BUILDS                 per place: what its arches, its columns and its stones are, three builds each
//   buildsOf(place, room)  the entry of a place, or the one for its kind
//   ARCHES, ROWS, MOONS    their sizes, metres
//   createBuild({ put, thread, lamp, foot, PIECE, KIND })   the layer hands in its pen: `put(piece)`, `thread(n, core, point, mode)`, `lamp(x, y, z, reach, colour, k)`,
//                          `foot(x, y, z, wide)` where something stands on the ground
//     `reset(seed)`                    another visit: other proportions, nothing kept
//     `arches(o)`, `rows(o)`, `moons(o)`   a frame of each. `o` holds `build` (an entry's word), `lie` (../layers/arc.js `survey`), `cam`, `come` (0 to 1: how far it has come),
//                                      `t` (seconds), `colours` (the scene's three), `calm`, and what it plays:
//        arches: `shape` (0 round, 1 pointed, 2 a horseshoe), `bass(delay)` the bass so many seconds ago, 0 to 1; `swing` the same as a spring that overshoots
//        rows:   `sides` of a drum of stone or crystal, `hit` `{ n, since, k }`, `both` 1 when both sides play at once, `joined` for a bow of light over each pair,
//                `crystals` whether they may hang crystals over metal
//        moons:  `hit`, `middle` `{ x, y, z, size, far }`, `many`, `first` (1 in the bar they come in)
//
// An arch stands at its own place of the way and stays there, so the flight goes through one after the other. The bass runs through it: up from its feet to its crown and on to the
// next one, a little later each time. It lifts the stones off each other, and the light that is inside comes out between them.

import { clamp, ease, lerp, mod, smooth } from '../num.js';

export const ARCHES = Object.freeze({ gap: 30, roomGap: 22, many: 5, wide: 16.5, more: 4, rise: 2.5, sunk: 4, clear: 5.5 });
export const ROWS = Object.freeze({ gap: 11, roomGap: 8, many: 9, roomMany: 7, wide: 11.5, airyWide: 16, tall: 10 });
export const MOONS = Object.freeze({ least: 3.6, most: 17, share: 0.101, clear: 1.75, wake: 7 });

const TAU = Math.PI * 2;
const { abs, cos, exp, floor, hypot, max, min, sin, sqrt } = Math;
const own = (a, b = 0, c = 0) => { const v = sin(a * 12.9898 + b * 78.233 + c * 37.719) * 43758.5453; return v - floor(v); };
/** From 0 to 1 with a small swing over it. */
const spring = (x) => (x <= 0 ? 0 : x >= 1.6 ? 1 : 1 - exp(-4.2 * x) * cos(5.2 * x));
/** A blow and what follows, `t` beats after it: up at once, down with weight, a small bounce. */
export const blow = (t) => {
  if (t <= 0 || t > 2.4) return 0;
  const up = min(t / 0.09, 1);
  const fall = 1 - smooth((t - 0.16) / 0.5);
  const bounce = t > 0.66 ? 0.16 * max(sin((t - 0.66) * 9), 0) * exp(-(t - 0.66) * 3.4) : 0;
  return ease(up) * fall + bounce;
};

const of = (arches, rows, moons) => Object.freeze({ arches, rows, moons });
/** What each place builds. Arches: stone, metal, book, crystal, gas, water, swarm. Columns: a build and what it is made of. Stones: rock, crystal, metal. */
export const BUILDS = Object.freeze({
  ground: of(['stone', 'gas', 'swarm'], ['cluster-stone', 'rib-stone', 'stack-stone'], ['rock', 'crystal', 'metal']),
  garden: of(['water', 'stone', 'swarm'], ['rib-crystal', 'stack-stone', 'fork-stone'], ['crystal', 'rock', 'metal']),
  waves: of(['water', 'gas', 'crystal'], ['rib-stone', 'cluster-crystal', 'fork-metal'], ['crystal', 'rock', 'metal']),
  arches: of(['gas', 'stone', 'water'], ['fork-stone', 'stack-stone', 'cluster-crystal'], ['rock', 'metal', 'crystal']),
  stairs: of(['stone', 'gas', 'water'], ['stack-stone', 'fork-metal', 'rib-stone'], ['metal', 'rock', 'crystal']),
  pipes: of(['stone', 'swarm', 'gas'], ['cluster-stone', 'fork-metal', 'stack-stone'], ['rock', 'metal', 'crystal']),
  grooves: of(['metal', 'gas', 'swarm'], ['stack-metal', 'fork-metal', 'rib-metal'], ['metal', 'crystal', 'rock']),
  mirror: of(['gas', 'crystal', 'metal'], ['fork-metal', 'stack-metal', 'cluster-crystal'], ['metal', 'crystal', 'rock']),
  grid: of(['gas', 'metal', 'swarm'], ['stack-metal', 'fork-metal', 'rib-metal'], ['metal', 'crystal', 'rock']),
  data: of(['swarm', 'metal', 'gas'], ['fork-metal', 'stack-metal', 'cluster-crystal'], ['metal', 'rock', 'crystal']),
  underwater: of(['crystal', 'water', 'gas'], ['cluster-crystal', 'rib-stone', 'stack-stone'], ['crystal', 'rock', 'metal']),
  sea2: of(['stone', 'crystal', 'swarm'], ['cluster-crystal', 'rib-stone', 'stack-stone'], ['rock', 'crystal', 'metal']),
  cave: of(['crystal', 'stone', 'gas'], ['cluster-crystal', 'rib-crystal', 'cluster-stone'], ['crystal', 'rock', 'metal']),
  library: of(['book', 'gas', 'swarm'], ['stack-book', 'fork-metal', 'cluster-crystal'], ['crystal', 'metal', 'rock']),
  machine: of(['metal', 'gas', 'swarm'], ['stack-metal', 'rib-metal', 'fork-metal'], ['metal', 'rock', 'crystal']),
  instrument: of(['metal', 'swarm', 'gas'], ['rib-metal', 'fork-metal', 'stack-metal'], ['metal', 'crystal', 'rock']),
  tunnel: of(['metal', 'gas', 'crystal'], ['rib-metal', 'cluster-crystal', 'stack-metal'], ['metal', 'crystal', 'rock']),
  space: of(['swarm', 'stone', 'gas'], ['cluster-stone', 'fork-metal', 'cluster-crystal'], ['rock', 'crystal', 'metal']),
  sky: of(['crystal', 'swarm', 'gas'], ['cluster-crystal', 'fork-metal', 'rib-crystal'], ['crystal', 'metal', 'rock']),
  clouds: of(['stone', 'gas', 'crystal'], ['fork-stone', 'cluster-crystal', 'stack-stone'], ['crystal', 'rock', 'metal']),
  whirl: of(['water', 'stone', 'swarm'], ['cluster-stone', 'rib-stone', 'fork-metal'], ['rock', 'crystal', 'metal']),
});
export const buildsOf = (place, room) => BUILDS[place] ?? (room ? BUILDS.tunnel : BUILDS.ground);

/** The blocks an arch is laid of, by what they are: how long, how thick and how deep (half), metres. */
const BLOCKS = Object.freeze({
  stone: { len: [2, 4.1], thick: [1.15, 1.75], deep: [1.5, 2.3], bevel: 0.22, chip: 0.34, loose: 0.1 },
  metal: { len: [3, 3.8], thick: [0.72, 0.8], deep: [1.15, 1.25], bevel: 0.13, chip: 0, loose: 0 },
  book: { len: [0.9, 2], thick: [1.15, 1.75], deep: [0.85, 1.15], bevel: 0.09, chip: 0, loose: 0.07 },
});

export function createBuild({ put, thread, lamp, foot: stood, PIECE, KIND }) {
  const piece = { ...PIECE };
  const s = { seed: 0, vaults: new Map(), size: 0.5 };
  const reset = (seed) => { s.seed = seed; s.vaults.clear(); };

  // ------------------------------------------------------------------ turning a piece
  /** The piece's own x, y and z laid along three directions at right angles. */
  function along(ax, ay, az, bx, by, bz, cx, cy, cz) {
    const tr = ax + by + cz;
    if (tr > 0) { const k = 0.5 / sqrt(tr + 1); piece.qw = 0.25 / k; piece.qx = (bz - cy) * k; piece.qy = (cx - az) * k; piece.qz = (ay - bx) * k; }
    else if (ax > by && ax > cz) { const k = 2 * sqrt(max(1 + ax - by - cz, 1e-9)); piece.qw = (bz - cy) / k; piece.qx = 0.25 * k; piece.qy = (bx + ay) / k; piece.qz = (cx + az) / k; }
    else if (by > cz) { const k = 2 * sqrt(max(1 + by - ax - cz, 1e-9)); piece.qw = (cx - az) / k; piece.qx = (bx + ay) / k; piece.qy = 0.25 * k; piece.qz = (cy + bz) / k; }
    else { const k = 2 * sqrt(max(1 + cz - ax - by, 1e-9)); piece.qw = (ay - bx) / k; piece.qx = (cx + az) / k; piece.qy = (cy + bz) / k; piece.qz = 0.25 * k; }
  }
  /** Turned on by `a` round its own axis (`x`, `y`, `z`, a unit). */
  function turn(x, y, z, a) {
    const k = sin(a / 2);
    const [bx, by, bz, bw] = [x * k, y * k, z * k, cos(a / 2)];
    const { qx, qy, qz, qw } = piece;
    piece.qx = qw * bx + qx * bw + qy * bz - qz * by;
    piece.qy = qw * by - qx * bz + qy * bw + qz * bx;
    piece.qz = qw * bz + qx * by - qy * bx + qz * bw;
    piece.qw = qw * bw - qx * bx - qy * by - qz * bz;
  }
  /** Its long axis along `(x, y, z)`, turned about it by `a`. */
  function stand(x, y, z, a) {
    const l = hypot(x, y, z) || 1;
    [x, y, z] = [x / l, y / l, z / l];
    // (the shortest way from upright)
    const w = 1 + y;
    if (w < 1e-4) { piece.qx = 1; piece.qy = 0; piece.qz = 0; piece.qw = 0; } else { const k = 1 / sqrt(2 * w); piece.qx = z * k; piece.qy = 0; piece.qz = -x * k; piece.qw = w * k; }
    turn(0, 1, 0, a);
  }
  const fresh = (no, kind) => { Object.assign(piece, PIECE); piece.own = no; piece.kind = kind; };
  const paint = (c, d, k) => { piece.r = lerp(c.r, d.r, k); piece.g = lerp(c.g, d.g, k); piece.b = lerp(c.b, d.b, k); };

  // ------------------------------------------------------------------ the arches
  /** The line an arch of the `shape` (round, pointed, or a horseshoe) follows, foot to foot: places across (`u`) and up (`v`), and how far along each is. A ring is a line that comes back to its foot. */
  function lineOf(lie, z, no, shape) {
    const pts = [];
    const own1 = own(no, s.seed, 1);
    let ring = false;
    if (lie.room) {
      const [a, b] = [lie.a * 0.93 * lie.free, lie.b * lie.free];
      const y = lie.y(z);
      const foot = lie.ground(lie.x(z), z) - 0.6;
      const top = b * (shape === 1 ? 1.42 : 1.18) + own1 * 0.5;
      pts.push([-a, foot]);
      for (let i = 0; i <= 40; i++) { const w = Math.PI * (1 - i / 40); const k = shape === 1 ? 1 - 0.12 * sin(w) ** 6 : 1; pts.push([cos(w) * a * k, y - b * 0.12 + sin(w) ** (shape === 1 ? 0.92 : 0.8) * top]); }
      pts.push([a, foot]);
    } else if (lie.airy) {
      ring = true;
      const r = ARCHES.wide + (own1 - 0.35) * ARCHES.more;
      const y = lie.base(z);
      for (let i = 0; i <= 64; i++) { const w = -Math.PI / 2 - (i / 64) * TAU; pts.push([cos(w) * r, y + sin(w) * r * 0.94]); }
    } else {
      const r = ARCHES.wide + own1 * ARCHES.more;
      const [gl, gr] = [-r, r].map((u) => lie.ground(lie.x(z) + u, z));
      const y = max(min(gl, gr), lie.base(z)) + ARCHES.rise;
      if (shape === 2) {
        // drawn in at its feet
        for (let i = 0; i <= 48; i++) { const w = Math.PI * (1.17 - (1.34 * i) / 48); pts.push([cos(w) * r, y + r * 0.42 + sin(w) * r * 0.94]); }
        pts.unshift([pts[0][0] + 0.6, min(gl, y) - ARCHES.sunk]);
        pts.push([pts[pts.length - 1][0] - 0.6, min(gr, y) - ARCHES.sunk]);
      } else {
        pts.push([-r, min(gl, y) - ARCHES.sunk]);
        const rho = shape === 1 ? r * 1.45 : r;
        const w1 = shape === 1 ? Math.acos((rho - r) / rho) : Math.PI / 2;
        for (let i = 0; i <= 24; i++) { const w = Math.PI - (w1 * i) / 24; pts.push([cos(w) * rho + (rho - r), y + sin(w) * rho]); }
        for (let i = 24 - 1; i >= 0; i--) { const w = (w1 * i) / 24; pts.push([cos(w) * rho - (rho - r), y + sin(w) * rho]); }
        pts.push([r, min(gr, y) - ARCHES.sunk]);
      }
    }
    const len = [0];
    for (let i = 1; i < pts.length; i++) len.push(len[i - 1] + hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    return { pts, len, whole: len[len.length - 1], ring };
  }
  const spot = { u: 0, v: 0, du: 0, dv: 1 };
  /** The place `at` metres along the line, and the way it goes there. */
  function onLine(line, at) {
    const { pts, len, whole } = line;
    at = clamp(at, 0, whole);
    let i = min(1 + floor((at / whole) * (pts.length - 2)), pts.length - 1);
    while (i < pts.length - 1 && len[i] < at) i++;
    while (i > 1 && len[i - 1] > at) i--;
    const [p, q] = [pts[i - 1], pts[i]];
    const l = max(len[i] - len[i - 1], 1e-6);
    const k = (at - len[i - 1]) / l;
    spot.u = lerp(p[0], q[0], k);
    spot.v = lerp(p[1], q[1], k);
    spot.du = (q[0] - p[0]) / l;
    spot.dv = (q[1] - p[1]) / l;
    return spot;
  }
  /** The arch at the place `no` of the way: its line and what it is laid of, worked out once. */
  function vaultOf(no, build, lie, gap, bent) {
    const key = no * 8 + (build === 'stone' ? 0 : build === 'metal' ? 1 : build === 'book' ? 2 : build === 'crystal' ? 3 : 4);
    let v = s.vaults.get(key);
    if (v) return v;
    if (s.vaults.size > 24) s.vaults.delete(s.vaults.keys().next().value);
    const z = (no + 0.5) * gap;
    const slope = (lie.x(z - 2) - lie.x(z + 2)) / 4;
    const l = hypot(1, slope);
    const line = lineOf(lie, z, no, bent);
    v = { no, z, x: lie.x(z), ax: 1 / l, az: slope / l, line, blocks: [], spikes: [] };
    const shape = BLOCKS[build];
    if (shape) {
      // laid from both feet to a key stone, no two alike
      const k = lie.room ? 0.62 : 1;
      const lens = [];
      const half = line.ring ? line.whole / 2 : line.whole / 2 - shape.len[1] * 0.6 * k;
      let sum = 0;
      for (let i = 0; sum < half; i++) { const w = lerp(shape.len[0], shape.len[1], own(no * 31 + i, s.seed, 2)) * k; lens.push(w); sum += w; }
      const fit = half / sum;
      const lay = (at, w, side, i, key0) => {
        const [q1, q2, q3] = [own(no * 17 + i, side, 3), own(no * 13 + i, side, 4), own(no * 7 + i, side, 5)];
        v.blocks.push({ at, half: w / 2, own: q1, thick: lerp(...shape.thick, q2) * k * (key0 ? 1.3 : 1), deep: lerp(...shape.deep, q3) * k * (key0 ? 1.18 : 1), key: key0, loose: !key0 && i > 2 && q3 < shape.loose ? 1 : 0, tilt: (q2 - 0.5) * 0.12 });
      };
      for (const side of [0, 1]) { let at = 0; lens.forEach((w0, i) => { const w = w0 * fit; lay(side ? line.whole - at - w / 2 : at + w / 2, w, side, i, false); at += w; }); }
      if (!line.ring) lay(line.whole / 2, shape.len[1] * 1.2 * k, 2, 0, true);
    } else if (build === 'crystal') {
      const step = max(lie.room ? 2.1 : 3.1, line.whole / 18); // (few and large: each may be looked at)
      const more = step / (lie.room ? 1.15 : 1.75); // (a longer line has larger ones, not more)
      for (let i = 0; i * step < line.whole; i++) {
        const [q1, q2, q3] = [own(no * 17 + i, 1, 3), own(no * 13 + i, 2, 4), own(no * 7 + i, 3, 5)];
        const great = i % 4 === 1 ? 1 : 0;
        v.spikes.push({ at: (i + q1 * 0.8) * step, own: q1, out: q2 < 0.36 && !great ? -0.55 : 1, lean: (q2 - 0.5) * 1.15, deep: (q3 - 0.5) * 1.3, high: (great ? 2.7 + q2 * 1.7 : 0.9 + q3 * 1.3) * (lie.room ? 0.52 : 1) * sqrt(more), wide: (great ? 0.62 : 0.34 + q1 * 0.2) * (lie.room ? 0.6 : 1) * more });
      }
    }
    s.vaults.set(key, v);
    return v;
  }

  function arches(o) {
    const { build, shape: bent, lie, cam, come, t, colours, bass, swing, calm } = o;
    const { many } = ARCHES;
    const gap = lie.room ? ARCHES.roomGap : ARCHES.gap;
    const [c, d] = colours;
    const first = floor((cam.z + 3) / gap - 0.5);
    const line0 = build === 'gas' || build === 'water' || build === 'swarm';
    for (let i = 0; i < many; i++) {
      const no = first - i;
      const v = vaultOf(no, build, lie, gap, bent);
      const { line, ax, az } = v;
      const { whole } = line;
      const off = cam.z - v.z;
      // it builds itself far off, from its feet up, and all of them when they first come
      const grown = min(clamp((many * gap - gap * 0.4 - off) / (gap * 0.9)), clamp(come * 1.25 - i * 0.05));
      if (grown <= 0.01) continue;
      const late = i * 0.085;
      const mixed = i / (many - 1);
      const near = abs(off) < 9 ? 1 : 0;
      /** The bass at the share `up` of the way from a foot to the crown. */
      const at = (up) => bass(late + up * 0.24);
      const place = (u, y, dz, to) => { to.x = v.x + ax * u + az * dz * -1; to.y = y; to.z = v.z + az * u + ax * dz; };
      /** Out of the flight's way as it goes through. */
      const clear = (p, room) => {
        if (!near) return;
        const [dx, dy, dz] = [p.x - cam.x, p.y - cam.y, p.z - cam.z];
        const l = hypot(dx, dy, dz) || 1;
        if (l < room) { const k = (room - l) / (hypot(dx, dy) || 1); p.x += dx * k; p.y += dy * k; }
      };
      for (const b of v.blocks) {
        const up = 1 - abs((2 * b.at) / whole - 1);
        const g = smooth(grown * 1.8 - up * 0.8);
        if (g <= 0.02) continue;
        const p = onLine(line, b.at);
        const [nu, nv] = [-p.dv, p.du]; // out of the arch
        const k = at(up);
        const ring = swing * cos(up * Math.PI * 2.5 + i * 0.9) * 0.55;
        fresh(b.own, build === 'metal' ? KIND.metal : build === 'book' ? KIND.book : KIND.stone);
        const loose = b.loose ? 1.5 + b.own * 6 + sin(t * 0.7 + b.own * 40) * 0.25 : 0;
        const lift = (k * (0.35 + b.own * 0.95) + ring * up + loose * 0.7) * (lie.room ? 0.5 : 1) + (1 - g) * (6 + b.own * 7);
        const slide = (b.own - 0.5) * k * 0.5 + (b.loose ? b.own * 8 - 0.4 : 0);
        place(p.u + nu * lift, p.v + nv * lift - (1 - g) * 9, slide, piece);
        clear(piece, ARCHES.clear);
        // its own x out of the arch, y along it, z along the flight
        along(ax * nu, nv, az * nu, ax * p.du, p.dv, az * p.du, -az, 0, ax);
        turn(1, 0, 0, b.tilt + (b.own - 0.5) * k * 0.55 + loose * 0.25 * sin(t * 0.31 + b.own * 9) + (1 - g) * (b.own - 0.5) * 5);
        turn(0, 1, 0, (b.own - 0.5) * k * 0.3 + (1 - g) * (b.own - 0.5) * 3);
        piece.hx = b.thick;
        piece.hy = max(b.half - 0.03, 0.1);
        piece.hz = b.deep;
        const shape = BLOCKS[build];
        piece.bevel = shape.bevel * (lie.room ? 0.7 : 1);
        piece.chip = shape.chip * (lie.room ? 0.6 : 1);
        // (an inner edge is shorter than an outer one)
        piece.wedge = build === 'book' ? 0 : clamp(b.thick / (lie.room ? lie.b : 17), 0, 0.2) * smooth(up * 4);
        paint(c, d, clamp(mixed * 0.5 + up * 0.6));
        const open = 0.06 + k * 1.15;
        piece.down = open * come;
        piece.up = open * come;
        piece.seam = (build === 'stone' ? smooth((k - 0.35) * 1.6) * (b.own > 0.6 ? 1 : 0.12) : (build === 'book' ? 0.35 : 0.08) + k * 0.9) * come;
        piece.dark = up < 0.12 ? 0.35 : 1;
        put(piece);
      }
      for (const b of v.spikes) {
        const up = 1 - abs((2 * b.at) / whole - 1);
        const g = spring(clamp(grown * 1.8 - up * 0.8) * 1.6);
        if (g <= 0.02 || b.at > whole) continue;
        const p = onLine(line, b.at);
        const k = at(up);
        const [nu, nv] = [-p.dv * b.out + p.du * b.lean, p.du * b.out + p.dv * b.lean];
        const inn = b.out < 0 ? 0.6 : 1;
        const high = b.high * inn * g * (0.72 + k * 0.85 + swing * 0.18);
        const l = hypot(nu, nv, b.deep);
        fresh(b.own, KIND.crystal);
        const reach = high * 0.86;
        place(p.u + (nu / l) * reach, p.v + (nv / l) * reach, (b.deep / l) * reach, piece);
        clear(piece, ARCHES.clear);
        stand((ax * nu - az * b.deep) / l, nv / l, (az * nu + ax * b.deep) / l, b.own * 9);
        piece.hx = piece.hz = b.wide * (0.9 + k * 0.2);
        piece.hy = high;
        piece.sides = 6;
        piece.tip = 0.22 + b.own * 0.2;
        piece.narrow = 0.16;
        piece.bevel = 0.05;
        paint(c, d, clamp(mixed * 0.5 + b.own * 0.7));
        piece.heart = (0.1 + k * 1.15) * come;
        piece.down = (0.2 + k * 1.2) * come;
        put(piece);
      }
      // the light inside it, or the arch that is all light
      const step = whole / 47;
      const wind = line.ring ? (floor((whole * 0.23) / TAU + 0.5) * TAU) / whole : lie.room ? 0.42 : 0.23; // (round a ring it meets itself)
      const strands = line0 ? (build === 'gas' ? (i < 2 ? 3 : 2) : 2) : 1;
      const wide = line0 ? (build === 'swarm' ? (lie.room ? 1.3 : 2.9) : build === 'water' ? 0.95 : 0.62) * (lie.room && build !== 'swarm' ? 0.42 : 1) * lie.bold : lie.room ? 0.22 * lie.bold : 0.42;
      for (let q = 0; q < strands; q++) {
        const c1 = q % 2 ? d : c;
        const c2 = q % 2 ? c : d;
        thread(47, 0.5, (share, w) => {
          const along0 = share * whole;
          const p = onLine(line, along0);
          const up = 1 - abs(2 * share - 1);
          const k = at(up);
          const g = smooth((grown * 1.8 - up * 0.8) * 3);
          // strands wind round each other, and the bass runs up them as a swelling
          let [out, dz] = [0, 0];
          if (build === 'gas') { const a = along0 * wind + (q / strands) * TAU + t * 0.5; const r = (lie.room ? 0.42 * lie.bold : 1.15) * (1 + k * 0.55); out = cos(a) * r; dz = sin(a) * r; }
          if (build === 'water') { out = (q ? 1.5 : 0) + sin(along0 * 0.31 - t * 2.1 + q * 2) * 0.3 + swing * up * 0.8; dz = (q ? 1.6 : -0.9) * (lie.room ? 0.4 : 1); }
          if (build === 'swarm') { out = (q ? 1.1 : -0.4) + sin(along0 * 0.2 + t * 0.6 + q * 3) * 0.6; dz = q ? 1.4 : -1.2; }
          if (build === 'gas' || build === 'water') out += swing * cos(up * 7.8 + i) * 0.7 * up;
          place(p.u - p.dv * out, p.v + p.du * out, dz, spotAt);
          clear(spotAt, 3.4);
          w[0] = spotAt.x; w[1] = spotAt.y; w[2] = spotAt.z;
          w[3] = wide * (1 + k * (build === 'water' ? 0.85 : 0.35)) * g;
          const m = clamp(mixed * 0.4 + up * 0.5);
          w[4] = lerp(c1.r, c2.r, m); w[5] = lerp(c1.g, c2.g, m); w[6] = lerp(c1.b, c2.b, m);
          w[7] = (0.1 + k * 1.25) * come * g;
        }, build === 'water' ? 3 : build === 'swarm' ? 4 : 2, step);
      }
      if (line0 && build !== 'swarm' && i < 5) {
        // what holds a tube: dark clasps; what falls off a jet: drops
        const n = build === 'gas' ? (lie.room ? 7 : 9) : 10;
        for (let j = 0; j < n; j++) {
          const q1 = own(no * 5 + j, i, 6);
          if (build === 'gas') {
            const share = line.ring ? j / n : (j + 0.5) / n;
            const p = onLine(line, share * whole);
            const up = 1 - abs(2 * share - 1);
            const g = smooth(grown * 1.8 - up * 0.8);
            if (g < 0.05) continue;
            const k = at(up);
            fresh(q1, KIND.metal);
            const out = swing * cos(up * 7.8 + i) * 0.7 * up;
            place(p.u - p.dv * out, p.v + p.du * out, 0, piece);
            clear(piece, 4.4);
            stand(ax * p.du, p.dv, az * p.du, share * 20);
            const r = (lie.room ? 0.78 * lie.bold : 2.1) * (1 + k * 0.28) * g;
            piece.hx = piece.hz = r;
            piece.hy = lie.room ? 0.16 : 0.3;
            piece.sides = 8;
            piece.bevel = 0.1;
            paint(c, d, q1);
            piece.down = piece.up = (0.12 + k * 1.3) * come;
            piece.seam = 0.2 + k;
            put(piece);
          } else {
            const life = mod(t * (0.35 + q1 * 0.3) + q1 * 7, 1);
            const share = 0.12 + 0.76 * own(no * 3 + j, floor(t * (0.35 + q1 * 0.3) + q1 * 7), 7);
            const p = onLine(line, share * whole);
            fresh(q1, KIND.drop);
            const fall = life * life * 13;
            place(p.u + (q1 - 0.5) * 2.4, p.v - fall - 0.8, (own(j, no, 8) - 0.5) * 3, piece);
            const r = (0.1 + q1 * 0.2) * (lie.room ? 0.55 : 1) * smooth(life * 8) * grown;
            if (r < 0.02) continue;
            piece.hx = piece.hz = r;
            piece.hy = r * (1 + life * 1.3);
            paint(c, d, q1);
            piece.heart = 0.15 + at(0.5) * 0.9;
            put(piece);
          }
        }
      }
      if (i < 3 && !lie.airy && grown > 0.3) for (const u of [line.pts[0][0], line.pts[line.pts.length - 1][0]]) { const [x, z] = [v.x + ax * u, v.z + az * u]; stood(x, lie.ground(x, z), z, lie.room ? 1.5 : 3.2); }
      // what it throws on the ground under it
      const p0 = bass(late + 0.05);
      if (i < 3 && !lie.airy) {
        const y = lie.ground(v.x, v.z);
        const cc = i % 2 ? d : c;
        lamp(v.x, y + (lie.room ? 2.4 : 4.5), v.z, lie.room ? 6 : 13, cc, p0 * (1.25 - i * 0.25) * come * grown * calm);
      }
    }
  }
  const spotAt = { x: 0, y: 0, z: 0 };

  // ------------------------------------------------------------------ the columns
  /** A column of metal from its base to its head: how high each part is (shares of the whole) and how wide. */
  const TURNED = [[0.08, 1.4], [0.3, 0.82], [0.045, 1.2], [0.26, 0.74], [0.045, 1.08], [0.19, 0.66], [0.08, 1.02]];
  function rows(o) {
    const { build, sides: drum, lie, cam, come, t, colours, hit, both, joined, calm } = o;
    const [c, d, e] = colours;
    const [form, matter] = build.split('-');
    const kind = KIND[matter];
    const gap = lie.room ? ROWS.roomGap : ROWS.gap;
    const many = lie.room ? ROWS.roomMany : ROWS.many;
    const first = floor((cam.z - (lie.room ? 5 : 3)) / gap);
    const tall = lie.room ? min(ROWS.tall, lie.b * 1.25) : ROWS.tall;
    const wide = lie.room ? min(lie.a * 0.82 * lie.free, 11.5) : lie.airy ? ROWS.airyWide : ROWS.wide;
    const size = lie.room ? 0.62 : 1;
    for (let i = 0; i < many; i++) {
      const no = first - i;
      const z = no * gap;
      const cx = lie.x(z);
      const slope = (lie.x(z - 2) - lie.x(z + 2)) / 4;
      const off = cam.z - z;
      const seen = clamp((many * gap - off) / (gap * 1.1));
      const tops = [];
      const inside = (x) => clamp(x, cx - lie.a * 0.93, cx + lie.a * 0.93);
      for (const side of [-1, 1]) {
        const o1 = own(no, side, s.seed % 7);
        const o2 = own(no, side * 3, 2);
        const up = spring((come * 1.7 - i * 0.07) * 1.6) * smooth(seen * 1.4);
        if (up <= 0.01) continue;
        const px = cx + side * (wide + o1 * (lie.room ? 0.5 : 2.4));
        const foot = lie.ground(px, z) - (lie.room ? 0.5 : 2.2);
        const high = tall * (0.78 + o2 * 0.5) * up;
        // the light goes down the row pair by pair, from side to side with each hit
        const mine = both || mod(hit.n, 2) === (side > 0 ? 1 : 0);
        const since = hit.since - i * 0.055;
        const power = (mine ? 1 : 0.25) * min(hit.k, 1.35);
        const [c1, c2] = mine ? [c, e] : [d, c];
        const l = hypot(1, slope);
        const [fx, fz] = [-side / l, (-side * slope) / l]; // toward the way
        const glow = (x) => (0.05 + (since - x > 0 ? exp(-(since - x) * 2.3) : 0) * power * 1.1) * come;
        const pop = (x) => blow(since - x) * power * calm;
        let last = 0;
        if (form === 'fork') {
          // two tall blades with a slit between them: the blow drives them apart, they ring, and the light stands in the slit
          const p = pop(0);
          const ring = since > 0 ? sin(since * 19) * exp(-since * 2.6) * power * calm * 0.035 : 0;
          const top = high * 1.25;
          const gap = (0.3 + p * 0.55) * size;
          for (const s2 of [-1, 1]) {
            const q = own(no * 9 + s2, side, 9);
            const h = top * (s2 < 0 ? 1 : 0.8 + q * 0.1);
            const lean = s2 * (0.012 + p * 0.05 + ring);
            const thick = 0.27 * size;
            fresh(q, kind);
            const out = s2 * (gap + thick) + lean * h * 0.5;
            piece.x = px + fx * out; piece.z = z + fz * out; piece.y = foot + h / 2 + p * 0.25 * size;
            const l2 = hypot(lean, 1);
            along(fx / l2, -lean / l2, fz / l2, (fx * lean) / l2, 1 / l2, (fz * lean) / l2, -fz, 0, fx); // (its thin side to the eye, the slit open to it)
            piece.hx = thick; piece.hz = (matter === 'stone' ? 1.05 : 0.9) * size; piece.hy = h / 2;
            piece.sides = 4; piece.bevel = (matter === 'stone' ? 0.12 : 0.07) * size;
            piece.narrow = 0.3; piece.slant = 0.16; piece.chip = matter === 'stone' ? 0.16 * size : 0;
            paint(c1, c2, 0.2);
            piece.seam = glow(0) * (matter === 'stone' ? 0.7 : 1); piece.up = glow(0.1) * 0.8; piece.down = glow(0) * 0.6; piece.dark = 0.3;
            put(piece);
          }
          // what hangs in the slit is thrown up it
          for (let j = 0; j < (i < 5 ? 3 : 1); j++) {
            const q = own(no * 5 + j, side, 12);
            const up2 = pop(j * 0.09);
            // (over metal blades fly crystals where the visit's crystals are the song's, else chips of stone)
            fresh(q, kind === KIND.metal ? (o.crystals ? KIND.crystal : KIND.stone) : kind);
            piece.x = px; piece.z = z;
            piece.y = foot + top * (0.3 + j * 0.2) + sin(t * 1.1 + q * 9) * 0.16 * size + up2 * (1.3 + j * 0.7) * size;
            const r = (0.17 + q * 0.09) * size * (1 + up2 * 0.5);
            stand(sin(q * 20) * 0.4, 1, cos(q * 20) * 0.4, t * 0.8 + q * 9 + up2 * 3);
            piece.hx = piece.hz = r; piece.hy = r * 1.5; piece.sides = 6; piece.bevel = 0.03; piece.tip = 0.35; piece.foot = 0.35;
            paint(c1, c2, 0.5 + q * 0.5);
            piece.heart = 0.35 * come + glow(j * 0.09) * 1.2; piece.seam = glow(j * 0.09);
            put(piece);
          }
          if (i < 4) {
            thread(12, 0.5, (share, w) => {
              const k = glow(share * 0.16);
              w[0] = px; w[1] = foot + 1.4 * size + share * top * 0.68; w[2] = z;
              w[3] = (0.07 + k * 0.2) * size * (1 - share * 0.45); w[4] = c1.r; w[5] = c1.g; w[6] = c1.b; w[7] = (0.12 + k * 1.15) * come * smooth((1 - share) * 5) * smooth(share * 6 + 0.2);
            }, 2, (top * 0.68) / 12);
          }
          tops.push([px, foot + top * 0.92, z]);
        } else if (form === 'stack') {
          // drums that lie on each other: the blow throws them up one after another, the light is between them
          const lathe = matter === 'metal';
          const n = lathe ? TURNED.length : matter === 'book' ? 9 : 5;
          const sides = matter === 'book' ? 4 : lathe ? 8 : drum;
          let y = foot;
          for (let j = 0; j < n; j++) {
            const q = own(no * 9 + j, side, 9);
            const v = j / (n - 1);
            const h = lathe ? high * TURNED[j][0] : (high / n) * (0.75 + q * 0.5);
            const p = pop(j * 0.045);
            y += j ? p * 0.85 * size * (1.1 - v * 0.35) : 0;
            fresh(q, kind);
            const w = (lathe ? TURNED[j][1] : 1.15 - v * 0.22 + (q - 0.5) * 0.3) * size;
            const shift = matter === 'book' ? (q - 0.5) * 0.5 : lathe ? 0 : (q - 0.5) * 0.24;
            piece.x = px + shift + fx * p * 0.25 * v; piece.y = y + h / 2; piece.z = z + (o1 - 0.5) * shift;
            along(fz, 0, -fx, 0, 1, 0, fx, 0, fz);
            // (a turned column turns every other part a step on, a stack each drum its own way)
            turn(0, 1, 0, lathe ? (p * (j % 2 ? 1 : -1) * Math.PI) / 4 : (q - 0.5) * (matter === 'book' ? 0.7 : 0.5) + p * (j % 2 ? 0.7 : -0.7));
            if (!lathe) turn(1, 0, 0, p * (q - 0.5) * 0.35);
            piece.hx = matter === 'book' ? w * 1.25 : w; piece.hz = matter === 'book' ? w * 0.95 : w; piece.hy = h / 2 - 0.02;
            piece.sides = sides;
            piece.bevel = (matter === 'stone' ? 0.17 : 0.1) * size;
            piece.chip = matter === 'stone' ? 0.24 * size : 0;
            if (j === n - 1 && matter === 'stone') piece.slant = 0.55;
            paint(c1, c2, v * 0.8);
            const g = glow(j * 0.045);
            piece.down = j ? g : 0; piece.up = j < n - 1 ? g : g * 0.5; piece.seam = g * (matter === 'stone' ? 0.3 + q * 0.5 : 0.75); piece.heart = g * 0.7;
            piece.dark = j ? 1 : 0.2;
            put(piece);
            y += h;
          }
          last = y - foot;
          tops.push([px, y, z]);
        } else if (form === 'cluster') {
          // prisms out of one foot, the middle one the highest: each blow drives them up, one after another
          const n = i < 5 ? 4 : 3; // (few and thick, whatever they are of: each may be looked at)
          for (let j = 0; j < n; j++) {
            const q = own(no * 9 + j, side, 9);
            const a = (j / (n - 1)) * TAU + o1 * 6;
            const p = pop(j * 0.05);
            const out = j ? (kind === KIND.crystal ? 0.95 : 1.02) * size : 0;
            const h = high * (j ? 0.3 + q * 0.5 : 1) * (1 + p * (j ? 0.55 : 0.2));
            const lean = j ? (kind === KIND.crystal ? 0.34 + q * 0.26 : 0.05) : 0.03;
            const [dx, dz] = [cos(a), sin(a)];
            fresh(q, kind);
            stand(dx * lean + fx * 0.04, 1, dz * lean + fz * 0.04, a);
            const w = (j ? 0.6 + q * 0.32 : 0.95) * size;
            const m = hypot(lean, 1);
            piece.x = px + dx * (out + (lean * h) / 2 / m); piece.z = z + dz * (out + (lean * h) / 2 / m); piece.y = foot + h / 2 / m;
            if (lie.room) piece.x = inside(piece.x);
            piece.hx = piece.hz = w; piece.hy = h / 2;
            piece.sides = 6;
            piece.bevel = kind === KIND.crystal ? 0.04 : 0.12;
            if (kind === KIND.crystal) { piece.tip = min(0.9 / h + 0.08, 0.4); piece.narrow = 0.12; } else { piece.slant = 0.16 + q * 0.2; piece.chip = 0.14; }
            paint(c1, c2, q);
            const g = glow(j * 0.05);
            piece.heart = g * 0.62; piece.seam = g * 0.8; piece.up = kind === KIND.crystal ? 0 : g * 0.8; piece.down = kind === KIND.crystal ? g * 0.7 : g * 0.45;
            piece.dark = 0.15;
            put(piece);
            if (!j) last = h;
          }
          tops.push([px, foot + last, z]);
        } else {
          // a rib of single bones that bends over the way: the blow runs up it like a whip
          const n = lie.room ? 5 : 6;
          const bend = lie.room ? 0.5 : 0.62;
          const at = (v) => { const p = pop(v * 0.22); return [bend * high * v * v * (1 + p * 0.28) + 0.5 * sin(v * 3) * p, high * (v - 0.2 * v * v * v) * (1 + p * 0.07)]; };
          let [x0, y0] = at(0);
          for (let j = 0; j < n; j++) {
            const q = own(no * 9 + j, side, 9);
            const [v0, v1] = [j / n, (j + 1) / n];
            const [x1, y1] = at(v1);
            const vm = (v0 + v1) / 2;
            const p = pop(vm * 0.22);
            const l1 = hypot(x1 - x0, y1 - y0) || 1;
            const [ux, uy] = [(x1 - x0) / l1, (y1 - y0) / l1];
            fresh(q, kind);
            const mx = (x0 + x1) / 2;
            piece.x = px + fx * mx; piece.y = foot + (y0 + y1) / 2; piece.z = z + fz * mx;
            // its y along the rib, its x to the way
            along(fx * uy, -ux, fz * uy, fx * ux, uy, fz * ux, -fz, 0, fx);
            turn(0, 1, 0, p * (j % 2 ? 0.55 : -0.55));
            const w = lerp(1.35, 0.4, vm) * size;
            piece.hx = w * 0.72; piece.hz = w * 0.95;
            piece.hy = (l1 / 2) * (1.02 - p * 0.2);
            piece.sides = 6;
            piece.bevel = 0.18 * size;
            piece.narrow = 0.26;
            piece.chip = kind === KIND.stone ? 0.2 * size * (1 - vm * 0.6) : 0;
            if (j === n - 1) { piece.tip = 0.8; piece.narrow = 0; }
            paint(c1, c2, vm);
            const g = glow(vm * 0.22);
            piece.down = g; piece.up = g; piece.seam = 0.1 * come + g * 0.7; piece.heart = 0.16 * come + g * 0.7;
            piece.dark = j ? 0.75 : 0.2;
            put(piece);
            [x0, y0] = [x1, y1];
          }
          // the light runs up its inner side, from joint to joint
          if (i < 4) {
            thread(12, 0.5, (share, w) => {
              const v = share * 0.94;
              const [x, y] = at(v);
              const off = lerp(1.35, 0.4, v) * size * 0.95;
              const k = glow(v * 0.22);
              w[0] = px + fx * (x + off); w[1] = foot + y - off * 0.35 * v; w[2] = z + fz * (x + off);
              w[3] = (0.06 + k * 0.17) * size * (1 - share * 0.5); w[4] = c1.r; w[5] = c1.g; w[6] = c1.b; w[7] = (0.14 + k * 1.1) * come * smooth((1 - share) * 5) * smooth(share * 6 + 0.2);
            }, 2, (high * 1.15) / 12);
          }
          tops.push([px + fx * x0, foot + y0, z + fz * x0]);
        }
        // broken pieces lie at its foot, and jump with it
        if (i < 5 && matter !== 'book') {
          for (let j = 0; j < (kind === KIND.crystal ? 1 : 3); j++) {
            const q = own(no * 4 + j, side, 11);
            const a = q * TAU + j * 2.1;
            const r = (1.5 + q * 1.3) * size;
            const p = pop(0.03 + q * 0.12);
            fresh(q, kind);
            piece.x = px + cos(a) * r; piece.z = z + sin(a) * r;
            if (lie.room) piece.x = inside(piece.x);
            const w = (0.24 + q * 0.34) * size * min(up, 1);
            piece.y = lie.ground(piece.x, piece.z) + w * 0.25 + p * (0.8 + q * 1.6) * size;
            stand(cos(a * 3) * 0.8, 1, sin(a * 3) * 0.8, q * 9 + p * 2);
            piece.hx = w; piece.hz = w * 0.8; piece.hy = w * (kind === KIND.crystal ? 1.7 : 0.8);
            piece.sides = kind === KIND.crystal ? 6 : 4; piece.bevel = 0.09 * size; piece.chip = kind === KIND.stone ? 0.2 * size : 0;
            if (kind === KIND.crystal) piece.tip = 0.4;
            paint(c1, c2, q);
            piece.seam = glow(0) * 0.7; piece.heart = glow(0) * 0.6; piece.dark = 0.45;
            put(piece);
          }
        }
        if (i < 4) stood(px, lie.ground(px, z), z, lie.room ? 1.6 : 2.7);
        if (i < 3) lamp(px + fx * 3.4, foot + (lie.room ? 1.6 : 3.4), z, lie.room ? 4.5 : 7, c1, (since > 0 ? exp(-since * 2.3) : 0) * power * 1.1 * come);
      }
      if (joined && tops.length === 2) {
        const [a, b] = tops;
        const since = hit.since - i * 0.055;
        const head = since * 2.4;
        const c1 = i % 2 ? c : d;
        const rise = lie.room ? lie.b * 0.4 : 5;
        thread(28, 0.5, (share, w) => {
          const arc = sin(share * Math.PI);
          const p = blow(since - abs(share - 0.5) * 0.3) * hit.k * calm;
          w[0] = lerp(a[0], b[0], share); w[1] = lerp(a[1], b[1], share) + arc * (rise + p * 1.2); w[2] = lerp(a[2], b[2], share) + sin(share * 14 + t * 2) * 0.16 * arc;
          w[3] = (lie.room ? 0.2 : 0.38) * (1 + p * 0.5);
          w[4] = c1.r; w[5] = c1.g; w[6] = c1.b;
          const run = exp(-((abs(share - 0.5) * 2 - 1 + head) ** 2) * 9);
          w[7] = (0.12 + (since >= 0 ? exp(-since * 2.1) * 0.9 * hit.k * (0.5 + run) : 0)) * come * smooth(share * 14) * smooth((1 - share) * 14);
        }, 2, 1);
      }
    }
  }

  // ------------------------------------------------------------------ the stones that circle
  /** A ball of two halves round a burning core, laid as the piece lies now: the blow throws them open. */
  function shells(sz, k, open, big) {
    const { x, y, z, qx, qy, qz, qw } = piece;
    const [ax, ay, az] = [2 * (qx * qy - qw * qz), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz + qw * qx)];
    const gap = sz * (0.06 + open * 0.42);
    piece.kind = KIND.drop;
    piece.hx = piece.hy = piece.hz = sz * (0.5 + open * 0.12);
    piece.heart = 0.35 + k * 1.1;
    big(piece);
    piece.kind = KIND.shell;
    piece.hx = piece.hy = piece.hz = sz;
    piece.heart = 0;
    piece.down = 0.25 + k * 1.1;
    for (const side of [1, -1]) {
      piece.x = x + ax * gap * side; piece.y = y + ay * gap * side; piece.z = z + az * gap * side;
      if (side < 0) turn(1, 0, 0, Math.PI);
      turn(0, 1, 0, open * 0.6);
      big(piece);
    }
  }
  function moons(o, big) {
    const { build, lie, come, t, colours, hit, middle: h, many, first, eye } = o;
    const [c, d, e] = colours;
    const kind = KIND[build];
    const flash = max(exp(-hit.since * 1.5) * min(hit.k, 1.35), first);
    // a ring that leans toward the eye: before the centre piece it runs under it, behind it over it, so none ever covers it
    const size = clamp(max(h.size * 0.55, h.far * MOONS.share), 0.5, lie.room ? 1.9 : 4) * (many > 5 ? 0.62 : 1);
    const least = max(h.size * MOONS.clear + size * 1.2, MOONS.least, h.far * 0.2);
    const most = lie.room ? min(lie.a, lie.b * 1.6) * 0.86 * lie.free : MOONS.most;
    const r = min(least * 1.45, most) * (1.5 - 0.5 * spring(come * 1.4));
    const lift = min(least, r * 0.8, lie.room ? lie.b * 0.72 : 99);
    const deep = sqrt(max(r * r - lift * lift, 1)) * 0.8;
    const [ex, ez] = eye; // the way from the middle to the eye, level
    const spotOf = (a, w) => {
      const [x, y] = [cos(a) * r, sin(a)];
      w.x = h.x + ez * x + ex * y * deep; w.y = h.y - y * lift + sin(a * 2 + 0.7) * r * 0.05; w.z = h.z - ex * x + ez * y * deep;
      return w;
    };
    /** How far round they are `late` beats after the others: on each bar's one they step on and swing a little past. */
    const turned = (late) => hit.n - 1 + spring((hit.since - late) * 1.25);
    const share = TAU / many;
    for (let i = 0; i < many; i++) {
      const q = own(i, 3, 12);
      const base = i * share + t * 0.055;
      const c1 = [c, d, e][i % 3];
      const c2 = [d, e, c][i % 3];
      const grow = spring(come * 1.6 - i * 0.1) * (1 + 0.3 * first);
      if (grow <= 0.01) continue;
      const sz = size * (i % 2 ? 0.72 : 1) * (0.9 + q * 0.2) * grow;
      const a = base + (turned(i * 0.07) * share) / 2;
      spotOf(a, piece0);
      fresh(q, kind);
      piece.x = piece0.x; piece.y = piece0.y; piece.z = piece0.z;
      stand(sin(q * 20) * 0.5, 1, cos(q * 20) * 0.5, 0);
      turn(0, 1, 0, t * (0.22 + q * 0.2) + turned(i * 0.07) * 1.3);
      turn(1, 0, 0, sin(t * 0.17 + q * 7) * 0.5);
      if (kind === KIND.crystal) { piece.hx = piece.hz = sz * 0.92; piece.hy = sz * 1.32; piece.sides = 8; piece.foot = 0.52; piece.tip = 0.33; piece.tipR = 0.5; piece.twist = 0.7; piece.bevel = 0.02 * sz; }
      else if (kind !== KIND.metal) { piece.kind = KIND.rock; piece.hx = sz * 1.12; piece.hy = sz * (0.9 + q * 0.2); piece.hz = sz; }
      paint(c1, c2, 0.15);
      const k = (0.22 + flash * 1.5) * come;
      piece.heart = k * 0.8; piece.seam = piece.kind === KIND.rock ? 0.28 + k * 1.2 : 0.04 + k * 0.7;
      if (kind === KIND.metal) shells(sz, k, blow(hit.since - i * 0.07) * min(hit.k, 1.35), big); else big(piece);
      lamp(piece0.x, piece0.y, piece0.z, 4.5, c1, flash * 0.95 * come);
      // what follows it: chips that are left behind by the step and catch up
      const n = many > 5 ? 3 : MOONS.wake;
      for (let j = 0; j < n; j++) {
        const q1 = own(i * 11 + j, 5, 13);
        const late = i * 0.07 + 0.1 + (j / n) * 0.42;
        const back = a0(j, n, q1, sz, r);
        spotOf(base + (turned(late) * share) / 2 - back, piece0);
        fresh(q1, kind === KIND.rock ? KIND.stone : kind);
        const wide = sz * (0.34 - (j / n) * 0.2) * (0.7 + q1 * 0.6);
        const swing = sz * (0.35 + q1 * 0.55);
        const b = q1 * TAU + t * (0.4 + q1 * 0.5);
        piece.x = piece0.x + cos(b) * swing * ez; piece.y = piece0.y + sin(b) * swing; piece.z = piece0.z - cos(b) * swing * ex;
        stand(cos(q1 * 30), sin(q1 * 17), sin(q1 * 30), t * (0.6 + q1) + turned(late) * 2.2);
        piece.hx = wide; piece.hz = wide * 0.8; piece.hy = wide * (kind === KIND.crystal ? 1.7 : 1);
        piece.sides = kind === KIND.crystal ? 6 : 4; piece.bevel = wide * 0.22; piece.chip = wide * 0.3;
        if (kind === KIND.crystal) { piece.tip = 0.35; piece.foot = 0.35; }
        paint(c1, c2, q1);
        piece.heart = k * 0.8; piece.seam = k;
        put(piece);
      }
      // and sparks along the way it came
      thread(20, 0.5, (back, w) => {
        const late = i * 0.07 + back * 0.35;
        spotOf(base + (turned(late) * share) / 2 - back * share * (many > 5 ? 0.85 : 0.6), spotAt);
        w[0] = spotAt.x; w[1] = spotAt.y; w[2] = spotAt.z;
        w[3] = sz * (0.62 - back * 0.3);
        w[4] = lerp(c1.r, c2.r, back); w[5] = lerp(c1.g, c2.g, back); w[6] = lerp(c1.b, c2.b, back);
        w[7] = (1 - back) ** 1.5 * (0.16 + flash * 0.95) * come;
      }, 4, r * share * 0.03);
    }
  }
  const piece0 = { x: 0, y: 0, z: 0 };
  /** How far behind its stone the `j`th chip of `n` follows, round the ring. */
  const a0 = (j, n, q, sz, r) => ((1.25 + (j / n) * 2.6 + q * 0.4) * sz) / r;

  return { reset, arches, rows, moons };
}
