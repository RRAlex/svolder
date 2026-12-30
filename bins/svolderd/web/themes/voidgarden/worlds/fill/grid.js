/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The grid world's fill (worlds/fill.js, the kit worlds/fill-kit.js draws it).
//
//   surfaces  seven lattices the ground shows along the flight, each a run of a few bars with a blend between: square, diamond, triangle and nodes,
//             `hex` (honeycomb), `polar` (rings and spokes round the
//             centre piece) and `scanline` (rows cut into segments, columns of them half a line off). The lines are
//             drawn by the world's colour hook (tsl/grid.js `GRID_SURFACES`)
//   pieces    wire structures standing on the ground, drawn as additive lines, each kind in colours of its own from the scene's set (another
//             choice than the ground's, passing slowly into the next over a long visit):
//               canyon     two walls either side of the flight, folded in a zigzag, standing on the ground
//               room       a run of vertical grid planes across the flight, each with a doorway to fly through
//               pyramids   a pair of wire pyramids flanking the flight, one the larger
//               arch       a half ring of light over the flight, with rungs
//               mountains  a wire range on each side, far off
//             (the horizon's sun, planet and mountains are the world's own backdrop, `horizon:<name>`)
//   life      `nodes`: glowing nodes standing on the ground along the flight; each beat makes them swell and lights the
//             pieces' lines (`ink.glow`). Nothing moves at Still
//
// `gridInk(ctx)` is the one record of the ground's lines (`near`, `mid`, `far`, `bold`, `sun` as colour uniforms, `fill` and `block`:
// worlds/looks.js `gridLook`) and the beat's glow (`glow`): the world writes them, the ground and the nodes read them. It is made once on first use, one
// to a mount (a scratch stage of the runtime shares its mount's kit, so a world made ahead reads the live record).
// y convention: a piece's local y is up, its local -z is the way the flight goes (they are built facing it).
// Nothing a step does allocates.

import { registerFill } from '../fill.js';
import { frameLevel } from '../../layers/marks.js';
import { wrapWidth } from '../../tsl/atmo/edge.js';
import { GRID_SURFACES, gridLines, wireMaterial } from '../../tsl/grid.js';
import { colourUniform } from '../../tsl/code-text.js';
import { LINES } from '../looks.js';
import { geometryOf } from '../../shapes.js';

const INKS = new WeakMap();
const mountOf = (ctx) => ctx.fill ?? ctx.S;
/** The record of the lines' colours and the beat's glow (uniforms, made on first use) of the mount `ctx` belongs to. */
export function gridInk(ctx) {
  const key = mountOf(ctx);
  let ink = INKS.get(key);
  if (!ink) {
    const { S } = ctx;
    ink = {
      near: colourUniform(S, [1, 0.3, 0.8]),
      mid: colourUniform(S, [1, 0.3, 0.8]),
      far: colourUniform(S, [0.2, 0.8, 1]),
      bold: colourUniform(S, [1, 0.6, 0.9]),
      sun: colourUniform(S, [1, 0.6, 0.4]),
      fill: S.uniform(0),
      block: S.uniform(0),
      glow: S.uniform(0),
    };
    INKS.set(key, ink);
  }
  return ink;
}

const TAU = Math.PI * 2;

/** One non-indexed geometry from several (positions and uvs only). */
function joined(T, parts) {
  let n = 0;
  for (const g of parts) n += g.getAttribute('position').count;
  const pos = new Float32Array(n * 3);
  let at = 0;
  for (const g of parts) {
    pos.set(g.getAttribute('position').array, at);
    at += g.getAttribute('position').count * 3;
    g.dispose();
  }
  return geometryOf(T, { position: pos });
}

/** A wall of quads along the points (`xs[i]`, `zs[i]`), from height `y0` to `y1`. */
function strip(T, xs, zs, y0, y1) {
  const n = xs.length - 1;
  const v = new Float32Array(n * 6 * 3);
  let o = 0;
  const put = (x, y, z) => { v[o++] = x; v[o++] = y; v[o++] = z; };
  for (let i = 0; i < n; i++) {
    put(xs[i], y0, zs[i]); put(xs[i + 1], y0, zs[i + 1]); put(xs[i + 1], y1, zs[i + 1]);
    put(xs[i], y0, zs[i]); put(xs[i + 1], y1, zs[i + 1]); put(xs[i], y1, zs[i]);
  }
  return geometryOf(T, { position: v });
}

/** The material of the piece `kind`: its lines in roles of the scene's set of its own, another choice than the ground's each visit. */
const material = (kind, shape) => (ctx, seed) => {
  const own = ctx.lib.tones(`wire:${kind}:${seed}`, LINES);
  const made = wireMaterial(ctx, {
    near: own.main, far: own.second, high: own.accent, glow: gridInk(ctx).glow,
  }, shape);
  made.addEventListener('dispose', own.drop);
  return made;
};

// ---- the pieces

const CANYON_STEPS = 8;
const canyon = {
  geometry: (T) => {
    const xs = [];
    const zs = [];
    for (let i = 0; i <= CANYON_STEPS; i++) {
      zs.push(-56 + i * 14);
      xs.push(i % 2 ? 46 : 36);
    }
    const left = strip(T, xs.map((x) => -x), zs, -12, 40);
    const right = strip(T, xs, zs, -12, 40);
    return joined(T, [left, right]);
  },
  // rows every 4 units up the wall, a column every 7 along it, the crest brighter
  material: material('canyon', (S, local) => {
    const rows = gridLines(S, local.y.div(4), S.float(0.03));
    const cols = gridLines(S, local.z.div(7), S.float(0.03));
    const crest = S.float(1).sub(S.smoothstep(0, 1.6, S.abs(local.y.sub(40))));
    return S.max(S.max(rows, cols).mul(S.smoothstep(-2, 8, local.y).mul(0.7).add(0.15)), crest);
  }),
  weight: 0.8,
  radius: 40,
  size: [1, 1.5],
  place: 'around',
  spin: false,
  anchor: 'floor',
};

const ROOM_HALF = [30, 28, 26, 24];
const room = {
  geometry: (T) => {
    const parts = [];
    ROOM_HALF.forEach((half, i) => {
      const z = -33 + i * 22;
      // the doorway's two sides, and the lintel across the top
      parts.push(strip(T, [-90, -half], [z, z], -10, 38), strip(T, [half, 90], [z, z], -10, 38));
      parts.push(strip(T, [-half, half], [z, z], 24, 38));
    });
    return joined(T, parts);
  },
  // a lattice of 5 units on each plane, the doorway's edge bright
  material: material('room', (S, local) => {
    const rows = gridLines(S, local.y.div(5), S.float(0.03));
    const cols = gridLines(S, local.x.div(5), S.float(0.03));
    const half = S.select(local.z.lessThan(-22), S.float(ROOM_HALF[0]), S.select(local.z.lessThan(0), S.float(ROOM_HALF[1]),
      S.select(local.z.lessThan(22), S.float(ROOM_HALF[2]), S.float(ROOM_HALF[3]))));
    const side = S.float(1).sub(S.smoothstep(0, 0.6, S.abs(S.abs(local.x).sub(half))));
    const top = S.float(1).sub(S.smoothstep(0, 0.6, S.abs(local.y.sub(24)))).mul(S.step(S.abs(local.x), half));
    return S.max(S.max(rows, cols).mul(0.6), S.max(side, top));
  }),
  weight: 0.7,
  radius: 90,
  size: [1, 1.2],
  place: 'around',
  spin: false,
  anchor: 'floor',
};

/** A square wire cone of base radius `r` and height `h`, its foot `sink` under the ground, centred at (x, z). */
function pyramidAt(T, x, z, r, h, sink) {
  const g = new T.ConeGeometry(r, h, 4, 1, true);
  g.rotateY(Math.PI / 4);
  g.translate(x, h / 2 - sink, z);
  return g.toNonIndexed();
}
const PYRAMID_L = { x: -62, z: -8, s: 1 };
const PYRAMID_R = { x: 96, z: 10, s: 1.4 };
const pyramids = {
  geometry: (T) => joined(T, [PYRAMID_L, PYRAMID_R].map((p) => pyramidAt(T, p.x, p.z, 38 * p.s, 62 * p.s, 10 * p.s))),
  // bands up each face, the four edges bright, the foot dim
  material: material('pyramids', (S, local) => {
    const left = local.x.lessThan(15);
    const centre = S.select(left, S.vec2(PYRAMID_L.x, PYRAMID_L.z), S.vec2(PYRAMID_R.x, PYRAMID_R.z));
    const size = S.select(left, S.float(PYRAMID_L.s), S.float(PYRAMID_R.s));
    const d = S.vec2(local.x, local.z).sub(centre);
    const bands = gridLines(S, local.y.div(size).div(8), S.float(0.05));
    const turn = S.atan(d.y, d.x).div(TAU).mul(4);
    const edges = gridLines(S, turn.add(0.5), S.float(0.03), wrapWidth(S, turn, 4));
    return S.max(bands.mul(0.7), edges.mul(0.9)).mul(S.smoothstep(-2, 6, local.y.div(size)));
  }),
  weight: 1,
  radius: 100,
  size: [1, 1.3],
  place: 'around',
  spin: false,
  anchor: 'floor',
};

const ARCH_SINK = 0.2;
const arch = {
  // a half ring whose legs go on a little under the ground, so no foot floats
  geometry: (T) => new T.RingGeometry(0.93, 1, 62, 1, -ARCH_SINK, Math.PI + 2 * ARCH_SINK),
  material: material('arch', (S, local) => {
    const radial = S.length(local.xy);
    const t = radial.sub(0.93).div(0.07);
    const rim = S.max(S.float(1).sub(S.smoothstep(0, 0.2, t)), S.smoothstep(0.8, 1, t));
    const turn = S.atan(local.y, local.x).div(Math.PI).mul(18);
    const rungs = gridLines(S, turn, S.float(0.08), wrapWidth(S, turn, 36)).mul(0.8);
    return S.max(rim, rungs);
  }),
  weight: 1,
  radius: 1,
  size: [16, 24],
  place: 'around',
  spin: false,
  anchor: 'floor',
};

const RANGE = 6;
/** The far range as a height field: `RANGE` by 6 quads of a ridge, its crest broken by sine peaks. */
function rangeAt(T, side, phase) {
  const w = 90;
  const l = 140;
  const nx = RANGE;
  const nz = 14;
  const h = (x, z) => {
    const edge = Math.sin(Math.PI * (x / w));
    return Math.max(0, edge * (28 + 22 * Math.sin(z * 0.05 + phase) + 12 * Math.sin(z * 0.13 + phase * 2.1))) - 8;
  };
  const v = [];
  const put = (x, z) => { v.push(side * (110 + x), h(x, z), z); };
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const x0 = (i / nx) * w;
      const x1 = ((i + 1) / nx) * w;
      const z0 = -l / 2 + (j / nz) * l;
      const z1 = -l / 2 + ((j + 1) / nz) * l;
      put(x0, z0); put(x1, z0); put(x1, z1);
      put(x0, z0); put(x1, z1); put(x0, z1);
    }
  }
  return geometryOf(T, { position: v });
}
const mountains = {
  geometry: (T) => joined(T, [rangeAt(T, -1, 0.7), rangeAt(T, 1, 2.9)]),
  // a mesh of lines over the slopes, the crest bright
  material: material('mountains', (S, local) => {
    const along = gridLines(S, local.z.div(10), S.float(0.03));
    const across = gridLines(S, S.abs(local.x).div(15), S.float(0.03));
    const crest = S.smoothstep(14, 30, local.y);
    return S.max(S.max(along, across).mul(S.float(0.35).add(crest.mul(0.65))), crest.mul(0.25));
  }),
  weight: 0.6,
  radius: 120,
  size: [1, 1.6],
  place: 'around',
  spin: false,
  anchor: 'floor',
};

// ---- the nodes

const NODES = 28;
const NODE_STEP = 14;
const NODE_AHEAD = 340;
const NODE_BEHIND = 28;
const node = (z) => {
  // a cheap seeded pair of draws from the node's own index
  let h = Math.imul(z | 0, 0x9e3779b1) ^ 0x7f4a7c15;
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
};

function createNodes() {
  let mesh = null;
  let pulse = 0;
  let seed = 0;
  let last = null;
  let wrote = false;
  return {
    name: 'nodes',
    build(ctx, s, kit) {
      const { T, S } = ctx;
      seed = Math.floor(s * 4096);
      const geometry = new T.OctahedronGeometry(1, 0);
      const mat = new T.MeshBasicNodeMaterial();
      const ink = gridInk(ctx);
      mat.colorNode = S.mix(ink.sun.node, ink.near.node, 0.35).mul(S.float(1.2).add(ink.glow));
      mesh = new T.InstancedMesh(geometry, mat, NODES);
      mesh.frustumCulled = false;
      mesh.name = 'fill-nodes';
      mesh.count = 0;
      kit.root.add(mesh);
    },
    update(ctx, frame) {
      if (!mesh) return;
      const cam = frame.cam;
      const level = frameLevel(frame);
      const seam = ctx.terrain;
      const now = frame.u?.time ?? 0;
      const dt = last === null ? 0 : Math.min(0.25, Math.max(0, now - last));
      last = now;
      const quiet = level === 0 || frame.cues?.mute || frame.cues?.pause;
      pulse = quiet ? 0 : pulse * Math.exp(-dt * 4);
      if (!quiet && frame.events) {
        for (let i = 0; i < frame.events.length; i++) {
          const e = frame.events[i];
          if (e.type === 'beat') pulse = level * (((e.beat | 0) % 4 === 0) ? 1 : 0.5);
        }
      }
      wrote = true;
      gridInk(ctx).glow.value = pulse;
      if (!cam) return;
      const m = mesh.instanceMatrix.array;
      const first = Math.floor((cam.z - NODE_AHEAD) / NODE_STEP);
      const last1 = Math.floor((cam.z + NODE_BEHIND) / NODE_STEP);
      let n = 0;
      for (let c = first; c <= last1 && n < NODES; c++) {
        const r = node(c * 31 + seed);
        if (r > 0.7) continue;
        const z = (c + 0.5) * NODE_STEP;
        const side = node(c * 17 + seed) < 0.5 ? -1 : 1;
        const x = (seam?.flightX ? seam.flightX(z) : 0) + side * (16 + 52 * node(c * 13 + seed));
        const y = (seam?.height ? Math.max(seam.height(x, z), 0) : 0) + 1.6;
        const s = (0.7 + 0.5 * node(c * 7 + seed)) * (1 + pulse * 0.9);
        const j = n * 16;
        m[j] = s; m[j + 1] = 0; m[j + 2] = 0; m[j + 3] = 0;
        m[j + 4] = 0; m[j + 5] = s * 1.6; m[j + 6] = 0; m[j + 7] = 0;
        m[j + 8] = 0; m[j + 9] = 0; m[j + 10] = s; m[j + 11] = 0;
        m[j + 12] = x; m[j + 13] = y; m[j + 14] = z; m[j + 15] = 1;
        n++;
      }
      mesh.count = n;
      mesh.instanceMatrix.needsUpdate = true;
    },
    dispose(ctx) {
      // only a life that lit the lines puts the glow back (a build dropped before it showed leaves the live record alone)
      if (wrote) gridInk(ctx).glow.value = 0;
      wrote = false;
      mesh = null;
      last = null;
      pulse = 0;
    },
  };
}

export default registerFill('grid', {
  surfaces: GRID_SURFACES,
  pieces: {
    canyon, room, pyramids, arch, mountains,
  },
  life: [createNodes],
});
