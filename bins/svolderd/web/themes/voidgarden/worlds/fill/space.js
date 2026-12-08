/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The space world's fill (worlds/fill.js): four nebula moods as its surfaces, four set pieces passing along the flight and
// two lives that wake on the music.
//
//   surfaces  veil (the nebula as the track's pair paints it), ember (hot red-orange filaments), glacier (wide cold clouds with
//             a bright band), viridian (green and teal ribbons). The dome (worlds/space.js) mixes them by weight and eases
//             the weights when the schedule changes the pair
//   pieces    planet (a banded giant close by, lit from one side), belt (a ring of rocks round the flight line to fly
//             through), station (a ring habitat with chasing window lights), ringplane (a broad ring below the flight to skim;
//             a draw of the world's effects, `wfx`)
//   life      comets (a few streaks across the sky: one always drifting, more on a drop's entry and its peaks) and hyperspace
//             (the stars stretch into lines along the flight on a drop, `wfx` only)
//
// The geometry is made by hand (`BufferGeometry` of triangle soups with a `part` attribute that tells a shape's parts
// apart), so it builds the same in a node harness. Nothing here is random: the shapes come from fixed seeds, the comets'
// launches from the world's seed and a count.

import { registerFill } from '../fill.js';
import { frameLevel } from '../../layers/marks.js';
import { hashStr, mulberry } from '../../rng.js';
import {
  MOODS, beltMaterial, cometMaterial, moodOf, planetMaterial, ringMaterial, stationMaterial, streakMaterial,
} from '../../tsl/space.js';

const TAU = Math.PI * 2;

// ---------------------------------------------------------------- geometry (run at build, never per step)

const soup = () => ({
  p: [], n: [], k: [], c: [], cur: null,
});
const vert = (s, x, y, z, nx, ny, nz, k) => {
  s.p.push(x, y, z);
  s.n.push(nx, ny, nz);
  s.k.push(k);
  if (s.cur) s.c.push(s.cur[0], s.cur[1], s.cur[2], s.cur[3]);
};
/** A triangle with its own (flat) normal. */
const flat = (s, a, b, c, k) => {
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz) || 1;
  nx /= l;
  ny /= l;
  nz /= l;
  for (const q of [a, b, c]) vert(s, q[0], q[1], q[2], nx, ny, nz, k);
};

/** A sphere (smooth normals) of radius `r` at (cx, cy, cz), `ws` by `hs` quads, its x axis scaled by `sx`. */
function sphere(s, cx, cy, cz, r, ws, hs, k, sx = 1) {
  const at = (i, j, out) => {
    const th = (i / ws) * TAU;
    const ph = (j / hs) * Math.PI;
    out[0] = Math.sin(ph) * Math.cos(th);
    out[1] = Math.cos(ph);
    out[2] = Math.sin(ph) * Math.sin(th);
    return out;
  };
  const a = [0, 0, 0];
  const b = [0, 0, 0];
  const c = [0, 0, 0];
  const d = [0, 0, 0];
  const put = (q) => vert(s, cx + q[0] * r * sx, cy + q[1] * r, cz + q[2] * r, q[0], q[1], q[2], k);
  for (let j = 0; j < hs; j++) {
    for (let i = 0; i < ws; i++) {
      at(i, j, a); at(i + 1, j, b); at(i + 1, j + 1, c); at(i, j + 1, d);
      put(a); put(c); put(b);
      put(a); put(d); put(c);
    }
  }
}

/** A torus about the z axis (a ring in the xy plane): radius `R`, tube `r`. */
function torus(s, R, r, rs, ts, k) {
  const at = (u, v, out, nrm) => {
    const cu = Math.cos(u * TAU);
    const su = Math.sin(u * TAU);
    const cv = Math.cos(v * TAU);
    const sv = Math.sin(v * TAU);
    out[0] = (R + r * cv) * cu;
    out[1] = (R + r * cv) * su;
    out[2] = r * sv;
    nrm[0] = cv * cu;
    nrm[1] = cv * su;
    nrm[2] = sv;
  };
  const q = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const nn = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const put = (i) => vert(s, q[i][0], q[i][1], q[i][2], nn[i][0], nn[i][1], nn[i][2], k);
  for (let i = 0; i < rs; i++) {
    for (let j = 0; j < ts; j++) {
      at(i / rs, j / ts, q[0], nn[0]); at((i + 1) / rs, j / ts, q[1], nn[1]);
      at((i + 1) / rs, (j + 1) / ts, q[2], nn[2]); at(i / rs, (j + 1) / ts, q[3], nn[3]);
      put(0); put(2); put(1);
      put(0); put(3); put(2);
    }
  }
}

/** A box of half sizes (hx, hy, hz) centred at (ox, oy, oz), flat faces. */
function box(s, hx, hy, hz, ox, oy, oz, k) {
  const v = (sx, sy, sz) => [ox + sx * hx, oy + sy * hy, oz + sz * hz];
  const face = (a, b, c, d) => { flat(s, a, b, c, k); flat(s, a, c, d, k); };
  face(v(1, -1, -1), v(1, 1, -1), v(1, 1, 1), v(1, -1, 1));
  face(v(-1, -1, 1), v(-1, 1, 1), v(-1, 1, -1), v(-1, -1, -1));
  face(v(-1, 1, -1), v(-1, 1, 1), v(1, 1, 1), v(1, 1, -1));
  face(v(-1, -1, 1), v(-1, -1, -1), v(1, -1, -1), v(1, -1, 1));
  face(v(-1, -1, 1), v(1, -1, 1), v(1, 1, 1), v(-1, 1, 1));
  face(v(1, -1, -1), v(-1, -1, -1), v(-1, 1, -1), v(1, 1, -1));
}

/** A cylinder along z from `z0` to `z1`, smooth sides. */
function cylinder(s, r, z0, z1, seg, k) {
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * TAU;
    const a1 = ((i + 1) / seg) * TAU;
    const c0 = Math.cos(a0);
    const s0 = Math.sin(a0);
    const c1 = Math.cos(a1);
    const s1 = Math.sin(a1);
    vert(s, r * c0, r * s0, z0, c0, s0, 0, k); vert(s, r * c1, r * s1, z0, c1, s1, 0, k); vert(s, r * c1, r * s1, z1, c1, s1, 0, k);
    vert(s, r * c0, r * s0, z0, c0, s0, 0, k); vert(s, r * c1, r * s1, z1, c1, s1, 0, k); vert(s, r * c0, r * s0, z1, c0, s0, 0, k);
    for (const [z, nz] of [[z0, -1], [z1, 1]]) {
      vert(s, 0, 0, z, 0, 0, nz, k); vert(s, r * c0, r * s0, z, 0, 0, nz, k); vert(s, r * c1, r * s1, z, 0, 0, nz, k);
    }
  }
}

/**
 * A faceted rock: a coarse sphere with every point pushed in or out by a hash of its place. Every vertex of it carries the
 * rock's centre and its reach (the farthest vertex from the centre), so the belt's shader can move the rock as a whole.
 */
function rock(s, cx, cy, cz, r, salt, k) {
  const ws = 6;
  const hs = 4;
  const grid = [];
  for (let j = 0; j <= hs; j++) {
    for (let i = 0; i <= ws; i++) {
      const th = (i % ws) / ws * TAU;
      const ph = (j / hs) * Math.PI;
      const dx = Math.sin(ph) * Math.cos(th);
      const dy = Math.cos(ph);
      const dz = Math.sin(ph) * Math.sin(th);
      const h = Math.sin(dx * 127.1 + dy * 311.7 + dz * 74.7 + salt * 19.3) * 43758.5453;
      const k2 = 0.62 + 0.6 * (h - Math.floor(h));
      grid.push([cx + dx * r * k2, cy + dy * r * k2 * 0.8, cz + dz * r * k2]);
    }
  }
  const at = (i, j) => grid[j * (ws + 1) + i];
  let reach = 0;
  for (const q of grid) reach = Math.max(reach, Math.hypot(q[0] - cx, q[1] - cy, q[2] - cz));
  s.cur = [cx, cy, cz, reach];
  for (let j = 0; j < hs; j++) {
    for (let i = 0; i < ws; i++) {
      flat(s, at(i, j), at(i + 1, j + 1), at(i + 1, j), k);
      flat(s, at(i, j), at(i, j + 1), at(i + 1, j + 1), k);
    }
  }
  s.cur = null;
}

/** A flat ring (annulus) in the xz plane, normal up, outer radius 1, inner radius `inner`. */
function annulus(s, inner, seg, k) {
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * TAU;
    const a1 = ((i + 1) / seg) * TAU;
    const o0 = [Math.cos(a0), 0, Math.sin(a0)];
    const o1 = [Math.cos(a1), 0, Math.sin(a1)];
    const i0 = [o0[0] * inner, 0, o0[2] * inner];
    const i1 = [o1[0] * inner, 0, o1[2] * inner];
    for (const q of [o0, o1, i0, o1, i1, i0]) vert(s, q[0], q[1], q[2], 0, 1, 0, k);
  }
}

/** The soup as a geometry: `position`, `normal` and the one-float `part`; the belt's also `rock`, its rock's centre and reach (vec4). */
function toGeometry(T, s) {
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(s.p, 3));
  g.setAttribute('normal', new T.Float32BufferAttribute(s.n, 3));
  g.setAttribute('part', new T.Float32BufferAttribute(s.k, 1));
  if (s.c.length) g.setAttribute('rock', new T.Float32BufferAttribute(s.c, 4));
  return g;
}

/** The belt's rocks: a ring of them round the z axis, none nearer the axis than `BELT_INNER` units. */
export const BELT_INNER = 14;
const BELT_ROCKS = 56;
const beltSoup = () => {
  const s = soup();
  const rng = mulberry(hashStr('space:belt'));
  for (let i = 0; i < BELT_ROCKS; i++) {
    const ang = rng() * TAU;
    const radius = BELT_INNER + 1.2 + 26 * rng() ** 1.3;
    const z = (rng() + rng() - 1) * 34;
    const size = 0.5 + 1.5 * rng() ** 2.2;
    let x = Math.cos(ang) * radius;
    let y = Math.sin(ang) * radius * 0.6;
    const d = Math.hypot(x, y);
    if (d < BELT_INNER + size) {
      x *= (BELT_INNER + size) / d;
      y *= (BELT_INNER + size) / d;
    }
    rock(s, x, y, z, size, i, 0);
  }
  return s;
};

/** A station facing the flight: a ring in the xy plane (part 0), a hub (1), panels (2), spokes and a spine (3). */
const stationSoup = () => {
  const s = soup();
  torus(s, 1, 0.07, 56, 8, 0);
  cylinder(s, 0.16, -0.45, 0.45, 14, 1);
  box(s, 1, 0.025, 0.025, 0, 0, 0, 3);
  box(s, 0.025, 1, 0.025, 0, 0, 0, 3);
  cylinder(s, 0.04, -1.1, 1.1, 8, 3);
  for (const z of [-0.8, 0.8]) for (const x of [-0.62, 0.62]) box(s, 0.45, 0.2, 0.008, x, 0, z, 2);
  return s;
};

const planetSoup = () => {
  const s = soup();
  sphere(s, 0, 0, 0, 1, 40, 26, 0);
  return s;
};

const ringSoup = () => {
  const s = soup();
  annulus(s, 0.3, 96, 0);
  return s;
};

/** A comet: a cone (tail) of base radius 1 from the head at x = 0 to its tip at x = -1, and a flat sphere for the head (part 1);
 * the instance's matrix scales x to the tail's length and the other two axes to its width. */
const cometSoup = () => {
  const s = soup();
  const seg = 10;
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * TAU;
    const a1 = ((i + 1) / seg) * TAU;
    const c0 = Math.cos(a0);
    const s0 = Math.sin(a0);
    const c1 = Math.cos(a1);
    const s1 = Math.sin(a1);
    vert(s, 0, c0, s0, 0.3, c0, s0, 0);
    vert(s, 0, c1, s1, 0.3, c1, s1, 0);
    vert(s, -1, 0, 0, -0.3, 0, 0, 0);
  }
  sphere(s, 0, 0, 0, 1, 10, 6, 1, 0.025);
  return s;
};

// ---------------------------------------------------------------- the set pieces

const planet = {
  geometry: (T) => toGeometry(T, planetSoup()),
  material: planetMaterial,
  weight: 1,
  radius: 1.05,
  size: [22, 46],
  reach: [40, 150],
};

const belt = {
  geometry: (T) => toGeometry(T, beltSoup()),
  material: beltMaterial,
  weight: 0.7,
  radius: 40,
  size: [1, 1.5],
  place: 'around',
  spin: false,
  anchor: 'line',
};

const station = {
  geometry: (T) => toGeometry(T, stationSoup()),
  material: stationMaterial,
  weight: 0.6,
  radius: 1.1,
  size: [10, 18],
  reach: [35, 90],
};

const ringplane = {
  geometry: (T) => toGeometry(T, ringSoup()),
  material: ringMaterial,
  weight: 0.45,
  radius: 0.12,
  size: [70, 120],
  anchor: 'line',
  reach: [4, 14],
  arc: [Math.PI * 1.35, Math.PI * 1.65],
  extras: true,
};

// ---------------------------------------------------------------- life

const identity = (T) => new T.Matrix4();

/** An integer hash of a few numbers to a number in [0, 1): the comets' launches draw from it, no stream to carry. */
const mixInt = (h) => {
  let x = h | 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return x >>> 0;
};
const draw = (base, i) => mixInt(base + Math.imul(i + 1, 0x9e3779b1)) / 4294967296;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, v) => {
  const x = clamp01((v - a) / (b - a));
  return x * x * (3 - 2 * x);
};

/** The comets: `POOL` instances of one draw; the first always drifts across the sky, the others launch on a drop's entry and
 * its peaks. Every comet is placed relative to the camera, so it crosses the sky wherever the flight goes. */
export const COMETS = Object.freeze({ pool: 6, life: 3.2, ambient: 140, tail: 46, speed: 1 });

const comets = () => {
  let mesh = null;
  let seedBase = 0;
  let launches = 0;
  // per comet: origin (3), velocity (3), age, life, tail length
  const st = new Float32Array(COMETS.pool * 9);
  const alive = new Uint8Array(COMETS.pool);
  const place = (i, side, a, b, c, d) => {
    const o = i * 9;
    st[o] = side * (95 + 40 * a);
    st[o + 1] = 10 + 55 * b;
    st[o + 2] = -(120 + 70 * c);
    st[o + 3] = -side * (45 + 40 * d);
    st[o + 4] = -6 - 10 * a;
    st[o + 5] = 8 * (c - 0.5);
    st[o + 6] = 0;
    st[o + 7] = COMETS.life * (0.8 + 0.5 * d);
    st[o + 8] = COMETS.tail * (0.7 + 0.6 * b);
    alive[i] = 1;
  };
  /** The ambient comet: slow, far, always somewhere across the sky; its place in the sky is the seed's. */
  const ambient = () => {
    const side = draw(seedBase, 50) < 0.5 ? -1 : 1;
    const o = 0;
    st[o] = side * 150;
    st[o + 1] = 25 + 40 * draw(seedBase, 51);
    st[o + 2] = -(200 + 40 * draw(seedBase, 52));
    st[o + 3] = -side * 2 * 150 / COMETS.ambient;
    st[o + 4] = -3 / COMETS.ambient * 30;
    st[o + 5] = 0;
    st[o + 6] = COMETS.ambient * (0.3 + 0.4 * draw(seedBase, 53));
    st[o + 7] = COMETS.ambient;
    st[o + 8] = COMETS.tail * 1.1;
    alive[0] = 1;
  };
  const launch = () => {
    for (let i = 1; i < COMETS.pool; i++) {
      if (alive[i]) continue;
      const base = seedBase + Math.imul(++launches, 0x27d4eb2f);
      place(i, draw(base, 0) < 0.5 ? -1 : 1, draw(base, 1), draw(base, 2), draw(base, 3), draw(base, 4));
      return;
    }
  };
  const write = (cam) => {
    const m = mesh.instanceMatrix.array;
    for (let i = 0; i < COMETS.pool; i++) {
      const j = i * 16;
      const o = i * 9;
      const k = st[o + 6] / st[o + 7];
      const env = alive[i] ? smooth(0, 0.15, k) * (1 - smooth(0.8, 1, k)) : 0;
      if (env <= 0) {
        for (let q = 0; q < 16; q++) m[j + q] = 0;
        m[j + 15] = 1;
        continue;
      }
      const age = st[o + 6];
      let dx = st[o + 3];
      let dy = st[o + 4];
      let dz = st[o + 5];
      const l = Math.hypot(dx, dy, dz) || 1;
      dx /= l; dy /= l; dz /= l;
      // two axes across the direction (the one across it and sideways, the one across both)
      let px = -dz;
      let pz = dx;
      const pl = Math.hypot(px, pz) || 1;
      px /= pl; pz /= pl;
      const qx = dy * pz;
      const qy = dz * px - dx * pz;
      const qz = -dy * px;
      const tail = st[o + 8] * env;
      const w = 1.1 * (0.4 + 0.6 * env);
      m[j] = dx * tail; m[j + 1] = dy * tail; m[j + 2] = dz * tail; m[j + 3] = 0;
      m[j + 4] = px * w; m[j + 5] = 0; m[j + 6] = pz * w; m[j + 7] = 0;
      m[j + 8] = qx * w; m[j + 9] = qy * w; m[j + 10] = qz * w; m[j + 11] = 0;
      m[j + 12] = cam.x + st[o] + st[o + 3] * age;
      m[j + 13] = cam.y + st[o + 1] + st[o + 4] * age;
      m[j + 14] = cam.z + st[o + 2] + st[o + 5] * age;
      m[j + 15] = 1;
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
  return {
    name: 'comets',
    build(ctx, seed, kit) {
      const { T } = ctx;
      kit.root.frustumCulled = false; // a world's bodies follow the camera: the root is never culled either
      mesh = new T.InstancedMesh(toGeometry(T, cometSoup()), cometMaterial(ctx), COMETS.pool);
      mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
      mesh.count = COMETS.pool;
      mesh.frustumCulled = false;
      mesh.name = 'comets';
      kit.root.add(mesh);
      seedBase = Math.imul(Math.floor(seed * 4096) | 0, 0x9e3779b1) ^ hashStr('space:comets');
      launches = 0;
      alive.fill(0);
      ambient();
      write({ x: 0, y: 0, z: 0 });
    },
    update(ctx, frame) {
      const cam = frame.cam;
      if (!cam || !mesh) return;
      const level = frameLevel(frame);
      const dt = frame.dt || 0;
      const events = frame.events;
      if (level > 0 && events) {
        for (let i = 0; i < events.length; i++) {
          const e = events[i];
          if (e.type === 'section' && e.section === 'drop') { launch(); launch(); } else if (e.type === 'peak' && frame.section === 'drop') launch();
        }
      }
      for (let i = 0; i < COMETS.pool; i++) {
        if (!alive[i]) continue;
        const o = i * 9;
        st[o + 6] += dt * level * COMETS.speed;
        if (st[o + 6] < st[o + 7]) continue;
        if (i === 0) {
          ambient();
          st[6] = 0;
        } else {
          alive[i] = 0;
        }
      }
      write(cam);
    },
    dispose() {
      mesh = null;
    },
  };
};

/** Hyperspace: on a drop's entry (and weaker on its peaks) the stars stretch into lines along the flight and ease back. */
export const HYPER = Object.freeze({ lines: 160, hold: 2.6 });

const hyperspace = () => {
  let mesh = null;
  let uniform = null;
  let k = 0;
  return {
    name: 'hyperspace',
    extras: true,
    build(ctx, seed, kit) {
      const { T, S } = ctx;
      uniform = S.uniform(0);
      mesh = new T.InstancedMesh(new T.PlaneGeometry(1, 1), streakMaterial(ctx, uniform), HYPER.lines);
      const id = identity(T);
      for (let i = 0; i < HYPER.lines; i++) mesh.setMatrixAt(i, id);
      mesh.frustumCulled = false;
      mesh.count = 0; // visible but drawing nothing, so the compile sees it
      mesh.name = 'hyperspace';
      kit.root.add(mesh);
      k = 0;
    },
    update(ctx, frame) {
      if (!mesh) return;
      const level = frameLevel(frame);
      const events = frame.events;
      if (level > 0 && frame.wfx !== false && events) {
        for (let i = 0; i < events.length; i++) {
          const e = events[i];
          if (e.type === 'section' && e.section === 'drop') k = level;
          else if (e.type === 'peak' && frame.section === 'drop') k = Math.max(k, 0.6 * level);
        }
      }
      k = k > 0 ? Math.max(0, k - (frame.dt || 0) / HYPER.hold) : 0;
      uniform.value = k;
      mesh.count = k > 0.01 ? HYPER.lines : 0;
    },
    dispose() {
      mesh = null;
      uniform = null;
    },
  };
};

// ---------------------------------------------------------------- the registered fill

/** Each mood as a surface function: `(ctx, uvw) -> colour`, `uvw` the dome's nodes (tsl/space.js `moodOf`). */
const surfaces = {};
for (const name of MOODS) surfaces[name] = (ctx, uvw) => moodOf(ctx, name, uvw);

export default registerFill('space', {
  surfaces,
  pieces: {
    planet, belt, station, ringplane,
  },
  life: [comets, hyperspace],
});
