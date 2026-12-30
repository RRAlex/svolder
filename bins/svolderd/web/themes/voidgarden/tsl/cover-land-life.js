/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What lives between the cover's glass columns and tells their size: small pines on the tall ones beside the flight, lanterns
// that hang in the lane and light the glass round them, and a flock of birds that circles the picture and then flies ahead.
//
//   LIFE                          the numbers
//   placeLife(field, dressed, flight, seed)   `{ trees, lamps, light }`: `trees` `[{ x, z, size, turn }]` and `lamps`
//                                 `[{ x, z, dx, dz, up, luck }]` by column, `light` a share per column the lanterns give it
//   birdsAt(t, s, field, flight, out)   the flock at `t` seconds of a stage's state `s`: 8 numbers a bird, x, y, z off the
//                                 field's foot, heading, bank, the wing's beat, its reach, its size
//   pineGeometry(T), birdGeometry(T), lampGeometry(T)
//   createLifeMaterials(ctx, field, nodes)    `{ pine, bird, lamp }` (instance attributes `aTree`, `aBirdA`, `aBirdB`, `aLampA`,
//                                 `aLampB`)

import { shading } from '../layers/sky.js';
import { JITTER, hash, middleOf } from '../layers/cover-land-plan.js';
import { hashStr, mulberry } from '../rng.js';
import { faceNormal } from './lib.js';
import { lerp as mix, sst as smooth } from '../num.js';

export const LIFE = Object.freeze({
  trees: 64, // on columns at least this much of the full height, this near the lane, units
  treeFrom: 0.42,
  treeNear: Object.freeze([3.4, 30]),
  lamps: 44,
  lampNear: Object.freeze([2.2, 8]),
  birds: 26,
});

const TAU = Math.PI * 2;

export function placeLife(field, dressed, flight, seed) {
  const { cells, cols, rows, pitch } = field;
  const rnd = mulberry(hashStr(`coverland-life:${seed}`));
  const trees = [];
  const lamps = [];
  const light = new Float32Array(cells * cells);
  const taken = new Uint8Array(cells * cells);
  const free = (x, z, gap) => {
    for (let b = -gap; b <= gap; b++) for (let a = -gap; a <= gap; a++) if (taken[(z + b) * cells + x + a]) return false;
    return true;
  };
  for (let n = 0; n < 6000 && trees.length < LIFE.trees; n++) {
    const x = 3 + Math.floor(rnd() * (cols - 6));
    const z = 3 + Math.floor(rnd() * (rows - 6));
    const i = z * cells + x;
    const off = flight.offLane(x, z);
    if (dressed.pixels[i * 4 + 3] < LIFE.treeFrom || dressed.kinds[i * 4 + 1] < 0.9 || off < LIFE.treeNear[0] || off > LIFE.treeNear[1]) continue;
    // they stand in twos and threes, never one on every column
    if (!free(x, z, rnd() < 0.45 ? 0 : 3)) continue;
    taken[i] = 1;
    trees.push({ x, z, size: 0.75 + 0.75 * rnd() ** 1.6, turn: rnd() * TAU });
  }
  for (let n = 0; n < 4000 && lamps.length < LIFE.lamps; n++) {
    const z = Math.floor(((lamps.length + rnd()) / LIFE.lamps) * rows);
    const x = Math.floor(rnd() * cols);
    const off = flight.offLane(x, z);
    if (off < LIFE.lampNear[0] || off > LIFE.lampNear[1]) continue;
    lamps.push({
      x, z, dx: (rnd() - 0.5) * pitch, dz: (rnd() - 0.5) * pitch, up: 0.7 + 1.5 * rnd(), luck: rnd(),
    });
    for (let b = -4; b <= 4; b++) {
      for (let a = -4; a <= 4; a++) {
        if (x + a < 0 || z + b < 0 || x + a >= cols || z + b >= rows) continue;
        light[(z + b) * cells + x + a] += 0.34 * Math.exp(-(a * a + b * b) * 0.32);
      }
    }
  }
  return { trees, lamps, light };
}

/** A place on the flock's way at `t`: round the picture before the drop, along the lane ahead of the camera after it. */
export function birdsAt(t, s, field, flight, out) {
  const after = s.since >= 0 && !s.calm ? smooth(0, 1.5, s.since) : 0;
  const round = t * 0.42 + 0.6;
  const rx = field.halfX * 0.5;
  const rz = field.halfZ * 0.42;
  const k = flight.wayOf(s.run) + 0.17;
  const sx = flight.sideAt(k);
  const sy = flight.laneAt(k) + 4.4;
  const slope = (flight.sideAt(k + 0.02) - flight.sideAt(k - 0.02)) / (0.04 * 2 * field.halfZ);
  for (let n = 0; n < LIFE.birds; n++) {
    const o = n * 8;
    const a = hash(n * 3.7 + 1);
    const b = hash(n * 5.9 + 2);
    const c = hash(n * 8.3 + 3);
    // loose, trailing behind the first ones, each on a slow drift of its own
    const lag = n * 0.017 + a * 0.12;
    const at = round - lag;
    const drift = Math.sin(t * (0.5 + 0.4 * b) + n * 2.1);
    const x0 = Math.cos(at) * (rx + (b - 0.5) * 9) + drift * 1.4;
    const z0 = -Math.sin(at) * (rz + (c - 0.5) * 9);
    const y0 = 17 + 5 * (a - 0.5) + drift * 0.8 + 2.2 * Math.sin(t * 0.3 + a);
    const wide = 1.2 + n * 0.16;
    const x1 = sx + (b - 0.5) * wide * 3.2 + drift * 0.7;
    const z1 = field.halfZ - k * 2 * field.halfZ + n * 0.8 + (c - 0.5) * 3;
    const y1 = sy + (a - 0.5) * 2.6 + drift * 0.45;
    out[o] = mix(x0, x1, after);
    out[o + 1] = mix(y0, y1, after);
    out[o + 2] = mix(z0, z1, after);
    // the heading: 0 flies away from the camera
    const turn0 = Math.atan2(-Math.sin(at) * rx, Math.cos(at) * rz);
    out[o + 3] = mix(turn0, Math.atan(slope), after);
    out[o + 4] = mix(-0.4, Math.max(-0.6, Math.min(0.6, -slope * 0.8)), after) + drift * 0.12;
    // a few beats, then a glide
    const pace = 8.5 + 3 * b;
    out[o + 5] = t * pace + n * 1.9;
    out[o + 6] = 0.28 + 0.72 * smooth(-0.35, 0.35, Math.sin(t * (0.6 + 0.3 * c) + n * 1.3) + 0.35 * after);
    out[o + 7] = (0.8 + 0.45 * a) * smooth(1.2, 3, s.t) * (s.leave > 0 ? 1 - smooth(1, 2.4, s.leave) : 1);
  }
  return out;
}

/** A small pine: a leaning trunk and seven whorls of drooping boughs, ragged, thinner to the top. */
export function pineGeometry(T) {
  const position = [];
  const extra = []; // how far out on a bough, how dark (its inside and underside)
  const index = [];
  const push = (x, y, z, out, dark) => {
    position.push(x, y, z);
    extra.push(out, dark);
    return position.length / 3 - 1;
  };
  const bend = (y) => 0.05 * y * y;
  for (let r = 0; r < 4; r++) {
    const y = [-0.06, 0.05, 0.5, 1][r];
    const w = [0.062, 0.036, 0.02, 0.004][r];
    for (let k = 0; k < 5; k++) push(bend(y) + Math.cos((k / 5) * TAU) * w, y, Math.sin((k / 5) * TAU) * w, 0, 0.75);
    if (r) {
      for (let k = 0; k < 5; k++) {
        const a = (r - 1) * 5 + k;
        const b = (r - 1) * 5 + ((k + 1) % 5);
        index.push(a, a + 5, b, b, a + 5, b + 5);
      }
    }
  }
  let n = 0;
  for (let w = 0; w < 7; w++) {
    const y = 0.17 + 0.8 * (w / 7) ** 0.92;
    const long = 0.3 * (1 - w / 7.4) ** 0.85;
    const boughs = 7 - Math.floor(w / 2);
    for (let k = 0; k < boughs; k++) {
      const a = (k / boughs + w * 0.17 + (hash(n + 0.2) - 0.5) * 0.09) * TAU;
      const l = long * (0.72 + 0.5 * hash(n * 2.3 + 1));
      const half = (0.62 * TAU) / boughs / 2;
      const cx = bend(y);
      const heart = push(cx, y + 0.075, 0, 0, 0.7);
      const mid = push(cx + Math.cos(a) * l * 0.55, y + 0.035, Math.sin(a) * l * 0.55, 0.5, 0.15);
      const left = push(cx + Math.cos(a - half) * l * 0.62, y - 0.035 * hash(n * 7.7), Math.sin(a - half) * l * 0.62, 0.6, 0.45);
      const right = push(cx + Math.cos(a + half) * l * 0.62, y - 0.035 * hash(n * 9.1), Math.sin(a + half) * l * 0.62, 0.6, 0.45);
      const tip = push(cx + Math.cos(a) * l, y - 0.05 - 0.05 * hash(n * 4.9), Math.sin(a) * l, 1, 0);
      index.push(heart, mid, left, heart, right, mid, left, mid, tip, mid, right, tip);
      n++;
    }
  }
  const g = new T.InstancedBufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(position, 3));
  g.setAttribute('aExtra', new T.Float32BufferAttribute(extra, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  g.boundingSphere = new T.Sphere(new T.Vector3(), 1e5);
  return g;
}

/** A bird a unit and a bit across: a spindle of a body with a fan of a tail, and swept wings in four pieces. `aWing`: the
 * side (0 the body) and how far out. It flies toward -z. */
export function birdGeometry(T) {
  const position = [];
  const wing = [];
  const index = [];
  const push = (x, y, z, side = 0, out = 0) => {
    position.push(x, y, z);
    wing.push(side, out);
    return position.length / 3 - 1;
  };
  const rings = [[-0.34, 0.006], [-0.27, 0.036], [-0.1, 0.062], [0.12, 0.044], [0.27, 0.014]];
  for (let r = 0; r < rings.length; r++) {
    for (let k = 0; k < 6; k++) push(Math.cos((k / 6) * TAU) * rings[r][1], Math.sin((k / 6) * TAU) * rings[r][1] * 0.8, rings[r][0]);
    if (r) {
      for (let k = 0; k < 6; k++) {
        const a = (r - 1) * 6 + k;
        const b = (r - 1) * 6 + ((k + 1) % 6);
        index.push(a, a + 6, b, b, a + 6, b + 6);
      }
    }
  }
  const root = push(0, 0, 0.22);
  const fan = [-0.075, -0.03, 0.03, 0.075].map((x, k) => push(x, 0, k === 0 || k === 3 ? 0.4 : 0.43));
  for (let k = 0; k < 3; k++) index.push(root, fan[k], fan[k + 1]);
  // out, the leading edge and the trailing one
  const ribs = [[0.03, -0.16, 0.1], [0.2, -0.21, 0.07], [0.37, -0.15, 0.06], [0.52, -0.03, 0.08], [0.62, 0.11, 0.125]];
  for (const side of [-1, 1]) {
    const first = position.length / 3;
    for (const [x, lead, trail] of ribs) {
      push(side * x, 0.015, lead, side, x / 0.62);
      push(side * x, 0, trail, side, x / 0.62);
    }
    for (let k = 0; k < ribs.length - 1; k++) {
      const a = first + k * 2;
      index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const g = new T.InstancedBufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(position, 3));
  g.setAttribute('aWing', new T.Float32BufferAttribute(wing, 2));
  g.setIndex(index);
  g.boundingSphere = new T.Sphere(new T.Vector3(), 1e5);
  return g;
}

export function lampGeometry(T) {
  const g = new T.InstancedBufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.boundingSphere = new T.Sphere(new T.Vector3(), 1e5);
  return g;
}

/** A column's middle in the field's own units, for what stands on it. */
export function spotOf(field, x, z, out) {
  middleOf(x, z, out);
  out.x = (x - (field.cols - 1) / 2 + out.x) * field.pitch;
  out.z = -(z - (field.rows - 1) / 2 + out.z) * field.pitch;
  return out;
}
/** How far from its middle a thing may stand and still be on the column, units. */
export const roomOf = (field) => field.pitch * (0.5 - JITTER * 0.5);

export function createLifeMaterials(ctx, field, nodes) {
  const { T, S, u } = ctx;
  const {
    Fn, float, vec2, vec3, vec4, attribute, varying, positionGeometry, normalLocal, abs, max, min, mix, exp, sin, cos, pow, dot, cross,
    length, normalize, smoothstep, clamp, cameraPosition,
  } = S;
  const sh = shading(ctx);
  const { env } = sh;
  const { uni } = nodes;
  const sunL = env.sunC.mul(env.sunI);

  // the pines: they ride their columns and lean with the bass
  const pine = new T.MeshBasicNodeMaterial();
  pine.side = T.DoubleSide;
  {
    const at = attribute('aTree', 'vec4'); // the column, the size, the turn
    const own = nodes.heightAt(at.x, at.y).toVar();
    const place = attribute('aFoot', 'vec2');
    const grown = at.z.mul(smoothstep(0.45, 1, own.z));
    const g = positionGeometry;
    const c = cos(at.w);
    const s = sin(at.w);
    const spin = (v) => vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s)));
    const sway = sin(u.time.mul(1.7).add(at.w.mul(5)).add(g.y.mul(1.3))).mul(0.018).add(u.bass.mul(0.035)).mul(g.y).mul(g.y);
    const turned = spin(g);
    const foot = vec3(uni.at.x.add(place.x), uni.at.y.add(own.x).sub(0.03), uni.at.z.add(place.y));
    const world = foot.add(turned.add(vec3(sway, 0, sway.mul(0.6))).mul(grown));
    pine.positionNode = world;
    const vP = varying(world, 'clP');
    const vN = varying(spin(normalLocal), 'clN');
    const vE = varying(attribute('aExtra', 'vec2'), 'clE');
    const pixel = nodes.pixelAt(at.x, at.y);
    const vG = varying(vec4(nodes.dyeOf(pixel, nodes.kindAt(at.x, at.y).x), g.y), 'clG');
    pine.colorNode = Fn(() => {
      const V = vP.sub(cameraPosition);
      const dist = length(V).toVar();
      const vd = V.div(dist).toVar();
      const n = normalize(vN).toVar();
      const facing = n.mul(S.sign(dot(n, vd)).negate()).toVar();
      const sun = nodes.sunNode().toVar();
      // needles: dark within, the scene's foliage light on the tips
      const needles = mix(env.folC, u.colBase, 0.35).mul(vE.y.oneMinus().mul(0.75).add(0.2)).toVar();
      const lit = max(dot(facing, sun), 0).mul(0.8).add(pow(max(dot(vd, sun), 0), 4).mul(vE.x).mul(0.9));
      const sky = sh.skyBase(vec3(facing.x, abs(facing.y).mul(0.6).add(0.3), facing.z));
      const glow = vG.rgb.mul(uni.glow).mul(exp(vG.w.mul(-3.4))).mul(max(facing.y.negate(), 0).mul(0.8).add(0.35));
      const col = needles.mul(sunL.mul(lit).add(sky.mul(0.55))).add(needles.mul(glow).mul(1.6)).add(glow.mul(0.12))
        .add(sky.mul(pow(max(dot(facing, vd.negate()), 0).oneMinus(), 3)).mul(0.1).mul(vE.x));
      return nodes.inAir(col, vP, V, dist);
    })();
  }

  // the birds: dark against the light, a rim of the sky on their backs
  const bird = new T.MeshBasicNodeMaterial();
  bird.side = T.DoubleSide;
  {
    const a = attribute('aBirdA', 'vec4'); // the place, the heading
    const b = attribute('aBirdB', 'vec4'); // the bank, the beat, its reach, the size
    const w = attribute('aWing', 'vec2');
    const g = positionGeometry;
    // the wing's tip follows its root, and folds a little as it rises
    const beat = sin(b.y.sub(w.y.mul(1.15))).mul(b.z).toVar();
    const lift = w.y.mul(w.y.mul(0.2).add(0.25)).mul(beat).add(w.y.mul(0.05)).mul(abs(w.x));
    const fold = clamp(cos(b.y.sub(w.y)).mul(b.z), 0, 1).mul(w.y).mul(0.16).oneMinus();
    const body = vec3(g.x.mul(fold), g.y.add(lift).sub(beat.mul(0.05)), g.z.add(w.y.mul(fold.oneMinus()).mul(0.5)));
    const cb = cos(b.x);
    const sb = sin(b.x);
    const rolled = vec3(body.x.mul(cb).sub(body.y.mul(sb)), body.x.mul(sb).add(body.y.mul(cb)), body.z);
    const ch = cos(a.w);
    const shh = sin(a.w);
    const turned = vec3(rolled.x.mul(ch).sub(rolled.z.mul(shh)), rolled.y, rolled.x.mul(shh).add(rolled.z.mul(ch)));
    const world = vec3(uni.at.x, uni.at.y, uni.at.z).add(a.xyz).add(turned.mul(b.w));
    bird.positionNode = world;
    const vP = varying(world, 'clP');
    const vE = varying(world.sub(cameraPosition), 'clFrom');
    const vOut = varying(w.y, 'clOut');
    bird.colorNode = Fn(() => {
      const V = vP.sub(cameraPosition);
      const dist = length(V).toVar();
      const vd = V.div(dist);
      const plane = faceNormal(S, vE);
      const n = plane.mul(S.sign(dot(plane, vd)).negate()).toVar();
      const sun = nodes.sunNode().toVar();
      const feather = mix(u.colBase, env.ambC, 0.35).mul(0.6);
      const sky = sh.skyBase(vec3(n.x, abs(n.y).mul(0.6).add(0.3), n.z));
      // the sun through the spread feathers
      const through = pow(max(dot(vd, sun), 0), 6).mul(vOut).mul(0.7);
      const col = feather.mul(sunL.mul(max(dot(n, sun), 0)).add(sky.mul(0.8))).add(sunL.mul(mix(u.colA, vec3(1), 0.3)).mul(through).mul(0.12))
        .add(sky.mul(pow(max(dot(n, vd.negate()), 0).oneMinus(), 3)).mul(0.2));
      return nodes.inAir(col, vP, V, dist);
    })();
  }

  // the lanterns: a small bright body with a skin, and the air's glow round it
  const lamp = new T.MeshBasicNodeMaterial();
  lamp.transparent = true;
  lamp.blending = T.AdditiveBlending;
  lamp.depthWrite = false;
  {
    const a = attribute('aLampA', 'vec4'); // off the field's middle x and z, how far over its column, its luck
    const cell = attribute('aLampB', 'vec2');
    const own = nodes.heightAt(cell.x, cell.y).toVar();
    const bob = sin(u.time.mul(0.9).add(a.w.mul(40))).mul(0.09);
    const world = vec3(uni.at.x.add(a.x), uni.at.y.add(own.x).add(a.z).add(bob), uni.at.z.add(a.y));
    const V = world.sub(cameraPosition);
    const far = max(length(V), 0.01);
    const side = normalize(cross(V, vec3(0, 1, 0)).add(vec3(1e-6, 0, 0)));
    const up = normalize(cross(side, V));
    // never thinner than it can be drawn: it dims instead
    const size = max(float(0.62), far.mul(0.011)).toVar();
    lamp.positionNode = world.add(side.mul(positionGeometry.x).add(up.mul(positionGeometry.y)).mul(size));
    const vQ = varying(vec4(positionGeometry.xy, a.w, own.z), 'clQ');
    const vD = varying(vec2(far, float(0.62).div(size)), 'clD');
    lamp.colorNode = Fn(() => {
      const q = vQ.xy.mul(vec2(1.18, 0.96));
      const r = length(q).toVar();
      const beat = uni.glow.mul(0.5).add(u.high.mul(0.8)).add(sin(u.time.mul(3).add(vQ.z.mul(31))).mul(0.08)).add(0.45);
      const body = smoothstep(0.17, 0.12, r).mul(smoothstep(-0.2, 0.12, q.y.negate()).mul(0.7).add(0.5));
      const halo = exp(r.mul(-5.2)).mul(smoothstep(1, 0.35, r)).mul(0.34);
      const hue = mix(u.colAccent, vec3(1), 0.12);
      const hot = mix(hue, vec3(1), 0.4).mul(body).mul(1.35);
      const seen = exp(vD.x.mul(-0.011)).mul(min(vD.y.mul(vD.y).mul(1.4), 1)).mul(smoothstep(0.5, 1, vQ.w)).mul(smoothstep(0.8, 2.4, vD.x));
      return vec4(hot.add(hue.mul(halo)).mul(beat).mul(seen).mul(u.fade), 1);
    })();
  }
  return { pine, bird, lamp };
}
