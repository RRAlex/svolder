/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The underwater world's fill (the contract is worlds/fill.js's): six surfaces of the seabed and the water over it (sand,
// rock, coral, an ice sheet overhead, the abyss, the view cut at the waterline), three set pieces standing on the seabed
// (reef arches, sunken pillars, vents) and two kinds of life (shoals of glints, clouds of points of light that turn on the
// bass and flash on the hats, and manta shadows gliding over the floor). The shaders are tsl/underwater-fill.js's; the world (worlds/underwater.js) wires the surfaces' blend
// and the camera-level amounts. Pieces stand at one side of the flight line each (an arch and a vent at its right, a
// pillar at its left: the placer's `arc` is one range) with their feet in the seabed, so a `floor` anchor sets them.
//
//   archGeometry(T), pillarGeometry(T), ventGeometry(T)
//                         the pieces' geometry (new each call): a lofted tube of jittered rings with its base in the
//                         seabed (the arch's centre line is a half ellipse in the xy plane, `ARCH`)
//   shoalGeometry(T), shadowGeometry(T)
//                         a glint (one unit quad the shader turns toward the camera) and the manta's shadow (a flat shape in
//                         the xz plane, its nose toward -z)
//   shoalPlan(seed, cloud, place)
//                         the seed's shoals into two `GLINTS`-entry float arrays (four floats each): a glint's place in its cloud
//                         (x, y, z, its gate 0 to 1) and its cloud's (lateral offset from the flight line, phase along the
//                         flight 0 to 1, height over the camera, spin); pure in the seed
//   ARCH, PILLAR, VENT    the pieces' numbers (units): the placer's `radius` of each is the geometry's own horizontal reach
//   MANTAS                how many shadows glide

import { registerFill } from '../fill.js';
import { hashStr, mulberry } from '../../rng.js';
import { askedWord } from '../looks.js';
import { frameLevel } from '../../layers/marks.js';
import { seabedY } from '../../tsl/underwater.js';
import {
  GLINTS, SHOALS, SHOAL_GLINTS, SURFACES, VENT_HEIGHT, pieceMaterial, shadowMaterial, shoalMaterial, surfaceFns,
} from '../../tsl/underwater-fill.js';

const TAU = Math.PI * 2;

/** An integer hash of two numbers to [0, 1), for the jitter of a ring (no closure, no table). */
const hash = (a, b) => {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

export const ARCH = Object.freeze({ half: 9, rise: 11, foot: 8, radius: 12.6 });
export const PILLAR = Object.freeze({ top: 18, foot: 8, radius: 3.9 });
export const VENT = Object.freeze({ top: VENT_HEIGHT, foot: 3, radius: 4.9 });
export const MANTAS = 3;
/** The shoals' numbers: how far to a side of the flight line (units), the height over the camera, the cloud's radius. */
export const SHOAL = Object.freeze({ lateral: [6, 14], lift: [-1, 6], radius: [3.5, 7] });

// the axes of a ring's plane (`a`, `b`): the tube runs along their cross product, the same way round for every piece
const AXIS_A = Object.freeze([0, 0, 1]);
const AXIS_B = Object.freeze([1, 0, 0]);
const DEPTH = Object.freeze([0, 0, 1]);

/** A tube through `rings` (`{ x, y, z, r, jag, drop, a, b }`: a centre, a radius with a share of jitter, how far the ring's
 * vertices jitter in y, and the two axes of its plane), `sides` round, the ends closed at the centre of the first and last
 * ring (`cap` units in toward the tube). */
function loft(T, rings, sides, cap) {
  const position = [];
  const index = [];
  for (let i = 0; i < rings.length; i++) {
    const q = rings[i];
    for (let s = 0; s < sides; s++) {
      const phi = (s / sides) * TAU;
      const w = q.r * (1 + (q.jag ?? 0) * (hash(i, s) - 0.5));
      const ca = Math.cos(phi) * w;
      const sa = Math.sin(phi) * w;
      const dy = (q.drop ?? 0) * (hash(i, s + 101) - 0.5) * 2;
      position.push(q.x + ca * q.a[0] + sa * q.b[0], q.y + ca * q.a[1] + sa * q.b[1] + dy, q.z + ca * q.a[2] + sa * q.b[2]);
    }
  }
  for (let i = 0; i < rings.length - 1; i++) {
    for (let s = 0; s < sides; s++) {
      const a = i * sides + s;
      const b = i * sides + ((s + 1) % sides);
      const c = (i + 1) * sides + s;
      const d = (i + 1) * sides + ((s + 1) % sides);
      index.push(a, b, c, b, d, c);
    }
  }
  // the ends: a fan to one vertex at each end's centre, drawn in toward the tube
  const ends = [[0, rings[0], 1], [rings.length - 1, rings[rings.length - 1], -1]];
  for (const [i, q, toward] of ends) {
    const centre = position.length / 3;
    position.push(q.x, q.y + toward * cap, q.z);
    for (let s = 0; s < sides; s++) {
      const a = i * sides + s;
      const b = i * sides + ((s + 1) % sides);
      if (toward > 0) index.push(centre, b, a); else index.push(centre, a, b);
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(position, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** A half-ellipse arch standing on two legs: the centre line rises from the seabed (its feet `foot` units in), curves over
 * and comes down, the radius thinning toward the crown. */
export function archGeometry(T) {
  const rings = [];
  const add = (x, y, r, tx, ty) => {
    const n = Math.hypot(tx, ty) || 1;
    rings.push({ x, y, z: 0, r, jag: 0.25, a: [-ty / n, tx / n, 0], b: DEPTH });
  };
  add(-ARCH.half, -ARCH.foot, 2.5, 0, 1);
  add(-ARCH.half, -ARCH.foot / 2, 2.4, 0, 1);
  const steps = 14;
  for (let i = 0; i <= steps; i++) {
    const th = Math.PI - (i / steps) * Math.PI;
    const x = ARCH.half * Math.cos(th);
    const y = ARCH.rise * Math.sin(th);
    // the ellipse's tangent, going from the left foot over the crown
    add(x, y, 2.3 - 0.8 * Math.sin(th), ARCH.half * Math.sin(th), -ARCH.rise * Math.cos(th));
  }
  add(ARCH.half, -ARCH.foot / 2, 2.4, 0, -1);
  add(ARCH.half, -ARCH.foot, 2.5, 0, -1);
  return loft(T, rings, 9, 0);
}

/** A column with a flared foot in the seabed and a broken, jagged top. */
export function pillarGeometry(T) {
  const at = (y, r, extra = {}) => ({ x: 0, y, z: 0, r, jag: 0.12, a: AXIS_A, b: AXIS_B, ...extra });
  return loft(T, [
    at(-PILLAR.foot, 3.4), at(0, 2.3), at(PILLAR.top * 0.35, 2.1), at(PILLAR.top * 0.75, 1.95), at(PILLAR.top, 1.85, { drop: 1.6, jag: 0.2 }),
  ], 10, 1.2);
}

/** A chimney with a wide foot in the seabed, a rim and a cup at its mouth (the glow of the shader is in the cup). */
export function ventGeometry(T) {
  const at = (y, r) => ({ x: 0, y, z: 0, r, jag: 0.14, a: AXIS_A, b: AXIS_B });
  return loft(T, [
    at(-VENT.foot, 4.6), at(0, 2.5), at(5, 1.9), at(VENT.top * 0.87, 1.6), at(VENT.top, 1.7), at(VENT.top, 1.1), at(VENT.top - 1, 1),
  ], 9, 1);
}

/** A glint: a unit quad in the xy plane (the shader turns it toward the camera). */
export function shoalGeometry(T) {
  return new T.PlaneGeometry(1, 1);
}

/** The seed's shoals: each a cloud of `SHOAL_GLINTS` points (a soft ellipsoid, flatter than wide, never a body) that drifts
 * 6 to 14 units to one side of the flight line. `cloud` takes each glint's place in its cloud and gate, `place` its cloud's
 * lateral offset, phase along the flight, height over the camera and spin (both `GLINTS * 4` floats). */
export function shoalPlan(seed, cloud, place) {
  const r = mulberry(hashStr(`shoal:${seed}`));
  for (let k = 0; k < SHOALS; k++) {
    const side = r() < 0.5 ? -1 : 1;
    const lateral = side * (SHOAL.lateral[0] + r() * (SHOAL.lateral[1] - SHOAL.lateral[0]));
    const phase = r();
    const lift = SHOAL.lift[0] + r() * (SHOAL.lift[1] - SHOAL.lift[0]);
    const radius = SHOAL.radius[0] + r() * (SHOAL.radius[1] - SHOAL.radius[0]);
    const spin = (r() < 0.5 ? -1 : 1) * (0.35 + r() * 0.5);
    for (let j = 0; j < SHOAL_GLINTS; j++) {
      const o = (k * SHOAL_GLINTS + j) * 4;
      cloud[o] = (r() + r() - 1) * radius;
      cloud[o + 1] = (r() + r() - 1) * radius * 0.45;
      cloud[o + 2] = (r() + r() - 1) * radius;
      cloud[o + 3] = r();
      place[o] = lateral;
      place[o + 1] = phase;
      place[o + 2] = lift;
      place[o + 3] = spin;
    }
  }
}

/** The shadow of a manta ray: wide wings, a short body and a long thin tail, in the xz plane, the nose toward -z. */
export function shadowGeometry(T) {
  const o = [[0, -2.4], [5, 0.2], [2.2, 1], [0.2, 1.6], [0, 6.5], [-0.2, 1.6], [-2.2, 1], [-5, 0.2]];
  const position = [];
  for (let i = 0; i < o.length; i++) {
    const p = o[i];
    const q = o[(i + 1) % o.length];
    position.push(0, 0, 0, p[0], 0, p[1], q[0], 0, q[1]);
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(position, 3));
  return geometry;
}

const one = (T, count, material, geometry, name, kit) => {
  const mesh = new T.InstancedMesh(geometry, material, count);
  // the instance matrices are the identity: the glints are placed in the shader (a place that is a function of the clock)
  const identity = new T.Matrix4();
  for (let i = 0; i < count; i++) mesh.setMatrixAt(i, identity);
  mesh.instanceMatrix.needsUpdate = true;
  mesh.frustumCulled = false;
  mesh.name = name;
  kit.root.add(mesh);
  return mesh;
};

/** Shoals of glints: the clouds turn with the bass and the kick at the Motion level (a still holds them where the seed put
 * them), and the glints flash on hat events (a flash rolls on the event, falls away between them; nothing flashes while
 * silent, paused or muted, at Still, or where the budget's effects are off). Quiet drift is the shader's clock. */
const shoalLife = () => {
  let glint = null;
  let turn = 0;
  let bass = 0;
  let flash = 0;
  let asked = null;
  const cloud = new Float32Array(GLINTS * 4);
  const place = new Float32Array(GLINTS * 4);
  return {
    name: 'shoal',
    /** The clouds' turn so far (radians) and the flash now (0 to 1), for the checks. */
    get turn() { return turn; },
    get flash() { return flash; },
    build(ctx, seed, kit) {
      asked = askedWord(globalThis.location?.search, 'shoal:', ['on', 'off']);
      if (asked === 'off') return;
      shoalPlan(seed, cloud, place);
      glint = shoalMaterial(ctx, cloud, place);
      one(ctx.T, GLINTS, glint.material, shoalGeometry(ctx.T), 'shoal', kit);
      turn = 0;
      bass = 0;
      flash = 0;
    },
    update(ctx, frame) {
      if (!glint) return;
      const level = frameLevel(frame);
      const dt = Math.min(0.25, Math.max(0, frame.dt ?? 0));
      const want = (frame.u?.bass ?? 0) * 0.7 + (frame.director?.groove?.kick ?? 0) * 0.6;
      bass += (want - bass) * (1 - Math.exp(-dt * 6));
      const live = level > 0 && !frame.cues?.mute && !frame.cues?.pause;
      if (live) turn += dt * level * (0.12 + 2.4 * bass);
      flash *= Math.exp(-dt * 7);
      if (live && (frame.wfx !== false || asked === 'on') && frame.events) {
        for (const e of frame.events) if (e.type === 'hat') flash = Math.max(flash, level * Math.min(1, e.amp ?? 1));
      }
      if (!live || (frame.wfx === false && asked !== 'on')) flash = 0;
      glint.turn.value = turn;
      glint.bass.value = bass * level;
      glint.flash.value = flash;
    },
    dispose() {
      glint = null;
    },
  };
};

/** Manta shadows: `MANTAS` flat shapes on the seabed, each gliding at its own pace along its own heading, wrapping round the
 * camera so there is always one in reach and none ever pops (they are faded out before the wrap). */
const mantaLife = () => {
  const home = new Float32Array(MANTAS * 4); // x about the camera, z about the camera, speed, size
  let mesh = null;
  let phase = 0;
  return {
    name: 'manta',
    build(ctx, seed, kit) {
      for (let i = 0; i < MANTAS; i++) {
        const h = hashStr(`manta:${seed}:${i}`);
        home[i * 4] = ((h % 1000) / 1000 - 0.5) * 90;
        home[i * 4 + 1] = (((h >>> 10) % 1000) / 1000) * 560;
        home[i * 4 + 2] = 4 + ((h >>> 20) % 100) / 100 * 5;
        home[i * 4 + 3] = 1.7 + ((h >>> 5) % 100) / 100 * 1.1;
      }
      phase = 0;
      mesh = new ctx.T.InstancedMesh(shadowGeometry(ctx.T), shadowMaterial(ctx), MANTAS);
      mesh.frustumCulled = false;
      mesh.name = 'manta-shadow';
      kit.root.add(mesh);
    },
    update(ctx, frame) {
      if (!mesh || !frame.cam) return;
      phase += Math.min(0.25, Math.max(0, frame.dt ?? 0)) * frameLevel(frame);
      const seam = ctx.terrain;
      const m = mesh.instanceMatrix.array;
      for (let i = 0; i < MANTAS; i++) {
        const o = i * 4;
        // along the flight (toward -z) at the shadow's own pace, wrapped to a stretch of 560 units about the camera
        const along = ((((home[o + 1] - phase * home[o + 2] - frame.cam.z + 280) % 560) + 560) % 560) - 280;
        const x = frame.cam.x + home[o] + Math.sin(phase * 0.17 + i * 2.1) * 9;
        const z = frame.cam.z + along;
        const y = (seam?.floorAt ? seam.floorAt(x, z) : seabedY(seam?.height ? seam.height(x, z, 4) : 0)) + 0.18;
        // facing the way it glides (-z), swaying a little
        const yaw = Math.sin(phase * 0.17 + i * 2.1 + 0.5) * 0.25;
        const s = home[o + 3];
        const cs = Math.cos(yaw) * s;
        const sn = Math.sin(yaw) * s;
        const j = i * 16;
        m[j] = cs; m[j + 1] = 0; m[j + 2] = -sn; m[j + 3] = 0;
        m[j + 4] = 0; m[j + 5] = s; m[j + 6] = 0; m[j + 7] = 0;
        m[j + 8] = sn; m[j + 9] = 0; m[j + 10] = cs; m[j + 11] = 0;
        m[j + 12] = x; m[j + 13] = y; m[j + 14] = z; m[j + 15] = 1;
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      mesh = null;
    },
  };
};

const arch = {
  geometry: archGeometry,
  material: (ctx) => pieceMaterial(ctx, 'arch'),
  weight: 1,
  radius: ARCH.radius,
  size: [1, 1.25],
  reach: [0, 14],
  arc: [-0.02, 0.02],
  anchor: 'floor',
};
const pillar = {
  geometry: pillarGeometry,
  material: (ctx) => pieceMaterial(ctx, 'pillar'),
  weight: 1,
  radius: PILLAR.radius,
  size: [1, 1.7],
  reach: [0, 18],
  arc: [Math.PI - 0.02, Math.PI + 0.02],
  anchor: 'floor',
};
const vent = {
  geometry: ventGeometry,
  material: (ctx) => pieceMaterial(ctx, 'vent'),
  weight: 1.3,
  radius: VENT.radius,
  size: [0.8, 1.5],
  reach: [0, 22],
  arc: [-0.02, 0.02],
  anchor: 'floor',
};

export default registerFill('underwater', {
  surfaces: Object.fromEntries(SURFACES.map((name) => [name, surfaceFns(name)])),
  pieces: { arch, pillar, vent },
  life: [shoalLife, mantaLife],
  // the water is fully the deep colour at 260 units: nothing is placed further out than the view reaches
  window: { ahead: 260, behind: 48 },
});
