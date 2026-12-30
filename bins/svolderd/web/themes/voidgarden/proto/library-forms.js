/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The library's four forms (kind-library.js draws them): their numbers, what the song sets of them when a visit is made, and the solid shapes
// that only one of them has. Pure of the GPU: shapes and numbers.
//
//   FORMS          the forms with the music that brings each (./forms.js)
//     hall         two walls of books, a vault with a skylight: the grand one
//     flooded      the hall with dark water in it: the lamps and the books stand in it upside down, books float
//     ruin         the hall open to the sky: broken walls, single arches, trees that have grown up through it, books on the floor
//     tower        a round well of books that the flight winds up through, toward the light
//   ROOM, SHAFT    the numbers of the hall and of the tower, units
//   sizesOf(mood)  what the song sets: `{ back, rows, r, m, tight, tall }`: how far off the walls stand (the bass), how many shelves (how bright it
//                  is), the tower's radius (the bass) and its books a ring, whether columns stand close (the drums), the tree's size (the notes)
//   treeSide       which side the tree of a place stands on, the same numbers as the shader's
//   shapes(kit)    `{ tree(size), leaves(size), ivy(back), reach(size), arch(back, spring), tower(r), door() }`: the shapes, as parts for `kit.merge`

import { hashStr, mulberry } from '../rng.js';
import { clamp, lerp } from '../num.js';
import { ALL, geometryOf } from '../shapes.js';

export const FORMS = Object.freeze({
  hall: Object.freeze({ by: Object.freeze({ loud: 0.9, dense: 0.8 }) }),
  flooded: Object.freeze({ by: Object.freeze({ bass: 0.95, hum: 0.9, tempo: 0.15 }) }),
  ruin: Object.freeze({ by: Object.freeze({ dense: 0.1, loud: 0.15, minor: 0.85 }) }),
  tower: Object.freeze({ by: Object.freeze({ tempo: 0.9, bright: 0.75 }) }),
});

const TAU = Math.PI * 2;
export const ROOM = Object.freeze({ floor: -11, deep: 2.3, shelf: 3.1, crown: 7, bay: 24, book: 0.8 });
/** The tower's shelves are `shelf` apart along the flight; the well's middle winds round the flight line `off` units out, once in `turn` units. */
export const SHAFT = Object.freeze({ shelf: 3, off: 1.7, turn: 260, stair: 2.5, gallery: 2.5 });
/** A tree every so many units, on the one side or the other. */
export const TREE = 84;
/** What grows on the ruin's shelves: the number of its first group of leaves, and how many strands hang from a bay of the gallery on a side. */
export const IVY = Object.freeze({ from: 1000, strands: 18, high: 32 });
/** Where the door between the hall and the tower stands open: the radius of its opening. */
export const DOOR = 12;

export function sizesOf(mood) {
  const r = lerp(15.2, 18, mood.bass);
  return {
    back: lerp(14, 17, mood.bass), rows: 8 + Math.round(3 * mood.bright), r, m: Math.round((TAU * r) / ROOM.book), tight: mood.dense > 0.55, tall: lerp(0.86, 1.2, mood.tune),
  };
}

/** The middle of the well at `z`: x and y from the flight's axis. */
export const middleAt = (z) => { const a = (z / SHAFT.turn) * TAU; return [SHAFT.off * Math.cos(a), SHAFT.off * Math.sin(a)]; };

export const treeSide = (kit, z) => (kit.rndJs(Math.floor(z / TREE + 0.5), 203) > 0.5 ? 1 : 0);

/** A tube along the points `[x, y, z, r]`, `sides` round, its bark in ridges as deep as `rough` of its radius. */
function limb(T, points, sides, rough, random) {
  const n = points.length;
  const position = []; const normal = []; const index = [];
  let ux = 1; let uy = 0; let uz = 0;
  const knots = Array.from({ length: sides }, () => 1 + (random() - 0.5) * rough * 2);
  for (let i = 0; i < n; i++) {
    const a = points[Math.max(0, i - 1)]; const b = points[Math.min(n - 1, i + 1)];
    let tx = b[0] - a[0]; let ty = b[1] - a[1]; let tz = b[2] - a[2];
    const l = Math.hypot(tx, ty, tz) || 1; tx /= l; ty /= l; tz /= l;
    const d = ux * tx + uy * ty + uz * tz;
    ux -= tx * d; uy -= ty * d; uz -= tz * d;
    let m = Math.hypot(ux, uy, uz);
    if (m < 1e-3) { ux = -ty; uy = tx; uz = 0; m = Math.hypot(ux, uy, uz) || 1; if (m < 1e-3) { ux = 1; m = 1; } }
    ux /= m; uy /= m; uz /= m;
    const vx = ty * uz - tz * uy; const vy = tz * ux - tx * uz; const vz = tx * uy - ty * ux;
    for (let k = 0; k <= sides; k++) {
      const w = (k / sides) * TAU + i * 0.09;
      const c = Math.cos(w); const s = Math.sin(w);
      const r = points[i][3] * (knots[k % sides] + (random() - 0.5) * rough * 0.4 * (k % sides ? 1 : 0));
      const x = ux * c + vx * s; const y = uy * c + vy * s; const z = uz * c + vz * s;
      position.push(points[i][0] + x * r, points[i][1] + y * r, points[i][2] + z * r);
      normal.push(x, y, z);
    }
  }
  const row = sides + 1;
  for (let i = 0; i + 1 < n; i++) for (let k = 0; k < sides; k++) { const a = i * row + k; index.push(a, a + 1, a + row, a + 1, a + row + 1, a + row); }
  return geometryOf(T, { position, normal }, index);
}

/** The skeleton of a tree: its limbs as points `[x, y, z, r]` and the places of its leaves. It stands at 0 at the foot of the right wall and leans over
 * the hall (to -x). */
function skeleton(size) {
  const random = mulberry(hashStr('library-tree'));
  const r2 = () => random() * 2 - 1;
  const limbs = []; const tips = [];
  const trunk = [];
  const high = 25 * size;
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    trunk.push([-(t ** 2.1) * 9.5 + 0.35 * Math.sin(t * 9), -0.6 + t * high, 1.6 * Math.sin(t * 5.2 + 0.6) * t, lerp(1.55, 0.5, t ** 0.7) * size + 0.9 * Math.exp(-t * 17)]);
  }
  limbs.push([trunk, 12, 0.16]);
  const at = (list, t) => { const f = t * (list.length - 1); const i = Math.min(list.length - 2, Math.floor(f)); return list[i].map((v, k) => lerp(v, list[i + 1][k], f - i)); };
  const branch = (from, dir, long, r, steps, bow) => {
    const list = [];
    let [x, y, z] = from;
    let [dx, dy, dz] = dir;
    for (let i = 0; i <= steps; i++) {
      // (what hangs over the flight stays above it)
      y = Math.max(y, 19.5 * clamp((-3.1 - x) / 2.5) ** 0.5);
      list.push([x, y, z, lerp(r, r * 0.22, (i / steps) ** 0.8)]);
      const l = Math.hypot(dx, dy, dz) || 1;
      const k = long / steps;
      x += (dx / l) * k; y += (dy / l) * k; z += (dz / l) * k;
      dx += r2() * 0.3; dy += r2() * 0.22 + bow; dz += r2() * 0.3;
    }
    return list;
  };
  const crown = 13;
  for (let i = 0; i < crown; i++) {
    const t = 0.52 + (0.48 * (i + 0.5)) / crown;
    const from = at(trunk, t);
    const a = i * 2.39996 + 0.4;
    const main = branch(from, [Math.cos(a) * 1.1 - 0.35, 0.35 + 0.5 * random(), Math.sin(a) * 1.3], lerp(13.5, 7, (t - 0.52) / 0.48) * size, from[3] * 0.55, 7, 0.07);
    limbs.push([main, 7, 0.1]);
    for (let j = 0; j < 5; j++) {
      const u = 0.3 + (0.7 * (j + random())) / 5;
      const p = at(main, u);
      const b = a + r2() * 1.5;
      const twig = branch(p, [Math.cos(b), 0.15 + 0.6 * random(), Math.sin(b)], (2.6 + 2.6 * random()) * size, p[3] * 0.55, 4, 0.02);
      limbs.push([twig, 5, 0.08]);
      tips.push(at(twig, 0.55), at(twig, 1));
    }
    tips.push(at(main, 1));
  }
  // its roots run over the floor and up the shelves
  for (let i = 0; i < 9; i++) {
    const a = Math.PI * (0.42 + (1.16 * (i + 0.5)) / 9) + r2() * 0.12;
    const long = 4.5 + 4.5 * random();
    const list = [];
    for (let k = 0; k <= 9; k++) {
      const t = k / 9; const d = 0.7 + t * long;
      const w = a + 0.24 * Math.sin(t * 7 + i);
      list.push([Math.cos(w) * d, 1.15 * Math.exp(-t * 7) + 0.05 + 0.12 * Math.sin(t * 9 + i) * (1 - t), Math.sin(w) * d, lerp(0.62, 0.1, t ** 0.6)]);
    }
    limbs.push([list, 7, 0.14]);
  }
  return { limbs, tips };
}

/** Leaves as one shape, each folded along its rib: `at` where it begins, `along` the way it points, `face` about the way it looks. */
function foliage(T, spots, random) {
  const n = spots.length;
  const position = new Float32Array(n * 15); const normal = new Float32Array(n * 15); const part = new Float32Array(n * 5); const index = new Uint32Array(n * 12);
  const unit = (x, y, z) => { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  spots.forEach(({ at, along, face, long, group, tone = random() * 0.98 }, i) => {
    const y = unit(...along);
    const x = unit(...cross(y, unit(face[0] + (random() - 0.5) * 0.9, face[1] + (random() - 0.5) * 0.9, face[2] + (random() - 0.5) * 0.9)));
    const up = unit(...cross(x, y));
    const wide = long * 0.36;
    const put = (o, u, w, f) => { for (let q = 0; q < 3; q++) position[(i * 5 + o) * 3 + q] = at[q] + y[q] * u * long + x[q] * w * wide + up[q] * f * long; };
    put(0, 0, 0, 0); put(1, 0.45, -1, 0.1); put(2, 0.45, 1, 0.1); put(3, 1, 0, -0.08); put(4, 0.5, 0, 0);
    for (let o = 0; o < 5; o++) {
      const side = o === 1 ? 0.45 : o === 2 ? -0.45 : 0;
      const m = unit(up[0] + x[0] * side, up[1] + x[1] * side, up[2] + x[2] * side);
      for (let q = 0; q < 3; q++) normal[(i * 5 + o) * 3 + q] = m[q];
      part[i * 5 + o] = group + tone;
    }
    index.set([0, 1, 4, 0, 4, 2, 1, 3, 4, 4, 3, 2].map((q) => q + i * 5), i * 12);
  });
  return geometryOf(T, { position, normal, part }, index, ALL);
}

export function shapes(kit) {
  const { T } = kit;
  const ring = (profile, seg) => kit.turned(profile, seg).rotateX(Math.PI / 2);
  return {
    tree(size) {
      const random = mulberry(hashStr('library-bark'));
      return skeleton(size).limbs.map(([points, sides, rough]) => [limb(T, points, sides, rough, random), 0]);
    },
    /** Its places as balls `[x, y, z, r]`, the leaves' too: what a flight must keep clear of. */
    reach(size) {
      const { limbs, tips } = skeleton(size);
      return [...limbs.flatMap(([points]) => points), ...tips.map(([x, y, z]) => [x, y, z, 1.5])];
    },
    /** All the leaves of a tree as one shape. `part` says which cluster it is of and how it is coloured. */
    leaves(size) {
      const random = mulberry(hashStr('library-leaves'));
      const spots = [];
      skeleton(size).tips.forEach((tip, c) => {
        for (let k = 0; k < 32; k++) {
          const a = random() * TAU; const h = random() * 2 - 1; const d = 1.9 * random() ** 0.5;
          const s = Math.sqrt(1 - h * h);
          spots.push({
            at: [tip[0] + Math.cos(a) * s * d, tip[1] + h * d * 0.62 + 0.2, tip[2] + Math.sin(a) * s * d],
            // the leaf points out and hangs a little, its face up
            along: [Math.cos(a) + (random() - 0.5), h * 0.5 - 0.35 + (random() - 0.5) * 0.7, Math.sin(a) + (random() - 0.5)], face: [0, 1, 0], long: 0.48 + 0.38 * random(), group: c,
          });
        }
      });
      return foliage(T, spots, random);
    },
    /** What has grown on a bay of the ruin's shelves: it hangs from the gallery's edge and climbs the uprights. Its groups are numbered from `IVY` on, and
     * a leaf's fraction is how high over the floor it holds on, of `IVY.high`: a whole leaf is there or is not. */
    ivy(back) {
      const random = mulberry(hashStr('library-ivy'));
      const spots = [];
      const { bay, floor, shelf, deep } = ROOM;
      const edge = floor + 0.5 + 4 * shelf;
      for (let k = 0; k < IVY.strands; k++) {
        for (const side of [-1, 1]) {
          const x = side * (back - deep - 2.6);
          const z0 = -bay / 2 + ((k + 0.5) / IVY.strands) * bay + (random() - 0.5) * 0.9;
          const long = random() < 0.2 ? 0 : 0.7 + 5.4 * random() ** 1.8;
          const group = IVY.from + k * 2 + (side + 1) / 2;
          for (let d = 0; d < long; d += 0.15) {
            const a = d * 9 + k;
            spots.push({
              at: [x + 0.13 * Math.cos(a) - side * 0.1, edge + 0.1 - d, z0 + 0.13 * Math.sin(a) + 0.1 * Math.sin(d * 1.3 + k)],
              along: [Math.cos(a) * 0.8, -0.9, Math.sin(a) * 0.8], face: [Math.cos(a) - side * 0.7, 0.5, Math.sin(a)], long: (0.3 + 0.22 * random()) * (1 - 0.45 * (d / long)), group, tone: (edge + 0.4 - floor) / IVY.high,
            });
          }
        }
      }
      for (const z of [-bay / 2, 0]) {
        for (const side of [-1, 1]) {
          const high = 7 + 15 * random();
          const group = IVY.from + Math.round(((z + bay / 2) / bay) * IVY.strands) * 2 + (side + 1) / 2;
          for (let y = 0; y < high; y += 0.075) {
            const w = (1.3 - 0.8 * (y / high)) * (0.6 + 0.4 * Math.sin(y * 1.7 + z));
            const o = (random() * 2 - 1);
            spots.push({ at: [side * (back - deep - 0.32), floor + y, z + o * w + 0.4 * Math.sin(y * 0.8)], along: [-side * 0.3, random() - 0.75, o * 1.2], face: [-side, 0.35, 0], long: 0.3 + 0.24 * random(), group, tone: (y + 0.6) / IVY.high });
          }
        }
      }
      return foliage(T, spots, random);
    },
    /** One arch across the hall, of worked stones: it stands on the walls' tops at z 0. */
    arch(back, spring, tag) {
      const parts = [];
      const n = 17;
      for (let i = 0; i < n; i++) {
        const a0 = (i / n) * Math.PI; const a1 = ((i + 1) / n) * Math.PI; const a = (a0 + a1) / 2;
        const at = (w, q) => [-Math.cos(w) * (back - 0.5 + q), Math.sin(w) * (ROOM.crown + q)];
        const p = at(a0, 0); const q = at(a1, 0);
        const long = Math.hypot(q[0] - p[0], q[1] - p[1]);
        const stone = kit.block(long * 0.98 + 0.05, 1.45 + 0.16 * Math.sin(i * 2.7), 1.7 + 0.16 * Math.sin(i * 4.1), 0.24, 1);
        parts.push([stone.rotateZ(Math.atan2(q[1] - p[1], q[0] - p[0])).translate((p[0] + q[0]) / 2, spring + 0.7 + (p[1] + q[1]) / 2, 0), tag]);
      }
      // the piers they stand on, behind the shelves
      for (const side of [-1, 1]) {
        let y = ROOM.floor;
        for (let i = 0; y < spring + 0.6; i++) {
          const high = 2 + 0.7 * Math.sin(i * 3.1 + side);
          parts.push([kit.block(1.5 + 0.16 * Math.sin(i * 5.3), high * 0.985, 2 + 0.2 * Math.sin(i * 2.3 + side), 0.14, 1).translate(side * (back + 0.2), y + high / 2, 0), tag]);
          y += high;
        }
      }
      return parts;
    },
    /** A stretch of the tower as long as a bay, z from `bay / 2` (below) to `-bay / 2` (above): shelves, posts, the gallery on its brackets with its
     * lamps, and half a turn of the stair. */
    tower(r) {
      const { bay, deep } = ROOM;
      const parts = [];
      const add = (g, tag) => parts.push([g, tag]);
      const around = (g, a) => g.rotateZ(a);
      const inner = r - deep;
      for (let k = 0; k < bay / SHAFT.shelf; k++) add(ring([[r, -0.08], [inner + 0.06, -0.08], [inner, -0.03], [inner, 0.03], [inner + 0.06, 0.08], [r, 0.08]], 72).translate(0, 0, bay / 2 - k * SHAFT.shelf), 0);
      const posts = 16;
      for (let k = 0; k < posts; k++) {
        const a = ((k + 0.5) / posts) * TAU;
        add(around(kit.block(deep + 0.2, 0.5, bay, 0.08, 1).translate(r - deep / 2 - 0.1, 0, 0), a), 0);
        // a half column before each post
        add(around(ring([[0.3, 0], [0.3, 0.5], [0.22, 0.7], [0.2, 6], [0.24, 11], [0.34, 11.4], [0.42, 11.8], [0.3, 12]], 10).rotateX(Math.PI).translate(inner - 0.12, 0, bay / 2 - 0.2), a), 0);
        // the brackets that carry the gallery, their curl toward the well
        const g = -bay / 2 + 0.9;
        add(around(kit.block(SHAFT.gallery, 0.34, 0.5, 0.08, 1).translate(inner - SHAFT.gallery / 2, 0, g + 0.1), a), 0);
        add(around(kit.block(1.4, 0.3, 0.9, 0.1, 1).rotateY(0.55).translate(inner - 0.8, 0, g + 0.85), a), 0);
        add(around(new T.SphereGeometry(0.26, 10, 8).translate(inner - SHAFT.gallery + 0.15, 0, g + 0.5), a), 1);
      }
      const gz = -bay / 2 + 0.5;
      const lip = inner - SHAFT.gallery;
      add(ring([[inner + 0.1, -0.12], [lip, -0.12], [lip - 0.18, -0.02], [lip - 0.22, 0.2], [lip - 0.08, 0.36], [lip + 0.1, 0.4], [lip + 0.4, 0.22], [inner + 0.1, 0.2]], 96).translate(0, 0, gz), 0);
      for (const [z, w] of [[-2.05, 0.1], [-0.3, 0.05]]) add(new T.TorusGeometry(lip + 0.05, w, 8, 96).translate(0, 0, gz + z), 1);
      const bars = 96;
      for (let k = 0; k < bars; k++) add(around(ring([[0.07, 0], [0.09, 0.12], [0.045, 0.25], [0.05, 0.5], [0.12, 0.9], [0.05, 1.3], [0.045, 1.7], [0.08, 1.85], [0.05, 2]], 6).rotateX(Math.PI).translate(lip + 0.05, 0, gz - 0.1), (k / bars) * TAU), 1);
      // lamps under the gallery
      for (let k = 0; k < 8; k++) {
        const a = ((k + 0.5) / 8) * TAU + TAU / 32;
        const at = lip + 0.55;
        add(around(new T.CylinderGeometry(0.035, 0.035, 1.2, 6).rotateX(Math.PI / 2).translate(at, 0, gz + 0.9), a), 1);
        add(around(ring([[0.72, 0], [0.7, 0.08], [0.5, 0.45], [0.24, 0.72], [0.1, 0.8], [0.06, 0.95]], 20).rotateX(Math.PI).translate(at, 0, gz + 2.35), a), 2);
        add(around(new T.SphereGeometry(0.27, 12, 10).translate(at, 0, gz + 2.25), a), 3);
      }
      // the stair: half a turn along the wall, its treads on an outer string, with a rail
      const steps = 34;
      const w = SHAFT.stair;
      const turnAt = (t) => t * Math.PI;
      for (let k = 0; k < steps; k++) {
        const t = (k + 0.5) / steps;
        add(around(kit.block(w, 1.5, 0.16, 0.05, 1).translate(inner - w / 2, 0, bay / 2 - t * bay), turnAt(t)), 0);
        add(around(kit.block(w, 0.12, 0.62, 0.04, 1).translate(inner - w / 2, 0.7, bay / 2 - t * bay + 0.36), turnAt(t)), 0);
        add(around(new T.CylinderGeometry(0.045, 0.045, 1.9, 6).rotateX(Math.PI / 2).translate(inner - w + 0.1, 0, bay / 2 - t * bay - 1), turnAt(t)), 1);
      }
      const helix = (rr, up, width) => {
        const random = mulberry(1);
        const list = Array.from({ length: 41 }, (_, i) => { const t = i / 40; return [Math.cos(turnAt(t)) * rr, Math.sin(turnAt(t)) * rr, bay / 2 - t * bay - up, width]; });
        return limb(T, list, 8, 0, random);
      };
      add(helix(inner - w + 0.1, 1.95, 0.1), 1);
      add(helix(inner - w - 0.02, -0.25, 0.3), 0);
      return parts;
    },
    /** The frame of a round opening in the wall between the hall and the tower, at z 0: voussoirs, a gilt inner ring, and the wall round it. */
    door() {
      const parts = [];
      parts.push([ring([[DOOR + 34, 0.5], [DOOR + 2.4, 0.5], [DOOR + 2.4, -0.5], [DOOR + 34, -0.5]], 64), 0]);
      const n = 28;
      for (let k = 0; k < n; k++) {
        const a = ((k + 0.5) / n) * TAU;
        const key = k % 7 === 0 ? 1 : 0;
        const wide = ((TAU * (DOOR + 1.3)) / n) * 0.97;
        parts.push([kit.block(2.3 + 0.7 * key, wide, 2.5 + 0.7 * key, 0.16, 1).translate(DOOR + 1.45 + 0.2 * key, 0, 0).rotateZ(a), 4]);
      }
      for (const z of [-0.75, 0.75]) parts.push([new T.TorusGeometry(DOOR + 0.22, 0.16, 10, 96).translate(0, 0, z), 1]);
      return parts;
    },
  };
}
