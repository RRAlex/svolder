/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The centre kind `bars`: 64 tall spectrum bars standing in a circle on the flight line, where the hero would hang. One
// instanced draw: each bar reads its own spectrum bin in the vertex stage (the bins mirrored round the ring, the lows
// at the far side), so the heights follow the feed with nothing written per frame but the ring's place and turn. The
// ring's place is published as the hero record, which the land already lights from (`pos`: the hero's light at the ring's
// centre, its strength the loudness), so the ground inside the ring glows with the bars. The ring turns slowly at the
// motion level (Still holds it). At Calm, Still and reduced motion the heights and the glow are scaled by `MOTION_AMP`
// (`motionAmp(u)`, the rule landbars follows too), so the ring moves less where the picture is meant to be quiet; at Still
// the heights follow the feed, which a still fills with its fixture, at that scale. The ring stands 23 units ahead of the
// camera's anchor, the hero's place: the camera reaches it only through the hero shots.
//
//   barsKind(ctx)    the kind `{ name, group, object, build(ctx, seed), update(ctx, frame), dispose(ctx), record(out) }`
//   BARS             the numbers: the count, the radius, the height, the width, the turn
//   motionAmp(u)     the heights' scale for the frame's motion (1 at Full, `MOTION_AMP` otherwise), shared with landbars
//   barsPlace(...)   the ring's place from the camera's anchor, pure

import { hashStr, mulberry } from '../../rng.js';

export const BARS = Object.freeze({
  count: 64,
  radius: 5,
  height: 6.5,
  width: 0.42,
  // units down the flight line from the camera's anchor: the hero's usual place
  ahead: 23,
  // the ring's centre over the ground, and how high over it the bars start
  lift: 4.2,
  foot: 0.3,
  turn: 0.1,
  ease: 1.2,
});

export const MOTION_AMP = 0.6;
/** The scale of the spectrum's heights for the frame's uniforms `u`: full at Full, `MOTION_AMP` at Calm, Still and reduced motion. */
export const motionAmp = (u) => (u?.calm > 0.5 ? MOTION_AMP : 1);

const TAU = Math.PI * 2;
const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
/** Unit directions the ring's ground is sampled in (the highest ground under the ring is where the bars start). */
const SAMPLES = Array.from({ length: 8 }, (_, i) => [Math.cos((i / 8) * TAU), Math.sin((i / 8) * TAU)]);

/**
 * Where the ring stands for a camera anchored at depth `cz` (height `cy`): the flight line `ahead` in front, over the
 * highest ground under it. `terrain` is the seam (`flightX`/`riverX`, `height`, `floorAt` where the world has its own floor, `tube`). Returns `out` (`x`, `z`,
 * `ground`).
 */
export function barsPlace(terrain, cz, cy, out) {
  const z = cz - BARS.ahead;
  const x = terrain ? (terrain.flightX ?? terrain.riverX)(z) : 0;
  let ground = 0;
  if (terrain?.tube) {
    ground = cy - 1 - BARS.lift;
  } else if (terrain?.floorAt) {
    ground = -Infinity;
    for (let i = 0; i < SAMPLES.length; i++) {
      ground = Math.max(ground, terrain.floorAt(x + SAMPLES[i][0] * BARS.radius, z + SAMPLES[i][1] * BARS.radius));
    }
  } else if (terrain?.height) {
    for (let i = 0; i < SAMPLES.length; i++) {
      ground = Math.max(ground, terrain.height(x + SAMPLES[i][0] * BARS.radius, z + SAMPLES[i][1] * BARS.radius, 3));
    }
  }
  out.x = x;
  out.z = z;
  out.ground = ground;
  return out;
}

export const barsKind = (ctx) => {
  const { T, S, lib, u } = ctx;
  const {
    float, vec3, vec4, mix, select, clamp: sclamp, abs, sin, cos, smoothstep, exp, length,
  } = S;
  const object = new T.Group();
  const centre = S.uniform(new T.Vector3());
  const turn = S.uniform(0);
  const amp = S.uniform(1);
  const place = { x: 0, z: 0, ground: 0 };
  const own = { y: 0, rot: 0, last: null, first: true, seed: 0 };
  const pub = { t: 0, sdt: 0, x: 0, y: 0, z: 0, px: 1, foc: 1 };

  const geometry = new T.BoxGeometry(1, 1, 1);
  geometry.translate(0, 0.5, 0);
  const material = new T.MeshBasicNodeMaterial();
  {
    const f = float(S.instanceIndex);
    const along = f.add(0.5).div(BARS.count);
    const mirror = float(1).sub(abs(along.mul(2).sub(1)));
    const sp = sclamp(ctx.audio.spectrum(S.int(mirror.mul(62.7).add(0.5))), 0, 1.2).mul(amp);
    const a = along.mul(TAU).sub(Math.PI / 2).add(turn);
    const dx = cos(a);
    const dz = sin(a);
    const lx = S.positionGeometry.x.mul(BARS.width);
    const lz = S.positionGeometry.z.mul(BARS.width);
    const h = sp.mul(BARS.height).add(0.12);
    const wx = centre.x.add(dx.mul(BARS.radius)).add(dz.negate().mul(lx)).add(dx.mul(lz));
    const wz = centre.z.add(dz.mul(BARS.radius)).add(dx.mul(lx)).add(dz.mul(lz));
    const wy = centre.y.add(S.positionGeometry.y.mul(h));
    material.positionNode = vec3(wx, wy, wz);
    // the palette's pair along the ring (the lows at one end), brighter with the bin and toward the tip
    const c0 = u.colA;
    const c2 = u.colB;
    const c1 = mix(u.colA, u.colB, 0.5);
    const m = sclamp(mirror, 0, 1);
    const band = select(m.lessThan(0.5), mix(c0, c1, m.mul(2)), mix(c1, c2, m.mul(2).sub(1)));
    const up = S.positionGeometry.y;
    const glow = sp.mul(0.8).add(0.3).mul(up.mul(0.5).add(0.5));
    const tip = smoothstep(0.92, 1, up).mul(sp).mul(0.3);
    const dist = length(vec3(wx, wy, wz).sub(S.cameraPosition));
    const colour = S.varying(band.mul(glow).add(vec3(tip)).mul(exp(dist.mul(-0.004))));
    material.colorNode = vec4(lib.finish(colour, u), 1);
  }
  const mesh = new T.InstancedMesh(geometry, material, BARS.count);
  const identity = new T.Matrix4();
  for (let i = 0; i < BARS.count; i++) mesh.setMatrixAt(i, identity);
  mesh.instanceMatrix.needsUpdate = true;
  mesh.frustumCulled = false;
  object.add(mesh);

  return {
    name: 'bars',
    group: 'base',
    object,
    /** What a test reads: the ring's place and turn. */
    probe: () => ({ centre, turn, amp, place, own, mesh }),
    build(_ctx, seed) {
      own.seed = seed;
      own.rot = mulberry(hashStr(`bars:${seed}`))() * TAU;
      own.first = true;
      own.last = null;
    },
    update(_ctx, frame) {
      const { cam } = frame;
      const uu = frame.u ?? {};
      const time = Number.isFinite(uu.time) ? uu.time : 0;
      const snap = own.first || frame.dt === 0;
      own.first = false;
      const sdt = own.last === null ? 0 : clamp(time - own.last, 0, 0.25);
      own.last = time;
      // the motion level (1 Full, 0.5 Calm, 0 Still or reduced motion): the ring's turn
      own.rot += sdt * BARS.turn * clamp(Number.isFinite(uu.light) ? uu.light : 1);
      barsPlace(ctx.terrain, cam.anchorZ ?? cam.z, cam.anchorY ?? cam.y, place);
      const want = place.ground + BARS.foot;
      own.y = snap ? want : own.y + (want - own.y) * (1 - Math.exp(-clamp(frame.dt || 0, 0, 0.25) * BARS.ease));
      centre.value.set(place.x, own.y, place.z);
      turn.value = own.rot;
      amp.value = motionAmp(uu);
      const height = Number.isFinite(frame.viewH) && frame.viewH > 1 ? frame.viewH : 800;
      pub.t = frame.t;
      pub.sdt = sdt;
      pub.x = place.x;
      pub.y = own.y + BARS.lift;
      pub.z = place.z;
      pub.px = Math.max(0.7, height / 800);
      pub.foc = height / (2 * Math.tan((cam.fov * Math.PI) / 360));
    },
    record(out) {
      out.t = pub.t;
      out.sdt = pub.sdt;
      out.at.x = pub.x;
      out.at.y = pub.y;
      out.at.z = pub.z;
      out.at.size = BARS.radius;
      out.pos[0] = pub.x;
      out.pos[1] = pub.y;
      out.pos[2] = pub.z;
      out.hs = BARS.radius;
      out.form = 0;
      out.swarm = 0;
      out.kick = 0;
      out.lift = 0;
      out.px = pub.px;
      out.foc = pub.foc;
    },
    dispose(_ctx) {
      material.dispose();
      geometry.dispose();
    },
  };
};
