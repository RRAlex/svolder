/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What the weather atmospheres (snow.js, ash.js, sandstorm.js) share: leaning the sky's and the land's light toward
// colours of the scene's set, the fog's colours, how thick the weather is, the visit's seeded numbers, the Motion level, and freeing a module's objects (at once
// for a live one, handed back for one made ahead).
//
//   tintTo(c, tint, a, boost, floor, own)
//                               take the colour `c` `a` of the way to `tint` (`[r, g, b]`, any brightness) at the
//                               brightness `c` has now times `boost`, but at least `floor` (a night's dark colour is
//                               lifted to it, scaled by `a`); `own` (0 to 1) is the share of the colour's own hue in the tint
//   GRADE                       the most a weather takes the scene's own light to its own colours
//   lean(c, tint, a, gain)      the colour `c` at most `GRADE` of the way to `tint` (`{ r, g, b }`, any brightness) at its own
//                               brightness, then times `gain`
//   hold(c, top, k)            a colour brighter than `top` darkened to it, `k` of the way
//   lift(c, tint, floor)        light of the colour `tint` added to `c` until it is as bright as `floor` (a dark scene keeps a shape)
//   airTo(env, shade, light, mid, k)
//                               the fog's colours, `shade` away from the sun and `light` toward it, and the middle distance's
//                               `mid`, `k` of the way there
//   sameHue(a, b)              whether two colours are of about one hue
//   gustAt(t, seed)             how thick the weather is at the scene time `t`, 0 to 1: it thins and thickens over half a minute
//   seedNumber(name, seed)      the small number a field's lattice is moved by for the visit `seed` of `name`
//   lowOf(name, seed, from, to)  the least light at the horizon in the visit `seed` of `name`: some are darker than others
//   windOf(name, seed, speed, spread)
//                               the visit's wind `[x, z]` in units a second: sideways (along x), its sign and a
//                               small slant from the seed
//   countOf(ctx, full, light)   how many particles: `light` on the WebGL2 tier, else `full`
//   release(atmo, meshes)       take `meshes` out of the group and free them: at once, or into `atmo.held` for the
//                               world runtime to free once the compile that reads them has settled

import { hashStr, mulberry } from '../../rng.js';
import { luma } from '../../palette.js';
import { smooth } from '../../num.js';

export function tintTo(c, tint, a, boost = 1, floor = 0, own = 0) {
  if (!(a > 0)) return;
  const want = 0.2126 * tint[0] + 0.7152 * tint[1] + 0.0722 * tint[2];
  const now = luma(c);
  const bright = Math.max(now * boost, floor * a);
  const f = (bright / want) * (1 - own);
  const g = now > 1e-6 ? (bright / now) * own : 0;
  c.r += (tint[0] * f + c.r * g - c.r) * a;
  c.g += (tint[1] * f + c.g * g - c.g) * a;
  c.b += (tint[2] * f + c.b * g - c.b) * a;
}

export const GRADE = 0.34;

export function lean(c, tint, a, gain = 1) {
  const k = Math.min(GRADE, Math.max(0, a));
  const f = luma(c) / Math.max(luma(tint), 1e-4);
  c.r = (c.r + (tint.r * f - c.r) * k) * gain;
  c.g = (c.g + (tint.g * f - c.g) * k) * gain;
  c.b = (c.b + (tint.b * f - c.b) * k) * gain;
}

const toUnit = (c, tint, k) => {
  const f = 1 / Math.max(luma(tint), 0.02);
  c.r += (Math.min(tint.r * f, 3) - c.r) * k;
  c.g += (Math.min(tint.g * f, 3) - c.g) * k;
  c.b += (Math.min(tint.b * f, 3) - c.b) * k;
};

export function hold(c, top, k = 1) {
  const l = luma(c);
  if (l <= top) return;
  const f = 1 + (top / l - 1) * k;
  c.r *= f;
  c.g *= f;
  c.b *= f;
}

/** A dark light made brighter in its own colour, until it is as bright as `floor`. */
export function raise(c, floor) {
  const l = luma(c);
  if (l >= floor || l < 1e-5) return;
  const f = floor / l;
  c.r *= f;
  c.g *= f;
  c.b *= f;
}

export function lift(c, tint, floor) {
  const short = floor - luma(c);
  if (!(short > 0)) return;
  const f = short / Math.max(luma(tint), 0.02);
  c.r += tint.r * f;
  c.g += tint.g * f;
  c.b += tint.b * f;
}

/** Whether two colours are of about one hue (within some 45 degrees), whatever their light and strength. */
export function sameHue(a, b) {
  const la = luma(a);
  const lb = luma(b);
  const p = [a.r - la, a.g - la, a.b - la];
  const q = [b.r - lb, b.g - lb, b.b - lb];
  const size = Math.hypot(...p) * Math.hypot(...q);
  return size < 1e-9 || (p[0] * q[0] + p[1] * q[1] + p[2] * q[2]) / size > 0.7;
}

const air = { r: 0, g: 0, b: 0 };
export function airTo(env, shade, light, mid, k) {
  toUnit(env.fogS.value, light, k);
  // the shade and the middle distance keep the scene's own far colour where the weather's is the light's again, or the
  // one hue of a scene that has only one (`env.alone`)
  const same = (c) => (sameHue(c, env.sunC.value) || sameHue(c, env.horC.value) ? 1 : 0.5) * env.alone.value;
  const far = env.midT.value;
  // ... but never where that far colour has the light's hue and the weather's shade has not: the haze would be one colour all round
  const own = sameHue(far, light) && !sameHue(shade, light) ? 0 : sameHue(shade, light) ? 1 : same(shade);
  const f = (1 - own) / Math.max(luma(shade), 0.02); // the shade at the middle distance's own brightness, 1
  air.r = far.r * own + shade.r * f;
  air.g = far.g * own + shade.g * f;
  air.b = far.b * own + shade.b * f;
  toUnit(env.fogT.value, air, k);
  if (!sameHue(mid, light)) toUnit(env.midT.value, mid, k * (1 - same(mid)));
}

export function gustAt(t, seed) {
  const a = seedNumber('gust', seed);
  return smooth(0.5 + 0.34 * Math.sin(t * 0.19 + a) + 0.22 * Math.sin(t * 0.071 + a * 1.7));
}

export const seedNumber = (name, seed) => (hashStr(`${name}:${seed}`) % 4096) / 64;

export const lowOf = (name, seed, from, to) => from + (to - from) * mulberry(hashStr(`low:${name}:${seed}`))();

export function windOf(name, seed, speed, spread = 0.3) {
  const rng = mulberry(hashStr(`wind:${name}:${seed}`));
  const sign = rng() < 0.5 ? -1 : 1;
  return [sign * speed * (0.85 + rng() * 0.3), (rng() - 0.5) * 2 * speed * spread];
}

export const countOf = (ctx, full, light) => (ctx.gpu?.tier === 'webgl2' ? light : full);

export function release(atmo, meshes) {
  // a build made ahead (`atmo.held`) hands its frees to the world runtime, which defers them until the compile that
  // reads them has settled; freeing a render object at once frees the programs in flight
  const held = atmo.held ?? null;
  for (const mesh of meshes) {
    if (!mesh) continue;
    atmo.root.remove(mesh);
    if (held) held.push(mesh.geometry, mesh.material, mesh);
    else {
      mesh.geometry.dispose();
      mesh.material.dispose();
      mesh.dispose?.();
    }
  }
}
