/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The scene's river layer: the water over the land's bed and the waterfalls off steep banks. The
// water is a ribbon of flat quads that follows the flight along the river (and out to a coast
// where the world has one); its shading reads the bed's depth from the land's terrain cache (the
// height the land's shading reads), so it fades into the shallows with no seam: four octaves of
// ripple, the sky reflected by the Fresnel term, a body colour from the palette, foam at the shore,
// flow lines, and the bass's light on the channel. A waterfall is a sheet of falling light from a
// rim to the water, placed on the CPU from the terrain's mirror, one per cell of the flight at the
// world's chance, brighter with the mids and the loudness.
//
// The water's own light moves with the music (river-pulse.js is the pure half: pulses on the beat,
// a colour per band, a pattern per section; the shader reads its few uniforms), the budget's water
// steps shed it (4 pulses at the half, none at the last), and the flux is the ripples' density.
//
//   waterfallsOf(terrain, seed, zFrom, zTo)  the falls between two depths, nearest the camera
//                          first: `{ x0, y0, z0, x1, y1, z1, w }` (rim, foot, width)
//   FALL_CELL              the length of a cell of the flight a fall can be in
//   riverLayer(ctx)        the layer factory

import { hashStr, mulberry } from '../rng.js';
import { shading } from './sky.js';
import { WATER, waterIndexOf, waterRowOf } from './water-kinds.js';
import { WATER_LEVEL, terrainNodes } from './land.js';
import { ASKED } from '../debug.js';
import { noisyOf } from './lens.js';
import {
  MAX_PULSES, TRAIN_STRETCH, createRiverPulses, pulseNow,
} from './river-pulse.js';

/** How long a cell of the flight is, units (a fall at most one to a cell). */
export const FALL_CELL = 90;

/** The most waterfalls drawn at once. */
const MAX_FALLS = 24;

/**
 * The waterfalls between depths `zFrom` (nearer the camera, larger z) and `zTo`: in each cell of
 * `FALL_CELL`, with the chance of the world there, a fall off a bank that rises steeply out of
 * the channel (a rim over 6 units high within 17 units of the water). Pure: the same terrain and
 * seed give the same falls.
 */
export function waterfallsOf(terrain, seed, zFrom, zTo) {
  const out = [];
  const first = Math.floor(-zFrom / FALL_CELL) - 1;
  const last = Math.ceil(-zTo / FALL_CELL) + 1;
  for (let ci = Math.max(0, first); ci <= last; ci++) {
    const r = mulberry(hashStr(`wf:${seed}:${ci}`));
    const zc = -(ci * FALL_CELL + 20 + r() * 50);
    const ref = terrain.refAt(zc);
    const chance = zc < ref.arZ ? ref.B.wf : ref.A.wf;
    if (!(r() < chance)) continue;
    const z = zc + (r() - 0.5) * 60;
    const width = terrain.params.ter[3];
    const side = r() < 0.5 ? -1 : 1;
    const xb = terrain.riverX(z) + side * (terrain.riverS(z) + width * 1.05);
    if (terrain.height(xb, z, 5) > 1.2) continue;
    for (const o of [3, 5, 8, 12, 17]) {
      const x = xb + side * o;
      const h = terrain.height(x, z, 5);
      if (h > 6) {
        out.push({
          x0: x - side * 0.6, y0: h - 0.4, z0: z, x1: xb + side * 0.6, y1: 0.05, z1: z,
          w: 0.9 + r() * 1.4,
        });
        break;
      }
    }
  }
  return out.filter((f) => f.z0 <= zFrom && f.z0 >= zTo).sort((a, b) => b.z0 - a.z0);
}

/** The water ribbon: rows along the flight (spacing, count) and columns across it. */
const RIBBON = Object.freeze({ rows: 150, cols: 24, spacing: 3, ahead: 40 });

/** A ribbon grid: x is the position across (0 to 1), z the row index. */
function ribbonGeometry(T) {
  const { rows, cols } = RIBBON;
  const positions = new Float32Array((rows + 1) * (cols + 1) * 3);
  const indices = new Uint32Array(rows * cols * 6);
  for (let j = 0, k = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++, k += 3) {
      positions[k] = i / cols;
      positions[k + 2] = j;
    }
  }
  for (let j = 0, t = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++, t += 6) {
      const a = j * (cols + 1) + i;
      const c = a + cols + 1;
      indices.set([a, c, a + 1, a + 1, c, c + 1], t);
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.BufferAttribute(positions, 3));
  geometry.setIndex(new T.BufferAttribute(indices, 1));
  geometry.boundingSphere = new T.Sphere(new T.Vector3(), 1e5);
  return geometry;
}

/** A fall's sheet: columns across, rows down; x is the position across (0 to 1), z the row (0 to
 * 1, top to foot). */
function sheetGeometry(T) {
  const cols = 4;
  const rows = 12;
  const positions = new Float32Array((rows + 1) * (cols + 1) * 3);
  const indices = new Uint32Array(rows * cols * 6);
  for (let j = 0, k = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++, k += 3) {
      positions[k] = i / cols;
      positions[k + 2] = j / rows;
    }
  }
  for (let j = 0, t = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++, t += 6) {
      const a = j * (cols + 1) + i;
      const c = a + cols + 1;
      indices.set([a, c, a + 1, a + 1, c, c + 1], t);
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.BufferAttribute(positions, 3));
  geometry.setIndex(new T.BufferAttribute(indices, 1));
  geometry.boundingSphere = new T.Sphere(new T.Vector3(), 1e5);
  return geometry;
}

// 0.43.0 2.2a hook: the widest lake (the terrain's `lakeAt`) between depths `z0` and `z1`, 0 where the form has none
export function lakeIn(terrain, z0, z1) { // 0.43.0 2.2a hook
  if (!terrain.lakeAt) return 0; // 0.43.0 2.2a hook
  let lake = 0; // 0.43.0 2.2a hook
  for (let i = 0; i <= LAKE_PROBES; i++) lake = Math.max(lake, terrain.lakeAt(z0 + ((z1 - z0) * i) / LAKE_PROBES)); // 0.43.0 2.2a hook
  return lake; // 0.43.0 2.2a hook
} // 0.43.0 2.2a hook

const LAKE_PROBES = 12; // 0.43.0 2.2a hook

/** How far the water reaches from the river's centre to each side where the worlds around `z`
 * need it: the branch and the basin (widened by the lake `lake` there, the terrain's by default: 0.43.0 2.2a hook),
 * and a coast out to the horizon. `{ left, right }` (positive numbers). */
export function waterReach(terrain, z, lake = terrain.lakeAt?.(z) ?? 0) { // 0.43.0 2.2a hook
  const ref = terrain.refAt(z);
  const width = terrain.params.ter[3];
  let left = 0;
  let right = 0;
  for (const e of [ref.A, ref.B]) {
    const basin = (e.a[0] * width * 3.4 + width * (1 + e.a[1] * 3) * 1.45 + 8) * (1 + lake); // 0.43.0 2.2a hook
    left = Math.max(left, basin);
    right = Math.max(right, basin);
    if (Math.abs(e.b[1]) > 0.01) {
      if (e.b[1] < 0) left = Math.max(left, 420);
      else right = Math.max(right, 420);
    }
  }
  return { left, right };
}

/** The groove of a frame into `out` (the director's, else the rig's numbers as tsl/post.js grooveOf
 * has them), with no object made. */
function fillGroove(out, frame) {
  const g = frame.director?.groove;
  if (g) {
    out.kick = g.kick;
    out.snare = g.snare;
    out.hat = g.hat;
    out.energy = g.energy;
    return;
  }
  const u = frame.u ?? {};
  out.kick = Math.min(Math.max((u.bass ?? 0) * 1.2 - 0.3, 0), 1);
  out.snare = Math.min(Math.max((u.mid ?? 0) * 1.2 - 0.3, 0), 1);
  out.hat = Math.min(Math.max((u.high ?? 0) * 1.2 - 0.3, 0), 1);
  out.energy = Math.min(Math.max((u.loud ?? 0.35) * 1.6, 0), 1);
}

/** The coverage each surface kind (water-kinds.js `k`) forces over the bed: ice, oil sheen, lava, data stream. */
const SURFACE_COVER = [0, 0.97, 0, 1, 0.75];

/** The factory of the layer. */
export const riverLayer = (ctx) => {
  const { T, S, lib, u, sprites } = ctx;
  const sh = shading(ctx);
  const { env, sst, nd2, hs2, skyBase, fogCol, fog } = sh;
  const nodes = terrainNodes(ctx);
  const {
    Fn, If, float, vec2, vec3, vec4, mix, max, normalize, dot, length, pow, exp, abs, fract, floor,
    reflect, uniform, varying, positionLocal, positionGeometry, cameraPosition, fwidth,
    instanceIndex, cos, clamp: sclamp,
  } = S;

  const object = new T.Group();
  // zRel: the ribbon's first row less the camera's depth, in doubles (the cache is read by the
  // place relative to the camera, small numbers whatever the depth of the flight)
  const reach = { left: uniform(0), right: uniform(0), zBase: uniform(0), zRel: uniform(0) };
  const style = uniform(new T.Vector4(0.6, 0.8, 0.9, 0));
  const detail = uniform(1);
  // the pulses' numbers, camera-relative: (ox, oz, r, amp) and (kind, band, width, life)
  const pulseA = Array.from({ length: MAX_PULSES }, () => uniform(new T.Vector4()));
  const pulseB = Array.from({ length: MAX_PULSES }, () => uniform(new T.Vector4()));

  // the water: one material per surface kind (water-kinds.js `k`), each built only when a seed first
  // needs it, so a surface's shading is in the graph only where that surface is shown
  const materials = new Map();
  // the kinds made under a world that hides the river: held, and compiled by nothing yet
  const cold = new Set();
  const makeMaterial = (k) => {
    const material = new T.MeshBasicNodeMaterial();
    material.transparent = true;
    material.side = T.DoubleSide;
    material.depthWrite = false;
    material.polygonOffset = true;
    material.polygonOffsetFactor = -2;
    material.polygonOffsetUnits = -2;
    const z = reach.zBase.sub(positionLocal.z.mul(RIBBON.spacing));
    const rx = nodes.riverX(z);
    const x = rx.add(mix(reach.left.negate(), reach.right, positionLocal.x));
    const world = vec3(x, WATER_LEVEL, z);
    material.positionNode = world;
    const fp = varying(vec2(x, z), 'fp');
    const centre = varying(rx, 'centre');
    // (from the geometry's own place: positionLocal is the moved one once the position node is set)
    const gz = reach.zBase.sub(positionGeometry.z.mul(RIBBON.spacing));
    const gx = nodes.riverX(gz).add(mix(reach.left.negate(), reach.right, positionGeometry.x));
    const rel = varying(
      vec2(gx.sub(cameraPosition.x), reach.zRel.sub(positionGeometry.z.mul(RIBBON.spacing))), 'fpRel',
    );
    // the shading is built at the first draw (the land cache's targets exist by then)
    material.colorNode = Fn(() => {
      const V = vec3(fp.x, WATER_LEVEL, fp.y).sub(cameraPosition);
      const dist = length(V);
      const vd = V.div(dist);
      // the bed's depth: the land cache's height (the land's own shading reads it), or the terrain's
      // five octaves per fragment where the land layer is off (the bisect) and nothing is cached
      const cache = ctx.land?.cache ?? null;
      const depth = float(WATER_LEVEL).sub(cache?.ready()
        ? cache.sample(rel, 'h').h : nodes.height(5)(fp.x, fp.y)).toVar();
      const t = u.time.mul(style.y.mul(0.6).add(0.7));
      const r1 = nd2(vec2(fp.x.mul(0.5), fp.y.mul(0.18).add(t.mul(0.8))));
      const r2 = nd2(vec2(fp.x.mul(1.6).add(3), fp.y.mul(0.7).add(t.mul(1.6))));
      // the finer ripples follow the budget's water detail (1, 0.5, 0): the finest goes at 0.5, the
      // next at 0, each standing in at its mean (a value of 0.5, no slope)
      const ripple = (above, at) => {
        const r = vec3(0.5, 0, 0).toVar();
        If(detail.greaterThan(above), () => {
          r.assign(nd2(at));
        });
        return r;
      };
      const r3 = ripple(0.25, fp.mul(vec2(3.1, 2.3)).add(vec2(t.mul(1.1), t.mul(-0.7))));
      const r4 = ripple(0.75, fp.mul(vec2(7.3, 6.1)).add(vec2(t.mul(-1.9), t.mul(2.3))));
      const near = exp(dist.mul(-0.018));
      const slope = r1.yz.mul(vec2(0.04, 0.009)).add(r2.yz.mul(vec2(0.04, 0.018)))
        .add(r3.yz.mul(0.012).add(r4.yz.mul(0.006)).mul(near)).mul(style.x.add(0.5));
      const normal = normalize(vec3(slope.x.negate(), 1, slope.y.negate()));
      const mirrored = reflect(vd, normal);
      const bounce = vec3(mirrored.x, abs(mirrored.y), mirrored.z);
      const fresnel = pow(float(1).sub(max(dot(vd.negate(), normal), 0)), 5).mul(0.98).add(0.02);
      const mirror = mix(fogCol(bounce).mul(0.4), skyBase(bounce), sst(0.02, 0.22, bounce.y));
      // (where the land stands over the water line the depth is below 0: held at 0, for the exponential of
      // it runs past what a half float holds within 20 metres of land)
      const body = mix(
        env.wsC.mul(max(env.sunDir.y, 0).mul(0.65).add(0.35).add(env.sunI.mul(0.3))), env.wdC,
        float(1).sub(exp(max(depth, 0).mul(-0.6))),
      );
      let water = mix(body, mirror.mul(0.85), fresnel.mul(0.8))
        .add(env.sunC.mul(env.sunI).mul(pow(max(dot(bounce, env.sunDir), 0), 220)).mul(2.5));
      // foam at the shore
      const foam = sst(0.5, 0, depth.add(r3.x.sub(0.5).mul(0.3)))
        .mul(sst(0.3, 0.8, nd2(fp.mul(2.3).add(vec2(t.mul(0.4), t.mul(-0.3)))).x.add(r4.x.mul(0.3))));
      water = water.add(env.ambC.mul(1.5).add(env.sunC.mul(env.sunI).mul(0.4)).add(env.horC.mul(0.6))
        .mul(foam).mul(0.3).mul(exp(dist.mul(-0.01))));
      // flow lines along the channel and the bass's light on it
      const lateral = fp.x.sub(centre).div(nodes.W.ter.w);
      const wq = lateral.mul(5).add(r1.x.mul(0.7)).add(nd2(fp.mul(0.04).add(vec2(0, t.mul(0.1)))).x);
      const line = float(1).sub(sst(0, fwidth(fp.x).div(nodes.W.ter.w).mul(6).add(0.05),
        abs(fract(wq).sub(0.5))));
      const dash = sst(0.35, 0.7,
        fract(fp.y.mul(0.035).add(t.mul(0.5)).add(hs2(vec2(floor(wq), 3)))));
      water = water.add(env.light2C.mul(line).mul(dash).mul(0.5).mul(u.mid.mul(0.6).add(0.25))
        .mul(sst(1.3, 0.6, abs(lateral))));
      const channel = exp(fp.x.sub(centre).div(2).pow(2).negate());
      water = water.add(env.lightC.mul(u.bass.mul(1.6).add(0.6)).mul(channel)
        .mul(r1.x.mul(r2.x).mul(0.7).add(0.3)).mul(0.16));
      // the music's light: the pulses on the beat (a front along the river, or a ring), the colour of
      // their band; the flux packs the rings closer
      const glowP = vec3(0, 0, 0).toVar();
      If(detail.greaterThan(0.25), () => {
        const midC = mix(u.colA, u.colB, 0.5);
        const highC = mix(u.colA, vec3(1, 1, 1), 0.35);
        const spacing = float(3.2).sub(u.flux.mul(2.2));
        pulseA.forEach((pa, i) => {
          const pb = pulseB[i];
          If(pa.w.greaterThan(0.002), () => {
            const prof = float(0).toVar();
            If(pb.x.lessThan(0.5), () => {
              const front = abs(rel.y.sub(pa.y.sub(pa.z)));
              prof.assign(exp(front.div(pb.z).pow(2).negate()).mul(sst(1.3, 0.5, abs(lateral))));
            }).Else(() => {
              const delta = length(rel.sub(vec2(pa.x, pa.y))).sub(pa.z);
              const trail = pb.z.mul(u.flux.mul(6).add(1.5)).mul(TRAIN_STRETCH);
              // only near the rings: the one ring's reach, or the train's
              If(delta.abs().lessThan(trail.mul(float(1).sub(pb.w)).add(pb.z.mul(3))), () => {
                prof.assign(exp(delta.div(pb.z).pow(2).negate()));
                If(pb.w.lessThan(0.5), () => {
                  const wave = cos(delta.mul(6.2832).div(spacing)).mul(0.5).add(0.5);
                  prof.assign(sst(trail.negate(), trail.mul(-0.3), delta).mul(sst(pb.z.mul(1.5), 0, delta))
                    .mul(wave.mul(wave).mul(wave).mul(0.8).add(0.2)));
                });
              });
            });
            If(prof.greaterThan(0.002), () => {
              const colour = mix(mix(u.colB, midC, sclamp(pb.y, 0, 1)), highC, sclamp(pb.y.sub(1), 0, 1));
              glowP.addAssign(colour.mul(prof).mul(pa.w).mul(r1.x.mul(0.5).add(0.75)));
            });
          });
        });
      });
      water = water.add(glowP.mul(0.9));
      // the other surfaces: this material's kind only
      const lit = max(env.sunDir.y, 0).mul(0.6).add(0.35).add(env.sunI.mul(0.3));
      if (k === 1) {
        // ice: a pale lid with a glossy sky in it and white cracks
        const n1 = nd2(fp.mul(0.17).add(vec2(3, 5)));
        const n2 = nd2(fp.mul(0.43));
        const crack = float(1).sub(sst(0, 0.045, abs(n1.x.sub(0.5)))).mul(sst(0.2, 0.7, n2.x));
        const iceC = mix(env.wsC, vec3(0.8, 0.9, 1), 0.45).mul(lit).mul(0.8);
        water = iceC.add(mirror.mul(fresnel.mul(0.8).add(0.15)))
          .add(vec3(0.7, 0.85, 1).mul(crack).mul(lit).mul(0.4));
      }
      if (k === 2) {
        // oil sheen: a dark slick whose thin film turns the colours of the rainbow
        const swirl = nd2(fp.mul(0.07).add(vec2(t.mul(0.04), t.mul(0.03)))).x
          .add(nd2(fp.mul(0.21).sub(vec2(0, t.mul(0.06)))).x.mul(0.4));
        const thin = float(1).sub(max(dot(vd.negate(), normal), 0));
        const film = vec3(0, 0.33, 0.67).add(swirl.mul(1.6)).add(thin.mul(0.8)).mul(6.2832).cos()
          .mul(0.5).add(0.5);
        water = body.mul(0.3).add(mirror.mul(fresnel.mul(0.5).add(0.05)))
          .add(film.mul(thin.mul(0.5).add(0.12)).mul(lit).mul(0.45));
      }
      if (k === 3) {
        // lava: a dark crust cracked by glowing fissures that flow along the channel and beat with the bass
        const crust = nd2(fp.mul(0.11).add(vec2(0, t.mul(0.18)))).x.mul(0.65)
          .add(nd2(fp.mul(0.31).add(vec2(t.mul(0.1), t.mul(0.25)))).x.mul(0.35));
        const crackL = float(1).sub(sst(0, 0.09, abs(crust.sub(0.5))));
        const heat = crackL.mul(u.bass.mul(1.4).add(0.9)).add(float(1).sub(sst(0.2, 0.6, crust)).mul(0.15));
        const ember = mix(vec3(1, 0.3, 0.04), vec3(1, 0.8, 0.3), crackL.mul(crackL).mul(crackL));
        water = vec3(0.025, 0.015, 0.012).add(mirror.mul(fresnel.mul(0.05))).add(ember.mul(heat).mul(2.2));
      }
      if (k === 4) {
        // data stream: columns of light running down the river, in blocks, in the palette's two colours
        const cell = floor(fp.x.mul(1.1));
        const hc = hs2(vec2(cell, 7));
        const mask = sst(0.2, 0.12, abs(fract(fp.x.mul(1.1)).sub(0.5)));
        const pos = fract(fp.y.mul(0.06).add(t.mul(hc.mul(1.5).add(0.5)).mul(0.5)).add(hc.mul(7)));
        const head = pos.pow(6);
        const block = hs2(vec2(cell, floor(fp.y.mul(1.5).add(t.mul(hc.mul(1.5).add(0.5)).mul(3)))))
          .greaterThan(0.4).select(1, 0.35);
        const stream = head.mul(mask).mul(block);
        water = body.mul(0.25).add(mirror.mul(fresnel.mul(0.3)))
          .add(mix(u.colA, u.colB, hc).mul(stream).mul(u.high.mul(1.5).add(1.6)));
      }
      const foggy = fog(water, V, dist, float(WATER_LEVEL));
      // shallows show the bed through; the edge is where the bed rises through the water
      let cover = sst(-0.02, 0.12, depth).mul(sst(0, 1.1, depth).mul(0.5).add(0.5))
        .max(foam.mul(0.6).mul(sst(-0.05, 0.05, depth)));
      // the surfaces that hide the bed (ice, lava, data stream) are opaque over it
      if (SURFACE_COVER[k]) cover = cover.max(SURFACE_COVER[k]);
      return vec4(lib.frost(foggy, u.frost).mul(u.fade), cover);
    })();
    return material;
  };
  const geometry = ribbonGeometry(T);
  const mesh = new T.Mesh(geometry, null);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  object.add(mesh);

  // the waterfalls: one sheet per fall, two buffers of its two ends
  const top = lib.cpuBuffer(MAX_FALLS, 'vec4');
  const foot = lib.cpuBuffer(MAX_FALLS, 'vec4');
  const sheetMaterial = new T.MeshBasicNodeMaterial();
  sheetMaterial.transparent = true;
  sheetMaterial.depthWrite = false;
  sheetMaterial.side = T.DoubleSide;
  sheetMaterial.blending = T.AdditiveBlending;
  {
    const a = top.element(instanceIndex);
    const b = foot.element(instanceIndex);
    const along = positionLocal.z;
    const across = positionLocal.x.mul(2).sub(1);
    const spread = a.w.mul(mix(float(1), float(1.35), along));
    const p = mix(a.xyz, b.xyz, along).add(vec3(across.mul(spread), 0, 0));
    sheetMaterial.positionNode = p;
    const uvx = varying(positionLocal.x, 'sx');
    const uvy = varying(along, 'sy');
    const id = float(instanceIndex);
    const streak = fract(uvy.mul(5).sub(u.time.mul(1.7)).add(hs2(vec2(floor(uvx.mul(6)), id))));
    const body2 = sst(0, 0.15, streak).mul(sst(1, 0.4, streak)).mul(0.6).add(0.4);
    const edge = sst(0, 0.2, uvx).mul(sst(1, 0.8, uvx)).mul(sst(0, 0.08, uvy));
    const bright = u.mid.mul(0.5).add(u.loud.mul(0.3)).add(0.3);
    const tint = mix(env.horC.mul(5), vec3(1, 1, 1), 0.55);
    const wv = varying(p, 'wv');
    const fv = wv.sub(cameraPosition);
    sheetMaterial.colorNode = vec4(
      lib.frost(tint.mul(body2).mul(edge).mul(bright), u.frost)
        .mul(exp(length(fv).mul(env.fogD).mul(-1.4))).mul(u.fade),
      1,
    );
  }
  const sheets = new T.Mesh(sheetGeometry(T), sheetMaterial);
  sheets.frustumCulled = false;
  sheets.count = 0;
  object.add(sheets);
  // a glow at each foot
  const feet = lib.cpuBuffer(MAX_FALLS, 'vec4');
  const feetSize = lib.cpuBuffer(MAX_FALLS, 'float');
  const glow = sprites.make({
    count: MAX_FALLS,
    position: feet,
    size: feetSize,
    mode: 'px',
    round: true,
    colour: lib.frost(env.horC.mul(5), u.frost).mul(u.fade),
  });
  glow.count = 0;
  object.add(glow);

  const pulses = createRiverPulses();
  const pulseTmp = new Float64Array(8);
  const pulseGroove = {
    kick: 0, snare: 0, hat: 0, energy: 0.5,
  };
  const pulseIn = {
    t: 0, cam: null, events: null, groove: pulseGroove, section: 'build', noisy: 0.2, hero: null,
    riverX: null, calm: false, cap: MAX_PULSES, vj: null,
  };
  // the sheet of the next world's seed, made ahead and compiled in a scratch scene (kind -> material): `build` takes it
  // when it needs that kind, `releaseWorld` frees what was not taken
  let spare = null;
  const kindOf = (seed) => WATER[ASKED?.water ? waterRowOf(ASKED.water) : waterIndexOf(seed)].k;
  const releaseSpare = (after) => {
    const was = spare;
    spare = null;
    if (!was) return;
    const free = () => was.material.dispose();
    if (after) after.then(free, free);
    else free();
  };
  ctx.river = {
    pattern: () => pulses.pattern,
    /** The mesh to compile for the water kind `seed` will wear, when no sheet of that kind was compiled yet (else none). */
    warmWorld(seed) {
      releaseSpare();
      if (seed === undefined || seed === null) return [];
      const k = kindOf(seed);
      if (materials.has(k) && !cold.has(k)) return [];
      const material = materials.get(k) ?? makeMaterial(k);
      if (!cold.delete(k)) spare = { k, material };
      const twin = new T.Mesh(geometry, material);
      twin.frustumCulled = false;
      twin.renderOrder = mesh.renderOrder;
      twin.layers.mask = mesh.layers.mask;
      return [twin];
    },
    /** Free the sheet made ahead and not taken (`after`: a promise it is compiling for; freed once it settles). */
    releaseWorld: (after) => releaseSpare(after),
  };
  let terrain = null;
  let seeded = 0;
  let styleIndex = 0;
  const topValues = new Float32Array(MAX_FALLS * 4);
  const footValues = new Float32Array(MAX_FALLS * 4);
  const feetValues = new Float32Array(MAX_FALLS * 4);
  const feetSizes = new Float32Array(MAX_FALLS);

  return {
    name: 'river',
    group: 'base',
    object,
    /** What the readout shows: the pattern in force. */
    state: () => ({ pattern: pulses.pattern }),
    build(seed) {
      seeded = seed;
      pulses.reset(seed);
      if (ASKED?.river) pulses.force(ASKED.river);
      terrain = ctx.land?.mirror ?? null;
      styleIndex = ASKED?.water ? waterRowOf(ASKED.water) : waterIndexOf(seed);
      style.value.set(...WATER[styleIndex].w);
      const { k } = WATER[styleIndex];
      if (!materials.has(k)) {
        if (spare?.k === k) {
          materials.set(k, spare.material);
          spare = null;
        } else {
          materials.set(k, makeMaterial(k));
          if (ctx.world?.off?.includes('river')) cold.add(k);
        }
      }
      mesh.material = materials.get(k);
    },
    update(frame) {
      const { cam } = frame;
      sh.sync(frame);
      ctx.land?.sync(frame);
      detail.value = frame.budget?.water ?? 1;
      terrain = ctx.land?.mirror ?? terrain;
      if (!terrain) return;
      reach.zBase.value = Math.round((cam.z + RIBBON.ahead) / RIBBON.spacing) * RIBBON.spacing;
      reach.zRel.value = reach.zBase.value - cam.z;
      // 0.43.0 2.2a hook: the ribbon spans the lake of every row of it
      const lake = lakeIn(terrain, cam.z + RIBBON.ahead, cam.z + RIBBON.ahead - RIBBON.rows * RIBBON.spacing); // 0.43.0 2.2a hook
      const { left, right } = waterReach(terrain, cam.z - 150, lake); // 0.43.0 2.2a hook
      const near = waterReach(terrain, cam.z, lake); // 0.43.0 2.2a hook
      reach.left.value = Math.max(left, near.left);
      reach.right.value = Math.max(right, near.right);
      const falls = waterfallsOf(terrain, seeded, cam.z + 30, cam.z - 420).slice(0, MAX_FALLS);
      falls.forEach((f, i) => {
        topValues.set([f.x0, f.y0, f.z0, f.w], i * 4);
        footValues.set([f.x1, f.y1, f.z1, 0], i * 4);
        feetValues.set([f.x1, 0.7, f.z1, 0], i * 4);
        feetSizes[i] = 18;
      });
      // the pulses (not while muted or paused; the budget's water detail sets how many)
      const stilled = Boolean(frame.cues?.mute) || Boolean(frame.cues?.pause);
      const rig = frame.u ?? {};
      // only a live frame carries its events: a still or a readback frame has none (`events: []`)
      // and the pulses are replayed from the time
      pulseIn.t = frame.t;
      pulseIn.vj = frame.vj ?? null; // 0.43.0 1.1 hook
      pulseIn.cue = ctx.lightRig?.()?.cue ?? null; // 0.43.0 3.10 hook: the laser fan's cue
      pulseIn.cam = cam;
      pulseIn.events = frame.looping && Array.isArray(frame.events) ? frame.events : null;
      fillGroove(pulseGroove, frame);
      pulseIn.section = frame.section ?? frame.director?.section ?? 'build';
      pulseIn.noisy = noisyOf(rig.flat ?? 0.2, rig.flux ?? 0);
      pulseIn.hero = ctx.hero?.at && !(ctx.hero.at.size <= 0) ? ctx.hero.at : null; // 0.46.0 3.6 hook (size 0 is no centre)
      pulseIn.riverX = terrain.riverX;
      pulseIn.calm = (rig.calm ?? 0) > 0.5;
      pulseIn.cap = stilled || detail.value <= 0.25 ? 0
        : detail.value > 0.75 ? MAX_PULSES : MAX_PULSES / 2;
      pulses.step(pulseIn);
      for (let i = 0; i < MAX_PULSES; i++) {
        pulseNow(pulses.pulses[i], frame.t, pulseTmp);
        pulseA[i].value.set(pulseTmp[0] - cam.x, pulseTmp[1] - cam.z, pulseTmp[2], pulseTmp[3]);
        pulseB[i].value.set(pulseTmp[4], pulseTmp[5], pulseTmp[6], pulseTmp[7]);
      }
      lib.upload(top, topValues);
      lib.upload(foot, footValues);
      lib.upload(feet, feetValues);
      lib.upload(feetSize, feetSizes);
      sheets.count = falls.length;
      glow.count = falls.length;
    },
    dispose() {
      geometry.dispose();
      releaseSpare();
      materials.forEach((m) => m.dispose());
      sheets.geometry.dispose();
      sheetMaterial.dispose();
      glow.material.dispose();
    },
  };
};
