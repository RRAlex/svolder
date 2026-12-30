/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The shading of the weather that falls, rises and blows through the view (layers/atmo/snow.js, ash.js, sandstorm.js
// build their draws from these). Written in TSL; the module is handed the context, so evaluating it touches no GPU.
// Every particle kind is one instanced draw of camera-facing quads: an instance has a fixed place in a lattice that
// wraps round the camera (a hash of its index and the visit's seed), so the field streams past as the camera flies,
// never ends and costs the same wherever it is; it moves with `u.time`, which already follows the Motion level (Calm
// and Still halve it; Still draws once a second), and fades toward the box's walls and near the camera, so the wrap
// never pops and no flake blots the view. Nothing is stored; the position is computed in the vertex stage and nothing
// per frame allocates.
//
//   flakeMesh(ctx, options)   -> { mesh, amount, bright }: falling flakes of snow (round, soft) or ash (ragged,
//                                turning); `amount` (0 to 1: how many show) and `bright` (a multiplier of the colour
//                                the layer writes from the sky) are uniforms
//   emberMesh(ctx, options)   -> { mesh, amount }: sparks that rise and flicker, added on the picture; with `glow` a
//                                wide soft halo round each (the effects' extra), without it a small hard dot
//   dustMesh(ctx, options)    -> { mesh, amount, bright }: streaks blown along a wind, stretched along it on screen
//   shimmerHook(ctx, parts)   -> a post hook `(colour, full, tex) => node`: the lower part of the picture (0.45 to 0.9 of its
//                                height, y down) resampled at a sine of the time pushed sideways; `parts.amount` (0 to 1)
//                                is the strength; with no `tex` (a world's own hook has the picture) it returns the colour
//
// Options common to the three meshes: `count`, `radius` (half the box's width and depth), `height`, `size` (`[min, max]`
// in world units; a dust streak's `size` is its width and `length` its length), `wind` (`[x, z]` units a second), `seed`
// (a number that moves every instance), `salt`.

import {
  lineLight, pixelSize, streakLine, widen,
} from './edge.js';
import { uprightOf } from '../upright.js';
import { manyOf } from '../../shapes.js';

const NEAR = [0.7, 2.6];

/** A field's colour: `[r, g, b]`, or a colour node of the scene's set. */
const tintOf = (S, tint) => (Array.isArray(tint) ? S.vec3(...tint) : S.vec3(tint));

/** A lattice coordinate relative to the camera: the instance's fixed place `p` wrapped into a box of `size`. */
const wrapRel = (S, p, c, size) => S.fract(p.sub(c).div(size)).sub(0.5).mul(size);

/** The field every kind shares: places and billboards the instances, hands the fragment to `look`. */
function fieldMesh(ctx, {
  count, radius = 22, height = 18, rise = 0, wind = [0, 0], sway = 0, size = [0.05, 0.15], aspect = 1, spin = 0,
  streak = 0, seed = 0, salt = 0, additive = false, look,
}) {
  const { T, S, lib, u } = ctx;
  const {
    float, vec2, vec3, vec4, fract, sin, cos, mix, abs, max, smoothstep, normalize, length, dot, positionGeometry,
    instanceIndex, cameraPosition, cameraViewMatrix, cameraProjectionMatrix, uniform, uv,
  } = S;
  const amount = uniform(1);
  const bright = uniform(1);
  const seedU = uniform(seed);
  const id = float(instanceIndex);
  const h = (k) => lib.h11(id.add(seedU.mul(37.1)).add(k * 37.31 + salt * 17.7 + 7.7));
  const t = u.time;
  const box = radius * 2;
  const phase = h(7).mul(6.2831853);
  const swayX = sin(t.mul(h(8).mul(0.9).add(0.4)).add(phase)).mul(sway);
  const swayZ = cos(t.mul(h(9).mul(0.8).add(0.3)).add(phase.mul(1.7))).mul(sway);
  // each instance moves at its own speed along the wind: the lattice wraps, so any distance is fine
  const pace = h(6).mul(0.6).add(0.7);
  const rx = wrapRel(S, h(2).mul(box).add(t.mul(wind[0]).mul(pace)), cameraPosition.x, box).add(swayX);
  const rz = wrapRel(S, h(3).mul(box).add(t.mul(wind[1]).mul(pace)), cameraPosition.z, box).add(swayZ);
  // up is positive: a falling field (`rise` < 0) walks down the fraction, a rising one up
  const ry = fract(h(1).add(t.mul(rise).mul(pace).div(height))).sub(0.5).mul(height);
  const rel = vec3(rx, ry, rz);
  const dist = length(rel);
  const edge = max(abs(rx), abs(rz)).div(radius);
  const wall = float(1).sub(smoothstep(0.62, 1, edge)).mul(float(1).sub(smoothstep(0.7, 1, abs(ry).div(height * 0.5))));
  const near = smoothstep(NEAR[0], NEAR[1], dist);
  const alive = S.step(h(5), amount);
  const centre = cameraViewMatrix.mul(vec4(cameraPosition.add(rel), 1));
  // nothing is drawn under 1.5 pixels across at its distance: a flake or ember is drawn that wide and dimmer by its area (a
  // square); a dust streak is a line (a bell across, a sum across that holds at any sub-pixel position) of at least that
  // width at half its peak, with the light of the unwidened one
  const pxSize = pixelSize(S, centre.z.negate());
  const base = h(4).mul(h(4)).mul(size[1] - size[0]).add(size[0]);
  const line = streak > 0 ? streakLine(S, base.mul(0.5), pxSize, true) : null;
  const wide = widen(S, base, pxSize);
  const sz = line ? line.quad : wide.width;
  const kept = line ? float(1) : S.varying(wide.keep.mul(wide.keep), 'fieldKeep');
  const lx = positionGeometry.x;
  const ly = positionGeometry.y;
  let ox;
  let oy;
  if (streak > 0) {
    // along the wind as it lies on the screen (a wind straight at the camera shortens the streak); across it, the width
    const wv = cameraViewMatrix.mul(vec4(normalize(vec3(wind[0], 0, wind[1])), 0)).xy;
    const on = length(wv);
    const axis = wv.div(max(on, 1e-3));
    const stretch = mix(float(0.3), float(1), smoothstep(0, 0.5, on)).mul(streak);
    const across = vec2(axis.y.negate(), axis.x);
    const o = axis.mul(ly.mul(stretch)).add(across.mul(lx.mul(sz)));
    ox = o.x;
    oy = o.y;
  } else {
    const turn = phase.add(t.mul(spin).mul(h(10).sub(0.5)));
    const c = cos(turn);
    const s = sin(turn);
    const px = lx.mul(aspect).mul(sz);
    const py = ly.mul(sz);
    ox = px.mul(c).sub(py.mul(s));
    oy = px.mul(s).add(py.mul(c));
  }
  const clip = cameraProjectionMatrix.mul(vec4(centre.x.add(ox), centre.y.add(oy), centre.z, 1));
  const material = new T.MeshBasicNodeMaterial();
  material.vertexNode = clip;
  const d = uv().sub(0.5);
  const shaded = look({
    h, d, along: uv().y, r2: dot(d, d).mul(4), S, u, bright, across: line ? lineLight(S, line.shape, uv().x, true) : float(1),
  });
  const fadeAll = wall.mul(near).mul(alive).mul(amount).mul(kept);
  if (additive) material.colorNode = vec4(shaded.rgb.mul(shaded.a).mul(fadeAll).mul(u.fade), 1);
  else material.colorNode = vec4(shaded.rgb.mul(u.fade), shaded.a.mul(fadeAll));
  material.transparent = true;
  material.depthWrite = false;
  material.side = T.DoubleSide;
  if (additive) material.blending = T.AdditiveBlending;
  const mesh = manyOf(T, new T.PlaneGeometry(1, 1), material, count);
  return { mesh, amount, bright, seed: seedU };
}

/** Falling flakes. `ragged` makes ash: dark, torn-edged flecks that turn as they fall; without it, snow: soft white discs. */
export function flakeMesh(ctx, options) {
  const {
    count, radius = 22, height = 18, fall = 1.3, wind = [0.3, 0.1], sway = 0.6, size = [0.05, 0.16],
    tint = [0.95, 0.97, 1], ragged = false, alpha = 0.9, seed = 0, salt = 0,
  } = options;
  return fieldMesh(ctx, {
    count, radius, height, rise: -fall, wind, sway, size, seed, salt, aspect: ragged ? 1.7 : 1, spin: ragged ? 2.4 : 0,
    look: ({ h, d, r2, S, bright }) => {
      const { vec3, float, smoothstep, max, abs } = S;
      if (!ragged) {
        const disc = float(1).sub(smoothstep(0.35, 1, r2));
        return { rgb: tintOf(S, tint).mul(bright), a: disc.mul(alpha) };
      }
      // a torn edge: the square's corners cut by a hash of the instance, darker and lighter flecks mixed
      const boxed = max(abs(d.x), abs(d.y)).mul(2);
      const torn = float(1).sub(smoothstep(0.5, 0.95, boxed.add(h(11).mul(0.35)).sub(r2.mul(0.25))));
      const shade = h(12).mul(0.7).add(0.55);
      return { rgb: tintOf(S, tint).mul(shade).mul(bright), a: torn.mul(alpha) };
    },
  });
}

/** Rising embers, added on the picture; they flicker. */
export function emberMesh(ctx, options) {
  const {
    count, radius = 15, height = 12, rise = 1.1, wind = [0.3, 0.1], sway = 0.9, size = [0.05, 0.12], glow = true,
    tint = [1, 0.46, 0.12], seed = 0, salt = 0,
  } = options;
  const field = fieldMesh(ctx, {
    count, radius, height, rise, wind, sway, size: glow ? [size[0] * 3.2, size[1] * 3.2] : size, seed, salt, additive: true,
    look: ({ h, r2, S, u }) => {
      const { vec3, float, smoothstep, sin, exp } = S;
      const flick = sin(u.time.mul(h(13).mul(8).add(5)).add(h(14).mul(40))).mul(0.5).add(0.5);
      const power = flick.mul(0.7).add(0.3);
      // the glow's wide halo round a bright core; the hard dot is the core alone
      const shape = glow
        ? exp(r2.mul(-5)).mul(0.8).add(float(1).sub(smoothstep(0.02, 0.1, r2)).mul(0.9)).mul(float(1).sub(smoothstep(0.8, 1, r2)))
        : float(1).sub(smoothstep(0.3, 0.7, r2));
      const hot = tintOf(S, tint).mul(1.5).add(tintOf(S, tint).add(0.25).mul(flick).mul(0.4));
      return { rgb: hot.mul(power).mul(1.6), a: shape };
    },
  });
  field.mesh.userData.glow = glow;
  return field;
}

/** Dust streaks blown along `wind`. */
export function dustMesh(ctx, options) {
  const {
    count, radius = 24, height = 12, wind = [18, 2.5], size = [0.018, 0.045], length = 1.5, tint = [1, 0.78, 0.5],
    alpha = 0.55, seed = 0, salt = 0,
  } = options;
  return fieldMesh(ctx, {
    count, radius, height, rise: 0.15, wind, sway: 0.3, size, streak: length, seed, salt, additive: true,
    look: ({ h, along, S, bright, across }) => {
      const { vec3, float, smoothstep, abs } = S;
      // a streak thins out toward both ends and is brightest a little ahead of the middle; across it falls off softly (`across`)
      const ends = float(1).sub(smoothstep(0.3, 0.5, abs(along.sub(0.5))));
      const power = h(15).mul(0.7).add(0.3);
      return { rgb: tintOf(S, tint).mul(bright).mul(power), a: ends.mul(across).mul(alpha) };
    },
  });
}

/** The picture's reach of the shimmer, as fractions of its height (y down), and the sideways push at full strength (a share of its width). */
export const SHIMMER = Object.freeze({ from: 0.45, to: 0.9, edge: 0.1, push: 0.0034, rows: 63, rate: 6 });

/** Heat shimmer: one pass, one read of the picture at a sideways-displaced `screenUV`. */
export function shimmerHook(ctx, { amount }) {
  const { S, u } = ctx;
  const { vec4, float, sin, smoothstep, clamp, screenUV } = S;
  return (colour, full, tex) => {
    if (!tex) return colour;
    const upright = uprightOf(S, u.turned); // the hot air lies on the ground
    const { y } = upright.uv;
    // fades in at the band's top and out at its bottom, so no row jumps
    const band = smoothstep(SHIMMER.from, SHIMMER.from + SHIMMER.edge, y)
      .mul(float(1).sub(smoothstep(SHIMMER.to - SHIMMER.edge, SHIMMER.to, y)));
    const wave = sin(y.mul(SHIMMER.rows).add(u.time.mul(SHIMMER.rate)));
    const dx = wave.mul(band).mul(amount).mul(float(1).sub(clamp(full, 0, 1))).mul(SHIMMER.push);
    return vec4(tex.sample(screenUV.add(upright.way(dx, 0))).level(0).rgb, 1);
  };
}
