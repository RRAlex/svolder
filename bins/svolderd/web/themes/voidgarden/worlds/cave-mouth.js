/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The cave mouth of the tunnel: the `approach` journey (ground -> tunnel) flies into an opening in a hillside. A
// mound of rock stands on the flight line ahead, its front face cut by a round, rough-edged opening that bores
// into the hill; the camera is steered into the opening, so the cover that hides the world's switch is the dark
// inside the mouth, and the tube's first metres are lit by daylight from behind it.
//
//   MOUTH                the one record the move, the hillside layer and the tunnel share (a page runs one
//                        approach at a time): `planted` (the mouth has its place), `entered` (the tunnel took
//                        over), the opening's pole `x`, `y`, `z` (the middle of its rim, the hill's nearest
//                        point), the camera's goal `ex`, `ey`, `ez` inside the bore, the `floor` under it, the
//                        `shape`, the `terrain` seam it reads and the rig speed it has measured
//   shapeOf(seed, out)   -> the hill's numbers for a seed (`R` the opening's mean radius, `Ax`, `Ay`, `Az` the
//                        semi-axes of the mound, the rim's three phases and the lumps' offset, `form` 0: round): pure
//   rimAt(shape, theta)  the opening's radius at the angle `theta` round its axis; `shape.form` 1 to 3 cuts the sponge corridor's
//                        square, hex or flower section (the next tunnel visit's first form, tunnel-sponge.js `UPCOMING`)
//   fillShape(shape, position, cm)
//                        write the hill's vertices (`ROWS` x `AROUND`, x y z each, with `cm` = [rim, inside] for each:
//                        0 at the rim, rising along the face; 0 at the rim, 1 at the bore's end) in the hill's own
//                        frame (the pole at the origin, +z toward the camera): pure in the shape
//   shapeIndex()         the triangles' index, the same for every seed
//   inRock(shape, x, y, z)
//                        whether a point in the hill's frame is inside the rock (the mound less the bore)
//   planMouth(pose, k, t)  place the mouth for the unmoved camera `pose` at the journey's `k` and page time `t`:
//                        while `k` is under `PLAN_UNTIL` it follows the rig, then it stays planted
//   steerMouth(pose, k, t) -> whether it moved `pose` (the move of the journey's first half): the camera keeps the rig's pace
//                        along the flight, eased onto the plan's place, and onto the goal's height and side, looking down the bore, so it
//                        passes inside the rim and never through rock
//   daylightAt(d)        the first-metres light's weight `d` units past the entry: 1 over the first half of `REACH`, easing to 0 from `REACH` on
//   resetMouth()         forget the plan (the journey ended, or a check starts again)
//   caveMouthLayer(ctx)  the layer factory: one mesh, one draw while the approach is in its first half, none
//                        otherwise (its material is compiled with the scene, so the first frame it shows builds nothing)
//
// The mesh is one `T.Mesh` of a static index whose vertices are written in place for a seed (the same arrays, no new
// buffer), shown with `count` 1 and hidden with `count` 0 (it stays visible, so a compile sees it). Its colour is
// the ground's own light (the sky layer's shading): rock in the palette's tint, lit by the sun and the sky, fogged,
// dark toward the bore, coming out of the haze over the journey's first fifth. A phone gets the same mesh.

import { hashStr, mulberry } from '../rng.js';
import { faceNormal } from '../tsl/lib.js';
import { UPCOMING, noteFrame } from './tunnel-sponge.js'; // the sponge visit's first form cuts the opening, and the budget it reads
import { hash2 as latticeHash } from '../proto/noise.js';
import { clamp, ease, mod, near, sst as smooth } from '../num.js';
import { geometryOf } from '../shapes.js';

const TAU = Math.PI * 2;
/** A softer noise over the land's lattice. */
const noise2 = (x, y) => {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = ease(fx);
  const uy = ease(fy);
  const a = latticeHash(ix, iy);
  const b = latticeHash(ix + 1, iy);
  const c = latticeHash(ix, iy + 1);
  const d = latticeHash(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
};

/** The journey's numbers: where the world changes (a fraction of it), the `k` the camera is in the bore by and the
 * one it is lined up on the axis by, the `k` the mouth follows the rig until, the journey's nominal seconds. */
export const SWITCH = 0.5;
export const IN_AT = 0.49;
export const LINED_AT = 0.26;
export const PLAN_UNTIL = 0.15;
export const JOURNEY_S = 8;

/** The hill's frame and the camera's goal: the bore's length and how far inside the pole plane the goal is (units). */
export const BORE = 18;
export const IN_DEPTH = 7;

/** The first metres' daylight: how far past the entry it reaches (units). */
export const REACH = 72;

/** The mesh: corners round the axis, rows of the face, rows of the bore (the cap is the first row). */
export const AROUND = 56;
export const FACE_ROWS = 22;
export const BORE_ROWS = 5;
export const ROWS = 1 + BORE_ROWS + 1 + FACE_ROWS;

/** The record the move, the layer and the tunnel share. */
export const MOUTH = {
  planted: false,
  entered: false,
  x: 0,
  y: 0,
  z: 0,
  ex: 0,
  ey: 0,
  ez: 0,
  floor: 0,
  seed: null,
  shape: {
    R: 11, Ax: 90, Ay: 58, Az: 90, p1: 0, p2: 0, p3: 0, off: 0,
  },
  terrain: null,
  speed: 14,
  vplan: 14 * JOURNEY_S,
  span: JOURNEY_S,
  lastK: 0,
  lastT: null,
  lastZ: 0,
};

export function resetMouth() {
  MOUTH.planted = false;
  MOUTH.entered = false;
  MOUTH.lastT = null;
  MOUTH.speed = 14;
  MOUTH.span = JOURNEY_S;
}

/** The hill of `seed`: the opening's radius (8 to 11 units), the mound's semi-axes and the rim's phases. */
export function shapeOf(seed, out = {}) {
  const rng = mulberry(hashStr(`cave-mouth:${seed}`));
  out.R = 8 + 3 * rng();
  out.Ax = 62 + 18 * rng();
  out.Ay = 28 + 10 * rng();
  out.Az = 50 + 14 * rng();
  out.p1 = rng() * TAU;
  out.p2 = rng() * TAU;
  out.p3 = rng() * TAU;
  out.off = rng() * 100;
  out.form = 0;
  return out;
}

/** The radius of the sponge corridor's section at `theta`, as a share of the mean radius: a square (form 1), a hexagon (2) or a flower (3). */
const sectionAt = (form, theta) => {
  if (form === 1) return 0.9 / Math.max(Math.abs(Math.cos(theta)), Math.abs(Math.sin(theta)));
  if (form === 2) {
    const edge = Math.PI / 3;
    const phi = mod(theta, edge) - edge / 2;
    return 0.92 / Math.cos(phi);
  }
  return 0.82 + 0.18 * Math.cos(5 * theta);
};

/** The opening's radius at the angle `theta`: the mean radius, three waves and a seeded rough edge (at least 0.7 of it). */
export function rimAt(shape, theta) {
  const form = shape.form ?? 0;
  if (form > 0) {
    const rough = (noise2(Math.cos(theta) * 3 + shape.off, Math.sin(theta) * 3 + shape.off) - 0.5) * 0.05;
    return shape.R * clamp(sectionAt(form, theta) * (1 + rough), 0.7, 1.3);
  }
  const w = 0.13 * Math.sin(3 * theta + shape.p1) + 0.08 * Math.sin(5 * theta + shape.p2) + 0.05 * Math.sin(9 * theta + shape.p3);
  const rough = (noise2(Math.cos(theta) * 3 + shape.off, Math.sin(theta) * 3 + shape.off) - 0.5) * 0.16;
  return shape.R * clamp(1 + w + rough, 0.7, 1.3);
}

/** The mound's radius in the face's plane at `theta` (where the ellipsoid ends). */
const edgeAt = (shape, theta) => {
  const c = Math.cos(theta) / shape.Ax;
  const s = Math.sin(theta) / shape.Ay;
  return 1 / Math.sqrt(c * c + s * s);
};

/** The rock's lumps: a small radial swell at a point of the face (a fraction of the radius, both signs). */
const lump = (shape, x, y) => (noise2(x * 0.05 + shape.off, y * 0.05 + shape.off * 0.7) - 0.5) * 0.07
  + (noise2(x * 0.17 + shape.off * 1.3, y * 0.17 - shape.off) - 0.5) * 0.025;

export function fillShape(shape, position, cm) {
  const { Az } = shape;
  const rim = new Float64Array(AROUND);
  for (let j = 0; j < AROUND; j++) rim[j] = rimAt(shape, (j / AROUND) * TAU);
  for (let r = 0; r < ROWS; r++) {
    for (let j = 0; j < AROUND; j++) {
      const th = (j / AROUND) * TAU;
      const c = Math.cos(th);
      const s = Math.sin(th);
      const edge = edgeAt(shape, th);
      const b0 = Math.asin(Math.min(0.98, rim[j] / edge));
      const zRim = Az * Math.cos(b0) - Az;
      const o = (r * AROUND + j) * 3;
      const a = (r * AROUND + j) * 2;
      let x;
      let y;
      let z;
      let face = 0;
      let inside = 0;
      if (r <= BORE_ROWS) {
        // the cap (r 0) closes the bore's end, the rows after it step out to the rim
        const t = 1 - r / (BORE_ROWS + 1);
        const k = r === 0 ? 0 : 1 - 0.2 * t;
        x = rim[j] * c * k;
        y = rim[j] * s * k;
        z = zRim - BORE * t;
        inside = t;
      } else {
        const f = (r - BORE_ROWS - 1) / FACE_ROWS;
        const beta = b0 + (Math.PI / 2 - b0) * f ** 1.25;
        x = edge * Math.sin(beta) * c;
        y = edge * Math.sin(beta) * s;
        z = Az * Math.cos(beta) - Az;
        face = f;
        if (f > 0) {
          // the lumps swell the face along the line from the mound's middle, none at the rim
          const e = 1 + lump(shape, x, y) * Math.min(1, f * 4) * Math.sin(beta);
          x *= e;
          y *= e;
          z = (z + Az) * e - Az;
        }
      }
      position[o] = x;
      position[o + 1] = y;
      position[o + 2] = z;
      cm[a] = face;
      cm[a + 1] = inside;
    }
  }
}

let shared = null;
/** The index of the triangles, the same for every seed (one array, made once). */
export function shapeIndex() {
  if (shared) return shared;
  const list = [];
  for (let r = 0; r < ROWS - 1; r++) {
    for (let j = 0; j < AROUND; j++) {
      const a = r * AROUND + j;
      const b = r * AROUND + ((j + 1) % AROUND);
      list.push(a, a + AROUND, b, b, a + AROUND, b + AROUND);
    }
  }
  shared = new Uint32Array(list);
  return shared;
}

/** Whether a point (`x`, `y`, `z` in the hill's frame, the pole at the origin) is inside the rock: in the mound (shrunk by
 * its lumps' reach) and not in the bore. */
export function inRock(shape, x, y, z) {
  const { Ax, Ay, Az } = shape;
  const e = (x / Ax) ** 2 + (y / Ay) ** 2 + ((z + Az) / Az) ** 2;
  if (e >= 0.985 || z > 0) return false;
  const th = Math.atan2(y, x);
  const rho = Math.hypot(x, y);
  if (z >= -BORE && rho < rimAt(shape, th)) return false;
  return true;
}

export const daylightAt = (d) => 1 - smooth(REACH * 0.5, REACH, d);

/** Terrain heights over the opening's patch: the floor of the bore sits on the highest of them. */
const floorOver = (seam, x, z, R) => {
  let top = 0;
  for (let i = -1; i <= 1; i++) {
    for (let j = 0; j <= 2; j++) top = Math.max(top, seam.height(x + i * R, z - j * 6));
  }
  return top + 0.4;
};

/** Where the mouth stands for the unmoved camera `pose` at `k` and page time `t`: the goal is where the rig will be when
 * the camera is in (the rig's measured speed over the rest of the way); the pole is `IN_DEPTH` before the goal. */
export function planMouth(pose, k, t) {
  const seam = MOUTH.terrain;
  if (!seam) return false;
  if (MOUTH.lastT !== null && t > MOUTH.lastT + 1e-6) {
    const dt = t - MOUTH.lastT;
    const share = near(dt, 21.4);
    MOUTH.speed += (clamp((MOUTH.lastZ - pose.z) / dt, 10, 30) - MOUTH.speed) * share;
    // the journey's own length (a Calm journey is longer): the page time one unit of `k` takes, measured the same way
    if (k > MOUTH.lastK + 1e-6) MOUTH.span += (clamp(dt / (k - MOUTH.lastK), 6, 18) - MOUTH.span) * share;
  }
  MOUTH.lastK = k;
  MOUTH.lastT = t;
  MOUTH.lastZ = pose.z;
  if (MOUTH.planted && k >= PLAN_UNTIL) return true;
  const shape = MOUTH.shape;
  MOUTH.vplan = MOUTH.speed * MOUTH.span;
  MOUTH.ez = pose.z - MOUTH.vplan * Math.max(0, IN_AT - k);
  MOUTH.z = MOUTH.ez + IN_DEPTH;
  // on the flight line, drawn most of the way (0.7) toward where the rig's own heading meets the goal's depth (at most 12 units off the line), so the
  // opening is where the camera already looks
  const line = seam.flightX ? seam.flightX(MOUTH.ez) : pose.x;
  const run = pose.z - pose.lookZ;
  const head = run > 1 ? pose.x + (pose.lookX - pose.x) * ((pose.z - MOUTH.ez) / run) : line;
  MOUTH.ex = line + clamp((head - line) * 0.7, -12, 12);
  MOUTH.x = MOUTH.ex;
  MOUTH.floor = floorOver(seam, MOUTH.x, MOUTH.z, shape.R * 0.7);
  MOUTH.y = MOUTH.floor + shape.R;
  MOUTH.ey = MOUTH.floor + shape.R * 0.78;
  MOUTH.planted = true;
  return true;
}

export function steerMouth(pose, k, t) {
  if (MOUTH.entered || !planMouth(pose, k, t)) return false;
  const wz = smooth(0, IN_AT, k);
  const wl = smooth(0, LINED_AT, k);
  // along the flight the camera keeps the rig's own way, corrected toward where the plan had the rig (the goal, then the
  // rig's planned speed back to it): the camera is at the goal exactly when `IN_AT` is reached
  const z = pose.z + wz * (MOUTH.ez + MOUTH.vplan * Math.max(0, IN_AT - k) - pose.z);
  const x = pose.x + wl * (MOUTH.ex - pose.x);
  const y = pose.y + wl * (MOUTH.ey - pose.y);
  const lx = pose.lookX + wl * (MOUTH.ex - pose.lookX);
  const ly = pose.lookY + wl * (MOUTH.ey - pose.lookY);
  const lz = pose.lookZ + wl * (MOUTH.ez - 30 - pose.lookZ);
  // a rig that ran past the goal never takes the camera beyond it: it waits in the bore
  pose.z = z < MOUTH.ez ? MOUTH.ez : z;
  pose.x = x;
  pose.y = y;
  pose.lookX = lx;
  pose.lookY = ly;
  pose.lookZ = lz;
  return true;
}

/** The layer: the hillside. */
export function caveMouthLayer(ctx) {
  const { T, S, u } = ctx;
  const sh = ctx.shading; // the sky layer's shading nodes (the sky layer is built first)
  const { env, fog, fogCol, nd2, mistI } = sh;
  const {
    float, vec2, vec3, vec4, mix, sin, max, normalize, dot, length, pow, select, smoothstep, clamp: clampNode,
    Fn, positionLocal, varying, cameraPosition, attribute, uniform, abs, fract, step,
  } = S;
  const group = new T.Group();
  group.name = 'cave-mouth';
  const position = new Float32Array(ROWS * AROUND * 3);
  const cm = new Float32Array(ROWS * AROUND * 2);
  const geometry = geometryOf(T, { position, cm: [cm, 2] }, shapeIndex(), 1e5);
  const U = { at: uniform(new T.Vector3()), appear: uniform(0), cells: uniform(0) };

  const material = new T.MeshBasicNodeMaterial();
  material.side = T.DoubleSide;
  const world = positionLocal.add(U.at);
  material.positionNode = world;
  const vW = varying(world, 'cmW');
  const toCam = world.sub(cameraPosition);
  const vMist = varying(mistI(toCam, length(toCam)), 'cmMist');
  const vE = varying(toCam, 'cmE');
  const vCm = varying(attribute('cm', 'vec2'), 'cmA');
  material.colorNode = Fn(() => {
    const V = vW.sub(cameraPosition);
    const dist = length(V);
    const vd = V.div(dist);
    let n = faceNormal(S, vE);
    n = select(dot(n, vd).greaterThan(0), n.negate(), n);
    // the rock's grain: two scales of noise lean the face, and strata run along it
    const a = nd2(vec2(vW.x.add(vW.z.mul(0.37)).mul(0.21), vW.y.mul(0.21)));
    const b = nd2(vec2(vW.x.mul(0.9).add(vW.z.mul(0.5)), vW.y.mul(0.9)).add(7));
    n = normalize(n.add(vec3(a.y.mul(0.2).add(b.y.mul(0.08)), a.z.mul(0.2).add(b.z.mul(0.08)), 0)));
    const strata = sin(vW.y.mul(0.62).add(a.x.mul(5))).mul(0.5).add(0.5);
    const tint = mix(u.colA, u.colB, 0.4);
    const own = ctx.lib.own('stone');
    const rock = mix(own.second.mul(0.8), own.main, strata.mul(0.55).add(b.x.mul(0.45)));
    const alb = mix(rock, tint.mul(0.6), 0.45).mul(env.albT);
    // the face is lit from the camera's side whatever way the mood's sun lies (a sun behind the hill would leave it a silhouette)
    const key = normalize(vec3(env.sunDir.x.mul(-0.5).add(0.3), env.sunDir.y.abs().add(0.5), env.sunDir.z.abs()));
    const dif = max(dot(n, key), 0);
    const lit = env.sunC.mul(env.sunI).mul(own.accent.mul(1.4));
    let col = alb.mul(lit.mul(dif).mul(1.5).add(env.ambC.mul(n.y.mul(0.5).add(0.4)))
      .add(env.zenC.mul(0.9).add(env.horC.mul(0.5)).mul(n.y.mul(0.6).add(0.4))));
    col = col.add(fogCol(vd).mul(pow(float(1).sub(max(dot(n, vd.negate()), 0)), 3)).mul(0.25));
    // the lip of the opening and the bore are in shadow, the bore black toward its end
    const lip = float(0.1).add(smoothstep(0, 0.03, vCm.x).mul(0.9));
    const bore = float(1).sub(smoothstep(0, 0.5, vCm.y));
    col = col.mul(lip).mul(bore);
    // a sponge visit's opening shows Menger cells in the bore and on the lip: a carpet of square holes at three scales, three
    // projections blended by the face's normal, the holes dark with the accent's glow in them
    const rel = vW.sub(U.at);
    const carpet = (uv) => {
      let m = float(1);
      let k = 1 / 4.4;
      for (let l = 0; l < 3; l++) {
        const q = fract(uv.mul(k));
        const h = step(1 / 3, q.x).mul(step(q.x, 2 / 3)).mul(step(1 / 3, q.y)).mul(step(q.y, 2 / 3));
        m = m.mul(float(1).sub(h));
        k *= 3;
      }
      return m;
    };
    const wn = abs(n);
    const solid = carpet(vec2(rel.y, rel.z)).mul(wn.x).add(carpet(vec2(rel.x, rel.z)).mul(wn.y)).add(carpet(vec2(rel.x, rel.y)).mul(wn.z))
      .div(wn.x.add(wn.y).add(wn.z));
    const area = max(smoothstep(0, 0.05, vCm.y), float(1).sub(smoothstep(0.02, 0.15, vCm.x)));
    const cellCol = mix(col.mul(0.22).add(u.colAccent.mul(0.16).mul(bore)), col, solid);
    col = mix(col, cellCol, U.cells.mul(area));
    col = fog(col, V, dist, vW.y, vMist);
    // the hill comes out of the haze over the journey's first fifth
    col = mix(fogCol(vd).mul(1.1), col, U.appear);
    // the corridor's own light falls out of the opening, and through the haze before the hill does: over the bore's walls, stronger where they are
    // whole, in bands that run in on the bass, and round the rim over the hill's face; the end of the bore stays dark
    const vivid = (c) => c.div(max(max(c.x, max(c.y, c.z)), 0.1));
    const run = pow(sin(vCm.y.mul(30).sub(u.time.mul(3))).mul(0.5).add(0.5), 4);
    const within = smoothstep(0, 0.02, vCm.y).mul(float(1).sub(smoothstep(0.1, 0.6, vCm.y)))
      .mul(solid.mul(0.75).add(0.25)).mul(run.mul(0.9).add(0.3));
    const round = pow(float(1).add(vCm.x.mul(13)), -2).mul(float(1).sub(step(0.0005, vCm.y)))
      .mul(alb.mul(1.2).add(0.04)).mul(b.x.mul(0.8).add(0.5));
    const inC = mix(mix(vivid(u.colAccent), vivid(u.colB), run.mul(0.6)), vivid(u.colA), smoothstep(0.02, 0.25, vCm.y));
    const outC = mix(vivid(u.colAccent), vivid(u.colB), 0.3);
    col = col.add(inC.mul(within).add(outC.mul(round)).mul(u.bass.mul(0.9).add(0.45)).mul(U.appear.mul(0.3).add(0.5)));
    return vec4(ctx.lib.frost(col, u.frost).mul(u.fade), 1);
  })();
  const mesh = new T.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.count = 0;
  mesh.renderOrder = 0;
  group.add(mesh);

  let made = null;
  /** The form the opening is cut in: the next tunnel visit's first form when that visit is the sponge corridor, else round. */
  const formNow = () => (UPCOMING.sponge ? UPCOMING.form : 0);
  const dress = (seed) => {
    if (made === seed && MOUTH.shape.form === formNow()) return;
    made = seed;
    MOUTH.seed = seed;
    shapeOf(seed, MOUTH.shape);
    MOUTH.shape.form = formNow();
    fillShape(MOUTH.shape, position, cm);
    geometry.attributes.position.needsUpdate = true;
  };
  MOUTH.terrain = null;
  resetMouth();
  dress(0);

  return {
    name: 'cavemouth',
    group: 'base',
    object: group,
    /** Probe for the checks: what the layer holds. */
    probe: () => ({
      shown: mesh.count > 0, appear: U.appear.value, at: U.at.value, planted: MOUTH.planted, seed: made, form: MOUTH.shape.form, cells: U.cells.value,
    }),
    // a world change builds the layers under a running journey: the hill, its plan and its material stay
    build(seed) {
      MOUTH.terrain = ctx.terrain ?? null;
      if (!MOUTH.planted) dress(seed);
    },
    update(frame) {
      noteFrame(frame); // the budget the next tunnel visit's pick reads
      // the opening is cut for the next tunnel visit's first form while the hillside is not seen (hidden, or just appearing)
      if ((mesh.count === 0 || U.appear.value < 0.04) && made !== null && MOUTH.shape.form !== formNow()) dress(made);
      const J = frame.vj?.journey ?? null;
      const mine = J !== null && J.kind === 'approach' && !J.reverse;
      if (!mine) {
        mesh.count = 0;
        if (MOUTH.planted || MOUTH.entered) resetMouth();
        return;
      }
      if (!MOUTH.planted || MOUTH.entered || J.k >= 1) {
        mesh.count = 0;
        return;
      }
      sh.sync(frame);
      U.cells.value = UPCOMING.sponge ? 1 : 0;
      U.at.value.set(MOUTH.x, MOUTH.y, MOUTH.z);
      U.appear.value = smooth(0, 0.2, J.k);
      mesh.count = 1;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      MOUTH.terrain = null;
      resetMouth();
    },
  };
}
