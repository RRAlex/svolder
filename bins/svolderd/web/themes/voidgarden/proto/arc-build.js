/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// How the three great things on top of the scene are built (../layers/arc.js calls it, ./arc-pieces.js draws the pieces): the arches of the bass, the columns of the snare and
// the stones of the bar. Each has several builds, made of what the place is made of or of light that has a body; the place says which three (`BUILDS`), the music which of
// them comes first (../layers/arc.js).
//
//   BUILDS                 per place: what its arches, its columns and its stones are, three builds each, of the stones more
//   buildsOf(place, room)  the entry of a place, or the one for its kind
//   ARCHES, ROWS, WILD, MOONS    their sizes, metres; `WILD.by` what the song decides of the crystals (./forms.js `sized`)
//   createBuild({ put, thread, lamp, foot, PIECE, KIND })   the layer hands in its pen: `put(piece)`, `thread(n, core, point, mode)`, `lamp(x, y, z, reach, colour, k, keeps)`,
//                          `foot(x, y, z, wide)` where something stands on the ground
//     `reset(seed)`                    another visit: other proportions, nothing kept
//     `arches(o)`, `rows(o)`, `moons(o)`   a frame of each. `o` holds `build` (an entry's word), `lie` (../layers/arc.js `survey`), `cam`, `come` (0 to 1: how far it has come),
//                                      `t` (seconds), `pic` the number of the picture and `dt` the seconds since the
//                                      one before it (what made way for the eye comes back by them),
//                                      `colours` (the scene's three), `calm`, and what it plays:
//        arches: `shape` (0 round, 1 pointed, 2 a horseshoe), `bass(delay)` the bass so many seconds ago, 0 to 1; `swing` the same as a spring that overshoots
//        rows:   `sides` of a drum of stone or crystal, `hit` `{ n, since, k }`, `both` 1 when all play at once,
//                `joined` for pairs with a bow of light over each, `gone` how far they have left, 0 to 1, `crystals`
//                whether they may hang crystals over metal, `wild` what the song decided of the crystals (`WILD.by`),
//                held for the visit
//        moons:  `hit`, `ring` (../layers/arc.js `ringOf`: `x`, `y`, `z` the eye, `dx` to `dz` the way from it to the middle of the ring, `rx`, `rz` level across it, `ux` to `uz` up
//                over it, `near` how far off its nearest point is, `lens` half the picture's height a metre away, `now` that as it is at this moment, `aspect`, `lift` how much higher all of it lies), `many`, `first` (1 in the bar they come in), `beat` the count of the beats, `kick` as `hit`, `bass` how much of it there is
//
// An arch stands at its own place of the way and stays there, so the flight goes through one after the other. The bass runs through it: up from its feet to its crown and on to the
// next one, a little later each time. It lifts the stones off each other, and the light that is inside comes out between them.
//
// The columns stand in groups of one to three neighbours with gaps between them, each side of the way with its own
// (`spanOf`), but the crystals (`cluster-crystal`) grow wild: one cluster after the other along the way, each
// somewhere in its own stretch of it, on a side, as far off, as high and of as many blocks as its number says
// (`clusterOf`). What a number says holds for the visit, so a column and a cluster are the same from the moment they
// grow, far ahead, until they are passed.

import { clamp, ease, lerp, mod, smooth } from '../num.js';

export const ARCHES = Object.freeze({ gap: 30, roomGap: 22, many: 5, wide: 16.5, more: 4, rise: 2.5, sunk: 4 });
/** The columns: a place every `gap` metres (`roomGap` in a room), `many` of them ahead (`roomMany`); the neighbours
 * of a group stand closer by `pull` of a gap, each up to `loose` of one off its place. The way is laid out in spans
 * of three stretches of 3 to 5 places (`lengths`); in each a group stands on one side, in `other` of them another one
 * on the other side too, of as many columns as `sizes` has for its length (`pairs` where they are joined): two places
 * in five are taken. */
export const ROWS = Object.freeze({
  gap: 11, roomGap: 8, many: 9, roomMany: 7, wide: 11.5, airyWide: 16, tall: 10,
  pull: 0.3, loose: 0.1, span: 12, other: 0.36,
  lengths: Object.freeze([[3, 4, 5], [4, 3, 5], [5, 4, 3], [4, 5, 3], [3, 5, 4], [5, 3, 4], [4, 4, 4]]),
  sizes: Object.freeze({ 3: [1, 2, 2, 2], 4: [1, 2, 2, 3, 3, 3], 5: [2, 3, 3, 3] }),
  pairs: Object.freeze({ 3: [1], 4: [1, 2, 2], 5: [2, 2, 3] }),
});
/** The crystals: `reach` how far ahead they stand (`roomReach` in a room, `foldReach` where a mirror shows only the ground before the eye), `grow` over how much more they come out of the
 * ground, `behind` how far behind the eye they are still there;
 * `loose` the share of its stretch a cluster may stand in; `off` the three distances from the way on the ground, `air` those over cloud and in space; `deep`: in space alone they hang
 * between these two lower than elsewhere, so that one is seen wherever the view goes; `clear` what the flight has for itself (`roomClear` of the half width in a room, where that is
 * less); `few`, `most` the blocks of one; `by` what the song decides, `[from, to, measure]`: `many` in the reach, one towering in `giant`, `blocks` and `lean` how many and how far
 * out. The tubes of the second form: `tube` how far down the reach they go, `tall` the least a cluster has that holds one (`roomTall`), `over` how high they are over the flight. */
export const WILD = Object.freeze({
  reach: 99, roomReach: 56, foldReach: 60, grow: 0.13, behind: 8, loose: 0.5, clear: 5.8, roomClear: 0.42, few: 2, most: 7, tube: 0.72, tall: 2.6, roomTall: 1.2, over: 8,
  off: Object.freeze([[9.5, 12.5], [14.5, 19], [21.5, 30]]), air: Object.freeze([[10, 13], [15.5, 20], [23, 32]]), deep: Object.freeze([-5, 26]),
  by: Object.freeze({ many: [5.6, 7.6, 'dense'], giant: [7, 4, 'bass'], blocks: [0.75, 1.1, 'bright'], lean: [0.75, 1.3, 'loud'] }),
});
/** What a block leaves the eye, metres: one it would fly through, or pass nearer than `near`, goes back into the
 * ground while it is `far` to `gone` ahead; none is ever nearer than `least`. A tube is not there within `tube` of
 * it, and whole from twice as far. A column and a stone of an arch are `stout`: one that would leave the eye less
 * than that makes way in the same manner, and is whole where it leaves `soft` more; `behind` how far behind the eye
 * they are still there. They go as the eye comes, and come back with `back` (a second): half of one is there again
 * after 0.37 s, nearly all after one. An eye that is `cut` farther away than it can fly, that many metres and metres a
 * second, sees them as they are for it there; where no time passes that is the third number, metres, since a rewind
 * brings it back along its way in a few pictures. */
export const LENS = Object.freeze({
  near: 1.5, wide: 1.5, far: 23, gone: 3, least: 1.2, tube: 3.5, stout: 2, soft: 2, behind: 5,
  back: 4.5, cut: Object.freeze([3, 150, 15]),
});
/** The stones: their ring is `wide` and `tall` of the half picture, however far off, so the middle of it stays free; its lowest point is its nearest, and it runs back from there over
 * twice `deep` of that distance (`roomDeep` in a room, whose way winds). A stone's size is `share` of the half picture's height at the nearest distance, `most` metres at the
 * most (in a room `roomMost`, and `roomShare` of its half height), and `wake` chips follow it. It is never larger than `seen` of the half picture as the eye
 * has it now. */
export const MOONS = Object.freeze({ wide: 0.64, tall: 0.66, deep: 0.33, roomDeep: 0.1, share: 0.225, most: 4.8, roomMost: 3.1, roomShare: 0.28, seen: 0.19, wake: 7 });

/** The one ball of mirrors, in the same ring: how large it is and how wide its ring, by the same measures; it stays on one side of the picture, `high` of a radian over its middle and swaying by
 * `sways`, `behind` of its own size behind the centre piece, and a bar moves it on by `step`, the next one back. `close`: how large, how far beside the middle and how far over it it is where the eye has come near it, in half
 * pictures. */
export const MIRRORED = Object.freeze({ wide: 0.52, tall: 0.26, share: 0.37, most: 15, deep: 0.1, behind: 0.5, roomMost: 3.4, roomShare: 0.32, roomDeep: 0.1, seen: 0.29, high: 0.5, sways: 0.3, step: 0.05, close: Object.freeze([0.47, 0.22, 0.06]) });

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
/** What each place builds. Arches: stone, metal, book, crystal, gas, water, swarm. Columns: a build and what it is made of. Stones: rock, crystal, metal, glass, gyro;
 * the ball of mirrors is no body of theirs, it comes when it is called (./arc-plan.js). */
export const BUILDS = Object.freeze({
  ground: of(['stone', 'gas', 'swarm'], ['cluster-stone', 'rib-stone', 'stack-stone'], ['rock', 'crystal', 'metal', 'glass']),
  garden: of(['water', 'stone', 'swarm'], ['rib-crystal', 'stack-stone', 'fork-stone'], ['crystal', 'rock', 'metal', 'glass']),
  waves: of(['water', 'gas', 'crystal'], ['rib-stone', 'cluster-crystal', 'fork-metal'], ['crystal', 'rock', 'metal', 'glass']),
  arches: of(['gas', 'stone', 'water'], ['fork-stone', 'stack-stone', 'cluster-crystal'], ['rock', 'metal', 'crystal', 'glass']),
  stairs: of(['stone', 'gas', 'water'], ['stack-stone', 'fork-metal', 'rib-stone'], ['metal', 'gyro', 'rock', 'crystal']),
  pipes: of(['stone', 'swarm', 'gas'], ['cluster-stone', 'fork-metal', 'stack-stone'], ['rock', 'gyro', 'metal', 'crystal']),
  grooves: of(['metal', 'gas', 'swarm'], ['stack-metal', 'fork-metal', 'rib-metal'], ['metal', 'gyro', 'crystal', 'rock']),
  mirror: of(['gas', 'crystal', 'metal'], ['fork-metal', 'stack-metal', 'cluster-crystal'], ['metal', 'gyro', 'crystal', 'rock', 'glass']),
  grid: of(['gas', 'metal', 'swarm'], ['stack-metal', 'fork-metal', 'rib-metal'], ['metal', 'gyro', 'crystal', 'rock']),
  data: of(['swarm', 'metal', 'gas'], ['fork-metal', 'stack-metal', 'cluster-crystal'], ['metal', 'gyro', 'rock', 'crystal']),
  underwater: of(['crystal', 'water', 'gas'], ['cluster-crystal', 'rib-stone', 'stack-stone'], ['crystal', 'rock', 'metal', 'glass']),
  sea2: of(['stone', 'crystal', 'swarm'], ['cluster-crystal', 'rib-stone', 'stack-stone'], ['rock', 'crystal', 'metal', 'glass']),
  cave: of(['crystal', 'stone', 'gas'], ['cluster-crystal', 'rib-crystal', 'cluster-stone'], ['crystal', 'rock', 'metal', 'glass']),
  library: of(['book', 'gas', 'swarm'], ['stack-book', 'fork-metal', 'cluster-crystal'], ['crystal', 'gyro', 'metal', 'rock', 'glass']),
  machine: of(['metal', 'gas', 'swarm'], ['stack-metal', 'rib-metal', 'fork-metal'], ['metal', 'gyro', 'rock', 'crystal']),
  instrument: of(['metal', 'swarm', 'gas'], ['rib-metal', 'fork-metal', 'stack-metal'], ['metal', 'gyro', 'crystal', 'rock']),
  tunnel: of(['metal', 'gas', 'crystal'], ['rib-metal', 'cluster-crystal', 'stack-metal'], ['metal', 'gyro', 'crystal', 'rock']),
  space: of(['swarm', 'stone', 'gas'], ['cluster-stone', 'fork-metal', 'cluster-crystal'], ['rock', 'gyro', 'crystal', 'metal', 'glass']),
  sky: of(['crystal', 'swarm', 'gas'], ['cluster-crystal', 'fork-metal', 'rib-crystal'], ['crystal', 'metal', 'rock', 'glass']),
  clouds: of(['stone', 'gas', 'crystal'], ['fork-stone', 'cluster-crystal', 'stack-stone'], ['crystal', 'rock', 'metal', 'glass']),
  whirl: of(['water', 'stone', 'swarm'], ['cluster-stone', 'rib-stone', 'fork-metal'], ['rock', 'crystal', 'metal', 'glass']),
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
  const reset = (seed) => {
    s.seed = seed;
    s.vaults.clear();
    walk.at = answer.n = NaN;
    for (const c of [...clusters, ...spans, ...columns]) c.no = NaN;
  };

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
        v.blocks.push({
          ...spared(), at, half: w / 2, own: q1, key: key0, tilt: (q2 - 0.5) * 0.12,
          thick: lerp(...shape.thick, q2) * k * (key0 ? 1.3 : 1), deep: lerp(...shape.deep, q3) * k * (key0 ? 1.18 : 1),
          loose: !key0 && i > 2 && q3 < shape.loose ? 1 : 0,
        });
      };
      for (const side of [0, 1]) { let at = 0; lens.forEach((w0, i) => { const w = w0 * fit; lay(side ? line.whole - at - w / 2 : at + w / 2, w, side, i, false); at += w; }); }
      if (!line.ring) lay(line.whole / 2, shape.len[1] * 1.2 * k, 2, 0, true);
    } else if (build === 'crystal') {
      const step = max(lie.room ? 2.1 : 3.1, line.whole / 18); // (few and large: each may be looked at)
      const more = step / (lie.room ? 1.15 : 1.75); // (a longer line has larger ones, not more)
      for (let i = 0; i * step < line.whole; i++) {
        const [q1, q2, q3] = [own(no * 17 + i, 1, 3), own(no * 13 + i, 2, 4), own(no * 7 + i, 3, 5)];
        const great = i % 4 === 1 ? 1 : 0;
        v.spikes.push({
          ...spared(), at: (i + q1 * 0.8) * step, own: q1, out: q2 < 0.36 && !great ? -0.55 : 1,
          lean: (q2 - 0.5) * 1.15, deep: (q3 - 0.5) * 1.3,
          high: (great ? 2.7 + q2 * 1.7 : 0.9 + q3 * 1.3) * (lie.room ? 0.52 : 1) * sqrt(more),
          wide: (great ? 0.62 : 0.34 + q1 * 0.2) * (lie.room ? 0.6 : 1) * more,
        });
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
    lookFrom(o);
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
      const near = off < LENS.far + 10 && off > -9;
      /** The bass at the share `up` of the way from a foot to the crown. */
      const at = (up) => bass(late + up * 0.24);
      const place = (u, y, dz, to) => { to.x = v.x + ax * u + az * dz * -1; to.y = y; to.z = v.z + az * u + ax * dz; };
      /** How much of a piece at `u` across, `y` up and `dz` before the arch, which reaches `r` far, is left for the
       * lens: what the eye would pass too near is gone when it is there. */
      const free = (u, y, dz, r) => {
        if (!near) return 1;
        const pass = hypot(u - eye.beside, y - eye.y) - r;
        return smooth(max((pass - LENS.stout) / LENS.soft, (off - dz - r - LENS.gone) / (LENS.far - LENS.gone)));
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
        const [u, y] = [p.u + nu * lift, p.v + nv * lift - (1 - g) * 9];
        const some = near || b.free < 1 ? backAgain(b, free(u, y, slide, max(b.thick, b.half))) : 1;
        if (some <= 0.02) continue;
        place(u, y, slide, piece);
        // its own x out of the arch, y along it, z along the flight
        along(ax * nu, nv, az * nu, ax * p.du, p.dv, az * p.du, -az, 0, ax);
        turn(1, 0, 0, b.tilt + (b.own - 0.5) * k * 0.55 + loose * 0.25 * sin(t * 0.31 + b.own * 9) + (1 - g) * (b.own - 0.5) * 5);
        turn(0, 1, 0, (b.own - 0.5) * k * 0.3 + (1 - g) * (b.own - 0.5) * 3);
        piece.hx = b.thick * some;
        piece.hy = max(b.half - 0.03, 0.1) * some;
        piece.hz = b.deep * some;
        const shape = BLOCKS[build];
        piece.bevel = shape.bevel * (lie.room ? 0.7 : 1) * some;
        piece.chip = shape.chip * (lie.room ? 0.6 : 1) * some;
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
        const middle = (high * 0.86) / l;
        const some = near || b.free < 1
          ? backAgain(b, free(p.u + nu * middle, p.v + nv * middle, b.deep * middle, high * 0.9)) : 1;
        if (some <= 0.02) continue;
        const reach = high * 0.86 * some;
        place(p.u + (nu / l) * reach, p.v + (nv / l) * reach, (b.deep / l) * reach, piece);
        stand((ax * nu - az * b.deep) / l, nv / l, (az * nu + ax * b.deep) / l, b.own * 9);
        piece.hx = piece.hz = b.wide * (0.9 + k * 0.2) * min(some * 1.5, 1);
        piece.hy = high * some;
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
          const some = free(p.u - p.dv * out, p.v + p.du * out, dz, wide);
          w[0] = spotAt.x; w[1] = spotAt.y; w[2] = spotAt.z;
          w[3] = wide * (1 + k * (build === 'water' ? 0.85 : 0.35)) * g * some;
          const m = clamp(mixed * 0.4 + up * 0.5);
          w[4] = lerp(c1.r, c2.r, m); w[5] = lerp(c1.g, c2.g, m); w[6] = lerp(c1.b, c2.b, m);
          w[7] = (0.1 + k * 1.25) * come * g * some;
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
            const r = (lie.room ? 0.78 * lie.bold : 2.1) * (1 + k * 0.28) * g;
            const some = free(p.u - p.dv * out, p.v + p.du * out, 0, r);
            if (some <= 0.02) continue;
            place(p.u - p.dv * out, p.v + p.du * out, 0, piece);
            stand(ax * p.du, p.dv, az * p.du, share * 20);
            piece.hx = piece.hz = r * some;
            piece.hy = (lie.room ? 0.16 : 0.3) * some;
            piece.sides = 8;
            piece.bevel = 0.1 * some;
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
            const some = free(p.u + (q1 - 0.5) * 2.4, p.v - fall - 0.8, 0, 0.3);
            const r = (0.1 + q1 * 0.2) * (lie.room ? 0.55 : 1) * smooth(life * 8) * grown * some;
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
  /** How much of a body is left as they all leave (`gone`, 0 to 1), each in its own time by its number `q`. */
  const leftOf = (gone, q) => 1 - smooth((gone - q * 0.35) / 0.65);
  /** The spans of the way that are near, each in the place its number gives it: which group stands on each place,
   * left and right (its number in the span, -1 for none), and how far from the middle of its group. */
  const spanLaid = () => ({
    no: NaN, pairs: false, group: new Int8Array(ROWS.span * 2), off: new Float32Array(ROWS.span * 2),
  });
  const spans = Array.from({ length: 4 }, spanLaid);
  /** How much of a body the lens had left in the picture `pic` (`free`), and how fast it came back then (`speed`). */
  const spared = () => ({ pic: NaN, free: 1, speed: 0 });
  /** The same of each column that is near, in the place its number and its side give it. */
  const columns = Array.from({ length: 32 }, () => ({ no: NaN, ...spared() }));
  const columnOf = (no, side) => {
    const c = columns[mod(no, columns.length / 2) * 2 + (side > 0 ? 1 : 0)];
    if (c.no !== no) { c.no = no; c.pic = NaN; c.free = 1; }
    return c;
  };
  const pick = (list, q) => list[floor(q * list.length)];
  function spanOf(no, pairs) {
    const p = spans[mod(no, spans.length)];
    if (p.no === no && p.pairs === pairs) return p;
    p.no = no;
    p.pairs = pairs;
    p.group.fill(-1);
    const lengths = pick(ROWS.lengths, own(no, s.seed, 61));
    let from = 0;
    for (let k = 0; k < 3; k++) {
      const long = lengths[k];
      const stretch = no * 3 + k;
      const r = (q) => own(stretch, s.seed, q);
      // (the last place of a stretch is free, so no two groups touch)
      const lay = (side, n, q, group) => {
        const at = from + floor(q * (long - n));
        for (let j = 0; j < n; j++) {
          const i = (at + j) * 2 + (side > 0 ? 1 : 0);
          p.group[i] = group;
          p.off[i] = j - (n - 1) / 2;
        }
      };
      const side = SIDES[floor(own(floor(stretch / 4), s.seed, 62) * 4)][mod(stretch, 4)];
      lay(side, pick((pairs ? ROWS.pairs : ROWS.sizes)[long], r(63)), r(64), k * 2);
      if (pairs) lay(-side, pick(ROWS.pairs[long], r(63)), r(64), k * 2);
      else if (r(65) < ROWS.other) lay(-side, pick([1, 2, min(long - 1, 3)], r(66)), r(67), k * 2 + 1);
      from += long;
    }
    return p;
  }
  /** Which columns answer the hit `n`: every second group, the groups of a stretch by turns, or of pairs one side;
   * `all` where none of those is seen ahead, told once a hit. */
  const answer = { n: NaN, all: false };
  const turnOf = (span, group, side, pairs) => (
    pairs ? Number(side > 0) : mod(span * 3 + (group >> 1) + (group & 1), 2));
  /** A column in its place: where along the way, before any land is asked. */
  const placeOf = (no, side, off, pairs, gap) => (
    (no - off * ROWS.pull + (own(no, pairs ? 0 : side, 14) - 0.5) * 2 * ROWS.loose) * gap);
  function answered(o, first, many, gap, wide, tall) {
    const { lie, cam, hit, joined } = o;
    const looks = Number.isFinite(cam.lookZ);
    let [fx, fy, fz] = looks ? [cam.lookX - cam.x, cam.lookY - cam.y, cam.lookZ - cam.z] : [0, 0, -1];
    const l = hypot(fx, fy, fz) || 1;
    [fx, fy, fz] = [fx / l, fy / l, fz / l];
    const level = hypot(fx, fz) || 1;
    const half = Math.tan((min(cam.fov || 60, 120) * Math.PI) / 360) * 0.9; // (a little inside the picture's edge)
    for (let no = first; no > first - many - 1; no--) {
      const span = floor(no / ROWS.span);
      const p = spanOf(span, joined);
      for (const side of [-1, 1]) {
        const at = (no - span * ROWS.span) * 2 + (side > 0 ? 1 : 0);
        if (p.group[at] < 0 || turnOf(span, p.group[at], side, joined) !== mod(hit.n, 2)) continue;
        const z = placeOf(no, side, p.off[at], joined, gap);
        if (cam.z - z > gap * (many - 1.3)) continue;
        const x = lie.x(z) + side * (wide + 1);
        const [dx, dy, dz] = [x - cam.x, lie.ground(x, z) + tall * 0.35 - cam.y, z - cam.z];
        const deep = dx * fx + dy * fy + dz * fz;
        const across = (dz * fx - dx * fz) / level;
        const up = dy * level - ((dx * fx + dz * fz) / level) * fy;
        if (deep > 4 && abs(across) < deep * half * 1.7 && abs(up) < deep * half) return true;
      }
    }
    return false;
  }
  /** How much of a column is left for the lens: of a rib the least of its three thirds, at rest and thrown, so a snare
   * changes nothing in it. */
  function clearOf(lie, form, x, y, z, high, size, bend, lean, fx, fz) {
    if (form !== 'rib') {
      const thick = form === 'cluster' ? 1.9 : form === 'fork' ? 1.6 : 1.4;
      rodFrom(x, y, z, x, y + high * (form === 'cluster' ? 1.2 : 1.25) + size, z, thick * size);
      return freeOf(lie, LENS.stout, LENS.soft);
    }
    let free = 1;
    for (const p of [0, HARDEST]) {
      let [x0, y0, z0] = [x, y, z];
      for (let j = 1; j < 4; j++) {
        const v = j / 3;
        const across = bend * high * v * v * (1 + p * 0.28) + 0.5 * sin(v * 3) * p;
        const slant = lean * high * v;
        const y1 = y + high * (v - 0.2 * v * v * v) * (1 + p * 0.07);
        const [x1, z1] = [x + fx * across - fz * slant, z + fz * across + fx * slant];
        rodFrom(x0, y0, z0, x1, y1, z1, lerp(1.35, 0.4, v - 1 / 3) * size);
        free = min(free, freeOf(lie, LENS.stout, LENS.soft));
        [x0, y0, z0] = [x1, y1, z1];
      }
    }
    return free;
  }

  function rows(o) {
    const { build, sides: drum, lie, cam, come, gone = 0, t, colours, hit, both, joined, calm } = o;
    if (build === 'cluster-crystal') { wild(o); return; }
    const [c, d, e] = colours;
    const [form, matter] = build.split('-');
    const kind = KIND[matter];
    const gap = lie.room ? ROWS.roomGap : ROWS.gap;
    const many = lie.room ? ROWS.roomMany : ROWS.many;
    const first = floor((cam.z + LENS.behind) / gap + 1);
    const tall = lie.room ? min(ROWS.tall, lie.b * 1.25) : ROWS.tall;
    const wide = lie.room ? min(lie.a * 0.82 * lie.free, 11.5) : lie.airy ? ROWS.airyWide : ROWS.wide;
    const root = lie.room ? 0.5 : 2.2; // how deep they stand in the ground
    const hidden = !lie.airy && !lie.floats; // (where no ground hides what goes down, it grows small)
    lookFrom(o);
    if (answer.n !== hit.n) { answer.n = hit.n; answer.all = !answered(o, first, many, gap, wide, tall); }
    const end = floor((cam.z - many * gap) / gap - 1);
    let count = 0;
    for (let no = first; no >= end; no--) {
      const span = floor(no / ROWS.span);
      const laid = spanOf(span, joined);
      const tops = [];
      for (const side of [-1, 1]) {
        const place = (no - span * ROWS.span) * 2 + (side > 0 ? 1 : 0);
        const group = laid.group[place];
        if (group < 0) continue;
        const z = placeOf(no, side, laid.off[place], joined, gap);
        const off = cam.z - z;
        if (off < -LENS.behind) continue;
        const late = max(off, 0) / gap;
        const cx = lie.x(z);
        const slope = (lie.x(z - 2) - lie.x(z + 2)) / 4;
        const seen = clamp((many * gap - off) / (gap * 1.1));
        const inside = (x) => clamp(x, cx - lie.a * 0.93, cx + lie.a * 0.93);
        const o1 = own(no, side, s.seed % 7);
        const o2 = own(no, side * 3, 2);
        const up = spring((come * 1.7 - late * 0.07) * 1.6) * smooth(seen * 1.4);
        let out = leftOf(gone, own(no, side, 13));
        if (up <= 0.01 || out <= 0.004) continue;
        const l = hypot(1, slope);
        const [fx, fz] = [-side / l, (-side * slope) / l]; // toward the way
        const px = cx + side * (wide + o1 * (lie.room ? 0.5 : 2.4));
        const level = lie.ground(px, z);
        // (a group of ribs has its own height, bends as far over the way and leans as far along it as its number says)
        const mark = (q) => own(span * 6 + group, s.seed, q);
        const rib = form === 'rib';
        const share = rib ? lerp(0.68, lie.room ? 1.1 : 1.32, mark(71)) * (0.88 + o2 * 0.24) : 0.78 + o2 * 0.5;
        const whole = tall * share * up;
        const bend = (lie.room ? 0.5 : 0.62) * lerp(0.3, 1.25, mark(72));
        const lean = (mark(73) - 0.5) * (lie.room ? 0.4 : 0.9);
        // (before the eye it goes back into the ground, as it stands and as the hardest blow has it; one that is not
        // all back yet is asked for farther off too, where a rewind has taken the eye)
        const close = off < LENS.far + 12;
        const body = columnOf(no, side);
        if (close || body.free < 1) {
          const free = clearOf(lie, form, px, level - root, z, whole, lie.room ? 0.62 : 1, bend, lean, fx, fz);
          out *= backAgain(body, free);
        }
        if (out <= 0.004) continue;
        const nth = count++;
        // (straight down; a rib slides back the way it bends, so that its end never comes down on the eye)
        const small = hidden || rib ? 1 : out;
        const size = (lie.room ? 0.62 : 1) * small;
        const high = whole * small;
        const foot = level - root - (hidden && !rib ? (1 - out) * high * 1.3 : 0);
        // the light goes down the way from one to the next, with each hit in other groups
        const mine = both || answer.all || turnOf(span, group, side, joined) === mod(hit.n, 2);
        const since = hit.since - late * 0.055;
        const power = (mine ? 1 : 0.25) * min(hit.k, 1.35) * out;
        const [c1, c2] = mine ? [c, e] : [d, c];
        const glow = (x) => (0.05 + (since - x > 0 ? exp(-(since - x) * 2.3) : 0) * power * 1.1) * come;
        const force = power * calm * min(up, 1); // (what is hardly out of the ground is not thrown)
        const pop = (x) => blow(since - x) * force;
        let last = 0;
        if (form === 'fork') {
          // two tall blades with a slit between them: the blow drives them apart, they ring, and the light stands in the slit
          const p = pop(0);
          const ring = since > 0 ? sin(since * 19) * exp(-since * 2.6) * force * 0.035 : 0;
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
          for (let j = 0; j < 3; j++) {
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
          if (nth < 8) {
            thread(12, 0.5, (share, w) => {
              const k = glow(share * 0.16);
              w[0] = px; w[1] = foot + 1.4 * size + share * top * 0.68; w[2] = z;
              w[3] = (0.07 + k * 0.2) * size * (1 - share * 0.45); w[4] = c1.r; w[5] = c1.g; w[6] = c1.b; w[7] = (0.12 + k * 1.15) * come * smooth((1 - share) * 5) * smooth(share * 6 + 0.2);
            }, 2, (top * 0.68) / 12);
          }
          tops.push([px, foot + top * 0.92, z, out]);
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
          tops.push([px, y, z, out]);
        } else if (form === 'cluster') {
          // prisms out of one foot, the middle one the highest: each blow drives them up, one after another
          const n = 4; // (few and thick, whatever they are of: each may be looked at)
          for (let j = 0; j < n; j++) {
            const q = own(no * 9 + j, side, 9);
            const a = (j / (n - 1)) * TAU + o1 * 6;
            const p = pop(j * 0.05);
            const out = j ? 1.02 * size : 0;
            const h = high * (j ? 0.3 + q * 0.5 : 1) * (1 + p * (j ? 0.55 : 0.2));
            const lean = j ? 0.05 : 0.03;
            const [dx, dz] = [cos(a), sin(a)];
            fresh(q, kind);
            stand(dx * lean + fx * 0.04, 1, dz * lean + fz * 0.04, a);
            const w = (j ? 0.6 + q * 0.32 : 0.95) * size;
            const m = hypot(lean, 1);
            piece.x = px + dx * (out + (lean * h) / 2 / m); piece.z = z + dz * (out + (lean * h) / 2 / m); piece.y = foot + h / 2 / m;
            if (lie.room) piece.x = inside(piece.x);
            piece.hx = piece.hz = w; piece.hy = h / 2;
            piece.sides = 6;
            piece.bevel = 0.12;
            piece.slant = 0.16 + q * 0.2; piece.chip = 0.14;
            paint(c1, c2, q);
            const g = glow(j * 0.05);
            piece.heart = g * 0.62; piece.seam = g * 0.8; piece.up = g * 0.8; piece.down = g * 0.45;
            piece.dark = 0.15;
            put(piece);
            if (!j) last = h;
          }
          tops.push([px, foot + last, z, out]);
        } else {
          // a rib of single bones that bends over the way: the blow runs up it like a whip
          const n = lie.room ? 5 : 6;
          const at = (v) => {
            const p = pop(v * 0.22);
            const across = bend * high * v * v * (1 + p * 0.28) + 0.5 * sin(v * 3) * p;
            return [across, high * (v - 0.2 * v * v * v) * (1 + p * 0.07), lean * high * v];
          };
          const slim = hidden ? lerp(0.6, 1, out) : smooth(out * 2.5);
          let [x0, y0, w0] = at(0);
          for (let j = 0; j < n; j++) {
            const q = own(no * 9 + j, side, 9);
            const [v0, v1] = [(j / n) * out, ((j + 1) / n) * out];
            const [x1, y1, w1] = at(v1);
            const vm = (v0 + v1) / 2;
            const p = pop(vm * 0.22);
            const l1 = hypot(x1 - x0, y1 - y0, w1 - w0) || 1;
            const [ux, uy, uw] = [(x1 - x0) / l1, (y1 - y0) / l1, (w1 - w0) / l1];
            fresh(q, kind);
            const [mx, mw] = [(x0 + x1) / 2, (w0 + w1) / 2];
            piece.x = px + fx * mx - fz * mw; piece.y = foot + (y0 + y1) / 2; piece.z = z + fz * mx + fx * mw;
            // its y along the rib, its x to the way, its z along the way
            const [bx, by, bz] = [fx * ux - fz * uw, uy, fz * ux + fx * uw];
            const flat = 1 / sqrt(max(1 - uw * uw, 1e-6));
            const [zx, zy, zz] = [(-fz - uw * bx) * flat, -uw * by * flat, (fx - uw * bz) * flat];
            along(by * zz - bz * zy, bz * zx - bx * zz, bx * zy - by * zx, bx, by, bz, zx, zy, zz);
            turn(0, 1, 0, p * (j % 2 ? 0.55 : -0.55));
            const w = lerp(1.35, 0.4, vm) * size * slim;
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
            [x0, y0, w0] = [x1, y1, w1];
          }
          // the light runs up its inner side, from joint to joint
          if (nth < 8) {
            thread(12, 0.5, (share, w) => {
              const v = share * 0.94 * out;
              const [x, y, y2] = at(v);
              const off = lerp(1.35, 0.4, v) * size * slim * 0.95;
              const k = glow(v * 0.22);
              w[0] = px + fx * (x + off) - fz * y2;
              w[1] = foot + y - off * 0.35 * v;
              w[2] = z + fz * (x + off) + fx * y2;
              w[3] = (0.06 + k * 0.17) * size * (1 - share * 0.5); w[4] = c1.r; w[5] = c1.g; w[6] = c1.b; w[7] = (0.14 + k * 1.1) * come * smooth((1 - share) * 5) * smooth(share * 6 + 0.2);
            }, 2, (high * 1.15) / 12);
          }
          tops.push([px + fx * x0 - fz * w0, foot + y0, z + fz * x0 + fx * w0, out]);
        }
        // broken pieces lie at its foot, and jump with it
        if (nth < 10 && matter !== 'book') {
          for (let j = 0; j < (kind === KIND.crystal ? 1 : 3); j++) {
            const q = own(no * 4 + j, side, 11);
            const a = q * TAU + j * 2.1;
            const r = (1.5 + q * 1.3) * size;
            const p = pop(0.03 + q * 0.12);
            fresh(q, kind);
            piece.x = px + cos(a) * r; piece.z = z + sin(a) * r;
            if (lie.room) piece.x = inside(piece.x);
            let w = (0.24 + q * 0.34) * size * min(up, 1) * (small < 1 ? 1 : out);
            piece.y = lie.ground(piece.x, piece.z) + w * 0.25 + p * (0.8 + q * 1.6) * size;
            if (close) { rodFrom(piece.x, piece.y, piece.z, piece.x, piece.y, piece.z, w * 1.3); w *= freeOf(lie); }
            if (w <= 0.01) continue;
            stand(cos(a * 3) * 0.8, 1, sin(a * 3) * 0.8, q * 9 + p * 2);
            piece.hx = w; piece.hz = w * 0.8; piece.hy = w * (kind === KIND.crystal ? 1.7 : 0.8);
            piece.sides = kind === KIND.crystal ? 6 : 4; piece.bevel = 0.09 * size; piece.chip = kind === KIND.stone ? 0.2 * size : 0;
            if (kind === KIND.crystal) piece.tip = 0.4;
            paint(c1, c2, q);
            piece.seam = glow(0) * 0.7; piece.heart = glow(0) * 0.6; piece.dark = 0.45;
            put(piece);
          }
        }
        if (off < gap * 5) stood(px, level, z, (lie.room ? 1.6 : 2.7) * max(out, 0.05));
        const shine = (since > 0 ? exp(-since * 2.3) : 0) * power * 1.1 * come * clamp((gap * 7 - off) / (gap * 4));
        lamp(px + fx * 3.4, level - root + (lie.room ? 1.6 : 3.4), z, lie.room ? 4.5 : 7, c1, shine);
      }
      if (joined && tops.length === 2) {
        const [a, b] = tops;
        const there = min(a[3], b[3]);
        const since = hit.since - (max(cam.z - a[2], 0) / gap) * 0.055;
        const head = since * 2.4;
        const c1 = mod(no, 2) ? c : d;
        const rise = lie.room ? lie.b * 0.4 : 5;
        thread(28, 0.5, (share, w) => {
          const arc = sin(share * Math.PI);
          const p = blow(since - abs(share - 0.5) * 0.3) * hit.k * calm;
          w[0] = lerp(a[0], b[0], share); w[1] = lerp(a[1], b[1], share) + arc * (rise + p * 1.2); w[2] = lerp(a[2], b[2], share) + sin(share * 14 + t * 2) * 0.16 * arc;
          const far = hypot(w[0] - eye.x, w[1] - eye.y, w[2] - eye.z); // (it is not there before the eye)
          const some = there * smooth((far - LENS.tube) / LENS.tube);
          w[3] = (lie.room ? 0.2 : 0.38) * (1 + p * 0.5) * some;
          w[4] = c1.r; w[5] = c1.g; w[6] = c1.b;
          const run = exp(-((abs(share - 0.5) * 2 - 1 + head) ** 2) * 9);
          const ends = smooth(share * 14) * smooth((1 - share) * 14);
          w[7] = (0.12 + (since >= 0 ? exp(-since * 2.1) * 0.9 * hit.k * (0.5 + run) : 0)) * come * some * ends;
        }, 2, 1);
      }
    }
  }

  // ------------------------------------------------------------------ the crystals
  /** The sides of four clusters that follow each other: never four on one side, and never by turns for long, so each side has gaps of its own. */
  const SIDES = [[-1, 1, 1, -1], [1, -1, -1, 1], [-1, 1, -1, -1], [1, -1, 1, 1]];
  /** Where a cluster looks for ground that holds it, metres from the place its number says, and how far off at the most; and round a place, what tells a hole or a steep side. */
  const TRIES = [0, 5, -4, 9, 14, 20, 27];
  const FARTHEST = 38;
  const ROUND = [[2.5, 0], [-2.5, 0], [0, 2.5], [0, -2.5]];
  /** The numbers of a block as `clusterOf` keeps them: the way it leans (across, along), how far (radians), how long, how thick, how far from the middle its foot is, how much higher
   * the ground is there, its own number, how much lower the ground lies under its lower end. */
  const BLOCK = 9;
  /** The clusters that are there, each in the place its number gives it: one that is passed makes room for the one far ahead. */
  const clusters = Array.from({ length: 24 }, () => ({ no: NaN, z: 0, side: 1, off: 0, high: 0, deep: 0, n: 0, foot: 0, tied: false, from: NaN, rise: 0, free: 1, at: new Float64Array(WILD.most * BLOCK) }));
  const found = new Float64Array(TRIES.length);
  const sorted = new Float64Array(TRIES.length);
  /** How much longer a blow of the strength `p` drives the block `j`, the middle one the least; how strong a blow is at most. How deep a block stands in the ground, so that its lower end is
   * never seen, however far it leans. */
  const thrown = (j, len, p) => min(len * (j ? 0.42 : 0.2), 2.4) * p;
  const sunkOf = (thick, tilt) => min(thick * Math.tan(min(tilt, 1.2)) * 1.1 + 0.3 + thick * 0.4, 3.2);
  const HARDEST = 1.35;

  /** How much is wrong with a place: water, a hole or a steep side. */
  function trouble(lie, x, z) {
    const y = lie.stand(x, z);
    let bad = lie.wet(x, z) ? 20 : 0;
    for (const [dx, dz] of ROUND) bad += max(abs(lie.stand(x + dx, z + dz) - y) - 2.2, 0);
    return bad;
  }
  /** The distance from the way at which the ground holds a cluster: the one with the least against it, which is water, a hole, a steep side, or how far it is from where its number has it (in
   * a mirror that counts most: a cluster on top of a valley's side is not seen there). Where the way goes over water they stand along its shore, closer together than on open land, so that
   * what stands behind the shore does not hide them. */
  function seat(lie, z, side, off, least) {
    const x = lie.x(z);
    let shore = least;
    while (shore < 34 && lie.wet(x + side * shore, z)) shore += 1.5;
    if (shore > least && shore < 34) off = shore + 1 + max(off - least, 0) * 0.2;
    for (let i = 0; i < TRIES.length; i++) found[i] = lie.stand(x + side * clamp(off + TRIES[i], least, FARTHEST), z);
    sorted.set(found);
    const level = sorted.sort()[TRIES.length >> 1];
    let best = off;
    let least0 = Infinity;
    for (let i = 0; i < TRIES.length && least0 > 0; i++) {
      const at = clamp(off + TRIES[i], least, FARTHEST);
      const bad = trouble(lie, x + side * at, z) + max(abs(found[i] - level) - 6, 0) + abs(at - off) * (lie.folded ? 0.6 : 0.17);
      if (bad < least0) { least0 = bad; best = at; }
    }
    return best;
  }

  /** The cluster with the number `no`, worked out once: where it stands and what each of its blocks is. */
  function clusterOf(no, lie, by, step) {
    const c = clusters[mod(no, clusters.length)];
    if (c.no === no) return c;
    const r = (q) => own(no, s.seed, q);
    c.no = no;
    c.tied = false;
    c.free = 1;
    c.z = (no + 0.5 + (r(41) - 0.5) * WILD.loose) * step;
    c.side = SIDES[floor(own(floor(no / 4), s.seed, 42) * 4)][mod(no, 4)];
    // one of so many towers over the rest, never two in a row; one in six is knee-high
    const giants = max(floor(by.giant + 0.5), 3);
    const group = floor(no / giants);
    const giant = no - group * giants === floor(own(group, s.seed, 43) * (giants - 1));
    const u = r(44);
    const small = !giant && u < 0.18;
    const tall = lie.room ? min(ROWS.tall, lie.high * 1.05) : ROWS.tall;
    c.high = tall * (giant ? lerp(2, 2.6, r(45)) : small ? lerp(0.06, 0.2, r(45)) : u < 0.6 ? lerp(0.58, 1, r(45)) : lerp(1.05, 1.5, r(45)));
    // how far from the way: a small one stands near, a towering one far back, where no shot from beside the way comes close to it
    const raw = floor(r(46) * 3);
    const band = small ? 0 : giant ? (lie.room ? 1 + (raw & 1) : 2) : raw === floor(own(no + 1, s.seed, 46) * 3) ? (raw + 1) % 3 : raw;
    const clear = lie.room ? max(min(lie.wide * WILD.roomClear, WILD.clear), 2.2) : WILD.clear;
    const slim = (lie.room ? 0.155 : 0.14) * lerp(0.85, 1.4, r(51));
    c.foot = slim * c.high ** 0.8;
    if (lie.room) {
      const most = min(lie.wide * 0.84 * lie.free, lie.wide * 0.93 - c.foot * 1.2, 20);
      const least = min(max(min(lie.wide * 0.5, 9), clear + c.foot + 0.3), max(most, clear + c.foot)); // (a stout one in a narrow room stands as near the wall as its foot lets it)
      c.off = lerp(least, max(most, least), (band + r(47)) / 3);
    } else c.off = seat(lie, c.z, c.side, lerp(...(lie.airy ? WILD.air : WILD.off)[band], r(47)), clear + 3);
    c.deep = lie.floats && !lie.room ? lerp(...WILD.deep, r(56)) : 0;
    const x = lie.x(c.z) + c.side * c.off;
    const ground = lie.stand(x, c.z);
    // few or many, all round or like a fan, slim or stout
    // (of two that follow each other one has as many more as the other has fewer, so a view never holds more than its share)
    const lot = no & 1 ? 1 - own(no - 1, s.seed, 48) : r(48);
    c.n = min(max(WILD.few + floor(lot * (WILD.most - WILD.few + 1) * by.blocks), lie.floats ? WILD.few + 1 : WILD.few), WILD.most);
    let sum = c.off + ground;
    const fan = r(49) < 0.35;
    const a0 = r(50) * TAU;
    for (let j = 0; j < c.n; j++) {
      const [q1, q2, q3, q4] = [own(no * 9 + j, s.seed, 52), own(no * 9 + j, s.seed, 53), own(no * 9 + j, s.seed, 54), own(no * 9 + j, s.seed, 55)];
      let len = c.high * (j === 0 ? 1 : j === 1 ? lerp(0.5, 0.94, q1) : lerp(0.26, 0.74, q1)); // (the second is never much less, so two make a cluster and not a post)
      let tilt = min((j ? lerp(0.2, 1.05, q2) * (1.2 - 0.45 * (len / c.high)) : q2 * 0.24) * by.lean, 1.15);
      const a = fan ? a0 + (q3 - 0.5) * 2.4 : a0 + j * 2.4 + (q3 - 0.5) * 1.2;
      const thick = slim * len ** 0.8 * (j ? 1 + q4 * 0.35 : 1);
      let out = j ? c.foot * (0.55 + 0.6 * q4) : 0;
      let [ax, az] = [cos(a), sin(a)];
      // (how far beside the way its end is at the most: what would lean into the flight's way leans off it)
      const far = () => { const l = out * 1.4 + sin(min(tilt * 1.2, 1.4)) * (len + thrown(j, len, HARDEST)); return c.side * (x + ax * l - lie.x(c.z + az * l)); };
      if (far() - thick < clear) { ax = -ax; for (let i = 0; i < 12 && far() - thick < clear; i++) tilt *= 0.75; }
      if (lie.room) {
        // (it stays under the roof and off the wall, also as it is thrown)
        const fits = () => {
          const over = ground - lie.y(c.z) + cos(tilt) * (len + thrown(j, len, HARDEST));
          const [k, h] = [(far() + thick) / (lie.wide * 0.93), over / (lie.high * 0.93)];
          return lie.round ? k * k + h * h < 1 || (h < 0 && far() <= c.off) : k < 1 && h < 1;
        };
        for (let i = 0; i < 32 && !fits(); i++) { if (far() > c.off && tilt > 0.1) tilt *= 0.8; else if (far() > c.off && out > 0.1) out *= 0.7; else len *= 0.9; }
      }
      const at = j * BLOCK;
      const b = c.at;
      b[at] = ax; b[at + 1] = az; b[at + 2] = tilt; b[at + 3] = len; b[at + 4] = min(thick, slim * 1.35 * len ** 0.8 + 0.02); b[at + 5] = out;
      b[at + 6] = clamp(lie.stand(x + ax * out, c.z + az * out) - ground, -2, 2);
      b[at + 7] = q1;
      // (on a slope its lower end lies deeper, and there the ground may be lower still)
      b[at + 8] = 0;
      for (let i = 0; i < 3 && !lie.room; i++) {
        const under = out - sin(tilt) * (sunkOf(b[at + 4], tilt) + b[at + 8]);
        b[at + 8] = max(clamp(ground + b[at + 6] - lie.stand(x + ax * under, c.z + az * under), 0, 2.5) / max(cos(tilt), 0.45), b[at + 8]);
      }
      sum += b[at] + b[at + 2] + b[at + 3] + b[at + 6] + b[at + 8];
    }
    // (a place whose ground is not known yet is asked again)
    if (!Number.isFinite(sum)) { c.no = NaN; c.n = 0; c.at[3] = 0; }
    return c;
  }
  /** Where a cluster stands across the way. (A room may draw in as it goes over into its other form.) */
  const acrossOf = (c, lie) => lie.x(c.z) + c.side * (lie.room ? min(c.off, lie.wide * 0.84 * lie.free) : c.off);
  /** The tip of its middle block, `up` of the way out of the ground, into `tip`. */
  const tip = { x: 0, y: 0, z: 0 };
  function tipOf(c, lie, up) {
    const long = c.at[3] * up * 0.97;
    const out = sin(c.at[2]) * long;
    const x = acrossOf(c, lie);
    tip.x = x + c.at[0] * out; tip.y = lie.stand(x, c.z) - c.deep + cos(c.at[2]) * long; tip.z = c.z + c.at[1] * out;
    return tip;
  }

  /** Which cluster a tube comes from to this one, the last before it that is high enough (`from`, else no number), and how high it rises over both (`rise`). Told once, from the way's own height
   * and never from the eye's: a tube stays as it is however high the eye flies. */
  const BACK = 8;
  function tie(c, lie, by, step) {
    const least = lie.room ? WILD.roomTall : WILD.tall;
    c.from = NaN;
    c.tied = true;
    if (c.at[3] <= least) return;
    for (let no = c.no + 1; no <= c.no + BACK; no++) {
      const a = clusterOf(no, lie, by, step);
      if (a.no !== no) { c.tied = false; return; }
      if (a.at[3] <= least) continue;
      const { x: ax, y: ay, z: az } = tipOf(a, lie, 1);
      const { x: bx, y, z: bz } = tipOf(c, lie, 1);
      // over the way it leaves the flight room, a little to both sides too; beside it, and in space far under it, it only lifts a little
      const [u, v] = [ax - lie.x(az), bx - lie.x(bz)];
      const cross = u * v < 0 ? abs(u) / (abs(u) + abs(v)) : -1;
      const room = lie.room ? lie.high * 0.36 : WILD.over;
      const overAt = (share) => lie.way(lerp(az, bz, share)) + room - lerp(ay, y, share);
      if (cross < 0 || (lie.floats && !lie.room && overAt(cross) > 18)) c.rise = lie.room ? lie.high * 0.12 : 2.5;
      else {
        c.rise = lie.room ? lie.high * 0.3 : 5;
        for (let i = -1; i < 2; i++) { const share = clamp(cross + (i * (lie.room ? 1.5 : 2.5)) / (abs(u) + abs(v))); c.rise = max(c.rise, overAt(share) / max(sin(share * Math.PI), 0.25)); }
      }
      if (Number.isFinite(c.rise)) c.from = no; else c.tied = false;
      return;
    }
  }

  /** The eye, and how far beside the way it is, for `freeOf`, with the number of its picture and the seconds since the
   * one before, no number where nothing goes on from that; and the rod a thing is for it: its two ends and how thick it
   * is. */
  const eye = { x: 0, y: 0, z: 0, beside: 0, pic: NaN, dt: NaN };
  const rod = { x0: 0, y0: 0, z0: 0, x1: 0, y1: 0, z1: 0, r: 0 };
  /** The block `at` of a cluster as the hardest blow has it, so that a snare changes nothing in what the lens leaves of it: `deep` in the ground, `up` of the way out of it. */
  function rodOf(c, at, x, y, deep, up) {
    const b = c.at;
    const lean = b[at + 2];
    const long = (b[at + 3] + thrown(at, b[at + 3], HARDEST)) * up;
    const k = sin(lean);
    const dy = cos(lean);
    const from = b[at + 5] * 1.2 - k * deep;
    const to = b[at + 5] * 1.2 + k * long;
    rod.x0 = x + b[at] * from; rod.y0 = y - dy * deep; rod.z0 = c.z + b[at + 1] * from;
    rod.x1 = x + b[at] * to; rod.y1 = y + dy * long; rod.z1 = c.z + b[at + 1] * to;
    rod.r = b[at + 4] * 1.16 + long * lean * 0.1; // (with what the blow leans it out)
  }
  /** The eye as it is now, the same for two things of one picture. */
  function lookFrom({ cam, lie, pic = NaN, dt = NaN }) {
    if (pic !== eye.pic) {
      const far = hypot(cam.x - eye.x, cam.y - eye.y, cam.z - eye.z);
      eye.dt = pic === eye.pic + 1 && far < (dt > 0 ? LENS.cut[0] + LENS.cut[1] * dt : LENS.cut[2]) ? dt : NaN;
      eye.pic = pic;
    }
    eye.x = cam.x; eye.y = cam.y; eye.z = cam.z;
    eye.beside = cam.x - lie.x(cam.z);
  }
  /** What the picture shows of a body of which the lens leaves `free`: less at once, so that the eye is clear in time;
   * more only little by little, soft at both ends, as a spring that never swings over. `b` keeps it from one picture to
   * the next; a body that was not in the last one is there as `free` has it. */
  function backAgain(b, free) {
    const off = b.free - free;
    if (off < 0 && b.pic === eye.pic - 1 && eye.dt >= 0) {
      const k = (b.speed + LENS.back * off) * eye.dt;
      const fade = exp(-LENS.back * eye.dt);
      b.free = min(free + (off + k) * fade, free);
      b.speed = max((b.speed - LENS.back * k) * fade, 0);
    } else { b.free = free; b.speed = 0; }
    b.pic = eye.pic;
    return b.free;
  }
  /** How much of the rod is left for the lens, 0 to 1: the less the nearer the eye will pass it as it goes on along the way, and the sooner it is there. */
  function freeOf(lie, near = LENS.near, wide = LENS.wide) {
    const { x0, y0, z0, x1, y1, z1, r } = rod;
    const ahead = eye.z - max(z0, z1) - r;
    if (ahead > LENS.far) return 1;
    const ax = x0 - eye.x;
    const ay = y0 - eye.y;
    const az = z0 - eye.z;
    const bx = x1 - x0;
    const by = y1 - y0;
    const bz = z1 - z0;
    // how far off it is, and how near the eye will pass it
    const k = clamp(-(ax * bx + ay * by + az * bz) / max(bx * bx + by * by + bz * bz, 1e-6));
    const far = hypot(ax + bx * k, ay + by * k, az + bz * k) - r;
    const u0 = x0 - lie.x(z0) - eye.beside;
    const u1 = x1 - lie.x(z1) - eye.beside - u0;
    const q = clamp(-(u0 * u1 + ay * by) / max(u1 * u1 + by * by, 1e-6));
    const pass = hypot(u0 + u1 * q, ay + by * q) - r;
    const soon = (ahead - LENS.gone) / (LENS.far - LENS.gone);
    return smooth(max((pass - near) / wide, soon)) * smooth((far - LENS.least) / LENS.wide);
  }
  /** The rod from one place to another, `r` thick. */
  function rodFrom(x0, y0, z0, x1, y1, z1, r) {
    rod.x0 = x0; rod.y0 = y0; rod.z0 = z0;
    rod.x1 = x1; rod.y1 = y1; rod.z1 = z1;
    rod.r = r;
  }

  /** What a tube between two clusters reads: its two ends, how high it rises, where the roof of a room is over it (`roof`, `wall`, the way at both ends), its colour, how much of it is there (`k`) and how the light runs in it. */
  const link = { roof: 0, wall: 0, wa: 0, wb: 0, y: 0, ax: 0, ay: 0, az: 0, bx: 0, by: 0, bz: 0, rise: 0, k: 0, since: 0, late: 0, power: 0, calm: 1, come: 0, wide: 0, t: 0, c: null };
  const linked = (share, w) => {
    const l = link;
    const arc = sin(share * Math.PI);
    const since = l.since - share * l.late;
    const p = blow(since - share * 0.1) * l.power * l.calm;
    w[0] = lerp(l.ax, l.bx, share); w[1] = lerp(l.ay, l.by, share) + arc * (l.rise + p * 1.2); w[2] = lerp(l.az, l.bz, share) + sin(share * 14 + l.t * 2) * 0.16 * arc;
    if (l.roof > 0) w[1] = min(w[1], l.y + l.roof * sqrt(max(1 - ((w[0] - lerp(l.wa, l.wb, share)) / l.wall) ** 2, 0.1)));
    // (a flight that climbs may come through it: there it is thin and gives no light)
    const near = smooth((hypot(w[0] - eye.x, w[1] - eye.y, w[2] - eye.z) - LENS.tube) / LENS.tube);
    w[3] = l.wide * l.k * near * (1 + p * 0.5);
    w[4] = l.c.r; w[5] = l.c.g; w[6] = l.c.b;
    // (the light goes from the one that is lit first to the next)
    const run = exp(-((share - since * 2.4) ** 2) * 9);
    w[7] = (0.12 + (since >= 0 ? exp(-since * 2.1) * 0.9 * l.power * (0.5 + run) : 0)) * l.come * l.k * near * smooth(share * 14) * smooth((1 - share) * 14);
  };

  const inside = (x, z, lie) => (lie.room ? clamp(x, lie.x(z) - lie.wide * 0.93, lie.x(z) + lie.wide * 0.93) : x);

  function wild(o) {
    const { lie, cam, come, gone = 0, t, colours, hit, both, joined, calm, wild: by } = o;
    const reach = lie.room ? WILD.roomReach : lie.folded ? WILD.foldReach : WILD.reach;
    const gap = lie.room ? ROWS.roomGap : ROWS.gap;
    const step = reach / by.many;
    const power0 = min(hit.k, HARDEST);
    const first = floor((cam.z + WILD.behind) / step);
    const last = floor((cam.z - reach * (1 + WILD.grow)) / step);
    lookFrom(o);
    // it grows beyond the reach, all of them when they first come, the near ones first
    const grown = (off) => spring((come * 1.7 - (max(off, 0) / gap) * 0.07) * 1.6) * smooth((reach * (1 + WILD.grow) - off) / (reach * WILD.grow));
    for (let no = first; no >= last; no--) {
      const c = clusterOf(no, lie, by, step);
      const { z, side } = c;
      const off = cam.z - z;
      const late = max(off, 0) / gap;
      const up = grown(off);
      const stays = leftOf(gone, own(no, s.seed, 57));
      if (up <= 0.01 || stays <= 0.004 || c.no !== no || off < -WILD.behind) continue;
      const x = acrossOf(c, lie);
      const foot = lie.stand(x, z) - c.deep;
      if (!Number.isFinite(foot)) continue;
      // the light goes down the way from one to the next, from side to side with each hit
      const mine = both || mod(hit.n, 2) === (side > 0 ? 1 : 0);
      const since = hit.since - late * 0.055;
      const power = (mine ? 1 : 0.25) * power0 * stays;
      const c1 = mine ? colours[0] : colours[1];
      const c2 = mine ? colours[2] : colours[0];
      for (let j = 0; j < c.n; j++) {
        const at = j * BLOCK;
        const ax = c.at[at];
        const az = c.at[at + 1];
        const thick = c.at[at + 4];
        const q = c.at[at + 7];
        const p = blow(since - j * 0.05) * power * calm;
        const g = (0.05 + (since > j * 0.05 ? exp(-(since - j * 0.05) * 2.3) : 0) * power * 1.1) * come;
        // the blow drives it out of the ground along its own way, and away from the others
        const tilt = c.at[at + 2] * (1 + p * 0.14);
        const whole = (c.at[at + 3] + thrown(j, c.at[at + 3], p)) * up;
        const deep = lie.floats ? thick * 0.7 : sunkOf(thick, tilt) + c.at[at + 8];
        const k = sin(tilt);
        const dy = cos(tilt);
        const root = c.at[at + 5] * (1 + p * 0.3);
        // (before the eye it goes back to its root, and what is in the ground with it: on a slope that would hang in the air)
        const y = foot + c.at[at + 6];
        rodOf(c, at, x, y, deep, up);
        const free = freeOf(lie) * stays;
        if (!j) c.free = free;
        if (free <= 0.004) continue;
        const high = whole * free;
        const some = min(free * 2, 1);
        const sunk = deep * some;
        const out = root + (k * (high - sunk)) / 2;
        fresh(q, KIND.crystal);
        stand(ax * k, dy, az * k, q * 9 + j);
        piece.x = inside(x + ax * out, z, lie); piece.z = z + az * out; piece.y = y + (dy * (high - sunk)) / 2;
        piece.hx = piece.hz = thick * (0.4 + 0.6 * min(up, 1)) * (0.2 + 0.8 * some); piece.hy = (high + sunk) / 2;
        piece.sides = 6;
        piece.bevel = min(0.04, thick * 0.12);
        piece.tip = clamp((thick * (1.5 + q * 1.5)) / (high + sunk), 0.06, 0.42);
        piece.narrow = 0.06 + q * 0.12;
        piece.foot = clamp(sunk / (high + sunk), 0.05, 0.45); // (what is in the ground runs to a point: where nothing hides it they grow out of one short root)
        paint(c1, c2, q);
        piece.heart = g * 0.62; piece.seam = g * 0.8; piece.down = g * 0.7; piece.dark = 0.15;
        put(piece);
      }
      if (c.n < WILD.most - 1) {
        // a splinter lies at its foot, and jumps with it
        const q = own(no * 4, side, 11);
        const a = q * TAU;
        const w = clamp(c.high * 0.045, 0.08, 0.5) * (0.6 + q * 0.6) * min(up, 1);
        const p = blow(since - 0.03 - q * 0.12) * power * calm;
        const far = c.foot * (1.8 + q * 1.3) + w;
        fresh(q, KIND.crystal);
        piece.x = x + (c.off - far < WILD.clear + 1 || lie.room ? side * -abs(cos(a)) * min(far, c.off * 0.2) : cos(a) * far); piece.z = z + sin(a) * far;
        piece.y = lie.stand(piece.x, piece.z) - c.deep + w * 0.25 + p * (0.8 + q * 1.6) * min(w * 2.5, 1);
        stand(cos(a * 3) * 0.8, 1, sin(a * 3) * 0.8, q * 9 + p * 2);
        rod.x0 = rod.x1 = piece.x; rod.y0 = rod.y1 = piece.y; rod.z0 = rod.z1 = piece.z; rod.r = w * 1.7;
        const free = freeOf(lie) * stays;
        piece.hx = w * free; piece.hz = w * free * 0.8; piece.hy = w * free * 1.7;
        piece.sides = 6; piece.bevel = w * free * 0.2; piece.tip = 0.4;
        paint(c1, c2, q);
        const g = (0.05 + (since > 0 ? exp(-since * 2.3) : 0) * power * 1.1) * come;
        piece.seam = g * 0.7; piece.heart = g * 0.6; piece.dark = 0.45;
        if (free > 0.02) put(piece);
      }
      // its shade on the ground and the light it throws there, less the farther off it is
      if (off < gap * 5) stood(x, foot, z, clamp(c.foot * 2.6, 0.8, 4) * max(stays, 0.05));
      const lit = (since > 0 ? exp(-since * 2.3) : 0) * power * 1.1 * come * clamp((gap * 4 - off) / gap) * clamp(c.high / 5, 0.3, 1);
      if (lit > 0) lamp(x - side * 3, foot + (lie.room ? 1.6 : 3), z, lie.room ? 4.5 : 7, c1, lit);
      if (!joined || off > reach * WILD.tube) continue;
      // a tube of gas from tip to tip, on from the last one that is high enough
      if (!c.tied) tie(c, lie, by, step);
      const a = Number.isNaN(c.from) ? null : clusterOf(c.from, lie, by, step);
      if (!a || a.no !== c.from) continue;
      const l = link;
      const upA = grown(cam.z - a.z);
      ({ x: l.ax, y: l.ay, z: l.az } = tipOf(a, lie, upA));
      ({ x: l.bx, y: l.by, z: l.bz } = tipOf(c, lie, up));
      l.wa = lie.x(l.az);
      l.wb = lie.x(l.bz);
      l.roof = lie.room ? lie.high * 0.9 : 0;
      l.wall = lie.round ? lie.wide : 1e4;
      l.y = lie.room ? lie.y(z) : 0;
      l.rise = c.rise * min(up, 1);
      l.late = max((l.az - l.bz) / gap, 0) * 0.055;
      l.since = since + l.late;
      l.power = hit.k; l.calm = calm; l.come = come; l.t = t;
      // (it comes thin, and is gone where the lens has taken one of its ends)
      l.k = smooth((reach * WILD.tube - off) / (reach * 0.15)) * min(up, 1) * min(upA, 1) * min(a.free, c.free);
      l.wide = lie.room ? 0.2 : 0.38;
      l.c = side > 0 ? colours[0] : colours[1];
      if (l.k > 0.01 && Number.isFinite(l.ay + l.by)) thread(28, 0.5, linked, 2, 1.4);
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
  /** The ball of mirrors (./arc-ball-draw.js draws it: `skin`) and the cap it would hang by: it hangs upright, turns slowly and goes on a little with every beat. `faces` how far it leans so that
   * the eye has its middle rows before it, from wherever that looks at it: 0 not at all, 1 all the way. */
  function mirrored(sz, q, t, beat, { skin, faces = 0, g = null }) {
    const whole = floor(beat);
    const { x, y, z } = piece;
    const [dx, dy, dz] = faces ? [x - g.x, y - g.y, z - g.z] : [0, 0, 0];
    const k = faces * (dy / (dx * dx + dy * dy + dz * dz || 1));
    stand(sin(q * 20) * 0.06 - dx * k, 1 - dy * k, cos(q * 20) * 0.06 - dz * k, 0);
    turn(0, 1, 0, t * 0.16 + q * TAU + (whole + spring((beat - whole) * 1.5)) * 0.3);
    const narrow = skin(x, y, z, sz, piece);
    const { qx, qy, qz, qw } = piece;
    piece.kind = KIND.metal; piece.sides = 24; piece.hx = piece.hz = sz * 0.13; piece.hy = sz * 0.07; piece.bevel = sz * 0.02; piece.up = piece.seam = piece.heart = 0;
    const [cx, cy, cz] = [2 * (qx * qy - qw * qz) * sz * 1.03, (1 - 2 * (qx * qx + qz * qz)) * sz * 1.03, 2 * (qy * qz + qw * qx) * sz * 1.03];
    const less = narrow ? cx * narrow[0] + cy * narrow[1] + cz * narrow[2] : 0;
    piece.x = x + cx - less * (narrow?.[0] ?? 0); piece.y = y + cy - less * (narrow?.[1] ?? 0); piece.z = z + cz - less * (narrow?.[2] ?? 0);
    put(piece);
  }
  /** Three rings inside each other round a small burning ball, each hung in the one before it; with every beat another one steps on, and the light runs round them. */
  function gyro(sz, q, t, beat, c1, c2, light, all, bass, big) {
    const whole = floor(beat);
    const part = spring((beat - whole) * 1.3);
    stand(sin(q * 20) * 0.35, 1, cos(q * 20) * 0.35, q * TAU);
    piece.kind = KIND.ring;
    for (let j = 0; j < 3; j++) {
      const no = floor((whole - j) / 3) + (mod(whole, 3) === j ? part : 1); // how often this one has stepped
      turn(j % 2 ? 0 : 1, 0, j % 2 ? 1 : 0, no * 1.05 + t * (0.1 + j * 0.05) * (j % 2 ? -1 : 1) + q * 9);
      piece.hx = sz * (1.06 - j * 0.24); piece.hy = sz * (0.15 - j * 0.015); piece.hz = sz * 0.055;
      paint(j % 2 ? c2 : c1, c1, 0.1);
      piece.up = mod((j % 2 ? -1 : 1) * beat * 0.25 + q + j * 0.31, 1); piece.heart = light; piece.seam = all;
      big(piece);
    }
    piece.kind = KIND.drop; piece.hx = piece.hy = piece.hz = sz * 0.2; piece.up = piece.seam = 0; piece.heart = 0.5 + bass * 1.4;
    paint(c1, c2, 0.3);
    put(piece);
  }
  // How far round the stones have gone, in steps: each hit moves them on by one from where they are, whatever it is counted by (bars, beats, every other beat). `at` the beat of the last one,
  // `from` where it found them and `to` where it sends them; `was`, `from0` the same of the one before it, `gap` beats earlier, for what follows late.
  const walk = { at: NaN, pos: 0, from: 0, to: 0, was: 0, from0: 0, gap: 4 };
  const stride = (x) => { const v = x * 0.85; return spring((v * v) / (v + 0.12)); }; // (it takes them a moment to start: they are heavy)
  function walkOn(pos, hit) {
    if (abs(pos - walk.pos) > 1) walk.at += pos - walk.pos; // (the count itself slips)
    walk.pos = pos;
    const at = pos - hit.since;
    if (!(abs(walk.at) < 1e9)) Object.assign(walk, { at, from: hit.n - 1, to: hit.n, was: hit.n - 2, from0: hit.n - 1, gap: 4 });
    else if (at > walk.at + 0.5) {
      const gap = at - walk.at;
      const from = lerp(walk.from, walk.to, stride(gap));
      Object.assign(walk, { at, was: walk.from, from0: walk.to, gap, from, to: walk.to + 1 });
    }
  }
  function moons(o, big) {
    const { build, lie, come, t, colours, hit, kick, beat, bass, ring: g, first, skin = null } = o;
    const [c, d, e] = colours;
    const kind = KIND[build] ?? KIND.ring; // (a gyroscope is three rings)
    const one = kind === KIND.mirror; // (there is one ball of mirrors, and it is large: `o.skin` draws it)
    const many = one ? 1 : o.many;
    const by = one ? MIRRORED : MOONS;
    const flash = max(exp(-hit.since * 1.5) * min(hit.k, 1.35), first);
    // a ring round the middle of the picture that starts behind the centre piece and leans away from the eye: under it at its nearest, over it far behind
    const size = min(g.near * g.lens * by.share, lie.room ? min(lie.high * by.roomShare, by.roomMost) : by.most);
    const from = g.near + size * (lie.room ? 1 : one ? by.behind : 1.3);
    const deep = from * (lie.room ? by.roomDeep : by.deep);
    // (it comes in from outside, and goes back there; in a room it has the walls for that)
    const out = 1 + (lie.room ? 0.1 : 0.5) * (1 - spring(come * 1.4));
    const wide = one ? by.wide : MOONS.wide;
    const tall = one ? by.tall : MOONS.tall;
    const r = wide * g.aspect * g.lens * (from + deep);
    const crowd = many > 3; // (more of them are smaller, with fewer chips)
    const small = crowd ? 0.82 : 1;
    const wall = lie.room ? max(lie.wide * 0.95 * lie.free - size * 1.25, 0.5) : 1e4;
    const roof = lie.room ? max(lie.high * 0.95 * lie.free - size * 1.25, 0.5) : 1e4;
    const spotOf = (a, w) => {
      const y = sin(a);
      const far = from + (1 - y) * deep;
      const across = cos(a) * wide * g.aspect * g.lens * far * out;
      const high = (-y * tall * out + sin(a * 2 + 0.7) * 0.03) * g.lens * far;
      w.x = g.x + g.dx * far + g.rx * across + g.ux * high; w.y = g.y + g.dy * far + g.uy * high + g.lift; w.z = g.z + g.dz * far + g.rz * across + g.uz * high;
      w.tight = 1;
      if (lie.room) {
        const mx = lie.x(w.z);
        const my = lie.y(w.z);
        w.tight = max(hypot((w.x - mx) / wall, (w.y - my) / roof), 1);
        w.x = mx + (w.x - mx) / w.tight; w.y = my + (w.y - my) / w.tight;
      }
      return w;
    };
    /** How far round they are `late` beats after the others: on each bar's one they step on and swing a little past. */
    walkOn(beat, hit);
    const turned = (late) => { const x = beat - walk.at - late; return x >= 0 ? lerp(walk.from, walk.to, stride(x)) : lerp(walk.was, walk.from0, stride(x + walk.gap)); };
    const share = TAU / many;
    for (let i = 0; i < many; i++) {
      const q = own(i, 3, 12);
      let base = i * share + t * 0.055;
      if (one) { const high = by.high + sin(t * 0.13 + q * TAU) * by.sways; base = o.left ? Math.PI + high : -high; }
      const c1 = [c, d, e][i % 3];
      const c2 = [d, e, c][i % 3];
      const grow = spring(come * 1.6 - i * 0.1) * (1 + 0.3 * first);
      if (grow <= 0.01) continue;
      let sz = size * small * (i % 2 ? 0.72 : 1) * (0.9 + q * 0.2) * grow;
      // (the one ball goes on with a bar and back with the next)
      const a = base + (one ? (abs(mod(turned(0), 2) - 1) - 0.5) * by.step * 2 : (turned(i * 0.07) * share) / 2);
      spotOf(a, piece0);
      // Where the ground or the walls leave it no way round the middle of the picture it goes as a moon does: it grows small on one side, is gone, and comes up on the other.
      let lifted = 0;
      let up = 1;
      if (!lie.room && !lie.airy) lifted = max(lie.floor(piece0.x, piece0.z) + sz * 1.2 - piece0.y, 0);
      piece0.y += lifted;
      const x = piece0.x - g.x;
      const y = piece0.y - g.y;
      const z = piece0.z - g.z;
      const deep1 = max(x * g.dx + y * g.dy + z * g.dz, 1);
      if (!one && (lie.room || !lie.airy)) {
        const half = deep1 * g.lens;
        const off = hypot((x * g.rx + z * g.rz) / (half * g.aspect), (x * g.ux + y * g.uy + z * g.uz) / half) / min(wall / (half * g.aspect * 0.62), 1); // (how far from the middle, or of what a narrow room has)
        up = lerp(1, smooth((off - 0.3) / 0.32), lie.room ? smooth((piece0.tight - 1) / 0.4) : smooth(lifted / sz));
      }
      sz = min(sz, deep1 * g.now * by.seen); // (where the eye dives at one it does not fill the picture)
      if (up < 0.03) continue;
      sz *= up;
      fresh(q, kind);
      const k = (0.22 + flash * 1.5) * come;
      piece.x = piece0.x; piece.y = piece0.y; piece.z = piece0.z;
      if (one && g.close > 0) nearer(lie, g, sz, x * g.rx + z * g.rz);
      if (one && o.inside) sz = o.inside(piece, sz);
      paint(c1, c2, 0.15);
      if (kind === KIND.ring) gyro(sz, q, t, beat, c1, c2, (0.35 + flash * 0.9) * come, exp(-hit.since * 2.2) * min(hit.k, 1.35) * come, bass, big);
      else if (one) mirrored(sz, q, t, beat, { skin, faces: o.faces, g });
      else {
        stand(sin(q * 20) * 0.5, 1, cos(q * 20) * 0.5, 0);
        turn(0, 1, 0, t * (0.22 + q * 0.2) + turned(i * 0.07) * 1.3);
        turn(1, 0, 0, sin(t * 0.17 + q * 7) * 0.5);
        if (kind === KIND.crystal) { piece.hx = piece.hz = sz * 0.92; piece.hy = sz * 1.32; piece.sides = 8; piece.foot = 0.52; piece.tip = 0.33; piece.tipR = 0.5; piece.twist = 0.7; piece.bevel = 0.02 * sz; }
        else if (kind === KIND.glass) piece.hx = piece.hy = piece.hz = sz * 0.96;
        else if (kind !== KIND.metal) { piece.kind = KIND.rock; piece.hx = sz * 1.12; piece.hy = sz * (0.9 + q * 0.2); piece.hz = sz; }
        piece.heart = kind === KIND.glass ? (0.12 + bass * 0.75 + flash * 0.2) * come : k * 0.8;
        piece.seam = piece.kind === KIND.rock ? 0.28 + k * 1.2 : 0.04 + k * 0.7;
        if (kind === KIND.metal) shells(sz, k, blow(hit.since - i * 0.07) * min(hit.k, 1.35), big); else big(piece);
      }
      if (!one) lamp(piece0.x, piece0.y, piece0.z, 4.5, c1, (kind === KIND.glass ? 0.25 + bass * 0.85 : flash * 0.95) * come);
      if (one) continue;
      // what follows it: chips that are left behind by the step and catch up
      const n = crowd ? MOONS.wake - 2 : MOONS.wake;
      for (let j = 0; j < n; j++) {
        const q1 = own(i * 11 + j, 5, 13);
        const late = i * 0.07 + 0.1 + (j / n) * 0.42;
        const back = a0(j, n, q1, sz, r);
        spotOf(base + (turned(late) * share) / 2 - back, piece0);
        piece0.y += lifted;
        fresh(q1, kind === KIND.rock ? KIND.stone : kind === KIND.ring ? KIND.metal : kind);
        const wide = sz * (0.34 - (j / n) * 0.2) * (0.7 + q1 * 0.6) * (kind === KIND.glass ? 0.75 : kind === KIND.ring ? 0.5 : 1);
        const swing = sz * (0.35 + q1 * 0.55);
        const b = q1 * TAU + t * (0.4 + q1 * 0.5);
        piece.x = piece0.x + cos(b) * swing * g.rx; piece.y = piece0.y + sin(b) * swing; piece.z = piece0.z + cos(b) * swing * g.rz;
        stand(cos(q1 * 30), sin(q1 * 17), sin(q1 * 30), t * (0.6 + q1) + turned(late) * 2.2);
        piece.hx = wide; piece.hz = wide * (kind === KIND.glass ? 1 : 0.8); piece.hy = wide * (kind === KIND.crystal ? 1.7 : 1);
        piece.sides = kind === KIND.crystal ? 6 : 4; piece.bevel = wide * 0.22; piece.chip = wide * 0.3;
        if (kind === KIND.crystal) { piece.tip = 0.35; piece.foot = 0.35; }
        paint(c1, c2, q1);
        piece.heart = kind === KIND.glass ? (0.1 + bass * 0.5) * come : k * 0.8; piece.seam = k;
        put(piece);
      }
      // and sparks along the way it came
      thread(20, 0.5, (back, w) => {
        const late = i * 0.07 + back * 0.35;
        spotOf(base + (turned(late) * share) / 2 - back * share * (crowd ? 0.8 : 0.6), spotAt);
        w[0] = spotAt.x; w[1] = spotAt.y + lifted; w[2] = spotAt.z;
        w[3] = sz * (0.62 - back * 0.3);
        w[4] = lerp(c1.r, c2.r, back); w[5] = lerp(c1.g, c2.g, back); w[6] = lerp(c1.b, c2.b, back);
        w[7] = (1 - back) ** 1.5 * (0.16 + flash * 0.95) * come;
      }, 4, r * share * 0.03);
    }
    if (kind === KIND.mirror) spots(lie, g, t, colours, kick, come);
  }
  /** The spots of light the mirrors throw on the ground, or on a room's walls: they wander, and on every kick each jumps to another place. Three of them, so that one lamp is left to the others. Nothing is there to throw them on in the open air. */
  function spots(lie, g, t, colours, kick, come) {
    if (lie.airy && !lie.room) return;
    const go = 1 - exp(-kick.since * 7);
    const k = (0.8 + exp(-kick.since * 1.6) * min(kick.k, 1.35) * 1.3) * come;
    for (let j = 0; j < 3; j++) {
      const q = (m) => lerp(own(j, kick.n - 1, m), own(j, kick.n, m), go);
      const z = g.z - 11 - q(31) * 27;
      const side = q(32) * 2 - 1 + sin(t * 0.5 + j * 2.1) * 0.12;
      if (lie.room) {
        const a = side * 2.6;
        lamp(lie.x(z) + sin(a) * lie.wide * 0.96, lie.y(z) - cos(a) * lie.high * 0.96, z, 0.95, colours[j], k, true);
      } else {
        const x = lie.x(z) + side * 19;
        lamp(x, lie.floor(x, z) + 0.2, z, 1.05, colours[j], k, true);
      }
    }
  }
  /** The ball as the eye sees it from near: `g.close` of the way to a place right before it, `side` of the middle as it is now. */
  function nearer(lie, g, sz, side) {
    const [large, beside, over] = MIRRORED.close;
    const k = smooth(g.close);
    const far = sz / (large * g.now);
    const across = (side < 0 ? -1 : 1) * beside * g.aspect * g.now * far;
    const high = over * g.now * far;
    const [x, z] = [g.x + g.dx * far + g.rx * across + g.ux * high, g.z + g.dz * far + g.rz * across + g.uz * high];
    const y = g.y + g.dy * far + g.uy * high;
    piece.x = lerp(piece.x, x, k);
    piece.y = lerp(piece.y, lie.room || lie.airy ? y : max(y, lie.floor(x, z) + sz * 1.12), k);
    piece.z = lerp(piece.z, z, k);
  }
  const piece0 = { x: 0, y: 0, z: 0, tight: 1 };
  /** How far behind its stone the `j`th chip of `n` follows, round the ring. */
  const a0 = (j, n, q, sz, r) => ((1.25 + (j / n) * 2.6 + q * 0.4) * sz) / r;

  return { reset, arches, rows, moons };
}
