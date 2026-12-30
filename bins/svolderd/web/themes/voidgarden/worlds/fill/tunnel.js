/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The tunnel's fill. Surfaces: the four styles (rings, hex, veins, data) and eight more (bookshelves, ./tunnel-books.js; carved stone, steel plates
// with vents, a crystal geode, an LED wall showing the spectrum, ice, a glass tube, a liquid tube), in tsl/tunnel-walls.js and shown through the
// wall's own colour hook. Set pieces, one instanced draw each (./tunnel-bodies.js): arches of blocks, rings that turn, fans, light tubes across the
// roof, loudspeakers. Life: lamps in rows along the walls, jets of cold smoke and sparks on the snares, streaks of the accent colour rushing past on
// each beat (the tube's shape, worlds/tunnel-shape.js, launches them; the life draws them on the section's wall).
//
// The hits run through all of it by one row of cells (../tunnel-row.js): nothing flashes for itself.
//
// Everything is a function of the seed, the camera and the feed, so a still shows it and a fresh build gives the same picture. The life's step
// allocates nothing: its pools and scratch values are made at build.

import { registerFill } from '../fill.js';
import {
  SURFACES, SURFACE_ORDER, forkMaterial, lightsOf, windowMaterial,
} from '../../tsl/tunnel.js';
import { frameLevel } from '../../layers/marks.js';
import { SHAPE, sectionScale } from '../tunnel-shape.js';
import { TUBE } from '../tunnel.js';
import { shelves } from './tunnel-books.js';
import { end } from './tunnel-end.js';
import { FORMS, PIECES, RAIL, layout } from './tunnel-bodies.js';
import { ROW } from '../tunnel-row.js';
import { jetGeometry, jetMaterial } from '../../tsl/tunnel-jets.js';
import { bodyMaterial } from '../../tsl/tunnel-bodies.js';
import { END_AT } from '../../tsl/tunnel-ends.js';
import { hash2, seedKey } from '../../rng.js';
import { mod } from '../../num.js';

const PI = Math.PI;
const TAU = PI * 2;

// ---- the set pieces (./tunnel-bodies.js lays them out, ../../tsl/tunnel-bodies.js draws them)

/** A vertex made in the piece's own space, put in place by the instance's matrix. On an instanced mesh `positionLocal` is already
 * the instance's place when a `positionNode` runs, so a vertex move reads `positionGeometry` and ends here. */
const placed = (S, local) => S.referenceAttribute('instanceMatrix', 'mat4').mul(S.vec4(local, 1)).xyz;

const piece = (name, weight, { extras = false } = {}) => ({
  geometry: (T) => layout(T, PIECES[name]),
  material: (ctx) => bodyMaterial(ctx, FORMS[name]),
  weight, radius: 1, size: [1, 1], place: 'around', spin: false, ...(extras ? { extras } : {}),
});
const pieces = {
  chamber: piece('chamber', 1),
  branch: piece('branch', 0.8),
  catwalk: piece('catwalk', 0.9),
  fan: piece('fan', 0.7, { extras: true }),
  gate: piece('gate', 1.1, { extras: true }),
};

// ---- life

const wall = { x: 0, y: 0, z: 0, nx: 0, ny: 0 };

/** The point on the tube's wall (inset `inset` units inward) at depth `z` and angle `theta` (0 floor, pi roof; positive to the
 * right), written into `wall` with the inward direction (`nx`, `ny`). The tube's own numbers, axis and section form (the
 * shape's weights: the ellipse scaled at each angle, as the vertex function does) are on the terrain seam. */
export function onWall(seam, z, theta, inset) {
  const tube = seam.tube;
  const axis = seam.axis;
  const sn = Math.sin(theta);
  const cs = Math.cos(theta);
  const s = seam.shape ? sectionScale(seam.shape.w, theta) : 1;
  const off = inset + (seam.cover ? seam.cover(z) : 0); // (before the bookshelves, where they stand)
  wall.x = seam.flightX(z) + (axis?.axisX ?? 0) + (tube.a * s - off) * sn;
  wall.y = (axis?.axisY ?? 0) - (tube.b * s - off) * cs;
  wall.z = z;
  wall.nx = -sn;
  wall.ny = cs;
  return wall;
}

/** Write a translate-and-scale matrix (axis aligned) into an instance array at slot `i`. */
function put(m, i, x, y, z, sx, sy, sz) {
  const j = i * 16;
  m[j] = sx; m[j + 1] = 0; m[j + 2] = 0; m[j + 3] = 0;
  m[j + 4] = 0; m[j + 5] = sy; m[j + 6] = 0; m[j + 7] = 0;
  m[j + 8] = 0; m[j + 9] = 0; m[j + 10] = sz; m[j + 11] = 0;
  m[j + 12] = x; m[j + 13] = y; m[j + 14] = z; m[j + 15] = 1;
}

/** An instanced mesh of `n` of `geometry` under `root`, all hidden (scale 0) until the life writes them. */
function pool(ctx, root, name, geometry, material, n) {
  const mesh = new ctx.T.InstancedMesh(geometry, material, n);
  mesh.frustumCulled = false;
  mesh.name = name;
  for (let i = 0; i < n; i++) put(mesh.instanceMatrix.array, i, 0, 0, 0, 0, 0, 0);
  mesh.instanceMatrix.needsUpdate = true;
  root.add(mesh);
  return mesh;
}

/** A plain emissive material: `colour` (a node), the far end fading to the dark as the walls do. */
function glowMaterial(ctx, colour) {
  const { S, T, u } = ctx;
  const m = new T.MeshBasicNodeMaterial();
  const P = S.positionWorld;
  const dist = S.length(P.sub(S.cameraPosition));
  const far = S.smoothstep(40, 330, dist);
  m.colorNode = S.vec4(colour.mul(S.float(1).sub(far)).mul(u.fade), 1);
  return m;
}

// the music's clock: advances with the level (Motion) and the loudness, so Still holds every racer and puff where they stand
function clockOf(state, frame) {
  const dt = frame.dt ?? 0;
  const level = frameLevel(frame);
  state.level = level;
  state.live = !frame.cues?.mute && !frame.cues?.pause;
  if (state.live) state.phase += dt * level * (0.55 + 1.3 * (frame.u?.loud ?? 0));
  return state;
}

/** The lamps along the walls: `cells` of the row in sight, `lanes` how far round the wall each pair of them lies and whose it is (0 the kicks', 1
 * the snares'), `from` how loud it must be for one more of them. */
export const RAILS = Object.freeze({
  cells: Math.ceil((END_AT + 24) / ROW.unit) + 3,
  lanes: Object.freeze([Object.freeze([1.12, 0]), Object.freeze([2.32, 0]), Object.freeze([1.74, 1])]),
  from: Object.freeze([0, 0.35, 0.6]),
});

/** Rows of lamps along both walls, one in each cell of the row, so the kicks run away along them and the snares climb from one to the next. How
 * many rows there are follows the loudness: a stretch gets its own as it comes up behind the round at the end, and keeps it. */
const rails = () => {
  const cell = new Int32Array(RAILS.cells);
  let mesh = null;
  return {
    name: 'rails',
    build(ctx, seed, kit) {
      if (!ctx.S || !kit.root) return;
      cell.fill(0x7fffffff);
      mesh = pool(ctx, kit.root, 'rails', layout(ctx.T, RAIL), bodyMaterial(ctx, FORMS.rail), RAILS.cells * RAILS.lanes.length);
    },
    update(ctx, frame) {
      if (!mesh || !ctx.terrain?.tube || !frame.cam) return;
      const first = Math.floor(-frame.cam.z / ROW.unit) - 1;
      const loud = frame.u?.loud ?? 0;
      let fresh = false;
      for (let c = first; c < first + RAILS.cells; c++) {
        const i = mod(c, RAILS.cells);
        if (cell[i] === c) continue;
        cell[i] = c;
        fresh = true;
        for (let l = 0; l < RAILS.lanes.length; l++) {
          const on = loud >= RAILS.from[l] ? 1 : 0;
          put(mesh.instanceMatrix.array, i * RAILS.lanes.length + l, RAILS.lanes[l][0], RAILS.lanes[l][1], -(c + 0.5) * ROW.unit, on, on, on);
        }
      }
      if (fresh) mesh.instanceMatrix.needsUpdate = true;
    },
  };
};

/** A streak's material: additive, the box's length from a needle's tail (z -0.5) to its head (z 0.5, the end that runs at the camera),
 * the cross-section tapering to the tail and the light fading toward it: a soft comet, never a solid bar. */
function streakMaterial(ctx, colour) {
  const { S, T, u } = ctx;
  const m = new T.MeshBasicNodeMaterial();
  const P = S.positionWorld;
  const along = S.clamp(S.positionGeometry.z.add(0.5), 0, 1);
  const taper = along.mul(0.85).add(0.15);
  m.positionNode = placed(S, S.vec3(S.positionGeometry.x.mul(taper), S.positionGeometry.y.mul(taper), S.positionGeometry.z));
  const far = S.smoothstep(40, 330, S.length(P.sub(S.cameraPosition)));
  m.colorNode = S.vec4(colour.mul(S.pow(along, 1.6)).mul(S.float(1).sub(far)).mul(u.fade), 1);
  m.transparent = true;
  m.depthWrite = false;
  m.blending = T.AdditiveBlending;
  return m;
}

/** Streaks of light rushing past: each beat launches a few (worlds/tunnel-shape.js), each a soft tapered comet of the accent colour
 * on the wall that runs at the camera at the flight's speed times one plus the loudness. */
const streaks = () => {
  let mesh = null;
  return {
    name: 'streaks',
    build(ctx, seed, kit) {
      if (!ctx.S || !kit.root) return;
      const { S, u } = ctx;
      const accent = u.colAccent ?? S.mix(u.colA, u.colB, 0.5);
      mesh = pool(ctx, kit.root, 'streaks', new ctx.T.BoxGeometry(1, 1, 1), streakMaterial(ctx, accent.mul(2.6)), SHAPE.streaks);
    },
    update(ctx) {
      const seam = ctx.terrain;
      const sh = seam?.shape;
      if (!mesh || !seam?.tube || !sh) return;
      const m = mesh.instanceMatrix.array;
      for (let i = 0; i < SHAPE.streaks; i++) {
        if (!sh.streakOn[i]) { put(m, i, 0, 0, 0, 0, 0, 0); continue; }
        const z = sh.streakZ[i];
        const w = onWall(seam, z, sh.streakTheta[i], 1.2);
        put(m, i, w.x, w.y, z, 0.7, 0.7, 12 + 0.07 * sh.streakV[i]);
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
};

/** The wall's openings, patches of their own that sit on the wall (`seam.wallAt`, a unit and a fifth inside it): the windows
 * (slots 0 and 1: a grid, the outside seen through it) and the fork (slot 2: a disc, a bore cast by ray). Each is an instanced mesh
 * of one that is empty (`count` 0) while its opening is shut, so a shut one draws nothing and the wall pays nothing; the patch's
 * vertices are written only while it shows, and its extent grows with the opening's ease. */
const GRID_U = 12;
const GRID_V = 8;
const DISC_RINGS = 5;
const DISC_SEGS = 20;
const INSET = 1.2;

function patchGeometry(T, rows, cols, disc) {
  const n = disc ? (DISC_RINGS + 1) * DISC_SEGS : (rows + 1) * (cols + 1);
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(new Float32Array(n * 3), 3).setUsage(T.DynamicDrawUsage));
  const uv = new Float32Array(n * 2);
  const index = [];
  if (disc) {
    for (let j = 0; j <= DISC_RINGS; j++) {
      for (let i = 0; i < DISC_SEGS; i++) {
        const t = (i / DISC_SEGS) * TAU;
        uv[(j * DISC_SEGS + i) * 2] = (j / DISC_RINGS) * Math.cos(t);
        uv[(j * DISC_SEGS + i) * 2 + 1] = (j / DISC_RINGS) * Math.sin(t);
      }
    }
    for (let j = 0; j < DISC_RINGS; j++) {
      for (let i = 0; i < DISC_SEGS; i++) {
        const a = j * DISC_SEGS + i;
        const b = j * DISC_SEGS + ((i + 1) % DISC_SEGS);
        index.push(a, a + DISC_SEGS, b, b, a + DISC_SEGS, b + DISC_SEGS);
      }
    }
  } else {
    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i <= cols; i++) {
        uv[(j * (cols + 1) + i) * 2] = (i / cols) * 2 - 1;
        uv[(j * (cols + 1) + i) * 2 + 1] = (j / rows) * 2 - 1;
      }
    }
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const a = j * (cols + 1) + i;
        index.push(a, a + cols + 1, a + 1, a + 1, a + cols + 1, a + cols + 2);
      }
    }
  }
  g.setAttribute('uv', new T.BufferAttribute(uv, 2));
  g.setIndex(index);
  return g;
}

const openings = () => {
  const patches = [];
  const at = [0, 0, 0];
  const edge = [0, 0, 0];
  let fork = null;
  return {
    name: 'openings',
    build(ctx, seed, kit) {
      patches.length = 0;
      if (!ctx.S || !kit.root) return;
      const windows = windowMaterial(ctx);
      for (let s = 0; s < 3; s++) {
        const isFork = s === 2;
        if (isFork) fork = forkMaterial(ctx);
        const mesh = new ctx.T.InstancedMesh(patchGeometry(ctx.T, GRID_V, GRID_U, isFork), isFork ? fork.material : windows, 1);
        put(mesh.instanceMatrix.array, 0, 0, 0, 0, 1, 1, 1);
        mesh.count = 0;
        mesh.frustumCulled = false;
        mesh.name = isFork ? 'fork' : `window-${s}`;
        kit.root.add(mesh);
        patches.push(mesh);
      }
    },
    // the world calls `seam.placeOpenings` after it has stepped its shape (the fill's own update runs before the world's, a frame behind)
    attach(ctx) {
      if (ctx.terrain) ctx.terrain.placeOpenings = () => place(ctx.terrain);
    },
  };

  /** Write the patches of the openings that show onto the wall, and count the shut ones out. */
  function place(seam) {
    const sh = seam.shape;
    if (!patches.length || !seam.wallAt || !sh) return;
    for (let s = 0; s < 3; s++) {
      const mesh = patches[s];
      const k = sh.openK[s];
      if (k <= 0.001) { mesh.count = 0; continue; }
      mesh.count = 1;
      const pos = mesh.geometry.attributes.position;
      const uv = mesh.geometry.attributes.uv.array;
      const a = pos.array;
      const z0 = sh.openZ[s];
      const ang = sh.openAng[s];
      const dz = sh.openLen[s] * k;
      const da = sh.openHalf[s] * k;
      for (let i = 0; i < a.length / 3; i++) {
        seam.wallAt(at, z0 + uv[i * 2] * dz, ang + uv[i * 2 + 1] * da, INSET);
        a[i * 3] = at[0]; a[i * 3 + 1] = at[1]; a[i * 3 + 2] = at[2];
      }
      pos.needsUpdate = true;
      if (s === 2 && fork) {
        // the bore's frame at the mouth: its centre, the wall's tangent and the way out of the tube there
        seam.wallAt(at, z0, ang, 0);
        seam.wallAt(edge, z0, ang + 0.05, 0);
        fork.at.value.set(at[0], at[1], at[2]);
        fork.across.value.set(Math.cos(ang), Math.sin(ang), 0);
        fork.down.value.set(Math.sin(ang), -Math.cos(ang), 0);
        // the half size across the wall: the half angle's arc at the mouth, from the wall's own speed round it
        const speed = Math.hypot(edge[0] - at[0], edge[1] - at[1]) / 0.05;
        fork.size.value.set(sh.openLen[s] * k, Math.max(sh.openHalf[s] * k * speed, 1e-3));
        fork.lamp.value = seam.lamp ?? 0;
      }
    }
  }
};

/** The jets: one pair, left and right, in every fourth cell of the row; `cells` of the row between two pairs, `pairs` of them in sight, `fires` how
 * many a snare sets off, one behind the other in step with the row. */
export const JETS = Object.freeze({ cells: 4, pairs: 5, fires: 3, lanes: Object.freeze([1.3, 1.55]) });
const NEVER = 99;
const SPARKS = 48;
const SPARK_BURST = 8;

/** Jets of cold smoke from both walls and sparks with them: a snare sets off the nearest pair ahead, the next pair half a beat later, and the one
 * behind it another half. Between them a wisp hangs at each nozzle. */
const vents = () => {
  const state = { phase: 0, level: 1, live: true, seed: 0, count: 0 };
  const pair = { cell: new Int32Array(JETS.pairs), age: new Float32Array(JETS.pairs), amp: new Float32Array(JETS.pairs) };
  const spark = {
    x: new Float32Array(SPARKS), y: new Float32Array(SPARKS), z: new Float32Array(SPARKS),
    vx: new Float32Array(SPARKS), vy: new Float32Array(SPARKS), vz: new Float32Array(SPARKS), life: new Float32Array(SPARKS),
  };
  let steam = null;
  let sparks = null;
  let next = 0;
  const zOf = (c) => -(c * JETS.cells + 0.5) * ROW.unit;
  const laneOf = (c) => JETS.lanes[mod(c, 2)];
  /** Sparks from both nozzles of the pair in cell `c`. */
  const burst = (seam, c) => {
    for (let k = 0; k < SPARK_BURST; k++) {
      const i = next;
      next = (next + 1) % SPARKS;
      const h = state.count * 13 + k;
      const w = onWall(seam, zOf(c), (k % 2 ? 1 : -1) * laneOf(c), 2);
      spark.x[i] = w.x; spark.y[i] = w.y; spark.z[i] = w.z;
      const out = 12 + 16 * hash2(state.seed, h * 3 + 1);
      spark.vx[i] = w.nx * out;
      spark.vy[i] = w.ny * out + 3 + 7 * hash2(state.seed, h * 3 + 3);
      spark.vz[i] = (hash2(state.seed, h * 3 + 4) - 0.5) * 12;
      spark.life[i] = 0.55 + 0.45 * hash2(state.seed, h * 3 + 5);
    }
  };
  return {
    name: 'vents',
    build(ctx, seed, kit) {
      if (!ctx.S || !kit.root) return;
      state.seed = seedKey(seed);
      const { S, u } = ctx;
      steam = pool(ctx, kit.root, 'steam', jetGeometry(ctx.T), jetMaterial(ctx), JETS.pairs * 2);
      const hot = S.mix(u.colB, ctx.lib.own('heat').accent, 0.6).mul(2.2);
      sparks = pool(ctx, kit.root, 'sparks', new ctx.T.BoxGeometry(1, 1, 1), glowMaterial(ctx, hot), SPARKS);
      pair.cell.fill(0x7fffffff);
      pair.age.fill(NEVER);
    },
    update(ctx, frame) {
      const seam = ctx.terrain;
      if (!steam || !seam?.tube || !frame.cam) return;
      const dt = frame.dt ?? 0;
      clockOf(state, frame);
      const step = state.level > 0 && state.live ? dt : 0;
      const beat = 60 / Math.min(240, Math.max(40, frame.director?.bpm || 120));
      // (a pair passes 12 units before it goes behind the camera)
      const first = Math.ceil((-frame.cam.z + 12) / (ROW.unit * JETS.cells));
      let hit = 0;
      if (state.live && state.level > 0) {
        const ev = frame.events;
        for (let i = 0; ev && i < ev.length; i++) if (ev[i].type === 'snare') hit = Math.min(1, 0.45 + 0.55 * (ev[i].amp ?? 1)) * state.level;
      }
      for (let c = first; c < first + JETS.pairs; c++) {
        const s = mod(c, JETS.pairs);
        if (pair.cell[s] !== c) { pair.cell[s] = c; pair.age[s] = NEVER; }
        const was = pair.age[s];
        if (hit && c - first < JETS.fires) { pair.age[s] = -(c - first) * beat * 0.5; pair.amp[s] = hit; } else if (pair.age[s] < NEVER) pair.age[s] += step;
        if (hit && c === first) { state.count++; burst(seam, c); } else if (was < 0 && pair.age[s] >= 0) { state.count++; burst(seam, c); }
      }
      // the jets, the far ones first: where each stands, its way, its age and strength
      const m = steam.instanceMatrix.array;
      for (let k = 0; k < JETS.pairs; k++) {
        const c = first + JETS.pairs - 1 - k;
        const s = mod(c, JETS.pairs);
        for (let side = 0; side < 2; side++) {
          const w = onWall(seam, zOf(c), (side ? 1 : -1) * laneOf(c), 1.2);
          const j = (k * 2 + side) * 16;
          m[j] = w.nx; m[j + 1] = w.ny; m[j + 2] = Math.max(0, pair.age[s]); m[j + 3] = 0;
          m[j + 4] = pair.age[s] < 0 ? 0 : pair.amp[s]; m[j + 5] = hash2(state.seed, c * 2 + side); m[j + 6] = state.phase; m[j + 7] = 0;
          m[j + 12] = w.x; m[j + 13] = w.y; m[j + 14] = w.z; m[j + 15] = 1;
        }
      }
      steam.instanceMatrix.needsUpdate = true;
      // the sparks: thrown, pulled down, gone with their life
      const pm = sparks.instanceMatrix.array;
      for (let i = 0; i < SPARKS; i++) {
        if (spark.life[i] <= 0) { put(pm, i, 0, 0, 0, 0, 0, 0); continue; }
        spark.life[i] -= step;
        spark.vy[i] -= 22 * step;
        spark.x[i] += spark.vx[i] * step;
        spark.y[i] += spark.vy[i] * step;
        spark.z[i] += spark.vz[i] * step;
        const k = Math.max(0, Math.min(1, spark.life[i] * 2));
        put(pm, i, spark.x[i], spark.y[i], spark.z[i], 0.16 * k, 0.16 * k, 1.1 * k);
      }
      sparks.instanceMatrix.needsUpdate = true;
    },
  };
};

export default registerFill('tunnel', {
  surfaces: Object.fromEntries(SURFACE_ORDER.map((name) => [name, SURFACES[name]])),
  pieces,
  life: [end, rails, vents, streaks, openings, shelves],
  // the round at the end hides what is further off
  window: { ahead: END_AT + 40, behind: 32 },
});
