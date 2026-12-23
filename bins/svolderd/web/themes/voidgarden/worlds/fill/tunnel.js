/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The tunnel's fill. Surfaces: the four styles (rings, hex, veins, data) and seven more (carved stone with glowing inlays,
// metal panels with vents, a crystal geode, an LED wall showing the spectrum, ice, a glass tube, a liquid
// tube), all in tsl/tunnel.js and shown through the wall's own colour hook. Set pieces, one instanced draw each: chambers
// (a colonnade), side branches, catwalks across, turning fans, lamp gates. Life: lamps racing along the walls, steam and
// sparks from vents on the snares, the gates firing in a run on the beat, streaks of the accent colour rushing past on each beat
// (the tube's shape, worlds/tunnel-shape.js, launches them; the life draws them on the section's wall).
//
// Everything is a function of the seed, the camera and the feed: a piece is placed by the kit, and a life's puffs and racers
// are positions from a clock that advances with the music (`phase`), so a still shows them and a fresh build gives the same
// picture. The life's step allocates nothing: its pools and scratch values are made at build.

import { registerFill } from '../fill.js';
import {
  SURFACES, SURFACE_ORDER, forkMaterial, lightsOf, reachOf, windowMaterial,
} from '../../tsl/tunnel.js';
import { frameLevel } from '../../layers/marks.js';
import { SHAPE, sectionScale } from '../tunnel-shape.js';

const PI = Math.PI;
const TAU = PI * 2;

// ---- geometry: parts merged into one buffer geometry, a per-vertex tag in `uv.x`
// tag 0 the frame (stone, metal), 1 a lamp (emissive), 2 a blade (turns in the vertex stage), 3 a lit hub

/** Merge `parts` (`{ g, at, rot, s, tag }`) into one geometry with normals and a tag. */
function merge(T, parts) {
  const pos = [];
  const nor = [];
  const uv = [];
  const m = new T.Matrix4();
  const q = new T.Quaternion();
  const e = new T.Euler();
  const p = new T.Vector3();
  const s = new T.Vector3();
  for (const part of parts) {
    const flat = part.g.index ? part.g.toNonIndexed() : part.g;
    m.compose(p.set(...(part.at ?? [0, 0, 0])), q.setFromEuler(e.set(...(part.rot ?? [0, 0, 0]))), s.set(...(part.s ?? [1, 1, 1])));
    flat.applyMatrix4(m);
    const a = flat.attributes.position.array;
    const n = flat.attributes.normal.array;
    // (a stand-in geometry of a harness holds no array: it merges to an empty one)
    if (typeof a?.length !== 'number') continue;
    for (let i = 0; i < a.length; i++) { pos.push(a[i]); nor.push(n[i]); }
    for (let i = 0; i < a.length / 3; i++) uv.push(part.tag ?? 0, 0);
    if (flat !== part.g) flat.dispose();
    part.g.dispose();
  }
  const out = new T.BufferGeometry();
  out.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new T.Float32BufferAttribute(nor, 3));
  out.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  return out;
}

const chamberParts = (T) => {
  const parts = [];
  for (const side of [-1, 1]) {
    for (const dz of [-9, 0, 9]) {
      parts.push({ g: new T.CylinderGeometry(1.5, 1.8, 56, 8), at: [side * 20, 10, dz] });
      for (const y of [-4, 6, 16, 26]) parts.push({ g: new T.TorusGeometry(2.3, 0.28, 6, 14), at: [side * 20, y, dz], rot: [PI / 2, 0, 0], tag: 1 });
    }
  }
  for (const dz of [-9, 0, 9]) parts.push({ g: new T.BoxGeometry(44, 1.6, 2.4), at: [0, 27, dz] });
  return parts;
};

const branchParts = (T) => {
  const parts = [];
  for (const side of [-1, 1]) {
    parts.push({ g: new T.CylinderGeometry(6.5, 6.5, 16, 18, 1, true), at: [side * 28, 3, 0], rot: [0, 0, PI / 2] });
    parts.push({ g: new T.TorusGeometry(6.5, 0.55, 6, 24), at: [side * 20, 3, 0], rot: [0, PI / 2, 0], tag: 1 });
    for (const x of [23, 26, 29]) parts.push({ g: new T.TorusGeometry(6.2, 0.2, 5, 24), at: [side * x, 3, 0], rot: [0, PI / 2, 0], tag: 1 });
  }
  return parts;
};

const catwalkParts = (T) => {
  const parts = [{ g: new T.BoxGeometry(70, 0.5, 5), at: [0, 16, 0] }];
  for (const z of [-2, 2]) {
    parts.push({ g: new T.BoxGeometry(70, 0.9, 0.5), at: [0, 15.2, z] });
    parts.push({ g: new T.BoxGeometry(70, 0.3, 0.3), at: [0, 17.9, z * 1.15] });
  }
  for (let i = 0; i <= 14; i++) {
    const x = -35 + i * 5;
    for (const z of [-2.3, 2.3]) {
      parts.push({ g: new T.BoxGeometry(0.3, 1.9, 0.3), at: [x, 16.9, z] });
      if (i % 2 === 0) parts.push({ g: new T.BoxGeometry(0.7, 0.4, 0.7), at: [x, 18.3, z], tag: 1 });
    }
  }
  for (const x of [-26, -12, 12, 26]) parts.push({ g: new T.BoxGeometry(0.4, 24, 0.4), at: [x, 28, 0] });
  return parts;
};

const fanParts = (T) => {
  const parts = [
    { g: new T.TorusGeometry(6.5, 0.45, 8, 32) },
    { g: new T.CylinderGeometry(1.3, 1.3, 1.6, 12), rot: [PI / 2, 0, 0], tag: 3 },
  ];
  for (let k = 0; k < 6; k++) {
    const a = (k * TAU) / 6;
    parts.push({ g: new T.BoxGeometry(5.2, 1.7, 0.18), at: [3.9 * Math.cos(a), 3.9 * Math.sin(a), 0], rot: [0.35, 0, a], tag: 2 });
  }
  for (let k = 0; k < 3; k++) parts.push({ g: new T.BoxGeometry(13, 0.4, 0.4), at: [0, 0, -1], rot: [0, 0, (k * PI) / 3] });
  return parts;
};

export const GATE = Object.freeze({ a: 31, b: 22.5, y: 12.1, lamps: 24 });

const gateParts = (T) => {
  const parts = [{ g: new T.TorusGeometry(1, 0.06, 8, 64), at: [0, GATE.y, 0], s: [GATE.a, GATE.b, GATE.a] }];
  for (let k = 0; k < GATE.lamps; k++) {
    const t = (k * TAU) / GATE.lamps;
    parts.push({ g: new T.BoxGeometry(2.6, 1.8, 2.6), at: [GATE.a * Math.cos(t), GATE.y + GATE.b * Math.sin(t), 0], rot: [0, 0, t], tag: 1 });
  }
  return parts;
};

// ---- the pieces' material: dark stone or metal in the palette, lit from above a little, the lamps emissive, the far end
// falling into the dark as the walls' do

/** The pieces that follow the section (`place: 'around'`): a local point (x, y) is scaled about the tube's axis (the gate's centre,
 * `GATE.y` up the piece) by the section's reach at its angle (tunnel-shape.js `sectionScale`, the shader's `reachOf`); written into
 * `out` (`[x, y]`). */
export function around(w, x, y, out) {
  const dy = y - GATE.y;
  const s = sectionScale(w, Math.atan2(x, -dy));
  out[0] = x * s;
  out[1] = GATE.y + dy * s;
  return out;
}

/** The form weights the pieces' materials read (one uniform for the whole fill, whichever stage a material is built on), written by
 * the `section` life. */
let formU = null;
const formOf = (ctx) => (formU ??= ctx.S.uniform(new ctx.T.Vector4(1, 0, 0, 0)));

/** The speed the gates' run travels at (units a second) and how fast a gate fades after it (a second). */
const RUN_SPEED = 460;
const AFTERGLOW = 2.6;

/** A vertex made in the piece's own space, put in place by the instance's matrix. On an instanced mesh `positionLocal` is already
 * the instance's place when a `positionNode` runs, so a vertex move reads `positionGeometry` and ends here. */
const placed = (S, local) => S.referenceAttribute('instanceMatrix', 'mat4').mul(S.vec4(local, 1)).xyz;

function body(ctx, { shade, spin = false, fire = false, follow = false }) {
  const { S, T, u } = ctx;
  const m = new T.MeshBasicNodeMaterial();
  const P = S.positionWorld;
  const tag = S.uv().x;
  const lampMask = S.step(0.5, tag).mul(S.float(1).sub(S.step(1.5, tag))).add(S.step(2.5, tag));
  const lights = lightsOf(ctx);
  const pulse = u.bass.mul(0.8).add(u.loud.mul(0.5)).mul(lights.light).mul(lights.extras);
  const lamp = S.mix(u.colA, u.colB, S.sin(P.z.mul(0.02)).mul(0.5).add(0.5));
  const dist = S.length(P.sub(S.cameraPosition));
  const far = S.smoothstep(40, 330, dist);
  const sun = S.normalWorld.dot(S.vec3(0.28, 0.76, 0.47)).mul(0.4).add(0.7);
  const stone = S.mix(u.colA, u.colB, 0.5).mul(shade).mul(sun);
  let glow = S.float(0.7).add(pulse.mul(1.1));
  if (fire) {
    // the gates' run: a front on the flight (world z, falling as it runs ahead) lights each gate it passes, which then fades
    const front = S.uniform(-1e9);
    const since = P.z.sub(front).div(RUN_SPEED);
    glow = S.float(0.8).add(S.step(0, since).mul(S.exp(since.mul(-AFTERGLOW))).mul(3.2));
    m.userData.front = front;
  }
  const lit = stone.add(lamp.mul(lampMask).mul(glow));
  m.colorNode = S.vec4(S.mix(lit, u.colA.mul(0.035), far).mul(u.fade), 1);
  if (spin) {
    // the blades (tag 2) turn about the fan's axis by an angle the `fans` life advances (Motion's share, held at Still)
    const a = S.uniform(0);
    m.userData.spin = a;
    const c = S.cos(a);
    const s = S.sin(a);
    const x = S.positionGeometry.x;
    const y = S.positionGeometry.y;
    const blade = S.step(1.5, tag).mul(S.float(1).sub(S.step(2.5, tag)));
    m.positionNode = placed(S, S.vec3(S.mix(x, x.mul(c).sub(y.mul(s)), blade), S.mix(y, x.mul(s).add(y.mul(c)), blade), S.positionGeometry.z));
  }
  if (follow) {
    // the piece follows the section: its (x, y) scaled about the axis by the reach at its angle (0 the floor, pi the roof)
    const x = S.positionGeometry.x;
    const dy = S.positionGeometry.y.sub(GATE.y);
    const k = reachOf(S, formOf(ctx), S.atan(x, dy.negate()));
    m.positionNode = placed(S, S.vec3(x.mul(k), dy.mul(k).add(GATE.y), S.positionGeometry.z));
  }
  return m;
}

const chamber = {
  geometry: (T) => merge(T, chamberParts(T)),
  material: (ctx) => body(ctx, { shade: 0.32, follow: true }),
  weight: 1, radius: 1, size: [1, 1.25], place: 'around', spin: false,
};

const branch = {
  geometry: (T) => merge(T, branchParts(T)),
  material: (ctx) => {
    const m = body(ctx, { shade: 0.26, follow: true });
    m.side = ctx.T.DoubleSide;
    return m;
  },
  weight: 0.8, radius: 1, size: [1, 1], place: 'around', spin: false,
};

const catwalk = {
  geometry: (T) => merge(T, catwalkParts(T)),
  material: (ctx) => body(ctx, { shade: 0.3, follow: true }),
  weight: 0.8, radius: 1, size: [1, 1], place: 'around', spin: false,
};

const fan = {
  geometry: (T) => merge(T, fanParts(T)),
  material: (ctx) => body(ctx, { shade: 0.5, spin: true }),
  weight: 0.7, radius: 6.5, size: [0.9, 1.4], reach: [0, 4], arc: [PI * 0.15, PI * 0.85], spin: false, extras: true,
};

const gate = {
  geometry: (T) => merge(T, gateParts(T)),
  material: (ctx) => body(ctx, { shade: 0.4, fire: true, follow: true }),
  weight: 1.1, radius: 1, size: [1, 1], place: 'around', spin: false, extras: true,
};

// ---- life

/** A number 0 to 1 from two whole numbers (a murmur finaliser chained), the same everywhere. */
const hash2 = (a, b) => {
  let x = (Math.imul(a | 0, 0x9e3779b1) ^ Math.imul(b | 0, 0x85ebca6b)) | 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
};
const seedOf = (seed) => Math.floor(seed * 4096) | 0;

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
  wall.x = seam.flightX(z) + (axis?.axisX ?? 0) + (tube.a * s - inset) * sn;
  wall.y = (axis?.axisY ?? 0) - (tube.b * s - inset) * cs;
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

/** A plain emissive material: `colour` (a node), the far end fading to the dark as the walls do. `soft` (steam) fades the rim of a
 * sphere and the puffs near the camera, so a puff is a haze and never a ball. */
function glowMaterial(ctx, colour, { blend = false, soft = false } = {}) {
  const { S, T, u } = ctx;
  const m = new T.MeshBasicNodeMaterial();
  const P = S.positionWorld;
  const dist = S.length(P.sub(S.cameraPosition));
  const far = S.smoothstep(40, 330, dist);
  let k = S.float(1).sub(far);
  if (soft) {
    const facing = S.abs(S.normalWorld.dot(S.normalize(S.cameraPosition.sub(P))));
    k = k.mul(S.pow(facing, 2)).mul(S.smoothstep(14, 60, dist));
  }
  m.colorNode = S.vec4(colour.mul(k).mul(u.fade), 1);
  if (blend) {
    m.transparent = true;
    m.depthWrite = false;
    m.blending = T.AdditiveBlending;
  }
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

const RACERS = 24;
const RACE_SPAN = 360;

/** Lamps racing along the walls: each a streak in its lane round the tube, running along it, brighter on the beat. */
const racers = () => {
  const state = { phase: 0, level: 1, live: true, beat: 0, seed: 0 };
  const lane = new Float32Array(RACERS);
  const speed = new Float32Array(RACERS);
  const start = new Float32Array(RACERS);
  let glow = null;
  let mesh = null;
  return {
    name: 'racers',
    build(ctx, seed, kit) {
      if (!ctx.S || !kit.root) return;
      state.seed = seedOf(seed);
      for (let i = 0; i < RACERS; i++) {
        lane[i] = (hash2(state.seed, i * 7 + 1) * 2 - 1) * 2.3;
        const way = hash2(state.seed, i * 7 + 2) < 0.5 ? -1 : 1;
        speed[i] = way * (70 + 90 * hash2(state.seed, i * 7 + 3));
        start[i] = hash2(state.seed, i * 7 + 4) * RACE_SPAN;
      }
      const { S, u } = ctx;
      glow = S.uniform(1);
      const colour = S.mix(u.colA, u.colB, S.fract(S.positionWorld.z.mul(0.013))).mul(glow).mul(2.4);
      mesh = pool(ctx, kit.root, 'racers', new ctx.T.BoxGeometry(1, 1, 1), glowMaterial(ctx, colour), RACERS);
    },
    update(ctx, frame, kit) {
      const seam = ctx.terrain;
      if (!mesh || !seam?.tube || !frame.cam) return;
      clockOf(state, frame);
      if (state.live) {
        const ev = frame.events;
        for (let i = 0; ev && i < ev.length; i++) if (ev[i].type === 'beat') state.beat = 1;
      }
      state.beat *= Math.exp(-(frame.dt ?? 0) * 5);
      glow.value = 0.7 + 1.1 * state.beat + 0.6 * (frame.u?.loud ?? 0);
      const m = mesh.instanceMatrix.array;
      const camZ = frame.cam.z;
      for (let i = 0; i < RACERS; i++) {
        let u = (start[i] + state.phase * speed[i]) % RACE_SPAN;
        if (u < 0) u += RACE_SPAN;
        const z = camZ - 20 - u;
        const w = onWall(seam, z, lane[i], 1.2);
        // a streak that comes in at the camera's end of the span shrinks away before it reaches the view
        const grow = Math.min(1, Math.max(0, (u - 20) / 40));
        put(m, i, w.x, w.y, z, 0.9 * grow, 0.9 * grow, 14 * grow);
      }
      mesh.instanceMatrix.needsUpdate = true;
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

/** The section's form weights into the pieces' shared uniform each frame. */
const section = () => ({
  name: 'section',
  update(ctx) {
    const w = ctx.terrain?.shape?.w;
    if (w && formU) formU.value.set(w[0], w[1], w[2], w[3]);
  },
});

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

const NOZZLES = 12;
const PUFFS = 2;
const SPARKS = 40;
const VENT_CELL = 40;
const SPARK_BURST = 6;

/** Steam rising from nozzles in the walls and sparks thrown by a snare: the nozzles are seeded cells along the flight, a
 * puff is a phase of the music's clock, a snare swells the steam and throws sparks from the nearest nozzle ahead. */
const vents = () => {
  const state = { phase: 0, level: 1, live: true, snare: 0, seed: 0, count: 0 };
  const nozzle = { z: new Float32Array(NOZZLES), theta: new Float32Array(NOZZLES), on: new Uint8Array(NOZZLES), cell: new Int32Array(NOZZLES) };
  const spark = {
    x: new Float32Array(SPARKS), y: new Float32Array(SPARKS), z: new Float32Array(SPARKS),
    vx: new Float32Array(SPARKS), vy: new Float32Array(SPARKS), vz: new Float32Array(SPARKS), life: new Float32Array(SPARKS),
  };
  let steam = null;
  let sparks = null;
  let next = 0;
  return {
    name: 'vents',
    build(ctx, seed, kit) {
      if (!ctx.S || !kit.root) return;
      state.seed = seedOf(seed);
      const { S, u } = ctx;
      const mist = S.mix(S.vec3(0.55, 0.62, 0.7), u.colA, 0.25).mul(0.5);
      steam = pool(ctx, kit.root, 'steam', new ctx.T.IcosahedronGeometry(1, 2), glowMaterial(ctx, mist, { blend: true, soft: true }), NOZZLES * PUFFS);
      const hot = S.mix(u.colB, S.vec3(1, 0.9, 0.6), 0.5).mul(2.2);
      sparks = pool(ctx, kit.root, 'sparks', new ctx.T.BoxGeometry(1, 1, 1), glowMaterial(ctx, hot), SPARKS);
      nozzle.cell.fill(0x7fffffff);
    },
    update(ctx, frame, kit) {
      const seam = ctx.terrain;
      if (!steam || !seam?.tube || !frame.cam) return;
      const dt = frame.dt ?? 0;
      clockOf(state, frame);
      const camZ = frame.cam.z;
      // the nozzles of the cells ahead: each cell's own, from the seed
      const lo = Math.floor((camZ - 320) / VENT_CELL);
      let throwAt = -1;
      for (let c = lo; c < lo + NOZZLES; c++) {
        const s = ((c % NOZZLES) + NOZZLES) % NOZZLES;
        if (nozzle.cell[s] !== c) {
          nozzle.cell[s] = c;
          nozzle.on[s] = hash2(state.seed, c * 5 + 1) < 0.62 ? 1 : 0;
          nozzle.z[s] = (c + 0.2 + 0.6 * hash2(state.seed, c * 5 + 2)) * VENT_CELL;
          nozzle.theta[s] = (hash2(state.seed, c * 5 + 3) * 2 - 1) * 2.5;
        }
      }
      if (state.live) {
        const ev = frame.events;
        for (let i = 0; ev && i < ev.length; i++) {
          if (ev[i].type === 'snare') {
            state.snare = 1;
            state.count++;
            throwAt = state.count;
          }
        }
      }
      state.snare *= Math.exp(-dt * 6);
      // a burst from the nozzle whose depth is nearest 70 units ahead
      if (throwAt >= 0 && state.level > 0) {
        let best = -1;
        let gap = 1e9;
        for (let s = 0; s < NOZZLES; s++) {
          if (!nozzle.on[s]) continue;
          const d = Math.abs(camZ - nozzle.z[s] - 70);
          if (d < gap) { gap = d; best = s; }
        }
        if (best >= 0) {
          const w = onWall(seam, nozzle.z[best], nozzle.theta[best], 1);
          for (let k = 0; k < SPARK_BURST; k++) {
            const i = next;
            next = (next + 1) % SPARKS;
            const h = throwAt * 13 + k;
            spark.x[i] = w.x; spark.y[i] = w.y; spark.z[i] = w.z;
            const out = 9 + 9 * hash2(state.seed, h * 3 + 1);
            spark.vx[i] = w.nx * out + (hash2(state.seed, h * 3 + 2) - 0.5) * 8;
            spark.vy[i] = w.ny * out + 3 + 5 * hash2(state.seed, h * 3 + 3);
            spark.vz[i] = (hash2(state.seed, h * 3 + 4) - 0.5) * 10;
            spark.life[i] = 0.55 + 0.45 * hash2(state.seed, h * 3 + 5);
          }
        }
      }
      // the steam: two puffs on each nozzle, a phase of the clock, widening as they rise and thinning away
      const sm = steam.instanceMatrix.array;
      const swell = 1 + 0.9 * state.snare;
      for (let s = 0; s < NOZZLES; s++) {
        for (let p = 0; p < PUFFS; p++) {
          const i = s * PUFFS + p;
          if (!nozzle.on[s]) { put(sm, i, 0, 0, 0, 0, 0, 0); continue; }
          let ph = (state.phase * 0.45 + hash2(state.seed, nozzle.cell[s] * 5 + 4) + p / PUFFS) % 1;
          if (ph < 0) ph += 1;
          const w = onWall(seam, nozzle.z[s], nozzle.theta[s], 1);
          const size = (0.7 + 3.4 * ph) * (1 - ph * ph * ph) * swell;
          put(sm, i, w.x + w.nx * ph * 9, w.y + w.ny * ph * 9 + ph * 2.5, w.z, size, size, size);
        }
      }
      steam.instanceMatrix.needsUpdate = true;
      // the sparks: thrown, pulled down, gone with their life
      const pm = sparks.instanceMatrix.array;
      const step = state.level > 0 && state.live ? dt : 0;
      for (let i = 0; i < SPARKS; i++) {
        if (spark.life[i] <= 0) { put(pm, i, 0, 0, 0, 0, 0, 0); continue; }
        spark.life[i] -= step;
        spark.vy[i] -= 22 * step;
        spark.x[i] += spark.vx[i] * step;
        spark.y[i] += spark.vy[i] * step;
        spark.z[i] += spark.vz[i] * step;
        const k = Math.max(0, Math.min(1, spark.life[i] * 2));
        put(pm, i, spark.x[i], spark.y[i], spark.z[i], 0.35 * k, 0.35 * k, 0.9 * k);
      }
      sparks.instanceMatrix.needsUpdate = true;
    },
  };
};

/** The distance past the camera at which a run has faded out and is parked. */
const RUN_PARK = 2400;
const PARKED = -1e9;

/** The gates fire in a run: a beat sends a front down the flight from the camera, each gate it passes flares and fades. The
 * front keeps running after the window and parks once it has gone, so no gate holds a glow with nothing firing; a beat
 * is taken only when the last run is past the window. */
const gates = () => {
  const state = { front: PARKED };
  let uniform = null;
  return {
    name: 'gates',
    extras: true,
    build() {
      uniform = null;
      state.front = PARKED;
    },
    attach(ctx, kit) {
      const mesh = kit.root?.children?.find((c) => c.name === 'fill-gate');
      uniform = mesh?.material?.userData?.front ?? null;
    },
    update(ctx, frame, kit) {
      if (!uniform || !frame.cam) return;
      const level = frameLevel(frame);
      const live = !frame.cues?.mute && !frame.cues?.pause;
      const camZ = frame.cam.z;
      if (state.front > PARKED / 2) {
        state.front -= RUN_SPEED * (frame.dt ?? 0) * level;
        if (state.front < camZ - RUN_PARK) state.front = PARKED;
      }
      if (live && level > 0 && state.front < camZ - 420) {
        const ev = frame.events;
        for (let i = 0; ev && i < ev.length; i++) if (ev[i].type === 'beat') state.front = camZ - 10;
      }
      uniform.value = state.front;
    },
  };
};

/** The fans turn: the blades' angle advances with Motion's level and the bass, so Still holds them and a mute or a pause stops them. */
const fans = () => {
  const state = { angle: 0 };
  let uniform = null;
  return {
    name: 'fans',
    extras: true,
    build() {
      uniform = null;
      state.angle = 0;
    },
    attach(ctx, kit) {
      const mesh = kit.root?.children?.find((c) => c.name === 'fill-fan');
      uniform = mesh?.material?.userData?.spin ?? null;
    },
    update(ctx, frame, kit) {
      if (!uniform) return;
      const live = !frame.cues?.mute && !frame.cues?.pause;
      if (live) state.angle += (frame.dt ?? 0) * frameLevel(frame) * (2.4 + 1.5 * (frame.u?.bass ?? 0));
      state.angle %= TAU;
      uniform.value = state.angle;
    },
  };
};

export default registerFill('tunnel', {
  surfaces: Object.fromEntries(SURFACE_ORDER.map((name) => [name, SURFACES[name]])),
  pieces: { chamber, branch, catwalk, fan, gate },
  life: [racers, vents, gates, fans, streaks, section, openings],
});
